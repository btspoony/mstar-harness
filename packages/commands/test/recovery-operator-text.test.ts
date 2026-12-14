import { describe, expect, test } from "bun:test";
import { recoveryAction, recoveryArgv, renderRecovery } from "../src/refusal-recovery.js";

/** Operator-visible recovery text and argv must never carry fixture identity. */
describe("recovery operator text (QC waves)", () => {
  test("no rendered recovery or argv leaks matrix fixture identity", () => {
    const samples: Array<[string, Record<string, unknown>]> = [
      ["plan.done-ambiguous", { plan_id: "p", workflow_id: "w", file: "/c.json", harness: "/h" }],
      ["plan.run-quality", { violations: [] }],
      ["iteration.run.anchor-missing", { missing: "iteration_base_branch" }],
      ["workflow.discard-not-terminal", { workflow_id: "w", status: "running", registry_present: true }],
      ["session.run-unbound", { workflowId: "w", state: "foreign-holder" }],
      ["review.run.unusable-range", {}],
      ["store.schema-unsupported", {}],
      ["prreview.setup.rollback-incomplete", { repo_root: "/repo", worktree_path: "/repo/wt", commit: "abc" }],
    ];
    for (const [code, details] of samples) {
      const text = renderRecovery(code, details);
      expect(text, code).toBeDefined();
      expect(text, code).not.toContain("matrix");
      for (const argv of recoveryArgv(code, details) ?? []) {
        expect(argv.join(" "), code).not.toContain("matrix");
      }
      const action = recoveryAction(code, details);
      if (action !== undefined) expect(JSON.stringify(action), code).not.toContain("matrix");
    }
  });

  test("workflow.discard-not-terminal keeps the terminal registry_present --outcome branch", () => {
    const failed = renderRecovery("workflow.discard-not-terminal", { workflow_id: "wf", status: "failed", registry_present: true, session_id: "sess", harness: "/h" });
    expect(failed).toContain("workflow close --workflow wf --outcome failed --reason <text>");
    expect(failed).toContain("--session-id sess");
    const completed = renderRecovery("workflow.discard-not-terminal", { workflow_id: "wf", status: "completed", registry_present: true, session_id: "sess", harness: "/h" });
    expect(completed).toContain("workflow close --workflow wf --session-id sess");
    expect(completed).not.toContain("--outcome");
    const running = renderRecovery("workflow.discard-not-terminal", { workflow_id: "wf", status: "running", registry_present: true, session_id: "sess", harness: "/h" });
    expect(running).toContain("workflow close --workflow wf --reason <text>");
    expect(running).not.toContain("--outcome");
  });

  test("store.schema-unsupported initializes a new harness and preserves the refused store", () => {
    const text = renderRecovery("store.schema-unsupported", { harness: "/rejected-harness" });
    expect(text).toContain("Preserve the refused store file untouched");
    expect(text).toContain("mstar store init --harness <new-harness>");
    expect(text).not.toContain("/rejected-harness");
    expect(recoveryArgv("store.schema-unsupported", { harness: "/rejected-harness" })).toEqual([
      ["mstar", "store", "init", "--harness", "<new-harness>"],
    ]);
  });
});

describe("command.invalid-input cause scoping (QC2 R-001)", () => {
  test("launch-directory guidance appears only with the cause marker", () => {
    expect(renderRecovery("command.invalid-input", { launch_directory: true })).toContain("mstar mcp --workspace <path>");
    // Another command.invalid-input cause carries no marker: no MCP relaunch advice.
    const other = renderRecovery("command.invalid-input", { diagnostics: [{ path: "plan", message: "bad" }] });
    expect(other).toBeUndefined();
    expect(recoveryAction("command.invalid-input", { diagnostics: [] })).toBeUndefined();
    expect(recoveryArgv("command.invalid-input", { diagnostics: [] })).toBeUndefined();
  });
});
