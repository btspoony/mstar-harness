import { afterEach, describe, expect, test } from "bun:test";
import { execFileSync } from "node:child_process";
import { mkdtempSync, mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { getCommandDefinitions } from "../src/index.js";
import type { InvocationContext } from "../src/types.js";
import { bindExecutionSession, executionContextFor, createExecutionWorkflow, readExecutionState, evaluatePostMergeCloseFromExecutionAuthority, type WorkflowSnapshot } from "@mstar-harness/engine/workflow";
import { openStore, initializeStore } from "@mstar-harness/engine/kernel";
import { ensureCollaborationAuthority, mutateExecutionWorkflow } from "@mstar-harness/engine/application";
import { planFrontMatter } from "../../engine/src/plan-frontmatter.test-support.js";


const roots: string[] = [];
afterEach(() => {
  for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true });
});
function tempRoot(): string {
  const root = mkdtempSync(path.join(os.tmpdir(), "coordination-checks-"));
  roots.push(root);
  execFileSync("git", ["init", "-q", "-b", "main"], { cwd: root, stdio: ["ignore", "ignore", "ignore"] });
  writeFileSync(
    path.join(root, ".mstarc"),
    `[collaboration]\nmode=local\nrepo_id=fixture-${root.toLowerCase().replace(/[^a-z0-9._-]+/g, "-").slice(-110)}\n`,
  );
  return root;
}
function context(cwd: string, controlRoot: string | null = null): InvocationContext {
  return {
    cwd, controlRoot, versions: { engine: null, cli: null, plugin: null, host: null, platform: null },
    signal: new AbortController().signal,
    effects: {
      async readInput() { return ""; },
      async spawn() { throw new Error("coordination checks must not spawn a process"); },
      async startDashboard() { throw new Error("dashboard is unavailable in this test"); },
      async openBrowser() { throw new Error("browser is unavailable in this test"); },
    },
  };
}
function definition(id: string) {
  const found = getCommandDefinitions().find((item) => item.id === id);
  if (!found) throw new Error(`Missing command definition: ${id}`);
  return found;
}

/**
 * A real repository whose delivery branch (`feature/test`, the fixture's
 * `branch.source`) is contained in the registered target `main`: the close
 * proves the merge from the plan's own checkout, never from a sentence.
 */
function deliveryCheckout(root: string): string {
  const git = (...args: string[]) =>
    execFileSync("git", args, { cwd: root, stdio: ["ignore", "ignore", "ignore"] });
  git("-c", "user.email=t@t", "-c", "user.name=t", "commit", "-q", "--allow-empty", "-m", "init");
  git("branch", "feature/test");
  return root;
}

async function activeWorkflow(
  cwd: string,
  workflowId: string,
  rowDone = false,
  planWorktree?: string,
  type: "plan" | "iteration" = "plan",
  extraDonePlans: readonly string[] = [],
) {
  const harness = path.join(cwd, ".mstar");
  mkdirSync(harness, { recursive: true });
  const storeContext = { harnessDir: harness };
  const store = await initializeStore(storeContext);
  // `initializeStore` activates the execution authority (issue #428); read its
  // root creation token back instead of re-initializing.
  const initialized = { token: (await readExecutionState(storeContext)).token };
  store.close();
  await ensureCollaborationAuthority(storeContext);
  const planId = `plan-${workflowId}`;
  mkdirSync(path.join(harness, "plans"), { recursive: true });
  writeFileSync(path.join(harness, "plans", `${planId}.md`), planFrontMatter(planId, `# ${planId}\n`));
  const identity = { source: "local" as const, sessionId: `coordinator-${workflowId}`, role: "coordinator" as const, workflowId };
  const execution = executionContextFor(storeContext, identity);
  const created = await createExecutionWorkflow(execution, {
    entry: { id: workflowId, type, started_at: "2026-09-01T00:00:00.000Z", dir: `workflows/${workflowId}` },
    snapshot: {
      schema_version: 1, id: workflowId, type, status: "running", started_at: "2026-09-01T00:00:00.000Z",
      updated_at: "2026-09-01T00:00:00.000Z", phase: "phase-2-execute",
      plans: [{
        id: planId, title: planId, file: `${planId}.md`, status: rowDone ? "Done" : "InProgress",
        // The close's merge proof reads the checkout the row records.
        ...(planWorktree === undefined ? {} : { metadata: { worktree_path: planWorktree } }),
      },
      // see skills/mstar-iteration/references/pr-stack.md — the layer window is
      // read from these store rows, so a fixture that expects one reported must
      // store it.
      ...extraDonePlans.map((id) => ({ id, title: id, file: `${id}.md`, status: "Done" })),
      ],
      delivery_kind: "development",
      branch: type === "iteration" ? { base: "main", target: "main" } : { base: "main", source: "feature/test", target: "main" },
    } as unknown as WorkflowSnapshot,
    expected: initialized.token,
    operationId: `create-${workflowId}`,
  });
  return { harness, storeContext, planId, execution, workflowToken: created.data.workflows[0]!.workflowToken };
}

/** Inject inconsistent terminal histories only for the isolated negative gate fixtures. */
async function completeAndUnregister(
  context: { harnessDir: string },
  workflowId: string,
  planId: string,
  options: { delivery?: boolean; rowDone?: boolean; unregistered?: boolean } = {},
) {
  const store = await openStore(context, "write");
  try {
    store.db.exec("begin immediate");
    const row = store.db.prepare("select state_json from execution_workflows where workflow_id = ?").get(workflowId) as { state_json: string };
    const state = JSON.parse(row.state_json) as Record<string, unknown>;
    state.status = "completed";
    state.ended_at = "2026-09-02T00:00:00.000Z";
    state.updated_at = "2026-09-02T00:00:00.000Z";
    if (options.unregistered) delete state.delivery_kind;
    if (options.delivery) {
      state.delivery = {
        compound: { outcome: "updated" },
        pr: { repo: "fixture/repo", head: "feature/test", target: "main" },
        merge: { provider: "fixture", evidence: "merged" },
      };
    }
    store.db.prepare("update execution_workflows set state_json = ? where workflow_id = ?").run(JSON.stringify(state), workflowId);
    const plan = store.db.prepare("select state_json from execution_plans where workflow_id = ? and plan_id = ?").get(workflowId, planId) as { state_json: string };
    const planState = JSON.parse(plan.state_json) as Record<string, unknown>;
    planState.status = options.rowDone === false ? "InProgress" : "Done";
    store.db.prepare("update execution_plans set state_json = ? where workflow_id = ? and plan_id = ?")
      .run(JSON.stringify(planState), workflowId, planId);
    store.db.prepare("delete from execution_registry where workflow_id = ?").run(workflowId);
    store.db.exec("commit");
  } catch (error) {
    try { store.db.exec("rollback"); } catch {}
    throw error;
  } finally {
    store.close();
  }
}


  test("completed unregistered workflow remains addressable in execution history", async () => {
    const cwd = tempRoot();
    // The close proves the delivery merge from the plan's own checkout: a real
    // repository whose delivery branch is contained in the registered target.
    const checkout = deliveryCheckout(cwd);
    const { harness, execution, workflowToken } = await activeWorkflow(cwd, "wf-active-closed", true, checkout);
    const bound = await bindExecutionSession(execution, { workflowId: "wf-active-closed", expected: workflowToken, operationId: "bind-closed" });
    await mutateExecutionWorkflow(execution, {
      workflowId: "wf-active-closed", session: bound.data, operationId: "evidence-closed",
      operation: { kind: "delivery", delivery: { compound: { outcome: "updated" } } },
    });
    await mutateExecutionWorkflow(execution, {
      workflowId: "wf-active-closed", session: bound.data, operationId: "close-history",
      operation: { kind: "lifecycle", status: "completed", reason: "delivery complete" },
    });
    const result = await definition("iteration.gate").execute(
      { workflow: "wf-active-closed", phase: "6", harness } as never,
      context(cwd),
    );
    expect(result).toMatchObject({ status: "ok", data: { gate: { ok: true, violations: [] } } });
  });



  test("a completed plan header with no registered kind is accepted history, not a phase-6 blocker", async () => {
    const cwd = tempRoot();
    const { harness, storeContext, planId } = await activeWorkflow(cwd, "wf-terminal-unregistered");
    await completeAndUnregister(storeContext, "wf-terminal-unregistered", planId, { delivery: true, rowDone: true, unregistered: true });
    const result = await definition("iteration.gate").execute(
      { workflow: "wf-terminal-unregistered", phase: "6", harness } as never,
      context(cwd),
    );
    expect(result).toMatchObject({ status: "ok", data: { gate: { ok: true, violations: [] } } });
  });

  test("a completed plan without stored delivery evidence is read as state, not re-litigated", async () => {
    const cwd = tempRoot();
    const { harness, storeContext, planId } = await activeWorkflow(cwd, "wf-active-no-delivery");
    await completeAndUnregister(storeContext, "wf-active-no-delivery", planId, { rowDone: true });
    const result = await definition("iteration.gate").execute(
      { workflow: "wf-active-no-delivery", phase: "6", harness } as never,
      context(cwd),
    );
    // The close proved the merge before it wrote this state; the gate reads the
    // terminal facts and never demands evidence a cleanup can no longer supply.
    expect(result).toMatchObject({ status: "ok", data: { gate: { ok: true, violations: [] } } });
  });

  test("completed plan with a non-Done owned row is blocked", async () => {
    const cwd = tempRoot();
    const { harness, storeContext, planId } = await activeWorkflow(cwd, "wf-active-row-not-done");
    await completeAndUnregister(storeContext, "wf-active-row-not-done", planId, { delivery: true, rowDone: false });
    const result = await definition("iteration.gate").execute(
      { workflow: "wf-active-row-not-done", phase: "6", harness } as never,
      context(cwd),
    );
    expect(result.status).toBe("refused");
    if (result.status === "refused") {
      expect(result.details?.gate).toMatchObject({ violations: expect.arrayContaining([
        expect.objectContaining({ code: "PHASE6_PLAN_ROW_NOT_DONE" }),
      ]) });
    }
  });
  test("null workflow state is an invalid snapshot", async () => {
    const cwd = tempRoot();
    const { harness, storeContext } = await activeWorkflow(cwd, "wf-null-state");
    const store = await openStore(storeContext, "write");
    try {
      store.db.prepare("update execution_workflows set state_json = 'null' where workflow_id = ?").run("wf-null-state");
    } finally {
      store.close();
    }
    const result = await definition("iteration.gate").execute(
      { workflow: "wf-null-state", phase: "6", harness } as never,
      context(cwd),
    );
    expect(result.status).toBe("refused");
    if (result.status === "refused") {
      expect(result.details?.gate).toMatchObject({ violations: expect.arrayContaining([
        expect.objectContaining({ code: "PHASE6_INVALID_SNAPSHOT" }),
      ]) });
    }
  });

  test("registry identity mismatch fails root closed and still reports target registration", async () => {
    const cwd = tempRoot();
    const { harness, storeContext } = await activeWorkflow(cwd, "wf-registry-mismatch");
    const store = await openStore(storeContext, "write");
    try {
      store.db.prepare("update execution_registry set entry_json = ? where workflow_id = ?")
        .run(JSON.stringify({ id: "wf-other", type: "plan", started_at: "2026-09-01T00:00:00.000Z", dir: "workflows/wf-other" }), "wf-registry-mismatch");
    } finally {
      store.close();
    }
    const gate = await evaluatePostMergeCloseFromExecutionAuthority(storeContext, "wf-registry-mismatch");
    expect(gate.violations.map((entry) => entry.code)).toEqual(expect.arrayContaining([
      "PHASE6_INVALID_ROOT",
      "PHASE6_ROOT_ENTRY_PRESENT",
    ]));
  });

  test("non-active execution authority is refused by the evaluator", async () => {
    const cwd = tempRoot();
    const { storeContext } = await activeWorkflow(cwd, "wf-staged-authority");
    const store = await openStore(storeContext, "write");
    try {
      store.db.prepare("update execution_meta set authority_state = 'staged' where id = 1").run();
    } finally {
      store.close();
    }
    await expect(evaluatePostMergeCloseFromExecutionAuthority(storeContext, "wf-staged-authority"))
      .rejects.toMatchObject({ code: "execution.consumer-not-ready" });
  });

  test("non-six ACTIVE gate rejects workflow and plan row identity mismatches", async () => {
    for (const mismatch of ["workflow", "plan"] as const) {
      const cwd = tempRoot();
      const workflowId = `wf-${mismatch}-identity-mismatch`;
      const { harness, storeContext, planId } = await activeWorkflow(cwd, workflowId);
      const store = await openStore(storeContext, "write");
      try {
        if (mismatch === "workflow") {
          const row = store.db.prepare("select state_json from execution_workflows where workflow_id = ?").get(workflowId) as { state_json: string };
          const state = JSON.parse(row.state_json) as Record<string, unknown>;
          state.id = "wf-wrong-state-id";
          store.db.prepare("update execution_workflows set state_json = ? where workflow_id = ?").run(JSON.stringify(state), workflowId);
        } else {
          const row = store.db.prepare("select state_json from execution_plans where workflow_id = ? and plan_id = ?").get(workflowId, planId) as { state_json: string };
          const plan = JSON.parse(row.state_json) as Record<string, unknown>;
          plan.id = "plan-wrong-state-id";
          store.db.prepare("update execution_plans set state_json = ? where workflow_id = ? and plan_id = ?")
            .run(JSON.stringify(plan), workflowId, planId);
        }
      } finally {
        store.close();
      }
      const compass = path.join(cwd, "compass.md");
      writeFileSync(compass, `---
iteration_id: iter-${mismatch}-identity
start_date: "2026-09-01"
status: active
iteration_base_branch: main
target_branch: main
plans:
  - ${planId}
---
`);
      const result = await definition("iteration.gate").execute(
        { workflow: workflowId, compass, harness } as never,
        context(cwd),
      );
      expect(result).toMatchObject({ status: "refused", code: "coordination.check-refused", details: { underlyingCode: "execution.workflow-identity-mismatch" } });
    }
  });

  test("ACTIVE phase-six gate reads workflow and served root state", async () => {
    const cwd = tempRoot();
    const { harness } = await activeWorkflow(cwd, "wf-active-running");
    const result = await definition("iteration.gate").execute(
      { workflow: "wf-active-running", phase: "6", harness } as never,
      context(cwd),
    );
    expect(result.status).toBe("refused");
    if (result.status === "refused") {
      expect(result.details?.gate).toMatchObject({ violations: expect.arrayContaining([
        expect.objectContaining({ code: "PHASE6_NOT_TERMINAL" }),
        expect.objectContaining({ code: "PHASE6_ROOT_ENTRY_PRESENT" }),
      ]) });
    }
  });

  test("non-six ACTIVE compass gate evaluates Done plans and the compass close exit", async () => {
    const cwd = tempRoot();
    const { harness, storeContext, planId } = await activeWorkflow(cwd, "wf-active-done");
    const store = await openStore(storeContext, "write");
    try {
      const plan = store.db.prepare("select state_json from execution_plans where workflow_id = ? and plan_id = ?")
        .get("wf-active-done", planId) as { state_json: string };
      const planState = JSON.parse(plan.state_json) as Record<string, unknown>;
      planState.status = "Done";
      store.db.prepare("update execution_plans set state_json = ? where workflow_id = ? and plan_id = ?")
        .run(JSON.stringify(planState), "wf-active-done", planId);
      store.db.prepare(
        "insert into execution_workflows(workflow_id, revision, creator_session_id, state_json, created_at, updated_at) values (?, 1, null, 'null', ?, ?)",
      ).run("wf-unrelated-corrupt", "2026-09-02T00:00:00.000Z", "2026-09-02T00:00:00.000Z");
      store.db.prepare("insert into execution_registry(workflow_id, entry_json) values (?, ?)")
        .run("wf-unrelated-corrupt", JSON.stringify({
          id: "wf-unrelated-corrupt",
          type: "plan",
          started_at: "2026-09-02T00:00:00.000Z",
          dir: "workflows/wf-unrelated-corrupt",
        }));
    } finally {
      store.close();
    }
    const compass = path.join(cwd, "delivery-compass.md");
    writeFileSync(compass, `---
iteration_id: iter-active-done
start_date: "2026-09-01"
status: completed
iteration_base_branch: integration/test
target_branch: main
plans:
  - ${planId}
end_date: "2026-09-02"
---

## Plans

| plan_id | Name | Status | Notes |
|---|---|---|---|
| ${planId} | ${planId} title | Done | |

## PR stack

| # | Accountable plan | Repo / PR | Branch refs | Witnessed base -> head | Readiness | Merge evidence |
|---|---|---|---|---|---|---|
| s1 | ${planId} | o/r #6 | layer <- main | a -> b | landed | merged |
`);
    const result = await definition("iteration.gate").execute({
      workflow: "wf-active-done",
      compass,
      harness,
      deliveryHead: "integration/test",
      target: "main",
    } as never, context(cwd));
    expect(result).toMatchObject({ status: "ok", data: { transition: "phase-3-close", entry: { ok: true }, exit: { ok: true } } });
  });

  test("non-six ACTIVE compass gate requires registered plans to be Done", async () => {
    const cwd = tempRoot();
    const { harness } = await activeWorkflow(cwd, "wf-active-not-done");
    const compass = path.join(cwd, "delivery-compass.md");
    writeFileSync(compass, `---
iteration_id: iter-active-not-done
start_date: "2026-09-01"
status: active
iteration_base_branch: integration/test
target_branch: main
plans:
  - plan-wf-active-not-done
---
`);
    const result = await definition("iteration.gate").execute({
      workflow: "wf-active-not-done",
      compass,
      harness,
    } as never, context(cwd));
    expect(result).toMatchObject({
      status: "ok",
      data: { transition: "phase-2-execute", entry: { ok: false } },
    });
  });

  /** A compass whose `## Plans` table marks `donePlanId` Done. `stack: null`
   * omits the `## PR stack` section entirely (the aggregate-rollout shape).
   * see docs/adr/implemented/process/2026-11-27-iteration-layer-publication-lint.md */
  function layerCompass(file: string, input: {
    frontmatterPlans: readonly string[];
    tablePlans: ReadonlyArray<[string, string]>;
    stack: readonly string[] | null;
    closed?: boolean;
  }): void {
    writeFileSync(file, [
      "---",
      "iteration_id: iter-active-done",
      'start_date: "2026-09-01"',
      input.closed === true ? "status: completed" : "status: active",
      "iteration_base_branch: integration/test",
      "target_branch: main",
      "plans:",
      ...input.frontmatterPlans.map((id) => `  - ${id}`),
      ...(input.closed === true ? ['end_date: "2026-09-02"'] : []),
      "---",
      "",
      "## Plans",
      "",
      "| plan_id | Name | Status | Notes |",
      "|---|---|---|---|",
      ...input.tablePlans.map(([id, status]) => `| ${id} | ${id} title | ${status} | |`),
      "",
      ...(input.stack === null ? [] : [
        "## PR stack",
        "",
        "| # | Accountable plan | Repo / PR | Branch refs | Witnessed base -> head | Readiness | Merge evidence |",
        "|---|---|---|---|---|---|---|",
        ...input.stack,
        "",
      ]),
    ].join("\n"));
  }

  test("the phase-2 window reports a Done plan with no PR stack row without blocking execution", async () => {
    const cwd = tempRoot();
    const { harness, planId } = await activeWorkflow(cwd, "wf-layers-phase2", false, undefined, "iteration", ["p-earlier"]);
    const compass = path.join(cwd, "delivery-compass.md");
    layerCompass(compass, {
      frontmatterPlans: [planId],
      tablePlans: [[planId, "InProgress"], ["p-earlier", "Done"]],
      stack: [],
    });
    const result = await definition("iteration.gate").execute(
      { workflow: "wf-layers-phase2", compass, harness } as never,
      context(cwd),
    );
    expect(result).toMatchObject({ status: "ok", data: { transition: "phase-2-execute" } });
    if (result.status === "ok") {
      expect(result.data.entry).toMatchObject({
        ok: false,
        violations: expect.arrayContaining([expect.objectContaining({
          code: "lint.iteration.pr-stack-missing-row",
          message: expect.stringContaining('"p-earlier"'),
        })]),
      });
    }
  });

  test("the phase-3 window refuses on the same missing PR stack row", async () => {
    const cwd = tempRoot();
    const { harness, planId } = await activeWorkflow(cwd, "wf-layers-phase3", true, undefined, "iteration");
    const compass = path.join(cwd, "delivery-compass.md");
    layerCompass(compass, {
      frontmatterPlans: [planId],
      tablePlans: [[planId, "Done"]],
      stack: [],
      closed: true,
    });
    const result = await definition("iteration.gate").execute(
      { workflow: "wf-layers-phase3", compass, harness, deliveryHead: "integration/test", target: "main" } as never,
      context(cwd),
    );
    expect(result).toMatchObject({ status: "refused", code: "lint.iteration.pr-stack-missing-row" });
    if (result.status === "refused") {
      const gate = result.details?.gate as { violations: Array<{ code: string; message?: string }> };
      expect(gate.violations).toEqual(expect.arrayContaining([
        expect.objectContaining({ code: "lint.iteration.pr-stack-missing-row", message: expect.stringContaining(`"${planId}"`) }),
      ]));
    }
  });

  test("a compass with no PR stack section blocks the phase-3 window and names the Done plan", async () => {
    const cwd = tempRoot();
    const { harness, planId } = await activeWorkflow(cwd, "wf-layers-section-phase3", true, undefined, "iteration");
    const compass = path.join(cwd, "delivery-compass.md");
    layerCompass(compass, {
      frontmatterPlans: [planId],
      tablePlans: [[planId, "Done"]],
      stack: null,
      closed: true,
    });
    const result = await definition("iteration.gate").execute(
      { workflow: "wf-layers-section-phase3", compass, harness, deliveryHead: "integration/test", target: "main" } as never,
      context(cwd),
    );
    expect(result).toMatchObject({ status: "refused", code: "lint.iteration.pr-stack-missing-section" });
    if (result.status === "refused") {
      const gate = result.details?.gate as { violations: Array<{ code: string; message?: string }> };
      expect(gate.violations).toEqual(expect.arrayContaining([
        expect.objectContaining({ code: "lint.iteration.pr-stack-missing-section", message: expect.stringContaining(`"${planId}"`) }),
      ]));
    }
  });

  test("a compass with no PR stack section reports in the phase-2 window without blocking", async () => {
    const cwd = tempRoot();
    const { harness, planId } = await activeWorkflow(cwd, "wf-layers-section-phase2", false, undefined, "iteration", ["p-earlier"]);
    const compass = path.join(cwd, "delivery-compass.md");
    layerCompass(compass, {
      frontmatterPlans: [planId],
      tablePlans: [[planId, "InProgress"], ["p-earlier", "Done"]],
      stack: null,
    });
    const result = await definition("iteration.gate").execute(
      { workflow: "wf-layers-section-phase2", compass, harness } as never,
      context(cwd),
    );
    expect(result).toMatchObject({ status: "ok", data: { transition: "phase-2-execute" } });
    if (result.status === "ok") {
      expect(result.data.entry).toMatchObject({
        ok: false,
        violations: expect.arrayContaining([expect.objectContaining({
          code: "lint.iteration.pr-stack-missing-section",
          message: expect.stringContaining('"p-earlier"'),
        })]),
      });
    }
  });

  test("a Plans table with an unreadable header refuses in the phase-2 window too", async () => {
    const cwd = tempRoot();
    const { harness, planId } = await activeWorkflow(cwd, "wf-layers-plans-header", false, undefined, "iteration");
    const compass = path.join(cwd, "delivery-compass.md");
    layerCompass(compass, {
      frontmatterPlans: [planId],
      tablePlans: [[planId, "InProgress"]],
      stack: null,
    });
    // A renamed status column states no Done plan at all, so the reminder has
    // nothing to read: that is unverifiable, not satisfied.
    // see docs/adr/implemented/process/2026-11-27-iteration-layer-publication-lint.md
    writeFileSync(compass, readFileSync(compass, "utf8").replace("| plan_id | Name | Status | Notes |", "| plan_id | Name | State | Notes |"));
    const result = await definition("iteration.gate").execute(
      { workflow: "wf-layers-plans-header", compass, harness } as never,
      context(cwd),
    );
    // The unfinished plan also reports PLAN_NOT_DONE, but the layer violation is
    // the actionable refusal: the obligation itself cannot be stated.
    // see docs/adr/implemented/process/2026-11-27-iteration-layer-publication-lint.md
    expect(result).toMatchObject({ status: "refused", code: "lint.iteration.plans-header-missing" });
    if (result.status === "refused") {
      const gate = result.details?.gate as { violations: Array<{ code: string; message?: string }> };
      expect(gate.violations).toEqual(expect.arrayContaining([
        expect.objectContaining({ code: "lint.iteration.plans-header-missing", message: expect.stringContaining('"Status"') }),
      ]));
    }
  });

  test("a standalone workflow reads no layer findings, so an unreadable Plans table still passes phase 2", async () => {
    const cwd = tempRoot();
    const { harness, planId } = await activeWorkflow(cwd, "wf-no-layers", false, undefined, "plan");
    const compass = path.join(cwd, "delivery-compass.md");
    layerCompass(compass, {
      frontmatterPlans: [planId],
      tablePlans: [[planId, "InProgress"]],
      stack: null,
    });
    writeFileSync(compass, readFileSync(compass, "utf8").replace("| plan_id | Name | Status | Notes |", "| plan_id | Name | State | Notes |"));
    const result = await definition("iteration.gate").execute(
      { workflow: "wf-no-layers", compass, harness } as never,
      context(cwd),
    );
    expect(result).toMatchObject({ status: "ok", data: { transition: "phase-2-execute" } });
    if (result.status === "ok") {
      expect(result.data.entry.violations.some((item) => item.code.startsWith("lint."))).toBe(false);
    }
  });

  test("a complete PR stack passes the phase-3 window", async () => {
    const cwd = tempRoot();
    const { harness, storeContext, planId } = await activeWorkflow(cwd, "wf-layers-complete", true, undefined, "iteration");
    const store = await openStore(storeContext, "write");
    try {
      store.db.prepare("update execution_workflows set state_json = json_set(state_json, '$.delivery.head_ref', ?) where workflow_id = ?")
        .run("iteration-stack/wf-layers-complete/s1", "wf-layers-complete");
    } finally {
      store.close();
    }
    const compass = path.join(cwd, "delivery-compass.md");
    layerCompass(compass, {
      frontmatterPlans: [planId],
      tablePlans: [[planId, "Done"]],
      stack: [`| s1 | ${planId} | o/r #6 | layer <- main | a -> b | landed | merged |`],
      closed: true,
    });
    const result = await definition("iteration.gate").execute(
      { workflow: "wf-layers-complete", compass, harness, deliveryHead: "iteration-stack/wf-layers-complete/s1", target: "main" } as never,
      context(cwd),
    );
    expect(result).toMatchObject({ status: "ok", data: { transition: "phase-3-close", entry: { ok: true }, exit: { ok: true } } });
  });

  test("a plan Done in the store but not in the compass still owes its Build cell", async () => {
    const cwd = tempRoot();
    const { harness, storeContext, planId } = await activeWorkflow(cwd, "wf-layers-lagging-build", true);
    // The build check reads the store's Done window: a lagging compass cell
    // would otherwise drop the last plan from its own layer's obligation.
    // see docs/adr/implemented/process/2026-11-27-iteration-layer-publication-lint.md
    const store = await openStore(storeContext, "write");
    try {
      const row = store.db.prepare("select state_json from execution_workflows where workflow_id = ?")
        .get("wf-layers-lagging-build") as { state_json: string };
      const state = JSON.parse(row.state_json) as Record<string, unknown>;
      state.type = "iteration";
      store.db.prepare("update execution_workflows set state_json = ? where workflow_id = ?")
        .run(JSON.stringify(state), "wf-layers-lagging-build");
    } finally {
      store.close();
    }
    const compass = path.join(cwd, "delivery-compass.md");
    writeFileSync(compass, [
      "---",
      "iteration_id: iter-lagging-build",
      'start_date: "2026-09-01"',
      "status: active",
      "iteration_base_branch: integration/test",
      "target_branch: main",
      "plans:",
      `  - ${planId}`,
      "---",
      "",
      "## Plans",
      "",
      "| plan_id | Name | Status | Notes |",
      "|---|---|---|---|",
      `| ${planId} | ${planId} title | InProgress | |`,
      "",
      "## PR stack",
      "",
      "| # | Accountable plan | Repo / PR | Build |",
      "|---|---|---|---|",
      `| s1 | ${planId} | o/r #6 | |`,
      "",
    ].join("\n"));
    const result = await definition("iteration.gate").execute(
      { workflow: "wf-layers-lagging-build", compass, harness } as never,
      context(cwd),
    );
    const entry = result.status === "ok"
      ? result.data.entry
      : (result.details?.gate as { entry: { violations: Array<{ code: string }> } }).entry;
    expect(entry.violations).toEqual(expect.arrayContaining([
      expect.objectContaining({ code: "lint.iteration.pr-stack-missing-build" }),
    ]));
  });

  test("a standalone workflow owes no PR stack row for its own Done plan", async () => {
    const cwd = tempRoot();
    const { harness, planId } = await activeWorkflow(cwd, "wf-layers-standalone", true);
    const compass = path.join(cwd, "delivery-compass.md");
    layerCompass(compass, { frontmatterPlans: [planId], tablePlans: [[planId, "Done"]], stack: null });
    const result = await definition("iteration.gate").execute(
      { workflow: "wf-layers-standalone", compass, harness, deliveryHead: "integration/test", target: "main" } as never,
      context(cwd),
    );
    const violations = result.status === "ok"
      ? result.data.entry.violations
      : (result.details?.gate as { violations: Array<{ code: string }> }).violations;
    expect(violations.map((violation) => violation.code).filter((code) => code.startsWith("lint.iteration."))).toEqual([]);
  });

describe("coordination checks command family", () => {

  test("the retired migrate verb refuses without touching the source tree", async () => {
    const cwd = tempRoot();
    const before = readdirSync(cwd);
    const result = await definition("migrate").execute({} as never, context(cwd));
    expect(result).toMatchObject({ status: "refused", exitCode: 1, code: "migrate.verb-retired" });
    expect(readdirSync(cwd)).toEqual(before);
  });

  test("phase-six gate reports blocking violations for an invalid workflow state", async () => {
    const cwd = tempRoot();
    // The ACTIVE authority is the only source (issue #428): an addressed
    // workflow whose stored state cannot be verified is `PHASE6_INVALID_SNAPSHOT`
    // rather than a verdict about a planted snapshot file.
    const { harness, storeContext } = await activeWorkflow(cwd, "wf-invalid");
    const store = await openStore(storeContext, "write");
    try {
      store.db.prepare("update execution_workflows set state_json = ? where workflow_id = ?")
        .run(JSON.stringify({ id: "wf-invalid", type: "iteration", status: "InProgress" }), "wf-invalid");
    } finally {
      store.close();
    }

    const result = await definition("iteration.gate").execute(
      { workflow: "wf-invalid", phase: "6", harness } as never,
      context(cwd),
    );
    expect(result.status).toBe("refused");
    expect(result.exitCode).toBe(1);
    if (result.status === "refused") expect(result.details?.gate).toMatchObject({ ok: false });
  });

  test("push cadence surfaces CI and review-wave blockers", async () => {
    const result = await definition("iteration.push-cadence").execute(
      { ciRunning: true, reviewWave: true } as never,
      context(tempRoot()),
    );
    expect(result).toMatchObject({ status: "refused", exitCode: 1 });
    if (result.status === "refused") expect(result.details?.violations).toHaveLength(2);
  });
  // Retired `lease.verify-integration` coverage was removed with the setup
  // verb; T13 covers surviving L1 lease facts through `worktree check`.
});
