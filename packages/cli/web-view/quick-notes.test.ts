import { describe, expect, test } from "bun:test";
import { buildQuickNotes, type QuickNotesDecisionInput, type QuickNotesInput, type QuickNotesReceiptInput } from "./quick-notes";

const BUNDLE_ID = "checkout-review";

function makeDecision(
  id: string,
  overrides: Partial<QuickNotesDecisionInput> = {},
): QuickNotesDecisionInput {
  return {
    id,
    bundleId: BUNDLE_ID,
    decisionKey: id,
    targetRevision: "r1+p1",
    kind: "choice",
    title: `Title ${id}`,
    prompt: `Prompt ${id}`,
    options: [
      { id: "opt-a", label: "Option A", recommended: true },
      { id: "opt-b", label: "Option B", recommended: false },
    ],
    ...overrides,
  };
}

function makeReceipt(
  decisionId: string,
  overrides: Partial<QuickNotesReceiptInput> = {},
): QuickNotesReceiptInput {
  return {
    id: `rcpt-${decisionId}`,
    recordId: `OD-${decisionId}`,
    decisionId,
    bundleId: BUNDLE_ID,
    targetRevision: "r1+p1",
    action: "choose-option",
    selectedOption: "opt-a",
    note: "Owner note",
    timestamp: "2026-12-25T08:00:00.000Z",
    status: "active",
    ...overrides,
  };
}

function makeInput(overrides: Partial<QuickNotesInput> = {}): QuickNotesInput {
  return {
    bundleId: BUNDLE_ID,
    decisions: [],
    receipts: [],
    apiMode: true,
    serverPending: new Set<string>(),
    ...overrides,
  };
}

function deepFreeze<T>(value: T): T {
  if (value && typeof value === "object" && !Object.isFrozen(value)) {
    if (value instanceof Set) {
      for (const item of value) deepFreeze(item);
    } else {
      for (const key of Reflect.ownKeys(value)) {
        deepFreeze((value as Record<PropertyKey, unknown>)[key]);
      }
    }
    Object.freeze(value);
  }
  return value;
}

describe("buildQuickNotes", () => {
  test("pending: keeps verbatim title/prompt/options in pending and nextActions without blockers", () => {
    const choices = makeDecision("choice-1", {
      title: "Choose checkout flow",
      prompt: "Pick the checkout flow to ship",
      options: [{ id: "one-page", label: "One-page checkout", recommended: true }],
    });
    const approval = makeDecision("approve", {
      kind: "approval",
      title: "Approve revision",
      prompt: "Approve r1+p1 for delivery",
    });
    const model = buildQuickNotes(
      makeInput({
        decisions: [choices, approval],
        serverPending: new Set(["choice-1", "approve"]),
      }),
    );

    expect(model.pending).toHaveLength(2);
    expect(model.pending[0]).toMatchObject({
      id: "choice-1",
      title: "Choose checkout flow",
      prompt: "Pick the checkout flow to ship",
      options: [{ id: "one-page", label: "One-page checkout", recommended: true }],
    });
    expect(model.pending[0]?.stale).toBeUndefined();
    expect(model.pending[1]).toMatchObject({
      id: "approve",
      title: "Approve revision",
      prompt: "Approve r1+p1 for delivery",
      options: approval.options,
    });
    expect(model.nextActions).toEqual([
      { id: "choice-1", kind: "choice", title: "Choose checkout flow", targetRevision: "r1+p1" },
      { id: "approve", kind: "approval", title: "Approve revision", targetRevision: "r1+p1" },
    ]);
    expect(model.blockers).toEqual([]);
    expect(model.recorded).toEqual([]);
  });

  test("recorded: maps decided decision from its matching active receipt", () => {
    const decided = makeDecision("choice-1", { title: "Decided choice" });
    const stillOpen = makeDecision("choice-2", { title: "Still open" });
    const activeReceipt = makeReceipt("choice-1", {
      id: "rcpt-100",
      action: "approve",
      selectedOption: "opt-b",
      note: "Ship the simpler option",
      timestamp: "2026-12-25T09:30:00.000Z",
    });
    const model = buildQuickNotes(
      makeInput({
        decisions: [decided, stillOpen],
        receipts: [activeReceipt],
        serverPending: new Set(["choice-2"]),
      }),
    );

    expect(model.pending.map((item) => item.id)).toEqual(["choice-2"]);
    expect(model.recorded).toEqual([
      {
        id: "choice-1",
        kind: "choice",
        title: "Decided choice",
        targetRevision: "r1+p1",
        action: "approve",
        selectedOption: "opt-b",
        note: "Ship the simpler option",
        receiptId: "rcpt-100",
        receiptTargetRevision: "r1+p1",
        timestamp: "2026-12-25T09:30:00.000Z",
      },
    ]);
    expect(model.nextActions.map((item) => item.id)).toEqual(["choice-2"]);
  });

  test("stale receipt: surfaces stale from/to on pending item when active receipt targets older revision", () => {
    const current = makeDecision("choice-1", { targetRevision: "r1+p2" });
    const oldReceipt = makeReceipt("choice-1", { targetRevision: "r1+p1" });
    const model = buildQuickNotes(
      makeInput({
        decisions: [current],
        receipts: [oldReceipt],
        serverPending: new Set(["choice-1"]),
      }),
    );

    expect(model.pending).toHaveLength(1);
    expect(model.pending[0]).toMatchObject({
      id: "choice-1",
      targetRevision: "r1+p2",
      stale: { from: "r1+p1", to: "r1+p2" },
    });
    expect(model.recorded).toEqual([]);
    expect(model.priorRecorded).toEqual([
      expect.objectContaining({ receiptId: oldReceipt.id, receiptTargetRevision: "r1+p1" }),
    ]);
    expect(model.nextActions).toEqual([
      { id: "choice-1", kind: "choice", title: current.title, targetRevision: "r1+p2" },
    ]);
  });

  test("stale steering blocker: undecided steering with older active receipt carries stale on blocker and pending", () => {
    const steering = makeDecision("steer-stale", { kind: "steering", targetRevision: "r1+p2" });
    const oldReceipt = makeReceipt("steer-stale", { targetRevision: "r1+p1", action: "owner-waive" });
    const model = buildQuickNotes(
      makeInput({
        decisions: [steering],
        receipts: [oldReceipt],
        apiMode: true,
        serverPending: new Set(["steer-stale"]),
      }),
    );

    const blocker = model.blockers[0];
    expect(blocker).toMatchObject({
      kind: "steering",
      id: "steer-stale",
      stale: { from: "r1+p1", to: "r1+p2" },
    });
    expect(model.pending[0]?.stale).toEqual({ from: "r1+p1", to: "r1+p2" });
  });

  test("stale predicate parity: non-monotonic revisions follow isDecisionStale in non-API mode and strict inequality in API mode", () => {
    const steering = makeDecision("steer-nonmono", { kind: "steering", targetRevision: "r1" });
    const receipt = makeReceipt("steer-nonmono", { targetRevision: "r2", action: "owner-waive" });

    const fixtureModel = buildQuickNotes(
      makeInput({ decisions: [steering], receipts: [receipt], apiMode: false }),
    );
    expect(fixtureModel.blockers[0]?.kind).toBe("steering");
    expect(fixtureModel.blockers[0] && "stale" in fixtureModel.blockers[0]).toBe(false);

    const apiModel = buildQuickNotes(
      makeInput({
        decisions: [steering],
        receipts: [receipt],
        apiMode: true,
        serverPending: new Set(["steer-nonmono"]),
      }),
    );
    expect(apiModel.blockers[0]).toMatchObject({
      kind: "steering",
      stale: { from: "r2", to: "r1" },
    });
  });

  test("priorRecorded: orphan, retired, superseded, and prior-round receipts stay out of recorded", () => {
    const current = makeDecision("choice-current", { targetRevision: "r1+p2", title: "Current round" });
    const currentReceipt = makeReceipt("choice-current", {
      id: "rcpt-current",
      targetRevision: "r1+p2",
      action: "approve",
    });
    const oldSameKeyReceipt = makeReceipt("choice-current", {
      id: "rcpt-prior",
      targetRevision: "r1+p1",
      action: "request-changes",
    });
    const orphanActive = makeReceipt("gone-decision", {
      id: "rcpt-orphan",
      action: "owner-waive",
      note: "Waived after discussion",
    });
    const orphanSuperseded = makeReceipt("gone-decision", {
      id: "rcpt-old",
      status: "superseded",
    });
    const model = buildQuickNotes(
      makeInput({
        decisions: [current],
        receipts: [currentReceipt, oldSameKeyReceipt, orphanActive, orphanSuperseded],
        serverPending: new Set(),
      }),
    );

    expect(model.recorded).toHaveLength(1);
    expect(model.recorded[0]).toMatchObject({ id: "choice-current", title: "Current round", receiptId: "rcpt-current" });
    expect(model.priorRecorded.map((item) => item.receiptId)).toEqual([
      "rcpt-prior",
      "rcpt-orphan",
      "rcpt-old",
    ]);
    expect(model.priorRecorded.map((item) => item.receiptId)).not.toContain("rcpt-current");
    expect(model.priorRecorded[0]).toMatchObject({
      receiptId: "rcpt-prior",
      title: "request-changes",
      targetRevision: "r1+p1",
      receiptTargetRevision: "r1+p1",
    });
    expect(model.pending).toEqual([]);
  });

  test("steering blocker: undecided steering decision enters pending, blockers, and nextActions", () => {
    const steering = makeDecision("steer-1", {
      kind: "steering",
      title: "Steering memo 2026-01-02",
      prompt: "Scope drifted from checkout contract",
    });
    const model = buildQuickNotes(
      makeInput({
        decisions: [steering],
        serverPending: new Set(["steer-1"]),
      }),
    );

    expect(model.pending).toEqual([
      {
        id: "steer-1",
        kind: "steering",
        title: "Steering memo 2026-01-02",
        prompt: "Scope drifted from checkout contract",
        targetRevision: "r1+p1",
        options: steering.options,
      },
    ]);
    expect(model.blockers).toEqual([
      {
        kind: "steering",
        id: "steer-1",
        title: "Steering memo 2026-01-02",
        prompt: "Scope drifted from checkout contract",
        targetRevision: "r1+p1",
      },
    ]);
    expect(model.nextActions).toEqual([
      { id: "steer-1", kind: "steering", title: steering.title, targetRevision: "r1+p1" },
    ]);
  });

  test("steering blocker: decided steering with active receipt stays in blockers and recorded, not pending or nextActions", () => {
    const steering = makeDecision("steer-decided", {
      kind: "steering",
      title: "Steering memo still open",
      prompt: "Open memo file awaiting mstar verify resolve-memo",
    });
    const receipt = makeReceipt("steer-decided", {
      action: "fix-reverify",
    });
    const model = buildQuickNotes(
      makeInput({
        decisions: [steering],
        receipts: [receipt],
      }),
    );

    expect(model.recorded).toHaveLength(1);
    expect(model.recorded[0]).toMatchObject({
      id: "steer-decided",
      kind: "steering",
      action: "fix-reverify",
      receiptId: receipt.id,
    });
    expect(model.blockers).toEqual([
      {
        kind: "steering",
        id: "steer-decided",
        title: "Steering memo still open",
        prompt: "Open memo file awaiting mstar verify resolve-memo",
        targetRevision: "r1+p1",
      },
    ]);
    expect(model.pending).toEqual([]);
    expect(model.nextActions).toEqual([]);
  });

  test("evidence blocker: non-on-track verdict adds blocker while on-track or missing verdict adds none", () => {
    const steering = makeDecision("steer-1", { kind: "steering", title: "Open steering" });
    const needsAttention = buildQuickNotes(
      makeInput({
        decisions: [steering],
        serverPending: new Set(["steer-1"]),
        evidence: {
          verdict: "needs-attention",
          baseStatus: "diverged",
          baseReason: "Base moved 3 commits",
          checkpoints: [],
        },
      }),
    );
    expect(needsAttention.blockers).toEqual([
      expect.objectContaining({ kind: "steering", id: "steer-1" }),
      {
        kind: "evidence",
        verdict: "needs-attention",
        baseStatus: "diverged",
        baseReason: "Base moved 3 commits",
      },
    ]);

    const implDrift = buildQuickNotes(
      makeInput({ evidence: { verdict: "impl-drift", checkpoints: [] } }),
    );
    expect(implDrift.blockers).toEqual([
      { kind: "evidence", verdict: "impl-drift", baseStatus: undefined, baseReason: undefined },
    ]);

    for (const evidence of [
      { verdict: "on-track", checkpoints: [] },
      { checkpoints: [] },
      undefined,
    ]) {
      const model = buildQuickNotes(makeInput({ evidence }));
      expect(model.blockers).toEqual([]);
    }
  });

  test("empty state: returns five empty arrays without throwing", () => {
    const model = buildQuickNotes(makeInput());
    expect(model).toEqual({ pending: [], recorded: [], priorRecorded: [], blockers: [], nextActions: [] });
  });

  test("verbatim CJK text, bundleId filtering, and input immutability", () => {
    const cjkDecision = makeDecision("cjk-1", {
      kind: "lock",
      title: "方向锁定：结账流程支持组合支付",
      prompt: "是否将「组合支付 + 跨境结算」纳入本轮交付范围？（含附录 A.1）",
      options: [
        { id: "lock-in", label: "锁定该方向，不再变更", recommended: true },
        { id: "revise", label: "请求修订：缩小范围", recommended: false },
      ],
    });
    const cjkDecided = makeDecision("cjk-2", {
      title: "已拍板：默认开启发票抬头记忆",
      prompt: "请确认默认策略",
    });
    const otherBundleDecision = makeDecision("other-1", {
      bundleId: "other-bundle",
      title: "Other bundle decision",
    });
    const cjkReceipt = makeReceipt("cjk-2", {
      action: "锁定方向",
      selectedOption: "默认开启",
      note: "Owner 备注：逐字保留标点「」，、。！",
    });
    const otherBundleReceipt = makeReceipt("orphan-other", {
      bundleId: "other-bundle",
      action: "other-action",
    });

    const decisions = deepFreeze([cjkDecision, cjkDecided, otherBundleDecision]);
    const receipts = deepFreeze([cjkReceipt, otherBundleReceipt]);
    const decisionsSnapshot = structuredClone(decisions);
    const receiptsSnapshot = structuredClone(receipts);

    const model = buildQuickNotes(
      makeInput({
        decisions,
        receipts,
        serverPending: new Set(["cjk-1"]),
      }),
    );

    expect(model.pending).toHaveLength(1);
    expect(model.pending[0]?.title).toBe("方向锁定：结账流程支持组合支付");
    expect(model.pending[0]?.prompt).toBe("是否将「组合支付 + 跨境结算」纳入本轮交付范围？（含附录 A.1）");
    expect(model.pending[0]?.options).toEqual(cjkDecision.options);
    expect(model.nextActions).toEqual([
      {
        id: "cjk-1",
        kind: "lock",
        title: "方向锁定：结账流程支持组合支付",
        targetRevision: "r1+p1",
      },
    ]);
    expect(model.recorded).toHaveLength(1);
    expect(model.recorded[0]).toMatchObject({
      id: "cjk-2",
      title: "已拍板：默认开启发票抬头记忆",
      action: "锁定方向",
      selectedOption: "默认开启",
      note: "Owner 备注：逐字保留标点「」，、。！",
    });

    expect(decisions).toEqual(decisionsSnapshot);
    expect(receipts).toEqual(receiptsSnapshot);
  });
});
