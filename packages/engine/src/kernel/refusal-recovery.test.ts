import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import {
  REFUSAL_RECOVERIES,
  contextKey,
  lifecycleContext,
  preconditionContext,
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
    recoveries: [{ producingContext: lifecycleContext("running"), intent: "workflow.resume", admissibleContexts: [lifecycleContext("running")] }],
    ...overrides,
  };
}

describe("the refusal recovery registry", () => {
  test("every registration declares sources, steps and reachable outcome states", () => {
    // An empty registration is a code with no stated repair: the failure this see docs/specs/architecture/agent-navigation.md
    // registry exists to prevent.
    expect(validateRefusalRecoveryRegistry()).toEqual([]);
    expect(REFUSAL_RECOVERIES.length).toBeGreaterThan(0);
    for (const one of REFUSAL_RECOVERIES) {
      expect(one.code).toMatch(/^[a-z][a-z0-9-]*(\.[a-z0-9-]+)+$/);
      expect(one.sources.length).toBeGreaterThan(0);
      expect(one.recoveries.length).toBeGreaterThan(0);
      for (const step of one.recoveries) expect(step.admissibleContexts.length).toBeGreaterThan(0);
      // One code has one producing-context kind: a guard is either lifecycle or precondition. see docs/specs/architecture/agent-navigation.md
      expect(new Set(one.recoveries.map((step) => step.producingContext.kind)).size, one.code).toBe(1);
    }
  });

  test("every registered code is raised by the module it names", () => {
    // Guards the defect class this review found: a registration that names a code see docs/specs/architecture/agent-navigation.md
    // (or a source) that does not exist. A code is real when its producing module
    // spells it literally, or builds it from the suffix its own family raises
    // (`${id}.refused`, `${domainId}.wrong-target`), which the module body shows.
    for (const one of REFUSAL_RECOVERIES) {
      for (const source of one.sources) {
        const text = readFileSync(join(REPO_ROOT, source), "utf8");
        const suffix = one.code.slice(one.code.lastIndexOf("."));
        const spelled = text.includes(`"${one.code}"`) || text.includes(`'${one.code}'`);
        const templated = new RegExp(`\\$\\{[^}]+\\}${suffix.replace(".", "\\.")}\\b`).test(text);
        expect(spelled || templated, `${one.code} in ${source}`).toBe(true);
      }
    }
  });

  test("a duplicate code, an empty state list and a missing source are refused", () => {
    const step = (overrides: Partial<RecoveryStep> = {}): RecoveryStep => ({
      producingContext: lifecycleContext("running"), intent: "workflow.resume", admissibleContexts: [lifecycleContext("running")], ...overrides,
    });
    expect(validateRefusalRecoveryRegistry([registration(), registration()]))
      .toContain("coordination.example: registered more than once; a code has exactly one registration");
    expect(validateRefusalRecoveryRegistry([registration({ recoveries: [] })]))
      .toContain("coordination.example: registers no recovery step");
    expect(validateRefusalRecoveryRegistry([registration({ sources: [] })]))
      .toContain("coordination.example: names no producing source");
    expect(validateRefusalRecoveryRegistry([registration({ code: "a.b", recoveries: [step({ admissibleContexts: [] })] })]))
      .toContain("a.b: step from lifecycle:running declares no admissible context");
    expect(validateRefusalRecoveryRegistry([registration({ code: "a.b", recoveries: [step({ producingContext: lifecycleContext("retired" as never) })] })]))
      .toContain("a.b: producing state \"retired\" is not a lifecycle status");
  });

  test("admissibility is the step's reachable outcome, not the producing state", () => {
    // AC-4's paused protected-path case: paused --resume--> running --unprotect--> see docs/specs/architecture/agent-navigation.md
    // running. Declaring the producing state as its own outcome is the defect.
    const equality: RecoveryStep = {
      producingContext: lifecycleContext("paused"), intent: "plan.unprotect-then-cleanup", admissibleContexts: [lifecycleContext("paused")],
    };
    expect(validateRefusalRecoveryRegistry([registration({ recoveries: [equality] })]))
      .toContain(
        "coordination.example: step from \"paused\" declares {lifecycle:paused} but \"plan.unprotect-then-cleanup\" reaches " +
          "{lifecycle:running}; context admissibility is a transition, not a restatement",
      );
    const reachable: RecoveryStep = { ...equality, admissibleContexts: [lifecycleContext("running")] };
    expect(validateRefusalRecoveryRegistry([registration({ recoveries: [reachable] })])).toEqual([]);
    // A step whose intent cannot run from the producing state is refused. see docs/specs/architecture/agent-navigation.md
    expect(validateRefusalRecoveryRegistry([registration({
      recoveries: [{ producingContext: lifecycleContext("completed"), intent: "workflow.resume", admissibleContexts: [lifecycleContext("running")] }],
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
    expect(recoveryOutcome("worktree.verify-delivery", "running")).toEqual(["running"]);
  });

  test("every raised delivery code is registered, with structured terminal repair for the unsupported platform", () => {
    // The source is the authority on which delivery codes exist: every literal see docs/specs/architecture/agent-navigation.md
    // violation code delivery-check.ts raises must be registered (derived, never
    // pinned), and the platform-unsupported terminal outcome carries a typed
    // terminal action rather than a fake rerun.
    const source = readFileSync(join(REPO_ROOT, "packages/engine/src/domains/run/delivery-check.ts"), "utf8");
    const raised = new Set([...source.matchAll(/"(worktree\.delivery\.[a-z-]+)"/g)].map((match) => match[1]!));
    const registered = REFUSAL_RECOVERIES.filter((one) => one.family === "delivery-check").map((one) => one.code);
    expect(raised.size).toBeGreaterThan(0);
    expect([...registered].sort()).toEqual([...raised].sort());
    expect(recoveryOutcome("worktree.verify-terminal", "running")).toEqual(["running"]);
    expect(recoveryFor("worktree.delivery.platform-unsupported", "running")?.intent).toBe("worktree.verify-terminal");
  });

  test("the four cleanup decision codes are registered in the states that produce them", () => {
    const statesOf = (code: string): string[] =>
      REFUSAL_RECOVERIES.find((one) => one.code === code)?.recoveries
        .flatMap((step) => (step.producingContext.kind === "lifecycle-state" ? [step.producingContext.state] : []))
        .sort() ?? [];
    // see packages/engine/src/domains/run/cleanup.ts (REASON)
    // The planner refuses a protective claim only for a REVISABLE holder, so a
    // failed, stopped or completed lifecycle's protection is not a refusal.
    expect(statesOf("cleanup.refuse.protective-path")).toEqual(["paused", "running"]);
    expect(statesOf("cleanup.refuse.operation-active")).toEqual(["failed", "paused", "running", "stopped"]);
    // A Git blocker is reachable in every state a cleanup can be planned in; a see docs/specs/architecture/agent-navigation.md
    // completed lifecycle is unregistered, so the cleanup cannot address it.
    expect(statesOf("cleanup.refuse.locked-worktree")).toEqual(["failed", "paused", "running", "stopped"]);
    expect(statesOf("cleanup.refuse.dirty-worktree")).toEqual(["failed", "paused", "running", "stopped"]);
    for (const code of ["cleanup.refuse.locked-worktree", "cleanup.refuse.dirty-worktree"]) {
      expect(statesOf(code), code).not.toContain("completed");
    }
  });

  test("worktree.cleanup.refused resolves the cleanup recovery", () => {
    expect(recoveryFor("worktree.cleanup.refused")).toBeDefined();
  });

  test("a covered code resolves for an observed state; an uncovered one resolves to nothing", () => {
    expect(recoveryFor("cleanup.refuse.locked-worktree", "stopped")?.intent).toBe("worktree.unlock-then-cleanup");
    expect(recoveryFor("cleanup.refuse.locked-worktree", "completed")).toBeUndefined();
    expect(recoveryFor("worktree.delivery.failed")?.intent).toBe("worktree.verify-delivery");
    expect(recoveryFor("coordination.unregistered", "running")).toBeUndefined();
  });

  test("the view harness refusal uses the shared harness paths recovery", () => {
    expect(recoveryFor("view.harness-unavailable")?.intent).toBe("harness.paths");
    expect(recoveryFor("view.harness-unavailable")?.producingContext).toEqual(preconditionContext("harness-dir"));
  });
});
