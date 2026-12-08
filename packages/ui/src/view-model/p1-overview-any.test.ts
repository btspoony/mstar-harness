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
    const query = { filters: { project: "", disposition: "", kind: "", severity: "", q: "" }, offset: 0 };
    expect(parseIssueQuery(issueQuery(query)).filters.disposition).toBe("");
  });

  test("an unknown literal still falls back to the default", () => {
    expect(parseIssueQuery("disposition=Purple").filters.disposition).toBe("open");
  });
});

describe("P1: a capped overview member discloses its truncation", () => {
  test("the projects member carries the store's total, not just the page", () => {
    // The collaboration read's projects member is capped upstream; mapping to rows
    // dropped `total`, so a truncated list looked complete.
    const data = {
      projectId: null,
      projects: {
        state: "read",
        data: {
          items: [
            {
              projectId: "engine",
              project: { id: "engine", title: "Engine", description: null, lifecycle: "active" },
              openIssues: 4,
            },
          ],
          total: 120,
        },
      },
      residuals: { state: "read", data: { open: 0, bySeverity: { critical: 0, high: 0, medium: 0, low: 0, nit: 0 } } },
      milestones: { state: "read", data: { projectId: "p", milestones: [], issues: [], unassignedIssues: 0 } },
      issueFlow: { state: "read", data: { buckets: [], unknownCaptureDates: 0, unknownClosureDates: 0, currentOpen: 0, incompleteHistory: false } },
    } as unknown as OverviewDTO;
    const model = overviewModel(data, { projection });
    if (model.projects.kind !== "populated") throw new Error("expected populated, got " + JSON.stringify(model.projects).slice(0, 200));
    expect(model.projects.total).toBe(120);
    expect(model.projects.shown).toBe(1);
    expect(model.projects.truncated).toBe(true);
  });
});
