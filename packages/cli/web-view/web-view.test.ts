import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";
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
import { renderSidebar } from "./sidebar";
import { renderFrontmatterHtml, renderSplitDocHtml } from "./stage-doc";
import {
  DEFAULT_PROTO_WIDTH,
  PROTO_VIEWPORT_PRESETS,
  SIDEBAR_PAGE_SIZE,
  VIEWPORT_PRESETS,
  addPin,
  adjacentFilteredPacket,
  applyPacketFilterChange,
  buildCanonicalPacketPath,
  clearPins,
  evidenceVerdictClass,
  filterPackets,
  groupPacketFiles,
  isFocusedTargetMode,
  isOfflineAssetUrl,
  loadPins,
  matchPacketFile,
  nextPendingDecision,
  packetDecisionSignal,
  packetFilterForTarget,
  packetFileLabels,
  parseDeeplinkLocation,
  parsePacketsResponse,
  protoFrameWidth,
  removePin,
  shortProtoBadge,
  shouldShowBackToAll,
  sidebarVisibleWindow,
  stripTokenFromSearch,
  visibleCountIncludingTarget,
} from "./state";
import type { ClientPacket } from "./state";
import type { AppState } from "./types";

type SidebarStubEl = {
  id: string;
  innerHTML: string;
  textContent: string;
  value: string;
  placeholder: string;
  hidden: boolean;
  className: string;
  classList: {
    add: (name: string) => void;
    remove: (name: string) => void;
    toggle: (name: string, force?: boolean) => void;
    contains: (name: string) => boolean;
  };
  setAttribute: (name: string, value: string) => void;
  getAttribute: (name: string) => string | null;
};

function makeSidebarDomStub() {
  const elements = new Map<string, SidebarStubEl>();
  const get = (id: string) => {
    let el = elements.get(id);
    if (!el) {
      const classes = new Set<string>();
      const attrs: Record<string, string> = {};
      el = {
        id,
        innerHTML: "",
        textContent: "",
        value: "",
        placeholder: "",
        hidden: false,
        className: "",
        classList: {
          add: (name) => void classes.add(name),
          remove: (name) => void classes.delete(name),
          toggle: (name, force) => {
            if (force ?? !classes.has(name)) classes.add(name);
            else classes.delete(name);
          },
          contains: (name) => classes.has(name),
        },
        setAttribute: (name, value) => {
          attrs[name] = value;
        },
        getAttribute: (name) => attrs[name] ?? null,
      };
      elements.set(id, el);
    }
    return el;
  };
  return {
    get,
    documentStub: {
      activeElement: null,
      getElementById: get,
    },
  };
}

function makeBaseAppState(overrides: Partial<AppState> = {}): AppState {
  return {
    locale: "en",
    theme: "light",
    packets: [],
    decisions: [],
    docs: new Map(),
    loadingDoc: false,
    loadError: null,
    refusal: null,
    activePacketId: "",
    activeFileRel: "",
    stageView: "markdown",
    splitMode: "single",
    splitDocRel: null,
    activeProtoSlot: "p2",
    slotP1Rel: null,
    slotP2Rel: null,
    protoWidth: "fit",
    oneToOne: false,
    pinModeArmed: false,
    root: "all",
    pendingOnly: false,
    search: "",
    sidebarVisibleCount: SIDEBAR_PAGE_SIZE,
    sidebarOpen: true,
    zenMode: false,
    processGroupsOpen: new Set(),
    dockMode: "wide",
    compactTop: false,
    dockOpen: true,
    sheetOpen: false,
    openPopover: null,
    focusedDecisionId: null,
    lastSpotlightId: null,
    editing: new Set(),
    selectedOption: new Map(),
    selectedIntent: new Map(),
    draftNote: new Map(),
    receipts: [],
    pins: [],
    pinAnchors: new Map(),
    pinDraft: null,
    apiMode: false,
    readOnly: false,
    evidMode: "sbs",
    evidLeftSlot: null,
    activeCheckpoint: null,
    evidAttempts: new Map(),
    curtainPct: 50,
    evidScenario: null,
    evidScenarioQuery: "",
    evidScenarioCategory: "all",
    sseDirty: false,
    sseConnected: true,
    sseDisconnectedOnce: false,
    sseLastEventAt: null,
    autoRefresh: false,
    records: [],
    serverPending: new Set(),
    submitting: new Set(),
    adhocDoc: null,
    scope: { mode: "all" },
    route: null,
    scopeLocked: false,
    copyLinkActive: false,
    copyOrcheActive: false,
    toastMessage: null,
    ...overrides,
  };
}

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

  test("keeps an in-filter target and resets root, search, or pending-only exclusions", () => {
    const matching = { root: "notes" as const, pendingOnly: false, search: "" };
    expect(packetFilterForTarget(packets, matching, "checkout")).toBe(matching);
    expect(packetFilterForTarget(packets, matching, undefined)).toBe(matching);

    const reset = { root: "all" as const, pendingOnly: false, search: "" };
    expect(
      packetFilterForTarget(packets, { root: "notes", pendingOnly: false, search: "" }, "verify-checkout"),
    ).toEqual(reset);
    expect(
      packetFilterForTarget(packets, { root: "all", pendingOnly: false, search: "billing" }, "verify-checkout"),
    ).toEqual(reset);
    expect(
      packetFilterForTarget(packets, { root: "all", pendingOnly: true, search: "" }, "billing"),
    ).toEqual(reset);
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

  test("loadPins accepts string or omitted revision and rejects non-string revision", () => {
    const storage = createMemoryStorage();
    const marked = { id: "pin-marked", target: "notes/checkout/p2.html", text: "本轮批注", revision: "r1+p2" };
    const legacy = { id: "pin-legacy", target: "notes/checkout/p2.html", text: "无标记旧批注" };
    addPin(storage, marked);
    addPin(storage, legacy);
    expect(loadPins(storage)).toEqual([marked, legacy]);

    storage.setItem(
      "mstar-view-pins",
      JSON.stringify([marked, legacy, { id: "pin-bad", target: "t", text: "bad", revision: 2 }]),
    );
    expect(loadPins(storage)).toEqual([marked, legacy]);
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

describe("state.ts sidebar pagination, resets, and filtered navigation", () => {
  const manyPackets = Array.from({ length: 45 }, (_, i) =>
    makePacket(
      i % 2 === 0 ? "notes" : "iterations",
      `pkt-${i}`,
      `Packet ${i}`,
      `notes/pkt-${i}`,
      i % 3 === 0 ? 1 : 0,
    ),
  );

  test("uses a 20-item page size and renders only the visible slice of filtered packets", () => {
    expect(SIDEBAR_PAGE_SIZE).toBe(20);
    const first = sidebarVisibleWindow(manyPackets, SIDEBAR_PAGE_SIZE);
    expect(first).toHaveLength(20);
    expect(first[0]?.bundleId).toBe("pkt-0");
    expect(first[19]?.bundleId).toBe("pkt-19");

    const second = sidebarVisibleWindow(manyPackets, 40);
    expect(second).toHaveLength(40);
    expect(second[20]?.bundleId).toBe("pkt-20");
    expect(sidebarVisibleWindow(manyPackets, 60)).toHaveLength(45);
  });

  test("resets the visible window on root, pending-only, and search changes only", () => {
    const current = { root: "all" as const, pendingOnly: false, search: "", sidebarVisibleCount: 40 };
    expect(applyPacketFilterChange(current, { root: "notes" })).toEqual({
      root: "notes",
      pendingOnly: false,
      search: "",
      sidebarVisibleCount: SIDEBAR_PAGE_SIZE,
    });
    expect(applyPacketFilterChange(current, { pendingOnly: true }).sidebarVisibleCount).toBe(SIDEBAR_PAGE_SIZE);
    expect(applyPacketFilterChange(current, { search: "checkout" }).sidebarVisibleCount).toBe(SIDEBAR_PAGE_SIZE);
    expect(applyPacketFilterChange(current, { search: "" }).sidebarVisibleCount).toBe(40);
  });

  test("expands the visible window to include a target without shrinking loaded items", () => {
    const target = manyPackets[27]!;
    const expanded = visibleCountIncludingTarget(manyPackets, 20, target.bundleId);
    expect(expanded).toBe(28);
    expect(sidebarVisibleWindow(manyPackets, expanded).some((p) => p.bundleId === target.bundleId)).toBe(true);

    expect(visibleCountIncludingTarget(manyPackets, 40, "pkt-2")).toBe(40);
    expect(visibleCountIncludingTarget(manyPackets, 20, "not-in-filter")).toBe(20);
    expect(visibleCountIncludingTarget(manyPackets, 20, null)).toBe(20);
  });

  test("j/k traversal steps through root, search, and pending-only filtered order", () => {
    const pendingNotes = filterPackets(manyPackets, { root: "notes", pendingOnly: true, search: "" });
    expect(pendingNotes.map((p) => p.bundleId)).toEqual([
      "pkt-0",
      "pkt-6",
      "pkt-12",
      "pkt-18",
      "pkt-24",
      "pkt-30",
      "pkt-36",
      "pkt-42",
    ]);
    expect(adjacentFilteredPacket(pendingNotes, "pkt-0", 1)?.bundleId).toBe("pkt-6");
    expect(adjacentFilteredPacket(pendingNotes, "pkt-6", -1)?.bundleId).toBe("pkt-0");
    expect(adjacentFilteredPacket(pendingNotes, "pkt-0", -1)?.bundleId).toBe("pkt-0");
    expect(adjacentFilteredPacket(pendingNotes, "pkt-42", 1)?.bundleId).toBe("pkt-42");
    expect(adjacentFilteredPacket(pendingNotes, null, 1)?.bundleId).toBe("pkt-0");
    expect(adjacentFilteredPacket([], null, 1)).toBeNull();

    const searchOnly = filterPackets(manyPackets, { root: "all", pendingOnly: false, search: "Packet 1" });
    expect(adjacentFilteredPacket(searchOnly, "pkt-1", 1)?.bundleId).toBe("pkt-10");
  });

  test("suppresses decided badge and green-dot state only when decisions and receipts are both zero", () => {
    expect(packetDecisionSignal(0, 0, 0)).toBe("none");
    expect(packetDecisionSignal(2, 0, 1)).toBe("pending");
    expect(packetDecisionSignal(2, 1, 0)).toBe("decided");
    expect(packetDecisionSignal(0, 1, 0)).toBe("decided");
  });
});

describe("state.ts two-tier packet file grouping and labels", () => {
  test("groups root docs and curated directories as primary and keeps Task 1 order without losing files", () => {
    const packetRel = "verify-ui";
    const files = [
      { relPath: "verify-ui/digest.md", kind: "markdown" },
      { relPath: "verify-ui/report.md", kind: "markdown" },
      { relPath: "verify-ui/prototypes/p2.html", kind: "prototype" },
      { relPath: "verify-ui/steering/notes.md", kind: "markdown" },
      { relPath: "verify-ui/guides/run.md", kind: "markdown" },
      { relPath: "verify-ui/specs/view.md", kind: "markdown" },
      { relPath: "verify-ui/assignments/task-1.md", kind: "markdown" },
      { relPath: "verify-ui/packets/review.md", kind: "markdown" },
      { relPath: "verify-ui/captures/cp-1/shot.png", kind: "image" },
      { relPath: "verify-ui/base/observation.md", kind: "markdown" },
      { relPath: "verify-ui/cp-1/observation.md", kind: "markdown" },
    ];
    const grouped = groupPacketFiles(packetRel, files);
    expect(grouped.primary.map((f) => f.relPath)).toEqual(files.slice(0, 6).map((f) => f.relPath));
    expect(grouped.process.map((f) => f.relPath)).toEqual(files.slice(6).map((f) => f.relPath));
    expect([...grouped.primary, ...grouped.process].length).toBe(files.length);
    expect(new Set([...grouped.primary, ...grouped.process].map((f) => f.relPath))).toEqual(
      new Set(files.map((f) => f.relPath)),
    );
  });

  test("supports standalone packet paths without stripping the filename prefix", () => {
    const files = [{ relPath: "2026-12-23/standalone.md", kind: "markdown" }];
    expect(groupPacketFiles("2026-12-23/standalone.md", files)).toEqual({ primary: files, process: [] });
  });

  test("labels duplicate basenames with the minimal distinguishing parent suffix", () => {
    const files = [
      { relPath: "ev/cp-1/observation.md" },
      { relPath: "ev/cp-2/observation.md" },
      { relPath: "ev/attempts/a/cp-1/observation.md" },
      { relPath: "ev/attempts/b/cp-1/observation.md" },
      { relPath: "ev/digest.md" },
      { relPath: "ev/notes/digest.md" },
    ];
    const labels = packetFileLabels("ev", files);
    expect(labels.get("ev/digest.md")).toBe("digest.md");
    expect(labels.get("ev/notes/digest.md")).toBe("notes/digest.md");
    expect(labels.get("ev/cp-1/observation.md")).toBe("cp-1/observation.md");
    expect(labels.get("ev/cp-2/observation.md")).toBe("cp-2/observation.md");
    expect(labels.get("ev/attempts/a/cp-1/observation.md")).toBe("a/cp-1/observation.md");
    expect(labels.get("ev/attempts/b/cp-1/observation.md")).toBe("b/cp-1/observation.md");
  });
});

describe("stage-doc.ts split-view document pane", () => {
  test("renders one frontmatter card before the split-view Markdown body", () => {
    const html = renderSplitDocHtml(
      {
        frontmatter: { revision: "r2", status: "ready-for-review" },
        html: "<p>Contract body</p>",
        toc: [],
        links: [],
      },
      { locale: "en" },
    );
    expect(html.match(/class="frontmatter"/g)?.length).toBe(1);
    expect(html).toContain("ready-for-review");
    expect(html.indexOf('class="frontmatter"')).toBeLessThan(html.indexOf('class="doc-body"'));
    expect(html).toContain("Contract body");
  });

  test("renders frontmatter decisions array as a concise key summary without raw JSON", () => {
    const fm = {
      revision: "r3",
      decisions: [
        { key: "landing_proto", kind: "choice", prompt: "Full prompt that should stay out of summary", options: [{ id: "a", label: "A" }] },
        { key: "ship_gate", kind: "lock", title: "Ship gate" },
      ],
    };
    const html = renderFrontmatterHtml(fm, "zh");
    expect(html.match(/class="frontmatter"/g)?.length).toBe(1);
    expect(html).toContain("2 items: landing_proto, ship_gate");
    expect(html).toContain("r3");
    expect(html).not.toContain("Full prompt");
    expect(html).not.toContain("&quot;options&quot;");
  });
});

describe("web-view production runtime hygiene", () => {
  test("contains zero test globals and zero offline fixture generators", () => {
    const files = readdirSync(import.meta.dir).filter(
      (name) => name.endsWith(".ts") && !name.endsWith(".test.ts"),
    );
    expect(files.length).toBeGreaterThan(0);
    for (const file of files) {
      const source = readFileSync(path.join(import.meta.dir, file), "utf8");
      expect(source).not.toContain("__mstarViewTest");
      expect(source).not.toContain("makeFixturePackets");
      expect(source).not.toContain("makeFixtureDecisions");
    }
  });
});

describe("sidebar.ts process-file group state", () => {
  test("preserves manually expanded groups across rerenders while auto-opening active process files", () => {
    const packet: ClientPacket = {
      root: "evidence",
      bundleId: "evidence:verify-ui",
      title: "Verify UI",
      relPath: "verify-ui",
      pendingCount: 0,
      files: [
        { relPath: "verify-ui/digest.md", kind: "markdown" },
        { relPath: "verify-ui/cp-1/observation.md", kind: "markdown" },
      ],
    };
    const originalDocument = (globalThis as { document?: unknown }).document;
    const dom = makeSidebarDomStub();
    (globalThis as { document?: unknown }).document = dom.documentStub;
    try {
      renderSidebar(
        makeBaseAppState({
          packets: [packet],
          activePacketId: packet.bundleId,
          activeFileRel: "verify-ui/digest.md",
          processGroupsOpen: new Set(),
        }),
        packet,
      );
      const closedTree = dom.get("file-tree-container").innerHTML;
      expect(closedTree).toContain('data-process-files="evidence:verify-ui"');
      expect(closedTree).toContain('data-rendered-open="false"');
      expect(closedTree).not.toContain('data-rendered-open="false" open');

      renderSidebar(
        makeBaseAppState({
          packets: [packet],
          activePacketId: packet.bundleId,
          activeFileRel: "verify-ui/cp-1/observation.md",
          processGroupsOpen: new Set(),
        }),
        packet,
      );
      const autoOpenedTree = dom.get("file-tree-container").innerHTML;
      expect(autoOpenedTree).toContain('data-rendered-open="true" open');

      renderSidebar(
        makeBaseAppState({
          packets: [packet],
          activePacketId: packet.bundleId,
          activeFileRel: "verify-ui/digest.md",
          processGroupsOpen: new Set([packet.bundleId]),
        }),
        packet,
      );
      const manuallyOpenedTree = dom.get("file-tree-container").innerHTML;
      expect(manuallyOpenedTree).toContain('data-rendered-open="true" open');
    } finally {
      if (originalDocument === undefined) delete (globalThis as { document?: unknown }).document;
      else (globalThis as { document?: unknown }).document = originalDocument;
    }
  });
});

describe("sidebar.ts revision badges", () => {
  test("renders short pN badge for prefixed prototype stems and omits duplicate stem badge", () => {
    const packet: ClientPacket = {
      root: "notes",
      bundleId: "notes:2026-12-23/badges",
      title: "Badges",
      relPath: "2026-12-23/badges",
      pendingCount: 0,
      files: [
        {
          relPath: "2026-12-23/badges/prototypes/provider-model-picker-p2.html",
          kind: "prototype",
          revision: "provider-model-picker-p2",
        },
        { relPath: "2026-12-23/badges/digest.md", kind: "markdown", revision: "digest" },
      ],
    };
    expect(shortProtoBadge(packet.files[0]!)).toBe("p2");

    const originalDocument = (globalThis as { document?: unknown }).document;
    const dom = makeSidebarDomStub();
    (globalThis as { document?: unknown }).document = dom.documentStub;
    try {
      renderSidebar(
        makeBaseAppState({
          packets: [packet],
          activePacketId: packet.bundleId,
          activeFileRel: packet.files[0]!.relPath,
        }),
        packet,
      );
      const html = dom.get("file-tree-container").innerHTML;
      const buttonFor = (relPath: string): string => {
        const marker = `data-select-file="${packet.bundleId}|${relPath}"`;
        const idx = html.indexOf(marker);
        expect(idx).toBeGreaterThan(-1);
        const start = html.lastIndexOf("<button", idx);
        return html.slice(start, html.indexOf("</button>", idx) + "</button>".length);
      };
      const protoButton = buttonFor(packet.files[0]!.relPath);
      expect(protoButton).toContain('<span class="tree-row-label">provider-model-picker-p2.html</span>');
      expect(protoButton).toContain('<span class="tree-badge">p2</span>');
      expect(protoButton).not.toContain('<span class="tree-badge">provider-model-picker-p2</span>');

      const digestButton = buttonFor("2026-12-23/badges/digest.md");
      expect(digestButton).toContain('<span class="tree-row-label">digest.md</span>');
      expect(digestButton).not.toContain("tree-badge");
    } finally {
      if (originalDocument === undefined) delete (globalThis as { document?: unknown }).document;
      else (globalThis as { document?: unknown }).document = originalDocument;
    }
  });
});

describe("state.ts prototype Fit presets and evidence verdict pills", () => {
  test("defaults prototype width to Fit while leaving device VIEWPORT_PRESETS untouched", () => {
    expect(DEFAULT_PROTO_WIDTH).toBe("fit");
    expect(PROTO_VIEWPORT_PRESETS.map((p) => p.label)).toEqual(["Fit (100%)", "1440", "768", "390"]);
    expect(PROTO_VIEWPORT_PRESETS.map((p) => p.width)).toEqual(["fit", 1440, 768, 390]);
    expect(protoFrameWidth(DEFAULT_PROTO_WIDTH)).toBe("100%");
    expect(protoFrameWidth(1440)).toBe("1440px");
    expect(VIEWPORT_PRESETS.map((p) => p.width)).toEqual([1440, 768, 390]);
  });

  test("maps evidence verdicts to success, warning, and danger pills", () => {
    expect(evidenceVerdictClass("on-track")).toBe("pill-success");
    expect(evidenceVerdictClass("impl-drift")).toBe("pill-warning");
    expect(evidenceVerdictClass("prototype-drift")).toBe("pill-warning");
    expect(evidenceVerdictClass("goal-or-assumption-break")).toBe("pill-danger");
  });
});

describe("state.ts deeplink routing, scope parsing, and escape hatch policy", () => {
  test("index.html loads root-relative /styles.css and /app.js for nested /p/* routes", () => {
    const html = readFileSync(path.join(import.meta.dir, "index.html"), "utf8");
    expect(html).toContain('href="/styles.css"');
    expect(html).toContain('src="/app.js"');
    expect(html).not.toContain('href="./styles.css"');
    expect(html).not.toContain('src="./app.js"');
  });

  test("parseDeeplinkLocation decodes valid /p/<root>/<relPath> routes and rejects invalid or traversal paths", () => {
    expect(
      parseDeeplinkLocation("/p/notes/2026-12-23/demo%20plan", "?file=prototypes%2Fp2.html&decision=timeout-ux&scope=locked"),
    ).toEqual({
      route: { root: "notes", relPath: "2026-12-23/demo plan" },
      file: "prototypes/p2.html",
      decision: "timeout-ux",
      scopeLocked: true,
    });

    expect(parseDeeplinkLocation("/p/evidence/ev-alpha", "?token=secret-token")).toEqual({
      route: { root: "evidence", relPath: "ev-alpha" },
      file: null,
      decision: null,
      scopeLocked: false,
    });

    for (const invalid of [
      "/",
      "/p/unknown/foo",
      "/p/notes",
      "/p/notes/",
      "/p/notes/../secret",
      "/p/notes/2026-12-23/%2e%2e/secret",
      "/p/notes/bad%ZZescape",
      "/p/notes/a%2Fb",
      "/p/notes/a//b",
    ]) {
      expect(parseDeeplinkLocation(invalid, "").route).toBeNull();
    }
  });

  test("buildCanonicalPacketPath emits token-free /p/<root>/<relPath> paths with optional file and scope lock", () => {
    const pkt = { root: "notes" as const, relPath: "2026-12-23/demo plan" };
    expect(buildCanonicalPacketPath(pkt)).toBe("/p/notes/2026-12-23/demo%20plan");
    expect(buildCanonicalPacketPath(pkt, "2026-12-23/demo plan/prototypes/p2.html")).toBe(
      "/p/notes/2026-12-23/demo%20plan?file=prototypes%2Fp2.html",
    );
    expect(buildCanonicalPacketPath(pkt, "prototypes/p2.html", { scopeLocked: true })).toBe(
      "/p/notes/2026-12-23/demo%20plan?file=prototypes%2Fp2.html&scope=locked",
    );
    expect(buildCanonicalPacketPath(pkt, "2026-12-23/demo plan/prototypes/p2.html")).not.toContain("token");
  });

  test("isFocusedTargetMode and shouldShowBackToAll enforce target and scope=locked escape hatch rules", () => {
    const route = { root: "notes" as const, relPath: "2026-12-23/demo" };
    const allScope = { mode: "all" as const };
    const targetScope = { mode: "target" as const, bundleId: "notes:2026-12-23/demo" };

    expect(isFocusedTargetMode(allScope, null)).toBe(false);
    expect(isFocusedTargetMode(allScope, route)).toBe(true);
    expect(isFocusedTargetMode(targetScope, null)).toBe(true);
    expect(isFocusedTargetMode(targetScope, route)).toBe(true);

    expect(shouldShowBackToAll(allScope, null, false)).toBe(false);
    expect(shouldShowBackToAll(allScope, route, false)).toBe(true);
    expect(shouldShowBackToAll(allScope, route, true)).toBe(false);
    expect(shouldShowBackToAll(targetScope, route, false)).toBe(false);
    expect(shouldShowBackToAll(targetScope, null, false)).toBe(false);
    expect(shouldShowBackToAll(targetScope, route, true)).toBe(false);
  });

  test("parsePacketsResponse parses target scope and falls back to all mode when absent", () => {
    const locked = parsePacketsResponse(200, true, {
      packets: [{ root: "evidence", bundleId: "evidence:ev-1", title: "EV", relPath: "ev-1", files: [] }],
      readOnly: false,
      scope: { mode: "target", bundleId: "evidence:ev-1", file: "ev-1/steering/SM-001.md" },
    });
    expect(locked.kind).toBe("api");
    if (locked.kind !== "api") throw new Error("expected api outcome");
    expect(locked.scope).toEqual({
      mode: "target",
      bundleId: "evidence:ev-1",
      file: "ev-1/steering/SM-001.md",
    });

    const open = parsePacketsResponse(200, true, {
      packets: [],
      readOnly: false,
    });
    expect(open.kind).toBe("api");
    if (open.kind !== "api") throw new Error("expected api outcome");
    expect(open.scope).toEqual({ mode: "all" });
  });

  test("matchPacketFile matches both full root-relative paths and packet-relative subpaths", () => {
    const packet = {
      relPath: "2026-12-23/alpha",
      files: [
        { relPath: "2026-12-23/alpha/goal-contract.md" },
        { relPath: "2026-12-23/alpha/prototypes/p2.html" },
      ],
    };
    expect(matchPacketFile(packet, "2026-12-23/alpha/prototypes/p2.html")?.relPath).toBe(
      "2026-12-23/alpha/prototypes/p2.html",
    );
    expect(matchPacketFile(packet, "prototypes/p2.html")?.relPath).toBe(
      "2026-12-23/alpha/prototypes/p2.html",
    );
    expect(matchPacketFile(packet, "missing.md")).toBeUndefined();
  });

  test("stripTokenFromSearch removes stray token params while keeping other query params and hash", () => {
    expect(stripTokenFromSearch("/p/notes/a", "?token=abc&file=p1.html", "#d1")).toBe(
      "/p/notes/a?file=p1.html#d1",
    );
    expect(stripTokenFromSearch("/p/notes/a", "?token=abc", "")).toBe("/p/notes/a");
    expect(stripTokenFromSearch("/p/notes/a", "?file=p1.html", "")).toBeNull();
  });
});
