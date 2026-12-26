import type {
  ArtifactManifest,
  ArtifactSection,
} from "../../engine/src/domains/artifact/types";
import { loadBundleManifest, type LoadBundleManifestOutcome } from "./api";
import { esc } from "./dom";
import { dictionaries, type Locale } from "./locale";
import { shouldLoadBundleManifest } from "./state";

const ARTIFACT_SECTION_ORDER: readonly ArtifactSection[] = [
  "anchor",
  "evidence",
  "decisions",
  "tamperLock",
];

export type BundleInspectorOptions = {
  locale: Locale;
  scopeMode?: string;
  locked?: boolean;
  loading?: boolean;
  error?: string | null;
  bundlePath?: string;
};

export function bundleInspectorOptionsFromState(
  state: {
    scope: { mode: string; bundleName?: string };
    lockedScope?: boolean;
    scopeLocked?: boolean;
    bundleLoading?: boolean;
    bundleLoadError?: string | null;
  },
  locale: Locale,
): BundleInspectorOptions {
  return {
    locale,
    scopeMode: state.scope.mode,
    locked: state.lockedScope === true || state.scopeLocked === true,
    loading: state.bundleLoading === true,
    error: state.bundleLoadError ?? null,
    ...(state.scope.mode === "bundle" && state.scope.bundleName
      ? { bundlePath: state.scope.bundleName }
      : {}),
  };
}

export function formatBundleSize(size: number): string {
  const bytes = Number.isFinite(size) && size > 0 ? Math.floor(size) : 0;
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

function quoteCliArg(value: string): string {
  if (/^[A-Za-z0-9._:/-]+$/.test(value)) return value;
  return `'${value.replace(/'/g, `'\\''`)}'`;
}

export function buildBundleVerifyCommand(bundlePath: string): string {
  return `mstar artifact verify ${quoteCliArg(bundlePath)}`;
}

export function buildBundleServeCommand(bundlePath: string): string {
  return `mstar view serve --bundle ${quoteCliArg(bundlePath)}`;
}

export type BundleLoaderState = {
  scope: { mode: string };
  lockedScope?: boolean;
  scopeLocked?: boolean;
  bundleManifest: ArtifactManifest | null;
  bundleLoaded: boolean;
  bundleLoading: boolean;
  bundleLoadError: string | null;
};

/** Fetches /api/bundle once in unlocked bundle scope; never requests it otherwise. */
export async function ensureBundleManifest(options: {
  state: BundleLoaderState;
  pathname?: string;
  force?: boolean;
  onUpdate?: () => void;
  loadManifest?: () => Promise<LoadBundleManifestOutcome>;
}): Promise<boolean> {
  const { state } = options;
  const loadManifest = options.loadManifest ?? loadBundleManifest;
  const allowed = shouldLoadBundleManifest({
    scopeMode: state.scope.mode,
    locked: state.lockedScope === true || state.scopeLocked === true,
    pathname: options.pathname,
    bundleLoaded: options.force === true ? false : state.bundleLoaded,
    bundleLoading: state.bundleLoading,
  });
  if (!allowed) return false;

  state.bundleLoading = true;
  state.bundleLoadError = null;
  options.onUpdate?.();
  let result: LoadBundleManifestOutcome;
  try {
    result = await loadManifest();
  } catch (error) {
    result = { ok: false, status: 0, error: error instanceof Error ? error.message : String(error) };
  }
  state.bundleLoading = false;
  state.bundleLoaded = true;
  if (result.ok) {
    state.bundleManifest = result.manifest;
    state.bundleLoadError = null;
  } else {
    state.bundleManifest = null;
    state.bundleLoadError = result.error ?? `HTTP ${result.status}`;
  }
  options.onUpdate?.();
  return result.ok;
}

function renderShell(body: string, locale: Locale): string {
  const dict = dictionaries[locale];
  return `<div class="collab-panel bundle-panel" data-panel="bundle" data-testid="bundle-inspector">
    <div class="collab-head">
      <div><h2 class="collab-title">${esc(dict.bundleTitle)}</h2><p class="collab-muted">${esc(dict.bundleSub)}</p></div>
      <span class="pill pill-neutral">${esc(dict.readonlyBadge)}</span>
    </div>
    <p class="collab-note">${esc(dict.bundleReadonlyNote)}</p>
    ${body}
  </div>`;
}

export function renderBundleInspector(
  manifest: ArtifactManifest | null,
  options: BundleInspectorOptions,
): string {
  if (options.locked === true || (options.scopeMode !== undefined && options.scopeMode !== "bundle")) {
    return "";
  }
  const dict = dictionaries[options.locale];

  if (!manifest) {
    const body = options.loading
      ? `<div class="collab-box collab-muted" data-bundle-state="loading" role="status">${esc(dict.bundleLoading)}</div>`
      : `<div class="collab-box" data-bundle-state="${options.error ? "error" : "unavailable"}" role="status">
          <div class="collab-state-title">${esc(dict.bundleUnavailableTitle)}</div>
          <p class="collab-muted">${esc(dict.bundleUnavailableBody)}</p>
          ${options.error ? `<p class="collab-muted mono">${esc(options.error)}</p>` : ""}
          <div class="collab-meta-row"><button type="button" class="btn btn-sm" data-retry-bundle="1">${esc(dict.retryLoad)}</button></div>
        </div>`;
    return renderShell(body, options.locale);
  }

  const blind = manifest.role === "blind-verifier";
  const roleCards = (["owner-full", "blind-verifier"] as const)
    .map((role) => {
      const active = manifest.role === role;
      const title = role === "owner-full" ? dict.bundleRoleOwnerLabel : dict.bundleRoleBlindLabel;
      const desc = role === "owner-full" ? dict.bundleRoleOwnerDesc : dict.bundleRoleBlindDesc;
      return `<div class="collab-box bundle-role-card${active ? " is-active" : ""}" data-role-card="${role}" data-active="${active}">
        <div class="bundle-role-head"><strong class="mono">${role}</strong>${active ? `<span class="pill bundle-role-badge">${esc(dict.bundleCurrentRole)}</span>` : ""}</div>
        <div class="bundle-role-label">${esc(title)}</div>
        <p class="collab-muted">${esc(desc)}</p>
      </div>`;
    })
    .join("");

  const banner = blind
    ? `<div class="bundle-stripped-banner" data-testid="stripped-for-blindness"><strong>${esc(dict.strippedBanner)}</strong><div class="bundle-banner-detail">${esc(dict.strippedBannerDetail)}</div></div>`
    : "";

  const metaRows: Array<[string, string]> = [
    ["schemaVersion", manifest.schemaVersion],
    ["bundleId", manifest.bundleId],
    ["role", manifest.role],
    ["redacted", String(manifest.redacted)],
    ["createdAt", manifest.createdAt],
    ["sourceRepo", manifest.sourceRepo],
    ["sourceRef", manifest.sourceRef],
  ];
  const metaHtml = metaRows
    .map(
      ([key, value]) =>
        `<div class="bundle-meta-item"><dt class="mono">${esc(key)}</dt><dd class="mono">${esc(value)}</dd></div>`,
    )
    .join("");

  const sectionsHtml = ARTIFACT_SECTION_ORDER.map((section) => {
    const raw = manifest.sections?.[section];
    const paths = Array.isArray(raw) ? raw : [];
    const items =
      paths.length > 0
        ? `<ul class="bundle-path-list">${paths.map((p) => `<li class="mono">${esc(p)}</li>`).join("")}</ul>`
        : `<p class="collab-muted">${esc(dict.bundleSectionEmpty)}</p>`;
    return `<div class="collab-box bundle-section-card" data-section="${section}">
      <div class="bundle-section-head"><strong class="mono">${section}</strong><span class="pill pill-neutral mono">${paths.length}</span></div>
      ${items}
    </div>`;
  }).join("");

  const entriesHtml =
    manifest.entries.length > 0
      ? manifest.entries
          .map(
            (entry) => `<div class="bundle-file-row" data-entry-section="${esc(entry.section)}">
              <code class="bundle-path">${esc(entry.path)}</code>
              <span class="pill pill-neutral">${esc(entry.section)}</span>
              <span class="mono collab-muted bundle-size">${esc(formatBundleSize(entry.size))}</span>
              <code class="bundle-sha mono collab-muted" title="${esc(entry.sha256)}">${esc(entry.sha256)}</code>
            </div>`,
          )
          .join("")
      : `<p class="collab-muted">${esc(dict.bundleSectionEmpty)}</p>`;

  const strippedRows = manifest.strippedEntries
    .map(
      (item) => `<div class="bundle-file-row bundle-stripped-row">
        <code class="bundle-path">${esc(item.path)}</code>
        <span class="pill pill-neutral">${esc(item.section)}</span>
        <span class="pill pill-warning bundle-stripped-marker">${esc(dict.strippedMarker)}</span>
        <span class="bundle-reason">${esc(item.reason)}</span>
      </div>`,
    )
    .join("");

  const strippedSection = blind
    ? `<div class="collab-box bundle-stripped-box">
        <div class="bundle-section-head"><h3 class="bundle-subhead">${esc(dict.bundleStrippedTitle)}</h3><span class="pill pill-neutral mono">${manifest.strippedEntries.length}</span></div>
        ${manifest.strippedEntries.length > 0 ? strippedRows : `<p class="collab-muted">${esc(dict.bundleNoStripped)}</p>`}
      </div>`
    : `${manifest.strippedEntries.length > 0 ? `<div class="collab-box bundle-stripped-box"><div class="bundle-section-head"><h3 class="bundle-subhead">${esc(dict.bundleStrippedTitle)}</h3><span class="pill pill-neutral mono">${manifest.strippedEntries.length}</span></div>${strippedRows}</div>` : ""}<p class="collab-note bundle-owner-note" data-role-note="owner-full">${esc(dict.bundleOwnerCutNote)}</p>`;

  const hasBundlePath = typeof options.bundlePath === "string" && options.bundlePath.trim() !== "";
  const bundlePath = hasBundlePath ? options.bundlePath! : "<bundle-path>";
  const commands = [buildBundleVerifyCommand(bundlePath), buildBundleServeCommand(bundlePath)];
  const cliHtml = commands
    .map(
      (cmd) =>
        `<div class="collab-cli-row"><code>${esc(cmd)}</code><button type="button" class="btn btn-sm" data-copy-cmd="${esc(cmd)}">${esc(dict.copyCommand)}</button></div>`,
    )
    .join("");
  const placeholderNote = hasBundlePath
    ? ""
    : `<p class="collab-note" data-bundle-cli-placeholder="1">${esc(dict.bundlePathPlaceholderNote)}</p>`;

  const body = `
    <div class="bundle-meta-box collab-box"><dl class="bundle-kv">${metaHtml}</dl></div>
    <div class="bundle-role-grid">${roleCards}</div>
    ${banner}
    <section class="bundle-block" aria-label="${esc(dict.bundleSectionsTitle)}"><h3 class="bundle-subhead">${esc(dict.bundleSectionsTitle)}</h3><div class="bundle-section-grid">${sectionsHtml}</div></section>
    <section class="bundle-block" aria-label="${esc(dict.bundleEntriesTitle)}"><h3 class="bundle-subhead">${esc(dict.bundleEntriesTitle)} · <span class="mono">${manifest.entries.length}</span></h3><div class="collab-box bundle-list-box">${entriesHtml}</div></section>
    ${strippedSection}
    <div class="bundle-cli-block">
      <h3 class="bundle-subhead">${esc(dict.bundleCliTitle)}</h3>
      <p class="collab-muted">${esc(dict.bundleCliSub)}</p>
      ${placeholderNote}
      ${cliHtml}
    </div>`;

  return renderShell(body, options.locale);
}
