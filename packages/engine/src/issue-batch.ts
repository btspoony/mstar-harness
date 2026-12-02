import { createHash } from "node:crypto";
import { ISSUE_REF_PATTERN, type CollaborationStoreHandle } from "./collaboration-store.js";
import { advanceCollaborationRevision } from "./collaboration-operations.js";
import { resolveCollaborationLocation } from "./collaboration-identity.js";
import { withCollaborationWrite } from "./collaboration-store.js";
import { derivedOperationUuid } from "./composite-identity.js";
import {
  IssueError,
  appendOccurrenceOn,
  assertCaptureRequest,
  assertClosureAuthority,
  assertIssueLinkVocabulary,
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
  type CaptureInput,
  type ClosureEvidence,
  type ComposedTransactionRevision,
  type IssueLink,
  type IssueReceipt,
  type IssueTriage,
  type OccurrenceInput,
  type TerminalDisposition,
} from "./issue.js";
import { StoreError, type StoreContext, type StoreDb } from "./store-db.js";

/**
 * One batch manifest carries at most this many operations. The whole manifest,
 * its receipt, every child operation and the transaction's one store-revision
 * advance are one `BEGIN IMMEDIATE`, so the bound is what keeps one replayable
 * document one bounded write; the remote migration batch has its own limit.
 */
export const ISSUE_BATCH_LIMIT = 100;

/** The operation vocabulary of one batch; `delete` is deliberately absent (see `close`). */
export const ISSUE_BATCH_OPS = [
  "add",
  "occurrence",
  "triage",
  "close",
  "reopen",
  "move",
  "link",
  "assign-milestone",
] as const;
export type IssueBatchOpName = (typeof ISSUE_BATCH_OPS)[number];

/** One item's own `IssueReceipt` addressed by its manifest position. */
export type IssueBatchResult = IssueReceipt & { index: number; op: IssueBatchOpName };

export type IssueBatchReceipt = {
  operationId: string;
  actor: string;
  replayed: boolean;
  storeRevision: number;
  results: IssueBatchResult[];
};

/**
 * The normalized manifest. Store-pinned operations carry the manifest-level
 * `expectStore` they were validated against, so the body's CAS has one basis.
 */
type BatchOperation =
  | { op: "add"; capture: CaptureInput }
  | { op: "occurrence"; id: string; occurrence: OccurrenceInput; expect?: number }
  | { op: "triage"; id: string; triage: IssueTriage; expect: number }
  | { op: "close"; id: string; disposition: TerminalDisposition; evidence: ClosureEvidence; expect: number }
  | { op: "reopen"; id: string; reason: string; expect: number }
  | { op: "move"; id: string; projectId: string; reason: string; expect: number; expectedStoreRevision: number }
  | { op: "link"; id: string; link: IssueLink; expect: number }
  | {
      op: "assign-milestone";
      id: string;
      projectId: string;
      milestoneId: string | null;
      reason: string;
      expect: number;
      expectedStoreRevision: number;
    };

function manifestRefusal(message: string, details: Record<string, unknown> = {}): IssueError {
  const error = new IssueError("issue.scope-refused", `${message}; nothing was changed.`);
  error.details = {
    ...details,
    recovery: "Read the manifest shape with `mstar schema --command issue.batch`.",
  };
  return error;
}

function manifestObject(value: unknown, index: number, field?: string): Record<string, unknown> {
  if (value === null || typeof value !== "object" || Array.isArray(value)) {
    throw manifestRefusal(`operations[${index}]${field === undefined ? "" : `.${field}`} must be a JSON object`, {
      index,
      ...(field === undefined ? {} : { field }),
    });
  }
  return value as Record<string, unknown>;
}

function payloadOf<T>(record: Record<string, unknown>, key: string, index: number): T {
  if (record[key] === undefined) {
    throw manifestRefusal(`operations[${index}] requires \`${key}\``, { index, field: key });
  }
  return manifestObject(record[key], index, key) as T;
}

function requiredText(record: Record<string, unknown>, key: string, index: number): string {
  const value = record[key];
  if (typeof value !== "string" || value.trim() === "") {
    throw manifestRefusal(`operations[${index}].${key} must be a nonblank string`, { index, field: key });
  }
  return value.trim();
}

function requiredExpect(record: Record<string, unknown>, index: number): number {
  const value = record.expect;
  if (!Number.isSafeInteger(value) || (value as number) < 0) {
    throw manifestRefusal(`operations[${index}].expect must be the issue revision the operation was planned against`, {
      index,
      field: "expect",
    });
  }
  return value as number;
}

function storeExpectation(expectStore: number | undefined, op: string, index: number): number {
  if (expectStore === undefined) {
    throw manifestRefusal(`operations[${index}] (${op}) pins the store revision: supply the manifest-level expectStore`, {
      index,
      op,
      field: "expectStore",
    });
  }
  return expectStore;
}

function operationOf(value: unknown, index: number, expectStore: number | undefined): BatchOperation {
  const record = manifestObject(value, index);
  switch (record.op) {
    case "add":
      return { op: "add", capture: payloadOf<CaptureInput>(record, "capture", index) };
    case "occurrence":
      return {
        op: "occurrence",
        id: requiredText(record, "id", index),
        occurrence: payloadOf<OccurrenceInput>(record, "occurrence", index),
        ...(record.expect === undefined ? {} : { expect: requiredExpect(record, index) }),
      };
    case "triage":
      return {
        op: "triage",
        id: requiredText(record, "id", index),
        triage: payloadOf<IssueTriage>(record, "triage", index),
        expect: requiredExpect(record, index),
      };
    case "close":
      return {
        op: "close",
        id: requiredText(record, "id", index),
        // The disposition vocabulary and its evidence rule are the engine's
        // (`assertTerminalDisposition` / `assertClosureAuthority`), so a wrong
        // disposition names the repair instead of a generic shape refusal.
        disposition: requiredText(record, "disposition", index) as TerminalDisposition,
        evidence: payloadOf<ClosureEvidence>(record, "evidence", index),
        expect: requiredExpect(record, index),
      };
    case "reopen":
      return {
        op: "reopen",
        id: requiredText(record, "id", index),
        reason: requiredText(record, "reason", index),
        expect: requiredExpect(record, index),
      };
    case "move":
      return {
        op: "move",
        id: requiredText(record, "id", index),
        projectId: requiredText(record, "projectId", index),
        reason: requiredText(record, "reason", index),
        expect: requiredExpect(record, index),
        expectedStoreRevision: storeExpectation(expectStore, record.op, index),
      };
    case "link":
      return {
        op: "link",
        id: requiredText(record, "id", index),
        link: payloadOf<IssueLink>(record, "link", index),
        expect: requiredExpect(record, index),
      };
    case "assign-milestone": {
      const milestoneId = record.milestoneId;
      if (milestoneId !== null && (typeof milestoneId !== "string" || milestoneId.trim() === "")) {
        throw manifestRefusal(`operations[${index}].milestoneId must be a nonblank milestone id or null`, {
          index,
          field: "milestoneId",
        });
      }
      return {
        op: "assign-milestone",
        id: requiredText(record, "id", index),
        projectId: requiredText(record, "projectId", index),
        milestoneId: milestoneId as string | null,
        reason: requiredText(record, "reason", index),
        expect: requiredExpect(record, index),
        expectedStoreRevision: storeExpectation(expectStore, record.op, index),
      };
    }
    default:
      throw manifestRefusal(
        `operations[${index}].op ${JSON.stringify(record.op)} is not one of ${ISSUE_BATCH_OPS.join(", ")}`,
        { index, field: "op", supported: [...ISSUE_BATCH_OPS] },
      );
  }
}

function manifestOf(value: unknown): { expectStore?: number; operations: BatchOperation[] } {
  if (value === null || typeof value !== "object" || Array.isArray(value)) {
    throw manifestRefusal("the batch manifest must be a JSON object");
  }
  const record = value as Record<string, unknown>;
  if (record.version !== 1) throw manifestRefusal("the batch manifest version must be 1", { field: "version" });
  const rawExpectStore = record.expectStore;
  if (rawExpectStore !== undefined && (!Number.isSafeInteger(rawExpectStore) || (rawExpectStore as number) < 0)) {
    throw manifestRefusal("expectStore must be a non-negative integer store revision", { field: "expectStore" });
  }
  const expectStore = rawExpectStore as number | undefined;
  const operations = record.operations;
  if (!Array.isArray(operations) || operations.length === 0) {
    throw manifestRefusal("operations must be a non-empty array", { field: "operations" });
  }
  if (operations.length > ISSUE_BATCH_LIMIT) {
    throw manifestRefusal(`operations carries ${operations.length} items; one batch carries at most ${ISSUE_BATCH_LIMIT}`, {
      field: "operations",
      limit: ISSUE_BATCH_LIMIT,
    });
  }
  return {
    ...(expectStore === undefined ? {} : { expectStore }),
    operations: operations.map((operation, index) => operationOf(operation, index, expectStore)),
  };
}

function issueBatchRequestHash(
  actor: string,
  batch: { expectStore?: number; operations: readonly BatchOperation[] },
): string {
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
 * `$<index>` names the issue an earlier operation in this manifest produced; a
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

function runBatchOperation(
  db: StoreDb,
  operation: BatchOperation,
  index: number,
  batch: { operationId: string; actor: string },
  composed: ComposedTransactionRevision,
  results: readonly IssueBatchResult[],
): IssueBatchResult {
  let issueId: string | null = null;
  try {
    const child: AuthorizedIssueMutation = {
      operationId: derivedOperationUuid(`issue-batch:${batch.operationId}:${index}`),
      actor: batch.actor,
    };
    if (operation.op === "add") {
      // The public capture route validates the request before it owns a
      // transaction; the batch is that transaction, so it runs the same rules
      // per item and refuses with the item's index.
      assertCaptureRequest(operation.capture);
      return { index, op: operation.op, ...captureIssueOn(db, operation.capture, child, composed) };
    }
    const id = resolveBatchId(db, operation.id, results, index);
    issueId = id;
    const mutation = { ...child, expectedRevision: operation.expect };
    switch (operation.op) {
      case "occurrence":
        requireOptionalRevision(db, id, operation.expect);
        return { index, op: operation.op, ...appendOccurrenceOn(db, id, operation.occurrence, child, composed) };
      case "triage":
        return { index, op: operation.op, ...triageIssueOn(db, id, operation.triage, mutation, composed) };
      case "close":
        assertTerminalDisposition(operation.disposition);
        assertClosureAuthority(operation.disposition, operation.evidence);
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
            { ...mutation, expectedStoreRevision: operation.expectedStoreRevision },
            composed,
          ),
        };
      case "link":
        assertIssueLinkVocabulary(operation.link);
        return { index, op: operation.op, ...linkIssueOn(db, id, operation.link, mutation, composed) };
      case "assign-milestone":
        return {
          index,
          op: operation.op,
          ...assignIssueMilestoneOn(
            db,
            id,
            { projectId: operation.projectId, milestoneId: operation.milestoneId, reason: operation.reason },
            { ...mutation, expectedStoreRevision: operation.expectedStoreRevision },
            composed,
          ),
        };
    }
  } catch (error) {
    // The batch is atomic, so a refusal names the item that stopped it while the
    // transaction's rollback leaves every earlier item unwritten.
    if (error instanceof IssueError) error.details = { ...error.details, index, op: operation.op, issueId };
    throw error;
  }
}

/**
 * Apply one manifest of local issue mutations in ONE collaboration transaction:
 * a batch receipt, a single store-revision advance, deterministic child
 * operation ids and `$<index>` references to earlier results. Any item's
 * refusal rolls back every item and the batch row, and re-running the recorded
 * operation id answers the recorded receipt.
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
  const batch = manifestOf(manifest);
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
    const composed: ComposedTransactionRevision = {
      entryStoreRevision,
      committedStoreRevision: advanceCollaborationRevision(handle),
    };
    const results: IssueBatchResult[] = [];
    for (const [index, operation] of batch.operations.entries()) {
      results.push(runBatchOperation(db, operation, index, mutation, composed, results));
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
