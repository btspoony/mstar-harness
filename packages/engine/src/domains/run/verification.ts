/**
 * see skills/mstar-phase-gates/references/verification.md - Deterministic
 * filesystem-backed verification runtime under <harnessRoot>/evidence/<runId>/
 * (or <harnessRoot>/evidence/<runId>/<planId>/ when planId differs from runId).
 */
import {
  closeSync,
  existsSync,
  lstatSync,
  mkdirSync,
  openSync,
  readFileSync,
  readdirSync,
  readSync,
  realpathSync,
  statSync,
  type Stats,
} from "node:fs";
import { basename, dirname, isAbsolute, join, relative, resolve } from "node:path";
import {
  extractFrontmatterAndBody,
  fencedCodeTracker,
  parseDocumentFrontmatter,
} from "../../kernel/document-frontmatter.js";
import { resolveLanguagePreferences } from "../../kernel/language.js";
import { declaredGoalIdsFromLines, parseCheckpointSection } from "../../kernel/plan-quality.js";
import type { ProcessLanguage } from "../../kernel/mstarc.js";
import {
  detectEmbeddedUnitOnlyRunner,
  warnUnitOnlyBehavioralProbes,
} from "./verification-probe.js";
import {
  computeVerificationScorecard,
  evaluateVerificationScorecardGate,
  isGateMinConfidenceValue,
  normalizeScorecardInput,
  type VerificationScorecard,
  type VerificationScorecardInput,
} from "./verification-scorecard.js";
import {
  BASE_STATUSES,
  type BaseStatus,
  DESIGN_METRICS_FILENAME,
  DESIGN_METRICS_TOLERANCE_PX,
  type DesignMetricCategory,
  type DesignMetricDiffRow,
  type DesignMetricDiffStatus,
  type DesignMetricsEvaluation,
  type DesignMetricsSnapshot,
  type EvidencePaths,
  MEMO_DISPOSITIONS,
  type MemoDisposition,
  type SddBoundaryContext,
  VERIFICATION_CADENCES,
  VERIFICATION_ERROR_CODES,
  VERIFICATION_VERDICTS,
  type VerificationAsyncConfig,
  type VerificationCadence,
  VerificationError,
  type VerificationErrorCode,
  type VerificationVerdict,
  assertNotInsideSddDir,
  evaluateDesignMetrics,
  evidencePaths,
  extractLevel2SectionRaw,
  extractLevel2SectionVisible,
  isGitTrackedFile,
  isPlaceholder,
  isSameOrInsideDir,
  parseDesignMetricsObject,
  redactVerificationSecrets,
  resolveGitHeadSha,
  resolveGitHeadShaOrNull,
  safeComponent,
  stripHtmlComments,
  withManifestLock,
  writeFileAtomic,
} from "./verification-shared.js";

export {
  BASE_STATUSES,
  DESIGN_METRICS_FILENAME,
  DESIGN_METRICS_TOLERANCE_PX,
  MEMO_DISPOSITIONS,
  VERIFICATION_CADENCES,
  VERIFICATION_ERROR_CODES,
  VERIFICATION_VERDICTS,
  VerificationError,
  evaluateDesignMetrics,
  redactVerificationSecrets,
  type BaseStatus,
  type DesignMetricCategory,
  type DesignMetricDiffRow,
  type DesignMetricDiffStatus,
  type DesignMetricsEvaluation,
  type DesignMetricsSnapshot,
  type MemoDisposition,
  type VerificationAsyncConfig,
  type VerificationCadence,
  type VerificationErrorCode,
  type VerificationVerdict,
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
  goal_contract_revision?: string;
  prototype_revision?: string;
  scorecard?: VerificationScorecard;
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
  goal_contract_revision?: string | null;
  prototype_revision?: string | null;
  created_at: string;
  resolved_at: string | null;
};

export type VerificationManifest = {
  version: 1;
  run_id: string;
  plan_id: string;
  plan_path: string;
  verification_surface: string;
  verification_cadence: VerificationCadence;
  goal_contract_revision: string;
  prototype_revision: string;
  prototype_file: string | null;
  fixture_file: string | null;
  visual_compare: string | null;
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
  runId: string;
  planId?: string;
  planFilePath?: string;
  goal?: string;
  goalFile?: string;
  prototypeRevision?: string;
  prototypeFile?: string;
  surface?: VerificationSurface;
  fixtureFile?: string;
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
  runId: string;
  planId?: string;
  cp: string;
  observationPath?: string;
  observationText?: string;
  baseObservationPath?: string;
  cpObservationPath?: string;
  inSliceClaims?: string;
  deferredExclusions?: string;
  liveFeatureInvariants?: string;
  attemptId?: string;
  goal?: string;
  goalFile?: string;
  prototypeRevision?: string;
  prototypeFile?: string;
  surface?: VerificationSurface;
  fixtureFile?: string;
  ownerWaiverReceipt?: string;
  ownerDecisionFile?: string;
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
  run_id: string;
  plan_id: string;
  goal_contract_revision: string;
  prototype_revision: string;
  prototype_file: string | null;
  verification_surface: string;
  fixture_file: string | null;
  warnings: string[];
};

export type RecordVerificationInput = {
  harnessRoot: string;
  runId: string;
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
  viaJourney?: boolean;
  goal?: string;
  goalFile?: string;
  prototypeRevision?: string;
  prototypeFile?: string;
  fixtureFile?: string;
  baseStatus?: BaseStatus;
  baseReason?: string;
  scorecardFile?: string;
  minConfidence?: number | null;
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
  runId: string;
  planId?: string;
  memoId: string;
  disposition: MemoDisposition;
  recoveryAttemptId?: string;
  reason?: string;
  ownerWaiverReceipt?: string;
  ownerDecisionFile?: string;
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
  runId: string;
  planId?: string;
  planFilePath?: string;
};

export type VerificationStatusScorecard = {
  attempt_id: string;
  cp: string;
  cp_sha: string;
  score_version: string;
  calibration_status: VerificationScorecard["calibration_status"];
  health_pct: number;
  limiting_dimension: VerificationScorecard["limiting_dimension"];
  dimensions: VerificationScorecard["dimensions"];
  confidence: { pct: number; tier: VerificationScorecard["confidence"]["tier"] };
  caps: string[];
  coverage: VerificationScorecard["coverage"];
  delta: { health_delta: number; confidence_delta: number } | null;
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
  scorecard: VerificationStatusScorecard | null;
  warnings: string[];
  next: string[][];
};

export type EvaluateVerificationGateInput = {
  harnessRoot: string;
  runId: string;
  planId: string;
  planFilePath?: string;
};

const ASYNC_FIELDS = ["base_sha", "bootstrap", "probe", "scenarios", "redaction"] as const;
export const VERIFICATION_SURFACES = ["visual", "behavioral", "none"] as const;
export type VerificationSurface = (typeof VERIFICATION_SURFACES)[number];
const CAPTURE_IMAGE_RE = /\.(?:png|jpe?g|webp)$/i;
const PROTOTYPE_WAIVER_PATTERNS: ReadonlyArray<{ label: string; pattern: RegExp }> = [
  { label: "waive prototype", pattern: /\b(?:waive[ds]?|waiver|exempt(?:ed|ion)?)\b[^.;\n]{0,60}\bprototype\b/i },
  { label: "prototype waiver", pattern: /\bprototype\b[^.;\n]{0,60}\b(?:waive[ds]?|waiver|exempt(?:ed|ion)?)\b/i },
  { label: "override prototype", pattern: /\boverride\s+(?:the\s+)?prototype\b/i },
  { label: "skip prototype", pattern: /\bskip\s+(?:the\s+)?prototype\b/i },
  { label: "deviate from prototype", pattern: /\bdeviate\s+from\s+(?:the\s+)?prototype\b/i },
  { label: "keep old skeleton", pattern: /\bkeep\s+(?:the\s+)?old\s+skeleton\b/i },
  { label: "\u539F\u578B\u8C41\u514D", pattern: /\u539F\u578B[^\u3002\uff1b\n]{0,20}\u8C41\u514D|\u8C41\u514D[^\u3002\uff1b\n]{0,20}\u539F\u578B/ },
  { label: "\u8DF3\u8FC7\u539F\u578B", pattern: /\u8DF3\u8FC7\u539F\u578B/ },
  { label: "\u4FDD\u7559\u65E7\u9AA8\u67B6", pattern: /\u4FDD\u7559\u65E7\u9AA8\u67B6/ },
];
const PROTOTYPE_WAIVER_NEGATION = /\b(?:no|without|not|never)\s+$/i;
const WAIVER_ACTIONS: Record<string, true> = {
  "owner-waive": true,
  "owner-waiver": true,
  "owner-waived": true,
  waive: true,
  waiver: true,
};
const FIXTURE_UNTRACKED_WARNING =
  "verify.fixture-untracked: visual verification has no tracked --fixture-file; mstar-design-system Rule 1/2 unverified.";
const TRACKED_FIXTURE_MISSING_LINE = "- tracked_fixture: missing (mstar-design-system Rule 1/2 unverified)";
const SOURCE_EXT_RE = /\.(?:ts|tsx|js|jsx|mjs|cjs|py|go|rs|java|kt|swift|c|cpp|h|cs|rb|php|sh|css|scss|vue|svelte|sql|html)$/i;
const HARD_CONTAMINATED_BASENAME_PATTERNS: readonly RegExp[] = [
  /\.diff$/i,
  /\.patch$/i,
  /^task-.+-report\.md$/i,
  /^task-.+-review\.md$/i,
  /^qc-.*\.md$/i,
  /^pm-acceptance\.md$/i,
  /^code-review\.md$/i,
  /^scorecard\.json$/i,
];
const SOFT_CONTAMINATED_TEXT_MARKERS: ReadonlyArray<{ label: string; test: (text: string) => boolean }> = [
  { label: "## Findings", test: (text) => /(?:^|\r?\n)## Findings\b/.test(text) },
  { label: "mstar-feedback", test: (text) => text.includes("mstar-feedback") },
  { label: "PM Acceptance Report", test: (text) => text.includes("PM Acceptance Report") },
];
const HARD_PRIOR_VERDICT_TEXT_MARKERS: ReadonlyArray<{ label: string; pattern: RegExp }> = [
  { label: "prior verdict", pattern: /\bprior\s+verdict\b/i },
  { label: "Verification Verdict", pattern: /\bverification\s+verdict\b/i },
  { label: "QC Verdict:", pattern: /^\s*(?:#{1,6}\s*|[-*+]\s+)?(?:\*\*|__|\*|_)?\s*qc\s+verdict\s*(?:\*\*|__|\*|_)?\s*:\s*(?:\*\*|__|\*|_)?/im },
  {
    label: "Verdict: <verdict>",
    pattern: /^\s*(?:#{1,6}\s*|[-*+]\s+)?(?:\*\*|__|\*|_)?\s*(?:[A-Za-z][A-Za-z-]*\s+)?verdict\s*(?:\*\*|__|\*|_)?\s*:\s*(?:\*\*|__|\*|_)?\s*\S+/im,
  },
  {
    label: "score: <n>/<n>",
    pattern: /^\s*(?:[-*]\s*)?(?:[A-Za-z][A-Za-z-]*\s+)?score\s*:\s*\d+(?:\.\d+)?\s*\/\s*\d+/im,
  },
  {
    label: "N/N score/verdict line",
    pattern: /^\s*(?:[-*+]\s+)?\d+(?:\.\d+)?\s*\/\s*\d+\s+(?:score|verdict|rating|on-track|impl-drift|prototype-drift|goal-or-assumption-break|evidence-missing)\s*$/im,
  },
  { label: "verify-scorecard-v<n>", pattern: /verify-scorecard-v\d/i },
  { label: "health_pct/healthPct", pattern: /health[_-]?pct/i },
  {
    label: "Health: <n>/100",
    pattern: /^\s*(?:#{1,6}\s*|[-*+]\s+)?(?:\*\*|__|\*|_)?health(?:\*\*|__|\*|_)?\s*:\s*\d+\s*\/\s*100\b/im,
  },
];
const TEST_OUTPUT_EVIDENCE_PATTERNS: readonly RegExp[] = [
  /\b(?:bun|npm|pnpm|yarn|npx)\s+(?:run\s+)?(?:test|check|spec)\b/i,
  /\b(?:pytest|vitest|jest|mocha)\b/i,
  /\b(?:go|cargo|deno)\s+test\b/i,
  /\bnode\s+--test\b/i,
  /\bmake\s+test\b/i,
  /\b\d+\s+(?:tests?\s+)?(?:passed|failed|pass|fail|passing|failing|skipped|todo)\b/i,
  /\b(?:passed|failed|passing|failing|pass|fail)\s*(?:[:=]\s*|\s+)\d+\b/i,
  /\b\d+\s*\/\s*\d+\s+(?:tests?\s+)?(?:passed|passing|ok)\b/i,
];
const MISSING_TEST_OUTPUT_WARNING =
  "Observation contains no test output (command, exit code, or pass/fail counts); confirm this checkpoint is non-executable or add the test run.";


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
  runId: string,
  planId: string | undefined,
  baseSha: string | null | undefined,
): string {
  const resolvedHarness = resolve(harnessRoot);
  const wf = runId.trim() || "<run-id>";
  const trimmedPlan = planId?.trim() ?? "";
  const planFlag = trimmedPlan !== "" && trimmedPlan !== wf ? ` --plan ${trimmedPlan}` : "";
  const evidenceScope = trimmedPlan !== "" && trimmedPlan !== wf ? `${wf}/${trimmedPlan}` : wf;
  const shaLabel = baseSha !== null && baseSha !== undefined && baseSha.trim() !== "" ? baseSha.trim() : "<base_sha>";
  return (
    `Capture Base at ${shaLabel} into ${join(resolvedHarness, "evidence", evidenceScope, "base", "<attempt>")}/ ` +
    `and pass \`mstar verify packet --run ${wf}${planFlag} --cp <CPk> --base-observation <abs-path> --cp-observation <abs-path>\`; ` +
    `OR pass \`mstar verify packet --run ${wf}${planFlag} --cp <CPk> --observation <abs-path> --base-status feature-absent --base-reason "<proof>"\`.`
  );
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

function validateSurface(value: string | undefined): VerificationSurface | undefined {
  if (value === undefined) return undefined;
  const trimmed = typeof value === "string" ? value.trim() : "";
  if (trimmed === "" || !(VERIFICATION_SURFACES as readonly string[]).includes(trimmed)) {
    throw new VerificationError("verify.invalid-input", `surface must be one of: ${VERIFICATION_SURFACES.join(", ")}.`, {
      field: "surface",
      value: trimmed,
    });
  }
  return trimmed as VerificationSurface;
}

function resolveSurfaceUpdate(args: {
  existing: string | null;
  planSurface: string | null;
  requested: VerificationSurface | undefined;
}): string {
  const concrete = (value: string | null): string | null =>
    value !== null && value.trim() !== "" && value !== "unspecified" && value !== "N/A" ? value.trim() : null;
  const existingConcrete = concrete(args.existing);
  const planConcrete = concrete(args.planSurface);
  if (args.requested !== undefined) {
    const conflict =
      planConcrete !== null && planConcrete !== args.requested
        ? { source: "plan verification_surface", recorded: planConcrete }
        : existingConcrete !== null && existingConcrete !== args.requested
          ? { source: "manifest verification_surface", recorded: existingConcrete }
          : null;
    if (conflict !== null) {
      throw new VerificationError(
        "verify.invalid-input",
        `Requested --surface ${args.requested} conflicts with ${conflict.source}: ${conflict.recorded}.`,
        { field: "surface", requested: args.requested, recorded: conflict.recorded },
      );
    }
    return args.requested;
  }
  if (planConcrete !== null && existingConcrete !== null && planConcrete !== existingConcrete) {
    throw new VerificationError(
      "verify.invalid-input",
      `Plan verification_surface ${planConcrete} conflicts with manifest verification_surface ${existingConcrete}.`,
      { field: "surface", plan_surface: planConcrete, manifest_surface: existingConcrete },
    );
  }
  return planConcrete ?? existingConcrete ?? "unspecified";
}

function validateFixtureFile(value: string | undefined, harnessRoot: string): string | undefined {
  if (value === undefined) return undefined;
  const recovery =
    "Store the derived fixture as a tracked repository file (for example under src/design-system/ or test/fixtures/) and pass --fixture-file <tracked-path>.";
  const trimmed = typeof value === "string" ? value.trim() : "";
  if (trimmed === "") {
    throw new VerificationError("verify.fixture-not-tracked", `fixtureFile must be a non-empty absolute path. ${recovery}`, {
      field: "fixtureFile",
    });
  }
  if (!isAbsolute(trimmed)) {
    throw new VerificationError("verify.fixture-not-tracked", `fixtureFile must be an absolute path: ${trimmed}. ${recovery}`, {
      field: "fixtureFile",
      path: trimmed,
    });
  }
  const resolved = resolve(trimmed);
  const harnessResolved = resolve(harnessRoot);
  const realHarness = existsSync(harnessResolved) ? realpathSync(harnessResolved) : harnessResolved;
  const realTarget = existsSync(resolved) ? realpathSync(resolved) : resolved;
  if (
    isSameOrInsideDir(resolved, harnessResolved) ||
    isSameOrInsideDir(realTarget, realHarness) ||
    resolved.split(/[\\/]/).includes(".mstar")
  ) {
    throw new VerificationError(
      "verify.fixture-not-tracked",
      `fixtureFile must be a tracked repository file, not under {HARNESS_DIR} or .mstar/: ${resolved}. ${recovery}`,
      { field: "fixtureFile", path: resolved, harness_root: harnessResolved },
    );
  }
  if (!existsSync(resolved)) {
    throw new VerificationError("verify.fixture-not-tracked", `fixtureFile does not exist: ${resolved}. ${recovery}`, {
      field: "fixtureFile",
      path: resolved,
    });
  }
  let stats;
  try {
    stats = statSync(resolved);
  } catch (error) {
    throw new VerificationError(
      "verify.fixture-not-tracked",
      `fixtureFile is not readable: ${(error as Error).message}. ${recovery}`,
      { field: "fixtureFile", path: resolved },
    );
  }
  if (!stats.isFile()) {
    throw new VerificationError("verify.fixture-not-tracked", `fixtureFile must be a regular file: ${resolved}. ${recovery}`, {
      field: "fixtureFile",
      path: resolved,
    });
  }
  let fd: number | null = null;
  try {
    fd = openSync(resolved, "r");
  } catch (error) {
    throw new VerificationError(
      "verify.fixture-not-tracked",
      `fixtureFile could not be opened for reading: ${(error as Error).message}. ${recovery}`,
      { field: "fixtureFile", path: resolved },
    );
  } finally {
    if (fd !== null) {
      try {
        closeSync(fd);
      } catch {
      }
    }
  }
  if (!isGitTrackedFile(resolved)) {
    throw new VerificationError(
      "verify.fixture-not-tracked",
      `fixtureFile is not tracked by Git: ${resolved}. ${recovery}`,
      { field: "fixtureFile", path: resolved },
    );
  }
  return resolved;
}

function fixtureFileIsUsable(filePath: string | null): boolean {
  if (filePath === null) return false;
  let fd: number | null = null;
  try {
    if (!existsSync(filePath) || !statSync(filePath).isFile()) return false;
    fd = openSync(filePath, "r");
  } catch {
    return false;
  } finally {
    if (fd !== null) {
      try {
        closeSync(fd);
      } catch {
      }
    }
  }
  return isGitTrackedFile(filePath);
}

function isReadableImageFile(filePath: string): boolean {
  let fd: number | null = null;
  try {
    const stats = statSync(filePath);
    if (!stats.isFile() || stats.size < 4) return false;
    fd = openSync(filePath, "r");
    const buf = Buffer.alloc(12);
    const read = readSync(fd, buf, 0, 12, 0);
    if (read < 4) return false;
    const png =
      read >= 8 &&
      buf[0] === 0x89 &&
      buf[1] === 0x50 &&
      buf[2] === 0x4e &&
      buf[3] === 0x47 &&
      buf[4] === 0x0d &&
      buf[5] === 0x0a &&
      buf[6] === 0x1a &&
      buf[7] === 0x0a;
    const jpeg = buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff;
    const webp =
      read >= 12 &&
      buf.subarray(0, 4).toString("ascii") === "RIFF" &&
      buf.subarray(8, 12).toString("ascii") === "WEBP";
    return png || jpeg || webp;
  } catch {
    return false;
  } finally {
    if (fd !== null) {
      try {
        closeSync(fd);
      } catch {
      }
    }
  }
}

function captureImagesIn(dir: string): string[] {
  const found: string[] = [];
  const walk = (current: string): void => {
    if (!existsSync(current)) return;
    let entries;
    try {
      entries = readdirSync(current, { withFileTypes: true });
    } catch {
      return;
    }
    for (const entry of entries) {
      const full = join(current, entry.name);
      if (entry.isDirectory()) {
        walk(full);
        continue;
      }
      if (entry.isFile() && CAPTURE_IMAGE_RE.test(entry.name) && isReadableImageFile(full)) found.push(full);
    }
  };
  walk(dir);
  return found.sort();
}

function collectCaptureImages(dirs: readonly string[]): string[] {
  const found = new Set<string>();
  for (const dir of dirs) {
    for (const file of captureImagesIn(dir)) found.add(file);
  }
  return [...found].sort();
}

function cpCaptureDirs(evidenceRoot: string, safeCp: string, attemptId: string, cpObservationPath: string | undefined): string[] {
  const num = /^cp[-_]?(\d+)$/i.exec(safeCp)?.[1];
  const dirs = [
    num !== undefined
      ? join(evidenceRoot, `cp-${num}`, attemptId, "captures")
      : join(evidenceRoot, safeCp.toLowerCase(), attemptId, "captures"),
  ];
  if (cpObservationPath !== undefined && cpObservationPath.trim() !== "") {
    dirs.push(join(dirname(resolve(cpObservationPath)), "captures"));
  }
  return [...new Set(dirs)];
}

function detectPrototypeWaiverPhrase(text: string): string | null {
  for (const { label, pattern } of PROTOTYPE_WAIVER_PATTERNS) {
    const match = pattern.exec(text);
    if (match === null) continue;
    const prefix = text.slice(0, match.index);
    if (PROTOTYPE_WAIVER_NEGATION.test(prefix)) continue;
    return label;
  }
  return null;
}

type OwnerDecisionReceipt = {
  decisionId: string;
  receiptId: string;
  supersedes: string | null;
  action: string;
  selectedOption: string | null;
  decisionKey: string;
  targetRevision: string;
  bundleId: string;
  sourceFile: string;
};

function parseOwnerDecisionReceipts(content: string, sourceFile: string): OwnerDecisionReceipt[] {
  const records: OwnerDecisionReceipt[] = [];
  for (const match of content.matchAll(/```yaml\r?\n([\s\S]*?)\r?\n```/g)) {
    const data: Record<string, string> = {};
    for (const line of match[1]!.split(/\r?\n/)) {
      const kv = /^([A-Za-z0-9_]+):\s*(.*)$/.exec(line.trim());
      if (kv === null) continue;
      let value = kv[2]!.trim();
      if (value.startsWith('"') && value.endsWith('"')) {
        try {
          value = JSON.parse(value) as string;
        } catch {
          value = value.slice(1, -1);
        }
      }
      data[kv[1]!] = value;
    }
    if (data.decision_id && data.receipt_id) {
      records.push({
        decisionId: data.decision_id,
        receiptId: data.receipt_id,
        supersedes: data.supersedes ?? null,
        action: data.action ?? "",
        selectedOption: data.selected_option ?? null,
        decisionKey: data.decision_key ?? "",
        targetRevision: data.target_revision ?? "",
        bundleId: data.bundle_id ?? "",
        sourceFile,
      });
    }
  }
  return records;
}

function collectOwnerDecisionFiles(root: string): string[] {
  const found: string[] = [];
  const walk = (dir: string): void => {
    if (!existsSync(dir)) return;
    let entries;
    try {
      entries = readdirSync(dir, { withFileTypes: true });
    } catch {
      return;
    }
    for (const entry of entries) {
      const full = join(dir, entry.name);
      if (entry.isDirectory()) {
        if (entry.name === "node_modules" || entry.name === ".git") continue;
        walk(full);
      } else if (entry.isFile() && entry.name.toLowerCase() === "owner-decisions.md") {
        found.push(full);
      }
    }
  };
  walk(join(root, "notes"));
  walk(join(root, "evidence"));
  return found.sort();
}

function activeOwnerReceiptMatches(
  receiptQuery: string,
  records: readonly OwnerDecisionReceipt[],
  prototypeRevision: string,
  bundleCandidates: ReadonlySet<string>,
): boolean {
  const superseded = new Set(
    records.map((record) => record.supersedes).filter((id): id is string => typeof id === "string" && id !== ""),
  );
  return records.some((record) => {
    if (superseded.has(record.decisionId)) return false;
    if (record.receiptId !== receiptQuery && record.decisionId !== receiptQuery) return false;
    const waiverAction = record.action.trim().toLowerCase();
    const selectedWaiver = (record.selectedOption ?? "").trim().toLowerCase();
    if (WAIVER_ACTIONS[waiverAction === "select" && selectedWaiver !== "" ? selectedWaiver : waiverAction] !== true) return false;
    const target = record.targetRevision.trim();
    if (target !== "" && target !== "N/A") {
      const segments = target.split("+").map((segment) => segment.trim()).filter(Boolean);
      const prototypeSegment = segments.length > 0 ? segments[segments.length - 1] : "";
      if (target !== prototypeRevision && prototypeSegment !== prototypeRevision) return false;
    }
    const bundle = record.bundleId.trim();
    if (bundle === "") return false;
    for (const candidate of bundleCandidates) {
      if (candidate === "" || candidate === "ad-hoc") continue;
      if (bundle === candidate || bundle.endsWith(`:${candidate}`) || bundle.endsWith(`/${candidate}`)) return true;
    }
    return false;
  });
}

function ownerWaiverBundleMatchesIds(bundleId: string, ids: ReadonlySet<string>): boolean {
  if (ids.has(bundleId)) return true;
  if (bundleId.startsWith("evidence:")) {
    const segments = bundleId.slice("evidence:".length).split("/").filter((segment) => segment !== "");
    return segments.length > 0 && segments.length <= 2 && segments.every((segment) => ids.has(segment));
  }
  const notes = /^notes:\d{4}-\d{2}-\d{2}\/([^/]+)$/.exec(bundleId);
  return notes !== null && ids.has(notes[1]!);
}

function activeOwnerWaiverReceiptForMemo(args: {
  files: readonly string[];
  memoId: string;
  receiptQuery: string | null;
  bundleCandidates: ReadonlySet<string>;
  prototypeRevision: string | null;
  goalContractRevision: string | null;
}): OwnerDecisionReceipt | null {
  const records = args.files.flatMap((file) => {
    try {
      return parseOwnerDecisionReceipts(readFileSync(file, "utf8"), file);
    } catch {
      return [];
    }
  });
  const superseded = new Set(
    records.map((record) => record.supersedes).filter((id): id is string => typeof id === "string" && id !== ""),
  );
  for (const record of records) {
    if (superseded.has(record.decisionId)) continue;
    const waiverAction = record.action.trim().toLowerCase();
    const selectedWaiver = (record.selectedOption ?? "").trim().toLowerCase();
    if (WAIVER_ACTIONS[waiverAction === "select" && selectedWaiver !== "" ? selectedWaiver : waiverAction] !== true) continue;
    if (args.receiptQuery !== null && record.receiptId !== args.receiptQuery && record.decisionId !== args.receiptQuery) continue;
    const key = record.decisionKey.trim();
    if (key !== `steering:${args.memoId}` && key !== args.memoId) continue;
    const target = record.targetRevision.trim();
    if (target !== "" && target !== "N/A") {
      const goalKnown =
        args.goalContractRevision !== null &&
        args.goalContractRevision !== "" &&
        args.goalContractRevision !== "N/A" &&
        args.goalContractRevision !== "ad-hoc";
      const protoKnown = args.prototypeRevision !== null && args.prototypeRevision !== "";
      if (target.includes("+")) {
        if (goalKnown && protoKnown) {
          if (target !== `${args.goalContractRevision}+${args.prototypeRevision}`) continue;
        } else if (goalKnown) {
          if (target !== args.goalContractRevision && target !== `${args.goalContractRevision}+N/A`) continue;
        } else if (protoKnown) {
          if (!target.endsWith(`+${args.prototypeRevision}`)) continue;
        }
      } else if (protoKnown && target !== args.prototypeRevision) {
        if (!(goalKnown && target === args.goalContractRevision)) continue;
      } else if (!protoKnown && goalKnown && target !== args.goalContractRevision) {
        continue;
      }
    }
    const bundle = record.bundleId.trim();
    if (bundle === "") continue;
    if (ownerWaiverBundleMatchesIds(bundle, args.bundleCandidates)) return record;
  }
  return null;
}

function assertOwnerWaivedAttested(args: {
  harnessRoot: string;
  runId: string;
  planId?: string;
  memoId: string;
  reason: string | null;
  ownerWaiverReceipt: string | null;
  ownerDecisionFile: string | null;
  prototypeRevision: string | null;
  goalContractRevision: string | null;
  bundleIds: readonly (string | null | undefined)[];
}): void {
  const ownerRecovery =
    `Record a matching active Owner decision with mstar view decide (owner-decisions.md, decision_key steering:${args.memoId}, action owner-waive) ` +
    `or pass --owner-waiver-receipt <OD-NNN|dec-...> for an existing receipt, then retry mstar verify resolve-memo --run ${args.runId} --memo ${args.memoId} --disposition owner-waived --reason "<why>"`;
  const details: Record<string, unknown> = {
    run_id: args.runId,
    memo_id: args.memoId,
    disposition: "owner-waived",
    ...(args.planId === undefined ? {} : { plan_id: args.planId }),
    recovery: ownerRecovery,
  };
  if (args.reason === null) {
    throw new VerificationError("verify.recovery-invalid", `owner-waived requires a non-empty --reason <text>. ${ownerRecovery}`, details);
  }
  const files = [
    ...new Set([
      ...(args.ownerDecisionFile === null ? [] : [args.ownerDecisionFile]),
      ...collectOwnerDecisionFiles(args.harnessRoot),
    ]),
  ];
  const bundleCandidates = new Set<string>();
  for (const id of [args.runId, args.planId, ...args.bundleIds]) {
    if (typeof id === "string" && id.trim() !== "") bundleCandidates.add(id.trim());
  }
  const receipt = activeOwnerWaiverReceiptForMemo({
    files,
    memoId: args.memoId,
    receiptQuery: args.ownerWaiverReceipt,
    bundleCandidates,
    prototypeRevision: args.prototypeRevision,
    goalContractRevision: args.goalContractRevision,
  });
  if (receipt === null) {
    throw new VerificationError(
      "verify.recovery-invalid",
      `owner-waived requires a matching active Owner decision receipt bound to ${args.memoId}; none found in owner-decisions.md. ${ownerRecovery}`,
      details,
    );
  }
}

function escapeHtml(value: string): string {
  return value
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

function scriptJson(value: string | null): string {
  return JSON.stringify(value).replace(/</g, "\\u003c");
}

function findDesignMetricsFile(captureDirs: readonly string[]): string | null {
  const checked = new Set<string>();
  for (const dir of captureDirs) {
    for (const candidate of [join(dirname(dir), DESIGN_METRICS_FILENAME), join(dir, DESIGN_METRICS_FILENAME)]) {
      if (checked.has(candidate)) continue;
      checked.add(candidate);
      if (existsSync(candidate)) {
        try {
          if (statSync(candidate).isFile()) return candidate;
        } catch {
        }
      }
    }
  }
  return null;
}

function loadDesignMetrics(filePath: string | null): DesignMetricsSnapshot | null {
  if (filePath === null) return null;
  let parsed: unknown;
  try {
    parsed = JSON.parse(readFileSync(filePath, "utf8"));
  } catch (error) {
    throw new VerificationError(
      "verify.invalid-input",
      `Failed to parse ${filePath} as JSON: ${(error as Error).message}. Fix or regenerate ${DESIGN_METRICS_FILENAME} and retry mstar verify packet.`,
      { field: "designMetrics", path: filePath },
    );
  }
  return parseDesignMetricsObject(parsed, filePath);
}

const DEFAULT_LIVE_FEATURE_INVARIANTS = [
  "- `R-STYLE`: style, density, typography, radius, border, and container grammar strictly match the confirmed prototype and design system (zero downgrade without an active Owner waiver receipt).",
  "- `R-FUNC`: existing live production columns, features, fields, and actions MUST NOT be deleted to fit simplified prototype mock data; classify live extras over mock data as preserved invariants, NOT `impl-drift`.",
];

function renderDesignMetricsTable(evaluation: DesignMetricsEvaluation | null): string {
  if (evaluation === null || evaluation.rows.length === 0) return "";
  const body = evaluation.rows
    .map((row) => {
      const cls =
        row.status === "hard-fail"
          ? ' class="metric-hard-fail"'
          : row.status === "advisory"
            ? ' class="metric-advisory"'
            : "";
      const note = row.reason ? `${row.status} (${row.reason})` : row.status;
      return `<tr${cls}><td>${escapeHtml(row.metric)}</td><td>${escapeHtml(row.category)}</td><td>${escapeHtml(row.prototype)}</td><td>${escapeHtml(row.base)}</td><td>${escapeHtml(row.cp)}</td><td>${escapeHtml(row.delta)}</td><td>${escapeHtml(note)}</td></tr>`;
    })
    .join("");
  return `<section id="design-metrics"><h2>Geometry &amp; Token Diff</h2><table><thead><tr><th>Metric</th><th>Category</th><th>Prototype</th><th>Base</th><th>CP</th><th>Delta</th><th>Status</th></tr></thead><tbody>${body}</tbody></table></section>`;
}

function renderVisualCompareHtml(args: {
  evidenceRoot: string;
  prototype: readonly string[];
  base: readonly string[];
  cp: readonly string[];
  fixtureFile: string | null;
  designMetrics?: DesignMetricsEvaluation | null;
}): string {
  const compareDir = join(args.evidenceRoot, "visual-compare");
  const rel = (file: string): string => relative(compareDir, file).split(/[\\/]/).join("/");
  const first = (files: readonly string[]): string | null => (files.length > 0 ? rel(files[0]!) : null);
  const left = first(args.prototype);
  const right = first(args.cp);
  const baseImg = first(args.base);
  const list = (label: string, files: readonly string[]): string =>
    files.length === 0
      ? `<li>${escapeHtml(label)}: missing</li>`
      : files.map((file) => `<li>${escapeHtml(label)}: <a href="${escapeHtml(rel(file))}">${escapeHtml(rel(file))}</a></li>`).join("");
  const baseButton = baseImg === null ? "" : `<button type="button" id="base-toggle">Show Base</button>`;
  const fixtureRow = args.fixtureFile === null ? "missing" : escapeHtml(args.fixtureFile);
  const metricsSection = renderDesignMetricsTable(args.designMetrics ?? null);
  return [
    "<!doctype html>",
    '<html lang="en">',
    "<head>",
    '<meta charset="utf-8">',
    "<title>Visual Compare \u2014 Prototype vs CP</title>",
    "<style>",
    "body{font-family:system-ui,sans-serif;margin:0;padding:16px;background:#fff;color:#111}",
    "header{margin-bottom:12px}.compare{display:grid;grid-template-columns:1fr 1fr;gap:12px}",
    ".compare.curtain{grid-template-columns:1fr}.compare.curtain .pane{grid-area:1/1}.compare.curtain .pane h2{display:none}.compare.curtain #cp-pane{clip-path:inset(0 0 0 50%);z-index:1}",
    ".pane{position:relative;border:1px solid #ccc;overflow:hidden;min-height:240px}",
    ".pane h2{font-size:14px;margin:0;padding:6px 8px;background:#f4f4f4}",
    ".pane img{display:block;width:100%;height:auto}",
    ".controls{display:flex;gap:12px;align-items:center;margin:12px 0}",
    "table{border-collapse:collapse;width:100%}td,th{border:1px solid #ddd;padding:4px 8px;text-align:left;font-size:12px}",
    "#design-metrics{margin:16px 0}#design-metrics h2{font-size:14px;margin:0 0 8px}",
    "tr.metric-hard-fail{background:#fee2e2;color:#991b1b;font-weight:600}",
    "tr.metric-advisory{background:#fef2f2;color:#b91c1c}",
    "</style>",
    "</head>",
    "<body>",
    "<header><h1>Visual Compare</h1><p>Prototype baseline (left) vs CP (right).</p></header>",
    `<section class="compare" id="compare">`,
    `<div class="pane" id="prototype-pane"><h2>Prototype</h2>${left === null ? "<p>missing</p>" : `<img id="left-img" src="${escapeHtml(left)}" alt="prototype">`}</div>`,
    `<div class="pane" id="cp-pane"><h2>CP</h2>${right === null ? "<p>missing</p>" : `<img id="right-img" src="${escapeHtml(right)}" alt="cp">`}</div>`,
    "</section>",
    `<div class="controls">${baseButton}<button type="button" id="mode-toggle">Curtain</button><label>Curtain <input id="curtain" type="range" min="0" max="100" value="50"></label></div>`,
    metricsSection,
    `<ul>${list("prototype", args.prototype)}${list("base", args.base)}${list("cp", args.cp)}</ul>`,
    `<table><thead><tr><th>Fixture</th><th>Value</th></tr></thead><tbody><tr><td>tracked_fixture</td><td>${fixtureRow}</td></tr></tbody></table>`,
    "<script>",
    "(function(){var slider=document.getElementById('curtain');if(!slider)return;var compare=document.getElementById('compare');var pane=document.getElementById('cp-pane');var toggle=document.getElementById('mode-toggle');function sync(){var on=compare&&compare.classList.contains('curtain');if(pane)pane.style.clipPath=on?'inset(0 0 0 '+(100-Number(slider.value))+'%)':'';if(toggle)toggle.textContent=on?'Side-by-side':'Curtain';}slider.addEventListener('input',function(){if(compare)compare.classList.add('curtain');sync();});if(toggle&&compare)toggle.addEventListener('click',function(){compare.classList.toggle('curtain');sync();});var btn=document.getElementById('base-toggle');var base=" + scriptJson(baseImg) + ";if(btn&&base){var showingBase=false;btn.addEventListener('click',function(){var img=document.getElementById('left-img');if(!img)return;showingBase=!showingBase;img.src=showingBase?base:" + scriptJson(left) + ";btn.textContent=showingBase?'Show Prototype':'Show Base';});}})();",
    "</script>",
    "</body>",
    "</html>",
    "",
  ].join("\n");
}

function revisionAdvanceState(previous: string, next: string): "same" | "forward" | "backward" | "unknown" {
  if (previous === next) return "same";
  const ordinal = (value: string): { prefix: string; number: number } | null => {
    const match = /^(.*?)(\d+)$/.exec(value.trim());
    return match === null ? null : { prefix: match[1]!, number: Number(match[2]!) };
  };
  const from = ordinal(previous);
  const to = ordinal(next);
  if (from === null || to === null || from.prefix !== to.prefix) return "unknown";
  return to.number > from.number ? "forward" : "backward";
}

function assertGoalContractRevisionAdvance(
  runId: string,
  manifestPath: string,
  planId: string,
  existingRevision: string,
  requestedRevision: string,
): void {
  if (existingRevision === "ad-hoc" || existingRevision === "N/A" || existingRevision.trim() === "") return;
  if (requestedRevision === existingRevision) return;
  if (revisionAdvanceState(existingRevision, requestedRevision) !== "backward") return;
  const recovery = `mstar verify init --run ${runId} --plan ${planId}`;
  throw new VerificationError(
    "verify.manifest-conflict",
    `Goal Contract revision regression refused: manifest records ${existingRevision} but the plan declares ${requestedRevision}. Restore goal_contract_revision: ${existingRevision} (or advance it to a newer revision) in the plan, then rerun ${recovery}.`,
    {
      manifest_path: manifestPath,
      existing_goal_contract_revision: existingRevision,
      requested_goal_contract_revision: requestedRevision,
      recovery,
    },
  );
}

function assertPrototypeRevisionMatches(
  runId: string,
  manifestPath: string,
  sourceKey: "existing_prototype_revision" | "plan_prototype_revision",
  recordedRevision: string,
  requestedRevision: string | undefined,
  options: { allowExistingUpdate?: boolean; allowForwardUpdate?: boolean } = {},
): void {
  if (requestedRevision === undefined) return;
  if (sourceKey === "existing_prototype_revision" && options.allowExistingUpdate === true) return;
  if (sourceKey === "plan_prototype_revision" && options.allowForwardUpdate === true) return;
  const conflicts =
    sourceKey === "existing_prototype_revision"
      ? isPinnedPrototypeRevision(recordedRevision)
      : recordedRevision !== "N/A";
  if (conflicts && requestedRevision !== recordedRevision) {
    throw new VerificationError(
      "verify.manifest-conflict",
      `Requested prototypeRevision conflicts with recorded baseline (${sourceKey}=${recordedRevision}, requested_prototype_revision=${requestedRevision}). Inspect with mstar verify status --run ${runId} and rerun with matching flags.`,
      {
        manifest_path: manifestPath,
        [sourceKey]: recordedRevision,
        requested_prototype_revision: requestedRevision,
      },
    );
  }
}


function parseDeclaredCheckpoints(body: string, warnings?: string[]): string[] {
  const section = extractLevel2SectionVisible(body, "Verification Checkpoints");
  if (section === null) return [];
  const declarations = parseCheckpointSection(section);
  const goalSection = extractLevel2SectionVisible(body, "Goal Contract");
  const declaredGoals = goalSection === null ? null : new Set(declaredGoalIdsFromLines(goalSection));
  const seen = new Set<string>();
  const checkpoints: string[] = [];
  for (const decl of declarations) {
    const id = decl.id.toUpperCase();
    if (!seen.has(id)) {
      seen.add(id);
      checkpoints.push(id);
    }
    if (decl.probe !== null && isPlaceholder(decl.probe)) {
      warnings?.push(`Checkpoint ${id} has an empty or placeholder probe= value under ## Verification Checkpoints.`);
    }
    if (declaredGoals === null) continue;
    for (const goal of decl.goals) {
      if (declaredGoals.has(goal)) continue;
      warnings?.push(
        `Checkpoint ${id} references goal ${goal} that is not declared under ## Goal Contract; declare "- ${goal}: <outcome>" under ### Expected behavior change or ### Success signals, or correct the ${id} goal reference.`,
      );
    }
  }
  return checkpoints;
}

function extractCheckpointScope(body: string, cp: string): { inSlice: string | null; deferred: string | null } {
  const section = extractLevel2SectionVisible(body, "Verification Checkpoints");
  if (section === null) return { inSlice: null, deferred: null };
  const target = normalizeCp(cp);
  const declaration = parseCheckpointSection(section).find((entry) => normalizeCp(entry.id) === target);
  if (declaration === undefined) return { inSlice: null, deferred: null };
  return { inSlice: declaration.inSlice, deferred: declaration.deferred };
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
    typeof obj.run_id === "string" &&
    obj.run_id.trim() !== "" &&
    typeof obj.plan_id === "string" &&
    obj.plan_id.trim() !== "" &&
    typeof obj.plan_path === "string" &&
    (obj.prototype_file === undefined || obj.prototype_file === null || typeof obj.prototype_file === "string") &&
    (obj.fixture_file === undefined || obj.fixture_file === null || typeof obj.fixture_file === "string") &&
    (obj.visual_compare === undefined || obj.visual_compare === null || typeof obj.visual_compare === "string") &&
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
      "Verification manifest does not exist. Initialize verification with mstar verify init --run <run-id> --plan <plan-id> before proceeding.",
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
  if (typeof parsed.fixture_file !== "string") parsed.fixture_file = null;
  if (typeof parsed.visual_compare !== "string") parsed.visual_compare = null;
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

const DIGEST_GOAL_CONTRACT_MAX_CHARS = 160;

function summarizeGoalContractForDigest(manifest: VerificationManifest): string {
  if (manifest.goal_contract === null || manifest.goal_contract.trim() === "") return "N/A";
  const flattened = manifest.goal_contract.replace(/\s+/g, " ").trim();
  if (flattened.length <= DIGEST_GOAL_CONTRACT_MAX_CHARS) return flattened;
  const summary = `${flattened.slice(0, DIGEST_GOAL_CONTRACT_MAX_CHARS - 3).trimEnd()}...`;
  const pointer = manifest.plan_path.trim() !== "" ? manifest.plan_path : "manifest.json goal_contract";
  return `${summary} (full: ${pointer})`;
}

function renderDigest(manifest: VerificationManifest, lang: ProcessLanguage = "en"): string {
  const isZh = lang === "zh";
  const openCount = manifest.memos.filter((m) => m.status === "open").length;
  const pairedCount = countPairedAttempts(manifest);
  const goalContractSummary = summarizeGoalContractForDigest(manifest);
  const lines: string[] = [
    isZh
      ? `# \u9A8C\u8BC1\u6458\u8981\uFF1A${manifest.run_id}`
      : `# Verification Digest: ${manifest.run_id}`,
    "",
    `- plan_id: ${manifest.plan_id}`,
    `- verification_cadence: ${manifest.verification_cadence}`,
    `- verification_surface: ${manifest.verification_surface}`,
    `- goal_contract_revision: ${manifest.goal_contract_revision}`,
    `- prototype_revision: ${manifest.prototype_revision}`,
    `- prototype_file: ${manifest.prototype_file ?? "N/A"}`,
    `- fixture_file: ${manifest.fixture_file ?? "N/A"}`,
    ...(manifest.visual_compare !== null ? [`- visual_compare: ${manifest.visual_compare}`] : []),
    ...(manifest.verification_surface === "visual" &&
    manifest.prototype_file !== null &&
    !fixtureFileIsUsable(manifest.fixture_file)
      ? [`- warning: ${FIXTURE_UNTRACKED_WARNING}`]
      : []),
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
      ? `# \u9A8C\u8BC1\u5DEE\u5F02\u7D22\u5F15\uFF1A${manifest.run_id}`
      : `# Verification Diff Index: ${manifest.run_id}`,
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

function observationRecoveryHint(field: string, packetGuards: boolean): string {
  const paired = field === "baseObservationPath" || field === "cpObservationPath";
  if (!packetGuards) {
    return paired
      ? "Capture clean observation files without source files, diff headers, or review reports, and retry mstar verify packet --run <run-id> --cp <CPk> --base-observation <abs-path> --cp-observation <abs-path>."
      : "Capture a clean observation file or inline text without source files, diff headers, or review reports, and retry mstar verify packet --run <run-id> --cp <CPk> --observation <abs-path> (or --observation-text <text>, or --base-observation <abs-path> --cp-observation <abs-path>).";
  }
  return paired
    ? "Remove the prior verdict/score lines and capture clean observation files without source files, diff headers, or review reports, then retry mstar verify packet --run <run-id> --cp <CPk> --base-observation <abs-path> --cp-observation <abs-path>."
    : "Remove the prior verdict/score lines and capture a clean observation file or inline text without source files, diff headers, or review reports, then retry mstar verify packet --run <run-id> --cp <CPk> --observation <abs-path> (or --observation-text <text>, or --base-observation <abs-path> --cp-observation <abs-path>).";
}

function checkObservationPathRules(
  candidatePath: string,
  field: string,
  resolvedPath: string,
  realPath: string,
  warnings: string[],
  packetGuards: boolean,
): void {
  const normalized = candidatePath.replace(/\\/g, "/");
  const name = basename(normalized);
  const recovery = observationRecoveryHint(field, packetGuards);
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
  packetGuards: boolean,
): void {
  const recovery = observationRecoveryHint(field, packetGuards);
  if (content.includes("diff --git ")) {
    throw new VerificationError(
      "verify.packet-contaminated",
      `Observation content is contaminated with a raw git diff header ("diff --git "). ${recovery}`,
      { field, ...(resolvedPath === null ? {} : { path: resolvedPath, real_path: realPath }), matched_marker: "diff --git " },
    );
  }
  if (content.includes("@@ -")) {
    throw new VerificationError(
      "verify.packet-contaminated",
      `Observation content is contaminated with a diff hunk marker ("@@ -"). ${recovery}`,
      { field, ...(resolvedPath === null ? {} : { path: resolvedPath, real_path: realPath }), matched_marker: "@@ -", recovery_authoritative: true },
    );
  }
  for (const marker of HARD_PRIOR_VERDICT_TEXT_MARKERS) {
    if (marker.pattern.test(content)) {
      throw new VerificationError(
        "verify.packet-contaminated",
        `Observation content is contaminated with a prior verdict/score marker ("${marker.label}"). ${recovery}`,
        { field, ...(resolvedPath === null ? {} : { path: resolvedPath, real_path: realPath }), matched_marker: marker.label, recovery_authoritative: true },
      );
    }
  }
  for (const marker of SOFT_CONTAMINATED_TEXT_MARKERS) {
    if (marker.test(content)) {
      warnings.push(`Observation content contains borderline marker "${marker.label}"; double-check blind-packet cleanliness.`);
    }
  }
  if (packetGuards && !TEST_OUTPUT_EVIDENCE_PATTERNS.some((pattern) => pattern.test(content))) {
    warnings.push(MISSING_TEST_OUTPUT_WARNING);
  }
}

const CANONICAL_PACKET_METADATA_MARKERS = [
  "\n- run_id: ",
  "\n- plan_id: ",
  "\n- cp: ",
  "\n- attempt_id: ",
  "\n- verification_cadence: ",
  "\n## Goal Contract",
  "\n## Live Feature Invariants (Preserve Over Mock Data)",
  "\n## Observations",
] as const;

function hasCanonicalPacketProvenance(content: string): boolean {
  const firstLine = content.split(/\r?\n/, 1)[0] ?? "";
  if (!/^# Verification Packet: .+ \([^)]+\)$/.test(firstLine)) return false;
  return CANONICAL_PACKET_METADATA_MARKERS.every((marker) => content.includes(marker));
}

function extractCanonicalObservationsSlice(content: string): string | null {
  const lines = content.split(/\r?\n/);
  let invariantsLine = -1;
  for (let index = 0; index < lines.length; index += 1) {
    const match = /^ {0,3}##\s+(.*?)\s*#*\s*$/.exec(lines[index]!);
    if (match !== null && match[1]!.trim() === "Live Feature Invariants (Preserve Over Mock Data)") {
      invariantsLine = index;
      break;
    }
  }
  if (invariantsLine === -1) return null;
  const headings: Array<{ index: number; title: string; inFence: boolean }> = [];
  const bundleHeadings: Array<{ index: number; inFence: boolean }> = [];
  const inFence = fencedCodeTracker();
  for (let index = invariantsLine + 1; index < lines.length; index += 1) {
    const line = lines[index]!;
    const fenced = inFence(line);
    const match = /^ {0,3}##\s+(.*?)\s*#*\s*$/.exec(line);
    if (match !== null) {
      headings.push({ index, title: match[1]!.trim(), inFence: fenced });
      continue;
    }
    const bundleMatch = /^ {0,3}###\s+(.*?)\s*#*\s*$/.exec(line);
    if (bundleMatch === null) continue;
    const bundleTitle = bundleMatch[1]!.trim();
    if (
      bundleTitle !== "Producer Observation" &&
      bundleTitle !== "Base Observation Bundle" &&
      bundleTitle !== "CP Observation Bundle"
    ) {
      continue;
    }
    bundleHeadings.push({ index, inFence: fenced });
  }
  let prototypeIndex = -1;
  for (let index = 0; index < headings.length; index += 1) {
    if (headings[index]!.title === "Prototype Baseline" && !headings[index]!.inFence) {
      prototypeIndex = index;
      break;
    }
  }
  if (prototypeIndex === -1) return null;
  const prototype = headings[prototypeIndex]!;
  const hasFencedCanonicalHeadingBeforePrototype = headings.some(
    (heading) =>
      heading.inFence &&
      heading.index < prototype.index &&
      (heading.title === "Prototype Baseline" ||
        heading.title === "Observations" ||
        heading.title === "Visual Captures"),
  );
  if (hasFencedCanonicalHeadingBeforePrototype) return null;
  const hasFencedBundleBeforePrototype = bundleHeadings.some(
    (bundle) => bundle.inFence && bundle.index < prototype.index,
  );
  if (hasFencedBundleBeforePrototype) return null;
  const hasUnfencedObservationsBeforePrototype = headings.some(
    (heading) => heading.title === "Observations" && !heading.inFence && heading.index < prototype.index,
  );
  if (hasUnfencedObservationsBeforePrototype) return null;
  const prototypeNext = headings[prototypeIndex + 1] ?? null;
  if (prototypeNext === null || prototypeNext.inFence) return null;
  const isCanonicalBulletBlock = (startLine: number, endLine: number, firstBulletPrefix: string): boolean => {
    let firstContentSeen = false;
    for (let line = startLine; line < endLine; line += 1) {
      const trimmed = lines[line]!.trim();
      if (trimmed === "") continue;
      if (!trimmed.startsWith("- ")) return false;
      if (!firstContentSeen) {
        if (!trimmed.startsWith(firstBulletPrefix)) return false;
        firstContentSeen = true;
      }
    }
    return firstContentSeen;
  };
  if (!isCanonicalBulletBlock(prototype.index + 1, prototypeNext.index, "- prototype_revision:")) return null;
  if (prototypeNext.title === "Observations") {
    return lines.slice(prototypeNext.index + 1).join("\n");
  }
  if (prototypeNext.title !== "Visual Captures") return null;
  const capturesNext = headings[prototypeIndex + 2] ?? null;
  if (capturesNext === null || capturesNext.title !== "Observations" || capturesNext.inFence) return null;
  if (!isCanonicalBulletBlock(prototypeNext.index + 1, capturesNext.index, "- prototype:")) return null;
  return lines.slice(capturesNext.index + 1).join("\n");
}

type PacketHeaderMetadata = {
  runId: string | null;
  planId: string | null;
  cp: string | null;
  attemptId: string | null;
  goalContractRevision: string | null;
  prototypeRevision: string | null;
};

function parsePacketHeaderMetadata(content: string): PacketHeaderMetadata {
  const header = content.split(/\r?\n##\s+/, 1)[0] ?? "";
  return {
    runId: parseHeaderField(header, "run_id"),
    planId: parseHeaderField(header, "plan_id"),
    cp: parseHeaderField(header, "cp"),
    attemptId: parseHeaderField(header, "attempt_id"),
    goalContractRevision: parseHeaderField(header, "goal_contract_revision"),
    prototypeRevision: parseHeaderField(header, "prototype_revision"),
  };
}

function readObservationFile(
  filePath: string,
  field: string,
  sddCtx: SddBoundaryContext,
  packetGuards: boolean,
): { resolvedPath: string; realPath: string; content: string; warnings: string[] } {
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

  checkObservationPathRules(resolvedPath, field, resolvedPath, realPath, warnings, packetGuards);
  if (lstat.isSymbolicLink() || realPath !== resolvedPath) {
    checkObservationPathRules(realPath, field, resolvedPath, realPath, warnings, packetGuards);
  }
  const content = ensureReadableFile(resolvedPath, field);
  return { resolvedPath, realPath, content, warnings };
}

function inspectObservationFile(
  filePath: string,
  field: string,
  sddCtx: SddBoundaryContext,
  packetGuards: boolean,
): { resolvedPath: string; content: string; warnings: string[] } {
  const inspected = readObservationFile(filePath, field, sddCtx, packetGuards);
  checkObservationTextRules(inspected.content, field, inspected.resolvedPath, inspected.realPath, inspected.warnings, packetGuards);
  return { resolvedPath: inspected.resolvedPath, content: inspected.content, warnings: inspected.warnings };
}

function nestedEvidencePlanId(harnessRoot: string, runId: string, evidenceRoot: string): string | null {
  const topLevelEvidenceRoot = join(resolve(harnessRoot), "evidence", safeComponent(runId, "runId"));
  return evidenceRoot === topLevelEvidenceRoot ? null : basename(evidenceRoot);
}

function formatMemoFile(
  manifest: VerificationManifest,
  memo: VerificationMemo,
  attempt: VerificationAttempt,
  lang: ProcessLanguage = "en",
  nestedPlanId: string | null = null,
): string {
  const isZh = lang === "zh";
  const title = isZh
    ? memo.verdict === "goal-or-assumption-break"
      ? `\u5347\u7EA7\u5361\u7247 ${memo.memo_id}`
      : `\u7EA0\u504F\u5907\u5FD8\u5F55 ${memo.memo_id}`
    : memo.verdict === "goal-or-assumption-break"
      ? `Owner Escalation Card ${memo.memo_id}`
      : `Steering Memo ${memo.memo_id}`;
  const planHint = nestedPlanId !== null ? ` --plan ${nestedPlanId}` : "";
  const lines = [
    "---",
    `memo_id: ${memo.memo_id}`,
    `status: ${memo.status}`,
    `cp: ${memo.cp}`,
    `cp_sha: ${memo.cp_sha}`,
    `attempt_id: ${memo.attempt_id}`,
    `verdict: ${memo.verdict}`,
    `disposition: ${memo.disposition ?? "pending"}`,
    `goal_contract_revision: ${memo.goal_contract_revision ?? manifest.goal_contract_revision}`,
    `prototype_revision: ${memo.prototype_revision ?? manifest.prototype_revision}`,
    "---",
    "",
    `# ${title}`,
    "",
    `- run_id: ${manifest.run_id}`,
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
      ? `- \`mstar verify resolve-memo --run <run-id>${planHint} --memo <memo-id> --disposition fixed-and-reverified\`\uFF08\u81EA\u52A8\u7ED1\u5B9A\u5931\u8D25\u540E\u540C\u4E00\u68C0\u67E5\u70B9\u7684\u6700\u65B0 on-track \u5C1D\u8BD5\uFF0C\u6216\u663E\u5F0F\u4F20\u5165 \`--recovery-attempt <attempt-id>\`\uFF09`
      : `- \`mstar verify resolve-memo --run <run-id>${planHint} --memo <memo-id> --disposition fixed-and-reverified\` (auto-binds latest post-failure on-track attempt, or pass \`--recovery-attempt <attempt-id>\`)`,
    `- \`mstar verify resolve-memo --run <run-id>${planHint} --memo <memo-id> --disposition plan-reopened --reason <reopen-record>\``,
    `- \`mstar verify resolve-memo --run <run-id>${planHint} --memo <memo-id> --disposition owner-waived --reason <owner-rationale>\``,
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
      ? `[\u5347\u7EA7\u5361\u7247] ${memo.memo_id} (${manifest.run_id} / ${manifest.plan_id})`
      : `[\u7EA0\u504F\u5907\u5FD8\u5F55] ${memo.memo_id} (${manifest.run_id} / ${manifest.plan_id})`
    : memo.verdict === "goal-or-assumption-break"
      ? `[Owner Escalation Card] ${memo.memo_id} (${manifest.run_id} / ${manifest.plan_id})`
      : `[Steering Memo] ${memo.memo_id} (${manifest.run_id} / ${manifest.plan_id})`;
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
      goal_contract_revision: parseHeaderField(header, "goal_contract_revision"),
      prototype_revision: parseHeaderField(header, "prototype_revision"),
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

function openMemoIdsFromManifest(manifestPath: string): string[] {
  try {
    const parsed = JSON.parse(readFileSync(manifestPath, "utf8")) as { memos?: unknown };
    if (!Array.isArray(parsed.memos)) return [];
    const ids: string[] = [];
    for (const entry of parsed.memos) {
      if (entry === null || typeof entry !== "object") continue;
      const memo = entry as Record<string, unknown>;
      if (memo.status === "open" && typeof memo.memo_id === "string" && memo.memo_id.trim() !== "") ids.push(memo.memo_id);
    }
    return ids;
  } catch {
    return [];
  }
}

/** Open Steering Memo ids across run-level and plan-level evidence dirs (manifests and steering/*.md). */
export function scanRunOpenSteeringMemos(harnessRoot: string, runId: string): string[] {
  const evidenceRoot = join(resolve(harnessRoot), "evidence", runId);
  const memoDirs = [evidenceRoot];
  try {
    for (const entry of readdirSync(evidenceRoot, { withFileTypes: true })) {
      if (!entry.isDirectory() || entry.name === "steering" || entry.name === "packets") continue;
      memoDirs.push(join(evidenceRoot, entry.name));
    }
  } catch {}
  const openIds = new Set<string>();
  for (const dir of memoDirs) {
    for (const id of openMemoIdsFromManifest(join(dir, "manifest.json"))) openIds.add(id);
    for (const id of scanOpenMemos(join(dir, "steering"), [])) openIds.add(id);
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
  runId: string;
  planId?: string;
  goalContract: string | null;
  prototypeRevision?: string;
  prototypeFile?: string;
  surface?: string;
  fixtureFile?: string;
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
    run_id: args.runId,
    plan_id: args.planId?.trim() || "ad-hoc",
    plan_path: "",
    verification_surface: args.surface ?? "unspecified",
    verification_cadence: "ad-hoc",
    goal_contract_revision: "ad-hoc",
    prototype_revision: prototypeRevision,
    prototype_file: prototypeFile,
    fixture_file: args.fixtureFile ?? null,
    visual_compare: null,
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
  const currentGoalRevision = manifest?.goal_contract_revision;
  const currentPrototypeRevision = manifest?.prototype_revision;
  // see skills/mstar-phase-gates/references/verification.md - missing revision stamps fail closed; historical attempts remain readable in attempts[].
  const attempts = (manifest?.attempts ?? []).filter(
    (attempt) =>
      attempt.goal_contract_revision === currentGoalRevision &&
      attempt.prototype_revision === currentPrototypeRevision,
  );
  const memos = manifest?.memos ?? [];
  const waivedWhole = (cpNormalized: string | null): boolean =>
    memos.some(
      (m) =>
        m.status === "resolved" &&
        m.disposition === "owner-waived" &&
        m.goal_contract_revision === currentGoalRevision &&
        m.prototype_revision === currentPrototypeRevision &&
        (cpNormalized === null || normalizeCp(m.cp) === cpNormalized),
    );

  if (cadence === "async-sidecar") {
    const latest = attempts[attempts.length - 1];
    const hasPairedPass =
      latest !== undefined &&
      latest.verdict === "on-track" &&
      latest.base_observation_path !== null &&
      latest.cp_observation_path !== null;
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
    const cpAttempts = attempts.filter((a) => normalizeCp(a.cp) === target);
    const latest = cpAttempts[cpAttempts.length - 1];
    const hasPass = latest !== undefined && latest.verdict === "on-track";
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
  runId: string;
  manifestPath: string;
  planFilePath: string;
  prototypeRevision?: string;
  existingPrototypeRevision?: string;
  baseShaOverride?: string;
  cwd?: string;
  warnings: string[];
}): PlanManifestState {
  const { frontmatter, body, resolvedPath } = parsePlanDocument(args.planFilePath);
  const { cadence: rawCadence, surface, goalContractRevision, prototypeRevision: planPrototypeRevision } =
    extractCadenceAndSurface(frontmatter);
  const existingAdvance =
    args.existingPrototypeRevision === undefined
      ? "unknown"
      : args.prototypeRevision === args.existingPrototypeRevision
        ? "same"
        : revisionAdvanceState(args.existingPrototypeRevision, args.prototypeRevision ?? "");
  const explicitForwardFromManifest =
    args.prototypeRevision !== undefined &&
    args.existingPrototypeRevision !== undefined &&
    isPinnedPrototypeRevision(planPrototypeRevision) &&
    (existingAdvance === "forward" || existingAdvance === "same") &&
    (revisionAdvanceState(planPrototypeRevision, args.prototypeRevision) === "forward" ||
      planPrototypeRevision === args.prototypeRevision);
  assertPrototypeRevisionMatches(
    args.runId,
    args.manifestPath,
    "plan_prototype_revision",
    planPrototypeRevision,
    args.prototypeRevision,
    { allowForwardUpdate: explicitForwardFromManifest },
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
    warnUnitOnlyBehavioralProbes(body, asyncConfig, cadence, args.runId, args.warnings);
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
  runId: string;
  planId: string;
  state: PlanManifestState;
  prototypeRevision?: string;
  prototypeFile?: string;
  surface?: string;
  fixtureFile?: string;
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
    run_id: args.runId,
    plan_id: args.planId,
    plan_path: args.state.resolvedPath,
    verification_surface: args.surface ?? args.state.surface,
    verification_cadence: args.state.cadence,
    goal_contract_revision: args.state.goalContractRevision,
    prototype_revision: initialPrototypeRevision,
    prototype_file: args.prototypeFile ?? null,
    fixture_file: args.fixtureFile ?? null,
    visual_compare: null,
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
  const requestedSurface = validateSurface(input.surface);
  const fixtureFile = validateFixtureFile(input.fixtureFile, input.harnessRoot);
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
  const paths = evidencePaths(input.harnessRoot, input.runId, pathPlanId);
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
        const adHocForwardAdvance =
          prototypeRevision !== undefined &&
          (!isPinnedPrototypeRevision(existing.prototype_revision) ||
            revisionAdvanceState(existing.prototype_revision, prototypeRevision) === "forward");
        assertPrototypeRevisionMatches(
          input.runId,
          paths.manifestPath,
          "existing_prototype_revision",
          existing.prototype_revision,
          prototypeRevision,
          { allowExistingUpdate: adHocForwardAdvance },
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
          verification_surface: resolveSurfaceUpdate({
            existing: existing.verification_surface,
            planSurface: null,
            requested: requestedSurface,
          }),
          goal_contract_revision: "ad-hoc",
          prototype_revision: nextPrototypeRevision,
          prototype_file: prototypeFile ?? existing.prototype_file,
          fixture_file: fixtureFile ?? existing.fixture_file,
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
          runId: input.runId,
          planId: safePlanId,
          goalContract,
          prototypeRevision,
          prototypeFile,
          surface: resolveSurfaceUpdate({ existing: null, planSurface: null, requested: requestedSurface }),
          fixtureFile,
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
  const existingManifestSnapshot = existsSync(paths.manifestPath) ? readManifest(paths) : null;
  const planState = preparePlanManifestState({
    runId: input.runId,
    manifestPath: paths.manifestPath,
    planFilePath: candidatePlanPath,
    prototypeRevision,
    ...(existingManifestSnapshot === null ? {} : { existingPrototypeRevision: existingManifestSnapshot.prototype_revision }),
    baseShaOverride: input.baseSha,
    cwd: input.cwd,
    warnings,
  });
  const {
    resolvedPath,
    surface: planSurface,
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
      const effectiveSurface = resolveSurfaceUpdate({
        existing: existing.verification_surface,
        planSurface,
        requested: requestedSurface,
      });
      const planDrivenPrototypeAdvance =
        prototypeRevision !== undefined &&
        planPrototypeRevision !== "N/A" &&
        prototypeRevision === planPrototypeRevision &&
        revisionAdvanceState(existing.prototype_revision, prototypeRevision) === "forward";
      const planPinnedExplicitPrototypeAdvance =
        prototypeRevision !== undefined &&
        isPinnedPrototypeRevision(planPrototypeRevision) &&
        revisionAdvanceState(existing.prototype_revision, prototypeRevision) === "forward" &&
        (revisionAdvanceState(planPrototypeRevision, prototypeRevision) === "forward" ||
          planPrototypeRevision === prototypeRevision);
      assertPrototypeRevisionMatches(
        input.runId,
        paths.manifestPath,
        "existing_prototype_revision",
        existing.prototype_revision,
        prototypeRevision,
        { allowExistingUpdate: planDrivenPrototypeAdvance || planPinnedExplicitPrototypeAdvance },
      );
      const requestedGoalRevision = goalContractRevision !== "N/A" ? goalContractRevision : existing.goal_contract_revision;
      assertGoalContractRevisionAdvance(
        input.runId,
        paths.manifestPath,
        safePlanId,
        existing.goal_contract_revision,
        requestedGoalRevision,
      );
      const nextPrototypeRevision =
        prototypeRevision !== undefined
          ? prototypeRevision
          : planPrototypeRevision !== "N/A" &&
              revisionAdvanceState(existing.prototype_revision, planPrototypeRevision) !== "backward"
            ? planPrototypeRevision
            : isPinnedPrototypeRevision(existing.prototype_revision)
              ? existing.prototype_revision
              : (prototypeFile ?? existing.prototype_file) !== null
                ? "ad-hoc"
                : existing.prototype_revision || "N/A";
      const nextBase = resolveBaseState(existing, validatedBase, false);
      manifest = {
        ...existing,
        plan_path: resolvedPath,
        verification_surface: effectiveSurface,
        goal_contract_revision: requestedGoalRevision,
        prototype_revision: nextPrototypeRevision,
        prototype_file: prototypeFile ?? existing.prototype_file,
        fixture_file: fixtureFile ?? existing.fixture_file,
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
        runId: input.runId,
        planId: safePlanId,
        state: planState,
        prototypeRevision,
        prototypeFile,
        surface: resolveSurfaceUpdate({ existing: null, planSurface, requested: requestedSurface }),
        fixtureFile,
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

function escapePacketProseHeadings(text: string): string {
  return text
    .split(/\r?\n/)
    .map((line) => {
      if (/^ {0,3}##\s/.test(line)) return `\\${line}`;
      if (/^ {0,3}###\s+(?:Producer Observation|Base Observation Bundle|CP Observation Bundle)\s*#*\s*$/.test(line)) return `\\${line}`;
      return line;
    })
    .join("\n");
}

/** Build an isolated blind verification packet containing only Goal Contract and observations. */
export function buildVerificationPacket(input: BuildVerificationPacketInput): BuildVerificationPacketResult {
  const lang = resolveVerificationLang(input.harnessRoot, input.lang, input.userHome, input.env);
  const paths = evidencePaths(input.harnessRoot, input.runId, input.planId);
  const cp = input.cp?.trim() ?? "";
  if (cp === "") {
    throw new VerificationError("verify.invalid-input", "cp must be a non-empty checkpoint identifier.", { field: "cp" });
  }
  const safeCp = safeComponent(cp, "cp");
  const prototypeRevision = validatePrototypeRevision(input.prototypeRevision);
  const prototypeFile = validatePrototypeFile(input.prototypeFile);
  const requestedSurface = validateSurface(input.surface);
  const fixtureFile = validateFixtureFile(input.fixtureFile, input.harnessRoot);
  const ownerWaiverReceipt = input.ownerWaiverReceipt?.trim();
  if (input.ownerWaiverReceipt !== undefined && (ownerWaiverReceipt ?? "") === "") {
    throw new VerificationError("verify.invalid-input", "ownerWaiverReceipt must be a non-empty receipt id.", {
      field: "ownerWaiverReceipt",
    });
  }
  const ownerDecisionFile = input.ownerDecisionFile?.trim() ? resolve(input.ownerDecisionFile.trim()) : null;
  if (ownerDecisionFile !== null) ensureReadableFile(ownerDecisionFile, "ownerDecisionFile");
  const validatedBase = validateBaseStatusInput(input.baseStatus, input.baseReason);
  const sddCtx: SddBoundaryContext = {
    harnessRoot: input.harnessRoot,
    runId: input.runId,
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
    const baseObs = inspectObservationFile(input.baseObservationPath!, "baseObservationPath", sddCtx, true);
    const cpObs = inspectObservationFile(input.cpObservationPath!, "cpObservationPath", sddCtx, true);
    warnings.push(...baseObs.warnings, ...cpObs.warnings);
    observations.push({ heading: "### Base Observation Bundle", content: redactVerificationSecrets(baseObs.content) });
    observations.push({ heading: "### CP Observation Bundle", content: redactVerificationSecrets(cpObs.content) });
  } else if (hasObsFile) {
    const obs = inspectObservationFile(input.observationPath!, "observationPath", sddCtx, true);
    warnings.push(...obs.warnings);
    observations.push({ heading: "### Producer Observation", content: redactVerificationSecrets(obs.content) });
  } else if (hasObsText) {
    checkObservationTextRules(input.observationText!, "observationText", null, null, warnings, true);
    observations.push({ heading: "### Producer Observation", content: redactVerificationSecrets(input.observationText!) });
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
            runId: input.runId,
            manifestPath: paths.manifestPath,
            planFilePath: planCandidate,
            prototypeRevision,
            warnings: planWarnings,
          })
        : null;
    const lockedPlanSurface =
      lockedManifest !== null && lockedManifest.plan_path.trim() !== "" && existsSync(lockedManifest.plan_path)
        ? extractCadenceAndSurface(parsePlanDocument(lockedManifest.plan_path).frontmatter).surface
        : (planState?.surface ?? null);
    const effectiveSurface = resolveSurfaceUpdate({
      existing: lockedManifest?.verification_surface ?? null,
      planSurface: lockedPlanSurface,
      requested: requestedSurface,
    });
    const lockedSurface = effectiveSurface;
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
      const recovery = baseMissingRecovery(input.harnessRoot, input.runId, input.planId, lockedManifest?.base_sha);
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
        input.runId,
        paths.manifestPath,
        "existing_prototype_revision",
        manifest.prototype_revision,
        prototypeRevision,
        { allowExistingUpdate: manifest.plan_path.trim() === "" },
      );
    } else if (planState !== null) {
      const initialBase = resolveBaseState(null, validatedBase, isPaired);
      manifest = createPlanManifest({
        runId: input.runId,
        planId: safeComponent(input.planId!.trim(), "planId"),
        state: planState,
        prototypeRevision,
        prototypeFile,
        surface: effectiveSurface,
        fixtureFile,
        goalContract,
        baseStatus: initialBase.base_status,
        baseReason: initialBase.base_reason,
        now: new Date().toISOString(),
      });
      warnings.push(...planWarnings, "Auto-initialized verification workspace from plan document.");
    } else {
      const initialBase = resolveBaseState(null, validatedBase, isPaired);
      manifest = createAdHocManifest({
        runId: input.runId,
        planId: input.planId,
        goalContract,
        prototypeRevision,
        prototypeFile,
        surface: effectiveSurface,
        fixtureFile,
        baseStatus: initialBase.base_status,
        baseReason: initialBase.base_reason,
        cwd: process.cwd(),
        now: new Date().toISOString(),
      });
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
      const planMeta = extractCadenceAndSurface(parsed.frontmatter);
      planPrototypeRevision = planMeta.prototypeRevision;
      assertPrototypeRevisionMatches(
        input.runId,
        paths.manifestPath,
        "plan_prototype_revision",
        planPrototypeRevision,
        prototypeRevision,
      );
      const planGoalRevision = planMeta.goalContractRevision;
      if (planGoalRevision !== "N/A" && planGoalRevision !== manifest.goal_contract_revision) {
        const planFlag = manifest.plan_id !== "ad-hoc" ? manifest.plan_id : (input.planId ?? manifest.plan_id);
        const recovery = `mstar verify init --run ${input.runId} --plan ${planFlag}`;
        throw new VerificationError(
          "verify.manifest-conflict",
          `Plan goal_contract_revision is ${planGoalRevision} but the verification manifest still records ${manifest.goal_contract_revision}; packets would mix plan content with a stale revision header. Rerun ${recovery} to advance the manifest before building the packet.`,
          {
            manifest_path: paths.manifestPath,
            manifest_goal_contract_revision: manifest.goal_contract_revision,
            plan_goal_contract_revision: planGoalRevision,
            recovery,
          },
        );
      }
      planBody = parsed.body;
      const goalContractLines = extractLevel2SectionRaw(planBody, "Goal Contract");
      goalContractBody =
        goalContractLines === null ? "" : stripHtmlComments(goalContractLines.join("\n")).trim();
    }
    if (
      prototypeRevision !== undefined &&
      revisionAdvanceState(manifest.prototype_revision, prototypeRevision) === "backward"
    ) {
      const recovery = `mstar verify status --run ${input.runId}`;
      throw new VerificationError(
        "verify.manifest-conflict",
        `Prototype revision regression refused: manifest records ${manifest.prototype_revision} but --prototype-revision requested ${prototypeRevision}. Restore the recorded revision or advance it forward, then rerun; inspect the manifest with ${recovery}.`,
        {
          manifest_path: paths.manifestPath,
          existing_prototype_revision: manifest.prototype_revision,
          requested_prototype_revision: prototypeRevision,
          recovery,
        },
      );
    }
    const protoUpdate = resolvePrototypeUpdate({
      manifest,
      prototypeRevision,
      prototypeFile,
      planPrototypeRevision,
    });
    const effectivePrototypeRevision = protoUpdate.prototypeRevision;
    const effectivePrototypeFile = protoUpdate.prototypeFile;
    const storedFixtureUsable = manifest.fixture_file !== null && fixtureFileIsUsable(manifest.fixture_file);
    const effectiveFixtureFile = fixtureFile ?? (storedFixtureUsable ? manifest.fixture_file : null);
    const nextBase = resolveBaseState(manifest, validatedBase, isPaired);
    if (
      manifestExisted &&
      (protoUpdate.changed ||
        nextBase.changed ||
        manifest.verification_surface !== effectiveSurface ||
        manifest.fixture_file !== effectiveFixtureFile)
    ) {
      manifest.prototype_revision = effectivePrototypeRevision;
      manifest.prototype_file = effectivePrototypeFile;
      manifest.verification_surface = effectiveSurface;
      manifest.fixture_file = effectiveFixtureFile;
      manifest.base_status = nextBase.base_status;
      manifest.base_reason = nextBase.base_reason;
      manifest.updated_at = new Date().toISOString();
      writeFileAtomic(paths.manifestPath, `${JSON.stringify(manifest, null, 2)}\n`);
      writeFileAtomic(paths.digestPath, renderDigest(manifest, lang));
    }
    mkdirSync(paths.packetsDir, { recursive: true });
    const extracted =
      planBody === null ? { inSlice: null, deferred: null } : extractCheckpointScope(planBody, safeCp);
    const inSliceClaims = (input.inSliceClaims?.trim() || extracted.inSlice || "N/A").replace(/\r?\n/g, " ");
    const deferredExclusions = (input.deferredExclusions?.trim() || extracted.deferred || "N/A").replace(/\r?\n/g, " ");
    const prototypeLines: string[] = [`- prototype_revision: ${effectivePrototypeRevision}`];
    if (effectivePrototypeFile !== null) {
      prototypeLines.push(`- prototype_file: ${effectivePrototypeFile}`);
    }
    if (effectiveFixtureFile !== null) {
      prototypeLines.push(`- fixture_file: ${effectiveFixtureFile}`);
    }
    if (effectiveSurface === "visual" && effectivePrototypeFile !== null && effectiveFixtureFile === null) {
      prototypeLines.push(TRACKED_FIXTURE_MISSING_LINE);
      warnings.push(FIXTURE_UNTRACKED_WARNING);
    }
    const baseLines: string[] = [`- base_status: ${nextBase.base_status ?? "N/A"}`];
    if (nextBase.base_reason !== null) {
      baseLines.push(`- base_reason: ${cell(nextBase.base_reason)}`);
    }

    const baseObservationAbs =
      typeof input.baseObservationPath === "string" && input.baseObservationPath.trim() !== ""
        ? resolve(input.baseObservationPath)
        : null;
    const cpCaptureCandidates = cpCaptureDirs(paths.evidenceRoot, safeCp, attemptId, input.cpObservationPath);
    const cpCaptures = collectCaptureImages(cpCaptureCandidates);
    const baseCaptureCandidates = [
      join(paths.evidenceRoot, "base", attemptId, "captures"),
      ...(baseObservationAbs === null ? [] : [join(dirname(baseObservationAbs), "captures")]),
    ];
    const baseCaptures = collectCaptureImages(baseCaptureCandidates);
    const prototypeCaptureCandidates = [
      join(paths.evidenceRoot, "prototype", attemptId, "captures"),
      join(paths.evidenceRoot, "prototype", "captures"),
    ];
    const prototypeCaptures = collectCaptureImages(prototypeCaptureCandidates);

    if (effectiveSurface === "visual") {
      if (cpCaptures.length === 0) {
        const expectedDir = cpCaptureCandidates[0]!;
        const recovery = `Capture rendered product screenshots into ${join(expectedDir, "<scenario>.png")} per mstar-verification/references/execution/browser.md, then retry mstar verify packet --run ${input.runId} --cp ${safeCp} --surface visual ...; for a non-visual/pre-impl check start a separate workspace or run with --surface behavioral.`;
        throw new VerificationError(
          "verify.visual-captures-missing",
          `Visual verification requires at least one rendered CP capture image (.png|.jpg|.jpeg|.webp) under ${expectedDir}. ${recovery}`,
          { verification_surface: "visual", missing_side: "cp", expected_dir: expectedDir, recovery },
        );
      }
      if (effectivePrototypeFile !== null && prototypeCaptures.length === 0) {
        const expectedDir = prototypeCaptureCandidates[0]!;
        const recovery = `Capture rendered prototype baseline screenshots into ${join(expectedDir, "<scenario>.png")} per mstar-verification/references/execution/browser.md, then retry mstar verify packet --run ${input.runId} --cp ${safeCp} --surface visual --prototype-file <abs> --prototype-revision ${effectivePrototypeRevision}.`;
        throw new VerificationError(
          "verify.visual-captures-missing",
          `Visual verification with prototype_file requires at least one rendered prototype baseline capture image (.png|.jpg|.jpeg|.webp) under ${expectedDir}. ${recovery}`,
          {
            verification_surface: "visual",
            missing_side: "prototype",
            expected_dir: expectedDir,
            prototype_file: effectivePrototypeFile,
            recovery,
          },
        );
      }
      const waiverPhrase =
        detectPrototypeWaiverPhrase(inSliceClaims) ?? detectPrototypeWaiverPhrase(deferredExclusions);
      if (effectivePrototypeFile !== null && waiverPhrase !== null) {
        const decisionFiles = [
          ...(ownerDecisionFile === null ? [] : [ownerDecisionFile]),
          ...collectOwnerDecisionFiles(input.harnessRoot),
        ];
        const receipts = [...new Set(decisionFiles)].flatMap((file) => {
          try {
            return parseOwnerDecisionReceipts(readFileSync(file, "utf8"), file);
          } catch {
            return [];
          }
        });
        const bundleCandidates = new Set<string>([
          manifest.plan_id,
          manifest.run_id,
          ...decisionFiles.map((file) => basename(dirname(file))),
        ]);
        const attested =
          (ownerWaiverReceipt ?? "") !== "" &&
          activeOwnerReceiptMatches(ownerWaiverReceipt!, receipts, effectivePrototypeRevision, bundleCandidates);
        if (!attested) {
          const recovery =
            "Record an active Owner decision receipt via mstar view serve / mstar view decide (owner-decisions.md), then pass --owner-waiver-receipt <OD-NNN|dec-...> (optionally with --owner-decision-file <abs-path>), or remove the waiver claim from --in-slice / --deferred.";
          throw new VerificationError(
            "verify.prototype-waiver-unattested",
            `Packet claims or deferred exclusions contain prototype waiver intent ("${waiverPhrase}") without an active Owner decision receipt. ${recovery}`,
            {
              verification_surface: "visual",
              matched_phrase: waiverPhrase,
              owner_waiver_receipt: ownerWaiverReceipt ?? null,
              recovery,
            },
          );
        }
      }
    }

    const prototypeMetricsPath = effectiveSurface === "visual" ? findDesignMetricsFile(prototypeCaptureCandidates) : null;
    const baseMetricsPath = effectiveSurface === "visual" ? findDesignMetricsFile(baseCaptureCandidates) : null;
    const cpMetricsPath = effectiveSurface === "visual" ? findDesignMetricsFile(cpCaptureCandidates) : null;
    const prototypeMetrics = loadDesignMetrics(prototypeMetricsPath);
    const baseMetrics = loadDesignMetrics(baseMetricsPath);
    const cpMetrics = loadDesignMetrics(cpMetricsPath);
    const metricsEval =
      effectiveSurface === "visual" && (cpMetrics !== null || prototypeMetrics !== null)
        ? evaluateDesignMetrics(cpMetrics, prototypeMetrics, baseMetrics)
        : null;

    if (
      effectiveSurface === "visual" &&
      (prototypeCaptures.length > 0 || baseCaptures.length > 0 || cpCaptures.length > 0 || metricsEval !== null)
    ) {
      const compareDir = join(paths.evidenceRoot, "visual-compare");
      mkdirSync(compareDir, { recursive: true });
      const comparePath = join(compareDir, "index.html");
      writeFileAtomic(
        comparePath,
        renderVisualCompareHtml({
          evidenceRoot: paths.evidenceRoot,
          prototype: prototypeCaptures,
          base: baseCaptures,
          cp: cpCaptures,
          fixtureFile: effectiveFixtureFile,
          designMetrics: metricsEval,
        }),
      );
      manifest.visual_compare = "visual-compare/index.html";
      if (metricsEval !== null && !metricsEval.ok) {
        const failureSummary = metricsEval.hardFailures
          .map((row) => `${row.metric}: ${row.reason ?? "failed"} (proto=${row.prototype}, cp=${row.cp}, delta=${row.delta})`)
          .join("; ");
        const planFlag = manifest.plan_id !== "ad-hoc" ? ` --plan ${manifest.plan_id}` : "";
        const recovery =
          `Fix the failing geometry metrics (${metricsEval.hardFailures.map((r) => r.metric).join(", ")}), recapture ${DESIGN_METRICS_FILENAME} per mstar-verification/references/execution/browser.md (inspect ${comparePath}), and retry mstar verify packet --run ${input.runId}${planFlag} --cp ${safeCp} --surface visual.`;
        throw new VerificationError(
          "verify.design-metrics-failed",
          `Visual design-metrics.json failed OD-003 hybrid gate: ${failureSummary}. ${recovery}`,
          {
            verification_surface: "visual",
            failures: metricsEval.hardFailures,
            advisories: metricsEval.advisories,
            visual_compare_path: comparePath,
            metrics_files: {
              prototype: prototypeMetricsPath,
              base: baseMetricsPath,
              cp: cpMetricsPath,
            },
            recovery,
          },
        );
      }
      if (metricsEval !== null && metricsEval.advisories.length > 0) {
        warnings.push(
          `verify.design-metrics-advisory: ${metricsEval.advisories.map((r) => `${r.metric} (${r.delta})`).join(", ")} exceed +/-2px; review highlighted rows in visual-compare/index.html.`,
        );
      }
    }

    const planInvariantsLines =
      planBody === null
        ? null
        : extractLevel2SectionRaw(planBody, "Live Feature Invariants");
    const planInvariants =
      planInvariantsLines === null ? "" : stripHtmlComments(planInvariantsLines.join("\n")).trim();
    const cliInvariants = input.liveFeatureInvariants?.trim() ?? "";
    const extraInvariants =
      planInvariants !== "" && cliInvariants !== "" && planInvariants !== cliInvariants
        ? `${planInvariants}\n\n${cliInvariants}`
        : planInvariants || cliInvariants;
    const liveFeatureInvariantLines =
      extraInvariants !== ""
        ? [...DEFAULT_LIVE_FEATURE_INVARIANTS, "", escapePacketProseHeadings(extraInvariants)]
        : DEFAULT_LIVE_FEATURE_INVARIANTS;

    const visualCaptureLines: string[] =
      effectiveSurface === "visual"
        ? [
            "## Visual Captures",
            "",
            `- prototype: ${prototypeCaptures.length > 0 ? prototypeCaptures.join(", ") : "missing"}`,
            `- base: ${baseCaptures.length > 0 ? baseCaptures.join(", ") : "missing"}`,
            `- cp: ${cpCaptures.length > 0 ? cpCaptures.join(", ") : "missing"}`,
            ...(metricsEval !== null
              ? [
                  `- design_metrics: hard_failures=${metricsEval.hardFailures.length}, advisories=${metricsEval.advisories.length} (visual-compare/index.html)`,
                ]
              : []),
            "",
          ]
        : [];

    const lines: string[] = [
      `# Verification Packet: ${safeCp} (${attemptId})`,
      "",
      `- run_id: ${manifest.run_id}`,
      `- plan_id: ${manifest.plan_id}`,
      `- cp: ${safeCp}`,
      `- attempt_id: ${attemptId}`,
      `- verification_cadence: ${manifest.verification_cadence}`,
      `- verification_surface: ${effectiveSurface}`,
      `- goal_contract_revision: ${manifest.goal_contract_revision}`,
      ...baseLines,
      ...prototypeLines,
      `- in_slice_claims: ${inSliceClaims}`,
      `- deferred_exclusions: ${deferredExclusions}`,
      "",
      "## Goal Contract",
      "",
      escapePacketProseHeadings(goalContractBody),
      "",
      "## Live Feature Invariants (Preserve Over Mock Data)",
      "",
      ...liveFeatureInvariantLines,
      "",
      "## Prototype Baseline",
      "",
      ...prototypeLines,
      "",
      ...visualCaptureLines,
      "## Observations",
      "",
    ];
    for (const obs of observations) {
      lines.push(obs.heading, "", obs.content.trimEnd(), "");
    }

    if (!manifestExisted) {
      writeManifestWorkspace(paths, manifest, lang);
    }
    writeFileAtomic(packetPath, lines.join("\n"));

    if (manifest.visual_compare !== null) {
      manifest.updated_at = new Date().toISOString();
      writeFileAtomic(paths.manifestPath, `${JSON.stringify(manifest, null, 2)}\n`);
      writeFileAtomic(paths.digestPath, renderDigest(manifest, lang));
    }

    return {
      packet_path: packetPath,
      attempt_id: attemptId,
      cp: safeCp,
      run_id: manifest.run_id,
      plan_id: manifest.plan_id,
      goal_contract_revision: manifest.goal_contract_revision,
      prototype_revision: effectivePrototypeRevision,
      prototype_file: effectivePrototypeFile,
      verification_surface: effectiveSurface,
      fixture_file: effectiveFixtureFile,
      warnings: [...new Set(warnings)],
    };
  });
}

/** Record an immutable verification attempt, emit a Steering Memo on drift/break, and regenerate digest outputs. */
export function recordVerification(input: RecordVerificationInput): RecordVerificationResult {
  const lang = resolveVerificationLang(input.harnessRoot, input.lang, input.userHome, input.env);
  const paths = evidencePaths(input.harnessRoot, input.runId, input.planId);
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
  const fixtureFile = validateFixtureFile(input.fixtureFile, input.harnessRoot);
  const validatedBase = validateBaseStatusInput(input.baseStatus, input.baseReason);
  const sddCtx: SddBoundaryContext = {
    harnessRoot: input.harnessRoot,
    runId: input.runId,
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
  let packetMeta: PacketHeaderMetadata | null = null;
  const packetRecovery = `Regenerate the blind packet with mstar verify packet --run ${input.runId} --cp ${cp} --observation <abs-path> (or --observation-text <text>), then retry mstar verify record --run ${input.runId} --cp ${cp} --verdict ${input.verdict} --packet <packet-path>.`;
  if (trimmedPacketPath !== "") {
    packetPath = assertPathInsideDir(
      resolve(trimmedPacketPath),
      paths.packetsDir,
      "packetPath",
      "verification packets directory",
      "packets_dir",
    );
    ensureReadableFile(packetPath, "packetPath");
    const inspectedPacket = readObservationFile(packetPath, "packetPath", sddCtx, true);
    if (!hasCanonicalPacketProvenance(inspectedPacket.content)) {
      throw new VerificationError(
        "verify.packet-contaminated",
        `Packet is missing canonical mstar verify packet provenance (header or metadata markers); hand-authored packets are refused. ${packetRecovery}`,
        { field: "packetPath", path: packetPath, recovery: packetRecovery },
      );
    }
    const observationsSlice = extractCanonicalObservationsSlice(inspectedPacket.content);
    if (observationsSlice === null) {
      throw new VerificationError(
        "verify.packet-contaminated",
        `Packet is missing the canonical Prototype Baseline -> Observations structure; tampered or hand-authored packets are refused. ${packetRecovery}`,
        { field: "packetPath", path: packetPath, recovery: packetRecovery },
      );
    }
    checkObservationTextRules(
      observationsSlice,
      "packetPath",
      inspectedPacket.resolvedPath,
      inspectedPacket.realPath,
      inspectedPacket.warnings,
      true,
    );
    packetMeta = parsePacketHeaderMetadata(inspectedPacket.content);
    if (packetMeta.attemptId !== null) {
      try {
        safeComponent(packetMeta.attemptId, "packet attempt_id");
      } catch {
        throw new VerificationError(
          "verify.packet-contaminated",
          `Packet header attempt_id is not a safe path component. ${packetRecovery}`,
          { field: "packetPath", path: packetPath, attempt_id: packetMeta.attemptId, recovery: packetRecovery },
        );
      }
    }
    const requestedPlanId = input.planId?.trim() ?? "";
    const packetTargetMatches =
      packetMeta.runId !== null &&
      packetMeta.runId === input.runId &&
      packetMeta.cp !== null &&
      normalizeCp(packetMeta.cp) === normalizeCp(cp) &&
      (requestedPlanId === "" || packetMeta.planId === null || packetMeta.planId === requestedPlanId);
    if (!packetTargetMatches) {
      const message =
        `Packet header metadata does not match this record target (packet run_id=${packetMeta.runId ?? "missing"}, cp=${packetMeta.cp ?? "missing"}, plan_id=${packetMeta.planId ?? "missing"}; target run_id=${input.runId}, cp=${cp}${requestedPlanId === "" ? "" : `, plan_id=${requestedPlanId}`}). Packets are bound to one run, checkpoint, and plan and cannot be replayed across targets. ${packetRecovery}`;
      throw new VerificationError("verify.packet-contaminated", message, {
        field: "packetPath",
        path: packetPath,
        packet_run_id: packetMeta.runId,
        packet_cp: packetMeta.cp,
        packet_plan_id: packetMeta.planId,
        recovery: packetRecovery,
      });
    }
  }
  const obsWarnings: string[] = [];
  const trimmedBaseObs = input.baseObservationPath?.trim() ?? "";
  const baseObservationPath = trimmedBaseObs !== "" ? resolve(trimmedBaseObs) : null;
  if (baseObservationPath !== null) {
    const inspected = inspectObservationFile(baseObservationPath, "baseObservationPath", sddCtx, false);
    obsWarnings.push(...inspected.warnings);
  }
  const trimmedCpObs = input.cpObservationPath?.trim() ?? "";
  const cpObservationPath = trimmedCpObs !== "" ? resolve(trimmedCpObs) : null;
  if (cpObservationPath !== null) {
    const inspected = inspectObservationFile(cpObservationPath, "cpObservationPath", sddCtx, false);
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
      if (
        prototypeRevision !== undefined &&
        revisionAdvanceState(manifest.prototype_revision, prototypeRevision) === "backward"
      ) {
        const recovery = `mstar verify status --run ${input.runId}`;
        throw new VerificationError(
          "verify.manifest-conflict",
          `Prototype revision regression refused: manifest records ${manifest.prototype_revision} but --prototype-revision requested ${prototypeRevision}. Restore the recorded revision or advance it forward, then rerun; inspect the manifest with ${recovery}.`,
          {
            manifest_path: paths.manifestPath,
            existing_prototype_revision: manifest.prototype_revision,
            requested_prototype_revision: prototypeRevision,
            recovery,
          },
        );
      }
      assertPrototypeRevisionMatches(
        input.runId,
        paths.manifestPath,
        "existing_prototype_revision",
        manifest.prototype_revision,
        prototypeRevision,
        { allowExistingUpdate: manifest.plan_path.trim() === "" && trimmedPacketPath === "" },
      );
      if (
        (prototypeRevision !== undefined || prototypeFile !== undefined) &&
        manifest.plan_path.trim() !== "" &&
        existsSync(manifest.plan_path)
      ) {
        const parsed = parsePlanDocument(manifest.plan_path);
        planPrototypeRevision = extractCadenceAndSurface(parsed.frontmatter).prototypeRevision;
        assertPrototypeRevisionMatches(
          input.runId,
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
          runId: input.runId,
          manifestPath: paths.manifestPath,
          planFilePath: planCandidate,
          prototypeRevision,
          cwd: input.cwd ?? process.cwd(),
          warnings: planWarnings,
        });
        manifest = createPlanManifest({
          runId: input.runId,
          planId: safeComponent(input.planId!.trim(), "planId"),
          state: planState,
          prototypeRevision,
          prototypeFile,
          fixtureFile,
          goalContract,
          baseStatus: initialBase.base_status,
          baseReason: initialBase.base_reason,
          now: new Date().toISOString(),
        });
        writeManifestWorkspace(paths, manifest, lang);
        warnings.push(...planWarnings, "Auto-initialized verification workspace from plan document.");
      } else {
        manifest = createAdHocManifest({
          runId: input.runId,
          planId: input.planId,
          goalContract,
          prototypeRevision,
          prototypeFile,
          fixtureFile,
          baseStatus: initialBase.base_status,
          baseReason: initialBase.base_reason,
          cwd: input.cwd ?? process.cwd(),
          now: new Date().toISOString(),
        });
        writeManifestWorkspace(paths, manifest, lang);
        warnings.push("Auto-initialized ad-hoc verification workspace.");
      }
    }
    const requiresPacketSurface =
      manifest.verification_surface === "visual" || manifest.verification_surface === "behavioral";
    if (input.verdict === "on-track" && packetPath === null && requiresPacketSurface && input.viaJourney !== true) {
      const planFlag = manifest.plan_id !== "ad-hoc" ? ` --plan ${manifest.plan_id}` : "";
      const recovery = `Build a canonical blind packet with mstar verify packet --run ${input.runId}${planFlag} --cp ${cp} --observation <abs-path> (or --observation-text <text>), then retry mstar verify record --run ${input.runId}${planFlag} --cp ${cp} --verdict on-track --packet <packet-path>.`;
      throw new VerificationError(
        "verify.packet-contaminated",
        `on-track verdict on ${manifest.verification_surface} surface requires --packet from mstar verify packet. ${recovery}`,
        { field: "packetPath", verification_surface: manifest.verification_surface, recovery },
      );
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
          `mstar verify journey --run ${input.runId} --scenario ${cp} --command "<hermetic-cmd>"`,
        );
      }
    }

    const preUpdatePrototypeRevision = manifest.prototype_revision;
    if (packetMeta !== null) {
      const goalRevisionMismatch = packetMeta.goalContractRevision !== manifest.goal_contract_revision;
      const prototypeRevisionMismatch = packetMeta.prototypeRevision !== preUpdatePrototypeRevision;
      if (goalRevisionMismatch || prototypeRevisionMismatch) {
        const message =
          `Packet revision header does not match the current verification manifest (packet goal_contract_revision=${packetMeta.goalContractRevision ?? "missing"}, prototype_revision=${packetMeta.prototypeRevision ?? "missing"}; manifest goal_contract_revision=${manifest.goal_contract_revision}, prototype_revision=${preUpdatePrototypeRevision}). Regenerate the packet at the current revisions. ${packetRecovery}`;
        throw new VerificationError("verify.packet-contaminated", message, {
          field: "packetPath",
          path: packetPath,
          packet_goal_contract_revision: packetMeta.goalContractRevision,
          packet_prototype_revision: packetMeta.prototypeRevision,
          manifest_goal_contract_revision: manifest.goal_contract_revision,
          manifest_prototype_revision: preUpdatePrototypeRevision,
          recovery: packetRecovery,
        });
      }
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
      if (fixtureFile !== undefined) {
        manifest.fixture_file = fixtureFile;
      }
    }

    const scorecardRecovery = `mstar verify record --run ${input.runId}${manifest.plan_id !== "ad-hoc" ? ` --plan ${manifest.plan_id}` : ""} --cp ${cp} --verdict ${input.verdict} --scorecard-file <abs-path>`;
    const rejectScorecard = (issueCode: string, message: string): never => {
      throw new VerificationError(
        "verify.scorecard-invalid",
        `${message}. ${scorecardRecovery}.`,
        {
          field: "scorecardFile",
          issue_code: issueCode,
          recovery: scorecardRecovery,
        },
      );
    };
    if (
      input.minConfidence !== undefined &&
      input.minConfidence !== null &&
      !isGateMinConfidenceValue(input.minConfidence)
    ) {
      const invalidGate = evaluateVerificationScorecardGate({
        verdict: input.verdict,
        scorecard: null,
        minConfidence: input.minConfidence,
      });
      const recovery = invalidGate.recovery ?? scorecardRecovery;
      throw new VerificationError(
        "verify.confidence-below-floor",
        `Invalid --min-confidence: ${invalidGate.reason}. ${recovery}`,
        {
          gate_code: invalidGate.code,
          reason: invalidGate.reason,
          recovery,
          field: "minConfidence",
        },
      );
    }
    let scorecard: VerificationScorecard | undefined;
    const scorecardFile = input.scorecardFile?.trim() ?? "";
    if (scorecardFile !== "") {
      if (!isAbsolute(scorecardFile)) {
        rejectScorecard("invalid-shape", "scorecardFile must be an absolute path");
      }
      let stats: Stats;
      try {
        stats = lstatSync(scorecardFile);
      } catch {
        return rejectScorecard("invalid-shape", `scorecardFile does not exist: ${scorecardFile}`);
      }
      if (stats.isSymbolicLink() || !stats.isFile()) {
        rejectScorecard("invalid-shape", "scorecardFile must be a regular file and must not be a symlink");
      }
      let rawText: string;
      try {
        rawText = readFileSync(scorecardFile, "utf8");
      } catch (error) {
        return rejectScorecard("invalid-shape", `Failed to read scorecardFile: ${(error as Error).message}`);
      }
      let rawScorecard: unknown;
      try {
        rawScorecard = JSON.parse(rawText);
      } catch {
        return rejectScorecard("invalid-shape", "scorecardFile is not valid JSON");
      }
      const hasPrototype =
        manifest.prototype_revision !== "N/A" && manifest.prototype_revision.trim() !== "";
      const normalized = normalizeScorecardInput(rawScorecard, {
        verdict: input.verdict,
        surface: manifest.verification_surface,
        hasPrototype,
      });
      if (!normalized.ok) {
        return rejectScorecard(
          normalized.issue.code,
          `scorecardFile rejected (${normalized.issue.code} at ${normalized.issue.field}): ${normalized.issue.message}`,
        );
      }
      const normalizedInput: VerificationScorecardInput = normalized.input;
      if (manifest.verification_surface === "visual") {
        const metricsAttemptId = packetMeta?.attemptId ? safeComponent(packetMeta.attemptId, "packet attempt_id") : attemptId;
        const prototypeCaptureCandidates = [
          join(paths.evidenceRoot, "prototype", metricsAttemptId, "captures"),
          join(paths.evidenceRoot, "prototype", "captures"),
        ];
        const baseCaptureCandidates = [join(paths.evidenceRoot, "base", metricsAttemptId, "captures")];
        const cpMetricsPath = findDesignMetricsFile(
          cpCaptureDirs(paths.evidenceRoot, cp, metricsAttemptId, input.cpObservationPath),
        );
        const prototypeMetricsPath = findDesignMetricsFile(prototypeCaptureCandidates);
        const baseMetricsPath = findDesignMetricsFile(baseCaptureCandidates);
        const cpMetrics = loadDesignMetrics(cpMetricsPath);
        const prototypeMetrics = loadDesignMetrics(prototypeMetricsPath);
        const baseMetrics = loadDesignMetrics(baseMetricsPath);
        const evaluation =
          cpMetrics !== null || prototypeMetrics !== null
            ? evaluateDesignMetrics(cpMetrics, prototypeMetrics, baseMetrics)
            : null;
        if (evaluation !== null) {
          normalizedInput.signals = {
            ...normalizedInput.signals,
            design_metrics_hard_failures: Math.max(
              normalizedInput.signals.design_metrics_hard_failures,
              evaluation.hardFailures.length,
            ),
            design_metrics_advisories: Math.max(
              normalizedInput.signals.design_metrics_advisories,
              evaluation.advisories.length,
            ),
          };
        }
      }
      scorecard = computeVerificationScorecard(normalizedInput);
    }
    if (input.verdict === "on-track") {
      const gate = evaluateVerificationScorecardGate({
        verdict: input.verdict,
        scorecard: scorecard ?? null,
        minConfidence: input.minConfidence ?? null,
      });
      if (!gate.pass) {
        const recovery = gate.recovery ?? scorecardRecovery;
        throw new VerificationError(
          "verify.confidence-below-floor",
          `Scorecard gate refused on-track attempt (${gate.code}): ${gate.reason}. ${recovery}`,
          {
            gate_code: gate.code,
            reason: gate.reason,
            recovery,
            min_confidence: gate.min_confidence,
            confidence_pct: gate.confidence_pct,
            health_pct: gate.health_pct,
          },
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
      goal_contract_revision: manifest.goal_contract_revision,
      prototype_revision: manifest.prototype_revision,
      recorded_at: now,
    };
    if (scorecard !== undefined) attempt.scorecard = scorecard;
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
        goal_contract_revision: manifest.goal_contract_revision,
        prototype_revision: manifest.prototype_revision,
        created_at: now,
        resolved_at: null,
      };
      writeFileAtomic(
        memoPath,
        formatMemoFile(manifest, memo, attempt, lang, nestedEvidencePlanId(input.harnessRoot, input.runId, paths.evidenceRoot)),
      );
      manifest.memos.push(memo);
      message = formatChannelMessage(manifest, memo, attempt, lang);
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

function findMemoFailingAttemptIndex(manifest: VerificationManifest, memo: VerificationMemo): number {
  if (memo.attempt_id === "") return -1;
  const index = manifest.attempts.findIndex((a) => a.attempt_id === memo.attempt_id);
  if (index === -1) return -1;
  const anchor = manifest.attempts[index]!;
  if (anchor.verdict === "on-track") return -1;
  if (memo.cp !== "unspecified" && normalizeCp(anchor.cp) !== normalizeCp(memo.cp)) return -1;
  return index;
}

function findLatestPostFailureRecovery(
  manifest: VerificationManifest,
  memo: VerificationMemo,
): VerificationAttempt | null {
  const memoCp = memo.cp !== "unspecified" ? normalizeCp(memo.cp) : null;
  const failingIndex = findMemoFailingAttemptIndex(manifest, memo);
  if (failingIndex === -1) return null;
  let latestIndex = -1;
  for (let i = manifest.attempts.length - 1; i >= 0; i -= 1) {
    const candidate = manifest.attempts[i]!;
    if (memoCp !== null && normalizeCp(candidate.cp) !== memoCp) continue;
    latestIndex = i;
    break;
  }
  if (latestIndex <= failingIndex) return null;
  const latest = manifest.attempts[latestIndex]!;
  if (latest.verdict !== "on-track") return null;
  if (latest.cp_sha.trim() === "") return null;
  return latest;
}

function recoveryRecordCommand(args: {
  runId: string;
  planId?: string;
  cp: string;
  includeObservationFlags: boolean;
}): string {
  const planFlag = args.planId !== undefined && args.planId !== "" && args.planId !== args.runId ? ` --plan ${args.planId}` : "";
  const observationFlags = args.includeObservationFlags ? " --base-observation <abs-path> --cp-observation <abs-path>" : "";
  return `mstar verify record --run ${args.runId}${planFlag} --cp ${args.cp} --verdict on-track${observationFlags}`;
}

/** Resolve an open Steering Memo while keeping the original failing attempt immutable. */
export function resolveSteeringMemo(input: ResolveSteeringMemoInput): ResolveSteeringMemoResult {
  const lang = resolveVerificationLang(input.harnessRoot, input.lang, input.userHome, input.env);
  const paths = evidencePaths(input.harnessRoot, input.runId, input.planId);
  const safeMemoId = safeComponent(input.memoId, "memoId");
  if (!MEMO_DISPOSITIONS.includes(input.disposition)) {
    throw new VerificationError(
      "verify.recovery-invalid",
      `disposition must be one of: ${MEMO_DISPOSITIONS.join(", ")}.`,
      { disposition: input.disposition },
    );
  }
  const requestedOwnerWaiverReceipt = input.ownerWaiverReceipt?.trim() || null;
  if (input.ownerWaiverReceipt !== undefined && requestedOwnerWaiverReceipt === null) {
    throw new VerificationError("verify.invalid-input", "ownerWaiverReceipt must be a non-empty receipt id.", {
      field: "ownerWaiverReceipt",
    });
  }
  const ownerDecisionFile = input.ownerDecisionFile?.trim() ? resolve(input.ownerDecisionFile.trim()) : null;
  if (ownerDecisionFile !== null) ensureReadableFile(ownerDecisionFile, "ownerDecisionFile");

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
        const recoveryCommand = recoveryRecordCommand({
          runId: input.runId,
          ...(input.planId === undefined ? {} : { planId: input.planId }),
          cp: memo.cp !== "unspecified" && memo.cp.trim() !== "" ? memo.cp : "<CPk>",
          includeObservationFlags: false,
        });
        throw new VerificationError(
          "verify.recovery-invalid",
          `fixed-and-reverified requires a post-failure on-track attempt for the same CP from a verification manifest; no manifest exists for run ${input.runId}. Record one with \`${recoveryCommand}\`, then retry mstar verify resolve-memo --run ${input.runId} --memo ${memo.memo_id} --disposition fixed-and-reverified.`,
          {
            run_id: input.runId,
            memo_id: memo.memo_id,
            disposition: input.disposition,
            ...(input.planId === undefined ? {} : { plan_id: input.planId }),
            recovery: recoveryCommand,
          },
        );
      }
      if (input.disposition === "owner-waived") {
        assertOwnerWaivedAttested({
          harnessRoot: input.harnessRoot,
          runId: input.runId,
          ...(input.planId === undefined ? {} : { planId: input.planId }),
          memoId: memo.memo_id,
          reason: requestedReason,
          ownerWaiverReceipt: requestedOwnerWaiverReceipt,
          ownerDecisionFile,
          prototypeRevision: null,
          goalContractRevision: null,
          bundleIds: [input.planId, input.runId],
        });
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
      const recoveryPlanIdRaw = (input.planId ?? manifest.plan_id).trim();
      const recoveryPlanId =
        recoveryPlanIdRaw !== "" && recoveryPlanIdRaw !== "ad-hoc" && recoveryPlanIdRaw !== input.runId
          ? recoveryPlanIdRaw
          : undefined;
      const recoveryCommand = recoveryRecordCommand({
        runId: input.runId,
        ...(recoveryPlanId === undefined ? {} : { planId: recoveryPlanId }),
        cp: memo.cp !== "unspecified" && memo.cp.trim() !== "" ? memo.cp : "<CPk>",
        includeObservationFlags: manifest.verification_cadence === "async-sidecar" || memo.cp === "sidecar",
      });
      const recoveryDetails = {
        run_id: input.runId,
        memo_id: memo.memo_id,
        ...(recoveryPlanId === undefined ? {} : { plan_id: recoveryPlanId }),
        cp: memo.cp,
        disposition: input.disposition,
        recovery: recoveryCommand,
      };
      if (requestedRecoveryAttemptId !== null) {
        const recoveryIndex = manifest.attempts.findIndex((a) => a.attempt_id === requestedRecoveryAttemptId);
        const recovery = recoveryIndex === -1 ? undefined : manifest.attempts[recoveryIndex];
        if (recovery === undefined) {
          throw new VerificationError(
            "verify.recovery-invalid",
            `Recovery attempt does not exist in verification manifest. Record one with \`${recoveryCommand}\`, then retry.`,
            { ...recoveryDetails, recovery_attempt_id: requestedRecoveryAttemptId },
          );
        }
        if (recovery.verdict !== "on-track") {
          throw new VerificationError(
            "verify.recovery-invalid",
            `Recovery attempt must have verdict on-track. Record one with \`${recoveryCommand}\`, then retry.`,
            { ...recoveryDetails, recovery_attempt_id: recovery.attempt_id, verdict: recovery.verdict },
          );
        }
        if (memo.cp !== "unspecified" && normalizeCp(recovery.cp) !== normalizeCp(memo.cp)) {
          throw new VerificationError(
            "verify.recovery-invalid",
            `Recovery attempt must belong to the same checkpoint as the memo. Record one with \`${recoveryCommand}\`, then retry.`,
            { ...recoveryDetails, memo_cp: memo.cp, recovery_cp: recovery.cp, recovery_attempt_id: recovery.attempt_id },
          );
        }
        if (recovery.cp_sha.trim() === "") {
          throw new VerificationError(
            "verify.recovery-invalid",
            `Recovery attempt must carry a non-empty cp_sha. Record one with \`${recoveryCommand}\`, then retry.`,
            { ...recoveryDetails, recovery_attempt_id: recovery.attempt_id },
          );
        }
        let failingAnchorIndex = findMemoFailingAttemptIndex(manifest, memo);
        if (failingAnchorIndex === -1) {
          for (let i = recoveryIndex - 1; i >= 0; i -= 1) {
            const candidate = manifest.attempts[i]!;
            if (memo.cp !== "unspecified" && normalizeCp(candidate.cp) !== normalizeCp(memo.cp)) continue;
            if (candidate.verdict === "on-track") continue;
            failingAnchorIndex = i;
            break;
          }
        }
        if (failingAnchorIndex === -1 || recoveryIndex <= failingAnchorIndex) {
          throw new VerificationError(
            "verify.recovery-invalid",
            `Recovery attempt must be recorded after a failing attempt for checkpoint ${memo.cp} that opened the memo. Record a failing attempt, then record an on-track attempt with \`${recoveryCommand}\`, then retry.`,
            {
              ...recoveryDetails,
              ...(failingAnchorIndex === -1 ? {} : { failing_attempt_id: manifest.attempts[failingAnchorIndex]!.attempt_id }),
              recovery_attempt_id: recovery.attempt_id,
            },
          );
        }
        const hasLaterSameCp = manifest.attempts
          .slice(recoveryIndex + 1)
          .some((a) => memo.cp === "unspecified" || normalizeCp(a.cp) === normalizeCp(memo.cp));
        if (hasLaterSameCp) {
          throw new VerificationError(
            "verify.recovery-invalid",
            `Recovery attempt is not the latest attempt for checkpoint ${memo.cp}. Record a fresh post-failure on-track attempt with \`${recoveryCommand}\`, then retry.`,
            { ...recoveryDetails, recovery_attempt_id: recovery.attempt_id },
          );
        }
        recoveryAttemptId = recovery.attempt_id;
        recoveryCpSha = recovery.cp_sha;
      } else {
        const autoRecovery = findLatestPostFailureRecovery(manifest, memo);
        if (autoRecovery === null) {
          throw new VerificationError(
            "verify.recovery-invalid",
            `fixed-and-reverified requires the latest attempt for checkpoint ${memo.cp} to be a post-failure on-track attempt; none found in the verification manifest. Record one with \`${recoveryCommand}\`, then retry mstar verify resolve-memo --run ${input.runId} --memo ${memo.memo_id} --disposition fixed-and-reverified.`,
            recoveryDetails,
          );
        }
        recoveryAttemptId = autoRecovery.attempt_id;
        recoveryCpSha = autoRecovery.cp_sha;
      }
    } else if (input.disposition === "owner-waived") {
      assertOwnerWaivedAttested({
        harnessRoot: input.harnessRoot,
        runId: input.runId,
        ...(input.planId === undefined ? {} : { planId: input.planId }),
        memoId: memo.memo_id,
        reason: requestedReason,
        ownerWaiverReceipt: requestedOwnerWaiverReceipt,
        ownerDecisionFile,
        prototypeRevision:
          manifest.prototype_revision.trim() === "" || manifest.prototype_revision.trim() === "N/A"
            ? null
            : manifest.prototype_revision.trim(),
        goalContractRevision: manifest.goal_contract_revision,
        bundleIds: [input.planId, manifest.plan_id, manifest.run_id, input.runId],
      });
    } else if (requestedReason === null) {
      recoveryNote = defaultNote;
      warnings.push(`No --reason supplied for ${input.disposition}; recorded default note.`);
    }

    const now = new Date().toISOString();
    memo.status = "resolved";
    memo.disposition = input.disposition;
    if (input.disposition === "owner-waived") {
      memo.goal_contract_revision = manifest.goal_contract_revision;
      memo.prototype_revision = manifest.prototype_revision;
    }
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
  runId: string,
  requestedPlanId: string,
  scopedPaths: EvidencePaths,
): string[] {
  const runIdTrimmed = runId.trim();
  if (requestedPlanId === "" || requestedPlanId === runIdTrimmed) return [];
  const rootPaths = evidencePaths(harnessRoot, runId);
  if (rootPaths.evidenceRoot === scopedPaths.evidenceRoot) return [];
  const { manifest: rootManifest, invalid: rootInvalid } = tryReadManifestForGate(rootPaths);
  if (rootInvalid || rootManifest === null) {
    return scanOpenMemos(rootPaths.steeringDir, []);
  }
  if (
    rootManifest.plan_id === requestedPlanId ||
    rootManifest.plan_id === runIdTrimmed ||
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
  const paths = evidencePaths(input.harnessRoot, input.runId, requestedPlanId);
  const rootOpenMemos = collectRootOpenMemos(input.harnessRoot, input.runId, requestedPlanId, paths);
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
  const paths = evidencePaths(input.harnessRoot, input.runId, pathPlanId);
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
          runId: input.runId,
          planId: pathPlanId ?? "",
          planFilePath: effectivePlanFile,
        })
      : null;
  const planArgs =
    pathPlanId !== undefined && pathPlanId !== input.runId.trim()
      ? ["--plan", pathPlanId]
      : [];

  const warnings: string[] = [];
  const next: string[][] = [];
  const pairedAttemptsCount = manifest === null ? 0 : countPairedAttempts(manifest);
  const scorecard = buildStatusScorecard(manifest);

  if (!exists) {
    warnings.push(`Verification manifest is not initialized for run ${input.runId}.`);
    next.push(["mstar", "verify", "init", "--run", input.runId, "--plan", pathPlanId ?? "<plan-id>"]);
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
    if (
      manifest.verification_surface === "visual" &&
      manifest.prototype_file !== null &&
      !fixtureFileIsUsable(manifest.fixture_file)
    ) {
      warnings.push(FIXTURE_UNTRACKED_WARNING);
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
      "--run",
      input.runId,
      ...planArgs,
      "--memo",
      memoId,
      "--disposition",
      "fixed-and-reverified",
    ];
    if (hasRecovery) {
      next.push(resolveMemoCmd);
    } else {
      const memoCp = memo !== undefined && memo.cp !== "unspecified" && memo.cp.trim() !== "" ? memo.cp : "<CPk>";
      const recordCmd = [
        "mstar",
        "verify",
        "record",
        "--run",
        input.runId,
        ...planArgs,
        "--cp",
        memoCp,
        "--verdict",
        "on-track",
        ...(memoCp === "sidecar" ? ["--base-observation", "<abs-path>", "--cp-observation", "<abs-path>"] : []),
      ];
      warnings.push(
        `Open Steering Memo ${memoId} has no post-failure on-track recovery attempt for the same CP; record one with \`${recordCmd.join(" ")}\` before resolving.`,
      );
      next.push(recordCmd);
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
        "--run",
        input.runId,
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
    scorecard,
    warnings,
    next,
  };
}

function isValidStoredScorecard(value: unknown): boolean {
  if (typeof value !== "object" || value === null || Array.isArray(value)) return false;
  const scorecard = value as Record<string, unknown>;
  if (typeof scorecard.score_version !== "string" || scorecard.score_version.trim() === "") return false;
  if (typeof scorecard.calibration_status !== "string") return false;
  if (!Number.isInteger(scorecard.health_pct)) return false;
  if (scorecard.limiting_dimension !== null && typeof scorecard.limiting_dimension !== "string") return false;
  if (typeof scorecard.dimensions !== "object" || scorecard.dimensions === null || Array.isArray(scorecard.dimensions)) {
    return false;
  }
  const confidence = scorecard.confidence;
  if (typeof confidence !== "object" || confidence === null || Array.isArray(confidence)) return false;
  const confidenceRecord = confidence as Record<string, unknown>;
  if (!Number.isInteger(confidenceRecord.pct) || typeof confidenceRecord.tier !== "string") return false;
  if (!Array.isArray(scorecard.caps)) return false;
  for (const cap of scorecard.caps) {
    if (typeof cap !== "object" || cap === null || Array.isArray(cap)) return false;
    if (typeof (cap as Record<string, unknown>).code !== "string") return false;
  }
  if (typeof scorecard.coverage !== "object" || scorecard.coverage === null || Array.isArray(scorecard.coverage)) {
    return false;
  }
  return true;
}

function buildStatusScorecard(manifest: VerificationManifest | null): VerificationStatusScorecard | null {
  if (manifest === null) return null;
  let latest: VerificationAttempt | null = null;
  let previous: VerificationAttempt | null = null;
  for (const attempt of manifest.attempts) {
    const attemptScorecard = attempt.scorecard;
    if (attemptScorecard === undefined || attemptScorecard === null) continue;
    if (!isValidStoredScorecard(attemptScorecard)) {
      throw new VerificationError(
        "verify.invalid-input",
        `Verification attempt ${attempt.attempt_id} has a malformed scorecard in the verification manifest.`,
        { field: "attempt.scorecard", attempt_id: attempt.attempt_id },
      );
    }
    previous = latest;
    latest = attempt;
  }
  if (latest === null || latest.scorecard === undefined) return null;
  const current = latest.scorecard;
  const prior = previous?.scorecard ?? null;
  return {
    attempt_id: latest.attempt_id,
    cp: latest.cp,
    cp_sha: latest.cp_sha,
    score_version: current.score_version,
    calibration_status: current.calibration_status,
    health_pct: current.health_pct,
    limiting_dimension: current.limiting_dimension,
    dimensions: current.dimensions,
    confidence: { pct: current.confidence.pct, tier: current.confidence.tier },
    caps: current.caps.map((cap) => cap.code),
    coverage: current.coverage,
    delta:
      prior === null
        ? null
        : {
            health_delta: current.health_pct - prior.health_pct,
            confidence_delta: current.confidence.pct - prior.confidence.pct,
          },
  };
}

export * from "./verification-lock.js";
export * from "./verification-probe.js";
export * from "./verification-cockpit.js";
