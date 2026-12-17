import { describe, expect, test } from "bun:test";

import { issueQuery, parseIssueQuery } from "./issues";
import { overviewModel } from "./overview";
import type { OverviewDTO } from "@mstar-harness/engine/application";

const projection = { generation: 3, freshness: "current" as const, builtAt: null, checkedAt: "", diagnostics: [] };

describe("P1: choosing Any clears the filter instead of meaning open", () => {
  test('an empty disposition round-trips as ""', () => {
    // The new "Any" option writes `disposition=`; the parser only accepted known
    // literals and both rewrote it to `open`, so Any filtered to open issues.
    expect(parseIssueQuery("disposition=").filters.disposition).toBe("");
    expect(parseIssueQuery("disposition=&severity=high").filters.disposition).toBe("");
    expect(parseIssueQuery("disposition=&severity=high").filters.severity).toBe("high");
  });

  test("any round-trips back out", () => {
    const query = { filters: { disposition: "", kind: "", severity: "", q: "" }, offset: 0 };
    expect(parseIssueQuery(issueQuery(query)).filters.disposition).toBe("");
  });

  test("an unknown literal still falls back to the default", () => {
    expect(parseIssueQuery("disposition=Purple").filters.disposition).toBe("open");
  });
});

describe("P1: a repository overview carries no project tier", () => {
  test("milestones are capped at three and no projects member exists", () => {
    const milestone = (index: number) => ({
      milestoneId: `m-${index}`,
      name: `Milestone ${index}`,
      effortSessions: 4,
      status: "active" as const,
      ordinal: index,
      revision: 1,
      createdAt: "2026-10-01T00:00:00.000Z",
      updatedAt: "2026-10-01T00:00:00.000Z",
      totalIssues: 4,
      openIssues: 1,
      resolvedIssues: 3,
      otherRetiredIssues: 0,
    });
    const data: OverviewDTO = {
      residuals: { state: "read", data: { open: 0, bySeverity: { critical: 0, high: 0, medium: 0, low: 0, nit: 0 } } },
      milestones: {
        state: "read",
        data: {
          milestones: [milestone(0), milestone(1), milestone(2), milestone(3)],
          issues: [],
          unassignedIssues: 0,
        },
      },
      issueFlow: { state: "read", data: { buckets: [], unknownCaptureDates: 0, unknownClosureDates: 0, currentOpen: 0, incompleteHistory: false } },
    };
    const model = overviewModel(data, { projection });
    if (model.milestones.kind !== "populated") throw new Error("expected populated milestones");
    expect(model.milestones.value).toHaveLength(3);
    expect("projects" in model).toBe(false);
    expect("milestoneProject" in model).toBe(false);
  });
});
