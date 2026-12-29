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
  filterTruncatedScopes,
  hasSensitiveChangedPath,
  prReviewSeatPrompt,
  readTallyConfidence,
  renderReviewMarkdown,
  renderScoreBreakdown,
  renderVerdictHead,
  resolveHighRiskUnverified,
  resolveSensitiveSurface,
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
    expect(ciMissing.scorePct).toBe(100);
    expect(ciMissing.caps).toEqual([]);
    expect(ciMissing.band).toBe("mergeable");
    expect(ciMissing.dimensions.verification_hygiene.factors).toEqual(["ci-missing"]);

    const ciPending = computeDeliveryScore({ ...CLEAN, ciStatus: "pending" });
    expect(ciPending.scorePct).toBe(100);
    expect(ciPending.caps).toEqual([]);
    expect(ciPending.dimensions.verification_hygiene.factors).toEqual(["ci-pending"]);

    const ciFailing = computeDeliveryScore({ ...CLEAN, ciStatus: "failing" });
    expect(ciFailing.dimensions.verification_hygiene.score).toBe(85);
    expect(ciFailing.scorePct).toBe(85);
    expect(ciFailing.dimensions.verification_hygiene.factors).toEqual(["ci-failing"]);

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

    const withSince = renderVerdictHead(quickEnvelope, {
      round: 2,
      headSha: "e7c109b123456",
      sinceSha: "a4f9c2e987654",
      gateFloor: 80,
    });
    expect(withSince.split("\n")[2]).toBe("Round 2 \u00b7 `e7c109b` \u00b7 since `a4f9c2e` \u00b7 Gate 80 passed");

    const emptySince = renderVerdictHead(quickEnvelope, {
      round: 2,
      headSha: "e7c109b123456",
      sinceSha: "   ",
      gateFloor: 80,
    });
    expect(emptySince.split("\n")[2]).toBe("Round 2 \u00b7 `e7c109b` \u00b7 Gate 80 passed");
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

describe("Scoring V2 calibration — changedPaths, CI pending/missing, spec decoupling, truncated_scopes, seat prompt & 50-PR replay", () => {
  test("changedPaths precedence: explicit sensitiveSurface > changedPaths > findings fallback", () => {
    for (const sensitivePath of [
      "src/auth/verify.ts",
      "src/security/csp.ts",
      "db/migrations/001_init.sql",
      "src/schema/user.ts",
      "src/store/session.ts",
      "hooks/pre-commit.mjs",
      "packages/api/contracts.ts",
      "src/webhooks/github.ts",
      "src/crypto/hmac.ts",
      "src/billing/invoice.ts",
      "config/secrets.ts",
      "src/db/sqlite.ts",
      "src/middleware/cors.ts",
    ]) {
      expect(hasSensitiveChangedPath([sensitivePath]), sensitivePath).toBe(true);
      const clean = synthesizeReview({
        findings: [],
        scoring: {
          coverage: FULL_COVERAGE,
          reviewLevel: "default",
          ciStatus: "pending",
          hasSpec: false,
          changedPaths: [sensitivePath],
        },
      });
      expect(clean.tally?.dimensions?.security_contracts).toEqual({
        applicable: true,
        weight: 25,
        score: 100,
        factors: [],
      });
      expect(clean.tally?.scorePct, sensitivePath).toBe(100);
      expect(clean.tally?.caps, sensitivePath).toBeUndefined();
    }

    expect(
      resolveSensitiveSurface(
        { sensitiveSurface: false, changedPaths: ["src/auth/verify.ts"] },
        [{ category: "security", file_path: "src/auth/verify.ts" }],
      ),
    ).toBe(false);
    expect(
      resolveSensitiveSurface(
        { sensitiveSurface: true, changedPaths: ["src/ui/label.ts"] },
        [],
      ),
    ).toBe(true);
    expect(
      resolveSensitiveSurface(
        { changedPaths: ["src/ui/label.ts"] },
        [{ category: "security", file_path: "src/ui/label.ts" }],
      ),
    ).toBe(false);
    expect(
      resolveSensitiveSurface(
        {},
        [{ category: "security", file_path: "src/ui/label.ts" }],
      ),
    ).toBe(true);

    expect(() =>
      computeDeliveryScore({ findings: [], changedPaths: ["src/a\nb.ts"] }),
    ).toThrow(TypeError);
  });

  test("Round 1 finding remediated in Round 2 keeps security_contracts at 100 instead of N/A", () => {
    const r1 = synthesizeReview({
      findings: [
        {
          mergeClass: "must-fix",
          category: "security",
          file_path: "src/webhooks/verify.ts",
          title: "Non-constant-time comparison",
          body: "Uses === on HMAC digests, leaking timing.",
          fix: "Use crypto.subtle.timingSafeEqual.",
        },
      ],
      scoring: {
        coverage: FULL_COVERAGE,
        reviewLevel: "deep",
        ciStatus: "failing",
        changedPaths: ["src/webhooks/verify.ts"],
      },
    });
    expect(r1.tally?.dimensions?.security_contracts.applicable).toBe(true);
    expect(r1.tally?.dimensions?.security_contracts.score).toBeLessThan(100);
    expect(r1.tally?.caps).toContain("high-risk-unverified");

    const r2 = synthesizeReview({
      findings: [],
      scoring: {
        coverage: FULL_COVERAGE,
        reviewLevel: "deep",
        ciStatus: "pending",
        changedPaths: ["src/webhooks/verify.ts"],
      },
    });
    expect(r2.tally?.dimensions?.security_contracts).toEqual({
      applicable: true,
      weight: 25,
      score: 100,
      factors: [],
    });
    expect(r2.tally?.scorePct).toBe(100);
    expect(r2.tally?.caps).toBeUndefined();
  });

  test("renderScoreBreakdown labels unlinked spec_alignment as 'no linked issue' and keeps CI notes", () => {
    const env = synthesizeReview({
      findings: [],
      scoring: {
        coverage: FULL_COVERAGE,
        reviewLevel: "default",
        ciStatus: "pending",
        hasSpec: false,
        changedPaths: ["src/format.ts"],
      },
    });
    const breakdown = renderScoreBreakdown(env.tally);
    expect(breakdown).toContain("| Security & contracts | 25% | N/A | not applicable |");
    expect(breakdown).toContain("| Spec alignment | 15% | N/A | no linked issue |");
    expect(breakdown).toContain("| Verification & hygiene | 15% | 100 | checks pending |");
    expect(env.tally?.scorePct).toBe(100);
    expect(env.tally?.score_version).toBe(SCORING_V2_SCORE_VERSION);

    const missingEnv = synthesizeReview({
      findings: [],
      scoring: {
        coverage: FULL_COVERAGE,
        reviewLevel: "default",
        ciStatus: "none",
        hasSpec: false,
        changedPaths: ["src/format.ts"],
      },
    });
    expect(renderScoreBreakdown(missingEnv.tally)).toContain(
      "| Verification & hygiene | 15% | 100 | checks not reported |",
    );
    expect(missingEnv.tally?.scorePct).toBe(100);
  });

  test("resolveHighRiskUnverified distinguishes clean pending CI from failing CI or security findings", () => {
    expect(resolveHighRiskUnverified({ ciStatus: "pending" }, true, [])).toBe(false);
    expect(resolveHighRiskUnverified({ ciStatus: "none" }, true, [])).toBe(false);
    expect(resolveHighRiskUnverified({ ciStatus: "failing" }, true, [])).toBe(true);
    expect(
      resolveHighRiskUnverified({ ciStatus: "pending" }, true, [
        { category: "security", file_path: "src/auth/login.ts" },
      ]),
    ).toBe(true);
    expect(resolveHighRiskUnverified({ ciStatus: "green" }, true, [
      { category: "security", file_path: "src/auth/login.ts" },
    ])).toBe(false);
    expect(resolveHighRiskUnverified({ highRiskUnverified: true, ciStatus: "green" }, false, [])).toBe(true);
    expect(resolveHighRiskUnverified({ highRiskUnverified: false, ciStatus: "failing" }, true, [])).toBe(false);
  });

  test("filterTruncatedScopes strips negative disclaimers while preserving real paths and exception clauses", () => {
    expect(
      filterTruncatedScopes([
        "none",
        "(none)",
        "None (full diff reviewed)",
        "N/A",
        "not applicable",
        "not truncated",
        "Nothing skipped",
        "zero truncated scopes",
        "No truncated scopes.",
        "No truncated scopes reported",
        "No truncation occurred",
        "No broad cross-file dependency tracing beyond changed files",
        "All changed files read.",
        "All scopes read in full.",
        "Full diff was read",
        "No truncated scopes \u2014 all files reviewed",
        "No truncated scopes: except src/auth/legacy.ts",
        "No files truncated \u2014 packages/engine/src/big.ts skipped",
        "none; src/auth.ts unread",
        "none; except src/auth/session.ts",
        "No truncation - packages/db/**",
        "No broad cross-file sweep; auth.ts unread",
        "No broad cross-file sweep - Dockerfile unread",
        "No broad cross-file sweep \u2014 Dockerfile unread",
        "No broad cross-file sweep - build.gradle unread",
        "No truncated scopes: except legacy",
        "src/auth/legacy.ts",
        "packages/engine/**",
        "packages/none/index.ts",
      ]),
    ).toEqual([
      "No truncated scopes: except src/auth/legacy.ts",
      "No files truncated \u2014 packages/engine/src/big.ts skipped",
      "none; src/auth.ts unread",
      "none; except src/auth/session.ts",
      "No truncation - packages/db/**",
      "No broad cross-file sweep; auth.ts unread",
      "No broad cross-file sweep - Dockerfile unread",
      "No broad cross-file sweep \u2014 Dockerfile unread",
      "No broad cross-file sweep - build.gradle unread",
      "No truncated scopes: except legacy",
      "src/auth/legacy.ts",
      "packages/engine/**",
      "packages/none/index.ts",
    ]);

    const envWithDisclaimer = synthesizeReview({
      findings: [],
      truncated_scopes: ["No truncated scopes.", "No broad cross-file dependency tracing"],
      scoring: {
        coverage: FULL_COVERAGE,
        reviewLevel: "default",
        ciStatus: "pending",
        hasSpec: false,
      },
    });
    expect(envWithDisclaimer.truncated_scopes).toBeUndefined();
    expect(envWithDisclaimer.tally?.caps).toBeUndefined();
    expect(envWithDisclaimer.tally?.scorePct).toBe(100);

    const legacyWithDisclaimer = synthesizeReview({
      findings: [],
      truncated_scopes: ["No truncated scopes."],
    });
    expect(legacyWithDisclaimer.truncated_scopes).toBeUndefined();
  });

  test("prReviewSeatPrompt instructs slim JSON finding.body and strict truncated_scopes", () => {
    const prompt = prReviewSeatPrompt({
      stage: 2,
      tier: "default",
      domain: "core",
      seat: "reviewer",
      skillRoot: "/tmp/skills/mstar-audit",
      worktreePath: "/tmp/wt",
      reconFacts: ["changed src/auth/verify.ts"],
      budgetRemainingMinutes: 10,
    });
    expect(prompt).toContain("ONLY compact `Why`");
    expect(prompt).toContain("do NOT nest `**Fix sketch**`");
    expect(prompt).toContain("ONLY truly unread changed file paths, globs, or scope ids");
    expect(prompt).toContain('"No truncated scopes"');
  });

  test("50-PR calibration replay produces 0% false caps across clean, sensitive, disclaimer, failing, and spec PRs", () => {
    const replay: Array<{ label: string; env: ReturnType<typeof synthesizeReview> }> = [];

    for (let i = 0; i < 15; i += 1) {
      const ciStatus = i % 3 === 0 ? "green" : i % 3 === 1 ? "pending" : "none";
      const env = synthesizeReview({
        findings: [],
        scoring: {
          coverage: FULL_COVERAGE,
          reviewLevel: "default",
          ciStatus,
          hasSpec: false,
          changedPaths: [`src/utils/format-${i}.ts`],
        },
      });
      replay.push({ label: `clean-${i}-${ciStatus}`, env });
      expect(env.tally?.scorePct, `clean-${i}`).toBe(100);
      expect(env.tally?.caps, `clean-${i}`).toBeUndefined();
      expect(env.tally?.dimensions?.security_contracts.applicable, `clean-${i}`).toBe(false);
      expect(env.tally?.dimensions?.spec_alignment.applicable, `clean-${i}`).toBe(false);
    }

    const sensitiveSamples = [
      "src/auth/verify.ts",
      "src/security/headers.ts",
      "db/migrations/002_idx.sql",
      "src/schema/orders.ts",
      "src/store/tokens.ts",
      "hooks/pre-push.mjs",
      "src/contract/events.ts",
      "src/webhooks/stripe.ts",
      "src/crypto/sign.ts",
      "src/billing/charge.ts",
    ];
    for (let i = 0; i < sensitiveSamples.length; i += 1) {
      const env = synthesizeReview({
        findings: [],
        scoring: {
          coverage: FULL_COVERAGE,
          reviewLevel: "deep",
          ciStatus: i % 2 === 0 ? "pending" : "none",
          hasSpec: false,
          changedPaths: [sensitiveSamples[i]!],
        },
      });
      replay.push({ label: `sensitive-clean-${i}`, env });
      expect(env.tally?.scorePct, sensitiveSamples[i]).toBe(100);
      expect(env.tally?.caps, sensitiveSamples[i]).toBeUndefined();
      expect(env.tally?.dimensions?.security_contracts, sensitiveSamples[i]).toEqual({
        applicable: true,
        weight: 25,
        score: 100,
        factors: [],
      });
    }

    const disclaimers = [
      "none",
      "(none)",
      "N/A",
      "No truncated scopes.",
      "zero truncated scopes",
      "No truncation",
      "not applicable",
      "No broad cross-file dependency tracing performed",
      "All changed files read.",
      "Full diff read",
    ];
    for (let i = 0; i < disclaimers.length; i += 1) {
      const env = synthesizeReview({
        findings: [],
        truncated_scopes: [disclaimers[i]!],
        scoring: {
          coverage: FULL_COVERAGE,
          reviewLevel: "default",
          ciStatus: "pending",
          hasSpec: false,
          changedPaths: [`src/feature-${i}.ts`],
        },
      });
      replay.push({ label: `disclaimer-${i}`, env });
      expect(env.truncated_scopes, disclaimers[i]).toBeUndefined();
      expect(env.tally?.caps, disclaimers[i]).toBeUndefined();
      expect(env.tally?.scorePct, disclaimers[i]).toBe(100);
    }

    for (let i = 0; i < 5; i += 1) {
      const env = synthesizeReview({
        findings: [],
        truncated_scopes: [`packages/large/part-${i}/**`],
        scoring: {
          coverage: FULL_COVERAGE,
          reviewLevel: "default",
          ciStatus: "green",
          hasSpec: false,
          changedPaths: [`packages/large/part-${i}/index.ts`],
        },
      });
      replay.push({ label: `real-trunc-${i}`, env });
      expect(env.tally?.caps, `real-trunc-${i}`).toEqual(["truncated-scopes"]);
      expect(env.tally?.scorePct, `real-trunc-${i}`).toBe(85);
    }

    for (let i = 0; i < 5; i += 1) {
      const failingCi = i < 3;
      const env = synthesizeReview({
        findings: failingCi
          ? []
          : [
              {
                mergeClass: "should-fix",
                category: "security",
                file_path: "src/auth/session.ts",
                title: "Missing expiry check",
                body: "Session cookie lacks maxAge bound.",
              },
            ],
        scoring: {
          coverage: FULL_COVERAGE,
          reviewLevel: "deep",
          ciStatus: failingCi ? "failing" : "pending",
          hasSpec: false,
          changedPaths: ["src/auth/session.ts"],
        },
      });
      replay.push({ label: `high-risk-${i}`, env });
      expect(env.tally?.caps, `high-risk-${i}`).toContain("high-risk-unverified");
      expect(env.tally!.scorePct, `high-risk-${i}`).toBeLessThanOrEqual(80);
    }

    for (let i = 0; i < 5; i += 1) {
      const unmet = i === 0 ? [] : [{ unsafeToShip: i >= 4 }];
      const env = synthesizeReview({
        findings: [],
        unmetAc: unmet,
        scoring: {
          coverage: FULL_COVERAGE,
          reviewLevel: "default",
          ciStatus: "green",
          hasSpec: true,
          changedPaths: [`src/spec-${i}.ts`],
        },
      });
      replay.push({ label: `spec-${i}`, env });
      expect(env.tally?.dimensions?.spec_alignment.applicable, `spec-${i}`).toBe(true);
      expect(env.tally?.dimensions?.spec_alignment.score, `spec-${i}`).toBe(
        i === 0 ? 100 : i >= 4 ? 75 : 85,
      );
    }

    expect(replay).toHaveLength(50);
    for (const item of replay) {
      expect(item.env.tally?.score_version, item.label).toBe(SCORING_V2_SCORE_VERSION);
      expect(validateMstarReviewV1(item.env), item.label).toEqual({ ok: true, violations: [] });
    }
  });
});
