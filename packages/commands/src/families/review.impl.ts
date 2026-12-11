import { existsSync, mkdirSync, readFileSync, renameSync, rmSync, statSync, writeFileSync } from "node:fs";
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
  base: string;
  head: string;
  /** see packages/commands/src/families/review.impl.ts (pinRange) — the basis the saved changeset compared; a legacy record stores null. */
  mergeBase?: string | null;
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
  constructor(readonly code: string, message: string, readonly record: string, readonly details: Record<string, unknown> = {}) { super(message); }
}

function readRecord(recordPath: string): RunRecord {
  let parsed: unknown;
  try {
    parsed = JSON.parse(readFileSync(recordPath, "utf8"));
  } catch {
    throw new RecordRefusal("review.run.record-unreadable", `the review run record ${recordPath} is not readable JSON`, recordPath);
  }
  const valid = parsed !== null && typeof parsed === "object"
    && "version" in parsed && parsed.version === 1
    && "target" in parsed && typeof parsed.target === "string"
    && "runDir" in parsed && typeof parsed.runDir === "string"
    && "prepared" in parsed
    && "diffFile" in parsed
    && "base" in parsed
    && "head" in parsed;
  if (!valid) throw new RecordRefusal("review.run.record-invalid", `the review run record ${recordPath} is not a version 1 review run record`, recordPath);
  // see docs/adr/proposed/architecture/2026-12-10-object-first-command-surface.md — the shape
  // was checked above field by field; the record holds no caller input beyond the target.
  const record = parsed as RunRecord & { reviewsDir?: unknown; date?: unknown };
  // see packages/engine/src/kernel/path.ts (resolveReviewRunDir) — the run
  // directory itself carries both facts (`<reviewsDir>/<date>-<target>`), so a
  // record written before they were stored still names the same run.
  const date = typeof record.date === "string" ? record.date : /^(\d{4}-\d{2}-\d{2})-/.exec(path.basename(record.runDir))?.[1];
  if (date === undefined || !/^\d{4}-\d{2}-\d{2}$/.test(date)) throw new RecordRefusal("review.run.record-invalid", `the review run record ${recordPath} names no usable review date`, recordPath);
  const resolved: RunRecord = { ...record, reviewsDir: typeof record.reviewsDir === "string" ? record.reviewsDir : path.dirname(record.runDir), date };
  // see docs/adr/proposed/architecture/2026-12-10-object-first-command-surface.md — the
  // reader trusts only coordinates that select THIS run: the record's directory, its
  // parent root and the date its own name carries.
  // see packages/commands/src/families/review.impl.ts (executeRun) — the refused
  // record's own fields are NOT recovery coordinates: the caller merges the trusted
  // invocation target/root/date, so a corrupt root cannot point the retry elsewhere.
  const invalid = (reason: string): never => {
    throw new RecordRefusal("review.run.record-invalid", `the review run record ${recordPath} ${reason}`, recordPath);
  };
  if (path.dirname(record.runDir) !== resolved.reviewsDir) invalid("names a run root that does not contain it");
  if (path.dirname(path.resolve(recordPath)) !== path.resolve(record.runDir)) invalid("does not sit in the run directory it names");
  if (!path.basename(record.runDir).startsWith(`${date}-`)) invalid("names a run directory outside its recorded date");
  let mode: RunTarget;
  try { mode = parseRunTarget(record.target, RUN); } catch { return invalid("names no usable review target"); }
  if (typeof record.base !== "string" || record.base === "" || typeof record.head !== "string" || record.head === "") invalid("names no comparison range");
  if (mode.kind === "diff") {
    if (record.prepared !== null) invalid("records prepared material for a diff target");
    if (typeof record.diffFile !== "string") invalid("records no diff file for a diff target");
  } else {
    if (record.prepared === null || typeof record.prepared !== "object" || typeof (record.prepared as PreparedMaterials).worktreePath !== "string") invalid("records no prepared worktree for a pr or branch target");
    if (record.diffFile !== null) invalid("records a diff file for a pr or branch target");
  }
  return resolved;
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

/** see docs/adr/proposed/architecture/2026-12-10-object-first-command-surface.md — the record destination is proven before material is created. */
class StorageRefusal extends Error {
  constructor(message: string, readonly reviewsDir: string, readonly runDir: string) { super(message); }
}

function ensureRunStorage(reviewsDir: string, runDir: string): void {
  try {
    mkdirSync(reviewsDir, { recursive: true });
    mkdirSync(runDir, { recursive: true });
    if (!statSync(reviewsDir).isDirectory() || !statSync(runDir).isDirectory()) throw new Error(`${reviewsDir} is not a directory`);
    // see docs/adr/proposed/architecture/2026-12-10-object-first-command-surface.md —
    // an existing directory is not a writable one: reserve a record-sized write in
    // the run directory BEFORE any material exists, so a read-only archive fails here.
    const probe = path.join(runDir, `.record-probe-${process.pid}-${randomUUID()}`);
    writeFileSync(probe, "{}", { flag: "wx" });
    rmSync(probe, { force: true });
  } catch (error) {
    throw new StorageRefusal(error instanceof Error ? error.message : String(error), reviewsDir, runDir);
  }
}

const COMMIT_SHA = /^[0-9a-f]{7,64}$/i;

/** see skills/mstar-audit/references/pr-review.md — both sides must compare: an unrelated pair has no three-dot diff. */
async function rangeUsable(context: InvocationContext, cwd: string, base: string, head: string): Promise<boolean> {
  const result = await context.effects.spawn({
    argv: ["git", "merge-base", base, head], cwd,
    env: Object.fromEntries(Object.entries(process.env).filter((entry): entry is [string, string] => entry[1] !== undefined)),
    signal: context.signal,
  });
  return result.exitCode === 0 && result.signal === null && result.stdout.trim() !== "";
}

/** see packages/commands/src/families/review.impl.ts (pinRange) — the comparison basis a record must carry to be pinnable. */
async function mergeBaseOf(context: InvocationContext, cwd: string, base: string, head: string): Promise<string | null> {
  const result = await context.effects.spawn({
    argv: ["git", "merge-base", base, head], cwd,
    env: Object.fromEntries(Object.entries(process.env).filter((entry): entry is [string, string] => entry[1] !== undefined)),
    signal: context.signal,
  });
  return result.exitCode === 0 && result.signal === null ? result.stdout.trim() || null : null;
}

/**
 * see packages/commands/src/families/process.ts (setupReviewWorktree) — a record
 * written before ranges were pinned names symbolic refs. The saved material is the
 * authority: the prepared worktree's own HEAD and the merge base its diff snapshot
 * used, or the resolved endpoints of a caller-supplied changeset.
 */
async function pinRange(context: InvocationContext, record: RunRecord, options: { suppliedDiffFile: string | null }): Promise<RunRecord> {
  // see packages/commands/src/families/review.impl.ts (mergeBaseOf) — both ends are
  // already resolved commits, so the saved comparison cannot move.
  if (COMMIT_SHA.test(record.base) && COMMIT_SHA.test(record.head)) return record;
  const fail = (reason: string): never => {
    throw new RecordRefusal("review.run.record-invalid", `the review run record names a comparison that cannot be pinned: ${reason}`, path.join(record.runDir, "run.json"));
  };
  if (record.prepared !== null) {
    const inWorktree: InvocationContext = { ...context, cwd: record.prepared.worktreePath };
    const head = await gitHeadSha(inWorktree, "HEAD");
    const mergeBase = record.prepared.mergeBase !== null && COMMIT_SHA.test(record.prepared.mergeBase) ? record.prepared.mergeBase : null;
    const base = mergeBase ?? (record.prepared.base === null ? undefined : await gitHeadSha(inWorktree, record.prepared.base));
    if (head === undefined || base === undefined) fail(`${record.base}...${record.head} no longer resolves in its prepared worktree`);
    return { ...record, base: base!, head: head!, mergeBase };
  }
  const base = await gitHeadSha(context, record.base);
  const head = await gitHeadSha(context, record.head);
  if (base === undefined || head === undefined) fail(`${record.base}...${record.head} no longer resolves in this checkout`);
  // see skills/mstar-audit/references/pr-review.md — the saved changeset compared a
  // fixed merge base. Identity, not ancestry, is what a pin may rely on: a base that
  // fast-forwards to a commit still under head keeps the old two-dot diff clean while
  // silently narrowing the comparison.
  const basis = await context.effects.spawn({
    argv: ["git", "merge-base", base!, head!], cwd: context.cwd,
    env: Object.fromEntries(Object.entries(process.env).filter((entry): entry is [string, string] => entry[1] !== undefined)),
    signal: context.signal,
  });
  if (basis.exitCode !== 0 || basis.signal !== null) fail(`${record.base}...${record.head} has no common ancestor in this checkout`);
  const mergeBase = basis.stdout.trim();
  const recordedBasis = record.mergeBase ?? null;
  // see skills/mstar-audit/references/pr-review.md — a diff run's comparison IS its
  // saved changeset. Supplying that same file re-adopts it, so the run continues on
  // the basis it saved (the recorded merge base when one is known). Supplying a
  // different file would replace the comparison in place, which is a different
  // review: it is refused, and the caller either reuses this run or records a new one.
  const sameChangeset = options.suppliedDiffFile === null
    || (record.diffFile !== null && path.resolve(options.suppliedDiffFile) === path.resolve(record.diffFile));
  if (!sameChangeset) {
    throw new ComparisonRefusal("review.run.comparison-moved", `the supplied changeset ${options.suppliedDiffFile ?? "(none)"} would replace the saved ${record.diffFile ?? "(none)"}: this run's comparison is fixed`,
      { target: record.target, base: record.base, head: record.head, resolvedBase: base, resolvedHead: head, mergeBase, recordedMergeBase: recordedBasis, reviewsDir: record.reviewsDir, date: record.date, diffFile: record.diffFile, suppliedDiffFile: options.suppliedDiffFile });
  }
  // see skills/mstar-audit/references/pr-review.md — three-dot compares the merge base,
  // so a base tip that advanced without moving that base changed nothing. A record
  // written before the basis was stored proves its own basis from its saved material:
  // today's three-dot range reproduces the saved file only when the basis is the one
  // the snapshot used.
  let pinnedBasis = recordedBasis;
  if (pinnedBasis === null && record.diffFile !== null && existsSync(record.diffFile)) {
    const proof = await context.effects.spawn({
      argv: ["git", "diff", `${base}...${head}`], cwd: context.cwd,
      env: Object.fromEntries(Object.entries(process.env).filter((entry): entry is [string, string] => entry[1] !== undefined)),
      signal: context.signal,
    });
    if (proof.exitCode === 0 && proof.signal === null && proof.stdout.trim() === readFileSync(record.diffFile, "utf8").trim()) pinnedBasis = mergeBase;
  }
  if (pinnedBasis === null) {
    // see packages/commands/src/families/review.impl.ts (pinRange) — an unproved basis
    // is never pinned: the record and its saved changeset stay exactly as written, and
    // the caller records the comparison deliberately as a new run.
    throw new UnprovenComparisonRefusal("the saved material does not reproduce from today's refs, so this record's comparison cannot be re-adopted",
      { target: record.target, base: record.base, head: record.head, resolvedBase: base, resolvedHead: head, mergeBase, reviewsDir: record.reviewsDir, date: record.date, diffFile: record.diffFile });
  }
  return { ...record, base: pinnedBasis, head: head!, mergeBase: pinnedBasis };
}

/**
 * see packages/commands/src/families/process.ts (setupReviewWorktree) — a record
 * this invocation could not publish leaves the material it just created unowned.
 * Removing that material is the only honest outcome; a failure here is reported as
 * part of the refusal rather than hidden.
 */
async function unwindPrepared(context: InvocationContext, prepared: PreparedMaterials): Promise<readonly string[]> {
  const env = Object.fromEntries(Object.entries(process.env).filter((entry): entry is [string, string] => entry[1] !== undefined));
  const retained: string[] = [];
  const removed = await context.effects.spawn({
    argv: ["git", "worktree", "remove", "--force", prepared.worktreePath], cwd: context.cwd, env, signal: context.signal,
  }).catch(() => undefined);
  if (removed === undefined || (removed.exitCode !== 0 || removed.signal !== null) && existsSync(prepared.worktreePath)) retained.push(`worktree ${prepared.worktreePath}`);
  // see packages/commands/src/families/process.ts (setupReviewWorktree) — a pr
  // preparation created its local review branch with the worktree; the name is one
  // it picked from the free set, so removing it owns no user ref. A failed removal is
  // reported, never swallowed.
  if (prepared.reviewBranch !== null && prepared.reviewBranch !== "") {
    const deleted = await context.effects.spawn({
      argv: ["git", "branch", "-D", prepared.reviewBranch], cwd: context.cwd, env, signal: context.signal,
    }).catch(() => undefined);
    if (deleted === undefined || deleted.exitCode !== 0 || deleted.signal !== null) retained.push(`branch ${prepared.reviewBranch}`);
  }
  // see packages/commands/src/families/review.impl.ts (materialRefusal) — the
  // sidecar and diff are the evidence that identifies retained material, so they
  // survive exactly when something above could not be removed.
  if (retained.length === 0) {
    for (const file of [prepared.diffFile, path.join(path.dirname(prepared.worktreePath), `.${path.basename(prepared.worktreePath)}.prreview.json`)]) {
      if (file === null) continue;
      try { rmSync(file, { force: true }); } catch {  }
    }
  }
  return retained;
}

/** see packages/commands/src/families/review.impl.ts (unwindPrepared) — a failure after preparation names what it could not remove. */
function materialRefusal(command: ReviewCommand, code: string, message: string, details: Record<string, unknown>, retained: readonly string[], diffTarget = false): CommandEnvelope<never> {
  // see packages/commands/src/families/review.impl.ts (recordWriteRefusal) — a run
  // that could not be recorded is re-recorded at the SAME root/date, and a diff run
  // must carry its changeset again or admission refuses the retry.
  const recovery = code === "review.run.record-unwritable"
    ? diffTarget
      ? "Correct the review root's write permission. For each retained worktree, unlock it with git worktree unlock <path>, then remove it with git worktree remove --force <path>; delete each retained branch with git branch -D <name>; keeping them is also valid. Then retry: mstar review run --target <recorded-target> --reviews-dir <recorded-reviews-dir> --date <recorded-date> --diff-file <existing-diff-path>."
      : "Correct the review root's write permission. For each retained worktree, unlock it with git worktree unlock <path>, then remove it with git worktree remove --force <path>; delete each retained branch with git branch -D <name>; keeping them is also valid. Then retry: mstar review run --target <recorded-target> --reviews-dir <recorded-reviews-dir> --date <recorded-date>."
    : code === "review.run.material-moved"
      ? "Rerun this run after restoring its recorded material: mstar review run --target <recorded-target> --reviews-dir <recorded-reviews-dir> --date <recorded-date>. Or review today's material as a new run: mstar review run --target <recorded-target> --reviews-dir <recorded-reviews-dir> --date <new-date>."
      : "For each retained worktree, unlock it with git worktree unlock <path>, then remove it with git worktree remove --force <path>; delete each retained branch with git branch -D <name>; keeping them is also valid. Then retry: mstar review run --target <recorded-target>.";
  return refusalEnvelope({
    command: command.id, status: "refused", code, exitCode: 1,
    message: retained.length === 0 ? message : `${message} Retained: ${retained.join("; ")}.`,
    details: { ...details, ...(retained.length === 0 ? {} : { retained }) },
    recovery,
  });
}

/** see packages/commands/src/families/review.impl.ts (pinRange) — an unprovable comparison keeps its record and starts a new run instead. */
class UnprovenComparisonRefusal extends Error {
  constructor(message: string, readonly details: Record<string, unknown>) { super(message); }
}

/** see skills/mstar-audit/references/pr-review.md — a comparison that cannot be reconstructed is never silently replaced. */
class ComparisonRefusal extends Error {
  constructor(readonly code: string, message: string, readonly details: Record<string, unknown>) { super(message); }
}



/**
 * see packages/commands/src/families/process.ts (setupReviewWorktree) — a record
 * that cannot be published names the material it could not adopt, and the caller
 * keeps a rerunnable root instead of an orphaned worktree.
 */
function recordWriteRefusal(command: ReviewCommand, recordPath: string, record: RunRecord, error: unknown): CommandEnvelope<never> {
  return refusalEnvelope({
    command: command.id, status: "refused", code: "review.run.record-unwritable", exitCode: 1,
    message: `the review run record ${recordPath} could not be written: ${error instanceof Error ? error.message : String(error)}`,
    details: { runDir: record.runDir, record: recordPath, reviewsDir: record.reviewsDir, date: record.date },
    recovery: "Correct the review root's write permission, then rerun mstar review run --target <recorded-target> with the same --reviews-dir and --date.",
  });
}

function composed(envelope: CommandEnvelope, command: ReviewCommand): CommandEnvelope {
  return envelope.status === "ok" ? envelope : { ...envelope, command: command.id };
}

/** see skills/mstar-audit/references/pr-review.md — a diff target records both resolved commits, so a later ref move cannot retarget its materials. */
function diffFacts(baseSha: string, headSha: string): Pick<RunRecord, "base" | "head"> {
  return { base: baseSha, head: headSha };
}

/**
 * see packages/commands/src/families/process.ts (setupReviewWorktree) — the
 * prepared worktree holds both sides of the comparison, so the recorded range
 * is the one its diff snapshot was computed from.
 */
async function preparedRange(context: InvocationContext, prepared: PreparedMaterials): Promise<Pick<RunRecord, "base" | "head"> | undefined> {
  const inWorktree: InvocationContext = { ...context, cwd: prepared.worktreePath };
  const base = prepared.base === null ? undefined : await gitHeadSha(inWorktree, prepared.base);
  const head = await gitHeadSha(inWorktree, "HEAD");
  return base === undefined || head === undefined ? undefined : { base, head };
}

async function executeRun(raw: unknown, context: InvocationContext, command: ReviewCommand): Promise<CommandEnvelope> {
  const parsed = runInput.safeParse(raw);
  if (!parsed.success) return usage(command, "Invalid input.", decodeInputDiagnostics(parsed.error, raw));
  const input = parsed.data;
  let trusted: { target: string; reviewsDir?: string; date?: string } = { target: input.target };
  const launch = launchDirectoryRefusal(command.id, context, { subject: "the review run" });
  if (launch !== undefined) return launch;
  try {
    const target = parseRunTarget(input.target, command);
    // see docs/adr/proposed/architecture/2026-12-10-object-first-command-surface.md — a field of an unselected mode is foreign: refusing it here keeps the run from spending a preparation on input it never reads.
    if (input.diffFile !== undefined && target.kind !== "diff") {
      return usage(command, "diffFile belongs to a diff target", [{ path: "diffFile", code: "inactive-mode", message: "--diff-file is only valid with --target diff:<base>..<head>", expected: "absent", received: "present" }]);
    }
    const date = runDate(input, command);
    const reviewsDir = input.reviewsDir === undefined ? resolveReviewDir(context.cwd) : resolveCliPath(input.reviewsDir, context.cwd);
    const headSha = target.kind === "diff" ? await gitHeadSha(context, target.head) : undefined;
    const baseSha = target.kind === "diff" ? await gitHeadSha(context, target.base) : undefined;
    if (target.kind === "diff" && (headSha === undefined || baseSha === undefined)) {
      return refusalEnvelope({
        command: command.id, status: "refused", code: headSha === undefined ? "review.run.unresolved-head" : "review.run.unresolved-base", exitCode: 1,
        message: headSha === undefined
          ? `cannot resolve the diff target's head ${JSON.stringify(target.head)} to a commit`
          : `cannot resolve the diff target's base ${JSON.stringify(target.base)} to a commit`,
        details: { target: input.target },
        recovery: "Verify both ends of the range exist in this checkout, then rerun mstar review run --target <recorded-target> --diff-file <existing-diff-path>.",
      });
    }
    const spec = target.kind === "pr"
      ? { kind: "pr" as const, n: target.n }
      : target.kind === "branch"
        ? { kind: "branch" as const, slug: target.slug }
        : { kind: "diff" as const, headSha: headSha! };
    // see packages/engine/src/kernel/path.ts (reviewToday) — the effective date is
    // fixed at creation so the recorded continuations select this run's directory
    // on any later day.
    const effectiveDate = date ?? reviewToday();
    const runDir = resolveReviewRunDir({ reviewsDir, date: effectiveDate, spec });
    const recordPath = path.join(runDir, "run.json");
    // see packages/commands/src/families/review.impl.ts (readRecord) — recovery names
    // the coordinates THIS invocation resolved, never fields read from a record the
    // reader just rejected.
    trusted = { target: input.target, reviewsDir, date: effectiveDate };
    const existing = existsSync(recordPath) ? readRecord(recordPath) : undefined;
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
      // see skills/mstar-audit/references/pr-review.md — a record that stores
      // symbolic refs is pinned to its saved snapshot once; the continuation then
      // classifies the same comparison on every later run.
      const suppliedDiffFile = input.diffFile === undefined ? null : resolveCliPath(input.diffFile, context.cwd);
      const pinned = await pinRange(context, existing, { suppliedDiffFile });
      if (pinned.base !== existing.base || pinned.head !== existing.head) {
        try { writeRecord(recordPath, pinned); } catch (error) {
          return materialRefusal(command, "review.run.record-unwritable", `the review run record ${recordPath} could not be written: ${error instanceof Error ? error.message : String(error)}`, { runDir, record: recordPath, reviewsDir, date: effectiveDate, diffFile: pinned.diffFile }, [], pinned.diffFile !== null);
        }
      }
      // see docs/adr/proposed/architecture/2026-12-10-object-first-command-surface.md — consume: the record owns the handle, so a rerun prepares nothing.
      if (pinned.prepared !== null) {
        const missingWorktree = !existsSync(pinned.prepared.worktreePath);
        const missingDiff = pinned.prepared.diffFile !== null && !existsSync(pinned.prepared.diffFile);
        if (!missingWorktree && !missingDiff) {
          let usable: boolean;
          try { usable = await rangeUsable(context, pinned.prepared.worktreePath, pinned.base, pinned.head); } catch (error) {
            return refusalEnvelope({
              command: command.id, status: "refused", code: "review.run.comparison-unverified", exitCode: 1,
              message: `cannot verify the recorded comparison: ${error instanceof Error ? error.message : String(error)}`,
              details: { runDir: pinned.runDir, record: recordPath, base: pinned.base, head: pinned.head },
              recovery: "Verify both ends of the recorded comparison are reachable, then rerun mstar review run --target <recorded-target>.",
            });
          }
          if (!usable) {
            return refusalEnvelope({
              command: command.id, status: "refused", code: "review.run.unusable-range", exitCode: 1,
              message: `the recorded range ${pinned.base}...${pinned.head} has no comparison basis`,
              details: { runDir: pinned.runDir, record: recordPath, base: pinned.base, head: pinned.head },
              recovery: "Choose a review whose two ends share history: mstar review run --target <recorded-target> --date <recorded-date>.",
            });
          }
          return ok(command, pinned, recordPath);
        }
        // see docs/adr/proposed/architecture/2026-12-10-object-first-command-surface.md — recreate missing materials exactly once.
        if (target.kind === "diff") throw new UsageRefusal(command, "a diff target prepares no materials; pass --diff-file");
        ensureRunStorage(reviewsDir, runDir);
        // see packages/commands/src/families/process.ts (setupReviewWorktree) — a fresh path keeps the recovery non-destructive, since preparation never overwrites an existing checkout.
        const prepared = await prepareOnce(target, context, command, `${pinned.prepared.worktreePath}.recovered-${randomUUID().slice(0, 8)}`);
        let range: Pick<RunRecord, "base" | "head"> | undefined;
        try { range = await preparedRange(context, prepared); } catch (error) {
          const retained = await unwindPrepared(context, prepared);
          return materialRefusal(command, "review.run.preparation-failed", `recreating the recorded review material failed: ${error instanceof Error ? error.message : String(error)}`, { runDir, record: recordPath }, retained);
        }
        if (range === undefined) {
          const retained = await unwindPrepared(context, prepared);
          return materialRefusal(command, "review.run.unusable-range", "the recreated review worktree resolves no comparison range", { runDir, record: recordPath }, retained);
        }
        // see skills/mstar-audit/references/pr-review.md — a moving remote tip must
        // never repurpose the run: the recorded head is the comparison it owns.
        // see packages/commands/src/families/review.impl.ts (pinRange) — a branch run
        // owns the merge base and the head its material was cut at; a moved base tip
        // alone is not a changed comparison.
        const recordedBasis = pinned.prepared.mergeBase ?? pinned.mergeBase ?? null;
        const recreatedBasis = prepared.mergeBase;
        const basisMoved = recordedBasis !== null && recreatedBasis !== null && recordedBasis !== recreatedBasis;
        const basisUnprovable = recordedBasis !== null && recreatedBasis === null;
        if (basisMoved || basisUnprovable || range.head !== pinned.head) {
          const retained = await unwindPrepared(context, prepared);
          return materialRefusal(command, "review.run.material-moved",
            `the recreated review material compares basis ${recreatedBasis ?? "(unknown)"} at head ${range.head}, not the recorded ${recordedBasis ?? "(unknown)"} at ${pinned.head}`,
            { runDir, record: recordPath, recordedBasis, recreatedBasis, recordedHead: pinned.head, recreatedHead: range.head }, retained);
        }
        const refreshed: RunRecord = { ...pinned, prepared, ...range };
        let usable: boolean;
        try { usable = await rangeUsable(context, prepared.worktreePath, refreshed.base, refreshed.head); } catch (error) {
          const retained = await unwindPrepared(context, prepared);
          return materialRefusal(command, "review.run.comparison-unverified", `cannot verify the recreated comparison: ${error instanceof Error ? error.message : String(error)}`, { runDir, record: recordPath }, retained);
        }
        if (!usable) {
          const retained = await unwindPrepared(context, prepared);
          return materialRefusal(command, "review.run.unusable-range", `the recreated range ${refreshed.base}...${refreshed.head} has no comparison basis`, { runDir, record: recordPath, base: refreshed.base, head: refreshed.head }, retained);
        }
        try { writeRecord(recordPath, refreshed); } catch (error) {
          const retained = await unwindPrepared(context, prepared);
          return materialRefusal(command, "review.run.record-unwritable", `the review run record ${recordPath} could not be written: ${error instanceof Error ? error.message : String(error)}`, { runDir, record: recordPath, reviewsDir, date: effectiveDate }, retained);
        }
        return ok(command, refreshed, recordPath);
      }
      // see packages/commands/src/families/review.impl.ts (pinRange) — the saved
      // changeset is this run's comparison, so another file is a different review and
      // never replaces it, whether or not the saved file is still on disk.
      if (pinned.diffFile !== null && suppliedDiffFile !== null && path.resolve(suppliedDiffFile) !== path.resolve(pinned.diffFile)) {
        throw new ComparisonRefusal("review.run.comparison-moved", `the supplied changeset ${suppliedDiffFile} would replace the saved ${pinned.diffFile}: this run's comparison is fixed`,
          { target: pinned.target, base: pinned.base, head: pinned.head, reviewsDir: pinned.reviewsDir, date: pinned.date, diffFile: pinned.diffFile, suppliedDiffFile });
      }
      if (pinned.diffFile !== null && existsSync(pinned.diffFile)) return ok(command, pinned, recordPath);
      return refusalEnvelope({
        command: command.id, status: "refused", code: "review.run.diff-file-missing", exitCode: 1,
        message: `the recorded diff file for ${existing.target} no longer exists`,
        details: { runDir: pinned.runDir, record: recordPath, reviewsDir: pinned.reviewsDir, date: pinned.date, diffFile: pinned.diffFile },
        recovery: "The prepared changeset must be supplied again: mstar review run --target <recorded-target> --reviews-dir <recorded-reviews-dir> --date <recorded-date> --diff-file <existing-diff-path>.",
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
    // see skills/mstar-audit/references/pr-review.md — a caller-supplied changeset is
    // proven comparable before any run storage exists; prepared material is proven
    // after its own preparation below.
    if (target.kind === "diff" && !(await rangeUsable(context, context.cwd, baseSha!, headSha!))) {
      return refusalEnvelope({
        command: command.id, status: "refused", code: "review.run.unusable-range", exitCode: 1,
        message: `the range ${baseSha}...${headSha} has no comparison basis`,
        details: { target: input.target, base: baseSha, head: headSha },
        recovery: "Choose a range whose two ends share history: mstar review run --target <recorded-target>.",
      });
    }
    // see docs/adr/proposed/architecture/2026-12-10-object-first-command-surface.md — the destination is proven before anything is created beneath it.
    ensureRunStorage(reviewsDir, runDir);
    const prepared = target.kind === "diff" ? null : await prepareOnce(target, context, command);
    // see packages/commands/src/families/review.impl.ts (unwindPrepared) — once
    // material exists, every later failure owns it: the refusal either removed it or
    // names exactly what remains.
    let facts: Pick<RunRecord, "base" | "head"> & { mergeBase: string | null };
    if (target.kind === "diff") {
      facts = { ...diffFacts(baseSha!, headSha!), mergeBase: await mergeBaseOf(context, context.cwd, baseSha!, headSha!) };
    } else {
      let range: (Pick<RunRecord, "base" | "head"> & { mergeBase: string | null }) | undefined;
      try { range = await preparedRange(context, prepared!).then(async (found) => found === undefined ? undefined : { ...found, mergeBase: await mergeBaseOf(context, prepared!.worktreePath, found.base, found.head) }); } catch (error) {
        const retained = await unwindPrepared(context, prepared!);
        return materialRefusal(command, "review.run.preparation-failed", `the review worktree preparation failed: ${error instanceof Error ? error.message : String(error)}`, { runDir, record: recordPath }, retained);
      }
      if (range === undefined) {
        const retained = await unwindPrepared(context, prepared!);
        return materialRefusal(command, "review.run.unusable-range", "the review worktree resolves no comparison range", { runDir, record: recordPath }, retained);
      }
      facts = range;
    }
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
    // see skills/mstar-audit/references/pr-review.md — the advertised continuation
    // must classify THIS comparison: two unrelated commits have no three-dot basis.
    const comparisonCwd = prepared === null ? context.cwd : prepared.worktreePath;
    let usable: boolean;
    try { usable = await rangeUsable(context, comparisonCwd, record.base!, record.head!); } catch (error) {
      const retained = prepared === null ? [] : await unwindPrepared(context, prepared);
      return materialRefusal(command, "review.run.comparison-unverified", `cannot verify the comparison: ${error instanceof Error ? error.message : String(error)}`, { target: input.target, base: record.base, head: record.head }, retained);
    }
    if (!usable) {
      const retained = prepared === null ? [] : await unwindPrepared(context, prepared);
      return materialRefusal(command, "review.run.unusable-range", `the range ${record.base}...${record.head} has no comparison basis`, { target: input.target, base: record.base, head: record.head }, retained);
    }
    try { writeRecord(recordPath, record); } catch (error) {
      const retained = prepared === null ? [] : await unwindPrepared(context, prepared);
      return materialRefusal(command, "review.run.record-unwritable", `the review run record ${recordPath} could not be written: ${error instanceof Error ? error.message : String(error)}`, { runDir, record: recordPath, reviewsDir, date: effectiveDate }, retained, target.kind === "diff");
    }
    return ok(command, record, recordPath);
  } catch (error) {
    if (error instanceof UsageRefusal) return usage(command, error.message);
    if (error instanceof RecordRefusal) {
      return refusalEnvelope({
        command: command.id, status: "refused", code: error.code, exitCode: 1,
        message: error.message,
        details: { record: error.record, target: trusted.target, ...(trusted.reviewsDir === undefined ? {} : { reviewsDir: trusted.reviewsDir }), ...(trusted.date === undefined ? {} : { date: trusted.date }) },
        recovery: "Inspect or remove the record file named in the message, then rerun the recorded run. For a pr or branch target, run mstar review run --target <recorded-target> --reviews-dir <recorded-reviews-dir> --date <recorded-date>. For a diff target, run mstar review run --target <recorded-target> --reviews-dir <recorded-reviews-dir> --date <recorded-date> --diff-file <existing-diff-path>.",
      });
    }
    if (error instanceof StorageRefusal) {
      return refusalEnvelope({
        command: command.id, status: "refused", code: "review.run.storage-unusable", exitCode: 1,
        message: `the review run root ${error.reviewsDir} cannot be created: ${error.message}`,
        details: { reviewsDir: error.reviewsDir, runDir: error.runDir },
        recovery: "Choose a writable --reviews-dir (an existing directory, not a file), then rerun mstar review run --target <recorded-target>.",
      });
    }
    // see packages/commands/src/families/review.impl.ts (pinRange) — only a record
    // that carries a saved diff changeset reaches this refusal, so both answers name
    // the flags that changeset needs to be accepted again.
    if (error instanceof UnprovenComparisonRefusal) {
      return refusalEnvelope({
        command: command.id, status: "refused", code: "review.run.comparison-unproven", exitCode: 1,
        message: error.message, details: error.details,
        recovery: "Start fresh for the comparison you intend: mstar review run --target <recorded-target> --reviews-dir <recorded-reviews-dir> --date <new-date> --diff-file <existing-diff-path>.",
      });
    }
    if (error instanceof ComparisonRefusal) {
      return refusalEnvelope({
        command: command.id, status: "refused", code: error.code, exitCode: 1,
        message: error.message, details: error.details,
        recovery: "Reuse the saved changeset: mstar review run --target <recorded-target> --reviews-dir <recorded-reviews-dir> --date <recorded-date> --diff-file <existing-diff-path>. Or submit today's refs: mstar review run --target <recorded-target> --reviews-dir <recorded-reviews-dir> --date <new-date> --diff-file <existing-diff-path>.",
      });
    }
    if (error instanceof ComposedRefusal) return composed(error.envelope, command);
    throw error;
  }
}

async function executePrepare(raw: unknown, context: InvocationContext, command: ReviewCommand): Promise<CommandEnvelope> {
  const parsed = prepareInput.safeParse(raw);
  if (!parsed.success) return usage(command, "Invalid input.", decodeInputDiagnostics(parsed.error, raw));
  const launch = launchDirectoryRefusal(command.id, context, { subject: "the review worktree this preparation reads" });
  if (launch !== undefined) return launch;
  // see docs/adr/proposed/architecture/2026-12-10-object-first-command-surface.md — the diff and working-tree modes patch the invocation checkout itself, so a destination chosen for a worktree mode is a foreign field there.
  if ((parsed.data.diff === true || parsed.data.workingTree === true) && parsed.data.targetPath !== undefined) {
    return usage(command, "targetPath belongs to a worktree-creating mode", [{ path: "targetPath", code: "inactive-mode", message: "--path is not used by --diff or --working-tree", expected: "absent", received: "present" }]);
  }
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
