/**
 * see skills/mstar-phase-gates/references/verification.md - Deterministic
 * filesystem-backed verification runtime under <harnessRoot>/evidence/<workflowId>/
 * (or <harnessRoot>/evidence/<workflowId>/<planId>/ when planId differs from workflowId).
 */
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

function withManifestLock<T>(paths: EvidencePaths, fn: () => T): T {
  mkdirSync(paths.evidenceRoot, { recursive: true });
  const lockPath = join(paths.evidenceRoot, ".manifest.lock");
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
        throw new VerificationError(
          "verify.manifest-conflict",
          "Verification manifest is locked by another writer. Retry after the concurrent mstar verify command finishes.",
          { lock_path: lockPath, manifest_path: paths.manifestPath },
        );
      }
      const delayMs = 15 + Math.floor(Math.random() * 20);
      Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, delayMs);
    }
  }
  if (fd === null) {
    throw new VerificationError(
      "verify.manifest-conflict",
      "Verification manifest is locked by another writer. Retry after the concurrent mstar verify command finishes.",
      { lock_path: lockPath, manifest_path: paths.manifestPath },
    );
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
  const pattern = /^\s*[-*+]\s+(CP\d+)\s*:\s*(\S.*)$/i;
  const seen = new Set<string>();
  const checkpoints: string[] = [];
  for (const line of section) {
    const match = pattern.exec(line);
    if (match === null) continue;
    const id = match[1]!.toUpperCase();
    const rest = match[2]!.trim();
    const probeMatch = /(?:^|;)\s*probe\s*=\s*([^;]*)/i.exec(rest);
    if (probeMatch !== null && isPlaceholder(probeMatch[1]!)) {
      warnings?.push(`Checkpoint ${id} has an empty or placeholder probe= value under ## Verification Checkpoints.`);
    }
    if (!seen.has(id)) {
      seen.add(id);
      checkpoints.push(id);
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
      ? "| \u5C1D\u8BD5 ID | \u68C0\u67E5\u70B9 | CP SHA | \u5224\u5B9A | \u76F2\u5305 | \u62A5\u544A | \u6458\u8981 | \u53CD\u4F8B / \u7F3A\u53E3 | L4 \u8303\u56F4 | \u8BB0\u5F55\u65F6\u95F4 |"
      : "| Attempt | CP | CP SHA | Verdict | Packet | Report | Summary | Counterexample / Gap | L4 Scope | Recorded At |",
    "| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |",
  ];
  if (manifest.attempts.length === 0) {
    lines.push(
      isZh
        ? "| - | - | - | - | - | - | - | \u6682\u65E0\u8BB0\u5F55 | - | - |"
        : "| - | - | - | - | - | - | - | No attempts recorded | - | - |",
    );
  } else {
    for (const attempt of manifest.attempts) {
      const note = attempt.counterexample ?? attempt.gap ?? "-";
      lines.push(
        `| ${cell(attempt.attempt_id)} | ${cell(attempt.cp)} | ${cell(attempt.cp_sha)} | ${cell(attempt.verdict)} | ${cell(attempt.packet_path)} | ${cell(attempt.report_path)} | ${cell(attempt.summary)} | ${cell(note)} | ${cell(attempt.reusable_l4_scope)} | ${cell(attempt.recorded_at)} |`,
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

    const now = new Date().toISOString();
    const attempt: VerificationAttempt = {
      attempt_id: attemptId,
      cp,
      cp_sha: cpSha,
      verdict: input.verdict,
      packet_path: packetPath,
      report_path: reportPath,
      summary: input.summary?.trim() || null,
      base_observation_path: baseObservationPath,
      cp_observation_path: cpObservationPath,
      counterexample: input.counterexample?.trim() || null,
      gap: input.gap?.trim() || null,
      reusable_l4_scope: input.scope?.trim() || (input.verdict === "on-track" ? cp : null),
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
