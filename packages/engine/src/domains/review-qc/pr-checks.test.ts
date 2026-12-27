import { describe, expect, test } from "bun:test";
import {
  DEFAULT_INSPECTOR_MARKER_PREFIX,
  DEFAULT_PR_BOT_CHECK,
  defaultMarkerPrefixForBotCheck,
  evaluatePrChecks,
  parseBotReviewComment,
} from "./pr-checks.js";
import type { EvaluatePrChecksInput } from "./pr-checks.js";

const HEAD = "aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa";
const PREV = "bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb";

function inspectorComment(sha: string, verdict: string, extra = ""): string {
  return `${DEFAULT_INSPECTOR_MARKER_PREFIX} publication:v1 mode=review sha=${sha} -->\nVerdict: \`${verdict}\`\n${extra}`;
}

function botRun(overrides: Partial<NonNullable<EvaluatePrChecksInput["checkRuns"]>[number]> = {}) {
  return {
    name: DEFAULT_PR_BOT_CHECK,
    status: "completed",
    conclusion: "success",
    headSha: HEAD,
    completedAt: "2026-12-19T10:00:00Z",
    ...overrides,
  };
}

function evaluate(overrides: Partial<EvaluatePrChecksInput> = {}) {
  return evaluatePrChecks({
    head: HEAD,
    requiredChecks: [],
    checkRuns: [botRun()],
    issueComments: [{ body: inspectorComment(HEAD, "ship it"), updatedAt: "2026-12-19T10:00:01Z", id: 1 }],
    ...overrides,
  });
}

describe("parseBotReviewComment", () => {
  test("extracts sha, verdict, omitted count, heading verdict; rejects unmarked, empty prefix, short sha, prose", () => {
    const body = inspectorComment(HEAD.toUpperCase(), "ship it", "Details\n(+3 more findings omitted)\n");
    expect(parseBotReviewComment(body, DEFAULT_INSPECTOR_MARKER_PREFIX)).toEqual({
      sha: HEAD,
      verdict: "ship it",
      omittedFindingsCount: 3,
    });

    expect(parseBotReviewComment("plain comment", DEFAULT_INSPECTOR_MARKER_PREFIX)).toBeNull();
    expect(parseBotReviewComment(inspectorComment(HEAD, "ship it"), "")).toBeNull();

    const heading = `${DEFAULT_INSPECTOR_MARKER_PREFIX} publication:v1 mode=review sha=${HEAD} -->\n## Verdict: \`ship it\`\n`;
    expect(parseBotReviewComment(heading, DEFAULT_INSPECTOR_MARKER_PREFIX)).toEqual({ sha: HEAD, verdict: "ship it", omittedFindingsCount: 0 });
    expect(parseBotReviewComment(`${DEFAULT_INSPECTOR_MARKER_PREFIX} publication:v1 mode=review sha=dead -->\nVerdict: \`ship it\`\n`, DEFAULT_INSPECTOR_MARKER_PREFIX)?.sha).toBeNull();
    expect(parseBotReviewComment(`${DEFAULT_INSPECTOR_MARKER_PREFIX} publication:v1 mode=review sha=${HEAD} -->\nNote: Verdict: \`ship it\`\n`, DEFAULT_INSPECTOR_MARKER_PREFIX)?.verdict).toBeNull();
  });

  test("derives default marker prefix only for the default inspector check and rejects explicit empty prefix", () => {
    expect(defaultMarkerPrefixForBotCheck(DEFAULT_PR_BOT_CHECK)).toBe(DEFAULT_INSPECTOR_MARKER_PREFIX);
    expect(defaultMarkerPrefixForBotCheck("Greptile Review")).toBe("");
    for (const markerPrefix of ["", "   "]) {
      expect(() => evaluate({ checkRuns: [], issueComments: [], botChecks: [{ name: DEFAULT_PR_BOT_CHECK, markerPrefix }] })).toThrow(/markerPrefix cannot be empty/);
    }
  });
});

describe("evaluatePrChecks", () => {
  test("settles direct marker-publishing success on head (case-insensitive) and counts only head-anchored line comments", () => {
    const result = evaluate({
      requiredChecks: [{ name: "ci", status: "completed", conclusion: "success", headSha: HEAD }],
      checkRuns: [botRun({ id: 10, headSha: HEAD.toUpperCase(), summary: "review passed" })],
      lineComments: [
        { commitId: HEAD, path: "a.ts", line: 1, body: "on head" },
        { commitId: PREV, path: "a.ts", line: 2, body: "stale" },
      ],
    });
    expect(result).toMatchObject({
      pushIdle: true,
      settled: true,
      warnings: [],
      requiredCi: { status: "green", green: 1 },
      bots: [{
        name: DEFAULT_PR_BOT_CHECK,
        state: "settled",
        settled: true,
        conclusion: "success",
        headSha: HEAD.toUpperCase(),
        verdict: "ship it",
        omittedFindingsCount: 0,
        anchoredLineCommentsCount: 1,
        inherited: false,
        reviewedHead: HEAD,
      }],
      activeBlockers: [],
    });
  });

  test("marks omitted findings, blocking verdict, and missing verdict line as unsettled", () => {
    const omitted = evaluate({ issueComments: [{ body: inspectorComment(HEAD, "ship it", "(+2 more findings omitted)"), id: 1 }] });
    expect(omitted.requiredCi.status).toBe("none");
    expect(omitted.bots[0]).toMatchObject({ state: "unsettled", settled: false, omittedFindingsCount: 2 });
    expect(omitted.settled).toBe(false);
    expect(omitted.activeBlockers.length).toBeGreaterThan(0);

    const blocking = evaluate({ issueComments: [{ body: inspectorComment(HEAD, "needs fixes"), id: 1 }] });
    expect(blocking.bots[0]).toMatchObject({ state: "unsettled", verdict: "needs fixes" });
    expect(blocking.settled).toBe(false);

    const missing = evaluate({
      issueComments: [{ body: `${DEFAULT_INSPECTOR_MARKER_PREFIX} publication:v1 mode=review sha=${HEAD} -->\nNo verdict line here\n`, id: 1 }],
    });
    expect(missing.bots[0]).toMatchObject({ state: "unsettled", verdict: null });
    expect(missing.settled).toBe(false);
    expect(missing.activeBlockers.some((entry) => entry.includes("verdict-missing"))).toBe(true);
  });

  test("tracks active reruns, sibling active checks, running statuses, and neutral conclusion", () => {
    const rerun = evaluate({
      requiredChecks: [{ name: "ci", status: "completed", conclusion: "success" }],
      checkRuns: [botRun({ id: 10 }), botRun({ id: 11, status: "in_progress", conclusion: null, completedAt: null })],
    });
    expect(rerun).toMatchObject({ bots: [{ state: "running" }], pushIdle: false, settled: false });

    const sibling = evaluate({
      requiredChecks: [{ name: "ci", status: "completed", conclusion: "success" }],
      checkRuns: [botRun(), { name: "mstar-inspector/index", status: "in_progress", conclusion: null, headSha: PREV }],
    });
    expect(sibling).toMatchObject({ pushIdle: false, settled: false });
    expect(sibling.activeBlockers.some((entry) => entry.includes("mstar-inspector/index"))).toBe(true);

    for (const status of ["queued", "in_progress", "waiting", "pending", "requested"]) {
      const active = evaluate({ checkRuns: [botRun({ status, conclusion: null, headSha: PREV })], issueComments: [] });
      expect(active).toMatchObject({ pushIdle: false, settled: false, bots: [{ state: "running" }] });
    }

    const neutral = evaluate({
      requiredChecks: [{ name: "ci", status: "completed", conclusion: "success" }],
      checkRuns: [botRun({ conclusion: "neutral" })],
      issueComments: [],
    });
    expect(neutral).toMatchObject({ pushIdle: true, settled: false, bots: [{ state: "neutral" }] });
  });

  test.each(["failure", "timed_out", "cancelled", "action_required"])("classifies %s as failed", (conclusion) => {
    const result = evaluate({ checkRuns: [botRun({ conclusion, summary: `bot ${conclusion}` })], issueComments: [] });
    expect(result).toMatchObject({ settled: false, bots: [{ state: "failed" }] });
    expect(result.activeBlockers.length).toBeGreaterThan(0);
  });

  test("handles empty-increment inheritance acceptance, negated summaries, and compare/failure refusals", () => {
    const prevComment = [{ body: inspectorComment(PREV, "ship it"), updatedAt: "2026-12-19T09:50:00Z", id: 2 }];
    for (const run of [
      { conclusion: "success", summary: "empty increment" },
      { conclusion: "skipped", summary: "inherited success from previous review" },
      { conclusion: "skipped", summary: `Empty increment; inherited success from ${PREV.slice(0, 7)}` },
    ]) {
      const ok = evaluate({
        requiredChecks: [{ name: "ci", status: "completed", conclusion: "success" }],
        checkRuns: [botRun({ ...run, completedAt: "2026-12-19T10:05:00Z" })],
        issueComments: prevComment,
        compare: { baseSha: PREV, headSha: HEAD, status: "ahead", filesChanged: 0 },
      });
      expect(ok).toMatchObject({ settled: true, bots: [{ state: "settled", inherited: true, reviewedHead: PREV }] });
    }

    for (const summary of [
      "no success", "did not achieve success", "without prior success", "non-success",
      "non-inherited success", "not a prior review success", "failed to inherit success",
      "didn't inherit success", "unable to confirm success",
    ]) {
      const negated = evaluate({
        checkRuns: [botRun({ conclusion: "skipped", summary })],
        issueComments: prevComment,
        compare: { baseSha: PREV, headSha: HEAD, status: "identical", filesChanged: 0 },
      });
      expect(negated, summary).toMatchObject({ settled: false, bots: [{ state: "unsettled" }] });
    }

    const changed = evaluate({ issueComments: prevComment, compare: { baseSha: PREV, headSha: HEAD, status: "ahead", filesChanged: 1 } });
    expect(changed).toMatchObject({ settled: false, bots: [{ state: "unsettled" }] });
    const diverged = evaluate({ issueComments: prevComment, compare: { baseSha: PREV, headSha: HEAD, status: "diverged", filesChanged: 0 } });
    expect(diverged).toMatchObject({ settled: false, bots: [{ state: "unsettled" }] });
    const inheritedFailure = evaluate({
      checkRuns: [botRun({ conclusion: "skipped", summary: "inherited failure from previous review" })],
      issueComments: prevComment,
      compare: { baseSha: PREV, headSha: HEAD, status: "identical", filesChanged: 0 },
    });
    expect(inheritedFailure).toMatchObject({ settled: false, bots: [{ state: "failed" }] });
  });

  test("binds marker-less bots strictly to head and settles not-attached on green CI", () => {
    const green = [{ name: "ci", status: "completed", conclusion: "success", headSha: HEAD }];
    const direct = evaluate({ requiredChecks: green, botChecks: [{ name: "Greptile Review" }], checkRuns: [botRun({ name: "Greptile Review" })], issueComments: [] });
    expect(direct).toMatchObject({ settled: true, bots: [{ name: "Greptile Review", state: "settled", inherited: false, reviewedHead: HEAD }] });

    const skipped = evaluate({
      requiredChecks: green,
      botChecks: [{ name: "Greptile Review" }],
      checkRuns: [botRun({ name: "Greptile Review", conclusion: "skipped", summary: "inherited success" })],
      issueComments: [{ body: inspectorComment(PREV, "ship it"), id: 1 }],
      compare: { baseSha: PREV, headSha: HEAD, status: "identical", filesChanged: 0 },
    });
    expect(skipped).toMatchObject({ settled: false, bots: [{ state: "unsettled", inherited: false }] });

    const notAttached = evaluate({ requiredChecks: green, checkRuns: [], issueComments: [] });
    expect(notAttached).toMatchObject({ settled: true, pushIdle: true, bots: [{ state: "not-attached", settled: true }] });

    const pending = evaluate({ requiredChecks: [{ name: "build", status: "in_progress", conclusion: null }], checkRuns: [], issueComments: [] });
    expect(pending).toMatchObject({ settled: false, pushIdle: false, requiredCi: { status: "pending" } });

    const failing = evaluate({ requiredChecks: [{ name: "build", status: "completed", conclusion: "failure" }], checkRuns: [], issueComments: [] });
    expect(failing).toMatchObject({ settled: false, pushIdle: true, requiredCi: { status: "failing" } });
  });

  test("blocks settlement when an explicitly requested bot has no check-run", () => {
    const green = [{ name: "ci", status: "completed", conclusion: "success", headSha: HEAD }];
    const explicit = evaluate({
      requiredChecks: green,
      botChecks: [{ name: DEFAULT_PR_BOT_CHECK }, { name: "External Review" }],
      checkRuns: [botRun()],
      issueComments: [{ body: inspectorComment(HEAD, "ship it"), updatedAt: "2026-12-19T10:00:01Z", id: 1 }],
    });
    expect(explicit.settled).toBe(false);
    expect(explicit.bots.map((bot) => bot.state)).toEqual(["settled", "not-attached"]);
    expect(explicit.bots[1]).toMatchObject({ name: "External Review", state: "not-attached", settled: false });
    expect(explicit.activeBlockers).toContain("bot:External Review:not-attached");

    const explicitDefaultName = evaluate({
      requiredChecks: green,
      botChecks: [{ name: DEFAULT_PR_BOT_CHECK }],
      checkRuns: [],
      issueComments: [],
    });
    expect(explicitDefaultName.settled).toBe(false);
    expect(explicitDefaultName.bots[0]).toMatchObject({ state: "not-attached", settled: false });
    expect(explicitDefaultName.activeBlockers).toContain(`bot:${DEFAULT_PR_BOT_CHECK}:not-attached`);

    const implicitDefault = evaluate({ requiredChecks: green, checkRuns: [], issueComments: [] });
    expect(implicitDefault.settled).toBe(true);
    expect(implicitDefault.bots[0]).toMatchObject({ state: "not-attached", settled: true });
    expect(implicitDefault.activeBlockers).toEqual([]);
  });

  test("settles multiple attached bots in one evaluation: all green on head settles, any failed or stale blocks aggregate", () => {
    const requiredChecks = [{ name: "ci", status: "completed", conclusion: "success", headSha: HEAD }];
    const botChecks = [{ name: DEFAULT_PR_BOT_CHECK }, { name: "External Review" }];
    const headComment = [{ body: inspectorComment(HEAD, "ship it"), updatedAt: "2026-12-19T10:00:01Z", id: 1 }];

    const both = evaluate({
      requiredChecks,
      botChecks,
      checkRuns: [botRun({ name: DEFAULT_PR_BOT_CHECK }), botRun({ name: "External Review" })],
      issueComments: headComment,
    });
    expect(both).toMatchObject({
      settled: true,
      warnings: [],
      bots: [
        { name: DEFAULT_PR_BOT_CHECK, state: "settled", settled: true },
        { name: "External Review", state: "settled", settled: true },
      ],
      activeBlockers: [],
    });

    const failed = evaluate({
      requiredChecks,
      botChecks,
      checkRuns: [botRun({ name: DEFAULT_PR_BOT_CHECK }), botRun({ name: "External Review", conclusion: "failure" })],
      issueComments: headComment,
    });
    expect(failed.settled).toBe(false);
    expect(failed.bots.map((bot) => bot.state)).toEqual(["settled", "failed"]);
    expect(failed.bots[1]).toMatchObject({ settled: false });
    expect(failed.activeBlockers.some((entry) => entry.includes("External Review"))).toBe(true);

    const stale = evaluate({
      requiredChecks,
      botChecks,
      checkRuns: [botRun({ name: DEFAULT_PR_BOT_CHECK }), botRun({ name: "External Review", headSha: PREV })],
      issueComments: headComment,
    });
    expect(stale.settled).toBe(false);
    expect(stale.bots.map((bot) => bot.state)).toEqual(["settled", "unsettled"]);
    expect(stale.activeBlockers.some((entry) => entry.includes("missing-on-head"))).toBe(true);
  });

  test("reports requiredCi none with a diagnostic warning and never settles on zero required checks", () => {
    const result = evaluate({
      requiredChecks: [],
      checkRuns: [botRun()],
      issueComments: [{ body: inspectorComment(HEAD, "ship it"), updatedAt: "2026-12-19T10:00:01Z", id: 1 }],
    });
    expect(result.requiredCi).toMatchObject({ status: "none", total: 0, green: 0, pending: 0, failing: 0 });
    expect(result.warnings.some((warning) => warning.includes("requiredCi") && warning.includes("no required checks"))).toBe(true);
    expect(result.bots[0]).toMatchObject({ state: "settled", settled: true });
    expect(result.settled).toBe(false);
  });

  test("parses no bot-specific score format: settlement is generic check-run and optional marker only", () => {
    const green = [{ name: "ci", status: "completed", conclusion: "success", headSha: HEAD }];
    const scored = evaluate({
      requiredChecks: green,
      botChecks: [{ name: "External Review" }],
      checkRuns: [botRun({ name: "External Review", summary: "Confidence 5/5 — great" })],
      issueComments: [{ body: "External Review\nScore: 5/5", updatedAt: "2026-12-19T10:00:01Z", id: 1 }],
    });
    expect(scored.bots[0]).toMatchObject({ name: "External Review", state: "settled", verdict: null });
    expect(scored.settled).toBe(true);

    const scoredFailure = evaluate({
      requiredChecks: green,
      botChecks: [{ name: "External Review" }],
      checkRuns: [botRun({ name: "External Review", conclusion: "failure", summary: "Score: 5/5" })],
      issueComments: [],
    });
    expect(scoredFailure.bots[0]).toMatchObject({ state: "failed", verdict: null });
    expect(scoredFailure.settled).toBe(false);

    const markerVerdict = evaluate({
      requiredChecks: green,
      checkRuns: [botRun({ summary: "Score 5/5" })],
      issueComments: [{ body: inspectorComment(HEAD, "needs fixes"), updatedAt: "2026-12-19T10:00:01Z", id: 1 }],
    });
    expect(markerVerdict.bots[0]).toMatchObject({ state: "unsettled", verdict: "needs fixes" });
    expect(markerVerdict.settled).toBe(false);
  });
});
