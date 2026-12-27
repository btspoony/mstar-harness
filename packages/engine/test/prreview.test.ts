import { afterAll, describe, expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, readdirSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import {
  PR_REVIEW_CATEGORIES,
  PR_REVIEW_NUDGE_CADENCE,
  PR_REVIEW_TIER_BUDGETS,
  PR_SCORE_BANDS,
  computePrTally,
  extractFilePathFromEvidence,
  normalizePrReviewCategory,
  prReviewReportPath,
  prReviewSeatPrompt,
  renderReviewMarkdown,
  resolvePrReviewSettlement,
  scoreBand,
  synthesizeReview,
  validateMstarReviewV1,
  validatePrReviewReport,
} from "../src/domains/review-qc/prreview.js";
import type { GateResult } from "../src/kernel/core.js";
import { MSTAR_REVIEW_V1_PAYLOAD_SCHEMA } from "../src/kernel/qcreview-schema.js";
import type { MstarReviewFinding, PrReviewRunFacts, PrScoreBand, PrTallyInput, PrTallyResult, PrVerdict } from "../src/domains/review-qc/prreview.js";

function codes(result: GateResult): string[] {
  return result.violations.map((v) => v.code);
}

const n = (count: number, mergeClass: "must-fix" | "should-fix" | "may-fix" | "nit") =>
  Array.from({ length: count }, () => ({ mergeClass }));

const CHECK_TABLE: Array<{
  row: number;
  label: string;
  input: PrTallyInput;
  expected: { scorePct: number; band: PrScoreBand; verdict: PrVerdict; tally: PrTallyResult["tally"]; display: string };
}> = [
  { row: 1, label: "0/0/0/0 clean", input: { findings: [] }, expected: { scorePct: 100, band: "mergeable", verdict: "ship it", tally: { mustFix: 0, shouldFix: 0, mayFix: 0, nit: 0 }, display: "ship it · 100% (mergeable)" } },
  { row: 2, label: "1 safe unmet AC", input: { findings: [], unmetAc: [{ unsafeToShip: false }] }, expected: { scorePct: 88, band: "good", verdict: "needs fixes", tally: { mustFix: 0, shouldFix: 1, mayFix: 0, nit: 0 }, display: "needs fixes · 88% (good)" } },
  { row: 3, label: "1 unsafe unmet AC", input: { findings: [], unmetAc: [{ unsafeToShip: true }] }, expected: { scorePct: 55, band: "fail", verdict: "blocked", tally: { mustFix: 1, shouldFix: 0, mayFix: 0, nit: 0 }, display: "blocked · 55% (fail)" } },
  { row: 4, label: "0/0/0/2", input: { findings: n(2, "nit") }, expected: { scorePct: 97, band: "mergeable", verdict: "ship it", tally: { mustFix: 0, shouldFix: 0, mayFix: 0, nit: 2 }, display: "ship it · 97% (mergeable)" } },
  { row: 5, label: "0/1/0/0", input: { findings: n(1, "should-fix") }, expected: { scorePct: 88, band: "good", verdict: "needs fixes", tally: { mustFix: 0, shouldFix: 1, mayFix: 0, nit: 0 }, display: "needs fixes · 88% (good)" } },
  { row: 6, label: "0/1/0/1", input: { findings: [...n(1, "should-fix"), ...n(1, "nit")] }, expected: { scorePct: 86, band: "good", verdict: "needs fixes", tally: { mustFix: 0, shouldFix: 1, mayFix: 0, nit: 1 }, display: "needs fixes · 86% (good)" } },
  { row: 7, label: "0/0/2/0", input: { findings: n(2, "may-fix") }, expected: { scorePct: 90, band: "mergeable", verdict: "ship it", tally: { mustFix: 0, shouldFix: 0, mayFix: 2, nit: 0 }, display: "ship it · 90% (mergeable)" } },
  { row: 8, label: "0/0/6/0 cap", input: { findings: n(6, "may-fix") }, expected: { scorePct: 85, band: "good", verdict: "ship it", tally: { mustFix: 0, shouldFix: 0, mayFix: 6, nit: 0 }, display: "ship it · 85% (good)" } },
  { row: 9, label: "1/0/0/0", input: { findings: n(1, "must-fix") }, expected: { scorePct: 55, band: "fail", verdict: "blocked", tally: { mustFix: 1, shouldFix: 0, mayFix: 0, nit: 0 }, display: "blocked · 55% (fail)" } },
  { row: 10, label: "1/2/0/1", input: { findings: [...n(1, "must-fix"), ...n(2, "should-fix"), ...n(1, "nit")] }, expected: { scorePct: 32, band: "fail", verdict: "blocked", tally: { mustFix: 1, shouldFix: 2, mayFix: 0, nit: 1 }, display: "blocked · 32% (fail)" } },
  { row: 11, label: "3/0/0/0", input: { findings: n(3, "must-fix") }, expected: { scorePct: 25, band: "fail", verdict: "blocked", tally: { mustFix: 3, shouldFix: 0, mayFix: 0, nit: 0 }, display: "blocked · 25% (fail)" } },
  { row: 12, label: "0/0/0/10 cap", input: { findings: n(10, "nit") }, expected: { scorePct: 92, band: "mergeable", verdict: "ship it", tally: { mustFix: 0, shouldFix: 0, mayFix: 0, nit: 10 }, display: "ship it · 92% (mergeable)" } },
  { row: 13, label: "7/0/0/0 floor", input: { findings: n(7, "must-fix") }, expected: { scorePct: 0, band: "fail", verdict: "blocked", tally: { mustFix: 7, shouldFix: 0, mayFix: 0, nit: 0 }, display: "blocked · 0% (fail)" } },
  { row: 14, label: "1/0/0/1 incomplete", input: { findings: [...n(1, "must-fix"), ...n(1, "nit")], incomplete: { reason: "Seat stopped", unscanned: ["src/a.ts"] } }, expected: { scorePct: 53, band: "fail", verdict: "incomplete", tally: { mustFix: 1, shouldFix: 0, mayFix: 0, nit: 1 }, display: "incomplete · 53% (fail, partial)" } },
];

function fullFindings(findings: PrTallyInput["findings"]): MstarReviewFinding[] {
  return findings.map((f, i) => ({ mergeClass: f.mergeClass, title: `Finding ${i + 1}`, body: `Body for finding ${i + 1}.` }));
}

describe("computePrTally — check table, display header, bands, caps, floor, override", () => {
  test.each(CHECK_TABLE)("row $row ($label) matches tally, display header, synthesis, and validation", ({ input, expected }) => {
    const result = computePrTally(input);
    expect(result).toMatchObject({
      scorePct: expected.scorePct,
      band: expected.band,
      verdict: expected.verdict,
      tally: expected.tally,
    });
    expect(result.band).toBe(scoreBand(result.scorePct));
    expect(result.chatHeader.split("\n").slice(0, 2).join("\n")).toBe(
      `${expected.display}\nmust-fix=${expected.tally.mustFix} should-fix=${expected.tally.shouldFix} may-fix=${expected.tally.mayFix} nit=${expected.tally.nit}`,
    );

    const synthesized = synthesizeReview({ findings: fullFindings(input.findings), incomplete: input.incomplete, unmetAc: input.unmetAc });
    expect(synthesized.verdict).toBe(result.verdict);
    expect(synthesized.tally).toEqual(result);
    expect(validateMstarReviewV1(synthesized)).toMatchObject({ ok: true, violations: [] });
    expect(validateMstarReviewV1({
      schema: "mstar.review/v1",
      verdict: result.verdict,
      summary_md: result.chatHeader,
      tally: result,
      ...(result.incomplete === undefined ? {} : { incomplete: result.incomplete }),
      findings: [],
    })).toMatchObject({ ok: true, violations: [] });
  });

  test.each([
    [100, "mergeable"], [90, "mergeable"], [89, "good"], [80, "good"],
    [79, "pass"], [60, "pass"], [59, "fail"], [0, "fail"],
  ] as const)("scoreBand(%i) → %s", (scorePct, band) => {
    expect(scoreBand(scorePct)).toBe(band);
  });

  test("caps, floor at 0, and score-never-overrides-verdict invariants", () => {
    expect(computePrTally({ findings: [...n(50, "may-fix"), ...n(20, "nit")] })).toMatchObject({ scorePct: 77, band: "pass", verdict: "ship it" });
    expect(computePrTally({ findings: n(4, "may-fix") })).toMatchObject({
      scorePct: 87,
      verdict: "ship it",
      tally: { mayFix: 4 },
      chatHeader: "ship it · 87% (good)\nmust-fix=0 should-fix=0 may-fix=4 nit=0",
    });
    expect(computePrTally({ findings: n(20, "must-fix") })).toMatchObject({ scorePct: 0, band: "fail", verdict: "blocked" });
    expect(computePrTally({ findings: [...n(1, "must-fix"), ...n(1, "nit")] }).chatHeader).toBe("blocked · 53% (fail)\nmust-fix=1 should-fix=0 may-fix=0 nit=1");
  });
});

describe("computePrTally — leftover unmet-AC increments and mergeClass refusals", () => {
  test("routes unmetAc surfaces and stays additive to findings", () => {
    expect(computePrTally({ findings: [], unmetAc: [{ unsafeToShip: true }] })).toMatchObject({ tally: { mustFix: 1, shouldFix: 0 }, verdict: "blocked", scorePct: 55 });
    expect(computePrTally({ findings: [], unmetAc: [{ unsafeToShip: false }] })).toMatchObject({ tally: { mustFix: 0, shouldFix: 1 }, verdict: "needs fixes", scorePct: 88 });
    expect(computePrTally({ findings: [], unmetAc: [{ unsafeToShip: true }, { unsafeToShip: false }] })).toMatchObject({ tally: { mustFix: 1, shouldFix: 1 }, verdict: "blocked", scorePct: 43 });
    expect(computePrTally({ findings: [], unmetAc: [{ unsafeToShip: true, surface: "tests" }, { unsafeToShip: false, surface: "docs" }] })).toMatchObject({ tally: { mustFix: 0, shouldFix: 0, mayFix: 2, nit: 0 }, verdict: "ship it", scorePct: 90 });
    expect(computePrTally({ findings: [], unmetAc: [{ unsafeToShip: true, surface: "implementation" }] })).toMatchObject({ tally: { mustFix: 1 }, verdict: "blocked" });
    expect(computePrTally({ findings: [], unmetAc: [{ unsafeToShip: false, surface: "implementation" }] })).toMatchObject({ tally: { shouldFix: 1 }, verdict: "needs fixes" });
    expect(computePrTally({ findings: [], unmetAc: [{ unsafeToShip: true, surface: "tests" }, { unsafeToShip: false, surface: "implementation" }] })).toMatchObject({ tally: { mustFix: 0, shouldFix: 1, mayFix: 1 }, verdict: "needs fixes" });
    expect(computePrTally({ findings: n(1, "nit"), unmetAc: [{ unsafeToShip: false }] })).toMatchObject({ tally: { shouldFix: 1, nit: 1 }, verdict: "needs fixes", scorePct: 86 });
  });

  test.each([
    [{ unsafeToShip: false, surface: "documentation" }, "unmetAc[0].surface must be one of implementation | tests | docs"],
    [{ unsafeToShip: true, surface: "test" }, "unmetAc[0].surface must be one of implementation | tests | docs"],
    ["tests", "unmetAc[0] must be an object"],
    [{ surface: "tests" }, "unmetAc[0].unsafeToShip must be a boolean"],
    [{ unsafeToShip: "no", surface: "docs" }, "unmetAc[0].unsafeToShip must be a boolean"],
  ] as ReadonlyArray<readonly [unknown, string]>)("rejects invalid unmetAc entry %p", (entry, expected) => {
    expect(() => computePrTally({ findings: [], unmetAc: [entry] as unknown as PrTallyInput["unmetAc"] })).toThrow(expected);
  });

  test.each([
    ["mustfix", 'computePrTally: findings[0].mergeClass must be one of must-fix | should-fix | may-fix | nit - got "mustfix"'],
    ["must_fix", "must-fix | should-fix | may-fix | nit"],
    ["", "must-fix | should-fix | may-fix | nit"],
    [{}, "must-fix | should-fix | may-fix | nit"],
    [42, "must-fix | should-fix | may-fix | nit"],
    [undefined, "computePrTally: findings[0].mergeClass must be one of must-fix | should-fix | may-fix | nit - got undefined"],
  ] as ReadonlyArray<readonly [unknown, string]>)("rejects off-enum mergeClass %p", (mergeClass, expected) => {
    const entry = mergeClass === undefined ? {} : { mergeClass };
    expect(() => computePrTally({ findings: [entry] as unknown as PrTallyInput["findings"] })).toThrow(TypeError);
    expect(() => computePrTally({ findings: [entry] as unknown as PrTallyInput["findings"] })).toThrow(expected);
  });
});

describe("prReviewReportPath — target forms, escalation, stage evidence, and guards", () => {
  const tmp = mkdtempSync(join(tmpdir(), "engine-prreview-path-"));
  afterAll(() => rmSync(tmp, { recursive: true, force: true }));
  const mkDir = (name: string) => {
    const dir = join(tmp, name);
    mkdirSync(dir, { recursive: true });
    return dir;
  };

  test("resolves pr, branch, diff-sha, bare diff, empty headSha, default date, and missing reviewsDir without writing", () => {
    const dir = mkDir("targets");
    expect(prReviewReportPath({ reviewsDir: dir, date: "2026-08-24", target: { kind: "pr", n: 134 } })).toBe(join(dir, "2026-08-24-pr134", "report.md"));
    expect(prReviewReportPath({ reviewsDir: dir, date: "2026-08-24", target: { kind: "branch", slug: "feat-x" } })).toBe(join(dir, "2026-08-24-branch-feat-x", "report.md"));
    expect(prReviewReportPath({ reviewsDir: dir, date: "2026-08-24", target: { kind: "diff", headSha: "abc1234def5678" } })).toBe(join(dir, "2026-08-24-diff-abc1234", "report.md"));
    expect(prReviewReportPath({ reviewsDir: dir, date: "2026-08-24", target: { kind: "diff" } })).toBe(join(dir, "2026-08-24-diff", "report.md"));
    expect(prReviewReportPath({ reviewsDir: dir, date: "2026-08-24", target: { kind: "diff", headSha: "" } })).toBe(join(dir, "2026-08-24-diff", "report.md"));
    expect(readdirSync(dir)).toEqual([]);

    const today = new Date();
    const local = `${today.getFullYear()}-${String(today.getMonth() + 1).padStart(2, "0")}-${String(today.getDate()).padStart(2, "0")}`;
    expect(prReviewReportPath({ reviewsDir: dir, target: { kind: "pr", n: 1 } })).toBe(join(dir, `${local}-pr1`, "report.md"));
    expect(prReviewReportPath({ reviewsDir: join(tmp, "not-created-yet"), date: "2026-08-24", target: { kind: "pr", n: 5 } })).toBe(join(tmp, "not-created-yet", "2026-08-24-pr5", "report.md"));

    expect(() => prReviewReportPath({ reviewsDir: dir, date: "20260824", target: { kind: "pr", n: 1 } })).toThrow(/YYYY-MM-DD/);
    // @ts-expect-error see packages/engine/src/domains/review-qc/prreview.ts
    expect(() => prReviewReportPath({ reviewsDir: tmp, date: "2026-08-24", target: { kind: "pr", n: 3 }, stage: 1 })).toThrow(/slug/);
    // @ts-expect-error see packages/engine/src/domains/review-qc/prreview.ts
    expect(() => prReviewReportPath({ reviewsDir: tmp, date: "2026-08-24", target: { kind: "pr", n: 3 }, slug: "api-seat" })).toThrow(/stage and slug go together/);
  });

  test("escalates past existing files, directories, and symlinks without touching prior revisions", () => {
    const dir = mkDir("escalate");
    const first = prReviewReportPath({ reviewsDir: dir, date: "2026-08-24", target: { kind: "pr", n: 7 } });
    mkdirSync(dirname(first), { recursive: true });
    writeFileSync(first, "report v1\n");
    expect(prReviewReportPath({ reviewsDir: dir, date: "2026-08-24", target: { kind: "pr", n: 7 } })).toBe(join(dir, "2026-08-24-pr7", "report-r2.md"));
    expect(readdirSync(join(dir, "2026-08-24-pr7"))).toEqual(["report.md"]);

    const runDir8 = join(dir, "2026-08-25-pr8");
    mkdirSync(runDir8, { recursive: true });
    writeFileSync(join(runDir8, "report-r2.md"), "v2\n");
    const third = prReviewReportPath({ reviewsDir: dir, date: "2026-08-25", target: { kind: "pr", n: 8 } });
    expect(third).toBe(join(runDir8, "report-r3.md"));
    writeFileSync(third, "v3\n");
    expect(prReviewReportPath({ reviewsDir: dir, date: "2026-08-25", target: { kind: "pr", n: 8 } })).toBe(join(runDir8, "report-r4.md"));

    const runDirLoop = join(dir, "2026-08-27-branch-topic-a");
    mkdirSync(runDirLoop, { recursive: true });
    for (let i = 0; i < 5; i++) {
      const next = prReviewReportPath({ reviewsDir: dir, date: "2026-08-27", target: { kind: "branch", slug: "topic-a" } });
      expect(dirname(next)).toBe(runDirLoop);
      writeFileSync(next, `gen ${i}\n`);
    }
    expect(readdirSync(runDirLoop).sort()).toEqual(["report-r2.md", "report-r3.md", "report-r4.md", "report-r5.md", "report.md"]);

    mkdirSync(join(dir, "2026-08-28-pr10", "report.md"), { recursive: true });
    expect(prReviewReportPath({ reviewsDir: dir, date: "2026-08-28", target: { kind: "pr", n: 10 } })).toBe(join(dir, "2026-08-28-pr10", "report-r2.md"));

    const symDir = join(dir, "2026-08-28-pr11");
    mkdirSync(symDir, { recursive: true });
    const escapeDir = mkdtempSync(join(tmpdir(), "engine-prreview-outside-"));
    symlinkSync(join(escapeDir, "target.md"), join(symDir, "report.md"));
    try {
      const resolved = prReviewReportPath({ reviewsDir: dir, date: "2026-08-28", target: { kind: "pr", n: 11 } });
      expect(resolved).toBe(join(symDir, "report-r2.md"));
      expect(resolved.startsWith(dir)).toBe(true);
    } finally {
      rmSync(join(symDir, "report.md"));
      rmSync(escapeDir, { recursive: true, force: true });
    }
  });

  test("stage evidence is stable per seat and refuses directories or symlinks", () => {
    const dir = mkDir("stage");
    const runDir = join(dir, "2026-08-26-pr9");
    mkdirSync(runDir, { recursive: true });
    const stage1 = prReviewReportPath({ reviewsDir: dir, date: "2026-08-26", target: { kind: "pr", n: 9 }, stage: 1, slug: "api-seat" });
    expect(stage1).toBe(join(runDir, "stage1-api-seat.md"));
    writeFileSync(stage1, "seat 1\n");
    expect(prReviewReportPath({ reviewsDir: dir, date: "2026-08-26", target: { kind: "pr", n: 9 }, stage: 1, slug: "api-seat" })).toBe(stage1);
    expect(prReviewReportPath({ reviewsDir: dir, date: "2026-08-26", target: { kind: "pr", n: 9 }, stage: 2, slug: "api-seat" })).toBe(join(runDir, "stage2-api-seat.md"));
    expect(prReviewReportPath({ reviewsDir: dir, date: "2026-08-26", target: { kind: "pr", n: 9 } })).toBe(join(runDir, "report.md"));

    const occ = join(dir, "2026-08-30-pr12");
    mkdirSync(join(occ, "stage1-api-seat.md"), { recursive: true });
    expect(() => prReviewReportPath({ reviewsDir: dir, date: "2026-08-30", target: { kind: "pr", n: 12 }, stage: 1, slug: "api-seat" })).toThrow(/not a regular file/);
    const outside = join(dir, "outside-evidence.md");
    writeFileSync(outside, "outside\n");
    symlinkSync(outside, join(occ, "stage2-api-seat.md"));
    expect(() => prReviewReportPath({ reviewsDir: dir, date: "2026-08-30", target: { kind: "pr", n: 12 }, stage: 2, slug: "api-seat" })).toThrow(/not a regular file/);
  });
});

function report(extra = ""): string {
  return `---\ntype: pr-review\npr: 134\nhead: abc1234567890abcdef\nbase: main\nverdict: needs fixes\nscore_pct: 85\ntally: { must-fix: 0, should-fix: 1, nit: 2 }\ncomments: posted\nreview_url: https://github.com/example/repo/pull/134#pullrequestreview-1\ngenerated_at: 2026-08-24\n${extra}---\n\n- findings: none material\n`;
}

describe("validatePrReviewReport", () => {
  test("accepts valid reports, optional tiers, template order, and elapsed integers", () => {
    for (const extra of ["", "tier: quick\n", "tier: default\n", "tier: deep\n", "elapsed: 12\n", "elapsed: 0\n"]) {
      expect(validatePrReviewReport(report(extra))).toMatchObject({ ok: true, violations: [] });
    }
    const fromTemplate = `---\ntype: pr-review\npr: 134\nurl: https://github.com/example/repo/pull/134\nhead: abc1234567890abcdef\nbase: main\nverdict: needs fixes\nscore_pct: 85\ntally: { must-fix: 0, should-fix: 1, nit: 2 }\ncomments: posted\nreview_url: https://github.com/example/repo/pull/134#pullrequestreview-1\ngenerated_at: 2026-08-24\n---\n\n- findings: none material\n`;
    expect(validatePrReviewReport(fromTemplate)).toMatchObject({ ok: true, violations: [] });
  });

  test("catches arithmetic drift and closed tally key set", () => {
    expect(codes(validatePrReviewReport(report().replace("score_pct: 85", "score_pct: 90")))).toContain("prreview.report.score-mismatch");
    expect(codes(validatePrReviewReport(report().replace("verdict: needs fixes", "verdict: ship it")))).toContain("prreview.report.verdict-mismatch");

    const mayFixOk = report()
      .replace("tally: { must-fix: 0, should-fix: 1, nit: 2 }", "tally: { must-fix: 0, should-fix: 0, may-fix: 2, nit: 0 }")
      .replace("score_pct: 85", "score_pct: 90")
      .replace("verdict: needs fixes", "verdict: ship it");
    expect(validatePrReviewReport(mayFixOk).ok).toBe(true);
    expect(codes(validatePrReviewReport(mayFixOk.replace("score_pct: 90", "score_pct: 100")))).toContain("prreview.report.score-mismatch");

    const blockedMismatch = report()
      .replace("tally: { must-fix: 0, should-fix: 1, nit: 2 }", "tally: { must-fix: 1, should-fix: 0, nit: 0 }")
      .replace("score_pct: 85", "score_pct: 55")
      .replace("verdict: needs fixes", "verdict: ship it");
    const blockedCodes = codes(validatePrReviewReport(blockedMismatch));
    expect(blockedCodes).toContain("prreview.report.verdict-mismatch");
    expect(blockedCodes).not.toContain("prreview.report.score-mismatch");

    for (const badTally of [
      "tally: { must-fix: 0, should-fix: 1, nti: 2 }",
      "tally: { must-fix: 0, should-fix: 1, nit: 2, score: 85 }",
      "tally: { must-fix: 0, should-fix: 1, nit: 2, unverified: 0 }",
      "tally: { must-fix: 0, should-fix: 1, should-fix: 1, nit: 2 }",
    ]) {
      const gate = validatePrReviewReport(report().replace("tally: { must-fix: 0, should-fix: 1, nit: 2 }", badTally));
      expect(gate.ok).toBe(false);
      expect(codes(gate)).toContain("prreview.report.invalid-tally");
      expect(gate.violations.find((v) => v.code === "prreview.report.invalid-tally")?.message).toContain("must-fix, should-fix, may-fix, nit");
    }
  });

  test("enforces comments tri-state, structure checks, elapsed bounds, and incomplete frontmatter", () => {
    expect(validatePrReviewReport(report().replace("comments: posted", "comments: failed").replace("https://github.com/example/repo/pull/134#pullrequestreview-1", "failed: gh: HTTP 502")).ok).toBe(true);
    expect(validatePrReviewReport(report().replace("comments: posted", "comments: n/a-no-pr").replace("https://github.com/example/repo/pull/134#pullrequestreview-1", "n/a")).ok).toBe(true);
    expect(validatePrReviewReport(report().replace("comments: posted", "comments: n/a-not-authorized").replace("https://github.com/example/repo/pull/134#pullrequestreview-1", "n/a")).ok).toBe(true);

    expect(codes(validatePrReviewReport(report().replace("comments: posted", "comments: n/a-no-pr").replace("https://github.com/example/repo/pull/134#pullrequestreview-1", "failed: gh: HTTP 502")))).toContain("prreview.report.failed-comments-collapsed");
    expect(codes(validatePrReviewReport(report().replace("comments: posted", "comments: n/a-not-authorized").replace("https://github.com/example/repo/pull/134#pullrequestreview-1", "failed: gh: error")))).toContain("prreview.report.failed-comments-collapsed");
    expect(codes(validatePrReviewReport(report().replace("comments: posted", "comments: probably-fine")))).toContain("prreview.report.invalid-comments");

    expect(codes(validatePrReviewReport("# no yaml\n"))).toEqual(["prreview.report.missing-frontmatter"]);
    expect(codes(validatePrReviewReport(report().replace("generated_at: 2026-08-24", "generated_at: Aug 24 2026")))).toContain("prreview.report.invalid-generated-at");
    expect(codes(validatePrReviewReport(report().replace("type: pr-review", "type: code-review")))).toContain("prreview.report.invalid-type");
    expect(codes(validatePrReviewReport(report("tier: turbo\n")))).toContain("prreview.report.invalid-tier");
    expect(codes(validatePrReviewReport(report().replace("comments: posted\n", "").replace("generated_at: 2026-08-24\n", "")))).toEqual(expect.arrayContaining(["prreview.report.missing-generated_at", "prreview.report.missing-comments"]));

    for (const line of ["elapsed: -1", 'elapsed: "12m"', "elapsed: 12.5"]) {
      const gate = validatePrReviewReport(report(`${line}\n`));
      expect(gate.violations.find((v) => v.code === "prreview.report.invalid-elapsed")?.message).toBe("elapsed must be a non-negative integer (minutes)");
    }

    const inc = (facts: string) =>
      report(facts)
        .replace("verdict: needs fixes", "verdict: incomplete")
        .replace("score_pct: 85", "score_pct: 55")
        .replace("tally: { must-fix: 0, should-fix: 1, nit: 2 }", "tally: { must-fix: 1, should-fix: 0, nit: 0 }");
    const incFacts = "incomplete_reason: budget spent before the security domain\nunscanned: src/auth.ts, packages/engine\n";
    expect(validatePrReviewReport(inc(incFacts))).toMatchObject({ ok: true, violations: [] });
    expect(validatePrReviewReport(inc("incomplete_reason: operator cancelled\nunscanned: none\n")).ok).toBe(true);
    expect(codes(validatePrReviewReport(inc("incomplete_reason: operator cancelled\nunscanned: src/a.ts,,src/b.ts\n")))).toContain("prreview.report.invalid-unscanned");
    expect(codes(validatePrReviewReport(inc("unscanned: src/auth.ts\n")))).toContain("prreview.report.missing-incomplete_reason");
    expect(codes(validatePrReviewReport(inc("incomplete_reason: budget spent\n")))).toContain("prreview.report.missing-unscanned");
    expect(codes(validatePrReviewReport(inc('incomplete_reason: ""\nunscanned: src/auth.ts\n')))).toContain("prreview.report.invalid-incomplete-reason");
    const drifted = codes(validatePrReviewReport(inc(incFacts).replace("score_pct: 55", "score_pct: 90")));
    expect(drifted).toContain("prreview.report.score-mismatch");
    expect(drifted).not.toContain("prreview.report.verdict-mismatch");
    expect(codes(validatePrReviewReport(report(incFacts)))).toContain("prreview.report.incomplete-unexpected");
  });
});

function reviewDoc(overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    schema: "mstar.review/v1",
    verdict: "needs fixes",
    summary_md: "2 findings: 1 should-fix, 1 nit.",
    findings: [
      { mergeClass: "should-fix", category: "bug", file_path: "src/foo.ts", line_start: 10, line_end: 12, title: "Unhandled null deref", body: "foo() can return null.", fingerprint_hint: "abc123" },
      { mergeClass: "nit", title: "Typo in comment", body: "s/recieve/receive/" },
    ],
    tally: {
      verdict: "needs fixes",
      scorePct: 86,
      tally: { mustFix: 0, shouldFix: 1, mayFix: 0, nit: 1 },
      chatHeader: "needs fixes \u00b7 86% (good)\nmust-fix=0 should-fix=1 may-fix=0 nit=1",
    },
    target: { owner: "example", repo: "repo", pr: 134, head_sha: "abc123" },
    ...overrides,
  };
}

describe("validateMstarReviewV1 and synthesizeReview", () => {
  test("validates schema, inspector vocab, finding fields, tally shape, band, and declaredScopes exclusion", () => {
    expect(validateMstarReviewV1(reviewDoc())).toMatchObject({ ok: true, violations: [] });
    const noSchema = reviewDoc();
    delete noSchema.schema;
    expect(codes(validateMstarReviewV1(noSchema))).toContain("review.missing-schema");
    expect(codes(validateMstarReviewV1(reviewDoc({ schema: "mstar.review/v2" })))).toContain("review.invalid-schema");
    expect(codes(validateMstarReviewV1(reviewDoc({ verdict: "maybe" })))).toContain("review.invalid-verdict");
    expect(codes(validateMstarReviewV1(reviewDoc({ findings: "none" })))).toContain("review.findings-not-array");

    for (const verdict of ["comment", "request_changes", "approve"]) {
      expect(codes(validateMstarReviewV1(reviewDoc({ verdict })))).toContain("review.inspector-vocab");
    }
    for (const mergeClass of ["critical", "warning", "suggestion", "info"]) {
      const doc = reviewDoc();
      (doc.findings as Record<string, unknown>[])[0]!.mergeClass = mergeClass;
      expect(codes(validateMstarReviewV1(doc))).toContain("review.inspector-vocab");
    }
    const withSeverity = reviewDoc();
    (withSeverity.findings as Record<string, unknown>[])[0]!.severity = "critical";
    expect(codes(validateMstarReviewV1(withSeverity))).toContain("review.inspector-vocab");

    const noTitle = reviewDoc();
    delete (noTitle.findings as Record<string, unknown>[])[0]!.title;
    const blankTitle = reviewDoc();
    (blankTitle.findings as Record<string, unknown>[])[0]!.title = "   ";
    const emptyBody = reviewDoc();
    (emptyBody.findings as Record<string, unknown>[])[0]!.body = "";
    expect(codes(validateMstarReviewV1(noTitle))).toContain("review.empty-title");
    expect(codes(validateMstarReviewV1(blankTitle))).toContain("review.empty-title");
    expect(codes(validateMstarReviewV1(emptyBody))).toContain("review.empty-body");

    const mismatch = reviewDoc();
    (mismatch.tally as Record<string, unknown>).verdict = "ship it";
    expect(codes(validateMstarReviewV1(mismatch))).toContain("review.verdict-tally-mismatch");

    const malformedTallies: Array<(doc: Record<string, unknown>) => void> = [
      (d) => { delete (d.tally as Record<string, unknown>).scorePct; },
      (d) => { delete (d.tally as Record<string, unknown>).tally; },
      (d) => { delete (d.tally as Record<string, unknown>).chatHeader; },
      (d) => { (d.tally as Record<string, unknown>).scorePct = "82"; },
      (d) => { (d.tally as Record<string, unknown>).scorePct = 82.5; },
      (d) => { (d.tally as Record<string, unknown>).scorePct = 120; },
      (d) => { (d.tally as Record<string, unknown>).tally = "0/1/1/0"; },
      (d) => { ((d.tally as Record<string, unknown>).tally as Record<string, unknown>).mustFix = -1; },
      (d) => { ((d.tally as Record<string, unknown>).tally as Record<string, unknown>).nit = 1.5; },
      (d) => { (d.tally as Record<string, unknown>).chatHeader = 82; },
      (d) => { (d.tally as Record<string, unknown>).verdict = "maybe"; },
      (d) => { (d.tally as Record<string, unknown>).band = "great"; },
      (d) => { (d.tally as Record<string, unknown>).band = 3; },
      (d) => { ((d.tally as Record<string, unknown>).tally as Record<string, unknown>).mayFix = "2"; },
      (d) => { ((d.tally as Record<string, unknown>).tally as Record<string, unknown>).mayFix = -1; },
      (d) => { ((d.tally as Record<string, unknown>).tally as Record<string, unknown>).mayFix = 1.5; },
      (d) => { ((d.tally as Record<string, unknown>).tally as Record<string, unknown>).mayFix = null; },
    ];
    for (const mutate of malformedTallies) {
      const doc = reviewDoc();
      mutate(doc);
      expect(codes(validateMstarReviewV1(doc))).toContain("review.tally-malformed");
    }

    for (const band of PR_SCORE_BANDS) {
      const doc = reviewDoc();
      (doc.tally as Record<string, unknown>).band = band;
      expect(validateMstarReviewV1(doc).ok).toBe(true);
    }

    const withDeclared = reviewDoc({ declaredScopes: ["docs"] });
    const withTallyDeclared = reviewDoc();
    (withTallyDeclared.tally as Record<string, unknown>).declaredScopes = ["docs"];
    expect(codes(validateMstarReviewV1(withDeclared))).toContain("review.unknown-key");
    expect(codes(validateMstarReviewV1(withTallyDeclared))).toContain("review.unknown-key");

    const clean = synthesizeReview({ findings: [] });
    expect("declaredScopes" in clean).toBe(false);
    expect("declaredScopes" in clean.tally).toBe(false);
    expect("summary_md" in clean).toBe(false);
    expect(clean.incomplete).toBeUndefined();
    expect(clean.target).toBeUndefined();
  });

  test("synthesizeReview preserves findings, target, summary_md, determinism, and markdown output", () => {
    const findings: MstarReviewFinding[] = [
      { mergeClass: "should-fix", category: "bug", file_path: "src/foo.ts", line_start: 10, line_end: 12, title: "Unhandled null deref", body: "foo() can return null.", fingerprint_hint: "abc123" },
      { mergeClass: "nit", title: "Typo in comment", body: "s/recieve/receive/" },
    ];
    const target = { owner: "example", repo: "repo", pr: 134, head_sha: "abc123" };
    const synthesized = synthesizeReview({ findings, target });
    expect(synthesized.findings).toEqual(findings);
    expect(synthesized.findings).not.toBe(findings);
    expect(synthesized.target).toEqual(target);
    expect(synthesizeReview({ findings, summary_md: "Custom prose summary." }).summary_md).toBe("Custom prose summary.");
    expect(synthesizeReview({ findings })).toEqual(synthesizeReview({ findings }));

    const body = renderReviewMarkdown(synthesized);
    expect(body.startsWith("## ")).toBe(true);
    expect(body.split("Verdict")).toHaveLength(2);
    expect(body.split("Unhandled null deref")).toHaveLength(2);
    expect(body).toContain("\u00b7 86 / 100");
    expect(body).toContain("| 0 | **1** | 0 | **1** |");
    expect(body).toContain("| \u{1F534} Must-fix | \u{1F7E0} Should-fix | \u{1F7E1} May-fix | \u26AA Nit |");
    expect(body).not.toContain("## \u{1F4CB} Review");
    expect(body).not.toMatch(/\n{3,}/);

    const emptyBody = renderReviewMarkdown(synthesizeReview({ findings: [] }));
    expect(emptyBody).toContain("\u00b7 100 / 100");
    expect(emptyBody).toContain("### Findings\n\nNo open findings \u2014 all prior items are resolved.");
    expect(emptyBody.endsWith("\n")).toBe(false);

    const partial = renderReviewMarkdown(synthesizeReview({
      findings: [{ mergeClass: "must-fix", title: "Unbounded retry", body: "no cap" }, { mergeClass: "nit", title: "Typo", body: "s/a/b/" }],
      incomplete: { reason: "budget spent", unscanned: ["src/auth.ts", "packages/engine"] },
    }));
    expect(partial.split("cause: budget spent")).toHaveLength(2);
    expect(partial.split("unscanned: src/auth.ts, packages/engine")).toHaveLength(2);
    expect(partial).toContain("\u00b7 53 / 100 (partial)");
    expect(renderReviewMarkdown(synthesizeReview({ findings: [], incomplete: { reason: "cancelled", unscanned: [] } }))).toContain("unscanned: none");
  });

  test("validates optional finding fix, carries it through synthesizeReview, and renders Fix only when non-empty", () => {
    const withFix = reviewDoc();
    (withFix.findings as Record<string, unknown>[])[0]!.fix = "Guard null before dereferencing.";
    expect(validateMstarReviewV1(withFix)).toMatchObject({ ok: true, violations: [] });

    for (const bad of [42, null, { text: "x" }]) {
      const doc = reviewDoc();
      (doc.findings as Record<string, unknown>[])[0]!.fix = bad;
      expect(codes(validateMstarReviewV1(doc))).toContain("review.invalid-fix");
    }

    const synthesizedWithFix = synthesizeReview({
      findings: [{ mergeClass: "should-fix", title: "Unhandled null deref", body: "foo() can return null.", fix: "Return early on null." }],
    });
    expect(synthesizedWithFix.findings[0]?.fix).toBe("Return early on null.");
    expect(validateMstarReviewV1(synthesizedWithFix).ok).toBe(true);
    const rendered = renderReviewMarkdown(synthesizedWithFix);
    expect(rendered).toContain("#### \u{1F7E0} repo-wide \u2014 Unhandled null deref");
    expect(rendered).toContain("- **Why**: foo() can return null.");
    expect(rendered).toContain("- **Fix**: Return early on null.");

    const blankFix = renderReviewMarkdown(synthesizeReview({
      findings: [{ mergeClass: "nit", title: "Typo", body: "s/a/b/", fix: "   " }],
    }));
    expect(blankFix).not.toContain("- **Fix**:");
  });

  test("validates incomplete verdict facts at top-level and tally echo", () => {
    const INCOMPLETE = { reason: "budget spent before the security domain", unscanned: ["src/auth.ts"] };
    const incompleteTally = computePrTally({ findings: [{ mergeClass: "must-fix" }], incomplete: INCOMPLETE });
    const incDoc = (overrides: Record<string, unknown> = {}) => reviewDoc({
      verdict: "incomplete",
      findings: [{ mergeClass: "must-fix", title: "Unbounded retry", body: "no cap" }],
      tally: { ...incompleteTally },
      incomplete: INCOMPLETE,
      ...overrides,
    });

    expect(validateMstarReviewV1(incDoc())).toMatchObject({ ok: true, violations: [] });
    expect(validateMstarReviewV1(synthesizeReview({ findings: [{ mergeClass: "must-fix", title: "Unbounded retry", body: "no cap" }], incomplete: INCOMPLETE }))).toMatchObject({ ok: true, violations: [] });

    const cancelled = { reason: "operator cancelled the run", unscanned: [] };
    expect(validateMstarReviewV1(incDoc({ incomplete: cancelled, tally: computePrTally({ findings: [{ mergeClass: "must-fix" }], incomplete: cancelled }) })).ok).toBe(true);

    const bare = incDoc();
    delete bare.incomplete;
    expect(codes(validateMstarReviewV1(bare))).toContain("review.missing-incomplete");
    expect(codes(validateMstarReviewV1(reviewDoc({ incomplete: INCOMPLETE })))).toContain("review.incomplete-unexpected");

    const tallyMismatch = incDoc();
    (tallyMismatch.tally as Record<string, unknown>).verdict = "blocked";
    expect(codes(validateMstarReviewV1(tallyMismatch))).toContain("review.verdict-tally-mismatch");

    const settledEcho = reviewDoc();
    (settledEcho.tally as Record<string, unknown>).incomplete = INCOMPLETE;
    expect(codes(validateMstarReviewV1(settledEcho))).toContain("review.incomplete-unexpected");

    const bareEcho = incDoc();
    delete (bareEcho.tally as Record<string, unknown>).incomplete;
    expect(codes(validateMstarReviewV1(bareEcho))).toContain("review.missing-incomplete");

    const driftedCause = incDoc();
    (driftedCause.tally as Record<string, unknown>).incomplete = { reason: "budget spent", unscanned: [...INCOMPLETE.unscanned] };
    expect(codes(validateMstarReviewV1(driftedCause))).toContain("review.incomplete-tally-mismatch");

    const driftedScope = incDoc();
    (driftedScope.tally as Record<string, unknown>).incomplete = { reason: INCOMPLETE.reason, unscanned: [...INCOMPLETE.unscanned, "packages/engine"] };
    expect(codes(validateMstarReviewV1(driftedScope))).toContain("review.incomplete-tally-mismatch");

    for (const broken of [
      { reason: "   ", unscanned: ["src/auth.ts"] },
      { reason: 42, unscanned: ["src/auth.ts"] },
      { reason: "budget spent", unscanned: "src/auth.ts" },
      { reason: "budget spent", unscanned: ["src/auth.ts", " "] },
      { reason: "budget spent\nbefore security", unscanned: ["src/auth.ts"] },
      { reason: "budget spent", unscanned: ["src/auth.ts\r\npackages/engine"] },
      "not an object",
    ]) {
      expect(codes(validateMstarReviewV1(incDoc({ incomplete: broken })))).toContain("review.incomplete-malformed");
    }
    const nestedBad = incDoc({ incomplete: { reason: "a\nb", unscanned: ["src/auth.ts"] } });
    (nestedBad.tally as Record<string, unknown>).incomplete = { reason: "a\nb", unscanned: ["src/auth.ts"] };
    expect(codes(validateMstarReviewV1(nestedBad))).toContain("review.incomplete-malformed");
  });
});

describe("PR_REVIEW_TIER_BUDGETS, PR_REVIEW_NUDGE_CADENCE, and seat-prompt ## Budget / collectFolded", () => {
  const seatBase = {
    stage: 2 as const,
    domain: "backend",
    seat: "api",
    skillRoot: "/tmp/engine-seat-skill",
    worktreePath: "/tmp/engine-seat-worktree",
    reconFacts: [],
  };

  test("budget table and nudge cadence match ratified positive frozen values", () => {
    expect(Object.keys(PR_REVIEW_TIER_BUDGETS).sort()).toEqual(["deep", "default", "quick"]);
    expect(PR_REVIEW_TIER_BUDGETS.quick).toEqual({ wallClockMinutes: 5, maxSeats: 1, perSeatFindingsCap: 5, evidenceTokensCap: 600, fileOpenCap: 12 });
    expect(PR_REVIEW_TIER_BUDGETS.default).toEqual({ wallClockMinutes: 10, maxSeats: 2, perSeatFindingsCap: 6, evidenceTokensCap: 900, fileOpenCap: 20 });
    expect(PR_REVIEW_TIER_BUDGETS.deep).toEqual({ wallClockMinutes: 15, maxSeats: 4, perSeatFindingsCap: 8, evidenceTokensCap: 1200, fileOpenCap: 30 });
    expect(Object.isFrozen(PR_REVIEW_TIER_BUDGETS)).toBe(true);
    expect(Object.isFrozen(PR_REVIEW_NUDGE_CADENCE)).toBe(true);
    expect(PR_REVIEW_NUDGE_CADENCE).toEqual({ normalSeconds: 120, overrunSeconds: 60 });
    for (const tier of ["quick", "default", "deep"] as const) {
      expect(Object.isFrozen(PR_REVIEW_TIER_BUDGETS[tier])).toBe(true);
    }
  });

  test("renders ## Budget between ## Read first and ## Recon facts for all tiers, stage-1 omits findings cap, and handles remaining minutes", () => {
    const stopClause = "- Caps are expansion stops for this seat \u2014 when a cap is reached, stop expanding and return what you have; declare truncated coverage in the payload tail.";
    for (const [tier, row] of [
      ["quick", PR_REVIEW_TIER_BUDGETS.quick],
      ["default", PR_REVIEW_TIER_BUDGETS.default],
      ["deep", PR_REVIEW_TIER_BUDGETS.deep],
      [undefined, PR_REVIEW_TIER_BUDGETS.default],
    ] as const) {
      const s2 = prReviewSeatPrompt({ ...seatBase, ...(tier === undefined ? {} : { tier }) });
      expect(s2).toContain(`- Tier: \`${tier ?? "default"}\` \u2014 review strength for this session.`);
      expect(s2).toContain(`- Soft wall-clock cap: ${row.wallClockMinutes} min for the WHOLE review`);
      expect(s2).toContain(`- At most ${row.perSeatFindingsCap} findings.`);
      expect(s2).toContain(`- Evidence payload \u2248 ${row.evidenceTokensCap} tokens.`);
      expect(s2).toContain(`- Open at most ${row.fileOpenCap} files (the pinned diff snapshot read does not count).`);
      expect(s2).toContain(stopClause);
      expect(s2.indexOf("## Budget")).toBeGreaterThan(s2.indexOf("## Read first"));
      expect(s2.indexOf("## Recon facts")).toBeGreaterThan(s2.indexOf("## Budget"));

      const s1 = prReviewSeatPrompt({ ...seatBase, stage: 1, ...(tier === undefined ? {} : { tier }) });
      expect(s1).not.toContain(`- At most ${row.perSeatFindingsCap} findings.`);
      expect(s1).toContain("NO findings table. NO verdict. Collect evidence only.");
    }

    expect(prReviewSeatPrompt({ ...seatBase, tier: "deep", budgetRemainingMinutes: 7 })).toContain("(7 min left when you were dispatched).");
    expect(prReviewSeatPrompt({ ...seatBase, tier: "deep", budgetRemainingMinutes: -3 })).toContain("(3 min over it when you were dispatched).");
    expect(prReviewSeatPrompt({ ...seatBase, tier: "deep" })).not.toContain("when you were dispatched");
    for (const bad of [Number.NaN, Number.POSITIVE_INFINITY]) {
      expect(() => prReviewSeatPrompt({ ...seatBase, budgetRemainingMinutes: bad })).toThrow(/budgetRemainingMinutes must be a finite number/);
    }
  });

  test("collectFolded renders after ## Budget on stage 2 with pack and rejects stage 1, missing pack, and securitySeat", () => {
    const base = { ...seatBase, diffFile: "/tmp/engine-seat-diff.patch" };
    const folded = prReviewSeatPrompt({ ...base, collectFolded: true });
    expect(folded).toContain("- Collect wave folded \u2014 you do your own collection:");
    expect(folded.indexOf("- Collect wave folded")).toBeGreaterThan(folded.indexOf("## Budget"));
    expect(folded.indexOf("## Recon facts")).toBeGreaterThan(folded.indexOf("- Collect wave folded"));
    expect(prReviewSeatPrompt(base)).not.toContain("Collect wave folded");
    expect(prReviewSeatPrompt({ ...base, collectFolded: false })).not.toContain("Collect wave folded");

    expect(() => prReviewSeatPrompt({ ...base, stage: 1, collectFolded: true })).toThrow(/collectFolded requires stage 2/);
    expect(() => prReviewSeatPrompt({ ...base, collectFolded: true, diffFile: undefined })).toThrow(/collectFolded requires a pinned diff snapshot/);
    expect(() => prReviewSeatPrompt({ ...base, collectFolded: true, diffFile: "" })).toThrow(/collectFolded requires a pinned diff snapshot/);
    expect(() => prReviewSeatPrompt({ ...base, collectFolded: true, securitySeat: true })).toThrow(/never folded/);
  });
});

describe("resolvePrReviewSettlement and computePrTally incomplete guards", () => {
  test("settles complete coverage (ignoring extra opened domains) and counts per-seat occurrences", () => {
    expect(resolvePrReviewSettlement({ requiredDomains: ["persist", "security"], openedDomains: ["persist", "security", "docs"], diffBasisReadable: true })).toEqual({ settled: true });
    expect(resolvePrReviewSettlement({ requiredDomains: ["api", "api"], openedDomains: ["api"], diffBasisReadable: true })).toEqual({
      settled: false,
      incomplete: { reason: "required domain seat(s) never opened: api", unscanned: ["api"] },
    });
    expect(resolvePrReviewSettlement({ requiredDomains: ["api", "api", "security"], openedDomains: ["api", "api", "security"], diffBasisReadable: true })).toEqual({ settled: true });
  });

  test("derives stop, missing domain, unreadable basis, precedence, and deduped partialSeatScopes", () => {
    expect(resolvePrReviewSettlement({ stopped: "cancelled before synthesis", requiredDomains: ["persist"], openedDomains: ["persist"], diffBasisReadable: true })).toEqual({
      settled: false,
      incomplete: { reason: "the run stopped before synthesis \u2014 cancelled before synthesis", unscanned: [] },
    });
    expect(resolvePrReviewSettlement({ requiredDomains: ["persist", "security"], openedDomains: ["persist"], diffBasisReadable: true })).toEqual({
      settled: false,
      incomplete: { reason: "required domain seat(s) never opened: security", unscanned: ["security"] },
    });
    expect(resolvePrReviewSettlement({ requiredDomains: ["persist"], openedDomains: ["persist"], diffBasisReadable: false })).toEqual({
      settled: false,
      incomplete: { reason: "the resolved diff basis could not be read", unscanned: ["the resolved diff basis"] },
    });
    expect(resolvePrReviewSettlement({ stopped: "context exhausted", requiredDomains: ["persist", "security", "performance"], openedDomains: ["persist"], diffBasisReadable: false })).toEqual({
      settled: false,
      incomplete: { reason: "the run stopped before synthesis \u2014 context exhausted", unscanned: ["security", "performance", "the resolved diff basis"] },
    });
    expect(resolvePrReviewSettlement({ requiredDomains: ["security"], openedDomains: [], diffBasisReadable: false })).toEqual({
      settled: false,
      incomplete: { reason: "required domain seat(s) never opened: security", unscanned: ["security", "the resolved diff basis"] },
    });
    expect(resolvePrReviewSettlement({ requiredDomains: ["dashboard", "security"], openedDomains: ["dashboard"], diffBasisReadable: true, partialSeatScopes: ["security authz", "security"] })).toEqual({
      settled: false,
      incomplete: { reason: "required domain seat(s) never opened: security", unscanned: ["security", "security authz"] },
    });
  });

  test("rejects missing or malformed settlement facts and incomplete tally inputs", () => {
    for (const [field, facts] of [
      ["requiredDomains", { openedDomains: [], diffBasisReadable: true }],
      ["openedDomains", { requiredDomains: ["persist"], diffBasisReadable: true }],
      ["diffBasisReadable", { requiredDomains: ["persist"], openedDomains: [] }],
      ["requiredDomains", { requiredDomains: [], openedDomains: [], diffBasisReadable: true }],
    ] as const) {
      expect(() => resolvePrReviewSettlement(facts as unknown as PrReviewRunFacts)).toThrow(new RegExp(field));
    }
    expect(() => resolvePrReviewSettlement(undefined as unknown as PrReviewRunFacts)).toThrow(TypeError);
    expect(() => resolvePrReviewSettlement({ requiredDomains: ["persist"], openedDomains: ["persist"], diffBasisReadable: "unreadable" as unknown as boolean })).toThrow(/diffBasisReadable must be a boolean/);

    for (const stopped of ["", "   ", "cancelled\nbefore synthesis", 42 as unknown as string]) {
      expect(() => resolvePrReviewSettlement({ stopped, requiredDomains: ["persist"], openedDomains: [], diffBasisReadable: true })).toThrow(/stopped must be a non-empty single-line string/);
    }
    for (const value of ["dashboard" as unknown as string[], [""], ["dashboard\nserver"], [7 as unknown as string]]) {
      expect(() => resolvePrReviewSettlement({ requiredDomains: ["persist"], openedDomains: ["persist"], diffBasisReadable: true, partialSeatScopes: value })).toThrow(/partialSeatScopes must be an array of non-empty single-line strings/);
      expect(() => resolvePrReviewSettlement({ requiredDomains: value, openedDomains: [], diffBasisReadable: true })).toThrow(/requiredDomains must be an array of non-empty single-line strings/);
      expect(() => resolvePrReviewSettlement({ requiredDomains: ["persist"], openedDomains: value, diffBasisReadable: true })).toThrow(/openedDomains must be an array of non-empty single-line strings/);
    }

    const partial = computePrTally({ findings: [...n(1, "must-fix"), ...n(1, "nit")], incomplete: { reason: "wall-clock budget", unscanned: ["src/auth.ts", "packages/engine"] } });
    expect(partial.chatHeader).toBe("incomplete \u00b7 53% (fail, partial)\nmust-fix=1 should-fix=0 may-fix=0 nit=1\ncause: wall-clock budget\nunscanned: src/auth.ts, packages/engine");
    expect(computePrTally({ findings: [], incomplete: { reason: "cancelled", unscanned: [] } }).chatHeader).toContain("unscanned: none");

    for (const reason of ["", "   ", "\t\n", "a\nb", "a\r", 42 as unknown as string]) {
      expect(() => computePrTally({ findings: [], incomplete: { reason, unscanned: [] } })).toThrow(/incomplete\.reason must be a non-empty single-line string/);
    }
    for (const unscanned of ["src/auth.ts" as unknown as string[], ["src/auth.ts", "  "], [""], ["src/a.ts", "src/b.ts\nc"]]) {
      expect(() => computePrTally({ findings: [], incomplete: { reason: "cancelled", unscanned } })).toThrow(/incomplete\.unscanned must be an array of single-line non-empty strings/);
    }
    expect(() => synthesizeReview({ findings: [], incomplete: { reason: " ", unscanned: [] } })).toThrow(TypeError);
  });
});

describe("GH1448 — closed category enum, coverage_notes/truncated_scopes, and file_path enforcement", () => {
  test("normalizePrReviewCategory accepts canonical members and drift aliases, rejecting unknowns", () => {
    for (const category of PR_REVIEW_CATEGORIES) {
      expect(normalizePrReviewCategory(category)).toBe(category);
      expect(normalizePrReviewCategory(`  ${category.toUpperCase()}  `)).toBe(category);
    }
    expect(normalizePrReviewCategory("bugs")).toBe("bug");
    expect(normalizePrReviewCategory("correctness")).toBe("bug");
    expect(normalizePrReviewCategory("Correctness")).toBe("bug");
    expect(normalizePrReviewCategory("sec")).toBe("security");
    expect(normalizePrReviewCategory("performance")).toBe("perf");
    expect(normalizePrReviewCategory("test")).toBe("tests");
    expect(normalizePrReviewCategory("coverage")).toBe("tests");
    expect(normalizePrReviewCategory("debt")).toBe("tech-debt");
    expect(normalizePrReviewCategory("tech_debt")).toBe("tech-debt");
    expect(normalizePrReviewCategory("dep")).toBe("migration");
    expect(normalizePrReviewCategory("deps")).toBe("migration");
    expect(normalizePrReviewCategory("dependency")).toBe("migration");
    expect(normalizePrReviewCategory("dependencies")).toBe("migration");
    expect(normalizePrReviewCategory("doc")).toBe("docs");
    expect(normalizePrReviewCategory("documentation")).toBe("docs");

    for (const rejected of ["", "   ", "scopebug", "direction", "architecture", "nit"]) {
      expect(normalizePrReviewCategory(rejected)).toBeUndefined();
    }
  });

  test("validateMstarReviewV1 enforces closed lowercase PR_REVIEW_CATEGORIES", () => {
    for (const category of PR_REVIEW_CATEGORIES) {
      const doc = reviewDoc({
        findings: [{ mergeClass: "should-fix", category, file_path: "src/foo.ts", title: "Issue", body: "Detail." }],
      });
      expect(validateMstarReviewV1(doc), category).toMatchObject({ ok: true, violations: [] });
    }
    for (const bad of ["BUG", "correctness", "Correctness", "scopebug", "direction", "", null, 42]) {
      const doc = reviewDoc({
        findings: [{ mergeClass: "should-fix", category: bad, file_path: "src/foo.ts", title: "Issue", body: "Detail." }],
      });
      const gate = validateMstarReviewV1(doc);
      expect(gate.ok, JSON.stringify(bad)).toBe(false);
      expect(codes(gate), JSON.stringify(bad)).toContain("review.invalid-category");
      const v = gate.violations.find((item) => item.code === "review.invalid-category");
      expect(v?.fix).toContain(PR_REVIEW_CATEGORIES.join(" | "));
    }
  });

  test("synthesizeReview normalizes drift aliases and rejects unrecognized or non-string categories", () => {
    const normalized = synthesizeReview({
      findings: [
        { mergeClass: "should-fix", category: "correctness", file_path: "src/a.ts", title: "Bug", body: "Details." },
        { mergeClass: "may-fix", category: "PERFORMANCE", file_path: "src/b.ts", title: "Slow", body: "Details." },
      ],
    });
    expect(normalized.findings.map((f) => f.category)).toEqual(["bug", "perf"]);
    expect(validateMstarReviewV1(normalized)).toMatchObject({ ok: true, violations: [] });

    for (const bad of ["scopebug", "direction", "", 42]) {
      expect(() =>
        synthesizeReview({
          findings: [{ mergeClass: "nit", category: bad as unknown as string, file_path: "src/a.ts", title: "T", body: "B" }],
        }),
      ).toThrow(PR_REVIEW_CATEGORIES.join(" | "));
    }
  });

  test("coverage_notes and truncated_scopes are validated and copied by synthesizeReview", () => {
    const notes = ["Skipped lockfiles", "Verified test helpers"];
    const scopes = ["packages/ui/legacy", "generated/schema"];
    const env = synthesizeReview({ findings: [], coverage_notes: notes, truncated_scopes: scopes });
    expect(env.coverage_notes).toEqual(notes);
    expect(env.truncated_scopes).toEqual(scopes);
    notes.push("mutated");
    scopes.push("mutated");
    expect(env.coverage_notes).toHaveLength(2);
    expect(env.truncated_scopes).toHaveLength(2);
    expect(validateMstarReviewV1(env)).toMatchObject({ ok: true, violations: [] });

    for (const badNotes of ["not-array", [""], ["   "], [12]]) {
      expect(() => synthesizeReview({ findings: [], coverage_notes: badNotes as unknown as string[] })).toThrow(TypeError);
      expect(codes(validateMstarReviewV1(reviewDoc({ coverage_notes: badNotes })))).toContain("review.invalid-coverage-notes");
    }
    for (const badScopes of ["not-array", [""], ["   "], ["line1\nline2"], ["line1\rline2"], [7]]) {
      expect(() => synthesizeReview({ findings: [], truncated_scopes: badScopes as unknown as string[] })).toThrow(TypeError);
      expect(codes(validateMstarReviewV1(reviewDoc({ truncated_scopes: badScopes })))).toContain("review.invalid-truncated-scopes");
    }
  });

  test("extractFilePathFromEvidence parses safe repo-relative citations and ignores unsafe ones", () => {
    expect(extractFilePathFromEvidence("See `src/foo/bar.ts:123` for details.")).toEqual({ file_path: "src/foo/bar.ts", line_start: 123 });
    expect(extractFilePathFromEvidence("Range `packages/a/b.ts:10-15` overflows.")).toEqual({ file_path: "packages/a/b.ts", line_start: 10, line_end: 15 });
    expect(extractFilePathFromEvidence("Build rule `Makefile:40` skips checks.")).toEqual({ file_path: "Makefile", line_start: 40 });
    expect(extractFilePathFromEvidence("Call `foo()` then `src/real.ts:8` fails.")).toEqual({ file_path: "src/real.ts", line_start: 8 });
    expect(extractFilePathFromEvidence("Ignore `https://example.com:8080`, `/abs/a.ts:1`, `../up.ts:2`, `win\\a.ts:3`, `src/bad.ts:15-10`, then use `src/ok.ts:4`.")).toEqual({ file_path: "src/ok.ts", line_start: 4 });
    expect(extractFilePathFromEvidence("Nothing valid `https://example.com:443` `/etc/passwd:1` `../x.ts:2` `src/a.ts:0`")).toBeUndefined();
  });

  test("synthesizeReview backfills file_path without mutating input and validateMstarReviewV1 enforces file_path", () => {
    const inputFinding: MstarReviewFinding = {
      mergeClass: "should-fix",
      category: "bug",
      title: "Missing guard",
      body: "Dereference at `src/handler.ts:22-25` throws when null.",
    };
    const inputList = [inputFinding];
    const synthesized = synthesizeReview({ findings: inputList });
    expect(inputFinding.file_path).toBeUndefined();
    expect(inputFinding.line_start).toBeUndefined();
    expect(inputFinding.line_end).toBeUndefined();
    expect(synthesized.findings).not.toBe(inputList);
    expect(synthesized.findings[0]).toMatchObject({
      file_path: "src/handler.ts",
      line_start: 22,
      line_end: 25,
    });
    expect(validateMstarReviewV1(synthesized)).toMatchObject({ ok: true, violations: [] });

    const preserved = synthesizeReview({
      findings: [
        {
          mergeClass: "should-fix",
          category: "bug",
          file_path: "src/explicit.ts",
          line_start: 9,
          line_end: 11,
          title: "Explicit wins",
          body: "Mentions `src/other.ts:100-120`.",
        },
        {
          mergeClass: "nit",
          category: "docs",
          file_path: "   ",
          line_start: 50,
          title: "Caller line_start is not mixed with extracted line_end",
          body: "See `docs/guide.md:10-14`.",
        },
        {
          mergeClass: "nit",
          category: "docs",
          file_path: "",
          title: "Blank path falls back to full range",
          body: "See `docs/other.md:10-14`.",
        },
        {
          mergeClass: "nit",
          category: "docs",
          file_path: "",
          line_end: 30,
          title: "Caller line_end is not mixed with extracted line_start",
          body: "See `src/a.ts:100-105`.",
        },
      ],
    });
    expect(preserved.findings[0]).toMatchObject({ file_path: "src/explicit.ts", line_start: 9, line_end: 11 });
    expect(preserved.findings[1]).toMatchObject({ file_path: "docs/guide.md", line_start: 50 });
    expect(preserved.findings[1]!.line_end).toBeUndefined();
    expect(preserved.findings[2]).toMatchObject({ file_path: "docs/other.md", line_start: 10, line_end: 14 });
    expect(preserved.findings[3]).toMatchObject({ file_path: "src/a.ts", line_end: 30 });
    expect(preserved.findings[3]!.line_start).toBeUndefined();
    expect(MSTAR_REVIEW_V1_PAYLOAD_SCHEMA.coverage_notes).toMatchObject({ required: false, type: "array" });
    expect(MSTAR_REVIEW_V1_PAYLOAD_SCHEMA.truncated_scopes).toMatchObject({ required: false, type: "array" });

    for (const missingPath of [undefined, null]) {
      const doc = reviewDoc({
        findings: [{ mergeClass: "should-fix", category: "bug", ...(missingPath === undefined ? {} : { file_path: missingPath }), title: "No path", body: "Plain prose." }],
      });
      const gate = validateMstarReviewV1(doc);
      expect(gate.ok).toBe(false);
      expect(codes(gate)).toEqual(["review.missing-file-path"]);
    }
    for (const badPath of ["", "   ", "/etc/passwd", "../escape.ts", "src/../escape.ts", "src\\win.ts", "C:/a.ts", "https://example.com/a.ts", "src/a\nb.ts", "src/a\0b.ts"]) {
      const doc = reviewDoc({
        findings: [{ mergeClass: "should-fix", category: "bug", file_path: badPath, title: "Bad path", body: "Plain prose." }],
      });
      const gate = validateMstarReviewV1(doc);
      expect(gate.ok, JSON.stringify(badPath)).toBe(false);
      expect(codes(gate), JSON.stringify(badPath)).toEqual(["review.invalid-file-path"]);
      expect(gate.violations[0]!.message, JSON.stringify(badPath)).not.toContain("or null");
    }
    const blankCategoryless = reviewDoc({
      findings: [{ mergeClass: "nit", file_path: "  ", title: "Blank path", body: "Prose." }],
    });
    const blankCategorylessGate = validateMstarReviewV1(blankCategoryless);
    expect(codes(blankCategorylessGate)).toEqual(["review.invalid-file-path"]);
    expect(blankCategorylessGate.violations[0]!.message).toContain("or null");
    const nonStringCategoryless = reviewDoc({
      findings: [{ mergeClass: "nit", file_path: 123, title: "Bad path", body: "Prose." }],
    });
    expect(codes(validateMstarReviewV1(nonStringCategoryless))).toEqual(["review.invalid-file-path"]);
    const categorylessNoPath = reviewDoc({
      findings: [{ mergeClass: "nit", title: "Synthetic", body: "Prose." }],
    });
    expect(validateMstarReviewV1(categorylessNoPath)).toMatchObject({ ok: true, violations: [] });
  });
});
