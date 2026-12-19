import type {
  PrCommitCheckRunInput,
  PrCompareInput,
  PrIssueCommentInput,
  PrLineCommentInput,
  PrRequiredCheckInput,
  ReviewInlineComment,
  ReviewThreadFacts,
} from "@mstar-harness/engine/review-qc";
import { refusalEnvelope } from "../envelope.js";
import type { CommandEnvelope, InvocationContext } from "../types.js";

/**
 * The forge seams `pr merge-gate` and `pr-review post` plug into, kept in a
 * domain-free module: the catalogue may register or look a provider up without
 * initializing `review-qc`, and both command families share ONE registry
 * instance (registration and lookup stay byte-for-byte the API they were).
 */
export interface MergeGateThreadPage {
  threads: ReviewThreadFacts[];
  hasNextPage: boolean;
  endCursor: string | null;
  readable: boolean;
  headRefOid: string | null;
}

/** Either the value the gate consumes, or the refusal envelope it returns unchanged. */
export type MergeGateOutcome<T> = { ok: true; value: T } | { ok: false; refusal: CommandEnvelope };

/**
 * A named forge adapter for the merge gate. `resolve` proves the requested
 * pull request exists, reports the head the enumeration pins and the
 * coordinate `threads` reads from; `threads` returns one parsed page. Head
 * pinning, pagination, the confirmation record and the decision all stay in
 * the gate — provider-neutral.
 */
export interface MergeGateProvider {
  resolve(input: { pr: number; requested: string }, context: InvocationContext): Promise<MergeGateOutcome<{ head: string; host: string; owner: string; repo: string }>>;
  threads(input: { host: string; owner: string; repo: string; pr: number; after: string | null }, context: InvocationContext): Promise<MergeGateOutcome<MergeGateThreadPage>>;
}

export type ReviewPostFailure =
  | { cause: "unauthorized"; detail: string }
  | { cause: "wrong-target"; detail: string }
  | { cause: "diff-unavailable"; detail: string }
  | { cause: "rejected"; detail: string; status: number }
  | { cause: "unknown-outcome"; detail: string; commitId: string };

export interface ReviewPublisher {
  // see packages/engine/src/domains/review-qc/prreview.ts
  // `resolve` returns the raw pr-view fields — planReviewPost is the only URL
  // and head validator, so a malformed view keeps its plan error, and a
  // resolved URL pointing at another PR is the command's wrong-target.
  resolve(input: { pr: number }, context: InvocationContext):
    Promise<MergeGateOutcome<{ url: string; head: string; base: string }>>;
  diff(input: { host: string; owner: string; repo: string; base: string; head: string }, context: InvocationContext):
    Promise<{ ok: true; value: string } | { ok: false; failure: ReviewPostFailure }>;
  postReview(input: { host: string; owner: string; repo: string; pr: number; commitId: string;
                      body: string; comments: readonly ReviewInlineComment[] }, context: InvocationContext):
    Promise<{ ok: true; value: { reviewUrl: string } } | { ok: false; failure: ReviewPostFailure }>;
  /**
   * see packages/commands/src/families/pr-review.impl.ts (publicationReceipt) —
   * the review this publication already created, when the forge can answer:
   * identity is the head commit plus the marker the posted body carries, so both
   * published spellings of the action recognise one another. A publisher that
   * omits this hook advertises no replay check.
   */
  findReview?(input: { host: string; owner: string; repo: string; pr: number; commitId: string; marker: string }, context: InvocationContext):
    Promise<{ ok: true; value: { reviewUrl: string } | undefined } | { ok: false; failure: ReviewPostFailure }>;
}

export interface PrChecksSnapshot {
  head: string;
  requiredChecks: PrRequiredCheckInput[];
  checkRuns: PrCommitCheckRunInput[];
  issueComments: PrIssueCommentInput[];
  lineComments: PrLineCommentInput[];
  compare: PrCompareInput | null;
}

/**
 * A named forge adapter for `pr checks`. `resolve` proves the requested pull
 * request exists and returns its head SHA, host, owner, repo, and commit OIDs;
 * `readChecks` returns the required CI checks, check-runs, comments, and any
 * empty-increment compare payload pinned to that host.
 */
export interface PrChecksProvider {
  resolve(
    input: { pr: number; requested: string },
    context: InvocationContext,
  ): Promise<MergeGateOutcome<{ head: string; host: string; owner: string; repo: string; commitShas: string[] }>>;
  readChecks(
    input: {
      host: string;
      owner: string;
      repo: string;
      pr: number;
      head: string;
      commitShas: string[];
      botCheck: string;
      markerPrefix: string;
      maxPages: number;
    },
    context: InvocationContext,
  ): Promise<MergeGateOutcome<PrChecksSnapshot>>;
}

export const mergeGateProviders = new Map<string, MergeGateProvider>();

/** why: the seam exists so a second forge — or a test fixture — plugs in by id; production registers GitHub only. */
export function registerMergeGateProvider(id: string, provider: MergeGateProvider): void {
  mergeGateProviders.set(id, provider);
}

/**
 * Install the built-in adapter only where nothing is registered yet: a caller
 * that registered its own `github` provider BEFORE the execution half first
 * loads keeps it (built-ins never override an existing registration).
 */
export function ensureMergeGateProvider(id: string, provider: MergeGateProvider): void {
  if (!mergeGateProviders.has(id)) mergeGateProviders.set(id, provider);
}

export const prChecksProviders = new Map<string, PrChecksProvider>();

/** Register a forge or fixture adapter for `pr checks` by id. */
export function registerPrChecksProvider(id: string, provider: PrChecksProvider): void {
  prChecksProviders.set(id, provider);
}

/** Install the built-in `pr checks` adapter only where nothing is registered yet. */
export function ensurePrChecksProvider(id: string, provider: PrChecksProvider): void {
  if (!prChecksProviders.has(id)) prChecksProviders.set(id, provider);
}


export const reviewPublishers = new Map<string, ReviewPublisher>();

/** why: the seam exists so a second forge — or a test fixture — plugs in by id; production registers GitHub only. */
export function registerReviewPublisher(id: string, publisher: ReviewPublisher): void {
  reviewPublishers.set(id, publisher);
}

/** Install the built-in publisher only where nothing is registered yet (default-before-override). */
export function ensureReviewPublisher(id: string, publisher: ReviewPublisher): void {
  if (!reviewPublishers.has(id)) reviewPublishers.set(id, publisher);
}

/** The publisher registered under `id`, or undefined for the unsupported-provider refusal. */
export function reviewPublisherFor(id: string): ReviewPublisher | undefined {
  return reviewPublishers.get(id);
}

/** Registered ids, for the unsupported-provider refusal's `details.registered`. */
export function registeredReviewPublisherIds(): readonly string[] {
  return [...reviewPublishers.keys()];
}

export async function spawn(context: InvocationContext, argv: string[], options: { stdin?: string; env?: Readonly<Record<string, string>> } = {}) {
  return context.effects.spawn({
    argv,
    cwd: context.cwd,
    env: { ...Object.fromEntries(Object.entries(process.env).filter((entry): entry is [string, string] => entry[1] !== undefined)), ...options.env },
    ...(options.stdin !== undefined ? { stdin: options.stdin } : {}),
    signal: context.signal,
  });
}

const reviewPostId = "pr.review.post";

function rejectedStatus(stderr: string): number | undefined {
  const match = /^(?:gh: )?HTTP (\d{3})\b/m.exec(stderr);
  const status = match === null ? undefined : Number(match[1]);
  return status !== undefined && status >= 400 && status <= 499 ? status : undefined;
}

const githubReviewPublisher: ReviewPublisher = {
  async resolve({ pr }, context) {
    const unauthorized = (cause: string): CommandEnvelope => refusalEnvelope({
      command: reviewPostId, status: "refused", code: `${reviewPostId}.unauthorized`, exitCode: 1, message: cause,
      recovery: "GitHub authentication and access to the requested pull request must be valid. Run mstar pr review post --pr <number> --body-file <review-file>.",
    });
    const viewResult = await spawn(context, ["gh", "pr", "view", String(pr), "--json", "url,headRefOid,baseRefOid"]);
    if (viewResult.exitCode !== 0 || viewResult.signal !== null) return { ok: false, refusal: unauthorized(viewResult.stderr || "GitHub authentication/target lookup failed") };
    const parsedView: unknown = JSON.parse(viewResult.stdout);
    const record: Record<string, unknown> = parsedView !== null && typeof parsedView === "object" && !Array.isArray(parsedView) ? Object.fromEntries(Object.entries(parsedView)) : {};
    // see packages/engine/src/domains/review-qc/prreview.ts
    // why: the raw view fields go back untouched — planReviewPost is the only URL
    // and head validator, so a malformed view reports its plan error, not an
    // auth refusal that misnames the cause.
    return { ok: true, value: {
      url: typeof record.url === "string" ? record.url : "",
      head: typeof record.headRefOid === "string" ? record.headRefOid : "",
      base: typeof record.baseRefOid === "string" ? record.baseRefOid : "",
    } };
  },
  async diff({ host, owner, repo, base, head }, context) {
    // see skills/mstar-audit/references/pr-review.md
    // why: like the merge gate's thread scan, API calls must reach the host `gh pr view` resolved — GH_HOST carries it so a port-bearing Enterprise host works where --hostname's parser rejects the port.
    const result = await spawn(context, ["gh", "api", "-H", "Accept: application/vnd.github.v3.diff", `repos/${owner}/${repo}/compare/${base}...${head}`], { env: { GH_HOST: host } });
    if (result.exitCode !== 0 || result.signal !== null) {
      return { ok: false, failure: { cause: "diff-unavailable", detail: result.stderr || "gh api compare failed" } };
    }
    return { ok: true, value: result.stdout };
  },
  async findReview({ host, owner, repo, pr, commitId, marker }, context) {
    // see skills/mstar-audit/references/pr-review.md (Replay) — the marker rides
    // in the review body, so a COMPLETE scan proves whether this publication
    // landed. A short page is the only proof of completeness: a capped scan that
    // stopped early could miss the review and let a second one be sent, so an
    // unreadable page or an over-cap page count fails closed instead.
    const perPage = 100;
    const maxPages = 50;
    for (let page = 1; page <= maxPages; page += 1) {
      const result = await spawn(context, ["gh", "api", `repos/${owner}/${repo}/pulls/${pr}/reviews?per_page=${perPage}&page=${page}`], { env: { GH_HOST: host } });
      if (result.exitCode !== 0 || result.signal !== null) {
        return { ok: false, failure: { cause: "unknown-outcome", detail: `review list page ${page} is unreadable: ${result.stderr || "gh api failed"}`, commitId } };
      }
      let parsed: unknown;
      try { parsed = JSON.parse(result.stdout); } catch { return { ok: false, failure: { cause: "unknown-outcome", detail: `review list page ${page} returned non-JSON`, commitId } }; }
      if (!Array.isArray(parsed)) return { ok: false, failure: { cause: "unknown-outcome", detail: `review list page ${page} is not a list`, commitId } };
      const found = parsed.find((entry) => {
        if (entry === null || typeof entry !== "object") return false;
        const review = entry as Record<string, unknown>;
        return review.commit_id === commitId && typeof review.body === "string" && review.body.includes(marker);
      }) as Record<string, unknown> | undefined;
      if (found !== undefined) return { ok: true, value: { reviewUrl: typeof found.html_url === "string" ? found.html_url : "" } };
      if (parsed.length < perPage) return { ok: true, value: undefined };
    }
    return { ok: false, failure: { cause: "unknown-outcome", detail: `review list exceeds ${maxPages} pages`, commitId } };
  },
  async postReview({ host, owner, repo, pr, commitId, body, comments }, context) {
    const apiPath = `repos/${owner}/${repo}/pulls/${pr}/reviews`;
    const payload = JSON.stringify({
      commit_id: commitId, event: "COMMENT" as const, body,
      ...(comments.length ? { comments: comments.map(({ path: filePath, line, side, start_line, start_side, body: commentBody }) => ({ path: filePath, line, side, ...(start_line === undefined ? {} : { start_line, start_side }), body: commentBody })) } : {}),
    });
    const response = await spawn(context, ["gh", "api", "--method", "POST", apiPath, "--input", "-"], { stdin: payload, env: { GH_HOST: host } });
    if (response.exitCode !== 0 || response.signal !== null) {
      // see skills/mstar-audit/references/pr-review.md
      // why: only a 4xx server status proves the request was refused without
      // creating the review, so only that is safe to retry after correction; a
      // 5xx, any other status, or a signalled/failed process leaves the outcome
      // unknown and must never be retried, because a review may already exist.
      // `detail` is the message fragment the command prints.
      const detail = response.stderr || "gh api review post failed";
      const status = response.signal === null ? rejectedStatus(response.stderr) : undefined;
      return { ok: false, failure: status === undefined ? { cause: "unknown-outcome", detail, commitId } : { cause: "rejected", detail, status } };
    }
    let reviewUrl = response.stdout.trim();
    try { const parsed = JSON.parse(response.stdout) as { html_url?: unknown }; if (typeof parsed.html_url === "string") reviewUrl = parsed.html_url; } catch { /* see skills/mstar-audit/references/pr-review.md — a non-JSON success body keeps its trimmed text as the review_url. */ }
    return { ok: true, value: { reviewUrl } };
  },
};
ensureReviewPublisher("github", githubReviewPublisher);

// see skills/mstar-audit/references/pr-review.md — The built-in publisher is registered with the registry itself, so importing
// the public `pr` catalogue makes `reviewPublisherFor("github")` and
// `registeredReviewPublisherIds()` see it synchronously, without initializing
// `review-qc`. `registerReviewPublisher` still overrides it, as before.
