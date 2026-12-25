import { existsSync, lstatSync, mkdirSync, readFileSync, statSync } from "node:fs";
import { basename, dirname, isAbsolute, join, relative, resolve, sep } from "node:path";
import { gitOutput } from "../../kernel/git-probe.js";
import { MAX_STATUS_CONTENT_LENGTH } from "./gates.js";
import { SymlinkResolutionError, landedPathOf } from "./host-gate-paths.js";
import {
  VerificationError,
  isSameOrInsideDir,
  normalizeForBoundaryCompare,
  resolveLockHarnessRoot,
  withExclusiveFileLock,
  writeFileAtomic,
} from "./verification-shared.js";

export const LOCKED_PATHS_MANIFEST_REL = ".mstar/locked-paths.json";

export type LockedPathUnlockRecord = {
  path: string;
  reason: string;
  actor: string;
  timestamp: string;
};

export type LockedPathsManifest = {
  paths: string[];
  reason?: string;
  unlocked_records?: LockedPathUnlockRecord[];
};

export type LockVerificationTestsInput = {
  harnessRoot: string;
  paths: string[];
  reason?: string;
  cwd?: string;
};

export type LockVerificationTestsResult = {
  manifest_path: string;
  manifest: LockedPathsManifest;
  added: string[];
  already_locked: string[];
  repo_root: string;
};

export type UnlockVerificationTestsInput = {
  harnessRoot: string;
  paths?: string[];
  all?: boolean;
  reason: string;
  actor?: string;
  cwd?: string;
};

export type UnlockVerificationTestsResult = {
  manifest_path: string;
  manifest: LockedPathsManifest;
  unlocked: string[];
  not_locked: string[];
  repo_root: string;
};

const UNLOCK_RECORD_FIELDS = ["path", "reason", "actor", "timestamp"] as const;
const LOCK_DEFAULT_REASON = "locked acceptance contract";
const UNLOCK_USAGE_HINT = 'mstar verify unlock-tests --paths <path> --reason "<why>"';
const MANIFEST_REPAIR_HINT = `Repair or remove ${LOCKED_PATHS_MANIFEST_REL} (or run ${UNLOCK_USAGE_HINT} once valid).`;

function resolveLockRepoRoot(resolvedHarness: string, cwd?: string): { repoRoot: string; canonicalRepoRoot: string } {
  const harnessParent = dirname(resolvedHarness);
  let repoRoot = harnessParent;
  if (basename(resolvedHarness) !== ".mstar") {
    const probeDir = cwd !== undefined && cwd.trim() !== "" ? resolve(cwd) : harnessParent;
    try {
      const out = gitOutput(probeDir, ["rev-parse", "--show-toplevel"]);
      const toplevel = out?.toString("utf8").trim() ?? "";
      if (toplevel !== "") repoRoot = resolve(toplevel);
    } catch {
      repoRoot = harnessParent;
    }
  }
  let canonicalRepoRoot: string;
  try {
    canonicalRepoRoot = landedPathOf(repoRoot);
  } catch (error) {
    if (error instanceof SymlinkResolutionError) {
      throw new VerificationError("verify.invalid-input", `Repository root symlink resolution failed: ${error.message}`, {
        repo_root: repoRoot,
      });
    }
    throw error;
  }
  return { repoRoot, canonicalRepoRoot };
}

function hasParentTraversalSegment(rawPath: string): boolean {
  return rawPath.replace(/\\/g, "/").split("/").includes("..");
}

function hasTrailingSeparator(rawPath: string): boolean {
  return rawPath.endsWith("/") || (sep !== "/" && rawPath.endsWith(sep));
}

function normalizeLockedRepoPath(
  rawInput: string,
  repoRoot: string,
  canonicalRepoRoot: string,
  field: string,
): string {
  if (typeof rawInput !== "string" || rawInput.trim() === "") {
    throw new VerificationError("verify.invalid-input", `${field} entries must be non-empty paths.`, {
      field,
      value: rawInput,
    });
  }
  const trimmed = rawInput.trim();
  const trailingSlash = hasTrailingSeparator(trimmed);
  if (hasParentTraversalSegment(trimmed)) {
    throw new VerificationError(
      "verify.invalid-input",
      `Path "${trimmed}" contains parent traversal (..) and cannot be locked or unlocked.`,
      { field, path: trimmed, repo_root: repoRoot },
    );
  }

  const absPath = resolve(isAbsolute(trimmed) ? trimmed : join(repoRoot, trimmed));
  const insideRepoRoot = isSameOrInsideDir(absPath, repoRoot);
  const insideCanonicalRoot = isSameOrInsideDir(absPath, canonicalRepoRoot);
  if (!insideRepoRoot && !insideCanonicalRoot) {
    throw new VerificationError(
      "verify.invalid-input",
      `Path "${trimmed}" resolves outside repository root ${repoRoot}.`,
      { field, path: trimmed, resolved_path: absPath, repo_root: repoRoot },
    );
  }

  let canonicalTarget: string;
  try {
    canonicalTarget = landedPathOf(absPath);
  } catch (error) {
    if (error instanceof SymlinkResolutionError) {
      throw new VerificationError(
        "verify.invalid-input",
        `Path "${trimmed}" failed symlink resolution: ${error.message}`,
        { field, path: trimmed, resolved_path: absPath },
      );
    }
    throw error;
  }

  if (!isSameOrInsideDir(canonicalTarget, canonicalRepoRoot)) {
    throw new VerificationError(
      "verify.invalid-input",
      `Path "${trimmed}" resolves via symlink outside repository root ${repoRoot} (${canonicalTarget}).`,
      { field, path: trimmed, resolved_path: canonicalTarget, repo_root: repoRoot },
    );
  }

  const lexicalBase = insideRepoRoot ? repoRoot : canonicalRepoRoot;
  const rel = relative(lexicalBase, absPath).split(sep).join("/").replace(/\/+$/, "");
  if (rel === "" || rel === ".") {
    throw new VerificationError(
      "verify.invalid-input",
      `Path "${trimmed}" refers to the repository root itself; specify file or subdirectory paths.`,
      { field, path: trimmed, repo_root: repoRoot },
    );
  }
  return trailingSlash ? `${rel}/` : rel;
}

function lockMatchKey(normalizedPath: string): string {
  return normalizeForBoundaryCompare(normalizedPath.replace(/\/+$/, ""));
}

export type ValidateLockedPathsManifestResult =
  | { ok: true; paths: string[]; reason: string; unlocked_records?: LockedPathUnlockRecord[] }
  | { ok: false; detail: string };

/** Validate the parsed shape of .mstar/locked-paths.json for runtime helpers and host write gates. */
export function validateLockedPathsManifestObject(parsed: unknown): ValidateLockedPathsManifestResult {
  if (typeof parsed !== "object" || parsed === null || Array.isArray(parsed)) {
    return { ok: false, detail: "manifest root must be a JSON object" };
  }
  const record = parsed as Record<string, unknown>;
  if (!Array.isArray(record.paths)) {
    return { ok: false, detail: "manifest field paths must be an array of non-empty strings" };
  }
  const paths: string[] = [];
  for (const item of record.paths) {
    if (typeof item !== "string" || item.trim() === "") {
      return { ok: false, detail: "every entry in paths must be a non-empty string" };
    }
    paths.push(item.trim());
  }
  let reason = "";
  if (record.reason !== undefined) {
    if (typeof record.reason !== "string") {
      return { ok: false, detail: "manifest field reason must be a string when provided" };
    }
    reason = record.reason;
  }
  let unlockedRecords: LockedPathUnlockRecord[] | undefined;
  if (record.unlocked_records !== undefined) {
    if (!Array.isArray(record.unlocked_records)) {
      return { ok: false, detail: "manifest field unlocked_records must be an array when provided" };
    }
    unlockedRecords = [];
    for (const entry of record.unlocked_records) {
      if (typeof entry !== "object" || entry === null || Array.isArray(entry)) {
        return { ok: false, detail: "every entry in unlocked_records must be a JSON object" };
      }
      const item = entry as Record<string, unknown>;
      for (const field of UNLOCK_RECORD_FIELDS) {
        if (typeof item[field] !== "string" || item[field].trim() === "") {
          return {
            ok: false,
            detail: `every entry in unlocked_records must have a non-empty string field ${field}`,
          };
        }
      }
      unlockedRecords.push({
        path: (item.path as string).trim(),
        reason: (item.reason as string).trim(),
        actor: (item.actor as string).trim(),
        timestamp: (item.timestamp as string).trim(),
      });
    }
  }
  return {
    ok: true,
    paths,
    reason,
    ...(unlockedRecords === undefined ? {} : { unlocked_records: unlockedRecords }),
  };
}

function validateLockedPathsManifest(parsed: unknown, manifestPath: string): LockedPathsManifest {
  const result = validateLockedPathsManifestObject(parsed);
  if (!result.ok) {
    throw new VerificationError(
      "verify.invalid-input",
      `${LOCKED_PATHS_MANIFEST_REL} is invalid (${result.detail}). ${MANIFEST_REPAIR_HINT}`,
      { manifest_path: manifestPath, detail: result.detail },
    );
  }
  const hasReason =
    typeof parsed === "object" &&
    parsed !== null &&
    !Array.isArray(parsed) &&
    (parsed as Record<string, unknown>).reason !== undefined;
  return {
    paths: result.paths,
    ...(hasReason ? { reason: result.reason } : {}),
    ...(result.unlocked_records === undefined ? {} : { unlocked_records: result.unlocked_records }),
  };
}

function readLockedPathsManifest(manifestPath: string): LockedPathsManifest | null {
  let lst;
  try {
    lst = lstatSync(manifestPath);
  } catch (error) {
    const code = (error as NodeJS.ErrnoException)?.code;
    if (code === "ENOENT" || code === "ENOTDIR") return null;
    throw new VerificationError(
      "verify.invalid-input",
      `${LOCKED_PATHS_MANIFEST_REL} could not be accessed (${(error as Error).message}). ${MANIFEST_REPAIR_HINT}`,
      { manifest_path: manifestPath },
    );
  }
  if (lst.isSymbolicLink()) {
    throw new VerificationError(
      "verify.invalid-input",
      `${LOCKED_PATHS_MANIFEST_REL} must not be a symlink. ${MANIFEST_REPAIR_HINT}`,
      { manifest_path: manifestPath },
    );
  }

  let raw: string;
  try {
    const st = statSync(manifestPath);
    if (!st.isFile()) {
      throw new VerificationError(
        "verify.invalid-input",
        `${LOCKED_PATHS_MANIFEST_REL} is not a regular file. ${MANIFEST_REPAIR_HINT}`,
        { manifest_path: manifestPath },
      );
    }
    if (st.size > MAX_STATUS_CONTENT_LENGTH) {
      throw new VerificationError(
        "verify.invalid-input",
        `${LOCKED_PATHS_MANIFEST_REL} exceeds ${MAX_STATUS_CONTENT_LENGTH}-byte size limit. ${MANIFEST_REPAIR_HINT}`,
        { manifest_path: manifestPath, size: st.size, limit: MAX_STATUS_CONTENT_LENGTH },
      );
    }
    raw = readFileSync(manifestPath, "utf8");
  } catch (error) {
    if (error instanceof VerificationError) throw error;
    throw new VerificationError(
      "verify.invalid-input",
      `${LOCKED_PATHS_MANIFEST_REL} could not be read (${(error as Error).message}). ${MANIFEST_REPAIR_HINT}`,
      { manifest_path: manifestPath },
    );
  }

  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch (error) {
    throw new VerificationError(
      "verify.invalid-input",
      `${LOCKED_PATHS_MANIFEST_REL} is not valid JSON (${(error as Error).message}). ${MANIFEST_REPAIR_HINT}`,
      { manifest_path: manifestPath },
    );
  }
  return validateLockedPathsManifest(parsed, manifestPath);
}

function writeLockedPathsManifestAtomic(manifestPath: string, manifest: LockedPathsManifest): void {
  const serialized = `${JSON.stringify(manifest, null, 2)}\n`;
  const byteLength = Buffer.byteLength(serialized, "utf8");
  if (byteLength > MAX_STATUS_CONTENT_LENGTH) {
    throw new VerificationError(
      "verify.invalid-input",
      `${LOCKED_PATHS_MANIFEST_REL} would be ${byteLength} bytes, exceeding the ${MAX_STATUS_CONTENT_LENGTH}-byte size limit. ` +
        "Prune old unlocked_records entries or reduce locked paths; the existing manifest was left unchanged.",
      { manifest_path: manifestPath, size: byteLength, limit: MAX_STATUS_CONTENT_LENGTH },
    );
  }
  mkdirSync(dirname(manifestPath), { recursive: true });
  writeFileAtomic(manifestPath, serialized);
}

function assertWriteGateDiscoverableHarness(resolvedHarness: string): void {
  if (basename(resolvedHarness).toLowerCase() === ".mstar") return;
  throw new VerificationError(
    "verify.invalid-input",
    `Tamper-lock manifests must live inside a .mstar directory (${LOCKED_PATHS_MANIFEST_REL}) so hooks/mstar-write-gate.mjs enforces them; got ${resolvedHarness}. ` +
      "Pass --harness <repo>/.mstar (or omit --harness to use the default control root).",
    { field: "harnessRoot", harness_root: resolvedHarness, expected_path: LOCKED_PATHS_MANIFEST_REL },
  );
}

/** Add one or more repo-contained paths to <harnessRoot>/locked-paths.json atomically. */
export function lockVerificationTests(input: LockVerificationTestsInput): LockVerificationTestsResult {
  const resolvedHarness = resolveLockHarnessRoot(input.harnessRoot);
  assertWriteGateDiscoverableHarness(resolvedHarness);
  if (!Array.isArray(input.paths) || input.paths.length === 0) {
    throw new VerificationError(
      "verify.invalid-input",
      'Provide at least one path to lock. Run: mstar verify lock-tests --paths <p1,p2,...> --reason "<why>"',
      { field: "paths" },
    );
  }
  const { repoRoot, canonicalRepoRoot } = resolveLockRepoRoot(resolvedHarness, input.cwd);
  const normalizedRequested = input.paths.map((entry) =>
    normalizeLockedRepoPath(entry, repoRoot, canonicalRepoRoot, "paths"),
  );

  const manifestPath = resolve(resolvedHarness, "locked-paths.json");
  const lockPath = join(resolvedHarness, ".locked-paths.lock");
  mkdirSync(resolvedHarness, { recursive: true });
  return withExclusiveFileLock(
    lockPath,
    "Lock manifest is locked by another writer. Retry after the concurrent mstar verify lock/unlock command finishes.",
    { manifest_path: manifestPath },
    () => {
      const existing = readLockedPathsManifest(manifestPath);
      const existingPaths = existing?.paths ?? [];
      const existingKeys = new Set<string>(existingPaths.map((entry) => lockMatchKey(entry)));
      const merged: string[] = [...existingPaths];
      const seenRequestedKeys = new Set<string>();
      const added: string[] = [];
      const alreadyLocked: string[] = [];

      for (const relPath of normalizedRequested) {
        const key = lockMatchKey(relPath);
        if (seenRequestedKeys.has(key)) continue;
        seenRequestedKeys.add(key);
        if (existingKeys.has(key)) {
          alreadyLocked.push(relPath);
        } else {
          existingKeys.add(key);
          merged.push(relPath);
          added.push(relPath);
        }
      }

      const trimmedReason = input.reason === undefined ? "" : input.reason.trim();
      const existingReason = existing?.reason === undefined ? "" : existing.reason.trim();
      const reason =
        trimmedReason !== "" ? trimmedReason : existingReason !== "" ? existingReason : LOCK_DEFAULT_REASON;

      const manifest: LockedPathsManifest = {
        paths: merged.sort(),
        reason,
        ...(existing?.unlocked_records === undefined ? {} : { unlocked_records: existing.unlocked_records }),
      };

      writeLockedPathsManifestAtomic(manifestPath, manifest);

      return {
        manifest_path: manifestPath,
        manifest,
        added,
        already_locked: alreadyLocked,
        repo_root: repoRoot,
      };
    },
  );
}

/** Remove locked paths from <harnessRoot>/locked-paths.json and append unlock audit records. */
export function unlockVerificationTests(input: UnlockVerificationTestsInput): UnlockVerificationTestsResult {
  const resolvedHarness = resolveLockHarnessRoot(input.harnessRoot);
  assertWriteGateDiscoverableHarness(resolvedHarness);
  const trimmedReason = typeof input.reason === "string" ? input.reason.trim() : "";
  if (trimmedReason === "") {
    throw new VerificationError(
      "verify.invalid-input",
      `Unlocking verification tests requires a non-empty reason. Run: ${UNLOCK_USAGE_HINT}`,
      { field: "reason" },
    );
  }

  const unlockAll = input.all === true;
  const rawPaths = input.paths ?? [];
  if (!Array.isArray(rawPaths)) {
    throw new VerificationError(
      "verify.invalid-input",
      `paths must be an array of strings. Run: ${UNLOCK_USAGE_HINT}`,
      { field: "paths" },
    );
  }
  if (!unlockAll && rawPaths.length === 0) {
    throw new VerificationError(
      "verify.invalid-input",
      `Specify --paths <p1,p2,...> or --all to unlock verification tests. Run: ${UNLOCK_USAGE_HINT}`,
      { field: "paths" },
    );
  }

  const { repoRoot, canonicalRepoRoot } = resolveLockRepoRoot(resolvedHarness, input.cwd);
  const normalizedTargets = unlockAll
    ? []
    : rawPaths.map((entry) => normalizeLockedRepoPath(entry, repoRoot, canonicalRepoRoot, "paths"));
  const manifestPath = resolve(resolvedHarness, "locked-paths.json");
  if (!existsSync(resolvedHarness)) {
    throw new VerificationError(
      "verify.invalid-input",
      `No lock manifest exists at ${manifestPath}; nothing to unlock.`,
      { manifest_path: manifestPath },
    );
  }
  const lockPath = join(resolvedHarness, ".locked-paths.lock");
  return withExclusiveFileLock(
    lockPath,
    "Lock manifest is locked by another writer. Retry after the concurrent mstar verify lock/unlock command finishes.",
    { manifest_path: manifestPath },
    () => {
      const existing = readLockedPathsManifest(manifestPath);
      if (existing === null) {
        throw new VerificationError(
          "verify.invalid-input",
          `No lock manifest exists at ${manifestPath}; nothing to unlock.`,
          { manifest_path: manifestPath },
        );
      }

      let remaining: string[];
      const unlocked: string[] = [];
      const notLocked: string[] = [];

      if (unlockAll) {
        unlocked.push(...existing.paths);
        remaining = [];
      } else {
        const requestedKeys = new Set<string>();
        const uniqueTargets: Array<{ rel: string; key: string }> = [];
        for (const rel of normalizedTargets) {
          const key = lockMatchKey(rel);
          if (requestedKeys.has(key)) continue;
          requestedKeys.add(key);
          uniqueTargets.push({ rel, key });
        }

        const matchedKeys = new Set<string>();
        remaining = [];
        for (const existingEntry of existing.paths) {
          const key = lockMatchKey(existingEntry);
          if (requestedKeys.has(key)) {
            matchedKeys.add(key);
            unlocked.push(existingEntry);
          } else {
            remaining.push(existingEntry);
          }
        }
        for (const target of uniqueTargets) {
          if (!matchedKeys.has(target.key)) {
            notLocked.push(target.rel);
          }
        }
      }

      const actor =
        (typeof input.actor === "string" ? input.actor.trim() : "") ||
        process.env.MSTAR_ACTOR?.trim() ||
        process.env.MSTAR_HOST_SESSION_ID?.trim() ||
        "operator";
      const timestamp = new Date().toISOString();
      const nextRecords: LockedPathUnlockRecord[] = [
        ...(existing.unlocked_records ?? []),
        ...unlocked.map((entry) => ({ path: entry, reason: trimmedReason, actor, timestamp })),
      ];

      const manifest: LockedPathsManifest = {
        paths: remaining,
        ...(existing.reason === undefined ? {} : { reason: existing.reason }),
        ...(nextRecords.length > 0 || existing.unlocked_records !== undefined
          ? { unlocked_records: nextRecords }
          : {}),
      };

      writeLockedPathsManifestAtomic(manifestPath, manifest);

      return {
        manifest_path: manifestPath,
        manifest,
        unlocked,
        not_locked: notLocked,
        repo_root: repoRoot,
      };
    },
  );
}
