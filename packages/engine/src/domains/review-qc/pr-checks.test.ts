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
      expect(() => evaluate({ checkRuns: [], issueComments: [], botCheck: DEFAULT_PR_BOT_CHECK, markerPrefix })).toThrow(/markerPrefix cannot be empty/);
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
      requiredCi: { status: "green", green: 1 },
      bot: {
        checkName: DEFAULT_PR_BOT_CHECK,
        state: "settled",
        conclusion: "success",
        headSha: HEAD.toUpperCase(),
        verdict: "ship it",
        omittedFindingsCount: 0,
        anchoredLineCommentsCount: 1,
        inherited: false,
        reviewedHead: HEAD,
      },
      activeBlockers: [],
    });
  });

  test("marks omitted findings, blocking verdict, and missing verdict line as unsettled", () => {
    const omitted = evaluate({ issueComments: [{ body: inspectorComment(HEAD, "ship it", "(+2 more findings omitted)"), id: 1 }] });
    expect(omitted.requiredCi.status).toBe("none");
    expect(omitted.bot).toMatchObject({ state: "unsettled", omittedFindingsCount: 2 });
    expect(omitted.settled).toBe(false);
    expect(omitted.activeBlockers.length).toBeGreaterThan(0);

    const blocking = evaluate({ issueComments: [{ body: inspectorComment(HEAD, "needs fixes"), id: 1 }] });
    expect(blocking.bot).toMatchObject({ state: "unsettled", verdict: "needs fixes" });
    expect(blocking.settled).toBe(false);

    const missing = evaluate({
      issueComments: [{ body: `${DEFAULT_INSPECTOR_MARKER_PREFIX} publication:v1 mode=review sha=${HEAD} -->\nNo verdict line here\n`, id: 1 }],
    });
    expect(missing.bot).toMatchObject({ state: "unsettled", verdict: null });
    expect(missing.settled).toBe(false);
    expect(missing.activeBlockers.some((entry) => entry.includes("verdict-missing"))).toBe(true);
  });

  test("tracks active reruns, sibling active checks, running statuses, and neutral conclusion", () => {
    const rerun = evaluate({
      requiredChecks: [{ name: "ci", status: "completed", conclusion: "success" }],
      checkRuns: [botRun({ id: 10 }), botRun({ id: 11, status: "in_progress", conclusion: null, completedAt: null })],
    });
    expect(rerun).toMatchObject({ bot: { state: "running" }, pushIdle: false, settled: false });

    const sibling = evaluate({
      requiredChecks: [{ name: "ci", status: "completed", conclusion: "success" }],
      checkRuns: [botRun(), { name: "mstar-inspector/index", status: "in_progress", conclusion: null, headSha: PREV }],
    });
    expect(sibling).toMatchObject({ pushIdle: false, settled: false });
    expect(sibling.activeBlockers.some((entry) => entry.includes("mstar-inspector/index"))).toBe(true);

    for (const status of ["queued", "in_progress", "waiting", "pending", "requested"]) {
      const active = evaluate({ checkRuns: [botRun({ status, conclusion: null, headSha: PREV })], issueComments: [] });
      expect(active).toMatchObject({ pushIdle: false, settled: false, bot: { state: "running" } });
    }

    const neutral = evaluate({
      requiredChecks: [{ name: "ci", status: "completed", conclusion: "success" }],
      checkRuns: [botRun({ conclusion: "neutral" })],
      issueComments: [],
    });
    expect(neutral).toMatchObject({ pushIdle: true, settled: false, bot: { state: "neutral" } });
  });

  test.each(["failure", "timed_out", "cancelled", "action_required"])("classifies %s as failed", (conclusion) => {
    const result = evaluate({ checkRuns: [botRun({ conclusion, summary: `bot ${conclusion}` })], issueComments: [] });
    expect(result).toMatchObject({ settled: false, bot: { state: "failed" } });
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
      expect(ok).toMatchObject({ settled: true, bot: { state: "settled", inherited: true, reviewedHead: PREV } });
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
      expect(negated, summary).toMatchObject({ settled: false, bot: { state: "unsettled" } });
    }

    const changed = evaluate({ issueComments: prevComment, compare: { baseSha: PREV, headSha: HEAD, status: "ahead", filesChanged: 1 } });
    expect(changed).toMatchObject({ settled: false, bot: { state: "unsettled" } });
    const diverged = evaluate({ issueComments: prevComment, compare: { baseSha: PREV, headSha: HEAD, status: "diverged", filesChanged: 0 } });
    expect(diverged).toMatchObject({ settled: false, bot: { state: "unsettled" } });
    const inheritedFailure = evaluate({
      checkRuns: [botRun({ conclusion: "skipped", summary: "inherited failure from previous review" })],
      issueComments: prevComment,
      compare: { baseSha: PREV, headSha: HEAD, status: "identical", filesChanged: 0 },
    });
    expect(inheritedFailure).toMatchObject({ settled: false, bot: { state: "failed" } });
  });

  test("binds marker-less bots strictly to head and settles not-attached on green CI", () => {
    const direct = evaluate({ botCheck: "Greptile Review", checkRuns: [botRun({ name: "Greptile Review" })], issueComments: [] });
    expect(direct).toMatchObject({ settled: true, bot: { state: "settled", inherited: false, reviewedHead: HEAD } });

    const skipped = evaluate({
      botCheck: "Greptile Review",
      checkRuns: [botRun({ name: "Greptile Review", conclusion: "skipped", summary: "inherited success" })],
      issueComments: [{ body: inspectorComment(PREV, "ship it"), id: 1 }],
      compare: { baseSha: PREV, headSha: HEAD, status: "identical", filesChanged: 0 },
    });
    expect(skipped).toMatchObject({ settled: false, bot: { state: "unsettled", inherited: false } });

    const notAttached = evaluate({ requiredChecks: [{ name: "ci", status: "completed", conclusion: "success" }], checkRuns: [], issueComments: [] });
    expect(notAttached).toMatchObject({ settled: true, pushIdle: true, bot: { state: "not-attached" } });

    const pending = evaluate({ requiredChecks: [{ name: "build", status: "in_progress", conclusion: null }], checkRuns: [], issueComments: [] });
    expect(pending).toMatchObject({ settled: false, pushIdle: false, requiredCi: { status: "pending" } });

    const failing = evaluate({ requiredChecks: [{ name: "build", status: "completed", conclusion: "failure" }], checkRuns: [], issueComments: [] });
    expect(failing).toMatchObject({ settled: false, pushIdle: true, requiredCi: { status: "failing" } });
  });
});
