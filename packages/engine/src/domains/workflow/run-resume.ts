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
 * see skills/mstar-sdd/references/file-handoffs.md § Resume checkpoint
 * see docs/adr/proposed/architecture/2026-12-06-zero-ceremony-intent-kernel.md § 4
 */
import { randomUUID } from "node:crypto";
import { existsSync, statSync } from "node:fs";
import { isAbsolute, join } from "node:path";
import { readJson, writeJson } from "../../kernel/core.js";
import { isNonEmptyString, isPlainObject } from "../../kernel/coordination-primitives.js";
import type { RunOutcomeStatus } from "./run-outcome.js";
import { SddScriptError, planTaskNumbers, readProgressCompletions } from "./sdd.js";

/** The checkpoint file name under `{SDD_DIR}`; one checkpoint per plan. */
export const RESUME_CHECKPOINT_FILE = "resume-checkpoint.json";

/** Outcomes a settled unit boundary may record; mirrors {@link RunOutcomeStatus}. */
const RESUME_OUTCOMES = [
  "timed_out",
  "capped",
  "quality_failure",
  "interrupted",
  "verified",
  "completed",
] as const satisfies readonly RunOutcomeStatus[];

/** One verified completed unit: the ledger entry's earned evidence, never its label alone. */
export type ResumeUnit = {
  task: number;
  /** `<base>..<head>` recorded by the ledger entry, or null when it names none. */
  commits: string | null;
  /** The review report the ledger entry names, only when that file exists and is non-empty. */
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

/** The resumable state recorded at a unit boundary. */
export type ResumeCheckpoint = {
  version: 1;
  planId: string;
  runId: string | null;
  startedAt: string | null;
  /** First unit the ledger does not verify, or null when every declared unit is verified. */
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
  | "resume.invalid-boundary"
  | "resume.operation-mismatch";

/** Causes the read surface reports as a blocked resume rather than an exception. */
export type ResumeBlockCode = Extract<
  ResumeRefusalCode,
  "resume.corrupt" | "resume.ambiguous-operation" | "resume.plan-mismatch"
>;

/** What a resume would do: skip only the verified units, then name the first unfinished one. */
export type ResumeStatus =
  | { status: "complete"; skip: number[]; next: null; unfinished: number[]; evidence: string[]; checkpointFile: string }
  | { status: "resume"; skip: number[]; next: number; unfinished: number[]; evidence: string[]; checkpointFile: string }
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
 * task is a unit; only a `Task N: complete (...)` ledger entry verifies it, and
 * the entry's review pointer is evidence only when that report exists.
 *
 * see skills/mstar-sdd/references/file-handoffs.md § Progress ledger
 */
export function deriveResumeState(input: { planFile: string; sddDir: string }): DerivedResumeState {
  const tasks = planTaskNumbers(input.planFile);
  const completions = new Map(readProgressCompletions(input.sddDir).map((entry) => [entry.task, entry]));
  const units: ResumeUnit[] = [];
  const gaps: ResumeGap[] = [];
  for (const task of tasks) {
    const completion = completions.get(task);
    if (completion === undefined) {
      gaps.push({ task, reason: `progress.md records no "Task ${task}: complete" entry` });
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

/** Input to {@link recordResumeBoundary}. */
export type RecordBoundaryInput = {
  planId: string;
  planFile: string;
  sddDir: string;
  /** The inherited run origin (`MSTAR_RUN_ORIGIN`), or null for a standalone launch. */
  run: { runId: string; startedAt: string } | null;
  phase: ResumeOperationPhase;
  task?: number;
  operationId?: string;
  outcome?: RunOutcomeStatus;
};

/**
 * Record one unit boundary and persist it atomically. A second `started`
 * boundary is refused while an earlier operation is unsettled: its side
 * effects are unknown, so the unit cannot be replayed until the operator
 * reconciles it with a settled boundary carrying the same operation id.
 */
export function recordResumeBoundary(input: RecordBoundaryInput): ResumeCheckpoint {
  const derived = deriveResumeState({ planFile: input.planFile, sddDir: input.sddDir });
  if (derived.tasks.length === 0) {
    throw new ResumeRefusal(
      "resume.plan-unsupported",
      `${input.planFile} declares no Task headings, so the plan has no unit whose boundary could be recorded`,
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
  if (input.task !== undefined && !derived.tasks.includes(input.task)) {
    throw new ResumeRefusal(
      "resume.unknown-task",
      `task ${input.task} is not one of the plan's declared tasks (${derived.tasks.join(", ")})`,
      2,
    );
  }
  if (input.phase === "started" && input.outcome !== undefined) {
    throw new ResumeRefusal("resume.invalid-boundary", "a started boundary records no outcome; pass --outcome only with --phase settled", 2);
  }

  const inFlight = checkpoint?.operation?.phase === "started" ? checkpoint.operation : null;
  let operation: ResumeOperation;
  if (input.phase === "started") {
    if (inFlight !== null) {
      throw new ResumeRefusal(
        "resume.ambiguous-operation",
        `operation ${inFlight.id} for task ${inFlight.task} is recorded as started without a settled outcome \u2014 ` +
          "its side effects are unknown, so neither a replay nor the next unit is safe before it is settled",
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
    if (inFlight !== null && input.operationId !== undefined && input.operationId !== inFlight.id) {
      throw new ResumeRefusal(
        "resume.operation-mismatch",
        `operation ${input.operationId} is not the recorded in-flight operation ${inFlight.id} (task ${inFlight.task})`,
        2,
      );
    }
    const id = input.operationId ?? inFlight?.id;
    if (id === undefined) {
      throw new ResumeRefusal(
        "resume.missing-operation",
        "a settled boundary carries operation identity: pass --operation <id> when no operation is recorded as started",
        2,
      );
    }
    const task = inFlight?.task ?? input.task;
    if (task === undefined) {
      throw new ResumeRefusal("resume.missing-operation", "a settled boundary names its unit: pass --task <n>", 2);
    }
    operation = { id, task, phase: "settled", outcome: input.outcome };
  }
  const nextCheckpoint = checkpointOf(input, derived, operation);
  writeResumeCheckpoint(input.sddDir, nextCheckpoint);
  return nextCheckpoint;
}

/**
 * Rebuild the checkpoint from the current artifacts: the supported recovery for
 * an unreadable checkpoint. A readable checkpoint whose operation is still
 * `started` is refused — dropping that record would make the unit replayable
 * without anyone inspecting its side effects.
 */
export function resetResumeCheckpoint(input: {
  planId: string;
  planFile: string;
  sddDir: string;
  run: { runId: string; startedAt: string } | null;
}): ResumeCheckpoint {
  const derived = deriveResumeState({ planFile: input.planFile, sddDir: input.sddDir });
  if (derived.tasks.length === 0) {
    throw new ResumeRefusal(
      "resume.plan-unsupported",
      `${input.planFile} declares no Task headings, so there is no unit state to rebuild`,
    );
  }
  const existing = readResumeCheckpoint(input.sddDir);
  if (existing.status === "ok" && existing.checkpoint.operation?.phase === "started") {
    const operation = existing.checkpoint.operation;
    throw new ResumeRefusal(
      "resume.ambiguous-operation",
      `operation ${operation.id} for task ${operation.task} is recorded as started without a settled outcome \u2014 ` +
        "inspect the unit's actual effects and record its outcome; reset would discard that record",
    );
  }
  const checkpoint = checkpointOf(input, derived, null);
  writeResumeCheckpoint(input.sddDir, checkpoint);
  return checkpoint;
}

/**
 * Decide what a resume would do. Verified units come from the artifacts read
 * now; the checkpoint contributes the run identity and the operation whose
 * side effects may be unknown. A started operation blocks resume until it is
 * reconciled, and an unreadable checkpoint blocks rather than resetting itself.
 */
export function resumeRun(input: {
  planId: string;
  planFile: string;
  sddDir: string;
  checkpoint?: ResumeCheckpointRead;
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
  const derived = deriveResumeState({ planFile: input.planFile, sddDir: input.sddDir });
  const skip = derived.units.map((unit) => unit.task);
  const unfinished = derived.gaps.map((gap) => gap.task);
  const evidence = derived.units.flatMap((unit) => (unit.review === null ? [] : [unit.review]));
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
  return { status: "resume", skip, next: derived.gaps[0]!.task, unfinished, evidence, checkpointFile };
}
