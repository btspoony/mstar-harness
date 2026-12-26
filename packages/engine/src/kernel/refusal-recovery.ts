/**
 * The refusal recovery registry: one record per covered refusal code, naming the
 * context that produces it, the repair intent and the contexts that repair leaves
 * the repository in.
 *
 * The producing context is DISCRIMINATED (Goal Contract r2): a code raised by a
 * lifecycle guard carries the exact lifecycle state, while a code raised by a
 * non-lifecycle precondition (a store that is not initialized, a project that is
 * not bound, a malformed remote payload) carries that precondition's name. The
 * two are not interchangeable: a lifecycle state is read from the live workflow,
 * a precondition is read from the refusal's own facts.
 *
 * The kernel owns the policy only. Argv lives in
 * `packages/commands/src/refusal-recovery.ts`, because the kernel may import
 * nothing outside `kernel/` (scripts/lint-engine-deps.ts) and a recovery command
 * is CLI grammar, not engine state.
 *
 * Admissibility is a TRANSITION, never a restatement: `paused --resume--> running
 * --unprotect--> running` is admissible for a paused retention because "running"
 * is reachable, while the paused state itself is not what the step leaves behind.
 * `validateRefusalRecoveryRegistry` proves each step against that table.
 */
import { WORKFLOW_LIFECYCLE_STATUSES, type WorkflowLifecycleStatus } from "./contracts.js";

/** Every repair a covered refusal can name. */
export const RECOVERY_INTENTS = [
  "plan.status",
  "plan.unprotect-then-cleanup",
  "workflow.resume",
  "workflow.close-recover",
  "worktree.commit-then-cleanup",
  "worktree.register-release",
  "worktree.release-then-cleanup",
  "worktree.unlock-then-cleanup",
  "worktree.verify-delivery",
  "worktree.verify-terminal",
  "usage.launch-directory",
  "cleanup.terminal-guard",
  "cleanup.git-checkout-detach",
  "cleanup.git-merge",
  "cleanup.git-branch",
  "cleanup.git-recorded-head",
  "input.correct",
  "store.initialize",
  "collaboration.bind",
  "collaboration.repository-binding",
  "persist.delete",
  "remote.dispatch",
  "evidence.record",
  "audit.rerun",
  "audit.findings-retry",
  "persist.write",
  "pr.rerun",
  "iteration.run",
  "issue-sync.resume",
  "sdd.context-repair",
  "ledger.coverage-recover",
  "sdd.check-context",
  "env.run-origin",
  "store.fresh-init",
  "sdd.resume-ledger",
  "sdd.settle-operation",
  "review.run-range",
  "plan.done-owning",
  "store.backup",
  "sync.apply-run",
  "collab.activate",
  "remote.observe",
  "collab.adopt",
  "remote.bind",
  "remote.observe-dispatch",
  "remote.adopt-issue",
  "remote.retry-verb",
  "remote.inspect-intent",
  "remote.outbox-receipt",
  "linear.fix-mstarc",
  "sync.apply-adopt",
  "sync.apply-take-run",
  "pr.merge-gate",
  "pr.review.post",
  "harness.paths",
  "plan.run",
  "workflow.resume-recover",
  "session.run-recover",
  "worktree.cleanup",
  "review.prepare",
  "review.prepare-recover",
  "verify.manifest-status",
  "verify.packet-clean",
  "verify.attempt-status",
  "verify.resolve-memo-retry",
  // see packages/commands/src/refusal-recovery.ts (terminal) — these arms become typed terminal actions: one repair each, no fake argv.
  "collab.cutover-conflict",
  "collab.cutover-required",
  "store.restore-without-authority",
  "artifact.bundle-retry",
] as const;

export type RecoveryIntent = (typeof RECOVERY_INTENTS)[number];

/** The exact lifecycle state a guard raised its refusal in. */
export type LifecycleContext = Readonly<{ kind: "lifecycle-state"; state: WorkflowLifecycleStatus }>;
/** A non-lifecycle fact a code is raised on: a store, binding, payload or gate precondition. */
export type PreconditionContext = Readonly<{ kind: "precondition"; name: string }>;
export type ProducingContext = LifecycleContext | PreconditionContext;

export function lifecycleContext(state: WorkflowLifecycleStatus): LifecycleContext {
  return { kind: "lifecycle-state", state };
}

export function preconditionContext(name: string): PreconditionContext {
  return { kind: "precondition", name };
}

/** A stable key for one context, so a registry can be indexed and deduplicated by it. */
export function contextKey(context: ProducingContext): string {
  return context.kind === "lifecycle-state" ? `lifecycle:${context.state}` : `precondition:${context.name}`;
}

export type RecoveryStep = Readonly<{
  /** see docs/specs/architecture/agent-navigation.md — The context the refusal is raised in: an exact lifecycle state, or a named precondition. */
  producingContext: ProducingContext;
  intent: RecoveryIntent;
  /** see docs/specs/architecture/agent-navigation.md — The contexts the step can leave the repository in. Never empty. */
  admissibleContexts: readonly ProducingContext[];
  /** see docs/specs/architecture/agent-navigation.md —
   * Detail keys the producing refusal always carries. One code can carry several
   * distinct causes (coordination.invalid-transition is a lifecycle guard AND a
   * held-checkout guard), and a repair is registered for one cause only; a
   * refusal missing these keys is not that cause and falls back to the caller's
   * own text.
   */
  requires?: readonly string[];
}>;

export type RefusalRecoveryRegistration = Readonly<{
  code: string;
  family: "checkout-lifecycle" | "delivery-check" | "shared-guard";
  /** see docs/specs/architecture/agent-navigation.md — The producing modules, repository-relative; each one raises the code. */
  sources: readonly string[];
  recoveries: readonly RecoveryStep[];
  /** see docs/specs/architecture/agent-navigation.md —
   * True when the producing module raises the code in any lifecycle state (a Git,
   * process or repository-read blocker, not a lifecycle guard). Only a
   * lifecycle-state registration may carry it.
   */
  stateIndependent?: true;
}>;

const LIFECYCLE = WORKFLOW_LIFECYCLE_STATUSES;

/**
 * What one lifecycle repair leaves behind, per state it is raised in; `undefined`
 * means the step is not admissible there. This is the transition table a
 * lifecycle-state step is validated against.
 */
export function recoveryOutcome(
  intent: RecoveryIntent,
  from: WorkflowLifecycleStatus,
): readonly WorkflowLifecycleStatus[] | undefined {
  switch (intent) {
    // A paused, failed or stopped lifecycle returns to running. see docs/specs/architecture/agent-navigation.md
    case "workflow.resume":
      return from === "completed" ? undefined : ["running"];
    // A retention whose row cannot be edited: reopen it when the lifecycle is see docs/specs/architecture/agent-navigation.md
    // not running, release the row's keep-claim, restore a terminal outcome it
    // came from, then rerun the cleanup. A completed lifecycle never amends.
    case "plan.unprotect-then-cleanup":
      if (from === "completed") return undefined;
      return from === "failed" || from === "stopped" ? [from] : ["running"];
    // A recorded operation checkout is released on the running lifecycle, and see docs/specs/architecture/agent-navigation.md
    // the retried close then lands: the workflow completes.
    case "worktree.register-release":
      return from === "completed" ? undefined : ["completed"];
    // The same release, retried as a cleanup instead of a close. A paused see docs/specs/architecture/agent-navigation.md
    // lifecycle admits the workflow operation directly.
    case "worktree.release-then-cleanup":
      if (from === "completed") return undefined;
      return from === "failed" || from === "stopped" ? ["running"] : [from];
    // Every other lifecycle repair edits Git or a repository and leaves the state alone. see docs/specs/architecture/agent-navigation.md
    case "plan.status":
    case "worktree.commit-then-cleanup":
    case "worktree.unlock-then-cleanup":
    case "worktree.verify-delivery":
    case "worktree.verify-terminal":
    case "worktree.cleanup":
    case "review.prepare":
      return [from];
    // A non-lifecycle repair never touches the lifecycle: it corrects an input, see docs/specs/architecture/agent-navigation.md
    // a store, a binding or a gate precondition and is retried.
    default:
      return undefined;
  }
}

/** see docs/specs/architecture/agent-navigation.md —
 * The one step of a repair a producing module raises in any lifecycle state: a
 * Git, process or repository-read blocker rather than a lifecycle guard. Its
 * producing state is the running lifecycle the operator is in when it happens,
 * and `recoveryFor` answers it for any observed state because the repair is
 * identical in each.
 */
function stateIndependent(intent: RecoveryIntent): readonly RecoveryStep[] {
  return [{ producingContext: lifecycleContext("running"), intent, admissibleContexts: [lifecycleContext("running")] }];
}

/** see docs/specs/architecture/agent-navigation.md — One lifecycle-state step: produced in `state`, admissible leaving `leaves`. */
function lifecycleStep(state: WorkflowLifecycleStatus, intent: RecoveryIntent, leaves: readonly WorkflowLifecycleStatus[]): RecoveryStep {
  return { producingContext: lifecycleContext(state), intent, admissibleContexts: leaves.map(lifecycleContext) };
}

/** see docs/specs/architecture/agent-navigation.md —
 * The lifecycle states a cleanup can still be planned in. A completed lifecycle is
 * unregistered, so `worktree cleanup` cannot even address it: a blocker raised
 * there is not part of the declared surface.
 */
const REPAIRABLE_STATES = ["running", "paused", "failed", "stopped"] as const;

const DELIVERY_SOURCE = "packages/engine/src/domains/workflow/delivery-check.ts";
const CLEANUP_SOURCE = "packages/engine/src/domains/workflow/cleanup.ts";
const PROCESS_SOURCE = "packages/commands/src/families/process.ts";

/**
 * The final-tree delivery violation codes a deterministic fixture reaches: a
 * malformed or unresolvable input, a red command, or an exceeded bound. A code
 * whose only cause is a signal, a platform or a missing toolchain (cancelled,
 * cleanup-failed, env-unresolved, platform-unsupported, checkout-failed) stays
 * OUTSIDE the declared surface: no fixture can raise it on every runner, so
 * registering it would advertise a row the matrix could never execute.
 * see packages/engine/src/domains/workflow/delivery-check.ts
 */
const DELIVERY_VIOLATIONS = [
  "worktree.delivery.failed",
  "worktree.delivery.head-invalid",
  "worktree.delivery.repo-invalid",
  "worktree.delivery.test-command-invalid",
  "worktree.delivery.timeout",
  "worktree.delivery.cancelled",
  "worktree.delivery.cleanup-failed",
  "worktree.delivery.checkout-failed",
  "worktree.delivery.env-unresolved",
  "worktree.delivery.options-invalid",
] as const;

/** see docs/specs/architecture/agent-navigation.md — One shared guard registration, produced by one named precondition. */
function sharedGuard(
  code: string,
  source: string,
  name: string,
  intent: RecoveryIntent,
  leaves = name,
  requires?: readonly string[],
): RefusalRecoveryRegistration {
  return {
    code,
    family: "shared-guard",
    sources: [source],
    recoveries: [{
      producingContext: preconditionContext(name),
      intent,
      admissibleContexts: [preconditionContext(leaves)],
      ...(requires === undefined ? {} : { requires }),
    }],
  };
}

/** see docs/specs/architecture/agent-navigation.md —
 * The shared guards the elevated risk gates name (#1080's join) plus the
 * command-layer guards, all spread into the covered inventory below. Each has a
 * real offline fixture in the matrix, so no registered row is undriven.
 */
const SHARED_GUARDS: readonly RefusalRecoveryRegistration[] = [
  // The store is create-only; once it exists the lawful step is to inspect it,
  // not to initialize or migrate it again.
  // see packages/commands/src/families/store.ts (store init)
  sharedGuard("store.already-exists", "packages/commands/src/families/store.ts", "store-exists", "input.correct"),
  // A bundle refusal names an input conflict the caller resolves; no automatic argv applies to every cause.
  // see packages/commands/src/families/artifact.ts (bundleRefused)
  sharedGuard("artifact.bundle-refused", "packages/commands/src/families/artifact.ts", "artifact-bundle", "artifact.bundle-retry"),
  // Path resolution from outside any harness names the directory it searched;
  // the repair is the same resolution pointed at the harness checkout.
  // see packages/commands/src/families/local.ts (resolveHarnessPaths)
  sharedGuard("path.harness-not-found", "packages/commands/src/families/local.ts", "harness-dir", "harness.paths"),
  // The dashboard cannot resolve a harness root, so it refuses before it opens its
  // listener. The repair is the same harness-root resolution every other command uses.
  // see packages/commands/src/families/dashboard.ts (failure)
  sharedGuard("dashboard.harness-unavailable", "packages/commands/src/families/dashboard.ts", "harness-dir", "harness.paths"),
  // see packages/commands/src/families/view.ts (resolveHarnessFor)
  sharedGuard("view.harness-unavailable", "packages/commands/src/families/view.ts", "harness-dir", "harness.paths"),
  // A persisted document the contract refuses; the repair is the same write with
  // the corrected payload.
  // see packages/commands/src/families/persist.impl.ts (persist write)
  sharedGuard("persist.write-refused", "packages/commands/src/families/persist.impl.ts", "persist-write", "persist.write"),
  // A plan document the quality bar refuses; the repair is the corrected
  // document retried through the same plan run.
  // see packages/commands/src/families/execution-entries.ts (plan run)
  sharedGuard("plan.run-quality", "packages/commands/src/families/execution-entries.ts", "plan-quality", "plan.run"),
  // A caller that is not the running lifecycle's coordinator; the repair is the
  // audited recover route with the stopped holder and its attestation.
  // see packages/engine/src/application/execution-workflow.ts (workflow.resume)
  sharedGuard("execution.session-unavailable", "packages/engine/src/application/execution-workflow.ts", "session-binding", "workflow.resume-recover"),
  // A compass with no branch anchors: the repair supplies the missing anchors
  // explicitly and reruns the same iteration registration.
  // see packages/commands/src/families/workflow.impl.ts (executeIterationRun)
  sharedGuard("iteration.run.anchor-missing", "packages/commands/src/families/workflow.impl.ts", "iteration-anchor", "iteration.run"),
  // A delete the addressed store could not perform: the repair retries the
  // delete against the resolved store.
  // see packages/commands/src/families/persist.impl.ts (persist delete)
  sharedGuard("persist.delete-refused", "packages/commands/src/families/persist.impl.ts", "persist-delete", "persist.delete"),
  // The claimed identity is not the running lifecycle's live coordinator; the
  // repair follows the observed state, so the intent branches on details.state.
  // see packages/commands/src/families/session.ts (session run)
  sharedGuard("session.run-unbound", "packages/commands/src/families/session.ts", "session-binding", "session.run-recover"),
  // The audit report's findings input is missing or unreadable; the repair is the
  // same scaffold with the corrected findings file.
  // see packages/commands/src/families/audit.impl.ts (executeAudit scaffold)
  sharedGuard("audit.scaffold.refused", "packages/commands/src/families/audit.impl.ts", "audit-findings", "audit.findings-retry"),
  // A cleanup blocker outside the planned retention reasons (for example the
  // invocation's repository cannot resolve its main worktree): the repair is the
  // same cleanup from the repository the message names.
  // see packages/commands/src/families/process.ts (cleanupRefused)
  sharedGuard("worktree.cleanup.refused", "packages/commands/src/families/process.ts", "cleanup-apply", "worktree.cleanup"),
  // A review setup whose rollback could not prove its checkout safe to remove
  // (the retained-resource clause names the unlock/remove steps): clear the
  // residual, then rerun the same preparation.
  // see packages/commands/src/families/process.ts (reviewSetupRollback)
  sharedGuard("prreview.setup.rollback-incomplete", "packages/commands/src/families/process.ts", "review-setup", "review.prepare-recover"),
  // A store written by a build whose schema this one does not compile: the
  // refused store stays untouched and work continues on a fresh execution store.
  // see packages/engine/src/kernel/store-db.ts (validateAppliedMigrations)
  sharedGuard("store.schema-unsupported", "packages/engine/src/kernel/store-db.ts", "store-schema", "store.fresh-init"),
  // A discard (and the public cleanup that maps to it) on a lifecycle that has
  // not reached a terminal status: finish the lifecycle first, then retry.
  // see packages/engine/src/domains/workflow/execution-discard.ts (discardRefusal)
  sharedGuard("workflow.discard-not-terminal", "packages/engine/src/domains/workflow/execution-discard.ts", "discard-precondition", "workflow.close-recover"),
  // The coverage read refused a symlinked, dangling or non-regular target; the
  // repair is a structured engine re-read against the trusted retained ledger.
  // see packages/engine/src/domains/workflow/execution-ledgers.ts (readLedgerBytes)
  sharedGuard("execution-ledgers.target-untrusted", "packages/engine/src/domains/workflow/execution-ledgers.ts", "ledger-target", "ledger.coverage-recover"),
  // The SDD context gate refused an action seam (an artifact target outside the
  // plan's control sddDir, or an sddDir that canonicalizes outside the harness):
  // the repair is the same check with the corrected context/target.
  // see packages/commands/src/families/sdd.ts (check-context)
  sharedGuard("sdd.check-context.refused", "packages/commands/src/families/sdd.ts", "sdd-context", "sdd.check-context"),
  // The SDD child launch needs a run origin in the launcher environment: the
  // structured repair publishes one from `mstar run origin --shell` and retries.
  // see packages/commands/src/families/process.ts (sdd.exec)
  sharedGuard("sdd.exec.run-origin-missing", "packages/commands/src/families/process.ts", "run-origin", "env.run-origin"),
  // A progress ledger that exists but cannot be read: restore read access and
  // rerun the same resume; the saved checkpoint is preserved.
  // see packages/commands/src/families/process.ts (sdd resume)
  sharedGuard("resume.ledger-unreadable", "packages/commands/src/families/process.ts", "ledger-read", "sdd.resume-ledger"),
  // A started boundary while another operation is unsettled: settle the
  // in-flight operation by its own identity, then resume can continue.
  // see packages/engine/src/domains/workflow/run-resume.ts (resumeCheckpoint)
  sharedGuard("resume.ambiguous-operation", "packages/engine/src/domains/workflow/run-resume.ts", "in-flight-operation", "sdd.settle-operation"),
  sharedGuard("verify.manifest-conflict", "packages/engine/src/domains/workflow/verification.ts", "verify-manifest", "verify.manifest-status"),
  sharedGuard("verify.packet-contaminated", "packages/engine/src/domains/workflow/verification.ts", "verify-packet", "verify.packet-clean"),
  sharedGuard("verify.attempt-duplicate", "packages/engine/src/domains/workflow/verification.ts", "verify-attempt", "verify.attempt-status"),
  sharedGuard("verify.recovery-invalid", "packages/engine/src/domains/workflow/verification.ts", "verify-recovery", "verify.resolve-memo-retry"),
  // A recorded comparison whose ends share no history: choose a range whose two
  // ends share history and rerun the same review run.
  // see packages/commands/src/families/review.impl.ts (rangeUsable)
  sharedGuard("review.run.unusable-range", "packages/commands/src/families/review.impl.ts", "review-range", "review.run-range"),
  // A plan recorded Done in several terminal workflows: the replay must name
  // the owning workflow explicitly.
  // see packages/commands/src/families/execution-entries.ts (plan done replay)
  sharedGuard("plan.done-ambiguous", "packages/commands/src/families/execution-entries.ts", "plan-ownership", "plan.done-owning"),
  sharedGuard("collaboration.backup-incomplete", "packages/commands/src/families/store.ts", "backup", "store.backup"),
  // see packages/commands/src/refusal-recovery.ts (store.restore-without-authority) — a store backup or restore without collaboration authority cannot be
  // repaired by taking a backup; other producers of this code keep their family's recovery.
  sharedGuard(
    "collaboration.not-initialized",
    "packages/commands/src/families/store.ts",
    "collaboration-lane",
    "store.restore-without-authority",
    "collaboration-lane",
    ["store_authority_absent"],
  ),
  sharedGuard("collaboration.cutover-conflict", "packages/commands/src/families/store.ts", "cutover", "collab.cutover-conflict"),
  sharedGuard("collaboration.cutover-not-quiescent", "packages/commands/src/families/store.ts", "cutover", "sync.apply-run"),
  sharedGuard("collaboration.cutover-required", "packages/commands/src/families/store.ts", "cutover", "collab.cutover-required"),
  sharedGuard("collaboration.cutover-unconfirmed", "packages/commands/src/families/store.ts", "cutover", "collab.activate"),
  sharedGuard("collaboration.observation-stale", "packages/commands/src/families/store-remote-outbox.ts", "observation", "remote.observe"),
  sharedGuard("collaboration.stale-binding", "packages/commands/src/families/issue-sync.ts", "binding", "collab.adopt"),
  sharedGuard("remote.denied", "packages/commands/src/families/store-remote-outbox.ts", "remote-authority", "remote.retry-verb"),
  sharedGuard("remote.dispatch-refused", "packages/commands/src/families/store-remote-outbox.ts", "remote-dispatch", "remote.observe-dispatch"),
  sharedGuard("remote.input-invalid", "packages/commands/src/families/store-remote-outbox.ts", "remote-input", "remote.retry-verb"),
  sharedGuard("remote.intent-not-found", "packages/commands/src/families/store-remote-outbox.ts", "remote-intent", "remote.inspect-intent"),
  sharedGuard("remote.operation-conflict", "packages/commands/src/families/store-remote-outbox.ts", "remote-operation", "remote.outbox-receipt"),
  sharedGuard("remote.revoked", "packages/commands/src/families/store-remote-outbox.ts", "remote-operation", "remote.retry-verb"),
  sharedGuard("remote.scope-mismatch", "packages/commands/src/families/store-remote-outbox.ts", "remote-scope", "remote.retry-verb"),

  sharedGuard("linear.binding-incomplete", "packages/commands/src/families/issue-sync.ts", "provider-binding", "linear.fix-mstarc"),
  sharedGuard("sync.illegal-transition", "packages/commands/src/families/issue-sync.ts", "sync-transition", "sync.apply-adopt"),
  sharedGuard("sync.run-held", "packages/commands/src/families/issue-sync.ts", "sync-run", "sync.apply-take-run"),
  // see packages/commands/src/refusal-recovery.ts (pr.merge-gate) — threads stay unresolved until resolved or waived; a gate rerun reproduces the refusal.
  sharedGuard("pr.merge-gate.unresolved", "packages/commands/src/families/pr.impl.ts", "merge-gate", "pr.merge-gate"),
  sharedGuard("pr.review.post.wrong-target", "packages/commands/src/families/pr-review.impl.ts", "review-target", "pr.review.post"),
  sharedGuard("linear.rebind-refused", "packages/engine/src/domains/collaboration/repository-binding.ts", "provider-rebind", "collaboration.repository-binding"),
  sharedGuard("cleanup.refuse.active-lease", CLEANUP_SOURCE, "active-lease", "cleanup.terminal-guard"),
  sharedGuard("cleanup.refuse.foreign-worktree", CLEANUP_SOURCE, "foreign-worktree", "cleanup.terminal-guard"),
  sharedGuard("cleanup.refuse.foreign-branch", CLEANUP_SOURCE, "foreign-branch", "cleanup.terminal-guard"),
  sharedGuard("cleanup.refuse.non-terminal", CLEANUP_SOURCE, "non-terminal", "cleanup.terminal-guard"),
  sharedGuard("cleanup.refuse.open-pr-base", CLEANUP_SOURCE, "open-pr-base", "cleanup.terminal-guard"),
  sharedGuard("cleanup.refuse.checked-out", CLEANUP_SOURCE, "checked-out", "cleanup.git-checkout-detach"),
  sharedGuard("cleanup.refuse.unmerged", CLEANUP_SOURCE, "unmerged", "cleanup.git-merge"),
  sharedGuard("cleanup.refuse.unreferenced-commit", CLEANUP_SOURCE, "unreferenced-commit", "cleanup.git-branch"),
  sharedGuard("cleanup.refuse.operation-changed", CLEANUP_SOURCE, "operation-changed", "cleanup.git-recorded-head"),
  {
    // command.invalid-input is generic: the launch-directory guidance applies
    // only when the refusal carries the producing cause marker.
    // see packages/commands/src/families/launch-workspace.ts (launchDirectoryRefusal)
    code: "command.invalid-input",
    family: "shared-guard",
    sources: ["packages/commands/src/families/launch-workspace.ts"],
    recoveries: [{
      producingContext: preconditionContext("launch-directory"),
      intent: "usage.launch-directory",
      admissibleContexts: [preconditionContext("launch-directory")],
      requires: ["launch_directory"],
    }],
  },
];


/**
 * The covered inventory. Each entry names the module that raises the code, so a
 * drift in one side is visible in the other (see the source-literal test).
 */
export const REFUSAL_RECOVERIES: readonly RefusalRecoveryRegistration[] = [
  ...DELIVERY_VIOLATIONS.map((code): RefusalRecoveryRegistration => ({
    code,
    family: "delivery-check",
    sources: [DELIVERY_SOURCE],
    recoveries: stateIndependent("worktree.verify-delivery"),
    stateIndependent: true,
  })),
  {
    // Structurally non-repairable on this platform: guidance-only terminal action.
    // see packages/engine/src/domains/workflow/delivery-check.ts (platform-unsupported)
    code: "worktree.delivery.platform-unsupported",
    family: "delivery-check",
    sources: [DELIVERY_SOURCE],
    recoveries: stateIndependent("worktree.verify-terminal"),
    stateIndependent: true,
  },
  {
    // A plan write is admitted only on a running lifecycle; the repair follows
    // the observed state. `details.status` carries it.
    // see packages/engine/src/application/execution-coordination.ts (assertRunningWorkflow)
    code: "coordination.workflow-not-running",
    family: "checkout-lifecycle",
    sources: ["packages/engine/src/application/execution-coordination.ts"],
    recoveries: [
      lifecycleStep("paused", "workflow.resume", ["running"]),
      lifecycleStep("failed", "workflow.resume", ["running"]),
      lifecycleStep("stopped", "workflow.resume", ["running"]),
      // No step for `completed`: a completed lifecycle is unregistered, so a plan see docs/specs/architecture/agent-navigation.md
      // write never reaches this guard there (the read refuses with
      // coordination.workflow-not-found first) and there is nothing to repair.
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
      producingContext: lifecycleContext("running"),
      intent: "worktree.register-release",
      admissibleContexts: [lifecycleContext("completed")],
      requires: ["active_checkout_paths"],
    }],
  },
  {
    // A row's `metadata.cleanup_protective_worktree_paths` claim retains the
    // checkout; only that row's own prepare call can release it, and only while
    // its lifecycle can still revise the row. The planner refuses this reason
    // only for a revisable (non-terminal) holder: a failed, stopped or completed
    // lifecycle's protection is not a refusal at all, so no repair is registered
    // for those states and the caller's own retention note stands.
    // see packages/engine/src/domains/workflow/cleanup.ts (REASON.refuseProtectivePath)
    code: "cleanup.refuse.protective-path",
    family: "checkout-lifecycle",
    sources: [CLEANUP_SOURCE],
    recoveries: [
      lifecycleStep("running", "plan.unprotect-then-cleanup", ["running"]),
      lifecycleStep("paused", "plan.unprotect-then-cleanup", ["running"]),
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
      lifecycleStep("running", "worktree.release-then-cleanup", ["running"]),
      lifecycleStep("paused", "worktree.release-then-cleanup", ["paused"]),
      lifecycleStep("failed", "worktree.release-then-cleanup", ["running"]),
      lifecycleStep("stopped", "worktree.release-then-cleanup", ["running"]),
    ],
  },
  {
    // A locked checkout is a Git blocker; the cleanup is planned for a REGISTERED
    // lifecycle, and a completed one is unregistered, so four states reach it.
    // see packages/engine/src/domains/workflow/cleanup.ts (REASON.refuseLockedWorktree)
    code: "cleanup.refuse.locked-worktree",
    family: "checkout-lifecycle",
    sources: [CLEANUP_SOURCE, PROCESS_SOURCE],
    recoveries: REPAIRABLE_STATES.map((state) => lifecycleStep(state, "worktree.unlock-then-cleanup", [state])),
  },
  {
    // see packages/engine/src/domains/workflow/cleanup.ts (REASON.refuseDirtyWorktree)
    code: "cleanup.refuse.dirty-worktree",
    family: "checkout-lifecycle",
    sources: [CLEANUP_SOURCE, PROCESS_SOURCE],
    recoveries: REPAIRABLE_STATES.map((state) => lifecycleStep(state, "worktree.commit-then-cleanup", [state])),
  },
  ...SHARED_GUARDS,
];

const BY_CODE: ReadonlyMap<string, RefusalRecoveryRegistration> =
  new Map(REFUSAL_RECOVERIES.map((registration) => [registration.code, registration]));

/**
 * The step a covered code's refusal takes, or nothing when the code is uncovered
 * or the observed context is not registered. `observed` is a lifecycle status for
 * a lifecycle guard and a precondition name for a shared guard.
 */
export function recoveryFor(code: string, observed?: string): RecoveryStep | undefined {
  const registration = BY_CODE.get(code);
  if (registration === undefined) return undefined;
  const steps = registration.recoveries;
  if (registration.stateIndependent === true) return steps[0];
  // A shared guard is identified by its own code: its single step carries the see docs/specs/architecture/agent-navigation.md
  // precondition, which no caller has to repeat.
  if (steps.length === 1 && steps[0]!.producingContext.kind === "precondition") return steps[0];
  if (observed === undefined) return undefined;
  const match = steps.find((step) => step.producingContext.kind === "lifecycle-state"
    ? step.producingContext.state === observed
    : step.producingContext.name === observed);
  return match;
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
    const kinds = new Set(registration.recoveries.map((step) => step.producingContext.kind));
    // One code has one context KIND: a guard is either a lifecycle guard or a see docs/specs/architecture/agent-navigation.md
    // precondition guard. Mixing them would make "the observed context" ambiguous.
    if (kinds.size > 1) problems.push(`${code}: mixes lifecycle-state and precondition steps`);
    if (registration.stateIndependent === true && !kinds.has("lifecycle-state")) {
      problems.push(`${code}: stateIndependent applies only to lifecycle-state steps`);
    }
    for (const step of registration.recoveries) {
      const context = step.producingContext;
      if (context.kind === "lifecycle-state" && !states.includes(context.state)) {
        problems.push(`${code}: producing state "${context.state}" is not a lifecycle status`);
      }
      if (context.kind === "precondition" && context.name.trim() === "") {
        problems.push(`${code}: a precondition context needs a name`);
      }
      if (!intents.includes(step.intent)) {
        problems.push(`${code}: intent "${step.intent}" is not a declared recovery intent`);
      }
      if (step.admissibleContexts.length === 0) {
        problems.push(`${code}: step from ${contextKey(context)} declares no admissible context`);
      }
      for (const admissible of step.admissibleContexts) {
        if (admissible.kind !== context.kind) {
          problems.push(`${code}: step from ${contextKey(context)} declares a ${admissible.kind} admissible context`);
        }
        if (admissible.kind === "lifecycle-state" && !states.includes(admissible.state)) {
          problems.push(`${code}: admissible state "${admissible.state}" is not a lifecycle status`);
        }
      }
      if (step.requires !== undefined && step.requires.length === 0) {
        problems.push(`${code}: step from ${contextKey(context)} requires nothing; omit the field instead`);
      }
      // Admissibility is the reachable outcome of the step, not the context the see docs/specs/architecture/agent-navigation.md
      // refusal was raised in, and only a lifecycle step has a transition to prove.
      if (context.kind === "lifecycle-state" && intents.includes(step.intent)) {
        const reachable = recoveryOutcome(step.intent, context.state);
        if (reachable === undefined) {
          problems.push(`${code}: intent "${step.intent}" is not admissible from "${context.state}"`);
        } else if (!sameStates(reachable, step.admissibleContexts.map((admissible) => admissible.kind === "lifecycle-state" ? admissible.state : ""))) {
          problems.push(
            `${code}: step from "${context.state}" declares ${formatStates(step.admissibleContexts.map((one) => contextKey(one)))} but ` +
              `"${step.intent}" reaches ${formatStates(reachable.map((state) => `lifecycle:${state}`))}; ` +
              `context admissibility is a transition, not a restatement`,
          );
        }
      }
    }
    const contexts = new Set(registration.recoveries.map((step) => contextKey(step.producingContext)));
    if (contexts.size !== registration.recoveries.length) {
      problems.push(`${code}: registers two steps for one producing context`);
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
