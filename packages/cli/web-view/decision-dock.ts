import type { ViewDecisionOption } from "../../engine/src/domains/view/types";
import {
  buildPromoteDraftCommand,
  buildResolveMemoCommand,
  classifyDecisionActionTone,
  isDecisionDecided,
  isReceiptStale,
  selectActiveReceipt,
  systemDecisionLabels,
} from "./decisions";
import { dictionaries, formatCount, localizeDecision, type Locale } from "./locale";
import { actionDisplayLabel } from "./stage-history";
import { isCurrentRoundReceipt } from "./quick-notes";
import {
  computePacketDecisionStats,
  currentBundleRevisions,
  filterPinsForPacket,
  isCurrentRoundPin,
  type ReviewPin,
} from "./state";
import { $, autoGrowTextarea, esc, iconSvg } from "./dom";
import type { AppState, DecisionItem, PacketItem, Receipt } from "./types";

function renderSummaryRowHtml(r: Receipt, locale: Locale): string {
  const tone = classifyDecisionActionTone(r.action);
  const cls =
    tone === "changes_requested"
      ? "tone-warning"
      : tone === "approved"
        ? "tone-success"
        : "tone-warning";
  return `<div class="summary-row">
    <span class="summary-key">${esc(r.id)} · ${esc(r.targetRevision)}</span>
    <span class="status ${cls}"><span class="sdot ${cls}"></span>${esc(actionDisplayLabel(r.action, locale))}</span>
  </div>`;
}

function renderPinRowsHtml(pins: readonly ReviewPin[], anchors: AppState["pinAnchors"], deleteLabel: string): string {
  return pins
    .map((pin, idx) => {
      const anchor = anchors.get(pin.id);
      const coord = anchor ? ` · ${anchor.slot} (${Math.round(anchor.xPct)}%, ${Math.round(anchor.yPct)}%)` : "";
      return `<div class="pin-row">
        <div class="pin-row-main">
          <div><span class="pin-num">${idx + 1}</span><span>${esc(pin.text)}</span></div>
          <div class="pin-meta mono">${esc(pin.target)}${esc(coord)}</div>
        </div>
        <button type="button" class="btn btn-icon" data-del-pin="${esc(pin.id)}" aria-label="${esc(deleteLabel)}">&#10005;</button>
      </div>`;
    })
    .join("");
}

function decisionKindLabel(kind: DecisionItem["kind"], locale: Locale): string {
  if (kind === "approval") return systemDecisionLabels(locale, "approval").kindLabel;
  if (kind === "steering") return systemDecisionLabels(locale, "steering").kindLabel;
  if (kind === "lock") return systemDecisionLabels(locale, "lock").kindLabel;
  if (kind === "skill-promotion") return systemDecisionLabels(locale, "skill-promotion").kindLabel;
  return dictionaries[locale].choiceKindLabel;
}

function renderSkillPreviewHtml(decision: DecisionItem, locale: Locale): string {
  const preview = decision.preview;
  if (!preview) return "";
  const isZh = locale === "zh";
  const rows: string[] = [];
  if (preview.draftKind) {
    rows.push(`<div class="summary-row"><span class="summary-key">${esc(isZh ? "来源类型" : "Kind")}</span><span class="mono">${esc(preview.draftKind)}</span></div>`);
  }
  if (preview.syncCommit) {
    rows.push(`<div class="summary-row"><span class="summary-key">sync_commit</span><span class="mono">${esc(preview.syncCommit.slice(0, 12))}</span></div>`);
  }
  if (preview.sourceRefs.length > 0) {
    rows.push(`<div class="summary-row"><span class="summary-key">${esc(isZh ? "来源引用" : "Sources")}</span><span class="mono">${esc(preview.sourceRefs.join(", "))}</span></div>`);
  }
  if (preview.coveredPaths.length > 0) {
    rows.push(`<div class="summary-row"><span class="summary-key">${esc(isZh ? "覆盖路径" : "Covered")}</span><span class="mono">${esc(preview.coveredPaths.join(", "))}</span></div>`);
  }
  if (rows.length === 0) return "";
  return `<div class="summary-list" style="margin:6px 0;">${rows.join("")}</div>`;
}

function decisionCardState(
  decision: DecisionItem,
  state: AppState,
): {
  decided: boolean;
  formOpen: boolean;
  cardState: "approved" | "changes_requested" | "pending" | "neutral";
  badgeTone: string;
  badgeLabel: string;
} {
  const dict = dictionaries[state.locale];
  const receipt = selectActiveReceipt(state.receipts, decision.id, decision.targetRevision);
  const decided = isDecisionDecided(decision.id, receipt, decision, {
    apiMode: state.apiMode,
    serverPending: state.serverPending,
  });
  const formOpen = !decided || state.editing.has(decision.id);
  if (formOpen) {
    return {
      decided,
      formOpen,
      cardState: "pending",
      badgeTone: "tone-warning",
      badgeLabel: dict.pendingOwner,
    };
  }
  const tone = receipt ? classifyDecisionActionTone(receipt.action) : "pending";
  if (tone === "changes_requested") {
    return {
      decided,
      formOpen,
      cardState: "changes_requested",
      badgeTone: "tone-warning",
      badgeLabel: dict.stateChangesRequested,
    };
  }
  if (tone === "approved") {
    return {
      decided,
      formOpen,
      cardState: "approved",
      badgeTone: "tone-success",
      badgeLabel: dict.stateApproved,
    };
  }
  return {
    decided,
    formOpen,
    cardState: "pending",
    badgeTone: "tone-warning",
    badgeLabel: dict.statePending,
  };
}

function renderDecisionCardHtml(decision: DecisionItem, state: AppState, readonly: boolean): string {
  const dict = dictionaries[state.locale];
  const d = localizeDecision(decision, state.locale);
  const meta = decisionCardState(decision, state);
  const focused = state.focusedDecisionId === d.id;
  const locked = readonly || state.submitting.has(d.id);
  const latestReceipt = selectActiveReceipt(state.receipts, d.id);
  const receipt = selectActiveReceipt(state.receipts, d.id, d.targetRevision);
  const staleHtml =
    latestReceipt && isReceiptStale(latestReceipt, d, state.apiMode)
      ? `<div class="d-stale-banner" role="status">${esc(
          dict.staleNotice.replace("{from}", latestReceipt.targetRevision).replace("{to}", d.targetRevision),
        )}</div>`
      : "";
  const historyCount = state.receipts.filter(
    (r) => r.decisionId === d.id && r.status === "superseded",
  ).length;
  const historyLine =
    historyCount > 0
      ? `<div class="dcard-foot">${esc(
          formatCount(dict.historyPreserved, historyCount, dict.historyPreservedSingular),
        )}</div>`
      : "";
  const rationaleLine = d.rationale ? `<div class="dcard-foot">${esc(d.rationale)}</div>` : "";
  const kindLabel = decisionKindLabel(d.kind, state.locale);

  const previewHtml = d.kind === "skill-promotion" ? renderSkillPreviewHtml(d, state.locale) : "";
  const head = `<div class="dcard-top">
      <span class="status ${meta.badgeTone}"><span class="sdot ${meta.badgeTone}"></span>${esc(meta.badgeLabel)}</span>
      <span class="mono dcard-key">${esc(kindLabel)} · ${esc(d.targetRevision)}</span>
    </div>
    <div class="dcard-title">${esc(d.title)}</div>
    <p class="dcard-prompt">${esc(d.prompt)}</p>${previewHtml}${rationaleLine}`;

  if (!meta.formOpen) {
    const chosenOption = receipt?.selectedOption
      ? d.options.find((opt) => opt.id === receipt.selectedOption)?.label ?? receipt.selectedOption
      : undefined;
    const tone = receipt ? classifyDecisionActionTone(receipt.action) : "pending";
    const resolveCmd = buildResolveMemoCommand(receipt, decision);
    const promoteCmd = buildPromoteDraftCommand(receipt, decision);
    const companionCmd = resolveCmd ?? promoteCmd;
    const companionTitle = promoteCmd
      ? (state.locale === "zh" ? "配套命令（skill-draft promote）" : "Companion command (skill-draft promote)")
      : dict.resolveMemoTitle;
    const cmdBox = companionCmd
      ? `<div class="resolve-memo-box">
          <span class="hud-sub">${esc(companionTitle)}</span>
          <div class="cmd-copy-row"><code>${esc(companionCmd)}</code><button type="button" class="btn btn-sm" data-copy-cmd="${esc(companionCmd)}">${esc(dict.copyCommand)}</button></div>
          <span class="hud-sub">${esc(dict.resolveMemoHint)}</span>
        </div>`
      : "";
    return `<article class="dcard${focused ? " is-focused" : ""}" id="dcard-${esc(d.id)}" data-state="${meta.cardState}">
      ${head}
      <div class="dcard-foot">
        <span class="status ${tone === "changes_requested" ? "tone-warning" : tone === "approved" ? "tone-success" : "tone-warning"}">
          <strong>${esc(actionDisplayLabel(receipt?.action ?? "", state.locale))}</strong>${chosenOption ? ` — ${esc(chosenOption)}` : ""}
        </span>
        ${receipt?.note ? `<div class="dcard-prompt" style="margin-top:4px;">${esc(receipt.note)}</div>` : ""}
        <div class="mono" style="margin-top:4px;">${esc(receipt?.id ?? "")} · ${esc(receipt?.targetRevision ?? "")} · ${esc(receipt?.timestamp ?? "")}</div>
      </div>
      ${cmdBox}
      <div class="dcard-actions">
        <button type="button" class="btn btn-sm" data-d-revise="${esc(d.id)}"${locked ? " disabled" : ""}>${esc(dict.revise)}</button>
      </div>
      ${historyLine}
    </article>`;
  }

  const note = state.draftNote.get(d.id) ?? "";
  const noteArea = `<textarea data-d-note="${esc(d.id)}" data-decision-textarea="${esc(d.id)}" placeholder="${esc(
    d.kind === "lock" ? dict.lockNotePlaceholder : d.kind === "approval" ? dict.optionalNote : dict.optionalRationale,
  )}"${locked ? " disabled" : ""}>${esc(note)}</textarea>`;

  const currentIntent = state.selectedIntent.get(d.id) ?? "";
  let controls = "";

  if (d.kind === "approval") {
    const labels = systemDecisionLabels(state.locale, "approval");
    const intents: Array<{ id: string; label: string }> = [
      { id: "approve", label: labels.primaryActionLabel },
      { id: "request-changes", label: labels.secondaryActionLabel },
    ];
    controls = `<div class="intent-box" role="radiogroup" aria-label="${esc(d.title)}">
        ${intents
          .map(
            (item) => `<label><input type="radio" name="intent-${esc(d.id)}" data-d-intent="${esc(d.id)}|${item.id}"${currentIntent === item.id ? " checked" : ""}${locked ? " disabled" : ""} />${esc(item.label)}</label>`,
          )
          .join("")}
      </div>
      ${noteArea}
      <div class="dcard-actions">
        <button type="button" class="btn btn-success" data-d-action="${esc(d.id)}|approve"${locked ? " disabled" : ""}>${esc(labels.primaryActionLabel)} ${esc(d.targetRevision)}</button>
        <button type="button" class="btn btn-warn-outline" data-d-action="${esc(d.id)}|request-changes"${locked ? " disabled" : ""}>${esc(labels.secondaryActionLabel)}</button>
        ${meta.decided ? `<button type="button" class="btn btn-sm" data-d-cancel="${esc(d.id)}">${esc(dict.cancel)}</button>` : ""}
      </div>`;
  } else if (d.kind === "lock") {
    const labels = systemDecisionLabels(state.locale, "lock");
    const intents: Array<{ id: string; label: string }> = [
      { id: "lock-direction", label: labels.primaryActionLabel },
      { id: "request-revision", label: labels.secondaryActionLabel },
    ];
    controls = `<div class="intent-box" role="radiogroup" aria-label="${esc(d.title)}">
        ${intents
          .map(
            (item) => `<label><input type="radio" name="intent-${esc(d.id)}" data-d-intent="${esc(d.id)}|${item.id}"${currentIntent === item.id ? " checked" : ""}${locked ? " disabled" : ""} />${esc(item.label)}</label>`,
          )
          .join("")}
      </div>
      ${noteArea}
      <div class="dcard-actions">
        <button type="button" class="btn btn-success" data-d-lock="${esc(d.id)}|lock-direction"${locked ? " disabled" : ""}>${esc(labels.primaryActionLabel)}</button>
        <button type="button" class="btn btn-warn-outline" data-d-lock="${esc(d.id)}|request-revision"${locked ? " disabled" : ""}>${esc(labels.secondaryActionLabel)}</button>
        ${meta.decided ? `<button type="button" class="btn btn-sm" data-d-cancel="${esc(d.id)}">${esc(dict.cancel)}</button>` : ""}
      </div>`;
  } else if (d.kind === "steering") {
    const labels = systemDecisionLabels(state.locale, "steering");
    const intents: Array<{ id: string; label: string; cls: string }> = [
      { id: "fix-reverify", label: labels.primaryActionLabel, cls: "btn-warn-outline" },
      { id: "owner-waive", label: labels.secondaryActionLabel, cls: "btn" },
      { id: "reopen-plan", label: dict.reopenPlan, cls: "btn-warn-outline" },
    ];
    controls = `<div class="intent-box" role="radiogroup" aria-label="${esc(d.title)}">
        ${intents
          .map(
            (item) => `<label><input type="radio" name="intent-${esc(d.id)}" data-d-intent="${esc(d.id)}|${item.id}"${currentIntent === item.id ? " checked" : ""}${locked ? " disabled" : ""} />${esc(item.label)}</label>`,
          )
          .join("")}
      </div>
      ${noteArea}
      <div class="dcard-actions">
        ${intents
          .map(
            (item) => `<button type="button" class="btn ${item.cls}" data-d-steering="${esc(d.id)}|${item.id}"${locked ? " disabled" : ""}>${esc(item.label)}</button>`,
          )
          .join("")}
        ${meta.decided ? `<button type="button" class="btn btn-sm" data-d-cancel="${esc(d.id)}">${esc(dict.cancel)}</button>` : ""}
      </div>`;
  } else if (d.kind === "skill-promotion") {
    const labels = systemDecisionLabels(state.locale, "skill-promotion");
    const intents: Array<{ id: string; label: string; cls: string }> = [
      { id: "approve-promote", label: labels.primaryActionLabel, cls: "btn-success" },
      { id: "keep-as-knowledge", label: labels.secondaryActionLabel, cls: "btn-warn-outline" },
      { id: "dismiss", label: labels.tertiaryActionLabel ?? "Dismiss", cls: "btn" },
    ];
    controls = `<div class="intent-box" role="radiogroup" aria-label="${esc(d.title)}">
        ${intents
          .map(
            (item) => `<label><input type="radio" name="intent-${esc(d.id)}" data-d-intent="${esc(d.id)}|${item.id}"${currentIntent === item.id ? " checked" : ""}${locked ? " disabled" : ""} />${esc(item.label)}</label>`,
          )
          .join("")}
      </div>
      ${noteArea}
      <div class="dcard-actions">
        ${intents
          .map(
            (item) => `<button type="button" class="btn ${item.cls}" data-d-action="${esc(d.id)}|${item.id}"${locked ? " disabled" : ""}>${esc(item.label)}</button>`,
          )
          .join("")}
        ${meta.decided ? `<button type="button" class="btn btn-sm" data-d-cancel="${esc(d.id)}">${esc(dict.cancel)}</button>` : ""}
      </div>`;
  } else {
    const defaultOpt = d.options.find((o) => o.recommended) ?? d.options[0];
    const selected = state.selectedOption.get(d.id) ?? defaultOpt?.id ?? "";
    const optionsHtml = `<div class="opt-list" role="radiogroup" aria-label="${esc(d.title)}">${d.options
      .map(
        (opt: ViewDecisionOption) => `<label class="opt-row">
          <input type="radio" name="opt-${esc(d.id)}" data-d-pick="${esc(d.id)}|${esc(opt.id)}"${opt.id === selected ? " checked" : ""}${locked ? " disabled" : ""} />
          <span>${esc(opt.label)}${opt.recommended ? `<span class="opt-rec">${esc(dict.recommended)}</span>` : ""}</span>
        </label>`,
      )
      .join("")}</div>`;
    controls = `${optionsHtml}${noteArea}
      <div class="dcard-actions">
        <button type="button" class="btn btn-primary" data-d-confirm="${esc(d.id)}"${selected && !locked ? "" : " disabled"}>${esc(dict.confirmChoice)}</button>
        ${meta.decided ? `<button type="button" class="btn btn-sm" data-d-cancel="${esc(d.id)}">${esc(dict.cancel)}</button>` : ""}
      </div>`;
  }

  return `<article class="dcard${focused ? " is-focused" : ""}" id="dcard-${esc(d.id)}" data-state="${meta.cardState}">
    ${head}${staleHtml}${controls}
    <div class="dcard-foot">${esc(dict.submitShortcutHint)}</div>
    ${historyLine}
  </article>`;
}

export function placeDockShell(state: AppState): void {
  const dockShell = $("dock-shell");
  const rightSlot = $("right-dock-slot");
  const sheetSlot = $("sheet-slot");
  const park = $("dock-park");
  const rail = $("dock-rail");
  const bottomBar = $("bottom-bar");
  const sheetLayer = $("sheet-layer");

  if (state.dockMode === "wide") {
    sheetLayer.hidden = true;
    bottomBar.hidden = true;
    if (state.dockOpen && !state.zenMode) {
      if (dockShell.parentElement !== rightSlot) rightSlot.appendChild(dockShell);
      rightSlot.hidden = false;
      rail.hidden = true;
    } else {
      if (dockShell.parentElement !== park) park.appendChild(dockShell);
      rightSlot.hidden = true;
      rail.hidden = state.zenMode;
    }
  } else {
    rightSlot.hidden = true;
    rail.hidden = true;
    bottomBar.hidden = false;
    if (state.sheetOpen) {
      if (dockShell.parentElement !== sheetSlot) sheetSlot.appendChild(dockShell);
      sheetLayer.hidden = false;
    } else {
      if (dockShell.parentElement !== park) park.appendChild(dockShell);
      sheetLayer.hidden = true;
    }
  }
}

export function renderDecisionDock(state: AppState, packet: PacketItem | undefined): void {
  const dict = dictionaries[state.locale];
  const isReadOnlyPacket =
    state.readOnly || (packet ? packet.root === "iterations" || packet.standalone === true : false);

  $("dock-title").textContent = dict.dockTitle;
  $("dock-collapse-btn").setAttribute("aria-label", dict.collapsePanelAria);
  const rail = $("dock-rail");
  rail.setAttribute("aria-label", dict.dockRailAria);
  rail.innerHTML = `${iconSvg("panelRight")}<span class="dock-rail-label">${esc(dict.openDecisions)}</span>`;

  const cardsEl = $("dock-cards");
  const readonlyEl = $("dock-readonly-panel");
  const summaryEl = $("dock-summary-panel");
  const pinsEl = $("dock-pins-panel");
  const footEl = $("dock-foot");

  const bundleDecisions = packet
    ? state.decisions.filter((d) => d.bundleId === packet.bundleId)
    : [];
  const bundleReceipts = packet
    ? state.receipts.filter((r) => r.bundleId === packet.bundleId)
    : [];
  const currentReceipts = bundleReceipts.filter((r) => isCurrentRoundReceipt(r, bundleDecisions));
  const priorReceipts = bundleReceipts.filter((r) => !isCurrentRoundReceipt(r, bundleDecisions));

  if (!packet) {
    cardsEl.innerHTML = "";
    readonlyEl.hidden = false;
    readonlyEl.innerHTML = `<div class="readonly-box">${esc(dict.noPackets)}</div>`;
    summaryEl.innerHTML = "";
    pinsEl.innerHTML = "";
    footEl.innerHTML = "";
  } else {
    if (bundleDecisions.length === 0) {
      cardsEl.innerHTML = "";
      readonlyEl.hidden = false;
      readonlyEl.innerHTML = `<div class="readonly-box">${esc(
        isReadOnlyPacket ? dict.readOnlyHint : dict.allDecidedHint,
      )}</div>`;
    } else {
      readonlyEl.hidden = !isReadOnlyPacket;
      if (isReadOnlyPacket) {
        readonlyEl.innerHTML = `<div class="ro-banner" role="note">${esc(dict.readOnlyHint)}</div>`;
      }
      cardsEl.innerHTML = bundleDecisions
        .map((d) => renderDecisionCardHtml(d, state, isReadOnlyPacket))
        .join("");
    }

    if (currentReceipts.length > 0 || priorReceipts.length > 0) {
      const currentHtml =
        currentReceipts.length > 0
          ? `<div class="summary-list">${currentReceipts.map((r) => renderSummaryRowHtml(r, state.locale)).join("")}</div>`
          : "";
      const priorHtml =
        priorReceipts.length > 0
          ? `<details class="dock-prior-drawer" data-prior-receipts="1"><summary class="dock-prior-summary">${esc(formatCount(dict.priorRounds, priorReceipts.length))}</summary><div class="summary-list">${priorReceipts.map((r) => renderSummaryRowHtml(r, state.locale)).join("")}</div></details>`
          : "";
      summaryEl.innerHTML = `<div class="dock-sec-title"><span>${esc(dict.decisionsTab)}</span><span class="num">${currentReceipts.length}</span></div>${currentHtml}${priorHtml}`;
    } else {
      summaryEl.innerHTML = "";
    }

    const pinDraftHtml = state.pinDraft
      ? `<div class="pin-composer">
          <div class="pin-pos-hint">${esc(dict.pinTargetLabel)}: <span class="mono">${esc(state.pinDraft.target)}</span>${
            state.pinDraft.xPct !== undefined && state.pinDraft.yPct !== undefined
              ? ` · ${esc(dict.pinOnProto)} (${Math.round(state.pinDraft.xPct)}%, ${Math.round(state.pinDraft.yPct)}%)`
              : ""
          }</div>
          <textarea id="pin-text-input" placeholder="${esc(dict.pinPlaceholder)}">${esc(state.pinDraft.text)}</textarea>
          <div class="dcard-actions">
            <button type="button" class="btn btn-sm btn-primary" data-pin-save="1">${esc(dict.savePin)}</button>
            <button type="button" class="btn btn-sm" data-pin-cancel="1">${esc(dict.cancel)}</button>
          </div>
          <span class="hud-sub">${esc(dict.pinSavedOnlyHere)}</span>
        </div>`
      : "";

    const packetPins = filterPinsForPacket(state.pins, packet);
    const currentRevisions = currentBundleRevisions(state.decisions, packet.bundleId, packet.targetRevision);
    const currentPins = packetPins.filter((pin) => isCurrentRoundPin(pin, currentRevisions));
    const priorPins = packetPins.filter((pin) => !isCurrentRoundPin(pin, currentRevisions));
    const priorPinsHtml =
      priorPins.length > 0
        ? `<details class="dock-prior-drawer" data-prior-pins="1"><summary class="dock-prior-summary">${esc(formatCount(dict.priorRoundPins, priorPins.length))}</summary>${renderPinRowsHtml(priorPins, state.pinAnchors, dict.deletePin)}</details>`
        : "";

    pinsEl.innerHTML = `<div class="dock-sec-title"><span>${esc(dict.pins)}</span><span class="num">${currentPins.length}</span></div>
      ${renderPinRowsHtml(currentPins, state.pinAnchors, dict.deletePin) || `<div class="hud-sub">${esc(dict.noPins)}</div>`}
      ${priorPinsHtml}
      ${pinDraftHtml}`;

    footEl.innerHTML = `<button type="button" class="btn btn-sm btn-primary" data-copy-orche="1">${esc(dict.copyOrche)}</button>
      <button type="button" class="btn btn-sm" data-pin-open="${esc(state.activeFileRel || packet.relPath)}">${esc(dict.pinInlineAdd)}</button>
      ${packetPins.length > 0 ? `<button type="button" class="btn btn-sm" data-clear-pins="1">${esc(dict.clearPins)}</button>` : ""}`;
  }

  const bottomStatus = $("bottom-status");
  if (packet) {
    const stats = computePacketDecisionStats(
      packet,
      state.decisions,
      state.receipts,
      state.apiMode,
      state.serverPending,
    );
    const tone =
      stats.state === "pending" || stats.state === "changes_requested"
        ? "tone-warning"
        : stats.state === "approved"
          ? "tone-success"
          : "tone-neutral";
    const label =
      stats.state === "pending"
        ? formatCount(dict.pendingCount, stats.pending, dict.pendingCountSingular)
        : stats.state === "changes_requested"
          ? formatCount(dict.changesRequestedCount, stats.changesRequested, dict.changesRequestedCountSingular)
          : stats.state === "approved"
            ? dict.stateApproved
            : dict.stateNone;
    bottomStatus.innerHTML = `<span class="status ${tone}"><span class="sdot ${tone}"></span>${esc(label)}</span>`;
  } else {
    bottomStatus.innerHTML = "";
  }
  $("bottom-copy-btn").textContent = dict.copyShort;
  $("bottom-open-btn").textContent = dict.openDecisions;
  $("sheet-backdrop").setAttribute("aria-label", dict.closePanelAria);
  $("sheet-panel").setAttribute("aria-label", dict.dockTitle);

  placeDockShell(state);

  for (const area of cardsEl.querySelectorAll<HTMLTextAreaElement>("textarea")) {
    autoGrowTextarea(area);
  }
  const pinInput = document.getElementById("pin-text-input") as HTMLTextAreaElement | null;
  if (pinInput) autoGrowTextarea(pinInput);
}
