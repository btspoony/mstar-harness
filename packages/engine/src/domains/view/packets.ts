import { existsSync, readdirSync, readFileSync, realpathSync, statSync } from "node:fs";
import { join, relative } from "node:path";
import { isContainedPath, isSensitivePath } from "./paths.js";
import type { ViewEvidenceSummary, ViewFile, ViewFileKind, ViewPacket, ViewRoot, ViewRoots } from "./types.js";

const IMAGE_EXT = /\.(?:png|jpe?g|gif|webp|svg|avif)$/i;
const MARKDOWN_EXT = /\.(?:md|markdown)$/i;
const DATE_DIR = /^\d{4}-\d{2}-\d{2}$/;
const ENTRY_PRIORITY = [
  "goal-contract.md",
  "00-overview.md",
  "delivery-compass.md",
  "direction-lock.md",
  "digest.md",
  "report.md",
] as const;

type IndexedPacket = {
  packet: ViewPacket;
  dateKey: string;
  mtimeMs: number;
};

function realOrSelf(path: string): string {
  try {
    return realpathSync(path);
  } catch {
    return path;
  }
}

function isDirectory(path: string): boolean {
  try {
    return statSync(path).isDirectory();
  } catch {
    return false;
  }
}

function isFile(path: string): boolean {
  try {
    return statSync(path).isFile();
  } catch {
    return false;
  }
}

function mtimeOf(path: string): number {
  try {
    return statSync(path).mtimeMs;
  } catch {
    return 0;
  }
}

function kindFor(relPath: string): ViewFileKind | null {
  if (relPath.toLowerCase().endsWith(".json")) return null;
  if (MARKDOWN_EXT.test(relPath)) return "markdown";
  if (IMAGE_EXT.test(relPath)) return "image";
  if (/\.html?$/i.test(relPath)) return "prototype";
  return null;
}

function collectFiles(bundleDir: string, baseDir: string): ViewFile[] {
  const files: ViewFile[] = [];
  const walk = (dir: string): void => {
    let entries;
    try {
      entries = readdirSync(dir, { withFileTypes: true });
    } catch {
      return;
    }
    for (const entry of entries.sort((a, b) => a.name.localeCompare(b.name))) {
      const full = join(dir, entry.name);
      if (entry.isDirectory()) {
        if (entry.name.toLowerCase() === ".mstar") continue;
        walk(full);
        continue;
      }
      if (entry.isSymbolicLink() || !entry.isFile()) continue;
      if (entry.name.toLowerCase() === "owner-decisions.md") continue;
      const relPath = relative(baseDir, full).replace(/\\/g, "/");
      const kind = kindFor(relPath);
      if (kind === null) continue;
      if (isSensitivePath(relPath)) continue;
      files.push({
        relPath,
        kind,
        ...(kind === "prototype" ? { revision: entry.name.replace(/\.[^.]+$/, "") } : {}),
      });
    }
  };
  walk(bundleDir);
  return files.sort((a, b) => a.relPath.localeCompare(b.relPath));
}

function childDirs(dir: string): string[] {
  if (!isDirectory(dir)) return [];
  return readdirSync(dir, { withFileTypes: true })
    .filter((entry) => entry.isDirectory() && entry.name.toLowerCase() !== ".mstar" && !isSensitivePath(entry.name))
    .map((entry) => entry.name)
    .sort();
}

function orderFiles(files: ViewFile[]): ViewFile[] {
  const entry =
    ENTRY_PRIORITY.map((name) => files.find((file) => file.relPath === name)).find(Boolean) ??
    files.find((file) => file.kind === "markdown" && !file.relPath.includes("/")) ??
    files.find((file) => file.kind === "markdown");
  if (!entry) return files;
  return [entry, ...files.filter((file) => file !== entry)];
}

function firstHeadingTitle(
  bundleDir: string,
  fallback: string,
  candidates: readonly string[] = ENTRY_PRIORITY,
): string {
  for (const name of candidates) {
    const path = join(bundleDir, name);
    if (!existsSync(path) || !isContainedPath(bundleDir, path)) continue;
    const content = readFileSync(path, "utf8");
    const match = /^#\s+(.+)$/m.exec(content);
    if (match?.[1]) return match[1].replace(/`/g, "").trim();
  }
  return fallback;
}

function dateKeyFor(relPath: string): string {
  const match = /(20\d{2})-?(\d{2})-?(\d{2})/.exec(relPath);
  return match ? `${match[1]}${match[2]}${match[3]}` : "";
}

function comparePackets(a: IndexedPacket, b: IndexedPacket): number {
  if (a.dateKey !== b.dateKey) return b.dateKey.localeCompare(a.dateKey);
  if (a.mtimeMs !== b.mtimeMs) return b.mtimeMs - a.mtimeMs;
  return b.packet.relPath.localeCompare(a.packet.relPath);
}

function stringField(value: unknown): string | undefined {
  if (typeof value !== "string") return undefined;
  const trimmed = value.trim();
  return trimmed.length > 0 ? trimmed : undefined;
}

function parseEvidence(bundleDir: string): ViewEvidenceSummary | undefined {
  const manifestPath = join(bundleDir, "manifest.json");
  if (!existsSync(manifestPath) || !isContainedPath(bundleDir, manifestPath)) return undefined;
  let raw: unknown;
  try {
    raw = JSON.parse(readFileSync(manifestPath, "utf8"));
  } catch {
    return undefined;
  }
  if (typeof raw !== "object" || raw === null) return undefined;
  const data = raw as Record<string, unknown>;
  const checkpoints = Array.isArray(data.declared_checkpoints)
    ? data.declared_checkpoints.filter((entry): entry is string => typeof entry === "string")
    : [];
  let verdict = stringField(data.verdict);
  if (verdict === undefined && Array.isArray(data.attempts)) {
    const latest = data.attempts[data.attempts.length - 1];
    if (typeof latest === "object" && latest !== null) {
      verdict = stringField((latest as Record<string, unknown>).verdict);
    }
  }
  return {
    verdict,
    verificationSurface: stringField(data.verification_surface),
    verificationCadence: stringField(data.verification_cadence),
    baseSha: stringField(data.base_sha),
    baseStatus: stringField(data.base_status),
    baseReason: stringField(data.base_reason),
    checkpoints,
    goalContractRevision: stringField(data.goal_contract_revision),
    prototypeRevision: stringField(data.prototype_revision),
    planPath: stringField(data.plan_path),
  };
}

function packetsForRoot(roots: ViewRoots, root: ViewRoot): IndexedPacket[] {
  const rootDir = roots[root];
  const packets: IndexedPacket[] = [];
  const add = (relPath: string): void => {
    if (isSensitivePath(relPath)) return;
    const bundleDir = realOrSelf(join(rootDir, relPath));
    if (!isDirectory(bundleDir)) return;
    const files = orderFiles(collectFiles(bundleDir, bundleDir));
    if (!files.some((file) => file.kind === "markdown" || file.kind === "prototype")) return;
    const evidence = root === "evidence" ? parseEvidence(bundleDir) : undefined;
    let mtimeMs = mtimeOf(bundleDir);
    for (const file of files) mtimeMs = Math.max(mtimeMs, mtimeOf(join(bundleDir, file.relPath)));
    packets.push({
      packet: {
        root,
        bundleId: `${root}:${relPath}`,
        title: firstHeadingTitle(bundleDir, relPath),
        relPath,
        bundleDir,
        files,
        ...(evidence ? { evidence } : {}),
      },
      dateKey: dateKeyFor(relPath),
      mtimeMs,
    });
  };
  const addStandalone = (date: string, name: string): void => {
    const relPath = `${date}/${name}`;
    const dateDir = realOrSelf(join(rootDir, date));
    const filePath = realOrSelf(join(rootDir, relPath));
    if (isSensitivePath(relPath) || !isContainedPath(dateDir, filePath) || !isFile(filePath)) return;
    packets.push({
      packet: {
        root: "notes",
        bundleId: `notes:${relPath}`,
        title: firstHeadingTitle(dateDir, relPath, [name]),
        relPath,
        bundleDir: dateDir,
        files: [{ relPath: name, kind: "markdown" }],
        standalone: true,
      },
      dateKey: dateKeyFor(relPath),
      mtimeMs: mtimeOf(filePath),
    });
  };
  if (root === "notes") {
    for (const date of childDirs(rootDir)) {
      const dateDir = join(rootDir, date);
      for (const bundle of childDirs(dateDir)) add(`${date}/${bundle}`);
      if (!DATE_DIR.test(date)) continue;
      let entries;
      try {
        entries = readdirSync(dateDir, { withFileTypes: true });
      } catch {
        continue;
      }
      for (const entry of entries.sort((a, b) => a.name.localeCompare(b.name))) {
        // see packages/engine/src/domains/view/decisions.ts: date-directory receipt logs are generated history, not standalone notes.
        if (entry.name.toLowerCase() === "owner-decisions.md") continue;
        if (entry.isSymbolicLink() || !entry.isFile() || !MARKDOWN_EXT.test(entry.name)) continue;
        addStandalone(date, entry.name);
      }
    }
  } else {
    for (const bundle of childDirs(rootDir)) add(bundle);
  }
  return packets.sort(comparePackets);
}

/** Build the packet index across all three view roots. */
export function buildPacketIndex(roots: ViewRoots): ViewPacket[] {
  return [
    ...packetsForRoot(roots, "notes"),
    ...packetsForRoot(roots, "iterations"),
    ...packetsForRoot(roots, "evidence"),
  ]
    .sort(comparePackets)
    .map((entry) => entry.packet);
}
