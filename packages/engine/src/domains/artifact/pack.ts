import { createHash, randomUUID } from "node:crypto";
import { lstatSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import { basename, dirname, extname, join, resolve } from "node:path";
import { redactSecrets } from "../../kernel/redaction.js";
import {
  ARTIFACT_MANIFEST_FILE,
  ARTIFACT_SCHEMA_VERSION,
  ArtifactBundleError,
  type ArtifactEntry,
  type ArtifactManifest,
  type ArtifactSection,
  type PackArtifactBundleOptions,
  type PackArtifactBundleResult,
  type StrippedEntry,
} from "./types.js";
import {
  blindStripReason,
  comparePaths,
  decodeTextFile,
  isEexistError,
  lstatOrNull,
  outputConflict,
  tryNormalizeBundlePath,
} from "./paths.js";
import { encodeTarGz } from "./tar.js";

type Candidate = Readonly<{ path: string; section: ArtifactSection; sourcePath: string }>;

const PACK_RECOVERY = "rerun `mstar artifact pack --out <path>` with valid inputs";
const OUT_EXISTS_RECOVERY = "Choose a new output path or remove the existing output, then rerun `mstar artifact pack --out <path>`.";
const ROLE_SET = new Set<string>(["owner-full", "blind-verifier"]);

function refuse(causeCode: string, message: string, recovery = PACK_RECOVERY): ArtifactBundleError {
  return new ArtifactBundleError(causeCode, message, recovery);
}

function refuseHardlink(display: string): ArtifactBundleError {
  return refuse("hardlink-refused", `input hardlink is refused: ${display}`, "Replace the hardlink with an independent regular file, then rerun `mstar artifact pack --out <path>`.");
}

function uniqueName(base: string, used: Set<string>, keepExtension: boolean): string {
  const ext = keepExtension ? extname(base) : "";
  const stem = base.slice(0, base.length - ext.length);
  let name = base;
  for (let suffix = 2; used.has(name); suffix += 1) name = `${stem}-${suffix}${ext}`;
  used.add(name);
  return name;
}

function writeNewFile(target: string, data: Buffer | string): void {
  try {
    writeFileSync(target, data, { flag: "wx" });
  } catch (error) {
    if (isEexistError(error)) {
      throw refuse("out-exists", "refusing to overwrite existing output: output file already exists", OUT_EXISTS_RECOVERY);
    }
    throw error;
  }
}

function requireSource(path: string, kind: "dir" | "file", display: string): void {
  const stat = lstatOrNull(path);
  if (stat === null) throw refuse("input-missing", `input does not exist: ${display}`);
  if (stat.isSymbolicLink()) {
    throw refuse("symlink-refused", `input symlink is refused: ${display}`, "Replace the symlink with a regular file or directory, then rerun `mstar artifact pack --out <path>`.");
  }
  const matches = kind === "dir" ? stat.isDirectory() : stat.isFile();
  if (!matches) {
    throw refuse("input-invalid", `expected a ${kind === "dir" ? "directory" : "regular file"}: ${display}`, "Pass a directory for anchor/evidence and a regular file for decisions/tamper-lock, then rerun `mstar artifact pack --out <path>`.");
  }
  if (kind === "file" && stat.nlink > 1) throw refuseHardlink(display);
}

function collectDirectory(rootDir: string, section: ArtifactSection, prefix: string, out: Candidate[]): void {
  requireSource(rootDir, "dir", rootDir);
  const walk = (dirAbs: string, relDir: string): void => {
    for (const name of readdirSync(dirAbs).sort(comparePaths)) {
      const abs = join(dirAbs, name);
      const rel = relDir === "" ? name : `${relDir}/${name}`;
      const stat = lstatSync(abs);
      if (stat.isSymbolicLink()) {
        throw refuse("symlink-refused", `input symlink is refused: ${rel}`, "Replace the symlink with a regular file or directory, then rerun `mstar artifact pack --out <path>`.");
      }
      if (stat.isDirectory()) {
        walk(abs, rel);
        continue;
      }
      if (!stat.isFile()) {
        throw refuse("non-regular-refused", `input entry is not a regular file or directory: ${rel}`, "Remove the non-regular entry (FIFO, socket or device) from the input directory, then rerun `mstar artifact pack --out <path>`.");
      }
      if (stat.nlink > 1) throw refuseHardlink(rel);
      const bundlePath = tryNormalizeBundlePath(`${prefix}/${rel}`);
      if (bundlePath === null) {
        throw refuse("path-escape", `input path escapes the bundle root: ${rel}`, "Keep input files inside their source directory, then rerun `mstar artifact pack --out <path>`.");
      }
      out.push({ path: bundlePath, section, sourcePath: abs });
    }
  };
  walk(rootDir, "");
}

function collectFile(filePath: string, section: ArtifactSection, prefix: string, name: string, out: Candidate[]): void {
  requireSource(filePath, "file", filePath);
  const bundlePath = tryNormalizeBundlePath(`${prefix}/${name}`);
  if (bundlePath === null) {
    throw refuse("path-escape", `input path escapes the bundle root: ${filePath}`, "Keep input files inside their source directory, then rerun `mstar artifact pack --out <path>`.");
  }
  out.push({ path: bundlePath, section, sourcePath: filePath });
}

/** Pack anchor, evidence, decisions, and tamper-lock inputs into a directory or .tar.gz bundle. */
export function packArtifactBundle(options: PackArtifactBundleOptions): PackArtifactBundleResult {
  if (!ROLE_SET.has(options.role)) {
    throw refuse("input-invalid", `invalid artifact role: ${String(options.role)}`, "Pass --role owner-full or --role blind-verifier, then rerun `mstar artifact pack --out <path>`.");
  }
  const { sources } = options;
  const hasSources =
    sources.anchor !== undefined ||
    (sources.evidence !== undefined && sources.evidence.length > 0) ||
    (sources.decisions !== undefined && sources.decisions.length > 0) ||
    (sources.tamperLock !== undefined && sources.tamperLock.length > 0);
  if (!hasSources) {
    throw refuse("no-sources", "at least one artifact source is required", "Pass at least one of --anchor, --evidence, --decisions, or --tamper-lock, then rerun `mstar artifact pack --out <path>`.");
  }

  const candidates: Candidate[] = [];
  if (sources.anchor !== undefined) collectDirectory(sources.anchor, "anchor", "anchor", candidates);
  const evidenceNames = new Set<string>();
  for (const dir of sources.evidence ?? []) {
    const name = uniqueName(basename(resolve(dir)), evidenceNames, false);
    collectDirectory(dir, "evidence", `evidence/${name}`, candidates);
  }
  const decisionNames = new Set<string>();
  for (const file of sources.decisions ?? []) {
    collectFile(file, "decisions", "decisions", uniqueName(basename(file), decisionNames, true), candidates);
  }
  const tamperLockNames = new Set<string>();
  for (const file of sources.tamperLock ?? []) {
    collectFile(file, "tamperLock", "tamperLock", uniqueName(basename(file), tamperLockNames, true), candidates);
  }

  const archive = options.out.endsWith(".tar.gz");
  const bundlePath = resolve(options.out);
  const conflict = outputConflict(bundlePath, archive);
  if (conflict !== null) {
    throw refuse("out-exists", `refusing to overwrite existing output: ${conflict}`, OUT_EXISTS_RECOVERY);
  }

  const seenPaths = new Set<string>();
  const stored = new Map<string, Buffer>();
  const entries: ArtifactEntry[] = [];
  const strippedEntries: StrippedEntry[] = [];
  for (const candidate of candidates) {
    if (seenPaths.has(candidate.path)) {
      throw refuse("duplicate-path", `duplicate bundle path: ${candidate.path}`, "Rename conflicting inputs so bundle paths are unique, then rerun `mstar artifact pack --out <path>`.");
    }
    seenPaths.add(candidate.path);
    const reason = options.role === "blind-verifier" ? blindStripReason(candidate.path) : null;
    if (reason !== null) {
      strippedEntries.push({ path: candidate.path, section: candidate.section, reason });
      continue;
    }
    const raw = readFileSync(candidate.sourcePath);
    const text = decodeTextFile(raw, candidate.path);
    const data = text === null ? raw : Buffer.from(redactSecrets(text, candidate.path).text, "utf8");
    stored.set(candidate.path, data);
    entries.push({
      path: candidate.path,
      section: candidate.section,
      size: data.length,
      sha256: createHash("sha256").update(data).digest("hex"),
    });
  }
  entries.sort((a, b) => comparePaths(a.path, b.path));
  strippedEntries.sort((a, b) => comparePaths(a.path, b.path));
  const sections: Record<ArtifactSection, string[]> = { anchor: [], evidence: [], decisions: [], tamperLock: [] };
  for (const entry of entries) sections[entry.section].push(entry.path);

  const manifest: ArtifactManifest = {
    schemaVersion: ARTIFACT_SCHEMA_VERSION,
    bundleId: randomUUID(),
    role: options.role,
    redacted: true,
    createdAt: options.now ?? new Date().toISOString(),
    sourceRepo: options.sourceRepo ?? "",
    sourceRef: options.sourceRef ?? "",
    sections,
    entries,
    strippedEntries,
  };
  const manifestJson = `${JSON.stringify(manifest, null, 2)}\n`;

  if (archive) {
    const files = [
      { path: ARTIFACT_MANIFEST_FILE, data: Buffer.from(manifestJson, "utf8") },
      ...[...stored.entries()].sort(([a], [b]) => comparePaths(a, b)).map(([path, data]) => ({ path, data })),
    ];
    const gzipped = encodeTarGz(files);
    mkdirSync(dirname(bundlePath), { recursive: true });
    try {
      writeFileSync(bundlePath, gzipped, { flag: "wx" });
    } catch (error) {
      if (isEexistError(error)) {
        throw refuse("out-exists", "refusing to overwrite existing output: output archive already exists", OUT_EXISTS_RECOVERY);
      }
      throw error;
    }
    return { bundlePath, manifestPath: `${bundlePath}#${ARTIFACT_MANIFEST_FILE}`, archive: true, manifest };
  }

  mkdirSync(bundlePath, { recursive: true });
  for (const [path, data] of stored) {
    const target = join(bundlePath, ...path.split("/"));
    mkdirSync(dirname(target), { recursive: true });
    writeNewFile(target, data);
  }
  const manifestPath = join(bundlePath, ARTIFACT_MANIFEST_FILE);
  writeNewFile(manifestPath, manifestJson);
  return { bundlePath, manifestPath, archive: false, manifest };
}
