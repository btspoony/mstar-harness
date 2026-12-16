/**
 * see packages/cli/web/overview-data.test.ts - The host's envelope handling for the repository Overview page — the three
 * outcomes, and the facts this page must not render even though the envelope
 * carries them.
 *
 * "Nothing here" claims are scoped to the page OUTSIDE the trend card, whose own
 * empty arm is a member's absence rather than the page's.
 */
import { describe, expect, test } from "bun:test";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import type { OverviewDTO, ReadEnvelope, ReadProjection } from "@mstar-harness/engine/application";
import { Overview, copyFor, type OverviewModel } from "@mstar-harness/ui";

import { asEnvelope, refusalMessage } from "./read-envelope";
import {
  OVERVIEW_PATH,
  overviewCopy,
  overviewFromEnvelope,
  overviewOutcome,
  overviewPath,
  readOverview,
} from "./overview-data";

const projection: ReadProjection = {
  observed: true,
  generation: 7,
  freshness: "current",
  builtAt: "2026-10-25T05:00:00.000Z",
  checkedAt: "2026-10-25T05:01:00.000Z",
  diagnostics: [],
};

const healthy = (over: Partial<OverviewDTO> = {}): OverviewDTO => ({
  residuals: { state: "read", data: { open: 26, bySeverity: { critical: 2, high: 5, medium: 9, low: 7, nit: 3 } } },
  milestones: {
    state: "read",
    data: {
      milestones: [
        {
          milestoneId: "m-1",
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
  issueFlow: {
    state: "read",
    data: {
      buckets: [{ date: "2026-10-20", capturedCumulative: 3, retiredCumulative: 1, openDifference: 2, origin: "store" }],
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
const render = (model: OverviewModel): string =>
  renderToStaticMarkup(createElement(Overview, { model, copy: overviewCopy(copyFor("en")) }));

describe("outcome 1 — a healthy read renders the page", () => {
  const outcome = overviewOutcome({ status: "ready", envelope: envelope() });

  test("it is ready, and the shared model carries the members' values", () => {
    expect(outcome.kind).toBe("ready");
    if (outcome.kind !== "ready") return;
    expect(outcome.model.residuals.kind).toBe("populated");
    expect(outcome.model.milestones.kind).toBe("populated");
  });

  test("the rendered page carries the repository facts, not the envelope's counters", () => {
    const html = render(overviewFromEnvelope(envelope()));
    expect(html).toContain("Release the shared layer");
    expect(html).toContain('data-ms-severity="critical"');
    expect(html).toContain('data-ms-projection="current"');
    expect(html).not.toContain("1224");
    expect(html).not.toContain("storeRevision");
    expect(html).not.toContain("catalogRevision");
  });

  test("the residual total reconciles with its five rows, from one read", () => {
    const html = render(overviewFromEnvelope(envelope()));
    const model = overviewFromEnvelope(envelope());
    if (model.residuals.kind !== "populated") throw new Error("expected the residual panel");
    const sum = model.residuals.value.rows.reduce((total, row) => total + row.count, 0);
    expect(model.residuals.value.total).toBe(sum);
    expect(html).toContain("by severity");
  });
});

describe("outcome 2 — one degraded member still renders the page", () => {
  const degraded = overviewOutcome({
    status: "ready",
    envelope: envelope(healthy({ residuals: { state: "unavailable", reason: "no such table: issue_residuals" } })),
  });

  test("it is ready, not failed: one member's failure is not the page's", () => {
    expect(degraded.kind).toBe("ready");
    if (degraded.kind !== "ready") return;
    expect(degraded.model.residuals).toEqual({ kind: "unavailable", reason: "no such table: issue_residuals" });
    expect(degraded.model.milestones.kind).toBe("populated");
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
    expect(pageOutsideTrend(html)).not.toContain('data-ms-absence="empty"');
    expect(emptyArms(html)).toBe(1);
    expect(pageOutsideTrend(html)).not.toContain("there is nothing to show");
    expect(html).toContain("Release the shared layer");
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
      asOf: "2026-11-21T00:00:00.000Z",
      authority: { repoKey: "github.com/acme/repo", mode: "local" as const, storeId: "store-a", epoch: 1 },
      revision: 3,
    };
    return completeness === "partial"
      ? { ...base, completeness, code: "catalog.discovery.missing-plan" }
      : { ...base, completeness };
  };

  test("a partial observation does not render its count or revision as healthy", () => {
    const partial = { ...envelope(counts), collaboration: observation("partial") };
    const outcome = overviewOutcome({ status: "ready", envelope: partial });
    expect(outcome.kind).toBe("ready");
    if (outcome.kind !== "ready") return;
    expect(outcome.revision).toBeNull();
    if (outcome.model.residuals.kind !== "unavailable") throw new Error("expected unavailable residuals");
    expect(outcome.model.residuals.reason).toContain("catalog.discovery.missing-plan");
    if (outcome.model.milestones.kind !== "unavailable") throw new Error("expected unavailable milestones");
    expect(outcome.model.milestones.reason).toContain("catalog.discovery.missing-plan");
    const html = render(overviewFromEnvelope(partial));
    expect(html).not.toContain("4242");
    expect(html).not.toContain("Release the shared layer");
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
    const result = await readOverview(failing);
    expect(result.status).toBe("error");
    if (result.status !== "error") return;
    expect(result.message).toContain("could not reach its local server");
  });

  test("the read asks the bare repository aggregate", async () => {
    const seen: string[] = [];
    const recording = (async (input: RequestInfo | URL) => {
      seen.push(String(input));
      return new Response(JSON.stringify({ error: { code: "x", message: "x" } }), { status: 409 });
    }) as unknown as typeof fetch;
    await readOverview(recording);
    expect(seen).toEqual([OVERVIEW_PATH]);
    expect(seen[0]).not.toContain("project=");
    expect(overviewPath()).toBe(OVERVIEW_PATH);
  });

  test("a refused read carries the server's own message", async () => {
    const refused = (async () =>
      new Response(JSON.stringify({ error: { code: "store.not-active", message: "the store is staged" } }), {
        status: 409,
        headers: { "content-type": "application/json" },
      })) as unknown as typeof fetch;
    const result = await readOverview(refused);
    expect(result).toEqual({ status: "error", message: "the store is staged" });
  });

  test("a body that is not an envelope is a failure, not an empty read", async () => {
    const nonsense = (async () =>
      new Response(JSON.stringify({ hello: "world" }), {
        status: 200,
        headers: { "content-type": "application/json" },
      })) as unknown as typeof fetch;
    const result = await readOverview(nonsense);
    expect(result.status).toBe("error");
    expect(asEnvelope({ hello: "world" })).toBeNull();
  });

  test("an answered empty member is a member's arm, not a page error", () => {
    const ok = overviewOutcome({ status: "ready", envelope: envelope() });
    const empty = healthy({ milestones: { state: "read", data: { milestones: [], issues: [], unassignedIssues: 0 } } });
    const partial = overviewOutcome({ status: "ready", envelope: envelope(empty) });
    const failed = overviewOutcome({ status: "error", message: "refused" });
    expect([ok.kind, partial.kind, failed.kind]).toEqual(["ready", "ready", "failed"]);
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
    expect(html).toContain('data-ms-flow=""');
    expect(html).toContain("2026-10-20");
    expect(html).toContain("2026-10-25");
    expect(html).toMatch(/<svg[^>]*role="img"/);
    expect((html.match(/<path[^>]*d="M[^"]*"/g) ?? []).length).toBe(2);
    expect(html).toContain("526 dated open · 526 recorded open");
  });

  test("a fixture with one bucket is the card's empty arm, not a one-point line", () => {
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
    expect(html).toContain("1 source affected");
    expect(html).toContain("compass");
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
    const result = await readOverview(ok);
    expect(result.status).toBe("ready");
  });

  test("a refusal without a message still names what failed", () => {
    expect(refusalMessage(null, 500)).toContain("HTTP 500");
  });
});

describe("the repository read carries no project scope", () => {
  test("the model exposes no projects member or milestone project", () => {
    const model = overviewFromEnvelope(envelope());
    expect("projects" in model).toBe(false);
    expect("milestoneProject" in model).toBe(false);
  });

  test("the rendered page names no project scope", () => {
    const html = render(overviewFromEnvelope(envelope()));
    expect(html).not.toContain("data-ms-overview-project");
    expect(html).not.toContain("All projects");
  });
});
