import { afterAll, describe, expect, test } from "bun:test";
import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { registerShippedExecution } from "../src/execution-registration.js";
import { readExecutionState, type ExecutionContext } from "../src/execution-store.js";
import { ensureCollaborationAuthority } from "../src/store-activation.js";
import { initializeStore, type StoreContext } from "../src/store-db.js";
import { planFrontMatter } from "../src/plan-frontmatter.test-support.js";

const root = mkdtempSync(join(tmpdir(), "mstar-coordinator-registration-"));

async function fixture(name: string): Promise<{ harnessDir: string; context: StoreContext; planId: string; execution: ExecutionContext }> {
  const harnessDir = mkdtempSync(join(root, name));
  mkdirSync(join(harnessDir, ".mstar"), { recursive: true });
  execFileSync("git", ["init", "-q"], { cwd: harnessDir, stdio: ["ignore", "ignore", "ignore"] });
  writeFileSync(
    join(harnessDir, ".mstarc"),
    `[collaboration]\nmode=local\nrepo_id=fixture-${harnessDir.toLowerCase().replace(/[^a-z0-9._-]+/g, "-").slice(-110)}\n`,
  );
  const context: StoreContext = { harnessDir };
  (await initializeStore(context)).close();
  await ensureCollaborationAuthority(context);
  const planId = "fixture-plan";
  mkdirSync(join(harnessDir, "plans"), { recursive: true });
  writeFileSync(join(harnessDir, "plans", `${planId}.md`), planFrontMatter(planId, "# Fixture plan\n"));
  return {
    harnessDir,
    context,
    planId,
    execution: {
      harnessDir,
      caller: { sessionId: "session-fixture", role: "coordinator", workflowId: "wf-coordinator" },
    },
  };
}

/**
 * The registration input the single ACTIVE seam accepts: the workflow identity,
 * not the retired journaled FILE-form request. `registerShippedExecution`
 * derives the root creation token internally and commits through
 * `commitExecutionRegistration`, so the fixture no longer plants a
 * status.json/snapshot write.
 */
function workflowInput(harnessDir: string, planId: string) {
  return {
    kind: "plan" as const,
    workflowId: "wf-coordinator",
    options: {
      harnessDir,
      plan: { id: planId, title: "Fixture plan", file: `plans/${planId}.md` },
      deliveryKind: "development" as const,
      branchWork: "feature/fixture",
      branchTarget: "main",
      project: "harness",
      startedAt: "2026-09-18T00:00:00.000Z",
    },
  };
}

describe("coordinator-bound execution registration (ACTIVE seam)", () => {
  test("commits the registration through the single ACTIVE transaction", async () => {
    const { harnessDir, context, planId, execution } = await fixture("commit-");
    const expected = (await readExecutionState(context)).token;
    const receipt = await registerShippedExecution(execution, {
      actor: "project-manager",
      workflow: workflowInput(harnessDir, planId),
      operationId: "op-coordinator",
      expected,
    });

    expect(receipt).toEqual({ operationId: "op-coordinator", workflowId: "wf-coordinator" });
    // The committed registration is readable from the ACTIVE authority, and the
    // root token advanced past the one the registration presented.
    const state = await readExecutionState(context);
    expect(state.data.workflows.map((entry) => entry.state.id)).toEqual(["wf-coordinator"]);
    expect(state.token).not.toEqual(expected);
    // The retired file registration route wrote status.json / snapshot.json:
    // neither exists after a DB-only registration.
    expect(existsSync(join(harnessDir, "status.json"))).toBe(false);
    expect(existsSync(join(harnessDir, "workflows", "wf-coordinator"))).toBe(false);
  });

  test("replays the same operation idempotently after ordinary progress", async () => {
    const { harnessDir, context, planId, execution } = await fixture("progress-");
    const expected = (await readExecutionState(context)).token;
    const input = {
      actor: "project-manager",
      workflow: workflowInput(harnessDir, planId),
      operationId: "op-coordinator-progress",
      expected,
    };
    await registerShippedExecution(execution, input);

    // A second identical request replays through `readOperationReplay` instead
    // of committing twice — even though `expected` is now the token its own
    // first attempt already advanced past.
    await expect(registerShippedExecution(execution, input)).resolves.toEqual({
      operationId: "op-coordinator-progress",
      workflowId: "wf-coordinator",
    });
    const state = await readExecutionState(context);
    expect(state.data.workflows).toHaveLength(1);
  });
});

afterAll(() => { rmSync(root, { recursive: true, force: true }); });
