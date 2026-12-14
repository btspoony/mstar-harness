/**
 * The command layer of the refusal recovery registry: the one place that turns
 * a registered recovery intent into the argv a refusal publishes, and the one
 * renderer of the `Recovery:` line for a covered code.
 *
 * The kernel owns which repair is lawful in which state; this module owns how
 * that repair is spelled. Every argv here is a direct literal or the canonical
 * navigation builder, so `scripts/lint-refusal-quality.ts` can prove it against
 * the live grammar instead of a hand-maintained copy of it.
 */
import { REFUSAL_RECOVERIES, recoveryFor, type RecoveryIntent, type RecoveryStep } from "@mstar-harness/engine/kernel";
import { shellWord } from "./envelope.js";
import { scopedArgv, type NavigationScope } from "./families/navigation.js";

/** A registered repair: the argv an operator runs, and the sentence that introduces it. */
type RenderedRecovery = Readonly<{ argv: string[][]; prose: string }>;

function text(value: unknown, fallback: string): string {
  return typeof value === "string" && value !== "" ? value : fallback;
}

/**
 * The argv per registered intent. Each arm names the verb the engine's own
 * refusal text describes, with the refusal's own operands substituted and a
 * placeholder only where the operator supplies the value.
 */
const RECOVERY_ARGV: Readonly<Record<RecoveryIntent, (details: Record<string, unknown> | undefined) => RenderedRecovery>> = {
  // A paused, failed or stopped lifecycle returns to running through the one
  // resume verb; the refused write is retried afterwards.
  // see packages/engine/src/application/execution-coordination.ts (assertRunningWorkflow)
  "workflow.resume": (details) => ({
    argv: [["mstar", "workflow", "resume", "--workflow", text(details?.workflow_id, "<workflow-id>"), "--reason", "<text>"]],
    prose: "A write lands only while the lifecycle runs, so resume it first and then retry the refused operation.",
  }),
  // A completed lifecycle is superseded, never reopened: reading the row is the
  // only lawful step.
  "plan.status": (details) => ({
    argv: [["mstar", "plan", "status", "--workflow", text(details?.workflow_id, "<workflow-id>"), "--plan", text(details?.plan_id, "<plan-id>")]],
    prose: "A completed lifecycle is never reopened, so supersede it: read each plan row, then register a replacement lifecycle for further work.",
  }),
  // A completed lifecycle is never amended, so every checkout it still records
  // is unreleasable until it is released on the running lifecycle, and only then
  // may the close be retried.
  // see packages/engine/src/application/execution-workflow.ts (applyLifecycleTransition)
  "worktree.register-release": (details) => {
    const workflow = text(details?.workflow_id, "<workflow-id>");
    const paths = Array.isArray(details?.active_checkout_paths)
      ? details.active_checkout_paths.filter((path): path is string => typeof path === "string" && path !== "")
      : [];
    return {
      argv: [
        ...(paths.length === 0 ? ["<path>"] : paths).map((path) => [
          "mstar", "worktree", "register", "--workflow", workflow, "--purpose", "<purpose>",
          "--path", path, "--status", "released", "--reason", "<text>",
        ]),
        ["mstar", "workflow", "close", "--workflow", workflow, "--reason", "<text>"],
      ],
      prose: "Record each operation checkout as released on the running lifecycle, then retry the close: a completed lifecycle never amends a still-active record.",
    };
  },
  // see packages/commands/src/families/process.ts (cleanupRefused)
  "worktree.cleanup": (details) => ({
    argv: [["mstar", "worktree", "cleanup", "--workflow", text(details?.workflow_id, "<workflow-id>")]],
    prose: "Correct the ownership, merge-evidence, checkout or worktree-state blocker named in the message, then rerun the cleanup.",
  }),
  // see packages/commands/src/families/process.ts (reviewSetupRollback)
  "review.prepare": (details) => ({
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

/**
 * The `Recovery:` text a covered refusal publishes, or nothing when the code is
 * uncovered, the observed state has no registered step, or the refusal lacks
 * the detail the producing cause is identified by. Returning nothing keeps the
 * caller's own text, so the registry never replaces a refusal it does not cover.
 */
export function renderRecovery(
  code: string,
  details: Record<string, unknown> | undefined,
  scope?: NavigationScope,
): string | undefined {
  // The observed lifecycle state is what a state-dependent registration resolves on.
  // A registration whose step is identified by a detail marker (a guard that
  // shares its code with other causes) resolves on that marker instead, because
  // its refusal carries the cause but no lifecycle status.
  const status = details?.status;
  const caused = REFUSAL_RECOVERIES.find((registration) => registration.code === code)
    ?.recoveries.filter((one) => one.requires !== undefined) ?? [];
  // A completed lifecycle is never amended, so its refusals stay refused even
  // when the cause marker is present: the marker only stands in for an
  // unobserved state.
  const step: RecoveryStep | undefined = recoveryFor(code, typeof status === "string" ? status : undefined)
    ?? (status === undefined && caused.length === 1 ? caused[0] : undefined);
  if (step === undefined) return undefined;
  // A step registered for one cause of a shared code only applies when that
  // cause's own detail is present; another cause keeps its own text.
  const required: readonly string[] = step.requires ?? [];
  if (required.some((key: string) => details?.[key] === undefined)) return undefined;
  const { argv, prose } = RECOVERY_ARGV[step.intent](details);
  const scoped = argv.map((one) => (scope === undefined ? one : scopedArgv(one, scope)));
  // A `<placeholder>` is prose, not a shell word: it stays unquoted so the
  // operator can read which value to supply.
  const word = (token: string): string => (/^<[^<>]+>$/.test(token) ? token : shellWord(token));
  return `${prose} Run ${scoped.map((one) => `\`${one.map(word).join(" ")}\``).join(", then ")}.`;
}
