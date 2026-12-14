/**
 * The refusal recovery registry: one record per covered refusal code, naming
 * the lifecycle state that produces it, the repair intent and the lifecycle
 * states that repair leaves the workflow in.
 *
 * The kernel owns the state policy only. Argv lives in
 * `packages/commands/src/refusal-recovery.ts`, because the kernel may import
 * nothing outside `kernel/` (scripts/lint-engine-deps.ts) and a recovery command
 * is CLI grammar, not engine state.
 *
 * `admissibleStates` is the outcome of the registered step, never a restatement
 * of the producing state: `paused --resume--> running --unprotect--> running` is
 * an admissible repair for a paused retention because "running" is reachable
 * from "paused", while the paused state itself is not what the step leaves
 * behind. `validateRefusalRecoveryRegistry` proves each step against that
 * transition table instead of comparing the two fields for equality.
 */
import { WORKFLOW_LIFECYCLE_STATUSES, type WorkflowLifecycleStatus } from "./contracts.js";

/** Every repair a covered refusal can name. */
export const RECOVERY_INTENTS = [
  "plan.status",
  "plan.unprotect-then-cleanup",
  "review.prepare",
  "workflow.resume",
  "worktree.commit-then-cleanup",
  "worktree.register-release",
  "worktree.release-then-cleanup",
  "worktree.unlock-then-cleanup",
  "worktree.verify-delivery",
  "worktree.cleanup",
] as const;

export type RecoveryIntent = (typeof RECOVERY_INTENTS)[number];

export type RecoveryStep = Readonly<{
  /** The lifecycle state the refusal is raised in. */
  producingState: WorkflowLifecycleStatus;
  intent: RecoveryIntent;
  /** The lifecycle states the step can leave the workflow in. Never empty. */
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
  /** The producing modules, repository-relative; each one raises the code. */
  sources: readonly string[];
  recoveries: readonly RecoveryStep[];
}>;

const LIFECYCLE = WORKFLOW_LIFECYCLE_STATUSES;

/**
 * What a registered step leaves behind, per producing state; `undefined` means
 * the step is not admissible there at all. This is the transition table the
 * registry is validated against.
 */
export function recoveryOutcome(
  intent: RecoveryIntent,
  from: WorkflowLifecycleStatus,
): readonly WorkflowLifecycleStatus[] | undefined {
  switch (intent) {
    // A paused, failed or stopped lifecycle returns to running.
    case "workflow.resume":
      return from === "completed" ? undefined : ["running"];
    // A retention whose row cannot be edited: reopen it when the lifecycle is
    // not running, release the row's keep-claim, restore a terminal outcome it
    // came from, then rerun the cleanup. A completed lifecycle never amends.
    case "plan.unprotect-then-cleanup":
      if (from === "completed") return undefined;
      return from === "failed" || from === "stopped" ? [from] : ["running"];
    // A recorded operation checkout is released on the running lifecycle, and
    // the retried close then lands: the workflow completes.
    case "worktree.register-release":
      return from === "completed" ? undefined : ["completed"];
    // The same release, retried as a cleanup instead of a close. A paused
    // lifecycle admits the workflow operation directly.
    case "worktree.release-then-cleanup":
      if (from === "completed") return undefined;
      return from === "failed" || from === "stopped" ? ["running"] : [from];
    // Every other repair edits Git or the store and leaves the lifecycle alone.
    case "plan.status":
    case "review.prepare":
    case "worktree.cleanup":
    case "worktree.commit-then-cleanup":
    case "worktree.unlock-then-cleanup":
    case "worktree.verify-delivery":
      return [from];
  }
}

/**
 * The steps of a repair the producing module raises the same way in every
 * lifecycle state (a Git, process or store blocker, not a lifecycle guard).
 * Every state is registered, so no producing state is uncovered.
 */
function inEveryState(intent: RecoveryIntent): readonly RecoveryStep[] {
  return LIFECYCLE.map((state) => ({ producingState: state, intent, admissibleStates: [state] }));
}

const DELIVERY_SOURCE = "packages/engine/src/domains/workflow/delivery-check.ts";
const CLEANUP_SOURCE = "packages/engine/src/domains/workflow/cleanup.ts";
const PROCESS_SOURCE = "packages/commands/src/families/process.ts";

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
 * The covered inventory. Each entry names the module that raises the code, so a
 * drift in one side is visible in the other (see the source-literal test).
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
      admissibleStates: ["completed"],
      requires: ["active_checkout_paths"],
    }],
  },
  {
    // A row's `metadata.cleanup_protective_worktree_paths` claim retains the
    // checkout; only that row's own prepare call can release it, and only while
    // its lifecycle can still revise the row. `completed` never can.
    // see packages/engine/src/domains/workflow/cleanup.ts (REASON.refuseProtectivePath)
    code: "cleanup.refuse.protective-path",
    family: "checkout-lifecycle",
    sources: [CLEANUP_SOURCE],
    recoveries: [
      { producingState: "running", intent: "plan.unprotect-then-cleanup", admissibleStates: ["running"] },
      { producingState: "paused", intent: "plan.unprotect-then-cleanup", admissibleStates: ["running"] },
      { producingState: "failed", intent: "plan.unprotect-then-cleanup", admissibleStates: ["failed"] },
      { producingState: "stopped", intent: "plan.unprotect-then-cleanup", admissibleStates: ["stopped"] },
    ],
  },
  {
    // A still-active operation record retains the checkout; the release is the
    // operator's own claim edit, and a closed lifecycle has none.
    // see packages/engine/src/domains/workflow/cleanup.ts (REASON.refuseOperationActive)
    code: "cleanup.refuse.operation-active",
    family: "checkout-lifecycle",
    sources: [CLEANUP_SOURCE],
    recoveries: [
      { producingState: "running", intent: "worktree.release-then-cleanup", admissibleStates: ["running"] },
      { producingState: "paused", intent: "worktree.release-then-cleanup", admissibleStates: ["paused"] },
      { producingState: "failed", intent: "worktree.release-then-cleanup", admissibleStates: ["running"] },
      { producingState: "stopped", intent: "worktree.release-then-cleanup", admissibleStates: ["running"] },
    ],
  },
  {
    // see packages/engine/src/domains/workflow/cleanup.ts (REASON.refuseLockedWorktree)
    code: "cleanup.refuse.locked-worktree",
    family: "checkout-lifecycle",
    sources: [CLEANUP_SOURCE, PROCESS_SOURCE],
    recoveries: inEveryState("worktree.unlock-then-cleanup"),
  },
  {
    // see packages/engine/src/domains/workflow/cleanup.ts (REASON.refuseDirtyWorktree)
    code: "cleanup.refuse.dirty-worktree",
    family: "checkout-lifecycle",
    sources: [CLEANUP_SOURCE, PROCESS_SOURCE],
    recoveries: inEveryState("worktree.commit-then-cleanup"),
  },
  {
    // A cleanup blocked at apply time by repository state rather than by a
    // planned decision.
    // see packages/commands/src/families/process.ts (cleanupRefused)
    code: "worktree.cleanup.refused",
    family: "checkout-lifecycle",
    sources: [PROCESS_SOURCE],
    recoveries: inEveryState("worktree.cleanup"),
  },
  {
    // see packages/commands/src/families/process.ts (reviewSetupRollback)
    code: "prreview.setup.rollback-incomplete",
    family: "checkout-lifecycle",
    sources: [PROCESS_SOURCE],
    recoveries: inEveryState("review.prepare"),
  },
];

const BY_CODE: ReadonlyMap<string, RefusalRecoveryRegistration> =
  new Map(REFUSAL_RECOVERIES.map((registration) => [registration.code, registration]));

/** The step a covered code's refusal takes, or nothing when the code is uncovered or the state unregistered. */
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
      // Admissibility is the reachable outcome of the step, not the state the
      // refusal was raised in.
      if (states.includes(step.producingState) && intents.includes(step.intent)) {
        const reachable = recoveryOutcome(step.intent, step.producingState);
        if (reachable === undefined) {
          problems.push(`${code}: intent "${step.intent}" is not admissible from "${step.producingState}"`);
        } else if (!sameStates(reachable, step.admissibleStates)) {
          problems.push(
            `${code}: step from "${step.producingState}" declares ${formatStates(step.admissibleStates)} but "${step.intent}" ` +
              `reaches ${formatStates(reachable)}; state admissibility is a transition, not a restatement`,
          );
        }
      }
    }
    const duplicated = new Set(registration.recoveries.map((step) => step.producingState));
    if (duplicated.size !== registration.recoveries.length) {
      problems.push(`${code}: registers two steps for one producing state`);
    }
  }
  return problems;
}

function sameStates(left: readonly string[], right: readonly string[]): boolean {
  return left.length === right.length && left.every((state) => right.includes(state));
}

function formatStates(states: readonly string[]): string {
  return `{${[...states].sort().join(", ")}}`;
}
