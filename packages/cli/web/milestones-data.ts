/**
 * see packages/cli/web/milestones-data.ts - The host's half of the repository Milestones destination: the milestone read, the C1 write channel, and
 * the copy composition the shared screen needs. The milestone body reads the
 * milestone view, which needs no execution store, so a fresh clone or remote-only
 * checkout still renders repository milestones.
 */
import type { IssuePage, MilestoneRead as MilestoneReadDTO } from "@mstar-harness/engine/kernel";
import {
  ASSIGNABLE_ISSUE_LIMIT,
  createMilestoneDraftStore,
  milestoneDraftTargetKey,
  milestonesArm,
  requiredCollaborationRefusal,
  type AssignableIssuesRead,
  type Copy,
  type MilestoneWriteSurface,
  type MilestonesCopy,
  type MilestonesModel,
  type Resolved,
} from "@mstar-harness/ui";

import { UNREACHABLE, asEnvelope, refusalMessage } from "./read-envelope";

/** The repository milestone read: the milestone body's own source, execution-free. */
export const MILESTONES_PATH = "/api/milestones";

/** The one milestone write route; the verb rides the request body. */
export const MILESTONE_WRITE_PATH = "/api/milestones";

/**
 * The C1 retry policy, host-local: one id — and the whole request it was minted
 * for — per LOGICAL write, retained across a transport-ambiguous failure so the
 * retry replays the engine's recorded receipt instead of writing twice. A
 * terminal answer (success or a refusal the store itself made) settles it.
 */
export function milestoneWriteIds(): {
  for(signature: string, request: { expectedStoreRevision: number }): { operationId: string; request: { expectedStoreRevision: number } };
  settled(): void;
} {
  let pending: { signature: string; operationId: string; request: { expectedStoreRevision: number } } | null = null;
  return {
    for(signature, request) {
      if (pending !== null && pending.signature === signature) return { operationId: pending.operationId, request: pending.request };
      pending = { signature, operationId: crypto.randomUUID(), request };
      return { operationId: pending.operationId, request: pending.request };
    },
    settled() {
      pending = null;
    },
  };
}

/**
 * Compose the shared Milestones screen's copy from one dictionary: the board's
 * own words plus the two absence arms, whose headings name the body they belong to.
 */
export function milestonesCopy(copy: Copy): MilestonesCopy {
  const heading = copy.milestones.milestonesHeading;
  return {
    ...copy.milestones,
    absence: {
      empty: { ...copy.state.empty, heading },
      unavailable: { ...copy.state.unavailable, heading },
      "not-applicable": { ...copy.state["not-applicable"], heading },
    },
  };
}

/** What the repository milestone body is handed, plus the revision a write guards on. */
export type MilestonesOutcome =
  | { kind: "loading" }
  | {
      kind: "ready";
      milestones: Resolved<MilestonesModel>;
      /** see packages/cli/web/milestones-data.ts - The store revision of the SAME milestone read that produced the arm. A write hashes it into its request, so a stale observation is refused (`milestone.revision-conflict`) instead of overwriting another writer. `null` when the collaboration observation carries no revision — the forms are read-only then, because there is nothing honest to hash. */
      storeRevision: number | null;
    }
  | { kind: "failed"; message: string };

/**
 * One repository milestone read, resolved to the milestone body's arm.
 *
 * Reads the milestone view, not the aggregated `overview`: the milestone body's facts
 * are collaboration data, so this read must not require an execution store. A degraded
 * member is the arm the shared resolver makes of it, never a flattened null.
 */
export async function readMilestones(
  fetchImpl: typeof fetch,
  signal?: AbortSignal,
): Promise<
  { status: "ready"; milestones: Resolved<MilestonesModel>; storeRevision: number | null } | { status: "error"; message: string }
> {
  try {
    const response = await fetchImpl(MILESTONES_PATH, {
      headers: { accept: "application/json" },
      ...(signal === undefined ? {} : { signal }),
    });
    const body: unknown = await response.json().catch(() => null);
    if (!response.ok) return { status: "error", message: refusalMessage(body, response.status) };
    const envelope = asEnvelope<MilestoneReadDTO>(body);
    if (envelope === null) return { status: "error", message: "The milestone read answered with something that is not a read envelope." };
    // see packages/cli/web/milestones-data.ts - // why: A gap is not an empty milestone set: the authority could not establish
    // what the repository owns, so the read fails rather than claiming nothing is there.
    const gap = requiredCollaborationRefusal(envelope);
    if (gap !== null) return { status: "error", message: gap };
    return {
      status: "ready",
      milestones: milestonesArm({ state: "read", data: envelope.data }),
      storeRevision: envelope.storeRevision,
    };
  } catch {
    return { status: "error", message: UNREACHABLE };
  }
}

/** The milestone body outcome for a settled read. */
export function milestonesOutcome(
  result:
    | { status: "loading" }
    | { status: "ready"; milestones: Resolved<MilestonesModel>; storeRevision: number | null }
    | { status: "error"; message: string },
): MilestonesOutcome {
  switch (result.status) {
    case "loading":
      return { kind: "loading" };
    case "ready":
      return { kind: "ready", milestones: result.milestones, storeRevision: result.storeRevision };
    case "error":
      return { kind: "failed", message: result.message };
  }
}

/** One milestone mutation the dashboard posts. */
export type MilestoneMutationRequest =
  | { verb: "create"; input: { name: string; effortSessions: number | null; ordinal: number } }
  | { verb: "update"; milestoneId: string; patch: { name?: string; effortSessions?: number | null; status?: string } }
  | { verb: "remove"; milestoneId: string }
  | { verb: "assign"; issueId: string; milestoneId: string | null; issueRevision: number };

/**
 * One milestone write through the dashboard's own route, carrying the observed
 * store revision from the read that rendered the forms. A refusal is the
 * store's own code and message, verbatim — the caller surfaces it and, for
 * `milestone.revision-conflict`, re-reads.
 */
export async function writeMilestone(
  fetchImpl: typeof fetch,
  request: MilestoneMutationRequest & { expectedStoreRevision: number; operationId: string },
): Promise<{ status: "ok"; receipt: unknown } | { status: "refused"; code: string; message: string }> {
  try {
    const response = await fetchImpl(MILESTONE_WRITE_PATH, {
      method: "POST",
      headers: { accept: "application/json", "content-type": "application/json" },
      body: JSON.stringify(request),
    });
    const body: unknown = await response.json().catch(() => null);
    if (!response.ok) {
      const refusal = body as { error?: { code?: unknown; message?: unknown } } | null;
      return {
        status: "refused",
        code: typeof refusal?.error?.code === "string" ? refusal.error.code : "dashboard-write",
        message: typeof refusal?.error?.message === "string" ? refusal.error.message : refusalMessage(body, response.status),
      };
    }
    const receipt = body as { data?: unknown } | null;
    return { status: "ok", receipt: receipt?.data ?? null };
  } catch {
    return { status: "refused", code: "transport-error", message: UNREACHABLE };
  }
}

/**
 * What one settled milestone write does to the open page.
 *
 * The page's whole conflict contract is this function's output, so it is asserted
 * without a DOM:
 *
 *  - an ACCEPTED write moved the store: the milestone read re-issues (the forms must
 *    re-arm on the new revision) and the operator's draft is cleared;
 *  - `milestone.revision-conflict` also moved the store: the read re-issues so the
 *    next submission carries the fresh revision — and the draft is KEPT, because
 *    the text the operator typed is theirs and only an accepted write replaces it;
 *  - an input refusal or any other terminal refusal wrote nothing: no re-read (a
 *    reload would unmount the forms mid-edit for no fact) and the draft stays;
 *  - an ambiguous transport failure (`transport-error`) is not a verdict: nothing
 *    re-reads and the draft stays, so a retry replays the engine's receipt;
 *  - an assignment moves an ISSUE as well, so the issue list/picker re-read too.
 */
export type MilestoneWriteFollowUp = {
  /** see packages/cli/web/milestones-data.ts - Re-issue the milestone read (the forms' revision and the milestone body). */
  readonly reloadOverview: boolean;
  /** see packages/cli/web/milestones-data.ts - Re-issue the Issues list and the assign picker. */
  readonly refreshIssues: boolean;
  /** see packages/cli/web/milestones-data.ts - Keep the operator's typed draft (`false` clears it after an accepted write). */
  readonly keepDraft: boolean;
  /** see packages/cli/web/milestones-data.ts - Surface this refusal message, or `null` after an accepted write. */
  readonly refusal: string | null;
  /** see packages/cli/web/milestones-data.ts - Keep the logical write's operation id/revision for a retry of the same intent. */
  readonly retainOperation: boolean;
};

/** The page's conflict/idempotency policy for one settled milestone write. */
export function milestoneWriteFollowUp(
  request: { readonly verb: MilestoneMutationRequest["verb"] },
  result: { status: "ok"; receipt: unknown } | { status: "refused"; code: string; message: string },
): MilestoneWriteFollowUp {
  const accepted = result.status === "ok";
  const ambiguous = result.status === "refused" && result.code === "transport-error";
  const conflict = result.status === "refused" && result.code === "milestone.revision-conflict";
  const reloadOverview = accepted || conflict;
  return {
    reloadOverview,
    refreshIssues: reloadOverview && request.verb === "assign",
    keepDraft: !accepted,
    refusal: result.status === "refused" ? result.message : null,
    retainOperation: ambiguous,
  };
}

/** The page state one settled milestone write can move. */
export type MilestonePageState = {
  /** see packages/cli/web/milestones-data.ts - The milestone read's reload token (the forms' revision and the milestone body). */
  readonly overviewReloadToken: number;
  /** see packages/cli/web/milestones-data.ts - The Issues list / assign picker refresh token. */
  readonly issuesRefreshToken: number;
  /** see packages/cli/web/milestones-data.ts - What the write surface renders: busy, the store's message, and the draft verdict. */
  readonly writes: { readonly busy: boolean; readonly refusal: string | null; readonly keepDraft: boolean | undefined };
  /** see packages/cli/web/milestones-data.ts - Whether the logical write's id/revision is retained (a replays-able ambiguous attempt). */
  readonly operationPending: boolean;
};

/** The page state with one write in flight: busy, no verdict yet, its operation armed. */
export function milestoneWriteStarted(state: MilestonePageState): MilestonePageState {
  return { ...state, writes: { busy: true, refusal: null, keepDraft: undefined }, operationPending: true };
}

/**
 * Apply one settled write's policy to the page state — the transition `main.tsx`
 * performs, pure and asserted:
 *
 *  - `reloadOverview` bumps the milestone read token (accepted, or the conflict's re-read);
 *  - `refreshIssues` bumps the issues/picker token;
 *  - `writes.keepDraft` is the follow-up's verdict, with `busy` cleared and the
 *    store's message surfaced verbatim;
 *  - `retainOperation` keeps the logical write armed; a terminal answer settles it.
 */
export function applyMilestoneFollowUp(state: MilestonePageState, followUp: MilestoneWriteFollowUp): MilestonePageState {
  return {
    overviewReloadToken: state.overviewReloadToken + (followUp.reloadOverview ? 1 : 0),
    issuesRefreshToken: state.issuesRefreshToken + (followUp.refreshIssues ? 1 : 0),
    writes: { busy: false, refusal: followUp.refusal, keepDraft: followUp.keepDraft },
    operationPending: followUp.retainOperation,
  };
}

/** Re-exported so a screen's scoped element can be built without a second shape. */
export {
  ASSIGNABLE_ISSUE_LIMIT,
  createMilestoneDraftStore,
  milestoneDraftTargetKey,
  type AssignableIssuesRead,
  type MilestoneWriteSurface,
};
export type { IssuePage, MilestoneReadDTO };
