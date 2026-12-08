/**
 * ingest.ts — associate remote issues with the local rows they mirror, from a
 * listing the caller fetched with its own tools.
 *
 * It writes NOTHING outside the sync ledger: no local issue is created, updated
 * or closed, and no remote issue is touched. The association key is
 * `(repo, local)` read from the correlation marker (`marker.ts`), so the same
 * local id in two different repositories never collides:
 *
 * 1. the marker decodes, its `repo` is this repository's, its `author` is this
 *    checkout's, and `local` exists here → ASSOCIATE: the push row takes the
 *    remote id when it has none, takes the remote revision watermark, and the
 *    remote content is compared with the hash mstar last confirmed for it. A
 *    difference is DRIFT: reported, never repaired (mstar does not write back).
 * 2. ... its `author` differs from this checkout's → FOREIGN: another
 *    operator's clone of the same repository pushed it. Reported, no write.
 * 3. ... `local` is unknown in this store, or belongs to another project → ORPHAN.
 *    Reported, no write.
 * 4. no marker, a marker of the deleted format, or another repository's marker
 *    → UNMANAGED. Never adopted by title or description, and never written.
 *
 * shortcut: association is repo + local + git author, not a store id, so two
 * stores of the same repository used by one author can both hold `I-000123`; a
 * content difference then shows up as drift for the operator to resolve.
 * upgrade: carry a store id in the marker when same-author multi-clone drift
 * becomes common.
 *
 * This ingest deliberately bypasses the run lease. Association is not a send
 * right: it records a FACT about the remote (this issue carries this marker),
 * so two concurrent ingests associate the same fact and nothing races. What
 * protects a residue from being claimed by a run that did not plan it is the
 * unclaimed-row guard in `push.ts` `recordResults`, not this lease - which is
 * also why the association must never be recorded after an identity-conflict
 * refusal.
 */
import type { StoreDb } from "../../../kernel/store-db.js";
import type { LinearFacetMapping } from "../../../kernel/mstarc.js";
import {
  PUSH_DIRECTION,
  requestHash,
} from "./push.js";
import { priorityOfSeverity, severityOfPriority, labelOfKind } from "./field-mapping.js";
import { ISSUE_KINDS, type IssueKind } from "../../../kernel/contracts.js";
import { decodeMarker } from "./marker.js";
import type { ProviderItem, ProviderWritePayload } from "./provider.js";
import { isNewerInstant, SyncError, markApplied, planItem as openLedgerCycle, readItem, type SyncItem } from "../issue-sync.js";

/** What one associated (or refused) record says, in one shape per bucket. */
export type IngestEntry = {
  /** see docs/adr/implemented/architecture/2026-11-19-host-owned-linear-io.md - The local issue the marker names; null when the record carries no usable marker. */
  localId: string | null;
  externalId: string;
  url: string;
  /** see docs/adr/implemented/architecture/2026-11-19-host-owned-linear-io.md - Why the record landed in this bucket; absent on a clean association. */
  cause?: string;
};

export type IngestReport = {
  /** see docs/adr/implemented/architecture/2026-11-19-host-owned-linear-io.md - Associated and converged: the ledger now knows this remote issue. */
  associated: IngestEntry[];
  drift: IngestEntry[];
  /** see docs/adr/implemented/architecture/2026-11-19-host-owned-linear-io.md - Another git author's push of a local id in this same repository. */
  foreign: IngestEntry[];
  /** see docs/adr/implemented/architecture/2026-11-19-host-owned-linear-io.md - A marker naming a local issue this store does not have. */
  orphan: IngestEntry[];
  /** see docs/adr/implemented/architecture/2026-11-19-host-owned-linear-io.md - No usable marker, or one from another repository. */
  unmanaged: IngestEntry[];
};

/** Everything one ingest needs that is not the listing. */
export type IngestContext = {
  /** see docs/adr/implemented/architecture/2026-11-19-host-owned-linear-io.md - `"linear:<project_id>"`, the ledger's binding key. */
  bindingId: string;
  /** see docs/adr/implemented/architecture/2026-11-19-host-owned-linear-io.md - This checkout's repository identity and git author. */
  identity: { repo: string; author: string };
  /** see docs/adr/implemented/architecture/2026-11-19-host-owned-linear-io.md - The `.mstarc` mapping the pushed payload was built with. */
  mapping?: LinearFacetMapping;
};

/**
 * The label set mstar owns on this remote issue: the ledger row's recorded
 * `lastKindLabels` — the labels mstar actually wrote — or, with no row, the
 * label the current kind would write. A human label never enters it.
 *
 * `lastKindLabels` is the whole reason a stale label is caught: after an
 * unconfirmed update it still names the earlier label `push.ts` plans to remove
 * (`planOf` sends every recorded label but the desired one as `removeLabels`),
 * so a remote still carrying it is COMPARED instead of being dropped before the
 * hash and reported associated.
 * see docs/adr/implemented/architecture/2026-11-19-host-owned-linear-io.md
 */
function ownedLabels(ledger: SyncItem | null, kind: IssueKind, mapping?: LinearFacetMapping): readonly string[] {
  if (ledger !== null && ledger.lastKindLabels.length > 0) return ledger.lastKindLabels;
  return [labelOfKind(kind, mapping)];
}

/**
 * The payload hash a remote record describes, in the same shape `requestHash`
 * hashes, so it is comparable with the ledger's `last_request_hash`.
 *
 * `labels` is exactly the mstar-owned label set the remote currently carries,
 * in remote order, so a human label mstar never wrote (another kind's name, a
 * differently-cased copy) cannot report drift.
 * see docs/adr/implemented/architecture/2026-11-19-host-owned-linear-io.md
 *
 * shortcut: the priority band is recovered through the severity round trip, so
 * an absent or unrecognized remote priority reads as the medium band (3) rather
 * than as "no priority". upgrade: carry the priority band explicitly when the
 * remote starts omitting it.
 */
function remoteHash(record: ProviderItem, labels: readonly string[], mapping?: LinearFacetMapping): string {
  const payload: ProviderWritePayload = {
    title: record.title,
    description: record.description,
    priority: priorityOfSeverity(severityOfPriority(record.priority, mapping), mapping),
    state: record.state,
    labels: [...labels],
  };
  return requestHash(payload);
}

/**
 * Does the remote carry exactly the label the push would write now?
 * see docs/adr/implemented/architecture/2026-11-19-host-owned-linear-io.md
 */
function labelsConverged(presentOwned: readonly string[], desired: string): boolean {
  return presentOwned.length === 1 && presentOwned[0] === desired;
}

/** see docs/adr/implemented/architecture/2026-11-19-host-owned-linear-io.md - The store project a `"linear:<project_id>"` binding drives (`sync.invalid-input` otherwise). */
function projectIdOf(bindingId: string): string {
  const prefix = "linear:";
  if (typeof bindingId !== "string" || !bindingId.startsWith(prefix) || bindingId.length === prefix.length) {
    throw new SyncError("sync.invalid-input", `bindingId must be "${prefix}<project_id>"; ingest drives one Linear binding`);
  }
  return bindingId.slice(prefix.length);
}

/** see docs/adr/implemented/architecture/2026-11-19-host-owned-linear-io.md - Does ANY issue in this store carry this id? Used only to word the orphan cause. */
function localIssueExists(db: StoreDb, localId: string): boolean {
  return db.prepare("select id from issues where id = ?").get(localId) !== undefined;
}

/**
 * The local row's kind — the one field that decides which remote label mstar
 * owns. `undefined` when this project has no such issue, which is the orphan
 * case: no local row means no owned label, so no hash is compared at all.
 * see docs/adr/implemented/architecture/2026-11-19-host-owned-linear-io.md
 */
function localKindInProject(db: StoreDb, projectId: string, localId: string): IssueKind | undefined {
  const row = db.prepare("select kind from issues where id = ? and project_id = ?").get(localId, projectId) as
    | { kind?: unknown }
    | undefined;
  // The column's CHECK constraint keeps this enum-valid; the guard keeps a store
  // written before the constraint from reaching `labelOfKind` as an unknown kind.
  // see packages/engine/src/kernel/store-db.ts
  const kind = row?.kind;
  return typeof kind === "string" && (ISSUE_KINDS as readonly string[]).includes(kind) ? (kind as IssueKind) : undefined;
}

function associate(db: StoreDb, context: IngestContext, localId: string, record: ProviderItem): void {
  const key = { bindingId: context.bindingId, direction: PUSH_DIRECTION, localId };
  const ledger = readItem(db, key);
  if (
    ledger !== null &&
    ledger.itemState === "applied" &&
    ledger.externalId === record.externalId &&
    !isNewerInstant(record.updatedAt, ledger.lastRemoteUpdatedAt)
  ) {
    return;
  }
  const step = "linear-ingest:" + context.bindingId + ":" + record.externalId + ":" + record.updatedAt;
  if (ledger === null) {
    openLedgerCycle(db, { ...key, externalId: record.externalId, operationId: step + ":plan" });
  }
  markApplied(db, {
    ...key,
    // see docs/adr/implemented/architecture/2026-11-19-host-owned-linear-io.md - Only a row with no identity takes this one: an identity mstar already
    // confirmed is a fact, and overwriting it would move the mirror silently.
    ...(ledger?.externalId == null ? { externalId: record.externalId } : {}),
    remoteUpdatedAt: record.updatedAt,
    operationId: step + ":applied",
  });
}

/** Ingest one listing. Records are independent: one bucket entry each, in order. */
export function ingestRecords(
  db: StoreDb,
  context: IngestContext,
  records: readonly ProviderItem[],
): IngestReport {
  const report: IngestReport = { associated: [], drift: [], foreign: [], orphan: [], unmanaged: [] };
  for (const record of records) {
    const entry: IngestEntry = { localId: null, externalId: record.externalId, url: record.url };
    const marker = decodeMarker(record.description);
    if (marker === null) {
      report.unmanaged.push({
        ...entry,
        cause:
          "carries no mstar correlation marker (or one of the deleted format); mstar never adopts a remote issue by title or description - name its local issue with 'issue-sync apply --adopt <localId>=<issueUrl|externalId>' if it belongs to this repository",
      });
      continue;
    }
    if (marker.repo !== context.identity.repo) {
      report.unmanaged.push({
        ...entry,
        localId: marker.localId,
        cause:
          "carries a marker for repository " + JSON.stringify(marker.repo) + ", not this checkout's " +
          JSON.stringify(context.identity.repo) + "; nothing was associated",
      });
      continue;
    }
    if (marker.author !== context.identity.author) {
      report.foreign.push({
        ...entry,
        localId: marker.localId,
        cause:
          "was pushed by " + JSON.stringify(marker.author) + ", not this checkout's " + JSON.stringify(context.identity.author) +
          "; another operator's clone of this repository owns it, so nothing was written here",
      });
      continue;
    }
    const projectId = projectIdOf(context.bindingId);
    const localKind = localKindInProject(db, projectId, marker.localId);
    if (localKind === undefined) {
      const elsewhere = localIssueExists(db, marker.localId);
      report.orphan.push({
        ...entry,
        localId: marker.localId,
        cause: elsewhere
          ? "names local issue " + JSON.stringify(marker.localId) + ", which belongs to a DIFFERENT project than the one this run mirrors (" +
            JSON.stringify(projectId) + "); nothing was written. Run ingest for the project that owns it, or capture the issue here first"
          : "names local issue " + JSON.stringify(marker.localId) + ", which this store does not hold; nothing was written. Capture that issue here, or close the remote one yourself if it is obsolete",
      });
      continue;
    }
    try {
      const ledger = readItem(db, { bindingId: context.bindingId, direction: PUSH_DIRECTION, localId: marker.localId });
      // see docs/adr/implemented/architecture/2026-11-19-host-owned-linear-io.md - The identity conflict is decided BEFORE anything is written: associating
      // first and then reporting the mismatch would still have moved the row's
      // watermark to a revision the ledger refuses to own.
      if (ledger?.externalId != null && ledger.externalId !== record.externalId) {
        report.drift.push({
          ...entry,
          localId: marker.localId,
          cause:
            "the ledger holds " + JSON.stringify(ledger.externalId) + " for this item while this remote issue carries its marker; " +
            "two remote issues claim one local issue - keep the right one with 'issue-sync apply --adopt <localId>=<issueUrl|externalId>'. Nothing was written for this record",
        });
        continue;
      }
      // see docs/adr/implemented/architecture/2026-11-19-host-owned-linear-io.md - A row that cannot take an association is a TARGETED refusal, not a
      // whole-run abort: a `failed` row is where a released create lands, and the
      // remote request that created the issue can still arrive after the release.
      if (ledger !== null && ledger.itemState !== "applied" && ledger.itemState !== "pending") {
        report.drift.push({
          ...entry,
          localId: marker.localId,
          cause:
            "the push ledger row for this item is " + JSON.stringify(ledger.itemState) +
            ", so this association cannot be recorded and nothing was written. When the remote issue is the right one, record it with " +
            "'issue-sync apply --adopt <localId>=<issueUrl|externalId>'; if the create never reached Linear, the next 'issue-sync pending' already plans it again",
        });
        continue;
      }
      associate(db, context, marker.localId, record);
      const desired = labelOfKind(localKind, context.mapping);
      const owned = ownedLabels(ledger, localKind, context.mapping);
      const presentOwned = (record.labels ?? []).filter((label) => owned.includes(label));
      const stale =
        ledger?.lastRequestHash != null &&
        (!labelsConverged(presentOwned, desired) || remoteHash(record, presentOwned, context.mapping) !== ledger.lastRequestHash);
      if (stale) {
        report.drift.push({
          ...entry,
          localId: marker.localId,
          cause:
            "the remote record differs from the payload mstar last pushed for this issue, and the difference may be on either side - " +
            "nothing was rewritten locally. If the local issue changed, run 'mstar issue-sync pending' and push it; if the remote changed, " +
            "correct it in Linear so it matches what mstar last pushed, then re-run 'mstar issue-sync ingest' to confirm",
        });
        continue;
      }
      report.associated.push({ ...entry, localId: marker.localId });
    } catch (error) {
      if (!(error instanceof SyncError)) throw error;
      const cause = error.message;
      throw new SyncError(
        "sync.illegal-transition",
        "associating remote issue " + record.externalId + " with local issue " + marker.localId +
          " was refused by the ledger: " + cause + ". Nothing else was written for it",
      );
    }
  }
  return report;
}
