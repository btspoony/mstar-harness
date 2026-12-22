import { randomUUID } from "node:crypto";
import { ISSUE_REF_PATTERN } from "../kernel/collaboration-store.js";
import { resolveCollaborationLocation } from "../kernel/collaboration-identity.js";
import { derivedOperationUuid } from "../kernel/composite-identity.js";
import {
  StoreError,
  nowRfc3339,
  occurrenceColumns,
  parseIssueBatch,
  type IssueBatchManifest,
  type IssueBatchOperation,
  type IssueBatchPayloadError,
  type StoreContext,
} from "../kernel/contracts.js";
import {
  admitRemoteIssueBatch,
  issueRefForOperation,
  type RemoteIssue,
  type RemoteIssueBatchAdmissionItem,
  type RemoteIssueBatchItemInput,
  type RemoteIntentState,
  type RemoteSnapshotProject,
} from "../domains/collaboration/collaboration-remote.js";
import {
  IssueError,
  TERMINAL,
  assertIssueWriteSeat,
  assertObservedMultiPlanAcceptance,
  assertTerminalDisposition,
  closedRemoteSubject,
  frozenOccurrenceMatches,
  genesisIssueSubject,
  linkedSubject,
  observedPlanTargets,
  occurrenceSubject,
  patchedFields,
  requireExpectedRevision,
  terminalTransitionRefusal,
  type IssueReceipt,
} from "../domains/issue/issue.js";
import {
  batchIssuesLocal,
  issueBatchRequestHash,
  referenceRefusal,
  type IssueBatchReceipt,
} from "../domains/issue/issue-batch.js";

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
  refForOperation: (operationId: string) => string,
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
        const issueRef = refForOperation(childOperationId);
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
            state: "confirmed",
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
      let opTouched = false;
      switch (operation.op) {
        case "triage": {
          const { reason: _reason, ...rest } = operation.triage;
          const normalized: Record<string, unknown> = { ...rest };
          if (operation.triage.title !== undefined) normalized.title = operation.triage.title.trim();
          if (operation.triage.impact !== undefined) normalized.impact = operation.triage.impact.trim();
          if (operation.triage.acceptance !== undefined) normalized.acceptance = operation.triage.acceptance.trim();
          entry.subject = { ...current, fields: patchedFields(current, normalized, at) };
          entry.touched = true;
          opTouched = true;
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
          opTouched = true;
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
          const reason = operation.reason.trim();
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
                reason,
                evidence: { reason },
                issueRevision: revision,
                imported: false,
              },
            ],
          };
          entry.touched = true;
          opTouched = true;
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
            opTouched = true;
          }
          break;
        }
        case "assign-milestone": {
          const milestoneId = operation.milestoneId === null ? null : operation.milestoneId.trim();
          if (milestoneId !== null) {
            const milestone = scope.project.milestones.find((row) => row.milestoneId === milestoneId);
            if (milestone === undefined) {
              throw new IssueError("milestone.not-found", `Milestone ${milestoneId} is not observed.`);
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
          const changed = (fields.milestoneId ?? null) !== milestoneId;
          if (changed) {
            entry.subject = { ...current, fields: patchedFields(current, { milestoneId }, at) };
            entry.touched = true;
            opTouched = true;
          }
          break;
        }
      }
      if (opTouched) entry.indices.push(index);
      results.push({
        index,
        op: operation.op,
        operationId: entry.operationId,
        issueRef: entry.issueRef,
        issueId,
        revision: subjectRevision(entry.subject),
        storeRevision: scope.observationRevision,
        created: false,
        state: opTouched ? "enqueued" : "confirmed",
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
 * - In `local`/`mirror` mode: ONE collaboration transaction via `batchIssuesLocal`.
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
  if (mode !== "remote") {
    return batchIssuesLocal(context, manifest, mutation);
  }
  let batch: IssueBatchManifest;
  try {
    batch = parseIssueBatch(manifest);
  } catch (error) {
    if (error instanceof IssueError && Array.isArray(error.details?.errors)) {
      const errors = error.details.errors as IssueBatchPayloadError[];
      if (errors.length > 0 && errors.every((entry) => entry.op === "move")) {
        const moveRefusal = findRemoteMoveRefusal(manifest);
        if (moveRefusal !== null) throw moveRefusal;
      }
    }
    throw error;
  }
  const hash = issueBatchRequestHash(mutation.actor, batch);
  const admitted = await admitRemoteIssueBatch(context, {
    batchOperationId: mutation.operationId,
    actor: mutation.actor,
    requestHash: hash,
    derive: (scope) => deriveRemoteIssueBatch(batch, mutation, scope, issueRefForOperation),
  });
  const stateByOp = new Map(admitted.items.map((item) => [item.operationId, item.state]));
  const results = (admitted.results as RemoteIssueBatchResult[]).map((entry) => ({
    ...entry,
    state: entry.state === "confirmed" ? "confirmed" : (stateByOp.get(entry.operationId) ?? entry.state),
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
