import { dictionaries } from "./locale";
import { buildSandboxUrl, pinTargetBelongsToFile } from "./prototype";
import {
  PROTO_VIEWPORT_PRESETS,
  computeProtoScale,
  currentBundleRevisions,
  filterVisiblePacketFiles,
  isCurrentRoundPin,
  isBundlePrototypeFile,
  rankPrototypeFile,
  shortProtoBadge,
  sortPrototypesByRank,
} from "./state";
import { renderSplitDocHtml } from "./stage-doc";
import { $, esc, fileBasename } from "./dom";
import type { AppState, PacketItem, SplitLayout, SplitMode } from "./types";

type ProtoSlot = {
  key: "p1" | "p2";
  hostId: string;
  vpId: string;
  clipId: string;
  boxId: string;
  pinsId: string;
  hudDotId: string;
  hudBadgeId: string;
  hudScaleId: string;
  iframe: HTMLIFrameElement | null;
  currentSrc: string | null;
  relPath: string | null;
  mountCount: number;
};

const slots: Record<"p1" | "p2", ProtoSlot> = {
  p1: {
    key: "p1",
    hostId: "host-p1",
    vpId: "vp-p1",
    clipId: "clip-p1",
    boxId: "box-p1",
    pinsId: "pins-p1",
    hudDotId: "hud-p1-dot",
    hudBadgeId: "hud-p1-badge",
    hudScaleId: "scale-hud-p1",
    iframe: null,
    currentSrc: null,
    relPath: null,
    mountCount: 0,
  },
  p2: {
    key: "p2",
    hostId: "host-p2",
    vpId: "vp-p2",
    clipId: "clip-p2",
    boxId: "box-p2",
    pinsId: "pins-p2",
    hudDotId: "hud-p2-dot",
    hudBadgeId: "hud-p2-badge",
    hudScaleId: "scale-hud-p2",
    iframe: null,
    currentSrc: null,
    relPath: null,
    mountCount: 0,
  },
};

/** Return true when the existing iframe already points at the target sandbox URL. */
export function shouldReuseIframeSlot(
  slotSrc: string | null,
  targetSrc: string | null,
): boolean {
  return slotSrc !== null && targetSrc !== null && slotSrc === targetSrc;
}

/** Resolve CSS grid layout attribute for the persistent dual-slot prototype surface. */
export function resolveProtoLayout(
  splitMode: SplitMode,
  slotP1Rel: string | null,
  slotP2Rel: string | null,
  activeSlot: "p1" | "p2",
): SplitLayout {
  if (splitMode === "compare" && slotP1Rel && slotP2Rel) return "compare";
  const resolvedActive: "p1" | "p2" =
    activeSlot === "p1" && slotP1Rel
      ? "p1"
      : activeSlot === "p2" && slotP2Rel
        ? "p2"
        : slotP2Rel
          ? "p2"
          : "p1";
  if (splitMode === "doc-proto") return resolvedActive === "p1" ? "doc-p1" : "doc-p2";
  return resolvedActive === "p1" ? "single-p1" : "single-p2";
}

function bundleRelative(packet: PacketItem, relPath: string): string {
  const prefix = `${packet.relPath}/`;
  return relPath.startsWith(prefix) ? relPath.slice(prefix.length) : relPath;
}

/**
 * Assign packet prototypes to persistent p1/p2 slots without clearing existing matching mounts.
 * Keeps `p1` as previous/older revision and `p2` as latest/primary revision.
 */
export function syncProtoSlotsForPacket(
  state: AppState,
  packet: PacketItem | undefined,
  requestedProtoRel?: string,
): void {
  if (!packet) {
    state.slotP1Rel = null;
    state.slotP2Rel = null;
    return;
  }
  const protos = sortPrototypesByRank(
    packet.files.filter((f) => isBundlePrototypeFile(packet.relPath, f)),
  );
  if (
    requestedProtoRel &&
    packet.files.some((f) => f.relPath === requestedProtoRel && f.kind === "prototype") &&
    !protos.some((p) => p.relPath === requestedProtoRel)
  ) {
    state.slotP1Rel = null;
    state.slotP2Rel = requestedProtoRel;
    state.activeProtoSlot = "p2";
    state.splitMode = "single";
    return;
  }
  if (protos.length === 0) {
    state.slotP1Rel = null;
    state.slotP2Rel = null;
    return;
  }

  if (requestedProtoRel && protos.some((p) => p.relPath === requestedProtoRel)) {
    if (state.slotP1Rel === requestedProtoRel) {
      state.activeProtoSlot = "p1";
    } else if (state.slotP2Rel === requestedProtoRel) {
      state.activeProtoSlot = "p2";
    } else if (protos.length >= 2) {
      const idx = protos.findIndex((p) => p.relPath === requestedProtoRel);
      const other = protos[idx === protos.length - 1 ? idx - 1 : protos.length - 1];
      if (idx < protos.length - 1) {
        state.slotP1Rel = requestedProtoRel;
        state.slotP2Rel = other?.relPath ?? null;
        state.activeProtoSlot = "p1";
      } else {
        state.slotP1Rel = other?.relPath ?? null;
        state.slotP2Rel = requestedProtoRel;
        state.activeProtoSlot = "p2";
      }
    } else {
      state.slotP1Rel = null;
      state.slotP2Rel = requestedProtoRel;
      state.activeProtoSlot = "p2";
    }
    return;
  }

  state.slotP2Rel = protos[protos.length - 1]!.relPath;
  state.slotP1Rel = protos.length >= 2 ? protos[protos.length - 2]!.relPath : null;
  state.activeProtoSlot = "p2";
}

/** Advance prototype slots on server refresh without overriding explicit selection when no new rank appears. */
export function reconcileProtoSlotsAfterRefresh(
  state: AppState,
  prevPacket: PacketItem | undefined,
  packet: PacketItem | undefined,
): void {
  if (state.stageView !== "proto" || !packet) return;
  const prevProtos = prevPacket
    ? sortPrototypesByRank(prevPacket.files.filter((f) => isBundlePrototypeFile(prevPacket.relPath, f)))
    : [];
  const nextProtos = sortPrototypesByRank(
    packet.files.filter((f) => isBundlePrototypeFile(packet.relPath, f)),
  );
  const latest = nextProtos[nextProtos.length - 1];
  const prevLatest = prevProtos[prevProtos.length - 1];
  if (latest && (!prevLatest || rankPrototypeFile(latest) > rankPrototypeFile(prevLatest))) {
    state.activeFileRel = latest.relPath;
    state.slotP1Rel = nextProtos.length >= 2 ? nextProtos[nextProtos.length - 2]!.relPath : null;
    state.slotP2Rel = latest.relPath;
    state.activeProtoSlot = "p2";
    syncProtoSlotsForPacket(state, packet, latest.relPath);
    return;
  }
  const activeSlotRel = state.activeProtoSlot === "p1" ? state.slotP1Rel : state.slotP2Rel;
  syncProtoSlotsForPacket(state, packet, activeSlotRel ?? undefined);
}

function ensureSlotIframe(slot: ProtoSlot): HTMLIFrameElement {
  if (slot.iframe && !slot.iframe.isConnected) {
    slot.iframe = null;
    slot.currentSrc = null;
    slot.relPath = null;
  }
  if (slot.iframe && slot.iframe.isConnected) return slot.iframe;
  const box = $(slot.boxId);
  const pins = $(slot.pinsId);
  const existing = box.querySelector<HTMLIFrameElement>("iframe.proto-iframe");
  if (existing) {
    slot.iframe = existing;
    return existing;
  }
  const iframe = document.createElement("iframe");
  iframe.className = "proto-iframe";
  iframe.setAttribute("sandbox", "allow-scripts");
  iframe.dataset.slot = slot.key;
  box.insertBefore(iframe, pins);
  slot.iframe = iframe;
  slot.mountCount += 1;
  return iframe;
}

function applySlotScale(slot: ProtoSlot, state: AppState): void {
  const vp = $(slot.vpId);
  const clip = $(slot.clipId);
  const box = $(slot.boxId);
  const scaleHud = $(slot.hudScaleId);

  const padding = 16;
  const availableWidth = Math.max(0, (vp.clientWidth || 0) - padding);
  const availableHeight = Math.max(240, (vp.clientHeight || 0) - padding);
  const calc = computeProtoScale(state.protoWidth, availableWidth, state.oneToOne);

  vp.dataset.oneToOne = String(state.oneToOne && state.protoWidth !== "fit");

  if (calc.naturalWidth === null) {
    clip.style.width = "100%";
    clip.style.height = "100%";
    box.style.width = "100%";
    box.style.height = "100%";
    box.style.transform = "";
  } else {
    const height = Math.max(360, availableHeight);
    clip.style.width = `${calc.scaledWidth ?? calc.naturalWidth}px`;
    clip.style.height = `${Math.round(height * calc.scale)}px`;
    box.style.width = `${calc.naturalWidth}px`;
    box.style.height = `${height}px`;
    box.style.transform = calc.scale === 1 ? "" : `scale(${calc.scale})`;
  }
  scaleHud.textContent = calc.pctLabel;
}

function renderSlotPins(slot: ProtoSlot, state: AppState, packet: PacketItem | undefined): void {
  const layer = $(slot.pinsId);
  layer.classList.toggle("is-armed", state.pinModeArmed);
  layer.dataset.slot = slot.key;
  layer.title = state.pinModeArmed ? dictionaries[state.locale].pinClickHint : "";

  const currentRevisions = currentBundleRevisions(state.decisions, packet?.bundleId ?? "", packet?.targetRevision);
  const markers: string[] = [];
  state.pins.forEach((pin) => {
    if (!isCurrentRoundPin(pin, currentRevisions)) return;
    const anchor = state.pinAnchors.get(pin.id);
    if (!anchor || anchor.slot !== slot.key) return;
    if (slot.relPath && !pinTargetBelongsToFile(pin.target, slot.relPath)) return;
    markers.push(
      `<button type="button" class="pin-marker" style="left:${anchor.xPct}%;top:${anchor.yPct}%;" data-pin-marker="${esc(pin.id)}" title="${esc(pin.text)}">${markers.length + 1}</button>`,
    );
  });
  layer.innerHTML = markers.join("");
}

function syncOneSlot(
  slot: ProtoSlot,
  packet: PacketItem | undefined,
  relPath: string | null,
  state: AppState,
): void {
  const dict = dictionaries[state.locale];
  const file = packet && relPath ? packet.files.find((f) => f.relPath === relPath) : undefined;
  const baseSrc =
    packet && file
      ? buildSandboxUrl(file.sandboxCapability, bundleRelative(packet, file.relPath))
      : null;
  const targetSrc =
    baseSrc && file?.mtimeMs !== undefined ? `${baseSrc}?mtime=${file.mtimeMs}` : baseSrc;

  if (slot.iframe && !slot.iframe.isConnected) {
    slot.iframe = null;
    slot.currentSrc = null;
    slot.relPath = null;
  }
  slot.relPath = file?.relPath ?? null;
  const dot = $(slot.hudDotId);
  const badge = $(slot.hudBadgeId);

  if (!file || !targetSrc) {
    dot.className = "sdot tone-neutral";
    badge.textContent = dict.protoEmpty;
    applySlotScale(slot, state);
    renderSlotPins(slot, state, packet);
    return;
  }

  const iframe = ensureSlotIframe(slot);
  if (!shouldReuseIframeSlot(slot.currentSrc, targetSrc)) {
    iframe.src = targetSrc;
    slot.currentSrc = targetSrc;
  }
  iframe.title = file.relPath;
  dot.className = "sdot tone-success";
  badge.textContent = `${shortProtoBadge(file)} · ${dict.protoMountBadge.replace("{n}", String(slot.mountCount))}`;
  applySlotScale(slot, state);
  renderSlotPins(slot, state, packet);
}

export function renderStageTools(state: AppState, packet: PacketItem | undefined): void {
  const dict = dictionaries[state.locale];
  const container = $("stage-tools");
  const protos = packet
    ? sortPrototypesByRank(packet.files.filter((f) => isBundlePrototypeFile(packet.relPath, f)))
    : [];
  if (state.stageView !== "proto" || protos.length === 0) {
    container.innerHTML = "";
    return;
  }

  const canCompare = protos.length >= 2;
  const slotPrev = protos.find((p) => p.relPath === state.slotP1Rel);
  const slotLatest = protos.find((p) => p.relPath === state.slotP2Rel);
  const comparePair =
    slotPrev && slotLatest && slotPrev.relPath !== slotLatest.relPath
      ? ([slotPrev, slotLatest] as const)
      : canCompare
        ? ([protos[protos.length - 2]!, protos[protos.length - 1]!] as const)
        : null;
  const compareLabel = comparePair
    ? `${shortProtoBadge(comparePair[0])} ↔ ${shortProtoBadge(comparePair[1])}`
    : dict.splitProtoCompare;
  const splitButtons: Array<[SplitMode, string, boolean]> = [
    ["single", dict.splitSingle, false],
    ["doc-proto", dict.splitContractProto, false],
    ["compare", compareLabel, !canCompare],
  ];
  const splitHtml = `<div class="seg" role="group" aria-label="${esc(dict.splitView)}">${splitButtons
    .map(
      ([mode, label, disabled]) =>
        `<button type="button" class="seg-btn" data-split-mode="${mode}" aria-pressed="${state.splitMode === mode}"${disabled ? " disabled" : ""}>${esc(label)}</button>`,
    )
    .join("")}</div>`;

  const protoSwitchHtml =
    protos.length > 1
      ? `<div class="seg" role="group" aria-label="${esc(dict.protoSwitch)}">${protos
          .map((proto) => {
            const activeRel = state.activeProtoSlot === "p1" ? state.slotP1Rel : state.slotP2Rel;
            const selected = activeRel === proto.relPath;
            return `<button type="button" class="seg-btn" data-proto-rev="${esc(proto.relPath)}" aria-pressed="${selected}">${esc(shortProtoBadge(proto))}</button>`;
          })
          .join("")}</div>`
      : "";

  const widthsHtml = `<div class="seg" role="group" aria-label="${esc(dict.protoViewport)}">${PROTO_VIEWPORT_PRESETS.map(
    (preset) =>
      `<button type="button" class="seg-btn" data-proto-width="${preset.width}" aria-pressed="${state.protoWidth === preset.width}">${preset.width === "fit" ? esc(dict.scaleFit) : esc(preset.label)}</button>`,
  ).join("")}</div>`;

  const oneToOneBtn =
    state.protoWidth !== "fit"
      ? `<button type="button" class="btn btn-sm${state.oneToOne ? " is-active" : ""}" data-toggle-1to1="1" aria-pressed="${state.oneToOne}">${esc(dict.scaleOneToOne)}</button>`
      : "";

  const pinArmBtn = `<button type="button" class="btn btn-sm${state.pinModeArmed ? " is-active" : ""}" data-toggle-pin-arm="1" aria-pressed="${state.pinModeArmed}">${esc(state.pinModeArmed ? dict.pinModeArmed : dict.pinModeArm)}</button>`;

  container.innerHTML = `${splitHtml}${protoSwitchHtml}${widthsHtml}${oneToOneBtn}${pinArmBtn}`;
}

export function renderSplitDocPane(state: AppState, packet: PacketItem | undefined): void {
  const dict = dictionaries[state.locale];
  $("split-doc-label").textContent = dict.docLabel;
  const select = $("split-doc-select") as HTMLSelectElement;
  select.setAttribute("aria-label", dict.docSelectAria);
  const main = $("split-doc-main");

  if (!packet) {
    select.innerHTML = "";
    main.innerHTML = renderSplitDocHtml(undefined, { locale: state.locale });
    return;
  }
  const mdFiles = filterVisiblePacketFiles(packet.files).filter((f) => f.kind === "markdown");
  if (mdFiles.length === 0) {
    select.innerHTML = "";
    main.innerHTML = renderSplitDocHtml(undefined, { locale: state.locale });
    return;
  }

  const chosen =
    (state.splitDocRel ? mdFiles.find((f) => f.relPath === state.splitDocRel) : undefined) ??
    mdFiles.find((f) => f.relPath.includes("goal-contract") || f.relPath.includes("delivery-compass")) ??
    mdFiles[0]!;
  state.splitDocRel = chosen.relPath;

  select.innerHTML = mdFiles
    .map(
      (file) =>
        `<option value="${esc(file.relPath)}"${file.relPath === chosen.relPath ? " selected" : ""}>${esc(fileBasename(file.relPath))}</option>`,
    )
    .join("");

  const doc = state.docs.get(`${packet.root}:${chosen.relPath}`);
  main.innerHTML = renderSplitDocHtml(doc, {
    locale: state.locale,
    readOnlyBanner: packet.root === "iterations" || packet.standalone ? dict.readOnlyHint : null,
  });
}

export function renderProtoStage(state: AppState, packet: PacketItem | undefined): void {
  const surface = $("proto-grid-surface");
  const layout = resolveProtoLayout(
    state.splitMode,
    state.slotP1Rel,
    state.slotP2Rel,
    state.activeProtoSlot,
  );
  surface.dataset.layout = layout;

  syncOneSlot(slots.p1, packet, state.slotP1Rel, state);
  syncOneSlot(slots.p2, packet, state.slotP2Rel, state);

  if (state.splitMode === "doc-proto") {
    renderSplitDocPane(state, packet);
  }
  renderStageTools(state, packet);
}

export function updateProtoScalesOnly(state: AppState): void {
  applySlotScale(slots.p1, state);
  applySlotScale(slots.p2, state);
}

export function getProtoSlotMountCount(slot: "p1" | "p2"): number {
  return slots[slot].mountCount;
}

/** Reset persistent slot bookkeeping so isolated DOM harnesses start from clean module state. */
export function resetProtoSlots(): void {
  for (const key of ["p1", "p2"] as const) {
    slots[key].iframe = null;
    slots[key].currentSrc = null;
    slots[key].relPath = null;
    slots[key].mountCount = 0;
  }
}
