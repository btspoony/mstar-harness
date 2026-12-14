/**
 * The command layer of the refusal recovery registry: the one place that turns
 * a registered recovery intent into the argv a refusal publishes, and the one
 * renderer of the `Recovery:` line for a covered code.
 *
 * The kernel owns which repair is lawful in which state; this module owns how
 * that repair is spelled, in the order the producing module's own text states.
 * Every argv here is a direct literal, so `scripts/lint-refusal-quality.ts` can
 * prove it against the live grammar instead of a hand-maintained copy of it.
 */
import { REFUSAL_RECOVERIES, recoveryFor, type RecoveryIntent, type RecoveryStep } from "@mstar-harness/engine/kernel";
import { shellWord } from "./envelope.js";
import { scopedArgv, type NavigationScope } from "./families/navigation.js";

/** A registered repair: the argv an operator runs in order, and the sentence that introduces it. */
type RenderedRecovery = Readonly<{ argv: string[][]; prose: string }>;

type Context = Readonly<{ details: Record<string, unknown> | undefined; state: string | undefined }>;

/**
 * The argv per registered intent. Each arm names the verb the engine's own
 * refusal text describes, with the refusal's own operands substituted and a
 * placeholder only where the operator supplies the value.
 */
const RECOVERY_ARGV: Readonly<Record<RecoveryIntent, (context: Context) => RenderedRecovery>> = {
  // A paused, failed or stopped lifecycle returns to running through the one
  // resume verb; the refused write is retried afterwards.
  // see packages/engine/src/application/execution-coordination.ts (assertRunningWorkflow)
  "workflow.resume": ({ details }) => ({
    argv: [["mstar", "workflow", "resume", "--workflow", text(details?.workflow_id, "<workflow-id>"), "--reason", "<text>"]],
    prose: "A write lands only while the lifecycle runs, so resume it first and then retry the refused operation.",
  }),
  // A completed lifecycle is superseded, never reopened: reading the row is the
  // only lawful step.
  "plan.status": ({ details }) => ({
    argv: [["mstar", "plan", "status", "--workflow", text(details?.workflow_id, "<workflow-id>"), "--plan", text(details?.plan_id, "<plan-id>")]],
    prose: "A completed lifecycle is never reopened, so supersede it: read each plan row, then register a replacement lifecycle for further work.",
  }),
  // A row's keep-claim is released by that row's own prepare call, and only
  // while its lifecycle can revise the row: a paused or failed/stopped holder is
  // reopened first, and a terminal one is restored to its own outcome after the
  // edit. A completed lifecycle never amends and has no step.
  // see packages/commands/src/families/process.ts (protectiveRetentionNote)
  "plan.unprotect-then-cleanup": ({ details, state }) => {
    const workflow = text(details?.workflow_id, "<workflow-id>");
    const plan = text(details?.plan_id, "<plan-id>");
    const path = text(details?.path, "<path>");
    // The claim belongs to the retaining row's workflow, while the retried
    // cleanup runs on the workflow the operator selected.
    // see packages/commands/src/families/process.ts (cleanupRetryCommand)
    const selected = text(details?.selected_workflow, workflow);
    const reopen = state === "paused" || state === "failed" || state === "stopped";
    const restore = state === "failed" || state === "stopped";
    const argv: string[][] = [];
    if (reopen) argv.push(["mstar", "workflow", "resume", "--workflow", workflow, "--reason", "<text>"]);
    argv.push(["mstar", "plan", "prepare", "--workflow", workflow, "--plan", plan, "--unprotect-worktree-path", path]);
    if (restore && state !== undefined) {
      argv.push(["mstar", "workflow", "close", "--workflow", workflow, "--outcome", state, "--reason", "<text>"]);
    }
    argv.push(["mstar", "worktree", "cleanup", "--workflow", selected]);
    return {
      argv,
      prose: restore
        ? "The retaining lifecycle is closed, so reopen it, release the row's keep-claim, restore that outcome, then rerun the cleanup; a completed lifecycle never amends."
        : "Release the row's keep-claim on the retained checkout, then rerun the cleanup.",
    };
  },
  // A recorded operation checkout is released on its holder's lifecycle — reopened
  // first when that lifecycle is failed or stopped — and the retried close then
  // lands. A completed lifecycle is never amended, so no step exists there.
  // see packages/engine/src/application/execution-workflow.ts (applyLifecycleTransition)
  "worktree.register-release": ({ details }) => {
    const workflow = text(details?.workflow_id, "<workflow-id>");
    const paths = checkoutPaths(details);
    return {
      argv: [
        ...(paths.length === 0 ? ["<path>"] : paths).map((path) => releaseArgv(workflow, path)),
        ["mstar", "workflow", "close", "--workflow", workflow, "--reason", "<text>"],
      ],
      prose: "Record each operation checkout as released on the running lifecycle, then retry the close: a completed lifecycle never amends a still-active record.",
    };
  },
  // The same release, retried as a cleanup of the retaining workflow instead of
  // a close. A paused lifecycle admits the workflow operation directly.
  // see packages/commands/src/families/process.ts (operationReleaseSequence)
  "worktree.release-then-cleanup": ({ details, state }) => {
    const workflow = text(details?.workflow_id, "<workflow-id>");
    const paths = checkoutPaths(details);
    const argv: string[][] = [];
    if (state === "failed" || state === "stopped") {
      argv.push(["mstar", "workflow", "resume", "--workflow", workflow, "--reason", "<text>"]);
    }
    for (const path of paths.length === 0 ? ["<path>"] : paths) argv.push(releaseArgv(workflow, path));
    // The release addresses the record's holder; the retried cleanup runs on the
    // workflow the operator selected.
    // see packages/commands/src/families/process.ts (cleanupRetryCommand)
    argv.push(["mstar", "worktree", "cleanup", "--workflow", text(details?.selected_workflow, workflow)]);
    return {
      argv,
      prose: "Release the operation checkout record on its holder's lifecycle, then rerun the cleanup; a completed lifecycle has no release of its own.",
    };
  },
  // An apply-time cleanup blocker outside the planned retention reasons.
  // see packages/commands/src/families/process.ts (cleanupRefused)
  "worktree.cleanup": ({ details }) => ({
    argv: [["mstar", "worktree", "cleanup", "--workflow", text(details?.workflow_id, "<workflow-id>")]],
    prose: "Correct the ownership, merge-evidence, checkout or worktree-state blocker named in the message, then rerun the cleanup.",
  }),
  // A locked checkout is unlocked in Git and then re-planned by the cleanup.
  // see packages/engine/src/domains/workflow/cleanup.ts (REASON.refuseLockedWorktree)
  "worktree.unlock-then-cleanup": ({ details }) => {
    const workflow = text(details?.workflow_id, "<workflow-id>");
    return {
      argv: [
        ["git", "-C", text(details?.repo_root, "<repo-root>"), "worktree", "unlock", text(details?.path, "<path>")],
        ["mstar", "worktree", "cleanup", "--workflow", workflow],
      ],
      prose: "Unlock the retained checkout in Git, then rerun the cleanup.",
    };
  },
  // A dirty checkout is cleared by preserving its changes: the stash keeps them
  // reachable, which is the lossless form of the engine's "commit, stash or
  // discard". The rerun then plans the removal.
  // see packages/engine/src/domains/workflow/cleanup.ts (REASON.refuseDirtyWorktree)
  "worktree.commit-then-cleanup": ({ details }) => {
    const path = text(details?.path, "<path>");
    return {
      argv: [
        ["git", "-C", path, "stash", "push", "--include-untracked", "-m", "mstar cleanup recovery"],
        ["mstar", "worktree", "cleanup", "--workflow", text(details?.workflow_id, "<workflow-id>")],
      ],
      prose: `Commit, stash or discard the changes in ${path} so the checkout is clean, then rerun the cleanup.`,
    };
  },
  // see packages/commands/src/families/process.ts (reviewSetupRollback)
  "review.prepare": ({ details }) => ({
    argv: [["mstar", "review", "prepare", "--path", text(details?.path, "<worktree-path>"), "--branch", text(details?.branch, "<branch>")]],
    prose: "Execute the git command named in each retained-resource clause of the message, then rerun the review setup.",
  }),
  // The final-tree gate reports one fix per violation in `details.violations`;
  // the registered step is the same check, rerun after those fixes.
  // see packages/engine/src/domains/workflow/delivery-check.ts (deliveryTreeCheck)
  "worktree.verify-delivery": () => ({
    argv: [["mstar", "worktree", "verify", "--delivery-check", "<json>"]],
    prose: "Apply each violation's fix from the details, then rerun the final-tree delivery check.",
  }),
};

function text(value: unknown, fallback: string): string {
  return typeof value === "string" && value !== "" ? value : fallback;
}

function checkoutPaths(details: Record<string, unknown> | undefined): readonly string[] {
  const paths = details?.active_checkout_paths ?? details?.paths;
  return Array.isArray(paths) ? paths.filter((path): path is string => typeof path === "string" && path !== "") : [];
}

function releaseArgv(workflow: string, path: string): string[] {
  return ["mstar", "worktree", "register", "--workflow", workflow, "--purpose", "<purpose>", "--path", path, "--status", "released", "--reason", "<text>"];
}

/**
 * The ordered argv a covered refusal publishes, or nothing when the code is
 * uncovered, the observed state has no registered step, or the refusal lacks the
 * detail the producing cause is identified by. This is the executable form the
 * recovery matrix runs; `renderRecovery` is its prose.
 */
export function recoveryArgv(
  code: string,
  details: Record<string, unknown> | undefined,
  scope?: NavigationScope,
): readonly string[][] | undefined {
  // The observed lifecycle state is what a state-dependent registration resolves on.
  const status = details?.status;
  const state = typeof status === "string" ? status : undefined;
  const step = resolveStep(code, state, details);
  if (step === undefined) return undefined;
  const { argv } = RECOVERY_ARGV[step.intent]({ details, state });
  return argv.map((one) => (scope === undefined ? one : scopedArgv(one, scope)));
}

/**
 * The registered step a covered refusal takes, or nothing when the code is
 * uncovered, the observed state has no step, or the refusal lacks the detail the
 * producing cause is identified by. A registration whose step carries a cause
 * marker (a guard sharing its code with other causes) resolves on that marker
 * when the refusal carries no lifecycle status; a completed lifecycle never
 * amends, so the marker never stands in for an observed terminal state.
 */
function resolveStep(
  code: string,
  state: string | undefined,
  details: Record<string, unknown> | undefined,
): RecoveryStep | undefined {
  const caused = REFUSAL_RECOVERIES.find((registration) => registration.code === code)
    ?.recoveries.filter((one) => one.requires !== undefined) ?? [];
  const step: RecoveryStep | undefined = recoveryFor(code, state)
    ?? (state === undefined && caused.length === 1 ? caused[0] : undefined);
  if (step === undefined) return undefined;
  const required: readonly string[] = step.requires ?? [];
  return required.some((key: string) => details?.[key] === undefined) ? undefined : step;
}

/** The published `Recovery:` sentence for a covered refusal; see `recoveryArgv`. */
export function renderRecovery(
  code: string,
  details: Record<string, unknown> | undefined,
  scope?: NavigationScope,
): string | undefined {
  // One resolution, two forms: the sentence renders exactly the argv this
  // function returns, so the matrix runs what the operator reads.
  const status = details?.status;
  const state = typeof status === "string" ? status : undefined;
  const step = resolveStep(code, state, details);
  const argv = recoveryArgv(code, details, scope);
  if (step === undefined || argv === undefined) return undefined;
  const { prose } = RECOVERY_ARGV[step.intent]({ details, state });
  // A `<placeholder>` is prose, not a shell word: it stays unquoted so the
  // operator can read which value to supply.
  const word = (token: string): string => (/^<[^<>]+>$/.test(token) ? token : shellWord(token));
  return `${prose} Run ${argv.map((one) => `\`${one.map(word).join(" ")}\``).join(", then ")}.`;
}
