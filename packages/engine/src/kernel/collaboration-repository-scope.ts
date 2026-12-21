import { createHash } from "node:crypto";
import {
  StoreError,
  collisionIdentityKey,
  computeIdentityKey,
  type StoreDb,
} from "./contracts.js";
import { derivedOperationUuid } from "./composite-identity.js";
import { BLOCKING_MOVE_PHASES_SQL } from "./collaboration-baseline.js";

export const COLLABORATION_REPOSITORY_SCOPE_VERSION = 12;
export const COLLABORATION_REPOSITORY_SCOPE_NAME = "collaboration-repository-scope";

/** The retained-cache rebuild route a remote cache with sent or unsettled intents must take instead of an in-place v12 rewrite. */
export const REMOTE_CACHE_REBUILD_ROUTE =
  "rebuild the derived cache through the ordinary bootstrap - stop every checkout of this repository that has " +
  "the cache bound (the cache is user-level, not per checkout); settle every other unsettled intent that cache " +
  "holds through the outbox verbs its own state line names, before anything is removed, because stopping a " +
  "checkout proves nothing about a permitted send whose outcome is unknown at the provider, and the file holds " +
  "the only attempt ids, frozen requests and receipts that settling such an intent needs; for anything still " +
  "unsettled or unreadable, keep the cache file as evidence - move it aside under a retained name instead of " +
  "deleting it, since it is the only record of an effect that may already have happened at the provider and a " +
  "fresh bind never restores it; then confirm the checked selector and this checkout's binding satisfy a fresh " +
  "reviewed bind, and if they do not, correct the selector and keep the retained copy until they do, deleting " +
  "nothing; only then remove the name the checkout " +
  "reads (or confirm it is gone), run `mstar store collaboration remote status`, and perform a fresh reviewed " +
  "remote bind - and the pending intent's record is not preserved by the rebuild itself: the retained copy " +
  "preserves it, and an operator can inspect it later.";

const UPGRADE_COMMAND = `mstar store upgrade --operator <name>`;

/**
 * The v12 database shape: project tables leave, repository-scoped milestones and
 * the singleton repository binding replace them, issues lose project_id, remote
 * tables become singleton-per-generation and issue_moves loses destination_project
 * and the local-local route. Data moves through the runner in this module; this
 * script only drops the v11 tables and builds the v12 schema with its fences.
 */
export const COLLABORATION_REPOSITORY_SCOPE_SQL = `
drop trigger if exists issues_move_guard_update;
drop trigger if exists issues_move_guard_delete;
drop trigger if exists relations_move_guard_insert;
drop trigger if exists relations_move_guard_update;
drop trigger if exists relations_move_guard_delete;
drop trigger if exists issue_sync_state_move_guard_insert;
drop trigger if exists issue_sync_state_move_guard_update;
drop trigger if exists issue_sync_state_move_guard_delete;
drop table if exists remote_outbox_receipts;
drop table if exists remote_outbox;
drop table if exists remote_outbox_batches;
drop table if exists remote_issue_identities;
drop table if exists remote_observations;
drop table if exists remote_bindings;
drop table if exists issue_moves;
drop table if exists issues;
drop table if exists project_milestones;
drop table if exists project_bindings;
drop table if exists projects;
drop table if exists issue_project_moves;
create table repository_binding(
  id integer primary key check (id = 1),
  provider text not null check (provider = 'linear'),
  workspace text not null,
  team text not null,
  remote_project text not null,
  revision integer not null check (revision > 0),
  updated_at text not null
);
create unique index repository_binding_remote on repository_binding(provider, workspace, remote_project);
create table milestones(
  milestone_id text primary key not null,
  name text not null check (length(trim(name)) > 0),
  effort_sessions integer check (
    effort_sessions is null or
    (typeof(effort_sessions) = 'integer' and effort_sessions >= 1)
  ),
  status text not null default 'planned'
    check (status in ('planned','active','delivered','dropped')),
  ordinal integer not null check (typeof(ordinal) = 'integer' and ordinal >= 0),
  revision integer not null default 1 check (revision > 0),
  created_at text not null,
  updated_at text not null
);
create unique index milestones_ordinal on milestones(ordinal);
create unique index milestones_name on milestones(name);
create table issues(
  id text primary key,
  title text not null,
  kind text not null check (kind in ('bug','risk','improvement','request','decision','review-obligation')),
  severity text not null check (severity in ('critical','high','medium','low','nit')),
  disposition text not null default 'open' check (disposition in ('open','resolved','waived','duplicate','superseded','obsolete')),
  impact text not null,
  acceptance text not null,
  owner text,
  registered_at text,
  closed_at text,
  closure_note text,
  created_at text not null,
  updated_at text not null,
  revision integer not null default 1,
  provider text not null default 'local',
  external_id text,
  url text,
  identity_key text not null unique,
  issue_ref text not null unique,
  milestone_id text references milestones(milestone_id)
);
create unique index issues_external_identity on issues(provider, external_id) where external_id is not null;
create index issues_disposition on issues(disposition, severity);
create index issues_milestone_disposition
  on issues(milestone_id, disposition)
  where milestone_id is not null;
create table issue_moves(
  operation_id text not null primary key,
  role text not null check (role in ('source','destination')),
  request_hash text not null,
  issue_ref text not null,
  source_issue_id text,
  destination_issue_id text,
  source_authority text not null,
  destination_authority text not null,
  actor text not null,
  reason text not null,
  phase text not null check (phase in ('staged','verified','switched','published','discarded')),
  payload_json text not null,
  payload_digest text not null,
  staged_counts text not null,
  source_store_id text not null,
  source_epoch integer not null check (typeof(source_epoch) = 'integer' and source_epoch > 0),
  removed_sync_rows integer not null default 0 check (removed_sync_rows >= 0),
  created_at text not null,
  updated_at text not null,
  route text not null check (route in ('local-remote','remote-local','remote-unknown'))
);
create unique index issue_moves_blocking on issue_moves(issue_ref)
  where role = 'source' and phase in (${BLOCKING_MOVE_PHASES_SQL});
create index issue_moves_record on issue_moves(role, issue_ref, phase);
create table remote_bindings(
  generation integer not null check (typeof(generation) = 'integer' and generation > 0),
  selector_commit text not null,
  provider text not null check (provider = 'linear'),
  workspace_id text not null,
  team_id text not null,
  provider_project_id text not null,
  journal_issue_id text not null,
  writer_id text,
  verified_at text not null,
  verification_json text not null,
  primary key (generation),
  unique (generation, provider, workspace_id, provider_project_id)
);
create table remote_observations(
  generation integer not null,
  revision integer not null default 0 check (revision >= 0),
  as_of text,
  completeness text not null check (completeness in ('complete','partial','unavailable')),
  code text,
  snapshot_json text,
  received_at text not null,
  primary key (generation),
  foreign key (generation) references remote_bindings(generation),
  check (
    (completeness = 'unavailable' and snapshot_json is null and as_of is null)
    or (completeness in ('complete','partial') and snapshot_json is not null and as_of is not null)
  )
);
create table remote_issue_identities(
  generation integer not null,
  provider_issue_id text not null,
  issue_ref text,
  primary key (generation, provider_issue_id),
  foreign key (generation) references remote_observations(generation)
);
create unique index remote_issue_identities_provider on remote_issue_identities(generation, provider_issue_id);
create unique index remote_issue_identities_ref on remote_issue_identities(generation, issue_ref) where issue_ref is not null;
create table remote_outbox_batches(
  batch_id text not null primary key,
  attempt_id text not null unique,
  kind text not null check (kind in ('migration')),
  generation integer not null,
  origin_json text not null,
  observation_revision integer not null,
  as_of text not null,
  item_count integer not null check (item_count > 0),
  from_index integer not null check (from_index >= 0),
  admitted_at text not null,
  state text not null default 'admitted' check (state in ('admitted','superseded')),
  foreign key (generation) references remote_bindings(generation)
);
create index remote_outbox_batches_binding on remote_outbox_batches(generation, admitted_at);
create table remote_outbox(
  operation_id text not null primary key,
  generation integer not null check (typeof(generation) = 'integer' and generation > 0),
  request_hash text not null,
  request_json text not null,
  execution_key_json text,
  state text not null check (state in ('enqueued','unconfirmed','confirmed','conflict','abandoned')),
  attempt_id text unique,
  created_at text not null,
  updated_at text not null,
  abandon_reason text,
  resolves text references remote_outbox(operation_id),
  resolved_by text references remote_outbox(operation_id),
  batch_id text references remote_outbox_batches(batch_id),
  migration_key text,
  foreign key (generation) references remote_bindings(generation)
);
create index remote_outbox_batch on remote_outbox(batch_id, operation_id);
create index remote_outbox_pending
  on remote_outbox(generation, state, created_at, operation_id);
create index remote_outbox_migration_key
  on remote_outbox(generation, migration_key) where migration_key is not null;
create table remote_outbox_receipts(
  operation_id text not null,
  receipt_hash text not null,
  source text not null check (source in ('receipt','reconcile')),
  outcome text not null check (outcome in ('confirmed','unconfirmed','conflict','not-sent')),
  evidence_json text not null,
  recorded_at text not null,
  primary key (operation_id, receipt_hash),
  foreign key (operation_id) references remote_outbox(operation_id)
);
create trigger issues_move_guard_update
before update on issues
when exists (
  select 1 from issue_moves m
  where m.role = 'source' and m.phase in (${BLOCKING_MOVE_PHASES_SQL}) and m.source_issue_id = old.id
)
begin
  select raise(abort, 'issue.move-in-progress');
end;
create trigger issues_move_guard_delete
before delete on issues
when exists (
  select 1 from issue_moves m
  where m.role = 'source' and m.phase in (${BLOCKING_MOVE_PHASES_SQL}) and m.source_issue_id = old.id
)
begin
  select raise(abort, 'issue.move-in-progress');
end;
create trigger relations_move_guard_insert
before insert on relations
when exists (
  select 1 from issue_moves m
  where m.role = 'source' and m.phase in (${BLOCKING_MOVE_PHASES_SQL})
    and m.source_issue_id in (new.from_issue, new.to_issue)
)
begin
  select raise(abort, 'issue.move-in-progress');
end;
create trigger relations_move_guard_update
before update on relations
when exists (
  select 1 from issue_moves m
  where m.role = 'source' and m.phase in (${BLOCKING_MOVE_PHASES_SQL})
    and m.source_issue_id in (old.from_issue, old.to_issue, new.from_issue, new.to_issue)
)
and not exists (
  select 1 from issue_moves p
  where p.role = 'source' and p.phase = 'published' and p.source_issue_id = old.to_issue
)
begin
  select raise(abort, 'issue.move-in-progress');
end;
create trigger relations_move_guard_delete before delete on relations
when exists (
  select 1 from issue_moves m
  where m.role = 'source' and m.phase in (${BLOCKING_MOVE_PHASES_SQL})
    and m.source_issue_id in (old.from_issue, old.to_issue)
)
and not exists (
  select 1 from issue_moves p
  where p.role = 'source' and p.phase = 'published' and p.source_issue_id = old.from_issue
)
begin
  select raise(abort, 'issue.move-in-progress');
end;
create trigger issue_sync_state_move_guard_insert
before insert on issue_sync_state
when exists (
  select 1 from issue_moves m
  where m.role = 'source' and m.phase in (${BLOCKING_MOVE_PHASES_SQL}) and m.source_issue_id = new.local_id
)
begin
  select raise(abort, 'issue.move-in-progress');
end;
create trigger issue_sync_state_move_guard_update
before update on issue_sync_state
when exists (
  select 1 from issue_moves m
  where m.role = 'source' and m.phase in (${BLOCKING_MOVE_PHASES_SQL})
    and m.source_issue_id in (old.local_id, new.local_id)
)
begin
  select raise(abort, 'issue.move-in-progress');
end;
create trigger issue_sync_state_move_guard_delete before delete on issue_sync_state
when exists (
  select 1 from issue_moves m
  where m.role = 'source' and m.phase in (${BLOCKING_MOVE_PHASES_SQL})
    and m.source_issue_id = old.local_id
)
begin
  select raise(abort, 'issue.move-in-progress');
end;
`;

export type RepositoryMilestoneInput = Readonly<{
  milestone_id: string;
  project_id: string;
  name: string;
  effort_sessions: number | null;
  status: string;
  ordinal: number;
  revision: number;
  created_at: string;
  updated_at: string;
}>;

export type RepositoryMilestoneMapEntry = Readonly<{
  milestone_id: string;
  project_id: string;
  old_ordinal: number;
  new_ordinal: number;
  old_name: string;
  new_name: string;
}>;

export type RepositoryMilestoneNameCollision = Readonly<{
  collision_key: string;
  members: readonly Readonly<{ milestone_id: string; project_id: string; name: string; ordinal: number }>[];
  kept: string;
}>;

export type RepositoryMilestoneRename = Readonly<{
  milestone_id: string;
  project_id: string;
  old_name: string;
  new_name: string;
}>;

export type RepositoryMilestonePlan = Readonly<{
  ordered: readonly RepositoryMilestoneInput[];
  byId: Readonly<Record<string, RepositoryMilestoneMapEntry>>;
  collisions: readonly RepositoryMilestoneNameCollision[];
  renames: readonly RepositoryMilestoneRename[];
}>;

export type RepositoryIdentityIssueInput = Readonly<{
  id: string;
  project_id: string;
  issue_ref: string;
  identity_key: string;
}>;

export type RepositoryIdentityOccurrenceInput = Readonly<{
  id: number;
  issue_id: string;
  source_identity: string;
  root_cause_key: string;
  acceptance_key: string;
}>;

export type RepositoryIdentityMapEntry = Readonly<{
  issueId: string;
  issueRef: string;
  projectId: string;
  oldIdentityKey: string;
  earliestOccurrenceId: number;
  normalizedSourceIdentity: string;
  rootCauseKey: string;
  acceptanceKey: string;
  canonicalKey: string;
  newIdentityKey: string;
  role: "unique-canonical" | "first-keeps-canonical" | "collision-key";
}>;

export type RepositoryIdentityCollision = Readonly<{
  canonicalKey: string;
  members: readonly Readonly<{
    id: string;
    issue_ref: string;
    project_id: string;
    old_identity_key: string;
    new_identity_key: string;
    role: RepositoryIdentityMapEntry["role"];
  }>[];
}>;

export type RepositoryIdentityPlan = Readonly<{
  byId: Readonly<Record<string, RepositoryIdentityMapEntry>>;
  collisions: readonly RepositoryIdentityCollision[];
}>;

export type RepositoryArchivedRows = Readonly<{
  projects: readonly Record<string, unknown>[];
  projectBindings: readonly Record<string, unknown>[];
  issueProjectMoves: readonly Record<string, unknown>[];
  terminalLocalLocalMoves: readonly Record<string, unknown>[];
}>;

export type CollaborationRepositoryScopeReceipt = Readonly<{
  fromVersion: number;
  toVersion: number;
  repositoryBinding: Record<string, unknown> | null;
  milestoneMap: readonly RepositoryMilestoneMapEntry[];
  milestoneOrdinalMap: Readonly<Record<string, { old: number; new: number }>>;
  milestoneNameCollisions: readonly RepositoryMilestoneNameCollision[];
  milestoneRenames: readonly RepositoryMilestoneRename[];
  identityMap: Readonly<Record<string, RepositoryIdentityMapEntry>>;
  identityCollisions: readonly RepositoryIdentityCollision[];
  archived: RepositoryArchivedRows;
  orphanIssueProjectCount: number;
  remoteDecision: Readonly<{
    counts: Readonly<Record<string, number>>;
    decision: "none-present" | "safe-rewrite-applied";
  }>;
}>;

type BindingRow = {
  project_id: string;
  provider: string;
  workspace: string;
  team: string;
  remote_project: string;
  revision: number;
  updated_at: string;
};

type IssueRow = {
  id: string;
  project_id: string;
  title: string;
  kind: string;
  severity: string;
  disposition: string;
  impact: string;
  acceptance: string;
  owner: string | null;
  registered_at: string | null;
  closed_at: string | null;
  closure_note: string | null;
  created_at: string;
  updated_at: string;
  revision: number;
  provider: string;
  external_id: string | null;
  url: string | null;
  identity_key: string;
  issue_ref: string;
  milestone_id: string | null;
};

type MoveRow = Record<string, unknown> & {
  operation_id: string;
  role: string;
  phase: string;
  route: string;
  destination_project?: unknown;
};

type RemoteBindingRow = Record<string, unknown> & {
  generation: number;
  selector_commit: string;
  provider: string;
  workspace_id: string;
  team_id: string;
  provider_project_id: string;
  journal_issue_id: string;
  writer_id: string | null;
  verified_at: string;
  verification_json: string;
};

type RemoteObservationRow = Record<string, unknown> & {
  generation: number;
  revision: number;
  as_of: string | null;
  completeness: string;
  code: string | null;
  snapshot_json: string | null;
  received_at: string;
};

type RemoteOutboxRow = Record<string, unknown> & {
  operation_id: string;
  generation: number;
  request_hash: string;
  request_json: string;
  execution_key_json: string | null;
  state: string;
  attempt_id: string | null;
  created_at: string;
  updated_at: string;
  abandon_reason: string | null;
  resolves: string | null;
  resolved_by: string | null;
  batch_id: string | null;
  migration_key: string | null;
};

type RemoteOutboxBatchRow = Record<string, unknown> & {
  batch_id: string;
  attempt_id: string;
  kind: string;
  generation: number;
  origin_json: string;
  observation_revision: number;
  as_of: string;
  item_count: number;
  from_index: number;
  admitted_at: string;
  state: string;
};

export type CollaborationRepositoryScopePreflight = Readonly<{
  fromVersion: number;
  projects: readonly Record<string, unknown>[];
  projectBindings: readonly BindingRow[];
  effectiveBindings: readonly BindingRow[];
  issueProjectMoves: readonly Record<string, unknown>[];
  milestones: readonly RepositoryMilestoneInput[];
  issues: readonly IssueRow[];
  occurrences: readonly RepositoryIdentityOccurrenceInput[];
  issueMoves: readonly MoveRow[];
  terminalLocalLocalMoves: readonly MoveRow[];
  remoteCounts: Readonly<Record<string, number>>;
  remoteBindings: readonly RemoteBindingRow[];
  remoteObservations: readonly RemoteObservationRow[];
  remoteOutbox: readonly RemoteOutboxRow[];
  remoteBatches: readonly RemoteOutboxBatchRow[];
  orphanIssueProjectCount: number;
}>;

function refuse(detail: string, details?: Record<string, unknown>): StoreError {
  return new StoreError("collaboration.unreadable", detail, details);
}

function compareText(left: string, right: string): number {
  return left < right ? -1 : left > right ? 1 : 0;
}

function normalizeSourceIdentity(value: string): string {
  return value.normalize("NFC").trim();
}

function foldMilestoneName(value: string): string {
  return value
    .normalize("NFC")
    .trim()
    .toLowerCase()
    .replaceAll("\u00df", "ss")
    .replaceAll("\u1e9e", "ss");
}

/** Plan the deterministic repository-scoped milestone ordinals and unique names. */
export function planRepositoryMilestones(rows: readonly RepositoryMilestoneInput[]): RepositoryMilestonePlan {
  const ordered = [...rows].sort(
    (left, right) =>
      compareText(left.project_id, right.project_id) ||
      left.ordinal - right.ordinal ||
      compareText(left.milestone_id, right.milestone_id),
  );
  const byId: Record<string, RepositoryMilestoneMapEntry> = {};
  for (const [index, row] of ordered.entries()) {
    byId[row.milestone_id] = {
      milestone_id: row.milestone_id,
      project_id: row.project_id,
      old_ordinal: row.ordinal,
      new_ordinal: index,
      old_name: row.name,
      new_name: row.name,
    };
  }
  const groups = new Map<string, RepositoryMilestoneInput[]>();
  for (const row of rows) {
    const key = foldMilestoneName(row.name);
    const members = groups.get(key) ?? [];
    members.push(row);
    groups.set(key, members);
  }
  const collisions: RepositoryMilestoneNameCollision[] = [];
  const later: RepositoryMilestoneInput[] = [];
  for (const key of [...groups.keys()].sort(compareText)) {
    const members = [...groups.get(key)!].sort(
      (left, right) =>
        compareText(left.project_id, right.project_id) || compareText(left.milestone_id, right.milestone_id),
    );
    if (members.length > 1) {
      collisions.push({
        collision_key: key,
        members: members.map((member) => ({
          milestone_id: member.milestone_id,
          project_id: member.project_id,
          name: member.name,
          ordinal: member.ordinal,
        })),
        kept: members[0]!.milestone_id,
      });
      later.push(...members.slice(1));
    }
  }
  const renamedIds = new Set(later.map((row) => row.milestone_id));
  const usedExact = new Set<string>();
  const usedFolded = new Set<string>();
  for (const row of rows) {
    if (renamedIds.has(row.milestone_id)) continue;
    usedExact.add(row.name);
    usedFolded.add(foldMilestoneName(row.name));
  }
  const renames: RepositoryMilestoneRename[] = [];
  for (const row of [...later].sort(
    (left, right) =>
      compareText(left.project_id, right.project_id) || compareText(left.milestone_id, right.milestone_id),
  )) {
    const base = `${row.name} [${row.milestone_id}]`;
    let candidate = base;
    let suffix = 2;
    while (usedExact.has(candidate) || usedFolded.has(foldMilestoneName(candidate))) {
      candidate = `${base}-${suffix}`;
      suffix += 1;
    }
    usedExact.add(candidate);
    usedFolded.add(foldMilestoneName(candidate));
    const entry = byId[row.milestone_id]!;
    (byId as Record<string, RepositoryMilestoneMapEntry>)[row.milestone_id] = { ...entry, new_name: candidate };
    renames.push({
      milestone_id: row.milestone_id,
      project_id: row.project_id,
      old_name: row.name,
      new_name: candidate,
    });
  }
  return { ordered, byId, collisions, renames };
}

/** Plan the deterministic repo-scoped identity keys and collision disambiguation. */
export function planRepositoryIdentities(
  issues: readonly RepositoryIdentityIssueInput[],
  occurrences: readonly RepositoryIdentityOccurrenceInput[],
): RepositoryIdentityPlan {
  const byIssue = new Map<string, RepositoryIdentityOccurrenceInput[]>();
  for (const occurrence of occurrences) {
    const list = byIssue.get(occurrence.issue_id) ?? [];
    list.push(occurrence);
    byIssue.set(occurrence.issue_id, list);
  }
  const canonicalGroups = new Map<string, RepositoryIdentityIssueInput[]>();
  const drafts = new Map<string, Omit<RepositoryIdentityMapEntry, "role" | "newIdentityKey">>();
  for (const issue of issues) {
    const captured = [...(byIssue.get(issue.id) ?? [])].sort((left, right) => left.id - right.id);
    const first = captured[0];
    if (first === undefined) {
      throw refuse(
        `The collaboration store cannot compute a repo-scoped identity for issue ${issue.id}: the v11 lane holds no ` +
          `occurrence for it. Restore the missing occurrence rows from a verified backup pair or repair the lane, then ` +
          `re-run "${UPGRADE_COMMAND}". Nothing was modified.`,
        { condition: "missing-occurrence", issues: [issue.id] },
      );
    }
    const canonical = computeIdentityKey(first.source_identity, first.root_cause_key, first.acceptance_key);
    drafts.set(issue.id, {
      issueId: issue.id,
      issueRef: issue.issue_ref,
      projectId: issue.project_id,
      oldIdentityKey: issue.identity_key,
      earliestOccurrenceId: first.id,
      normalizedSourceIdentity: normalizeSourceIdentity(first.source_identity),
      rootCauseKey: first.root_cause_key,
      acceptanceKey: first.acceptance_key,
      canonicalKey: canonical,
    });
    const group = canonicalGroups.get(canonical) ?? [];
    group.push(issue);
    canonicalGroups.set(canonical, group);
  }
  const byId: Record<string, RepositoryIdentityMapEntry> = {};
  const collisions: RepositoryIdentityCollision[] = [];
  for (const key of [...canonicalGroups.keys()].sort(compareText)) {
    const members = [...canonicalGroups.get(key)!].sort(
      (left, right) => compareText(left.issue_ref, right.issue_ref) || compareText(left.id, right.id),
    );
    if (members.length === 1) {
      const issue = members[0]!;
      const draft = drafts.get(issue.id)!;
      byId[issue.id] = { ...draft, newIdentityKey: draft.canonicalKey, role: "unique-canonical" };
      continue;
    }
    const collisionMembers: Array<RepositoryIdentityCollision["members"][number]> = [];
    for (const [index, issue] of members.entries()) {
      const draft = drafts.get(issue.id)!;
      const role: RepositoryIdentityMapEntry["role"] = index === 0 ? "first-keeps-canonical" : "collision-key";
      const newIdentityKey =
        role === "first-keeps-canonical"
          ? draft.canonicalKey
          : collisionIdentityKey(
              issue.issue_ref,
              draft.normalizedSourceIdentity,
              draft.rootCauseKey,
              draft.acceptanceKey,
            );
      byId[issue.id] = { ...draft, newIdentityKey, role };
      collisionMembers.push({
        id: issue.id,
        issue_ref: issue.issue_ref,
        project_id: issue.project_id,
        old_identity_key: issue.identity_key,
        new_identity_key: newIdentityKey,
        role,
      });
    }
    collisions.push({ canonicalKey: key, members: collisionMembers });
  }
  return { byId, collisions };
}

function canonicalJson(value: unknown): string {
  if (value === null || typeof value !== "object") return JSON.stringify(value);
  if (Array.isArray(value)) return `[${value.map((entry) => canonicalJson(entry)).join(",")}]`;
  const body = value as Record<string, unknown>;
  return `{${Object.keys(body)
    .filter((key) => body[key] !== undefined)
    .sort()
    .map((key) => `${JSON.stringify(key)}:${canonicalJson(body[key])}`)
    .join(",")}}`;
}

function sha256Text(text: string): string {
  return createHash("sha256").update(text, "utf8").digest("hex");
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

function stripRetiredSubjectFields(subject: Record<string, unknown>): Record<string, unknown> {
  const copy: Record<string, unknown> = { ...subject };
  delete copy.projectMoves;
  if (isRecord(copy.mstar)) copy.mstar = { ...copy.mstar, ...stripRetiredSubjectFields(copy.mstar) };
  return copy;
}

function stripOriginProjectFields(request: Record<string, unknown>): Record<string, unknown> {
  const copy: Record<string, unknown> = { ...request };
  delete copy.projectId;
  delete copy.destinationProject;
  delete copy.projectMoves;
  if (isRecord(copy.input)) {
    const input: Record<string, unknown> = { ...copy.input };
    delete input.projectId;
    delete input.destinationProject;
    delete input.projectMoves;
    copy.input = input;
  }
  return copy;
}

function rewriteVerificationJson(json: string, generation: number): string {
  let parsed: unknown;
  try {
    parsed = JSON.parse(json);
  } catch {
    throw refuse(
      `The collaboration store holds an unreadable remote binding verification for generation ${String(generation)}. ` +
        `Repair the row or rebuild the derived cache: ${REMOTE_CACHE_REBUILD_ROUTE} Nothing was modified.`,
      { condition: "remote-verification-unreadable", generation },
    );
  }
  if (!isRecord(parsed)) {
    throw refuse(
      `The collaboration store holds a remote binding verification that is not a JSON object for generation ` +
        `${String(generation)}. Repair the row or rebuild the derived cache: ${REMOTE_CACHE_REBUILD_ROUTE} Nothing was modified.`,
      { condition: "remote-verification-unreadable", generation },
    );
  }
  const copy: Record<string, unknown> = { ...parsed };
  delete copy.projectId;
  return JSON.stringify(copy);
}

type RewrittenOutboxRow = Readonly<{
  operationId: string;
  migrationKey: string | null;
  requestHash: string;
  requestJson: string;
}>;

function rewriteOutboxRequest(row: RemoteOutboxRow): RewrittenOutboxRow {
  let parsed: unknown;
  try {
    parsed = JSON.parse(row.request_json);
  } catch {
    throw refuse(
      `The collaboration store holds an unreadable remote outbox request for operation ${row.operation_id}. ` +
        `Rebuild the derived cache: ${REMOTE_CACHE_REBUILD_ROUTE} Nothing was modified.`,
      { condition: "remote-request-unreadable", operationId: row.operation_id },
    );
  }
  if (!isRecord(parsed)) {
    throw refuse(
      `The collaboration store holds a remote outbox request that is not a JSON object for operation ` +
        `${row.operation_id}. Rebuild the derived cache: ${REMOTE_CACHE_REBUILD_ROUTE} Nothing was modified.`,
      { condition: "remote-request-unreadable", operationId: row.operation_id },
    );
  }
  const body: Record<string, unknown> = { ...parsed };
  if (isRecord(body.binding)) {
    const binding: Record<string, unknown> = { ...body.binding };
    delete binding.projectKey;
    body.binding = binding;
  }
  let operationId = row.operation_id;
  if (isRecord(body.event)) {
    const event: Record<string, unknown> = { ...body.event };
    delete event.projectId;
    if (isRecord(event.change)) {
      const change: Record<string, unknown> = { ...event.change };
      if (change.kind === "project-replace") change.kind = "repository-replace";
      if (change.kind === "repository-replace") {
        const project = isRecord(change.project) ? change.project : null;
        const milestones = Array.isArray(change.milestones)
          ? change.milestones
          : project !== null && Array.isArray(project.milestones)
            ? project.milestones
            : [];
        delete change.project;
        change.milestones = milestones;
      }
      if (change.kind !== "repository-replace" && isRecord(change.mstar)) {
        change.mstar = stripRetiredSubjectFields(change.mstar);
      }
      event.change = change;
    }
    body.event = event;
  }
  if (isRecord(body.origin)) {
    const origin: Record<string, unknown> = { ...body.origin };
    if (isRecord(origin.request)) origin.request = stripOriginProjectFields(origin.request);
    body.origin = origin;
  }
  if (row.migration_key !== null) {
    const origin = isRecord(body.origin) ? body.origin : null;
    const request = origin !== null && isRecord(origin.request) ? origin.request : null;
    const attempt = request?.attempt;
    if (
      origin === null ||
      origin.verb !== "remote-migrate" ||
      typeof attempt !== "number" ||
      !Number.isSafeInteger(attempt) ||
      attempt <= 0 ||
      !isRecord(body.event)
    ) {
      throw refuse(
        `The collaboration store holds a migration intent ${row.operation_id} under migration key ${row.migration_key} ` +
          `whose frozen request does not carry its migration attempt. Rebuild the derived cache: ` +
          `${REMOTE_CACHE_REBUILD_ROUTE} Nothing was modified.`,
        { condition: "remote-migration-request-unreadable", operationId: row.operation_id },
      );
    }
    operationId = derivedOperationUuid(`migrate:${row.migration_key}:${String(attempt)}`);
    body.event = { ...body.event, operationId };
  }
  let requestHash: string;
  if (isRecord(body.event)) {
    requestHash = sha256Text(
      canonicalJson({
        binding: body.binding,
        event: body.event,
        target: body.target,
        expectedHeads: body.expectedHeads,
      }),
    );
  } else if (body.settled !== undefined) {
    requestHash = sha256Text(
      canonicalJson({
        settled: body.settled,
        binding: body.binding,
        kind: body.kind,
        issueRef: body.issueRef,
        target: body.target,
        origin: body.origin,
      }),
    );
  } else {
    throw refuse(
      `The collaboration store holds a remote outbox request for operation ${row.operation_id} that is neither a ` +
        `frozen event nor a settled claim. Rebuild the derived cache: ${REMOTE_CACHE_REBUILD_ROUTE} Nothing was modified.`,
      { condition: "remote-request-unreadable", operationId: row.operation_id },
    );
  }
  return {
    operationId,
    migrationKey: row.migration_key,
    requestHash,
    requestJson: canonicalJson(body),
  };
}

const REMOTE_TABLE_NAMES = [
  "remote_bindings",
  "remote_observations",
  "remote_issue_identities",
  "remote_outbox",
  "remote_outbox_receipts",
  "remote_outbox_batches",
] as const;

function readRows<T>(db: StoreDb, sql: string): T[] {
  return db.prepare(sql).all() as T[];
}

/**
 * Deterministic read-only preflight over a v11 collaboration lane: every
 * condition that could make the repository-scope flattening lose or guess a row
 * refuses here, before any DDL runs.
 */
export function preflightCollaborationRepositoryScope(
  db: StoreDb,
  dbPath: string,
): CollaborationRepositoryScopePreflight {
  const versions = readRows<{ version: number }>(db, "select version from schema_version order by version").map(
    (row) => row.version,
  );
  const contiguous = versions.length > 0 && versions.every((version, index) => version === index + 1);
  if (!contiguous || versions[versions.length - 1] !== 11) {
    throw new StoreError(
      "store.corrupt",
      `The collaboration store at ${dbPath} records schema versions [${versions.join(", ")}], not a contiguous v1..v11 ` +
        `ledger, so the repository-scope migration cannot run. Restore a verified v11 backup pair or run the upgrade ` +
        `with the build that wrote the lane, then re-run "${UPGRADE_COMMAND}". Nothing was modified.`,
      { condition: "schema-version", versions },
    );
  }
  const foreignKeyViolations = db.prepare("pragma foreign_key_check").all() as Array<Record<string, unknown>>;
  if (foreignKeyViolations.length > 0) {
    const first = foreignKeyViolations[0]!;
    throw refuse(
      `The collaboration store at ${dbPath} cannot be upgraded to v12: pragma foreign_key_check reports ` +
        `${String(foreignKeyViolations.length)} violation(s) (first: table ${String(first.table)} row ` +
        `${String(first.rowid)} references missing ${String(first.parent)}). Repair the named rows or restore a verified ` +
        `backup pair, then re-run "${UPGRADE_COMMAND}". Nothing was modified.`,
      { condition: "foreign-key", count: foreignKeyViolations.length, first },
    );
  }
  const projects = readRows<Record<string, unknown>>(db, "select * from projects order by project_id");
  const projectIds = new Set(projects.map((row) => String(row.project_id)));
  const projectBindings = readRows<BindingRow>(db, "select * from project_bindings order by project_id");
  const effectiveBindings = projectBindings.filter((binding) => projectIds.has(binding.project_id));
  if (effectiveBindings.length > 1) {
    throw refuse(
      `The collaboration store at ${dbPath} holds ${String(effectiveBindings.length)} effective Linear project bindings ` +
        `(${effectiveBindings.map((binding) => binding.project_id).join(", ")}); v12 keeps at most one repository binding ` +
        `and never guesses by title, _default or rowid. Unbind every project except the one this repository mirrors ` +
        `with the rc.1 build ("mstar project bind" can inspect them, and the project register shows which project is ` +
        `mirrored), then re-run "${UPGRADE_COMMAND}". Nothing was modified.`,
      { condition: "multiple-effective-bindings", projectIds: effectiveBindings.map((binding) => binding.project_id) },
    );
  }
  for (const binding of effectiveBindings) {
    if (binding.provider !== "linear") {
      throw refuse(
        `The collaboration store at ${dbPath} binds project ${binding.project_id} to unsupported provider ` +
          `${JSON.stringify(binding.provider)}; v12 mirrors only Linear. Remove the unsupported binding with the rc.1 ` +
          `build or restore a verified backup pair, then re-run "${UPGRADE_COMMAND}". Nothing was modified.`,
        { condition: "binding-provider", projectId: binding.project_id, provider: binding.provider },
      );
    }
    if (!Number.isSafeInteger(binding.revision) || binding.revision <= 0) {
      throw refuse(
        `The collaboration store at ${dbPath} binds project ${binding.project_id} at revision ` +
          `${JSON.stringify(binding.revision)}; a v12 repository binding records a positive revision. Re-confirm the ` +
          `binding with the rc.1 build or restore a verified backup pair, then re-run "${UPGRADE_COMMAND}". Nothing was ` +
          `modified.`,
        { condition: "binding-revision", projectId: binding.project_id, revision: binding.revision },
      );
    }
  }

  const milestones = readRows<RepositoryMilestoneInput>(
    db,
    "select milestone_id, project_id, name, effort_sessions, status, ordinal, revision, created_at, updated_at " +
      "from project_milestones order by milestone_id",
  );
  const issues = readRows<IssueRow>(db, "select * from issues order by id");
  const occurrences = readRows<RepositoryIdentityOccurrenceInput>(
    db,
    "select id, issue_id, source_identity, root_cause_key, acceptance_key from occurrences order by id",
  );
  const occurrenceCount = new Map<string, number>();
  for (const occurrence of occurrences) {
    occurrenceCount.set(occurrence.issue_id, (occurrenceCount.get(occurrence.issue_id) ?? 0) + 1);
  }
  const missingOccurrences = issues
    .filter((issue) => (occurrenceCount.get(issue.id) ?? 0) === 0)
    .map((issue) => issue.id);
  if (missingOccurrences.length > 0) {
    throw refuse(
      `The collaboration store at ${dbPath} cannot be upgraded to v12: ${String(missingOccurrences.length)} issue(s) ` +
        `have no occurrence (${missingOccurrences.slice(0, 5).join(", ")}), and a repo-scoped identity is recomputed ` +
        `from each issue's earliest occurrence. Restore the missing occurrence rows from a verified backup pair or repair ` +
        `the lane, then re-run "${UPGRADE_COMMAND}". Nothing was modified.`,
      { condition: "missing-occurrence", issues: missingOccurrences.slice(0, 20) },
    );
  }
  const seenRefs = new Set<string>();
  const badRefs: string[] = [];
  const duplicateRefs: string[] = [];
  for (const issue of issues) {
    if (typeof issue.issue_ref !== "string" || issue.issue_ref.trim() === "") {
      badRefs.push(issue.id);
      continue;
    }
    if (seenRefs.has(issue.issue_ref)) duplicateRefs.push(issue.issue_ref);
    seenRefs.add(issue.issue_ref);
  }
  if (badRefs.length > 0 || duplicateRefs.length > 0) {
    throw refuse(
      `The collaboration store at ${dbPath} cannot be upgraded to v12: ` +
        `${badRefs.length > 0 ? `issue(s) ${badRefs.slice(0, 5).join(", ")} carry no stable issue_ref` : ""}` +
        `${badRefs.length > 0 && duplicateRefs.length > 0 ? "; " : ""}` +
        `${duplicateRefs.length > 0 ? `issue_ref value(s) ${duplicateRefs.slice(0, 5).join(", ")} repeat` : ""}. ` +
        `Repair the stable references or restore a verified backup pair, then re-run "${UPGRADE_COMMAND}". Nothing was ` +
        `modified.`,
      { condition: "issue-ref", missing: badRefs.slice(0, 20), duplicates: duplicateRefs.slice(0, 20) },
    );
  }
  const issueMoves = readRows<MoveRow>(db, "select * from issue_moves order by operation_id");
  const nonTerminalMoves = issueMoves.filter((move) => move.phase !== "published" && move.phase !== "discarded");
  if (nonTerminalMoves.length > 0) {
    throw new StoreError(
      "collaboration.cutover-not-quiescent",
      `The collaboration store at ${dbPath} holds ${String(nonTerminalMoves.length)} non-terminal cross-authority move ` +
        `row(s) (${nonTerminalMoves
          .slice(0, 5)
          .map((move) => `${move.operation_id} ${move.phase}`)
          .join(", ")}); a v12 upgrade never carries or guesses an in-flight move. Resume each move to "published" or ` +
        `discard it through its move verb, then re-run "${UPGRADE_COMMAND}". Nothing was modified.`,
      { condition: "non-terminal-move", operations: nonTerminalMoves.slice(0, 20).map((move) => move.operation_id) },
    );
  }
  const terminalLocalLocalMoves: MoveRow[] = [];
  for (const move of issueMoves) {
    if (move.route === "local-local") {
      terminalLocalLocalMoves.push(move);
      continue;
    }
    if (move.route !== "local-remote" && move.route !== "remote-local" && move.route !== "remote-unknown") {
      throw refuse(
        `The collaboration store at ${dbPath} holds move ${move.operation_id} on unsupported route ` +
          `${JSON.stringify(move.route)}; v12 carries only local-remote, remote-local and remote-unknown routes. ` +
          `Inspect the move ledger or restore a verified backup pair, then re-run "${UPGRADE_COMMAND}". Nothing was ` +
          `modified.`,
        { condition: "move-route", operationId: move.operation_id, route: move.route },
      );
    }
  }
  const duplicateSyncRows = readRows<Record<string, unknown>>(
    db,
    "select direction, local_id, count(*) as n from issue_sync_state group by direction, local_id having count(*) > 1",
  );
  const duplicateExternalRows = readRows<Record<string, unknown>>(
    db,
    "select direction, external_id, count(*) as n from issue_sync_state where external_id is not null " +
      "group by direction, external_id having count(*) > 1",
  );
  const duplicateCursors = readRows<Record<string, unknown>>(
    db,
    "select direction, count(*) as n from sync_cursor group by direction having count(*) > 1",
  );
  const duplicateRuns = readRows<Record<string, unknown>>(
    db,
    "select direction, count(*) as n from sync_runs group by direction having count(*) > 1",
  );
  if (
    duplicateSyncRows.length > 0 ||
    duplicateExternalRows.length > 0 ||
    duplicateCursors.length > 0 ||
    duplicateRuns.length > 0
  ) {
    throw refuse(
      `The collaboration store at ${dbPath} cannot fold its sync ledger onto the singleton linear:repository binding: ` +
        `it holds duplicate ${duplicateSyncRows.length > 0 ? "(direction, local_id) " : ""}` +
        `${duplicateExternalRows.length > 0 ? "(direction, external_id) " : ""}` +
        `${duplicateCursors.length > 0 ? "sync_cursor " : ""}${duplicateRuns.length > 0 ? "sync_runs " : ""}rows. ` +
        `Resolve the duplicate ledger rows with the rc.1 issue-sync tools so each direction holds one lease and one ` +
        `binding id, then re-run "${UPGRADE_COMMAND}". Nothing was modified.`,
      {
        condition: "sync-duplicate",
        duplicateLocal: duplicateSyncRows.slice(0, 20),
        duplicateExternal: duplicateExternalRows.slice(0, 20),
        duplicateCursors: duplicateCursors.slice(0, 20),
        duplicateRuns: duplicateRuns.slice(0, 20),
      },
    );
  }
  const remoteCounts: Record<string, number> = {};
  for (const table of REMOTE_TABLE_NAMES) {
    const row = db.prepare(`select count(*) as n from ${table}`).get() as { n?: unknown } | undefined;
    remoteCounts[table] = typeof row?.n === "number" ? row.n : 0;
  }
  const remoteUnsafe: string[] = [];
  if ((remoteCounts.remote_outbox_receipts ?? 0) > 0) remoteUnsafe.push("remote_outbox_receipts present");
  if (remoteUnsafe.length === 0 && Object.values(remoteCounts).some((count) => count > 0)) {
    const unsafeOutbox = db
      .prepare(
        "select operation_id, state, attempt_id, resolves, resolved_by from remote_outbox " +
          "where state in ('unconfirmed','conflict') or attempt_id is not null " +
          "or resolves is not null or resolved_by is not null order by operation_id",
      )
      .all() as Array<Record<string, unknown>>;
    if (unsafeOutbox.length > 0) remoteUnsafe.push(`dispatched or unsettled outbox intents: ${String(unsafeOutbox.length)}`);
  }
  const duplicateRemoteBindings = readRows<Record<string, unknown>>(
    db,
    "select generation, count(*) as n from remote_bindings group by generation having count(*) > 1",
  );
  const duplicateRemoteObservations = readRows<Record<string, unknown>>(
    db,
    "select generation, count(*) as n from remote_observations group by generation having count(*) > 1",
  );
  if (duplicateRemoteBindings.length > 0 || duplicateRemoteObservations.length > 0) {
    throw refuse(
      `The collaboration store at ${dbPath} cannot collapse its remote cache to one binding per generation: generation(s) ` +
        `${[...duplicateRemoteBindings, ...duplicateRemoteObservations]
          .map((row) => String(row.generation))
          .join(", ")} hold more than one project row. Rebuild the derived cache: ${REMOTE_CACHE_REBUILD_ROUTE} Nothing ` +
        `was modified.`,
      { condition: "remote-multiple-projects", generations: duplicateRemoteBindings.map((row) => row.generation) },
    );
  }
  if (remoteUnsafe.length > 0) {
    throw new StoreError(
      "remote.effect-pending",
      `The remote cache at ${dbPath} cannot be rewritten in place for v12 because it records sent or unsettled provider ` +
        `work (${remoteUnsafe.join("; ")}); frozen sent bytes are never rewritten. Rebuild the derived cache: ` +
        `${REMOTE_CACHE_REBUILD_ROUTE} Nothing was modified.`,
      { condition: "remote-unsafe-rewrite", reasons: remoteUnsafe, counts: remoteCounts },
    );
  }
  const issueProjectMoves = readRows<Record<string, unknown>>(
    db,
    "select * from issue_project_moves order by id",
  );
  const orphanIssueProjectCount = issues.filter((issue) => !projectIds.has(issue.project_id)).length;
  return {
    fromVersion: 11,
    projects,
    projectBindings,
    effectiveBindings,
    issueProjectMoves,
    milestones,
    issues,
    occurrences,
    issueMoves,
    terminalLocalLocalMoves,
    remoteCounts,
    remoteBindings: readRows<RemoteBindingRow>(db, "select * from remote_bindings order by generation"),
    remoteObservations: readRows<RemoteObservationRow>(db, "select * from remote_observations order by generation"),
    remoteOutbox: readRows<RemoteOutboxRow>(db, "select * from remote_outbox order by operation_id"),
    remoteBatches: readRows<RemoteOutboxBatchRow>(db, "select * from remote_outbox_batches order by batch_id"),
    orphanIssueProjectCount,
  };
}

function countOf(db: StoreDb, table: string): number {
  const row = db.prepare(`select count(*) as n from ${table}`).get() as { n?: unknown } | undefined;
  return typeof row?.n === "number" ? row.n : 0;
}

/**
 * Run the deterministic v12 repository-scope transform inside the caller's open
 * write transaction. All preflight and every transformed row are computed before
 * the first DDL; the verification refuses if any semantic row count or key
 * uniqueness broke before the ledger row is appended by the caller.
 */
export function applyCollaborationRepositoryScope(
  db: StoreDb,
  dbPath = "collaboration store",
): CollaborationRepositoryScopeReceipt {
  const preflight = preflightCollaborationRepositoryScope(db, dbPath);
  const milestonePlan = planRepositoryMilestones(preflight.milestones);
  const identityPlan = planRepositoryIdentities(preflight.issues, preflight.occurrences);
  const identityKeys = new Set(Object.values(identityPlan.byId).map((entry) => entry.newIdentityKey));
  if (identityKeys.size !== preflight.issues.length) {
    throw refuse(
      `The collaboration store at ${dbPath} cannot be upgraded to v12: the recomputed repo-scoped identity keys are ` +
        `not unique. Repair the duplicate issue_ref values or restore a verified backup pair, then re-run ` +
        `"${UPGRADE_COMMAND}". Nothing was modified.`,
      { condition: "identity-key-duplicate" },
    );
  }
  const rewrittenBindings = preflight.remoteBindings.map((binding) => ({
    ...binding,
    verification_json: rewriteVerificationJson(binding.verification_json, binding.generation),
  }));
  const rewrittenOutbox = preflight.remoteOutbox.map((row) => ({ row, rewritten: rewriteOutboxRequest(row) }));
  const semanticBefore = {
    issues: preflight.issues.length,
    occurrences: countOf(db, "occurrences"),
    transitions: countOf(db, "issue_transitions"),
    relations: countOf(db, "relations"),
    provenance: countOf(db, "provenance"),
    milestones: preflight.milestones.length,
    issueRefs: preflight.issues.length,
    issueMoves: preflight.issueMoves.length - preflight.terminalLocalLocalMoves.length,
  };
  const retainedMoveIds = new Set(
    preflight.issueMoves
      .filter((move) => !preflight.terminalLocalLocalMoves.includes(move))
      .map((move) => move.operation_id),
  );
  const remotePresent = Object.values(preflight.remoteCounts).some((count) => count > 0);

  db.exec("pragma defer_foreign_keys = ON");
  db.exec(`
create table occurrences_repository_scope_stage as select * from occurrences;
create table provenance_repository_scope_stage as select * from provenance;
create table relations_repository_scope_stage as select * from relations;
create table issue_transitions_repository_scope_stage as select * from issue_transitions;
create table issue_sync_state_repository_scope_stage as select * from issue_sync_state;
delete from occurrences;
delete from provenance;
delete from relations;
delete from issue_transitions;
delete from issue_sync_state;
`);
  db.exec(COLLABORATION_REPOSITORY_SCOPE_SQL);

  const effectiveBinding = preflight.effectiveBindings[0];
  if (effectiveBinding !== undefined) {
    db.prepare(
      "insert into repository_binding(id, provider, workspace, team, remote_project, revision, updated_at) " +
        "values (1, ?, ?, ?, ?, ?, ?)",
    ).run(
      effectiveBinding.provider,
      effectiveBinding.workspace,
      effectiveBinding.team,
      effectiveBinding.remote_project,
      effectiveBinding.revision,
      effectiveBinding.updated_at,
    );
  }
  const insertMilestone = db.prepare(
    "insert into milestones(milestone_id, name, effort_sessions, status, ordinal, revision, created_at, updated_at) " +
      "values (?, ?, ?, ?, ?, ?, ?, ?)",
  );
  for (const row of milestonePlan.ordered) {
    const mapped = milestonePlan.byId[row.milestone_id]!;
    insertMilestone.run(
      row.milestone_id,
      mapped.new_name,
      row.effort_sessions,
      row.status,
      mapped.new_ordinal,
      row.revision,
      row.created_at,
      row.updated_at,
    );
  }
  const insertIssue = db.prepare(
    "insert into issues(id, title, kind, severity, disposition, impact, acceptance, owner, registered_at, closed_at, " +
      "closure_note, created_at, updated_at, revision, provider, external_id, url, identity_key, issue_ref, milestone_id) " +
      "values (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)",
  );
  for (const row of preflight.issues) {
    insertIssue.run(
      row.id,
      row.title,
      row.kind,
      row.severity,
      row.disposition,
      row.impact,
      row.acceptance,
      row.owner,
      row.registered_at,
      row.closed_at,
      row.closure_note,
      row.created_at,
      row.updated_at,
      row.revision,
      row.provider,
      row.external_id,
      row.url,
      identityPlan.byId[row.id]!.newIdentityKey,
      row.issue_ref,
      row.milestone_id,
    );
  }
  const insertMove = db.prepare(
    "insert into issue_moves(operation_id, role, request_hash, issue_ref, source_issue_id, destination_issue_id, " +
      "source_authority, destination_authority, actor, reason, phase, payload_json, payload_digest, staged_counts, " +
      "source_store_id, source_epoch, removed_sync_rows, created_at, updated_at, route) " +
      "values (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)",
  );
  for (const move of preflight.issueMoves) {
    if (!retainedMoveIds.has(move.operation_id)) continue;
    insertMove.run(
      move.operation_id,
      move.role,
      move.request_hash,
      move.issue_ref,
      move.source_issue_id ?? null,
      move.destination_issue_id ?? null,
      move.source_authority,
      move.destination_authority,
      move.actor,
      move.reason,
      move.phase,
      move.payload_json,
      move.payload_digest,
      move.staged_counts,
      move.source_store_id,
      move.source_epoch,
      move.removed_sync_rows,
      move.created_at,
      move.updated_at,
      move.route,
    );
  }
  const insertRemoteBinding = db.prepare(
    "insert into remote_bindings(generation, selector_commit, provider, workspace_id, team_id, provider_project_id, " +
      "journal_issue_id, writer_id, verified_at, verification_json) values (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)",
  );
  for (const binding of rewrittenBindings) {
    insertRemoteBinding.run(
      binding.generation,
      binding.selector_commit,
      binding.provider,
      binding.workspace_id,
      binding.team_id,
      binding.provider_project_id,
      binding.journal_issue_id,
      binding.writer_id,
      binding.verified_at,
      binding.verification_json,
    );
  }
  const insertObservation = db.prepare(
    "insert into remote_observations(generation, revision, as_of, completeness, code, snapshot_json, received_at) " +
      "values (?, ?, ?, ?, ?, ?, ?)",
  );
  for (const observation of preflight.remoteObservations) {
    insertObservation.run(
      observation.generation,
      observation.revision + 1,
      null,
      "unavailable",
      "remote.reobserve-required",
      null,
      observation.received_at,
    );
  }
  const insertBatch = db.prepare(
    "insert into remote_outbox_batches(batch_id, attempt_id, kind, generation, origin_json, observation_revision, " +
      "as_of, item_count, from_index, admitted_at, state) values (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)",
  );
  for (const batch of preflight.remoteBatches) {
    insertBatch.run(
      batch.batch_id,
      batch.attempt_id,
      batch.kind,
      batch.generation,
      batch.origin_json,
      batch.observation_revision,
      batch.as_of,
      batch.item_count,
      batch.from_index,
      batch.admitted_at,
      batch.state,
    );
  }
  const insertOutbox = db.prepare(
    "insert into remote_outbox(operation_id, generation, request_hash, request_json, execution_key_json, state, " +
      "attempt_id, created_at, updated_at, abandon_reason, resolves, resolved_by, batch_id, migration_key) " +
      "values (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)",
  );
  for (const { row, rewritten } of rewrittenOutbox) {
    insertOutbox.run(
      rewritten.operationId,
      row.generation,
      rewritten.requestHash,
      rewritten.requestJson,
      row.execution_key_json,
      row.state,
      row.attempt_id,
      row.created_at,
      row.updated_at,
      row.abandon_reason,
      row.resolves,
      row.resolved_by,
      row.batch_id,
      rewritten.migrationKey,
    );
  }
  db.exec(`
insert into occurrences select * from occurrences_repository_scope_stage;
insert into provenance select * from provenance_repository_scope_stage;
insert into relations select * from relations_repository_scope_stage;
insert into issue_transitions select * from issue_transitions_repository_scope_stage;
insert into issue_sync_state select * from issue_sync_state_repository_scope_stage;
drop table occurrences_repository_scope_stage;
drop table provenance_repository_scope_stage;
drop table relations_repository_scope_stage;
drop table issue_transitions_repository_scope_stage;
drop table issue_sync_state_repository_scope_stage;
update issue_sync_state set binding_id = 'linear:repository';
update sync_cursor set binding_id = 'linear:repository';
update sync_runs set binding_id = 'linear:repository';
`);

  const violations = db.prepare("pragma foreign_key_check").all() as Array<Record<string, unknown>>;
  if (violations.length > 0) {
    throw new StoreError(
      "store.corrupt",
      `The collaboration store at ${dbPath} failed its v12 foreign_key_check after the rebuild. Nothing was committed; ` +
        `restore a verified backup pair and report the lane to the harness maintainers.`,
      { condition: "v12-foreign-key", first: violations[0] },
    );
  }
  const semanticAfter = {
    issues: countOf(db, "issues"),
    occurrences: countOf(db, "occurrences"),
    transitions: countOf(db, "issue_transitions"),
    relations: countOf(db, "relations"),
    provenance: countOf(db, "provenance"),
    milestones: countOf(db, "milestones"),
    issueRefs: countOf(db, "issues"),
    issueMoves: countOf(db, "issue_moves"),
  };
  const drifted = Object.entries(semanticBefore).filter(
    ([key, count]) => semanticAfter[key as keyof typeof semanticAfter] !== count,
  );
  if (drifted.length > 0) {
    throw new StoreError(
      "store.corrupt",
      `The collaboration store at ${dbPath} did not preserve its semantic row counts through the v12 rebuild ` +
        `(${drifted.map(([key, count]) => `${key}: ${String(count)} -> ${String(semanticAfter[key as keyof typeof semanticAfter])}`).join(", ")}). ` +
        `Nothing was committed; restore a verified backup pair and report the lane to the harness maintainers.`,
      { condition: "v12-semantic-count", drifted },
    );
  }
  const duplicateIdentity = db
    .prepare("select count(*) as n from (select identity_key from issues group by identity_key having count(*) > 1)")
    .get() as { n?: unknown } | undefined;
  const duplicateOrdinal = db
    .prepare("select count(*) as n from (select ordinal from milestones group by ordinal having count(*) > 1)")
    .get() as { n?: unknown } | undefined;
  const duplicateName = db
    .prepare("select count(*) as n from (select name from milestones group by name having count(*) > 1)")
    .get() as { n?: unknown } | undefined;
  const foldedNames = (db.prepare("select name from milestones").all() as Array<{ name: string }>).map((row) =>
    foldMilestoneName(row.name),
  );
  if (
    Number(duplicateIdentity?.n ?? 0) > 0 ||
    Number(duplicateOrdinal?.n ?? 0) > 0 ||
    Number(duplicateName?.n ?? 0) > 0 ||
    new Set(foldedNames).size !== foldedNames.length
  ) {
    throw new StoreError(
      "store.corrupt",
      `The collaboration store at ${dbPath} produced duplicate issue identities or milestone ordinals/names in the v12 ` +
        `rebuild. Nothing was committed; restore a verified backup pair and report the lane to the harness maintainers.`,
      { condition: "v12-uniqueness" },
    );
  }

  const milestoneOrdinalMap: Record<string, { old: number; new: number }> = {};
  for (const entry of Object.values(milestonePlan.byId)) {
    milestoneOrdinalMap[entry.milestone_id] = { old: entry.old_ordinal, new: entry.new_ordinal };
  }
  return {
    fromVersion: preflight.fromVersion,
    toVersion: COLLABORATION_REPOSITORY_SCOPE_VERSION,
    repositoryBinding:
      effectiveBinding === undefined
        ? null
        : {
            provider: effectiveBinding.provider,
            workspace: effectiveBinding.workspace,
            team: effectiveBinding.team,
            remote_project: effectiveBinding.remote_project,
            revision: effectiveBinding.revision,
            updated_at: effectiveBinding.updated_at,
          },
    milestoneMap: Object.values(milestonePlan.byId),
    milestoneOrdinalMap,
    milestoneNameCollisions: milestonePlan.collisions,
    milestoneRenames: milestonePlan.renames,
    identityMap: identityPlan.byId,
    identityCollisions: identityPlan.collisions,
    archived: {
      projects: preflight.projects,
      projectBindings: preflight.projectBindings,
      issueProjectMoves: preflight.issueProjectMoves,
      terminalLocalLocalMoves: preflight.terminalLocalLocalMoves,
    },
    orphanIssueProjectCount: preflight.orphanIssueProjectCount,
    remoteDecision: {
      counts: preflight.remoteCounts,
      decision: remotePresent ? "safe-rewrite-applied" : "none-present",
    },
  };
}
