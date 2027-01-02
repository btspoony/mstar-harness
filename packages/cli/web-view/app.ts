import type {
  OwnerDecisionRecord,
  ViewRefusal,
  ViewRenderedDocument,
  ViewRoot,
} from "../../engine/src/domains/view/types";
import {
  bootPackets,
  clearInFlightDocuments,
  connectEvents,
  loadDecisions,
  loadDocument,
  loadIssueDetail,
  postDecision,
  type SseController,
} from "./api";
import { bundleInspectorOptionsFromState, ensureBundleManifest, renderBundleInspector } from "./bundle-inspector";
import { createCollabLoader } from "./collab-loader";
import {
  buildResolveMemoCommand,
  createSelfWriteWindow,
  isDecisionDecided,
  priorActiveRecordId,
  selectActiveReceipt,
  shouldSuppressSseEvent,
  supersedeDecision,
} from "./decisions";
import { renderDecisionDock, placeDockShell } from "./decision-dock";
import { issueFiltersForMilestone, renderIssuesPanel } from "./issues-panel";
import {
  $,
  autoGrowTextarea,
  copyTextToClipboard,
  esc,
  fileBasename,
  iconSvg,
  isSafeImageSource,
  restoreFocus,
  safeStorage,
  splitPair,
  trapFocus,
} from "./dom";
import { LOCALE_STORAGE_KEY, dictionaries, formatCount, type Locale } from "./locale";
import { renderEmbedChrome, renderNavigationSeg } from "./navigation";
import { renderMilestonesPanel } from "./milestones-panel";
import { applyDecisionRefresh, parseViewLinkHref } from "./prototype";
import { isCurrentRoundReceipt } from "./quick-notes";
import { renderSidebar } from "./sidebar";
import { renderAdhocDocumentPane, renderMarkdownPane } from "./stage-doc";
import {
  evidenceCompareTitle,
  hasPairedEvidence,
  renderEvidencePane,
  renderReportPane,
  setCurtainFromClientX,
} from "./stage-evidence";
import { renderHistoryPane } from "./stage-history";
import {
  clearStageTools,
  reconcileProtoSlotsAfterRefresh,
  renderProtoStage,
  renderSplitDocPane,
  syncProtoSlotsForPacket,
  updateProtoScalesOnly,
} from "./stage-proto";
import {
  SIDEBAR_PAGE_SIZE,
  THEME_STORAGE_KEY,
  addPin,
  adjacentFilteredPacket,
  applyBootScopeLock,
  applyLocalePreference,
  applyPacketFilterChange,
  applyThemePreference,
  buildCanonicalPacketPath,
  buildPendingInboxItems,
  clearPins,
  computeSpotlightState,
  createDefaultIssueFilters,
  currentBundleRevision,
  currentBundleRevisions,
  filterPackets,
  filterPinsForPacket,
  filterVisiblePacketFiles,
  formatOrcheSummary,
  isCurrentRoundPin,
  isFocusedTargetMode,
  isBundlePaneVisible,
  loadPins,
  matchPacketFile,
  nextPendingDecision,
  parseDeeplinkLocation,
  pickArtifactFirstFile,
  pruneStaleDecisionDrafts,
  reconcileViewRefresh,
  removePin,
  resolveDeeplinkPacket,
  resolveExpandSidebarForBundle,
  resolveCollabTabAllowed,
  resolveEmbedBoot,
  resolveNavTabClickTarget,
  resolveNavigationTabs,
  resolvePaneVisibility,
  shouldShowBackToAll,
  stripTokenFromSearch,
  type NavTab,
  type PacketFilter,
  type ParsedDeeplinkLocation,
  type ProtoWidth,
} from "./state";
import type {
  DecisionItem,
  EvidenceScenarioCategory,
  PacketItem,
  PopoverId,
  RootFilter,
  SplitMode,
  WorkbenchAppState,
} from "./types";

const AUTO_REFRESH_KEY = "mstar-view-auto-refresh";
const SELF_WRITE_WINDOW_MS = 2_000;
const PINS_STORAGE_KEY = "mstar-view-pins";

const localStore = safeStorage(() => window.localStorage);
const sessionStore = safeStorage(() => window.sessionStorage);
const selfWriteWindow = createSelfWriteWindow(SELF_WRITE_WINDOW_MS);

const initialPins = loadPins(sessionStore);
const initialPinAnchors = new Map<string, { id: string; xPct: number; yPct: number; slot: "p1" | "p2" }>();
for (const pin of initialPins) {
  if (pin.anchor) {
    initialPinAnchors.set(pin.id, {
      id: pin.id,
      xPct: pin.anchor.xPct,
      yPct: pin.anchor.yPct,
      slot: pin.anchor.slot,
    });
  }
}

const state: WorkbenchAppState = {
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
  pins: initialPins,
  pinAnchors: initialPinAnchors,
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
  sseConnected: false,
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
  navTab: "review",
  embedMode: null,
  lockedScope: false,
  capabilities: { collaboration: false, issues: false, milestones: false },
  collabIssues: [],
  providerIssues: [],
  collabMilestones: [],
  milestoneIssues: [],
  unassignedIssues: 0,
  issueFilters: createDefaultIssueFilters(),
  issuesLoaded: false,
  issuesLoadedKey: null,
  issuesLoading: false,
  issuesAvailable: null,
  issuesPartial: false,
  issuesTruncated: false,
  issuesTotal: 0,
  milestonesLoaded: false,
  milestonesLoading: false,
  milestonesAvailable: null,
  issueDetail: {},
  expandedIssueId: null,
  issueDetailLoadingId: null,
  issueDetailFailedIds: new Set(),
  bundleManifest: null,
  bundleLoaded: false,
  bundleLoading: false,
  bundleLoadError: null,
  copyLinkActive: false,
  copyOrcheActive: false,
  toastMessage: null,
};

let sseController: SseController | null = null;
let toastTimer: ReturnType<typeof setTimeout> | undefined;
let refreshTimer: ReturnType<typeof setTimeout> | undefined;
let copyLinkTimer: ReturnType<typeof setTimeout> | undefined;
let copyOrcheTimer: ReturnType<typeof setTimeout> | undefined;
let curtainDragging = false;
let curtainShellEl: HTMLElement | null = null;
let curtainReadoutEl: HTMLElement | null = null;
let curtainRect: DOMRect | null = null;
let curtainRafId: number | null = null;
let pendingCurtainX: number | null = null;
let resizeRafId: number | null = null;
let pendingResizeWidth = 0;
let searchRafId: number | null = null;
let evidSearchRafId: number | null = null;
let issueSearchTimer: ReturnType<typeof setTimeout> | undefined;
let tocScrollRafId: number | null = null;
let activeTocId: string | null = null;
let lastFocusBeforeOverlay: HTMLElement | null = null;
let navSegHtmlCache = "";
let lastSyncedProtoKey: string | null = null;
let lastPrefetchedDocKey: string | null = null;
let docGeneration = 0;
let activeDocLoadToken = 0;
const embedChromeHtmlCache = new WeakMap<HTMLElement, string>();

function setCachedInnerHtml(el: HTMLElement, cache: WeakMap<HTMLElement, string>, html: string): void {
  if (cache.get(el) === html) return;
  el.innerHTML = html;
  cache.set(el, html);
}

function setButtonIcon(el: HTMLElement, name: Parameters<typeof iconSvg>[0]): void {
  if (el.dataset.iconName === name) return;
  el.innerHTML = iconSvg(name);
  el.dataset.iconName = name;
}

function indexHeadingsIn(container: HTMLElement): Map<string, HTMLElement> {
  const map = new Map<string, HTMLElement>();
  const nodes = container.querySelectorAll<HTMLElement>("[id]");
  for (let i = 0; i < nodes.length; i++) {
    const el = nodes[i]!;
    if (el.id) map.set(el.id, el);
  }
  return map;
}

function updateTocScrollspy(): void {
  const docToc = document.getElementById("doc-toc");
  const docMain = document.getElementById("doc-main");
  if (!docToc || !docMain || docToc.hidden) return;
  const buttons = docToc.querySelectorAll<HTMLButtonElement>("button[data-scroll-id]");
  if (buttons.length === 0) return;

  const headingById = indexHeadingsIn(docMain);
  const threshold = docMain.getBoundingClientRect().top + 48;
  let nextId: string | null = null;
  for (let i = 0; i < buttons.length; i++) {
    const id = buttons[i]!.dataset.scrollId;
    if (!id) continue;
    if (nextId === null) nextId = id;
    const heading = headingById.get(id);
    if (!heading) continue;
    if (heading.getBoundingClientRect().top <= threshold) {
      nextId = id;
    } else {
      break;
    }
  }
  if (nextId === activeTocId) return;
  activeTocId = nextId;
  for (let i = 0; i < buttons.length; i++) {
    const btn = buttons[i]!;
    btn.classList.toggle("is-active", btn.dataset.scrollId === nextId);
  }
}

function scheduleTocScrollspy(): void {
  if (tocScrollRafId !== null) return;
  tocScrollRafId = requestAnimationFrame(() => {
    tocScrollRafId = null;
    updateTocScrollspy();
  });
}

function applyCurtainFromCachedRect(clientX: number): void {
  if (!curtainShellEl || !curtainRect || curtainRect.width <= 0) {
    setCurtainFromClientX(state, clientX);
    return;
  }
  const raw = ((clientX - curtainRect.left) / curtainRect.width) * 100;
  const pct = Math.max(0, Math.min(100, raw));
  state.curtainPct = pct;
  curtainShellEl.style.setProperty("--curtain", `${pct}%`);
  const range = document.querySelector<HTMLInputElement>("[data-curtain-range]");
  if (range) range.value = String(Math.round(pct));
  if (curtainReadoutEl) curtainReadoutEl.textContent = `${Math.round(pct)}%`;
}

function schedulePrimaryContractPrefetch(packet: PacketItem | undefined): void {
  if (!packet || !state.apiMode || state.stageView !== "proto" || state.splitMode !== "single") return;
  const mdFiles = filterVisiblePacketFiles(packet.files).filter((f) => f.kind === "markdown");
  const primary =
    mdFiles.find((f) => f.relPath.includes("goal-contract") || f.relPath.includes("delivery-compass")) ??
    mdFiles[0];
  if (!primary) return;
  const key = `${packet.root}:${primary.relPath}`;
  if (state.docs.has(key) || lastPrefetchedDocKey === key) return;
  lastPrefetchedDocKey = key;

  const run = () => {
    if (!state.apiMode || state.docs.has(key)) return;
    const gen = docGeneration;
    void loadDocument(packet.root, primary.relPath).then((res) => {
      if (gen !== docGeneration) return;
      if (res.ok) state.docs.set(key, res.document);
    });
  };
  const win = window as Window & {
    requestIdleCallback?: (cb: () => void, opts?: { timeout: number }) => number;
  };
  if (typeof win.requestIdleCallback === "function") {
    win.requestIdleCallback(run, { timeout: 1500 });
  } else {
    queueMicrotask(run);
  }
}

function navGateInput() {
  return {
    scopeMode: state.scope.mode,
    pathname: window.location.pathname,
    locked: state.lockedScope || state.scopeLocked,
    capabilities: state.capabilities,
  };
}

function allowedNavTabs(): NavTab[] {
  return resolveNavigationTabs(navGateInput());
}

function isCollabTabAllowed(tab: "issues" | "milestones"): boolean {
  return resolveCollabTabAllowed({ ...navGateInput(), tab }) && allowedNavTabs().includes(tab);
}

function renderIssuesPane(): void {
  const pane = $("pane-issues");
  const active = document.activeElement as HTMLInputElement | null;
  const filterKey = active && pane.contains(active) ? active.dataset.issueFilter : undefined;
  const selStart = filterKey === "query" ? active?.selectionStart ?? null : null;
  const selEnd = filterKey === "query" ? active?.selectionEnd ?? null : null;

  pane.innerHTML = renderIssuesPanel({
    locale: state.locale,
    items: state.collabIssues,
    providerIssues: state.providerIssues,
    total: state.issuesTotal,
    filters: state.issueFilters,
    expandedIssueId: state.expandedIssueId,
    details: state.issueDetail,
    detailLoadingId: state.issueDetailLoadingId,
    detailFailedIds: state.issueDetailFailedIds,
    available: state.issuesAvailable !== false,
    loading: state.issuesLoading,
    partial: state.issuesPartial,
    truncated: state.issuesTruncated,
    milestones: state.collabMilestones,
  });

  if (filterKey) {
    const next = pane.querySelector<HTMLElement>(`[data-issue-filter="${filterKey}"]`);
    if (next) {
      next.focus();
      if (next.tagName === "INPUT" && selStart !== null && selEnd !== null) {
        (next as HTMLInputElement).setSelectionRange(selStart, selEnd);
      }
    }
  }
}

function renderMilestonesPane(): void {
  $("pane-milestones").innerHTML = renderMilestonesPanel({
    locale: state.locale,
    milestones: state.collabMilestones,
    issues: state.milestoneIssues,
    unassignedIssues: state.unassignedIssues,
    available: state.milestonesAvailable !== false,
    loading: state.milestonesLoading,
    issuesTabAllowed: isCollabTabAllowed("issues"),
  });
}

let bundleHtmlCache = "";
let bundleFileExplicitlySelected = false;

function renderBundlePane(visible: boolean): void {
  const pane = $("pane-bundle");
  pane.hidden = !visible;
  if (!visible) return;
  pane.setAttribute("aria-label", t().bundleTitle);
  const html = renderBundleInspector(
    state.bundleManifest,
    bundleInspectorOptionsFromState(state, state.locale),
  );
  if (html !== bundleHtmlCache) {
    pane.innerHTML = html;
    bundleHtmlCache = html;
  }
}

const collabLoader = createCollabLoader({
  state,
  getGateInput: navGateInput,
  renderIssues: renderIssuesPane,
  renderMilestones: renderMilestonesPane,
});

async function ensureIssueDetailLoaded(id: string): Promise<void> {
  if (!id || state.issueDetail[id] || !isCollabTabAllowed("issues") || !state.apiMode) return;
  state.issueDetailLoadingId = id;
  if (state.navTab === "issues") renderIssuesPane();
  const result = await loadIssueDetail(id);
  if (state.issueDetailLoadingId === id) state.issueDetailLoadingId = null;
  if (result.ok && result.available) {
    state.issueDetail = { ...state.issueDetail, [id]: result.issue };
    state.collabIssues = state.collabIssues.map((item) =>
      item.id === id ? { ...item, provider: result.issue.provider } : item,
    );
    state.issueDetailFailedIds.delete(id);
  } else {
    state.issueDetailFailedIds.add(id);
  }
  if (state.navTab === "issues") renderIssuesPane();
}

function setNavTab(next: NavTab): void {
  if (next === "review") bundleFileExplicitlySelected = false;
  void collabLoader.switchTab(next, () => renderAll());
}

function t(): Record<string, string> {
  return dictionaries[state.locale];
}

function inFocusedMode(): boolean {
  return isFocusedTargetMode(state.scope, state.route);
}

function canShowBackToAll(): boolean {
  return shouldShowBackToAll(state.scope, state.route, state.scopeLocked);
}

function activePacket(): PacketItem | undefined {
  if (inFocusedMode()) {
    return state.packets.find((p) => p.bundleId === state.activePacketId);
  }
  return state.packets.find((p) => p.bundleId === state.activePacketId) ?? state.packets[0];
}

function isDecided(id: string): boolean {
  const decision = state.decisions.find((d) => d.id === id);
  const receipt = selectActiveReceipt(state.receipts, id, decision?.targetRevision);
  return isDecisionDecided(id, receipt, decision, {
    apiMode: state.apiMode,
    serverPending: state.serverPending,
  });
}

function currentScopedDecisions(): DecisionItem[] {
  const pkt = activePacket();
  if (inFocusedMode()) {
    return pkt ? state.decisions.filter((d) => d.bundleId === pkt.bundleId) : [];
  }
  return state.decisions;
}

function scopedReceipts() {
  const pkt = activePacket();
  if (pkt) return state.receipts.filter((r) => r.bundleId === pkt.bundleId);
  return state.receipts;
}

function rebuildReceipts(records: readonly OwnerDecisionRecord[], activeIds?: ReadonlySet<string>): void {
  const superseded = new Set(
    records.map((r) => r.supersedes).filter((id): id is string => typeof id === "string"),
  );
  const cardByKey = new Map<string, DecisionItem>();
  for (let i = 0; i < state.decisions.length; i++) {
    const d = state.decisions[i]!;
    cardByKey.set(`${d.bundleId}::${d.decisionKey}`, d);
  }
  state.receipts = records.map((record) => {
    const key = `${record.bundleId}::${record.decisionKey}`;
    const card = cardByKey.get(key);
    const isActive = activeIds ? activeIds.has(record.decisionId) : !superseded.has(record.decisionId);
    return {
      id: record.receiptId,
      recordId: record.decisionId,
      decisionId: card?.id ?? key,
      bundleId: record.bundleId,
      targetRevision: record.targetRevision,
      action: record.action,
      ...(record.selectedOption !== undefined ? { selectedOption: record.selectedOption } : {}),
      note: record.note ?? "",
      timestamp: record.decidedAt,
      status: isActive ? "active" : "superseded",
    };
  });
}

function isHttpOrigin(origin: string, protocol: string): boolean {
  if (!origin || origin === "null") return false;
  if (protocol && protocol !== "http:" && protocol !== "https:") return false;
  try {
    const parsed = new URL(origin);
    return parsed.protocol === "http:" || parsed.protocol === "https:";
  } catch {
    return false;
  }
}

function buildDeeplinkUrl(packet: Pick<PacketItem, "root" | "relPath">, fileRelPath?: string | null): string {
  const loc = window.location;
  const origin = isHttpOrigin(loc.origin, loc.protocol) ? loc.origin : "";
  const preserveScopeLocked = state.scopeLocked && state.scope.mode === "all";
  return `${origin}${buildCanonicalPacketPath(packet, fileRelPath, { scopeLocked: preserveScopeLocked })}`;
}

function syncFocusedLocation(packet: Pick<PacketItem, "root" | "relPath">, fileRelPath?: string | null): void {
  if (!inFocusedMode() || !window.history?.replaceState) return;
  const preserveScopeLocked = state.scopeLocked && state.scope.mode === "all";
  const nextPath = buildCanonicalPacketPath(packet, fileRelPath, { scopeLocked: preserveScopeLocked });
  const currentSearch = window.location.search ?? "";
  if (!currentSearch) {
    window.history.replaceState(null, "", nextPath);
    return;
  }
  const qIndex = nextPath.indexOf("?");
  const pathname = qIndex === -1 ? nextPath : nextPath.slice(0, qIndex);
  const params = new URLSearchParams(qIndex === -1 ? "" : nextPath.slice(qIndex + 1));
  const existing = new URLSearchParams(currentSearch.startsWith("?") ? currentSearch.slice(1) : currentSearch);
  for (const [key, value] of existing.entries()) {
    if (key === "file" || key === "token") continue;
    if (key === "scope" && (preserveScopeLocked || value === "locked")) continue;
    params.append(key, value);
  }
  const query = params.toString();
  window.history.replaceState(null, "", query.length > 0 ? `${pathname}?${query}` : pathname);
}

function showToast(message: string): void {
  const region = $("toast-region");
  region.innerHTML = `<div class="toast">${esc(message)}</div>`;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => {
    region.innerHTML = "";
  }, 2400);
}

function showModal(title: string, desc: string, content: string): void {
  lastFocusBeforeOverlay = document.activeElement as HTMLElement | null;
  const dict = t();
  $("modal-title").textContent = title;
  $("modal-desc").textContent = desc;
  const textArea = $("modal-text") as HTMLTextAreaElement;
  textArea.value = content;
  $("modal-close").setAttribute("aria-label", dict.close);
  $("modal-close-2").textContent = dict.close;
  $("modal-copy").textContent = dict.copyContent;
  $("modal-layer").hidden = false;
  textArea.focus();
  textArea.select();
}

function closeModal(): void {
  const layer = $("modal-layer");
  if (layer.hidden) return;
  layer.hidden = true;
  restoreFocus(lastFocusBeforeOverlay);
  lastFocusBeforeOverlay = null;
}

function openLightbox(src: string, alt: string): void {
  if (!isSafeImageSource(src)) return;
  lastFocusBeforeOverlay = document.activeElement as HTMLElement | null;
  const dict = t();
  $("lightbox-title").textContent = alt || dict.zoomImage;
  $("lightbox-meta").textContent = src.startsWith("data:") ? "inline svg" : src;
  $("lightbox-img-wrap").innerHTML = `<img src="${esc(src)}" alt="${esc(alt)}" />`;
  $("lightbox-img-wrap").dataset.zoom = "fit";
  const box = $("lightbox");
  box.classList.remove("hidden");
  box.hidden = false;
  for (const btn of document.querySelectorAll<HTMLButtonElement>("#lightbox-zoom button")) {
    btn.setAttribute("aria-pressed", String(btn.dataset.zoom === "fit"));
    btn.classList.toggle("is-active", btn.dataset.zoom === "fit");
  }
  $("lightbox-close-btn").focus();
}

function closeLightbox(): void {
  const box = $("lightbox");
  if (box.hidden && box.classList.contains("hidden")) return;
  box.classList.add("hidden");
  box.hidden = true;
  $("lightbox-img-wrap").innerHTML = "";
  restoreFocus(lastFocusBeforeOverlay);
  lastFocusBeforeOverlay = null;
}

function setSheetOpen(open: boolean): void {
  if (state.sheetOpen === open) return;
  if (open) {
    lastFocusBeforeOverlay = document.activeElement as HTMLElement | null;
    state.sheetOpen = true;
    placeDockShell(state);
    $("dock-collapse-btn").focus();
  } else {
    state.sheetOpen = false;
    placeDockShell(state);
    restoreFocus(lastFocusBeforeOverlay);
    lastFocusBeforeOverlay = null;
  }
}

function setPopover(id: PopoverId): void {
  state.openPopover = state.openPopover === id ? null : id;
  renderPopovers();
}

function placeStageTools(): void {
  const tools = $("stage-tools");
  const topSlot = $("topbar-tools-slot");
  const popoverSlot = $("tools-popover");
  if (state.dockMode === "wide") {
    if (tools.parentElement !== topSlot) topSlot.appendChild(tools);
  } else if (tools.parentElement !== popoverSlot) {
    popoverSlot.appendChild(tools);
  }
}

function renderPopovers(): void {
  const dict = t();
  const ssePop = $("sse-popover");
  const toolsPop = $("tools-popover");
  const shortcutsPop = $("shortcuts-popover");

  ssePop.hidden = state.openPopover !== "sse";
  toolsPop.hidden = state.openPopover !== "tools";
  shortcutsPop.hidden = state.openPopover !== "shortcuts";

  $("sse-btn").setAttribute("aria-expanded", String(!ssePop.hidden));
  $("tools-btn").setAttribute("aria-expanded", String(!toolsPop.hidden));
  $("shortcuts-btn").setAttribute("aria-expanded", String(!shortcutsPop.hidden));

  if (!ssePop.hidden) {
    const statusText = state.sseConnected ? dict.sseConnected : dict.sseOffline;
    ssePop.innerHTML = `<h4>${esc(dict.sseTitle)}</h4>
      <p><span class="status ${state.sseConnected ? "tone-success" : "tone-warning"}"><span class="sdot ${state.sseConnected ? "tone-success" : "tone-warning"}"></span>${esc(statusText)}</span></p>
      <p>${esc(state.sseConnected ? dict.sseWatching : dict.sseServerRestartHint)}</p>
      ${state.sseLastEventAt ? `<p class="mono">${esc(dict.sseLastEvent)}: ${esc(state.sseLastEventAt)}</p>` : ""}
      <div class="popover-row">
        <label><input type="checkbox" data-auto-refresh="1"${state.autoRefresh ? " checked" : ""} /> ${esc(dict.sseAutoRefresh)}</label>
      </div>
      <div class="popover-actions">
        <button type="button" class="btn btn-sm" data-sse-reconnect="1">${esc(dict.sseReconnect)}</button>
        ${state.sseDirty ? `<button type="button" class="btn btn-sm btn-primary" data-sse-refresh="1">${esc(dict.sseRefreshNow)}</button>` : ""}
      </div>`;
  }

  if (!shortcutsPop.hidden) {
    shortcutsPop.innerHTML = `<h4>${esc(dict.shortcutsTitle)}</h4>
      <dl class="shortcuts-list">
        <dt><kbd>n</kbd></dt><dd>${esc(dict.shortcutNextPending)}</dd>
        <dt><kbd>/</kbd></dt><dd>${esc(dict.shortcutSearch)}</dd>
        <dt><kbd>j</kbd> / <kbd>k</kbd></dt><dd>${esc(dict.shortcutNextPacket)} / ${esc(dict.shortcutPrevPacket)}</dd>
        <dt><kbd>Esc</kbd></dt><dd>${esc(dict.shortcutEscape)}</dd>
        <dt><kbd>Cmd/Ctrl</kbd>+<kbd>Enter</kbd></dt><dd>${esc(dict.shortcutSubmit)}</dd>
      </dl>`;
  }

  placeStageTools();
}

function renderEventBanner(): void {
  const dict = t();
  const banner = $("event-banner");
  if (state.sseDirty) {
    banner.hidden = false;
    banner.dataset.tone = "warning";
    banner.innerHTML = `<span class="sdot tone-warning"></span>
      <span class="banner-msg">${esc(dict.sseChanged)}</span>
      <button type="button" class="btn btn-sm btn-primary" data-sse-refresh="1">${esc(dict.sseRefreshNow)}</button>
      <button type="button" class="btn btn-sm" data-sse-dismiss="1">${esc(dict.sseDismiss)}</button>`;
    return;
  }
  if (state.apiMode && !state.sseConnected && state.sseDisconnectedOnce) {
    banner.hidden = false;
    banner.dataset.tone = "danger";
    banner.innerHTML = `<span class="sdot tone-danger"></span>
      <span class="banner-msg">${esc(dict.sseServerRestartHint)}</span>
      <button type="button" class="btn btn-sm btn-primary" data-sse-reconnect="1">${esc(dict.sseReconnect)}</button>`;
    return;
  }
  banner.hidden = true;
  banner.innerHTML = "";
}

function scrollBehavior(): ScrollBehavior {
  return typeof window.matchMedia === "function" &&
    window.matchMedia("(prefers-reduced-motion: reduce)").matches
    ? "auto"
    : "smooth";
}

function renderChrome(): void {
  const dict = t();
  const wb = $("workbench");
  const pkt = activePacket();
  const spotlight = computeSpotlightState(
    currentScopedDecisions(),
    state.receipts,
    state.apiMode,
    state.serverPending,
  );

  document.title = dict.appTitle;
  document.documentElement.lang = state.locale === "zh" ? "zh-CN" : "en";
  document.documentElement.dataset.msLang = state.locale;
  document.documentElement.dataset.msTheme = state.theme;
  wb.dataset.msTheme = state.theme;
  wb.dataset.dockMode = state.dockMode;
  wb.dataset.compactTop = String(state.compactTop);
  wb.dataset.sidebarOpen = String(state.sidebarOpen);
  wb.dataset.zen = String(state.zenMode);
  if (state.embedMode) wb.dataset.embedMode = state.embedMode;
  else delete wb.dataset.embedMode;
  $("topbar").hidden = state.embedMode !== null;
  const navTabs = allowedNavTabs();
  if (!navTabs.includes(state.navTab)) state.navTab = "review";
  wb.dataset.activeNavTab = state.navTab;

  const embedSlot = $("embed-chrome-slot");
  embedSlot.hidden = state.embedMode === null;
  if (state.embedMode) {
    setCachedInnerHtml(
      embedSlot,
      embedChromeHtmlCache,
      renderEmbedChrome({
        mode: state.embedMode,
        tabs: navTabs,
        active: state.navTab,
        theme: state.theme,
        locale: state.locale,
        pathname: window.location.pathname,
        search: window.location.search,
      }),
    );
  } else {
    setCachedInnerHtml(embedSlot, embedChromeHtmlCache, "");
  }

  const reviewActive = state.navTab === "review";
  const navSlot = $("topbar-mode-seg-slot");
  const segHtml = renderNavigationSeg({
    tabs: navTabs,
    active: state.navTab,
    mobile: state.compactTop,
    locale: state.locale,
  });
  if (segHtml !== navSegHtmlCache) {
    navSlot.innerHTML = segHtml;
    navSlot.querySelector(".topbar-mode-seg")?.setAttribute("aria-label", dict.navModeAria);
    navSegHtmlCache = segHtml;
  }

  const collabNote = $("collab-inline-note");
  const showCollabNote =
    reviewActive &&
    state.scope.mode === "all" &&
    !state.lockedScope &&
    !state.scopeLocked &&
    !window.location.pathname.startsWith("/p/") &&
    state.capabilities.collaboration === false;
  collabNote.hidden = !showCollabNote;
  collabNote.textContent = showCollabNote ? dict.collabUnavailableNote : "";
  $("pane-issues").setAttribute("aria-label", dict.navIssues);
  $("pane-milestones").setAttribute("aria-label", dict.navMilestones);
  $("topbar-tools-slot").hidden = !reviewActive;
  $("crumbs").hidden = !reviewActive;
  $("sidebar").hidden = !reviewActive;

  const sidebarToggle = $("sidebar-toggle");
  sidebarToggle.hidden = !reviewActive;
  setButtonIcon(sidebarToggle, "sidebar");
  sidebarToggle.setAttribute("aria-label", dict.sidebarToggle);
  sidebarToggle.setAttribute("title", dict.sidebarToggle);
  sidebarToggle.setAttribute("aria-expanded", String(state.sidebarOpen && !state.zenMode));
  $("sidebar-backdrop").hidden = !(reviewActive && state.dockMode === "bottom" && state.sidebarOpen && !state.zenMode);

  $("crumbs").setAttribute("aria-label", dict.breadcrumbAria);
  if (state.adhocDoc) {
    $("crumb-root").textContent = state.adhocDoc.root;
    $("crumb-file").textContent = state.adhocDoc.relPath;
  } else if (pkt) {
    $("crumb-root").textContent = pkt.root;
    const activeLabel =
      state.stageView === "history"
        ? "owner-decisions.md"
        : state.stageView === "evidence" && !pkt.files.some((f) => f.kind === "image" && f.relPath === state.activeFileRel)
          ? evidenceCompareTitle(pkt, state)
          : state.stageView === "report" && state.activeFileRel
            ? state.activeFileRel.startsWith(`${pkt.relPath}/`)
              ? state.activeFileRel.slice(pkt.relPath.length + 1)
              : state.activeFileRel
            : state.activeFileRel
              ? fileBasename(state.activeFileRel)
              : pkt.title;
    $("crumb-file").textContent = activeLabel;
  } else {
    $("crumb-root").textContent = "mstar";
    $("crumb-file").textContent = "view";
  }

  $("sse-dot").className = `sdot ${state.sseConnected ? "tone-success" : "tone-warning"}`;
  $("sse-label").textContent = state.sseConnected ? dict.sseLiveDot : dict.sseOfflineShort;
  $("sse-btn").setAttribute("title", dict.sseTitle);
  $("sse-btn").setAttribute("aria-label", dict.sseTitle);

  const spotlightBtn = $("spotlight-btn");
  spotlightBtn.classList.toggle("is-active", spotlight.active);
  $("spotlight-dot").className = `sdot ${spotlight.tone}`;
  $("spotlight-label").textContent = spotlight.singularKey
    ? formatCount(dict[spotlight.labelKey]!, spotlight.count, dict[spotlight.singularKey]!)
    : dict[spotlight.labelKey]!;
  $("spotlight-short").textContent = spotlight.shortText;
  spotlightBtn.setAttribute("title", dict[spotlight.titleKey]!);
  spotlightBtn.setAttribute("aria-label", dict[spotlight.titleKey]!);

  const toolsBtn = $("tools-btn");
  const hasProto = pkt ? pkt.files.some((f) => f.kind === "prototype") : false;
  toolsBtn.hidden = !(state.dockMode === "bottom" && state.stageView === "proto" && hasProto);
  setButtonIcon(toolsBtn, "sliders");
  toolsBtn.setAttribute("aria-label", dict.toolsAria);
  toolsBtn.setAttribute("title", dict.toolsBtn);

  $("locale-switcher").setAttribute("aria-label", dict.localeSwitcherAria);
  for (const btn of document.querySelectorAll<HTMLButtonElement>("#locale-switcher [data-set-locale]")) {
    btn.setAttribute("aria-pressed", String(btn.dataset.setLocale === state.locale));
    btn.classList.toggle("is-active", btn.dataset.setLocale === state.locale);
  }

  const themeBtn = $("theme-toggle-btn");
  setButtonIcon(themeBtn, state.theme === "dark" ? "sun" : "moon");
  themeBtn.setAttribute("aria-label", dict.themeToggle);
  themeBtn.setAttribute("title", dict.themeToggle);

  const shortcutsBtn = $("shortcuts-btn");
  setButtonIcon(shortcutsBtn, "keyboard");
  shortcutsBtn.setAttribute("aria-label", dict.shortcutsBtn);
  shortcutsBtn.setAttribute("title", dict.shortcutsTitle);

  const dockToggle = $("dock-toggle-btn");
  setButtonIcon(dockToggle, "panelRight");
  dockToggle.setAttribute("aria-label", dict.dockToggle);
  dockToggle.setAttribute("title", dict.dockToggle);
  dockToggle.setAttribute("aria-expanded", String(state.dockMode === "wide" ? state.dockOpen : state.sheetOpen));

  const copyLinkBtn = $("copy-link-btn");
  copyLinkBtn.textContent = state.copyLinkActive ? dict.linkCopied : dict.copyLink;
  copyLinkBtn.classList.toggle("is-copied", state.copyLinkActive);

  const copyOrcheBtn = $("copy-orche-btn");
  copyOrcheBtn.textContent = state.copyOrcheActive ? dict.copied : dict.copyOrche;
  copyOrcheBtn.classList.toggle("is-copied", state.copyOrcheActive);

  $("stage").setAttribute("aria-label", dict.mainPaneAria);
  $("pane-evidence").setAttribute("aria-label", dict.evidenceAria);
  $("pane-history").setAttribute("aria-label", dict.historyAria);
  $("lightbox").setAttribute("aria-label", dict.lightboxAria);
  $("lightbox-zoom").setAttribute("aria-label", dict.lightboxZoomAria);
  $("lightbox-close-btn").textContent = dict.closeLightbox;
  const zoomFit = document.querySelector<HTMLButtonElement>('#lightbox-zoom [data-zoom="fit"]');
  const zoomFull = document.querySelector<HTMLButtonElement>('#lightbox-zoom [data-zoom="full"]');
  if (zoomFit) zoomFit.textContent = dict.scaleFit;
  if (zoomFull) zoomFull.textContent = dict.scaleOneToOne;

  renderEventBanner();
  renderPopovers();
}

function renderRefusalPane(refusal: ViewRefusal): void {
  const dict = t();
  const isTargetMissing = (refusal.code as string) === "view.target-not-found";
  const allowBackAll = canShowBackToAll();
  const title = isTargetMissing ? dict.targetNotFoundTitle : dict.refusalTitle;
  const actions = isTargetMissing
    ? `${allowBackAll ? `<a href="/" class="btn btn-primary">${esc(dict.backToAll)}</a>` : ""}<button type="button" class="btn" data-refusal-reload="1">${esc(dict.reloadPage)}</button>`
    : `<button type="button" class="btn btn-primary" data-refusal-reset="1">${esc(dict.backToPacket)}</button><button type="button" class="btn" data-refusal-reload="1">${esc(dict.reloadPage)}</button>`;
  $("refusal-main").innerHTML = `<div class="refusal-card" role="alert">
    <div class="refusal-code">HTTP ${esc(refusal.status)} · ${esc(refusal.code)}</div>
    <h1 class="refusal-title">${esc(title)}</h1>
    <dl class="refusal-kv">
      <dt>${esc(dict.pathLabel)}</dt><dd class="mono">${esc(refusal.path)}</dd>
      <dt>${esc(dict.refusalReason)}</dt><dd>${esc(refusal.reason)}</dd>
      <dt>${esc(dict.recovery)}</dt><dd>${esc(refusal.recovery)}</dd>
    </dl>
    <div class="dcard-actions">${actions}</div>
  </div>`;
}

function renderStage(): void {
  const dict = t();
  const pkt = activePacket();

  const protoSurface = $("proto-grid-surface");
  const mdPane = $("pane-markdown");
  const evPane = $("pane-evidence");
  const reportPane = $("pane-report");
  const histPane = $("pane-history");
  const refusalPane = $("pane-refusal");

  if (state.refusal) {
    state.stageView = "refusal";
  }

  const activeNavTab =
    state.navTab !== "review" && isCollabTabAllowed(state.navTab) ? state.navTab : "review";
  const bundlePrimary = !state.refusal && isBundlePaneVisible({
    scopeMode: state.scope.mode,
    navTab: activeNavTab,
    lockedScope: state.lockedScope,
    scopeLocked: state.scopeLocked,
    pathname: window.location.pathname,
    bundleFileSelected: bundleFileExplicitlySelected,
  });
  const visibility = resolvePaneVisibility({
    navTab: activeNavTab,
    stageView: state.stageView,
    bundleInspectorPrimary: bundlePrimary,
  });
  renderBundlePane(visibility.bundle);
  protoSurface.hidden = !visibility.proto;
  mdPane.hidden = !visibility.markdown;
  evPane.hidden = !visibility.evidence;
  reportPane.hidden = !visibility.report;
  histPane.hidden = !visibility.history;
  refusalPane.hidden = !visibility.refusal;
  const issuesPane = $("pane-issues");
  const milestonesPane = $("pane-milestones");
  issuesPane.hidden = !visibility.issues;
  milestonesPane.hidden = !visibility.milestones;
  if (visibility.bundle) $("stage").dataset.bundlePrimary = "1";
  else delete $("stage").dataset.bundlePrimary;

  const p1File = pkt && state.slotP1Rel ? pkt.files.find((f) => f.relPath === state.slotP1Rel) : undefined;
  const p2File = pkt && state.slotP2Rel ? pkt.files.find((f) => f.relPath === state.slotP2Rel) : undefined;
  const protoSlotIdentity = `${pkt?.bundleId ?? ""}|${state.slotP1Rel ?? ""}:${p1File?.mtimeMs ?? ""}|${state.slotP2Rel ?? ""}:${p2File?.mtimeMs ?? ""}`;
  const syncHiddenProto = () => {
    if (protoSlotIdentity !== lastSyncedProtoKey) {
      renderProtoStage(state, pkt);
      lastSyncedProtoKey = protoSlotIdentity;
    }
    clearStageTools();
  };

  if (visibility.bundle) {
    syncHiddenProto();
    return;
  }

  if (activeNavTab !== "review") {
    if (visibility.issues) renderIssuesPane();
    if (visibility.milestones) renderMilestonesPane();
    syncHiddenProto();
    return;
  }

  if (state.stageView === "refusal" && state.refusal) {
    renderRefusalPane(state.refusal);
    syncHiddenProto();
    return;
  }

  if (state.stageView === "history") {
    renderHistoryPane(state, scopedReceipts());
    syncHiddenProto();
    return;
  }

  if (state.adhocDoc) {
    mdPane.hidden = false;
    protoSurface.hidden = true;
    renderAdhocDocumentPane({ doc: state.adhocDoc.doc, locale: state.locale });
    clearStageTools();
    return;
  }

  if (state.stageView === "evidence" && pkt) {
    const selectedImage = pkt.files.find(
      (f) => f.kind === "image" && f.relPath === state.activeFileRel,
    );
    renderEvidencePane(pkt, state, selectedImage);
    syncHiddenProto();
    return;
  }

  if (state.stageView === "report" && pkt) {
    const reportFile = pkt.files.find((f) => f.kind === "report" && f.relPath === state.activeFileRel);
    renderReportPane(pkt, reportFile, state);
    syncHiddenProto();
    return;
  }

  if (state.stageView === "markdown" && pkt) {
    const file = pkt.files.find((f) => f.relPath === state.activeFileRel);
    const doc = file ? state.docs.get(`${pkt.root}:${file.relPath}`) : undefined;
    const readOnlyBanner =
      pkt.root === "iterations" || pkt.standalone ? dict.readOnlyHint : null;
    renderMarkdownPane({
      doc,
      fileRelPath: file?.relPath ?? "",
      locale: state.locale,
      loading: state.loadingDoc,
      loadError: state.loadError,
      readOnlyBanner,
    });
    activeTocId = null;
    scheduleTocScrollspy();
    syncHiddenProto();
    return;
  }

  renderProtoStage(state, pkt);
  lastSyncedProtoKey = protoSlotIdentity;
  schedulePrimaryContractPrefetch(pkt);
}

function renderAll(): void {
  const pkt = activePacket();
  renderChrome();
  renderSidebar(state, pkt);
  renderStage();
  renderDecisionDock(state, pkt);
}

async function ensureDocLoaded(packet: PacketItem, relPath: string): Promise<void> {
  const key = `${packet.root}:${relPath}`;
  if (state.docs.has(key)) return;
  state.loadError = null;
  if (!state.apiMode) return;
  const gen = docGeneration;
  const token = ++activeDocLoadToken;
  state.loadingDoc = true;
  if (state.stageView === "markdown") renderStage();
  const res = await loadDocument(packet.root, relPath);
  if (token !== activeDocLoadToken || gen !== docGeneration) return;
  state.loadingDoc = false;
  if (!res.ok) {
    if (res.refusal) state.refusal = res.refusal;
    else state.loadError = res.error ?? `HTTP ${res.status}`;
  } else {
    state.docs.set(key, res.document);
  }
  renderStage();
}

async function ensureSplitMarkdown(packet: PacketItem | undefined): Promise<void> {
  if (!packet) return;
  const mdFiles = filterVisiblePacketFiles(packet.files).filter((f) => f.kind === "markdown");
  if (mdFiles.length === 0) return;
  const chosen =
    (state.splitDocRel ? mdFiles.find((f) => f.relPath === state.splitDocRel) : undefined) ??
    mdFiles.find((f) => f.relPath.includes("goal-contract") || f.relPath.includes("delivery-compass")) ??
    mdFiles[0]!;
  state.splitDocRel = chosen.relPath;
  await ensureDocLoaded(packet, chosen.relPath);
  if (state.splitMode === "doc-proto") renderSplitDocPane(state, packet);
}

function applySidebarExpand(bundleId: string | null | undefined): void {
  const sorted = buildPendingInboxItems(
    state.packets,
    state.decisions,
    state.receipts,
    state.apiMode,
    state.serverPending,
  ).map((item) => ({ ...item.packet, pendingCount: item.stats.pending }));
  const res = resolveExpandSidebarForBundle(
    sorted,
    { root: state.root, pendingOnly: state.pendingOnly, search: state.search },
    state.sidebarVisibleCount,
    bundleId,
  );
  state.root = res.filter.root;
  state.pendingOnly = res.filter.pendingOnly;
  state.search = res.filter.search;
  state.sidebarVisibleCount = res.visibleCount;
}

function setPacketFilter(patch: Partial<PacketFilter>): void {
  const next = applyPacketFilterChange(
    {
      root: state.root,
      pendingOnly: state.pendingOnly,
      search: state.search,
      sidebarVisibleCount: state.sidebarVisibleCount,
    },
    patch,
  );
  state.root = next.root;
  state.pendingOnly = next.pendingOnly;
  state.search = next.search;
  state.sidebarVisibleCount = next.sidebarVisibleCount;
}

function selectPacket(bundleId: string): void {
  bundleFileExplicitlySelected = true;
  state.refusal = null;
  state.adhocDoc = null;
  const pkt = state.packets.find((p) => p.bundleId === bundleId);
  if (!pkt) return;
  state.navTab = "review";
  state.activePacketId = pkt.bundleId;
  state.slotP1Rel = null;
  state.slotP2Rel = null;
  state.splitDocRel = null;
  state.evidLeftSlot = null;
  state.activeCheckpoint = null;
  state.evidScenario = null;
  state.evidScenarioQuery = "";
  state.evidScenarioCategory = "all";
  state.evidAttempts.clear();
  state.pinDraft = null;
  state.pinModeArmed = false;

  const landing = pickArtifactFirstFile(pkt);
  if (landing) {
    void selectFile(pkt.bundleId, landing.relPath);
    return;
  }
  state.activeFileRel = "";
  state.stageView = hasPairedEvidence(pkt) ? "evidence" : "history";
  if (!inFocusedMode()) applySidebarExpand(pkt.bundleId);
  renderAll();
}

async function selectFile(bundleId: string, relPath: string): Promise<void> {
  state.refusal = null;
  state.adhocDoc = null;
  const pkt = state.packets.find((p) => p.bundleId === bundleId) ?? activePacket();
  if (!pkt) return;
  state.navTab = "review";
  bundleFileExplicitlySelected = true;
  state.activePacketId = pkt.bundleId;
  state.activeFileRel = relPath;
  state.pinDraft = null;
  state.pinModeArmed = false;
  if (state.dockMode === "bottom") state.sidebarOpen = false;

  const file = pkt.files.find((f) => f.relPath === relPath);
  if (file?.kind === "prototype") {
    state.stageView = "proto";
    syncProtoSlotsForPacket(state, pkt, file.relPath);
  } else if (file?.kind === "image") {
    state.stageView = "evidence";
  } else if (file?.kind === "report") {
    state.stageView = "report";
  } else if (file?.kind === "markdown" || file?.kind === "document") {
    state.stageView = "markdown";
  } else {
    state.stageView = hasPairedEvidence(pkt) ? "evidence" : "markdown";
  }

  if (!inFocusedMode()) applySidebarExpand(pkt.bundleId);
  syncFocusedLocation(pkt, relPath);
  renderAll();
  if (file?.kind === "markdown") await ensureDocLoaded(pkt, file.relPath);
  if (state.stageView === "proto" && state.splitMode === "doc-proto") {
    await ensureSplitMarkdown(pkt);
  }
}

function jumpNextPending(): void {
  const scoped = currentScopedDecisions();
  const items = scoped.map((d) => ({ id: d.id, pending: !isDecided(d.id) }));
  const next = nextPendingDecision(items, state.lastSpotlightId);
  if (!next) {
    renderChrome();
    return;
  }
  state.lastSpotlightId = next.id;
  state.focusedDecisionId = next.id;
  const target = scoped.find((d) => d.id === next.id);
  if (!target) return;

  if (!inFocusedMode() && target.bundleId !== state.activePacketId) {
    selectPacket(target.bundleId);
  }
  if (state.dockMode === "wide") {
    state.dockOpen = true;
    state.zenMode = false;
  } else {
    setSheetOpen(true);
  }
  renderAll();
  requestAnimationFrame(() => {
    document.getElementById(`dcard-${target.id}`)?.scrollIntoView({ behavior: scrollBehavior(), block: "center" });
  });
}

async function performDecision(id: string, action: string, optionId?: string): Promise<void> {
  const decision = state.decisions.find((d) => d.id === id);
  if (!decision || state.submitting.has(id) || state.readOnly) return;
  const pkt = state.packets.find((p) => p.bundleId === decision.bundleId);
  if (pkt && (pkt.root === "iterations" || pkt.standalone)) return;

  const note = (state.draftNote.get(id) ?? "").trim();
  const defaultOpt = decision.options.find((o) => o.recommended) ?? decision.options[0];
  const pickedOption =
    action === "select"
      ? (optionId ?? state.selectedOption.get(id) ?? defaultOpt?.id ?? "")
      : optionId && decision.options.some((o) => o.id === optionId)
        ? optionId
        : undefined;
  const selectedOption = pickedOption && pickedOption !== "" ? pickedOption : undefined;
  const supersedesDecisionId = priorActiveRecordId(state.records, decision);

  state.submitting.add(id);
  selfWriteWindow.begin(Date.now());
  const outcome = await postDecision({
    bundleId: decision.bundleId,
    decisionKey: decision.decisionKey,
    targetRevision: decision.targetRevision,
    action,
    selectedOption,
    note,
    supersedesDecisionId,
  });
  state.submitting.delete(id);

  if (!outcome.ok) {
    selfWriteWindow.finish(Date.now(), false);
    if (outcome.status === 403 && outcome.refusal) {
      state.refusal = outcome.refusal;
    } else {
      showToast(`${t().loadFailed}: ${outcome.error ?? `HTTP ${outcome.status}`}`);
    }
    renderAll();
    return;
  }

  if (outcome.records) {
    state.records = outcome.records;
    rebuildReceipts(state.records);
  } else {
    const updated = supersedeDecision(state.records, outcome.receipt);
    state.records = updated.records;
    rebuildReceipts(state.records, new Set(updated.active.map((r) => r.decisionId)));
  }
  selfWriteWindow.finish(Date.now(), true);
  state.serverPending.delete(id);
  state.editing.delete(id);
  state.draftNote.set(id, "");
  renderAll();
}

async function copyOrcheSummary(): Promise<void> {
  const pkt = activePacket();
  if (!pkt) return;
  const dict = t();
  const link = buildDeeplinkUrl(pkt, state.activeFileRel || null);
  const bundleDecisions = state.decisions.filter((d) => d.bundleId === pkt.bundleId);
  const resolveCmds = state.receipts
    .filter((r) => isCurrentRoundReceipt(r, bundleDecisions))
    .map((r) => {
      const dec = state.decisions.find((d) => d.id === r.decisionId);
      return buildResolveMemoCommand(r, dec);
    })
    .filter((cmd): cmd is string => cmd !== null);

  const currentRevisions = currentBundleRevisions(state.decisions, pkt.bundleId, pkt.targetRevision);
  const markdown = formatOrcheSummary({
    packet: pkt,
    link,
    decisions: state.decisions,
    receipts: state.receipts,
    pins: filterPinsForPacket(state.pins, pkt).filter((pin) => isCurrentRoundPin(pin, currentRevisions)),
    pinAnchors: state.pinAnchors,
    apiMode: state.apiMode,
    serverPending: state.serverPending,
    resolveMemoCommands: resolveCmds,
  });

  const ok = await copyTextToClipboard(markdown);
  if (ok) {
    state.copyOrcheActive = true;
    clearTimeout(copyOrcheTimer);
    copyOrcheTimer = setTimeout(() => {
      state.copyOrcheActive = false;
      renderChrome();
    }, 1800);
    renderChrome();
    showToast(dict.copied);
    return;
  }
  showModal(dict.modalDigestTitle, dict.digestDesc, markdown);
}

async function copyDeeplink(): Promise<void> {
  const pkt = activePacket();
  if (!pkt) return;
  const dict = t();
  const url = buildDeeplinkUrl(pkt, state.activeFileRel || null);
  const ok = await copyTextToClipboard(url);
  if (ok) {
    state.copyLinkActive = true;
    clearTimeout(copyLinkTimer);
    copyLinkTimer = setTimeout(() => {
      state.copyLinkActive = false;
      renderChrome();
    }, 1800);
    renderChrome();
    showToast(dict.linkCopied);
    return;
  }
  showModal(dict.copyLink, dict.copySelected, url);
}

async function refreshFromServer(): Promise<void> {
  if (!state.apiMode) return;
  const prevPacket = activePacket();
  const [pOutcome, dOutcome] = await Promise.all([
    bootPackets({ refresh: true }),
    loadDecisions({ refresh: true }),
  ]);
  if (pOutcome.kind === "api") {
    state.packets = pOutcome.packets;
    state.readOnly = pOutcome.readOnly;
    state.scope = pOutcome.scope;
    state.capabilities = pOutcome.capabilities;
  } else if (inFocusedMode() && pOutcome.refusal.status === 404) {
    state.packets = [];
    state.refusal = pOutcome.refusal;
    state.sseDirty = false;
    renderAll();
    return;
  }
  if (dOutcome.ok) {
    const prevDecisions = state.decisions;
    state.serverPending = new Set(dOutcome.pending.map((d) => d.id));
    const refreshed = applyDecisionRefresh(
      { decisions: state.decisions, records: state.records },
      { all: dOutcome.all, records: dOutcome.records },
    );
    state.decisions = refreshed.decisions;
    pruneStaleDecisionDrafts(state, prevDecisions, state.decisions);
    state.records = refreshed.records;
    rebuildReceipts(state.records);
    if (dOutcome.readOnly !== undefined) state.readOnly = dOutcome.readOnly;
  }

  const scrollEl =
    state.stageView === "markdown"
      ? document.getElementById("doc-main")
      : state.stageView === "evidence"
        ? document.getElementById("evidence-content")
        : state.stageView === "history"
          ? document.getElementById("history-main")
          : null;
  const savedScrollTop = scrollEl?.scrollTop ?? 0;
  const next = reconcileViewRefresh(
    {
      activePacketId: state.activePacketId || null,
      activeFileRel: state.activeFileRel || null,
      scrollTop: savedScrollTop,
      activeRevision: null,
      pins: state.pins,
    },
    state.packets,
  );
  state.activePacketId = next.activePacketId ?? state.packets[0]?.bundleId ?? "";
  state.activeFileRel = next.activeFileRel ?? "";
  state.pins = next.pins;
  reconcileProtoSlotsAfterRefresh(state, prevPacket, activePacket());
  const survivingPinIds = new Set(state.pins.map((pin) => pin.id));
  for (const id of Array.from(state.pinAnchors.keys())) {
    if (!survivingPinIds.has(id)) state.pinAnchors.delete(id);
  }
  sessionStore.setItem(PINS_STORAGE_KEY, JSON.stringify(state.pins));
  docGeneration += 1;
  activeDocLoadToken += 1;
  state.loadingDoc = false;
  clearInFlightDocuments();
  state.docs.clear();
  lastPrefetchedDocKey = null;
  lastSyncedProtoKey = null;
  state.sseDirty = false;
  renderAll();
  const pkt = activePacket();
  if (pkt && state.stageView === "markdown" && state.activeFileRel) {
    await ensureDocLoaded(pkt, state.activeFileRel);
  }
  if (pkt && state.stageView === "proto" && state.splitMode === "doc-proto") {
    await ensureSplitMarkdown(pkt);
  }
  if (scrollEl) scrollEl.scrollTop = savedScrollTop;
  showToast(t().viewUpdated);
}

async function openViewLink(rootRaw: string, rootRelPath: string, fragment: string | null): Promise<void> {
  if (rootRaw !== "notes" && rootRaw !== "iterations" && rootRaw !== "evidence") return;
  const root = rootRaw as ViewRoot;
  if (state.scope.mode === "target" || state.scopeLocked) {
    const current = activePacket();
    const match = current && current.root === root
      ? current.files.find((f) => f.relPath === rootRelPath)
      : undefined;
    if (!current || !match) {
      showToast(t().outOfScopeLink);
      return;
    }
    await selectFile(current.bundleId, match.relPath);
    if (fragment) indexHeadingsIn($("doc-main")).get(fragment)?.scrollIntoView({ behavior: scrollBehavior(), block: "start" });
    return;
  }
  for (const pkt of state.packets) {
    if (pkt.root !== root) continue;
    const match = pkt.files.find((f) => f.relPath === rootRelPath);
    if (match) {
      await selectFile(pkt.bundleId, match.relPath);
      if (fragment) indexHeadingsIn($("doc-main")).get(fragment)?.scrollIntoView({ behavior: scrollBehavior(), block: "start" });
      return;
    }
  }
  const gen = docGeneration;
  const res = await loadDocument(root, rootRelPath);
  if (gen !== docGeneration) return;
  if (!res.ok) {
    if (res.refusal) state.refusal = res.refusal;
    else showToast(t().documentUnavailable);
    renderAll();
    return;
  }
  state.adhocDoc = { root, relPath: rootRelPath, doc: res.document as ViewRenderedDocument };
  renderAll();
  if (fragment) indexHeadingsIn($("doc-main")).get(fragment)?.scrollIntoView({ behavior: scrollBehavior(), block: "start" });
}

function openPinDraft(target: string, coords?: { xPct: number; yPct: number; slot: "p1" | "p2" }): void {
  state.pinDraft = {
    target,
    text: "",
    ...(coords ? { xPct: coords.xPct, yPct: coords.yPct, slot: coords.slot } : {}),
  };
  state.pinModeArmed = false;
  if (state.dockMode === "wide") {
    state.dockOpen = true;
    state.zenMode = false;
  } else {
    setSheetOpen(true);
  }
  renderAll();
  requestAnimationFrame(() => {
    const input = document.getElementById("pin-text-input") as HTMLTextAreaElement | null;
    input?.focus();
    input?.scrollIntoView({ block: "nearest" });
  });
}

function savePinDraft(): void {
  if (!state.pinDraft) return;
  const input = document.getElementById("pin-text-input") as HTMLTextAreaElement | null;
  const text = (input?.value ?? state.pinDraft.text).trim();
  if (text) {
    const id = `pin-${Date.now().toString(36)}-${state.pins.length + 1}`;
    const hasAnchor =
      state.pinDraft.xPct !== undefined &&
      state.pinDraft.yPct !== undefined &&
      state.pinDraft.slot !== undefined;
    const anchor = hasAnchor
      ? {
          xPct: state.pinDraft.xPct!,
          yPct: state.pinDraft.yPct!,
          slot: state.pinDraft.slot!,
        }
      : undefined;
    const pkt = activePacket();
    const revision = currentBundleRevision(state.decisions, pkt?.bundleId ?? "", pkt?.targetRevision);
    state.pins = addPin(sessionStore, {
      id,
      target: state.pinDraft.target,
      text,
      ...(revision !== undefined ? { revision } : {}),
      ...(anchor ? { anchor } : {}),
    });
    if (anchor) {
      state.pinAnchors.set(id, { id, ...anchor });
    }
  }
  state.pinDraft = null;
  const pkt = activePacket();
  renderDecisionDock(state, pkt);
  if (state.stageView === "proto" && state.navTab === "review") {
    renderProtoStage(state, pkt);
  }
}

function applyResponsiveMode(width: number): void {
  curtainRect = null;
  const wide =
    typeof window.matchMedia === "function"
      ? window.matchMedia("(min-width: 1200px)").matches
      : width >= 1200;
  const prevDockMode = state.dockMode;
  const nextDockMode = wide ? "wide" : "bottom";
  const nextCompactTop = width > 0 && width < 720;
  const changed = nextDockMode !== prevDockMode || nextCompactTop !== state.compactTop;
  state.dockMode = nextDockMode;
  state.compactTop = nextCompactTop;
  if (prevDockMode === "bottom" && nextDockMode === "wide") {
    state.sheetOpen = false;
    lastFocusBeforeOverlay = null;
  }
  if (nextDockMode === "bottom" && changed) {
    state.sidebarOpen = false;
  }
  if (changed) {
    renderChrome();
    renderDecisionDock(state, activePacket());
  }
  updateProtoScalesOnly(state);
}

function bindEvents(): void {
  document.addEventListener("click", (event) => {
    const target = event.target as HTMLElement;
    const closest = (selector: string) => target.closest(selector) as HTMLElement | null;

    if (
      state.openPopover &&
      !target.closest(".popover") &&
      !target.closest("#sse-btn") &&
      !target.closest("#tools-btn") &&
      !target.closest("#shortcuts-btn")
    ) {
      state.openPopover = null;
      renderPopovers();
    }

    const pinLayer = closest(".pin-layer.is-armed");
    if (pinLayer && !target.closest(".pin-marker")) {
      const rect = pinLayer.getBoundingClientRect();
      const slot = pinLayer.dataset.slot === "p1" ? "p1" : "p2";
      const rel = slot === "p1" ? state.slotP1Rel : state.slotP2Rel;
      if (rel && rect.width > 0 && rect.height > 0) {
        const xPct = Math.min(98, Math.max(2, ((event.clientX - rect.left) / rect.width) * 100));
        const yPct = Math.min(98, Math.max(2, ((event.clientY - rect.top) / rect.height) * 100));
        openPinDraft(rel, { xPct, yPct, slot });
      }
      return;
    }

    if (closest("#sidebar-toggle")) {
      if (state.zenMode) state.zenMode = false;
      state.sidebarOpen = !state.sidebarOpen;
      renderChrome();
      updateProtoScalesOnly(state);
      return;
    }
    if (closest("#sidebar-backdrop")) {
      state.sidebarOpen = false;
      renderChrome();
      return;
    }
    if (closest("#back-all-btn")) {
      window.location.href = "/";
      return;
    }
    const clickedNavTab = resolveNavTabClickTarget(target);
    if (clickedNavTab) {
      setNavTab(clickedNavTab);
      return;
    }
    const issueToggle = closest("[data-toggle-issue]");
    if (issueToggle) {
      const id = issueToggle.dataset.toggleIssue!;
      state.expandedIssueId = state.expandedIssueId === id ? null : id;
      renderIssuesPane();
      if (state.expandedIssueId) void ensureIssueDetailLoaded(id);
      return;
    }
    if (closest("[data-reset-issue-filters]")) {
      state.issueFilters = createDefaultIssueFilters();
      state.expandedIssueId = null;
      renderIssuesPane();
      void collabLoader.ensureIssuesLoaded();
      return;
    }
    if (closest("[data-retry-issues]")) {
      void collabLoader.ensureIssuesLoaded(true);
      return;
    }
    if (closest("[data-retry-milestones]")) {
      void collabLoader.ensureMilestonesLoaded(true);
      return;
    }
    if (closest("[data-retry-bundle]")) {
      void ensureBundleManifest({
        state,
        pathname: window.location.pathname,
        force: true,
        onUpdate: () => renderStage(),
      });
      return;
    }
    const milestoneIssuesBtn = closest("[data-milestone-issues]");
    if (milestoneIssuesBtn && isCollabTabAllowed("issues")) {
      state.issueFilters = issueFiltersForMilestone(milestoneIssuesBtn.dataset.milestoneIssues!);
      setNavTab("issues");
      return;
    }
    if (closest("#sse-btn")) {
      setPopover("sse");
      return;
    }
    if (closest("#tools-btn")) {
      setPopover("tools");
      return;
    }
    if (closest("#shortcuts-btn")) {
      setPopover("shortcuts");
      return;
    }
    if (closest("#spotlight-btn")) {
      jumpNextPending();
      return;
    }
    if (closest("#theme-toggle-btn") || closest("[data-embed-theme-toggle]")) {
      state.theme = state.theme === "dark" ? "light" : "dark";
      applyThemePreference({ embedMode: state.embedMode, storage: localStore, theme: state.theme });
      renderChrome();
      return;
    }
    if (closest("[data-embed-locale-toggle]")) {
      state.locale = state.locale === "zh" ? "en" : "zh";
      renderAll();
      return;
    }
    if (closest("#dock-toggle-btn") || closest("#dock-rail")) {
      if (state.zenMode) state.zenMode = false;
      if (state.dockMode === "wide") {
        state.dockOpen = !state.dockOpen;
        renderChrome();
        placeDockShell(state);
        updateProtoScalesOnly(state);
      } else {
        setSheetOpen(!state.sheetOpen);
        renderChrome();
      }
      return;
    }
    if (closest("#dock-collapse-btn") || closest("#sheet-backdrop")) {
      if (state.dockMode === "wide") {
        state.dockOpen = false;
        renderChrome();
        placeDockShell(state);
        updateProtoScalesOnly(state);
      } else {
        setSheetOpen(false);
        renderChrome();
      }
      return;
    }
    if (closest("#bottom-open-btn")) {
      setSheetOpen(true);
      renderChrome();
      return;
    }
    if (closest("#bottom-copy-btn") || closest("#copy-orche-btn") || closest("[data-copy-orche]")) {
      void copyOrcheSummary();
      return;
    }
    if (closest("#copy-link-btn")) {
      void copyDeeplink();
      return;
    }
    if (closest("#zen-btn")) {
      state.zenMode = !state.zenMode;
      renderChrome();
      placeDockShell(state);
      updateProtoScalesOnly(state);
      return;
    }
    if (closest("#owner-decisions-btn")) {
      state.navTab = "review";
      state.stageView = "history";
      if (state.dockMode === "bottom") state.sidebarOpen = false;
      renderAll();
      return;
    }
    if (closest("[data-open-evidence-compare]")) {
      state.navTab = "review";
      state.stageView = "evidence";
      const pkt = activePacket();
      if (pkt?.files.some((f) => f.kind === "image" && f.relPath === state.activeFileRel)) {
        state.activeFileRel = "";
      }
      if (state.dockMode === "bottom") state.sidebarOpen = false;
      renderAll();
      return;
    }

    const localeBtn = closest("[data-set-locale]");
    if (localeBtn) {
      const next = localeBtn.dataset.setLocale as Locale;
      state.locale = next;
      applyLocalePreference({ embedMode: state.embedMode, storage: localStore, locale: next });
      renderAll();
      return;
    }
    const rootBtn = closest("[data-root]");
    if (rootBtn) {
      setPacketFilter({ root: rootBtn.dataset.root as RootFilter });
      renderSidebar(state, activePacket());
      return;
    }
    if (closest("[data-clear-search]")) {
      if (searchRafId !== null) {
        cancelAnimationFrame(searchRafId);
        searchRafId = null;
      }
      setPacketFilter({ search: "" });
      const searchInput = document.getElementById("search-input") as HTMLInputElement | null;
      if (searchInput) {
        searchInput.value = "";
        searchInput.focus();
      }
      renderSidebar(state, activePacket());
      return;
    }
    if (closest("#needs-decision-filter-btn")) {
      setPacketFilter({ pendingOnly: !state.pendingOnly });
      renderSidebar(state, activePacket());
      return;
    }
    if (closest("[data-load-more-packets]")) {
      state.sidebarVisibleCount += SIDEBAR_PAGE_SIZE;
      renderSidebar(state, activePacket());
      return;
    }
    const pktBtn = closest("[data-select-pkt]");
    if (pktBtn) {
      selectPacket(pktBtn.dataset.selectPkt!);
      return;
    }
    const fileBtn = closest("[data-select-file]");
    if (fileBtn) {
      const [bundleId, relPath] = splitPair(fileBtn.dataset.selectFile!);
      void selectFile(bundleId, relPath);
      return;
    }

    const splitBtn = closest("[data-split-mode]");
    if (splitBtn) {
      state.splitMode = splitBtn.dataset.splitMode as SplitMode;
      renderStage();
      if (state.splitMode === "doc-proto") void ensureSplitMarkdown(activePacket());
      return;
    }
    const protoRevBtn = closest("[data-proto-rev]");
    if (protoRevBtn) {
      const pkt = activePacket();
      if (pkt) {
        syncProtoSlotsForPacket(state, pkt, protoRevBtn.dataset.protoRev!);
        state.activeFileRel = protoRevBtn.dataset.protoRev!;
        state.navTab = "review";
        state.stageView = "proto";
        renderAll();
      }
      return;
    }
    const protoWidthBtn = closest("[data-proto-width]");
    if (protoWidthBtn) {
      const raw = protoWidthBtn.dataset.protoWidth!;
      state.protoWidth = (raw === "fit" ? "fit" : Number(raw) || 1440) as ProtoWidth;
      if (state.protoWidth === "fit") state.oneToOne = false;
      renderStage();
      return;
    }
    if (closest("[data-toggle-1to1]")) {
      state.oneToOne = !state.oneToOne;
      renderStage();
      return;
    }
    if (closest("[data-toggle-pin-arm]")) {
      state.pinModeArmed = !state.pinModeArmed;
      renderStage();
      return;
    }

    const evidModeBtn = closest("[data-evid-mode]");
    if (evidModeBtn) {
      state.evidMode = evidModeBtn.dataset.evidMode === "curtain" ? "curtain" : "sbs";
      renderStage();
      return;
    }
    const evidLeftBtn = closest("[data-evid-left]");
    if (evidLeftBtn) {
      state.evidLeftSlot = evidLeftBtn.dataset.evidLeft!;
      renderStage();
      return;
    }
    const evidCpBtn = closest("[data-evid-cp]");
    if (evidCpBtn) {
      state.activeCheckpoint = evidCpBtn.dataset.evidCp!;
      renderStage();
      return;
    }
    const evidScenarioNav = closest("[data-evid-scenario-prev], [data-evid-scenario-next]");
    if (evidScenarioNav) {
      const select = document.querySelector<HTMLSelectElement>("[data-evid-scenario-select]");
      if (select && select.options.length > 0) {
        const delta = evidScenarioNav.dataset.evidScenarioNext !== undefined ? 1 : -1;
        const next = (Math.max(0, select.selectedIndex) + delta + select.options.length) % select.options.length;
        state.evidScenario = select.options[next]!.value;
        renderStage();
      }
      return;
    }
    const evidCatBtn = closest("[data-evid-scenario-cat]");
    if (evidCatBtn) {
      state.evidScenarioCategory = evidCatBtn.dataset.evidScenarioCat as EvidenceScenarioCategory;
      state.evidScenario = null;
      renderStage();
      return;
    }

    if (closest("[data-sse-refresh]")) {
      void refreshFromServer();
      return;
    }
    if (closest("[data-sse-dismiss]")) {
      state.sseDirty = false;
      renderEventBanner();
      return;
    }
    if (closest("[data-sse-reconnect]")) {
      sseController?.reconnect();
      return;
    }

    const copyCmdBtn = closest("[data-copy-cmd]");
    if (copyCmdBtn) {
      void copyTextToClipboard(copyCmdBtn.dataset.copyCmd!).then((ok) => {
        showToast(ok ? t().commandCopied : t().copySelected);
      });
      return;
    }
    const planPathBtn = closest("[data-plan-path]");
    if (planPathBtn) {
      void copyTextToClipboard(planPathBtn.dataset.planPath!).then((ok) => {
        showToast(ok ? t().copied : t().copySelected);
      });
      return;
    }

    const openPinBtn = closest("[data-pin-open]");
    if (openPinBtn) {
      openPinDraft(openPinBtn.dataset.pinOpen!);
      return;
    }
    if (closest("[data-pin-cancel]")) {
      state.pinDraft = null;
      renderDecisionDock(state, activePacket());
      return;
    }
    if (closest("[data-pin-save]")) {
      savePinDraft();
      return;
    }
    const delPinBtn = closest("[data-del-pin]");
    if (delPinBtn) {
      const id = delPinBtn.dataset.delPin!;
      state.pins = removePin(sessionStore, id);
      state.pinAnchors.delete(id);
      const pkt = activePacket();
      renderDecisionDock(state, pkt);
      if (state.stageView === "proto" && state.navTab === "review") {
        renderProtoStage(state, pkt);
      }
      return;
    }
    if (closest("[data-clear-pins]")) {
      const pkt = activePacket();
      if (pkt) {
        for (const pin of filterPinsForPacket(state.pins, pkt)) {
          state.pins = removePin(sessionStore, pin.id);
          state.pinAnchors.delete(pin.id);
        }
      } else {
        state.pins = clearPins(sessionStore);
        state.pinAnchors.clear();
      }
      renderDecisionDock(state, pkt);
      if (state.stageView === "proto" && state.navTab === "review") {
        renderProtoStage(state, pkt);
      }
      return;
    }

    const scrollBtn = closest("[data-scroll-id]");
    if (scrollBtn) {
      const id = scrollBtn.dataset.scrollId;
      if (id) indexHeadingsIn($("doc-main")).get(id)?.scrollIntoView({ behavior: scrollBehavior(), block: "start" });
      return;
    }
    const viewLink = closest('.doc-body a[href^="/view/"]') as HTMLAnchorElement | null;
    if (viewLink) {
      event.preventDefault();
      const parsed = parseViewLinkHref(viewLink.getAttribute("href") ?? "", window.location.origin);
      if (parsed) void openViewLink(parsed.root, parsed.relPath, parsed.fragment);
      return;
    }
    if (closest("[data-adhoc-back]")) {
      state.adhocDoc = null;
      renderAll();
      return;
    }
    if (closest("[data-refusal-reset]")) {
      state.refusal = null;
      const pkt = activePacket();
      if (pkt) selectPacket(pkt.bundleId);
      else renderAll();
      return;
    }
    if (closest("[data-refusal-reload]")) {
      window.location.reload();
      return;
    }

    const confirmBtn = closest("[data-d-confirm]");
    if (confirmBtn) {
      void performDecision(confirmBtn.dataset.dConfirm!, "select");
      return;
    }
    const steeringBtn = closest("[data-d-steering]");
    if (steeringBtn) {
      const [id, action] = splitPair(steeringBtn.dataset.dSteering!);
      void performDecision(id, action, action);
      return;
    }
    const lockBtn = closest("[data-d-lock]");
    if (lockBtn) {
      const [id, action] = splitPair(lockBtn.dataset.dLock!);
      void performDecision(id, action);
      return;
    }
    const actionBtn = closest("[data-d-action]");
    if (actionBtn) {
      const [id, action] = splitPair(actionBtn.dataset.dAction!);
      void performDecision(id, action);
      return;
    }
    const reviseBtn = closest("[data-d-revise]");
    if (reviseBtn) {
      state.editing.add(reviseBtn.dataset.dRevise!);
      renderDecisionDock(state, activePacket());
      return;
    }
    const cancelBtn = closest("[data-d-cancel]");
    if (cancelBtn) {
      state.editing.delete(cancelBtn.dataset.dCancel!);
      renderDecisionDock(state, activePacket());
      return;
    }

    if (closest("#modal-close") || closest("#modal-close-2") || target.id === "modal-backdrop") {
      closeModal();
      return;
    }
    if (closest("#modal-copy")) {
      const area = $("modal-text") as HTMLTextAreaElement;
      void copyTextToClipboard(area.value).then((ok) => {
        showToast(ok ? t().copied : t().copySelected);
        if (!ok) {
          area.focus();
          area.select();
        }
      });
      return;
    }

    const zoomImageBtn = closest("[data-zoom-image]");
    if (zoomImageBtn && !target.closest(".curtain-shell")) {
      openLightbox(zoomImageBtn.dataset.zoomImage!, zoomImageBtn.getAttribute("alt") ?? "");
      return;
    }
    const img = target.closest(".md img, .evid-panel img, .single-image-card img") as HTMLImageElement | null;
    if (img && !target.closest(".curtain-shell")) {
      openLightbox(img.getAttribute("src") ?? img.src, img.alt);
      return;
    }
    if (closest("#lightbox-close-btn") || target.id === "lightbox" || target.id === "lightbox-stage") {
      closeLightbox();
      return;
    }
    const zoomBtn = closest("#lightbox-zoom [data-zoom]");
    if (zoomBtn) {
      const mode = zoomBtn.dataset.zoom!;
      $("lightbox-img-wrap").dataset.zoom = mode;
      for (const btn of document.querySelectorAll<HTMLButtonElement>("#lightbox-zoom button")) {
        const active = btn.dataset.zoom === mode;
        btn.setAttribute("aria-pressed", String(active));
        btn.classList.toggle("is-active", active);
      }
      return;
    }
  });

  document.addEventListener("input", (event) => {
    const el = event.target as HTMLInputElement | HTMLTextAreaElement;
    if (el.dataset.issueFilter === "query") {
      state.issueFilters = { ...state.issueFilters, query: el.value };
      if ((event as InputEvent).isComposing === true) return;
      clearTimeout(issueSearchTimer);
      issueSearchTimer = setTimeout(() => {
        issueSearchTimer = undefined;
        renderIssuesPane();
      }, 32);
    } else if (el.id === "search-input") {
      setPacketFilter({ search: el.value });
      if ((event as InputEvent).isComposing === true) return;
      if (searchRafId === null) {
        searchRafId = requestAnimationFrame(() => {
          searchRafId = null;
          renderSidebar(state, activePacket());
        });
      }
    } else if (el.dataset.dNote) {
      state.draftNote.set(el.dataset.dNote, el.value);
      if (el instanceof HTMLTextAreaElement) autoGrowTextarea(el);
    } else if (el.dataset.evidScenarioSearch !== undefined) {
      const caret = el.selectionStart;
      state.evidScenarioQuery = el.value;
      if ((event as InputEvent).isComposing === true) return;
      if (evidSearchRafId !== null) cancelAnimationFrame(evidSearchRafId);
      evidSearchRafId = requestAnimationFrame(() => {
        evidSearchRafId = null;
        renderStage();
        const next = document.querySelector<HTMLInputElement>("[data-evid-scenario-search]");
        if (next) {
          next.focus();
          if (caret !== null) next.setSelectionRange(caret, caret);
        }
      });
    } else if (el.id === "pin-text-input" && state.pinDraft) {
      state.pinDraft.text = el.value;
      if (el instanceof HTMLTextAreaElement) autoGrowTextarea(el);
    } else if (el.dataset.curtainRange !== undefined) {
      const shell = document.querySelector<HTMLElement>("[data-curtain-shell]");
      const pct = Number(el.value);
      state.curtainPct = pct;
      shell?.style.setProperty("--curtain", `${pct}%`);
      const readout = document.querySelector<HTMLElement>("[data-curtain-readout]");
      if (readout) readout.textContent = `${Math.round(pct)}%`;
    }
  });

  document.addEventListener("compositionend", (event) => {
    const el = event.target as HTMLElement | null;
    if (!el) return;
    if (el.id === "search-input") {
      setPacketFilter({ search: (el as HTMLInputElement).value });
      if (searchRafId !== null) {
        cancelAnimationFrame(searchRafId);
        searchRafId = null;
      }
      renderSidebar(state, activePacket());
      return;
    }
    if (el.dataset?.issueFilter === "query") {
      state.issueFilters = { ...state.issueFilters, query: (el as HTMLInputElement).value };
      clearTimeout(issueSearchTimer);
      issueSearchTimer = undefined;
      renderIssuesPane();
      return;
    }
    if (el.dataset?.evidScenarioSearch === undefined) return;
    const input = el as HTMLInputElement;
    const caret = input.selectionStart;
    state.evidScenarioQuery = input.value;
    if (evidSearchRafId !== null) {
      cancelAnimationFrame(evidSearchRafId);
      evidSearchRafId = null;
    }
    renderStage();
    const next = document.querySelector<HTMLInputElement>("[data-evid-scenario-search]");
    if (next) {
      next.focus();
      const pos = caret ?? next.value.length;
      next.setSelectionRange(pos, pos);
    }
  });

  document.addEventListener("change", (event) => {
    const el = event.target as HTMLInputElement | HTMLSelectElement;
    if (el.dataset.issueFilter && el.dataset.issueFilter !== "query") {
      const key = el.dataset.issueFilter;
      state.issueFilters = { ...state.issueFilters, [key]: el.value };
      renderIssuesPane();
      if (key === "disposition" || key === "severity") void collabLoader.ensureIssuesLoaded();
      return;
    }
    if (el.id === "split-doc-select") {
      state.splitDocRel = el.value;
      void ensureSplitMarkdown(activePacket());
      return;
    }
    if (el.dataset.dPick) {
      const [id, optId] = splitPair(el.dataset.dPick);
      state.selectedOption.set(id, optId);
      return;
    }
    if (el.dataset.evidAttempt !== undefined) {
      state.evidAttempts.set(el.dataset.evidAttempt, el.value);
      renderStage();
      return;
    }
    if (el.dataset.evidScenarioSelect !== undefined) {
      state.evidScenario = el.value;
      renderStage();
      return;
    }
    if (el.dataset.autoRefresh !== undefined) {
      state.autoRefresh = (el as HTMLInputElement).checked;
      localStore.setItem(AUTO_REFRESH_KEY, state.autoRefresh ? "1" : "0");
      if (state.autoRefresh && state.sseDirty) void refreshFromServer();
    }
  });

  $("sidebar").addEventListener(
    "toggle",
    (event) => {
      const details = event.target as HTMLDetailsElement | null;
      const bundleId = details?.dataset?.processFiles;
      if (!details || !bundleId || !details.isConnected) return;
      if (details.open) state.processGroupsOpen.add(bundleId);
      else state.processGroupsOpen.delete(bundleId);
      details.dataset.renderedOpen = String(details.open);
    },
    true,
  );

  $("doc-main").addEventListener("scroll", scheduleTocScrollspy, { passive: true });

  document.addEventListener("pointerdown", (event) => {
    if (!(event.target as HTMLElement).closest("[data-curtain-handle]")) return;
    curtainDragging = true;
    pendingCurtainX = event.clientX;
    curtainShellEl = document.querySelector<HTMLElement>("[data-curtain-shell]");
    curtainReadoutEl = document.querySelector<HTMLElement>("[data-curtain-readout]");
    curtainRect = curtainShellEl?.getBoundingClientRect() ?? null;
    event.preventDefault();
    applyCurtainFromCachedRect(event.clientX);
  });
  window.addEventListener("pointermove", (event) => {
    if (!curtainDragging) return;
    pendingCurtainX = event.clientX;
    if (curtainRafId !== null) return;
    curtainRafId = requestAnimationFrame(() => {
      curtainRafId = null;
      if (curtainDragging && pendingCurtainX !== null) applyCurtainFromCachedRect(pendingCurtainX);
    });
  });
  const resetCurtainDrag = () => {
    curtainDragging = false;
    pendingCurtainX = null;
    curtainShellEl = null;
    curtainReadoutEl = null;
    curtainRect = null;
  };
  window.addEventListener("pointerup", (event) => {
    if (curtainRafId !== null) {
      cancelAnimationFrame(curtainRafId);
      curtainRafId = null;
    }
    if (curtainDragging) {
      applyCurtainFromCachedRect(pendingCurtainX ?? event.clientX);
    }
    resetCurtainDrag();
  });
  window.addEventListener("pointercancel", () => {
    if (curtainRafId !== null) {
      cancelAnimationFrame(curtainRafId);
      curtainRafId = null;
    }
    resetCurtainDrag();
  });

  document.addEventListener("keydown", (event) => {
    if (!$("modal-layer").hidden) {
      trapFocus($("modal-layer"), event);
    } else if (!$("lightbox").hidden) {
      trapFocus($("lightbox"), event);
    } else if (!$("sheet-layer").hidden) {
      trapFocus($("sheet-panel"), event);
    }

    if ((event.metaKey || event.ctrlKey) && event.key === "Enter") {
      const el = event.target as HTMLElement | null;
      if (el?.id === "pin-text-input") {
        event.preventDefault();
        savePinDraft();
        return;
      }
      const decisionId = el?.dataset?.decisionTextarea;
      if (decisionId) {
        event.preventDefault();
        const decision = state.decisions.find((d) => d.id === decisionId);
        if (!decision) return;
        if (decision.kind === "choice") {
          void performDecision(decisionId, "select");
          return;
        }
        const firstAction = document
          .getElementById(`dcard-${decisionId}`)
          ?.querySelector<HTMLButtonElement>(".dcard-actions button:not([disabled])");
        firstAction?.focus();
        showToast(t().actionSubmitHint);
        return;
      }
    }

    if (event.key === "Escape") {
      if (state.pinModeArmed) {
        state.pinModeArmed = false;
        renderStage();
        return;
      }
      if (state.pinDraft) {
        state.pinDraft = null;
        renderDecisionDock(state, activePacket());
        return;
      }
      if (!$("lightbox").hidden) {
        closeLightbox();
        return;
      }
      if (!$("modal-layer").hidden) {
        closeModal();
        return;
      }
      if (state.openPopover) {
        state.openPopover = null;
        renderPopovers();
        return;
      }
      if (state.sheetOpen) {
        setSheetOpen(false);
        renderChrome();
        return;
      }
      if (state.dockMode === "bottom" && state.sidebarOpen) {
        state.sidebarOpen = false;
        renderChrome();
        return;
      }
      if (state.zenMode) {
        state.zenMode = false;
        renderChrome();
        placeDockShell(state);
        updateProtoScalesOnly(state);
        return;
      }
      if (state.editing.size > 0) {
        state.editing.clear();
        renderDecisionDock(state, activePacket());
      }
      return;
    }

    const tag = (event.target as HTMLElement | null)?.tagName;
    if (tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT") return;
    if (event.metaKey || event.ctrlKey || event.altKey) return;
    const key = event.key.toLowerCase();
    if (key === "n") {
      event.preventDefault();
      jumpNextPending();
    } else if (key === "/" && !inFocusedMode() && state.navTab === "review") {
      event.preventDefault();
      if (state.dockMode === "bottom") {
        state.sidebarOpen = true;
        renderChrome();
      }
      ($("search-input") as HTMLInputElement).focus();
    } else if ((key === "j" || key === "k") && !inFocusedMode() && state.navTab === "review") {
      const inbox = buildPendingInboxItems(
        state.packets,
        state.decisions,
        state.receipts,
        state.apiMode,
        state.serverPending,
      );
      const filtered = filterPackets(
        inbox.map((item) => ({ ...item.packet, pendingCount: item.stats.pending })),
        state,
      );
      if (filtered.length === 0) return;
      event.preventDefault();
      const next = adjacentFilteredPacket(filtered, activePacket()?.bundleId ?? null, key === "j" ? 1 : -1);
      if (next) selectPacket(next.bundleId);
    }
  });
}

function applyInitialTargetResolution(parsedLoc: ParsedDeeplinkLocation): void {
  state.route = parsedLoc.route;
  state.focusedDecisionId = null;

  let targetPacket: PacketItem | undefined;
  let routeFile: string | null = null;
  const scope = state.scope;
  if (scope.mode === "target") {
    targetPacket = state.packets.find((p) => p.bundleId === scope.bundleId) ?? state.packets[0];
  } else if (parsedLoc.route !== null) {
    const resolved = resolveDeeplinkPacket(state.packets, parsedLoc.route, parsedLoc.file);
    if (!resolved) {
      const dict = t();
      state.activePacketId = "";
      state.activeFileRel = "";
      state.refusal = {
        status: 404,
        code: "view.target-not-found" as ViewRefusal["code"],
        path: buildCanonicalPacketPath(parsedLoc.route),
        reason: dict.targetNotFoundReason,
        recovery: parsedLoc.scopeLocked ? dict.targetNotFoundLockedRecovery : dict.targetNotFoundRecovery,
      };
      return;
    }
    targetPacket = resolved.packet;
    routeFile = resolved.file;
  } else {
    targetPacket = state.packets[0];
  }

  if (!targetPacket) {
    state.activePacketId = "";
    state.activeFileRel = "";
    return;
  }

  state.activePacketId = targetPacket.bundleId;
  const scopeFile = state.scope.mode === "target" ? state.scope.file : undefined;
  const explicitFile =
    matchPacketFile(targetPacket, routeFile ?? parsedLoc.file) ?? matchPacketFile(targetPacket, scopeFile);
  bundleFileExplicitlySelected = explicitFile !== undefined;
  const chosen = explicitFile ?? pickArtifactFirstFile(targetPacket);
  if (chosen) {
    state.activeFileRel = chosen.relPath;
    if (chosen.kind === "prototype") {
      state.stageView = "proto";
      syncProtoSlotsForPacket(state, targetPacket, chosen.relPath);
    } else if (chosen.kind === "image") {
      state.stageView = "evidence";
    } else if (chosen.kind === "report") {
      state.stageView = "report";
    } else {
      state.stageView = "markdown";
    }
  } else {
    state.activeFileRel = "";
    state.stageView = hasPairedEvidence(targetPacket) ? "evidence" : "history";
  }

  if (parsedLoc.decision) {
    const matched = state.decisions.find(
      (d) =>
        d.bundleId === targetPacket!.bundleId &&
        (d.decisionKey === parsedLoc.decision || d.id === parsedLoc.decision),
    );
    if (matched) {
      state.focusedDecisionId = matched.id;
      state.lastSpotlightId = matched.id;
    }
  }
}

async function boot(): Promise<void> {
  const prefersDark =
    typeof window.matchMedia === "function"
      ? window.matchMedia("(prefers-color-scheme: dark)").matches
      : false;
  const loc = window.location;
  const dataset = document.documentElement.dataset;
  const embedBoot = resolveEmbedBoot({
    search: loc.search,
    dataset,
    savedTheme: localStore.getItem(THEME_STORAGE_KEY),
    savedLocale: localStore.getItem(LOCALE_STORAGE_KEY),
    prefersDark,
    autoLocale: navigator.language || "en",
  });
  state.locale = embedBoot.locale;
  state.theme = embedBoot.theme;
  state.embedMode = embedBoot.embedMode;
  document.documentElement.dataset.msTheme = state.theme;
  document.documentElement.lang = state.locale === "zh" ? "zh-CN" : "en";
  document.documentElement.dataset.msLang = state.locale;
  state.autoRefresh = localStore.getItem(AUTO_REFRESH_KEY) === "1";
  state.lockedScope = loc.pathname.startsWith("/p/") || dataset.msLocked === "1";
  const parsedLoc = parseDeeplinkLocation(loc.pathname, loc.search);
  applyBootScopeLock(state, loc.pathname, loc.search);
  if (window.history?.replaceState) {
    const cleaned = stripTokenFromSearch(loc.pathname, loc.search, loc.hash ?? "");
    if (cleaned !== null) window.history.replaceState(null, "", cleaned);
  }

  bindEvents();
  applyResponsiveMode(window.innerWidth || 1440);
  renderChrome();

  const scheduleResizeMode = (width: number) => {
    pendingResizeWidth = width;
    if (resizeRafId !== null) return;
    resizeRafId = requestAnimationFrame(() => {
      resizeRafId = null;
      applyResponsiveMode(pendingResizeWidth);
    });
  };
  if (typeof ResizeObserver !== "undefined") {
    const observer = new ResizeObserver((entries) => {
      const width = entries[0]?.contentRect?.width ?? window.innerWidth;
      scheduleResizeMode(width);
    });
    observer.observe($("workbench"));
  } else {
    window.addEventListener("resize", () => scheduleResizeMode(window.innerWidth));
  }

  const [pOutcome, dOutcome] = await Promise.all([bootPackets(), loadDecisions()]);
  if (pOutcome.kind === "error") {
    state.packets = [];
    state.decisions = [];
    state.refusal = pOutcome.refusal;
  } else {
    state.packets = pOutcome.packets;
    state.apiMode = true;
    state.readOnly = pOutcome.readOnly;
    state.scope = pOutcome.scope;
    state.capabilities = pOutcome.capabilities;
    void ensureBundleManifest({
      state,
      pathname: window.location.pathname,
      onUpdate: () => renderStage(),
    });
    if (dOutcome.ok) {
      state.decisions = dOutcome.all;
      state.serverPending = new Set(dOutcome.pending.map((d) => d.id));
      if (dOutcome.readOnly !== undefined) state.readOnly = dOutcome.readOnly;
      if (dOutcome.records) {
        state.records = dOutcome.records;
        rebuildReceipts(state.records);
      }
    }
    applyInitialTargetResolution(parsedLoc);
  }

  renderAll();

  const pkt = activePacket();
  if (pkt && !state.refusal) {
    if (state.stageView === "markdown" && state.activeFileRel) {
      await ensureDocLoaded(pkt, state.activeFileRel);
    }
    if (state.stageView === "proto" && state.splitMode === "doc-proto") {
      await ensureSplitMarkdown(pkt);
    }
  }

  if (state.apiMode) {
    sseController = connectEvents({
      onOpen: () => {
        state.sseConnected = true;
        renderChrome();
      },
      onError: () => {
        state.sseConnected = false;
        state.sseDisconnectedOnce = true;
        renderChrome();
      },
      onUpdate: () => {
        state.sseDirty = true;
        state.sseLastEventAt = new Date().toLocaleTimeString();
        renderChrome();
        if (state.autoRefresh) {
          clearTimeout(refreshTimer);
          refreshTimer = setTimeout(() => void refreshFromServer(), 350);
        }
      },
      onOwnerDecision: () => {
        if (shouldSuppressSseEvent("owner-decision", selfWriteWindow, Date.now())) return;
        state.sseDirty = true;
        state.sseLastEventAt = new Date().toLocaleTimeString();
        renderChrome();
        if (state.autoRefresh) {
          clearTimeout(refreshTimer);
          refreshTimer = setTimeout(() => void refreshFromServer(), 350);
        }
      },
    });
  }
}

void boot();
