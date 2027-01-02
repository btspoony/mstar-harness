import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, test } from "bun:test";
import { DEFAULT_FETCH_TIMEOUT_MS, clearInFlightDocuments, loadDocument } from "./api";
import { assembleViewCss, assertOffline } from "./build";
import { renderDecisionDock } from "./decision-dock";
import {
  buildResolveMemoCommand,
  classifyDecisionActionTone,
  indexReceiptsByDecision,
  selectActiveReceipt,
  selectActiveReceiptFromIndex,
} from "./decisions";
import { dictionaries } from "./locale";
import { renderAdhocDocumentPane, renderMarkdownPane } from "./stage-doc";
import {
  getProtoSlotMountCount,
  reconcileProtoSlotsAfterRefresh,
  renderProtoStage,
  renderSplitDocPane,
  renderStageTools,
  resetProtoSlots,
  resolveProtoLayout,
  shouldReuseIframeSlot,
  syncProtoSlotsForPacket,
} from "./stage-proto";
import {
  SIDEBAR_PAGE_SIZE,
  addPin,
  buildPendingInboxItems,
  computePacketDecisionStats,
  computeProtoScale,
  computeSpotlightState,
  filterPinsForPacket,
  filterVisiblePacketFiles,
  formatOrcheSummary,
  groupPacketFilesSemantic,
  isBundlePrototypeFile,
  loadPins,
  pickArtifactFirstFile,
  reconcileViewRefresh,
  resolveExpandSidebarForBundle,
  resolveInitialTheme,
} from "./state";
import type { AppState, DecisionItem, PacketItem, Receipt } from "./types";

const webViewDir = import.meta.dir;
const tokensPath = path.resolve(webViewDir, "../../../design-system/tokens.css");

function stripCssComments(css: string): string {
  return css.replace(/\/\*[\s\S]*?\*\//g, "");
}

function parseCustomPropsBySelector(css: string, selector: string): Map<string, string> {
  const cleaned = stripCssComments(css);
  const props = new Map<string, string>();
  const escaped = selector.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const re = new RegExp(`(?:^|})\\s*${escaped}\\s*\\{([^}]*)\\}`, "g");
  let match: RegExpExecArray | null;
  while ((match = re.exec(cleaned)) !== null) {
    const body = match[1]!;
    const declRe = /(--ms-[a-z0-9-]+)\s*:\s*([^;]+);/gi;
    let decl: RegExpExecArray | null;
    while ((decl = declRe.exec(body)) !== null) {
      props.set(decl[1]!.trim(), decl[2]!.trim());
    }
  }
  return props;
}

function hexToRgb(hex: string): [number, number, number] {
  const normalized = hex.trim().replace(/^#/, "");
  if (normalized.length === 3) {
    const r = Number.parseInt(normalized[0]! + normalized[0]!, 16);
    const g = Number.parseInt(normalized[1]! + normalized[1]!, 16);
    const b = Number.parseInt(normalized[2]! + normalized[2]!, 16);
    return [r, g, b];
  }
  if (normalized.length !== 6) {
    throw new Error(`Unsupported color literal for WCAG contrast check: ${hex}`);
  }
  return [
    Number.parseInt(normalized.slice(0, 2), 16),
    Number.parseInt(normalized.slice(2, 4), 16),
    Number.parseInt(normalized.slice(4, 6), 16),
  ];
}

function relativeLuminance(hex: string): number {
  const [r, g, b] = hexToRgb(hex).map((channel) => {
    const s = channel / 255;
    return s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * r! + 0.7152 * g! + 0.0722 * b!;
}

function wcagContrastRatio(fgHex: string, bgHex: string): number {
  const l1 = relativeLuminance(fgHex);
  const l2 = relativeLuminance(bgHex);
  const lighter = Math.max(l1, l2);
  const darker = Math.min(l1, l2);
  return (lighter + 0.05) / (darker + 0.05);
}

type FakeNode = {
  id: string;
  tagName: string;
  className: string;
  title: string;
  src: string;
  innerHTML: string;
  textContent: string;
  clientWidth: number;
  clientHeight: number;
  isConnected: boolean;
  dataset: Record<string, string>;
  style: Record<string, string>;
  attrs: Record<string, string>;
  children: FakeNode[];
  parentElement: FakeNode | null;
  classList: {
    toggle: (name: string, force?: boolean) => void;
    add: (name: string) => void;
    remove: (name: string) => void;
  };
  setAttribute: (name: string, value: string) => void;
  getAttribute: (name: string) => string | null;
  insertBefore: (node: FakeNode, ref: FakeNode | null) => FakeNode;
  appendChild: (node: FakeNode) => FakeNode;
  querySelector: (selector: string) => FakeNode | null;
};

function makeFakeNode(tagName: string, id = ""): FakeNode {
  const classes = new Set<string>();
  const node: FakeNode = {
    id,
    tagName: tagName.toUpperCase(),
    className: "",
    title: "",
    src: "",
    innerHTML: "",
    textContent: "",
    clientWidth: 1200,
    clientHeight: 720,
    isConnected: true,
    dataset: {},
    style: {},
    attrs: {},
    children: [],
    parentElement: null,
    classList: {
      toggle: (name, force) => {
        const on = force ?? !classes.has(name);
        if (on) classes.add(name);
        else classes.delete(name);
      },
      add: (name) => {
        classes.add(name);
      },
      remove: (name) => {
        classes.delete(name);
      },
    },
    setAttribute: (name, value) => {
      node.attrs[name] = value;
    },
    getAttribute: (name) => node.attrs[name] ?? null,
    insertBefore: (child, ref) => {
      child.parentElement = node;
      child.isConnected = true;
      const idx = ref ? node.children.indexOf(ref) : -1;
      if (idx === -1) node.children.push(child);
      else node.children.splice(idx, 0, child);
      return child;
    },
    appendChild: (child) => {
      child.parentElement = node;
      child.isConnected = true;
      node.children.push(child);
      return child;
    },
    querySelector: (selector) => {
      if (selector === "iframe.proto-iframe") {
        return node.children.find((c) => c.tagName === "IFRAME" && c.className === "proto-iframe") ?? null;
      }
      return null;
    },
  };
  return node;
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
    stageView: "proto",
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

function makeDecisionItem(bundleId: string, key: string): DecisionItem {
  return {
    id: `${bundleId}::${key}`,
    bundleId,
    decisionKey: key,
    targetRevision: "r1",
    kind: "approval",
    title: `Decision ${key}`,
    prompt: "Prompt",
    options: [],
  };
}

function makeActiveReceipt(decision: DecisionItem, action: string): Receipt {
  return {
    id: "OD-001",
    recordId: `rec-${decision.decisionKey}`,
    decisionId: decision.id,
    bundleId: decision.bundleId,
    targetRevision: decision.targetRevision,
    action,
    note: "",
    timestamp: "2026-12-25T00:00:00Z",
    status: "active",
  };
}

function withFakeDocument(run: (get: (id: string) => FakeNode) => void): void {
  const nodes = new Map<string, FakeNode>();
  const get = (id: string) => {
    let node = nodes.get(id);
    if (!node) {
      node = makeFakeNode("div", id);
      nodes.set(id, node);
    }
    return node;
  };
  const originalDocument = (globalThis as { document?: unknown }).document;
  (globalThis as { document?: unknown }).document = {
    getElementById: get,
    createElement: (tag: string) => makeFakeNode(tag),
  };
  try {
    run(get);
  } finally {
    if (originalDocument === undefined) delete (globalThis as { document?: unknown }).document;
    else (globalThis as { document?: unknown }).document = originalDocument;
  }
}

describe("I-001555: browser bundle & sandbox hygiene", () => {
  test("bundled browser app excludes test globals, fixture generators, and allow-same-origin", async () => {
    const build = await Bun.build({
      entrypoints: [path.join(webViewDir, "app.ts")],
      target: "browser",
      minify: true,
      define: { "process.env.NODE_ENV": '"production"' },
    });
    expect(build.success).toBe(true);
    expect(build.outputs).toHaveLength(1);
    const js = await build.outputs[0]!.text();
    expect(js).not.toContain("__mstarViewTest");
    expect(js).not.toContain("makeFixturePackets");
    expect(js).not.toContain("makeFixtureDecisions");
    expect(js).not.toContain("allow-same-origin");
  });
});

describe("I-001557: sidebar filter reset ordering before pagination reveal", () => {
  test("resets excluding filters and window to page size BEFORE expanding to include target beyond page 1", () => {
    const packets = Array.from({ length: 35 }, (_, i) => ({
      root: (i < 5 ? "iterations" : "notes") as "iterations" | "notes",
      bundleId: `pkt-${i}`,
      title: `Packet ${i}`,
      relPath: `r/pkt-${i}`,
      pendingCount: i === 29 ? 0 : 1,
    }));

    const out = resolveExpandSidebarForBundle(
      packets,
      { root: "iterations", pendingOnly: true, search: "only-match-zero" },
      60,
      "pkt-29",
    );
    expect(out.didResetFilter).toBe(true);
    expect(out.filter).toEqual({ root: "all", pendingOnly: false, search: "" });
    expect(out.visibleCount).toBe(30);

    const earlyTarget = resolveExpandSidebarForBundle(
      packets,
      { root: "iterations", pendingOnly: false, search: "" },
      60,
      "pkt-12",
    );
    expect(earlyTarget.didResetFilter).toBe(true);
    expect(earlyTarget.visibleCount).toBe(SIDEBAR_PAGE_SIZE);

    const inFilterTarget = resolveExpandSidebarForBundle(
      packets,
      { root: "all", pendingOnly: false, search: "" },
      20,
      "pkt-26",
    );
    expect(inFilterTarget.didResetFilter).toBe(false);
    expect(inFilterTarget.visibleCount).toBe(27);
  });
});

describe("persistent zero-reload prototype iframe slots", () => {
  test("shouldReuseIframeSlot matches only identical non-null URLs", () => {
    expect(shouldReuseIframeSlot("/sandbox/cap/p2.html", "/sandbox/cap/p2.html")).toBe(true);
    expect(shouldReuseIframeSlot("/sandbox/cap/p1.html", "/sandbox/cap/p2.html")).toBe(false);
    expect(shouldReuseIframeSlot(null, "/sandbox/cap/p2.html")).toBe(false);
    expect(shouldReuseIframeSlot("/sandbox/cap/p2.html", null)).toBe(false);
  });

  test("resolveProtoLayout covers all five split layout states", () => {
    expect(resolveProtoLayout("single", "p1.html", "p2.html", "p1")).toBe("single-p1");
    expect(resolveProtoLayout("single", "p1.html", "p2.html", "p2")).toBe("single-p2");
    expect(resolveProtoLayout("doc-proto", "p1.html", "p2.html", "p1")).toBe("doc-p1");
    expect(resolveProtoLayout("doc-proto", "p1.html", "p2.html", "p2")).toBe("doc-p2");
    expect(resolveProtoLayout("compare", "p1.html", "p2.html", "p2")).toBe("compare");
    expect(resolveProtoLayout("compare", null, "p2.html", "p2")).toBe("single-p2");
  });

  test("preserves iframe element identity and mountCount=1 across layout, theme, and decision updates", () => {
    const packet: PacketItem = {
      root: "notes",
      bundleId: "notes:slot-reuse",
      title: "Slot Reuse",
      relPath: "slot-reuse",
      pendingCount: 0,
      files: [
        { relPath: "slot-reuse/goal-contract.md", kind: "markdown" },
        {
          relPath: "slot-reuse/prototypes/p1.html",
          kind: "prototype",
          revision: "p1",
          sandboxCapability: "cap-slot-1",
        },
        {
          relPath: "slot-reuse/prototypes/p2.html",
          kind: "prototype",
          revision: "p2",
          sandboxCapability: "cap-slot-2",
        },
      ],
    };

    withFakeDocument((get) => {
      const state = makeAppState({ packets: [packet], activePacketId: packet.bundleId });
      syncProtoSlotsForPacket(state, packet);

      renderProtoStage(state, packet);
      const initialP2Iframe = get("box-p2").querySelector("iframe.proto-iframe");
      expect(initialP2Iframe).not.toBeNull();
      expect(initialP2Iframe?.getAttribute("sandbox")).toBe("allow-scripts");
      const initialP2Mounts = getProtoSlotMountCount("p2");
      expect(initialP2Mounts).toBe(1);

      state.splitMode = "doc-proto";
      state.theme = "dark";
      renderProtoStage(state, packet);
      expect(get("proto-grid-surface").dataset.layout).toBe("doc-p2");
      expect(get("box-p2").querySelector("iframe.proto-iframe")).toBe(initialP2Iframe);
      expect(getProtoSlotMountCount("p2")).toBe(initialP2Mounts);

      state.splitMode = "compare";
      state.receipts = [
        {
          id: "OD-001",
          recordId: "r-1",
          decisionId: "notes:slot-reuse::approve",
          bundleId: packet.bundleId,
          targetRevision: "p2",
          action: "approve",
          note: "",
          timestamp: "2026-12-25T00:00:00Z",
          status: "active",
        },
      ];
      renderProtoStage(state, packet);
      expect(get("proto-grid-surface").dataset.layout).toBe("compare");
      expect(get("box-p2").querySelector("iframe.proto-iframe")).toBe(initialP2Iframe);
      expect(getProtoSlotMountCount("p2")).toBe(initialP2Mounts);
    });
  });

  test("syncProtoSlotsForPacket keeps p2 on highest rank and p1 on previous instead of inverting new prototypes", () => {
    const rel = (name: string) => `proto-rank/prototypes/${name}`;
    const makePacket = (names: string[]): PacketItem => ({
      root: "notes",
      bundleId: "notes:proto-rank",
      title: "Proto Rank",
      relPath: "proto-rank",
      pendingCount: 0,
      files: names.map((name) => ({
        relPath: rel(name),
        kind: "prototype" as const,
        revision: name.replace(".html", ""),
        sandboxCapability: `cap-${name.replace(".html", "")}`,
      })),
    });

    const p1Only = makePacket(["p1.html"]);
    const state = makeAppState({ packets: [p1Only], activePacketId: p1Only.bundleId });
    syncProtoSlotsForPacket(state, p1Only);
    expect(state.slotP1Rel).toBeNull();
    expect(state.slotP2Rel).toBe(rel("p1.html"));

    const withP2 = makePacket(["p1.html", "p2.html"]);
    syncProtoSlotsForPacket(state, withP2);
    expect(state.slotP1Rel).toBe(rel("p1.html"));
    expect(state.slotP2Rel).toBe(rel("p2.html"));
    expect(state.activeProtoSlot).toBe("p2");

    // Explicit prototype selection stays pinned; see packages/cli/web-view/stage-proto.ts syncProtoSlotsForPacket.
    syncProtoSlotsForPacket(state, withP2, rel("p1.html"));
    expect(state.slotP1Rel).toBe(rel("p1.html"));
    expect(state.activeProtoSlot).toBe("p1");
  });

  test("reconcileProtoSlotsAfterRefresh advances to a new higher-rank prototype and preserves explicit selection otherwise", () => {
    const rel = (name: string) => `proto-refresh/prototypes/${name}`;
    const makePacket = (names: string[]): PacketItem => ({
      root: "notes",
      bundleId: "notes:proto-refresh",
      title: "Proto Refresh",
      relPath: "proto-refresh",
      pendingCount: 0,
      files: names.map((name) => ({
        relPath: rel(name),
        kind: "prototype" as const,
        revision: name.replace(".html", ""),
        sandboxCapability: `cap-r-${name.replace(".html", "")}`,
      })),
    });

    const prev = makePacket(["p1.html", "p2.html"]);
    const state = makeAppState({
      packets: [prev],
      activePacketId: prev.bundleId,
      activeFileRel: rel("p2.html"),
      stageView: "proto",
    });
    syncProtoSlotsForPacket(state, prev);
    const next = makePacket(["p1.html", "p2.html", "p3.html"]);
    reconcileProtoSlotsAfterRefresh(state, prev, next);
    expect(state.activeFileRel).toBe(rel("p3.html"));
    expect(state.slotP1Rel).toBe(rel("p2.html"));
    expect(state.slotP2Rel).toBe(rel("p3.html"));
    expect(state.activeProtoSlot).toBe("p2");

    syncProtoSlotsForPacket(state, next, rel("p1.html"));
    expect(state.activeProtoSlot).toBe("p1");
    reconcileProtoSlotsAfterRefresh(state, next, next);
    expect(state.activeProtoSlot).toBe("p1");
    expect(state.slotP1Rel).toBe(rel("p1.html"));
    expect(state.slotP2Rel).toBe(rel("p3.html"));
  });

  test("same prototype path reloads iframe src when mtimeMs changes and reuses iframe when mtimeMs is unchanged", () => {
    resetProtoSlots();
    const relP2 = "proto-mtime/prototypes/p2.html";
    const makePacket = (mtimeMs: number): PacketItem => ({
      root: "notes",
      bundleId: "notes:proto-mtime",
      title: "Proto Mtime",
      relPath: "proto-mtime",
      pendingCount: 0,
      files: [
        {
          relPath: relP2,
          kind: "prototype",
          revision: "p2",
          sandboxCapability: "cap-mtime",
          mtimeMs,
        },
      ],
    });

    try {
      withFakeDocument((get) => {
        const packetV1 = makePacket(1000);
        const state = makeAppState({ packets: [packetV1], activePacketId: packetV1.bundleId });
        syncProtoSlotsForPacket(state, packetV1);
        renderProtoStage(state, packetV1);
        const iframe = get("box-p2").querySelector("iframe.proto-iframe");
        expect(iframe).not.toBeNull();
        const srcV1 = iframe!.src;
        expect(srcV1.startsWith("/sandbox/cap-mtime/prototypes/p2.html")).toBe(true);
        expect(srcV1).toContain("mtime=1000");
        const mounts = getProtoSlotMountCount("p2");

        const packetSame = makePacket(1000);
        state.theme = "dark";
        state.locale = "zh";
        state.splitMode = "doc-proto";
        renderProtoStage(state, packetSame);
        expect(get("box-p2").querySelector("iframe.proto-iframe")).toBe(iframe);
        expect(iframe!.src).toBe(srcV1);
        expect(shouldReuseIframeSlot(srcV1, iframe!.src)).toBe(true);
        expect(getProtoSlotMountCount("p2")).toBe(mounts);

        const packetV2 = makePacket(2000);
        renderProtoStage(state, packetV2);
        expect(get("box-p2").querySelector("iframe.proto-iframe")).toBe(iframe);
        expect(iframe!.src).not.toBe(srcV1);
        expect(iframe!.src).toContain("mtime=2000");
        expect(shouldReuseIframeSlot(srcV1, iframe!.src)).toBe(false);
        expect(getProtoSlotMountCount("p2")).toBe(mounts);
      });
    } finally {
      resetProtoSlots();
    }
  });

  test("compare split button label uses current slot badges dynamically", () => {
    const packet: PacketItem = {
      root: "notes",
      bundleId: "notes:compare-label",
      title: "Compare Label",
      relPath: "compare-label",
      pendingCount: 0,
      files: ["p1", "p2", "p4"].map((rev) => ({
        relPath: `compare-label/prototypes/${rev}.html`,
        kind: "prototype" as const,
        revision: rev,
        sandboxCapability: `cap-${rev}`,
      })),
    };
    withFakeDocument((get) => {
      const state = makeAppState({
        packets: [packet],
        activePacketId: packet.bundleId,
        stageView: "proto",
        slotP1Rel: packet.files[1]!.relPath,
        slotP2Rel: packet.files[2]!.relPath,
      });
      renderStageTools(state, packet);
      const labelOf = () =>
        get("stage-tools").innerHTML.match(/data-split-mode="compare"[^>]*>([^<]*)<\/button>/)?.[1];
      expect(labelOf()).toBe("p2 ↔ p4");

      state.slotP1Rel = null;
      renderStageTools(state, packet);
      expect(labelOf()).toBe("p2 ↔ p4");
    });
  });
});

describe("honest 3-state semantics, inbox ordering, and orche summary", () => {
  test("classifyDecisionActionTone separates approved and changes_requested without green leaks", () => {
    for (const action of ["approve", "lock-direction", "select", "owner-waive"]) {
      expect(classifyDecisionActionTone(action)).toBe("approved");
    }
    for (const action of ["request-changes", "request-revision", "fix-reverify", "reopen-plan"]) {
      expect(classifyDecisionActionTone(action)).toBe("changes_requested");
    }
    expect(classifyDecisionActionTone("unknown-action")).toBe("pending");
  });

  test("computePacketDecisionStats prioritizes pending > changes_requested > approved > none and respects V1 counts", () => {
    const dChanges = makeDecisionItem("notes:b1", "approve");
    expect(
      computePacketDecisionStats(
        { bundleId: "notes:b1" },
        [dChanges],
        [makeActiveReceipt(dChanges, "request-changes")],
        false,
        new Set(),
      ),
    ).toMatchObject({ state: "changes_requested", changesRequested: 1, approved: 0, pending: 0 });

    const dRevision = makeDecisionItem("notes:b2", "lock");
    expect(
      computePacketDecisionStats(
        { bundleId: "notes:b2" },
        [dRevision],
        [makeActiveReceipt(dRevision, "request-revision")],
        false,
        new Set(),
      ),
    ).toMatchObject({ state: "changes_requested", changesRequested: 1, approved: 0, pending: 0 });

    const dApproved = makeDecisionItem("notes:b3", "ok");
    const dOpen = makeDecisionItem("notes:b3", "open");
    expect(
      computePacketDecisionStats(
        { bundleId: "notes:b3" },
        [dApproved, dOpen],
        [makeActiveReceipt(dApproved, "approve")],
        false,
        new Set(),
      ),
    ).toMatchObject({ state: "pending", pending: 1, approved: 1, changesRequested: 0 });

    expect(
      computePacketDecisionStats(
        { bundleId: "notes:v1", pendingCount: 0, approvedCount: 2, changesRequestedCount: 1 },
        [],
        [],
        true,
        new Set(),
      ),
    ).toMatchObject({ state: "changes_requested", changesRequested: 1, approved: 2, total: 3 });

    expect(
      computePacketDecisionStats({ bundleId: "notes:empty" }, [], [], false, new Set()).state,
    ).toBe("none");

    const v1Decisions = [makeDecisionItem("notes:v1-dec", "a"), makeDecisionItem("notes:v1-dec", "b")];
    expect(
      computePacketDecisionStats(
        { bundleId: "notes:v1-dec", pendingCount: 0, approvedCount: 1, changesRequestedCount: 1 },
        v1Decisions,
        [],
        true,
        new Set(v1Decisions.map((d) => d.id)),
      ),
      ).toMatchObject({ state: "changes_requested", pending: 0, approved: 1, changesRequested: 1, total: 2 });
  });

  test("computePacketDecisionStats does not lock zero-decision bundles on retired request-changes receipts", () => {
    const retired: Receipt = {
      id: "OD-RET",
      recordId: "rec-ret",
      decisionId: "notes:resolved::retired-key",
      bundleId: "notes:resolved",
      targetRevision: "r1+p1",
      action: "request-changes",
      note: "",
      timestamp: "2026-12-29T00:00:00Z",
      status: "active",
    };
    expect(
      computePacketDecisionStats(
        { bundleId: "notes:resolved", pendingCount: 0, approvedCount: 0, changesRequestedCount: 0 },
        [],
        [retired],
        true,
        new Set(),
      ),
    ).toMatchObject({ state: "none", pending: 0, changesRequested: 0, approved: 0 });
  });

  test("renderProtoStage omits prior-round pin markers while keeping current and unmarked legacy pins", () => {
    const relP2 = "proto-rounds/prototypes/p2.html";
    const packet: PacketItem = {
      root: "notes",
      bundleId: "notes:proto-rounds",
      title: "Proto Rounds",
      relPath: "proto-rounds",
      pendingCount: 1,
      files: [
        { relPath: relP2, kind: "prototype", revision: "p2", sandboxCapability: "cap-rounds" },
      ],
    };
    const decision: DecisionItem = {
      ...makeDecisionItem(packet.bundleId, "choice"),
      targetRevision: "r1+p2",
    };
    const pins = [
      { id: "pin-cur", target: relP2, text: "current pin", revision: "r1+p2" },
      { id: "pin-legacy", target: relP2, text: "legacy pin" },
      { id: "pin-prior", target: relP2, text: "prior pin", revision: "r1+p1" },
    ];

    try {
      withFakeDocument((get) => {
        const state = makeAppState({
          packets: [packet],
          decisions: [decision],
          activePacketId: packet.bundleId,
          pins,
          pinAnchors: new Map(
            pins.map((pin) => [pin.id, { id: pin.id, xPct: 30, yPct: 40, slot: "p2" as const }]),
          ),
        });
        syncProtoSlotsForPacket(state, packet);
        renderProtoStage(state, packet);
        const html = get("pins-p2").innerHTML;
        expect(html).toContain('data-pin-marker="pin-cur"');
        expect(html).toContain('data-pin-marker="pin-legacy"');
        expect(html).not.toContain('data-pin-marker="pin-prior"');
      });
    } finally {
      resetProtoSlots();
    }
  });

  test("computeSpotlightState covers all 4 branches without green leaks", () => {
    const d1 = makeDecisionItem("notes:s", "d1");
    const d2 = makeDecisionItem("notes:s", "d2");

    expect(computeSpotlightState([], [], false, new Set())).toMatchObject({
      pending: 0,
      changesRequested: 0,
      approved: 0,
      tone: "tone-neutral",
      active: false,
      labelKey: "stateNone",
      titleKey: "stateNone",
      shortText: "",
    });

    expect(
      computeSpotlightState([d1, d2], [makeActiveReceipt(d1, "approve"), makeActiveReceipt(d2, "request-changes")], false, new Set()),
    ).toMatchObject({
      pending: 0,
      changesRequested: 1,
      approved: 1,
      tone: "tone-warning",
      active: true,
      labelKey: "changesRequestedCount",
      singularKey: "changesRequestedCountSingular",
      count: 1,
      titleKey: "needsRevisionBadge",
      shortText: "1",
    });

    expect(
      computeSpotlightState([d1, d2], [makeActiveReceipt(d1, "request-changes")], false, new Set()),
    ).toMatchObject({
      pending: 1,
      changesRequested: 1,
      approved: 0,
      tone: "tone-warning",
      active: true,
      labelKey: "decisionsWaiting",
      singularKey: "decisionsWaitingSingular",
      count: 1,
      titleKey: "nextPending",
      shortText: "1",
    });

    expect(
      computeSpotlightState([d1, d2], [makeActiveReceipt(d1, "approve"), makeActiveReceipt(d2, "approve")], false, new Set()),
    ).toMatchObject({
      pending: 0,
      changesRequested: 0,
      approved: 2,
      tone: "tone-success",
      active: false,
      labelKey: "allDecided",
      count: 2,
      titleKey: "allApprovedHint",
      shortText: "",
    });
  });

  test("filterPinsForPacket scopes pins to the active packet path boundary", () => {
    const pins = [
      { id: "p1", target: "demo", text: "root pin" },
      { id: "p2", target: "demo/prototypes/p2.html", text: "proto pin" },
      { id: "p3", target: "demo-2/prototypes/p1.html", text: "sibling pin" },
    ];
    expect(filterPinsForPacket(pins, { relPath: "demo" }).map((p) => p.id)).toEqual(["p1", "p2"]);
    expect(filterPinsForPacket(pins, undefined).map((p) => p.id)).toEqual(["p1", "p2", "p3"]);
  });

  test("buildPendingInboxItems orders pending -> changes_requested -> approved -> none", () => {
    const packets: PacketItem[] = [
      { root: "notes", bundleId: "notes:none", title: "None", relPath: "none", files: [], pendingCount: 0 },
      { root: "notes", bundleId: "notes:ok", title: "OK", relPath: "ok", files: [], pendingCount: 0, approvedCount: 1 },
      {
        root: "notes",
        bundleId: "notes:cr",
        title: "CR",
        relPath: "cr",
        files: [],
        pendingCount: 0,
        changesRequestedCount: 1,
      },
      { root: "notes", bundleId: "notes:p1", title: "P1", relPath: "p1", files: [], pendingCount: 1 },
      { root: "notes", bundleId: "notes:p3", title: "P3", relPath: "p3", files: [], pendingCount: 3 },
    ];
    const ordered = buildPendingInboxItems(packets, [], [], true, new Set());
    expect(ordered.map((i) => i.packet.bundleId)).toEqual([
      "notes:p3",
      "notes:p1",
      "notes:cr",
      "notes:ok",
      "notes:none",
    ]);
  });

  test("formatOrcheSummary includes Decisions, Blockers, Pins, Next actions, and Evidence pointers", () => {
    const summary = formatOrcheSummary({
      packet: {
        bundleId: "notes:demo",
        title: "Demo Bundle",
        root: "notes",
        relPath: "demo",
        evidence: {
          verdict: "impl-drift",
          baseSha: "abc1234",
          baseStatus: "captured",
          checkpoints: ["CP1", "CP2"],
          planPath: "plans/demo.md",
        },
      },
      decisions: [
        {
          id: "notes:demo::steering:SM-1",
          bundleId: "notes:demo",
          decisionKey: "steering:SM-1",
          targetRevision: "p2",
          kind: "steering",
          title: "Steering Memo SM-1",
          prompt: "Fix overlap",
          options: [],
        },
      ],
      receipts: [],
      pins: [{ id: "pin-1", target: "prototypes/p2.html", text: "Align header" }],
      apiMode: false,
      serverPending: new Set(),
      resolveMemoCommands: ["mstar verify resolve-memo --workflow demo --memo SM-1 --disposition fix-reverify"],
    });
    for (const heading of [
      "## Decisions",
      "## Blockers",
      "## Pins",
      "## Next actions",
      "## Evidence pointers",
    ]) {
      expect(summary).toContain(heading);
    }
    expect(summary).toContain("Align header");
    expect(summary).toContain("resolve-memo");
    expect(summary).toContain("abc1234");
  });
});

describe("OD-002: artifact-first landing & defensive owner-decisions filtering", () => {
  test("pickArtifactFirstFile selects latest numeric pN prototype, else goal-contract.md, else first md, else first non-history file", () => {
    const withProtos = {
      relPath: "bundle",
      files: [
        { relPath: "bundle/owner-decisions.md", kind: "markdown" as const },
        { relPath: "bundle/goal-contract.md", kind: "markdown" as const },
        { relPath: "bundle/prototypes/p1.html", kind: "prototype" as const, revision: "p1" },
        { relPath: "bundle/prototypes/p10.html", kind: "prototype" as const, revision: "p10" },
        { relPath: "bundle/prototypes/p2.html", kind: "prototype" as const, revision: "p2" },
      ],
    };
    expect(pickArtifactFirstFile(withProtos)?.relPath).toBe("bundle/prototypes/p10.html");

    const contractFallback = {
      relPath: "bundle",
      files: [
        { relPath: "bundle/owner-decisions.md", kind: "markdown" as const },
        { relPath: "bundle/notes.md", kind: "markdown" as const },
        { relPath: "bundle/goal-contract.md", kind: "markdown" as const },
      ],
    };
    expect(pickArtifactFirstFile(contractFallback)?.relPath).toBe("bundle/goal-contract.md");

    const mdFallback = {
      relPath: "bundle",
      files: [
        { relPath: "bundle/owner-decisions.md", kind: "markdown" as const },
        { relPath: "bundle/digest.md", kind: "markdown" as const },
        { relPath: "bundle/cp-1/shot.png", kind: "image" as const },
      ],
    };
    expect(pickArtifactFirstFile(mdFallback)?.relPath).toBe("bundle/digest.md");

    const imageFallback = {
      relPath: "bundle",
      files: [
        { relPath: "bundle/owner-decisions.md", kind: "markdown" as const },
        { relPath: "bundle/cp-1/shot.png", kind: "image" as const },
      ],
    };
    expect(pickArtifactFirstFile(imageFallback)?.relPath).toBe("bundle/cp-1/shot.png");

    expect(
      pickArtifactFirstFile({
        relPath: "bundle",
        files: [{ relPath: "bundle/owner-decisions.md", kind: "markdown" as const }],
      }),
    ).toBeUndefined();
  });

  test("filterVisiblePacketFiles and groupPacketFilesSemantic exclude owner-decisions.md", () => {
    const files = [
      { relPath: "bundle/owner-decisions.md", kind: "markdown" as const },
      { relPath: "bundle/sub/OWNER-DECISIONS.MD", kind: "markdown" as const },
      { relPath: "bundle/goal-contract.md", kind: "markdown" as const },
      { relPath: "bundle/prototypes/p2.html", kind: "prototype" as const },
      { relPath: "bundle/prototypes/p1.html", kind: "prototype" as const },
      { relPath: "bundle/cp-1/observation.md", kind: "markdown" as const },
      { relPath: "bundle/cp-1/shot.png", kind: "image" as const },
    ];
    expect(filterVisiblePacketFiles(files).map((f) => f.relPath)).not.toContain("bundle/owner-decisions.md");
    expect(filterVisiblePacketFiles(files).map((f) => f.relPath)).not.toContain("bundle/sub/OWNER-DECISIONS.MD");

    const grouped = groupPacketFilesSemantic("bundle", files);
    expect(grouped.contract.map((f) => f.relPath)).toEqual(["bundle/goal-contract.md"]);
    expect(grouped.prototype.map((f) => f.relPath)).toEqual([
      "bundle/prototypes/p1.html",
      "bundle/prototypes/p2.html",
    ]);
    expect(grouped.evidence.map((f) => f.relPath)).toEqual([
      "bundle/cp-1/observation.md",
      "bundle/cp-1/shot.png",
    ]);
  });

  test("renderSplitDocPane excludes owner-decisions.md from the split document selector", () => {
    const packet: PacketItem = {
      root: "notes",
      bundleId: "notes:split-filter",
      title: "Split Filter",
      relPath: "split-filter",
      pendingCount: 0,
      files: [
        { relPath: "split-filter/owner-decisions.md", kind: "markdown" },
        { relPath: "split-filter/OWNER-DECISIONS.MD", kind: "markdown" },
        { relPath: "split-filter/goal-contract.md", kind: "markdown" },
        { relPath: "split-filter/notes.md", kind: "markdown" },
      ],
    };

    withFakeDocument((get) => {
      const state = makeAppState({ packets: [packet], activePacketId: packet.bundleId });
      renderSplitDocPane(state, packet);
      const optionsHtml = get("split-doc-select").innerHTML;
      expect(optionsHtml).not.toContain("owner-decisions.md");
      expect(optionsHtml).not.toContain("OWNER-DECISIONS.MD");
      expect(optionsHtml).toContain("split-filter/goal-contract.md");
      expect(optionsHtml).toContain("split-filter/notes.md");
      expect(state.splitDocRel).toBe("split-filter/goal-contract.md");
    });
  });
});

describe("prototype transform scale math", () => {
  test("computes accurate scale and labels across fit, downscale, unscaled, 1:1, and mobile presets", () => {
    expect(computeProtoScale("fit", 900, false)).toEqual({
      naturalWidth: null,
      scale: 1,
      scaledWidth: null,
      pctLabel: "Fit · 100%",
    });

    const downscaled = computeProtoScale(1440, 900, false);
    expect(downscaled.scale).toBeCloseTo(900 / 1440, 4);
    expect(downscaled.scale).toBeLessThan(1);
    expect(downscaled.pctLabel).toBe("1440 · 63%");

    const unscaled = computeProtoScale(1440, 1600, false);
    expect(unscaled.scale).toBe(1);
    expect(unscaled.scaledWidth).toBe(1440);

    const oneToOne = computeProtoScale(1440, 500, true);
    expect(oneToOne.scale).toBe(1);
    expect(oneToOne.scaledWidth).toBe(1440);
    expect(oneToOne.pctLabel).toBe("1:1 · 100%");

    const mobile = computeProtoScale(390, 360, false);
    expect(mobile.scale).toBeCloseTo(360 / 390, 4);
    expect(mobile.scale).toBeLessThan(1);
    expect(mobile.pctLabel).toBe("390 · 92%");
  });
});

describe("token SSOT, CSS constraints, and WCAG AA contrast", () => {
  const tokensCss = readFileSync(tokensPath, "utf8");
  const stylesCss = readFileSync(path.join(webViewDir, "styles.css"), "utf8");
  const assembled = assembleViewCss(tokensCss, stylesCss);

  test("assembles canonical tokens ahead of styles with no duplicate base tokens, named @container, remote URLs, or fixed legacy heights", () => {
    expect(assembled.startsWith(tokensCss.replace(/\s+$/, ""))).toBe(true);
    expect(() => assertOffline("assembled view.css", assembled)).not.toThrow();

    const baseTokenNames = new Set(parseCustomPropsBySelector(tokensCss, ":root").keys());
    const appLight = parseCustomPropsBySelector(stylesCss, ":root");
    const appDark = parseCustomPropsBySelector(stylesCss, '[data-ms-theme="dark"]');
    for (const name of appLight.keys()) {
      expect(baseTokenNames.has(name)).toBe(false);
    }
    for (const name of appDark.keys()) {
      expect(baseTokenNames.has(name)).toBe(false);
    }

    expect(/@container\s+[a-zA-Z_-]/.test(stylesCss)).toBe(false);
    expect(/660px|520px/.test(stylesCss)).toBe(false);
  });

  test("meets WCAG AA >= 4.5 contrast for light and dark primary and success buttons", () => {
    const light = parseCustomPropsBySelector(assembled, ":root");
    const dark = parseCustomPropsBySelector(assembled, '[data-ms-theme="dark"]');

    expect(wcagContrastRatio(light.get("--ms-on-success")!, light.get("--ms-success")!)).toBeGreaterThanOrEqual(4.5);
    expect(wcagContrastRatio(light.get("--ms-on-accent")!, light.get("--ms-accent")!)).toBeGreaterThanOrEqual(4.5);
    expect(wcagContrastRatio(dark.get("--ms-on-success")!, dark.get("--ms-success")!)).toBeGreaterThanOrEqual(4.5);
    expect(wcagContrastRatio(dark.get("--ms-on-accent")!, dark.get("--ms-accent")!)).toBeGreaterThanOrEqual(4.5);
  });

  test("curtain-tag uses literal white ink with WCAG AA contrast on dark scrim in both themes", () => {
    const cleaned = stripCssComments(stylesCss);
    const match = /\.curtain-tag\s*\{([^}]*)\}/.exec(cleaned);
    expect(match).not.toBeNull();
    const block = match![1]!;
    const colorMatch = /(?:^|;)\s*color\s*:\s*([^;]+)/i.exec(block);
    expect(colorMatch?.[1]?.trim().toLowerCase()).toBe("#ffffff");
    const bgMatch = /background\s*:\s*rgba\(\s*(\d+)\s*,\s*(\d+)\s*,\s*(\d+)\s*,\s*([0-9.]+)\s*\)/i.exec(block);
    expect(bgMatch).not.toBeNull();
    const [, sr, sg, sb, sa] = bgMatch!;
    const alpha = Number(sa);
    const compositeHex = (backdropHex: string) => {
      const [br, bg, bb] = hexToRgb(backdropHex);
      const blend = (fg: number, bgCh: number) =>
        Math.round(fg * alpha + bgCh * (1 - alpha)).toString(16).padStart(2, "0");
      return `#${blend(Number(sr), br)}${blend(Number(sg), bg)}${blend(Number(sb), bb)}`;
    };
    const light = parseCustomPropsBySelector(assembled, ":root");
    const dark = parseCustomPropsBySelector(assembled, '[data-ms-theme="dark"]');
    expect(wcagContrastRatio("#ffffff", compositeHex(light.get("--ms-bg-surface")!))).toBeGreaterThanOrEqual(4.5);
    expect(wcagContrastRatio("#ffffff", compositeHex(dark.get("--ms-bg-surface")!))).toBeGreaterThanOrEqual(4.5);
  });
});

describe("theme detection, resolve-memo helper, and fetch timeout", () => {
  test("resolveInitialTheme honors saved preference and falls back to OS prefersDark", () => {
    expect(resolveInitialTheme("light", true)).toBe("light");
    expect(resolveInitialTheme("dark", false)).toBe("dark");
    expect(resolveInitialTheme(null, true)).toBe("dark");
    expect(resolveInitialTheme(undefined, false)).toBe("light");
    expect(resolveInitialTheme("system", true)).toBe("dark");
  });

  test("buildResolveMemoCommand generates CLI command only for Steering dispositions", () => {
    const steering = {
      kind: "steering",
      bundleId: "evidence:ev-alpha",
      decisionKey: "steering:SM-001",
    };
    expect(buildResolveMemoCommand({ action: "fix-reverify" }, steering)).toBe(
      "mstar verify resolve-memo --workflow ev-alpha --memo SM-001 --disposition fixed-and-reverified",
    );
    expect(buildResolveMemoCommand({ action: "owner-waive" }, steering)).toBe(
      "mstar verify resolve-memo --workflow ev-alpha --memo SM-001 --disposition owner-waived",
    );
    expect(buildResolveMemoCommand({ action: "reopen-plan" }, steering)).toBe(
      "mstar verify resolve-memo --workflow ev-alpha --memo SM-001 --disposition plan-reopened",
    );
    expect(buildResolveMemoCommand({ action: "approve" }, steering)).toBeNull();
    expect(
      buildResolveMemoCommand({ action: "fix-reverify" }, { ...steering, kind: "approval" }),
    ).toBeNull();
    expect(buildResolveMemoCommand(undefined, steering)).toBeNull();
  });

  test("pickArtifactFirstFile prefers highest ranked pN over unranked HTML", () => {
    const packetRel = "2026-12-25/ranked";
    const p2 = { relPath: `${packetRel}/prototypes/p2.html`, kind: "prototype" as const, revision: "p2" };
    const demo = { relPath: `${packetRel}/prototypes/demo.html`, kind: "prototype" as const };
    const contract = { relPath: `${packetRel}/goal-contract.md`, kind: "markdown" as const };
    expect(pickArtifactFirstFile({ relPath: packetRel, files: [p2, demo, contract] })).toEqual(p2);
    expect(pickArtifactFirstFile({ relPath: packetRel, files: [demo, contract] })).toEqual(demo);
  });

  test("loadPins persists and validates canvas pin anchors", () => {
    const store = new Map<string, string>();
    const storage = {
      getItem: (k: string) => store.get(k) ?? null,
      setItem: (k: string, v: string) => void store.set(k, v),
    };
    addPin(storage, {
      id: "pin-1",
      target: "2026-12-25/ranked/prototypes/p2.html",
      text: "Check spacing",
      anchor: { xPct: 42.5, yPct: 18, slot: "p2" },
    });
    expect(loadPins(storage)).toEqual([
      {
        id: "pin-1",
        target: "2026-12-25/ranked/prototypes/p2.html",
        text: "Check spacing",
        anchor: { xPct: 42.5, yPct: 18, slot: "p2" },
      },
    ]);
  });

  test("resolveExpandSidebarForBundle reveals target packet inside buildPendingInboxItems sort order", () => {
    const packets = Array.from({ length: 25 }, (_, i) => ({
      root: "notes" as const,
      bundleId: `notes:pkt-${String(i).padStart(2, "0")}`,
      title: `Packet ${i}`,
      relPath: `2026-12-25/pkt-${i}`,
      pendingCount: i === 0 ? 0 : 1,
      approvedCount: i === 0 ? 1 : 0,
      changesRequestedCount: 0,
      files: [],
    }));
    const sorted = buildPendingInboxItems(packets, [], [], true, new Set()).map((item) => ({
      ...item.packet,
      pendingCount: item.stats.pending,
    }));
    const res = resolveExpandSidebarForBundle(
      sorted,
      { root: "all", pendingOnly: false, search: "" },
      SIDEBAR_PAGE_SIZE,
      "notes:pkt-00",
    );
    expect(res.visibleCount).toBe(25);
  });

  test("guides/*.html is excluded from comparable prototypes/, landing, and semantic prototype group", () => {
    const packetRel = "2026-12-25/v1-v2-bundle";
    const guide = { relPath: `${packetRel}/guides/overview-p99.html`, kind: "prototype" as const };
    const p1 = { relPath: `${packetRel}/prototypes/app-p1.html`, kind: "prototype" as const, revision: "p1" };
    const contract = { relPath: `${packetRel}/goal-contract.md`, kind: "markdown" as const };

    expect(isBundlePrototypeFile(packetRel, guide)).toBe(false);
    expect(isBundlePrototypeFile(packetRel, p1)).toBe(true);

    const groups = groupPacketFilesSemantic(packetRel, [guide, p1, contract]);
    expect(groups.prototype).toEqual([p1]);
    expect(groups.contract.map((f) => f.relPath)).toContain(guide.relPath);

    const guideOnly = { relPath: packetRel, files: [guide, contract] };
    expect(pickArtifactFirstFile(guideOnly)).toEqual(contract);

    const state = makeAppState({
      packets: [{
        root: "notes",
        bundleId: "notes:v1-v2-bundle",
        title: "Bundle",
        relPath: packetRel,
        pendingCount: 0,
        approvedCount: 0,
        changesRequestedCount: 0,
        files: [guide, p1, contract],
      }],
    });
    syncProtoSlotsForPacket(state, state.packets[0], guide.relPath);
    expect(state.slotP1Rel).toBeNull();
    expect(state.slotP2Rel).toBe(guide.relPath);
    expect(state.splitMode).toBe("single");
  });

  test("reconcileViewRefresh preserves heading-anchored pins for surviving files and prunes missing ones", () => {
    const refreshed = [
      {
        root: "notes" as const,
        bundleId: "notes:demo",
        title: "Demo",
        relPath: "2026-12-25/demo",
        pendingCount: 0,
        approvedCount: 0,
        changesRequestedCount: 0,
        files: [
          { relPath: "2026-12-25/demo/goal-contract.md", kind: "markdown" as const },
          { relPath: "2026-12-25/demo/spec#1.md", kind: "markdown" as const },
        ],
      },
    ];
    const next = reconcileViewRefresh(
      {
        activePacketId: "notes:demo",
        activeFileRel: "2026-12-25/demo/goal-contract.md",
        scrollTop: 120,
        activeRevision: null,
        pins: [
          { id: "h1", target: "2026-12-25/demo/goal-contract.md#goals", text: "Keep heading pin" },
          { id: "p1", target: "2026-12-25/demo/goal-contract.md", text: "Keep file pin" },
          { id: "s1", target: "2026-12-25/demo/spec#1.md", text: "Keep hash filename pin" },
          { id: "s2", target: "2026-12-25/demo/spec#1.md#details", text: "Keep hash filename heading pin" },
          { id: "d1", target: "2026-12-25/demo/deleted.md#old", text: "Drop deleted file pin" },
        ],
      },
      refreshed,
    );
    expect(next.pins.map((p) => p.id)).toEqual(["h1", "p1", "s1", "s2"]);
  });

  test("filterPinsForPacket matches standalone hash-anchored pins", () => {
    const pins = [
      { id: "p1", target: "2026-12-25/note.md#sec-a", text: "keep" },
      { id: "p2", target: "2026-12-25/other.md#sec-b", text: "drop" },
    ];
    expect(filterPinsForPacket(pins, { relPath: "2026-12-25/note.md" }).map((p) => p.id)).toEqual(["p1"]);
  });

  test("compact 480px CSS hides .crumbs to prevent 390px sliver", () => {
    const css = readFileSync(path.join(webViewDir, "styles.css"), "utf8");
    const blockStart = css.indexOf("@container (max-width: 480px)");
    expect(blockStart).toBeGreaterThanOrEqual(0);
    const blockEnd = css.indexOf("\n}\n", blockStart);
    const block = css.slice(blockStart, blockEnd === -1 ? undefined : blockEnd + 3);
    expect(block).toMatch(/\.crumbs\s*\{\s*display:\s*none;/);
  });

  test("DEFAULT_FETCH_TIMEOUT_MS is 10 seconds", () => {
    expect(DEFAULT_FETCH_TIMEOUT_MS).toBe(10_000);
  });
});

describe("locale parity and zero hardcoded chrome leaks in index.html", () => {
  test("zh and en dictionaries share identical non-empty key sets", () => {
    const zhKeys = Object.keys(dictionaries.zh).sort();
    const enKeys = Object.keys(dictionaries.en).sort();
    expect(zhKeys).toEqual(enKeys);
    for (const key of zhKeys) {
      expect(dictionaries.zh[key]?.trim().length).toBeGreaterThan(0);
      expect(dictionaries.en[key]?.trim().length).toBeGreaterThan(0);
    }
  });

  test("index.html contains zero hardcoded aria-label, inline scripts, inline handlers, or legacy chrome", () => {
    const html = readFileSync(path.join(webViewDir, "index.html"), "utf8");
    expect(html).not.toMatch(/aria-label\s*=/i);
    expect(html).not.toMatch(/<script(?![^>]*\bsrc=)/i);
    expect(html).not.toMatch(/\bon[a-z]+\s*=/i);
    expect(html).not.toMatch(/device-switcher|device-frame-bar|sse-banner|tabs-bar|trial-dock/i);
  });
});

describe("markdown TOC rail layout, stage container query, depth indentation, and receipt wrap", () => {
  const stylesCss = readFileSync(path.join(webViewDir, "styles.css"), "utf8");
  const cleanCss = stripCssComments(stylesCss);

  function cssBlocks(selector: string): string[] {
    const escaped = selector.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    return [...cleanCss.matchAll(new RegExp(`(?:^|[}\\s])${escaped}\\s*\\{([^}]*)\\}`, "g"))].map((m) => m[1]!);
  }

  function pxValue(block: string, prop: string): number {
    const match = new RegExp(`(?:^|;)\\s*${prop}\\s*:\\s*(\\d+(?:\\.\\d+)?)px`, "i").exec(block);
    return match ? Number(match[1]) : -1;
  }

  test("doc-wrap and mode-pane.doc-wrap lay out #doc-main and #doc-toc side-by-side in a row", () => {
    const docWrap = cssBlocks(".doc-wrap").join(";");
    const modePaneDocWrap = cssBlocks(".mode-pane.doc-wrap").join(";");
    expect(docWrap).toMatch(/flex-direction\s*:\s*row/i);
    expect(docWrap).toMatch(/container-type\s*:\s*inline-size/i);
    expect(modePaneDocWrap).toMatch(/flex-direction\s*:\s*row/i);

    const docToc = cssBlocks(".doc-toc").join(";");
    expect(docToc).toMatch(/align-self\s*:\s*stretch/i);
    expect(docToc).toMatch(/max-height\s*:\s*100%/i);
  });

  test("doc-toc hides via an unnamed <=800px stage/doc container query instead of the 900px workbench block", () => {
    const block900Start = cleanCss.indexOf("@container (max-width: 900px)");
    expect(block900Start).toBeGreaterThanOrEqual(0);
    const block900End = cleanCss.indexOf("\n}\n", block900Start);
    const block900 = cleanCss.slice(block900Start, block900End === -1 ? undefined : block900End + 3);
    expect(block900).not.toMatch(/\.doc-toc\s*\{[^}]*display\s*:\s*none/i);

    const block800Match = /@container\s*\(\s*max-width\s*:\s*800px\s*\)\s*\{([\s\S]*?)\n\}/.exec(cleanCss);
    expect(block800Match).not.toBeNull();
    expect(block800Match![1]!).toMatch(/\.doc-toc\s*\{\s*display\s*:\s*none\s*;?\s*\}/i);
  });

  test("doc-toc indents heading depths 5 and 6 progressively beyond depths 3 and 4", () => {
    const d34 = [...cleanCss.matchAll(/\.doc-toc\s+\[data-depth="3"\][^{]*\{([^}]*)\}/g)].map((m) => m[1]!).join(";");
    const d5 = [...cleanCss.matchAll(/\.doc-toc\s+\[data-depth="5"\][^{]*\{([^}]*)\}/g)].map((m) => m[1]!).join(";");
    const d6 = [...cleanCss.matchAll(/\.doc-toc\s+\[data-depth="6"\][^{]*\{([^}]*)\}/g)].map((m) => m[1]!).join(";");
    expect(pxValue(d34, "padding-left")).toBeGreaterThan(8);
    expect(pxValue(d5, "padding-left")).toBeGreaterThan(pxValue(d34, "padding-left"));
    expect(pxValue(d6, "padding-left")).toBeGreaterThan(pxValue(d5, "padding-left"));
  });

  test("right-dock receipt status lines wrap instead of clipping horizontally", () => {
    const receiptStatus = cssBlocks(".dcard-foot .status").join(";");
    expect(receiptStatus).toMatch(/white-space\s*:\s*normal/i);
    expect(receiptStatus).toMatch(/overflow-wrap\s*:\s*anywhere/i);
    expect(receiptStatus).toMatch(/min-width\s*:\s*0/i);
  });
});

describe("frontend efficiency & indexing regressions", () => {
  test("indexReceiptsByDecision and selectActiveReceiptFromIndex match selectActiveReceipt semantics", () => {
    const receipts: Receipt[] = [
      {
        id: "r1",
        recordId: "rec-1",
        decisionId: "b1::d1",
        bundleId: "b1",
        targetRevision: "r1",
        action: "approve",
        note: "",
        timestamp: "2026-12-25T00:00:00Z",
        status: "superseded",
      },
      {
        id: "r2",
        recordId: "rec-2",
        decisionId: "b1::d1",
        bundleId: "b1",
        targetRevision: "r1",
        action: "request-changes",
        note: "",
        timestamp: "2026-12-25T00:01:00Z",
        status: "active",
      },
      {
        id: "r3",
        recordId: "rec-3",
        decisionId: "b1::d1",
        bundleId: "b1",
        targetRevision: "r2",
        action: "approve",
        note: "",
        timestamp: "2026-12-25T00:02:00Z",
        status: "active",
      },
    ];
    const index = indexReceiptsByDecision(receipts);
    expect(selectActiveReceiptFromIndex(index, "b1::d1")).toEqual(selectActiveReceipt(receipts, "b1::d1"));
    expect(selectActiveReceiptFromIndex(index, "b1::d1", "r1")).toEqual(selectActiveReceipt(receipts, "b1::d1", "r1"));
    expect(selectActiveReceiptFromIndex(index, "b1::d1", "r2")).toEqual(selectActiveReceipt(receipts, "b1::d1", "r2"));
    expect(selectActiveReceiptFromIndex(index, "b1::missing")).toBeUndefined();
  });

  test("buildPendingInboxItems scales over 100 packets x 300 decisions and invalidates when serverPending mutates", () => {
    const packets: PacketItem[] = Array.from({ length: 100 }, (_, i) => ({
      root: "notes" as const,
      bundleId: `notes:perf-${i}`,
      title: `Perf ${i}`,
      relPath: `perf-${i}`,
      files: [],
      pendingCount: 0,
    }));
    const decisions: DecisionItem[] = [];
    const receipts: Receipt[] = [];
    const serverPending = new Set<string>();
    for (let i = 0; i < 100; i++) {
      for (let j = 0; j < 3; j++) {
        const d = makeDecisionItem(`notes:perf-${i}`, `d-${j}`);
        decisions.push(d);
        if (i % 3 === 0 && j === 0) {
          serverPending.add(d.id);
        } else {
          receipts.push({
            ...makeActiveReceipt(d, i % 3 === 1 && j === 0 ? "request-changes" : "approve"),
            id: `OD-${i}-${j}`,
            recordId: `rec-${i}-${j}`,
          });
        }
      }
    }

    const ordered = buildPendingInboxItems(packets, decisions, receipts, true, serverPending);

    expect(ordered).toHaveLength(100);
    for (const item of ordered) {
      expect(item.stats).toEqual(
        computePacketDecisionStats(item.packet, decisions, receipts, true, serverPending),
      );
    }

    const firstPending = ordered[0]!;
    expect(firstPending.stats.pending).toBe(1);
    const firstPendingDecision = decisions.find((d) => d.id === `${firstPending.packet.bundleId}::d-0`)!;
    const receiptsWithApprove = [
      ...receipts,
      {
        ...makeActiveReceipt(firstPendingDecision, "approve"),
        id: "OD-resolved-0",
        recordId: "rec-resolved-0",
      },
    ];
    expect(
      buildPendingInboxItems(packets, decisions, receiptsWithApprove, true, serverPending).find(
        (item) => item.packet.bundleId === firstPending.packet.bundleId,
      )!.stats.pending,
    ).toBe(1);
    serverPending.delete(firstPendingDecision.id);
    const refreshed = buildPendingInboxItems(packets, decisions, receiptsWithApprove, true, serverPending);
    const updated = refreshed.find((item) => item.packet.bundleId === firstPending.packet.bundleId)!;
    expect(updated.stats.pending).toBe(0);
    expect(updated.stats.state).toBe("approved");
  });

  test("renderProtoStage skips unchanged innerHTML writes, skips hidden slot layout reads, and isolates fresh DOM stubs", () => {
    resetProtoSlots();
    const packet: PacketItem = {
      root: "notes",
      bundleId: "notes:perf-proto",
      title: "Perf Proto",
      relPath: "perf-proto",
      pendingCount: 0,
      files: [
        { relPath: "perf-proto/prototypes/p1.html", kind: "prototype", revision: "p1", sandboxCapability: "cap-p1" },
        { relPath: "perf-proto/prototypes/p2.html", kind: "prototype", revision: "p2", sandboxCapability: "cap-p2" },
      ],
    };

    const runWithTrackedDom = (hiddenSurface: boolean) => {
      const htmlWrites = new Map<string, number>();
      const widthReads = new Map<string, number>();
      const nodes = new Map<string, FakeNode>();
      const get = (id: string) => {
        let node = nodes.get(id);
        if (!node) {
          node = makeFakeNode("div", id);
          let htmlVal = "";
          Object.defineProperty(node, "innerHTML", {
            get: () => htmlVal,
            set: (next: string) => {
              htmlVal = next;
              htmlWrites.set(id, (htmlWrites.get(id) ?? 0) + 1);
            },
            configurable: true,
          });
          Object.defineProperty(node, "clientWidth", {
            get: () => {
              widthReads.set(id, (widthReads.get(id) ?? 0) + 1);
              return 1200;
            },
            configurable: true,
          });
          nodes.set(id, node);
        }
        return node;
      };
      (get("proto-grid-surface") as unknown as { hidden: boolean }).hidden = hiddenSurface;
      const origDoc = (globalThis as { document?: unknown }).document;
      (globalThis as { document?: unknown }).document = {
        getElementById: get,
        createElement: (tag: string) => makeFakeNode(tag),
      };
      try {
        const state = makeAppState({ packets: [packet], activePacketId: packet.bundleId });
        syncProtoSlotsForPacket(state, packet);
        renderProtoStage(state, packet);
        const firstToolsWrites = htmlWrites.get("stage-tools") ?? 0;
        const firstPinsWrites = htmlWrites.get("pins-p2") ?? 0;
        const firstP1Reads = widthReads.get("vp-p1") ?? 0;
        const firstP2Reads = widthReads.get("vp-p2") ?? 0;
        const mounts = getProtoSlotMountCount("p2");
        const iframe = get("box-p2").querySelector("iframe.proto-iframe");

        renderProtoStage(state, packet);
        return {
          firstToolsWrites,
          secondToolsWrites: htmlWrites.get("stage-tools") ?? 0,
          firstPinsWrites,
          secondPinsWrites: htmlWrites.get("pins-p2") ?? 0,
          firstP1Reads,
          firstP2Reads,
          secondP2Reads: widthReads.get("vp-p2") ?? 0,
          mountsAfter: getProtoSlotMountCount("p2"),
          mountsBefore: mounts,
          sameIframe: get("box-p2").querySelector("iframe.proto-iframe") === iframe,
        };
      } finally {
        if (origDoc === undefined) delete (globalThis as { document?: unknown }).document;
        else (globalThis as { document?: unknown }).document = origDoc;
      }
    };

    try {
      const firstRun = runWithTrackedDom(false);
      expect(firstRun.firstToolsWrites).toBe(1);
      expect(firstRun.secondToolsWrites).toBe(1);
      expect(firstRun.firstPinsWrites).toBe(1);
      expect(firstRun.secondPinsWrites).toBe(1);
      expect(firstRun.firstP1Reads).toBe(0);
      expect(firstRun.firstP2Reads).toBe(1);
      expect(firstRun.mountsBefore).toBe(1);
      expect(firstRun.mountsAfter).toBe(1);
      expect(firstRun.sameIframe).toBe(true);

      resetProtoSlots();
      const freshRun = runWithTrackedDom(false);
      expect(freshRun.firstToolsWrites).toBe(1);
      expect(freshRun.firstPinsWrites).toBe(1);

      resetProtoSlots();
      const hiddenRun = runWithTrackedDom(true);
      expect(hiddenRun.firstP1Reads).toBe(0);
      expect(hiddenRun.firstP2Reads).toBe(0);
      expect(hiddenRun.secondP2Reads).toBe(0);
    } finally {
      resetProtoSlots();
    }
  });

  test("loadDocument deduplicates concurrent in-flight requests and releases cache after settlement", async () => {
    const origFetch = globalThis.fetch;
    let calls = 0;
    let release!: () => void;
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    globalThis.fetch = (async () => {
      calls += 1;
      await gate;
      return new Response(
        JSON.stringify({ ok: true, document: { html: "<p>doc</p>", toc: [], frontmatter: {} } }),
        { status: 200, headers: { "Content-Type": "application/json" } },
      );
    }) as typeof fetch;

    try {
      const p1 = loadDocument("notes", "demo/goal-contract.md");
      const p2 = loadDocument("notes", "demo/goal-contract.md");
      release();
      const [r1, r2] = await Promise.all([p1, p2]);
      expect(calls).toBe(1);
      expect(r1.ok).toBe(true);
      expect(r2.ok).toBe(true);

      const r3 = await loadDocument("notes", "demo/goal-contract.md");
      expect(r3.ok).toBe(true);
      expect(calls).toBe(2);
    } finally {
      globalThis.fetch = origFetch;
    }
  });

  test("clearInFlightDocuments prevents post-refresh callers from joining stale pre-refresh fetches", async () => {
    const origFetch = globalThis.fetch;
    const resolvers: Array<(res: Response) => void> = [];
    globalThis.fetch = (() =>
      new Promise<Response>((resolve) => {
        resolvers.push(resolve);
      })) as typeof fetch;

    try {
      const stalePromise = loadDocument("notes", "demo/goal-contract.md");
      expect(resolvers).toHaveLength(1);
      clearInFlightDocuments();
      const freshPromise = loadDocument("notes", "demo/goal-contract.md");
      expect(resolvers).toHaveLength(2);

      resolvers[1]!(
        new Response(JSON.stringify({ ok: true, document: { html: "<p>v2</p>", toc: [], frontmatter: {} } }), {
          status: 200,
          headers: { "Content-Type": "application/json" },
        }),
      );
      resolvers[0]!(
        new Response(JSON.stringify({ ok: true, document: { html: "<p>v1</p>", toc: [], frontmatter: {} } }), {
          status: 200,
          headers: { "Content-Type": "application/json" },
        }),
      );

      const [staleRes, freshRes] = await Promise.all([stalePromise, freshPromise]);
      expect(staleRes.ok && staleRes.document.html).toBe("<p>v1</p>");
      expect(freshRes.ok && freshRes.document.html).toBe("<p>v2</p>");
    } finally {
      clearInFlightDocuments();
      globalThis.fetch = origFetch;
    }
  });

  test("renderAdhocDocumentPane shares doc cache so Back restores the original markdown pane", () => {
    withFakeDocument((get) => {
      const docMain = get("doc-main") as FakeNode & { querySelectorAll: () => FakeNode[] };
      docMain.querySelectorAll = () => [];
      const docToc = get("doc-toc") as FakeNode & { hidden: boolean };
      docToc.hidden = false;

      const originalDoc = { html: "<p>original</p>", toc: [{ depth: 2, id: "sec", text: "Sec" }], frontmatter: {} };
      const adhocDoc = { html: "<p>adhoc</p>", toc: [], frontmatter: {} };

      renderMarkdownPane({ doc: originalDoc, fileRelPath: "demo/a.md", locale: "en", loading: false, loadError: null });
      expect(docMain.innerHTML).toContain("<p>original</p>");
      expect(docToc.hidden).toBe(false);

      renderAdhocDocumentPane({ doc: adhocDoc, locale: "en" });
      expect(docMain.innerHTML).toContain("data-adhoc-back=\"1\"");
      expect(docMain.innerHTML).toContain("<p>adhoc</p>");
      expect(docToc.hidden).toBe(true);

      renderMarkdownPane({ doc: originalDoc, fileRelPath: "demo/a.md", locale: "en", loading: false, loadError: null });
      expect(docMain.innerHTML).toContain("<p>original</p>");
      expect(docMain.innerHTML).not.toContain("<p>adhoc</p>");
      expect(docToc.hidden).toBe(false);
    });
  });

  test("direct-action decision cards omit duplicate intent radios while choice cards keep options", () => {
    const packet: PacketItem = {
      root: "notes",
      bundleId: "notes:no-intent",
      title: "No Intent",
      relPath: "no-intent",
      pendingCount: 5,
      files: [],
    };
    const decisions: DecisionItem[] = [
      { ...makeDecisionItem(packet.bundleId, "approve"), kind: "approval" },
      { ...makeDecisionItem(packet.bundleId, "lock"), kind: "lock" },
      { ...makeDecisionItem(packet.bundleId, "steering:SM-1"), kind: "steering" },
      { ...makeDecisionItem(packet.bundleId, "promote"), kind: "skill-promotion" },
      {
        ...makeDecisionItem(packet.bundleId, "pick"),
        kind: "choice",
        options: [
          { id: "opt-a", label: "Option A", recommended: true },
          { id: "opt-b", label: "Option B" },
        ],
      },
    ];

    const nodes = new Map<string, FakeNode & { hidden: boolean; value: string; querySelectorAll: () => FakeNode[] }>();
    const get = (id: string) => {
      let node = nodes.get(id);
      if (!node) {
        node = Object.assign(makeFakeNode("div", id), {
          hidden: false,
          value: "",
          querySelectorAll: () => [],
        });
        nodes.set(id, node);
      }
      return node;
    };
    const origDoc = (globalThis as { document?: unknown }).document;
    (globalThis as { document?: unknown }).document = {
      activeElement: null,
      getElementById: get,
      createElement: (tag: string) => makeFakeNode(tag),
      querySelector: () => null,
      querySelectorAll: () => [],
    };
    try {
      const state = makeAppState({ packets: [packet], decisions, activePacketId: packet.bundleId });
      renderDecisionDock(state, packet);
      const html = get("dock-cards").innerHTML;
      expect(html).not.toContain("intent-box");
      expect(html).not.toContain("intent-seg");
      expect(html).not.toContain("data-d-intent");
      expect(html).toContain("data-d-action=\"notes:no-intent::approve|approve\"");
      expect(html).toContain("data-d-lock=\"notes:no-intent::lock|lock-direction\"");
      expect(html).toContain("data-d-steering=\"notes:no-intent::steering:SM-1|fix-reverify\"");
      expect(html).toContain("data-d-action=\"notes:no-intent::promote|approve-promote\"");
      expect(html).toContain("data-d-pick=\"notes:no-intent::pick|opt-a\"");
      expect(html).toContain("data-d-confirm=\"notes:no-intent::pick\"");
    } finally {
      if (origDoc === undefined) delete (globalThis as { document?: unknown }).document;
      else (globalThis as { document?: unknown }).document = origDoc;
    }
  });

  test("applySlotScales respects computed viewport padding when scaling prototypes", () => {
    resetProtoSlots();
    const packet: PacketItem = {
      root: "notes",
      bundleId: "notes:pad-scale",
      title: "Pad Scale",
      relPath: "pad-scale",
      pendingCount: 0,
      files: [
        { relPath: "pad-scale/prototypes/p2.html", kind: "prototype", revision: "p2", sandboxCapability: "cap-pad" },
      ],
    };
    const origGetComputed = (globalThis as { getComputedStyle?: unknown }).getComputedStyle;
    (globalThis as { getComputedStyle?: unknown }).getComputedStyle = () => ({
      paddingLeft: "40px",
      paddingRight: "40px",
      paddingTop: "20px",
      paddingBottom: "20px",
    });
    try {
      withFakeDocument((get) => {
        get("vp-p2").clientWidth = 800;
        get("vp-p2").clientHeight = 600;
        const state = makeAppState({
          packets: [packet],
          activePacketId: packet.bundleId,
          protoWidth: 1440,
        });
        syncProtoSlotsForPacket(state, packet);
        renderProtoStage(state, packet);
        const expected = computeProtoScale(1440, 800 - 80, false);
        expect(get("clip-p2").style.width).toBe(`${expected.scaledWidth}px`);
        expect(get("scale-hud-p2").textContent).toBe(expected.pctLabel);
      });
    } finally {
      if (origGetComputed === undefined) delete (globalThis as { getComputedStyle?: unknown }).getComputedStyle;
      else (globalThis as { getComputedStyle?: unknown }).getComputedStyle = origGetComputed;
      resetProtoSlots();
    }
  });
});
