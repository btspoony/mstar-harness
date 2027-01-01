/**
 * see skills/mstar-audit/references/pr-review.md
 * Shared PR-review base vocabulary and types — the single authoritative home
 * for tokens consumed by both `prreview.ts` and `prreview-scoring.ts`. Zero
 * imports so dependency analysis sees this module as a leaf.
 */

/** Merge classes for accepted PR-review findings (pr-review.md § Merge class). */
export const MERGE_CLASSES = ["must-fix", "should-fix", "may-fix", "nit"] as const;
export type MergeClass = (typeof MERGE_CLASSES)[number];

/**
 * The four PR-review verdict tokens (pr-review.md § Verdict synthesis) —
 * `incomplete` is the neutral token of a bounded/stopped run: neither a pass
 * nor a failure, never mergeable, and it overrides the count-derived token
 * only when the caller declares the run incomplete.
 */
export const PR_VERDICTS = ["ship it", "needs fixes", "blocked", "incomplete"] as const;
export type PrVerdict = (typeof PR_VERDICTS)[number];

/**
 * Score bands (pr-review.md § Tally and derived score) — a display
 * annotation grading the finding load. Never changes the verdict.
 */
export const PR_SCORE_BANDS = ["mergeable", "good", "pass", "fail"] as const;
export type PrScoreBand = (typeof PR_SCORE_BANDS)[number];

/**
 * Why a run stopped short and what it did not cover — the fact that makes
 * {@link PrVerdict} `incomplete` meaningful instead of a bare token
 * (pr-review.md § Verdict synthesis). `reason` is the declared cause the
 * consumer reads; `unscanned` is the scope the run never reached (empty =
 * nothing left unscanned).
 */
export type PrIncomplete = {
  reason: string;
  unscanned: readonly string[];
};

/** see skills/mstar-audit/references/pr-review.md - Surfaces a leftover unmet AC can carry — the vocabulary the routing and
 * the boundary guard share. Absent on the entry means `implementation`. */
export const UNMET_AC_SURFACES = ["implementation", "tests", "docs"] as const;

/**
 * Input to `computePrTally`. `findings` are the post-vet accepted
 * findings only, each carrying a `mergeClass` from {@link MERGE_CLASSES} —
 * an off-enum value is refused with a TypeError rather than tallied;
 * `unmetAc` is the leftover
 * unmet acceptance criteria (not met, not cut) — each increments the tally
 * (§ Linked-issue hygiene), it is not a merge class and not a second
 * finding; the AC's `surface` decides which bucket it lands in, so a
 * tests/docs AC can never select a verdict. `incomplete` marks a
 * bounded/stopped run: the verdict becomes
 * `incomplete` while the score and band stay the count-derived ones.
 */
export type PrTallyInput = {
 /** see skills/mstar-audit/references/pr-review.md - Post-vet accepted findings only. */
  findings: readonly { mergeClass: MergeClass }[];
  /** see skills/mstar-audit/references/pr-review.md - Leftover unmet ACs (not met, not cut). `surface` absent = `implementation`. */
  unmetAc?: readonly { unsafeToShip: boolean; surface?: (typeof UNMET_AC_SURFACES)[number] }[];
 /** see skills/mstar-audit/references/pr-review.md - Declared cause + unscanned scope of a bounded/stopped run; absent = the run completed. */
  incomplete?: PrIncomplete;
};

/**
 * Result of `computePrTally`, which always emits `band`. An
 * `mstar.review/v1` envelope tally carries this shape through
 * {@link MstarReviewTally} instead, where `band` is optional: the envelope
 * validator accepts a band-less tally as legacy-valid, so only a consumer
 * constructing an envelope tally may omit it.
 */
export type PrTallyResult = {
  verdict: PrVerdict;
  /** see skills/mstar-audit/references/pr-review.md - `max(0, 100 - <class deductions>)` per the locked schedule, integer, floor 0. */
  scorePct: number;
  /** see skills/mstar-audit/references/pr-review.md - Display band for `scorePct` (§ Tally and derived score) — never changes the verdict. */
  band: PrScoreBand;
  tally: { mustFix: number; shouldFix: number; mayFix: number; nit: number };
  /** see skills/mstar-audit/references/pr-review.md - Two-line chat display header, verbatim per pr-review.md § Display contract. */
  chatHeader: string;
  /** see skills/mstar-audit/references/pr-review.md - Echo of `PrTallyInput.incomplete`; absent when the run completed. */
  incomplete?: PrIncomplete;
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

/**
 * Envelope tally shape — the computed `PrTallyResult` with the
 * display-only `band` optional, so a band-less legacy envelope stays
 * assignable to `MstarReviewV1` (and valid) while a computed
 * `PrTallyResult` (band present) remains assignable too.
 */
export type MstarReviewTally = Omit<PrTallyResult, "band" | "tally"> & {
  band?: PrScoreBand;
  /** see skills/mstar-audit/references/pr-review.md - `mayFix` is absent on envelopes written before the class existed; readers treat absent as 0. */
  tally: Omit<PrTallyResult["tally"], "mayFix"> & { mayFix?: number };
  /** see skills/mstar-audit/references/pr-review.md - scoring V2 optional axis 2 snapshot. */
  confidence?: MstarReviewConfidence;
  /** see skills/mstar-audit/references/pr-review.md - scoring V2 optional 4-dimension delivery breakdown. */
  dimensions?: DeliveryDimensionsBreakdown;
  calibration_status?: CalibrationStatus;
  score_version?: string;
  caps?: ScoringV2CapCode[];
};
