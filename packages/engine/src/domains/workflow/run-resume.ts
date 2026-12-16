/**
 * Engine run-resume module — the file-native checkpoint an interrupted SDD run
 * leaves under `{SDD_DIR}`, the verification rule that decides which units a
 * resume may skip, and the operation identity that keeps side effects from
 * being replayed blind.
 *
 * Verification authority is the PM-owned `progress.md` ledger entry
 * `Task N: complete (...)`. A review report alone never verifies a unit: the
 * review mode belongs to the plan, so a plan that completes a task without a
 * per-task review still has a verified unit, and a stray `task-N-review.md`
 * without the ledger entry does not. A ledger entry can never be reversed
 * into "unverified" by a later artifact change.
 *
 * see skills/mstar-sdd/references/file-handoffs.md § Progress ledger
 * see docs/adr/implemented/architecture/2026-12-06-zero-ceremony-intent-kernel.md § 4
 */
import { randomUUID } from "node:crypto";
import { closeSync, existsSync, mkdirSync, openSync, readFileSync, rmSync, statSync, writeSync } from "node:fs";
import { isAbsolute, join } from "node:path";
import { readJson, writeJson } from "../../kernel/core.js";
import { isNonEmptyString, isPlainObject } from "../../kernel/coordination-primitives.js";
import type { RunOrigin, RunOutcomeStatus } from "./run-outcome.js";
import { ProgressLedgerReadError, SddScriptError, planTaskNumbers, readProgressCompletions } from "./sdd.js";
import type { TaskReviewPolicy } from "./sdd.js";

/** The checkpoint file name under `{SDD_DIR}`; one checkpoint per plan. */
export const RESUME_CHECKPOINT_FILE = "resume-checkpoint.json";

/** The transition lock beside the checkpoint; it serializes one plan's read-modify-write. */
export const RESUME_LOCK_FILE = "resume-checkpoint.lock";

const RESUME_LOCK_WAIT_MS = 1_000;
const RESUME_LOCK_STALE_MS = 30_000;

const RESUME_OUTCOMES = [
  "timed_out",
  "capped",
  "quality_failure",
  "interrupted",
  "verified",
  "completed",
] as const satisfies readonly RunOutcomeStatus[];

/**
 * One verified completed unit: the ledger entry's earned evidence, never its
 * label alone. `review` names the report only when that file exists and is
 * non-empty.
 *
 * see skills/mstar-sdd/references/file-handoffs.md § Progress ledger
 */
export type ResumeUnit = {
  task: number;
  commits: string | null;
  review: string | null;
};

/** One declared unit the ledger does not verify yet, with the reason resume will not skip it. */
export type ResumeGap = { task: number; reason: string };

/** What the artifacts currently prove, independent of any checkpoint. */
export type DerivedResumeState = { tasks: number[]; units: ResumeUnit[]; gaps: ResumeGap[] };

/** Whether a unit boundary has started or has recorded the outcome it observed. */
export type ResumeOperationPhase = "started" | "settled";

/**
 * The identity of one unit attempt. `started` without a settlement is an
 * ambiguous side-effect state: the process may have written before it died.
 */
export type ResumeOperation = {
  id: string;
  task: number;
  phase: ResumeOperationPhase;
  outcome?: RunOutcomeStatus;
};

/**
 * The resumable state recorded at a unit boundary; `position` is the first unit
 * the ledger does not verify, or null when every declared unit is verified.
 *
 * see skills/mstar-sdd/references/file-handoffs.md § Progress ledger
 */
export type ResumeCheckpoint = {
  version: 1;
  planId: string;
  runId: string | null;
  startedAt: string | null;
  position: number | null;
  units: ResumeUnit[];
  unfinished: number[];
  evidence: string[];
  operation: ResumeOperation | null;
};

/** Result of reading the checkpoint file: a missing file is a fresh run, not corruption. */
export type ResumeCheckpointRead =
  | { status: "missing" }
  | { status: "corrupt"; file: string; reason: string }
  | { status: "ok"; checkpoint: ResumeCheckpoint };

/** Refusal causes a caller can act on, each with a supported command route in the CLI. */
export type ResumeRefusalCode =
  | "resume.corrupt"
  | "resume.ambiguous-operation"
  | "resume.plan-mismatch"
  | "resume.plan-unsupported"
  | "resume.no-unfinished-unit"
  | "resume.unknown-task"
  | "resume.missing-operation"
  | "resume.missing-task"
  | "resume.invalid-boundary"
  | "resume.operation-mismatch"
  | "resume.unreconciled-corrupt"
  | "resume.ledger-unreadable"
  | "resume.busy";

/** Causes the read surface reports as a blocked resume rather than an exception. */
export type ResumeBlockCode = Extract<
  ResumeRefusalCode,
  "resume.corrupt" | "resume.ambiguous-operation" | "resume.plan-mismatch" | "resume.ledger-unreadable"
>;

/**
 * What a resume would do: skip only the verified units, then name the first
 * unfinished one. A resumable run carries the origin its checkpoint inherited,
 * so the resumed context continues the same clock (null for a standalone
 * launch the checkpoint recorded without one).
 */
export type ResumeStatus =
  | { status: "complete"; skip: number[]; next: null; unfinished: number[]; evidence: string[]; checkpointFile: string }
  | { status: "resume"; skip: number[]; next: number; unfinished: number[]; evidence: string[]; checkpointFile: string; origin: RunOrigin | null }
  | {
      status: "unsupported";
      reason: string;
      skip: number[];
      next: number | null;
      unfinished: number[];
      evidence: string[];
      checkpointFile: string;
    }
  | {
      status: "blocked";
      code: ResumeBlockCode;
      reason: string;
      checkpointFile: string;
      operation?: ResumeOperation;
    };

/** A refusal whose `code` the CLI envelope carries verbatim; exit 2 stays usage. */
export class ResumeRefusal extends SddScriptError {
  constructor(readonly code: ResumeRefusalCode, message: string, exitCode = 1) {
    super(message, exitCode);
    this.name = "ResumeRefusal";
  }
}

/** Absolute checkpoint path for one plan's SDD directory. */
export function resumeCheckpointPath(sddDir: string): string {
  return join(sddDir, RESUME_CHECKPOINT_FILE);
}

/** Absolute transition lock path for one plan's SDD directory. */
export function resumeLockPath(sddDir: string): string {
  return join(sddDir, RESUME_LOCK_FILE);
}

/** see skills/mstar-sdd/references/file-handoffs.md § Progress ledger — the checkpoint is one per plan, so its writers take turns. */
function sleepSync(ms: number): void {
  Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);
}

/**
 * Release only the lock this process wrote, so a reclaimed stale lock cannot be
 * deleted from under its new holder.
 *
 * see skills/mstar-sdd/references/file-handoffs.md § Progress ledger
 */
function releaseResumeLock(file: string): void {
  try {
    const held: unknown = JSON.parse(readFileSync(file, "utf8"));
    if (isPlainObject(held) && Number(held.pid) === process.pid) rmSync(file, { force: true });
  } catch {}
}

/**
 * Reclaim one stale lock while holding its exclusive claim, so two waiters
 * cannot both delete a successor lock: only the claim's winner touches the
 * stale path, and it re-reads that lock's age while holding the claim. A
 * claim left by a dead reclaimer expires under the same age rule.
 *
 * see skills/mstar-sdd/references/file-handoffs.md § Progress ledger
 */
function reclaimStaleResumeLock(file: string): boolean {
  const claim = `${file}.reclaim`;
  try {
    closeSync(openSync(claim, "wx"));
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== "EEXIST") throw error;
    try {
      if (Date.now() - statSync(claim).mtimeMs > RESUME_LOCK_STALE_MS) rmSync(claim, { force: true });
    } catch {}
    return false;
  }
  try {
    try {
      if (Date.now() - statSync(file).mtimeMs > RESUME_LOCK_STALE_MS) rmSync(file, { force: true });
    } catch {}
  } finally {
    rmSync(claim, { force: true });
  }
  return true;
}

/**
 * Run one checkpoint transition under the per-plan lock, so two concurrent
 * boundaries cannot both read the same position and overwrite each other's
 * record. A held lock is waited on briefly; a stale one (whose process died
 * mid-transition) is reclaimed by exactly one waiter, and a live one that
 * outlasts the wait refuses with the file to inspect. Only the process that
 * wrote the lock removes it, so a reclaimed stale lock cannot be deleted from
 * under its new holder.
 *
 * see skills/mstar-sdd/references/file-handoffs.md § Progress ledger
 */
function withResumeLock<T>(sddDir: string, transition: () => T): T {
  const file = resumeLockPath(sddDir);
  mkdirSync(sddDir, { recursive: true });
  const deadline = Date.now() + RESUME_LOCK_WAIT_MS;
  for (;;) {
    try {
      const handle = openSync(file, "wx");
      writeSync(handle, JSON.stringify({ pid: process.pid, at: new Date().toISOString() }));
      closeSync(handle);
      break;
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== "EEXIST") throw error;
    }
    let age: number;
    try {
      age = Date.now() - statSync(file).mtimeMs;
    } catch {
      continue;
    }
    if (age > RESUME_LOCK_STALE_MS && reclaimStaleResumeLock(file)) continue;
    if (Date.now() >= deadline) {
      throw new ResumeRefusal(
        "resume.busy",
        `another mstar process holds ${file} and has not finished its checkpoint transition; ` +
          `it is reclaimed automatically once it is ${Math.round(RESUME_LOCK_STALE_MS / 1000)}s old, so retry after that`,
      );
    }
    sleepSync(25);
  }
  try {
    return transition();
  } finally {
    releaseResumeLock(file);
  }
}

/** see skills/mstar-sdd/references/file-handoffs.md § Progress ledger */
function nonEmptyFile(file: string): boolean {
  try {
    const stat = statSync(file);
    return stat.isFile() && stat.size > 0;
  } catch {
    return false;
  }
}

/**
 * Derive what the plan and its progress ledger verify right now. Each declared
 * task is a unit; only a policy-compatible `Task N: complete (...)` ledger entry
 * verifies it, and the entry's review pointer is evidence only when that report
 * exists. A ledger that exists but cannot be read blocks instead of deriving
 * an empty verified set.
 *
 * see skills/mstar-sdd/references/file-handoffs.md § Progress ledger
 */
export function deriveResumeState(input: {
  planFile: string;
  sddDir: string;
  taskReview?: TaskReviewPolicy;
}): DerivedResumeState {
  const tasks = planTaskNumbers(input.planFile);
  const completions = new Map(
    readProgressCompletions(input.sddDir, { taskReview: input.taskReview }).map((entry) => [entry.task, entry]),
  );
  const units: ResumeUnit[] = [];
  const gaps: ResumeGap[] = [];
  for (const task of tasks) {
    const completion = completions.get(task);
    if (completion === undefined) {
      const clause =
        input.taskReview === "none"
          ? "review mode: none"
          : input.taskReview === "selected"
            ? "review clean, review: task-N-review.md"
            : "review clean, review: task-N-review.md, or review mode: none";
      gaps.push({
        task,
        reason: `progress.md records no complete "Task ${task}: complete (<base>..<head>, ${clause})" row`,
      });
      continue;
    }
    const reviewFile = completion.review === null
      ? null
      : isAbsolute(completion.review)
        ? completion.review
        : join(input.sddDir, completion.review);
    units.push({
      task,
      commits: completion.commits,
      review: reviewFile !== null && nonEmptyFile(reviewFile) ? completion.review : null,
    });
  }
  return { tasks, units, gaps };
}

/** see docs/knowledge/architecture-patterns/shared-frontmatter-declaration-reader.md — read the artifact truth, never the previous checkpoint, for the current unit set. */
function checkpointFromDocument(value: unknown): ResumeCheckpoint | string {
  if (!isPlainObject(value)) return "the document is not a JSON object";
  if (value.version !== 1) return `checkpoint version ${JSON.stringify(value.version)} is not supported`;
  if (!isNonEmptyString(value.planId)) return "planId must be a non-empty string";
  if (value.runId !== null && typeof value.runId !== "string") return "runId must be a string or null";
  if (value.startedAt !== null && typeof value.startedAt !== "string") return "startedAt must be a string or null";
  if (value.position !== null && !Number.isInteger(value.position)) return "position must be an integer or null";
  if (!Array.isArray(value.units)) return "units must be an array";
  for (const unit of value.units) {
    if (!isPlainObject(unit)) return "every unit must be an object";
    if (!Number.isInteger(unit.task) || (unit.task as number) < 1) return "every unit needs a positive integer task";
    if (unit.commits !== null && typeof unit.commits !== "string") return "every unit commits field must be a string or null";
    if (unit.review !== null && typeof unit.review !== "string") return "every unit review field must be a string or null";
  }
  if (!Array.isArray(value.unfinished) || !value.unfinished.every((task) => Number.isInteger(task))) {
    return "unfinished must be an array of positive integers";
  }
  if (!Array.isArray(value.evidence) || !value.evidence.every((entry) => typeof entry === "string")) {
    return "evidence must be an array of strings";
  }
  if (value.operation !== null) {
    const operation = value.operation;
    if (!isPlainObject(operation)) return "operation must be an object or null";
    if (!isNonEmptyString(operation.id)) return "operation id must be a non-empty string";
    if (!Number.isInteger(operation.task) || (operation.task as number) < 1) return "operation task must be a positive integer";
    if (operation.phase !== "started" && operation.phase !== "settled") return "operation phase must be started or settled";
    if (operation.phase === "settled" && !RESUME_OUTCOMES.includes(operation.outcome as (typeof RESUME_OUTCOMES)[number])) {
      return "a settled operation records one of the run outcomes";
    }
  }
  return value as unknown as ResumeCheckpoint;
}

/** Read the checkpoint. A malformed or shape-invalid document is corrupt, never a fresh run. */
export function readResumeCheckpoint(sddDir: string): ResumeCheckpointRead {
  const file = resumeCheckpointPath(sddDir);
  if (!existsSync(file)) return { status: "missing" };
  let document: Record<string, unknown>;
  try {
    document = readJson(file);
  } catch (error) {
    return { status: "corrupt", file, reason: error instanceof Error ? error.message : String(error) };
  }
  const checkpoint = checkpointFromDocument(document);
  return typeof checkpoint === "string" ? { status: "corrupt", file, reason: checkpoint } : { status: "ok", checkpoint };
}

/** Write the checkpoint atomically (same-directory temp, then rename) and return its path. */
export function writeResumeCheckpoint(sddDir: string, checkpoint: ResumeCheckpoint): string {
  const file = resumeCheckpointPath(sddDir);
  writeJson(file, checkpoint);
  return file;
}

/** see skills/mstar-sdd/references/file-handoffs.md § Progress ledger — the checkpoint mirrors the ledger; it never re-verifies or overrides it. */
function checkpointOf(
  input: { planId: string; sddDir: string; run: { runId: string; startedAt: string } | null },
  derived: DerivedResumeState,
  operation: ResumeOperation | null,
): ResumeCheckpoint {
  return {
    version: 1,
    planId: input.planId,
    runId: input.run?.runId ?? null,
    startedAt: input.run?.startedAt ?? null,
    position: derived.gaps[0]?.task ?? null,
    units: derived.units,
    unfinished: derived.gaps.map((gap) => gap.task),
    evidence: derived.units.flatMap((unit) => (unit.review === null ? [] : [unit.review])),
    operation,
  };
}

/**
 * Input to {@link recordResumeBoundary}; `run` is the inherited
 * `MSTAR_RUN_ORIGIN`, or null for a standalone launch.
 *
 * see skills/mstar-sdd/references/file-handoffs.md § Progress ledger
 */
export type RecordBoundaryInput = {
  planId: string;
  planFile: string;
  sddDir: string;
  run: { runId: string; startedAt: string } | null;
  phase: ResumeOperationPhase;
  task?: number;
  operationId?: string;
  outcome?: RunOutcomeStatus;
  taskReview?: TaskReviewPolicy;
};

/**
 * Record one unit boundary and persist it atomically. The read-modify-write
 * runs under the per-plan lock, so two concurrent boundaries cannot both claim
 * the same position and erase each other's record. The artifacts are re-read
 * inside that lock, so the projection written is the one the transition
 * observed. A `started` boundary names its own operation and is refused while
 * another is in flight: one plan records ONE in-flight unit at a time. A
 * `settled` boundary must name the recorded operation and its unit, keeps the
 * origin that attempt started with, and cannot settle an operation no start
 * recorded.
 *
 * see skills/mstar-sdd/references/file-handoffs.md § Progress ledger
 */
export function recordResumeBoundary(input: RecordBoundaryInput): ResumeCheckpoint {
  if (input.phase === "started" && input.outcome !== undefined) {
    throw new ResumeRefusal("resume.invalid-boundary", "a started boundary records no outcome; pass --outcome only with --phase settled", 2);
  }
  return withResumeLock(input.sddDir, () => {
    const derived = deriveResumeState({
      planFile: input.planFile,
      sddDir: input.sddDir,
      ...(input.taskReview === undefined ? {} : { taskReview: input.taskReview }),
    });
    if (derived.tasks.length === 0) {
      throw new ResumeRefusal(
        "resume.plan-unsupported",
        `${input.planFile} declares no Task headings, so the plan has no unit whose boundary could be recorded`,
      );
    }
    if (input.task !== undefined && !derived.tasks.includes(input.task)) {
      throw new ResumeRefusal(
        "resume.unknown-task",
        `task ${input.task} is not one of the plan's declared tasks (${derived.tasks.join(", ")})`,
        2,
      );
    }
    const existing = readResumeCheckpoint(input.sddDir);
    if (existing.status === "corrupt") {
      throw new ResumeRefusal("resume.corrupt", `${existing.file} is not a readable resume checkpoint: ${existing.reason}`);
    }
    const checkpoint = existing.status === "ok" ? existing.checkpoint : null;
    if (checkpoint !== null && checkpoint.planId !== input.planId) {
      throw new ResumeRefusal(
        "resume.plan-mismatch",
        `${resumeCheckpointPath(input.sddDir)} records plan "${checkpoint.planId}", not "${input.planId}"`,
      );
    }

    const inFlight = checkpoint?.operation?.phase === "started" ? checkpoint.operation : null;
    let operation: ResumeOperation;
    let run = input.run;
    if (input.phase === "started") {
      if (inFlight !== null) {
        throw new ResumeRefusal(
          "resume.ambiguous-operation",
          `one plan records one in-flight unit at a time: operation ${inFlight.id} for task ${inFlight.task} is ` +
            `recorded as started and not yet settled, so settle it (--phase settled --task ${inFlight.task} --operation ${inFlight.id} --outcome <status>) before starting another unit`,
        );
      }
      const task = input.task ?? derived.gaps[0]?.task;
      if (task === undefined) {
        throw new ResumeRefusal(
          "resume.no-unfinished-unit",
          `every declared task is verified (${derived.units.map((unit) => unit.task).join(", ") || "none"}); there is no unfinished unit to start`,
        );
      }
      operation = { id: input.operationId ?? randomUUID(), task, phase: "started" };
    } else {
      if (input.outcome === undefined) {
        throw new ResumeRefusal("resume.missing-operation", "a settled boundary records the outcome it observed; pass --outcome <status>", 2);
      }
      if (input.operationId === undefined) {
        throw new ResumeRefusal(
          "resume.missing-operation",
          "a settled boundary reconciles one recorded operation: pass --operation <id> from the started boundary",
          2,
        );
      }
      if (input.task === undefined) {
        throw new ResumeRefusal(
          "resume.missing-task",
          `a settled boundary names the unit it belongs to: pass --task <n> together with --operation ${input.operationId}`,
          2,
        );
      }
      const recorded = checkpoint?.operation ?? null;
      if (recorded === null || checkpoint === null) {
        throw new ResumeRefusal(
          "resume.missing-operation",
          `no started operation is recorded in ${resumeCheckpointPath(input.sddDir)}, so operation ${input.operationId} settles nothing; ` +
            "record the attempt with a started boundary before launching the unit, then settle that operation",
          2,
        );
      }
      if (recorded.id !== input.operationId) {
        throw new ResumeRefusal(
          "resume.operation-mismatch",
          `operation ${input.operationId} is not the recorded operation ${recorded.id} (task ${recorded.task}); settle the recorded operation or reset the checkpoint`,
          2,
        );
      }
      if (recorded.task !== input.task) {
        throw new ResumeRefusal(
          "resume.operation-mismatch",
          `operation ${input.operationId} belongs to task ${recorded.task}, not task ${input.task}; pass the recorded task`,
          2,
        );
      }
      operation = { id: input.operationId, task: input.task, phase: "settled", outcome: input.outcome };
      // see skills/mstar-sdd/references/file-handoffs.md (Progress ledger) - this settlement reconciles an attempt that started under the checkpoint's origin, and a restarted shell knows neither that origin nor that it is absent, so the saved value is kept.
      run = checkpoint.runId === null || checkpoint.startedAt === null
        ? null
        : { runId: checkpoint.runId, startedAt: checkpoint.startedAt };
    }
    const nextCheckpoint = checkpointOf({ planId: input.planId, sddDir: input.sddDir, run }, derived, operation);
    writeResumeCheckpoint(input.sddDir, nextCheckpoint);
    return nextCheckpoint;
  });
}

/** The identity of an attempt that must be rolled back because no child was ever created. */
export type CancelBoundaryInput = {
  planId: string;
  sddDir: string;
  task: number;
  operationId: string;
};

/**
 * Clear the `started` operation of one attempt that failed before spawning a
 * child, so the next launch is not blocked by a boundary no side effect
 * followed. The transition takes the same per-plan lock and spreads the
 * recorded checkpoint, keeping its origin and derived units; a missing
 * checkpoint or operation is already the desired state and writes nothing.
 * A foreign plan, a settled operation, or another operation/task is refused:
 * only the caller that recorded THIS attempt may cancel it.
 *
 * see skills/mstar-sdd/references/file-handoffs.md § Bound child launch
 */
export function cancelResumeBoundary(input: CancelBoundaryInput): ResumeCheckpoint | null {
  return withResumeLock(input.sddDir, () => {
    const existing = readResumeCheckpoint(input.sddDir);
    if (existing.status === "missing") return null;
    if (existing.status === "corrupt") {
      throw new ResumeRefusal("resume.corrupt", `${existing.file} is not a readable resume checkpoint: ${existing.reason}`);
    }
    const checkpoint = existing.checkpoint;
    if (checkpoint.planId !== input.planId) {
      throw new ResumeRefusal(
        "resume.plan-mismatch",
        `${resumeCheckpointPath(input.sddDir)} records plan "${checkpoint.planId}", not "${input.planId}"`,
      );
    }
    const operation = checkpoint.operation;
    if (operation === null) return null;
    if (operation.phase === "settled") {
      throw new ResumeRefusal(
        "resume.operation-mismatch",
        `operation ${operation.id} for task ${operation.task} is already settled (${operation.outcome}); only a started operation whose child never launched can be cancelled`,
      );
    }
    if (operation.id !== input.operationId || operation.task !== input.task) {
      throw new ResumeRefusal(
        "resume.operation-mismatch",
        `the recorded operation ${operation.id} belongs to task ${operation.task}, not operation ${input.operationId} for task ${input.task}; cancel the recorded operation`,
      );
    }
    const next = { ...checkpoint, operation: null };
    writeResumeCheckpoint(input.sddDir, next);
    return next;
  });
}

/**
 * Rebuild the checkpoint from the current artifacts. A readable checkpoint
 * whose operation is still `started` is refused — dropping that record would
 * make the unit replayable without anyone inspecting its side effects. An
 * unreadable checkpoint is the same uncertainty with no record to read, so it
 * is refused until the caller states that the unfinished units' effects were
 * inspected and reconciled. A checkpoint that belongs to another plan is
 * refused on every transition, reset included.
 *
 * see skills/mstar-sdd/references/file-handoffs.md § Progress ledger
 */
export function resetResumeCheckpoint(input: {
  planId: string;
  planFile: string;
  sddDir: string;
  run: { runId: string; startedAt: string } | null;
  reconciled?: boolean;
  taskReview?: TaskReviewPolicy;
}): ResumeCheckpoint {
  const derived = deriveResumeState({
    planFile: input.planFile,
    sddDir: input.sddDir,
    ...(input.taskReview === undefined ? {} : { taskReview: input.taskReview }),
  });
  if (derived.tasks.length === 0) {
    throw new ResumeRefusal(
      "resume.plan-unsupported",
      `${input.planFile} declares no Task headings, so there is no unit state to rebuild`,
    );
  }
  return withResumeLock(input.sddDir, () => {
    const existing = readResumeCheckpoint(input.sddDir);
    if (existing.status === "ok" && existing.checkpoint.planId !== input.planId) {
      throw new ResumeRefusal(
        "resume.plan-mismatch",
        `${resumeCheckpointPath(input.sddDir)} records plan "${existing.checkpoint.planId}", not "${input.planId}" \u2014 ` +
          `reset rebuilds this plan's checkpoint, so it never overwrites another plan's saved position`,
      );
    }
    if (existing.status === "ok" && existing.checkpoint.operation?.phase === "started") {
      const operation = existing.checkpoint.operation;
      throw new ResumeRefusal(
        "resume.ambiguous-operation",
        `operation ${operation.id} for task ${operation.task} is recorded as started without a settled outcome \u2014 ` +
          "inspect the unit's actual effects and record its outcome; reset would discard that record",
      );
    }
    if (existing.status === "corrupt" && input.reconciled !== true) {
      throw new ResumeRefusal(
        "resume.unreconciled-corrupt",
        `${existing.file} cannot be read (${existing.reason}), so whether a unit was started and left effects cannot be determined ` +
          `\u2014 inspect the unfinished units (${derived.gaps.map((gap) => gap.task).join(", ") || "none"}), then pass --reconciled to rebuild`,
      );
    }
    const checkpoint = checkpointOf(input, derived, null);
    writeResumeCheckpoint(input.sddDir, checkpoint);
    return checkpoint;
  });
}

/**
 * Decide what a resume would do. Verified units come from the artifacts read
 * now; the checkpoint contributes the run identity and the operation whose
 * side effects may be unknown. A started operation blocks resume until it is
 * reconciled, an unreadable checkpoint blocks rather than resetting itself,
 * and a ledger that cannot be read blocks instead of reporting its earned
 * units as unverified — the saved checkpoint stays as it was.
 */
export function resumeRun(input: {
  planId: string;
  planFile: string;
  sddDir: string;
  checkpoint?: ResumeCheckpointRead;
  taskReview?: TaskReviewPolicy;
}): ResumeStatus {
  const checkpointFile = resumeCheckpointPath(input.sddDir);
  const read = input.checkpoint ?? readResumeCheckpoint(input.sddDir);
  if (read.status === "corrupt") {
    return {
      status: "blocked",
      code: "resume.corrupt",
      reason: `${read.file} is not a readable resume checkpoint: ${read.reason}`,
      checkpointFile,
    };
  }
  let derived: DerivedResumeState;
  try {
    derived = deriveResumeState({
      planFile: input.planFile,
      sddDir: input.sddDir,
      ...(input.taskReview === undefined ? {} : { taskReview: input.taskReview }),
    });
  } catch (error) {
    if (!(error instanceof ProgressLedgerReadError)) throw error;
    return { status: "blocked", code: "resume.ledger-unreadable", reason: error.message, checkpointFile };
  }
  const skip = derived.units.map((unit) => unit.task);
  const unfinished = derived.gaps.map((gap) => gap.task);
  const evidence = derived.units.flatMap((unit) => (unit.review === null ? [] : [unit.review]));
  if (read.status === "ok" && read.checkpoint.planId !== input.planId) {
    return {
      status: "blocked",
      code: "resume.plan-mismatch",
      reason: `${checkpointFile} records plan "${read.checkpoint.planId}", not "${input.planId}" \u2014 its saved position belongs to another plan`,
      checkpointFile,
    };
  }
  if (read.status === "ok" && read.checkpoint.operation?.phase === "started") {
    const operation = read.checkpoint.operation;
    return {
      status: "blocked",
      code: "resume.ambiguous-operation",
      reason:
        `operation ${operation.id} for task ${operation.task} was recorded as started and never settled \u2014 ` +
        "its side effects are unknown; inspect the unit, then settle it before resuming",
      checkpointFile,
      operation,
    };
  }
  if (derived.tasks.length === 0) {
    return {
      status: "unsupported",
      reason: `${input.planFile} declares no Task headings, so no unit can be resumed`,
      skip,
      next: null,
      unfinished,
      evidence,
      checkpointFile,
    };
  }
  if (derived.gaps.length === 0) {
    return { status: "complete", skip, next: null, unfinished, evidence, checkpointFile };
  }
  if (read.status === "missing") {
    return {
      status: "unsupported",
      reason: `no resume checkpoint at ${checkpointFile} \u2014 record unit boundaries with mstar sdd checkpoint before relying on resume`,
      skip,
      next: derived.gaps[0]!.task,
      unfinished,
      evidence,
      checkpointFile,
    };
  }
  const origin: RunOrigin | null =
    read.checkpoint.runId === null || read.checkpoint.startedAt === null
      ? null
      : { runId: read.checkpoint.runId, startedAt: read.checkpoint.startedAt };
  return { status: "resume", skip, next: derived.gaps[0]!.task, unfinished, evidence, checkpointFile, origin };
}
