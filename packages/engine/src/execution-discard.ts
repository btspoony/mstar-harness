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
 */
import { provisionRecoveryDocument } from "./activation-provisioning.js";
import { rowCoordinationOf, rowStatusOf } from "./coordination-transitions.js";
import { CoordinationError, isNonEmptyString, isPlainObject } from "./coordination-write.js";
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
import { StoreError } from "./store-db.js";
import { validateRecoveryAttestation } from "./store-activation.js";
import {
  consultDeliveryEvidence,
  isTerminalSnapshot,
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
  /** The workflow header (`execution_workflows.state_json`). */
  header: WorkflowSnapshot;
  /** The header's `execution_plans` rows. */
  rows: readonly PlanRow[];
  /** An `execution_registry` row still names the workflow. */
  registryPresent: boolean;
  /** Operation ids of the `prepared` `execution_collaboration_intents` rows naming this workflow. */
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
    return {
      code: "workflow.discard-not-terminal",
      message:
        `Workflow '${header.id}' cannot be discarded: ${reasons.join(" and ")} - finish the lifecycle through ` +
        `\`mstar status workflow-close --workflow ${header.id}\`, then retry.`,
      details: { workflow_id: header.id, status: String(header.status), registry_present: facts.registryPresent },
    };
  }
  const missing = promotionMissing(header, facts.rows);
  if (missing.length > 0) {
    const kind = header.type === "iteration" ? "iteration" : header.delivery_kind ?? header.type;
    return {
      code: "workflow.discard-promotion-missing",
      message:
        `Workflow '${header.id}' completed without the promotion its '${kind}' lifecycle requires - missing: ` +
        `${missing.join("; ")}. Record the absent facts and retry: \`mstar workflow evidence --workflow <id> --file ` +
        "<payload.json>` for the delivery block, and the ordinary plan operation for a row that is not Done.",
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
 * The named absent promotion facts, read from what the close already stored.
 * Delivery facts come from the same rule the close consulted; the row facts are
 * the stored statuses, plus the completion record the close itself wrote.
 */
function promotionMissing(header: WorkflowSnapshot, rows: readonly PlanRow[]): string[] {
  const missing: string[] = [];
  if (header.status !== "completed") return missing;
  if (header.type === "plan") {
    // The close consulted the same rule, which stays silent on a terminal header
    // without a recognized kind (accepted legacy history). Discard cannot inherit
    // that silence: the deletion would take a lifecycle whose delivery never
    // declared what it was, so the kind itself is the missing fact.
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
  const requiresCompletion = header.type === "iteration" || header.delivery_kind === "verification/report-only";
  for (const row of rows) {
    const name = `plans[${String(row.id ?? row.plan_id ?? "?")}]`;
    const status = rowStatusOf(row);
    // Independent facts: an unfinished row and a row the close never recorded are
    // two gaps, and an operator who fixes the status must not meet the second one
    // on the next attempt.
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
  return isPlainObject(completion) && isPlainObject(completion.qc) && isPlainObject(completion.acceptance);
}

/**
 * One committed discard: the promotion boundary of `discardRefusal` re-read
 * from the store, then one transaction that deletes the workflow's own
 * execution rows and keeps nothing but this operation's receipt.
 *
 * Replay is resolved BEFORE the header read, because the successful delete
 * removes the very header a retry would address: an identical retry replays the
 * recorded receipt, and a different operation id meets `workflow.discard-unknown`.
 * The terminal header revision is the CAS `--expect` names; when omitted the
 * revision this transaction locked is used.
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
    operation: "workflow.discard",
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
    const discarded = {
      plans: countRows(tx, "select count(*) as n from execution_plans where workflow_id = ?", workflowId),
      sessions: countRows(tx, "select count(*) as n from execution_sessions where workflow_id = ?", workflowId),
      inputs: countRows(tx, "select count(*) as n from execution_inputs where workflow_id = ?", workflowId),
      receipts: countRows(
        tx,
        "select count(*) as n from execution_operations where workflow_id = ? and (epoch != ? or operation_id != ?)",
        workflowId,
        tx.epoch,
        operationId,
      ),
    };
    // Child rows first: execution_inputs references execution_plans, and the
    // registry references the header. The registry residue a terminal header
    // must not carry is deleted by `recordRootMembershipLoss`, which is also
    // the membership change that advances the root revision.
    tx.db.prepare("delete from execution_inputs where workflow_id = ?").run(workflowId);
    tx.db.prepare("delete from execution_integration_leases where workflow_id = ?").run(workflowId);
    tx.db.prepare("delete from execution_sessions where workflow_id = ?").run(workflowId);
    tx.db.prepare("delete from execution_plans where workflow_id = ?").run(workflowId);
    recordRootMembershipLoss(tx, { workflowId, now });
    tx.db.prepare("delete from execution_workflows where workflow_id = ?").run(workflowId);
    tx.db.prepare("update store_meta set revision = revision + 1 where id = 1").run();
    // A terminal header holds no ACTIVE coordinator row to stop, so the
    // recovery-scope authorization is operator + reason, exactly as reopen
    // records it.
    const attestation = validateRecoveryAttestation(
      provisionRecoveryDocument({
        actor: callerSessionId,
        authorizationRef: operationId,
        attestedAt: now,
        stoppedSessions: [],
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
        { path: "attestation.stoppedSessions", source: "none" },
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
    pruneWorkflowOperationReceipts(tx, workflowId, operationId);
    const { operationRecovery, ...recorded } = receipt;
    return {
      ...recorded,
      operationId,
      replayed: false,
      ...(operationRecovery === undefined ? {} : { recovery: operationRecovery }),
    };
  });
}

/** The addressed header, or `workflow.discard-unknown` once it has left the store. */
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

/** The stored plan rows, merged with the coordination block `discardRefusal` reads. */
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
