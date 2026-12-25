/**
 * see packages/engine/src/domains/lint/arch-boundary.ts — diff checker for
 * `.mstar/locked-paths.json` test locks and explicit unlock records.
 */
import { lstatSync, readFileSync } from "node:fs";
import { join } from "node:path";
import type { ValidationResult } from "../../kernel/index.js";
import { normalizeRepoPath } from "./arch-boundary.js";

/** Repository-relative location of the locked-paths manifest. */
export const LOCKED_PATHS_FILE = ".mstar/locked-paths.json";

/** Recorded justification allowing a locked path to be modified. */
export type LockedPathUnlockRecord = {
  path: string;
  reason: string;
  actor: string;
  timestamp: string;
};

/** Persisted schema of `.mstar/locked-paths.json`. */
export type LockedPathsManifest = {
  paths: string[];
  reason: string;
  unlocked_records?: LockedPathUnlockRecord[];
};

/** Aggregate outcome of `checkLockedPathsDiff`. */
export type LockedPathsDiffResult = {
  ok: boolean;
  present: boolean;
  violations: (ValidationResult & { path?: string })[];
  markers: string[];
  unlocked: LockedPathUnlockRecord[];
};

function invalidSchema(source: string, detail: string): { ok: false; violation: ValidationResult } {
  return {
    ok: false,
    violation: {
      ok: false,
      severity: "high",
      code: "lint.locked-paths.invalid-schema",
      file: source,
      message: `Invalid locked-paths manifest in ${source}: ${detail}`,
      fix: `Fix ${LOCKED_PATHS_FILE} to match { "paths": string[], "reason": string, "unlocked_records"?: [{ "path": string, "reason": string, "actor": string, "timestamp": string }] } or regenerate it with \`mstar verify lock-tests\`.`,
    },
  };
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

/**
 * Parse and validate `.mstar/locked-paths.json` content. A missing
 * `unlocked_records` field stays valid.
 */
export function parseLockedPathsManifest(
  rawText: string,
  source: string = LOCKED_PATHS_FILE,
): { ok: true; manifest: LockedPathsManifest } | { ok: false; violation: ValidationResult } {
  let parsed: unknown;
  try {
    parsed = JSON.parse(rawText);
  } catch (error) {
    return invalidSchema(source, `malformed JSON (${(error as Error).message})`);
  }

  if (!isPlainObject(parsed)) {
    return invalidSchema(source, "expected a JSON object");
  }

  if (!Array.isArray(parsed.paths)) {
    return invalidSchema(source, 'field "paths" must be an array of non-empty strings');
  }
  const paths: string[] = [];
  for (let i = 0; i < parsed.paths.length; i += 1) {
    const entry = parsed.paths[i];
    if (typeof entry !== "string" || entry.trim() === "" || normalizeRepoPath(entry) === "") {
      return invalidSchema(source, `field "paths[${i}]" must be a non-empty string`);
    }
    paths.push(entry);
  }

  if (typeof parsed.reason !== "string") {
    return invalidSchema(source, 'field "reason" must be a string');
  }

  let unlockedRecords: LockedPathUnlockRecord[] | undefined;
  if (parsed.unlocked_records !== undefined) {
    if (!Array.isArray(parsed.unlocked_records)) {
      return invalidSchema(source, 'field "unlocked_records" must be an array of unlock record objects');
    }
    unlockedRecords = [];
    for (let i = 0; i < parsed.unlocked_records.length; i += 1) {
      const rec = parsed.unlocked_records[i];
      if (!isPlainObject(rec)) {
        return invalidSchema(source, `field "unlocked_records[${i}]" must be an object`);
      }
      if (
        typeof rec.path !== "string" ||
        typeof rec.reason !== "string" ||
        typeof rec.actor !== "string" ||
        typeof rec.timestamp !== "string"
      ) {
        return invalidSchema(
          source,
          `field "unlocked_records[${i}]" must include string fields "path", "reason", "actor", and "timestamp"`,
        );
      }
      unlockedRecords.push({
        path: rec.path,
        reason: rec.reason,
        actor: rec.actor,
        timestamp: rec.timestamp,
      });
    }
  }

  const manifest: LockedPathsManifest = {
    paths,
    reason: parsed.reason,
    ...(unlockedRecords !== undefined ? { unlocked_records: unlockedRecords } : {}),
  };
  return { ok: true, manifest };
}

function recordKey(record: LockedPathUnlockRecord): string {
  return `${normalizeRepoPath(record.path)}\0${record.reason}\0${record.actor}\0${record.timestamp}`;
}

/**
 * Check `changedPaths` against raw `.mstar/locked-paths.json` text. Fails
 * closed when the manifest schema or JSON is invalid.
 */
export function checkLockedPathsDiffManifest(
  rawText: string,
  changedPaths: readonly string[],
  source: string = LOCKED_PATHS_FILE,
): LockedPathsDiffResult {
  const parsed = parseLockedPathsManifest(rawText, source);
  if (!parsed.ok) {
    return { ok: false, present: true, violations: [parsed.violation], markers: [], unlocked: [] };
  }

  const lockEntries = parsed.manifest.paths.map((entry) => normalizeRepoPath(entry));
  const records = parsed.manifest.unlocked_records ?? [];
  const seenChanged = new Set<string>();
  const seenRecords = new Set<string>();
  const violations: (ValidationResult & { path?: string })[] = [];
  const markers: string[] = [];
  const unlocked: LockedPathUnlockRecord[] = [];

  for (const rawChanged of changedPaths) {
    const changed = normalizeRepoPath(rawChanged);
    if (changed === "" || seenChanged.has(changed)) continue;
    seenChanged.add(changed);

    const matchedEntry = lockEntries.find((entry) => changed === entry || changed.startsWith(`${entry}/`));
    if (matchedEntry === undefined) continue;

    const unlockRecord = records.find((record) => {
      if (record.reason.trim() === "" || record.actor.trim() === "" || record.timestamp.trim() === "") {
        return false;
      }
      const recPath = normalizeRepoPath(record.path);
      if (recPath === "") return false;
      return (
        recPath === changed ||
        recPath === matchedEntry ||
        (recPath.startsWith(`${matchedEntry}/`) && changed.startsWith(`${recPath}/`))
      );
    });

    if (unlockRecord !== undefined) {
      const key = recordKey(unlockRecord);
      if (!seenRecords.has(key)) {
        seenRecords.add(key);
        unlocked.push(unlockRecord);
      }
      markers.push(
        `unlocked locked path: ${changed} (reason: ${unlockRecord.reason}, actor: ${unlockRecord.actor}, timestamp: ${unlockRecord.timestamp})`,
      );
      continue;
    }

    violations.push({
      ok: false,
      severity: "high",
      code: "lint.locked-paths.modified",
      file: changed,
      path: changed,
      message: `Locked path "${changed}" was modified (matched lock entry "${matchedEntry}"; lock reason: ${parsed.manifest.reason}) without a valid unlock record.`,
      fix: `mstar verify unlock-tests --paths ${changed} --reason "<why>"`,
    });
  }

  return {
    ok: violations.length === 0,
    present: true,
    violations,
    markers,
    unlocked,
  };
}

/**
 * Check `changedPaths` against `<repoRoot>/.mstar/locked-paths.json`. Passes
 * silently only when the manifest is absent (`ENOENT`), and fails closed on
 * symlinks, non-regular files, unreadable manifests, or invalid schemas.
 */
export function checkLockedPathsDiff(
  repoRoot: string,
  changedPaths: readonly string[],
): LockedPathsDiffResult {
  const manifestPath = join(repoRoot, LOCKED_PATHS_FILE);
  let stats;
  try {
    stats = lstatSync(manifestPath);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") {
      return { ok: true, present: false, violations: [], markers: [], unlocked: [] };
    }
    return {
      ok: false,
      present: true,
      violations: [invalidSchema(LOCKED_PATHS_FILE, `cannot stat manifest (${(error as Error).message})`).violation],
      markers: [],
      unlocked: [],
    };
  }

  if (stats.isSymbolicLink()) {
    return {
      ok: false,
      present: true,
      violations: [invalidSchema(LOCKED_PATHS_FILE, "manifest must be a regular file, not a symbolic link").violation],
      markers: [],
      unlocked: [],
    };
  }

  if (!stats.isFile()) {
    return {
      ok: false,
      present: true,
      violations: [invalidSchema(LOCKED_PATHS_FILE, "manifest must be a regular file").violation],
      markers: [],
      unlocked: [],
    };
  }

  let rawText: string;
  try {
    rawText = readFileSync(manifestPath, "utf8");
  } catch (error) {
    return {
      ok: false,
      present: true,
      violations: [invalidSchema(LOCKED_PATHS_FILE, `cannot read manifest (${(error as Error).message})`).violation],
      markers: [],
      unlocked: [],
    };
  }

  return checkLockedPathsDiffManifest(rawText, changedPaths, LOCKED_PATHS_FILE);
}
