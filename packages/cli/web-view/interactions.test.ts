import { describe, expect, test } from "bun:test";
import type {
  OwnerDecisionRecord,
  ViewPendingDecision,
} from "../../engine/src/domains/view/types";
import { renderDecisionDock } from "./decision-dock";
import {
  createSelfWriteWindow,
  decisionListsFromResponse,
  isDecisionDecided,
  isDecisionStale,
  priorActiveRecordId,
  selectActiveReceipt,
  shouldSuppressSseEvent,
  supersedeDecision,
  systemDecisionLabels,
} from "./decisions";
import { copyTextToClipboard } from "./dom";
import { pairEvidenceCaptures, parseEvidenceCapturePath } from "./evidence";
import { dictionaries, formatEvidenceEnum, localizeDecision, type Locale } from "./locale";
import {
  applyDecisionRefresh,
  buildSandboxUrl,
  clampCurtainPosition,
  parseViewLinkHref,
  pinTargetBelongsToFile,
  sortPrototypeRevisions,
} from "./prototype";
import { buildQuickNotes } from "./quick-notes";
import { renderSidebar } from "./sidebar";
import {
  evidenceCompareTitle,
  renderEvidenceBarHtml,
  renderEvidenceCompareHtml,
  renderReportPane,
  toEvidenceCapture,
} from "./stage-evidence";
import { buildDecisionsMarkdown } from "./stage-history";
import {
  SIDEBAR_PAGE_SIZE,
  adjacentFilteredPacket,
  buildCanonicalPacketPath,
  currentBundleRevision,
  filterPackets,
  formatOrcheSummary,
  groupPacketFiles,
  groupPacketFilesSemantic,
  isBundlePrototypeFile,
  isFocusedTargetMode,
  matchPacketFile,
  packetFileLabels,
  parseDeeplinkLocation,
  reconcileViewRefresh,
  shouldShowBackToAll,
  sidebarVisibleWindow,
  stripTokenFromSearch,
  visibleCountIncludingTarget,
} from "./state";
import type { ClientPacket, ClientViewFile, ReviewPin } from "./state";
import type { AppState, DecisionItem, PacketItem, Receipt } from "./types";

type StubEl = {
  id: string;
  innerHTML: string;
  textContent: string;
  value: string;
  placeholder: string;
  hidden: boolean;
  className: string;
  parentElement: StubEl | null;
  children: StubEl[];
  style: Record<string, string>;
  dataset: Record<string, string>;
  attrs: Record<string, string>;
  classes: Set<string>;
  classList: {
    add: (name: string) => void;
    remove: (name: string) => void;
    toggle: (name: string, force?: boolean) => void;
    contains: (name: string) => boolean;
  };
  setAttribute: (name: string, value: string) => void;
  getAttribute: (name: string) => string | null;
  removeAttribute: (name: string) => void;
  appendChild: (child: StubEl) => StubEl;
  querySelectorAll: () => StubEl[];
};

function createDomStub() {
  const elements = new Map<string, StubEl>();
  const get = (id: string): StubEl => {
    let el = elements.get(id);
    if (!el) {
      const classes = new Set<string>();
      const attrs: Record<string, string> = {};
      const children: StubEl[] = [];
      el = {
        id,
        innerHTML: "",
        textContent: "",
        value: "",
        placeholder: "",
        hidden: false,
        className: "",
        parentElement: null,
        children,
        style: {},
        dataset: {},
        attrs,
        classes,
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
        removeAttribute: (name) => {
          delete attrs[name];
        },
        appendChild: (child) => {
          child.parentElement = el!;
          children.push(child);
          return child;
        },
        querySelectorAll: () => [],
      };
      elements.set(id, el);
    }
    return el;
  };
  const documentStub = {
    activeElement: null,
    getElementById: get,
    createElement: () => get(`__tmp-${Math.random()}`),
    querySelector: () => null,
    querySelectorAll: () => [],
  };
  return { get, documentStub };
}

function makeAppState(overrides: Partial<AppState> = {}): AppState {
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

function withDocumentStub(run: (get: (id: string) => StubEl) => void): void {
  const originalDocument = (globalThis as { document?: unknown }).document;
  const dom = createDomStub();
  (globalThis as { document?: unknown }).document = dom.documentStub;
  try {
    run(dom.get);
  } finally {
    if (originalDocument === undefined) delete (globalThis as { document?: unknown }).document;
    else (globalThis as { document?: unknown }).document = originalDocument;
  }
}

describe("prototype.ts revision ordering and curtain clamping", () => {
  test("orders numeric prototype revisions naturally so p9 precedes p10 without mutating input", () => {
    const input = ["p10", "p2", "p9", "p1"];
    expect(sortPrototypeRevisions(input)).toEqual(["p1", "p2", "p9", "p10"]);
    expect(input).toEqual(["p10", "p2", "p9", "p1"]);
  });

  test("clamps curtain position into the 0..100 range", () => {
    expect(clampCurtainPosition(-25)).toBe(0);
    expect(clampCurtainPosition(0)).toBe(0);
    expect(clampCurtainPosition(37.5)).toBe(37.5);
    expect(clampCurtainPosition(100)).toBe(100);
    expect(clampCurtainPosition(130)).toBe(100);
  });
});

describe("prototype.ts sandbox URL admission", () => {
  test("builds a sandbox route only for the current capability and a contained relative path", () => {
    expect(buildSandboxUrl("cap-current", "prototypes/p2.html")).toBe(
      "/sandbox/cap-current/prototypes/p2.html",
    );
    expect(buildSandboxUrl("cap-current", "assets/img/logo.svg")).toBe(
      "/sandbox/cap-current/assets/img/logo.svg",
    );
  });

  test("rejects absent capability and traversal, absolute paths, and cross-capability escapes", () => {
    expect(buildSandboxUrl(undefined, "prototypes/p2.html")).toBeNull();
    const rejected = [
      "../secret.md",
      "prototypes/../../secret.md",
      "../other-cap/prototypes/p2.html",
      "prototypes\\..\\secret.md",
      "/etc/passwd",
      "/sandbox/other-cap/prototypes/p2.html",
      "",
    ];
    for (const relPath of rejected) {
      expect(buildSandboxUrl("cap-current", relPath)).toBeNull();
    }
    expect(buildSandboxUrl("bad/cap", "prototypes/p2.html")).toBeNull();
  });
});

describe("evidence.ts Base vs CP capture pairing", () => {
  type Capture = { checkpoint: string; scenario: string; relPath: string };

  test("preserves document-link fragments and decodes heading targets", () => {
    expect(
      parseViewLinkHref(
        "/view/notes/2026-12-23/demo/other.md#target%20heading",
        "http://127.0.0.1:4173",
      ),
    ).toEqual({
      root: "notes",
      relPath: "2026-12-23/demo/other.md",
      fragment: "target heading",
    });
    expect(parseViewLinkHref("/view/iterations/iter-1/delivery-compass.md", "http://127.0.0.1:4173")).toEqual({
      root: "iterations",
      relPath: "iter-1/delivery-compass.md",
      fragment: null,
    });
    expect(parseViewLinkHref("/not-a-view/notes/a.md#x", "http://127.0.0.1:4173")).toBeNull();
  });

  test("matches heading pin targets to the active file and replaces decisions without dropping receipts", () => {
    expect(pinTargetBelongsToFile("notes/demo/goal-contract.md#goals", "notes/demo/goal-contract.md")).toBe(true);
    expect(pinTargetBelongsToFile("notes/demo/goal-contract.md", "notes/demo/goal-contract.md")).toBe(true);
    expect(pinTargetBelongsToFile("notes/demo/other.md#goals", "notes/demo/goal-contract.md")).toBe(false);
    expect(pinTargetBelongsToFile(null, "notes/demo/goal-contract.md")).toBe(false);

    const removed = { id: "notes:demo::removed", bundleId: "notes:demo", decisionKey: "removed", targetRevision: "r1" };
    const kept = { id: "notes:demo::kept", bundleId: "notes:demo", decisionKey: "kept", targetRevision: "r1" };
    const receipt = { receiptId: "OD-001", decisionId: "dec-1", bundleId: "notes:demo" };
    const refreshed = applyDecisionRefresh(
      { decisions: [removed, kept], records: [receipt] },
      { all: [kept] },
    );
    expect(refreshed.decisions).toEqual([kept]);
    expect(refreshed.records).toEqual([receipt]);

    const withRecords = applyDecisionRefresh(
      { decisions: [removed, kept], records: [receipt] },
      { all: [kept], records: [] },
    );
    expect(withRecords.decisions).toEqual([kept]);
    expect(withRecords.records).toEqual([]);
  });

  test("orders Base first and CP checkpoints numerically while keeping missing observations explicit", () => {
    const baseCta: Capture = {
      checkpoint: "Base",
      scenario: "cta-390",
      relPath: "captures/base/cta.png",
    };
    const cp1Cta: Capture = {
      checkpoint: "CP1",
      scenario: "cta-390",
      relPath: "captures/cp1/cta.png",
    };
    const cp10Fold: Capture = {
      checkpoint: "CP10",
      scenario: "fold-390",
      relPath: "captures/cp10/fold.png",
    };
    const pairs = pairEvidenceCaptures(["CP10", "CP2", "CP1"], [cp10Fold, cp1Cta, baseCta]);

    const byScenario = new Map(pairs.map((pair) => [pair.scenario, pair]));
    const cta = byScenario.get("cta-390")!;
    expect(cta.base).toEqual(baseCta);
    expect(cta.checkpoints.map((entry) => entry.checkpoint)).toEqual(["CP1", "CP2", "CP10"]);
    expect(cta.checkpoints[0]!.capture).toEqual(cp1Cta);
    expect("capture" in cta.checkpoints[1]!).toBe(true);
    expect(cta.checkpoints[1]!.capture).toBeNull();
    expect(cta.checkpoints[2]!.capture).toBeNull();

    const fold = byScenario.get("fold-390")!;
    expect("base" in fold).toBe(true);
    expect(fold.base).toBeNull();
    expect(fold.checkpoints.map((entry) => entry.capture)).toEqual([null, null, cp10Fold]);
  });

  test("parses canonical attempt-based, nested, and legacy capture paths and rejects non-captures", () => {
    const parsed: Array<[string, { checkpoint: string; scenario: string; attempt?: string }]> = [
      ["base/base-xxx/captures/desktop-zh.png", { checkpoint: "Base", scenario: "desktop-zh", attempt: "base-xxx" }],
      ["cp-1/att-002/captures/desktop-zh.png", { checkpoint: "CP1", scenario: "desktop-zh", attempt: "att-002" }],
      ["cp-2/cp2-892cf10-a2/screenshots/desktop-zh.png", { checkpoint: "CP2", scenario: "desktop-zh", attempt: "cp2-892cf10-a2" }],
      ["captures/base/cta-390.png", { checkpoint: "Base", scenario: "cta-390" }],
      ["cp-1/att-001/captures/mobile/zh.png", { checkpoint: "CP1", scenario: "mobile/zh", attempt: "att-001" }],
      ["base-desktop.png", { checkpoint: "Base", scenario: "desktop" }],
      ["cp1-desktop.png", { checkpoint: "CP1", scenario: "desktop" }],
      ["base/cta-390.png", { checkpoint: "Base", scenario: "cta-390" }],
      ["cp1/cta-390.png", { checkpoint: "CP1", scenario: "cta-390" }],
      ["cp-1/att-001/captures/base-form/desktop.png", { checkpoint: "CP1", scenario: "base-form/desktop", attempt: "att-001" }],
      ["cp-1/base-view/desktop.png", { checkpoint: "CP1", scenario: "base-view/desktop" }],
      ["cp-1/att-fixed/captures/desktop.png", { checkpoint: "CP1", scenario: "desktop", attempt: "att-fixed" }],
      ["cp-1/rerun-v2/screenshots/desktop.png", { checkpoint: "CP1", scenario: "desktop", attempt: "rerun-v2" }],
    ];
    for (const [relPath, expected] of parsed) {
      expect(parseEvidenceCapturePath(relPath)).toEqual(expected);
    }
    for (const relPath of [
      "notes/diagram.png",
      "captures/logo.png",
      "att-001/captures/desktop-zh.png",
      "base/../secret.png",
      "cp-1/att-001/../base/desktop.png",
      "base/",
    ]) {
      expect(parseEvidenceCapturePath(relPath)).toBeNull();
    }
  });

  test("sorts attempts numerically, defaults to latest, and honors selectedAttempts overrides", () => {
    const captures = [
      { checkpoint: "Base", scenario: "desktop-zh", relPath: "base/base-002/captures/desktop-zh.png", attempt: "base-002" },
      { checkpoint: "Base", scenario: "desktop-zh", relPath: "base/base-001/captures/desktop-zh.png", attempt: "base-001" },
      { checkpoint: "CP1", scenario: "desktop-zh", relPath: "cp-1/att-010/captures/desktop-zh.png", attempt: "att-010" },
      { checkpoint: "CP1", scenario: "desktop-zh", relPath: "cp-1/att-002/captures/desktop-zh.png", attempt: "att-002" },
      { checkpoint: "CP1", scenario: "desktop-zh", relPath: "cp-1/att-001/captures/desktop-zh.png", attempt: "att-001" },
      { checkpoint: "CP2", scenario: "desktop-zh", relPath: "cp-2/cp2-abc-a1/screenshots/desktop-zh.png", attempt: "cp2-abc-a1" },
    ];

    const defaultPair = pairEvidenceCaptures(["CP1", "CP2"], captures)[0]!;
    expect(defaultPair.base?.attempt).toBe("base-002");
    expect(defaultPair.baseAttempts.map((c) => c.attempt)).toEqual(["base-001", "base-002"]);
    expect(defaultPair.checkpoints.map((c) => c.checkpoint)).toEqual(["CP1", "CP2"]);
    expect(defaultPair.checkpoints[0]!.capture?.attempt).toBe("att-010");
    expect(defaultPair.checkpoints[0]!.attempts.map((c) => c.attempt)).toEqual([
      "att-001",
      "att-002",
      "att-010",
    ]);
    expect(defaultPair.checkpoints[1]!.capture?.attempt).toBe("cp2-abc-a1");

    const recordOverride = pairEvidenceCaptures(["CP1", "CP2"], captures, {
      Base: "base-001",
      CP1: "att-002",
    })[0]!;
    expect(recordOverride.base?.attempt).toBe("base-001");
    expect(recordOverride.checkpoints[0]!.capture?.attempt).toBe("att-002");

    const mapOverride = pairEvidenceCaptures(
      ["CP1", "CP2"],
      captures,
      new Map([["CP1", "att-001"]]),
    )[0]!;
    expect(mapOverride.checkpoints[0]!.capture?.attempt).toBe("att-001");
    expect(mapOverride.base?.attempt).toBe("base-002");

    const historicalCaps = [
      { checkpoint: "Base", scenario: "desktop", relPath: "base/desktop.png" },
      { checkpoint: "Base", scenario: "desktop", relPath: "captures/base/desktop.png" },
    ];
    const pickedHistorical = pairEvidenceCaptures([], historicalCaps, {
      Base: "base/desktop.png",
    })[0]!;
    expect(pickedHistorical.base?.relPath).toBe("base/desktop.png");
  });
});

describe("stage-evidence.ts greenfield baseline card, attempt selector, and multi-CP comparison", () => {
  test("renders baseStatus pill and baseReason in the evidence bar when present", () => {
    const withMeta = renderEvidenceBarHtml(
      {
        baseSha: "4e8a91c",
        baseStatus: "feature-absent",
        baseReason: "New surface absent at base",
        checkpoints: ["CP1", "CP2"],
      },
      "en",
    );
    expect(withMeta).toContain('data-base-status="feature-absent"');
    expect(withMeta).toContain("New surface absent at base");

    const historical = renderEvidenceBarHtml(
      {
        baseSha: "4e8a91c",
        checkpoints: ["CP1"],
      },
      "en",
    );
    expect(historical).not.toContain("data-base-status=");
    expect(historical).not.toContain("evid-base-reason");
  });

  test("delegates toEvidenceCapture to parseEvidenceCapturePath", () => {
    const packet: PacketItem = {
      root: "evidence",
      bundleId: "evidence:ev-1",
      title: "EV",
      relPath: "ev-1",
      pendingCount: 0,
      files: [],
    };
    const file: ClientViewFile = {
      relPath: "ev-1/cp-2/cp2-892cf10-a2/screenshots/desktop-zh.png",
      kind: "image",
    };
    expect(toEvidenceCapture(packet, file)).toEqual({
      checkpoint: "CP2",
      scenario: "desktop-zh",
      relPath: file.relPath,
      attempt: "cp2-892cf10-a2",
    });
  });

  test("renders localized greenfield baseline card with baseReason and prototype link without missing-image placeholder", () => {
    const packet: PacketItem = {
      root: "evidence",
      bundleId: "evidence:gf-1",
      title: "Greenfield",
      relPath: "gf-1",
      pendingCount: 0,
      evidence: {
        baseSha: "4e8a91c",
        baseStatus: "feature-absent",
        baseReason: "Surface introduced in CP1",
        prototypeRevision: "p2",
        checkpoints: ["CP1"],
      },
      files: [
        { relPath: "gf-1/digest.md", kind: "markdown" },
        { relPath: "gf-1/prototypes/p2.html", kind: "prototype", revision: "p2" },
        { relPath: "gf-1/cp-1/att-001/captures/desktop-zh.png", kind: "image" },
      ],
    };

    const enHtml = renderEvidenceCompareHtml(packet, makeAppState({ locale: "en" }));
    expect(enHtml).toContain("Greenfield baseline (surface absent at Base 4e8a91c)");
    expect(enHtml).toContain("Surface introduced in CP1");
    expect(enHtml).toContain('data-select-file="evidence:gf-1|gf-1/prototypes/p2.html"');
    expect(enHtml).not.toContain("No capture for this checkpoint");

    const zhHtml = renderEvidenceCompareHtml(packet, makeAppState({ locale: "zh" }));
    expect(zhHtml).toContain("新功能基线（Base 4e8a91c 尚无此界面）");
    expect(zhHtml).toContain("Surface introduced in CP1");
    expect(zhHtml).not.toContain("该检查点暂无采集截图");
  });

  test("defaults greenfield multi-CP bundles to CP1 vs CP2, keeps dynamic curtain tags, and exposes attempt selectors", () => {
    const packet: PacketItem = {
      root: "evidence",
      bundleId: "evidence:gf-multi",
      title: "Greenfield Multi CP",
      relPath: "gf-multi",
      pendingCount: 0,
      evidence: {
        baseSha: "4e8a91c",
        baseStatus: "feature-absent",
        baseReason: "No base route",
        checkpoints: ["CP1", "CP2"],
      },
      files: [
        { relPath: "gf-multi/digest.md", kind: "markdown" },
        { relPath: "gf-multi/prototypes/p1.html", kind: "prototype", revision: "p1" },
        { relPath: "gf-multi/cp-1/att-001/captures/desktop-zh.png", kind: "image" },
        { relPath: "gf-multi/cp-1/att-002/captures/desktop-zh.png", kind: "image" },
        { relPath: "gf-multi/cp-2/cp2-892cf10-a1/screenshots/desktop-zh.png", kind: "image" },
      ],
    };

    const sbsHtml = renderEvidenceCompareHtml(packet, makeAppState({ locale: "en", evidMode: "sbs" }));
    expect(sbsHtml).toContain('data-evid-left-slot="CP1"');
    expect(sbsHtml).toContain('data-evid-right-slot="CP2"');
    expect(sbsHtml).toContain('data-greenfield-baseline="1"');
    expect(sbsHtml).toContain('data-evid-left="Base"');
    expect(sbsHtml).toContain('data-evid-attempt="CP1"');
    expect(sbsHtml).not.toContain('data-evid-attempt="CP2"');
    expect(sbsHtml).toContain("att-002/captures/desktop-zh.png");
    expect(sbsHtml).not.toContain("No capture for this checkpoint");

    const curtainHtml = renderEvidenceCompareHtml(
      packet,
      makeAppState({
        locale: "en",
        evidMode: "curtain",
        evidAttempts: new Map([["CP1", "att-001"]]),
      }),
    );
    expect(curtainHtml).toContain("att-001/captures/desktop-zh.png");
    expect(curtainHtml).toContain('<span class="curtain-tag curtain-tag-left mono">CP1</span>');
    expect(curtainHtml).toContain('<span class="curtain-tag curtain-tag-right mono">CP2</span>');

    const baseLeftHtml = renderEvidenceCompareHtml(
      packet,
      makeAppState({
        locale: "en",
        evidMode: "curtain",
        evidLeftSlot: "Base",
        evidAttempts: new Map([["CP1", "att-001"]]),
      }),
    );
    expect(baseLeftHtml).toContain('<span class="curtain-tag curtain-tag-left mono">BASE</span>');
    expect(baseLeftHtml).toContain('data-greenfield-baseline="1"');
    expect(baseLeftHtml).not.toContain("No capture for this checkpoint");
  });
});

describe("stage-evidence.ts Prototype baseline comparison", () => {
  test("parses all Prototype capture path shapes and pairs prototype attempts separately", () => {
    const parsed: Array<[string, { checkpoint: string; scenario: string; attempt?: string }]> = [
      ["prototype/att-001/captures/desktop.png", { checkpoint: "Prototype", scenario: "desktop", attempt: "att-001" }],
      ["prototype/captures/desktop.png", { checkpoint: "Prototype", scenario: "desktop" }],
      ["captures/prototype/desktop.png", { checkpoint: "Prototype", scenario: "desktop" }],
      ["prototype-desktop.png", { checkpoint: "Prototype", scenario: "desktop" }],
      ["proto-att-002/captures/desktop.png", { checkpoint: "Prototype", scenario: "desktop", attempt: "proto-att-002" }],
    ];
    for (const [relPath, expected] of parsed) {
      expect(parseEvidenceCapturePath(relPath)).toEqual(expected);
    }

    const captures = [
      { checkpoint: "Prototype", scenario: "desktop", relPath: "prototype/att-001/captures/desktop.png", attempt: "att-001" },
      { checkpoint: "Prototype", scenario: "desktop", relPath: "prototype/att-002/captures/desktop.png", attempt: "att-002" },
      { checkpoint: "CP1", scenario: "desktop", relPath: "cp-1/att-001/captures/desktop.png", attempt: "att-001" },
    ];
    const pair = pairEvidenceCaptures(["CP1"], captures)[0]!;
    expect(pair.prototype?.attempt).toBe("att-002");
    expect(pair.prototypeAttempts.map((c) => c.attempt)).toEqual(["att-001", "att-002"]);
    expect(pair.checkpoints.map((c) => c.checkpoint)).toEqual(["CP1"]);
    const overridden = pairEvidenceCaptures(["CP1"], captures, { Prototype: "att-001" })[0]!;
    expect(overridden.prototype?.attempt).toBe("att-001");
  });

  test("defaults greenfield Prototype vs CP1 side-by-side and curtain with a left-slot toggle", () => {
    const packet: PacketItem = {
      root: "evidence",
      bundleId: "evidence:proto-gf",
      title: "Prototype Greenfield",
      relPath: "proto-gf",
      pendingCount: 0,
      evidence: {
        baseSha: "4e8a91c",
        baseStatus: "feature-absent",
        baseReason: "No base route",
        prototypeRevision: "p1",
        checkpoints: ["CP1"],
      },
      files: [
        { relPath: "proto-gf/digest.md", kind: "markdown" },
        { relPath: "proto-gf/prototype/att-001/captures/desktop.png", kind: "image" },
        { relPath: "proto-gf/cp-1/att-001/captures/desktop.png", kind: "image" },
      ],
    };

    const sbs = renderEvidenceCompareHtml(packet, makeAppState({ locale: "en", evidMode: "sbs" }));
    expect(sbs).toContain('data-evid-left-slot="Prototype"');
    expect(sbs).toContain('data-evid-right-slot="CP1"');
    expect(sbs).toContain('data-evid-left="Prototype" aria-pressed="true"');
    expect(sbs).toContain('data-evid-left="Base"');
    expect(sbs).toContain('src="/view/evidence/proto-gf/prototype/att-001/captures/desktop.png"');
    expect(sbs).toContain('src="/view/evidence/proto-gf/cp-1/att-001/captures/desktop.png"');

    const curtain = renderEvidenceCompareHtml(packet, makeAppState({ locale: "en", evidMode: "curtain" }));
    expect(curtain).toContain("data-curtain-shell");
    expect(curtain).toContain('<span class="curtain-tag curtain-tag-left mono">Prototype</span>');
    expect(curtain).toContain('<span class="curtain-tag curtain-tag-right mono">CP1</span>');

    const zh = renderEvidenceCompareHtml(packet, makeAppState({ locale: "zh", evidMode: "sbs" }));
    expect(zh).toContain("原型 Prototype");
  });

  test("redesign with Base and Prototype captures switches left slot in one click", () => {
    const packet: PacketItem = {
      root: "evidence",
      bundleId: "evidence:proto-redesign",
      title: "Prototype Redesign",
      relPath: "proto-redesign",
      pendingCount: 0,
      evidence: {
        baseSha: "4e8a91c",
        baseStatus: "captured",
        prototypeRevision: "p1",
        checkpoints: ["CP1"],
      },
      files: [
        { relPath: "proto-redesign/base/att-001/captures/desktop.png", kind: "image" },
        { relPath: "proto-redesign/prototype/att-001/captures/desktop.png", kind: "image" },
        { relPath: "proto-redesign/cp-1/att-001/captures/desktop.png", kind: "image" },
      ],
    };

    const defaultHtml = renderEvidenceCompareHtml(packet, makeAppState({ locale: "en" }));
    expect(defaultHtml).toContain('data-evid-left-slot="Prototype"');
    expect(defaultHtml).toContain('data-evid-left="Base"');
    expect(defaultHtml).toContain('src="/view/evidence/proto-redesign/prototype/att-001/captures/desktop.png"');

    const baseHtml = renderEvidenceCompareHtml(packet, makeAppState({ locale: "en", evidLeftSlot: "Base" }));
    expect(baseHtml).toContain('data-evid-left-slot="Base"');
    expect(baseHtml).toContain('data-evid-left="Base" aria-pressed="true"');
    expect(baseHtml).toContain('src="/view/evidence/proto-redesign/base/att-001/captures/desktop.png"');
  });

  test("classifies prototypes only under prototypes/", () => {
    expect(isBundlePrototypeFile("bundle", { relPath: "bundle/prototypes/p1.html", kind: "prototype" })).toBe(true);
  });

  test("prioritizes Prototype vs CP pairs, defaults to the latest captured CP, and uses dynamic compare titles", () => {
    const packet: PacketItem = {
      root: "evidence",
      bundleId: "evidence:dashboard",
      title: "Dashboard",
      relPath: "dashboard",
      pendingCount: 0,
      evidence: { checkpoints: ["CP1", "CP2"] },
      files: [
        { relPath: "dashboard/base/live/dark-1440x900/apps.png", kind: "image" },
        { relPath: "dashboard/cp-2/cp2-a5/live/dark-1440x900/apps.png", kind: "image" },
        { relPath: "dashboard/prototype/cp1-a2/captures/apps.png", kind: "image" },
        { relPath: "dashboard/prototype/cp2-a5/captures/apps.png", kind: "image" },
        { relPath: "dashboard/cp-1/cp1-a2/captures/apps.png", kind: "image" },
        { relPath: "dashboard/cp-2/cp2-a4/captures/apps.png", kind: "image" },
        { relPath: "dashboard/cp-2/cp2-a5/captures/apps.png", kind: "image" },
      ],
    };

    const html = renderEvidenceCompareHtml(packet, makeAppState({ locale: "en" }));
    expect(html).toContain('data-evid-left-slot="Prototype"');
    expect(html).toContain('data-evid-right-slot="CP2"');
    expect(html).toContain("Prototype vs CP Capture Comparison");
    expect(html).toContain('data-evid-selector="1"');
    expect(html).toContain('<optgroup label="Prototype vs CP">');
    expect(html).toContain('<optgroup label="Base vs CP">');
    expect(html).toContain('data-evid-scenario-search="1"');
    expect(html).toContain('data-evid-scenario-prev="1"');
    expect(html).toContain('data-evid-scenario-next="1"');
    expect(html).toContain("1 / 2");
    expect(html).toContain('data-evid-scenario-cat="prototype"');
    expect(html).toContain('data-evid-scenario-cat="base"');
    expect(evidenceCompareTitle(packet, makeAppState({ locale: "en" }))).toBe("Prototype vs CP Capture Comparison");
    const curtain = renderEvidenceCompareHtml(packet, makeAppState({ locale: "en", evidMode: "curtain" }));
    expect(curtain).toContain('data-curtain-handle="1" aria-label="Prototype vs CP Capture Comparison"');
    expect(curtain).toContain('data-curtain-range="1" aria-label="Prototype vs CP Capture Comparison"');

    const searched = renderEvidenceCompareHtml(
      packet,
      makeAppState({ locale: "en", evidScenarioQuery: "live/dark" }),
    );
    expect(searched).toContain('data-evid-left-slot="Base"');
    expect(searched).toContain('data-evid-right-slot="CP2"');
    expect(searched).toContain("1 / 1");
    expect(searched).not.toContain("Base vs CP Capture Comparison</strong>");

    const noMatch = renderEvidenceCompareHtml(
      packet,
      makeAppState({ locale: "en", evidScenarioQuery: "no-such-scenario" }),
    );
    expect(noMatch).toContain("No matching scenarios");
    expect(noMatch).not.toContain('class="evid-shot');
    expect(noMatch).not.toContain("<img");

    const baseOnly: PacketItem = {
      root: "evidence",
      bundleId: "evidence:base-only",
      title: "Base Only",
      relPath: "base-only",
      pendingCount: 0,
      evidence: { checkpoints: ["CP1"] },
      files: [
        { relPath: "base-only/base/live/apps.png", kind: "image" },
        { relPath: "base-only/cp-1/cp1-a1/live/apps.png", kind: "image" },
      ],
    };
    const baseHtml = renderEvidenceCompareHtml(baseOnly, makeAppState({ locale: "en" }));
    expect(baseHtml).toContain("Base vs CP Capture Comparison");
    expect(baseHtml).toContain('data-evid-left-slot="Base"');
    const baseCurtain = renderEvidenceCompareHtml(baseOnly, makeAppState({ locale: "en", evidMode: "curtain" }));
    expect(baseCurtain).toContain('data-curtain-handle="1" aria-label="Base vs CP Capture Comparison"');
    expect(baseCurtain).toContain('data-curtain-range="1" aria-label="Base vs CP Capture Comparison"');
    expect(evidenceCompareTitle(baseOnly, makeAppState({ locale: "en" }))).toBe("Base vs CP Capture Comparison");
    expect(evidenceCompareTitle(baseOnly, makeAppState({ locale: "en", evidLeftSlot: "Prototype" }))).toBe(
      "Base vs CP Capture Comparison",
    );
  });

  test("clears a stale report iframe when the selected report disappears", () => {
    withDocumentStub((get) => {
      const iframe = get("report-frame");
      const missing = get("report-missing");
      iframe.setAttribute("src", "/sandbox/cap/old/visual-compare/index.html");
      const packet: PacketItem = {
        root: "evidence",
        bundleId: "evidence:ev",
        title: "EV",
        relPath: "ev",
        pendingCount: 0,
        files: [],
      };
      renderReportPane(packet, undefined, makeAppState({ locale: "en" }));
      expect(iframe.getAttribute("src")).toBeNull();
      expect(iframe.hidden).toBe(true);
      expect(missing.hidden).toBe(false);
      expect(missing.textContent).toBe("This report file is no longer available.");
    });
  });

  test("keeps visual-compare report files out of prototype slots and in the evidence group", () => {
    const packetRel = "dashboard";
    const files = [
      { relPath: "dashboard/digest.md", kind: "markdown" as const },
      { relPath: "dashboard/prototypes/p1.html", kind: "prototype" as const, revision: "p1" },
      { relPath: "dashboard/visual-compare/index.html", kind: "report" as const },
      { relPath: "dashboard/cp-2/cp2-a4/visual-compare/index.html", kind: "report" as const },
    ];
    expect(isBundlePrototypeFile(packetRel, files[2]!)).toBe(false);
    const grouped = groupPacketFilesSemantic(packetRel, files);
    expect(grouped.prototype.map((file) => file.relPath)).toEqual(["dashboard/prototypes/p1.html"]);
    expect(grouped.evidence.map((file) => file.relPath)).toEqual([
      "dashboard/visual-compare/index.html",
      "dashboard/cp-2/cp2-a4/visual-compare/index.html",
    ]);
  });
});

describe("decisions.ts staleness, superseding, and system label localization", () => {
  test("reopens stale decisions on newer numeric rN/pN target revisions", () => {
    expect(isDecisionStale("r2", "r2")).toBe(false);
    expect(isDecisionStale("p9", "p9")).toBe(false);
    expect(isDecisionStale("p9", "p10")).toBe(true);
    expect(isDecisionStale("r2", "r3")).toBe(true);
    expect(isDecisionStale("r2+p9", "r2+p10")).toBe(true);
    expect(isDecisionStale("r2+p9", "r3+p9")).toBe(true);
  });

  test("API mode trusts the server pending list while offline mode keeps the staleness comparator", () => {
    const receipt = { targetRevision: "r2+p9" };
    const decision = { targetRevision: "r2" };
    expect(isDecisionStale("r2+p9", "r2")).toBe(false);
    expect(isDecisionDecided("notes:a::k", receipt, decision, { apiMode: false, serverPending: new Set() })).toBe(true);
    expect(isDecisionDecided("notes:a::k", receipt, decision, { apiMode: true, serverPending: new Set(["notes:a::k"]) })).toBe(false);
    expect(isDecisionDecided("notes:a::k", receipt, decision, { apiMode: true, serverPending: new Set() })).toBe(true);
    expect(isDecisionDecided("notes:a::k", undefined, decision, { apiMode: true, serverPending: new Set() })).toBe(false);
  });

  test("selects the latest active receipt for a revision while unconstrained selection returns the latest active receipt", () => {
    const receipts = [
      { id: "OD-001", decisionId: "notes:demo::approve", targetRevision: "r1+p1", status: "active" },
      { id: "OD-002", decisionId: "notes:demo::approve", targetRevision: "r1+p2", status: "active" },
      { id: "OD-003", decisionId: "notes:demo::approve", targetRevision: "r1+p3", status: "superseded" },
      { id: "OD-004", decisionId: "notes:other::approve", targetRevision: "r1+p2", status: "active" },
    ];
    expect(selectActiveReceipt(receipts, "notes:demo::approve", "r1+p2")?.id).toBe("OD-002");
    expect(selectActiveReceipt(receipts, "notes:demo::approve", "r1+p1")?.id).toBe("OD-001");
    expect(selectActiveReceipt(receipts, "notes:demo::approve")?.id).toBe("OD-002");
    expect(selectActiveReceipt(receipts, "notes:demo::approve", "r1+p3")).toBeUndefined();
    expect(selectActiveReceipt(receipts, "notes:other::approve")).toEqual(receipts[3]);

    const oldOnly = [receipts[0]!];
    const latest = selectActiveReceipt(oldOnly, "notes:demo::approve");
    expect(latest?.targetRevision).toBe("r1+p1");
    expect(isDecisionStale(latest!.targetRevision, "r1+p2")).toBe(true);
  });

  test("reuses the latest active same-key receipt across revisions for supersession", () => {
    const records: OwnerDecisionRecord[] = [
      {
        decisionId: "dec-r1p1",
        receiptId: "OD-001",
        bundleId: "notes:demo",
        decisionKey: "approve",
        targetRevision: "r1+p1",
        action: "approve",
        decidedAt: "2026-12-23T00:00:00.000Z",
      },
    ];
    expect(
      priorActiveRecordId(records, {
        bundleId: "notes:demo",
        decisionKey: "approve",
        targetRevision: "r1+p2",
      }),
    ).toBe("dec-r1p1");
    expect(
      priorActiveRecordId(records, {
        bundleId: "notes:demo",
        decisionKey: "other",
        targetRevision: "r1+p2",
      }),
    ).toBeUndefined();
  });

  test("splits pending and all decisions from the API response without falling back", () => {
    const pending = {
      id: "notes:demo::approve",
      bundleId: "notes:demo",
      decisionKey: "approve",
      targetRevision: "r1+p2",
      kind: "approval" as const,
      title: "Approve Goal Contract",
      prompt: "Approve goal-contract.md at r1+p2.",
      options: [],
    };
    const decided = {
      ...pending,
      id: "notes:demo::timeout-ux",
      decisionKey: "timeout-ux",
      targetRevision: "r1+p1",
      kind: "choice" as const,
    };
    const lists = decisionListsFromResponse({
      decisions: [pending],
      allDecisions: [pending, decided],
      records: [],
    });
    expect(lists.pending.map((entry) => entry.id)).toEqual(["notes:demo::approve"]);
    expect(lists.all.map((entry) => entry.id)).toEqual(["notes:demo::approve", "notes:demo::timeout-ux"]);
    const noFallback = decisionListsFromResponse({ decisions: [pending] });
    expect(noFallback.pending).toHaveLength(1);
    expect(noFallback.all).toEqual([]);
  });

  test("suppresses exactly one SSE update inside the bounded pre-POST self-write window", () => {
    const window = createSelfWriteWindow(1_000);
    expect(window.shouldSuppress(900)).toBe(false);
    window.begin(1_000);
    window.finish(1_050, true);
    expect(window.shouldSuppress(1_100)).toBe(true);
    expect(window.shouldSuppress(1_150)).toBe(false);

    window.begin(2_000);
    window.finish(2_050, true);
    expect(window.shouldSuppress(3_100)).toBe(false);

    window.begin(4_000);
    window.finish(4_050, false);
    expect(window.shouldSuppress(4_100)).toBe(false);

    window.begin(5_000);
    window.finish(6_100, true);
    expect(window.shouldSuppress(6_200)).toBe(false);
  });

  test("never suppresses generic update events and applies the self-write window only to owner-decision", () => {
    const window = createSelfWriteWindow(1_000);
    window.begin(1_000);
    window.finish(1_050, true);

    expect(shouldSuppressSseEvent("update", window, 1_100)).toBe(false);
    expect(shouldSuppressSseEvent("update", window, 1_120)).toBe(false);
    expect(shouldSuppressSseEvent("owner-decision", window, 1_130)).toBe(true);
    expect(shouldSuppressSseEvent("owner-decision", window, 1_140)).toBe(false);

    window.begin(2_000);
    window.finish(2_050, true);
    expect(shouldSuppressSseEvent("owner-decision", window, 3_100)).toBe(false);

    window.begin(4_000);
    window.finish(4_050, false);
    expect(shouldSuppressSseEvent("owner-decision", window, 4_100)).toBe(false);
  });

  test("appends a superseding record linked to the prior active decision without mutating history", () => {
    const prior: OwnerDecisionRecord = Object.freeze({
      decisionId: "dec-1",
      receiptId: "OD-001",
      bundleId: "checkout",
      decisionKey: "approve",
      targetRevision: "r2+p2",
      action: "approve",
      decidedAt: "2026-12-23T00:00:00.000Z",
    });
    const records: OwnerDecisionRecord[] = [prior];
    const next = {
      decisionId: "dec-2",
      receiptId: "OD-002",
      bundleId: "checkout",
      decisionKey: "approve",
      targetRevision: "r2+p3",
      action: "approve",
      decidedAt: "2026-12-23T00:05:00.000Z",
    };

    const updated = supersedeDecision(records, next);
    expect(updated.records).toHaveLength(2);
    expect(updated.records[0]).toEqual(prior);
    expect(prior.supersedes).toBeUndefined();
    expect(records).toEqual([prior]);
    expect(updated.records[1]).toMatchObject({
      decisionId: "dec-2",
      supersedes: "dec-1",
      targetRevision: "r2+p3",
    });
    expect(updated.active.map((record) => record.decisionId)).toEqual(["dec-2"]);
  });

  test("localizes system-generated approval/steering/lock labels while keeping authored text verbatim", () => {
    for (const kind of ["approval", "steering", "lock"] as const) {
      const zhLabels = systemDecisionLabels("zh", kind);
      const enLabels = systemDecisionLabels("en", kind);
      for (const labels of [zhLabels, enLabels]) {
        expect(labels.kindLabel.trim().length).toBeGreaterThan(0);
        expect(labels.primaryActionLabel.trim().length).toBeGreaterThan(0);
        expect(labels.secondaryActionLabel.trim().length).toBeGreaterThan(0);
      }
      expect(zhLabels.kindLabel).not.toBe(enLabels.kindLabel);
      expect(zhLabels.primaryActionLabel).not.toBe(enLabels.primaryActionLabel);
      expect(zhLabels.secondaryActionLabel).not.toBe(enLabels.secondaryActionLabel);
    }
    expect(systemDecisionLabels("zh", "lock").primaryActionLabel).toBe("锁定方向");
    expect(systemDecisionLabels("en", "lock").primaryActionLabel).toBe("Lock Direction");
    expect(systemDecisionLabels("en", "lock").secondaryActionLabel).toBe("Request Revision");

    const authored: ViewPendingDecision & { rationale: string } = {
      bundleId: "checkout",
      decisionKey: "steering:memo-001",
      targetRevision: "r2+p2",
      kind: "steering",
      title: "CP1 遮挡方向裁决 / Steering memo-001",
      prompt: "请确认 390px 下吸底按钮修复方向 — keep authored wording.",
      rationale: "原始理由：Owner 要求保留中文与 English 原文。",
      options: [
        { id: "fix", label: "抬高 24px 后复测 CP2", recommended: true },
        { id: "keep", label: "Keep current layout for now", recommended: false },
      ],
    };
    for (const locale of ["zh", "en"] as const satisfies readonly Locale[]) {
      const localized = localizeDecision(authored, locale) as typeof authored;
      expect(localized).toEqual(authored);
      expect(localized.title).toBe(authored.title);
      expect(localized.prompt).toBe(authored.prompt);
      expect(localized.rationale).toBe(authored.rationale);
      expect(localized.options.map((option) => option.label)).toEqual(
        authored.options.map((option) => option.label),
      );
    }
  });
});

describe("decision-dock.ts decided receipt tones and stale target banner", () => {
  const demoPacket: PacketItem = {
    root: "notes",
    bundleId: "notes:2026-12-23/demo",
    title: "Demo",
    relPath: "2026-12-23/demo",
    pendingCount: 0,
    files: [{ relPath: "2026-12-23/demo/goal-contract.md", kind: "markdown" }],
  };

  function renderDockCard(
    kind: ViewPendingDecision["kind"],
    action: string,
    targetRevision: string,
    receiptTargetRevision = targetRevision,
  ): string {
    const decision: DecisionItem = {
      id: `${demoPacket.bundleId}::${action}`,
      bundleId: demoPacket.bundleId,
      decisionKey: action,
      targetRevision,
      kind,
      title: "Approval decision",
      prompt: "Review target",
      options: [],
    };
    const receipt: Receipt = {
      id: "OD-001",
      recordId: "rec-1",
      decisionId: decision.id,
      bundleId: decision.bundleId,
      targetRevision: receiptTargetRevision,
      action,
      note: "",
      timestamp: "2026-12-25T00:00:00Z",
      status: "active",
    };
    let html = "";
    withDocumentStub((get) => {
      renderDecisionDock(
        makeAppState({
          locale: "en",
          packets: [demoPacket],
          activePacketId: demoPacket.bundleId,
          decisions: [decision],
          receipts: [receipt],
        }),
        demoPacket,
      );
      html = get("dock-cards").innerHTML;
    });
    return html;
  }

  test("colors decided request-changes and request-revision receipts with warning tone and approve with success tone", () => {
    const changesHtml = renderDockCard("approval", "request-changes", "r1");
    expect(changesHtml).toContain('data-state="changes_requested"');
    expect(changesHtml).toContain("tone-warning");
    expect(changesHtml).not.toContain("tone-success");

    const revisionHtml = renderDockCard("lock", "request-revision", "r1");
    expect(revisionHtml).toContain('data-state="changes_requested"');
    expect(revisionHtml).toContain("tone-warning");
    expect(revisionHtml).not.toContain("tone-success");

    const approveHtml = renderDockCard("approval", "approve", "r1");
    expect(approveHtml).toContain('data-state="approved"');
    expect(approveHtml).toContain("tone-success");
    expect(approveHtml).not.toContain("tone-warning");
  });

  test("renders stale banner when an r1 receipt meets an r1+p2 target revision", () => {
    const html = renderDockCard("approval", "approve", "r1+p2", "r1");
    expect(html).toContain('class="d-stale-banner"');
    expect(html).toContain("r1+p2");
  });
});

describe("state.ts SSE packet refresh preservation", () => {
  type RefreshState = {
    activePacketId: string | null;
    activeFileRel: string | null;
    scrollTop: number;
    activeRevision: string | null;
    pins: ReviewPin[];
  };

  function packet(id: string, files: ClientPacket["files"]): ClientPacket {
    return {
      root: "notes",
      bundleId: id,
      title: `Title ${id}`,
      relPath: `notes/${id}`,
      pendingCount: 0,
      files,
    };
  }

  test("preserves active packet/file, scroll, prototype revision, and valid pins across refresh", () => {
    const pins: ReviewPin[] = [
      { id: "pin-doc", target: "notes/checkout/goal-contract.md", text: "keep" },
      { id: "pin-p2", target: "notes/checkout/prototypes/p2.html", text: "pin p2" },
    ];
    const current: RefreshState = {
      activePacketId: "checkout",
      activeFileRel: "notes/checkout/prototypes/p2.html",
      scrollTop: 418,
      activeRevision: "p2",
      pins,
    };
    const refreshed = [
      packet("checkout", [
        { relPath: "notes/checkout/goal-contract.md", kind: "markdown" },
        { relPath: "notes/checkout/prototypes/p2.html", kind: "prototype", revision: "p2" },
        { relPath: "notes/checkout/prototypes/p3.html", kind: "prototype", revision: "p3" },
      ]),
    ];

    const next = reconcileViewRefresh(current, refreshed);
    expect(next).toEqual(current);
    expect(next.pins).toBe(pins);
  });

  test("clears or drops only references whose target item disappeared", () => {
    const current: RefreshState = {
      activePacketId: "checkout",
      activeFileRel: "notes/checkout/old.md",
      scrollTop: 260,
      activeRevision: "p2",
      pins: [
        { id: "pin-live", target: "notes/checkout/goal-contract.md", text: "keep" },
        { id: "pin-gone", target: "notes/checkout/old.md", text: "drop" },
      ],
    };
    const refreshed = [
      packet("checkout", [
        { relPath: "notes/checkout/goal-contract.md", kind: "markdown" },
        { relPath: "notes/checkout/prototypes/p3.html", kind: "prototype", revision: "p3" },
      ]),
    ];

    expect(reconcileViewRefresh(current, refreshed)).toEqual({
      activePacketId: "checkout",
      activeFileRel: null,
      scrollTop: 260,
      activeRevision: null,
      pins: [current.pins[0]!],
    });

    expect(reconcileViewRefresh(current, [])).toEqual({
      activePacketId: null,
      activeFileRel: null,
      scrollTop: 0,
      activeRevision: null,
      pins: [],
    });
  });
});

describe("state.ts keyboard navigation with sidebar windowing", () => {
  test("j steps through filtered packets beyond the first page and auto-reveals each target", () => {
    const all = Array.from({ length: 40 }, (_, i) => ({
      root: (i % 4 === 0 ? "iterations" : "notes") as "iterations" | "notes",
      bundleId: `b-${i}`,
      title: `Item ${i}`,
      relPath: `r/b-${i}`,
      pendingCount: 1,
    }));
    const filtered = filterPackets(all, { root: "notes", pendingOnly: true, search: "" });
    expect(filtered).toHaveLength(30);

    let visibleCount = SIDEBAR_PAGE_SIZE;
    let activeId: string = filtered[0]!.bundleId;
    const visited: string[] = [];
    for (let step = 0; step < filtered.length - 1; step++) {
      const next = adjacentFilteredPacket(filtered, activeId, 1)!;
      activeId = next.bundleId;
      visibleCount = visibleCountIncludingTarget(filtered, visibleCount, activeId);
      const window = sidebarVisibleWindow(filtered, visibleCount);
      expect(window.some((p) => p.bundleId === activeId)).toBe(true);
      visited.push(activeId);
    }
    expect(visibleCount).toBeGreaterThan(SIDEBAR_PAGE_SIZE);
    expect(visited).toEqual(filtered.slice(1).map((p) => p.bundleId));
    expect(adjacentFilteredPacket(filtered, activeId, 1)?.bundleId).toBe(activeId);
  });
});

describe("state.ts large evidence packet grouping", () => {
  test("keeps a 100+ capture bundle on a compact primary tier with disambiguated process labels", () => {
    const files = [
      { relPath: "bundle/digest.md", kind: "markdown" },
      ...Array.from({ length: 105 }, (_, i) => ({
        relPath: `bundle/cp-${i + 1}/observation.md`,
        kind: "markdown" as const,
      })),
    ];
    const grouped = groupPacketFiles("bundle", files);
    expect(grouped.primary.map((f) => f.relPath)).toEqual(["bundle/digest.md"]);
    expect(grouped.process).toHaveLength(105);
    const labels = packetFileLabels("bundle", files);
    const processLabels = grouped.process.map((f) => labels.get(f.relPath));
    expect(new Set(processLabels).size).toBe(105);
    expect(processLabels[0]).toBe("cp-1/observation.md");
  });
});

describe("stage-evidence.ts zh evidence metadata localization", () => {
  test("localizes system enum labels in zh while preserving raw enum text and baseReason verbatim", () => {
    const zhHtml = renderEvidenceBarHtml(
      {
        verdict: "impl-drift",
        baseSha: "4e8a91c",
        baseStatus: "feature-absent",
        baseReason: "New surface absent at base — keep raw.",
        verificationSurface: "visual",
        verificationCadence: "async-sidecar",
        checkpoints: [],
        planPath: "plans/demo.md",
      },
      "zh",
    );
    expect(zhHtml).toContain("实现漂移 (impl-drift)");
    expect(zhHtml).toContain("基线 4e8a91c");
    expect(zhHtml).toContain('data-base-status="feature-absent"');
    expect(zhHtml).toContain("新功能缺席 (feature-absent)");
    expect(zhHtml).toContain("视觉 (visual)");
    expect(zhHtml).toContain("异步伴随 (async-sidecar)");
    expect(zhHtml).toContain("根外只读指针");
    expect(zhHtml).toContain("基线说明: New surface absent at base — keep raw.");

    const enHtml = renderEvidenceBarHtml(
      {
        verdict: "impl-drift",
        baseSha: "4e8a91c",
        baseStatus: "feature-absent",
        verificationSurface: "visual",
        verificationCadence: "async-sidecar",
        checkpoints: [],
      },
      "en",
    );
    expect(enHtml).toContain(">impl-drift</span>");
    expect(enHtml).toContain(">base 4e8a91c</span>");
    expect(enHtml).toContain(">feature-absent</span>");
    expect(enHtml).toContain(">visual</span>");
    expect(enHtml).toContain(">async-sidecar</span>");
  });
});

describe("sidebar.ts focused target mode, escape hatch, and deeplink policy", () => {
  const alpha: PacketItem = {
    root: "notes",
    bundleId: "notes:2026-12-23/alpha",
    title: "Alpha Plan",
    relPath: "2026-12-23/alpha",
    pendingCount: 1,
    files: [
      { relPath: "2026-12-23/alpha/goal-contract.md", kind: "markdown" },
      { relPath: "2026-12-23/alpha/prototypes/p2.html", kind: "prototype", revision: "p2" },
      { relPath: "2026-12-23/alpha/assignments/t1.md", kind: "markdown" },
    ],
  };
  const beta: PacketItem = {
    root: "evidence",
    bundleId: "evidence:ev-beta",
    title: "Beta Evidence",
    relPath: "ev-beta",
    pendingCount: 1,
    files: [{ relPath: "ev-beta/steering/SM-001.md", kind: "markdown" }],
  };

  test("enforces back-to-all escape hatch visibility across global unlocked, scope=locked, and target mode", () => {
    const route = { root: "notes" as const, relPath: alpha.relPath };
    expect(isFocusedTargetMode({ mode: "all" }, route)).toBe(true);
    expect(shouldShowBackToAll({ mode: "all" }, route, false)).toBe(true);
    expect(shouldShowBackToAll({ mode: "all" }, route, true)).toBe(false);
    expect(shouldShowBackToAll({ mode: "target", bundleId: beta.bundleId }, route, false)).toBe(false);

    const renderWith = (overrides: Partial<AppState>, active: PacketItem = alpha) => {
      let els: { back: StubEl; inbox: StubEl; name: StubEl; tree: StubEl } | undefined;
      withDocumentStub((get) => {
        renderSidebar(makeAppState({ locale: "zh", packets: [alpha, beta], ...overrides }), active);
        els = {
          back: get("back-all-btn"),
          inbox: get("sb-inbox-section"),
          name: get("sb-packet-name"),
          tree: get("file-tree-container"),
        };
      });
      return els!;
    };

    const unlocked = renderWith({
      activePacketId: alpha.bundleId,
      activeFileRel: alpha.files[1]!.relPath,
      scope: { mode: "all" },
      route,
      scopeLocked: false,
    });
    expect(unlocked.back.hidden).toBe(false);
    expect(unlocked.back.textContent).toBe("← 返回全部");
    expect(unlocked.inbox.hidden).toBe(true);
    expect(unlocked.name.textContent).toBe("Alpha Plan");
    expect(unlocked.tree.innerHTML).toContain('<details class="packet-process-files"');
    expect(unlocked.tree.innerHTML).not.toContain("Beta Evidence");

    const locked = renderWith({ activePacketId: alpha.bundleId, scope: { mode: "all" }, route, scopeLocked: true });
    expect(locked.back.hidden).toBe(true);

    const targeted = renderWith(
      {
        activePacketId: beta.bundleId,
        scope: { mode: "target", bundleId: beta.bundleId, file: "ev-beta/steering/SM-001.md" },
        route: { root: "evidence", relPath: beta.relPath },
        scopeLocked: false,
      },
      beta,
    );
    expect(targeted.back.hidden).toBe(true);
    expect(targeted.name.textContent).toBe("Beta Evidence");
  });

  test("emits token-free canonical deeplinks and preserves non-token query params", () => {
    expect(buildCanonicalPacketPath(alpha, "2026-12-23/alpha/prototypes/p2.html", { scopeLocked: true })).toBe(
      "/p/notes/2026-12-23/alpha?file=prototypes%2Fp2.html&scope=locked",
    );
    expect(buildCanonicalPacketPath(alpha, "2026-12-23/alpha/goal-contract.md")).not.toContain("token");
    expect(stripTokenFromSearch("/p/notes/2026-12-23/alpha", "?file=goal-contract.md&decision=timeout-ux&token=secret&scope=locked")).toBe(
      "/p/notes/2026-12-23/alpha?file=goal-contract.md&decision=timeout-ux&scope=locked",
    );
    expect(parseDeeplinkLocation("/p/notes/2026-12-23/alpha", "?file=prototypes%2Fp2.html&decision=timeout-ux").decision).toBe(
      "timeout-ux",
    );
    expect(matchPacketFile(alpha, "prototypes/p2.html")?.relPath).toBe("2026-12-23/alpha/prototypes/p2.html");
  });

  test("builds owner-decisions.md history markdown containing receipt tone and notes", () => {
    const receipts: Receipt[] = [
      {
        id: "OD-001",
        recordId: "dec-alpha",
        decisionId: "notes:2026-12-23/alpha::timeout-ux",
        bundleId: alpha.bundleId,
        targetRevision: "r1+p2",
        action: "select",
        note: "alpha note",
        timestamp: "2026-12-23T00:00:00.000Z",
        status: "active",
      },
      {
        id: "OD-002",
        recordId: "dec-steer",
        decisionId: "evidence:ev-beta::steering:SM-001",
        bundleId: beta.bundleId,
        targetRevision: "r1+p2",
        action: "fix-reverify",
        note: "fix CTA overlap",
        timestamp: "2026-12-23T00:01:00.000Z",
        status: "active",
      },
    ];
    const md = buildDecisionsMarkdown(receipts, "en");
    expect(md).toContain("alpha note");
    expect(md).toContain("changes_requested");
    expect(md).toContain("fix CTA overlap");
  });

  test("copyTextToClipboard returns false when clipboard and execCommand both fail", async () => {
    const originalDocument = (globalThis as { document?: unknown }).document;
    const originalNavigator = (globalThis as { navigator?: unknown }).navigator;
    (globalThis as { navigator?: unknown }).navigator = {
      clipboard: {
        writeText: async () => {
          throw new Error("denied");
        },
      },
    };
    (globalThis as { document?: unknown }).document = {
      createElement: () => ({
        value: "",
        style: {},
        setAttribute: () => undefined,
        select: () => undefined,
        remove: () => undefined,
      }),
      body: { appendChild: () => undefined },
      execCommand: () => false,
    };
    try {
      expect(await copyTextToClipboard("http://127.0.0.1:4173/p/notes/a")).toBe(false);
    } finally {
      if (originalDocument === undefined) delete (globalThis as { document?: unknown }).document;
      else (globalThis as { document?: unknown }).document = originalDocument;
      if (originalNavigator === undefined) delete (globalThis as { navigator?: unknown }).navigator;
      else (globalThis as { navigator?: unknown }).navigator = originalNavigator;
    }
  });
});

describe("quick-notes.ts, formatOrcheSummary, and decision-dock.ts pin composer", () => {
  const samplePacket: PacketItem = {
    root: "notes",
    bundleId: "notes:2026-12-25/qn-demo",
    title: "Quick Notes Demo",
    relPath: "2026-12-25/qn-demo",
    pendingCount: 1,
    files: [
      { relPath: "2026-12-25/qn-demo/goal-contract.md", kind: "markdown" },
      { relPath: "2026-12-25/qn-demo/notes.md", kind: "markdown" },
    ],
  };

  const choiceDecision = (overrides: Partial<DecisionItem> = {}): DecisionItem => ({
    id: `${samplePacket.bundleId}::layout`,
    bundleId: samplePacket.bundleId,
    decisionKey: "layout",
    targetRevision: "r1+p2",
    kind: "choice",
    title: "确认结算页吸底按钮方案？",
    prompt: "移动端 390px 吸底按钮遮挡优惠码输入框（原文不翻译）。",
    options: [{ id: "opt-a", label: "保留两段式结算（推荐）", recommended: true }],
    ...overrides,
  });

  test("blockers include open steering memos and non-on-track evidence verdicts, not on-track verdicts", () => {
    const steering = choiceDecision({
      id: `${samplePacket.bundleId}::steering:SM-1`,
      decisionKey: "steering:SM-1",
      kind: "steering",
      title: "Steering Memo SM-1",
      prompt: "吸底 CTA 仍遮挡 12px，需 Owner 裁决。",
      targetRevision: "p2",
    });

    const drifted = formatOrcheSummary({
      packet: {
        ...samplePacket,
        evidence: {
          verdict: "impl-drift",
          baseStatus: "captured",
          baseSha: "4e8a91c",
          checkpoints: ["CP1"],
        },
      },
      decisions: [steering],
      receipts: [],
      pins: [],
      apiMode: false,
      serverPending: new Set(),
    });
    expect(drifted).toContain("## Decisions");
    expect(drifted).toContain("## Blockers");
    expect(drifted).toContain("Steering Memo SM-1");
    expect(drifted).toContain("impl-drift");
    expect(drifted).toContain("## Pins");
    expect(drifted).toContain("## Next actions");
    expect(drifted).toContain("## Evidence pointers");

    const onTrack = buildQuickNotes({
      bundleId: samplePacket.bundleId,
      evidence: { verdict: "on-track", baseStatus: "captured", checkpoints: [] },
      decisions: [steering],
      receipts: [],
      apiMode: false,
      serverPending: new Set(),
    });
    expect(onTrack.blockers.some((b) => b.kind === "evidence")).toBe(false);
    expect(onTrack.blockers.some((b) => b.kind === "steering")).toBe(true);
  });

  test("steering stale parity: buildQuickNotes and renderDecisionDock agree on r1+p1 -> r1+p2 and offline non-monotonic r2 -> r1", () => {
    const renderDockHtml = (overrides: Partial<AppState>) => {
      let html = "";
      withDocumentStub((get) => {
        renderDecisionDock(
          makeAppState({
            locale: "en",
            packets: [samplePacket],
            activePacketId: samplePacket.bundleId,
            ...overrides,
          }),
          samplePacket,
        );
        html = get("dock-cards").innerHTML;
      });
      return html;
    };
    const steering = choiceDecision({
      id: `${samplePacket.bundleId}::steer-stale`,
      decisionKey: "steer-stale",
      kind: "steering",
      targetRevision: "r1+p2",
      title: "Steering memo stale check",
    });
    const receipt = (targetRevision: string): Receipt => ({
      id: "OD-steer-1",
      recordId: "rec-steer-1",
      decisionId: steering.id,
      bundleId: steering.bundleId,
      targetRevision,
      action: "owner-waive",
      note: "",
      timestamp: "2026-12-25T09:00:00.000Z",
      status: "active",
    });

    const staleModel = buildQuickNotes({
      bundleId: samplePacket.bundleId,
      decisions: [steering],
      receipts: [receipt("r1+p1")],
      apiMode: false,
      serverPending: new Set([steering.id]),
    });
    expect(staleModel.blockers[0]?.kind === "steering" && staleModel.blockers[0].stale).toEqual({
      from: "r1+p1",
      to: "r1+p2",
    });

    const staleDock = renderDockHtml({
      decisions: [steering],
      receipts: [receipt("r1+p1")],
      serverPending: new Set([steering.id]),
    });
    expect(staleDock).toContain('class="d-stale-banner"');
    expect(staleDock).toContain("r1+p1");
    expect(staleDock).toContain("r1+p2");

    const nonMono = { ...steering, targetRevision: "r1" };
    const nonMonoModel = buildQuickNotes({
      bundleId: samplePacket.bundleId,
      decisions: [nonMono],
      receipts: [receipt("r2")],
      apiMode: false,
      serverPending: new Set(),
    });
    expect(nonMonoModel.blockers).toHaveLength(1);
    expect(nonMonoModel.blockers[0]?.kind === "steering" ? nonMonoModel.blockers[0].stale : "unexpected").toBeUndefined();
    const freshDock = renderDockHtml({
      decisions: [nonMono],
      receipts: [receipt("r2")],
      apiMode: false,
      editing: new Set([nonMono.id]),
    });
    expect(freshDock).not.toContain('class="d-stale-banner"');
  });

  test("preserves authored bilingual text verbatim in decision dock and renders pin composer when draft is open", () => {
    const authored = choiceDecision({
      title: "确认「吸底 CTA」方案？ / Verbatim title",
      prompt: "保留中英文混排原文：do not translate this line.",
    });
    withDocumentStub((get) => {
      renderDecisionDock(
        makeAppState({
          locale: "zh",
          packets: [samplePacket],
          activePacketId: samplePacket.bundleId,
          decisions: [authored],
          pinDraft: {
            target: `${samplePacket.relPath}/prototypes/p2.html`,
            xPct: 42,
            yPct: 68,
            slot: "p2",
            text: "Button clipped on 390px",
          },
        }),
        samplePacket,
      );
      const cards = get("dock-cards").innerHTML;
      expect(cards).toContain(authored.title);
      expect(cards).toContain(authored.prompt);

      const pins = get("dock-pins-panel").innerHTML;
      expect(pins).toContain('class="pin-composer"');
      expect(pins).toContain('id="pin-text-input"');
      expect(pins).toContain("42%");
      expect(pins).toContain("68%");
      expect(dictionaries.zh.savePin).toBeTruthy();
      expect(formatEvidenceEnum("verdict", "impl-drift", "zh")).toContain("impl-drift");
    });
  });

  const makeReceiptRow = (overrides: Partial<Receipt>): Receipt => ({
    id: "OD-X",
    recordId: `rec-${overrides.id ?? "x"}`,
    decisionId: `${samplePacket.bundleId}::layout`,
    bundleId: samplePacket.bundleId,
    targetRevision: "r1+p2",
    action: "approve",
    note: "",
    timestamp: "2026-12-29T08:00:00.000Z",
    status: "active",
    ...overrides,
  });

  const splitDetails = (html: string): { expanded: string; folded: string } => {
    const start = html.indexOf("<details");
    const end = html.indexOf("</details>");
    expect(start).toBeGreaterThanOrEqual(0);
    expect(end).toBeGreaterThan(start);
    const detailsTag = html.slice(start, html.indexOf(">", start) + 1);
    expect(detailsTag.includes("open")).toBe(false);
    return { expanded: html.slice(0, start), folded: html.slice(start, end) };
  };

  test("summaryEl renders current-round receipts expanded and folds prior/retired/superseded receipts into details", () => {
    const current = choiceDecision({ targetRevision: "r1+p2" });
    const receipts: Receipt[] = [
      makeReceiptRow({ id: "OD-CUR-1", targetRevision: "r1+p2", action: "approve" }),
      makeReceiptRow({ id: "OD-PRIOR-1", targetRevision: "r1+p1", action: "request-changes" }),
      makeReceiptRow({
        id: "OD-RETIRED-1",
        decisionId: `${samplePacket.bundleId}::retired-key`,
        targetRevision: "r1+p2",
        action: "approve",
      }),
      makeReceiptRow({ id: "OD-SUPERSEDED-1", targetRevision: "r1+p1", status: "superseded" }),
    ];

    withDocumentStub((get) => {
      for (const [locale, label] of [["zh", "历史轮次 (3)"], ["en", "Prior rounds (3)"]] as const) {
        renderDecisionDock(
          makeAppState({
            locale,
            packets: [samplePacket],
            activePacketId: samplePacket.bundleId,
            decisions: [current],
            receipts,
            apiMode: true,
            serverPending: new Set(),
          }),
          samplePacket,
        );
        const html = get("dock-summary-panel").innerHTML;
        const { expanded, folded } = splitDetails(html);
        expect(expanded).toContain("OD-CUR-1");
        for (const id of ["OD-PRIOR-1", "OD-RETIRED-1", "OD-SUPERSEDED-1"]) {
          expect(expanded).not.toContain(id);
          expect(folded).toContain(id);
        }
        expect(html).toContain(label);
        expect(folded).not.toContain("OD-CUR-1");
      }
    });
  });

  test("pins saved on a confirmed no-decision packet carry the packet revision and fold once targetRevision advances", () => {
    const pinTarget = `${samplePacket.relPath}/prototypes/p2.html`;
    const savedRevision = currentBundleRevision([], samplePacket.bundleId, "r1+p1");
    expect(savedRevision).toBe("r1+p1");
    const pin: ReviewPin = { id: "pin-no-decision", target: pinTarget, text: "无决策轮次批注", revision: savedRevision };

    withDocumentStub((get) => {
      const packetV1: PacketItem = { ...samplePacket, targetRevision: "r1+p1" };
      renderDecisionDock(
        makeAppState({
          packets: [packetV1],
          activePacketId: packetV1.bundleId,
          decisions: [],
          pins: [pin],
        }),
        packetV1,
      );
      expect(get("dock-pins-panel").innerHTML).toContain(pin.text);

      const packetV2: PacketItem = { ...samplePacket, targetRevision: "r2+p1" };
      renderDecisionDock(
        makeAppState({
          packets: [packetV2],
          activePacketId: packetV2.bundleId,
          decisions: [],
          pins: [pin],
        }),
        packetV2,
      );
      const { expanded, folded } = splitDetails(get("dock-pins-panel").innerHTML);
      expect(expanded).not.toContain(pin.text);
      expect(folded).toContain(pin.text);
    });
  });

  test("ReviewPin revision folds prior-round pins and formatOrcheSummary excludes prior-round pins and receipts", () => {
    const current = choiceDecision({ targetRevision: "r1+p2" });
    const pinTarget = `${samplePacket.relPath}/prototypes/p2.html`;
    const currentPin: ReviewPin = { id: "pin-current", target: pinTarget, text: "本轮新批注", revision: "r1+p2" };
    const legacyPin: ReviewPin = { id: "pin-legacy", target: pinTarget, text: "无标记兼容批注" };
    const priorPin: ReviewPin = { id: "pin-prior", target: pinTarget, text: "上一轮旧批注", revision: "r1+p1" };
    const receipts = [
      makeReceiptRow({ id: "OD-CUR-9", targetRevision: "r1+p2", note: "current-round-note" }),
      makeReceiptRow({
        id: "OD-OLD-9",
        targetRevision: "r1+p1",
        note: "prior-round-note",
        action: "request-changes",
      }),
    ];

    withDocumentStub((get) => {
      for (const [locale, label] of [["zh", "历史轮次批注 (1)"], ["en", "Prior-round pins (1)"]] as const) {
        renderDecisionDock(
          makeAppState({
            locale,
            packets: [samplePacket],
            activePacketId: samplePacket.bundleId,
            decisions: [current],
            receipts: [],
            pins: [currentPin, legacyPin, priorPin],
            apiMode: true,
            serverPending: new Set(),
          }),
          samplePacket,
        );
        const html = get("dock-pins-panel").innerHTML;
        const { expanded, folded } = splitDetails(html);
        expect(expanded).toContain(currentPin.text);
        expect(expanded).toContain(legacyPin.text);
        expect(expanded).not.toContain(priorPin.text);
        expect(folded).toContain(priorPin.text);
        expect(html).toContain(label);
      }
    });

    const markdown = formatOrcheSummary({
      packet: samplePacket,
      decisions: [current],
      receipts,
      pins: [currentPin, legacyPin, priorPin],
      apiMode: true,
      serverPending: new Set(),
    });
    expect(markdown).toContain("current-round-note");
    expect(markdown).toContain("OD-CUR-9");
    expect(markdown).toContain(currentPin.text);
    expect(markdown).toContain(legacyPin.text);
    expect(markdown).not.toContain("prior-round-note");
    expect(markdown).not.toContain("OD-OLD-9");
    expect(markdown).not.toContain(priorPin.text);
  });
});
