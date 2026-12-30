import { existsSync, lstatSync, readFileSync, statSync } from "node:fs";
import { basename, delimiter, dirname, isAbsolute, join, relative, resolve, sep } from "node:path";
import { applyEnforcement, type ValidationResult } from "../../kernel/core.js";
import {
  MAX_STATUS_CONTENT_LENGTH,
  harnessDocKindOfTarget,
  validateStatusWriteDoc,
  type HarnessDocKind,
} from "./gates.js";
import {
  caseFoldedDocKind,
  isStoreAuthorityTarget,
  landedPathOf,
  SymlinkResolutionError,
} from "./host-gate-paths.js";
import { resolveRepoEnforcement } from "./harness-status.js";
import { validateLockedPathsManifestObject } from "./verification-lock.js";

export const STORE_DIRECT_WRITE_CODE = "store.direct-write-refused";
export const VERIFICATION_STATE_PROTECTED_CODE = "write.verification-state-protected";
export const TAMPER_LOCK_CODE = "write.tamper-lock";
export const TAMPER_LOCK_MANIFEST_INVALID_CODE = "write.tamper-lock.manifest-invalid";
export type HostWriteGateDependencies = Readonly<Record<string, never>>;

export type HostWriteGateTarget = Readonly<{
  path: string;
  content?: unknown;
}>;

export type HostWriteGateEdit = Readonly<{
  oldString?: unknown;
  newString?: unknown;
  replaceAll?: unknown;
}>;

export type HostWriteGateInput = Readonly<{
  tool: string;
  targets: readonly HostWriteGateTarget[];
  edit?: HostWriteGateEdit;
  harnessDir?: string;
}>;

export type HostWriteGateLog = Readonly<{ level: "warn" | "error"; message: string }>;

export type HostWriteGateDecision =
  | Readonly<{
      blocked: true;
      code: string;
      message: string;
      violations: readonly ValidationResult[];
      logs: readonly HostWriteGateLog[];
    }>
  | Readonly<{ blocked: false; logs: readonly HostWriteGateLog[] }>;

type GatedDocument = { harnessDir: string; kind: HarnessDocKind };

function refusal(code: string, message: string, fix?: string): ValidationResult {
  return { ok: false, severity: "high", code, message, ...(fix === undefined ? {} : { fix }) };
}

type TamperLockEntry = Readonly<{ matchKey: string; dirPrefix: string | null; reason: string }>;

type TamperLockManifest =
  | Readonly<{ kind: "absent" }>
  | Readonly<{ kind: "invalid"; detail: string }>
  | Readonly<{ kind: "valid"; paths: readonly string[]; reason: string; unlocked: readonly string[] }>;

type TamperLockAnchor = Readonly<{
  checkoutRoot: string | null;
  manifestRoot: string | null;
  lockRoots: readonly string[];
}>;

const CASE_INSENSITIVE_FS = process.platform === "darwin" || process.platform === "win32";

function comparisonKey(path: string): string {
  return CASE_INSENSITIVE_FS ? path.toLowerCase() : path;
}

function tamperLockRecovery(displayPath: string): string {
  return `mstar verify unlock-tests --paths ${displayPath} --reason "<why>"`;
}

function isExistingDirectory(filePath: string): boolean {
  try {
    return statSync(filePath).isDirectory();
  } catch {
    return false;
  }
}

function resolveGitMainRoot(checkoutRoot: string): string | null {
  const dotGit = join(checkoutRoot, ".git");
  let stats;
  try {
    stats = lstatSync(dotGit);
  } catch {
    return null;
  }
  if (stats.isDirectory()) return checkoutRoot;
  if (!stats.isFile()) return null;
  let text: string;
  try {
    text = readFileSync(dotGit, "utf8");
  } catch {
    return null;
  }
  const match = /^gitdir:\s*(.+)$/m.exec(text);
  if (match === null) return null;
  const gitDir = resolve(checkoutRoot, match[1]!.trim());
  if (basename(dirname(gitDir)) !== ".git") return null;
  const mainRoot = dirname(dirname(gitDir));
  return existsSync(join(mainRoot, ".git")) ? mainRoot : null;
}

function resolveTamperLockAnchor(targetLanded: string): TamperLockAnchor {
  let dir = dirname(targetLanded);
  let checkoutRoot: string | null = null;
  let manifestRoot: string | null = null;
  for (;;) {
    if (manifestRoot === null && existsSync(join(dir, ".mstar", "locked-paths.json"))) manifestRoot = dir;
    if (checkoutRoot === null && existsSync(join(dir, ".git"))) checkoutRoot = dir;
    if (manifestRoot !== null && checkoutRoot !== null) break;
    const parent = dirname(dir);
    if (parent === dir) break;
    dir = parent;
  }
  if (checkoutRoot !== null) {
    const checkoutManifest = manifestRoot === checkoutRoot ? checkoutRoot : null;
    if (checkoutManifest !== null) {
      return { checkoutRoot, manifestRoot: checkoutRoot, lockRoots: [checkoutRoot] };
    }
    const mainRoot = resolveGitMainRoot(checkoutRoot);
    const mainManifest =
      mainRoot !== null && mainRoot !== checkoutRoot && existsSync(join(mainRoot, ".mstar", "locked-paths.json"))
        ? mainRoot
        : null;
    if (mainManifest !== null) {
      return { checkoutRoot, manifestRoot: mainManifest, lockRoots: [checkoutRoot, mainManifest] };
    }
    if (manifestRoot !== null) {
      return { checkoutRoot, manifestRoot, lockRoots: [manifestRoot] };
    }
    return { checkoutRoot, manifestRoot: null, lockRoots: [] };
  }
  if (manifestRoot !== null) {
    return { checkoutRoot: manifestRoot, manifestRoot, lockRoots: [manifestRoot] };
  }
  return { checkoutRoot: null, manifestRoot: null, lockRoots: [] };
}

function readTamperLockManifest(manifestRoot: string | null): TamperLockManifest {
  if (manifestRoot === null) return { kind: "absent" };
  const manifestPath = join(manifestRoot, ".mstar", "locked-paths.json");
  let stats;
  try {
    stats = statSync(manifestPath);
  } catch (error) {
    const code = (error as NodeJS.ErrnoException).code;
    if (code === "ENOENT" || code === "ENOTDIR") return { kind: "absent" };
    return { kind: "invalid", detail: error instanceof Error ? error.message : String(error) };
  }
  if (!stats.isFile()) return { kind: "invalid", detail: "manifest path is not a regular file" };
  if (stats.size > MAX_STATUS_CONTENT_LENGTH) {
    return { kind: "invalid", detail: `manifest exceeds ${MAX_STATUS_CONTENT_LENGTH}-byte size limit` };
  }
  let rawText: string;
  try {
    rawText = readFileSync(manifestPath, "utf8");
  } catch (error) {
    return { kind: "invalid", detail: error instanceof Error ? error.message : String(error) };
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(rawText);
  } catch (error) {
    return { kind: "invalid", detail: `malformed JSON (${error instanceof Error ? error.message : String(error)})` };
  }
  const validated = validateLockedPathsManifestObject(parsed);
  if (!validated.ok) return { kind: "invalid", detail: validated.detail };
  const trimmedReason = validated.reason.trim();
  return {
    kind: "valid",
    paths: validated.paths,
    reason: trimmedReason !== "" ? trimmedReason : "listed in .mstar/locked-paths.json",
    unlocked: (validated.unlocked_records ?? []).map((record) => record.path),
  };
}

function buildTamperLockEntry(rawEntry: string, root: string, reason: string): TamperLockEntry {
  const absEntry = resolve(isAbsolute(rawEntry) ? rawEntry : join(root, rawEntry));
  const canonicalPath = landedPathOf(absEntry);
  const isDir =
    rawEntry.endsWith("/") ||
    (sep !== "/" && rawEntry.endsWith(sep)) ||
    isExistingDirectory(canonicalPath);
  const matchKey = comparisonKey(canonicalPath);
  return {
    matchKey,
    dirPrefix: isDir ? (matchKey.endsWith(sep) ? matchKey : `${matchKey}${sep}`) : null,
    reason,
  };
}

function parseEnvLockedPaths(): string[] {
  const rawEnv = process.env.MSTAR_LOCKED_PATHS;
  if (typeof rawEnv !== "string" || rawEnv.trim() === "") return [];
  return rawEnv
    .split(delimiter)
    .map((part) => part.trim())
    .filter((part) => part !== "");
}

function displayRepoPath(targetPath: string, root: string): string {
  const rel = relative(root, targetPath);
  if (rel !== "" && rel !== ".." && !rel.startsWith(`..${sep}`) && !rel.startsWith("../") && !isAbsolute(rel)) {
    return rel.split(sep).join("/");
  }
  return targetPath;
}

function isUnlockedPath(targetPath: string, root: string, unlocked: readonly string[]): boolean {
  const relKey = comparisonKey(displayRepoPath(targetPath, root).replace(/\/+$/, ""));
  for (const raw of unlocked) {
    const normalized = raw.replaceAll("\\", "/").replace(/^\.\//, "").replace(/\/+$/, "");
    const unlockedKey = comparisonKey(normalized);
    if (unlockedKey === "") continue;
    if (relKey === unlockedKey || relKey.startsWith(`${unlockedKey}/`)) return true;
  }
  return false;
}

function matchesTamperLock(targetCanonical: string, entries: readonly TamperLockEntry[]): TamperLockEntry | null {
  const targetKey = comparisonKey(targetCanonical);
  for (const entry of entries) {
    if (targetKey === entry.matchKey) return entry;
    if (entry.dirPrefix !== null && targetKey.startsWith(entry.dirPrefix)) return entry;
  }
  return null;
}

function evaluateTamperLock(
  targetLanded: string,
  logs: readonly HostWriteGateLog[],
  envPaths: readonly string[],
): HostWriteGateDecision | null {
  const anchor = resolveTamperLockAnchor(targetLanded);
  const manifest = readTamperLockManifest(anchor.manifestRoot);
  if (manifest.kind === "invalid") {
    const message =
      `.mstar/locked-paths.json is invalid (${manifest.detail}) \u2014 tamper-lock fail-closed. ` +
      `Repair or remove .mstar/locked-paths.json outside the implementation turn, or unlock via \`${tamperLockRecovery("<path>")}\` once valid.`;
    const fix = `repair or remove .mstar/locked-paths.json outside the implementation turn, or unlock via \`${tamperLockRecovery("<path>")}\` once valid`;
    return block(TAMPER_LOCK_MANIFEST_INVALID_CODE, message, [refusal(TAMPER_LOCK_MANIFEST_INVALID_CODE, message, fix)], logs);
  }
  const manifestEntries: TamperLockEntry[] = [];
  if (manifest.kind === "valid" && manifest.paths.length > 0) {
    for (const root of anchor.lockRoots) {
      for (const rawEntry of manifest.paths) {
        manifestEntries.push(buildTamperLockEntry(rawEntry, root, manifest.reason));
      }
      if (anchor.manifestRoot !== null) {
        manifestEntries.push(
          buildTamperLockEntry(join(anchor.manifestRoot, ".mstar", "locked-paths.json"), root, "tamper-lock manifest self-protection"),
        );
      }
    }
  }
  const envRoot = anchor.checkoutRoot ?? anchor.manifestRoot ?? dirname(targetLanded);
  const envEntries = envPaths.map((rawEntry) => buildTamperLockEntry(rawEntry, envRoot, "listed in MSTAR_LOCKED_PATHS"));
  const displayRoot = anchor.checkoutRoot ?? anchor.manifestRoot ?? envRoot;
  const manifestMatch = matchesTamperLock(targetLanded, manifestEntries);
  const reasonMatch =
    manifestMatch !== null && manifest.kind === "valid" && isUnlockedPath(targetLanded, displayRoot, manifest.unlocked)
      ? null
      : manifestMatch;
  const lockMatch = reasonMatch ?? matchesTamperLock(targetLanded, envEntries);
  if (lockMatch !== null) {
    const display = displayRepoPath(targetLanded, displayRoot);
    const recovery = tamperLockRecovery(display);
    const message =
      `${display} is protected by an active tamper-lock (${lockMatch.reason}). ` +
      `Unlock with \`${recovery}\`, clear MSTAR_LOCKED_PATHS if env-locked, or disable for this session with MSTAR_WRITE_GATE=off.`;
    return block(TAMPER_LOCK_CODE, message, [refusal(TAMPER_LOCK_CODE, message, recovery)], logs);
  }
  return null;
}

function classify(path: string): GatedDocument | null {
  return harnessDocKindOfTarget(path) ?? caseFoldedDocKind(path);
}

function storeDirectWriteMessage(targetPath: string): string {
  return (
    `${targetPath} is the execution/collaboration store database and is owned by the runtime \u2014 a direct ` +
    `hand write is refused (the schema and its WAL are managed in-process). Schema changes go through ` +
    `mstar store upgrade or mstar store backup`
  );
}

function relativeHarnessPath(path: string, harnessDir: string | undefined): string | null {
  const normalized = path.replaceAll("\\", "/");
  if (harnessDir !== undefined && harnessDir.trim() !== "") {
    const root = harnessDir.replaceAll("\\", "/").replace(/\/+$/, "");
    if (normalized === root) return "";
    if (normalized.startsWith(`${root}/`)) return normalized.slice(root.length + 1);
  }
  const segments = normalized.split("/");
  for (let index = segments.length - 1; index >= 0; index -= 1) {
    if (segments[index]!.toLowerCase() === ".mstar") return segments.slice(index + 1).join("/");
  }
  return null;
}

function protectedVerificationStateKind(relativePath: string): "evidence" | "ledger" | null {
  if (relativePath === "") return null;
  const segments = relativePath.split("/");
  if (segments[0] === "runs" && segments.length === 3 && segments[2] === "ledger.json") return "ledger";
  if (segments[0] !== "evidence" || segments.length < 3) return null;
  const rest = segments.slice(1);
  const last = rest[rest.length - 1]!;
  if (last === "manifest.json" && (rest.length === 2 || rest.length === 3)) return "evidence";
  const steeringIndex = rest.indexOf("steering");
  if (steeringIndex >= 1 && steeringIndex <= 2 && rest.length === steeringIndex + 2 && last.toLowerCase().endsWith(".md")) {
    return "evidence";
  }
  return null;
}

function protectedStateMessage(targetPath: string, kind: "evidence" | "ledger"): string {
  return kind === "ledger"
    ? `${targetPath} is the run ledger owned by mstar run \u2014 direct writes are refused. Update run state with mstar run init, mstar run track, mstar run land, or mstar run archive.`
    : `${targetPath} is verification evidence state owned by mstar verify \u2014 direct writes are refused. Record attempts with mstar verify record, resolve Steering Memos with mstar verify resolve-memo, or record Owner decisions with mstar view decide.`;
}

function provisionalEdit(current: string, edit: HostWriteGateEdit | undefined): string | undefined {
  if (edit === undefined) return undefined;
  const { oldString, newString, replaceAll } = edit;
  if (
    typeof oldString !== "string" ||
    oldString === "" ||
    typeof newString !== "string" ||
    (replaceAll !== undefined && typeof replaceAll !== "boolean")
  ) {
    return undefined;
  }
  const hits = current.split(oldString).length - 1;
  if (hits === 0 || (hits !== 1 && replaceAll !== true)) return undefined;
  return current.split(oldString).join(newString);
}

function block(
  code: string,
  message: string,
  violating: readonly ValidationResult[],
  logs: readonly HostWriteGateLog[],
): HostWriteGateDecision {
  return { blocked: true, code, message, violations: violating, logs };
}

/**
 * Decide one write/edit request. Never throws for a refused target: a block is
 * returned as data and the host maps it to its own refusal channel.
 */
export async function evaluateHostWriteGate(
  input: HostWriteGateInput,
  _deps?: HostWriteGateDependencies,
): Promise<HostWriteGateDecision> {
  const logs: HostWriteGateLog[] = [];
  if (input.tool !== "write" && input.tool !== "edit") return { blocked: false, logs };
  const envLockedPaths = parseEnvLockedPaths();

  for (const target of input.targets) {
    const requested = target.path;
    let landed: string;
    try {
      landed = landedPathOf(requested);
    } catch (error) {
      if (error instanceof SymlinkResolutionError) {
        return block(
          error.code,
          error.message,
          [refusal(error.code, error.message)],
          logs,
        );
      }
      throw error;
    }

    const tamper = evaluateTamperLock(landed, logs, envLockedPaths);
    if (tamper !== null) return tamper;

    const storeTarget = isStoreAuthorityTarget(requested, input.harnessDir)
      ? requested
      : isStoreAuthorityTarget(landed, input.harnessDir)
        ? landed
        : null;
    if (storeTarget !== null) {
      const message = storeDirectWriteMessage(storeTarget);
      return block(STORE_DIRECT_WRITE_CODE, message, [refusal(STORE_DIRECT_WRITE_CODE, message)], logs);
    }

    const protectedKind =
      protectedVerificationStateKind(relativeHarnessPath(requested, input.harnessDir) ?? "") ??
      (landed === requested ? null : protectedVerificationStateKind(relativeHarnessPath(landed, input.harnessDir) ?? ""));
    if (protectedKind !== null) {
      const message = protectedStateMessage(requested, protectedKind);
      return block(VERIFICATION_STATE_PROTECTED_CODE, message, [refusal(VERIFICATION_STATE_PROTECTED_CODE, message)], logs);
    }

    const requestedDoc = classify(requested);
    const landedDoc = landed === requested ? null : classify(landed);
    const documents: GatedDocument[] = [];
    for (const doc of [landedDoc, requestedDoc]) {
      if (doc === null) continue;
      if (documents.some((seen) => seen.harnessDir === doc.harnessDir && seen.kind === doc.kind)) continue;
      documents.push(doc);
    }
    if (documents.length === 0) continue;

    const validationTarget = requestedDoc ?? landedDoc;
    if (validationTarget === null) continue;

    let content: unknown = target.content;
    if (input.tool === "edit" && content === undefined) {
      try {
        if (existsSync(requested)) {
          const current = readFileSync(requested, "utf8");
          content = provisionalEdit(current, input.edit);
        }
      } catch (error) {
        logs.push({
          level: "warn",
          message: `Could not synthesize edit post-state for ${requested}; validating pre-edit disk state instead (${error instanceof Error ? error.message : String(error)}).`,
        });
        content = undefined;
      }
    }

    const violations = validateStatusWriteDoc(content, requested, validationTarget.kind);
    if (violations.length === 0) continue;
    const enforcement = resolveRepoEnforcement(validationTarget.harnessDir);
    const result = applyEnforcement({ ok: false, violations }, { hard: enforcement.hard });
    for (const violation of result.violations as readonly ValidationResult[]) {
      logs.push({
        level: enforcement.hard ? "error" : "warn",
        message: `[${violation.severity}] ${violation.code}: ${violation.message}${violation.fix ? ` (fix: ${violation.fix})` : ""}`,
      });
    }
    if (result.hardBlocked) {
      const first = result.violations[0]!;
      const message = result.violations
        .map((violation) => `[${violation.code}] ${violation.message}${violation.fix ? ` Recovery: ${violation.fix}` : ""}`)
        .join("\n");
      return block(first.code, message, result.violations, logs);
    }
  }

  return { blocked: false, logs };
}
