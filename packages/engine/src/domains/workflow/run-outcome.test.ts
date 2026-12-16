/**
 * run-outcome — the shared run origin, the declared facts of every enforced
 * limit, and truthful outcome classification. Every case injects the clock:
 * no test sleeps, and no expectation pins a version or a wall-clock reading.
 *
 * see docs/adr/implemented/architecture/2026-12-06-zero-ceremony-intent-kernel.md § 4
 */
import { describe, expect, test } from "bun:test";
import {
  RUN_CAPACITY_ENV,
  RUN_LIMITS,
  RUN_ORIGIN_ENV,
  classifyRunOutcome,
  createRunResourceContext,
  isVerifiedPass,
  observeRunBoundary,
  readRunCapacity,
  readRunOrigin,
  type RunLimitId,
  type RunObservation,
  type RunResourceContext,
  type RunSupervision,
} from "./run-outcome.js";

describe("createRunResourceContext", () => {
  test("derives elapsed time from ONE shared origin on the injected host clock", () => {
    const context = createRunResourceContext({
      runId: "run-1",
      startedAt: "2026-12-10T10:00:00.000Z",
      now: Date.parse("2026-12-10T10:04:30.000Z"),
    });
    expect(context).toEqual({
      runId: "run-1",
      startedAt: "2026-12-10T10:00:00.000Z",
      elapsedMs: 270_000,
      capacity: { supported: false, reason: "this host exposes no remaining-capacity measurement for the run" },
      resume: { supported: false, reason: "this host exposes no run resume handle" },
    });
  });

  test("normalizes an epoch-millisecond origin to the ISO timestamp children share", () => {
    const context = createRunResourceContext({ runId: "run-2", startedAt: 1_000, now: 61_000 });
    expect(context.startedAt).toBe(new Date(1_000).toISOString());
    expect(context.elapsedMs).toBe(60_000);
  });

  test("carries a measured capacity and resume handle unchanged", () => {
    const context = createRunResourceContext({
      runId: "run-3",
      startedAt: 0,
      now: 1,
      capacity: { supported: true, limitId: "review-seat-expansion", remaining: 7, unit: "file-opens", measurementSource: "seat report" },
      resume: { supported: true, handle: "sdd:task-2" },
    });
    expect(context.capacity).toEqual({ supported: true, limitId: "review-seat-expansion", remaining: 7, unit: "file-opens", measurementSource: "seat report" });
    expect(context.resume).toEqual({ supported: true, handle: "sdd:task-2" });
  });

  test("discloses unsupported capacity and resume with their reasons", () => {
    const context = createRunResourceContext({
      runId: "run-4",
      startedAt: 0,
      now: 1,
      capacity: { supported: false, reason: "host reports no quota" },
      resume: { supported: false, reason: "host has no checkpoint route" },
    });
    expect(context.capacity).toEqual({ supported: false, reason: "host reports no quota" });
    expect(context.resume).toEqual({ supported: false, reason: "host has no checkpoint route" });
  });

  test("refuses a clock reading before the shared origin instead of reporting a negative elapsed time", () => {
    expect(() => createRunResourceContext({ runId: "run-5", startedAt: 10_000, now: 9_000 })).toThrow(/behind the shared run origin/);
  });

  test("refuses a non-timestamp origin and a non-finite clock reading", () => {
    expect(() => createRunResourceContext({ runId: "run-6", startedAt: "yesterday", now: 1 })).toThrow(/not a timestamp/);
    expect(() => createRunResourceContext({ runId: "run-6", startedAt: 0, now: Number.NaN })).toThrow(/not a finite number/);
  });

  test("refuses an unmeasured capacity or an empty resume claim instead of fabricating one", () => {
    expect(() => createRunResourceContext({
      runId: "run-7", startedAt: 0, now: 1,
      capacity: { supported: true, limitId: "implement-round-capacity", remaining: Number.POSITIVE_INFINITY, unit: "turns", measurementSource: "seat report" },
    })).toThrow(/not a finite number/);
    expect(() => createRunResourceContext({
      runId: "run-7", startedAt: 0, now: 1,
      capacity: { supported: false, reason: " " },
    })).toThrow(/needs the reason/);
    expect(() => createRunResourceContext({ runId: "run-7", startedAt: 0, now: 1, resume: { supported: true, handle: "" } })).toThrow(/cannot be empty/);
  });
});

describe("readRunOrigin", () => {
  test("returns the launch origin the parent published, normalized to the shared ISO start", () => {
    expect(readRunOrigin({ [RUN_ORIGIN_ENV]: JSON.stringify({ runId: "run-9", startedAt: 1_000 }) }))
      .toEqual({ runId: "run-9", startedAt: new Date(1_000).toISOString() });
  });

  test("returns nothing when the process was launched outside a run", () => {
    expect(readRunOrigin({})).toBeUndefined();
  });

  test("refuses a corrupted origin instead of letting a child mint a second one", () => {
    expect(() => readRunOrigin({ [RUN_ORIGIN_ENV]: "{ not json" })).toThrow(/not JSON/);
    expect(() => readRunOrigin({ [RUN_ORIGIN_ENV]: JSON.stringify({ startedAt: 1_000 }) })).toThrow(/no runId/);
    expect(() => readRunOrigin({ [RUN_ORIGIN_ENV]: JSON.stringify({ runId: "run-9" }) })).toThrow(/no startedAt/);
    expect(() => readRunOrigin({ [RUN_ORIGIN_ENV]: JSON.stringify({ runId: "run-9", startedAt: "yesterday" }) })).toThrow(/not a timestamp/);
  });
});

describe("readRunCapacity", () => {
  const published = (overrides: Record<string, unknown> = {}): string =>
    JSON.stringify({
      limitId: "host-context-window",
      remaining: 80_000,
      unit: "tokens",
      measurementSource: "omp ExtensionContext.getContextUsage()",
      ...overrides,
    });

  const expectCapacityRefusal = (raw: string, cause: RegExp): void => {
    let thrown: unknown;
    try {
      readRunCapacity({ [RUN_CAPACITY_ENV]: raw });
    } catch (error) {
      thrown = error;
    }
    expect(thrown).toBeInstanceOf(TypeError);
    expect((thrown as Error).message).toMatch(/^run outcome: /);
    expect((thrown as Error).message).toMatch(cause);
  };

  test("returns the measured capacity the host published, including a negative remaining", () => {
    expect(readRunCapacity({ [RUN_CAPACITY_ENV]: published() })).toEqual({
      supported: true,
      limitId: "host-context-window",
      remaining: 80_000,
      unit: "tokens",
      measurementSource: "omp ExtensionContext.getContextUsage()",
    });
    expect(readRunCapacity({ [RUN_CAPACITY_ENV]: published({ remaining: -5 }) })).toEqual({
      supported: true,
      limitId: "host-context-window",
      remaining: -5,
      unit: "tokens",
      measurementSource: "omp ExtensionContext.getContextUsage()",
    });
  });

  test("returns nothing when the host published no capacity", () => {
    expect(readRunCapacity({})).toBeUndefined();
  });

  test("refuses a non-JSON value", () => {
    expectCapacityRefusal("{ not json", /not JSON/);
  });

  test("refuses a non-object value", () => {
    for (const raw of ["null", "[]", '"text"']) {
      expectCapacityRefusal(raw, /JSON object/);
    }
  });

  test("refuses an unknown limitId", () => {
    expectCapacityRefusal(published({ limitId: "not-a-limit" }), /limitId "not-a-limit" is not a known/);
  });

  test("refuses an externally enforced limitId", () => {
    expectCapacityRefusal(published({ limitId: "pr-review-tier-caps", unit: "minutes" }), /enforced externally/);
    expectCapacityRefusal(published({ limitId: "skill-eval-unit-timeout", unit: "milliseconds" }), /enforced externally/);
  });

  test("refuses an engine-enforced limit that is not capacity-capable", () => {
    expectCapacityRefusal(
      published({ limitId: "host-process-timeout", remaining: 0, unit: "milliseconds" }),
      /limitId "host-process-timeout" is not a capacity limit/,
    );
  });

  test("refuses a non-finite remaining value", () => {
    expectCapacityRefusal(
      '{"limitId":"host-context-window","remaining":1e400,"unit":"tokens","measurementSource":"omp getContextUsage()"}',
      /remaining must be a finite number/,
    );
    expectCapacityRefusal(published({ remaining: "80000" }), /remaining must be a finite number/);
  });

  test("refuses a unit other than the limit's own", () => {
    expectCapacityRefusal(published({ unit: "bytes" }), /unit "bytes" does not match/);
  });

  test("refuses a blank measurementSource", () => {
    expectCapacityRefusal(published({ measurementSource: "" }), /measurementSource/);
    expectCapacityRefusal(published({ measurementSource: "   " }), /measurementSource/);
  });
});

describe("classifyRunOutcome", () => {
  test("a completed process is not a verified pass until verification evidence says so", () => {
    const completed = classifyRunOutcome([{ kind: "completed" }]);
    expect(completed.status).toBe("completed");
    expect(isVerifiedPass(completed)).toBe(false);
    const verified = classifyRunOutcome([
      { kind: "completed" },
      { kind: "verified", evidence: "task-1 gates: lint, build and the three scoped suites passed" },
    ]);
    expect(verified.status).toBe("verified");
    expect(isVerifiedPass(verified)).toBe(true);
  });

  test("a reached cap keeps the limit's observed stop and the recovery its consumer must perform", () => {
    const outcome = classifyRunOutcome([{ kind: "cap", limitId: "review-seat-expansion", observed: "12 file opens" }]);
    expect(outcome.status).toBe("capped");
    expect(outcome.limits.map((limit) => [limit.id, limit.observed])).toEqual([["review-seat-expansion", "12 file opens"]]);
    expect(outcome.limits[0]!.recovery).toContain("Truncated coverage:");
    expect(outcome.limits[0]!.recovery).toContain("fresh or tightened");
    expect(isVerifiedPass(outcome)).toBe(false);
  });

  test("a host timeout keeps its observation and the host limit's facts when the run declared no limit", () => {
    const outcome = classifyRunOutcome([{ kind: "timeout", observed: "SIGKILL after the wall clock ended" }]);
    expect(outcome.status).toBe("timed_out");
    expect(outcome.limits.map((limit) => [limit.id, limit.observed])).toEqual([["host-process-timeout", "SIGKILL after the wall clock ended"]]);
    expect(outcome.limits[0]!.recovery).toContain("relaunch the remainder");
    expect(isVerifiedPass(outcome)).toBe(false);
  });

  test("a timeout that ended at a declared limit keeps that limit's facts", () => {
    const outcome = classifyRunOutcome([{ kind: "timeout", limitId: "implement-round-capacity", observed: "host killed the process at the round boundary" }]);
    expect(outcome.status).toBe("timed_out");
    expect(outcome.limits.map((limit) => [limit.id, limit.observed])).toEqual([["implement-round-capacity", "host killed the process at the round boundary"]]);
  });

  test("competing observations are all retained, and a stop outranks completion and verification", () => {
    const observations: RunObservation[] = [
      { kind: "completed" },
      { kind: "verified", evidence: "the review report was posted" },
      { kind: "cap", limitId: "review-seat-expansion", observed: "12 file opens" },
      { kind: "timeout", observed: "SIGTERM from the supervisor" },
    ];
    const outcome = classifyRunOutcome(observations);
    expect(outcome.status).toBe("timed_out");
    expect(outcome.observations).toEqual(observations);
    expect(outcome.limits.map((limit) => limit.id)).toEqual(["review-seat-expansion", "host-process-timeout"]);
    expect(isVerifiedPass(outcome)).toBe(false);
  });

  test("without a timeout, a cap outranks a failed check and both outrank verification", () => {
    expect(classifyRunOutcome([
      { kind: "verified", evidence: "partial report" },
      { kind: "quality", observed: "the lint gate exited 1" },
      { kind: "cap", limitId: "implement-round-capacity", observed: "the round's declared Files list closed" },
    ]).status).toBe("capped");
    expect(classifyRunOutcome([
      { kind: "completed" },
      { kind: "verified", evidence: "partial report" },
      { kind: "quality", observed: "the lint gate exited 1" },
    ]).status).toBe("quality_failure");
  });

  test("a termination signal is an interruption, never a timeout", () => {
    const interrupted = classifyRunOutcome([{ kind: "interrupted", observed: "SIGSEGV terminated the child" }]);
    expect(interrupted.status).toBe("interrupted");
    expect(interrupted.limits).toEqual([]);
    expect(interrupted.observations).toEqual([{ kind: "interrupted", observed: "SIGSEGV terminated the child" }]);
    expect(isVerifiedPass(interrupted)).toBe(false);
    expect(classifyRunOutcome([
      { kind: "interrupted", observed: "SIGTERM from the caller" },
      { kind: "verified", evidence: "the partial report was posted" },
    ]).status).toBe("interrupted");
    expect(classifyRunOutcome([
      { kind: "interrupted", observed: "SIGKILL terminated the child" },
      { kind: "timeout", observed: "the supervisor's wall clock ended the child" },
    ]).status).toBe("timed_out");
  });

  test("an unknown limit, a missing observation or no observation at all refuses instead of recording an ownerless run", () => {
    expect(() => classifyRunOutcome([{ kind: "cap", limitId: "made-up" as RunLimitId, observed: "5 things" }])).toThrow(/unknown limit/);
    expect(() => classifyRunOutcome([{ kind: "cap", limitId: "review-seat-expansion", observed: "  " }])).toThrow(/needs the observed stop/);
    expect(() => classifyRunOutcome([{ kind: "quality", observed: " " }])).toThrow(/needs the observation that failed/);
    expect(() => classifyRunOutcome([{ kind: "interrupted", observed: " " }])).toThrow(/needs the signal or cancellation/);
    expect(() => classifyRunOutcome([{ kind: "verified", evidence: " " }])).toThrow(/needs the evidence/);
    expect(() => classifyRunOutcome([])).toThrow(/no observed fact/);
  });

  test("every enforced limit states its owner, purpose, measurement source, observable outcome and recovery", () => {
    for (const limit of Object.values(RUN_LIMITS)) {
      expect([limit.owner, limit.purpose, limit.measurementSource, limit.observableOutcome, limit.recovery].every((fact) => fact.trim() !== "")).toBe(true);
      expect(["engine", "external"]).toContain(limit.enforcement);
    }
  });

  test("only the Assignment-governed limits declare a front-matter field; the host timeout needs none", () => {
    expect(Object.fromEntries(Object.entries(RUN_LIMITS).map(([id, limit]) => [id, "declaration" in limit ? limit.declaration.field : null]))).toEqual({
      "review-seat-expansion": "budget",
      "implement-round-capacity": "task_budget",
      "host-process-timeout": null,
      "host-context-window": null,
      "pr-review-tier-caps": null,
      "skill-eval-unit-timeout": null,
    });
  });

  test("F2-6 catalog: units are declared where one unit applies and externally enforced limits refuse an engine stop", () => {
    expect(RUN_LIMITS["host-context-window"].unit).toBe("tokens");
    expect(RUN_LIMITS["pr-review-tier-caps"].unit).toBe("minutes");
    expect(RUN_LIMITS["skill-eval-unit-timeout"].unit).toBe("milliseconds");
    expect(RUN_LIMITS["host-process-timeout"].unit).toBe("milliseconds");
    expect("unit" in RUN_LIMITS["review-seat-expansion"]).toBe(false);
    expect("unit" in RUN_LIMITS["implement-round-capacity"]).toBe(false);
    expect(RUN_LIMITS["pr-review-tier-caps"].owner).toContain("PR_REVIEW_TIER_BUDGETS");
    expect(RUN_LIMITS["skill-eval-unit-timeout"].owner).toContain("EvalManifest.timeoutMs");
    expect(() => classifyRunOutcome([{ kind: "cap", limitId: "pr-review-tier-caps", observed: "overrun" }])).toThrow(/externally enforced/);
  });
});

// The measurement fixture: the clock is injected and remaining capacity is its
// arithmetic against the declared cap, so the cap stop is emitted by the boundary
// owner from what the host measured rather than written into the classifier.
// see skills/mstar-harness-core/references/execution-contract.md § Verification boundaries
describe("measurement fixture \u2014 cap boundary and unmeasured host", () => {
  const STARTED_AT = "2026-12-10T10:00:00.000Z";
  const ORIGIN = Date.parse(STARTED_AT);
  const CAP_MS = 10 * 60_000;
  const MEASURED_SOURCE = "the seat's wall clock from the shared run origin";
  const UNMEASURED: RunSupervision = { supported: false, reason: "the process supervisor reports exitCode and signal only" };
  const TIMED_OUT: RunSupervision = { supported: true, timeout: { observed: "the supervisor ended the child at the run wall-clock limit" } };

  function contextAt(elapsedMs: number, measured: boolean): RunResourceContext {
    return createRunResourceContext({
      runId: "run-measured",
      startedAt: STARTED_AT,
      now: ORIGIN + elapsedMs,
      ...(measured
        ? { capacity: { supported: true as const, limitId: "review-seat-expansion" as const, remaining: CAP_MS - elapsedMs, unit: "milliseconds" as const, measurementSource: MEASURED_SOURCE } }
        : {}),
    });
  }

  test("advancing the injected clock to the cap makes the boundary owner emit the stop", () => {
    const before = classifyRunOutcome(observeRunBoundary({ context: contextAt(CAP_MS - 1, true), supervision: UNMEASURED, ended: true }));
    expect(before.status).toBe("completed");
    expect(before.observations.some((observation) => observation.kind === "cap")).toBe(false);

    const atCap = classifyRunOutcome(observeRunBoundary({ context: contextAt(CAP_MS, true), supervision: UNMEASURED, ended: true }));
    expect(atCap.status).toBe("capped");
    expect(atCap.limits.map((limit) => limit.id)).toEqual(["review-seat-expansion"]);
    expect(atCap.observations).toContainEqual(expect.objectContaining({ kind: "cap", limitId: "review-seat-expansion" }));

    const pastCap = classifyRunOutcome(observeRunBoundary({ context: contextAt(CAP_MS + 1, true), supervision: UNMEASURED, ended: true }));
    expect(pastCap.status).toBe("capped");
    expect(contextAt(CAP_MS + 1, true).capacity).toEqual(expect.objectContaining({ remaining: -1 }));
  });

  test("the same elapsed time is capped, timed out or completed by what the host observed", () => {
    const capped = classifyRunOutcome(observeRunBoundary({ context: contextAt(CAP_MS, true), supervision: UNMEASURED, ended: false }));
    const timedOut = classifyRunOutcome(observeRunBoundary({ context: contextAt(CAP_MS, false), supervision: TIMED_OUT, ended: false }));
    const completed = classifyRunOutcome(observeRunBoundary({ context: contextAt(CAP_MS, false), supervision: UNMEASURED, ended: true }));
    expect([capped.status, timedOut.status, completed.status]).toEqual(["capped", "timed_out", "completed"]);
    expect([capped, timedOut, completed].map((outcome) => outcome.observations.length)).toEqual([1, 1, 1]);
  });

  test("a host that measures nothing discloses it and still cannot report a pass", () => {
    const context = contextAt(CAP_MS, false);
    expect(context.capacity).toEqual({ supported: false, reason: "this host exposes no remaining-capacity measurement for the run" });
    expect(context.resume).toEqual({ supported: false, reason: "this host exposes no run resume handle" });
    expect(isVerifiedPass(classifyRunOutcome(observeRunBoundary({ context, supervision: UNMEASURED, ended: true })))).toBe(false);
  });
});
