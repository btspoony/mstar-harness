import { describe, expect, test } from "bun:test";
import { REFUSAL_RECOVERIES, recoveryFor } from "@mstar-harness/engine/kernel";
import { refusalEnvelope } from "./envelope.js";
import { renderRecovery } from "./refusal-recovery.js";

/** The registered step's intent argv, read from the record the kernel owns. */
function registeredIntent(code: string, state?: string): string | undefined {
  return recoveryFor(code, state)?.intent;
}

describe("registry-generated refusal recovery text", () => {
  test("a covered code's recovery names its registered repair", () => {
    // AC-1: the emitted text comes from the registration, never from a
    // hand-written sentence at the call site.
    const paused = renderRecovery("coordination.workflow-not-running", { workflow_id: "wf-a", plan_id: "plan-a", status: "paused" });
    expect(registeredIntent("coordination.workflow-not-running", "paused")).toBe("workflow.resume");
    expect(paused).toContain("mstar workflow resume --workflow wf-a --reason <text>");
    // The paused retry cannot land, so the refused operation is never advertised as the repair.
    expect(paused).not.toContain("mstar plan prepare");
    const completed = renderRecovery("coordination.workflow-not-running", { workflow_id: "wf-a", plan_id: "plan-a", status: "completed" });
    expect(registeredIntent("coordination.workflow-not-running", "completed")).toBe("plan.status");
    expect(completed).toContain("mstar plan status --workflow wf-a --plan plan-a");
    expect(completed).not.toContain("mstar workflow resume");
  });

  test("an uncovered code, and a covered code missing its cause, keep the caller's own text", () => {
    expect(renderRecovery("coordination.plan-not-found", { status: "running" })).toBeUndefined();
    // coordination.invalid-transition is raised for several causes; only the
    // held-checkout one is registered, so the others are never answered here.
    expect(renderRecovery("coordination.invalid-transition", { code: "PHASE6_DELIVERY_MERGE_UNPROVEN" })).toBeUndefined();
    expect(renderRecovery("coordination.invalid-transition", { status: "completed" })).toBeUndefined();
  });

  test("the terminal held-checkout refusal releases each recorded path, then retries the close", () => {
    // AC-4: the release is admissible on the running lifecycle; a completed one
    // is never amended, so no step exists there and the refusal stays.
    const text = renderRecovery("coordination.invalid-transition", {
      workflow_id: "wf-held",
      active_checkout_paths: ["/repo/wt-a", "/repo/wt b"],
    });
    expect(text).toContain("mstar worktree register --workflow wf-held --purpose <purpose> --path /repo/wt-a --status released --reason <text>");
    expect(text).toContain("--path '/repo/wt b'");
    expect(text).toContain("mstar workflow close --workflow wf-held --reason <text>");
    expect(registeredIntent("coordination.invalid-transition", "running")).toBe("worktree.register-release");
  });

  test("the cleanup, review-setup and final-tree refusals name their own verb", () => {
    expect(renderRecovery("worktree.cleanup.refused", {})).toContain("mstar worktree cleanup --workflow <workflow-id>");
    expect(renderRecovery("worktree.cleanup.refused", { workflow_id: "wf-c" })).toContain("mstar worktree cleanup --workflow wf-c");
    expect(renderRecovery("prreview.setup.rollback-incomplete", { path: "/repo/wt", branch: "feat/x" }))
      .toContain("mstar review prepare --path /repo/wt --branch feat/x");
    expect(renderRecovery("worktree.delivery.timeout", {})).toContain("mstar worktree verify --delivery-check <json>");
  });

  test("every delivery violation its source raises renders a recovery", () => {
    for (const registration of REFUSAL_RECOVERIES.filter((one: { family: string }) => one.family === "delivery-check")) {
      expect(renderRecovery(registration.code, {}), registration.code).toContain("mstar worktree verify --delivery-check");
    }
  });

  test("the named AC-4 examples each have a registration, in the state that produces them", () => {
    // Paused protected-path: the paused lifecycle holding a row's
    // `cleanup_protective_worktree_paths` claim refuses the cleanup.
    // see packages/commands/src/families/process.ts (protectiveRetentionNote)
    expect(recoveryFor("worktree.cleanup.refused", "paused")?.intent).toBe("worktree.cleanup");
    // Locked and dirty checkout: the same cleanup refusal, raised at apply time.
    // see packages/commands/src/families/process.ts (cleanupWorktrees)
    expect(recoveryFor("worktree.cleanup.refused", "running")?.intent).toBe("worktree.cleanup");
    // Terminal held checkout: registered for the running lifecycle, absent for a
    // completed one, where a release stays refused.
    expect(recoveryFor("coordination.invalid-transition", "running")?.intent).toBe("worktree.register-release");
    expect(recoveryFor("coordination.invalid-transition", "completed")).toBeUndefined();
    // Every one of those examples renders a runnable step rather than prose.
    for (const [code, details] of [
      ["worktree.cleanup.refused", { workflow_id: "wf-1" }],
      ["coordination.invalid-transition", { workflow_id: "wf-1", active_checkout_paths: ["/repo/wt"] }],
    ] as const) {
      expect(renderRecovery(code, details), code).toContain("Run `mstar ");
    }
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

  test("a refused envelope publishes the registry text, and keeps an uncovered code's own", () => {
    // AC-1: the envelope is the one place every family's refusal passes, so the
    // equality asserted here is the emitted text, not a copy of it.
    const details = { workflow_id: "wf-e", plan_id: "plan-e", status: "paused" };
    const generated = refusalEnvelope({
      command: "plan.progress", status: "refused", code: "coordination.workflow-not-running", exitCode: 1,
      message: "workflow is paused", details,
    });
    if (generated.status === "ok") throw new Error("expected a refusal");
    expect(generated.details?.recovery).toBe(renderRecovery("coordination.workflow-not-running", details));
    expect(generated.message).toContain("mstar workflow resume --workflow wf-e --reason <text>");
    // A caller's own text survives for a code this registry does not cover.
    const own = refusalEnvelope({
      command: "plan.progress", status: "refused", code: "coordination.progress-transition", exitCode: 1,
      message: "progress refused", details: {}, recovery: "Read the row, then retry.",
    });
    if (own.status === "ok") throw new Error("expected a refusal");
    expect(own.details?.recovery).toBe("Read the row, then retry.");
    expect(own.message).toContain("Recovery: Read the row, then retry.");
  });
});
