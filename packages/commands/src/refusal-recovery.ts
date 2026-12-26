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
const RECOVERY_ARGV: Readonly<Record<RecoveryIntent, (context: Context) => RenderedRecovery>> = {
  // A paused, failed or stopped lifecycle returns to running through the one
  // resume verb; the refused write is retried afterwards.
  // see packages/engine/src/application/execution-coordination.ts (assertRunningWorkflow)
  "workflow.resume": ({ details }) => ({
    argv: [["mstar", "workflow", "resume", "--workflow", text(details?.workflow_id, "<workflow-id>"), "--reason", "<text>"]],
    prose: "A write lands only while the lifecycle runs, so resume it first and then retry the refused operation.",
  }),
  // A completed lifecycle is superseded, never reopened: reading the row is the see packages/commands/src/envelope.ts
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
    if (reopen) argv.push(withHarness(["mstar", "workflow", "resume", "--workflow", workflow, "--reason", "<text>"], details));
    argv.push(withHarness(["mstar", "plan", "prepare", "--workflow", workflow, "--plan", plan, "--unprotect-worktree-path", path], details));
    if (restore && state !== undefined) {
      argv.push(withHarness(["mstar", "workflow", "close", "--workflow", workflow, "--outcome", state, "--reason", "<text>"], details));
    }
    argv.push(withHarness(["mstar", "worktree", "cleanup", "--workflow", selected], details));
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
      argv.push(withHarness(["mstar", "workflow", "resume", "--workflow", workflow, "--reason", "<text>"], details));
    }
    for (const path of paths.length === 0 ? ["<path>"] : paths) argv.push(withHarness(releaseArgv(workflow, path), details));
    // The release addresses the record's holder; the retried cleanup runs on the
    // workflow the operator selected.
    // see packages/commands/src/families/process.ts (cleanupRetryCommand)
    argv.push(withHarness(["mstar", "worktree", "cleanup", "--workflow", text(details?.selected_workflow, workflow)], details));
    return {
      argv,
      prose: "Release the operation checkout record on its holder's lifecycle, then rerun the cleanup; a completed lifecycle has no release of its own.",
    };
  },
  // A locked checkout is unlocked in Git and then re-planned by the cleanup.
  // see packages/engine/src/domains/workflow/cleanup.ts (REASON.refuseLockedWorktree)
  "worktree.unlock-then-cleanup": ({ details }) => ({
    argv: [
      ["git", "-C", text(details?.repo_root, "<repo-root>"), "worktree", "unlock", text(details?.path, "<path>")],
      cleanupRetryArgv(details),
    ],
    prose: "Unlock the retained checkout in Git, then rerun the cleanup.",
  }),
  // A dirty checkout is cleared by preserving its changes: the stash keeps them
  // reachable, which is the lossless form of the engine's "commit, stash or
  // discard". The rerun then plans the removal.
  // see packages/engine/src/domains/workflow/cleanup.ts (REASON.refuseDirtyWorktree)
  "worktree.commit-then-cleanup": ({ details }) => {
    const path = text(details?.path, "<path>");
    return {
      argv: [
        ["git", "-C", path, "stash", "push", "--include-untracked", "-m", "mstar cleanup recovery"],
        cleanupRetryArgv(details),
      ],
      prose: `Commit, stash or discard the changes in ${formatRecoveryArgv([path])} so the checkout is clean, then rerun the cleanup.`,
    };
  },
  // The final-tree gate reports one fix per violation; the check itself is
  // re-run unchanged, so re-publishing the SAME payload would reproduce the
  // refusal. The registered step therefore carries the violation's own `fix`
  // as the correction the operator applies before resubmitting.
  // see packages/engine/src/domains/workflow/delivery-check.ts (deliveryTreeCheck)
  "usage.launch-directory": () => ({
    action: { kind: "terminal", reason: "launch-directory-invalid", next: [["mstar", "mcp", "--workspace", "<workspace>"]] },
    prose: "This connection declared no workspace, so the target would be the MCP server's own launch directory. Declare the workspace with mstar mcp --workspace <absolute path>, or pass the target explicitly, then rerun the command; the harness root itself stays fixed at <main worktree>/.mstar and is named per call through harness.",
  }),
  "cleanup.terminal-guard": ({ details }) => ({
    action: { kind: "terminal", reason: "cleanup-protective-condition" },
    prose: `The cleanup planner retained this target because its protective condition still holds (active lease, foreign ownership, non-terminal lifecycle or open PR base). Preserve the target, clear that condition through its owning workflow, then rerun ${formatRecoveryArgv(cleanupRetryArgv(details))}.`,
  }),
  "cleanup.git-checkout-detach": ({ details }) => ({
    argv: [
      ["git", "-C", text(details?.repo_root, "<repo-root>"), "-C", text(details?.path, "<path>"), "checkout", "-q", "--detach"],
      cleanupRetryArgv(details),
    ],
    prose: "Detach the retained checkout so it is no longer the branch's checked-out worktree, then rerun the cleanup.",
  }),
  "cleanup.git-merge": ({ details }) => ({
    argv: [
      ["git", "-C", text(details?.repo_root, "<repo-root>"), "merge", "-q", "--no-ff", "--no-edit", text(details?.branch, "<branch>")],
      cleanupRetryArgv(details),
    ],
    prose: "Merge the branch so it is no longer unmerged, then rerun the cleanup.",
  }),
  "cleanup.git-branch": ({ details }) => {
    const repoRoot = text(details?.repo_root, "<repo-root>");
    const branch = text(details?.branch, "<branch>");
    const commit = typeof details?.commit === "string" ? details.commit : "<commit>";
    const path = text(details?.path, "<path>");
    if (commit === "") {
      return {
        argv: [
          ["git", "-C", path, "rev-parse", "--verify", "HEAD"],
          cleanupRetryArgv(details),
        ],
        prose: `detached checkout "${path}" HEAD could not be read, so cleanup retained it; verify it with git -C ${shellQuote(path)} rev-parse --verify HEAD, then rerun the cleanup.`,
      };
    }
    return {
      argv: [
        ["git", "-C", repoRoot, "branch", branch, commit],
        cleanupRetryArgv(details),
      ],
      prose: `detached checkout "${path}" holds commit ${commit} that no surviving ref contains, so cleanup retained it; publish it on a surviving ref (${formatRecoveryArgv(["git", "-C", repoRoot, "branch", branch, commit])}) or merge it into the target branch, then rerun the cleanup.`,
    };
  },
  // see packages/commands/src/families/process.ts (changedCheckoutSequence) — the moved checkout's real recorded
  // tuple and lifecycle state decide the recovery; the retried cleanup addresses the selected workflow.
  "cleanup.git-recorded-head": ({ details, state }) => {
    const path = text(details?.path, "<path>");
    const head = text(details?.recorded_head, "<recorded-head>");
    const workflow = text(details?.workflow_id, "<workflow-id>");
    const selected = text(details?.selected_workflow, workflow);
    const branch = typeof details?.branch === "string" && details.branch !== "" ? details.branch : null;
    const harness = typeof details?.harness === "string" && details.harness !== "" ? details.harness : undefined;
    const harnessArgument = harness === undefined ? "" : ` --harness ${shellQuote(harness)}`;
    const quotedPath = shellQuote(path);
    const quotedWorkflow = shellQuote(workflow);
    const retry = `mstar worktree cleanup --workflow ${shellQuote(selected)}${harnessArgument}`;
    const restore = branch === null
      ? `restore the recorded detached head with (git -C ${quotedPath} checkout --detach ${shellQuote(head)})`
      : `restore the recorded branch by checking it out with (git -C ${quotedPath} checkout ${shellQuote(branch)}); the claim clears only when that branch still sits at ${head}, and checking it out restores the branch without moving it`;
    const tuple = branch === null ? `detached head ${head}` : `branch ${branch} at head ${head}`;
    const cause = `checkout "${path}" moved since workflow ${workflow} released it, so cleanup retained it as a reused checkout; `;
    const argv = branch === null
      ? [["git", "-C", path, "checkout", "-q", "--detach", head]]
      : [["git", "-C", path, "checkout", "-q", branch]];
    if (state === "completed") {
      const discard = `mstar workflow cleanup --workflow ${quotedWorkflow} --reason <text>${harnessArgument}`;
      return {
        argv,
        prose: `${cause}a completed lifecycle is never reopened, so its released record at ${tuple} cannot be reactivated; ${restore}, then rerun ${retry}; its terminal execution rows are housekeeping, not a way to reclaim this checkout: discard them only while another current owner already holds it (${discard}), and only once the header is unregistered with its delivery promotion already recorded and no prepared composite operation open, and select the workflow whose current claims cover its path for any cleanup after that, never the discarded one`,
      };
    }
    const release = `release it with mstar worktree register --workflow ${quotedWorkflow} --path ${quotedPath} --purpose <purpose> --status released --reason <text>${harnessArgument}`;
    const reactivate = `reactivate it with mstar worktree register --workflow ${quotedWorkflow} --path ${quotedPath} --purpose <purpose> --status active --reason <text>${harnessArgument}, then ${release}`;
    const reopen = state === "stopped" || state === "failed"
      ? `reopen that lifecycle with mstar workflow resume --workflow ${quotedWorkflow} --reason <text>${harnessArgument}, then `
      : "";
    return {
      argv,
      prose: `${cause}${reopen}${reactivate}, then rerun ${retry}; if that activation is refused because an unfinished plan claims the checkout's current branch, ${restore} instead \u2014 a released claim clears once the live branch and tip match the record, without a lifecycle write`,
    };
  },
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
  "sync.apply-run": () => ({
    argv: [["mstar", "issue-sync", "apply", "--results", "<results-file>", "--run", "<run-id>", "--harness", "<harness>"]],
    prose: "Apply the settled sync run so the cutover is quiescent, then retry the refused command.",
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
  // see packages/commands/src/families/store-remote-outbox.ts (observation staleness)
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
  "remote.adopt-issue": () => ({
    argv: [["mstar", "store", "collaboration", "remote", "adopt-issue", "--issue", "<provider-issue-id>", "--operation", "<operation-id>", "--input", "<input>", "--harness", "<harness>"]],
    prose: "Adopt the provider issue through its recorded intent, then rerun the refused command.",
  }),
  "remote.retry-verb": ({ details }) => {
    // The refusal names the verb it refused; the corrected input is resubmitted
    // with the SAME verb and only the operands that verb's own CLI grammar
    // requires (outbox-receipt/reconcile take no --operation; reconcile/resolve
    // need --input; abandon needs --reason).
    // see packages/commands/src/families/store-remote-outbox.ts (outboxDefinition)
    const verb = typeof details?.refused_verb === "string" && details.refused_verb !== "" ? details.refused_verb : "bind";
    const operation = text(details?.operation, "<operation-id>");
    // The REFUSED input is what made it refuse, so the resubmission names the see docs/specs/architecture/agent-navigation.md
    // placeholder the operator replaces with the corrected document.
    const input = "<input>";
    const reason = text(details?.reason, "<text>");
    const issue = text(details?.issue, "<provider-issue-id>");
    // Every verb in store.ts remoteVerbs must publish ITS OWN option set: a default
    // `--input` argv is grammar-invalid for status (--harness only) and for the
    // migrate verbs (--operation/--batch/--next). see packages/commands/src/families/store.ts (remoteDefinition)
    const argsByVerb: Readonly<Record<string, readonly string[]>> = {
      "status": [],
      "bind": ["--input", input],
      "observe": ["--input", input],
      "adopt-issue": ["--issue", issue, "--operation", operation, "--input", input],
      "outbox-pending": [],
      "outbox-show": ["--operation", operation],
      "outbox-dispatch": ["--operation", operation, "--input", input],
      "outbox-receipt": ["--input", input],
      "outbox-reconcile": ["--input", input],
      "outbox-resolve": ["--operation", operation, "--input", input],
      "outbox-abandon": ["--operation", operation, "--reason", reason],
      "migrate-admit": ["--input", input],
      "migrate-dispatch": ["--operation", operation],
      "migrate-receipt": ["--input", input],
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
  "remote.inspect-intent": () => ({
    // An unknown operation id has nothing to show, dispatch or settle under it, so
    // any argv naming it would only refuse again. The repair is guidance: list the
    // durable intents, then inspect and settle the operation they name.
    // see packages/commands/src/families/store-remote-outbox.ts (recoveryFor)
    action: { kind: "terminal", reason: "remote-intent-not-found" },
    prose: "No outbox intent is recorded for that operation id, so there is nothing to show, dispatch or settle under it. List this repository's durable intents with mstar store collaboration remote outbox-pending --harness <harness>, inspect the operation id that lists with outbox-show --operation <operation-id>, and settle it with outbox-reconcile or outbox-resolve; an unknown id is never regenerated and never adopted.",
  }),
  "remote.bind": ({ details }) => {
    const verb = typeof details?.read_verb === "string" && details.read_verb !== "" ? details.read_verb : undefined;
    const operation = typeof details?.operation === "string" && details.operation !== ""
      ? details.operation
      : typeof details?.operation_id === "string" && details.operation_id !== "" ? details.operation_id : "<operation-id>";
    if (verb !== undefined) {
      const needsOperation = ["outbox-show", "outbox-resolve", "outbox-receipt", "outbox-reconcile", "outbox-abandon"].includes(verb);
      return {
        argv: [["mstar", "store", "collaboration", "remote", verb, "--harness", text(details?.harness, "<harness>"), ...(needsOperation ? ["--operation", operation] : [])]],
        prose: "Read the recorded intent with the verb this refusal names, then retry the documented verb; a refused request records nothing.",
      };
    }
    return {
      argv: [["mstar", "store", "collaboration", "remote", "bind", "--input", text(details?.input, "<input>"), "--harness", text(details?.harness, "<harness>")]],
      prose: "Correct the document or the verified remote scope, then resubmit the bind.",
    };
  },
  "remote.observe-dispatch": ({ details }) => {
    // ALLOWLIST, not a blacklist: only a cause whose own facts prove a re-observation can
    // change the answer gets observe + dispatch argv. Every other remote.dispatch-refused
    // cause — a settled/abandoned/confirmed/conflicted intent, an ahead intent, a batch
    // item, a reservation state, a frozen or moved base, a draining selector, another
    // verb's refusal, or a fact this recipe does not know — publishes a typed terminal
    // action, so a cause added later cannot silently loop.
    // see packages/engine/src/domains/collaboration/collaboration-remote.ts (dispatch refusals)
    const text_ = (value: unknown, fallback: string): string =>
      typeof value === "string" && value !== "" ? value : fallback;
    const operationId = text_(details?.operation ?? details?.operationId, "<operation-id>");
    const harness = text_(details?.harness, "<harness>");
    const verb = typeof details?.refused_verb === "string" && details.refused_verb !== "" ? details.refused_verb : undefined;
    const state = typeof details?.state === "string" ? details.state : undefined;
    const cause = typeof details?.reason === "string" ? details.reason : undefined;
    const ahead = typeof details?.ahead === "string" && details.ahead !== "" ? details.ahead : undefined;

    const terminal = (reason: string, prose: string) =>
      ({ action: { kind: "terminal", reason }, prose }) as const;

    // see packages/engine/src/domains/collaboration/collaboration-remote.ts (dispatch refusals) — an AHEAD intent blocks every send until it is settled, so re-dispatching self-loops.
    if (ahead !== undefined) {
      const aheadState = text_(details?.aheadState, "unsettled");
      return terminal(`remote-ahead-${aheadState}`,
        `Operation ${ahead} is ahead of this intent and still ${aheadState}; sends are serialized per binding, so this one ` +
          `cannot be dispatched until that intent is settled. Inspect it with mstar store collaboration remote outbox-show ` +
          `--harness ${harness} --operation ${ahead}, settle it under its recorded state, then dispatch this intent again.`);
    }
    // see packages/engine/src/domains/collaboration/collaboration-remote.ts (dispatch refusals) — a settled no-change claim means the authority already carried the write.
    if (details?.settled_no_change === true) {
      return terminal("remote-settled-no-change",
        "This intent holds a settled no-change claim: the authority already carried the write, nothing was sent, and no " +
          "dispatch, receipt, reconciliation, resolution or abandonment applies. A new write needs a new operation id.");
    }
    // see packages/engine/src/domains/collaboration/collaboration-remote.ts (dispatch refusals) — an unrecoverable frozen base is recorded data a re-dispatch can never revise, so the
    // engine's own sentence's abandonment repair is published and there is no dispatch step.
    if (details?.base_unrecoverable === true) {
      return {
        argv: [["mstar", "store", "collaboration", "remote", "outbox-abandon",
          "--operation", operationId, "--reason", "<text>", "--harness", harness]],
        prose: "This intent's frozen base can never be proven, so it can only be withdrawn: abandon it while it is provably " +
          "unsent and issue a new write under a new operation id.",
      };
    }
    // see packages/engine/src/domains/collaboration/collaboration-remote.ts (dispatch refusals) — a draining or unavailable selector cannot be repaired by dispatching again.
    if (cause === "selector-draining") {
      return terminal(`remote-${cause}`,
        "The checked selector generation cannot admit a dispatch: complete the reviewed collaboration transition, then " +
          "dispatch again. Re-dispatching now would refuse identically.");
    }
    // see packages/engine/src/domains/collaboration/collaboration-remote.ts (dispatch refusals) — reservation and batch causes name a state only their own verb settles.
    const reservation: Record<string, string> = {
      "reservation-absent": "remote-reservation-absent",
      "reservation-declined": "remote-reservation-declined",
      "reservation-confirmed": "remote-reservation-confirmed",
      "batch-item": "remote-batch-item",
      "not-a-batch-item": "remote-not-a-batch-item",
      "not-a-member": "remote-not-a-member",
      "permit-expired": "remote-permit-expired",
      "access-revoked": "remote-access-revoked",
    };
    if (cause !== undefined && reservation[cause] !== undefined) {
      return terminal(reservation[cause]!, "This refusal names a composite or batch state that only its own verb settles; " +
        "inspect the operation and settle it there before issuing a new write.");
    }
    // see packages/engine/src/domains/collaboration/collaboration-remote.ts (dispatch refusals) — a mutable intent state is settled under its own state.
    if (state !== undefined && state !== "enqueued") {
      return terminal(`remote-intent-${state}`,
        `This intent is ${state}; inspect it with outbox-show and settle it under its recorded state. A fresh dispatch ` +
          `would refuse identically.`);
    }
    // see packages/engine/src/domains/collaboration/collaboration-remote.ts (dispatch refusals) — a non-dispatch verb's refusal cannot be retried by dispatching.
    if (verb !== undefined && verb !== "outbox-dispatch") {
      return terminal(`remote-verb-${verb}`,
        `This refusal came from ${verb}, not from a dispatch: the operation's own verb replays or settles it, so a fresh ` +
          `observe + dispatch cannot repair it. Inspect it with outbox-show, then rerun that verb.`);
    }
    // see packages/engine/src/domains/collaboration/collaboration-remote.ts (dispatch refusals) — only a cause the engine marks repairable by re-observation gets argv; the reviewed
    // distinction is the intent's OWN nature, never the invocation operand.
    // A stray fork document on an ORDINARY intent is repaired by dispatching WITHOUT it.
    if (details?.dispatch_without_input === true) {
      return {
        argv: [["mstar", "store", "collaboration", "remote", "outbox-dispatch",
          "--operation", operationId, "--harness", harness]],
        prose: "This intent is not a reviewed resolution: drop the fork document and dispatch it with its base re-check.",
      };
    }
    const reviewed = verb === "outbox-dispatch" && details?.reviewed_resolution === true;
    // see packages/engine/src/domains/collaboration/collaboration-remote.ts (dispatch refusals) — only
    // the two facts the engine emits for a repairable cause; there is deliberately no bare
    // "no reason" fallback, which would admit a future non-repairable site.
    const repairable = details?.requires_fresh_observation === true || details?.input_required === true;
    if (repairable) {
      const dispatch = ["mstar", "store", "collaboration", "remote", "outbox-dispatch", "--operation", operationId];
      if (reviewed) dispatch.push("--input", "<input>");
      dispatch.push("--harness", harness);
      return {
        argv: [
          ["mstar", "store", "collaboration", "remote", "observe", "--input", "<input>", "--harness", harness],
          dispatch,
        ],
        prose: reviewed
          ? "Observe the selector, then dispatch the recorded outbox intent with its reviewed-resolution document."
          : "Observe the selector, then dispatch the recorded outbox intent.",
      };
    }
    // see packages/engine/src/domains/collaboration/collaboration-remote.ts (dispatch refusals) — an unclassified cause gets no argv: an unknown fact is never assumed repairable.
    return terminal("remote-dispatch-unclassified",
      `This dispatch refusal carries no fact this registry proves repairable by re-observation, so no argv is published: ` +
        `inspect the intent with outbox-show and settle it under its recorded state${cause === undefined ? "" : ` (cause ${cause})`}.`);
  },
  // The refused receipt did not match the recorded attempt (request hash, attempt or
  // generation), so re-posting a document built from the same permit reproduces the
  // conflict. The receipt must describe the attempt the outbox actually recorded.
  // see packages/commands/src/families/store-remote-outbox.ts (outbox-receipt)
  "remote.outbox-receipt": () => ({
    action: { kind: "terminal", reason: "receipt-conflicts-with-recorded-attempt" },
    prose: "The receipt conflicts with the attempt the outbox recorded. Read it with mstar store collaboration remote outbox-show --harness <abs> --operation <uuid>, then submit a receipt whose attemptId, requestHash and generation match that recorded attempt using mstar store collaboration remote outbox-receipt --harness <abs> --input <abs-json>.",
  }),
  "linear.fix-mstarc": () => ({
    argv: [["cp", "<fixed-mstarc>", "<mstarc>"]],
    prose: "Repair the repository .mstarc provider binding, then rerun the refused command.",
  }),
  "sync.apply-adopt": () => ({
    argv: [["mstar", "issue-sync", "apply", "--results", "<results-file>", "--adopt", "<adopt-pair>", "--harness", "<harness>"]],
    prose: "Adopt the matching external issue identity, then rerun the refused command.",
  }),
  "sync.apply-take-run": () => ({
    argv: [["mstar", "issue-sync", "apply", "--results", "<results-file>", "--take-run", "--harness", "<harness>"]],
    prose: "Take the held sync run, then rerun the refused command.",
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
  "plan.done-owning": ({ details }) => ({
    argv: [[
      "mstar", "plan", "done",
      "--plan", text(details?.plan_id, "<plan-id>"),
      "--workflow", text(details?.workflow_id, "<workflow-id>"),
      "--file", text(details?.file, "<completion-file>"),
      "--session-id", text(details?.session_id, "<session-id>"),
      "--harness", text(details?.harness, "<harness>"),
    ]],
    prose: "Read which workflow owns the plan, then pass the owning workflow to the same plan done replay.",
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
  "sdd.settle-operation": ({ details }) => ({
    argv: [[
      "mstar", "sdd", "checkpoint",
      "--context", text(details?.context, "<context>"),
      "--phase", "settled",
      "--task", text(details?.task, "<task>"),
      "--operation", text(details?.operation, "<operation-id>"),
      "--outcome", "capped",
    ]],
    prose: "Settle the in-flight unit's recorded operation by its own identity, then resume the run.",
  }),
  "env.run-origin": () => ({
    action: { kind: "env", name: "MSTAR_RUN_ORIGIN", sourceArgv: ["mstar", "session", "origin", "--shell"] },
    prose: "Publish a run origin in the launcher environment (mstar session origin --shell prints the export line), then rerun the SDD launch.",
  }),
  "sdd.resume-ledger": ({ details }) => ({
    argv: [
      ["chmod", "600", text(details?.progress, "<progress>")],
      ["mstar", "sdd", "resume", "--context", text(details?.context, "<context>")],
    ],
    prose: "Restore read access to the progress.md the message names, then rerun the same resume; the saved checkpoint is preserved.",
  }),
  "sdd.check-context": ({ details }) => ({
    argv: [[
      "mstar", "sdd", "check-context",
      "--context", text(details?.context, "<context>"),
      "--kind", text(details?.kind, "<kind>"),
      "--target", text(details?.target, "<target>"),
    ]],
    prose: "Align the context document and requested action seam with the resolved SDD execution context, then rerun the check.",
  }),
  "ledger.coverage-recover": ({ details }) => ({
    action: {
      kind: "engine", operation: "workflow-note-coverage",
      workflow: text(details?.workflow_id, "<workflow-id>"),
      ...(typeof details?.file === "string" && details.file !== "" ? { file: details.file } : { file: "<file>" }),
      ...(typeof details?.harness === "string" && details.harness !== "" ? { harness: details.harness } : { harness: "<harness>" }),
    },
    prose: "Point the coverage read at the workflow's trusted retained ledger instead of the refused target, then rerun the coverage read.",
  }),
  "input.correct": ({ details }) => ({
    argv: [["mstar", "status", "validate", "--harness", text(details?.harness, "<harness>")]],
    prose: "Correct the flagged input value the message names, then rerun the refused command.",
  }),
  "store.initialize": ({ details }) => ({
    argv: [["mstar", "store", "init", "--harness", text(details?.harness, "<harness>")]],
    prose: "Initialize the execution authority this checkout is missing, then rerun the refused command.",
  }),
  "collaboration.bind": ({ details }) => ({
    argv: [["mstar", "store", "collaboration", "bind", "--harness", text(details?.harness, "<harness>")]],
    prose: "Bring this store's collaboration lane to the state the refusal names, then rerun the refused command.",
  }),
  "persist.delete": ({ details }) => ({
    argv: [["mstar", "persist", "delete", "review", "--key", text(details?.key, "<key>"), "--harness", text(details?.harness, "<harness>")]],
    prose: "Correct the store or key the message names, then rerun the delete.",
  }),
  "remote.dispatch": ({ details }) => ({
    argv: [["mstar", "store", "collaboration", "remote", "outbox-dispatch", "--operation", text(details?.operation, "<operation-id>"), "--harness", text(details?.harness, "<harness>")]],
    prose: "Dispatch the recorded remote intent through its own route and record the receipt, then rerun the refused command.",
  }),
  "evidence.record": ({ details }) => ({
    argv: [["mstar", "workflow", "evidence", "--workflow", text(details?.workflow_id, "<workflow-id>"), "--reason", "<text>", "--file", "<absolute-json>"]],
    prose: "Record the evidence the gate names, then rerun the refused command.",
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
  "persist.write": ({ details }) => ({
    argv: [["mstar", "persist", "write", text(details?.kind, "review"), "--key", text(details?.key, "<key>"), "--input", text(details?.json, "<json>"), "--harness", text(details?.harness, "<harness>")]],
    prose: "Correct the reported store or payload issue, then rerun the write.",
  }),
  "harness.paths": ({ details }) => ({
    argv: [["mstar", "harness", "paths", text(details?.path, "<path>")]],
    prose: "Point the resolution at a directory inside an existing harness, then rerun the same check.",
  }),
  "plan.run": ({ details }) => ({
    argv: [[
      "mstar", "plan", "run",
      "--plan-file", text(details?.plan_file, "<plan-file>"),
      "--branch-work", text(details?.branch_work, "<working-branch>"),
      "--branch-base", text(details?.branch_base, "<branch-base>"),
      "--branch-target", text(details?.branch_target, "<branch-target>"),
      "--session-id", text(details?.session_id, "<session-id>"),
      "--operation", text(details?.operation, "<operation-id>"),
      "--harness", text(details?.harness, "<harness>"),
    ]],
    prose: "Correct the reported plan violations, then retry the same plan run.",
  }),
  "session.run-recover": ({ details }) => {
    const workflow = text(details?.workflowId, "<workflow-id>");
    const state = typeof details?.state === "string" ? details.state : undefined;
    if (state === "foreign-holder" || state === "stale-epoch") {
      // An occupied coordinator binding is recovered through the audited route see packages/commands/src/envelope.ts
      // with the stopped holder named; a plain resume never replaces a holder.
      return {
        argv: [[
          "mstar", "workflow", "resume", "--workflow", workflow, "--recover",
          "--prior-session", "<holder-session-id>", "--reason", "<text>",
          "--operation", "<operation-id>", "--attestation", "<absolute-attestation.json>",
          "--session-id", "<new-session-id>", "--harness", "<harness>",
        ]],
        prose: "Run the audited recovery with the stopped holder and its attestation, then launch under the recovered identity.",
      };
    }
    if (state === "paused" || state === "failed" || state === "stopped" || state === "ownerless") {
      return {
        argv: [
          ["mstar", "workflow", "resume", "--workflow", workflow, "--reason", "<text>", "--harness", "<harness>"],
          ["mstar", "session", "run", "--workflow", workflow, "--session-id", "<new-session-id>", "--harness", "<harness>", "--", "<command>"],
        ],
        prose: "Bring the lifecycle back to running, then retry the launch under the coordinator identity.",
      };
    }
    if (state === "completed") {
      return {
        argv: [["mstar", "workflow", "cleanup", "--workflow", workflow, "--reason", "<text>", "--harness", "<harness>"]],
        prose: "A completed lifecycle is never reopened; retire its execution rows and register a new lifecycle for further work.",
      };
    }
    return {
      argv: [["mstar", "plan", "run", "--plan-file", "<plan-file>", "--session-id", "<new-session-id>", "--harness", "<harness>"]],
      prose: "No lifecycle is registered for this id: launch under the workflow id first.",
    };
  },
  "workflow.close-recover": ({ details }) => {
    const workflow = text(details?.workflow_id, "<workflow-id>");
    const status = typeof details?.status === "string" ? details.status : undefined;
    const tail = [
      ...(typeof details?.session_id === "string" && details.session_id !== "" ? ["--session-id", details.session_id] : []),
      ...(typeof details?.harness === "string" && details.harness !== "" ? ["--harness", details.harness] : []),
    ];
    // A terminal header that still owns a registry row: replay its own terminal see packages/commands/src/envelope.ts
    // outcome (no reason for completed; --outcome <status> --reason for the rest).
    if (details?.registry_present === true && (status === "completed" || status === "failed" || status === "stopped")) {
      return status === "completed"
        ? { argv: [["mstar", "workflow", "close", "--workflow", workflow, ...tail]],
          prose: "Replay the completed close to clear the leftover registry row, then retry the refused discard." }
        : { argv: [["mstar", "workflow", "close", "--workflow", workflow, "--outcome", status, "--reason", "<text>", ...tail]],
          prose: "Replay the recorded terminal outcome to clear the leftover registry row, then retry the refused discard." };
    }
    return {
      argv: [["mstar", "workflow", "close", "--workflow", workflow, "--reason", "<text>", ...tail]],
      prose: "A non-terminal lifecycle still owes its close: finish it through the close route, then retry the refused discard.",
    };
  },
  "store.fresh-init": () => ({
    argv: [["mstar", "store", "init", "--harness", "<new-harness>"]],
    prose: "Preserve the refused store file untouched (publish any collaboration rows with the release that wrote it), then initialize a fresh execution store in a fresh checkout at a new harness; this build never opens or migrates a newer store.",
  }),
  "workflow.resume-recover": ({ details }) => {
    // --prior-session names a RECORDED holder row; --unowned is lawful only when
    // the refusal reports a creator but no holder row exists.
    // see packages/engine/src/application/execution-workflow.ts (recoverExecutionCoordinator)
    const holder = typeof details?.holder === "string" && details.holder !== "" ? details.holder : undefined;
    const tail = [
      "--reason", "<text>",
      "--operation", "<operation-id>",
      "--attestation", "<absolute-attestation.json>",
      "--session-id", "<new-session-id>",
      "--harness", text(details?.harness, "<harness>"),
    ];
    const argv = holder === undefined
      ? [["mstar", "workflow", "resume", "--workflow", text(details?.workflow_id, "<workflow-id>"), "--recover", "--unowned", ...tail]]
      : [["mstar", "workflow", "resume", "--workflow", text(details?.workflow_id, "<workflow-id>"), "--recover", "--prior-session", holder, ...tail]];
    return {
      argv,
      prose: holder === undefined
        ? "Run the audited recover route for a workflow that records no holder row, then continue under the recovered identity."
        : "Run the audited recover route with the stopped holder and its attestation, then continue under the recovered identity.",
    };
  },
  "pr.rerun": ({ details }) => ({
    argv: [["mstar", "pr", "merge-gate", "--pr", text(details?.pr, "<pr-number>")]],
    prose: "Resolve the pull-request condition the message names, then rerun the refused command.",
  }),
  "iteration.run": ({ details }) => ({
    argv: [[
      "mstar", "iteration", "run",
      "--compass", text(details?.compass, "<absolute-compass.json>"),
      "--branch-base", text(details?.branch_base, "<branch-base>"),
      "--branch-target-iteration", text(details?.branch_target, "<branch-target>"),
      "--operation", text(details?.operation, "<operation-id>"),
      "--harness", text(details?.harness, "<harness>"),
      "--session-id", text(details?.session_id, "<session-id>"),
    ]],
    prose: "Pass the missing anchor with the documented flag or author it into the compass frontmatter, then rerun the iteration.",
  }),
  "issue-sync.resume": ({ details }) => ({
    argv: [["mstar", "issue-sync", "ingest", "--file", text(details?.path, "<absolute-json>")]],
    prose: "Settle the sync run the message names, then rerun the refused command.",
  }),
  "sdd.context-repair": ({ details }) => ({
    argv: [["mstar", "sdd", "workspace", "--context", text(details?.context, "<absolute-json>")]],
    prose: "Repair the SDD context or progress ledger the message names, then rerun the refused command.",
  }),
  // An apply-time cleanup blocker outside the planned retention reasons.
  // see packages/commands/src/families/process.ts (cleanupRefused)
  "worktree.cleanup": ({ details }) => ({
    argv: [cleanupRetryArgv(details)],
    prose: "Correct the ownership, merge-evidence, checkout or worktree-state blocker named in the message, then rerun the cleanup.",
  }),
  // see packages/commands/src/families/process.ts (reviewSetupRollback)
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
    argv: [withHarness(withPlan(["mstar", "verify", "status", "--workflow", text(details?.workflow_id, "<workflow-id>")], details), details)],
    prose: "Inspect the existing manifest, then rerun the same command with matching flags (matching --prototype-revision, or matching plan id and cadence on init), or use a distinct --workflow id.",
  }),
  "verify.packet-clean": ({ details }) => ({
    argv: [withHarness(withPlan(["mstar", "verify", "packet", "--workflow", text(details?.workflow_id, "<workflow-id>"), "--cp", text(details?.cp, "<CPk>"), "--observation-text", "<text>"], details), details)],
    prose: "Capture a clean observation without source files, diff headers, or review reports, then retry with --observation <abs-path> (or --observation-text <text>, or --base-observation <abs-path> --cp-observation <abs-path> for async-sidecar).",
  }),
  "verify.attempt-status": ({ details }) => ({
    argv: [withHarness(withPlan(["mstar", "verify", "status", "--workflow", text(details?.workflow_id, "<workflow-id>")], details), details)],
    prose: "Inspect recorded attempts, then retry mstar verify record with a fresh --attempt-id or omit --attempt-id to auto-allocate the next sequence id.",
  }),
  "verify.resolve-memo-retry": ({ details }) => ({
    argv: [withHarness(withPlan(["mstar", "verify", "resolve-memo", "--workflow", text(details?.workflow_id, "<workflow-id>"), "--memo", text(details?.memo_id, "<memo-id>"), "--disposition", "fixed-and-reverified", "--reason", "<text>"], details), details)],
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
  const { argv } = RECOVERY_ARGV[step.intent]({ details, state });
  return argv === undefined ? undefined : argv.map((one) => (scope === undefined ? one : scopedArgv(one, scope)));
}

/** The registry argv as a mutable next[] list, or nothing when the code has no argv step. see packages/commands/src/envelope.ts */
/** The argv a specific registered step publishes; the gate judges the step, not a code-wide lookup. */
export function recoveryArgvForStep(
  step: Readonly<{ intent: RecoveryIntent }>,
  details: Record<string, unknown> | undefined,
): readonly string[][] | undefined {
  const intent: RecoveryIntent = step.intent;
  if (!(intent in RECOVERY_ARGV)) return undefined;
  const state = typeof details?.status === "string" ? details.status : undefined;
  return RECOVERY_ARGV[intent]({ details, state }).argv;
}

/** The typed action a specific registered step publishes. */
export function recoveryActionForStep(
  step: Readonly<{ intent: RecoveryIntent }>,
  details: Record<string, unknown> | undefined,
): RecoveryAction | undefined {
  const intent: RecoveryIntent = step.intent;
  if (!(intent in RECOVERY_ARGV)) return undefined;
  const state = typeof details?.status === "string" ? details.status : undefined;
  return RECOVERY_ARGV[intent]({ details, state }).action;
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
  return RECOVERY_ARGV[step.intent]({ details, state }).action;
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
  const rendered = RECOVERY_ARGV[step.intent]({ details, state });
  const argv = recoveryArgv(code, details, scope);
  if (rendered.action !== undefined) return rendered.prose;
  if (argv === undefined) return undefined;
  // A `<placeholder>` is prose, not a shell word: it stays unquoted so the see packages/commands/src/envelope.ts
  // operator can read which value to supply.
  return `${rendered.prose} Run ${argv.map((one) => `\`${formatRecoveryArgv(one)}\``).join(", then ")}.`;
}
