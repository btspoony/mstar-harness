import { describe, expect, test } from "bun:test";
import { REFUSAL_RECOVERIES, recoveryFor } from "@mstar-harness/engine/kernel";
import { recoveryAction, recoveryArgv } from "../packages/commands/src/refusal-recovery";
import { argvFailure, extractCliGrammar } from "./lint-refusal-quality";
import { matrixCases, undrivenRows } from "./generate-refusal-recovery-matrix";
import { runReviewedResolutionDispatchRecoveryProof, runSelfCheck } from "./fixtures/refusal-recovery/providers";

const grammar = extractCliGrammar();

describe("the refusal recovery matrix", () => {
  test("every registered row is driven, and an unknown row is not a matrix case", () => {
    // see docs/specs/architecture/agent-navigation.md — the driver coverage is the
    // executable proof; the negative side proves the generator does not invent rows.
    expect(undrivenRows()).toEqual([]);
    const cases = matrixCases();
    expect(cases.length).toBeGreaterThan(0);
    expect(cases.some((one) => one.code === "no.such.code")).toBe(false);
    for (const { code, state } of cases) {
      expect(recoveryFor(code, state), `${code}@${state}`).toBeDefined();
    }
    expect(recoveryFor("no.such.code", "nope")).toBeUndefined();
  });

  test("every registered step publishes argv the live grammar accepts", () => {
    // The matrix executes what it publishes, so an unprovable argv is a row that see docs/specs/architecture/agent-navigation.md
    // would fail at execution time; proving it here names the offending token.
    for (const { code, state } of matrixCases()) {
      // The cause marker is what a shared code is resolved on; the fixture supplies it. see docs/specs/architecture/agent-navigation.md
      const details = {
        workflow_id: "wf-g", plan_id: "plan-g", path: "/repo/wt", repo_root: "/repo",
        status: state, active_checkout_paths: ["/repo/wt"], launch_directory: true,
        store_authority_absent: true,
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

  test("provider self-check derives coverage and accepts terminal registry drivers", async () => {
    expect(await runSelfCheck(["collaboration.not-initialized", "collaboration.cutover-conflict"])).toBe(0);
  }, 120000);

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
    // The lawful sequence is observe -> outbox-dispatch, and BOTH carry --input.
    // see packages/commands/src/refusal-recovery.ts (remote.observe-dispatch)
    expect(proof.recoveryArgv.slice(0, 5)).toEqual(["mstar", "store", "collaboration", "remote", "observe"]);
    expect(proof.recoveryArgv).toContain("--input");
    // The product carries the placeholder; the executed command carried the real file
    // and still reached ok, which is the proof the placeholder is substitutable.
    // see packages/commands/src/refusal-recovery.ts (remote.retry-verb)
    expect(proof.recoveryArgv[proof.recoveryArgv.indexOf("--input") + 1]).toBe("<input>");
    // see packages/commands/src/refusal-recovery.ts (remote.observe-dispatch) — both steps ran.
    expect(proof.executed.filter((token) => token === "observe").length).toBe(1);
    expect(proof.executed).toContain("outbox-dispatch");
    expect(proof.executed).toContain("--input");
    expect(proof.recoveryStatus).toBe("ok");
    // A reviewed intent refused AFTER --input was supplied (fork/scope validation) still
    // publishes --input, and its replay reaches that validation instead of "missing input".
    // see packages/engine/src/domains/collaboration/collaboration-remote.ts (assertForkObservation)
    expect(proof.afterInput.carrier).toMatchObject({ status: "refused", code: "remote.dispatch-refused" });
    expect((proof.afterInput.carrier.details as { reviewed_resolution?: unknown } | undefined)?.reviewed_resolution).toBe(true);
    expect(proof.afterInput.published).toContain("--input");
    expect(proof.afterInput.replayed).toMatchObject({ status: "refused", code: "remote.dispatch-refused" });
    expect(String(proof.afterInput.replayed.message ?? "")).toContain("fork observation");
    expect(String(proof.afterInput.replayed.message ?? "")).not.toContain("missing");
    expect(proof.permit).toBe(true);
  }, 120000);

  test("a covered state with no registered step advertises no recovery", () => {
    // AC-4's retention half: a completed lifecycle never amends, so the refusal see docs/specs/architecture/agent-navigation.md
    // must stay refused rather than publish a step that cannot run.
    expect(recoveryFor("cleanup.refuse.protective-path", "completed")).toBeUndefined();
    expect(recoveryArgv("cleanup.refuse.protective-path", { status: "completed", workflow_id: "wf-c" })).toBeUndefined();
    expect(recoveryFor("coordination.invalid-transition", "completed")).toBeUndefined();
  });

});
