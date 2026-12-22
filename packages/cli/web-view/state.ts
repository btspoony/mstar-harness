import type { ViewPacket, ViewRoot } from "../../engine/src/domains/view/types";
import type { KeyValueStorage } from "./locale";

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
>(current: T, refreshedPackets: readonly ViewPacket[]): T {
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
