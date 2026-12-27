import type { CompleteCollaborationObservation } from "../kernel/collaboration-store.js";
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
  type StoreContext,
  type StoreDb,
  type StoreReadQuery,
  type StoreReadSourcesShape,
  type TerminalDisposition,
} from "../kernel/contracts.js";
import { remoteMilestoneNames, remoteMilestones, type RemoteReadView } from "../domains/collaboration/collaboration-remote-read.js";
import {
  appendOccurrenceLocal,
  assertIssueWriteSeat,
  assertTerminalDisposition,
  assignIssueMilestoneLocal,
  captureIssueLocal,
  closeIssueLocal,
  getIssueLocal,
  issuePageScope,
  linkIssueLocal,
  linkIssueScopedLocal,
  listIssuesLocal,
  reopenIssueLocal,
  requireNonblank,
  requiredObservation,
  showIssueLocal,
  triageIssueLocal,
  type IssueShow,
} from "../domains/issue/issue.js";
import {
  MilestoneError,
  addMilestoneLocal,
  failMilestone,
  readMilestoneNamesOn,
  readMilestonesOn,
  removeMilestoneLocal,
  updateMilestoneLocal,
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
  type RepositoryMilestoneDTO,
  type ProjectMilestoneStatus,
} from "../domains/issue/milestone-store.js";

function remoteWriteRefusal(verb: string): StoreError {
  return new StoreError(
    "collaboration.mode-unavailable",
    `${verb} writes nothing in a read-only provider observation cache. Edit the issue or milestone directly in GitHub or ` +
      `Linear and import it with \`mstar issue-sync ingest --records <file|->\`, or switch this checkout to local or ` +
      `mirror collaboration and retry the same verb. Nothing was written.`,
    {
      recovery:
        "Edit the issue or milestone directly in GitHub or Linear and import it with `mstar issue-sync ingest --records <file|->`, or switch this checkout to local or mirror collaboration and retry the same verb.",
    },
  );
}

/** Capture an issue in the configured local/mirror or remote collaboration authority. */
export async function captureIssue(
  context: StoreContext,
  input: CaptureInput,
  mutation: MutationContext,
): Promise<IssueReceipt> {
  assertIssueWriteSeat(mutation.actor);
  parseIssuePayload("CaptureInput", input);
  if (resolveCollaborationLocation(context).mode === "remote") throw remoteWriteRefusal("captureIssue");
  return captureIssueLocal(context, input, mutation);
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
  if (resolveCollaborationLocation(context).mode === "remote") throw remoteWriteRefusal("appendOccurrence");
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
    const { openRemoteReadView, remoteCollaborationObservation, remoteIssuePage } = await import(
      "../domains/collaboration/collaboration-remote-read.js"
    );
    const view = await openRemoteReadView(context);
    const collaboration = requiredObservation(
      remoteCollaborationObservation(view, issuePageScope(filter, limit, offset)),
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
          "with `mstar issue show --id <provider-issue-id>`.",
      );
    }
    const collaboration = requiredObservation(
      remoteCollaborationObservation(view, { kind: "query", key: `issue:${id}` }),
      `The remote observation for issue ${id}`,
    );
    return { ...read.detail, collaboration };
  }
  return getIssueLocal(context, id);
}

/** Show one issue by local id, portable `mstar:issue:<uuid>` ref, or remote provider id. */
export async function showIssue(context: StoreContext, id: string): Promise<IssueShow> {
  const target = requireNonblank("id", id);
  if (resolveCollaborationLocation(context).mode !== "remote") {
    return showIssueLocal(context, target);
  }
  const { openRemoteReadView, remoteCollaborationObservation, remoteIssueRead } = await import(
    "../domains/collaboration/collaboration-remote-read.js"
  );
  const view = await openRemoteReadView(context);
  const read = remoteIssueRead(view, target);
  const collaboration = remoteCollaborationObservation(view, { kind: "query", key: `issue:${target}` });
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
  if (resolveCollaborationLocation(context).mode === "remote") throw remoteWriteRefusal("triageIssue");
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
  if (resolveCollaborationLocation(context).mode === "remote") throw remoteWriteRefusal("closeIssue");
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
  if (resolveCollaborationLocation(context).mode === "remote") throw remoteWriteRefusal("reopenIssue");
  return reopenIssueLocal(context, issueId, payload, mutation);
}

/** Move an issue across collaboration authorities. */
export function moveIssue(
  context: StoreContext,
  issueId: string,
  input: IssueMove & { toAuthority: string },
  mutation: MutationContext & { expectedStoreRevision: number },
): Promise<MoveReceipt>;
export async function moveIssue(
  context: StoreContext,
  issueId: string,
  input: IssueMove & { toAuthority: string },
  mutation: MutationContext & { expectedStoreRevision: number },
): Promise<MoveReceipt> {
  assertIssueWriteSeat(mutation.actor);
  parseIssuePayload("IssueMove", input);
  if (input.toAuthority === undefined) {
    throw new IssueError(
      "issue.scope-refused",
      "An issue move requires --to-authority; intra-repository project moves are removed. Nothing was changed.",
    );
  }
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
    reason: input.reason.trim(),
    expectedRevision: mutation.expectedRevision,
    expectedStoreRevision: mutation.expectedStoreRevision,
  });
}

/** Assign or clear an issue's milestone. */
export async function assignIssueMilestone(
  context: StoreContext,
  issueId: string,
  input: MilestoneAssignment,
  mutation: MutationContext & { expectedStoreRevision: number },
): Promise<IssueReceipt> {
  assertIssueWriteSeat(mutation.actor);
  parseIssuePayload("MilestoneAssignment", input);
  const reason = input.reason.trim();
  if (!mutation.operationId?.trim() || !Number.isSafeInteger(mutation.expectedStoreRevision) || mutation.expectedStoreRevision < 0) {
    throw new IssueError("issue.scope-refused", "operationId and expectedStoreRevision are required");
  }
  if (resolveCollaborationLocation(context).mode === "remote") throw remoteWriteRefusal("assignIssueMilestone");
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
  if (resolveCollaborationLocation(context).mode === "remote") throw remoteWriteRefusal("linkIssue");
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
  if (resolveCollaborationLocation(context).mode === "remote") throw remoteWriteRefusal("linkIssue");
  return linkIssueScopedLocal(context, issueId, parsed, mutation);
}


/** Add a milestone in local/mirror or remote collaboration mode. */
export async function addMilestone(
  context: StoreContext,
  input: MilestoneAdd,
  mutation: MilestoneMutation,
): Promise<MilestoneReceipt> {
  if (resolveCollaborationLocation(context).mode === "remote") throw remoteWriteRefusal("addMilestone");
  return addMilestoneLocal(context, input, mutation);
}

/** Update a milestone in local/mirror or remote collaboration mode. */
export async function updateMilestone(
  context: StoreContext,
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
  if (resolveCollaborationLocation(context).mode === "remote") throw remoteWriteRefusal("updateMilestone");
  return updateMilestoneLocal(context, milestoneId, patch, mutation);
}

/** Remove an empty milestone (idempotent via the shared operation ledger; refuses `milestone.not-empty` while issues remain). */
export async function removeMilestone(
  context: StoreContext,
  milestoneId: string,
  mutation: MilestoneMutation,
): Promise<MilestoneReceipt> {
  if (resolveCollaborationLocation(context).mode === "remote") throw remoteWriteRefusal("removeMilestone");
  return removeMilestoneLocal(context, milestoneId, mutation);
}

type MilestoneQuerySources = StoreReadSourcesShape<unknown, { db: StoreDb }, RemoteReadView>;

/** Build a mode-routing milestone read query descriptor. */
export function queryMilestones(milestoneId?: string): StoreReadQuery<MilestoneRead, MilestoneQuerySources> {
  return {
    view: milestoneId ? "milestone-status" : "milestones",
    documents: "not-requested",
    collaboration: {
      scope: {
        kind: "milestone",
        key: milestoneId === undefined ? "milestones:repository" : `milestone:${milestoneId}`,
      },
      required: true,
    },
    execution: "not-requested",
    run: (sources) => {
      if (sources.remote !== null) return { data: remoteMilestones(sources.remote, milestoneId) };
      if (sources.collaboration === null) {
        throw new MilestoneError("store.not-active", "This milestone read requires the collaboration authority, which was not opened for this request.");
      }
      return { data: readMilestonesOn(sources.collaboration.db, milestoneId) };
    },
  };
}

/** Build a mode-routing milestone-names query descriptor. */
export function queryMilestoneNames(): StoreReadQuery<MilestoneNamesRead, MilestoneQuerySources> {
  return {
    view: "milestone-names",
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
