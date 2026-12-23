import { describe, expect, test } from "bun:test";
import { REFUSAL_RECOVERIES, recoveryFor } from "@mstar-harness/engine/kernel";
import { refusalEnvelope } from "./envelope.js";
import { recoveryAction, recoveryArgv, renderRecovery } from "./refusal-recovery.js";

/** see docs/specs/architecture/agent-navigation.md — The commands one rendered recovery publishes, in the order it publishes them. */
function commands(text: string | undefined): string[] {
  return [...(text ?? "").matchAll(/`([^`]+)`/g)].map((match) => match[1]!);
}

describe("registry-generated refusal recovery text", () => {
  test("every registration renders its own step for every producing state", () => {
    // AC-1: the emitted text comes from the registration, and a registered state see docs/specs/architecture/agent-navigation.md
    // is never left without a runnable step.
    for (const registration of REFUSAL_RECOVERIES) {
      for (const step of registration.recoveries) {
        const details: Record<string, unknown> = {
          workflow_id: "wf-a", plan_id: "plan-a", path: "/repo/wt", active_checkout_paths: ["/repo/wt"],
          status: step.producingContext.kind === "lifecycle-state" ? step.producingContext.state : undefined,
        };
        for (const key of step.requires ?? []) details[key] = true;
        const text = renderRecovery(registration.code, details);
        const where = step.producingContext.kind === "lifecycle-state" ? step.producingContext.state : step.producingContext.name;
        expect(text, `${registration.code} from ${where}`).toBeDefined();
        if (recoveryAction(registration.code, details) === undefined) {
          expect(commands(text).length, `${registration.code} from ${where}`).toBeGreaterThan(0);
        }
      }
    }
  });

  test("a covered code's recovery names its registered repair", () => {
    const paused = renderRecovery("coordination.workflow-not-running", { workflow_id: "wf-a", plan_id: "plan-a", status: "paused" });
    expect(recoveryFor("coordination.workflow-not-running", "paused")?.intent).toBe("workflow.resume");
    expect(paused).toContain("mstar workflow resume --workflow wf-a --reason <text>");
    // The paused retry cannot land, so the refused operation is never advertised as the repair. see docs/specs/architecture/agent-navigation.md
    expect(paused).not.toContain("mstar plan prepare");
    // A completed lifecycle is unregistered, so this guard is never reached there see docs/specs/architecture/agent-navigation.md
    // and the registry advertises nothing for it.
    const completed = renderRecovery("coordination.workflow-not-running", { workflow_id: "wf-a", plan_id: "plan-a", status: "completed" });
    expect(recoveryFor("coordination.workflow-not-running", "completed")).toBeUndefined();
    expect(completed).toBeUndefined();
  });

  test("an uncovered code, and a covered code missing its cause, keep the caller's own text", () => {
    expect(renderRecovery("coordination.plan-not-found", { status: "running" })).toBeUndefined();
    // coordination.invalid-transition is raised for several causes; only the see docs/specs/architecture/agent-navigation.md
    // held-checkout one is registered, so the others are never answered here.
    expect(renderRecovery("coordination.invalid-transition", { code: "PHASE6_DELIVERY_MERGE_UNPROVEN" })).toBeUndefined();
    expect(renderRecovery("coordination.invalid-transition", { status: "completed" })).toBeUndefined();
  });

  test("the paused protected-path retention reopens, releases the claim, then reruns the cleanup", () => {
    // AC-4: paused --resume--> running --unprotect--> running, in that order. see docs/specs/architecture/agent-navigation.md
    const paused = commands(renderRecovery("cleanup.refuse.protective-path", {
      workflow_id: "wf-p", plan_id: "plan-p", path: "/repo/wt", status: "paused",
    }));
    expect(paused).toEqual([
      "mstar workflow resume --workflow wf-p --reason <text>",
      "mstar plan prepare --workflow wf-p --plan plan-p --unprotect-worktree-path /repo/wt",
      "mstar worktree cleanup --workflow wf-p",
    ]);
    // A running lifecycle needs no reopen; the retried cleanup runs on the see docs/specs/architecture/agent-navigation.md
    // selected workflow, while the claim is released on its retaining row.
    const running = commands(renderRecovery("cleanup.refuse.protective-path", {
      workflow_id: "wf-retaining", plan_id: "plan-retaining", path: "/repo/wt", status: "running", selected_workflow: "wf-selected",
    }));
    expect(running).toEqual([
      "mstar plan prepare --workflow wf-retaining --plan plan-retaining --unprotect-worktree-path /repo/wt",
      "mstar worktree cleanup --workflow wf-selected",
    ]);
  });

  test("a terminal protective claim is not a refusal, so no step is registered for it", () => {
    // see packages/engine/src/domains/workflow/cleanup.ts (refusability) — the
    // planner refuses a protective claim only while the row is still revisable,
    // so failed, stopped and completed holders keep their own retention note.
    for (const status of ["failed", "stopped", "completed"]) {
      expect(recoveryFor("cleanup.refuse.protective-path", status), status).toBeUndefined();
      expect(renderRecovery("cleanup.refuse.protective-path", { status }), status).toBeUndefined();
    }
  });

  test("an active operation record is released on its holder, then the cleanup is retried", () => {
    const running = commands(renderRecovery("cleanup.refuse.operation-active", {
      workflow_id: "wf-o", active_checkout_paths: ["/repo/op"], status: "running",
    }));
    expect(running).toEqual([
      "mstar worktree register --workflow wf-o --purpose <purpose> --path /repo/op --status released --reason <text>",
      "mstar worktree cleanup --workflow wf-o",
    ]);
    // A paused lifecycle admits the release directly; a terminal one is reopened first. see docs/specs/architecture/agent-navigation.md
    const paused = commands(renderRecovery("cleanup.refuse.operation-active", {
      workflow_id: "wf-o", active_checkout_paths: ["/repo/op"], status: "paused",
    }));
    expect(paused).not.toContain("mstar workflow resume --workflow wf-o --reason <text>");
    const stopped = commands(renderRecovery("cleanup.refuse.operation-active", {
      workflow_id: "wf-o", active_checkout_paths: ["/repo/op"], status: "stopped",
    }));
    expect(stopped[0]).toBe("mstar workflow resume --workflow wf-o --reason <text>");
    expect(stopped.at(-1)).toBe("mstar worktree cleanup --workflow wf-o");
    // A completed lifecycle has no release of its own. see docs/specs/architecture/agent-navigation.md
    expect(renderRecovery("cleanup.refuse.operation-active", { status: "completed" })).toBeUndefined();
  });

  test("locked and dirty checkouts name the Git repair and the re-plan", () => {
    const locked = commands(renderRecovery("cleanup.refuse.locked-worktree", {
      workflow_id: "wf-l", path: "/repo/wt", repo_root: "/repo", status: "running",
    }));
    expect(locked).toEqual([
      "git -C /repo worktree unlock /repo/wt",
      "mstar worktree cleanup --workflow wf-l",
    ]);
    const dirty = renderRecovery("cleanup.refuse.dirty-worktree", { workflow_id: "wf-d", path: "/repo/wt", status: "running" });
    expect(dirty).toContain("Commit, stash or discard");
    // The lossless form of that repair is a stash of the checkout's changes. see docs/specs/architecture/agent-navigation.md
    expect(commands(dirty)).toEqual([
      "git -C /repo/wt stash push --include-untracked -m 'mstar cleanup recovery'",
      "mstar worktree cleanup --workflow wf-d",
    ]);
    // A completed lifecycle is unregistered, so the cleanup cannot address it and see docs/specs/architecture/agent-navigation.md
    // the registry registers no step there.
    expect(renderRecovery("cleanup.refuse.locked-worktree", { status: "completed" })).toBeUndefined();
    expect(renderRecovery("cleanup.refuse.locked-worktree", { status: "stopped" }))
      .toContain("git -C <repo-root> worktree unlock <path>");
  });

  test("the terminal held-checkout refusal releases each recorded path, then retries the close", () => {
    // AC-4: the release is admissible on the running lifecycle; a completed one see docs/specs/architecture/agent-navigation.md
    // is never amended, so no step exists there and the refusal stays.
    const argv = commands(renderRecovery("coordination.invalid-transition", {
      workflow_id: "wf-held", active_checkout_paths: ["/repo/wt-a", "/repo/wt b"],
    }));
    expect(argv).toEqual([
      "mstar worktree register --workflow wf-held --purpose <purpose> --path /repo/wt-a --status released --reason <text>",
      "mstar worktree register --workflow wf-held --purpose <purpose> --path '/repo/wt b' --status released --reason <text>",
      "mstar workflow close --workflow wf-held --reason <text>",
    ]);
    expect(recoveryFor("coordination.invalid-transition", "running")?.intent).toBe("worktree.register-release");
  });

  test("a delivery refusal republishes the corrected check, never the same payload", () => {
    // Re-running the identical payload would reproduce the refusal, so the step see docs/specs/architecture/agent-navigation.md
    // carries the violation's own fix instead of a blind retry.
    const text = renderRecovery("worktree.delivery.repo-invalid", {
      violations: [{ code: "worktree.delivery.repo-invalid", fix: "Pass an existing absolute Git checkout directory." }],
    });
    expect(text).toContain("Pass an existing absolute Git checkout directory.");
    expect(commands(text)).toEqual(["mstar worktree verify --delivery-check <json>"]);
  });

  test("the paused plan.prepare refusal names the resume, not the refused prepare retry", () => {
    // AC-4's named defect: the same prepare cannot land on a paused lifecycle,
    // so the published step is the resume. plan.prepare's own catch builds its
    // envelope through this same refusal path.
    // see packages/commands/src/families/plan.ts (failure)
    const prepared = refusalEnvelope({
      command: "plan.prepare", status: "refused", code: "coordination.workflow-not-running", exitCode: 1,
      message: "The workflow is not running; plan operations require a running lifecycle.",
      details: { workflow_id: "wf-p", plan_id: "plan-p", status: "paused" },
      recovery: "Correct the source checkout and branch, then retry mstar plan prepare --workflow <workflow-id> --plan <plan-id> --worktree-path <absolute-path> --working-branch <branch> --acceptance-gate pm-acceptance.",
    });
    if (prepared.status === "ok") throw new Error("expected a refusal");
    expect(prepared.details?.recovery).toContain("mstar workflow resume --workflow wf-p --reason <text>");
    expect(prepared.details?.recovery).not.toContain("mstar plan prepare");
    expect(prepared.message.split("\n").filter((line) => line.startsWith("Recovery: "))).toHaveLength(1);
  });

  test("view.harness-unavailable renders the harness paths repair", () => {
    const text = renderRecovery("view.harness-unavailable", { harness: "/repo/.mstar" });
    expect(text).toContain("mstar harness paths");
    expect(text).not.toContain("mstar view");
  });

  test("the repository rebind refusal recovers through store collaboration show", () => {
    const text = renderRecovery("linear.rebind-refused", { harness: "/repo/.mstar" });
    expect(text).toContain("mstar store collaboration show --harness /repo/.mstar");
    expect(text).not.toContain("mstar project");
  });

  test("a refused envelope publishes the registry text, and keeps an uncovered code's own", () => {
    const details = { workflow_id: "wf-e", plan_id: "plan-e", status: "paused" };
    const generated = refusalEnvelope({
      command: "plan.progress", status: "refused", code: "coordination.workflow-not-running", exitCode: 1,
      message: "workflow is paused", details,
    });
    if (generated.status === "ok") throw new Error("expected a refusal");
    expect(generated.details?.recovery).toBe(renderRecovery("coordination.workflow-not-running", details));
    expect(generated.message).toContain("mstar workflow resume --workflow wf-e --reason <text>");
    // A caller's own text survives for a code this registry does not cover. see docs/specs/architecture/agent-navigation.md
    const own = refusalEnvelope({
      command: "plan.progress", status: "refused", code: "coordination.progress-transition", exitCode: 1,
      message: "progress refused", details: {}, recovery: "Read the row, then retry.",
    });
    if (own.status === "ok") throw new Error("expected a refusal");
    expect(own.details?.recovery).toBe("Read the row, then retry.");
    expect(own.message).toContain("Recovery: Read the row, then retry.");
  });

  test("cleanup recovery hints render shell-safe paths and bind workflow and harness when present", () => {
    // see docs/specs/architecture/refusal-recovery.md — Setup-rollback: spaced checkout and repository paths stay one shell word each, and no
    // workflow/harness flag is invented for a command that does not accept them.
    const rollback = { repo_root: "/repo with space", worktree_path: "/repo with space/wt", commit: "abc123", shapes: ["dirty"] };
    expect(recoveryArgv("prreview.setup.rollback-incomplete", rollback)).toEqual([
      ["git", "-C", "/repo with space/wt", "stash", "push", "--include-untracked", "-m", "review-setup-rollback"],
      ["git", "-C", "/repo with space", "worktree", "remove", "/repo with space/wt"],
      ["mstar", "review", "prepare", "--path", "/repo with space/wt", "--commit", "abc123"],
    ]);
    const rollbackText = renderRecovery("prreview.setup.rollback-incomplete", rollback);
    expect(rollbackText).toContain("git -C '/repo with space/wt' stash push --include-untracked -m review-setup-rollback");
    expect(rollbackText).toContain("mstar review prepare --path '/repo with space/wt' --commit abc123");
    expect(rollbackText).not.toContain("--workflow");
    expect(rollbackText).not.toContain("--harness");
    const kept = { repo_root: "/repo", worktree_path: "/repo/kept wt", commit: "abc123", shapes: ["branch-kept"] };
    expect(renderRecovery("prreview.setup.rollback-incomplete", kept)).not.toContain("worktree remove");
    expect(renderRecovery("prreview.setup.rollback-incomplete", kept)).toContain("mstar review prepare --path '/repo/kept wt' --commit abc123");

    // see docs/specs/architecture/refusal-recovery.md — Identity/recorded-head: the retry names the selected workflow and explicit harness, and the
    // conditional discard states both its ownership scope and its promotion preconditions.
    const recorded = {
      workflow_id: "wf-holder", selected_workflow: "wf-selected", status: "completed", path: "/repo root/wt space",
      repo_root: "/repo root", recorded_head: "deadbeef", branch: "feature/topic", harness: "/harness root/.mstar",
    };
    const recordedText = renderRecovery("cleanup.refuse.operation-changed", recorded);
    expect(recordedText).toContain("mstar worktree cleanup --workflow 'wf-selected' --harness '/harness root/.mstar'");
    expect(recordedText).toContain("discard them only while another current owner already holds it");
    expect(recordedText).toContain("unregistered with its delivery promotion already recorded and no prepared composite operation open");
    expect(recoveryArgv("cleanup.refuse.operation-changed", recorded)?.[0])
      .toEqual(["git", "-C", "/repo root/wt space", "checkout", "-q", "feature/topic"]);
    const { harness: _omittedRecordedHarness, ...recordedWithoutHarness } = recorded;
    expect(renderRecovery("cleanup.refuse.operation-changed", recordedWithoutHarness)).not.toContain("--harness");

    // see docs/specs/architecture/refusal-recovery.md — Detached checkouts: both the Git repair and the cleanup retry are published, with spaced
    // paths quoted and the selected workflow/harness bound into the retry.
    const detached = {
      workflow_id: "wf-holder", selected_workflow: "wf-selected", status: "running", repo_root: "/repo root",
      path: "/repo root/wt space", branch: "<branch-name>", commit: "abc123", harness: "/harness root/.mstar",
    };
    expect(recoveryArgv("cleanup.refuse.checked-out", detached)).toEqual([
      ["git", "-C", "/repo root", "-C", "/repo root/wt space", "checkout", "-q", "--detach"],
      ["mstar", "worktree", "cleanup", "--workflow", "wf-selected", "--harness", "/harness root/.mstar"],
    ]);
    expect(recoveryArgv("cleanup.refuse.unreferenced-commit", detached)).toEqual([
      ["git", "-C", "/repo root", "branch", "<branch-name>", "abc123"],
      ["mstar", "worktree", "cleanup", "--workflow", "wf-selected", "--harness", "/harness root/.mstar"],
    ]);
    const detachedText = renderRecovery("cleanup.refuse.checked-out", detached);
    expect(detachedText).toContain("`git -C '/repo root' -C '/repo root/wt space' checkout -q --detach`");
    expect(detachedText).toContain("`mstar worktree cleanup --workflow wf-selected --harness '/harness root/.mstar'`");
    const { selected_workflow: _omittedSelected, harness: _omittedDetachedHarness, ...detachedOmitted } = detached;
    expect(recoveryArgv("cleanup.refuse.checked-out", detachedOmitted)).toEqual([
      ["git", "-C", "/repo root", "-C", "/repo root/wt space", "checkout", "-q", "--detach"],
      ["mstar", "worktree", "cleanup", "--workflow", "wf-holder"],
    ]);

    // see docs/specs/architecture/refusal-recovery.md — Locked/dirty: the unlock/stash repair and retry name the selected workflow and harness,
    // and the dirty prose quotes a spaced path through the shared renderer.
    const locked = { ...detached, status: "stopped" };
    expect(recoveryArgv("cleanup.refuse.locked-worktree", locked)).toEqual([
      ["git", "-C", "/repo root", "worktree", "unlock", "/repo root/wt space"],
      ["mstar", "worktree", "cleanup", "--workflow", "wf-selected", "--harness", "/harness root/.mstar"],
    ]);
    const dirty = { ...detached, status: "running" };
    expect(recoveryArgv("cleanup.refuse.dirty-worktree", dirty)).toEqual([
      ["git", "-C", "/repo root/wt space", "stash", "push", "--include-untracked", "-m", "mstar cleanup recovery"],
      ["mstar", "worktree", "cleanup", "--workflow", "wf-selected", "--harness", "/harness root/.mstar"],
    ]);
    expect(renderRecovery("cleanup.refuse.dirty-worktree", dirty)).toContain("changes in '/repo root/wt space'");
    expect(renderRecovery("cleanup.refuse.locked-worktree", detachedOmitted)).not.toContain("--harness");

    // see docs/specs/architecture/refusal-recovery.md — Merge-evidence / cleanup-apply blockers: the registered retry binds the selected workflow
    // and harness instead of the generic placeholder, and omits the harness when absent.
    expect(recoveryArgv("worktree.cleanup.refused", recorded)).toEqual([
      ["mstar", "worktree", "cleanup", "--workflow", "wf-selected", "--harness", "/harness root/.mstar"],
    ]);
    expect(renderRecovery("worktree.cleanup.refused", recorded)).toContain("`mstar worktree cleanup --workflow wf-selected --harness '/harness root/.mstar'`");
    expect(recoveryArgv("worktree.cleanup.refused", { workflow_id: "wf-holder" })).toEqual([
      ["mstar", "worktree", "cleanup", "--workflow", "wf-holder"],
    ]);
  });

  test("workflow.close recovery omits an identity or harness the refusal did not carry", () => {
    // see packages/commands/src/refusal-recovery.ts (workflow.close-recover) — omitted operands stay
    // omitted instead of becoming unrunnable placeholders; supplied ones are rendered verbatim.
    const omitted = renderRecovery("workflow.discard-not-terminal", { workflow_id: "wf-d", status: "running" });
    expect(omitted).toContain("mstar workflow close --workflow wf-d --reason <text>");
    expect(omitted).not.toContain("--session-id");
    expect(omitted).not.toContain("--harness");
    const supplied = renderRecovery("workflow.discard-not-terminal", {
      workflow_id: "wf-d", status: "running", session_id: "sess-1", harness: "/harness root/.mstar",
    });
    expect(supplied).toContain("--session-id sess-1");
    expect(supplied).toContain("--harness '/harness root/.mstar'");
  });
});
