import { describe, expect, test } from "bun:test";
import {
  DEFAULT_INSPECTOR_MARKER_PREFIX,
  DEFAULT_PR_BOT_CHECK,
  defaultMarkerPrefixForBotCheck,
  evaluatePrChecks,
  parseBotReviewComment,
} from "./pr-checks.js";

const HEAD = "aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa";
const PREV = "bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb";

function inspectorComment(sha: string, verdict: string, extra = ""): string {
  return `${DEFAULT_INSPECTOR_MARKER_PREFIX} publication:v1 mode=review sha=${sha} -->\nVerdict: \`${verdict}\`\n${extra}`;
}

describe("parseBotReviewComment", () => {
  test("extracts sha, verdict, and omitted findings count from a marked comment", () => {
    const body = inspectorComment(HEAD.toUpperCase(), "ship it", "Details\n(+3 more findings omitted)\n");
    expect(parseBotReviewComment(body, DEFAULT_INSPECTOR_MARKER_PREFIX)).toEqual({
      sha: HEAD,
      verdict: "ship it",
      omittedFindingsCount: 3,
    });
  });

  test("returns null for unmarked comments or empty marker prefix", () => {
    expect(parseBotReviewComment("plain comment", DEFAULT_INSPECTOR_MARKER_PREFIX)).toBeNull();
    expect(parseBotReviewComment(inspectorComment(HEAD, "ship it"), "")).toBeNull();
  });

  test("derives default marker prefix only for the default inspector check", () => {
    expect(defaultMarkerPrefixForBotCheck(DEFAULT_PR_BOT_CHECK)).toBe(DEFAULT_INSPECTOR_MARKER_PREFIX);
    expect(defaultMarkerPrefixForBotCheck("Greptile Review")).toBe("");
  });

  test("rejects explicit empty markerPrefix for default marker-publishing bot", () => {
    for (const markerPrefix of ["", "   "]) {
      expect(() => evaluatePrChecks({
        head: HEAD,
        requiredChecks: [],
        checkRuns: [],
        botCheck: DEFAULT_PR_BOT_CHECK,
        markerPrefix,
      })).toThrow(/markerPrefix cannot be empty/);
    }
  });
});

describe("evaluatePrChecks", () => {
  test("classifies direct marker-publishing success bound to head as settled", () => {
    const result = evaluatePrChecks({
      head: HEAD,
      requiredChecks: [{ name: "ci", status: "completed", conclusion: "success", headSha: HEAD }],
      checkRuns: [{
        name: DEFAULT_PR_BOT_CHECK,
        status: "completed",
        conclusion: "success",
        headSha: HEAD,
        id: 10,
        completedAt: "2026-12-19T10:00:00Z",
        summary: "review passed",
      }],
      issueComments: [{ body: inspectorComment(HEAD, "ship it"), updatedAt: "2026-12-19T10:00:01Z", id: 1 }],
    });

    expect(result.pushIdle).toBe(true);
    expect(result.settled).toBe(true);
    expect(result.requiredCi.status).toBe("green");
    expect(result.requiredCi.green).toBe(1);
    expect(result.bot).toMatchObject({
      checkName: DEFAULT_PR_BOT_CHECK,
      state: "settled",
      conclusion: "success",
      headSha: HEAD,
      verdict: "ship it",
      omittedFindingsCount: 0,
      inherited: false,
      reviewedHead: HEAD,
    });
    expect(result.activeBlockers).toEqual([]);
  });

  test("treats omitted findings on a direct success comment as unsettled", () => {
    const result = evaluatePrChecks({
      head: HEAD,
      requiredChecks: [],
      checkRuns: [{
        name: DEFAULT_PR_BOT_CHECK,
        status: "completed",
        conclusion: "success",
        headSha: HEAD,
        completedAt: "2026-12-19T10:00:00Z",
      }],
      issueComments: [{ body: inspectorComment(HEAD, "ship it", "(+2 more findings omitted)"), id: 1 }],
    });

    expect(result.requiredCi.status).toBe("none");
    expect(result.bot.state).toBe("unsettled");
    expect(result.bot.omittedFindingsCount).toBe(2);
    expect(result.settled).toBe(false);
    expect(result.activeBlockers.length).toBeGreaterThan(0);
  });

  test("treats a blocking verdict mismatch on success conclusion as unsettled", () => {
    const result = evaluatePrChecks({
      head: HEAD,
      requiredChecks: [],
      checkRuns: [{
        name: DEFAULT_PR_BOT_CHECK,
        status: "completed",
        conclusion: "success",
        headSha: HEAD,
        completedAt: "2026-12-19T10:00:00Z",
      }],
      issueComments: [{ body: inspectorComment(HEAD, "needs fixes"), id: 1 }],
    });

    expect(result.bot.state).toBe("unsettled");
    expect(result.bot.verdict).toBe("needs fixes");
    expect(result.settled).toBe(false);
  });

  test("fails closed when a marker-publishing comment lacks a parsed Verdict line", () => {
    const result = evaluatePrChecks({
      head: HEAD,
      requiredChecks: [],
      checkRuns: [{
        name: DEFAULT_PR_BOT_CHECK,
        status: "completed",
        conclusion: "success",
        headSha: HEAD,
        completedAt: "2026-12-19T10:00:00Z",
      }],
      issueComments: [{
        body: `${DEFAULT_INSPECTOR_MARKER_PREFIX} publication:v1 mode=review sha=${HEAD} -->\nNo verdict line here\n`,
        id: 1,
      }],
    });

    expect(result.bot.state).toBe("unsettled");
    expect(result.bot.verdict).toBeNull();
    expect(result.settled).toBe(false);
    expect(result.activeBlockers.some((entry) => entry.includes("verdict-missing"))).toBe(true);
  });

  test("prefers an active rerun on head over an older completed success run on head", () => {
    const result = evaluatePrChecks({
      head: HEAD,
      requiredChecks: [{ name: "ci", status: "completed", conclusion: "success" }],
      checkRuns: [
        {
          name: DEFAULT_PR_BOT_CHECK,
          status: "completed",
          conclusion: "success",
          headSha: HEAD,
          id: 10,
          completedAt: "2026-12-19T10:00:00Z",
        },
        {
          name: DEFAULT_PR_BOT_CHECK,
          status: "in_progress",
          conclusion: null,
          headSha: HEAD,
          id: 11,
          completedAt: null,
        },
      ],
      issueComments: [{ body: inspectorComment(HEAD, "ship it"), id: 1 }],
    });

    expect(result.bot.state).toBe("running");
    expect(result.pushIdle).toBe(false);
    expect(result.settled).toBe(false);
  });

  test("parses heading verdict line and rejects short non-commit sha tokens", () => {
    const headingBody = `${DEFAULT_INSPECTOR_MARKER_PREFIX} publication:v1 mode=review sha=${HEAD} -->\n## Verdict: \`ship it\`\n`;
    expect(parseBotReviewComment(headingBody, DEFAULT_INSPECTOR_MARKER_PREFIX)).toEqual({
      sha: HEAD,
      verdict: "ship it",
      omittedFindingsCount: 0,
    });
    const shortSha = `${DEFAULT_INSPECTOR_MARKER_PREFIX} publication:v1 mode=review sha=dead -->\nVerdict: \`ship it\`\n`;
    expect(parseBotReviewComment(shortSha, DEFAULT_INSPECTOR_MARKER_PREFIX)?.sha).toBeNull();
    const proseVerdict = `${DEFAULT_INSPECTOR_MARKER_PREFIX} publication:v1 mode=review sha=${HEAD} -->\nNote: Verdict: \`ship it\`\n`;
    expect(parseBotReviewComment(proseVerdict, DEFAULT_INSPECTOR_MARKER_PREFIX)?.verdict).toBeNull();
  });

  test("matches uppercase check-run headSha case-insensitively against head", () => {
    const result = evaluatePrChecks({
      head: HEAD,
      requiredChecks: [],
      checkRuns: [{
        name: DEFAULT_PR_BOT_CHECK,
        status: "completed",
        conclusion: "success",
        headSha: HEAD.toUpperCase(),
        completedAt: "2026-12-19T10:00:00Z",
      }],
      issueComments: [{ body: inspectorComment(HEAD, "ship it"), id: 1 }],
    });
    expect(result.bot.state).toBe("settled");
    expect(result.settled).toBe(true);
  });

  test("rejects negated success summaries for skipped empty-increment checks", () => {
    for (const summary of [
      "no success",
      "did not achieve success",
      "without prior success",
      "non-success",
      "non-inherited success",
      "not a prior review success",
      "failed to inherit success",
      "didn't inherit success",
      "unable to confirm success",
    ]) {
      const result = evaluatePrChecks({
        head: HEAD,
        requiredChecks: [],
        checkRuns: [{
          name: DEFAULT_PR_BOT_CHECK,
          status: "completed",
          conclusion: "skipped",
          headSha: HEAD,
          completedAt: "2026-12-19T10:05:00Z",
          summary,
        }],
        issueComments: [{ body: inspectorComment(PREV, "ship it"), id: 2 }],
        compare: { baseSha: PREV, headSha: HEAD, status: "identical", filesChanged: 0 },
      });
      expect(result.bot.state).toBe("unsettled");
      expect(result.settled).toBe(false);
    }
  });

  test("counts only line comments anchored to the current head", () => {
    const result = evaluatePrChecks({
      head: HEAD,
      requiredChecks: [],
      checkRuns: [{
        name: DEFAULT_PR_BOT_CHECK,
        status: "completed",
        conclusion: "success",
        headSha: HEAD,
        completedAt: "2026-12-19T10:00:00Z",
      }],
      issueComments: [{ body: inspectorComment(HEAD, "ship it"), id: 1 }],
      lineComments: [
        { commitId: HEAD, path: "a.ts", line: 1, body: "on head" },
        { commitId: PREV, path: "a.ts", line: 2, body: "stale" },
      ],
    });

    expect(result.bot.anchoredLineCommentsCount).toBe(1);
    expect(result.settled).toBe(true);
  });

  test("classifies failure, timed_out, cancelled, and action_required as failed", () => {
    for (const conclusion of ["failure", "timed_out", "cancelled", "action_required"]) {
      const result = evaluatePrChecks({
        head: HEAD,
        requiredChecks: [],
        checkRuns: [{
          name: DEFAULT_PR_BOT_CHECK,
          status: "completed",
          conclusion,
          headSha: HEAD,
          completedAt: "2026-12-19T10:00:00Z",
          summary: `bot ${conclusion}`,
        }],
      });
      expect(result.bot.state).toBe("failed");
      expect(result.settled).toBe(false);
      expect(result.activeBlockers.length).toBeGreaterThan(0);
    }
  });

  test("classifies neutral conclusion as neutral and never settled", () => {
    const result = evaluatePrChecks({
      head: HEAD,
      requiredChecks: [{ name: "ci", status: "completed", conclusion: "success" }],
      checkRuns: [{
        name: DEFAULT_PR_BOT_CHECK,
        status: "completed",
        conclusion: "neutral",
        headSha: HEAD,
        completedAt: "2026-12-19T10:00:00Z",
      }],
    });

    expect(result.pushIdle).toBe(true);
    expect(result.bot.state).toBe("neutral");
    expect(result.settled).toBe(false);
  });

  test("detects queued and in_progress runs across scanned commits as running and not pushIdle", () => {
    for (const status of ["queued", "in_progress", "waiting", "pending", "requested"]) {
      const result = evaluatePrChecks({
        head: HEAD,
        requiredChecks: [],
        checkRuns: [{
          name: DEFAULT_PR_BOT_CHECK,
          status,
          conclusion: null,
          headSha: PREV,
        }],
      });
      expect(result.pushIdle).toBe(false);
      expect(result.bot.state).toBe("running");
      expect(result.settled).toBe(false);
    }
  });

  test("marks pushIdle false when a mstar-inspector sibling check-run is active", () => {
    const result = evaluatePrChecks({
      head: HEAD,
      requiredChecks: [{ name: "ci", status: "completed", conclusion: "success" }],
      checkRuns: [
        { name: DEFAULT_PR_BOT_CHECK, status: "completed", conclusion: "success", headSha: HEAD, completedAt: "2026-12-19T10:00:00Z" },
        { name: "mstar-inspector/index", status: "in_progress", conclusion: null, headSha: PREV },
      ],
      issueComments: [{ body: inspectorComment(HEAD, "ship it"), id: 1 }],
    });

    expect(result.pushIdle).toBe(false);
    expect(result.settled).toBe(false);
    expect(result.activeBlockers.some((entry) => entry.includes("mstar-inspector/index"))).toBe(true);
  });

  test("accepts empty-increment inheritance for marker-publishing bot on success or inherited-success skipped", () => {
    for (const run of [
      { conclusion: "success", summary: "empty increment" },
      { conclusion: "skipped", summary: "inherited success from previous review" },
      { conclusion: "skipped", summary: `Empty increment; inherited success from ${PREV.slice(0, 7)}` },
    ]) {
      const result = evaluatePrChecks({
        head: HEAD,
        requiredChecks: [{ name: "ci", status: "completed", conclusion: "success" }],
        checkRuns: [{
          name: DEFAULT_PR_BOT_CHECK,
          status: "completed",
          conclusion: run.conclusion,
          headSha: HEAD,
          completedAt: "2026-12-19T10:05:00Z",
          summary: run.summary,
        }],
        issueComments: [{ body: inspectorComment(PREV, "ship it"), updatedAt: "2026-12-19T09:50:00Z", id: 2 }],
        compare: { baseSha: PREV, headSha: HEAD, status: "ahead", filesChanged: 0 },
      });

      expect(result.bot.state).toBe("settled");
      expect(result.bot.inherited).toBe(true);
      expect(result.bot.reviewedHead).toBe(PREV);
      expect(result.settled).toBe(true);
    }
  });

  test("refuses empty-increment inheritance when compare has file changes, wrong status, or inherited failure", () => {
    const changed = evaluatePrChecks({
      head: HEAD,
      requiredChecks: [],
      checkRuns: [{
        name: DEFAULT_PR_BOT_CHECK,
        status: "completed",
        conclusion: "success",
        headSha: HEAD,
        completedAt: "2026-12-19T10:05:00Z",
      }],
      issueComments: [{ body: inspectorComment(PREV, "ship it"), id: 2 }],
      compare: { baseSha: PREV, headSha: HEAD, status: "ahead", filesChanged: 1 },
    });
    expect(changed.bot.state).toBe("unsettled");
    expect(changed.settled).toBe(false);

    const diverged = evaluatePrChecks({
      head: HEAD,
      requiredChecks: [],
      checkRuns: [{
        name: DEFAULT_PR_BOT_CHECK,
        status: "completed",
        conclusion: "success",
        headSha: HEAD,
        completedAt: "2026-12-19T10:05:00Z",
      }],
      issueComments: [{ body: inspectorComment(PREV, "ship it"), id: 2 }],
      compare: { baseSha: PREV, headSha: HEAD, status: "diverged", filesChanged: 0 },
    });
    expect(diverged.bot.state).toBe("unsettled");
    expect(diverged.settled).toBe(false);

    const inheritedFailure = evaluatePrChecks({
      head: HEAD,
      requiredChecks: [],
      checkRuns: [{
        name: DEFAULT_PR_BOT_CHECK,
        status: "completed",
        conclusion: "skipped",
        headSha: HEAD,
        completedAt: "2026-12-19T10:05:00Z",
        summary: "inherited failure from previous review",
      }],
      issueComments: [{ body: inspectorComment(PREV, "ship it"), id: 2 }],
      compare: { baseSha: PREV, headSha: HEAD, status: "identical", filesChanged: 0 },
    });
    expect(inheritedFailure.bot.state).toBe("failed");
    expect(inheritedFailure.settled).toBe(false);
  });

  test("binds marker-less bots strictly to head with no empty-increment inheritance", () => {
    const direct = evaluatePrChecks({
      head: HEAD,
      requiredChecks: [],
      botCheck: "Greptile Review",
      checkRuns: [{
        name: "Greptile Review",
        status: "completed",
        conclusion: "success",
        headSha: HEAD,
        completedAt: "2026-12-19T10:05:00Z",
      }],
    });
    expect(direct.bot.state).toBe("settled");
    expect(direct.bot.inherited).toBe(false);
    expect(direct.bot.reviewedHead).toBe(HEAD);
    expect(direct.settled).toBe(true);

    const skipped = evaluatePrChecks({
      head: HEAD,
      requiredChecks: [],
      botCheck: "Greptile Review",
      checkRuns: [{
        name: "Greptile Review",
        status: "completed",
        conclusion: "skipped",
        headSha: HEAD,
        completedAt: "2026-12-19T10:05:00Z",
        summary: "inherited success",
      }],
      issueComments: [{ body: inspectorComment(PREV, "ship it"), id: 1 }],
      compare: { baseSha: PREV, headSha: HEAD, status: "identical", filesChanged: 0 },
    });
    expect(skipped.bot.state).toBe("unsettled");
    expect(skipped.bot.inherited).toBe(false);
    expect(skipped.settled).toBe(false);
  });

  test("reports not-attached when no matching bot check exists and settles on green CI", () => {
    const result = evaluatePrChecks({
      head: HEAD,
      requiredChecks: [{ name: "ci", status: "completed", conclusion: "success" }],
      checkRuns: [],
    });

    expect(result.bot.state).toBe("not-attached");
    expect(result.pushIdle).toBe(true);
    expect(result.settled).toBe(true);
  });

  test("keeps settled false when required CI is pending or failing", () => {
    const pending = evaluatePrChecks({
      head: HEAD,
      requiredChecks: [{ name: "build", status: "in_progress", conclusion: null }],
      checkRuns: [],
    });
    expect(pending.requiredCi.status).toBe("pending");
    expect(pending.pushIdle).toBe(false);
    expect(pending.settled).toBe(false);

    const failing = evaluatePrChecks({
      head: HEAD,
      requiredChecks: [{ name: "build", status: "completed", conclusion: "failure" }],
      checkRuns: [],
    });
    expect(failing.requiredCi.status).toBe("failing");
    expect(failing.pushIdle).toBe(true);
    expect(failing.settled).toBe(false);
  });
});
