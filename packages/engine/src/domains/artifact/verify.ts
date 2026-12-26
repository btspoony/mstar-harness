import { createHash } from "node:crypto";
import { lstatSync, readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import {
  ARTIFACT_MANIFEST_FILE,
  ARTIFACT_SCHEMA_VERSION,
  ARTIFACT_SECTIONS,
  type ArtifactEntry,
  type ArtifactManifest,
  type ArtifactRefusal,
  type ArtifactRefusalCode,
  type ArtifactRole,
  type ArtifactSection,
  type StrippedEntry,
  type VerifyArtifactBundleResult,
} from "./types.js";
import { blindStripReason, comparePaths, lstatOrNull, tryNormalizeBundlePath } from "./paths.js";
import { decodeTarGz } from "./tar.js";

const ROLES = new Set<ArtifactRole>(["owner-full", "blind-verifier"]);
const SECTION_SET = new Set<ArtifactSection>(ARTIFACT_SECTIONS);
const SHA256_RE = /^[0-9a-f]{64}$/;
const ISO_INSTANT_RE = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d+)?(?:Z|[+-]\d{2}:\d{2})$/;

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

function recoveryFor(code: ArtifactRefusalCode): string {
  switch (code) {
    case "artifact.archive-unsafe":
      return "Rebuild the bundle from regular files with `mstar artifact pack --out <bundle>` and rerun `mstar artifact verify <bundle>`.";
    case "artifact.manifest-invalid":
      return "Restore bundle-manifest.json from the original pack output or repack with `mstar artifact pack --out <bundle>`, then rerun `mstar artifact verify <bundle>`.";
    case "artifact.hash-mismatch":
    case "artifact.size-mismatch":
      return "Restore the modified file or repack with `mstar artifact pack --out <bundle>`, then rerun `mstar artifact verify <bundle>`.";
    case "artifact.unlisted-file":
      return "Remove the unlisted file from the bundle or repack with `mstar artifact pack --out <bundle>`, then rerun `mstar artifact verify <bundle>`.";
    case "artifact.symlink-refused":
      return "Replace the symlink with a regular file or repack with `mstar artifact pack --out <bundle>`, then rerun `mstar artifact verify <bundle>`.";
    case "artifact.hardlink-refused":
      return "Replace the hardlink with an independent regular file or repack with `mstar artifact pack --out <bundle>`, then rerun `mstar artifact verify <bundle>`.";
    case "artifact.path-escape":
      return "Remove the escaping path from the manifest and repack with `mstar artifact pack --out <bundle>`, then rerun `mstar artifact verify <bundle>`.";
    case "artifact.blind-contaminated":
      return "Repack with `mstar artifact pack --out <bundle> --role blind-verifier` so matching files are stripped, then rerun `mstar artifact verify <bundle>`.";
  }
}

function refusal(code: ArtifactRefusalCode, message: string, path?: string): ArtifactRefusal {
  return path === undefined
    ? { code, message, recovery: recoveryFor(code) }
    : { code, path, message, recovery: recoveryFor(code) };
}

export type LoadedBundle = Readonly<{
  files: Map<string, Buffer>;
  symlinkPaths: readonly string[];
  hardlinkPaths: readonly string[];
  nonRegularPaths: readonly string[];
}>;

export type BundleLoadResult =
  | Readonly<{ ok: true; loaded: LoadedBundle }>
  | Readonly<{ ok: false; refusal: ArtifactRefusal }>;

/** Read a directory or .tar.gz bundle into memory, refusing archive escapes and symlinks. */
export function loadBundle(bundlePath: string): BundleLoadResult {
  const stat = lstatOrNull(bundlePath);
  if (stat === null) {
    return { ok: false, refusal: refusal("artifact.manifest-invalid", `bundle does not exist or is not readable: ${bundlePath}`) };
  }
  if (stat.isSymbolicLink()) {
    return { ok: false, refusal: refusal("artifact.symlink-refused", `bundle path is a symlink: ${bundlePath}`, bundlePath) };
  }
  if (bundlePath.endsWith(".tar.gz")) {
    if (!stat.isFile()) {
      return { ok: false, refusal: refusal("artifact.manifest-invalid", "bundle archive is not a regular file") };
    }
    let archive: Buffer;
    try {
      archive = readFileSync(bundlePath);
    } catch (error) {
      return { ok: false, refusal: refusal("artifact.manifest-invalid", `bundle archive is not readable: ${errorMessage(error)}`) };
    }
    const decoded = decodeTarGz(archive);
    if (!decoded.ok) {
      return {
        ok: false,
        refusal: refusal("artifact.archive-unsafe", `unsafe or unreadable archive: ${decoded.reason}`, decoded.path),
      };
    }
    const files = new Map<string, Buffer>();
    for (const file of decoded.files) files.set(file.path, file.data);
    return { ok: true, loaded: { files, symlinkPaths: [], hardlinkPaths: [], nonRegularPaths: [] } };
  }
  if (!stat.isDirectory()) {
    return { ok: false, refusal: refusal("artifact.manifest-invalid", "bundle path is not a directory or .tar.gz archive") };
  }
  const files = new Map<string, Buffer>();
  const symlinkPaths: string[] = [];
  const hardlinkPaths: string[] = [];
  const nonRegularPaths: string[] = [];
  const walk = (dirAbs: string, relDir: string): void => {
    for (const name of readdirSync(dirAbs).sort(comparePaths)) {
      const abs = join(dirAbs, name);
      const rel = relDir === "" ? name : `${relDir}/${name}`;
      const childStat = lstatSync(abs);
      if (childStat.isSymbolicLink()) {
        symlinkPaths.push(rel);
        continue;
      }
      if (childStat.isDirectory()) {
        walk(abs, rel);
        continue;
      }
      if (childStat.isFile()) {
        if (childStat.nlink > 1) hardlinkPaths.push(rel);
        else files.set(rel, readFileSync(abs));
        continue;
      }
      nonRegularPaths.push(rel);
    }
  };
  try {
    walk(bundlePath, "");
  } catch (error) {
    return { ok: false, refusal: refusal("artifact.manifest-invalid", `bundle directory is not readable: ${errorMessage(error)}`) };
  }
  return { ok: true, loaded: { files, symlinkPaths, hardlinkPaths, nonRegularPaths } };
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

type ManifestValidation =
  | Readonly<{ ok: true; manifest: ArtifactManifest }>
  | Readonly<{ ok: false; refusals: readonly ArtifactRefusal[] }>;

function validateManifest(raw: unknown): ManifestValidation {
  const invalid = (message: string, path?: string): ManifestValidation => ({
    ok: false,
    refusals: [refusal("artifact.manifest-invalid", message, path)],
  });
  if (!isRecord(raw)) return invalid(`${ARTIFACT_MANIFEST_FILE} must contain a JSON object`);
  if (raw.schemaVersion !== ARTIFACT_SCHEMA_VERSION) return invalid(`manifest schemaVersion must be ${ARTIFACT_SCHEMA_VERSION}`);
  if (typeof raw.bundleId !== "string" || raw.bundleId.length === 0) return invalid("manifest bundleId must be a non-empty string");
  if (typeof raw.role !== "string" || !ROLES.has(raw.role as ArtifactRole)) return invalid("manifest role must be owner-full or blind-verifier");
  if (raw.redacted !== true) return invalid("manifest redacted must be true");
  if (typeof raw.createdAt !== "string" || !ISO_INSTANT_RE.test(raw.createdAt) || Number.isNaN(Date.parse(raw.createdAt))) {
    return invalid("manifest createdAt must be an ISO-8601 instant");
  }
  if (typeof raw.sourceRepo !== "string") return invalid("manifest sourceRepo must be a string");
  if (typeof raw.sourceRef !== "string") return invalid("manifest sourceRef must be a string");
  if (!isRecord(raw.sections)) return invalid("manifest sections must be an object");
  if (!Array.isArray(raw.entries)) return invalid("manifest entries must be an array");
  if (!Array.isArray(raw.strippedEntries)) return invalid("manifest strippedEntries must be an array");

  const refusals: ArtifactRefusal[] = [];
  const entries: ArtifactEntry[] = [];
  const seenPaths = new Set<string>();
  let previousEntryPath: string | undefined;
  for (const [index, item] of raw.entries.entries()) {
    if (!isRecord(item)) return invalid(`manifest entry ${index} must be an object`);
    if (typeof item.path !== "string") return invalid(`manifest entry ${index} path must be a string`);
    const normalized = tryNormalizeBundlePath(item.path);
    if (normalized === null) {
      refusals.push(refusal("artifact.path-escape", `manifest entry path escapes the bundle root: ${item.path}`, item.path));
      continue;
    }
    if (normalized !== item.path) return invalid(`manifest entry path is not normalized: ${item.path}`, item.path);
    if (normalized === ARTIFACT_MANIFEST_FILE) return invalid("manifest entry path must not be the manifest itself", item.path);
    if (typeof item.section !== "string" || !SECTION_SET.has(item.section as ArtifactSection)) {
      return invalid(`manifest entry ${item.path} has an unknown section`, item.path);
    }
    if (typeof item.size !== "number" || !Number.isInteger(item.size) || item.size < 0) {
      return invalid(`manifest entry ${item.path} size must be a non-negative integer`, item.path);
    }
    if (typeof item.sha256 !== "string" || !SHA256_RE.test(item.sha256)) {
      return invalid(`manifest entry ${item.path} sha256 must be lowercase hex`, item.path);
    }
    if (seenPaths.has(item.path)) return invalid(`manifest entry path is duplicated: ${item.path}`, item.path);
    const segments = item.path.split("/");
    for (let index = 1; index < segments.length; index += 1) {
      const prefix = segments.slice(0, index).join("/");
      if (seenPaths.has(prefix)) {
        return invalid(`manifest entry path ${prefix} is a directory prefix of another entry: ${item.path}`, item.path);
      }
    }
    seenPaths.add(item.path);
    if (previousEntryPath !== undefined && comparePaths(previousEntryPath, item.path) >= 0) {
      return invalid(`manifest entries must be in strictly ascending path order: ${item.path}`, item.path);
    }
    previousEntryPath = item.path;
    entries.push({ path: item.path, section: item.section as ArtifactSection, size: item.size, sha256: item.sha256 });
  }
  if (refusals.length > 0) return { ok: false, refusals };

  const strippedEntries: StrippedEntry[] = [];
  const seenStripped = new Set<string>();
  let previousStrippedPath: string | undefined;
  for (const [index, item] of raw.strippedEntries.entries()) {
    if (!isRecord(item)) return invalid(`manifest strippedEntries[${index}] must be an object`);
    if (typeof item.path !== "string") return invalid(`manifest strippedEntries[${index}] path must be a string`);
    const normalized = tryNormalizeBundlePath(item.path);
    if (normalized === null) {
      refusals.push(refusal("artifact.path-escape", `manifest strippedEntries path escapes the bundle root: ${item.path}`, item.path));
      continue;
    }
    if (normalized !== item.path) return invalid(`manifest strippedEntries path is not normalized: ${item.path}`, item.path);
    if (typeof item.section !== "string" || !SECTION_SET.has(item.section as ArtifactSection)) {
      return invalid(`manifest strippedEntries[${index}] has an unknown section`, item.path);
    }
    if (typeof item.reason !== "string" || item.reason.length === 0) {
      return invalid(`manifest strippedEntries[${index}] reason must be a non-empty string`, item.path);
    }
    if (seenStripped.has(item.path)) return invalid(`manifest strippedEntries path is duplicated: ${item.path}`, item.path);
    seenStripped.add(item.path);
    if (previousStrippedPath !== undefined && comparePaths(previousStrippedPath, item.path) >= 0) {
      return invalid(`manifest strippedEntries must be in strictly ascending path order: ${item.path}`, item.path);
    }
    previousStrippedPath = item.path;
    strippedEntries.push({ path: item.path, section: item.section as ArtifactSection, reason: item.reason });
  }
  if (refusals.length > 0) return { ok: false, refusals };

  const sections: Record<ArtifactSection, readonly string[]> = { anchor: [], evidence: [], decisions: [], tamperLock: [] };
  for (const section of ARTIFACT_SECTIONS) {
    const listed = raw.sections[section];
    if (!Array.isArray(listed) || listed.some((value) => typeof value !== "string")) {
      return invalid(`manifest sections.${section} must be an array of strings`);
    }
    const expected = entries
      .filter((entry) => entry.section === section)
      .map((entry) => entry.path)
      .sort(comparePaths);
    const actual = [...(listed as string[])].sort(comparePaths);
    if (expected.length !== actual.length || expected.some((value, index) => value !== actual[index])) {
      return invalid(`manifest sections.${section} does not match entries`);
    }
    sections[section] = expected;
  }

  return {
    ok: true,
    manifest: {
      schemaVersion: ARTIFACT_SCHEMA_VERSION,
      bundleId: raw.bundleId,
      role: raw.role as ArtifactRole,
      redacted: true,
      createdAt: raw.createdAt,
      sourceRepo: raw.sourceRepo,
      sourceRef: raw.sourceRef,
      sections,
      entries,
      strippedEntries,
    },
  };
}

/** Verify already-loaded bundle files against their manifest, collecting every refusal. */
export function verifyLoadedBundle(bundlePath: string, loaded: LoadedBundle): VerifyArtifactBundleResult {
  const refusals: ArtifactRefusal[] = [];
  // Structural entry refusals are appended after manifest and listed-entry validation
  // so the primary refusal code follows the contract order.
  // see docs/adr/implemented/architecture/2026-12-27-portable-artifact-bundle.md
  const structuralRefusals: ArtifactRefusal[] = [
    ...loaded.symlinkPaths.map((path) => refusal("artifact.symlink-refused", `bundle contains a symlink: ${path}`, path)),
    ...loaded.hardlinkPaths.map((path) => refusal("artifact.hardlink-refused", `bundle contains a hardlink: ${path}`, path)),
    ...loaded.nonRegularPaths.map((path) =>
      refusal("artifact.archive-unsafe", `bundle contains a non-regular entry: ${path}`, path),
    ),
  ];
  const skippedPaths = new Set([...loaded.symlinkPaths, ...loaded.hardlinkPaths, ...loaded.nonRegularPaths]);
  const manifestBuffer = loaded.files.get(ARTIFACT_MANIFEST_FILE);
  if (manifestBuffer === undefined) {
    refusals.push(refusal("artifact.manifest-invalid", `bundle is missing ${ARTIFACT_MANIFEST_FILE}`));
    return { ok: false, bundlePath, refusals: [...refusals, ...structuralRefusals] };
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(manifestBuffer.toString("utf8"));
  } catch {
    refusals.push(refusal("artifact.manifest-invalid", `${ARTIFACT_MANIFEST_FILE} is not valid JSON`));
    return { ok: false, bundlePath, refusals: [...refusals, ...structuralRefusals] };
  }
  const validation = validateManifest(parsed);
  if (!validation.ok) {
    return { ok: false, bundlePath, refusals: [...refusals, ...validation.refusals, ...structuralRefusals] };
  }
  const manifest = validation.manifest;
  const listedPaths = new Set<string>();
  for (const entry of manifest.entries) {
    listedPaths.add(entry.path);
    if (skippedPaths.has(entry.path)) continue;
    const data = loaded.files.get(entry.path);
    if (data === undefined) {
      refusals.push(refusal("artifact.hash-mismatch", `listed entry is missing from the bundle: ${entry.path}`, entry.path));
      continue;
    }
    if (data.length !== entry.size) {
      refusals.push(
        refusal("artifact.size-mismatch", `file size mismatch for ${entry.path}: expected ${entry.size}, found ${data.length}`, entry.path),
      );
    }
    const digest = createHash("sha256").update(data).digest("hex");
    // hash-gate: authorized — A bundled file whose bytes no longer hash to the manifest-recorded digest was altered after packing; refusing the mismatch is the bundle's integrity contract.
    if (digest !== entry.sha256) {
      refusals.push(refusal("artifact.hash-mismatch", `SHA-256 mismatch for ${entry.path}`, entry.path));
    }
  }
  for (const filePath of [...loaded.files.keys()].sort(comparePaths)) {
    if (filePath === ARTIFACT_MANIFEST_FILE || listedPaths.has(filePath)) continue;
    refusals.push(refusal("artifact.unlisted-file", `bundle contains an unlisted file: ${filePath}`, filePath));
    if (manifest.role === "blind-verifier") {
      const reason = blindStripReason(filePath);
      if (reason !== null) {
        refusals.push(refusal("artifact.blind-contaminated", `blind-verifier bundle contains a stripped file (${reason}): ${filePath}`, filePath));
      }
    }
  }
  if (manifest.role === "blind-verifier") {
    for (const entry of manifest.entries) {
      const reason = blindStripReason(entry.path);
      if (reason !== null) {
        refusals.push(refusal("artifact.blind-contaminated", `blind-verifier bundle contains a stripped entry (${reason}): ${entry.path}`, entry.path));
      }
    }
  }
  refusals.push(...structuralRefusals);
  if (refusals.length > 0) return { ok: false, bundlePath, refusals };
  return { ok: true, bundlePath, manifest };
}

/** Fail-closed verification of a directory or .tar.gz artifact bundle. */
export function verifyArtifactBundle(bundlePath: string): VerifyArtifactBundleResult {
  try {
    const load = loadBundle(bundlePath);
    if (!load.ok) return { ok: false, bundlePath, refusals: [load.refusal] };
    return verifyLoadedBundle(bundlePath, load.loaded);
  } catch (error) {
    return {
      ok: false,
      bundlePath,
      refusals: [refusal("artifact.manifest-invalid", `bundle could not be inspected: ${errorMessage(error)}`)],
    };
  }
}
