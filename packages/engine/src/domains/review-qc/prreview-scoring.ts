/**
 * see skills/mstar-audit/references/pr-review.md
 * Scoring V2 (`scoring-v2.0-beta.4`): deterministic dual-axis PR-review scoring,
 * finding vocabulary, gate primitives, and the collapsed Gate Card breakdown
 * renderer. Pure and synchronous — integer/permille arithmetic only, no clock,
 * randomness, network, store, or LLM access.
 */
// see scripts/lint-engine-deps.ts - import-type edges count toward the cycle check, so local
// mirrors replace a type import from prreview.ts.
type MergeClass = "must-fix" | "should-fix" | "may-fix" | "nit";
type PrVerdict = "ship it" | "needs fixes" | "blocked" | "incomplete";
type PrScoreBand = "mergeable" | "good" | "pass" | "fail";
type PrIncomplete = { reason: string; unscanned: readonly string[] };
type PrTallyInput = {
  unmetAc?: readonly { unsafeToShip: boolean; surface?: "implementation" | "tests" | "docs" }[];
};
type PrTallyResult = {
  verdict: PrVerdict;
  scorePct: number;
  band: PrScoreBand;
  tally: { mustFix: number; shouldFix: number; mayFix: number; nit: number };
  chatHeader: string;
  incomplete?: PrIncomplete;
};
type MstarReviewTally = Omit<PrTallyResult, "band" | "tally"> & {
  band?: PrScoreBand;
  tally: Omit<PrTallyResult["tally"], "mayFix"> & { mayFix?: number };
  confidence?: MstarReviewConfidence;
  dimensions?: DeliveryDimensionsBreakdown;
  calibration_status?: CalibrationStatus;
  score_version?: string;
  caps?: ScoringV2CapCode[];
};

// see skills/mstar-audit/references/pr-review.md - Finding confidence vocabulary (distinct from AUDIT_CONFIDENCES HIGH/MED/LOW).
export const FINDING_CONFIDENCES = ["high", "medium", "low"] as const;
export type FindingConfidence = (typeof FINDING_CONFIDENCES)[number];

/** Closed evidence-tier vocabulary for `mstar.review/v1` findings. */
export const FINDING_EVIDENCE_TIERS = ["executed", "cross-file-trace", "single-file-static"] as const;
export type FindingEvidenceTier = (typeof FINDING_EVIDENCE_TIERS)[number];

/** Deterministic missing-field fallbacks (applied at scoring read time, never backfilled onto envelopes). */
export const DEFAULT_FINDING_CONFIDENCE = "medium" as const satisfies FindingConfidence;
export const DEFAULT_FINDING_EVIDENCE_TIER = "single-file-static" as const satisfies FindingEvidenceTier;

/** Longest literal in each tuple. */
export const FINDING_CONFIDENCE_MAX_LENGTH = 6;
export const FINDING_EVIDENCE_TIER_MAX_LENGTH = 18;

/** Closed review-confidence tier vocabulary (`high` >= 80, `medium` >= 60, else `low`). */
export const REVIEW_CONFIDENCE_TIERS = ["high", "medium", "low"] as const;
export type ReviewConfidenceTier = (typeof REVIEW_CONFIDENCE_TIERS)[number];
export const REVIEW_CONFIDENCE_HIGH_MIN_PCT = 80;
export const REVIEW_CONFIDENCE_MEDIUM_MIN_PCT = 60;

/** Four fixed ASCII delivery-dimension keys (SQLite json_extract friendly). */
export const DELIVERY_DIMENSION_KEYS = [
  "correctness",
  "security_contracts",
  "spec_alignment",
  "verification_hygiene",
] as const;
export type DeliveryDimensionKey = (typeof DELIVERY_DIMENSION_KEYS)[number];

export const DELIVERY_DIMENSION_BASE_WEIGHTS: Readonly<Record<DeliveryDimensionKey, number>> = Object.freeze({
  correctness: 45,
  security_contracts: 25,
  spec_alignment: 15,
  verification_hygiene: 15,
});

/** Closed delivery-factor code vocabulary in canonical attribution order. */
export const DELIVERY_FACTOR_CODES = [
  "must-fix-finding",
  "should-fix-finding",
  "may-fix-finding",
  "nit-finding",
  "revalidation-leftover",
  "unmet-ac-unsafe",
  "unmet-ac-safe",
  "unmet-ac-non-code",
  "ci-failing",
  "ci-pending",
  "ci-missing",
  "oversized-change",
  "large-change",
  "test-defect",
] as const;
export type DeliveryFactorCode = (typeof DELIVERY_FACTOR_CODES)[number];

export const REVIEW_CONFIDENCE_FACTOR_KEYS = ["coverage", "depth", "verification", "spec"] as const;
export type ReviewConfidenceFactorKey = (typeof REVIEW_CONFIDENCE_FACTOR_KEYS)[number];
export const REVIEW_CONFIDENCE_WEIGHTS: Readonly<Record<ReviewConfidenceFactorKey, number>> = Object.freeze({
  coverage: 40,
  depth: 30,
  verification: 20,
  spec: 10,
});

/** Canonical depth vocabulary (`default` is the standard-depth member). */
export const REVIEW_DEPTH_LEVELS = ["quick", "default", "deep"] as const;
export type ReviewDepthLevel = (typeof REVIEW_DEPTH_LEVELS)[number];
/** Input type accepting the legacy prose alias `standard`; canonical value is `default`. */
export type ReviewDepthInput = ReviewDepthLevel | "standard";

export const REVIEW_EMPIRICAL_SIGNALS = [
  "executed-pass",
  "ci-pass",
  "static-only",
  "ci-fail",
  "executed-fail",
] as const;
export type ReviewEmpiricalSignal = (typeof REVIEW_EMPIRICAL_SIGNALS)[number];

/** Closed confidence-cap code vocabulary in canonical evaluation order. */
export const SCORING_V2_CAP_CODES = [
  "incomplete-verdict",
  "partial-seat-coverage",
  "truncated-scopes",
  "context-incomplete",
  "quick-depth",
  "high-risk-unverified",
] as const;
export type ScoringV2CapCode = (typeof SCORING_V2_CAP_CODES)[number];
export const SCORING_V2_CAPS_MAX_ITEMS = SCORING_V2_CAP_CODES.length;

export const CALIBRATION_STATUSES = ["beta", "calibrated"] as const;
export type CalibrationStatus = (typeof CALIBRATION_STATUSES)[number];

export const SCORING_V2_CALIBRATION_STATUS: CalibrationStatus = "beta";
export const SCORING_V2_SCORE_VERSION = "scoring-v2.0-beta.4";
// see skills/mstar-audit/references/pr-review.md - cumulative released delivery-capped score versions (append on future bumps).
const DELIVERY_CAPPED_SCORE_VERSIONS: readonly string[] = [
  "scoring-v2.0-beta.3",
  "scoring-v2.0-beta.4",
];
export const SCORE_VERSION_MAX_LENGTH = 32;

/** Integer permille multipliers for finding evidence tiers. */
export const EVIDENCE_TIER_MULTIPLIER_PERMILLE: Readonly<Record<FindingEvidenceTier, number>> = Object.freeze({
  executed: 1000,
  "cross-file-trace": 950,
  "single-file-static": 900,
});

/** Integer permille multipliers for finding confidence levels. */
export const FINDING_CONFIDENCE_MULTIPLIER_PERMILLE: Readonly<Record<FindingConfidence, number>> = Object.freeze({
  high: 1000,
  medium: 850,
  low: 650,
});

/** Closed nested key sets for cross-repo parity checks. */
export const ENVELOPE_CONFIDENCE_KEYS = ["pct", "tier"] as const;
export const DIMENSION_DETAIL_KEYS = ["applicable", "weight", "score", "factors"] as const;

/** One unreviewed seat entry on the coverage wire. */
export type ReviewSeatUnreviewedInput = {
  seat: string;
  scope: readonly string[];
  reason: string;
};

/** Structural match to the Inspector review coverage payload. */
export type ReviewSeatCoverage = {
  seatsTotal: number;
  seatsCompleted: number;
  stoppedReason: "cap" | "failed" | null;
  unreviewed: readonly ReviewSeatUnreviewedInput[];
};

export type MstarReviewConfidence = {
  pct: number;
  tier: ReviewConfidenceTier;
};

export type DeliveryDimensionDetail = {
  applicable: boolean;
  weight: number;
  score: number | null;
  factors: DeliveryFactorCode[];
};

export type DeliveryDimensionsBreakdown = {
  correctness: DeliveryDimensionDetail;
  security_contracts: DeliveryDimensionDetail;
  spec_alignment: DeliveryDimensionDetail;
  verification_hygiene: DeliveryDimensionDetail;
};

export type DeliveryScoreFactor = {
  dimension: DeliveryDimensionKey;
  code: DeliveryFactorCode;
  points: number;
  count: number;
};

/** Signals accepted by both Axis 1 and Axis 2. Every field optional so `{}` is valid. */
export type ScoringV2Signals = {
  coverage?: ReviewSeatCoverage | null;
  reviewLevel?: ReviewDepthInput;
  truncatedScopes?: readonly string[];
  contextIncomplete?: boolean;
  diffBasisReadable?: boolean;
  ciStatus?: "green" | "failing" | "pending" | "none";
  empirical?: ReviewEmpiricalSignal;
  hasSpec?: boolean;
  sensitiveSurface?: boolean;
  changedPaths?: readonly string[];
  hasExecutableChanges?: boolean;
  securitySeatIncluded?: boolean;
  revalidationClosed?: boolean;
  revalidationLeftovers?: number;
  isMechanicalOrDocs?: boolean;
  highRiskUnverified?: boolean;
  verdict?: PrVerdict;
  incomplete?: PrIncomplete;
  unmetAc?: PrTallyInput["unmetAc"];
  changeSize?: { changedLines: number; largestTouchedFileTotal?: number };
};

export type DeliveryScoreFindingInput = {
  mergeClass: MergeClass;
  category?: string;
  confidence?: FindingConfidence;
  evidence_tier?: FindingEvidenceTier;
  file_path?: string | null;
  title?: string;
};

export type ComputeDeliveryScoreInput = ScoringV2Signals & {
  findings: readonly DeliveryScoreFindingInput[];
};

export type DeliveryScoreResult = {
  scorePct: number;
  weightedMeanScore: number;
  minActiveDimScore: number;
  dilutionGuardApplied: boolean;
  band: PrScoreBand;
  dimensions: DeliveryDimensionsBreakdown;
  factors: DeliveryScoreFactor[];
  caps: ScoringV2CapCode[];
  calibration_status: CalibrationStatus;
  scoreVersion: string;
};

export type ComputeReviewConfidenceInput = ScoringV2Signals;

export type ReviewConfidenceFactor = {
  factor: ReviewConfidenceFactorKey;
  weight: number;
  score: number;
};

export type ReviewConfidenceResult = {
  pct: number;
  tier: ReviewConfidenceTier;
  rawPct: number;
  factors: ReviewConfidenceFactor[];
  caps: ScoringV2CapCode[];
  calibration_status: CalibrationStatus;
  scoreVersion: string;
};

export const CHECK_MIN_CONFIDENCE_MIN = 0;
export const CHECK_MIN_CONFIDENCE_MAX = 100;

/** Integer 0..100 guard shared by gate evaluation and write faces. */
export function isCheckMinConfidenceValue(value: unknown): value is number {
  return (
    typeof value === "number" &&
    Number.isInteger(value) &&
    value >= CHECK_MIN_CONFIDENCE_MIN &&
    value <= CHECK_MIN_CONFIDENCE_MAX
  );
}

export type ReviewGateLike = {
  minScore: number;
  passVerdicts: readonly string[];
  minConfidence?: number | null;
};

export type PublishedReviewConfidence = {
  pct: number;
  tier: ReviewConfidenceTier;
};

export type PublishedReviewLike = {
  verdict: string;
  scorePct: number | null;
  confidence?: PublishedReviewConfidence | null;
};

export type ReviewGateDecision = {
  pass: boolean;
  reasons: string[];
  confidenceNote: string;
};

// see skills/mstar-audit/references/pr-review.md - Local pure vocabulary mirrors (keep this module independent of prreview.ts at runtime).
const MERGE_CLASSES_LOCAL: readonly string[] = ["must-fix", "should-fix", "may-fix", "nit"];
const PR_VERDICTS_LOCAL: readonly string[] = ["ship it", "needs fixes", "blocked", "incomplete"];
const PR_SCORE_BANDS_LOCAL: readonly string[] = ["mergeable", "good", "pass", "fail"];
const UNMET_AC_SURFACES_LOCAL: readonly string[] = ["implementation", "tests", "docs"];
const CI_STATUSES_LOCAL: readonly string[] = ["green", "failing", "pending", "none"];
const CATEGORY_ALIASES_LOCAL: Readonly<Record<string, string>> = {
  bugs: "bug",
  correctness: "bug",
  sec: "security",
  performance: "perf",
  test: "tests",
  coverage: "tests",
  debt: "tech-debt",
  tech_debt: "tech-debt",
  dep: "migration",
  deps: "migration",
  dependency: "migration",
  dependencies: "migration",
  doc: "docs",
  documentation: "docs",
};
const PR_REVIEW_CATEGORIES_LOCAL: readonly string[] = [
  "bug",
  "security",
  "perf",
  "tests",
  "tech-debt",
  "migration",
  "dx",
  "docs",
];

const SENSITIVE_SURFACE_TOKENS: Readonly<Record<string, true>> = Object.freeze({
  security: true,
  auth: true,
  authentication: true,
  authorization: true,
  authenticate: true,
  authorize: true,
  authenticator: true,
  store: true,
  schema: true,
  hook: true,
  contract: true,
  migration: true,
  webhook: true,
  crypto: true,
  billing: true,
  secret: true,
  sql: true,
  sqlite: true,
  middleware: true,
});

const TRUNCATED_SCOPE_HEAD_RE =
  /^(?:\(\s*none\s*\)|none|n\/?a|nil|null|not\s+applicable|not\s+truncated|nothing(?:\s+(?:was\s+)?(?:truncated|skipped|unread))?|(?:no|zero)\s+(?:(?:truncated|omitted|unscanned)\s+(?:scopes?|files?)(?:\s+reported)?|(?:scopes?|files?)\s+(?:were\s+)?(?:truncated|skipped|unread|omitted|unscanned)|truncation(?:\s+(?:occurred|reported|detected|in\s+this\s+review))?)|no\s+broad\s+cross-file\s+dependency\s+tracing(?:\s+(?:performed|beyond\s+changed\s+files|across\s+repos))?|all\s+(?:changed\s+)?(?:files?|scopes?)\s+(?:were\s+)?(?:read|reviewed)(?:\s+in\s+full)?|full\s+diff\s+(?:was\s+)?(?:read|reviewed)|diff\s+fully\s+(?:read|reviewed))/i;

const TRUNCATED_SCOPE_BENIGN_TAIL_RE =
  /^(?:\s*\(\s*full\s+diff\s+(?:read|reviewed)\s*\)|\s*[:;\u2014-]\s+(?:all\s+(?:changed\s+)?(?:files?|scopes?)\s+(?:were\s+)?(?:read|reviewed)(?:\s+in\s+full)?|full\s+diff\s+(?:was\s+)?(?:read|reviewed)|diff\s+fully\s+(?:read|reviewed)|no\s+(?:truncated\s+scopes?|truncation)))?[.!]*$/i;

const TRUNCATED_SCOPE_PATH_OR_EXCEPT_RE =
  /[/*]|\b(?:except|but|however)\b|\b[A-Za-z0-9_-]+\.(?:ts|tsx|js|jsx|mjs|cjs|py|go|rs|java|rb|sql|json|yaml|yml|md)\b/i;
const BAND_MERGEABLE_MIN = 90;
const BAND_GOOD_MIN = 80;
const BAND_PASS_MIN = 60;
const MILLION = 1_000_000;
const ROUND_HALF_UP = 100_500_000;

const DIMENSION_LABELS: Readonly<Record<DeliveryDimensionKey, string>> = Object.freeze({
  correctness: "Correctness",
  security_contracts: "Security & contracts",
  spec_alignment: "Spec alignment",
  verification_hygiene: "Verification & hygiene",
});

const FACTOR_LABELS: Readonly<Record<DeliveryFactorCode, string>> = Object.freeze({
  "must-fix-finding": "must-fix items",
  "should-fix-finding": "should-fix items",
  "may-fix-finding": "may-fix items",
  "nit-finding": "nit items",
  "revalidation-leftover": "open review items",
  "unmet-ac-unsafe": "unsafe open requirements",
  "unmet-ac-safe": "open requirements",
  "unmet-ac-non-code": "unmet test/doc requirements",
  "ci-failing": "checks failed",
  "ci-pending": "checks pending",
  "ci-missing": "checks not reported",
  "oversized-change": "large unsplit change",
  "large-change": "large change",
  "test-defect": "test defects",
});

const CAP_LABELS: Readonly<Record<ScoringV2CapCode, string>> = Object.freeze({
  "incomplete-verdict": "stopped early",
  "partial-seat-coverage": "some seats unfinished",
  "truncated-scopes": "diff partly read",
  "context-incomplete": "context incomplete",
  "quick-depth": "quick depth",
  "high-risk-unverified": "high-risk areas unverified",
});

const CAP_CEILINGS: Readonly<Record<ScoringV2CapCode, number>> = Object.freeze({
  "incomplete-verdict": 40,
  "partial-seat-coverage": 65,
  "truncated-scopes": 65,
  "context-incomplete": 65,
  "quick-depth": 65,
  "high-risk-unverified": 79,
});

/** see skills/mstar-audit/references/pr-review.md - Soft delivery-score ceilings by review-sufficiency cap. */
export const DELIVERY_SUFFICIENCY_CAP_CEILINGS: Readonly<Record<ScoringV2CapCode, number>> = Object.freeze({
  "incomplete-verdict": 80,
  "partial-seat-coverage": 85,
  "truncated-scopes": 85,
  "context-incomplete": 85,
  "quick-depth": 85,
  "high-risk-unverified": 80,
});

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}
function isSensitiveSurfaceToken(token: string): boolean {
  if (Object.hasOwn(SENSITIVE_SURFACE_TOKENS, token)) return true;
  return token.endsWith("s") && Object.hasOwn(SENSITIVE_SURFACE_TOKENS, token.slice(0, -1));
}

function isSensitiveSurfaceText(text: string): boolean {
  for (const word of text.split(/[^A-Za-z]+/)) {
    if (word.length === 0) continue;
    const parts = word
      .replace(/([A-Z]+)([A-Z][a-z])/g, "$1 $2")
      .replace(/([a-z0-9])([A-Z])/g, "$1 $2")
      .split(" ");
    if (parts.some((part) => isSensitiveSurfaceToken(part.toLowerCase()))) return true;
  }
  return false;
}

/** see skills/mstar-audit/references/pr-review.md - Drop explicit negative disclaimers so only genuinely unread scopes trigger truncated-scopes caps. */
export function filterTruncatedScopes(scopes: readonly string[]): string[] {
  return scopes
    .map((entry) => entry.trim())
    .filter((entry) => {
      if (entry === "") return false;
      if (/^n\/a[.!]*$/i.test(entry)) return false;
      if (TRUNCATED_SCOPE_PATH_OR_EXCEPT_RE.test(entry)) return true;
      const match = TRUNCATED_SCOPE_HEAD_RE.exec(entry);
      if (match === null) return true;
      return !TRUNCATED_SCOPE_BENIGN_TAIL_RE.test(entry.slice(match[0].length));
    });
}

/** see skills/mstar-audit/references/pr-review.md - Check whether any changed path touches a sensitive surface token. */
export function hasSensitiveChangedPath(changedPaths: readonly string[]): boolean {
  return changedPaths.some((path) => isSensitiveSurfaceText(path));
}

/** see skills/mstar-audit/references/pr-review.md - Resolve sensitive-surface applicability: explicit boolean > changedPaths > findings fallback (only when both are omitted). */
export function resolveSensitiveSurface(
  signals: { sensitiveSurface?: boolean; changedPaths?: readonly string[] },
  findings: readonly { category?: string; file_path?: string | null; title?: string }[] = [],
): boolean {
  if (signals.sensitiveSurface !== undefined) return signals.sensitiveSurface;
  if (signals.changedPaths !== undefined) return hasSensitiveChangedPath(signals.changedPaths);
  return findings.some(isSecurityContractFinding);
}

/** see skills/mstar-audit/references/pr-review.md - Sensitive-surface findings share one token-aware predicate across delivery scoring and envelope synthesis. */
export function isSecurityContractFinding(finding: {
  category?: string;
  file_path?: string | null;
  title?: string;
}): boolean {
  if (finding.category === "security" || finding.category === "migration") return true;
  if (typeof finding.file_path === "string" && isSensitiveSurfaceText(finding.file_path)) return true;
  return typeof finding.title === "string" && isSensitiveSurfaceText(finding.title);
}


function clampScore(value: number): number {
  return value < 0 ? 0 : value > 100 ? 100 : value;
}

function scoreBandLocal(scorePct: number): PrScoreBand {
  if (scorePct >= BAND_MERGEABLE_MIN) return "mergeable";
  if (scorePct >= BAND_GOOD_MIN) return "good";
  if (scorePct >= BAND_PASS_MIN) return "pass";
  return "fail";
}

function normalizeCategoryLocal(raw: string): string | undefined {
  const normalized = raw.trim().toLowerCase();
  if (PR_REVIEW_CATEGORIES_LOCAL.includes(normalized)) return normalized;
  return Object.hasOwn(CATEGORY_ALIASES_LOCAL, normalized)
    ? CATEGORY_ALIASES_LOCAL[normalized]
    : undefined;
}

function assertBoolean(value: unknown, name: string, caller: string): void {
  if (value !== undefined && typeof value !== "boolean") {
    throw new TypeError(`${caller}: ${name} must be a boolean when present - got ${JSON.stringify(value)}`);
  }
}

function assertValidDepth(value: unknown, caller: string): ReviewDepthLevel {
  if (value === undefined || value === null) return "default";
  if (value === "standard") return "default";
  if (typeof value === "string" && (REVIEW_DEPTH_LEVELS as readonly string[]).includes(value)) {
    return value as ReviewDepthLevel;
  }
  throw new TypeError(
    `${caller}: reviewLevel must be one of ${REVIEW_DEPTH_LEVELS.join(" | ")} (or alias "standard") when present - got ${JSON.stringify(value)}`,
  );
}

function assertValidIncomplete(value: unknown, caller: string): void {
  if (value === undefined) return;
  if (!isPlainObject(value)) {
    throw new TypeError(`${caller}: incomplete must be an object with reason and unscanned - got ${JSON.stringify(value)}`);
  }
  if (typeof value.reason !== "string" || value.reason.trim() === "" || /[\r\n]/.test(value.reason)) {
    throw new TypeError(
      `${caller}: incomplete.reason must be a non-empty single-line string - got ${JSON.stringify(value.reason)}`,
    );
  }
  if (
    !Array.isArray(value.unscanned) ||
    !value.unscanned.every(
      (entry) => typeof entry === "string" && entry.trim() !== "" && !/[\r\n]/.test(entry),
    )
  ) {
    throw new TypeError(
      `${caller}: incomplete.unscanned must be an array of single-line non-empty strings - got ${JSON.stringify(value.unscanned)}`,
    );
  }
}

function assertValidUnmetAc(entries: unknown, caller: string): void {
  if (entries === undefined) return;
  if (!Array.isArray(entries)) {
    throw new TypeError(`${caller}: unmetAc must be an array when present - got ${JSON.stringify(entries)}`);
  }
  for (let index = 0; index < entries.length; index += 1) {
    const entry = entries[index];
    if (!isPlainObject(entry)) {
      throw new TypeError(
        `${caller}: unmetAc[${index}] must be an object with a boolean unsafeToShip and an optional surface of ` +
          `${UNMET_AC_SURFACES_LOCAL.join(" | ")} - got ${JSON.stringify(entry)}`,
      );
    }
    if (typeof entry.unsafeToShip !== "boolean") {
      throw new TypeError(
        `${caller}: unmetAc[${index}].unsafeToShip must be a boolean - got ${JSON.stringify(entry.unsafeToShip)}`,
      );
    }
    if (entry.surface !== undefined && !UNMET_AC_SURFACES_LOCAL.includes(entry.surface as string)) {
      throw new TypeError(
        `${caller}: unmetAc[${index}].surface must be one of ${UNMET_AC_SURFACES_LOCAL.join(" | ")} when present - ` +
          `got ${JSON.stringify(entry.surface)}`,
      );
    }
  }
}

function assertValidSignals(input: unknown, caller: string): Record<string, unknown> {
  if (!isPlainObject(input)) {
    throw new TypeError(`${caller}: input must be an object - got ${JSON.stringify(input)}`);
  }
  if (input.coverage !== undefined && input.coverage !== null && !isReviewSeatCoverage(input.coverage)) {
    throw new TypeError(
      `${caller}: coverage must match { seatsTotal, seatsCompleted, stoppedReason, unreviewed[{ seat, scope, reason }] } when present - got ${JSON.stringify(input.coverage)}`,
    );
  }
  assertValidDepth(input.reviewLevel, caller);
  if (input.truncatedScopes !== undefined) {
    if (
      !Array.isArray(input.truncatedScopes) ||
      !input.truncatedScopes.every(
        (entry) => typeof entry === "string" && entry.trim() !== "" && !/[\r\n]/.test(entry),
      )
    ) {
      throw new TypeError(
        `${caller}: truncatedScopes must be an array of single-line non-empty strings when present - got ${JSON.stringify(input.truncatedScopes)}`,
      );
    }
  }
  assertBoolean(input.contextIncomplete, "contextIncomplete", caller);
  assertBoolean(input.diffBasisReadable, "diffBasisReadable", caller);
  if (input.ciStatus !== undefined && !CI_STATUSES_LOCAL.includes(input.ciStatus as string)) {
    throw new TypeError(
      `${caller}: ciStatus must be one of ${CI_STATUSES_LOCAL.join(" | ")} when present - got ${JSON.stringify(input.ciStatus)}`,
    );
  }
  if (input.empirical !== undefined && !(REVIEW_EMPIRICAL_SIGNALS as readonly string[]).includes(input.empirical as string)) {
    throw new TypeError(
      `${caller}: empirical must be one of ${REVIEW_EMPIRICAL_SIGNALS.join(" | ")} when present - got ${JSON.stringify(input.empirical)}`,
    );
  }
  assertBoolean(input.hasSpec, "hasSpec", caller);
  assertBoolean(input.sensitiveSurface, "sensitiveSurface", caller);
  if (input.changedPaths !== undefined) {
    if (
      !Array.isArray(input.changedPaths) ||
      !input.changedPaths.every(
        (entry) => typeof entry === "string" && entry.trim() !== "" && !/[\r\n]/.test(entry),
      )
    ) {
      throw new TypeError(
        `${caller}: changedPaths must be an array of single-line non-empty strings when present - got ${JSON.stringify(input.changedPaths)}`,
      );
    }
  }
  assertBoolean(input.hasExecutableChanges, "hasExecutableChanges", caller);
  assertBoolean(input.securitySeatIncluded, "securitySeatIncluded", caller);
  assertBoolean(input.revalidationClosed, "revalidationClosed", caller);
  assertBoolean(input.isMechanicalOrDocs, "isMechanicalOrDocs", caller);
  assertBoolean(input.highRiskUnverified, "highRiskUnverified", caller);
  if (
    input.revalidationLeftovers !== undefined &&
    (typeof input.revalidationLeftovers !== "number" ||
      !Number.isInteger(input.revalidationLeftovers) ||
      input.revalidationLeftovers < 0)
  ) {
    throw new TypeError(
      `${caller}: revalidationLeftovers must be a non-negative integer when present - got ${JSON.stringify(input.revalidationLeftovers)}`,
    );
  }
  if (input.verdict !== undefined && !PR_VERDICTS_LOCAL.includes(input.verdict as string)) {
    throw new TypeError(
      `${caller}: verdict must be one of ${PR_VERDICTS_LOCAL.join(" | ")} when present - got ${JSON.stringify(input.verdict)}`,
    );
  }
  assertValidIncomplete(input.incomplete, caller);
  assertValidUnmetAc(input.unmetAc, caller);
  return input;
}

/** see skills/mstar-audit/references/pr-review.md - Validate closed 4-key seat coverage with array scopes. */
export function isReviewSeatCoverage(value: unknown): value is ReviewSeatCoverage {
  if (!isPlainObject(value)) return false;
  const keys = Object.keys(value);
  if (keys.length !== 4) return false;
  for (const key of ["seatsTotal", "seatsCompleted", "stoppedReason", "unreviewed"]) {
    if (!Object.hasOwn(value, key)) return false;
  }
  const { seatsTotal, seatsCompleted, stoppedReason, unreviewed } = value;
  if (typeof seatsTotal !== "number" || !Number.isSafeInteger(seatsTotal) || seatsTotal < 1) return false;
  if (
    typeof seatsCompleted !== "number" ||
    !Number.isSafeInteger(seatsCompleted) ||
    seatsCompleted < 0 ||
    seatsCompleted > seatsTotal
  ) {
    return false;
  }
  if (stoppedReason !== null && stoppedReason !== "cap" && stoppedReason !== "failed") return false;
  if (!Array.isArray(unreviewed)) return false;
  for (const entry of unreviewed) {
    if (!isPlainObject(entry)) return false;
    const entryKeys = Object.keys(entry);
    if (entryKeys.length !== 3) return false;
    if (!Object.hasOwn(entry, "seat") || !Object.hasOwn(entry, "scope") || !Object.hasOwn(entry, "reason")) return false;
    if (typeof entry.seat !== "string" || entry.seat.trim() === "") return false;
    if (typeof entry.reason !== "string" || entry.reason.trim() === "") return false;
    if (
      !Array.isArray(entry.scope) ||
      !entry.scope.every((item) => typeof item === "string" && item.trim() !== "")
    ) {
      return false;
    }
  }
  return true;
}

/** see skills/mstar-audit/references/pr-review.md - Depth normalization with the legacy `standard` alias. */
export function normalizeReviewDepth(value: unknown): ReviewDepthLevel {
  return assertValidDepth(value, "normalizeReviewDepth");
}

/** see skills/mstar-audit/references/pr-review.md - Coherent confidence tier for an integer percentage. */
export function confidenceTierForPct(pct: number): ReviewConfidenceTier {
  if (typeof pct !== "number" || !Number.isInteger(pct) || pct < 0 || pct > 100) {
    throw new TypeError(`confidenceTierForPct: pct must be an integer in [0, 100] - got ${JSON.stringify(pct)}`);
  }
  if (pct >= REVIEW_CONFIDENCE_HIGH_MIN_PCT) return "high";
  if (pct >= REVIEW_CONFIDENCE_MEDIUM_MIN_PCT) return "medium";
  return "low";
}

function classBaseDeduction(mergeClass: MergeClass, nth: number): number {
  if (mergeClass === "must-fix") return nth === 1 ? 45 : 15;
  if (mergeClass === "should-fix") return Math.max(12 - 3 * (nth - 1), 2);
  if (mergeClass === "may-fix") return Math.max(6 - 2 * (nth - 1), 1);
  return nth === 1 ? 2 : 1;
}

function classCapNumerator(mergeClass: MergeClass): number {
  if (mergeClass === "may-fix") return 15 * MILLION;
  if (mergeClass === "nit") return 8 * MILLION;
  return Number.POSITIVE_INFINITY;
}

type NormalizedFinding = {
  mergeClass: MergeClass;
  category: string | undefined;
  evidenceTier: FindingEvidenceTier;
  confidence: FindingConfidence;
  file_path: string;
  title: string;
};

type WeightedClassBucket = { count: number; numerator: number; points: number };

type WeightedOutcome = {
  totalNumerator: number;
  byClass: Record<MergeClass, WeightedClassBucket>;
};

function weightedDeductions(findings: readonly NormalizedFinding[]): WeightedOutcome {
  const groupedByClass: Record<MergeClass, NormalizedFinding[]> = {
    "must-fix": [],
    "should-fix": [],
    "may-fix": [],
    nit: [],
  };
  for (const finding of findings) {
    groupedByClass[finding.mergeClass].push(finding);
  }
  const rawByClass: Record<MergeClass, number> = { "must-fix": 0, "should-fix": 0, "may-fix": 0, nit: 0 };
  const countByClass: Record<MergeClass, number> = { "must-fix": 0, "should-fix": 0, "may-fix": 0, nit: 0 };
  for (const mergeClass of MERGE_CLASSES_LOCAL as readonly MergeClass[]) {
    // see skills/mstar-audit/references/pr-review.md - strongest findings take the largest early-class deduction, independent of input order.
    const sorted = groupedByClass[mergeClass].sort(
      (a, b) =>
        EVIDENCE_TIER_MULTIPLIER_PERMILLE[b.evidenceTier] * FINDING_CONFIDENCE_MULTIPLIER_PERMILLE[b.confidence] -
        EVIDENCE_TIER_MULTIPLIER_PERMILLE[a.evidenceTier] * FINDING_CONFIDENCE_MULTIPLIER_PERMILLE[a.confidence],
    );
    let nth = 0;
    for (const finding of sorted) {
      nth += 1;
      countByClass[mergeClass] += 1;
      const base = classBaseDeduction(mergeClass, nth);
      rawByClass[mergeClass] +=
        base *
        EVIDENCE_TIER_MULTIPLIER_PERMILLE[finding.evidenceTier] *
        FINDING_CONFIDENCE_MULTIPLIER_PERMILLE[finding.confidence];
    }
  }
  let totalNumerator = 0;
  const byClass = {} as Record<MergeClass, WeightedClassBucket>;
  for (const mergeClass of MERGE_CLASSES_LOCAL as readonly MergeClass[]) {
    const capped = Math.min(rawByClass[mergeClass], classCapNumerator(mergeClass));
    const points = capped > 0 ? Math.max(1, Math.round(capped / MILLION)) : 0;
    byClass[mergeClass] = { count: countByClass[mergeClass], numerator: capped, points };
    totalNumerator += capped;
  }
  return { totalNumerator, byClass };
}

function pushClassFactors(
  dimension: DeliveryDimensionKey,
  outcome: WeightedOutcome,
  factors: DeliveryScoreFactor[],
): void {
  const codeByClass: Readonly<Record<MergeClass, DeliveryFactorCode>> = {
    "must-fix": "must-fix-finding",
    "should-fix": "should-fix-finding",
    "may-fix": "may-fix-finding",
    nit: "nit-finding",
  };
  for (const mergeClass of MERGE_CLASSES_LOCAL as readonly MergeClass[]) {
    const bucket = outcome.byClass[mergeClass];
    if (bucket.count > 0 && bucket.points > 0) {
      factors.push({ dimension, code: codeByClass[mergeClass], points: bucket.points, count: bucket.count });
    }
  }
}

function dimensionScoreFromNumerator(numerator: number): number {
  return clampScore(Math.floor((ROUND_HALF_UP - numerator) / MILLION));
}

function effectiveCi(signals: Record<string, unknown>): "green" | "failing" | "pending" | "none" {
  if (signals.ciStatus !== undefined) return signals.ciStatus as "green" | "failing" | "pending" | "none";
  const empirical = signals.empirical as ReviewEmpiricalSignal | undefined;
  if (empirical === "ci-fail" || empirical === "executed-fail") return "failing";
  if (empirical === "ci-pass" || empirical === "executed-pass") return "green";
  return "none";
}

function verifyScoreFromSignals(signals: Record<string, unknown>): number {
  const ci = effectiveCi(signals);
  let verifyScore = 40;
  if (ci === "green") verifyScore += 30;
  if ((signals.revalidationClosed as boolean | undefined) === true) verifyScore += 30;
  return Math.min(100, verifyScore);
}

/** see skills/mstar-audit/references/pr-review.md - Trigger high-risk-unverified on explicit flag, or sensitive surface with unverified state plus failing CI or security findings. */
export function resolveHighRiskUnverified(
  signals: {
    highRiskUnverified?: boolean;
    ciStatus?: "green" | "failing" | "pending" | "none";
    empirical?: ReviewEmpiricalSignal;
    revalidationClosed?: boolean;
  },
  sensitiveResolved: boolean,
  findings: readonly { category?: string; file_path?: string | null; title?: string }[] = [],
): boolean {
  if (signals.highRiskUnverified !== undefined) return signals.highRiskUnverified;
  const record = signals as Record<string, unknown>;
  if (!sensitiveResolved || verifyScoreFromSignals(record) >= 70) return false;
  return effectiveCi(record) === "failing" || findings.some(isSecurityContractFinding);
}

function activeSufficiencyCaps(
  signals: Record<string, unknown>,
  sensitiveResolved: boolean,
  findings: readonly { category?: string; file_path?: string | null; title?: string }[] = [],
): ScoringV2CapCode[] {
  const diffBasis = (signals.diffBasisReadable as boolean | undefined) ?? true;
  const coverage = (signals.coverage ?? null) as ReviewSeatCoverage | null;
  const truncatedScopes = filterTruncatedScopes((signals.truncatedScopes ?? []) as readonly string[]);
  const contextIncomplete = (signals.contextIncomplete as boolean | undefined) === true;
  const incomplete = signals.incomplete as PrIncomplete | undefined;
  const verdict = signals.verdict as PrVerdict | undefined;
  const depth = assertValidDepth(signals.reviewLevel, "activeSufficiencyCaps");
  const activeCaps = new Set<ScoringV2CapCode>();
  if (verdict === "incomplete" || incomplete !== undefined || !diffBasis) activeCaps.add("incomplete-verdict");
  if (
    coverage !== null &&
    (coverage.seatsCompleted < coverage.seatsTotal ||
      coverage.stoppedReason !== null ||
      coverage.unreviewed.length > 0)
  ) {
    activeCaps.add("partial-seat-coverage");
  }
  if (truncatedScopes.length > 0) activeCaps.add("truncated-scopes");
  if (contextIncomplete) activeCaps.add("context-incomplete");
  if (depth === "quick") activeCaps.add("quick-depth");
  if (resolveHighRiskUnverified(signals as ComputeReviewConfidenceInput, sensitiveResolved, findings)) {
    activeCaps.add("high-risk-unverified");
  }
  return SCORING_V2_CAP_CODES.filter((code) => activeCaps.has(code));
}

function normalizeFindingInputs(rawFindings: unknown, caller: string): NormalizedFinding[] {
  if (!Array.isArray(rawFindings)) {
    throw new TypeError(`${caller}: findings must be an array - got ${JSON.stringify(rawFindings)}`);
  }
  const normalized: NormalizedFinding[] = [];
  for (let index = 0; index < rawFindings.length; index += 1) {
    const entry = rawFindings[index];
    if (!isPlainObject(entry)) {
      throw new TypeError(`${caller}: findings[${index}] must be an object - got ${JSON.stringify(entry)}`);
    }
    const mergeClass = entry.mergeClass;
    if (typeof mergeClass !== "string" || !MERGE_CLASSES_LOCAL.includes(mergeClass)) {
      throw new TypeError(
        `${caller}: findings[${index}].mergeClass must be one of ${MERGE_CLASSES_LOCAL.join(" | ")} - got ${JSON.stringify(mergeClass)}`,
      );
    }
    if (entry.category !== undefined && typeof entry.category !== "string") {
      throw new TypeError(
        `${caller}: findings[${index}].category must be a string when present - got ${JSON.stringify(entry.category)}`,
      );
    }
    const confidence = entry.confidence === undefined ? DEFAULT_FINDING_CONFIDENCE : entry.confidence;
    if (typeof confidence !== "string" || !(FINDING_CONFIDENCES as readonly string[]).includes(confidence)) {
      throw new TypeError(
        `${caller}: findings[${index}].confidence must be one of ${FINDING_CONFIDENCES.join(" | ")} when present - got ${JSON.stringify(entry.confidence)}`,
      );
    }
    const evidenceTier = entry.evidence_tier === undefined ? DEFAULT_FINDING_EVIDENCE_TIER : entry.evidence_tier;
    if (typeof evidenceTier !== "string" || !(FINDING_EVIDENCE_TIERS as readonly string[]).includes(evidenceTier)) {
      throw new TypeError(
        `${caller}: findings[${index}].evidence_tier must be one of ${FINDING_EVIDENCE_TIERS.join(" | ")} when present - got ${JSON.stringify(entry.evidence_tier)}`,
      );
    }
    if (entry.file_path !== undefined && entry.file_path !== null && typeof entry.file_path !== "string") {
      throw new TypeError(
        `${caller}: findings[${index}].file_path must be a string or null when present - got ${JSON.stringify(entry.file_path)}`,
      );
    }
    if (entry.title !== undefined && typeof entry.title !== "string") {
      throw new TypeError(
        `${caller}: findings[${index}].title must be a string when present - got ${JSON.stringify(entry.title)}`,
      );
    }
    normalized.push({
      mergeClass: mergeClass as MergeClass,
      category: entry.category === undefined ? undefined : normalizeCategoryLocal(entry.category),
      evidenceTier: evidenceTier as FindingEvidenceTier,
      confidence: confidence as FindingConfidence,
      file_path: typeof entry.file_path === "string" ? entry.file_path : "",
      title: typeof entry.title === "string" ? entry.title : "",
    });
  }
  return normalized;
}

/**
 * see skills/mstar-audit/references/pr-review.md - computeDeliveryScore (Axis 1):
 * beta.4 weighted diminishing deductions, D1-D4 applicability (ci-failing only
 * penalty, changedPaths sensitive surface), and anti-dilution guard.
 */
export function computeDeliveryScore(input: ComputeDeliveryScoreInput): DeliveryScoreResult {
  const signals = assertValidSignals(input, "computeDeliveryScore");
  const findings = normalizeFindingInputs(signals.findings, "computeDeliveryScore");
  const leftovers = (signals.revalidationLeftovers as number | undefined) ?? 0;

  const sensitiveResolved = resolveSensitiveSurface(
    {
      sensitiveSurface: signals.sensitiveSurface as boolean | undefined,
      changedPaths: signals.changedPaths as readonly string[] | undefined,
    },
    findings,
  );

  const unmetEntries = (signals.unmetAc ?? []) as readonly {
    unsafeToShip: boolean;
    surface?: "implementation" | "tests" | "docs";
  }[];
  const hasSpecResolved = (signals.hasSpec as boolean | undefined) === true || unmetEntries.length > 0;
  const d4Applicable = (signals.hasExecutableChanges as boolean | undefined) ?? true;

  const factors: DeliveryScoreFactor[] = [];

  const d1Outcome = weightedDeductions(findings);
  pushClassFactors("correctness", d1Outcome, factors);
  const leftoverPoints = Math.min(6 * leftovers, 18);
  if (leftovers > 0) {
    factors.push({
      dimension: "correctness",
      code: "revalidation-leftover",
      points: leftoverPoints,
      count: leftovers,
    });
  }
  const correctness: DeliveryDimensionDetail = {
    applicable: true,
    weight: DELIVERY_DIMENSION_BASE_WEIGHTS.correctness,
    score: dimensionScoreFromNumerator(d1Outcome.totalNumerator + leftoverPoints * MILLION),
    factors: factors
      .filter((factor) => factor.dimension === "correctness")
      .map((factor) => factor.code),
  };

  let securityContracts: DeliveryDimensionDetail;
  if (!sensitiveResolved) {
    securityContracts = {
      applicable: false,
      weight: DELIVERY_DIMENSION_BASE_WEIGHTS.security_contracts,
      score: null,
      factors: [],
    };
  } else {
    const eligible = findings.filter(isSecurityContractFinding);
    const d2Outcome = weightedDeductions(eligible);
    pushClassFactors("security_contracts", d2Outcome, factors);
    securityContracts = {
      applicable: true,
      weight: DELIVERY_DIMENSION_BASE_WEIGHTS.security_contracts,
      score: eligible.length === 0 ? 100 : dimensionScoreFromNumerator(d2Outcome.totalNumerator),
      factors: factors
        .filter((factor) => factor.dimension === "security_contracts")
        .map((factor) => factor.code),
    };
  }

  let specAlignment: DeliveryDimensionDetail;
  if (!hasSpecResolved) {
    specAlignment = {
      applicable: false,
      weight: DELIVERY_DIMENSION_BASE_WEIGHTS.spec_alignment,
      score: null,
      factors: [],
    };
  } else {
    let unsafeCount = 0;
    let safeCount = 0;
    let nonCodeCount = 0;
    for (const ac of unmetEntries) {
      if (ac.surface === "tests" || ac.surface === "docs") nonCodeCount += 1;
      else if (ac.unsafeToShip) unsafeCount += 1;
      else safeCount += 1;
    }
    const penalty = unsafeCount * 25 + safeCount * 15 + nonCodeCount * 6;
    if (unsafeCount > 0) {
      factors.push({ dimension: "spec_alignment", code: "unmet-ac-unsafe", points: unsafeCount * 25, count: unsafeCount });
    }
    if (safeCount > 0) {
      factors.push({ dimension: "spec_alignment", code: "unmet-ac-safe", points: safeCount * 15, count: safeCount });
    }
    if (nonCodeCount > 0) {
      factors.push({ dimension: "spec_alignment", code: "unmet-ac-non-code", points: nonCodeCount * 6, count: nonCodeCount });
    }
    specAlignment = {
      applicable: true,
      weight: DELIVERY_DIMENSION_BASE_WEIGHTS.spec_alignment,
      score: Math.max(0, 100 - penalty),
      factors: factors
        .filter((factor) => factor.dimension === "spec_alignment")
        .map((factor) => factor.code),
    };
  }

  let verificationHygiene: DeliveryDimensionDetail;
  if (!d4Applicable) {
    verificationHygiene = {
      applicable: false,
      weight: DELIVERY_DIMENSION_BASE_WEIGHTS.verification_hygiene,
      score: null,
      factors: [],
    };
  } else {
    let penalty = 0;
    const ci = effectiveCi(signals);
    if (ci === "failing") {
      penalty += 15;
      factors.push({ dimension: "verification_hygiene", code: "ci-failing", points: 15, count: 1 });
    } else if (ci === "pending") {
      factors.push({ dimension: "verification_hygiene", code: "ci-pending", points: 0, count: 1 });
    } else if (ci === "none") {
      factors.push({ dimension: "verification_hygiene", code: "ci-missing", points: 0, count: 1 });
    }
    if (signals.changeSize !== undefined) {
      const changeSize = signals.changeSize;
      if (!isPlainObject(changeSize)) {
        throw new TypeError(
          `computeDeliveryScore: changeSize must be an object - got ${JSON.stringify(changeSize)}`,
        );
      }
      const changedLines = changeSize.changedLines;
      if (typeof changedLines !== "number" || !Number.isInteger(changedLines) || changedLines < 0) {
        throw new TypeError(
          `computeDeliveryScore: changeSize.changedLines must be a non-negative integer - got ${JSON.stringify(String(changedLines))}`,
        );
      }
      const largest = changeSize.largestTouchedFileTotal;
      if (
        largest !== undefined &&
        (typeof largest !== "number" || !Number.isInteger(largest) || largest < 0)
      ) {
        throw new TypeError(
          `computeDeliveryScore: changeSize.largestTouchedFileTotal must be a non-negative integer - got ${JSON.stringify(String(largest))}`,
        );
      }
      const mechanicalOrDocs = (signals.isMechanicalOrDocs as boolean | undefined) === true;
      if (changedLines > 1000 && !mechanicalOrDocs) {
        penalty += 10;
        factors.push({ dimension: "verification_hygiene", code: "oversized-change", points: 10, count: 1 });
      } else if (changedLines > 300) {
        penalty += 3;
        factors.push({ dimension: "verification_hygiene", code: "large-change", points: 3, count: 1 });
      }
    }
    const testDefectCount = findings.filter((finding) => finding.category === "tests").length;
    const testDefectPenalty = Math.min(testDefectCount * 8, 16);
    if (testDefectCount > 0 && testDefectPenalty > 0) {
      penalty += testDefectPenalty;
      factors.push({
        dimension: "verification_hygiene",
        code: "test-defect",
        points: testDefectPenalty,
        count: testDefectCount,
      });
    }
    verificationHygiene = {
      applicable: true,
      weight: DELIVERY_DIMENSION_BASE_WEIGHTS.verification_hygiene,
      score: Math.max(0, 100 - penalty),
      factors: factors
        .filter((factor) => factor.dimension === "verification_hygiene")
        .map((factor) => factor.code),
    };
  }

  const dimensions: DeliveryDimensionsBreakdown = {
    correctness,
    security_contracts: securityContracts,
    spec_alignment: specAlignment,
    verification_hygiene: verificationHygiene,
  };

  const activeDims = DELIVERY_DIMENSION_KEYS.filter((key) => dimensions[key].applicable);
  const activeWeight = activeDims.reduce((sum, key) => sum + dimensions[key].weight, 0);
  const weightedSum = activeDims.reduce(
    (sum, key) => sum + dimensions[key].weight * (dimensions[key].score as number),
    0,
  );
  const weightedMeanScore = Math.floor((2 * weightedSum + activeWeight) / (2 * activeWeight));
  const minActiveDimScore = Math.min(...activeDims.map((key) => dimensions[key].score as number));
  const rawScorePct = Math.min(weightedMeanScore, minActiveDimScore);
  const dilutionGuardApplied = rawScorePct < weightedMeanScore;
  const caps = activeSufficiencyCaps(signals, sensitiveResolved, findings);
  const ceiling = caps.reduce((min, code) => Math.min(min, DELIVERY_SUFFICIENCY_CAP_CEILINGS[code]), 100);
  const scorePct = Math.min(rawScorePct, ceiling);

  const orderedFactors = factors
    .slice()
    .sort(
      (left, right) =>
        DELIVERY_DIMENSION_KEYS.indexOf(left.dimension) - DELIVERY_DIMENSION_KEYS.indexOf(right.dimension) ||
        DELIVERY_FACTOR_CODES.indexOf(left.code) - DELIVERY_FACTOR_CODES.indexOf(right.code),
    );

  return {
    scorePct,
    weightedMeanScore,
    minActiveDimScore,
    dilutionGuardApplied,
    band: scoreBandLocal(scorePct),
    dimensions,
    factors: orderedFactors,
    caps,
    calibration_status: SCORING_V2_CALIBRATION_STATUS,
    scoreVersion: SCORING_V2_SCORE_VERSION,
  };
}

/**
 * see skills/mstar-audit/references/pr-review.md - computeReviewConfidence (Axis 2):
 * min-aggregated coverage, depth/verification/spec factors, six independent
 * caps in canonical order, and coherent tier.
 */
export function computeReviewConfidence(signals: ComputeReviewConfidenceInput): ReviewConfidenceResult {
  const input = assertValidSignals(signals, "computeReviewConfidence");
  const diffBasis = (input.diffBasisReadable as boolean | undefined) ?? true;
  const coverage = (input.coverage ?? null) as ReviewSeatCoverage | null;
  const truncatedScopes = filterTruncatedScopes((input.truncatedScopes ?? []) as readonly string[]);
  const contextIncomplete = (input.contextIncomplete as boolean | undefined) === true;
  const incomplete = input.incomplete as PrIncomplete | undefined;
  const verdict = input.verdict as PrVerdict | undefined;
  const depth = assertValidDepth(input.reviewLevel, "computeReviewConfidence");

  const levels: number[] = [];
  if (!diffBasis) levels.push(10);
  if (coverage !== null) {
    levels.push(coverage.seatsCompleted < coverage.seatsTotal ? 50 : 100);
  }
  if (truncatedScopes.length > 0 || contextIncomplete) levels.push(40);
  if (verdict === "incomplete" || incomplete !== undefined || !diffBasis) levels.push(10);
  const coverageScore = levels.length === 0 ? 80 : Math.min(...levels);

  let depthScore: number;
  if (depth === "quick") depthScore = 40;
  else if (depth === "default") depthScore = 75;
  else {
    const secSeat = (input.securitySeatIncluded as boolean | undefined) ?? true;
    depthScore = secSeat ? 100 : 90;
  }

  const verifyScore = verifyScoreFromSignals(input);

  const hasSpec = (input.hasSpec as boolean | undefined) === true || ((input.unmetAc as readonly unknown[] | undefined)?.length ?? 0) > 0;
  const specScore = hasSpec ? 100 : 0;
  const specWeight = hasSpec ? REVIEW_CONFIDENCE_WEIGHTS.spec : 0;
  const activeWeight =
    REVIEW_CONFIDENCE_WEIGHTS.coverage +
    REVIEW_CONFIDENCE_WEIGHTS.depth +
    REVIEW_CONFIDENCE_WEIGHTS.verification +
    specWeight;
  const weightedSum =
    REVIEW_CONFIDENCE_WEIGHTS.coverage * coverageScore +
    REVIEW_CONFIDENCE_WEIGHTS.depth * depthScore +
    REVIEW_CONFIDENCE_WEIGHTS.verification * verifyScore +
    specWeight * specScore;
  const rawPct = Math.floor((2 * weightedSum + activeWeight) / (2 * activeWeight));

  const sensitiveResolved = resolveSensitiveSurface({
    sensitiveSurface: input.sensitiveSurface as boolean | undefined,
    changedPaths: input.changedPaths as readonly string[] | undefined,
  });
  const caps = activeSufficiencyCaps(input, sensitiveResolved);
  const ceiling = caps.reduce((min, code) => Math.min(min, CAP_CEILINGS[code]), 100);
  const pct = Math.min(rawPct, ceiling);

  return {
    pct,
    tier: confidenceTierForPct(pct),
    rawPct,
    factors: [
      { factor: "coverage", weight: REVIEW_CONFIDENCE_WEIGHTS.coverage, score: coverageScore },
      { factor: "depth", weight: REVIEW_CONFIDENCE_WEIGHTS.depth, score: depthScore },
      { factor: "verification", weight: REVIEW_CONFIDENCE_WEIGHTS.verification, score: verifyScore },
      { factor: "spec", weight: specWeight, score: specScore },
    ],
    caps,
    calibration_status: SCORING_V2_CALIBRATION_STATUS,
    scoreVersion: SCORING_V2_SCORE_VERSION,
  };
}

function validPublishedConfidence(value: unknown): PublishedReviewConfidence | null {
  if (!isPlainObject(value)) return null;
  const pct = value.pct;
  const tier = value.tier;
  if (typeof pct !== "number" || !Number.isInteger(pct) || pct < 0 || pct > 100) return null;
  if (typeof tier !== "string" || !(REVIEW_CONFIDENCE_TIERS as readonly string[]).includes(tier)) return null;
  if (tier !== confidenceTierForPct(pct)) return null;
  return { pct, tier: tier as ReviewConfidenceTier };
}

/**
 * see skills/mstar-audit/references/pr-review.md - Pure review-gate evaluator:
 * verdict membership + Override Invariant hard veto + score floor + optional
 * numeric confidence floor (missing/malformed confidence fails closed).
 */
export function evaluateReviewGate(
  gate: ReviewGateLike | null | undefined,
  review: PublishedReviewLike | null,
): ReviewGateDecision {
  if (
    !isPlainObject(gate) ||
    typeof gate.minScore !== "number" ||
    !Number.isFinite(gate.minScore) ||
    !Array.isArray(gate.passVerdicts)
  ) {
    return { pass: false, reasons: ["review gate is unreadable"], confidenceNote: "" };
  }
  if (
    !isPlainObject(review) ||
    typeof review.verdict !== "string" ||
    !(
      review.scorePct === null ||
      (typeof review.scorePct === "number" && Number.isInteger(review.scorePct))
    )
  ) {
    return { pass: false, reasons: ["review is unreadable"], confidenceNote: "" };
  }
  const minScore = gate.minScore;
  const reasons: string[] = [];
  const passVerdicts = gate.passVerdicts;
  const verdictAllowed = passVerdicts.includes(review.verdict);
  const blockingVerdictVeto =
    review.verdict === "incomplete" || review.verdict === "blocked" || review.verdict === "needs fixes";
  if (!verdictAllowed) {
    const text = `verdict "${review.verdict}" is not in passVerdicts (allowed: ${passVerdicts.join(", ")})`;
    reasons.push(text.length <= 160 ? text : `${text.slice(0, 157)}...`);
  }
  if (blockingVerdictVeto) {
    const text = `verdict "${review.verdict}" cannot pass the review gate (override invariant)`;
    reasons.push(text.length <= 160 ? text : `${text.slice(0, 157)}...`);
  }

  const scorePct = review.scorePct;
  const scoreOk = scorePct !== null && Number.isInteger(scorePct) && scorePct >= minScore;
  if (scorePct === null || !Number.isInteger(scorePct)) {
    reasons.push("score is missing (no integer tally.scorePct)");
  } else if (scorePct < minScore) {
    reasons.push(`score ${scorePct} is below minScore ${minScore}`);
  }

  const minConfidence = gate.minConfidence as number | null | undefined;
  let gateConfigOk = true;
  let confidenceMet = true;
  let confidenceNote = "";
  if (minConfidence !== undefined && minConfidence !== null) {
    if (!isCheckMinConfidenceValue(minConfidence)) {
      gateConfigOk = false;
      confidenceMet = false;
      reasons.push("minConfidence configuration is invalid (expected integer 0..100)");
      confidenceNote = ", invalid minConfidence gate";
    } else {
      const confidence = validPublishedConfidence(review.confidence);
      if (confidence === null) {
        confidenceMet = false;
        reasons.push(`confidence is missing on the envelope (minConfidence ${minConfidence} requires confidence.pct)`);
        confidenceNote = `, confidence missing (min ${minConfidence})`;
      } else if (confidence.pct >= minConfidence) {
        confidenceNote = `, confidence ${confidence.pct}% (${confidence.tier})`;
      } else {
        confidenceMet = false;
        reasons.push(`confidence ${confidence.pct}% (${confidence.tier}) is below minConfidence ${minConfidence}`);
        confidenceNote = `, confidence ${confidence.pct}% (${confidence.tier}) below min ${minConfidence}`;
      }
    }
  } else {
    const confidence = validPublishedConfidence(review.confidence);
    confidenceNote = confidence === null ? "" : `, confidence ${confidence.pct}% (${confidence.tier})`;
  }

  const pass = verdictAllowed && !blockingVerdictVeto && scoreOk && confidenceMet && gateConfigOk;
  return {
    pass,
    reasons: pass ? [] : reasons,
    confidenceNote: confidenceNote.length <= 45 ? confidenceNote : confidenceNote.slice(0, 45),
  };
}

const TITLE_TIER: Readonly<Record<ReviewConfidenceTier, string>> = Object.freeze({
  high: "High",
  medium: "Medium",
  low: "Low",
});

/** see skills/mstar-audit/references/pr-review.md - Defensive renderer reader for tally.confidence; never throws. */
export function readTallyConfidence(tally: unknown): MstarReviewConfidence | null {
  if (!isPlainObject(tally)) return null;
  const confidence = tally.confidence;
  if (!isPlainObject(confidence)) return null;
  const pct = confidence.pct;
  if (typeof pct !== "number" || !Number.isInteger(pct) || pct < 0 || pct > 100) return null;
  return { pct, tier: confidenceTierForPct(pct) };
}

function readDimensionEntry(raw: unknown, key: DeliveryDimensionKey): DeliveryDimensionDetail | null {
  if (!isPlainObject(raw)) return null;
  if (typeof raw.applicable !== "boolean") return null;
  const applicable = raw.applicable;
  const score = raw.score;
  if (applicable) {
    if (typeof score !== "number" || !Number.isInteger(score) || score < 0 || score > 100) return null;
  } else if (score !== null) {
    return null;
  }
  const weight =
    typeof raw.weight === "number" && Number.isInteger(raw.weight) && raw.weight >= 1 && raw.weight <= 100
      ? raw.weight
      : DELIVERY_DIMENSION_BASE_WEIGHTS[key];
  const factors: DeliveryFactorCode[] = [];
  if (Array.isArray(raw.factors)) {
    for (const code of DELIVERY_FACTOR_CODES) {
      if (raw.factors.includes(code) && !factors.includes(code)) factors.push(code);
    }
  }
  return { applicable, weight, score: applicable ? (score as number) : null, factors };
}

function readTallyDimensions(tally: unknown): DeliveryDimensionsBreakdown | null {
  if (!isPlainObject(tally)) return null;
  const raw = tally.dimensions;
  if (!isPlainObject(raw)) return null;
  const dimensions = {} as DeliveryDimensionsBreakdown;
  for (const key of DELIVERY_DIMENSION_KEYS) {
    if (!Object.hasOwn(raw, key)) return null;
    const entry = readDimensionEntry(raw[key], key);
    if (entry === null) return null;
    dimensions[key] = entry;
  }
  return dimensions;
}

function notesCell(detail: DeliveryDimensionDetail, key: DeliveryDimensionKey): string {
  const labels = detail.factors.slice(0, 2).map((code) => FACTOR_LABELS[code]);
  if (labels.length === 0) {
    if (detail.applicable) return "clear";
    return key === "spec_alignment" ? "no linked issue" : "not applicable";
  }
  const extra = detail.factors.length - labels.length;
  return extra > 0 ? `${labels.join(", ")} (+${extra} more)` : labels.join(", ");
}

/**
 * see skills/mstar-audit/references/pr-review.md - Pure renderer for the
 * default-collapsed Gate Card V1.1 score breakdown. Returns "" when the tally
 * carries no readable V2 confidence or dimensions. Interpolates only fixed
 * English labels and validated integers (no untrusted text).
 */
/** see skills/mstar-audit/references/pr-review.md - English title-case tier label for the Gate Card head/meta/breakdown. */
export function confidenceTitleTier(tier: ReviewConfidenceTier): string {
  return TITLE_TIER[tier];
}

export function renderScoreBreakdown(tally: MstarReviewTally | PrTallyResult | null | undefined): string {
  const confidence = readTallyConfidence(tally);
  const dimensions = readTallyDimensions(tally);
  if (confidence === null && dimensions === null) return "";
  const record = tally as Record<string, unknown>;

  const lines: string[] = ["<details><summary>Score breakdown</summary>", ""];
  if (dimensions !== null) {
    lines.push("| Dimension | Weight | Score | Notes |");
    lines.push("| :--- | :---: | :---: | :--- |");
    for (const key of DELIVERY_DIMENSION_KEYS) {
      const detail = dimensions[key];
      const scoreCell = detail.applicable && detail.score !== null ? String(detail.score) : "N/A";
      lines.push(
        `| ${DIMENSION_LABELS[key]} | ${detail.weight}% | ${scoreCell} | ${notesCell(detail, key)} |`,
      );
    }
    lines.push("");
  }
  const calibrationWord = record.calibration_status === "calibrated" ? "calibrated" : "beta";
  if (confidence !== null) {
    lines.push(
      `- Review confidence: ${confidence.pct}% (${TITLE_TIER[confidence.tier]}), ${calibrationWord} calibration.`,
    );
  } else {
    lines.push("- Review confidence: not recorded.");
  }
  const rawCaps = Array.isArray(record.caps) ? record.caps : [];
  const activeCaps = SCORING_V2_CAP_CODES.filter((code) => rawCaps.includes(code));
  const capLabels = activeCaps.map((code) => CAP_LABELS[code]);
  lines.push(
    capLabels.length === 0
      ? "- Confidence limits: none."
      : `- Confidence limits: ${capLabels.join(", ")}.`,
  );
  const scoreVersion = typeof record.score_version === "string" ? record.score_version : "";
  const scorePct = record.scorePct;
  if (activeCaps.length > 0 && DELIVERY_CAPPED_SCORE_VERSIONS.includes(scoreVersion)) {
    const ceiling = activeCaps.reduce((min, code) => Math.min(min, DELIVERY_SUFFICIENCY_CAP_CEILINGS[code]), 100);
    if (typeof scorePct === "number" && scorePct <= ceiling) {
      lines.push(`- Delivery score cap: ${ceiling} (see confidence limits).`);
    }
  }
  lines.push("</details>");
  return lines.join("\n");
}
