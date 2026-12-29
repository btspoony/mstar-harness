import type { ViewFileKind, ViewRoot } from "./types.js";

const OWNER_DECISIONS_BASENAME = "owner-decisions.md";

function relBasename(relPath: string): string {
  const normalized = relPath.replace(/\\/g, "/");
  const idx = normalized.lastIndexOf("/");
  return idx === -1 ? normalized : normalized.slice(idx + 1);
}

function extractProtoRank(value: string | undefined): number | null {
  if (!value) return null;
  const match = /(?:^|[-_.\s/])p(\d+)(?:\.[a-z0-9]+)?$/i.exec(value.trim());
  if (match) return Number(match[1]);
  const bare = /^p(\d+)$/i.exec(value.trim());
  return bare ? Number(bare[1]) : null;
}

/** Percent-encode each segment of a root-relative path while keeping `/` separators. */
export function encodeViewRelPath(relPath: string): string {
  return relPath.split("/").map((segment) => encodeURIComponent(segment)).join("/");
}

/** Build the canonical token-free `/p/<root>/<encoded-relPath>` deeplink path. */
export function buildViewDeeplinkPath(root: ViewRoot, relPath: string): string {
  return `/p/${root}/${encodeViewRelPath(relPath)}`;
}

/** Strip a bundle's root-relative prefix from a member file path, or return the basename when equal. */
export function packetRelativeFilePath(packetRelPath: string, fileRelPath: string): string {
  if (fileRelPath === packetRelPath) return fileRelPath.split("/").pop() ?? fileRelPath;
  const prefix = `${packetRelPath}/`;
  return fileRelPath.startsWith(prefix) ? fileRelPath.slice(prefix.length) : fileRelPath;
}

/** Return true when a path's exact basename is `owner-decisions.md` (case-insensitive). */
export function isOwnerDecisionsFile(relPath: string): boolean {
  return relBasename(relPath).toLowerCase() === OWNER_DECISIONS_BASENAME;
}

/** Defensively exclude `owner-decisions.md` from visible sidebar/tree file lists. */
export function filterVisiblePacketFiles<T extends { relPath: string }>(files: readonly T[]): T[] {
  return files.filter((file) => !isOwnerDecisionsFile(file.relPath));
}

/** Return the numeric `pN` rank for a prototype file, sorting unranked files after ranked ones. */
export function rankPrototypeFile(file: { relPath: string; revision?: string }): number {
  const fromRev = extractProtoRank(file.revision);
  if (fromRev !== null) return fromRev;
  const stem = relBasename(file.relPath).replace(/\.[^.]+$/, "");
  const fromStem = extractProtoRank(stem);
  return fromStem !== null ? fromStem : Number.MAX_SAFE_INTEGER;
}

/** Sort prototype files numerically by `pN` rank (`p1`, `p2`, ..., `p10`). */
export function sortPrototypesByRank<T extends { relPath: string; revision?: string }>(
  files: readonly T[],
): T[] {
  return [...files].sort((a, b) => {
    const rankDiff = rankPrototypeFile(a) - rankPrototypeFile(b);
    if (rankDiff !== 0) return rankDiff;
    return a.relPath.localeCompare(b.relPath, "en", { numeric: true });
  });
}

/** Return true only for prototype HTML files under `prototypes/` (matching engine revision rules). */
export function isBundlePrototypeFile(
  packetRelPath: string,
  file: { relPath: string; kind: ViewFileKind },
): boolean {
  if (file.kind !== "prototype") return false;
  const rel = packetRelativeFilePath(packetRelPath, file.relPath).replace(/\\/g, "/");
  if (rel.includes("visual-compare/")) return false;
  return rel.startsWith("prototypes/");
}

/** Pick the artifact-first landing file: latest `pN` prototype -> goal-contract.md -> first markdown -> first visible file. */
export function pickPrimaryViewFile<
  T extends { relPath: string; kind: ViewFileKind; revision?: string },
>(packet: { relPath: string; files: readonly T[]; standalone?: true }): T | undefined {
  const visible = filterVisiblePacketFiles(packet.files);
  if (visible.length === 0) return undefined;
  const protos = sortPrototypesByRank(
    visible.filter((file) => isBundlePrototypeFile(packet.relPath, file)),
  );
  if (protos.length > 0) {
    const ranked = protos.filter((file) => rankPrototypeFile(file) !== Number.MAX_SAFE_INTEGER);
    return ranked.length > 0 ? ranked[ranked.length - 1] : protos[0];
  }
  const goalContract = visible.find(
    (file) => relBasename(file.relPath).toLowerCase() === "goal-contract.md",
  );
  if (goalContract) return goalContract;
  const firstMd = visible.find((file) => file.kind === "markdown");
  return firstMd ?? visible[0];
}
