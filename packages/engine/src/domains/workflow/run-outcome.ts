/**
 * Engine run-outcome module \u2014 the ONE run origin shared by a lead and its
 * children, the declared facts of every enforced limit, and the truthful
 * classification of how a run ended.
 *
 * The module measures nothing. The shared origin, the current host clock
 * reading and the observed facts that ended the run all come from the caller:
 * a measurement the host cannot provide is disclosed as unsupported rather
 * than synthesized, and `task_budget` stays a capacity declaration instead of
 * a fabricated token, turn, or spend counter.
 *
 * Finishing is not passing: a process that ended is `completed` until explicit
 * verification evidence says it passed, and a timeout, cap or quality failure
 * is never a verified pass even when completion was observed too.
 *
 * see docs/adr/implemented/architecture/2026-12-06-zero-ceremony-intent-kernel.md \u00a7 4
 */
import { randomUUID } from "node:crypto";

/** Units a declared remaining capacity may be measured in; no fabricated counter.
 * see docs/adr/implemented/architecture/2026-12-06-zero-ceremony-intent-kernel.md \u00a7 4 */
export type RunLimitUnit = "milliseconds" | "minutes" | "file-opens" | "turns" | "bytes" | "tokens";

/**
 * The Assignment front-matter declaration a limit requires: the field that
 * carries it and the exact edit that supplies it.
 * see skills/mstar-harness-core/references/execution-contract.md
 */
export type RunLimitDeclaration = {
  field: "budget" | "task_budget";
  instruction: string;
};

/**
 * The facts every enforced limit must state (owner, protected purpose,
 * measurement source, recovery) plus the declaration that supplies it.
 * `declaration` is omitted for a limit the host enforces without any
 * Assignment declaration.
 * see docs/adr/implemented/architecture/2026-12-06-zero-ceremony-intent-kernel.md \u00a7 4
 */
export type RunLimit = {
  id: string;
  owner: string;
  purpose: string;
  measurementSource: string;
  recovery: string;
  observableOutcome: string;
  enforcement: "engine" | "external";
  unit?: RunLimitUnit;
  declaration?: RunLimitDeclaration;
};

/**
 * The limits this engine enforces on a run today. A limit that stops a run is
 * resolved from here, so a recorded stop can never carry an ownerless or
 * unrecoverable fact set.
 * see skills/mstar-harness-core/references/execution-contract.md
 */
export const RUN_LIMITS = {
  "review-seat-expansion": {
    id: "review-seat-expansion",
    owner: "project-manager \u2014 tightens the Assignment budget, never widens the core default",
    purpose: "bound read-only review, QC and L2 scope so unchanged scope cannot expand under a seat",
    measurementSource: "the seat's own report: file opens (pinned diff snapshot read excluded) and ONE shared wall clock started at dispatch",
    observableOutcome: "`capped`: the seat returns its earned verdict with `Truncated coverage:` for the unchecked scope; never a verified pass",
    enforcement: "engine",
    recovery: "stop expanding and return the earned verdict with `Truncated coverage:` for the unchecked scope, then route the remainder through a fresh or tightened reviewer assignment as the task-review contract allows \u2014 a capped run is never a verified pass",
    declaration: {
      field: "budget",
      instruction: 'add "budget: <cap> \u2014 may only tighten the default in mstar-harness-core \u00a7 \u5b9a\u5411\u6267\u884c\u4e0e\u9a8c\u8bc1\u8fb9\u754c, never loosen it" to the Assignment front matter',
    },
  },
  "implement-round-capacity": {
    id: "implement-round-capacity",
    owner: "project-manager \u2014 declares one round's capacity in task_budget",
    purpose: "close one implementer round's declared Files list and verification gates without silent scope growth",
    measurementSource: "none \u2014 the declaration is prose capacity, never a measured token, turn, or spend counter",
    observableOutcome: "not observable as a number; the round closes as `completed` / `capped` / `quality_failure`, never conflated",
    enforcement: "engine",
    recovery: "report the unfinished scope and sequence the remainder as a new round with its own task_budget declaration \u2014 an exhausted round is never a verified pass",
    declaration: {
      field: "task_budget",
      instruction: 'add "task_budget: <one implementer round closing the task\'s declared Files list and verification gates> \u2014 capacity contract spec \u00a7 A1/A2" to the Assignment front matter',
    },
  },
  "host-process-timeout": {
    id: "host-process-timeout",
    owner: "the host process supervisor \u2014 terminates the child when the run's wall clock ends",
    purpose: "return control to the lead when a child stops progressing instead of waiting on it indefinitely",
    measurementSource: "the supervisor's own termination report: the signal or exit status it observed",
    observableOutcome: "`timed_out` only when the supervisor reports it; a signal or cancellation resolves to `interrupted`; an unsupervised host reports `unsupported`",
    enforcement: "engine",
    unit: "milliseconds",
    recovery: "report the observed termination and the scope it left unfinished, then relaunch the remainder as a fresh child with its own run origin \u2014 a timed-out run is never a verified pass",
  },
  "host-context-window": {
    id: "host-context-window",
    owner: "the host runtime publishes the measurement in MSTAR_RUN_CAPACITY; the model's context window is the cap",
    purpose: "let a long-running lead or child see how much model context remains before the host compacts or refuses",
    measurementSource: "the host runtime's context-usage reading published before the child spawned (omp: `ExtensionContext.getContextUsage()`, `contextWindow - tokens`); absent \u2192 unsupported",
    recovery: "report the remaining scope and hand the remainder to a fresh child with its own run origin before the window fills \u2014 a capped run is never a verified pass",
    observableOutcome: "`capped` under this limit when the boundary reading is at or below zero; otherwise the remaining context is reported and the run proceeds",
    enforcement: "engine",
    unit: "tokens",
  },
  "pr-review-tier-caps": {
    id: "pr-review-tier-caps",
    owner: "`mstar-audit` PR review, `PR_REVIEW_TIER_BUDGETS` at `packages/engine/src/domains/review-qc/prreview.ts:1994-2017` + `--remaining-minutes`",
    purpose: "one shared wall clock for the whole review, never a fresh budget per seat",
    measurementSource: "`PR_REVIEW_TIER_BUDGETS[tier].wallClockMinutes` (`packages/engine/src/domains/review-qc/prreview.ts`) + `--remaining-minutes` (`packages/commands/src/families/pr-review.ts`); prompt-discipline target + report self-report overrun, not a host-level kill",
    recovery: "degrade stepwise per `mstar-audit` \u00a7 Time budget & degradation ladder / nudge convergence / declare truncated coverage",
    observableOutcome: "the seat's report states its overrun / truncated coverage under `- notes:`; never `timed_out` \u2014 no supervisor kills the seat \u2014 and the verdict contract is unchanged",
    enforcement: "external",
    unit: "minutes",
  },
  "skill-eval-unit-timeout": {
    id: "skill-eval-unit-timeout",
    owner: "the `scripts/skill-eval` runner scheduler, `EvalManifest.timeoutMs` at `scripts/skill-eval/manifest.ts:267,323`",
    purpose: "protect a single eval unit from hanging indefinitely",
    measurementSource: "`EvalManifest.timeoutMs` (report projection `manifest.timeoutMs`, `scripts/skill-eval/report.ts`) + the runner's own spawn timeout",
    recovery: "rerun the unit in a fresh / resumed run dir after fixing the environment; no automatic cap-resume today",
    observableOutcome: "`timed_out` with `timedOut=true` and `infrastructureReason=\"timeout\"`, unit grade `infrastructure_error`; never `capped` and never pass/fail",
    enforcement: "external",
    unit: "milliseconds",
  },
} as const satisfies Record<string, RunLimit>;

/** Identifier of an enforced limit; a stop records one of these, never a free-form name. */
export type RunLimitId = keyof typeof RUN_LIMITS;

const CAPACITY_LIMIT_IDS: readonly RunLimitId[] = ["host-context-window"];

/**
 * The core review budget a dispatch declaration may tighten, never widen: a
 * larger `budget` value is refused instead of projected as a usable limit.
 * see skills/mstar-harness-core/references/execution-contract.md
 */
export const REVIEW_SEAT_BUDGET = { fileOpens: 12, minutes: 10 } as const;

/**
 * Remaining capacity for the current run: a host measurement with its limit
 * and unit, or an explicit disclosure that no measurement exists. `remaining`
 * is finite and may be negative once the run is already over its cap.
 * see docs/adr/implemented/architecture/2026-12-06-zero-ceremony-intent-kernel.md \u00a7 4
 */
export type RunCapacity =
  | { supported: true; limitId: RunLimitId; remaining: number; unit: RunLimitUnit; measurementSource: string }
  | { supported: false; reason: string };

/**
 * The run's resume handle, or the disclosure that this host exposes none.
 * see docs/adr/implemented/architecture/2026-12-06-zero-ceremony-intent-kernel.md \u00a7 4
 */
export type RunResumeHandle =
  | { supported: true; handle: string }
  | { supported: false; reason: string };

/**
 * What a long-running lead or child may state about its resources: the shared
 * origin, elapsed time from that ONE origin, optional remaining capacity, and
 * the resume handle (or its absence). `startedAt` is the ISO-8601 origin the
 * lead and every child share.
 * see docs/adr/implemented/architecture/2026-12-06-zero-ceremony-intent-kernel.md \u00a7 4
 */
export type RunResourceContext = {
  runId: string;
  startedAt: string;
  elapsedMs: number;
  capacity: RunCapacity;
  resume: RunResumeHandle;
};

/**
 * Caller-supplied facts for {@link createRunResourceContext}: the shared
 * origin and the host's current clock reading are required inputs, never
 * read inside the module. `startedAt` is the host-reported origin (epoch
 * milliseconds or ISO-8601) and `now` its current clock reading, injected so
 * no caller or test sleeps for time.
 * see docs/adr/implemented/architecture/2026-12-06-zero-ceremony-intent-kernel.md \u00a7 4
 */
export type RunResourceContextInput = {
  runId: string;
  startedAt: number | string;
  now: number;
  capacity?: RunCapacity;
  resume?: RunResumeHandle;
};

// see docs/adr/implemented/architecture/2026-12-06-zero-ceremony-intent-kernel.md \u00a7 4 \u2014 a context keeps the origin the host reported, so every child computes elapsed from the same instant.
function originMilliseconds(startedAt: number | string): number {
  const origin = typeof startedAt === "number" ? startedAt : Date.parse(startedAt);
  if (!Number.isFinite(origin) || !Number.isFinite(new Date(origin).getTime())) {
    throw new TypeError(`run outcome: the shared run origin is not a timestamp (got ${JSON.stringify(startedAt)}) \u2014 pass the host's run start as epoch milliseconds or ISO-8601`);
  }
  return origin;
}

// see docs/adr/implemented/architecture/2026-12-06-zero-ceremony-intent-kernel.md \u00a7 4 \u2014 absent capacity is disclosed, never defaulted to a number.
function checkedCapacity(capacity: RunCapacity | undefined): RunCapacity {
  if (capacity === undefined) return { supported: false, reason: "this host exposes no remaining-capacity measurement for the run" };
  if (capacity.supported) {
    if (!Number.isFinite(capacity.remaining)) {
      throw new TypeError(`run outcome: remaining capacity for ${JSON.stringify(capacity.limitId)} is not a finite number (got ${JSON.stringify(capacity.remaining)}) \u2014 report the host measurement or set supported: false with the reason`);
    }
    if (capacity.measurementSource.trim() === "") {
      throw new TypeError(`run outcome: remaining capacity for ${JSON.stringify(capacity.limitId)} names no measurement source \u2014 state where the host measured it, or set supported: false with the reason`);
    }
    return capacity;
  }
  if (capacity.reason.trim() === "") {
    throw new TypeError("run outcome: unsupported capacity needs the reason the host cannot measure it \u2014 name the missing measurement instead of leaving it blank");
  }
  return capacity;
}

// see docs/adr/implemented/architecture/2026-12-06-zero-ceremony-intent-kernel.md \u00a7 4 \u2014 an undisclosed or empty resume handle would claim a resume route that does not exist.
function checkedResume(resume: RunResumeHandle | undefined): RunResumeHandle {
  if (resume === undefined) return { supported: false, reason: "this host exposes no run resume handle" };
  if (resume.supported) {
    if (resume.handle.trim() === "") {
      throw new TypeError("run outcome: a supported resume handle cannot be empty \u2014 pass the host's handle, or set supported: false with the reason");
    }
    return resume;
  }
  if (resume.reason.trim() === "") {
    throw new TypeError("run outcome: unsupported resume needs the reason this host cannot resume \u2014 name it instead of leaving it blank");
  }
  return resume;
}

/**
 * Build the run's resource context from the host's shared origin and clock
 * reading. Elapsed time is the single origin delta; a clock reading before the
 * origin is refused rather than reported as a negative or zero duration.
 * see docs/adr/implemented/architecture/2026-12-06-zero-ceremony-intent-kernel.md \u00a7 4
 */
export function createRunResourceContext(input: RunResourceContextInput): RunResourceContext {
  const origin = originMilliseconds(input.startedAt);
  if (!Number.isFinite(input.now)) {
    throw new TypeError(`run outcome: the host clock reading is not a finite number (got ${JSON.stringify(input.now)}) \u2014 pass the host's current epoch milliseconds`);
  }
  const elapsedMs = input.now - origin;
  if (elapsedMs < 0) {
    throw new TypeError(`run outcome: the host clock is ${-elapsedMs} ms behind the shared run origin \u2014 re-read both from the host clock instead of reporting a negative elapsed time`);
  }
  return {
    runId: input.runId,
    startedAt: new Date(origin).toISOString(),
    elapsedMs,
    capacity: checkedCapacity(input.capacity),
    resume: checkedResume(input.resume),
  };
}

/** The child-environment field carrying the ONE run origin the parent minted at launch.
 * see packages/commands/src/families/process.ts (sdd.exec) */
export const RUN_ORIGIN_ENV = "MSTAR_RUN_ORIGIN";

export const RUN_CAPACITY_ENV = "MSTAR_RUN_CAPACITY";

/** The ONE origin a lead and every child share: which run it is, and when it started. */
export type RunOrigin = { runId: string; startedAt: string };

/** Mint the origin of a new run. The lead's `session.run` is the one automatic
 * caller; a child launch never mints one.
 * see packages/commands/src/families/session.ts (session.run) */
export function mintRunOrigin(): RunOrigin {
  return { runId: randomUUID(), startedAt: new Date().toISOString() };
}

/**
 * Read the run origin this process was launched with, or `undefined` when it
 * was launched outside a run. A child derives its own elapsed time from this
 * ONE instant rather than minting a second origin the lead never saw.
 * see packages/commands/src/families/process.ts (sdd.exec)
 */
export function readRunOrigin(env: Readonly<Record<string, string | undefined>>): RunOrigin | undefined {
  const raw = env[RUN_ORIGIN_ENV];
  if (raw === undefined) return undefined;
  let decoded: unknown;
  try {
    decoded = JSON.parse(raw);
  } catch {
    throw new TypeError(`run outcome: ${RUN_ORIGIN_ENV} is not JSON (got ${JSON.stringify(raw)}) \u2014 read the launch origin the parent published instead of rewriting it`);
  }
  if (decoded === null || typeof decoded !== "object" || Array.isArray(decoded)) {
    throw new TypeError(`run outcome: ${RUN_ORIGIN_ENV} must hold a JSON object with runId and startedAt (got ${JSON.stringify(raw)})`);
  }
  const { runId, startedAt } = decoded as { runId?: unknown; startedAt?: unknown };
  if (typeof runId !== "string" || runId.trim() === "") {
    throw new TypeError(`run outcome: ${RUN_ORIGIN_ENV} carries no runId \u2014 read the origin the parent published`);
  }
  if (typeof startedAt !== "string" && typeof startedAt !== "number") {
    throw new TypeError(`run outcome: ${RUN_ORIGIN_ENV} carries no startedAt \u2014 read the origin the parent published`);
  }
  return { runId, startedAt: new Date(originMilliseconds(startedAt)).toISOString() };
}

export function readRunCapacity(env: Readonly<Record<string, string | undefined>>): RunCapacity | undefined {
  const raw = env[RUN_CAPACITY_ENV];
  if (raw === undefined) return undefined;
  let decoded: unknown;
  try {
    decoded = JSON.parse(raw);
  } catch {
    throw new TypeError(`run outcome: ${RUN_CAPACITY_ENV} is not JSON (got ${JSON.stringify(raw)}) \u2014 publish the one-line JSON capacity the host measured`);
  }
  if (decoded === null || typeof decoded !== "object" || Array.isArray(decoded)) {
    throw new TypeError(`run outcome: ${RUN_CAPACITY_ENV} must hold a JSON object with limitId, remaining, unit and measurementSource (got ${JSON.stringify(raw)})`);
  }
  const { limitId, remaining, unit, measurementSource } = decoded as {
    limitId?: unknown;
    remaining?: unknown;
    unit?: unknown;
    measurementSource?: unknown;
  };
  if (typeof limitId !== "string" || !Object.prototype.hasOwnProperty.call(RUN_LIMITS, limitId)) {
    throw new TypeError(`run outcome: ${RUN_CAPACITY_ENV} limitId ${JSON.stringify(limitId)} is not a known RUN_LIMITS id \u2014 publish only a limit from RUN_LIMITS`);
  }
  const limit: RunLimit = RUN_LIMITS[limitId as RunLimitId];
  if (limit.enforcement === "external") {
    throw new TypeError(`run outcome: ${RUN_CAPACITY_ENV} limitId ${JSON.stringify(limitId)} is enforced externally, not by the engine \u2014 publish only an engine-enforced limit`);
  }
  if (!CAPACITY_LIMIT_IDS.includes(limitId as RunLimitId)) {
    throw new TypeError(`run outcome: ${RUN_CAPACITY_ENV} limitId ${JSON.stringify(limitId)} is not a capacity limit \u2014 publish only a limit whose remaining capacity the engine caps (${CAPACITY_LIMIT_IDS.join(", ")})`);
  }
  if (typeof remaining !== "number" || !Number.isFinite(remaining)) {
    throw new TypeError(`run outcome: ${RUN_CAPACITY_ENV} remaining must be a finite number (got ${JSON.stringify(remaining)}) \u2014 publish the numeric remaining the host measured`);
  }
  if (limit.unit === undefined || unit !== limit.unit) {
    throw new TypeError(`run outcome: ${RUN_CAPACITY_ENV} unit ${JSON.stringify(unit)} does not match the unit ${JSON.stringify(limit.unit ?? null)} declared for limit ${JSON.stringify(limitId)} \u2014 publish the unit that limit measures`);
  }
  if (typeof measurementSource !== "string" || measurementSource.trim() === "") {
    throw new TypeError(`run outcome: ${RUN_CAPACITY_ENV} measurementSource must be a non-blank string naming where the host measured the capacity`);
  }
  return { supported: true, limitId: limitId as RunLimitId, remaining, unit: limit.unit, measurementSource };
}

/**
 * How a run ended. `timed_out`, `capped` and `quality_failure` are stops,
 * `interrupted` is a process the caller or a signal ended, `verified` is the
 * only pass, and `completed` is a process that ended without verification.
 * When one run observes several facts, the first status present in
 * `timed_out` > `capped` > `quality_failure` > `interrupted` > `verified` >
 * `completed` wins, so a stop or an interruption can never be reported as a
 * pass.
 */
export type RunOutcomeStatus = "timed_out" | "capped" | "quality_failure" | "interrupted" | "verified" | "completed";

/**
 * One fact the caller observed about how the run ended. Facts compete: a
 * process can finish while a cap, a timeout or a failed check was also seen,
 * so every fact is kept and the status resolves by precedence. `completed`
 * says only that the process ended; `interrupted` is the signal or
 * cancellation that ended it, never a timeout the supervisor did not report;
 * `verified` carries the evidence that says the run passed.
 * see docs/adr/implemented/architecture/2026-12-06-zero-ceremony-intent-kernel.md § 4
 */
export type RunObservation =
  | { kind: "completed" }
  | { kind: "verified"; evidence: string }
  | { kind: "timeout"; observed: string; limitId?: RunLimitId }
  | { kind: "cap"; limitId: RunLimitId; observed: string }
  | { kind: "quality"; observed: string }
  | { kind: "interrupted"; observed: string };

/** An enforced limit that ended the run, with the facts the observer recorded. */
export type RunLimitRecord = RunLimit & { observed: string };

/** The truthful end of a run: the highest-precedence status, the limits that stopped it, and every observed fact. */
export type RunOutcome = {
  status: RunOutcomeStatus;
  limits: readonly RunLimitRecord[];
  observations: readonly RunObservation[];
};

/**
 * What the host's process supervisor could report about the stop it enforced.
 * `supported: false` is a disclosure, never a silent gap: the supervisor
 * reports no cap or wall-clock timeout, so a termination signal stays the
 * observed signal and is never inferred to be a timeout.
 * see skills/mstar-harness-core/references/execution-contract.md
 */
export type RunSupervision =
  | { supported: true; timeout: { observed: string } }
  | { supported: false; reason: string };

/**
 * A declared amount of run capacity, paired with whether the Assignment
 * declares it. Carries no measurement \u2014 the projection reads no clock.
 * see skills/mstar-harness-core/references/execution-contract.md
 */
export type DeclaredRunLimit = RunLimit & { declared: boolean };

// see docs/adr/implemented/architecture/2026-12-06-zero-ceremony-intent-kernel.md \u00a7 4 \u2014 a stop recorded without its limit's facts or the observed value would be a fabricated measurement.
function limitRecord(limitId: RunLimitId, observed: string): RunLimitRecord {
  const limit = RUN_LIMITS[limitId];
  if (limit === undefined) {
    throw new TypeError(`run outcome: unknown limit ${JSON.stringify(limitId)} \u2014 record a stop against one of ${Object.keys(RUN_LIMITS).join(", ")}`);
  }
  if (limit.enforcement === "external") {
    throw new TypeError(`run outcome: limit ${JSON.stringify(limitId)} is externally enforced \u2014 the owning module reports its outcome, never an engine stop`);
  }
  if (observed.trim() === "") {
    throw new TypeError(`run outcome: limit ${JSON.stringify(limitId)} needs the observed stop (for example "12 file opens") \u2014 report what the host or seat measured`);
  }
  return { ...limit, observed };
}

// see docs/adr/implemented/architecture/2026-12-06-zero-ceremony-intent-kernel.md \u00a7 4 \u2014 the status competing observations resolve to: a stop outranks a pass, and only evidence outranks bare completion.
const PRECEDENCE = ["timed_out", "capped", "quality_failure", "interrupted", "verified", "completed"] as const satisfies readonly RunOutcomeStatus[];
const STATUS_BY_KIND: Record<RunObservation["kind"], RunOutcomeStatus> = {
  timeout: "timed_out",
  cap: "capped",
  quality: "quality_failure",
  interrupted: "interrupted",
  verified: "verified",
  completed: "completed",
};

/**
 * The stops the host's own boundary observed when the unit ended: a measured
 * remaining capacity at or below zero is the cap, the supervisor's report is
 * the timeout, and a child that ended with neither completed. A measurement
 * the host did not take emits nothing; nothing is inferred from elapsed time.
 * see docs/adr/implemented/architecture/2026-12-06-zero-ceremony-intent-kernel.md \u00a7 4
 */
export function observeRunBoundary(input: {
  context: RunResourceContext;
  supervision: RunSupervision;
  ended: boolean;
}): RunObservation[] {
  const observations: RunObservation[] = [];
  const { capacity } = input.context;
  if (capacity.supported && capacity.remaining <= 0) {
    observations.push({
      kind: "cap",
      limitId: capacity.limitId,
      observed: `${capacity.remaining} ${capacity.unit} remaining for ${capacity.limitId} \u2014 ${capacity.measurementSource}`,
    });
  }
  if (input.supervision.supported) observations.push({ kind: "timeout", observed: input.supervision.timeout.observed });
  if (input.ended) observations.push({ kind: "completed" });
  return observations;
}

/**
 * Classify the facts observed at the end of a run. Every fact is retained; the
 * status is the highest-precedence one, so completion never hides a cap, a
 * timeout or a failed check. A timeout keeps the limit it names, or the host
 * supervisor's own limit facts when the run declared none.
 * see docs/adr/implemented/architecture/2026-12-06-zero-ceremony-intent-kernel.md \u00a7 4
 */
export function classifyRunOutcome(observations: readonly RunObservation[]): RunOutcome {
  if (observations.length === 0) {
    throw new TypeError("run outcome: a run with no observed fact has no outcome \u2014 report at least one of completed, verified, timeout, cap or quality");
  }
  const limits: RunLimitRecord[] = [];
  for (const observation of observations) {
    if (observation.kind === "cap") limits.push(limitRecord(observation.limitId, observation.observed));
    else if (observation.kind === "timeout") limits.push(limitRecord(observation.limitId ?? "host-process-timeout", observation.observed));
    else if (observation.kind === "quality" && observation.observed.trim() === "") {
      throw new TypeError('run outcome: a quality failure needs the observation that failed (for example "the lint gate exited 1") \u2014 report what the check measured');
    } else if (observation.kind === "interrupted" && observation.observed.trim() === "") {
      throw new TypeError('run outcome: an interrupted run needs the signal or cancellation that ended it (for example "SIGTERM terminated the child") \u2014 report what was observed');
    } else if (observation.kind === "verified" && observation.evidence.trim() === "") {
      throw new TypeError("run outcome: a verified pass needs the evidence that says so \u2014 a completed process alone is not a verified pass");
    }
  }
  const observed = new Set(observations.map((observation) => STATUS_BY_KIND[observation.kind]));
  const status = PRECEDENCE.find((candidate) => observed.has(candidate))!;
  return { status, limits, observations: [...observations] };
}

/**
 * Only a run whose verification evidence says it passed is a verified pass:
 * a process that merely ended is not one, and neither is a capped, timed-out,
 * interrupted or quality-failed run that also completed.
 * see docs/adr/implemented/architecture/2026-12-06-zero-ceremony-intent-kernel.md § 4
 */
export function isVerifiedPass(outcome: RunOutcome): boolean {
  return outcome.status === "verified";
}
