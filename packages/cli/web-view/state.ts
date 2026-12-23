import type { ViewRefusal, ViewRoot } from "../../engine/src/domains/view/types";
import type { ClientPacket } from "../../commands/src/view/decisions";
import type { KeyValueStorage } from "./locale";

export type { ClientPacket, ClientViewFile } from "../../commands/src/view/decisions";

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

function packetRelativeFilePath(packetRelPath: string, fileRelPath: string): string {
  if (fileRelPath === packetRelPath) return fileRelPath.split("/").pop() ?? fileRelPath;
  const prefix = `${packetRelPath}/`;
  return fileRelPath.startsWith(prefix) ? fileRelPath.slice(prefix.length) : fileRelPath;
}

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
  if (verdict === "on-track" || verdict === "passed") return "pill-success";
  if (verdict === "goal-or-assumption-break") return "pill-danger";
  return "pill-warning";
}

export type ReviewPin = {
  id: string;
  target: string;
  text: string;
};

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
        typeof (pin as ReviewPin).text === "string",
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

export function clearPins(storage: KeyValueStorage): ReviewPin[] {
  return storePins(storage, []);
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
  const keptPins = current.pins.filter((pin) => survivingTargets.has(pin.target));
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
  | { mode: "target"; bundleId: string; file?: string };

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

/** Build a canonical token-free `/p/<root>/<encoded-relPath>` deeplink, optionally pinned to a file. */
export function buildCanonicalPacketPath(
  packet: { root: ViewRoot; relPath: string },
  fileRelPath?: string | null,
  options?: { scopeLocked?: boolean },
): string {
  const encodedRel = packet.relPath.split("/").map(encodeURIComponent).join("/");
  const base = `/p/${packet.root}/${encodedRel}`;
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
  | { kind: "api"; packets: ClientPacket[]; readOnly: boolean; scope: ViewScope }
  | { kind: "error"; refusal: ViewRefusal };

function parseViewScope(raw: unknown): ViewScope {
  if (raw !== null && typeof raw === "object" && !Array.isArray(raw)) {
    const obj = raw as Record<string, unknown>;
    if (obj.mode === "target" && typeof obj.bundleId === "string" && obj.bundleId.trim() !== "") {
      return typeof obj.file === "string" && obj.file.trim() !== ""
        ? { mode: "target", bundleId: obj.bundleId, file: obj.file }
        : { mode: "target", bundleId: obj.bundleId };
    }
  }
  return { mode: "all" };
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
