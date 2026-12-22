import { expect, test } from "bun:test";
import type { OwnerDecisionRecord } from "../../engine/src/domains/view/types";
import { supersedeDecision } from "./decisions";

test("does not supersede an unrelated active decision when no matching key exists", () => {
  const unrelated: OwnerDecisionRecord = {
    decisionId: "dec-other",
    bundleId: "checkout",
    decisionKey: "approve",
    targetRevision: "r2+p2",
    action: "approve",
    decidedAt: "2026-12-23T00:00:00.000Z",
  };
  const next: OwnerDecisionRecord = {
    decisionId: "dec-new",
    bundleId: "checkout",
    decisionKey: "steering:memo-001",
    targetRevision: "r2+p2",
    action: "owner-waive",
    decidedAt: "2026-12-23T00:05:00.000Z",
  };

  const state = supersedeDecision([unrelated], next);
  expect(state.records[1]?.supersedes).toBeUndefined();
  expect(state.active.map((record) => record.decisionId)).toEqual(["dec-other", "dec-new"]);
});
