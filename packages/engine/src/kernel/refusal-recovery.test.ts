import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import {
  REFUSAL_RECOVERIES,
  recoveryFor,
  recoveryOutcome,
  validateRefusalRecoveryRegistry,
  type RefusalRecoveryRegistration,
  type RecoveryStep,
} from "./refusal-recovery.js";

const REPO_ROOT = join(import.meta.dir, "..", "..", "..", "..");

function registration(overrides: Partial<RefusalRecoveryRegistration> = {}): RefusalRecoveryRegistration {
  return {
    code: "coordination.example",
    family: "checkout-lifecycle",
    sources: ["packages/engine/src/example.ts"],
    recoveries: [{ producingState: "running", intent: "workflow.resume", admissibleStates: ["running"] }],
    ...overrides,
  };
}

describe("the refusal recovery registry", () => {
  test("every registration declares sources, steps and reachable outcome states", () => {
    // An empty registration is a code with no stated repair: the failure this
    // registry exists to prevent.
    expect(validateRefusalRecoveryRegistry()).toEqual([]);
    expect(REFUSAL_RECOVERIES.length).toBeGreaterThan(0);
    for (const one of REFUSAL_RECOVERIES) {
      expect(one.code).toMatch(/^[a-z][a-z0-9-]*(\.[a-z0-9-]+)+$/);
      expect(one.sources.length).toBeGreaterThan(0);
      expect(one.recoveries.length).toBeGreaterThan(0);
      for (const step of one.recoveries) expect(step.admissibleStates.length).toBeGreaterThan(0);
    }
  });

  test("every registered code is a literal its named source raises", () => {
    // Guards the defect class this review found: a registration that names a
    // code (or a source) that does not exist. A code is real only when its own
    // producing module spells it.
    for (const one of REFUSAL_RECOVERIES) {
      for (const source of one.sources) {
        const text = readFileSync(join(REPO_ROOT, source), "utf8");
        expect(text.includes(`"${one.code}"`) || text.includes(`'${one.code}'`), `${one.code} in ${source}`).toBe(true);
      }
    }
  });

  test("a duplicate code, an empty state list and a missing source are refused", () => {
    const step = (overrides: Partial<RecoveryStep> = {}): RecoveryStep => ({
      producingState: "running", intent: "workflow.resume", admissibleStates: ["running"], ...overrides,
    });
    expect(validateRefusalRecoveryRegistry([registration(), registration()]))
      .toContain("coordination.example: registered more than once; a code has exactly one registration");
    expect(validateRefusalRecoveryRegistry([registration({ recoveries: [] })]))
      .toContain("coordination.example: registers no recovery step");
    expect(validateRefusalRecoveryRegistry([registration({ sources: [] })]))
      .toContain("coordination.example: names no producing source");
    expect(validateRefusalRecoveryRegistry([registration({ code: "a.b", recoveries: [step({ admissibleStates: [] })] })]))
      .toContain("a.b: step from \"running\" declares no admissible state");
    expect(validateRefusalRecoveryRegistry([registration({ code: "a.b", recoveries: [step({ producingState: "retired" as never })] })]))
      .toContain("a.b: producing state \"retired\" is not a lifecycle status");
  });

  test("admissibility is the step's reachable outcome, not the producing state", () => {
    // AC-4's paused protected-path case: paused --resume--> running --unprotect-->
    // running. Declaring the producing state as its own outcome is the defect.
    const equality: RecoveryStep = {
      producingState: "paused", intent: "plan.unprotect-then-cleanup", admissibleStates: ["paused"],
    };
    expect(validateRefusalRecoveryRegistry([registration({ recoveries: [equality] })]))
      .toContain(
        "coordination.example: step from \"paused\" declares {paused} but \"plan.unprotect-then-cleanup\" reaches {running}; " +
          "state admissibility is a transition, not a restatement",
      );
    const reachable: RecoveryStep = { ...equality, admissibleStates: ["running"] };
    expect(validateRefusalRecoveryRegistry([registration({ recoveries: [reachable] })])).toEqual([]);
    // A step whose intent cannot run from the producing state is refused.
    expect(validateRefusalRecoveryRegistry([registration({
      recoveries: [{ producingState: "completed", intent: "workflow.resume", admissibleStates: ["running"] }],
    })])).toContain("coordination.example: intent \"workflow.resume\" is not admissible from \"completed\"");
  });

  test("the transition table encodes each repair's outcome", () => {
    expect(recoveryOutcome("workflow.resume", "paused")).toEqual(["running"]);
    expect(recoveryOutcome("workflow.resume", "failed")).toEqual(["running"]);
    expect(recoveryOutcome("workflow.resume", "stopped")).toEqual(["running"]);
    expect(recoveryOutcome("workflow.resume", "completed")).toBeUndefined();
    expect(recoveryOutcome("plan.unprotect-then-cleanup", "paused")).toEqual(["running"]);
    expect(recoveryOutcome("plan.unprotect-then-cleanup", "failed")).toEqual(["failed"]);
    expect(recoveryOutcome("plan.unprotect-then-cleanup", "completed")).toBeUndefined();
    expect(recoveryOutcome("worktree.register-release", "running")).toEqual(["completed"]);
    expect(recoveryOutcome("worktree.release-then-cleanup", "stopped")).toEqual(["running"]);
    expect(recoveryOutcome("worktree.cleanup", "running")).toEqual(["running"]);
  });

  test("the registry covers every worktree.delivery.* code its source raises", () => {
    // Derived from the source, never a pinned count: a new violation code fails
    // here instead of silently shipping with hand-written text.
    const source = readFileSync(join(REPO_ROOT, "packages/engine/src/domains/workflow/delivery-check.ts"), "utf8");
    const raised = [...new Set([...source.matchAll(/"(worktree\.delivery\.[a-z-]+)"/g)].map((match) => match[1]!))];
    const registered = REFUSAL_RECOVERIES.filter((one) => one.family === "delivery-check")
      .map((one) => one.code).sort();
    expect(raised.length).toBeGreaterThan(0);
    expect(registered).toEqual(raised.sort());
  });

  test("the four cleanup decision codes are registered in the states that produce them", () => {
    const statesOf = (code: string): string[] =>
      REFUSAL_RECOVERIES.find((one) => one.code === code)?.recoveries.map((step) => step.producingState).sort() ?? [];
    // see packages/engine/src/domains/workflow/cleanup.ts (REASON)
    // The planner refuses a protective claim only for a REVISABLE holder, so a
    // failed, stopped or completed lifecycle's protection is not a refusal.
    expect(statesOf("cleanup.refuse.protective-path")).toEqual(["paused", "running"]);
    expect(statesOf("cleanup.refuse.operation-active")).toEqual(["failed", "paused", "running", "stopped"]);
    // A Git blocker does not depend on the lifecycle; one step answers every state.
    expect(statesOf("cleanup.refuse.locked-worktree")).toEqual(["running"]);
    expect(statesOf("cleanup.refuse.dirty-worktree")).toEqual(["running"]);
    expect(REFUSAL_RECOVERIES.find((one) => one.code === "cleanup.refuse.locked-worktree")?.stateIndependent).toBe(true);
  });

  test("a covered code resolves for an observed state; an uncovered one resolves to nothing", () => {
    expect(recoveryFor("coordination.workflow-not-running", "paused")?.intent).toBe("workflow.resume");
    // A completed lifecycle is unregistered, so this guard is never reached there.
    expect(recoveryFor("coordination.workflow-not-running", "completed")).toBeUndefined();
    // A state-dependent code without its state never guesses.
    expect(recoveryFor("coordination.workflow-not-running")).toBeUndefined();
    expect(recoveryFor("coordination.workflow-not-running", "running")).toBeUndefined();
    // A state-independent code answers without one.
    expect(recoveryFor("cleanup.refuse.locked-worktree")?.intent).toBe("worktree.unlock-then-cleanup");
    expect(recoveryFor("coordination.unregistered", "running")).toBeUndefined();
  });

  test("the paused plan-write failure names the resume step, never the refused retry", () => {
    // AC-4: the same plan.prepare retry cannot land on a paused lifecycle, so the
    // registered step is the resume.
    expect(recoveryFor("coordination.workflow-not-running", "paused")).toMatchObject({
      intent: "workflow.resume", admissibleStates: ["running"],
    });
    expect(recoveryFor("coordination.workflow-not-running", "failed")).toMatchObject({ intent: "workflow.resume" });
    expect(recoveryFor("coordination.workflow-not-running", "stopped")).toMatchObject({ intent: "workflow.resume" });
  });

  test("the terminal held-checkout refusal is one guard among several sharing its code", () => {
    // AC-4: a release attempted on a completed lifecycle stays refused, so no
    // step is registered for completed, and the cause marker keeps the other
    // coordination.invalid-transition causes on their own text.
    const held = recoveryFor("coordination.invalid-transition", "running");
    expect(held).toMatchObject({ intent: "worktree.register-release", requires: ["active_checkout_paths"] });
    expect(REFUSAL_RECOVERIES.find((one) => one.code === "coordination.invalid-transition")
      ?.recoveries.some((step) => step.producingState === "completed")).toBe(false);
  });
});
