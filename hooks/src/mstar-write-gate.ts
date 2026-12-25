// Morning Star harness — ZCode PreToolUse(Write|Edit) coordination-write gate.
// Engine-backed Gate 1 for the ZCode host: blocks hard-enforced writes to the
// two v3 harness coordination documents (root status.json, workflow
// snapshots) through the shared `evaluateHostWriteGate` from
// `@mstar-harness/engine/workflow`, inlined into this file at build (see
// scripts/build-zcode-hooks.ts).
//
// Authority paths (issue-governance cutover G4b) are decided
// BEFORE the document path and are NOT governed by `enforcement: hard`
// (authority invariant, not document validity — omp/OpenCode refuse the same
// classes unconditionally): a `{HARNESS_DIR}/store.db` (`-wal`/`-shm`)
// write is refused (`store.direct-write-refused`). Nothing is acquired for a
// write that is not store-backed: the store is only touched from the
// execution authority route.
//
// Both authority decisions are made on the path a write really LANDS on
// (S-G4b-03): the caller's path first, then its canonical (symlink-resolved)
// form, so an alias outside the harness tree that resolves to a harness-root
// `store.db` is refused like the file itself.
// Every authority decision is canonicalized that way (the S4 execution route
// below included) — only the DOCUMENT classification stays textual, and every
// non-authority target behaves exactly as before.
//
// Plan S4 adds the EXECUTION authority's retired persistence route (primary
// spec §4.3/§5) to the same unconditional class: a root `status.json` or
// `workflows/<id>/snapshot.json` write is refused
// `execution.direct-write-refused` while the control harness's execution
// authority is ACTIVE — valid JSON or not, hard or soft — and refused
// fail-closed (`store.authority-unavailable`) when that authority exists and
// cannot be read. This decision runs on the path the write LANDS on AND on both
// distinct harness roots, so a symlink alias of a retired document is refused
// like the document itself and an alias pointing INTO another harness's retired
// document is refused with that harness's verdict (the old protected artifact
// paths keep their canonical target checks even though the new authority refuses
// writing them). A harness with no store keeps the unchanged document lint.
//
// Block dialect (contract D4): exit code 2 with the reason on STDERR — ZCode
// parses hook stdout under a strict schema where any extra key silently
// discards the deny (invisible fail-open); the exit-code channel has no
// schema to violate. Stdout stays empty in every case. Pass is exit 0 with
// no output. Soft mode stays a SILENT pass (omp Gate-1 parity).
//
// Fail-open everywhere except deliberate hard-mode blocks (contract D5):
// unparseable stdin, missing fields, unknown tools, unreadable fs, oversized
// content, and any unexpected internal error exit 0 without output. Invalid
// JSON in write content is NOT a silent pass — it is a `status.invalid-json`
// violation that can block under hard enforcement. The whole gate body is
// wrapped in a catch-all so the hook never wedges a session.
//
// Opt out for a session with MSTAR_WRITE_GATE=off (checked first, mirroring
// MSTAR_BRANCH_GUARD=off in git-guard.mjs). Source-side literals stay pure
// ASCII (lint-ascii-literals covers hooks/src) — bun build re-normalizes
// \uXXXX string escapes to raw UTF-8 in the bundle, and the hook executes
// under node, which decodes them correctly (bundle smoke renders the case).

import { execFileSync } from "node:child_process";
import { lstatSync, readFileSync, realpathSync, statSync, writeSync } from "node:fs";
import { basename, delimiter, dirname, isAbsolute, join, relative, resolve, sep } from "node:path";
import {
  canonicalizePath as canonicalizeExistingPath,
  cleanGitEnv,
  displaySafe,
  readStdinJson,
  resolveGitToplevel,
} from "./_shared";
import {
  EXECUTION_DIRECT_WRITE_CODE,
  MAX_STATUS_CONTENT_LENGTH,
  PRE_ACTIVATION_CODES,
  STORE_AUTHORITY_UNAVAILABLE_CODE,
  STORE_DIRECT_WRITE_CODE,
  SymlinkResolutionError,
  caseFoldedDocKind,
  evaluateHostWriteGate,
  formatStatusWriteBlockReason,
  harnessDocKindOfTarget,
  landedPathOf,
  resolveRepoEnforcement,
  validateLockedPathsManifestObject,
  validateStatusWriteDoc,
  violationLine,
  type ExecutionWriteRoute,
  type HostWriteGateDecision,
} from "@mstar-harness/engine/workflow";
import { resolveExecutionReadRoute } from "@mstar-harness/engine/application";
import type { ValidationResult } from "@mstar-harness/engine/kernel";
import { emitHookStatus } from "./rex-status.mjs";

const SKILL_POINTER = "skill: mstar-artifacts/references/status-and-residuals.md";
const ENFORCEMENT_LINE =
  "Enforcement: hard \u2014 this repo opts in via .mstarc/compass; disable for this session with MSTAR_WRITE_GATE=off.";
const AUTHORITY_LINE =
  "Authority invariant (not the enforcement flag) \u2014 harness authority state is not hand-writable; disable for this session with MSTAR_WRITE_GATE=off.";
const TAMPER_LOCK_CODE = "write.tamper-lock";
const TAMPER_LOCK_MANIFEST_INVALID_CODE = "write.tamper-lock.manifest-invalid";
const TAMPER_LOCK_SKILL_POINTER = "skill: mstar-phase-gates/references/execute-gates.md";
const TAMPER_LOCK_MANIFEST_REL = ".mstar/locked-paths.json";
const TAMPER_LOCK_MANIFEST_FIX =
  "repair or remove .mstar/locked-paths.json outside the implementation turn, or set MSTAR_WRITE_GATE=off";
const TAMPER_LOCK_RECOVERY_LINE =
  "Tamper-lock active: unlock with `mstar verify unlock-tests --paths <path> --reason \"<why>\"`, clear MSTAR_LOCKED_PATHS if env-locked, or disable for this session with MSTAR_WRITE_GATE=off.";
const TAMPER_LOCK_MANIFEST_RECOVERY_LINE =
  "Tamper-lock fail-closed: repair or remove .mstar/locked-paths.json outside the implementation turn (or unlock via `mstar verify unlock-tests --paths <path> --reason \"<why>\"` once valid), or disable for this session with MSTAR_WRITE_GATE=off.";
const CASE_INSENSITIVE_FS = process.platform === "darwin" || process.platform === "win32";

// ---------------------------------------------------------------------------
// G4b — authority paths (store.db + retired coordination documents)
// see docs/specs/architecture/store-authority.md
// ---------------------------------------------------------------------------

/** The refusal codes that keep the authority-invariant stderr dialect even
 * when the shared gate found them on a landed (non-textual) document.
 * see docs/specs/architecture/store-authority.md */
const AUTHORITY_DECISION_CODES = new Set([
  STORE_DIRECT_WRITE_CODE,
  EXECUTION_DIRECT_WRITE_CODE,
  STORE_AUTHORITY_UNAVAILABLE_CODE,
  "write.symlink-resolution-refused",
]);

/** Stable code + message of a thrown refusal (engine `StoreError` /
 * `StoreReadError` carry `code`; anything else is reported as itself). */
function refusalOf(error: unknown): { code: string; message: string } {
  const message = error instanceof Error ? error.message : String(error);
  const code =
    typeof error === "object" && error !== null && "code" in error && typeof error.code === "string"
      ? error.code
      : "";
  return { code: code === "" ? "store.authority-unreadable" : code, message };
}

/** One authority refusal as the contract's violation line (same
 * `[severity] code: message (fix: …)` + skill-pointer dialect as the engine
 * violations — only the third stderr line differs, naming the authority
 * invariant instead of `enforcement: hard`). */
function authorityViolation(code: string, message: string): ValidationResult {
  return { ok: false, severity: "high", code, message };
}

function storeDirectWriteRefusal(targetPath: string): ValidationResult {
  return authorityViolation(
    STORE_DIRECT_WRITE_CODE,
    `${targetPath} is the execution store database and is owned by the runtime \u2014 a direct hand write ` +
      "is refused (the schema and its WAL are managed in-process). Schema changes go through `mstar store " +
      "init|upgrade`, workflow/plan state through the public `mstar` verbs",
  );
}

/**
 * §5 (plan S4): resolve the control harness's execution authority before
 * allowing a coordination-document write. The write is vetoed only while the
 * authority is ACTIVE; a pre-activation harness (`store.not-initialized`,
 * `store.not-active`) keeps the compass-governed document lint
 * (`PRE_ACTIVATION_CODES`). Any other refusal leaves the authority state
 * UNKNOWN and fails closed; no file-route fallback is supported.
 */
async function readExecutionWriteRoute(harnessDir: string): Promise<ExecutionWriteRoute> {
  try {
    await resolveExecutionReadRoute({ harnessDir });
    return { kind: "active" };
  } catch (error) {
    const refusal = refusalOf(error);
    return PRE_ACTIVATION_CODES.includes(refusal.code)
      ? { kind: "pre-activation" }
      : { kind: "unavailable", ...refusal };
  }
}

function blockAuthorityWrite(
  toolName: string,
  display: string,
  violations: ValidationResult[],
): never {
  emitHookStatus({ state: "blocked", kind: "permission" });
  writeSync(2, `[Morning Star write gate] blocked ${toolName} to ${display}\n`);
  for (const violation of violations) {
    writeSync(2, `${violationLine(violation)} (${SKILL_POINTER})\n`);
  }
  writeSync(2, `${AUTHORITY_LINE}\n`);
  process.exit(2);
}

function blockDocumentWrite(
  toolName: string,
  display: string,
  violations: ValidationResult[],
): never {
  emitHookStatus({ state: "blocked", kind: "permission" });
  writeSync(2, `[Morning Star write gate] blocked ${toolName} to ${display}\n`);
  writeSync(2, `${formatStatusWriteBlockReason(violations, SKILL_POINTER)}\n`);
  writeSync(2, `${ENFORCEMENT_LINE}\n`);
  process.exit(2);
}

// see skills/mstar-phase-gates/references/execute-gates.md
interface TamperLockEntry {
  matchKey: string;
  dirPrefix: string | null;
  reason: string;
}

type ManifestLockResult =
  | { kind: "absent" }
  | { kind: "invalid"; detail: string }
  | { kind: "valid"; paths: string[]; reason: string; manifestPath: string };

type TamperLockConfig =
  | { kind: "inactive" }
  | { kind: "invalid-manifest"; detail: string }
  | { kind: "symlink-refused"; code: string; message: string }
  | { kind: "active"; entries: TamperLockEntry[] };

function comparisonKey(canonicalPath: string): string {
  return CASE_INSENSITIVE_FS ? canonicalPath.toLowerCase() : canonicalPath;
}

function errnoCodeOf(error: unknown): string {
  return typeof error === "object" && error !== null && "code" in error && typeof error.code === "string"
    ? error.code
    : "";
}

function tryRealpathDir(dirPath: string): string | null {
  try {
    const real = realpathSync(dirPath);
    return statSync(real).isDirectory() ? real : null;
  } catch {
    return null;
  }
}

function nearestExistingCanonicalDir(dirPath: string): string | null {
  let current = resolve(dirPath);
  for (;;) {
    const real = tryRealpathDir(current);
    if (real !== null) return real;
    const parent = dirname(current);
    if (parent === current) return null;
    current = parent;
  }
}

function hasManifestEntry(dir: string): boolean {
  try {
    lstatSync(join(dir, ".mstar", "locked-paths.json"));
    return true;
  } catch (error) {
    const code = errnoCodeOf(error);
    return code !== "ENOENT" && code !== "ENOTDIR";
  }
}

function hasLinkedGitFile(dir: string): boolean {
  try {
    return lstatSync(join(dir, ".git")).isFile();
  } catch {
    return false;
  }
}

interface AncestorLockHint {
  ancestorManifest: string | null;
  hasLinkedGit: boolean;
}

function scanAncestorLockHints(startDir: string): AncestorLockHint {
  let current = resolve(startDir);
  let ancestorManifest: string | null = null;
  let hasLinkedGit = false;
  for (;;) {
    if (ancestorManifest === null && hasManifestEntry(current)) {
      ancestorManifest = current;
    }
    if (!hasLinkedGit && hasLinkedGitFile(current)) {
      hasLinkedGit = true;
    }
    if (ancestorManifest !== null && hasLinkedGit) break;
    const parent = dirname(current);
    if (parent === current) break;
    current = parent;
  }
  return { ancestorManifest, hasLinkedGit };
}

const GIT_COMMON_DIR_TIMEOUT_MS = 2000;

interface TamperLockSource {
  manifestRoot: string;
  checkoutRoots: string[];
}

interface ResolvedManifestSources {
  activeRoot: string | null;
  sources: TamperLockSource[];
}

interface TamperLockCaches {
  resolved: Map<string, ResolvedManifestSources>;
  toplevel: Map<string, string | null>;
  mainRoot: Map<string, string | null>;
  manifest: Map<string, ManifestLockResult>;
  config: Map<string, TamperLockConfig>;
}

function resolveMainWorktreeRoot(dir: string): string | null {
  try {
    const raw = execFileSync("git", ["-C", dir, "rev-parse", "--git-common-dir"], {
      env: cleanGitEnv(),
      encoding: "utf8",
      stdio: ["ignore", "pipe", "ignore"],
      timeout: GIT_COMMON_DIR_TIMEOUT_MS,
    }).trim();
    if (raw === "") return null;
    const commonDir = resolve(dir, raw);
    if (basename(commonDir) !== ".git") return null;
    return canonicalizeExistingPath(dirname(commonDir));
  } catch {
    return null;
  }
}

function resolveGitToplevelCached(existingDir: string, cache: Map<string, string | null>): string | null {
  const key = comparisonKey(existingDir);
  if (cache.has(key)) return cache.get(key)!;
  const resolvedRoot = resolveGitToplevel(existingDir);
  cache.set(key, resolvedRoot);
  return resolvedRoot;
}

function resolveMainWorktreeRootCached(existingDir: string, cache: Map<string, string | null>): string | null {
  const key = comparisonKey(existingDir);
  if (cache.has(key)) return cache.get(key)!;
  const resolvedRoot = resolveMainWorktreeRoot(existingDir);
  cache.set(key, resolvedRoot);
  return resolvedRoot;
}

function resolveManifestSourcesForDir(
  dir: string,
  caches: TamperLockCaches,
): ResolvedManifestSources {
  const existingDir = nearestExistingCanonicalDir(dir);
  if (existingDir === null) return { activeRoot: null, sources: [] };
  const dirKey = comparisonKey(existingDir);
  const cached = caches.resolved.get(dirKey);
  if (cached !== undefined) return cached;

  const { ancestorManifest, hasLinkedGit } = scanAncestorLockHints(existingDir);
  if (ancestorManifest === null && !hasLinkedGit) {
    const empty: ResolvedManifestSources = { activeRoot: null, sources: [] };
    caches.resolved.set(dirKey, empty);
    return empty;
  }

  const toplevel = resolveGitToplevelCached(existingDir, caches.toplevel);
  const mainRoot = toplevel !== null && hasLinkedGit
    ? resolveMainWorktreeRootCached(existingDir, caches.mainRoot)
    : null;
  const sources: TamperLockSource[] = [];

  if (toplevel !== null) {
    const canonicalToplevel = canonicalizeExistingPath(toplevel);
    const canonicalMainRoot = mainRoot !== null ? canonicalizeExistingPath(mainRoot) : null;
    const isLinkedWorktree =
      canonicalMainRoot !== null && comparisonKey(canonicalMainRoot) !== comparisonKey(canonicalToplevel);

    if (hasManifestEntry(toplevel)) {
      sources.push({ manifestRoot: toplevel, checkoutRoots: [toplevel] });
    } else if (!isLinkedWorktree && ancestorManifest !== null) {
      sources.push({ manifestRoot: ancestorManifest, checkoutRoots: [ancestorManifest] });
    }

    if (isLinkedWorktree && mainRoot !== null && hasManifestEntry(mainRoot)) {
      sources.push({ manifestRoot: mainRoot, checkoutRoots: [toplevel, mainRoot] });
    }
    const result: ResolvedManifestSources = { activeRoot: toplevel, sources };
    caches.resolved.set(dirKey, result);
    return result;
  }

  if (ancestorManifest === null) {
    const empty: ResolvedManifestSources = { activeRoot: null, sources: [] };
    caches.resolved.set(dirKey, empty);
    return empty;
  }
  sources.push({ manifestRoot: ancestorManifest, checkoutRoots: [ancestorManifest] });
  const result: ResolvedManifestSources = { activeRoot: ancestorManifest, sources };
  caches.resolved.set(dirKey, result);
  return result;
}

function tamperLockSourceKey(source: TamperLockSource): string {
  const manifestKey = comparisonKey(canonicalizeExistingPath(source.manifestRoot));
  const checkoutKeys = source.checkoutRoots
    .map((root) => comparisonKey(canonicalizeExistingPath(root)))
    .join("|");
  return `${manifestKey}::${checkoutKeys}`;
}

function isInsideRelative(rel: string): boolean {
  return rel !== "" && rel !== ".." && !rel.startsWith(`..${sep}`) && !rel.startsWith("../") && !isAbsolute(rel);
}

function displayTargetInRoot(targetPath: string, checkoutRoot: string, canonicalCheckoutRoot: string): string {
  const directRel = relative(checkoutRoot, targetPath);
  if (isInsideRelative(directRel)) return displaySafe(directRel);
  const canonicalRel = relative(canonicalCheckoutRoot, targetPath);
  if (isInsideRelative(canonicalRel)) return displaySafe(canonicalRel);
  const parentCanonical = canonicalizeExistingPath(dirname(targetPath));
  const viaParentRel = relative(canonicalCheckoutRoot, join(parentCanonical, basename(targetPath)));
  if (isInsideRelative(viaParentRel)) return displaySafe(viaParentRel);
  return displaySafe(targetPath);
}

function hasTrailingSeparator(rawEntry: string): boolean {
  return rawEntry.endsWith("/") || (sep !== "/" && rawEntry.endsWith(sep));
}

function isExistingDirectory(filePath: string): boolean {
  try {
    return statSync(filePath).isDirectory();
  } catch {
    return false;
  }
}

function buildLockEntry(rawEntry: string, checkoutRoot: string, reason: string): TamperLockEntry {
  const absEntry = resolve(isAbsolute(rawEntry) ? rawEntry : join(checkoutRoot, rawEntry));
  const canonicalPath = landedPathOf(absEntry);
  const isDir = hasTrailingSeparator(rawEntry) || isExistingDirectory(canonicalPath);
  const matchKey = comparisonKey(canonicalPath);
  const dirPrefix = isDir ? (matchKey.endsWith(sep) ? matchKey : `${matchKey}${sep}`) : null;
  return { matchKey, dirPrefix, reason };
}

function parseEnvLockedPaths(rawEnv: string | undefined): string[] {
  if (typeof rawEnv !== "string" || rawEnv.trim() === "") return [];
  const entries: string[] = [];
  for (const part of rawEnv.split(delimiter)) {
    const trimmed = part.trim();
    if (trimmed !== "") entries.push(trimmed);
  }
  return entries;
}

function readManifestLock(checkoutRoot: string): ManifestLockResult {
  const manifestPath = join(checkoutRoot, ".mstar", "locked-paths.json");
  try {
    lstatSync(manifestPath);
  } catch (error) {
    const code = errnoCodeOf(error);
    if (code === "ENOENT" || code === "ENOTDIR") return { kind: "absent" };
    return { kind: "invalid", detail: error instanceof Error ? error.message : String(error) };
  }

  let rawText: string;
  try {
    const st = statSync(manifestPath);
    if (!st.isFile()) return { kind: "invalid", detail: "manifest path is not a regular file" };
    if (st.size > MAX_STATUS_CONTENT_LENGTH) {
      return { kind: "invalid", detail: `manifest exceeds ${MAX_STATUS_CONTENT_LENGTH}-byte size limit` };
    }
    rawText = readFileSync(manifestPath, "utf8");
  } catch (error) {
    return { kind: "invalid", detail: error instanceof Error ? error.message : String(error) };
  }

  let parsed: unknown;
  try {
    parsed = JSON.parse(rawText);
  } catch (error) {
    return { kind: "invalid", detail: error instanceof Error ? error.message : String(error) };
  }

  const validated = validateLockedPathsManifestObject(parsed);
  if (!validated.ok) {
    return { kind: "invalid", detail: validated.detail };
  }
  const trimmedReason = validated.reason.trim();
  return {
    kind: "valid",
    paths: validated.paths,
    reason: trimmedReason !== "" ? trimmedReason : "listed in .mstar/locked-paths.json",
    manifestPath,
  };
}

function readManifestLockCached(manifestRoot: string, cache: Map<string, ManifestLockResult>): ManifestLockResult {
  const cacheKey = comparisonKey(canonicalizeExistingPath(manifestRoot));
  const cached = cache.get(cacheKey);
  if (cached !== undefined) return cached;
  const loaded = readManifestLock(manifestRoot);
  cache.set(cacheKey, loaded);
  return loaded;
}

function loadManifestSourceConfig(source: TamperLockSource, caches: TamperLockCaches): TamperLockConfig {
  const cacheKey = tamperLockSourceKey(source);
  const cached = caches.config.get(cacheKey);
  if (cached !== undefined) return cached;

  const manifest = readManifestLockCached(source.manifestRoot, caches.manifest);
  let loaded: TamperLockConfig;
  if (manifest.kind === "invalid") {
    loaded = { kind: "invalid-manifest", detail: manifest.detail };
  } else if (manifest.kind === "absent" || manifest.paths.length === 0) {
    loaded = { kind: "inactive" };
  } else {
    const entries: TamperLockEntry[] = [];
    const seenRoots = new Set<string>();
    try {
      for (const checkoutRoot of source.checkoutRoots) {
        const rootKey = comparisonKey(canonicalizeExistingPath(checkoutRoot));
        if (seenRoots.has(rootKey)) continue;
        seenRoots.add(rootKey);
        for (const rawEntry of manifest.paths) {
          entries.push(buildLockEntry(rawEntry, checkoutRoot, manifest.reason));
        }
      }
      entries.push(
        buildLockEntry(manifest.manifestPath, source.manifestRoot, "tamper-lock manifest self-protection"),
      );
      loaded = { kind: "active", entries };
    } catch (error) {
      if (error instanceof SymlinkResolutionError) {
        loaded = { kind: "symlink-refused", code: error.code, message: error.message };
      } else {
        throw error;
      }
    }
  }

  caches.config.set(cacheKey, loaded);
  return loaded;
}

function matchesTamperLock(targetCanonical: string, entries: readonly TamperLockEntry[]): TamperLockEntry | null {
  const targetKey = comparisonKey(targetCanonical);
  for (const entry of entries) {
    if (targetKey === entry.matchKey) return entry;
    if (entry.dirPrefix !== null && targetKey.startsWith(entry.dirPrefix)) return entry;
  }
  return null;
}

function blockTamperLock(toolName: string, display: string, reason: string): never {
  const violation: ValidationResult = {
    ok: false,
    severity: "high",
    code: TAMPER_LOCK_CODE,
    message: `${display} is protected by an active tamper-lock (${displaySafe(reason)})`,
  };
  emitHookStatus({ state: "blocked", kind: "permission" });
  writeSync(2, `[Morning Star write gate] blocked ${toolName} to ${display}\n`);
  writeSync(2, `${violationLine(violation)} (${TAMPER_LOCK_SKILL_POINTER})\n`);
  writeSync(2, `${TAMPER_LOCK_RECOVERY_LINE}\n`);
  process.exit(2);
}

function blockTamperLockSymlinkRefused(toolName: string, display: string, code: string, message: string): never {
  const violation: ValidationResult = {
    ok: false,
    severity: "high",
    code,
    message: displaySafe(message),
  };
  emitHookStatus({ state: "blocked", kind: "permission" });
  writeSync(2, `[Morning Star write gate] blocked ${toolName} to ${display}\n`);
  writeSync(2, `${violationLine(violation)} (${TAMPER_LOCK_SKILL_POINTER})\n`);
  writeSync(2, `${TAMPER_LOCK_RECOVERY_LINE}\n`);
  process.exit(2);
}

function blockTamperLockManifestInvalid(toolName: string, display: string, detail: string): never {
  const violation: ValidationResult = {
    ok: false,
    severity: "high",
    code: TAMPER_LOCK_MANIFEST_INVALID_CODE,
    message: `${TAMPER_LOCK_MANIFEST_REL} is invalid (${displaySafe(detail)})`,
    fix: TAMPER_LOCK_MANIFEST_FIX,
  };
  emitHookStatus({ state: "blocked", kind: "permission" });
  writeSync(2, `[Morning Star write gate] blocked ${toolName} to ${display}\n`);
  writeSync(2, `${violationLine(violation)} (${TAMPER_LOCK_SKILL_POINTER})\n`);
  writeSync(2, `${TAMPER_LOCK_MANIFEST_RECOVERY_LINE}\n`);
  process.exit(2);
}

/** The document the caller's own path names, for the display header and the
 * host's oversized divergence. The shared gate owns the authority decision.
 * see docs/specs/architecture/store-authority.md */
function gatedDocOf(targetPath: string): { harnessDir: string; kind: "status" | "snapshot" } | null {
  return harnessDocKindOfTarget(targetPath) ?? caseFoldedDocKind(targetPath);
}

function oversizedContent(content: string | undefined, targetPath: string): boolean {
  if (content !== undefined) return content.length > MAX_STATUS_CONTENT_LENGTH;
  try {
    return statSync(targetPath).size > MAX_STATUS_CONTENT_LENGTH;
  } catch {
    return false;
  }
}

function blockDecision(
  toolName: string,
  targetPath: string,
  displayDir: string,
  decision: Extract<HostWriteGateDecision, { blocked: true }>,
): never {
  if (decision.code === STORE_DIRECT_WRITE_CODE) {
    blockAuthorityWrite(toolName, displayTarget(targetPath, displayDir), [storeDirectWriteRefusal(targetPath)]);
  }
  if (AUTHORITY_DECISION_CODES.has(decision.code)) {
    blockAuthorityWrite(toolName, displayTarget(targetPath, displayDir), [...decision.violations]);
  }
  blockDocumentWrite(toolName, displayTarget(targetPath, displayDir), [...decision.violations]);
}

// Bounds (failure matrix row 7): per-target cost is bounded by local reads +
// the 2 MB guards; the target COUNT is bounded here — a hostile envelope
// carrying a huge paths[] skips the overflow silently (fail-open) instead of
// accumulating fs probes toward the 10 s hook timeout.
const MAX_GATED_TARGETS = 32;

/** The block header's target text: harness-relative when the target sits
 * inside its harness root, otherwise the absolute path (display-safe). */
function displayTarget(targetPath: string, harnessDir: string): string {
  const rel = relative(harnessDir, targetPath);
  return displaySafe(rel && !rel.startsWith("..") && !isAbsolute(rel) ? rel : targetPath);
}

/**
 * Target paths from a ZCode Write/Edit `tool_input` (contract D3 union):
 * non-empty string `file_path`, non-empty string `path`, and each
 * non-empty string element of `paths[]`. Unknown extra keys are ignored and
 * never manufacture targets; nothing here can throw. The result is capped
 * at MAX_GATED_TARGETS — overflow targets skip gating silently (fail-open).
 */
function writeTargetPaths(toolInput: Record<string, unknown>): string[] {
  const paths: string[] = [];
  const push = (value: unknown): void => {
    if (typeof value === "string" && value.trim() !== "") paths.push(value);
  };
  push(toolInput.file_path);
  push(toolInput.path);
  if (Array.isArray(toolInput.paths)) {
    for (const value of toolInput.paths) push(value);
  }
  return paths.slice(0, MAX_GATED_TARGETS);
}

/**
 * Deterministic post-edit reconstruction: an Edit payload with non-empty
 * `old_string` and string `new_string` (including `""` deletions, and no
 * `content`) is validated against the RECONSTRUCTED result instead of the
 * pre-edit on-disk state. Deterministic = `old_string` occurs exactly once
 * (replace that occurrence), or `replace_all: true` with >= 1 occurrence
 * (replace all). Anything else (missing/empty `old_string`, non-string
 * `new_string`, 0 matches, >1 match without `replace_all`, oversized target,
 * read/replace errors) returns undefined and falls back to pre-edit
 * validation.
 * see docs/knowledge/architecture-patterns/host-write-gate-store-authority-route.md
 */
function reconstructEditContent(tool: Record<string, unknown>, targetPath: string): string | undefined {
  try {
    if (tool.content !== undefined) return undefined;
    const oldString = tool.old_string;
    const newString = tool.new_string;
    if (typeof oldString !== "string" || oldString === "") return undefined;
    if (typeof newString !== "string") return undefined;
    if (statSync(targetPath).size > MAX_STATUS_CONTENT_LENGTH) return undefined; // oversized: bounded fallback (violates there when opted in)
    const current = readFileSync(targetPath, "utf8");
    const first = current.indexOf(oldString);
    if (first === -1) return undefined; // 0 matches — not deterministic
    const replaceAll = tool.replace_all === true;
    if (!replaceAll && current.indexOf(oldString, first + 1) !== -1) return undefined; // ambiguous
    if (replaceAll) return current.split(oldString).join(newString);
    return current.slice(0, first) + newString + current.slice(first + oldString.length);
  } catch {
    return undefined; // any error — pre-edit fallback path (fail-open)
  }
}

const input = readStdinJson();
try {
  if (process.env.MSTAR_WRITE_GATE === "off") process.exit(0);

  // `hook_event_name` is intentionally unkeyed: the hooks.json matcher
  // already scopes the event to PreToolUse; this re-check is defense-in-depth.
  const toolName = typeof input.tool_name === "string" ? input.tool_name : "";
  if (toolName !== "Write" && toolName !== "Edit") process.exit(0);

  const toolInput = input.tool_input;
  if (typeof toolInput !== "object" || toolInput === null) process.exit(0);
  const tool = toolInput as Record<string, unknown>;

  // Relative targets resolve against the event cwd, falling back to the
  // hook process cwd (git-guard.mjs:153 precedent — the hook process cwd is
  // not necessarily the workspace).
  const cwd = typeof input.cwd === "string" && input.cwd ? input.cwd : process.cwd();

  // Known limitations (beyond the failure-matrix rows): every AUTHORITY
  // decision is made on the canonicalized path — a symlink alias resolving to a
  // harness-root `store.db` or a RETIRED root status.json / workflow snapshot
  // is refused like the file itself (S-G4b-03 for the store authority,
  // §4.3/§5 for the execution authority, which classifies the caller's path
  // AND the path the write really lands on). What stays textual is the
  // DOCUMENT classification: the shape/validity validator runs on the caller's
  // own path, so a status.json / snapshot reached through an alias keeps its
  // previous non-canonical document treatment (though a retired one is still
  // refused by the authority route above). Edits validate
  // the reconstructed post-edit content when the payload is deterministic
  // (unique old_string match, or replace_all), otherwise the PRE-edit on-disk
  // state — a non-deterministic corrupting edit surfaces on the next write, and
  // repairing an already-invalid gated doc requires a deterministic edit or a
  // full-content Write. Oversized gated docs (past the 2 MiB budget) violate on
  // this host — repair out of band or for this session with MSTAR_WRITE_GATE=off.
  // see docs/knowledge/architecture-patterns/host-write-gate-store-authority-route.md
  const targetPaths = writeTargetPaths(tool);
  if (targetPaths.length === 0) process.exit(0);

  const resolvedTargets = targetPaths.map((rawPath) =>
    resolve(isAbsolute(rawPath) ? rawPath : join(cwd, rawPath)),
  );

  const caches: TamperLockCaches = {
    resolved: new Map(),
    toplevel: new Map(),
    mainRoot: new Map(),
    manifest: new Map(),
    config: new Map(),
  };

  const envPaths = parseEnvLockedPaths(process.env.MSTAR_LOCKED_PATHS);
  const cwdResolved = resolveManifestSourcesForDir(cwd, caches);
  const cwdManifestRoot = cwdResolved.sources.length > 0 ? cwdResolved.activeRoot : null;
  const cwdCheckoutRoot =
    envPaths.length > 0
      ? (cwdResolved.activeRoot ??
        resolveGitToplevelCached(nearestExistingCanonicalDir(cwd) ?? resolve(cwd), caches.toplevel) ??
        resolve(cwd))
      : cwdManifestRoot;
  const canonicalCwdRoot = cwdCheckoutRoot !== null ? canonicalizeExistingPath(cwdCheckoutRoot) : null;

  const cwdSourceKeys = new Set<string>();
  let cwdManifestEntries: TamperLockEntry[] = [];
  let envEntries: TamperLockEntry[] = [];
  if (cwdCheckoutRoot !== null && canonicalCwdRoot !== null) {
    for (const source of cwdResolved.sources) {
      cwdSourceKeys.add(tamperLockSourceKey(source));
      const sourceConfig = loadManifestSourceConfig(source, caches);
      if (sourceConfig.kind === "invalid-manifest") {
        const firstDisplay = displayTargetInRoot(resolvedTargets[0]!, cwdCheckoutRoot, canonicalCwdRoot);
        blockTamperLockManifestInvalid(toolName, firstDisplay, sourceConfig.detail);
      }
      if (sourceConfig.kind === "symlink-refused") {
        const firstDisplay = displayTargetInRoot(resolvedTargets[0]!, cwdCheckoutRoot, canonicalCwdRoot);
        blockTamperLockSymlinkRefused(toolName, firstDisplay, sourceConfig.code, sourceConfig.message);
      }
      if (sourceConfig.kind === "active") {
        cwdManifestEntries.push(...sourceConfig.entries);
      }
    }

    if (envPaths.length > 0) {
      try {
        envEntries = envPaths.map((rawEntry) =>
          buildLockEntry(rawEntry, cwdCheckoutRoot, "listed in MSTAR_LOCKED_PATHS"),
        );
      } catch (error) {
        if (error instanceof SymlinkResolutionError) {
          const firstDisplay = displayTargetInRoot(resolvedTargets[0]!, cwdCheckoutRoot, canonicalCwdRoot);
          blockTamperLockSymlinkRefused(toolName, firstDisplay, error.code, error.message);
        }
        throw error;
      }
    }
  }

  for (const targetPath of resolvedTargets) {
    let landedTarget: string;
    try {
      landedTarget = landedPathOf(targetPath);
    } catch (error) {
      if (error instanceof SymlinkResolutionError) {
        const display =
          cwdCheckoutRoot !== null && canonicalCwdRoot !== null
            ? displayTargetInRoot(targetPath, cwdCheckoutRoot, canonicalCwdRoot)
            : displaySafe(targetPath);
        blockAuthorityWrite(toolName, display, [authorityViolation(error.code, error.message)]);
      }
      throw error;
    }

    if (cwdCheckoutRoot !== null && canonicalCwdRoot !== null) {
      const cwdMatch =
        matchesTamperLock(landedTarget, cwdManifestEntries) ?? matchesTamperLock(landedTarget, envEntries);
      if (cwdMatch !== null) {
        const display = displayTargetInRoot(targetPath, cwdCheckoutRoot, canonicalCwdRoot);
        blockTamperLock(toolName, display, cwdMatch.reason);
      }
    }

    const targetProbeDir = isExistingDirectory(landedTarget) ? landedTarget : dirname(landedTarget);
    const targetResolved = resolveManifestSourcesForDir(targetProbeDir, caches);
    if (targetResolved.activeRoot !== null && targetResolved.sources.length > 0) {
      const canonicalTargetRoot = canonicalizeExistingPath(targetResolved.activeRoot);
      for (const source of targetResolved.sources) {
        if (cwdSourceKeys.has(tamperLockSourceKey(source))) continue;
        const targetConfig = loadManifestSourceConfig(source, caches);
        if (targetConfig.kind === "invalid-manifest") {
          const display = displayTargetInRoot(targetPath, targetResolved.activeRoot, canonicalTargetRoot);
          blockTamperLockManifestInvalid(toolName, display, targetConfig.detail);
        }
        if (targetConfig.kind === "symlink-refused") {
          const display = displayTargetInRoot(targetPath, targetResolved.activeRoot, canonicalTargetRoot);
          blockTamperLockSymlinkRefused(toolName, display, targetConfig.code, targetConfig.message);
        }
        if (targetConfig.kind === "active") {
          const targetMatch = matchesTamperLock(landedTarget, targetConfig.entries);
          if (targetMatch !== null) {
            const display = displayTargetInRoot(targetPath, targetResolved.activeRoot, canonicalTargetRoot);
            blockTamperLock(toolName, display, targetMatch.reason);
          }
        }
      }
    }
  }

  for (const targetPath of resolvedTargets) {
    // Absolute from here on: the shared gate's authority predicate resolves
    // the path it is given, so a relative `cwd` in the envelope cannot leave a
    // textual check judging a relative path.
    // see docs/knowledge/architecture-patterns/host-write-gate-store-authority-route.md
    const requestedDoc = gatedDocOf(targetPath);
    const rawContent = typeof tool.content === "string" ? tool.content : undefined;
    const content = rawContent ?? (requestedDoc === null ? undefined : reconstructEditContent(tool, targetPath));

    const decision = await evaluateHostWriteGate(
      {
        tool: toolName === "Write" ? "write" : "edit",
        targets: [{ path: targetPath, content }],
      },
      { resolveExecutionWriteRoute: readExecutionWriteRoute },
    );

    if (decision.blocked) {
      // The document validator stays textual on this host: an alias whose own
      // path is not a coordination document keeps its non-canonical document
      // treatment. Authority refusals stay path-canonical and still veto.
      // see docs/knowledge/architecture-patterns/host-write-gate-store-authority-route.md
      if (requestedDoc === null && !AUTHORITY_DECISION_CODES.has(decision.code)) continue;
      blockDecision(toolName, targetPath, requestedDoc?.harnessDir ?? dirname(targetPath), decision);
    }

    // Host divergence (Amendment B): oversized writes violate on this host; see docs/knowledge/architecture-patterns/host-write-gate-store-authority-route.md.
    if (requestedDoc === null) continue;
    if (!oversizedContent(content, targetPath)) continue;
    if (!resolveRepoEnforcement(requestedDoc.harnessDir).hard) continue; // soft mode — silent pass (omp Gate-1 parity); see docs/knowledge/architecture-patterns/host-write-gate-store-authority-route.md
    const violations = validateStatusWriteDoc(content, targetPath, requestedDoc.kind, { oversized: "violate" });
    if (violations.length === 0) continue;
    blockDocumentWrite(toolName, displayTarget(targetPath, requestedDoc.harnessDir), violations);
  }
} catch {
  // internal error — pass silently; the gate never manufactures a block
  // from data it could not read, and never wedges the session
}
process.exit(0);
