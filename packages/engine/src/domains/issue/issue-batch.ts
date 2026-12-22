import { createHash, randomUUID } from "node:crypto";
import {
  ISSUE_REF_PATTERN,
  advanceCollaborationRevision,
  withCollaborationWrite,
  type CollaborationStoreHandle,
} from "../../kernel/collaboration-store.js";
import { resolveCollaborationLocation } from "../../kernel/collaboration-identity.js";
import { derivedOperationUuid } from "../../kernel/composite-identity.js";
import {
  StoreError,
  frozenMoveRefusal,
  nowRfc3339,
  occurrenceColumns,
  parseIssueBatch,
  type IssueBatchManifest,
  type IssueBatchOperation,
  type IssueBatchPayloadError,
  type StoreContext,
  type StoreDb,
} from "../../kernel/contracts.js";
import type {
  RemoteIssue,
  RemoteIssueBatchAdmissionItem,
  RemoteIssueBatchItemInput,
  RemoteIntentState,
  RemoteSnapshotProject,
} from "../collaboration/collaboration-remote.js";
import {
  IssueError,
  TERMINAL,
  appendOccurrenceOn,
  assertIssueStoreActive,
  assertIssueWriteSeat,
  assertObservedMultiPlanAcceptance,
  assertTerminalDisposition,
  assignIssueMilestoneOn,
  captureIssueOn,
  closeIssueOn,
  closedRemoteSubject,
  entryStoreRevisionOf,
  frozenOccurrenceMatches,
  genesisIssueSubject,
  linkIssueOn,
  linkedSubject,
  lookupOperation,
  observedPlanTargets,
  occurrenceSubject,
  patchedFields,
  recordOperation,
  replayOrConflict,
  reopenIssueOn,
  requireExpectedRevision,
  terminalTransitionRefusal,
  triageIssueOn,
  type AuthorizedIssueMutation,
  type IssueReceipt,
} from "./issue.js";

/** One item's own `IssueReceipt` addressed by its manifest position. */
export type IssueBatchResult = IssueReceipt & { index: number; op: IssueBatchOperation["op"] };

export type IssueBatchReceipt = {
  operationId: string;
  actor: string;
  replayed: boolean;
  storeRevision: number;
  results: IssueBatchResult[];
};

/** Per-operation mapping recorded inside a remote issue batch admission receipt. */
export type RemoteIssueBatchResult = IssueReceipt & {
  index: number;
  op: IssueBatchOperation["op"];
  operationId: string;
  issueRef: string;
  state: RemoteIntentState;
};

/** Admission receipt returned by `batchIssues` in `remote` mode (issues no send permit). */
export type RemoteIssueBatchReceipt = {
  kind: "admitted";
  operationId: string;
  actor: string;
  replayed: boolean;
  storeRevision: number;
  generation: number;
  observationRevision: number;
  batchId: string | null;
  attemptId: string | null;
  state: RemoteIntentState | "partial";
  items: readonly RemoteIssueBatchAdmissionItem[];
  results: RemoteIssueBatchResult[];
  nextStep: string;
};

function issueBatchRequestHash(actor: string, batch: IssueBatchManifest): string {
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

function pinnedStoreRevision(manifest: IssueBatchManifest): number {
  if (manifest.expectStore === undefined) {
    throw new IssueError(
      "issue.invalid-payload",
      "expectStore is required when the manifest assigns a milestone",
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
      case "link":
        return { index, op: operation.op, ...linkIssueOn(db, id, operation.link, mutation, composed) };
      case "assign-milestone":
        return {
          index,
          op: operation.op,
          ...assignIssueMilestoneOn(
            db,
            id,
            { milestoneId: operation.milestoneId, reason: operation.reason },
            { ...mutation, expectedStoreRevision: pinnedStoreRevision(manifest) },
            composed,
          ),
        };
    }
  } catch (error) {
    const refusal =
      error instanceof IssueError || error instanceof StoreError ? error : frozenMoveRefusal(db, error, issueId ?? undefined);
    if (refusal === null) throw error;
    refusal.details = { ...refusal.details, index, op: operation.op, issueId };
    throw refusal;
  }
}

type IssueBatchResultComposed = Parameters<typeof appendOccurrenceOn>[4];

function findRemoteMoveRefusal(manifest: unknown): IssueError | null {
  if (manifest === null || typeof manifest !== "object" || Array.isArray(manifest)) return null;
  const operations = (manifest as Record<string, unknown>).operations;
  if (!Array.isArray(operations)) return null;
  const moveIndex = operations.findIndex(
    (entry) =>
      entry !== null &&
      typeof entry === "object" &&
      !Array.isArray(entry) &&
      (entry as Record<string, unknown>).op === "move",
  );
  if (moveIndex < 0) return null;
  const recovery =
    "Cross-authority move is strictly single-item and is not accepted inside a remote issue batch. " +
    "Remove the move operation from this manifest and run `mstar issue move --id <id> --to-authority <repo-key> " +
    "--expect <issue-revision> --expect-store <store-revision> --operation-id <id> --actor project-manager " +
    "--payload '{\"reason\":\"<text>\"}'` separately.";
  const error = new IssueError(
    "issue.scope-refused",
    `operations[${moveIndex}].op \`move\` is not permitted inside a remote issue batch; nothing was changed. ${recovery}`,
  );
  error.details = { index: moveIndex, op: "move", recovery };
  return error;
}

type VirtualRemoteIssue = {
  issueRef: string;
  eventKind: "issue-create" | "issue-replace";
  target: string | null;
  expectedHeads: readonly string[];
  operationId: string;
  initialSubject: Record<string, unknown> | null;
  subject: Record<string, unknown>;
  indices: number[];
  touched: boolean;
};

function subjectRevision(subject: Record<string, unknown>): number {
  return Number((subject.fields as Record<string, unknown>).revision ?? 0);
}

function deriveRemoteIssueBatch(
  batch: IssueBatchManifest,
  mutation: { operationId: string; actor: string },
  scope: Readonly<{
    repoKey: string;
    observationRevision: number;
    project: RemoteSnapshotProject;
    issues: readonly RemoteIssue[];
  }>,
  issueRefForOperation: (operationId: string) => string,
): { items: RemoteIssueBatchItemInput[]; results: RemoteIssueBatchResult[] } {
  if (batch.expectStore !== undefined && batch.expectStore !== scope.observationRevision) {
    const error = new IssueError(
      "milestone.revision-conflict",
      `expectStore ${batch.expectStore} does not match the observed store revision ${scope.observationRevision}; nothing was changed.`,
    );
    error.details = {
      expectStore: batch.expectStore,
      storeRevision: scope.observationRevision,
      observationRevision: scope.observationRevision,
      recovery:
        "Read the current observation revision with `mstar store collaboration remote status --harness <abs>`, " +
        "then reissue the same manifest with that expectStore under a fresh --operation-id.",
    };
    throw error;
  }

  const observedByRef = new Map<string, RemoteIssue>();
  const observedByProviderId = new Map<string, RemoteIssue>();
  const observedOccurrenceKeys = new Map<string, string>();
  const observedIdentities = new Map<string, string>();
  for (const issue of scope.issues) {
    observedByProviderId.set(issue.identity.issueId, issue);
    if (issue.mstar === null) continue;
    observedByRef.set(issue.mstar.issueRef, issue);
    for (const occ of issue.mstar.occurrences) {
      if (typeof occ.occurrenceKey === "string") {
        observedOccurrenceKeys.set(occ.occurrenceKey, issue.mstar.issueRef);
      }
      if (
        typeof occ.sourceIdentity === "string" &&
        typeof occ.rootCauseKey === "string" &&
        typeof occ.acceptanceKey === "string"
      ) {
        observedIdentities.set(
          `${occ.sourceIdentity}\0${occ.rootCauseKey}\0${occ.acceptanceKey}`,
          issue.mstar.issueRef,
        );
      }
    }
  }

  const virtualByRef = new Map<string, VirtualRemoteIssue>();
  const createdRefsByIndex = new Map<number, string>();
  const virtualOccurrenceKeys = new Map<string, string>();
  const virtualIdentities = new Map<string, string>();
  const orderedVirtuals: VirtualRemoteIssue[] = [];
  const results: RemoteIssueBatchResult[] = [];
  const at = nowRfc3339();

  const subjectFromObserved = (native: RemoteIssue): Record<string, unknown> => ({
    fields: native.mstar!.fields,
    occurrences: native.mstar!.occurrences,
    transitions: native.mstar!.transitions,
    relations: native.mstar!.relations,
    provenance: native.mstar!.provenance,
  });

  const ensureVirtual = (issueRef: string, operationId: string): VirtualRemoteIssue => {
    const existing = virtualByRef.get(issueRef);
    if (existing !== undefined) return existing;
    const native = observedByRef.get(issueRef);
    if (native === undefined || native.mstar === null) {
      throw new IssueError("issue.not-found", `Issue ${issueRef} is not observed in the repository binding; nothing was changed.`);
    }
    const subject = subjectFromObserved(native);
    const created: VirtualRemoteIssue = {
      issueRef,
      eventKind: "issue-replace",
      target: native.identity.issueId,
      expectedHeads: native.mstar.head,
      operationId,
      initialSubject: subject,
      subject,
      indices: [],
      touched: false,
    };
    virtualByRef.set(issueRef, created);
    orderedVirtuals.push(created);
    return created;
  };

  const resolveReferenceRef = (reference: string, index: number, label: string): string => {
    const id = reference.trim();
    if (id === "") throw referenceRefusal(reference, index, `(${label}) must name an issue`);
    const positional = /^\$(\d+)$/.exec(id);
    if (positional !== null) {
      const position = Number(positional[1]);
      const produced = position < index ? batch.operations[position] : undefined;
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
          `operations[${index}] ${label} \`${id}\` names operations[${position}], which is a ${produced.op}; ` +
            `only an add produces a new issue to reference; nothing was changed.`,
        );
        error.details = { reference: id, index, targetIndex: position, targetOp: produced.op };
        throw error;
      }
      const ref = createdRefsByIndex.get(position);
      if (ref === undefined) {
        throw referenceRefusal(id, index, `names \`${id}\`, which produced no derived issue reference`);
      }
      return ref;
    }
    if (ISSUE_REF_PATTERN.test(id)) {
      if (virtualByRef.has(id) || observedByRef.has(id)) return id;
      throw referenceRefusal(id, index, `names ${id}, which is not observed in the repository binding`);
    }
    const native = observedByProviderId.get(id);
    if (native === undefined) {
      throw referenceRefusal(id, index, `names ${id}, which is not observed in the repository binding`);
    }
    if (native.mstar === null) {
      const error = new IssueError(
        "issue.scope-refused",
        `operations[${index}] ${label} names unmarked native provider issue ${id}; adopt it first with ` +
          `\`mstar store collaboration remote adopt-issue\`, then retry with its mstar:issue reference.`,
      );
      error.details = { reference: id, index };
      throw error;
    }
    return native.mstar.issueRef;
  };

  for (const [index, operation] of batch.operations.entries()) {
    let issueId: string | null = null;
    try {
      const childOperationId = derivedOperationUuid(`issue-batch:${mutation.operationId}:${index}`);
      if (operation.op === "add") {
        const cols = occurrenceColumns(operation.capture);
        const identityKey = `${cols.sourceIdentity}\0${cols.rootCauseKey}\0${cols.acceptanceKey}`;
        const existingKeyRef =
          observedOccurrenceKeys.get(cols.occurrenceKey) ?? virtualOccurrenceKeys.get(cols.occurrenceKey);
        if (existingKeyRef !== undefined) {
          throw new IssueError(
            "issue.occurrence-conflict",
            `occurrenceKey ${cols.occurrenceKey} is already carried by ${existingKeyRef}; nothing was changed.`,
          );
        }
        const existingIdentityRef = observedIdentities.get(identityKey) ?? virtualIdentities.get(identityKey);
        if (existingIdentityRef !== undefined) {
          throw new StoreError(
            "remote.scope-mismatch",
            `This source/root-cause/acceptance identity already exists on ${existingIdentityRef}; ` +
              `use an occurrence operation instead of add. Nothing was changed.`,
            { issueRef: existingIdentityRef },
          );
        }
        const issueRef = issueRefForOperation(childOperationId);
        if (observedByRef.has(issueRef) || virtualByRef.has(issueRef)) {
          throw new StoreError(
            "remote.scope-mismatch",
            `Derived reference ${issueRef} is already bound in the repository binding; nothing was changed.`,
            { issueRef },
          );
        }
        const subject = genesisIssueSubject(operation.capture, at);
        const entry: VirtualRemoteIssue = {
          issueRef,
          eventKind: "issue-create",
          target: null,
          expectedHeads: [],
          operationId: childOperationId,
          initialSubject: null,
          subject,
          indices: [index],
          touched: true,
        };
        virtualByRef.set(issueRef, entry);
        orderedVirtuals.push(entry);
        createdRefsByIndex.set(index, issueRef);
        virtualOccurrenceKeys.set(cols.occurrenceKey, issueRef);
        virtualIdentities.set(identityKey, issueRef);
        issueId = issueRef;
        const firstOcc = (subject.occurrences as Array<Record<string, unknown>>)[0];
        results.push({
          index,
          op: operation.op,
          operationId: childOperationId,
          issueRef,
          issueId: issueRef,
          revision: 1,
          storeRevision: scope.observationRevision,
          created: true,
          ...(typeof firstOcc?.eventId === "string" ? { occurrenceId: firstOcc.eventId } : {}),
          state: "enqueued",
        });
        continue;
      }

      const ref = resolveReferenceRef(operation.id, index, "id");
      const entry = ensureVirtual(ref, childOperationId);
      issueId = entry.target ?? entry.issueRef;
      const current = entry.subject;
      const fields = current.fields as Record<string, unknown>;
      const currentRevision = Number(fields.revision);

      if (operation.op === "occurrence") {
        if (operation.expect !== undefined && operation.expect !== currentRevision) {
          throw new IssueError(
            "issue.revision-conflict",
            `expectedRevision ${operation.expect} does not match issue revision ${currentRevision}; nothing was changed.`,
          );
        }
        const cols = occurrenceColumns(operation.occurrence);
        const occurrences = current.occurrences as Array<Record<string, unknown>>;
        const genesis = occurrences[0];
        if (
          genesis !== undefined &&
          (genesis.sourceIdentity !== cols.sourceIdentity ||
            genesis.rootCauseKey !== cols.rootCauseKey ||
            genesis.acceptanceKey !== cols.acceptanceKey)
        ) {
          throw new IssueError(
            "issue.ambiguous-identity",
            "The occurrence's source/root-cause/acceptance identity does not match this issue; refusing a guessed merge",
          );
        }
        const sameKey = occurrences.find((row) => row.occurrenceKey === cols.occurrenceKey);
        if (sameKey !== undefined) {
          if (!frozenOccurrenceMatches(sameKey, cols, operation.occurrence.evidence)) {
            throw new IssueError(
              "issue.occurrence-conflict",
              "occurrenceKey was reused with a different observation; the original occurrence is retained.",
            );
          }
          entry.indices.push(index);
          results.push({
            index,
            op: operation.op,
            operationId: entry.operationId,
            issueRef: entry.issueRef,
            issueId,
            revision: currentRevision,
            storeRevision: scope.observationRevision,
            created: false,
            ...(typeof sameKey.eventId === "string" ? { occurrenceId: sameKey.eventId } : {}),
            state: "enqueued",
          });
          continue;
        }
        const occurrenceId = randomUUID();
        entry.subject = {
          ...current,
          fields: patchedFields(current, {}, at),
          occurrences: [...occurrences, occurrenceSubject(occurrenceId, cols, operation.occurrence.evidence, at)],
        };
        entry.touched = true;
        entry.indices.push(index);
        virtualOccurrenceKeys.set(cols.occurrenceKey, entry.issueRef);
        results.push({
          index,
          op: operation.op,
          operationId: entry.operationId,
          issueRef: entry.issueRef,
          issueId,
          revision: subjectRevision(entry.subject),
          storeRevision: scope.observationRevision,
          created: false,
          occurrenceId,
          state: "enqueued",
        });
        continue;
      }

      requireExpectedRevision({ operationId: childOperationId, actor: mutation.actor, expectedRevision: operation.expect }, currentRevision);
      switch (operation.op) {
        case "triage": {
          const { reason: _reason, ...rest } = operation.triage;
          const normalized: Record<string, unknown> = { ...rest };
          if (operation.triage.title !== undefined) normalized.title = operation.triage.title.trim();
          if (operation.triage.impact !== undefined) normalized.impact = operation.triage.impact.trim();
          if (operation.triage.acceptance !== undefined) normalized.acceptance = operation.triage.acceptance.trim();
          entry.subject = { ...current, fields: patchedFields(current, normalized, at) };
          entry.touched = true;
          break;
        }
        case "close": {
          assertTerminalDisposition(operation.disposition);
          if (fields.disposition !== "open") {
            throw terminalTransitionRefusal(String(fields.disposition), operation.disposition, { issueId });
          }
          let canonicalRef: string | null = null;
          if (operation.disposition === "duplicate" || operation.disposition === "superseded") {
            const targetRef = resolveReferenceRef(
              operation.evidence.canonicalIssueId!,
              index,
              "evidence.canonicalIssueId",
            );
            if (targetRef === entry.issueRef) {
              throw new IssueError("issue.invalid-disposition", "canonical issue cannot be the closing issue itself");
            }
            canonicalRef = targetRef;
          }
          if (operation.disposition === "resolved") {
            assertObservedMultiPlanAcceptance(observedPlanTargets(current), operation.evidence);
          }
          entry.subject = closedRemoteSubject(
            current,
            operation.disposition,
            canonicalRef === null ? operation.evidence : { ...operation.evidence, canonicalIssueId: canonicalRef },
            mutation.actor,
            at,
          );
          entry.touched = true;
          break;
        }
        case "reopen": {
          if (fields.disposition === "open") {
            throw new IssueError("issue.invalid-disposition", "Only terminal\u2192open is accepted; open cannot transition to open");
          }
          if (typeof fields.disposition !== "string" || !Object.hasOwn(TERMINAL, fields.disposition)) {
            throw new IssueError(
              "issue.invalid-disposition",
              `Only terminal\u2192open is accepted; ${String(fields.disposition)} is not terminal`,
            );
          }
          const revision = currentRevision + 1;
          entry.subject = {
            ...current,
            fields: { ...fields, disposition: "open", closedAt: null, revision, updatedAt: at },
            transitions: [
              ...(current.transitions as unknown[]),
              {
                eventId: randomUUID(),
                fromDisposition: fields.disposition,
                toDisposition: "open",
                actor: mutation.actor,
                occurredAt: at,
                recordedAt: at,
                reason: operation.reason,
                evidence: { reason: operation.reason },
                issueRevision: revision,
                imported: false,
              },
            ],
          };
          entry.touched = true;
          break;
        }
        case "link": {
          let resolvedLink = operation.link;
          if ("relation" in operation.link) {
            const targetRef = resolveReferenceRef(operation.link.issueId, index, "link.issueId");
            if (targetRef === entry.issueRef) {
              throw new IssueError("issue.scope-refused", "Self-edges are not allowed");
            }
            resolvedLink = { ...operation.link, issueId: targetRef };
          }
          const nextSubject = linkedSubject(current, resolvedLink, "unscoped", at);
          if (nextSubject !== current) {
            entry.subject = nextSubject;
            entry.touched = true;
          }
          break;
        }
        case "assign-milestone": {
          if (operation.milestoneId !== null) {
            const milestone = scope.project.milestones.find((row) => row.milestoneId === operation.milestoneId);
            if (milestone === undefined) {
              throw new IssueError("milestone.not-found", `Milestone ${operation.milestoneId} is not observed.`);
            }
            if (milestone.status === "delivered" || milestone.status === "dropped") {
              throw new IssueError("milestone.terminal", "Reopen the target milestone before assigning an issue to it");
            }
          }
          const currentMilestone = fields.milestoneId;
          if (typeof currentMilestone === "string") {
            const held = scope.project.milestones.find((row) => row.milestoneId === currentMilestone);
            if (held !== undefined && (held.status === "delivered" || held.status === "dropped")) {
              throw new IssueError("milestone.terminal", "Reopen the current milestone before moving or clearing its issue");
            }
          }
          entry.subject = { ...current, fields: patchedFields(current, { milestoneId: operation.milestoneId }, at) };
          entry.touched = true;
          break;
        }
      }
      entry.indices.push(index);
      results.push({
        index,
        op: operation.op,
        operationId: entry.operationId,
        issueRef: entry.issueRef,
        issueId,
        revision: subjectRevision(entry.subject),
        storeRevision: scope.observationRevision,
        created: false,
        state: "enqueued",
      });
    } catch (error) {
      if (error instanceof IssueError || error instanceof StoreError) {
        error.details = { ...error.details, index, op: operation.op, issueId };
        throw error;
      }
      throw error;
    }
  }

  const items: RemoteIssueBatchItemInput[] = [];
  for (const entry of orderedVirtuals) {
    if (!entry.touched) continue;
    if (entry.eventKind === "issue-create") {
      items.push({
        operationId: entry.operationId,
        target: null,
        expectedHeads: [],
        event: {
          version: 1,
          repoKey: scope.repoKey,
          operationId: entry.operationId,
          parents: [],
          change: { kind: "issue-create", issueRef: entry.issueRef, mstar: entry.subject },
        },
        origin: {
          verb: "issue-batch",
          request: {
            batchOperationId: mutation.operationId,
            actor: mutation.actor,
            indices: entry.indices,
          },
        },
      });
    } else {
      items.push({
        operationId: entry.operationId,
        target: entry.target,
        expectedHeads: entry.expectedHeads,
        event: {
          version: 1,
          repoKey: scope.repoKey,
          operationId: entry.operationId,
          parents: entry.expectedHeads,
          change: { kind: "issue-replace", issueRef: entry.issueRef, mstar: entry.subject },
        },
        origin: {
          verb: "issue-batch",
          request: {
            batchOperationId: mutation.operationId,
            actor: mutation.actor,
            indices: entry.indices,
          },
        },
      });
    }
  }
  return { items, results };
}

/**
 * Apply one manifest of issue mutations:
 * - In `local`/`mirror` mode: ONE collaboration transaction with a batch receipt,
 *   a single store-revision advance, deterministic child operation ids and
 *   `$<index>` references to earlier results.
 * - In `remote` mode: admit derived `issue-create` / `issue-replace` intents
 *   into the shared `remote_outbox_batches` / `remote_outbox` ledger as `enqueued`
 *   with `attempt_id: null` and NO permit issued at admission time.
 *   Cross-authority `move` stays strictly single-item.
 */
export async function batchIssues(
  context: StoreContext,
  manifest: unknown,
  mutation: { operationId: string; actor: string },
): Promise<IssueBatchReceipt | RemoteIssueBatchReceipt> {
  assertIssueWriteSeat(mutation.actor);
  if (typeof mutation.operationId !== "string" || mutation.operationId.trim() === "") {
    throw new IssueError("issue.invalid-operation-id", "operationId must be a non-empty string");
  }
  const mode = resolveCollaborationLocation(context).mode;
  let batch: IssueBatchManifest;
  try {
    batch = parseIssueBatch(manifest);
  } catch (error) {
    if (mode === "remote" && error instanceof IssueError && Array.isArray(error.details?.errors)) {
      const errors = error.details.errors as IssueBatchPayloadError[];
      if (errors.length > 0 && errors.every((entry) => entry.op === "move")) {
        const moveRefusal = findRemoteMoveRefusal(manifest);
        if (moveRefusal !== null) throw moveRefusal;
      }
    }
    throw error;
  }
  const hash = issueBatchRequestHash(mutation.actor, batch);
  if (mode === "remote") {
    const { admitRemoteIssueBatch, issueRefForOperation } = await import(
      "../collaboration/collaboration-remote.js"
    );
    const admitted = await admitRemoteIssueBatch(context, {
      batchOperationId: mutation.operationId,
      actor: mutation.actor,
      requestHash: hash,
      derive: (scope) => deriveRemoteIssueBatch(batch, mutation, scope, issueRefForOperation),
    });
    const stateByOp = new Map(admitted.items.map((item) => [item.operationId, item.state]));
    const results = (admitted.results as RemoteIssueBatchResult[]).map((entry) => ({
      ...entry,
      state: stateByOp.get(entry.operationId) ?? entry.state,
    }));
    const nextStep =
      admitted.batchId === null
        ? "No remote effect was needed; every operation was already satisfied."
        : `Dispatch one item at a time with \`mstar store collaboration remote migrate-dispatch --harness <abs> --batch ${admitted.batchId} --next\`, perform each frozen request, then settle with \`mstar store collaboration remote migrate-receipt --harness <abs> --input <file|->\`.`;
    return {
      kind: "admitted",
      operationId: mutation.operationId,
      actor: mutation.actor,
      replayed: admitted.replayed,
      storeRevision: admitted.observationRevision,
      generation: admitted.generation,
      observationRevision: admitted.observationRevision,
      batchId: admitted.batchId,
      attemptId: admitted.attemptId,
      state: admitted.state,
      items: admitted.items,
      results,
      nextStep,
    };
  }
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
