import type { StoreDb } from "../../../kernel/contracts.js";
import { mintIssueRef } from "../../../kernel/collaboration-store.js";
import { canonicalStateOfState, dispositionOfState, milestoneStatusOfState } from "./field-mapping.js";
import { decodeMarker, type MarkerBundle, type MarkerFields } from "./marker.js";
import { PUSH_DIRECTION, requestHash } from "./push.js";
import type { NativeIssueRecord, NativeMilestoneRecord, NativeRecord, SyncProvider } from "./provider.js";
import { associateItem, readItem, SyncError } from "../issue-sync.js";

export type IngestEntry = {
  localId: string | null;
  externalId: string;
  url?: string;
  milestoneId?: string;
  bundle?: MarkerBundle;
  cause?: string;
};

export type IngestReport = {
  associated: IngestEntry[];
  cached: IngestEntry[];
  milestones: IngestEntry[];
  drift: IngestEntry[];
  unmanaged: IngestEntry[];
};

export type IngestContext = { provider: SyncProvider };

type CachedIssue = {
  id: string;
  provider: string;
  url: string | null;
  milestone_id: string | null;
  title: string;
  disposition: string;
  impact: string;
  acceptance: string;
  updated_at: string;
};

function bodyTextOf(body: string, markerPresent: boolean): string {
  const normalized = body.replace(/\r\n/g, "\n").replace(/[ \t]+$/gm, "").replace(/\n+$/, "");
  if (!markerPresent) return normalized;
  const at = normalized.lastIndexOf("\n");
  return at === -1 ? "" : normalized.slice(0, at).replace(/\n+$/, "");
}

function sectionsOf(text: string): { impact: string; acceptance: string } {
  const impactMatch = /(?:^|\n)##\s*Impact\s*\n([\s\S]*?)(?=\n##\s|$)/i.exec(text);
  const acceptanceMatch = /(?:^|\n)##\s*Acceptance\s*\n([\s\S]*?)(?=\n##\s|$)/i.exec(text);
  if (impactMatch === null && acceptanceMatch === null) return { impact: text.trim(), acceptance: "" };
  return { impact: (impactMatch?.[1] ?? "").trim(), acceptance: (acceptanceMatch?.[1] ?? "").trim() };
}

function withBundlePointer(acceptance: string, bundle: MarkerBundle | undefined): string {
  if (bundle === undefined) return acceptance;
  const pointer = "Bundle: " + bundle.uri + " (sha256 " + bundle.sha256 + ")";
  return acceptance === "" ? pointer : acceptance + "\n\n" + pointer;
}

function cachedIssueOf(db: StoreDb, provider: SyncProvider, externalId: string): CachedIssue | undefined {
  return db
    .prepare(
      "select id, provider, url, milestone_id, title, disposition, impact, acceptance, updated_at from issues where identity_key = ? or (provider = ? and external_id = ?) limit 1",
    )
    .get(provider + ":" + externalId, provider, externalId) as CachedIssue | undefined;
}

function upsertCachedIssue(
  db: StoreDb,
  provider: SyncProvider,
  record: NativeIssueRecord,
  marker: MarkerFields | null,
): { id: string; url: string | null; stale: boolean } | null {
  const existing = cachedIssueOf(db, provider, record.externalId);
  if (existing !== undefined && existing.provider === "local") return null;
  const body = record.body ?? "";
  const text = bodyTextOf(body, marker !== null);
  const sections = sectionsOf(text);
  const acceptance = withBundlePointer(sections.acceptance, marker?.bundle);
  const disposition = dispositionOfState(record.state);
  const url = record.url?.trim() || existing?.url || null;
  const identityKey = provider + ":" + record.externalId;
  let milestoneId: string | null = null;
  if (record.milestoneId !== undefined && record.milestoneId !== null && record.milestoneId !== "") {
    const found = db
      .prepare("select milestone_id from milestones where provider = ? and external_id = ?")
      .get(provider, record.milestoneId) as { milestone_id: string } | undefined;
    milestoneId = found?.milestone_id ?? null;
  }
  if (existing !== undefined) {
    const incomingAt = Date.parse(record.updatedAt);
    const cachedAt = Date.parse(existing.updated_at);
    if (!Number.isNaN(cachedAt) && incomingAt < cachedAt) return { id: existing.id, url: existing.url, stale: true };
    const changed =
      existing.title !== record.title ||
      existing.disposition !== disposition ||
      existing.impact !== sections.impact ||
      existing.acceptance !== acceptance ||
      existing.url !== url ||
      existing.milestone_id !== milestoneId;
    if (!changed) {
      if (!Number.isNaN(incomingAt) && !Number.isNaN(cachedAt) && incomingAt > cachedAt) {
        db.prepare("update issues set updated_at = ? where id = ?").run(record.updatedAt, existing.id);
      }
      return { id: existing.id, url, stale: false };
    }
    db.prepare(
      "update issues set title = ?, disposition = ?, impact = ?, acceptance = ?, url = ?, updated_at = ?, milestone_id = ?, revision = revision + 1 where id = ?",
    ).run(record.title, disposition, sections.impact, acceptance, url, record.updatedAt, milestoneId, existing.id);
    return { id: existing.id, url, stale: false };
  }
  const counter = db.prepare("select next_value as nextValue from issue_counter where id = 1").get() as { nextValue: number };
  const id = "I-" + String(counter.nextValue).padStart(6, "0");
  db.prepare("update issue_counter set next_value = next_value + 1 where id = 1").run();
  db.prepare(
    "insert into issues(id, title, kind, severity, disposition, impact, acceptance, created_at, updated_at, revision, provider, external_id, url, identity_key, issue_ref, milestone_id)" +
      " values (?, ?, 'request', 'medium', ?, ?, ?, ?, ?, 1, ?, ?, ?, ?, ?, ?)",
  ).run(
    id,
    record.title,
    disposition,
    sections.impact,
    acceptance,
    record.updatedAt,
    record.updatedAt,
    provider,
    record.externalId,
    url,
    identityKey,
    mintIssueRef(),
    milestoneId,
  );
  return { id, url, stale: false };
}

function uniqueMilestoneName(db: StoreDb, desired: string, excludeId: string, provider: SyncProvider, externalId: string): string {
  const taken = (name: string): boolean =>
    db.prepare("select 1 as ok from milestones where name = ? and milestone_id != ?").get(name, excludeId) !== undefined;
  if (!taken(desired)) return desired;
  const suffixed = desired + " (" + provider + ":" + externalId + ")";
  if (!taken(suffixed)) return suffixed;
  for (let suffix = 2; ; suffix += 1) {
    const candidate = suffixed + " #" + suffix;
    if (!taken(candidate)) return candidate;
  }
}

function nextFreeOrdinal(db: StoreDb): number {
  const used = new Set((db.prepare("select ordinal from milestones").all() as Array<{ ordinal: number }>).map((row) => row.ordinal));
  for (let ordinal = 0; ; ordinal += 1) {
    if (!used.has(ordinal)) return ordinal;
  }
}

function upsertMilestone(
  db: StoreDb,
  provider: SyncProvider,
  record: NativeMilestoneRecord,
): { milestoneId: string; stale: boolean } {
  const derivedId = "ms-" + provider + "-" + record.externalId;
  const existing = db
    .prepare(
      "select milestone_id, ordinal, name, status, url, updated_at from milestones where milestone_id = ? or (provider = ? and external_id = ?) limit 1",
    )
    .get(derivedId, provider, record.externalId) as
    | { milestone_id: string; ordinal: number; name: string; status: string; url: string | null; updated_at: string }
    | undefined;
  const status = milestoneStatusOfState(record.state);
  const url = record.url?.trim() || null;
  if (existing !== undefined) {
    const incomingAt = Date.parse(record.updatedAt);
    const cachedAt = Date.parse(existing.updated_at);
    if (!Number.isNaN(cachedAt) && incomingAt < cachedAt) {
      return { milestoneId: existing.milestone_id, stale: true };
    }
    const name = uniqueMilestoneName(db, record.name.trim(), existing.milestone_id, provider, record.externalId);
    const changed = existing.name !== name || existing.status !== status || existing.url !== url;
    if (!changed) {
      if (!Number.isNaN(incomingAt) && !Number.isNaN(cachedAt) && incomingAt > cachedAt) {
        db.prepare("update milestones set updated_at = ? where milestone_id = ?").run(record.updatedAt, existing.milestone_id);
      }
      return { milestoneId: existing.milestone_id, stale: false };
    }
    db.prepare(
      "update milestones set name = ?, status = ?, url = ?, provider = ?, external_id = ?, updated_at = ?, revision = revision + 1 where milestone_id = ?",
    ).run(name, status, url, provider, record.externalId, record.updatedAt, existing.milestone_id);
    return { milestoneId: existing.milestone_id, stale: false };
  }
  const name = uniqueMilestoneName(db, record.name.trim(), derivedId, provider, record.externalId);
  db.prepare(
    "insert into milestones(milestone_id, name, effort_sessions, status, ordinal, revision, created_at, updated_at, provider, external_id, url)" +
      " values (?, ?, null, ?, ?, 1, ?, ?, ?, ?, ?)",
  ).run(derivedId, name, status, nextFreeOrdinal(db), record.updatedAt, record.updatedAt, provider, record.externalId, url);
  return { milestoneId: derivedId, stale: false };
}

function associateMarker(
  db: StoreDb,
  provider: SyncProvider,
  record: NativeIssueRecord,
  marker: MarkerFields | null,
  report: IngestReport,
  url: string | null,
): void {
  if (marker === null) {
    report.unmanaged.push({
      localId: null,
      externalId: record.externalId,
      ...(url === null ? {} : { url }),
      cause: "carries no mstar:issue marker on its last body line; it was cached only and is never associated by title or prose",
    });
    return;
  }
  const bundle = marker.bundle;
  const entry: IngestEntry = {
    localId: marker.localId,
    externalId: record.externalId,
    ...(url === null ? {} : { url }),
    ...(bundle === undefined ? {} : { bundle }),
  };
  const local = db.prepare("select id, provider from issues where id = ?").get(marker.localId) as
    | { id: string; provider: string }
    | undefined;
  if (local === undefined) {
    report.drift.push({
      ...entry,
      cause:
        "names local issue " + JSON.stringify(marker.localId) + ", which this store does not hold; nothing was associated. " +
        "Capture that issue here, or correct the remote marker",
    });
    return;
  }
  if (local.provider !== "local") {
    report.drift.push({
      ...entry,
      cause:
        "names issue " + JSON.stringify(marker.localId) + ", which is a cached " + JSON.stringify(local.provider) +
        " row rather than a local issue; nothing was associated",
    });
    return;
  }
  const ledger = readItem(db, { direction: PUSH_DIRECTION, localId: marker.localId });
  if (ledger?.externalId != null && ledger.externalId !== record.externalId) {
    report.drift.push({
      ...entry,
      cause:
        "the ledger holds " + JSON.stringify(ledger.externalId) + " for this local issue while this remote issue carries its marker; " +
        "two remote issues claim one local issue - correct the remote marker. Nothing was written for this association",
    });
    return;
  }
  const priorHash = ledger?.lastRequestHash ?? null;
  // see docs/specs/architecture/collaboration-authority.md — compare the imported payload before confirming a pending row: a mismatching read is drift, never proof of delivery.
  if (priorHash !== null && priorHash !== requestHash({ title: record.title, body: record.body ?? "", state: canonicalStateOfState(record.state) })) {
    report.drift.push({
      ...entry,
      cause:
        "the remote record differs from the payload mstar last confirmed for this local issue; nothing was rewritten locally. " +
        "Drift is informational only: change the local issue content, run `mstar issue-sync pending` so it computes a new payload hash, send the planned payload with your own GitHub or Linear tools, then record it with `mstar issue-sync apply`",
    });
    return;
  }
  try {
    associateItem(db, {
      localId: marker.localId,
      externalId: record.externalId,
      remoteUpdatedAt: record.updatedAt,
      operationId:
        "issue-sync:ingest:" + provider + ":" + record.externalId + ":" + marker.localId + ":" + record.updatedAt,
    });
  } catch (error) {
    if (!(error instanceof SyncError)) throw error;
    report.drift.push({ ...entry, cause: error.message });
    return;
  }
  report.associated.push(entry);
}

/** Import native provider records into the local read-only cache and associate marked issues. */
export function ingestRecords(
  db: StoreDb,
  context: IngestContext,
  records: readonly NativeRecord[],
): IngestReport {
  const report: IngestReport = { associated: [], cached: [], milestones: [], drift: [], unmanaged: [] };
  for (const record of records) {
    if (record.provider !== undefined && record.provider !== context.provider) {
      throw new SyncError(
        "sync.invalid-input",
        "record provider " + JSON.stringify(record.provider) + " differs from the bound provider " +
          JSON.stringify(context.provider) + "; nothing was imported. Send records from the bound provider only",
      );
    }
  }
  const provider = context.provider;
  for (const record of records) {
    if (record.kind === "milestone") {
      const upserted = upsertMilestone(db, provider, record);
      if (upserted.stale) continue;
      report.milestones.push({
        localId: null,
        externalId: record.externalId,
        milestoneId: upserted.milestoneId,
        ...(record.url?.trim() ? { url: record.url.trim() } : {}),
      });
    }
  }
  for (const record of records) {
    if (record.kind === "milestone") continue;
    const marker = decodeMarker(record.body ?? "");
    const cached = upsertCachedIssue(db, provider, record, marker);
    const url = cached?.url ?? (record.url?.trim() || null);
    if (cached === null) {
      report.drift.push({
        localId: null,
        externalId: record.externalId,
        ...(url === null ? {} : { url }),
        cause:
          "the identity key " + JSON.stringify(provider + ":" + record.externalId) +
          " belongs to a local issue; the local row was left untouched and nothing was cached for this record",
      });
      continue;
    }
    if (cached.stale) continue;
    report.cached.push({
      localId: cached.id,
      externalId: record.externalId,
      ...(url === null ? {} : { url }),
      ...(marker?.bundle === undefined ? {} : { bundle: marker.bundle }),
    });
    associateMarker(db, provider, record, marker, report, url);
  }
  return report;
}
