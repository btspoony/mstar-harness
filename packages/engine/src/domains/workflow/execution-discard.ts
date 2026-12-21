/**
 * Terminal-workflow discard: the promotion-before-delete boundary as one pure
 * rule (plan §「Discard contract」).
 *
 * A close already ran the S3 delivery seam (`verifyDeliveryEvidence`), so
 * discard re-reads the STORED facts and never re-runs the Git proof: routine
 * cleanup of a delivery checkout must not turn a passing lifecycle into a
 * refusal. A `completed` header must have promoted everything the deletion
 * takes with it; an abandoned one (`failed`/`stopped`) promoted nothing, so its
 * only evidence is the operator's recorded reason.
 *
 * Pure by construction - no store handle, no transaction, no Git read. The
 * transactional caller reads the facts and raises the returned refusal.
 *
 * see skills/mstar-artifacts/references/plan-workflow-lifecycle-contract.md
 */
import { provisionRecoveryDocument } from "../../kernel/activation-provisioning.js";
import { rowCoordinationOf, rowStatusOf } from "./coordination-transitions.js";
import { CoordinationError, isNonEmptyString, isPlainObject, storedAcceptanceOf } from "../../kernel/coordination-primitives.js";
import {
  ExecutionError,
  assertActiveExecutionAuthority,
  executionRootTokenOf,
  pruneWorkflowOperationReceipts,
  readOperationReplay,
  recordRootMembershipLoss,
  requireWorkflowState,
  semanticRequestHash,
  withExecutionTransaction,
  writeOperationReceipt,
  type ExecutionContext,
  type ExecutionRead,
  type ExecutionReceipt,
  type ExecutionReceiptRecovery,
  type ExecutionTransaction,
} from "./execution-store.js";
import type { PlanRow } from "./status.js";
import { StoreError } from "../../kernel/contracts.js";
import { validateRecoveryAttestation } from "../../kernel/attestation.js";
import {
  consultDeliveryEvidence,
  deliveryEvidenceViolations,
  isTerminalSnapshot,
  type WorkflowDeliveryEvidence,
  type WorkflowLifecycleStatus,
  type WorkflowSnapshot,
} from "./workflow.js";

/**
 * What one committed discard reports: the deleted header's identity and the
 * counts of the rows the same transaction removed with it.
 */
export type ExecutionDiscardReceipt = {
  workflowId: string;
  status: WorkflowLifecycleStatus;
  revision: number;
  discarded: { plans: number; sessions: number; inputs: number; receipts: number };
  operationId: string;
  discardedAt: string;
};

export type ExecutionDiscardRefusalCode =
  | "workflow.discard-not-terminal"
  | "workflow.discard-promotion-missing"
  | "workflow.discard-composite-open";

/**
 * The refusal the transactional caller raises verbatim (`ExecutionError(code,
 * message, details)`). Each variant carries exactly the facts its recovery
 * reads, so no unrelated empty member reaches the caller.
 */
export type ExecutionDiscardRefusal =
  | {
      code: "workflow.discard-not-terminal";
      message: string;
      details: { workflow_id: string; status: string; registry_present: boolean };
    }
  | {
      code: "workflow.discard-promotion-missing";
      message: string;
      details: { workflow_id: string; missing: string[] };
    }
  | {
      code: "workflow.discard-composite-open";
      message: string;
      details: { workflow_id: string; prepared_operations: string[] };
    };

/** The stored facts one discard reads; every member is a plain store read. */
export type ExecutionDiscardFacts = {
  /** The workflow header (`execution_workflows.state_json`); see packages/engine/src/kernel/store-db.ts. */
  header: WorkflowSnapshot;
  /** The header's `execution_plans` rows; see packages/engine/src/kernel/store-db.ts. */
  rows: readonly PlanRow[];
  /** An `execution_registry` row still names the workflow; see packages/engine/src/kernel/store-db.ts. */
  registryPresent: boolean;
  /** Operation ids of the `prepared` `execution_collaboration_intents` rows naming this workflow; see packages/engine/src/application/collaboration-operations.ts. */
  preparedCompositeOperations: readonly string[];
};

/**
 * The refusal these facts earn, or `undefined` when the delete may run.
 *
 * Order follows the contract's refusal table: a non-terminal header (or the
 * registry residue a crashed close leaves) first, then the promotion gap, then
 * a prepared composite intent. A `failed`/`stopped` header answers the
 * promotion question with nothing, which is why only `completed` reaches the
 * per-kind table.
 */
export function discardRefusal(facts: ExecutionDiscardFacts): ExecutionDiscardRefusal | undefined {
  const { header } = facts;
  const terminal = isTerminalSnapshot(header);
  if (!terminal || facts.registryPresent) {
    const reasons: string[] = [];
    if (!terminal) {
      reasons.push(`its header is '${header.status}', not the terminal 'completed', 'failed' or 'stopped'`);
    }
    if (facts.registryPresent) reasons.push("an ACTIVE execution_registry row still names it");
    // A non-terminal header still owes the lifecycle close itself. An already
    // terminal one owes only the registry residue, and the close that clears it
    // is the SAME terminal outcome replayed: the residue repair restates it and
    // drops the row.
    // see packages/engine/src/application/execution-workflow.ts (residueRepair)
    const repair = !terminal
      ? `finish the lifecycle through \`mstar workflow close --workflow ${header.id} --reason <text>\`, then retry.`
      : header.status === "completed"
        ? `replay its own close with \`mstar workflow close --workflow ${header.id}\` to clear that residue, then retry.`
        : `replay its own close with \`mstar workflow close --workflow ${header.id} --outcome ${String(header.status)} ` +
          "--reason <text>` to clear that residue, then retry.";
    return {
      code: "workflow.discard-not-terminal",
      message: `Workflow '${header.id}' cannot be discarded: ${reasons.join(" and ")} - ${repair}`,
      details: { workflow_id: header.id, status: String(header.status), registry_present: facts.registryPresent },
    };
  }
  const missing = promotionMissing(header, facts.rows);
  if (missing.length > 0) {
    const kind = header.type === "iteration" ? "iteration" : header.delivery_kind ?? header.type;
    const repair = promotionGapDisposition(missing) === "delivery-block"
      ? `Record the missing delivery block with \`mstar workflow evidence --workflow ${header.id} --reason <text> ` +
        "--file <payload.json> (positive header revision CAS), then retry the discard."
      : "No mutating repair exists for a terminal lifecycle's row, kind or registration gap: the header is history and " +
        "its rows are never rewritten, reopened or completed after the fact. Preserve the execution store as evidence " +
        "and escalate to the operator or PM; the discard stays refused.";
    return {
      code: "workflow.discard-promotion-missing",
      message:
        `Workflow '${header.id}' completed without the promotion its '${kind}' lifecycle requires - missing: ` +
        `${missing.join("; ")}. ${repair}`,
      details: { workflow_id: header.id, missing },
    };
  }
  if (facts.preparedCompositeOperations.length > 0) {
    return {
      code: "workflow.discard-composite-open",
      message:
        `Workflow '${header.id}' cannot be discarded while prepared collaboration intents name it ` +
        `(${facts.preparedCompositeOperations.join(", ")}) - abandon each one through ` +
        "`mstar store composite-abandon --operation <operation> --operator <name> --reason <text>` and retry.",
      details: { workflow_id: header.id, prepared_operations: [...facts.preparedCompositeOperations] },
    };
  }
  return undefined;
}

/**
 * The ONE disposition a promotion gap earns. Only the development delivery
 * block can still be recorded on a terminal header; a row status/completion
 * record, a delivery kind, a branch anchor or a completion policy is history or
 * registration and is never rewritten after the close.
 */
export type PromotionGapDisposition = "delivery-block" | "preserve-and-escalate";

export function promotionGapDisposition(missing: readonly string[]): PromotionGapDisposition {
  return missing.length > 0 && missing.every((entry) => entry.startsWith("delivery.compound"))
    ? "delivery-block"
    : "preserve-and-escalate";
}

/**
 * The named absent promotion facts, read from what the close already stored.
 * Delivery facts come from the same rule the close consulted; the row facts are
 * the stored statuses, plus the completion record the close itself wrote.
 *
 * see skills/mstar-artifacts/references/plan-workflow-lifecycle-contract.md
 */
function promotionMissing(header: WorkflowSnapshot, rows: readonly PlanRow[]): string[] {
  const missing: string[] = [];
  if (header.status !== "completed") return missing;
  if (header.type === "plan") {
    // The close consulted the same rule, which stays silent on a terminal header
    // without a recognized kind (accepted legacy history). Discard cannot inherit
    // that silence: the deletion would take a lifecycle whose delivery never
    // declared what it was, so the kind itself is the missing fact.
    // see skills/mstar-artifacts/references/plan-workflow-lifecycle-contract.md
    const kind = header.delivery_kind;
    if (kind !== "development" && kind !== "verification/report-only") {
      missing.push(
        `delivery_kind (a registered 'development' or 'verification/report-only' kind, got ${kind === undefined ? "none" : `'${String(kind)}'`})`,
      );
    } else {
      for (const entry of consultDeliveryEvidence(header)) missing.push(...(entry.missing ?? [entry.message]));
    }
  }
  // A development close proves its delivery block at S3; the row completion
  // record (QC + acceptance) is demanded by the iteration and report-only kinds.
  // see skills/mstar-artifacts/references/plan-workflow-lifecycle-contract.md
  const requiresCompletion = header.type === "iteration" || header.delivery_kind === "verification/report-only";
  for (const row of rows) {
    const name = `plans[${String(row.id ?? "?")}]`;
    const status = rowStatusOf(row);
    // Independent facts: an unfinished row and a row the close never recorded are
    // two gaps, and an operator who fixes the status must not meet the second one
    // on the next attempt.
    // see skills/mstar-artifacts/references/plan-workflow-lifecycle-contract.md
    if (status !== "Done") {
      missing.push(`${name}.status is ${status === "" ? "absent" : `'${status}'`}, not 'Done'`);
    }
    if (requiresCompletion && !hasCompletionRecord(row)) {
      missing.push(`${name}.completion (qc + acceptance) is absent`);
    }
  }
  return missing;
}

function hasCompletionRecord(row: PlanRow): boolean {
  const completion = rowCoordinationOf(row)?.completion;
  // The ONE stored-completion reader recognises both the current `acceptance`
  // spelling and the legacy `qa` one, so discard never rewrites a valid history.
  // see packages/engine/src/kernel/coordination-primitives.ts (storedAcceptanceOf)
  return isPlainObject(completion) && isPlainObject(completion.qc) && storedAcceptanceOf(completion) !== undefined;
}

/**
 * One committed discard: the promotion boundary of `discardRefusal` re-read
 * from the store, then one transaction that deletes the workflow's own
 * execution rows and keeps this operation's receipt plus any earlier DISCARD
 * anchors (a later lifecycle's prune preserves them as replay anchors). Only a
 * receipt the prune actually removes is counted in `discarded.receipts`.
 *
 * Replay is resolved BEFORE the header read, because the successful delete
 * removes the very header a retry would address: an identical retry replays the
 * recorded receipt, and a different operation id meets `workflow.discard-unknown`.
 * The terminal header revision is the CAS `--expect` names; when omitted the
 * revision this transaction locked is used.
 *
 * see packages/engine/src/domains/workflow/execution-store.ts (pruneWorkflowOperationReceipts)
 */
export async function discardExecutionWorkflow(
  context: ExecutionContext,
  input: { workflowId: string; expectedRevision?: number; reason: string; operationId: string },
): Promise<ExecutionReceipt<ExecutionDiscardReceipt>> {
  const caller = context.caller;
  const callerSessionId = caller?.sessionId;
  if (caller?.role !== "coordinator" || caller.workflowId !== input?.workflowId || !isNonEmptyString(callerSessionId)) {
    throw new ExecutionError(
      "execution.scope-mismatch",
      `workflow discard requires an acquired coordinator identity addressing the selected workflow, and the caller is role ` +
        `${JSON.stringify(caller?.role)} of workflow ${JSON.stringify(caller?.workflowId ?? null)} (session ` +
        `${isNonEmptyString(callerSessionId) ? JSON.stringify(callerSessionId) : "none"}) - rerun from the acquired ` +
        `coordinator session of ${JSON.stringify(input?.workflowId)}`,
    );
  }
  const { workflowId } = input;
  const expectedRevision = input.expectedRevision;
  if (
    !isNonEmptyString(workflowId) || !isNonEmptyString(input.reason) || !isNonEmptyString(input.operationId) ||
    (expectedRevision !== undefined && (!Number.isSafeInteger(expectedRevision) || expectedRevision < 1))
  ) {
    throw new CoordinationError(
      "coordination.invalid-input",
      "workflowId, a non-empty reason, an operationId, and an optional positive expectedRevision are required - " +
        "supply them and rerun the discard",
    );
  }
  const operationId = input.operationId;
  const requestHash = semanticRequestHash({
    operation: "workflow.cleanup",
    address: { workflowId },
    caller,
    intent: { expectedRevision: expectedRevision ?? "current", reason: input.reason },
  });
  return withExecutionTransaction(context, (tx) => {
    assertActiveExecutionAuthority(
      tx,
      `the execution authority is ${tx.execution.authorityState}; discarding a terminal workflow requires an active authority.`,
    );
    const replay = readOperationReplay<ExecutionDiscardReceipt>(tx, {
      operationId,
      requestHash,
      workflowId,
      planId: null,
      token: { kind: "root", key: [] },
    });
    if (replay !== null) {
      const { operationRecovery, ...recorded } = replay;
      return { ...recorded, ...(operationRecovery === undefined ? {} : { recovery: operationRecovery }) };
    }
    const header = requireDiscardHeader(tx, workflowId);
    if (expectedRevision !== undefined && header.revision !== expectedRevision) {
      throw new ExecutionError(
        "execution.header-revision-conflict",
        `workflow ${workflowId} header revision is ${header.revision}, not expected revision ${expectedRevision}; ` +
          "re-read `mstar status validate` and retry with its listed revision",
      );
    }
    const rows = readDiscardRows(tx, workflowId);
    const registryPresent = tx.db.prepare("select 1 as present from execution_registry where workflow_id = ?").get(workflowId) !== undefined;
    const preparedCompositeOperations = (
      tx.db
        .prepare(
          "select operation_id from execution_collaboration_intents where execution_epoch = ? and workflow_id = ? " +
            "and phase = 'prepared' order by created_at",
        )
        .all(tx.epoch, workflowId) as Array<{ operation_id?: unknown }>
    )
      .map((row) => row.operation_id)
      .filter((operation): operation is string => typeof operation === "string");
    const refusal = discardRefusal({
      header: header.state as unknown as WorkflowSnapshot,
      rows,
      registryPresent,
      preparedCompositeOperations,
    });
    if (refusal !== undefined) throw new ExecutionError(refusal.code, refusal.message, refusal.details);
    const status = header.state.status as WorkflowLifecycleStatus;
    const now = new Date().toISOString();
    // The rows this transaction disposes are the stop evidence: a terminal
    // header holds no ACTIVE coordinator row to STOP, but every recorded
    // coordinator session row is deleted with it, so the generated
    // authorization names exactly those ids instead of claiming none.
    // see packages/engine/src/application/execution-workflow.ts
    const disposedSessionIds = (
      tx.db
        .prepare("select session_id from execution_sessions where workflow_id = ? order by bound_at, session_id")
        .all(workflowId) as Array<{ session_id?: unknown }>
    )
      .map((row) => row.session_id)
      .filter((sessionId): sessionId is string => typeof sessionId === "string");
    const discardedRows = {
      plans: countRows(tx, "select count(*) as n from execution_plans where workflow_id = ?", workflowId),
      sessions: countRows(tx, "select count(*) as n from execution_sessions where workflow_id = ?", workflowId),
      inputs: countRows(tx, "select count(*) as n from execution_inputs where workflow_id = ?", workflowId),
    };
    // Child rows first: execution_inputs references execution_plans, and the
    // registry references the header. The registry residue a terminal header
    // must not carry is deleted by `recordRootMembershipLoss`, which is also
    // the membership change that advances the root revision.
    // see packages/engine/src/kernel/store-db.ts
    tx.db.prepare("delete from execution_inputs where workflow_id = ?").run(workflowId);
    tx.db.prepare("delete from execution_integration_leases where workflow_id = ?").run(workflowId);
    tx.db.prepare("delete from execution_sessions where workflow_id = ?").run(workflowId);
    tx.db.prepare("delete from execution_plans where workflow_id = ?").run(workflowId);
    recordRootMembershipLoss(tx, { workflowId, now });
    tx.db.prepare("delete from execution_workflows where workflow_id = ?").run(workflowId);
    // The workflow-keyed host-state ledger and the disposable read projections die
    // with the lifecycle they describe. `execution_collaboration_intents` is a
    // composite reservation ledger SHARED with the collaboration authority: only
    // `prepared` reservations are this lifecycle's own and go, while
    // `confirmed`/`declined` rows stay as cross-authority replay history.
    // see docs/specs/architecture/store-authority.md
    tx.db.prepare("delete from dsh_ledger_events where workflow_id = ?").run(workflowId);
    tx.db.prepare("delete from dsh_accepted_identities where workflow_id = ?").run(workflowId);
    tx.db.prepare("delete from dsh_scan_bounds where workflow_id = ?").run(workflowId);
    tx.db.prepare("delete from projection_plans where workflow_id = ?").run(workflowId);
    tx.db.prepare("delete from projection_leases where workflow_id = ?").run(workflowId);
    tx.db
      .prepare(
        "delete from execution_collaboration_intents where execution_store_id = ? and workflow_id = ? and phase = 'prepared'",
      )
      .run(tx.storeId, workflowId);
    tx.db.prepare("update store_meta set revision = revision + 1 where id = 1").run();
    // The prune IS the receipt delete: its own change count is the receipt count,
    // so the discard never scans the same unindexed selection twice. It runs
    // before this operation's own receipt exists, and its `$.data.discarded`
    // exemption keeps an earlier discard anchor that an old retry still replays.
    // see packages/engine/src/domains/workflow/execution-store.ts
    const discarded = { ...discardedRows, receipts: pruneWorkflowOperationReceipts(tx, workflowId, operationId) };
    // The authorization names the session rows this transaction disposed, so a
    // stopped/failed workflow's discard never claims an empty stop list while
    // deleting real coordinator rows.
    // see packages/engine/src/application/execution-workflow.ts
    const attestation = validateRecoveryAttestation(
      provisionRecoveryDocument({
        actor: callerSessionId,
        authorizationRef: operationId,
        attestedAt: now,
        // A disposed session row records no host (`execution_sessions` has no such
        // column), so the only source this build can prove is the caller's own
        // one; a historical row without a recorded host keeps the explicit
        // `unknown` fallback rather than claiming `local`.
        // see docs/specs/architecture/store-authority.md § Terminal discard and terminal delivery repair
        stoppedSessions: disposedSessionIds.map((sessionId) => ({
          sessionId,
          host: sessionId === callerSessionId ? caller.source ?? "unknown" : "unknown",
          state: "stopped" as const,
        })),
      }),
    );
    const provenance: ExecutionReceiptRecovery = {
      outcome: "applied",
      target: { workflowId },
      applied: [
        `execution_workflows(${workflowId}) ${status} lifecycle and its rows discarded`,
        ...(discarded.receipts === 0 ? [] : [`execution_operations(${workflowId}) ${discarded.receipts} receipt(s) pruned`]),
      ],
      unresolved: [],
      resolvedFrom: [
        { path: "attestation.operator", source: `${attestation.operator.actor} (${attestation.operator.authorizationRef})` },
        { path: "attestation.attestedAt", source: attestation.attestedAt },
        {
          path: "attestation.stoppedSessions",
          source:
            attestation.stoppedSessions.length === 0
              ? "none"
              : attestation.stoppedSessions.map((session) => `${session.sessionId} (${session.host})`).join(", "),
        },
      ],
      warnings: [],
      commitState: "committed",
    };
    const receipt: ExecutionRead<ExecutionDiscardReceipt> = {
      data: { workflowId, status, revision: header.revision, discarded, operationId, discardedAt: now },
      token: executionRootTokenOf(tx),
      storeId: tx.storeId,
      epoch: tx.epoch,
      actor_session_id: callerSessionId,
      reason: input.reason,
      operationRecovery: provenance,
    };
    writeOperationReceipt(tx, { operationId, requestHash, workflowId, planId: null, receipt, now });
    const { operationRecovery, ...recorded } = receipt;
    return {
      ...recorded,
      operationId,
      replayed: false,
      ...(operationRecovery === undefined ? {} : { recovery: operationRecovery }),
    };
  });
}

/** The addressed header, or `workflow.discard-unknown` once it has left the store; see packages/engine/src/domains/workflow/execution-store.ts. */
function requireDiscardHeader(tx: ExecutionTransaction, workflowId: string): { revision: number; state: Record<string, unknown> } {
  try {
    return requireWorkflowState(tx, workflowId);
  } catch (error) {
    if (error !== null && typeof error === "object" && "code" in error && error.code === "coordination.workflow-not-found") {
      throw new ExecutionError(
        "workflow.discard-unknown",
        `workflow ${workflowId} has no execution header to discard; a first call has nothing to remove, and an identical ` +
          "retry of a committed discard replays its recorded receipt instead",
        { workflow_id: workflowId },
      );
    }
    throw error;
  }
}

/** The stored plan rows, merged with the coordination block `discardRefusal` reads; see packages/engine/src/application/execution-workflow.ts. */
function readDiscardRows(tx: ExecutionTransaction, workflowId: string): PlanRow[] {
  return (
    tx.db
      .prepare("select plan_id, state_json, coordination_json from execution_plans where workflow_id = ? order by ordinal")
      .all(workflowId) as Array<{ plan_id?: unknown; state_json?: unknown; coordination_json?: unknown }>
  ).map((row) => {
    const planId = typeof row.plan_id === "string" ? row.plan_id : String(row.plan_id ?? "");
    return {
      ...storedObject(row.state_json, `execution_plans(${workflowId},${planId}).state_json`),
      coordination: storedObject(row.coordination_json, `execution_plans(${workflowId},${planId}).coordination_json`),
    };
  });
}

function storedObject(text: unknown, what: string): Record<string, unknown> {
  if (typeof text !== "string") throw new StoreError("store.corrupt", `${what} is not a JSON document; the execution authority cannot be verified`);
  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch {
    throw new StoreError("store.corrupt", `${what} is not valid JSON; the execution authority cannot be verified`);
  }
  if (!isPlainObject(parsed)) throw new StoreError("store.corrupt", `${what} is not a JSON object; the execution authority cannot be verified`);
  return parsed;
}

function countRows(tx: ExecutionTransaction, sql: string, ...params: readonly unknown[]): number {
  const row = tx.db.prepare(sql).get(...params) as { n?: unknown } | undefined;
  return typeof row?.n === "number" ? row.n : 0;
}

/**
 * The narrow terminal-safe half of `workflow evidence`: record ONLY the missing
 * `delivery.compound` (and its optional `merge`) of a completed development
 * plan header. The close already left the registry; this path never recreates
 * membership, never reopens the lifecycle and never touches a plan row. It is
 * the repair the discard promotion gate names, under the header revision CAS and
 * one auditable receipt, because a hand-built or imported terminal header can
 * carry Done rows without the delivery block the close would have required.
 *
 * Every other promotion gap (a row status/completion record, a delivery kind, a
 * branch anchor, a completion policy) is refused as history or registration:
 * preserving the store as evidence and escalating is the honest disposition.
 */
export async function repairTerminalDeliveryEvidence(
  context: ExecutionContext,
  input: {
    workflowId: string;
    expectedRevision?: number;
    reason: string;
    operationId: string;
    delivery: WorkflowDeliveryEvidence;
  },
): Promise<ExecutionReceipt<WorkflowSnapshot>> {
  const caller = context.caller;
  const callerSessionId = caller?.sessionId;
  if (caller?.role !== "coordinator" || caller.workflowId !== input?.workflowId || !isNonEmptyString(callerSessionId)) {
    throw new ExecutionError(
      "execution.scope-mismatch",
      `terminal delivery evidence requires an acquired coordinator identity addressing the selected workflow, and the caller ` +
        `is role ${JSON.stringify(caller?.role)} of workflow ${JSON.stringify(caller?.workflowId ?? null)} (session ` +
        `${isNonEmptyString(callerSessionId) ? JSON.stringify(callerSessionId) : "none"}) - rerun from the acquired ` +
        `coordinator session of ${JSON.stringify(input?.workflowId)}`,
    );
  }
  const { workflowId } = input;
  const expectedRevision = input.expectedRevision;
  if (
    !isNonEmptyString(workflowId) || !isNonEmptyString(input.reason) || !isNonEmptyString(input.operationId) ||
    !isPlainObject(input.delivery) ||
    (expectedRevision !== undefined && (!Number.isSafeInteger(expectedRevision) || expectedRevision < 1))
  ) {
    throw new CoordinationError(
      "coordination.invalid-input",
      "workflowId, a non-empty reason, an operationId, a delivery object, and an optional positive expectedRevision are " +
        "required - supply them and rerun the terminal delivery repair",
    );
  }
  // Only the two members the development delivery rule consults are admitted:
  // a terminal plan records no iteration delivery line, so head_ref/base_sha/
  // head_sha/delivery_close have no meaning here.
  // see packages/engine/src/domains/workflow/workflow.ts
  const unexpected = Object.keys(input.delivery).filter((member) => member !== "compound" && member !== "merge");
  if (unexpected.length > 0) {
    throw terminalEvidenceRefusal(
      "unexpected-member",
      `a terminal delivery repair accepts only 'compound' and 'merge' - refusing member(s) ${unexpected.join(", ")}. ` +
        "Nothing was written.",
    );
  }
  const violations = deliveryEvidenceViolations(input.delivery, `workflow ${workflowId} terminal delivery evidence`);
  if (violations.length > 0) {
    throw new CoordinationError(
      "coordination.invalid-input",
      "the supplied delivery block is malformed; a valid 'compound' (and the optional 'merge') block is required: " +
        "`mstar workflow evidence --workflow <id> --reason <text> --file <absolute-json>`",
      { violations: violations.map((entry) => entry.message) },
    );
  }
  if (input.delivery.compound === undefined) {
    throw terminalEvidenceRefusal(
      "missing-compound",
      "a terminal delivery repair must record the missing compound disposition (`compound: { outcome, reason? }`); " +
        "nothing was written.",
    );
  }
  const requestHash = semanticRequestHash({
    operation: "workflow.evidence",
    address: { workflowId },
    caller,
    intent: { expectedRevision: expectedRevision ?? "current", reason: input.reason, delivery: input.delivery },
  });
  return withExecutionTransaction(context, (tx) => {
    assertActiveExecutionAuthority(
      tx,
      `the execution authority is ${tx.execution.authorityState}; terminal delivery evidence requires an active authority.`,
    );
    const replay = readOperationReplay<WorkflowSnapshot>(tx, {
      operationId: input.operationId,
      requestHash,
      workflowId,
      planId: null,
      token: { kind: "root", key: [] },
    });
    if (replay !== null) {
      const { operationRecovery, ...recorded } = replay;
      return { ...recorded, ...(operationRecovery === undefined ? {} : { recovery: operationRecovery }) };
    }
    const header = requireWorkflowState(tx, workflowId);
    const state = header.state;
    const snapshot = state as unknown as WorkflowSnapshot;
    if (!isTerminalSnapshot(snapshot) || tx.db.prepare("select 1 as present from execution_registry where workflow_id = ?").get(workflowId) !== undefined) {
      throw terminalEvidenceRefusal(
        "not-terminal",
        `workflow ${workflowId} is not a terminal, unregistered lifecycle. Record delivery evidence through the ordinary ` +
          "ACTIVE coordinator route (omit --reason), or finish the lifecycle with `mstar workflow close`.",
      );
    }
    if (state.status !== "completed") {
      throw terminalEvidenceRefusal(
        "not-completed",
        `workflow ${workflowId} is '${String(state.status)}': a failed or stopped lifecycle promoted nothing, so it needs no ` +
          "delivery evidence and is discarded directly. Nothing was written.",
      );
    }
    if (state.type !== "plan" || state.delivery_kind !== "development") {
      throw terminalEvidenceRefusal(
        "unrepairable",
        `workflow ${workflowId} completed without a registered 'development' delivery kind, so there is no delivery block to ` +
          "repair. Preserve the execution store as evidence and escalate; the discard stays refused.",
      );
    }
    if (expectedRevision !== undefined && header.revision !== expectedRevision) {
      throw new ExecutionError(
        "execution.header-revision-conflict",
        `workflow ${workflowId} header revision is ${header.revision}, not expected revision ${expectedRevision}; ` +
          "re-read `mstar status validate` and retry with its listed revision",
      );
    }
    const storedDelivery = isPlainObject(state.delivery) ? state.delivery : {};
    // The repair is admissible only while the delivery block is the WHOLE gap:
    // a row status/completion record, a delivery kind or a branch anchor is
    // history/registration, so filling the block would not promote the lifecycle
    // and the honest disposition is preserve-and-escalate.
    // see skills/mstar-artifacts/references/plan-workflow-lifecycle-contract.md
    const rows = readDiscardRows(tx, workflowId);
    const openGaps = promotionMissing(snapshot, rows);
    // see packages/commands/src/families/workflow.ts (already-recorded promotionGaps):
    // a corrected document can add only the missing compound, so any remaining
    // gap leaves no admissible replacement payload; the refusal publishes that
    // fact with the members it found.
    const promotionGaps = openGaps.filter((entry) => !entry.startsWith("delivery.compound"));
    const repairable =
      promotionGaps.length === 0
      && (openGaps.length > 0
        || storedDelivery.compound === undefined
        || (input.delivery.merge !== undefined && storedDelivery.merge === undefined));
    // Per-field: a terminal repair fills only ABSENT fields. An existing merge is
    // preserved when the payload supplies just the missing compound; naming an
    // already recorded field is the overwrite this repair never performs.
    // see skills/mstar-artifacts/references/plan-workflow-lifecycle-contract.md
    const overwritten = (["compound", "merge"] as const).filter(
      (member) => input.delivery[member] !== undefined && storedDelivery[member] !== undefined,
    );
    // The stored block names compound even when the refusal's overwritten members do
    // not; the command needs that presence to know whether a merge-only retry is spent.
    // see packages/commands/src/families/workflow.ts (already-recorded continuation)
    const recorded = (["compound", "merge"] as const).filter((member) => storedDelivery[member] !== undefined);
    if (overwritten.length > 0) {
      throw terminalEvidenceRefusal(
        "already-recorded",
        `workflow ${workflowId} already records ${overwritten.join(", ")}; a terminal delivery repair fills only absent ` +
          "fields and never overwrites recorded evidence. Nothing was written.",
        // see packages/commands/src/families/workflow.ts (already-recorded continuation):
        // the caller cannot see the stored block, and which member is recorded
        // decides whether a corrected document can progress at all.
        { members: overwritten, recorded, promotionGaps },
      );
    }
    if (!repairable) {
      throw terminalEvidenceRefusal(
        "unrepairable",
        `workflow ${workflowId} has non-delivery promotion gaps: ${openGaps.join("; ")}. The delivery block alone would ` +
          "not promote a terminal header. Preserve the execution store as evidence and escalate; the discard stays refused. " +
          "Nothing was written.",
        { missing: openGaps },
      );
    }
    const now = new Date().toISOString();
    const nextState: Record<string, unknown> = {
      ...state,
      delivery: { ...storedDelivery, ...input.delivery },
      updated_at: now,
    };
    const remaining = promotionMissing(nextState as unknown as WorkflowSnapshot, rows);
    if (remaining.length > 0) {
      throw terminalEvidenceRefusal(
        "unrepairable",
        `the delivery block alone does not promote workflow ${workflowId} - remaining: ${remaining.join("; ")}. These are ` +
          "registration or lifecycle facts a terminal header never rewrites. Preserve the execution store as evidence and " +
          "escalate; the discard stays refused. Nothing was written.",
        { missing: remaining },
      );
    }
    tx.db
      .prepare("update execution_workflows set revision = revision + 1, state_json = ?, updated_at = ? where workflow_id = ? and revision = ?")
      .run(JSON.stringify(nextState), now, workflowId, header.revision);
    tx.db.prepare("update execution_meta set revision = revision + 1, root_updated_at = ? where id = 1").run(now);
    tx.db.prepare("update store_meta set revision = revision + 1 where id = 1").run();
    // The repair stops nobody: the terminal header is already unregistered and no
    // coordinator row is revoked, so there is no attestation to resolve from and
    // `resolvedFrom` stays empty rather than naming paths nothing sourced. The
    // caller identity, reason and this receipt's instant are the provenance.
    // see docs/specs/architecture/store-authority.md (terminal delivery repair)
    const provenance: ExecutionReceiptRecovery = {
      outcome: "applied",
      target: { workflowId },
      applied: [`execution_workflows(${workflowId}) delivery.compound recorded on the terminal header`],
      unresolved: [],
      resolvedFrom: [],
      warnings: [],
      commitState: "committed",
    };
    const receipt: ExecutionRead<WorkflowSnapshot> = {
      data: nextState as unknown as WorkflowSnapshot,
      token: executionRootTokenOf(tx),
      storeId: tx.storeId,
      epoch: tx.epoch,
      actor_session_id: callerSessionId,
      reason: input.reason,
      operationRecovery: provenance,
    };
    // NOT slim: the recorded snapshot is what an identical retry replays, and
    // the retention stays lifecycle-bounded (the discard prunes these later).
    // see packages/engine/src/domains/workflow/execution-store.ts
    writeOperationReceipt(tx, { operationId: input.operationId, requestHash, workflowId, planId: null, receipt, now });
    const { operationRecovery, ...recordedReceipt } = receipt;
    return {
      ...recordedReceipt,
      operationId: input.operationId,
      replayed: false,
      ...(operationRecovery === undefined ? {} : { recovery: operationRecovery }),
    };
  });
}

function terminalEvidenceRefusal(
  cause: "not-terminal" | "not-completed" | "unrepairable" | "already-recorded" | "unexpected-member" | "missing-compound",
  message: string,
  details: Record<string, unknown> = {},
): ExecutionError {
  return new ExecutionError("workflow.evidence-terminal-refused", message, { cause, ...details });
}
