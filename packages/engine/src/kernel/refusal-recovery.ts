/**
 * The refusal recovery registry: one record per covered refusal code, naming
 * the lifecycle state that produces it, the repair intent and the states that
 * repair is admissible in.
 *
 * The kernel owns the state policy only. Argv lives in
 * `packages/commands/src/refusal-recovery.ts`, because the kernel may import
 * nothing outside `kernel/` (scripts/lint-engine-deps.ts) and a recovery command
 * is CLI grammar, not engine state.
 *
 * A code registered with ONE step is state-independent: the refusal is raised
 * the same way and repaired the same way whatever the lifecycle status is, so
 * `recoveryFor` resolves it without one. A code registered with SEVERAL steps is
 * produced in several states with different lawful repairs; without the observed
 * state it resolves to nothing, and the caller keeps its own text instead of
 * advertising a step that may be inadmissible.
 */
import { WORKFLOW_LIFECYCLE_STATUSES, type WorkflowLifecycleStatus } from "./contracts.js";

/** Every repair a covered refusal can name. */
export const RECOVERY_INTENTS = [
  "workflow.resume",
  "plan.status",
  "worktree.register-release",
  "worktree.cleanup",
  "review.prepare",
  "worktree.verify-delivery",
] as const;

export type RecoveryIntent = (typeof RECOVERY_INTENTS)[number];

export type RecoveryStep = Readonly<{
  /** The lifecycle state the refusal is raised in. */
  producingState: WorkflowLifecycleStatus;
  intent: RecoveryIntent;
  /** The lifecycle states the intent is admissible in. Never empty. */
  admissibleStates: readonly WorkflowLifecycleStatus[];
  /**
   * Detail keys the producing refusal always carries. One code can carry
   * several distinct causes (coordination.invalid-transition is a lifecycle
   * guard AND a held-checkout guard), and a repair is registered for one cause
   * only; a refusal missing these keys is not that cause and falls back to the
   * caller's own text.
   */
  requires?: readonly string[];
}>;

export type RefusalRecoveryRegistration = Readonly<{
  code: string;
  family: "checkout-lifecycle" | "delivery-check";
  /** The producing modules, repository-relative. */
  sources: readonly string[];
  recoveries: readonly RecoveryStep[];
}>;

const LIFECYCLE = WORKFLOW_LIFECYCLE_STATUSES;

/**
 * The steps of a repair the producing module raises the same way in every
 * lifecycle state (a Git/process blocker, not a lifecycle guard). Every state is
 * registered, so no producing state is uncovered, and one intent means the
 * repair never depends on the observed status.
 */
function inEveryState(intent: RecoveryIntent): readonly RecoveryStep[] {
  return LIFECYCLE.map((state) => ({ producingState: state, intent, admissibleStates: LIFECYCLE }));
}
const DELIVERY_SOURCE = "packages/engine/src/domains/workflow/delivery-check.ts";

/** The final-tree delivery gate's violation codes (every `worktree.delivery.*` its checks raise). */
const DELIVERY_VIOLATIONS = [
  "worktree.delivery.cancelled",
  "worktree.delivery.checkout-failed",
  "worktree.delivery.cleanup-failed",
  "worktree.delivery.env-unresolved",
  "worktree.delivery.failed",
  "worktree.delivery.head-invalid",
  "worktree.delivery.options-invalid",
  "worktree.delivery.platform-unsupported",
  "worktree.delivery.repo-invalid",
  "worktree.delivery.test-command-invalid",
  "worktree.delivery.timeout",
] as const;

/**
 * The covered inventory. Every entry names the module that raises the code, so
 * a drift in one side is visible in the other.
 */
export const REFUSAL_RECOVERIES: readonly RefusalRecoveryRegistration[] = [
  ...DELIVERY_VIOLATIONS.map((code): RefusalRecoveryRegistration => ({
    code,
    family: "delivery-check",
    sources: [DELIVERY_SOURCE],
    recoveries: inEveryState("worktree.verify-delivery"),
  })),
  {
    // A plan write is admitted only on a running lifecycle; the repair follows
    // the observed state. `details.status` carries it.
    // see packages/engine/src/application/execution-coordination.ts (assertRunningWorkflow)
    code: "coordination.workflow-not-running",
    family: "checkout-lifecycle",
    sources: ["packages/engine/src/application/execution-coordination.ts"],
    recoveries: [
      { producingState: "paused", intent: "workflow.resume", admissibleStates: ["running"] },
      { producingState: "failed", intent: "workflow.resume", admissibleStates: ["running"] },
      { producingState: "stopped", intent: "workflow.resume", admissibleStates: ["running"] },
      // A completed lifecycle is superseded, never reopened: reading the row is the only lawful step.
      { producingState: "completed", intent: "plan.status", admissibleStates: ["completed"] },
    ],
  },
  {
    // A close that would complete a lifecycle still holding an active operation
    // checkout. `active_checkout_paths` is what separates this cause from the
    // other refusals that share the code.
    // see packages/engine/src/application/execution-workflow.ts (applyLifecycleTransition)
    code: "coordination.invalid-transition",
    family: "checkout-lifecycle",
    sources: ["packages/engine/src/application/execution-workflow.ts"],
    recoveries: [{
      producingState: "running",
      intent: "worktree.register-release",
      admissibleStates: ["running"],
      requires: ["active_checkout_paths"],
    }],
  },
  {
    // see packages/commands/src/families/process.ts (cleanupRefused)
    code: "worktree.cleanup.refused",
    family: "checkout-lifecycle",
    sources: ["packages/commands/src/families/process.ts"],
    recoveries: inEveryState("worktree.cleanup"),
  },
  {
    // see packages/commands/src/families/process.ts (reviewSetupRollback)
    code: "prreview.setup.rollback-incomplete",
    family: "checkout-lifecycle",
    sources: ["packages/commands/src/families/process.ts"],
    recoveries: inEveryState("review.prepare"),
  },
];

const BY_CODE: ReadonlyMap<string, RefusalRecoveryRegistration> =
  new Map(REFUSAL_RECOVERIES.map((registration) => [registration.code, registration]));

/** The step a covered code's refusal takes, or nothing when the code is uncovered or the state unknown. */
export function recoveryFor(code: string, producingState?: string): RecoveryStep | undefined {
  const registration = BY_CODE.get(code);
  if (registration === undefined) return undefined;
  const steps = registration.recoveries;
  // A registration that names every lifecycle state is a state-independent
  // repair (a Git or process blocker, not a lifecycle guard): it answers without
  // the observed status, and every state it can be raised in is covered.
  if (steps.length === LIFECYCLE.length) return steps[0];
  return producingState === undefined
    ? undefined
    : steps.find((step) => step.producingState === producingState);
}

/** The registry's own contract problems, as correction instructions. Empty means valid. */
export function validateRefusalRecoveryRegistry(
  table: readonly RefusalRecoveryRegistration[] = REFUSAL_RECOVERIES,
): readonly string[] {
  const problems: string[] = [];
  const seen = new Set<string>();
  const states: readonly string[] = LIFECYCLE;
  const intents: readonly string[] = RECOVERY_INTENTS;
  for (const registration of table) {
    const { code } = registration;
    if (seen.has(code)) problems.push(`${code}: registered more than once; a code has exactly one registration`);
    seen.add(code);
    if (registration.sources.length === 0) problems.push(`${code}: names no producing source`);
    if (registration.recoveries.length === 0) problems.push(`${code}: registers no recovery step`);
    for (const step of registration.recoveries) {
      if (!states.includes(step.producingState)) {
        problems.push(`${code}: producing state "${step.producingState}" is not a lifecycle status`);
      }
      if (!intents.includes(step.intent)) {
        problems.push(`${code}: intent "${step.intent}" is not a declared recovery intent`);
      }
      if (step.admissibleStates.length === 0) {
        problems.push(`${code}: step from "${step.producingState}" declares no admissible state`);
      }
      for (const state of step.admissibleStates) {
        if (!states.includes(state)) problems.push(`${code}: admissible state "${state}" is not a lifecycle status`);
      }
      if (step.requires !== undefined && step.requires.length === 0) {
        problems.push(`${code}: step from "${step.producingState}" requires nothing; omit the field instead`);
      }
    }
    const duplicated = new Set(registration.recoveries.map((step) => step.producingState));
    if (duplicated.size !== registration.recoveries.length) {
      problems.push(`${code}: registers two steps for one producing state`);
    }
  }
  return problems;
}
