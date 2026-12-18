import { existsSync, mkdirSync, readFileSync, renameSync, rmSync, unlinkSync, openSync, fstatSync, lstatSync, closeSync, linkSync, writeFileSync } from "node:fs";
import path from "node:path";
import os from "node:os";
import { resolveReviewDir } from "@mstar-harness/engine/kernel";
import { computePrTally, planReviewPost, prReviewReportPath, prReviewSeatPrompt, prReviewSizing, resolvePrReviewSettlement, resolvePrReviewTier, PR_REVIEW_NUDGE_CADENCE, PR_REVIEW_TIER_BUDGETS, validatePrReviewReport, MERGE_CLASSES } from "@mstar-harness/engine/review-qc";
import type { MergeClass, PrReportTarget, ReviewPostPlan } from "@mstar-harness/engine/review-qc";
import { randomUUID } from "node:crypto";
import { resolveCliPath } from "../host-health.js";
import { refusalEnvelope, type RefusalDiagnostic } from "../envelope.js";
import { engineErrorFacts, unexpectedThrowFailure } from "./family-refusal.js";
import { registeredReviewPublisherIds, reviewPublisherFor, type ReviewPostFailure, type ReviewPublisher } from "./pr.js";
import { launchDirectoryRefusal, launchDirectoryDiagnostics } from "./launch-workspace.js";
import { decodeInputDiagnostics } from "../input-diagnostics.js";
import type { CommandEnvelope, InvocationContext } from "../types.js";

import { ensurePrDefaults } from "./pr.impl.js";

// see skills/mstar-audit/references/pr-review.md — First use of this family installs the built-in forge defaults exactly as
// `pr merge-gate` does, so `pr-review post` finds the GitHub publisher on a
// fresh process. `ensure*` never overrides an existing registration.
ensurePrDefaults();
import { createHash } from "node:crypto";
import { contracts, inputSchema,idFor, type Input, type ReviewCommand, type Verb } from "./pr-review.js";


/**
 * see skills/mstar-audit/references/pr-review.md
 * The execution half of the PR-review family. Only `./pr-review.js` reaches it.
 * It installs the built-in forge defaults before any publisher lookup, so
 * `pr-review post` finds the GitHub publisher on a fresh process even when
 * `pr merge-gate` has never run.
 */
const ok = (id: string, data: unknown): CommandEnvelope => ({ version: 1, command: id, status: "ok", code: `${id}.ok`, exitCode: 0, data });
/**
 * Map one error to this family's refusal without rewriting an engine-authored
 * one: a typed engine error keeps its own `code`, `details` and `recovery`
 * verbatim (the wrapper may add routing facts, never replace), an untyped
 * internal failure stays the family's own `error` envelope, and a supplied
 * value error is a usage refusal.
 */
export const failure = (id: string, error: unknown): CommandEnvelope<never> => {
  const message = error instanceof Error ? error.message : String(error);
  if (error instanceof UsageError) return refusalEnvelope({ command: id, status: "usage", code: "command.invalid-input", exitCode: 2, message, ...(error.diagnostics === undefined ? {} : { diagnostics: error.diagnostics }), ...(error.recovery === undefined ? {} : { recovery: error.recovery }) });
  const { code, details } = engineErrorFacts(error);
  if (code === undefined) return { version: 1, command: id, status: "error", code: `${id}.failed`, exitCode: 1, message };
  return refusalEnvelope({
    command: id, status: "refused", code, exitCode: 1, message,
    details: details ?? {},
    recovery: "Correct the reported review input or source condition, then rerun mstar review verify <report-file>.",
  });
};
/** A caller-correctable input error; `diagnostics` carries one entry per
 * see skills/mstar-audit/references/pr-review.md
 * invalid field so a refusal can report all of them at once, and `recovery`
 * keeps a class-specific way out (the launcher declaration) when the
 * aggregation includes that class. */
class UsageError extends Error {
  constructor(message: string, readonly diagnostics?: readonly RefusalDiagnostic[], readonly recovery?: string) { super(message); }
}
/** see skills/mstar-audit/references/pr-review.md — A relative review input resolves from the invocation workspace's project root, like every other dev-command path argument. */
const abs = (cwd: string, file: string) => resolveCliPath(file, cwd);
const need = (value: string | undefined, name: string): string => { if (value === undefined || value === "") throw new UsageError(`${name} is required`); return value; };
function parseTarget(raw: string): PrReportTarget {
  const colon = raw.indexOf(":"); const kind = colon < 0 ? raw : raw.slice(0, colon); const value = colon < 0 ? "" : raw.slice(colon + 1);
  if (kind === "pr" && /^\d+$/.test(value) && Number(value) > 0) return { kind: "pr", n: Number(value) };
  if (kind === "branch" && value !== "") return { kind: "branch", slug: value };
  if (kind === "diff" && value === "") return { kind: "diff" };
  if (kind === "diff") return { kind: "diff", headSha: value };
  throw new UsageError(`invalid --target ${JSON.stringify(raw)}; expected pr:<n> | branch:<slug> | diff:<sha> | diff`);
}
async function spawn(context: InvocationContext, argv: string[], cwd = context.cwd, stdin?: string) {
  return context.effects.spawn({
    argv,
    cwd,
    env: Object.fromEntries(Object.entries(process.env).filter((entry): entry is [string, string] => entry[1] !== undefined)),
    ...(stdin !== undefined ? { stdin } : {}),
    signal: context.signal,
  });
}
function parseFinding(entry: unknown, index: number): ReviewPostPlan["inlineComments"][number] | null {
  if (typeof entry !== "object" || entry === null || Array.isArray(entry)) return null;
  const row = entry as Record<string, unknown>;
  if (row.path === undefined && row.body === undefined && row.line === undefined && row.start_line === undefined && row.start_side === undefined) return null;
  if (typeof row.path !== "string" || !row.path.trim() || typeof row.body !== "string" || !row.body.trim() || typeof row.line !== "number" || !Number.isInteger(row.line) || row.line < 1) throw new UsageError(`findings[${index}] must be {path: string, line: number >= 1, body: string}`);
  // see skills/mstar-audit/references/pr-review.md — why: GitHub's `start_side` requires `start_line`, so a lone field would
  // only earn a 422 fold — reject the pair mismatch as a usage error instead.
  const { start_line: startLine, start_side: startSide } = row;
  let range: { start_line: number; start_side: "RIGHT" } | undefined;
  if (startLine !== undefined || startSide !== undefined) {
    if (startLine === undefined || startSide === undefined) throw new UsageError(`findings[${index}].start_line and .start_side go together - supply both for a range, neither for a single line`);
    if (typeof startLine !== "number" || !Number.isInteger(startLine) || startLine < 1 || startLine >= row.line) throw new UsageError(`findings[${index}].start_line must be an integer >= 1 and less than line (${row.line})`);
    if (startSide !== "RIGHT") throw new UsageError(`findings[${index}].start_side must be "RIGHT"`);
    range = { start_line: startLine, start_side: "RIGHT" };
  }
  return { path: row.path, line: row.line, side: "RIGHT", ...range, body: row.body };
}
/** why: a folded inline body loses its trailing suggestion block — the summary
 * see skills/mstar-audit/references/pr-review.md
 * carries no line anchor, so a suggestion there would neither apply nor read
 * as an inline fix. The contract puts that block last (title / evidence /
 * impact / fix sketch, then the suggestion), so only a TRAILING block is
 * removed — after its close only blank lines may remain. The close is the
 * first bare fence after the opener, except when the span to the last bare
 * fence is one contiguous replacement run (no blank line and no info-string
 * fence opener between), which keeps a replacement containing its own ``` line
 * inside the removed block. Prose between two separate fenced blocks is never
 * swallowed: an unbalanced span falls back to the first fence, fails the
 * trailing check, and the body folds unchanged. */
function withoutSuggestion(body: string): string {
  const lines = body.split(/\r?\n/);
  const openers = lines.flatMap((line, index) => (/^```suggestion\s*$/.test(line) ? [index] : []));
  for (let i = openers.length - 1; i >= 0; i -= 1) {
    const open = openers[i]!;
    const fences = lines.flatMap((line, index) => (index > open && /^```\s*$/.test(line) ? [index] : []));
    if (fences.length === 0) continue;
    const firstFence = fences[0]!;
    const lastFence = fences[fences.length - 1]!;
    const oneReplacementRun =
      firstFence < lastFence &&
      lines.slice(firstFence + 1, lastFence).every((line) => line.trim() !== "" && !/^```\s*\S/.test(line));
    const close = oneReplacementRun ? lastFence : firstFence;
    if (!lines.slice(close + 1).every((line) => line.trim() === "")) return body.trim();
    return [...lines.slice(0, open), ...lines.slice(close + 1)].join("\n").trim();
  }
  return body.trim();
}
function foldComments(body: string, dropped: ReviewPostPlan["inlineComments"]): string {
  return [
    ...body.split(/\r?\n/),
    "",
    "## Inline comments folded into this summary",
    "",
    ...dropped.map((entry) => {
      const comment = withoutSuggestion(entry.body);
      const anchor = entry.start_line === undefined ? `${entry.path}:${entry.line}` : `${entry.path}:${entry.start_line}-${entry.line}`;
      return `- \`${anchor}\` — ${comment === "" ? "(inline suggestion omitted: no line anchor in the summary)" : comment}`;
    }),
  ].join("\n");
}
/** why: the `diff --git` token is not a path source (spaces stay unquoted and a
 * see skills/mstar-audit/references/pr-review.md
 * rename may mix bare/quoted sides), so the right-side path comes from `+++ `;
 * a quoted token decodes whole, a bare one keeps its spaces, minus any
 * trailing `\t<timestamp>`, and the accepted spelling is the finding's. */
function rightSidePath(token: string): string | undefined {
  // see skills/mstar-audit/references/pr-review.md — why: git appends a tab + timestamp to a `+++` label whose path has a space,
  // quoted or not — strip it before deciding how the label is written.
  const label = token.replace(/\t.*$/, "");
  const quoted = /^"(.*)"$/.exec(label);
  const path = quoted === null ? label : decodeGitQuotedPath(quoted[1]!);
  if (path === undefined || !path.startsWith("b/") || path.length === 2) return undefined;
  return path.slice(2);
}

/** why: git escapes non-ASCII paths as octal bytes, so the decode buffers the
 * see skills/mstar-audit/references/pr-review.md
 * bytes first and reads the path back as UTF-8; an unknown escape is unparsable. */
function decodeGitQuotedPath(quoted: string): string | undefined {
  const simple: Record<string, number> = { '"': 0x22, "\\": 0x5c, a: 0x07, b: 0x08, t: 0x09, n: 0x0a, v: 0x0b, f: 0x0c, r: 0x0d };
  const bytes: number[] = [];
  for (let i = 0; i < quoted.length; i += 1) {
    const char = quoted[i]!;
    if (char !== "\\") {
      bytes.push(...Buffer.from(char, "utf8"));
      continue;
    }
    const escape = quoted[i + 1];
    if (escape === undefined) return undefined;
    const mapped = simple[escape];
    if (mapped !== undefined) {
      bytes.push(mapped);
      i += 1;
      continue;
    }
    const octal = /^[0-7]{1,3}/.exec(quoted.slice(i + 1));
    if (octal === null) return undefined;
    bytes.push(Number.parseInt(octal[0], 8));
    i += octal[0].length;
  }
  return Buffer.from(bytes).toString("utf8");
}

/** why: a content line always starts with `+`/`-`/space, so `+++ ` is a file
 * see skills/mstar-audit/references/pr-review.md
 * header only before that file's first `@@`; afterwards it is hunk content and
 * must never reattribute the file. A boundary that parses no path leaves the
 * file unset rather than inheriting the previous one. */
function rightSideHunks(diff: string): Map<string, Array<{ start: number; end: number }>> {
  const hunks = new Map<string, Array<{ start: number; end: number }>>();
  let file: string | undefined;
  let inHunk = false;
  for (const line of diff.split(/\r?\n/)) {
    if (line.startsWith("diff --git ")) {
      file = undefined;
      inHunk = false;
      continue;
    }
    if (!inHunk && line.startsWith("+++ ")) {
      if (file === undefined) {
        file = rightSidePath(line.slice(4));
        if (file !== undefined && !hunks.has(file)) hunks.set(file, []);
      }
      continue;
    }
    const header = /^@@ -[\d,]+ \+(\d+)(?:,(\d+))? @@/.exec(line);
    if (header !== null) {
      inHunk = true;
      if (file === undefined) continue;
      const start = Number(header[1]);
      const length = header[2] === undefined ? 1 : Number(header[2]);
      if (length > 0) hunks.get(file)!.push({ start, end: start + length - 1 });
    }
  }
  return hunks;
}

/** see skills/mstar-audit/references/pr-review.md — GitHub anchors a
 * `start_line`…`line` pair to one right-side hunk, so a range the verified diff
 * cannot show there stays inline-unsafe and folds into the summary; a single
 * line needs no hunk proof, and an unverified diff (`undefined`) proves no range
 * at all. */
function rangeFitsHunk(hunks: Map<string, Array<{ start: number; end: number }>> | undefined, comment: ReviewPostPlan["inlineComments"][number]): boolean {
  const startLine = comment.start_line;
  if (startLine === undefined) return true;
  return (hunks?.get(comment.path) ?? []).some((span) => span.start <= startLine && comment.line <= span.end);
}
/**
 * see packages/commands/src/families/pr-review.impl.ts (execute) — a provider
 * refusal keeps its reason but names the action the caller selected. Both
 * spellings share one implementation, so only the published identity is
 * rewritten; one entry's recovery must never point at the other's name.
 */
/**
 * see skills/mstar-audit/references/pr-review.md (Replay) — the local attempt
 * record for one publication, keyed by the body marker so both published
 * spellings of the action share it. `pending` means a send may have landed.
 */
type PublicationReceiptState = "pending" | "completed";

function publicationReceipt(context: InvocationContext, target: Readonly<{ provider: string; host: string; ownerRepo: string; pr: number; commitId: string; marker: string }>): Readonly<{
  path: string;
  /**
   * see packages/commands/src/families/pr-review.impl.ts (resolvePublicationState) —
   * true when the record lives in a harness root this checkout shares with every
   * directory and linked worktree that can run the command: absence there is a
   * real "never seen", so the forge must be asked before sending.
   */
  authoritative: boolean;
  read(): Readonly<{ state: PublicationReceiptState; reviewUrl: string }> | undefined;
  write(state: PublicationReceiptState, reviewUrl: string): void;
  remove(): void;
}> {
  // see skills/mstar-audit/references/pr-review.md (Replay) — the receipt names
  // the forge target, the pinned head and the publication payload, never the
  // invocation directory: a subdirectory, a linked review worktree and either
  // command spelling all reach the same record. A run with no harness root has no
  // shared store, so its fallback record is keyed per directory and the caller
  // reconciles against the forge instead.
  const harnessRoot = (() => {
    try { return resolveReviewDir(context.cwd); } catch { return undefined; }
  })();
  // see skills/mstar-audit/references/pr-review.md (Replay) — the identity includes
  // the provider AND its host: the same owner/repo/PR number at two forges is two
  // publications, and one must never answer the other's replay.
  const identity = createHash("sha256")
    .update(`${target.provider}\u0000${target.host}\u0000${target.ownerRepo}\u0000${target.pr}\u0000${target.commitId}\u0000${target.marker}`)
    .digest("hex").slice(0, 16);
  const scope = harnessRoot === undefined ? createHash("sha256").update(context.cwd).digest("hex").slice(0, 16) : "harness";
  const dir = harnessRoot === undefined
    ? path.join(os.tmpdir(), "mstar-review-publications", scope)
    : path.join(harnessRoot, ".publications");
  const file = path.join(dir, `${target.ownerRepo.replace(/[^A-Za-z0-9._-]+/g, "-")}-${target.pr}-${target.commitId.slice(0, 12)}-${identity}.json`);
  return {
    path: file,
    authoritative: harnessRoot !== undefined,
    read() {
      if (!existsSync(file)) return undefined;
      try {
        const parsed: unknown = JSON.parse(readFileSync(file, "utf8"));
        if (parsed === null || typeof parsed !== "object") return undefined;
        const row = parsed as Record<string, unknown>;
        if (row.state !== "pending" && row.state !== "completed") return undefined;
        return { state: row.state, reviewUrl: typeof row.reviewUrl === "string" ? row.reviewUrl : "" };
      } catch { return undefined; }
    },
    write(state, reviewUrl) {
      mkdirSync(dir, { recursive: true });
      const tmp = `${file}.${process.pid}.${randomUUID()}.tmp`;
      writeFileSync(tmp, JSON.stringify({ state, reviewUrl, at: new Date().toISOString() }), { flag: "wx" });
      renameSync(tmp, file);
    },
    remove() { rmSync(file, { force: true }); },
  };
}

/** see packages/commands/src/families/pr-review.impl.ts (publicationReceipt) — one publication's next outcome. */
type PublicationResolution =
  | { outcome: "send" }
  | { outcome: "published"; reviewUrl: string }
  | { outcome: "refused"; envelope: CommandEnvelope<never> };

/** see packages/commands/src/families/pr-review.impl.ts (execute) — a post refusal names the caller's spelling and keeps the selected inputs for its retry. */
function addressedForPost(envelope: CommandEnvelope<never>, command: ReviewCommand, inputs: { provider: string; findings: string | undefined; bodyFile: string | undefined }): CommandEnvelope<never> {
  const legacy = "mstar pr review post";
  const recovery = typeof envelope.details?.recovery === "string" ? envelope.details.recovery.split(legacy).join(command.cli) : undefined;
  return {
    ...envelope,
    details: {
      ...envelope.details,
      ...(recovery === undefined ? {} : { recovery }),
      action: command.id,
      provider: inputs.provider,
      ...(inputs.bodyFile === undefined ? {} : { bodyFile: inputs.bodyFile }),
      ...(inputs.findings === undefined ? {} : { findings: inputs.findings }),
    },
  };
}

/**
 * see skills/mstar-audit/references/pr-review.md (Replay) — the publication's
 * state, proven from three sources in that order: a completed local receipt, the
 * operator's confirmation for an unreconcilable pending attempt, and the forge's
 * own review list. Absence is only acted on when a source proves it.
 */
async function resolvePublicationState(input: {
  recorded: Readonly<{ state: PublicationReceiptState; reviewUrl: string }> | undefined;
  replay: string | undefined;
  publisher: ReviewPublisher;
  provider: string;
  findings: string | undefined;
  bodyFile: string | undefined;
  command: ReviewCommand;
  plan: ReviewPostPlan;
  owner: string;
  repo: string;
  marker: string;
  context: InvocationContext;
  receipt: Readonly<{ path: string; authoritative: boolean; write(state: PublicationReceiptState, reviewUrl: string): void; remove(): void }>;
}): Promise<PublicationResolution> {
  const { recorded, replay, publisher, command, plan, owner, repo, marker, context, receipt } = input;
  const refuse = (message: string, detail: Record<string, unknown>): PublicationResolution => ({
    outcome: "refused",
    envelope: addressedForPost(refusalEnvelope({
      command: command.id, status: "refused", code: `${command.id}.replay-unverified`, exitCode: 1,
      message,
      details: { pr: plan.pr, commitId: plan.commitId, receipt: receipt.path, ...detail },
      recovery: "Inspect the pull request's reviews for this head, then rerun with that commit and the same answer: mstar pr review post --pr <number> --body-file <review-file> --provider <id> --findings <file.json> --replay-head <sha> --replay present, or mstar pr review post --pr <number> --body-file <review-file> --provider <id> --findings <file.json> --replay-head <sha> --replay absent. Keep the original provider and findings values, and omit --findings when the publication has none.",
    }), command, { provider: input.provider, findings: input.findings, bodyFile: input.bodyFile }),
  });
  // see packages/commands/src/families/pr-review.impl.ts (execute) — the operator's
  // explicit answer is the reconciliation a publisher without a review list cannot
  // perform, so it decides before any local record is read, and no record may mask it.
  if (replay === "present") { receipt.write("completed", ""); return { outcome: "published", reviewUrl: "" }; }
  if (replay === "absent") { receipt.remove(); return { outcome: "send" }; }
  if (recorded?.state === "completed") return { outcome: "published", reviewUrl: recorded.reviewUrl };
  if (recorded?.state === "pending" && publisher.findReview === undefined) {
    return refuse(`an earlier post to ${plan.ownerRepo}#${plan.pr} at ${plan.commitId} has an unknown outcome and this publisher cannot list reviews`, {});
  }
  // see skills/mstar-audit/references/pr-review.md (Replay) — with no completed
  // local record the forge is the authority, whether the receipt is missing or
  // pending: only its own answer may prove the publication absent.
  if (publisher.findReview !== undefined) {
    // see skills/mstar-audit/references/pr-review.md (Replay) — a scan that cannot
    // run proves nothing, and nothing is not absence: it refuses, so a duplicate
    // publication is never the price of an unreadable forge.
    let existing: Awaited<ReturnType<NonNullable<ReviewPublisher["findReview"]>>>;
    try { existing = await publisher.findReview({ host: plan.host, owner, repo, pr: plan.pr, commitId: plan.commitId, marker }, context); } catch (error) {
      return refuse(`cannot read the reviews of ${plan.ownerRepo}#${plan.pr}: ${error instanceof Error ? error.message : String(error)}`, { cause: "unknown-outcome" });
    }
    if (!existing.ok) return refuse(`cannot prove whether this review was already published on ${plan.ownerRepo}#${plan.pr}: ${existing.failure.detail}`, { cause: existing.failure.cause });
    if (existing.value !== undefined) {
      receipt.write("completed", existing.value.reviewUrl);
      return { outcome: "published", reviewUrl: existing.value.reviewUrl };
    }
  }
  return { outcome: "send" };
}

function reidentified(envelope: CommandEnvelope, command: ReviewCommand): CommandEnvelope {
  if (envelope.status === "ok") return envelope;
  const legacy = "pr.review.post";
  const code = envelope.code.startsWith(`${legacy}.`) ? `${command.id}${envelope.code.slice(legacy.length)}` : envelope.code;
  const recovery = `GitHub authentication and access to the requested pull request must be valid. Run ${command.cli} --pr <number> --body-file <review-file>.`;
  return { ...envelope, command: command.id, code, details: { ...envelope.details, recovery } };
}

async function execute(verb: Verb, input: Input, context: InvocationContext, command: ReviewCommand): Promise<CommandEnvelope> {
  const { id } = command;
  try {
    if (verb === "tally") {
      // see skills/mstar-audit/references/pr-review.md — The findings payload is what the verdict is computed FROM, so a
      // relative path read out of the HOST's checkout would settle a review of
      // the wrong run: the same rule the sibling verbs apply. This fault joins
      // the collection phase below instead of returning early, so the same
      // refusal also reports the run facts the caller left out.
      const unnamedFindings = launchDirectoryDiagnostics(context, {
        fields: [{ field: "findings", subject: "the findings file", value: input.findings }],
      });
 // One collection phase for every tally input: the findings payload, the
 // four run facts and the three counts all append diagnostics, and a single
 // refusal carries all of them, so one call reports every invalid field
 // instead of costing the caller a second rerun (packages/cli/AGENTS.md
 // § Aggregated validation). The run facts feed the derivation in
 // `resolvePrReviewSettlement`; nothing about elapsed time is an input, so a
 // run past its tier clock with complete coverage still settles.
      const diagnostics: RefusalDiagnostic[] = [...(unnamedFindings?.diagnostics ?? [])];
      const allowed: readonly string[] = MERGE_CLASSES;
      let findings: { mergeClass: MergeClass }[] = [];
      const file = input.findings === undefined || input.findings === "" ? undefined : abs(context.cwd, input.findings);
      if (file === undefined || unnamedFindings !== undefined) {
        // see skills/mstar-audit/references/pr-review.md — An unnamed connection has no directory to read the payload from: its
        // own diagnostic says why, and reading it would judge the HOST checkout.
        // `--findings` is required at admission, so a direct call gets the same
        // answer from this collection phase.
        if (file === undefined && unnamedFindings === undefined) diagnostics.push({ path: "findings", code: "required", message: "--findings is required", expected: "present", received: "undefined" });
      } else if (!existsSync(file)) {
        diagnostics.push({ path: "findings", code: "invalid", message: `findings file not found: ${file}` });
      } else {
        // see skills/mstar-audit/references/pr-review.md — An unparseable file is the same caller-correctable class as the
        // other findings faults (usage, exit 2), so it joins the collection
        // phase instead of aborting it: there is no payload to validate
        // further, but the flags and counts still report their own faults in
        // the same refusal. The parser's own text is withheld because it
        // echoes the file's bytes back.
        let parsed: unknown;
        let unparseable = false;
        try {
          parsed = JSON.parse(readFileSync(file, "utf8"));
        } catch {
          unparseable = true;
          diagnostics.push({ path: "findings", code: "invalid", message: "findings file must contain valid JSON" });
        }
        if (!unparseable && !Array.isArray(parsed)) {
          diagnostics.push({ path: "findings", code: "invalid", message: "findings file must be a JSON array of {mergeClass} objects" });
        } else if (!unparseable) {
          findings = (parsed as unknown[]).flatMap((row, index) => {
            const mergeClass = row && typeof row === "object" && !Array.isArray(row) ? (row as Record<string, unknown>).mergeClass : undefined;
            if (typeof mergeClass !== "string" || !allowed.includes(mergeClass)) {
              diagnostics.push({ path: "findings", code: "invalid", message: `findings[${index}].mergeClass must be one of ${allowed.join(" | ")}` });
              return [];
            }
            return [{ mergeClass: mergeClass as MergeClass }];
          });
        }
      }
      if (input.stopped !== undefined && (input.stopped.trim() === "" || /[\r\n]/.test(input.stopped))) {
        diagnostics.push({ path: "stopped", code: "invalid", message: "--stopped must be a single line of non-blank text" });
      }
      // see skills/mstar-audit/references/pr-review.md — The three coverage/basis facts are required: an omitted one is
      // reported as `required`, never defaulted, so a run that does not state
      // its coverage cannot settle (the engine refuses the same omission).
      const missing = (flag: string, path: string) => {
        diagnostics.push({ path, code: "required", message: `${flag} is required`, expected: "present", received: "undefined" });
      };
      const domains = (raw: string | undefined, path: "requiredDomains" | "openedDomains", flag: string): readonly string[] => {
        if (raw === undefined) {
          missing(flag, path);
          return [];
        }
        // see skills/mstar-audit/references/pr-review.md — An explicitly empty value is the empty list (a legal "nothing
        // opened"); a partly blank list stays a fault.
        if (raw.trim() === "") return [];
        const entries = raw.split(",").map((entry) => entry.trim());
        if (entries.some((entry) => entry === "" || /[\r\n]/.test(entry))) {
          diagnostics.push({ path, code: "invalid", message: `${flag} must be a comma-separated list of single-line non-blank entries` });
          return [];
        }
        return entries;
      };
      const requiredDomains = domains(input.requiredDomains, "requiredDomains", "--required-domains");
      // see skills/mstar-audit/references/pr-review.md — One field, one diagnostic: only an explicitly empty value (no parse
      // fault reported) asks for the "at least one" repair; a malformed list
      // already reports its own fault and must not claim nothing was given.
      if (input.requiredDomains !== undefined && input.requiredDomains.trim() === "") {
        diagnostics.push({ path: "requiredDomains", code: "invalid", message: "--required-domains must name at least one domain" });
      }
      const openedDomains = domains(input.openedDomains, "openedDomains", "--opened-domains");
      if (input.diffBasis === undefined) missing("--diff-basis", "diffBasis");
      else if (input.diffBasis !== "readable" && input.diffBasis !== "unreadable") {
        diagnostics.push({ path: "diffBasis", code: "invalid", message: "--diff-basis must be readable or unreadable" });
      }
      const count = (raw: string | undefined, label: string, path: string) => {
        if (raw === undefined) return 0;
        if (!/^\d+$/.test(raw) || Number(raw) > 50) {
          diagnostics.push({ path, code: "invalid", message: `${label} must be a non-negative integer no greater than 50` });
          return 0;
        }
        return Number(raw);
      };
      // see skills/mstar-audit/references/pr-review.md — A seat's declared truncated coverage widens the derived scope of a
      // stopped/missing run; each entry must be reportable as one scope line.
      const partialScope = (input.partialScope ?? []).flatMap((entry) => {
        if (entry.trim() === "" || /[\r\n]/.test(entry)) {
          diagnostics.push({ path: "partialScope", code: "invalid", message: "--partial-scope entries must be single lines of non-blank text" });
          return [];
        }
        return [entry];
      });
      const unmetAcUnsafe = count(input.unmetAcUnsafe, "--unmet-ac-unsafe", "unmetAcUnsafe");
      const unmetAcSafe = count(input.unmetAcSafe, "--unmet-ac-safe", "unmetAcSafe");
      // see skills/mstar-audit/references/pr-review.md — A leftover AC's surface decides its bucket: tests/docs land in
      // may_fix, which never selects a verdict (pr-review.md § Linked-issue
      // hygiene). Only implementation ACs carry the unsafe/safe split.
      const unmetAcTests = count(input.unmetAcTests, "--unmet-ac-tests", "unmetAcTests");
      const unmetAcDocs = count(input.unmetAcDocs, "--unmet-ac-docs", "unmetAcDocs");
      if (diagnostics.length > 0) throw new UsageError(diagnostics[0]!.message, diagnostics, unnamedFindings?.recovery);
      // see skills/mstar-audit/references/pr-review.md — The trigger list lives in the engine (one implementation): the CLI
      // only reports the run's facts, and the derived cause/scope travels in
      // the unchanged `incomplete` field of the tally envelope.
      const settlement = resolvePrReviewSettlement({
        ...(input.stopped === undefined ? {} : { stopped: input.stopped }),
        requiredDomains,
        openedDomains,
        diffBasisReadable: input.diffBasis === "readable",
        ...(partialScope.length === 0 ? {} : { partialSeatScopes: partialScope }),
      });
      const result = computePrTally({
        findings,
        unmetAc: [
          ...Array.from({ length: unmetAcUnsafe }, () => ({ unsafeToShip: true, surface: "implementation" as const })),
          ...Array.from({ length: unmetAcSafe }, () => ({ unsafeToShip: false, surface: "implementation" as const })),
          ...Array.from({ length: unmetAcTests }, () => ({ unsafeToShip: false, surface: "tests" as const })),
          ...Array.from({ length: unmetAcDocs }, () => ({ unsafeToShip: false, surface: "docs" as const })),
        ],
        ...(settlement.settled ? {} : { incomplete: settlement.incomplete }),
      });
      // see skills/mstar-audit/references/pr-review.md — Echo declared truncated scope on a settled run so nothing is dropped.
      return ok(id, settlement.settled && partialScope.length > 0 ? { ...result, declaredScopes: [...new Set(partialScope)] } : result);
    }
    if (verb === "report-path") {
      // see packages/cli/src/mcp/stdio.ts (ROOT_FREE_COMMANDS) — the path is
      // rooted at the review root, so a root the caller never named is the launch
      // directory: refuse it rather than answer about the HOST checkout.
      if (input.reviewsDir === undefined || !path.isAbsolute(input.reviewsDir)) {
        const unnamedRoot = launchDirectoryRefusal(id, context, { subject: "the review root this path resolves from" });
        if (unnamedRoot !== undefined) return unnamedRoot;
      }
      const stage = input.stage === undefined ? undefined : input.stage === "1" ? 1 : input.stage === "2" ? 2 : (() => { throw new UsageError("--stage must be 1 or 2"); })();
      if ((stage !== undefined) !== (input.slug !== undefined)) throw new UsageError("--stage and --slug go together");
      if (input.date !== undefined && !/^\d{4}-\d{2}-\d{2}$/.test(input.date)) throw new UsageError("--date must be YYYY-MM-DD");
      const reviewsDir = input.reviewsDir === undefined ? resolveReviewDir(context.cwd) : abs(context.cwd, input.reviewsDir);
      return ok(id, { path: prReviewReportPath({ reviewsDir, target: parseTarget(need(input.target, "--target")), ...(stage ? { stage } : {}), ...(input.slug ? { slug: input.slug } : {}), ...(input.date ? { date: input.date } : {}) }) });
    }
    if (verb === "validate-report") {
      // see skills/mstar-audit/references/pr-review.md — The report path is REQUIRED but may still be relative: on a connection
      // that declared no workspace a relative one resolves against the host's
      // checkout, so the verdict would describe a file the caller never named.
      const unnamedReport = launchDirectoryRefusal(id, context, {
        fields: [{ field: "reportFile", subject: "the report file", value: input.reportFile }],
      });
      if (unnamedReport !== undefined) return unnamedReport;
      const file = abs(context.cwd, need(input.reportFile, "report file"));
      if (!existsSync(file)) throw new Error(`report file not found: ${file}`);
      const result = validatePrReviewReport(readFileSync(file, "utf8"));
      return result.ok ? ok(id, result) : refusalEnvelope({ command: id, status: "refused", code: `${id}.invalid`, exitCode: 1, message: "PR-review report validation failed", details: { violations: result.violations } , recovery: "Correct each listed violation in the saved report. Run mstar review verify <report-file>."});
    }
    if (verb === "post") {
      // see skills/mstar-audit/references/pr-review.md — `gh` resolves the repository from the directory it runs in, so on a
      // connection that declared no workspace this call would resolve the HOST
      // checkout's repository and post a review to it. The subject is the
      // caller's repository, which only a declared workspace names.
      const unnamedRepository = launchDirectoryRefusal(id, context, { subject: "the repository this review is posted to" });
      if (unnamedRepository !== undefined) return unnamedRepository;
      if (!/^\d+$/.test(need(input.pr, "--pr")) || Number(input.pr) < 1) throw new UsageError("--pr requires a positive integer");
      if (input.replay !== undefined && input.replay !== "present" && input.replay !== "absent") throw new UsageError("--replay must be present or absent");
      // see packages/commands/src/families/pr-review.impl.ts (execute) — a head without
      // an answer changes nothing, so it is an incomplete request, not a hint.
      if (input.replay === undefined && input.replayHead !== undefined) throw new UsageError("--replay-head requires --replay present or absent");
      const providerId = input.provider ?? "github";
      const publisher = reviewPublisherFor(providerId);
      if (publisher === undefined) {
        const registered = registeredReviewPublisherIds();
        const recovery = input.findings !== undefined
          ? "If the provider id is a typo, rerun with a registered provider id (github): Run mstar pr review post --pr <n> --body-file <file> [--findings <file.json>] --provider <id>, keeping the original arguments and replacing only the provider id. A registered id may be selected only when it matches the target forge's provider. For a forge no registered adapter serves, post the review with the project's own tooling per skills/mstar-roles/references/project-manager/pr-delivery.md (posting adds no authorization step of its own); when no documented equivalent exists, STOP — never post by hand."
          : "If the provider id is a typo, rerun with a registered provider id (github): Run mstar pr review post --pr <n> --body-file <file> --provider <id>, keeping the original arguments and replacing only the provider id. A registered id may be selected only when it matches the target forge's provider. For a forge no registered adapter serves, post the review with the project's own tooling per skills/mstar-roles/references/project-manager/pr-delivery.md (posting adds no authorization step of its own); when no documented equivalent exists, STOP — never post by hand.";
        return refusalEnvelope({
          command: id, status: "refused", code: `${id}.unsupported-provider`, exitCode: 1,
          message: `pr-review posting provider ${providerId} is not registered`,
          details: { provider: providerId, registered },
          // see skills/mstar-roles/references/project-manager/pr-delivery.md
          // why: an id that names a different forge is not a typo to correct — a
          // registered publisher can only post to its own forge's PR, so the
          // recovery must route an unsupported forge to the documented
          // project-tooling path instead of naming a GitHub publisher for a GitLab MR.
          recovery,
        });
      }
      const bodyFile = abs(context.cwd, need(input.bodyFile, "--body-file"));
      if (!existsSync(bodyFile)) throw new Error(`body file not found: ${bodyFile}`);
      const body = readFileSync(bodyFile, "utf8");
      let comments: ReviewPostPlan["inlineComments"] = [];
      if (input.findings !== undefined) {
        const findingsFile = abs(context.cwd, input.findings);
        if (!existsSync(findingsFile)) throw new Error(`findings file not found: ${findingsFile}`);
        const parsed: unknown = JSON.parse(readFileSync(findingsFile, "utf8"));
        if (!Array.isArray(parsed)) throw new UsageError("--findings must be a JSON array");
        comments = parsed.flatMap((entry, index) => { const value = parseFinding(entry, index); return value ? [value] : []; });
      }
      const resolved = await publisher.resolve({ pr: Number(input.pr) }, context);
      if (!resolved.ok) return reidentified(resolved.refusal, command);
      const { url, head, base } = resolved.value;
      const plan = planReviewPost({ url, headRefOid: head }, { body, comments });
      if (plan.pr !== Number(input.pr)) {
        return refusalEnvelope({ command: id, status: "refused", code: `${id}.wrong-target`, exitCode: 1, message: `resolved PR ${plan.pr} does not match requested PR ${input.pr}` , recovery: "Select the pull request matching the resolved review target. Run mstar pr review post --pr <number> --body-file <review.md>."});
      }
      // see skills/mstar-audit/references/pr-review.md (Replay) — the operator's
      // answer is evidence about ONE head commit: if the PR moved since that
      // inspection, the answer cannot complete a receipt for the new head.
      if (input.replay !== undefined && input.replayHead === undefined) {
        return addressedForPost(refusalEnvelope({
          command: id, status: "refused", code: `${id}.replay-head-missing`, exitCode: 1,
          message: `--replay must name the head it reconciled, and this PR resolves head ${plan.commitId}`,
          details: { pr: plan.pr, currentHead: plan.commitId },
          recovery: "Name the inspected head and the same answer: mstar pr review post --pr <number> --body-file <review.md> --provider <id> --findings <file.json> --replay-head <sha> --replay <present|absent>. Omit --findings when the publication has none.",
        }), command, { provider: providerId, findings: input.findings, bodyFile: input.bodyFile });
      }
      if (input.replay !== undefined && input.replayHead !== plan.commitId) {
        return addressedForPost(refusalEnvelope({
          command: id, status: "refused", code: `${id}.replay-head-mismatch`, exitCode: 1,
          message: `--replay applies to head ${input.replayHead ?? "(none given)"}, but this PR now resolves head ${plan.commitId}`,
          details: { pr: plan.pr, inspHead: input.replayHead ?? null, currentHead: plan.commitId },
          recovery: "Inspect the reviews of the current head, then rerun with its commit, the same answer and the original provider and findings: mstar pr review post --pr <number> --body-file <review.md> --provider <id> --findings <file.json> --replay-head <sha> --replay <present|absent>. Omit --findings when the publication has none.",
        }), command, { provider: providerId, findings: input.findings, bodyFile: input.bodyFile });
      }
      const [owner = "", repo = ""] = plan.ownerRepo.split("/", 2);
      // see skills/mstar-audit/references/pr-review.md
      // why: GitHub accepts `start_line` + `line` only when both ends sit in
      // one diff hunk, so an unverifiable range would 422-fold the whole review
      // (suggestion included). Verify against the SAME head the POST names as
      // commit_id, never the moving current head; a missing base or unavailable
      // compare diff proves no range, so only the unverified ranges fold and
      // every single line still posts inline.
      let inline = plan.inlineComments;
      let folded: ReviewPostPlan["inlineComments"] = [];
      if (inline.some((comment) => comment.start_line !== undefined)) {
        let hunks: Map<string, Array<{ start: number; end: number }>> | undefined;
        if (/^[0-9a-f]{7,40}$/.test(base)) {
          const diff = await publisher.diff({ host: plan.host, owner, repo, base, head: plan.commitId }, context);
          if (diff.ok) hunks = rightSideHunks(diff.value);
        }
        folded = inline.filter((comment) => !rangeFitsHunk(hunks, comment));
        inline = inline.filter((comment) => rangeFitsHunk(hunks, comment));
      }
      // see skills/mstar-audit/references/pr-review.md (Replay) — publication
      // identity is the head commit plus this payload's own digest, carried in a
      // body marker: the same inputs name the same publication under either
      // command spelling. A local receipt records the attempt; a completed
      // receipt answers a replay without touching the forge, and a receipt left
      // pending by an unknown outcome is reconciled against the forge before any
      // second review could be sent.
      const marker = `<!-- mstar-review:${plan.commitId}:${createHash("sha256").update(JSON.stringify({ body: plan.body, comments: plan.inlineComments })).digest("hex").slice(0, 32)} -->`;
      const publishedBody = `${plan.body.trimEnd()}\n\n${marker}`;
      const receipt = publicationReceipt(context, { provider: providerId, host: plan.host, ownerRepo: plan.ownerRepo, pr: plan.pr, commitId: plan.commitId, marker });
      const publication = await resolvePublicationState({
        recorded: receipt.read(), replay: input.replay, publisher, command, plan, owner, repo, marker, context, receipt,
        provider: providerId, findings: input.findings, bodyFile: input.bodyFile,
      });
      if (publication.outcome === "refused") return publication.envelope;
      if (publication.outcome === "published") {
        return ok(id, { posted: false, replay: true, comments: "present", review_url: publication.reviewUrl || "(recorded review)" });
      }
      // see skills/mstar-audit/references/pr-review.md (Replay) — a review names
      // the head it inspected, so a head that moved while the plan formed is a
      // stale publication; refuse before any receipt or POST exists.
      const currentResolved = await publisher.resolve({ pr: Number(input.pr) }, context);
      if (!currentResolved.ok) return reidentified(currentResolved.refusal, command);
      const currentHead = currentResolved.value.head;
      if (currentHead !== plan.commitId) {
        return addressedForPost(refusalEnvelope({
          command: id, status: "refused", code: `${id}.head-advanced`, exitCode: 1,
          message: `PR ${plan.pr} head advanced from ${plan.commitId} to ${currentHead}; review was not posted`,
          details: { pr: plan.pr, inspHead: plan.commitId, currentHead },
          recovery: "Inspect the current head, then rerun with the same provider and findings: mstar pr review post --pr <number> --body-file <review.md> --provider <id> --findings <file.json>. Omit --findings when the publication has none.",
        }), command, { provider: providerId, findings: input.findings, bodyFile: input.bodyFile });
      }
      receipt.write("pending", "");
      // see skills/mstar-audit/references/pr-review.md
      // The 422 fold-retry is a decision about what to send, so it stays here:
      // the publisher only ever sees a complete review payload.
      const send = (kept: ReviewPostPlan["inlineComments"], dropped: ReviewPostPlan["inlineComments"]) => publisher.postReview(
        { host: plan.host, owner, repo, pr: plan.pr, commitId: plan.commitId, body: dropped.length ? foldComments(publishedBody, dropped) : publishedBody, comments: kept },
        context,
      );
      let response = await send(inline, folded);
      // see skills/mstar-audit/references/pr-review.md
      // why: only the publisher's definite rejection with a 422 status proves
      // the review was not created. An unknown outcome must never be retried,
      // even when its text mentions 422, because a review may already exist.
      if (!response.ok && response.failure.cause === "rejected" && response.failure.status === 422 && inline.length) response = await send([], [...folded, ...inline]);
      if (!response.ok) {
        const postFailure: ReviewPostFailure = response.failure;
        // see skills/mstar-audit/references/pr-review.md — a definite rejection
        // proves no review was created, so its receipt is cleared; an unknown
        // outcome keeps the pending receipt that the next invocation reconciles.
        if (postFailure.cause === "rejected") receipt.remove();
        if (postFailure.cause === "unknown-outcome") {
          return {
            version: 1, command: id, status: "error", code: `${id}.unknown-outcome`, exitCode: 1,
            message: `GitHub review post outcome is unknown; inspect PR ${plan.pr} before retrying: ${postFailure.detail}`,
            details: { outcome: "unknown", pr: plan.pr, commitId: postFailure.commitId },
          };
        }
        // see skills/mstar-audit/references/pr-review.md
        // why: a definite rejection proves the review was NOT created, so the
        // caller may correct the payload and post again; an auth-flavoured
        // recovery here would misname a payload rejection.
        if (postFailure.cause === "rejected") {
          return addressedForPost(refusalEnvelope({ command: id, status: "refused", code: `${id}.rejected`, exitCode: 1, message: postFailure.detail,
            details: { status: postFailure.status, pr: plan.pr, commitId: plan.commitId },
            recovery: "The forge rejected this review request and no review was created. Correct the request or its access, then rerun. Run mstar pr review post --pr <number> --body-file <review.md>." }), command, { provider: providerId, findings: input.findings, bodyFile: input.bodyFile });
        }
        return addressedForPost(refusalEnvelope({ command: id, status: "refused", code: `${id}.${postFailure.cause}`, exitCode: 1, message: postFailure.detail,
          recovery: "GitHub authentication and access to the requested pull request must be valid. Run mstar pr review post --pr <number> --body-file <review.md>." }), command, { provider: providerId, findings: input.findings, bodyFile: input.bodyFile });
      }
      receipt.write("completed", response.value.reviewUrl);
      return ok(id, { posted: true, comments: "posted", review_url: response.value.reviewUrl || "(gh response)" });
    }
    if (verb === "worktree-cleanup") {
      // see skills/mstar-audit/references/pr-review.md — This action DELETES the worktree and branch the setup sidecar records,
      // so a relative path taken from an undeclared workspace would aim it at
      // the HOST's checkout: the caller must name the directory.
      const unnamedWorktree = launchDirectoryRefusal(id, context, {
        fields: [{ field: "worktreePath", subject: "the review worktree to remove", value: input.worktreePath }],
      });
      if (unnamedWorktree !== undefined) return unnamedWorktree;
      const worktreePath = path.resolve(abs(context.cwd, need(input.worktreePath, "--path")));
      const sidecarPath = path.join(path.dirname(worktreePath), `.${path.basename(worktreePath)}.prreview.json`);
      if (!existsSync(sidecarPath)) throw new Error(`no setup sidecar found at ${sidecarPath} - run review prepare first`);
      const sidecar = JSON.parse(readFileSync(sidecarPath, "utf8")) as { reviewBranch?: string; repoRoot?: string; reportSaved?: boolean; diffFileDev?: number; diffFileIno?: string; diffFileMtimeMs?: number };
      const branch = sidecar.reviewBranch ?? "";
      if (branch === "" ? input.branch !== "" : input.branch !== branch) throw new Error(`--branch does not match the recorded review branch ${JSON.stringify(branch)} - refusing to delete a foreign branch`);
      if (input.reportSaved !== true && sidecar.reportSaved !== true) throw new Error("refusing cleanup: the local report is not saved yet - save it first or pass --report-saved");
      const gitRoot = typeof sidecar.repoRoot === "string" && sidecar.repoRoot !== "" ? sidecar.repoRoot : path.dirname(worktreePath);
      if (existsSync(worktreePath)) { const removed = await spawn(context, ["git", "worktree", "remove", worktreePath], gitRoot); if (removed.exitCode !== 0 || removed.signal !== null) throw new Error(removed.stderr || "git worktree remove failed"); }
      const pruned = await spawn(context, ["git", "worktree", "prune"], gitRoot); if (pruned.exitCode !== 0 || pruned.signal !== null) throw new Error(pruned.stderr || "git worktree prune failed");
      if (branch) {
        const branchCheck = await spawn(context, ["git", "rev-parse", "--verify", "--quiet", `refs/heads/${branch}`], gitRoot);
        if (branchCheck.exitCode !== 0 || branchCheck.signal !== null) throw new Error(`recorded review branch ${branch} no longer resolves - refusing ambiguous cleanup`);
        const deleted = await spawn(context, ["git", "branch", "-D", branch], gitRoot); if (deleted.exitCode !== 0 || deleted.signal !== null) throw new Error(deleted.stderr || `failed to delete ${branch}`);
      }
      const diffPath = path.join(path.dirname(worktreePath), `.${path.basename(worktreePath)}.prreview.diff`);
      try {
        const fd = openSync(diffPath, "r");
        try {
          const st = fstatSync(fd);
          if (st.isFile() && typeof sidecar.diffFileIno === "string" && st.dev === sidecar.diffFileDev && String(st.ino) === sidecar.diffFileIno && st.mtimeMs === sidecar.diffFileMtimeMs && st.nlink === 1) {
            const tmp = `${diffPath}.cleanup.${process.pid}.${randomUUID()}`; renameSync(diffPath, tmp);
            const after = fstatSync(fd); const moved = lstatSync(tmp);
            if (moved.dev === after.dev && moved.ino === after.ino && after.nlink === 1 && moved.nlink === 1) unlinkSync(tmp);
            else { linkSync(tmp, diffPath); unlinkSync(tmp); }
          }
        } finally { closeSync(fd); }
      } catch { /* see skills/mstar-audit/references/pr-review.md — missing or unowned snapshots remain untouched */ }
      unlinkSync(sidecarPath);
      return ok(id, { removed: worktreePath, branch: branch || null });
    }
    if (verb === "size") {
      // see skills/mstar-audit/references/pr-review.md — The classified repository is the one `git` discovers from the invocation
      // directory, and this action publishes no field that names it: on a
      // connection that declared no workspace that is the HOST's checkout.
      const unnamedRepository = launchDirectoryRefusal(id, context, { subject: "the repository this size classifies" });
      if (unnamedRepository !== undefined) return unnamedRepository;
      const base = need(input.base, "--base"); const head = need(input.head, "--head");
      const rootResult = await spawn(context, ["git", "rev-parse", "--show-toplevel"]);
      if (rootResult.exitCode !== 0 || rootResult.signal !== null) throw new Error(rootResult.stderr || "not a git repository");
      const root = rootResult.stdout.trim();
      const diff = await spawn(context, ["git", "diff", `${base}...${head}`], root);
      const numstat = await spawn(context, ["git", "diff", "--numstat", `${base}...${head}`], root);
      if (diff.exitCode !== 0 || diff.signal !== null || numstat.exitCode !== 0 || numstat.signal !== null) throw new Error(diff.stderr || numstat.stderr || "git diff failed");
      const changedLines = numstat.stdout.split(/\r?\n/).reduce((sum, line) => { const match = /^(\d+)\t(\d+)\t/.exec(line); return sum + (match ? Number(match[1]) + Number(match[2]) : 0); }, 0);
      let largestTouchedFileTotal: number | undefined;
      if (input.largestFileTotal !== undefined) { if (!/^\d+$/.test(input.largestFileTotal)) throw new UsageError("--largest-file-total must be a non-negative integer"); largestTouchedFileTotal = Number(input.largestFileTotal); }
      else {
        const files = [...new Set([...diff.stdout.matchAll(/^\+\+\+ b\/(.+)$/gm)].map((match) => match[1]!))];
        for (const file of files) { const content = await spawn(context, ["git", "show", `${head}:${file}`], root); if (content.signal !== null) throw new Error(content.stderr || "git show failed"); const total = content.exitCode === 0 ? (content.stdout === "" ? 0 : content.stdout.split("\n").length) : 0; largestTouchedFileTotal = largestTouchedFileTotal === undefined ? total : Math.max(largestTouchedFileTotal, total); }
      }
      const sizing = prReviewSizing({ changedLines, ...(largestTouchedFileTotal !== undefined ? { largestTouchedFileTotal } : {}) });
      return ok(id, { ...sizing, tier: resolvePrReviewTier({ band: sizing.band }), changedLines });
    }
    if (verb === "seat-prompt") {
      if (input.stage !== "1" && input.stage !== "2") throw new UsageError("--stage must be 1 or 2");
      if (input.tier !== undefined && !["quick", "default", "deep"].includes(input.tier)) throw new UsageError("--tier must be quick | default | deep");
      if (input.remainingMinutes !== undefined && !/^-?\d+(?:\.\d+)?$/.test(input.remainingMinutes)) throw new UsageError("--remaining-minutes must be a number of minutes");
      // see skills/mstar-audit/references/pr-review.md — Both defaults are paths in the checkout: the worktree IS the invocation
      // directory, and the skill root is a repo-relative corpus. On a connection
      // that declared no workspace they would name the HOST's checkout in the
      // prompt, so they are required, absolute inputs instead. The folded-diff
      // path is optional (only a collect-folded seat uses it), so only a
      // RELATIVE value is refused: it too would name a host-checkout file.
      const unnamedSeatPaths = launchDirectoryRefusal(id, context, {
        fields: [
          { field: "worktree", subject: "the review worktree", value: input.worktree },
          { field: "skillRoot", subject: "the audit skill root", value: input.skillRoot },
          { field: "diffFile", subject: "the review diff file", value: input.diffFile, optional: true },
        ],
      });
      if (unnamedSeatPaths !== undefined) return unnamedSeatPaths;
      const skillRoot = abs(context.cwd, input.skillRoot ?? "skills/mstar-audit");
      return ok(id, { prompt: prReviewSeatPrompt({ stage: input.stage === "1" ? 1 : 2, domain: need(input.domain, "--domain"), seat: need(input.seat, "--seat"), skillRoot, worktreePath: path.resolve(input.worktree ?? context.cwd), reconFacts: input.recon ?? [], ...(input.security ? { securitySeat: true } : {}), ...(input.tier ? { tier: input.tier as "quick" | "default" | "deep" } : {}), ...(input.diffFile ? { diffFile: abs(context.cwd, input.diffFile) } : {}), ...(input.collectFolded ? { collectFolded: true } : {}), ...(input.remainingMinutes !== undefined ? { budgetRemainingMinutes: Number(input.remainingMinutes) } : {}) }) });
    }
    return ok(id, { budgets: PR_REVIEW_TIER_BUDGETS, nudgeCadence: PR_REVIEW_NUDGE_CADENCE });
  } catch (error) {
    // see packages/commands/src/families/family-refusal.ts (unexpectedThrowFailure)
    return !(error instanceof UsageError) && engineErrorFacts(error).code === undefined
      ? unexpectedThrowFailure(id, error, context)
      : failure(id, error);
  }
}


/**
 * The shared entry every published review id uses: parse the verb's own fields
 * and execute under the caller's command identity. `executePrReview` keeps the
 * `pr-review.*` ids; `review.verify` publishes `validate-report` under
 * `review verify` without a second implementation.
 */
export async function executeReviewVerb(verb: Verb, raw: unknown, context: InvocationContext, command: ReviewCommand): Promise<CommandEnvelope> {
  ensurePrDefaults();
  const contract = contracts[verb];
  const fields = [...contract.args.map(({ key }) => key), ...contract.options.map(({ key }) => key)];
  const parsed = inputSchema.pick(Object.fromEntries(fields.map((field) => [field, true])) as never).safeParse(raw);
  if (parsed.success) return execute(verb, parsed.data, context, command);
  return refusalEnvelope({
    command: command.id, status: "usage", code: "command.invalid-input", exitCode: 2,
    message: "Invalid input.",
    diagnostics: decodeInputDiagnostics(parsed.error, raw),
  });
}

/** Execute an already-parsed review action under a caller-supplied command identity. */
export async function runReviewVerb(verb: Verb, input: Input, context: InvocationContext, command: ReviewCommand): Promise<CommandEnvelope> {
  ensurePrDefaults();
  return execute(verb, input, context, command);
}

export async function executePrReview(verb: Verb, raw: unknown, context: InvocationContext): Promise<CommandEnvelope> {
  return executeReviewVerb(verb, raw, context, { id: idFor(verb), cli: `mstar pr-review ${verb}` });
}
