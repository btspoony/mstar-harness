import { describe, expect, test } from "bun:test";
import type {
  ViewDecisionOption,
  ViewPacket,
  ViewPendingDecision,
  ViewRoot,
} from "../../engine/src/domains/view/types";
import {
  dictionaries,
  detectLocale,
  loadLocale,
  localizeDecision,
  resolveLocale,
  saveLocale,
} from "./locale";
import {
  VIEWPORT_PRESETS,
  addPin,
  clearPins,
  filterPackets,
  isOfflineAssetUrl,
  loadPins,
  nextPendingDecision,
  parsePacketsResponse,
  removePin,
} from "./state";

function createMemoryStorage() {
  const entries = new Map<string, string>();
  return {
    getItem(key: string): string | null {
      return entries.get(key) ?? null;
    },
    setItem(key: string, value: string): void {
      entries.set(key, value);
    },
    get storedCount(): number {
      return entries.size;
    },
  };
}

describe("locale.ts chrome dictionaries", () => {
  const requiredKeys = [
    "appTitle",
    "searchPlaceholder",
    "pendingOnly",
    "nextPending",
    "allDecided",
    "rootAll",
    "rootNotes",
    "rootIterations",
    "rootEvidence",
    "approve",
    "revise",
    "pins",
  ];

  test("zh and en cover required chrome keys with identical key sets and no blank values", () => {
    for (const locale of ["zh", "en"] as const) {
      const dict = dictionaries[locale];
      for (const key of requiredKeys) {
        const value = dict[key];
        expect(typeof value).toBe("string");
        expect(value.trim().length).toBeGreaterThan(0);
      }
    }
    expect(Object.keys(dictionaries.zh).sort()).toEqual(Object.keys(dictionaries.en).sort());
  });
});

describe("locale.ts locale selection and persistence", () => {
  test("detectLocale maps zh-* to zh, en-* to en, and falls back safely", () => {
    expect(detectLocale("zh-CN")).toBe("zh");
    expect(detectLocale("zh-TW")).toBe("zh");
    expect(detectLocale("zh")).toBe("zh");
    expect(detectLocale("en-US")).toBe("en");
    expect(detectLocale("en-GB")).toBe("en");
    expect(detectLocale("en")).toBe("en");

    for (const fallback of [undefined, null, "", "fr-FR", "ja-JP"]) {
      expect(["zh", "en"]).toContain(detectLocale(fallback));
    }
  });

  test("explicit locale overrides auto-detection while auto and invalid values fall back", () => {
    expect(resolveLocale("en", "zh-CN")).toBe("en");
    expect(resolveLocale("zh", "en-US")).toBe("zh");
    expect(resolveLocale("auto", "zh-CN")).toBe("zh");
    expect(resolveLocale("auto", "en-GB")).toBe("en");
    expect(resolveLocale(null, "en-US")).toBe("en");
    expect(resolveLocale(undefined, "zh-TW")).toBe("zh");
    expect(["zh", "en"]).toContain(resolveLocale("fr", "zh-CN"));
  });

  test("saveLocale persists through an injected storage adapter and overrides auto-detection", () => {
    const storage = createMemoryStorage();
    expect(loadLocale(storage, "en-US")).toBe("en");

    saveLocale(storage, "zh");
    expect(storage.storedCount).toBeGreaterThan(0);
    expect(loadLocale(storage, "en-US")).toBe("zh");

    saveLocale(storage, "en");
    expect(loadLocale(storage, "zh-CN")).toBe("en");
  });
});

describe("locale.ts authored decision content", () => {
  const options: ViewDecisionOption[] = [
    { id: "opt-a", label: "保留两段式结算（推荐）\n理由：改动最小", recommended: true },
    { id: "opt-b", label: "Keep single-page express checkout — rationale: fewer clicks", recommended: false },
  ];
  const authoredZh: ViewPendingDecision & { rationale: string } = {
    bundleId: "bundle-checkout",
    decisionKey: "decision-layout",
    targetRevision: "r3",
    kind: "choice",
    title: "确认结算页布局方向？",
    prompt: "移动端 390px 下吸底按钮遮挡了优惠码输入框，请选择处理方案（保留原文，不翻译）。",
    rationale: "选择依据：转化漏斗第 2 步流失率最高；Next: 复核 p3。",
    options,
  };
  const authoredEn: ViewPendingDecision & { rationale: string } = {
    bundleId: "bundle-billing",
    decisionKey: "decision-approve",
    targetRevision: "p2",
    kind: "approval",
    title: "Approve p2 prototype?",
    prompt: "确认 p2 原型并允许进入下一轮证据采集 — bilingual prompt must stay as authored.",
    rationale: "Owner note: 保留英文与中文混合原文。",
    options,
  };

  test("returns prompts, option labels, and rationales verbatim in both locales", () => {
    for (const input of [authoredZh, authoredEn]) {
      for (const locale of ["zh", "en"] as const) {
        const result = localizeDecision(input, locale);
        expect(result).toEqual(input);
        expect(result.prompt).toBe(input.prompt);
        expect(result.title).toBe(input.title);
        expect(result.rationale).toBe(input.rationale);
        expect(result.options.map((o: ViewDecisionOption) => o.label)).toEqual(
          input.options.map((o) => o.label),
        );
      }
    }
  });
});

type FixturePacket = ViewPacket & { pendingCount: number };

function makePacket(
  root: ViewRoot,
  bundleId: string,
  title: string,
  relPath: string,
  pendingCount: number,
): FixturePacket {
  return {
    root,
    bundleId,
    title,
    relPath,
    bundleDir: `/${root}/${bundleId}`,
    files: [{ relPath: `${relPath}/goal-contract.md`, kind: "markdown" }],
    pendingCount,
  };
}

describe("state.ts packet filtering and next-pending navigation", () => {
  const packets: FixturePacket[] = [
    makePacket("notes", "checkout", "Checkout Flow Redesign", "notes/2026-12-23/checkout", 1),
    makePacket("iterations", "billing", "Billing Invoice Stack", "iterations/iter-billing", 0),
    makePacket("evidence", "verify-checkout", "Checkout UI Verify Pack", "evidence/verify-ui", 2),
  ];

  test("filters by root, pending-only, search, and combined criteria", () => {
    expect(filterPackets(packets, { root: "notes", pendingOnly: false, search: "" }).map((p) => p.bundleId)).toEqual([
      "checkout",
    ]);
    expect(
      filterPackets(packets, { root: "all", pendingOnly: true, search: "" }).map((p) => p.bundleId),
    ).toEqual(["checkout", "verify-checkout"]);
    expect(
      filterPackets(packets, { root: "all", pendingOnly: false, search: "  CHECKOUT  " }).map((p) => p.bundleId),
    ).toEqual(["checkout", "verify-checkout"]);
    expect(
      filterPackets(packets, { root: "all", pendingOnly: false, search: "evidence/verify-ui" }).map(
        (p) => p.bundleId,
      ),
    ).toEqual(["verify-checkout"]);
    expect(
      filterPackets(packets, { root: "notes", pendingOnly: true, search: "billing" }),
    ).toEqual([]);
    expect(filterPackets(packets, { root: "all", pendingOnly: false, search: "   " })).toEqual(packets);
  });

  test("next-pending cycles through pending items and returns null when none remain", () => {
    const items = [
      { id: "d1", pending: true },
      { id: "d2", pending: false },
      { id: "d3", pending: true },
    ];
    expect(nextPendingDecision(items, null)?.id).toBe("d1");
    expect(nextPendingDecision(items, "d1")?.id).toBe("d3");
    expect(nextPendingDecision(items, "d3")?.id).toBe("d1");

    const allDecided = items.map((item) => ({ ...item, pending: false }));
    expect(nextPendingDecision(allDecided, "d1")).toBeNull();
    expect(nextPendingDecision([], null)).toBeNull();
  });
});

describe("state.ts review pins via session-storage adapter", () => {
  test("adds, removes, and clears pins persisted through the injected adapter", () => {
    const storage = createMemoryStorage();
    expect(loadPins(storage)).toEqual([]);

    const first = { id: "pin-1", target: "notes/checkout/goal-contract.md#goals", text: "确认首屏按钮文案" };
    const second = { id: "pin-2", target: "prototypes/p2.html", text: "Check 390px CTA overlap" };

    expect(addPin(storage, first)).toEqual([first]);
    expect(addPin(storage, second)).toEqual([first, second]);
    expect(loadPins(storage)).toEqual([first, second]);

    expect(removePin(storage, "pin-1")).toEqual([second]);
    expect(loadPins(storage)).toEqual([second]);
    expect(removePin(storage, "missing-pin")).toEqual([second]);

    expect(clearPins(storage)).toEqual([]);
    expect(loadPins(storage)).toEqual([]);
  });
});

describe("state.ts boot packet response", () => {
  test("non-ok /api/packets responses become structured errors instead of API packets", () => {
    const refused = parsePacketsResponse(409, false, {
      refusal: {
        status: 409,
        code: "view.target-ambiguous",
        path: "Shared",
        reason: "target matches 2 view packets",
        recovery: "Run mstar view decisions to list bundle ids.",
      },
    });
    expect(refused.kind).toBe("error");
    if (refused.kind !== "error") throw new Error("expected structured boot refusal");
    expect(refused.refusal).toMatchObject({
      status: 409,
      code: "view.target-ambiguous",
      path: "Shared",
      reason: "target matches 2 view packets",
      recovery: "Run mstar view decisions to list bundle ids.",
    });
    expect("packets" in refused).toBe(false);

    const fallback = parsePacketsResponse(502, false, null);
    expect(fallback.kind).toBe("error");
    if (fallback.kind !== "error") throw new Error("expected fallback boot refusal");
    expect(fallback.refusal).toMatchObject({ status: 502, path: "/api/packets", reason: "HTTP 502" });

    const ok = parsePacketsResponse(200, true, {
      packets: [{ root: "notes", bundleId: "notes:a", title: "A", relPath: "2026-12-23/a", files: [] }],
      readOnly: true,
    });
    expect(ok.kind).toBe("api");
    if (ok.kind !== "api") throw new Error("expected api boot packets");
    expect(ok.readOnly).toBe(true);
    expect(ok.packets[0]?.bundleId).toBe("notes:a");
  });
});

describe("state.ts prototype viewport presets and offline URL admission", () => {
  test("viewport presets are exactly Desktop 1440, iPad 768, Mobile 390", () => {
    expect(VIEWPORT_PRESETS.map((preset) => preset.label)).toEqual([
      "Desktop 1440",
      "iPad 768",
      "Mobile 390",
    ]);
    expect(VIEWPORT_PRESETS.map((preset) => preset.width)).toEqual([1440, 768, 390]);
  });

  test("admits local relative and capability routes while rejecting remote HTTP(S) URLs", () => {
    for (const allowed of [
      "styles.css",
      "./app.js",
      "../icons/logo.svg",
      "/styles.css",
      "/sandbox/cap-abc123/prototypes/p2.html",
      "/api/document?root=notes&relPath=goal-contract.md",
    ]) {
      expect(isOfflineAssetUrl(allowed)).toBe(true);
    }

    for (const remote of [
      "http://example.com/app.js",
      "https://cdn.example.com/app.js",
      "HTTPS://CDN.EXAMPLE.COM/style.css",
      "//cdn.example.com/app.js",
    ]) {
      expect(isOfflineAssetUrl(remote)).toBe(false);
    }
  });
});
