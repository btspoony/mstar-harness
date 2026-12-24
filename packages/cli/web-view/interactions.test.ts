import "./app";
import { describe, expect, test } from "bun:test";
import type {
  OwnerDecisionRecord,
  ViewEvidenceSummary,
  ViewPendingDecision,
} from "../../engine/src/domains/view/types";
import { dictionaries, formatEvidenceEnum, localizeDecision, type Locale } from "./locale";
import {
  applyDecisionRefresh,
  buildSandboxUrl,
  clampCurtainPosition,
  parseViewLinkHref,
  pinTargetBelongsToFile,
  sortPrototypeRevisions,
} from "./prototype";
import { pairEvidenceCaptures, parseEvidenceCapturePath } from "./evidence";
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
import {
  SIDEBAR_PAGE_SIZE,
  adjacentFilteredPacket,
  filterPackets,
  groupPacketFiles,
  packetFileLabels,
  reconcileViewRefresh,
  sidebarVisibleWindow,
  visibleCountIncludingTarget,
} from "./state";
import type { ClientPacket, ClientViewFile, ReviewPin } from "./state";

type EvidenceTestRuntime = {
  state: {
    locale: Locale;
    evidMode: "sbs" | "curtain";
    evidLeftSlot: string | null;
    activeCheckpoint: string | null;
    evidScenario: string | null;
    evidAttempts: Map<string, string>;
    curtainPct: number;
  };
  renderEvidenceBar: (evidence: ViewEvidenceSummary) => string;
  renderEvidenceSection: (packet: ClientPacket) => string;
  toEvidenceCapture: (
    packet: ClientPacket,
    file: ClientViewFile,
  ) => { checkpoint: string; scenario: string; relPath: string; attempt?: string } | null;
};

function getEvidenceRuntime(): EvidenceTestRuntime {
  const runtime = (globalThis as { __mstarViewTest?: EvidenceTestRuntime }).__mstarViewTest;
  if (!runtime) throw new Error("app runtime not exposed for non-browser tests");
  return runtime;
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
    const pairs = pairEvidenceCaptures(
      ["CP10", "CP2", "CP1"],
      [cp10Fold, cp1Cta, baseCta],
    );

    const byScenario = new Map(pairs.map((pair) => [pair.scenario, pair]));
    const cta = byScenario.get("cta-390")!;
    expect(cta.base).toEqual(baseCta);
    expect(cta.checkpoints.map((entry) => entry.checkpoint)).toEqual([
      "CP1",
      "CP2",
      "CP10",
    ]);
    expect(cta.checkpoints[0]!.capture).toEqual(cp1Cta);
    expect("capture" in cta.checkpoints[1]!).toBe(true);
    expect(cta.checkpoints[1]!.capture).toBeNull();
    expect(cta.checkpoints[2]!.capture).toBeNull();

    const fold = byScenario.get("fold-390")!;
    expect("base" in fold).toBe(true);
    expect(fold.base).toBeNull();
    expect(fold.checkpoints.map((entry) => entry.capture)).toEqual([
      null,
      null,
      cp10Fold,
    ]);
  });

  test("parses canonical attempt-based, nested, and legacy capture paths and rejects non-captures", () => {
    expect(parseEvidenceCapturePath("base/base-xxx/captures/desktop-zh.png")).toEqual({
      checkpoint: "Base",
      scenario: "desktop-zh",
      attempt: "base-xxx",
    });
    expect(parseEvidenceCapturePath("cp-1/att-002/captures/desktop-zh.png")).toEqual({
      checkpoint: "CP1",
      scenario: "desktop-zh",
      attempt: "att-002",
    });
    expect(parseEvidenceCapturePath("cp-2/cp2-892cf10-a2/screenshots/desktop-zh.png")).toEqual({
      checkpoint: "CP2",
      scenario: "desktop-zh",
      attempt: "cp2-892cf10-a2",
    });
    expect(parseEvidenceCapturePath("captures/base/cta-390.png")).toEqual({
      checkpoint: "Base",
      scenario: "cta-390",
    });
    expect(parseEvidenceCapturePath("cp-1/att-001/captures/mobile/zh.png")).toEqual({
      checkpoint: "CP1",
      scenario: "mobile/zh",
      attempt: "att-001",
    });
    expect(parseEvidenceCapturePath("base-desktop.png")).toEqual({
      checkpoint: "Base",
      scenario: "desktop",
    });
    expect(parseEvidenceCapturePath("cp1-desktop.png")).toEqual({
      checkpoint: "CP1",
      scenario: "desktop",
    });
    expect(parseEvidenceCapturePath("base/cta-390.png")).toEqual({
      checkpoint: "Base",
      scenario: "cta-390",
    });
    expect(parseEvidenceCapturePath("cp1/cta-390.png")).toEqual({
      checkpoint: "CP1",
      scenario: "cta-390",
    });
    expect(parseEvidenceCapturePath("notes/diagram.png")).toBeNull();
    expect(parseEvidenceCapturePath("captures/logo.png")).toBeNull();
    expect(parseEvidenceCapturePath("att-001/captures/desktop-zh.png")).toBeNull();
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

    expect(parseEvidenceCapturePath("base/../secret.png")).toBeNull();
    expect(parseEvidenceCapturePath("cp-1/att-001/../base/desktop.png")).toBeNull();
    expect(parseEvidenceCapturePath("base/")).toBeNull();
    expect(parseEvidenceCapturePath("cp-1/att-001/captures/base-form/desktop.png")).toEqual({
      checkpoint: "CP1",
      scenario: "base-form/desktop",
      attempt: "att-001",
    });
    expect(parseEvidenceCapturePath("cp-1/base-view/desktop.png")).toEqual({
      checkpoint: "CP1",
      scenario: "base-view/desktop",
    });
    expect(parseEvidenceCapturePath("cp-1/att-fixed/captures/desktop.png")).toEqual({
      checkpoint: "CP1",
      scenario: "desktop",
      attempt: "att-fixed",
    });
    expect(parseEvidenceCapturePath("cp-1/rerun-v2/screenshots/desktop.png")).toEqual({
      checkpoint: "CP1",
      scenario: "desktop",
      attempt: "rerun-v2",
    });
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

describe("app.ts greenfield baseline card, attempt selector, and multi-CP comparison", () => {
  function resetState(runtime: EvidenceTestRuntime): void {
    runtime.state.locale = "en";
    runtime.state.evidMode = "sbs";
    runtime.state.evidLeftSlot = null;
    runtime.state.activeCheckpoint = null;
    runtime.state.evidScenario = null;
    runtime.state.evidAttempts.clear();
    runtime.state.curtainPct = 50;
  }

  test("renders baseStatus pill and baseReason in the evidence bar when present", () => {
    const runtime = getEvidenceRuntime();
    resetState(runtime);

    const withMeta = runtime.renderEvidenceBar({
      baseSha: "4e8a91c",
      baseStatus: "feature-absent",
      baseReason: "New surface absent at base",
      checkpoints: ["CP1", "CP2"],
    });
    expect(withMeta).toContain('data-base-status="feature-absent"');
    expect(withMeta).toContain("New surface absent at base");

    const historical = runtime.renderEvidenceBar({
      baseSha: "4e8a91c",
      checkpoints: ["CP1"],
    });
    expect(historical).not.toContain("data-base-status=");
    expect(historical).not.toContain("evid-base-reason");
  });

  test("delegates toEvidenceCapture to parseEvidenceCapturePath", () => {
    const runtime = getEvidenceRuntime();
    const packet: ClientPacket = {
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
    expect(runtime.toEvidenceCapture(packet, file)).toEqual({
      checkpoint: "CP2",
      scenario: "desktop-zh",
      relPath: file.relPath,
      attempt: "cp2-892cf10-a2",
    });
  });

  test("renders localized greenfield baseline card with baseReason and prototype link without missing-image placeholder", () => {
    const runtime = getEvidenceRuntime();
    resetState(runtime);
    const packet: ClientPacket = {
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

    try {
      const enHtml = runtime.renderEvidenceSection(packet);
      expect(enHtml).toContain("Greenfield baseline (surface absent at Base 4e8a91c)");
      expect(enHtml).toContain("Surface introduced in CP1");
      expect(enHtml).toContain('data-select-file="evidence:gf-1|gf-1/prototypes/p2.html"');
      expect(enHtml).not.toContain("No capture for this checkpoint");

      runtime.state.locale = "zh";
      const zhHtml = runtime.renderEvidenceSection(packet);
      expect(zhHtml).toContain("新功能基线（Base 4e8a91c 尚无此界面）");
      expect(zhHtml).toContain("Surface introduced in CP1");
      expect(zhHtml).not.toContain("该检查点暂无采集截图");
    } finally {
      resetState(runtime);
    }
  });

  test("defaults greenfield multi-CP bundles to CP1 vs CP2, keeps dynamic curtain tags, and exposes attempt selectors", () => {
    const runtime = getEvidenceRuntime();
    resetState(runtime);
    const packet: ClientPacket = {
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

    try {
      const sbsHtml = runtime.renderEvidenceSection(packet);
      expect(sbsHtml).toContain('data-evid-left-slot="CP1"');
      expect(sbsHtml).toContain('data-evid-right-slot="CP2"');
      expect(sbsHtml).toContain('data-greenfield-baseline="1"');
      expect(sbsHtml).toContain('data-evid-left="Base"');
      expect(sbsHtml).toContain('data-evid-attempt="CP1"');
      expect(sbsHtml).not.toContain('data-evid-attempt="CP2"');
      expect(sbsHtml).toContain("att-002/captures/desktop-zh.png");
      expect(sbsHtml).not.toContain("No capture for this checkpoint");

      runtime.state.evidAttempts.set("CP1", "att-001");
      runtime.state.evidMode = "curtain";
      const curtainHtml = runtime.renderEvidenceSection(packet);
      expect(curtainHtml).toContain("att-001/captures/desktop-zh.png");
      expect(curtainHtml).toContain('<span class="curtain-tag curtain-tag-left mono">CP1</span>');
      expect(curtainHtml).toContain('<span class="curtain-tag curtain-tag-right mono">CP2</span>');

      runtime.state.evidLeftSlot = "Base";
      const baseLeftHtml = runtime.renderEvidenceSection(packet);
      expect(baseLeftHtml).toContain('<span class="curtain-tag curtain-tag-left mono">BASE</span>');
      expect(baseLeftHtml).toContain('data-greenfield-baseline="1"');
      expect(baseLeftHtml).not.toContain("No capture for this checkpoint");
    } finally {
      resetState(runtime);
    }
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

  test("publishes lock kind and action labels in both locales", () => {
    for (const locale of ["zh", "en"] as const satisfies readonly Locale[]) {
      const labels = systemDecisionLabels(locale, "lock");
      expect(labels.kindLabel.trim().length).toBeGreaterThan(0);
      expect(labels.primaryActionLabel.trim().length).toBeGreaterThan(0);
      expect(labels.secondaryActionLabel.trim().length).toBeGreaterThan(0);
    }
    expect(systemDecisionLabels("zh", "lock").primaryActionLabel).toBe("锁定方向");
    expect(systemDecisionLabels("en", "lock").primaryActionLabel).toBe("Lock Direction");
    expect(systemDecisionLabels("en", "lock").secondaryActionLabel).toBe("Request Revision");
  });

  test("localizes system-generated approval/steering labels while keeping authored text verbatim", () => {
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

describe("app.ts decided receipt colors and stale target banner", () => {
  type ReceiptCardRuntime = {
    state: {
      locale: Locale;
      decisions: Array<ViewPendingDecision & { id: string }>;
      receipts: Array<Record<string, unknown>>;
      apiMode: boolean;
      serverPending: Set<string>;
      editing: Set<string>;
    };
    renderDecisionCard: (decision: ViewPendingDecision & { id: string }) => string;
  };

  function getReceiptRuntime(): ReceiptCardRuntime {
    const runtime = (globalThis as { __mstarViewTest?: ReceiptCardRuntime }).__mstarViewTest;
    if (!runtime) throw new Error("app runtime not exposed for non-browser tests");
    return runtime;
  }

  function renderWithReceipt(
    rt: ReceiptCardRuntime,
    kind: ViewPendingDecision["kind"],
    action: string,
    targetRevision: string,
    receiptTargetRevision = targetRevision,
  ): string {
    const decision: ViewPendingDecision & { id: string } = {
      id: `notes:2026-12-23/demo::${action}`,
      bundleId: "notes:2026-12-23/demo",
      decisionKey: action,
      targetRevision,
      kind,
      title: "Approval decision",
      prompt: "Review target",
      options: [],
    };
    rt.state.decisions = [decision];
    rt.state.receipts = [
      {
        id: "OD-001",
        recordId: "rec-1",
        decisionId: decision.id,
        bundleId: decision.bundleId,
        targetRevision: receiptTargetRevision,
        action,
        note: "",
        timestamp: "2026-12-25T00:00:00Z",
        status: "active",
      },
    ];
    return rt.renderDecisionCard(decision);
  }

  test("colors decided request-changes and request-revision receipts with warning and approve with success", () => {
    const rt = getReceiptRuntime();
    const prev = {
      locale: rt.state.locale,
      decisions: rt.state.decisions,
      receipts: rt.state.receipts,
      apiMode: rt.state.apiMode,
      serverPending: rt.state.serverPending,
      editing: rt.state.editing,
    };
    rt.state.locale = "en";
    rt.state.apiMode = false;
    rt.state.serverPending = new Set();
    rt.state.editing = new Set();
    try {
      const changesHtml = renderWithReceipt(rt, "approval", "request-changes", "r1");
      expect(changesHtml).toContain("color:var(--ms-warning);");
      expect(changesHtml).not.toContain("color:var(--ms-success);");

      const revisionHtml = renderWithReceipt(rt, "lock", "request-revision", "r1");
      expect(revisionHtml).toContain("color:var(--ms-warning);");
      expect(revisionHtml).not.toContain("color:var(--ms-success);");

      const approveHtml = renderWithReceipt(rt, "approval", "approve", "r1");
      expect(approveHtml).toContain("color:var(--ms-success);");
      expect(approveHtml).not.toContain("color:var(--ms-warning);");
    } finally {
      rt.state.locale = prev.locale;
      rt.state.decisions = prev.decisions;
      rt.state.receipts = prev.receipts;
      rt.state.apiMode = prev.apiMode;
      rt.state.serverPending = prev.serverPending;
      rt.state.editing = prev.editing;
    }
  });

  test("renders stale banner when an r1 receipt meets an r1+p2 target revision", () => {
    const rt = getReceiptRuntime();
    const prev = {
      decisions: rt.state.decisions,
      receipts: rt.state.receipts,
      apiMode: rt.state.apiMode,
      serverPending: rt.state.serverPending,
      editing: rt.state.editing,
    };
    rt.state.apiMode = false;
    rt.state.serverPending = new Set();
    rt.state.editing = new Set();
    try {
      const html = renderWithReceipt(rt, "approval", "approve", "r1+p2", "r1");
      expect(html).toContain('class="d-stale-banner"');
      expect(html).toContain("r1+p2");
    } finally {
      rt.state.decisions = prev.decisions;
      rt.state.receipts = prev.receipts;
      rt.state.apiMode = prev.apiMode;
      rt.state.serverPending = prev.serverPending;
      rt.state.editing = prev.editing;
    }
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

describe("app.ts zh evidence metadata localization", () => {
  test("localizes system enum labels in zh while preserving raw enum text and baseReason verbatim", () => {
    const runtime = getEvidenceRuntime();
    const prev = runtime.state.locale;
    try {
      runtime.state.locale = "zh";
      const html = runtime.renderEvidenceBar({
        verdict: "impl-drift",
        baseSha: "4e8a91c",
        baseStatus: "feature-absent",
        baseReason: "New surface absent at base — keep raw.",
        verificationSurface: "visual",
        verificationCadence: "async-sidecar",
        planPath: "plans/demo.md",
      });
      expect(html).toContain("实现漂移 (impl-drift)");
      expect(html).toContain("基线 4e8a91c");
      expect(html).toContain('data-base-status="feature-absent"');
      expect(html).toContain("新功能缺席 (feature-absent)");
      expect(html).toContain("视觉 (visual)");
      expect(html).toContain("异步伴随 (async-sidecar)");
      expect(html).toContain("根外只读指针");
      expect(html).toContain("基线说明: New surface absent at base — keep raw.");

      runtime.state.locale = "en";
      const enHtml = runtime.renderEvidenceBar({
        verdict: "impl-drift",
        baseSha: "4e8a91c",
        baseStatus: "feature-absent",
        verificationSurface: "visual",
        verificationCadence: "async-sidecar",
      });
      expect(enHtml).toContain(">impl-drift</span>");
      expect(enHtml).toContain(">base 4e8a91c</span>");
      expect(enHtml).toContain(">feature-absent</span>");
      expect(enHtml).toContain(">visual</span>");
      expect(enHtml).toContain(">async-sidecar</span>");
    } finally {
      runtime.state.locale = prev;
    }
  });
});

describe("app.ts focused target mode, current-packet rail, and deeplink sync", () => {
  type FocusedRuntime = {
    state: {
      locale: Locale;
      packets: ClientPacket[];
      decisions: Array<ViewPendingDecision & { id: string }>;
      activePacketId: string;
      activeFileRel: string;
      activeRevision: string | null;
      docs: Map<string, unknown>;
      sseDirty: boolean;
      focusedDecisionId: string | null;
      lastSpotlightId: string | null;
      refusal: { status: number; code: string; path: string; reason: string; recovery: string } | null;
      scope: { mode: "all" } | { mode: "target"; bundleId: string; file?: string };
      route: { root: "notes" | "iterations" | "evidence"; relPath: string } | null;
      scopeLocked: boolean;
      copyLinkActive: boolean;
      receipts: unknown[];
      adhocDoc: unknown;
      serverPending: Set<string>;
      apiMode: boolean;
    };
    renderCurrentPacketRailHtml: () => string;
    renderMainHeaderActions: (packet: ClientPacket, file: ClientViewFile | undefined) => string;
    renderRefusalHtml: (refusal: { status: number; code: string; path: string; reason: string; recovery: string }) => string;
    buildDeeplinkUrl: (packet: Pick<ClientPacket, "root" | "relPath">, fileRelPath?: string | null) => string;
    syncFocusedLocation: (packet: Pick<ClientPacket, "root" | "relPath">, fileRelPath?: string | null) => void;
    applyInitialTargetResolution: (loc: {
      route: { root: "notes" | "iterations" | "evidence"; relPath: string } | null;
      file: string | null;
      decision: string | null;
      scopeLocked: boolean;
    }) => void;
    currentScopedDecisions: () => Array<{ id: string; bundleId: string }>;
    scopedReceipts: () => Array<{ bundleId: string }>;
    buildDecisionsMarkdown: () => string;
    openViewLink: (rootRaw: string, rootRelPath: string, fragment?: string | null) => Promise<void>;
    refreshFromServer: () => Promise<void>;
    copyDeeplink: () => Promise<void>;
    inFocusedMode: () => boolean;
    canShowBackToAll: () => boolean;
  };

  function getFocusedRuntime(): FocusedRuntime {
    const runtime = (globalThis as { __mstarViewTest?: FocusedRuntime }).__mstarViewTest;
    if (!runtime) throw new Error("app runtime not exposed for non-browser tests");
    return runtime;
  }

  function samplePackets(): ClientPacket[] {
    return [
      {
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
      },
      {
        root: "evidence",
        bundleId: "evidence:ev-beta",
        title: "Beta Evidence",
        relPath: "ev-beta",
        pendingCount: 1,
        files: [{ relPath: "ev-beta/steering/SM-001.md", kind: "markdown" }],
      },
    ];
  }

  function sampleDecisions(): Array<ViewPendingDecision & { id: string }> {
    return [
      {
        id: "notes:2026-12-23/alpha::timeout-ux",
        bundleId: "notes:2026-12-23/alpha",
        decisionKey: "timeout-ux",
        targetRevision: "r1+p2",
        kind: "choice",
        title: "Timeout UX",
        prompt: "Choose fallback",
        options: [{ id: "retry", label: "Retry", recommended: true }],
      },
      {
        id: "evidence:ev-beta::steering:SM-001",
        bundleId: "evidence:ev-beta",
        decisionKey: "steering:SM-001",
        targetRevision: "r1+p2",
        kind: "steering",
        title: "Steering Memo SM-001",
        prompt: "CTA overlap",
        options: [{ id: "fix-reverify", label: "Fix", recommended: true }],
      },
    ];
  }

  function resetFocused(rt: FocusedRuntime): void {
    rt.state.locale = "en";
    rt.state.packets = [];
    rt.state.decisions = [];
    rt.state.activePacketId = "";
    rt.state.activeFileRel = "";
    rt.state.activeRevision = null;
    rt.state.docs.clear();
    rt.state.sseDirty = false;
    rt.state.focusedDecisionId = null;
    rt.state.lastSpotlightId = null;
    rt.state.refusal = null;
    rt.state.scope = { mode: "all" };
    rt.state.route = null;
    rt.state.scopeLocked = false;
    rt.state.copyLinkActive = false;
    rt.state.receipts = [];
    rt.state.adhocDoc = null;
    rt.state.serverPending = new Set();
    rt.state.apiMode = false;
    rt.state.mainView = "quick";
  }

  test("renders Current-Packet Rail with pending chips and enforces escape-hatch rules for target and scope=locked", () => {
    const rt = getFocusedRuntime();
    resetFocused(rt);
    try {
      rt.state.packets = samplePackets();
      rt.state.decisions = sampleDecisions();
      rt.state.locale = "zh";

      rt.state.scope = { mode: "all" };
      rt.applyInitialTargetResolution({
        route: { root: "notes", relPath: "2026-12-23/alpha" },
        file: "prototypes/p2.html",
        decision: "timeout-ux",
        scopeLocked: false,
      });
      expect(rt.inFocusedMode()).toBe(true);
      expect(rt.canShowBackToAll()).toBe(true);
      expect(rt.state.activeFileRel).toBe("2026-12-23/alpha/prototypes/p2.html");
      expect(rt.state.focusedDecisionId).toBe("notes:2026-12-23/alpha::timeout-ux");
      expect(rt.currentScopedDecisions().map((d) => d.bundleId)).toEqual(["notes:2026-12-23/alpha"]);

      const globalRail = rt.renderCurrentPacketRailHtml();
      expect(globalRail).toContain('class="back-to-all-link"');
      expect(globalRail).toContain("← 返回全部");
      expect(globalRail).toContain('data-focus-decision="notes:2026-12-23/alpha::timeout-ux"');
      expect(globalRail).toContain("Alpha Plan");
      expect(globalRail).not.toContain("Beta Evidence");
      expect(globalRail).toContain("<details class=\"packet-process-files\"");

      rt.applyInitialTargetResolution({
        route: { root: "notes", relPath: "2026-12-23/alpha" },
        file: null,
        decision: null,
        scopeLocked: true,
      });
      expect(rt.canShowBackToAll()).toBe(false);
      expect(rt.renderCurrentPacketRailHtml()).not.toContain("back-to-all-link");
      expect(rt.renderCurrentPacketRailHtml()).not.toContain('href="/"');

      rt.state.scope = {
        mode: "target",
        bundleId: "evidence:ev-beta",
        file: "ev-beta/steering/SM-001.md",
      };
      rt.applyInitialTargetResolution({
        route: { root: "evidence", relPath: "ev-beta" },
        file: null,
        decision: "steering:SM-001",
        scopeLocked: false,
      });
      expect(rt.canShowBackToAll()).toBe(false);
      const lockedRail = rt.renderCurrentPacketRailHtml();
      expect(lockedRail).not.toContain("back-to-all-link");
      expect(lockedRail).not.toContain('href="/"');
      expect(lockedRail).toContain("方向备忘录 SM-001");
      expect(rt.state.activeFileRel).toBe("ev-beta/steering/SM-001.md");
      expect(rt.state.focusedDecisionId).toBe("evidence:ev-beta::steering:SM-001");
    } finally {
      resetFocused(rt);
    }
  });

  test("renders 404 target-not-found refusal with back-to-all only when unlocked in global mode", () => {
    const rt = getFocusedRuntime();
    resetFocused(rt);
    try {
      rt.state.packets = samplePackets();
      rt.state.scope = { mode: "all" };
      rt.applyInitialTargetResolution({
        route: { root: "notes", relPath: "2026-12-23/missing" },
        file: null,
        decision: null,
        scopeLocked: false,
      });
      expect(rt.state.refusal?.status).toBe(404);
      expect(rt.renderRefusalHtml(rt.state.refusal!)).toContain('href="/"');

      rt.applyInitialTargetResolution({
        route: { root: "notes", relPath: "2026-12-23/missing" },
        file: null,
        decision: null,
        scopeLocked: true,
      });
      expect(rt.state.refusal?.status).toBe(404);
      expect(rt.renderRefusalHtml(rt.state.refusal!)).not.toContain('href="/"');
      expect(rt.renderRefusalHtml(rt.state.refusal!)).not.toContain("data-refusal-reset");
    } finally {
      resetFocused(rt);
    }
  });

  test("syncFocusedLocation replaces history with file subpath, preserves scope=locked in global mode, and Copy link never includes token", () => {
    const rt = getFocusedRuntime();
    resetFocused(rt);
    const originalWindow = (globalThis as { window?: unknown }).window;
    const calls: string[] = [];
    (globalThis as { window?: unknown }).window = {
      location: { origin: "http://127.0.0.1:4173", pathname: "/p/notes/2026-12-23/alpha", search: "?token=secret&scope=locked" },
      history: {
        replaceState: (_data: unknown, _unused: string, url: string) => {
          calls.push(url);
        },
      },
    };
    try {
      const pkt = samplePackets()[0]!;
      rt.state.packets = [pkt];
      rt.state.scope = { mode: "all" };
      rt.state.route = { root: "notes", relPath: pkt.relPath };
      rt.state.scopeLocked = true;

      rt.syncFocusedLocation(pkt, "2026-12-23/alpha/prototypes/p2.html");
      expect(calls[0]).toBe("/p/notes/2026-12-23/alpha?file=prototypes%2Fp2.html&scope=locked");
      expect(calls[0]).not.toContain("token");

      rt.state.scope = { mode: "target", bundleId: pkt.bundleId };
      rt.syncFocusedLocation(pkt, "2026-12-23/alpha/goal-contract.md");
      expect(calls[1]).toBe("/p/notes/2026-12-23/alpha?file=goal-contract.md");
      expect(calls[1]).not.toContain("token");

      const copiedUrl = rt.buildDeeplinkUrl(pkt, "2026-12-23/alpha/prototypes/p2.html");
      expect(copiedUrl).toBe("http://127.0.0.1:4173/p/notes/2026-12-23/alpha?file=prototypes%2Fp2.html");
      expect(copiedUrl).not.toContain("token");
      expect(copiedUrl).not.toContain("scope=locked");

      rt.state.mainView = "full";
      const actionsHtml = rt.renderMainHeaderActions(pkt, pkt.files[1]);
      expect(actionsHtml).toContain('id="copy-deeplink-btn"');
      expect(actionsHtml).toContain('data-deeplink-url="http://127.0.0.1:4173/p/notes/2026-12-23/alpha?file=prototypes%2Fp2.html"');
      expect(actionsHtml).not.toContain("secret");
    } finally {
      if (originalWindow === undefined) delete (globalThis as { window?: unknown }).window;
      else (globalThis as { window?: unknown }).window = originalWindow;
      resetFocused(rt);
    }
  });

  test("buildDeeplinkUrl preserves scope=locked only in global mode and omits token", () => {
    const rt = getFocusedRuntime();
    resetFocused(rt);
    const originalWindow = (globalThis as { window?: unknown }).window;
    (globalThis as { window?: unknown }).window = {
      location: { origin: "http://127.0.0.1:4173", pathname: "/p/notes/2026-12-23/alpha", search: "?token=secret&scope=locked" },
    };
    try {
      const pkt = samplePackets()[0]!;
      rt.state.packets = [pkt];
      rt.state.route = { root: "notes", relPath: pkt.relPath };
      rt.state.scopeLocked = true;

      rt.state.scope = { mode: "all" };
      const globalLockedUrl = rt.buildDeeplinkUrl(pkt, "2026-12-23/alpha/prototypes/p2.html");
      expect(globalLockedUrl).toBe("http://127.0.0.1:4173/p/notes/2026-12-23/alpha?file=prototypes%2Fp2.html&scope=locked");
      expect(globalLockedUrl).not.toContain("token");

      rt.state.scope = { mode: "target", bundleId: pkt.bundleId };
      const targetUrl = rt.buildDeeplinkUrl(pkt, "2026-12-23/alpha/prototypes/p2.html");
      expect(targetUrl).toBe("http://127.0.0.1:4173/p/notes/2026-12-23/alpha?file=prototypes%2Fp2.html");
      expect(targetUrl).not.toContain("scope=locked");
      expect(targetUrl).not.toContain("token");
    } finally {
      if (originalWindow === undefined) delete (globalThis as { window?: unknown }).window;
      else (globalThis as { window?: unknown }).window = originalWindow;
      resetFocused(rt);
    }
  });

  test("buildDeeplinkUrl returns a root-relative path under opaque null or file origins", () => {
    const rt = getFocusedRuntime();
    resetFocused(rt);
    const originalWindow = (globalThis as { window?: unknown }).window;
    const pkt = samplePackets()[0]!;
    rt.state.packets = [pkt];
    rt.state.scope = { mode: "all" };
    rt.state.route = { root: "notes", relPath: pkt.relPath };
    rt.state.scopeLocked = false;
    try {
      (globalThis as { window?: unknown }).window = {
        location: { origin: "null", protocol: "file:", pathname: "/p/notes/2026-12-23/alpha", search: "" },
      };
      expect(rt.buildDeeplinkUrl(pkt, "2026-12-23/alpha/prototypes/p2.html")).toBe(
        "/p/notes/2026-12-23/alpha?file=prototypes%2Fp2.html",
      );

      (globalThis as { window?: unknown }).window = {
        location: { origin: "file://", protocol: "file:", pathname: "/p/notes/2026-12-23/alpha", search: "" },
      };
      expect(rt.buildDeeplinkUrl(pkt, "2026-12-23/alpha/prototypes/p2.html")).toBe(
        "/p/notes/2026-12-23/alpha?file=prototypes%2Fp2.html",
      );
    } finally {
      if (originalWindow === undefined) delete (globalThis as { window?: unknown }).window;
      else (globalThis as { window?: unknown }).window = originalWindow;
      resetFocused(rt);
    }
  });

  test("syncFocusedLocation preserves non-file/non-token query params such as decision while stripping token", () => {
    const rt = getFocusedRuntime();
    resetFocused(rt);
    const originalWindow = (globalThis as { window?: unknown }).window;
    const calls: string[] = [];
    (globalThis as { window?: unknown }).window = {
      location: {
        origin: "http://127.0.0.1:4173",
        pathname: "/p/notes/2026-12-23/alpha",
        search: "?file=goal-contract.md&decision=timeout-ux&token=secret&scope=locked",
      },
      history: {
        replaceState: (_data: unknown, _unused: string, url: string) => {
          calls.push(url);
        },
      },
    };
    try {
      const pkt = samplePackets()[0]!;
      rt.state.packets = [pkt];
      rt.state.scope = { mode: "all" };
      rt.state.route = { root: "notes", relPath: pkt.relPath };
      rt.state.scopeLocked = true;

      rt.syncFocusedLocation(pkt, "2026-12-23/alpha/prototypes/p2.html");
      expect(calls[0]).toBe(
        "/p/notes/2026-12-23/alpha?file=prototypes%2Fp2.html&scope=locked&decision=timeout-ux",
      );
      expect(calls[0]).not.toContain("token");
      expect(calls[0]).not.toContain("secret");

      rt.state.scopeLocked = false;
      rt.syncFocusedLocation(pkt, "2026-12-23/alpha/prototypes/p2.html");
      expect(calls[1]).toBe(
        "/p/notes/2026-12-23/alpha?file=prototypes%2Fp2.html&decision=timeout-ux",
      );
      expect(calls[1]).not.toContain("token");
      expect(calls[1]).not.toContain("scope=locked");
    } finally {
      if (originalWindow === undefined) delete (globalThis as { window?: unknown }).window;
      else (globalThis as { window?: unknown }).window = originalWindow;
      resetFocused(rt);
    }
  });

  test("refreshFromServer shows view.target-not-found instead of falling back when a focused packet disappears", async () => {
    const rt = getFocusedRuntime();
    resetFocused(rt);
    const originalDocument = (globalThis as { document?: unknown }).document;
    const originalFetch = globalThis.fetch;
    const makeStubEl = () => ({
      innerHTML: "",
      textContent: "",
      value: "",
      scrollTop: 0,
      hidden: false,
      style: {},
      dataset: {} as Record<string, string>,
      classList: { add: () => undefined, remove: () => undefined, toggle: () => undefined, contains: () => false },
      setAttribute: () => undefined,
      getAttribute: () => null,
      insertAdjacentElement: () => undefined,
      appendChild: () => undefined,
      querySelector: () => null,
      querySelectorAll: () => [],
      closest: () => null,
    });
    const elements = new Map<string, ReturnType<typeof makeStubEl>>();
    (globalThis as { document?: unknown }).document = {
      documentElement: { dataset: {}, classList: { toggle: () => undefined }, setAttribute: () => undefined },
      getElementById: (id: string) => {
        let el = elements.get(id);
        if (!el) {
          el = makeStubEl();
          elements.set(id, el);
        }
        return el;
      },
      createElement: () => makeStubEl(),
      querySelector: () => null,
      querySelectorAll: () => [],
    };
    const [alpha, beta] = samplePackets();
    let packetsResponse: { status: number; body: unknown } = {
      status: 200,
      body: { packets: [beta!], readOnly: false, scope: { mode: "all" } },
    };
    globalThis.fetch = (async (input: string | URL | Request) => {
      const url = String(input);
      if (url === "/api/packets") {
        return new Response(JSON.stringify(packetsResponse.body), {
          status: packetsResponse.status,
          headers: { "content-type": "application/json" },
        });
      }
      if (url === "/api/decisions") {
        return new Response(JSON.stringify({ decisions: [], allDecisions: [], records: [] }), {
          status: 200,
          headers: { "content-type": "application/json" },
        });
      }
      return new Response(JSON.stringify({ frontmatter: {}, toc: [], html: "<p>alpha</p>" }), {
        status: 200,
        headers: { "content-type": "application/json" },
      });
    }) as typeof fetch;

    try {
      rt.state.apiMode = true;
      rt.state.packets = [alpha!, beta!];
      rt.state.scope = { mode: "all" };
      rt.state.route = { root: "notes", relPath: alpha!.relPath };
      rt.state.scopeLocked = true;
      rt.state.activePacketId = alpha!.bundleId;
      rt.state.activeFileRel = alpha!.files[1]!.relPath;
      rt.state.activeRevision = "p2";
      rt.state.docs.set(`notes:${alpha!.files[0]!.relPath}`, { html: "<p>cached</p>", toc: [] });
      rt.state.sseDirty = true;

      await rt.refreshFromServer();
      expect(rt.state.activePacketId).toBe("");
      expect(rt.state.activeFileRel).toBe("");
      expect(rt.state.activeRevision).toBeNull();
      expect(rt.state.docs.size).toBe(0);
      expect(rt.state.sseDirty).toBe(false);
      expect(rt.state.refusal?.status).toBe(404);
      expect(rt.state.refusal?.code).toBe("view.target-not-found");
      expect(rt.renderRefusalHtml(rt.state.refusal!)).not.toContain('href="/"');

      packetsResponse = {
        status: 200,
        body: { packets: [alpha!, beta!], readOnly: false, scope: { mode: "all" } },
      };
      await rt.refreshFromServer();
      expect(rt.state.refusal).toBeNull();
      expect(rt.state.activePacketId).toBe(alpha!.bundleId);

      packetsResponse = {
        status: 404,
        body: {
          refusal: {
            status: 404,
            code: "view.target-not-found",
            path: "/p/notes/2026-12-23/alpha",
            reason: "target removed",
            recovery: "fallback recovery",
          },
        },
      };
      rt.state.scope = { mode: "target", bundleId: alpha!.bundleId };
      rt.state.scopeLocked = false;
      await rt.refreshFromServer();
      expect(rt.state.activePacketId).toBe("");
      expect(rt.state.refusal?.status).toBe(404);
      expect(rt.state.refusal?.code).toBe("view.target-not-found");
      expect(rt.renderRefusalHtml(rt.state.refusal!)).not.toContain('href="/"');
    } finally {
      globalThis.fetch = originalFetch;
      if (originalDocument === undefined) delete (globalThis as { document?: unknown }).document;
      else (globalThis as { document?: unknown }).document = originalDocument;
      resetFocused(rt);
    }
  });

  test("blocks cross-packet openViewLink under scope=locked or target mode and filters drawer receipts in focused mode", async () => {
    const rt = getFocusedRuntime();
    resetFocused(rt);
    try {
      rt.state.packets = samplePackets();
      rt.state.decisions = sampleDecisions();
      rt.state.receipts = [
        {
          id: "OD-001",
          recordId: "dec-alpha",
          decisionId: "notes:2026-12-23/alpha::timeout-ux",
          bundleId: "notes:2026-12-23/alpha",
          targetRevision: "r1+p2",
          action: "select",
          note: "alpha note",
          timestamp: "2026-12-23T00:00:00.000Z",
          status: "active",
        },
        {
          id: "OD-001",
          recordId: "dec-beta",
          decisionId: "evidence:ev-beta::steering:SM-001",
          bundleId: "evidence:ev-beta",
          targetRevision: "r1+p2",
          action: "fix-reverify",
          note: "beta secret note",
          timestamp: "2026-12-23T00:00:00.000Z",
          status: "active",
        },
      ];
      rt.state.scope = { mode: "all" };
      rt.applyInitialTargetResolution({
        route: { root: "notes", relPath: "2026-12-23/alpha" },
        file: "goal-contract.md",
        decision: null,
        scopeLocked: true,
      });

      await rt.openViewLink("evidence", "ev-beta/steering/SM-001.md");
      expect(rt.state.activePacketId).toBe("notes:2026-12-23/alpha");
      expect(rt.state.activeFileRel).toBe("2026-12-23/alpha/goal-contract.md");
      expect(rt.state.adhocDoc).toBeNull();

      rt.state.scopeLocked = false;
      expect(rt.scopedReceipts().map((r) => r.bundleId)).toEqual(["notes:2026-12-23/alpha"]);
      const markdown = rt.buildDecisionsMarkdown();
      expect(markdown).toContain("alpha note");
      expect(markdown).not.toContain("beta secret note");
    } finally {
      resetFocused(rt);
    }
  });

  test("copyDeeplink does not set copied state when clipboard and execCommand both fail", async () => {
    const rt = getFocusedRuntime();
    resetFocused(rt);
    const originalWindow = (globalThis as { window?: unknown }).window;
    const originalDocument = (globalThis as { document?: unknown }).document;
    const originalNavigator = (globalThis as { navigator?: unknown }).navigator;
    const classes = new Set<string>();
    const btn = {
      textContent: "Copy link",
      classList: {
        add: (name: string) => classes.add(name),
        remove: (name: string) => classes.delete(name),
      },
    };
    const toastSlot = { innerHTML: "" };
    (globalThis as { window?: unknown }).window = {
      location: { origin: "http://127.0.0.1:4173" },
    };
    (globalThis as { navigator?: unknown }).navigator = {
      clipboard: {
        writeText: async () => {
          throw new Error("denied");
        },
      },
    };
    (globalThis as { document?: unknown }).document = {
      getElementById: (id: string) => {
        if (id === "copy-deeplink-btn") return btn;
        if (id === "toast-slot") return toastSlot;
        return null;
      },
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
      const pkt = samplePackets()[0]!;
      rt.state.packets = [pkt];
      rt.state.activePacketId = pkt.bundleId;
      rt.state.activeFileRel = pkt.files[0]!.relPath;
      rt.state.copyLinkActive = true;
      classes.add("is-copied");

      await rt.copyDeeplink();
      expect(rt.state.copyLinkActive).toBe(false);
      expect(classes.has("is-copied")).toBe(false);
      expect(btn.textContent).toBe("Copy link");
      expect(toastSlot.innerHTML).toContain("Ctrl/Cmd+C");
    } finally {
      if (originalWindow === undefined) delete (globalThis as { window?: unknown }).window;
      else (globalThis as { window?: unknown }).window = originalWindow;
      if (originalDocument === undefined) delete (globalThis as { document?: unknown }).document;
      else (globalThis as { document?: unknown }).document = originalDocument;
      if (originalNavigator === undefined) delete (globalThis as { navigator?: unknown }).navigator;
      else (globalThis as { navigator?: unknown }).navigator = originalNavigator;
      resetFocused(rt);
    }
  });
});

describe("app.ts Quick Notes main view", () => {
  type TestDecision = ViewPendingDecision & { id: string };
  type TestReceipt = {
    id: string;
    recordId: string;
    decisionId: string;
    bundleId: string;
    targetRevision: string;
    action: string;
    selectedOption?: string;
    note: string;
    timestamp: string;
    status: "active" | "superseded";
  };
  type ParsedLoc = {
    route: { root: "notes" | "iterations" | "evidence"; relPath: string } | null;
    file: string | null;
    decision: string | null;
    scopeLocked: boolean;
  };
  type QuickNotesRuntime = {
    state: { locale: Locale; mainView: "quick" | "full" } & Record<string, unknown>;
    renderQuickNotesHtml: (packet: ClientPacket) => string;
    renderDecisionCard: (decision: ViewPendingDecision & { id: string }) => string;
    renderMainTabBar: () => string;
    renderMainContentHtml: (packet: ClientPacket) => string;
    renderMainHeaderActions: (packet: ClientPacket, file: ClientViewFile | undefined) => string;
    copyDeeplink: () => Promise<void>;
    applyInitialTargetResolution: (loc: ParsedLoc) => void;
    bindEvents: () => void;
    selectPacket: (bundleId: string) => void;
    selectFile: (bundleId: string, relPath: string) => Promise<void>;
    jumpNextPending: () => void;
    refreshFromServer: () => Promise<void>;
  };

  function getRuntime(): QuickNotesRuntime {
    const runtime = (globalThis as { __mstarViewTest?: QuickNotesRuntime }).__mstarViewTest;
    if (!runtime) throw new Error("app runtime not exposed for non-browser tests");
    return runtime;
  }

  function samplePacket(): ClientPacket {
    return {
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
  }

  function choiceDecision(overrides: Partial<TestDecision> = {}): TestDecision {
    return {
      id: "notes:2026-12-25/qn-demo::layout",
      bundleId: "notes:2026-12-25/qn-demo",
      decisionKey: "layout",
      targetRevision: "r1+p2",
      kind: "choice",
      title: "确认结算页吸底按钮方案？",
      prompt: "移动端 390px 吸底按钮遮挡优惠码输入框（原文不翻译）。",
      options: [{ id: "opt-a", label: "保留两段式结算（推荐）", recommended: true }],
      ...overrides,
    };
  }

  function withState(rt: QuickNotesRuntime, patch: Record<string, unknown>, run: () => void): void {
    const saved = new Map<string, unknown>();
    for (const key of Object.keys(patch)) saved.set(key, rt.state[key]);
    Object.assign(rt.state, patch);
    try {
      run();
    } finally {
      for (const [key, value] of saved) rt.state[key] = value;
    }
  }

  function baseState(packet: ClientPacket, decisions: TestDecision[] = [], receipts: TestReceipt[] = []) {
    const mdRel = packet.files[0]!.relPath;
    return {
      locale: "en" as Locale,
      mainView: "quick" as const,
      packets: [packet],
      activePacketId: packet.bundleId,
      activeFileRel: mdRel,
      decisions,
      receipts,
      apiMode: false,
      serverPending: new Set<string>(),
      docs: new Map([
        [`${packet.root}:${mdRel}`, { html: "<h1>Goal Contract 原文</h1><p>Full markdown body stays intact.</p>", links: [] }],
      ]),
      loadingDoc: false,
      loadError: null,
      editing: new Set<string>(),
      selectedOption: new Map<string, string>(),
      draftNote: new Map<string, string>(),
      focusedDecisionId: null,
      readOnly: false,
      submitting: new Set<string>(),
      pinDraftTarget: null,
      evidAttempts: new Map<string, string>(),
      evidMode: "sbs",
      evidLeftSlot: null,
      activeCheckpoint: null,
      evidScenario: null,
      splitView: false,
      scope: { mode: "all" },
      route: null,
      scopeLocked: false,
      refusal: null,
      adhocDoc: null,
    };
  }

  function decisionsSection(html: string): string {
    const start = html.indexOf('data-quick-notes-section="decisions"');
    const end = html.indexOf('data-quick-notes-section="blockers"');
    return html.slice(start, end);
  }

  function blockersSection(html: string): string {
    const start = html.indexOf('data-quick-notes-section="blockers"');
    const end = html.indexOf('data-quick-notes-section="next-actions"');
    return html.slice(start, end);
  }

  test("1. defaults to Quick Notes tab with three sections and verbatim pending decision title and revision", () => {
    const rt = getRuntime();
    const packet = samplePacket();
    const pending = choiceDecision();
    withState(rt, baseState(packet, [pending]), () => {
      rt.applyInitialTargetResolution({ route: null, file: null, decision: null, scopeLocked: false });
      expect(rt.state.mainView).toBe("quick");

      const html = rt.renderMainContentHtml(packet);
      expect(html).toContain('data-quick-notes="1"');
      expect(html).toContain('data-quick-notes-section="decisions"');
      expect(html).toContain('data-quick-notes-section="blockers"');
      expect(html).toContain('data-quick-notes-section="next-actions"');
      expect(html).toContain(dictionaries.en.quickNotesDecisions);
      expect(html).toContain(dictionaries.en.quickNotesBlockers);
      expect(html).toContain(dictionaries.en.quickNotesNextActions);
      expect(html).toContain(pending.title);
      expect(html).toContain(pending.targetRevision);
      expect(html).toContain(`data-focus-decision="${pending.id}"`);
      expect(html).not.toContain('class="decision-deck"');
      expect(html.split('id="pane-scroll"').length - 1).toBe(1);

      const tabBar = rt.renderMainTabBar();
      expect(tabBar).toContain('role="tablist"');
      expect(tabBar).toContain('role="tab" aria-selected="true" data-main-tab="quick"');
      expect(tabBar).toContain('role="tab" aria-selected="false" data-main-tab="full"');
    });
  });

  test("2. Full notes tab retains decision deck, evidence, file tabs, and Markdown body while hiding Quick Notes", () => {
    const rt = getRuntime();
    const packet: ClientPacket = {
      ...samplePacket(),
      evidence: { verdict: "on-track", baseStatus: "feature-absent", baseSha: "4e8a91c" },
    };
    const pending = choiceDecision();
    withState(rt, { ...baseState(packet, [pending]), mainView: "full" }, () => {
      const html = rt.renderMainContentHtml(packet);
      expect(html).not.toContain('data-quick-notes="1"');
      expect(html).toContain('class="decision-deck"');
      expect(html).toContain(pending.title);
      expect(html).toContain("evid-meta-bar");
      expect(html).toContain("evid-panel");
      expect(html).toContain("tabs-bar");
      expect(html).toContain(`data-select-file="${packet.bundleId}|2026-12-25/qn-demo/notes.md"`);
      expect(html).toContain("Full markdown body stays intact.");
      expect(rt.renderMainTabBar()).toContain('role="tab" aria-selected="true" data-main-tab="full"');
      expect(html.split('id="pane-scroll"').length - 1).toBe(1);
    });

    withState(rt, baseState(packet, [pending]), () => {
      rt.applyInitialTargetResolution({
        route: { root: "notes", relPath: packet.relPath },
        file: "notes.md",
        decision: null,
        scopeLocked: false,
      });
      expect(rt.state.mainView).toBe("full");
      rt.applyInitialTargetResolution({
        route: { root: "notes", relPath: packet.relPath },
        file: null,
        decision: null,
        scopeLocked: false,
      });
      expect(rt.state.mainView).toBe("quick");
    });
  });

  test("3. empty Quick Notes renders all four empty states and a button to open Full notes", () => {
    const rt = getRuntime();
    const packet = samplePacket();
    withState(rt, baseState(packet), () => {
      const html = rt.renderQuickNotesHtml(packet);
      const dict = dictionaries.en;
      expect(html).toContain(dict.quickNotesNoPending);
      expect(html).toContain(dict.quickNotesNoRecorded);
      expect(html).toContain(dict.quickNotesNoBlockers);
      expect(html).toContain(dict.quickNotesNoNextActions);
      expect(html).toContain(`data-main-tab="full"`);
      expect(html).toContain(dict.quickNotesViewFull);
    });
  });

  test("4. Blockers list open steering memos and non-on-track evidence verdicts, not on-track verdicts", () => {
    const rt = getRuntime();
    const steering = choiceDecision({
      id: "notes:2026-12-25/qn-demo::steering:SM-1",
      decisionKey: "steering:SM-1",
      kind: "steering",
      title: "Steering Memo SM-1",
      prompt: "吸底 CTA 仍遮挡 12px，需 Owner 裁决。",
      targetRevision: "p2",
    });
    const packet: ClientPacket = {
      ...samplePacket(),
      evidence: { verdict: "impl-drift", baseStatus: "captured", baseReason: "Base capture drifted on sticky CTA" },
    };
    withState(rt, baseState(packet, [steering]), () => {
      const html = rt.renderQuickNotesHtml(packet);
      const blockers = blockersSection(html);
      expect(blockers).toContain("Steering Memo SM-1");
      expect(blockers).toContain(steering.prompt);
      expect(blockers).toContain("p2");
      expect(blockers).toContain(`data-focus-decision="${steering.id}"`);
      expect(blockers).toContain(formatEvidenceEnum("verdict", "impl-drift", "en"));
      expect(blockers).toContain("Base capture drifted on sticky CTA");
      expect(decisionsSection(html)).toContain(
        `${dictionaries.en.quickNotesPending}<span class="pill pill-warning pill-mono">1</span>`,
      );
      expect(decisionsSection(html)).toContain("Steering Memo SM-1");
      expect(decisionsSection(html)).toContain(`data-focus-decision="${steering.id}"`);
      expect(html).not.toContain(dictionaries.en.quickNotesNoPending);

      packet.evidence = { ...packet.evidence, verdict: "on-track" };
      const onTrackBlockers = blockersSection(rt.renderQuickNotesHtml(packet));
      expect(onTrackBlockers).not.toContain("Base capture drifted on sticky CTA");
      expect(onTrackBlockers).not.toContain("impl-drift");
      expect(onTrackBlockers).toContain(steering.prompt);
    });
  });

  test("5. zh and en render authored text verbatim, localize engine approval chrome, and keep paired locale keys", () => {
    const rt = getRuntime();
    const packet = samplePacket();
    const authored = choiceDecision({
      title: "确认「吸底 CTA」方案？ / Verbatim title",
      prompt: "保留中英文混排原文：do not translate this line.",
    });
    const engineApproval = choiceDecision({
      id: "notes:2026-12-25/qn-demo::approve",
      decisionKey: "approve",
      kind: "approval",
      approvalFile: "goal-contract.md",
      title: "Approve goal-contract.md at r1+p2.",
      prompt: "Approve goal-contract.md at r1+p2.",
    });
    withState(rt, baseState(packet, [authored, engineApproval]), () => {
      withState(rt, { locale: "zh" }, () => {
        const zhHtml = rt.renderQuickNotesHtml(packet);
        expect(zhHtml).toContain(authored.title);
        expect(zhHtml).toContain(authored.prompt);
        expect(zhHtml).toContain("批准目标契约");
        expect(zhHtml).toContain(dictionaries.zh.quickNotesDecisions);
        expect(zhHtml).toContain(dictionaries.zh.quickNotesBlockers);
        expect(zhHtml).toContain(dictionaries.zh.quickNotesNextActions);
      });
      withState(rt, { locale: "en" }, () => {
        const enHtml = rt.renderQuickNotesHtml(packet);
        expect(enHtml).toContain(authored.title);
        expect(enHtml).toContain(authored.prompt);
        expect(enHtml).toContain("Approve goal-contract.md at r1+p2.");
        expect(enHtml).not.toContain("批准目标契约");
      });
    });

    const newKeys = [
      "quickNotesTab",
      "fullNotesTab",
      "quickNotesDecisions",
      "quickNotesPending",
      "quickNotesRecorded",
      "quickNotesBlockers",
      "quickNotesNextActions",
      "quickNotesNoPending",
      "quickNotesNoRecorded",
      "quickNotesNoBlockers",
      "quickNotesNoNextActions",
      "quickNotesViewFull",
      "quickNotesJump",
    ];
    for (const key of newKeys) {
      expect(dictionaries.zh[key]?.trim().length).toBeGreaterThan(0);
      expect(dictionaries.en[key]?.trim().length).toBeGreaterThan(0);
    }
    expect(Object.keys(dictionaries.zh).sort()).toEqual(Object.keys(dictionaries.en).sort());
  });

  test("6. zh recorded items localize engine approval/steering titles, keep authored titles verbatim, and keep orphan receipt action (F-002)", () => {
    const rt = getRuntime();
    const packet = samplePacket();
    const engineApproval = choiceDecision({
      id: "notes:2026-12-25/qn-demo::approve",
      decisionKey: "approve",
      kind: "approval",
      approvalFile: "goal-contract.md",
      title: "Approve goal-contract.md at r1+p2.",
      targetRevision: "r1+p2",
    });
    const engineSteering = choiceDecision({
      id: "notes:2026-12-25/qn-demo::steering:SM-9",
      decisionKey: "steering:SM-9",
      kind: "steering",
      title: "Steering Memo SM-9",
      targetRevision: "p2",
    });
    const authored = choiceDecision({
      id: "notes:2026-12-25/qn-demo::recorded-choice",
      decisionKey: "recorded-choice",
      title: "Authored recorded title / 作者原文",
    });
    const decisions = [engineApproval, engineSteering, authored];
    const orphanAction = "custom-orphan-decision";
    const receipts: TestReceipt[] = [
      ...decisions.map((d, i) => ({
        id: `OD-00${i + 1}`,
        recordId: `rec-${i + 1}`,
        decisionId: d.id,
        bundleId: d.bundleId,
        targetRevision: d.targetRevision,
        action: "approve",
        note: "",
        timestamp: "2026-12-25T10:00:00.000Z",
        status: "active" as const,
      })),
      {
        id: "OD-099",
        recordId: "rec-orphan",
        decisionId: "notes:2026-12-25/qn-demo::removed-decision",
        bundleId: packet.bundleId,
        targetRevision: "r1",
        action: orphanAction,
        note: "",
        timestamp: "2026-12-25T11:00:00.000Z",
        status: "active",
      },
    ];

    withState(rt, { ...baseState(packet, decisions, receipts), locale: "zh" }, () => {
      const zhHtml = rt.renderQuickNotesHtml(packet);
      expect(zhHtml).toContain(dictionaries.zh.approvalGoalContractTitle);
      expect(zhHtml).toContain(`${dictionaries.zh.steeringMemoPrefix} SM-9`);
      expect(zhHtml).not.toContain("Approve goal-contract.md at r1+p2.");
      expect(zhHtml).not.toContain(">Steering Memo SM-9<");
      expect(zhHtml).toContain(authored.title);
      expect(zhHtml).toContain(`<span class="qn-item-title">${orphanAction}</span>`);
    });
    withState(rt, { ...baseState(packet, decisions, receipts), locale: "en" }, () => {
      const enHtml = rt.renderQuickNotesHtml(packet);
      expect(enHtml).toContain("Approve goal-contract.md at r1+p2.");
      expect(enHtml).toContain("Steering Memo SM-9");
      expect(enHtml).toContain(authored.title);
    });
  });

  test("steering stale parity: Quick Notes blocker and decision card agree on banner and non-monotonic revisions", () => {
    const rt = getRuntime();
    const packet = samplePacket();
    const steering = choiceDecision({
      id: "notes:2026-12-25/qn-demo::steer-stale",
      decisionKey: "steer-stale",
      kind: "steering",
      targetRevision: "r1+p2",
      title: "Steering memo stale check",
    });
    const makeActiveReceipt = (targetRevision: string): TestReceipt => ({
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

    withState(
      rt,
      {
        ...baseState(packet, [steering], [makeActiveReceipt("r1+p1")]),
        serverPending: new Set([steering.id]),
      },
      () => {
        const blockersHtml = blockersSection(rt.renderQuickNotesHtml(packet));
        const cardHtml = rt.renderDecisionCard(steering);
        for (const html of [blockersHtml, cardHtml]) {
          expect(html).toContain('class="d-stale-banner"');
          expect(html).toContain("Target revision advanced (r1+p1 → r1+p2); please confirm again");
        }
      },
    );

    const nonMono = { ...steering, targetRevision: "r1" };
    withState(
      rt,
      {
        ...baseState(packet, [nonMono], [makeActiveReceipt("r2")]),
        apiMode: false,
        editing: new Set([nonMono.id]),
      },
      () => {
        const blockersHtml = blockersSection(rt.renderQuickNotesHtml(packet));
        const cardHtml = rt.renderDecisionCard(nonMono);
        expect(blockersHtml).not.toContain('class="d-stale-banner"');
        expect(cardHtml).not.toContain('class="d-stale-banner"');
      },
    );
  });

  function transitionBaseState(
    packets: ClientPacket[],
    activePacket: ClientPacket,
    decisions: TestDecision[],
  ): Record<string, unknown> {
    return {
      ...baseState(activePacket, decisions, []),
      packets,
      pins: [],
      theme: "light",
      device: "desktop",
      navOpen: false,
      drawerOpen: false,
      drawerTab: "decisions",
      search: "",
      root: "all",
      pendingOnly: false,
      sidebarVisibleCount: 50,
      processGroupsOpen: new Set<string>(),
      lastSpotlightId: null,
      records: [],
      sseConnected: false,
      autoRefresh: false,
      sseDirty: false,
    };
  }

  async function withDomEvents(
    rt: QuickNotesRuntime,
    run: (
      dispatch: (type: string, event: Record<string, unknown>) => void,
      mainHtml: () => string,
    ) => Promise<void>,
  ): Promise<void> {
    const originalDocument = (globalThis as { document?: unknown }).document;
    const originalWindow = (globalThis as { window?: unknown }).window;
    const originalRaf = globalThis.requestAnimationFrame;
    const listeners = new Map<string, Array<(event: Record<string, unknown>) => void>>();
    const addListener = (type: string, fn: (event: Record<string, unknown>) => void) => {
      const list = listeners.get(type) ?? [];
      list.push(fn);
      listeners.set(type, list);
    };
    const makeStubEl = () => ({
      id: "",
      innerHTML: "",
      textContent: "",
      value: "",
      className: "",
      type: "",
      placeholder: "",
      disabled: false,
      scrollTop: 0,
      hidden: false,
      style: {} as Record<string, string>,
      dataset: {} as Record<string, string>,
      classList: { add: () => undefined, remove: () => undefined, toggle: () => undefined, contains: () => false },
      setAttribute: () => undefined,
      getAttribute: () => null,
      addEventListener: () => undefined,
      insertAdjacentElement: () => undefined,
      appendChild: () => undefined,
      scrollIntoView: () => undefined,
      focus: () => undefined,
      querySelector: () => null,
      querySelectorAll: () => [],
      closest: () => null,
    });
    type StubEl = { id: string; innerHTML: string } & Record<string, unknown>;
    const elements = new Map<string, StubEl>();
    const documentStub = {
      title: "",
      documentElement: { dataset: {} as Record<string, string>, lang: "", classList: { toggle: () => undefined }, setAttribute: () => undefined },
      getElementById: (id: string) => {
        let el = elements.get(id);
        if (!el) {
          el = makeStubEl();
          el.id = id;
          elements.set(id, el);
        }
        return el;
      },
      createElement: () => makeStubEl(),
      querySelector: () => null,
      querySelectorAll: () => [],
      addEventListener: addListener,
    };
    (globalThis as { document?: unknown }).document = documentStub;
    (globalThis as { window?: unknown }).window = { addEventListener: () => undefined };
    globalThis.requestAnimationFrame = ((cb: (time: number) => void) => {
      cb(0);
      return 0;
    }) as typeof requestAnimationFrame;
    try {
      rt.bindEvents();
      const dispatch = (type: string, event: Record<string, unknown>) => {
        for (const fn of listeners.get(type) ?? []) fn(event);
      };
      const mainHtml = () => documentStub.getElementById("main-content").innerHTML;
      await run(dispatch, mainHtml);
      const { promise, resolve } = Promise.withResolvers<void>();
      setImmediate(resolve);
      await promise;
    } finally {
      if (originalDocument === undefined) delete (globalThis as { document?: unknown }).document;
      else (globalThis as { document?: unknown }).document = originalDocument;
      if (originalWindow === undefined) delete (globalThis as { window?: unknown }).window;
      else (globalThis as { window?: unknown }).window = originalWindow;
      globalThis.requestAnimationFrame = originalRaf;
    }
  }

  function fakeButton(options: { id?: string; dataset?: Record<string, string> }): unknown {
    const dataset = options.dataset ?? {};
    const id = options.id ?? "";
    const el = {
      id,
      dataset,
      tagName: "BUTTON",
      getAttribute: () => null,
      closest(selector: string): unknown {
        if (selector.startsWith("#")) return selector.slice(1) === id ? el : null;
        const match = /^\[data-([a-z-]+)\]$/.exec(selector);
        if (!match) return null;
        const key = match[1]!.replace(/-([a-z])/g, (_m, ch: string) => ch.toUpperCase());
        return dataset[key] !== undefined ? el : null;
      },
    };
    return el;
  }

  test("7. Next pending click and n shortcut from Quick Notes land in Full notes with the focused decision card (F-001, F-003)", async () => {
    const rt = getRuntime();
    const packet = samplePacket();
    const first = choiceDecision({ title: "First pending choice" });
    const second = choiceDecision({
      id: "notes:2026-12-25/qn-demo::cta",
      decisionKey: "cta",
      title: "Second pending choice",
    });
    const decisions = [first, second];

    await withStateAsync(rt, transitionBaseState([packet], packet, decisions), async () => {
      await withDomEvents(rt, async (dispatch, mainHtml) => {
        const click = (target: unknown) => dispatch("click", { target, preventDefault: () => undefined });

        click(fakeButton({ id: "next-pending-btn" }));
        expect(rt.state.mainView).toBe("full");
        expect(rt.state.focusedDecisionId).toBe(first.id);
        expect(mainHtml()).toContain(`id="dcard-${first.id}"`);
        expect(mainHtml()).toContain("is-focused");
        expect(mainHtml()).not.toContain('data-quick-notes="1"');

        rt.state.mainView = "quick";
        rt.state.focusedDecisionId = null;
        rt.state.lastSpotlightId = first.id;
        dispatch("keydown", {
          key: "n",
          target: { tagName: "BODY" },
          metaKey: false,
          ctrlKey: false,
          altKey: false,
          preventDefault: () => undefined,
        });
        expect(rt.state.mainView).toBe("full");
        expect(rt.state.focusedDecisionId).toBe(second.id);
        expect(mainHtml()).toContain(`id="dcard-${second.id}"`);
        expect(rt.renderMainTabBar()).toContain('role="tab" aria-selected="true" data-main-tab="full"');

        rt.state.mainView = "quick";
        rt.state.focusedDecisionId = null;
        click(fakeButton({ dataset: { focusDecision: second.id } }));
        expect(rt.state.mainView).toBe("full");
        expect(rt.state.focusedDecisionId).toBe(second.id);
        expect(mainHtml()).toContain(`id="dcard-${second.id}"`);
      });
    });
  });

  async function withStateAsync(
    rt: QuickNotesRuntime,
    patch: Record<string, unknown>,
    run: () => Promise<void>,
  ): Promise<void> {
    const saved = new Map<string, unknown>();
    for (const key of Object.keys(patch)) saved.set(key, rt.state[key]);
    Object.assign(rt.state, patch);
    try {
      await run();
    } finally {
      for (const [key, value] of saved) rt.state[key] = value;
    }
  }

  test("8. mainView transitions via click dispatch: tab switch, file select, packet switch reset, and refresh preservation (F-003)", async () => {
    const rt = getRuntime();
    const packetA = samplePacket();
    const packetB: ClientPacket = {
      ...samplePacket(),
      bundleId: "notes:2026-12-25/qn-other",
      relPath: "2026-12-25/qn-other",
      title: "Other Packet",
      files: [{ relPath: "2026-12-25/qn-other/goal-contract.md", kind: "markdown" }],
    };
    const pending = choiceDecision();

    await withStateAsync(rt, transitionBaseState([packetA, packetB], packetA, [pending]), async () => {
      await withDomEvents(rt, async (dispatch) => {
        const click = (target: unknown) => dispatch("click", { target, preventDefault: () => undefined });
        expect(rt.state.mainView).toBe("quick");

        click(fakeButton({ dataset: { mainTab: "full" } }));
        expect(rt.state.mainView).toBe("full");
        click(fakeButton({ dataset: { mainTab: "quick" } }));
        expect(rt.state.mainView).toBe("quick");

        const secondFile = packetA.files[1]!;
        click(fakeButton({ dataset: { selectFile: `${packetA.bundleId}|${secondFile.relPath}` } }));
        expect(rt.state.mainView).toBe("full");
        expect(rt.state.activeFileRel).toBe(secondFile.relPath);

        rt.state.mainView = "full";
        click(fakeButton({ dataset: { selectPkt: packetB.bundleId } }));
        expect(rt.state.mainView).toBe("quick");
        expect(rt.state.activePacketId).toBe(packetB.bundleId);

        await rt.refreshFromServer();
        expect(rt.state.mainView).toBe("quick");

        click(fakeButton({ dataset: { mainTab: "full" } }));
        expect(rt.state.mainView).toBe("full");
        await rt.refreshFromServer();
        expect(rt.state.mainView).toBe("full");
      });
    });
  });

  test("9. clicking data-pin-open from Quick Notes switches to Full notes and renders the pin composer", async () => {
    const rt = getRuntime();
    const packet = samplePacket();
    const relPath = packet.files[0]!.relPath;

    await withStateAsync(rt, transitionBaseState([packet], packet, [choiceDecision()]), async () => {
      await withDomEvents(rt, async (dispatch, mainHtml) => {
        expect(rt.state.mainView).toBe("quick");

        dispatch("click", {
          target: fakeButton({ dataset: { pinOpen: relPath } }),
          preventDefault: () => undefined,
        });

        expect(rt.state.mainView).toBe("full");
        expect(rt.state.pinDraftTarget).toBe(relPath);
        expect(mainHtml()).toContain('class="pin-composer"');
        expect(mainHtml()).toContain('id="pin-text-input"');
        expect(mainHtml()).not.toContain('data-quick-notes="1"');
      });
    });
  });

  test("10. header and copied deeplink omit file on Quick Notes and include it on Full notes", async () => {
    const rt = getRuntime();
    const packet = samplePacket();
    const file = packet.files[0]!;
    const originalWindow = (globalThis as { window?: unknown }).window;
    const originalDocument = (globalThis as { document?: unknown }).document;
    const originalNavigator = (globalThis as { navigator?: unknown }).navigator;
    const originalSetTimeout = globalThis.setTimeout;
    const copiedUrls: string[] = [];
    const stubEl = () => ({
      innerHTML: "",
      textContent: "",
      classList: { add: () => undefined, remove: () => undefined },
    });
    (globalThis as { window?: unknown }).window = {
      location: {
        origin: "http://127.0.0.1:4173",
        protocol: "http:",
        pathname: "/p/notes/2026-12-25/qn-demo",
        search: "",
        hash: "",
      },
    };
    (globalThis as { navigator?: unknown }).navigator = {
      clipboard: {
        writeText: async (url: string) => {
          copiedUrls.push(url);
        },
      },
    };
    (globalThis as { document?: unknown }).document = {
      getElementById: () => stubEl(),
    };
    globalThis.setTimeout = (() => 0) as unknown as typeof setTimeout;

    try {
      await withStateAsync(rt, transitionBaseState([packet], packet, []), async () => {
        const quickHeader = rt.renderMainHeaderActions(packet, file);
        expect(quickHeader).toContain('data-deeplink-url="http://127.0.0.1:4173/p/notes/2026-12-25/qn-demo"');
        expect(quickHeader).not.toContain("?file=");
        await rt.copyDeeplink();
        expect(copiedUrls).toEqual(["http://127.0.0.1:4173/p/notes/2026-12-25/qn-demo"]);

        rt.state.mainView = "full";
        const fullHeader = rt.renderMainHeaderActions(packet, file);
        expect(fullHeader).toContain('data-deeplink-url="http://127.0.0.1:4173/p/notes/2026-12-25/qn-demo?file=goal-contract.md"');
        await rt.copyDeeplink();
        expect(copiedUrls[1]).toBe("http://127.0.0.1:4173/p/notes/2026-12-25/qn-demo?file=goal-contract.md");
      });
    } finally {
      if (originalWindow === undefined) delete (globalThis as { window?: unknown }).window;
      else (globalThis as { window?: unknown }).window = originalWindow;
      if (originalDocument === undefined) delete (globalThis as { document?: unknown }).document;
      else (globalThis as { document?: unknown }).document = originalDocument;
      if (originalNavigator === undefined) delete (globalThis as { navigator?: unknown }).navigator;
      else (globalThis as { navigator?: unknown }).navigator = originalNavigator;
      globalThis.setTimeout = originalSetTimeout;
    }
  });
});
