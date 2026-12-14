import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import {
  REFUSAL_RECOVERIES,
  recoveryFor,
  validateRefusalRecoveryRegistry,
  type RefusalRecoveryRegistration,
  type RecoveryStep,
} from "./refusal-recovery.js";

const REPO_ROOT = join(import.meta.dir, "..", "..", "..", "..");

describe("the refusal recovery registry", () => {
  test("every registration declares sources, steps and admissible states", () => {
    // An empty registration is a code with no stated repair: the failure this
    // registry exists to prevent.
    expect(validateRefusalRecoveryRegistry()).toEqual([]);
    expect(REFUSAL_RECOVERIES.length).toBeGreaterThan(0);
    for (const registration of REFUSAL_RECOVERIES) {
      expect(registration.code).toMatch(/^[a-z][a-z0-9-]*(\.[a-z0-9-]+)+$/);
      expect(registration.sources.length).toBeGreaterThan(0);
      expect(registration.recoveries.length).toBeGreaterThan(0);
      for (const step of registration.recoveries) expect(step.admissibleStates.length).toBeGreaterThan(0);
    }
  });

  test("a duplicate code, an empty state list and a missing source are refused", () => {
    const step = (overrides: Partial<RecoveryStep> = {}): RecoveryStep => ({
      producingState: "running", intent: "workflow.resume", admissibleStates: ["running"], ...overrides,
    });
    const registration = (overrides: Partial<RefusalRecoveryRegistration> = {}): RefusalRecoveryRegistration => ({
      code: "coordination.example", family: "checkout-lifecycle", sources: ["packages/engine/src/example.ts"],
      recoveries: [step()], ...overrides,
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

  test("the registry covers every worktree.delivery.* code its source raises", () => {
    // Derived from the source, never a pinned count: a new violation code fails
    // here instead of silently shipping with hand-written text.
    const source = readFileSync(join(REPO_ROOT, "packages/engine/src/domains/workflow/delivery-check.ts"), "utf8");
    const raised = [...new Set([...source.matchAll(/"(worktree\.delivery\.[a-z-]+)"/g)].map((match) => match[1]!))];
    const registered = REFUSAL_RECOVERIES.filter((registration) => registration.family === "delivery-check")
      .map((registration) => registration.code).sort();
    expect(raised.length).toBeGreaterThan(0);
    expect(registered).toEqual(raised.sort());
  });

  test("a covered code resolves for an observed state; an uncovered one resolves to nothing", () => {
    expect(recoveryFor("coordination.workflow-not-running", "paused")?.intent).toBe("workflow.resume");
    expect(recoveryFor("coordination.workflow-not-running", "failed")?.intent).toBe("workflow.resume");
    expect(recoveryFor("coordination.workflow-not-running", "stopped")?.intent).toBe("workflow.resume");
    expect(recoveryFor("coordination.workflow-not-running", "completed")?.intent).toBe("plan.status");
    // A state-dependent code without its state never guesses.
    expect(recoveryFor("coordination.workflow-not-running")).toBeUndefined();
    expect(recoveryFor("coordination.workflow-not-running", "running")).toBeUndefined();
    // A state-independent code answers without one.
    expect(recoveryFor("worktree.cleanup.refused")?.intent).toBe("worktree.cleanup");
    expect(recoveryFor("coordination.unregistered", "running")).toBeUndefined();
  });

  test("the paused plan-write failure names the resume step, never the refused retry", () => {
    // AC-4: the same plan.prepare retry cannot land on a paused lifecycle, so the
    // registered step is the resume, and a completed lifecycle keeps a read.
    expect(recoveryFor("coordination.workflow-not-running", "paused")).toMatchObject({
      intent: "workflow.resume", admissibleStates: ["running"],
    });
    expect(recoveryFor("coordination.workflow-not-running", "completed")).toMatchObject({
      intent: "plan.status", admissibleStates: ["completed"],
    });
  });

  test("the terminal held-checkout refusal is one guard among several sharing its code", () => {
    // AC-4: a release attempted on a completed lifecycle stays refused, so no
    // step is registered for completed, and the cause marker keeps the other
    // coordination.invalid-transition causes on their own text.
    const held = recoveryFor("coordination.invalid-transition", "running");
    expect(held).toMatchObject({ intent: "worktree.register-release", requires: ["active_checkout_paths"] });
    expect(REFUSAL_RECOVERIES.find((registration) => registration.code === "coordination.invalid-transition")
      ?.recoveries.some((step) => step.producingState === "completed")).toBe(false);
  });
});
