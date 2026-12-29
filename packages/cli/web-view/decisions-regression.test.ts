import { expect, test } from "bun:test";
import type { OwnerDecisionRecord } from "../../engine/src/domains/view/types";
import { priorActiveRecordId, supersedeDecision } from "./decisions";
import { computePacketDecisionStats, pruneStaleDecisionDrafts } from "./state";
import type { DecisionItem, Receipt } from "./types";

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

function decisionFixture(id: string, targetRevision: string): DecisionItem {
  return {
    id,
    bundleId: "notes:rounds",
    decisionKey: id.slice("notes:rounds::".length),
    targetRevision,
    kind: "approval",
    title: `Decision ${id}`,
    prompt: "Prompt",
    options: [],
  };
}

function receiptFixture(decisionId: string, targetRevision: string, overrides: Partial<Receipt> = {}): Receipt {
  return {
    id: `rcpt-${targetRevision}-${decisionId}`,
    recordId: `rec-${targetRevision}`,
    decisionId,
    bundleId: "notes:rounds",
    targetRevision,
    action: "request-changes",
    note: "",
    timestamp: "2026-12-29T00:00:00.000Z",
    status: "active",
    ...overrides,
  };
}

test("computePacketDecisionStats ignores retired request-changes receipts when bundle has no active decisions", () => {
  const retiredReceipt = receiptFixture("notes:rounds::retired", "r1+p1", { action: "request-changes" });
  const stats = computePacketDecisionStats(
    { bundleId: "notes:rounds", pendingCount: 0, approvedCount: 0, changesRequestedCount: 0 },
    [],
    [retiredReceipt],
    true,
    new Set(),
  );
  expect(stats.state).toBe("none");
  expect(stats.changesRequested).toBe(0);

  const v1Stats = computePacketDecisionStats(
    { bundleId: "notes:rounds", pendingCount: 0, approvedCount: 2, changesRequestedCount: 0 },
    [],
    [retiredReceipt],
    true,
    new Set(),
  );
  expect(v1Stats).toMatchObject({ state: "approved", approved: 2, changesRequested: 0 });

  const priorOnly = receiptFixture("notes:rounds::approve", "r1+p1", { action: "request-changes" });
  const activeNext = decisionFixture("notes:rounds::approve", "r1+p2");
  expect(
    computePacketDecisionStats({ bundleId: "notes:rounds" }, [activeNext], [priorOnly], true, new Set()).state,
  ).toBe("pending");
});

test("pruneStaleDecisionDrafts clears drafts only for advanced or removed decisions", () => {
  const keep = decisionFixture("notes:rounds::keep", "r1+p2");
  const advance = decisionFixture("notes:rounds::advance", "r1+p1");
  const removed = decisionFixture("notes:rounds::removed", "r1+p1");
  const drafts = {
    editing: new Set([keep.id, advance.id, removed.id]),
    draftNote: new Map([[keep.id, "keep note"], [advance.id, "advance note"], [removed.id, "removed note"]]),
    selectedOption: new Map([[advance.id, "opt-a"], [removed.id, "opt-b"]]),
    selectedIntent: new Map([[keep.id, "approve"], [advance.id, "request-changes"]]),
  };
  const nextDecisions = [
    keep,
    { ...advance, targetRevision: "r1+p2" },
  ];

  pruneStaleDecisionDrafts(drafts, [keep, advance, removed], nextDecisions);

  expect([...drafts.editing]).toEqual([keep.id]);
  expect(drafts.draftNote.get(keep.id)).toBe("keep note");
  expect(drafts.selectedIntent.get(keep.id)).toBe("approve");
  expect(drafts.draftNote.has(advance.id)).toBe(false);
  expect(drafts.selectedOption.has(advance.id)).toBe(false);
  expect(drafts.selectedIntent.has(advance.id)).toBe(false);
  expect(drafts.editing.has(removed.id)).toBe(false);
  expect(drafts.draftNote.has(removed.id)).toBe(false);
  expect(drafts.selectedOption.has(removed.id)).toBe(false);
});
