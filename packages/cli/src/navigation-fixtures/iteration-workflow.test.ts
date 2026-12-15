/**
 * Iteration/workflow (group A) navigation fixture matrix.
 * see docs/specs/architecture/agent-navigation.md
 *
 * Every GROUP_IDS command proves its ok and refused outcomes through the real
 * command layer; every emitted next[] is executed through the built CLI, and
 * every terminal outcome names caller-decides with no recovery argv.
 */
import { expect, test } from "bun:test";
import { execFileSync } from "node:child_process";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { getCommandDefinitions } from "@mstar-harness/commands";
import type { CommandEnvelope } from "../../../commands/src/types.js";
import { openStore } from "@mstar-harness/engine/kernel";
import { createExecutionWorkflow, executionContextFor, readExecutionAuthority } from "@mstar-harness/engine/workflow";
import { envelope, fillHoles, runCli } from "../../test/support/fixture-navigation.js";
import { defineGroupMatrix } from "../../test/support/navigation-group-matrix.js";
import {
  PROBES as CORE_PROBES,
  boundWorkflow,
  regDev,
  run,
  type Fixture,
  type Probe,
} from "../../test/support/fixture-matrix.js";

export const GROUP_IDS = [
  "iteration.run",
  "iteration.status",
  "iteration.next",
  "workflow.evidence",
  "workflow.delivery-anchors",
  "workflow.delivery-snapshot",
  "workflow.compass-ref",
  "worktree.register",
  "workflow-note.append",
] as const;

type Result = CommandEnvelope;

function recordOf(value: unknown): Record<string, unknown> | undefined {
  return value !== null && typeof value === "object" && !Array.isArray(value) ? { ...value } : undefined;
}

function messageOf(result: CommandEnvelope): string {
  return "message" in result ? result.message : "";
}

function dataOf(result: CommandEnvelope): Record<string, unknown> {
  const data = "data" in result ? recordOf(result.data) : undefined;
  if (data === undefined) throw new Error(`${result.code}: envelope has no data object`);
  return data;
}

async function okRun(pending: Promise<Result>): Promise<Result> {
  const result = await pending;
  if (result.status !== "ok") throw new Error(`fixture setup expected ok, got ${result.status} ${result.code}: ${messageOf(result)}`);
  return result;
}

function terminal(result: Result, status: "ok" | "refused", facts?: (result: Result) => void): Result {
  if (result.status !== status) throw new Error(`expected ${status}, got ${result.status} (${result.code}): ${messageOf(result)}`);
  if (result.next !== undefined) throw new Error(`${result.code}: terminal proof unexpectedly emitted next[]`);
  const navigation = recordOf(result.details?.navigation);
  if (navigation?.reason !== "caller-decides" || typeof navigation.detail !== "string" || navigation.detail.trim() === "") {
    throw new Error(`${result.code}: missing caller-decides terminal navigation`);
  }
  facts?.(result);
  return result;
}

function compassText(iterationId: string, planId: string): string {
  return [
    "---",
    `iteration_id: ${iterationId}`,
    "start_date: 2026-12-14",
    "status: active",
    "iteration_base_branch: main",
    "target_branch: main",
    `plans: [${planId}]`,
    "pr_merge_policy: reviewed-auto",
    "---",
    "",
    `# ${iterationId}`,
    "",
    "## Plans",
    "",
    "| plan_id | Name | Status | Notes |",
    "|---|---|---|---|",
    `| ${planId} | Plan | Todo | |`,
    "",
  ].join("\n");
}

function writeCompass(f: Fixture, iterationId: string): string {
  const dir = join(f.harness, "iterations", iterationId);
  mkdirSync(dir, { recursive: true });
  const compass = join(dir, "delivery-compass.md");
  writeFileSync(compass, compassText(iterationId, f.planId));
  return compass;
}

function writeEvidenceFile(f: Fixture, name = "evidence.json"): string {
  const file = join(f.scratch, name);
  writeFileSync(file, JSON.stringify({ compound: { outcome: "created" } }));
  return file;
}

function wireOf(registered: Result): string {
  const binding = recordOf(dataOf(registered).binding);
  return "exec-session-v1:" + Buffer.from(JSON.stringify(binding?.data), "utf8").toString("base64url");
}

async function bindIteration(f: Fixture, iterationId: string): Promise<void> {
  await okRun(run(f, "workflow.resume", {
    workflow: iterationId, operation: `op-bind-${iterationId}`, harness: f.harness,
  }, { sessionId: "walk-holder" }));
}

async function registerIteration(f: Fixture, iterationId = "iter-a"): Promise<string> {
  const compass = writeCompass(f, iterationId);
  await okRun(run(f, "iteration.run", {
    compass, operation: `op-register-${iterationId}`, harness: f.harness,
  }, { sessionId: "walk-holder" }));
  await bindIteration(f, iterationId);
  return compass;
}

function expectEmittedNextOk(f: Fixture, result: CommandEnvelope): void {
  for (const argv of result.next ?? []) {
    const filled = fillHoles(argv, f);
    const executed = envelope(runCli(filled, f.root, "walk-holder").stdout);
    expect(executed.status, `${filled.join(" ")} -> ${executed.code}: ${executed.message}`).toBe("ok");
  }
}

/** see docs/specs/architecture/agent-navigation.md — A closeable development plan workflow: its only row is Done on a merged plan checkout. */
async function deliveryPlanWorld(f: Fixture): Promise<{ workflow: string; planId: string }> {
  const workflow = f.planId;
  const planCheckout = join(f.scratch, "plan-checkout");
  execFileSync("git", ["worktree", "add", "-q", "-b", "feature/walk", planCheckout, "HEAD"], { cwd: f.root });
  writeFileSync(join(planCheckout, "delivery.txt"), "delivered\n");
  execFileSync("git", ["add", "-A"], { cwd: planCheckout });
  execFileSync("git", ["commit", "-q", "-m", "delivery work"], { cwd: planCheckout });
  execFileSync("git", ["merge", "-q", "--ff-only", "feature/walk"], { cwd: f.root });
  const storeContext = { harnessDir: f.harness };
  const initialized = await readExecutionAuthority(storeContext);
  const identity = { source: "local" as const, sessionId: "runtime-coordinator", workflowId: workflow, role: "coordinator" as const };
  await createExecutionWorkflow(executionContextFor(storeContext, identity), {
    entry: { id: workflow, type: "plan", status: "running", started_at: "2026-09-26T00:00:00Z", dir: `workflows/${workflow}` } as never,
    snapshot: {
      schema_version: 1, id: workflow, type: "plan", status: "running",
      started_at: "2026-09-26T00:00:00Z", updated_at: "2026-09-26T00:00:00Z",
      delivery_kind: "development",
      branch: { base: "main", work: "feature/walk", target: "main" },
      plans: [{
        id: f.planId, plan_id: f.planId, title: "Plan A", file: `plans/${f.planId}.md`, status: "Done",
        metadata: { project_id: "_default", worktree_path: planCheckout, working_branch: "feature/walk" },
      }],
    } as never,
    expected: initialized.token,
    operationId: `create-delivery-plan-${workflow}`,
  });
  await okRun(run(f, "workflow.resume", {
    workflow, operation: "bind-delivery-plan", harness: f.harness,
  }, { sessionId: "runtime-coordinator" }));
  return { workflow, planId: f.planId };
}

function planTokenOf(status: Result, planId: string): string {
  const authority = recordOf(dataOf(status).authority);
  const workflows = Array.isArray(authority?.workflows) ? authority.workflows : [];
  for (const entry of workflows) {
    const planTokens = recordOf(recordOf(entry)?.planTokens);
    const token = planTokens?.[planId];
    if (typeof token === "string" && token !== "") return token;
  }
  throw new Error(`fixture status read published no plan token for ${planId}`);
}

/** see docs/specs/architecture/agent-navigation.md — One snapshot repair world: an accepted floor s1, a later layer s2 on main and the delivery line. */
async function snapshotWorld(f: Fixture): Promise<{ workflow: string; headRef: string; headSha: string }> {
  const world = await boundWorkflow(f, { status: "Done" });
  const first = execFileSync("git", ["rev-parse", "HEAD"], { cwd: f.root, encoding: "utf8" }).trim();
  const layerRef = `iteration-stack/${world.workflow}/s2`;
  execFileSync("git", ["update-ref", `refs/heads/iteration-stack/${world.workflow}/s1`, first], { cwd: f.root });
  writeFileSync(join(f.root, "layer.txt"), "delivered layer\n");
  execFileSync("git", ["add", "-A"], { cwd: f.root });
  execFileSync("git", ["commit", "-q", "-m", "second layer"], { cwd: f.root });
  const second = execFileSync("git", ["rev-parse", "HEAD"], { cwd: f.root, encoding: "utf8" }).trim();
  execFileSync("git", ["update-ref", `refs/heads/${layerRef}`, second], { cwd: f.root });
  const store = await openStore({ harnessDir: f.harness }, "write");
  try {
    store.db.prepare(
      "update execution_workflows set state_json = json_set(state_json, '$.delivery_worktree_path', ?, '$.delivery', json(?)) where workflow_id = ?",
    ).run(f.root, JSON.stringify({
      head_ref: layerRef,
      head_sha: second,
      accepted_floor: { head_ref: `iteration-stack/${world.workflow}/s1`, head_sha: first },
    }), world.workflow);
  } finally {
    store.close();
  }
  return { workflow: world.workflow, headRef: layerRef, headSha: second };
}

export const PROBES: Record<string, Probe> = {
  "iteration.run": {
    ok: async (f) => {
      const registered = await okRun(run(f, "iteration.run", {
        compass: writeCompass(f, "iter-a"), operation: "op-iter-register", harness: f.harness,
      }, { sessionId: "walk-holder" }));
      await bindIteration(f, "iter-a");
      return registered;
    },
    refused: async (f) => {
      const dir = join(f.harness, "iterations");
      mkdirSync(dir, { recursive: true });
      const bad = join(dir, "bad-compass.md");
      writeFileSync(bad, compassText("iter-a", f.planId).replace("iteration_id: iter-a\n", ""));
      return terminal(await run(f, "iteration.run", {
        compass: bad, operation: "op-iter-bad", harness: f.harness,
      }, { sessionId: "walk-holder" }), "refused", (result) => {
        expect(result.code).toBe("iteration.run.invalid-compass");
        expect(messageOf(result)).toContain("declares no iteration_id");
        expect(result.details?.compass).toBe(bad);
      });
    },
  },
  "iteration.status": {
    ok: async (f) => {
      await registerIteration(f);
      return run(f, "iteration.status", { iteration: "iter-a", harness: f.harness });
    },
    refused: async (f) => terminal(await run(f, "iteration.status", {
      iteration: "missing", harness: f.harness,
    }), "refused", (result) => {
      expect(result.code).toBe("iteration.status.not-active");
      expect(result.details?.iteration).toBe("missing");
    }),
  },
  "iteration.next": {
    ok: async (f) => {
      await registerIteration(f);
      const result = await okRun(run(f, "iteration.next", { iteration: "iter-a", harness: f.harness }));
      expectEmittedNextOk(f, result);
      return result;
    },
    refused: async (f) => terminal(await run(f, "iteration.next", {
      iteration: "missing", harness: f.harness,
    }), "refused", (result) => {
      expect(result.code).toBe("iteration.next.not-active");
      expect(result.details?.iteration).toBe("missing");
    }),
  },
  "workflow.evidence": {
    ok: async (f) => {
      const world = await deliveryPlanWorld(f);
      return run(f, "workflow.evidence", {
        workflow: world.workflow, file: writeEvidenceFile(f), operation: "op-evidence", harness: f.harness,
      }, { sessionId: "runtime-coordinator" });
    },
    refused: async (f) => {
      const world = await deliveryPlanWorld(f);
      const status = await okRun(run(f, "status.validate", { harness: f.harness }));
      return terminal(await run(f, "workflow.evidence", {
        workflow: world.workflow, file: writeEvidenceFile(f), expect: planTokenOf(status, world.planId),
        operation: "op-evidence-wrong-kind", harness: f.harness,
      }, { sessionId: "runtime-coordinator" }), "refused", (result) => {
        expect(result.code).toBe("execution.token-kind");
        expect(messageOf(result)).toContain("plan token");
      });
    },
  },
  "workflow.delivery-anchors": {
    ok: async (f) => {
      const world = await snapshotWorld(f);
      return run(f, "workflow.delivery-anchors", {
        workflow: world.workflow, branchBase: "release/root", reason: "fixture anchor repair", harness: f.harness,
      }, { sessionId: "runtime-coordinator" });
    },
    refused: async (f) => {
      const world = await boundWorkflow(f);
      return terminal(await run(f, "workflow.delivery-anchors", {
        workflow: world.workflow, branchWork: "fix/wrong", reason: "fixture anchor repair", harness: f.harness,
      }, { sessionId: "runtime-coordinator" }), "refused", (result) => {
        expect(result.code).toBe("coordination.invalid-transition");
        expect(result.details?.type).toBe("iteration");
        expect(result.details?.refused_members).toEqual(["work"]);
      });
    },
  },
  "workflow.delivery-snapshot": {
    ok: async (f) => {
      const world = await snapshotWorld(f);
      return run(f, "workflow.delivery-snapshot", {
        workflow: world.workflow, headRef: world.headRef, headSha: world.headSha,
        reason: "fixture snapshot repair", harness: f.harness,
      }, { sessionId: "runtime-coordinator" });
    },
    refused: async (f) => {
      const world = await boundWorkflow(f, { status: "Done", type: "plan" });
      return terminal(await run(f, "workflow.delivery-snapshot", {
        workflow: world.workflow, headRef: `iteration-stack/${world.workflow}/s2`, headSha: "a".repeat(40),
        reason: "fixture snapshot repair", harness: f.harness,
      }, { sessionId: "runtime-coordinator" }), "refused", (result) => {
        expect(result.code).toBe("coordination.invalid-transition");
        expect(result.details?.type).toBe("plan");
      });
    },
  },
  "workflow.compass-ref": {
    ok: async (f) => {
      const world = await snapshotWorld(f);
      writeCompass(f, world.workflow);
      return run(f, "workflow.compass-ref", {
        workflow: world.workflow, compass: `iterations/${world.workflow}/delivery-compass.md`,
        reason: "fixture compass repair", harness: f.harness,
      }, { sessionId: "runtime-coordinator" });
    },
    refused: async (f) => {
      const world = await boundWorkflow(f);
      writeCompass(f, world.workflow);
      return terminal(await run(f, "workflow.compass-ref", {
        workflow: world.workflow, compass: `.mstar/iterations/${world.workflow}/delivery-compass.md`,
        reason: "fixture compass repair", harness: f.harness,
      }, { sessionId: "runtime-coordinator" }), "refused", (result) => {
        expect(result.code).toBe("coordination.invalid-input");
        expect(messageOf(result)).toContain(".mstar/.mstar/");
      });
    },
  },
  "worktree.register": {
    ok: async (f) => {
      await okRun(regDev(f));
      const checkout = join(f.scratch, "wt-delivery");
      execFileSync("git", ["worktree", "add", "-q", "--detach", checkout, "HEAD"], { cwd: f.root });
      return run(f, "worktree.register", {
        workflow: f.workflowId, path: checkout, delivery: true,
        reason: "fixture delivery checkout", harness: f.harness,
      }, { sessionId: "walk-holder" });
    },
    refused: async (f) => {
      await okRun(regDev(f));
      return terminal(await run(f, "worktree.register", {
        workflow: f.workflowId, path: f.root, purpose: "review",
        reason: "fixture operation checkout", harness: f.harness,
      }, { sessionId: "walk-holder" }), "refused", (result) => {
        expect(result.code).toBe("coordination.invalid-transition");
        expect(messageOf(result)).toContain("control checkout");
      });
    },
  },
  "workflow-note.append": {
    ok: async (f) => {
      const registered = await okRun(regDev(f));
      const result = await run(f, "workflow-note.append", {
        workflow: f.workflowId, sessionRef: wireOf(registered), id: "note-1", text: "fixture note", harness: f.harness,
      }, { sessionId: "walk-holder" });
      return terminal(result, "ok", (value) => {
        expect(value.code).toBe("workflow-note.append.ok");
        expect(dataOf(value).id).toBe("note-1");
      });
    },
    refused: async (f) => {
      const registered = await okRun(regDev(f));
      return terminal(await run(f, "workflow-note.append", {
        workflow: f.workflowId, sessionRef: wireOf(registered), id: "note-2", text: "fixture note", harness: f.harness,
      }, { sessionId: "other-session" }), "refused", (result) => {
        expect(result.code).toBe("execution.scope-mismatch");
        expect(messageOf(result)).toContain("does not match");
      });
    },
  },
};

defineGroupMatrix("iteration/workflow navigation fixtures", GROUP_IDS, PROBES);
test("group A family inventory matches live definitions without unproven additions", () => {
  const live = getCommandDefinitions();
  const liveIds = new Set(live.map((definition) => definition.id));
  for (const id of GROUP_IDS) expect(liveIds.has(id), `${id} remains live`).toBe(true);
  const proven = new Set<string>([...Object.keys(CORE_PROBES), ...GROUP_IDS]);
  const family = live
    .map((definition) => definition.id)
    .filter((id) => id.startsWith("iteration.") || id.startsWith("workflow-note."));
  expect(family.filter((id) => !proven.has(id))).toEqual([]);
});
