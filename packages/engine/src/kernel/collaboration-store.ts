import { createRequire } from "node:module";
import { randomUUID } from "node:crypto";
import {
  accessSync,
  closeSync,
  constants,
  copyFileSync,
  existsSync,
  linkSync,
  lstatSync,
  mkdirSync,
  mkdtempSync,
  openSync,
  readFileSync,
  renameSync,
  rmdirSync,
  rmSync,
  statSync,
  unlinkSync,
  writeFileSync,
} from "node:fs";
import { homedir, hostname, tmpdir } from "node:os";
import { basename, dirname, join, relative, resolve, sep } from "node:path";
import { setTimeout as sleep } from "node:timers/promises";
import {
  AUTHORITY_REF,
  COLLABORATION_BINDING_FILE,
  assertSelectionUnchanged,
  resolveCollaborationLocation,
  resolveCollaborationLocationNoProbe,
  type CollaborationLocation,
  type CollaborationMode,
  collaborationLocationOfRepoKey,
} from "./collaboration-identity.js";
import {
  ISSUE_REF_PATTERN,
  type CollaborationProviderScope,
  type CollaborationScope,
  type CollaborationStamp,
  type IssueRef,
} from "./contracts.js";
import {
  COLLABORATION_GITHUB_PROVIDER_NAME,
  COLLABORATION_GITHUB_PROVIDER_SQL,
  COLLABORATION_GITHUB_PROVIDER_VERSION,
  REMOTE_BINDINGS_PROVIDER_COLUMNS_CHECK,
  applyCollaborationGitHubProvider,
} from "./collaboration-github-provider.js";
import {
  COLLABORATION_REPOSITORY_SCOPE_NAME,
  COLLABORATION_REPOSITORY_SCOPE_SQL,
  COLLABORATION_REPOSITORY_SCOPE_VERSION,
  REMOTE_CACHE_REBUILD_ROUTE,
  applyCollaborationRepositoryScope,
  type CollaborationRepositoryScopeReceipt,
} from "./collaboration-repository-scope.js";
import {
  BLOCKING_MOVE_PHASES_SQL,
  COLLABORATION_BASELINE_SQL,
  ISSUE_MOVES_BLOCKING_SOURCE_ISSUE_INDEX_SQL,
  REPOSITORY_BINDING_PROVIDER_COLUMNS_CHECK,
} from "./collaboration-baseline.js";
export { BLOCKING_MOVE_PHASES_SQL };
import {
  COLLABORATION_LIGHTWEIGHT_NAME,
  COLLABORATION_LIGHTWEIGHT_SQL,
  COLLABORATION_LIGHTWEIGHT_VERSION,
  applyCollaborationLightweight,
} from "./collaboration-v14.js";
import {
  READ_OPEN_ATTEMPTS,
  READ_OPEN_BACKOFF_MS,
  SCHEMA_VERSION_TABLE_SQL,
  StoreError,
  assertAbsentOrRegularStoreFile,
  assertStoreRuntimeSupported,
  busyTimeoutMs,
  connect,
  heldCollaborationTables,
  isBusyError,
  isTransientReadOpenFailure,
  migrationChecksum,
  nowRfc3339,
  publicationCause,
  readAppliedMigrations,
  readCollaborationFence,
  removeStagingFiles,
  storeDbPath,
  syncDirectoryEntry,
  tableNamesOn,
  validateAppliedMigrations,
  walShapedStoreFile,
  type AppliedMigration,
  type Migration,
  type StoreConnectOptions,
  type StoreContext,
  type StoreDb,
} from "./store-db.js";

export { REMOTE_CACHE_REBUILD_ROUTE };

const COLLABORATION_SCHEMA_SQL = `
create table collaboration_meta(
  id integer primary key check (id = 1),
  repository_key text not null,
  mode text not null check (mode in ('local','mirror')),
  store_id text not null,
  authority_state text not null check (authority_state in ('staged','active')),
  authority_epoch integer not null check (authority_epoch > 0),
  revision integer not null check (revision >= 0),
  catalog_revision integer not null check (catalog_revision >= 0),
  created_at text not null,
  activated_at text
);
create table catalog_entities(
  kind text not null check (kind in ('project','iteration','plan','document')),
  id text not null,
  title text not null,
  description text,
  root_kind text not null check (root_kind in ('repository','harness','plans','iterations','specs','knowledge','projects')),
  relative_path text not null,
  document_kind text check (document_kind in ('spec','knowledge','guide','compass','plan','roadmap','review','other')),
  lifecycle text not null default 'active' check (lifecycle in ('active','archived','superseded')),
  revision integer not null default 1 check (revision > 0),
  registered_at text not null,
  updated_at text not null,
  source_hash text,
  primary key (kind, id),
  check (document_kind is null or kind = 'document')
);
create unique index catalog_entities_location on catalog_entities(kind, root_kind, relative_path);
create index catalog_entities_document_kind on catalog_entities(document_kind) where document_kind is not null;
create table catalog_links(
  from_kind text not null check (from_kind in ('project','iteration','plan','document')),
  from_id text not null,
  relation text not null check (relation in ('belongs-to','documents','spec-ref','knowledge-ref','derived-from','supersedes')),
  to_kind text not null check (to_kind in ('project','iteration','plan','document')),
  to_id text not null,
  ordinal integer,
  primary key (from_kind, from_id, relation, to_kind, to_id),
  foreign key (from_kind, from_id) references catalog_entities(kind, id),
  foreign key (to_kind, to_id) references catalog_entities(kind, id),
  check (from_kind != to_kind or from_id != to_id),
  check (ordinal is null or ordinal >= 0),
  check (
    (relation = 'belongs-to' and from_kind in ('plan','iteration','document') and to_kind = 'project')
    or (relation = 'belongs-to' and from_kind = 'plan' and to_kind = 'iteration')
    or (relation = 'documents' and from_kind in ('iteration','project','plan') and to_kind = 'document')
    or (relation in ('spec-ref','knowledge-ref','derived-from') and from_kind in ('plan','iteration','document') and to_kind = 'document')
    or (relation = 'supersedes' and from_kind = to_kind)
  )
);
create index catalog_links_target on catalog_links(to_kind, to_id);
create table catalog_operations(
  operation_id text primary key,
  request_hash text not null,
  phase text not null check (phase in ('prepared','execution-written','committed','aborted')),
  catalog_delta_json text not null,
  before_versions_json text not null,
  after_versions_json text not null,
  result_json text,
  created_at text not null,
  updated_at text not null
);
create table project_bindings(
  project_id text primary key,
  provider text not null,
  workspace text not null,
  team text not null,
  remote_project text not null,
  revision integer not null,
  updated_at text not null
);
create unique index project_bindings_remote on project_bindings(provider, workspace, remote_project);
create table project_milestones(
  milestone_id text primary key not null,
  project_id text not null,
  project_kind text not null default 'project' check (project_kind = 'project'),
  name text not null check (length(trim(name)) > 0),
  target text check (
    target is null or
    (length(target) = 10 and target glob '[0-9][0-9][0-9][0-9]-[0-9][0-9]-[0-9][0-9]')
  ),
  status text not null default 'planned'
    check (status in ('planned','active','delivered','dropped')),
  ordinal integer not null check (typeof(ordinal) = 'integer' and ordinal >= 0),
  revision integer not null default 1 check (revision > 0),
  created_at text not null,
  updated_at text not null,
  foreign key (project_kind, project_id) references catalog_entities(kind, id)
);
create index project_milestones_order
  on project_milestones(project_id, ordinal, milestone_id);
create table project_roadmaps(
  project_id text primary key,
  project_kind text not null default 'project' check (project_kind = 'project'),
  content_markdown text not null,
  content_hash text not null,
  revision integer not null check (revision > 0),
  updated_at text not null,
  foreign key (project_kind, project_id) references catalog_entities(kind, id)
);
create table issues(
  id text primary key,
  project_id text not null,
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
  milestone_id text references project_milestones(milestone_id)
);
create unique index issues_external_identity on issues(provider, external_id) where external_id is not null;
create index issues_disposition on issues(project_id, disposition, severity);
create index issues_milestone_disposition
  on issues(project_id, milestone_id, disposition)
  where milestone_id is not null;
create trigger issues_milestone_project_insert
before insert on issues
when new.milestone_id is not null and not exists (
  select 1 from project_milestones m
  where m.milestone_id = new.milestone_id and m.project_id = new.project_id
)
begin
  select raise(abort, 'milestone.project-mismatch');
end;
create trigger issues_milestone_project_update
before update of project_id, milestone_id on issues
when new.milestone_id is not null and not exists (
  select 1 from project_milestones m
  where m.milestone_id = new.milestone_id and m.project_id = new.project_id
)
begin
  select raise(abort, 'milestone.project-mismatch');
end;
create trigger project_milestones_identity_immutable
before update of milestone_id, project_id on project_milestones
when new.milestone_id != old.milestone_id or new.project_id != old.project_id
begin
  select raise(abort, 'milestone.identity-immutable');
end;
create table issue_counter(
  id integer primary key check (id = 1),
  next_value integer not null check (next_value > 0)
);
insert into issue_counter(id, next_value) values (1, 1);
create table occurrences(
  id integer primary key,
  issue_id text not null references issues(id),
  occurrence_key text not null unique,
  source_kind text not null,
  source_identity text not null,
  root_cause_key text not null,
  acceptance_key text not null,
  location text not null,
  observed_behavior text not null,
  evidence_json text not null,
  discovered_at text,
  recorded_at text not null,
  imported integer not null default 0 check (imported in (0, 1))
);
create index occurrences_issue_activity on occurrences(issue_id, discovered_at, id);
create table relations(
  from_issue text not null references issues(id),
  relation text not null check (relation in ('related','blocks','duplicate-of','superseded-by')),
  to_issue text not null references issues(id),
  primary key (from_issue, relation, to_issue),
  check (from_issue != to_issue),
  check (relation != 'related' or from_issue < to_issue)
);
create table provenance(
  id integer primary key,
  issue_id text not null references issues(id),
  kind text not null,
  target text not null,
  source_hash text not null,
  legacy_project text,
  legacy_bucket text,
  legacy_entry_id text,
  legacy_json text,
  imported_at text,
  origin text not null default 'scoped' check (origin in ('scoped','unscoped'))
);
create index provenance_lookup on provenance(kind, target, issue_id);
create table issue_transitions(
  id integer primary key,
  issue_id text not null references issues(id),
  from_disposition text not null,
  to_disposition text not null,
  actor text,
  occurred_at text,
  recorded_at text not null,
  reason text not null,
  evidence_json text not null,
  imported integer not null default 0 check (imported in (0, 1)),
  issue_revision integer not null
);
create table issue_project_moves(
  id integer primary key,
  issue_id text not null references issues(id),
  from_project_id text not null,
  to_project_id text not null,
  actor text not null,
  reason text not null,
  occurred_at text not null,
  recorded_at text not null,
  issue_revision integer not null
);
create index issue_project_moves_issue on issue_project_moves(issue_id, id);
create table issue_sync_state(
  binding_id text not null,
  direction text not null,
  local_id text not null references issues(id),
  external_id text,
  item_state text not null check (item_state in ('unbound','pending','applied','failed','skipped')),
  last_remote_updated_at text,
  last_error text,
  last_skip_reason text,
  revision integer not null,
  updated_at text not null,
  pending_target text,
  last_request_hash text,
  last_kind_label text,
  primary key (binding_id, direction, local_id)
);
create unique index issue_sync_state_external on issue_sync_state(binding_id, direction, external_id) where external_id is not null;
create index issue_sync_state_last_error on issue_sync_state(binding_id, updated_at desc, revision desc) where last_error is not null;
create table sync_cursor(
  binding_id text not null,
  direction text not null,
  cursor text not null,
  updated_at text not null,
  primary key (binding_id, direction)
);
create table sync_runs(
  binding_id text not null,
  direction text not null,
  run_id text not null,
  holder_pid integer not null,
  holder_host text not null,
  started_at text not null,
  reason text not null,
  primary key (binding_id, direction)
);
create table collaboration_operations(
  key_space text not null check (key_space in ('standalone','composite')),
  operation_id text not null,
  execution_store_id text,
  execution_epoch integer,
  request_hash text not null,
  result_json text not null,
  collaboration_revision integer,
  catalog_revision integer,
  committed_at text not null,
  check (
    (key_space = 'standalone' and execution_store_id is null and execution_epoch is null
      and collaboration_revision is null and catalog_revision is null)
    or (key_space = 'composite' and execution_store_id is not null and execution_epoch is not null
      and collaboration_revision is not null and catalog_revision is not null)
  )
);
create unique index collaboration_operations_standalone
  on collaboration_operations(operation_id) where key_space = 'standalone';
create unique index collaboration_operations_composite
  on collaboration_operations(execution_store_id, execution_epoch, operation_id) where key_space = 'composite';
create table cutover_publications(
  manifest_id text primary key,
  phase text not null check (phase in ('verified','source-fenced','active')),
  source_store_id text not null,
  source_epoch integer not null,
  source_schema_version integer not null,
  source_revision integer not null,
  source_catalog_revision integer not null,
  manifest_digest text not null,
  target_store_id text not null,
  target_epoch integer not null,
  verified_at text not null,
  fenced_at text,
  activated_at text
);
`;

const COLLABORATION_SCHEMA: Migration = { version: 1, name: "collaboration-core", sql: COLLABORATION_SCHEMA_SQL };

/**
 * note: The portable issue key the v2 lane owns. It is allocated once, never derived from a
 * provider, a local sequence, a Git author or a checkout scope, and every
 * issue-producing path (capture, legacy import, cutover copy, v1 backfill) mints
 * one through `mintIssueRef`.
 */
export const ISSUE_REF_PREFIX = "mstar:issue:";
export { ISSUE_REF_PATTERN, type IssueRef };

export function mintIssueRef(): IssueRef {
  return `${ISSUE_REF_PREFIX}${randomUUID()}`;
}

/**
 * note: A supplied reference must be exactly the contract's spelling. It is a remote-boundary
 * input (an adoption or snapshot document), so a malformed one is input refusal.
 */
export function assertIssueRef(value: unknown): IssueRef {
  if (typeof value !== "string" || !ISSUE_REF_PATTERN.test(value)) {
    throw new StoreError("remote.input-invalid", "an IssueRef is 'mstar:issue:<lowercase uuid>'");
  }
  return value;
}

const COLLABORATION_META_V2_SQL = `
create table collaboration_meta_remote_cache(
  id integer primary key check (id = 1),
  repository_key text not null,
  mode text not null check (mode in ('local','mirror','remote')),
  store_id text not null,
  authority_state text not null check (authority_state in ('staged','active')),
  authority_epoch integer not null check (authority_epoch > 0),
  revision integer not null check (revision >= 0),
  catalog_revision integer not null check (catalog_revision >= 0),
  created_at text not null,
  activated_at text
);
insert into collaboration_meta_remote_cache(id, repository_key, mode, store_id, authority_state, authority_epoch, revision, catalog_revision, created_at, activated_at)
  select id, repository_key, mode, store_id, authority_state, authority_epoch, revision, catalog_revision, created_at, activated_at
  from collaboration_meta;
drop table collaboration_meta;
alter table collaboration_meta_remote_cache rename to collaboration_meta;
create table remote_bindings(
  generation integer not null check (typeof(generation) = 'integer' and generation > 0),
  project_key text not null,
  selector_commit text not null,
  provider text not null check (provider = 'linear'),
  workspace_id text not null,
  team_id text not null,
  provider_project_id text not null,
  journal_issue_id text not null,
  writer_id text,
  verified_at text not null,
  verification_json text not null,
  primary key (generation, project_key),
  unique (generation, provider, workspace_id, provider_project_id)
);
create table remote_observations(
  generation integer not null,
  project_key text not null,
  revision integer not null default 0 check (revision >= 0),
  as_of text,
  completeness text not null check (completeness in ('complete','partial','unavailable')),
  code text,
  snapshot_json text,
  received_at text not null,
  primary key (generation, project_key),
  foreign key (generation, project_key) references remote_bindings(generation, project_key),
  check (
    (completeness = 'unavailable' and snapshot_json is null and as_of is null)
    or (completeness in ('complete','partial') and snapshot_json is not null and as_of is not null)
  )
);
create table remote_issue_identities(
  generation integer not null,
  project_key text not null,
  provider_issue_id text not null,
  issue_ref text,
  primary key (generation, project_key, provider_issue_id),
  foreign key (generation, project_key) references remote_observations(generation, project_key)
);
create unique index remote_issue_identities_ref on remote_issue_identities(generation, issue_ref) where issue_ref is not null;
create unique index remote_issue_identities_provider on remote_issue_identities(generation, provider_issue_id);
`;

const ISSUE_COLUMN_LIST =
  "id, project_id, title, kind, severity, disposition, impact, acceptance, owner, registered_at, closed_at, " +
  "closure_note, created_at, updated_at, revision, provider, external_id, url, identity_key, milestone_id";

const COLLABORATION_ISSUES_V2_STAGE_SQL = `
create table occurrences_remote_cache_stage as select * from occurrences;
create table provenance_remote_cache_stage as select * from provenance;
create table relations_remote_cache_stage as select * from relations;
create table issue_transitions_remote_cache_stage as select * from issue_transitions;
create table issue_project_moves_remote_cache_stage as select * from issue_project_moves;
create table issue_sync_state_remote_cache_stage as select * from issue_sync_state;
delete from occurrences;
delete from provenance;
delete from relations;
delete from issue_transitions;
delete from issue_project_moves;
delete from issue_sync_state;
create table issues_remote_cache(
  id text primary key,
  project_id text not null,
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
  milestone_id text references project_milestones(milestone_id)
);
`;

const COLLABORATION_ISSUES_V2_RESTORE_SQL = `
drop table issues;
alter table issues_remote_cache rename to issues;
create unique index issues_external_identity on issues(provider, external_id) where external_id is not null;
create index issues_disposition on issues(project_id, disposition, severity);
create index issues_milestone_disposition
  on issues(project_id, milestone_id, disposition)
  where milestone_id is not null;
create trigger issues_milestone_project_insert
before insert on issues
when new.milestone_id is not null and not exists (
  select 1 from project_milestones m
  where m.milestone_id = new.milestone_id and m.project_id = new.project_id
)
begin
  select raise(abort, 'milestone.project-mismatch');
end;
create trigger issues_milestone_project_update
before update of project_id, milestone_id on issues
when new.milestone_id is not null and not exists (
  select 1 from project_milestones m
  where m.milestone_id = new.milestone_id and m.project_id = new.project_id
)
begin
  select raise(abort, 'milestone.project-mismatch');
end;
insert into occurrences select * from occurrences_remote_cache_stage;
insert into provenance select * from provenance_remote_cache_stage;
insert into relations select * from relations_remote_cache_stage;
insert into issue_transitions select * from issue_transitions_remote_cache_stage;
insert into issue_project_moves select * from issue_project_moves_remote_cache_stage;
insert into issue_sync_state select * from issue_sync_state_remote_cache_stage;
drop table occurrences_remote_cache_stage;
drop table provenance_remote_cache_stage;
drop table relations_remote_cache_stage;
drop table issue_transitions_remote_cache_stage;
drop table issue_project_moves_remote_cache_stage;
drop table issue_sync_state_remote_cache_stage;
`;

const COLLABORATION_REMOTE_SCHEMA: Migration = {
  version: 2,
  name: "collaboration-remote-cache",
  sql: `${COLLABORATION_META_V2_SQL}\n${COLLABORATION_ISSUES_V2_STAGE_SQL}\n${COLLABORATION_ISSUES_V2_RESTORE_SQL}`,
};

const COLLABORATION_OUTBOX_V3_SQL = `
create table remote_outbox(
  operation_id text not null primary key,
  generation integer not null check (typeof(generation) = 'integer' and generation > 0),
  project_key text not null,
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
  foreign key (generation, project_key) references remote_bindings(generation, project_key)
);
create index remote_outbox_pending on remote_outbox(generation, project_key, state, created_at, operation_id);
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
`;

const COLLABORATION_OUTBOX_SCHEMA: Migration = {
  version: 3,
  name: "collaboration-remote-outbox",
  sql: COLLABORATION_OUTBOX_V3_SQL,
};

const COLLABORATION_MOVE_V4_SQL = `
create table relations_cross_authority_stage(
  from_issue text not null references issues(id),
  relation text not null check (relation in ('related','blocks','duplicate-of','superseded-by')),
  to_issue text references issues(id),
  to_ref text,
  primary key (from_issue, relation, to_issue),
  check ((to_issue is null) <> (to_ref is null)),
  check (from_issue is not to_issue),
  check (relation != 'related' or to_issue is null or from_issue < to_issue)
);
insert into relations_cross_authority_stage(from_issue, relation, to_issue)
  select from_issue, relation, to_issue from relations;
drop table relations;
alter table relations_cross_authority_stage rename to relations;
create unique index relations_to_ref on relations(from_issue, relation, to_ref) where to_ref is not null;
create table issue_moves(
  operation_id text not null primary key,
  role text not null check (role in ('source','destination')),
  request_hash text not null,
  issue_ref text not null,
  source_issue_id text,
  destination_issue_id text,
  source_authority text not null,
  destination_authority text not null,
  destination_project text not null,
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
  updated_at text not null
);
create index issue_moves_record on issue_moves(role, issue_ref, phase);
create unique index issue_moves_blocking on issue_moves(issue_ref)
  where role = 'source' and phase in (${BLOCKING_MOVE_PHASES_SQL});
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
-- note: the publisher's own edge rewrite is the one admitted exception: its row committed
-- 'published' in this same transaction before the rewrite, which the 'published' probe sees.
and not exists (
  select 1 from issue_moves p
  where p.role = 'source' and p.phase = 'published' and p.source_issue_id = old.to_issue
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

-- invariant: A publication delete must not strip a frozen record's links early: the relation rows
-- are the copy the destination admitted, and only the ledger's terminal phase may remove them.
-- The publication's own delete of its OUTGOING edges is the one admitted exception, visible the
-- same way: the row committed 'published' in this same transaction before the children go.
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
`;

const COLLABORATION_MOVE_SCHEMA: Migration = {
  version: 4,
  name: "collaboration-cross-authority",
  sql: COLLABORATION_MOVE_V4_SQL,
};

const COLLABORATION_MOVE_ROUTE_SQL = `
alter table issue_moves add column route text not null default 'local-local'
  check (route in ('local-local', 'local-remote', 'remote-local', 'remote-unknown'));
update issue_moves set route = case
  when issue_moves.role = 'source' then
    case when (select mode from collaboration_meta where id = 1) = 'remote' then 'remote-unknown' else 'local-remote' end
  else
    case when (select mode from collaboration_meta where id = 1) = 'remote' then 'local-remote' else 'remote-local' end
end;
`;

const COLLABORATION_MOVE_ROUTE_SCHEMA: Migration = {
  version: 5,
  name: "collaboration-move-route",
  sql: COLLABORATION_MOVE_ROUTE_SQL,
};

const COLLABORATION_MILESTONE_EFFORT_V6_SQL = `
alter table project_milestones add column effort_sessions integer check (
  effort_sessions is null or
  (typeof(effort_sessions) = 'integer' and effort_sessions >= 1)
);
alter table project_milestones drop column target;
`;

const COLLABORATION_MILESTONE_EFFORT_SCHEMA: Migration = {
  version: 6,
  name: "collaboration-milestone-effort",
  sql: COLLABORATION_MILESTONE_EFFORT_V6_SQL,
};

/** see packages/engine/src/kernel/collaboration-store.ts - v7 `collaboration-roadmap-removal` - the roadmap domain leaves the lane. `project_roadmaps` is dropped and `catalog_entities` is rebuilt without `'roadmap'` in its `document_kind` CHECK, because SQLite cannot alter a CHECK in place. The rebuild copies every row; a `document_kind = 'roadmap'` row is reclassified to `other` and keeps its id, revision and registration - a catalog row is never deleted to satisfy an enum. `catalog_links` and `project_milestones` reference `catalog_entities`, and `issues` references `project_milestones`, so the rebuild uses the same FK-safe staging the v2 issue rebuild uses: the children are staged out, the parent rebuilt, the children restored, and `defer_foreign_keys` lets the grandchildren be proven at commit against the restored rows. */
/** see packages/engine/src/kernel/collaboration-store.ts - The table v7 retires. Every generation before it carried the lane's roadmap body. */
const COLLABORATION_ROADMAP_TABLE = "project_roadmaps";

const COLLABORATION_ROADMAP_REMOVAL_SQL = `
pragma defer_foreign_keys = ON;
drop table project_roadmaps;
create table catalog_links_roadmap_stage as select * from catalog_links;
create table project_milestones_roadmap_stage as select * from project_milestones;
delete from catalog_links;
delete from project_milestones;
create table catalog_entities_roadmap_stage(
  kind text not null check (kind in ('project','iteration','plan','document')),
  id text not null,
  title text not null,
  description text,
  root_kind text not null check (root_kind in ('repository','harness','plans','iterations','specs','knowledge','projects')),
  relative_path text not null,
  document_kind text check (document_kind in ('spec','knowledge','guide','compass','plan','review','other')),
  lifecycle text not null default 'active' check (lifecycle in ('active','archived','superseded')),
  revision integer not null default 1 check (revision > 0),
  registered_at text not null,
  updated_at text not null,
  source_hash text,
  primary key (kind, id),
  check (document_kind is null or kind = 'document')
);
insert into catalog_entities_roadmap_stage(
  kind, id, title, description, root_kind, relative_path, document_kind, lifecycle, revision, registered_at,
  updated_at, source_hash
)
select kind, id, title, description, root_kind, relative_path,
       case when document_kind = 'roadmap' then 'other' else document_kind end,
       lifecycle, revision, registered_at, updated_at, source_hash
from catalog_entities;
drop table catalog_entities;
alter table catalog_entities_roadmap_stage rename to catalog_entities;
create unique index catalog_entities_location on catalog_entities(kind, root_kind, relative_path);
create index catalog_entities_document_kind on catalog_entities(document_kind) where document_kind is not null;
insert into catalog_links select * from catalog_links_roadmap_stage;
insert into project_milestones select * from project_milestones_roadmap_stage;
drop table catalog_links_roadmap_stage;
drop table project_milestones_roadmap_stage;
`;

const COLLABORATION_ROADMAP_REMOVAL_SCHEMA: Migration = {
  version: 7,
  name: "collaboration-roadmap-removal",
  sql: COLLABORATION_ROADMAP_REMOVAL_SQL,
};

const COLLABORATION_CATALOG_HOME_V8_SQL = `
pragma defer_foreign_keys = ON;
create table projects(
  project_id text not null primary key,
  title text not null,
  description text,
  relative_path text not null,
  lifecycle text not null default 'active' check (lifecycle in ('active','archived','superseded')),
  revision integer not null default 1 check (revision > 0),
  registered_at text not null,
  updated_at text not null,
  source_hash text
);
insert into projects(project_id, title, description, relative_path, lifecycle, revision, registered_at, updated_at, source_hash)
select id, title, description, relative_path, lifecycle, revision, registered_at, updated_at, source_hash
from catalog_entities where kind = 'project';
create table project_milestones_catalog_home_stage as select * from project_milestones;
delete from project_milestones;
drop table project_milestones;
create table project_milestones(
  milestone_id text primary key not null,
  project_id text not null,
  project_kind text not null default 'project' check (project_kind = 'project'),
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
  updated_at text not null,
  foreign key (project_id) references projects(project_id)
);
insert into project_milestones(
  milestone_id, project_id, project_kind, name, effort_sessions, status, ordinal, revision, created_at, updated_at
)
select milestone_id, project_id, project_kind, name, effort_sessions, status, ordinal, revision, created_at, updated_at
from project_milestones_catalog_home_stage;
drop table project_milestones_catalog_home_stage;
create index project_milestones_order
  on project_milestones(project_id, ordinal, milestone_id);
create trigger project_milestones_identity_immutable
before update of milestone_id, project_id on project_milestones
when new.milestone_id != old.milestone_id or new.project_id != old.project_id
begin
  select raise(abort, 'milestone.identity-immutable');
end;
create table project_bindings_catalog_home_stage as select * from project_bindings;
delete from project_bindings;
drop table project_bindings;
create table project_bindings(
  project_id text not null primary key,
  provider text not null,
  workspace text not null,
  team text not null,
  remote_project text not null,
  revision integer not null,
  updated_at text not null,
  foreign key (project_id) references projects(project_id)
);
create unique index project_bindings_remote on project_bindings(provider, workspace, remote_project);
insert into project_bindings select * from project_bindings_catalog_home_stage;
drop table project_bindings_catalog_home_stage;
drop table catalog_links;
drop table catalog_operations;
drop table catalog_entities;
create table collaboration_meta_catalog_home_stage(
  id integer primary key check (id = 1),
  repository_key text not null,
  mode text not null check (mode in ('local','mirror','remote')),
  store_id text not null,
  authority_state text not null check (authority_state in ('staged','active')),
  authority_epoch integer not null check (authority_epoch > 0),
  revision integer not null check (revision >= 0),
  created_at text not null,
  activated_at text
);
insert into collaboration_meta_catalog_home_stage(
  id, repository_key, mode, store_id, authority_state, authority_epoch, revision, created_at, activated_at
)
select id, repository_key, mode, store_id, authority_state, authority_epoch, revision, created_at, activated_at
from collaboration_meta;
drop table collaboration_meta;
alter table collaboration_meta_catalog_home_stage rename to collaboration_meta;
`;

const COLLABORATION_CATALOG_HOME_SCHEMA: Migration = {
  version: 8,
  name: "collaboration-catalog-home",
  sql: COLLABORATION_CATALOG_HOME_V8_SQL,
};

const COLLABORATION_BATCH_STATE_V10_SQL = `
alter table remote_outbox_batches add column state text not null default 'admitted'
  check (state in ('admitted','superseded'));
`;

const COLLABORATION_BATCH_STATE_SCHEMA: Migration = {
  version: 10,
  name: "collaboration-batch-state",
  sql: COLLABORATION_BATCH_STATE_V10_SQL,
};

const COLLABORATION_REMOTE_BATCH_V9_SQL = `
create table remote_outbox_batches(
  batch_id text not null primary key,
  attempt_id text not null unique,
  kind text not null check (kind in ('migration')),
  generation integer not null,
  project_key text not null,
  origin_json text not null,
  observation_revision integer not null,
  as_of text not null,
  item_count integer not null check (item_count > 0),
  from_index integer not null check (from_index >= 0),
  admitted_at text not null,
  foreign key (generation, project_key) references remote_bindings(generation, project_key)
);
create index remote_outbox_batches_binding on remote_outbox_batches(generation, project_key, admitted_at);
alter table remote_outbox add column batch_id text references remote_outbox_batches(batch_id);
create index remote_outbox_batch on remote_outbox(batch_id, operation_id);
alter table remote_outbox add column migration_key text;
create index remote_outbox_migration_key on remote_outbox(project_key, migration_key) where migration_key is not null;
`;

const COLLABORATION_REMOTE_BATCH_SCHEMA: Migration = {
  version: 9,
  name: "collaboration-remote-batch",
  sql: COLLABORATION_REMOTE_BATCH_V9_SQL,
};

/**
 * see packages/engine/src/kernel/collaboration-store.ts - The catalog leaves the lane's ledgers. The v8
 * rebuild dropped the catalog tables and the lane's counter, but the effect ledger and the
 * publication ledger kept a catalog revision that no writer can supply any more. Both are
 * rebuilt without it; their rows, phases and revisions cross unchanged. Every retained
 * observation is invalidated in the same cut: a pre-cutover snapshot carries the catalog's
 * project document, so no observation written before this version satisfies the current
 * contract, and only a fresh re-observe may serve one as current.
 */
const COLLABORATION_CATALOG_FREE_V11_SQL = `
create table collaboration_operations_catalog_free_stage(
  key_space text not null check (key_space in ('standalone','composite')),
  operation_id text not null,
  execution_store_id text,
  execution_epoch integer,
  request_hash text not null,
  result_json text not null,
  collaboration_revision integer,
  committed_at text not null,
  check (
    (key_space = 'standalone' and execution_store_id is null and execution_epoch is null
      and collaboration_revision is null)
    or (key_space = 'composite' and execution_store_id is not null and execution_epoch is not null
      and collaboration_revision is not null)
  )
);
insert into collaboration_operations_catalog_free_stage(
  key_space, operation_id, execution_store_id, execution_epoch, request_hash, result_json, collaboration_revision,
  committed_at
)
select key_space, operation_id, execution_store_id, execution_epoch, request_hash, result_json, collaboration_revision,
       committed_at
from collaboration_operations;
drop table collaboration_operations;
alter table collaboration_operations_catalog_free_stage rename to collaboration_operations;
create unique index collaboration_operations_standalone
  on collaboration_operations(operation_id) where key_space = 'standalone';
create unique index collaboration_operations_composite
  on collaboration_operations(execution_store_id, execution_epoch, operation_id) where key_space = 'composite';
create table cutover_publications_catalog_free_stage(
  manifest_id text primary key,
  phase text not null check (phase in ('verified','source-fenced','active')),
  source_store_id text not null,
  source_epoch integer not null,
  source_schema_version integer not null,
  source_revision integer not null,
  manifest_digest text not null,
  target_store_id text not null,
  target_epoch integer not null,
  verified_at text not null,
  fenced_at text,
  activated_at text
);
insert into cutover_publications_catalog_free_stage(
  manifest_id, phase, source_store_id, source_epoch, source_schema_version, source_revision, manifest_digest,
  target_store_id, target_epoch, verified_at, fenced_at, activated_at
)
select manifest_id, phase, source_store_id, source_epoch, source_schema_version, source_revision, manifest_digest,
       target_store_id, target_epoch, verified_at, fenced_at, activated_at
from cutover_publications;
drop table cutover_publications;
alter table cutover_publications_catalog_free_stage rename to cutover_publications;
update remote_observations
  set revision = revision + 1, as_of = null, completeness = 'unavailable',
      code = 'remote.reobserve-required', snapshot_json = null
  where snapshot_json is not null;
`;

const COLLABORATION_CATALOG_FREE_SCHEMA: Migration = {
  version: 11,
  name: "collaboration-catalog-free",
  sql: COLLABORATION_CATALOG_FREE_V11_SQL,
};

const COLLABORATION_REPOSITORY_SCOPE_SCHEMA: Migration = {
  version: COLLABORATION_REPOSITORY_SCOPE_VERSION,
  name: COLLABORATION_REPOSITORY_SCOPE_NAME,
  sql: COLLABORATION_REPOSITORY_SCOPE_SQL,
};

const COLLABORATION_GITHUB_PROVIDER_SCHEMA: Migration = {
  version: COLLABORATION_GITHUB_PROVIDER_VERSION,
  name: COLLABORATION_GITHUB_PROVIDER_NAME,
  sql: COLLABORATION_GITHUB_PROVIDER_SQL,
};

const COLLABORATION_LIGHTWEIGHT_SCHEMA: Migration = {
  version: COLLABORATION_LIGHTWEIGHT_VERSION,
  name: COLLABORATION_LIGHTWEIGHT_NAME,
  sql: COLLABORATION_LIGHTWEIGHT_SQL,
};

/** note: The lane's ordered migrations: v1 is immutable; v2 through v14 (the lightweight remote clean cut) are appended. */
export const COLLABORATION_MIGRATIONS: readonly Migration[] = [
  COLLABORATION_SCHEMA,
  COLLABORATION_REMOTE_SCHEMA,
  COLLABORATION_OUTBOX_SCHEMA,
  COLLABORATION_MOVE_SCHEMA,
  COLLABORATION_MOVE_ROUTE_SCHEMA,
  COLLABORATION_MILESTONE_EFFORT_SCHEMA,
  COLLABORATION_ROADMAP_REMOVAL_SCHEMA,
  COLLABORATION_CATALOG_HOME_SCHEMA,
  COLLABORATION_REMOTE_BATCH_SCHEMA,
  COLLABORATION_BATCH_STATE_SCHEMA,
  COLLABORATION_CATALOG_FREE_SCHEMA,
  COLLABORATION_REPOSITORY_SCOPE_SCHEMA,
  COLLABORATION_GITHUB_PROVIDER_SCHEMA,
  COLLABORATION_LIGHTWEIGHT_SCHEMA,
];

const COLLABORATION_REMOTE_TABLES: readonly string[] = [
  "remote_bindings",
  "remote_issue_identities",
  "remote_observations",
];

const COLLABORATION_OUTBOX_TABLES: readonly string[] = [
  "remote_outbox",
  "remote_outbox_receipts",
  "remote_outbox_batches",
];

function applyRemoteCacheSchema(db: StoreDb): number {
  db.exec(COLLABORATION_META_V2_SQL);
  db.exec(COLLABORATION_ISSUES_V2_STAGE_SQL);
  const columns = ISSUE_COLUMN_LIST.split(", ");
  const rows = db.prepare(`select ${ISSUE_COLUMN_LIST} from issues`).all() as Array<Record<string, unknown>>;
  const insert = db.prepare(
    `insert into issues_remote_cache(${ISSUE_COLUMN_LIST}, issue_ref) values (${[...columns, "issue_ref"].map(() => "?").join(", ")})`,
  );
  for (const row of rows) insert.run(...columns.map((column) => row[column]), mintIssueRef());
  db.exec(COLLABORATION_ISSUES_V2_RESTORE_SQL);
  return rows.length;
}

const COLLABORATION_V7_TABLES: readonly string[] = [
  "catalog_entities",
  "catalog_links",
  "catalog_operations",
  "collaboration_meta",
  "collaboration_operations",
  "cutover_publications",
  "issue_counter",
  "issue_moves",
  "issue_project_moves",
  "issue_sync_state",
  "issue_transitions",
  "issues",
  "occurrences",
  "project_bindings",
  "project_milestones",
  "provenance",
  "relations",
  "remote_bindings",
  "remote_issue_identities",
  "remote_observations",
  "remote_outbox",
  "remote_outbox_receipts",
  "schema_version",
  "sync_cursor",
  "sync_runs",
];

const COLLABORATION_CATALOG_TABLES: readonly string[] = ["catalog_entities", "catalog_links", "catalog_operations"];

const COLLABORATION_V8_TABLES: readonly string[] = [
  ...COLLABORATION_V7_TABLES.filter((table) => !COLLABORATION_CATALOG_TABLES.includes(table)),
  "projects",
];

const COLLABORATION_V11_TABLES: readonly string[] = [...COLLABORATION_V8_TABLES, "remote_outbox_batches"];

const COLLABORATION_DROPPED_TABLES: readonly string[] = [
  "projects",
  "project_bindings",
  "project_milestones",
  "issue_project_moves",
];

const COLLABORATION_RETIRED_TABLES: readonly string[] = [
  "remote_outbox",
  "remote_outbox_receipts",
  "remote_outbox_batches",
  "sync_cursor",
  "sync_runs",
];

// see packages/engine/src/kernel/collaboration-v14.ts — exact v13 inventory before the v14 clean cut retired the remote outbox and sync tables.
const COLLABORATION_V13_TABLES: readonly string[] = [
  ...COLLABORATION_V11_TABLES.filter((table) => !COLLABORATION_DROPPED_TABLES.includes(table)),
  "repository_binding",
  "milestones",
];

const COLLABORATION_TABLES: readonly string[] = COLLABORATION_V13_TABLES.filter(
  (table) => !COLLABORATION_RETIRED_TABLES.includes(table),
);

/**
 * The exact v1 inventory, unchanged: the shape a v1 upgrade proves, a v1 lane
 * holds and a v1 backup image declares.
 */
export const COLLABORATION_V1_COLUMNS: Readonly<Record<string, readonly string[]>> = {
  catalog_entities: [
    "kind", "id", "title", "description", "root_kind", "relative_path", "document_kind", "lifecycle", "revision",
    "registered_at", "updated_at", "source_hash",
  ],
  catalog_links: ["from_kind", "from_id", "relation", "to_kind", "to_id", "ordinal"],
  catalog_operations: [
    "operation_id", "request_hash", "phase", "catalog_delta_json", "before_versions_json", "after_versions_json",
    "result_json", "created_at", "updated_at",
  ],
  collaboration_meta: [
    "id", "repository_key", "mode", "store_id", "authority_state", "authority_epoch", "revision", "catalog_revision",
    "created_at", "activated_at",
  ],
  collaboration_operations: [
    "key_space", "operation_id", "execution_store_id", "execution_epoch", "request_hash", "result_json",
    "collaboration_revision", "catalog_revision", "committed_at",
  ],
  cutover_publications: [
    "manifest_id", "phase", "source_store_id", "source_epoch", "source_schema_version", "source_revision",
    "source_catalog_revision", "manifest_digest", "target_store_id", "target_epoch", "verified_at", "fenced_at",
    "activated_at",
  ],
  issue_counter: ["id", "next_value"],
  issue_project_moves: [
    "id", "issue_id", "from_project_id", "to_project_id", "actor", "reason", "occurred_at", "recorded_at",
    "issue_revision",
  ],
  issue_sync_state: [
    "binding_id", "direction", "local_id", "external_id", "item_state", "last_remote_updated_at", "last_error",
    "last_skip_reason", "revision", "updated_at", "pending_target", "last_request_hash", "last_kind_label",
  ],
  issue_transitions: [
    "id", "issue_id", "from_disposition", "to_disposition", "actor", "occurred_at", "recorded_at", "reason",
    "evidence_json", "imported", "issue_revision",
  ],
  issues: [
    "id", "project_id", "title", "kind", "severity", "disposition", "impact", "acceptance", "owner", "registered_at",
    "closed_at", "closure_note", "created_at", "updated_at", "revision", "provider", "external_id", "url",
    "identity_key", "milestone_id",
  ],
  occurrences: [
    "id", "issue_id", "occurrence_key", "source_kind", "source_identity", "root_cause_key", "acceptance_key",
    "location", "observed_behavior", "evidence_json", "discovered_at", "recorded_at", "imported",
  ],
  project_bindings: ["project_id", "provider", "workspace", "team", "remote_project", "revision", "updated_at"],
  project_milestones: [
    "milestone_id", "project_id", "project_kind", "name", "target", "status", "ordinal", "revision", "created_at",
    "updated_at",
  ],
  project_roadmaps: ["project_id", "project_kind", "content_markdown", "content_hash", "revision", "updated_at"],
  provenance: [
    "id", "issue_id", "kind", "target", "source_hash", "legacy_project", "legacy_bucket", "legacy_entry_id",
    "legacy_json", "imported_at", "origin",
  ],
  relations: ["from_issue", "relation", "to_issue"],
  schema_version: ["version", "name", "checksum", "applied_at"],
  sync_cursor: ["binding_id", "direction", "cursor", "updated_at"],
  sync_runs: ["binding_id", "direction", "run_id", "holder_pid", "holder_host", "started_at", "reason"],
};

/**
 * The columns the cutover COPIES from a combined source store, in the CURRENT
 * source's shape: that source predates `issues.issue_ref`, so the copy mints
 * the reference on the target side instead of reading it. Admission uses the
 * current inventory below.
 */
export const COLLABORATION_COLUMNS: Readonly<Record<string, readonly string[]>> = {
  ...COLLABORATION_V1_COLUMNS,
  project_milestones: [
    "milestone_id", "project_id", "project_kind", "name", "effort_sessions", "status", "ordinal", "revision",
    "created_at", "updated_at",
  ],
  projects: [
    "project_id", "title", "description", "relative_path", "lifecycle", "revision", "registered_at", "updated_at",
    "source_hash",
  ],
};

const COLLABORATION_V2_COLUMNS: Readonly<Record<string, readonly string[]>> = {
  ...COLLABORATION_V1_COLUMNS,
  issues: [...COLLABORATION_V1_COLUMNS.issues!, "issue_ref"],
  remote_bindings: [
    "generation", "project_key", "selector_commit", "provider", "workspace_id", "team_id", "provider_project_id",
    "journal_issue_id", "writer_id", "verified_at", "verification_json",
  ],
  remote_issue_identities: ["generation", "project_key", "provider_issue_id", "issue_ref"],
  remote_observations: [
    "generation", "project_key", "revision", "as_of", "completeness", "code", "snapshot_json", "received_at",
  ],
};

const COLLABORATION_OUTBOX_COLUMNS: Readonly<Record<string, readonly string[]>> = {
  remote_outbox: [
    "operation_id", "generation", "project_key", "request_hash", "request_json", "execution_key_json", "state",
    "attempt_id", "created_at", "updated_at", "abandon_reason", "resolves", "resolved_by",
  ],
  remote_outbox_receipts: ["operation_id", "receipt_hash", "source", "outcome", "evidence_json", "recorded_at"],
};

const COLLABORATION_MOVE_COLUMNS: Readonly<Record<string, readonly string[]>> = {
  relations: ["from_issue", "relation", "to_issue", "to_ref"],
  issue_moves: [
    "operation_id", "role", "request_hash", "issue_ref", "source_issue_id", "destination_issue_id", "source_authority",
    "destination_authority", "destination_project", "actor", "reason", "phase", "payload_json", "payload_digest",
    "staged_counts", "source_store_id", "source_epoch", "removed_sync_rows", "created_at", "updated_at",
  ],
};

const COLLABORATION_ROUTE_COLUMNS: Readonly<Record<string, readonly string[]>> = {
  issue_moves: [...COLLABORATION_MOVE_COLUMNS.issue_moves!, "route"],
};

const COLLABORATION_V3_COLUMNS: Readonly<Record<string, readonly string[]>> = {
  ...COLLABORATION_V2_COLUMNS,
  ...COLLABORATION_OUTBOX_COLUMNS,
};

const COLLABORATION_V4_COLUMNS: Readonly<Record<string, readonly string[]>> = {
  ...COLLABORATION_V3_COLUMNS,
  ...COLLABORATION_MOVE_COLUMNS,
};

const COLLABORATION_V5_ROUTE_COLUMNS: Readonly<Record<string, readonly string[]>> = {
  ...COLLABORATION_V4_COLUMNS,
  ...COLLABORATION_ROUTE_COLUMNS,
};

/** see packages/engine/src/kernel/collaboration-store.ts - The v6 inventory: the v5 generation plus the effort column, and the roadmap table the lane still carried before v7. A lane at v6 proves this shape before the v7 DDL. */
const COLLABORATION_V6_COLUMNS: Readonly<Record<string, readonly string[]>> = {
  ...COLLABORATION_V5_ROUTE_COLUMNS,
  project_milestones: [
    "milestone_id", "project_id", "project_kind", "name", "effort_sessions", "status", "ordinal", "revision",
    "created_at", "updated_at",
  ],
  project_roadmaps: ["project_id", "project_kind", "content_markdown", "content_hash", "revision", "updated_at"],
};

const COLLABORATION_V7_COLUMNS: Readonly<Record<string, readonly string[]>> = Object.fromEntries(
  Object.entries(COLLABORATION_V6_COLUMNS).filter(([table]) => table !== COLLABORATION_ROADMAP_TABLE),
);

const COLLABORATION_V8_COLUMNS: Readonly<Record<string, readonly string[]>> = {
  ...Object.fromEntries(Object.entries(COLLABORATION_V7_COLUMNS).filter(([table]) => !COLLABORATION_CATALOG_TABLES.includes(table))),
  collaboration_meta: [
    "id", "repository_key", "mode", "store_id", "authority_state", "authority_epoch", "revision", "created_at",
    "activated_at",
  ],
  projects: [
    "project_id", "title", "description", "relative_path", "lifecycle", "revision", "registered_at", "updated_at",
    "source_hash",
  ],
};

/** see packages/engine/src/kernel/collaboration-store.ts - The v9 inventory: v8 with the batch tables, before v10 adds their state column. A lane at v9 proves this shape before the v10 DDL. */
const COLLABORATION_V9_COLUMNS: Readonly<Record<string, readonly string[]>> = {
  ...COLLABORATION_V8_COLUMNS,
  remote_outbox: [...COLLABORATION_V8_COLUMNS.remote_outbox!, "batch_id", "migration_key"],
  remote_outbox_batches: [
    "batch_id", "attempt_id", "kind", "generation", "project_key", "origin_json", "observation_revision", "as_of",
    "item_count", "from_index", "admitted_at",
  ],
};

const COLLABORATION_V10_COLUMNS: Readonly<Record<string, readonly string[]>> = {
  ...COLLABORATION_V9_COLUMNS,
  remote_outbox_batches: [...COLLABORATION_V9_COLUMNS.remote_outbox_batches!, "state"],
};

/** The v11 inventory: v10 with the two catalog revisions gone from the effect and publication ledgers. */
export const COLLABORATION_V11_COLUMNS: Readonly<Record<string, readonly string[]>> = {
  ...COLLABORATION_V10_COLUMNS,
  collaboration_operations: COLLABORATION_V1_COLUMNS.collaboration_operations!.filter(
    (column) => column !== "catalog_revision",
  ),
  cutover_publications: COLLABORATION_V1_COLUMNS.cutover_publications!.filter(
    (column) => column !== "source_catalog_revision",
  ),
};

/** The v12 inventory: v11 without project tiers, with repository milestones and singleton remote tables. */
export const COLLABORATION_V12_COLUMNS: Readonly<Record<string, readonly string[]>> = {
  ...Object.fromEntries(
    Object.entries(COLLABORATION_V11_COLUMNS).filter(([table]) => !COLLABORATION_DROPPED_TABLES.includes(table)),
  ),
  issues: COLLABORATION_V11_COLUMNS.issues!.filter((column) => column !== "project_id"),
  milestones: [
    "milestone_id", "name", "effort_sessions", "status", "ordinal", "revision", "created_at", "updated_at",
  ],
  repository_binding: ["id", "provider", "workspace", "team", "remote_project", "revision", "updated_at"],
  remote_bindings: COLLABORATION_V11_COLUMNS.remote_bindings!.filter((column) => column !== "project_key"),
  remote_observations: COLLABORATION_V11_COLUMNS.remote_observations!.filter((column) => column !== "project_key"),
  remote_issue_identities: COLLABORATION_V11_COLUMNS.remote_issue_identities!.filter((column) => column !== "project_key"),
  remote_outbox: COLLABORATION_V11_COLUMNS.remote_outbox!.filter((column) => column !== "project_key"),
  remote_outbox_batches: COLLABORATION_V11_COLUMNS.remote_outbox_batches!.filter((column) => column !== "project_key"),
  issue_moves: COLLABORATION_V11_COLUMNS.issue_moves!.filter((column) => column !== "destination_project"),
};

/** The exact v13 inventory: v12 with explicit GitHub scope columns and `audience_policy` on `remote_bindings`. */
export const COLLABORATION_V13_COLUMNS: Readonly<Record<string, readonly string[]>> = {
  ...COLLABORATION_V12_COLUMNS,
  remote_bindings: [
    "generation", "selector_commit", "provider", "workspace_id", "team_id", "provider_project_id",
    "github_owner", "github_repo", "github_repository_id",
    "journal_issue_id", "writer_id", "audience_policy", "verified_at", "verification_json",
  ],
};

/** The current v14 inventory: v13 without the retired outbox/sync tables, journal/writer/digest/kind-label columns, with the provider-discriminated binding and milestone cache columns. */
export const COLLABORATION_CURRENT_COLUMNS: Readonly<Record<string, readonly string[]>> = {
  ...Object.fromEntries(
    Object.entries(COLLABORATION_V13_COLUMNS).filter(([table]) => !COLLABORATION_RETIRED_TABLES.includes(table)),
  ),
  issue_moves: COLLABORATION_V13_COLUMNS.issue_moves!.filter((column) => column !== "payload_digest"),
  issue_sync_state: COLLABORATION_V13_COLUMNS.issue_sync_state!.filter((column) => column !== "last_kind_label"),
  milestones: [...COLLABORATION_V13_COLUMNS.milestones!, "provider", "external_id", "url"],
  repository_binding: [
    "id", "provider", "workspace_id", "team_id", "project_id", "owner", "repo", "repository_id",
    "audience_policy", "revision", "updated_at",
  ],
  remote_bindings: COLLABORATION_V13_COLUMNS.remote_bindings!.filter(
    (column) => column !== "journal_issue_id" && column !== "writer_id",
  ),
};

type ForeignKeyLayout = readonly (readonly [column: string, table: string, target: string])[];
type UniqueIndexLayout = Readonly<{ columns: readonly string[]; where: string | null }>;

type KeyLayout = Readonly<{
  table: string;
  notNull: readonly string[];
  primaryKey?: readonly string[];
  foreignKeys: readonly ForeignKeyLayout[];
  uniqueIndexes: readonly UniqueIndexLayout[];
  checks: readonly string[];
}>;

const COLLABORATION_KEY_LAYOUT_V2: readonly KeyLayout[] = [
  {
    table: "collaboration_meta",
    notNull: [],
    foreignKeys: [],
    uniqueIndexes: [],
    checks: ["check (mode in ('local','mirror','remote'))"],
  },
  {
    table: "issues",
    notNull: ["issue_ref"],
    foreignKeys: [[["milestone_id", "project_milestones", "milestone_id"]]],
    uniqueIndexes: [{ columns: ["issue_ref"], where: null }],
    checks: [],
  },
  {
    table: "remote_bindings",
    notNull: [
      "generation", "project_key", "selector_commit", "provider", "workspace_id", "team_id", "provider_project_id",
      "journal_issue_id", "verified_at", "verification_json",
    ],
    primaryKey: ["generation", "project_key"],
    foreignKeys: [],
    uniqueIndexes: [{ columns: ["generation", "provider", "workspace_id", "provider_project_id"], where: null }],
    checks: ["check (typeof(generation) = 'integer' and generation > 0)", "check (provider = 'linear')"],
  },
  {
    table: "remote_observations",
    notNull: ["generation", "project_key", "revision", "completeness", "received_at"],
    primaryKey: ["generation", "project_key"],
    foreignKeys: [
      [
        ["generation", "remote_bindings", "generation"],
        ["project_key", "remote_bindings", "project_key"],
      ],
    ],
    uniqueIndexes: [],
    checks: [
      "check (revision >= 0)",
      "check (completeness in ('complete','partial','unavailable'))",
      "check ( (completeness = 'unavailable' and snapshot_json is null and as_of is null) or " +
        "(completeness in ('complete','partial') and snapshot_json is not null and as_of is not null) )",
    ],
  },
  {
    table: "remote_issue_identities",
    notNull: ["generation", "project_key", "provider_issue_id"],
    primaryKey: ["generation", "project_key", "provider_issue_id"],
    foreignKeys: [
      [
        ["generation", "remote_observations", "generation"],
        ["project_key", "remote_observations", "project_key"],
      ],
    ],
    uniqueIndexes: [
      { columns: ["generation", "issue_ref"], where: "where issue_ref is not null" },
      { columns: ["generation", "provider_issue_id"], where: null },
    ],
    checks: [],
  },
];

const COLLABORATION_KEY_LAYOUT_OUTBOX: readonly KeyLayout[] = [
  {
    table: "remote_outbox",
    notNull: [
      "operation_id", "generation", "project_key", "request_hash", "request_json", "state", "created_at", "updated_at",
    ],
    primaryKey: ["operation_id"],
    foreignKeys: [
      [
        ["generation", "remote_bindings", "generation"],
        ["project_key", "remote_bindings", "project_key"],
      ],
      [["resolved_by", "remote_outbox", "operation_id"]],
      [["resolves", "remote_outbox", "operation_id"]],
    ],
    uniqueIndexes: [{ columns: ["attempt_id"], where: null }],
    checks: [
      "check (typeof(generation) = 'integer' and generation > 0)",
      "check (state in ('enqueued','unconfirmed','confirmed','conflict','abandoned'))",
    ],
  },
  {
    table: "remote_outbox_receipts",
    notNull: ["operation_id", "receipt_hash", "source", "outcome", "evidence_json", "recorded_at"],
    primaryKey: ["operation_id", "receipt_hash"],
    foreignKeys: [[["operation_id", "remote_outbox", "operation_id"]]],
    uniqueIndexes: [],
    checks: [
      "check (source in ('receipt','reconcile'))",
      "check (outcome in ('confirmed','unconfirmed','conflict','not-sent'))",
    ],
  },
];

const COLLABORATION_KEY_LAYOUT: readonly KeyLayout[] = [
  ...COLLABORATION_KEY_LAYOUT_V2,
  ...COLLABORATION_KEY_LAYOUT_OUTBOX,
];

const COLLABORATION_KEY_LAYOUT_MOVE: readonly KeyLayout[] = [
  {
    table: "relations",
    notNull: ["from_issue", "relation"],
    primaryKey: ["from_issue", "relation", "to_issue"],
    foreignKeys: [
      [["from_issue", "issues", "id"]],
      [["to_issue", "issues", "id"]],
    ],
    uniqueIndexes: [
      { columns: ["from_issue", "relation", "to_ref"], where: "where to_ref is not null" },
    ],
    checks: ["check ((to_issue is null) <> (to_ref is null))"],
  },
  {
    table: "issue_moves",
    notNull: [
      "operation_id", "role", "request_hash", "issue_ref", "source_authority", "destination_authority",
      "destination_project", "actor", "reason", "phase", "payload_json", "payload_digest", "staged_counts",
      "source_store_id", "source_epoch", "removed_sync_rows", "created_at", "updated_at",
    ],
    primaryKey: ["operation_id"],
    foreignKeys: [],
    uniqueIndexes: [
      {
        columns: ["issue_ref"],
        where: `where role = 'source' and phase in (${BLOCKING_MOVE_PHASES_SQL})`,
      },
    ],
    checks: [
      "check (role in ('source','destination'))",
      "check (phase in ('staged','verified','switched','published','discarded'))",
    ],
  },
];

const COLLABORATION_KEY_LAYOUT_ROUTE: readonly KeyLayout[] = [
  COLLABORATION_KEY_LAYOUT_MOVE[0]!,
  {
    ...COLLABORATION_KEY_LAYOUT_MOVE[1]!,
    notNull: [...COLLABORATION_KEY_LAYOUT_MOVE[1]!.notNull, "route"],
    checks: [
      ...COLLABORATION_KEY_LAYOUT_MOVE[1]!.checks,
      "check (route in ('local-local', 'local-remote', 'remote-local', 'remote-unknown'))",
    ],
  },
];

const COLLABORATION_KEY_LAYOUT_CURRENT: readonly KeyLayout[] = [
  ...COLLABORATION_KEY_LAYOUT,
  ...COLLABORATION_KEY_LAYOUT_ROUTE,
];

const COLLABORATION_KEY_LAYOUT_PROJECTS: KeyLayout = {
  table: "projects",
  notNull: ["project_id", "title", "relative_path", "lifecycle", "revision", "registered_at", "updated_at"],
  primaryKey: ["project_id"],
  foreignKeys: [],
  uniqueIndexes: [],
  checks: ["check (lifecycle in ('active','archived','superseded'))", "check (revision > 0)"],
};

const COLLABORATION_KEY_LAYOUT_PROJECT_BINDINGS: KeyLayout = {
  table: "project_bindings",
  notNull: ["project_id", "provider", "workspace", "team", "remote_project", "revision", "updated_at"],
  primaryKey: ["project_id"],
  foreignKeys: [[["project_id", "projects", "project_id"]]],
  uniqueIndexes: [{ columns: ["provider", "workspace", "remote_project"], where: null }],
  checks: [],
};

const COLLABORATION_KEY_LAYOUT_CATALOG_HOME: readonly KeyLayout[] = [
  ...COLLABORATION_KEY_LAYOUT_CURRENT,
  COLLABORATION_KEY_LAYOUT_PROJECTS,
  COLLABORATION_KEY_LAYOUT_PROJECT_BINDINGS,
];

const COLLABORATION_KEY_LAYOUT_REPOSITORY_SCOPE: readonly KeyLayout[] = [
  COLLABORATION_KEY_LAYOUT_V2[0]!,
  {
    table: "issues",
    notNull: ["issue_ref"],
    foreignKeys: [[["milestone_id", "milestones", "milestone_id"]]],
    uniqueIndexes: [{ columns: ["issue_ref"], where: null }],
    checks: [],
  },
  {
    table: "milestones",
    notNull: ["milestone_id", "name", "status", "ordinal", "revision", "created_at", "updated_at"],
    primaryKey: ["milestone_id"],
    foreignKeys: [],
    uniqueIndexes: [{ columns: ["ordinal"], where: null }, { columns: ["name"], where: null }],
    checks: [
      "check (length(trim(name)) > 0)",
      "check (status in ('planned','active','delivered','dropped'))",
      "check (typeof(ordinal) = 'integer' and ordinal >= 0)",
    ],
  },
  {
    table: "repository_binding",
    notNull: ["provider", "workspace", "team", "remote_project", "revision", "updated_at"],
    primaryKey: ["id"],
    foreignKeys: [],
    uniqueIndexes: [{ columns: ["provider", "workspace", "remote_project"], where: null }],
    checks: ["check (id = 1)", "check (provider = 'linear')", "check (revision > 0)"],
  },
  {
    table: "remote_bindings",
    notNull: [
      "generation", "selector_commit", "provider", "workspace_id", "team_id", "provider_project_id", "journal_issue_id",
      "verified_at", "verification_json",
    ],
    primaryKey: ["generation"],
    foreignKeys: [],
    uniqueIndexes: [{ columns: ["generation", "provider", "workspace_id", "provider_project_id"], where: null }],
    checks: ["check (typeof(generation) = 'integer' and generation > 0)", "check (provider = 'linear')"],
  },
  {
    table: "remote_observations",
    notNull: ["generation", "revision", "completeness", "received_at"],
    primaryKey: ["generation"],
    foreignKeys: [[["generation", "remote_bindings", "generation"]]],
    uniqueIndexes: [],
    checks: [
      "check (revision >= 0)",
      "check (completeness in ('complete','partial','unavailable'))",
      "check ( (completeness = 'unavailable' and snapshot_json is null and as_of is null) or " +
        "(completeness in ('complete','partial') and snapshot_json is not null and as_of is not null) )",
    ],
  },
  {
    table: "remote_issue_identities",
    notNull: ["generation", "provider_issue_id"],
    primaryKey: ["generation", "provider_issue_id"],
    foreignKeys: [[["generation", "remote_observations", "generation"]]],
    uniqueIndexes: [
      { columns: ["generation", "issue_ref"], where: "where issue_ref is not null" },
      { columns: ["generation", "provider_issue_id"], where: null },
    ],
    checks: [],
  },
  {
    table: "remote_outbox",
    notNull: ["operation_id", "generation", "request_hash", "request_json", "state", "created_at", "updated_at"],
    primaryKey: ["operation_id"],
    foreignKeys: [
      [["generation", "remote_bindings", "generation"]],
      [["resolved_by", "remote_outbox", "operation_id"]],
      [["resolves", "remote_outbox", "operation_id"]],
      [["batch_id", "remote_outbox_batches", "batch_id"]],
    ],
    uniqueIndexes: [{ columns: ["attempt_id"], where: null }],
    checks: [
      "check (typeof(generation) = 'integer' and generation > 0)",
      "check (state in ('enqueued','unconfirmed','confirmed','conflict','abandoned'))",
    ],
  },
  COLLABORATION_KEY_LAYOUT_OUTBOX[1]!,
  COLLABORATION_KEY_LAYOUT_MOVE[0]!,
  {
    ...COLLABORATION_KEY_LAYOUT_MOVE[1]!,
    notNull: [
      ...COLLABORATION_KEY_LAYOUT_MOVE[1]!.notNull.filter((column) => column !== "destination_project"),
      "route",
    ],
    checks: [
      ...COLLABORATION_KEY_LAYOUT_MOVE[1]!.checks,
      "check (route in ('local-remote','remote-local','remote-unknown'))",
    ],
  },
  {
    table: "remote_outbox_batches",
    notNull: [
      "batch_id", "attempt_id", "kind", "generation", "origin_json", "observation_revision", "as_of", "item_count",
      "from_index", "admitted_at",
    ],
    primaryKey: ["batch_id"],
    foreignKeys: [[["generation", "remote_bindings", "generation"]]],
    uniqueIndexes: [{ columns: ["attempt_id"], where: null }],
    checks: [
      "check (kind in ('migration'))",
      "check (item_count > 0)",
      "check (from_index >= 0)",
      "check (state in ('admitted','superseded'))",
    ],
  },
];

const COLLABORATION_KEY_LAYOUT_V13: readonly KeyLayout[] = COLLABORATION_KEY_LAYOUT_REPOSITORY_SCOPE.map(
  (layout) => {
    if (layout.table === "repository_binding") {
      return {
        ...layout,
        checks: ["check (id = 1)", "check (provider in ('linear', 'github'))", "check (revision > 0)"],
      };
    }
    if (layout.table === "remote_bindings") {
      return {
        ...layout,
        notNull: [
          "generation", "selector_commit", "provider", "journal_issue_id", "audience_policy", "verified_at",
          "verification_json",
        ],
        uniqueIndexes: [
          { columns: ["generation", "provider", "workspace_id", "provider_project_id"], where: "where provider = 'linear'" },
          { columns: ["generation", "provider", "github_repository_id"], where: "where provider = 'github'" },
        ],
        checks: [
          "check (typeof(generation) = 'integer' and generation > 0)",
          "check (provider in ('linear', 'github'))",
          "check (audience_policy in ('private-required', 'public-opt-in'))",
          REMOTE_BINDINGS_PROVIDER_COLUMNS_CHECK,
        ],
      };
    }
    return layout;
  },
);

const COLLABORATION_KEY_LAYOUT_V14: readonly KeyLayout[] = COLLABORATION_KEY_LAYOUT_V13
  .filter((layout) => !COLLABORATION_RETIRED_TABLES.includes(layout.table))
  .map((layout) => {
    if (layout.table === "repository_binding") {
      return {
        table: "repository_binding",
        notNull: ["provider", "audience_policy", "revision", "updated_at"],
        primaryKey: ["id"],
        foreignKeys: [],
        uniqueIndexes: [
          {
            columns: ["provider", "workspace_id", "team_id", "project_id", "owner", "repo", "repository_id"],
            where: null,
          },
        ],
        checks: [
          "check (id = 1)",
          "check (provider in ('linear', 'github'))",
          "check (audience_policy in ('private-required', 'public-opt-in'))",
          "check (revision > 0)",
          REPOSITORY_BINDING_PROVIDER_COLUMNS_CHECK,
        ],
      };
    }
    if (layout.table === "remote_bindings") {
      return {
        ...layout,
        notNull: ["generation", "selector_commit", "provider", "audience_policy", "verified_at", "verification_json"],
      };
    }
    if (layout.table === "milestones") {
      return {
        ...layout,
        uniqueIndexes: [
          ...layout.uniqueIndexes,
          { columns: ["provider", "external_id"], where: "where external_id is not null" },
        ],
      };
    }
    if (layout.table === "issue_moves") {
      return { ...layout, notNull: layout.notNull.filter((column) => column !== "payload_digest") };
    }
    return layout;
  });

const COLLABORATION_KEY_LAYOUT_REMOTE_BATCH: readonly KeyLayout[] = [
  ...COLLABORATION_KEY_LAYOUT_V2,
  {
    ...COLLABORATION_KEY_LAYOUT_OUTBOX[0]!,
    foreignKeys: [
      ...COLLABORATION_KEY_LAYOUT_OUTBOX[0]!.foreignKeys,
      [["batch_id", "remote_outbox_batches", "batch_id"]],
    ],
  },
  COLLABORATION_KEY_LAYOUT_OUTBOX[1]!,
  COLLABORATION_KEY_LAYOUT_MOVE[0]!,
  COLLABORATION_KEY_LAYOUT_ROUTE[1]!,
  COLLABORATION_KEY_LAYOUT_PROJECTS,
  COLLABORATION_KEY_LAYOUT_PROJECT_BINDINGS,
  {
    table: "remote_outbox_batches",
    notNull: [
      "batch_id", "attempt_id", "kind", "generation", "project_key", "origin_json", "observation_revision", "as_of",
      "item_count", "from_index", "admitted_at",
    ],
    primaryKey: ["batch_id"],
    foreignKeys: [
      [
        ["generation", "remote_bindings", "generation"],
        ["project_key", "remote_bindings", "project_key"],
      ],
    ],
    uniqueIndexes: [{ columns: ["attempt_id"], where: null }],
    checks: ["check (kind in ('migration'))", "check (item_count > 0)", "check (from_index >= 0)"],
  },
];

const COLLABORATION_MOVE_TABLES: readonly string[] = ["issue_moves"];

/** see packages/engine/src/kernel/collaboration-store.ts - The v6 inventory: the v7 lane plus the roadmap table v7 drops. */
const COLLABORATION_V6_TABLES: readonly string[] = [...COLLABORATION_V7_TABLES, COLLABORATION_ROADMAP_TABLE];

const COLLABORATION_V3_TABLES: readonly string[] = COLLABORATION_V6_TABLES.filter(
  (table) => !COLLABORATION_MOVE_TABLES.includes(table),
);

const COLLABORATION_V2_TABLES: readonly string[] = COLLABORATION_V3_TABLES.filter(
  (table) => !COLLABORATION_OUTBOX_TABLES.includes(table),
);

const COLLABORATION_V1_TABLES: readonly string[] = COLLABORATION_V6_TABLES.filter(
  (table) =>
    !COLLABORATION_REMOTE_TABLES.includes(table) &&
    !COLLABORATION_OUTBOX_TABLES.includes(table) &&
    !COLLABORATION_MOVE_TABLES.includes(table),
);

/** The exact trusted generation a caller may act on. */
export type { CollaborationStamp };

export type CollaborationAuthority = CollaborationStamp &
  Readonly<{
    state: "staged" | "active";
    schemaVersion: number;
    revision: number;
  }>;

/**
 * The collaboration lane's own verdict for a host authority gate: the ACTIVE
 * record, or the named reason no record can authorize a register write.
 * `staged`, `absent` and `unavailable` are all refusals — none of them is a
 * permission and none of them is inferred from the execution lane.
 */
export type CollaborationAuthorityProbe =
  | Readonly<{ kind: "active"; authority: CollaborationAuthority }>
  | Readonly<{ kind: "staged" | "absent" | "unavailable"; code: string; message: string }>;

// see packages/engine/src/kernel/contracts.ts — CollaborationScope & CollaborationProviderScope re-exported from contracts
export type { CollaborationProviderScope, CollaborationScope };

/**
 * One scoped read of the collaboration authority. `complete` is the only
 * observation a gate may decide on; `partial`/`unavailable` are declared so a
 * consumer can disclose a gap instead of reading it as an empty result.
 * `asOf` is when the local snapshot was established, never a file mtime.
 *
 * A remote observation additionally names its checked selector generation and,
 * per selected project, the provider scope plus that project's own coverage and
 * instant. Its `asOf` is the OLDEST contributing observation, and its
 * `authority` is the private cache identity, never the provider.
 */
export type CollaborationObservation = Readonly<{ scope: CollaborationScope }> &
  (
    | {
        completeness: "complete";
        asOf: string;
        authority: CollaborationStamp;
        revision: number;
        source?: "local" | "remote";
        selectorCommit?: string;
        generation?: number;
        providerScopes?: readonly CollaborationProviderScope[];
      }
    | {
        completeness: "partial";
        asOf: string;
        authority: CollaborationStamp;
        revision: number;
        code: string;
        source?: "local" | "remote";
        selectorCommit?: string;
        generation?: number;
        providerScopes?: readonly CollaborationProviderScope[];
      }
    | {
        completeness: "unavailable";
        asOf: null;
        authority: null;
        code: string;
        source?: "remote";
        selectorCommit?: string;
        generation?: number;
        providerScopes?: readonly CollaborationProviderScope[];
      }
  );

/** The complete arm of a collaboration observation: the only arm an in-domain read builds. */
export type CompleteCollaborationObservation = Extract<CollaborationObservation, { completeness: "complete" }>;

/**
 * One admitted store handle. For every public entry (`openCollaborationStore`
 * in either mode) `db` is a read-only inspection connection: it cannot mutate,
 * so a retained handle never authorizes a write after the selection, state or
 * epoch changes. A writable `db` exists only inside `withCollaborationWrite`'s
 * callback and is closed when that call returns. `close` is idempotent.
 */
export type CollaborationStoreHandle = Readonly<{
  db: StoreDb;
  authority: CollaborationAuthority;
  close(): void;
}>;

type CollaborationMeta = {
  repoKey: string;
  mode: CollaborationMode;
  storeId: string;
  state: "staged" | "active";
  epoch: number;
  revision: number;
};

function messageOf(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

function unreadable(dbPath: string, detail: string, cause?: string): StoreError {
  return new StoreError(
    "collaboration.unreadable",
    `The collaboration store at ${dbPath} is not readable: ${detail}. Nothing was modified; a missing or broken ` +
      `store is created by the fresh initializer, and lost data is recovered from a verified backup pair.`,
    cause === undefined ? undefined : { cause },
  );
}

function barrierRefusal(dbPath: string, error: unknown): StoreError {
  const cause = publicationCause(error);
  return new StoreError(
    "collaboration.unreadable",
    `The collaboration store at ${dbPath} is published, but its directory entry could not be synchronized ` +
      `(${cause}); the name is not confirmed durable. Rerun the same initializer to retry the barrier; no data ` +
      `was changed.`,
    { path: dbPath, published: true, barrier: "initialization", cause },
  );
}

function busyRefusal(dbPath: string): StoreError {
  return new StoreError(
    "store.busy",
    `Another writer held the collaboration store at ${dbPath} past the bounded wait (${busyTimeoutMs()}ms). ` +
      `Retry when the competing writer is done; no write was accepted.`,
  );
}

const PASS_THROUGH_STORE_CODES: Readonly<Record<string, true>> = {
  "store.busy": true,
  "store.schema-unsupported": true,
  "store.runtime-unsupported": true,
};

function asRefusal(dbPath: string, error: unknown): StoreError {
  if (error instanceof StoreError) {
    if (error.code.startsWith("collaboration.") || PASS_THROUGH_STORE_CODES[error.code] === true) return error;
    return unreadable(dbPath, error.message, error.code);
  }
  if (isBusyError(error)) return busyRefusal(dbPath);
  return unreadable(dbPath, messageOf(error));
}

function notInitialized(dbPath: string): StoreError {
  return new StoreError(
    "collaboration.not-initialized",
    `No collaboration store exists at ${dbPath}. Create this scope with the fresh initializer ` +
      `("mstar store init") or the reviewed collaboration apply/activate sequence; nothing was created.`,
  );
}

function notActive(dbPath: string, state: "staged" | "active"): StoreError {
  return new StoreError(
    "collaboration.not-active",
    `The collaboration store at ${dbPath} is ${state}, not active. Only an active authority admits reads or ` +
      `writes; complete the reviewed collaboration apply/activate sequence for this scope, then retry. ` +
      `Nothing was created or modified.`,
  );
}

function upgradeRequired(location: CollaborationLocation, found: number): StoreError {
  const current = COLLABORATION_MIGRATIONS[COLLABORATION_MIGRATIONS.length - 1]!.version;
  const recovery =
    location.mode === "remote"
      ? `A remote cache is derived observation state and is never upgraded in place: run ` +
        `"mstar store collaboration remote bind --harness <abs> --input <file|->" with a verified batch that ` +
        `proves the current provider scope (its document shape is published by ` +
        `"mstar schema --command store.collaboration.remote.bind"), which replaces a pre-v${String(current)} cache ` +
        `under the checked selector`
      : `run "mstar store upgrade --operator <name>" once for this scope`;
  return new StoreError(
    "collaboration.upgrade-required",
    `The collaboration store at ${location.dbPath} records schema version ${String(found)}, and this build reads ` +
      `version ${String(current)}. Ordinary reads never migrate a lane: ${recovery}, then retry the same verb. ` +
      `Nothing was read or modified.`,
  );
}

function staleBinding(
  dbPath: string,
  recorded: { repoKey: string; mode: string; storeId?: string; epoch?: number },
  expected: string,
): StoreError {
  return new StoreError(
    "collaboration.stale-binding",
    `The collaboration store at ${dbPath} records repository ${recorded.repoKey} mode ${recorded.mode}` +
      `${recorded.storeId === undefined ? "" : ` store ${recorded.storeId} epoch ${String(recorded.epoch)}`}, ` +
      `which does not match ${expected}. Re-resolve this scope with "mstar harness paths"; a store is never ` +
      `re-bound by editing its selection, and an old write is never retried against a new authority.`,
  );
}

function assertRegularTarget(dbPath: string): void {
  try {
    assertAbsentOrRegularStoreFile(dbPath);
  } catch (error) {
    throw asRefusal(dbPath, error);
  }
}

function privateStoreAnchor(): string {
  return join(homedir(), ".mstar", "repos");
}

function assertPrivateStorePath(dbPath: string): void {
  const target = resolve(dbPath);
  const home = resolve(homedir());
  const anchor = privateStoreAnchor();
  if (target !== anchor && !target.startsWith(`${anchor}${sep}`)) {
    throw unreadable(target, `it is not inside the private user storage root ${anchor}`);
  }
  const segments = relative(home, dirname(target)).split(sep).filter((segment) => segment.length > 0);
  let current = home;
  for (let index = 0; index < segments.length; index++) {
    current = join(current, segments[index]!);
    let stats;
    try {
      stats = lstatSync(current);
    } catch (error) {
      if ((error as { code?: string }).code === "ENOENT") return;
      throw unreadable(current, `a storage component could not be examined (${publicationCause(error)})`);
    }
    const storageComponent = index >= 1;
    if (stats.isSymbolicLink()) throw unreadable(current, "a storage component is a symbolic link");
    if (!stats.isDirectory()) throw unreadable(current, "a storage component is not a directory");
    if (storageComponent && (stats.mode & 0o077) !== 0) {
      throw unreadable(current, `a storage directory is not private (mode ${(stats.mode & 0o777).toString(8)})`);
    }
  }
}

function assertPrivateStoreFile(dbPath: string): void {
  let stats;
  try {
    stats = lstatSync(dbPath);
  } catch (error) {
    throw unreadable(dbPath, `the store file could not be examined (${publicationCause(error)})`);
  }
  if (!stats.isFile()) throw unreadable(dbPath, "the store path is not a regular file");
  if ((stats.mode & 0o077) !== 0) {
    throw unreadable(dbPath, `the store file is not private (mode ${(stats.mode & 0o777).toString(8)})`);
  }
}

function assertAdmittedTarget(dbPath: string): void {
  assertPrivateStorePath(dbPath);
  assertRegularTarget(dbPath);
  if (!existsSync(dbPath)) return;
  assertPrivateStoreFile(dbPath);
  const walSidecar = existsSync(`${dbPath}-wal`);
  if (walSidecar || walShapedStoreFile(dbPath)) {
    throw unreadable(
      dbPath,
      `it is a WAL-journal store (${walSidecar ? "a -wal sidecar is present" : "its header records WAL"}); the ` +
        `collaboration lane admits only a completed DELETE-journal store. Stop every writer and checkpoint or ` +
        `convert the database back to a rollback journal, or recover from a verified backup pair; no journal was ` +
        `repaired or created`,
    );
  }
}

function assertCurrentSchema(db: StoreDb, dbPath: string): void {
  assertInventory(db, dbPath, COLLABORATION_TABLES, COLLABORATION_CURRENT_COLUMNS, true);
  assertKeyLayout(db, dbPath, COLLABORATION_KEY_LAYOUT_V14);
}

/** see packages/engine/src/kernel/collaboration-store.ts - The exact v13 shape an upgrade from v13 proves before the v14 clean cut: a partial v14 refuses. */
function assertGitHubProviderSchema(db: StoreDb, dbPath: string): void {
  assertInventory(db, dbPath, COLLABORATION_V13_TABLES, COLLABORATION_V13_COLUMNS, true);
  assertKeyLayout(db, dbPath, COLLABORATION_KEY_LAYOUT_V13);
}

function assertVersionInventory(db: StoreDb, dbPath: string, version: number): void {
  const inventory = collaborationInventoryOf(version);
  if (inventory === COLLABORATION_CURRENT_COLUMNS) assertCurrentSchema(db, dbPath);
  else if (inventory === COLLABORATION_V13_COLUMNS) assertGitHubProviderSchema(db, dbPath);
  else if (inventory === COLLABORATION_V12_COLUMNS) assertRepositoryScopeSchema(db, dbPath);
  else if (inventory === COLLABORATION_V11_COLUMNS) assertCatalogFreeSchema(db, dbPath);
  else if (inventory === COLLABORATION_V10_COLUMNS) assertBatchStateSchema(db, dbPath);
  else if (inventory === COLLABORATION_V9_COLUMNS) assertRemoteBatchSchema(db, dbPath);
  else if (inventory === COLLABORATION_V8_COLUMNS) assertCatalogHomeSchema(db, dbPath);
  else if (inventory === COLLABORATION_V7_COLUMNS) assertCatalogSourceSchema(db, dbPath);
  else if (inventory === COLLABORATION_V6_COLUMNS) assertMilestoneEffortSchema(db, dbPath);
  else if (inventory === COLLABORATION_V5_ROUTE_COLUMNS) assertMoveRouteSchema(db, dbPath);
  else if (inventory === COLLABORATION_V4_COLUMNS) assertMoveSchema(db, dbPath);
  else if (inventory === COLLABORATION_V3_COLUMNS) assertOutboxSchema(db, dbPath);
  else if (inventory === COLLABORATION_V2_COLUMNS) assertRemoteCacheSchema(db, dbPath);
  else assertLegacySchema(db, dbPath);
}

/** see packages/engine/src/kernel/collaboration-store.ts - The exact v12 shape an upgrade from v12 proves before the GitHub provider widening: a partial v13 refuses. */
function assertRepositoryScopeSchema(db: StoreDb, dbPath: string): void {
  assertInventory(db, dbPath, COLLABORATION_V13_TABLES, COLLABORATION_V12_COLUMNS, true);
  assertKeyLayout(db, dbPath, COLLABORATION_KEY_LAYOUT_REPOSITORY_SCOPE);
}

/** see packages/engine/src/kernel/collaboration-store.ts - The exact v9 shape an upgrade from v9 proves before v10 adds the batch state column: a lane that already dropped or gained a batch column refuses. */
function assertRemoteBatchSchema(db: StoreDb, dbPath: string): void {
  assertInventory(db, dbPath, COLLABORATION_V11_TABLES, COLLABORATION_V9_COLUMNS, true);
  assertKeyLayout(db, dbPath, COLLABORATION_KEY_LAYOUT_REMOTE_BATCH);
}

function assertBatchStateSchema(db: StoreDb, dbPath: string): void {
  assertInventory(db, dbPath, COLLABORATION_V11_TABLES, COLLABORATION_V10_COLUMNS, true);
  assertKeyLayout(db, dbPath, COLLABORATION_KEY_LAYOUT_REMOTE_BATCH);
}

/** see packages/engine/src/kernel/collaboration-store.ts - The exact v11 shape an upgrade from v11 proves before the repository-scope transform: a partial v12 refuses instead of being re-transformed. */
function assertCatalogFreeSchema(db: StoreDb, dbPath: string): void {
  assertInventory(db, dbPath, COLLABORATION_V11_TABLES, COLLABORATION_V11_COLUMNS, true);
  assertKeyLayout(db, dbPath, COLLABORATION_KEY_LAYOUT_REMOTE_BATCH);
}

function assertRemoteCacheSchema(db: StoreDb, dbPath: string): void {
  assertInventory(db, dbPath, COLLABORATION_V2_TABLES, COLLABORATION_V2_COLUMNS, true);
  assertKeyLayout(db, dbPath, COLLABORATION_KEY_LAYOUT_V2);
}

function assertOutboxSchema(db: StoreDb, dbPath: string): void {
  assertInventory(db, dbPath, COLLABORATION_V3_TABLES, COLLABORATION_V3_COLUMNS, true);
  assertKeyLayout(db, dbPath, COLLABORATION_KEY_LAYOUT);
}

function assertMoveSchema(db: StoreDb, dbPath: string): void {
  assertInventory(db, dbPath, COLLABORATION_V6_TABLES, COLLABORATION_V4_COLUMNS, true);
  assertKeyLayout(db, dbPath, [...COLLABORATION_KEY_LAYOUT, ...COLLABORATION_KEY_LAYOUT_MOVE]);
}

function assertLegacySchema(db: StoreDb, dbPath: string): void {
  assertInventory(db, dbPath, COLLABORATION_V1_TABLES, COLLABORATION_V1_COLUMNS, false);
}

function assertMoveRouteSchema(db: StoreDb, dbPath: string): void {
  assertInventory(db, dbPath, COLLABORATION_V6_TABLES, COLLABORATION_V5_ROUTE_COLUMNS, true);
  assertKeyLayout(db, dbPath, COLLABORATION_KEY_LAYOUT_CURRENT);
}

/** see packages/engine/src/kernel/collaboration-store.ts - The exact v6 shape an upgrade from v6 proves before the v7 roadmaps drop: a partial v7 refuses. */
function assertMilestoneEffortSchema(db: StoreDb, dbPath: string): void {
  assertInventory(db, dbPath, COLLABORATION_V6_TABLES, COLLABORATION_V6_COLUMNS, true);
  assertKeyLayout(db, dbPath, COLLABORATION_KEY_LAYOUT_CURRENT);
}

/** see packages/engine/src/kernel/collaboration-store.ts - The exact v7 shape an upgrade from v7 proves before the catalog leaves: a lane that already lost a catalog table without its ledger row refuses. */
function assertCatalogSourceSchema(db: StoreDb, dbPath: string): void {
  assertInventory(db, dbPath, COLLABORATION_V7_TABLES, COLLABORATION_V7_COLUMNS, true);
  assertKeyLayout(db, dbPath, COLLABORATION_KEY_LAYOUT_CURRENT);
}

function assertCatalogHomeSchema(db: StoreDb, dbPath: string): void {
  assertInventory(db, dbPath, COLLABORATION_V8_TABLES, COLLABORATION_V8_COLUMNS, true);
  assertKeyLayout(db, dbPath, COLLABORATION_KEY_LAYOUT_CATALOG_HOME);
}


function assertInventory(
  db: StoreDb,
  dbPath: string,
  tablesWanted: readonly string[],
  columnsWanted: Readonly<Record<string, readonly string[]>>,
  exactColumns: boolean,
): void {
  const rows = db.prepare("select name from sqlite_master where type = 'table'").all();
  const present = new Set<string>();
  for (const row of rows) {
    if (row === null || typeof row !== "object" || !("name" in row)) continue;
    const name = row.name;
    if (typeof name === "string" && !name.startsWith("sqlite_")) present.add(name);
  }
  const missing = tablesWanted.filter((name) => !present.has(name));
  const unexpected = [...present].filter((name) => !tablesWanted.includes(name));
  if (missing.length > 0 || unexpected.length > 0) {
    throw unreadable(
      dbPath,
      `its schema is not the current collaboration inventory (missing: ${missing.join(", ") || "none"}; ` +
        `unexpected: ${unexpected.join(", ") || "none"})`,
    );
  }
  const damaged = columnDrift(db, columnsWanted, exactColumns);
  if (damaged.length > 0) {
    throw unreadable(dbPath, `its schema does not carry the required columns: ${damaged.join("; ")}`);
  }
}

function columnDrift(
  db: StoreDb,
  required: Readonly<Record<string, readonly string[]>>,
  exact: boolean,
): string[] {
  const damaged: string[] = [];
  for (const [table, columnsWanted] of Object.entries(required)) {
    const columns = (db.prepare(`pragma table_info(${table})`).all() as Array<{ name?: unknown }>).map((column) =>
      String(column.name),
    );
    const lost = columnsWanted.filter((column) => !columns.includes(column));
    const added = exact ? columns.filter((column) => !columnsWanted.includes(column)) : [];
    if (lost.length > 0 || added.length > 0) {
      damaged.push(`${table}(missing: ${lost.join(", ") || "none"}; unexpected: ${added.join(", ") || "none"})`);
    }
  }
  return damaged;
}

function foreignKeyGroups(db: StoreDb, table: string): string[] {
  const rows = db.prepare(`pragma foreign_key_list(${table})`).all() as Array<{
    id?: unknown;
    seq?: unknown;
    from?: unknown;
    table?: unknown;
    to?: unknown;
  }>;
  const groups = new Map<number, Array<{ seq: number; entry: string }>>();
  for (const row of rows) {
    if (typeof row.id !== "number" || typeof row.seq !== "number") continue;
    const entry = `${String(row.from)}->${String(row.table)}.${String(row.to)}`;
    const group = groups.get(row.id) ?? [];
    group.push({ seq: row.seq, entry });
    groups.set(row.id, group);
  }
  return [...groups.values()]
    .map((group) => group.sort((left, right) => left.seq - right.seq).map((item) => item.entry).join(","))
    .sort();
}

function indexPredicate(sql: string | null): string | null {
  if (sql === null) return null;
  const match = /\bon\s+\S+\s*\([^)]*\)\s*(.*)$/i.exec(sql.replace(/\s+/g, " ").trim());
  const predicate = match === null ? "" : (match[1] ?? "").trim().toLowerCase();
  return predicate === "" ? null : predicate;
}

function uniqueIndexLayouts(db: StoreDb, table: string): UniqueIndexLayout[] {
  const rows = (db.prepare(`pragma index_list(${table})`).all() as Array<{ name?: unknown; unique?: unknown }>).filter(
    (index) => index.unique === 1 && typeof index.name === "string",
  );
  return rows.map((index) => {
    const name = String(index.name);
    const columns = (db.prepare(`pragma index_info(${name})`).all() as Array<{ name?: unknown }>).map((column) =>
      String(column.name),
    );
    const declared = db.prepare("select sql from sqlite_master where type = 'index' and name = ?").get(name) as
      | { sql?: unknown }
      | undefined;
    return {
      columns,
      where: indexPredicate(declared !== undefined && typeof declared.sql === "string" ? declared.sql : null),
    };
  });
}

function assertKeyLayout(
  db: StoreDb,
  dbPath: string,
  layouts: readonly KeyLayout[] = COLLABORATION_KEY_LAYOUT,
): void {
  const refusal = (table: string, detail: string): never => {
    throw unreadable(dbPath, `its ${table} ${detail}`);
  };
  for (const layout of layouts) {
    const columns = db.prepare(`pragma table_info(${layout.table})`).all() as Array<{
      name?: unknown;
      notnull?: unknown;
      pk?: unknown;
    }>;
    const byName = new Map(columns.map((column) => [String(column.name), column]));
    const nullable = layout.notNull.filter((column) => byName.get(column)?.notnull !== 1);
    if (nullable.length > 0) refusal(layout.table, `accepts null in ${nullable.join(", ")}`);
    if (layout.primaryKey !== undefined) {
      const actual = columns
        .filter((column) => typeof column.pk === "number" && column.pk > 0)
        .sort((left, right) => Number(left.pk) - Number(right.pk))
        .map((column) => String(column.name))
        .join(",");
      const wanted = layout.primaryKey.join(",");
      if (actual !== wanted) refusal(layout.table, `primary key is (${actual}) instead of (${wanted})`);
    }
    const foreignKeys = foreignKeyGroups(db, layout.table);
    const wantedKeys = layout.foreignKeys
      .map((group) => group.map(([column, table, target]) => `${column}->${table}.${target}`).join(","))
      .sort();
    if (foreignKeys.join("|") !== wantedKeys.join("|")) {
      refusal(layout.table, `foreign keys are (${foreignKeys.join(" | ") || "none"})`);
    }
    const uniqueIndexes = uniqueIndexLayouts(db, layout.table);
    for (const wanted of layout.uniqueIndexes) {
      const columns = wanted.columns.join(",");
      if (!uniqueIndexes.some((index) => index.columns.join(",") === columns && index.where === wanted.where)) {
        refusal(
          layout.table,
          `lacks a unique index on (${wanted.columns.join(", ")})${wanted.where === null ? "" : ` ${wanted.where}`}`,
        );
      }
    }
    const declared = db
      .prepare("select sql from sqlite_master where type = 'table' and name = ?")
      .get(layout.table) as { sql?: unknown } | undefined;
    const definition =
      declared !== undefined && typeof declared.sql === "string"
        ? declared.sql.replace(/\s+/g, " ").toLowerCase()
        : "";
    for (const check of layout.checks) {
      if (!definition.includes(check)) refusal(layout.table, `lacks the CHECK ${check}`);
    }
  }
}

function readMeta(db: StoreDb): CollaborationMeta {
  const record = db
    .prepare(
      "select repository_key, mode, store_id, authority_state, authority_epoch, revision from collaboration_meta where id = 1",
    )
    .get() as
    | {
        repository_key?: unknown;
        mode?: unknown;
        store_id?: unknown;
        authority_state?: unknown;
        authority_epoch?: unknown;
        revision?: unknown;
      }
    | undefined;
  if (
    record === undefined ||
    typeof record.repository_key !== "string" ||
    (record.mode !== "local" && record.mode !== "mirror" && record.mode !== "remote") ||
    typeof record.store_id !== "string" ||
    (record.authority_state !== "staged" && record.authority_state !== "active") ||
    typeof record.authority_epoch !== "number" ||
    typeof record.revision !== "number"
  ) {
    throw new StoreError(
      "collaboration.unreadable",
      "collaboration_meta is missing or malformed; the repository binding cannot be verified. Nothing was modified.",
    );
  }
  return {
    repoKey: record.repository_key,
    mode: record.mode,
    storeId: record.store_id,
    state: record.authority_state,
    epoch: record.authority_epoch,
    revision: record.revision,
  };
}

function validateCollaborationMigrations(applied: AppliedMigration[]): number {
  for (const row of applied) {
    const compiled = COLLABORATION_MIGRATIONS.find((migration) => migration.version === row.version);
    if (compiled === undefined) continue;
    // hash-gate: authorized — Identify the lane's executed DDL as this build's compiled migration: a differing checksum means another build wrote the schema, so refusing is the only safe verdict.
    if (row.name !== compiled.name || row.checksum !== migrationChecksum(compiled)) {
      throw new StoreError(
        "store.corrupt",
        `The collaboration store records a v${String(row.version)} "${row.name}" migration that is not this build's ` +
          `compiled "${compiled.name}" migration; the lane is refused rather than trusted on unknown bytes. ` +
          `Nothing was modified.`,
        { migration: row.version, recordedChecksum: row.checksum, compiledChecksum: migrationChecksum(compiled) },
      );
    }
  }
  return validateAppliedMigrations(applied, COLLABORATION_MIGRATIONS);
}

function admit(
  db: StoreDb,
  location: CollaborationLocation,
  expected: CollaborationStamp | undefined,
  requirement: "active" | "any",
): CollaborationAuthority {
  try {
    const schemaVersion = validateCollaborationMigrations(readAppliedMigrations(db, false));
    const current = COLLABORATION_MIGRATIONS[COLLABORATION_MIGRATIONS.length - 1]!.version;
    if (schemaVersion < current) throw upgradeRequired(location, schemaVersion);
    assertCurrentSchema(db, location.dbPath);
    const meta = readMeta(db);
    if (meta.repoKey !== location.repoKey || meta.mode !== location.mode) {
      throw staleBinding(location.dbPath, meta, `this checkout's ${location.repoKey} (${location.mode})`);
    }
    const authority: CollaborationAuthority = {
      repoKey: meta.repoKey,
      mode: meta.mode,
      storeId: meta.storeId,
      epoch: meta.epoch,
      state: meta.state,
      schemaVersion,
      revision: meta.revision,
    };
    if (requirement === "active" && authority.state !== "active") throw notActive(location.dbPath, authority.state);
    const matches =
      expected !== undefined &&
      expected.repoKey === location.repoKey &&
      expected.mode === location.mode &&
      expected.storeId === authority.storeId &&
      expected.epoch === authority.epoch;
    if (expected !== undefined && !matches) {
      throw staleBinding(
        location.dbPath,
        authority,
        `${expected.repoKey} (${expected.mode}) store ${expected.storeId} epoch ${String(expected.epoch)}`,
      );
    }
    return authority;
  } catch (error) {
    throw asRefusal(location.dbPath, error);
  }
}

function handleFor(db: StoreDb, authority: CollaborationAuthority): CollaborationStoreHandle {
  let closed = false;
  return {
    db,
    authority,
    close(): void {
      if (closed) return;
      closed = true;
      db.close();
    },
  };
}

function isThenable(value: unknown): value is PromiseLike<unknown> {
  if (value === null || (typeof value !== "object" && typeof value !== "function")) return false;
  return typeof (value as { then?: unknown }).then === "function";
}

const TRANSACTION_CONTROL_KEYWORDS: Readonly<Record<string, true>> = {
  BEGIN: true,
  COMMIT: true,
  END: true,
  ROLLBACK: true,
  SAVEPOINT: true,
  RELEASE: true,
};

function leadingKeyword(sql: string): string {
  let rest = sql;
  for (;;) {
    const trimmed = rest.replace(/^\s+/, "");
    if (trimmed.startsWith("--")) {
      const lineEnd = trimmed.indexOf("\n");
      rest = lineEnd === -1 ? "" : trimmed.slice(lineEnd + 1);
      continue;
    }
    if (trimmed.startsWith("/*")) {
      const commentEnd = trimmed.indexOf("*/");
      rest = commentEnd === -1 ? "" : trimmed.slice(commentEnd + 2);
      continue;
    }
    if (trimmed.startsWith(";")) {
      rest = trimmed.slice(1);
      continue;
    }
    const word = /^[A-Za-z]+/.exec(trimmed);
    return word === null ? "" : word[0].toUpperCase();
  }
}

function transactionOwnershipRefusal(): StoreError {
  return new StoreError(
    "store.corrupt",
    "The collaboration write transaction is owned by withCollaborationWrite; the effect cannot begin, commit, " +
      "roll back, release or close it, and nothing was written.",
  );
}

function batchRefusal(): StoreError {
  return new StoreError(
    "store.corrupt",
    "The collaboration write transaction is owned by withCollaborationWrite: the effect may not run `exec` " +
      "batches (a later statement could end the transaction). Use `prepare(...)` and run one statement at a " +
      "time; nothing was written.",
  );
}

function guardedWriteDb(db: StoreDb): StoreDb {
  return {
    exec(): never {
      throw batchRefusal();
    },
    prepare(sql: string) {
      if (TRANSACTION_CONTROL_KEYWORDS[leadingKeyword(sql)] === true) throw transactionOwnershipRefusal();
      return db.prepare(sql);
    },
    close(): never {
      throw transactionOwnershipRefusal();
    },
  };
}

async function connectAt(
  dbPath: string,
  mode: "read" | "write",
  timeout: number,
  options: StoreConnectOptions = {},
): Promise<StoreDb> {
  const attempts = mode === "read" ? READ_OPEN_ATTEMPTS : 1;
  for (let attempt = 1; ; attempt++) {
    try {
      return await connect(dbPath, mode, timeout, options);
    } catch (error) {
      if (attempt < attempts && isTransientReadOpenFailure(error, dbPath)) {
        await sleep(READ_OPEN_BACKOFF_MS);
        continue;
      }
      throw asRefusal(dbPath, error);
    }
  }
}

async function openAdmission(
  location: CollaborationLocation,
  requirement: "active" | "any",
  expected: CollaborationStamp | undefined,
  timeout: number,
): Promise<CollaborationStoreHandle> {
  const dbPath = location.dbPath;
  assertAdmittedTarget(dbPath);
  if (!existsSync(dbPath)) throw notInitialized(dbPath);
  const db = await connectAt(dbPath, "read", timeout);
  try {
    return handleFor(db, admit(db, location, expected, requirement));
  } catch (error) {
    db.close();
    throw error;
  }
}

function confirmPublishedChain(dbPath: string): void {
  const synced: Record<string, true> = {};
  const sync = (target: string): void => {
    if (synced[target] === true) return;
    synced[target] = true;
    try {
      syncDirectoryEntry(target);
    } catch (error) {
      throw barrierRefusal(dbPath, error);
    }
  };
  const home = resolve(homedir());
  sync(home);
  let current = home;
  for (const segment of relative(home, dirname(dbPath)).split(sep).filter((part) => part.length > 0)) {
    current = join(current, segment);
    sync(current);
  }
}

async function continueExisting(location: CollaborationLocation, timeout: number): Promise<CollaborationAuthority> {
  const handle = await openAdmission(location, "any", undefined, timeout);
  const authority = handle.authority;
  handle.close();
  confirmPublishedChain(location.dbPath);
  return authority;
}

async function replaceDerivedLaneBelow(
  location: CollaborationLocation,
  below: number,
  timeout: number,
  expected: RetainedLaneIdentity | undefined,
): Promise<RetainedLaneIdentity | undefined> {
  const dbPath = location.dbPath;
  const db = await connectAt(dbPath, "read", timeout);
  let recorded: { version: number; meta: CollaborationMeta };
  try {
    const version = validateCollaborationMigrations(readAppliedMigrations(db, false));
    if (version >= below) return undefined;
    recorded = { version, meta: readMeta(db) };
  } finally {
    db.close();
  }
  if (recorded.version >= below) return undefined;
  if (recorded.meta.repoKey !== location.repoKey || recorded.meta.mode !== location.mode) {
    throw staleBinding(dbPath, recorded.meta, `this checkout's ${location.repoKey} (${location.mode})`);
  }
  if (
    expected !== undefined &&
    (recorded.meta.storeId !== expected.storeId || recorded.meta.epoch !== expected.epoch)
  ) {
    throw staleBinding(
      dbPath,
      recorded.meta,
      `this checkout's recorded cache store ${expected.storeId} epoch ${String(expected.epoch)}`,
    );
  }
  return { storeId: recorded.meta.storeId, epoch: recorded.meta.epoch };
}

let remoteCacheReplacementGapForTest: (() => void | Promise<void>) | undefined;
export function setRemoteCacheReplacementGapForTest(callback: (() => void | Promise<void>) | undefined): void {
  remoteCacheReplacementGapForTest = callback;
}

/** see packages/engine/src/kernel/collaboration-store.ts - The v7 crash seam: runs INSIDE the upgrade ladder's single transaction, after the roadmap removal DDL and before its ledger row, so a regression can capture the hot journal of a genuinely interrupted rebuild through the production path instead of hand-rolling a transaction. It is synchronous because the ladder is; throwing from it leaves the ladder's own rollback in charge. */
let collaborationRoadmapRemovalGapForTest: ((db: StoreDb) => void) | undefined;
export function setCollaborationRoadmapRemovalGapForTest(callback: ((db: StoreDb) => void) | undefined): void {
  collaborationRoadmapRemovalGapForTest = callback;
}

let remoteCacheReplacementPublishGapForTest: (() => void | Promise<void>) | undefined;
export function setRemoteCacheReplacementPublishGapForTest(
  callback: (() => void | Promise<void>) | undefined,
): void {
  remoteCacheReplacementPublishGapForTest = callback;
}

let remoteCacheReplacementLedgerGapForTest: (() => void | Promise<void>) | undefined;
export function setRemoteCacheReplacementLedgerGapForTest(
  callback: (() => void | Promise<void>) | undefined,
): void {
  remoteCacheReplacementLedgerGapForTest = callback;
}

let remoteCacheReplacementCommitGapForTest: (() => void | Promise<void>) | undefined;
export function setRemoteCacheReplacementCommitGapForTest(
  callback: (() => void | Promise<void>) | undefined,
): void {
  remoteCacheReplacementCommitGapForTest = callback;
}

function createStoreDirectories(dir: string): void {
  let current = dir;
  for (;;) {
    try {
      const stats = lstatSync(current);
      if (!stats.isDirectory()) throw unreadable(current, "a storage component is not a directory");
      break;
    } catch (error) {
      if (error instanceof StoreError) throw error;
      if ((error as { code?: string }).code !== "ENOENT") {
        throw unreadable(current, `a storage component could not be examined (${publicationCause(error)})`);
      }
      const parent = dirname(current);
      if (parent === current) break;
      current = parent;
    }
  }
  try {
    mkdirSync(dir, { recursive: true, mode: 0o700 });
  } catch (error) {
    throw unreadable(dir, `its directory could not be created (${publicationCause(error)})`);
  }
}

function discardStaging(stagingDir: string, stagingPath: string): void {
  removeStagingFiles(stagingPath);
  try {
    rmdirSync(stagingDir);
  } catch {
  }
}

/**
 * Create-only staged initialization for one canonical scope. A missing
 * database is built complete in a private staging directory whose file carries
 * the RESERVED `collaboration.db` basename, published with one create-only hard
 * link; a matching record already on disk (staged or active) is reused without
 * clearing it, and a record for another repository, mode, state, store id or
 * schema refuses.
 *
 * Publication retires its own staging alias on every outcome - success and a
 * failed directory barrier alike - so no engine-created second name for runtime
 * bytes survives. A crash after the link but before the canonical name is
 * durable can therefore lose only this still-empty staged database, which the
 * next initializer recreates; it can never leave writable aliased bytes behind.
 */
export async function initializeCollaborationStore(location: CollaborationLocation): Promise<CollaborationAuthority> {
  assertStoreRuntimeSupported();
  if (location.mode === "remote") remoteLaneRefusal();
  return createOrContinueStore(location);
}

/**
 * note: The remote cache lane's own initializer. `remote bind` owns it: the local domain
 * entries never create or open a remote lane, so no local-authority verb can
 * stand in for the verified cache.
 *
 * A cache below the outbox schema is DERIVED observation state with no outbox work to preserve,
 * so the reviewed bind replaces it in place instead of failing its own documented recovery. The
 * successor is staged and verified first; only then are the previous bytes preserved beside the
 * lane and the canonical name released, so a failed or raced publication never destroys them.
 * The replaced lane's store identity is kept: the checkout binding that named it stays valid, so
 * the bind publishes over the same generation.
 */
export async function initializeRemoteCacheStore(
  location: CollaborationLocation,
  expected?: RetainedLaneIdentity,
): Promise<CollaborationAuthority> {
  assertStoreRuntimeSupported();
  return createOrContinueStore(location, {
    replaceBelowVersion: COLLABORATION_MIGRATIONS[COLLABORATION_MIGRATIONS.length - 1]!.version,
    expectedIdentity: expected,
  });
}

function laneInodeOf(dbPath: string): number | null {
  try {
    return statSync(dbPath).ino;
  } catch {
    return null;
  }
}

type RetainedLaneIdentity = Readonly<{ storeId: string; epoch: number }>;

type StagedStore = Readonly<{ stagingDir: string; stagingPath: string; authority: CollaborationAuthority }>;

async function stageCompleteStore(
  location: CollaborationLocation,
  retained: RetainedLaneIdentity | undefined,
  timeout: number,
): Promise<StagedStore> {
  const dbPath = location.dbPath;
  const dir = dirname(dbPath);
  createStoreDirectories(dir);
  const stagingDir = join(dir, `.staging-${process.pid}-${randomUUID()}`);
  const stagingPath = join(stagingDir, basename(dbPath));
  try {
    mkdirSync(stagingDir, { mode: 0o700 });
  } catch (error) {
    throw unreadable(dbPath, `a private staging directory could not be created (${publicationCause(error)})`);
  }
  let claim: number;
  try {
    claim = openSync(stagingPath, "wx", 0o600);
  } catch (error) {
    discardStaging(stagingDir, stagingPath);
    throw unreadable(dbPath, `a private staging file could not be created (${publicationCause(error)})`);
  }
  closeSync(claim);

  let db: StoreDb | undefined;
  let authority: CollaborationAuthority;
  try {
    db = await connect(stagingPath, "write", timeout);
    db.exec("begin immediate");
    try {
      const at = nowRfc3339();
      db.exec(SCHEMA_VERSION_TABLE_SQL);
      db.exec(COLLABORATION_BASELINE_SQL);
      for (const migration of COLLABORATION_MIGRATIONS) {
        db.prepare("insert into schema_version(version, name, checksum, applied_at) values (?, ?, ?, ?)").run(
          migration.version,
          migration.name,
          migrationChecksum(migration),
          at,
        );
      }
      db.prepare(
        "insert into collaboration_meta(id, repository_key, mode, store_id, authority_state, authority_epoch, " +
          "revision, created_at) values (1, ?, ?, ?, 'staged', ?, 0, ?)",
      ).run(location.repoKey, location.mode, retained?.storeId ?? randomUUID(), retained?.epoch ?? 1, at);
      db.exec("commit");
    } catch (error) {
      try {
        db.exec("rollback");
      } catch {
      }
      throw error;
    }
    authority = admit(db, location, undefined, "any");
    const folded = db.prepare("pragma journal_mode=delete").get() as { journal_mode?: string } | undefined;
    if (folded?.journal_mode !== "delete") {
      throw unreadable(
        dbPath,
        `the staged store could not be folded into one database file (journal mode ${String(folded?.journal_mode ?? "unknown")})`,
      );
    }
    db.close();
    db = undefined;
  } catch (error) {
    if (db !== undefined) {
      try {
        db.close();
      } catch {
      }
    }
    discardStaging(stagingDir, stagingPath);
    throw asRefusal(dbPath, error);
  }

  return { stagingDir, stagingPath, authority };
}

async function createFreshStore(location: CollaborationLocation, timeout: number): Promise<CollaborationAuthority> {
  const dbPath = location.dbPath;
  const staged = await stageCompleteStore(location, undefined, timeout);
  try {
    linkSync(staged.stagingPath, dbPath);
  } catch (error) {
    discardStaging(staged.stagingDir, staged.stagingPath);
    if (error !== null && typeof error === "object" && "code" in error && error.code === "EEXIST") {
      return continueExisting(location, timeout);
    }
    throw unreadable(dbPath, `the staged store could not be linked into place (${publicationCause(error)})`);
  }
  try {
    confirmPublishedChain(dbPath);
  } finally {
    discardStaging(staged.stagingDir, staged.stagingPath);
  }
  return staged.authority;
}

async function replaceDerivedLane(
  location: CollaborationLocation,
  below: number,
  expected: RetainedLaneIdentity | undefined,
  timeout: number,
): Promise<CollaborationAuthority> {
  const dbPath = location.dbPath;
  const retained = await replaceDerivedLaneBelow(location, below, timeout, expected);
  if (retained === undefined) return continueExisting(location, timeout);
  await remoteCacheReplacementLedgerGapForTest?.();
  const staged = await stageCompleteStore(location, retained, timeout);
  const preservedPath = join(dirname(dbPath), `.replaced-${process.pid}-${randomUUID()}.db`);
  try {
    linkSync(dbPath, preservedPath);
  } catch (error) {
    discardStaging(staged.stagingDir, staged.stagingPath);
    throw unreadable(dbPath, `its derived cache could not be preserved before replacement (${publicationCause(error)})`);
  }
  try {
    const guard = await connectAt(dbPath, "write", timeout, { noCreate: true, keepJournalMode: true });
    try {
      guard.exec("begin immediate");
      const proven = await replaceDerivedLaneBelow(location, below, timeout, expected);
      if (proven === undefined || proven.storeId !== retained.storeId || proven.epoch !== retained.epoch) {
        discardStaging(staged.stagingDir, staged.stagingPath);
        rmSync(preservedPath, { force: true });
        return continueExisting(location, timeout);
      }
      await remoteCacheReplacementCommitGapForTest?.();
      await remoteCacheReplacementPublishGapForTest?.();
      for (const suffix of ["-journal", "-wal", "-shm"]) rmSync(`${dbPath}${suffix}`, { force: true });
      renameSync(staged.stagingPath, dbPath);
    } finally {
      try {
        guard.exec("rollback");
      } catch {
      }
      guard.close();
    }
  } catch (error) {
    discardStaging(staged.stagingDir, staged.stagingPath);
    rmSync(preservedPath, { force: true });
    throw asRefusal(
      dbPath,
      error instanceof StoreError
        ? error
        : unreadable(dbPath, `the staged store could not be published over its predecessor (${publicationCause(error)})`),
    );
  }
  try {
    confirmPublishedChain(dbPath);
  } finally {
    discardStaging(staged.stagingDir, staged.stagingPath);
  }
  rmSync(preservedPath, { force: true });
  return staged.authority;
}

async function createOrContinueStore(
  location: CollaborationLocation,
  options: { replaceBelowVersion?: number; expectedIdentity?: RetainedLaneIdentity } = {},
): Promise<CollaborationAuthority> {
  const dbPath = location.dbPath;
  const timeout = busyTimeoutMs();
  assertAdmittedTarget(dbPath);
  if (options.replaceBelowVersion !== undefined && location.mode === "remote") {
    await remoteCacheReplacementGapForTest?.();
    createStoreDirectories(dirname(dbPath));
    return withCollaborationLockFile(
      join(dirname(dbPath), "collaboration-cache-replace.lock"),
      "remote cache replacement",
      async () =>
        existsSync(dbPath)
          ? replaceDerivedLane(location, options.replaceBelowVersion as number, options.expectedIdentity, timeout)
          : createFreshStore(location, timeout),
    );
  }
  if (existsSync(dbPath)) return continueExisting(location, timeout);
  return createFreshStore(location, timeout);
}

/** note: What one explicit upgrade did: the versions crossed and the references it minted. */
export type CollaborationUpgradeReceipt = Readonly<{
  version: 1;
  fromVersion: number;
  toVersion: number;
  storeId: string;
  epoch: number;
  issuesBackfilled: number;
  repositoryScope: CollaborationRepositoryScopeReceipt | null;
}>;

/**
 * note: The declared inventory of one supported lane version: every table and column an image of
 * that generation must carry. A restore verifies an older verified image against ITS OWN declared
 * shape before advancing the staged copy through the ladder.
 */
export function collaborationInventoryOf(version: number): Readonly<Record<string, readonly string[]>> {
  if (version <= 1) return COLLABORATION_V1_COLUMNS;
  if (version < COLLABORATION_OUTBOX_SCHEMA.version) return COLLABORATION_V2_COLUMNS;
  if (version < COLLABORATION_MOVE_SCHEMA.version) return COLLABORATION_V3_COLUMNS;
  if (version < COLLABORATION_MOVE_ROUTE_SCHEMA.version) return COLLABORATION_V4_COLUMNS;
  if (version < COLLABORATION_MILESTONE_EFFORT_SCHEMA.version) return COLLABORATION_V5_ROUTE_COLUMNS;
  if (version < COLLABORATION_ROADMAP_REMOVAL_SCHEMA.version) return COLLABORATION_V6_COLUMNS;
  if (version < COLLABORATION_CATALOG_HOME_SCHEMA.version) return COLLABORATION_V7_COLUMNS;
  if (version < COLLABORATION_REMOTE_BATCH_SCHEMA.version) return COLLABORATION_V8_COLUMNS;
  if (version < COLLABORATION_BATCH_STATE_SCHEMA.version) return COLLABORATION_V9_COLUMNS;
  if (version < COLLABORATION_CATALOG_FREE_SCHEMA.version) return COLLABORATION_V10_COLUMNS;
  if (version < COLLABORATION_REPOSITORY_SCOPE_VERSION) return COLLABORATION_V11_COLUMNS;
  if (version < COLLABORATION_GITHUB_PROVIDER_VERSION) return COLLABORATION_V12_COLUMNS;
  if (version < COLLABORATION_LIGHTWEIGHT_VERSION) return COLLABORATION_V13_COLUMNS;
  return COLLABORATION_CURRENT_COLUMNS;
}

function backfillMoveRoutes(db: StoreDb): void {
  const meta = db.prepare("select mode from collaboration_meta where id = 1").get() as { mode?: unknown } | undefined;
  const ownMode = meta?.mode;
  if (ownMode !== "local" && ownMode !== "mirror") return;
  const rows = db
    .prepare("select operation_id as operationId, role, source_authority as sourceAuthority, destination_authority as destinationAuthority from issue_moves")
    .all() as Array<{ operationId?: unknown; role?: unknown; sourceAuthority?: unknown; destinationAuthority?: unknown }>;
  if (rows.length === 0) return;
  const { DatabaseSync } = createRequire(import.meta.url)("node:sqlite") as {
    DatabaseSync: new (path: string, options?: { readOnly?: boolean }) => StoreDb;
  };
  const peers = new Map<string, { mode: string | null } | null>();
  const peerPathOf = (repoKey: string): string | null => {
    try {
      return collaborationLocationOfRepoKey(repoKey, "local").dbPath;
    } catch {
      return null;
    }
  };
  const peerOf = (repoKey: string): { mode: string | null } | null => {
    const cached = peers.get(repoKey);
    if (cached !== undefined) return cached;
    let peer: { mode: string | null } | null = null;
    const dbPath = peerPathOf(repoKey);
    if (dbPath !== null && existsSync(dbPath)) {
      let lane: StoreDb | undefined;
      try {
        lane = new DatabaseSync(dbPath, { readOnly: true });
        const mode = (lane.prepare("select mode from collaboration_meta where id = 1").get() as { mode?: unknown } | undefined)
          ?.mode;
        peer = { mode: typeof mode === "string" ? mode : null };
      } catch {
        peer = null;
      } finally {
        try {
          lane?.close();
        } catch {
        }
      }
    }
    peers.set(repoKey, peer);
    return peer;
  };
  const relabel = db.prepare("update issue_moves set route = 'local-local' where operation_id = ?");
  for (const row of rows) {
    const peerKey = row.role === "source" ? row.destinationAuthority : row.sourceAuthority;
    const peerRole = row.role === "source" ? "destination" : "source";
    if (typeof row.operationId !== "string" || typeof peerKey !== "string") continue;
    const peer = peerOf(peerKey);
    if (peer === null || peer.mode === "remote") continue;
    const dbPath = peerPathOf(peerKey);
    if (dbPath === null) continue;
    let lane: StoreDb | undefined;
    try {
      lane = new DatabaseSync(dbPath, { readOnly: true });
      const staged = lane
        .prepare("select 1 as found from issue_moves where operation_id = ? and role = ?")
        .get(row.operationId, peerRole) as { found?: number } | undefined;
      if (staged !== undefined) relabel.run(row.operationId);
    } catch {
    } finally {
      try {
        lane?.close();
      } catch {
      }
    }
  }
}

/**
 * invariant: Advance one lane's bytes through this build's supported ladder inside the caller's
 * open transaction: each recorded predecessor is re-validated, the v2 rebuild+backfill and the v3
 * outbox each run under a proof of the shape they start from, and every ledger row is appended
 * only after its layout is verified. An already-current lane is only revalidated.
 */
export function applyCollaborationLadder(
  db: StoreDb,
  dbPath: string,
): Readonly<{
  fromVersion: number;
  issuesBackfilled: number;
  repositoryScope: CollaborationRepositoryScopeReceipt | null;
}> {
  const appliedMax = validateCollaborationMigrations(readAppliedMigrations(db, false));
  const current = COLLABORATION_MIGRATIONS[COLLABORATION_MIGRATIONS.length - 1]!.version;
  if (appliedMax === current) {
    assertCurrentSchema(db, dbPath);
    db.exec(ISSUE_MOVES_BLOCKING_SOURCE_ISSUE_INDEX_SQL);
    return { fromVersion: current, issuesBackfilled: 0, repositoryScope: null };
  }
  let issuesBackfilled = 0;
  let repositoryScope: CollaborationRepositoryScopeReceipt | null = null;
  if (appliedMax < COLLABORATION_REMOTE_SCHEMA.version) {
    assertLegacySchema(db, dbPath);
    const present = db
      .prepare("pragma table_info(issues)")
      .all()
      .map((column) => (column !== null && typeof column === "object" && "name" in column ? column.name : undefined));
    if (present.includes("issue_ref")) {
      throw new StoreError(
        "store.corrupt",
        `The collaboration store at ${dbPath} is a partially applied v2 (its v1 ledger is intact but issues already ` +
          `carries issue_ref); it is refused instead of re-backfilling stable references. Recover the v1 bytes from a ` +
          `verified backup pair; nothing was modified.`,
      );
    }
    issuesBackfilled = applyRemoteCacheSchema(db);
    db.prepare("insert into schema_version(version, name, checksum, applied_at) values (?, ?, ?, ?)").run(
      COLLABORATION_REMOTE_SCHEMA.version,
      COLLABORATION_REMOTE_SCHEMA.name,
      migrationChecksum(COLLABORATION_REMOTE_SCHEMA),
      nowRfc3339(),
    );
  }
  if (appliedMax < COLLABORATION_OUTBOX_SCHEMA.version) {
    assertRemoteCacheSchema(db, dbPath);
    db.exec(COLLABORATION_OUTBOX_SCHEMA.sql);
    db.prepare("insert into schema_version(version, name, checksum, applied_at) values (?, ?, ?, ?)").run(
      COLLABORATION_OUTBOX_SCHEMA.version,
      COLLABORATION_OUTBOX_SCHEMA.name,
      migrationChecksum(COLLABORATION_OUTBOX_SCHEMA),
      nowRfc3339(),
    );
  }
  if (appliedMax < COLLABORATION_MOVE_SCHEMA.version) {
    assertOutboxSchema(db, dbPath);
    db.exec(COLLABORATION_MOVE_SCHEMA.sql);
    db.prepare("insert into schema_version(version, name, checksum, applied_at) values (?, ?, ?, ?)").run(
      COLLABORATION_MOVE_SCHEMA.version,
      COLLABORATION_MOVE_SCHEMA.name,
      migrationChecksum(COLLABORATION_MOVE_SCHEMA),
      nowRfc3339(),
    );
  }
  if (appliedMax < COLLABORATION_MOVE_ROUTE_SCHEMA.version) {
    assertMoveSchema(db, dbPath);
    db.exec(COLLABORATION_MOVE_ROUTE_SCHEMA.sql);
    db.prepare("insert into schema_version(version, name, checksum, applied_at) values (?, ?, ?, ?)").run(
      COLLABORATION_MOVE_ROUTE_SCHEMA.version,
      COLLABORATION_MOVE_ROUTE_SCHEMA.name,
      migrationChecksum(COLLABORATION_MOVE_ROUTE_SCHEMA),
      nowRfc3339(),
    );
    backfillMoveRoutes(db);
  }
  if (appliedMax < COLLABORATION_MILESTONE_EFFORT_SCHEMA.version) {
    assertMoveRouteSchema(db, dbPath);
    db.exec(COLLABORATION_MILESTONE_EFFORT_SCHEMA.sql);
    db.prepare("insert into schema_version(version, name, checksum, applied_at) values (?, ?, ?, ?)").run(
      COLLABORATION_MILESTONE_EFFORT_SCHEMA.version,
      COLLABORATION_MILESTONE_EFFORT_SCHEMA.name,
      migrationChecksum(COLLABORATION_MILESTONE_EFFORT_SCHEMA),
      nowRfc3339(),
    );
  }
  // see packages/engine/src/kernel/collaboration-store.ts - // invariant: The exact v6 shape is proven before the v7 rebuild: a `catalog_entities` that already lost
  // `roadmap` (or a lane that already dropped `project_roadmaps`) without its ledger row is a partial
  // apply, and is refused instead of being re-copied.
  if (appliedMax < COLLABORATION_ROADMAP_REMOVAL_SCHEMA.version) {
    assertMilestoneEffortSchema(db, dbPath);
    db.exec(COLLABORATION_ROADMAP_REMOVAL_SCHEMA.sql);
    // see packages/engine/src/kernel/collaboration-store.ts - // note: The crash seam sits exactly on this step's own boundary: the rebuild is applied and its
    // ledger row is not, inside the ladder's one transaction.
    collaborationRoadmapRemovalGapForTest?.(db);
    db.prepare("insert into schema_version(version, name, checksum, applied_at) values (?, ?, ?, ?)").run(
      COLLABORATION_ROADMAP_REMOVAL_SCHEMA.version,
      COLLABORATION_ROADMAP_REMOVAL_SCHEMA.name,
      migrationChecksum(COLLABORATION_ROADMAP_REMOVAL_SCHEMA),
      nowRfc3339(),
    );
  }
  // see packages/engine/src/kernel/collaboration-store.ts - // invariant: The exact v7 shape is proven before the catalog leaves: a lane that already dropped a
  // catalog table (or gained `projects`) without its ledger row is a partial apply, and is refused
  // instead of being re-copied.
  if (appliedMax < COLLABORATION_CATALOG_HOME_SCHEMA.version) {
    assertCatalogSourceSchema(db, dbPath);
    db.exec(COLLABORATION_CATALOG_HOME_SCHEMA.sql);
    db.prepare("insert into schema_version(version, name, checksum, applied_at) values (?, ?, ?, ?)").run(
      COLLABORATION_CATALOG_HOME_SCHEMA.version,
      COLLABORATION_CATALOG_HOME_SCHEMA.name,
      migrationChecksum(COLLABORATION_CATALOG_HOME_SCHEMA),
      nowRfc3339(),
    );
  }
  if (appliedMax < COLLABORATION_REMOTE_BATCH_SCHEMA.version) {
    assertCatalogHomeSchema(db, dbPath);
    db.exec(COLLABORATION_REMOTE_BATCH_SCHEMA.sql);
    db.prepare("insert into schema_version(version, name, checksum, applied_at) values (?, ?, ?, ?)").run(
      COLLABORATION_REMOTE_BATCH_SCHEMA.version,
      COLLABORATION_REMOTE_BATCH_SCHEMA.name,
      migrationChecksum(COLLABORATION_REMOTE_BATCH_SCHEMA),
      nowRfc3339(),
    );
  }
  if (appliedMax < COLLABORATION_BATCH_STATE_SCHEMA.version) {
    db.exec(COLLABORATION_BATCH_STATE_SCHEMA.sql);
    db.prepare("insert into schema_version(version, name, checksum, applied_at) values (?, ?, ?, ?)").run(
      COLLABORATION_BATCH_STATE_SCHEMA.version,
      COLLABORATION_BATCH_STATE_SCHEMA.name,
      migrationChecksum(COLLABORATION_BATCH_STATE_SCHEMA),
      nowRfc3339(),
    );
  }
  // see packages/engine/src/kernel/collaboration-store.ts - // invariant: The exact v10 shape is proven before the two ledgers are rebuilt, so a lane that
  // already lost one of their catalog revisions without its ledger row refuses instead of being re-copied.
  if (appliedMax < COLLABORATION_CATALOG_FREE_SCHEMA.version) {
    assertBatchStateSchema(db, dbPath);
    db.exec(COLLABORATION_CATALOG_FREE_SCHEMA.sql);
    db.prepare("insert into schema_version(version, name, checksum, applied_at) values (?, ?, ?, ?)").run(
      COLLABORATION_CATALOG_FREE_SCHEMA.version,
      COLLABORATION_CATALOG_FREE_SCHEMA.name,
      migrationChecksum(COLLABORATION_CATALOG_FREE_SCHEMA),
      nowRfc3339(),
    );
  }
  if (appliedMax < COLLABORATION_REPOSITORY_SCOPE_SCHEMA.version) {
    assertCatalogFreeSchema(db, dbPath);
    repositoryScope = applyCollaborationRepositoryScope(db, dbPath);
    db.prepare("insert into schema_version(version, name, checksum, applied_at) values (?, ?, ?, ?)").run(
      COLLABORATION_REPOSITORY_SCOPE_SCHEMA.version,
      COLLABORATION_REPOSITORY_SCOPE_SCHEMA.name,
      migrationChecksum(COLLABORATION_REPOSITORY_SCOPE_SCHEMA),
      nowRfc3339(),
    );
  }
  if (appliedMax < COLLABORATION_GITHUB_PROVIDER_SCHEMA.version) {
    assertRepositoryScopeSchema(db, dbPath);
    applyCollaborationGitHubProvider(db, dbPath);
    db.prepare("insert into schema_version(version, name, checksum, applied_at) values (?, ?, ?, ?)").run(
      COLLABORATION_GITHUB_PROVIDER_SCHEMA.version,
      COLLABORATION_GITHUB_PROVIDER_SCHEMA.name,
      migrationChecksum(COLLABORATION_GITHUB_PROVIDER_SCHEMA),
      nowRfc3339(),
    );
  }
  if (appliedMax < COLLABORATION_LIGHTWEIGHT_SCHEMA.version) {
    assertGitHubProviderSchema(db, dbPath);
    applyCollaborationLightweight(db, dbPath);
    db.prepare("insert into schema_version(version, name, checksum, applied_at) values (?, ?, ?, ?)").run(
      COLLABORATION_LIGHTWEIGHT_SCHEMA.version,
      COLLABORATION_LIGHTWEIGHT_SCHEMA.name,
      migrationChecksum(COLLABORATION_LIGHTWEIGHT_SCHEMA),
      nowRfc3339(),
    );
  }
  assertCurrentSchema(db, dbPath);
  db.exec(ISSUE_MOVES_BLOCKING_SOURCE_ISSUE_INDEX_SQL);
  return { fromVersion: appliedMax, issuesBackfilled, repositoryScope };
}

/**
 * `mstar store upgrade --operator <name>` for the collaboration lane: the ONLY
 * way an admitted older lane advances to the current schema. Ordinary reads
 * never migrate.
 *
 * The whole ladder runs in one `BEGIN IMMEDIATE`: the applied set is re-read
 * inside the transaction, each recorded predecessor checksum must equal this
 * build's own immutable migration body, the lane's current layout must be
 * exactly the declared one (a partial or damaged lane refuses instead of being
 * "repaired"), the next DDL and the per-row `IssueRef` backfill run together,
 * the resulting layout is verified, and only then is the ledger row appended.
 * A crash therefore leaves the predecessor's bytes: replaying the same verb
 * revalidates and commits, while a half-applied schema refuses.
 */
export async function upgradeCollaborationStore(
  context: StoreContext,
  operator: string,
): Promise<CollaborationUpgradeReceipt> {
  assertStoreRuntimeSupported();
  if (typeof operator !== "string" || operator.trim() === "") {
    throw new StoreError(
      "store.attestation-invalid",
      "A collaboration upgrade records the operator who ran it; pass a non-empty --operator <name>. Nothing was modified.",
    );
  }
  const location = resolveCollaborationLocation(context);
  const dbPath = location.dbPath;
  const timeout = busyTimeoutMs();
  assertAdmittedTarget(dbPath);
  if (!existsSync(dbPath)) throw notInitialized(dbPath);
  await assertControlCheckoutScope(context, location);
  const binding = readCollaborationBinding(context);

  const db = await connectAt(dbPath, "write", timeout, { noCreate: true, keepJournalMode: true }).catch(
    (error: unknown) => {
      if (!existsSync(dbPath)) throw notInitialized(dbPath);
      throw error;
    },
  );
  try {
    db.exec("begin immediate");
    try {
      const current = COLLABORATION_MIGRATIONS[COLLABORATION_MIGRATIONS.length - 1]!.version;
      const meta = readMeta(db);
      if (meta.repoKey !== location.repoKey || meta.mode !== location.mode) {
        throw staleBinding(dbPath, meta, `this checkout's ${location.repoKey} (${location.mode})`);
      }
      const owned =
        binding !== null &&
        binding.state === "active" &&
        binding.repoKey === meta.repoKey &&
        binding.mode === meta.mode &&
        binding.storeId === meta.storeId &&
        binding.epoch === meta.epoch;
      if (!owned) {
        throw staleBinding(
          dbPath,
          meta,
          binding === null || binding.state !== "active"
            ? "a finalized binding this checkout does not hold"
            : `${binding.repoKey} (${binding.mode}) store ${binding.storeId} epoch ${String(binding.epoch)}`,
        );
      }
      const receipt = (
        fromVersion: number,
        issuesBackfilled: number,
        repositoryScope: CollaborationRepositoryScopeReceipt | null,
      ): CollaborationUpgradeReceipt => ({
        version: 1,
        fromVersion,
        toVersion: current,
        storeId: meta.storeId,
        epoch: meta.epoch,
        issuesBackfilled,
        repositoryScope,
      });
      const ladder = applyCollaborationLadder(db, dbPath);
      if (ladder.fromVersion === current) {
        db.exec("commit");
        return receipt(current, 0, null);
      }
      db.prepare(
        "insert into collaboration_operations(key_space, operation_id, request_hash, result_json, committed_at) " +
          "values ('standalone', ?, ?, ?, ?)",
      ).run(
        `upgrade:collaboration:${String(current)}:${meta.storeId}:${String(meta.epoch)}`,
        migrationChecksum(COLLABORATION_OUTBOX_SCHEMA),
        JSON.stringify({
          version: 1,
          operator: operator.trim(),
          fromVersion: ladder.fromVersion,
          toVersion: current,
          storeId: meta.storeId,
          epoch: meta.epoch,
          issuesBackfilled: ladder.issuesBackfilled,
          repositoryScope: ladder.repositoryScope,
        }),
        nowRfc3339(),
      );
      assertSelectionUnchanged(context, location);
      db.exec("commit");
      return receipt(ladder.fromVersion, ladder.issuesBackfilled, ladder.repositoryScope);
    } catch (error) {
      try {
        db.exec("rollback");
      } catch {
      }
      throw error instanceof StoreError ? error : asRefusal(dbPath, error);
    }
  } finally {
    try {
      db.close();
    } catch {
    }
  }
}

/**
 * Read-only readiness gate for `store upgrade`, before any schema or
 * collaboration write: the lane must be ACTIVE, no newer than this build's
 * schema, and hold no unsettled journal. The recorded generation is read
 * directly because an ordinary lane read refuses a pre-current schema — the
 * very state this gate has to classify.
 */
export async function assertCollaborationUpgradeReady(context: StoreContext): Promise<void> {
  const location = resolveCollaborationLocation(context);
  if (location.mode === "remote" || !existsSync(location.dbPath)) return;
  assertAdmittedTarget(location.dbPath);
  const db = await connectAt(location.dbPath, "read", busyTimeoutMs(), { noCreate: true, keepJournalMode: true });
  try {
    const tables = tableNamesOn(db);
    const meta = tables.has("collaboration_meta")
      ? (db.prepare("select authority_state from collaboration_meta where id = 1").get() as
          | { authority_state?: unknown }
          | undefined)
      : undefined;
    const state = typeof meta?.authority_state === "string" ? meta.authority_state : "missing";
    const current = COLLABORATION_MIGRATIONS[COLLABORATION_MIGRATIONS.length - 1]!.version;
    const recorded = tables.has("schema_version")
      ? (db.prepare("select max(version) as n from schema_version").get() as { n?: unknown } | undefined)?.n
      : 0;
    const pending = tables.has("catalog_operations")
      ? (db
          .prepare(
            "select operation_id from catalog_operations where phase in ('prepared','execution-written') order by operation_id",
          )
          .all() as Array<{ operation_id?: unknown }>).map((row) => String(row.operation_id))
      : [];
    if (state !== "active") {
      throw new StoreError(
        "collaboration.not-active",
        `The collaboration lane at ${location.dbPath} is ${state}, not ACTIVE. Publish it with its own activation verb ` +
          `before running "mstar store upgrade". Nothing was written.`,
      );
    }
    if (typeof recorded === "number" && recorded > current) {
      throw new StoreError(
        "collaboration.upgrade-required",
        `The collaboration lane records schema ${String(recorded)}, newer than this build's ${String(current)}. ` +
          `Upgrade the harness; nothing was written.`,
      );
    }
    if (pending.length > 0) {
      throw new StoreError(
        "collaboration.cutover-not-quiescent",
        `The collaboration lane still holds unsettled journal row(s): ${pending.map((id) => `catalog operation ${id}`).join(", ")}. ` +
          `Settle each one with the release that wrote it (an earlier build's "mstar catalog reconcile --abort --operation-id <id>" ` +
          `or "mstar catalog purge-registration"), then re-run "mstar store upgrade". Nothing was written.`,
        { operations: pending },
      );
    }
  } finally {
    db.close();
  }
}

/**
 * note: The public upgrade's collaboration half: `store upgrade` advances an EXISTING
 * admitted old lane through the v2 migration before any current-only admission
 * runs. A missing lane is the fresh-bootstrap path (the caller creates it
 * complete) and a remote checkout's cache is created by `remote bind`, so both
 * answer `null` without touching anything.
 */
export async function upgradeExistingCollaborationStore(
  context: StoreContext,
  operator: string,
): Promise<CollaborationUpgradeReceipt | null> {
  const location = resolveCollaborationLocation(context);
  if (location.mode === "remote" || !existsSync(location.dbPath)) return null;
  return upgradeCollaborationStore(context, operator);
}

export async function admitCollaborationImage(
  location: CollaborationLocation,
  imagePath: string,
): Promise<CollaborationAuthority> {
  assertStoreRuntimeSupported();
  assertAdmittedTarget(imagePath);
  const db = await connectAt(imagePath, "read", busyTimeoutMs());
  try {
    return admit(db, { ...location, dbPath: imagePath }, undefined, "any");
  } finally {
    db.close();
  }
}

/**
 * Run the canonical private-path admission for this scope's target BEFORE a
 * caller creates anything: the private, link-free storage namespace and the
 * regular-file target are the same rules every open applies, so a restore never
 * stages bytes through a redirected ancestor (or beside a symlinked target) that
 * the later authority read would refuse.
 */
export function assertCollaborationTargetAdmission(location: CollaborationLocation): void {
  assertStoreRuntimeSupported();
  if (location.mode === "remote") remoteLaneRefusal();
  assertAdmittedTarget(location.dbPath);
}

/**
 * The recorded binding of ONE control checkout to the repository authority it
 * uses: the derived scope (repository key and mode), the authority's own store
 * identity and the epoch this checkout was last bound to. It is the local
 * counterpart of the lane's `collaboration_meta`, persisted beside the harness
 * so a checkout cannot be silently re-routed to another repository by an origin
 * change, and an unfenced legacy owner is refused before any I/O.
 *
 * A `remote` scope records v3 instead: the checked selector commit and
 * generation it is bound to, never provider tuples (those live in the trusted
 * selector). `storeId`/`epoch` stay the private cache identity.
 */
export type CollaborationBinding =
  | Readonly<{
      version: 2;
      state: "claimed" | "active";
      repoKey: string;
      mode: "local" | "mirror";
      storeId: string;
      epoch: number;
      boundAt: string;
    }>
  | Readonly<{
      version: 3;
      state: "active";
      repoKey: string;
      mode: "remote";
      selectorCommit: string;
      generation: number;
      storeId: string;
      epoch: number;
      boundAt: string;
    }>;

function bindingPath(context: StoreContext): string {
  return join(context.harnessDir, COLLABORATION_BINDING_FILE);
}

const SELECTOR_COMMIT = /^(?:[0-9a-f]{40}|[0-9a-f]{64})$/;

function malformedBinding(context: StoreContext): never {
  throw new StoreError(
    "collaboration.stale-binding",
    `The collaboration binding at ${bindingPath(context)} is malformed, so this checkout cannot be proven to belong to the ` +
      `authority it would use. Re-record it deliberately with the supported authority verb (store init / store collaboration adopt) ` +
      `or restore the recorded binding; nothing was read or modified.`,
  );
}

/** The recorded binding, or `null` for a checkout that has never been bound (a replacement clone). */
export function readCollaborationBinding(context: StoreContext): CollaborationBinding | null {
  let text: string;
  try {
    text = readFileSync(bindingPath(context), "utf8");
  } catch (error) {
    const code = error !== null && typeof error === "object" && "code" in error ? String(error.code) : "";
    if (code === "ENOENT") return null;
    throw new StoreError(
      "collaboration.stale-binding",
      `The collaboration binding at ${bindingPath(context)} exists but cannot be read (${code || "unknown"}); this checkout ` +
        `cannot be proven to belong to the authority it would use, so it is never treated as fresh. Repair the file or ` +
        `re-record the binding with the supported authority verb. Nothing was modified.`,
    );
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch {
    throw new StoreError(
      "collaboration.stale-binding",
      `The collaboration binding at ${bindingPath(context)} is not readable JSON; this checkout cannot be proven to belong ` +
        `to the authority it would use, so it is never treated as a fresh clone. Repair the file or re-record the binding ` +
        `with the supported authority verb. Nothing was modified.`,
    );
  }
  if (parsed === null || typeof parsed !== "object" || Array.isArray(parsed)) malformedBinding(context);
  const body = parsed as Record<string, unknown>;
  const common =
    typeof body.repoKey === "string" &&
    typeof body.storeId === "string" &&
    typeof body.epoch === "number" &&
    Number.isSafeInteger(body.epoch) &&
    body.epoch > 0;
  const validV2 =
    body.version === 2 &&
    (body.state === "claimed" || body.state === "active") &&
    (body.mode === "local" || body.mode === "mirror") &&
    common;
  const validV3 =
    body.version === 3 &&
    body.state === "active" &&
    body.mode === "remote" &&
    typeof body.selectorCommit === "string" &&
    SELECTOR_COMMIT.test(body.selectorCommit) &&
    typeof body.generation === "number" &&
    Number.isSafeInteger(body.generation) &&
    body.generation > 0 &&
    common;
  if (!validV2 && !validV3) malformedBinding(context);
  return { ...(body as CollaborationBinding), boundAt: typeof body.boundAt === "string" ? body.boundAt : "" };
}

/** Persist this checkout's binding. Atomic replace; the file carries no authority bytes. */
export function writeCollaborationBinding(
  context: StoreContext,
  authority: Pick<CollaborationAuthority, "repoKey" | "mode" | "storeId" | "epoch"> & { binding?: "claimed" | "active" },
): void {
  const mode = localBindingMode(authority.mode);
  const path = bindingPath(context);
  mkdirSync(dirname(path), { recursive: true });
  const body: CollaborationBinding = {
    version: 2,
    state: authority.binding ?? "active",
    repoKey: authority.repoKey,
    mode,
    storeId: authority.storeId,
    epoch: authority.epoch,
    boundAt: nowRfc3339(),
  };
  const tmp = join(dirname(path), `.${basename(path)}.${process.pid}.${randomUUID()}.tmp`);
  try {
    writeFileSync(tmp, `${JSON.stringify(body, null, 2)}\n`, { mode: 0o600 });
    renameSync(tmp, path);
  } finally {
    rmSync(tmp, { force: true });
  }
}

function bindingClaimPath(context: StoreContext): string {
  return join(context.harnessDir, "collaboration-binding.claim.json");
}

/**
 * An interrupted attempt's claim: the generation it intended to publish. It is
 * kept OUTSIDE the primary binding, so a refused or crashed activation never
 * overwrites the checkout's real binding; only a proven claim is promoted.
 */
export type BindingClaim = Readonly<{
  version: 1;
  repoKey: string;
  mode: CollaborationMode;
  storeId: string;
  epoch: number;
  claimedAt: string;
}>;

/** The recorded attempt claim, or `null`. A malformed claim is evidence of a damaged attempt, never a binding. */
export function readBindingClaim(context: StoreContext): BindingClaim | null {
  let parsed: unknown;
  try {
    parsed = JSON.parse(readFileSync(bindingClaimPath(context), "utf8"));
  } catch {
    return null;
  }
  if (parsed === null || typeof parsed !== "object") return null;
  const claim = parsed as Record<string, unknown>;
  if (
    claim.version !== 1 ||
    typeof claim.repoKey !== "string" ||
    (claim.mode !== "local" && claim.mode !== "mirror") ||
    typeof claim.storeId !== "string" ||
    typeof claim.epoch !== "number"
  ) {
    return null;
  }
  return {
    version: 1,
    repoKey: claim.repoKey,
    mode: claim.mode,
    storeId: claim.storeId,
    epoch: claim.epoch,
    claimedAt: typeof claim.claimedAt === "string" ? claim.claimedAt : "",
  };
}

/** Remove this attempt's claim once its generation is finalized. */
export function clearBindingClaim(context: StoreContext): void {
  try {
    rmSync(bindingClaimPath(context), { force: true });
  } catch {
  }
}

/** Write this attempt's claim and return the rollback that removes it. Never touches the primary binding. */
export function beginBindingClaim(
  context: StoreContext,
  authority: Pick<CollaborationAuthority, "repoKey" | "mode" | "storeId" | "epoch">,
): () => void {
  const path = bindingClaimPath(context);
  mkdirSync(dirname(path), { recursive: true });
  const body: BindingClaim = {
    version: 1,
    repoKey: authority.repoKey,
    mode: authority.mode,
    storeId: authority.storeId,
    epoch: authority.epoch,
    claimedAt: nowRfc3339(),
  };
  const tmp = join(dirname(path), `.${basename(path)}.${process.pid}.${randomUUID()}.tmp`);
  try {
    writeFileSync(tmp, `${JSON.stringify(body, null, 2)}\n`, { mode: 0o600 });
    renameSync(tmp, path);
  } finally {
    rmSync(tmp, { force: true });
  }
  return () => {
    try {
      rmSync(path, { force: true });
      syncDirectoryEntry(dirname(path));
    } catch {
    }
  };
}

type RecordedLineage = Readonly<{
  kind: "cutover" | "activation" | "restore" | "creation";
  operationId: string;
  storeId: string;
  epoch: number;
}>;

function recordedLineage(db: StoreDb): RecordedLineage[] {
  const lineage: RecordedLineage[] = [];
  const tables = tableNamesOn(db);
  if (tables.has("cutover_publications")) {
    for (const row of db
      .prepare(
        "select manifest_id, target_store_id, target_epoch from cutover_publications where phase = 'active'",
      )
      .all() as Array<Record<string, unknown>>) {
      if (typeof row.manifest_id !== "string" || typeof row.target_store_id !== "string" || typeof row.target_epoch !== "number") continue;
      lineage.push({
        kind: "cutover",
        operationId: `cutover:${row.manifest_id}`,
        storeId: row.target_store_id,
        epoch: row.target_epoch,
      });
    }
  }
  if (tables.has("collaboration_operations")) {
    const rows = db
      .prepare(
        "select operation_id, result_json from collaboration_operations where key_space = 'standalone' and " +
          "(operation_id like 'migration:activated:%' or operation_id like 'restore:%' or operation_id like 'creation:%')",
      )
      .all() as Array<Record<string, unknown>>;
    for (const row of rows) {
      if (typeof row.operation_id !== "string" || typeof row.result_json !== "string") continue;
      let parsed: unknown;
      try {
        parsed = JSON.parse(row.result_json);
      } catch {
        continue;
      }
      if (parsed === null || typeof parsed !== "object") continue;
      const record = parsed as Record<string, unknown>;
      if (row.operation_id.startsWith("restore:")) {
        const authority = record.authority;
        if (authority === null || typeof authority !== "object") continue;
        const restored = authority as Record<string, unknown>;
        if (typeof restored.storeId !== "string" || typeof restored.epoch !== "number") continue;
        lineage.push({ kind: "restore", operationId: row.operation_id, storeId: restored.storeId, epoch: restored.epoch });
        continue;
      }
      if (typeof record.storeId !== "string" || typeof record.epoch !== "number") continue;
      lineage.push({
        kind: row.operation_id.startsWith("creation:") ? "creation" : "activation",
        operationId: row.operation_id,
        storeId: record.storeId,
        epoch: record.epoch,
      });
    }
  }
  return lineage;
}

/** The outcome of the explicit adoption verb: the served authority and the binding it records. */
export type CollaborationAdoption = Readonly<{
  version: 1;
  adopted: boolean;
  authority: CollaborationAuthority;
  binding: CollaborationBinding;
  lineage: RecordedLineage;
}>;

async function readAdoptionSnapshot(location: CollaborationLocation): Promise<{
  authority: CollaborationAuthority;
  lineage: RecordedLineage[];
}> {
  assertStoreRuntimeSupported();
  assertAdmittedTarget(location.dbPath);
  if (!existsSync(location.dbPath)) throw notInitialized(location.dbPath);
  const db = await connectAt(location.dbPath, "read", busyTimeoutMs());
  try {
    const appliedMax = validateCollaborationMigrations(readAppliedMigrations(db, false));
    assertVersionInventory(db, location.dbPath, appliedMax);
    const meta = readMeta(db);
    if (meta.repoKey !== location.repoKey || meta.mode !== location.mode) {
      throw staleBinding(location.dbPath, meta, `this checkout's ${location.repoKey} (${location.mode})`);
    }
    const authority: CollaborationAuthority = { ...meta, schemaVersion: appliedMax };
    return { authority, lineage: authority.state === "active" ? recordedLineage(db) : [] };
  } catch (error) {
    throw asRefusal(location.dbPath, error);
  } finally {
    db.close();
  }
}

/**
 * `store collaboration adopt` — the ONLY supported way a replacement clone (or any
 * other bound-less checkout) acquires an existing ACTIVE authority's binding.
 *
 * It mutates NO collaboration data: it reads the canonical scope, the lane's
 * metadata and the lane's recorded publication lineage (cutover publication or
 * file-era activation phase row), and writes nothing but this checkout's binding.
 * A unique lineage matching the live store AND epoch may bind; a missing,
 * ambiguous or mismatched lineage, a foreign checkout, a staged authority, or an
 * expectation that disagrees with the live store refuses WITHOUT writing or
 * overwriting anything. A recorded claim is never promoted unless it names exactly
 * that proven generation. Repeating the verb against the same binding is
 * idempotent.
 */
export async function adoptCollaborationBinding(
  context: StoreContext,
  options: { expectStoreId?: string } = {},
): Promise<CollaborationAdoption> {
  const location = resolveCollaborationLocation(context);
  if (location.mode === "remote") remoteLaneRefusal();
  await assertControlCheckoutScope(context, location);
  const binding = readCollaborationBinding(context);
  if (binding !== null && binding.repoKey !== location.repoKey) {
    throw new StoreError(
      "collaboration.stale-binding",
      `This checkout is bound to repository ${binding.repoKey} (${binding.mode}), not the resolved ${location.repoKey} ` +
        `(${location.mode}); a retargeted checkout is never re-bound by adoption. Nothing was written.`,
    );
  }

  const snapshot = await readAdoptionSnapshot(location);
  const authority = snapshot.authority;
  if (authority.state !== "active") {
    throw new StoreError(
      "collaboration.not-active",
      `The collaboration authority at ${location.dbPath} is ${authority.state}; adoption binds a checkout to an ACTIVE ` +
        `authority only. Publish it with its recorded activation first. Nothing was written.`,
    );
  }
  if (options.expectStoreId !== undefined && options.expectStoreId !== authority.storeId) {
    throw new StoreError(
      "collaboration.stale-binding",
      `The live authority at ${location.dbPath} is store ${authority.storeId}, not the expected ${options.expectStoreId}; ` +
        `adoption refuses rather than binding the wrong generation. Nothing was written.`,
      // see packages/commands/src/refusal-recovery.ts (store.restore-without-authority) — this refusal is the only
      // reader that knows the live generation; the observed id travels in its own details.
      { store_id: authority.storeId, expected_store_id: options.expectStoreId },
    );
  }
  const kindPriority = ["restore", "activation", "creation", "cutover"] as const;
  const live = snapshot.lineage
    .filter((entry) => entry.storeId === authority.storeId && entry.epoch === authority.epoch)
    .sort((a, b) => kindPriority.indexOf(a.kind) - kindPriority.indexOf(b.kind));
  const proven = live[0];
  if (proven === undefined) {
    const generations = [...new Set(snapshot.lineage.map((entry) => `${entry.storeId}:${entry.epoch}`))];
    if (generations.length > 1) {
      throw new StoreError(
        "collaboration.stale-binding",
        `The lane at ${location.dbPath} records publications for more than one generation (${generations.join(", ")}) but ` +
          `none of them is the live store ${authority.storeId} epoch ${authority.epoch}, so its provenance is ambiguous and ` +
          `no checkout adopts it. Inspect it with mstar harness paths. Nothing was written.`,
      );
    }
    throw new StoreError(
      "collaboration.stale-binding",
      `The ACTIVE authority at ${location.dbPath} (store ${authority.storeId}, epoch ${authority.epoch}) has no recorded ` +
        `publication lineage naming that exact generation, so no checkout can adopt it. Re-run the activation that published ` +
        `it. Nothing was written.`,
    );
  }
  const claim = readBindingClaim(context);
  if (claim !== null && (claim.storeId !== authority.storeId || claim.epoch !== authority.epoch)) {
    throw new StoreError(
      "collaboration.stale-binding",
      `An interrupted claim in this checkout names store ${claim.storeId} epoch ${claim.epoch}, which is not the proven ` +
        `generation ${authority.storeId} epoch ${authority.epoch}; the claim is never promoted or replaced by adoption. ` +
        `Finish that attempt or remove the claim deliberately. Nothing was written.`,
    );
  }
  if (binding !== null && binding.state === "active") {
    if (binding.storeId !== authority.storeId) {
      throw new StoreError(
        "collaboration.stale-binding",
        `This checkout is already bound to authority store ${binding.storeId}, not the live ${authority.storeId}; adoption ` +
          `never overwrites a binding. Inspect the checkout with mstar harness paths. Nothing was written.`,
      );
    }
    if (claim !== null) clearBindingClaim(context);
    return { version: 1, adopted: false, authority, binding, lineage: proven };
  }
  writeCollaborationBinding(context, {
    repoKey: location.repoKey,
    mode: location.mode,
    storeId: authority.storeId,
    epoch: authority.epoch,
    binding: "active",
  });
  if (claim !== null) clearBindingClaim(context);
  return {
    version: 1,
    adopted: true,
    authority,
    binding: {
      version: 2,
      state: "active",
      repoKey: location.repoKey,
      mode: localBindingMode(location.mode),
      storeId: authority.storeId,
      epoch: authority.epoch,
      boundAt: "",
    },
    lineage: proven,
  };
}

function executionProbeRefusal(dbPath: string, error: unknown): StoreError {
  return new StoreError(
    "collaboration.unreadable",
    `The execution store at ${dbPath} exists but cannot be inspected, so it cannot be proven to hold no legacy ` +
      `collaboration rows: ${error instanceof Error ? error.message : String(error)} Repair that store ` +
      `(mstar store upgrade) or complete the reviewed collaboration cutover on the 5.x release line described in ` +
      `docs/migration-6.0.md before using the repository lane. Nothing was read or modified.`,
  );
}

function executionStorePresence(dbPath: string): "absent" | "regular" | "unusable" {
  try {
    return lstatSync(dbPath).isFile() ? "regular" : "unusable";
  } catch (error) {
    if (error !== null && typeof error === "object" && "code" in error && error.code === "ENOENT") return "absent";
    return "unusable";
  }
}

function legacyOwnerRefusal(held: readonly string[], cause?: string): StoreError {
  return new StoreError(
    "collaboration.cutover-required",
    `This checkout still owns a combined store with collaboration rows (${held.join(", ")}), so it is not the ` +
      `authority's owner: complete the reviewed collaboration cutover on the 5.x release line described in ` +
      `docs/migration-6.0.md before using the repository lane.` +
      (cause === undefined ? " Nothing was read or modified." : ` The remaining inspection then failed (${cause}); nothing was modified.`),
  );
}

async function assertNoLegacyCollaborationOwner(context: StoreContext, ownershipProven: boolean): Promise<void> {
  const dbPath = storeDbPath(context);
  const presence = executionStorePresence(dbPath);
  if (presence === "absent") return;
  if (presence === "unusable") {
    if (ownershipProven) return;
    throw executionProbeRefusal(dbPath, "the store path is not a readable regular store file");
  }
  let probe: StoreDb;
  try {
    probe = await connectAt(dbPath, "read", busyTimeoutMs());
  } catch (error) {
    if (executionStorePresence(dbPath) === "absent") return;
    if (error instanceof StoreError && error.code === "store.busy") throw error;
    if (ownershipProven) return;
    throw executionProbeRefusal(dbPath, error);
  }
  const observed: string[] = [];
  try {
    try {
      validateAppliedMigrations(readAppliedMigrations(probe, false));
    } catch (error) {
      if (
        error instanceof StoreError &&
        (error.code === "store.schema-unsupported" || error.code === "store.schema-drift")
      ) {
        // Disposable execution state: when the ACTIVE lane's finalized binding
        // proves this checkout owns the collaboration domain, an execution
        // generation this build cannot validate is not a reachable legacy owner.
        // Without that proof the refuse-and-report path stands.
        // see packages/engine/src/kernel/store-db.ts
        if (ownershipProven) return;
        throw error;
      }
    }
    if (readCollaborationFence(probe) !== null) return;
    const held = heldCollaborationTables(probe, (table) => observed.push(table));
    if (held.length === 0) return;
    throw legacyOwnerRefusal(held);
  } catch (error) {
    if (error instanceof StoreError) throw error;
    if (observed.length > 0) throw legacyOwnerRefusal(observed, `${error instanceof Error ? error.message : String(error)}`);
    if (ownershipProven) return;
    throw executionProbeRefusal(dbPath, error);
  } finally {
    probe.close();
  }
}

function remoteLaneRefusal(): never {
  throw new StoreError(
    "collaboration.mode-unavailable",
    `This repository selects remote collaboration from the checked selector, where the provider is the authority and ` +
      `this checkout's database is only a verified cache. Local issue and ledger rows never stand in for it, ` +
      `so this local domain entry refuses; remote reads and observations use the remote boundary ` +
      `("mstar store collaboration remote status|bind|observe"). Nothing was read or created.`,
  );
}

/**
 * note: The canonical lane as a LOCAL/MIRROR predecessor: what a reviewed
 * local/mirror -> remote transition retires. `null` means the path holds no lane
 * (fresh scope, or an already-retired replay) or already a remote cache.
 */
export type LocalPredecessorLane = Readonly<{
  mode: "local" | "mirror";
  storeId: string;
  epoch: number;
  state: "staged" | "active";
  schemaVersion: number;
}>;

/**
 * note: Read the canonical path as a predecessor WITHOUT admitting it as this checkout's
 * lane: a remote selection cannot admit a local/mirror record, and the transition
 * must inspect it before retiring it. A foreign repository key refuses here so no
 * rename ever touches another scope's bytes.
 */
export async function readLocalPredecessorLane(location: CollaborationLocation): Promise<LocalPredecessorLane | null> {
  assertStoreRuntimeSupported();
  assertAdmittedTarget(location.dbPath);
  if (!existsSync(location.dbPath)) return null;
  const db = await connectAt(location.dbPath, "read", busyTimeoutMs());
  try {
    const schemaVersion = validateCollaborationMigrations(readAppliedMigrations(db, false));
    const meta = readMeta(db);
    if (meta.repoKey !== location.repoKey) {
      throw staleBinding(location.dbPath, meta, `this checkout's ${location.repoKey} (${location.mode})`);
    }
    if (meta.mode === "remote") return null;
    return { mode: meta.mode, storeId: meta.storeId, epoch: meta.epoch, state: meta.state, schemaVersion };
  } finally {
    db.close();
  }
}

/**
 * note: The mode one lane path RECORDS, or `null` when the path holds no readable lane. Deliberately
 * narrow: a destination addressed by `repoKey` is only CLASSIFIED here, so a damaged or older lane is
 * that lane's own refusal when some path actually opens it, never a verdict guessed by this reader.
 */
export async function readLaneMode(location: CollaborationLocation): Promise<CollaborationMode | null> {
  assertStoreRuntimeSupported();
  assertAdmittedTarget(location.dbPath);
  if (!existsSync(location.dbPath)) return null;
  const db = await connectAt(location.dbPath, "read", busyTimeoutMs());
  try {
    const row = db.prepare("select mode from collaboration_meta where id = 1").get() as { mode?: unknown } | undefined;
    const mode = row?.mode;
    return mode === "local" || mode === "mirror" || mode === "remote" ? mode : null;
  } catch {
    return null;
  } finally {
    db.close();
  }
}

/** note: Where one retired predecessor's bytes are preserved: beside the lane, outside every read path. */
export function localPredecessorRetiredPath(
  location: CollaborationLocation,
  identity: { storeId: string; epoch: number },
): string {
  return join(dirname(location.dbPath), `collaboration.retired-${identity.storeId}-${String(identity.epoch)}.db`);
}

let localPredecessorPublicationGapForTest: (() => void | Promise<void>) | undefined;
export function setLocalPredecessorPublicationGapForTest(
  callback: (() => void | Promise<void>) | undefined,
): void {
  localPredecessorPublicationGapForTest = callback;
}

/**
 * invariant: Retire the matched predecessor under write exclusion. The lane is proved to
 * be exactly this record (repository key, mode, store id, epoch) inside a
 * `BEGIN IMMEDIATE`, then MOVED beside itself without ever replacing an image:
 * a hard link creates the preserved name only if it is still free, and the
 * canonical name is removed after it. Its rows survive as inaccessible history
 * and the canonical name is free for the verified cache.
 *
 * The checked selector is re-proved immediately before the move, inside the
 * caller's transition exclusion: a selector that moved (or was deleted) while
 * this verb waited leaves the canonical predecessor untouched, so the later
 * cache transaction can never be the first step that notices the drift.
 *
 * A replay after a crash between the link and the unlink finds both names on
 * one inode and completes the move; a preserved image of other bytes, or a
 * vanished predecessor with no retired image, refuses so a lost authority is
 * never re-created from nothing and history is never overwritten.
 */
export async function retireLocalPredecessorLane(
  context: StoreContext,
  location: CollaborationLocation,
  predecessor: LocalPredecessorLane,
): Promise<string> {
  assertStoreRuntimeSupported();
  assertAdmittedTarget(location.dbPath);
  const retiredPath = localPredecessorRetiredPath(location, predecessor);
  if (!existsSync(location.dbPath)) {
    if (existsSync(retiredPath)) return retiredPath;
    throw new StoreError(
      "collaboration.stale-binding",
      `The recorded ${predecessor.mode} predecessor lane at ${location.dbPath} is missing and has no retired image, so ` +
        `this checkout cannot prove it supersedes that authority. Restore the lane or resolve the transition again; ` +
        `nothing was changed.`,
    );
  }
  if (existsSync(retiredPath)) {
    const source = statSync(location.dbPath);
    const preserved = statSync(retiredPath);
    if (source.dev === preserved.dev && source.ino === preserved.ino) {
      assertSelectionUnchanged(context, location);
      try {
        unlinkSync(location.dbPath);
        syncDirectoryEntry(dirname(location.dbPath));
      } catch (error) {
        throw barrierRefusal(location.dbPath, error);
      }
      return retiredPath;
    }
    throw new StoreError(
      "collaboration.stale-binding",
      `A preserved ${predecessor.mode} predecessor image already exists at ${retiredPath}; it is never overwritten. ` +
        `Inspect the transition before repeating it; nothing was changed.`,
    );
  }
  const before = statSync(location.dbPath);
  const db = await connectAt(location.dbPath, "write", busyTimeoutMs(), { noCreate: true, keepJournalMode: true });
  try {
    db.exec("begin immediate");
    try {
      validateCollaborationMigrations(readAppliedMigrations(db, false));
      const meta = readMeta(db);
      if (
        meta.repoKey !== location.repoKey ||
        meta.mode !== predecessor.mode ||
        meta.storeId !== predecessor.storeId ||
        meta.epoch !== predecessor.epoch ||
        meta.state !== predecessor.state
      ) {
        throw staleBinding(
          location.dbPath,
          meta,
          `the recorded predecessor ${predecessor.mode} store ${predecessor.storeId} epoch ${String(predecessor.epoch)}`,
        );
      }
      db.exec("commit");
    } catch (error) {
      try {
        db.exec("rollback");
      } catch {
      }
      throw error instanceof StoreError ? error : asRefusal(location.dbPath, error);
    }
  } finally {
    try {
      db.close();
    } catch {
    }
  }
  const after = statSync(location.dbPath);
  if (after.ino !== before.ino) {
    throw staleBinding(
      location.dbPath,
      { repoKey: location.repoKey, mode: predecessor.mode, storeId: predecessor.storeId, epoch: predecessor.epoch },
      `the predecessor lane this transition proved`,
    );
  }
  assertSelectionUnchanged(context, location);
  if (statSync(location.dbPath).ino !== after.ino) {
    throw staleBinding(
      location.dbPath,
      { repoKey: location.repoKey, mode: predecessor.mode, storeId: predecessor.storeId, epoch: predecessor.epoch },
      `the predecessor lane this transition proved`,
    );
  }
  await localPredecessorPublicationGapForTest?.();
  try {
    linkSync(location.dbPath, retiredPath);
  } catch (error) {
    if ((error as { code?: string }).code === "EEXIST") {
      throw new StoreError(
        "collaboration.stale-binding",
        `A preserved ${predecessor.mode} predecessor image appeared at ${retiredPath} while this transition was retiring ` +
          `the lane; it is never replaced. Inspect the transition before repeating it; nothing was changed.`,
      );
    }
    throw unreadable(
      location.dbPath,
      `its preserved predecessor image could not be published (${publicationCause(error)})`,
    );
  }
  try {
    unlinkSync(location.dbPath);
    syncDirectoryEntry(dirname(location.dbPath));
  } catch (error) {
    throw barrierRefusal(location.dbPath, error);
  }
  return retiredPath;
}

/**
 * note: Admission options for opening the remote cache. A draining selector keeps
 * serving its PINNED previous binding so reads stay possible until the successor binds.
 */
export type RemoteCacheAdmission = Readonly<{
  previousDuringDraining?: boolean;
}>;

function drainingPreviousBinding(
  location: CollaborationLocation,
  binding: CollaborationBinding,
  admission: RemoteCacheAdmission,
): boolean {
  if (admission.previousDuringDraining !== true || binding.version !== 3) return false;
  const selection = location.selection;
  const previous = selection?.previous ?? null;
  return (
    selection?.phase === "draining" &&
    previous !== null &&
    previous.mode === "remote" &&
    binding.repoKey === location.repoKey &&
    binding.mode === location.mode &&
    binding.selectorCommit === previous.selectorCommit &&
    binding.generation === previous.generation
  );
}

function remoteCacheScope(
  context: StoreContext,
  resolved?: { location: CollaborationLocation; binding: CollaborationBinding },
  options: RemoteCacheAdmission = {},
): { location: CollaborationLocation; binding: CollaborationBinding } {
  const location = resolved?.location ?? resolveCollaborationLocation(context);
  if (location.mode !== "remote") {
    throw new StoreError(
      "collaboration.stale-binding",
      `This checkout resolves ${location.mode} collaboration, not remote, so it has no remote cache lane to read. ` +
        `Use the local domain verbs for this scope; nothing was modified.`,
    );
  }
  const binding = resolved?.binding ?? readCollaborationBinding(context);
  if (binding === null || binding.state !== "active") {
    throw new StoreError(
      "collaboration.stale-binding",
      `This control checkout resolves remote collaboration from ${AUTHORITY_REF} but holds no finalized remote binding, ` +
        `so it cannot be proven to belong to that selector generation. Record it with the reviewed remote bind ` +
        `("mstar store collaboration remote bind --input <file|->"); nothing was read or created.`,
    );
  }
  if (!drainingPreviousBinding(location, binding, options)) assertBindingMatches(binding, location);
  return { location, binding };
}

/** note: The lane's own identity must equal the checkout binding's: a replaced generation is stale. */
export function assertRemoteCacheIdentity(authority: CollaborationAuthority, binding: CollaborationBinding): void {
  if (binding.version !== 3 || binding.storeId !== authority.storeId || binding.epoch !== authority.epoch) {
    throw new StoreError(
      "collaboration.stale-binding",
      `This checkout is bound to remote cache store ${binding.version === 3 ? binding.storeId : "?"} epoch ` +
        `${binding.version === 3 ? String(binding.epoch) : "?"}, but the lane resolved to store ${authority.storeId} ` +
        `epoch ${String(authority.epoch)}. Re-establish the cache with the reviewed remote bind; nothing was modified.`,
    );
  }
}

function localBindingMode(mode: CollaborationMode): "local" | "mirror" {
  if (mode === "remote") remoteLaneRefusal();
  return mode;
}

function assertBindingMatches(binding: CollaborationBinding, location: CollaborationLocation): void {
  if (binding.repoKey !== location.repoKey || binding.mode !== location.mode) {
    throw new StoreError(
      "collaboration.stale-binding",
      `This control checkout is bound to repository ${binding.repoKey} (${binding.mode}), but now resolves to ` +
        `${location.repoKey} (${location.mode}); an origin or .mstarc retarget never re-points a bound checkout. Re-resolve ` +
        `the scope deliberately (mstar harness paths) and start a new checkout for the other repository. Nothing was modified.`,
    );
  }
  if (binding.version !== 3) return;
  const selection = location.selection;
  if (selection === undefined || binding.selectorCommit !== selection.commit || binding.generation !== selection.generation) {
    throw new StoreError(
      "collaboration.stale-binding",
      `This control checkout is bound to the remote selector commit ${binding.selectorCommit} generation ` +
        `${String(binding.generation)}, but the origin's checked selector is ` +
        `${selection === undefined ? "not part of this resolution" : `${selection.commit} generation ${String(selection.generation)}`}. ` +
        `A moved or replaced selector is adopted only by the reviewed remote bind; inspect it with mstar harness paths. ` +
        `Nothing was modified.`,
    );
  }
}

function assertSelectedLane(context: StoreContext, location: CollaborationLocation): void {
  const binding = readCollaborationBinding(context);
  if (location.mode === "remote") {
    if (binding === null || binding.state !== "active") {
      throw new StoreError(
        "collaboration.stale-binding",
        `This control checkout resolves remote collaboration from ${AUTHORITY_REF} but holds no finalized remote binding, ` +
          `so it cannot be proven to belong to that selector generation. Record it with the reviewed remote bind; nothing ` +
          `was read or created.`,
      );
    }
    assertBindingMatches(binding, location);
    remoteLaneRefusal();
  }
  if (binding !== null && binding.version === 3) {
    throw new StoreError(
      "collaboration.stale-binding",
      `This checkout is recorded as bound to the remote selector commit ${binding.selectorCommit} generation ` +
        `${String(binding.generation)}, but it resolves ${location.mode} collaboration. A remote-bound checkout never falls ` +
        `back to local rows; complete the reviewed remote bind or start a fresh local/mirror checkout. Nothing was read or modified.`,
    );
  }
}

function assertBoundScope(context: StoreContext, location: CollaborationLocation): CollaborationBinding | null {
  const binding = readCollaborationBinding(context);
  if (binding === null || binding.state !== "active") return null;
  assertBindingMatches(binding, location);
  return binding;
}

/** The checkout scope guard: the legacy-owner probe plus the retarget refusal. */
export async function assertControlCheckoutScope(context: StoreContext, location: CollaborationLocation): Promise<void> {
  const binding = assertBoundScope(context, location);
  await assertNoLegacyCollaborationOwner(context, binding !== null);
}

async function checkoutScopeBinding(
  context: StoreContext,
  location: CollaborationLocation,
): Promise<CollaborationBinding | null> {
  const binding = assertBoundScope(context, location);
  await assertNoLegacyCollaborationOwner(context, binding !== null);
  return binding;
}

async function assertControlBinding(
  context: StoreContext,
  location: CollaborationLocation,
  authority: CollaborationAuthority,
  requirement: "read" | "write",
): Promise<void> {
  const binding = await checkoutScopeBinding(context, location);
  if (binding === null) {
    if (requirement === "read") return;
    throw new StoreError(
      "collaboration.stale-binding",
      `This checkout holds no collaboration binding for the ACTIVE authority store ${authority.storeId} at ` +
        `${location.dbPath}, so it cannot be proven to own it. Acquire it with the supported adoption verb: ` +
        `mstar store collaboration adopt --harness ${context.harnessDir} --expect-store ${authority.storeId} ` +
        `(or re-run the activation/restore that published this generation). store init never adopts an active authority, ` +
        `so it is not the recovery. Nothing was modified.`,
    );
  }
  if (
    binding.repoKey !== location.repoKey ||
    binding.mode !== location.mode ||
    binding.storeId !== authority.storeId ||
    binding.epoch !== authority.epoch
  ) {
    throw new StoreError(
      "collaboration.stale-binding",
      `This control checkout was bound to repository ${binding.repoKey} (${binding.mode}) store ${binding.storeId} epoch ` +
        `${String(binding.epoch)}, but the lane at ${location.dbPath} is repository ${authority.repoKey} (${authority.mode}) ` +
        `store ${authority.storeId} epoch ${String(authority.epoch)}. A replaced authority is adopted deliberately by its own ` +
        `activation, restore or "store collaboration adopt", never by drift; inspect it with mstar harness paths. Nothing was modified.`,
    );
  }
}

export async function openCollaborationStore(
  context: StoreContext,
  mode: "read" | "write",
  expected?: CollaborationStamp,
): Promise<CollaborationStoreHandle> {
  assertStoreRuntimeSupported();
  const location = resolveCollaborationLocation(context);
  assertSelectedLane(context, location);
  if (mode === "write" && existsSync(location.dbPath)) {
    try {
      accessSync(location.dbPath, constants.W_OK);
    } catch (error) {
      throw unreadable(location.dbPath, `the store file is not writable (${publicationCause(error)})`);
    }
  }
  const handle = await openAdmission(location, "active", expected, busyTimeoutMs());
  try {
    await assertControlBinding(context, location, handle.authority, mode);
  } catch (error) {
    handle.close();
    throw error;
  }
  return handle;
}

/** see docs/specs/architecture/collaboration-authority.md — snapshot stages observable by the concurrency regression. */
export type CollaborationSnapshotCopyStage = "after-database" | "after-wal" | "after-journal";

let collaborationSnapshotCopyHookForTest:
  | ((stage: CollaborationSnapshotCopyStage, attempt: number) => void)
  | undefined;

/** see docs/specs/architecture/collaboration-authority.md — test-only hook between snapshot copy stages. */
export function setCollaborationSnapshotCopyHookForTest(
  hook: ((stage: CollaborationSnapshotCopyStage, attempt: number) => void) | undefined,
): void {
  collaborationSnapshotCopyHookForTest = hook;
}

const SNAPSHOT_COPY_ATTEMPTS = 6;

/** see docs/specs/architecture/collaboration-authority.md — lane files a snapshot copy must keep unchanged. */
function snapshotSourceFingerprint(dbPath: string): string {
  return [dbPath, `${dbPath}-wal`, `${dbPath}-journal`].map((file) => {
    try {
      const stats = lstatSync(file, { bigint: true });
      return `${stats.isFile() ? "f" : "x"}:${stats.size}:${stats.mtimeNs}:${stats.ctimeNs}:${stats.ino}`;
    } catch (error) {
      const code = error !== null && typeof error === "object" && "code" in error ? String(error.code) : "";
      return code === "ENOENT" ? "missing" : `error:${code}`;
    }
  }).join("|");
}

/** see docs/specs/architecture/collaboration-authority.md — keep refusal messages pointed at the real lane. */
function rebaseSnapshotError(error: unknown, tempPath: string, dbPath: string): StoreError {
  if (error instanceof StoreError) {
    return new StoreError(error.code, error.message.replaceAll(tempPath, dbPath), error.details);
  }
  return asRefusal(dbPath, error);
}

/**
 * see docs/specs/architecture/collaboration-authority.md — open a read-only handle over a coherent
 * temporary snapshot of the local collaboration lane: no Git probe, no network, no child process, and
 * no file created or modified inside the real lane directory. Copy stages are retried until the source
 * lane fingerprint stays stable and SQLite quick_check passes, keeping `-wal`/`-journal` data visible.
 */
export async function openCollaborationStoreSnapshot(
  context: StoreContext,
  options: { userHome?: string; busyTimeoutMs?: number } = {},
): Promise<CollaborationStoreHandle> {
  assertStoreRuntimeSupported();
  const location = resolveCollaborationLocationNoProbe(
    context,
    options.userHome === undefined ? {} : { userHome: options.userHome },
  );
  if (location.mode === "remote") {
    throw new StoreError(
      "collaboration.mode-unavailable",
      "This repository selects remote collaboration from the checked selector, where the provider is the authority and " +
        "the local lane is only a cache; a no-network drift scan never reads a remote lane.",
      {
        recovery:
          "Run the drift miner against a local or mirror collaboration checkout, or supply PR findings through --pr-findings; nothing was read or modified.",
      },
    );
  }
  const dbPath = location.dbPath;
  assertPrivateStorePath(dbPath);
  assertRegularTarget(dbPath);
  if (!existsSync(dbPath)) throw notInitialized(dbPath);
  assertPrivateStoreFile(dbPath);
  const tempDir = mkdtempSync(join(tmpdir(), "mstar-collaboration-snapshot-"));
  const tempPath = join(tempDir, "collaboration.db");
  const timeout = options.busyTimeoutMs ?? busyTimeoutMs();
  const auxiliaries = ["-wal", "-journal"] as const;
  let opened: CollaborationStoreHandle | undefined;
  let lastError: unknown;
  try {
    for (let attempt = 1; attempt <= SNAPSHOT_COPY_ATTEMPTS; attempt += 1) {
      const before = snapshotSourceFingerprint(dbPath);
      rmSync(tempPath, { force: true });
      for (const suffix of auxiliaries) rmSync(`${tempPath}${suffix}`, { force: true });
      copyFileSync(dbPath, tempPath);
      collaborationSnapshotCopyHookForTest?.("after-database", attempt);
      for (const suffix of auxiliaries) {
        if (existsSync(`${dbPath}${suffix}`)) copyFileSync(`${dbPath}${suffix}`, `${tempPath}${suffix}`);
        collaborationSnapshotCopyHookForTest?.(suffix === "-wal" ? "after-wal" : "after-journal", attempt);
      }
      if (before !== snapshotSourceFingerprint(dbPath)) continue;
      let candidate: StoreDb;
      try {
        candidate = await connectAt(tempPath, "read", timeout);
      } catch (error) {
        lastError = error;
        continue;
      }
      try {
        const check = candidate.prepare("pragma quick_check").get() as { quick_check?: string } | undefined;
        if (check?.quick_check !== "ok") {
          candidate.close();
          lastError = new StoreError(
            "store.corrupt",
            `The collaboration snapshot at ${tempPath} failed SQLite quick_check (${check?.quick_check ?? "no result"}); the source lane changed or is corrupt.`,
          );
          continue;
        }
        opened = handleFor(candidate, admit(candidate, location, undefined, "active"));
      } catch (error) {
        candidate.close();
        throw rebaseSnapshotError(error, tempPath, dbPath);
      }
      break;
    }
    if (opened === undefined) {
      throw lastError === undefined
        ? new StoreError(
            "store.busy",
            `The collaboration lane at ${dbPath} changed during all ${String(SNAPSHOT_COPY_ATTEMPTS)} snapshot attempts; retry after concurrent writes settle. Nothing was modified.`,
          )
        : rebaseSnapshotError(lastError, tempPath, dbPath);
    }
  } catch (error) {
    rmSync(tempDir, { recursive: true, force: true });
    throw error instanceof StoreError ? error : asRefusal(dbPath, error);
  }
  const handle = opened;
  let closed = false;
  return {
    db: handle.db,
    authority: handle.authority,
    close(): void {
      if (closed) return;
      closed = true;
      try {
        handle.close();
      } finally {
        rmSync(tempDir, { recursive: true, force: true });
      }
    },
  };
}

/** The active authority record alone; no handle escapes and nothing is created. */
export async function readCollaborationAuthority(context: StoreContext): Promise<CollaborationAuthority> {
  const handle = await openCollaborationStore(context, "read");
  handle.close();
  return handle.authority;
}

function probeRefusal(error: unknown): { code: string; message: string } {
  const code = (error as { code?: unknown } | null | undefined)?.code;
  return {
    code: typeof code === "string" && code !== "" ? code : "collaboration.unreadable",
    message: error instanceof Error ? error.message : String(error),
  };
}

/**
 * The collaboration lane's authority probe for host gates: it reads ONLY this
 * lane, so the execution store may be absent, staged, or damaged in its
 * execution metadata without changing the verdict. An execution store an
 * UNBOUND checkout cannot inspect is `unavailable` (it cannot be proven
 * innocent of legacy collaboration rows); a bound checkout leaves that file to
 * the execution domain's own refusal. Classification comes from ONE admission
 * call's typed refusal — `collaboration.not-initialized` is `absent`,
 * `collaboration.not-active` is `staged`, and every other cause (identity,
 * mode, runtime, a rejected storage path, corrupt bytes, a stale binding) is
 * `unavailable` with its original recovery — so a symlinked or non-private
 * storage component is never reported as a missing database.
 */
export async function probeCollaborationAuthority(context: StoreContext): Promise<CollaborationAuthorityProbe> {
  try {
    return { kind: "active", authority: await readCollaborationAuthority(context) };
  } catch (error) {
    const refusal = probeRefusal(error);
    if (refusal.code === "collaboration.not-initialized") return { kind: "absent", ...refusal };
    if (refusal.code === "collaboration.not-active") return { kind: "staged", ...refusal };
    return { kind: "unavailable", ...refusal };
  }
}

/**
 * The complete observation of one domain read: the scope, the authority and the
 * revision counters read INSIDE the caller's own open handle, so the evidence a
 * consumer receives and the rows it read are one snapshot. This is the single
 * source-layer proof builder for direct domain reads and read envelopes.
 */
export function readCollaborationObservation(
  handle: CollaborationStoreHandle,
  scope: CollaborationScope,
): CompleteCollaborationObservation {
  const asOf = new Date().toISOString();
  const row = handle.db.prepare("select revision from collaboration_meta where id = 1").get() as
    | { revision?: unknown }
    | undefined;
  const revision = row?.revision;
  if (typeof revision !== "number" || !Number.isInteger(revision)) {
    throw new StoreError(
      "collaboration.unreadable",
      "The collaboration authority has no readable revision counters; this read cannot state the snapshot it answered at.",
    );
  }
  const { repoKey, mode, storeId, epoch } = handle.authority;
  return { scope, completeness: "complete", asOf, authority: { repoKey, mode, storeId, epoch }, revision };
}

/**
 * Read one existing store in EITHER state under its admission checks: the
 * cutover's stage/copy verification and publication inspection need the same
 * private-path, schema and binding proof, but a staged (not yet active) target
 * is exactly what they must inspect. Nothing here is a runtime read of staged
 * business data and the returned connection is read-only.
 */
export async function readCollaborationStage<T>(
  location: CollaborationLocation,
  apply: (scope: { db: StoreDb; authority: CollaborationAuthority }) => T,
): Promise<T> {
  assertStoreRuntimeSupported();
  if (location.mode === "remote") remoteLaneRefusal();
  const handle = await openAdmission(location, "any", undefined, busyTimeoutMs());
  try {
    return apply({ db: handle.db, authority: handle.authority });
  } finally {
    handle.close();
  }
}

/**
 * Run one cutover effect on the canonical target inside a write transaction,
 * admitted in EITHER state so staging and the final publication both use the
 * same `BEGIN IMMEDIATE` + guarded connection the runtime writer has. The caller
 * owns the state decision (it must re-check the staged/active state inside the
 * transaction); this wrapper owns admission, the lock and the commit.
 */
export async function writeCollaborationStage<T>(
  location: CollaborationLocation,
  apply: (scope: { db: StoreDb; authority: CollaborationAuthority }) => T,
  context?: StoreContext,
): Promise<T> {
  assertStoreRuntimeSupported();
  if (location.mode === "remote") remoteLaneRefusal();
  return writeStage(location, apply, context);
}

/**
 * note: The remote lane's own staging transaction: `remote bind` creates or advances the cache
 * under the same `BEGIN IMMEDIATE` + guarded connection, admitted in either state
 * so a fresh staged lane can be published and its binding rows committed once.
 * When the caller passes its context, the checked selection is re-proved on the
 * live ref immediately before commit.
 */
export async function writeRemoteCacheStage<T>(
  location: CollaborationLocation,
  apply: (scope: { db: StoreDb; authority: CollaborationAuthority }) => T,
  context?: StoreContext,
): Promise<T> {
  assertStoreRuntimeSupported();
  return writeStage(location, apply, context);
}

async function writeStage<T>(
  location: CollaborationLocation,
  apply: (scope: { db: StoreDb; authority: CollaborationAuthority }) => T,
  context?: StoreContext,
): Promise<T> {
  const dbPath = location.dbPath;
  const timeout = busyTimeoutMs();
  assertAdmittedTarget(dbPath);
  if (!existsSync(dbPath)) throw notInitialized(dbPath);
  const probe = await connectAt(dbPath, "read", timeout);
  try {
    admit(probe, location, undefined, "any");
  } finally {
    probe.close();
  }
  const db = await connectAt(dbPath, "write", timeout, { noCreate: true, keepJournalMode: true }).catch(
    (error: unknown) => {
      if (!existsSync(dbPath)) throw notInitialized(dbPath);
      throw error;
    },
  );
  try {
    db.exec("begin immediate");
    try {
      const authority = admit(db, location, undefined, "any");
      const result = apply({ db: guardedWriteDb(db), authority });
      if (isThenable(result)) {
        void Promise.resolve(result).catch(() => undefined);
        throw new StoreError(
          "store.corrupt",
          "A collaboration cutover effect must be synchronous. The returned thenable was rejected before commit and " +
            "nothing was written.",
        );
      }
      if (context !== undefined) assertSelectionUnchanged(context, location);
      db.exec("commit");
      return result;
    } catch (error) {
      try {
        db.exec("rollback");
      } catch {
      }
      throw error;
    }
  } finally {
    try {
      db.close();
    } catch {
    }
  }
}

/**
 * Run one collaboration effect inside a write transaction. Admission is proved
 * on a read-only probe FIRST, so a refused scope never opens a writer and never
 * changes a staged or foreign database's journal state. The writer then takes
 * `BEGIN IMMEDIATE` and re-verifies the binding, active state and expected stamp
 * under the writer lock, so neither a payload nor an earlier handle authorizes
 * a write. The effect must be synchronous: a returned thenable is rejected
 * before commit, and a thrown effect rolls the whole transaction back.
 */
export async function withCollaborationWrite<T>(
  context: StoreContext,
  apply: (handle: CollaborationStoreHandle) => T,
  expected?: CollaborationStamp,
): Promise<T> {
  return withWriteLane(context, apply, expected, "domain");
}

/**
 * invariant: The domain write lane HELD across an awaited effect. The composite release and the
 * effect admission are one pair of decisions over the same lane: a release that holds the lane
 * while it settles the execution decline leaves nothing for a later admission to write, and an
 * admission that committed before the release is what the release reads. The execution
 * transaction is opened INSIDE this lane, never beside it, so the wait-for graph stays acyclic.
 */
export async function withCollaborationWriteHeld<T>(
  context: StoreContext,
  apply: (handle: CollaborationStoreHandle) => Promise<T>,
  expected?: CollaborationStamp,
): Promise<T> {
  return withWriteLane(context, apply, expected, "domain", {}, true);
}

/**
 * note: Run one effect on the remote cache inside a write transaction. The scope is the
 * checkout's v3 binding against the checked selector, and the lane identity must
 * equal it; the transaction mechanics are the local writer's.
 */
export async function withRemoteCacheWrite<T>(
  context: StoreContext,
  apply: (handle: CollaborationStoreHandle) => T,
  admission: RemoteCacheAdmission = {},
): Promise<T> {
  return withWriteLane(context, apply, undefined, "remote-cache", admission);
}

async function withWriteLane<T>(
  context: StoreContext,
  apply: (handle: CollaborationStoreHandle) => T | Promise<T>,
  expected: CollaborationStamp | undefined,
  lane: "domain" | "remote-cache",
  admission: RemoteCacheAdmission = {},
  holdAsync = false,
): Promise<T> {
  assertStoreRuntimeSupported();
  let location: CollaborationLocation;
  let remoteBinding: CollaborationBinding | undefined;
  if (lane === "remote-cache") {
    const scope = remoteCacheScope(context, undefined, admission);
    location = scope.location;
    remoteBinding = scope.binding;
  } else {
    location = resolveCollaborationLocation(context);
    assertSelectedLane(context, location);
  }
  const dbPath = location.dbPath;
  const timeout = busyTimeoutMs();
  assertAdmittedTarget(dbPath);
  if (!existsSync(dbPath)) throw notInitialized(dbPath);

  const probe = await connectAt(dbPath, "read", timeout);
  try {
    const admitted = admit(probe, location, expected, "active");
    if (lane === "remote-cache") assertRemoteCacheIdentity(admitted, remoteBinding!);
    else await assertControlBinding(context, location, admitted, "write");
  } finally {
    probe.close();
  }

  const openedInode = lane === "remote-cache" ? laneInodeOf(dbPath) : null;
  const db = await connectAt(dbPath, "write", timeout, { noCreate: true, keepJournalMode: true }).catch(
    (error: unknown) => {
      if (!existsSync(dbPath)) throw notInitialized(dbPath);
      throw error;
    },
  );
  try {
    db.exec("begin immediate");
    try {
      const authority = admit(db, location, expected, "active");
      if (lane === "remote-cache") assertRemoteCacheIdentity(authority, remoteBinding!);
      const effect = apply({
        db: guardedWriteDb(db),
        authority,
        close(): never {
          throw transactionOwnershipRefusal();
        },
      });
      let result: T;
      if (isThenable(effect)) {
        if (!holdAsync) {
          void Promise.resolve(effect).catch(() => undefined);
          throw new StoreError(
            "store.corrupt",
            "A collaboration write effect must be synchronous. The returned thenable was rejected before commit and " +
              "nothing was written.",
          );
        }
        result = (await effect) as T;
      } else {
        result = effect as T;
      }
      assertSelectionUnchanged(context, location);
      if (lane === "remote-cache") assertRemoteCacheIdentity(authority, remoteBinding!);
      if (openedInode !== null && laneInodeOf(dbPath) !== openedInode) {
        throw new StoreError(
          "collaboration.stale-binding",
          `The remote cache at ${dbPath} was replaced by another generation while this write held its transaction, so the ` +
            `bytes it wrote are not the cache this checkout now serves. Re-read the lane and retry; nothing was committed.`,
        );
      }
      db.exec("commit");
      return result;
    } catch (error) {
      try {
        db.exec("rollback");
      } catch {
      }
      throw error;
    }
  } finally {
    try {
      db.close();
    } catch {
    }
  }
}

/**
 * note: Open the remote cache lane's active handle. This is the ONLY open that serves a
 * remote checkout: the local domain entries refuse a remote selection outright,
 * so a cache row can never be read or written as local authority.
 */
export async function openRemoteCache(
  context: StoreContext,
  mode: "read" | "write",
  resolved?: { location: CollaborationLocation; binding: CollaborationBinding },
  admission: RemoteCacheAdmission = {},
): Promise<CollaborationStoreHandle> {
  assertStoreRuntimeSupported();
  const { location, binding } = remoteCacheScope(context, resolved, admission);
  if (mode === "write" && existsSync(location.dbPath)) {
    try {
      accessSync(location.dbPath, constants.W_OK);
    } catch (error) {
      throw unreadable(location.dbPath, `the store file is not writable (${publicationCause(error)})`);
    }
  }
  const handle = await openAdmission(location, "active", undefined, busyTimeoutMs());
  try {
    assertRemoteCacheIdentity(handle.authority, binding);
  } catch (error) {
    handle.close();
    throw error;
  }
  return handle;
}

/** note: The active remote cache identity alone; nothing is created. */
export async function readRemoteCacheAuthority(context: StoreContext): Promise<CollaborationAuthority> {
  const handle = await openRemoteCache(context, "read");
  handle.close();
  return handle.authority;
}

/**
 * note: Record a checkout's v3 remote binding. Only the reviewed `remote bind` writes it,
 * and only AFTER the cache binding transaction committed: a crash between the
 * two leaves a committed lane whose binding file the same verb completes.
 */
export function writeRemoteCollaborationBinding(
  context: StoreContext,
  binding: Readonly<{
    repoKey: string;
    selectorCommit: string;
    generation: number;
    storeId: string;
    epoch: number;
  }>,
): CollaborationBinding {
  const existing = readCollaborationBinding(context);
  if (
    existing !== null &&
    existing.version === 3 &&
    (existing.repoKey !== binding.repoKey ||
      existing.generation > binding.generation ||
      (existing.generation === binding.generation && existing.selectorCommit !== binding.selectorCommit))
  ) {
    throw new StoreError(
      "collaboration.stale-binding",
      `This checkout already records remote selector commit ${existing.selectorCommit} generation ` +
        `${String(existing.generation)}, so the bind's commit ${binding.selectorCommit} generation ` +
        `${String(binding.generation)} is never published over it. The cache transaction committed; ` +
        `re-run the reviewed bind for the current selector to publish a matching checkout binding.`,
    );
  }
  const path = bindingPath(context);
  mkdirSync(dirname(path), { recursive: true });
  const body: CollaborationBinding = {
    version: 3,
    state: "active",
    repoKey: binding.repoKey,
    mode: "remote",
    selectorCommit: binding.selectorCommit,
    generation: binding.generation,
    storeId: binding.storeId,
    epoch: binding.epoch,
    boundAt: nowRfc3339(),
  };
  const tmp = join(dirname(path), `.${basename(path)}.${process.pid}.${randomUUID()}.tmp`);
  try {
    writeFileSync(tmp, `${JSON.stringify(body, null, 2)}\n`, { mode: 0o600 });
    renameSync(tmp, path);
  } finally {
    rmSync(tmp, { force: true });
  }
  return body;
}


type LockOwner = Readonly<{ pid: number; host: string; startedAt: string; token: string }>;

const LOCK_RECOVERY_SUFFIX = ".recover";
const STALE_LOCK_ATTEMPTS = 3;

function lockRecoveryPath(path: string): string {
  return `${path}${LOCK_RECOVERY_SUFFIX}`;
}

function readLockOwner(path: string): LockOwner | null {
  let raw: string;
  try {
    raw = readFileSync(path, "utf8");
  } catch {
    return null;
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return null;
  }
  if (parsed === null || typeof parsed !== "object" || Array.isArray(parsed)) return null;
  const record = parsed as Record<string, unknown>;
  const { pid, host, startedAt, token } = record;
  if (typeof pid !== "number" || !Number.isFinite(pid) || !Number.isInteger(pid) || pid < 1) return null;
  if (typeof host !== "string" || host === "" || typeof startedAt !== "string" || startedAt === "" || typeof token !== "string" || token === "") {
    return null;
  }
  return { pid, host, startedAt, token };
}

function lockProcessIsAlive(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch (error) {
    return (error as { code?: string }).code === "EPERM";
  }
}

function lockCreateRefusal(label: string, path: string, error: unknown): StoreError {
  return new StoreError(
    "collaboration.cutover-conflict",
    `The ${label} lock at ${path} could not be created ` +
      `(${error instanceof Error ? error.message : String(error)}). Fix the control harness directory and retry. ` +
      `Nothing was inspected, claimed, fenced or published.`,
  );
}

function lockHeldRefusal(label: string, path: string, owner: LockOwner | null): StoreError {
  const header = "Nothing was inspected, claimed, fenced or published.";
  if (owner === null) {
    return new StoreError(
      "collaboration.cutover-conflict",
      `The ${label} lock at ${path} is unreadable or malformed. Confirm that no ${label} process is running ` +
        `on any host that shares this harness, remove that file, and retry. ${header}`,
    );
  }
  if (owner.host === hostname()) {
    return new StoreError(
      "collaboration.cutover-conflict",
      `Another ${label} is running on this host (pid ${String(owner.pid)}, started at ${owner.startedAt}) ` +
        `and holds ${path}. Wait for it to finish; a stuck run must be stopped before retrying. ${header}`,
    );
  }
  return new StoreError(
    "collaboration.cutover-conflict",
    `The ${label} lock at ${path} is held on host ${owner.host} (pid ${String(owner.pid)}, started at ` +
      `${owner.startedAt}), which cannot be probed from here. Confirm that the ${label} is not running on that host, ` +
      `remove the lock file only then, and retry. ${header}`,
  );
}

function lockRecoveryRefusal(label: string, recoveryPath: string, holder: LockOwner | null): StoreError {
  const who =
    holder === null
      ? "an unreadable recovery slot"
      : `pid ${String(holder.pid)} on ${holder.host}, started at ${holder.startedAt}`;
  return new StoreError(
    "collaboration.cutover-conflict",
    `Another process is recovering the stale ${label} lock (recovery slot ${recoveryPath}, ${who}). ` +
      `Wait for it and retry; if that process is gone, confirm no ${label} is running and remove the recovery slot ` +
      `file, then retry. Nothing was inspected, claimed, fenced or published.`,
  );
}

function releaseLockFile(path: string, token: string): void {
  try {
    const held = readLockOwner(path);
    if (held !== null && held.token === token) unlinkSync(path);
  } catch {
  }
}

function recoverStaleLockFile(
  label: string,
  path: string,
  recoveryPath: string,
  staleOwner: LockOwner,
  attemptToken: string,
): boolean {
  const recoveryOwner: LockOwner = {
    pid: process.pid,
    host: hostname(),
    startedAt: new Date().toISOString(),
    token: `${attemptToken}:recover:${randomUUID()}`,
  };
  try {
    writeFileSync(recoveryPath, `${JSON.stringify(recoveryOwner)}\n`, { flag: "wx", mode: 0o600 });
  } catch (error) {
    if ((error as { code?: string }).code === "EEXIST") return false;
    throw lockCreateRefusal(label, recoveryPath, error);
  }
  try {
    const current = readLockOwner(path);
    if (current === null) return true;
    if (current.token !== staleOwner.token) return true;
    unlinkSync(path);
    return true;
  } finally {
    releaseLockFile(recoveryPath, recoveryOwner.token);
  }
}

function acquireLockFile(label: string, path: string, recoveryPath: string, owner: LockOwner): void {
  for (let attempt = 1; ; attempt++) {
    try {
      writeFileSync(path, `${JSON.stringify(owner)}\n`, { flag: "wx", mode: 0o600 });
      return;
    } catch (error) {
      if ((error as { code?: string }).code !== "EEXIST") throw lockCreateRefusal(label, path, error);
    }
    const held = readLockOwner(path);
    if (held === null) throw lockHeldRefusal(label, path, null);
    const stale = held.host === owner.host && !lockProcessIsAlive(held.pid);
    if (!stale || attempt >= STALE_LOCK_ATTEMPTS) throw lockHeldRefusal(label, path, held);
    if (!recoverStaleLockFile(label, path, recoveryPath, held, owner.token)) {
      throw lockRecoveryRefusal(label, recoveryPath, readLockOwner(recoveryPath));
    }
  }
}

/** Exclusive file-lock primitive keyed by explicit path with stale-lock recovery. */
export async function withCollaborationLockFile<T>(
  path: string,
  label: string,
  work: () => Promise<T>,
): Promise<T> {
  const owner: LockOwner = {
    pid: process.pid,
    host: hostname(),
    startedAt: new Date().toISOString(),
    token: randomUUID(),
  };
  acquireLockFile(label, path, lockRecoveryPath(path), owner);
  try {
    return await work();
  } finally {
    releaseLockFile(path, owner.token);
  }
}

/** Single monotonic collaboration revision advance inside an accepted write transaction. */
export function advanceCollaborationRevision(handle: CollaborationStoreHandle): number {
  handle.db.prepare("update collaboration_meta set revision = revision + 1 where id = 1").run();
  const row = handle.db
    .prepare("select revision from collaboration_meta where id = 1")
    .get() as { revision?: unknown } | undefined;
  if (typeof row?.revision !== "number") {
    throw new StoreError(
      "store.corrupt",
      "collaboration_meta.revision is unreadable after the advance; inspect the composite reservation ledger before retrying",
    );
  }
  return row.revision;
}
