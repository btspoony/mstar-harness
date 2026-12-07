import { createHash, randomUUID } from "node:crypto";
import { ISSUE_REF_PATTERN, type CompleteCollaborationObservation } from "../kernel/collaboration-store.js";
import { resolveCollaborationLocation } from "../kernel/collaboration-identity.js";
import {
  IssueError,
  StoreError,
  nowRfc3339,
  occurrenceColumns,
  parseIssuePayload,
  type CaptureInput,
  type ClosureEvidence,
  type IssueDetail,
  type IssueFilter,
  type IssueLink,
  type IssueMove,
  type IssuePage,
  type IssueReceipt,
  type IssueReopen,
  type IssueTriage,
  type MilestoneAdd,
  type MilestoneAssignment,
  type MilestoneMutation,
  type MilestoneNamesRead,
  type MilestonePatch,
  type MilestoneRead,
  type MilestoneReceipt,
  type MoveReceipt,
  type MutationContext,
  type OccurrenceInput,
  type ProjectMilestoneStatus,
  type StoreContext,
  type StoreDb,
  type StoreReadQuery,
  type StoreReadSourcesShape,
  type TerminalDisposition,
} from "../kernel/contracts.js";
import type { RemoteIntent, RemoteIssue, RemoteIssueWrite, RemoteWriteOrigin } from "../domains/collaboration/collaboration-remote.js";
import { remoteMilestoneNames, remoteMilestones, type RemoteReadView } from "../domains/collaboration/collaboration-remote-read.js";
import {
  TERMINAL,
  appendOccurrenceLocal,
  assertIssueWriteSeat,
  assertObservedMultiPlanAcceptance,
  assertObservedRelation,
  assertTerminalDisposition,
  assignIssueMilestoneLocal,
  captureIssueLocal,
  closeIssueLocal,
  closedRemoteSubject,
  frozenOccurrenceMatches,
  genesisIssueSubject,
  getIssueLocal,
  issuePageScope,
  linkIssueLocal,
  linkIssueScopedLocal,
  linkedSubject,
  listIssuesLocal,
  moveIssueLocal,
  observedIssue,
  observedPlanTargets,
  occurrenceSubject,
  patchedFields,
  reopenIssueLocal,
  requireExpectedRevision,
  requireNonblank,
  requiredObservation,
  resolveObservedCanonicalTarget,
  showIssueLocal,
  terminalTransitionRefusal,
  triageIssueLocal,
  type IssueShow,
} from "../domains/issue/issue.js";
import {
  MILESTONE_TRANSITIONS,
  MilestoneError,
  addMilestoneLocal,
  failMilestone,
  readMilestoneNamesOn,
  readMilestonesOn,
  removeMilestoneLocal,
  updateMilestoneLocal,
  validEffortSessions,
  validMilestoneName,
  validMilestoneOrdinal,
} from "../domains/issue/milestone-store.js";

export * from "../domains/issue/issue.js";
export {
  MilestoneError,
  failMilestone,
  readMilestoneNamesOn,
  readMilestonesOn,
  type MilestoneAdd,
  type MilestoneIssueDTO,
  type MilestoneMutation,
  type MilestoneNamesRead,
  type MilestonePatch,
  type MilestoneRead,
  type MilestoneReceipt,
  type ProjectMilestoneDTO,
  type ProjectMilestoneStatus,
} from "../domains/issue/milestone-store.js";

function confirmedIssueReceipt(intent: RemoteIntent, occurrenceKey?: string): IssueReceipt {
  const confirmed = intent.confirmed;
  if (confirmed === null) {
    throw new StoreError(
      "store.corrupt",
      `operation ${intent.operationId} is confirmed without a recorded provider effect; nothing was read or changed.`,
    );
  }
  const change = confirmed.event.change;
  const occurrence =
    occurrenceKey === undefined || change.kind === "project-replace"
      ? undefined
      : ((change.mstar.occurrences as ReadonlyArray<Record<string, unknown>>) ?? []).find(
          (row) => row.occurrenceKey === occurrenceKey,
        );
  return {
    issueId: confirmed.identity.issueId,
    revision: change.kind === "project-replace" ? 0 : Number((change.mstar.fields as Record<string, unknown>).revision ?? 0),
    storeRevision: 0,
    created: change.kind === "issue-create",
    ...(occurrence !== undefined && typeof occurrence.eventId === "string" ? { occurrenceId: occurrence.eventId } : {}),
  };
}

async function queueRemoteIssueWrite(context: StoreContext, write: RemoteIssueWrite): Promise<IssueReceipt> {
  const { prepareRemoteIssueWrite, pendingRemoteEffect } = await import("../domains/collaboration/collaboration-remote.js");
  const outcome = await prepareRemoteIssueWrite(context, write);
  if ("noChange" in outcome) return outcome.noChange as IssueReceipt;
  if (outcome.confirmed !== null) return confirmedIssueReceipt(outcome, write.occurrenceKey);
  throw pendingRemoteEffect(outcome);
}

/** Capture an issue in the configured local/mirror or remote collaboration authority. */
export async function captureIssue(
  context: StoreContext,
  input: CaptureInput,
  mutation: MutationContext,
): Promise<IssueReceipt> {
  assertIssueWriteSeat(mutation.actor);
  parseIssuePayload("CaptureInput", input);
  if (resolveCollaborationLocation(context).mode === "remote") {
    return captureIssueRemote(context, input, mutation);
  }
  return captureIssueLocal(context, input, mutation);
}

async function captureIssueRemote(
  context: StoreContext,
  input: CaptureInput,
  mutation: MutationContext,
): Promise<IssueReceipt> {
  const cols = occurrenceColumns(input);
  const { readRemoteIntent, readRemoteObservedIssues } = await import("../domains/collaboration/collaboration-remote.js");
  const origin = { verb: "captureIssue", request: { input, actor: mutation.actor } } as const;
  const identityOf = (row: Record<string, unknown>): boolean =>
    row.sourceIdentity === cols.sourceIdentity && row.rootCauseKey === cols.rootCauseKey && row.acceptanceKey === cols.acceptanceKey;
  const appendToIssue = (issueRef: string): Promise<IssueReceipt> => {
    const at = nowRfc3339();
    return queueRemoteIssueWrite(context, {
      projectId: input.projectId,
      operationId: mutation.operationId,
      kind: "issue-replace",
      issueId: issueRef,
      occurrenceKey: cols.occurrenceKey,
      next: (current, observed) => {
        const subject = current!;
        const authority = (observedIssue(observed, issueRef)?.mstar?.occurrences ?? []) as readonly Record<string, unknown>[];
        if (
          authority.length > 0 &&
          (authority[0]!.sourceIdentity !== cols.sourceIdentity ||
            authority[0]!.rootCauseKey !== cols.rootCauseKey ||
            authority[0]!.acceptanceKey !== cols.acceptanceKey)
        ) {
          throw new IssueError(
            "issue.ambiguous-identity",
            "The occurrence's source/root-cause/acceptance identity does not match this issue; refusing a guessed merge",
          );
        }
        return {
          ...subject,
          fields: patchedFields(subject, {}, at),
          occurrences: [...(subject.occurrences as unknown[]), occurrenceSubject(randomUUID(), cols, input.evidence, at)],
        };
      },
      unchanged: (_current, observed) => {
        for (const issue of observed.issues) {
          const mstar = issue.mstar;
          if (mstar === null) continue;
          const sameKey = mstar.occurrences.find((row) => row.occurrenceKey === cols.occurrenceKey);
          if (sameKey === undefined) continue;
          const genesis = mstar.occurrences[0];
          if (
            genesis === undefined ||
            genesis.sourceIdentity !== cols.sourceIdentity ||
            genesis.rootCauseKey !== cols.rootCauseKey ||
            genesis.acceptanceKey !== cols.acceptanceKey
          ) {
            throw new IssueError(
              "issue.ambiguous-identity",
              "occurrence_key already belongs to a different identity; refusing a guessed merge",
            );
          }
          if (!frozenOccurrenceMatches(sameKey, cols, input.evidence)) {
            throw new IssueError(
              "issue.occurrence-conflict",
              "occurrence_key was reused with a different observation; the original occurrence is retained.",
            );
          }
          return {
            issueId: issue.identity.issueId,
            ...(typeof sameKey.eventId === "string" ? { occurrenceId: sameKey.eventId } : {}),
            revision: Number((mstar.fields as Record<string, unknown>).revision ?? 0),
            storeRevision: 0,
            created: false,
          } satisfies IssueReceipt;
        }
        return null;
      },
      origin,
    });
  };
  const createIssue = (): Promise<IssueReceipt> =>
    queueRemoteIssueWrite(context, {
      projectId: input.projectId,
      operationId: mutation.operationId,
      kind: "issue-create",
      occurrenceKey: cols.occurrenceKey,
      next: (_current, observed) => {
        const movedRef = observed.issues.find(
          (issue) => issue.mstar !== null && issue.mstar.occurrences.some(identityOf),
        )?.mstar?.issueRef;
        if (movedRef !== undefined) {
          throw new StoreError(
            "remote.scope-mismatch",
            `The observed authority already carries this identity on ${movedRef}; the observation moved under ` +
              `the capture's read. Refresh it with \`remote observe\` and retry \u2014 the capture then answers append or the ` +
              `established receipt. Nothing was enqueued.`,
            { issueRef: movedRef },
          );
        }
        const keyRef = observed.issues.find(
          (issue) => issue.mstar !== null && issue.mstar.occurrences.some((row) => row.occurrenceKey === cols.occurrenceKey),
        )?.mstar?.issueRef;
        if (keyRef !== undefined) {
          throw new StoreError(
            "remote.scope-mismatch",
            `The observed authority already carries this occurrence key on ${keyRef}; the observation moved under ` +
              `the capture's read. Refresh it with \`remote observe\` and retry \u2014 the capture then answers the ` +
              `established receipt or refuses the conflict. Nothing was enqueued.`,
            { issueRef: keyRef, occurrenceKey: cols.occurrenceKey },
          );
        }
        return genesisIssueSubject(input, nowRfc3339());
      },
      origin,
    });
  try {
    const frozen = await readRemoteIntent(context, mutation.operationId);
    if (frozen.disclosure !== "full" || (frozen.event === null && frozen.settled === null)) {
      throw new StoreError(
        "remote.unavailable",
        `Operation ${mutation.operationId} cannot be replayed: the project's current read access is denied or expired, so its frozen ` +
          `request stays withheld. Reverify the scope with \`remote observe\` and retry; nothing was enqueued.`,
        { operationId: mutation.operationId, state: frozen.state },
      );
    }
    if (frozen.settled !== null) {
      return frozen.settled.kind === "issue-create" ? createIssue() : appendToIssue(frozen.settled.issueRef);
    }
    const change = frozen.event!.change;
    return change.kind === "issue-create" || change.kind === "project-replace"
      ? createIssue()
      : appendToIssue(change.issueRef);
  } catch (error) {
    if (!(error instanceof StoreError && error.code === "remote.intent-not-found")) throw error;
  }
  const issues = await readRemoteObservedIssues(context, input.projectId);
  for (const issue of issues) {
    const mstar = issue.mstar;
    if (mstar === null) continue;
    if (mstar.occurrences.some((row) => row.occurrenceKey === cols.occurrenceKey)) {
      return appendToIssue(mstar.issueRef);
    }
  }
  for (const issue of issues) {
    const mstar = issue.mstar;
    if (mstar === null) continue;
    const sameIdentity = mstar.occurrences.some(
      (row) =>
        row.sourceIdentity === cols.sourceIdentity &&
        row.rootCauseKey === cols.rootCauseKey &&
        row.acceptanceKey === cols.acceptanceKey,
    );
    if (sameIdentity) return appendToIssue(mstar.issueRef);
  }
  return createIssue();
}

/** Append a new occurrence to an existing issue. */
export async function appendOccurrence(
  context: StoreContext,
  issueId: string,
  input: OccurrenceInput,
  mutation: MutationContext,
): Promise<IssueReceipt> {
  assertIssueWriteSeat(mutation.actor);
  parseIssuePayload("OccurrenceInput", input);
  const cols = occurrenceColumns(input);
  if (resolveCollaborationLocation(context).mode === "remote") {
    const at = nowRfc3339();
    return queueRemoteIssueWrite(context, {
      operationId: mutation.operationId,
      kind: "issue-replace",
      issueId,
      occurrenceKey: cols.occurrenceKey,
      next: (current, observed) => {
        const subject = current!;
        const fields = subject.fields as Record<string, unknown>;
        requireExpectedRevision(mutation, Number(fields.revision));
        const authority: readonly Record<string, unknown>[] = (
          observedIssue(observed, issueId)?.mstar?.occurrences ?? []
        ) as readonly Record<string, unknown>[];
        if (
          authority.length > 0 &&
          (authority[0]!.sourceIdentity !== cols.sourceIdentity ||
            authority[0]!.rootCauseKey !== cols.rootCauseKey ||
            authority[0]!.acceptanceKey !== cols.acceptanceKey)
        ) {
          throw new IssueError(
            "issue.ambiguous-identity",
            "The occurrence's source/root-cause/acceptance identity does not match this issue; refusing a guessed merge",
          );
        }
        return {
          ...subject,
          fields: patchedFields(subject, {}, at),
          occurrences: [...(subject.occurrences as unknown[]), occurrenceSubject(randomUUID(), cols, input.evidence, at)],
        };
      },
      origin: {
        verb: "appendOccurrence",
        request: { issueId, input, actor: mutation.actor, expectedRevision: mutation.expectedRevision },
      },
      unchanged: (current, observed) => {
        const subject = current!;
        requireExpectedRevision(mutation, Number((subject.fields as Record<string, unknown>).revision));
        const occurrences = (subject.occurrences ?? []) as Record<string, unknown>[];
        const sameKey = occurrences.find((entry) => entry.occurrenceKey === cols.occurrenceKey);
        if (sameKey === undefined) return null;
        if (!frozenOccurrenceMatches(sameKey, cols, input.evidence)) {
          throw new IssueError(
            "issue.occurrence-conflict",
            "occurrenceKey was reused with a different observation; the original occurrence is retained.",
          );
        }
        return {
          issueId: observedIssue(observed, issueId)?.identity.issueId ?? issueId,
          ...(typeof sameKey.eventId === "string" ? { occurrenceId: sameKey.eventId } : {}),
          revision: Number((subject.fields as Record<string, unknown>).revision),
          storeRevision: 0,
          created: false,
        } satisfies IssueReceipt;
      },
    });
  }
  return appendOccurrenceLocal(context, issueId, input, mutation);
}

/** List filtered issues with collaboration completeness metadata. */
export async function listIssues(
  context: StoreContext,
  filter: IssueFilter,
): Promise<IssuePage & { collaboration: CompleteCollaborationObservation }> {
  const limit = filter.limit ?? 50;
  const offset = filter.offset ?? 0;
  if (!Number.isInteger(limit) || limit < 1 || limit > 200 || !Number.isInteger(offset) || offset < 0) {
    throw new IssueError("issue.scope-refused", "limit must be 1..200 and offset must be nonnegative");
  }
  if (resolveCollaborationLocation(context).mode === "remote") {
    const { openRemoteReadView, remoteCollaborationObservation, remoteIssuePage, requireRemoteProjects } = await import(
      "../domains/collaboration/collaboration-remote-read.js"
    );
    const view = await openRemoteReadView(context, filter.projectId === undefined ? undefined : [filter.projectId]);
    const projects = filter.projectId === undefined ? view.projectIds : [filter.projectId];
    requireRemoteProjects(view, projects);
    const collaboration = requiredObservation(
      remoteCollaborationObservation(view, issuePageScope(filter, limit, offset), projects),
      "The remote observation for this issue page",
    );
    return { ...remoteIssuePage(view, filter), collaboration };
  }
  return listIssuesLocal(context, filter);
}

/** Read full detail for one issue. */
export async function getIssue(
  context: StoreContext,
  id: string,
): Promise<IssueDetail & { collaboration: CompleteCollaborationObservation }> {
  if (resolveCollaborationLocation(context).mode === "remote") {
    const { openRemoteReadView, remoteCollaborationObservation, remoteIssueRead } = await import("../domains/collaboration/collaboration-remote-read.js");
    const view = await openRemoteReadView(context);
    const read = remoteIssueRead(view, id);
    if (read.kind === "native") {
      throw new IssueError(
        "issue.scope-refused",
        `Issue ${id} is an unmarked native provider issue, so it has no MStar detail. Read it by its exact provider id ` +
          "with `mstar issue show --id <provider-issue-id> --project <local-project-id>`.",
      );
    }
    const collaboration = requiredObservation(
      remoteCollaborationObservation(view, { kind: "query", key: `issue:${id}` }, view.projectIds),
      `The remote observation for issue ${id}`,
    );
    return { ...read.detail, collaboration };
  }
  return getIssueLocal(context, id);
}

/** Show one issue by local id, portable `mstar:issue:<uuid>` ref, or remote provider id. */
export async function showIssue(context: StoreContext, id: string, projectId?: string): Promise<IssueShow> {
  const target = requireNonblank("id", id);
  if (resolveCollaborationLocation(context).mode !== "remote") {
    return showIssueLocal(context, target, projectId);
  }
  if (!ISSUE_REF_PATTERN.test(target) && projectId === undefined) {
    throw new IssueError(
      "issue.scope-refused",
      `Issue ${JSON.stringify(target)} must be the stable mstar:issue:<uuid> reference, or an exact provider issue id with ` +
        "`--project <local-project-id>`. A project is never guessed in remote mode.",
    );
  }
  const { openRemoteReadView, remoteCollaborationObservation, remoteIssueRead } = await import("../domains/collaboration/collaboration-remote-read.js");
  const nativeProject = ISSUE_REF_PATTERN.test(target) ? undefined : projectId;
  const view = await openRemoteReadView(context, nativeProject === undefined ? undefined : [nativeProject]);
  const read = remoteIssueRead(view, target, projectId);
  const projects = nativeProject === undefined ? view.projectIds : [nativeProject];
  const collaboration = remoteCollaborationObservation(view, { kind: "query", key: `issue:${target}` }, projects);
  return { ...read.detail, collaboration };
}

/** Triage fields on an issue. */
export async function triageIssue(
  context: StoreContext,
  issueId: string,
  patch: IssueTriage,
  mutation: MutationContext,
): Promise<IssueReceipt> {
  assertIssueWriteSeat(mutation.actor);
  parseIssuePayload("IssueTriage", patch);
  if (resolveCollaborationLocation(context).mode === "remote") {
    const at = nowRfc3339();
    const { reason: _reason, ...rest } = patch;
    const normalized: Record<string, unknown> = { ...rest };
    if (patch.title !== undefined) normalized.title = patch.title.trim();
    if (patch.impact !== undefined) normalized.impact = patch.impact.trim();
    if (patch.acceptance !== undefined) normalized.acceptance = patch.acceptance.trim();
    return queueRemoteIssueWrite(context, {
      operationId: mutation.operationId,
      kind: "issue-replace",
      issueId,
      next: (current) => {
        const subject = current!;
        requireExpectedRevision(mutation, Number((subject.fields as Record<string, unknown>).revision));
        return { ...subject, fields: patchedFields(subject, normalized, at) };
      },
      origin: {
        verb: "triageIssue",
        request: {
          issueId,
          patch,
          actor: mutation.actor,
          expectedRevision: mutation.expectedRevision,
        },
      },
    });
  }
  return triageIssueLocal(context, issueId, patch, mutation);
}

/** Close an open issue with a terminal disposition and closure evidence. */
export async function closeIssue(
  context: StoreContext,
  issueId: string,
  disposition: TerminalDisposition,
  evidence: ClosureEvidence,
  mutation: MutationContext,
): Promise<IssueReceipt> {
  assertIssueWriteSeat(mutation.actor);
  assertTerminalDisposition(disposition);
  parseIssuePayload("ClosureEvidence", evidence, disposition);
  if (resolveCollaborationLocation(context).mode === "remote") {
    const at = nowRfc3339();
    return queueRemoteIssueWrite(context, {
      operationId: mutation.operationId,
      kind: "issue-replace",
      issueId,
      next: (current, observed) => {
        const subject = current!;
        const fields = subject.fields as Record<string, unknown>;
        requireExpectedRevision(mutation, Number(fields.revision));
        if (fields.disposition !== "open") {
          throw terminalTransitionRefusal(String(fields.disposition), disposition, { issueId, projectId: observed.projectId });
        }
        const canonicalRef = resolveObservedCanonicalTarget(observed, issueId, disposition, evidence);
        if (disposition === "resolved") {
          assertObservedMultiPlanAcceptance(observedPlanTargets(subject), evidence);
        }
        return closedRemoteSubject(
          subject,
          disposition,
          canonicalRef === null ? evidence : { ...evidence, canonicalIssueId: canonicalRef },
          mutation.actor,
          at,
        );
      },
      origin: {
        verb: "closeIssue",
        request: {
          issueId,
          disposition,
          evidence,
          actor: mutation.actor,
          expectedRevision: mutation.expectedRevision,
        },
      },
    });
  }
  return closeIssueLocal(context, issueId, disposition, evidence, mutation);
}

/** Reopen a closed issue. */
export async function reopenIssue(
  context: StoreContext,
  issueId: string,
  payload: IssueReopen,
  mutation: MutationContext,
): Promise<IssueReceipt> {
  assertIssueWriteSeat(mutation.actor);
  parseIssuePayload("IssueReopen", payload);
  if (resolveCollaborationLocation(context).mode === "remote") {
    const at = nowRfc3339();
    return queueRemoteIssueWrite(context, {
      operationId: mutation.operationId,
      kind: "issue-replace",
      issueId,
      next: (current) => {
        const subject = current!;
        const fields = subject.fields as Record<string, unknown>;
        requireExpectedRevision(mutation, Number(fields.revision));
        if (fields.disposition === "open") {
          throw new IssueError("issue.invalid-disposition", "Only terminal\u2192open is accepted; open cannot transition to open");
        }
        if (typeof fields.disposition !== "string" || !Object.hasOwn(TERMINAL, fields.disposition)) {
          throw new IssueError(
            "issue.invalid-disposition",
            `Only terminal\u2192open is accepted; ${String(fields.disposition)} is not terminal`,
          );
        }
        const revision = (fields.revision as number) + 1;
        return {
          ...subject,
          fields: { ...fields, disposition: "open", closedAt: null, revision, updatedAt: at },
          transitions: [
            ...(current!.transitions as unknown[]),
            {
              eventId: randomUUID(),
              fromDisposition: fields.disposition,
              toDisposition: "open",
              actor: mutation.actor,
              occurredAt: at,
              recordedAt: at,
              reason: payload.reason,
              evidence: { reason: payload.reason },
              issueRevision: revision,
              imported: false,
            },
          ],
        };
      },
      origin: {
        verb: "reopenIssue",
        request: {
          issueId,
          reason: payload.reason,
          actor: mutation.actor,
          expectedRevision: mutation.expectedRevision,
        },
      },
    });
  }
  return reopenIssueLocal(context, issueId, payload, mutation);
}

/** Move an issue to another project or across collaboration authorities. */
export function moveIssue(
  context: StoreContext,
  issueId: string,
  input: IssueMove & { toAuthority: string },
  mutation: MutationContext & { expectedStoreRevision: number },
): Promise<MoveReceipt>;
export function moveIssue(
  context: StoreContext,
  issueId: string,
  input: IssueMove,
  mutation: MutationContext & { expectedStoreRevision: number },
): Promise<IssueReceipt>;
export async function moveIssue(
  context: StoreContext,
  issueId: string,
  input: IssueMove,
  mutation: MutationContext & { expectedStoreRevision: number },
): Promise<IssueReceipt | MoveReceipt> {
  assertIssueWriteSeat(mutation.actor);
  parseIssuePayload("IssueMove", input);
  if (input.toAuthority !== undefined) {
    if (input.stage !== undefined) {
      throw new IssueError(
        "issue.scope-refused",
        `--stage is not an operator input; a move runs to completion and resumes from whatever phase its ledger holds.`,
      );
    }
    const { moveAcrossAuthorities } = await import("./cross-authority-move.js");
    return moveAcrossAuthorities(context, {
      operationId: mutation.operationId,
      actor: mutation.actor,
      sourceIssueId: issueId,
      destinationAuthority: input.toAuthority.trim(),
      destinationProject: input.projectId.trim(),
      reason: input.reason.trim(),
      expectedRevision: mutation.expectedRevision,
      expectedStoreRevision: mutation.expectedStoreRevision,
    });
  }
  return moveIssueLocal(context, issueId, input, mutation);
}

/** Assign or clear an issue's project milestone. */
export async function assignIssueMilestone(
  context: StoreContext,
  issueId: string,
  input: MilestoneAssignment,
  mutation: MutationContext & { expectedStoreRevision: number },
): Promise<IssueReceipt> {
  assertIssueWriteSeat(mutation.actor);
  parseIssuePayload("MilestoneAssignment", input);
  const projectId = input.projectId.trim();
  const reason = input.reason.trim();
  if (!mutation.operationId?.trim() || !Number.isSafeInteger(mutation.expectedStoreRevision) || mutation.expectedStoreRevision < 0) {
    throw new IssueError("issue.scope-refused", "operationId and expectedStoreRevision are required");
  }
  if (resolveCollaborationLocation(context).mode === "remote") {
    const at = nowRfc3339();
    return queueRemoteIssueWrite(context, {
      projectId,
      operationId: mutation.operationId,
      kind: "issue-replace",
      issueId,
      next: (current, observed) => {
        const subject = current!;
        const fields = subject.fields as Record<string, unknown>;
        requireExpectedRevision(mutation, Number(fields.revision));
        if (observedIssue(observed, issueId) === undefined) {
          throw new IssueError("milestone.project-mismatch", "Issue does not belong to the requested project");
        }
        if (input.milestoneId !== null) {
          const milestone = observed.project.milestones.find((entry) => entry.milestoneId === input.milestoneId);
          if (milestone === undefined) {
            throw new IssueError("milestone.not-found", `Milestone ${input.milestoneId} is not observed in project ${projectId}`);
          }
          if (milestone.status === "delivered" || milestone.status === "dropped") {
            throw new IssueError("milestone.terminal", "Reopen the target milestone before assigning an issue to it");
          }
        }
        const currentMilestone = fields.milestoneId;
        if (typeof currentMilestone === "string") {
          const held = observed.project.milestones.find((entry) => entry.milestoneId === currentMilestone);
          if (held !== undefined && (held.status === "delivered" || held.status === "dropped")) {
            throw new IssueError("milestone.terminal", "Reopen the current milestone before moving or clearing its issue");
          }
        }
        return { ...subject, fields: patchedFields(subject, { milestoneId: input.milestoneId }, at) };
      },
      guard: ({ observationRevision }) => {
        if (observationRevision === mutation.expectedStoreRevision) return;
        const stale = new IssueError(
          "milestone.revision-conflict",
          `expectedStoreRevision ${mutation.expectedStoreRevision} does not match the observed store revision ` +
            `${observationRevision}; nothing was enqueued.`,
        );
        stale.details = {
          observationRevision,
          recovery:
            `Read this project's current observation revision with \`mstar store collaboration remote status ` +
            `--harness <abs> --project ${projectId}\`, pass that revision in --expect-store, and rerun the same write ` +
            `under a fresh --operation; nothing was enqueued by this attempt.`,
        };
        throw stale;
      },
      origin: {
        verb: "assignIssueMilestone",
        request: {
          issueId,
          projectId,
          milestoneId: input.milestoneId,
          reason,
          actor: mutation.actor,
          expectedRevision: mutation.expectedRevision,
          expectedStoreRevision: mutation.expectedStoreRevision,
        },
      },
    });
  }
  return assignIssueMilestoneLocal(context, issueId, input, mutation);
}

/** Append an unscoped relation or provenance link to an issue. */
export async function linkIssue(
  context: StoreContext,
  issueId: string,
  link: IssueLink,
  mutation: MutationContext,
): Promise<IssueReceipt> {
  assertIssueWriteSeat(mutation.actor);
  const parsed = parseIssuePayload<IssueLink>("IssueLink", link, "relation" in link ? "relation" : "kind");
  if (resolveCollaborationLocation(context).mode === "remote") {
    return queueRemoteIssueWrite(context, {
      operationId: mutation.operationId,
      kind: "issue-replace",
      issueId,
      next: (current, observed) => {
        const subject = current!;
        requireExpectedRevision(mutation, Number((subject.fields as Record<string, unknown>).revision));
        if ("relation" in parsed) assertObservedRelation(observed, issueId, parsed);
        return linkedSubject(subject, parsed, "unscoped", nowRfc3339());
      },
      origin: {
        verb: "linkIssue",
        request: { issueId, link: parsed, origin: "unscoped", actor: mutation.actor, expectedRevision: mutation.expectedRevision },
      },
    });
  }
  return linkIssueLocal(context, issueId, parsed, mutation);
}

/** Internal plan-scoped writer appending a scoped relation or provenance link. */
export async function linkIssueScoped(
  context: StoreContext,
  issueId: string,
  link: IssueLink,
  mutation: MutationContext,
): Promise<IssueReceipt> {
  assertIssueWriteSeat(mutation.actor);
  const parsed = parseIssuePayload<IssueLink>("IssueLink", link, "relation" in link ? "relation" : "kind");
  if (resolveCollaborationLocation(context).mode === "remote") {
    return queueRemoteIssueWrite(context, {
      operationId: mutation.operationId,
      kind: "issue-replace",
      issueId,
      next: (current, observed) => {
        const subject = current!;
        requireExpectedRevision(mutation, Number((subject.fields as Record<string, unknown>).revision));
        if ("relation" in parsed) assertObservedRelation(observed, issueId, parsed);
        return linkedSubject(subject, parsed, "scoped", nowRfc3339());
      },
      origin: {
        verb: "linkIssue",
        request: { issueId, link: parsed, origin: "scoped", actor: mutation.actor, expectedRevision: mutation.expectedRevision },
      },
    });
  }
  return linkIssueScopedLocal(context, issueId, parsed, mutation);
}


function milestoneIdForOperation(operationId: string): string {
  const digest = createHash("sha256").update(`milestone:${operationId}`, "utf8").digest();
  const hex = Buffer.from(digest.subarray(0, 16)).toString("hex");
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-4${hex.slice(13, 16)}-a${hex.slice(17, 20)}-${hex.slice(20, 32)}`;
}

type MilestoneWriteResult = Readonly<{ changed: boolean; revision: number }>;

function recordedMilestoneResult(value: unknown): MilestoneWriteResult | null {
  if (value === null || typeof value !== "object") return null;
  const body = value as Record<string, unknown>;
  if (typeof body.changed !== "boolean" || !Number.isSafeInteger(body.revision) || (body.revision as number) < 0) {
    return null;
  }
  return { changed: body.changed, revision: body.revision as number };
}

function observedMilestones(current: Record<string, unknown>): Array<Record<string, unknown>> {
  return current.milestones as Array<Record<string, unknown>>;
}

function milestoneWriteResult(
  milestoneId: string,
): (current: Record<string, unknown>, subject: Record<string, unknown>) => MilestoneWriteResult {
  return (current, subject) => {
    const before = observedMilestones(current).find((entry) => entry.milestoneId === milestoneId);
    const after = observedMilestones(subject).find((entry) => entry.milestoneId === milestoneId);
    if (after === undefined) {
      return { changed: before !== undefined, revision: typeof before?.revision === "number" ? before.revision : 0 };
    }
    return {
      changed: before === undefined || after.revision !== before.revision,
      revision: typeof after.revision === "number" ? after.revision : 0,
    };
  };
}

function confirmedMilestoneReceipt(intent: RemoteIntent, projectId: string, milestoneId: string): MilestoneReceipt {
  if (intent.confirmed === null) {
    throw new MilestoneError(
      "milestone.operation-conflict",
      `Operation ${intent.operationId} is confirmed without a recorded provider effect; nothing was read or changed.`,
    );
  }
  const result = recordedMilestoneResult(intent.result);
  if (result === null) {
    throw new MilestoneError(
      "milestone.operation-conflict",
      `Operation ${intent.operationId} is confirmed without its recorded business result, so its change and revision ` +
        `cannot be reported. Inspect it with mstar store collaboration remote outbox-show --harness <abs> ` +
        `--operation ${intent.operationId}; nothing was read or changed.`,
    );
  }
  return {
    projectId,
    milestoneId,
    revision: result.revision,
    storeRevision: 0,
    changed: result.changed,
  };
}

async function queueMilestoneWrite(
  context: StoreContext,
  projectId: string,
  operationId: string,
  milestoneId: string,
  expectedStoreRevision: number,
  origin: RemoteWriteOrigin,
  next: (current: Record<string, unknown>, issues: readonly RemoteIssue[]) => Record<string, unknown>,
): Promise<MilestoneReceipt> {
  if (!Number.isSafeInteger(expectedStoreRevision) || expectedStoreRevision < 0) {
    failMilestone("milestone.invalid-input", "A non-negative expected store revision is required.");
  }
  const { prepareRemoteProjectWrite, pendingRemoteEffect } = await import("../domains/collaboration/collaboration-remote.js");
  const intent = await prepareRemoteProjectWrite(context, {
    projectId,
    operationId,
    origin,
    next,
    result: milestoneWriteResult(milestoneId),
    guard: ({ observationRevision }) => {
      if (observationRevision === expectedStoreRevision) return;
      failMilestone(
        "milestone.revision-conflict",
        `Project ${projectId}'s observed base is revision ${String(observationRevision)}, not the ` +
          `${String(expectedStoreRevision)} this write was planned against; another write or observation moved it. ` +
          `Read this project's current observation revision with ` +
          `\`mstar store collaboration remote status --harness <abs> --project ${projectId}\`, pass it as ` +
          `--expect-store, then retry with a fresh --operation. Nothing was enqueued.`,
      );
    },
  });
  if (intent.confirmed !== null) return confirmedMilestoneReceipt(intent, projectId, milestoneId);
  throw pendingRemoteEffect(intent);
}

function openIssuesOf(issues: readonly RemoteIssue[], milestoneId: string): number {
  return issues.filter(
    (issue) =>
      issue.mstar !== null &&
      issue.mstar.fields.milestoneId === milestoneId &&
      issue.mstar.fields.disposition === "open",
  ).length;
}

function assignedIssuesOf(issues: readonly RemoteIssue[], milestoneId: string): number {
  return issues.filter((issue) => issue.mstar !== null && issue.mstar.fields.milestoneId === milestoneId).length;
}

/** Add a milestone in local/mirror or remote collaboration mode. */
export async function addMilestone(
  context: StoreContext,
  input: MilestoneAdd,
  mutation: MilestoneMutation,
): Promise<MilestoneReceipt> {
  if (resolveCollaborationLocation(context).mode === "remote") {
    if (!mutation || typeof mutation.operationId !== "string" || !mutation.operationId.trim()) {
      failMilestone("milestone.invalid-input", "A non-empty operationId is required.");
    }
    if (!validMilestoneName(input.name) || !validMilestoneOrdinal(input.ordinal) || !validEffortSessions(input.effortSessions)) {
      failMilestone("milestone.invalid-input", "Name, effort sessions, or ordinal is invalid.");
    }
    const at = new Date().toISOString();
    const milestoneId = milestoneIdForOperation(mutation.operationId);
    return queueMilestoneWrite(
      context,
      input.projectId,
      mutation.operationId,
      milestoneId,
      mutation.expectedStoreRevision,
      {
        verb: "milestone-add",
        request: {
          projectId: input.projectId,
          name: input.name.trim(),
          effortSessions: input.effortSessions,
          ordinal: input.ordinal,
          expectedStoreRevision: mutation.expectedStoreRevision,
        },
      },
      (current) => ({
        ...current,
        milestones: [
          ...observedMilestones(current),
          {
            milestoneId,
            name: input.name.trim(),
            effortSessions: input.effortSessions,
            status: "planned",
            ordinal: input.ordinal,
            revision: 1,
            createdAt: at,
            updatedAt: at,
          },
        ],
      }),
    );
  }
  return addMilestoneLocal(context, input, mutation);
}

/** Update a milestone in local/mirror or remote collaboration mode. */
export async function updateMilestone(
  context: StoreContext,
  projectId: string,
  milestoneId: string,
  patch: MilestonePatch,
  mutation: MilestoneMutation,
): Promise<MilestoneReceipt> {
  if (
    !patch ||
    !Object.keys(patch).length ||
    Object.keys(patch).some((key) => !["name", "effortSessions", "ordinal", "status"].includes(key))
  ) {
    return Promise.reject(new MilestoneError("milestone.invalid-input", "A non-empty milestone patch is required."));
  }
  if (resolveCollaborationLocation(context).mode === "remote") {
    if (!mutation || typeof mutation.operationId !== "string" || !mutation.operationId.trim()) {
      failMilestone("milestone.invalid-input", "A non-empty operationId is required.");
    }
    if (patch.name !== undefined && !validMilestoneName(patch.name)) {
      failMilestone("milestone.invalid-input", "Name, effort sessions, or ordinal is invalid.");
    }
    if (patch.effortSessions !== undefined && !validEffortSessions(patch.effortSessions)) {
      failMilestone("milestone.invalid-input", "Name, effort sessions, or ordinal is invalid.");
    }
    if (patch.ordinal !== undefined && !validMilestoneOrdinal(patch.ordinal)) {
      failMilestone("milestone.invalid-input", "Name, effort sessions, or ordinal is invalid.");
    }
    const at = new Date().toISOString();
    return queueMilestoneWrite(
      context,
      projectId,
      mutation.operationId,
      milestoneId,
      mutation.expectedStoreRevision,
      { verb: "milestone-update", request: { projectId, milestoneId, patch, expectedStoreRevision: mutation.expectedStoreRevision } },
      (current, issues) => {
        const rows = observedMilestones(current);
        const row = rows.find((entry) => entry.milestoneId === milestoneId);
        if (row === undefined) throw new MilestoneError("milestone.not-found", `Milestone ${milestoneId} is not observed in project ${projectId}.`);
        const nextStatus = (patch.status ?? row.status) as ProjectMilestoneStatus;
        if (!Object.hasOwn(MILESTONE_TRANSITIONS, nextStatus)) failMilestone("milestone.invalid-input", "Milestone status is invalid.");
        if (!MILESTONE_TRANSITIONS[row.status as ProjectMilestoneStatus].includes(nextStatus)) {
          failMilestone("milestone.invalid-transition", `Cannot transition ${String(row.status)} to ${nextStatus}.`);
        }
        if (nextStatus === "delivered" && openIssuesOf(issues, milestoneId) > 0) {
          failMilestone("milestone.open-issues", "A milestone with open issues cannot be delivered.");
        }
        const name = patch.name === undefined ? String(row.name) : patch.name.trim();
        const effortSessions = patch.effortSessions === undefined ? (row.effortSessions as number | null) : patch.effortSessions;
        const ordinal = patch.ordinal === undefined ? (row.ordinal as number) : patch.ordinal;
        const changed = name !== row.name || effortSessions !== row.effortSessions || ordinal !== row.ordinal || nextStatus !== row.status;
        return {
          ...current,
          milestones: rows.map((entry) =>
            entry.milestoneId === milestoneId
              ? {
                  ...entry,
                  name,
                  effortSessions,
                  ordinal,
                  status: nextStatus,
                  revision: (entry.revision as number) + (changed ? 1 : 0),
                  updatedAt: changed ? at : entry.updatedAt,
                }
              : entry,
          ),
        };
      },
    );
  }
  return updateMilestoneLocal(context, projectId, milestoneId, patch, mutation);
}

/** Remove an empty milestone (idempotent via the shared operation ledger; refuses `milestone.not-empty` while issues remain). */
export async function removeMilestone(
  context: StoreContext,
  projectId: string,
  milestoneId: string,
  mutation: MilestoneMutation,
): Promise<MilestoneReceipt> {
  if (resolveCollaborationLocation(context).mode === "remote") {
    if (!mutation || typeof mutation.operationId !== "string" || !mutation.operationId.trim()) {
      failMilestone("milestone.invalid-input", "A non-empty operationId is required.");
    }
    return queueMilestoneWrite(
      context,
      projectId,
      mutation.operationId,
      milestoneId,
      mutation.expectedStoreRevision,
      { verb: "milestone-remove", request: { projectId, milestoneId, expectedStoreRevision: mutation.expectedStoreRevision } },
      (current, issues) => {
        const rows = observedMilestones(current);
        if (!rows.some((entry) => entry.milestoneId === milestoneId)) {
          throw new MilestoneError("milestone.not-found", `Milestone ${milestoneId} is not observed in project ${projectId}.`);
        }
        const held = assignedIssuesOf(issues, milestoneId);
        if (held > 0) {
          failMilestone(
            "milestone.not-empty",
            `Milestone ${milestoneId} still holds ${held} issue(s); settled rows count too, so reassign or clear them before the removal. Nothing was enqueued.`,
          );
        }
        return { ...current, milestones: rows.filter((entry) => entry.milestoneId !== milestoneId) };
      },
    );
  }
  return removeMilestoneLocal(context, projectId, milestoneId, mutation);
}

type MilestoneQuerySources = StoreReadSourcesShape<unknown, { db: StoreDb }, RemoteReadView>;

/** Build a mode-routing milestone read query descriptor. */
export function queryMilestones(projectId: string, milestoneId?: string): StoreReadQuery<MilestoneRead, MilestoneQuerySources> {
  return {
    view: milestoneId ? "milestone-status" : "milestones",
    needsProjection: false,
    documents: "not-requested",
    collaboration: { scope: { kind: "milestone", key: milestoneId === undefined ? projectId : `${projectId}:${milestoneId}` }, required: true, projectIds: [projectId] },
    execution: "not-requested",
    run: (sources) => {
      if (sources.remote !== null) return { data: remoteMilestones(sources.remote, projectId, milestoneId) };
      if (sources.collaboration === null) {
        throw new MilestoneError("store.not-active", "This milestone read requires the collaboration authority, which was not opened for this request.");
      }
      return { data: readMilestonesOn(sources.collaboration.db, projectId, milestoneId) };
    },
  };
}

/** Build a mode-routing milestone-names query descriptor. */
export function queryMilestoneNames(): StoreReadQuery<MilestoneNamesRead, MilestoneQuerySources> {
  return {
    view: "milestone-names",
    needsProjection: false,
    documents: "not-requested",
    collaboration: { scope: { kind: "repository", key: "milestone-names:repository" }, required: true },
    execution: "not-requested",
    run: (sources) => {
      if (sources.remote !== null) return { data: remoteMilestoneNames(sources.remote) };
      if (sources.collaboration === null) {
        throw new MilestoneError("store.not-active", "This milestone read requires the collaboration authority, which was not opened for this request.");
      }
      return { data: readMilestoneNamesOn(sources.collaboration.db) };
    },
  };
}
