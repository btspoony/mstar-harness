/**
 * Engine iteration module — compass frontmatter schema, phase-transition
 * gate evaluation, push-cadence probe, iteration index obligations.
 *
 * Spec sources (each test cites the skill/reference section it enforces):
 * - Compass template + frontmatter fields (iteration_id / start_date /
 * status / iteration_base_branch / target_branch / plans; `end_date` only
 * at close): `skills/mstar-iteration/SKILL.md` §1.3 +
 * `skills/mstar-iteration/references/iteration-compass-template.md`
 * (Fields guide: `end_date` — No — Phase 3 §3.4 only; `status` values
 * `active` | `locked` | `completed`).
 * - Phase transition gates (all compass-registered plans `Done` → Phase 3
 * required; §3.5 exit checklist all `[x]` + frontmatter `completed` +
 * `end_date` → Phase 4): `skills/mstar-iteration/SKILL.md` Phase
 * transition gates table.
 * - §3.1 close entry checklist (checkable subset: plans all Done, compass
 * frontmatter complete — the residual item relocated to the project-layer
 * `findingsCleanupGate(register, planId)` in the v3 cutover; the workflow
 * snapshot carries no residuals): `skills/mstar-iteration/references/
 * phase-3-iteration-close.md` §3.1.
 * - §3.5 close exit checklist (checkable subset: frontmatter `status:
 * completed` + `end_date` present, current branch is
 * `spec_integration_branch`, PR base = `target_branch`):
 * `skills/mstar-iteration/references/phase-3-iteration-close.md` §3.5.
 * - Push cadence probe (never push while CI is queued/in_progress or an AI
 * review wave is running): `skills/mstar-iteration/SKILL.md` §2.6 +
 * `mstar-delivery/references/pr-delivery.md`「Push cadence」
 * (push gate 1 + 2).
 * - Phase 6 post-merge close local-state gate: the ACTIVE-authority form
 * (`evaluatePostMergeCloseFromExecutionAuthority`) is the only one (issue #428
 * retired the snapshot/status file arm); its coverage lives with the ACTIVE
 * execution suites.
 */
import { describe, expect, test } from "bun:test";
import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  PR_MERGE_POLICIES,
  evaluatePhaseGate,
  evaluatePostMergeCloseFromExecutionAuthority,
  parseCompassFrontmatterText,
  validateCompassFrontmatter,
  type CompassDoc,
} from "../src/domains/workflow/iteration.js";
import type { SnapshotDoc } from "../src/domains/workflow/iteration.js";
import { readDeclaredNodeFloor, readJson } from "../src/kernel/core.js";
import { ensureCollaborationAuthority } from "../src/application/store-activation.js";
import { initializeStore, openStore, type StoreContext } from "../src/kernel/store-db.js";
import {
  bindExecutionSession,
  createExecutionWorkflow,
  executionToken,
  readExecutionState,
  type ExecutionToken,
} from "../src/domains/workflow/execution-store.js";
import { executionContextFor } from "../src/domains/workflow/execution-session.js";
import { mutateExecutionWorkflow, recoverExecutionCoordinator } from "../src/application/execution-workflow.js";
import { ACTIVATION_PROTOCOL_VERSION, type ActivationAttestation } from "../src/application/store-activation.js";
import type { WorkflowSnapshot } from "../src/domains/workflow/workflow.js";

const REAL_STATUS_PATH = join(import.meta.dir, "fixtures", "status.real-shape.json");

function compass(overrides: Record<string, unknown> = {}): CompassDoc {
  return {
    iteration_id: "v9.9.9",
    start_date: "2026-08-08",
    status: "locked",
    iteration_base_branch: "main",
    target_branch: "main",
    plans: ["plan-a", "plan-b"],
    ...overrides,
  };
}

/** Minimal workflow snapshot doc (`workflows/<id>/snapshot.json`) with plan rows. */
function snapshotDoc(planStates: Record<string, string>): SnapshotDoc {
  return {
    schema_version: 1,
    id: "wf-1",
    type: "iteration",
    status: "running",
    started_at: "2026-08-19T08:00:00Z",
    updated_at: "2026-08-08",
    plans: Object.entries(planStates).map(([id, status]) => ({ id, status })),
  };
}

describe("validateCompassFrontmatter — compass schema (mstar-iteration §1.3 + iteration-compass-template.md Fields guide)", () => {
  test("valid minimal active compass passes (no plans, no end_date)", () => {
    const result = validateCompassFrontmatter({
      iteration_id: "v1.0",
      start_date: "2026-08-08",
      status: "active",
      iteration_base_branch: "main",
      target_branch: "main",
    });
    expect(result.ok).toBe(true);
    expect(result.violations).toEqual([]);
  });

  test("real v2.0.0 delivery-compass.md frontmatter shape (fixture) passes", () => {
    const fixture = readJson(join(import.meta.dir, "fixtures", "compass.real-frontmatter.json"));
    const result = validateCompassFrontmatter(fixture);
    expect(result.ok).toBe(true);
    expect(result.violations).toEqual([]);
  });

  test("missing or empty iteration_id fails", () => {
    const missing = validateCompassFrontmatter(compass({ iteration_id: undefined }));
    expect(missing.ok).toBe(false);
    expect(missing.violations.some((v) => v.message.includes("iteration_id"))).toBe(true);
    const empty = validateCompassFrontmatter(compass({ iteration_id: "" }));
    expect(empty.ok).toBe(false);
    expect(empty.violations.some((v) => v.message.includes("iteration_id"))).toBe(true);
  });

  test("start_date is optional and format-validated as YYYY-MM-DD when provided", () => {
    for (const bad of ["2026-08-8", "2026/08/08", "not-a-date", ""]) {
      const result = validateCompassFrontmatter(compass({ start_date: bad }));
      expect(result.ok).toBe(false);
      expect(result.violations.some((v) => v.message.includes("start_date"))).toBe(true);
    }
    expect(validateCompassFrontmatter(compass({ start_date: undefined })).ok).toBe(true);
  });

  test("status must be one of active | locked | completed", () => {
    for (const bad of ["in-progress", "Done", "active "]) {
      const result = validateCompassFrontmatter(compass({ status: bad }));
      expect(result.ok).toBe(false);
      expect(result.violations.some((v) => v.message.includes("status"))).toBe(true);
    }
    for (const good of ["active", "locked"]) {
      expect(validateCompassFrontmatter(compass({ status: good })).ok).toBe(true);
    }
 // `completed` is a legal status value; it also needs end_date (Phase 3 §3.4)
    expect(validateCompassFrontmatter(compass({ status: "completed", end_date: "2026-08-10" })).ok).toBe(true);
  });

  test("iteration_base_branch and target_branch are required non-empty", () => {
    const base = validateCompassFrontmatter(compass({ iteration_base_branch: "" }));
    expect(base.ok).toBe(false);
    expect(base.violations.some((v) => v.message.includes("iteration_base_branch"))).toBe(true);
    const target = validateCompassFrontmatter(compass({ target_branch: undefined }));
    expect(target.ok).toBe(false);
    expect(target.violations.some((v) => v.message.includes("target_branch"))).toBe(true);
  });

  test("pr_merge_policy is optional and must match PR_MERGE_POLICIES when provided", () => {
    expect(validateCompassFrontmatter(compass({ pr_merge_policy: undefined })).ok).toBe(true);
    for (const policy of PR_MERGE_POLICIES) {
      expect(validateCompassFrontmatter(compass({ pr_merge_policy: policy })).ok).toBe(true);
    }
    for (const bad of ["auto", "reviewed", "", 123]) {
      const result = validateCompassFrontmatter(compass({ pr_merge_policy: bad }));
      expect(result.ok).toBe(false);
      expect(result.violations.some((v) => v.message.includes("pr_merge_policy"))).toBe(true);
    }
  });

  test("plans is an optional array of non-empty strings", () => {
    expect(validateCompassFrontmatter(compass({ plans: undefined })).ok).toBe(true);
    expect(validateCompassFrontmatter(compass({ plans: [] })).ok).toBe(true);
    const notArray = validateCompassFrontmatter(compass({ plans: "plan-a" }));
    expect(notArray.ok).toBe(false);
    expect(notArray.violations.some((v) => v.message.includes("plans"))).toBe(true);
    const numericEntry = validateCompassFrontmatter(compass({ plans: ["plan-a", 42] }));
    expect(numericEntry.ok).toBe(false);
    expect(numericEntry.violations.some((v) => v.message.includes("plans"))).toBe(true);
    const emptyEntry = validateCompassFrontmatter(compass({ plans: ["plan-a", ""] }));
    expect(emptyEntry.ok).toBe(false);
    expect(emptyEntry.violations.some((v) => v.message.includes("plans"))).toBe(true);
  });

  test("end_date is optional across statuses and format-validated as YYYY-MM-DD when provided", () => {
    const missing = validateCompassFrontmatter(compass({ status: "completed" }));
    expect(missing.ok).toBe(true);
    expect(missing.violations).toEqual([]);
    const present = validateCompassFrontmatter(compass({ status: "completed", end_date: "2026-08-10" }));
    expect(present.ok).toBe(true);
    const malformed = validateCompassFrontmatter(compass({ status: "completed", end_date: "2026/08/10" }));
    expect(malformed.ok).toBe(false);
    expect(malformed.violations.some((v) => v.message.includes("end_date"))).toBe(true);
  });

  test("end_date is permitted while status is active or locked", () => {
    for (const status of ["active", "locked"]) {
      const result = validateCompassFrontmatter(compass({ status, end_date: "2026-08-10" }));
      expect(result.ok).toBe(true);
      expect(result.violations).toEqual([]);
    }
  });

  test("non-object documents fail; extra unknown fields are ignored", () => {
    for (const bad of [null, "v2.0.0", [1, 2]]) {
      const result = validateCompassFrontmatter(bad);
      expect(result.ok).toBe(false);
      expect(result.violations.length).toBeGreaterThan(0);
    }
    const extra = validateCompassFrontmatter(compass({ enforcement: "hard", custom_field: 1 }));
    expect(extra.ok).toBe(true);
  });
});

describe("evaluatePhaseGate — phase transitions on workflow snapshot input (mstar-iteration Phase transition gates table)", () => {
  test("all compass plans Todo → phase-2-execute, gate passes (continue executing)", () => {
    const result = evaluatePhaseGate(snapshotDoc({ "plan-a": "Todo", "plan-b": "Todo" }), compass());
    expect(result.allPlansDone).toBe(false);
    expect(result.transition).toBe("phase-2-execute");
    expect(result.ok).toBe(true);
    expect(result.violations).toEqual([]);
  });

  test("mixed Done/Todo → phase-2-execute", () => {
    const result = evaluatePhaseGate(snapshotDoc({ "plan-a": "Done", "plan-b": "InProgress" }), compass());
    expect(result.allPlansDone).toBe(false);
    expect(result.transition).toBe("phase-2-execute");
    expect(result.ok).toBe(true);
  });

  test("compass-registered plan missing from workflow plan rows is not Done (entry §3.1 item 1)", () => {
    const result = evaluatePhaseGate(snapshotDoc({ "plan-a": "Done" }), compass());
    expect(result.allPlansDone).toBe(false);
    expect(result.transition).toBe("phase-2-execute");
    const missing = result.entry.violations.find((v) => v.code === "PLAN_NOT_IN_STATUS" && v.message.includes("plan-b"));
    expect(missing).toBeDefined();
    expect(missing?.message).toContain("workflow plan rows");
    expect(missing?.message).not.toContain("snapshot plans[]");
    expect(missing?.fix).toContain("mstar iteration run --compass");
    expect(missing?.fix).not.toContain("snapshot.json");
  });

  test("plan rows are matched by their canonical id", () => {
    const doc: SnapshotDoc = {
      schema_version: 1,
      id: "wf-1",
      type: "iteration",
      status: "running",
      started_at: "2026-08-19T08:00:00Z",
      updated_at: "2026-08-08",
      plans: [
        { id: "plan-a", status: "Done" },
        { id: "plan-b", status: "Done" },
      ],
    };
    const result = evaluatePhaseGate(doc, compass());
    expect(result.allPlansDone).toBe(true);
    expect(result.entry.violations.some((v) => v.code === "PLAN_NOT_IN_STATUS")).toBe(false);
    expect(result.entry.violations.some((v) => v.code === "PLAN_NOT_DONE")).toBe(false);
    expect(result.transition).toBe("phase-3-close");
  });

  test("all plans Done + complete frontmatter → phase-3-close required, entry gate clean", () => {
    const result = evaluatePhaseGate(snapshotDoc({ "plan-a": "Done", "plan-b": "Done" }), compass());
    expect(result.allPlansDone).toBe(true);
    expect(result.transition).toBe("phase-3-close");
    expect(result.entry.ok).toBe(true);
 // exit still missing: frontmatter not completed yet
    expect(result.exit.ok).toBe(false);
    expect(result.ok).toBe(false);
  });

  test("incomplete compass frontmatter fails entry (entry §3.1 item 5 checkable subset)", () => {
    const result = evaluatePhaseGate(
      snapshotDoc({ "plan-a": "Done", "plan-b": "Done" }),
      compass({ target_branch: "" }),
    );
    expect(result.entry.ok).toBe(false);
    expect(result.entry.violations.some((v) => v.message.includes("target_branch"))).toBe(true);
  });

  test("compass frontmatter with no plans cannot verify the transition (COMPASS_NO_PLANS)", () => {
    const result = evaluatePhaseGate(snapshotDoc({}), compass({ plans: [] }));
    expect(result.allPlansDone).toBe(false);
    expect(result.transition).toBe("phase-2-execute");
    expect(result.entry.violations.some((v) => v.code === "COMPASS_NO_PLANS")).toBe(true);
  });

  test("exit checklist: frontmatter must be completed + end_date (exit §3.5 item 4)", () => {
    const result = evaluatePhaseGate(
      snapshotDoc({ "plan-a": "Done", "plan-b": "Done" }),
      compass({ status: "active" }),
    );
    expect(result.exit.violations.some((v) => v.code === "EXIT_STATUS_NOT_COMPLETED")).toBe(true);
    expect(result.exit.violations.some((v) => v.code === "EXIT_END_DATE_REQUIRED")).toBe(true);
  });

  test("exit checklist: PR base must equal compass target_branch, not an undocumented main (exit §3.5 item 6)", () => {
    const result = evaluatePhaseGate(
      snapshotDoc({ "plan-a": "Done", "plan-b": "Done" }),
      compass({ status: "completed", end_date: "2026-08-10", target_branch: "main" }),
      { prBaseBranch: "develop" },
    );
    expect(result.exit.violations.some((v) => v.code === "EXIT_PR_BASE_MISMATCH")).toBe(true);
 // documented main target: PR base main == target_branch main passes
    const okBase = evaluatePhaseGate(
      snapshotDoc({ "plan-a": "Done", "plan-b": "Done" }),
      compass({ status: "completed", end_date: "2026-08-10", target_branch: "main" }),
      { prBaseBranch: "main" },
    );
    expect(okBase.exit.violations.some((v) => v.code === "EXIT_PR_BASE_MISMATCH")).toBe(false);
  });

  test("missing git probe inputs make the exit PR-base check unverifiable", () => {
    const result = evaluatePhaseGate(
      snapshotDoc({ "plan-a": "Done", "plan-b": "Done" }),
      compass({ status: "completed", end_date: "2026-08-10" }),
    );
    expect(result.exit.violations.some((v) => v.code === "EXIT_PR_BASE_UNVERIFIABLE")).toBe(true);
  });

  test("entry + exit checkable subsets all green → phase-3-close with ok as the readiness signal", () => {
    const result = evaluatePhaseGate(
      { ...snapshotDoc({ "plan-a": "Done", "plan-b": "Done" }), delivery: { head_ref: "iteration-stack/wf-1/s2" } },
      compass({ status: "completed", end_date: "2026-08-10" }),
      {
        deliveryHeadRef: "iteration-stack/wf-1/s2",
        prBaseBranch: "main",
      },
    );
    // see skills/mstar-artifacts/references/plan-workflow-lifecycle-contract.md —
    // the close is the transition once every plan is Done; a green checklist adds no stage.
    expect(result.transition).toBe("phase-3-close");
    expect(result.ok).toBe(true);
    expect(result.violations).toEqual([]);
    expect(result.entry.ok).toBe(true);
    expect(result.exit.ok).toBe(true);
  });

  test("the close runs at the recorded delivery head ref, never beside it", () => {
    const doc = { ...snapshotDoc({ "plan-a": "Done", "plan-b": "Done" }), delivery: { head_ref: "iteration-stack/wf-1/s2" } };
    const closed = compass({ status: "completed", end_date: "2026-08-10" });
    const mismatch = evaluatePhaseGate(doc, closed, { deliveryHeadRef: "iteration-stack/wf-1/s1", prBaseBranch: "main" });
    expect(mismatch.exit.violations).toEqual(expect.arrayContaining([
      expect.objectContaining({ code: "EXIT_DELIVERY_HEAD_MISMATCH" }),
    ]));
    const unprobed = evaluatePhaseGate(doc, closed, { prBaseBranch: "main" });
    expect(unprobed.exit.violations).toEqual(expect.arrayContaining([
      expect.objectContaining({ code: "EXIT_DELIVERY_HEAD_UNVERIFIABLE" }),
    ]));
    const standalone = evaluatePhaseGate(
      { ...snapshotDoc({ "plan-a": "Done" }), type: "plan" },
      closed,
      { prBaseBranch: "main" },
    );
    expect(standalone.exit.violations.some((v) => v.code.startsWith("EXIT_DELIVERY_HEAD"))).toBe(false);
  });

  test("caller-owned entry findings join `entry` and stay non-blocking while a plan is unfinished", () => {
    const finding = { ok: false as const, severity: "medium" as const, code: "lint.iteration.pr-stack-missing-row", message: "no row" };
    const result = evaluatePhaseGate(snapshotDoc({ "plan-a": "Done", "plan-b": "InProgress" }), compass(), {
      entryFindings: { violations: [finding] },
    });
    expect(result.transition).toBe("phase-2-execute");
    expect(result.entry.violations.some((v) => v.code === finding.code)).toBe(true);
    expect(result.entry.ok).toBe(false);
    expect(result.violations).toEqual([]);
    expect(result.ok).toBe(true);
  });

  test("caller-owned entry findings block the phase-3 window through the engine verdict", () => {
    const finding = { ok: false as const, severity: "medium" as const, code: "lint.iteration.pr-stack-missing-row", message: "no row" };
    const doc = { ...snapshotDoc({ "plan-a": "Done", "plan-b": "Done" }), delivery: { head_ref: "iteration-stack/wf-1/s2" } };
    const closed = compass({ status: "completed", end_date: "2026-08-10" });
    const probes = { deliveryHeadRef: "iteration-stack/wf-1/s2", prBaseBranch: "main" };
    expect(evaluatePhaseGate(doc, closed, probes).ok).toBe(true);
    const result = evaluatePhaseGate(doc, closed, { ...probes, entryFindings: { violations: [finding] } });
    expect(result.transition).toBe("phase-3-close");
    expect(result.entry.ok).toBe(false);
    expect(result.exit.ok).toBe(true);
    expect(result.violations.map((v) => v.code)).toEqual([finding.code]);
    expect(result.ok).toBe(false);
  });

  test("unverifiable caller-owned entry findings block in every window", () => {
    const finding = { ok: false as const, severity: "medium" as const, code: "lint.iteration.plans-header-missing", message: "no Status column" };
    const result = evaluatePhaseGate(snapshotDoc({ "plan-a": "InProgress", "plan-b": "InProgress" }), compass(), {
      entryFindings: { violations: [finding], unverifiable: true },
    });
    expect(result.transition).toBe("phase-2-execute");
    expect(result.violations.some((v) => v.code === finding.code)).toBe(true);
    expect(result.ok).toBe(false);
  });

  test("no caller-owned entry findings keeps the gate verdict unchanged", () => {
    const without = evaluatePhaseGate(snapshotDoc({ "plan-a": "Done", "plan-b": "Done" }), compass());
    const empty = evaluatePhaseGate(snapshotDoc({ "plan-a": "Done", "plan-b": "Done" }), compass(), { entryFindings: { violations: [] } });
    expect(empty).toEqual(without);
  });

  test("compass frontmatter + status shape fixtures → phase-2-execute (registered slice plans not Done)", () => {
    const compassFixture = readJson(join(import.meta.dir, "fixtures", "compass.real-frontmatter.json"));
    const statusFixture = readJson(REAL_STATUS_PATH);
    const result = evaluatePhaseGate(statusFixture as SnapshotDoc, compassFixture as CompassDoc);
    expect(result.allPlansDone).toBe(false);
    expect(result.transition).toBe("phase-2-execute");
    const missing = result.entry.violations.filter((v) => v.code === "PLAN_NOT_IN_STATUS");
    expect(missing.length).toBe(4);
    expect(missing.every((v) => v.message.includes("20260808-slice"))).toBe(true);
 // slice1 IS in the real status shape, but still InProgress → not Done
    const notDone = result.entry.violations.find((v) => v.code === "PLAN_NOT_DONE");
    expect(notDone).toBeDefined();
    expect(notDone!.message).toContain("20260808-slice1-engine-foundation");
  });
});

/* ------------------------------------------------------------------------ *
 * Phase 6 post-merge close — a terminal workflow's held integration lease
 * ------------------------------------------------------------------------ */

/**
 * The gap this closes: the Phase-6 gate flags a terminal workflow whose
 * integration lease is still held, and the ONE route that clears it is the
 * public coordinator recovery release. Behavior only — the codes are asserted,
 * the rendered prose is not.
 */
describe("evaluatePostMergeCloseFromExecutionAuthority — a terminal workflow's held lease", () => {
  test("the gate reports the held lease, and the public recover release clears it", async () => {
    const root = mkdtempSync(join(tmpdir(), "mstar-phase6-lease-"));
    try {
      execFileSync("git", ["init", "-q"], { cwd: root, stdio: ["ignore", "ignore", "ignore"] });
      writeFileSync(
        join(root, ".mstarc"),
        `[collaboration]\nmode=local\nrepo_id=fixture-${root.toLowerCase().replace(/[^a-z0-9._-]+/g, "-").slice(-110)}\n`,
      );
      const harnessDir = join(root, ".mstar");
      mkdirSync(harnessDir, { recursive: true });
      const context: StoreContext = { harnessDir };
      (await initializeStore(context)).close();
      await ensureCollaborationAuthority(context);
      const workflowId = "wf-phase6-held-lease";
      const planId = "plan-phase6-held-lease";
      const holderId = "coordinator-phase6-holder";
      const operatorId = "coordinator-phase6-operator";
      const now = "2026-09-01T00:00:00.000Z";
      const identity = { source: "local" as const, sessionId: holderId, role: "coordinator" as const, workflowId };
      const execution = executionContextFor(context, identity);
      const created = await createExecutionWorkflow(execution, {
        entry: { id: workflowId, type: "plan", started_at: now, dir: `workflows/${workflowId}` },
        snapshot: {
          schema_version: 1, id: workflowId, type: "plan", status: "running", started_at: now, updated_at: now,
          phase: "phase-2-execute",
          plans: [{ id: planId, title: planId, file: `${planId}.md`, status: "InProgress" }],
          delivery_kind: "development",
          branch: { base: "main", work: "feature/test", target: "main" },
        } as unknown as WorkflowSnapshot,
        expected: (await readExecutionState(context)).token,
        operationId: "create-phase6",
      });
      const session = await bindExecutionSession(execution, {
        workflowId,
        expected: created.data.workflows[0]!.workflowToken,
        operationId: "bind-phase6",
      });
      await mutateExecutionWorkflow(execution, {
        operationId: "stop-phase6",
        session: session.data,
        expected: (await readExecutionState(context)).data.workflows[0]!.workflowToken,
        workflowId,
        operation: { kind: "lifecycle", status: "stopped", reason: "operator cancelled the lifecycle" },
      });

      // The held lease a crash or a foreign writer left behind: the close itself
      // never leaves one.
      const store = await openStore(context, "write");
      try {
        const meta = store.db.prepare("select authority_epoch from store_meta where id = 1").get() as { authority_epoch: number };
        store.db.prepare(
          "insert or replace into execution_integration_leases(workflow_id, revision, owner_epoch, lease_json) values (?, 1, ?, ?)",
        ).run(workflowId, meta.authority_epoch, JSON.stringify({
          holder: holderId, claimed_at: now, plan_id: planId,
          source_branch: "feature/test", target_branch: "main",
        }));
      } finally {
        store.close();
      }

      const held = await evaluatePostMergeCloseFromExecutionAuthority(context, workflowId);
      expect(held.violations.map((entry) => entry.code)).toContain("PHASE6_DANGLING_LEASE");
      expect(held.violations.find((entry) => entry.code === "PHASE6_DANGLING_LEASE")?.fix).toContain("--recover");

      const released = await recoverExecutionCoordinator(
        executionContextFor(context, { ...identity, sessionId: operatorId }),
        {
          expected: await workflowTokenOf(context, workflowId),
          operationId: "release-phase6",
          priorSessionId: holderId,
          reason: "the stopped holder's lease is released",
          attestation: stopAttestation(holderId),
        },
      );
      expect(released.replayed).toBe(false);

      const cleared = await evaluatePostMergeCloseFromExecutionAuthority(context, workflowId);
      expect(cleared.violations.map((entry) => entry.code)).not.toContain("PHASE6_DANGLING_LEASE");
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });
});

/** The workflow's current CAS token, built from the retained header's revision. */
async function workflowTokenOf(context: StoreContext, workflowId: string): Promise<ExecutionToken> {
  const store = await openStore(context, "read");
  try {
    const meta = store.db.prepare("select store_id, authority_epoch from store_meta where id = 1").get() as
      { store_id: string; authority_epoch: number };
    const row = store.db.prepare("select revision from execution_workflows where workflow_id = ?").get(workflowId) as
      { revision: number };
    return executionToken("workflow", meta.store_id, meta.authority_epoch, [workflowId], row.revision);
  } finally {
    store.close();
  }
}

/** A conforming installed-consumer attestation naming the given stopped session. */
function stopAttestation(stopped: string): ActivationAttestation {
  const floor = readDeclaredNodeFloor() ?? "0.0.0";
  return {
    version: ACTIVATION_PROTOCOL_VERSION,
    attestedAt: "2026-09-02T00:00:00.000Z",
    operator: { actor: "ops-engineer", authorizationRef: "phase 6 held-lease release decision" },
    consumers: [
      {
        entryId: "coordinator-omp",
        kind: "coordinator",
        entrypoint: "/opt/mstar/coordinator/dist/index.js",
        runtime: "node",
        runtimeVersion: `${Number.parseInt(floor.split(".")[0]!, 10) + 1}.0.0`,
        version: "0.0.0-synthetic",
        current: true,
        disposition: "reloaded",
      },
    ],
    stoppedSessions: [{ sessionId: stopped, host: "omp", state: "stopped" }],
  };
}

describe("parseCompassFrontmatterText — delegation to the shared parser keeps the compass scalar contract", () => {
  test("an unsupported indented scalar refuses with the file and the line", () => {
    const content = ["---", "iteration_id: v1", "  trailing-indent: yes", "---", ""].join("\n");
    expect(() => parseCompassFrontmatterText(content, "compass.md")).toThrow(/compass\.md.*trailing-indent/);
  });

  test("plans: [] and plans: [a, b] flow forms still parse", () => {
    const empty = parseCompassFrontmatterText(["---", "plans: []", "---", ""].join("\n"), "compass.md");
    expect(empty).toEqual({ plans: [] });
    const flow = parseCompassFrontmatterText(["---", "plans: [a, b]", "---", ""].join("\n"), "compass.md");
    expect(flow).toEqual({ plans: ["a", "b"] });
  });

  test("a multi-line plans: list still parses", () => {
    const content = ["---", "plans:", "  - plan-a", "  - plan-b", "---", ""].join("\n");
    expect(parseCompassFrontmatterText(content, "compass.md")).toEqual({ plans: ["plan-a", "plan-b"] });
  });

  test("compass scalars stay strings: true, numbers and null-like text never type", () => {
    const content = ["---", "flag: true", "count: 42", "end_date: null", "---", ""].join("\n");
    expect(parseCompassFrontmatterText(content, "compass.md")).toEqual({ flag: "true", count: "42", end_date: "null" });
  });

  test("a bare scalar value stays null", () => {
    const content = ["---", "target_branch:", "---", ""].join("\n");
    expect(parseCompassFrontmatterText(content, "compass.md")).toEqual({ target_branch: null });
  });

  test("a double-quoted scalar keeps its JSON-escape decode (roadmap export writes JSON.stringify)", () => {
    const content = ["---", "note: \"a\\nb\\\"c\"", "---", ""].join("\n");
    expect(parseCompassFrontmatterText(content, "compass.md")).toEqual({ note: "a\nb\"c" });
  });


  test("key:value without a space stays the scalar the old parser accepted", () => {
    const content = ["---", "target_branch:main", "---", ""].join("\n");
    expect(parseCompassFrontmatterText(content, "compass.md")).toEqual({ target_branch: "main" });
  });

  test("note: {} stays the string \"{}\" and >/anchor values stay plain strings", () => {
    const content = ["---", "note: {}", "folded: >", "anchored: &value", "---", ""].join("\n");
    expect(parseCompassFrontmatterText(content, "compass.md")).toEqual({
      note: "{}",
      folded: ">",
      anchored: "&value",
    });
  });

  test("block-list items with YAML structural prefixes stay plain strings (F5 regression)", () => {
    const content = ["---", "plans:", "  - &value", "  - *x", "  - !x", "  - {a}", "  - [a]", "---", ""].join("\n");
    expect(parseCompassFrontmatterText(content, "compass.md")).toEqual({
      plans: ["&value", "*x", "!x", "{a}", "[a]"],
    });
  });

  test("a [a] block-list item stays a plain string (F5 regression)", () => {
    const content = ["---", "plans:", "  - [a]", "---", ""].join("\n");
    expect(parseCompassFrontmatterText(content, "compass.md")).toEqual({ plans: ["[a]"] });
  });

  test("a nested map refuses with the file path, the line and the reason", () => {
    const content = ["---", "plans:", "  unexpected: value", "---", ""].join("\n");
    expect(() => parseCompassFrontmatterText(content, "compass.md")).toThrow(
      /compass\.md:3: nested map in flat frontmatter/,
    );
  });

  test("a block scalar refuses with the file path, the line and the reason", () => {
    const content = ["---", "description: |", "  body", "---", ""].join("\n");
    expect(() => parseCompassFrontmatterText(content, "compass.md")).toThrow(
      /compass\.md:2: block scalar in flat frontmatter/,
    );
  });

  test("a trailing separator in a flow list is skipped like the old flat parser", () => {
    const content = ["---", "plans: [plan-a,]", "---", ""].join("\n");
    expect(parseCompassFrontmatterText(content, "compass.md")).toEqual({ plans: ["plan-a"] });
  });

  test("quoted flow-list items lose their boundary quotes like the old flat parser", () => {
    const content = ["---", `plans: ["plan-a", 'plan-b',]`, "---", ""].join("\n");
    expect(parseCompassFrontmatterText(content, "compass.md")).toEqual({ plans: ["plan-a", "plan-b"] });
  });

  test("a leading quote on a flow-list item strips even when its mate sits inside the item", () => {
    const content = ["---", `plans: ["plan-a" suffix]`, "---", ""].join("\n");
    expect(parseCompassFrontmatterText(content, "compass.md")).toEqual({ plans: [`plan-a" suffix`] });
  });

  test("a trailing quote on a flow-list item strips even when its mate sits inside the item", () => {
    const content = ["---", `plans: [prefix"plan-a"]`, "---", ""].join("\n");
    expect(parseCompassFrontmatterText(content, "compass.md")).toEqual({ plans: [`prefix"plan-a`] });
  });

  test("a quoted empty flow-list item is skipped like a plain empty one", () => {
    const content = ["---", `plans: ["", plan-a]`, "---", ""].join("\n");
    expect(parseCompassFrontmatterText(content, "compass.md")).toEqual({ plans: ["plan-a"] });
    const onlyEmpty = ["---", `plans: ["",]`, "---", ""].join("\n");
    expect(parseCompassFrontmatterText(onlyEmpty, "compass.md")).toEqual({ plans: [] });
  });

  test("an interior bracket in a flow-list item refuses like the old flat parser", () => {
    const content = ["---", "plans: [plan-a[0]]", "---", ""].join("\n");
    expect(() => parseCompassFrontmatterText(content, "compass.md")).toThrow(/unsupported flow array/);
  });

  test("an accepted __proto__ block list survives as an own data property and the prototype is unchanged", () => {
    const content = ["---", "__proto__:", "  - plan-a", "---", ""].join("\n");
    const doc = parseCompassFrontmatterText(content, "compass.md");
    expect(Object.prototype.hasOwnProperty.call(doc, "__proto__")).toBe(true);
    expect((doc as Record<string, unknown>).__proto__).toEqual(["plan-a"]);
    expect(Object.getPrototypeOf(doc)).toBe(Object.prototype);
  });

  test("an accepted __proto__ scalar survives as an own data property", () => {
    const content = ["---", "__proto__: value", "---", ""].join("\n");
    const doc = parseCompassFrontmatterText(content, "compass.md");
    expect(Object.prototype.hasOwnProperty.call(doc, "__proto__")).toBe(true);
    expect((doc as Record<string, unknown>).__proto__).toBe("value");
    expect(Object.getPrototypeOf(doc)).toBe(Object.prototype);
  });

  test("an accepted __proto__ flow list survives as an own data property", () => {
    const content = ["---", "__proto__: [plan-a, plan-b]", "---", ""].join("\n");
    const doc = parseCompassFrontmatterText(content, "compass.md");
    expect(Object.prototype.hasOwnProperty.call(doc, "__proto__")).toBe(true);
    expect((doc as Record<string, unknown>).__proto__).toEqual(["plan-a", "plan-b"]);
    expect(Object.getPrototypeOf(doc)).toBe(Object.prototype);
  });
});
