/**
 * The Issues screen's own dated history.
 *
 * The screen draws a series; the host owns two decisions ahead of that: which read
 * answers (this page's scope, not the aggregated page's) and when the read does not
 * stand behind a line. Both are asserted here as behaviour — the path a scope
 * produces, and the `null` a short or undisclosed read becomes.
 */
import { describe, expect, test } from "bun:test";
import type { IssueFlow, ReadEnvelope } from "@mstar-harness/engine/application";

import { ISSUE_FLOW_PATH, issueFlowPath, issueFlowSeries, readIssueFlow } from "./issue-flow-data";

const projection = {
  observed: true,
  generation: 7,
  freshness: "current" as const,
  builtAt: "2026-10-25T05:00:00.000Z",
  checkedAt: "2026-10-25T05:01:00.000Z",
  diagnostics: [],
};

const flow: IssueFlow = {
  buckets: [
    { date: "2026-10-20", capturedCumulative: 812, retiredCumulative: 305, openDifference: 507, origin: "store" },
    { date: "2026-10-25", capturedCumulative: 838, retiredCumulative: 312, openDifference: 526, origin: "store" },
  ],
  unknownCaptureDates: 2,
  unknownClosureDates: 3,
  currentOpen: 530,
  incompleteHistory: true,
};

const envelope = (data: IssueFlow): ReadEnvelope<IssueFlow> => ({
  data,
  storeRevision: 1224,
  projection,
  collaboration: null,
  execution: null,
});

describe("the path names this page's scope and nothing else", () => {
  test("an unscoped read is the bare view", () => {
    expect(issueFlowPath(null)).toBe(ISSUE_FLOW_PATH);
    expect(new URL(issueFlowPath(null), "http://localhost").searchParams.has("project")).toBe(false);
  });

  test("a project's read carries that project, encoded", () => {
    const url = new URL(issueFlowPath("a b"), "http://localhost");
    expect(url.pathname).toBe(ISSUE_FLOW_PATH);
    expect(url.searchParams.get("project")).toBe("a b");
  });

  test("the read asks for the scope it was given", async () => {
    const seen: string[] = [];
    const impl = (async (input: RequestInfo | URL) => {
      seen.push(String(input));
      return new Response(JSON.stringify({ error: { code: "x", message: "refused" } }), { status: 409 });
    }) as unknown as typeof fetch;
    await readIssueFlow(impl, "engine");
    expect(seen).toEqual([issueFlowPath("engine")]);
  });

  test("a refusal carries the server's own message", async () => {
    const impl = (async () =>
      new Response(JSON.stringify({ error: { code: "store.not-active", message: "the store is staged" } }), {
        status: 409,
        headers: { "content-type": "application/json" },
      })) as unknown as typeof fetch;
    expect(await readIssueFlow(impl, null)).toEqual({ status: "error", message: "the store is staged" });
  });
});

describe("the series is the read's own numbers", () => {
  test("two dated buckets become the line, mapped without recomputation", () => {
    const series = issueFlowSeries(envelope(flow));
    expect(series).not.toBeNull();
    if (series === null) return;
    expect(series.points.map((point) => point.date)).toEqual(["2026-10-20", "2026-10-25"]);
    expect(series.points[1]).toMatchObject({ captured: 838, retired: 312, open: 526 });
    expect(series.datedOpen).toBe(526);
    expect(series.recordedOpen).toBe(530);
    // Captures and closures with no usable date are counted together, never placed.
    expect(series.undatedEvents).toBe(5);
  });

  test("one bucket is no line at all", () => {
    // A one-point line is a dot pretending to be a trend, so the panel is absent
    // rather than drawn from a single day.
    const oneBucket: IssueFlow = { ...flow, buckets: flow.buckets.slice(0, 1) };
    expect(issueFlowSeries(envelope(oneBucket))).toBeNull();
  });

  test("an undisclosed observation draws nothing", () => {
    // The counts are collaboration data: a partial or unavailable observation is
    // disclosed instead of drawn as a healthy series.
    const partial = {
      ...envelope(flow),
      collaboration: {
        scope: { kind: "query" as const, key: "issue-flow:*" },
        completeness: "partial" as const,
        asOf: "2026-11-21T00:00:00.000Z",
        authority: { repoKey: "github.com/acme/repo", mode: "local" as const, storeId: "store-a", epoch: 1 },
        revision: 3,
        code: "catalog.discovery.missing-plan",
      },
    };
    expect(issueFlowSeries(partial)).toBeNull();
    // A complete observation of the same buckets is a line: the refusal above comes
    // from the observation, not from the series.
    const complete = {
      ...partial,
      collaboration: { ...partial.collaboration, completeness: "complete" as const, code: undefined },
    };
    expect(issueFlowSeries(complete)).not.toBeNull();
  });
});
