import { describe, expect, test } from "bun:test";
import {
  dictionaries,
  formatCount,
  localizeDecision,
  resolveSessionLocale,
  type KeyValueStorage,
} from "./locale";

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
});
