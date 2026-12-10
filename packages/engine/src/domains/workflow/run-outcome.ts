/**
 * Engine run-outcome module \u2014 the ONE run origin shared by a lead and its
 * children, the declared facts of every enforced limit, and the truthful
 * classification of how a run ended.
 *
 * The module measures nothing. The shared origin, the current host clock
 * reading and the observed stop all come from the caller: a measurement the
 * host cannot provide is disclosed as unsupported rather than synthesized,
 * and `task_budget` stays a capacity declaration instead of a fabricated
 * token, turn, or spend counter.
 *
 * see docs/adr/proposed/architecture/2026-12-06-zero-ceremony-intent-kernel.md \u00a7 4
 */

/** Units a declared remaining capacity may be measured in; no fabricated counter.
 * see docs/adr/proposed/architecture/2026-12-06-zero-ceremony-intent-kernel.md \u00a7 4 */
export type RunLimitUnit = "milliseconds" | "minutes" | "file-opens" | "turns" | "bytes";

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
 * see docs/adr/proposed/architecture/2026-12-06-zero-ceremony-intent-kernel.md \u00a7 4
 */
export type RunLimit = {
  id: string;
  owner: string;
  purpose: string;
  measurementSource: string;
  recovery: string;
  declaration: RunLimitDeclaration;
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
    recovery: "stop expanding and return the earned verdict with `Truncated coverage:` for the unchecked scope, then dispatch a fresh seat over the remainder with a tightened budget \u2014 a capped run is never a verified pass",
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
    recovery: "report the unfinished scope and sequence the remainder as a new round with its own task_budget declaration \u2014 an exhausted round is never a verified pass",
    declaration: {
      field: "task_budget",
      instruction: 'add "task_budget: <one implementer round closing the task\'s declared Files list and verification gates> \u2014 capacity contract spec \u00a7 A1/A2" to the Assignment front matter',
    },
  },
} as const satisfies Record<string, RunLimit>;

/** Identifier of an enforced limit; a stop records one of these, never a free-form name. */
export type RunLimitId = keyof typeof RUN_LIMITS;

/**
 * Remaining capacity for the current run: a host measurement with its limit
 * and unit, or an explicit disclosure that no measurement exists. `remaining`
 * is finite and may be negative once the run is already over its cap.
 * see docs/adr/proposed/architecture/2026-12-06-zero-ceremony-intent-kernel.md \u00a7 4
 */
export type RunCapacity =
  | { supported: true; limitId: RunLimitId; remaining: number; unit: RunLimitUnit; measurementSource: string }
  | { supported: false; reason: string };

/**
 * The run's resume handle, or the disclosure that this host exposes none.
 * see docs/adr/proposed/architecture/2026-12-06-zero-ceremony-intent-kernel.md \u00a7 4
 */
export type RunResumeHandle =
  | { supported: true; handle: string }
  | { supported: false; reason: string };

/**
 * What a long-running lead or child may state about its resources: the shared
 * origin, elapsed time from that ONE origin, optional remaining capacity, and
 * the resume handle (or its absence).
 * see docs/adr/proposed/architecture/2026-12-06-zero-ceremony-intent-kernel.md \u00a7 4
 */
export type RunResourceContext = {
  runId: string;
  /** ISO-8601 timestamp of the ONE origin shared by the lead and every child. */
  startedAt: string;
  elapsedMs: number;
  capacity: RunCapacity;
  resume: RunResumeHandle;
};

/**
 * Caller-supplied facts for {@link createRunResourceContext}: the shared
 * origin and the host's current clock reading are required inputs, never
 * read inside the module.
 * see docs/adr/proposed/architecture/2026-12-06-zero-ceremony-intent-kernel.md \u00a7 4
 */
export type RunResourceContextInput = {
  runId: string;
  /** Host-reported origin: epoch milliseconds or an ISO-8601 timestamp. */
  startedAt: number | string;
  /** Host clock reading for "now", injected so no caller or test sleeps for time. */
  now: number;
  capacity?: RunCapacity;
  resume?: RunResumeHandle;
};

// see docs/adr/proposed/architecture/2026-12-06-zero-ceremony-intent-kernel.md \u00a7 4 \u2014 a context keeps the origin the host reported, so every child computes elapsed from the same instant.
function originMilliseconds(startedAt: number | string): number {
  const origin = typeof startedAt === "number" ? startedAt : Date.parse(startedAt);
  if (!Number.isFinite(origin) || !Number.isFinite(new Date(origin).getTime())) {
    throw new TypeError(`run outcome: the shared run origin is not a timestamp (got ${JSON.stringify(startedAt)}) \u2014 pass the host's run start as epoch milliseconds or ISO-8601`);
  }
  return origin;
}

// see docs/adr/proposed/architecture/2026-12-06-zero-ceremony-intent-kernel.md \u00a7 4 \u2014 absent capacity is disclosed, never defaulted to a number.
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

// see docs/adr/proposed/architecture/2026-12-06-zero-ceremony-intent-kernel.md \u00a7 4 \u2014 an undisclosed or empty resume handle would claim a resume route that does not exist.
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
 * see docs/adr/proposed/architecture/2026-12-06-zero-ceremony-intent-kernel.md \u00a7 4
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

/** How a run ended; `capped` and `timed_out` are never ordinary success or quality failure. */
export type RunOutcomeStatus = "completed" | "capped" | "timed_out" | "quality_failure";

/**
 * The caller-observed stop. `cap` names the enforced limit that was reached,
 * `timeout` is the host's process termination, and neither is inferred from
 * elapsed time.
 * see docs/adr/proposed/architecture/2026-12-06-zero-ceremony-intent-kernel.md \u00a7 4
 */
export type RunStop =
  | { kind: "completed" }
  | { kind: "cap"; limitId: RunLimitId; observed: string }
  | { kind: "timeout"; observed: string; limitId?: RunLimitId }
  | { kind: "quality" };

/** An enforced limit that ended the run, with the facts the observer recorded. */
export type RunLimitRecord = RunLimit & { observed: string };

/** The truthful end of a run: its status plus every enforced limit that stopped it. */
export type RunOutcome = {
  status: RunOutcomeStatus;
  limits: readonly RunLimitRecord[];
};

/**
 * A declared amount of run capacity, paired with whether the Assignment
 * declares it. Carries no measurement \u2014 the projection reads no clock.
 * see skills/mstar-harness-core/references/execution-contract.md
 */
export type DeclaredRunLimit = RunLimit & { declared: boolean };

// see docs/adr/proposed/architecture/2026-12-06-zero-ceremony-intent-kernel.md \u00a7 4 \u2014 a stop recorded without its limit's facts or the observed value would be a fabricated measurement.
function limitRecord(limitId: RunLimitId, observed: string): RunLimitRecord {
  const limit = RUN_LIMITS[limitId];
  if (limit === undefined) {
    throw new TypeError(`run outcome: unknown limit ${JSON.stringify(limitId)} \u2014 record a stop against one of ${Object.keys(RUN_LIMITS).join(", ")}`);
  }
  if (observed.trim() === "") {
    throw new TypeError(`run outcome: limit ${JSON.stringify(limitId)} needs the observed stop (for example "12 file opens") \u2014 report what the host or seat measured`);
  }
  return { ...limit, observed };
}

/**
 * Classify an observed stop into a {@link RunOutcome}. Completed and quality
 * failure carry no limit; a cap or timeout keeps the limits that ended it.
 * see docs/adr/proposed/architecture/2026-12-06-zero-ceremony-intent-kernel.md \u00a7 4
 */
export function classifyRunOutcome(stop: RunStop): RunOutcome {
  switch (stop.kind) {
    case "completed":
      return { status: "completed", limits: [] };
    case "quality":
      return { status: "quality_failure", limits: [] };
    case "cap":
      return { status: "capped", limits: [limitRecord(stop.limitId, stop.observed)] };
    case "timeout":
      return { status: "timed_out", limits: stop.limitId === undefined ? [] : [limitRecord(stop.limitId, stop.observed)] };
  }
}

/**
 * Only a completed run is a verified pass; a capped or timed-out run is not,
 * however much of its scope it covered.
 * see docs/adr/proposed/architecture/2026-12-06-zero-ceremony-intent-kernel.md \u00a7 4
 */
export function isVerifiedPass(outcome: RunOutcome): boolean {
  return outcome.status === "completed";
}
