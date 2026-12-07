import { createHash } from "node:crypto";
import { resolveCollaborationLocation } from "./kernel/collaboration-identity.js";
import type { RemoteIntent, RemoteIssue, RemoteWriteOrigin } from "./collaboration-remote.js";
import { remoteMilestoneNames, remoteMilestones, type RemoteReadView } from "./collaboration-remote-read.js";
import type {
  MilestoneAdd,
  MilestoneMutation,
  MilestoneNamesRead,
  MilestonePatch,
  MilestoneRead,
  MilestoneReceipt,
  ProjectMilestoneStatus,
  StoreContext,
  StoreDb,
  StoreReadQuery,
  StoreReadSourcesShape,
} from "./kernel/contracts.js";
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
} from "./milestone-store-core.js";

export * from "./milestone-store-core.js";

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
  const { prepareRemoteProjectWrite, pendingRemoteEffect } = await import("./collaboration-remote.js");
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
