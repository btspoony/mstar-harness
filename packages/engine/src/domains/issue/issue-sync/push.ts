import { createHash } from "node:crypto";
import type { Severity } from "../../../kernel/core.js";
import type { StoreDb } from "../../../kernel/contracts.js";
import { REPOSITORY_BINDING_ID, type Disposition, type IssueKind } from "../../../kernel/contracts.js";
import { BLOCKING_MOVE_PHASES_SQL } from "../../../kernel/collaboration-baseline.js";
import {
  markApplied,
  markFailed,
  markUnconfirmed,
  markUnconfirmedCreate,
  planItem as openLedgerCycle,
  readItem,
  SyncError,
} from "../issue-sync.js";
import { canonicalStateOfDisposition, isTerminalDisposition } from "./field-mapping.js";
import { encodeMarker, type MarkerBundle } from "./marker.js";
import type { ProviderWritePayload, SyncProvider } from "./provider.js";

export const PUSH_DIRECTION = "push" as const;

export type PushContext = {
  provider: SyncProvider;
  bundle?: MarkerBundle;
};

export type PushCandidate = {
  localId: string;
  title: string;
  kind: IssueKind;
  severity: Severity;
  disposition: Disposition;
  impact: string;
  acceptance: string;
};

export type PushAction = "create" | "update" | "close" | "reopen";

export type PushPlan = {
  localId: string;
  action: PushAction;
  externalId: string | null;
  title: string;
  body: string;
  marker: string;
  bundle?: MarkerBundle;
  requestHash: string;
};

export type PlanOutcome =
  | { outcome: "planned"; plan: PushPlan }
  | { outcome: "skipped"; localId: string; reason: string };

export type PushResult = {
  localId: string;
  outcome: "confirmed" | "refused" | "ambiguous";
  externalId?: string | null;
  url?: string | null;
  remoteUpdatedAt?: string | null;
  cause?: string | null;
};

export type PushOutcome = {
  localId: string;
  outcome: "applied" | "unconfirmed" | "refused";
  externalId: string | null;
  cause?: string;
};

/** Local captures that may be planned: provider='local' rows not frozen by a blocking move. */
export function selectPushCandidates(db: StoreDb): PushCandidate[] {
  return db
    .prepare(
      "select id as localId, title, kind, severity, disposition, impact, acceptance from issues" +
        " where provider = 'local'" +
        " and not exists (" +
        "   select 1 from issue_moves m where m.role = 'source'" +
        `   and m.phase in (${BLOCKING_MOVE_PHASES_SQL}) and m.source_issue_id = issues.id` +
        " )" +
        " order by id",
    )
    .all() as PushCandidate[];
}

// see docs/specs/architecture/collaboration-authority.md — stable hash of the planned title, normalized body and canonical open/closed state.
export function requestHash(payload: ProviderWritePayload): string {
  // see docs/adr/implemented/architecture/2026-12-27-lightweight-remote-collaboration.md — provider round-trips may append a trailing newline; compare normalized bodies.
  const body = payload.body.replace(/\r\n/g, "\n").replace(/\n+$/, "");
  return createHash("sha256").update(JSON.stringify([payload.title, body, payload.state])).digest("hex");
}

function bodyFor(candidate: PushCandidate, marker: string): string {
  return "## Impact\n\n" + candidate.impact + "\n\n## Acceptance\n\n" + candidate.acceptance + "\n\n" + marker;
}

/**
 * Plan one candidate as a one-step create, update, or close payload.
 * Nothing leaves this process: the host writes the payload with its own tools.
 */
export function planItem(db: StoreDb, context: PushContext, candidate: PushCandidate): PlanOutcome {
  const localId = candidate.localId;
  const ledger = readItem(db, { direction: PUSH_DIRECTION, localId });
  const externalId = ledger?.externalId ?? null;
  const marker = encodeMarker({
    localId,
    ...(context.bundle === undefined ? {} : { bundle: context.bundle }),
  });
  const body = bodyFor(candidate, marker);
  // see docs/specs/architecture/collaboration-authority.md — a create hashes as the open state the host creates; a local terminal disposition then plans a close.
  const state = externalId === null ? "open" : canonicalStateOfDisposition(candidate.disposition);
  const hash = requestHash({ title: candidate.title, body, state });

  const terminal = isTerminalDisposition(candidate.disposition) && externalId !== null;
  const remoteClosed = ledger?.pendingTarget === "close";
  const action: PushAction =
    externalId === null ? "create" : terminal ? "close" : remoteClosed ? "reopen" : "update";
  if (externalId !== null && ledger?.itemState === "applied" && ledger.lastRequestHash === hash) {
    // see docs/specs/architecture/collaboration-authority.md — the hash covers canonical open/closed state, so a reopen differs from a confirmed close and a confirmed reopen settles unchanged.
    return { outcome: "skipped", localId, reason: "unchanged" };
  }
  if (externalId === null && ledger?.itemState === "pending") {
    const replay = ledger.lastRequestHash === hash && ledger.pendingTarget === "create";
    if (!replay) return { outcome: "skipped", localId, reason: "unconfirmed-create" };
  }
  const operationId = "issue-sync:pending:" + context.provider + ":" + localId + ":" + action + ":" + hash;
  openLedgerCycle(db, {
    direction: PUSH_DIRECTION,
    localId,
    externalId: action === "create" ? null : externalId,
    remoteUpdatedAt: null,
    requestHash: hash,
    target: action,
    operationId,
  });
  return {
    outcome: "planned",
    plan: {
      localId,
      action,
      externalId: action === "create" ? null : externalId,
      title: candidate.title,
      body,
      marker,
      ...(context.bundle === undefined ? {} : { bundle: context.bundle }),
      requestHash: hash,
    },
  };
}

/** Record what the host's provider tools reported for the items `pending` planned. */
export function recordResults(db: StoreDb, results: readonly PushResult[]): PushOutcome[] {
  return results.map((result) => recordOne(db, result));
}

function recordOne(db: StoreDb, result: PushResult): PushOutcome {
  const localId = typeof result.localId === "string" ? result.localId.trim() : "";
  try {
    if (localId === "") throw new SyncError("sync.invalid-input", "localId must be a non-empty string");
    const ledger = readItem(db, { direction: PUSH_DIRECTION, localId });
    if (ledger === null) {
      throw new SyncError(
        "sync.not-found",
        "no push ledger row for this item, so it was never planned; re-run `mstar issue-sync pending` and apply the results it produced",
      );
    }
    if (result.outcome === "refused") {
      const cause =
        (result.cause ?? "the remote refused the write") +
        " - nothing was applied; fix that cause in the remote provider, then run `mstar issue-sync pending` again, which plans the same write";
      const message = "[sync.write-refused] " + cause;
      markFailed(db, {
        direction: PUSH_DIRECTION,
        localId,
        error: message,
        operationId: "issue-sync:apply:" + localId + ":refused:" + ledger.revision,
      });
      return { localId, outcome: "refused", externalId: null, cause: message };
    }
    if (result.outcome === "ambiguous") {
      if (ledger.externalId === null) {
        markUnconfirmedCreate(db, {
          direction: PUSH_DIRECTION,
          localId,
          operationId: "issue-sync:apply:" + localId + ":ambiguous-create:" + ledger.revision,
        });
        return {
          localId,
          outcome: "unconfirmed",
          externalId: null,
          cause:
            (result.cause ?? "the remote did not confirm the create") +
            " - it stays unconfirmed: run `mstar issue-sync ingest --records <file|->` with the remote listing so its marker associates the issue; the next pending never creates it twice",
        };
      }
      markUnconfirmed(db, {
        direction: PUSH_DIRECTION,
        localId,
        operationId: "issue-sync:apply:" + localId + ":ambiguous:" + ledger.revision,
      });
      return {
        localId,
        outcome: "unconfirmed",
        externalId: ledger.externalId,
        ...(result.cause == null ? {} : { cause: result.cause }),
      };
    }
    const externalId =
      typeof result.externalId === "string" && result.externalId.trim() !== "" ? result.externalId.trim() : null;
    if (externalId === null) {
      throw new SyncError(
        "sync.invalid-input",
        "a confirmed result must name the remote issue in `externalId`; nothing was recorded for this item. Re-send the entry with the identifier the tool returned",
      );
    }
    if (ledger.externalId !== null && ledger.externalId !== externalId) {
      throw new SyncError(
        "sync.identity-conflict",
        "this item already points at " + JSON.stringify(ledger.externalId) + ", so " + JSON.stringify(externalId) +
          " cannot be recorded from a tool result and nothing was written. Run `mstar issue-sync ingest --records <file|->` so the remote issue is associated by its marker, or correct the result",
      );
    }
    markApplied(db, {
      direction: PUSH_DIRECTION,
      localId,
      externalId,
      remoteUpdatedAt: result.remoteUpdatedAt ?? null,
      operationId: "issue-sync:apply:" + localId + ":confirmed:" + externalId + ":" + ledger.revision,
    });
    return { localId, outcome: "applied", externalId };
  } catch (error) {
    if (!(error instanceof SyncError)) throw error;
    return { localId: localId === "" ? "(entry)" : localId, outcome: "refused", externalId: null, cause: error.message };
  }
}

/** Ledger binding id every row in this module belongs to. */
export const SYNC_BINDING_ID = REPOSITORY_BINDING_ID;
