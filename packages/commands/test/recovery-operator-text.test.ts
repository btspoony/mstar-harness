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

describe("non-repairable dispatch causes publish a typed terminal recovery (QC2 F-07)", () => {
  // A remote.dispatch-refused cause a dispatch cannot lawfully retry must never publish
  // observe + outbox-dispatch: that argv would refuse identically forever. Each cause below
  // is a real fact set the engine publishes.
  // see packages/commands/src/refusal-recovery.ts (remote.observe-dispatch)
  const cases: ReadonlyArray<readonly [string, Record<string, unknown>, string]> = [
    ["a settled no-change claim", { operationId: "op-1", settled_no_change: true, refused_verb: "outbox-dispatch" }, "remote-settled-no-change"],
    ["an abandoned intent", { operationId: "op-2", state: "abandoned", refused_verb: "outbox-abandon" }, "remote-intent-abandoned"],
    ["a confirmed intent", { operationId: "op-3", state: "confirmed", refused_verb: "outbox-abandon" }, "remote-intent-confirmed"],
    ["a conflicted intent", { operationId: "op-4", state: "conflict", refused_verb: "outbox-abandon" }, "remote-intent-conflict"],
    ["a batch item", { operationId: "op-5", reason: "batch-item", batchId: "b-1", refused_verb: "outbox-dispatch" }, "remote-batch-item"],
    ["an absent reservation", { operationId: "op-6", reason: "reservation-absent", refused_verb: "outbox-dispatch" }, "remote-reservation-absent"],
    ["a declined reservation", { operationId: "op-7", reason: "reservation-declined", refused_verb: "outbox-dispatch" }, "remote-reservation-declined"],
    ["a confirmed reservation", { operationId: "op-8", reason: "reservation-confirmed", refused_verb: "outbox-dispatch" }, "remote-reservation-confirmed"],
    ["a receipt on a never-dispatched intent", { operationId: "op-9", refused_verb: "outbox-receipt" }, "remote-verb-outbox-receipt"],
    ["a reconciliation", { operationId: "op-10", refused_verb: "outbox-reconcile" }, "remote-verb-outbox-reconcile"],
    // An ahead intent blocks every send until it is settled, so re-dispatching self-loops.
    // see packages/engine/src/domains/collaboration/collaboration-remote.ts (ahead/FIFO)
    ["an ahead intent still enqueued", { operationId: "op-11", refused_verb: "outbox-dispatch", ahead: "op-11a", aheadState: "enqueued" }, "remote-ahead-enqueued"],
    ["an ahead intent in conflict", { operationId: "op-12", refused_verb: "outbox-dispatch", ahead: "op-12a", aheadState: "conflict" }, "remote-ahead-conflict"],
    // see packages/engine/src/domains/collaboration/collaboration-remote.ts (dispatch refusals) — every
    // cause the engine actually emits with this code.
    ["a draining selector", { operationId: "op-13", refused_verb: "outbox-dispatch", reason: "selector-draining" }, "remote-selector-draining"],
    // see packages/engine/src/domains/collaboration/collaboration-remote.ts (dispatchRemoteIntent) — a non-enqueued state reported by dispatch itself.
    ["a confirmed intent met by dispatch", { operationId: "op-15", refused_verb: "outbox-dispatch", state: "confirmed" }, "remote-intent-confirmed"],
    ["an already abandoned intent", { operationId: "op-16", refused_verb: "outbox-abandon", state: "abandoned" }, "remote-intent-abandoned"],
    ["a migrate-dispatch refusal", { operationId: "op-17", refused_verb: "migrate-dispatch" }, "remote-verb-migrate-dispatch"],
    ["a migrate-admit refusal", { operationId: "op-18", refused_verb: "migrate-admit" }, "remote-verb-migrate-admit"],
    ["a migrate-receipt refusal", { operationId: "op-19", refused_verb: "migrate-receipt" }, "remote-verb-migrate-receipt"],
    ["an unclassified cause", { operationId: "op-21", refused_verb: "outbox-dispatch", reason: "some-future-cause" }, "remote-dispatch-unclassified"],
  ];

  for (const [label, details, reason] of cases) {
    test(`${label}: typed terminal, no argv, no self-loop`, () => {
      expect(recoveryActionForStep({ intent: "remote.observe-dispatch" }, details)).toMatchObject({ kind: "terminal", reason });
      expect(recoveryArgvForStep({ intent: "remote.observe-dispatch" }, details)).toBeUndefined();
    });
  }

  test("a moved provider base publishes the abandon repair, never observe + dispatch", () => {
    // The observed head no longer matches the frozen base: recorded data a re-observe cannot
    // revise. see packages/engine/src/domains/collaboration/collaboration-remote.ts (assertDispatchBase)
    const details = { operationId: "op-moved", refused_verb: "outbox-dispatch", base_unrecoverable: true, harness: "/abs/.mstar" };
    expect(recoveryActionForStep({ intent: "remote.observe-dispatch" }, details)).toBeUndefined();
    const argv = recoveryArgvForStep({ intent: "remote.observe-dispatch" }, details);
    expect(argv?.[0]).toContain("outbox-abandon");
    expect(argv?.[0]).not.toContain("outbox-dispatch");
  });

  test("an unrecoverable frozen base publishes the abandon repair, never observe + dispatch", () => {
    // The frozen request and its frozen parents are recorded data: a re-dispatch cannot
    // repair them, and the engine's own sentence names abandonment as the lawful repair.
    // see packages/engine/src/domains/collaboration/collaboration-remote.ts (assertDispatchBase)
    const details = {
      operationId: "op-base", refused_verb: "outbox-dispatch", base_unrecoverable: true, harness: "/abs/.mstar",
    };
    expect(recoveryActionForStep({ intent: "remote.observe-dispatch" }, details)).toBeUndefined();
    const argv = recoveryArgvForStep({ intent: "remote.observe-dispatch" }, details);
    expect(argv).toHaveLength(1);
    expect(argv?.[0]?.slice(3, 6)).toEqual(["remote", "outbox-abandon", "--operation"]);
    // see packages/commands/src/refusal-recovery.ts (remote.observe-dispatch) — no dispatch step,
    // so this failure cannot loop.
    expect(argv?.[0]).not.toContain("outbox-dispatch");
    expect(argv?.[0]).not.toContain("observe");
  });

  test("a malformed host observation is repaired by supplying one, not by dropping --input", () => {
    // forkObservationOf refuses with the operation and `input_required`, so the recipe still
    // publishes the dispatch step WITH --input for a reviewed intent.
    // see packages/engine/src/domains/collaboration/collaboration-remote.ts (forkObservationOf)
    const details = {
      operationId: "op-fork", refused_verb: "outbox-dispatch", reviewed_resolution: true, input_required: true,
      harness: "/abs/.mstar",
    };
    const argv = recoveryArgvForStep({ intent: "remote.observe-dispatch" }, details);
    expect(argv?.map((one) => one[4])).toEqual(["observe", "outbox-dispatch"]);
    expect(argv?.[1]).toContain("--input");
  });

  test("an unobserved adopt target publishes the abandon repair, never observe + dispatch", () => {
    // assertDispatchBase marks the absent adopt target base_unrecoverable (collaboration-remote.ts:5673):
    // no re-observation can observe a provider issue that is not there.
    // see packages/engine/src/domains/collaboration/collaboration-remote.ts (assertDispatchBase)
    const details = {
      operationId: "op-adopt", refused_verb: "outbox-dispatch", base_unrecoverable: true, harness: "/abs/.mstar",
    };
    expect(recoveryActionForStep({ intent: "remote.observe-dispatch" }, details)).toBeUndefined();
    const argv = recoveryArgvForStep({ intent: "remote.observe-dispatch" }, details);
    expect(argv?.[0]).toContain("outbox-abandon");
    expect(argv?.[0]).not.toContain("outbox-dispatch");
  });

  test("a genuinely dispatchable cause still publishes observe + dispatch", () => {
    // see packages/commands/src/refusal-recovery.ts (remote.observe-dispatch) — the engine emits
    // requires_fresh_observation when the cached observation is missing or incomplete, which a
    // fresh observation does repair.
    const details = { operationId: "op-ok", refused_verb: "outbox-dispatch", requires_fresh_observation: true, harness: "/abs/.mstar" };
    const argv = recoveryArgvForStep({ intent: "remote.observe-dispatch" }, details);
    expect(argv?.map((one) => one[4])).toEqual(["observe", "outbox-dispatch"]);
  });
});

describe("every remote verb publishes its own grammar (QC2 F-08)", () => {
  // A global `--input` fallback is grammar-invalid for status (--harness/--project only) and for
  // the migrate verbs. Each verb in store.ts remoteVerbs must publish argv the live CLI accepts.
  // see packages/commands/src/families/store.ts (remoteDefinition) and
  // scripts/lint-refusal-quality.ts (argvFailure) for the grammar.
  test("status publishes --project, never --input", () => {
    const argv = recoveryArgv("remote.scope-mismatch", {
      refused_verb: "status", refused_code: "remote.scope-mismatch", harness: "/abs/.mstar", project: "p-1",
    })?.[0];
    expect(argv?.slice(4, 6)).toEqual(["status", "--project"]);
    expect(argv).not.toContain("--input");
  });

  test("each remote verb's argv passes the live CLI grammar", async () => {
    const { argvFailure, extractCliGrammar } = await import("../../../scripts/lint-refusal-quality");
    const grammar = extractCliGrammar();
    for (const verb of ["status", "bind", "observe", "adopt-issue", "migrate-admit", "migrate-dispatch", "migrate-receipt"]) {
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
  test("per-verb operands follow outboxDefinition", () => {
    const base = { refused_verb: "", project: "proj-1", operation: "op-1", input: "/tmp/in.json", reason: "why", harness: "/abs/.mstar" };
    const argsOf = (verb: string) => (recoveryArgv("remote.input-invalid", { ...base, refused_verb: verb })?.[0] ?? []).slice(5);
    expect(argsOf("outbox-pending")).toEqual(["--project", "proj-1", "--harness", "/abs/.mstar"]);
    expect(argsOf("outbox-receipt")).toEqual(["--input", "<input>", "--harness", "/abs/.mstar"]);
    expect(argsOf("outbox-reconcile")).toEqual(["--input", "<input>", "--harness", "/abs/.mstar"]);
    expect(argsOf("outbox-receipt")).not.toContain("--operation");
    expect(argsOf("outbox-reconcile")).not.toContain("--operation");
    expect(argsOf("outbox-resolve")).toEqual(["--operation", "op-1", "--input", "<input>", "--harness", "/abs/.mstar"]);
    expect(argsOf("outbox-abandon")).toEqual(["--operation", "op-1", "--reason", "why", "--harness", "/abs/.mstar"]);
    expect(argsOf("outbox-dispatch")).toEqual(["--operation", "op-1", "--input", "<input>", "--harness", "/abs/.mstar"]);
    expect(argsOf("outbox-show")).toEqual(["--operation", "op-1", "--harness", "/abs/.mstar"]);
    expect(argsOf("bind")).toEqual(["--input", "<input>", "--harness", "/abs/.mstar"]);
  });
  test("an unknown intent is terminal guidance with no self-looping argv", () => {
    expect(recoveryArgv("remote.intent-not-found", { operation: "op-x", harness: "/abs/.mstar" })).toBeUndefined();
    expect(recoveryAction("remote.intent-not-found", {})?.kind).toBe("terminal");
    expect(renderRecovery("remote.intent-not-found", {})).toContain("outbox-pending");
    expect(renderRecovery("remote.intent-not-found", {})).not.toContain("outbox-show --operation <operation-id> --harness");
  });
});
