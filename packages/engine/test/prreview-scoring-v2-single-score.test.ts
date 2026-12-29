import { describe, expect, test } from "bun:test";
import {
  DELIVERY_SUFFICIENCY_CAP_CEILINGS,
  SCORING_V2_CALIBRATION_STATUS,
  SCORING_V2_CAP_CODES,
  SCORING_V2_SCORE_VERSION,
  computeDeliveryScore,
  computeReviewConfidence,
  confidenceTitleTier,
  evaluateReviewGate,
  readTallyConfidence,
  renderReviewMarkdown,
  renderScoreBreakdown,
  renderVerdictHead,
  synthesizeReview,
  validateMstarReviewV1,
} from "@mstar-harness/engine/review-qc";
import type {
  DeliveryDimensionsBreakdown,
  DeliveryFactorCode,
  ReviewSeatCoverage,
} from "@mstar-harness/engine/review-qc";

const FULL_COVERAGE: ReviewSeatCoverage = {
  seatsTotal: 2,
  seatsCompleted: 2,
  stoppedReason: null,
  unreviewed: [],
};
const PARTIAL_COVERAGE: ReviewSeatCoverage = {
  seatsTotal: 2,
  seatsCompleted: 1,
  stoppedReason: null,
  unreviewed: [],
};
const CLEAN = { findings: [], ciStatus: "green" as const, hasSpec: false, sensitiveSurface: false };

describe("Scoring V2 single delivery score — sufficiency caps (Plan B)", () => {
  test("caps a clean delivery score softly at 85/80 instead of multiplying by confidence", () => {
    const clean = computeDeliveryScore(CLEAN);
    expect(clean.scorePct).toBe(100);
    expect(clean.caps).toEqual([]);
    expect(clean.band).toBe("mergeable");

    const ciMissing = computeDeliveryScore({ ...CLEAN, ciStatus: "none" });
    expect(ciMissing.scorePct).toBe(95);
    expect(ciMissing.caps).toEqual([]);
    expect(ciMissing.band).toBe("mergeable");

    const quick = computeDeliveryScore({ ...CLEAN, reviewLevel: "quick" });
    expect(quick.weightedMeanScore).toBe(100);
    expect(quick.dilutionGuardApplied).toBe(false);
    expect(quick.caps).toEqual(["quick-depth"]);
    expect(quick.scorePct).toBe(85);
    expect(quick.band).toBe("good");

    const truncated = computeDeliveryScore({ ...CLEAN, truncatedScopes: ["src/auth"] });
    expect(truncated.caps).toEqual(["truncated-scopes"]);
    expect(truncated.scorePct).toBe(85);

    const context = computeDeliveryScore({ ...CLEAN, contextIncomplete: true });
    expect(context.caps).toEqual(["context-incomplete"]);
    expect(context.scorePct).toBe(85);

    const partial = computeDeliveryScore({ ...CLEAN, coverage: PARTIAL_COVERAGE });
    expect(partial.caps).toEqual(["partial-seat-coverage"]);
    expect(partial.scorePct).toBe(85);

    const highRisk = computeDeliveryScore({ ...CLEAN, highRiskUnverified: true });
    expect(highRisk.caps).toEqual(["high-risk-unverified"]);
    expect(highRisk.scorePct).toBe(80);
    expect(highRisk.band).toBe("good");

    const incomplete = computeDeliveryScore({
      ...CLEAN,
      verdict: "incomplete",
      incomplete: { reason: "stopped", unscanned: [] },
    });
    expect(incomplete.caps).toEqual(["incomplete-verdict"]);
    expect(incomplete.scorePct).toBe(80);

    const unreadableBasis = computeDeliveryScore({ ...CLEAN, diffBasisReadable: false });
    expect(unreadableBasis.caps).toEqual(["incomplete-verdict"]);
    expect(unreadableBasis.scorePct).toBe(80);
  });

  test("combined caps take the lowest ceiling in canonical code order", () => {
    const combined = computeDeliveryScore({
      ...CLEAN,
      reviewLevel: "quick",
      verdict: "incomplete",
      incomplete: { reason: "stopped", unscanned: [] },
      highRiskUnverified: true,
    });
    expect(combined.caps).toEqual(["incomplete-verdict", "quick-depth", "high-risk-unverified"]);
    expect(combined.scorePct).toBe(80);
    expect(combined.band).toBe("good");

    const depthCaps = computeDeliveryScore({
      ...CLEAN,
      coverage: PARTIAL_COVERAGE,
      truncatedScopes: ["src/auth"],
      contextIncomplete: true,
      reviewLevel: "quick",
    });
    expect(depthCaps.caps).toEqual([
      "partial-seat-coverage",
      "truncated-scopes",
      "context-incomplete",
      "quick-depth",
    ]);
    expect(depthCaps.scorePct).toBe(85);
  });

  test("caps never raise a lower raw score", () => {
    const low = computeDeliveryScore({
      ...CLEAN,
      findings: [{ mergeClass: "must-fix", confidence: "high", evidence_tier: "executed" }],
      reviewLevel: "quick",
    });
    expect(low.caps).toEqual(["quick-depth"]);
    expect(low.scorePct).toBe(55);
    expect(low.band).toBe("fail");
  });

  test("exports DELIVERY_SUFFICIENCY_CAP_CEILINGS with the 85/80 ceilings", () => {
    expect(DELIVERY_SUFFICIENCY_CAP_CEILINGS).toEqual({
      "incomplete-verdict": 80,
      "partial-seat-coverage": 85,
      "truncated-scopes": 85,
      "context-incomplete": 85,
      "quick-depth": 85,
      "high-risk-unverified": 80,
    });
    expect(SCORING_V2_CAP_CODES.every((code) => typeof DELIVERY_SUFFICIENCY_CAP_CEILINGS[code] === "number")).toBe(true);
  });

  test("synthesizeReview merges caps and keeps backward-compatible V2 fields", () => {
    const quickEnvelope = synthesizeReview({
      findings: [],
      scoring: { coverage: FULL_COVERAGE, reviewLevel: "quick", ciStatus: "green", hasSpec: true },
    });
    expect(quickEnvelope.verdict).toBe("ship it");
    expect(quickEnvelope.tally?.scorePct).toBe(85);
    expect(quickEnvelope.tally?.band).toBe("good");
    expect(quickEnvelope.tally?.caps).toEqual(["quick-depth"]);
    expect(quickEnvelope.tally?.confidence).toEqual({ pct: 65, tier: "medium" });
    expect(quickEnvelope.tally?.dimensions?.correctness.score).toBe(100);
    expect(quickEnvelope.tally?.dimensions?.spec_alignment.score).toBe(100);
    expect(quickEnvelope.tally?.calibration_status).toBe(SCORING_V2_CALIBRATION_STATUS);
    expect(quickEnvelope.tally?.score_version).toBe(SCORING_V2_SCORE_VERSION);
    expect(validateMstarReviewV1(quickEnvelope)).toEqual({ ok: true, violations: [] });

    const confidenceCaps = computeReviewConfidence({
      coverage: FULL_COVERAGE,
      reviewLevel: "quick",
      ciStatus: "green",
      hasSpec: true,
    }).caps;
    expect(confidenceCaps).toEqual(["quick-depth"]);

    const incompleteEnvelope = synthesizeReview({
      findings: [],
      incomplete: { reason: "seat stopped", unscanned: ["src/a.ts"] },
      scoring: { coverage: FULL_COVERAGE, reviewLevel: "quick", ciStatus: "green" },
    });
    expect(incompleteEnvelope.verdict).toBe("incomplete");
    expect(incompleteEnvelope.tally?.scorePct).toBe(80);
    expect(incompleteEnvelope.tally?.band).toBe("good");
    expect(incompleteEnvelope.tally?.caps).toEqual(["incomplete-verdict", "quick-depth"]);
    expect(incompleteEnvelope.tally?.confidence?.pct).toBeLessThanOrEqual(40);
    expect(
      evaluateReviewGate(
        { minScore: 80, passVerdicts: ["ship it", "incomplete"] },
        {
          verdict: "incomplete",
          scorePct: incompleteEnvelope.tally?.scorePct ?? null,
          confidence: incompleteEnvelope.tally?.confidence ?? null,
        },
      ).pass,
    ).toBe(false);
  });

  test("keeps confidenceTitleTier and readTallyConfidence exports backward compatible", () => {
    expect(confidenceTitleTier("high")).toBe("High");
    expect(confidenceTitleTier("medium")).toBe("Medium");
    expect(confidenceTitleTier("low")).toBe("Low");
    expect(readTallyConfidence({ confidence: { pct: 87, tier: "high" } })).toEqual({ pct: 87, tier: "high" });
    expect(readTallyConfidence({ confidence: { pct: 101, tier: "high" } })).toBeNull();
    expect(readTallyConfidence(null)).toBeNull();
  });
});

describe("Gate Card single delivery score (Plan A)", () => {
  const quickEnvelope = synthesizeReview({
    findings: [],
    scoring: { coverage: FULL_COVERAGE, reviewLevel: "quick", ciStatus: "green", hasSpec: true },
  });
  const incompleteEnvelope = synthesizeReview({
    findings: [],
    incomplete: { reason: "seat stopped", unscanned: ["src/a.ts"] },
    scoring: { coverage: FULL_COVERAGE, reviewLevel: "quick", ciStatus: "green" },
  });

  test("verdict head and metadata render only the single 0-100 delivery score", () => {
    const options = { round: 1, headSha: "a4f9c2e1234567890", gateFloor: 80 };
    const head = renderVerdictHead(quickEnvelope, options);
    const headLines = head.split("\n");
    expect(headLines[0]).toBe("## \u2705 Verdict: `ship it` \u00b7 85 / 100");
    expect(headLines[2]).toBe("Round 1 \u00b7 `a4f9c2e` \u00b7 Gate 80 passed");
    expect(head).not.toContain("confidence");
    expect(head).not.toContain("Confidence");

    const body = renderReviewMarkdown(quickEnvelope, options);
    const bodyLines = body.split("\n");
    expect(bodyLines[0]).toBe("## \u2705 Verdict: `ship it` \u00b7 85 / 100");
    expect(bodyLines[2]).toBe("Round 1 \u00b7 `a4f9c2e` \u00b7 Gate 80 passed");
    expect(body).not.toContain("High confidence (65%)");
    expect(body).not.toContain("Confidence 65%");
    expect(body).toContain("<details><summary>Score breakdown</summary>");
    expect(body).toContain("- Review confidence: 65% (Medium), beta calibration.");
    expect(body).toContain("- Delivery score cap: 85 (see confidence limits).");

    const failedFloor = renderVerdictHead(quickEnvelope, { headSha: "abcdef123456", gateFloor: 90 });
    expect(failedFloor).toContain("`abcdef1` \u00b7 Gate 90");
    expect(failedFloor).not.toContain("passed");
  });

  test("incomplete verdict keeps (partial) and drops confidence from head and metadata", () => {
    const body = renderReviewMarkdown(incompleteEnvelope, {
      round: 1,
      headSha: "a4f9c2e98765",
      gateFloor: 80,
    });
    const lines = body.split("\n");
    expect(lines[0]).toBe("## \u23F8\uFE0F Verdict: `incomplete` \u00b7 80 / 100 (partial)");
    expect(lines[2]).toBe("Round 1 \u00b7 `a4f9c2e` \u00b7 Gate 80 passed");
    expect(lines[0]).not.toContain("confidence");
    expect(lines[2]).not.toContain("confidence");
    expect(lines[2]).not.toContain("Confidence");
    expect(body).toContain("- Delivery score cap: 80 (see confidence limits).");
  });

  test("Score breakdown explains the delivery cap only when caps are active and stays under 800 chars", () => {
    const cleanEnvelope = synthesizeReview({
      findings: [],
      scoring: { coverage: FULL_COVERAGE, reviewLevel: "default", ciStatus: "green", hasSpec: true },
    });
    const cleanBreakdown = renderScoreBreakdown(cleanEnvelope.tally);
    expect(cleanBreakdown).not.toContain("Delivery score cap");
    expect(cleanBreakdown).toContain("- Confidence limits: none.");

    const cappedBreakdown = renderScoreBreakdown(quickEnvelope.tally);
    expect(cappedBreakdown).toContain("- Delivery score cap: 85 (see confidence limits).");
    expect(cappedBreakdown).toContain("- Confidence limits: quick depth.");
    expect(cappedBreakdown).toContain("| Correctness | 45% | 100 | clear |");
    expect(cappedBreakdown.length).toBeLessThan(800);

    const denseFactors: DeliveryFactorCode[] = [
      "must-fix-finding",
      "should-fix-finding",
      "may-fix-finding",
      "nit-finding",
    ];
    const dimensions: DeliveryDimensionsBreakdown = {
      correctness: { applicable: true, weight: 45, score: 0, factors: denseFactors },
      security_contracts: { applicable: true, weight: 25, score: 0, factors: denseFactors },
      spec_alignment: { applicable: true, weight: 15, score: 0, factors: denseFactors },
      verification_hygiene: { applicable: true, weight: 15, score: 0, factors: denseFactors },
    };
    const maxBreakdown = renderScoreBreakdown({
      ...quickEnvelope.tally!,
      scorePct: 80,
      dimensions,
      confidence: { pct: 100, tier: "high" },
      caps: [...SCORING_V2_CAP_CODES],
    });
    expect(maxBreakdown.length).toBeLessThan(800);
    expect(maxBreakdown).toContain("- Delivery score cap: 80 (see confidence limits).");

    const longLabels: DeliveryFactorCode[] = ["unmet-ac-unsafe", "unmet-ac-non-code", "ci-failing"];
    const longDimensions: DeliveryDimensionsBreakdown = {
      correctness: { applicable: true, weight: 100, score: 100, factors: longLabels },
      security_contracts: { applicable: true, weight: 100, score: 100, factors: longLabels },
      spec_alignment: { applicable: true, weight: 100, score: 100, factors: longLabels },
      verification_hygiene: { applicable: true, weight: 100, score: 100, factors: longLabels },
    };
    const longestTally = {
      ...quickEnvelope.tally!,
      scorePct: 80,
      dimensions: longDimensions,
      confidence: { pct: 100, tier: "high" as const },
      calibration_status: "calibrated" as const,
      caps: [...SCORING_V2_CAP_CODES],
    };
    expect(validateMstarReviewV1({ schema: "mstar.review/v1", verdict: "ship it", tally: longestTally, findings: [] }).ok).toBe(true);
    const longestBreakdown = renderScoreBreakdown(longestTally);
    expect(longestBreakdown.length).toBeLessThan(800);
    expect(longestBreakdown).toContain("unsafe open requirements, unmet test/doc requirements (+1 more)");

    const legacyBreakdown = renderScoreBreakdown({
      ...quickEnvelope.tally!,
      scorePct: 100,
      score_version: "scoring-v2.0-beta.2",
    });
    expect(legacyBreakdown).toContain("- Confidence limits: quick depth.");
    expect(legacyBreakdown).not.toContain("Delivery score cap");

    const historicalBeta3 = renderScoreBreakdown({
      ...quickEnvelope.tally!,
      score_version: "scoring-v2.0-beta.3",
    });
    expect(historicalBeta3).toContain("- Delivery score cap: 85 (see confidence limits).");

    const uncappedScore = renderScoreBreakdown({
      ...quickEnvelope.tally!,
      scorePct: 94,
    });
    expect(uncappedScore).toContain("- Confidence limits: quick depth.");
    expect(uncappedScore).not.toContain("Delivery score cap");
  });
});
