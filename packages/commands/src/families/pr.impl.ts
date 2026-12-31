import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { resolveProcessHarnessDir, resolveRunsDir } from "@mstar-harness/engine/kernel";
import { readRunLedger, scanRunOpenSteeringMemos, type RunLedger } from "@mstar-harness/engine/run";
import {
  DEFAULT_PR_BOT_CHECK,
  decideThreadGate,
  defaultMarkerPrefixForBotCheck,
  evaluatePrChecks,
  parseBotReviewComment,
  parseReviewThreads,
  threadGateDigest,
} from "@mstar-harness/engine/review-qc";
import type {
  PrBotCheckSpec,
  PrCommitCheckRunInput,
  PrCompareInput,
  PrIssueCommentInput,
  PrLineCommentInput,
  PrRequiredCheckInput,
  ReviewThreadFacts,
  ThreadGateConfirmation,
} from "@mstar-harness/engine/review-qc";
import { resolveCliPath } from "../host-health.js";
import { refusalEnvelope, type RefusalDiagnostic } from "../envelope.js";
import { engineErrorFacts, unexpectedThrowFailure } from "./family-refusal.js";
import { launchDirectoryRefusal } from "./launch-workspace.js";
import { decodeInputDiagnostics } from "../input-diagnostics.js";
import type { CommandEnvelope, InvocationContext } from "../types.js";
import { checksInputSchema, inputSchema, type ChecksInput, type Input } from "./pr.js";
import {
  ensureMergeGateProvider,
  ensurePrChecksProvider,
  mergeGateProviders,
  prChecksProviders,
  spawn,
  type MergeGateOutcome,
  type MergeGateProvider,
  type PrChecksProvider,
} from "./pr-providers.js";

/**
 * see skills/mstar-audit/references/pr-review.md
 * The execution half of `pr merge-gate`: the forge adapters and the review-qc
 * decision. Only `./pr.js` reaches it, so publishing the catalogue does not
 * initialize `review-qc`. The GitHub adapters register on first load, before
 * any decision reads the shared registries.
 */
const id = "pr.merge-gate";


const ok = (data: unknown): CommandEnvelope => ({ version: 1, command: id, status: "ok", code: `${id}.ok`, exitCode: 0, data });

/** see skills/mstar-audit/references/pr-review.md — why: a caller-correctable input error; `recovery` names the supported retry. */
class UsageError extends Error {
  constructor(message: string, readonly diagnostics?: readonly RefusalDiagnostic[], readonly recovery?: string) { super(message); }
}

const failure = (error: unknown): CommandEnvelope<never> => {
  const message = error instanceof Error ? error.message : String(error);
  if (error instanceof UsageError) {
    return refusalEnvelope({
      command: id, status: "usage", code: "command.invalid-input", exitCode: 2, message,
      ...(error.diagnostics === undefined ? {} : { diagnostics: error.diagnostics }),
      ...(error.recovery === undefined ? {} : { recovery: error.recovery }),
    });
  }
  const { code, details } = engineErrorFacts(error);
  // see docs/adr/implemented/architecture/2026-09-28-recovery-first-operations.md
  // why: the shared fallback only says "correct and rerun"; a missing provider
  // executable is repaired by installing the tool that binary belongs to, and
  // the exempted prover cannot see that cause. Spawn adapters name the missing
  // binary on the shared `executable` field; the normalized CLI message text
  // stays a fallback for an error that predates the field.
  if (code === "process.not-found") {
    const declared = error !== null && typeof error === "object" ? (error as Record<string, unknown>).executable : undefined;
    const executable = typeof declared === "string" ? declared : /executable not found in \$PATH: (\S+)/.exec(message)?.[1];
    return refusalEnvelope({
      command: id, status: "refused", code, exitCode: 1, message,
      details: details ?? {},
      recovery: missingExecutableRecovery(executable),
    });
  }
  if (code === "process.cwd-not-found") {
    // see packages/commands/src/effects/process.ts
    // why: the gate inherits the invocation workspace, so a vanished directory
    // is repaired by running from an existing one — installing a tool cannot.
    // why: an MCP connection does not read the operator's shell directory; its
    // per-call workspace is the `--workspace` path the launcher declared
    // (packages/cli/src/mcp/stdio.ts), so "change directory and retry" repeats
    // the same failure there and the recovery has to name the reconnection.
    // reachability: manual — the recovery names the launcher's `mstar mcp --workspace` reconnection, which the command-catalog grammar the linter reads does not model (`mstar mcp` is not a catalog command); the CLI half stays statically provable and the behavioural suite pins both halves.
    return refusalEnvelope({
      command: id, status: "refused", code, exitCode: 1, message,
      details: details ?? {},
      recovery: "The gate runs in this invocation's workspace, which no longer exists. From the CLI, rerun mstar pr merge-gate --pr <n> in a valid checkout of the intended repository. On an MCP connection the server keeps the --workspace path it was launched with, so restore that directory, or reconnect with mstar mcp --workspace <absolute checkout path> and rerun there.",
    });
  }
  if (code === undefined) {
    // see skills/mstar-audit/references/pr-review.md — why: the refusal builder admits only usage/refused, and an error envelope
    // is returned before the refusal normalizer reads details.recovery — so
    // `message` is the only channel a reader sees here, and details.recovery is
    // a compatibility mirror.
    const hint = "Correct the reported condition, then rerun the gate. Run mstar pr merge-gate --pr <n>.";
    return {
      version: 1, command: id, status: "error", code: `${id}.failed`, exitCode: 1,
      message: `${message}\nRecovery: ${hint}`,
      details: { recovery: hint },
    };
  }
  return refusalEnvelope({
    command: id, status: "refused", code, exitCode: 1, message,
    details: details ?? {},
    recovery: "Correct the reported condition, then rerun the gate. Run mstar pr merge-gate --pr <n>.",
  });
};

function missingExecutableRecovery(executable: string | undefined): string {
  if (executable === "gh") return "Install the GitHub CLI and authenticate it, then rerun the gate. Run mstar pr merge-gate --pr <n>.";
  if (executable === "glab") return "Install glab and authenticate it, then rerun the gate. Run mstar pr merge-gate --pr <n>.";
  return "Install the missing provider executable and authenticate it, then rerun the gate. Run mstar pr merge-gate --pr <n>.";
}

const abs = (cwd: string, file: string) => resolveCliPath(file, cwd);
const need = (value: string | undefined, name: string): string => {
  if (value === undefined || value === "") throw new UsageError(`${name} is required`);
  return value;
};

const unavailable = (cause: string): CommandEnvelope => refusalEnvelope({
  command: id, status: "refused", code: `${id}.unavailable`, exitCode: 1, message: cause,
  recovery: "GitHub authentication and access to the requested pull request must be valid. Run mstar pr merge-gate --pr <n>.",
});

const PR_URL_PATTERN = /^https?:\/\/([^/\s?#]+)\/((?!\.+\/)[A-Za-z0-9._-]+)\/((?!\.+\/)[A-Za-z0-9._-]+)\/pull\/(\d+)\/?$/;

const githubProvider: MergeGateProvider = {
  async resolve({ pr, requested }, context) {
    const view = await spawn(context, ["gh", "pr", "view", String(pr), "--json", "url,headRefOid,headRefName"]);
    if (view.exitCode !== 0 || view.signal !== null) return { ok: false, refusal: unavailable(view.stderr || "GitHub authentication/target lookup failed") };
    const parsedView: unknown = JSON.parse(view.stdout);
    const viewRecord: Record<string, unknown> = parsedView !== null && typeof parsedView === "object" && !Array.isArray(parsedView) ? Object.fromEntries(Object.entries(parsedView)) : {};
    const url = typeof viewRecord.url === "string" ? viewRecord.url : "";
    const head = typeof viewRecord.headRefOid === "string" ? viewRecord.headRefOid : "";
    const headRefName = typeof viewRecord.headRefName === "string" ? viewRecord.headRefName : "";
    // why: `gh pr view` and `gh api` may select different hosts when the
    // environment sets one for each, so the host that served the PR is the
    // only host the thread scan may read.
    // see skills/mstar-delivery/references/pr-delivery.md
    const target = PR_URL_PATTERN.exec(url);
    if (target === null || !/^[0-9a-f]{7,40}$/.test(head)) return { ok: false, refusal: unavailable("pr view returned no resolvable repository url/head") };
    if (Number(target[4]) !== pr) {
      return { ok: false, refusal: refusalEnvelope({
        command: id, status: "refused", code: `${id}.wrong-target`, exitCode: 1,
        message: `resolved PR ${target[4]} does not match requested PR ${requested}`,
        recovery: "Select the pull request matching the requested number. Run mstar pr merge-gate --pr <n>.",
      }) };
    }
    return { ok: true, value: Object.assign({ head, host: target[1]!, owner: target[2]!, repo: target[3]! }, headRefName === "" ? {} : { headRefName }) };
  },
  async threads({ host, owner, repo, pr, after }, context) {
    const query = "query($owner:String!,$name:String!,$number:Int!,$after:String){repository(owner:$owner,name:$name){pullRequest(number:$number){headRefOid reviewThreads(first:100,after:$after){pageInfo{hasNextPage endCursor}nodes{id isResolved isOutdated path line comments(first:1){nodes{author{login} body}}}}}}}";
    const argv = ["gh", "api", "graphql", "--hostname", host, "-f", `query=${query}`, "-f", `owner=${owner}`, "-f", `name=${repo}`, "-F", `number=${pr}`, ...(after === null ? [] : ["-f", `after=${after}`])];
    const response = await spawn(context, argv);
    if (response.exitCode !== 0 || response.signal !== null) return { ok: false, refusal: unavailable(response.stderr || "gh api graphql failed") };
    return { ok: true, value: parseReviewThreads(JSON.parse(response.stdout)) };
  },
};
ensureMergeGateProvider("github", githubProvider);

const checksId = "pr.checks";
const CHECKS_PER_PAGE = 100;
const MAX_CHECKS_PAGES = 500;
const HEX_SHA_PATTERN = /^[0-9a-f]{7,40}$/i;

const checksUnavailable = (cause: string): CommandEnvelope => refusalEnvelope({
  command: checksId, status: "refused", code: `${checksId}.unavailable`, exitCode: 1, message: cause,
  recovery: "GitHub authentication and access to the requested pull request must be valid. Run mstar pr checks --pr <n>.",
});

const checksUnreadable = (cause: string, details: Record<string, unknown> = { provider: "github" }): CommandEnvelope => refusalEnvelope({
  command: checksId, status: "refused", code: `${checksId}.unreadable`, exitCode: 1, message: cause,
  details,
  recovery: "The checks payload could not be read. Rerun the probe; if it repeats, verify the host serving this PR. Run mstar pr checks --pr <n>, passing details.provider.",
});

function parseJsonValue(text: string): { ok: true; value: unknown } | { ok: false } {
  try {
    return { ok: true, value: JSON.parse(text) };
  } catch {
    return { ok: false };
  }
}

function asRecord(value: unknown): Record<string, unknown> | null {
  return value !== null && typeof value === "object" && !Array.isArray(value)
    ? Object.fromEntries(Object.entries(value))
    : null;
}

function normalizeRequiredCheck(entry: unknown): PrRequiredCheckInput | null {
  const row = asRecord(entry);
  if (row === null || typeof row.name !== "string") return null;
  const bucket = typeof row.bucket === "string" ? row.bucket.toLowerCase() : "";
  const rawState = typeof row.state === "string" ? row.state.toLowerCase() : "";
  const rawStatus = typeof row.status === "string" ? row.status.toLowerCase() : "";
  const rawConclusion = typeof row.conclusion === "string" ? row.conclusion.toLowerCase() : null;
  if (rawStatus !== "") {
    return { name: row.name, status: rawStatus, conclusion: rawConclusion };
  }
  if (bucket === "pending") return { name: row.name, status: "in_progress", conclusion: null };
  if (bucket === "pass") return { name: row.name, status: "completed", conclusion: "success" };
  if (bucket === "skipping") return { name: row.name, status: "completed", conclusion: "skipped" };
  if (bucket === "cancel") return { name: row.name, status: "completed", conclusion: "cancelled" };
  if (bucket === "fail") return { name: row.name, status: "completed", conclusion: "failure" };
  if (rawState === "pending" || rawState === "queued" || rawState === "in_progress" || rawState === "waiting" || rawState === "requested" || rawState === "expected") {
    return { name: row.name, status: rawState, conclusion: null };
  }
  if (rawState === "success" || rawState === "skipped" || rawState === "neutral") {
    return { name: row.name, status: "completed", conclusion: rawState };
  }
  return { name: row.name, status: "completed", conclusion: rawState === "" ? "failure" : rawState };
}

async function fetchChecksPages(
  context: InvocationContext,
  endpoint: string,
  host: string,
  maxPages: number,
  label: string,
  extractList: (payload: unknown) => unknown[] | null,
): Promise<MergeGateOutcome<unknown[]>> {
  const items: unknown[] = [];
  for (let page = 1; page <= maxPages; page += 1) {
    const result = await spawn(context, ["gh", "api", `${endpoint}?per_page=${CHECKS_PER_PAGE}&page=${page}`], { env: { GH_HOST: host } });
    if (result.exitCode !== 0 || result.signal !== null) {
      return { ok: false, refusal: checksUnavailable(result.stderr || `gh api ${label} page ${page} failed`) };
    }
    const parsed = parseJsonValue(result.stdout);
    if (!parsed.ok) return { ok: false, refusal: checksUnreadable(`${label} page ${page} returned non-JSON`) };
    const list = extractList(parsed.value);
    if (list === null) return { ok: false, refusal: checksUnreadable(`${label} page ${page} carried no readable array`) };
    items.push(...list);
    if (list.length < CHECKS_PER_PAGE) return { ok: true, value: items };
    if (page === maxPages) {
      return {
        ok: false,
        refusal: refusalEnvelope({
          command: checksId, status: "refused", code: `${checksId}.page-cap`, exitCode: 1,
          message: `${label} exceeded ${maxPages} page(s) (${maxPages * CHECKS_PER_PAGE} entries); raise --max-pages`,
          details: { provider: "github", endpoint, maxPages },
          recovery: "Raise the page cap for this probe. Run mstar pr checks --pr <n> --max-pages <n>.",
        }),
      };
    }
  }
  return { ok: true, value: items };
}

function newestCommentSha(comments: readonly PrIssueCommentInput[], markerPrefix: string): string | null {
  if (markerPrefix === "") return null;
  let bestTime = Number.NEGATIVE_INFINITY;
  let bestId = Number.NEGATIVE_INFINITY;
  let bestIndex = -1;
  let bestParsed: ReturnType<typeof parseBotReviewComment> = null;
  for (let i = 0; i < comments.length; i += 1) {
    const entry = comments[i]!;
    const parsed = parseBotReviewComment(entry.body, markerPrefix);
    if (parsed === null) continue;
    const rawTime = entry.updatedAt ?? entry.createdAt;
    const parsedTime = typeof rawTime === "string" ? Date.parse(rawTime) : Number.NaN;
    const time = Number.isNaN(parsedTime) ? Number.NEGATIVE_INFINITY : parsedTime;
    const id = entry.id ?? Number.NEGATIVE_INFINITY;
    if (bestParsed === null || time > bestTime || (time === bestTime && id > bestId) || (time === bestTime && id === bestId && i > bestIndex)) {
      bestParsed = parsed;
      bestTime = time;
      bestId = id;
      bestIndex = i;
    }
  }
  return bestParsed?.sha ?? null;
}

const githubChecksProvider: PrChecksProvider = {
  async resolve({ pr, requested }, context) {
    const view = await spawn(context, ["gh", "pr", "view", String(pr), "--json", "url,headRefOid,commits"]);
    if (view.exitCode !== 0 || view.signal !== null) {
      return { ok: false, refusal: checksUnavailable(view.stderr || "GitHub authentication/target lookup failed") };
    }
    const parsedView = parseJsonValue(view.stdout);
    if (!parsedView.ok) return { ok: false, refusal: checksUnreadable("gh pr view returned non-JSON") };
    const viewRecord = asRecord(parsedView.value);
    const url = typeof viewRecord?.url === "string" ? viewRecord.url : "";
    const head = typeof viewRecord?.headRefOid === "string" ? viewRecord.headRefOid : "";
    const target = PR_URL_PATTERN.exec(url);
    if (target === null || !HEX_SHA_PATTERN.test(head)) {
      return { ok: false, refusal: checksUnavailable("pr view returned no resolvable repository url/head") };
    }
    if (Number(target[4]) !== pr) {
      return {
        ok: false,
        refusal: refusalEnvelope({
          command: checksId, status: "refused", code: `${checksId}.wrong-target`, exitCode: 1,
          message: `resolved PR ${target[4]} does not match requested PR ${requested}`,
          recovery: "Select the pull request matching the requested number. Run mstar pr checks --pr <n>.",
        }),
      };
    }
    const rawCommits = Array.isArray(viewRecord?.commits) ? viewRecord.commits : [];
    const commitShas: string[] = [];
    for (const entry of rawCommits) {
      const oid = asRecord(entry)?.oid;
      if (typeof oid === "string" && HEX_SHA_PATTERN.test(oid) && !commitShas.includes(oid)) {
        commitShas.push(oid);
      }
    }
    if (!commitShas.includes(head)) commitShas.push(head);
    return { ok: true, value: { head, host: target[1]!, owner: target[2]!, repo: target[3]!, commitShas } };
  },
  async readChecks({ host, owner, repo, pr, head, commitShas, markerPrefix, maxPages }, context) {
    const env = { GH_HOST: host };
    const checksRes = await spawn(context, ["gh", "pr", "checks", String(pr), "--required", "--json", "name,state,bucket"], { env });
    const requiredChecks: PrRequiredCheckInput[] = [];
    const trimmedChecks = checksRes.stdout.trim();
    if (trimmedChecks !== "") {
      const parsedChecks = parseJsonValue(trimmedChecks);
      if (!parsedChecks.ok || !Array.isArray(parsedChecks.value)) {
        if (checksRes.exitCode !== 0 || checksRes.signal !== null) {
          return { ok: false, refusal: checksUnavailable(checksRes.stderr || "gh pr checks failed") };
        }
        return { ok: false, refusal: checksUnreadable("gh pr checks returned non-JSON array") };
      }
      for (const entry of parsedChecks.value) {
        const normalized = normalizeRequiredCheck(entry);
        if (normalized === null) return { ok: false, refusal: checksUnreadable("gh pr checks entry is malformed") };
        requiredChecks.push(normalized);
      }
    } else if (checksRes.signal !== null || (!/no (?:required )?checks reported/i.test(checksRes.stderr) && checksRes.exitCode !== 0)) {
      return { ok: false, refusal: checksUnavailable(checksRes.stderr || "gh pr checks failed") };
    }

    const checkRuns: PrCommitCheckRunInput[] = [];
    for (const sha of commitShas) {
      const pageRes = await fetchChecksPages(
        context,
        `repos/${owner}/${repo}/commits/${sha}/check-runs`,
        host,
        maxPages,
        `check-runs for ${sha}`,
        (payload) => {
          if (Array.isArray(payload)) return payload;
          const record = asRecord(payload);
          return Array.isArray(record?.check_runs) ? record.check_runs : null;
        },
      );
      if (!pageRes.ok) return pageRes;
      for (const entry of pageRes.value) {
        const row = asRecord(entry);
        if (row === null || typeof row.name !== "string" || typeof row.status !== "string") {
          return { ok: false, refusal: checksUnreadable(`check-runs entry for ${sha} is malformed`) };
        }
        const output = asRecord(row.output);
        checkRuns.push({
          name: row.name,
          status: row.status,
          conclusion: typeof row.conclusion === "string" ? row.conclusion : null,
          headSha: typeof row.head_sha === "string" ? row.head_sha : sha,
          id: typeof row.id === "number" ? row.id : null,
          completedAt: typeof row.completed_at === "string" ? row.completed_at : null,
          summary: typeof output?.summary === "string" ? output.summary : null,
        });
      }
    }

    const issueCommentsRes = await fetchChecksPages(
      context,
      `repos/${owner}/${repo}/issues/${pr}/comments`,
      host,
      maxPages,
      "issue comments",
      (payload) => (Array.isArray(payload) ? payload : null),
    );
    if (!issueCommentsRes.ok) return issueCommentsRes;
    const issueComments: PrIssueCommentInput[] = [];
    for (const entry of issueCommentsRes.value) {
      const row = asRecord(entry);
      if (row === null || typeof row.body !== "string") {
        return { ok: false, refusal: checksUnreadable("issue comment entry is malformed") };
      }
      issueComments.push({
        body: row.body,
        updatedAt: typeof row.updated_at === "string" ? row.updated_at : null,
        createdAt: typeof row.created_at === "string" ? row.created_at : null,
        id: typeof row.id === "number" ? row.id : null,
      });
    }

    const lineCommentsRes = await fetchChecksPages(
      context,
      `repos/${owner}/${repo}/pulls/${pr}/comments`,
      host,
      maxPages,
      "line comments",
      (payload) => (Array.isArray(payload) ? payload : null),
    );
    if (!lineCommentsRes.ok) return lineCommentsRes;
    const lineComments: PrLineCommentInput[] = [];
    for (const entry of lineCommentsRes.value) {
      const row = asRecord(entry);
      if (row === null || typeof row.body !== "string") {
        return { ok: false, refusal: checksUnreadable("line comment entry is malformed") };
      }
      lineComments.push({
        commitId: typeof row.commit_id === "string" ? row.commit_id : "",
        path: typeof row.path === "string" ? row.path : null,
        line: typeof row.line === "number" ? row.line : null,
        body: row.body,
      });
    }

    let compare: PrCompareInput | null = null;
    const commentSha = newestCommentSha(issueComments, markerPrefix);
    if (commentSha !== null && commentSha !== head.toLowerCase()) {
      const compareRes = await spawn(context, ["gh", "api", `repos/${owner}/${repo}/compare/${commentSha}...${head}`], { env });
      if (compareRes.exitCode !== 0 || compareRes.signal !== null) {
        return { ok: false, refusal: checksUnavailable(compareRes.stderr || `gh api compare ${commentSha}...${head} failed`) };
      }
      const parsedCompare = parseJsonValue(compareRes.stdout);
      if (!parsedCompare.ok) return { ok: false, refusal: checksUnreadable("compare response returned non-JSON") };
      const compareRecord = asRecord(parsedCompare.value);
      if (compareRecord === null || typeof compareRecord.status !== "string" || !Array.isArray(compareRecord.files)) {
        return { ok: false, refusal: checksUnreadable("compare response carried no readable status/files") };
      }
      const baseCommit = asRecord(compareRecord.base_commit);
      compare = {
        baseSha: typeof baseCommit?.sha === "string" ? baseCommit.sha.toLowerCase() : commentSha,
        headSha: head,
        status: compareRecord.status,
        filesChanged: compareRecord.files.length,
      };
    }

    const trailingView = await spawn(context, ["gh", "pr", "view", String(pr), "--json", "headRefOid"], { env });
    if (trailingView.exitCode !== 0 || trailingView.signal !== null) {
      return { ok: false, refusal: checksUnavailable(trailingView.stderr || "trailing gh pr view failed") };
    }
    const parsedTrailing = parseJsonValue(trailingView.stdout);
    const trailingHead = parsedTrailing.ok ? asRecord(parsedTrailing.value)?.headRefOid : undefined;
    if (typeof trailingHead !== "string" || !HEX_SHA_PATTERN.test(trailingHead)) {
      return { ok: false, refusal: checksUnreadable("trailing gh pr view returned no resolvable headRefOid") };
    }

    return {
      ok: true,
      value: { head: trailingHead, requiredChecks, checkRuns, issueComments, lineComments, compare },
    };
  },
};
ensurePrChecksProvider("github", githubChecksProvider);

/**
 * Register the built-in forge adapters if (and only if) their ids are free.
 * Both command families call it before touching the registries, so a lazy
 * first load still ends with the defaults present, and a caller that
 * registered first keeps its own adapter.
 */
export function ensurePrDefaults(): void {
  ensureMergeGateProvider("github", githubProvider);
  ensurePrChecksProvider("github", githubChecksProvider);
}
ensurePrDefaults();

function resolvePrHeadBranch(value: { head: string; host: string; owner: string; repo: string }): string | null {
  const record = value as Record<string, unknown>;
  for (const key of ["headRefName", "headBranch", "branch"]) {
    const branch = record[key];
    if (typeof branch === "string" && branch.trim() !== "") return branch.trim().replace(/^refs\/heads\//, "");
  }
  return null;
}

type SteeringBlockedRun = { run_id: string; open_memos: string[] };
type SteeringGateCheck = {
  blocked: SteeringBlockedRun[];
  unreadableRun: { runId: string; cause: string } | null;
};

function steeringBlockedRuns(
  harnessDir: string,
  explicitRun: string | undefined,
  headBranch: string | null,
): SteeringGateCheck {
  const blocked: SteeringBlockedRun[] = [];
  const consider = (runId: string): void => {
    const openMemos = scanRunOpenSteeringMemos(harnessDir, runId);
    if (openMemos.length > 0) blocked.push({ run_id: runId, open_memos: openMemos });
  };
  const explicit = explicitRun?.trim() ?? "";
  if (explicit !== "") {
    let ledger: RunLedger;
    try {
      ledger = readRunLedger(harnessDir, explicit);
    } catch (error) {
      return {
        blocked,
        unreadableRun: { runId: explicit, cause: error instanceof Error ? error.message : String(error) },
      };
    }
    if (ledger.status === "active") consider(ledger.id);
    return { blocked, unreadableRun: null };
  }
  if (headBranch === null || headBranch === "") return { blocked, unreadableRun: null };
  const runsDir = resolveRunsDir(harnessDir, { harnessDir });
  let entries;
  try {
    entries = readdirSync(runsDir, { withFileTypes: true });
  } catch {
    return { blocked, unreadableRun: null };
  }
  let unreadableRun: { runId: string; cause: string } | null = null;
  for (const entry of entries) {
    if (!entry.isDirectory() || !existsSync(join(runsDir, entry.name, "ledger.json"))) continue;
    try {
      const ledger = readRunLedger(harnessDir, entry.name);
      if (ledger.status !== "active") continue;
      if (ledger.tracks.some((track) => (track.branch ?? "").trim().replace(/^refs\/heads\//, "") === headBranch)) consider(ledger.id);
    } catch (error) {
      unreadableRun ??= { runId: entry.name, cause: error instanceof Error ? error.message : String(error) };
    }
  }
  return { blocked, unreadableRun };
}

async function mergeGate(input: Input, context: InvocationContext): Promise<CommandEnvelope> {
  ensurePrDefaults();
  // see skills/mstar-use-cli/references/checks-and-lints.md
  // why: a provider resolves the repository from its working directory, so an
  // undeclared workspace would read the HOST checkout's pull request.
  const unnamedRepository = launchDirectoryRefusal(id, context, { subject: "the pull request whose review threads are read" });
  if (unnamedRepository !== undefined) return unnamedRepository;
  const prText = need(input.pr, "--pr");
  if (!/^\d+$/.test(prText) || Number(prText) < 1) throw new UsageError("--pr requires a positive integer");
  const pr = Number(prText);
  const providerId = input.provider ?? "github";
  const provider = mergeGateProviders.get(providerId);
  if (provider === undefined) {
    return refusalEnvelope({
      command: id, status: "refused", code: `${id}.unsupported-provider`, exitCode: 1,
      message: `merge-gate provider ${providerId} is not registered`,
      details: { provider: providerId, registered: [...mergeGateProviders.keys()] },
      // see skills/mstar-delivery/references/pr-delivery.md
      // why: an id that names a different forge is not a typo to correct — a
      // registered adapter can only inspect its own forge's PR, so the
      // recovery must route an unsupported forge to the documented
      // project-tooling path instead of naming a GitHub adapter for a GitLab MR.
      recovery: "If the provider id is a typo, rerun with a registered provider id: Run mstar pr merge-gate --pr <n>. A registered id may be selected only when it matches the target forge's provider. For a forge no registered adapter serves, enumerate the threads with the project's own tooling per skills/mstar-delivery/references/pr-delivery.md (same owner-approval and waiver rules); when no documented equivalent exists, STOP \u2014 never merge.",
    });
  }
  // see docs/adr/implemented/architecture/2026-09-28-recovery-first-operations.md
  // why: a truncated or paginated response is not an access failure; each such
  // refusal builds its own literal recovery below, because the envelope's
  // declared retry must name the action that can change that outcome. Those
  // retries re-run this invocation, so each one keeps `--provider`: omitting it
  // would rescan through the default GitHub adapter. The concrete id travels on
  // `details.provider`, so the retry text stays a literal the reachability
  // check can prove while the operator still learns which adapter to pass.
  const providerDetails = { provider: providerId };
  const resolved = await provider.resolve({ pr, requested: prText }, context);
  if (!resolved.ok) return resolved.refusal;
  const { head, host, owner, repo } = resolved.value;
  const maxPages = Number(input.maxPages ?? "50");
  if (!Number.isInteger(maxPages) || maxPages < 1) throw new UsageError("--max-pages requires a positive integer");
  const harnessDir = context.controlRoot ?? resolveProcessHarnessDir(context.cwd);
  const steering = harnessDir === null
    ? { blocked: [], unreadableRun: null }
    : steeringBlockedRuns(harnessDir, input.run, resolvePrHeadBranch(resolved.value));
  if (steering.unreadableRun !== null) {
    // reachability: manual — the action-word scanner reads `mstar run` as a second command; pr-merge-gate-explicit-run.test.ts pins the executable recovery.
    return refusalEnvelope({
      command: id, status: "refused", code: "pr.merge-gate.run-unreadable", exitCode: 1,
      message: `Cannot verify open Steering Memos for --run ${steering.unreadableRun.runId}: ${steering.unreadableRun.cause}`,
      details: { head, provider: providerId, run_id: steering.unreadableRun.runId },
      recovery: "Inspect the ledger with mstar run status --run <id>; if it does not exist, create it with mstar run init --id <id>, then rerun mstar pr merge-gate --pr <n>.",
    });
  }
  const blocked = steering.blocked;
  if (blocked.length > 0) {
    const openMemos = [...new Set(blocked.flatMap((entry) => entry.open_memos))].sort();
    return refusalEnvelope({
      command: id, status: "refused", code: "coordination.steering-unresolved", exitCode: 1,
      message: `Active run(s) ${blocked.map((entry) => entry.run_id).join(", ")} still have open Steering Memo(s): ${openMemos.join(", ")}`,
      details: { head, provider: providerId, run_id: blocked[0]!.run_id, open_memos: openMemos, blocked_runs: blocked },
      recovery: "Record post-failure evidence with `mstar verify record --run=<id> --cp <CPk> --verdict \"on-track\"`, then resolve each open Steering Memo with `mstar verify resolve-memo --run=<id> --memo <memo-id> --disposition fixed-and-reverified`, or record an owner decision with `mstar view decide --bundle <id> --key <decisionKey> --revision <targetRevision> --action <action>`.",
    });
  }
  const threads: ReviewThreadFacts[] = [];
  let after: string | null = null;
  for (let page = 0; ; page += 1) {
    const pageResponse = await provider.threads({ host, owner, repo, pr, after }, context);
    if (!pageResponse.ok) return pageResponse.refusal;
    const pageResult = pageResponse.value;
    if (!pageResult.readable) return refusalEnvelope({
      command: id, status: "refused", code: `${id}.unreadable`, exitCode: 1,
      message: "reviewThreads response carried no readable thread page (missing connection or nodes array)",
      details: providerDetails,
      recovery: "The thread payload could not be read. Rerun the scan; if it repeats, verify that the host serving this PR returns reviewThreads. Run mstar pr merge-gate --pr <n>, passing details.provider.",
    });
    if (pageResult.headRefOid === null) return refusalEnvelope({
      command: id, status: "refused", code: `${id}.unreadable`, exitCode: 1,
      message: "reviewThreads response carried no headRefOid",
      details: providerDetails,
      recovery: "The thread payload could not be read. Rerun the scan; if it repeats, verify that the host serving this PR returns reviewThreads. Run mstar pr merge-gate --pr <n>, passing details.provider.",
    });
    // see skills/mstar-audit/references/pr-review.md — why: threads are read across several requests, so a head that moves
    // mid-scan makes the enumeration — and any waiver bound to it — stale.
    if (pageResult.headRefOid !== head) {
      return refusalEnvelope({
        command: id, status: "refused", code: `${id}.head-moved`, exitCode: 1,
        message: `PR head moved from ${head} to ${pageResult.headRefOid} while reading review threads`,
        details: { expected: head, actual: pageResult.headRefOid, ...providerDetails },
        recovery: "A confirmation bound to the earlier head cannot merge; rerun the gate against the new head. Run mstar pr merge-gate --pr <n>, passing details.provider.",
      });
    }
    threads.push(...pageResult.threads);
    if (!pageResult.hasNextPage) break;
    if (pageResult.endCursor === null) return refusalEnvelope({
      command: id, status: "refused", code: `${id}.unreadable`, exitCode: 1,
      message: "reviewThreads reported more pages without an end cursor",
      details: providerDetails,
      recovery: "The thread payload could not be read. Rerun the scan; if it repeats, verify that the host serving this PR returns reviewThreads. Run mstar pr merge-gate --pr <n>, passing details.provider.",
    });
    after = pageResult.endCursor;
    if (page >= maxPages - 1) return refusalEnvelope({
      command: id, status: "refused", code: `${id}.page-cap`, exitCode: 1,
      message: `review thread scan exceeded ${maxPages} page(s) (${maxPages * 100} threads); increase the page cap`,
      details: providerDetails,
      recovery: "Raise the page cap for this scan. Run mstar pr merge-gate --pr <n>, passing details.provider.",
    });
  }
  let confirmation: ThreadGateConfirmation | undefined;
  if (input.confirm !== undefined) {
    const file = abs(context.cwd, input.confirm);
    const confirmRetry = `mstar pr merge-gate --pr <n>`;
    if (!existsSync(file)) throw new UsageError(
      `confirmation file not found: ${file}`,
      undefined,
      `Resolve every unresolved thread and rerun without the flag: Run mstar pr merge-gate --pr <n>. To merge with a named waiver, supply the record: Run ${confirmRetry}.`,
    );
    let raw: string;
    try { raw = readFileSync(file, "utf8"); } catch (error) {
      throw new UsageError(
        `cannot read the confirmation file ${file}: ${error instanceof Error ? error.message : String(error)}`,
        undefined,
        `Pass a readable confirmation file. Run ${confirmRetry}.`,
      );
    }
    let parsed: unknown;
    try { parsed = JSON.parse(raw); } catch {
      throw new UsageError(
        `--confirm must contain valid JSON: ${file}`,
        undefined,
        `Fix the confirmation record. Run ${confirmRetry}.`,
      );
    }
    const row = parsed !== null && typeof parsed === "object" && !Array.isArray(parsed) ? Object.fromEntries(Object.entries(parsed)) : null;
    if (row === null || typeof row.head !== "string" || typeof row.confirmations !== "number" || !Array.isArray(row.threads) || row.threads.some((value) => typeof value !== "string") || (row.digest !== undefined && typeof row.digest !== "string")) {
      throw new UsageError(
        "--confirm must be a JSON object {head: string, confirmations: number, threads: string[], digest?: string}",
        undefined,
        `Correct the record shape. Run ${confirmRetry}.`,
      );
    }
    confirmation = { head: row.head, confirmations: row.confirmations, threads: row.threads as string[], ...(typeof row.digest === "string" ? { digest: row.digest } : {}) };
  }
  const decision = decideThreadGate({ head, threads, ...(confirmation === undefined ? {} : { confirmation }) });
  const digest = threadGateDigest(decision.unresolved);
  if (decision.ok) return ok({ mergeAllowed: true, head, total: threads.length, digest, unresolved: decision.unresolved });
  // see docs/knowledge/best-practices/frozen-invariant-lints-need-ci-at-landing.md
  return refusalEnvelope({
    command: id, status: "refused", code: decision.code, exitCode: 1,
    message: decision.code === "pr.merge-gate.unresolved"
      ? `${decision.unresolved.length} unresolved review thread(s) on ${head} - merge is not authorized`
      : `the confirmation record does not authorize a merge on ${head}`,
    // see docs/adr/implemented/architecture/2026-09-28-recovery-first-operations.md
    // why: the recovery asks for the provider id this invocation selected, so
    // the refusal has to carry it — an operator holding only the refusal cannot
    // otherwise tell which adapter the retry must name.
    details: { head, total: threads.length, digest, unresolved: decision.unresolved, problems: decision.problems, provider: providerId },
    // see docs/adr/implemented/architecture/2026-09-28-recovery-first-operations.md
    recovery: `Resolve every listed thread and rerun without --confirm; to merge with a thread still open, obtain a per-thread waiver from the user, record two confirmations in {head, confirmations: 2, threads: [<thread id>...], digest}, and rerun mstar pr merge-gate --pr <n>, passing the provider id this invocation selected (reported as details.provider).`,
  });
}

export async function executePr(raw: unknown, context: InvocationContext): Promise<CommandEnvelope> {
  const parsed = inputSchema.safeParse(raw);
  if (parsed.success) {
    try {
      return await mergeGate(parsed.data, context);
    } catch (error) {
      // An uncoded throw carries no family code; a known UsageError keeps its usage shape.
      // see packages/commands/src/families/family-refusal.ts (unexpectedThrowFailure)
      return !(error instanceof UsageError) && engineErrorFacts(error).code === undefined
        ? unexpectedThrowFailure(id, error, context)
        : failure(error);
    }
  }
  return refusalEnvelope({
    command: id, status: "usage", code: "command.invalid-input", exitCode: 2,
    message: "Invalid input.", diagnostics: decodeInputDiagnostics(parsed.error, raw),
  });
}

function checksFailure(
  error: unknown,
  code: string,
  details: Record<string, unknown> | undefined,
): CommandEnvelope<never> {
  const message = error instanceof Error ? error.message : String(error);
  if (code === "process.not-found") {
    const declared = error !== null && typeof error === "object" ? (error as Record<string, unknown>).executable : undefined;
    const executable = typeof declared === "string" ? declared : /executable not found in \$PATH: (\S+)/.exec(message)?.[1];
    const recovery = executable === "gh"
      ? "Install the GitHub CLI and authenticate it, then rerun the probe. Run mstar pr checks --pr <n>."
      : executable === "glab"
        ? "Install glab and authenticate it, then rerun the probe. Run mstar pr checks --pr <n>."
        : "Install the missing provider executable and authenticate it, then rerun the probe. Run mstar pr checks --pr <n>.";
    return refusalEnvelope({ command: checksId, status: "refused", code, exitCode: 1, message, details: details ?? {}, recovery });
  }
  if (code === "process.cwd-not-found") {
    // reachability: manual — the recovery names the launcher's `mstar mcp --workspace` reconnection, which the command-catalog grammar the linter reads does not model (`mstar mcp` is not a catalog command); the CLI half stays statically provable and the behavioural suite pins both halves.
    return refusalEnvelope({
      command: checksId, status: "refused", code, exitCode: 1, message,
      details: details ?? {},
      recovery: "The probe runs in this invocation's workspace, which no longer exists. From the CLI, rerun mstar pr checks --pr <n> in a valid checkout of the intended repository. On an MCP connection the server keeps the --workspace path it was launched with, so restore that directory, or reconnect with mstar mcp --workspace <absolute checkout path> and rerun there.",
    });
  }
  return refusalEnvelope({
    command: checksId, status: "refused", code, exitCode: 1, message,
    details: details ?? {},
    recovery: "Correct the reported condition, then rerun the probe. Run mstar pr checks --pr <n>.",
  });
}

async function prChecks(input: ChecksInput, context: InvocationContext): Promise<CommandEnvelope> {
  ensurePrDefaults();
  const unnamedRepository = launchDirectoryRefusal(checksId, context, { subject: "the pull request whose checks are read" });
  if (unnamedRepository !== undefined) return unnamedRepository;
  const prText = need(input.pr, "--pr");
  if (!/^\d+$/.test(prText) || !Number.isSafeInteger(Number(prText)) || Number(prText) < 1) throw new UsageError("--pr requires a positive integer");
  const pr = Number(prText);
  const maxPages = Number(input.maxPages ?? "50");
  if (!Number.isInteger(maxPages) || maxPages < 1 || maxPages > MAX_CHECKS_PAGES) {
    throw new UsageError(`--max-pages requires an integer between 1 and ${MAX_CHECKS_PAGES}`);
  }
  const providerId = input.provider ?? "github";
  const provider = prChecksProviders.get(providerId);
  if (provider === undefined) {
    return refusalEnvelope({
      command: checksId, status: "refused", code: `${checksId}.unsupported-provider`, exitCode: 1,
      message: `pr-checks provider ${providerId} is not registered`,
      details: { provider: providerId, registered: [...prChecksProviders.keys()] },
      recovery: "If the provider id is a typo, rerun with a registered provider id: Run mstar pr checks --pr <n>. A registered id may be selected only when it matches the target forge's provider.",
    });
  }
  const explicitBotChecks = input.botCheck !== undefined;
  const rawBotChecks = input.botCheck === undefined
    ? [DEFAULT_PR_BOT_CHECK]
    : typeof input.botCheck === "string"
      ? [input.botCheck]
      : input.botCheck;
  const botNames = rawBotChecks.map((name) => name.trim());
  if (botNames.length === 0 || botNames.some((name) => name === "")) {
    throw new UsageError("--bot-check requires one or more non-empty review check-run names");
  }
  if (input.markerPrefix !== undefined && botNames.length > 1) {
    return refusalEnvelope({
      command: checksId, status: "refused", code: `${checksId}.marker-prefix-multi-bot`, exitCode: 1,
      message: `--marker-prefix applies to a single bot check, but ${botNames.length} were named`,
      details: { botChecks: botNames },
      recovery: "Pass --marker-prefix with exactly one --bot-check, or omit it for marker-less extra bots. Run mstar pr checks --pr <n> --bot-check <name> --marker-prefix <text>.",
    });
  }
  const defaultMarkerPrefix = defaultMarkerPrefixForBotCheck(botNames[0]!);
  if (input.markerPrefix !== undefined && input.markerPrefix.trim() === "" && defaultMarkerPrefix !== "") {
    return refusalEnvelope({
      command: checksId, status: "refused", code: `${checksId}.marker-prefix-required`, exitCode: 1,
      message: `--marker-prefix cannot be empty for marker-publishing bot "${botNames[0]}"`,
      details: { botCheck: botNames[0], defaultMarkerPrefix },
      recovery: "Omit --marker-prefix for the default marker of this bot, or set a non-empty value. Run mstar pr checks --pr <n>.",
    });
  }
  const botChecks: PrBotCheckSpec[] = botNames.map((name) => ({
    name,
    ...(input.markerPrefix === undefined ? {} : { markerPrefix: input.markerPrefix }),
  }));
  const markerPrefix = botChecks
    .map((bot) => bot.markerPrefix ?? defaultMarkerPrefixForBotCheck(bot.name))
    .find((prefix) => prefix !== "") ?? "";
  const resolved = await provider.resolve({ pr, requested: prText }, context);
  if (!resolved.ok) return resolved.refusal;
  const { head, host, owner, repo, commitShas } = resolved.value;
  const snapshot = await provider.readChecks(
    { host, owner, repo, pr, head, commitShas, markerPrefix, maxPages },
    context,
  );
  if (!snapshot.ok) return snapshot.refusal;
  if (snapshot.value.head !== head) {
    return refusalEnvelope({
      command: checksId, status: "refused", code: `${checksId}.head-moved`, exitCode: 1,
      message: `PR head moved from ${head} to ${snapshot.value.head} while reading checks`,
      details: { expected: head, actual: snapshot.value.head, provider: providerId },
      recovery: "Rerun the probe against the new head. Run mstar pr checks --pr <n>, passing details.provider.",
    });
  }
  const botSelection = explicitBotChecks
    ? { botChecks }
    : input.markerPrefix === undefined
      ? {}
      : { defaultBotMarkerPrefix: input.markerPrefix };
  const data = evaluatePrChecks({
    head,
    requiredChecks: snapshot.value.requiredChecks,
    checkRuns: snapshot.value.checkRuns,
    issueComments: snapshot.value.issueComments,
    lineComments: snapshot.value.lineComments,
    compare: snapshot.value.compare,
    ...botSelection,
  });
  return { version: 1, command: checksId, status: "ok", code: `${checksId}.ok`, exitCode: 0, data };
}

export async function executePrChecks(raw: unknown, context: InvocationContext): Promise<CommandEnvelope> {
  const parsed = checksInputSchema.safeParse(raw);
  if (parsed.success) {
    try {
      return await prChecks(parsed.data, context);
    } catch (error) {
      if (error instanceof UsageError) {
        return refusalEnvelope({
          command: checksId, status: "usage", code: "command.invalid-input", exitCode: 2, message: error.message,
          ...(error.diagnostics === undefined ? {} : { diagnostics: error.diagnostics }),
          ...(error.recovery === undefined ? {} : { recovery: error.recovery }),
        });
      }
      const { code, details } = engineErrorFacts(error);
      return code === undefined
        ? unexpectedThrowFailure(checksId, error, context)
        : checksFailure(error, code, details);
    }
  }
  return refusalEnvelope({
    command: checksId, status: "usage", code: "command.invalid-input", exitCode: 2,
    message: "Invalid input.", diagnostics: decodeInputDiagnostics(parsed.error, raw),
  });
}
