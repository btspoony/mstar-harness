// see skills/mstar-iteration/SKILL.md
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
  type SnapshotDoc,
} from "../src/domains/run/iteration.js";
import { readDeclaredNodeFloor, readJson } from "../src/kernel/core.js";
import { ACTIVATION_PROTOCOL_VERSION, ensureCollaborationAuthority, type ActivationAttestation } from "../src/domains/collaboration/collaboration-authority.js";
import { initializeStore, openStore, type StoreContext } from "../src/kernel/sqlite-runtime.js";
import {
  bindExecutionSession,
  createExecutionWorkflow,
  executionToken,
  readExecutionState,
  type ExecutionToken,
} from "../src/domains/run/execution-store.js";
import { executionContextFor } from "../src/domains/run/execution-session.js";
import { mutateExecutionWorkflow, recoverExecutionCoordinator } from "../src/application/execution-workflow.js";
import type { WorkflowSnapshot } from "../src/domains/run/workflow.js";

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

describe("validateCompassFrontmatter — compass schema (mstar-iteration §1.3)", () => {
  test.each([
    ["minimal active compass (no plans, no end_date)", { iteration_id: "v1.0", start_date: "2026-08-08", status: "active", iteration_base_branch: "main", target_branch: "main" }],
    ["real v2.0.0 delivery-compass fixture", readJson(join(import.meta.dir, "fixtures", "compass.real-frontmatter.json"))],
    ["omitted start_date", compass({ start_date: undefined })],
    ["status active", compass({ status: "active" })],
    ["status locked", compass({ status: "locked" })],
    ["status completed with end_date", compass({ status: "completed", end_date: "2026-08-10" })],
    ["status completed without end_date", compass({ status: "completed" })],
    ["end_date while active", compass({ status: "active", end_date: "2026-08-10" })],
    ["end_date while locked", compass({ status: "locked", end_date: "2026-08-10" })],
    ["omitted pr_merge_policy", compass({ pr_merge_policy: undefined })],
    ...PR_MERGE_POLICIES.map((policy) => [`pr_merge_policy=${policy}`, compass({ pr_merge_policy: policy })] as const),
    ["omitted plans", compass({ plans: undefined })],
    ["empty plans", compass({ plans: [] })],
    ["unknown extra fields ignored", compass({ enforcement: "hard", custom_field: 1 })],
  ])("accepts %s", (_name, doc) => {
    const result = validateCompassFrontmatter(doc);
    expect(result.ok).toBe(true);
    expect(result.violations).toEqual([]);
  });

  test.each([
    ["missing iteration_id", compass({ iteration_id: undefined }), "iteration_id"],
    ["empty iteration_id", compass({ iteration_id: "" }), "iteration_id"],
    ["bad start_date (short day)", compass({ start_date: "2026-08-8" }), "start_date"],
    ["bad start_date (slashes)", compass({ start_date: "2026/08/08" }), "start_date"],
    ["bad start_date (text)", compass({ start_date: "not-a-date" }), "start_date"],
    ["empty start_date", compass({ start_date: "" }), "start_date"],
    ["invalid status in-progress", compass({ status: "in-progress" }), "status"],
    ["invalid status Done", compass({ status: "Done" }), "status"],
    ["invalid status trailing space", compass({ status: "active " }), "status"],
    ["empty iteration_base_branch", compass({ iteration_base_branch: "" }), "iteration_base_branch"],
    ["missing target_branch", compass({ target_branch: undefined }), "target_branch"],
    ["invalid pr_merge_policy auto", compass({ pr_merge_policy: "auto" }), "pr_merge_policy"],
    ["invalid pr_merge_policy reviewed", compass({ pr_merge_policy: "reviewed" }), "pr_merge_policy"],
    ["invalid pr_merge_policy empty", compass({ pr_merge_policy: "" }), "pr_merge_policy"],
    ["invalid pr_merge_policy number", compass({ pr_merge_policy: 123 }), "pr_merge_policy"],
    ["plans not array", compass({ plans: "plan-a" }), "plans"],
    ["plans numeric entry", compass({ plans: ["plan-a", 42] }), "plans"],
    ["plans empty entry", compass({ plans: ["plan-a", ""] }), "plans"],
    ["malformed end_date", compass({ status: "completed", end_date: "2026/08/10" }), "end_date"],
    ["non-object null", null, ""],
    ["non-object string", "v2.0.0", ""],
    ["non-object array", [1, 2], ""],
  ])("rejects %s", (_name, doc, field) => {
    const result = validateCompassFrontmatter(doc);
    expect(result.ok).toBe(false);
    expect(result.violations.length).toBeGreaterThan(0);
    if (field !== "") expect(result.violations.some((v) => v.message.includes(field))).toBe(true);
  });
});

describe("evaluatePhaseGate — phase transitions on workflow snapshot input", () => {
  test("incomplete and mixed plan states stay in phase-2-execute", () => {
    for (const states of [
      { "plan-a": "Todo", "plan-b": "Todo" },
      { "plan-a": "Done", "plan-b": "InProgress" },
    ]) {
      const result = evaluatePhaseGate(snapshotDoc(states), compass());
      expect(result.allPlansDone).toBe(false);
      expect(result.transition).toBe("phase-2-execute");
      expect(result.ok).toBe(true);
    }
  });

  test("compass-registered plan missing from workflow plan rows is not Done", () => {
    const result = evaluatePhaseGate(snapshotDoc({ "plan-a": "Done" }), compass());
    expect(result.allPlansDone).toBe(false);
    expect(result.transition).toBe("phase-2-execute");
    const missing = result.entry.violations.find((v) => v.code === "PLAN_NOT_IN_STATUS" && v.message.includes("plan-b"));
    expect(missing?.message).toContain("workflow plan rows");
    expect(missing?.message).not.toContain("snapshot plans[]");
    expect(missing?.fix).toContain("mstar iteration run --compass");
    expect(missing?.fix).not.toContain("snapshot.json");
  });

  test("all plans Done moves to phase-3-close and checks entry + exit gates", () => {
    const incompleteExit = evaluatePhaseGate(snapshotDoc({ "plan-a": "Done", "plan-b": "Done" }), compass());
    expect(incompleteExit.allPlansDone).toBe(true);
    expect(incompleteExit.transition).toBe("phase-3-close");
    expect(incompleteExit.entry.ok).toBe(true);
    expect(incompleteExit.exit.ok).toBe(false);
    expect(incompleteExit.ok).toBe(false);

    const incompleteEntry = evaluatePhaseGate(snapshotDoc({ "plan-a": "Done", "plan-b": "Done" }), compass({ target_branch: "" }));
    expect(incompleteEntry.entry.ok).toBe(false);
    expect(incompleteEntry.entry.violations.some((v) => v.message.includes("target_branch"))).toBe(true);

    const noPlans = evaluatePhaseGate(snapshotDoc({}), compass({ plans: [] }));
    expect(noPlans.allPlansDone).toBe(false);
    expect(noPlans.transition).toBe("phase-2-execute");
    expect(noPlans.entry.violations.some((v) => v.code === "COMPASS_NO_PLANS")).toBe(true);
  });

  test("exit checklist validates completed + end_date, PR base, and delivery head ref", () => {
    const notCompleted = evaluatePhaseGate(snapshotDoc({ "plan-a": "Done", "plan-b": "Done" }), compass({ status: "active" }));
    expect(notCompleted.exit.violations.map((v) => v.code)).toEqual(
      expect.arrayContaining(["EXIT_STATUS_NOT_COMPLETED", "EXIT_END_DATE_REQUIRED"]),
    );

    const closed = compass({ status: "completed", end_date: "2026-08-10", target_branch: "main" });
    const done = snapshotDoc({ "plan-a": "Done", "plan-b": "Done" });
    expect(evaluatePhaseGate(done, closed, { prBaseBranch: "develop" }).exit.violations.some((v) => v.code === "EXIT_PR_BASE_MISMATCH")).toBe(true);
    expect(evaluatePhaseGate(done, closed, { prBaseBranch: "main" }).exit.violations.some((v) => v.code === "EXIT_PR_BASE_MISMATCH")).toBe(false);
    expect(evaluatePhaseGate(done, closed).exit.violations.some((v) => v.code === "EXIT_PR_BASE_UNVERIFIABLE")).toBe(true);

    const withDelivery = { ...done, delivery: { head_ref: "iteration-stack/wf-1/s2" } };
    const green = evaluatePhaseGate(withDelivery, closed, { deliveryHeadRef: "iteration-stack/wf-1/s2", prBaseBranch: "main" });
    expect(green).toMatchObject({ transition: "phase-3-close", ok: true, violations: [], entry: { ok: true }, exit: { ok: true } });

    expect(evaluatePhaseGate(withDelivery, closed, { deliveryHeadRef: "iteration-stack/wf-1/s1", prBaseBranch: "main" }).exit.violations)
      .toEqual(expect.arrayContaining([expect.objectContaining({ code: "EXIT_DELIVERY_HEAD_MISMATCH" })]));
    expect(evaluatePhaseGate(withDelivery, closed, { prBaseBranch: "main" }).exit.violations)
      .toEqual(expect.arrayContaining([expect.objectContaining({ code: "EXIT_DELIVERY_HEAD_UNVERIFIABLE" })]));
    expect(evaluatePhaseGate({ ...done, type: "plan" }, closed, { prBaseBranch: "main" }).exit.violations.some((v) => v.code.startsWith("EXIT_DELIVERY_HEAD"))).toBe(false);
  });

  test("caller-owned entry findings stay non-blocking before phase-3, block at phase-3, and block when unverifiable", () => {
    const finding = { ok: false as const, severity: "medium" as const, code: "lint.iteration.pr-stack-missing-row", message: "no row" };
    const phase2 = evaluatePhaseGate(snapshotDoc({ "plan-a": "Done", "plan-b": "InProgress" }), compass(), {
      entryFindings: { violations: [finding] },
    });
    expect(phase2).toMatchObject({ transition: "phase-2-execute", ok: true, violations: [], entry: { ok: false } });
    expect(phase2.entry.violations.some((v) => v.code === finding.code)).toBe(true);

    const doc = { ...snapshotDoc({ "plan-a": "Done", "plan-b": "Done" }), delivery: { head_ref: "iteration-stack/wf-1/s2" } };
    const closed = compass({ status: "completed", end_date: "2026-08-10" });
    const probes = { deliveryHeadRef: "iteration-stack/wf-1/s2", prBaseBranch: "main" };
    const phase3 = evaluatePhaseGate(doc, closed, { ...probes, entryFindings: { violations: [finding] } });
    expect(phase3).toMatchObject({ transition: "phase-3-close", ok: false, entry: { ok: false }, exit: { ok: true } });
    expect(phase3.violations.map((v) => v.code)).toEqual([finding.code]);

    const unverifiable = evaluatePhaseGate(snapshotDoc({ "plan-a": "InProgress", "plan-b": "InProgress" }), compass(), {
      entryFindings: { violations: [{ ...finding, code: "lint.iteration.plans-header-missing" }], unverifiable: true },
    });
    expect(unverifiable).toMatchObject({ transition: "phase-2-execute", ok: false });
    expect(unverifiable.violations.some((v) => v.code === "lint.iteration.plans-header-missing")).toBe(true);

    expect(evaluatePhaseGate(snapshotDoc({ "plan-a": "Done", "plan-b": "Done" }), compass(), { entryFindings: { violations: [] } }))
      .toEqual(evaluatePhaseGate(snapshotDoc({ "plan-a": "Done", "plan-b": "Done" }), compass()));
  });

  test("compass frontmatter + status shape fixtures → phase-2-execute", () => {
    const compassFixture = readJson(join(import.meta.dir, "fixtures", "compass.real-frontmatter.json"));
    const statusFixture = readJson(REAL_STATUS_PATH);
    const result = evaluatePhaseGate(statusFixture as SnapshotDoc, compassFixture as CompassDoc);
    expect(result.allPlansDone).toBe(false);
    expect(result.transition).toBe("phase-2-execute");
    const missing = result.entry.violations.filter((v) => v.code === "PLAN_NOT_IN_STATUS");
    expect(missing).toHaveLength(4);
    expect(missing.every((v) => v.message.includes("20260808-slice"))).toBe(true);
    expect(result.entry.violations.find((v) => v.code === "PLAN_NOT_DONE")?.message).toContain("20260808-slice1-engine-foundation");
  });
});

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
      expect((await evaluatePostMergeCloseFromExecutionAuthority(context, workflowId)).violations.map((entry) => entry.code))
        .not.toContain("PHASE6_DANGLING_LEASE");
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });
});

describe("parseCompassFrontmatterText — compass scalar and flow-array contract", () => {
  test.each([
    ["empty flow array", ["plans: []"], { plans: [] }],
    ["flow array", ["plans: [a, b]"], { plans: ["a", "b"] }],
    ["multi-line block list", ["plans:", "  - plan-a", "  - plan-b"], { plans: ["plan-a", "plan-b"] }],
    ["untyped scalars stay strings", ["flag: true", "count: 42", "end_date: null"], { flag: "true", count: "42", end_date: "null" }],
    ["bare scalar stays null", ["target_branch:"], { target_branch: null }],
    ["double-quoted JSON-escape decode", ['note: "a\\nb\\"c"'], { note: 'a\nb"c' }],
    ["key:value without space", ["target_branch:main"], { target_branch: "main" }],
    ["note: {} and >/anchor stay plain strings", ["note: {}", "folded: >", "anchored: &value"], { note: "{}", folded: ">", anchored: "&value" }],
    ["block-list items with YAML structural prefixes", ["plans:", "  - &value", "  - *x", "  - !x", "  - {a}", "  - [a]"], { plans: ["&value", "*x", "!x", "{a}", "[a]"] }],
    ["trailing comma in flow list", ["plans: [plan-a,]"], { plans: ["plan-a"] }],
    ["quoted flow-list items", [`plans: ["plan-a", 'plan-b',]`], { plans: ["plan-a", "plan-b"] }],
    ["single-quoted item without comma", ["plans: ['ok']"], { plans: ["ok"] }],
    ["double-quoted item without comma", ['plans: ["ok"]'], { plans: ["ok"] }],
    ["leading quote with internal mate", ['plans: ["plan-a" suffix]'], { plans: ['plan-a" suffix'] }],
    ["trailing quote with internal mate", ['plans: [prefix"plan-a"]'], { plans: ['prefix"plan-a'] }],
    ["quoted empty flow-list item skipped", ['plans: ["", plan-a]'], { plans: ["plan-a"] }],
    ["only quoted empty flow-list item", ['plans: ["",]'], { plans: [] }],
  ])("parses %s", (_name, body, expected) => {
    const content = ["---", ...body, "---", ""].join("\n");
    expect(parseCompassFrontmatterText(content, "compass.md")).toEqual(expected);
  });

  test.each([
    ["indented scalar", ["iteration_id: v1", "  trailing-indent: yes"], /compass\.md.*trailing-indent/],
    ["nested map", ["plans:", "  unexpected: value"], /compass\.md:3: nested map in flat frontmatter/],
    ["block scalar", ["description: |", "  body"], /compass\.md:2: block scalar in flat frontmatter/],
    ["interior bracket in flow-list item", ["plans: [plan-a[0]]"], /unsupported flow array/],
    ["double-quoted comma in flow array", ['plans: ["hello, world"]'], /unsupported flow array/],
    ["double-quoted comma in first item", ['plans: ["a, b", "c"]'], /unsupported flow array/],
    ["single-quoted comma in flow array", ["plans: ['a, b']"], /unsupported flow array/],
    ["single-quoted comma in first item", ["plans: ['a, b', 'c']"], /unsupported flow array/],
    ["foreign quote inside single-quoted item", [`plans: ['a", b']`], /unsupported flow array/],
    ["unterminated single quote", ["plans: ['unterminated]"], /unsupported flow array/],
    ["nested flow array", ["plans: [[a]]"], /unsupported flow array/],
  ])("refuses %s", (_name, body, pattern) => {
    const content = ["---", ...body, "---", ""].join("\n");
    expect(() => parseCompassFrontmatterText(content, "compass.md")).toThrow(pattern);
  });

  test.each([
    ["block list", ["__proto__:", "  - plan-a"], ["plan-a"]],
    ["scalar", ["__proto__: value"], "value"],
    ["flow list", ["__proto__: [plan-a, plan-b]"], ["plan-a", "plan-b"]],
  ])("preserves __proto__ %s as own data property without mutating prototype", (_name, body, expected) => {
    const doc = parseCompassFrontmatterText(["---", ...body, "---", ""].join("\n"), "compass.md");
    expect(Object.prototype.hasOwnProperty.call(doc, "__proto__")).toBe(true);
    expect((doc as Record<string, unknown>).__proto__).toEqual(expected);
    expect(Object.getPrototypeOf(doc)).toBe(Object.prototype);
  });
});
