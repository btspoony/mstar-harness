/**
 * Verification Scorecard V1 (`verify-scorecard-v1.0-beta.1`): deterministic pure
 * functions for five-dimension scoring, anti-dilution health, independent
 * confidence, and the min-confidence gate. No clock, randomness, network,
 * store, or filesystem access.
 */

export const VERIFICATION_SCORECARD_VERSION = "verify-scorecard-v1.0-beta.1";
export const VERIFICATION_SCORECARD_CALIBRATION_STATUS = "beta";

export const SCORECARD_DIMENSION_KEYS = [
  "goal_attainment",
  "requirement_fidelity",
  "prototype_fidelity",
  "behavior_coverage",
  "scope_discipline",
] as const;
export type ScorecardDimensionKey = (typeof SCORECARD_DIMENSION_KEYS)[number];

export const SCORECARD_DIMENSION_WEIGHTS: Readonly<Record<ScorecardDimensionKey, number>> = Object.freeze({
  goal_attainment: 30,
  requirement_fidelity: 20,
  prototype_fidelity: 20,
  behavior_coverage: 20,
  scope_discipline: 10,
});

export const SCORECARD_CONFIDENCE_WEIGHTS = Object.freeze({
  coverage: 40,
  evidence_tier: 30,
  packet_integrity: 20,
  surface_parity: 10,
});

export const SCORECARD_EVIDENCE_TIERS = [
  "observed-runtime",
  "visual-paired",
  "durable-readback",
  "static-only",
  "missing",
] as const;
export type ScorecardEvidenceTier = (typeof SCORECARD_EVIDENCE_TIERS)[number];

export const SCORECARD_EVIDENCE_TIER_SCORE: Readonly<Record<ScorecardEvidenceTier, number>> = Object.freeze({
  "observed-runtime": 100,
  "visual-paired": 95,
  "durable-readback": 85,
  "static-only": 40,
  missing: 0,
});

export const SCORECARD_CLAIM_RESULTS = ["match", "mismatch", "missing", "na"] as const;
export type ScorecardClaimResult = (typeof SCORECARD_CLAIM_RESULTS)[number];

export const SCORECARD_SEVERITIES = ["blocker", "major", "minor", "none"] as const;
export type ScorecardSeverity = (typeof SCORECARD_SEVERITIES)[number];

export const SCORECARD_MISMATCH_PENALTY = Object.freeze({ blocker: 100, major: 50, minor: 20, none: 10 });
export const SCORECARD_MISSING_PENALTY = Object.freeze({ blocker: 30, major: 30, minor: 10, none: 0 });
export const SCORECARD_MISSING_ABSTAIN_SEVERITIES = ["blocker", "major"] as const;
export const SCORECARD_OVER_DESIGN_PENALTY = Object.freeze({ blocker: 50, major: 25, minor: 10 });

export const SCORECARD_HEALTH_CEILING_ABSTAINED = 60;

export const SCORECARD_CONFIDENCE_CAPS = Object.freeze({
  empty_claims: 20,
  evidence_missing_verdict: 55,
  missing_claims: 59,
  shell_less_or_static_only: 60,
  packet_truncated: 65,
  visual_unpaired: 70,
  design_metrics_hard_failure: 70,
  abstained_dimension: 70,
  visual_pairing_unknown: 75,
});
export type ScorecardCapCode = keyof typeof SCORECARD_CONFIDENCE_CAPS;
export type ScorecardCap = { code: ScorecardCapCode; ceiling: number; detail: string };

export const SCORECARD_CONFIDENCE_TIER_HIGH_MIN = 80;
export const SCORECARD_CONFIDENCE_TIER_MEDIUM_MIN = 60;

export const GATE_MIN_CONFIDENCE_MIN = 0;
export const GATE_MIN_CONFIDENCE_MAX = 100;

export type ScorecardClaim = {
  id: string;
  goal_item: string | null;
  dimension: ScorecardDimensionKey;
  goal_result: ScorecardClaimResult;
  prototype_result: ScorecardClaimResult;
  severity: ScorecardSeverity;
  evidence_tier: ScorecardEvidenceTier;
  pointer: string | null;
};

export type ScorecardOverDesignFinding = {
  severity: "blocker" | "major" | "minor";
  pointer: string | null;
  summary: string | null;
};

export type VerificationScorecardSignals = {
  surface: string;
  verdict: string;
  packet_truncated: boolean;
  shell_less: boolean;
  visual_captures_paired: boolean | null;
  design_metrics_hard_failures: number;
  design_metrics_advisories: number;
  has_prototype: boolean;
};

export type VerificationScorecardCoverage = { owed: number; reached: number; compared: number };

export type VerificationScorecardInput = {
  claims: ScorecardClaim[];
  coverage: VerificationScorecardCoverage;
  signals: VerificationScorecardSignals;
  over_design_findings: ScorecardOverDesignFinding[];
};

export type ScorecardDimensionResult = { status: "scored" | "abstained" | "na"; score: number | null; weight: number };

export type ScorecardConfidenceFactor = {
  name: "coverage" | "evidence_tier" | "packet_integrity" | "surface_parity";
  weight: number;
  raw_pct: number;
  weighted_points: number;
};

export type VerificationScorecard = {
  score_version: string;
  calibration_status: "beta";
  health_pct: number;
  limiting_dimension: ScorecardDimensionKey | null;
  dimensions: Record<ScorecardDimensionKey, ScorecardDimensionResult>;
  confidence: {
    pct: number;
    tier: "high" | "medium" | "low";
    weighted_pct: number;
    factors: ScorecardConfidenceFactor[];
  };
  caps: ScorecardCap[];
  coverage: VerificationScorecardCoverage & { pct: number };
  diagnostics: {
    claim_count: number;
    missing_material_count: number;
    blocker_mismatch_count: number;
    has_abstained_dimension: boolean;
    weighted_mean_pct: number;
    min_active_scored_dim: number;
    sufficiency_ceiling: number;
  };
  input: VerificationScorecardInput;
};

export type ScorecardGateCode =
  | "ok"
  | "ok-no-scorecard-advisory"
  | "verdict-not-on-track"
  | "invalid-min-confidence"
  | "missing-scorecard"
  | "blocker-mismatch-override"
  | "confidence-below-min";

export type ScorecardGateResult = {
  pass: boolean;
  code: ScorecardGateCode;
  reason: string;
  recovery: string | null;
  verdict: string;
  min_confidence: number | null;
  confidence_pct: number | null;
  health_pct: number | null;
};

export type ScorecardParseIssueCode =
  | "invalid-shape"
  | "unknown-enum"
  | "duplicate-claim-id"
  | "computed-field-supplied"
  | "invalid-number"
  | "signal-mismatch";

export type ScorecardParseResult =
  | { ok: true; input: VerificationScorecardInput }
  | { ok: false; issue: { code: ScorecardParseIssueCode; field: string; message: string } };

const COMPUTED_FIELDS = [
  "healthPct",
  "health_pct",
  "confidence",
  "dimensions",
  "caps",
  "score_version",
  "calibration_status",
  "diagnostics",
  "weightedMeanPct",
  "weighted_mean_pct",
] as const;

const OVER_DESIGN_SEVERITIES = ["blocker", "major", "minor"] as const;
const RUNTIME_BACKED_TIERS: readonly ScorecardEvidenceTier[] = [
  "observed-runtime",
  "visual-paired",
  "durable-readback",
];

function clampPct(value: number): number {
  return Math.min(100, Math.max(0, value));
}

function roundHalfUp(numerator: number, denominator: number): number {
  return Math.floor((2 * numerator + denominator) / (2 * denominator));
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function parseFailure(code: ScorecardParseIssueCode, field: string, message: string): ScorecardParseResult {
  return { ok: false, issue: { code, field, message } };
}

function isStringOrNull(value: unknown): value is string | null {
  return value === null || typeof value === "string";
}

export function confidenceTierForPct(pct: number): "high" | "medium" | "low" {
  if (pct >= SCORECARD_CONFIDENCE_TIER_HIGH_MIN) return "high";
  if (pct >= SCORECARD_CONFIDENCE_TIER_MEDIUM_MIN) return "medium";
  return "low";
}

export function isGateMinConfidenceValue(value: unknown): value is number {
  return (
    typeof value === "number" &&
    Number.isInteger(value) &&
    value >= GATE_MIN_CONFIDENCE_MIN &&
    value <= GATE_MIN_CONFIDENCE_MAX
  );
}

function parseClaim(raw: unknown, index: number): { ok: true; claim: ScorecardClaim } | { ok: false; result: ScorecardParseResult } {
  const field = `claims[${index}]`;
  if (!isPlainObject(raw)) {
    return { ok: false, result: parseFailure("invalid-shape", field, `${field} must be an object`) };
  }

  let id: string;
  if (raw.id === undefined) {
    id = `claim-${index + 1}`;
  } else if (typeof raw.id === "string" && raw.id.trim().length > 0) {
    id = raw.id;
  } else {
    return { ok: false, result: parseFailure("invalid-shape", `${field}.id`, `${field}.id must be a non-empty string`) };
  }

  if (typeof raw.dimension !== "string" || !(SCORECARD_DIMENSION_KEYS as readonly string[]).includes(raw.dimension)) {
    return { ok: false, result: parseFailure("unknown-enum", `${field}.dimension`, `${field}.dimension is not a known dimension`) };
  }
  const dimension = raw.dimension as ScorecardDimensionKey;

  let goalResultValue: unknown;
  if (raw.goal_result === undefined) {
    if (dimension === "prototype_fidelity") {
      goalResultValue = "na";
    } else {
      return {
        ok: false,
        result: parseFailure("invalid-shape", `${field}.goal_result`, `${field}.goal_result is required`),
      };
    }
  } else {
    goalResultValue = raw.goal_result;
  }
  if (typeof goalResultValue !== "string" || !(SCORECARD_CLAIM_RESULTS as readonly string[]).includes(goalResultValue)) {
    return { ok: false, result: parseFailure("unknown-enum", `${field}.goal_result`, `${field}.goal_result is not a known result`) };
  }
  const goal_result = goalResultValue as ScorecardClaimResult;

  const prototypeResultValue = raw.prototype_result === undefined ? "na" : raw.prototype_result;
  if (
    typeof prototypeResultValue !== "string" ||
    !(SCORECARD_CLAIM_RESULTS as readonly string[]).includes(prototypeResultValue)
  ) {
    return {
      ok: false,
      result: parseFailure("unknown-enum", `${field}.prototype_result`, `${field}.prototype_result is not a known result`),
    };
  }
  const prototype_result = prototypeResultValue as ScorecardClaimResult;

  const severityValue = raw.severity === undefined ? "major" : raw.severity;
  if (typeof severityValue !== "string" || !(SCORECARD_SEVERITIES as readonly string[]).includes(severityValue)) {
    return { ok: false, result: parseFailure("unknown-enum", `${field}.severity`, `${field}.severity is not a known severity`) };
  }
  const severity = severityValue as ScorecardSeverity;

  if (
    typeof raw.evidence_tier !== "string" ||
    !(SCORECARD_EVIDENCE_TIERS as readonly string[]).includes(raw.evidence_tier)
  ) {
    return {
      ok: false,
      result: parseFailure("unknown-enum", `${field}.evidence_tier`, `${field}.evidence_tier is not a known evidence tier`),
    };
  }
  const evidence_tier = raw.evidence_tier as ScorecardEvidenceTier;

  const goalItemValue = raw.goal_item === undefined ? null : raw.goal_item;
  if (!isStringOrNull(goalItemValue)) {
    return { ok: false, result: parseFailure("invalid-shape", `${field}.goal_item`, `${field}.goal_item must be a string or null`) };
  }
  const pointerValue = raw.pointer === undefined ? null : raw.pointer;
  if (!isStringOrNull(pointerValue)) {
    return { ok: false, result: parseFailure("invalid-shape", `${field}.pointer`, `${field}.pointer must be a string or null`) };
  }

  return {
    ok: true,
    claim: {
      id,
      goal_item: goalItemValue,
      dimension,
      goal_result,
      prototype_result,
      severity,
      evidence_tier,
      pointer: pointerValue,
    },
  };
}

function parseFinding(raw: unknown, index: number): { ok: true; finding: ScorecardOverDesignFinding } | { ok: false; result: ScorecardParseResult } {
  const field = `over_design_findings[${index}]`;
  if (!isPlainObject(raw)) {
    return { ok: false, result: parseFailure("invalid-shape", field, `${field} must be an object`) };
  }
  if (
    typeof raw.severity !== "string" ||
    !(OVER_DESIGN_SEVERITIES as readonly string[]).includes(raw.severity)
  ) {
    return { ok: false, result: parseFailure("unknown-enum", `${field}.severity`, `${field}.severity is not a known finding severity`) };
  }
  const pointerValue = raw.pointer === undefined ? null : raw.pointer;
  if (!isStringOrNull(pointerValue)) {
    return { ok: false, result: parseFailure("invalid-shape", `${field}.pointer`, `${field}.pointer must be a string or null`) };
  }
  const summaryValue = raw.summary === undefined ? null : raw.summary;
  if (!isStringOrNull(summaryValue)) {
    return { ok: false, result: parseFailure("invalid-shape", `${field}.summary`, `${field}.summary must be a string or null`) };
  }
  return {
    ok: true,
    finding: {
      severity: raw.severity as ScorecardOverDesignFinding["severity"],
      pointer: pointerValue,
      summary: summaryValue,
    },
  };
}

export function normalizeScorecardInput(
  raw: unknown,
  context?: { verdict?: string; surface?: string; hasPrototype?: boolean },
): ScorecardParseResult {
  if (!isPlainObject(raw)) {
    return parseFailure("invalid-shape", "scorecard", "scorecard must be a JSON object");
  }

  for (const field of COMPUTED_FIELDS) {
    if (Object.prototype.hasOwnProperty.call(raw, field)) {
      return parseFailure(
        "computed-field-supplied",
        field,
        `${field} is computed by the engine and must not be supplied`,
      );
    }
  }

  const rawClaims = raw.claims === undefined ? [] : raw.claims;
  if (!Array.isArray(rawClaims)) {
    return parseFailure("invalid-shape", "claims", "claims must be an array");
  }
  const claims: ScorecardClaim[] = [];
  const seenIds = new Set<string>();
  for (let index = 0; index < rawClaims.length; index += 1) {
    const parsed = parseClaim(rawClaims[index], index);
    if (!parsed.ok) return parsed.result;
    if (seenIds.has(parsed.claim.id)) {
      return parseFailure(
        "duplicate-claim-id",
        `claims[${index}].id`,
        `duplicate claim id ${parsed.claim.id}`,
      );
    }
    seenIds.add(parsed.claim.id);
    claims.push(parsed.claim);
  }

  let coverage: VerificationScorecardCoverage;
  if (raw.coverage === undefined) {
    let reached = 0;
    for (const entry of claims) {
      const result = entry.dimension === "prototype_fidelity" ? entry.prototype_result : entry.goal_result;
      if (result !== "missing") reached += 1;
    }
    coverage = { owed: claims.length, reached, compared: reached };
  } else {
    if (!isPlainObject(raw.coverage)) {
      return parseFailure("invalid-shape", "coverage", "coverage must be an object");
    }
    const counts: Record<keyof VerificationScorecardCoverage, number> = { owed: 0, reached: 0, compared: 0 };
    for (const key of ["owed", "reached", "compared"] as const) {
      const value = raw.coverage[key];
      if (typeof value !== "number" || !Number.isInteger(value)) {
        return parseFailure("invalid-number", `coverage.${key}`, `coverage.${key} must be an integer`);
      }
      counts[key] = value;
    }
    coverage = counts;
  }

  const rawSignals = raw.signals === undefined ? {} : raw.signals;
  if (!isPlainObject(rawSignals)) {
    return parseFailure("invalid-shape", "signals", "signals must be an object");
  }

  let surface: string;
  if (rawSignals.surface === undefined) {
    if (typeof context?.surface !== "string") {
      return parseFailure("invalid-shape", "signals.surface", "signals.surface is required");
    }
    surface = context.surface;
  } else {
    if (typeof rawSignals.surface !== "string") {
      return parseFailure("invalid-shape", "signals.surface", "signals.surface must be a string");
    }
    if (context?.surface !== undefined && rawSignals.surface !== context.surface) {
      return parseFailure(
        "signal-mismatch",
        "signals.surface",
        `signals.surface ${rawSignals.surface} conflicts with recorded surface ${context.surface}`,
      );
    }
    surface = rawSignals.surface;
  }

  let verdict: string;
  if (rawSignals.verdict === undefined) {
    if (typeof context?.verdict !== "string") {
      return parseFailure("invalid-shape", "signals.verdict", "signals.verdict is required");
    }
    verdict = context.verdict;
  } else {
    if (typeof rawSignals.verdict !== "string") {
      return parseFailure("invalid-shape", "signals.verdict", "signals.verdict must be a string");
    }
    if (context?.verdict !== undefined && rawSignals.verdict !== context.verdict) {
      return parseFailure(
        "signal-mismatch",
        "signals.verdict",
        `signals.verdict ${rawSignals.verdict} conflicts with recorded verdict ${context.verdict}`,
      );
    }
    verdict = rawSignals.verdict;
  }

  let hasPrototype: boolean;
  if (rawSignals.has_prototype === undefined) {
    hasPrototype = context?.hasPrototype ?? false;
  } else {
    if (typeof rawSignals.has_prototype !== "boolean") {
      return parseFailure("invalid-shape", "signals.has_prototype", "signals.has_prototype must be a boolean");
    }
    if (context?.hasPrototype !== undefined && rawSignals.has_prototype !== context.hasPrototype) {
      return parseFailure(
        "signal-mismatch",
        "signals.has_prototype",
        `signals.has_prototype ${rawSignals.has_prototype} conflicts with recorded prototype state ${context.hasPrototype}`,
      );
    }
    hasPrototype = rawSignals.has_prototype;
  }

  const booleanSignals: Record<string, boolean> = {};
  for (const key of ["packet_truncated", "shell_less"] as const) {
    const value = rawSignals[key] === undefined ? false : rawSignals[key];
    if (typeof value !== "boolean") {
      return parseFailure("invalid-shape", `signals.${key}`, `signals.${key} must be a boolean`);
    }
    booleanSignals[key] = value;
  }
  const packetTruncated = booleanSignals.packet_truncated === true;
  const shellLess = booleanSignals.shell_less === true;

  let visualCapturesPaired: boolean | null;
  if (rawSignals.visual_captures_paired === undefined) {
    visualCapturesPaired = null;
  } else if (typeof rawSignals.visual_captures_paired === "boolean" || rawSignals.visual_captures_paired === null) {
    visualCapturesPaired = rawSignals.visual_captures_paired;
  } else {
    return parseFailure(
      "invalid-shape",
      "signals.visual_captures_paired",
      "signals.visual_captures_paired must be a boolean or null",
    );
  }

  const metricCounts: Record<"design_metrics_hard_failures" | "design_metrics_advisories", number> = {
    design_metrics_hard_failures: 0,
    design_metrics_advisories: 0,
  };
  for (const key of ["design_metrics_hard_failures", "design_metrics_advisories"] as const) {
    const value = rawSignals[key] === undefined ? 0 : rawSignals[key];
    if (typeof value !== "number" || !Number.isInteger(value) || value < 0) {
      return parseFailure("invalid-number", `signals.${key}`, `signals.${key} must be a non-negative integer`);
    }
    metricCounts[key] = value;
  }

  const rawFindings = raw.over_design_findings === undefined ? [] : raw.over_design_findings;
  if (!Array.isArray(rawFindings)) {
    return parseFailure("invalid-shape", "over_design_findings", "over_design_findings must be an array");
  }
  const over_design_findings: ScorecardOverDesignFinding[] = [];
  for (let index = 0; index < rawFindings.length; index += 1) {
    const parsed = parseFinding(rawFindings[index], index);
    if (!parsed.ok) return parsed.result;
    over_design_findings.push(parsed.finding);
  }

  return {
    ok: true,
    input: {
      claims,
      coverage,
      signals: {
        surface,
        verdict,
        packet_truncated: packetTruncated,
        shell_less: shellLess,
        visual_captures_paired: visualCapturesPaired,
        design_metrics_hard_failures: metricCounts.design_metrics_hard_failures,
        design_metrics_advisories: metricCounts.design_metrics_advisories,
        has_prototype: hasPrototype,
      },
      over_design_findings,
    },
  };
}

export function parseVerificationScorecardFile(rawText: string): ScorecardParseResult {
  let parsed: unknown;
  try {
    parsed = JSON.parse(rawText);
  } catch (error) {
    const reason = error instanceof Error ? error.message : "unexpected parse error";
    return parseFailure("invalid-shape", "scorecard", `invalid scorecard JSON: ${reason}`);
  }
  return normalizeScorecardInput(parsed);
}

function prototypeApplicable(input: VerificationScorecardInput): boolean {
  const { signals, claims } = input;
  if (signals.has_prototype) return true;
  if (signals.design_metrics_hard_failures > 0) return true;
  if (signals.design_metrics_advisories > 0) return true;
  return signals.surface === "visual" && claims.some((entry) => entry.prototype_result !== "na");
}

function computeDimension(
  key: ScorecardDimensionKey,
  input: VerificationScorecardInput,
  protoApplicable: boolean,
): ScorecardDimensionResult {
  const weight = SCORECARD_DIMENSION_WEIGHTS[key];
  const dimClaims = input.claims.filter((entry) => entry.dimension === key);

  if (key === "prototype_fidelity" && !protoApplicable) {
    return { status: "na", score: null, weight };
  }

  const usePrototypeResult = key === "prototype_fidelity";
  const entries = dimClaims
    .map((entry) => ({
      result: usePrototypeResult ? entry.prototype_result : entry.goal_result,
      severity: entry.severity,
    }))
    .filter((entry) => entry.result !== "na");

  let mismatches = 0;
  let materialMissing = 0;
  let mismatchPenalty = 0;
  let missingPenalty = 0;
  for (const entry of entries) {
    if (entry.result === "mismatch") {
      mismatches += 1;
      mismatchPenalty += SCORECARD_MISMATCH_PENALTY[entry.severity];
    } else if (entry.result === "missing") {
      missingPenalty += SCORECARD_MISSING_PENALTY[entry.severity];
      if (entry.severity === "blocker" || entry.severity === "major") materialMissing += 1;
    }
  }

  const overDesignPenalty =
    key === "scope_discipline"
      ? input.over_design_findings.reduce((sum, finding) => sum + SCORECARD_OVER_DESIGN_PENALTY[finding.severity], 0)
      : 0;

  if (key === "scope_discipline" && dimClaims.length === 0) {
    return { status: "scored", score: clampPct(100 - overDesignPenalty), weight };
  }

  if (entries.length === 0) {
    if (key === "prototype_fidelity") {
      const hardFailures = input.signals.design_metrics_hard_failures;
      const advisories = input.signals.design_metrics_advisories;
      if (hardFailures > 0 || advisories > 0) {
        let score = clampPct(100 - hardFailures * 40);
        if (input.signals.visual_captures_paired === false) {
          score = Math.min(score, SCORECARD_CONFIDENCE_CAPS.visual_unpaired);
        }
        return { status: "scored", score, weight };
      }
    }
    return { status: "abstained", score: null, weight };
  }

  if (mismatches === 0 && materialMissing > 0) {
    if (key === "prototype_fidelity") {
      const hardFailures = input.signals.design_metrics_hard_failures;
      if (hardFailures > 0) {
        let score = clampPct(100 - hardFailures * 40);
        if (input.signals.visual_captures_paired === false) {
          score = Math.min(score, SCORECARD_CONFIDENCE_CAPS.visual_unpaired);
        }
        return { status: "scored", score, weight };
      }
    }
    return { status: "abstained", score: null, weight };
  }

  let score = clampPct(100 - mismatchPenalty - missingPenalty - overDesignPenalty);
  if (key === "prototype_fidelity") {
    score = Math.max(0, score - input.signals.design_metrics_hard_failures * 40);
    if (input.signals.visual_captures_paired === false) {
      score = Math.min(score, SCORECARD_CONFIDENCE_CAPS.visual_unpaired);
    }
  }
  return { status: "scored", score, weight };
}

export function computeVerificationScorecard(input: VerificationScorecardInput): VerificationScorecard {
  const { claims, signals } = input;
  const protoApplicable = prototypeApplicable(input);

  const dimensions = {} as Record<ScorecardDimensionKey, ScorecardDimensionResult>;
  for (const key of SCORECARD_DIMENSION_KEYS) {
    dimensions[key] = computeDimension(key, input, protoApplicable);
  }

  let activeWeight = 0;
  let weightedSum = 0;
  let minActiveScoredDim: number | null = null;
  let limitingDimension: ScorecardDimensionKey | null = null;
  let hasAbstainedDimension = false;

  for (const key of SCORECARD_DIMENSION_KEYS) {
    const dim = dimensions[key];
    if (dim.status === "abstained") hasAbstainedDimension = true;
    if (dim.status !== "scored" || dim.score === null) continue;
    activeWeight += dim.weight;
    weightedSum += dim.weight * dim.score;
    if (minActiveScoredDim === null || dim.score < minActiveScoredDim) minActiveScoredDim = dim.score;
    if (limitingDimension === null || dim.score < dimensions[limitingDimension].score!) {
      limitingDimension = key;
    }
  }

  const weightedMean = activeWeight > 0 ? roundHalfUp(weightedSum, activeWeight) : 0;
  const minScoredDim = minActiveScoredDim ?? 0;
  const sufficiencyCeiling =
    hasAbstainedDimension || claims.length === 0 ? SCORECARD_HEALTH_CEILING_ABSTAINED : 100;
  const healthPct =
    minActiveScoredDim === null
      ? 0
      : clampPct(Math.min(weightedMean, minScoredDim, sufficiencyCeiling));

  let missingMaterialCount = 0;
  let blockerMismatchCount = 0;
  let tierScoreSum = 0;
  let runtimeBackedClaims = 0;
  let allStaticOnly = claims.length > 0;
  for (const entry of claims) {
    const materialMissing =
      (entry.severity === "blocker" || entry.severity === "major") &&
      (entry.goal_result === "missing" || (protoApplicable && entry.prototype_result === "missing"));
    if (materialMissing) missingMaterialCount += 1;
    if (
      entry.severity === "blocker" &&
      (entry.goal_result === "mismatch" || (protoApplicable && entry.prototype_result === "mismatch"))
    ) {
      blockerMismatchCount += 1;
    }
    tierScoreSum += SCORECARD_EVIDENCE_TIER_SCORE[entry.evidence_tier];
    if (RUNTIME_BACKED_TIERS.includes(entry.evidence_tier)) runtimeBackedClaims += 1;
    if (entry.evidence_tier !== "static-only") allStaticOnly = false;
  }

  const coveragePct =
    input.coverage.owed > 0
      ? clampPct(Math.floor((Math.min(input.coverage.reached, input.coverage.compared) * 100) / input.coverage.owed))
      : 0;

  const evidenceTierPct =
    claims.length > 0 ? clampPct(Math.floor(tierScoreSum / claims.length)) : 0;
  const packetIntegrityPct = claims.length === 0 ? 0 : signals.packet_truncated ? 40 : 100;
  let surfaceParityPct: number;
  if (signals.surface === "visual") {
    surfaceParityPct = signals.visual_captures_paired === true ? 100 : signals.visual_captures_paired === false ? 40 : 50;
  } else {
    surfaceParityPct = signals.has_prototype ? 80 : 100;
  }

  const factorInputs: Array<{ name: ScorecardConfidenceFactor["name"]; raw_pct: number }> = [
    { name: "coverage", raw_pct: coveragePct },
    { name: "evidence_tier", raw_pct: evidenceTierPct },
    { name: "packet_integrity", raw_pct: packetIntegrityPct },
    { name: "surface_parity", raw_pct: surfaceParityPct },
  ];
  const factors: ScorecardConfidenceFactor[] = factorInputs.map((factor) => {
    const weight = SCORECARD_CONFIDENCE_WEIGHTS[factor.name];
    return {
      name: factor.name,
      weight,
      raw_pct: factor.raw_pct,
      weighted_points: factor.raw_pct * weight,
    };
  });
  const weightedPointsSum = factors.reduce((sum, factor) => sum + factor.weighted_points, 0);
  const weightedPct = clampPct(roundHalfUp(weightedPointsSum, 100));

  const caps: ScorecardCap[] = [];
  const pushCap = (code: ScorecardCapCode, detail: string): void => {
    caps.push({ code, ceiling: SCORECARD_CONFIDENCE_CAPS[code], detail });
  };
  if (claims.length === 0) {
    pushCap("empty_claims", "no claims were supplied");
  }
  if (signals.verdict === "evidence-missing") {
    pushCap("evidence_missing_verdict", "verdict is evidence-missing");
  }
  if (missingMaterialCount > 0) {
    pushCap("missing_claims", `${missingMaterialCount} material claim(s) missing`);
  }
  if ((signals.shell_less && runtimeBackedClaims === 0) || allStaticOnly) {
    pushCap(
      "shell_less_or_static_only",
      allStaticOnly ? "all claims are static-only" : "shell-less run has no runtime-backed claims",
    );
  }
  if (signals.packet_truncated) {
    pushCap("packet_truncated", "verification packet was truncated");
  }
  if (
    (signals.surface === "visual" && signals.visual_captures_paired === false) ||
    (signals.has_prototype && signals.visual_captures_paired === false)
  ) {
    pushCap("visual_unpaired", "visual captures are explicitly unpaired");
  }
  if (signals.design_metrics_hard_failures > 0) {
    pushCap(
      "design_metrics_hard_failure",
      `${signals.design_metrics_hard_failures} design-metrics hard failure(s)`,
    );
  }
  if (hasAbstainedDimension) {
    pushCap("abstained_dimension", "one or more dimensions are abstained");
  }
  if (signals.surface === "visual" && signals.visual_captures_paired === null) {
    pushCap("visual_pairing_unknown", "visual capture pairing is unknown");
  }

  let confidencePct = weightedPct;
  for (const cap of caps) {
    confidencePct = Math.min(confidencePct, cap.ceiling);
  }
  confidencePct = clampPct(confidencePct);

  return {
    score_version: VERIFICATION_SCORECARD_VERSION,
    calibration_status: VERIFICATION_SCORECARD_CALIBRATION_STATUS,
    health_pct: healthPct,
    limiting_dimension: limitingDimension,
    dimensions,
    confidence: {
      pct: confidencePct,
      tier: confidenceTierForPct(confidencePct),
      weighted_pct: weightedPct,
      factors,
    },
    caps,
    coverage: {
      owed: input.coverage.owed,
      reached: input.coverage.reached,
      compared: input.coverage.compared,
      pct: coveragePct,
    },
    diagnostics: {
      claim_count: claims.length,
      missing_material_count: missingMaterialCount,
      blocker_mismatch_count: blockerMismatchCount,
      has_abstained_dimension: hasAbstainedDimension,
      weighted_mean_pct: weightedMean,
      min_active_scored_dim: minScoredDim,
      sufficiency_ceiling: sufficiencyCeiling,
    },
    input,
  };
}

export function evaluateVerificationScorecardGate(input: {
  verdict: unknown;
  scorecard: VerificationScorecard | null | undefined;
  minConfidence?: unknown;
}): ScorecardGateResult {
  const verdict = typeof input.verdict === "string" ? input.verdict : input.verdict == null ? "" : String(input.verdict);
  const scorecard = input.scorecard ?? null;
  const minRaw = input.minConfidence === undefined ? null : input.minConfidence;
  const minEnabled = minRaw !== null;
  const minConfidence = isGateMinConfidenceValue(minRaw) ? minRaw : null;
  const confidencePct = scorecard ? scorecard.confidence.pct : null;
  const healthPct = scorecard ? scorecard.health_pct : null;

  const base = {
    verdict,
    min_confidence: minConfidence,
    confidence_pct: confidencePct,
    health_pct: healthPct,
  };

  const failed = (
    code: ScorecardGateCode,
    reason: string,
    recovery: string,
  ): ScorecardGateResult => ({
    pass: false,
    code,
    reason,
    recovery,
    ...base,
  });

  if (minEnabled && !isGateMinConfidenceValue(minRaw)) {
    return failed(
      "invalid-min-confidence",
      "minConfidence must be an integer between 0 and 100 or null",
      "Re-run with an integer --min-confidence between 0 and 100 (or omit it): mstar verify record --run <run-id> --cp <CPk> --verdict <verdict> --scorecard-file <abs-path> --min-confidence <0..100>.",
    );
  }

  if (verdict !== "on-track") {
    return failed(
      "verdict-not-on-track",
      `verdict ${verdict || "<missing>"} is not on-track`,
      "Record the actual non-on-track verdict instead of overriding it with a score: mstar verify record --run <run-id> --cp <CPk> --verdict <actual-verdict> --scorecard-file <abs-path>.",
    );
  }

  if (!scorecard) {
    if (!minEnabled) {
      return {
        pass: true,
        code: "ok-no-scorecard-advisory",
        reason: "no scorecard supplied; confidence floor is disabled",
        recovery: null,
        ...base,
      };
    }
    return failed(
      "missing-scorecard",
      "a confidence floor is enabled but no scorecard was supplied",
      "Supply a validated scorecard file or disable the floor: mstar verify record --run <run-id> --cp <CPk> --verdict <verdict> --scorecard-file <abs-path>.",
    );
  }

  if (scorecard.diagnostics.blocker_mismatch_count > 0) {
    return failed(
      "blocker-mismatch-override",
      `${scorecard.diagnostics.blocker_mismatch_count} blocker mismatch claim(s) override any passing score`,
      "Resolve every blocker mismatch and re-verify, or record the real non-on-track verdict: mstar verify record --run <run-id> --cp <CPk> --verdict <actual-verdict> --scorecard-file <abs-path>.",
    );
  }

  if (minEnabled && minConfidence !== null && scorecard.confidence.pct < minConfidence) {
    return failed(
      "confidence-below-min",
      `confidence ${scorecard.confidence.pct}% is below minConfidence ${minConfidence}%`,
      `Raise confidence to at least ${minConfidence}% by closing material missing claims and pairing visual evidence, or lower the floor: mstar verify record --run <run-id> --cp <CPk> --verdict <verdict> --scorecard-file <abs-path> --min-confidence <0..100>.`,
    );
  }

  return {
    pass: true,
    code: "ok",
    reason: "verdict, scorecard, and confidence floor all pass",
    recovery: null,
    ...base,
  };
}
