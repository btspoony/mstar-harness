/**
 * The host's envelope handling for the Overview page — the three outcomes, and
 * the two facts this page must not render even though the envelope carries them.
 *
 * The screen itself is the shared layer's and was reviewed there; what is asserted
 * here is what the *host* owes: a degraded member is not "nothing here", a failed
 * read does not mount a page of lies, the trend the envelope carries reaches the
 * page, and no version identity comes back through the host's mapping.
 *
 * "Nothing here" claims are scoped to the page OUTSIDE the trend card. That card owns
 * an `empty` arm of its own — a store with fewer than two dated buckets answers "no
 * series to draw", which is a member's absence, not the page's — so an unscoped
 * `not.toContain('data-ms-absence="empty"')` would forbid the member its designed arm.
 */
import { describe, expect, test } from "bun:test";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import type { OverviewDTO, ProjectListDTO, ReadEnvelope } from "@mstar-harness/engine/application";
import { Overview, copyFor } from "@mstar-harness/ui";

import { asEnvelope, refusalMessage } from "./read-envelope";
import {
  OVERVIEW_PATH,
  overviewCopy,
  overviewFromEnvelope,
  overviewOutcome,
  overviewPath,
  readOverview,
} from "./overview-data";

const projection = {
  observed: true,
  generation: 7,
  freshness: "current" as const,
  builtAt: "2026-10-25T05:00:00.000Z",
  checkedAt: "2026-10-25T05:01:00.000Z",
  diagnostics: [],
};

const project = {
  projectId: "engine",
  project: {
    id: "engine",
    title: "Issue engine",
    description: "the store's own record",
    lifecycle: "active" as const,
  },
  openIssues: 26,
};

/** A complete, healthy aggregated read. */
const healthy = (over: Partial<OverviewDTO> = {}): OverviewDTO => ({
  projectId: "engine",
  projects: { state: "read", data: { items: [project], total: 1 } as ProjectListDTO },
  residuals: { state: "read", data: { open: 26, bySeverity: { critical: 2, high: 5, medium: 9, low: 7, nit: 3 } } },
  milestones: {
    state: "read",
    data: {
      projectId: "engine",
      milestones: [
        {
          milestoneId: "m-1",
          projectId: "engine",
          name: "Release the shared layer",
          effortSessions: 12,
          status: "active",
          ordinal: 0,
          revision: 1,
          createdAt: "2026-10-01T00:00:00.000Z",
          updatedAt: "2026-10-02T00:00:00.000Z",
          totalIssues: 10,
          openIssues: 4,
          resolvedIssues: 6,
          otherRetiredIssues: 0,
        },
      ],
      issues: [],
      unassignedIssues: 0,
    },
  },
  // §8.1 removed the trend from the UI. The member is still on the DTO, and the
  // fixture carries a distinguishable payload so the negative assertion has teeth.
  issueFlow: {
    state: "read",
    data: {
      buckets: [{ date: "2026-10-20", captured: 3, retired: 1 }],
      unknownCaptureDates: 1,
      unknownClosureDates: 0,
      incompleteHistory: false,
      currentOpen: 26,
    },
  },
  ...over,
});

const envelope = (data: OverviewDTO = healthy(), projectionBlock = projection): ReadEnvelope<OverviewDTO> => ({
  data,
  storeRevision: 1224,
  projection: projectionBlock,
  collaboration: null,
  execution: null,
});

/**
 * The rendered page with the trend card cut out, leaving every other member.
 *
 * Panels are the page's own units and each opens with `data-ms-panel`, so splitting on
 * that attribute and dropping the chunk that names the trend needs no HTML parser and
 * no assumption about nesting depth inside the card.
 */
const pageOutsideTrend = (html: string): string =>
  html
    .split(/(?=<section[^>]*data-ms-panel)/)
    .filter((chunk) => !chunk.includes("ms-overview-trend"))
    .join("");

/** How many members answered "nothing to show" — counted, so a scoped claim can say why. */
const emptyArms = (html: string): number => (html.match(/data-ms-absence="empty"/g) ?? []).length;

// `createElement`, not JSX: this suite keeps the `.ts` name the plan gives it.
const render = (model: ReturnType<typeof overviewFromEnvelope>): string =>
  renderToStaticMarkup(createElement(Overview, { model, copy: overviewCopy(copyFor("en")) }));

describe("outcome 1 — a healthy read renders the page", () => {
  const outcome = overviewOutcome({ status: "ready", envelope: envelope() });

  test("it is ready, and the shared model carries the four members' values", () => {
    expect(outcome.kind).toBe("ready");
    if (outcome.kind !== "ready") return;
    expect(outcome.model.projects.kind).toBe("populated");
    expect(outcome.model.residuals.kind).toBe("populated");
    expect(outcome.model.milestones.kind).toBe("populated");
  });

  test("the rendered page carries the facts, not the envelope's counters", () => {
    const html = render(overviewFromEnvelope(envelope()));
    expect(html).toContain('data-ms-overview-project="engine"');
    expect(html).toContain("Issue engine");
    expect(html).toContain('data-ms-severity="critical"');
    expect(html).toContain('data-ms-projection="current"');
    // The envelope's revisions are diagnostics, not development facts (D30).
    expect(html).not.toContain("1224");
    expect(html).not.toContain("storeRevision");
    expect(html).not.toContain("catalogRevision");
  });

  test("the residual total reconciles with its five rows, from one read", () => {
    const html = render(overviewFromEnvelope(envelope()));
    const model = overviewFromEnvelope(envelope());
    if (model.residuals.kind !== "populated") throw new Error("expected the residual panel");
    const sum = model.residuals.value.rows.reduce((total, row) => total + row.count, 0);
    // The page states a total and five rows; a page whose total disagreed with its
    // own rows would be reporting two answers from one read.
    expect(model.residuals.value.total).toBe(sum);
    // The panel's meta is the prototype's grouping descriptor, not a count: every number it
    // could repeat is inside the panel's own five rows.
    expect(html).toContain("by severity");
  });
});

describe("outcome 2 — one degraded member still renders the page", () => {
  const degraded = overviewOutcome({
    status: "ready",
    envelope: envelope(
      healthy({ residuals: { state: "unavailable", reason: "no such table: issue_residuals" } }),
    ),
  });

  test("it is ready, not failed: one member's failure is not the page's", () => {
    expect(degraded.kind).toBe("ready");
    if (degraded.kind !== "ready") return;
    expect(degraded.model.residuals).toEqual({ kind: "unavailable", reason: "no such table: issue_residuals" });
    expect(degraded.model.projects.kind).toBe("populated");
  });

  test("the page renders the degraded member's own arm with the store's reason", () => {
    const html = render(
      overviewFromEnvelope(
        envelope(healthy({ residuals: { state: "unavailable", reason: "no such table: issue_residuals" } })),
      ),
    );
    expect(html).toContain('data-ms-absence="unavailable"');
    expect(html).toContain("no such table: issue_residuals");
  });

  test("it is NOT rendered as 'nothing here' — that is a different fact", () => {
    const html = render(
      overviewFromEnvelope(
        envelope(healthy({ residuals: { state: "unavailable", reason: "no such table: issue_residuals" } })),
      ),
    );
    // The `empty` arm's label word and body would claim the read succeeded. The trend
    // card's own arm is the only one allowed, and it is not a page-level claim: outside
    // that card, no member says "nothing here".
    expect(pageOutsideTrend(html)).not.toContain('data-ms-absence="empty"');
    expect(emptyArms(html)).toBe(1);
    // The `empty` arm's body sentence is the claim being refused here, and the trend
    // card's own arm states it truthfully (its read succeeded; it has no dated buckets),
    // so the sentence is checked where a page-level claim would be made: outside the card.
    expect(pageOutsideTrend(html)).not.toContain("there is nothing to show");
    // And the neighbours are untouched by it.
    expect(html).toContain("Issue engine");
  });
});

describe("dashboard collaboration disclosure", () => {
  const counts = healthy({
    residuals: { state: "read", data: { open: 4242, bySeverity: { critical: 0, high: 0, medium: 0, low: 0, nit: 4242 } } },
  });

  const observation = (
    completeness: "complete" | "partial" | "unavailable",
  ): ReadEnvelope<OverviewDTO>["collaboration"] => {
    const scope = { kind: "query" as const, key: "overview:*" };
    if (completeness === "unavailable") {
      return { scope, completeness, asOf: null, authority: null, code: "collaboration.not-initialized" };
    }
    const base = {
      scope,
      completeness,
      asOf: "2026-11-21T00:00:00.000Z",
      authority: { repoKey: "github.com/acme/repo", mode: "local" as const, storeId: "store-a", epoch: 1 },
      revision: 3,
    };
    return completeness === "partial" ? { ...base, code: "catalog.discovery.missing-plan" } : base;
  };

  test("a partial observation does not render its count or revision as healthy", () => {
    const partial = { ...envelope(counts), collaboration: observation("partial") };
    const outcome = overviewOutcome({ status: "ready", envelope: partial });
    expect(outcome.kind).toBe("ready");
    if (outcome.kind !== "ready") return;
    expect(outcome.revision).toBeNull();
    if (outcome.model.residuals.kind !== "unavailable") throw new Error("expected unavailable residuals");
    expect(outcome.model.residuals.reason).toContain("catalog.discovery.missing-plan");
    if (outcome.model.projects.kind !== "unavailable") throw new Error("expected unavailable projects");
    expect(outcome.model.projects.reason).toContain("catalog.discovery.missing-plan");
    const html = render(overviewFromEnvelope(partial));
    expect(html).not.toContain("4242");
    expect(html).not.toContain("Issue engine");
    expect(html).toContain('data-ms-absence="unavailable"');
  });

  test("an unavailable observation claims no revision", () => {
    const unavailable = { ...envelope(counts), storeRevision: null, collaboration: observation("unavailable") };
    const outcome = overviewOutcome({ status: "ready", envelope: unavailable });
    expect(outcome.kind).toBe("ready");
    if (outcome.kind !== "ready") return;
    expect(outcome.revision).toBeNull();
    if (outcome.model.residuals.kind !== "unavailable") throw new Error("expected unavailable residuals");
    expect(outcome.model.residuals.reason).toContain("collaboration.not-initialized");
    expect(render(overviewFromEnvelope(unavailable))).not.toContain("4242");
  });

  test("a complete observation still renders its counts", () => {
    const complete = { ...envelope(counts), collaboration: observation("complete") };
    const model = overviewFromEnvelope(complete);
    expect(model.residuals.kind).toBe("populated");
    if (model.residuals.kind !== "populated") return;
    expect(model.residuals.value.total).toBe(4242);
  });
});

describe("outcome 3 — a whole-read failure mounts no page", () => {
  test("the outcome is failed and carries the message", () => {
    const outcome = overviewOutcome({ status: "error", message: "the store is not active" });
    expect(outcome).toEqual({ kind: "failed", message: "the store is not active" });
  });

  test("a transport failure is reported, not rendered as an empty page", async () => {
    const failing = (async () => {
      throw new Error("connection refused");
    }) as unknown as typeof fetch;
    const result = await readOverview(failing, null);
    expect(result.status).toBe("error");
    if (result.status !== "error") return;
    expect(result.message).toContain("could not reach its local server");
  });

  test("no scope reads the unscoped aggregate, and names no project", async () => {
    const seen: string[] = [];
    const recording = (async (input: RequestInfo | URL) => {
      seen.push(String(input));
      return new Response(JSON.stringify({ error: { code: "x", message: "x" } }), { status: 409 });
    }) as unknown as typeof fetch;
    await readOverview(recording, null);
    expect(seen).toEqual([OVERVIEW_PATH]);
    expect(seen[0]).not.toContain("project=");
  });

  test("a scope reads that project's aggregate, encoded as one parameter", async () => {
    const seen: string[] = [];
    const recording = (async (input: RequestInfo | URL) => {
      seen.push(String(input));
      return new Response(JSON.stringify({ error: { code: "x", message: "x" } }), { status: 409 });
    }) as unknown as typeof fetch;
    await readOverview(recording, "fixture-project-a");
    expect(seen).toEqual([`${OVERVIEW_PATH}?project=fixture-project-a`]);
    expect(overviewPath(null)).toBe(OVERVIEW_PATH);
    expect(overviewPath("a b")).toBe(`${OVERVIEW_PATH}?project=a%20b`);
  });

  test("a refused read carries the server's own message", async () => {
    const refused = (async () =>
      new Response(JSON.stringify({ error: { code: "store.not-active", message: "the store is staged" } }), {
        status: 409,
        headers: { "content-type": "application/json" },
      })) as unknown as typeof fetch;
    const result = await readOverview(refused, null);
    expect(result).toEqual({ status: "error", message: "the store is staged" });
  });

  test("a body that is not an envelope is a failure, not an empty read", async () => {
    const nonsense = (async () =>
      new Response(JSON.stringify({ hello: "world" }), {
        status: 200,
        headers: { "content-type": "application/json" },
      })) as unknown as typeof fetch;
    const result = await readOverview(nonsense, null);
    expect(result.status).toBe("error");
    expect(asEnvelope({ hello: "world" })).toBeNull();
  });

  test("the three outcomes are three distinct presentations", () => {
    const ok = overviewOutcome({ status: "ready", envelope: envelope() });
    const empty = healthy({ projects: { state: "read", data: { items: [], total: 0 } as ProjectListDTO } });
    const partial = overviewOutcome({ status: "ready", envelope: envelope(empty) });
    const failed = overviewOutcome({ status: "error", message: "refused" });
    expect([ok.kind, partial.kind, failed.kind]).toEqual(["ready", "ready", "failed"]);
    // ...and the two `ready` ones render differently: a member's arm, not a page error.
    const okHtml = render(overviewFromEnvelope(envelope()));
    const partialHtml = render(overviewFromEnvelope(envelope(empty)));
    expect(pageOutsideTrend(okHtml)).not.toContain('data-ms-absence="empty"');
    expect(pageOutsideTrend(partialHtml)).toContain('data-ms-absence="empty"');
    expect(emptyArms(partialHtml)).toBe(emptyArms(okHtml) + 1);
    expect(failed.kind).not.toBe(ok.kind);
  });
});

describe("the trend the envelope carries is rendered, not remapped", () => {
  /** Two dated buckets: the minimum a line needs, and the host's payload verbatim. */
  const dated: OverviewDTO["issueFlow"] = {
    state: "read",
    data: {
      buckets: [
        { date: "2026-10-20", capturedCumulative: 812, retiredCumulative: 305, openDifference: 507, origin: "store" },
        { date: "2026-10-25", capturedCumulative: 838, retiredCumulative: 312, openDifference: 526, origin: "store" },
      ],
      unknownCaptureDates: 1,
      unknownClosureDates: 0,
      currentOpen: 526,
      incompleteHistory: false,
    },
  };

  test("the envelope's buckets reach the page's own chart", () => {
    const html = render(overviewFromEnvelope(envelope(healthy({ issueFlow: dated }))));
    // The host maps the member through; it neither recomputes nor drops the series.
    expect(html).toContain('data-ms-flow=""');
    expect(html).toContain("2026-10-20");
    expect(html).toContain("2026-10-25");
    expect(html).toMatch(/<svg[^>]*role="img"/);
    // One step path per series, and the counts as text beside the figure.
    expect((html.match(/<path[^>]*d="M[^"]*"/g) ?? []).length).toBe(2);
    expect(html).toContain("526 dated open · 526 recorded open");
  });

  test("a fixture with one bucket is the card's empty arm, not a one-point line", () => {
    // The healthy fixture carries a single bucket, which is what the screen's rule calls
    // empty; no line may be drawn from it.
    const html = render(overviewFromEnvelope(envelope()));
    expect(html).toContain('data-ms-flow=""');
    expect(emptyArms(html)).toBe(1);
    expect(html).not.toMatch(/<svg/i);
  });
});

describe("what the host must not reintroduce", () => {

  test("the identity line is projection state only — no version, no harness path", () => {
    const html = render(overviewFromEnvelope(envelope()));
    expect(html).not.toContain("4.0.9");
    expect(html).not.toContain("{HARNESS_DIR}");
    expect(html).not.toContain(".mstar");
    expect(html).toContain('data-ms-projection="current"');
  });

  test("a stale projection says why through the bounded notice, never the raw diagnostics", () => {
    const html = render(
      overviewFromEnvelope(
        envelope(healthy(), {
          ...projection,
          freshness: "stale",
          diagnostics: [{ sourceKey: "compass", reason: "unreadable", message: "compass could not be parsed" }],
        }),
      ),
    );
    expect(html).toContain('data-ms-projection="stale"');
    // The page still states why: the affected source is named.
    expect(html).toContain("1 source affected");
    expect(html).toContain("compass");
    // The bound: a diagnostic's own message never reaches the notice.
    expect(html).not.toContain("compass could not be parsed");
  });

  test("a stale projection's notice is bounded: three named sources, the rest counted", () => {
    const html = render(
      overviewFromEnvelope(
        envelope(healthy(), {
          ...projection,
          freshness: "stale",
          diagnostics: [
            { sourceKey: "compass:control:iter-1/compass.md", reason: "missing", message: "/h/iter-1/compass.md is absent" },
            { sourceKey: "compass:control:iter-2/compass.md", reason: "missing", message: "/h/iter-2/compass.md is absent" },
            { sourceKey: "compass:control:iter-3/compass.md", reason: "unreadable", message: "invalid YAML at /h/iter-3/compass.md" },
            { sourceKey: "compass:control:iter-4/compass.md", reason: "invalid", message: "invalid compass at /h/iter-4/compass.md" },
            { sourceKey: "compass:control:iter-5/compass.md", reason: "invalid", message: "invalid compass at /h/iter-5/compass.md" },
          ],
        }),
      ),
    );
    expect(html).toContain("5 sources affected");
    expect(html).toContain("2 missing");
    expect(html).toContain("iter-1, iter-2, iter-3");
    expect(html).toContain("2 more");
    // Internal paths and diagnostic prose stay out of the line entirely.
    expect(html).not.toMatch(/\/h\/iter-|invalid YAML|is absent/);
  });
});

describe("the read itself", () => {
  test("a healthy response becomes an envelope", async () => {
    const ok = (async () =>
      new Response(JSON.stringify(envelope()), {
        status: 200,
        headers: { "content-type": "application/json" },
      })) as unknown as typeof fetch;
    const result = await readOverview(ok, null);
    expect(result.status).toBe("ready");
  });

  test("a refusal without a message still names what failed", () => {
    expect(refusalMessage(null, 500)).toContain("HTTP 500");
  });
});

// see packages/ui/src/components/Panel.tsx - the `data-ms-panel` marker one panel starts at.
const panelOf = (html: string, headingId: string): string =>
  html.split(/(?=<section[^>]*data-ms-panel)/).find((chunk) => chunk.includes(headingId)) ?? "";

describe("the page states the scope its read answered for", () => {
  test("a project-scoped read names that project above its milestones", () => {
    const model = overviewFromEnvelope(envelope());
    expect(model.milestoneProject).toBe("engine");
    const milestones = panelOf(render(model), "ms-overview-milestones");
    expect(milestones).toContain('data-ms-panel-meta=""');
    expect(milestones).toContain("engine");
    expect(milestones).toContain("Release the shared layer");
  });

  test("the all-project read claims no project, so no milestone is presented as one's", () => {
    const allProjects = healthy({
      projectId: null,
      milestones: { state: "not-applicable", reason: "no project resolves for this read" },
    });
    const model = overviewFromEnvelope(envelope(allProjects));
    expect(model.milestoneProject).toBeNull();
    if (model.milestones.kind !== "not-applicable") throw new Error("expected the not-applicable arm");
    const html = render(overviewFromEnvelope(envelope(allProjects)));
    const milestones = panelOf(html, "ms-overview-milestones");
    // see packages/ui/src/components/EmptyState.tsx - the absence arm states why the member is missing.
    expect(milestones).toContain('data-ms-absence="not-applicable"');
    expect(milestones).toContain("no project resolves for this read");
    expect(milestones).not.toContain("Release the shared layer");
    expect(panelOf(html, "ms-overview-projects")).toContain('data-ms-overview-project="engine"');
  });
});
