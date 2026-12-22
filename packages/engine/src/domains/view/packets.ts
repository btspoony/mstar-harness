import { existsSync, readdirSync, readFileSync, realpathSync, statSync } from "node:fs";
import { join, relative } from "node:path";
import { isContainedPath, isSensitivePath } from "./paths.js";
import type { ViewEvidenceSummary, ViewFile, ViewFileKind, ViewPacket, ViewRoot, ViewRoots } from "./types.js";

const IMAGE_EXT = /\.(?:png|jpe?g|gif|webp|svg|avif)$/i;
const MARKDOWN_EXT = /\.(?:md|markdown)$/i;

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
        walk(full);
        continue;
      }
      if (entry.isSymbolicLink() || !entry.isFile()) continue;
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
    .filter((entry) => entry.isDirectory() && !isSensitivePath(entry.name))
    .map((entry) => entry.name)
    .sort();
}

function hasMarkdownOrOther(bundleDir: string): boolean {
  return collectFiles(bundleDir, bundleDir).some((file) => file.kind === "markdown" || file.kind === "prototype");
}

function firstHeadingTitle(bundleDir: string, fallback: string): string {
  for (const name of ["goal-contract.md", "delivery-compass.md", "digest.md"]) {
    const path = join(bundleDir, name);
    if (!existsSync(path) || !isContainedPath(bundleDir, path)) continue;
    const content = readFileSync(path, "utf8");
    const match = /^#\s+(.+)$/m.exec(content);
    if (match?.[1]) return match[1].trim();
  }
  return fallback;
}

function stringField(value: unknown): string | undefined {
  return typeof value === "string" && value.length > 0 ? value : undefined;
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
  return {
    verdict: stringField(data.verdict),
    verificationSurface: stringField(data.verification_surface),
    verificationCadence: stringField(data.verification_cadence),
    baseSha: stringField(data.base_sha),
    checkpoints,
    goalContractRevision: stringField(data.goal_contract_revision),
    prototypeRevision: stringField(data.prototype_revision),
    planPath: stringField(data.plan_path),
  };
}

function packetsForRoot(roots: ViewRoots, root: ViewRoot): ViewPacket[] {
  const rootDir = roots[root];
  const packets: ViewPacket[] = [];
  const add = (relPath: string): void => {
    const bundleDir = realOrSelf(join(rootDir, relPath));
    if (!isDirectory(bundleDir) || !hasMarkdownOrOther(bundleDir)) return;
    if (isSensitivePath(relPath)) return;
    const evidence = root === "evidence" ? parseEvidence(bundleDir) : undefined;
    packets.push({
      root,
      bundleId: `${root}:${relPath}`,
      title: firstHeadingTitle(bundleDir, relPath),
      relPath,
      bundleDir,
      files: collectFiles(bundleDir, bundleDir),
      ...(evidence ? { evidence } : {}),
    });
  };
  if (root === "notes") {
    for (const date of childDirs(rootDir)) {
      for (const bundle of childDirs(join(rootDir, date))) add(`${date}/${bundle}`);
    }
  } else {
    for (const bundle of childDirs(rootDir)) {
      if (root === "evidence" && !existsSync(join(rootDir, bundle, "manifest.json"))) continue;
      add(bundle);
    }
  }
  return packets;
}

/** Build the packet index across all three view roots. */
export function buildPacketIndex(roots: ViewRoots): ViewPacket[] {
  return [...packetsForRoot(roots, "notes"), ...packetsForRoot(roots, "iterations"), ...packetsForRoot(roots, "evidence")];
}
