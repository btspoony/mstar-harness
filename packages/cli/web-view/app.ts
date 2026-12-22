import type {
  ViewDecisionOption,
  ViewEvidenceSummary,
  ViewFile,
  ViewPacket,
  ViewPendingDecision,
  ViewRefusal,
  ViewRenderedDocument,
  ViewRoot,
  ViewTocEntry,
} from "../../engine/src/domains/view/types";
import {
  dictionaries,
  loadLocale,
  localizeDecision,
  saveLocale,
  type Locale,
} from "./locale";
import {
  VIEWPORT_PRESETS,
  addPin,
  clearPins,
  filterPackets,
  loadPins,
  nextPendingDecision,
  removePin,
  type PacketFilter,
  type ReviewPin,
} from "./state";

type PacketItem = ViewPacket & { pendingCount: number };
type DecisionItem = ViewPendingDecision & { id: string; rationale?: string };
type KeyValueStore = { getItem(key: string): string | null; setItem(key: string, value: string): void };
type Receipt = {
  id: string;
  decisionId: string;
  bundleId: string;
  targetRevision: string;
  action: string;
  note: string;
  timestamp: string;
  status: "active" | "superseded";
};

type RootFilter = PacketFilter["root"];

const THEME_KEY = "mstar-view-theme";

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

function formatCount(template: string, n: number): string {
  return template.replace("{n}", String(n));
}

function fileBasename(relPath: string): string {
  const parts = relPath.split("/");
  return parts[parts.length - 1] || relPath;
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
      relPath: "notes/2026-12-23/checkout",
      bundleDir: "notes/2026-12-23/checkout",
      pendingCount: 2,
      files: [
        { relPath: "notes/2026-12-23/checkout/goal-contract.md", kind: "markdown" },
        { relPath: "notes/2026-12-23/checkout/notes.md", kind: "markdown" },
      ],
    },
    {
      root: "iterations",
      bundleId: "billing",
      title: "Billing Invoice Stack",
      relPath: "iterations/iter-billing",
      bundleDir: "iterations/iter-billing",
      pendingCount: 1,
      files: [{ relPath: "iterations/iter-billing/goal-contract.md", kind: "markdown" }],
    },
    {
      root: "evidence",
      bundleId: "verify-checkout",
      title: "Checkout UI Verify Pack",
      relPath: "evidence/verify-ui",
      bundleDir: "evidence/verify-ui",
      evidence: {
        verdict: "needs-attention",
        verificationSurface: "browser",
        verificationCadence: "async-sidecar",
        baseSha: "4e8a91c",
        checkpoints: ["CP1"],
        goalContractRevision: "r3",
        prototypeRevision: "p2",
      },
      pendingCount: 1,
      files: [
        { relPath: "evidence/verify-ui/digest.md", kind: "markdown" },
        { relPath: "evidence/verify-ui/captures/cp1.png", kind: "image" },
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
      id: "D3",
      bundleId: "billing",
      decisionKey: "decision-billing-rev",
      targetRevision: "p2",
      kind: "choice",
      title: "Invoice density: choose the billing table rhythm",
      prompt: "Should invoice rows stay compact (32px) or move to a comfortable 40px rhythm for bulk review?",
      rationale: "Keep row density aligned with the harness design tokens.",
      options: [
        { id: "opt-a", label: "Compact 32px rows — matches harness tables (Recommended)", recommended: true },
        { id: "opt-b", label: "Comfortable 40px rows — roomier touch targets", recommended: false },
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

function fixtureDocFor(file: ViewFile): ViewRenderedDocument {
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
  root: RootFilter;
  pendingOnly: boolean;
  search: string;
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
  root: "all",
  pendingOnly: false,
  search: "",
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
};

function t(): Record<string, string> {
  return dictionaries[state.locale];
}

function $(id: string): HTMLElement {
  const el = document.getElementById(id);
  if (!el) throw new Error(`missing element #${id}`);
  return el;
}

function activePacket(): PacketItem | undefined {
  return state.packets.find((p) => p.bundleId === state.activePacketId) ?? state.packets[0];
}

function activeFile(packet: PacketItem): ViewFile | undefined {
  return packet.files.find((f) => f.relPath === state.activeFileRel) ?? packet.files[0];
}

function pendingCountFor(bundleId: string): number {
  const ids = new Set(state.decisions.filter((d) => d.bundleId === bundleId).map((d) => d.id));
  if (ids.size === 0) return 0;
  const decided = new Set(
    state.receipts.filter((r) => r.status === "active" && ids.has(r.decisionId)).map((r) => r.decisionId),
  );
  return [...ids].filter((id) => !decided.has(id)).length;
}

function totalPending(): number {
  const ids = new Set(state.decisions.map((d) => d.id));
  const decided = new Set(
    state.receipts.filter((r) => r.status === "active" && ids.has(r.decisionId)).map((r) => r.decisionId),
  );
  return [...ids].filter((id) => !decided.has(id)).length;
}

function isDecided(id: string): boolean {
  return state.receipts.some((r) => r.decisionId === id && r.status === "active");
}

function activeReceipt(id: string): Receipt | undefined {
  return state.receipts.find((r) => r.decisionId === id && r.status === "active");
}

function historyCount(id: string): number {
  return state.receipts.filter((r) => r.decisionId === id && r.status === "superseded").length;
}

function docKey(root: ViewRoot, relPath: string): string {
  return `${root}:${relPath}`;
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

async function loadDoc(packet: PacketItem, file: ViewFile): Promise<void> {
  const key = docKey(packet.root, file.relPath);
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

function renderChrome(): void {
  const dict = t();
  const pending = totalPending();
  document.title = dict.appTitle;
  document.documentElement.lang = state.locale === "zh" ? "zh-CN" : "en";
  document.documentElement.dataset.msTheme = state.theme;

  $("app-title").textContent = dict.appTitle;
  const modePill = $("mode-status-pill");
  modePill.textContent = state.apiMode ? dict.apiMode : dict.offlineDemo;
  modePill.className = `pill pill-mono hide-tablet ${state.apiMode ? "pill-success" : "pill-neutral"}`;

  const spotlight = $("spotlight-bar");
  spotlight.dataset.state = pending > 0 ? "pending" : "done";
  $("spotlight-dot").className = `dot ${pending > 0 ? "dot-warning" : "dot-success"}`;
  $("spotlight-text").textContent = pending > 0 ? formatCount(dict.decisionsWaiting, pending) : dict.allDecided;
  const nextBtn = $("next-pending-btn") as HTMLButtonElement;
  nextBtn.textContent = `${dict.nextPending} →`;
  nextBtn.disabled = pending === 0;

  $("theme-toggle-btn").setAttribute("aria-label", dict.themeToggle);
  $("theme-toggle-btn").setAttribute("title", dict.themeToggle);
  $("mobile-nav-btn").setAttribute("aria-label", dict.openMenu);
  $("mobile-nav-btn").setAttribute("aria-expanded", String(state.navOpen));
  $("workbench").dataset.navOpen = String(state.navOpen);
  $("drawer-btn-label").textContent = dict.openDrawer;
  $("drawer-count-badge").textContent = String(state.pins.length);
  $("drawer-btn").setAttribute("aria-expanded", String(state.drawerOpen));
  $("notes-drawer").classList.toggle("hidden", !state.drawerOpen);
  $("backdrop").classList.toggle("hidden", !state.drawerOpen);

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

  $("sidebar-foot").textContent = `${state.packets.length} packets · notes / iterations / evidence`;
  $("notes-drawer-title").textContent = dict.openDrawer;
  $("drawer-subtitle").textContent = dict.drawerSubtitle;
  $("notes-close-btn").setAttribute("aria-label", dict.closeDrawer);
  $("dtab-decisions").textContent = `${dict.decisionsTab} (${state.receipts.filter((r) => r.status === "active").length})`;
  $("dtab-decisions").setAttribute("aria-selected", String(state.drawerTab === "decisions"));
  $("dtab-pins").textContent = `${dict.pins} (${state.pins.length})`;
  $("dtab-pins").setAttribute("aria-selected", String(state.drawerTab === "pins"));
  ($("copy-drawer-btn") as HTMLButtonElement).textContent = dict.copySummary;
  ($("select-drawer-btn") as HTMLButtonElement).textContent = dict.copySummary;
  $("lightbox-close-btn").textContent = `${dict.closeLightbox} (Esc)`;
}

function renderSidebar(): void {
  const dict = t();
  const filtered = filterPackets(state.packets, state);
  const list = $("sidebar-list");
  if (filtered.length === 0) {
    list.innerHTML = `<div class="empty-state">${esc(dict.noPackets)}</div>`;
    return;
  }
  list.innerHTML = filtered
    .map((pkt) => {
      const pend = pendingCountFor(pkt.bundleId);
      const active = pkt.bundleId === activePacket()?.bundleId;
      const badge =
        pend > 0
          ? `<span class="pill pill-warning pill-mono">${pend} ${state.locale === "zh" ? "项待决" : "pending"}</span>`
          : `<span class="pill pill-success pill-mono">✓ ${esc(dict.decided)}</span>`;
      const files = active
        ? `<div class="packet-files">${pkt.files
            .map(
              (file) =>
                `<button type="button" class="packet-file-btn${file.relPath === state.activeFileRel ? " is-active" : ""}" data-select-file="${esc(pkt.bundleId)}|${esc(file.relPath)}"><span class="packet-file-label">${esc(fileBasename(file.relPath))}</span>${file.revision ? `<span class="mono">${esc(file.revision)}</span>` : ""}</button>`,
            )
            .join("")}</div>`
        : "";
      return `<div class="packet-card${active ? " is-active" : ""}">
        <button type="button" class="packet-btn" data-select-pkt="${esc(pkt.bundleId)}">
          <div class="packet-row-top"><span class="packet-title"><span class="dot ${pend > 0 ? "dot-warning" : "dot-success"}"></span>${esc(pkt.title)}</span></div>
          <div class="packet-sub">${esc(pkt.relPath)}</div>
          <div class="packet-meta"><span class="pill pill-neutral pill-mono">${esc(pkt.root)}</span>${badge}</div>
        </button>${files}</div>`;
    })
    .join("");
}

function renderEvidenceBar(evidence: ViewEvidenceSummary): string {
  return `<div class="evid-meta-bar" style="display:flex;flex-wrap:wrap;gap:10px;padding:8px 12px;border:var(--ms-hairline);border-radius:var(--ms-radius-sm);background:var(--ms-bg-surface);font-size:var(--ms-fs-11);">
    ${evidence.verdict ? `<span class="pill ${evidence.verdict === "passed" ? "pill-success" : "pill-warning"} pill-mono">${esc(evidence.verdict)}</span>` : ""}
    ${evidence.baseSha ? `<span class="mono">base ${esc(evidence.baseSha)}</span>` : ""}
    ${evidence.verificationCadence ? `<span class="mono">${esc(evidence.verificationCadence)}</span>` : ""}
    ${evidence.checkpoints?.length ? `<span class="mono">${esc(evidence.checkpoints.join(", "))}</span>` : ""}
    ${evidence.prototypeRevision ? `<span class="mono">${esc(evidence.prototypeRevision)}</span>` : ""}
  </div>`;
}

function renderDecisionCard(decision: DecisionItem): string {
  const dict = t();
  // Authored strings are rendered verbatim via localizeDecision in the current chrome locale.
  const d = localizeDecision(decision, state.locale);
  const decided = isDecided(d.id);
  const formOpen = !decided || state.editing.has(d.id);
  const focused = state.focusedDecisionId === d.id;
  const cls = `d-card ${formOpen ? "is-pending" : "is-decided"}${focused ? " is-focused" : ""}`;
  const statusBadge = formOpen
    ? `<span class="pill pill-warning pill-mono">${esc(dict.pendingOwner)}</span>`
    : `<span class="pill pill-success pill-mono">${esc(dict.decided)} ✓</span>`;

  const head = `<div class="d-head"><div>
    <div class="d-title"><span class="pill pill-neutral pill-mono">${esc(d.decisionKey)}</span><span>${esc(d.title)}</span><span class="pill pill-accent pill-mono">${esc(d.targetRevision)}</span>${statusBadge}</div>
    <div class="d-sub">${esc(d.prompt)}</div>
  </div></div>`;

  const rationale = d.rationale ? `<div class="d-rationale">${esc(d.rationale)}</div>` : "";
  const history = historyCount(d.id);
  const historyLine = history > 0 ? `<div class="d-rationale">${esc(formatCount(dict.historyPreserved, history))}</div>` : "";

  if (!formOpen) {
    const receipt = activeReceipt(d.id);
    return `<div class="${cls}" id="dcard-${esc(d.id)}">${head}${rationale}
      <div class="d-actions"><div>
        <div style="font-weight:600;color:var(--ms-success);">${esc(receipt?.action ?? "")}${receipt?.note ? `<div class="d-rationale">“${esc(receipt.note)}”</div>` : ""}</div>
        <div class="d-receipt"><span>${esc(receipt?.id ?? "")}</span><span>·</span><span>${esc(receipt?.targetRevision ?? "")}</span><span>·</span><span>${esc(receipt?.timestamp ?? "")}</span></div>
      </div><button type="button" class="btn btn-sm" data-d-revise="${esc(d.id)}">${esc(dict.revise)}</button></div>
      ${historyLine}</div>`;
  }

  const note = state.draftNote.get(d.id) ?? "";
  if (d.kind === "approval") {
    return `<div class="${cls}" id="dcard-${esc(d.id)}">${head}${rationale}
      <input type="text" class="d-note-input" data-d-note="${esc(d.id)}" value="${esc(note)}" placeholder="${esc(dict.optionalNote)}" />
      <div class="d-actions"><div class="d-actions-left">
        <button type="button" class="btn btn-success btn-touch" data-d-action="${esc(d.id)}|approve">${esc(dict.approve)} ${esc(d.targetRevision)}</button>
        <button type="button" class="btn btn-warning-outline btn-touch" data-d-action="${esc(d.id)}|request">${esc(dict.requestChanges)}</button>
        ${decided ? `<button type="button" class="btn btn-sm" data-d-cancel="${esc(d.id)}">${esc(dict.cancel)}</button>` : ""}
      </div><span class="mono d-rationale">${esc(dict.target)}: ${esc(d.targetRevision)}</span></div>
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
  const confirmLabel = d.kind === "steering" ? dict.recordSteering : dict.confirmChoice;
  return `<div class="${cls}" id="dcard-${esc(d.id)}">${head}${rationale}${optionsHtml}
    <input type="text" class="d-note-input" data-d-note="${esc(d.id)}" value="${esc(note)}" placeholder="${esc(dict.optionalRationale)}" />
    <div class="d-actions"><div class="d-actions-left">
      <button type="button" class="btn btn-primary btn-touch" data-d-confirm="${esc(d.id)}"${selected ? "" : " disabled"}>${esc(confirmLabel)}</button>
      ${decided ? `<button type="button" class="btn btn-sm" data-d-cancel="${esc(d.id)}">${esc(dict.cancel)}</button>` : ""}
    </div></div>${historyLine}</div>`;
}

function renderDeck(packet: PacketItem): string {
  const dict = t();
  const items = state.decisions.filter((d) => d.bundleId === packet.bundleId);
  const pending = items.filter((d) => !isDecided(d.id)).length;
  const body = items.length
    ? items.map(renderDecisionCard).join("")
    : `<div class="d-rationale">${esc(dict.allDecidedHint)}</div>`;
  return `<section class="decision-deck" aria-label="${esc(dict.ownerDeck)}">
    <div class="deck-head"><span class="deck-title"><span class="dot ${pending > 0 ? "dot-warning" : "dot-success"}"></span>${esc(dict.ownerDeck)}<span class="pill ${pending > 0 ? "pill-warning" : "pill-success"} pill-mono">${pending > 0 ? formatCount(dict.decisionsWaiting, pending) : `${esc(dict.allDecided)} ✓`}</span></span><span class="mono" style="font-size:10.5px;color:var(--ms-text-muted);">${esc(dict.appendOnly)}</span></div>
    <div class="deck-body">${body}</div></section>`;
}

function renderFrontmatter(fm: Record<string, unknown> | undefined): string {
  if (!fm || Object.keys(fm).length === 0) return "";
  const dict = t();
  const entries = Object.entries(fm);
  return `<details class="frontmatter"><summary><span>${esc(formatCount(dict.metadataFields, entries.length))}</span><span>${esc(dict.expand)} ▾</span></summary><div class="frontmatter-kv">${entries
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
  if (state.pinDraftTarget !== target) return "";
  return `<div class="pin-composer"><div class="pin-composer-head"><span>${esc(dict.addPin)}: <code class="mono">${esc(target)}</code></span></div>
    <textarea id="pin-text-input" placeholder="${esc(dict.pinPlaceholder)}"></textarea>
    <div class="pin-composer-foot"><span>${esc(dict.pinSavedOnlyHere)}</span><span style="display:flex;gap:6px;">
      <button type="button" class="btn btn-sm" data-pin-cancel="1">${esc(dict.cancel)}</button>
      <button type="button" class="btn btn-sm btn-primary" data-pin-save="${esc(target)}">${esc(dict.savePin)}</button></span></div></div>`;
}

function renderMain(): void {
  const dict = t();
  const main = $("main-content");

  if (state.refusal) {
    const r = state.refusal;
    main.innerHTML = `<div class="pane-header"><div class="breadcrumb"><span class="mono">mstar view</span><span>/</span><span style="color:var(--ms-danger);">HTTP ${esc(r.status)}</span></div>
      <button type="button" class="btn btn-sm btn-primary" data-refusal-reset="1">${esc(dict.rootAll)} →</button></div>
      <div class="pane-scroll"><div class="refusal-card" role="alert"><div class="refusal-code">HTTP ${esc(r.status)} · ${esc(r.code)}</div>
      <h1 class="refusal-title">${esc(r.reason)}</h1>
      <dl class="refusal-kv"><dt>path</dt><dd class="mono">${esc(r.path)}</dd><dt>${esc(dict.recovery)}</dt><dd>${esc(r.recovery)}</dd></dl>
      <button type="button" class="btn btn-primary" data-refusal-reset="1">${esc(dict.rootAll)}</button></div></div>`;
    return;
  }

  const packet = activePacket();
  if (!packet) {
    main.innerHTML = `<div class="empty-state">${esc(dict.noPackets)}</div>`;
    return;
  }
  const file = activeFile(packet);
  const fileTabs = `<div class="tabs-bar" role="tablist">${packet.files
    .map(
      (f) =>
        `<button type="button" class="tab-btn" role="tab" aria-selected="${file?.relPath === f.relPath}" data-select-file="${esc(packet.bundleId)}|${esc(f.relPath)}">${esc(fileBasename(f.relPath))}</button>`,
    )
    .join("")}</div>`;

  let bodyHtml = "";
  if (state.loadingDoc) {
    bodyHtml = `<div class="doc-card md">…</div>`;
  } else if (state.loadError) {
    bodyHtml = `<div class="doc-card md"><p>${esc(dict.loadFailed)}: ${esc(state.loadError)}</p></div>`;
  } else if (file && file.kind === "markdown") {
    const doc = state.docs.get(docKey(packet.root, file.relPath));
    bodyHtml =
      renderPinComposer(file.relPath) +
      `<div class="doc-grid${doc?.toc?.length ? "" : " no-toc"}"><article class="doc-card md">${renderFrontmatter(doc?.frontmatter)}${doc ? `<div class="doc-body">${doc.html}</div>` : `<p>${esc(dict.documentUnavailable)}</p>`}</article>${renderToc(doc?.toc)}</div>`;
  } else if (file) {
    bodyHtml = `<div class="doc-card md"><p class="mono">${esc(file.relPath)}</p><p>${esc(file.kind)}${file.revision ? ` · ${esc(file.revision)}` : ""}</p></div>`;
  }

  main.innerHTML = `<div class="pane-header">
    <div class="breadcrumb"><span class="mono">${esc(packet.root)}/</span><span>${esc(packet.title)}</span><span>/</span><span class="crumb-current">${esc(file ? fileBasename(file.relPath) : "")}</span></div>
    <div class="pane-actions">${file ? `<button type="button" class="btn btn-sm" data-pin-open="${esc(file.relPath)}">${esc(dict.addPin)}</button>` : ""}</div>
  </div>
  <div class="pane-scroll" id="pane-scroll">${renderDeck(packet)}${packet.evidence ? renderEvidenceBar(packet.evidence) : ""}${fileTabs}${bodyHtml}</div>`;

  if (file && file.kind === "markdown" && !state.loadingDoc && !state.loadError) {
    const doc = state.docs.get(docKey(packet.root, file.relPath));
    if (doc) {
      const article = main.querySelector(".doc-card.md .doc-body");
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
    if (state.pinDraftTarget) {
      const composer = renderPinComposer(state.pinDraftTarget);
      if (composer && !main.querySelector(".pin-composer")) {
        main.querySelector(".pane-scroll")?.insertAdjacentHTML("afterbegin", composer);
      }
    }
  }
}

function buildDecisionsMarkdown(): string {
  const lines = ["# owner-decisions.md", ""];
  for (const r of state.receipts) {
    lines.push(`- [${r.status}] ${r.id} (${r.decisionId}) → ${r.action} · ${r.targetRevision} · ${r.timestamp}`);
    if (r.note) lines.push(`  - Note: ${r.note}`);
  }
  if (state.receipts.length === 0) lines.push("_No decisions appended yet._");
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
    const entries = state.receipts
      .slice()
      .reverse()
      .map(
        (r) => `<div class="pin-item${r.status === "superseded" ? " is-superseded" : ""}">
          <div class="pin-item-head"><span class="pill ${r.status === "superseded" ? "pill-neutral" : "pill-success"} pill-mono">${esc(r.id)} · ${esc(r.decisionId)}</span>${r.status === "superseded" ? `<span class="pill pill-warning pill-mono">${esc(dict.superseded)}</span>` : ""}<span class="mono" style="font-size:10px;color:var(--ms-text-muted);">${esc(r.timestamp)}</span></div>
          <div class="pin-target">${esc(r.bundleId)}/owner-decisions.md · ${esc(r.targetRevision)}</div>
          <div class="pin-text"><strong>${esc(r.action)}</strong>${r.note ? `\n${esc(r.note)}` : ""}</div></div>`,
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
  const pendingItems = state.decisions.map((d) => ({ id: d.id, pending: !isDecided(d.id) }));
  const next = nextPendingDecision(pendingItems, state.lastSpotlightId);
  if (!next) {
    renderChrome();
    return;
  }
  state.lastSpotlightId = next.id;
  const target = state.decisions.find((d) => d.id === next.id);
  if (!target) return;
  const packet = state.packets.find((p) => p.bundleId === target.bundleId);
  if (packet && packet.bundleId !== state.activePacketId) {
    state.activePacketId = packet.bundleId;
    const md = packet.files.find((f) => f.kind === "markdown") ?? packet.files[0];
    state.activeFileRel = md?.relPath ?? "";
    if (md) void loadDoc(packet, md);
  }
  state.focusedDecisionId = target.id;
  renderAll();
  setFocusDecision(target.id);
}

function selectPacket(bundleId: string): void {
  state.refusal = null;
  const packet = state.packets.find((p) => p.bundleId === bundleId);
  if (!packet) return;
  state.activePacketId = packet.bundleId;
  const current = packet.files.find((f) => f.relPath === state.activeFileRel);
  const nextFile = current ?? packet.files.find((f) => f.kind === "markdown") ?? packet.files[0];
  state.activeFileRel = nextFile?.relPath ?? "";
  state.pinDraftTarget = null;
  state.navOpen = false;
  renderAll();
  if (nextFile && nextFile.kind === "markdown") void loadDoc(packet, nextFile);
}

function selectFile(bundleId: string, relPath: string): void {
  state.refusal = null;
  const packet = state.packets.find((p) => p.bundleId === bundleId) ?? activePacket();
  if (!packet) return;
  state.activePacketId = packet.bundleId;
  const file = packet.files.find((f) => f.relPath === relPath);
  state.activeFileRel = relPath;
  state.pinDraftTarget = null;
  state.navOpen = false;
  if (file && file.kind === "markdown") {
    void loadDoc(packet, file);
  } else {
    renderAll();
  }
}

async function performDecision(id: string, kind: "approve" | "request" | "confirm"): Promise<void> {
  const decision = state.decisions.find((d) => d.id === id);
  if (!decision) return;
  const dict = t();
  const note = (state.draftNote.get(id) ?? "").trim();
  const defaultOpt = decision.options.find((o) => o.recommended) ?? decision.options[0];
  const selectedId = state.selectedOption.get(id) ?? defaultOpt?.id ?? "";
  const option = decision.options.find((o) => o.id === selectedId);
  const actionLabel =
    kind === "approve"
      ? `${dict.approve} ${decision.targetRevision}`
      : kind === "request"
        ? dict.requestChanges
        : `${dict.confirmChoice}: ${option?.label ?? ""}`;

  if (state.apiMode) {
    try {
      const res = await fetchWithTimeout("/api/decisions", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          bundleId: decision.bundleId,
          decisionKey: decision.decisionKey,
          targetRevision: decision.targetRevision,
          action: actionLabel,
          note,
          option: option?.label,
        }),
      });
      if (!res.ok) {
        showToast(`${dict.loadFailed}: HTTP ${res.status}`);
        return;
      }
    } catch (error) {
      showToast(error instanceof Error ? error.message : String(error));
      return;
    }
  }

  for (const r of state.receipts) {
    if (r.decisionId === id && r.status === "active") r.status = "superseded";
  }
  const stamp = new Date().toISOString();
  state.receipts.push({
    id: `OD-${String(state.receipts.length + 1).padStart(3, "0")}`,
    decisionId: id,
    bundleId: decision.bundleId,
    targetRevision: decision.targetRevision,
    action: actionLabel,
    note,
    timestamp: stamp.slice(0, 16).replace("T", " ") + "Z",
    status: "active",
  });
  state.editing.delete(id);
  state.draftNote.set(id, "");
  renderAll();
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
      state.root = rootBtn.dataset.root as RootFilter;
      renderChrome();
      renderSidebar();
      return;
    }
    const fileBtn = closest("[data-select-file]");
    if (fileBtn) {
      const [bundleId, relPath] = fileBtn.dataset.selectFile!.split("|");
      selectFile(bundleId!, relPath!);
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
      const first = state.packets[0];
      if (first) selectPacket(first.bundleId);
      return;
    }

    const noteInput = target.closest("[data-d-note]") as HTMLInputElement | null;
    if (noteInput) return;

    const pickBtn = closest("[data-d-pick]");
    if (pickBtn) {
      const [id, optId] = pickBtn.dataset.dPick!.split("|");
      state.selectedOption.set(id!, optId!);
      renderMain();
      return;
    }
    const confirmBtn = closest("[data-d-confirm]");
    if (confirmBtn) {
      void performDecision(confirmBtn.dataset.dConfirm!, "confirm");
      return;
    }
    const actionBtn = closest("[data-d-action]");
    if (actionBtn) {
      const [id, kind] = actionBtn.dataset.dAction!.split("|");
      void performDecision(id!, kind as "approve" | "request");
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

    const img = target.closest(".md img") as HTMLImageElement | null;
    if (img) {
      openLightbox(img.src, img.alt);
      return;
    }
    if (closest("#lightbox-close-btn") || target.id === "lightbox") closeLightbox();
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
      state.pendingOnly = !state.pendingOnly;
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
      state.search = el.value;
      renderSidebar();
    } else if (el.dataset.dNote) {
      state.draftNote.set(el.dataset.dNote, el.value);
    }
  });

  document.addEventListener("keydown", (event) => {
    if (event.key === "Escape") {
      closeLightbox();
      state.drawerOpen = false;
      state.navOpen = false;
      renderChrome();
      return;
    }
    const tag = (event.target as HTMLElement | null)?.tagName;
    if (event.key.toLowerCase() === "n" && tag !== "INPUT" && tag !== "TEXTAREA" && !event.metaKey && !event.ctrlKey) {
      event.preventDefault();
      jumpNextPending();
    }
  });
}

async function loadDocumentContent(): Promise<void> {
  const packet = activePacket();
  if (!packet) return;
  const file = activeFile(packet);
  if (file && file.kind === "markdown") await loadDoc(packet, file);
}

async function boot(): Promise<void> {
  state.locale = loadLocale(localStore, navigator.language);
  const savedTheme = localStore.getItem(THEME_KEY);
  state.theme = savedTheme === "dark" ? "dark" : "light";
  state.packets = makeFixturePackets();
  state.decisions = makeFixtureDecisions();
  const firstPacket = state.packets[0]!;
  state.activePacketId = firstPacket.bundleId;
  state.activeFileRel = firstPacket.files[0]!.relPath;

  // Try the view API first; any unavailable/unreachable server falls back to offline fixture data.
  try {
    const res = await fetchWithTimeout("/api/packets");
    if (res.ok) {
      const body = await res.json();
      const apiPackets: PacketItem[] | undefined = Array.isArray(body) ? body : body?.packets;
      if (Array.isArray(apiPackets) && apiPackets.length > 0) {
        state.packets = apiPackets;
        state.apiMode = true;
        state.activePacketId = apiPackets[0]!.bundleId;
        state.activeFileRel = apiPackets[0]!.files[0]?.relPath ?? "";
        const dRes = await fetchWithTimeout("/api/decisions");
        if (dRes.ok) {
          const dBody = await dRes.json();
          const list: DecisionItem[] = Array.isArray(dBody) ? dBody : (dBody?.decisions ?? []);
          state.decisions = list.map((d, i) => ({ ...d, id: (d as DecisionItem).id ?? `D${i + 1}` }));
        }
      }
    }
  } catch {
    // Offline file:// or standalone asset use — fixtures stay active.
  }

  bindEvents();
  renderAll();
  await loadDocumentContent();
  renderAll();
}

void boot();
