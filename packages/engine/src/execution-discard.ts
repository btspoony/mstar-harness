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
import { rowCoordinationOf, rowStatusOf } from "./coordination-transitions.js";
import { isPlainObject } from "./coordination-write.js";
import type { PlanRow } from "./status.js";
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
