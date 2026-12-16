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

/** A plan lifecycle registered as a development delivery with complete evidence; see packages/engine/src/domains/workflow/workflow.ts. */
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

/** A row the close completed: Done with the recorded QC and acceptance evidence; see packages/engine/src/domains/workflow/execution-discard.ts. */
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

function row(status: string, id = "1a"): PlanRow {
  return { id, status };
}

/** A row in any status that already carries the completion record the close writes; see packages/engine/src/domains/workflow/execution-discard.ts. */
function rowWithCompletion(status: string, id = "1a"): PlanRow {
  const completed = doneRow(id);
  return { ...completed, status };
}

function facts(
  overrides: Partial<ExecutionDiscardFacts> & Pick<ExecutionDiscardFacts, "header">,
): ExecutionDiscardFacts {
  return { rows: [], registryPresent: false, preparedCompositeOperations: [], ...overrides };
}

function notTerminalDetails(refusal: ExecutionDiscardRefusal | undefined) {
  if (refusal?.code !== "workflow.discard-not-terminal") {
    throw new Error(`expected workflow.discard-not-terminal, got ${refusal?.code ?? "no refusal"}`);
  }
  return refusal.details;
}

function promotionMissing(refusal: ExecutionDiscardRefusal | undefined): string[] {
  if (refusal?.code !== "workflow.discard-promotion-missing") {
    throw new Error(`expected workflow.discard-promotion-missing, got ${refusal?.code ?? "no refusal"}`);
  }
  return refusal.details.missing;
}

/** The refusal's own prose: the repair it names is the runnable next step.
 * see docs/specs/architecture/object-first-command-surface.md § Recovery and navigation */
function notTerminalMessage(refusal: ExecutionDiscardRefusal | undefined): string {
  notTerminalDetails(refusal);
  return refusal?.message ?? "";
}

function compositeDetails(refusal: ExecutionDiscardRefusal | undefined) {
  if (refusal?.code !== "workflow.discard-composite-open") {
    throw new Error(`expected workflow.discard-composite-open, got ${refusal?.code ?? "no refusal"}`);
  }
  return refusal.details;
}

describe("discardRefusal: terminal status", () => {
  test("refuses a header that is still running", () => {
    const refusal = discardRefusal(facts({ header: header({ status: "running" }) }));
    expect(refusal?.code).toBe("workflow.discard-not-terminal");
    const details = notTerminalDetails(refusal);
    expect(details.status).toBe("running");
    expect(details.registry_present).toBe(false);
  });

  test("refuses a terminal header that still holds a registry row", () => {
    const details = notTerminalDetails(
      discardRefusal(facts({ header: header({ status: "completed" }), registryPresent: true })),
    );
    expect(details.status).toBe("completed");
    expect(details.registry_present).toBe(true);
  });

  test("names the terminal status before the composite intent", () => {
    const details = notTerminalDetails(
      discardRefusal(facts({ header: header({ status: "paused" }), preparedCompositeOperations: ["op-1"] })),
    );
    expect(details.status).toBe("paused");
  });

  // The three arms of one refusal: `!terminal` still owes the close, while a
  // terminal header owes only the registry residue and clears it by replaying
  // its OWN recorded outcome.
  // see packages/engine/src/application/execution-workflow.ts (residueRepair)
  test("a non-terminal header keeps the lifecycle-close repair", () => {
    const message = notTerminalMessage(discardRefusal(facts({ header: header({ status: "running" }) })));
    expect(message).toContain(`mstar workflow close --workflow ${WORKFLOW} --reason <text>`);
    expect(message).not.toContain("--outcome");
  });

  test("a completed header holding a registry row replays its close without an outcome", () => {
    const message = notTerminalMessage(
      discardRefusal(facts({ header: header({ status: "completed" }), registryPresent: true })),
    );
    expect(message).toContain(`mstar workflow close --workflow ${WORKFLOW}\``);
    expect(message).not.toContain("--outcome");
    expect(message).not.toContain("--reason");
  });

  test("a failed or stopped header holding a registry row replays its own terminal outcome", () => {
    for (const status of ["failed", "stopped"] as const) {
      const message = notTerminalMessage(
        discardRefusal(facts({ header: header({ status }), registryPresent: true })),
      );
      expect(message).toContain(`mstar workflow close --workflow ${WORKFLOW} --outcome ${status} --reason <text>`);
    }
  });
});

describe("discardRefusal: per-kind promotion", () => {
  test("allows a completed iteration whose rows are Done with completion records", () => {
    expect(discardRefusal(facts({ header: header({ type: "iteration" }), rows: [doneRow()] }))).toBeUndefined();
  });

  test("refuses a completed iteration with a row that is not Done, naming the row fact", () => {
    const missing = promotionMissing(
      discardRefusal(
        facts({ header: header({ type: "iteration" }), rows: [doneRow(), rowWithCompletion("InReview", "2")] }),
      ),
    );
    expect(missing).toHaveLength(1);
    expect(missing[0]).toContain("plans[2].status");
    expect(missing[0]).toContain("InReview");
  });

  test("refuses a completed iteration whose Done row carries no completion record", () => {
    const missing = promotionMissing(
      discardRefusal(facts({ header: header({ type: "iteration" }), rows: [row("Done")] })),
    );
    expect(missing).toHaveLength(1);
    expect(missing[0]).toContain("plans[1a].completion");
  });

  test("names an iteration row's status and completion gaps independently", () => {
    const missing = promotionMissing(
      discardRefusal(facts({ header: header({ type: "iteration" }), rows: [row("InReview", "2")] })),
    );
    expect(missing.some((entry) => entry.includes("plans[2].status"))).toBe(true);
    expect(missing.some((entry) => entry.includes("plans[2].completion"))).toBe(true);
    expect(missing).toHaveLength(2);
  });

  test("allows a completed development workflow with complete delivery evidence", () => {
    expect(discardRefusal(facts({ header: development(), rows: [doneRow()] }))).toBeUndefined();
  });

  test("refuses a completed development workflow without a compound disposition", () => {
    const missing = promotionMissing(
      discardRefusal(facts({ header: development({ delivery: {} }), rows: [doneRow()] })),
    );
    expect(missing.some((entry) => entry.startsWith("delivery.compound"))).toBe(true);
  });

  test("refuses a completed development workflow without branch anchors", () => {
    const missing = promotionMissing(
      discardRefusal(facts({ header: development({ branch: {} }), rows: [doneRow()] })),
    );
    expect(missing.some((entry) => entry.startsWith("branch.work"))).toBe(true);
    expect(missing.some((entry) => entry.startsWith("branch.target"))).toBe(true);
  });

  test("refuses a completed development workflow with an unfinished row", () => {
    const missing = promotionMissing(
      discardRefusal(facts({ header: development(), rows: [row("InProgress", "1b")] })),
    );
    expect(missing.some((entry) => entry.includes("plans[1b].status"))).toBe(true);
    expect(missing.some((entry) => entry.includes("completion"))).toBe(false);
  });

  test("does not demand a completion record from a development row", () => {
    expect(discardRefusal(facts({ header: development(), rows: [row("Done")] }))).toBeUndefined();
  });

  test("reports every absent fact in one refusal", () => {
    const refusal = discardRefusal(
      facts({ header: development({ branch: {}, delivery: {} }), rows: [row("Blocked", "3")] }),
    );
    expect(refusal?.code).toBe("workflow.discard-promotion-missing");
    const missing = promotionMissing(refusal);
    expect(missing.some((entry) => entry.startsWith("branch.work"))).toBe(true);
    expect(missing.some((entry) => entry.startsWith("branch.target"))).toBe(true);
    expect(missing.some((entry) => entry.startsWith("delivery.compound"))).toBe(true);
    expect(missing.some((entry) => entry.includes("plans[3].status"))).toBe(true);
    expect(refusal?.details.workflow_id).toBe(WORKFLOW);
  });

  test("allows a completed report-only workflow with its recorded completion policy", () => {
    expect(discardRefusal(facts({ header: reportOnly(), rows: [doneRow()] }))).toBeUndefined();
  });

  test("refuses a completed report-only workflow without a completion policy", () => {
    const missing = promotionMissing(
      discardRefusal(facts({ header: reportOnly({ completion_policy: undefined }), rows: [doneRow()] })),
    );
    expect(missing.some((entry) => entry.startsWith("completion_policy"))).toBe(true);
  });

  test("refuses a completed report-only workflow whose row carries no completion record", () => {
    const missing = promotionMissing(
      discardRefusal(facts({ header: reportOnly(), rows: [row("Done")] })),
    );
    expect(missing.some((entry) => entry.includes("completion"))).toBe(true);
  });

  test("names a report-only row's status and completion gaps independently", () => {
    const missing = promotionMissing(
      discardRefusal(facts({ header: reportOnly(), rows: [row("Blocked", "2")] })),
    );
    expect(missing.some((entry) => entry.includes("plans[2].status") && entry.includes("Blocked"))).toBe(true);
    expect(missing.some((entry) => entry.includes("plans[2].completion"))).toBe(true);
  });
});

describe("discardRefusal: registered delivery kind", () => {
  test("refuses a completed plan that registered no delivery kind", () => {
    const missing = promotionMissing(discardRefusal(facts({ header: header(), rows: [doneRow()] })));
    expect(missing.some((entry) => entry.startsWith("delivery_kind"))).toBe(true);
  });

  test("refuses a completed plan whose delivery kind is unrecognized", () => {
    const stored = { ...header(), delivery_kind: "catalog" } as unknown as WorkflowSnapshot;
    const missing = promotionMissing(discardRefusal(facts({ header: stored, rows: [doneRow()] })));
    expect(missing.some((entry) => entry.startsWith("delivery_kind") && entry.includes("catalog"))).toBe(true);
  });
});

describe("discardRefusal: abandoned lifecycles", () => {
  test("allows a failed lifecycle with no promotion evidence at all", () => {
    expect(
      discardRefusal(facts({ header: header({ type: "iteration", status: "failed" }), rows: [] })),
    ).toBeUndefined();
  });

  test("allows a stopped development lifecycle with unfinished rows", () => {
    expect(
      discardRefusal(
        facts({
          header: development({ status: "stopped", branch: {}, delivery: {} }),
          rows: [row("Blocked")],
        }),
      ),
    ).toBeUndefined();
  });
});

describe("discardRefusal: prepared composite intent", () => {
  test("refuses while a prepared composite intent names the workflow", () => {
    const details = compositeDetails(
      discardRefusal(
        facts({ header: header({ status: "stopped" }), preparedCompositeOperations: ["op-1", "op-2"] }),
      ),
    );
    expect(details.prepared_operations).toEqual(["op-1", "op-2"]);
  });

  test("reports the promotion gap before the composite intent", () => {
    const missing = promotionMissing(
      discardRefusal(
        facts({ header: development({ delivery: {} }), rows: [doneRow()], preparedCompositeOperations: ["op-1"] }),
      ),
    );
    expect(missing.some((entry) => entry.startsWith("delivery.compound"))).toBe(true);
  });
});

describe("discardExecutionWorkflow: delete set, receipt count and attestation host", () => {
  const WF = "wf-discard-rows";
  const SESSION = "coordinator-host";

  /** A stopped header, its coordinator row and one workflow-keyed row in every table the discard owns.
   * see docs/specs/architecture/store-authority.md § Terminal discard and terminal delivery repair */
  async function fixture(): Promise<{ harnessDir: string; context: ExecutionContext; db: StoreDb; close(): void }> {
    const harnessDir = mkdtempSync(join(tmpdir(), "mstar-discard-rows-"));
    const store = await initializeStore({ harnessDir });
    store.close();
    const handle = await openStore({ harnessDir }, "write");
    const at = "2026-12-01T00:00:00.000Z";
    handle.db
      .prepare(
        "insert into execution_workflows(workflow_id, revision, creator_session_id, state_json, created_at, updated_at) values (?, 3, ?, ?, ?, ?)",
      )
      .run(WF, SESSION, JSON.stringify({ schema_version: 1, id: WF, type: "plan", status: "stopped", started_at: at, updated_at: at }), at, at);
    handle.db
      .prepare(
        "insert into execution_sessions(workflow_id, role, session_id, epoch, revision, state, bound_at) values (?, 'coordinator', ?, ?, 1, 'suspended', ?)",
      )
      .run(WF, SESSION, handle.epoch, at);
    handle.db.prepare("insert into dsh_ledger_events(workflow_id, event_id, event_json, recorded_at) values (?, 'e1', '{}', ?)").run(WF, at);
    handle.db.prepare("insert into dsh_accepted_identities(workflow_id, event_id, digest, accepted_at) values (?, 'e1', 'd', ?)").run(WF, at);
    handle.db.prepare("insert into dsh_scan_bounds(workflow_id, session_id, next, stream) values (?, ?, 4, null)").run(WF, SESSION);
    handle.db
      .prepare("insert into projection_plans(generation, workflow_id, plan_id, status, progress, phase, done_at, input_pin_commit) values (1, ?, 'p1', 'Todo', null, null, null, null)")
      .run(WF);
    handle.db
      .prepare("insert into projection_leases(generation, workflow_id, plan_id, kind, holder, worktree_path, expires_at) values (1, ?, 'p1', 'execution', ?, null, null)")
      .run(WF, SESSION);
    const intent = handle.db.prepare(
      "insert into execution_collaboration_intents(execution_store_id, execution_epoch, operation_id, kind, request_hash, " +
        "workflow_id, plan_id, actor, expected_token, reserved_revision, target_json, frozen_payload, phase, created_at, updated_at) " +
        "values ((select store_id from store_meta where id = 1), ?, ?, 'residual-add', 'h', ?, null, 'fixture', 't', 1, '{}', '{}', ?, ?, ?)",
    );
    // A prepared reservation naming THIS workflow in the CURRENT epoch is what
    // `workflow.discard-composite-open` refuses on, so the delete set's own
    // `prepared` filter is proved with a superseded-epoch row the refusal read
    // (current epoch only) does not see; another workflow's prepared row and
    // this one's settled history prove the rest of the split.
    // see docs/specs/architecture/store-authority.md § Terminal discard and terminal delivery repair
    intent.run(handle.epoch + 1, "intent-prepared-old", WF, "prepared", at, at);
    intent.run(handle.epoch, "intent-prepared-other", "wf-elsewhere", "prepared", at, at);
    intent.run(handle.epoch, "intent-confirmed", WF, "confirmed", at, at);
    intent.run(handle.epoch, "intent-declined", WF, "declined", at, at);
    const receipt = handle.db.prepare(
      "insert into execution_operations(epoch, operation_id, request_hash, store_id, workflow_id, plan_id, result_json, committed_at) " +
        "values (?, ?, 'h', (select store_id from store_meta where id = 1), ?, null, ?, ?)",
    );
    receipt.run(handle.epoch, "prior-close", WF, "{}", at);
    receipt.run(handle.epoch, "prior-bind", WF, "{}", at);
    // An earlier DISCARD anchor: it survives a later lifecycle's prune as the
    // replay anchor an old retry resolves before the header read.
    // see docs/specs/architecture/store-authority.md § Terminal discard and terminal delivery repair
    receipt.run(handle.epoch, "prior-discard-anchor", WF, JSON.stringify({ data: { discarded: { workflowId: WF } } }), at);
    const context = executionContextFor({ harnessDir }, { source: "host", sessionId: SESSION, workflowId: WF, role: "coordinator" });
    return { harnessDir, context, db: handle.db, close: () => handle.close() };
  }

  function count(db: StoreDb, sql: string, ...params: unknown[]): number {
    const row = db.prepare(sql).get(...params) as { n?: unknown } | undefined;
    return typeof row?.n === "number" ? row.n : 0;
  }

  test("deletes the workflow-keyed host state, projections and prepared intents, and derives the counts and host", async () => {
    const f = await fixture();
    try {
      const receipt = await discardExecutionWorkflow(f.context, { workflowId: WF, reason: "cleanup", operationId: "discard-rows" });

      // The prune's own change count is the reported receipt count: exactly the
      // two ordinary receipts, never the earlier discard anchor and never this one.
      // see docs/specs/architecture/store-authority.md § Terminal discard and terminal delivery repair
      expect(receipt.data.discarded).toEqual({ plans: 0, sessions: 1, inputs: 0, receipts: 2 });
      const operations = f.db.prepare("select operation_id from execution_operations order by operation_id").all() as Array<{ operation_id: string }>;
      expect(operations.map((row) => row.operation_id)).toEqual(["discard-rows", "prior-discard-anchor"]);

      for (const table of ["dsh_ledger_events", "dsh_accepted_identities", "dsh_scan_bounds", "projection_plans", "projection_leases"]) {
        expect(count(f.db, `select count(*) as n from ${table} where workflow_id = ?`, WF)).toBe(0);
      }
      // The per-table split: prepared reservations go, confirmed/declined rows stay
      // as cross-authority replay history, and another workflow's prepared row is
      // not this lifecycle's to delete.
      // see docs/specs/architecture/store-authority.md § Terminal discard and terminal delivery repair
      const intents = f.db.prepare("select operation_id, phase from execution_collaboration_intents order by operation_id").all() as Array<{
        operation_id: string;
        phase: string;
      }>;
      expect(intents).toEqual([
        { operation_id: "intent-confirmed", phase: "confirmed" },
        { operation_id: "intent-declined", phase: "declined" },
        { operation_id: "intent-prepared-other", phase: "prepared" },
      ]);

      // `execution_sessions` records no host column: the disposed session that IS
      // the caller carries the caller's own acquisition source.
      // see docs/specs/architecture/store-authority.md § Terminal discard and terminal delivery repair
      const stopped = receipt.recovery?.resolvedFrom.find((entry) => entry.path === "attestation.stoppedSessions");
      expect(stopped?.source).toBe(`${SESSION} (host)`);
    } finally {
      f.close();
      rmSync(f.harnessDir, { recursive: true, force: true });
    }
  });

  for (const expectedRevision of [undefined, 3] as const) {
    test(`concurrent terminal discards with expectedRevision=${expectedRevision ?? "omitted"} delete once and leave one receipt`, async () => {
      const f = await fixture();
      try {
        const operationIds = ["discard-race-a", "discard-race-b"];
        const settled = await Promise.allSettled(
          operationIds.map((operationId) =>
            discardExecutionWorkflow(f.context, {
              workflowId: WF,
              ...(expectedRevision === undefined ? {} : { expectedRevision }),
              reason: "cleanup",
              operationId,
            }),
          ),
        );
        const fulfilled = settled.filter((result): result is PromiseFulfilledResult<ExecutionReceipt<ExecutionDiscardReceipt>> =>
          result.status === "fulfilled");
        const rejected = settled.filter((result): result is PromiseRejectedResult => result.status === "rejected");
        expect(fulfilled).toHaveLength(1);
        expect(rejected).toHaveLength(1);
        const winner = fulfilled[0]!;
        expect(winner.value.replayed).toBe(false);
        expect(winner.value.data.discarded).toEqual({ plans: 0, sessions: 1, inputs: 0, receipts: 2 });
        expect(rejected[0]!.reason).toMatchObject({ code: "workflow.discard-unknown" });

        const operations = f.db.prepare("select operation_id from execution_operations order by operation_id").all() as Array<{
          operation_id: string;
        }>;
        expect(operations.map((row) => row.operation_id)).toEqual([winner.value.operationId, "prior-discard-anchor"]);
        for (const table of [
          "execution_workflows", "execution_sessions", "execution_plans", "execution_inputs",
          "execution_integration_leases", "dsh_ledger_events", "dsh_accepted_identities",
          "dsh_scan_bounds", "projection_plans", "projection_leases",
        ]) {
          expect(count(f.db, `select count(*) as n from ${table} where workflow_id = ?`, WF), table).toBe(0);
        }
      } finally {
        f.close();
        rmSync(f.harnessDir, { recursive: true, force: true });
      }
    });
  }
});

describe("repairTerminalDeliveryEvidence: repair provenance", () => {
  const WF = "wf-repair-provenance";
  const SESSION = "coordinator-host";

  /** A completed development plan header whose delivery block the close never wrote, and its one Done row.
   * see docs/specs/architecture/store-authority.md § Terminal discard and terminal delivery repair */
  async function fixture(): Promise<{ harnessDir: string; context: ExecutionContext; db: StoreDb; close(): void }> {
    const harnessDir = mkdtempSync(join(tmpdir(), "mstar-repair-provenance-"));
    const store = await initializeStore({ harnessDir });
    store.close();
    const handle = await openStore({ harnessDir }, "write");
    const at = "2026-12-01T00:00:00.000Z";
    handle.db
      .prepare(
        "insert into execution_workflows(workflow_id, revision, creator_session_id, state_json, created_at, updated_at) values (?, 4, ?, ?, ?, ?)",
      )
      .run(
        WF,
        SESSION,
        JSON.stringify({
          schema_version: 1,
          id: WF,
          type: "plan",
          status: "completed",
          delivery_kind: "development",
          branch: { base: "main", work: "refactor/repair", target: "main" },
          delivery: {},
          started_at: at,
          updated_at: at,
        }),
        at,
        at,
      );
    handle.db
      .prepare("insert into execution_plans(workflow_id, plan_id, revision, ordinal, state_json, coordination_json) values (?, 'p1', 2, 0, ?, ?)")
      .run(WF, JSON.stringify({ id: "p1", status: "Done" }), JSON.stringify({ revision: 2 }));
    const context = executionContextFor({ harnessDir }, { source: "host", sessionId: SESSION, workflowId: WF, role: "coordinator" });
    return { harnessDir, context, db: handle.db, close: () => handle.close() };
  }

  test("records the caller identity, reason and operation, and fabricates no attestation provenance", async () => {
    const f = await fixture();
    try {
      const receipt = await repairTerminalDeliveryEvidence(f.context, {
        workflowId: WF,
        reason: "record the delivery block the close never wrote",
        operationId: "repair-provenance",
        delivery: { compound: { outcome: "skipped", reason: "no knowledge delta" } },
      });

      // The published provenance is the coordinator identity plus the recorded
      // intent: no attestation was provisioned, so `resolvedFrom` names no path
      // it did not source. see docs/specs/architecture/store-authority.md
      expect(receipt.actor_session_id).toBe(SESSION);
      expect(receipt.reason).toBe("record the delivery block the close never wrote");
      expect(receipt.operationId).toBe("repair-provenance");
      expect(receipt.replayed).toBe(false);
      expect(receipt.recovery?.resolvedFrom).toEqual([]);
      expect(receipt.recovery?.applied).toEqual([`execution_workflows(${WF}) delivery.compound recorded on the terminal header`]);
      expect(receipt.recovery?.commitState).toBe("committed");

      const headerRows = f.db.prepare("select state_json from execution_workflows where workflow_id = ?").all(WF) as Array<{
        state_json: string;
      }>;
      expect(headerRows).toHaveLength(1);
      const stored: Record<string, unknown> = JSON.parse(headerRows[0]!.state_json);
      expect(stored.attestation).toBeUndefined();
      expect(stored.delivery).toEqual({ compound: { outcome: "skipped", reason: "no knowledge delta" } });
      const receipts = f.db
        .prepare("select count(*) as n from execution_operations where workflow_id = ? and operation_id = 'repair-provenance'")
        .all(WF) as Array<{ n: number }>;
      expect(receipts).toEqual([{ n: 1 }]);
    } finally {
      f.close();
      rmSync(f.harnessDir, { recursive: true, force: true });
    }
  });
});

describe("repairTerminalDeliveryEvidence: malformed block", () => {
  test("refuses with its violations and the repair command before reading the store", async () => {
    // see packages/engine/src/domains/workflow/execution-discard.ts (the delivery contract is validated before the store transaction)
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
