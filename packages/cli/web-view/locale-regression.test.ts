import { describe, expect, test } from "bun:test";
import {
  dictionaries,
  formatCount,
  formatEvidenceEnum,
  localizeDecision,
  resolveSessionLocale,
  type KeyValueStorage,
} from "./locale";
import { actionDisplayLabel } from "./stage-history";

function memoryStorage(initial: Record<string, string> = {}): KeyValueStorage {
  const values = new Map(Object.entries(initial));
  return {
    getItem: (key) => values.get(key) ?? null,
    setItem: (key, value) => {
      values.set(key, value);
    },
  };
}

describe("R3: session locale override", () => {
  test("explicit server zh or en wins over saved preference and browser language", () => {
    const savedZh = memoryStorage({ "mstar-view-locale": "zh" });
    const savedEn = memoryStorage({ "mstar-view-locale": "en" });

    expect(resolveSessionLocale("en", savedZh, "zh-CN")).toBe("en");
    expect(resolveSessionLocale("zh", savedEn, "en-US")).toBe("zh");
    expect(resolveSessionLocale("en", memoryStorage(), "zh-TW")).toBe("en");
    expect(resolveSessionLocale("zh", memoryStorage(), "en-GB")).toBe("zh");
  });

  test("localizes system approvals from structured approvalFile and targetRevision while preserving authored decisions", () => {
    const options = [
      { id: "approve", label: "Approve", recommended: true },
      { id: "request-changes", label: "Request changes", recommended: false },
    ];
    const approval = {
      bundleId: "notes:demo",
      decisionKey: "approve",
      targetRevision: "r1+p2",
      kind: "approval" as const,
      approvalFile: "goal-contract.md" as const,
      title: "Approve Goal Contract",
      prompt: "Approve goal-contract.md at r1+p2.",
      options,
    };
    const zh = localizeDecision(approval, "zh");
    expect(zh.title).toBe("批准目标契约");
    expect(zh.prompt).toBe("批准 goal-contract.md（r1+p2）。");
    expect(localizeDecision(approval, "en")).toEqual(approval);

    const compass = {
      ...approval,
      targetRevision: "r2",
      approvalFile: "delivery-compass.md" as const,
      title: "Approve Goal Contract",
      prompt: "English chrome text must not drive zh localization.",
    };
    expect(localizeDecision(compass, "zh").title).toBe("批准交付指南");
    expect(localizeDecision(compass, "zh").prompt).toBe("批准 delivery-compass.md（r2）。");

    const authored = {
      bundleId: "notes:demo",
      decisionKey: "approve",
      targetRevision: "r3",
      kind: "approval" as const,
      title: "Approve Goal Contract",
      prompt: "Approve goal-contract.md at r3.",
      options,
    };
    expect(localizeDecision(authored, "zh")).toEqual(authored);
  });

  test("uses en singular forms for one decision waiting and one metadata field", () => {
    expect(formatCount(dictionaries.en.decisionsWaiting, 1, dictionaries.en.decisionsWaitingSingular)).toBe(
      "1 decision waiting",
    );
    expect(formatCount(dictionaries.en.decisionsWaiting, 2, dictionaries.en.decisionsWaitingSingular)).toBe(
      "2 decisions waiting",
    );
    expect(formatCount(dictionaries.en.metadataFields, 1, dictionaries.en.metadataFieldsSingular)).toBe(
      "Document metadata · 1 field",
    );
    expect(formatCount(dictionaries.en.metadataFields, 3, dictionaries.en.metadataFieldsSingular)).toBe(
      "Document metadata · 3 fields",
    );
    expect(formatCount(dictionaries.zh.decisionsWaiting, 1, dictionaries.zh.decisionsWaitingSingular)).toBe(
      "1 项决策待定",
    );
    expect(formatCount(dictionaries.en.historyPreserved, 1, dictionaries.en.historyPreservedSingular)).toBe(
      "1 superseded receipt preserved in owner-decisions.md (never deleted)",
    );
    expect(formatCount(dictionaries.en.historyPreserved, 2, dictionaries.en.historyPreservedSingular)).toBe(
      "2 superseded receipts preserved in owner-decisions.md (never deleted)",
    );
  });

  test("formats localized sidebar window counts and manual load-more labels", () => {
    expect(
      dictionaries.zh.sidebarShowing.replace("{shown}", "20").replace("{total}", "40"),
    ).toBe("已显示 20 / 40");
    expect(
      dictionaries.en.sidebarShowing.replace("{shown}", "20").replace("{total}", "40"),
    ).toBe("Showing 20 of 40");
    expect(dictionaries.zh.loadMore).toBe("加载更多");
    expect(dictionaries.en.loadMore).toBe("Load more");
  });

  test("formats localized process and sub-files section titles", () => {
    expect(formatCount(dictionaries.zh.processSubFiles, 12)).toBe("过程与子目录文件 (12)");
    expect(formatCount(dictionaries.en.processSubFiles, 12)).toBe("Process & sub-files (12)");
  });

  test("auto keeps the saved preference first and otherwise uses browser detection", () => {
    expect(resolveSessionLocale("auto", memoryStorage({ "mstar-view-locale": "en" }), "zh-CN")).toBe("en");
    expect(resolveSessionLocale("auto", memoryStorage({ "mstar-view-locale": "zh" }), "en-US")).toBe("zh");
    expect(resolveSessionLocale("auto", memoryStorage(), "zh-CN")).toBe("zh");
    expect(resolveSessionLocale("auto", memoryStorage(), "en-US")).toBe("en");
    expect(resolveSessionLocale(undefined, memoryStorage({ "mstar-view-locale": "zh" }), "en-US")).toBe("zh");
    expect(resolveSessionLocale("bogus", memoryStorage(), "zh-TW")).toBe("zh");
  });

  test("localizes engine-derived Steering Memo titles in zh while leaving Finding prompt and options verbatim", () => {
    const memo = {
      bundleId: "evidence:ev-alpha",
      decisionKey: "steering:SM-001",
      targetRevision: "r1+p2",
      kind: "steering" as const,
      title: "Steering Memo SM-001",
      prompt: "Sticky CTA overlaps promo input by 12px on 390px viewport. Keep verbatim.",
      options: [
        { id: "fix-reverify", label: "Fix and re-verify", recommended: true },
        { id: "owner-waive", label: "Owner waive", recommended: false },
      ],
    };
    const zh = localizeDecision(memo, "zh");
    expect(zh.title).toBe("方向备忘录 SM-001");
    expect(zh.prompt).toBe(memo.prompt);
    expect(zh.options).toEqual(memo.options);
    expect(localizeDecision(memo, "en")).toEqual(memo);

    const customTitle = { ...memo, title: "CP1 方向裁决 — authored title" };
    expect(localizeDecision(customTitle, "zh")).toEqual(customTitle);
  });

  test("formats evidence metadata enums in zh with original enum values preserved and leaves en raw", () => {
    expect(formatEvidenceEnum("verdict", "on-track", "zh")).toBe("推进正常 (on-track)");
    expect(formatEvidenceEnum("verdict", "impl-drift", "zh")).toBe("实现漂移 (impl-drift)");
    expect(formatEvidenceEnum("verdict", "prototype-drift", "zh")).toBe("原型漂移 (prototype-drift)");
    expect(formatEvidenceEnum("verdict", "evidence-missing", "zh")).toBe("证据缺失 (evidence-missing)");
    expect(formatEvidenceEnum("verdict", "goal-or-assumption-break", "zh")).toBe("目标或假设破坏 (goal-or-assumption-break)");

    expect(formatEvidenceEnum("baseStatus", "captured", "zh")).toBe("已采集 (captured)");
    expect(formatEvidenceEnum("baseStatus", "feature-absent", "zh")).toBe("新功能缺席 (feature-absent)");
    expect(formatEvidenceEnum("baseStatus", "not-applicable", "zh")).toBe("不适用 (not-applicable)");

    expect(formatEvidenceEnum("verificationSurface", "visual", "zh")).toBe("视觉 (visual)");
    expect(formatEvidenceEnum("verificationSurface", "behavioral", "zh")).toBe("行为 (behavioral)");
    expect(formatEvidenceEnum("verificationSurface", "none", "zh")).toBe("无 (none)");

    expect(formatEvidenceEnum("verificationCadence", "sync-checkpoint", "zh")).toBe("同步检查点 (sync-checkpoint)");
    expect(formatEvidenceEnum("verificationCadence", "async-sidecar", "zh")).toBe("异步伴随 (async-sidecar)");
    expect(formatEvidenceEnum("verificationCadence", "ad-hoc", "zh")).toBe("临时验证 (ad-hoc)");
    expect(formatEvidenceEnum("verificationCadence", "external-e2e", "zh")).toBe("外部端到端 (external-e2e)");
    expect(formatEvidenceEnum("verificationCadence", "final", "zh")).toBe("终验 (final)");

    expect(formatEvidenceEnum("verdict", "custom-verdict", "zh")).toBe("custom-verdict");
    expect(formatEvidenceEnum("verdict", "toString", "zh")).toBe("toString");
    expect(formatEvidenceEnum("verdict", "constructor", "zh")).toBe("constructor");
    expect(formatEvidenceEnum("verdict", "on-track", "en")).toBe("on-track");
    expect(formatEvidenceEnum("baseStatus", "feature-absent", "en")).toBe("feature-absent");
    expect(formatEvidenceEnum("verificationSurface", "visual", "en")).toBe("visual");
    expect(formatEvidenceEnum("verificationCadence", "async-sidecar", "en")).toBe("async-sidecar");
  });

  test("maintains zh/en parity and non-empty UX v2 chrome labels", () => {
    const requiredV2Keys = [
      "dockTitle",
      "copyOrche",
      "resolveMemoTitle",
      "copyCommand",
      "scaleFit",
      "scaleOneToOne",
      "stateApproved",
      "stateChangesRequested",
      "changesRequestedCount",
      "zenMode",
    ];
    expect(Object.keys(dictionaries.zh).sort()).toEqual(Object.keys(dictionaries.en).sort());
    for (const key of requiredV2Keys) {
      expect(dictionaries.zh[key]?.trim().length).toBeGreaterThan(0);
      expect(dictionaries.en[key]?.trim().length).toBeGreaterThan(0);
    }
  });

  test("translates zh chrome labels to Chinese instead of falling back to English", () => {
    const keys = [
      "dockTitle",
      "confirmChoice",
      "copyOrche",
      "openDrawer",
      "singleSourceTree",
      "zenMode",
    ];
    for (const key of keys) {
      const zh = dictionaries.zh[key] ?? "";
      expect(zh).not.toBe("");
      expect(zh).not.toBe(dictionaries.en[key]);
      expect(/[\u4e00-\u9fff]/.test(zh)).toBe(true);
    }
  });

  test("provides localized prior-round receipt and pin drawer labels", () => {
    expect(formatCount(dictionaries.zh.priorRounds!, 3)).toBe("历史轮次 (3)");
    expect(formatCount(dictionaries.zh.priorRoundPins!, 2)).toBe("历史轮次批注 (2)");
    expect(formatCount(dictionaries.en.priorRounds!, 3)).toBe("Prior rounds (3)");
    expect(formatCount(dictionaries.en.priorRoundPins!, 2)).toBe("Prior-round pins (2)");
  });

  test("unifies zh request-changes label as 要求修改 across locale and history display", () => {
    expect(dictionaries.zh.requestChanges).toBe("要求修改");
    expect(dictionaries.en.requestChanges).toBe("Request changes");
    expect(actionDisplayLabel("request-changes", "zh")).toBe("要求修改");
    expect(actionDisplayLabel("request-changes", "en")).toBe("Request changes");
    expect(Object.keys(dictionaries.zh).sort()).toEqual(Object.keys(dictionaries.en).sort());
  });
});
