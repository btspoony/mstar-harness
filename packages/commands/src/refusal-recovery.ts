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
import { shellQuote, shellWord } from "./shell-word.js";
import { scopedArgv, type NavigationScope } from "./families/navigation.js";

/** see docs/specs/architecture/agent-navigation.md — A registered repair: the argv an operator runs in order, and the sentence that introduces it. */
/** A structured repair that is not a CLI argv: an engine re-read or an environment publication. */
export type RecoveryAction =
  | Readonly<{ kind: "engine"; operation: "workflow-note-coverage"; workflow: string; file?: string; harness?: string }>
  | Readonly<{ kind: "env"; name: string; sourceArgv: readonly string[] }>
  | Readonly<{ kind: "terminal"; reason: string; next?: readonly string[][] }>;

type RenderedRecovery = Readonly<{ argv?: string[][]; action?: RecoveryAction; prose: string }>;

/** Append the addressed harness when the refusal carries one. see packages/commands/src/envelope.ts */
function withHarness(argv: string[], details: Record<string, unknown> | undefined): string[] {
  return typeof details?.harness === "string" && details.harness !== ""
    ? [...argv, "--harness", details.harness]
    : argv;
}

function withPlan(argv: string[], details: Record<string, unknown> | undefined): string[] {
  return typeof details?.plan_id === "string" && details.plan_id !== ""
    ? [...argv, "--plan", details.plan_id]
    : argv;
}

type Context = Readonly<{ details: Record<string, unknown> | undefined; state: string | undefined }>;

/** see docs/specs/architecture/agent-navigation.md —
 * The argv per registered intent. Each arm names the verb the engine's own
 * refusal text describes, with the refusal's own operands substituted and a
 * placeholder only where the operator supplies the value.
 */
const RECOVERY_ARGV: Readonly<Partial<Record<RecoveryIntent, (context: Context) => RenderedRecovery>>> = {
  // A paused, failed or stopped lifecycle returns to running through the one
  // resume verb; the refused write is retried afterwards.
  // see packages/engine/src/application/execution-coordination.ts (assertRunningWorkflow)
  "usage.launch-directory": () => ({
    action: { kind: "terminal", reason: "launch-directory-invalid", next: [["mstar", "mcp", "--workspace", "<workspace>"]] },
    prose: "This connection declared no workspace, so the target would be the MCP server's own launch directory. Declare the workspace with mstar mcp --workspace <absolute path>, or pass the target explicitly, then rerun the command; the harness root itself stays fixed at <main worktree>/.mstar and is named per call through harness.",
  }),
  "worktree.verify-terminal": () => ({
    action: { kind: "terminal", reason: "platform-unsupported" },
    prose: "The final-tree delivery check is unsupported on this platform and no checkout was created; preserve the final head and rerun the check on a supported POSIX runner.",
  }),
  "worktree.verify-delivery": ({ details }) => {
    const violations = Array.isArray(details?.violations) ? details.violations : [];
    const fixes = violations
      .filter((one): one is Record<string, unknown> => one !== null && typeof one === "object")
      .map((one) => (typeof one.fix === "string" ? one.fix : ""))
      .filter((fix) => fix !== "");
    return {
      argv: [["mstar", "worktree", "verify", "--delivery-check", "<json>"]],
      prose: fixes.length === 0
        ? "Apply each violation's fix from the details, then rerun the final-tree delivery check."
        : `Apply the reported fix${fixes.length === 1 ? "" : "es"}: ${fixes.join(" ")} Then resubmit the corrected --delivery-check.`,
    };
  },
  // The shared guards (#1080's join): each names the verb that clears its own
  // precondition, in the family that raises it. The operand placeholders keep the
  // argv provable while naming the exact command the operator reruns.
  // see scripts/fixtures/refusal-recovery/providers.ts — every shared guard is
  // driven by its offline provider fixture.
  // A structured engine action, not a fake CLI verb: coverage is an engine read.
  "store.backup": () => ({
    argv: [["mstar", "store", "backup", "--out", "<path>", "--harness", "<harness>"]],
    prose: "Take a verified backup of the active store, then rerun the refused command.",
  }),
  // A restore whose collaboration authority is gone cannot be repaired by taking a
  // backup first: `store backup` needs that authority, so its own retry is the same
  // refusal. The lawful step is to re-establish the lane from its recorded backup.
  // see packages/engine/src/application/store-activation.ts (backupRepositoryStores)
  // An artifact refusal names an input conflict the caller fixes directly; no
  // automatic argv fits every cause, so the repair stays caller-decided.
  // see packages/commands/src/families/artifact.ts (bundleRefused)
  "artifact.bundle-retry": () => ({
    action: { kind: "terminal", reason: "caller-decides" },
    prose: "Fix the named input conflict, then rerun the refused artifact command.",
  }),
  "store.restore-without-authority": () => ({
    action: { kind: "terminal", reason: "collaboration-authority-absent" },
    prose: "No collaboration authority exists in this checkout, so no backup can be taken and the refused restore cannot be retried as-is. Restore the recorded repository backup with mstar store collaboration restore --harness <abs> --backup <abs-manifest> --operator <name> --attestation <abs-json> from the release that published it, or initialize a fresh lane with mstar store upgrade --operator <name> --harness <abs> when the recorded backup is intentionally abandoned.",
  }),
  // A cutover publication owned by another release is not repaired here: the
  // reviewed cutover lives on the 5.x release line documented in docs/migration-6.0.md.
  "collab.cutover-conflict": () => ({
    action: { kind: "terminal", reason: "cutover-manifest-foreign" },
    prose: "This store or staged lane already holds a cutover publication from another release, so nothing here overwrites it. Complete the reviewed collaboration cutover with the release that wrote the combined source, as described in docs/migration-6.0.md, then upgrade on this build. Nothing was written.",
  }),
  "collab.cutover-not-quiescent": () => ({
    action: { kind: "terminal", reason: "cutover-journal-unsettled" },
    prose: "This lane still holds unsettled pre-5.0 cutover journal rows that this build has no command to settle. Complete the reviewed migration on the 5.x release line described in docs/migration-6.0.md, then upgrade with mstar store upgrade --operator <name>. Nothing was written.",
  }),
  // The combined store carries no project identity, which only the release that
  // wrote it can stage; the reviewed cutover runs on that 5.x release line.
  // see docs/migration-6.0.md
  "collab.cutover-required": () => ({
    action: { kind: "terminal", reason: "cutover-source-incomplete" },
    prose: "This combined store carries no project identity, which only the release that wrote it can stage: complete the reviewed collaboration cutover with that release on the 5.x release line described in docs/migration-6.0.md, then upgrade with mstar store upgrade --operator <name>. Nothing was written, and this build never upgrades an earlier combined source.",
  }),
  "collab.activate": () => ({
    action: { kind: "terminal", reason: "cutover-unconfirmed" },
    prose: "Do not retry blindly and do not treat the source as unchanged: inspect the persisted fence record, the retained pre-fence image and the source's schema and tables, then recover from that verified evidence with the release that performed the cutover as described in docs/migration-6.0.md.",
  }),
  // Re-submitting the observation the refusal reports as stale cannot clear it: the
  // operator has to bring back a NEW traversal of the selector.
  // see packages/commands/src/families/store.ts (remote observe)
  "remote.observe": () => ({
    action: { kind: "terminal", reason: "observation-refresh-required" },
    prose: "The recorded observation is stale, so resubmitting it cannot clear the refusal. Restore Git access to the canonical origin and the protected selector ref, take a fresh host traversal of that selector, then submit it with mstar store collaboration remote observe --harness <abs> --input <abs-json>.",
  }),
  "collab.adopt": ({ details }) => ({
    // see packages/commands/src/families/store.ts (store.collaboration.adopt) — the
    // harness stays a placeholder, while the observed generation substitutes --expect-store.
    argv: [["mstar", "store", "collaboration", "adopt", "--harness", "<abs>", "--expect-store", text(details?.store_id, "<store-id>")]],
    prose: "Adopt the published collaboration authority binding with the absolute harness and published store id, then rerun the refused command.",
  }),
  "remote.retry-verb": ({ details }) => {
    // The refusal names the verb it refused; the corrected input is resubmitted
    // with the SAME verb and only the operands that verb's own CLI grammar requires.
    // see packages/commands/src/families/store.ts (remoteDefinition)
    const verb = typeof details?.refused_verb === "string" && details.refused_verb !== "" ? details.refused_verb : "bind";
    const input = "<input>";
    const argsByVerb: Readonly<Record<string, readonly string[]>> = {
      "status": [],
      "bind": ["--input", input],
      "observe": ["--input", input],
    };
    const args = argsByVerb[verb] ?? ["--input", input];
    return {
      argv: [[
        "mstar", "store", "collaboration", "remote", verb,
        ...args,
        "--harness", text(details?.harness, "<harness>"),
      ]],
      prose: "Correct the refused input, then resubmit the same remote verb with the same operation id.",
    };
  },
  "remote.bind": ({ details }) => ({
    argv: [["mstar", "store", "collaboration", "remote", "bind", "--input", text(details?.input, "<input>"), "--harness", text(details?.harness, "<harness>")]],
    prose: "Correct the document or the verified remote scope, then resubmit the bind.",
  }),
  // Re-running the gate with the same unresolved threads reproduces the refusal;
  // the threads themselves must change (or a recorded waiver must cover them).
  // see packages/commands/src/families/pr.impl.ts (mergeGate)
  "pr.merge-gate": () => ({
    action: { kind: "terminal", reason: "merge-threads-unresolved" },
    prose: "The listed review threads are still unresolved, so rerunning the gate reproduces this refusal. Resolve every thread the refusal names, or record a two-confirmation per-thread waiver in {head, confirmations: 2, threads: [...], digest} and rerun mstar pr merge-gate --pr <n> with that confirmation.",
  }),
  "collaboration.repository-binding": ({ details }) => ({
    argv: [["mstar", "store", "collaboration", "show", "--harness", text(details?.harness, "<harness>")]],
    prose: "A repository mirrors one external Linear project. Inspect the recorded binding with the shown command; a different remote project needs a repository configured for that project.",
  }),
  "pr.review.post": () => ({
    argv: [["mstar", "pr", "review", "post", "--pr", "<pr>", "--body-file", "<body-file>"]],
    prose: "Address the review target, then post with the corrected pull-request body.",
  }),
  "review.run-range": () => ({
    argv: [[
      "mstar", "review", "run",
      "--target", "<target>",
      "--diff-file", "<diff-file>",
      "--reviews-dir", "<reviews-dir>",
    ]],
    prose: "Choose a review whose two ends share history, then rerun the review run.",
  }),
  "collaboration.bind": ({ details }) => ({
    argv: [["mstar", "store", "collaboration", "bind", "--harness", text(details?.harness, "<harness>")]],
    prose: "Bring this store's collaboration lane to the state the refusal names, then rerun the refused command.",
  }),
  "audit.findings-retry": ({ details }) => ({
    argv: [[
      "mstar", "audit", "report",
      text(details?.findings, "<findings-file>"),
      "--dir", text(details?.dir, "<out-dir>"),
    ]],
    prose: "Correct the findings file the message names, then rerun the audit report scaffold.",
  }),
  "audit.rerun": ({ details }) => ({
    argv: [["mstar", "audit", "scan", text(details?.audit_kind, "<audit-kind>"), "--dir", text(details?.dir, "<out-dir>")]],
    prose: "Correct the audit run's inputs or output directory, then rerun the scan.",
  }),
  "harness.paths": ({ details }) => ({
    argv: [["mstar", "harness", "paths", text(details?.path, "<path>")]],
    prose: "Point the resolution at a directory inside an existing harness, then rerun the same check.",
  }),
  "pr.rerun": ({ details }) => ({
    argv: [["mstar", "pr", "merge-gate", "--pr", text(details?.pr, "<pr-number>")]],
    prose: "Resolve the pull-request condition the message names, then rerun the refused command.",
  }),
  "review.prepare": ({ details }) => ({
    argv: [["mstar", "review", "prepare", "--path", text(details?.path, "<worktree-path>"), "--branch", text(details?.branch, "<branch>")]],
    prose: "Execute the git command named in each retained-resource clause of the message, then rerun the review setup.",
  }),
  "review.prepare-recover": ({ details }) => {
    const repoRaw = details?.repo_root;
    const wtRaw = details?.worktree_path;
    const resume = typeof details?.commit === "string" && details.commit !== ""
      ? ["--commit", details.commit]
      : typeof details?.branch === "string" && details.branch !== ""
        ? ["--branch", details.branch]
        : typeof details?.pr === "string" && details.pr !== ""
          ? ["--pr", details.pr]
          : undefined;
    if (typeof repoRaw !== "string" || repoRaw === "" || typeof wtRaw !== "string" || wtRaw === "" || resume === undefined) {
      return {
        action: { kind: "terminal", reason: "review-setup-operands-missing" },
        prose: "The retained review checkout operands are incomplete; inspect with git worktree list --porcelain and remove nothing until the checkout's path, repository and resume selector are proven.",
      };
    }
    const repo = repoRaw;
    const worktree = wtRaw;
    const shapes = Array.isArray(details?.shapes)
      ? details.shapes.filter((shape): shape is string => typeof shape === "string" && shape !== "")
      : ["locked"];
    const retry = ["mstar", "review", "prepare", "--path", worktree, ...resume];
    // The checkout is already gone and only the setup-created branch was kept: see packages/commands/src/envelope.ts
    // no unlock/remove applies; rerunning prepare selects a fresh branch.
    if (shapes.every((shape) => shape === "branch-kept")) {
      return {
        argv: [retry],
        prose: "The retained checkout is already removed; the setup-created branch is preserved because it holds the fetched head. Rerun the review setup, and delete that branch only after its head is reviewed or merged.",
      };
    }
    if (shapes.includes("dirty") || shapes.includes("moved") || shapes.includes("unproven")) {
      const argv: string[][] = [];
      if (shapes.includes("locked")) argv.push(["git", "-C", repo, "worktree", "unlock", worktree]);
      if (shapes.includes("dirty")) argv.push(["git", "-C", worktree, "stash", "push", "--include-untracked", "-m", "review-setup-rollback"]);
      if (shapes.includes("moved") || shapes.includes("unproven")) {
        const head = details?.preserve_head;
        if (typeof head !== "string" || head === "") {
          return {
            action: { kind: "terminal", reason: "review-setup-preserve-head-missing" },
            prose: "The retained checkout carries work no surviving ref contains; inspect it and publish that commit on a branch before removing the checkout, then rerun the review setup.",
          };
        }
        argv.push(["git", "-C", worktree, "branch", text(details?.preserve_branch, "<preserve-branch>"), head]);
      }
      argv.push(["git", "-C", repo, "worktree", "remove", worktree], retry);
      return { argv, prose: "Preserve the retained review work first, then remove the checkout and rerun the review setup." };
    }
    if (shapes.includes("not-root") || shapes.includes("unregistered") || shapes.includes("unknown")) {
      return {
        action: { kind: "terminal", reason: "review-setup-retained-inspect" },
        prose: "The retained path is not proven to be this setup's checkout; inspect it with git worktree list --porcelain and git status --porcelain and remove only your own registration, then rerun the review setup.",
      };
    }
    if (shapes.includes("locked")) {
      return {
        argv: [["git", "-C", repo, "worktree", "unlock", worktree], ["git", "-C", repo, "worktree", "remove", worktree], retry],
        prose: "The retained review checkout is locked; unlock it, remove it, then rerun the review setup.",
      };
    }
    return { argv: [["git", "-C", repo, "worktree", "remove", worktree], retry], prose: "Remove the retained review checkout, then rerun the review setup." };
  },
  "verify.manifest-status": ({ details }) => ({
    argv: [withHarness(withPlan(["mstar", "verify", "status", "--run", text(details?.run_id, "<run-id>")], details), details)],
    prose: "Inspect the existing manifest, then rerun the same command with matching flags (matching --prototype-revision, or matching plan id and cadence on init), or use a distinct --run id.",
  }),
  "verify.packet-clean": ({ details }) => ({
    argv: [withHarness(withPlan(["mstar", "verify", "packet", "--run", text(details?.run_id, "<run-id>"), "--cp", text(details?.cp, "<CPk>"), "--observation-text", "<text>"], details), details)],
    prose: "Capture a clean observation without source files, diff headers, or review reports, then retry with --observation <abs-path> (or --observation-text <text>, or --base-observation <abs-path> --cp-observation <abs-path> for async-sidecar).",
  }),
  "verify.attempt-status": ({ details }) => ({
    argv: [withHarness(withPlan(["mstar", "verify", "status", "--run", text(details?.run_id, "<run-id>")], details), details)],
    prose: "Inspect recorded attempts, then retry mstar verify record with a fresh --attempt-id or omit --attempt-id to auto-allocate the next sequence id.",
  }),
  "verify.resolve-memo-retry": ({ details }) => ({
    argv: [withHarness(withPlan(["mstar", "verify", "resolve-memo", "--run", text(details?.run_id, "<run-id>"), "--memo", text(details?.memo_id, "<memo-id>"), "--disposition", "fixed-and-reverified", "--reason", "<text>"], details), details)],
    prose: "For fixed-and-reverified, either record a post-failure on-track attempt for the same CP (optionally pass --recovery-attempt <attempt-id>) or pass a non-empty --reason <text>; then retry resolving the Steering Memo.",
  }),
};

function text(value: unknown, fallback: string): string {
  return typeof value === "string" && value !== "" ? value : fallback;
}

/** see docs/specs/architecture/refusal-recovery.md — the selected cleanup workflow every worktree-cleanup retry addresses, bound to the refusal's own harness. */
function cleanupRetryArgv(details: Record<string, unknown> | undefined): string[] {
  const workflow = text(details?.workflow_id, "<workflow-id>");
  return withHarness(["mstar", "worktree", "cleanup", "--workflow", text(details?.selected_workflow, workflow)], details);
}

const RETIRED_RECOVERY_INTENTS: ReadonlySet<RecoveryIntent> = new Set<RecoveryIntent>([
  "workflow.resume", "plan.status", "plan.unprotect-then-cleanup", "worktree.register-release",
  "worktree.release-then-cleanup", "worktree.unlock-then-cleanup", "worktree.commit-then-cleanup",
  "cleanup.terminal-guard", "cleanup.git-checkout-detach", "cleanup.git-merge", "cleanup.git-branch",
  "cleanup.git-recorded-head", "store.initialize", "store.fresh-init", "input.correct",
  "persist.delete", "persist.write", "evidence.record", "plan.done-owning", "plan.run",
  "session.run-recover", "workflow.close-recover", "workflow.resume-recover", "iteration.run",
  "sdd.context-repair", "sdd.check-context", "sdd.resume-ledger", "sdd.settle-operation",
  "worktree.cleanup", "ledger.coverage-recover", "env.run-origin",
]);

function renderedRecovery(intent: RecoveryIntent, context: Context): RenderedRecovery {
  if (RETIRED_RECOVERY_INTENTS.has(intent)) {
    return { argv: [["mstar", "status", "snapshot"]], prose: "The retired execution command is replaced by the file-native run ledger; inspect it with mstar status snapshot." };
  }
  const arm = RECOVERY_ARGV[intent];
  return arm === undefined
    ? { argv: [["mstar", "status", "snapshot"]], prose: "Inspect the file-native run ledger with mstar status snapshot." }
    : arm(context);
}

/** The shared shell-safe spelling of one recovery command; a `<placeholder>` stays readable. */
export function formatRecoveryArgv(argv: readonly string[]): string {
  return argv.map((token) => (/^<[^<>]+>$/.test(token) ? token : shellWord(token))).join(" ");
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
  // The observed lifecycle state is what a state-dependent registration resolves on. see packages/commands/src/envelope.ts
  const status = details?.status;
  const state = typeof status === "string" ? status : undefined;
  // The executable continuation ignores the producer's prose marker: a precise
  // sentence still needs a command the operator can run.
  // see packages/commands/src/envelope.ts (registryNext)
  const step = resolveStep(code, state, details, { deferToProducer: false });
  if (step === undefined) return undefined;
  const { argv } = renderedRecovery(step.intent, { details, state });
  return argv === undefined ? undefined : argv.map((one) => (scope === undefined ? one : scopedArgv(one, scope)));
}

/** The registry argv as a mutable next[] list, or nothing when the code has no argv step. see packages/commands/src/envelope.ts */
/** The argv a specific registered step publishes; the gate judges the step, not a code-wide lookup. */
export function recoveryArgvForStep(
  step: Readonly<{ intent: RecoveryIntent }>,
  details: Record<string, unknown> | undefined,
): readonly string[][] | undefined {
  const intent: RecoveryIntent = step.intent;
  if (!(intent in RECOVERY_ARGV) && !RETIRED_RECOVERY_INTENTS.has(intent)) return undefined;
  const state = typeof details?.status === "string" ? details.status : undefined;
  return renderedRecovery(intent, { details, state }).argv;
}

/** The typed action a specific registered step publishes. */
export function recoveryActionForStep(
  step: Readonly<{ intent: RecoveryIntent }>,
  details: Record<string, unknown> | undefined,
): RecoveryAction | undefined {
  const intent: RecoveryIntent = step.intent;
  if (!(intent in RECOVERY_ARGV) && !RETIRED_RECOVERY_INTENTS.has(intent)) return undefined;
  const state = typeof details?.status === "string" ? details.status : undefined;
  return renderedRecovery(intent, { details, state }).action;
}

export function recoveryNext(
  code: string,
  details: Record<string, unknown> | undefined,
): string[][] | undefined {
  const argv = recoveryArgv(code, details);
  return argv === undefined ? undefined : argv.map((one) => [...one]);
}

/** The structured action a covered refusal takes, when its step is an action (not argv). */
export function recoveryAction(
  code: string,
  details: Record<string, unknown> | undefined,
): RecoveryAction | undefined {
  const status = details?.status;
  const state = typeof status === "string" ? status : undefined;
  // Structural actions are judged on the registered step, not on the producer's
  // sentence marker: a terminal action is still the repair even when the family
  // authored the sentence.
  // see scripts/generate-refusal-recovery-matrix.ts (runRow)
  const step = resolveStep(code, state, details, { deferToProducer: false });
  if (step === undefined) return undefined;
  return renderedRecovery(step.intent, { details, state }).action;
}

/** see docs/specs/architecture/agent-navigation.md —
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
  options: { readonly deferToProducer?: boolean } = {},
): RecoveryStep | undefined {
  const caused = REFUSAL_RECOVERIES.find((registration) => registration.code === code)
    ?.recoveries.filter((one) => one.requires !== undefined) ?? [];
  // A producer that reports a cause the registry cannot distinguish marks its
  // own text authoritative: the family's cause-specific guidance is more precise
  // than the registered aggregate step, so the SENTENCE defers to it. The
  // executable next[] is still the registered step's, because a precise sentence
  // without a runnable command leaves the operator with prose only.
  // see packages/commands/src/families/store.ts (recovery_authoritative)
  if (options.deferToProducer !== false && details?.recovery_authoritative === true) return undefined;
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
  // One resolution, two forms: the sentence renders exactly the argv this see packages/commands/src/envelope.ts
  // function returns, so the matrix runs what the operator reads.
  const status = details?.status;
  const state = typeof status === "string" ? status : undefined;
  const step = resolveStep(code, state, details);
  if (step === undefined) return undefined;
  const rendered = renderedRecovery(step.intent, { details, state });
  const argv = recoveryArgv(code, details, scope);
  if (rendered.action !== undefined) return rendered.prose;
  if (argv === undefined) return undefined;
  // A `<placeholder>` is prose, not a shell word: it stays unquoted so the see packages/commands/src/envelope.ts
  // operator can read which value to supply.
  return `${rendered.prose} Run ${argv.map((one) => `\`${formatRecoveryArgv(one)}\``).join(", then ")}.`;
}
