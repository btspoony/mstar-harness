import { describe, expect, test } from "bun:test";
import { REFUSAL_RECOVERIES, recoveryFor } from "@mstar-harness/engine/kernel";
import { recoveryAction, recoveryArgv } from "../packages/commands/src/refusal-recovery";
import { argvFailure, extractCliGrammar } from "./lint-refusal-quality";
import { matrixCases, runMatrix, undrivenRows } from "./generate-refusal-recovery-matrix";
import { runReviewedResolutionDispatchRecoveryProof } from "./fixtures/refusal-recovery/providers";

const grammar = extractCliGrammar();

describe("the refusal recovery matrix", () => {
  test("a row exists for every registered code and producing state", () => {
    // Derived, never pinned: a registration without a row (or the reverse) fails. see docs/specs/architecture/agent-navigation.md
    const registered = REFUSAL_RECOVERIES.flatMap((registration) =>
      registration.recoveries.map((step) => `${registration.code}@${step.producingContext.kind === "lifecycle-state" ? step.producingContext.state : step.producingContext.name}`)).sort();
    expect(matrixCases().map((one) => `${one.code}@${one.state}`).sort()).toEqual(registered);
  });

  test("every registered step publishes argv the live grammar accepts", () => {
    // The matrix executes what it publishes, so an unprovable argv is a row that see docs/specs/architecture/agent-navigation.md
    // would fail at execution time; proving it here names the offending token.
    for (const { code, state } of matrixCases()) {
      // The cause marker is what a shared code is resolved on; the fixture supplies it. see docs/specs/architecture/agent-navigation.md
      const details = {
        workflow_id: "wf-g", plan_id: "plan-g", path: "/repo/wt", repo_root: "/repo",
        status: state, active_checkout_paths: ["/repo/wt"], launch_directory: true,
      };
      const argv = recoveryArgv(code, details);
      if (recoveryAction(code, { ...details, file: "/repo/t.jsonl" } as never) !== undefined) continue;
      expect(argv, `${code}@${state}`).toBeDefined();
      for (const one of argv!) {
        if (one[0] !== "mstar") continue;
        expect(argvFailure(one, grammar), `${code}@${state}: ${one.join(" ")}`).toBeUndefined();
      }
    }
  });

  test("no registered row is left undriven", () => {
    // The gate this review demanded: a registered row that no fixture can drive is see docs/specs/architecture/agent-navigation.md
    // a coverage hole, and the matrix reports it as a failure rather than a note.
    // `drivenRows()` is the matrix's own driver table, so a new registration
    // without a fixture fails here before anyone reads a report.
    const undriven = undrivenRows();
    expect(undriven).toEqual([]);
  });

  test("a reviewed-resolution outbox-dispatch recovery carries --input and executes", async () => {
    const proof = await runReviewedResolutionDispatchRecoveryProof();
    expect(proof.carrier).toMatchObject({ status: "refused", code: "remote.dispatch-refused" });
    expect(proof.recoveryArgv.slice(0, 5)).toEqual(["mstar", "store", "collaboration", "remote", "outbox-dispatch"]);
    expect(proof.recoveryArgv).toContain("--input");
    // The product carries the placeholder; the executed command carried the real file
    // and still reached ok, which is the proof the placeholder is substitutable.
    // see packages/commands/src/refusal-recovery.ts (remote.retry-verb)
    expect(proof.recoveryArgv[proof.recoveryArgv.indexOf("--input") + 1]).toBe("<input>");
    expect(proof.executed).toContain("--input");
    expect(proof.executed[proof.executed.indexOf("--input") + 1]).not.toBe("<input>");
    expect(proof.recoveryStatus).toBe("ok");
    expect(proof.permit).toBe(true);
  }, 120000);

  test("a covered state with no registered step advertises no recovery", () => {
    // AC-4's retention half: a completed lifecycle never amends, so the refusal see docs/specs/architecture/agent-navigation.md
    // must stay refused rather than publish a step that cannot run.
    expect(recoveryFor("cleanup.refuse.protective-path", "completed")).toBeUndefined();
    expect(recoveryArgv("cleanup.refuse.protective-path", { status: "completed", workflow_id: "wf-c" })).toBeUndefined();
    expect(recoveryFor("coordination.invalid-transition", "completed")).toBeUndefined();
  });

  test("every row executes: the named examples, the cleanup decisions, and the inadmissible step", async () => {
    // The one slow, real-execution proof: each row drives a fixture, reaches the see docs/specs/architecture/agent-navigation.md
    // code and runs the published argv. No row may be replaced by a text check.
    const rows = await runMatrix();
    const failed = rows.filter((row) => !row.ok);
    expect(failed.map((row) => `${row.code}@${row.producingState}: ${row.detail}`)).toEqual([]);
    // The four named examples of AC-4 are driven, not merely registered. see docs/specs/architecture/agent-navigation.md
    const driven = rows.filter((row) => row.detail === undefined).map((row) => `${row.code}@${row.producingState}`);
    for (const required of [
      "cleanup.refuse.protective-path@paused",
      "cleanup.refuse.locked-worktree@running",
      "cleanup.refuse.dirty-worktree@running",
      "coordination.invalid-transition@running",
    ]) expect(driven, required).toContain(required);
    // Session-holder recovery is proven by a real admitted write under the see docs/specs/architecture/agent-navigation.md
    // recovered identity: a no-op recovery leaves the intruder holder and fails.
    const sessionRecovery = rows.find((row) => row.code === "execution.session-unavailable");
    expect(sessionRecovery?.ok, "session recovery row").toBe(true);
    expect(sessionRecovery?.detail, "session recovery must clear, not no-op").toBeUndefined();
    expect(sessionRecovery?.executed.some((command) => command.includes("--recover"))).toBe(true);
    // The negative row proved the paused step is refused in the running state. see docs/specs/architecture/agent-navigation.md
    expect(rows.some((row) => row.producingState.includes("step run in running") && row.ok)).toBe(true);
    // A driven row really ran the published commands. see docs/specs/architecture/agent-navigation.md
    expect(rows.find((row) => row.code === "cleanup.refuse.protective-path" && row.producingState === "paused")?.executed.length)
      .toBeGreaterThan(1);
  }, 900000);
});
