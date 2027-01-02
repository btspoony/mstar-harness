import type {
  ViewEvidenceSummary,
  ViewFileKind,
  ViewPendingDecision,
  ViewRefusal,
  ViewRoot,
} from "../../engine/src/domains/view/types";
import {
  buildViewDeeplinkPath,
  filterVisiblePacketFiles,
  isBundlePrototypeFile,
  isOwnerDecisionsFile,
  packetRelativeFilePath,
  pickPrimaryViewFile,
  rankPrototypeFile,
  sortPrototypesByRank,
} from "../../engine/src/domains/view/helpers";
import type { ClientPacket } from "../../commands/src/view/decisions";
import { detectLocale, saveLocale, type KeyValueStorage, type Locale } from "./locale";
import {
  classifyDecisionActionTone,
  indexReceiptsByDecision,
  isDecisionDecided,
  selectActiveReceiptFromIndex,
} from "./decisions";
import { buildQuickNotes, type QuickNotesReceiptInput } from "./quick-notes";
import type { PacketDecisionStats, PinAnchor } from "./types";

export type { ClientPacket, ClientViewFile } from "../../commands/src/view/decisions";
export {
  filterVisiblePacketFiles,
  isBundlePrototypeFile,
  isOwnerDecisionsFile,
  rankPrototypeFile,
  sortPrototypesByRank,
};

const PINS_STORAGE_KEY = "mstar-view-pins";

export type PacketFilter = {
  root: ViewRoot | "all";
  pendingOnly: boolean;
  search: string;
};

type FilterablePacket = {
  root: ViewRoot;
  bundleId: string;
  title: string;
  relPath: string;
  pendingCount?: number;
};

export function filterPackets<P extends FilterablePacket>(
  packets: readonly P[],
  filter: PacketFilter,
): P[] {
  const query = filter.search.trim().toLowerCase();
  return packets.filter((packet) => {
    if (filter.root !== "all" && packet.root !== filter.root) return false;
    if (filter.pendingOnly && (packet.pendingCount ?? 0) <= 0) return false;
    if (query === "") return true;
    const haystack = `${packet.title}\n${packet.relPath}\n${packet.bundleId}`.toLowerCase();
    return haystack.includes(query);
  });
}

export function packetFilterForTarget<P extends FilterablePacket>(
  packets: readonly P[],
  filter: PacketFilter,
  targetBundleId: string | null | undefined,
): PacketFilter {
  if (!targetBundleId) return filter;
  return filterPackets(packets, filter).some((packet) => packet.bundleId === targetBundleId)
    ? filter
    : { root: "all", pendingOnly: false, search: "" };
}

export const SIDEBAR_PAGE_SIZE = 20;

export type PacketDecisionSignal = "pending" | "decided" | "none";

export function packetDecisionSignal(
  decisionCount: number,
  receiptCount: number,
  pendingCount: number,
): PacketDecisionSignal {
  if (pendingCount > 0) return "pending";
  return decisionCount > 0 || receiptCount > 0 ? "decided" : "none";
}

export function sidebarVisibleWindow<T>(filtered: readonly T[], visibleCount: number): T[] {
  return filtered.slice(0, Math.max(0, Math.min(filtered.length, Math.floor(visibleCount))));
}

export function applyPacketFilterChange<T extends PacketFilter>(
  current: T & { sidebarVisibleCount: number },
  patch: Partial<PacketFilter>,
): T & { sidebarVisibleCount: number } {
  const next = { ...current, ...patch };
  const changed =
    next.root !== current.root ||
    next.pendingOnly !== current.pendingOnly ||
    next.search !== current.search;
  return { ...next, sidebarVisibleCount: changed ? SIDEBAR_PAGE_SIZE : next.sidebarVisibleCount };
}

export function visibleCountIncludingTarget<T extends { bundleId: string }>(
  filtered: readonly T[],
  currentVisible: number,
  targetBundleId: string | null | undefined,
): number {
  const base = Math.max(SIDEBAR_PAGE_SIZE, Math.floor(currentVisible));
  if (!targetBundleId) return base;
  const index = filtered.findIndex((item) => item.bundleId === targetBundleId);
  return index === -1 ? base : Math.min(filtered.length, Math.max(base, index + 1));
}

export function adjacentFilteredPacket<T extends { bundleId: string }>(
  filtered: readonly T[],
  currentBundleId: string | null | undefined,
  delta: 1 | -1,
): T | null {
  if (filtered.length === 0) return null;
  const currentIndex = filtered.findIndex((item) => item.bundleId === currentBundleId);
  if (currentIndex === -1) return filtered[0]!;
  const nextIndex = Math.max(0, Math.min(filtered.length - 1, currentIndex + delta));
  return filtered[nextIndex]!;
}

export function nextPendingDecision<T extends { id: string; pending: boolean }>(
  items: readonly T[],
  currentId: string | null,
): T | null {
  const pending = items.filter((item) => item.pending);
  if (pending.length === 0) return null;
  if (currentId === null) return pending[0]!;
  const index = pending.findIndex((item) => item.id === currentId);
  if (index === -1) return pending[0]!;
  return pending[(index + 1) % pending.length]!;
}

const PRIMARY_PACKET_DIRS: Record<string, true> = { prototypes: true, steering: true, guides: true, specs: true };

export function groupPacketFiles<T extends { relPath: string }>(
  packetRelPath: string,
  files: readonly T[],
): { primary: T[]; process: T[] } {
  const primary: T[] = [];
  const process: T[] = [];
  for (const file of files) {
    const rel = packetRelativeFilePath(packetRelPath, file.relPath);
    const slash = rel.indexOf("/");
    if (slash === -1 || PRIMARY_PACKET_DIRS[rel.slice(0, slash)] === true) primary.push(file);
    else process.push(file);
  }
  return { primary, process };
}

export function packetFileLabels(
  packetRelPath: string,
  files: readonly { relPath: string }[],
): Map<string, string> {
  const entries = files.map((file) => {
    const parts = packetRelativeFilePath(packetRelPath, file.relPath).split("/");
    return { key: file.relPath, parts, base: parts[parts.length - 1] || file.relPath };
  });
  const byBase = new Map<string, typeof entries>();
  for (const entry of entries) {
    const group = byBase.get(entry.base);
    if (group) group.push(entry);
    else byBase.set(entry.base, [entry]);
  }
  const labels = new Map<string, string>();
  for (const group of byBase.values()) {
    if (group.length === 1) {
      labels.set(group[0]!.key, group[0]!.base);
      continue;
    }
    const maxParts = Math.max(...group.map((item) => item.parts.length));
    for (const item of group) {
      for (let take = 2; take <= maxParts; take++) {
        const candidate = item.parts.slice(Math.max(0, item.parts.length - take)).join("/");
        const collisions = group.filter((other) => {
          if (other.key === item.key) return false;
          return other.parts.slice(Math.max(0, other.parts.length - take)).join("/") === candidate;
        });
        if (collisions.length === 0 || take === maxParts) {
          labels.set(item.key, candidate);
          break;
        }
      }
    }
  }
  return labels;
}

export function evidenceVerdictClass(verdict: string | undefined): string {
  if (verdict === "on-track") return "pill-success";
  if (verdict === "goal-or-assumption-break") return "pill-danger";
  return "pill-warning";
}

export type ReviewPinAnchor = {
  xPct: number;
  yPct: number;
  slot: "p1" | "p2";
};

export type ReviewPin = {
  id: string;
  target: string;
  text: string;
  revision?: string;
  anchor?: ReviewPinAnchor;
};

function isValidPinAnchor(value: unknown): value is ReviewPinAnchor {
  if (typeof value !== "object" || value === null) return false;
  const candidate = value as Record<string, unknown>;
  return (
    typeof candidate.xPct === "number" &&
    Number.isFinite(candidate.xPct) &&
    typeof candidate.yPct === "number" &&
    Number.isFinite(candidate.yPct) &&
    (candidate.slot === "p1" || candidate.slot === "p2")
  );
}

export function loadPins(storage: KeyValueStorage): ReviewPin[] {
  try {
    const raw = storage.getItem(PINS_STORAGE_KEY);
    if (!raw) return [];
    const parsed: unknown = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed.filter(
      (pin): pin is ReviewPin =>
        typeof pin === "object" &&
        pin !== null &&
        typeof (pin as ReviewPin).id === "string" &&
        typeof (pin as ReviewPin).target === "string" &&
        typeof (pin as ReviewPin).text === "string" &&
        ((pin as ReviewPin).revision === undefined || typeof (pin as ReviewPin).revision === "string") &&
        ((pin as ReviewPin).anchor === undefined || isValidPinAnchor((pin as ReviewPin).anchor)),
    );
  } catch {
    return [];
  }
}

function storePins(storage: KeyValueStorage, pins: ReviewPin[]): ReviewPin[] {
  storage.setItem(PINS_STORAGE_KEY, JSON.stringify(pins));
  return pins;
}

export function addPin(storage: KeyValueStorage, pin: ReviewPin): ReviewPin[] {
  return storePins(storage, [...loadPins(storage), pin]);
}

export function removePin(storage: KeyValueStorage, id: string): ReviewPin[] {
  return storePins(storage, loadPins(storage).filter((pin) => pin.id !== id));
}

/** Return pins targeting the active packet or any file beneath it; keep all pins when no packet is active. */
export function filterPinsForPacket(
  pins: readonly ReviewPin[],
  packet: { relPath: string } | undefined,
): ReviewPin[] {
  if (!packet) return [...pins];
  const prefix = `${packet.relPath}/`;
  const hashPrefix = `${packet.relPath}#`;
  return pins.filter(
    (pin) =>
      pin.target === packet.relPath ||
      pin.target.startsWith(prefix) ||
      pin.target.startsWith(hashPrefix),
  );
}

export function clearPins(storage: KeyValueStorage): ReviewPin[] {
  return storePins(storage, []);
}

export function currentBundleRevisions(
  decisions: readonly { bundleId: string; targetRevision: string }[] | undefined,
  bundleId: string,
  packetRevision?: string,
): Set<string> {
  const revisions = new Set(
    (decisions ?? []).filter((d) => d.bundleId === bundleId).map((d) => d.targetRevision),
  );
  if (packetRevision) revisions.add(packetRevision);
  return revisions;
}

export function currentBundleRevision(
  decisions: readonly { bundleId: string; targetRevision: string }[],
  bundleId: string,
  packetRevision?: string,
): string | undefined {
  if (packetRevision) return packetRevision;
  const counts = new Map<string, number>();
  for (const d of decisions) {
    if (d.bundleId !== bundleId) continue;
    counts.set(d.targetRevision, (counts.get(d.targetRevision) ?? 0) + 1);
  }
  let best: string | undefined;
  let bestCount = 0;
  for (const [revision, count] of counts) {
    if (count > bestCount) {
      best = revision;
      bestCount = count;
    }
  }
  return best;
}

export function isCurrentRoundPin(pin: ReviewPin, currentRevisions: ReadonlySet<string>): boolean {
  return pin.revision === undefined || currentRevisions.has(pin.revision);
}

export function pruneStaleDecisionDrafts(
  drafts: {
    editing: Set<string>;
    draftNote: Map<string, string>;
    selectedOption: Map<string, string>;
    selectedIntent: Map<string, string>;
  },
  prevDecisions: readonly { id: string; bundleId: string; decisionKey: string; targetRevision: string }[],
  nextDecisions: readonly { id: string; bundleId: string; decisionKey: string; targetRevision: string }[],
): void {
  const nextById = new Map(nextDecisions.map((d) => [d.id, d]));
  for (const prev of prevDecisions) {
    const next =
      nextById.get(prev.id) ??
      nextDecisions.find((d) => d.bundleId === prev.bundleId && d.decisionKey === prev.decisionKey);
    if (next && next.id === prev.id && next.targetRevision === prev.targetRevision) continue;
    drafts.editing.delete(prev.id);
    drafts.draftNote.delete(prev.id);
    drafts.selectedOption.delete(prev.id);
    drafts.selectedIntent.delete(prev.id);
  }
}

export type ViewportPreset = {
  label: string;
  width: number;
};

export const VIEWPORT_PRESETS: ViewportPreset[] = [
  { label: "Desktop 1440", width: 1440 },
  { label: "iPad 768", width: 768 },
  { label: "Mobile 390", width: 390 },
];

export type ProtoWidth = number | "fit";

export const DEFAULT_PROTO_WIDTH: ProtoWidth = "fit";

export const PROTO_VIEWPORT_PRESETS: Array<{ label: string; width: ProtoWidth }> = [
  { label: "Fit (100%)", width: "fit" },
  { label: "1440", width: 1440 },
  { label: "768", width: 768 },
  { label: "390", width: 390 },
];

export function protoFrameWidth(width: ProtoWidth): string {
  return width === "fit" ? "100%" : `${width}px`;
}

export function isOfflineAssetUrl(url: string): boolean {
  const value = url.trim().toLowerCase();
  return (
    !value.startsWith("http://") &&
    !value.startsWith("https://") &&
    !value.startsWith("//")
  );
}

export function reconcileViewRefresh<
  T extends {
    activePacketId: string | null;
    activeFileRel: string | null;
    scrollTop: number;
    activeRevision: string | null;
    pins: ReviewPin[];
  },
>(current: T, refreshedPackets: readonly ClientPacket[]): T {
  const survivingTargets = new Set<string>();
  for (const packet of refreshedPackets) {
    survivingTargets.add(packet.relPath);
    for (const file of packet.files) survivingTargets.add(file.relPath);
  }
  const survivingList = Array.from(survivingTargets);
  const keptPins = current.pins.filter(
    (pin) =>
      survivingTargets.has(pin.target) ||
      survivingList.some((target) => pin.target.startsWith(`${target}#`)),
  );
  const pins = keptPins.length === current.pins.length ? current.pins : keptPins;

  const active = current.activePacketId
    ? refreshedPackets.find((packet) => packet.bundleId === current.activePacketId)
    : undefined;
  if (!active) {
    return Object.assign({}, current, {
      activePacketId: null,
      activeFileRel: null,
      scrollTop: 0,
      activeRevision: null,
      pins,
    });
  }

  const activeFileRel =
    current.activeFileRel && active.files.some((file) => file.relPath === current.activeFileRel)
      ? current.activeFileRel
      : null;
  const activeRevision =
    current.activeRevision && active.files.some((file) => file.revision === current.activeRevision)
      ? current.activeRevision
      : null;
  return Object.assign({}, current, {
    activePacketId: active.bundleId,
    activeFileRel,
    activeRevision,
    pins,
  });
}

export type ViewScope =
  | { mode: "all" }
  | { mode: "target"; bundleId: string; file?: string }
  | { mode: "bundle"; bundleName?: string };

export type ViewCapabilities = {
  collaboration: boolean;
  issues: boolean;
  milestones: boolean;
};

export type NavTab = "review" | "issues" | "milestones";

export type IssueFilters = {
  disposition: string;
  severity: string;
  provider: string;
  milestone: string;
  query: string;
};

export type CollabGateInput = {
  scopeMode: ViewScope["mode"] | string;
  pathname?: string;
  locked?: boolean;
  capabilities: Partial<ViewCapabilities>;
};

export function createDefaultIssueFilters(): IssueFilters {
  return { disposition: "open", severity: "all", provider: "all", milestone: "all", query: "" };
}

/** OD-004: targeted, bundle, deeplink, or locked scopes never expose collaboration tabs. */
export function isCollabScopeLocked(
  input: Pick<CollabGateInput, "scopeMode" | "pathname" | "locked">,
): boolean {
  return (
    input.scopeMode !== "all" ||
    input.locked === true ||
    (typeof input.pathname === "string" && input.pathname.startsWith("/p/"))
  );
}

export function resolveCollabTabAllowed(
  input: CollabGateInput & { tab: string },
): boolean {
  if (input.tab === "review") return true;
  if (input.tab !== "issues" && input.tab !== "milestones") return false;
  if (isCollabScopeLocked(input)) return false;
  if (input.capabilities.collaboration !== true) return false;
  return input.tab === "issues"
    ? input.capabilities.issues === true
    : input.capabilities.milestones === true;
}

export function resolveNavigationTabs(input: CollabGateInput): NavTab[] {
  const tabs: NavTab[] = ["review"];
  if (
    !isCollabScopeLocked(input) &&
    input.capabilities.collaboration === true &&
    input.capabilities.issues === true &&
    input.capabilities.milestones === true
  ) {
    tabs.push("issues", "milestones");
  }
  return tabs;
}

export type PaneVisibility = {
  bundle: boolean;
  proto: boolean;
  markdown: boolean;
  evidence: boolean;
  report: boolean;
  history: boolean;
  refusal: boolean;
  issues: boolean;
  milestones: boolean;
};

/** Exactly one top-level stage pane is visible for any navTab, stageView and bundle-primary pair. */
export function resolvePaneVisibility(input: {
  navTab: string;
  stageView: string;
  bundleInspectorPrimary?: boolean;
}): PaneVisibility {
  const hiddenAll: PaneVisibility = {
    bundle: false,
    proto: false,
    markdown: false,
    evidence: false,
    report: false,
    history: false,
    refusal: false,
    issues: false,
    milestones: false,
  };
  if (input.navTab === "issues") return { ...hiddenAll, issues: true };
  if (input.navTab === "milestones") return { ...hiddenAll, milestones: true };
  if (input.bundleInspectorPrimary) return { ...hiddenAll, bundle: true };
  const key =
    input.stageView === "markdown"
      ? "markdown"
      : input.stageView === "evidence"
        ? "evidence"
        : input.stageView === "report"
          ? "report"
          : input.stageView === "history"
          ? "history"
          : input.stageView === "refusal"
            ? "refusal"
            : "proto";
  return { ...hiddenAll, [key]: true };
}

export function shouldLoadBundleManifest(input: {
  scopeMode: ViewScope["mode"] | string;
  locked?: boolean;
  pathname?: string;
  bundleLoaded?: boolean;
  bundleLoading?: boolean;
}): boolean {
  if (input.scopeMode !== "bundle" || input.locked === true) return false;
  if (typeof input.pathname === "string" && input.pathname.startsWith("/p/")) return false;
  return input.bundleLoaded !== true && input.bundleLoading !== true;
}

export function isBundlePaneVisible(input: {
  scopeMode: string;
  navTab: string;
  lockedScope?: boolean;
  scopeLocked?: boolean;
  pathname?: string;
  bundleFileSelected?: boolean;
}): boolean {
  return (
    input.scopeMode === "bundle" &&
    input.navTab === "review" &&
    input.lockedScope !== true &&
    input.scopeLocked !== true &&
    input.bundleFileSelected !== true &&
    !(input.pathname ?? "").startsWith("/p/")
  );
}

export function shouldLazyLoadCollab(
  tab: string,
  state: {
    issuesLoaded?: boolean;
    milestonesLoaded?: boolean;
    issuesLoading?: boolean;
    milestonesLoading?: boolean;
    allowed?: boolean;
  },
): boolean {
  if ((tab !== "issues" && tab !== "milestones") || state.allowed === false) return false;
  const loaded = tab === "issues" ? state.issuesLoaded : state.milestonesLoaded;
  const loading = tab === "issues" ? state.issuesLoading : state.milestonesLoading;
  return !loaded && !loading;
}

export function planCollabTabSwitch(
  input: CollabGateInput & {
    tab: string;
    issuesLoaded?: boolean;
    milestonesLoaded?: boolean;
    issuesLoading?: boolean;
    milestonesLoading?: boolean;
  },
): { tab: NavTab; fetchIssues: boolean; fetchMilestones: boolean } {
  const requested: NavTab =
    input.tab === "issues" || input.tab === "milestones" ? input.tab : "review";
  const allowed =
    requested === "review" ||
    (resolveCollabTabAllowed({ ...input, tab: requested }) &&
      resolveNavigationTabs(input).includes(requested));
  const nextTab: NavTab = allowed ? requested : "review";
  return {
    tab: nextTab,
    fetchIssues: nextTab === "issues" && shouldLazyLoadCollab("issues", { ...input, allowed }),
    fetchMilestones:
      nextTab === "milestones" && shouldLazyLoadCollab("milestones", { ...input, allowed }),
  };
}

export type DeeplinkRoute = {
  root: ViewRoot;
  relPath: string;
};

export type ParsedDeeplinkLocation = {
  route: DeeplinkRoute | null;
  file: string | null;
  decision: string | null;
  scopeLocked: boolean;
};

const VALID_VIEW_ROOTS: Record<string, true> = {
  notes: true,
  iterations: true,
  evidence: true,
};

function isSafeRelSegment(segment: string): boolean {
  return (
    segment.length > 0 &&
    segment !== "." &&
    segment !== ".." &&
    !segment.includes("/") &&
    !segment.includes("\\") &&
    !segment.includes("\0")
  );
}

/** Parse `/p/<root>/<encoded-relPath>` and its query parameters without trusting path traversal or tokens. */
export function parseDeeplinkLocation(pathname: string, search: string): ParsedDeeplinkLocation {
  const params = new URLSearchParams(search.startsWith("?") ? search.slice(1) : search);
  const rawFile = params.get("file");
  const rawDecision = params.get("decision");
  const file = rawFile !== null && rawFile.length > 0 ? rawFile : null;
  const decision = rawDecision !== null && rawDecision.length > 0 ? rawDecision : null;
  const scopeLocked = params.get("scope") === "locked";

  let route: DeeplinkRoute | null = null;
  if (pathname.startsWith("/p/")) {
    const rest = pathname.slice(3).split("/");
    const rootRaw = rest[0] ?? "";
    const encodedSegments = rest.slice(1);
    if (VALID_VIEW_ROOTS[rootRaw] === true && encodedSegments.length > 0) {
      const decoded: string[] = [];
      let valid = true;
      for (const part of encodedSegments) {
        if (!part) {
          valid = false;
          break;
        }
        let seg: string;
        try {
          seg = decodeURIComponent(part);
        } catch {
          valid = false;
          break;
        }
        if (!isSafeRelSegment(seg)) {
          valid = false;
          break;
        }
        decoded.push(seg);
      }
      if (valid && decoded.length > 0) {
        route = { root: rootRaw as ViewRoot, relPath: decoded.join("/") };
      }
    }
  }

  return { route, file, decision, scopeLocked };
}

/** Applies URL scope lock at boot, before any bundle manifest load can run. */
export function applyBootScopeLock(
  state: { scopeLocked: boolean },
  pathname: string,
  search: string,
): void {
  state.scopeLocked = parseDeeplinkLocation(pathname, search).scopeLocked;
}

export type DeeplinkPacketResolution<P> = {
  packet: P;
  file: string | null;
};

/** Match `/p/...` route to an exact packet or its longest packet relPath prefix, deriving the trailing file. */
export function resolveDeeplinkPacket<P extends { root: ViewRoot; relPath: string }>(
  packets: readonly P[],
  route: DeeplinkRoute,
  queryFile: string | null = null,
): DeeplinkPacketResolution<P> | null {
  const exact = packets.find((p) => p.root === route.root && p.relPath === route.relPath);
  if (exact) return { packet: exact, file: queryFile };
  let best: P | undefined;
  for (const p of packets) {
    if (p.root !== route.root || !route.relPath.startsWith(`${p.relPath}/`)) continue;
    if (!best || p.relPath.length > best.relPath.length) best = p;
  }
  if (!best) return null;
  return {
    packet: best,
    file: queryFile ?? route.relPath.slice(best.relPath.length + 1),
  };
}

type NavTabClickElement = {
  dataset: { navTab?: string };
};

/** Resolve a click to a NavTab only when a `button[data-nav-tab]` ancestor matches. */
export function resolveNavTabClickTarget(
  target: { closest: (selector: string) => NavTabClickElement | null } | null | undefined,
): NavTab | null {
  const tab = target?.closest('button[data-nav-tab]')?.dataset.navTab;
  return tab === "review" || tab === "issues" || tab === "milestones" ? tab : null;
}

/** Build a canonical token-free `/p/<root>/<encoded-relPath>` deeplink, optionally pinned to a file. */
export function buildCanonicalPacketPath(
  packet: { root: ViewRoot; relPath: string },
  fileRelPath?: string | null,
  options?: { scopeLocked?: boolean },
): string {
  const base = buildViewDeeplinkPath(packet.root, packet.relPath);
  const params = new URLSearchParams();
  if (typeof fileRelPath === "string" && fileRelPath.trim() !== "") {
    const value =
      fileRelPath === packet.relPath
        ? fileRelPath
        : packetRelativeFilePath(packet.relPath, fileRelPath);
    params.set("file", value);
  }
  if (options?.scopeLocked) params.set("scope", "locked");
  const query = params.toString();
  return query.length > 0 ? `${base}?${query}` : base;
}

export function isFocusedTargetMode(
  scope: ViewScope,
  route: DeeplinkRoute | null,
): boolean {
  return scope.mode === "target" || route !== null;
}

export function shouldShowBackToAll(
  scope: ViewScope,
  route: DeeplinkRoute | null,
  scopeLocked: boolean,
): boolean {
  return scope.mode === "all" && route !== null && !scopeLocked;
}

export function matchPacketFile<T extends { relPath: string }>(
  packet: { relPath: string; files: readonly T[] },
  candidate: string | null | undefined,
): T | undefined {
  if (!candidate) return undefined;
  const normalized = candidate.replace(/\\/g, "/").replace(/^\.\//, "").replace(/^\/+/, "");
  if (!normalized) return undefined;
  const exact = packet.files.find((item) => item.relPath === normalized);
  if (exact) return exact;
  const prefixed = `${packet.relPath}/${normalized}`;
  return packet.files.find(
    (item) => item.relPath === prefixed || packetRelativeFilePath(packet.relPath, item.relPath) === normalized,
  );
}

/** Strip any stray `token` query parameter from a relative URL string without disturbing other params or hash. */
export function stripTokenFromSearch(pathname: string, search: string, hash = ""): string | null {
  if (!search) return null;
  const params = new URLSearchParams(search.startsWith("?") ? search.slice(1) : search);
  if (!params.has("token")) return null;
  params.delete("token");
  const query = params.toString();
  return `${pathname}${query.length > 0 ? `?${query}` : ""}${hash}`;
}

export type BootPacketsOutcome =
  | { kind: "api"; packets: ClientPacket[]; readOnly: boolean; scope: ViewScope; capabilities: ViewCapabilities }
  | { kind: "error"; refusal: ViewRefusal };

function parseViewScope(raw: unknown): ViewScope {
  if (raw !== null && typeof raw === "object" && !Array.isArray(raw)) {
    const obj = raw as Record<string, unknown>;
    if (obj.mode === "target" && typeof obj.bundleId === "string" && obj.bundleId.trim() !== "") {
      return typeof obj.file === "string" && obj.file.trim() !== ""
        ? { mode: "target", bundleId: obj.bundleId, file: obj.file }
        : { mode: "target", bundleId: obj.bundleId };
    }
    if (obj.mode === "bundle") {
      return typeof obj.bundleName === "string" && obj.bundleName.trim() !== ""
        ? { mode: "bundle", bundleName: obj.bundleName }
        : { mode: "bundle" };
    }
  }
  return { mode: "all" };
}

function parseViewCapabilities(raw: unknown): ViewCapabilities {
  const obj =
    raw !== null && typeof raw === "object" && !Array.isArray(raw)
      ? (raw as Record<string, unknown>)
      : {};
  const collaboration = obj.collaboration === true;
  return {
    collaboration,
    issues: typeof obj.issues === "boolean" ? obj.issues : collaboration,
    milestones: typeof obj.milestones === "boolean" ? obj.milestones : collaboration,
  };
}

function refusalFromResponse(status: number, body: unknown, path: string): ViewRefusal {
  const envelope = body !== null && typeof body === "object" ? (body as Record<string, unknown>) : undefined;
  const candidate = envelope?.refusal ?? envelope?.error ?? body;
  const details = candidate !== null && typeof candidate === "object" ? (candidate as Record<string, unknown>) : undefined;
  if (details && typeof details.code === "string" && typeof details.reason === "string") {
    return {
      status: typeof details.status === "number" ? details.status : status,
      code: details.code as ViewRefusal["code"],
      path: typeof details.path === "string" ? details.path : path,
      reason: details.reason,
      recovery: typeof details.recovery === "string" && details.recovery.trim() !== ""
        ? details.recovery
        : "reload the workbench page",
    };
  }
  return {
    status,
    code: "view.boot-failed" as ViewRefusal["code"],
    path,
    reason: typeof candidate === "string" && candidate.trim() !== "" ? candidate : `HTTP ${status}`,
    recovery: "reload the workbench page",
  };
}

export function parsePacketsResponse(status: number, ok: boolean, body: unknown): BootPacketsOutcome {
  if (!ok) return { kind: "error", refusal: refusalFromResponse(status, body, "/api/packets") };
  const envelope = body !== null && typeof body === "object" && !Array.isArray(body)
    ? (body as Record<string, unknown>)
    : undefined;
  const packets = Array.isArray(body) ? body : envelope?.packets;
  if (!Array.isArray(packets)) {
    return {
      kind: "error",
      refusal: {
        status,
        code: "view.invalid-response" as ViewRefusal["code"],
        path: "/api/packets",
        reason: "packet response did not contain a packets array",
        recovery: "reload the workbench page",
      },
    };
  }
  return {
    kind: "api",
    packets: packets as ClientPacket[],
    readOnly: typeof envelope?.readOnly === "boolean" ? envelope.readOnly : false,
    scope: parseViewScope(envelope?.scope),
    capabilities: parseViewCapabilities(envelope?.capabilities),
  };
}

export function bootFailureRefusal(error: unknown): ViewRefusal {
  return {
    status: 0,
    code: "view.boot-failed" as ViewRefusal["code"],
    path: "/api/packets",
    reason: error instanceof Error ? error.message : String(error),
    recovery: "reload the workbench page",
  };
}

function relBasename(relPath: string): string {
  const normalized = relPath.replace(/\\/g, "/");
  const idx = normalized.lastIndexOf("/");
  return idx === -1 ? normalized : normalized.slice(idx + 1);
}

/** Return a short `pN` badge when a prototype carries a numeric revision, else its basename. */
export function shortProtoBadge(file: { relPath: string; revision?: string }): string {
  const rank = rankPrototypeFile(file);
  if (Number.isFinite(rank) && rank !== Number.MAX_SAFE_INTEGER) return `p${rank}`;
  return relBasename(file.relPath);
}

/** Group visible packet files into semantic sections: contract/docs, prototypes, and evidence/process. */
export function groupPacketFilesSemantic<T extends { relPath: string; kind: ViewFileKind }>(
  packetRelPath: string,
  files: readonly T[],
): { contract: T[]; prototype: T[]; evidence: T[] } {
  const visible = filterVisiblePacketFiles(files);
  const contract: T[] = [];
  const prototype: T[] = [];
  const evidence: T[] = [];
  for (const file of visible) {
    if (isBundlePrototypeFile(packetRelPath, file)) {
      prototype.push(file);
      continue;
    }
    if (file.kind === "image") {
      evidence.push(file);
      continue;
    }
    const grouped = groupPacketFiles(packetRelPath, [file]);
    if (grouped.primary.length > 0) contract.push(file);
    else evidence.push(file);
  }
  return {
    contract,
    prototype: sortPrototypesByRank(prototype),
    evidence,
  };
}

/** Pick the artifact-first landing file: latest `pN` prototype -> goal-contract.md -> first markdown -> first visible file. */
export function pickArtifactFirstFile<
  T extends { relPath: string; kind: ViewFileKind; revision?: string },
>(packet: { relPath: string; files: readonly T[]; standalone?: true }): T | undefined {
  return pickPrimaryViewFile(packet);
}

function computePacketDecisionStatsIndexed(
  packet: {
    bundleId: string;
    pendingCount?: number;
    approvedCount?: number;
    changesRequestedCount?: number;
  },
  bundleDecisions: readonly (ViewPendingDecision & { id: string })[],
  receiptIndex: ReadonlyMap<string, readonly QuickNotesReceiptInput[]>,
  hasClientReceipts: boolean,
  apiMode: boolean,
  serverPending: ReadonlySet<string>,
): PacketDecisionStats {
  let pending = 0;
  let changesRequested = 0;
  let approved = 0;

  if (bundleDecisions.length > 0) {
    for (let i = 0; i < bundleDecisions.length; i++) {
      const d = bundleDecisions[i]!;
      const receipt = selectActiveReceiptFromIndex(receiptIndex, d.id, d.targetRevision);
      const decided = isDecisionDecided(d.id, receipt, d, { apiMode, serverPending });
      if (!decided) {
        pending += 1;
        continue;
      }
      const tone = receipt ? classifyDecisionActionTone(receipt.action) : "pending";
      if (tone === "changes_requested") changesRequested += 1;
      else if (tone === "approved") approved += 1;
      else pending += 1;
    }
  } else {
    pending = packet.pendingCount ?? 0;
    approved = packet.approvedCount ?? 0;
    changesRequested = packet.changesRequestedCount ?? 0;
  }

  if (!hasClientReceipts) {
    const hasV1Counts =
      packet.approvedCount !== undefined || packet.changesRequestedCount !== undefined;
    if (hasV1Counts) {
      pending = packet.pendingCount ?? pending;
    }
    if (packet.approvedCount !== undefined) approved = packet.approvedCount;
    if (packet.changesRequestedCount !== undefined) changesRequested = packet.changesRequestedCount;
  }

  const total = pending + changesRequested + approved;
  const state: PacketDecisionStats["state"] =
    pending > 0
      ? "pending"
      : changesRequested > 0
        ? "changes_requested"
        : approved > 0
          ? "approved"
          : "none";
  return { total, pending, changesRequested, approved, state };
}

/** Compute honest 3-state decision counts for a packet without collapsing changes-requested into green. */
export function computePacketDecisionStats(
  packet: {
    bundleId: string;
    pendingCount?: number;
    approvedCount?: number;
    changesRequestedCount?: number;
  },
  decisions: readonly (ViewPendingDecision & { id: string })[],
  receipts: readonly QuickNotesReceiptInput[],
  apiMode: boolean,
  serverPending: ReadonlySet<string>,
): PacketDecisionStats {
  const bundleDecisions = decisions.filter((d) => d.bundleId === packet.bundleId);
  const receiptIndex = new Map<string, QuickNotesReceiptInput[]>();
  let hasClientReceipts = false;
  for (let i = 0; i < receipts.length; i++) {
    const r = receipts[i]!;
    if (r.bundleId !== packet.bundleId || r.status !== "active") continue;
    hasClientReceipts = true;
    let bucket = receiptIndex.get(r.decisionId);
    if (!bucket) {
      bucket = [];
      receiptIndex.set(r.decisionId, bucket);
    }
    bucket.push(r);
  }
  return computePacketDecisionStatsIndexed(
    packet,
    bundleDecisions,
    receiptIndex,
    hasClientReceipts,
    apiMode,
    serverPending,
  );
}

export type SpotlightState = {
  pending: number;
  changesRequested: number;
  approved: number;
  tone: "tone-warning" | "tone-success" | "tone-neutral";
  active: boolean;
  labelKey: "decisionsWaiting" | "changesRequestedCount" | "allDecided" | "stateNone";
  singularKey?: "decisionsWaitingSingular" | "changesRequestedCountSingular";
  count: number;
  titleKey: "nextPending" | "needsRevisionBadge" | "allApprovedHint" | "stateNone";
  shortText: string;
};

type SpotlightMemo = {
  decisions: readonly (ViewPendingDecision & { id: string })[];
  decisionsLen: number;
  receipts: readonly QuickNotesReceiptInput[];
  receiptsLen: number;
  apiMode: boolean;
  serverPending: ReadonlySet<string>;
  serverPendingKeys: string[];
  result: SpotlightState;
};

let spotlightMemo: SpotlightMemo | null = null;

function setEqualsKeys(set: ReadonlySet<string>, keys: readonly string[]): boolean {
  if (set.size !== keys.length) return false;
  for (let i = 0; i < keys.length; i++) {
    if (!set.has(keys[i]!)) return false;
  }
  return true;
}

/** Compute honest 3-state spotlight button state across scoped decisions and receipts. */
export function computeSpotlightState(
  decisions: readonly (ViewPendingDecision & { id: string })[],
  receipts: readonly QuickNotesReceiptInput[],
  apiMode: boolean,
  serverPending: ReadonlySet<string>,
): SpotlightState {
  if (
    spotlightMemo &&
    spotlightMemo.decisions === decisions &&
    spotlightMemo.decisionsLen === decisions.length &&
    spotlightMemo.receipts === receipts &&
    spotlightMemo.receiptsLen === receipts.length &&
    spotlightMemo.apiMode === apiMode &&
    spotlightMemo.serverPending === serverPending &&
    setEqualsKeys(serverPending, spotlightMemo.serverPendingKeys)
  ) {
    return spotlightMemo.result;
  }

  const receiptIndex = indexReceiptsByDecision(receipts);
  let pending = 0;
  let changesRequested = 0;
  let approved = 0;

  for (let i = 0; i < decisions.length; i++) {
    const d = decisions[i]!;
    const receipt = selectActiveReceiptFromIndex(receiptIndex, d.id, d.targetRevision);
    const decided = isDecisionDecided(d.id, receipt, d, { apiMode, serverPending });
    if (!decided) {
      pending += 1;
      continue;
    }
    const tone = receipt ? classifyDecisionActionTone(receipt.action) : "pending";
    if (tone === "changes_requested") changesRequested += 1;
    else if (tone === "approved") approved += 1;
    else pending += 1;
  }

  let result: SpotlightState;
  if (pending > 0) {
    result = {
      pending,
      changesRequested,
      approved,
      tone: "tone-warning",
      active: true,
      labelKey: "decisionsWaiting",
      singularKey: "decisionsWaitingSingular",
      count: pending,
      titleKey: "nextPending",
      shortText: String(pending),
    };
  } else if (changesRequested > 0) {
    result = {
      pending,
      changesRequested,
      approved,
      tone: "tone-warning",
      active: true,
      labelKey: "changesRequestedCount",
      singularKey: "changesRequestedCountSingular",
      count: changesRequested,
      titleKey: "needsRevisionBadge",
      shortText: String(changesRequested),
    };
  } else if (approved > 0) {
    result = {
      pending,
      changesRequested,
      approved,
      tone: "tone-success",
      active: false,
      labelKey: "allDecided",
      count: approved,
      titleKey: "allApprovedHint",
      shortText: "",
    };
  } else {
    result = {
      pending,
      changesRequested,
      approved,
      tone: "tone-neutral",
      active: false,
      labelKey: "stateNone",
      count: 0,
      titleKey: "stateNone",
      shortText: "",
    };
  }

  spotlightMemo = {
    decisions,
    decisionsLen: decisions.length,
    receipts,
    receiptsLen: receipts.length,
    apiMode,
    serverPending,
    serverPendingKeys: Array.from(serverPending),
    result,
  };
  return result;
}

/**
 * Reset excluding sidebar filters FIRST (restoring page size on reset),
 * THEN expand the visible window to include `targetBundleId`.
 */
export function resolveExpandSidebarForBundle<P extends FilterablePacket>(
  packets: readonly P[],
  filter: PacketFilter,
  visibleCount: number,
  targetBundleId: string | null | undefined,
): { filter: PacketFilter; visibleCount: number; didResetFilter: boolean } {
  const nextFilter = packetFilterForTarget(packets, filter, targetBundleId);
  const didResetFilter =
    nextFilter.root !== filter.root ||
    nextFilter.pendingOnly !== filter.pendingOnly ||
    nextFilter.search !== filter.search;
  const baseCount = didResetFilter ? SIDEBAR_PAGE_SIZE : visibleCount;
  const nextVisible = visibleCountIncludingTarget(
    filterPackets(packets, nextFilter),
    baseCount,
    targetBundleId,
  );
  return { filter: nextFilter, visibleCount: nextVisible, didResetFilter };
}

/** Resolve initial theme from saved preference, falling back to OS prefers-color-scheme. */
export function resolveInitialTheme(
  savedPref: string | null | undefined,
  prefersDark: boolean,
): "light" | "dark" {
  if (savedPref === "light" || savedPref === "dark") return savedPref;
  return prefersDark ? "dark" : "light";
}

export type EmbedBootInput = {
  search: string;
  dataset: { msEmbed?: string; msLang?: string };
  savedTheme?: string | null;
  savedLocale?: string | null;
  prefersDark: boolean;
  autoLocale: string;
};

export type EmbedBootResolution = {
  fullPage: boolean;
  embedMode: "sidebar" | "panel" | null;
  theme: "light" | "dark";
  locale: Locale;
  persistTheme: boolean;
  persistLocale: boolean;
};

export const THEME_STORAGE_KEY = "mstar-view-theme";

/** Persist theme to host storage unless running inside an embed host. */
export function applyThemePreference(input: {
  embedMode: "sidebar" | "panel" | null;
  storage: KeyValueStorage;
  theme: "light" | "dark";
}): void {
  if (input.embedMode !== null) return;
  input.storage.setItem(THEME_STORAGE_KEY, input.theme);
}

/** Persist locale to host storage unless running inside an embed host. */
export function applyLocalePreference(input: {
  embedMode: "sidebar" | "panel" | null;
  storage: KeyValueStorage;
  locale: Locale;
}): void {
  if (input.embedMode !== null) return;
  saveLocale(input.storage, input.locale);
}

/** Resolve embed/full boot flags and host-inherited theme/locale without mutating storage. */
export function resolveEmbedBoot(input: EmbedBootInput): EmbedBootResolution {
  const params = new URLSearchParams(input.search);
  const fullPage = params.get("full") === "1";
  const embedMode: "sidebar" | "panel" | null =
    !fullPage && (input.dataset.msEmbed === "sidebar" || input.dataset.msEmbed === "panel")
      ? input.dataset.msEmbed
      : null;
  const queryTheme = params.get("theme");
  const queryLang = params.get("lang");
  const savedLocale =
    input.savedLocale === "zh" || input.savedLocale === "en" ? input.savedLocale : null;
  if (embedMode !== null) {
    return {
      fullPage,
      embedMode,
      theme:
        queryTheme === "light" || queryTheme === "dark"
          ? queryTheme
          : resolveInitialTheme(input.savedTheme, input.prefersDark),
      locale:
        queryLang === "zh" || queryLang === "en"
          ? queryLang
          : input.dataset.msLang === "zh" || input.dataset.msLang === "en"
            ? input.dataset.msLang
            : detectLocale(input.autoLocale),
      persistTheme: false,
      persistLocale: false,
    };
  }
  if (fullPage) {
    return {
      fullPage,
      embedMode: null,
      theme:
        queryTheme === "light" || queryTheme === "dark"
          ? queryTheme
          : resolveInitialTheme(input.savedTheme, input.prefersDark),
      locale:
        queryLang === "zh" || queryLang === "en"
          ? queryLang
          : input.dataset.msLang === "zh" || input.dataset.msLang === "en"
            ? input.dataset.msLang
            : savedLocale ?? detectLocale(input.autoLocale),
      persistTheme: true,
      persistLocale: true,
    };
  }
  return {
    fullPage,
    embedMode: null,
    theme: resolveInitialTheme(input.savedTheme, input.prefersDark),
    locale:
      input.dataset.msLang === "zh" || input.dataset.msLang === "en"
        ? input.dataset.msLang
        : savedLocale ?? detectLocale(input.autoLocale),
    persistTheme: true,
    persistLocale: true,
  };
}

/** Compute true CSS transform scale and HUD percentage readout for the prototype viewport. */
export function computeProtoScale(
  preset: ProtoWidth,
  containerWidth: number,
  oneToOne: boolean,
): { naturalWidth: number | null; scale: number; scaledWidth: number | null; pctLabel: string } {
  if (preset === "fit") {
    return {
      naturalWidth: null,
      scale: 1,
      scaledWidth: null,
      pctLabel: "Fit · 100%",
    };
  }
  if (oneToOne) {
    return {
      naturalWidth: preset,
      scale: 1,
      scaledWidth: preset,
      pctLabel: `1:1 · 100%`,
    };
  }
  const available = Math.max(0, containerWidth);
  const scale = available > 0 && available < preset ? Math.max(0.1, available / preset) : 1;
  const pct = Math.round(scale * 100);
  return {
    naturalWidth: preset,
    scale,
    scaledWidth: Math.round(preset * scale),
    pctLabel: `${preset} · ${pct}%`,
  };
}

export type FormatOrcheSummaryInput = {
  packet: {
    bundleId: string;
    title: string;
    root: ViewRoot;
    relPath: string;
    targetRevision?: string;
    evidence?: ViewEvidenceSummary;
  };
  link?: string;
  decisions: readonly (ViewPendingDecision & { id: string })[];
  receipts: readonly QuickNotesReceiptInput[];
  pins: readonly ReviewPin[];
  pinAnchors?: ReadonlyMap<string, PinAnchor>;
  apiMode: boolean;
  serverPending: ReadonlySet<string>;
  resolveMemoCommands?: readonly string[];
};

/** Format a concise Markdown summary structured for orche handoff reports, reusing buildQuickNotes. */
export function formatOrcheSummary(input: FormatOrcheSummaryInput): string {
  const model = buildQuickNotes({
    bundleId: input.packet.bundleId,
    evidence: input.packet.evidence,
    decisions: input.decisions,
    receipts: input.receipts,
    apiMode: input.apiMode,
    serverPending: input.serverPending,
  });

  const lines: string[] = [
    `# Review Summary: ${input.packet.title}`,
    `- Bundle: \`${input.packet.bundleId}\` (${input.packet.root}/${input.packet.relPath})`,
  ];
  if (input.link) lines.push(`- Link: ${input.link}`);

  lines.push("", "## Decisions");
  if (model.pending.length === 0 && model.recorded.length === 0) {
    lines.push("- None");
  } else {
    for (const item of model.pending) {
      const stale = item.stale ? ` (stale: ${item.stale.from} -> ${item.stale.to})` : "";
      lines.push(`- [pending] ${item.title} (${item.targetRevision})${stale}`);
    }
    for (const item of model.recorded) {
      const tone = classifyDecisionActionTone(item.action);
      const opt = item.selectedOption ? ` [${item.selectedOption}]` : "";
      const note = item.note ? ` — ${item.note}` : "";
      lines.push(`- [${tone}:${item.action}] ${item.title}${opt} (${item.receiptId} · ${item.receiptTargetRevision})${note}`);
    }
  }

  lines.push("", "## Blockers");
  if (model.blockers.length === 0) {
    lines.push("- None");
  } else {
    for (const blocker of model.blockers) {
      if (blocker.kind === "steering") {
        const stale = blocker.stale ? ` (${blocker.stale.from} -> ${blocker.stale.to})` : "";
        lines.push(`- [steering] ${blocker.title} (${blocker.targetRevision})${stale}`);
      } else {
        const base = blocker.baseStatus ? ` · base=${blocker.baseStatus}` : "";
        lines.push(`- [evidence] verdict=${blocker.verdict}${base}`);
      }
    }
  }

  const currentRevisions = currentBundleRevisions(
    input.decisions,
    input.packet.bundleId,
    input.packet.targetRevision,
  );
  const currentPins = input.pins.filter((pin) => isCurrentRoundPin(pin, currentRevisions));
  lines.push("", "## Pins");
  if (currentPins.length === 0) {
    lines.push("- None");
  } else {
    for (const pin of currentPins) {
      const anchor = input.pinAnchors?.get(pin.id);
      const coord = anchor ? ` (${anchor.slot} @ ${Math.round(anchor.xPct)}%, ${Math.round(anchor.yPct)}%)` : "";
      lines.push(`- \`${pin.target}\`${coord}: ${pin.text}`);
    }
  }

  lines.push("", "## Next actions");
  if (model.nextActions.length === 0 && (!input.resolveMemoCommands || input.resolveMemoCommands.length === 0)) {
    lines.push("- None");
  } else {
    for (const action of model.nextActions) {
      lines.push(`- Review ${action.title} (${action.targetRevision})`);
    }
    for (const cmd of input.resolveMemoCommands ?? []) {
      lines.push(`- \`${cmd}\``);
    }
  }

  lines.push("", "## Evidence pointers");
  const ev = input.packet.evidence;
  if (!ev) {
    lines.push("- None");
  } else {
    if (ev.verdict) lines.push(`- Verdict: \`${ev.verdict}\``);
    if (ev.baseSha) lines.push(`- Base SHA: \`${ev.baseSha}\``);
    if (ev.baseStatus) lines.push(`- Base status: \`${ev.baseStatus}\``);
    if (ev.checkpoints.length > 0) lines.push(`- Checkpoints: ${ev.checkpoints.join(", ")}`);
    if (ev.planPath) lines.push(`- Plan pointer: \`${ev.planPath}\``);
  }

  return lines.join("\n");
}

export type PendingInboxItem<P extends FilterablePacket> = {
  packet: P;
  stats: PacketDecisionStats;
};

const INBOX_STATE_RANK: Record<PacketDecisionStats["state"], number> = {
  pending: 0,
  changes_requested: 1,
  approved: 2,
  none: 3,
};

type InboxMemo = {
  packets: readonly unknown[];
  packetsLen: number;
  decisions: readonly unknown[];
  decisionsLen: number;
  receipts: readonly unknown[];
  receiptsLen: number;
  apiMode: boolean;
  serverPending: ReadonlySet<string>;
  serverPendingKeys: string[];
  result: PendingInboxItem<FilterablePacket & { approvedCount?: number; changesRequestedCount?: number }>[];
};

let inboxMemo: InboxMemo | null = null;

/** Build cross-bundle inbox items ordered: pending -> changes_requested -> approved -> none. */
export function buildPendingInboxItems<
  P extends FilterablePacket & { approvedCount?: number; changesRequestedCount?: number },
>(
  packets: readonly P[],
  decisions: readonly (ViewPendingDecision & { id: string })[],
  receipts: readonly QuickNotesReceiptInput[],
  apiMode: boolean,
  serverPending: ReadonlySet<string>,
): PendingInboxItem<P>[] {
  if (
    inboxMemo &&
    inboxMemo.packets === packets &&
    inboxMemo.packetsLen === packets.length &&
    inboxMemo.decisions === decisions &&
    inboxMemo.decisionsLen === decisions.length &&
    inboxMemo.receipts === receipts &&
    inboxMemo.receiptsLen === receipts.length &&
    inboxMemo.apiMode === apiMode &&
    inboxMemo.serverPending === serverPending &&
    setEqualsKeys(serverPending, inboxMemo.serverPendingKeys)
  ) {
    return inboxMemo.result.slice() as PendingInboxItem<P>[];
  }

  const decisionsByBundle = new Map<string, (ViewPendingDecision & { id: string })[]>();
  for (let i = 0; i < decisions.length; i++) {
    const decision = decisions[i]!;
    let bucket = decisionsByBundle.get(decision.bundleId);
    if (!bucket) {
      bucket = [];
      decisionsByBundle.set(decision.bundleId, bucket);
    }
    bucket.push(decision);
  }

  const receiptsByBundle = new Map<string, Map<string, QuickNotesReceiptInput[]>>();
  for (let i = 0; i < receipts.length; i++) {
    const receipt = receipts[i]!;
    if (receipt.status !== "active") continue;
    let bundleIndex = receiptsByBundle.get(receipt.bundleId);
    if (!bundleIndex) {
      bundleIndex = new Map();
      receiptsByBundle.set(receipt.bundleId, bundleIndex);
    }
    let bucket = bundleIndex.get(receipt.decisionId);
    if (!bucket) {
      bucket = [];
      bundleIndex.set(receipt.decisionId, bucket);
    }
    bucket.push(receipt);
  }

  const emptyDecisions: (ViewPendingDecision & { id: string })[] = [];
  const emptyReceiptIndex: ReadonlyMap<string, readonly QuickNotesReceiptInput[]> = new Map();

  const items = packets.map((packet, index) => {
    const bundleIndex = receiptsByBundle.get(packet.bundleId);
    return {
      packet,
      stats: computePacketDecisionStatsIndexed(
        packet,
        decisionsByBundle.get(packet.bundleId) ?? emptyDecisions,
        bundleIndex ?? emptyReceiptIndex,
        bundleIndex !== undefined,
        apiMode,
        serverPending,
      ),
      index,
    };
  });
  items.sort((a, b) => {
    const rankDiff = INBOX_STATE_RANK[a.stats.state] - INBOX_STATE_RANK[b.stats.state];
    if (rankDiff !== 0) return rankDiff;
    if (a.stats.state === "pending") {
      const pendDiff = b.stats.pending - a.stats.pending;
      if (pendDiff !== 0) return pendDiff;
    }
    if (a.stats.state === "changes_requested") {
      const crDiff = b.stats.changesRequested - a.stats.changesRequested;
      if (crDiff !== 0) return crDiff;
    }
    return a.index - b.index;
  });
  const result = items.map(({ packet, stats }) => ({ packet, stats }));
  inboxMemo = {
    packets,
    packetsLen: packets.length,
    decisions,
    decisionsLen: decisions.length,
    receipts,
    receiptsLen: receipts.length,
    apiMode,
    serverPending,
    serverPendingKeys: Array.from(serverPending),
    result,
  };
  return result.slice();
}
