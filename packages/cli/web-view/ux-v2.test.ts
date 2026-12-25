import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, test } from "bun:test";
import { DEFAULT_FETCH_TIMEOUT_MS } from "./api";
import { assembleViewCss, assertOffline } from "./build";
import { buildResolveMemoCommand, classifyDecisionActionTone } from "./decisions";
import { dictionaries } from "./locale";
import {
  getProtoSlotMountCount,
  renderProtoStage,
  resolveProtoLayout,
  shouldReuseIframeSlot,
  syncProtoSlotsForPacket,
} from "./stage-proto";
import {
  SIDEBAR_PAGE_SIZE,
  buildPendingInboxItems,
  computePacketDecisionStats,
  computeProtoScale,
  filterVisiblePacketFiles,
  formatOrcheSummary,
  groupPacketFilesSemantic,
  pickArtifactFirstFile,
  resolveExpandSidebarForBundle,
  resolveInitialTheme,
} from "./state";
import type { AppState, DecisionItem, PacketItem, Receipt } from "./types";

const webViewDir = import.meta.dir;
const tokensPath = path.resolve(webViewDir, "../../ui/src/styles/tokens.css");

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

    const stageProto = readFileSync(path.join(webViewDir, "stage-proto.ts"), "utf8");
    const indexHtml = readFileSync(path.join(webViewDir, "index.html"), "utf8");
    expect(stageProto).not.toContain("allow-same-origin");
    expect(stageProto).toContain('"allow-scripts"');
    expect(indexHtml).not.toContain("allow-same-origin");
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
    } finally {
      if (originalDocument === undefined) delete (globalThis as { document?: unknown }).document;
      else (globalThis as { document?: unknown }).document = originalDocument;
    }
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
    const decision = (bundleId: string, key: string): DecisionItem => ({
      id: `${bundleId}::${key}`,
      bundleId,
      decisionKey: key,
      targetRevision: "r1",
      kind: "approval",
      title: `Decision ${key}`,
      prompt: "Prompt",
      options: [],
    });
    const receipt = (d: DecisionItem, action: string): Receipt => ({
      id: "OD-001",
      recordId: `rec-${d.decisionKey}`,
      decisionId: d.id,
      bundleId: d.bundleId,
      targetRevision: d.targetRevision,
      action,
      note: "",
      timestamp: "2026-12-25T00:00:00Z",
      status: "active",
    });

    const dChanges = decision("notes:b1", "approve");
    expect(
      computePacketDecisionStats(
        { bundleId: "notes:b1" },
        [dChanges],
        [receipt(dChanges, "request-changes")],
        false,
        new Set(),
      ),
    ).toMatchObject({ state: "changes_requested", changesRequested: 1, approved: 0, pending: 0 });

    const dRevision = decision("notes:b2", "lock");
    expect(
      computePacketDecisionStats(
        { bundleId: "notes:b2" },
        [dRevision],
        [receipt(dRevision, "request-revision")],
        false,
        new Set(),
      ),
    ).toMatchObject({ state: "changes_requested", changesRequested: 1, approved: 0, pending: 0 });

    const dApproved = decision("notes:b3", "ok");
    const dOpen = decision("notes:b3", "open");
    expect(
      computePacketDecisionStats(
        { bundleId: "notes:b3" },
        [dApproved, dOpen],
        [receipt(dApproved, "approve")],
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
      "mstar verify resolve-memo --workflow ev-alpha --memo SM-001 --disposition fix-reverify",
    );
    expect(buildResolveMemoCommand({ action: "owner-waive" }, steering)).toBe(
      "mstar verify resolve-memo --workflow ev-alpha --memo SM-001 --disposition owner-waive",
    );
    expect(buildResolveMemoCommand({ action: "reopen-plan" }, steering)).toBe(
      "mstar verify resolve-memo --workflow ev-alpha --memo SM-001 --disposition reopen-plan",
    );
    expect(buildResolveMemoCommand({ action: "approve" }, steering)).toBeNull();
    expect(
      buildResolveMemoCommand({ action: "fix-reverify" }, { ...steering, kind: "approval" }),
    ).toBeNull();
    expect(buildResolveMemoCommand(undefined, steering)).toBeNull();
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
