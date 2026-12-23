import { expect, test } from "bun:test";
import type { OwnerDecisionRecord } from "../../engine/src/domains/view/types";
import { priorActiveRecordId, supersedeDecision } from "./decisions";

test("does not supersede an unrelated active decision when no matching key exists", () => {
  const unrelated: OwnerDecisionRecord = {
    decisionId: "dec-other",
    receiptId: "OD-001",
    bundleId: "checkout",
    decisionKey: "approve",
    targetRevision: "r2+p2",
    action: "approve",
    decidedAt: "2026-12-23T00:00:00.000Z",
  };
  const next: OwnerDecisionRecord = {
    decisionId: "dec-new",
    receiptId: "OD-002",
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

test("returns the latest active same-key receipt regardless of target revision", () => {
  const records: OwnerDecisionRecord[] = [
    {
      decisionId: "dec-r1p1",
      receiptId: "OD-001",
      bundleId: "checkout",
      decisionKey: "approve",
      targetRevision: "r1+p1",
      action: "approve",
      decidedAt: "2026-12-23T00:00:00.000Z",
    },
    {
      decisionId: "dec-r1p2",
      receiptId: "OD-002",
      bundleId: "checkout",
      decisionKey: "approve",
      targetRevision: "r1+p2",
      action: "request-changes",
      supersedes: "dec-r1p1",
      decidedAt: "2026-12-23T00:05:00.000Z",
    },
  ];
  expect(
    priorActiveRecordId(records, {
      bundleId: "checkout",
      decisionKey: "approve",
      targetRevision: "r1+p3",
    }),
  ).toBe("dec-r1p2");
  expect(
    priorActiveRecordId(records, {
      bundleId: "checkout",
      decisionKey: "other",
      targetRevision: "r1+p3",
    }),
  ).toBeUndefined();
});
