/**
 * Milestones view-model tests: empty vs populated arm resolution.
 */
import { describe, expect, test } from "bun:test";
import type { MilestoneRead } from "@mstar-harness/engine/kernel";

import { milestonesArm } from "./milestones.ts";

describe("milestones", () => {
  test("an empty milestone rollup is the empty arm, not an absence", () => {
    const read: MilestoneRead = { milestones: [], issues: [], unassignedIssues: 0 };
    expect(milestonesArm({ state: "read", data: read })).toEqual({ kind: "empty" });
  });

  test("a rollup carrying milestone work is populated", () => {
    const read: MilestoneRead = {
      milestones: [
        {
          milestoneId: "m-1",
          name: "First",
          effortSessions: null,
          status: "planned",
          ordinal: 0,
          revision: 1,
          createdAt: "2026-10-01T00:00:00.000Z",
          updatedAt: "2026-10-01T00:00:00.000Z",
          totalIssues: 0,
          openIssues: 0,
          resolvedIssues: 0,
          otherRetiredIssues: 0,
        },
      ],
      issues: [],
      unassignedIssues: 0,
    };
    expect(milestonesArm({ state: "read", data: read }).kind).toBe("populated");
  });
});
