import { afterEach, describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import path from "node:path";
import { bootPackets, loadBundleManifest, loadDecisions, loadIssueDetail, loadIssues, loadMilestones } from "./api";
import { assertOffline } from "./build";
import { createCollabLoader } from "./collab-loader";
import { dictionaries } from "./locale";
import { renderNavigationSeg } from "./navigation";
import {
  getProtoSlotMountCount,
  renderProtoStage,
  resetProtoSlots,
  shouldReuseIframeSlot,
  syncProtoSlotsForPacket,
} from "./stage-proto";
import {
  createDefaultIssueFilters,
  isBundlePaneVisible,
  matchPacketFile,
  parseDeeplinkLocation,
  parsePacketsResponse,
  planCollabTabSwitch,
  resolveCollabTabAllowed,
  resolveDeeplinkPacket,
  resolveNavTabClickTarget,
  resolveNavigationTabs,
  resolvePaneVisibility,
  shouldLazyLoadCollab,
  type ViewCapabilities,
} from "./state";
import type { AppState, PacketItem, WorkbenchAppState } from "./types";

const webViewDir = import.meta.dir;
const ALL_CAPS: ViewCapabilities = { collaboration: true, issues: true, milestones: true };
const NO_CAPS: ViewCapabilities = { collaboration: false, issues: false, milestones: false };

const globalScope = globalThis as unknown as { window?: unknown; document?: unknown };
const originalFetch = globalThis.fetch;
const originalDocument = globalScope.document;
const originalWindow = globalScope.window;

afterEach(() => {
  globalThis.fetch = originalFetch;
  if (originalDocument === undefined) delete globalScope.document;
  else globalScope.document = originalDocument;
  if (originalWindow === undefined) delete globalScope.window;
  else globalScope.window = originalWindow;
});

describe("OD-004 navigation gating and lazy-load policy", () => {
  test("all mode with collaboration capabilities exposes all three tabs", () => {
    const input = { scopeMode: "all", locked: false, pathname: "/", capabilities: ALL_CAPS };
    expect(resolveNavigationTabs(input)).toEqual(["review", "issues", "milestones"]);
    expect(resolveCollabTabAllowed({ ...input, tab: "issues" })).toBe(true);
    expect(resolveCollabTabAllowed({ ...input, tab: "milestones" })).toBe(true);
    expect(resolveCollabTabAllowed({ ...input, tab: "review" })).toBe(true);
  });

  test("target, bundle, /p/ deeplink, locked, and capability-off combinations return only review", () => {
    const lockedInputs = [
      { scopeMode: "target", locked: false, pathname: "/", capabilities: ALL_CAPS },
      { scopeMode: "bundle", locked: false, pathname: "/", capabilities: NO_CAPS },
      { scopeMode: "bundle", locked: false, pathname: "/", capabilities: ALL_CAPS },
      { scopeMode: "all", locked: false, pathname: "/p/notes/2026-12-27/demo/goal-contract.md", capabilities: ALL_CAPS },
      { scopeMode: "all", locked: true, pathname: "/", capabilities: ALL_CAPS },
      { scopeMode: "all", locked: false, pathname: "/", capabilities: NO_CAPS },
      { scopeMode: "all", locked: false, pathname: "/", capabilities: { collaboration: true, issues: false, milestones: false } },
      { scopeMode: "all", locked: false, pathname: "/", capabilities: { collaboration: true, issues: false, milestones: true } },
      { scopeMode: "all", locked: false, pathname: "/", capabilities: { collaboration: true, issues: true, milestones: false } },
    ];

    for (const input of lockedInputs) {
      expect(resolveNavigationTabs(input)).toEqual(["review"]);
      for (const tab of ["issues", "milestones"]) {
        const allowed = resolveCollabTabAllowed({ ...input, tab });
        if (input.capabilities.issues === false && tab === "issues") expect(allowed).toBe(false);
        if (input.scopeMode !== "all" || input.locked || input.pathname.startsWith("/p/")) {
          expect(allowed).toBe(false);
          const plan = planCollabTabSwitch({ ...input, tab });
          expect(plan).toEqual({ tab: "review", fetchIssues: false, fetchMilestones: false });
        }
      }
      expect(resolveCollabTabAllowed({ ...input, tab: "review" })).toBe(true);
    }
  });

  test("exported collab gates fail closed when capabilities are empty or partial", () => {
    for (const capabilities of [
      {},
      { collaboration: true },
      { collaboration: true, issues: true },
      { issues: true, milestones: true },
      { collaboration: false, issues: true, milestones: true },
    ]) {
      expect(resolveNavigationTabs({ scopeMode: "all", locked: false, pathname: "/", capabilities })).toEqual(["review"]);
    }
    for (const capabilities of [{}, { collaboration: true }, { issues: true, milestones: true }]) {
      expect(resolveCollabTabAllowed({ scopeMode: "all", pathname: "/", tab: "issues", capabilities })).toBe(false);
      expect(resolveCollabTabAllowed({ scopeMode: "all", pathname: "/", tab: "milestones", capabilities })).toBe(false);
    }
    expect(
      resolveCollabTabAllowed({
        scopeMode: "all",
        pathname: "/",
        tab: "issues",
        capabilities: { collaboration: true, issues: true },
      }),
    ).toBe(true);
  });

  test("per-tab capabilities gate issues and milestones independently", () => {
    const onlyIssues = { collaboration: true, issues: true, milestones: false };
    expect(resolveCollabTabAllowed({ scopeMode: "all", pathname: "/", tab: "issues", capabilities: onlyIssues })).toBe(true);
    expect(resolveCollabTabAllowed({ scopeMode: "all", pathname: "/", tab: "milestones", capabilities: onlyIssues })).toBe(false);
    expect(resolveCollabTabAllowed({ scopeMode: "all", pathname: "/", tab: "bogus", capabilities: ALL_CAPS })).toBe(false);
  });

  test("shouldLazyLoadCollab fires only on first allowed activation", () => {
    expect(shouldLazyLoadCollab("review", {})).toBe(false);
    expect(shouldLazyLoadCollab("issues", { allowed: false, issuesLoaded: false })).toBe(false);
    expect(shouldLazyLoadCollab("issues", { issuesLoaded: false, issuesLoading: true })).toBe(false);
    expect(shouldLazyLoadCollab("issues", { issuesLoaded: false, issuesLoading: false })).toBe(true);
    expect(shouldLazyLoadCollab("issues", { issuesLoaded: true })).toBe(false);
    expect(shouldLazyLoadCollab("milestones", { milestonesLoaded: false })).toBe(true);
    expect(shouldLazyLoadCollab("milestones", { milestonesLoaded: true })).toBe(false);
  });

  test("production tab-switch orchestration issues zero HTTP requests under OD-004 and lazy-loads once when allowed", async () => {
    const calls: Array<{ url: string; method: string }> = [];
    globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      calls.push({ url, method: init?.method ?? "GET" });
      const body = url.startsWith("/api/milestones")
        ? { available: true, milestones: [], issues: [], unassignedIssues: 0 }
        : { available: true, items: [], total: 0, storeRevision: 1 };
      return new Response(JSON.stringify(body), {
        status: 200,
        headers: { "Content-Type": "application/json" },
      });
    }) as typeof fetch;

    const makeState = () =>
      ({
        apiMode: true,
        navTab: "review",
        issueFilters: createDefaultIssueFilters(),
        collabIssues: [],
        providerIssues: [],
        issuesLoaded: false,
        issuesLoading: false,
        issuesLoadedKey: null,
        collabMilestones: [],
        milestoneIssues: [],
        unassignedIssues: 0,
        milestonesLoaded: false,
        milestonesLoading: false,
        issuesTotal: 0,
      }) as unknown as WorkbenchAppState;

    const od004Scopes = [
      { scopeMode: "target", locked: false, pathname: "/", capabilities: { collaboration: true, issues: false, milestones: false } },
      { scopeMode: "target", locked: false, pathname: "/", capabilities: ALL_CAPS },
      { scopeMode: "bundle", locked: false, pathname: "/", capabilities: NO_CAPS },
      { scopeMode: "bundle", locked: false, pathname: "/", capabilities: ALL_CAPS },
      { scopeMode: "all", locked: true, pathname: "/", capabilities: ALL_CAPS },
      { scopeMode: "all", locked: false, pathname: "/p/notes/a/b.md", capabilities: ALL_CAPS },
      { scopeMode: "all", locked: false, pathname: "/", capabilities: { ...ALL_CAPS, collaboration: false } },
      { scopeMode: "all", locked: false, pathname: "/", capabilities: {} },
    ];
    for (const input of od004Scopes) {
      const state = makeState();
      const loader = createCollabLoader({ state, getGateInput: () => input });
      for (const requested of ["issues", "milestones", "issues", "review", "issues"]) {
        const next = await loader.switchTab(requested);
        expect(next).toBe("review");
        expect(state.navTab).toBe("review");
      }
    }
    expect(calls).toHaveLength(0);

    const open = { scopeMode: "all", locked: false, pathname: "/", capabilities: ALL_CAPS };
    const openState = makeState();
    const openLoader = createCollabLoader({ state: openState, getGateInput: () => open });
    for (const tab of ["issues", "issues", "review", "issues"]) {
      await openLoader.switchTab(tab);
    }
    expect(calls).toEqual([{ url: "/api/issues?disposition=open&limit=200&offset=0", method: "GET" }]);
    expect(openState.issuesLoaded).toBe(true);
    expect(openState.collabIssues).toEqual([]);

    for (const tab of ["milestones", "milestones", "review", "milestones", "issues"]) {
      await openLoader.switchTab(tab);
    }
    expect(calls).toEqual([
      { url: "/api/issues?disposition=open&limit=200&offset=0", method: "GET" },
      { url: "/api/milestones", method: "GET" },
    ]);
  });
});

describe("parsePacketsResponse scope and capabilities metadata", () => {
  test("parses optional bundleName for bundle scope", () => {
    const named = parsePacketsResponse(200, true, {
      packets: [],
      readOnly: true,
      scope: { mode: "bundle", bundleName: "release-candidate.tar.gz" },
      capabilities: NO_CAPS,
    });
    expect(named.kind).toBe("api");
    if (named.kind !== "api") throw new Error("expected api outcome");
    expect(named.scope).toEqual({ mode: "bundle", bundleName: "release-candidate.tar.gz" });

    const unnamed = parsePacketsResponse(200, true, {
      packets: [],
      scope: { mode: "bundle", bundleName: "" },
      capabilities: NO_CAPS,
    });
    expect(unnamed.kind).toBe("api");
    if (unnamed.kind !== "api") throw new Error("expected api outcome");
    expect(unnamed.scope).toEqual({ mode: "bundle" });
  });

  test("bootPackets requests scope=locked on /p/, ?scope=locked, and data-ms-locked pages only, with zero collab UI requests", async () => {
    const urls: string[] = [];
    globalThis.fetch = (async (input: RequestInfo | URL) => {
      const url = String(input);
      urls.push(url);
      const body = url.startsWith("/api/packets")
        ? { packets: [], readOnly: true, scope: { mode: "all" }, capabilities: { collaboration: true, issues: false, milestones: false } }
        : { available: false };
      return new Response(JSON.stringify(body), { status: 200 });
    }) as typeof fetch;

    const lockedLocations = [
      { pathname: "/p/notes/2026-12-27/demo/goal-contract.md", search: "" },
      { pathname: "/", search: "?scope=locked" },
      { pathname: "/embed", search: "?scope=locked&embed=panel" },
    ];
    for (const location of lockedLocations) {
      globalScope.window = { location };
      delete globalScope.document;
      urls.length = 0;
      const outcome = await bootPackets();
      expect(outcome.kind).toBe("api");
      expect(urls).toEqual(["/api/packets?scope=locked"]);
      expect(urls.some((u) => u.startsWith("/api/issues") || u.startsWith("/api/milestones"))).toBe(false);

      const state = {
        apiMode: true,
        navTab: "review",
        issueFilters: createDefaultIssueFilters(),
        issuesLoaded: false,
        issuesLoading: false,
        issuesLoadedKey: null,
      } as unknown as WorkbenchAppState;
      const gate = { scopeMode: "all", pathname: location.pathname, locked: true, capabilities: ALL_CAPS };
      const loader = createCollabLoader({ state, getGateInput: () => gate });
      await loader.switchTab("issues");
      await loader.switchTab("milestones");
      expect(urls).toEqual(["/api/packets?scope=locked"]);
    }

    delete globalScope.window;
    globalScope.document = {
      documentElement: { dataset: { msLocked: "1" } },
    };
    urls.length = 0;
    await bootPackets();
    expect(urls).toEqual(["/api/packets?scope=locked"]);

    delete globalScope.document;
    globalScope.window = { location: { pathname: "/", search: "" } };
    urls.length = 0;
    await bootPackets();
    expect(urls).toEqual(["/api/packets"]);

    globalScope.window = { location: { pathname: "/p/notes/a.md", search: "" } };
    urls.length = 0;
    await loadIssues({ disposition: "open" });
    await loadIssueDetail("ISS-1");
    await loadMilestones();
    await loadBundleManifest();
    expect(urls).toEqual([
      "/api/issues?disposition=open&scope=locked",
      "/api/issues/ISS-1?scope=locked",
      "/api/milestones?scope=locked",
      "/api/bundle?scope=locked",
    ]);
  });

  test("refresh option appends refresh=1 preserving scope lock while default URLs stay unchanged", async () => {
    const urls: string[] = [];
    globalThis.fetch = (async (input: RequestInfo | URL) => {
      const url = String(input);
      urls.push(url);
      const body = url.startsWith("/api/packets")
        ? { packets: [], readOnly: false, scope: { mode: "all" }, capabilities: NO_CAPS }
        : { decisions: [], allDecisions: [], records: [], readOnly: false };
      return new Response(JSON.stringify(body), { status: 200 });
    }) as typeof fetch;

    globalScope.window = { location: { pathname: "/", search: "" } };
    delete globalScope.document;
    await bootPackets();
    await loadDecisions();
    expect(urls).toEqual(["/api/packets", "/api/decisions"]);

    urls.length = 0;
    await bootPackets({ refresh: true });
    await loadDecisions({ refresh: true });
    expect(urls).toEqual(["/api/packets?refresh=1", "/api/decisions?refresh=1"]);

    urls.length = 0;
    globalScope.window = { location: { pathname: "/p/notes/demo/prototypes/p2.html", search: "" } };
    await bootPackets({ refresh: true });
    await loadDecisions({ refresh: true });
    expect(urls).toEqual(["/api/packets?scope=locked&refresh=1", "/api/decisions?scope=locked&refresh=1"]);
  });

  test("parses bundle scope mode and explicit capabilities", () => {
    const result = parsePacketsResponse(200, true, {
      packets: [],
      readOnly: true,
      scope: { mode: "bundle" },
      capabilities: { collaboration: false, issues: false, milestones: false },
    });
    expect(result.kind).toBe("api");
    if (result.kind !== "api") throw new Error("expected api outcome");
    expect(result.scope).toEqual({ mode: "bundle" });
    expect(result.capabilities).toEqual(NO_CAPS);
    expect(resolveNavigationTabs({ scopeMode: result.scope.mode, locked: false, capabilities: result.capabilities })).toEqual(["review"]);
  });

  test("reads capabilities and target scope fields, failing closed for collab when metadata absent", () => {
    const target = parsePacketsResponse(200, true, {
      packets: [],
      readOnly: false,
      scope: { mode: "target", bundleId: "notes:a", file: "a/prototypes/p1.html" },
      capabilities: { collaboration: true, issues: true, milestones: true },
    });
    expect(target.kind).toBe("api");
    if (target.kind !== "api") throw new Error("expected api outcome");
    expect(target.scope).toEqual({ mode: "target", bundleId: "notes:a", file: "a/prototypes/p1.html" });
    expect(target.capabilities).toEqual(ALL_CAPS);

    const legacy = parsePacketsResponse(200, true, { packets: [], readOnly: false });
    expect(legacy.kind).toBe("api");
    if (legacy.kind !== "api") throw new Error("expected api outcome");
    expect(legacy.capabilities.collaboration).toBe(false);
    expect(resolveCollabTabAllowed({ scopeMode: "all", pathname: "/", capabilities: legacy.capabilities, tab: "issues" })).toBe(false);
  });
});

describe("stage pane visibility across navTab and stageView", () => {
  test("exactly one top-level pane is visible for every navTab x stageView combination", () => {
    const navTabs = ["review", "issues", "milestones"];
    const stageViews = ["proto", "markdown", "evidence", "history", "refusal"];
    for (const navTab of navTabs) {
      for (const stageView of stageViews) {
        const visibility = resolvePaneVisibility({ navTab, stageView });
        const visible = Object.entries(visibility)
          .filter(([, isVisible]) => isVisible)
          .map(([key]) => key);
        expect(visible).toHaveLength(1);
        const expectedKey = navTab !== "review" ? navTab : stageView;
        expect(visible).toEqual([expectedKey]);
        expect(visibility.proto).toBe(navTab === "review" && stageView === "proto");
        expect(visibility.issues).toBe(navTab === "issues");
        expect(visibility.milestones).toBe(navTab === "milestones");
        expect(visibility.bundle).toBe(false);
      }
    }
  });

  test("bundle-mode Review shows only the bundle inspector pane across initial stageView values", () => {
    for (const stageView of ["proto", "markdown", "evidence", "history"]) {
      const inspectorPrimary = isBundlePaneVisible({
        scopeMode: "bundle",
        navTab: "review",
        pathname: "/",
      });
      const visibility = resolvePaneVisibility({
        navTab: "review",
        stageView,
        bundleInspectorPrimary: inspectorPrimary,
      });
      const visible = Object.entries(visibility)
        .filter(([, isVisible]) => isVisible)
        .map(([key]) => key);
      expect(visible).toEqual(["bundle"]);
      expect(visibility.markdown).toBe(false);
      expect(visibility.proto).toBe(false);
      expect(visibility.evidence).toBe(false);
      expect(visibility.history).toBe(false);
    }

    const afterFileSelect = isBundlePaneVisible({
      scopeMode: "bundle",
      navTab: "review",
      pathname: "/",
      bundleFileSelected: true,
    });
    expect(afterFileSelect).toBe(false);
    const fileView = resolvePaneVisibility({
      navTab: "review",
      stageView: "markdown",
      bundleInspectorPrimary: afterFileSelect,
    });
    expect(fileView.markdown).toBe(true);
    expect(fileView.bundle).toBe(false);
  });
});

describe("topbar navigation segment labels and visibility", () => {
  test("renders full labels on desktop and short Review label on mobile", () => {
    const tabs = ["review", "issues", "milestones"] as const;
    const zhDesktop = renderNavigationSeg({ tabs, active: "review", locale: "zh" });
    expect(zhDesktop).toContain("审查与产物");
    expect(zhDesktop).toContain("Issues");
    expect(zhDesktop).toContain("Milestones");
    expect(zhDesktop).toContain('data-nav-tab="review"');
    expect(zhDesktop).toContain('aria-pressed="true"');

    const zhMobile = renderNavigationSeg({ tabs, active: "issues", locale: "zh", mobile: true });
    expect(zhMobile).toContain("审查");
    expect(zhMobile).not.toContain("审查与产物");

    const enDesktop = renderNavigationSeg({ tabs, active: "milestones", locale: "en" });
    expect(enDesktop).toContain("Review &amp; Artifacts");
    expect(enDesktop).toContain('data-nav-tab="milestones"');
  });

  test("locked or review-only tab list renders no Issues or Milestones entry", () => {
    const html = renderNavigationSeg({ tabs: ["review"], active: "review", locale: "zh" });
    expect(html).not.toContain('data-nav-tab="issues"');
    expect(html).not.toContain('data-nav-tab="milestones"');
  });

  test("navigation and panel locale keys exist in both zh and en", () => {
    const keys = [
      "navReview", "navReviewShort", "navIssues", "navMilestones", "navModeAria",
      "collabUnavailableNote", "issuesTitle", "issuesUnavailableTitle", "issuesUnavailableBody",
      "noIssues", "readonlyBoundaryNote", "fDisposition", "fSeverity", "fProvider", "fMilestone", "fQuery",
      "msTitle", "msUnavailableTitle", "msUnavailableBody", "msReadonlyNote", "effortSessionsLabel", "viewLinkedIssues",
    ];
    for (const key of keys) {
      expect(dictionaries.zh[key]?.trim().length).toBeGreaterThan(0);
      expect(dictionaries.en[key]?.trim().length).toBeGreaterThan(0);
    }
    expect(dictionaries.zh.navReview).toBe("审查与产物");
    expect(dictionaries.zh.navReviewShort).toBe("审查");
    expect(dictionaries.en.navReview).toBe("Review & Artifacts");
  });
});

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
  hidden: boolean;
  dataset: Record<string, string>;
  style: Record<string, string>;
  attrs: Record<string, string>;
  children: FakeNode[];
  parentElement: FakeNode | null;
  classList: { toggle: (name: string, force?: boolean) => void; add: (name: string) => void; remove: (name: string) => void };
  setAttribute: (name: string, value: string) => void;
  getAttribute: (name: string) => string | null;
  insertBefore: (node: FakeNode, ref: FakeNode | null) => FakeNode;
  appendChild: (node: FakeNode) => FakeNode;
  querySelector: (selector: string) => FakeNode | null;
};

function makeFakeNode(tagName: string, id = ""): FakeNode {
  const classes = new Set<string>();
  const node: FakeNode = {
    id, tagName: tagName.toUpperCase(), className: "", title: "", src: "", innerHTML: "", textContent: "",
    clientWidth: 1200, clientHeight: 720, isConnected: true, hidden: false, dataset: {}, style: {}, attrs: {}, children: [], parentElement: null,
    classList: {
      toggle: (name, force) => {
        const on = force ?? !classes.has(name);
        if (on) classes.add(name);
        else classes.delete(name);
      },
      add: (name) => { classes.add(name); },
      remove: (name) => { classes.delete(name); },
    },
    setAttribute: (name, value) => { node.attrs[name] = value; },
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
    querySelector: (selector) =>
      selector === "iframe.proto-iframe"
        ? node.children.find((c) => c.tagName === "IFRAME" && c.className === "proto-iframe") ?? null
        : null,
  };
  return node;
}

type FakeClickNode = {
  tag: string;
  dataset: Record<string, string>;
  parent: FakeClickNode | null;
  closest: (selector: string) => { dataset: Record<string, string> } | null;
};

function makeClickNode(
  tag: string,
  dataset: Record<string, string> = {},
  parent: FakeClickNode | null = null,
): FakeClickNode {
  const node: FakeClickNode = {
    tag,
    dataset,
    parent,
    closest(selector) {
      let cur: FakeClickNode | null = node;
      while (cur) {
        if (selector === "button[data-nav-tab]" && cur.tag === "button" && cur.dataset.navTab !== undefined) {
          return cur;
        }
        cur = cur.parent;
      }
      return null;
    },
  };
  return node;
}

describe("workbench click delegation nav-tab targeting", () => {
  test("nav button (and its inner span) resolves its tab, non-button data-nav-tab does not", () => {
    const workbench = makeClickNode("div", { activeNavTab: "review" });
    const navBtn = makeClickNode("button", { navTab: "issues" }, workbench);
    const inner = makeClickNode("span", {}, navBtn);
    expect(resolveNavTabClickTarget(navBtn)).toBe("issues");
    expect(resolveNavTabClickTarget(inner)).toBe("issues");

    const nonButton = makeClickNode("div", { navTab: "milestones" }, workbench);
    expect(resolveNavTabClickTarget(nonButton)).toBeNull();
  });

  test("theme, locale, file-select and plain workbench descendants never resolve a nav tab", () => {
    const workbench = makeClickNode("div", { activeNavTab: "review" });
    const controls = [
      makeClickNode("button", {}, workbench),
      makeClickNode("span", {}, makeClickNode("button", {}, workbench)),
      makeClickNode("button", { setLocale: "zh" }, workbench),
      makeClickNode("button", { selectFile: "notes:demo|goal.md" }, workbench),
      makeClickNode("div", {}, workbench),
    ];
    for (const control of controls) {
      expect(resolveNavTabClickTarget(control)).toBeNull();
    }
  });
});

describe("resolveDeeplinkPacket /p/ path resolution", () => {
  const packets = [
    { root: "notes" as const, relPath: "2026-12-27/synthetic-packet", bundleId: "notes:2026-12-27/synthetic-packet" },
    { root: "notes" as const, relPath: "2026-12-27/synthetic-packet/nested", bundleId: "notes:2026-12-27/synthetic-packet/nested" },
    { root: "notes" as const, relPath: "2026-12-25/other-packet", bundleId: "notes:2026-12-25/other-packet" },
    { root: "evidence" as const, relPath: "2026-12-27/synthetic-packet", bundleId: "evidence:2026-12-27/synthetic-packet" },
  ];

  test("exact packet relPath match returns packet without derived file", () => {
    const loc = parseDeeplinkLocation("/p/notes/2026-12-27/synthetic-packet", "");
    const res = resolveDeeplinkPacket(packets, loc.route!, loc.file);
    expect(res?.packet.bundleId).toBe("notes:2026-12-27/synthetic-packet");
    expect(res?.file).toBeNull();
  });

  test("prefix match derives trailing file and picks longest packet prefix", () => {
    const loc = parseDeeplinkLocation("/p/notes/2026-12-27/synthetic-packet/goal-contract.md", "");
    const res = resolveDeeplinkPacket(packets, loc.route!, loc.file);
    expect(res?.packet.bundleId).toBe("notes:2026-12-27/synthetic-packet");
    expect(res?.file).toBe("goal-contract.md");

    const nestedLoc = parseDeeplinkLocation("/p/notes/2026-12-27/synthetic-packet/nested/spec.md", "");
    const nested = resolveDeeplinkPacket(packets, nestedLoc.route!, nestedLoc.file);
    expect(nested?.packet.bundleId).toBe("notes:2026-12-27/synthetic-packet/nested");
    expect(nested?.file).toBe("spec.md");

    const nestedFile = matchPacketFile(
      { relPath: res!.packet.relPath, files: [{ relPath: "2026-12-27/synthetic-packet/goal-contract.md" }] },
      res!.file,
    );
    expect(nestedFile?.relPath).toBe("2026-12-27/synthetic-packet/goal-contract.md");
  });

  test("query ?file= wins over path-derived file and scope stays locked to review tab", () => {
    const loc = parseDeeplinkLocation(
      "/p/notes/2026-12-27/synthetic-packet/goal-contract.md",
      "?file=plan.md&scope=locked",
    );
    const res = resolveDeeplinkPacket(packets, loc.route!, loc.file);
    expect(res?.file).toBe("plan.md");
    expect(loc.scopeLocked).toBe(true);
    expect(
      resolveNavigationTabs({
        scopeMode: "all",
        locked: true,
        pathname: "/p/notes/2026-12-27/synthetic-packet/goal-contract.md",
        capabilities: ALL_CAPS,
      }),
    ).toEqual(["review"]);
  });

  test("returns null when neither exact nor packet prefix matches (wrong root or missing packet)", () => {
    const missing = parseDeeplinkLocation("/p/notes/2026-12-28/other-packet/goal-contract.md", "");
    expect(resolveDeeplinkPacket(packets, missing.route!, missing.file)).toBeNull();

    const onlyNotes = packets.filter((p) => p.root === "notes");
    const wrongRoot = parseDeeplinkLocation("/p/iterations/2026-12-27/synthetic-packet/goal-contract.md", "");
    expect(resolveDeeplinkPacket(onlyNotes, wrongRoot.route!, wrongRoot.file)).toBeNull();
  });
});

describe("prototype iframe preservation across tab, theme, locale, and note switches", () => {
  test("pane visibility switching never remounts or reloads the prototype iframe", () => {
    resetProtoSlots();
    const nodes = new Map<string, FakeNode>();
    const created: FakeNode[] = [];
    const get = (id: string) => {
      let node = nodes.get(id);
      if (!node) { node = makeFakeNode("div", id); nodes.set(id, node); }
      return node;
    };
    (globalThis as { document?: unknown }).document = {
      getElementById: get,
      createElement: (tag: string) => {
        const node = makeFakeNode(tag);
        created.push(node);
        return node;
      },
    };

    const packet: PacketItem = {
      root: "notes",
      bundleId: "notes:demo",
      title: "Demo",
      relPath: "2026-12-27/demo",
      pendingCount: 0,
      approvedCount: 0,
      changesRequestedCount: 0,
      files: [
        { relPath: "2026-12-27/demo/prototypes/t3-preserve.html", kind: "prototype", revision: "p1", sandboxCapability: "cap-t3-preserve" },
      ] as PacketItem["files"],
    };
    const state = {
      locale: "zh", theme: "light", stageView: "proto", splitMode: "single",
      slotP1Rel: null, slotP2Rel: null, activeProtoSlot: "p2",
      protoWidth: "fit", oneToOne: false, pinModeArmed: false, pins: [], pinAnchors: new Map(),
      navTab: "review", draftNote: new Map(),
    } as unknown as AppState;

    try {
      syncProtoSlotsForPacket(state, packet, packet.files[0]!.relPath);
      const seeded = makeFakeNode("iframe");
      created.push(seeded);
      seeded.className = "proto-iframe";
      seeded.src = "/sandbox/cap-t3-preserve/prototypes/t3-preserve.html";
      get("box-p2").appendChild(seeded);
      renderProtoStage(state, packet);
      const initialP2Mount = getProtoSlotMountCount("p2");
      const initialP1Mount = getProtoSlotMountCount("p1");
      const iframeBefore = get("box-p2").querySelector("iframe.proto-iframe");
      expect(iframeBefore).toBe(seeded);
      const srcBefore = iframeBefore!.src;
      expect(shouldReuseIframeSlot(srcBefore, srcBefore)).toBe(true);
      expect(shouldReuseIframeSlot(null, srcBefore)).toBe(false);
      expect(shouldReuseIframeSlot(srcBefore, srcBefore + "?next=1")).toBe(false);

      const sequence: Array<[AppState["navTab"], AppState["theme"], AppState["locale"]]> = [
        ["issues", "light", "zh"],
        ["milestones", "dark", "en"],
        ["review", "dark", "zh"],
        ["milestones", "light", "en"],
        ["issues", "light", "zh"],
        ["review", "light", "zh"],
      ];
      for (const [navTab, theme, locale] of sequence) {
        state.navTab = navTab;
        state.theme = theme;
        state.locale = locale;
        state.draftNote.set("notes:demo::approve", `note for ${navTab}-${theme}-${locale}`);
        renderProtoStage(state, packet);
        expect(get("box-p2").querySelector("iframe.proto-iframe")).toBe(iframeBefore);
        expect(getProtoSlotMountCount("p2")).toBe(initialP2Mount);
        expect(getProtoSlotMountCount("p1")).toBe(initialP1Mount);
        expect(iframeBefore!.src).toBe(srcBefore);
      }

      const attached = get("box-p2").querySelector("iframe.proto-iframe")!;
      const beforeDetachMounts = getProtoSlotMountCount("p2");
      get("box-p2").children = get("box-p2").children.filter((c) => c !== attached);
      attached.parentElement = null;
      attached.isConnected = false;
      attached.src = "";

      renderProtoStage(state, packet);
      const remounted = get("box-p2").querySelector("iframe.proto-iframe");
      expect(remounted).not.toBeNull();
      expect(remounted).not.toBe(attached);
      expect(remounted!.isConnected).toBe(true);
      expect(remounted!.src.length).toBeGreaterThan(0);
      expect(remounted!.src).toBe(srcBefore);
      expect(getProtoSlotMountCount("p2")).toBeGreaterThan(beforeDetachMounts);
    } finally {
      for (const node of created) {
        if (node.tagName === "IFRAME") {
          if (node.parentElement) {
            node.parentElement.children = node.parentElement.children.filter((c) => c !== node);
          }
          node.parentElement = null;
          node.isConnected = false;
          node.src = "";
        }
      }
      nodes.clear();
      resetProtoSlots();
    }
  });
});

describe("offline purity and CSS token contrast contracts", () => {
  function hexLuminance(hex: string): number {
    const h = hex.trim().replace(/^#/, "");
    const channels = [0, 2, 4].map((i) => parseInt(h.slice(i, i + 2), 16) / 255);
    const lin = channels.map((v) => (v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4));
    return 0.2126 * lin[0]! + 0.7152 * lin[1]! + 0.0722 * lin[2]!;
  }

  function contrastRatio(a: string, b: string): number {
    const la = hexLuminance(a);
    const lb = hexLuminance(b);
    return (Math.max(la, lb) + 0.05) / (Math.min(la, lb) + 0.05);
  }

  test("assertOffline passes for HTML, CSS, and bundled browser app JS", async () => {
    const html = readFileSync(path.join(webViewDir, "index.html"), "utf8");
    const css = readFileSync(path.join(webViewDir, "styles.css"), "utf8");
    const build = await Bun.build({
      entrypoints: [path.join(webViewDir, "app.ts")],
      target: "browser",
      minify: true,
      define: { "process.env.NODE_ENV": '"production"' },
    });
    expect(build.success).toBe(true);
    const js = await build.outputs[0]!.text();
    expect(() => {
      assertOffline("index.html", html);
      assertOffline("styles.css", css);
      assertOffline("app.js", js);
    }).not.toThrow();
  });

  test("new navigation and collab rules use --ms tokens and pass WCAG AA text contrast in both themes", () => {
    const appCss = readFileSync(path.join(webViewDir, "styles.css"), "utf8");
    const start = appCss.indexOf(".topbar-mode-seg-slot {");
    const end = appCss.indexOf("/* Floating overlays", start);
    expect(start).toBeGreaterThan(0);
    const block = appCss.slice(start, end);
    expect(block).not.toMatch(/#[0-9a-fA-F]{3,8}\b/);
    expect(block).toContain("var(--ms-");
    expect(block).not.toMatch(/color:\s*(?!var\(--ms-)[a-z#]/i);

    const tokens = readFileSync(path.resolve(webViewDir, "../../../design-system/tokens.css"), "utf8").replace(/\/\*[\s\S]*?\*\//g, "");
    const parseVars = (selector: string) => {
      const escaped = selector.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
      const re = new RegExp(`(?:^|})\\s*${escaped}\\s*\\{([^}]*)\\}`, "g");
      const out: Record<string, string> = {};
      let m: RegExpExecArray | null;
      while ((m = re.exec(tokens)) !== null) {
        for (const d of m[1]!.matchAll(/(--ms-[a-z0-9-]+)\s*:\s*([^;]+);/g)) out[d[1]!] = d[2]!.trim();
      }
      return out;
    };

    for (const selector of [":root", '[data-ms-theme="dark"]']) {
      const vars = parseVars(selector);
      for (const fg of ["--ms-text-primary", "--ms-text-secondary"]) {
        for (const bg of ["--ms-bg-surface", "--ms-bg-canvas", "--ms-bg-inset"]) {
          expect(contrastRatio(vars[fg]!, vars[bg]!)).toBeGreaterThanOrEqual(4.5);
        }
      }
    }
  });
});
