/**
 * run-outcome — the shared run origin, the declared facts of every enforced
 * limit, and truthful outcome classification. Every case injects the clock:
 * no test sleeps, and no expectation pins a version or a wall-clock reading.
 *
 * see docs/adr/proposed/architecture/2026-12-06-zero-ceremony-intent-kernel.md § 4
 */
import { describe, expect, test } from "bun:test";
import {
  RUN_LIMITS,
  classifyRunOutcome,
  createRunResourceContext,
  isVerifiedPass,
  type RunLimitId,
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

describe("classifyRunOutcome", () => {
  test("only a completed run is a verified pass", () => {
    for (const stop of [{ kind: "cap", limitId: "review-seat-expansion", observed: "12 file opens" }, { kind: "timeout", observed: "host terminated the process" }, { kind: "quality" }] as const) {
      expect(isVerifiedPass(classifyRunOutcome(stop))).toBe(false);
    }
    expect(classifyRunOutcome({ kind: "completed" })).toEqual({ status: "completed", limits: [] });
    expect(isVerifiedPass(classifyRunOutcome({ kind: "completed" }))).toBe(true);
  });

  test("a reached cap is capped and keeps the limit's owner, purpose, source, recovery and observed stop", () => {
    const outcome = classifyRunOutcome({ kind: "cap", limitId: "review-seat-expansion", observed: "12 file opens" });
    expect(outcome.status).toBe("capped");
    expect(outcome.limits).toEqual([{ ...RUN_LIMITS["review-seat-expansion"], observed: "12 file opens" }]);
    expect(isVerifiedPass(outcome)).toBe(false);
  });

  test("a host process timeout is timed_out, distinct from completed and quality failure", () => {
    expect(classifyRunOutcome({ kind: "timeout", observed: "host terminated the process" })).toEqual({ status: "timed_out", limits: [] });
    expect(classifyRunOutcome({ kind: "quality" })).toEqual({ status: "quality_failure", limits: [] });
  });

  test("a timeout that ended at a declared limit keeps that limit's facts", () => {
    const outcome = classifyRunOutcome({ kind: "timeout", limitId: "implement-round-capacity", observed: "host killed the process at the round boundary" });
    expect(outcome.status).toBe("timed_out");
    expect(outcome.limits).toEqual([{ ...RUN_LIMITS["implement-round-capacity"], observed: "host killed the process at the round boundary" }]);
  });

  test("an unknown limit or a missing observation refuses instead of recording an ownerless cap", () => {
    expect(() => classifyRunOutcome({ kind: "cap", limitId: "made-up" as RunLimitId, observed: "5 things" })).toThrow(/unknown limit/);
    expect(() => classifyRunOutcome({ kind: "cap", limitId: "review-seat-expansion", observed: "  " })).toThrow(/needs the observed stop/);
  });

  test("every enforced limit states its owner, purpose, measurement source, recovery and declaration", () => {
    for (const limit of Object.values(RUN_LIMITS)) {
      expect([limit.owner, limit.purpose, limit.measurementSource, limit.recovery, limit.declaration.instruction].every((fact) => fact.trim() !== "")).toBe(true);
      expect(["budget", "task_budget"]).toContain(limit.declaration.field);
    }
  });
});
