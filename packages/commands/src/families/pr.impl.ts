import { existsSync, readFileSync } from "node:fs";
import { decideThreadGate, parseReviewThreads, threadGateDigest } from "@mstar-harness/engine/review-qc";
import type { ReviewInlineComment, ReviewThreadFacts, ThreadGateConfirmation } from "@mstar-harness/engine/review-qc";
import { resolveCliPath } from "../host-health.js";
import { refusalEnvelope, type RefusalDiagnostic } from "../envelope.js";
import { engineErrorFacts, unexpectedThrowFailure } from "./family-refusal.js";
import { launchDirectoryRefusal } from "./launch-workspace.js";
import { decodeInputDiagnostics } from "../input-diagnostics.js";
import type { CommandEnvelope, InvocationContext } from "../types.js";
import { inputSchema, type Input } from "./pr.js";
import {
  ensureMergeGateProvider,
  ensureReviewPublisher,
  mergeGateProviders,
  reviewPublisherFor,
  reviewPublishers,
  type MergeGateOutcome,
  type MergeGateProvider,
  type MergeGateThreadPage,
  type ReviewPublisher,
} from "./pr-providers.js";

/**
 * The execution half of `pr merge-gate`: the forge adapters and the review-qc
 * decision. Only `./pr.js` reaches it, so publishing the catalogue does not
 * initialize `review-qc`. The GitHub adapters register on first load, before
 * any decision reads the shared registries.
 */
const id = "pr.merge-gate";


const ok = (data: unknown): CommandEnvelope => ({ version: 1, command: id, status: "ok", code: `${id}.ok`, exitCode: 0, data });

/** why: a caller-correctable input error; `recovery` names the supported retry. */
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
  const { code, details, recovery } = engineErrorFacts(error);
  // see docs/adr/implemented/architecture/2026-09-28-recovery-first-operations.md
  // why: the shared fallback only says "correct and rerun"; a missing provider
  // executable is repaired by installing the tool that binary belongs to, and
  // the exempted prover cannot see that cause. Spawn adapters name the missing
  // binary on the shared `executable` field; the normalized CLI message text
  // stays a fallback for an error that predates the field.
  if (code === "process.not-found") {
    const declared = error !== null && typeof error === "object" ? (error as Record<string, unknown>).executable : undefined;
    const executable = typeof declared === "string" ? declared : /executable not found in \$PATH: (\S+)/.exec(message)?.[1];
    const install = executable === "gh" ? "the GitHub CLI" : `${executable ?? "the provider"} executable`;
    // see docs/knowledge/best-practices/frozen-invariant-lints-need-ci-at-landing.md
    // reachability: manual — the recovery interpolates the missing executable's own name into one fixed `mstar pr merge-gate` instruction, and every substitution the linter cannot prove is a binary name, not a command path.
    return refusalEnvelope({
      command: id, status: "refused", code, exitCode: 1, message,
      details: details ?? {},
      recovery: `Install ${install} and authenticate it, then rerun the gate. Run mstar pr merge-gate --pr <n>.`,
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
    // why: the refusal builder admits only usage/refused, and an error envelope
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
    recovery: recovery ?? "Correct the reported condition, then rerun the gate. Run mstar pr merge-gate --pr <n>.",
  });
};

const abs = (cwd: string, file: string) => resolveCliPath(file, cwd);
const need = (value: string | undefined, name: string): string => {
  if (value === undefined || value === "") throw new UsageError(`${name} is required`);
  return value;
};

async function spawn(context: InvocationContext, argv: string[], options: { stdin?: string; env?: Readonly<Record<string, string>> } = {}) {
  return context.effects.spawn({
    argv,
    cwd: context.cwd,
    env: { ...Object.fromEntries(Object.entries(process.env).filter((entry): entry is [string, string] => entry[1] !== undefined)), ...options.env },
    ...(options.stdin !== undefined ? { stdin: options.stdin } : {}),
    signal: context.signal,
  });
}

const unavailable = (cause: string): CommandEnvelope => refusalEnvelope({
  command: id, status: "refused", code: `${id}.unavailable`, exitCode: 1, message: cause,
  recovery: "GitHub authentication and access to the requested pull request must be valid. Run mstar pr merge-gate --pr <n>.",
});

const githubProvider: MergeGateProvider = {
  async resolve({ pr, requested }, context) {
    const view = await spawn(context, ["gh", "pr", "view", String(pr), "--json", "url,headRefOid"]);
    if (view.exitCode !== 0 || view.signal !== null) return { ok: false, refusal: unavailable(view.stderr || "GitHub authentication/target lookup failed") };
    const parsedView: unknown = JSON.parse(view.stdout);
    const viewRecord: Record<string, unknown> = parsedView !== null && typeof parsedView === "object" && !Array.isArray(parsedView) ? Object.fromEntries(Object.entries(parsedView)) : {};
    const url = typeof viewRecord.url === "string" ? viewRecord.url : "";
    const head = typeof viewRecord.headRefOid === "string" ? viewRecord.headRefOid : "";
    // why: `gh pr view` and `gh api` may select different hosts when the
    // environment sets one for each, so the host that served the PR is the
    // only host the thread scan may read.
    // see skills/mstar-roles/references/project-manager/pr-delivery.md
    const target = /^https?:\/\/([^/]+)\/([^/]+)\/([^/]+)\/pull\/(\d+)\/?$/.exec(url);
    if (target === null || !/^[0-9a-f]{7,40}$/.test(head)) return { ok: false, refusal: unavailable("pr view returned no resolvable repository url/head") };
    if (Number(target[4]) !== pr) {
      return { ok: false, refusal: refusalEnvelope({
        command: id, status: "refused", code: `${id}.wrong-target`, exitCode: 1,
        message: `resolved PR ${target[4]} does not match requested PR ${requested}`,
        recovery: "Select the pull request matching the requested number. Run mstar pr merge-gate --pr <n>.",
      }) };
    }
    return { ok: true, value: { head, host: target[1]!, owner: target[2]!, repo: target[3]! } };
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

const reviewPostId = "pr-review.post";

function rejectedStatus(stderr: string): number | undefined {
  const match = /^(?:gh: )?HTTP (\d{3})\b/m.exec(stderr);
  const status = match === null ? undefined : Number(match[1]);
  return status !== undefined && status >= 400 && status <= 499 ? status : undefined;
}

const githubReviewPublisher: ReviewPublisher = {
  async resolve({ pr }, context) {
    const unauthorized = (cause: string): CommandEnvelope => refusalEnvelope({
      command: reviewPostId, status: "refused", code: `${reviewPostId}.unauthorized`, exitCode: 1, message: cause,
      recovery: "GitHub authentication and access to the requested pull request must be valid. Run mstar pr-review post --pr <number> --body-file <review-file>.",
    });
    const viewResult = await spawn(context, ["gh", "pr", "view", String(pr), "--json", "url,headRefOid,baseRefOid"]);
    if (viewResult.exitCode !== 0 || viewResult.signal !== null) return { ok: false, refusal: unauthorized(viewResult.stderr || "GitHub authentication/target lookup failed") };
    const parsedView: unknown = JSON.parse(viewResult.stdout);
    const record: Record<string, unknown> = parsedView !== null && typeof parsedView === "object" && !Array.isArray(parsedView) ? Object.fromEntries(Object.entries(parsedView)) : {};
    // see packages/engine/src/prreview.ts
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
/**
 * Register the built-in forge adapters if (and only if) their ids are free.
 * Both command families call it before touching the registries, so a lazy
 * first load still ends with the defaults present, and a caller that
 * registered first keeps its own adapter.
 */
export function ensurePrDefaults(): void {
  ensureMergeGateProvider("github", githubProvider);
  ensureReviewPublisher("github", githubReviewPublisher);
}
ensurePrDefaults();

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
    // see docs/knowledge/best-practices/frozen-invariant-lints-need-ci-at-landing.md
    // reachability: manual — the interpolation lists registered provider ids (names, not command paths); the runnable retry is the literal `mstar pr merge-gate --pr <n> --provider <id>` this recovery names.
    return refusalEnvelope({
      command: id, status: "refused", code: `${id}.unsupported-provider`, exitCode: 1,
      message: `merge-gate provider ${providerId} is not registered`,
      details: { provider: providerId, registered: [...mergeGateProviders.keys()] },
      // see skills/mstar-roles/references/project-manager/pr-delivery.md
      // why: an id that names a different forge is not a typo to correct — a
      // registered adapter can only inspect its own forge's PR, so the
      // recovery must route an unsupported forge to the documented
      // project-tooling path instead of naming a GitHub adapter for a GitLab MR.
      recovery: `If ${providerId} is a typo, rerun with a registered provider id (${[...mergeGateProviders.keys()].join(", ")}): Run mstar pr merge-gate --pr <n> --provider <id>. A registered id may be selected only when it matches the target forge's provider. For a forge no registered adapter serves, enumerate the threads with the project's own tooling per skills/mstar-roles/references/project-manager/pr-delivery.md (same owner-approval and waiver rules); when no documented equivalent exists, STOP — never merge.`,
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
      recovery: "The thread payload could not be read. Rerun the scan; if it repeats, verify that the host serving this PR returns reviewThreads. Run mstar pr merge-gate --pr <n> --provider <id>, passing details.provider.",
    });
    if (pageResult.headRefOid === null) return refusalEnvelope({
      command: id, status: "refused", code: `${id}.unreadable`, exitCode: 1,
      message: "reviewThreads response carried no headRefOid",
      details: providerDetails,
      recovery: "The thread payload could not be read. Rerun the scan; if it repeats, verify that the host serving this PR returns reviewThreads. Run mstar pr merge-gate --pr <n> --provider <id>, passing details.provider.",
    });
    // why: threads are read across several requests, so a head that moves
    // mid-scan makes the enumeration — and any waiver bound to it — stale.
    if (pageResult.headRefOid !== head) {
      return refusalEnvelope({
        command: id, status: "refused", code: `${id}.head-moved`, exitCode: 1,
        message: `PR head moved from ${head} to ${pageResult.headRefOid} while reading review threads`,
        details: { expected: head, actual: pageResult.headRefOid, ...providerDetails },
        recovery: "A confirmation bound to the earlier head cannot merge; rerun the gate against the new head. Run mstar pr merge-gate --pr <n> --provider <id>, passing details.provider.",
      });
    }
    threads.push(...pageResult.threads);
    if (!pageResult.hasNextPage) break;
    if (pageResult.endCursor === null) return refusalEnvelope({
      command: id, status: "refused", code: `${id}.unreadable`, exitCode: 1,
      message: "reviewThreads reported more pages without an end cursor",
      details: providerDetails,
      recovery: "The thread payload could not be read. Rerun the scan; if it repeats, verify that the host serving this PR returns reviewThreads. Run mstar pr merge-gate --pr <n> --provider <id>, passing details.provider.",
    });
    after = pageResult.endCursor;
    if (page >= maxPages - 1) return refusalEnvelope({
      command: id, status: "refused", code: `${id}.page-cap`, exitCode: 1,
      message: `review thread scan exceeded ${maxPages} page(s) (${maxPages * 100} threads); increase the page cap`,
      details: providerDetails,
      recovery: "Raise the page cap for this scan. Run mstar pr merge-gate --pr <n> --provider <id> --max-pages <n>, passing details.provider.",
    });
  }
  let confirmation: ThreadGateConfirmation | undefined;
  if (input.confirm !== undefined) {
    const file = abs(context.cwd, input.confirm);
    const confirmRetry = `mstar pr merge-gate --pr <n> --provider ${providerId} --confirm <file>`;
    if (!existsSync(file)) throw new UsageError(
      `confirmation file not found: ${file}`,
      undefined,
      `Resolve every unresolved thread and rerun without the flag: Run mstar pr merge-gate --pr <n> --provider ${providerId}. To merge with a named waiver, supply the record: Run ${confirmRetry}.`,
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
    recovery: `Resolve every listed thread and rerun without --confirm; to merge with a thread still open, obtain a per-thread waiver from the user, record two confirmations in {head, confirmations: 2, threads: [<thread id>...], digest}, and rerun mstar pr merge-gate --pr <number> --provider <id> --confirm <file>, passing the provider id this invocation selected (reported as details.provider).`,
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
