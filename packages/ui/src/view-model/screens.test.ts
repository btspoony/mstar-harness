/**
 * The Overview view model, asserted against the collaboration-only fact set.
 */
import { describe, expect, test } from "bun:test";
import type { MilestoneRead } from "@mstar-harness/engine/kernel";
import type { OverviewDTO } from "@mstar-harness/engine/application";

import { flowModel, overviewModel, residualModel } from "./overview.ts";

const checkedAt = "2026-10-25T05:01:00.000Z";

const milestoneRead = (milestoneCount: number): MilestoneRead => ({
  milestones: Array.from({ length: milestoneCount }, (_, index) => ({
    milestoneId: `m-${index}`,
    name: `Milestone ${index}`,
    effortSessions: 12,
    status: "active" as const,
    ordinal: index,
    revision: 1,
    createdAt: "2026-10-01T00:00:00.000Z",
    updatedAt: "2026-10-02T00:00:00.000Z",
    totalIssues: 10,
    openIssues: 4,
    resolvedIssues: 6,
    otherRetiredIssues: 0,
  })),
  issues: [],
  unassignedIssues: 3,
});

const read = <T>(data: T) => ({ state: "read" as const, data });

const overviewRead = (over: Partial<OverviewDTO> = {}): OverviewDTO => ({
  residuals: read({
    open: 26,
    bySeverity: { critical: 2, high: 5, medium: 9, low: 7, nit: 3 },
  }),
  milestones: read(milestoneRead(5)),
  issueFlow: read({ buckets: [], unknownCaptureDates: 0, unknownClosureDates: 0, currentOpen: 26, incompleteHistory: false }),
  ...over,
});

describe("Overview — collaboration-only fact set", () => {
  const model = overviewModel(overviewRead(), { checkedAt });

  test("five severity rows including zeros, with a reconciling total", () => {
    if (model.residuals.kind !== "populated") throw new Error("expected the residual panel");
    expect(model.residuals.value.rows).toHaveLength(5);
    expect(model.residuals.value.rows.map((row) => row.severity)).toEqual([
      "critical",
      "high",
      "medium",
      "low",
      "nit",
    ]);
    expect(model.residuals.value.total).toBe(26);
    const sum = model.residuals.value.rows.reduce((total, row) => total + row.count, 0);
    expect(model.residuals.value.total).toBe(sum);
  });

  test("a severity the read reports as zero is still a row", () => {
    const zeros = residualModel({ critical: 0, high: 0, medium: 0, low: 0, nit: 0 });
    expect(zeros.rows.map((row) => row.count)).toEqual([0, 0, 0, 0, 0]);
    expect(zeros.total).toBe(0);
  });

  test("milestones are capped at three and carry status, effort, progress and open count", () => {
    if (model.milestones.kind !== "populated") throw new Error("expected milestones");
    expect(model.milestones.value).toHaveLength(3);
    expect(model.milestones.value[0]).toEqual({
      milestoneId: "m-0",
      name: "Milestone 0",
      status: "active",
      statusTone: "accent",
      effortSessions: 12,
      progress: { retired: 6, total: 10 },
      openIssues: 4,
    });
  });

  test("one failed member degrades that member only", () => {
    const partial = overviewModel(
      overviewRead({ residuals: { state: "unavailable", reason: "no such table" } }),
      { checkedAt },
    );
    expect(partial.residuals).toEqual({ kind: "unavailable", reason: "no such table" });
    expect(partial.milestones.kind).toBe("populated");
  });

  test("the flow series is mapped from the read, never recomputed", () => {
    const flowed = overviewModel(
      overviewRead({
        issueFlow: read({
          buckets: [
            { date: "2026-10-10", capturedCumulative: 800, retiredCumulative: 300, openDifference: 500, origin: "store" },
            { date: "2026-10-18", capturedCumulative: 850, retiredCumulative: 320, openDifference: 530, origin: "register-history" },
            { date: "2026-10-25", capturedCumulative: 900, retiredCumulative: 350, openDifference: 550, origin: "store" },
          ],
          unknownCaptureDates: 2,
          unknownClosureDates: 0,
          currentOpen: 552,
          incompleteHistory: true,
        }),
      }),
      { checkedAt },
    );
    expect(flowed.issueFlow.kind).toBe("populated");
    if (flowed.issueFlow.kind !== "populated") throw new Error("expected populated");
    const series = flowed.issueFlow.value;
    expect(series.points.length).toBe(3);
    expect([series.firstDate, series.middleDate, series.lastDate]).toEqual(["2026-10-10", "2026-10-18", "2026-10-25"]);
    expect(Object.keys(series).sort()).toEqual([
      "datedOpen",
      "firstDate",
      "lastDate",
      "middleDate",
      "points",
      "recordedOpen",
      "undatedEvents",
    ]);
    expect(series.datedOpen).toBe(550);
    expect(series.recordedOpen).toBe(552);
    expect(series.undatedEvents).toBe(2);
  });

  test("two buckets carry no middle label — the axis would print the first date twice", () => {
    const two = overviewModel(
      overviewRead({
        issueFlow: read({
          buckets: [
            { date: "2026-10-10", capturedCumulative: 800, retiredCumulative: 300, openDifference: 500, origin: "store" },
            { date: "2026-10-25", capturedCumulative: 900, retiredCumulative: 350, openDifference: 550, origin: "store" },
          ],
          unknownCaptureDates: 0,
          unknownClosureDates: 0,
          currentOpen: 550,
          incompleteHistory: false,
        }),
      }),
      { checkedAt },
    );
    if (two.issueFlow.kind !== "populated") throw new Error("expected populated");
    expect(two.issueFlow.value.middleDate).toBeNull();
    expect(two.issueFlow.value.lastDate).toBe("2026-10-25");
  });

  test("flowModel degrades on a one-bucket input instead of throwing", () => {
    const flow = {
      buckets: [{ date: "2026-10-10", capturedCumulative: 800, retiredCumulative: 300, openDifference: 500, origin: "store" as const }],
      unknownCaptureDates: 0,
      unknownClosureDates: 0,
      currentOpen: 500,
      incompleteHistory: false,
    };
    expect(flowModel(flow)).toBeNull();
    expect(flowModel({ ...flow, buckets: [] })).toBeNull();
    expect(flowModel({ ...flow, buckets: [flow.buckets[0], { ...flow.buckets[0], date: "2026-10-25" }] })?.points.length).toBe(2);
  });

  test("fewer than two dated buckets is the empty arm, not a one-point line", () => {
    const single = overviewModel(
      overviewRead({
        issueFlow: read({
          buckets: [{ date: "2026-10-10", capturedCumulative: 800, retiredCumulative: 300, openDifference: 500, origin: "store" }],
          unknownCaptureDates: 0,
          unknownClosureDates: 0,
          currentOpen: 500,
          incompleteHistory: false,
        }),
      }),
      { checkedAt },
    );
    expect(single.issueFlow).toEqual({ kind: "empty" });
  });

  test("an unavailable flow member stays unavailable and never becomes an empty chart", () => {
    const failed = overviewModel(
      overviewRead({ issueFlow: { state: "unavailable", reason: "no such table: issue_transitions" } }),
      { checkedAt },
    );
    expect(failed.issueFlow).toEqual({ kind: "unavailable", reason: "no such table: issue_transitions" });
    expect(failed.residuals.kind).toBe("populated");
  });

  test("NEGATIVE: no execution projection or counter is exposed", () => {
    for (const removed of [
      "version",
      "harnessDir",
      "builtAt",
      "projection",
      "storeRevision",
      "catalogRevision",
      "identityLine",
    ]) {
      expect(Object.keys(model)).not.toContain(removed);
    }
  });

  test("checkedAt defaults to empty string when omitted", () => {
    expect(model.checkedAt).toBe(checkedAt);
    expect(overviewModel(overviewRead()).checkedAt).toBe("");
  });

  test("a repository with no milestones is empty, not absent", () => {
    const noMilestones = overviewModel(overviewRead({ milestones: read(milestoneRead(0)) }), { checkedAt });
    expect(noMilestones.milestones).toEqual({ kind: "empty" });
  });
});
