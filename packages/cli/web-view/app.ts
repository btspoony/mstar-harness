import type {
  OwnerDecisionRecord,
  ViewDecisionOption,
  ViewEvidenceSummary,
  ViewPendingDecision,
  ViewRefusal,
  ViewRenderedDocument,
  ViewRoot,
  ViewTocEntry,
} from "../../engine/src/domains/view/types";
import {
  dictionaries,
  formatCount,
  formatEvidenceEnum,
  localizeDecision,
  resolveSessionLocale,
  saveLocale,
  type Locale,
} from "./locale";
import {
  DEFAULT_PROTO_WIDTH,
  PROTO_VIEWPORT_PRESETS,
  SIDEBAR_PAGE_SIZE,
  VIEWPORT_PRESETS,
  addPin,
  adjacentFilteredPacket,
  applyPacketFilterChange,
  bootFailureRefusal,
  buildCanonicalPacketPath,
  clearPins,
  evidenceVerdictClass,
  filterPackets,
  groupPacketFiles,
  isFocusedTargetMode,
  loadPins,
  matchPacketFile,
  nextPendingDecision,
  packetDecisionSignal,
  packetFileLabels,
  packetFilterForTarget,
  parseDeeplinkLocation,
  parsePacketsResponse,
  protoFrameWidth,
  reconcileViewRefresh,
  removePin,
  shouldShowBackToAll,
  sidebarVisibleWindow,
  stripTokenFromSearch,
  visibleCountIncludingTarget,
  type ClientPacket,
  type ClientViewFile,
  type DeeplinkRoute,
  type PacketFilter,
  type ParsedDeeplinkLocation,
  type ProtoWidth,
  type ReviewPin,
  type ViewScope,
} from "./state";
import {
  applyDecisionRefresh,
  buildSandboxUrl,
  clampCurtainPosition,
  parseViewLinkHref,
  pinTargetBelongsToFile,
  sortPrototypeRevisions,
} from "./prototype";
import { captureAttemptKey, pairEvidenceCaptures, parseEvidenceCapturePath } from "./evidence";
import {
  createSelfWriteWindow,
  decisionListsFromResponse,
  isDecisionDecided,
  isReceiptStale,
  priorActiveRecordId,
  selectActiveReceipt,
  shouldSuppressSseEvent,
  supersedeDecision,
  systemDecisionLabels,
} from "./decisions";
import { buildQuickNotes } from "./quick-notes";

type PacketItem = ClientPacket;
type DecisionItem = ViewPendingDecision & { id: string; rationale?: string };
type KeyValueStore = { getItem(key: string): string | null; setItem(key: string, value: string): void };
type Receipt = {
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
type EvidenceCapture = { checkpoint: string; scenario: string; relPath: string; attempt?: string };

type RootFilter = PacketFilter["root"];

const THEME_KEY = "mstar-view-theme";
const AUTO_REFRESH_KEY = "mstar-view-auto-refresh";
const SELF_WRITE_WINDOW_MS = 2_000;
const selfWriteWindow = createSelfWriteWindow(SELF_WRITE_WINDOW_MS);

const EXTRA: Record<Locale, Record<string, string>> = {
  zh: {
    choiceKindLabel: "选项决策",
    splitView: "分屏视图",
    splitDocPane: "契约文档",
    prototypePane: "原型预览",
    protoViewport: "原型视口宽度",
    protoSwitch: "原型版本切换",
    noPrototypeDoc: "当前 packet 没有可并排的 Markdown 文档。",
    compareTitle: "Base vs CP 图像对比",
    sideBySide: "并排对比",
    curtainMode: "滑帘对比",
    checkpointLabel: "检查点",
    baseLabel: "基线 Base",
    missingObservation: "该检查点暂无采集截图",
    zoomImage: "放大查看",
    curtainDrag: "拖动滑帘对比 Base 与检查点截图",
    sseLive: "实时更新",
    sseConnected: "已连接文件监听",
    sseOffline: "事件流未连接",
    sseWatching: "Agent 写入新版本时在此提示，不自动打断阅读",
    sseAutoRefresh: "自动刷新（保留阅读位置）",
    sseChanged: "检测到文件变更（可能有新版本原型或证据）",
    sseRefreshNow: "立即刷新",
    sseDismiss: "忽略",
    reopenPlan: "重开计划",
    staleNotice: "目标版本已更新（{from} → {to}），请重新确认",
    planPointerHint: "根外只读指针",
    refusalTitle: "请求被安全策略拒绝",
    refusalReason: "原因",
    bootFailed: "连接失败",
    backToPacket: "返回 Packet",
    reloadPage: "重新加载会话",
    readOnlyMode: "只读模式",
    readOnlyHint: "服务端处于只读模式，提交已锁定；决策摘要仍可复制",
    backToDoc: "返回当前文档",
    viewUpdated: "已刷新视图，阅读位置与原型状态已保留",
    outOfScopeLink: "已锁定在当前审查包，无法跳转到其他审查包",
  },
  en: {
    choiceKindLabel: "Option choice",
    splitView: "Split View",
    splitDocPane: "Contract document",
    prototypePane: "Prototype preview",
    protoViewport: "Prototype viewport width",
    protoSwitch: "Prototype revision switcher",
    noPrototypeDoc: "This packet has no Markdown document to show beside the prototype.",
    compareTitle: "Base vs CP Capture Comparison",
    sideBySide: "Side-by-Side",
    curtainMode: "Curtain Slider",
    checkpointLabel: "Checkpoint",
    baseLabel: "Base",
    missingObservation: "No capture for this checkpoint",
    zoomImage: "Zoom image",
    curtainDrag: "Drag to compare Base and checkpoint capture",
    sseLive: "Live updates",
    sseConnected: "Watching for file changes",
    sseOffline: "Event stream disconnected",
    sseWatching: "New agent revisions appear here without interrupting reading",
    sseAutoRefresh: "Auto-refresh (preserve reading state)",
    sseChanged: "Files changed on disk (new prototype or evidence may be ready)",
    sseRefreshNow: "Refresh now",
    sseDismiss: "Dismiss",
    reopenPlan: "Reopen plan",
    staleNotice: "Target revision advanced ({from} → {to}); please confirm again",
    planPointerHint: "Out-of-root read-only pointer",
    refusalTitle: "Request refused by security policy",
    refusalReason: "Reason",
    bootFailed: "Connection failed",
    backToPacket: "Back to packet",
    reloadPage: "Reload session",
    readOnlyMode: "Read-only mode",
    readOnlyHint: "Server is read-only; submissions are locked while Copy Summary stays available",
    backToDoc: "Back to current document",
    viewUpdated: "Refreshed while preserving reading position and prototype state",
    outOfScopeLink: "Locked to the current packet; cannot navigate to another packet",
  },
};

function xt(key: string): string {
  return EXTRA[state.locale][key] ?? t()[key] ?? key;
}

function actionDisplayLabel(action: string): string {
  const labels = t();
  switch (action) {
    case "approve":
      return labels.approve;
    case "request-changes":
      return labels.requestChanges;
    case "select":
      return labels.confirmChoice;
    case "lock-direction":
      return systemDecisionLabels(state.locale, "lock").primaryActionLabel;
    case "request-revision":
      return systemDecisionLabels(state.locale, "lock").secondaryActionLabel;
    case "fix-reverify":
      return systemDecisionLabels(state.locale, "steering").primaryActionLabel;
    case "owner-waive":
      return systemDecisionLabels(state.locale, "steering").secondaryActionLabel;
    case "reopen-plan":
      return xt("reopenPlan");
    default:
      return action;
  }
}

function createMemoryFallback() {
  const map = new Map<string, string>();
  return {
    getItem: (key: string) => map.get(key) ?? null,
    setItem: (key: string, value: string) => void map.set(key, value),
  };
}

function safeStorage(candidate: () => Storage): KeyValueStore {
  try {
    const storage = candidate();
    const probe = "__ms_probe__";
    storage.setItem(probe, "1");
    storage.removeItem(probe);
    return storage;
  } catch {
    return createMemoryFallback();
  }
}

const localStore = safeStorage(() => window.localStorage);
const sessionStore = safeStorage(() => window.sessionStorage);

const esc = (value: unknown): string =>
  String(value ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");

function fileBasename(relPath: string): string {
  const parts = relPath.split("/");
  return parts[parts.length - 1] || relPath;
}

function fileRevisionBadge(item: ClientViewFile): string | null {
  if (!item.revision) return null;
  const match = /(?:^|[-_.\s])p(\d+)$/i.exec(item.revision);
  if (match) return `p${Number(match[1])}`;
  const stem = fileBasename(item.relPath).replace(/\.[^.]+$/, "");
  return item.revision === stem ? null : item.revision;
}

const CHECKOUT_DOC: ViewRenderedDocument = {
  frontmatter: { goal: "G2", revision: "r3", prototype: "p2" },
  toc: [
    { id: "goals", text: "Goals & Non-goals", depth: 2 },
    { id: "acceptance", text: "Acceptance matrix", depth: 2 },
    { id: "constraints", text: "Constraints", depth: 2 },
  ],
  links: [],
  html: `<h1>Checkout Flow Goal Contract</h1>
<p>Owner-confirmed baseline <code>r3</code> with prototype <code>p2</code>. Bilingual chrome, authored decisions verbatim.</p>
<h2 id="goals">Goals &amp; Non-goals</h2>
<blockquote>Single-page checkout with express payment above the fold and inline promo recalculation.</blockquote>
<ul><li>Mobile 390px sticky CTA keeps 24px clearance from the promo input.</li><li>Prototype comparisons stay offline with zero CDN requests.</li></ul>
<h2 id="acceptance">Acceptance matrix</h2>
<div class="table-wrap"><table><thead><tr><th>Check</th><th>Viewport</th><th>Target</th></tr></thead><tbody>
<tr><td>CTA clearance</td><td>390px</td><td>24px</td></tr>
<tr><td>Sidebar layout</td><td>768px</td><td>Compact sidebar</td></tr>
<tr><td>3-column workbench</td><td>1440px</td><td>Full</td></tr></tbody></table></div>
<h2 id="constraints">Constraints</h2>
<pre><code>mstar view --bind tailscale --port 4173</code></pre>
<p><img src="data:image/svg+xml;base64,PHN2ZyB4bWxucz0iaHR0cDovL3d3dy53My5vcmcvMjAwMC9zdmciIHdpZHRoPSI4MDAiIGhlaWdodD0iMzYwIiB2aWV3Qm94PSIwIDAgODAwIDM2MCI+PHJlY3Qgd2lkdGg9IjgwMCIgaGVpZ2h0PSIzNjAiIGZpbGw9IiNlZWYyZjgiLz48cmVjdCB4PSIyNCIgeT0iMjQiIHdpZHRoPSI3NTIiIGhlaWdodD0iNDQiIHJ4PSI2IiBmaWxsPSIjZmZmZmZmIiBzdHJva2U9IiNjY2QwZDciLz48cmVjdCB4PSIyNCIgeT0iODQiIHdpZHRoPSIyMDAiIGhlaWdodD0iMjUwIiByeD0iNiIgZmlsbD0iI2ZmZmZmZiIgc3Ryb2tlPSIjY2NkMGQ3Ii8+PHJlY3QgeD0iMjQwIiB5PSI4NCIgd2lkdGg9IjUzNiIgaGVpZ2h0PSIyNTAiIHJ4PSI2IiBmaWxsPSIjZmZmZmZmIiBzdHJva2U9IiNjY2QwZDciLz48cmVjdCB4PSIyNCIgeT0iMjUwIiB3aWR0aD0iMjAwIiBoZWlnaHQ9IjE0IiByeD0iNCIgZmlsbD0iIzJmNmZlZCIvPjx0ZXh0IHg9IjQ4IiB5PSI1MiIgZm9udC1mYW1pbHk9InNhbnMtc2VyaWYiIGZvbnQtc2l6ZT0iMTYiIGZpbGw9IiMxOTFjMjAiPkNoZWNrb3V0IHAyIG9mZmxpbmUgcHJldmlldzwvdGV4dD48L3N2Zz4=" alt="Checkout layout preview (click to zoom)" /></p>`,
};

const DIGEST_DOC: ViewRenderedDocument = {
  frontmatter: { verdict: "needs-attention", cadence: "async-sidecar", base_sha: "4e8a91c" },
  toc: [{ id: "matrix", text: "Checkpoint Matrix", depth: 2 }],
  links: [],
  html: `<h1>Verification Digest</h1>
<p>Async sidecar verification of checkout captures. See <strong>CP1</strong> results below.</p>
<h2 id="matrix">Checkpoint Matrix</h2>
<div class="table-wrap"><table><thead><tr><th>Check</th><th>Base</th><th>CP1</th><th>Result</th></tr></thead><tbody>
<tr><td>Express pay above fold</td><td>Missing</td><td>Present</td><td>Pass</td></tr>
<tr><td>Sticky CTA clearance @ 390px</td><td>Overlap</td><td>12px overlap</td><td>memo-001</td></tr></tbody></table></div>`,
};

function makeFixturePackets(): PacketItem[] {
  return [
    {
      root: "notes",
      bundleId: "checkout",
      title: "Checkout Flow Redesign",
      relPath: "2026-12-23/checkout",
      pendingCount: 2,
      files: [
        { relPath: "2026-12-23/checkout/goal-contract.md", kind: "markdown" },
        { relPath: "2026-12-23/checkout/notes.md", kind: "markdown" },
        { relPath: "2026-12-23/checkout/prototypes/p1.html", kind: "prototype", revision: "p1", sandboxCapability: "fixture-checkout" },
        { relPath: "2026-12-23/checkout/prototypes/p2.html", kind: "prototype", revision: "p2", sandboxCapability: "fixture-checkout" },
      ],
    },
    {
      root: "iterations",
      bundleId: "billing",
      title: "Billing Invoice Stack",
      relPath: "iter-billing",
      pendingCount: 0,
      files: [{ relPath: "iter-billing/goal-contract.md", kind: "markdown" }],
    },
    {
      root: "evidence",
      bundleId: "verify-checkout",
      title: "Checkout UI Verify Pack",
      relPath: "verify-ui",
      evidence: {
        verdict: "needs-attention",
        verificationSurface: "browser",
        verificationCadence: "async-sidecar",
        baseSha: "4e8a91c",
        checkpoints: ["CP1", "CP2"],
        goalContractRevision: "r3",
        prototypeRevision: "p2",
        planPath: "plans/20261223-checkout-ui.md",
      },
      pendingCount: 1,
      files: [
        { relPath: "verify-ui/digest.md", kind: "markdown" },
        { relPath: "verify-ui/captures/base/cta-390.png", kind: "image" },
        { relPath: "verify-ui/captures/cp1/cta-390.png", kind: "image" },
        { relPath: "verify-ui/captures/cp2/cta-390.png", kind: "image" },
      ],
    },
  ];
}

function makeFixtureDecisions(): DecisionItem[] {
  return [
    {
      id: "D1",
      bundleId: "checkout",
      decisionKey: "decision-approve-p2",
      targetRevision: "p2",
      kind: "approval",
      title: "确认 p2 原型方向？ / Approve p2 checkout direction?",
      prompt:
        "p2 已修复首屏快捷支付入口，390px 下仍有一处吸底遮挡。请确认是否接受 p2 作为进入证据采集的基线（原文不翻译）。\nConfirm whether p2 may enter verification.",
      rationale: "Owner note: 保留英文与中文混合原文 — keep both lines verbatim.",
      options: [],
    },
    {
      id: "D2",
      bundleId: "checkout",
      decisionKey: "decision-layout",
      targetRevision: "r3",
      kind: "choice",
      title: "确认结算页吸底按钮方案？",
      prompt: "移动端 390px 下吸底按钮遮挡了优惠码输入框，请选择处理方案（保留原文，不翻译）。",
      rationale: "选择依据：转化漏斗第 2 步流失率最高；Next: 复核 p3。",
      options: [
        { id: "opt-a", label: "保留两段式结算（推荐）\n理由：改动最小，仅抬高 footer 24px", recommended: true },
        { id: "opt-b", label: "Keep single-page express checkout — rationale: fewer clicks", recommended: false },
      ],
    },
    {
      id: "D4",
      bundleId: "verify-checkout",
      decisionKey: "memo-001",
      targetRevision: "p2",
      kind: "steering",
      title: "CP1 memo-001 方向裁决",
      prompt: "CP1 实测吸底 CTA 仍遮挡 12px。记录方向决策后，agent 将据此产出 p3 并重新采集 CP2。",
      rationale: "原 memo-001 结论：Fix clearance to 24px and reverify CP2.",
      options: [
        { id: "memo-001", label: "fix-clearance-24px — 按 24px 间隙修复并重新验证 CP2", recommended: true },
        { id: "accept-base", label: "keep-as-is — 保留 p2 现状进入下一轮", recommended: false },
      ],
    },
  ];
}

function fixtureDocFor(file: ClientViewFile): ViewRenderedDocument {
  if (file.relPath.includes("digest")) return DIGEST_DOC;
  return {
    ...CHECKOUT_DOC,
    frontmatter: { ...CHECKOUT_DOC.frontmatter, file: file.relPath },
  };
}

type ViewState = {
  locale: Locale;
  theme: string;
  packets: PacketItem[];
  decisions: DecisionItem[];
  docs: Map<string, ViewRenderedDocument>;
  loadingDoc: boolean;
  loadError: string | null;
  refusal: ViewRefusal | null;
  activePacketId: string;
  activeFileRel: string;
  mainView: "quick" | "full";
  root: RootFilter;
  pendingOnly: boolean;
  search: string;
  sidebarVisibleCount: number;
  processGroupsOpen: Set<string>;
  focusedDecisionId: string | null;
  lastSpotlightId: string | null;
  editing: Set<string>;
  selectedOption: Map<string, string>;
  draftNote: Map<string, string>;
  receipts: Receipt[];
  pins: ReviewPin[];
  drawerOpen: boolean;
  drawerTab: "decisions" | "pins";
  pinDraftTarget: string | null;
  apiMode: boolean;
  device: string;
  navOpen: boolean;
  activeRevision: string | null;
  protoWidth: ProtoWidth;
  splitView: boolean;
  evidMode: "sbs" | "curtain";
  evidLeftSlot: string | null;
  activeCheckpoint: string | null;
  evidAttempts: Map<string, string>;
  curtainPct: number;
  evidScenario: string | null;
  sseDirty: boolean;
  sseConnected: boolean;
  autoRefresh: boolean;
  readOnly: boolean;
  records: OwnerDecisionRecord[];
  serverPending: Set<string>;
  submitting: Set<string>;
  adhocDoc: { root: ViewRoot; relPath: string; doc: ViewRenderedDocument } | null;
  scope: ViewScope;
  route: DeeplinkRoute | null;
  scopeLocked: boolean;
  copyLinkActive: boolean;
};

const state: ViewState = {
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
  mainView: "quick",
  root: "all",
  pendingOnly: false,
  search: "",
  sidebarVisibleCount: SIDEBAR_PAGE_SIZE,
  processGroupsOpen: new Set(),
  focusedDecisionId: null,
  lastSpotlightId: null,
  editing: new Set(),
  selectedOption: new Map(),
  draftNote: new Map(),
  receipts: [],
  pins: loadPins(sessionStore),
  drawerOpen: false,
  drawerTab: "decisions",
  pinDraftTarget: null,
  apiMode: false,
  device: "desktop",
  navOpen: false,
  activeRevision: null,
  protoWidth: DEFAULT_PROTO_WIDTH,
  splitView: false,
  evidMode: "sbs",
  evidLeftSlot: null,
  activeCheckpoint: null,
  evidAttempts: new Map(),
  curtainPct: 50,
  evidScenario: null,
  sseDirty: false,
  sseConnected: false,
  autoRefresh: false,
  readOnly: false,
  records: [],
  serverPending: new Set(),
  submitting: new Set(),
  adhocDoc: null,
  scope: { mode: "all" },
  route: null,
  scopeLocked: false,
  copyLinkActive: false,
};

function t(): Record<string, string> {
  return dictionaries[state.locale];
}

function $(id: string): HTMLElement {
  const el = document.getElementById(id);
  if (!el) throw new Error(`missing element #${id}`);
  return el;
}

function inFocusedMode(): boolean {
  return isFocusedTargetMode(state.scope, state.route);
}

function canShowBackToAll(): boolean {
  return shouldShowBackToAll(state.scope, state.route, state.scopeLocked);
}

function currentScopedDecisions(): DecisionItem[] {
  if (!inFocusedMode()) return state.decisions;
  if (!state.activePacketId) return [];
  return state.decisions.filter((d) => d.bundleId === state.activePacketId);
}

function scopedReceipts(): Receipt[] {
  if (!inFocusedMode()) return state.receipts;
  if (!state.activePacketId) return [];
  return state.receipts.filter((r) => r.bundleId === state.activePacketId);
}

function activePacket(): PacketItem | undefined {
  if (inFocusedMode()) {
    return state.packets.find((p) => p.bundleId === state.activePacketId);
  }
  return state.packets.find((p) => p.bundleId === state.activePacketId) ?? state.packets[0];
}

function activeFile(packet: PacketItem): ClientViewFile | undefined {
  return packet.files.find((f) => f.relPath === state.activeFileRel) ?? packet.files[0];
}

function pendingCountFor(bundleId: string): number {
  return state.decisions.filter((d) => d.bundleId === bundleId && !isDecided(d.id)).length;
}

function totalPending(): number {
  return currentScopedDecisions().filter((d) => !isDecided(d.id)).length;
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

function buildDeeplinkUrl(packet: Pick<ClientPacket, "root" | "relPath">, fileRelPath?: string | null): string {
  const loc = typeof window !== "undefined" ? window.location : undefined;
  const rawOrigin = loc?.origin ?? "";
  const origin = isHttpOrigin(rawOrigin, loc?.protocol ?? "") ? rawOrigin : "";
  const preserveScopeLocked = state.scopeLocked && state.scope.mode === "all";
  return `${origin}${buildCanonicalPacketPath(packet, fileRelPath, { scopeLocked: preserveScopeLocked })}`;
}

function syncFocusedLocation(packet: Pick<ClientPacket, "root" | "relPath">, fileRelPath?: string | null): void {
  if (!inFocusedMode()) return;
  if (typeof window === "undefined" || !window.history?.replaceState) return;
  const preserveScopeLocked = state.scopeLocked && state.scope.mode === "all";
  const nextPath = buildCanonicalPacketPath(packet, fileRelPath, { scopeLocked: preserveScopeLocked });
  const currentSearch = window.location?.search ?? "";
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

function isDecided(id: string): boolean {
  const decision = state.decisions.find((d) => d.id === id);
  const receipt = selectActiveReceipt(state.receipts, id, decision?.targetRevision);
  return isDecisionDecided(id, receipt, decision, {
    apiMode: state.apiMode,
    serverPending: state.serverPending,
  });
}

function historyCount(id: string): number {
  return state.receipts.filter((r) => r.decisionId === id && r.status === "superseded").length;
}

function bundleRelPath(packet: ClientPacket, relPath: string): string {
  return relPath.slice(packet.relPath.length + 1);
}

function fileContentUrl(packet: ClientPacket, relPath: string): string {
  return `/view/${packet.root}/${relPath.split("/").map(encodeURIComponent).join("/")}`;
}

function docKey(root: ViewRoot, relPath: string): string {
  return `${root}:${relPath}`;
}

function docKeyFor(packet: ClientPacket, relPath: string): string {
  return docKey(packet.root, relPath);
}

function csrfToken(): string {
  return (
    document.documentElement.dataset.csrf ??
    document.querySelector('meta[name="csrf-token"]')?.getAttribute("content") ??
    ""
  );
}

async function fetchWithTimeout(url: string, init?: RequestInit): Promise<Response> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 2500);
  try {
    return await fetch(url, { ...init, signal: controller.signal, credentials: "same-origin" });
  } finally {
    clearTimeout(timer);
  }
}

async function loadDoc(packet: PacketItem, file: ClientViewFile): Promise<void> {
  const key = docKeyFor(packet, file.relPath);
  state.loadError = null;
  if (state.docs.has(key)) {
    renderMain();
    return;
  }
  if (!state.apiMode) {
    state.docs.set(key, fixtureDocFor(file));
    renderMain();
    return;
  }
  state.loadingDoc = true;
  renderMain();
  try {
    const res = await fetchWithTimeout(
      `/api/document?root=${encodeURIComponent(packet.root)}&relPath=${encodeURIComponent(file.relPath)}`,
    );
    const body = await res.json();
    if (!res.ok || body?.ok === false) {
      state.refusal = (body?.refusal ?? body) as ViewRefusal;
    } else {
      const doc = (body?.document ?? body) as ViewRenderedDocument;
      state.docs.set(key, doc);
    }
  } catch (error) {
    state.loadError = error instanceof Error ? error.message : String(error);
  } finally {
    state.loadingDoc = false;
    renderMain();
  }
}

function rebuildReceipts(records: readonly OwnerDecisionRecord[], activeIds?: ReadonlySet<string>): void {
  const superseded = new Set(records.map((r) => r.supersedes).filter((id): id is string => typeof id === "string"));
  state.receipts = records.map((record) => {
    const card = state.decisions.find(
      (d) => d.bundleId === record.bundleId && d.decisionKey === record.decisionKey,
    );
    const isActive = activeIds ? activeIds.has(record.decisionId) : !superseded.has(record.decisionId);
    return {
      id: record.receiptId,
      recordId: record.decisionId,
      decisionId: card?.id ?? `${record.bundleId}::${record.decisionKey}`,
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

function renderChrome(): void {
  const dict = t();
  const pending = totalPending();
  const focused = inFocusedMode();
  document.title = dict.appTitle;
  document.documentElement.lang = state.locale === "zh" ? "zh-CN" : "en";
  document.documentElement.dataset.msTheme = state.theme;
  $("workbench").dataset.focusedMode = String(focused);
  const sidebarEl = $("sidebar");
  sidebarEl.dataset.focusedMode = String(focused);
  sidebarEl.querySelector(".sidebar-head")?.classList.toggle("hidden", focused);
  $("sidebar-foot").classList.toggle("hidden", focused);

  $("app-title").textContent = dict.appTitle;
  const modePill = $("mode-status-pill");
  const bootFailed = !state.apiMode && state.refusal !== null && state.packets.length === 0;
  modePill.textContent = state.apiMode ? dict.apiMode : bootFailed ? xt("bootFailed") : dict.offlineDemo;
  modePill.className = `pill pill-mono hide-tablet ${state.apiMode ? "pill-success" : bootFailed ? "pill-warning" : "pill-neutral"}`;

  const spotlight = $("spotlight-bar");
  spotlight.dataset.state = pending > 0 ? "pending" : "done";
  $("spotlight-dot").className = `dot ${pending > 0 ? "dot-warning" : "dot-success"}`;
  $("spotlight-text").textContent = pending > 0
    ? formatCount(dict.decisionsWaiting, pending, dict.decisionsWaitingSingular)
    : dict.allDecided;
  const nextBtn = $("next-pending-btn") as HTMLButtonElement;
  nextBtn.textContent = `${dict.nextPending} →`;
  nextBtn.disabled = pending === 0;
  nextBtn.classList.toggle("hidden", pending === 0);

  $("theme-toggle-btn").setAttribute("aria-label", dict.themeToggle);
  $("theme-toggle-btn").setAttribute("title", dict.themeToggle);
  $("mobile-nav-btn").setAttribute("aria-label", dict.openMenu);
  $("mobile-nav-btn").setAttribute("aria-expanded", String(state.navOpen));
  $("workbench").dataset.navOpen = String(state.navOpen);
  $("drawer-btn-label").textContent = dict.openDrawer;
  $("drawer-count-badge").textContent = String(scopedReceipts().length + state.pins.length);
  $("drawer-btn").setAttribute("aria-expanded", String(state.drawerOpen));
  $("notes-drawer").classList.toggle("hidden", !state.drawerOpen);
  $("backdrop").classList.toggle("hidden", !state.drawerOpen);
  $("sidebar-backdrop").classList.toggle("hidden", !state.navOpen);

  const deviceGroup = $("device-switcher");
  deviceGroup.setAttribute("aria-label", dict.previewWidth);
  deviceGroup.innerHTML = VIEWPORT_PRESETS.map(
    (preset, i) =>
      `<button type="button" data-set-device="${i === 0 ? "desktop" : i === 1 ? "tablet" : "mobile"}" aria-pressed="${state.device === (i === 0 ? "desktop" : i === 1 ? "tablet" : "mobile")}">${esc(preset.label)}</button>`,
  ).join("");

  const stage = $("stage");
  stage.dataset.device = state.device;
  const presetIndex = state.device === "tablet" ? 1 : state.device === "mobile" ? 2 : 0;
  const width = VIEWPORT_PRESETS[presetIndex]!.width;
  const workbench = $("workbench");
  workbench.style.maxWidth = state.device === "desktop" ? "" : `${Math.min(width, 1600)}px`;
  $("device-frame-label").textContent = `${VIEWPORT_PRESETS[presetIndex]!.label} · ${width}px`;
  ($("device-reset-btn") as HTMLButtonElement).textContent = VIEWPORT_PRESETS[0]!.label;

  for (const btn of document.querySelectorAll<HTMLButtonElement>("#locale-switcher button")) {
    btn.setAttribute("aria-pressed", String(btn.dataset.setLocale === state.locale));
  }

  ($("search-input") as HTMLInputElement).placeholder = dict.searchPlaceholder;
  ($("search-input") as HTMLInputElement).value = state.search;
  $("pending-only-label").textContent = dict.pendingOnly;
  $("needs-decision-filter-count").textContent = String(pending);
  $("needs-decision-filter-btn").setAttribute("aria-pressed", String(state.pendingOnly));

  const roots: [RootFilter, string][] = [
    ["all", dict.rootAll],
    ["notes", dict.rootNotes],
    ["iterations", dict.rootIterations],
    ["evidence", dict.rootEvidence],
  ];
  $("root-tabs").innerHTML = roots
    .map(
      ([value, label]) =>
        `<button type="button" data-root="${value}" aria-pressed="${state.root === value}">${esc(label)}</button>`,
    )
    .join("");

  $("notes-drawer-title").textContent = dict.openDrawer;
  $("drawer-subtitle").textContent = dict.drawerSubtitle;
  $("notes-close-btn").setAttribute("aria-label", dict.closeDrawer);
  $("dtab-decisions").textContent = `${dict.decisionsTab} (${scopedReceipts().length})`;
  $("dtab-decisions").setAttribute("aria-selected", String(state.drawerTab === "decisions"));
  $("dtab-pins").textContent = `${dict.pins} (${state.pins.length})`;
  $("dtab-pins").setAttribute("aria-selected", String(state.drawerTab === "pins"));
  ($("copy-drawer-btn") as HTMLButtonElement).textContent =
    state.drawerTab === "decisions" ? dict.copySummary : dict.copyReviewDigest;
  ($("select-drawer-btn") as HTMLButtonElement).textContent = dict.selectText;
  $("lightbox-close-btn").textContent = `${dict.closeLightbox} (Esc)`;
  const zoomFit = document.querySelector<HTMLButtonElement>('#lightbox-zoom [data-zoom="fit"]');
  if (zoomFit) zoomFit.textContent = state.locale === "zh" ? "适应窗口" : "Fit";
  renderSseBanner();
}

function filteredSidebarPackets(): PacketItem[] {
  const livePackets = state.packets.map((p) => ({ ...p, pendingCount: pendingCountFor(p.bundleId) }));
  if (inFocusedMode()) {
    return livePackets.filter((p) => p.bundleId === state.activePacketId);
  }
  return filterPackets(livePackets, state);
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

function expandSidebarForBundle(bundleId: string | null | undefined): void {
  const livePackets = state.packets.map((p) => ({ ...p, pendingCount: pendingCountFor(p.bundleId) }));
  const nextFilter = packetFilterForTarget(
    livePackets,
    { root: state.root, pendingOnly: state.pendingOnly, search: state.search },
    bundleId,
  );
  setPacketFilter(nextFilter);
  state.sidebarVisibleCount = visibleCountIncludingTarget(
    filterPackets(livePackets, nextFilter),
    state.sidebarVisibleCount,
    bundleId,
  );
}

function isProcessGroupOpen(
  open: ReadonlySet<string>,
  bundleId: string,
  processFiles: readonly { relPath: string }[],
  activeFileRel: string,
): boolean {
  return open.has(bundleId) || processFiles.some((item) => item.relPath === activeFileRel);
}

function withProcessGroupOpen(open: ReadonlySet<string>, bundleId: string, expanded: boolean): Set<string> {
  const next = new Set(open);
  if (expanded) next.add(bundleId);
  else next.delete(bundleId);
  return next;
}

function processGroupToggle(
  open: Set<string>,
  bundleId: string,
  nextOpen: boolean,
  renderedOpen: boolean,
): Set<string> {
  return nextOpen === renderedOpen ? open : withProcessGroupOpen(open, bundleId, nextOpen);
}

function scrollActivePacketCardIntoView(): void {
  if (!state.activePacketId) return;
  for (const card of document.querySelectorAll<HTMLElement>("[data-packet-card]")) {
    if (card.dataset.packetCard === state.activePacketId) {
      card.scrollIntoView({ block: "nearest" });
      return;
    }
  }
}

function renderCurrentPacketRailHtml(): string {
  const dict = t();
  const backLink = canShowBackToAll()
    ? `<a href="/" class="back-to-all-link">${esc(dict.backToAll)}</a>`
    : "";
  const pkt = activePacket();
  if (!pkt) {
    return `${backLink}<div class="empty-state">${esc(dict.targetNotFoundTitle)}</div>`;
  }
  const pend = pendingCountFor(pkt.bundleId);
  const signal = packetDecisionSignal(
    state.decisions.filter((d) => d.bundleId === pkt.bundleId).length,
    state.receipts.filter((r) => r.bundleId === pkt.bundleId).length,
    pend,
  );
  const badge =
    signal === "pending"
      ? `<span class="pill pill-warning pill-mono">${pend} ${state.locale === "zh" ? "项待决" : "pending"}</span>`
      : signal === "decided"
        ? `<span class="pill pill-success pill-mono">✓ ${esc(dict.decided)}</span>`
        : "";
  const pendingDecisions = state.decisions.filter((d) => d.bundleId === pkt.bundleId && !isDecided(d.id));
  const pendingChips =
    pendingDecisions.length > 0
      ? `<div class="rail-section">
          <div class="rail-section-label">${esc(dict.pendingInPacket)} (${pendingDecisions.length})</div>
          <div class="rail-pending-list">${pendingDecisions
            .map((raw) => {
              const d = localizeDecision(raw, state.locale);
              const isFocused = state.focusedDecisionId === d.id;
              return `<button type="button" class="rail-decision-chip${isFocused ? " is-focused" : ""}" data-focus-decision="${esc(d.id)}" title="${esc(d.title)}">
                <span class="rail-decision-chip-title">${esc(d.title)}</span>
                <span class="pill pill-accent pill-mono">${esc(d.targetRevision)}</span>
              </button>`;
            })
            .join("")}</div>
        </div>`
      : "";
  const groups = groupPacketFiles(pkt.relPath, pkt.files);
  const labels = packetFileLabels(pkt.relPath, pkt.files);
  const renderFile = (item: ClientViewFile) => {
    const revBadge = fileRevisionBadge(item);
    return `<button type="button" class="packet-file-btn${item.relPath === state.activeFileRel ? " is-active" : ""}" title="${esc(item.relPath)}" data-select-file="${esc(pkt.bundleId)}|${esc(item.relPath)}"><span class="packet-file-label">${esc(labels.get(item.relPath) ?? fileBasename(item.relPath))}</span>${revBadge ? `<span class="mono">${esc(revBadge)}</span>` : ""}</button>`;
  };
  const processOpen = isProcessGroupOpen(state.processGroupsOpen, pkt.bundleId, groups.process, state.activeFileRel);
  const filesHtml = `<div class="rail-section">
    <div class="rail-section-label">${esc(dict.filesInPacket)}</div>
    <div class="packet-files">${groups.primary.map(renderFile).join("")}${
      groups.process.length
        ? `<details class="packet-process-files" data-process-files="${esc(pkt.bundleId)}" data-rendered-open="${processOpen}"${processOpen ? " open" : ""}><summary class="packet-process-summary">${esc(formatCount(dict.processSubFiles, groups.process.length))}</summary><div class="packet-process-list">${groups.process.map(renderFile).join("")}</div></details>`
        : ""
    }</div>
  </div>`;
  return `<div class="current-packet-rail" data-current-packet-rail="${esc(pkt.bundleId)}">
    ${backLink}
    <div class="rail-header">
      <div class="rail-eyebrow">${esc(dict.currentPacket)}</div>
      <div class="rail-title">${esc(pkt.title)}</div>
      <div class="rail-sub mono">${esc(pkt.relPath)}</div>
      <div class="rail-meta"><span class="pill pill-neutral pill-mono">${esc(pkt.root)}</span>${badge}</div>
    </div>
    ${pendingChips}
    ${filesHtml}
  </div>`;
}

function renderSidebar(): void {
  const dict = t();
  const list = $("sidebar-list");
  if (inFocusedMode()) {
    list.innerHTML = renderCurrentPacketRailHtml();
    return;
  }
  const filtered = filteredSidebarPackets();
  const visible = sidebarVisibleWindow(filtered, state.sidebarVisibleCount);
  const countLabel = dict.sidebarShowing
    .replace("{shown}", String(visible.length))
    .replace("{total}", String(filtered.length));
  const loadMore =
    visible.length < filtered.length
      ? `<button type="button" class="btn btn-sm sidebar-load-more" data-load-more-packets="1">${esc(dict.loadMore)}</button>`
      : "";
  $("sidebar-foot").innerHTML = `<span>${esc(countLabel)}</span>${loadMore}`;
  if (filtered.length === 0) {
    list.innerHTML = `<div class="empty-state">${esc(dict.noPackets)}</div>`;
    return;
  }
  list.innerHTML = visible
    .map((pkt) => {
      const pend = pendingCountFor(pkt.bundleId);
      const active = pkt.bundleId === activePacket()?.bundleId;
      const signal = packetDecisionSignal(
        state.decisions.filter((d) => d.bundleId === pkt.bundleId).length,
        state.receipts.filter((r) => r.bundleId === pkt.bundleId).length,
        pend,
      );
      const badge =
        signal === "pending"
          ? `<span class="pill pill-warning pill-mono">${pend} ${state.locale === "zh" ? "项待决" : "pending"}</span>`
          : signal === "decided"
            ? `<span class="pill pill-success pill-mono">✓ ${esc(dict.decided)}</span>`
            : "";
      const dot =
        signal === "pending"
          ? '<span class="dot dot-warning"></span>'
          : signal === "decided"
            ? '<span class="dot dot-success"></span>'
            : "";
      let files = "";
      if (active) {
        const groups = groupPacketFiles(pkt.relPath, pkt.files);
        const labels = packetFileLabels(pkt.relPath, pkt.files);
        const renderFile = (item: ClientViewFile) => {
          const revBadge = fileRevisionBadge(item);
          return `<button type="button" class="packet-file-btn${item.relPath === state.activeFileRel ? " is-active" : ""}" title="${esc(item.relPath)}" data-select-file="${esc(pkt.bundleId)}|${esc(item.relPath)}"><span class="packet-file-label">${esc(labels.get(item.relPath) ?? fileBasename(item.relPath))}</span>${revBadge ? `<span class="mono">${esc(revBadge)}</span>` : ""}</button>`;
        };
        const processOpen = isProcessGroupOpen(state.processGroupsOpen, pkt.bundleId, groups.process, state.activeFileRel);
        files = `<div class="packet-files">${groups.primary.map(renderFile).join("")}${
          groups.process.length
            ? `<details class="packet-process-files" data-process-files="${esc(pkt.bundleId)}" data-rendered-open="${processOpen}"${processOpen ? " open" : ""}><summary class="packet-process-summary">${esc(formatCount(dict.processSubFiles, groups.process.length))}</summary><div class="packet-process-list">${groups.process.map(renderFile).join("")}</div></details>`
            : ""
        }</div>`;
      }
      return `<div class="packet-card${active ? " is-active" : ""}" data-packet-card="${esc(pkt.bundleId)}">
        <button type="button" class="packet-btn" data-select-pkt="${esc(pkt.bundleId)}">
          <div class="packet-row-top"><span class="packet-title">${dot}${esc(pkt.title)}</span></div>
          <div class="packet-sub">${esc(pkt.relPath)}</div>
          <div class="packet-meta"><span class="pill pill-neutral pill-mono">${esc(pkt.root)}</span>${badge}</div>
        </button>${files}</div>`;
    })
    .join("");
}

function baseStatusPillClass(status: string): string {
  if (status === "feature-absent") return "pill-accent";
  if (status === "captured") return "pill-success";
  return "pill-neutral";
}

function renderEvidenceBar(evidence: ViewEvidenceSummary): string {
  const dict = t();
  const loc = state.locale;
  return `<div class="evid-meta-bar" style="display:flex;flex-wrap:wrap;gap:10px;padding:8px 12px;border:var(--ms-hairline);border-radius:var(--ms-radius-sm);background:var(--ms-bg-surface);font-size:var(--ms-fs-11);">
    ${evidence.verdict ? `<span class="pill ${evidenceVerdictClass(evidence.verdict)} pill-mono">${esc(formatEvidenceEnum("verdict", evidence.verdict, loc))}</span>` : ""}
    ${evidence.baseSha ? `<span class="mono">${esc(dict.basePrefix)} ${esc(evidence.baseSha)}</span>` : ""}
    ${evidence.baseStatus ? `<span class="pill ${baseStatusPillClass(evidence.baseStatus)} pill-mono" data-base-status="${esc(evidence.baseStatus)}">${esc(formatEvidenceEnum("baseStatus", evidence.baseStatus, loc))}</span>` : ""}
    ${evidence.verificationSurface ? `<span class="mono">${esc(formatEvidenceEnum("verificationSurface", evidence.verificationSurface, loc))}</span>` : ""}
    ${evidence.verificationCadence ? `<span class="mono">${esc(formatEvidenceEnum("verificationCadence", evidence.verificationCadence, loc))}</span>` : ""}
    ${evidence.checkpoints?.length ? `<span class="mono">${esc(evidence.checkpoints.join(", "))}</span>` : ""}
    ${evidence.prototypeRevision ? `<span class="mono">${esc(evidence.prototypeRevision)}</span>` : ""}
    ${evidence.planPath ? `<button type="button" class="pill pill-warning mono plan-pointer-btn" data-plan-path="${esc(evidence.planPath)}" title="${esc(xt("planPointerHint"))}">plan_path: ${esc(evidence.planPath)} · ${esc(xt("planPointerHint"))}</button>` : ""}
    ${evidence.baseReason ? `<span class="evid-base-reason">${esc(dict.baseReasonLabel)}: ${esc(evidence.baseReason)}</span>` : ""}
  </div>`;
}

function decisionKindLabel(kind: DecisionItem["kind"]): string {
  if (kind === "approval") return systemDecisionLabels(state.locale, "approval").kindLabel;
  if (kind === "steering") return systemDecisionLabels(state.locale, "steering").kindLabel;
  if (kind === "lock") return systemDecisionLabels(state.locale, "lock").kindLabel;
  return xt("choiceKindLabel");
}

function renderDecisionCard(decision: DecisionItem): string {
  const dict = t();
  const d = localizeDecision(decision, state.locale);
  const decided = isDecided(d.id);
  const formOpen = !decided || state.editing.has(d.id);
  const focused = state.focusedDecisionId === d.id;
  const locked = state.readOnly || state.submitting.has(d.id);
  const cls = `d-card ${formOpen ? "is-pending" : "is-decided"}${focused ? " is-focused" : ""}`;
  const statusBadge = formOpen
    ? `<span class="pill pill-warning pill-mono">${esc(dict.pendingOwner)}</span>`
    : `<span class="pill pill-success pill-mono">${esc(dict.decided)} ✓</span>`;
  const kindLabel = decisionKindLabel(d.kind);

  const head = `<div class="d-head"><div>
    <div class="d-title"><span class="pill pill-neutral pill-mono">${esc(kindLabel)}</span><span>${esc(d.title)}</span><span class="pill pill-accent pill-mono">${esc(d.targetRevision)}</span>${statusBadge}</div>
    <div class="d-sub">${esc(d.prompt)}</div>
  </div></div>`;

  const rationale = d.rationale ? `<div class="d-rationale">${esc(d.rationale)}</div>` : "";
  const history = historyCount(d.id);
  const historyLine = history > 0
    ? `<div class="d-rationale">${esc(formatCount(dict.historyPreserved, history, dict.historyPreservedSingular))}</div>`
    : "";
  const latestReceipt = selectActiveReceipt(state.receipts, d.id);
  const receipt = selectActiveReceipt(state.receipts, d.id, d.targetRevision);
  const staleLine =
    latestReceipt && isReceiptStale(latestReceipt, d, state.apiMode)
      ? `<div class="d-stale-banner" role="status">${esc(xt("staleNotice").replace("{from}", latestReceipt.targetRevision).replace("{to}", d.targetRevision))}</div>`
      : "";

  const chosenOption = receipt?.selectedOption
    ? d.options.find((option) => option.id === receipt.selectedOption)?.label ?? receipt.selectedOption
    : undefined;
  if (!formOpen) {
    const receiptColor =
      receipt?.action === "request-changes" || receipt?.action === "request-revision" ? "var(--ms-warning)" : "var(--ms-success)";
    return `<div class="${cls}" id="dcard-${esc(d.id)}">${head}${rationale}
      <div class="d-actions"><div>
        <div style="font-weight:600;color:${receiptColor};">${esc(actionDisplayLabel(receipt?.action ?? ""))}${chosenOption ? ` — ${esc(chosenOption)}` : ""}${receipt?.note ? `<div class="d-rationale">“${esc(receipt.note)}”</div>` : ""}</div>
        <div class="d-receipt"><span>${esc(receipt?.id ?? "")}</span><span>·</span><span>${esc(receipt?.targetRevision ?? "")}</span><span>·</span><span>${esc(receipt?.timestamp ?? "")}</span></div>
      </div><button type="button" class="btn btn-sm" data-d-revise="${esc(d.id)}"${locked ? " disabled" : ""}>${esc(dict.revise)}</button></div>
      ${historyLine}</div>`;
  }

  const note = state.draftNote.get(d.id) ?? "";
  if (d.kind === "approval") {
    const labels = systemDecisionLabels(state.locale, "approval");
    return `<div class="${cls}" id="dcard-${esc(d.id)}">${head}${rationale}${staleLine}
      <input type="text" class="d-note-input" data-d-note="${esc(d.id)}" value="${esc(note)}" placeholder="${esc(dict.optionalNote)}"${locked ? " disabled" : ""} />
      <div class="d-actions"><div class="d-actions-left">
        <button type="button" class="btn btn-success btn-touch" data-d-action="${esc(d.id)}|approve"${locked ? " disabled" : ""}>${esc(labels.primaryActionLabel)} ${esc(d.targetRevision)}</button>
        <button type="button" class="btn btn-warning-outline btn-touch" data-d-action="${esc(d.id)}|request-changes"${locked ? " disabled" : ""}>${esc(labels.secondaryActionLabel)}</button>
        ${decided ? `<button type="button" class="btn btn-sm" data-d-cancel="${esc(d.id)}">${esc(dict.cancel)}</button>` : ""}
      </div><span class="mono d-rationale">${esc(dict.target)}: ${esc(d.targetRevision)}</span></div>
      ${historyLine}</div>`;
  }

  if (d.kind === "lock") {
    const labels = systemDecisionLabels(state.locale, "lock");
    return `<div class="${cls}" id="dcard-${esc(d.id)}">${head}${rationale}${staleLine}
      <input type="text" class="d-note-input" data-d-note="${esc(d.id)}" value="${esc(note)}" placeholder="${esc(dict.lockNotePlaceholder)}"${locked ? " disabled" : ""} />
      <div class="d-actions"><div class="d-actions-left">
        <button type="button" class="btn btn-success btn-touch" data-d-lock="${esc(d.id)}|lock-direction"${locked ? " disabled" : ""}>${esc(labels.primaryActionLabel)}</button>
        <button type="button" class="btn btn-warning-outline btn-touch" data-d-lock="${esc(d.id)}|request-revision"${locked ? " disabled" : ""}>${esc(labels.secondaryActionLabel)}</button>
        ${decided ? `<button type="button" class="btn btn-sm" data-d-cancel="${esc(d.id)}">${esc(dict.cancel)}</button>` : ""}
      </div><span class="mono d-rationale">${esc(dict.appendOnly)}</span></div>
      ${historyLine}</div>`;
  }

  if (d.kind === "steering") {
    const labels = systemDecisionLabels(state.locale, "steering");
    const steeringActions: Array<{ id: string; label: string; cls: string }> = [
      { id: "fix-reverify", label: labels.primaryActionLabel, cls: "btn-primary" },
      { id: "owner-waive", label: labels.secondaryActionLabel, cls: "btn" },
      { id: "reopen-plan", label: xt("reopenPlan"), cls: "btn-warning-outline" },
    ];
    return `<div class="${cls}" id="dcard-${esc(d.id)}">${head}${rationale}${staleLine}
      <input type="text" class="d-note-input" data-d-note="${esc(d.id)}" value="${esc(note)}" placeholder="${esc(dict.optionalRationale)}"${locked ? " disabled" : ""} />
      <div class="d-actions"><div class="d-actions-left">${steeringActions
        .map(
          (item) =>
            `<button type="button" class="btn btn-touch ${item.cls}" data-d-steering="${esc(d.id)}|${item.id}"${locked ? " disabled" : ""}>${esc(item.label)}</button>`,
        )
        .join("")}${decided ? `<button type="button" class="btn btn-sm" data-d-cancel="${esc(d.id)}">${esc(dict.cancel)}</button>` : ""}</div></div>
      ${historyLine}</div>`;
  }

  const defaultOpt = d.options.find((o) => o.recommended) ?? d.options[0];
  const selected = state.selectedOption.get(d.id) ?? defaultOpt?.id ?? "";
  const optionsHtml = `<div class="d-options" role="radiogroup" aria-label="${esc(d.title)}">${d.options
    .map(
      (opt: ViewDecisionOption) =>
        `<button type="button" role="radio" aria-checked="${opt.id === selected}" class="d-opt-card" data-d-pick="${esc(d.id)}|${esc(opt.id)}">
          <span class="d-opt-top"><span>${esc(opt.label)}</span>${opt.recommended ? `<span class="pill pill-accent pill-mono">${esc(dict.recommended)}</span>` : ""}</span>
        </button>`,
    )
    .join("")}</div>`;
  return `<div class="${cls}" id="dcard-${esc(d.id)}">${head}${rationale}${staleLine}${optionsHtml}
    <input type="text" class="d-note-input" data-d-note="${esc(d.id)}" value="${esc(note)}" placeholder="${esc(dict.optionalRationale)}"${locked ? " disabled" : ""} />
    <div class="d-actions"><div class="d-actions-left">
      <button type="button" class="btn btn-primary btn-touch" data-d-confirm="${esc(d.id)}"${selected && !locked ? "" : " disabled"}>${esc(dict.confirmChoice)}</button>
      ${decided ? `<button type="button" class="btn btn-sm" data-d-cancel="${esc(d.id)}">${esc(dict.cancel)}</button>` : ""}
    </div></div>${historyLine}</div>`;
}

function renderDeck(packet: PacketItem): string {
  const dict = t();
  const items = state.decisions.filter((d) => d.bundleId === packet.bundleId);
  if (items.length === 0 && !state.receipts.some((r) => r.bundleId === packet.bundleId)) return "";
  const pending = items.filter((d) => !isDecided(d.id)).length;
  const body = items.length
    ? items.map(renderDecisionCard).join("")
    : `<div class="d-rationale">${esc(dict.allDecidedHint)}</div>`;
  const readOnlyNote = state.readOnly
    ? `<div class="readonly-note">${esc(xt("readOnlyHint"))}</div>`
    : "";
  return `<section class="decision-deck" aria-label="${esc(dict.ownerDeck)}">
    <div class="deck-head"><span class="deck-title"><span class="dot ${pending > 0 ? "dot-warning" : "dot-success"}"></span>${esc(dict.ownerDeck)}<span class="pill ${pending > 0 ? "pill-warning" : "pill-success"} pill-mono">${pending > 0 ? formatCount(dict.decisionsWaiting, pending, dict.decisionsWaitingSingular) : `${esc(dict.allDecided)} ✓`}</span>${state.readOnly ? `<span class="pill pill-neutral pill-mono">${esc(xt("readOnlyMode"))}</span>` : ""}</span><span class="mono" style="font-size:10.5px;color:var(--ms-text-muted);">${esc(dict.appendOnly)}</span></div>
    ${readOnlyNote}<div class="deck-body">${body}</div></section>`;
}

function renderFrontmatter(fm: Record<string, unknown> | undefined): string {
  if (!fm || Object.keys(fm).length === 0) return "";
  const dict = t();
  const entries = Object.entries(fm);
  return `<details class="frontmatter"><summary><span>${esc(formatCount(dict.metadataFields, entries.length, dict.metadataFieldsSingular))}</span><span>${esc(dict.expand)} ▾</span></summary><div class="frontmatter-kv">${entries
    .map(([k, v]) => `<span class="frontmatter-k">${esc(k)}</span><span class="frontmatter-v">${esc(typeof v === "string" ? v : JSON.stringify(v))}</span>`)
    .join("")}</div></details>`;
}

function renderToc(toc: ViewTocEntry[] | undefined): string {
  if (!toc || toc.length === 0) return "";
  const dict = t();
  return `<nav class="toc-card" aria-label="${esc(dict.onThisPage)}"><div class="toc-title">${esc(dict.onThisPage)}</div><ul class="toc-list">${toc
    .map((h) => `<li data-depth="${esc(h.depth)}"><button type="button" data-scroll-id="${esc(h.id)}">${esc(h.text)}</button></li>`)
    .join("")}</ul></nav>`;
}

function renderPinComposer(target: string): string {
  const dict = t();
  if (!target || state.pinDraftTarget !== target) return "";
  return `<div class="pin-composer"><div class="pin-composer-head"><span>${esc(dict.addPin)}: <code class="mono">${esc(target)}</code></span></div>
    <textarea id="pin-text-input" placeholder="${esc(dict.pinPlaceholder)}"></textarea>
    <div class="pin-composer-foot"><span>${esc(dict.pinSavedOnlyHere)}</span><span style="display:flex;gap:6px;">
      <button type="button" class="btn btn-sm" data-pin-cancel="1">${esc(dict.cancel)}</button>
      <button type="button" class="btn btn-sm btn-primary" data-pin-save="${esc(target)}">${esc(dict.savePin)}</button></span></div></div>`;
}

function renderPrototypeViewer(packet: PacketItem, file: ClientViewFile): string {
  const protos = packet.files.filter((f) => f.kind === "prototype");
  const orderedLabels = sortPrototypeRevisions(protos.map((f) => f.revision ?? fileBasename(f.relPath)));
  const byLabel = new Map<string, ClientViewFile>();
  for (const proto of protos) {
    const label = proto.revision ?? fileBasename(proto.relPath);
    if (!byLabel.has(label)) byLabel.set(label, proto);
  }
  const switcher = `<div class="segmented proto-rev-switcher" role="group" aria-label="${esc(xt("protoSwitch"))}">${orderedLabels
    .map((label) => {
      const proto = byLabel.get(label)!;
      const selected = proto.relPath === file.relPath;
      return `<button type="button" data-proto-rev="${esc(proto.relPath)}" aria-pressed="${selected}">${esc(label)}</button>`;
    })
    .join("")}</div>`;

  const presets = `<div class="segmented proto-width-switcher" role="group" aria-label="${esc(xt("protoViewport"))}">${PROTO_VIEWPORT_PRESETS.map(
    (preset) =>
      `<button type="button" data-proto-width="${preset.width}" aria-pressed="${state.protoWidth === preset.width}" title="${preset.width === "fit" ? esc(preset.label) : `${preset.width}px`}">${esc(preset.label)}</button>`,
  ).join("")}</div>`;

  const toolbar = `<div class="proto-toolbar">
    <div class="proto-toolbar-left">${switcher}${presets}</div>
    <div class="proto-toolbar-right"><button type="button" class="btn btn-sm" data-proto-split="1" aria-pressed="${state.splitView}">${esc(xt("splitView"))}</button></div>
  </div>`;

  const sandboxUrl = buildSandboxUrl(file.sandboxCapability, bundleRelPath(packet, file.relPath));
  const framePane = `<div class="proto-pane"><div class="proto-pane-caption mono">${esc(file.relPath)} · sandbox</div>
    <div class="proto-frame-wrap">${sandboxUrl
      ? `<iframe class="proto-frame" sandbox="allow-scripts" style="width:${protoFrameWidth(state.protoWidth)}" src="${esc(sandboxUrl)}" title="${esc(file.relPath)}"></iframe>`
      : `<div class="empty-state">${esc(t().documentUnavailable)}</div>`}</div></div>`;

  if (!state.splitView) {
    return `<section class="proto-viewer">${toolbar}${framePane}</section>`;
  }

  const splitDoc =
    packet.files.find(
      (f) => f.kind === "markdown" && (f.relPath.includes("goal-contract") || f.relPath.includes("delivery-compass")),
    ) ?? packet.files.find((f) => f.kind === "markdown");
  const splitDocObj = splitDoc ? state.docs.get(docKeyFor(packet, splitDoc.relPath)) : undefined;
  const docPane = `<div class="proto-pane split-doc-pane"><div class="proto-pane-caption">${esc(xt("splitDocPane"))}${splitDoc ? ` · ${esc(fileBasename(splitDoc.relPath))}` : ""}</div>
    <div class="doc-card md">${renderFrontmatter(splitDocObj?.frontmatter)}${splitDocObj ? `<div class="doc-body">${splitDocObj.html}</div>` : `<p>${esc(xt("noPrototypeDoc"))}</p>`}</div></div>`;
  return `<section class="proto-viewer">${toolbar}<div class="split-layout">${docPane}${framePane}</div></section>`;
}

function toEvidenceCapture(packet: PacketItem, file: ClientViewFile): EvidenceCapture | null {
  const parsed = parseEvidenceCapturePath(bundleRelPath(packet, file.relPath));
  if (!parsed) return null;
  return {
    checkpoint: parsed.checkpoint,
    scenario: parsed.scenario,
    relPath: file.relPath,
    ...(parsed.attempt !== undefined ? { attempt: parsed.attempt } : {}),
  };
}

function pickGreenfieldPrototype(packet: PacketItem): ClientViewFile | undefined {
  const protos = packet.files.filter((f) => f.kind === "prototype");
  if (protos.length === 0) return undefined;
  const preferred = packet.evidence?.prototypeRevision;
  if (preferred) {
    const exact = protos.find((f) => f.revision === preferred);
    if (exact) return exact;
  }
  const ordered = sortPrototypeRevisions(protos.map((f) => f.revision ?? fileBasename(f.relPath)));
  const latestLabel = ordered[ordered.length - 1];
  return protos.find((f) => (f.revision ?? fileBasename(f.relPath)) === latestLabel) ?? protos[0];
}

function greenfieldHeadline(evidence: ViewEvidenceSummary | undefined): string {
  const dict = t();
  const sha = evidence?.baseSha?.trim();
  if (sha) {
    return dict.greenfieldBaseline.replace("{sha}", () => sha.slice(0, 7));
  }
  return dict.greenfieldBaselineNoSha;
}

function renderGreenfieldCard(packet: PacketItem, compact = false): string {
  const evidence = packet.evidence;
  const proto = pickGreenfieldPrototype(packet);
  const title = greenfieldHeadline(evidence);
  const reason = evidence?.baseReason
    ? `<p class="evid-greenfield-reason">${esc(evidence.baseReason)}</p>`
    : "";
  const protoBtn = proto
    ? `<button type="button" class="btn btn-sm btn-primary" data-select-file="${esc(packet.bundleId)}|${esc(proto.relPath)}">${esc(t().openPrototype)}${proto.revision ? ` (${esc(proto.revision)})` : ""}</button>`
    : "";
  return `<div class="evid-greenfield-card${compact ? " is-compact" : ""}" data-greenfield-baseline="1" role="status">
    <div class="evid-greenfield-body">
      <div class="evid-greenfield-title"><span class="pill pill-accent pill-mono">feature-absent</span><strong>${esc(title)}</strong></div>
      ${reason}
    </div>
    ${protoBtn ? `<div class="evid-greenfield-actions">${protoBtn}</div>` : ""}
  </div>`;
}

function slotDisplayLabel(slot: string): string {
  return slot === "Base" ? xt("baseLabel") : slot;
}

function curtainSlotTag(slot: string): string {
  return slot === "Base" ? "BASE" : slot;
}

function renderAttemptSelect(
  slotKey: string,
  attempts: readonly EvidenceCapture[],
  selected: EvidenceCapture | null,
): string {
  if (attempts.length <= 1) return "";
  const dict = t();
  const activeKey = selected ? captureAttemptKey(selected) : captureAttemptKey(attempts[attempts.length - 1]!);
  const ariaLabel = `${slotKey} ${dict.attemptLabel}`;
  return `<label class="evid-attempt-control"><span class="evid-toolbar-label">${esc(slotKey)} ${esc(dict.attemptLabel)}</span><select class="evid-attempt-select mono" data-evid-attempt="${esc(slotKey)}" aria-label="${esc(ariaLabel)}">${attempts
    .map((item, idx) => {
      const value = captureAttemptKey(item);
      const isSelected = value === activeKey;
      const suffix = idx === attempts.length - 1 ? dict.attemptLatestSuffix : "";
      const label = item.attempt ?? item.relPath;
      return `<option value="${esc(value)}"${isSelected ? " selected" : ""}>${esc(label)}${esc(suffix)}</option>`;
    })
    .join("")}</select></label>`;
}

function renderShot(
  packet: PacketItem,
  capture: EvidenceCapture | null,
  label: string,
  extraClass = "",
  missingHtml?: string,
): string {
  const src = capture ? fileContentUrl(packet, capture.relPath) : null;
  const fallback = missingHtml ?? `<div class="evid-missing">${esc(xt("missingObservation"))}</div>`;
  return `<figure class="evid-shot ${extraClass}">${src
    ? `<img src="${esc(src)}" alt="${esc(label)}" data-zoom-image="${esc(src)}" />`
    : fallback}<figcaption class="mono">${esc(label)}</figcaption></figure>`;
}

function renderEvidenceSection(packet: PacketItem): string {
  const isFeatureAbsent = packet.evidence?.baseStatus === "feature-absent";
  const captures = packet.files
    .filter((f) => f.kind === "image")
    .map((f) => toEvidenceCapture(packet, f))
    .filter((c): c is EvidenceCapture => c !== null);
  const pairs = pairEvidenceCaptures(packet.evidence?.checkpoints ?? [], captures, state.evidAttempts);
  if (pairs.length === 0) {
    if (!isFeatureAbsent) return "";
    return `<section class="evid-panel evid-panel-greenfield" aria-label="${esc(xt("compareTitle"))}">${renderGreenfieldCard(packet)}</section>`;
  }

  const currentFile = activeFile(packet);
  const activeCapture = currentFile && currentFile.kind === "image" ? toEvidenceCapture(packet, currentFile) : null;
  const selectedScenario =
    state.evidScenario && pairs.some((p) => p.scenario === state.evidScenario)
      ? state.evidScenario
      : activeCapture && pairs.some((p) => p.scenario === activeCapture.scenario)
        ? activeCapture.scenario
        : pairs[0]!.scenario;
  const pair = pairs.find((p) => p.scenario === selectedScenario) ?? pairs[0]!;
  const isGreenfieldNoBase = isFeatureAbsent && pair.base === null;
  const hasCp = pair.checkpoints.length > 0;
  const hasMultiCp = pair.checkpoints.length >= 2;

  let defaultLeftSlot = "Base";
  let defaultRightCp = pair.checkpoints.find((e) => e.capture)?.checkpoint ?? pair.checkpoints[0]?.checkpoint ?? "";
  if (isGreenfieldNoBase && hasMultiCp) {
    const capturedCps = pair.checkpoints.filter((e) => e.capture);
    const firstCaptured = capturedCps[0]?.checkpoint ?? pair.checkpoints[0]!.checkpoint;
    const lastCaptured = capturedCps[capturedCps.length - 1]?.checkpoint ?? pair.checkpoints[pair.checkpoints.length - 1]!.checkpoint;
    defaultLeftSlot = firstCaptured;
    defaultRightCp =
      lastCaptured !== firstCaptured
        ? lastCaptured
        : (pair.checkpoints.find((e) => e.checkpoint !== firstCaptured)?.checkpoint ?? lastCaptured);
  }

  const leftOptions = ["Base", ...pair.checkpoints.map((e) => e.checkpoint)];
  const leftSlot =
    state.evidLeftSlot && leftOptions.includes(state.evidLeftSlot)
      ? state.evidLeftSlot
      : defaultLeftSlot;
  const selectedCp =
    state.activeCheckpoint && pair.checkpoints.some((e) => e.checkpoint === state.activeCheckpoint)
      ? state.activeCheckpoint
      : defaultRightCp;

  const leftCpEntry = leftSlot === "Base" ? undefined : pair.checkpoints.find((e) => e.checkpoint === leftSlot);
  const leftCapture = leftSlot === "Base" ? pair.base : (leftCpEntry?.capture ?? null);
  const leftAttempts = leftSlot === "Base" ? pair.baseAttempts : (leftCpEntry?.attempts ?? []);
  const cpEntry = pair.checkpoints.find((e) => e.checkpoint === selectedCp);
  const rightCapture = cpEntry?.capture ?? null;
  const rightAttempts = cpEntry?.attempts ?? [];
  const mode = hasCp ? state.evidMode : "sbs";

  const dict = t();
  const scenarioBar = pairs.length > 1
    ? `<div class="segmented evid-scenario-bar" role="group" aria-label="Scenario">${pairs
        .map(
          (p) =>
            `<button type="button" data-evid-scenario="${esc(p.scenario)}" aria-pressed="${p.scenario === pair.scenario}">${esc(p.scenario)}</button>`,
        )
        .join("")}</div>`
    : `<span class="mono evid-scenario-name">${esc(pair.scenario)}</span>`;

  const modeBar = hasCp
    ? `<div class="segmented evid-mode-bar" role="group" aria-label="${esc(xt("compareTitle"))}">
        <button type="button" data-evid-mode="sbs" aria-pressed="${mode === "sbs"}">${esc(xt("sideBySide"))}</button>
        <button type="button" data-evid-mode="curtain" aria-pressed="${mode === "curtain"}">${esc(xt("curtainMode"))}</button>
      </div>`
    : "";

  const leftSlotBar = hasMultiCp
    ? `<div class="evid-slot-group"><span class="evid-toolbar-label">${esc(dict.compareLeftLabel)}</span><div class="segmented evid-left-bar" role="group" aria-label="${esc(dict.compareLeftLabel)}">${leftOptions
        .map((option) => {
          const hasShot =
            option === "Base"
              ? pair.base !== null
              : Boolean(pair.checkpoints.find((e) => e.checkpoint === option)?.capture);
          const suffix = hasShot || (option === "Base" && isGreenfieldNoBase) ? "" : " · —";
          return `<button type="button" data-evid-left="${esc(option)}" aria-pressed="${option === leftSlot}">${esc(option)}${suffix}</button>`;
        })
        .join("")}</div></div>`
    : "";

  const rightLabel = hasMultiCp ? dict.compareRightLabel : xt("checkpointLabel");
  const cpBar = hasCp
    ? `<div class="evid-slot-group"><span class="evid-toolbar-label">${esc(rightLabel)}</span><div class="segmented evid-cp-bar" role="group" aria-label="${esc(rightLabel)}">${pair.checkpoints
        .map(
          (entry) =>
            `<button type="button" data-evid-cp="${esc(entry.checkpoint)}" aria-pressed="${entry.checkpoint === selectedCp}">${esc(entry.checkpoint)}${entry.capture ? "" : " · —"}</button>`,
        )
        .join("")}</div></div>`
    : "";

  const leftAttemptSelect = renderAttemptSelect(leftSlot, leftAttempts, leftCapture);
  const rightAttemptSelect =
    hasCp && selectedCp !== leftSlot ? renderAttemptSelect(selectedCp, rightAttempts, rightCapture) : "";
  const controlsRow =
    leftSlotBar || cpBar || leftAttemptSelect || rightAttemptSelect
      ? `<div class="evid-cp-row">${leftSlotBar}${cpBar}${leftAttemptSelect}${rightAttemptSelect}</div>`
      : "";

  const showGreenfieldBanner = isGreenfieldNoBase && (leftSlot !== "Base" || mode === "curtain");
  const greenfieldBanner = showGreenfieldBanner ? renderGreenfieldCard(packet, true) : "";
  const leftDisplayLabel = slotDisplayLabel(leftSlot);
  const rightDisplayLabel = cpEntry?.checkpoint ?? "CP";
  const leftMissingHtml =
    leftSlot === "Base" && isGreenfieldNoBase ? renderGreenfieldCard(packet) : undefined;
  const leftCaption = leftCapture?.attempt ? `${leftDisplayLabel} · ${leftCapture.attempt}` : leftDisplayLabel;
  const rightCaption = rightCapture?.attempt ? `${rightDisplayLabel} · ${rightCapture.attempt}` : rightDisplayLabel;

  let body = "";
  if (mode === "curtain" && hasCp) {
    const pct = clampCurtainPosition(state.curtainPct);
    const leftTag = curtainSlotTag(leftSlot);
    const rightTag = curtainSlotTag(rightDisplayLabel);
    body = `<div class="curtain-wrap">
      <div class="curtain-shell" data-curtain-shell="1" style="--curtain:${pct}%">
        ${renderShot(packet, rightCapture, rightCaption, "curtain-layer")}
        ${renderShot(packet, leftCapture, leftCaption, "curtain-layer curtain-overlay", leftMissingHtml)}
        <span class="curtain-tag curtain-tag-left mono">${esc(leftTag)}</span>
        <span class="curtain-tag curtain-tag-right mono">${esc(rightTag)}</span>
        <div class="curtain-divider"></div>
        <button type="button" class="curtain-handle" data-curtain-handle="1" aria-label="${esc(xt("curtainDrag"))}">⇆</button>
      </div>
      <div class="curtain-range-row"><span class="mono">${esc(leftTag)}</span><input type="range" min="0" max="100" step="1" value="${pct}" data-curtain-range="1" aria-label="${esc(xt("curtainDrag"))}" /><span class="mono" data-curtain-readout="1">${Math.round(pct)}%</span><span class="mono">${esc(rightTag)}</span></div>
    </div>`;
  } else {
    body = `<div class="evid-grid">${renderShot(packet, leftCapture, leftCaption, "", leftMissingHtml)}${hasCp ? renderShot(packet, rightCapture, rightCaption) : ""}</div>`;
  }

  return `<section class="evid-panel" data-evid-left-slot="${esc(leftSlot)}" data-evid-right-slot="${esc(selectedCp)}" aria-label="${esc(xt("compareTitle"))}">
    <div class="evid-panel-head"><strong>${esc(xt("compareTitle"))}</strong>${scenarioBar}${modeBar}</div>
    ${greenfieldBanner}${controlsRow}${body}</section>`;
}

function renderSingleImage(packet: PacketItem, file: ClientViewFile): string {
  const src = fileContentUrl(packet, file.relPath);
  return `<div class="doc-card single-image-card"><div class="mono single-image-meta">${esc(file.relPath)}</div>
    <img src="${esc(src)}" alt="${esc(fileBasename(file.relPath))}" data-zoom-image="${esc(src)}" /></div>`;
}

function renderRefusalHtml(r: ViewRefusal): string {
  const dict = t();
  const isTargetMissing = r.code === "view.target-not-found";
  const allowBackAll = canShowBackToAll();
  const title = isTargetMissing ? dict.targetNotFoundTitle : xt("refusalTitle");
  const headerAction = isTargetMissing
    ? allowBackAll
      ? `<a href="/" class="btn btn-sm btn-primary back-to-all-link">${esc(dict.backToAll)}</a>`
      : ""
    : `<button type="button" class="btn btn-sm btn-primary" data-refusal-reset="1">${esc(xt("backToPacket"))} →</button>`;
  const bodyActions = isTargetMissing
    ? `${allowBackAll ? `<a href="/" class="btn btn-primary back-to-all-link">${esc(dict.backToAll)}</a>` : ""}<button type="button" class="btn" data-refusal-reload="1">${esc(xt("reloadPage"))}</button>`
    : `<button type="button" class="btn btn-primary" data-refusal-reset="1">${esc(xt("backToPacket"))}</button><button type="button" class="btn" data-refusal-reload="1">${esc(xt("reloadPage"))}</button>`;
  return `<div class="pane-header"><div class="breadcrumb"><span class="mono">mstar view</span><span>/</span><span style="color:var(--ms-danger);">HTTP ${esc(r.status)}</span></div>
      ${headerAction}</div>
      <div class="pane-scroll"><div class="refusal-card" role="alert"><div class="refusal-code">HTTP ${esc(r.status)} · ${esc(r.code)}</div>
      <h1 class="refusal-title">${esc(title)}</h1>
      <dl class="refusal-kv"><dt>path</dt><dd class="mono">${esc(r.path)}</dd><dt>${esc(xt("refusalReason"))}</dt><dd>${esc(r.reason)}</dd><dt>${esc(dict.recovery)}</dt><dd>${esc(r.recovery)}</dd></dl>
      <div class="d-actions-left">${bodyActions}</div></div></div>`;
}

function renderMainHeaderActions(packet: PacketItem, file: ClientViewFile | undefined): string {
  const dict = t();
  const copyLabel = state.copyLinkActive ? dict.linkCopied : dict.copyLink;
  const copyBtn = `<button type="button" class="btn btn-sm${state.copyLinkActive ? " is-copied" : ""}" id="copy-deeplink-btn" data-copy-deeplink="1" data-deeplink-url="${esc(buildDeeplinkUrl(packet, state.mainView === "full" ? file?.relPath : null))}">${esc(copyLabel)}</button>`;
  const pinBtn = file ? `<button type="button" class="btn btn-sm" data-pin-open="${esc(file.relPath)}">${esc(dict.addPin)}</button>` : "";
  return `${copyBtn}${pinBtn}`;
}

function renderMain(): void {
  const dict = t();
  const main = $("main-content");

  if (state.refusal) {
    main.innerHTML = renderRefusalHtml(state.refusal);
    return;
  }

  if (state.adhocDoc) {
    const adhoc = state.adhocDoc;
    main.innerHTML = `<div class="pane-header"><div class="breadcrumb"><span class="mono">${esc(adhoc.root)}/</span><span class="crumb-current">${esc(adhoc.relPath)}</span></div>
      <button type="button" class="btn btn-sm" data-adhoc-back="1">${esc(xt("backToDoc"))}</button></div>
      <div class="pane-scroll"><div class="doc-grid${adhoc.doc.toc?.length ? "" : " no-toc"}"><article class="doc-card md">${renderFrontmatter(adhoc.doc.frontmatter)}<div class="doc-body">${adhoc.doc.html}</div></article>${renderToc(adhoc.doc.toc)}</div></div>`;
    return;
  }

  const packet = activePacket();
  if (!packet) {
    main.innerHTML = `<div class="empty-state">${esc(dict.noPackets)}</div>`;
    return;
  }
  const file = activeFile(packet);
  const labels = packetFileLabels(packet.relPath, packet.files);
  main.innerHTML = `<div class="pane-header">
    <div class="breadcrumb"><span class="mono">${esc(packet.root)}/</span><span>${esc(packet.title)}</span><span>/</span><span class="crumb-current">${esc(file ? (labels.get(file.relPath) ?? fileBasename(file.relPath)) : "")}</span></div>
    <div class="pane-actions">${renderMainHeaderActions(packet, file)}</div>
  </div>${renderMainContentHtml(packet)}`;

  if (state.mainView === "full" && file && file.kind === "markdown" && !state.loadingDoc && !state.loadError) {
    const doc = state.docs.get(docKeyFor(packet, file.relPath));
    if (doc) {
      const article = main.querySelector(".md-main .doc-body");
      for (const h2 of article?.querySelectorAll("h2") ?? []) {
        if (!h2.id) continue;
        const btn = document.createElement("button");
        btn.type = "button";
        btn.className = "pin-heading-btn";
        btn.dataset.pinOpen = `${file.relPath}#${h2.id}`;
        btn.textContent = dict.addPin;
        h2.appendChild(btn);
      }
    }
  }
}

function renderMainTabBar(): string {
  const dict = t();
  return `<div class="tabs-bar main-tabs-bar" role="tablist"><button type="button" class="tab-btn" role="tab" aria-selected="${state.mainView === "quick"}" data-main-tab="quick">${esc(dict.quickNotesTab)}</button><button type="button" class="tab-btn" role="tab" aria-selected="${state.mainView === "full"}" data-main-tab="full">${esc(dict.fullNotesTab)}</button></div>`;
}

function renderQuickNotesHtml(packet: PacketItem): string {
  const dict = t();
  const model = buildQuickNotes({
    bundleId: packet.bundleId,
    evidence: packet.evidence,
    decisions: state.decisions.filter((d) => d.bundleId === packet.bundleId),
    receipts: state.receipts,
    apiMode: state.apiMode,
    serverPending: state.serverPending,
  });
  const decisionsById = new Map(state.decisions.map((d) => [d.id, d]));
  const jumpButton = (id: string) =>
    `<button type="button" class="btn btn-sm qn-jump" data-focus-decision="${esc(id)}" title="${esc(dict.quickNotesJump)}" aria-label="${esc(dict.quickNotesJump)}">${esc(dict.quickNotesJump)}</button>`;

  const pendingHtml = model.pending.length
    ? model.pending
        .map((item) => {
          const source = decisionsById.get(item.id);
          const localized = source ? localizeDecision(source, state.locale) : undefined;
          const stale = item.stale;
          const staleHtml = stale
            ? `<div class="d-stale-banner" role="status">${esc(xt("staleNotice").replace("{from}", stale.from).replace("{to}", stale.to))}</div>`
            : "";
          return `<li class="qn-item"><div class="qn-item-head"><span class="pill pill-neutral pill-mono">${esc(decisionKindLabel(item.kind))}</span><span class="qn-item-title">${esc(localized?.title ?? item.title)}</span><span class="pill pill-accent pill-mono">${esc(item.targetRevision)}</span></div><p class="qn-prompt">${esc(localized?.prompt ?? item.prompt)}</p>${staleHtml}<div class="qn-item-foot">${jumpButton(item.id)}</div></li>`;
        })
        .join("")
    : `<li class="qn-empty">${esc(dict.quickNotesNoPending)}</li>`;

  const recordedHtml = model.recorded.length
    ? model.recorded
        .map((item) => {
          const source = item.kind === "receipt" ? undefined : decisionsById.get(item.id);
          const title = source ? localizeDecision(source, state.locale).title : item.title;
          const chosen = item.selectedOption
            ? decisionsById.get(item.id)?.options.find((option) => option.id === item.selectedOption)?.label ?? item.selectedOption
            : "";
          return `<li class="qn-item"><div class="qn-item-head"><span class="qn-item-title">${esc(title)}</span><span class="pill pill-success pill-mono">${esc(actionDisplayLabel(item.action))}</span></div>${chosen ? `<div class="qn-option">${esc(chosen)}</div>` : ""}${item.note ? `<div class="d-rationale">${esc(item.note)}</div>` : ""}<div class="d-receipt"><span>${esc(item.receiptId)}</span><span>·</span><span>${esc(item.receiptTargetRevision)}</span><span>·</span><span>${esc(item.timestamp)}</span></div></li>`;
        })
        .join("")
    : `<li class="qn-empty">${esc(dict.quickNotesNoRecorded)}</li>`;

  const blockersHtml = model.blockers.length
    ? model.blockers
        .map((item) => {
          if (item.kind === "steering") {
            const source = decisionsById.get(item.id);
            const localized = source ? localizeDecision(source, state.locale) : undefined;
            const staleHtml = item.stale
              ? `<div class="d-stale-banner" role="status">${esc(xt("staleNotice").replace("{from}", item.stale.from).replace("{to}", item.stale.to))}</div>`
              : "";
            return `<li class="qn-item qn-item-blocker"><div class="qn-item-head"><span class="pill pill-warning pill-mono">${esc(systemDecisionLabels(state.locale, "steering").kindLabel)}</span><span class="qn-item-title">${esc(localized?.title ?? item.title)}</span><span class="pill pill-accent pill-mono">${esc(item.targetRevision)}</span></div><p class="qn-prompt">${esc(localized?.prompt ?? item.prompt)}</p>${staleHtml}<div class="qn-item-foot">${jumpButton(item.id)}</div></li>`;
          }
          return `<li class="qn-item"><div class="qn-item-head"><span class="pill ${evidenceVerdictClass(item.verdict)} pill-mono">${esc(formatEvidenceEnum("verdict", item.verdict, state.locale))}</span>${item.baseStatus ? `<span class="pill ${baseStatusPillClass(item.baseStatus)} pill-mono">${esc(formatEvidenceEnum("baseStatus", item.baseStatus, state.locale))}</span>` : ""}</div>${item.baseReason ? `<div class="qn-prompt">${esc(dict.baseReasonLabel)}: ${esc(item.baseReason)}</div>` : ""}</li>`;
        })
        .join("")
    : `<li class="qn-empty">${esc(dict.quickNotesNoBlockers)}</li>`;

  const nextActionsHtml = model.nextActions.length
    ? `<ul class="qn-list">${model.nextActions
        .map((item) => {
          const source = decisionsById.get(item.id);
          const title = source ? localizeDecision(source, state.locale).title : item.title;
          return `<li><button type="button" class="qn-next-btn" data-focus-decision="${esc(item.id)}" title="${esc(title)}"><span class="qn-next-title">${esc(title)}</span><span class="pill pill-accent pill-mono">${esc(item.targetRevision)}</span></button></li>`;
        })
        .join("")}</ul>`
    : `<div class="qn-empty">${esc(dict.quickNotesNoNextActions)}</div><div><button type="button" class="btn btn-sm btn-primary" data-main-tab="full">${esc(dict.quickNotesViewFull)}</button></div>`;

  return `<section class="quick-notes" data-quick-notes="1">
    <div class="qn-section" data-quick-notes-section="decisions"><div class="qn-section-head"><h3>${esc(dict.quickNotesDecisions)}</h3></div><div class="qn-subsection"><div class="qn-subhead">${esc(dict.quickNotesPending)}<span class="pill pill-warning pill-mono">${model.pending.length}</span></div><ul class="qn-list">${pendingHtml}</ul></div><div class="qn-subsection"><div class="qn-subhead">${esc(dict.quickNotesRecorded)}<span class="pill pill-neutral pill-mono">${model.recorded.length}</span></div><ul class="qn-list">${recordedHtml}</ul></div></div>
    <div class="qn-section" data-quick-notes-section="blockers"><div class="qn-section-head"><h3>${esc(dict.quickNotesBlockers)}</h3><span class="pill pill-neutral pill-mono">${model.blockers.length}</span></div><ul class="qn-list">${blockersHtml}</ul></div>
    <div class="qn-section" data-quick-notes-section="next-actions"><div class="qn-section-head"><h3>${esc(dict.quickNotesNextActions)}</h3><span class="pill pill-neutral pill-mono">${model.nextActions.length}</span></div>${nextActionsHtml}</div>
  </section>`;
}

function renderMainContentHtml(packet: PacketItem): string {
  const dict = t();
  const file = activeFile(packet);
  const groups = groupPacketFiles(packet.relPath, packet.files);
  const labels = packetFileLabels(packet.relPath, packet.files);
  const renderTab = (f: ClientViewFile) =>
    `<button type="button" class="tab-btn" role="tab" aria-selected="${file?.relPath === f.relPath}" title="${esc(f.relPath)}" data-select-file="${esc(packet.bundleId)}|${esc(f.relPath)}">${esc(labels.get(f.relPath) ?? fileBasename(f.relPath))}</button>`;
  const processOpen = groups.process.some((f) => f.relPath === file?.relPath);
  const fileTabs = `<div class="tabs-bar" role="tablist">${groups.primary
    .map(renderTab)
    .join("")}${
      groups.process.length
        ? `<details class="tabs-process"${processOpen ? " open" : ""}><summary class="tab-btn tabs-process-summary">${esc(formatCount(dict.processSubFiles, groups.process.length))}</summary><div class="tabs-process-items">${groups.process.map(renderTab).join("")}</div></details>`
        : ""
    }</div>`;

  let bodyHtml = "";
  if (file && file.kind === "prototype") {
    bodyHtml = renderPrototypeViewer(packet, file);
  } else if (state.loadingDoc && file?.kind === "markdown") {
    bodyHtml = `<div class="doc-card md">…</div>`;
  } else if (state.loadError && file?.kind === "markdown") {
    bodyHtml = `<div class="doc-card md"><p>${esc(dict.loadFailed)}: ${esc(state.loadError)}</p></div>`;
  } else if (file && file.kind === "markdown") {
    const doc = state.docs.get(docKeyFor(packet, file.relPath));
    bodyHtml = `<div class="doc-grid${doc?.toc?.length ? "" : " no-toc"}"><article class="doc-card md md-main">${renderFrontmatter(doc?.frontmatter)}${doc ? `<div class="doc-body">${doc.html}</div>` : `<p>${esc(dict.documentUnavailable)}</p>`}</article>${renderToc(doc?.toc)}</div>`;
  } else if (file && file.kind === "image") {
    bodyHtml = renderSingleImage(packet, file);
  }

  const evidenceSection = renderEvidenceSection(packet);
  const pinComposerTarget = pinTargetBelongsToFile(state.pinDraftTarget, file?.relPath) ? state.pinDraftTarget ?? "" : "";
  const content =
    state.mainView === "quick"
      ? renderQuickNotesHtml(packet)
      : `${renderPinComposer(pinComposerTarget)}${renderDeck(packet)}${packet.evidence ? renderEvidenceBar(packet.evidence) : ""}${evidenceSection}${fileTabs}${bodyHtml}`;
  return `${renderMainTabBar()}
  <div class="pane-scroll" id="pane-scroll">${content}</div>`;
}

function buildDecisionsMarkdown(): string {
  const lines = ["# owner-decisions.md", ""];
  for (const r of scopedReceipts()) {
    lines.push(`- [${r.status}] ${r.id} (${r.recordId}) → ${r.action}${r.selectedOption ? ` [${r.selectedOption}]` : ""} · ${r.targetRevision} · ${r.timestamp}`);
    if (r.note) lines.push(`  - Note: ${r.note}`);
  }
  if (scopedReceipts().length === 0) lines.push("_No decisions appended yet._");
  return lines.join("\n");
}

function buildPinsMarkdown(): string {
  const lines = ["# Review Pins", ""];
  for (const pin of state.pins) lines.push(`- ${pin.target}: ${pin.text}`);
  return lines.join("\n");
}

function renderDrawer(): void {
  if (!state.drawerOpen) return;
  const dict = t();
  const body = $("drawer-body");

  if (state.drawerTab === "decisions") {
    const entries = scopedReceipts()
      .slice()
      .reverse()
      .map(
        (r) => `<div class="pin-item${r.status === "superseded" ? " is-superseded" : ""}">
          <div class="pin-item-head"><span class="pill ${r.status === "superseded" ? "pill-neutral" : "pill-success"} pill-mono">${esc(r.id)} · ${esc(r.recordId)}</span>${r.status === "superseded" ? `<span class="pill pill-warning pill-mono">${esc(dict.superseded)}</span>` : ""}<span class="mono" style="font-size:10px;color:var(--ms-text-muted);">${esc(r.timestamp)}</span></div>
          <div class="pin-target">${esc(r.bundleId)}/owner-decisions.md · ${esc(r.targetRevision)}</div>
          <div class="pin-text"><strong>${esc(actionDisplayLabel(r.action))}</strong><span class="mono d-action-code"> (${esc(r.action)}${r.selectedOption ? `: ${esc(r.selectedOption)}` : ""})</span>${r.note ? `\n${esc(r.note)}` : ""}</div></div>`,
      )
      .join("");
    body.innerHTML = `${entries || `<div class="empty-state">${esc(dict.noReceipts)}</div>`}
      <textarea id="digest-textarea" class="digest-textarea" readonly aria-label="owner-decisions.md">${esc(buildDecisionsMarkdown())}</textarea>`;
  } else {
    const pins = state.pins
      .map(
        (p) => `<div class="pin-item"><div class="pin-item-head"><span class="mono" style="font-size:10px;color:var(--ms-text-muted);">${esc(p.id)}</span>
          <button type="button" class="btn btn-sm" data-del-pin="${esc(p.id)}" aria-label="${esc(dict.deletePin)}">✕</button></div>
          <div class="pin-target">${esc(p.target)}</div><div class="pin-text">${esc(p.text)}</div></div>`,
      )
      .join("");
    body.innerHTML = `<div class="drawer-foot-btns" style="justify-content:space-between;"><span class="drawer-section-label">sessionStorage</span><button type="button" class="btn btn-sm" id="clear-pins-btn">${esc(dict.clearPins)}</button></div>
      ${pins || `<div class="empty-state">${esc(dict.noPins)}</div>`}
      <textarea id="digest-textarea" class="digest-textarea" readonly aria-label="Review Pins">${esc(buildPinsMarkdown())}</textarea>`;
  }
}

function renderAll(): void {
  renderChrome();
  renderSidebar();
  renderMain();
  renderDrawer();
}

function setFocusDecision(id: string | null): void {
  state.focusedDecisionId = id;
  if (!id) return;
  requestAnimationFrame(() => {
    document.getElementById(`dcard-${id}`)?.scrollIntoView({ behavior: "smooth", block: "center" });
  });
}

function jumpNextPending(): void {
  const scoped = currentScopedDecisions();
  const pendingItems = scoped.map((d) => ({ id: d.id, pending: !isDecided(d.id) }));
  const next = nextPendingDecision(pendingItems, state.lastSpotlightId);
  if (!next) {
    renderChrome();
    return;
  }
  state.lastSpotlightId = next.id;
  const target = scoped.find((d) => d.id === next.id);
  if (!target) return;
  const packet = state.packets.find((p) => p.bundleId === target.bundleId);
  if (!inFocusedMode() && packet && packet.bundleId !== state.activePacketId) {
    state.activePacketId = packet.bundleId;
    const md = packet.files[0];
    state.activeFileRel = md?.relPath ?? "";
    if (md) void loadDoc(packet, md);
  }
  state.mainView = "full";
  state.focusedDecisionId = target.id;
  if (!inFocusedMode()) expandSidebarForBundle(packet?.bundleId);
  renderAll();
  if (!inFocusedMode()) scrollActivePacketCardIntoView();
  setFocusDecision(target.id);
}

function splitPair(value: string): [string, string] {
  const idx = value.lastIndexOf("|");
  return idx === -1 ? [value, ""] : [value.slice(0, idx), value.slice(idx + 1)];
}

function resetEvidenceSelection(): void {
  state.evidLeftSlot = null;
  state.activeCheckpoint = null;
  state.evidScenario = null;
  state.evidAttempts.clear();
}

function selectPacket(bundleId: string): void {
  state.refusal = null;
  state.adhocDoc = null;
  const packet = state.packets.find((p) => p.bundleId === bundleId);
  if (!packet) return;
  const switching = state.activePacketId !== packet.bundleId;
  const current = switching
    ? undefined
    : packet.files.find((f) => f.relPath === state.activeFileRel);
  if (switching) resetEvidenceSelection();
  state.activePacketId = packet.bundleId;
  const nextFile = current ?? packet.files[0];
  state.activeFileRel = nextFile?.relPath ?? "";
  state.mainView = "quick";
  state.activeRevision = nextFile?.kind === "prototype" ? (nextFile.revision ?? null) : null;
  state.pinDraftTarget = null;
  state.navOpen = false;
  expandSidebarForBundle(packet.bundleId);
  renderAll();
  scrollActivePacketCardIntoView();
  if (nextFile && nextFile.kind === "markdown") void loadDoc(packet, nextFile);
  if (state.splitView) void ensureSplitMarkdown(packet);
}

async function selectFile(bundleId: string, relPath: string): Promise<void> {
  state.refusal = null;
  state.adhocDoc = null;
  const packet = state.packets.find((p) => p.bundleId === bundleId) ?? activePacket();
  if (!packet) return;
  if (state.activePacketId !== packet.bundleId) resetEvidenceSelection();
  state.activePacketId = packet.bundleId;
  const file = packet.files.find((f) => f.relPath === relPath);
  state.activeFileRel = relPath;
  state.mainView = "full";
  state.activeRevision = file?.kind === "prototype" ? (file.revision ?? null) : null;
  state.pinDraftTarget = null;
  state.navOpen = false;
  if (!inFocusedMode()) expandSidebarForBundle(packet.bundleId);
  syncFocusedLocation(packet, relPath);
  renderAll();
  if (!inFocusedMode()) scrollActivePacketCardIntoView();
  if (file && file.kind === "markdown") {
    await loadDoc(packet, file);
  }
  if (state.splitView) await ensureSplitMarkdown(packet);
}

function ensureSplitMarkdown(packet: PacketItem | undefined): Promise<void> {
  if (!packet) return Promise.resolve();
  const splitDoc =
    packet.files.find(
      (f) => f.kind === "markdown" && (f.relPath.includes("goal-contract") || f.relPath.includes("delivery-compass")),
    ) ?? packet.files.find((f) => f.kind === "markdown");
  if (!splitDoc || state.docs.has(docKeyFor(packet, splitDoc.relPath))) return Promise.resolve();
  return loadDoc(packet, splitDoc);
}

async function performDecision(id: string, action: string, optionId?: string): Promise<void> {
  const decision = state.decisions.find((d) => d.id === id);
  if (!decision || state.submitting.has(id) || state.readOnly) return;
  const dict = t();
  const note = (state.draftNote.get(id) ?? "").trim();
  const defaultOpt = decision.options.find((o) => o.recommended) ?? decision.options[0];
  const pickedOptionId =
    action === "select"
      ? (optionId ?? state.selectedOption.get(id) ?? defaultOpt?.id ?? "")
      : optionId && decision.options.some((o) => o.id === optionId)
        ? optionId
        : undefined;
  const selectedOption = pickedOptionId && pickedOptionId !== "" ? pickedOptionId : undefined;
  const supersedesDecisionId = priorActiveRecordId(state.records, decision);
  state.submitting.add(id);

  try {
    if (state.apiMode) {
      selfWriteWindow.begin(Date.now());
      const res = await fetchWithTimeout("/api/decisions", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "X-Mstar-View-Token": csrfToken(),
        },
        body: JSON.stringify({
          bundleId: decision.bundleId,
          decisionKey: decision.decisionKey,
          targetRevision: decision.targetRevision,
          action,
          selectedOption,
          note,
          supersedesDecisionId,
        }),
      });
      const body = await res.json().catch(() => null);
      if (!res.ok || body?.ok === false) {
        selfWriteWindow.finish(Date.now(), false);
        if (res.status === 403) {
          state.refusal = (body?.refusal ?? {
            status: 403,
            code: "view.out-of-root",
            path: "/api/decisions",
            reason: dict.loadFailed,
            recovery: xt("reloadPage"),
          }) as ViewRefusal;
        } else {
          showToast(`${dict.loadFailed}: HTTP ${res.status}`);
        }
        state.submitting.delete(id);
        renderAll();
        return;
      }
      const receipt = body?.receipt;
      if (!receipt || typeof receipt !== "object" || typeof receipt.decisionId !== "string") {
        selfWriteWindow.finish(Date.now(), false);
        showToast(dict.loadFailed);
        state.submitting.delete(id);
        renderAll();
        return;
      }
      if (Array.isArray(body?.records)) {
        state.records = body.records as OwnerDecisionRecord[];
        rebuildReceipts(state.records);
      } else {
        const updated = supersedeDecision(state.records, receipt as OwnerDecisionRecord);
        state.records = updated.records;
        rebuildReceipts(state.records, new Set(updated.active.map((r) => r.decisionId)));
      }
      selfWriteWindow.finish(Date.now(), true);
      state.serverPending.delete(id);
      state.editing.delete(id);
      state.draftNote.set(id, "");
      state.submitting.delete(id);
      renderAll();
      return;
    }

    const stamp = new Date().toISOString();
    const nextReceiptOrdinal = state.records.filter((record) => record.bundleId === decision.bundleId).length + 1;
    const localRecord: OwnerDecisionRecord = {
      decisionId: `local-${Date.now().toString(36)}-${state.records.length + 1}`,
      receiptId: `OD-${String(nextReceiptOrdinal).padStart(3, "0")}`,
      bundleId: decision.bundleId,
      decisionKey: decision.decisionKey,
      targetRevision: decision.targetRevision,
      action,
      ...(selectedOption !== undefined ? { selectedOption } : {}),
      ...(note !== "" ? { note } : {}),
      ...(supersedesDecisionId !== undefined ? { supersedes: supersedesDecisionId } : {}),
      decidedAt: stamp,
    };
    const updated = supersedeDecision(state.records, localRecord);
    state.records = updated.records;
    rebuildReceipts(state.records, new Set(updated.active.map((r) => r.decisionId)));
    state.editing.delete(id);
    state.draftNote.set(id, "");
    state.submitting.delete(id);
    renderAll();
  } catch (error) {
    selfWriteWindow.finish(Date.now(), false);
    state.submitting.delete(id);
    renderAll();
    showToast(error instanceof Error ? error.message : String(error));
  }
}

async function refreshFromServer(): Promise<void> {
  const missingTarget = (reason?: string, pathOverride?: string): void => {
    const dict = t();
    const locked = state.scopeLocked || state.scope.mode === "target";
    const refusalPath = pathOverride ?? (state.route ? buildCanonicalPacketPath(state.route) : "/api/packets");
    state.activePacketId = "";
    state.activeFileRel = "";
    state.activeRevision = null;
    state.docs.clear();
    state.sseDirty = false;
    state.refusal = {
      status: 404,
      code: "view.target-not-found" as ViewRefusal["code"],
      path: refusalPath,
      reason: reason ?? dict.targetNotFoundReason,
      recovery: locked ? dict.targetNotFoundLockedRecovery : dict.targetNotFoundRecovery,
    };
    renderAll();
  };

  if (state.apiMode) {
    try {
      const res = await fetchWithTimeout("/api/packets");
      const body = await res.json().catch(() => null);
      const parsed = parsePacketsResponse(res.status, res.ok, body);
      if (parsed.kind === "api") {
        state.packets = parsed.packets;
        state.readOnly = parsed.readOnly;
        state.scope = parsed.scope;
      } else if (
        inFocusedMode() &&
        parsed.refusal.status === 404 &&
        parsed.refusal.code === "view.target-not-found"
      ) {
        state.packets = [];
        missingTarget(parsed.refusal.reason, parsed.refusal.path);
        return;
      }
      const dRes = await fetchWithTimeout("/api/decisions");
      if (dRes.ok) {
        const dBody = await dRes.json();
        const lists = decisionListsFromResponse<DecisionItem>(dBody);
        state.serverPending = new Set(lists.pending.map((d) => d.id));
        const records = dBody && !Array.isArray(dBody) ? dBody.records : undefined;
        const refreshed = applyDecisionRefresh(
          { decisions: state.decisions, records: state.records },
          {
            all: lists.all,
            records: Array.isArray(records) ? (records as OwnerDecisionRecord[]) : undefined,
          },
        );
        state.decisions = refreshed.decisions;
        state.records = refreshed.records;
        rebuildReceipts(state.records);
        if (dBody && !Array.isArray(dBody) && typeof dBody.readOnly === "boolean") state.readOnly = dBody.readOnly;
      }
    } catch (error) {
      showToast(error instanceof Error ? error.message : String(error));
    }
  }

  let expectedBundleId: string | null = null;
  if (inFocusedMode()) {
    expectedBundleId =
      state.scope.mode === "target"
        ? state.scope.bundleId
        : `${state.route!.root}:${state.route!.relPath}`;
    if (!state.packets.some((p) => p.bundleId === expectedBundleId)) {
      missingTarget();
      return;
    }
    if (state.refusal?.code === "view.target-not-found") {
      state.refusal = null;
    }
  }

  const pane = document.getElementById("pane-scroll");
  const activeFallbackId = expectedBundleId ?? state.packets[0]?.bundleId ?? "";
  const next = reconcileViewRefresh(
    {
      activePacketId: state.activePacketId || activeFallbackId || null,
      activeFileRel: state.activeFileRel || null,
      scrollTop: pane?.scrollTop ?? 0,
      activeRevision: state.activeRevision,
      pins: state.pins,
    },
    state.packets,
  );
  state.activePacketId = next.activePacketId ?? activeFallbackId;
  state.activeFileRel = next.activeFileRel ?? "";
  state.activeRevision = next.activeRevision;
  state.pins = next.pins;
  sessionStore.setItem("mstar-view-pins", JSON.stringify(state.pins));
  state.docs.clear();
  state.sseDirty = false;
  renderAll();

  const active = activePacket();
  const activeF = active ? activeFile(active) : undefined;
  const docLoads: Promise<void>[] = [];
  if (active && activeF && activeF.kind === "markdown") docLoads.push(loadDoc(active, activeF));
  if (state.splitView) docLoads.push(ensureSplitMarkdown(active));

  const restoreScroll = () => {
    const el = document.getElementById("pane-scroll");
    if (el) el.scrollTop = next.scrollTop;
  };
  restoreScroll();
  await Promise.all(docLoads);
  restoreScroll();
  showToast(xt("viewUpdated"));
}

function renderSseBanner(): void {
  let banner = document.getElementById("sse-banner");
  if (!banner) {
    banner = document.createElement("div");
    banner.id = "sse-banner";
    banner.className = "sse-banner";
    banner.setAttribute("role", "region");
    $("topbar").insertAdjacentElement("afterend", banner);
  }
  const statusText = state.sseConnected ? xt("sseConnected") : xt("sseOffline");
  banner.innerHTML = `<div class="sse-banner-main">
    <span class="sse-status"><span class="dot ${state.sseConnected ? "dot-success" : "dot-warning"}"></span><strong>${esc(xt("sseLive"))}</strong><span class="sse-status-sub">${esc(statusText)}</span></span>
    <label class="sse-auto-label"><input type="checkbox" data-auto-refresh="1"${state.autoRefresh ? " checked" : ""} /><span>${esc(xt("sseAutoRefresh"))}</span></label>
    ${state.sseDirty ? `<span class="sse-dirty-msg" role="status">${esc(xt("sseChanged"))}</span><button type="button" class="btn btn-sm btn-primary" data-sse-refresh="1">${esc(xt("sseRefreshNow"))}</button><button type="button" class="btn btn-sm" data-sse-dismiss="1">${esc(xt("sseDismiss"))}</button>` : `<span class="sse-watch-hint hide-tablet">${esc(xt("sseWatching"))}</span>`}
  </div>`;
}

let refreshTimer: ReturnType<typeof setTimeout> | undefined;
function connectEvents(): void {
  if (typeof EventSource === "undefined" || window.location.protocol === "file:" || !state.apiMode) {
    renderSseBanner();
    return;
  }
  const source = new EventSource("/api/events");
  const onUpdate = () => {
    state.sseDirty = true;
    renderSseBanner();
    if (state.autoRefresh) {
      clearTimeout(refreshTimer);
      refreshTimer = setTimeout(() => void refreshFromServer(), 350);
    }
  };
  const onOwnerDecision = () => {
    if (shouldSuppressSseEvent("owner-decision", selfWriteWindow, Date.now())) return;
    onUpdate();
  };
  source.onopen = () => {
    state.sseConnected = true;
    renderSseBanner();
  };
  source.onerror = () => {
    state.sseConnected = false;
    renderSseBanner();
  };
  source.onmessage = onUpdate;
  source.addEventListener("update", onUpdate);
  source.addEventListener("owner-decision", onOwnerDecision);
}

async function openPlanPointer(planPath: string): Promise<void> {
  const root: ViewRoot = activePacket()?.root ?? "notes";
  if (!state.apiMode) {
    state.refusal = {
      status: 403,
      code: "view.out-of-root",
      path: planPath,
      reason:
        state.locale === "zh"
          ? "该 plan_path 指针位于三个开放根目录之外，仅作为只读元数据保留"
          : "This plan_path pointer lives outside the three open roots and is kept as read-only metadata",
      recovery:
        state.locale === "zh"
          ? "返回 Packet 视图，选择 notes / iterations / evidence 内的文件"
          : "Return to the packet view and choose a file under notes, iterations, or evidence",
    };
    renderAll();
    return;
  }
  try {
    const res = await fetchWithTimeout(
      `/api/document?root=${encodeURIComponent(root)}&relPath=${encodeURIComponent(planPath)}`,
    );
    const body = await res.json().catch(() => null);
    if (!res.ok || body?.ok === false) {
      state.refusal = (body?.refusal ?? {
        status: res.status || 403,
        code: "view.out-of-root",
        path: planPath,
        reason: xt("refusalTitle"),
        recovery: xt("backToPacket"),
      }) as ViewRefusal;
      renderAll();
    } else {
      showToast(t().documentUnavailable);
    }
  } catch (error) {
    showToast(error instanceof Error ? error.message : String(error));
  }
}

function scrollToHeading(fragment: string | null): void {
  if (!fragment) return;
  document.getElementById(fragment)?.scrollIntoView({ behavior: "smooth", block: "start" });
}

async function openViewLink(rootRaw: string, rootRelPath: string, fragment: string | null = null): Promise<void> {
  if (rootRaw !== "notes" && rootRaw !== "iterations" && rootRaw !== "evidence") return;
  const root = rootRaw as ViewRoot;
  if (state.scope.mode === "target" || state.scopeLocked) {
    const current = activePacket();
    const file = current && current.root === root
      ? current.files.find((f) => f.relPath === rootRelPath)
      : undefined;
    if (!current || !file) {
      if (typeof document !== "undefined") showToast(xt("outOfScopeLink"));
      return;
    }
    await selectFile(current.bundleId, file.relPath);
    scrollToHeading(fragment);
    return;
  }
  for (const packet of state.packets) {
    if (packet.root !== root) continue;
    const file = packet.files.find((f) => f.relPath === rootRelPath);
    if (file) {
      await selectFile(packet.bundleId, file.relPath);
      scrollToHeading(fragment);
      return;
    }
  }
  if (!state.apiMode) {
    showToast(t().documentUnavailable);
    return;
  }
  try {
    const res = await fetchWithTimeout(
      `/api/document?root=${encodeURIComponent(root)}&relPath=${encodeURIComponent(rootRelPath)}`,
    );
    const body = await res.json().catch(() => null);
    if (!res.ok || body?.ok === false) {
      state.refusal = (body?.refusal ?? body) as ViewRefusal;
      renderAll();
    } else {
      const doc = (body?.document ?? body) as ViewRenderedDocument;
      state.adhocDoc = { root, relPath: rootRelPath, doc };
      renderMain();
      scrollToHeading(fragment);
    }
  } catch (error) {
    showToast(error instanceof Error ? error.message : String(error));
  }
}

let toastTimer: ReturnType<typeof setTimeout> | undefined;
function showToast(message: string): void {
  const slot = $("toast-slot");
  slot.innerHTML = `<div class="toast">${esc(message)}</div>`;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => {
    slot.innerHTML = "";
  }, 2200);
}

let copyLinkTimer: ReturnType<typeof setTimeout> | undefined;
async function copyDeeplink(): Promise<void> {
  const packet = activePacket();
  if (!packet) return;
  const file = activeFile(packet);
  const url = buildDeeplinkUrl(packet, state.mainView === "full" ? file?.relPath : null);
  const dict = t();
  let ok = false;
  try {
    if (navigator.clipboard?.writeText) {
      await navigator.clipboard.writeText(url);
      ok = true;
    }
  } catch {
    ok = false;
  }
  if (!ok && typeof document !== "undefined") {
    try {
      const area = document.createElement("textarea");
      area.value = url;
      area.setAttribute("readonly", "");
      area.style.position = "fixed";
      area.style.left = "-9999px";
      document.body.appendChild(area);
      area.select();
      ok = typeof document.execCommand === "function" ? document.execCommand("copy") : false;
      area.remove();
    } catch {
      ok = false;
    }
  }
  const btn = document.getElementById("copy-deeplink-btn");
  if (ok) {
    state.copyLinkActive = true;
    clearTimeout(copyLinkTimer);
    copyLinkTimer = setTimeout(() => {
      state.copyLinkActive = false;
      const currentBtn = document.getElementById("copy-deeplink-btn");
      if (currentBtn) {
        currentBtn.classList.remove("is-copied");
        currentBtn.textContent = t().copyLink;
      }
    }, 1800);
    if (btn) {
      btn.classList.add("is-copied");
      btn.textContent = dict.linkCopied;
    }
    showToast(dict.linkCopied);
    return;
  }
  state.copyLinkActive = false;
  clearTimeout(copyLinkTimer);
  if (btn) {
    btn.classList.remove("is-copied");
    btn.textContent = dict.copyLink;
  }
  showToast(`${dict.copySelected}: ${url}`);
}

async function copyDrawerSummary(): Promise<void> {
  const dict = t();
  const text = state.drawerTab === "decisions" ? buildDecisionsMarkdown() : buildPinsMarkdown();
  const area = $("digest-textarea") as HTMLTextAreaElement | null;
  try {
    await navigator.clipboard.writeText(text);
    $("copy-status").textContent = dict.copied;
  } catch {
    if (area) {
      area.focus();
      area.select();
    }
    $("copy-status").textContent = dict.copySelected;
  }
}

function openLightbox(src: string, alt: string): void {
  if (!isSafeImageSource(src)) return;
  $("lightbox-title").textContent = alt || "Preview";
  $("lightbox-meta").textContent = src.startsWith("data:") ? "inline svg" : src;
  $("lightbox-img-wrap").innerHTML = `<img src="${esc(src)}" alt="${esc(alt)}" />`;
  $("lightbox-img-wrap").dataset.zoom = "fit";
  $("lightbox").classList.remove("hidden");
  for (const btn of document.querySelectorAll<HTMLButtonElement>("#lightbox-zoom button")) {
    btn.setAttribute("aria-pressed", String(btn.dataset.zoom === "fit"));
  }
}

function isSafeImageSource(src: string): boolean {
  return src.startsWith("data:image/") || src.startsWith("/") || src.startsWith("./") || src.startsWith("../");
}

function closeLightbox(): void {
  $("lightbox").classList.add("hidden");
  $("lightbox-img-wrap").innerHTML = "";
}

let curtainDragging = false;

function setCurtainFromClientX(clientX: number): void {
  const shell = document.querySelector<HTMLElement>("[data-curtain-shell]");
  if (!shell) return;
  const rect = shell.getBoundingClientRect();
  if (rect.width <= 0) return;
  const pct = clampCurtainPosition(((clientX - rect.left) / rect.width) * 100);
  state.curtainPct = pct;
  shell.style.setProperty("--curtain", `${pct}%`);
  const range = document.querySelector<HTMLInputElement>("[data-curtain-range]");
  if (range) range.value = String(pct);
  const readout = document.querySelector<HTMLElement>("[data-curtain-readout]");
  if (readout) readout.textContent = `${Math.round(pct)}%`;
}

function bindEvents(): void {
  document.addEventListener("click", (event) => {
    const target = event.target as HTMLElement;
    const closest = (selector: string) => target.closest(selector) as HTMLElement | null;

    const deviceBtn = closest("[data-set-device]");
    if (deviceBtn) {
      state.device = deviceBtn.dataset.setDevice!;
      renderChrome();
      return;
    }
    if (closest("[data-curtain-shell]")) return;
    if (closest("[data-sse-refresh]")) {
      void refreshFromServer();
      return;
    }
    if (closest("[data-sse-dismiss]")) {
      state.sseDirty = false;
      renderSseBanner();
      return;
    }
    const protoRevBtn = closest("[data-proto-rev]");
    if (protoRevBtn) {
      const relPath = protoRevBtn.dataset.protoRev!;
      const packet = activePacket();
      const file = packet?.files.find((f) => f.relPath === relPath);
      if (packet && file) {
        void selectFile(packet.bundleId, file.relPath);
      }
      return;
    }
    const protoWidthBtn = closest("[data-proto-width]");
    if (protoWidthBtn) {
      const raw = protoWidthBtn.dataset.protoWidth!;
      state.protoWidth = raw === "fit" ? "fit" : Number(raw) || 1440;
      for (const btn of document.querySelectorAll<HTMLButtonElement>("[data-proto-width]")) {
        btn.setAttribute("aria-pressed", String(btn.dataset.protoWidth === String(state.protoWidth)));
      }
      const frame = document.querySelector<HTMLIFrameElement>(".proto-frame");
      if (frame) frame.style.width = protoFrameWidth(state.protoWidth);
      return;
    }
    if (closest("[data-proto-split]")) {
      state.splitView = !state.splitView;
      renderMain();
      if (state.splitView) void ensureSplitMarkdown(activePacket());
      return;
    }
    const evidModeBtn = closest("[data-evid-mode]");
    if (evidModeBtn) {
      state.evidMode = evidModeBtn.dataset.evidMode === "curtain" ? "curtain" : "sbs";
      renderMain();
      return;
    }
    const evidLeftBtn = closest("[data-evid-left]");
    if (evidLeftBtn) {
      state.evidLeftSlot = evidLeftBtn.dataset.evidLeft!;
      renderMain();
      return;
    }
    const evidCpBtn = closest("[data-evid-cp]");
    if (evidCpBtn) {
      state.activeCheckpoint = evidCpBtn.dataset.evidCp!;
      renderMain();
      return;
    }
    const evidScenarioBtn = closest("[data-evid-scenario]");
    if (evidScenarioBtn) {
      state.evidScenario = evidScenarioBtn.dataset.evidScenario!;
      renderMain();
      return;
    }
    const planBtn = closest("[data-plan-path]");
    if (planBtn) {
      void openPlanPointer(planBtn.dataset.planPath!);
      return;
    }
    const adhocBack = closest("[data-adhoc-back]");
    if (adhocBack) {
      state.adhocDoc = null;
      renderAll();
      return;
    }
    const zoomImageBtn = closest("[data-zoom-image]");
    if (zoomImageBtn && !target.closest(".curtain-shell")) {
      openLightbox(zoomImageBtn.dataset.zoomImage!, zoomImageBtn.getAttribute("alt") ?? "");
      return;
    }
    const viewLink = closest('.doc-body a[href^="/view/"]') as HTMLAnchorElement | null;
    if (viewLink) {
      event.preventDefault();
      const link = parseViewLinkHref(viewLink.getAttribute("href") ?? "", window.location.origin);
      if (link) void openViewLink(link.root, link.relPath, link.fragment);
      return;
    }
    const localeBtn = closest("[data-set-locale]");
    if (localeBtn) {
      const next = localeBtn.dataset.setLocale as Locale;
      state.locale = next;
      saveLocale(localStore, next);
      renderAll();
      return;
    }
    const rootBtn = closest("[data-root]");
    if (rootBtn) {
      setPacketFilter({ root: rootBtn.dataset.root as RootFilter });
      renderChrome();
      renderSidebar();
      return;
    }
    const moreBtn = closest("[data-load-more-packets]");
    if (moreBtn) {
      state.sidebarVisibleCount = Math.min(
        filteredSidebarPackets().length,
        state.sidebarVisibleCount + SIDEBAR_PAGE_SIZE,
      );
      renderSidebar();
      document.querySelector<HTMLButtonElement>("[data-load-more-packets]")?.focus();
      return;
    }
    if (closest("[data-copy-deeplink]")) {
      void copyDeeplink();
      return;
    }
    const focusDecisionBtn = closest("[data-focus-decision]");
    const mainTabBtn = closest("[data-main-tab]");
    if (mainTabBtn) {
      state.mainView = mainTabBtn.dataset.mainTab === "full" ? "full" : "quick";
      renderAll();
      return;
    }
    if (focusDecisionBtn) {
      const id = focusDecisionBtn.dataset.focusDecision!;
      state.navOpen = false;
      state.mainView = "full";
      state.focusedDecisionId = id;
      renderAll();
      setFocusDecision(id);
      return;
    }
    const fileBtn = closest("[data-select-file]");
    if (fileBtn) {
      const [bundleId, relPath] = splitPair(fileBtn.dataset.selectFile!);
      void selectFile(bundleId, relPath);
      return;
    }
    const pktBtn = closest("[data-select-pkt]");
    if (pktBtn) {
      selectPacket(pktBtn.dataset.selectPkt!);
      return;
    }
    const scrollBtn = closest("[data-scroll-id]");
    if (scrollBtn) {
      document.getElementById(scrollBtn.dataset.scrollId!)?.scrollIntoView({ behavior: "smooth", block: "start" });
      return;
    }
    const openPinBtn = closest("[data-pin-open]");
    if (openPinBtn) {
      state.pinDraftTarget = state.pinDraftTarget === openPinBtn.dataset.pinOpen ? null : openPinBtn.dataset.pinOpen!;
      state.mainView = "full";
      renderMain();
      document.getElementById("pin-text-input")?.focus();
      return;
    }
    if (closest("[data-pin-cancel]")) {
      state.pinDraftTarget = null;
      renderMain();
      return;
    }
    const savePinBtn = closest("[data-pin-save]");
    if (savePinBtn) {
      const input = document.getElementById("pin-text-input") as HTMLTextAreaElement | null;
      const text = (input?.value ?? "").trim();
      if (text) {
        state.pins = addPin(sessionStore, {
          id: `pin-${Date.now().toString(36)}`,
          target: savePinBtn.dataset.pinSave!,
          text,
        });
      }
      state.pinDraftTarget = null;
      renderAll();
      return;
    }
    const delPinBtn = closest("[data-del-pin]");
    if (delPinBtn) {
      state.pins = removePin(sessionStore, delPinBtn.dataset.delPin!);
      renderChrome();
      renderDrawer();
      return;
    }
    const drawerTabBtn = closest("[data-drawer-tab]");
    if (drawerTabBtn) {
      state.drawerTab = drawerTabBtn.dataset.drawerTab as "decisions" | "pins";
      renderChrome();
      renderDrawer();
      return;
    }
    if (closest("[data-refusal-reset]")) {
      state.refusal = null;
      const targetPacket = state.packets.find((p) => p.bundleId === state.activePacketId) ?? state.packets[0];
      if (targetPacket) selectPacket(targetPacket.bundleId);
      else renderAll();
      return;
    }
    if (closest("[data-refusal-reload]")) {
      window.location.reload();
      return;
    }

    const noteInput = target.closest("[data-d-note]") as HTMLInputElement | null;
    if (noteInput) return;

    const pickBtn = closest("[data-d-pick]");
    if (pickBtn) {
      const [id, optId] = splitPair(pickBtn.dataset.dPick!);
      state.selectedOption.set(id, optId);
      renderMain();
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
      renderMain();
      return;
    }
    const cancelBtn = closest("[data-d-cancel]");
    if (cancelBtn) {
      state.editing.delete(cancelBtn.dataset.dCancel!);
      renderMain();
      return;
    }

    const lightboxImg = target.closest("#lightbox-img-wrap img") as HTMLImageElement | null;
    if (lightboxImg) {
      const mode = $("lightbox-img-wrap").dataset.zoom === "fit" ? "full" : "fit";
      $("lightbox-img-wrap").dataset.zoom = mode;
      for (const btn of document.querySelectorAll<HTMLButtonElement>("#lightbox-zoom button")) {
        btn.setAttribute("aria-pressed", String(btn.dataset.zoom === mode));
      }
      return;
    }
    const img = target.closest(".md img, .evid-panel img, .single-image-card img") as HTMLImageElement | null;
    if (img) {
      openLightbox(img.getAttribute("src") ?? img.src, img.alt);
      return;
    }
    if (closest("#lightbox-close-btn") || target.id === "lightbox" || target.id === "lightbox-stage") closeLightbox();
    const zoomBtn = closest("#lightbox-zoom [data-zoom]");
    if (zoomBtn) {
      const mode = zoomBtn.dataset.zoom!;
      $("lightbox-img-wrap").dataset.zoom = mode;
      for (const btn of document.querySelectorAll<HTMLButtonElement>("#lightbox-zoom button")) {
        btn.setAttribute("aria-pressed", String(btn.dataset.zoom === mode));
      }
      return;
    }

    if (target.id === "theme-toggle-btn" || target.closest("#theme-toggle-btn")) {
      state.theme = state.theme === "dark" ? "light" : "dark";
      localStore.setItem(THEME_KEY, state.theme);
      renderChrome();
      return;
    }
    if (target.id === "drawer-btn" || target.closest("#drawer-btn")) {
      state.drawerOpen = !state.drawerOpen;
      renderChrome();
      renderDrawer();
      return;
    }
    if (target.id === "notes-close-btn" || target.closest("#notes-close-btn") || target.id === "backdrop") {
      state.drawerOpen = false;
      renderChrome();
      return;
    }
    if (target.id === "copy-drawer-btn" || target.closest("#copy-drawer-btn")) {
      void copyDrawerSummary();
      return;
    }
    if (target.id === "select-drawer-btn" || target.closest("#select-drawer-btn")) {
      const area = $("digest-textarea") as HTMLTextAreaElement | null;
      area?.focus();
      area?.select();
      $("copy-status").textContent = t().copySelected;
      return;
    }
    if (target.id === "clear-pins-btn" || target.closest("#clear-pins-btn")) {
      state.pins = clearPins(sessionStore);
      renderChrome();
      renderDrawer();
      return;
    }
    if (target.id === "needs-decision-filter-btn" || target.closest("#needs-decision-filter-btn")) {
      setPacketFilter({ pendingOnly: !state.pendingOnly });
      renderChrome();
      renderSidebar();
      return;
    }
    if (target.id === "next-pending-btn" || target.closest("#next-pending-btn")) {
      jumpNextPending();
      return;
    }
    if (target.id === "mobile-nav-btn" || target.closest("#mobile-nav-btn")) {
      state.navOpen = !state.navOpen;
      renderChrome();
      return;
    }
    if (target.id === "sidebar-backdrop") {
      state.navOpen = false;
      renderChrome();
    }
  });

  document.addEventListener("input", (event) => {
    const el = event.target as HTMLInputElement | HTMLTextAreaElement;
    if (el.id === "search-input") {
      setPacketFilter({ search: el.value });
      renderSidebar();
    } else if (el.dataset.dNote) {
      state.draftNote.set(el.dataset.dNote, el.value);
    } else if (el.dataset.curtainRange !== undefined) {
      const pct = clampCurtainPosition(Number(el.value));
      state.curtainPct = pct;
      document.querySelector<HTMLElement>("[data-curtain-shell]")?.style.setProperty("--curtain", `${pct}%`);
      const readout = document.querySelector<HTMLElement>("[data-curtain-readout]");
      if (readout) readout.textContent = `${Math.round(pct)}%`;
    }
  });

  $("sidebar-list").addEventListener(
    "toggle",
    (event) => {
      const details = event.target as HTMLDetailsElement | null;
      const bundleId = details?.dataset?.processFiles;
      if (!details || !bundleId || !details.isConnected) return;
      const renderedOpen = details.dataset.renderedOpen === "true";
      state.processGroupsOpen = processGroupToggle(
        state.processGroupsOpen,
        bundleId,
        details.open,
        renderedOpen,
      );
      details.dataset.renderedOpen = String(details.open);
    },
    true,
  );

  $("sidebar-list").addEventListener(
    "scroll",
    () => {
      const list = $("sidebar-list");
      if (list.scrollHeight - list.scrollTop - list.clientHeight > 120) return;
      const total = filteredSidebarPackets().length;
      if (state.sidebarVisibleCount >= total) return;
      state.sidebarVisibleCount = Math.min(total, state.sidebarVisibleCount + SIDEBAR_PAGE_SIZE);
      renderSidebar();
    },
    { passive: true },
  );

  document.addEventListener("change", (event) => {
    const el = event.target as HTMLInputElement | HTMLSelectElement;
    if (el.dataset.evidAttempt !== undefined) {
      state.evidAttempts.set(el.dataset.evidAttempt, el.value);
      renderMain();
      return;
    }
    if (el.dataset.autoRefresh !== undefined) {
      state.autoRefresh = (el as HTMLInputElement).checked;
      localStore.setItem(AUTO_REFRESH_KEY, state.autoRefresh ? "1" : "0");
      if (state.autoRefresh && state.sseDirty) void refreshFromServer();
      else renderSseBanner();
    }
  });

  document.addEventListener("pointerdown", (event) => {
    const handle = (event.target as HTMLElement).closest("[data-curtain-handle]");
    if (!handle) return;
    curtainDragging = true;
    event.preventDefault();
    setCurtainFromClientX(event.clientX);
  });
  window.addEventListener("pointermove", (event) => {
    if (curtainDragging) setCurtainFromClientX(event.clientX);
  });
  const endDrag = () => {
    curtainDragging = false;
  };
  window.addEventListener("pointerup", endDrag);
  window.addEventListener("pointercancel", endDrag);

  document.addEventListener("keydown", (event) => {
    if (event.key === "Escape") {
      closeLightbox();
      state.drawerOpen = false;
      state.navOpen = false;
      renderChrome();
      renderDrawer();
      return;
    }
    const tag = (event.target as HTMLElement | null)?.tagName;
    const inField = tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT";
    if (inField || event.metaKey || event.ctrlKey || event.altKey) return;
    const key = event.key.toLowerCase();
    if (key === "n") {
      event.preventDefault();
      jumpNextPending();
    } else if (key === "/" && !inFocusedMode()) {
      event.preventDefault();
      ($("search-input") as HTMLInputElement).focus();
    } else if ((key === "j" || key === "k") && !inFocusedMode()) {
      const filtered = filteredSidebarPackets();
      if (filtered.length === 0) return;
      event.preventDefault();
      const next = adjacentFilteredPacket(filtered, activePacket()?.bundleId ?? null, key === "j" ? 1 : -1);
      if (next) selectPacket(next.bundleId);
    }
  });
}

async function loadDocumentContent(): Promise<void> {
  const packet = activePacket();
  if (!packet) return;
  const file = activeFile(packet);
  if (file && file.kind === "markdown") await loadDoc(packet, file);
}

function applyInitialTargetResolution(parsedLoc: ParsedDeeplinkLocation): void {
  state.route = parsedLoc.route;
  state.scopeLocked = parsedLoc.scopeLocked;
  state.focusedDecisionId = null;

  let targetPacket: PacketItem | undefined;
  if (state.scope.mode === "target") {
    targetPacket = state.packets.find((p) => p.bundleId === state.scope.bundleId) ?? state.packets[0];
  } else if (parsedLoc.route !== null) {
    const expectedBundleId = `${parsedLoc.route.root}:${parsedLoc.route.relPath}`;
    targetPacket = state.packets.find((p) => p.bundleId === expectedBundleId);
    if (!targetPacket) {
      const dict = t();
      state.activePacketId = "";
      state.activeFileRel = "";
      state.activeRevision = null;
      state.refusal = {
        status: 404,
        code: "view.target-not-found" as ViewRefusal["code"],
        path: buildCanonicalPacketPath(parsedLoc.route),
        reason: dict.targetNotFoundReason,
        recovery: parsedLoc.scopeLocked ? dict.targetNotFoundLockedRecovery : dict.targetNotFoundRecovery,
      };
      return;
    }
  } else {
    targetPacket = state.packets[0];
  }

  if (!targetPacket) {
    state.activePacketId = "";
    state.activeFileRel = "";
    state.activeRevision = null;
    return;
  }

  state.activePacketId = targetPacket.bundleId;
  const scopeFile = state.scope.mode === "target" ? state.scope.file : undefined;
  const explicitFile =
    matchPacketFile(targetPacket, parsedLoc.file) ?? matchPacketFile(targetPacket, scopeFile);
  const matchedFile = explicitFile ?? targetPacket.files[0];
  state.activeFileRel = matchedFile?.relPath ?? "";
  state.activeRevision = matchedFile?.kind === "prototype" ? (matchedFile.revision ?? null) : null;

  if (parsedLoc.decision) {
    const matchedDecision = state.decisions.find(
      (d) =>
        d.bundleId === targetPacket!.bundleId &&
        (d.decisionKey === parsedLoc.decision || d.id === parsedLoc.decision),
    );
    if (matchedDecision) {
      state.focusedDecisionId = matchedDecision.id;
      state.lastSpotlightId = matchedDecision.id;
    }
  }
  state.mainView = explicitFile || state.focusedDecisionId !== null ? "full" : "quick";
}

async function boot(): Promise<void> {
  state.locale = resolveSessionLocale(document.documentElement.dataset.msLang, localStore, navigator.language);
  const savedTheme = localStore.getItem(THEME_KEY);
  state.theme = savedTheme === "dark" ? "dark" : "light";
  state.autoRefresh = localStore.getItem(AUTO_REFRESH_KEY) === "1";

  const loc = typeof window !== "undefined" && window.location ? window.location : null;
  const parsedLoc = parseDeeplinkLocation(loc?.pathname ?? "/", loc?.search ?? "");
  if (loc && window.history?.replaceState) {
    const cleaned = stripTokenFromSearch(loc.pathname, loc.search, loc.hash ?? "");
    if (cleaned !== null) window.history.replaceState(null, "", cleaned);
  }

  if (window.location.protocol === "file:") {
    state.packets = makeFixturePackets();
    state.decisions = makeFixtureDecisions();
    state.scope = { mode: "all" };
    applyInitialTargetResolution(parsedLoc);
  } else {
    try {
      const res = await fetchWithTimeout("/api/packets");
      const body = await res.json().catch(() => null);
      const parsed = parsePacketsResponse(res.status, res.ok, body);
      if (parsed.kind === "error") {
        state.packets = [];
        state.decisions = [];
        state.refusal = parsed.refusal;
      } else {
        state.packets = parsed.packets;
        state.apiMode = true;
        state.readOnly = parsed.readOnly;
        state.scope = parsed.scope;
        const dRes = await fetchWithTimeout("/api/decisions");
        if (dRes.ok) {
          const dBody = await dRes.json();
          const lists = decisionListsFromResponse<DecisionItem>(dBody);
          state.decisions = lists.all;
          state.serverPending = new Set(lists.pending.map((d) => d.id));
          if (dBody && !Array.isArray(dBody) && typeof dBody.readOnly === "boolean") state.readOnly = dBody.readOnly;
          const records = dBody && !Array.isArray(dBody) ? dBody.records : undefined;
          if (Array.isArray(records)) {
            state.records = records;
            rebuildReceipts(state.records);
          }
        }
        applyInitialTargetResolution(parsedLoc);
      }
    } catch (error) {
      state.packets = [];
      state.decisions = [];
      state.refusal = bootFailureRefusal(error);
    }
  }

  bindEvents();
  renderAll();
  if (state.packets.length > 0 && !state.refusal) await loadDocumentContent();
  renderAll();
  if (state.focusedDecisionId) setFocusDecision(state.focusedDecisionId);
  connectEvents();
}

if (typeof document === "undefined") {
  Object.assign(globalThis, {
    __mstarViewTest: {
      state,
      renderPrototypeViewer,
      renderEvidenceBar,
      renderEvidenceSection,
      renderCurrentPacketRailHtml,
      renderDecisionCard,
      renderQuickNotesHtml,
      renderMainTabBar,
      renderMainContentHtml,
      renderMainHeaderActions,
      renderRefusalHtml,
      bindEvents,
      selectPacket,
      selectFile,
      jumpNextPending,
      buildDeeplinkUrl,
      syncFocusedLocation,
      applyInitialTargetResolution,
      currentScopedDecisions,
      scopedReceipts,
      openViewLink,
      refreshFromServer,
      copyDeeplink,
      buildDecisionsMarkdown,
      inFocusedMode,
      canShowBackToAll,
      toEvidenceCapture,
      makeFixturePackets,
      makeFixtureDecisions,
      isProcessGroupOpen,
      withProcessGroupOpen,
      processGroupToggle,
    },
  });
} else {
  void boot();
}
