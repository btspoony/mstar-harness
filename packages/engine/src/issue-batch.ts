import { createHash } from "node:crypto";
import { ISSUE_REF_PATTERN, type CollaborationStoreHandle } from "./collaboration-store.js";
import { frozenMoveRefusal } from "./cross-authority-move.js";
import { advanceCollaborationRevision } from "./collaboration-operations.js";
import { resolveCollaborationLocation } from "./collaboration-identity.js";
import { withCollaborationWrite } from "./collaboration-store.js";
import { derivedOperationUuid } from "./composite-identity.js";
import {
  parseIssueBatch,
  type IssueBatchManifest,
  type IssueBatchOperation,
} from "./issue-payload-schema.js";
import {
  IssueError,
  appendOccurrenceOn,
  assertIssueStoreActive,
  assertIssueWriteSeat,
  assertTerminalDisposition,
  assignIssueMilestoneOn,
  captureIssueOn,
  closeIssueOn,
  entryStoreRevisionOf,
  linkIssueOn,
  lookupOperation,
  moveIssueOn,
  recordOperation,
  replayOrConflict,
  reopenIssueOn,
  triageIssueOn,
  type AuthorizedIssueMutation,
  type IssueReceipt,
} from "./issue.js";
import { StoreError, type StoreContext, type StoreDb } from "./store-db.js";

/** One item's own `IssueReceipt` addressed by its manifest position. */
export type IssueBatchResult = IssueReceipt & { index: number; op: IssueBatchOperation["op"] };

export type IssueBatchReceipt = {
  operationId: string;
  actor: string;
  replayed: boolean;
  storeRevision: number;
  results: IssueBatchResult[];
};

function issueBatchRequestHash(actor: string, batch: IssueBatchManifest): string {
  // The pin is part of the request: adding, changing or dropping `expectStore`
  // under one operation id is a different request, never a replay. `null` keeps
  // "absent" distinct from every revision number.
  const pin = batch.expectStore === undefined ? null : batch.expectStore;
  return createHash("sha256")
    .update(`issueBatch\n${JSON.stringify({ actor, expectStore: pin, operations: batch.operations })}`, "utf8")
    .digest("hex");
}

function referenceRefusal(reference: string, index: number, detail: string): IssueError {
  const error = new IssueError("issue.not-found", `operations[${index}].id ${detail}; nothing was changed.`);
  error.details = { reference, index };
  return error;
}

/**
 * `$<index>` names the issue an earlier add in this manifest produced; a
 * portable `mstar:issue:<uuid>` reference resolves against the local rows;
 * anything else is a display id the composing body resolves (and refuses).
 */
function resolveBatchId(
  db: StoreDb,
  reference: string,
  results: readonly IssueBatchResult[],
  index: number,
): string {
  const id = reference.trim();
  if (id === "") throw referenceRefusal(reference, index, "must name an issue");
  const positional = /^\$(\d+)$/.exec(id);
  if (positional !== null) {
    const position = Number(positional[1]);
    const produced = position < index ? results[position] : undefined;
    if (produced === undefined) {
      throw referenceRefusal(
        id,
        index,
        `names \`${id}\`, which is not an earlier operation of this manifest; an add must precede the reference`,
      );
    }
    if (produced.op !== "add") {
      const error = new IssueError(
        "issue.scope-refused",
        `operations[${index}].id \`${id}\` names operations[${position}], which is a ${produced.op}; ` +
          `only an add produces a new issue to reference; nothing was changed.`,
      );
      error.details = { reference: id, index, targetIndex: position, targetOp: produced.op };
      throw error;
    }
    return produced.issueId;
  }
  if (ISSUE_REF_PATTERN.test(id)) {
    const row = db.prepare("select id from issues where issue_ref = ?").get(id) as { id: string } | undefined;
    if (row === undefined) throw referenceRefusal(id, index, `names ${id}, which no local issue carries`);
    return row.id;
  }
  return id;
}

/**
 * `occurrence` has never required a revision, but a batch that supplies one
 * means it: a stale expectation refuses before the observation is appended,
 * exactly like the CAS the other composing bodies enforce. A missing issue is
 * left to the body's own `issue.not-found`.
 */
function requireOptionalRevision(db: StoreDb, issueId: string, expected: number | undefined): void {
  if (expected === undefined) return;
  const row = db.prepare("select revision from issues where id = ?").get(issueId) as { revision: number } | undefined;
  if (row !== undefined && row.revision !== expected) {
    throw new IssueError(
      "issue.revision-conflict",
      `expectedRevision ${expected} does not match issue revision ${row.revision}; nothing was changed.`,
    );
  }
}

/**
 * The store revision a store-pinned item compares against. The manifest schema
 * already requires `expectStore` beside every move and assign-milestone, so the
 * remaining branch is unreachable from a validated manifest.
 */
function pinnedStoreRevision(manifest: IssueBatchManifest): number {
  if (manifest.expectStore === undefined) {
    throw new IssueError(
      "issue.invalid-payload",
      "expectStore is required when the manifest moves an issue or assigns a milestone",
    );
  }
  return manifest.expectStore;
}

function runBatchOperation(
  db: StoreDb,
  operation: IssueBatchOperation,
  index: number,
  batch: { operationId: string; actor: string },
  manifest: IssueBatchManifest,
  composed: IssueBatchResultComposed,
  results: readonly IssueBatchResult[],
): IssueBatchResult {
  let issueId: string | null = null;
  try {
    const child: AuthorizedIssueMutation = {
      operationId: derivedOperationUuid(`issue-batch:${batch.operationId}:${index}`),
      actor: batch.actor,
    };
    if (operation.op === "add") {
      return { index, op: operation.op, ...captureIssueOn(db, operation.capture, child, composed) };
    }
    const id = resolveBatchId(db, operation.id, results, index);
    issueId = id;
    const mutation = { ...child, expectedRevision: "expect" in operation ? operation.expect : undefined };
    switch (operation.op) {
      case "occurrence":
        requireOptionalRevision(db, id, operation.expect);
        return { index, op: operation.op, ...appendOccurrenceOn(db, id, operation.occurrence, child, composed) };
      case "triage":
        return { index, op: operation.op, ...triageIssueOn(db, id, operation.triage, mutation, composed) };
      case "close":
        assertTerminalDisposition(operation.disposition);
        return {
          index,
          op: operation.op,
          ...closeIssueOn(db, id, operation.disposition, operation.evidence, mutation, composed),
        };
      case "reopen":
        return { index, op: operation.op, ...reopenIssueOn(db, id, { reason: operation.reason }, mutation, composed) };
      case "move":
        return {
          index,
          op: operation.op,
          ...moveIssueOn(
            db,
            id,
            { projectId: operation.projectId, reason: operation.reason },
            { ...mutation, expectedStoreRevision: pinnedStoreRevision(manifest) },
            composed,
          ),
        };
      case "link":
        return { index, op: operation.op, ...linkIssueOn(db, id, operation.link, mutation, composed) };
      case "assign-milestone":
        return {
          index,
          op: operation.op,
          ...assignIssueMilestoneOn(
            db,
            id,
            { projectId: operation.projectId, milestoneId: operation.milestoneId, reason: operation.reason },
            { ...mutation, expectedStoreRevision: pinnedStoreRevision(manifest) },
            composed,
          ),
        };
    }
  } catch (error) {
    // The batch is atomic, so a refusal names the item that stopped it while the
    // transaction's rollback leaves every earlier item unwritten. A lane trigger
    // abort is a raw driver error, so it becomes the frozen-move refusal first,
    // exactly as the single-item path maps it; both refusal classes then keep
    // their own code and details and only gain the item position.
    const refusal =
      error instanceof IssueError || error instanceof StoreError ? error : frozenMoveRefusal(db, error, issueId ?? undefined);
    if (refusal === null) throw error;
    refusal.details = { ...refusal.details, index, op: operation.op, issueId };
    throw refusal;
  }
}

type IssueBatchResultComposed = Parameters<typeof appendOccurrenceOn>[4];

/**
 * Apply one manifest of local issue mutations in ONE collaboration transaction:
 * a batch receipt, a single store-revision advance, deterministic child
 * operation ids and `$<index>` references to earlier results. The whole
 * manifest is validated before the lane opens; any item's refusal rolls back
 * every item and the batch row, and re-running the recorded operation id
 * answers the recorded receipt.
 */
export async function batchIssues(
  context: StoreContext,
  manifest: unknown,
  mutation: { operationId: string; actor: string },
): Promise<IssueBatchReceipt> {
  assertIssueWriteSeat(mutation.actor);
  if (typeof mutation.operationId !== "string" || mutation.operationId.trim() === "") {
    throw new IssueError("issue.invalid-operation-id", "operationId must be a non-empty string");
  }
  const batch = parseIssueBatch(manifest);
  if (resolveCollaborationLocation(context).mode === "remote") {
    throw new StoreError(
      "collaboration.mode-unavailable",
      "A local issue batch composes local write bodies in one transaction; under remote issue authority there is no local " +
        "transaction to hold them, so nothing was changed. Use the single-item remote verbs.",
    );
  }
  const hash = issueBatchRequestHash(mutation.actor, batch);
  return withCollaborationWrite(context, (handle: CollaborationStoreHandle) => {
    const db = handle.db;
    assertIssueStoreActive(db);
    const recorded = lookupOperation(db, mutation.operationId);
    if (recorded !== undefined) return { ...replayOrConflict<IssueBatchReceipt>(recorded, hash), replayed: true };

    const entryStoreRevision = entryStoreRevisionOf(db);
    if (batch.expectStore !== undefined && batch.expectStore !== entryStoreRevision) {
      const error = new IssueError(
        "milestone.revision-conflict",
        `expectStore ${batch.expectStore} does not match the current store revision ${entryStoreRevision}; nothing was changed.`,
      );
      error.details = {
        expectStore: batch.expectStore,
        storeRevision: entryStoreRevision,
        recovery:
          "Read the current store revision with `mstar issue list`, then reissue the same manifest with that expectStore " +
          "under a fresh --operation-id.",
      };
      throw error;
    }
    const composed: IssueBatchResultComposed = {
      entryStoreRevision,
      committedStoreRevision: advanceCollaborationRevision(handle),
    };
    const results: IssueBatchResult[] = [];
    for (const [index, operation] of batch.operations.entries()) {
      results.push(runBatchOperation(db, operation, index, mutation, batch, composed, results));
    }
    const receipt: IssueBatchReceipt = {
      operationId: mutation.operationId,
      actor: mutation.actor,
      replayed: false,
      storeRevision: composed.committedStoreRevision,
      results,
    };
    recordOperation(db, mutation.operationId, hash, receipt, new Date().toISOString());
    return receipt;
  });
}
