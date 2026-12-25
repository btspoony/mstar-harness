/**
 * see skills/mstar-phase-gates/references/verification.md - Deterministic
 * filesystem-backed verification runtime under <harnessRoot>/evidence/<workflowId>/
 * (or <harnessRoot>/evidence/<workflowId>/<planId>/ when planId differs from workflowId).
 */
import { spawnSync } from "node:child_process";
import { randomUUID } from "node:crypto";
import {
  closeSync,
  existsSync,
  lstatSync,
  mkdirSync,
  openSync,
  readFileSync,
  readdirSync,
  realpathSync,
  renameSync,
  statSync,
  unlinkSync,
  writeFileSync,
} from "node:fs";
import { basename, dirname, isAbsolute, join, relative, resolve, sep } from "node:path";
import {
  extractFrontmatterAndBody,
  fencedCodeTracker,
  parseDocumentFrontmatter,
} from "../../kernel/document-frontmatter.js";
import { gitOutput } from "../../kernel/git-probe.js";
import { resolveLanguagePreferences } from "../../kernel/language.js";
import type { ProcessLanguage } from "../../kernel/mstarc.js";
import { assertSafePathComponent } from "../../kernel/path.js";
import { SymlinkResolutionError, landedPathOf } from "./host-gate-paths.js";
import { MAX_STATUS_CONTENT_LENGTH } from "./gates.js";

export const VERIFICATION_VERDICTS = [
  "on-track",
  "impl-drift",
  "prototype-drift",
  "goal-or-assumption-break",
  "evidence-missing",
] as const;
export type VerificationVerdict = (typeof VERIFICATION_VERDICTS)[number];

export const MEMO_DISPOSITIONS = [
  "fixed-and-reverified",
  "plan-reopened",
  "owner-waived",
] as const;
export type MemoDisposition = (typeof MEMO_DISPOSITIONS)[number];

export const VERIFICATION_CADENCES = ["sync-checkpoint", "async-sidecar", "ad-hoc"] as const;
export type VerificationCadence = (typeof VERIFICATION_CADENCES)[number];

export const BASE_STATUSES = ["captured", "feature-absent", "not-applicable"] as const;
export type BaseStatus = (typeof BASE_STATUSES)[number];

export const VERIFICATION_ERROR_CODES = [
  "verify.invalid-input",
  "verify.manifest-not-found",
  "verify.manifest-conflict",
  "verify.attempt-duplicate",
  "verify.packet-contaminated",
  "verify.base-missing",
  "verify.memo-not-found",
  "verify.memo-already-resolved",
  "verify.recovery-invalid",
] as const;
export type VerificationErrorCode = (typeof VERIFICATION_ERROR_CODES)[number];

export class VerificationError extends Error {
  readonly code: VerificationErrorCode;
  readonly details: Record<string, unknown>;

  constructor(code: VerificationErrorCode, message: string, details: Record<string, unknown> = {}) {
    super(message);
    this.name = "VerificationError";
    this.code = code;
    this.details = details;
  }
}

export type VerificationAsyncConfig = {
  base_sha: string;
  bootstrap: string;
  probe: string;
  scenarios: string;
  redaction: string;
};

export type VerificationWorktreeRecord = {
  path: string;
  sha: string;
  purpose: string;
  status: string;
};

export type VerificationAttempt = {
  attempt_id: string;
  cp: string;
  cp_sha: string;
  verdict: VerificationVerdict;
  packet_path: string | null;
  report_path: string | null;
  summary: string | null;
  base_observation_path: string | null;
  cp_observation_path: string | null;
  counterexample: string | null;
  gap: string | null;
  reusable_l4_scope: string | null;
  ability_to_fail?: string | null;
  recorded_at: string;
};

export type VerificationMemo = {
  memo_id: string;
  status: "open" | "resolved";
  cp: string;
  cp_sha: string;
  attempt_id: string;
  verdict: VerificationVerdict;
  memo_path: string;
  counterexample: string | null;
  disposition: MemoDisposition | null;
  recovery_cp_sha: string | null;
  recovery_attempt_id: string | null;
  recovery_note: string | null;
  created_at: string;
  resolved_at: string | null;
};

export type VerificationManifest = {
  version: 1;
  workflow_id: string;
  plan_id: string;
  plan_path: string;
  verification_surface: string;
  verification_cadence: VerificationCadence;
  goal_contract_revision: string;
  prototype_revision: string;
  prototype_file: string | null;
  goal_contract: string | null;
  base_sha: string | null;
  base_status: BaseStatus | null;
  base_reason: string | null;
  declared_checkpoints: string[];
  async_config: VerificationAsyncConfig | null;
  worktrees: VerificationWorktreeRecord[];
  attempts: VerificationAttempt[];
  memos: VerificationMemo[];
  created_at: string;
  updated_at: string;
};

export type InitVerificationInput = {
  harnessRoot: string;
  workflowId: string;
  planId?: string;
  planFilePath?: string;
  goal?: string;
  goalFile?: string;
  prototypeRevision?: string;
  prototypeFile?: string;
  baseSha?: string;
  baseStatus?: BaseStatus;
  baseReason?: string;
  cwd?: string;
  lang?: ProcessLanguage;
  userHome?: string;
  env?: Record<string, string | undefined>;
};

export type InitVerificationResult = {
  manifest: VerificationManifest;
  manifest_path: string;
  digest_path: string;
  evidence_root: string;
  reinitialized: boolean;
  warnings: string[];
};

export type BuildVerificationPacketInput = {
  harnessRoot: string;
  workflowId: string;
  planId?: string;
  cp: string;
  observationPath?: string;
  observationText?: string;
  baseObservationPath?: string;
  cpObservationPath?: string;
  inSliceClaims?: string;
  deferredExclusions?: string;
  attemptId?: string;
  goal?: string;
  goalFile?: string;
  prototypeRevision?: string;
  prototypeFile?: string;
  baseStatus?: BaseStatus;
  baseReason?: string;
  lang?: ProcessLanguage;
  userHome?: string;
  env?: Record<string, string | undefined>;
};

export type BuildVerificationPacketResult = {
  packet_path: string;
  attempt_id: string;
  cp: string;
  workflow_id: string;
  plan_id: string;
  goal_contract_revision: string;
  prototype_revision: string;
  prototype_file: string | null;
  warnings: string[];
};

export type RecordVerificationInput = {
  harnessRoot: string;
  workflowId: string;
  planId?: string;
  cp: string;
  cpSha?: string;
  verdict: VerificationVerdict;
  reportPath?: string;
  summary?: string;
  packetPath?: string;
  baseObservationPath?: string;
  cpObservationPath?: string;
  attemptId?: string;
  counterexample?: string;
  gap?: string;
  scope?: string;
  abilityToFail?: string;
  goal?: string;
  goalFile?: string;
  prototypeRevision?: string;
  prototypeFile?: string;
  baseStatus?: BaseStatus;
  baseReason?: string;
  cwd?: string;
  lang?: ProcessLanguage;
  userHome?: string;
  env?: Record<string, string | undefined>;
};

export type RecordVerificationResult = {
  attempt: VerificationAttempt;
  memo: VerificationMemo | null;
  message: string | null;
  manifest_path: string;
  digest_path: string;
  diff_index_path: string | null;
  warnings: string[];
};

export type ResolveSteeringMemoInput = {
  harnessRoot: string;
  workflowId: string;
  planId?: string;
  memoId: string;
  disposition: MemoDisposition;
  recoveryAttemptId?: string;
  reason?: string;
  lang?: ProcessLanguage;
  userHome?: string;
  env?: Record<string, string | undefined>;
};

export type ResolveSteeringMemoResult = {
  memo: VerificationMemo;
  manifest_path: string;
  digest_path: string;
  replayed: boolean;
  warnings: string[];
};

export type VerificationGateResult = {
  applicable: boolean;
  ok: boolean;
  cadence: string | null;
  missing_checkpoints: string[];
  open_memos: string[];
  attempts_count: number;
  manifest_path: string;
  digest_path: string;
};

export type InspectVerificationInput = {
  harnessRoot: string;
  workflowId: string;
  planId?: string;
  planFilePath?: string;
};

export type InspectVerificationResult = {
  exists: boolean;
  evidence_root: string;
  manifest_path: string;
  digest_path: string;
  diff_index_path: string | null;
  manifest: VerificationManifest | null;
  open_memos: string[];
  goal_contract: string | null;
  prototype_revision: string | null;
  prototype_file: string | null;
  base_status: BaseStatus | null;
  base_reason: string | null;
  paired_attempts_count: number;
  attempts_count: number;
  gate: VerificationGateResult | null;
  warnings: string[];
  next: string[][];
};

export type EvaluateVerificationGateInput = {
  harnessRoot: string;
  workflowId: string;
  planId: string;
  planFilePath?: string;
};

const ASYNC_FIELDS = ["base_sha", "bootstrap", "probe", "scenarios", "redaction"] as const;
const SOURCE_EXT_RE = /\.(?:ts|tsx|js|jsx|mjs|cjs|py|go|rs)$/i;
const HARD_CONTAMINATED_BASENAME_PATTERNS: readonly RegExp[] = [
  /\.diff$/i,
  /\.patch$/i,
  /^task-.+-report\.md$/i,
  /^task-.+-review\.md$/i,
  /^qc-.*\.md$/i,
  /^pm-acceptance\.md$/i,
];
const SOFT_CONTAMINATED_TEXT_MARKERS: ReadonlyArray<{ label: string; test: (text: string) => boolean }> = [
  { label: "@@ -", test: (text) => text.includes("@@ -") },
  { label: "## Findings", test: (text) => /(?:^|\r?\n)## Findings\b/.test(text) },
  { label: "QC Verdict:", test: (text) => text.includes("QC Verdict:") },
  { label: "mstar-feedback", test: (text) => text.includes("mstar-feedback") },
  { label: "PM Acceptance Report", test: (text) => text.includes("PM Acceptance Report") },
];

type EvidencePaths = {
  evidenceRoot: string;
  packetsDir: string;
  steeringDir: string;
  manifestPath: string;
  digestPath: string;
  diffIndexPath: string;
};

function resolveGitHeadSha(cwd: string): string {
  try {
    const out = gitOutput(cwd, ["rev-parse", "HEAD"]);
    const sha = out?.toString("utf8").trim() ?? "";
    return sha !== "" ? sha : "unpinned";
  } catch {
    return "unpinned";
  }
}

function resolveGitHeadShaOrNull(cwd: string): string | null {
  try {
    const out = gitOutput(cwd, ["rev-parse", "HEAD"]);
    const sha = out?.toString("utf8").trim() ?? "";
    return sha !== "" ? sha : null;
  } catch {
    return null;
  }
}

function safeComponent(value: string, what: string): string {
  try {
    assertSafePathComponent(value, what);
  } catch (error) {
    throw new VerificationError("verify.invalid-input", (error as Error).message, { field: what, value });
  }
  return value;
}

const RESERVED_PLAN_ID_SEGMENTS = new Set(["packets", "steering"]);

function evidencePaths(harnessRoot: string, workflowId: string, planId?: string): EvidencePaths {
  if (typeof harnessRoot !== "string" || harnessRoot.trim() === "") {
    throw new VerificationError("verify.invalid-input", "harnessRoot must be a non-empty path.", { field: "harnessRoot" });
  }
  const safeWorkflowId = safeComponent(workflowId, "workflowId");
  const trimmedPlanId = typeof planId === "string" ? planId.trim() : "";
  let evidenceRoot: string;
  if (trimmedPlanId !== "" && trimmedPlanId !== safeWorkflowId) {
    const safePlanId = safeComponent(trimmedPlanId, "planId");
    if (RESERVED_PLAN_ID_SEGMENTS.has(safePlanId)) {
      throw new VerificationError(
        "verify.invalid-input",
        `planId cannot use reserved evidence subdirectory name: ${safePlanId}.`,
        { field: "planId", value: safePlanId },
      );
    }
    evidenceRoot = join(resolve(harnessRoot), "evidence", safeWorkflowId, safePlanId);
  } else {
    evidenceRoot = join(resolve(harnessRoot), "evidence", safeWorkflowId);
  }
  return {
    evidenceRoot,
    packetsDir: join(evidenceRoot, "packets"),
    steeringDir: join(evidenceRoot, "steering"),
    manifestPath: join(evidenceRoot, "manifest.json"),
    digestPath: join(evidenceRoot, "digest.md"),
    diffIndexPath: join(evidenceRoot, "diff-index.md"),
  };
}

function writeFileAtomic(targetPath: string, content: string): void {
  const tmpPath = `${targetPath}.tmp-${process.pid}-${randomUUID()}`;
  try {
    writeFileSync(tmpPath, content, "utf8");
    renameSync(tmpPath, targetPath);
  } catch (error) {
    try {
      if (existsSync(tmpPath)) unlinkSync(tmpPath);
    } catch {
    }
    throw error;
  }
}

const STALE_LOCK_MS = 30_000;

function isLockStale(lockPath: string): boolean {
  try {
    const raw = readFileSync(lockPath, "utf8").trim();
    if (!/^\d+$/.test(raw)) {
      const ageMs = Date.now() - statSync(lockPath).mtimeMs;
      return ageMs > STALE_LOCK_MS;
    }
    const pid = Number(raw);
    if (!Number.isSafeInteger(pid) || pid <= 0) {
      const ageMs = Date.now() - statSync(lockPath).mtimeMs;
      return ageMs > STALE_LOCK_MS;
    }
    process.kill(pid, 0);
    return false;
  } catch (error) {
    return (error as NodeJS.ErrnoException)?.code === "ESRCH";
  }
}

function withExclusiveFileLock<T>(
  lockPath: string,
  conflictMessage: string,
  conflictDetails: Record<string, unknown>,
  fn: () => T,
): T {
  let fd: number | null = null;
  const maxAttempts = 40;
  for (let attempt = 0; attempt < maxAttempts; attempt += 1) {
    try {
      fd = openSync(lockPath, "wx");
      try {
        writeFileSync(fd, `${process.pid}\n`, "utf8");
      } catch (writeError) {
        try {
          closeSync(fd);
        } catch {
        }
        fd = null;
        try {
          unlinkSync(lockPath);
        } catch {
        }
        throw writeError;
      }
      break;
    } catch (error) {
      const code = (error as NodeJS.ErrnoException)?.code;
      if (code !== "EEXIST") throw error;
      if (isLockStale(lockPath)) {
        try {
          unlinkSync(lockPath);
        } catch {
        }
        if (attempt < maxAttempts - 1) continue;
      }
      if (attempt === maxAttempts - 1) {
        throw new VerificationError("verify.manifest-conflict", conflictMessage, {
          lock_path: lockPath,
          ...conflictDetails,
        });
      }
      const delayMs = 15 + Math.floor(Math.random() * 20);
      Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, delayMs);
    }
  }
  if (fd === null) {
    throw new VerificationError("verify.manifest-conflict", conflictMessage, {
      lock_path: lockPath,
      ...conflictDetails,
    });
  }
  try {
    return fn();
  } finally {
    try {
      closeSync(fd);
    } catch {
    }
    try {
      unlinkSync(lockPath);
    } catch {
    }
  }
}

function withManifestLock<T>(paths: EvidencePaths, fn: () => T): T {
  mkdirSync(paths.evidenceRoot, { recursive: true });
  const lockPath = join(paths.evidenceRoot, ".manifest.lock");
  return withExclusiveFileLock(
    lockPath,
    "Verification manifest is locked by another writer. Retry after the concurrent mstar verify command finishes.",
    { manifest_path: paths.manifestPath },
    fn,
  );
}

function validateBaseStatusInput(
  baseStatus: BaseStatus | undefined,
  baseReason: string | undefined,
): { baseStatus: BaseStatus | undefined; baseReason: string | undefined } {
  if (baseStatus !== undefined && !(BASE_STATUSES as readonly unknown[]).includes(baseStatus)) {
    throw new VerificationError(
      "verify.invalid-input",
      `baseStatus must be one of: ${BASE_STATUSES.join(", ")}.`,
      { field: "baseStatus", value: baseStatus },
    );
  }
  const trimmedReason = baseReason === undefined ? undefined : baseReason.trim();
  const normalizedReason = trimmedReason === undefined || trimmedReason === "" ? undefined : trimmedReason;
  if (baseStatus === "feature-absent" && normalizedReason === undefined) {
    throw new VerificationError(
      "verify.invalid-input",
      'baseStatus "feature-absent" requires a non-empty --base-reason "<proof>".',
      { field: "baseReason", base_status: baseStatus },
    );
  }
  return { baseStatus, baseReason: normalizedReason };
}

function resolveBaseState(
  existing: Pick<VerificationManifest, "base_status" | "base_reason"> | null,
  input: { baseStatus: BaseStatus | undefined; baseReason: string | undefined },
  pairedObservations: boolean,
): { base_status: BaseStatus | null; base_reason: string | null; changed: boolean } {
  const prevStatus = existing?.base_status ?? null;
  const prevReason = existing?.base_reason ?? null;
  let nextStatus = prevStatus;
  let nextReason = prevReason;

  if (input.baseStatus !== undefined) {
    nextStatus = input.baseStatus;
    nextReason =
      input.baseReason !== undefined
        ? input.baseReason
        : input.baseStatus === prevStatus
          ? prevReason
          : null;
  } else if (input.baseReason !== undefined) {
    nextReason = input.baseReason;
  } else if (pairedObservations && prevStatus !== "feature-absent") {
    nextStatus = "captured";
  }

  return {
    base_status: nextStatus,
    base_reason: nextReason,
    changed: nextStatus !== prevStatus || nextReason !== prevReason,
  };
}

function hasFeatureAbsentBaseline(baseStatus: BaseStatus | null, baseReason: string | null): boolean {
  return baseStatus === "feature-absent" && typeof baseReason === "string" && baseReason.trim() !== "";
}

function baseMissingRecovery(
  harnessRoot: string,
  workflowId: string,
  planId: string | undefined,
  baseSha: string | null | undefined,
): string {
  const resolvedHarness = resolve(harnessRoot);
  const wf = workflowId.trim() || "<workflow-id>";
  const trimmedPlan = planId?.trim() ?? "";
  const planFlag = trimmedPlan !== "" && trimmedPlan !== wf ? ` --plan ${trimmedPlan}` : "";
  const evidenceScope = trimmedPlan !== "" && trimmedPlan !== wf ? `${wf}/${trimmedPlan}` : wf;
  const shaLabel = baseSha !== null && baseSha !== undefined && baseSha.trim() !== "" ? baseSha.trim() : "<base_sha>";
  return (
    `Capture Base at ${shaLabel} into ${join(resolvedHarness, "evidence", evidenceScope, "base", "<attempt>")}/ ` +
    `and pass \`mstar verify packet --workflow ${wf}${planFlag} --cp <CPk> --base-observation <abs-path> --cp-observation <abs-path>\`; ` +
    `OR pass \`mstar verify packet --workflow ${wf}${planFlag} --cp <CPk> --observation <abs-path> --base-status feature-absent --base-reason "<proof>"\`.`
  );
}

type SddBoundaryContext = {
  harnessRoot: string;
  workflowId: string;
  planId?: string;
};

function normalizeForBoundaryCompare(value: string): string {
  return process.platform === "darwin" || process.platform === "win32" ? value.toLowerCase() : value;
}

function isSameOrInsideDir(candidate: string, dir: string): boolean {
  const rel = relative(normalizeForBoundaryCompare(dir), normalizeForBoundaryCompare(candidate));
  return rel === "" || (rel !== ".." && !rel.startsWith(`..${sep}`) && !isAbsolute(rel));
}

function realpathNearestAncestor(targetPath: string): string {
  const trailing: string[] = [];
  let cursor = resolve(targetPath);
  while (!existsSync(cursor)) {
    const parent = dirname(cursor);
    if (parent === cursor) return resolve(targetPath);
    trailing.unshift(basename(cursor));
    cursor = parent;
  }
  try {
    return join(realpathSync(cursor), ...trailing);
  } catch {
    return resolve(targetPath);
  }
}

function sddBoundaryRoots(harnessRoot: string): string[] {
  const lexicalHarness = resolve(harnessRoot);
  const roots = new Set<string>([join(lexicalHarness, "sdd")]);
  if (existsSync(lexicalHarness)) {
    try {
      roots.add(join(realpathSync(lexicalHarness), "sdd"));
    } catch {
    }
  }
  const lexicalSdd = join(lexicalHarness, "sdd");
  if (existsSync(lexicalSdd)) {
    try {
      roots.add(realpathSync(lexicalSdd));
    } catch {
    }
  }
  return [...roots];
}

function sddBoundaryRecovery(ctx: SddBoundaryContext): string {
  const resolvedHarness = resolve(ctx.harnessRoot);
  const wf = ctx.workflowId.trim() || "<workflow-id>";
  const trimmedPlan = ctx.planId?.trim() ?? "";
  if (trimmedPlan !== "" && trimmedPlan !== wf) {
    return `Store verification observations, captures, and blind verifier reports under ${join(resolvedHarness, "evidence", wf, trimmedPlan)}/{base,cp-<k>}/<attempt>/, then retry.`;
  }
  return `Store verification observations, captures, and blind verifier reports under ${join(resolvedHarness, "evidence", wf)}/{base,cp-<k>}/<attempt>/ (or ${join(resolvedHarness, "evidence", wf, "<plan-id>")}/{base,cp-<k>}/<attempt>/ when planId differs from workflowId), then retry.`;
}

function assertNotInsideSddDir(targetPath: string, ctx: SddBoundaryContext, field: string): void {
  const sddRoots = sddBoundaryRoots(ctx.harnessRoot);
  const lexicalTarget = resolve(targetPath);
  const candidates = new Set<string>([lexicalTarget, realpathNearestAncestor(lexicalTarget)]);
  if (existsSync(lexicalTarget)) {
    try {
      candidates.add(realpathSync(lexicalTarget));
    } catch {
    }
  }
  for (const candidate of candidates) {
    for (const sddRoot of sddRoots) {
      if (isSameOrInsideDir(candidate, sddRoot)) {
        throw new VerificationError(
          "verify.invalid-input",
          `${field} must not resolve inside the SDD directory (${sddRoot}). ${sddBoundaryRecovery(ctx)}`,
          { field, path: lexicalTarget, resolved_path: candidate, sdd_dir: sddRoot },
        );
      }
    }
  }
}

function assertPathInsideDir(
  targetPath: string,
  parentDir: string,
  what: string,
  dirLabel = "verification steering directory",
  dirDetailKey = "steering_dir",
): string {
  const resolvedParent = existsSync(parentDir) ? realpathSync(parentDir) : resolve(parentDir);
  const resolvedTarget = existsSync(targetPath) ? realpathSync(targetPath) : resolve(targetPath);
  const rel = relative(resolvedParent, resolvedTarget);
  if (rel === "" || rel.startsWith("..") || isAbsolute(rel)) {
    throw new VerificationError(
      "verify.invalid-input",
      `${what} resolves outside the ${dirLabel}.`,
      { path: targetPath, [dirDetailKey]: parentDir },
    );
  }
  return resolvedTarget;
}

function ensureReadableFile(filePath: string, field: string): string {
  if (typeof filePath !== "string" || filePath.trim() === "") {
    throw new VerificationError("verify.invalid-input", `${field} must be a non-empty file path.`, { field });
  }
  const resolved = resolve(filePath);
  if (!existsSync(resolved)) {
    throw new VerificationError("verify.invalid-input", `${field} does not exist: ${resolved}`, { field, path: resolved });
  }
  let stats;
  try {
    stats = statSync(resolved);
  } catch (error) {
    throw new VerificationError("verify.invalid-input", `${field} is not readable: ${(error as Error).message}`, {
      field,
      path: resolved,
    });
  }
  if (!stats.isFile()) {
    throw new VerificationError("verify.invalid-input", `${field} must be a regular file: ${resolved}`, {
      field,
      path: resolved,
    });
  }
  try {
    return readFileSync(resolved, "utf8");
  } catch (error) {
    throw new VerificationError("verify.invalid-input", `${field} could not be read: ${(error as Error).message}`, {
      field,
      path: resolved,
    });
  }
}

function resolveGoalContract(goal: string | undefined, goalFile: string | undefined): string | null {
  const inline = goal?.trim();
  if (inline) return inline;
  const file = goalFile?.trim();
  return file ? ensureReadableFile(file, "goalFile") : null;
}

function validatePrototypeRevision(value: string | undefined): string | undefined {
  if (value === undefined) return undefined;
  const trimmed = typeof value === "string" ? value.trim() : "";
  if (trimmed === "") {
    throw new VerificationError("verify.invalid-input", "prototypeRevision must be a non-empty string.", {
      field: "prototypeRevision",
    });
  }
  return trimmed;
}

function isPinnedPrototypeRevision(value: string): boolean {
  const trimmed = value.trim();
  return trimmed !== "" && trimmed !== "N/A" && trimmed !== "ad-hoc";
}

function validatePrototypeFile(value: string | undefined): string | undefined {
  if (value === undefined) return undefined;
  const trimmed = typeof value === "string" ? value.trim() : "";
  if (trimmed === "") {
    throw new VerificationError("verify.invalid-input", "prototypeFile must be a non-empty absolute file path.", {
      field: "prototypeFile",
    });
  }
  if (!isAbsolute(trimmed)) {
    throw new VerificationError("verify.invalid-input", `prototypeFile must be an absolute path: ${trimmed}`, {
      field: "prototypeFile",
      path: trimmed,
    });
  }
  const resolved = resolve(trimmed);
  if (!existsSync(resolved)) {
    throw new VerificationError("verify.invalid-input", `prototypeFile does not exist: ${resolved}`, {
      field: "prototypeFile",
      path: resolved,
    });
  }
  let stats;
  try {
    stats = statSync(resolved);
  } catch (error) {
    throw new VerificationError(
      "verify.invalid-input",
      `prototypeFile is not readable: ${(error as Error).message}`,
      { field: "prototypeFile", path: resolved },
    );
  }
  if (!stats.isFile()) {
    throw new VerificationError("verify.invalid-input", `prototypeFile must be a regular file: ${resolved}`, {
      field: "prototypeFile",
      path: resolved,
    });
  }
  let fd: number | null = null;
  try {
    fd = openSync(resolved, "r");
  } catch (error) {
    throw new VerificationError(
      "verify.invalid-input",
      `prototypeFile could not be opened for reading: ${(error as Error).message}`,
      { field: "prototypeFile", path: resolved },
    );
  } finally {
    if (fd !== null) {
      try {
        closeSync(fd);
      } catch {
      }
    }
  }
  return resolved;
}

function assertPrototypeRevisionMatches(
  workflowId: string,
  manifestPath: string,
  sourceKey: "existing_prototype_revision" | "plan_prototype_revision",
  recordedRevision: string,
  requestedRevision: string | undefined,
): void {
  if (requestedRevision === undefined) return;
  const conflicts =
    sourceKey === "existing_prototype_revision"
      ? isPinnedPrototypeRevision(recordedRevision)
      : recordedRevision !== "N/A";
  if (conflicts && requestedRevision !== recordedRevision) {
    throw new VerificationError(
      "verify.manifest-conflict",
      `Requested prototypeRevision conflicts with recorded baseline (${sourceKey}=${recordedRevision}, requested_prototype_revision=${requestedRevision}). Inspect with mstar verify status --workflow ${workflowId} and rerun with matching flags.`,
      {
        manifest_path: manifestPath,
        [sourceKey]: recordedRevision,
        requested_prototype_revision: requestedRevision,
      },
    );
  }
}

function stripHtmlComments(text: string): string {
  return text.replace(/<!--[\s\S]*?-->/g, "");
}

function extractLevel2SectionRaw(body: string, headingName: string): string[] | null {
  const lines = body.split(/\r?\n/);
  const inFence = fencedCodeTracker();
  let collecting = false;
  const collected: string[] = [];
  for (const line of lines) {
    const fenced = inFence(line);
    if (!fenced) {
      const heading = /^ {0,3}(#{1,6})\s+(.*?)\s*#*\s*$/.exec(line);
      if (heading !== null) {
        const level = heading[1]!.length;
        const name = heading[2]!.trim();
        if (!collecting && level === 2 && name === headingName) {
          collecting = true;
          continue;
        }
        if (collecting && level <= 2) {
          break;
        }
      }
    }
    if (collecting) collected.push(line);
  }
  return collecting ? collected : null;
}

function extractLevel2SectionVisible(body: string, headingName: string): string[] | null {
  const raw = extractLevel2SectionRaw(body, headingName);
  if (raw === null) return null;
  const cleaned = stripHtmlComments(raw.join("\n"));
  const inFence = fencedCodeTracker();
  const visible: string[] = [];
  for (const line of cleaned.split(/\r?\n/)) {
    if (inFence(line)) continue;
    const trimmed = line.trim();
    if (trimmed !== "") visible.push(trimmed);
  }
  return visible;
}

function isPlaceholder(value: string): boolean {
  const trimmed = value.trim();
  return trimmed === "" || /^<.*>$|^\[.*\]$/.test(trimmed);
}

function parseDeclaredCheckpoints(body: string, warnings?: string[]): string[] {
  const section = extractLevel2SectionVisible(body, "Verification Checkpoints");
  if (section === null) return [];
  const bulletPattern = /^\s*[-*+]\s+(CP\d+)\s*:\s*(\S.*)$/i;
  const headingPattern = /^\s*#{3,6}\s+(CP\d+)\b/i;
  const tableRowPattern = /^\s*\|\s*`?(CP\d+)`?\s*\|/i;
  const seen = new Set<string>();
  const checkpoints: string[] = [];
  const addId = (rawId: string): string => {
    const id = rawId.toUpperCase();
    if (!seen.has(id)) {
      seen.add(id);
      checkpoints.push(id);
    }
    return id;
  };
  for (const line of section) {
    const bulletMatch = bulletPattern.exec(line);
    if (bulletMatch !== null) {
      const id = addId(bulletMatch[1]!);
      const rest = bulletMatch[2]!.trim();
      const probeMatch = /(?:^|;)\s*probe\s*=\s*([^;]*)/i.exec(rest);
      if (probeMatch !== null && isPlaceholder(probeMatch[1]!)) {
        warnings?.push(`Checkpoint ${id} has an empty or placeholder probe= value under ## Verification Checkpoints.`);
      }
      continue;
    }
    const headingMatch = headingPattern.exec(line);
    if (headingMatch !== null) {
      addId(headingMatch[1]!);
      continue;
    }
    const tableMatch = tableRowPattern.exec(line);
    if (tableMatch !== null) {
      addId(tableMatch[1]!);
    }
  }
  return checkpoints;
}

function extractCheckpointScope(body: string, cp: string): { inSlice: string | null; deferred: string | null } {
  const section = extractLevel2SectionVisible(body, "Verification Checkpoints");
  if (section === null) return { inSlice: null, deferred: null };
  const target = normalizeCp(cp);
  const pattern = /^\s*[-*+]\s+(CP\d+)\s*:\s*(\S.*)$/i;
  for (const line of section) {
    const match = pattern.exec(line);
    if (match === null || match[1]!.toUpperCase() !== target) continue;
    const rest = match[2]!.trim();
    const inSliceMatch = /(?:^|;)\s*in[_-]?slice\s*=\s*([^;]*)/i.exec(rest);
    const deferredMatch = /(?:^|;)\s*deferred\s*=\s*([^;]*)/i.exec(rest);
    const inSlice = inSliceMatch?.[1]?.trim() || rest;
    const deferred = deferredMatch?.[1]?.trim() || null;
    return { inSlice, deferred };
  }
  return { inSlice: null, deferred: null };
}

function parseAsyncConfig(
  body: string,
  baseShaFallback: string,
  baseShaOverride: string | undefined,
  warnings: string[],
): VerificationAsyncConfig {
  const section = extractLevel2SectionVisible(body, "Async Verification");
  if (section === null) {
    warnings.push("async-sidecar plan is missing ## Async Verification section; initialized with default placeholders.");
    return {
      base_sha: baseShaOverride?.trim() || baseShaFallback,
      bootstrap: "unspecified",
      probe: "unspecified",
      scenarios: "unspecified",
      redaction: "unspecified",
    };
  }
  const parsed: Record<string, string> = {};
  for (const field of ASYNC_FIELDS) {
    if (field === "base_sha" && typeof baseShaOverride === "string" && baseShaOverride.trim() !== "") {
      parsed[field] = baseShaOverride.trim();
      continue;
    }
    const pattern = new RegExp(`^\\s*(?:[-*+]\\s+)?(?:\\*\\*)?${field}(?:\\*\\*)?\\s*:\\s*(.*)$`);
    let found: string | null = null;
    for (const line of section) {
      const match = pattern.exec(line);
      if (match === null) continue;
      const value = match[1]!.trim();
      if (!isPlaceholder(value)) {
        found = value;
        break;
      }
    }
    if (found === null) {
      if (field === "base_sha") {
        parsed[field] = baseShaFallback;
        warnings.push(`## Async Verification is missing base_sha; defaulted to ${baseShaFallback}.`);
      } else {
        parsed[field] = "unspecified";
        warnings.push(`## Async Verification is missing or has a placeholder value for "${field}"; defaulted to "unspecified".`);
      }
    } else {
      parsed[field] = found;
    }
  }
  return parsed as VerificationAsyncConfig;
}

function parsePlanDocument(planFilePath: string): { frontmatter: Record<string, unknown>; body: string; resolvedPath: string } {
  const resolvedPath = resolve(planFilePath);
  const raw = ensureReadableFile(resolvedPath, "planFilePath");
  const { frontmatter, body } = extractFrontmatterAndBody(raw);
  let parsed: Record<string, unknown> = {};
  if (frontmatter.trim() !== "") {
    try {
      parsed = parseDocumentFrontmatter(frontmatter, resolvedPath);
    } catch (error) {
      throw new VerificationError("verify.invalid-input", `Failed to parse plan frontmatter: ${(error as Error).message}`, {
        path: resolvedPath,
      });
    }
  }
  return { frontmatter: parsed, body, resolvedPath };
}

/** Read a plan file's declared `verification_cadence` frontmatter value without touching evidence state. */
export function readPlanVerificationCadence(planFilePath: string): string | null {
  let raw: string;
  try {
    raw = readFileSync(planFilePath, "utf8");
  } catch {
    return null;
  }
  try {
    const split = extractFrontmatterAndBody(raw);
    if (split.frontmatter.trim() === "") return null;
    const frontmatter = parseDocumentFrontmatter(split.frontmatter, planFilePath);
    return typeof frontmatter.verification_cadence === "string" && frontmatter.verification_cadence.trim() !== ""
      ? frontmatter.verification_cadence.trim()
      : null;
  } catch {
    return null;
  }
}

function normalizeCp(cp: string): string {
  return cp.trim().toUpperCase();
}

function isValidManifest(value: unknown): value is VerificationManifest {
  if (typeof value !== "object" || value === null) return false;
  const obj = value as Record<string, unknown>;
  return (
    obj.version === 1 &&
    typeof obj.workflow_id === "string" &&
    obj.workflow_id.trim() !== "" &&
    typeof obj.plan_id === "string" &&
    obj.plan_id.trim() !== "" &&
    typeof obj.plan_path === "string" &&
    (obj.prototype_file === undefined || obj.prototype_file === null || typeof obj.prototype_file === "string") &&
    (obj.goal_contract === undefined || obj.goal_contract === null || typeof obj.goal_contract === "string") &&
    (obj.base_status === undefined || obj.base_status === null || (BASE_STATUSES as readonly unknown[]).includes(obj.base_status)) &&
    (obj.base_reason === undefined || obj.base_reason === null || typeof obj.base_reason === "string") &&
    (VERIFICATION_CADENCES as readonly unknown[]).includes(obj.verification_cadence) &&
    Array.isArray(obj.declared_checkpoints) &&
    Array.isArray(obj.attempts) &&
    Array.isArray(obj.memos)
  );
}

function readManifest(paths: EvidencePaths): VerificationManifest {
  if (!existsSync(paths.manifestPath)) {
    throw new VerificationError(
      "verify.manifest-not-found",
      "Verification manifest does not exist. Initialize verification with mstar verify init --workflow <workflow-id> --plan <plan-id> before proceeding.",
      { manifest_path: paths.manifestPath },
    );
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(readFileSync(paths.manifestPath, "utf8"));
  } catch (error) {
    throw new VerificationError(
      "verify.invalid-input",
      `Verification manifest contains invalid JSON: ${(error as Error).message}`,
      { manifest_path: paths.manifestPath },
    );
  }
  if (!isValidManifest(parsed)) {
    throw new VerificationError("verify.invalid-input", "Verification manifest has an unsupported shape or missing required fields.", {
      manifest_path: paths.manifestPath,
    });
  }
  if (typeof parsed.prototype_file !== "string") parsed.prototype_file = null;
  if (typeof parsed.goal_contract !== "string") parsed.goal_contract = null;
  if (
    parsed.base_status === undefined ||
    parsed.base_status === null ||
    !(BASE_STATUSES as readonly unknown[]).includes(parsed.base_status)
  ) {
    parsed.base_status = null;
  }
  if (typeof parsed.base_reason !== "string") parsed.base_reason = null;
  return parsed;
}

function nextSequenceId(existing: readonly string[], prefix: string): string {
  const pattern = new RegExp(`^${prefix}-(\\d+)$`);
  let max = 0;
  for (const id of existing) {
    const match = pattern.exec(id);
    if (match === null) continue;
    const num = Number.parseInt(match[1]!, 10);
    if (Number.isFinite(num) && num > max) max = num;
  }
  return `${prefix}-${String(max + 1).padStart(3, "0")}`;
}

function packetAttemptIdsOnDisk(packetsDir: string): string[] {
  if (!existsSync(packetsDir)) return [];
  const ids: string[] = [];
  for (const entry of readdirSync(packetsDir)) {
    const match = /-(att-\d+)\.md$/i.exec(entry);
    if (match !== null) ids.push(match[1]!.toLowerCase());
  }
  return ids;
}

function packetHasAttemptIdOnDisk(packetsDir: string, attemptId: string): boolean {
  if (!existsSync(packetsDir)) return false;
  const suffix = `-${attemptId.toLowerCase()}.md`;
  for (const entry of readdirSync(packetsDir)) {
    if (entry.toLowerCase().endsWith(suffix)) return true;
  }
  return false;
}

function memoIdsOnDisk(steeringDir: string): string[] {
  if (!existsSync(steeringDir)) return [];
  const ids: string[] = [];
  for (const entry of readdirSync(steeringDir)) {
    const match = /^(memo-\d+)\.md$/i.exec(entry);
    if (match !== null) ids.push(match[1]!.toLowerCase());
  }
  return ids;
}

function cell(value: string | null | undefined): string {
  if (value === null || value === undefined || value.trim() === "") return "-";
  return value.replace(/\r?\n/g, " ").replace(/\|/g, "\\|").trim();
}

function countPairedAttempts(manifest: VerificationManifest): number {
  return manifest.attempts.filter(
    (attempt) => attempt.base_observation_path !== null && attempt.cp_observation_path !== null,
  ).length;
}

const ZH_RESOLUTION_HEADING = "\u5904\u7F6E\u7ED3\u679C";

function resolveVerificationLang(
  harnessRoot: string,
  explicitLang?: ProcessLanguage,
  userHome?: string,
  env?: Record<string, string | undefined>,
): ProcessLanguage {
  return resolveLanguagePreferences({
    harnessDir: harnessRoot,
    explicitProcess: explicitLang,
    userHome,
    env,
  }).process;
}

function renderDigest(manifest: VerificationManifest, lang: ProcessLanguage = "en"): string {
  const isZh = lang === "zh";
  const openCount = manifest.memos.filter((m) => m.status === "open").length;
  const pairedCount = countPairedAttempts(manifest);
  const goalContractSummary =
    manifest.goal_contract === null || manifest.goal_contract.trim() === ""
      ? "N/A"
      : manifest.goal_contract.replace(/\r?\n/g, " ").trim();
  const lines: string[] = [
    isZh
      ? `# \u9A8C\u8BC1\u6458\u8981\uFF1A${manifest.workflow_id}`
      : `# Verification Digest: ${manifest.workflow_id}`,
    "",
    `- plan_id: ${manifest.plan_id}`,
    `- verification_cadence: ${manifest.verification_cadence}`,
    `- verification_surface: ${manifest.verification_surface}`,
    `- goal_contract_revision: ${manifest.goal_contract_revision}`,
    `- prototype_revision: ${manifest.prototype_revision}`,
    `- prototype_file: ${manifest.prototype_file ?? "N/A"}`,
    `- goal_contract: ${goalContractSummary}`,
    `- base_sha: ${manifest.base_sha ?? "N/A"}`,
    `- base_status: ${manifest.base_status ?? "N/A"}`,
    `- base_reason: ${manifest.base_reason !== null ? cell(manifest.base_reason) : "N/A"}`,
    `- declared_checkpoints: ${manifest.declared_checkpoints.length > 0 ? manifest.declared_checkpoints.join(", ") : "N/A"}`,
    `- attempts: ${manifest.attempts.length}`,
    `- paired_captures: ${pairedCount} / ${manifest.attempts.length}`,
    `- open_memos: ${openCount}`,
    `- updated_at: ${manifest.updated_at}`,
    "",
    isZh ? "## \u9A8C\u8BC1\u5C1D\u8BD5" : "## Attempts",
    "",
    isZh
      ? "| \u5C1D\u8BD5 ID | \u68C0\u67E5\u70B9 | CP SHA | \u5224\u5B9A | \u76F2\u5305 | \u62A5\u544A | \u6458\u8981 | \u53CD\u4F8B / \u7F3A\u53E3 | L4 \u8303\u56F4 | \u53EF\u8BC1\u4F2A\u8BC1\u636E | \u8BB0\u5F55\u65F6\u95F4 |"
      : "| Attempt | CP | CP SHA | Verdict | Packet | Report | Summary | Counterexample / Gap | L4 Scope | Ability-to-Fail | Recorded At |",
    "| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |",
  ];
  if (manifest.attempts.length === 0) {
    lines.push(
      isZh
        ? "| - | - | - | - | - | - | - | \u6682\u65E0\u8BB0\u5F55 | - | - | - |"
        : "| - | - | - | - | - | - | - | No attempts recorded | - | - | - |",
    );
  } else {
    for (const attempt of manifest.attempts) {
      const note = attempt.counterexample ?? attempt.gap ?? "-";
      lines.push(
        `| ${cell(attempt.attempt_id)} | ${cell(attempt.cp)} | ${cell(attempt.cp_sha)} | ${cell(attempt.verdict)} | ${cell(attempt.packet_path)} | ${cell(attempt.report_path)} | ${cell(attempt.summary)} | ${cell(note)} | ${cell(attempt.reusable_l4_scope)} | ${cell(attempt.ability_to_fail ?? null)} | ${cell(attempt.recorded_at)} |`,
      );
    }
  }
  lines.push(
    "",
    isZh ? "## \u7EA0\u504F\u5907\u5FD8\u5F55" : "## Steering Memos",
    "",
    isZh
      ? "| \u5907\u5FD8\u5F55 | \u72B6\u6001 | \u68C0\u67E5\u70B9 | CP SHA | \u5C1D\u8BD5 ID | \u5224\u5B9A | \u5904\u7F6E | \u6062\u590D\u5C1D\u8BD5 | \u6062\u590D CP SHA | \u5907\u6CE8 |"
      : "| Memo | Status | CP | CP SHA | Attempt | Verdict | Disposition | Recovery Attempt | Recovery CP SHA | Note |",
    "| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |",
  );
  if (manifest.memos.length === 0) {
    lines.push(
      isZh
        ? "| - | - | - | - | - | - | - | - | - | \u6682\u65E0\u5907\u5FD8\u5F55 |"
        : "| - | - | - | - | - | - | - | - | - | No memos recorded |",
    );
  } else {
    for (const memo of manifest.memos) {
      lines.push(
        `| ${cell(memo.memo_id)} | ${cell(memo.status)} | ${cell(memo.cp)} | ${cell(memo.cp_sha)} | ${cell(memo.attempt_id)} | ${cell(memo.verdict)} | ${cell(memo.disposition)} | ${cell(memo.recovery_attempt_id)} | ${cell(memo.recovery_cp_sha)} | ${cell(memo.recovery_note ?? memo.counterexample)} |`,
      );
    }
  }
  lines.push("");
  return lines.join("\n");
}

function renderDiffIndex(manifest: VerificationManifest, lang: ProcessLanguage = "en"): string | null {
  const paired = manifest.attempts.filter(
    (attempt) => attempt.base_observation_path !== null && attempt.cp_observation_path !== null,
  );
  if (paired.length === 0) return null;
  const isZh = lang === "zh";
  const lines: string[] = [
    isZh
      ? `# \u9A8C\u8BC1\u5DEE\u5F02\u7D22\u5F15\uFF1A${manifest.workflow_id}`
      : `# Verification Diff Index: ${manifest.workflow_id}`,
    "",
    `- plan_id: ${manifest.plan_id}`,
    `- base_sha: ${manifest.base_sha ?? "N/A"}`,
    "",
    isZh
      ? "| \u5C1D\u8BD5 ID | \u68C0\u67E5\u70B9 | CP SHA | \u5224\u5B9A | \u57FA\u7EBF\u89C2\u6D4B | \u68C0\u67E5\u70B9\u89C2\u6D4B | \u76F2\u5305 | \u62A5\u544A |"
      : "| Attempt | CP | CP SHA | Verdict | Base Observation | CP Observation | Packet | Report |",
    "| --- | --- | --- | --- | --- | --- | --- | --- |",
  ];
  for (const attempt of paired) {
    lines.push(
      `| ${cell(attempt.attempt_id)} | ${cell(attempt.cp)} | ${cell(attempt.cp_sha)} | ${cell(attempt.verdict)} | ${cell(attempt.base_observation_path)} | ${cell(attempt.cp_observation_path)} | ${cell(attempt.packet_path)} | ${cell(attempt.report_path)} |`,
    );
  }
  lines.push("");
  return lines.join("\n");
}

function observationRecoveryHint(field: string): string {
  if (field === "baseObservationPath" || field === "cpObservationPath") {
    return "Capture clean observation files without source files, diff headers, or review reports, and retry mstar verify packet --workflow <workflow-id> --cp <CPk> --base-observation <abs-path> --cp-observation <abs-path>.";
  }
  return "Capture a clean observation file or inline text without source files, diff headers, or review reports, and retry mstar verify packet --workflow <workflow-id> --cp <CPk> --observation <abs-path> (or --observation-text <text>, or --base-observation <abs-path> --cp-observation <abs-path>).";
}

function checkObservationPathRules(
  candidatePath: string,
  field: string,
  resolvedPath: string,
  realPath: string,
  warnings: string[],
): void {
  const normalized = candidatePath.replace(/\\/g, "/");
  const name = basename(normalized);
  const recovery = observationRecoveryHint(field);
  for (const pattern of HARD_CONTAMINATED_BASENAME_PATTERNS) {
    if (pattern.test(name)) {
      throw new VerificationError(
        "verify.packet-contaminated",
        `Observation path is contaminated with a disallowed review, diff, or report artifact. ${recovery}`,
        { field, path: resolvedPath, real_path: realPath, matched_rule: `filename:${pattern.source}` },
      );
    }
  }
  if (SOURCE_EXT_RE.test(name)) {
    throw new VerificationError(
      "verify.packet-contaminated",
      `Observation path is contaminated because it points to a source code file. ${recovery}`,
      { field, path: resolvedPath, real_path: realPath, matched_rule: "ext:source-code" },
    );
  }
  if (/(?:^|\/)review(?:\/|$)/i.test(normalized)) {
    warnings.push(`Observation path "${candidatePath}" lies under /review/; double-check that this blind packet contains no review commentary.`);
  }
}

function checkObservationTextRules(
  content: string,
  field: string,
  resolvedPath: string | null,
  realPath: string | null,
  warnings: string[],
): void {
  const recovery = observationRecoveryHint(field);
  if (content.includes("diff --git ")) {
    throw new VerificationError(
      "verify.packet-contaminated",
      `Observation content is contaminated with a raw git diff header ("diff --git "). ${recovery}`,
      { field, ...(resolvedPath === null ? {} : { path: resolvedPath, real_path: realPath }), matched_marker: "diff --git " },
    );
  }
  for (const marker of SOFT_CONTAMINATED_TEXT_MARKERS) {
    if (marker.test(content)) {
      warnings.push(`Observation content contains borderline marker "${marker.label}"; double-check blind-packet cleanliness.`);
    }
  }
}

function inspectObservationFile(
  filePath: string,
  field: string,
  sddCtx: SddBoundaryContext,
): { resolvedPath: string; content: string; warnings: string[] } {
  if (typeof filePath !== "string" || filePath.trim() === "") {
    throw new VerificationError("verify.invalid-input", `${field} must be a non-empty file path.`, { field });
  }
  assertNotInsideSddDir(filePath, sddCtx, field);
  const resolvedPath = resolve(filePath);
  if (!existsSync(resolvedPath)) {
    throw new VerificationError("verify.invalid-input", `${field} does not exist: ${resolvedPath}`, { field, path: resolvedPath });
  }
  const lstat = lstatSync(resolvedPath);
  const realPath = realpathSync(resolvedPath);
  const warnings: string[] = [];

  checkObservationPathRules(resolvedPath, field, resolvedPath, realPath, warnings);
  if (lstat.isSymbolicLink() || realPath !== resolvedPath) {
    checkObservationPathRules(realPath, field, resolvedPath, realPath, warnings);
  }
  const content = ensureReadableFile(resolvedPath, field);
  checkObservationTextRules(content, field, resolvedPath, realPath, warnings);
  return { resolvedPath, content, warnings };
}

function formatMemoFile(
  manifest: VerificationManifest,
  memo: VerificationMemo,
  attempt: VerificationAttempt,
  lang: ProcessLanguage = "en",
): string {
  const isZh = lang === "zh";
  const title = isZh
    ? memo.verdict === "goal-or-assumption-break"
      ? `\u5347\u7EA7\u5361\u7247 ${memo.memo_id}`
      : `\u7EA0\u504F\u5907\u5FD8\u5F55 ${memo.memo_id}`
    : memo.verdict === "goal-or-assumption-break"
      ? `Owner Escalation Card ${memo.memo_id}`
      : `Steering Memo ${memo.memo_id}`;
  const planHint = manifest.plan_id !== manifest.workflow_id ? ` --plan ${manifest.plan_id}` : "";
  const lines = [
    "---",
    `memo_id: ${memo.memo_id}`,
    `status: ${memo.status}`,
    `cp: ${memo.cp}`,
    `cp_sha: ${memo.cp_sha}`,
    `attempt_id: ${memo.attempt_id}`,
    `verdict: ${memo.verdict}`,
    `disposition: ${memo.disposition ?? "pending"}`,
    "---",
    "",
    `# ${title}`,
    "",
    `- workflow_id: ${manifest.workflow_id}`,
    `- plan_id: ${manifest.plan_id}`,
    `- created_at: ${memo.created_at}`,
    "",
    // Keep exact English heading: packages/engine/src/domains/view/decisions.ts matches /^##\s+Finding\s*$/m.
    "## Finding",
    "",
    memo.counterexample ?? attempt.gap ?? attempt.summary ?? (
      isZh ? "\u672A\u63D0\u4F9B\u53CD\u4F8B\u8BE6\u60C5\u3002" : "No counterexample detail provided."
    ),
    "",
    isZh ? "## \u8BC1\u636E\u6307\u9488" : "## Evidence Pointers",
    "",
    `- report_path: ${attempt.report_path ?? "N/A"}`,
    `- packet_path: ${attempt.packet_path ?? "N/A"}`,
    `- base_observation_path: ${attempt.base_observation_path ?? "N/A"}`,
    `- cp_observation_path: ${attempt.cp_observation_path ?? "N/A"}`,
    "",
    isZh ? "## \u6062\u590D\u64CD\u4F5C" : "## Recovery",
    "",
    isZh ? "\u4F7F\u7528\u4EE5\u4E0B\u547D\u4EE4\u5904\u7F6E\u6B64\u5907\u5FD8\u5F55\uFF1A" : "Resolve this memo using:",
    "",
    isZh
      ? `- \`mstar verify resolve-memo --workflow <workflow-id>${planHint} --memo <memo-id> --disposition fixed-and-reverified\`\uFF08\u81EA\u52A8\u7ED1\u5B9A\u5931\u8D25\u540E\u540C\u4E00\u68C0\u67E5\u70B9\u7684\u6700\u65B0 on-track \u5C1D\u8BD5\uFF0C\u6216\u663E\u5F0F\u4F20\u5165 \`--recovery-attempt <attempt-id>\` / \`--reason <text>\`\uFF09`
      : `- \`mstar verify resolve-memo --workflow <workflow-id>${planHint} --memo <memo-id> --disposition fixed-and-reverified\` (auto-binds latest post-failure on-track attempt, or pass \`--recovery-attempt <attempt-id>\` / \`--reason <text>\`)`,
    `- \`mstar verify resolve-memo --workflow <workflow-id>${planHint} --memo <memo-id> --disposition plan-reopened --reason <reopen-record>\``,
    `- \`mstar verify resolve-memo --workflow <workflow-id>${planHint} --memo <memo-id> --disposition owner-waived --reason <owner-rationale>\``,
    "",
  ];
  return lines.join("\n");
}

function formatChannelMessage(
  manifest: VerificationManifest,
  memo: VerificationMemo,
  attempt: VerificationAttempt,
  lang: ProcessLanguage = "en",
): string {
  const isZh = lang === "zh";
  const header = isZh
    ? memo.verdict === "goal-or-assumption-break"
      ? `[\u5347\u7EA7\u5361\u7247] ${memo.memo_id} (${manifest.workflow_id} / ${manifest.plan_id})`
      : `[\u7EA0\u504F\u5907\u5FD8\u5F55] ${memo.memo_id} (${manifest.workflow_id} / ${manifest.plan_id})`
    : memo.verdict === "goal-or-assumption-break"
      ? `[Owner Escalation Card] ${memo.memo_id} (${manifest.workflow_id} / ${manifest.plan_id})`
      : `[Steering Memo] ${memo.memo_id} (${manifest.workflow_id} / ${manifest.plan_id})`;
  return isZh
    ? [
        header,
        `\u68C0\u67E5\u70B9: ${memo.cp} @ ${memo.cp_sha} | \u5C1D\u8BD5: ${memo.attempt_id} | \u5224\u5B9A: ${memo.verdict}`,
        `\u53CD\u4F8B: ${memo.counterexample ?? attempt.gap ?? attempt.summary ?? "\u8BE6\u89C1\u62A5\u544A"}`,
        `\u5907\u5FD8\u5F55: ${memo.memo_path}`,
        `\u62A5\u544A: ${attempt.report_path ?? "N/A"}`,
      ].join("\n")
    : [
        header,
        `CP: ${memo.cp} @ ${memo.cp_sha} | Attempt: ${memo.attempt_id} | Verdict: ${memo.verdict}`,
        `Counterexample: ${memo.counterexample ?? attempt.gap ?? attempt.summary ?? "See report"}`,
        `Memo: ${memo.memo_path}`,
        `Report: ${attempt.report_path ?? "N/A"}`,
      ].join("\n");
}

function replaceOrAppendResolution(body: string, resolutionBlock: string): string {
  const lines = body.split(/\r?\n/);
  const inFence = fencedCodeTracker();
  let start = -1;
  let end = lines.length;
  for (let i = 0; i < lines.length; i += 1) {
    const line = lines[i]!;
    if (inFence(line)) continue;
    const heading = /^ {0,3}(#{1,6})\s+(.*?)\s*#*\s*$/.exec(line);
    if (heading === null) continue;
    const level = heading[1]!.length;
    const name = heading[2]!.trim();
    if (start === -1 && level === 2 && (name === "Resolution" || name === ZH_RESOLUTION_HEADING)) {
      start = i;
    } else if (start !== -1 && level <= 2) {
      end = i;
      break;
    }
  }
  if (start === -1) {
    return `${body.trimEnd()}\n${resolutionBlock}`;
  }
  const before = lines.slice(0, start).join("\n").trimEnd();
  const after = lines.slice(end).join("\n").trim();
  const parts = [before, resolutionBlock.trim()];
  if (after !== "") parts.push(after);
  return `${parts.filter((p) => p !== "").join("\n\n")}\n`;
}

function rewriteMemoHeaderFields(header: string, disposition: string, ensurePresent: boolean): string {
  let sawStatus = false;
  let updated = header.replace(
    /^((?:[-*+]\s+)?(?:\*\*)?status(?:\*\*)?\s*:\s*)["']?[^"'\r\n]*?["']?\s*$/gim,
    (_match, prefix: string) => {
      sawStatus = true;
      return `${prefix}resolved`;
    },
  );
  if (!sawStatus && ensurePresent) {
    updated = updated.trim() === "" ? "status: resolved" : `${updated.trimEnd()}\nstatus: resolved`;
  }
  let sawDisposition = false;
  updated = updated.replace(
    /^((?:[-*+]\s+)?(?:\*\*)?disposition(?:\*\*)?\s*:\s*)["']?[^"'\r\n]*?["']?\s*$/gim,
    (_match, prefix: string) => {
      sawDisposition = true;
      return `${prefix}${disposition}`;
    },
  );
  if (!sawDisposition && ensurePresent) {
    updated = updated.trim() === "" ? `disposition: ${disposition}` : `${updated.trimEnd()}\ndisposition: ${disposition}`;
  }
  return updated;
}

function resolveMemoFileWithResolution(memo: VerificationMemo, lang: ProcessLanguage = "en"): string {
  const isZh = lang === "zh";
  const raw = readFileSync(memo.memo_path, "utf8");
  const { frontmatter, body, fenced } = extractFrontmatterAndBody(raw);
  const disposition = memo.disposition ?? "pending";
  const resolutionBlock = isZh
    ? [
        "",
        `## ${ZH_RESOLUTION_HEADING}`,
        "",
        "\u8BE5\u5907\u5FD8\u5F55\u5DF2\u5904\u7F6E\uFF08\u539F\u6709\u5931\u8D25\u5C1D\u8BD5\u4FDD\u6301\u4E0D\u53EF\u53D8\uFF09\uFF1A",
        "",
        "- status: resolved",
        `- disposition: ${memo.disposition ?? "N/A"}`,
        `- recovery_attempt_id: ${memo.recovery_attempt_id ?? "N/A"}`,
        `- recovery_cp_sha: ${memo.recovery_cp_sha ?? "N/A"}`,
        `- recovery_note: ${memo.recovery_note ?? "N/A"}`,
        `- resolved_at: ${memo.resolved_at ?? "N/A"}`,
        "",
      ].join("\n")
    : [
        "",
        "## Resolution",
        "",
        "- status: resolved",
        `- disposition: ${memo.disposition ?? "N/A"}`,
        `- recovery_attempt_id: ${memo.recovery_attempt_id ?? "N/A"}`,
        `- recovery_cp_sha: ${memo.recovery_cp_sha ?? "N/A"}`,
        `- recovery_note: ${memo.recovery_note ?? "N/A"}`,
        `- resolved_at: ${memo.resolved_at ?? "N/A"}`,
        "",
      ].join("\n");
  if (fenced) {
    const updatedFrontmatter = rewriteMemoHeaderFields(frontmatter, disposition, true);
    return `---\n${updatedFrontmatter}\n---\n${replaceOrAppendResolution(body, resolutionBlock)}`;
  }
  const boundary = /\r?\n##\s+/.exec(raw);
  const headerEnd = boundary === null ? raw.length : boundary.index;
  const updatedHeader = rewriteMemoHeaderFields(raw.slice(0, headerEnd), disposition, false);
  return replaceOrAppendResolution(`${updatedHeader}${raw.slice(headerEnd)}`, resolutionBlock);
}

function parseHeaderField(header: string, field: string): string | null {
  const match = new RegExp(`^(?:[-*+]\\s+)?(?:\\*\\*)?${field}(?:\\*\\*)?\\s*:\\s*["']?([^"'\\r\\n]*?)["']?\\s*$`, "im").exec(header);
  const value = match?.[1]?.trim() ?? "";
  return value === "" ? null : value;
}

function loadDiskMemoById(steeringDir: string, memoId: string): VerificationMemo | null {
  if (!existsSync(steeringDir)) return null;
  const candidates: string[] = [];
  const direct = join(steeringDir, `${memoId}.md`);
  if (existsSync(direct)) candidates.push(direct);
  for (const entry of readdirSync(steeringDir)) {
    if (!entry.endsWith(".md")) continue;
    const fullPath = join(steeringDir, entry);
    if (!candidates.includes(fullPath)) candidates.push(fullPath);
  }
  for (const fullPath of candidates) {
    let safePath: string;
    try {
      safePath = assertPathInsideDir(fullPath, steeringDir, "memo_path");
      if (!statSync(safePath).isFile()) continue;
    } catch {
      continue;
    }
    let content: string;
    try {
      content = readFileSync(safePath, "utf8");
    } catch {
      continue;
    }
    const { frontmatter, body, fenced } = extractFrontmatterAndBody(content);
    const header = fenced ? frontmatter : body.split(/\r?\n##\s+/)[0] ?? "";
    const parsedId = parseHeaderField(header, "memo_id");
    const stem = basename(safePath, ".md");
    const resolvedId = parsedId ?? stem;
    if (resolvedId !== memoId) continue;

    const rawStatus = parseHeaderField(header, "status")?.toLowerCase();
    const status: "open" | "resolved" = rawStatus === "resolved" ? "resolved" : "open";
    const rawVerdict = parseHeaderField(header, "verdict");
    const verdict: VerificationVerdict =
      rawVerdict !== null && (VERIFICATION_VERDICTS as readonly string[]).includes(rawVerdict)
        ? (rawVerdict as VerificationVerdict)
        : "impl-drift";
    const rawDisp = parseHeaderField(header, "disposition");
    const disposition: MemoDisposition | null =
      rawDisp !== null && (MEMO_DISPOSITIONS as readonly string[]).includes(rawDisp)
        ? (rawDisp as MemoDisposition)
        : null;
    const resolutionSection =
      (extractLevel2SectionVisible(body, "Resolution") ??
        extractLevel2SectionVisible(body, ZH_RESOLUTION_HEADING))?.join("\n") ?? "";
    const recoveryAttemptId =
      parseHeaderField(resolutionSection, "recovery_attempt_id") ??
      parseHeaderField(header, "recovery_attempt_id");
    const recoveryCpSha =
      parseHeaderField(resolutionSection, "recovery_cp_sha") ??
      parseHeaderField(header, "recovery_cp_sha");
    const recoveryNote =
      parseHeaderField(resolutionSection, "recovery_note") ??
      parseHeaderField(header, "recovery_note");
    const resolvedAt =
      parseHeaderField(resolutionSection, "resolved_at") ??
      parseHeaderField(header, "resolved_at");
    return {
      memo_id: resolvedId,
      status,
      cp: parseHeaderField(header, "cp") ?? "unspecified",
      cp_sha: parseHeaderField(header, "cp_sha") ?? "",
      attempt_id: parseHeaderField(header, "attempt_id") ?? "",
      verdict,
      memo_path: safePath,
      counterexample: parseHeaderField(header, "counterexample"),
      disposition,
      recovery_cp_sha: recoveryCpSha === "N/A" ? null : recoveryCpSha,
      recovery_attempt_id: recoveryAttemptId === "N/A" ? null : recoveryAttemptId,
      recovery_note: recoveryNote === "N/A" ? null : recoveryNote,
      created_at: parseHeaderField(header, "created_at") ?? new Date().toISOString(),
      resolved_at: resolvedAt === "N/A" ? null : resolvedAt,
    };
  }
  return null;
}

function isFileStatusOpen(content: string): { open: boolean; memoId: string | null } {
  const { frontmatter, body, fenced } = extractFrontmatterAndBody(content);
  const header = fenced ? frontmatter : body.split(/\r?\n##\s+/)[0] ?? "";
  const open = /^(?:[-*+]\s+)?(?:\*\*)?status(?:\*\*)?\s*:\s*["']?open["']?\s*$/im.test(header);
  if (!open) return { open: false, memoId: null };
  const idMatch = /^(?:[-*+]\s+)?(?:\*\*)?memo_id(?:\*\*)?\s*:\s*["']?([^"'\r\n]+?)["']?\s*$/im.exec(header);
  return { open: true, memoId: idMatch?.[1]?.trim() ?? null };
}

function scanOpenMemos(steeringDir: string, manifestMemos: readonly VerificationMemo[]): string[] {
  const openIds = new Set<string>();
  for (const memo of manifestMemos) {
    if (memo.status === "open") openIds.add(memo.memo_id);
  }
  if (existsSync(steeringDir)) {
    for (const entry of readdirSync(steeringDir)) {
      if (!entry.endsWith(".md")) continue;
      const fullPath = join(steeringDir, entry);
      try {
        const safePath = assertPathInsideDir(fullPath, steeringDir, "memo_path");
        if (!statSync(safePath).isFile()) continue;
        const content = readFileSync(safePath, "utf8");
        const check = isFileStatusOpen(content);
        if (check.open) {
          openIds.add(check.memoId || entry.slice(0, -3));
        }
      } catch {
      }
    }
  }
  return [...openIds].sort();
}

function extractCadenceAndSurface(frontmatter: Record<string, unknown>): {
  cadence: string | null;
  surface: string;
  goalContractRevision: string;
  prototypeRevision: string;
} {
  const cadence =
    typeof frontmatter.verification_cadence === "string" && frontmatter.verification_cadence.trim() !== ""
      ? frontmatter.verification_cadence.trim()
      : null;
  const surface =
    typeof frontmatter.verification_surface === "string" && frontmatter.verification_surface.trim() !== ""
      ? frontmatter.verification_surface.trim()
      : "unspecified";
  const goalContractRevision =
    typeof frontmatter.goal_contract_revision === "string" && frontmatter.goal_contract_revision.trim() !== ""
      ? frontmatter.goal_contract_revision.trim()
      : "N/A";
  const prototypeRevision =
    typeof frontmatter.prototype_revision === "string" && frontmatter.prototype_revision.trim() !== ""
      ? frontmatter.prototype_revision.trim()
      : "N/A";
  return { cadence, surface, goalContractRevision, prototypeRevision };
}

function createAdHocManifest(args: {
  workflowId: string;
  planId?: string;
  goalContract: string | null;
  prototypeRevision?: string;
  prototypeFile?: string;
  baseSha?: string;
  baseStatus?: BaseStatus | null;
  baseReason?: string | null;
  cwd?: string;
  now: string;
}): VerificationManifest {
  const prototypeFile = args.prototypeFile ?? null;
  const prototypeRevision = args.prototypeRevision ?? (prototypeFile !== null ? "ad-hoc" : "N/A");
  return {
    version: 1,
    workflow_id: args.workflowId,
    plan_id: args.planId?.trim() || "ad-hoc",
    plan_path: "",
    verification_surface: "unspecified",
    verification_cadence: "ad-hoc",
    goal_contract_revision: "ad-hoc",
    prototype_revision: prototypeRevision,
    prototype_file: prototypeFile,
    goal_contract: args.goalContract,
    base_sha: args.baseSha?.trim() || resolveGitHeadShaOrNull(args.cwd ?? process.cwd()),
    base_status: args.baseStatus ?? null,
    base_reason: args.baseReason ?? null,
    declared_checkpoints: [],
    async_config: null,
    worktrees: [],
    attempts: [],
    memos: [],
    created_at: args.now,
    updated_at: args.now,
  };
}

function writeManifestWorkspace(
  paths: EvidencePaths,
  manifest: VerificationManifest,
  lang: ProcessLanguage = "en",
): void {
  mkdirSync(paths.packetsDir, { recursive: true });
  mkdirSync(paths.steeringDir, { recursive: true });
  writeFileAtomic(paths.manifestPath, `${JSON.stringify(manifest, null, 2)}\n`);
  writeFileAtomic(paths.digestPath, renderDigest(manifest, lang));
}

function missingCheckpointsFor(
  manifest: VerificationManifest | null,
  cadence: VerificationCadence,
  planBody: string | null,
): string[] {
  if (cadence === "ad-hoc") return [];
  const attempts = manifest?.attempts ?? [];
  const memos = manifest?.memos ?? [];
  const waivedWhole = (cpNormalized: string | null): boolean =>
    memos.some(
      (m) =>
        m.status === "resolved" &&
        (m.disposition === "plan-reopened" || m.disposition === "owner-waived") &&
        (cpNormalized === null || normalizeCp(m.cp) === cpNormalized),
    );

  if (cadence === "async-sidecar") {
    const hasPairedPass = attempts.some(
      (a) => a.verdict === "on-track" && a.base_observation_path !== null && a.cp_observation_path !== null,
    );
    if (hasPairedPass || waivedWhole(null)) return [];
    return ["sidecar"];
  }

  const declared =
    manifest && manifest.declared_checkpoints.length > 0
      ? manifest.declared_checkpoints
      : planBody !== null
        ? parseDeclaredCheckpoints(planBody)
        : [];
  if (declared.length === 0) return ["declared-checkpoints"];

  const missing: string[] = [];
  for (const cp of declared) {
    const target = normalizeCp(cp);
    const hasPass = attempts.some((a) => normalizeCp(a.cp) === target && a.verdict === "on-track");
    if (!hasPass && !waivedWhole(target)) {
      missing.push(cp);
    }
  }
  return missing;
}

type PlanManifestState = {
  resolvedPath: string;
  surface: string;
  cadence: VerificationCadence;
  goalContractRevision: string;
  planPrototypeRevision: string;
  declaredCheckpoints: string[];
  asyncConfig: VerificationAsyncConfig | null;
  baseSha: string | null;
};

function resolvePlanCadence(rawCadence: string | null): VerificationCadence {
  return rawCadence === "sync-checkpoint" || rawCadence === "async-sidecar" ? rawCadence : "ad-hoc";
}

function preparePlanManifestState(args: {
  workflowId: string;
  manifestPath: string;
  planFilePath: string;
  prototypeRevision?: string;
  baseShaOverride?: string;
  cwd?: string;
  warnings: string[];
}): PlanManifestState {
  const { frontmatter, body, resolvedPath } = parsePlanDocument(args.planFilePath);
  const { cadence: rawCadence, surface, goalContractRevision, prototypeRevision: planPrototypeRevision } =
    extractCadenceAndSurface(frontmatter);
  assertPrototypeRevisionMatches(
    args.workflowId,
    args.manifestPath,
    "plan_prototype_revision",
    planPrototypeRevision,
    args.prototypeRevision,
  );

  const cadence = resolvePlanCadence(rawCadence);
  if (cadence === "ad-hoc") {
    const label = rawCadence ?? (surface === "none" ? "none" : "unset");
    args.warnings.push(`Plan declares verification_cadence: ${label}; initialized ad-hoc verification workspace.`);
  }

  let declaredCheckpoints: string[] = [];
  let asyncConfig: VerificationAsyncConfig | null = null;
  const fallbackBaseSha = args.baseShaOverride?.trim() || resolveGitHeadSha(args.cwd ?? dirname(resolvedPath));
  let baseSha: string | null = args.baseShaOverride?.trim() ? args.baseShaOverride.trim() : null;

  if (cadence === "sync-checkpoint") {
    declaredCheckpoints = parseDeclaredCheckpoints(body, args.warnings);
    if (declaredCheckpoints.length === 0) {
      args.warnings.push("sync-checkpoint plan has no CP<N> records under ## Verification Checkpoints; initialized workspace with empty checkpoint list.");
    }
    baseSha = baseSha ?? fallbackBaseSha;
  } else if (cadence === "async-sidecar") {
    asyncConfig = parseAsyncConfig(body, fallbackBaseSha, args.baseShaOverride, args.warnings);
    baseSha = asyncConfig.base_sha;
  } else {
    declaredCheckpoints = parseDeclaredCheckpoints(body, args.warnings);
    baseSha = baseSha ?? fallbackBaseSha;
  }

  if (surface === "behavioral") {
    warnUnitOnlyBehavioralProbes(body, asyncConfig, cadence, args.workflowId, args.warnings);
  }

  return {
    resolvedPath,
    surface,
    cadence,
    goalContractRevision,
    planPrototypeRevision,
    declaredCheckpoints,
    asyncConfig,
    baseSha,
  };
}

function createPlanManifest(args: {
  workflowId: string;
  planId: string;
  state: PlanManifestState;
  prototypeRevision?: string;
  prototypeFile?: string;
  goalContract: string | null;
  baseStatus: BaseStatus | null;
  baseReason: string | null;
  now: string;
}): VerificationManifest {
  const initialPrototypeRevision =
    args.state.planPrototypeRevision !== "N/A"
      ? args.state.planPrototypeRevision
      : args.prototypeRevision ?? (args.prototypeFile !== undefined ? "ad-hoc" : "N/A");
  return {
    version: 1,
    workflow_id: args.workflowId,
    plan_id: args.planId,
    plan_path: args.state.resolvedPath,
    verification_surface: args.state.surface,
    verification_cadence: args.state.cadence,
    goal_contract_revision: args.state.goalContractRevision,
    prototype_revision: initialPrototypeRevision,
    prototype_file: args.prototypeFile ?? null,
    goal_contract: args.goalContract,
    base_sha: args.state.baseSha,
    base_status: args.baseStatus,
    base_reason: args.baseReason,
    declared_checkpoints: args.state.declaredCheckpoints,
    async_config: args.state.asyncConfig,
    worktrees: [],
    attempts: [],
    memos: [],
    created_at: args.now,
    updated_at: args.now,
  };
}

function findPlanCandidate(harnessRoot: string, planId?: string): string | null {
  const trimmed = typeof planId === "string" ? planId.trim() : "";
  if (trimmed === "") return null;
  const candidate = join(resolve(harnessRoot), "plans", `${safeComponent(trimmed, "planId")}.md`);
  return existsSync(candidate) ? candidate : null;
}

/** Initialize or idempotently refresh verification state, soft-landing non-checkpoint cadences as ad-hoc. */
export function initVerification(input: InitVerificationInput): InitVerificationResult {
  const lang = resolveVerificationLang(input.harnessRoot, input.lang, input.userHome, input.env);
  const prototypeRevision = validatePrototypeRevision(input.prototypeRevision);
  const prototypeFile = validatePrototypeFile(input.prototypeFile);
  const validatedBase = validateBaseStatusInput(input.baseStatus, input.baseReason);
  const goalContract = resolveGoalContract(input.goal, input.goalFile);
  const hasExplicitPlanFile = typeof input.planFilePath === "string" && input.planFilePath.trim() !== "";
  const explicitPlanId = input.planId?.trim() ?? "";
  const resolvedPlanId =
    explicitPlanId ||
    (hasExplicitPlanFile
      ? planIdFromFilePath(input.planFilePath!)
      : "ad-hoc");
  const safePlanId = safeComponent(resolvedPlanId, "planId");
  const pathPlanId = explicitPlanId !== "" || hasExplicitPlanFile ? safePlanId : undefined;
  const paths = evidencePaths(input.harnessRoot, input.workflowId, pathPlanId);
  const defaultPlanFile =
    !hasExplicitPlanFile && explicitPlanId !== ""
      ? join(resolve(input.harnessRoot), "plans", `${safePlanId}.md`)
      : null;
  const candidatePlanPath =
    hasExplicitPlanFile ? input.planFilePath! : defaultPlanFile !== null && existsSync(defaultPlanFile) ? defaultPlanFile : null;

  if (candidatePlanPath === null) {
    return withManifestLock(paths, () => {
      const now = new Date().toISOString();
      let manifest: VerificationManifest;
      let reinitialized = false;

      if (existsSync(paths.manifestPath)) {
        const existing = readManifest(paths);
        if (existing.plan_id !== safePlanId || existing.verification_cadence !== "ad-hoc") {
          throw new VerificationError(
            "verify.manifest-conflict",
            "Existing verification manifest belongs to a different plan_id or verification_cadence.",
            {
              manifest_path: paths.manifestPath,
              existing_plan_id: existing.plan_id,
              requested_plan_id: safePlanId,
              existing_cadence: existing.verification_cadence,
              requested_cadence: "ad-hoc",
            },
          );
        }
        assertPrototypeRevisionMatches(
          input.workflowId,
          paths.manifestPath,
          "existing_prototype_revision",
          existing.prototype_revision,
          prototypeRevision,
        );
        const nextPrototypeRevision =
          prototypeRevision !== undefined
            ? prototypeRevision
            : isPinnedPrototypeRevision(existing.prototype_revision)
              ? existing.prototype_revision
              : (prototypeFile ?? existing.prototype_file) !== null
                ? "ad-hoc"
                : existing.prototype_revision || "N/A";
        const nextBase = resolveBaseState(existing, validatedBase, false);
        manifest = {
          ...existing,
          plan_path: "",
          verification_surface: "unspecified",
          goal_contract_revision: "ad-hoc",
          prototype_revision: nextPrototypeRevision,
          prototype_file: prototypeFile ?? existing.prototype_file,
          goal_contract: goalContract ?? existing.goal_contract,
          base_sha: input.baseSha?.trim() || existing.base_sha || resolveGitHeadShaOrNull(input.cwd ?? process.cwd()),
          base_status: nextBase.base_status,
          base_reason: nextBase.base_reason,
          declared_checkpoints: [],
          async_config: null,
          updated_at: now,
        };
        reinitialized = true;
      } else {
        const initialBase = resolveBaseState(null, validatedBase, false);
        manifest = createAdHocManifest({
          workflowId: input.workflowId,
          planId: safePlanId,
          goalContract,
          prototypeRevision,
          prototypeFile,
          baseSha: input.baseSha,
          baseStatus: initialBase.base_status,
          baseReason: initialBase.base_reason,
          cwd: input.cwd,
          now,
        });
      }

      writeManifestWorkspace(paths, manifest, lang);

      return {
        manifest,
        manifest_path: paths.manifestPath,
        digest_path: paths.digestPath,
        evidence_root: paths.evidenceRoot,
        reinitialized,
        warnings: [],
      };
    });
  }

  const warnings: string[] = [];
  const planState = preparePlanManifestState({
    workflowId: input.workflowId,
    manifestPath: paths.manifestPath,
    planFilePath: candidatePlanPath,
    prototypeRevision,
    baseShaOverride: input.baseSha,
    cwd: input.cwd,
    warnings,
  });
  const {
    resolvedPath,
    surface,
    cadence,
    goalContractRevision,
    planPrototypeRevision,
    declaredCheckpoints,
    asyncConfig,
    baseSha,
  } = planState;

  return withManifestLock(paths, () => {
    const now = new Date().toISOString();
    let manifest: VerificationManifest;
    let reinitialized = false;

    if (existsSync(paths.manifestPath)) {
      const existing = readManifest(paths);
      if (existing.plan_id !== safePlanId || existing.verification_cadence !== cadence) {
        throw new VerificationError(
          "verify.manifest-conflict",
          "Existing verification manifest belongs to a different plan_id or verification_cadence.",
          {
            manifest_path: paths.manifestPath,
            existing_plan_id: existing.plan_id,
            requested_plan_id: safePlanId,
            existing_cadence: existing.verification_cadence,
            requested_cadence: cadence,
          },
        );
      }
      assertPrototypeRevisionMatches(
        input.workflowId,
        paths.manifestPath,
        "existing_prototype_revision",
        existing.prototype_revision,
        prototypeRevision,
      );
      const nextPrototypeRevision =
        planPrototypeRevision !== "N/A"
          ? planPrototypeRevision
          : prototypeRevision !== undefined
            ? prototypeRevision
            : isPinnedPrototypeRevision(existing.prototype_revision)
              ? existing.prototype_revision
              : (prototypeFile ?? existing.prototype_file) !== null
                ? "ad-hoc"
                : existing.prototype_revision || "N/A";
      const nextBase = resolveBaseState(existing, validatedBase, false);
      manifest = {
        ...existing,
        plan_path: resolvedPath,
        verification_surface: surface,
        goal_contract_revision: goalContractRevision,
        prototype_revision: nextPrototypeRevision,
        prototype_file: prototypeFile ?? existing.prototype_file,
        goal_contract: goalContract ?? existing.goal_contract,
        base_sha: input.baseSha?.trim() || existing.base_sha || baseSha,
        base_status: nextBase.base_status,
        base_reason: nextBase.base_reason,
        declared_checkpoints: declaredCheckpoints,
        async_config: asyncConfig,
        updated_at: now,
      };
      reinitialized = true;
    } else {
      const initialBase = resolveBaseState(null, validatedBase, false);
      manifest = createPlanManifest({
        workflowId: input.workflowId,
        planId: safePlanId,
        state: planState,
        prototypeRevision,
        prototypeFile,
        goalContract,
        baseStatus: initialBase.base_status,
        baseReason: initialBase.base_reason,
        now,
      });
    }

    writeManifestWorkspace(paths, manifest, lang);

    return {
      manifest,
      manifest_path: paths.manifestPath,
      digest_path: paths.digestPath,
      evidence_root: paths.evidenceRoot,
      reinitialized,
      warnings,
    };
  });
}

function resolvePrototypeUpdate(args: {
  manifest: VerificationManifest;
  prototypeRevision: string | undefined;
  prototypeFile: string | undefined;
  planPrototypeRevision?: string;
}): {
  prototypeRevision: string;
  prototypeFile: string | null;
  changed: boolean;
} {
  const existingPrototypeRevision = isPinnedPrototypeRevision(args.manifest.prototype_revision)
    ? args.manifest.prototype_revision
    : null;
  const planRevision =
    args.planPrototypeRevision !== undefined &&
    args.planPrototypeRevision !== "" &&
    args.planPrototypeRevision !== "N/A"
      ? args.planPrototypeRevision
      : null;
  const prototypeFile = args.prototypeFile ?? args.manifest.prototype_file;
  const prototypeRevision =
    args.prototypeRevision ??
    existingPrototypeRevision ??
    planRevision ??
    (prototypeFile !== null ? "ad-hoc" : args.manifest.prototype_revision || "N/A");
  const changed =
    prototypeRevision !== args.manifest.prototype_revision ||
    prototypeFile !== args.manifest.prototype_file;
  return { prototypeRevision, prototypeFile, changed };
}

/** Build an isolated blind verification packet containing only Goal Contract and observations. */
export function buildVerificationPacket(input: BuildVerificationPacketInput): BuildVerificationPacketResult {
  const lang = resolveVerificationLang(input.harnessRoot, input.lang, input.userHome, input.env);
  const paths = evidencePaths(input.harnessRoot, input.workflowId, input.planId);
  const cp = input.cp?.trim() ?? "";
  if (cp === "") {
    throw new VerificationError("verify.invalid-input", "cp must be a non-empty checkpoint identifier.", { field: "cp" });
  }
  const safeCp = safeComponent(cp, "cp");
  const prototypeRevision = validatePrototypeRevision(input.prototypeRevision);
  const prototypeFile = validatePrototypeFile(input.prototypeFile);
  const validatedBase = validateBaseStatusInput(input.baseStatus, input.baseReason);
  const sddCtx: SddBoundaryContext = {
    harnessRoot: input.harnessRoot,
    workflowId: input.workflowId,
    ...(input.planId === undefined ? {} : { planId: input.planId }),
  };
  const existingManifest = existsSync(paths.manifestPath) ? readManifest(paths) : null;
  const cadenceHint = existingManifest?.verification_cadence ?? "ad-hoc";
  const warnings: string[] = [];

  const observations: Array<{ heading: string; content: string }> = [];
  const hasBase = typeof input.baseObservationPath === "string" && input.baseObservationPath.trim() !== "";
  const hasCp = typeof input.cpObservationPath === "string" && input.cpObservationPath.trim() !== "";
  const hasObsFile = typeof input.observationPath === "string" && input.observationPath.trim() !== "";
  const hasObsText = typeof input.observationText === "string" && input.observationText.trim() !== "";
  const isPaired = hasBase && hasCp;
  const isSingleObs = !hasBase && !hasCp && (hasObsFile || hasObsText);

  if (hasBase || hasCp) {
    if (!hasBase || !hasCp) {
      throw new VerificationError(
        "verify.invalid-input",
        "Paired observation requires both baseObservationPath and cpObservationPath.",
        { field: hasBase ? "cpObservationPath" : "baseObservationPath", verification_cadence: cadenceHint },
      );
    }
    const baseObs = inspectObservationFile(input.baseObservationPath!, "baseObservationPath", sddCtx);
    const cpObs = inspectObservationFile(input.cpObservationPath!, "cpObservationPath", sddCtx);
    warnings.push(...baseObs.warnings, ...cpObs.warnings);
    observations.push({ heading: "### Base Observation Bundle", content: baseObs.content });
    observations.push({ heading: "### CP Observation Bundle", content: cpObs.content });
  } else if (hasObsFile) {
    const obs = inspectObservationFile(input.observationPath!, "observationPath", sddCtx);
    warnings.push(...obs.warnings);
    observations.push({ heading: "### Producer Observation", content: obs.content });
  } else if (hasObsText) {
    checkObservationTextRules(input.observationText!, "observationText", null, null, warnings);
    observations.push({ heading: "### Producer Observation", content: input.observationText! });
  } else {
    throw new VerificationError(
      "verify.invalid-input",
      "Provide --observation <abs-path>, --observation-text <text>, or paired --base-observation <abs-path> --cp-observation <abs-path>.",
      { field: cadenceHint === "async-sidecar" ? "baseObservationPath" : "observationPath", verification_cadence: cadenceHint },
    );
  }

  const goalContract = resolveGoalContract(input.goal, input.goalFile);

  return withManifestLock(paths, () => {
    const manifestExisted = existsSync(paths.manifestPath);
    const lockedManifest = manifestExisted ? readManifest(paths) : null;
    const planWarnings: string[] = [];
    const planCandidate = lockedManifest === null ? findPlanCandidate(input.harnessRoot, input.planId) : null;
    const planState =
      planCandidate !== null
        ? preparePlanManifestState({
            workflowId: input.workflowId,
            manifestPath: paths.manifestPath,
            planFilePath: planCandidate,
            prototypeRevision,
            warnings: planWarnings,
          })
        : null;
    const lockedSurface = lockedManifest?.verification_surface ?? planState?.surface ?? "unspecified";
    const lockedCadence = lockedManifest?.verification_cadence ?? planState?.cadence ?? "ad-hoc";
    const effectiveBase = resolveBaseState(lockedManifest, validatedBase, isPaired);
    const featureAbsentOk = hasFeatureAbsentBaseline(effectiveBase.base_status, effectiveBase.base_reason);
    if (
      (lockedSurface === "visual" && !isPaired && !featureAbsentOk) ||
      (lockedCadence === "async-sidecar" && isSingleObs && !featureAbsentOk)
    ) {
      const reasonLabel = lockedSurface === "visual"
        ? "Visual verification requires paired Base and CP observations or an explicit feature-absent baseline."
        : "async-sidecar verification requires paired Base and CP observations instead of an unpaired lone observation.";
      const recovery = baseMissingRecovery(input.harnessRoot, input.workflowId, input.planId, lockedManifest?.base_sha);
      throw new VerificationError(
        "verify.base-missing",
        `${reasonLabel} ${recovery}`,
        {
          verification_surface: lockedSurface,
          verification_cadence: lockedCadence,
          base_status: effectiveBase.base_status,
          base_sha: lockedManifest?.base_sha ?? null,
          evidence_root: paths.evidenceRoot,
          recovery,
        },
      );
    }

    let manifest: VerificationManifest;
    if (lockedManifest !== null) {
      manifest = lockedManifest;
      assertPrototypeRevisionMatches(
        input.workflowId,
        paths.manifestPath,
        "existing_prototype_revision",
        manifest.prototype_revision,
        prototypeRevision,
      );
    } else if (planState !== null) {
      const initialBase = resolveBaseState(null, validatedBase, isPaired);
      manifest = createPlanManifest({
        workflowId: input.workflowId,
        planId: safeComponent(input.planId!.trim(), "planId"),
        state: planState,
        prototypeRevision,
        prototypeFile,
        goalContract,
        baseStatus: initialBase.base_status,
        baseReason: initialBase.base_reason,
        now: new Date().toISOString(),
      });
      writeManifestWorkspace(paths, manifest, lang);
      warnings.push(...planWarnings, "Auto-initialized verification workspace from plan document.");
    } else {
      const initialBase = resolveBaseState(null, validatedBase, isPaired);
      manifest = createAdHocManifest({
        workflowId: input.workflowId,
        planId: input.planId,
        goalContract,
        prototypeRevision,
        prototypeFile,
        baseStatus: initialBase.base_status,
        baseReason: initialBase.base_reason,
        cwd: process.cwd(),
        now: new Date().toISOString(),
      });
      writeManifestWorkspace(paths, manifest, lang);
      warnings.push("Auto-initialized ad-hoc verification workspace.");
    }

    const diskAttemptIds = packetAttemptIdsOnDisk(paths.packetsDir);
    const attemptId =
      input.attemptId !== undefined
        ? safeComponent(input.attemptId, "attemptId")
        : nextSequenceId(
            [...manifest.attempts.map((a) => a.attempt_id), ...diskAttemptIds],
            "att",
          );

    if (manifest.attempts.some((a) => a.attempt_id === attemptId)) {
      throw new VerificationError("verify.attempt-duplicate", "attempt_id already exists in verification manifest.", {
        attempt_id: attemptId,
      });
    }
    if (
      diskAttemptIds.includes(attemptId.toLowerCase()) ||
      packetHasAttemptIdOnDisk(paths.packetsDir, attemptId)
    ) {
      throw new VerificationError("verify.attempt-duplicate", "attempt_id already exists in a verification packet on disk.", {
        attempt_id: attemptId,
        packets_dir: paths.packetsDir,
      });
    }

    const packetPath = join(paths.packetsDir, `${safeCp}-${attemptId}.md`);
    if (existsSync(packetPath)) {
      throw new VerificationError("verify.attempt-duplicate", "Verification packet already exists for this cp and attempt_id.", {
        cp: safeCp,
        attempt_id: attemptId,
        packet_path: packetPath,
      });
    }

    let planBody: string | null = null;
    let planPrototypeRevision: string | undefined;
    let goalContractBody = manifest.goal_contract?.trim() ?? "";
    if (manifest.plan_path.trim() !== "") {
      const parsed = parsePlanDocument(manifest.plan_path);
      planPrototypeRevision = extractCadenceAndSurface(parsed.frontmatter).prototypeRevision;
      assertPrototypeRevisionMatches(
        input.workflowId,
        paths.manifestPath,
        "plan_prototype_revision",
        planPrototypeRevision,
        prototypeRevision,
      );
      planBody = parsed.body;
      const goalContractLines = extractLevel2SectionRaw(planBody, "Goal Contract");
      goalContractBody =
        goalContractLines === null ? "" : stripHtmlComments(goalContractLines.join("\n")).trim();
    }
    const protoUpdate = resolvePrototypeUpdate({
      manifest,
      prototypeRevision,
      prototypeFile,
      planPrototypeRevision,
    });
    const effectivePrototypeRevision = protoUpdate.prototypeRevision;
    const effectivePrototypeFile = protoUpdate.prototypeFile;
    const nextBase = resolveBaseState(manifest, validatedBase, isPaired);
    if (manifestExisted && (protoUpdate.changed || nextBase.changed)) {
      manifest.prototype_revision = effectivePrototypeRevision;
      manifest.prototype_file = effectivePrototypeFile;
      manifest.base_status = nextBase.base_status;
      manifest.base_reason = nextBase.base_reason;
      manifest.updated_at = new Date().toISOString();
      writeFileAtomic(paths.manifestPath, `${JSON.stringify(manifest, null, 2)}\n`);
      writeFileAtomic(paths.digestPath, renderDigest(manifest, lang));
    }
    mkdirSync(paths.packetsDir, { recursive: true });
    const extracted =
      planBody === null ? { inSlice: null, deferred: null } : extractCheckpointScope(planBody, safeCp);
    const inSliceClaims = input.inSliceClaims?.trim() || extracted.inSlice || "N/A";
    const deferredExclusions = input.deferredExclusions?.trim() || extracted.deferred || "N/A";
    const prototypeLines: string[] = [`- prototype_revision: ${effectivePrototypeRevision}`];
    if (effectivePrototypeFile !== null) {
      prototypeLines.push(`- prototype_file: ${effectivePrototypeFile}`);
    }
    const baseLines: string[] = [`- base_status: ${nextBase.base_status ?? "N/A"}`];
    if (nextBase.base_reason !== null) {
      baseLines.push(`- base_reason: ${cell(nextBase.base_reason)}`);
    }

    const lines: string[] = [
      `# Verification Packet: ${safeCp} (${attemptId})`,
      "",
      `- workflow_id: ${manifest.workflow_id}`,
      `- plan_id: ${manifest.plan_id}`,
      `- cp: ${safeCp}`,
      `- attempt_id: ${attemptId}`,
      `- verification_cadence: ${manifest.verification_cadence}`,
      `- goal_contract_revision: ${manifest.goal_contract_revision}`,
      ...baseLines,
      ...prototypeLines,
      `- in_slice_claims: ${inSliceClaims}`,
      `- deferred_exclusions: ${deferredExclusions}`,
      "",
      "## Goal Contract",
      "",
      goalContractBody,
      "",
      "## Prototype Baseline",
      "",
      ...prototypeLines,
      "",
      "## Observations",
      "",
    ];
    for (const obs of observations) {
      lines.push(obs.heading, "", obs.content.trimEnd(), "");
    }

    writeFileAtomic(packetPath, lines.join("\n"));

    return {
      packet_path: packetPath,
      attempt_id: attemptId,
      cp: safeCp,
      workflow_id: manifest.workflow_id,
      plan_id: manifest.plan_id,
      goal_contract_revision: manifest.goal_contract_revision,
      prototype_revision: effectivePrototypeRevision,
      prototype_file: effectivePrototypeFile,
      warnings,
    };
  });
}

/** Record an immutable verification attempt, emit a Steering Memo on drift/break, and regenerate digest outputs. */
export function recordVerification(input: RecordVerificationInput): RecordVerificationResult {
  const lang = resolveVerificationLang(input.harnessRoot, input.lang, input.userHome, input.env);
  const paths = evidencePaths(input.harnessRoot, input.workflowId, input.planId);
  const cpRaw = input.cp?.trim() ?? "";
  if (cpRaw === "") {
    throw new VerificationError("verify.invalid-input", "cp must be a non-empty string.", { field: "cp" });
  }
  const cp = safeComponent(cpRaw, "cp");
  if (!VERIFICATION_VERDICTS.includes(input.verdict)) {
    throw new VerificationError(
      "verify.invalid-input",
      `verdict must be one of: ${VERIFICATION_VERDICTS.join(", ")}.`,
      { field: "verdict", value: input.verdict },
    );
  }

  const prototypeRevision = validatePrototypeRevision(input.prototypeRevision);
  const prototypeFile = validatePrototypeFile(input.prototypeFile);
  const validatedBase = validateBaseStatusInput(input.baseStatus, input.baseReason);
  const sddCtx: SddBoundaryContext = {
    harnessRoot: input.harnessRoot,
    workflowId: input.workflowId,
    ...(input.planId === undefined ? {} : { planId: input.planId }),
  };
  const cpSha = input.cpSha?.trim() || resolveGitHeadSha(input.cwd ?? process.cwd());
  const reportPath = input.reportPath?.trim() ? resolve(input.reportPath) : null;
  if (reportPath !== null) {
    assertNotInsideSddDir(reportPath, sddCtx, "reportPath");
    ensureReadableFile(reportPath, "reportPath");
  }
  const trimmedPacketPath = input.packetPath?.trim() ?? "";
  let packetPath: string | null = null;
  if (trimmedPacketPath !== "") {
    packetPath = assertPathInsideDir(
      resolve(trimmedPacketPath),
      paths.packetsDir,
      "packetPath",
      "verification packets directory",
      "packets_dir",
    );
    ensureReadableFile(packetPath, "packetPath");
  }
  const obsWarnings: string[] = [];
  const trimmedBaseObs = input.baseObservationPath?.trim() ?? "";
  const baseObservationPath = trimmedBaseObs !== "" ? resolve(trimmedBaseObs) : null;
  if (baseObservationPath !== null) {
    const inspected = inspectObservationFile(baseObservationPath, "baseObservationPath", sddCtx);
    obsWarnings.push(...inspected.warnings);
  }
  const trimmedCpObs = input.cpObservationPath?.trim() ?? "";
  const cpObservationPath = trimmedCpObs !== "" ? resolve(trimmedCpObs) : null;
  if (cpObservationPath !== null) {
    const inspected = inspectObservationFile(cpObservationPath, "cpObservationPath", sddCtx);
    obsWarnings.push(...inspected.warnings);
  }
  const isPaired = baseObservationPath !== null && cpObservationPath !== null;
  const goalContract = resolveGoalContract(input.goal, input.goalFile);

  return withManifestLock(paths, () => {
    const warnings: string[] = [...obsWarnings];
    const manifestExisted = existsSync(paths.manifestPath);
    let planPrototypeRevision: string | undefined;
    let manifest: VerificationManifest;
    if (manifestExisted) {
      manifest = readManifest(paths);
      assertPrototypeRevisionMatches(
        input.workflowId,
        paths.manifestPath,
        "existing_prototype_revision",
        manifest.prototype_revision,
        prototypeRevision,
      );
      if (
        (prototypeRevision !== undefined || prototypeFile !== undefined) &&
        manifest.plan_path.trim() !== "" &&
        existsSync(manifest.plan_path)
      ) {
        const parsed = parsePlanDocument(manifest.plan_path);
        planPrototypeRevision = extractCadenceAndSurface(parsed.frontmatter).prototypeRevision;
        assertPrototypeRevisionMatches(
          input.workflowId,
          paths.manifestPath,
          "plan_prototype_revision",
          planPrototypeRevision,
          prototypeRevision,
        );
      }
    } else {
      const initialBase = resolveBaseState(null, validatedBase, isPaired);
      const planCandidate = findPlanCandidate(input.harnessRoot, input.planId);
      if (planCandidate !== null) {
        const planWarnings: string[] = [];
        const planState = preparePlanManifestState({
          workflowId: input.workflowId,
          manifestPath: paths.manifestPath,
          planFilePath: planCandidate,
          prototypeRevision,
          cwd: input.cwd ?? process.cwd(),
          warnings: planWarnings,
        });
        manifest = createPlanManifest({
          workflowId: input.workflowId,
          planId: safeComponent(input.planId!.trim(), "planId"),
          state: planState,
          prototypeRevision,
          prototypeFile,
          goalContract,
          baseStatus: initialBase.base_status,
          baseReason: initialBase.base_reason,
          now: new Date().toISOString(),
        });
        writeManifestWorkspace(paths, manifest, lang);
        warnings.push(...planWarnings, "Auto-initialized verification workspace from plan document.");
      } else {
        manifest = createAdHocManifest({
          workflowId: input.workflowId,
          planId: input.planId,
          goalContract,
          prototypeRevision,
          prototypeFile,
          baseStatus: initialBase.base_status,
          baseReason: initialBase.base_reason,
          cwd: input.cwd ?? process.cwd(),
          now: new Date().toISOString(),
        });
        writeManifestWorkspace(paths, manifest, lang);
        warnings.push("Auto-initialized ad-hoc verification workspace.");
      }
    }
    const attemptId =
      input.attemptId !== undefined
        ? safeComponent(input.attemptId, "attemptId")
        : nextSequenceId(
            manifest.attempts.map((a) => a.attempt_id),
            "att",
          );

    if (manifest.attempts.some((a) => a.attempt_id === attemptId)) {
      throw new VerificationError("verify.attempt-duplicate", "attempt_id already recorded in verification manifest.", {
        attempt_id: attemptId,
      });
    }

    const summaryText = input.summary?.trim() || null;
    if (manifest.verification_surface === "behavioral" && summaryText !== null) {
      const summaryProbe = detectEmbeddedUnitOnlyRunner(summaryText);
      if (summaryProbe.downgraded) {
        warnings.push(
          `Behavioral checkpoint ${cp} summary references a downgraded probe (${summaryProbe.reason}): "${redactVerificationSecrets(summaryProbe.matched ?? "")}". ` +
          `Recover with a real built artifact, contract/integration test, or hermetic E2E probe via: ` +
          `mstar verify journey --workflow ${input.workflowId} --scenario ${cp} --command "<hermetic-cmd>"`,
        );
      }
    }

    const now = new Date().toISOString();
    const attempt: VerificationAttempt = {
      attempt_id: attemptId,
      cp,
      cp_sha: cpSha,
      verdict: input.verdict,
      packet_path: packetPath,
      report_path: reportPath,
      summary: summaryText,
      base_observation_path: baseObservationPath,
      cp_observation_path: cpObservationPath,
      counterexample: input.counterexample?.trim() || null,
      gap: input.gap?.trim() || null,
      reusable_l4_scope: input.scope?.trim() || (input.verdict === "on-track" ? cp : null),
      ability_to_fail: input.abilityToFail?.trim() || null,
      recorded_at: now,
    };
    manifest.attempts.push(attempt);

    let memo: VerificationMemo | null = null;
    let message: string | null = null;
    if (
      input.verdict === "impl-drift" ||
      input.verdict === "prototype-drift" ||
      input.verdict === "goal-or-assumption-break"
    ) {
      mkdirSync(paths.steeringDir, { recursive: true });
      const memoId = nextSequenceId(
        [...manifest.memos.map((m) => m.memo_id), ...memoIdsOnDisk(paths.steeringDir)],
        "memo",
      );
      const memoPath = join(paths.steeringDir, `${memoId}.md`);
      if (existsSync(memoPath)) {
        throw new VerificationError(
          "verify.manifest-conflict",
          "Steering Memo file already exists on disk for the allocated memo_id.",
          { memo_id: memoId, memo_path: memoPath },
        );
      }
      memo = {
        memo_id: memoId,
        status: "open",
        cp,
        cp_sha: cpSha,
        attempt_id: attemptId,
        verdict: input.verdict,
        memo_path: memoPath,
        counterexample: attempt.counterexample,
        disposition: null,
        recovery_cp_sha: null,
        recovery_attempt_id: null,
        recovery_note: null,
        created_at: now,
        resolved_at: null,
      };
      writeFileAtomic(memoPath, formatMemoFile(manifest, memo, attempt, lang));
      manifest.memos.push(memo);
      message = formatChannelMessage(manifest, memo, attempt, lang);
    }

    if (manifestExisted) {
      const protoUpdate = resolvePrototypeUpdate({
        manifest,
        prototypeRevision,
        prototypeFile,
        planPrototypeRevision,
      });
      if (protoUpdate.changed) {
        manifest.prototype_revision = protoUpdate.prototypeRevision;
        manifest.prototype_file = protoUpdate.prototypeFile;
      }
      const nextBase = resolveBaseState(manifest, validatedBase, isPaired);
      if (nextBase.changed) {
        manifest.base_status = nextBase.base_status;
        manifest.base_reason = nextBase.base_reason;
      }
    }

    manifest.updated_at = now;
    writeFileAtomic(paths.manifestPath, `${JSON.stringify(manifest, null, 2)}\n`);
    writeFileAtomic(paths.digestPath, renderDigest(manifest, lang));

    const diffIndex = renderDiffIndex(manifest, lang);
    let diffIndexPath: string | null = null;
    if (diffIndex !== null) {
      writeFileAtomic(paths.diffIndexPath, diffIndex);
      diffIndexPath = paths.diffIndexPath;
    }

    return {
      attempt,
      memo,
      message,
      manifest_path: paths.manifestPath,
      digest_path: paths.digestPath,
      diff_index_path: diffIndexPath,
      warnings,
    };
  });
}

function findLatestPostFailureRecovery(
  manifest: VerificationManifest,
  memo: VerificationMemo,
): VerificationAttempt | null {
  const failingIndex = memo.attempt_id !== ""
    ? manifest.attempts.findIndex((a) => a.attempt_id === memo.attempt_id)
    : -1;
  for (let i = manifest.attempts.length - 1; i > failingIndex; i -= 1) {
    const candidate = manifest.attempts[i]!;
    if (candidate.verdict !== "on-track") continue;
    if (memo.cp !== "unspecified" && normalizeCp(candidate.cp) !== normalizeCp(memo.cp)) continue;
    if (candidate.cp_sha.trim() === "") continue;
    return candidate;
  }
  return null;
}

/** Resolve an open Steering Memo while keeping the original failing attempt immutable. */
export function resolveSteeringMemo(input: ResolveSteeringMemoInput): ResolveSteeringMemoResult {
  const lang = resolveVerificationLang(input.harnessRoot, input.lang, input.userHome, input.env);
  const paths = evidencePaths(input.harnessRoot, input.workflowId, input.planId);
  const safeMemoId = safeComponent(input.memoId, "memoId");
  if (!MEMO_DISPOSITIONS.includes(input.disposition)) {
    throw new VerificationError(
      "verify.recovery-invalid",
      `disposition must be one of: ${MEMO_DISPOSITIONS.join(", ")}.`,
      { disposition: input.disposition },
    );
  }

  return withManifestLock(paths, () => {
    const requestedRecoveryAttemptId = input.recoveryAttemptId?.trim() || null;
    const requestedReason = input.reason?.trim() || null;
    const hasManifest = existsSync(paths.manifestPath);
    const warnings: string[] = [];

    const defaultNote =
      input.disposition === "fixed-and-reverified"
        ? null
        : `Resolved as ${input.disposition} (no reason supplied)`;

    if (!hasManifest) {
      const diskMemo = loadDiskMemoById(paths.steeringDir, safeMemoId);
      if (diskMemo === null) {
        readManifest(paths);
      }
      const memo = diskMemo!;
      const safeMemoPath = assertPathInsideDir(memo.memo_path, paths.steeringDir, "memo_path");
      memo.memo_path = safeMemoPath;

      if (memo.status === "resolved") {
        const effectiveReason = requestedReason ?? defaultNote;
        const sameResolution =
          memo.disposition === input.disposition &&
          (requestedRecoveryAttemptId === null || memo.recovery_attempt_id === requestedRecoveryAttemptId) &&
          memo.recovery_note === effectiveReason;
        if (sameResolution) {
          return {
            memo,
            manifest_path: paths.manifestPath,
            digest_path: paths.digestPath,
            replayed: true,
            warnings,
          };
        }
        throw new VerificationError(
          "verify.memo-already-resolved",
          "Steering Memo is already resolved with a different disposition.",
          {
            memo_id: memo.memo_id,
            existing_disposition: memo.disposition,
            requested_disposition: input.disposition,
          },
        );
      }

      if (input.disposition === "fixed-and-reverified") {
        if (requestedRecoveryAttemptId !== null) {
          throw new VerificationError(
            "verify.recovery-invalid",
            "fixed-and-reverified with --recovery-attempt requires a verification manifest. Initialize verification with mstar verify init --workflow <workflow-id> --plan <plan-id> and record an on-track attempt, or omit --recovery-attempt and pass --reason <text>.",
            { memo_id: memo.memo_id, disposition: input.disposition },
          );
        }
        if (requestedReason === null) {
          throw new VerificationError(
            "verify.recovery-invalid",
            "fixed-and-reverified requires either a post-failure on-track attempt in the manifest or a non-empty --reason <text>.",
            { memo_id: memo.memo_id, disposition: input.disposition },
          );
        }
        warnings.push("No verification manifest found; resolved disk-only memo as fixed-and-reverified using supplied --reason.");
      } else if (requestedReason === null) {
        warnings.push(`No --reason supplied for ${input.disposition}; recorded default note.`);
      }

      const now = new Date().toISOString();
      memo.status = "resolved";
      memo.disposition = input.disposition;
      memo.recovery_attempt_id = null;
      memo.recovery_cp_sha = null;
      memo.recovery_note = requestedReason ?? defaultNote;
      memo.resolved_at = now;
      writeFileAtomic(safeMemoPath, resolveMemoFileWithResolution(memo, lang));

      return {
        memo,
        manifest_path: paths.manifestPath,
        digest_path: paths.digestPath,
        replayed: false,
        warnings,
      };
    }

    const manifest = readManifest(paths);
    let memo = manifest.memos.find((m) => m.memo_id === safeMemoId);
    let importedFromDisk = false;
    if (memo === undefined) {
      const diskMemo = loadDiskMemoById(paths.steeringDir, safeMemoId);
      if (diskMemo === null) {
        throw new VerificationError("verify.memo-not-found", "Steering Memo not found in verification manifest.", {
          memo_id: safeMemoId,
          manifest_path: paths.manifestPath,
        });
      }
      memo = diskMemo;
      importedFromDisk = true;
    }

    const safeMemoPath = assertPathInsideDir(memo.memo_path, paths.steeringDir, "memo_path");
    memo.memo_path = safeMemoPath;

    if (memo.status === "resolved") {
      const effectiveReason = requestedReason ?? defaultNote;
      const sameResolution =
        memo.disposition === input.disposition &&
        (requestedRecoveryAttemptId === null || memo.recovery_attempt_id === requestedRecoveryAttemptId) &&
        memo.recovery_note === effectiveReason;
      if (sameResolution) {
        if (existsSync(safeMemoPath) && isFileStatusOpen(readFileSync(safeMemoPath, "utf8")).open) {
          writeFileAtomic(safeMemoPath, resolveMemoFileWithResolution(memo, lang));
          writeFileAtomic(paths.digestPath, renderDigest(manifest, lang));
        }
        return {
          memo,
          manifest_path: paths.manifestPath,
          digest_path: paths.digestPath,
          replayed: true,
          warnings,
        };
      }
      throw new VerificationError("verify.memo-already-resolved", "Steering Memo is already resolved with a different disposition.", {
        memo_id: memo.memo_id,
        existing_disposition: memo.disposition,
        requested_disposition: input.disposition,
      });
    }

    let recoveryCpSha: string | null = null;
    let recoveryAttemptId: string | null = null;
    let recoveryNote: string | null = requestedReason;

    if (input.disposition === "fixed-and-reverified") {
      if (requestedRecoveryAttemptId !== null) {
        const recoveryIndex = manifest.attempts.findIndex((a) => a.attempt_id === requestedRecoveryAttemptId);
        const recovery = recoveryIndex === -1 ? undefined : manifest.attempts[recoveryIndex];
        if (recovery === undefined) {
          throw new VerificationError(
            "verify.recovery-invalid",
            "Recovery attempt does not exist in verification manifest.",
            { memo_id: memo.memo_id, recovery_attempt_id: requestedRecoveryAttemptId },
          );
        }
        if (recovery.verdict !== "on-track") {
          throw new VerificationError(
            "verify.recovery-invalid",
            "Recovery attempt must have verdict on-track.",
            { memo_id: memo.memo_id, recovery_attempt_id: recovery.attempt_id, verdict: recovery.verdict },
          );
        }
        if (memo.cp !== "unspecified" && normalizeCp(recovery.cp) !== normalizeCp(memo.cp)) {
          throw new VerificationError(
            "verify.recovery-invalid",
            "Recovery attempt must belong to the same checkpoint as the memo.",
            { memo_id: memo.memo_id, memo_cp: memo.cp, recovery_cp: recovery.cp },
          );
        }
        if (recovery.cp_sha.trim() === "") {
          throw new VerificationError(
            "verify.recovery-invalid",
            "Recovery attempt must carry a non-empty cp_sha.",
            { memo_id: memo.memo_id, recovery_attempt_id: recovery.attempt_id },
          );
        }
        if (memo.attempt_id !== "") {
          const memoAttemptIndex = manifest.attempts.findIndex((a) => a.attempt_id === memo!.attempt_id);
          if (memoAttemptIndex !== -1 && recoveryIndex <= memoAttemptIndex) {
            throw new VerificationError(
              "verify.recovery-invalid",
              "Recovery attempt must be recorded after the failing attempt that opened the memo.",
              {
                memo_id: memo.memo_id,
                memo_attempt_id: memo.attempt_id,
                recovery_attempt_id: recovery.attempt_id,
              },
            );
          }
        }
        recoveryAttemptId = recovery.attempt_id;
        recoveryCpSha = recovery.cp_sha;
      } else {
        const autoRecovery = findLatestPostFailureRecovery(manifest, memo);
        if (autoRecovery !== null) {
          recoveryAttemptId = autoRecovery.attempt_id;
          recoveryCpSha = autoRecovery.cp_sha;
        } else if (requestedReason !== null) {
          warnings.push("No post-failure on-track attempt found for this CP; resolved as fixed-and-reverified using supplied --reason.");
        } else {
          throw new VerificationError(
            "verify.recovery-invalid",
            "fixed-and-reverified requires a post-failure on-track attempt for the same CP, or a non-empty --reason <text>.",
            { memo_id: memo.memo_id, disposition: input.disposition },
          );
        }
      }
    } else if (requestedReason === null) {
      recoveryNote = defaultNote;
      warnings.push(`No --reason supplied for ${input.disposition}; recorded default note.`);
    }

    const now = new Date().toISOString();
    memo.status = "resolved";
    memo.disposition = input.disposition;
    memo.recovery_attempt_id = recoveryAttemptId;
    memo.recovery_cp_sha = recoveryCpSha;
    memo.recovery_note = recoveryNote;
    memo.resolved_at = now;
    if (importedFromDisk) manifest.memos.push(memo);
    manifest.updated_at = now;

    writeFileAtomic(paths.manifestPath, `${JSON.stringify(manifest, null, 2)}\n`);
    if (existsSync(safeMemoPath)) {
      writeFileAtomic(safeMemoPath, resolveMemoFileWithResolution(memo, lang));
    }
    writeFileAtomic(paths.digestPath, renderDigest(manifest, lang));

    return {
      memo,
      manifest_path: paths.manifestPath,
      digest_path: paths.digestPath,
      replayed: false,
      warnings,
    };
  });
}

function tryReadManifestForGate(paths: EvidencePaths): { manifest: VerificationManifest | null; invalid: boolean } {
  if (!existsSync(paths.manifestPath)) return { manifest: null, invalid: false };
  try {
    return { manifest: readManifest(paths), invalid: false };
  } catch {
    return { manifest: null, invalid: true };
  }
}

function mergeOpenMemos(scoped: readonly string[], root: readonly string[]): string[] {
  if (root.length === 0) return [...scoped];
  return [...new Set([...scoped, ...root])].sort();
}

function collectRootOpenMemos(
  harnessRoot: string,
  workflowId: string,
  requestedPlanId: string,
  scopedPaths: EvidencePaths,
): string[] {
  const workflowIdTrimmed = workflowId.trim();
  if (requestedPlanId === "" || requestedPlanId === workflowIdTrimmed) return [];
  const rootPaths = evidencePaths(harnessRoot, workflowId);
  if (rootPaths.evidenceRoot === scopedPaths.evidenceRoot) return [];
  const { manifest: rootManifest, invalid: rootInvalid } = tryReadManifestForGate(rootPaths);
  if (rootInvalid || rootManifest === null) {
    return scanOpenMemos(rootPaths.steeringDir, []);
  }
  if (
    rootManifest.plan_id === requestedPlanId ||
    rootManifest.plan_id === workflowIdTrimmed ||
    rootManifest.plan_id === "ad-hoc"
  ) {
    return scanOpenMemos(rootPaths.steeringDir, rootManifest.memos);
  }
  return [];
}

function checkOpenMemosWhenPlanAbsent(
  paths: EvidencePaths,
  requestedPlanId: string,
  rootOpenMemos: readonly string[],
): VerificationGateResult {
  const { manifest, invalid } = tryReadManifestForGate(paths);
  const isPlanMismatch = manifest !== null && requestedPlanId !== "" && manifest.plan_id !== requestedPlanId;
  const openMemos = mergeOpenMemos(
    scanOpenMemos(paths.steeringDir, invalid || isPlanMismatch ? [] : (manifest?.memos ?? [])),
    rootOpenMemos,
  );
  if (invalid) {
    return {
      applicable: true,
      ok: false,
      cadence: null,
      missing_checkpoints: ["manifest-invalid"],
      open_memos: openMemos,
      attempts_count: 0,
      manifest_path: paths.manifestPath,
      digest_path: paths.digestPath,
    };
  }
  if (isPlanMismatch) {
    return {
      applicable: true,
      ok: false,
      cadence: manifest.verification_cadence,
      missing_checkpoints: ["manifest-plan-mismatch"],
      open_memos: openMemos,
      attempts_count: manifest.attempts.length,
      manifest_path: paths.manifestPath,
      digest_path: paths.digestPath,
    };
  }
  if (openMemos.length > 0) {
    return {
      applicable: true,
      ok: false,
      cadence: manifest?.verification_cadence ?? null,
      missing_checkpoints: [],
      open_memos: openMemos,
      attempts_count: manifest?.attempts.length ?? 0,
      manifest_path: paths.manifestPath,
      digest_path: paths.digestPath,
    };
  }
  return {
    applicable: false,
    ok: true,
    cadence: null,
    missing_checkpoints: [],
    open_memos: [],
    attempts_count: 0,
    manifest_path: paths.manifestPath,
    digest_path: paths.digestPath,
  };
}

/** Evaluate whether a plan satisfies its declared verification cadence and has no open Steering Memos. */
export function evaluateVerificationGate(input: EvaluateVerificationGateInput): VerificationGateResult {
  const requestedPlanId = input.planId?.trim() ?? "";
  const paths = evidencePaths(input.harnessRoot, input.workflowId, requestedPlanId);
  const rootOpenMemos = collectRootOpenMemos(input.harnessRoot, input.workflowId, requestedPlanId, paths);
  if (!input.planFilePath) {
    return checkOpenMemosWhenPlanAbsent(paths, requestedPlanId, rootOpenMemos);
  }

  let raw: string;
  try {
    raw = readFileSync(input.planFilePath, "utf8");
  } catch (error) {
    if ((error as NodeJS.ErrnoException)?.code === "ENOENT") {
      return checkOpenMemosWhenPlanAbsent(paths, requestedPlanId, rootOpenMemos);
    }
    const { manifest, invalid } = tryReadManifestForGate(paths);
    const isPlanMismatch = manifest !== null && requestedPlanId !== "" && manifest.plan_id !== requestedPlanId;
    const openMemos = mergeOpenMemos(
      scanOpenMemos(paths.steeringDir, invalid || isPlanMismatch ? [] : (manifest?.memos ?? [])),
      rootOpenMemos,
    );
    return {
      applicable: true,
      ok: false,
      cadence: null,
      missing_checkpoints: ["plan-unreadable"],
      open_memos: openMemos,
      attempts_count: 0,
      manifest_path: paths.manifestPath,
      digest_path: paths.digestPath,
    };
  }

  let frontmatter: Record<string, unknown>;
  let body: string;
  try {
    const split = extractFrontmatterAndBody(raw);
    body = split.body;
    frontmatter = split.frontmatter.trim() !== "" ? parseDocumentFrontmatter(split.frontmatter, input.planFilePath) : {};
  } catch {
    const { manifest, invalid } = tryReadManifestForGate(paths);
    const isPlanMismatch = manifest !== null && requestedPlanId !== "" && manifest.plan_id !== requestedPlanId;
    const openMemos = mergeOpenMemos(
      scanOpenMemos(paths.steeringDir, invalid || isPlanMismatch ? [] : (manifest?.memos ?? [])),
      rootOpenMemos,
    );
    return {
      applicable: true,
      ok: false,
      cadence: manifest?.verification_cadence ?? null,
      missing_checkpoints: ["plan-frontmatter-invalid"],
      open_memos: openMemos,
      attempts_count: manifest?.attempts.length ?? 0,
      manifest_path: paths.manifestPath,
      digest_path: paths.digestPath,
    };
  }

  const { cadence, surface } = extractCadenceAndSurface(frontmatter);
  const { manifest, invalid } = tryReadManifestForGate(paths);
  const isPlanMismatch = manifest !== null && requestedPlanId !== "" && manifest.plan_id !== requestedPlanId;
  if (surface === "none" || (cadence !== "sync-checkpoint" && cadence !== "async-sidecar")) {
    const openMemos = mergeOpenMemos(
      scanOpenMemos(paths.steeringDir, invalid || isPlanMismatch ? [] : (manifest?.memos ?? [])),
      rootOpenMemos,
    );
    if (invalid) {
      return {
        applicable: true,
        ok: false,
        cadence,
        missing_checkpoints: ["manifest-invalid"],
        open_memos: openMemos,
        attempts_count: 0,
        manifest_path: paths.manifestPath,
        digest_path: paths.digestPath,
      };
    }
    if (isPlanMismatch) {
      return {
        applicable: true,
        ok: false,
        cadence,
        missing_checkpoints: ["manifest-plan-mismatch"],
        open_memos: openMemos,
        attempts_count: manifest.attempts.length,
        manifest_path: paths.manifestPath,
        digest_path: paths.digestPath,
      };
    }
    if (openMemos.length > 0) {
      return {
        applicable: true,
        ok: false,
        cadence: cadence || "ad-hoc",
        missing_checkpoints: [],
        open_memos: openMemos,
        attempts_count: manifest?.attempts.length ?? 0,
        manifest_path: paths.manifestPath,
        digest_path: paths.digestPath,
      };
    }
    return {
      applicable: false,
      ok: true,
      cadence,
      missing_checkpoints: [],
      open_memos: [],
      attempts_count: 0,
      manifest_path: paths.manifestPath,
      digest_path: paths.digestPath,
    };
  }

  if (invalid) {
    const openMemos = mergeOpenMemos(scanOpenMemos(paths.steeringDir, []), rootOpenMemos);
    return {
      applicable: true,
      ok: false,
      cadence,
      missing_checkpoints: ["manifest-invalid"],
      open_memos: openMemos,
      attempts_count: 0,
      manifest_path: paths.manifestPath,
      digest_path: paths.digestPath,
    };
  }
  if (isPlanMismatch) {
    const openMemos = mergeOpenMemos(scanOpenMemos(paths.steeringDir, []), rootOpenMemos);
    return {
      applicable: true,
      ok: false,
      cadence,
      missing_checkpoints: ["manifest-plan-mismatch"],
      open_memos: openMemos,
      attempts_count: manifest.attempts.length,
      manifest_path: paths.manifestPath,
      digest_path: paths.digestPath,
    };
  }

  const openMemos = mergeOpenMemos(scanOpenMemos(paths.steeringDir, manifest?.memos ?? []), rootOpenMemos);
  const missingCheckpoints = missingCheckpointsFor(manifest, cadence, body);

  return {
    applicable: true,
    ok: openMemos.length === 0 && missingCheckpoints.length === 0,
    cadence,
    missing_checkpoints: missingCheckpoints,
    open_memos: openMemos,
    attempts_count: manifest?.attempts.length ?? 0,
    manifest_path: paths.manifestPath,
    digest_path: paths.digestPath,
  };
}

function planIdFromFile(filePath: string): string {
  try {
    const raw = readFileSync(filePath, "utf8");
    const split = extractFrontmatterAndBody(raw);
    if (split.frontmatter.trim() === "") return "";
    const fm = parseDocumentFrontmatter(split.frontmatter, filePath);
    if (typeof fm.plan_id === "string" && fm.plan_id.trim() !== "") return fm.plan_id.trim();
    if (typeof fm.id === "string" && fm.id.trim() !== "") return fm.id.trim();
    return "";
  } catch {
    return "";
  }
}

function planIdFromFilePath(filePath: string): string {
  return planIdFromFile(filePath) || basename(filePath).replace(/\.md$/, "");
}

/** Inspect verification state, disk-scanned open memos, soft-lint warnings, and next hints. */
export function inspectVerification(input: InspectVerificationInput): InspectVerificationResult {
  const pathPlanId =
    input.planId?.trim() ||
    (input.planFilePath !== undefined ? planIdFromFilePath(input.planFilePath) : "") ||
    undefined;
  const paths = evidencePaths(input.harnessRoot, input.workflowId, pathPlanId);
  const exists = existsSync(paths.manifestPath);
  const manifest = exists ? readManifest(paths) : null;
  const openMemos = scanOpenMemos(paths.steeringDir, manifest?.memos ?? []);
  const effectivePlanFile =
    input.planFilePath !== undefined
      ? input.planFilePath
      : manifest !== null && manifest.plan_path.trim() !== ""
        ? manifest.plan_path
        : undefined;
  const gate =
    effectivePlanFile !== undefined
      ? evaluateVerificationGate({
          harnessRoot: input.harnessRoot,
          workflowId: input.workflowId,
          planId: pathPlanId ?? "",
          planFilePath: effectivePlanFile,
        })
      : null;
  const planArgs =
    pathPlanId !== undefined && pathPlanId !== input.workflowId.trim()
      ? ["--plan", pathPlanId]
      : [];

  const warnings: string[] = [];
  const next: string[][] = [];
  const pairedAttemptsCount = manifest === null ? 0 : countPairedAttempts(manifest);

  if (!exists) {
    warnings.push(`Verification manifest is not initialized for workflow ${input.workflowId}.`);
    next.push(["mstar", "verify", "init", "--workflow", input.workflowId, "--plan", pathPlanId ?? "<plan-id>"]);
  } else if (manifest !== null) {
    if (manifest.verification_cadence === "ad-hoc") {
      warnings.push("Workspace is initialized in ad-hoc cadence mode.");
    }
    if (
      manifest.verification_surface === "visual" &&
      pairedAttemptsCount === 0 &&
      !hasFeatureAbsentBaseline(manifest.base_status, manifest.base_reason)
    ) {
      warnings.push(
        'Visual verification has no paired Base/CP captures and no recorded feature-absent baseline; capture Base at base_sha or pass --base-status feature-absent --base-reason "<proof>".',
      );
    }
    const unpinnedCount = manifest.attempts.filter((a) => a.cp_sha === "unpinned").length;
    if (unpinnedCount > 0) {
      warnings.push(`${unpinnedCount} verification attempt(s) were recorded with unpinned cp_sha.`);
    }
  }
  if (openMemos.length > 0) {
    const memoId = openMemos[0]!;
    warnings.push(`Open Steering Memo(s): ${openMemos.join(", ")}.`);
    const memo = manifest?.memos.find((m) => m.memo_id === memoId);
    const hasRecovery = manifest !== null && memo !== undefined && findLatestPostFailureRecovery(manifest, memo) !== null;
    const resolveMemoCmd = [
      "mstar",
      "verify",
      "resolve-memo",
      "--workflow",
      input.workflowId,
      ...planArgs,
      "--memo",
      memoId,
      "--disposition",
      "fixed-and-reverified",
    ];
    if (hasRecovery) {
      next.push(resolveMemoCmd);
    } else {
      warnings.push(
        `Open Steering Memo ${memoId} has no post-failure on-track recovery attempt; pass --reason "<reason>" or record one with mstar verify record --cp <cp> --verdict on-track before resolving.`,
      );
      next.push([...resolveMemoCmd, "--reason", "<reason>"]);
    }
  }
  if (gate !== null && gate.applicable && gate.missing_checkpoints.length > 0) {
    warnings.push(`Unrecorded or incomplete checkpoint(s): ${gate.missing_checkpoints.join(", ")}.`);
    const nextCp = gate.missing_checkpoints[0]!;
    if (!nextCp.startsWith("manifest-") && !nextCp.startsWith("plan-") && nextCp !== "declared-checkpoints") {
      next.push([
        "mstar",
        "verify",
        "record",
        "--workflow",
        input.workflowId,
        ...planArgs,
        "--cp",
        nextCp,
        "--verdict",
        "on-track",
        ...(nextCp === "sidecar"
          ? ["--base-observation", "<abs-path>", "--cp-observation", "<abs-path>"]
          : []),
      ]);
    }
  }

  return {
    exists,
    evidence_root: paths.evidenceRoot,
    manifest_path: paths.manifestPath,
    digest_path: paths.digestPath,
    diff_index_path: existsSync(paths.diffIndexPath) ? paths.diffIndexPath : null,
    manifest,
    open_memos: openMemos,
    goal_contract: manifest?.goal_contract ?? null,
    prototype_revision: manifest?.prototype_revision ?? null,
    prototype_file: manifest?.prototype_file ?? null,
    base_status: manifest?.base_status ?? null,
    base_reason: manifest?.base_reason ?? null,
    paired_attempts_count: pairedAttemptsCount,
    attempts_count: manifest?.attempts.length ?? 0,
    gate,
    warnings,
    next,
  };
}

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

function resolveLockHarnessRoot(harnessRoot: string): string {
  if (typeof harnessRoot !== "string" || harnessRoot.trim() === "") {
    throw new VerificationError("verify.invalid-input", "harnessRoot must be a non-empty path.", { field: "harnessRoot" });
  }
  return resolve(harnessRoot);
}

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

/** Add one or more repo-contained paths to <harnessRoot>/locked-paths.json atomically. */
export function lockVerificationTests(input: LockVerificationTestsInput): LockVerificationTestsResult {
  const resolvedHarness = resolveLockHarnessRoot(input.harnessRoot);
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

export type BehavioralProbeCheck = {
  downgraded: boolean;
  reason: string | null;
  matched: string | null;
};

const UNIT_RUNNER_START_RE =
  /^(?:(?:npx|bunx|pnpm\s+exec|yarn\s+exec|uv\s+run)\s+)?(bun\s+test|vitest(?:\s+run)?|jest|mocha|pytest|go\s+test|cargo\s+test|npm\s+(?:run\s+)?test(?::unit)?|pnpm\s+(?:run\s+)?test(?::unit)?|yarn\s+(?:run\s+)?test(?::unit)?|node\s+--test)(?![\w:-])/i;

const UNIT_EXPLICIT_REJECT_RE =
  /(?:^|[\s"'=/])src\/|(?:^|[\s"'=/])unit\/|(?:^|\s)--unit\b/i;

const REAL_TEST_SURFACE_RE =
  /(?:^|[\s"'=/])packages\/(?:cli|commands|engine)\/test\/|(?:^|[\s"'=])(?:\.\/)?tests?\/(?!unit\/)/i;

const BUILT_ARTIFACT_TARGET_RE =
  /(?:^|[\s"'=/])(?:dist|build|bin)\/|(?<!\.(?:test|spec))\.(?:mjs|cjs)\b/i;

const LIVE_TOOL_TARGET_RE =
  /\b(?:playwright|cypress|puppeteer)\b|\bcurl\s+|https?:\/\/|\bmstar\s+/i;

const LEADING_ENV_ASSIGN_RE =
  /^[A-Za-z_][A-Za-z0-9_]*=(?:"(?:\\.|[^"\\])*"|'[^']*'|[^\s]+)\s+/;

const SHELL_WRAPPER_RE =
  /^(?:\/usr\/bin\/|\/bin\/)?(?:sh|bash|zsh)\s+-[a-zA-Z]*c[a-zA-Z]*\s+([\s\S]+)$/i;

const MAX_PROBE_UNWRAP_DEPTH = 3;

function stripShellComments(command: string): string {
  let out = "";
  let inSingle = false;
  let inDouble = false;
  let escaped = false;
  let skippingComment = false;
  for (let i = 0; i < command.length; i += 1) {
    const ch = command[i]!;
    if (skippingComment) {
      if (ch === "\n") {
        skippingComment = false;
        out += ch;
      }
      continue;
    }
    if (escaped) {
      out += ch;
      escaped = false;
      continue;
    }
    if (ch === "\\" && !inSingle) {
      out += ch;
      escaped = true;
      continue;
    }
    if (ch === "'" && !inDouble) {
      inSingle = !inSingle;
      out += ch;
      continue;
    }
    if (ch === '"' && !inSingle) {
      inDouble = !inDouble;
      out += ch;
      continue;
    }
    if (ch === "#" && !inSingle && !inDouble && (i === 0 || /\s/.test(command[i - 1]!))) {
      skippingComment = true;
      continue;
    }
    out += ch;
  }
  return out;
}

function splitShellSegments(command: string): string[] {
  const segments: string[] = [];
  let current = "";
  let inSingle = false;
  let inDouble = false;
  let escaped = false;
  for (let i = 0; i < command.length; i += 1) {
    const ch = command[i]!;
    if (escaped) {
      current += ch;
      escaped = false;
      continue;
    }
    if (ch === "\\" && !inSingle) {
      current += ch;
      escaped = true;
      continue;
    }
    if (ch === "'" && !inDouble) {
      inSingle = !inSingle;
      current += ch;
      continue;
    }
    if (ch === '"' && !inSingle) {
      inDouble = !inDouble;
      current += ch;
      continue;
    }
    if (!inSingle && !inDouble) {
      const next = command[i + 1];
      if ((ch === "&" && next === "&") || (ch === "|" && next === "|")) {
        const trimmed = current.trim();
        if (trimmed !== "") segments.push(trimmed);
        current = "";
        i += 1;
        continue;
      }
      if (ch === ";" || ch === "|" || ch === "\n") {
        const trimmed = current.trim();
        if (trimmed !== "") segments.push(trimmed);
        current = "";
        continue;
      }
    }
    current += ch;
  }
  const trailing = current.trim();
  if (trailing !== "") segments.push(trailing);
  return segments;
}

function stripLeadingEnvAssignments(segment: string): string {
  let cursor = segment.trim();
  while (LEADING_ENV_ASSIGN_RE.test(cursor)) {
    cursor = cursor.replace(LEADING_ENV_ASSIGN_RE, "").trim();
  }
  return cursor;
}

function unwrapQuotedShellPayload(rawArg: string): string {
  const trimmed = rawArg.trim();
  if (trimmed.length >= 2 && trimmed[0] === "'") {
    const end = trimmed.indexOf("'", 1);
    if (end !== -1) return trimmed.slice(1, end);
  }
  if (trimmed.length >= 2 && trimmed[0] === '"') {
    let out = "";
    for (let i = 1; i < trimmed.length; i += 1) {
      const ch = trimmed[i]!;
      if (ch === "\\" && i + 1 < trimmed.length) {
        const next = trimmed[i + 1]!;
        if (next === '"' || next === "\\" || next === "$" || next === "`") {
          out += next;
          i += 1;
          continue;
        }
      }
      if (ch === '"') return out;
      out += ch;
    }
  }
  return trimmed;
}

function checkBehavioralSegment(rawSegment: string, depth: number): BehavioralProbeCheck {
  const seg = stripLeadingEnvAssignments(rawSegment);
  if (seg === "") return { downgraded: false, reason: null, matched: null };

  if (depth < MAX_PROBE_UNWRAP_DEPTH) {
    const wrapperMatch = SHELL_WRAPPER_RE.exec(seg);
    if (wrapperMatch !== null) {
      const inner = unwrapQuotedShellPayload(wrapperMatch[1]!);
      return checkBehavioralCommand(inner, depth + 1);
    }
  }

  const runnerMatch = UNIT_RUNNER_START_RE.exec(seg);
  if (runnerMatch === null) return { downgraded: false, reason: null, matched: null };

  const runner = runnerMatch[1]!.toLowerCase().replace(/\s+/g, " ");
  const args = seg.slice(runnerMatch[0].length).trim();

  if (UNIT_EXPLICIT_REJECT_RE.test(args)) {
    return {
      downgraded: true,
      reason: "unit-test runner targets src/ or unit test files without a built artifact, integration, or hermetic E2E surface",
      matched: seg,
    };
  }

  const hasAllowedTarget =
    REAL_TEST_SURFACE_RE.test(args) ||
    BUILT_ARTIFACT_TARGET_RE.test(args) ||
    LIVE_TOOL_TARGET_RE.test(args) ||
    (runner === "cargo test" && /(?:^|\s)--test\s+\S+/i.test(args)) ||
    (runner === "go test" && /(?:^|\s)-tags(?:=|\s+)(?:integration|e2e|contract)\b/i.test(args));

  if (hasAllowedTarget) {
    return { downgraded: false, reason: null, matched: null };
  }

  const tokens = args === "" ? [] : args.split(/\s+/);
  const hasConcreteTarget = tokens.some(
    (token) => !token.startsWith("-") && token !== "--" && token !== "." && token !== "./...",
  );
  if (!hasConcreteTarget) {
    return {
      downgraded: true,
      reason: "bare unit-test runner without a behavioral or built-artifact target",
      matched: seg,
    };
  }

  return {
    downgraded: true,
    reason: "unit-test runner targets src/ or unit test files without a built artifact, integration, or hermetic E2E surface",
    matched: seg,
  };
}

function checkBehavioralCommand(command: string, depth: number): BehavioralProbeCheck {
  const withoutComments = stripShellComments(command).trim();
  if (withoutComments === "" || isPlaceholder(withoutComments) || withoutComments.toLowerCase() === "unspecified") {
    return {
      downgraded: true,
      reason: "probe is empty or placeholder",
      matched: withoutComments || "<empty>",
    };
  }
  const segments = splitShellSegments(withoutComments);
  for (const segment of segments) {
    const check = checkBehavioralSegment(segment, depth);
    if (check.downgraded) return check;
  }
  return { downgraded: false, reason: null, matched: null };
}

/** Flag pure unit-test runners masquerading as behavioral probes without rejecting real built/integration/E2E commands. */
export function detectUnitOnlyBehavioralProbe(command: string): BehavioralProbeCheck {
  const trimmed = typeof command === "string" ? command.trim() : "";
  if (trimmed === "" || isPlaceholder(trimmed) || trimmed.toLowerCase() === "unspecified") {
    return {
      downgraded: true,
      reason: "probe is empty or placeholder",
      matched: trimmed || "<empty>",
    };
  }
  return checkBehavioralCommand(trimmed, 0);
}

const EMBEDDED_UNIT_RUNNER_RE =
  /(?:^|[\s"'`(:=;|&])((?:(?:npx|bunx|pnpm\s+exec|yarn\s+exec|uv\s+run)\s+)?(?:bun\s+test|vitest(?:\s+run)?|jest|mocha|pytest|go\s+test|cargo\s+test|npm\s+(?:run\s+)?test(?::unit)?|pnpm\s+(?:run\s+)?test(?::unit)?|yarn\s+(?:run\s+)?test(?::unit)?|node\s+--test)(?![\w:-])[^;\n|`]*)/gi;

const EMBEDDED_UNIT_FILE_RE = /\.(?:test|spec)\.[a-z0-9]+\b|\btest_[a-z0-9_]+\.py\b/i;

function isWrappedByQuote(value: string, quote: "`" | "'" | '"'): boolean {
  if (value.length < 2 || value[0] !== quote || value[value.length - 1] !== quote) return false;
  for (let i = 1; i < value.length - 1; i += 1) {
    if (quote === '"' && value[i] === "\\") {
      i += 1;
      continue;
    }
    if (value[i] === quote) return false;
  }
  return true;
}

function stripOuterBackticks(value: string): string {
  let current = value.trim();
  if (isWrappedByQuote(current, "`")) {
    current = current.slice(1, -1).trim();
  }
  if (isWrappedByQuote(current, "'") || isWrappedByQuote(current, '"')) {
    current = current.slice(1, -1).trim();
  }
  return current;
}

function detectEmbeddedUnitOnlyRunner(text: string): BehavioralProbeCheck {
  const trimmed = stripOuterBackticks(text);
  if (trimmed === "" || isPlaceholder(trimmed)) {
    return { downgraded: false, reason: null, matched: null };
  }

  for (const codeMatch of trimmed.matchAll(/`([^`]+)`/g)) {
    const inner = codeMatch[1]!.trim();
    if (UNIT_RUNNER_START_RE.test(stripLeadingEnvAssignments(inner)) || SHELL_WRAPPER_RE.test(inner)) {
      const check = checkBehavioralCommand(inner, 0);
      if (check.downgraded) return check;
    }
  }

  const directFirst = stripLeadingEnvAssignments(trimmed);
  if (UNIT_RUNNER_START_RE.test(directFirst) || SHELL_WRAPPER_RE.test(directFirst)) {
    const check = checkBehavioralCommand(trimmed, 0);
    if (check.downgraded) return check;
  }

  for (const match of trimmed.matchAll(EMBEDDED_UNIT_RUNNER_RE)) {
    const candidate = match[1]!.trim().replace(/[),.;]+$/, "").trim();
    const check = checkBehavioralSegment(candidate, 0);
    if (!check.downgraded) continue;
    const isExactBare = trimmed.toLowerCase() === candidate.toLowerCase();
    if (
      UNIT_EXPLICIT_REJECT_RE.test(candidate) ||
      EMBEDDED_UNIT_FILE_RE.test(candidate) ||
      isExactBare
    ) {
      return check;
    }
  }

  return { downgraded: false, reason: null, matched: null };
}

function warnUnitOnlyBehavioralProbes(
  body: string,
  asyncConfig: VerificationAsyncConfig | null,
  cadence: VerificationCadence,
  workflowId: string,
  warnings: string[],
): void {
  const section = extractLevel2SectionVisible(body, "Verification Checkpoints");
  if (section !== null) {
    const bulletPattern = /^\s*[-*+]\s+(CP\d+)\s*:\s*(\S.*)$/i;
    const headingPattern = /^\s*#{3,6}\s+(CP\d+)\b/i;
    const tableRowPattern = /^\s*\|\s*`?(CP\d+)`?\s*\|(.*)\|\s*$/i;
    const probeLinePattern = /^\s*(?:[-*+]\s+)?(?:\*\*)?probe(?:\*\*)?\s*[:=]\s*(.*)$/i;
    const emitted = new Set<string>();
    const emitWarning = (id: string, check: BehavioralProbeCheck): void => {
      if (!check.downgraded) return;
      const key = `${id}\0${check.matched ?? ""}`;
      if (emitted.has(key)) return;
      emitted.add(key);
      warnings.push(
        `Behavioral checkpoint ${id} probe appears downgraded (${check.reason}): "${redactVerificationSecrets(check.matched ?? "")}". ` +
        `Recover with a real built artifact, contract/integration test, or hermetic E2E probe via: ` +
        `mstar verify journey --workflow ${workflowId} --scenario ${id} --command "<hermetic-cmd>"`,
      );
    };

    let currentCp: string | null = null;
    for (const line of section) {
      const bulletMatch = bulletPattern.exec(line);
      if (bulletMatch !== null) {
        currentCp = bulletMatch[1]!.toUpperCase();
        const rest = bulletMatch[2]!.trim();
        const probeMatch = /(?:^|;)\s*probe\s*=\s*([^;]*)/i.exec(rest);
        if (probeMatch !== null) {
          emitWarning(currentCp, detectUnitOnlyBehavioralProbe(stripOuterBackticks(probeMatch[1]!)));
        } else {
          emitWarning(currentCp, detectEmbeddedUnitOnlyRunner(rest));
        }
        continue;
      }

      const headingMatch = headingPattern.exec(line);
      if (headingMatch !== null) {
        currentCp = headingMatch[1]!.toUpperCase();
        continue;
      }

      const tableMatch = tableRowPattern.exec(line);
      if (tableMatch !== null) {
        const id = tableMatch[1]!.toUpperCase();
        const cells = tableMatch[2]!.split("|").map((cell) => cell.trim()).filter((cell) => cell !== "");
        for (const cell of cells) {
          emitWarning(id, detectEmbeddedUnitOnlyRunner(cell));
        }
        continue;
      }

      if (currentCp !== null) {
        const probeLineMatch = probeLinePattern.exec(line);
        if (probeLineMatch !== null) {
          emitWarning(currentCp, detectUnitOnlyBehavioralProbe(stripOuterBackticks(probeLineMatch[1]!)));
        }
      }
    }
  }
  if (cadence === "async-sidecar" && asyncConfig !== null) {
    const check = detectUnitOnlyBehavioralProbe(stripOuterBackticks(asyncConfig.probe));
    if (check.downgraded) {
      warnings.push(
        `Behavioral async_config.probe appears downgraded (${check.reason}): "${redactVerificationSecrets(check.matched ?? "")}". ` +
        `Recover with a real built artifact, contract/integration test, or hermetic E2E probe via: ` +
        `mstar verify journey --workflow ${workflowId} --scenario <id> --command "<hermetic-cmd>"`,
      );
    }
  }
}

export type BootstrapVerificationInput = {
  harnessRoot: string;
  projectDir?: string;
  app?: string;
  force?: boolean;
  cwd?: string;
};

export type BootstrapVerificationResult = {
  app: string;
  skill_name: string;
  root: string;
  target_dir: string;
  sync_commit: string;
  created: string[];
  skipped: string[];
  conflicts: string[];
  warnings: string[];
  next: string[][];
};

function resolveProjectDir(harnessRoot: string, projectDir?: string, cwd?: string): string {
  const resolvedHarness = resolveLockHarnessRoot(harnessRoot);
  if (projectDir !== undefined) {
    const trimmed = projectDir.trim();
    if (trimmed === "") {
      throw new VerificationError("verify.invalid-input", "projectDir must be a non-empty path.", {
        field: "projectDir",
      });
    }
    return resolve(trimmed);
  }
  if (cwd !== undefined && cwd.trim() !== "") {
    return resolve(cwd);
  }
  return dirname(resolvedHarness);
}

function normalizeVerifyAppName(projectDir: string, rawApp?: string): string {
  if (rawApp !== undefined) {
    const trimmed = rawApp.trim();
    if (trimmed === "") {
      throw new VerificationError("verify.invalid-input", "app must be a non-empty slug.", { field: "app" });
    }
    safeComponent(trimmed, "app");
    if (!/^[a-zA-Z0-9][a-zA-Z0-9_-]*$/.test(trimmed)) {
      throw new VerificationError(
        "verify.invalid-input",
        `Invalid app name "${trimmed}". Use alphanumeric characters, hyphens, or underscores only.`,
        { field: "app", value: trimmed },
      );
    }
    return trimmed.toLowerCase();
  }
  const base = basename(projectDir).toLowerCase().replace(/[^a-z0-9_-]+/g, "-").replace(/^-+|-+$/g, "");
  return base !== "" ? base : "app";
}

function assertContainedTargetPath(projectDir: string, candidatePath: string, field: string): string {
  let canonicalRoot: string;
  let canonicalTarget: string;
  try {
    canonicalRoot = landedPathOf(projectDir);
    canonicalTarget = landedPathOf(candidatePath);
  } catch (error) {
    if (error instanceof SymlinkResolutionError) {
      throw new VerificationError(
        "verify.invalid-input",
        `Path "${candidatePath}" failed symlink resolution: ${error.message}`,
        { field, path: candidatePath },
      );
    }
    throw error;
  }
  if (!isSameOrInsideDir(canonicalTarget, canonicalRoot)) {
    throw new VerificationError(
      "verify.invalid-input",
      `Path "${candidatePath}" resolves outside project directory ${projectDir}.`,
      { field, path: candidatePath, resolved_path: canonicalTarget, project_dir: projectDir },
    );
  }
  return candidatePath;
}

function renderBootstrapSkillMd(app: string, skillName: string, syncCommit: string): string {
  return [
    "---",
    `name: ${skillName}`,
    `description: Hermetic local behavioral verification checklist and journey runner guide for ${app}.`,
    `sync_commit: ${syncCommit}`,
    "---",
    "",
    `# ${skillName}`,
    "",
    "Hermetic local verification checklist. Run against local isolated instances only; never send traffic to production or use real user accounts.",
    "",
    "## 5-Axis Hermetic Verification Checklist",
    "",
    "1. **Isolate port & temp dir**: bind loopback (`127.0.0.1`) on an ephemeral port and store all state inside a disposable temp directory.",
    "2. **Seed deterministic fixtures**: create synthetic accounts and minimal deterministic data; avoid live production services or real credentials.",
    "3. **Drive real built surface**: execute the built CLI, server, UI, or contract-integration entrypoint rather than unit tests in `src/`.",
    "4. **Capture evidence + ability-to-fail proof**: record the journey result and how the probe would fail on regression using `mstar verify journey --ability-to-fail`.",
    "5. **Teardown & redact**: stop spawned processes, remove the disposable temp directory, and redact tokens or secrets before persisting evidence.",
    "",
    "## Feature Map",
    "",
    "Maintain scenario-to-path mappings in [features/README.md](features/README.md) and keep `sync_commit` updated when covered surfaces change.",
    "",
  ].join("\n");
}

function renderBootstrapFeaturesReadme(app: string, syncCommit: string): string {
  return [
    "---",
    `sync_commit: ${syncCommit}`,
    "---",
    "",
    `# ${app} Verification Feature Map`,
    "",
    "| Feature | Covered paths | Journey scenario | Probe command |",
    "| --- | --- | --- | --- |",
    "| Example feature | `src/` | `example-smoke` | `<hermetic-command>` |",
    "",
  ].join("\n");
}

/** Scaffold a hermetic project-local verify-<app> skill directory without overwriting existing files unless force is true. */
export function bootstrapVerification(input: BootstrapVerificationInput): BootstrapVerificationResult {
  const projectDir = resolveProjectDir(input.harnessRoot, input.projectDir, input.cwd);
  const app = normalizeVerifyAppName(projectDir, input.app);
  const skillName = `verify-${app}`;
  const targetDir = assertContainedTargetPath(
    projectDir,
    join(projectDir, ".agents", "skills", skillName),
    "targetDir",
  );
  const syncCommit = resolveGitHeadSha(projectDir);
  const force = input.force === true;

  const files: Array<{ path: string; content: string }> = [
    { path: join(targetDir, "SKILL.md"), content: renderBootstrapSkillMd(app, skillName, syncCommit) },
    { path: join(targetDir, "features", "README.md"), content: renderBootstrapFeaturesReadme(app, syncCommit) },
  ];

  const created: string[] = [];
  const skipped: string[] = [];
  const conflicts: string[] = [];
  const warnings: string[] = [];

  for (const file of files) {
    assertContainedTargetPath(projectDir, file.path, "targetFile");
    if (existsSync(file.path) && !force) {
      skipped.push(file.path);
      conflicts.push(file.path);
      warnings.push(`Skipped existing file without overwriting: ${file.path}. Pass --force to overwrite.`);
      continue;
    }
    mkdirSync(dirname(file.path), { recursive: true });
    writeFileAtomic(file.path, file.content);
    created.push(file.path);
  }

  return {
    app,
    skill_name: skillName,
    root: projectDir,
    target_dir: targetDir,
    sync_commit: syncCommit,
    created,
    skipped,
    conflicts,
    warnings,
    next: [["mstar", "verify", "doctor", "--project-dir", projectDir, "--app", app]],
  };
}

export type DoctorVerificationCheck = {
  id: string;
  ok: boolean;
  detail: string;
};

export type DoctorVerificationInput = {
  harnessRoot: string;
  projectDir?: string;
  app?: string;
  coveredPaths?: string[];
  cwd?: string;
};

export type DoctorVerificationResult = {
  ok: boolean;
  app: string | null;
  root: string;
  target_dir: string | null;
  sync_commit: string | null;
  head_sha: string | null;
  drifted_files: string[];
  checks: DoctorVerificationCheck[];
  warnings: string[];
  next: string[][];
};

function parseCoveredPathsFromFeaturesReadme(readmePath: string): string[] {
  if (!existsSync(readmePath)) return [];
  let content: string;
  try {
    content = readFileSync(readmePath, "utf8");
  } catch {
    return [];
  }
  const paths: string[] = [];
  const seen = new Set<string>();
  for (const line of content.split(/\r?\n/)) {
    const trimmed = line.trim();
    if (!trimmed.startsWith("|") || !trimmed.endsWith("|")) continue;
    const cols = trimmed.slice(1, -1).split("|").map((c) => c.trim());
    if (cols.length < 2) continue;
    const col0 = cols[0]!.toLowerCase();
    const col1 = cols[1]!;
    if (col0 === "feature" || /^[-:\s]+$/.test(col1)) continue;
    for (const part of col1.split(",")) {
      const cleaned = part.trim().replace(/^`|`$/g, "").replace(/^\.\//, "").replace(/\/+$/, "");
      if (cleaned === "" || isPlaceholder(cleaned)) continue;
      if (!seen.has(cleaned)) {
        seen.add(cleaned);
        paths.push(cleaned);
      }
    }
  }
  return paths;
}

function normalizeCoveredPath(raw: string): string {
  return raw.trim().replace(/\\/g, "/").replace(/^\.\//, "").replace(/\/+$/, "");
}

function matchesCoveredPath(filePath: string, coveredPaths: string[]): boolean {
  const normalizedFile = filePath.replace(/\\/g, "/").replace(/^\.\//, "");
  return coveredPaths.some((covered) => {
    const prefix = normalizeCoveredPath(covered);
    return prefix !== "" && (normalizedFile === prefix || normalizedFile.startsWith(`${prefix}/`));
  });
}

function extractSyncCommit(skillMdContent: string, source = "SKILL.md"): string | null {
  try {
    const { frontmatter, body } = extractFrontmatterAndBody(skillMdContent);
    if (frontmatter.trim() !== "") {
      const parsed = parseDocumentFrontmatter(frontmatter, source);
      const fmValue = parsed.sync_commit;
      if (typeof fmValue === "string" && fmValue.trim() !== "") {
        return fmValue.trim();
      }
    }
    const bodyMatch = /^\s*(?:[-*+]\s+)?sync_commit\s*:\s*(\S+)/im.exec(body);
    return bodyMatch?.[1]?.trim() || null;
  } catch {
    const fallbackMatch = /^\s*(?:[-*+]\s+)?sync_commit\s*:\s*(\S+)/im.exec(skillMdContent);
    return fallbackMatch?.[1]?.trim() || null;
  }
}

/** Read-only health check for a project-local verify-<app> skill directory, sync_commit drift, and isolation cues. */
export function doctorVerification(input: DoctorVerificationInput): DoctorVerificationResult {
  const projectDir = resolveProjectDir(input.harnessRoot, input.projectDir, input.cwd);
  const skillsRoot = join(projectDir, ".agents", "skills");
  const headSha = resolveGitHeadShaOrNull(projectDir);
  const explicitApp = input.app !== undefined ? normalizeVerifyAppName(projectDir, input.app) : null;

  let app: string | null = explicitApp;
  let targetDir: string | null = null;
  if (explicitApp !== null) {
    targetDir = assertContainedTargetPath(
      projectDir,
      join(skillsRoot, `verify-${explicitApp}`),
      "targetDir",
    );
  } else if (existsSync(skillsRoot)) {
    const candidates = readdirSync(skillsRoot, { withFileTypes: true })
      .filter((entry) => entry.isDirectory() && entry.name.startsWith("verify-") && entry.name.length > "verify-".length)
      .map((entry) => entry.name)
      .sort();
    if (candidates.length > 0) {
      const picked = candidates[0]!;
      app = picked.slice("verify-".length);
      targetDir = assertContainedTargetPath(projectDir, join(skillsRoot, picked), "targetDir");
    }
  }

  const bootstrapCmd = ["mstar", "verify", "bootstrap", "--project-dir", projectDir, ...(app !== null ? ["--app", app] : [])];
  if (targetDir === null || !existsSync(targetDir) || !statSync(targetDir).isDirectory()) {
    const detail = targetDir !== null
      ? `Verification skill directory not found: ${targetDir}`
      : `No verify-* skill directory found under ${skillsRoot}`;
    return {
      ok: false,
      app,
      root: projectDir,
      target_dir: targetDir,
      sync_commit: null,
      head_sha: headSha,
      drifted_files: [],
      checks: [{ id: "skill-dir", ok: false, detail }],
      warnings: [`${detail}. Run ${bootstrapCmd.join(" ")} to scaffold it.`],
      next: [bootstrapCmd],
    };
  }

  const checks: DoctorVerificationCheck[] = [
    { id: "skill-dir", ok: true, detail: `Found ${targetDir}` },
  ];
  const warnings: string[] = [];
  const next: string[][] = [];
  const driftedFiles: string[] = [];

  const skillMdPath = assertContainedTargetPath(projectDir, join(targetDir, "SKILL.md"), "skillMdPath");
  const featuresDirPath = assertContainedTargetPath(projectDir, join(targetDir, "features"), "featuresDirPath");
  const featuresReadmePath = assertContainedTargetPath(
    projectDir,
    join(featuresDirPath, "README.md"),
    "featuresReadmePath",
  );
  const hasSkillMd = existsSync(skillMdPath) && statSync(skillMdPath).isFile();
  const hasFeaturesDir = existsSync(featuresDirPath) && statSync(featuresDirPath).isDirectory();
  checks.push({
    id: "skill-md",
    ok: hasSkillMd,
    detail: hasSkillMd ? `Found ${skillMdPath}` : `Missing ${skillMdPath}`,
  });
  checks.push({
    id: "features-dir",
    ok: hasFeaturesDir,
    detail: hasFeaturesDir ? `Found ${featuresDirPath}` : `Missing ${featuresDirPath}`,
  });
  if (!hasSkillMd || !hasFeaturesDir) {
    warnings.push(`Verification skill is incomplete; run ${bootstrapCmd.join(" ")} to create missing files.`);
    next.push(bootstrapCmd);
  }

  let syncCommit: string | null = null;
  if (hasSkillMd) {
    const skillMdContent = readFileSync(skillMdPath, "utf8");
    syncCommit = extractSyncCommit(skillMdContent);
    if (syncCommit === null || syncCommit === "unpinned") {
      checks.push({
        id: "sync-commit",
        ok: false,
        detail: syncCommit === null ? "Missing sync_commit in SKILL.md" : "sync_commit is unpinned",
      });
      warnings.push("SKILL.md has no pinned sync_commit SHA; update it to a valid git commit SHA.");
    } else if (!/^[0-9a-f]{7,64}$/i.test(syncCommit)) {
      checks.push({
        id: "sync-commit",
        ok: false,
        detail: `sync_commit "${syncCommit}" is not a valid commit SHA (expected 7-64 hex characters)`,
      });
      warnings.push(`sync_commit "${syncCommit}" is not a valid hex commit SHA; skipped git resolution.`);
    } else {
      let resolvedSyncSha: string | null = null;
      try {
        const out = gitOutput(projectDir, ["rev-parse", "--verify", `${syncCommit}^{commit}`]);
        const text = out?.toString("utf8").trim() ?? "";
        resolvedSyncSha = text !== "" ? text : null;
      } catch {
        resolvedSyncSha = null;
      }
      if (resolvedSyncSha === null) {
        checks.push({
          id: "sync-commit",
          ok: false,
          detail: `sync_commit "${syncCommit}" does not resolve to a commit in ${projectDir}`,
        });
        warnings.push(`sync_commit "${syncCommit}" could not be resolved in git history.`);
      } else {
        checks.push({
          id: "sync-commit",
          ok: true,
          detail: `sync_commit resolves to ${resolvedSyncSha}`,
        });
        if (headSha !== null && resolvedSyncSha !== headSha) {
          const scope =
            input.coveredPaths !== undefined
              ? input.coveredPaths.map(normalizeCoveredPath).filter((p) => p !== "")
              : parseCoveredPathsFromFeaturesReadme(featuresReadmePath);
          let changedFiles: string[] = [];
          let diffError: string | null = null;
          try {
            const out = gitOutput(projectDir, [
              "diff",
              "--name-only",
              "--relative",
              `${resolvedSyncSha}..${headSha}`,
              "--",
              ".",
            ]);
            if (out === undefined) {
              diffError = `git diff --name-only --relative ${resolvedSyncSha}..${headSha} -- . exited with a non-zero status`;
            } else {
              changedFiles = out
                .toString("utf8")
                .split(/\r?\n/)
                .map((line) => line.trim())
                .filter((line) => line !== "");
            }
          } catch (error) {
            diffError = error instanceof Error ? error.message : String(error);
          }
          if (diffError !== null) {
            checks.push({
              id: "drift",
              ok: false,
              detail: `Failed to compare ${syncCommit}..${headSha} (${diffError})`,
            });
            warnings.push(
              `Failed to diff ${resolvedSyncSha}..${headSha} (${diffError}); verify git history availability (for example git fetch --unshallow) and rerun mstar verify doctor.`,
            );
          } else {
            const matched = scope.length > 0 ? changedFiles.filter((file) => matchesCoveredPath(file, scope)) : changedFiles;
            driftedFiles.push(...matched);
            if (driftedFiles.length > 0) {
              checks.push({
                id: "drift",
                ok: false,
                detail: `${driftedFiles.length} file(s) drifted between ${syncCommit} and ${headSha}`,
              });
              warnings.push(
                `${driftedFiles.length} covered file(s) changed since sync_commit ${syncCommit}: review SKILL.md and features/README.md, then update sync_commit.`,
              );
            } else {
              checks.push({
                id: "drift",
                ok: true,
                detail: `No covered-path drift between ${syncCommit} and ${headSha}`,
              });
            }
          }
        } else {
          checks.push({
            id: "drift",
            ok: true,
            detail: headSha === null ? "No git HEAD available for drift comparison" : "sync_commit matches HEAD",
          });
        }
      }
    }

    const missingCues: string[] = [];
    if (!/\b(?:temp|tmp)\b|disposable/i.test(skillMdContent)) missingCues.push("temp dir");
    if (!/\b(?:port|loopback|localhost|127\.0\.0\.1)\b/i.test(skillMdContent)) missingCues.push("port/loopback");
    if (!/\bhermetic\b|no\s+prod(?:uction)?|no\s+live/i.test(skillMdContent)) missingCues.push("hermetic/no-prod");
    checks.push({
      id: "isolation-cues",
      ok: missingCues.length === 0,
      detail:
        missingCues.length === 0
          ? "Isolation cues present (temp dir, port/loopback, hermetic/no-prod)"
          : `Missing isolation cues: ${missingCues.join(", ")}`,
    });
    if (missingCues.length > 0) {
      warnings.push(`SKILL.md is missing hermetic isolation cues: ${missingCues.join(", ")}.`);
    }
  }

  return {
    ok: checks.every((check) => check.ok),
    app,
    root: projectDir,
    target_dir: targetDir,
    sync_commit: syncCommit,
    head_sha: headSha,
    drifted_files: driftedFiles,
    checks,
    warnings,
    next,
  };
}

export const JOURNEY_OUTCOMES = ["passed", "failed", "blocked"] as const;
export type JourneyOutcome = (typeof JOURNEY_OUTCOMES)[number];

export const JOURNEY_COMMAND_TIMEOUT_MS = 90_000;
export const JOURNEY_MAX_BUFFER_BYTES = 10 * 1024 * 1024;

export type JourneyCommandResult = {
  exitCode: number | null;
  signal?: string | null;
  stdout: string;
  stderr: string;
  timedOut?: boolean;
  errorMessage?: string;
};

export type PreparedJourneyExecution = {
  scenario: string;
  trimmedCommand: string | null;
  resolvedEvidenceDir: string | null;
};

export type RecordVerificationJourneyInput = {
  harnessRoot: string;
  workflowId: string;
  planId?: string;
  scenario: string;
  command?: string;
  outcome?: JourneyOutcome;
  abilityToFail?: string;
  evidenceDir?: string;
  summary?: string;
  counterexample?: string;
  cpSha?: string;
  lang?: ProcessLanguage;
  cwd?: string;
  userHome?: string;
  env?: Record<string, string | undefined>;
  commandResult?: JourneyCommandResult;
};

export type RecordVerificationJourneyResult = RecordVerificationResult & {
  scenario: string;
  outcome: JourneyOutcome;
  command: string | null;
  exit_code: number | null;
  ability_to_fail: string | null;
};

const SECRET_REDACTION_PATTERNS: ReadonlyArray<[RegExp, string]> = [
  [/(Authorization\s*:\s*Bearer\s+)\S+/gi, "$1[REDACTED]"],
  [/(\bBearer\s+)\S+/gi, "$1[REDACTED]"],
  [/([a-z][a-z0-9+.-]*:\/\/)[^@\s/]+@/gi, "$1[REDACTED]@"],
];

const SECRET_ASSIGNMENT_RE =
  /(\b(?:[A-Z0-9_]*(?:TOKEN|SECRET|API_KEY|ACCESS_KEY|PRIVATE_KEY|PASSWORD)|TOKEN|SECRET|PASSWORD)\s*=\s*)("[^"]*"|'[^']*'|[^\s]+)/gi;

const GIT_OVERRIDE_ENV_VARS = ["GIT_DIR", "GIT_WORK_TREE", "GIT_COMMON_DIR", "GIT_INDEX_FILE"] as const;

/** Redact bearer tokens, secret env assignments, and URL credentials from persisted verification text. */
export function redactVerificationSecrets(text: string): string {
  let redacted = text;
  redacted = redacted.replace(SECRET_ASSIGNMENT_RE, (_match, prefix: string, value: string) => {
    if (value.length >= 2 && value.startsWith('"') && value.endsWith('"')) {
      return `${prefix}"[REDACTED]"`;
    }
    if (value.length >= 2 && value.startsWith("'") && value.endsWith("'")) {
      return `${prefix}'[REDACTED]'`;
    }
    return `${prefix}[REDACTED]`;
  });
  for (const [pattern, replacement] of SECRET_REDACTION_PATTERNS) {
    redacted = redacted.replace(pattern, replacement);
  }
  return redacted;
}

/** Build a sanitized env map for hermetic journey execution without git override variables. */
export function buildHermeticJourneyEnv(baseEnv: NodeJS.ProcessEnv = process.env): Record<string, string> {
  const env: Record<string, string> = {};
  for (const [key, value] of Object.entries(baseEnv)) {
    if (value !== undefined) env[key] = value;
  }
  for (const key of GIT_OVERRIDE_ENV_VARS) {
    delete env[key];
  }
  env.MSTAR_HERMETIC = "1";
  return env;
}

function lastNonEmptyLines(text: string, maxLines: number): string[] {
  return text
    .split(/\r?\n/)
    .map((line) => line.trimEnd())
    .filter((line) => line.trim() !== "")
    .slice(-maxLines);
}

function tailOutput(stdout: string, stderr: string): string | null {
  const stdoutLines = lastNonEmptyLines(redactVerificationSecrets(stdout), 4);
  const stderrLines = lastNonEmptyLines(redactVerificationSecrets(stderr), 6);
  const sections: string[] = [];
  if (stdoutLines.length > 0) sections.push(stdoutLines.join("\n"));
  if (stderrLines.length > 0) sections.push(stderrLines.join("\n"));
  const combined = sections.join("\n").trim();
  if (combined === "") return null;
  return combined.length > 800 ? combined.slice(-800) : combined;
}

function journeyOutcomeToVerdict(outcome: JourneyOutcome): VerificationVerdict {
  if (outcome === "passed") return "on-track";
  if (outcome === "failed") return "impl-drift";
  return "evidence-missing";
}

/** Validate journey identifiers, evidenceDir boundary, outcome, and behavioral probe before spawning. */
export function prepareJourneyExecution(
  input: Pick<
    RecordVerificationJourneyInput,
    "harnessRoot" | "workflowId" | "planId" | "scenario" | "command" | "outcome" | "evidenceDir"
  >,
): PreparedJourneyExecution {
  evidencePaths(input.harnessRoot, input.workflowId, input.planId);

  const scenarioRaw = input.scenario?.trim() ?? "";
  if (scenarioRaw === "") {
    throw new VerificationError("verify.invalid-input", "scenario must be a non-empty string.", {
      field: "scenario",
    });
  }
  const scenario = safeComponent(scenarioRaw, "scenario");

  if (input.outcome !== undefined && !(JOURNEY_OUTCOMES as readonly unknown[]).includes(input.outcome)) {
    throw new VerificationError(
      "verify.invalid-input",
      `outcome must be one of: ${JOURNEY_OUTCOMES.join(", ")}.`,
      { field: "outcome", value: input.outcome },
    );
  }

  const hasCommand = input.command !== undefined && input.command.trim() !== "";
  const trimmedCommand = hasCommand ? input.command!.trim() : null;
  if (trimmedCommand === null && input.outcome === undefined) {
    throw new VerificationError(
      "verify.invalid-input",
      `Provide --command "<hermetic-cmd>" or --outcome <${JOURNEY_OUTCOMES.join("|")}>. ` +
      `Run: mstar verify journey --workflow ${input.workflowId} --scenario ${scenario} --command "<hermetic-cmd>"`,
      { field: "command" },
    );
  }

  const sddCtx: SddBoundaryContext = {
    harnessRoot: input.harnessRoot,
    workflowId: input.workflowId,
    ...(input.planId === undefined ? {} : { planId: input.planId }),
  };
  let resolvedEvidenceDir: string | null = null;
  if (input.evidenceDir !== undefined && input.evidenceDir.trim() !== "") {
    resolvedEvidenceDir = resolve(input.evidenceDir.trim());
    assertNotInsideSddDir(resolvedEvidenceDir, sddCtx, "evidenceDir");
  }

  if (trimmedCommand !== null) {
    const probeCheck = detectUnitOnlyBehavioralProbe(trimmedCommand);
    if (probeCheck.downgraded) {
      const redactedCommand = redactVerificationSecrets(trimmedCommand);
      const redactedMatched = redactVerificationSecrets(probeCheck.matched ?? "");
      throw new VerificationError(
        "verify.invalid-input",
        `Refused unit-only or placeholder behavioral probe (${probeCheck.reason}): "${redactedMatched}". ` +
        `Recover by passing a real built artifact, contract/integration test, or hermetic E2E command: ` +
        `mstar verify journey --workflow ${input.workflowId} --scenario ${scenario} --command "<real-cmd>"`,
        { field: "command", command: redactedCommand, reason: probeCheck.reason, matched: redactedMatched },
      );
    }
  }

  return { scenario, trimmedCommand, resolvedEvidenceDir };
}

/** Execute or record a hermetic journey scenario into the canonical verification manifest, rejecting unit-only probes. */
export function recordVerificationJourney(input: RecordVerificationJourneyInput): RecordVerificationJourneyResult {
  const { scenario, trimmedCommand, resolvedEvidenceDir } = prepareJourneyExecution(input);

  let exitCode: number | null = null;
  let signal: string | null = null;
  let timedOut = false;
  let derivedOutcome: JourneyOutcome;
  let counterexample = input.counterexample?.trim() || undefined;

  if (trimmedCommand !== null) {
    let cmdResult: JourneyCommandResult;
    if (input.commandResult !== undefined) {
      cmdResult = input.commandResult;
    } else {
      const run = spawnSync("sh", ["-c", trimmedCommand], {
        cwd: input.cwd ?? process.cwd(),
        encoding: "utf8",
        env: buildHermeticJourneyEnv(process.env),
        timeout: JOURNEY_COMMAND_TIMEOUT_MS,
        maxBuffer: JOURNEY_MAX_BUFFER_BYTES,
      });
      const err = run.error as (NodeJS.ErrnoException | undefined);
      cmdResult = {
        exitCode: typeof run.status === "number" ? run.status : null,
        signal: run.signal ?? null,
        stdout: run.stdout ?? "",
        stderr: run.stderr ?? "",
        timedOut: err?.code === "ETIMEDOUT",
        ...(err === undefined ? {} : { errorMessage: err.message }),
      };
    }

    exitCode = cmdResult.exitCode;
    signal = cmdResult.signal ?? null;
    timedOut = cmdResult.timedOut === true;
    const succeeded = !timedOut && cmdResult.errorMessage === undefined && signal === null && exitCode === 0;

    if (!succeeded && input.outcome === "passed") {
      const failureDetail = timedOut
        ? `timed out after ${JOURNEY_COMMAND_TIMEOUT_MS}ms`
        : cmdResult.errorMessage !== undefined
          ? `errored (${redactVerificationSecrets(cmdResult.errorMessage)})`
          : signal !== null
            ? `terminated by signal ${signal}`
            : `exited with status ${String(exitCode)}`;
      throw new VerificationError(
        "verify.invalid-input",
        `Cannot record --outcome passed because the journey command ${failureDetail}. ` +
        `Omit --outcome to record the actual failure, or pass --outcome failed or --outcome blocked.`,
        { field: "outcome", outcome: input.outcome, exit_code: exitCode, signal, timed_out: timedOut },
      );
    }

    derivedOutcome = input.outcome ?? (succeeded ? "passed" : "failed");
    if (!succeeded && counterexample === undefined) {
      const outputTail = tailOutput(cmdResult.stdout, cmdResult.stderr);
      if (timedOut) {
        counterexample = `Command timed out after ${JOURNEY_COMMAND_TIMEOUT_MS}ms${outputTail ? `\n${outputTail}` : ""}`;
      } else if (cmdResult.errorMessage !== undefined) {
        counterexample = outputTail ? `${cmdResult.errorMessage}\n${outputTail}` : cmdResult.errorMessage;
      } else if (signal !== null) {
        counterexample = `Command terminated by signal ${signal}${outputTail ? `\n${outputTail}` : ""}`;
      } else {
        counterexample = outputTail ?? `Command exited with status ${String(exitCode)}`;
      }
    }
  } else {
    derivedOutcome = input.outcome!;
  }

  const redactedCommand = trimmedCommand !== null ? redactVerificationSecrets(trimmedCommand) : null;
  const redactedCounterexample = counterexample !== undefined ? redactVerificationSecrets(counterexample) : undefined;
  const verdict = journeyOutcomeToVerdict(derivedOutcome);
  const summaryParts: string[] = [
    input.summary?.trim() || `Journey ${scenario}: ${derivedOutcome}`,
  ];
  if (redactedCommand !== null) {
    summaryParts.push(`cmd=${redactedCommand}`);
    if (exitCode !== null) summaryParts.push(`exit=${exitCode}`);
    if (signal !== null) summaryParts.push(`signal=${signal}`);
    if (timedOut) summaryParts.push("timed_out=true");
  }
  if (resolvedEvidenceDir !== null && existsSync(resolvedEvidenceDir)) {
    summaryParts.push(`evidence_dir=${resolvedEvidenceDir}`);
  }

  const recordResult = recordVerification({
    harnessRoot: input.harnessRoot,
    workflowId: input.workflowId,
    ...(input.planId === undefined ? {} : { planId: input.planId }),
    cp: scenario,
    verdict,
    summary: summaryParts.join(" | "),
    ...(redactedCounterexample === undefined ? {} : { counterexample: redactedCounterexample }),
    ...(input.abilityToFail === undefined ? {} : { abilityToFail: input.abilityToFail }),
    ...(input.cpSha === undefined ? {} : { cpSha: input.cpSha }),
    ...(input.lang === undefined ? {} : { lang: input.lang }),
    ...(input.cwd === undefined ? {} : { cwd: input.cwd }),
    ...(input.userHome === undefined ? {} : { userHome: input.userHome }),
    ...(input.env === undefined ? {} : { env: input.env }),
  });

  return {
    ...recordResult,
    scenario,
    outcome: derivedOutcome,
    command: redactedCommand,
    exit_code: exitCode,
    ability_to_fail: recordResult.attempt.ability_to_fail ?? null,
  };
}
