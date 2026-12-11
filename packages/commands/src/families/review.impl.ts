import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { randomUUID } from "node:crypto";
import path from "node:path";
import { z } from "zod";
import { resolveReviewDir, resolveReviewRunDir, reviewToday } from "@mstar-harness/engine/kernel";
import { refusalEnvelope, type RefusalDiagnostic } from "../envelope.js";
import { decodeInputDiagnostics } from "../input-diagnostics.js";
import { resolveCliPath } from "../host-health.js";
import { launchDirectoryRefusal } from "./launch-workspace.js";
import { prepareReviewMaterials } from "./process.js";
import { runReviewVerb } from "./pr-review.impl.js";
import type { ReviewCommand } from "./pr-review.js";
import type { CommandEnvelope, InvocationContext } from "../types.js";
import { prepareInput, processVerbFor, reviewActionInput, runInput } from "./review.js";

/**
 * see skills/mstar-audit/references/pr-review.md
 * The execution half of the review-process family. `review run` is the only
 * writer of the run record; process actions share their `pr-review.*` sibling's
 * implementation under this family's own ids.
 */

const RUN: ReviewCommand = { id: "review.run", cli: "mstar review run" };
const PREPARE: ReviewCommand = { id: "review.prepare", cli: "mstar review prepare" };

/** see packages/commands/src/envelope.ts — one refusal that names the field the caller must correct. */
function usage(command: ReviewCommand, message: string, diagnostics?: readonly RefusalDiagnostic[]): CommandEnvelope<never> {
  return refusalEnvelope({
    command: command.id, status: "usage", code: "command.invalid-input", exitCode: 2,
    message, ...(diagnostics === undefined ? {} : { diagnostics }),
  });
}

/** see skills/mstar-audit/references/pr-review.md — the materials a run owns: preparation's handle, or the caller's diff. */
type PreparedMaterials = Readonly<{
  reviewBranch: string | null;
  worktreePath: string;
  base: string | null;
  mergeBase: string | null;
  diffCmd: string;
  diffFile: string | null;
}>;

type RunRecord = Readonly<{
  version: 1;
  target: string;
  runDir: string;
  reviewsDir: string;
  date: string;
  tier: "quick" | "default" | "deep" | null;
  createdAt: string;
  diffFile: string | null;
  prepared: PreparedMaterials | null;
  base: string | null;
  head: string | null;
}>;

type RunTarget =
  | Readonly<{ kind: "pr"; n: number }>
  | Readonly<{ kind: "branch"; ref: string; slug: string }>
  | Readonly<{ kind: "diff"; base: string; head: string }>;

const SAFE_COMPONENT = /[^A-Za-z0-9._-]+/g;

/** see packages/engine/src/kernel/path.ts — the run-directory naming contract requires a safe path component. */
function branchSlug(ref: string, command: ReviewCommand): string {
  const slug = ref.replace(SAFE_COMPONENT, "-").replace(/^-+|-+$/g, "");
  if (slug === "" || slug === "." || slug === "..") throw new UsageRefusal(command, `--target branch:${ref} has no usable directory slug; rename the ref or select another target`);
  return slug;
}

class UsageRefusal extends Error {
  constructor(readonly command: ReviewCommand, message: string) { super(message); }
}

/** see skills/mstar-audit/references/pr-review.md — the run target grammar. */
function parseRunTarget(raw: string, command: ReviewCommand): RunTarget {
  if (raw.startsWith("pr:")) {
    const value = raw.slice(3);
    if (!/^\d+$/.test(value) || Number(value) < 1) throw new UsageRefusal(command, `invalid --target ${JSON.stringify(raw)}; pr requires a positive integer`);
    return { kind: "pr", n: Number(value) };
  }
  if (raw.startsWith("branch:")) {
    const ref = raw.slice(7);
    if (ref === "") throw new UsageRefusal(command, `invalid --target ${JSON.stringify(raw)}; branch requires a non-empty ref`);
    return { kind: "branch", ref, slug: branchSlug(ref, command) };
  }
  if (raw.startsWith("diff:")) {
    const range = raw.slice(5);
    const at = range.indexOf("..");
    if (at < 1 || at + 2 >= range.length) throw new UsageRefusal(command, `invalid --target ${JSON.stringify(raw)}; diff requires <base>..<head>`);
    return { kind: "diff", base: range.slice(0, at), head: range.slice(at + 2) };
  }
  throw new UsageRefusal(command, `invalid --target ${JSON.stringify(raw)}; expected pr:<n> | branch:<ref> | diff:<base>..<head>`);
}

/** see packages/engine/src/kernel/path.ts — the run directory name carries the review date. */
function runDate(input: zRunInput, command: ReviewCommand): string | undefined {
  if (input.date === undefined) return undefined;
  if (!/^\d{4}-\d{2}-\d{2}$/.test(input.date)) throw new UsageRefusal(command, "--date must be YYYY-MM-DD");
  return input.date;
}

type zRunInput = Readonly<z.infer<typeof runInput>>;

async function gitHeadSha(context: InvocationContext, ref: string): Promise<string | undefined> {
  const result = await context.effects.spawn({
    argv: ["git", "rev-parse", "--verify", "--quiet", `${ref}^{commit}`],
    cwd: context.cwd,
    env: Object.fromEntries(Object.entries(process.env).filter((entry): entry is [string, string] => entry[1] !== undefined)),
    signal: context.signal,
  });
  return result.exitCode === 0 && result.signal === null ? result.stdout.trim() || undefined : undefined;
}

/** see packages/engine/src/domains/review-qc/prreview.ts — the report-path target that names the same reviewed object. */
function reportTargetFor(record: RunRecord): string {
  const target = parseRunTarget(record.target, RUN);
  if (target.kind === "pr") return `pr:${target.n}`;
  if (target.kind === "branch") return `branch:${target.slug}`;
  // see packages/commands/src/families/review.impl.ts (diffFacts) — the recorded
  // head is already the resolved commit, so the path names the same object even
  // after the source ref moves.
  return `diff:${record.head ?? target.head}`;
}

/** see docs/adr/proposed/architecture/2026-12-10-object-first-command-surface.md — a reader sees the previous or the next record, never a partial one. */
function writeRecord(recordPath: string, record: RunRecord): void {
  mkdirSync(path.dirname(recordPath), { recursive: true });
  const tmp = `${recordPath}.${process.pid}.${randomUUID()}.tmp`;
  writeFileSync(tmp, JSON.stringify(record, null, 2), { flag: "wx" });
  renameSync(tmp, recordPath);
}

/**
 * see docs/adr/proposed/architecture/2026-12-10-object-first-command-surface.md —
 * a run record this command cannot consume. The recovery names the one
 * operation that repairs it (remove the record and rerun), because rerunning
 * the same target alone would read the same file again.
 */
class RecordRefusal extends Error {
  constructor(readonly code: string, message: string) { super(message); }
}

function readRecord(recordPath: string, command: ReviewCommand): RunRecord {
  let parsed: unknown;
  try {
    parsed = JSON.parse(readFileSync(recordPath, "utf8"));
  } catch {
    throw new RecordRefusal("review.run.record-unreadable", `the review run record ${recordPath} is not readable JSON`);
  }
  const valid = parsed !== null && typeof parsed === "object"
    && "version" in parsed && parsed.version === 1
    && "target" in parsed && typeof parsed.target === "string"
    && "runDir" in parsed && typeof parsed.runDir === "string"
    && "prepared" in parsed
    && "diffFile" in parsed
    && "base" in parsed
    && "head" in parsed;
  if (!valid) throw new RecordRefusal("review.run.record-invalid", `the review run record ${recordPath} is not a version 1 review run record`);
  // see docs/adr/proposed/architecture/2026-12-10-object-first-command-surface.md — the shape
  // was checked above field by field; the record holds no caller input beyond the target.
  const record = parsed as RunRecord & { reviewsDir?: unknown; date?: unknown };
  // see packages/engine/src/kernel/path.ts (resolveReviewRunDir) — the run
  // directory itself carries both facts (`<reviewsDir>/<date>-<target>`), so a
  // record written before they were stored still names the same run.
  const date = typeof record.date === "string" ? record.date : /^(\d{4}-\d{2}-\d{2})-/.exec(path.basename(record.runDir))?.[1];
  if (date === undefined) throw new RecordRefusal("review.run.record-invalid", `the review run record ${recordPath} names no review date`);
  return { ...record, reviewsDir: typeof record.reviewsDir === "string" ? record.reviewsDir : path.dirname(record.runDir), date };
}

function handle(record: RunRecord, recordPath: string): Record<string, unknown> {
  return {
    runDir: record.runDir,
    record: recordPath,
    target: record.target,
    reviewsDir: record.reviewsDir,
    date: record.date,
    tier: record.tier,
    diffFile: record.diffFile,
    prepared: record.prepared,
    status: record.prepared === null ? "ready" : "prepared",
  };
}

/** see docs/specs/architecture/agent-navigation.md — the lawful continuations of a recorded run, most-direct first. */
function nextFor(record: RunRecord): string[][] {
  // see docs/specs/architecture/agent-navigation.md — every entry is a runnable
  // command line: the CLI prefix is spelled out, and the report path carries the
  // root and date that select THIS run's directory.
  const next: string[][] = [];
  if (record.base !== null && record.head !== null) next.push(["mstar", "review", "size", "--base", record.base, "--head", record.head]);
  next.push(["mstar", "review", "report-path", "--target", reportTargetFor(record), "--reviews-dir", record.reviewsDir, "--date", record.date]);
  next.push(["mstar", "review", "budget"]);
  return next;
}

function ok(command: ReviewCommand, record: RunRecord, recordPath: string): CommandEnvelope {
  return { version: 1, command: command.id, status: "ok", code: `${command.id}.ok`, exitCode: 0, data: handle(record, recordPath), next: nextFor(record) };
}

/** see packages/commands/src/families/process.ts (setupReviewWorktree) — narrow preparation's ok data into the recorded handle. */
function preparedMaterials(envelope: CommandEnvelope, command: ReviewCommand): PreparedMaterials {
  const data = envelope.status === "ok" ? envelope.data : undefined;
  if (data === null || typeof data !== "object") throw new UsageRefusal(command, "review prepare returned no material handle");
  const value = data as Record<string, unknown>;
  if (typeof value.worktreePath !== "string") throw new UsageRefusal(command, "review prepare returned no worktree handle");
  return {
    reviewBranch: typeof value.reviewBranch === "string" ? value.reviewBranch : null,
    worktreePath: value.worktreePath,
    base: typeof value.base === "string" ? value.base : null,
    mergeBase: typeof value.mergeBase === "string" ? value.mergeBase : null,
    diffCmd: typeof value.diffCmd === "string" ? value.diffCmd : "",
    diffFile: typeof value.diffFile === "string" ? value.diffFile : null,
  };
}

/** see packages/commands/src/families/process.ts (prepareReviewMaterials) — prepare a pr/branch target once. */
async function prepareOnce(target: RunTarget, context: InvocationContext, command: ReviewCommand, targetPath?: string): Promise<PreparedMaterials> {
  const mode = target.kind === "pr" ? { pr: String(target.n) } : target.kind === "branch" ? { branch: target.ref } : undefined;
  const input = mode === undefined ? undefined : { ...mode, ...(targetPath === undefined ? {} : { targetPath }) };
  if (input === undefined) throw new UsageRefusal(command, "a diff target prepares no materials; pass --diff-file");
  const envelope = await prepareReviewMaterials(input, context, PREPARE);
  if (envelope.status !== "ok") throw new ComposedRefusal(envelope, command);
  return preparedMaterials(envelope, command);
}

/** see packages/commands/src/families/review.impl.ts (composed) — a preparation refusal re-addressed to the composing command. */
class ComposedRefusal extends Error {
  constructor(readonly envelope: CommandEnvelope, readonly command: ReviewCommand) { super("composed review preparation refused"); }
}

function composed(envelope: CommandEnvelope, command: ReviewCommand): CommandEnvelope {
  return envelope.status === "ok" ? envelope : { ...envelope, command: command.id };
}

/** see skills/mstar-audit/references/pr-review.md — a diff target records the resolved head commit, so a later ref move cannot retarget its materials. */
function diffFacts(target: Extract<RunTarget, { kind: "diff" }>, headSha: string): Pick<RunRecord, "base" | "head"> {
  return { base: target.base, head: headSha };
}

async function executeRun(raw: unknown, context: InvocationContext, command: ReviewCommand): Promise<CommandEnvelope> {
  const parsed = runInput.safeParse(raw);
  if (!parsed.success) return usage(command, "Invalid input.", decodeInputDiagnostics(parsed.error, raw));
  const input = parsed.data;
  const launch = launchDirectoryRefusal(command.id, context, { subject: "the review run" });
  if (launch !== undefined) return launch;
  try {
    const target = parseRunTarget(input.target, command);
    const date = runDate(input, command);
    const reviewsDir = input.reviewsDir === undefined ? resolveReviewDir(context.cwd) : resolveCliPath(input.reviewsDir, context.cwd);
    const headSha = target.kind === "diff" ? await gitHeadSha(context, target.head) : undefined;
    if (target.kind === "diff" && headSha === undefined) {
      return refusalEnvelope({
        command: command.id, status: "refused", code: "review.run.unresolved-head", exitCode: 1,
        message: `cannot resolve the diff target's head ${JSON.stringify(target.head)} to a commit`,
        details: { target: input.target },
        recovery: "Verify the head ref exists in this checkout, then rerun mstar review run --target <recorded-target> --diff-file <existing-diff-path>.",
      });
    }
    const spec = target.kind === "pr"
      ? { kind: "pr" as const, n: target.n }
      : target.kind === "branch"
        ? { kind: "branch" as const, slug: target.slug }
        : { kind: "diff" as const, headSha };
    // see packages/engine/src/kernel/path.ts (reviewToday) — the effective date is
    // fixed at creation so the recorded continuations select this run's directory
    // on any later day.
    const effectiveDate = date ?? reviewToday();
    const runDir = resolveReviewRunDir({ reviewsDir, date: effectiveDate, spec });
    const recordPath = path.join(runDir, "run.json");
    const existing = existsSync(recordPath) ? readRecord(recordPath, command) : undefined;
    // see skills/mstar-audit/references/pr-review.md — the tier is fixed at creation, so a later call states a different run.
    if (existing !== undefined && input.tier !== undefined && existing.tier !== input.tier) {
      return refusalEnvelope({
        command: command.id, status: "refused", code: "review.run.tier-mismatch", exitCode: 1,
        message: `run ${existing.runDir} recorded tier ${existing.tier ?? "(none)"}, not ${input.tier}`,
        details: { runDir: existing.runDir, record: recordPath, recordedTier: existing.tier, requestedTier: input.tier },
        recovery: existing.tier === null
          ? "Rerun the recorded review without a tier: mstar review run --target <recorded-target>."
          : "Rerun the recorded review with its recorded tier: mstar review run --target <recorded-target> --tier <recorded-tier>.",
      });
    }
    if (existing !== undefined && existing.target !== input.target) {
      return refusalEnvelope({
        command: command.id, status: "refused", code: "review.run.target-mismatch", exitCode: 1,
        message: `run directory ${existing.runDir} already records target ${existing.target}`,
        details: { runDir: existing.runDir, record: recordPath, recordedTarget: existing.target, requestedTarget: input.target },
        recovery: "Choose a distinct --date or --reviews-dir for the new target, or rerun the recorded one: mstar review run --target <recorded-target>.",
      });
    }
    if (existing !== undefined) {
      // see docs/adr/proposed/architecture/2026-12-10-object-first-command-surface.md — consume: the record owns the handle, so a rerun prepares nothing.
      if (existing.prepared !== null) {
        const missingWorktree = !existsSync(existing.prepared.worktreePath);
        const missingDiff = existing.prepared.diffFile !== null && !existsSync(existing.prepared.diffFile);
        if (!missingWorktree && !missingDiff) return ok(command, existing, recordPath);
        // see docs/adr/proposed/architecture/2026-12-10-object-first-command-surface.md — recreate missing materials exactly once.
        if (target.kind === "diff") throw new UsageRefusal(command, "a diff target prepares no materials; pass --diff-file");
        // see packages/commands/src/families/process.ts (setupReviewWorktree) — a fresh path keeps the recovery non-destructive, since preparation never overwrites an existing checkout.
        const prepared = await prepareOnce(target, context, command, `${existing.prepared.worktreePath}.recovered-${randomUUID().slice(0, 8)}`);
        const refreshed: RunRecord = { ...existing, prepared, base: prepared.base, head: target.kind === "pr" ? prepared.reviewBranch : `origin/${target.ref}` };
        writeRecord(recordPath, refreshed);
        return ok(command, refreshed, recordPath);
      }
      if (existing.diffFile !== null && existsSync(existing.diffFile)) return ok(command, existing, recordPath);
      const replacement = input.diffFile === undefined ? undefined : resolveCliPath(input.diffFile, context.cwd);
      if (replacement !== undefined && existsSync(replacement)) {
        const refreshed: RunRecord = { ...existing, diffFile: replacement };
        writeRecord(recordPath, refreshed);
        return ok(command, refreshed, recordPath);
      }
      return refusalEnvelope({
        command: command.id, status: "refused", code: "review.run.diff-file-missing", exitCode: 1,
        message: `the recorded diff file for ${existing.target} no longer exists`,
        details: { runDir: existing.runDir, record: recordPath, diffFile: existing.diffFile },
        recovery: "The prepared changeset must be supplied again: mstar review run --target <recorded-target> --diff-file <existing-diff-path>.",
      });
    }
    // see docs/adr/proposed/architecture/2026-12-10-object-first-command-surface.md — a pr/branch target prepares once, a diff target records the caller's file.
    let diffFile: string | null = null;
    if (target.kind === "diff") {
      if (input.diffFile === undefined) {
        return usage(command, "diffFile is required for a diff target", [{ path: "diffFile", code: "required", message: "--diff-file is required for a diff target", expected: "present", received: "undefined" }]);
      }
      diffFile = resolveCliPath(input.diffFile, context.cwd);
      if (!existsSync(diffFile)) {
        return refusalEnvelope({
          command: command.id, status: "refused", code: "review.run.diff-file-missing", exitCode: 1,
          message: `diff file not found: ${diffFile}`,
          details: { diffFile },
          recovery: "Write the prepared changeset, then rerun mstar review run --target <recorded-target> --diff-file <diff-path>.",
        });
      }
    }
    const prepared = target.kind === "diff" ? null : await prepareOnce(target, context, command);
    const facts = target.kind === "diff" ? diffFacts(target, headSha!) : {
      base: prepared!.base,
      head: target.kind === "pr" ? prepared!.reviewBranch : `origin/${target.ref}`,
      diffFile: null,
    };
    const record: RunRecord = {
      version: 1,
      target: input.target,
      runDir,
      reviewsDir,
      date: effectiveDate,
      tier: input.tier ?? null,
      createdAt: new Date().toISOString(),
      diffFile,
      prepared,
      ...facts,
    };
    writeRecord(recordPath, record);
    return ok(command, record, recordPath);
  } catch (error) {
    if (error instanceof UsageRefusal) return usage(command, error.message);
    if (error instanceof RecordRefusal) {
      return refusalEnvelope({
        command: command.id, status: "refused", code: error.code, exitCode: 1,
        message: error.message,
        recovery: "Inspect or remove the record file named in the message, then rerun mstar review run --target <recorded-target>.",
      });
    }
    if (error instanceof ComposedRefusal) return composed(error.envelope, command);
    throw error;
  }
}

async function executePrepare(raw: unknown, context: InvocationContext, command: ReviewCommand): Promise<CommandEnvelope> {
  const parsed = prepareInput.safeParse(raw);
  if (!parsed.success) return usage(command, "Invalid input.", decodeInputDiagnostics(parsed.error, raw));
  return prepareReviewMaterials(parsed.data, context, command);
}

/** see packages/commands/src/families/review.ts — one entry point for every review action. */
export async function executeReviewAction(action: string, raw: unknown, context: InvocationContext): Promise<CommandEnvelope> {
  const command: ReviewCommand = { id: `review.${action}`, cli: `mstar review ${action}` };
  if (action === "run") return executeRun(raw, context, command);
  if (action === "prepare") return executePrepare(raw, context, command);
  const verb = processVerbFor(action);
  const schema = reviewActionInput(action as never);
  const parsed = schema.safeParse(raw);
  if (verb === undefined) return usage(command, `unknown review action ${action}`);
  if (!parsed.success) return usage(command, "Invalid input.", decodeInputDiagnostics(parsed.error, raw));
  return runReviewVerb(verb, parsed.data, context, command);
}
