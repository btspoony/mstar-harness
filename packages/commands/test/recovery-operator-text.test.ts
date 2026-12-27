import { describe, expect, test } from "bun:test";
import { refusalEnvelope } from "../src/envelope.js";
import { recoveryAction, recoveryActionForStep, recoveryArgv, recoveryArgvForStep, recoveryNext, renderRecovery } from "../src/refusal-recovery.js";

/** see docs/specs/architecture/agent-navigation.md — Operator-visible recovery text and argv must never carry fixture identity. */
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
    expect(renderRecovery("command.invalid-input", { launch_directory: true })).toContain("mstar mcp --workspace <absolute path>");
    // Another command.invalid-input cause carries no marker: no MCP relaunch advice. see docs/specs/architecture/agent-navigation.md
    const other = renderRecovery("command.invalid-input", { diagnostics: [{ path: "plan", message: "bad" }] });
    expect(other).toBeUndefined();
    expect(recoveryAction("command.invalid-input", { diagnostics: [] })).toBeUndefined();
    expect(recoveryArgv("command.invalid-input", { diagnostics: [] })).toBeUndefined();
  });
});

describe("harness scoping and concrete cleanup operands (inspector findings)", () => {
  test("the cleanup repairs append --harness only when the refusal carries one", () => {
    // see packages/commands/src/refusal-recovery.ts (withHarness) — each of the
    // four cleanup repairs names --harness only when the refusal does.
    const base = { workflow_id: "wf-h", plan_id: "plan-h", path: "/repo/wt", repo_root: "/repo",
      active_checkout_paths: ["/repo/wt"] };
    // Each code is resolved in a state that registers its step. see docs/specs/architecture/agent-navigation.md
    for (const [code, status] of [["cleanup.refuse.protective-path", "paused"],
      ["cleanup.refuse.operation-active", "failed"], ["cleanup.refuse.locked-worktree", "running"],
      ["cleanup.refuse.dirty-worktree", "running"]] as const) {
      const details = { ...base, status };
      const withH = (recoveryArgv(code, { ...details, harness: "/abs/.mstar" }) ?? []).map((one) => one.join(" ")).join(" | ");
      const without = (recoveryArgv(code, details) ?? []).map((one) => one.join(" ")).join(" | ");
      expect(without, code).not.toBe("");
      expect(withH, code).toContain("--harness /abs/.mstar");
      expect(without, code).not.toContain("--harness");
    }
    const scoped = recoveryArgv("cleanup.refuse.locked-worktree", { workflow_id: "wf-h", path: "/repo/wt", repo_root: "/repo", status: "running", harness: "/abs/.mstar" });
    expect(scoped?.at(-1)).toEqual(["mstar", "worktree", "cleanup", "--workflow", "wf-h", "--harness", "/abs/.mstar"]);
    const unscoped = recoveryArgv("cleanup.refuse.locked-worktree", { workflow_id: "wf-h", path: "/repo/wt", repo_root: "/repo", status: "running" });
    expect(unscoped?.at(-1)).toEqual(["mstar", "worktree", "cleanup", "--workflow", "wf-h"]);
  });

  test("cleanup git repairs render concrete operands from the details", () => {
    expect(recoveryArgv("cleanup.refuse.unmerged", { workflow_id: "wf-c", path: "/repo/wt", repo_root: "/repo", branch: "feature/x", status: "running" })?.[0])
      .toEqual(["git", "-C", "/repo", "merge", "-q", "--no-ff", "--no-edit", "feature/x"]);
    expect(recoveryArgv("cleanup.refuse.checked-out", { workflow_id: "wf-c", path: "/repo/wt", repo_root: "/repo", status: "running" })?.[0])
      .toEqual(["git", "-C", "/repo", "-C", "/repo/wt", "checkout", "-q", "--detach"]);
    expect(recoveryArgv("cleanup.refuse.unreferenced-commit", { workflow_id: "wf-c", path: "/repo/wt", repo_root: "/repo", branch: "keep/x", commit: "abc1234", status: "running" })?.[0])
      .toEqual(["git", "-C", "/repo", "branch", "keep/x", "abc1234"]);
    expect(recoveryArgv("cleanup.refuse.operation-changed", { workflow_id: "wf-c", path: "/repo/wt", recorded_head: "def5678", status: "running" })?.[0])
      .toEqual(["git", "-C", "/repo/wt", "checkout", "-q", "--detach", "def5678"]);
  });
});

describe("launch-directory refusal renders from the registry in the shipped envelope", () => {
  test("the emitted usage envelope carries the registry recovery and next[]", async () => {
    const { launchDirectoryRefusal } = await import("../src/families/launch-workspace.js");
    const envelope = launchDirectoryRefusal("harness.init", { launchDirectory: true } as never, { subject: "the project root" });
    if (envelope === undefined) throw new Error("expected the launch-directory refusal");
    expect(envelope.status).toBe("usage");
    expect(envelope.code).toBe("command.invalid-input");
    expect(envelope.details?.launch_directory).toBe(true);
    expect(envelope.details?.recovery).toContain("mstar mcp --workspace");
    expect((envelope.next ?? []).map((one) => one.join(" ")).join(" | ")).toContain("mstar mcp --workspace");
  });
});

describe("surviving remote recovery rows", () => {
  test("a stale observation is terminal guidance with no self-looping argv", () => {
    expect(recoveryAction("collaboration.observation-stale", {})).toMatchObject({ kind: "terminal", reason: "observation-refresh-required" });
    expect(recoveryArgv("collaboration.observation-stale", {})).toBeUndefined();
    expect(renderRecovery("collaboration.observation-stale", {})).toContain("mstar store collaboration remote observe");
  });
});

describe("every remote verb publishes its own grammar (QC2 F-08)", () => {
  // A global `--input` fallback is grammar-invalid for status (--harness only).
  // Each verb in store.ts remoteVerbs must publish argv the live CLI accepts.
  // see packages/commands/src/families/store.ts (remoteDefinition) and
  // scripts/lint-refusal-quality.ts (argvFailure) for the grammar.
  test("status publishes --harness, never --input", () => {
    const argv = recoveryArgv("remote.scope-mismatch", {
      refused_verb: "status", refused_code: "remote.scope-mismatch", harness: "/abs/.mstar",
    })?.[0];
    expect(argv?.slice(4, 6)).toEqual(["status", "--harness"]);
    expect(argv).not.toContain("--input");
  });

  test("each remote verb's argv passes the live CLI grammar", async () => {
    const { argvFailure, extractCliGrammar } = await import("../../../scripts/lint-refusal-quality");
    const grammar = extractCliGrammar();
    for (const verb of ["status", "bind", "observe"]) {
      for (const code of ["remote.scope-mismatch", "remote.input-invalid", "remote.denied"]) {
        const argv = recoveryArgv(code, {
          refused_verb: verb, refused_code: code, harness: "/abs/.mstar",
          project: "p-1", issue: "i-1", operation: "o-1",
        })?.[0];
        expect(argv, `${code}/${verb}`).toBeDefined();
        expect(argvFailure(argv!, grammar), `${code}/${verb}: ${argv!.join(" ")}`).toBeUndefined();
      }
    }
  });
});

describe("refused envelopes publish the registry continuation (PM finding)", () => {
  test("a refused rollback and a refused cleanup both carry registry next[]", () => {
    const rollback = refusalEnvelope({
      command: "review.prepare", status: "refused", code: "prreview.setup.rollback-incomplete", exitCode: 1,
      message: "rollback incomplete",
      details: { repo_root: "/repo", worktree_path: "/repo/wt", commit: "abc", shapes: ["locked"] },
    });
    if (rollback.status === "ok") throw new Error("expected a refusal");
    expect(String(rollback.details?.recovery ?? "")).toContain("unlock");
    expect((rollback.next ?? []).map((one) => one.join(" ")).join(" | ")).toContain("git -C /repo worktree unlock /repo/wt");

    const cleanup = refusalEnvelope({
      command: "worktree.cleanup", status: "refused", code: "worktree.cleanup.refused", exitCode: 1,
      message: "cleanup blocked", details: {},
    });
    if (cleanup.status === "ok") throw new Error("expected a refusal");
    expect((cleanup.next ?? []).map((one) => one.join(" ")).join(" | ")).toContain("mstar worktree cleanup --workflow");
    // An explicit input next always wins over the registry's.
    // see packages/commands/src/envelope.ts (registryNext)
    const explicit = refusalEnvelope({
      command: "worktree.cleanup", status: "refused", code: "worktree.cleanup.refused", exitCode: 1,
      message: "cleanup blocked", details: {}, next: [["mstar", "custom", "step"]],
    });
    if (explicit.status === "ok") throw new Error("expected a refusal");
    expect(explicit.next).toEqual([["mstar", "custom", "step"]]);
  });

  test("the refused message carries exactly the registry argv the envelope publishes", () => {
    // see packages/commands/src/envelope.ts (refusalSuffix) — the suffix must render
    // registryNext, not the producer's raw next, so an MCP republish strips the exact
    // block it rebuilds instead of appending a second Next section.
    const registry = refusalEnvelope({
      command: "worktree.cleanup", status: "refused", code: "worktree.cleanup.refused", exitCode: 1,
      message: "cleanup blocked", details: {},
    });
    if (registry.status === "ok") throw new Error("expected a refusal");
    const published = (registry.next ?? []).map((one) => one.join(" "));
    expect(published.length).toBeGreaterThan(0);
    for (const command of published) expect(registry.message).toContain(command);
    expect(registry.message.match(/Next:/g)?.length).toBe(1);

    const explicit = refusalEnvelope({
      command: "worktree.cleanup", status: "refused", code: "worktree.cleanup.refused", exitCode: 1,
      message: "cleanup blocked", details: {}, next: [["mstar", "custom", "step"]],
    });
    if (explicit.status === "ok") throw new Error("expected a refusal");
    expect(explicit.next).toEqual([["mstar", "custom", "step"]]);
    expect(explicit.message).toContain("Next: mstar custom step");
    expect(explicit.message.match(/Next:/g)?.length).toBe(1);
  });

  test("a remote bind refusal names the real harness and input operands", () => {
    expect(recoveryArgv("remote.input-invalid", { harness: "/abs/.mstar", input: "/tmp/in.json" })?.[0])
      .toEqual(["mstar", "store", "collaboration", "remote", "bind", "--input", "<input>", "--harness", "/abs/.mstar"]);
    expect(recoveryArgv("remote.input-invalid", {})?.[0])
      .toEqual(["mstar", "store", "collaboration", "remote", "bind", "--input", "<input>", "--harness", "<harness>"]);
  });
});

describe("cause selection keeps the producer's precise text (PM cause-scoping)", () => {
  test("a producer-marked refusal keeps its own text and gets no registry next", () => {
    // The engine/family text for these causes is more precise than the aggregate
    // registered step, so the marker suppresses the sentence.
    // see packages/commands/src/refusal-recovery.ts (resolveStep)
    expect(renderRecovery("collaboration.stale-binding", { recovery_authoritative: true })).toBeUndefined();
    expect(renderRecovery("store.schema-unsupported", { recovery_authoritative: true })).toBeUndefined();
    expect(renderRecovery("sync.run-held", { recovery_authoritative: true })).toBeUndefined();
    // The marker defers only the SENTENCE: the executable next[] still comes from
    // the cause-scoped step, so producer prose never strands the operator.
    // see packages/commands/src/envelope.ts (registryNext)
    expect(recoveryArgv("collaboration.stale-binding", { recovery_authoritative: true })?.[0]?.[0]).toBe("mstar");
    expect(recoveryNext("store.schema-unsupported", { recovery_authoritative: true })?.[0]?.[0]).toBe("mstar");
    // Without the marker the registered step still answers.
    // see packages/commands/src/refusal-recovery.ts (renderRecovery)
    expect(renderRecovery("store.schema-unsupported", { status: "running" })).toContain("mstar store init");
  });

  test("the adopt step names the absolute-harness placeholder the contract uses", () => {
    expect(recoveryArgv("collaboration.stale-binding", {})?.[0])
      .toEqual(["mstar", "store", "collaboration", "adopt", "--harness", "<abs>", "--expect-store", "<store-id>"]);
  });
});

describe("remote.retry-verb matches each verb's real grammar", () => {
  test("per-verb operands follow the surviving remote verbs", () => {
    const base = { refused_verb: "", harness: "/abs/.mstar" };
    const argsOf = (verb: string) => (recoveryArgv("remote.input-invalid", { ...base, refused_verb: verb })?.[0] ?? []).slice(5);
    expect(argsOf("status")).toEqual(["--harness", "/abs/.mstar"]);
    expect(argsOf("bind")).toEqual(["--input", "<input>", "--harness", "/abs/.mstar"]);
    expect(argsOf("observe")).toEqual(["--input", "<input>", "--harness", "/abs/.mstar"]);
  });
});
