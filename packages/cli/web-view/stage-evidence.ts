import type { ViewEvidenceSummary } from "../../engine/src/domains/view/types";
import type { ClientViewFile } from "../../commands/src/view/decisions";
import { captureAttemptKey, pairEvidenceCaptures, parseEvidenceCapturePath, type PairedCaptures } from "./evidence";
import { dictionaries, formatEvidenceEnum, type Locale } from "./locale";
import { buildSandboxUrl, clampCurtainPosition } from "./prototype";
import { evidenceVerdictClass, isBundlePrototypeFile, sortPrototypesByRank } from "./state";
import { $, esc, fileBasename } from "./dom";
import type { AppState, EvidenceCapture, PacketItem } from "./types";

function bundleRelative(packet: PacketItem, relPath: string): string {
  const prefix = `${packet.relPath}/`;
  return relPath.startsWith(prefix) ? relPath.slice(prefix.length) : relPath;
}

export function fileContentUrl(packet: PacketItem, relPath: string): string {
  return `/view/${packet.root}/${relPath.split("/").map(encodeURIComponent).join("/")}`;
}

export function toEvidenceCapture(packet: PacketItem, file: ClientViewFile): EvidenceCapture | null {
  const parsed = parseEvidenceCapturePath(bundleRelative(packet, file.relPath));
  if (!parsed) return null;
  return {
    checkpoint: parsed.checkpoint,
    scenario: parsed.scenario,
    relPath: file.relPath,
    ...(parsed.attempt !== undefined ? { attempt: parsed.attempt } : {}),
  };
}

export function hasPairedEvidence(packet: PacketItem): boolean {
  if (packet.evidence) return true;
  const captures = packet.files
    .filter((f) => f.kind === "image")
    .map((f) => toEvidenceCapture(packet, f))
    .filter((c): c is EvidenceCapture => c !== null);
  return captures.length > 0;
}

function baseStatusPillClass(status: string): string {
  if (status === "feature-absent") return "pill-accent";
  if (status === "captured") return "pill-success";
  return "pill-neutral";
}

function pickGreenfieldPrototype(packet: PacketItem): ClientViewFile | undefined {
  const protos = sortPrototypesByRank(
    packet.files.filter((f) => isBundlePrototypeFile(packet.relPath, f)),
  );
  if (protos.length === 0) return undefined;
  const preferred = packet.evidence?.prototypeRevision;
  if (preferred) {
    const exact = protos.find((f) => f.revision === preferred);
    if (exact) return exact;
  }
  return protos[protos.length - 1];
}

function greenfieldHeadline(evidence: ViewEvidenceSummary | undefined, locale: Locale): string {
  const dict = dictionaries[locale];
  const sha = evidence?.baseSha?.trim();
  if (sha) {
    return dict.greenfieldBaseline.replace("{sha}", () => sha.slice(0, 7));
  }
  return dict.greenfieldBaselineNoSha;
}

export function renderEvidenceBarHtml(evidence: ViewEvidenceSummary, locale: Locale): string {
  const dict = dictionaries[locale];
  return `<div class="ev-card"><div class="ev-card-head" style="justify-content:flex-start;">
    ${evidence.verdict ? `<span class="pill ${evidenceVerdictClass(evidence.verdict)} pill-mono">${esc(formatEvidenceEnum("verdict", evidence.verdict, locale))}</span>` : ""}
    ${evidence.baseSha ? `<span class="mono">${esc(dict.basePrefix)} ${esc(evidence.baseSha)}</span>` : ""}
    ${evidence.baseStatus ? `<span class="pill ${baseStatusPillClass(evidence.baseStatus)} pill-mono" data-base-status="${esc(evidence.baseStatus)}">${esc(formatEvidenceEnum("baseStatus", evidence.baseStatus, locale))}</span>` : ""}
    ${evidence.verificationSurface ? `<span class="mono">${esc(formatEvidenceEnum("verificationSurface", evidence.verificationSurface, locale))}</span>` : ""}
    ${evidence.verificationCadence ? `<span class="mono">${esc(formatEvidenceEnum("verificationCadence", evidence.verificationCadence, locale))}</span>` : ""}
    ${evidence.checkpoints.length > 0 ? `<span class="mono">${esc(evidence.checkpoints.join(", "))}</span>` : ""}
    ${evidence.prototypeRevision ? `<span class="mono">${esc(evidence.prototypeRevision)}</span>` : ""}
    ${evidence.planPath ? `<button type="button" class="pill pill-warning mono plan-pointer-btn" data-plan-path="${esc(evidence.planPath)}" title="${esc(dict.planPointerHint)}">plan_path: ${esc(evidence.planPath)} · ${esc(dict.planPointerHint)}</button>` : ""}
    ${evidence.baseReason ? `<span class="evid-base-reason">${esc(dict.baseReasonLabel)}: ${esc(evidence.baseReason)}</span>` : ""}
  </div></div>`;
}

function renderGreenfieldCardHtml(packet: PacketItem, locale: Locale, compact = false): string {
  const dict = dictionaries[locale];
  const evidence = packet.evidence;
  const proto = pickGreenfieldPrototype(packet);
  const title = greenfieldHeadline(evidence, locale);
  const reason = evidence?.baseReason
    ? `<p class="evid-greenfield-reason">${esc(evidence.baseReason)}</p>`
    : "";
  const protoBtn = proto
    ? `<button type="button" class="btn btn-sm btn-primary" data-select-file="${esc(packet.bundleId)}|${esc(proto.relPath)}">${esc(dict.openPrototype)}${proto.revision ? ` (${esc(proto.revision)})` : ""}</button>`
    : "";
  return `<div class="evid-greenfield-card${compact ? " is-compact" : ""}" data-greenfield-baseline="1" role="status">
    <div class="evid-greenfield-body">
      <div class="evid-greenfield-title"><span class="pill pill-accent pill-mono">${esc(dict.featureAbsent)}</span><strong>${esc(title)}</strong></div>
      ${reason}
    </div>
    ${protoBtn ? `<div class="evid-greenfield-actions">${protoBtn}</div>` : ""}
  </div>`;
}

function renderAttemptSelect(
  slotKey: string,
  attempts: readonly EvidenceCapture[],
  selected: EvidenceCapture | null,
  locale: Locale,
): string {
  if (attempts.length <= 1) return "";
  const dict = dictionaries[locale];
  const activeKey = selected ? captureAttemptKey(selected) : captureAttemptKey(attempts[attempts.length - 1]!);
  const ariaLabel = `${slotKey} ${dict.attemptLabel}`;
  const options = attempts
    .map((item, idx) => {
      const value = captureAttemptKey(item);
      const isSelected = value === activeKey;
      const suffix = idx === attempts.length - 1 ? dict.attemptLatestSuffix : "";
      const label = item.attempt ?? item.relPath;
      return `<option value="${esc(value)}"${isSelected ? " selected" : ""}>${esc(label)}${esc(suffix)}</option>`;
    })
    .join("");
  return `<label class="evid-attempt-control"><span class="evid-toolbar-label">${esc(slotKey)} ${esc(dict.attemptLabel)}</span><select class="evid-attempt-select mono" data-evid-attempt="${esc(slotKey)}" aria-label="${esc(ariaLabel)}">${options}</select></label>`;
}

function renderShot(
  packet: PacketItem,
  capture: EvidenceCapture | null,
  label: string,
  locale: Locale,
  extraClass = "",
  missingHtml?: string,
): string {
  const dict = dictionaries[locale];
  const src = capture ? fileContentUrl(packet, capture.relPath) : null;
  const fallback = missingHtml ?? `<div class="evid-missing">${esc(dict.missingObservation)}</div>`;
  return `<figure class="evid-shot ${extraClass}">${
    src
      ? `<img src="${esc(src)}" alt="${esc(label)}" data-zoom-image="${esc(src)}" />`
      : fallback
  }<figcaption class="mono">${esc(label)}</figcaption></figure>`;
}

type EvidencePair = PairedCaptures<EvidenceCapture>;

type EvidenceScenarioCategory = "prototype" | "base" | "single";

function scenarioCategoryOfPair(pair: EvidencePair): EvidenceScenarioCategory {
  const hasCp = pair.checkpoints.some((entry) => entry.capture !== null);
  if (pair.prototype !== null && hasCp) return "prototype";
  if (pair.base !== null && hasCp) return "base";
  return "single";
}

/** Resolve the compare heading: Prototype vs CP whenever prototype captures exist. */
export function evidenceCompareTitle(packet: PacketItem, state: AppState): string {
  const dict = dictionaries[state.locale];
  const hasPrototypeCapture = packet.files.some(
    (f) => f.kind === "image" && toEvidenceCapture(packet, f)?.checkpoint === "Prototype",
  );
  return hasPrototypeCapture ? dict.compareTitlePrototype : dict.compareTitle;
}

function filterEvidencePairs(pairs: readonly EvidencePair[], state: AppState): EvidencePair[] {
  const query = state.evidScenarioQuery.trim().toLowerCase();
  return pairs.filter((pair) => {
    if (state.evidScenarioCategory === "prototype" && scenarioCategoryOfPair(pair) !== "prototype") return false;
    if (state.evidScenarioCategory === "base" && scenarioCategoryOfPair(pair) !== "base") return false;
    if (query !== "" && !pair.scenario.toLowerCase().includes(query)) return false;
    return true;
  });
}

function renderScenarioSelectorHtml(
  pairs: readonly EvidencePair[],
  filtered: readonly EvidencePair[],
  selectedScenario: string,
  state: AppState,
): string {
  const dict = dictionaries[state.locale];
  const hasPrototypeCategory = pairs.some((pair) => scenarioCategoryOfPair(pair) === "prototype");
  const hasBaseCategory = pairs.some((pair) => scenarioCategoryOfPair(pair) === "base");
  const showCategoryTabs = hasPrototypeCategory && hasBaseCategory;
  const tabs = showCategoryTabs
    ? `<div class="seg evid-category-bar" role="group">
        ${(
          [
            ["all", dict.evidScenarioAll],
            ["prototype", dict.evidScenarioPrototype],
            ["base", dict.evidScenarioBase],
          ] as const
        )
          .map(
            ([value, label]) =>
              `<button type="button" class="seg-btn" data-evid-scenario-cat="${value}" aria-pressed="${state.evidScenarioCategory === value}">${esc(label)}</button>`,
          )
          .join("")}
      </div>`
    : "";
  const groups: Array<[EvidenceScenarioCategory, string]> = [
    ["prototype", dict.evidScenarioPrototype],
    ["base", dict.evidScenarioBase],
    ["single", dict.evidScenarioSingle],
  ];
  const optionGroups = groups
    .map(([category, label]) => {
      const items = filtered.filter((pair) => scenarioCategoryOfPair(pair) === category);
      if (items.length === 0) return "";
      return `<optgroup label="${esc(label)}">${items
        .map(
          (pair) =>
            `<option value="${esc(pair.scenario)}"${pair.scenario === selectedScenario ? " selected" : ""}>${esc(pair.scenario)}</option>`,
        )
        .join("")}</optgroup>`;
    })
    .join("");
  const index = filtered.findIndex((pair) => pair.scenario === selectedScenario);
  const countHtml =
    filtered.length === 0
      ? `<span class="evid-scenario-name">${esc(dict.evidScenarioNone)}</span>`
      : `<button type="button" class="btn btn-sm evid-scenario-nav" data-evid-scenario-prev="1" aria-label="${esc(dict.evidScenarioPrev)}">&#8592;</button>
        <select class="evid-selector-select" data-evid-scenario-select="1" aria-label="${esc(dict.evidScenarioSelectAria)}">${optionGroups}</select>
        <button type="button" class="btn btn-sm evid-scenario-nav" data-evid-scenario-next="1" aria-label="${esc(dict.evidScenarioNext)}">&#8594;</button>
        <span class="mono evid-selector-count">${index >= 0 ? index + 1 : 1} / ${filtered.length}</span>`;
  return `<div class="evid-selector" data-evid-selector="1">${tabs}
    <div class="evid-selector-row">
      <input type="search" class="evid-selector-search" data-evid-scenario-search="1" value="${esc(state.evidScenarioQuery)}" placeholder="${esc(dict.evidScenarioSearch)}" aria-label="${esc(dict.evidScenarioSearch)}" />
      ${countHtml}
    </div>
  </div>`;
}

export function renderEvidenceCompareHtml(packet: PacketItem, state: AppState): string {
  const dict = dictionaries[state.locale];
  const isFeatureAbsent = packet.evidence?.baseStatus === "feature-absent";
  const captures = packet.files
    .filter((f) => f.kind === "image")
    .map((f) => toEvidenceCapture(packet, f))
    .filter((c): c is EvidenceCapture => c !== null);
  const pairs = pairEvidenceCaptures(packet.evidence?.checkpoints ?? [], captures, state.evidAttempts);

  const metaBar = packet.evidence ? renderEvidenceBarHtml(packet.evidence, state.locale) : "";

  if (pairs.length === 0) {
    if (!isFeatureAbsent) {
      return `${metaBar}<div class="empty-state">${esc(dict.missingObservation)}</div>`;
    }
    return `${metaBar}<section class="evid-panel evid-panel-greenfield" aria-label="${esc(dict.compareTitle)}">${renderGreenfieldCardHtml(packet, state.locale)}</section>`;
  }

  const filteredPairs = filterEvidencePairs(pairs, state);
  const hasPrototypePairs = pairs.some((p) => p.prototype !== null);
  if (filteredPairs.length === 0) {
    const emptyTitle = hasPrototypePairs ? dict.compareTitlePrototype : dict.compareTitle;
    return `${metaBar}<section class="evid-panel" aria-label="${esc(emptyTitle)}">
      <div class="evid-panel-head"><strong>${esc(emptyTitle)}</strong>${renderScenarioSelectorHtml(pairs, filteredPairs, "", state)}</div>
      <div class="empty-state">${esc(dict.evidScenarioNone)}</div></section>`;
  }
  const selectedScenario =
    filteredPairs.find((p) => p.scenario === state.evidScenario)?.scenario ?? filteredPairs[0]!.scenario;
  const pair = pairs.find((p) => p.scenario === selectedScenario) ?? pairs[0]!;
  const isGreenfieldNoBase = isFeatureAbsent && pair.base === null;
  const hasCp = pair.checkpoints.length > 0;
  const hasMultiCp = pair.checkpoints.length >= 2;

  let defaultLeftSlot = pair.prototype !== null ? "Prototype" : "Base";
  const capturedCps = pair.checkpoints.filter((e) => e.capture);
  let defaultRightCp =
    capturedCps[capturedCps.length - 1]?.checkpoint ?? pair.checkpoints[0]?.checkpoint ?? "";
  if (pair.prototype === null && isGreenfieldNoBase && hasMultiCp) {
    const firstCaptured = capturedCps[0]?.checkpoint ?? pair.checkpoints[0]!.checkpoint;
    const lastCaptured =
      capturedCps[capturedCps.length - 1]?.checkpoint ??
      pair.checkpoints[pair.checkpoints.length - 1]!.checkpoint;
    defaultLeftSlot = firstCaptured;
    defaultRightCp =
      lastCaptured !== firstCaptured
        ? lastCaptured
        : (pair.checkpoints.find((e) => e.checkpoint !== firstCaptured)?.checkpoint ?? lastCaptured);
  }

  const leftOptions = [...(pair.prototype !== null ? ["Prototype"] : []), "Base", ...pair.checkpoints.map((e) => e.checkpoint)];
  const leftSlot =
    state.evidLeftSlot && leftOptions.includes(state.evidLeftSlot)
      ? state.evidLeftSlot
      : defaultLeftSlot;
  const selectedCp =
    state.activeCheckpoint && pair.checkpoints.some((e) => e.checkpoint === state.activeCheckpoint)
      ? state.activeCheckpoint
      : defaultRightCp;

  const leftCpEntry =
    leftSlot === "Base" || leftSlot === "Prototype"
      ? undefined
      : pair.checkpoints.find((e) => e.checkpoint === leftSlot);
  const leftCapture =
    leftSlot === "Base" ? pair.base : leftSlot === "Prototype" ? pair.prototype : (leftCpEntry?.capture ?? null);
  const leftAttempts =
    leftSlot === "Base"
      ? pair.baseAttempts
      : leftSlot === "Prototype"
        ? pair.prototypeAttempts
        : (leftCpEntry?.attempts ?? []);
  const cpEntry = pair.checkpoints.find((e) => e.checkpoint === selectedCp);
  const rightCapture = cpEntry?.capture ?? null;
  const rightAttempts = cpEntry?.attempts ?? [];
  const mode = hasCp ? state.evidMode : "sbs";
  const usePrototypeTitle = hasPrototypePairs || leftSlot === "Prototype";
  const compareTitle = usePrototypeTitle ? dict.compareTitlePrototype : dict.compareTitle;
  const curtainDrag = compareTitle;

  const scenarioBar =
    pairs.length > 1
      ? renderScenarioSelectorHtml(pairs, filteredPairs, pair.scenario, state)
      : `<span class="mono evid-scenario-name">${esc(pair.scenario)}</span>`;

  const modeBar = hasCp
    ? `<div class="seg evid-mode-bar" role="group" aria-label="${esc(compareTitle)}">
        <button type="button" class="seg-btn" data-evid-mode="sbs" aria-pressed="${mode === "sbs"}">${esc(dict.sideBySide)}</button>
        <button type="button" class="seg-btn" data-evid-mode="curtain" aria-pressed="${mode === "curtain"}">${esc(dict.curtainMode)}</button>
      </div>`
    : "";

  const optionLabel = (option: string): string =>
    option === "Base" ? dict.baseLabel : option === "Prototype" ? dict.prototypeLabel : option;
  const leftSlotBar =
    leftOptions.length >= 2
      ? `<div class="evid-slot-group"><span class="evid-toolbar-label">${esc(dict.compareLeftLabel)}</span><div class="seg evid-left-bar" role="group" aria-label="${esc(dict.compareLeftLabel)}">${leftOptions
          .map((option) => {
            const hasShot =
              option === "Base"
                ? pair.base !== null
                : option === "Prototype"
                  ? pair.prototype !== null
                  : Boolean(pair.checkpoints.find((e) => e.checkpoint === option)?.capture);
            const suffix = hasShot || (option === "Base" && isGreenfieldNoBase) ? "" : " · —";
            return `<button type="button" class="seg-btn" data-evid-left="${esc(option)}" aria-pressed="${option === leftSlot}">${esc(optionLabel(option))}${suffix}</button>`;
          })
          .join("")}</div></div>`
      : "";

  const rightLabel = hasMultiCp ? dict.compareRightLabel : dict.checkpointLabel;
  const cpBar = hasCp
    ? `<div class="evid-slot-group"><span class="evid-toolbar-label">${esc(rightLabel)}</span><div class="seg evid-cp-bar" role="group" aria-label="${esc(rightLabel)}">${pair.checkpoints
        .map(
          (entry) =>
            `<button type="button" class="seg-btn" data-evid-cp="${esc(entry.checkpoint)}" aria-pressed="${entry.checkpoint === selectedCp}">${esc(entry.checkpoint)}${entry.capture ? "" : " · —"}</button>`,
        )
        .join("")}</div></div>`
    : "";

  const leftAttemptSelect = renderAttemptSelect(leftSlot, leftAttempts, leftCapture, state.locale);
  const rightAttemptSelect =
    hasCp && selectedCp !== leftSlot
      ? renderAttemptSelect(selectedCp, rightAttempts, rightCapture, state.locale)
      : "";
  const controlsRow =
    leftSlotBar || cpBar || leftAttemptSelect || rightAttemptSelect
      ? `<div class="evid-cp-row">${leftSlotBar}${cpBar}${leftAttemptSelect}${rightAttemptSelect}</div>`
      : "";

  const showGreenfieldBanner = isGreenfieldNoBase && (leftSlot !== "Base" || mode === "curtain");
  const greenfieldBanner = showGreenfieldBanner ? renderGreenfieldCardHtml(packet, state.locale, true) : "";
  const leftDisplayLabel = optionLabel(leftSlot);
  const rightDisplayLabel = cpEntry?.checkpoint ?? "CP";
  const leftMissingHtml =
    leftSlot === "Base" && isGreenfieldNoBase ? renderGreenfieldCardHtml(packet, state.locale) : undefined;
  const leftCaption = leftCapture?.attempt ? `${leftDisplayLabel} · ${leftCapture.attempt}` : leftDisplayLabel;
  const rightCaption = rightCapture?.attempt ? `${rightDisplayLabel} · ${rightCapture.attempt}` : rightDisplayLabel;

  let body = "";
  if (mode === "curtain" && hasCp) {
    const pct = clampCurtainPosition(state.curtainPct);
    const leftTag = leftSlot === "Base" ? "BASE" : leftSlot === "Prototype" ? dict.prototypeLabel : leftSlot;
    const rightTag = rightDisplayLabel === "Base" ? "BASE" : rightDisplayLabel;
    body = `<div class="curtain-wrap">
      <div class="curtain-shell" data-curtain-shell="1" style="--curtain:${pct}%">
        ${renderShot(packet, rightCapture, rightCaption, state.locale, "curtain-layer")}
        ${renderShot(packet, leftCapture, leftCaption, state.locale, "curtain-layer curtain-overlay", leftMissingHtml)}
        <span class="curtain-tag curtain-tag-left mono">${esc(leftTag)}</span>
        <span class="curtain-tag curtain-tag-right mono">${esc(rightTag)}</span>
        <div class="curtain-divider"></div>
        <button type="button" class="curtain-handle" data-curtain-handle="1" aria-label="${esc(curtainDrag)}">⇆</button>
      </div>
      <div class="curtain-range-row"><span class="mono">${esc(leftTag)}</span><input type="range" min="0" max="100" step="1" value="${pct}" data-curtain-range="1" aria-label="${esc(curtainDrag)}" /><span class="mono" data-curtain-readout="1">${Math.round(pct)}%</span><span class="mono">${esc(rightTag)}</span></div>
    </div>`;
  } else {
    body = `<div class="evid-grid">${renderShot(packet, leftCapture, leftCaption, state.locale, "", leftMissingHtml)}${
      hasCp ? renderShot(packet, rightCapture, rightCaption, state.locale) : ""
    }</div>`;
  }

  return `${metaBar}<section class="evid-panel" data-evid-left-slot="${esc(leftSlot)}" data-evid-right-slot="${esc(selectedCp)}" aria-label="${esc(compareTitle)}">
    <div class="evid-panel-head"><strong>${esc(compareTitle)}</strong>${scenarioBar}${modeBar}</div>
    ${greenfieldBanner}${controlsRow}${body}</section>`;
}

/** Render a standalone single image file without duplicating any Base/CP comparison chrome above it. */
export function renderSingleImageHtml(packet: PacketItem, file: ClientViewFile): string {
  const src = fileContentUrl(packet, file.relPath);
  return `<div class="single-image-card"><div class="mono single-image-meta">${esc(file.relPath)}</div>
    <img src="${esc(src)}" alt="${esc(fileBasename(file.relPath))}" data-zoom-image="${esc(src)}" /></div>`;
}

/** Render a non-prototype report (visual-compare/index.html) inside a contained sandboxed iframe. */
export function renderReportPane(packet: PacketItem, file: ClientViewFile | undefined, state: AppState): void {
  const iframe = document.getElementById("report-frame") as HTMLIFrameElement | null;
  const missing = document.getElementById("report-missing");
  if (!iframe) return;
  const baseSrc = file ? buildSandboxUrl(file.sandboxCapability, bundleRelative(packet, file.relPath)) : null;
  if (!file || !baseSrc) {
    iframe.removeAttribute("src");
    iframe.hidden = true;
    if (missing) {
      missing.hidden = false;
      missing.textContent = dictionaries[state.locale].missingObservation;
    }
    return;
  }
  iframe.hidden = false;
  if (missing) missing.hidden = true;
  const src = file.mtimeMs !== undefined ? `${baseSrc}?mtime=${file.mtimeMs}` : baseSrc;
  if (iframe.getAttribute("src") !== src) iframe.setAttribute("src", src);
  iframe.title = file.relPath;
}

export function renderEvidencePane(packet: PacketItem, state: AppState, singleImage?: ClientViewFile): void {
  const container = $("evidence-content");
  if (singleImage) {
    container.innerHTML = renderSingleImageHtml(packet, singleImage);
    return;
  }
  container.innerHTML = renderEvidenceCompareHtml(packet, state);
}

export function setCurtainFromClientX(state: AppState, clientX: number): void {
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
