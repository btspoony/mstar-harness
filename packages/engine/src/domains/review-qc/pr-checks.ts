/**
 * Pure PR check-run and review-bot settlement classifier.
 * see skills/mstar-roles/references/project-manager/pr-delivery.md
 */
export const DEFAULT_PR_BOT_CHECK = "mstar-inspector review";
export const DEFAULT_INSPECTOR_MARKER_PREFIX = "<!-- mstar-inspector:review:v1";

export type PrRequiredCiStatus = "green" | "pending" | "failing" | "none";
export type PrBotState = "settled" | "running" | "failed" | "neutral" | "unsettled" | "not-attached";

export interface PrRequiredCheckInput {
  name: string;
  status: string;
  conclusion: string | null;
  headSha?: string | null;
}

export interface PrCommitCheckRunInput {
  name: string;
  status: string;
  conclusion: string | null;
  headSha: string;
  id?: number | null;
  completedAt?: string | null;
  summary?: string | null;
}

export interface PrIssueCommentInput {
  body: string;
  updatedAt?: string | null;
  createdAt?: string | null;
  id?: number | null;
}

export interface PrLineCommentInput {
  commitId: string;
  path?: string | null;
  line?: number | null;
  body: string;
}

export interface PrCompareInput {
  baseSha: string;
  headSha: string;
  status: string;
  filesChanged: number;
}

export interface EvaluatePrChecksInput {
  head: string;
  requiredChecks: readonly PrRequiredCheckInput[];
  checkRuns: readonly PrCommitCheckRunInput[];
  issueComments?: readonly PrIssueCommentInput[];
  lineComments?: readonly PrLineCommentInput[];
  compare?: PrCompareInput | null;
  botCheck?: string;
  markerPrefix?: string;
}

export interface ParsedBotReviewComment {
  sha: string | null;
  verdict: string | null;
  omittedFindingsCount: number;
}

export interface PrChecksResult {
  head: string;
  pushIdle: boolean;
  settled: boolean;
  requiredCi: {
    status: PrRequiredCiStatus;
    total: number;
    green: number;
    pending: number;
    failing: number;
    checks: Array<{
      name: string;
      status: string;
      conclusion: string | null;
      bucket: "green" | "pending" | "failing";
    }>;
  };
  bot: {
    checkName: string;
    state: PrBotState;
    conclusion: string | null;
    headSha: string | null;
    completedAt: string | null;
    summary: string | null;
    verdict: string | null;
    omittedFindingsCount: number;
    anchoredLineCommentsCount: number;
    inherited: boolean;
    reviewedHead: string | null;
  };
  activeBlockers: string[];
}

const PENDING_STATUSES = new Set(["queued", "in_progress", "waiting", "pending", "requested", "expected"]);
const GREEN_CONCLUSIONS = new Set(["success", "skipped", "neutral"]);
const FAILED_CONCLUSIONS = new Set(["failure", "timed_out", "cancelled", "action_required", "startup_failure", "stale"]);

/** Derive the default comment marker prefix for a bot check name. */
export function defaultMarkerPrefixForBotCheck(botCheck: string): string {
  return botCheck === DEFAULT_PR_BOT_CHECK ? DEFAULT_INSPECTOR_MARKER_PREFIX : "";
}

/** Parse a marker-publishing bot overall issue comment. */
export function parseBotReviewComment(body: string, markerPrefix: string): ParsedBotReviewComment | null {
  if (markerPrefix === "" || !body.startsWith(markerPrefix)) return null;
  const shaMatch = /publication:v1[^\n]*?\bsha=([0-9a-f]{7,40})\b/i.exec(body);
  const verdictMatch = /^(?:##\s+[^\n]*?)?\bVerdict:\s*`([^`]*)`/m.exec(body);
  const omittedMatch = /\(\+(\d+)\s+more\s+findings?\s+omitted\)/i.exec(body);
  return {
    sha: shaMatch?.[1]?.toLowerCase() ?? null,
    verdict: verdictMatch?.[1] ?? null,
    omittedFindingsCount: omittedMatch === null ? 0 : Number(omittedMatch[1]),
  };
}

function timestampValue(value: string | null | undefined): number {
  if (typeof value !== "string" || value.trim() === "") return Number.NEGATIVE_INFINITY;
  const parsed = Date.parse(value);
  return Number.isNaN(parsed) ? Number.NEGATIVE_INFINITY : parsed;
}

function newestCheckRun(runs: readonly PrCommitCheckRunInput[]): PrCommitCheckRunInput | undefined {
  if (runs.length === 0) return undefined;
  let bestIndex = 0;
  let best = runs[0]!;
  for (let i = 1; i < runs.length; i += 1) {
    const candidate = runs[i]!;
    // see skills/mstar-roles/references/project-manager/pr-delivery.md — active reruns lack completedAt and must never be shadowed by an older completed run on the same head.
    const bestIncomplete = best.status.toLowerCase() !== "completed";
    const candidateIncomplete = candidate.status.toLowerCase() !== "completed";
    if (candidateIncomplete !== bestIncomplete) {
      if (candidateIncomplete) {
        best = candidate;
        bestIndex = i;
      }
      continue;
    }
    const bestTime = timestampValue(best.completedAt);
    const candidateTime = timestampValue(candidate.completedAt);
    if (candidateTime > bestTime) {
      best = candidate;
      bestIndex = i;
      continue;
    }
    if (candidateTime < bestTime) continue;
    const bestId = best.id ?? Number.NEGATIVE_INFINITY;
    const candidateId = candidate.id ?? Number.NEGATIVE_INFINITY;
    if (candidateId > bestId) {
      best = candidate;
      bestIndex = i;
      continue;
    }
    if (candidateId === bestId && i > bestIndex) {
      best = candidate;
      bestIndex = i;
    }
  }
  return best;
}

function newestMarkedComment(
  comments: readonly PrIssueCommentInput[],
  markerPrefix: string,
): ParsedBotReviewComment | null {
  if (markerPrefix === "") return null;
  let bestIndex = -1;
  let bestTime = Number.NEGATIVE_INFINITY;
  let bestId = Number.NEGATIVE_INFINITY;
  let bestParsed: ParsedBotReviewComment | null = null;
  for (let i = 0; i < comments.length; i += 1) {
    const comment = comments[i]!;
    const parsed = parseBotReviewComment(comment.body, markerPrefix);
    if (parsed === null) continue;
    const time = timestampValue(comment.updatedAt ?? comment.createdAt);
    const id = comment.id ?? Number.NEGATIVE_INFINITY;
    if (
      bestParsed === null
      || time > bestTime
      || (time === bestTime && id > bestId)
      || (time === bestTime && id === bestId && i > bestIndex)
    ) {
      bestParsed = parsed;
      bestTime = time;
      bestId = id;
      bestIndex = i;
    }
  }
  return bestParsed;
}

function botActivityPrefix(botCheck: string): string {
  return botCheck === DEFAULT_PR_BOT_CHECK ? "mstar-inspector" : botCheck;
}

function isBlockingVerdict(verdict: string | null): boolean {
  if (verdict === null) return true;
  return verdict.trim().toLowerCase() !== "ship it";
}

const INHERITED_FAILURE_RE = /\b(?:failure|failed|failing|error|blocked|neutral|incomplete|needs\s+fixes)\b/i;
const INHERITED_NEGATION_RE = /\b(?:no|not|never|without|unable|cannot|can't|didn't|did\s+not|non)\b|\bnon-/i;

function carriesInheritedSuccess(summary: string | null): boolean {
  if (typeof summary !== "string") return false;
  if (INHERITED_FAILURE_RE.test(summary)) return false;
  if (INHERITED_NEGATION_RE.test(summary)) return false;
  return /\bsuccess\b/i.test(summary);
}

function carriesInheritedFailure(summary: string | null): boolean {
  if (typeof summary !== "string") return false;
  return /\bfailure\b/i.test(summary);
}

function compareMatches(compare: PrCompareInput | null | undefined, reviewedHead: string, head: string): boolean {
  if (compare === null || compare === undefined) return false;
  const baseMatches = compare.baseSha.toLowerCase() === reviewedHead.toLowerCase();
  const headMatches = compare.headSha.toLowerCase() === head.toLowerCase();
  const statusMatches = compare.status === "identical" || compare.status === "ahead";
  return baseMatches && headMatches && statusMatches && compare.filesChanged === 0;
}

/** Evaluate deterministic CI, review-bot, push-idle, and settlement status for a PR head. */
export function evaluatePrChecks(input: EvaluatePrChecksInput): PrChecksResult {
  const botCheck = input.botCheck ?? DEFAULT_PR_BOT_CHECK;
  const defaultMarkerPrefix = defaultMarkerPrefixForBotCheck(botCheck);
  if (input.markerPrefix !== undefined && input.markerPrefix.trim() === "" && defaultMarkerPrefix !== "") {
    throw new Error(
      `markerPrefix cannot be empty for marker-publishing bot "${botCheck}"; omit markerPrefix to use "${defaultMarkerPrefix}" or pass a non-empty prefix`,
    );
  }
  const markerPrefix = input.markerPrefix !== undefined
    ? input.markerPrefix
    : defaultMarkerPrefix;
  const activeBlockers: string[] = [];

  let green = 0;
  let pending = 0;
  let failing = 0;
  const checks: PrChecksResult["requiredCi"]["checks"] = input.requiredChecks.map((check) => {
    const statusLower = check.status.toLowerCase();
    const conclusionLower = (check.conclusion ?? "").toLowerCase();
    let bucket: "green" | "pending" | "failing";
    if (PENDING_STATUSES.has(statusLower) || statusLower !== "completed") {
      bucket = "pending";
      pending += 1;
      activeBlockers.push(`required-ci:${check.name}:pending`);
    } else if (GREEN_CONCLUSIONS.has(conclusionLower)) {
      bucket = "green";
      green += 1;
    } else {
      bucket = "failing";
      failing += 1;
      activeBlockers.push(`required-ci:${check.name}:failing`);
    }
    return { name: check.name, status: check.status, conclusion: check.conclusion, bucket };
  });

  const requiredCiStatus: PrRequiredCiStatus = checks.length === 0
    ? "none"
    : failing > 0
      ? "failing"
      : pending > 0
        ? "pending"
        : "green";

  const activityPrefix = botActivityPrefix(botCheck);
  const activeBotRuns = input.checkRuns.filter(
    (run) => run.name.startsWith(activityPrefix) && run.status.toLowerCase() !== "completed",
  );
  for (const run of activeBotRuns) {
    activeBlockers.push(`bot-active:${run.name}:${run.headSha.slice(0, 7)}:${run.status}`);
  }
  const pushIdle = pending === 0 && activeBotRuns.length === 0;

  const headLower = input.head.toLowerCase();
  const exactRuns = input.checkRuns.filter((run) => run.name === botCheck);
  const headRuns = exactRuns.filter((run) => run.headSha.toLowerCase() === headLower);
  const activeExactRuns = exactRuns.filter((run) => run.status.toLowerCase() !== "completed");
  const latestComment = newestMarkedComment(input.issueComments ?? [], markerPrefix);
  const anchoredLineCommentsCount = (input.lineComments ?? []).filter(
    (comment) => comment.commitId.toLowerCase() === headLower,
  ).length;

  let bot: PrChecksResult["bot"];
  if (headRuns.length > 0) {
    const newest = newestCheckRun(headRuns)!;
    const statusLower = newest.status.toLowerCase();
    const conclusion = newest.conclusion === null ? null : newest.conclusion.toLowerCase();
    const summary = newest.summary ?? null;
    const base: Omit<PrChecksResult["bot"], "state" | "inherited" | "reviewedHead"> = {
      checkName: botCheck,
      conclusion,
      headSha: newest.headSha,
      completedAt: newest.completedAt ?? null,
      summary,
      verdict: latestComment?.verdict ?? null,
      omittedFindingsCount: latestComment?.omittedFindingsCount ?? 0,
      anchoredLineCommentsCount,
    };

    if (statusLower !== "completed") {
      activeBlockers.push(`bot:${botCheck}:running`);
      bot = { ...base, state: "running", inherited: false, reviewedHead: null };
    } else if (conclusion === "neutral") {
      activeBlockers.push(`bot:${botCheck}:neutral`);
      bot = { ...base, state: "neutral", inherited: false, reviewedHead: null };
    } else if (conclusion !== null && FAILED_CONCLUSIONS.has(conclusion)) {
      activeBlockers.push(`bot:${botCheck}:${conclusion}`);
      bot = { ...base, state: "failed", inherited: false, reviewedHead: null };
    } else if (markerPrefix === "") {
      if (conclusion === "success" && newest.headSha.toLowerCase() === headLower) {
        bot = { ...base, state: "settled", inherited: false, reviewedHead: input.head };
      } else {
        activeBlockers.push(`bot:${botCheck}:${conclusion ?? "unknown"}`);
        bot = { ...base, state: "unsettled", inherited: false, reviewedHead: null };
      }
    } else if (latestComment === null) {
      activeBlockers.push(`bot:${botCheck}:${conclusion === "skipped" ? "skipped-no-comment" : "comment-missing"}`);
      bot = { ...base, state: "unsettled", inherited: false, reviewedHead: null };
    } else if (conclusion === "success" && latestComment.sha === headLower) {
      if (latestComment.omittedFindingsCount > 0) {
        activeBlockers.push(`bot:${botCheck}:omitted-findings:${latestComment.omittedFindingsCount}`);
        bot = { ...base, state: "unsettled", inherited: false, reviewedHead: input.head };
      } else if (isBlockingVerdict(latestComment.verdict)) {
        activeBlockers.push(`bot:${botCheck}:${latestComment.verdict === null ? "verdict-missing" : `verdict-mismatch:${latestComment.verdict}`}`);
        bot = { ...base, state: "unsettled", inherited: false, reviewedHead: input.head };
      } else {
        bot = { ...base, state: "settled", inherited: false, reviewedHead: input.head };
      }
    } else if (
      (conclusion === "success" || conclusion === "skipped")
      && latestComment.sha !== null
      && latestComment.sha !== headLower
    ) {
      if (conclusion === "skipped" && carriesInheritedFailure(summary)) {
        activeBlockers.push(`bot:${botCheck}:inherited-failure`);
        bot = { ...base, state: "failed", inherited: false, reviewedHead: latestComment.sha };
      } else if (latestComment.omittedFindingsCount > 0) {
        activeBlockers.push(`bot:${botCheck}:omitted-findings:${latestComment.omittedFindingsCount}`);
        bot = { ...base, state: "unsettled", inherited: false, reviewedHead: latestComment.sha };
      } else if (isBlockingVerdict(latestComment.verdict)) {
        activeBlockers.push(`bot:${botCheck}:${latestComment.verdict === null ? "verdict-missing" : `verdict-mismatch:${latestComment.verdict}`}`);
        bot = { ...base, state: "unsettled", inherited: false, reviewedHead: latestComment.sha };
      } else if (
        (conclusion === "success" || carriesInheritedSuccess(summary))
        && compareMatches(input.compare, latestComment.sha, input.head)
      ) {
        bot = { ...base, state: "settled", inherited: true, reviewedHead: latestComment.sha };
      } else {
        activeBlockers.push(`bot:${botCheck}:inheritance-unproven`);
        bot = { ...base, state: "unsettled", inherited: false, reviewedHead: latestComment.sha };
      }
    } else {
      activeBlockers.push(`bot:${botCheck}:${conclusion ?? "unknown"}`);
      bot = { ...base, state: "unsettled", inherited: false, reviewedHead: latestComment.sha };
    }
  } else if (activeExactRuns.length > 0) {
    const active = newestCheckRun(activeExactRuns)!;
    activeBlockers.push(`bot:${botCheck}:running`);
    bot = {
      checkName: botCheck,
      state: "running",
      conclusion: null,
      headSha: active.headSha,
      completedAt: active.completedAt ?? null,
      summary: active.summary ?? null,
      verdict: latestComment?.verdict ?? null,
      omittedFindingsCount: latestComment?.omittedFindingsCount ?? 0,
      anchoredLineCommentsCount,
      inherited: false,
      reviewedHead: null,
    };
  } else if (exactRuns.length === 0) {
    bot = {
      checkName: botCheck,
      state: "not-attached",
      conclusion: null,
      headSha: null,
      completedAt: null,
      summary: null,
      verdict: null,
      omittedFindingsCount: 0,
      anchoredLineCommentsCount,
      inherited: false,
      reviewedHead: null,
    };
  } else {
    activeBlockers.push(`bot:${botCheck}:missing-on-head`);
    bot = {
      checkName: botCheck,
      state: "unsettled",
      conclusion: null,
      headSha: null,
      completedAt: null,
      summary: null,
      verdict: latestComment?.verdict ?? null,
      omittedFindingsCount: latestComment?.omittedFindingsCount ?? 0,
      anchoredLineCommentsCount,
      inherited: false,
      reviewedHead: latestComment?.sha ?? null,
    };
  }

  const settled = pushIdle
    && (requiredCiStatus === "green" || requiredCiStatus === "none")
    && (bot.state === "settled" || bot.state === "not-attached")
    && activeBlockers.length === 0;

  return {
    head: input.head,
    pushIdle,
    settled,
    requiredCi: {
      status: requiredCiStatus,
      total: checks.length,
      green,
      pending,
      failing,
      checks,
    },
    bot,
    activeBlockers,
  };
}
