import { describe, expect, test } from "bun:test";
import * as runDomain from "../src/domains/run/index.js";
import {
  GATE_MIN_CONFIDENCE_MAX,
  GATE_MIN_CONFIDENCE_MIN,
  SCORECARD_CLAIM_RESULTS,
  SCORECARD_CONFIDENCE_CAPS,
  SCORECARD_CONFIDENCE_TIER_HIGH_MIN,
  SCORECARD_CONFIDENCE_TIER_MEDIUM_MIN,
  SCORECARD_CONFIDENCE_WEIGHTS,
  SCORECARD_DIMENSION_KEYS,
  SCORECARD_DIMENSION_WEIGHTS,
  SCORECARD_EVIDENCE_TIERS,
  SCORECARD_EVIDENCE_TIER_SCORE,
  SCORECARD_HEALTH_CEILING_ABSTAINED,
  SCORECARD_MISMATCH_PENALTY,
  SCORECARD_MISSING_ABSTAIN_SEVERITIES,
  SCORECARD_MISSING_PENALTY,
  SCORECARD_OVER_DESIGN_PENALTY,
  SCORECARD_SEVERITIES,
  VERIFICATION_SCORECARD_CALIBRATION_STATUS,
  VERIFICATION_SCORECARD_VERSION,
  computeVerificationScorecard,
  confidenceTierForPct,
  evaluateVerificationScorecardGate,
  isGateMinConfidenceValue,
  normalizeScorecardInput,
  parseVerificationScorecardFile,
  type ScorecardClaim,
  type ScorecardParseResult,
  type VerificationScorecardInput,
  type VerificationScorecardSignals,
} from "../src/domains/run/verification-scorecard.js";

let claimSeq = 0;

function claim(partial: Partial<ScorecardClaim> & { dimension: ScorecardClaim["dimension"] }): ScorecardClaim {
  claimSeq += 1;
  return {
    id: `claim-${claimSeq}`,
    goal_item: null,
    goal_result: "match",
    prototype_result: "na",
    severity: "none",
    evidence_tier: "observed-runtime",
    pointer: null,
    ...partial,
  };
}

function fullMatchClaims(): ScorecardClaim[] {
  return [
    claim({ dimension: "goal_attainment" }),
    claim({ dimension: "requirement_fidelity" }),
    claim({ dimension: "behavior_coverage" }),
    claim({ dimension: "scope_discipline" }),
  ];
}

function input(partial: Partial<VerificationScorecardInput> = {}): VerificationScorecardInput {
  const signals: VerificationScorecardSignals = {
    surface: "behavioral",
    verdict: "on-track",
    packet_truncated: false,
    shell_less: false,
    visual_captures_paired: null,
    design_metrics_hard_failures: 0,
    design_metrics_advisories: 0,
    has_prototype: false,
    ...(partial.signals ?? {}),
  };
  return {
    claims: partial.claims ?? [],
    coverage: partial.coverage ?? { owed: 0, reached: 0, compared: 0 },
    signals,
    over_design_findings: partial.over_design_findings ?? [],
  };
}

function validRawClaim(): Record<string, unknown> {
  return {
    id: "G1",
    goal_item: "G1",
    dimension: "goal_attainment",
    goal_result: "match",
    prototype_result: "na",
    severity: "none",
    evidence_tier: "observed-runtime",
    pointer: null,
  };
}

function rawScorecard(overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    claims: [validRawClaim()],
    coverage: { owed: 1, reached: 1, compared: 1 },
    signals: {
      surface: "behavioral",
      verdict: "on-track",
      packet_truncated: false,
      shell_less: false,
      visual_captures_paired: null,
      design_metrics_hard_failures: 0,
      design_metrics_advisories: 0,
      has_prototype: false,
    },
    over_design_findings: [],
    ...overrides,
  };
}

function expectParseFailure(result: ScorecardParseResult, code: string): void {
  expect(result.ok).toBe(false);
  if (result.ok) return;
  expect(result.issue.code).toBe(code);
  expect(result.issue.field.length).toBeGreaterThan(0);
  expect(result.issue.message.length).toBeGreaterThan(0);
}

describe("verification scorecard V1 contract exports", () => {
  test("exports locked constants and re-exports the scorecard API from domains/run", () => {
    expect(typeof VERIFICATION_SCORECARD_VERSION).toBe("string");
    expect(VERIFICATION_SCORECARD_VERSION.length).toBeGreaterThan(0);
    expect(VERIFICATION_SCORECARD_CALIBRATION_STATUS).toBe("beta");
    expect(SCORECARD_DIMENSION_KEYS).toHaveLength(5);
    expect(SCORECARD_DIMENSION_KEYS[0]).toBe("goal_attainment");
    expect(SCORECARD_DIMENSION_KEYS).toContain("prototype_fidelity");
    expect(Object.keys(SCORECARD_DIMENSION_WEIGHTS).sort()).toEqual([...SCORECARD_DIMENSION_KEYS].sort());
    expect(Object.values(SCORECARD_DIMENSION_WEIGHTS).reduce((sum, value) => sum + value, 0)).toBe(100);
    expect(Object.values(SCORECARD_CONFIDENCE_WEIGHTS).reduce((sum, value) => sum + value, 0)).toBe(100);
    expect(SCORECARD_EVIDENCE_TIERS).toContain("observed-runtime");
    expect(Object.keys(SCORECARD_EVIDENCE_TIER_SCORE).sort()).toEqual([...SCORECARD_EVIDENCE_TIERS].sort());
    expect(SCORECARD_CLAIM_RESULTS).toContain("mismatch");
    expect(SCORECARD_SEVERITIES).toContain("blocker");
    expect(SCORECARD_MISSING_ABSTAIN_SEVERITIES).toEqual(["blocker", "major"]);
    expect(SCORECARD_MISMATCH_PENALTY.blocker).toBeGreaterThan(SCORECARD_MISMATCH_PENALTY.major);
    expect(SCORECARD_MISSING_PENALTY.major).toBeGreaterThan(SCORECARD_MISSING_PENALTY.minor);
    expect(SCORECARD_OVER_DESIGN_PENALTY.blocker).toBeGreaterThan(SCORECARD_OVER_DESIGN_PENALTY.major);
    expect(SCORECARD_CONFIDENCE_CAPS.empty_claims).toBeGreaterThan(0);
    expect(SCORECARD_CONFIDENCE_CAPS.empty_claims).toBeLessThanOrEqual(100);
    expect(SCORECARD_CONFIDENCE_TIER_HIGH_MIN).toBeGreaterThan(SCORECARD_CONFIDENCE_TIER_MEDIUM_MIN);
    expect(GATE_MIN_CONFIDENCE_MIN).toBe(0);
    expect(GATE_MIN_CONFIDENCE_MAX).toBe(100);

    const exported = runDomain as Record<string, unknown>;
    expect(exported.computeVerificationScorecard).toBe(computeVerificationScorecard);
    expect(exported.evaluateVerificationScorecardGate).toBe(evaluateVerificationScorecardGate);
    expect(exported.normalizeScorecardInput).toBe(normalizeScorecardInput);
    expect(exported.parseVerificationScorecardFile).toBe(parseVerificationScorecardFile);
    expect(exported.confidenceTierForPct).toBe(confidenceTierForPct);
    expect(exported.isGateMinConfidenceValue).toBe(isGateMinConfidenceValue);
    expect(exported.VERIFICATION_SCORECARD_VERSION).toBe(VERIFICATION_SCORECARD_VERSION);
    expect(exported.SCORECARD_DIMENSION_WEIGHTS).toBe(SCORECARD_DIMENSION_WEIGHTS);
    expect(exported.SCORECARD_CONFIDENCE_CAPS).toBe(SCORECARD_CONFIDENCE_CAPS);
  });
});

describe("computeVerificationScorecard boundaries and counterexamples", () => {
  test("empty claims cap health by the sufficiency ceiling and confidence at empty_claims", () => {
    const scorecard = computeVerificationScorecard(input({ claims: [], coverage: { owed: 0, reached: 0, compared: 0 } }));
    expect(scorecard.score_version).toBe(VERIFICATION_SCORECARD_VERSION);
    expect(scorecard.calibration_status).toBe(VERIFICATION_SCORECARD_CALIBRATION_STATUS);
    expect(scorecard.health_pct).toBeLessThanOrEqual(SCORECARD_HEALTH_CEILING_ABSTAINED);
    expect(scorecard.health_pct).toBeGreaterThanOrEqual(0);
    expect(scorecard.confidence.pct).toBeLessThanOrEqual(SCORECARD_CONFIDENCE_CAPS.empty_claims);
    expect(scorecard.confidence.tier).toBe("low");
    expect(scorecard.caps.map((cap) => cap.code)).toEqual(["empty_claims", "abstained_dimension"]);
    expect(scorecard.diagnostics).toMatchObject({
      claim_count: 0,
      missing_material_count: 0,
      blocker_mismatch_count: 0,
      has_abstained_dimension: true,
      sufficiency_ceiling: SCORECARD_HEALTH_CEILING_ABSTAINED,
    });
    expect(scorecard.dimensions.scope_discipline).toMatchObject({
      status: "scored",
      score: 100,
      weight: SCORECARD_DIMENSION_WEIGHTS.scope_discipline,
    });
    expect(scorecard.dimensions.prototype_fidelity).toMatchObject({ status: "na", score: null });
    expect(scorecard.coverage).toMatchObject({ owed: 0, reached: 0, compared: 0, pct: 0 });

    const gate = evaluateVerificationScorecardGate({ verdict: "on-track", scorecard, minConfidence: 70 });
    expect(gate.pass).toBe(false);
    expect(gate.code).toBe("confidence-below-min");
    expect(gate.recovery ?? "").toContain("mstar verify record");
  });

  test("S1 blocker mismatch overrides minConfidence null and cannot be diluted by harmless claims", () => {
    const claims = [
      claim({ dimension: "goal_attainment", goal_result: "mismatch", severity: "blocker" }),
      claim({ dimension: "requirement_fidelity" }),
      claim({ dimension: "behavior_coverage" }),
      claim({ dimension: "scope_discipline" }),
    ];
    const scorecard = computeVerificationScorecard(input({ claims, coverage: { owed: 4, reached: 4, compared: 4 } }));
    expect(scorecard.dimensions.goal_attainment.score).toBe(0);
    expect(scorecard.health_pct).toBe(0);
    expect(scorecard.diagnostics.blocker_mismatch_count).toBe(1);
    const gate = evaluateVerificationScorecardGate({ verdict: "on-track", scorecard, minConfidence: null });
    expect(gate.pass).toBe(false);
    expect(gate.code).toBe("blocker-mismatch-override");
    expect(gate.recovery ?? "").toContain("mstar verify record");
    expect(gate.health_pct).toBe(0);

    const dilutedClaims = [
      ...claims,
      ...Array.from({ length: 20 }, () => claim({ dimension: "goal_attainment" })),
    ];
    const diluted = computeVerificationScorecard(
      input({ claims: dilutedClaims, coverage: { owed: 24, reached: 24, compared: 24 } }),
    );
    expect(diluted.health_pct).toBe(0);
    expect(diluted.dimensions.goal_attainment.score).toBe(0);
    expect(diluted.diagnostics.min_active_scored_dim).toBe(0);
  });

  test("material missing abstains the dimension, caps health at 60 and confidence at 59, and fails minConfidence 70", () => {
    for (const severity of SCORECARD_MISSING_ABSTAIN_SEVERITIES) {
      const scorecard = computeVerificationScorecard(
        input({
          claims: [
            claim({ dimension: "goal_attainment" }),
            claim({ dimension: "requirement_fidelity", goal_result: "missing", severity }),
            claim({ dimension: "behavior_coverage" }),
            claim({ dimension: "scope_discipline" }),
          ],
          coverage: { owed: 4, reached: 4, compared: 4 },
        }),
      );
      expect(scorecard.dimensions.requirement_fidelity).toMatchObject({ status: "abstained", score: null });
      expect(scorecard.health_pct).toBe(SCORECARD_HEALTH_CEILING_ABSTAINED);
      expect(scorecard.diagnostics.missing_material_count).toBe(1);
      expect(scorecard.diagnostics.has_abstained_dimension).toBe(true);
      expect(scorecard.diagnostics.sufficiency_ceiling).toBe(SCORECARD_HEALTH_CEILING_ABSTAINED);
      expect(scorecard.caps.map((cap) => cap.code)).toEqual(["missing_claims", "abstained_dimension"]);
      expect(scorecard.confidence.pct).toBe(
        Math.min(SCORECARD_CONFIDENCE_CAPS.missing_claims, SCORECARD_CONFIDENCE_CAPS.abstained_dimension),
      );
      expect(scorecard.confidence.pct).toBeLessThan(SCORECARD_CONFIDENCE_TIER_MEDIUM_MIN);
      expect(scorecard.confidence.tier).toBe("low");

      const gate = evaluateVerificationScorecardGate({ verdict: "on-track", scorecard, minConfidence: 70 });
      expect(gate.pass).toBe(false);
      expect(gate.code).toBe("confidence-below-min");
      expect(gate.recovery ?? "").toContain("mstar verify record");
      expect(gate.health_pct).toBe(scorecard.health_pct);
      expect(gate.confidence_pct).toBe(scorecard.confidence.pct);
    }
  });

  test("minor-only missing keeps the dimension scored at 90 without a missing_claims cap", () => {
    const scorecard = computeVerificationScorecard(
      input({
        claims: [
          claim({ dimension: "goal_attainment" }),
          claim({ dimension: "requirement_fidelity", goal_result: "missing", severity: "minor" }),
          claim({ dimension: "behavior_coverage" }),
          claim({ dimension: "scope_discipline" }),
        ],
        coverage: { owed: 4, reached: 4, compared: 4 },
      }),
    );
    expect(scorecard.dimensions.requirement_fidelity).toMatchObject({
      status: "scored",
      score: 100 - SCORECARD_MISSING_PENALTY.minor,
      weight: SCORECARD_DIMENSION_WEIGHTS.requirement_fidelity,
    });
    expect(scorecard.dimensions.requirement_fidelity.score).toBe(90);
    expect(scorecard.diagnostics.missing_material_count).toBe(0);
    expect(scorecard.caps.map((cap) => cap.code)).not.toContain("missing_claims");
    expect(scorecard.confidence.pct).toBeGreaterThan(SCORECARD_CONFIDENCE_CAPS.missing_claims);
    const gate = evaluateVerificationScorecardGate({ verdict: "on-track", scorecard, minConfidence: 70 });
    expect(gate.pass).toBe(true);
    expect(gate.code).toBe("ok");
  });

  test("dimension scores use the exported mismatch and missing penalty tables", () => {
    const scorecard = computeVerificationScorecard(
      input({
        claims: [
          claim({ dimension: "goal_attainment", goal_result: "mismatch", severity: "major" }),
          claim({ dimension: "requirement_fidelity", goal_result: "mismatch", severity: "none" }),
          claim({ dimension: "behavior_coverage", goal_result: "missing", severity: "none" }),
        ],
        coverage: { owed: 3, reached: 3, compared: 3 },
      }),
    );
    expect(scorecard.dimensions.goal_attainment.score).toBe(100 - SCORECARD_MISMATCH_PENALTY.major);
    expect(scorecard.dimensions.requirement_fidelity.score).toBe(100 - SCORECARD_MISMATCH_PENALTY.none);
    expect(scorecard.dimensions.behavior_coverage.score).toBe(100 - SCORECARD_MISSING_PENALTY.none);
  });

  test("evidence-missing verdict caps confidence at 55 and fails the gate with verdict-not-on-track", () => {
    const scorecard = computeVerificationScorecard(
      input({
        claims: fullMatchClaims(),
        coverage: { owed: 4, reached: 4, compared: 4 },
        signals: { verdict: "evidence-missing" },
      }),
    );
    expect(scorecard.caps.map((cap) => cap.code)).toEqual(["evidence_missing_verdict"]);
    expect(scorecard.confidence.pct).toBeLessThanOrEqual(SCORECARD_CONFIDENCE_CAPS.evidence_missing_verdict);
    expect(scorecard.confidence.pct).toBe(SCORECARD_CONFIDENCE_CAPS.evidence_missing_verdict);
    expect(scorecard.confidence.tier).toBe("low");
    const gate = evaluateVerificationScorecardGate({
      verdict: "evidence-missing",
      scorecard,
      minConfidence: null,
    });
    expect(gate.pass).toBe(false);
    expect(gate.code).toBe("verdict-not-on-track");
    expect(gate.recovery ?? "").toContain("mstar verify record");
  });

  test("S3 all static-only claims cap confidence at 60 while shell_less with runtime-backed claims does not", () => {
    const staticClaims = fullMatchClaims().map((entry) => ({ ...entry, evidence_tier: "static-only" as const }));
    const staticScorecard = computeVerificationScorecard(
      input({ claims: staticClaims, coverage: { owed: 4, reached: 4, compared: 4 } }),
    );
    expect(staticScorecard.caps.map((cap) => cap.code)).toContain("shell_less_or_static_only");
    expect(staticScorecard.confidence.pct).toBeLessThanOrEqual(SCORECARD_CONFIDENCE_CAPS.shell_less_or_static_only);
    expect(staticScorecard.confidence.pct).toBe(SCORECARD_CONFIDENCE_CAPS.shell_less_or_static_only);
    expect(staticScorecard.confidence.tier).toBe("medium");
    const staticGate = evaluateVerificationScorecardGate({
      verdict: "on-track",
      scorecard: staticScorecard,
      minConfidence: 70,
    });
    expect(staticGate.pass).toBe(false);
    expect(staticGate.code).toBe("confidence-below-min");

    const runtimeScorecard = computeVerificationScorecard(
      input({
        claims: fullMatchClaims(),
        coverage: { owed: 4, reached: 4, compared: 4 },
        signals: { shell_less: true },
      }),
    );
    expect(runtimeScorecard.caps.map((cap) => cap.code)).not.toContain("shell_less_or_static_only");
    expect(runtimeScorecard.confidence.pct).toBeGreaterThan(SCORECARD_CONFIDENCE_CAPS.shell_less_or_static_only);
    const runtimeGate = evaluateVerificationScorecardGate({
      verdict: "on-track",
      scorecard: runtimeScorecard,
      minConfidence: 70,
    });
    expect(runtimeGate.pass).toBe(true);
    expect(runtimeGate.code).toBe("ok");
  });

  test("visual paired false caps prototype fidelity at 70, parity at 40, and confidence at visual_unpaired", () => {
    const scorecard = computeVerificationScorecard(
      input({
        claims: [
          claim({ dimension: "goal_attainment" }),
          claim({ dimension: "requirement_fidelity" }),
          claim({
            dimension: "prototype_fidelity",
            goal_result: "na",
            prototype_result: "match",
            evidence_tier: "visual-paired",
          }),
          claim({ dimension: "behavior_coverage" }),
          claim({ dimension: "scope_discipline" }),
        ],
        coverage: { owed: 5, reached: 5, compared: 5 },
        signals: { surface: "visual", has_prototype: true, visual_captures_paired: false },
      }),
    );
    const parity = scorecard.confidence.factors.find((factor) => factor.name === "surface_parity");
    expect(parity?.raw_pct).toBe(40);
    expect(scorecard.dimensions.prototype_fidelity.status).toBe("scored");
    expect(scorecard.dimensions.prototype_fidelity.score).toBeLessThanOrEqual(SCORECARD_CONFIDENCE_CAPS.visual_unpaired);
    expect(scorecard.dimensions.prototype_fidelity.score).toBe(SCORECARD_CONFIDENCE_CAPS.visual_unpaired);
    expect(scorecard.caps.map((cap) => cap.code)).toContain("visual_unpaired");
    expect(scorecard.confidence.pct).toBeLessThanOrEqual(SCORECARD_CONFIDENCE_CAPS.visual_unpaired);
    expect(scorecard.confidence.pct).toBe(SCORECARD_CONFIDENCE_CAPS.visual_unpaired);
    const gate = evaluateVerificationScorecardGate({ verdict: "on-track", scorecard, minConfidence: 80 });
    expect(gate.pass).toBe(false);
    expect(gate.code).toBe("confidence-below-min");
  });

  test("visual visual_captures_paired null caps confidence at visual_pairing_unknown and keeps prototype na", () => {
    const scorecard = computeVerificationScorecard(
      input({
        claims: fullMatchClaims(),
        coverage: { owed: 4, reached: 4, compared: 4 },
        signals: { surface: "visual", visual_captures_paired: null },
      }),
    );
    expect(scorecard.dimensions.prototype_fidelity).toMatchObject({
      status: "na",
      score: null,
      weight: SCORECARD_DIMENSION_WEIGHTS.prototype_fidelity,
    });
    const parity = scorecard.confidence.factors.find((factor) => factor.name === "surface_parity");
    expect(parity?.raw_pct).toBe(50);
    expect(scorecard.caps.map((cap) => cap.code)).toContain("visual_pairing_unknown");
    expect(scorecard.confidence.pct).toBeLessThanOrEqual(SCORECARD_CONFIDENCE_CAPS.visual_pairing_unknown);
    expect(scorecard.confidence.pct).toBe(SCORECARD_CONFIDENCE_CAPS.visual_pairing_unknown);
  });

  test("visual surface without prototype or design-metric signal keeps prototype_fidelity na and health unpenalized", () => {
    const scorecard = computeVerificationScorecard(
      input({
        claims: fullMatchClaims(),
        coverage: { owed: 4, reached: 4, compared: 4 },
        signals: { surface: "visual", has_prototype: false, visual_captures_paired: true },
      }),
    );
    expect(scorecard.dimensions.prototype_fidelity.status).toBe("na");
    expect(scorecard.dimensions.prototype_fidelity.score).toBeNull();
    expect(scorecard.health_pct).toBe(100);
    expect(scorecard.confidence.pct).toBe(100);
    expect(scorecard.confidence.tier).toBe("high");
  });

  test("design-metrics hard failures deduct 40 each from prototype_fidelity (min 0) and cap confidence at 70", () => {
    const promoted = computeVerificationScorecard(
      input({
        claims: fullMatchClaims(),
        coverage: { owed: 4, reached: 4, compared: 4 },
        signals: {
          surface: "visual",
          visual_captures_paired: true,
          design_metrics_hard_failures: 1,
        },
      }),
    );
    expect(promoted.dimensions.prototype_fidelity.status).toBe("scored");
    expect(promoted.dimensions.prototype_fidelity.score).toBe(100 - 40);
    expect(promoted.caps.map((cap) => cap.code)).toContain("design_metrics_hard_failure");
    expect(promoted.confidence.pct).toBeLessThanOrEqual(SCORECARD_CONFIDENCE_CAPS.design_metrics_hard_failure);
    expect(promoted.confidence.pct).toBe(SCORECARD_CONFIDENCE_CAPS.design_metrics_hard_failure);

    const floored = computeVerificationScorecard(
      input({
        claims: [
          ...fullMatchClaims(),
          claim({
            dimension: "prototype_fidelity",
            goal_result: "na",
            prototype_result: "match",
            evidence_tier: "visual-paired",
          }),
        ],
        coverage: { owed: 5, reached: 5, compared: 5 },
        signals: {
          surface: "visual",
          has_prototype: true,
          visual_captures_paired: true,
          design_metrics_hard_failures: 3,
        },
      }),
    );
    expect(floored.dimensions.prototype_fidelity.status).toBe("scored");
    expect(floored.dimensions.prototype_fidelity.score).toBe(0);
    expect(floored.health_pct).toBe(0);
  });

  test("over_design_findings deduct from scope_discipline even without scope_discipline claims", () => {
    const scorecard = computeVerificationScorecard(
      input({
        claims: [
          claim({ dimension: "goal_attainment" }),
          claim({ dimension: "requirement_fidelity" }),
          claim({ dimension: "behavior_coverage" }),
        ],
        coverage: { owed: 3, reached: 3, compared: 3 },
        over_design_findings: [
          { severity: "major", pointer: null, summary: null },
          { severity: "minor", pointer: null, summary: null },
        ],
      }),
    );
    expect(scorecard.dimensions.scope_discipline).toMatchObject({
      status: "scored",
      score: 100 - SCORECARD_OVER_DESIGN_PENALTY.major - SCORECARD_OVER_DESIGN_PENALTY.minor,
      weight: SCORECARD_DIMENSION_WEIGHTS.scope_discipline,
    });
  });

  test("S6 non-visual on-track with runtime-backed claims keeps prototype na, health 100 and high confidence", () => {
    const scorecard = computeVerificationScorecard(
      input({
        claims: [
          claim({ dimension: "goal_attainment", evidence_tier: "observed-runtime" }),
          claim({ dimension: "requirement_fidelity", evidence_tier: "durable-readback" }),
          claim({ dimension: "behavior_coverage", evidence_tier: "observed-runtime" }),
          claim({ dimension: "scope_discipline", evidence_tier: "observed-runtime" }),
        ],
        coverage: { owed: 4, reached: 4, compared: 4 },
        signals: { surface: "behavioral", has_prototype: false },
      }),
    );
    expect(scorecard.dimensions.prototype_fidelity.status).toBe("na");
    expect(scorecard.health_pct).toBe(100);
    expect(scorecard.confidence.pct).toBeGreaterThanOrEqual(SCORECARD_CONFIDENCE_TIER_HIGH_MIN);
    expect(scorecard.confidence.tier).toBe("high");
    expect(scorecard.confidence.factors.map((factor) => factor.name)).toEqual([
      "coverage",
      "evidence_tier",
      "packet_integrity",
      "surface_parity",
    ]);
    for (const factor of scorecard.confidence.factors) {
      expect(factor.weight).toBe(SCORECARD_CONFIDENCE_WEIGHTS[factor.name]);
      expect(factor.weighted_points).toBe(factor.raw_pct * factor.weight);
    }
    const gate = evaluateVerificationScorecardGate({ verdict: "on-track", scorecard, minConfidence: 80 });
    expect(gate.pass).toBe(true);
    expect(gate.code).toBe("ok");
  });

  test("coverage counts are clamped deterministically without negative or over-100 percentages", () => {
    const cases: Array<{ coverage: { owed: number; reached: number; compared: number }; expected: number }> = [
      { coverage: { owed: 0, reached: 5, compared: 5 }, expected: 0 },
      { coverage: { owed: 4, reached: 10, compared: 10 }, expected: 100 },
      { coverage: { owed: -3, reached: -1, compared: -1 }, expected: 0 },
      { coverage: { owed: 5, reached: -2, compared: -2 }, expected: 0 },
    ];
    for (const item of cases) {
      const scorecard = computeVerificationScorecard(
        input({ claims: fullMatchClaims(), coverage: item.coverage }),
      );
      expect(scorecard.coverage.pct).toBe(item.expected);
      expect(scorecard.coverage.pct).toBeGreaterThanOrEqual(0);
      expect(scorecard.coverage.pct).toBeLessThanOrEqual(100);
      const coverageFactor = scorecard.confidence.factors.find((factor) => factor.name === "coverage");
      expect(coverageFactor?.raw_pct).toBe(item.expected);
    }
  });

  test("computeVerificationScorecard is deterministic and leaves its input untouched", () => {
    const scorecardInput = input({
      claims: [
        claim({ dimension: "goal_attainment", goal_result: "mismatch", severity: "major", evidence_tier: "static-only" }),
        claim({ dimension: "requirement_fidelity", goal_result: "missing", severity: "minor", evidence_tier: "static-only" }),
        claim({ dimension: "behavior_coverage", evidence_tier: "static-only" }),
      ],
      coverage: { owed: 3, reached: 3, compared: 3 },
      signals: { surface: "visual", shell_less: true, visual_captures_paired: false },
      over_design_findings: [{ severity: "minor", pointer: null, summary: null }],
    });
    const snapshot = JSON.stringify(scorecardInput);
    const first = computeVerificationScorecard(scorecardInput);
    const second = computeVerificationScorecard(scorecardInput);
    expect(first).toEqual(second);
    expect(JSON.stringify(scorecardInput)).toBe(snapshot);
  });
});

describe("confidence tiers and gate evaluation", () => {
  test("confidenceTierForPct and isGateMinConfidenceValue enforce locked bounds", () => {
    expect(confidenceTierForPct(100)).toBe("high");
    expect(confidenceTierForPct(SCORECARD_CONFIDENCE_TIER_HIGH_MIN)).toBe("high");
    expect(confidenceTierForPct(SCORECARD_CONFIDENCE_TIER_HIGH_MIN - 1)).toBe("medium");
    expect(confidenceTierForPct(SCORECARD_CONFIDENCE_TIER_MEDIUM_MIN)).toBe("medium");
    expect(confidenceTierForPct(SCORECARD_CONFIDENCE_TIER_MEDIUM_MIN - 1)).toBe("low");
    expect(confidenceTierForPct(0)).toBe("low");
    for (const valid of [GATE_MIN_CONFIDENCE_MIN, 50, GATE_MIN_CONFIDENCE_MAX]) {
      expect(isGateMinConfidenceValue(valid)).toBe(true);
    }
    for (const invalid of [-1, 101, 60.5, "70", Number.NaN, Number.POSITIVE_INFINITY, null, undefined]) {
      expect(isGateMinConfidenceValue(invalid)).toBe(false);
    }
  });

  test("gate rejects invalid minConfidence values with non-empty recovery and accepts null", () => {
    const scorecard = computeVerificationScorecard(
      input({ claims: fullMatchClaims(), coverage: { owed: 4, reached: 4, compared: 4 } }),
    );
    for (const invalid of [-1, 101, 60.5, "70", Number.NaN]) {
      const gate = evaluateVerificationScorecardGate({ verdict: "on-track", scorecard, minConfidence: invalid });
      expect(gate.pass).toBe(false);
      expect(gate.code).toBe("invalid-min-confidence");
      expect(typeof gate.recovery).toBe("string");
      expect((gate.recovery ?? "").length).toBeGreaterThan(0);
      expect(gate.recovery ?? "").toContain("mstar verify record");
    }
    const nullGate = evaluateVerificationScorecardGate({ verdict: "on-track", scorecard, minConfidence: null });
    expect(nullGate.pass).toBe(true);
    expect(nullGate.code).toBe("ok");
    expect(nullGate.min_confidence).toBeNull();
    const omittedGate = evaluateVerificationScorecardGate({ verdict: "on-track", scorecard });
    expect(omittedGate.pass).toBe(true);
    expect(omittedGate.code).toBe("ok");
  });

  test("gate is advisory without scorecard when minConfidence is disabled and fail-closed when enabled", () => {
    const advisory = evaluateVerificationScorecardGate({ verdict: "on-track", scorecard: null, minConfidence: null });
    expect(advisory.pass).toBe(true);
    expect(advisory.code).toBe("ok-no-scorecard-advisory");
    const undefinedAdvisory = evaluateVerificationScorecardGate({ verdict: "on-track", scorecard: undefined });
    expect(undefinedAdvisory.pass).toBe(true);
    expect(undefinedAdvisory.code).toBe("ok-no-scorecard-advisory");
    const refused = evaluateVerificationScorecardGate({ verdict: "on-track", scorecard: null, minConfidence: 0 });
    expect(refused.pass).toBe(false);
    expect(refused.code).toBe("missing-scorecard");
    expect(refused.recovery ?? "").toContain("mstar verify record");
  });
});

describe("normalizeScorecardInput and parseVerificationScorecardFile validation", () => {
  test("rejects supplied computed fields", () => {
    const fields = ["healthPct", "health_pct", "confidence", "dimensions", "caps", "score_version", "calibration_status"];
    for (const field of fields) {
      expectParseFailure(normalizeScorecardInput({ ...rawScorecard(), [field]: 90 }), "computed-field-supplied");
    }
  });

  test("rejects unknown enum values", () => {
    const claimCases: Array<Record<string, unknown>> = [
      { ...validRawClaim(), dimension: "mystery_dimension" },
      { ...validRawClaim(), goal_result: "pass" },
      { ...validRawClaim(), prototype_result: "pass" },
      { ...validRawClaim(), severity: "critical" },
      { ...validRawClaim(), evidence_tier: "gold" },
    ];
    for (const badClaim of claimCases) {
      expectParseFailure(normalizeScorecardInput(rawScorecard({ claims: [badClaim] })), "unknown-enum");
    }
  });

  test("rejects duplicate claim ids and non-integer or non-finite counts", () => {
    const duplicate = normalizeScorecardInput(
      rawScorecard({
        claims: [validRawClaim(), { ...validRawClaim(), dimension: "requirement_fidelity" }],
        coverage: { owed: 2, reached: 2, compared: 2 },
      }),
    );
    expectParseFailure(duplicate, "duplicate-claim-id");

    const badCounts = [
      { owed: 1.5, reached: 1, compared: 1 },
      { owed: 1, reached: 1.2, compared: 1 },
      { owed: 1, reached: 1, compared: 0.5 },
      { owed: Number.NaN, reached: 1, compared: 1 },
      { owed: 1, reached: Number.POSITIVE_INFINITY, compared: 1 },
    ];
    for (const coverage of badCounts) {
      expectParseFailure(normalizeScorecardInput(rawScorecard({ coverage })), "invalid-number");
    }
    const nonIntegerSignal = rawScorecard({
      signals: { ...(rawScorecard().signals as Record<string, unknown>), design_metrics_hard_failures: 1.5 },
    });
    expectParseFailure(normalizeScorecardInput(nonIntegerSignal), "invalid-number");
  });

  test("rejects malformed shapes and non-object inputs", () => {
    for (const bad of [null, 42, "scorecard", []]) {
      expectParseFailure(normalizeScorecardInput(bad), "invalid-shape");
    }
  });

  test("derives omitted signals from context and rejects explicit mismatches", () => {
    const derived = normalizeScorecardInput(
      {
        claims: [validRawClaim()],
        coverage: { owed: 1, reached: 1, compared: 1 },
        signals: {},
        over_design_findings: [],
      },
      { verdict: "on-track", surface: "behavioral", hasPrototype: false },
    );
    expect(derived.ok).toBe(true);
    if (derived.ok) {
      expect(derived.input.signals.verdict).toBe("on-track");
      expect(derived.input.signals.surface).toBe("behavioral");
      expect(derived.input.signals.has_prototype).toBe(false);
    }

    const baseSignals = rawScorecard().signals as Record<string, unknown>;
    expectParseFailure(
      normalizeScorecardInput(rawScorecard(), { verdict: "impl-drift", surface: "behavioral", hasPrototype: false }),
      "signal-mismatch",
    );
    expectParseFailure(
      normalizeScorecardInput(rawScorecard(), { verdict: "on-track", surface: "visual", hasPrototype: false }),
      "signal-mismatch",
    );
    expectParseFailure(
      normalizeScorecardInput(
        rawScorecard({ signals: { ...baseSignals, has_prototype: true } }),
        { verdict: "on-track", surface: "behavioral", hasPrototype: false },
      ),
      "signal-mismatch",
    );
  });

  test("applies safe defaults and derives coverage when omitted", () => {
    const result = normalizeScorecardInput({
      claims: [
        { dimension: "goal_attainment", goal_result: "match", evidence_tier: "observed-runtime" },
        { dimension: "goal_attainment", goal_result: "missing", evidence_tier: "observed-runtime" },
      ],
      signals: { surface: "behavioral", verdict: "on-track" },
    });
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.input.claims).toHaveLength(2);
    expect(result.input.claims[0]!.id.length).toBeGreaterThan(0);
    expect(result.input.claims[0]!.id).not.toBe(result.input.claims[1]!.id);
    expect(result.input.claims[1]!.severity).toBe("major");
    expect(result.input.coverage).toEqual({ owed: 2, reached: 1, compared: 1 });
    expect(result.input.signals).toMatchObject({
      surface: "behavioral",
      verdict: "on-track",
      packet_truncated: false,
      shell_less: false,
      visual_captures_paired: null,
      design_metrics_hard_failures: 0,
      design_metrics_advisories: 0,
      has_prototype: false,
    });
    expect(result.input.over_design_findings).toEqual([]);
  });

  test("parseVerificationScorecardFile parses valid JSON and rejects malformed or computed JSON", () => {
    const parsed = parseVerificationScorecardFile(JSON.stringify(rawScorecard()));
    expect(parsed.ok).toBe(true);
    if (parsed.ok) {
      expect(parsed.input.claims[0]?.dimension).toBe("goal_attainment");
    }
    const malformed = parseVerificationScorecardFile("{not-json");
    expect(malformed.ok).toBe(false);
    if (!malformed.ok) {
      expect(malformed.issue.message.length).toBeGreaterThan(0);
    }
    const computed = parseVerificationScorecardFile(
      JSON.stringify({ ...rawScorecard(), score_version: VERIFICATION_SCORECARD_VERSION }),
    );
    expectParseFailure(computed, "computed-field-supplied");
  });
});

describe("I-001592 packet_truncated regression", () => {
  test("packet_truncated caps confidence at the exported ceiling and records the cap", () => {
    const scorecard = computeVerificationScorecard(
      input({
        claims: fullMatchClaims(),
        coverage: { owed: 4, reached: 4, compared: 4 },
        signals: { packet_truncated: true },
      }),
    );
    expect(scorecard.confidence.pct).toBe(SCORECARD_CONFIDENCE_CAPS.packet_truncated);
    expect(scorecard.caps).toContainEqual(
      expect.objectContaining({
        code: "packet_truncated",
        ceiling: SCORECARD_CONFIDENCE_CAPS.packet_truncated,
      }),
    );
  });
});
