/**
 * ACTIVE prepare control-checkout branch guard.
 *
 * The Prepare workflow amendment and the file-route coordinator-call families
 * are retired and their cases are gone. What survives from the original file is
 * the ACTIVE route's own branch guard: `prepareExecutionPlan` on a DB workflow
 * must name the workflow's real working branch, never a protected control branch
 * — refused for both delivery kinds, accepted for a feature branch, and
 * fail-closed when the control branch cannot be probed or the control checkout
 * is detached. The fixture creates a real ACTIVE execution workflow and binds
 * its coordinator through `bindExecutionSession`.
 */
import { afterEach, describe, expect, test } from "bun:test";
import { chmodSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { prepareExecutionPlan } from "../src/application/execution-coordination.js";
import {
  bindExecutionSession,
  createExecutionWorkflow,
  readExecutionState,
  type ExecutionCaller,
  type ExecutionContext,
} from "../src/domains/run/execution-store.js";
import { ensureCollaborationAuthority } from "../src/domains/collaboration/collaboration-authority.js";
import { initializeStore, type StoreContext } from "../src/kernel/sqlite-runtime.js";
import type { WorkflowSnapshot } from "../src/domains/run/workflow.js";
import {
  FIXTURE_COORDINATOR_ID,
  PLAN_ID,
  WORKFLOW_ID,
  afterEachCleanup,
  git,
  makeFixture,
  type Fixture,
} from "./support/coordination-fixtures.js";

afterEach(() => afterEachCleanup());

/**
 * An ACTIVE execution workflow over the fixture harness: the fixture's live
 * file-route seeds (`status.json`, `workflows/`) are removed so the store is a
 * genuinely empty execution workspace, then `store init` activates the
 * authority, the plan is registered, the workflow is created and its
 * coordinator bound.
 */
async function dbPrepareFixture(deliveryKind: "development" | "verification/report-only" = "development", planStatus: "Todo" | "Done" = "Todo") {
  const fixture: Fixture = makeFixture();
  const context: StoreContext = { harnessDir: fixture.harness };
  rmSync(join(fixture.harness, "status.json"), { force: true });
  rmSync(join(fixture.harness, "workflows"), { recursive: true, force: true });
  (await initializeStore(context)).close();
  await ensureCollaborationAuthority(context);
  const caller: ExecutionCaller = { sessionId: FIXTURE_COORDINATOR_ID, role: "coordinator", workflowId: WORKFLOW_ID };
  const domain: ExecutionContext = { harnessDir: context.harnessDir, caller };
  const snapshot: WorkflowSnapshot = {
    schema_version: 1,
    id: WORKFLOW_ID,
    type: "plan",
    status: "running",
    started_at: "2026-01-01T00:00:00.000Z",
    updated_at: "2026-01-01T00:00:00.000Z",
    delivery_kind: deliveryKind,
    ...(deliveryKind === "verification/report-only" ? { completion_policy: "report" } : {}),
    plans: [{ id: PLAN_ID, title: PLAN_ID, file: `plans/${PLAN_ID}.md`, status: planStatus }],
  };
  const created = await createExecutionWorkflow(domain, {
    entry: { id: WORKFLOW_ID, type: "plan", started_at: "2026-01-01T00:00:00.000Z", dir: `workflows/${WORKFLOW_ID}` },
    snapshot,
    expected: (await readExecutionState(context)).token,
    operationId: "create-prepare-guard-workflow",
  });
  const bound = await bindExecutionSession(domain, {
    workflowId: WORKFLOW_ID,
    expected: created.data.workflows[0]!.workflowToken,
    operationId: "bind-prepare-guard-coordinator",
  });
  const tokenOf = async () => (await readExecutionState(context)).data.workflows[0]!.planTokens[PLAN_ID]!;
  const state = await readExecutionState(context);
  return { fixture, domain, session: bound.data, token: state.data.workflows[0]!.planTokens[PLAN_ID]!, tokenOf };
}

describe("prepare control checkout branch guard", () => {
  for (const deliveryKind of ["development", "verification/report-only"] as const) {
    test(`refuses the control branch for ${deliveryKind}`, async () => {
      const { domain, session, token } = await dbPrepareFixture(deliveryKind);
      await expect(
        prepareExecutionPlan(domain, {
          operationId: "prepare-control-branch",
          session,
          expected: token,
          planId: PLAN_ID,
          operation: { kind: "prepare", config: { workingBranch: "main" } },
        }),
      ).rejects.toMatchObject({ code: "plan.prepare.working-branch-control" });
    });
  }

  test("continues to accept a feature branch", async () => {
    const { domain, session, token } = await dbPrepareFixture();
    await expect(
      prepareExecutionPlan(domain, {
        operationId: "prepare-feature-branch",
        session,
        expected: token,
        planId: PLAN_ID,
        operation: { kind: "prepare", config: { workingBranch: "feature/plan-a" } },
      }),
    ).resolves.toMatchObject({ data: { coordination: { prepared: { qa_gate: "pm-acceptance" } } } });
  });

  test("fails closed when the control branch cannot be probed", async () => {
    const { domain, session, token } = await dbPrepareFixture();
    const shim = mkdtempSync(join(tmpdir(), "prepare-no-git-"));
    const fakeGit = join(shim, "git");
    writeFileSync(fakeGit, "#!/bin/sh\nexit 1\n");
    chmodSync(fakeGit, 0o755);
    const priorPath = process.env.PATH;
    try {
      process.env.PATH = shim;
      await expect(
        prepareExecutionPlan(domain, {
          operationId: "prepare-unresolved-control-branch",
          session,
          expected: token,
          planId: PLAN_ID,
          operation: { kind: "prepare", config: { workingBranch: "feature/plan-a" } },
        }),
      ).rejects.toMatchObject({ code: "plan.prepare.control-branch-unresolved" });
    } finally {
      if (priorPath === undefined) delete process.env.PATH;
      else process.env.PATH = priorPath;
      rmSync(shim, { recursive: true, force: true });
    }
  });

  test("fails closed for a detached control checkout", async () => {
    const { fixture, domain, session, token } = await dbPrepareFixture();
    git(["checkout", "--detach", "HEAD"], fixture.root);
    await expect(
      prepareExecutionPlan(domain, {
        operationId: "prepare-detached-control-branch",
        session,
        expected: token,
        planId: PLAN_ID,
        operation: { kind: "prepare", config: { workingBranch: "feature/plan-a" } },
      }),
    ).rejects.toMatchObject({ code: "plan.prepare.control-branch-unresolved" });
  });
});

/**
 * see packages/engine/src/application/execution-coordination.ts (protectionEdit) — the cleanup keep-claim is
 * revisable on its own: `--protect-worktree-path` and `--unprotect-worktree-path` write one membership of the row's
 * `metadata.cleanup_protective_worktree_paths` and nothing else. This is the supported clear path `mstar worktree
 * cleanup` names when it retains a checkout, so it must stay available exactly where the retention happens — on a
 * `Done` row — and must not rewrite the prepared block or the scope metadata.
 */
describe("prepare cleanup keep-claim edit", () => {
  const PROTECTED = join(realpathSync(tmpdir()), "prepare-protected-checkout");

  function viewOf(receipt: Awaited<ReturnType<typeof prepareExecutionPlan>>) {
    const view = receipt.data as unknown as {
      plan: { metadata?: Record<string, unknown>; status?: string };
      coordination?: Record<string, unknown>;
    };
    return view;
  }

  test("a Done row admits its own keep-claim edit, leaving the prepared block and scope untouched", async () => {
    const { domain, session, token } = await dbPrepareFixture("development", "Done");
    const applied = await prepareExecutionPlan(domain, {
      operationId: "prepare-protect-path",
      session,
      expected: token,
      planId: PLAN_ID,
      operation: { kind: "prepare", config: { protectWorktreePath: PROTECTED } },
    });
    expect(applied.recovery.outcome).toBe("applied");
    const view = viewOf(applied);
    expect(view.plan.metadata?.cleanup_protective_worktree_paths).toEqual([PROTECTED]);
    expect(view.plan.metadata?.worktree_path).toBeUndefined();
    expect(view.plan.metadata?.working_branch).toBeUndefined();
    expect(view.coordination?.prepared).toBeUndefined();
  });

  test("a clear removes the membership and empties the key, and repeating it is already-satisfied", async () => {
    const { domain, session, tokenOf } = await dbPrepareFixture("development", "Done");
    await prepareExecutionPlan(domain, {
      operationId: "prepare-protect-then-clear-add",
      session,
      expected: await tokenOf(),
      planId: PLAN_ID,
      operation: { kind: "prepare", config: { protectWorktreePath: PROTECTED } },
    });
    const cleared = await prepareExecutionPlan(domain, {
      operationId: "prepare-protect-then-clear",
      session,
      expected: await tokenOf(),
      planId: PLAN_ID,
      operation: { kind: "prepare", config: { unprotectWorktreePath: PROTECTED } },
    });
    expect(cleared.recovery.outcome).toBe("applied");
    const view = viewOf(cleared);
    expect("cleanup_protective_worktree_paths" in (view.plan.metadata ?? {})).toBe(false);
    // see packages/engine/src/application/execution-coordination.ts (protectivePathAlreadySatisfied) — clearing an
    // absent claim is the state the caller asked for, so a retry neither writes nor advances the row.
    const repeat = await prepareExecutionPlan(domain, {
      operationId: "prepare-protect-then-clear-again",
      session,
      expected: await tokenOf(),
      planId: PLAN_ID,
      operation: { kind: "prepare", config: { unprotectWorktreePath: PROTECTED } },
    });
    expect(repeat.recovery.outcome).toBe("already-satisfied");
    expect("cleanup_protective_worktree_paths" in (viewOf(repeat).plan.metadata ?? {})).toBe(false);
  });

  test("the edit is one membership change per call, and it never travels with the configuration members", async () => {
    const { domain, session, token } = await dbPrepareFixture();
    const both = prepareExecutionPlan(domain, {
      operationId: "prepare-protect-both",
      session,
      expected: token,
      planId: PLAN_ID,
      operation: { kind: "prepare", config: { protectWorktreePath: PROTECTED, unprotectWorktreePath: PROTECTED } },
    });
    await expect(both).rejects.toMatchObject({ code: "coordination.invalid-input" });
    const mixed = prepareExecutionPlan(domain, {
      operationId: "prepare-protect-mixed",
      session,
      expected: token,
      planId: PLAN_ID,
      operation: { kind: "prepare", config: { protectWorktreePath: PROTECTED, workingBranch: "feature/plan-a" } },
    });
    await expect(mixed).rejects.toMatchObject({
      code: "coordination.invalid-input",
      message: expect.stringContaining("--working-branch"),
    });
    const relative = prepareExecutionPlan(domain, {
      operationId: "prepare-protect-relative",
      session,
      expected: token,
      planId: PLAN_ID,
      operation: { kind: "prepare", config: { protectWorktreePath: "relative/checkout" } },
    });
    await expect(relative).rejects.toMatchObject({
      code: "coordination.invalid-input",
      message: expect.stringContaining("--protect-worktree-path"),
    });
  });

  test("repeating one keep-claim is already-satisfied and never records a second membership", async () => {
    const { domain, session, tokenOf } = await dbPrepareFixture("development", "Done");
    const applied = await prepareExecutionPlan(domain, {
      operationId: "prepare-protect-twice-first",
      session,
      expected: await tokenOf(),
      planId: PLAN_ID,
      operation: { kind: "prepare", config: { protectWorktreePath: PROTECTED } },
    });
    expect(applied.recovery.outcome).toBe("applied");
    const repeat = await prepareExecutionPlan(domain, {
      operationId: "prepare-protect-twice-second",
      session,
      expected: await tokenOf(),
      planId: PLAN_ID,
      operation: { kind: "prepare", config: { protectWorktreePath: PROTECTED } },
    });
    expect(repeat.recovery.outcome).toBe("already-satisfied");
    expect(viewOf(repeat).plan.metadata?.cleanup_protective_worktree_paths).toEqual([PROTECTED]);
  });

  test("a Done row refuses the ordinary configuration edit while the same row still takes its keep-claim edit", async () => {
    const { domain, session, token } = await dbPrepareFixture("development", "Done");
    const config = prepareExecutionPlan(domain, {
      operationId: "prepare-done-config",
      session,
      expected: token,
      planId: PLAN_ID,
      operation: { kind: "prepare", config: { workingBranch: "feature/plan-a" } },
    });
    await expect(config).rejects.toMatchObject({ code: "coordination.prepare-status" });
    // see packages/engine/src/application/execution-coordination.ts (protectionEdit) — the membership edit is the one
    // prepare a completed row keeps, because it is the recovery `mstar worktree cleanup` names for a retained checkout.
    const admission = await prepareExecutionPlan(domain, {
      operationId: "prepare-done-protect",
      session,
      expected: token,
      planId: PLAN_ID,
      operation: { kind: "prepare", config: { protectWorktreePath: PROTECTED } },
    });
    expect(admission.recovery.outcome).toBe("applied");
    expect(viewOf(admission).plan.metadata?.cleanup_protective_worktree_paths).toEqual([PROTECTED]);
    expect(viewOf(admission).plan.status).toBe("Done");
  });
});
