import type { ClientViewFile } from "../../commands/src/view/decisions";
import { dictionaries, formatCount } from "./locale";
import {
  buildPendingInboxItems,
  computePacketDecisionStats,
  filterPackets,
  groupPacketFilesSemantic,
  isBundlePrototypeFile,
  isFocusedTargetMode,
  packetFileLabels,
  shortProtoBadge,
  shouldShowBackToAll,
  sidebarVisibleWindow,
} from "./state";
import { evidenceCompareTitle, hasPairedEvidence } from "./stage-evidence";
import { $, esc, fileBasename, iconSvg } from "./dom";
import type { AppState, PacketDecisionStats, PacketItem, RootFilter } from "./types";

const sidebarHtmlCache = new WeakMap<HTMLElement, string>();

function setSidebarHtml(el: HTMLElement, html: string): void {
  if (sidebarHtmlCache.get(el) === html) return;
  el.innerHTML = html;
  sidebarHtmlCache.set(el, html);
}

function statusMeta(
  stats: PacketDecisionStats,
  locale: AppState["locale"],
): { tone: string; label: string } {
  const dict = dictionaries[locale];
  if (stats.state === "pending") {
    return {
      tone: "tone-warning",
      label: formatCount(dict.pendingCount, stats.pending, dict.pendingCountSingular),
    };
  }
  if (stats.state === "changes_requested") {
    return {
      tone: "tone-warning",
      label: formatCount(
        dict.changesRequestedCount,
        stats.changesRequested,
        dict.changesRequestedCountSingular,
      ),
    };
  }
  if (stats.state === "approved") {
    return { tone: "tone-success", label: dict.stateApproved };
  }
  return { tone: "tone-neutral", label: dict.stateNone };
}

export function renderSidebar(state: AppState, activePacket: PacketItem | undefined): void {
  const dict = dictionaries[state.locale];
  const focused = isFocusedTargetMode(state.scope, state.route);
  const showBack = shouldShowBackToAll(state.scope, state.route, state.scopeLocked);

  const backBtn = $("back-all-btn");
  backBtn.textContent = dict.backToAll;
  backBtn.hidden = !showBack;

  const sidebar = $("sidebar");
  sidebar.setAttribute("aria-label", dict.sidebarAria);
  $("sidebar-backdrop").setAttribute("aria-label", dict.closeSidebarAria);
  $("sidebar-backdrop").hidden = !(state.dockMode === "bottom" && state.sidebarOpen && !state.zenMode);

  const packetHead = $("sb-packet-head");
  const inboxSection = $("sb-inbox-section");
  packetHead.hidden = !focused && !activePacket;
  inboxSection.hidden = focused;

  if (activePacket) {
    const stats = computePacketDecisionStats(
      activePacket,
      state.decisions,
      state.receipts,
      state.apiMode,
      state.serverPending,
    );
    const meta = statusMeta(stats, state.locale);
    $("sb-packet-name").textContent = activePacket.title;
    const statusEl = $("sb-packet-status");
    statusEl.className = `status ${meta.tone}`;
    setSidebarHtml(statusEl, `<span class="sdot ${meta.tone}"></span>${esc(meta.label)}`);
    $("sb-packet-sub").textContent = `${activePacket.root}/${activePacket.relPath}`;
  } else {
    $("sb-packet-name").textContent = dict.targetNotFoundTitle;
    const statusEl = $("sb-packet-status");
    statusEl.className = "status tone-neutral";
    sidebarHtmlCache.delete(statusEl);
    statusEl.textContent = "";
    $("sb-packet-sub").textContent = "";
  }

  if (!focused) {
    const searchInput = $("search-input") as HTMLInputElement;
    searchInput.placeholder = dict.searchPlaceholder;
    if (document.activeElement !== searchInput && searchInput.value !== state.search) {
      searchInput.value = state.search;
    }

    const searchIcon =
      typeof document.querySelector === "function"
        ? document.querySelector<HTMLElement>(".search-wrap .search-icon")
        : null;
    if (searchIcon && searchIcon.dataset && searchIcon.dataset.iconName !== "search") {
      searchIcon.innerHTML = iconSvg("search");
      searchIcon.dataset.iconName = "search";
    }
    const clearBtn = document.getElementById("search-clear-btn");
    if (clearBtn) {
      clearBtn.hidden = state.search.length === 0;
      clearBtn.setAttribute("data-clear-search", "1");
      clearBtn.setAttribute("aria-label", dict.clearSearchAria ?? "Clear search");
      if (clearBtn.dataset && clearBtn.dataset.iconName !== "x") {
        clearBtn.innerHTML = iconSvg("x");
        clearBtn.dataset.iconName = "x";
      }
    }

    const inboxItems = buildPendingInboxItems(
      state.packets,
      state.decisions,
      state.receipts,
      state.apiMode,
      state.serverPending,
    );
    const totalPendingPackets = inboxItems.filter((item) => item.stats.pending > 0).length;
    $("pending-only-label").textContent = dict.pendingOnly;
    $("needs-decision-filter-count").textContent = String(totalPendingPackets);
    const filterBtn = $("needs-decision-filter-btn");
    filterBtn.setAttribute("aria-pressed", String(state.pendingOnly));
    filterBtn.setAttribute("aria-label", dict.quickFilterAria);

    const roots: Array<[RootFilter, string]> = [
      ["all", dict.rootAll],
      ["notes", dict.rootNotes],
      ["iterations", dict.rootIterations],
      ["evidence", dict.rootEvidence],
    ];
    const rootTabs = $("root-tabs");
    rootTabs.setAttribute("aria-label", dict.rootTabsAria);
    setSidebarHtml(
      rootTabs,
      roots
        .map(
          ([value, label]) =>
            `<button type="button" data-root="${value}" aria-pressed="${state.root === value}">${esc(label)}</button>`,
        )
        .join(""),
    );

    const withCounts = inboxItems.map((item) => ({
      ...item.packet,
      pendingCount: item.stats.pending,
    }));
    const filteredSet = new Set(filterPackets(withCounts, state).map((p) => p.bundleId));
    const filteredItems = inboxItems.filter((item) => filteredSet.has(item.packet.bundleId));
    const visible = sidebarVisibleWindow(filteredItems, state.sidebarVisibleCount);

    const inboxList = $("inbox-list");
    if (visible.length === 0) {
      setSidebarHtml(
        inboxList,
        `<div class="empty-state">${esc(state.pendingOnly ? dict.inboxEmpty : dict.noPackets)}</div>`,
      );
    } else {
      const cardsHtml = visible
        .map(({ packet, stats }) => {
          const meta = statusMeta(stats, state.locale);
          const selected = packet.bundleId === activePacket?.bundleId;
          return `<button type="button" class="inbox-row${selected ? " is-selected" : ""}" data-select-pkt="${esc(packet.bundleId)}" data-packet-card="${esc(packet.bundleId)}">
            <span class="inbox-row-main">
              <span class="sdot ${meta.tone}"></span>
              <span class="inbox-row-title">${esc(packet.title)}</span>
            </span>
            <span class="inbox-row-meta">
              <span class="mono">${esc(packet.root)}</span>
              <span class="status ${meta.tone}">${esc(meta.label)}</span>
            </span>
          </button>`;
        })
        .join("");
      const moreBtn =
        visible.length < filteredItems.length
          ? `<button type="button" class="btn btn-sm sidebar-more-btn" data-load-more-packets="1">${esc(dict.loadMore)} (${visible.length}/${filteredItems.length})</button>`
          : "";
      setSidebarHtml(
        inboxList,
        `<div class="sb-sec-head"><span>${esc(dict.inboxTitle)}</span><span class="num">${filteredItems.length}</span></div>${cardsHtml}${moreBtn}`,
      );
    }
  }

  const treeContainer = $("file-tree-container");
  if (!activePacket) {
    setSidebarHtml(treeContainer, "");
  } else {
    const groups = groupPacketFilesSemantic(activePacket.relPath, activePacket.files);
    const labels = packetFileLabels(activePacket.relPath, activePacket.files);

    const renderFileRow = (file: ClientViewFile, icon: "file" | "proto" | "compare") => {
      const selected = state.stageView !== "history" && state.stageView !== "evidence" && state.activeFileRel === file.relPath;
      const badge = isBundlePrototypeFile(activePacket.relPath, file) ? shortProtoBadge(file) : null;
      const label = labels.get(file.relPath) ?? fileBasename(file.relPath);
      return `<button type="button" class="tree-row${selected ? " is-selected" : ""}" title="${esc(file.relPath)}" data-select-file="${esc(activePacket.bundleId)}|${esc(file.relPath)}">
        ${iconSvg(icon)}
        <span class="tree-row-label">${esc(label)}</span>
        ${badge ? `<span class="tree-badge">${esc(badge)}</span>` : ""}
      </button>`;
    };

    const sections: string[] = [];
    if (groups.prototype.length > 0) {
      sections.push(
        `<div class="sb-sec-head"><span>${esc(dict.prototypeGroup)}</span><span class="num">${groups.prototype.length}</span></div>${groups.prototype
          .map((f) => renderFileRow(f, "proto"))
          .join("")}`,
      );
    }
    if (groups.contract.length > 0) {
      sections.push(
        `<div class="sb-sec-head"><span>${esc(dict.contractGroup)}</span><span class="num">${groups.contract.length}</span></div>${groups.contract
          .map((f) => renderFileRow(f, "file"))
          .join("")}`,
      );
    }
    if (hasPairedEvidence(activePacket)) {
      const evSelected = state.stageView === "evidence" && !activePacket.files.some((f) => f.kind === "image" && f.relPath === state.activeFileRel);
      sections.push(
        `<div class="sb-sec-head"><span>${esc(dict.evidenceProcessGroup)}</span></div>
        <button type="button" class="tree-row${evSelected ? " is-selected" : ""}" data-open-evidence-compare="1">
          ${iconSvg("compare")}
          <span class="tree-row-label">${esc(evidenceCompareTitle(activePacket, state))}</span>
        </button>`,
      );
    }
    if (groups.evidence.length > 0) {
      const heading = hasPairedEvidence(activePacket)
        ? ""
        : `<div class="sb-sec-head"><span>${esc(dict.evidenceProcessGroup)}</span><span class="num">${groups.evidence.length}</span></div>`;
      const isOpen =
        state.processGroupsOpen.has(activePacket.bundleId) ||
        groups.evidence.some((f) => f.relPath === state.activeFileRel);
      const listHtml = groups.evidence.map((f) => renderFileRow(f, f.kind === "image" ? "compare" : "file")).join("");
      sections.push(
        `${heading}<details class="packet-process-files" data-process-files="${esc(activePacket.bundleId)}" data-rendered-open="${isOpen}"${isOpen ? " open" : ""}>
          <summary class="packet-process-summary">${esc(formatCount(dict.processSubFiles, groups.evidence.length))}</summary>
          <div class="packet-process-list">${listHtml}</div>
        </details>`,
      );
    }
    setSidebarHtml(treeContainer, sections.join(""));
  }

  const historyReceiptsCount = activePacket
    ? state.receipts.filter((r) => r.bundleId === activePacket.bundleId).length
    : state.receipts.length;
  $("history-sec-label").textContent = dict.decisionHistory;
  $("history-count-badge").textContent = String(historyReceiptsCount);
  $("owner-decisions-btn").classList.toggle("is-selected", state.stageView === "history");
  $("history-hidden-note").textContent = dict.historyHiddenNote;

  $("sb-footer-label").textContent = dict.singleSourceTree;
  const zenBtn = $("zen-btn");
  zenBtn.textContent = state.zenMode ? dict.exitZen : dict.zenMode;
  zenBtn.setAttribute("aria-pressed", String(state.zenMode));
}
