import { describe, expect, test } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { CoordinationError } from "../../kernel/coordination-primitives.js";
import { initializeStore, openStore, type StoreDb } from "../../kernel/store-db.js";
import type { ExecutionDiscardFacts, ExecutionDiscardReceipt, ExecutionDiscardRefusal } from "./execution-discard.js";
import { discardExecutionWorkflow, discardRefusal, repairTerminalDeliveryEvidence } from "./execution-discard.js";
import { executionContextFor } from "./execution-session.js";
import type { ExecutionContext, ExecutionReceipt } from "./execution-store.js";
import type { PlanRow } from "./status.js";
import type { WorkflowSnapshot } from "./workflow.js";

const WORKFLOW = "wf-discard";
const SESSION = "coordinator-host";

function header(overrides: Partial<WorkflowSnapshot> = {}): WorkflowSnapshot {
  return {
    schema_version: 1,
    id: WORKFLOW,
    type: "plan",
    status: "completed",
    started_at: "2026-12-01T00:00:00.000Z",
    updated_at: "2026-12-02T00:00:00.000Z",
    plans: [],
    ...overrides,
  };
}

function development(overrides: Partial<WorkflowSnapshot> = {}): WorkflowSnapshot {
  return header({
    delivery_kind: "development",
    branch: { base: "main", work: "refactor/discard", target: "main" },
    delivery: { compound: { outcome: "skipped", reason: "no knowledge delta" } },
    ...overrides,
  });
}

function reportOnly(overrides: Partial<WorkflowSnapshot> = {}): WorkflowSnapshot {
  return header({
    delivery_kind: "verification/report-only",
    completion_policy: "acceptance report at .mstar/sdd/acceptance.md",
    ...overrides,
  });
}

function doneRow(id = "1a"): PlanRow {
  return {
    id,
    status: "Done",
    coordination: {
      revision: 4,
      completion: {
        qc: { decision: "Approve", reports: [], consolidated: { path: "qc-consolidated.md" } },
        acceptance: { gate: "pm-acceptance", decision: "pass", report: { path: "acceptance.md" } },
      },
    },
  };
}

const row = (status: string, id = "1a"): PlanRow => ({ id, status });
const rowWithCompletion = (status: string, id = "1a"): PlanRow => ({ ...doneRow(id), status });
const facts = (overrides: Partial<ExecutionDiscardFacts> & Pick<ExecutionDiscardFacts, "header">): ExecutionDiscardFacts => ({
  rows: [],
  registryPresent: false,
  preparedCompositeOperations: [],
  ...overrides,
});

function expectRefusal<C extends ExecutionDiscardRefusal["code"]>(
  refusal: ExecutionDiscardRefusal | undefined,
  code: C,
): Extract<ExecutionDiscardRefusal, { code: C }> {
  if (refusal?.code !== code) throw new Error(`expected ${code}, got ${refusal?.code ?? "no refusal"}`);
  return refusal as Extract<ExecutionDiscardRefusal, { code: C }>;
}

describe("discardRefusal: terminal status", () => {
  test("refuses a header that is still running", () => {
    const refusal = discardRefusal(facts({ header: header({ status: "running" }) }));
    const { details, message } = expectRefusal(refusal, "workflow.discard-not-terminal");
    expect(details.status).toBe("running");
    expect(details.registry_present).toBe(false);
    expect(message).toContain(`mstar workflow close --workflow ${WORKFLOW} --reason <text>`);
    expect(message).not.toContain("--outcome");
  });

  test.each([
    ["completed with registry residue", facts({ header: header({ status: "completed" }), registryPresent: true }), "completed", true,
      `mstar workflow close --workflow ${WORKFLOW}\``, ["--outcome", "--reason"]],
    ["paused before composite intent", facts({ header: header({ status: "paused" }), preparedCompositeOperations: ["op-1"] }), "paused", false,
      `mstar workflow close --workflow ${WORKFLOW} --reason <text>`, ["--outcome"]],
    ["failed with registry residue", facts({ header: header({ status: "failed" }), registryPresent: true }), "failed", true,
      `mstar workflow close --workflow ${WORKFLOW} --outcome failed --reason <text>`, []],
    ["stopped with registry residue", facts({ header: header({ status: "stopped" }), registryPresent: true }), "stopped", true,
      `mstar workflow close --workflow ${WORKFLOW} --outcome stopped --reason <text>`, []],
  ] as const)("not-terminal refusal: %s", (_label, input, status, registryPresent, mustInclude, mustExclude) => {
    const { details, message } = expectRefusal(discardRefusal(input), "workflow.discard-not-terminal");
    expect(details.status).toBe(status);
    expect(details.registry_present).toBe(registryPresent);
    expect(message).toContain(mustInclude);
    for (const token of mustExclude) expect(message).not.toContain(token);
  });
});

describe("discardRefusal: per-kind promotion, delivery kind, and abandoned lifecycles", () => {
  test.each([
    ["completed iteration with Done completion rows", facts({ header: header({ type: "iteration" }), rows: [doneRow()] })],
    ["completed development with delivery evidence", facts({ header: development(), rows: [doneRow()] })],
    ["completed development without compound disposition", facts({ header: development({ delivery: {} }), rows: [doneRow()] })],
    ["completed development without row completion record", facts({ header: development(), rows: [row("Done")] })],
    ["completed report-only with completion policy", facts({ header: reportOnly(), rows: [doneRow()] })],
    ["failed lifecycle without promotion evidence", facts({ header: header({ type: "iteration", status: "failed" }), rows: [] })],
    ["stopped development lifecycle with unfinished rows", facts({ header: development({ status: "stopped", branch: {}, delivery: {} }), rows: [row("Blocked")] })],
  ] as const)("allows %s", (_label, input) => {
    expect(discardRefusal(input)).toBeUndefined();
  });

  test.each([
    ["iteration non-Done row", facts({ header: header({ type: "iteration" }), rows: [doneRow(), rowWithCompletion("InReview", "2")] }),
      1, ["plans[2].status", "InReview"], []],
    ["iteration Done row missing completion", facts({ header: header({ type: "iteration" }), rows: [row("Done")] }),
      1, ["plans[1a].completion"], []],
    ["iteration status + completion gaps", facts({ header: header({ type: "iteration" }), rows: [row("InReview", "2")] }),
      2, ["plans[2].status", "plans[2].completion"], []],
    ["development missing branch anchors", facts({ header: development({ branch: {} }), rows: [doneRow()] }),
      undefined, ["branch.work", "branch.target"], []],
    ["development unfinished row", facts({ header: development(), rows: [row("InProgress", "1b")] }),
      undefined, ["plans[1b].status"], ["completion"]],
    ["development reports every absent fact", facts({ header: development({ branch: {}, delivery: {} }), rows: [row("Blocked", "3")] }),
      undefined, ["branch.work", "branch.target", "plans[3].status"], ["delivery.compound"]],
    ["report-only missing completion policy", facts({ header: reportOnly({ completion_policy: undefined }), rows: [doneRow()] }),
      undefined, ["completion_policy"], []],
    ["report-only Done row missing completion", facts({ header: reportOnly(), rows: [row("Done")] }),
      undefined, ["completion"], []],
    ["report-only status + completion gaps", facts({ header: reportOnly(), rows: [row("Blocked", "2")] }),
      undefined, ["plans[2].status", "Blocked", "plans[2].completion"], []],
    ["plan missing delivery_kind", facts({ header: header(), rows: [doneRow()] }),
      undefined, ["delivery_kind"], []],
    ["plan unrecognized delivery_kind", facts({ header: { ...header(), delivery_kind: "catalog" } as unknown as WorkflowSnapshot, rows: [doneRow()] }),
      undefined, ["delivery_kind", "catalog"], []],
  ] as const)("refuses %s", (_label, input, expectedLen, mustInclude, mustExclude) => {
    const refusal = expectRefusal(discardRefusal(input), "workflow.discard-promotion-missing");
    expect(refusal.details.workflow_id).toBe(WORKFLOW);
    const { missing } = refusal.details;
    if (expectedLen !== undefined) expect(missing).toHaveLength(expectedLen);
    for (const token of mustInclude) expect(missing.some((entry) => entry.includes(token))).toBe(true);
    for (const token of mustExclude) expect(missing.some((entry) => entry.includes(token))).toBe(false);
  });
});

describe("discardRefusal: prepared composite intent", () => {
  test.each([
    ["stopped header with prepared intents", facts({ header: header({ status: "stopped" }), preparedCompositeOperations: ["op-1", "op-2"] }), ["op-1", "op-2"]],
    ["development header without compound disposition", facts({ header: development({ delivery: {} }), rows: [doneRow()], preparedCompositeOperations: ["op-1"] }), ["op-1"]],
  ] as const)("refuses %s", (_label, input, expected) => {
    expect(expectRefusal(discardRefusal(input), "workflow.discard-composite-open").details.prepared_operations).toEqual([...expected]);
  });
});

async function withStoreFixture(
  prefix: string,
  workflowId: string,
  seed: (db: StoreDb, epoch: number, at: string) => void,
  fn: (f: { harnessDir: string; context: ExecutionContext; db: StoreDb }) => Promise<void>,
): Promise<void> {
  const harnessDir = mkdtempSync(join(tmpdir(), prefix));
  (await initializeStore({ harnessDir })).close();
  const handle = await openStore({ harnessDir }, "write");
  try {
    seed(handle.db, handle.epoch, "2026-12-01T00:00:00.000Z");
    const context = executionContextFor({ harnessDir }, { source: "host", sessionId: SESSION, workflowId, role: "coordinator" });
    await fn({ harnessDir, context, db: handle.db });
  } finally {
    handle.close();
    rmSync(harnessDir, { recursive: true, force: true });
  }
}

const count = (db: StoreDb, sql: string, ...params: unknown[]): number =>
  (db.prepare(sql).get(...params) as { n?: number } | undefined)?.n ?? 0;

describe("discardExecutionWorkflow: delete set, receipt count and attestation host", () => {
  const WF = "wf-discard-rows";
  const withDiscardFixture = (fn: (f: { harnessDir: string; context: ExecutionContext; db: StoreDb }) => Promise<void>) =>
    withStoreFixture("mstar-discard-rows-", WF, (db, epoch, at) => {
      db.prepare("insert into execution_workflows(workflow_id, revision, creator_session_id, state_json, created_at, updated_at) values (?, 3, ?, ?, ?, ?)")
        .run(WF, SESSION, JSON.stringify({ schema_version: 1, id: WF, type: "plan", status: "stopped", started_at: at, updated_at: at }), at, at);
      db.prepare("insert into execution_sessions(workflow_id, role, session_id, epoch, revision, state, bound_at) values (?, 'coordinator', ?, ?, 1, 'suspended', ?)")
        .run(WF, SESSION, epoch, at);
      db.prepare("insert into dsh_ledger_events(workflow_id, event_id, event_json, recorded_at) values (?, 'e1', '{}', ?)").run(WF, at);
      db.prepare("insert into dsh_accepted_identities(workflow_id, event_id, digest, accepted_at) values (?, 'e1', 'd', ?)").run(WF, at);
      db.prepare("insert into dsh_scan_bounds(workflow_id, session_id, next, stream) values (?, ?, 4, null)").run(WF, SESSION);
      db.prepare("insert into projection_plans(generation, workflow_id, plan_id, status, progress, phase, done_at, input_pin_commit) values (1, ?, 'p1', 'Todo', null, null, null, null)").run(WF);
      db.prepare("insert into projection_leases(generation, workflow_id, plan_id, kind, holder, worktree_path, expires_at) values (1, ?, 'p1', 'execution', ?, null, null)").run(WF, SESSION);
      const intent = db.prepare(
        "insert into execution_collaboration_intents(execution_store_id, execution_epoch, operation_id, kind, request_hash, " +
          "workflow_id, plan_id, actor, expected_token, reserved_revision, target_json, frozen_payload, phase, created_at, updated_at) " +
          "values ((select store_id from store_meta where id = 1), ?, ?, 'residual-add', 'h', ?, null, 'fixture', 't', 1, '{}', '{}', ?, ?, ?)",
      );
      intent.run(epoch + 1, "intent-prepared-old", WF, "prepared", at, at);
      intent.run(epoch, "intent-prepared-other", "wf-elsewhere", "prepared", at, at);
      intent.run(epoch, "intent-confirmed", WF, "confirmed", at, at);
      intent.run(epoch, "intent-declined", WF, "declined", at, at);
      const receipt = db.prepare(
        "insert into execution_operations(epoch, operation_id, request_hash, store_id, workflow_id, plan_id, result_json, committed_at) " +
          "values (?, ?, 'h', (select store_id from store_meta where id = 1), ?, null, ?, ?)",
      );
      receipt.run(epoch, "prior-close", WF, "{}", at);
      receipt.run(epoch, "prior-bind", WF, "{}", at);
      receipt.run(epoch, "prior-discard-anchor", WF, JSON.stringify({ data: { discarded: { workflowId: WF } } }), at);
    }, fn);

  test("deletes the workflow-keyed host state, projections and prepared intents, and derives the counts and host", async () => {
    await withDiscardFixture(async (f) => {
      const receipt = await discardExecutionWorkflow(f.context, { workflowId: WF, reason: "cleanup", operationId: "discard-rows" });
      expect(receipt.data.discarded).toEqual({ plans: 0, sessions: 1, inputs: 0, receipts: 2 });
      expect((f.db.prepare("select operation_id from execution_operations order by operation_id").all() as Array<{ operation_id: string }>).map((r) => r.operation_id))
        .toEqual(["discard-rows", "prior-discard-anchor"]);
      for (const table of ["dsh_ledger_events", "dsh_accepted_identities", "dsh_scan_bounds", "projection_plans", "projection_leases"]) {
        expect(count(f.db, `select count(*) as n from ${table} where workflow_id = ?`, WF)).toBe(0);
      }
      expect(f.db.prepare("select operation_id, phase from execution_collaboration_intents order by operation_id").all()).toEqual([
        { operation_id: "intent-confirmed", phase: "confirmed" },
        { operation_id: "intent-declined", phase: "declined" },
        { operation_id: "intent-prepared-other", phase: "prepared" },
      ]);
      expect(receipt.recovery?.resolvedFrom.find((entry) => entry.path === "attestation.stoppedSessions")?.source).toBe(`${SESSION} (host)`);
    });
  });

  test.each([
    ["omitted", undefined],
    ["3", 3],
  ] as const)("concurrent terminal discards with expectedRevision=%s delete once and leave one receipt", async (_label, expectedRevision) => {
    await withDiscardFixture(async (f) => {
      const settled = await Promise.allSettled(
        ["discard-race-a", "discard-race-b"].map((operationId) =>
          discardExecutionWorkflow(f.context, {
            workflowId: WF,
            ...(expectedRevision === undefined ? {} : { expectedRevision }),
            reason: "cleanup",
            operationId,
          }),
        ),
      );
      const fulfilled = settled.filter((r): r is PromiseFulfilledResult<ExecutionReceipt<ExecutionDiscardReceipt>> => r.status === "fulfilled");
      const rejected = settled.filter((r): r is PromiseRejectedResult => r.status === "rejected");
      expect(fulfilled).toHaveLength(1);
      expect(rejected).toHaveLength(1);
      const winner = fulfilled[0]!;
      expect(winner.value.replayed).toBe(false);
      expect(winner.value.data.discarded).toEqual({ plans: 0, sessions: 1, inputs: 0, receipts: 2 });
      expect(rejected[0]!.reason).toMatchObject({ code: "workflow.discard-unknown" });
      expect((f.db.prepare("select operation_id from execution_operations order by operation_id").all() as Array<{ operation_id: string }>).map((r) => r.operation_id))
        .toEqual([winner.value.operationId, "prior-discard-anchor"]);
      for (const table of [
        "execution_workflows", "execution_sessions", "execution_plans", "execution_inputs",
        "execution_integration_leases", "dsh_ledger_events", "dsh_accepted_identities",
        "dsh_scan_bounds", "projection_plans", "projection_leases",
      ]) {
        expect(count(f.db, `select count(*) as n from ${table} where workflow_id = ?`, WF), table).toBe(0);
      }
    });
  });
});

describe("repairTerminalDeliveryEvidence", () => {
  const WF = "wf-repair-provenance";

  test("records the caller identity, reason and operation, and fabricates no attestation provenance", async () => {
    await withStoreFixture("mstar-repair-provenance-", WF, (db, _epoch, at) => {
      db.prepare("insert into execution_workflows(workflow_id, revision, creator_session_id, state_json, created_at, updated_at) values (?, 4, ?, ?, ?, ?)")
        .run(
          WF,
          SESSION,
          JSON.stringify({
            schema_version: 1, id: WF, type: "plan", status: "completed", delivery_kind: "development",
            branch: { base: "main", work: "refactor/repair", target: "main" }, delivery: {}, started_at: at, updated_at: at,
          }),
          at,
          at,
        );
      db.prepare("insert into execution_plans(workflow_id, plan_id, revision, ordinal, state_json, coordination_json) values (?, 'p1', 2, 0, ?, ?)")
        .run(WF, JSON.stringify({ id: "p1", status: "Done" }), JSON.stringify({ revision: 2 }));
    }, async (f) => {
      const receipt = await repairTerminalDeliveryEvidence(f.context, {
        workflowId: WF,
        reason: "record the delivery block the close never wrote",
        operationId: "repair-provenance",
        delivery: { compound: { outcome: "skipped", reason: "no knowledge delta" } },
      });
      expect(receipt).toMatchObject({
        actor_session_id: SESSION,
        reason: "record the delivery block the close never wrote",
        operationId: "repair-provenance",
        replayed: false,
      });
      expect(receipt.recovery?.resolvedFrom).toEqual([]);
      expect(receipt.recovery?.applied).toEqual([`execution_workflows(${WF}) delivery.compound recorded on the terminal header`]);
      expect(receipt.recovery?.commitState).toBe("committed");
      const headerRows = f.db.prepare("select state_json from execution_workflows where workflow_id = ?").all(WF) as Array<{ state_json: string }>;
      expect(headerRows).toHaveLength(1);
      const stored: Record<string, unknown> = JSON.parse(headerRows[0]!.state_json);
      expect(stored.attestation).toBeUndefined();
      expect(stored.delivery).toEqual({ compound: { outcome: "skipped", reason: "no knowledge delta" } });
      expect(f.db.prepare("select count(*) as n from execution_operations where workflow_id = ? and operation_id = 'repair-provenance'").all(WF))
        .toEqual([{ n: 1 }]);
    });
  });

  test("refuses malformed delivery block with violations and repair command before reading the store", async () => {
    const context = {
      harnessDir: "/nonexistent-harness",
      caller: { sessionId: "session-1", role: "coordinator", workflowId: WORKFLOW },
    } as unknown as ExecutionContext;
    let refused: unknown;
    try {
      await repairTerminalDeliveryEvidence(context, {
        workflowId: WORKFLOW,
        reason: "repair the missing compound disposition",
        operationId: "op-malformed",
        delivery: { compound: { outcome: "skipped" } },
      });
    } catch (error) {
      refused = error;
    }
    if (!(refused instanceof CoordinationError)) throw new Error("expected a coordination refusal");
    expect(refused.code).toBe("coordination.invalid-input");
    expect(refused.message).toContain("malformed");
    expect(refused.message).toContain("mstar workflow evidence");
    const violations = refused.details.violations as string[];
    expect(Array.isArray(violations)).toBe(true);
    expect(violations.length).toBeGreaterThan(0);
    expect(violations.every((entry) => typeof entry === "string" && entry.trim() !== "")).toBe(true);
    expect(violations.some((entry) => entry.includes("compound"))).toBe(true);
  });
});
