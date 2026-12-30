import { describe, expect, test } from "bun:test";
import {
  CALIBRATION_STATUSES,
  CHECK_MIN_CONFIDENCE_MAX,
  CHECK_MIN_CONFIDENCE_MIN,
  DEFAULT_FINDING_CONFIDENCE,
  DEFAULT_FINDING_EVIDENCE_TIER,
  DELIVERY_DIMENSION_BASE_WEIGHTS,
  DELIVERY_DIMENSION_KEYS,
  DELIVERY_FACTOR_CODES,
  ENVELOPE_CONFIDENCE_KEYS,
  ENVELOPE_FINDING_KEYS,
  ENVELOPE_KEYS,
  ENVELOPE_TALLY_KEYS,
  FINDING_CONFIDENCES,
  FINDING_CONFIDENCE_MAX_LENGTH,
  FINDING_EVIDENCE_TIERS,
  FINDING_EVIDENCE_TIER_MAX_LENGTH,
  REVIEW_CONFIDENCE_FACTOR_KEYS,
  REVIEW_CONFIDENCE_TIERS,
  REVIEW_CONFIDENCE_WEIGHTS,
  REVIEW_DEPTH_LEVELS,
  REVIEW_EMPIRICAL_SIGNALS,
  SCORE_VERSION_MAX_LENGTH,
  SCORING_V2_CALIBRATION_STATUS,
  SCORING_V2_CAP_CODES,
  SCORING_V2_CAPS_MAX_ITEMS,
  SCORING_V2_SCORE_VERSION,
  computeDeliveryScore,
  computePrTally,
  computeReviewConfidence,
  confidenceTierForPct,
  evaluateReviewGate,
  isCheckMinConfidenceValue,
  isSecurityContractFinding,
  isReviewSeatCoverage,
  normalizeReviewDepth,
  renderReviewMarkdown,
  renderScoreBreakdown,
  synthesizeReview,
  validateMstarReviewV1,
} from "@mstar-harness/engine/review-qc";
import type {
  DeliveryDimensionsBreakdown,
  MstarReviewTally,
  MstarReviewV1,
  ReviewGateDecision,
  ReviewGateLike,
  ReviewSeatCoverage,
  ScoringV2Signals,
} from "@mstar-harness/engine/review-qc";

const FULL_COVERAGE: ReviewSeatCoverage = {
  seatsTotal: 2,
  seatsCompleted: 2,
  stoppedReason: null,
  unreviewed: [],
};

describe("Scoring V2 constants and tuples", () => {
  test("locked beta.2 constants, closed vocabularies, and key sets", () => {
    expect(FINDING_CONFIDENCES).toEqual(["high", "medium", "low"]);
    expect(FINDING_EVIDENCE_TIERS).toEqual(["executed", "cross-file-trace", "single-file-static"]);
    expect(DEFAULT_FINDING_CONFIDENCE).toBe("medium");
    expect(DEFAULT_FINDING_EVIDENCE_TIER).toBe("single-file-static");
    expect(FINDING_CONFIDENCE_MAX_LENGTH).toBe(Math.max(...FINDING_CONFIDENCES.map((v) => v.length)));
    expect(FINDING_EVIDENCE_TIER_MAX_LENGTH).toBe(Math.max(...FINDING_EVIDENCE_TIERS.map((v) => v.length)));
    expect(REVIEW_CONFIDENCE_TIERS).toEqual(["high", "medium", "low"]);
    expect(DELIVERY_DIMENSION_KEYS).toHaveLength(4);
    expect(DELIVERY_DIMENSION_BASE_WEIGHTS).toEqual({
      correctness: 45,
      security_contracts: 25,
      spec_alignment: 15,
      verification_hygiene: 15,
    });
    expect(DELIVERY_FACTOR_CODES).toHaveLength(14);
    expect(REVIEW_CONFIDENCE_FACTOR_KEYS).toEqual(["coverage", "depth", "verification", "spec"]);
    expect(REVIEW_CONFIDENCE_WEIGHTS).toEqual({ coverage: 40, depth: 30, verification: 20, spec: 10 });
    expect(REVIEW_DEPTH_LEVELS).toEqual(["quick", "default", "deep"]);
    expect(REVIEW_EMPIRICAL_SIGNALS).toEqual([
      "executed-pass",
      "ci-pass",
      "static-only",
      "ci-fail",
      "executed-fail",
    ]);
    expect(SCORING_V2_CAP_CODES).toHaveLength(6);
    expect(SCORING_V2_CAPS_MAX_ITEMS).toBe(SCORING_V2_CAP_CODES.length);
    expect(CALIBRATION_STATUSES).toEqual(["beta", "calibrated"]);
    expect(SCORING_V2_CALIBRATION_STATUS).toBe("beta");
    expect(SCORING_V2_SCORE_VERSION).toMatch(/^[a-z0-9][a-z0-9._-]{0,31}$/);
    expect(SCORING_V2_SCORE_VERSION.length).toBeLessThanOrEqual(SCORE_VERSION_MAX_LENGTH);
    expect(ENVELOPE_CONFIDENCE_KEYS).toEqual(["pct", "tier"]);
    expect(ENVELOPE_KEYS).toHaveLength(9);
    expect(ENVELOPE_TALLY_KEYS).toHaveLength(11);
    expect(ENVELOPE_FINDING_KEYS).toHaveLength(11);
    expect(ENVELOPE_FINDING_KEYS).toContain("confidence");
    expect(ENVELOPE_FINDING_KEYS).toContain("evidence_tier");
    expect(ENVELOPE_TALLY_KEYS).toEqual([
      "verdict",
      "scorePct",
      "tally",
      "chatHeader",
      "band",
      "incomplete",
      "confidence",
      "dimensions",
      "calibration_status",
      "score_version",
      "caps",
    ]);
  });
});

describe("computeDeliveryScore — beta.2 anchors and dimensions", () => {
  test("beta.2 calibration anchors: 55, 66, 43, 56, 100, 85", () => {
    const base = { ciStatus: "green" as const, hasSpec: false, sensitiveSurface: false };

    const mustFixExecuted = computeDeliveryScore({
      ...base,
      findings: [{ mergeClass: "must-fix", confidence: "high", evidence_tier: "executed" }],
    });
    expect(mustFixExecuted.scorePct).toBe(55);
    expect(mustFixExecuted.dimensions.correctness.score).toBe(55);
    expect(mustFixExecuted.weightedMeanScore).toBe(66);
    expect(mustFixExecuted.dilutionGuardApplied).toBe(true);
    expect(mustFixExecuted.band).toBe("fail");

    const mustFixFallback = computeDeliveryScore({
      ...base,
      findings: [{ mergeClass: "must-fix" }],
    });
    expect(mustFixFallback.scorePct).toBe(66);
    expect(mustFixFallback.dimensions.correctness.score).toBe(66);
    expect(mustFixFallback.weightedMeanScore).toBe(75);

    const heroExecuted = computeDeliveryScore({
      ...base,
      findings: [
        { mergeClass: "must-fix", confidence: "high", evidence_tier: "executed" },
        { mergeClass: "should-fix", confidence: "high", evidence_tier: "executed" },
      ],
    });
    expect(heroExecuted.scorePct).toBe(43);
    expect(heroExecuted.dimensions.correctness.score).toBe(43);
    expect(heroExecuted.weightedMeanScore).toBe(57);

    const heroFallback = computeDeliveryScore({
      ...base,
      findings: [{ mergeClass: "must-fix" }, { mergeClass: "should-fix" }],
    });
    expect(heroFallback.scorePct).toBe(56);
    expect(heroFallback.dimensions.correctness.score).toBe(56);
    expect(heroFallback.weightedMeanScore).toBe(67);

    const cleanGreen = computeDeliveryScore({ ...base, findings: [] });
    expect(cleanGreen.scorePct).toBe(100);
    expect(cleanGreen.band).toBe("mergeable");
    expect(cleanGreen.dilutionGuardApplied).toBe(false);

    const cleanCiFailing = computeDeliveryScore({
      findings: [],
      ciStatus: "failing",
      hasSpec: false,
      sensitiveSurface: false,
    });
    expect(cleanCiFailing.scorePct).toBe(85);
    expect(cleanCiFailing.dimensions.verification_hygiene.score).toBe(85);
    expect(cleanCiFailing.band).toBe("good");
  });

  test("worked deduction, class caps, revalidation leftovers, D2/D3/D4 applicability", () => {
    const worked = computeDeliveryScore({
      findings: [{ mergeClass: "may-fix", confidence: "high", evidence_tier: "cross-file-trace" }],
      sensitiveSurface: false,
      hasSpec: false,
      ciStatus: "green",
    });
    expect(worked.dimensions.correctness.score).toBe(94);

    const mayFixCap = computeDeliveryScore({
      findings: Array.from({ length: 12 }, () => ({ mergeClass: "may-fix" as const })),
      sensitiveSurface: false,
      hasSpec: false,
      ciStatus: "green",
    });
    expect(mayFixCap.dimensions.correctness.score).toBe(85);
    expect(mayFixCap.factors.find((f) => f.code === "may-fix-finding")?.points).toBe(15);

    const nitCap = computeDeliveryScore({
      findings: Array.from({ length: 12 }, () => ({ mergeClass: "nit" as const })),
      sensitiveSurface: false,
      hasSpec: false,
      ciStatus: "green",
    });
    expect(nitCap.dimensions.correctness.score).toBe(92);
    expect(nitCap.factors.find((f) => f.code === "nit-finding")?.points).toBe(8);

    const leftovers = computeDeliveryScore({
      findings: [],
      revalidationLeftovers: 5,
      sensitiveSurface: false,
      hasSpec: false,
      ciStatus: "green",
    });
    expect(leftovers.dimensions.correctness.score).toBe(82);
    expect(leftovers.factors.find((f) => f.code === "revalidation-leftover")).toEqual({
      dimension: "correctness",
      code: "revalidation-leftover",
      points: 18,
      count: 5,
    });

    const d2Na = computeDeliveryScore({ findings: [], sensitiveSurface: false });
    expect(d2Na.dimensions.security_contracts).toEqual({
      applicable: false,
      weight: 25,
      score: null,
      factors: [],
    });

    const d2Active = computeDeliveryScore({
      findings: [{ mergeClass: "should-fix", category: "security" }],
      hasSpec: false,
      ciStatus: "green",
    });
    expect(d2Active.dimensions.security_contracts.applicable).toBe(true);
    expect(d2Active.dimensions.security_contracts.score).toBe(91);
    expect(d2Active.dimensions.correctness.score).toBe(91);

    const d3Na = computeDeliveryScore({ findings: [], hasSpec: false, sensitiveSurface: false });
    expect(d3Na.dimensions.spec_alignment).toEqual({ applicable: false, weight: 15, score: null, factors: [] });
    const d3Active = computeDeliveryScore({
      findings: [],
      hasSpec: true,
      sensitiveSurface: false,
      ciStatus: "green",
      unmetAc: [
        { unsafeToShip: true },
        { unsafeToShip: false, surface: "implementation" },
        { unsafeToShip: true, surface: "tests" },
      ],
    });
    expect(d3Active.dimensions.spec_alignment.score).toBe(100 - 25 - 15 - 6);
    expect(d3Active.dimensions.spec_alignment.factors).toEqual([
      "unmet-ac-unsafe",
      "unmet-ac-safe",
      "unmet-ac-non-code",
    ]);

    const d4Na = computeDeliveryScore({ findings: [], hasExecutableChanges: false });
    expect(d4Na.dimensions.verification_hygiene).toEqual({ applicable: false, weight: 15, score: null, factors: [] });
    const d4Penalties = computeDeliveryScore({
      findings: [
        { mergeClass: "nit", category: "tests" },
        { mergeClass: "nit", category: "tests" },
        { mergeClass: "nit", category: "tests" },
      ],
      sensitiveSurface: false,
      hasSpec: false,
      ciStatus: "pending",
      changeSize: { changedLines: 1200 },
    });
    expect(d4Penalties.dimensions.verification_hygiene.score).toBe(74);
    expect(d4Penalties.factors.find((f) => f.code === "ci-pending")?.points).toBe(0);
    expect(d4Penalties.factors.find((f) => f.code === "test-defect")?.points).toBe(16);

    const mechanical = computeDeliveryScore({
      findings: [],
      sensitiveSurface: false,
      hasSpec: false,
      ciStatus: "green",
      changeSize: { changedLines: 1200 },
      isMechanicalOrDocs: true,
    });
    expect(mechanical.dimensions.verification_hygiene.score).toBe(97);
    expect(mechanical.factors.find((f) => f.code === "large-change")?.points).toBe(3);

    const large = computeDeliveryScore({
      findings: [],
      sensitiveSurface: false,
      hasSpec: false,
      ciStatus: "green",
      changeSize: { changedLines: 400 },
    });
    expect(large.dimensions.verification_hygiene.score).toBe(97);
    expect(large.factors.find((f) => f.code === "large-change")?.points).toBe(3);
  });

  test("normalizes standard depth and validates inputs deterministically", () => {
    expect(normalizeReviewDepth("standard")).toBe("default");
    expect(normalizeReviewDepth(undefined)).toBe("default");
    expect(normalizeReviewDepth(null)).toBe("default");
    expect(normalizeReviewDepth("quick")).toBe("quick");
    expect(normalizeReviewDepth("deep")).toBe("deep");
    expect(() => normalizeReviewDepth("STANDARD")).toThrow(TypeError);
    expect(() => normalizeReviewDepth("")).toThrow(TypeError);

    expect(() => computeDeliveryScore({ findings: [{ mergeClass: "severe" as never }] })).toThrow(TypeError);
    expect(() =>
      computeDeliveryScore({ findings: [{ mergeClass: "nit", confidence: "HIGH" as never }] }),
    ).toThrow(/^computeDeliveryScore:/);
    expect(() =>
      computeDeliveryScore({ findings: [{ mergeClass: "nit", evidence_tier: "dynamic" as never }] }),
    ).toThrow(/^computeDeliveryScore:/);
    expect(() => computeReviewConfidence({ reviewLevel: "quick " as never })).toThrow(/^computeReviewConfidence:/);
    expect(() => computeReviewConfidence({ ciStatus: "broken" as never })).toThrow(TypeError);
    expect(() => computeReviewConfidence({ empirical: "magic" as never })).toThrow(TypeError);
    expect(() => computeReviewConfidence({ revalidationLeftovers: -1 })).toThrow(TypeError);
    expect(() => computeReviewConfidence({ revalidationLeftovers: 1.5 })).toThrow(TypeError);
    expect(() => computeReviewConfidence({ coverage: { seatsTotal: 2 } as never })).toThrow(TypeError);
    expect(() => computeReviewConfidence({ contextIncomplete: "yes" as never })).toThrow(TypeError);
    expect(() => computeDeliveryScore({ findings: "none" as never })).toThrow(TypeError);
    expect(() =>
      computeDeliveryScore({ findings: [{ mergeClass: "nit", confidence: null as never }] }),
    ).toThrow(TypeError);
    expect(() =>
      computeDeliveryScore({ findings: [{ mergeClass: "nit", evidence_tier: null as never }] }),
    ).toThrow(TypeError);
  });

  test("sensitive-surface detection uses token boundaries and shared predicate for D2", () => {
    const insensitive = computeDeliveryScore({
      findings: [{ mergeClass: "should-fix", category: "bug", file_path: "src/restore.ts", title: "authority check" }],
      hasSpec: false,
      ciStatus: "green",
    });
    expect(insensitive.dimensions.security_contracts.applicable).toBe(false);

    const storefront = computeDeliveryScore({
      findings: [{ mergeClass: "should-fix", category: "bug", file_path: "src/storefront.ts", title: "Storefront layout" }],
      hasSpec: false,
      ciStatus: "green",
    });
    expect(storefront.dimensions.security_contracts.applicable).toBe(false);

    const author = computeDeliveryScore({
      findings: [{ mergeClass: "should-fix", category: "bug", file_path: "src/author.ts", title: "Author display" }],
      hasSpec: false,
      ciStatus: "green",
    });
    expect(author.dimensions.security_contracts.applicable).toBe(false);

    for (const sensitive of [
      { file_path: "src/auth/verify.ts", title: "Digest compare" },
      { file_path: "src/store/db.ts", title: "Row lock" },
      { file_path: "src/schema.ts", title: "Schema drift" },
      { file_path: "src/hooks/useSession.ts", title: "Hook order" },
      { file_path: "openapi/contract.yaml", title: "Contract shape" },
      { file_path: "src/a.ts", title: "Auth token check" },
      { file_path: "src/auth2.ts", title: "Digest compare" },
      { file_path: "src/schema2.ts", title: "Schema drift" },
      { file_path: "v2auth", title: "Session verify" },
      { file_path: "src/auth2fa.ts", title: "Second factor" },
      { file_path: "src/a.ts", title: "Auth2 token check" },
    ]) {
      const result = computeDeliveryScore({
        findings: [{ mergeClass: "should-fix", category: "bug", ...sensitive }],
        hasSpec: false,
        ciStatus: "green",
      });
      expect(result.dimensions.security_contracts.applicable, JSON.stringify(sensitive)).toBe(true);
      expect(result.dimensions.security_contracts.factors, JSON.stringify(sensitive)).toContain("should-fix-finding");
    }

    for (const category of ["security", "migration"] as const) {
      const result = computeDeliveryScore({
        findings: [{ mergeClass: "should-fix", category, file_path: "src/a.ts", title: "Plain title" }],
        hasSpec: false,
        ciStatus: "green",
      });
      expect(result.dimensions.security_contracts.applicable, category).toBe(true);
    }
  });

  test("deterministic across key order and JSON round-trip", () => {
    const signals = {
      findings: [
        { mergeClass: "must-fix" as const, confidence: "high" as const, evidence_tier: "executed" as const },
        { mergeClass: "may-fix" as const, category: "perf" },
      ],
      ciStatus: "green" as const,
      hasSpec: true,
      sensitiveSurface: false,
      reviewLevel: "default" as const,
      changeSize: { changedLines: 200 },
    };
    const first = computeDeliveryScore(signals);
    const reordered = computeDeliveryScore({
      changeSize: { changedLines: 200 },
      reviewLevel: "default",
      sensitiveSurface: false,
      hasSpec: true,
      ciStatus: "green",
      findings: [
        { evidence_tier: "executed", confidence: "high", mergeClass: "must-fix" },
        { category: "perf", mergeClass: "may-fix" },
      ],
    });
    expect(reordered).toEqual(first);
    expect(JSON.parse(JSON.stringify(first))).toEqual(first);

    const conf = computeReviewConfidence({ coverage: FULL_COVERAGE, reviewLevel: "deep", ciStatus: "green" });
    const confRoundTrip = computeReviewConfidence(
      JSON.parse(JSON.stringify({ ciStatus: "green", reviewLevel: "deep", coverage: FULL_COVERAGE })),
    );
    expect(confRoundTrip).toEqual(conf);
  });

  test("anti-gaming: +200 changed lines stay below the dominant-dimension floor (+0) while oversized changes move the score", () => {
    const before = {
      findings: [{ mergeClass: "should-fix" as const, category: "bug" as const }],
      ciStatus: "green" as const,
      hasSpec: true,
      sensitiveSurface: false,
      coverage: FULL_COVERAGE,
      reviewLevel: "default" as const,
      changeSize: { changedLines: 200 },
    };
    const after = { ...before, changeSize: { changedLines: 400 } };
    const deliveryBefore = computeDeliveryScore(before);
    const deliveryAfter = computeDeliveryScore(after);
    const confBefore = computeReviewConfidence(before);
    const confAfter = computeReviewConfidence(after);
    expect(deliveryBefore.dimensions.verification_hygiene.score).toBe(100);
    expect(deliveryAfter.dimensions.verification_hygiene.score).toBe(97);
    expect(deliveryAfter.factors.map((factor) => factor.code)).toContain("large-change");
    expect(deliveryAfter.scorePct - deliveryBefore.scorePct).toBe(0);
    expect(confAfter.pct - confBefore.pct).toBe(0);
    expect(confAfter.tier).toBe(confBefore.tier);

    const oversized = computeDeliveryScore({
      ...before,
      changeSize: { changedLines: 1200 },
      isMechanicalOrDocs: false,
    });
    expect(oversized.factors.map((factor) => factor.code)).toContain("oversized-change");
    expect(oversized.scorePct).toBeLessThan(deliveryBefore.scorePct);

    const withTestDefect = computeDeliveryScore({
      ...before,
      findings: [{ mergeClass: "nit", category: "tests" }],
    });
    expect(withTestDefect.scorePct).toBeLessThanOrEqual(
      computeDeliveryScore({ ...before, findings: [] }).scorePct,
    );
  });

  test("two must-fix findings deduct 45 then 15 each (not compounded)", () => {
    const result = computeDeliveryScore({
      findings: [
        { mergeClass: "must-fix", confidence: "high", evidence_tier: "executed" },
        { mergeClass: "must-fix", confidence: "high", evidence_tier: "executed" },
      ],
      sensitiveSurface: false,
      hasSpec: false,
      ciStatus: "green",
    });
    expect(result.dimensions.correctness.score).toBe(40);
    expect(result.weightedMeanScore).toBe(55);
    expect(result.scorePct).toBe(40);
  });

  test("deductions are independent of finding array order within each class", () => {
    const base = { sensitiveSurface: false, hasSpec: false, ciStatus: "green" as const };
    const high = { mergeClass: "may-fix" as const, confidence: "high" as const, evidence_tier: "executed" as const };
    const low = { mergeClass: "may-fix" as const, confidence: "low" as const, evidence_tier: "executed" as const };
    const mayFixForward = computeDeliveryScore({ ...base, findings: [high, low] });
    const mayFixReverse = computeDeliveryScore({ ...base, findings: [low, high] });
    expect(mayFixReverse.scorePct).toBe(mayFixForward.scorePct);
    expect(mayFixReverse.dimensions).toEqual(mayFixForward.dimensions);

    const mustFixHigh = { mergeClass: "must-fix" as const, confidence: "high" as const, evidence_tier: "executed" as const };
    const mustFixLow = { mergeClass: "must-fix" as const, confidence: "low" as const, evidence_tier: "executed" as const };
    const mustFixForward = computeDeliveryScore({ ...base, findings: [mustFixHigh, mustFixLow] });
    const mustFixReverse = computeDeliveryScore({ ...base, findings: [mustFixLow, mustFixHigh] });
    expect(mustFixReverse.scorePct).toBe(mustFixForward.scorePct);
    expect(mustFixReverse.dimensions).toEqual(mustFixForward.dimensions);
  });
});

describe("computeReviewConfidence — factors, caps, and 64-combination invariants", () => {
  test("worked factor examples and zero preservation", () => {
    const fullSpec = computeReviewConfidence({
      coverage: FULL_COVERAGE,
      reviewLevel: "default",
      ciStatus: "green",
      hasSpec: true,
    });
    expect(fullSpec.factors.map((f) => [f.factor, f.score])).toEqual([
      ["coverage", 100],
      ["depth", 75],
      ["verification", 70],
      ["spec", 100],
    ]);
    expect(fullSpec.rawPct).toBe(87);
    expect(fullSpec.pct).toBe(87);
    expect(fullSpec.tier).toBe("high");
    expect(fullSpec.caps).toEqual([]);

    const noSpec = computeReviewConfidence({
      coverage: FULL_COVERAGE,
      reviewLevel: "default",
      ciStatus: "green",
      hasSpec: false,
      sensitiveSurface: false,
    });
    expect(noSpec.pct).toBe(85);
    expect(noSpec.tier).toBe("high");
    expect(noSpec.factors.find((f) => f.factor === "spec")).toEqual({ factor: "spec", weight: 0, score: 0 });

    const cleanSensitiveAwaitingCi = computeReviewConfidence({
      coverage: FULL_COVERAGE,
      reviewLevel: "default",
      empirical: "static-only",
      hasSpec: false,
      sensitiveSurface: true,
    });
    expect(cleanSensitiveAwaitingCi.rawPct).toBe(78);
    expect(cleanSensitiveAwaitingCi.pct).toBe(78);
    expect(cleanSensitiveAwaitingCi.tier).toBe("medium");
    expect(cleanSensitiveAwaitingCi.caps).toEqual([]);

    const highRiskFailingCi = computeReviewConfidence({
      coverage: FULL_COVERAGE,
      reviewLevel: "default",
      ciStatus: "failing",
      hasSpec: false,
      sensitiveSurface: true,
    });
    expect(highRiskFailingCi.pct).toBe(78);
    expect(highRiskFailingCi.caps).toEqual(["high-risk-unverified"]);

    const incomplete = computeReviewConfidence({
      verdict: "incomplete",
      incomplete: { reason: "stopped", unscanned: [] },
      diffBasisReadable: false,
      reviewLevel: "quick",
      ciStatus: "failing",
      sensitiveSurface: true,
    });
    expect(incomplete.factors[0]!.score).toBe(10);
    expect(incomplete.caps).toContain("incomplete-verdict");
    expect(incomplete.pct).toBeLessThanOrEqual(40);
    expect(incomplete.tier).toBe("low");

    const depthDeep = computeReviewConfidence({ reviewLevel: "deep", securitySeatIncluded: false });
    expect(depthDeep.factors[1]!.score).toBe(90);
    const depthDeepDefault = computeReviewConfidence({ reviewLevel: "deep" });
    expect(depthDeepDefault.factors[1]!.score).toBe(100);
    const quick = computeReviewConfidence({ reviewLevel: "quick" });
    expect(quick.factors[1]!.score).toBe(40);
    expect(quick.caps).toEqual(["quick-depth"]);
    expect(confidenceTierForPct(0)).toBe("low");
    expect(confidenceTierForPct(59)).toBe("low");
    expect(confidenceTierForPct(60)).toBe("medium");
    expect(confidenceTierForPct(79)).toBe("medium");
    expect(confidenceTierForPct(80)).toBe("high");
    expect(() => confidenceTierForPct(-1)).toThrow(TypeError);
    expect(() => confidenceTierForPct(100.5)).toThrow(TypeError);
  });

  test("all 64 cap bitmask combinations satisfy tier/pct invariants", () => {
    const partialCoverage: ReviewSeatCoverage = {
      seatsTotal: 3,
      seatsCompleted: 1,
      stoppedReason: "cap",
      unreviewed: [{ seat: "sec", scope: ["src/auth"], reason: "cap" }],
    };
    for (let mask = 0; mask < 1 << SCORING_V2_CAP_CODES.length; mask += 1) {
      const active = SCORING_V2_CAP_CODES.filter((_, index) => (mask & (1 << index)) !== 0);
      const signals: ScoringV2Signals = {
        verdict: active.includes("incomplete-verdict") ? "incomplete" : "ship it",
        ...(active.includes("incomplete-verdict")
          ? { incomplete: { reason: "stopped", unscanned: [] } }
          : {}),
        coverage: active.includes("partial-seat-coverage") ? partialCoverage : FULL_COVERAGE,
        truncatedScopes: active.includes("truncated-scopes") ? ["src/auth"] : [],
        contextIncomplete: active.includes("context-incomplete"),
        reviewLevel: active.includes("quick-depth") ? "quick" : "deep",
        highRiskUnverified: active.includes("high-risk-unverified"),
        ciStatus: "green",
        hasSpec: true,
        sensitiveSurface: false,
      };
      const result = computeReviewConfidence(signals);
      expect(result.caps).toEqual(active);
      expect(Number.isInteger(result.pct)).toBe(true);
      expect(result.pct).toBeGreaterThanOrEqual(0);
      expect(result.pct).toBeLessThanOrEqual(100);
      expect(confidenceTierForPct(result.pct)).toBe(result.tier);
      if (active.includes("incomplete-verdict")) {
        expect(result.pct).toBeLessThanOrEqual(40);
        expect(result.tier).toBe("low");
      } else {
        for (const mediumCap of [
          "partial-seat-coverage",
          "truncated-scopes",
          "context-incomplete",
          "quick-depth",
        ] as const) {
          if (active.includes(mediumCap)) {
            expect(result.pct).toBeLessThanOrEqual(65);
            expect(result.tier).not.toBe("high");
          }
        }
        if (active.includes("high-risk-unverified")) {
          expect(result.pct).toBeLessThanOrEqual(79);
          expect(result.tier).not.toBe("high");
        }
      }
      if (active.length === 0) expect(result.pct).toBe(result.rawPct);
    }
  });
});

describe("isReviewSeatCoverage accept/reject matrix", () => {
  const valid: ReviewSeatCoverage = {
    seatsTotal: 2,
    seatsCompleted: 1,
    stoppedReason: "failed",
    unreviewed: [{ seat: "sec-auth", scope: ["src/auth", "src/session.ts"], reason: "failed:timeout" }],
  };

  test("accepts exact closed shape with array scopes and rejects every malformed variant", () => {
    expect(isReviewSeatCoverage(valid)).toBe(true);
    expect(isReviewSeatCoverage({ ...valid, unreviewed: [] })).toBe(true);
    expect(isReviewSeatCoverage({ ...valid, seatsCompleted: 2, stoppedReason: null })).toBe(true);

    const rejects: unknown[] = [
      null,
      undefined,
      [],
      "coverage",
      {},
      { ...valid, extra: true },
      { seatsTotal: 2, seatsCompleted: 1, stoppedReason: null },
      { ...valid, seatsTotal: 0 },
      { ...valid, seatsTotal: 2.5 },
      { ...valid, seatsCompleted: 3 },
      { ...valid, seatsCompleted: -1 },
      { ...valid, stoppedReason: "timeout" },
      { ...valid, unreviewed: "none" },
      { ...valid, unreviewed: [{ seat: "s", scope: "src/auth", reason: "cap" }] },
      { ...valid, unreviewed: [{ seat: "s", scope: [1], reason: "cap" }] },
      { ...valid, unreviewed: [{ seat: "  ", scope: ["a"], reason: "cap" }] },
      { ...valid, unreviewed: [{ seat: "s", scope: ["a"], reason: "" }] },
      { ...valid, unreviewed: [{ seat: "s", scope: ["a"], reason: "cap", extra: 1 }] },
      { ...valid, unreviewed: [{ seat: "s", scope: ["a"] }] },
    ];
    for (const candidate of rejects) {
      expect(isReviewSeatCoverage(candidate), JSON.stringify(candidate)).toBe(false);
    }
  });
});

describe("synthesizeReview and validateMstarReviewV1 — Scoring V2 compatibility", () => {
  test("legacy synthesizeReview without scoring is byte-identical and carries no V2 keys", () => {
    const input = {
      findings: [
        {
          mergeClass: "should-fix" as const,
          category: "bug",
          file_path: "src/a.ts",
          title: "Off-by-one",
          body: "See `src/a.ts:12`.",
        },
      ],
      summary_md: "One issue.",
    };
    const envelope = synthesizeReview(input);
    expect(JSON.stringify(envelope)).toBe(
      JSON.stringify({
        schema: "mstar.review/v1",
        verdict: "needs fixes",
        tally: computePrTally({ findings: input.findings }),
        findings: [
          {
            mergeClass: "should-fix",
            category: "bug",
            file_path: "src/a.ts",
            title: "Off-by-one",
            body: "See `src/a.ts:12`.",
          },
        ],
        summary_md: "One issue.",
      }),
    );
    expect(envelope.tally?.confidence).toBeUndefined();
    expect(envelope.tally?.dimensions).toBeUndefined();
    expect(envelope.tally?.calibration_status).toBeUndefined();
    expect(envelope.tally?.score_version).toBeUndefined();
    expect(envelope.tally?.caps).toBeUndefined();
    expect(validateMstarReviewV1(envelope)).toEqual({ ok: true, violations: [] });
  });

  test("scoring-only unmetAc and incomplete drive the authoritative verdict, tally, and envelope", () => {
    const scoringUnmet = synthesizeReview({
      findings: [],
      scoring: { unmetAc: [{ unsafeToShip: true }] },
    });
    expect(scoringUnmet.verdict).toBe("blocked");
    expect(scoringUnmet.tally?.verdict).toBe("blocked");
    expect(scoringUnmet.tally?.tally.mustFix).toBe(1);
    expect(validateMstarReviewV1(scoringUnmet)).toEqual({ ok: true, violations: [] });
    expect(
      synthesizeReview({
        findings: [],
        unmetAc: [{ unsafeToShip: true }],
        scoring: {},
      }),
    ).toEqual(scoringUnmet);

    const scoringIncomplete = synthesizeReview({
      findings: [],
      scoring: { incomplete: { reason: "x", unscanned: ["src/a"] } },
    });
    expect(scoringIncomplete.verdict).toBe("incomplete");
    expect(scoringIncomplete.incomplete).toEqual({ reason: "x", unscanned: ["src/a"] });
    expect(scoringIncomplete.tally?.incomplete).toEqual(scoringIncomplete.incomplete);
    expect(validateMstarReviewV1(scoringIncomplete)).toEqual({ ok: true, violations: [] });
    expect(
      synthesizeReview({
        findings: [],
        incomplete: { reason: "x", unscanned: ["src/a"] },
        scoring: {},
      }),
    ).toEqual(scoringIncomplete);
  });

  test("synthesizeReview with scoring emits consistent V2 fields and keeps the verdict override invariant", () => {
    const findings = [
      {
        mergeClass: "must-fix" as const,
        category: "security" as const,
        file_path: "src/auth/verify.ts",
        title: "Digest compare",
        body: "Non-constant time.",
        confidence: "high" as const,
        evidence_tier: "executed" as const,
      },
      {
        mergeClass: "may-fix" as const,
        category: "perf" as const,
        file_path: "src/cache/manifest.ts",
        title: "Cache manifest",
        body: "Re-parses manifest.",
        confidence: "high" as const,
        evidence_tier: "cross-file-trace" as const,
      },
    ];
    const envelope = synthesizeReview({
      findings,
      summary_md: "One blocker.",
      scoring: { coverage: FULL_COVERAGE, reviewLevel: "default", ciStatus: "green", hasSpec: true },
    });
    expect(envelope.verdict).toBe("blocked");
    expect(envelope.tally?.verdict).toBe("blocked");
    expect(envelope.tally?.scorePct).toBe(49);
    expect(envelope.tally?.dimensions?.correctness.score).toBe(49);
    expect(envelope.tally?.dimensions?.security_contracts.score).toBe(55);
    expect(envelope.tally?.band).toBe("fail");
    expect(envelope.tally?.confidence?.pct).toBe(87);
    expect(envelope.tally?.confidence?.tier).toBe("high");
    expect(envelope.tally?.calibration_status).toBe(SCORING_V2_CALIBRATION_STATUS);
    expect(envelope.tally?.score_version).toBe(SCORING_V2_SCORE_VERSION);
    expect(envelope.tally?.caps).toBeUndefined();
    expect(envelope.tally?.chatHeader).toContain("blocked \u00b7 49% (fail)");
    expect(envelope.findings[0]).toMatchObject({ confidence: "high", evidence_tier: "executed" });
    expect(envelope.findings[1]).not.toHaveProperty("evidence_tier", undefined);
    expect(validateMstarReviewV1(envelope)).toEqual({ ok: true, violations: [] });

    const incomplete = synthesizeReview({
      findings: [{ mergeClass: "may-fix", category: "perf", file_path: "src/a.ts", title: "T", body: "B" }],
      incomplete: { reason: "seat timed out", unscanned: ["src/auth"] },
      truncated_scopes: ["src/auth/legacy.ts"],
      scoring: { reviewLevel: "quick", ciStatus: "none", hasSpec: true, sensitiveSurface: true },
    });
    expect(incomplete.verdict).toBe("incomplete");
    expect(incomplete.tally?.confidence).toEqual({ pct: incomplete.tally!.confidence!.pct, tier: "low" });
    expect(incomplete.tally!.confidence!.pct).toBeLessThanOrEqual(40);
    expect(incomplete.tally?.caps).toEqual([
      "incomplete-verdict",
      "truncated-scopes",
      "quick-depth",
    ]);
    expect(validateMstarReviewV1(incomplete)).toEqual({ ok: true, violations: [] });

    const incompleteWithFailingCi = synthesizeReview({
      findings: [{ mergeClass: "may-fix", category: "perf", file_path: "src/a.ts", title: "T", body: "B" }],
      incomplete: { reason: "seat timed out", unscanned: ["src/auth"] },
      truncated_scopes: ["src/auth/legacy.ts"],
      scoring: { reviewLevel: "quick", ciStatus: "failing", hasSpec: true, sensitiveSurface: true },
    });
    expect(incompleteWithFailingCi.tally?.caps).toEqual([
      "incomplete-verdict",
      "truncated-scopes",
      "quick-depth",
      "high-risk-unverified",
    ]);

    const mergedTruncated = synthesizeReview({
      findings: [],
      truncated_scopes: ["src/a.ts"],
      scoring: {
        truncatedScopes: [],
        coverage: FULL_COVERAGE,
        reviewLevel: "default",
        ciStatus: "green",
        hasSpec: true,
      },
    });
    expect(mergedTruncated.tally?.caps).toContain("truncated-scopes");
    expect(mergedTruncated.tally!.confidence!.pct).toBeLessThanOrEqual(65);
    expect(mergedTruncated.tally!.confidence!.tier).not.toBe("high");
    expect(mergedTruncated.truncated_scopes).toEqual(["src/a.ts"]);

    expect(() =>
      synthesizeReview({
        findings: [],
        unmetAc: [{ unsafeToShip: true }],
        scoring: { unmetAc: [{ unsafeToShip: false }] },
      }),
    ).toThrow(TypeError);
    expect(() =>
      synthesizeReview({
        findings: [],
        incomplete: { reason: "a", unscanned: [] },
        scoring: { incomplete: { reason: "b", unscanned: [] } },
      }),
    ).toThrow(TypeError);
    expect(() =>
      synthesizeReview({
        findings: [{ mergeClass: "nit", title: "T", body: "B", confidence: "HIGH" as never }],
        scoring: {},
      }),
    ).toThrow(TypeError);
    expect(() =>
      synthesizeReview({
        findings: [{ mergeClass: "nit", title: "T", body: "B", evidence_tier: "dynamic" as never }],
        scoring: {},
      }),
    ).toThrow(TypeError);
    expect(() =>
      synthesizeReview({ findings: [], scoring: { truncatedScopes: ["src/a\nb"] } }),
    ).toThrow(TypeError);
    expect(() => computeReviewConfidence({ truncatedScopes: ["src/a\nb"] })).toThrow(TypeError);
    const multiScope = synthesizeReview({
      findings: [],
      scoring: {
        truncatedScopes: ["src/a", "src/b"],
        coverage: FULL_COVERAGE,
        reviewLevel: "default",
        ciStatus: "green",
        hasSpec: true,
      },
    });
    expect(multiScope.truncated_scopes).toEqual(["src/a", "src/b"]);
    expect(validateMstarReviewV1(multiScope)).toEqual({ ok: true, violations: [] });
  });

  test(">=100 deterministic signal combinations pass validateMstarReviewV1", () => {
    const coverages: (ReviewSeatCoverage | null)[] = [
      null,
      FULL_COVERAGE,
      { seatsTotal: 3, seatsCompleted: 1, stoppedReason: "cap", unreviewed: [{ seat: "s", scope: ["src"], reason: "cap" }] },
    ];
    const levels = ["quick", "default", "deep"] as const;
    const ciStatuses = ["green", "failing", "pending", "none"] as const;
    const findingSets = [
      [] as const,
      [{ mergeClass: "must-fix" as const, category: "security" as const, file_path: "src/auth.ts", title: "t", body: "b" }],
      [
        { mergeClass: "should-fix" as const, category: "bug" as const, file_path: "src/a.ts", title: "t", body: "b" },
        { mergeClass: "may-fix" as const, category: "perf" as const, file_path: "src/b.ts", title: "t", body: "b" },
        { mergeClass: "nit" as const, category: "tests" as const, file_path: "src/c.test.ts", title: "t", body: "b" },
      ],
    ];
    let count = 0;
    for (const coverage of coverages) {
      for (const reviewLevel of levels) {
        for (const ciStatus of ciStatuses) {
          for (const findings of findingSets) {
            for (const incomplete of [false, true]) {
              const envelope = synthesizeReview({
                findings,
                ...(incomplete ? { incomplete: { reason: "stopped", unscanned: ["src/x"] } } : {}),
                scoring: { coverage, reviewLevel, ciStatus, hasSpec: count % 2 === 0 },
              });
              const gate = validateMstarReviewV1(envelope);
              expect(gate.ok, JSON.stringify(envelope)).toBe(true);
              count += 1;
            }
          }
        }
      }
    }
    expect(count).toBeGreaterThanOrEqual(100);
  });

  test("validator accept/reject matrix for V2 fields and legacy V1", () => {
    const base = synthesizeReview({
      findings: [{ mergeClass: "may-fix", category: "perf", file_path: "src/a.ts", title: "T", body: "B" }],
      scoring: { coverage: FULL_COVERAGE, reviewLevel: "default", ciStatus: "green", hasSpec: true },
    });
    expect(validateMstarReviewV1(base)).toEqual({ ok: true, violations: [] });
    expect(validateMstarReviewV1({ ...base, findings: [{ ...base.findings[0], confidence: "high", evidence_tier: "executed" }] }).ok).toBe(true);

    const codesOf = (doc: unknown): string[] => {
      const gate = validateMstarReviewV1(doc);
      return gate.ok ? [] : gate.violations.map((v) => v.code);
    };
    const withTally = (patch: Record<string, unknown>): MstarReviewV1 => ({
      ...base,
      tally: { ...base.tally!, ...patch } as MstarReviewTally,
    });

    for (const key of ["confidence", "dimensions", "calibration_status", "score_version", "caps"]) {
      expect(codesOf(withTally({ [key]: null })), key).toContain("review.tally-malformed");
    }
    expect(codesOf(withTally({ confidence: { pct: 85, tier: "low" } }))).toContain("review.tally-malformed");
    expect(codesOf(withTally({ confidence: { pct: 84.5, tier: "high" } }))).toContain("review.tally-malformed");
    expect(codesOf(withTally({ confidence: { pct: -1, tier: "low" } }))).toContain("review.tally-malformed");
    expect(codesOf(withTally({ confidence: { pct: 85 } }))).toContain("review.tally-malformed");
    expect(codesOf(withTally({ confidence: { pct: 85, tier: "High" } }))).toContain("review.tally-malformed");
    expect(codesOf(withTally({ confidence: { pct: 0, tier: "low" } }))).toEqual([]);
    expect(codesOf(withTally({ confidence: { pct: 85, tier: "high", extra: 1 } }))).toContain("review.tally-malformed");

    const dims = base.tally!.dimensions!;
    expect(codesOf(withTally({ dimensions: { ...dims, extra: dims.correctness } }))).toContain("review.tally-malformed");
    const { correctness: _dropped, ...missingDim } = dims;
    expect(codesOf(withTally({ dimensions: missingDim }))).toContain("review.tally-malformed");
    const withDim = (patch: Record<string, unknown>) =>
      withTally({ dimensions: { ...dims, correctness: { ...dims.correctness, ...patch } } });
    expect(codesOf(withDim({ applicable: false, score: 100 }))).toContain("review.tally-malformed");
    expect(codesOf(withDim({ applicable: true, score: null }))).toContain("review.tally-malformed");
    expect(codesOf(withDim({ weight: 0 }))).toContain("review.tally-malformed");
    expect(codesOf(withDim({ factors: ["unknown-code"] }))).toContain("review.tally-malformed");
    expect(codesOf(withDim({ factors: ["nit-finding", "nit-finding"] }))).toContain("review.tally-malformed");

    expect(codesOf(withTally({ calibration_status: "experimental" }))).toContain("review.tally-malformed");
    expect(codesOf(withTally({ score_version: "Bad Version!" }))).toContain("review.tally-malformed");
    expect(codesOf(withTally({ score_version: "a".repeat(33) }))).toContain("review.tally-malformed");
    expect(codesOf(withTally({ caps: ["unknown-cap"] }))).toContain("review.tally-malformed");
    expect(codesOf(withTally({ caps: ["quick-depth", "quick-depth"] }))).toContain("review.tally-malformed");
    expect(codesOf(withTally({ caps: Array.from({ length: 7 }, () => "quick-depth") }))).toContain("review.tally-malformed");
    expect(codesOf(withTally({ caps: [] }))).toEqual([]);

    const withFinding = (patch: Record<string, unknown>): MstarReviewV1 => ({
      ...base,
      findings: [{ ...base.findings[0], ...patch }],
    });
    expect(codesOf(withFinding({ confidence: "HIGH" }))).toContain("review.invalid-finding-confidence");
    expect(codesOf(withFinding({ confidence: "medium " }))).toContain("review.invalid-finding-confidence");
    expect(codesOf(withFinding({ confidence: null }))).toContain("review.invalid-finding-confidence");
    expect(codesOf(withFinding({ confidence: true }))).toContain("review.invalid-finding-confidence");
    expect(codesOf(withFinding({ evidence_tier: "dynamic" }))).toContain("review.invalid-evidence-tier");
    expect(codesOf(withFinding({ evidence_tier: "cross_file_trace" }))).toContain("review.invalid-evidence-tier");
    expect(codesOf(withFinding({ evidence_tier: null }))).toContain("review.invalid-evidence-tier");
    expect(codesOf({ ...base, confidence: { pct: 85, tier: "high" } })).toContain("review.unknown-key");

    expect(
      validateMstarReviewV1({
        schema: "mstar.review/v1",
        verdict: "ship it",
        tally: {
          verdict: "ship it",
          scorePct: 0,
          tally: { mustFix: 0, shouldFix: 0, nit: 0 },
          chatHeader: "ship it \u00b7 0% (fail)\nmust-fix=0 should-fix=0 may-fix=0 nit=0",
        },
        findings: [],
      }),
    ).toEqual({ ok: true, violations: [] });
  });

  test("renders zero score and zero confidence without treating them as absent", () => {
    const envelope = synthesizeReview({
      findings: [],
      scoring: {
        verdict: "incomplete",
        incomplete: { reason: "stopped", unscanned: [] },
        diffBasisReadable: false,
      },
    });
    expect(envelope.tally?.confidence?.pct).toBeGreaterThanOrEqual(0);
    const zero: MstarReviewV1 = {
      ...envelope,
      tally: {
        ...envelope.tally!,
        scorePct: 0,
        confidence: { pct: 0, tier: "low" },
      },
    };
    const body = renderReviewMarkdown(zero);
    expect(body.split("\n")[0]).toBe("## \u23F8\uFE0F Verdict: `incomplete` \u00b7 0 / 100 (partial)");
    expect(body).toContain("- Review confidence: 0% (Low)");
    expect(body).toContain("- Delivery score cap: 80 (see confidence limits).");
  });
});

describe("evaluateReviewGate — 22-row truth table and Override Invariant", () => {
  const G0: ReviewGateLike = { minScore: 80, passVerdicts: ["ship it"] };
  const G0Null: ReviewGateLike = { minScore: 80, passVerdicts: ["ship it"], minConfidence: null };
  const G70: ReviewGateLike = { minScore: 80, passVerdicts: ["ship it"], minConfidence: 70 };
  const G0C: ReviewGateLike = { minScore: 80, passVerdicts: ["ship it"], minConfidence: 0 };
  const S0: ReviewGateLike = { minScore: 0, passVerdicts: ["ship it"], minConfidence: 0 };

  test("22-row truth table with bounded ASCII confidenceNote", () => {
    const rows: Array<{
      label: string;
      gate: ReviewGateLike | null;
      review: Parameters<typeof evaluateReviewGate>[1];
      pass: boolean;
      note: string;
    }> = [
      { label: "1 G0 disabled ship it 80 conf 84 high", gate: G0, review: { verdict: "ship it", scorePct: 80, confidence: { pct: 84, tier: "high" } }, pass: true, note: ", confidence 84% (high)" },
      { label: "2 G0 null disabled legacy missing confidence", gate: G0Null, review: { verdict: "ship it", scorePct: 85 }, pass: true, note: "" },
      { label: "3 G0 scorePct 0 below floor", gate: G0, review: { verdict: "ship it", scorePct: 0 }, pass: false, note: "" },
      { label: "4 S0 zero score and zero confidence non-null", gate: S0, review: { verdict: "ship it", scorePct: 0, confidence: { pct: 0, tier: "low" } }, pass: true, note: ", confidence 0% (low)" },
      { label: "5 G0 scorePct null early failure", gate: G0, review: { verdict: "ship it", scorePct: null, confidence: { pct: 90, tier: "high" } }, pass: false, note: ", confidence 90% (high)" },
      { label: "6 G70 missing confidence fails closed", gate: G70, review: { verdict: "ship it", scorePct: 95 }, pass: false, note: ", confidence missing (min 70)" },
      { label: "7 G70 inclusive boundary 70", gate: G70, review: { verdict: "ship it", scorePct: 95, confidence: { pct: 70, tier: "medium" } }, pass: true, note: ", confidence 70% (medium)" },
      { label: "8 G70 below floor 69", gate: G70, review: { verdict: "ship it", scorePct: 95, confidence: { pct: 69, tier: "medium" } }, pass: false, note: ", confidence 69% (medium) below min 70" },
      { label: "9 G70 high confidence 90", gate: G70, review: { verdict: "ship it", scorePct: 95, confidence: { pct: 90, tier: "high" } }, pass: true, note: ", confidence 90% (high)" },
      { label: "10 G0C enabled zero floor missing confidence", gate: G0C, review: { verdict: "ship it", scorePct: 90 }, pass: false, note: ", confidence missing (min 0)" },
      { label: "11 G0C explicit pct 0 satisfies 0 floor", gate: G0C, review: { verdict: "ship it", scorePct: 90, confidence: { pct: 0, tier: "low" } }, pass: true, note: ", confidence 0% (low)" },
      { label: "12 G70 malformed confidence fails closed", gate: G70, review: { verdict: "ship it", scorePct: 95, confidence: { pct: null, tier: "high" } as never }, pass: false, note: ", confidence missing (min 70)" },
      { label: "13 needs fixes high score/confidence vetoed", gate: G70, review: { verdict: "needs fixes", scorePct: 95, confidence: { pct: 95, tier: "high" } }, pass: false, note: ", confidence 95% (high)" },
      { label: "14 wide passVerdicts cannot override needs fixes", gate: { minScore: 80, passVerdicts: ["ship it", "needs fixes"], minConfidence: 70 }, review: { verdict: "needs fixes", scorePct: 95, confidence: { pct: 95, tier: "high" } }, pass: false, note: ", confidence 95% (high)" },
      { label: "15 blocked never passes despite passVerdicts", gate: { minScore: 80, passVerdicts: ["ship it", "blocked"], minConfidence: 70 }, review: { verdict: "blocked", scorePct: 100, confidence: { pct: 100, tier: "high" } }, pass: false, note: ", confidence 100% (high)" },
      { label: "16 incomplete never passes despite passVerdicts", gate: { minScore: 80, passVerdicts: ["ship it", "incomplete"], minConfidence: 70 }, review: { verdict: "incomplete", scorePct: 100, confidence: { pct: 90, tier: "high" } }, pass: false, note: ", confidence 90% (high)" },
      { label: "17 legacy incomplete verdict not in passVerdicts", gate: G0, review: { verdict: "incomplete", scorePct: 86 }, pass: false, note: "" },
      { label: "18 G70 needs fixes low score missing confidence", gate: G70, review: { verdict: "needs fixes", scorePct: 60 }, pass: false, note: ", confidence missing (min 70)" },
      { label: "19 G70 null score early unreadable branch", gate: G70, review: { verdict: "ship it", scorePct: null }, pass: false, note: ", confidence missing (min 70)" },
      { label: "20 unreadable stored gate fails closed", gate: null, review: { verdict: "ship it", scorePct: 95, confidence: { pct: 95, tier: "high" } }, pass: false, note: "" },
      { label: "21 invalid runtime minConfidence 120 fails closed", gate: { minScore: 80, passVerdicts: ["ship it"], minConfidence: 120 }, review: { verdict: "ship it", scorePct: 95, confidence: { pct: 95, tier: "high" } }, pass: false, note: ", invalid minConfidence gate" },
      { label: "22 inherited baseline confidence 60 below min 70", gate: G70, review: { verdict: "ship it", scorePct: 85, confidence: { pct: 60, tier: "medium" } }, pass: false, note: ", confidence 60% (medium) below min 70" },
    ];
    expect(rows).toHaveLength(22);
    for (const row of rows) {
      const decision = evaluateReviewGate(row.gate, row.review);
      expect(decision.pass, row.label).toBe(row.pass);
      expect(decision.confidenceNote, row.label).toBe(row.note);
      expect(decision.confidenceNote.length, row.label).toBeLessThanOrEqual(45);
      expect(/^[\x20-\x7e]*$/.test(decision.confidenceNote), row.label).toBe(true);
      if (row.pass) expect(decision.reasons).toEqual([]);
      else expect(decision.reasons.length).toBeGreaterThan(0);
    }

    const invalidRuntime = evaluateReviewGate(
      { minScore: 80, passVerdicts: ["ship it"], minConfidence: 50.5 },
      { verdict: "ship it", scorePct: 95 },
    );
    expect(invalidRuntime.pass).toBe(false);
    expect(invalidRuntime.confidenceNote).toBe(", invalid minConfidence gate");

    const unreadableReview = evaluateReviewGate(G0, null);
    expect(unreadableReview.pass).toBe(false);
    expect(unreadableReview.reasons).toEqual(["review is unreadable"]);
    expect(unreadableReview.confidenceNote).toBe("");

    const incoherentConfidence = evaluateReviewGate(
      { minScore: 80, passVerdicts: ["ship it"], minConfidence: 80 },
      { verdict: "ship it", scorePct: 95, confidence: { pct: 85, tier: "low" } },
    );
    expect(incoherentConfidence.pass).toBe(false);
    expect(incoherentConfidence.confidenceNote).toBe(", confidence missing (min 80)");
  });

  test("null/undefined/malformed review fails closed without throwing", () => {
    for (const review of [
      null,
      undefined,
      {},
      { verdict: 7, scorePct: 95 },
      { verdict: "ship it" },
      { verdict: "ship it", scorePct: "95" },
      { verdict: "ship it", scorePct: 95.5 },
      { verdict: "ship it", scorePct: Number.NaN },
    ]) {
      let decision: ReviewGateDecision | undefined;
      expect(() => {
        decision = evaluateReviewGate(G70, review as never);
      }, String(review)).not.toThrow();
      expect(decision, String(review)).toEqual({
        pass: false,
        reasons: ["review is unreadable"],
        confidenceNote: "",
      });
    }
  });

  test("null/undefined/malformed gate fails closed without throwing", () => {
    const review = { verdict: "ship it", scorePct: 95, confidence: { pct: 95, tier: "high" as const } };
    for (const gate of [null, undefined, {}, { minScore: 80 }, { passVerdicts: ["ship it"] }]) {
      let decision: ReviewGateDecision | undefined;
      expect(() => {
        decision = evaluateReviewGate(gate as never, review);
      }, String(gate)).not.toThrow();
      expect(decision, String(gate)).toEqual({
        pass: false,
        reasons: ["review gate is unreadable"],
        confidenceNote: "",
      });
    }
  });

  test("isCheckMinConfidenceValue boundary matrix", () => {
    expect(CHECK_MIN_CONFIDENCE_MIN).toBe(0);
    expect(CHECK_MIN_CONFIDENCE_MAX).toBe(100);
    for (const valid of [0, 1, 50, 100]) expect(isCheckMinConfidenceValue(valid)).toBe(true);
    for (const invalid of [-1, 101, 50.5, NaN, Infinity, null, undefined, "80", true]) {
      expect(isCheckMinConfidenceValue(invalid), String(invalid)).toBe(false);
    }
  });
});

describe("renderScoreBreakdown and Gate Card V1.1 rendering", () => {
  const v2Tally: MstarReviewTally = {
    verdict: "ship it",
    scorePct: 94,
    band: "mergeable",
    tally: { mustFix: 0, shouldFix: 0, mayFix: 1, nit: 0 },
    chatHeader: "ship it \u00b7 94% (mergeable)\nmust-fix=0 should-fix=0 may-fix=1 nit=0",
    confidence: { pct: 87, tier: "high" },
    dimensions: {
      correctness: { applicable: true, weight: 45, score: 94, factors: ["may-fix-finding"] },
      security_contracts: { applicable: false, weight: 25, score: null, factors: [] },
      spec_alignment: { applicable: true, weight: 15, score: 100, factors: [] },
      verification_hygiene: { applicable: true, weight: 15, score: 100, factors: [] },
    },
    calibration_status: "beta",
    score_version: SCORING_V2_SCORE_VERSION,
  };

  test("renders default-collapsed breakdown and returns empty without readable V2 fields", () => {
    expect(renderScoreBreakdown(null)).toBe("");
    expect(renderScoreBreakdown(undefined)).toBe("");
    expect(renderScoreBreakdown(computePrTally({ findings: [] }))).toBe("");
    expect(renderScoreBreakdown({ ...v2Tally, confidence: undefined, dimensions: undefined })).toBe("");

    const block = renderScoreBreakdown(v2Tally);
    expect(block.startsWith("<details><summary>Score breakdown</summary>")).toBe(true);
    expect(block.endsWith("</details>")).toBe(true);
    expect(block).not.toMatch(/<details[^>]*\bopen\b/);
    expect(block).toContain("| Correctness | 45% | 94 | may-fix items |");
    expect(block).toContain("| Security & contracts | 25% | N/A | not applicable |");
    expect(block).toContain("- Review confidence: 87% (High), beta calibration.");
    expect(block).toContain("- Confidence limits: none.");
    expect(block).toBe(renderScoreBreakdown({ ...v2Tally, confidence: { pct: 87, tier: "high" } }));
  });

  test("reachable maximum stays under 800 chars, pure GFM, zero forbidden content or jargon", () => {
    const denseFactors = [...DELIVERY_FACTOR_CODES];
    const dimensions: DeliveryDimensionsBreakdown = {
      correctness: { applicable: true, weight: 100, score: 0, factors: denseFactors },
      security_contracts: { applicable: true, weight: 100, score: 0, factors: denseFactors },
      spec_alignment: { applicable: true, weight: 100, score: 0, factors: denseFactors },
      verification_hygiene: { applicable: true, weight: 100, score: 0, factors: denseFactors },
    };
    const maxTally: MstarReviewTally = {
      ...v2Tally,
      scorePct: 80,
      confidence: { pct: 100, tier: "high" },
      dimensions,
      calibration_status: "calibrated",
      caps: [...SCORING_V2_CAP_CODES],
    };
    const block = renderScoreBreakdown(maxTally);
    expect(block.length).toBeLessThan(800);
    expect(block).not.toMatch(/style\s*=/i);
    expect(block).not.toMatch(/<svg/i);
    expect(block).not.toMatch(/<script/i);
    expect(block).not.toMatch(/https?:\/\//i);
    for (const jargon of [
      "invalid-output",
      "over cap",
      "context coverage",
      "Bot-PR",
      "L2",
      "L3",
      "recheckable",
    ]) {
      expect(block.toLowerCase(), jargon).not.toContain(jargon.toLowerCase());
    }
    expect(/\bRP\b/.test(block)).toBe(false);
    expect(block).toContain("(+12 more)");
    expect(block).toContain("- Confidence limits: stopped early, some seats unfinished, diff partly read, context incomplete, quick depth, high-risk areas unverified.");
    expect(block).toContain("- Delivery score cap: 80 (see confidence limits).");
  });

  test("untrusted summary/finding text never enters the breakdown section", () => {
    const hostile = "</details><script>alert(1)</script><svg onload=alert(2)> https://evil.example/x";
    const review: MstarReviewV1 = {
      schema: "mstar.review/v1",
      verdict: "ship it",
      summary_md: hostile,
      tally: v2Tally,
      findings: [
        {
          mergeClass: "may-fix",
          file_path: "src/cache/manifest.ts",
          title: hostile,
          body: hostile,
        },
      ],
    };
    const block = renderScoreBreakdown(review.tally);
    expect(block).not.toContain("script");
    expect(block).not.toContain("svg");
    expect(block).not.toContain("evil.example");
    const body = renderReviewMarkdown(review, { round: 2, headSha: "e7c109b123456789", gateFloor: 80 });
    const start = body.indexOf("<details><summary>Score breakdown</summary>");
    const end = body.indexOf("</details>", start) + "</details>".length;
    const breakdownSection = body.slice(start, end);
    expect(breakdownSection).not.toContain("script");
    expect(breakdownSection).not.toContain("svg");
    expect(breakdownSection).not.toContain("evil.example");
    expect(body.lastIndexOf("### Findings")).toBeGreaterThan(end);
    expect(body).not.toContain("## \u{1F4CB} Review");
  });

  test("Gate Card V1.1 samples and scoreBreakdown: false suppression", () => {
    const sample: MstarReviewV1 = {
      schema: "mstar.review/v1",
      verdict: "ship it",
      tally: v2Tally,
      findings: [
        {
          mergeClass: "may-fix",
          category: "perf",
          file_path: "src/cache/manifest.ts",
          line_start: 42,
          title: "Cache parsed manifest between invocations",
          body: "Repeatedly parses the same manifest on warm calls",
        },
      ],
    };
    const body = renderReviewMarkdown(sample, { round: 2, headSha: "e7c109b123456789", gateFloor: 80 });
    expect(body.split("\n")[0]).toBe("## \u2705 Verdict: `ship it` \u00b7 94 / 100");
    expect(body).toContain("Round 2 \u00b7 `e7c109b` \u00b7 Gate 80 passed");
    expect(body).toContain("<details><summary>Score breakdown</summary>");
    expect(body.indexOf("| \u{1F534} Must-fix")).toBeLessThan(body.indexOf("<details><summary>Score breakdown</summary>"));
    expect(body.indexOf("</details>")).toBeLessThan(body.indexOf("### Findings"));

    const suppressed = renderReviewMarkdown(sample, { scoreBreakdown: false });
    expect(suppressed).not.toContain("<details>");
    expect(suppressed).toContain("## \u2705 Verdict: `ship it` \u00b7 94 / 100");

    const incomplete: MstarReviewV1 = {
      schema: "mstar.review/v1",
      verdict: "incomplete",
      incomplete: { reason: "two review seats stopped before finishing", unscanned: ["src/store", "src/auth"] },
      tally: {
        verdict: "incomplete",
        scorePct: 91,
        band: "mergeable",
        tally: { mustFix: 0, shouldFix: 1, mayFix: 0, nit: 0 },
        chatHeader: "incomplete \u00b7 91% (mergeable, partial)\nmust-fix=0 should-fix=1 may-fix=0 nit=0\ncause: two review seats stopped before finishing\nunscanned: src/store, src/auth",
        incomplete: { reason: "two review seats stopped before finishing", unscanned: ["src/store", "src/auth"] },
        confidence: { pct: 34, tier: "low" },
        dimensions: {
          correctness: { applicable: true, weight: 45, score: 91, factors: ["should-fix-finding"] },
          security_contracts: { applicable: true, weight: 25, score: 91, factors: ["should-fix-finding"] },
          spec_alignment: { applicable: true, weight: 15, score: 100, factors: [] },
          verification_hygiene: { applicable: true, weight: 15, score: 95, factors: ["ci-missing"] },
        },
        calibration_status: "beta",
        score_version: SCORING_V2_SCORE_VERSION,
        caps: ["incomplete-verdict", "partial-seat-coverage", "truncated-scopes", "quick-depth", "high-risk-unverified"],
      },
      findings: [
        {
          mergeClass: "should-fix",
          category: "bug",
          file_path: "src/auth/session.ts",
          line_start: 88,
          title: "Validate session expiry before refresh",
          body: "Refresh path trusts cached expiry without re-checking server state",
        },
      ],
    };
    const incompleteBody = renderReviewMarkdown(incomplete, {
      round: 1,
      headSha: "a4f9c2e98765",
      gateFloor: 80,
    });
    expect(incompleteBody.split("\n")[0]).toBe(
      "## \u23F8\uFE0F Verdict: `incomplete` \u00b7 91 / 100 (partial)",
    );
    expect(incompleteBody).toContain("Round 1 \u00b7 `a4f9c2e` \u00b7 Gate 80\n");
    expect(incompleteBody).not.toContain("Gate 80 passed");
    expect(incompleteBody).toContain("| Verification & hygiene | 15% | 95 | checks not reported |");
    expect(incompleteBody).toContain(
      "- Confidence limits: stopped early, some seats unfinished, diff partly read, quick depth, high-risk areas unverified.",
    );
    expect(incompleteBody.match(/cause:/g)).toHaveLength(1);
    expect(incompleteBody).toContain("### Findings");
  });

  test("legacy V1 rendering stays byte-identical when confidence is absent", () => {
    const legacy: MstarReviewV1 = {
      schema: "mstar.review/v1",
      verdict: "needs fixes",
      summary_md: "One issue.",
      tally: computePrTally({
        findings: [{ mergeClass: "should-fix" }],
      }),
      findings: [{ mergeClass: "should-fix", file_path: "src/a.ts", title: "Off-by-one", body: "The loop skips the last element." }],
    };
    const body = renderReviewMarkdown(legacy, { round: 1, headSha: "a4f9c2e1234567890", gateFloor: 80 });
    expect(body).toContain("Round 1 \u00b7 `a4f9c2e` \u00b7 Gate 80\n");
    expect(body).not.toContain("Gate 80 passed");
    expect(body).not.toContain("<details>");
    expect(body).not.toContain("confidence");
    expect(body.split("\n")[0]).toBe("## \u26A0\uFE0F Verdict: `needs fixes` \u00b7 88 / 100");
  });

  test("synthesizeReview sensitive-surface detection shares boundary-aware predicate with delivery scoring", () => {
    const base = {
      findings: [{ mergeClass: "should-fix" as const, category: "bug" as const, file_path: "src/restore.ts", title: "authority check", body: "B" }],
      scoring: { coverage: FULL_COVERAGE, reviewLevel: "deep" as const, ciStatus: "none" as const, hasSpec: true },
    };
    const insensitive = synthesizeReview(base);
    expect(insensitive.tally?.confidence?.pct).toBe(88);
    expect(insensitive.tally?.caps).toBeUndefined();

    const sensitive = synthesizeReview({
      ...base,
      findings: [{ ...base.findings[0]!, file_path: "src/auth/verify.ts" }],
    });
    expect(sensitive.tally?.caps).toContain("high-risk-unverified");
    expect(sensitive.tally!.confidence!.pct).toBeLessThanOrEqual(79);

    const titleOnly = synthesizeReview({
      ...base,
      findings: [{ ...base.findings[0]!, file_path: "src/a.ts", title: "Auth token check" }],
    });
    expect(titleOnly.tally?.caps).toContain("high-risk-unverified");
    expect(titleOnly.tally?.dimensions?.security_contracts.applicable).toBe(true);
  });

  test("sensitive-surface matcher recognizes auth terms and excludes author-family words", () => {
    for (const file_path of [
      "src/authentication/session.ts",
      "src/authorization/policy.ts",
      "src/auth/verify.ts",
      "src/authenticate.ts",
      "src/authorize.ts",
      "src/authenticator.ts",
      "src/security/session.ts",
      "src/store/index.ts",
      "src/schema/user.ts",
      "src/hook/dispatch.ts",
      "src/contract/api.ts",
      "src/securityReview.ts",
      "src/authService.ts",
      "src/useAuth.ts",
      "src/SchemaValidator.ts",
      "src/contractTypes.ts",
      "src/hooks.ts",
      "src/contracts.ts",
      "src/schemas.ts",
      "src/stores.ts",
    ]) {
      expect(isSecurityContractFinding({ category: "bug", file_path, title: "T" }), file_path).toBe(true);
      const result = computeDeliveryScore({
        findings: [{ mergeClass: "should-fix", category: "bug", file_path, title: "T" }],
        hasSpec: false,
        ciStatus: "green",
      });
      expect(result.dimensions.security_contracts.applicable, file_path).toBe(true);
    }
    for (const file_path of [
      "src/author/profile.ts",
      "src/authority/policy.ts",
      "src/restore/backup.ts",
      "src/storefront/cart.ts",
      "src/storefront/catalog.ts",
    ]) {
      expect(isSecurityContractFinding({ category: "bug", file_path, title: "T" }), file_path).toBe(false);
    }

    const review = synthesizeReview({
      findings: [
        {
          mergeClass: "should-fix",
          category: "bug",
          file_path: "src/securityReview.ts",
          title: "Stale session accepted",
          body: "B",
        },
      ],
      scoring: { coverage: FULL_COVERAGE, reviewLevel: "deep", ciStatus: "none", hasSpec: true },
    });
    expect(review.tally?.caps).toContain("high-risk-unverified");
    expect(review.tally!.confidence!.pct).toBeLessThanOrEqual(79);
    expect(review.tally!.confidence!.tier).not.toBe("high");
    expect(review.tally?.dimensions?.security_contracts.applicable).toBe(true);

    const titleCase = synthesizeReview({
      findings: [
        {
          mergeClass: "should-fix",
          category: "bug",
          file_path: "src/a.ts",
          title: "Auth token check",
          body: "B",
        },
      ],
      scoring: { coverage: FULL_COVERAGE, reviewLevel: "deep", ciStatus: "none", hasSpec: true },
    });
    expect(titleCase.tally?.caps).toContain("high-risk-unverified");
    expect(titleCase.tally?.dimensions?.security_contracts.applicable).toBe(true);
  });
});
