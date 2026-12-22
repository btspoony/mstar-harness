/** SQL literal list of non-terminal `issue_moves.phase` values that freeze a source issue. */
export const BLOCKING_MOVE_PHASES_SQL = "'staged','verified','switched'";

export const ISSUE_MOVES_BLOCKING_SOURCE_ISSUE_INDEX_SQL =
  `create index if not exists issue_moves_blocking_source_issue on issue_moves(source_issue_id) where role = 'source' and phase in (${BLOCKING_MOVE_PHASES_SQL})`;

const UNSETTLED_OUTBOX_STATES_SQL = "'enqueued','unconfirmed','conflict'";

export const REMOTE_OUTBOX_UNSETTLED_PREDICATE_SQL = `state in (${UNSETTLED_OUTBOX_STATES_SQL})`;

export const REMOTE_OUTBOX_UNSETTLED_INDEX_SQL =
  `create index if not exists remote_outbox_unsettled on remote_outbox(state, created_at, operation_id) where ${REMOTE_OUTBOX_UNSETTLED_PREDICATE_SQL}`;

/**
 * One fresh 6.0 collaboration store baseline (schema v13).
 *
 * A new collaboration lane executes this final schema directly and records the
 * immutable v1..v13 migration ledger rows; existing pre-v13 lanes still advance
 * through `applyCollaborationLadder` so their data is transformed in place.
 */
export const COLLABORATION_BASELINE_SQL = `
CREATE TABLE issue_counter(
  id integer primary key check (id = 1),
  next_value integer not null check (next_value > 0)
);
insert into issue_counter(id, next_value) values (1, 1);
CREATE TABLE occurrences(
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
CREATE TABLE provenance(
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
CREATE TABLE issue_transitions(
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
CREATE TABLE issue_sync_state(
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
CREATE TABLE sync_cursor(
  binding_id text not null,
  direction text not null,
  cursor text not null,
  updated_at text not null,
  primary key (binding_id, direction)
);
CREATE TABLE sync_runs(
  binding_id text not null,
  direction text not null,
  run_id text not null,
  holder_pid integer not null,
  holder_host text not null,
  started_at text not null,
  reason text not null,
  primary key (binding_id, direction)
);
CREATE TABLE "relations"(
  from_issue text not null references issues(id),
  relation text not null check (relation in ('related','blocks','duplicate-of','superseded-by')),
  to_issue text references issues(id),
  to_ref text,
  primary key (from_issue, relation, to_issue),
  check ((to_issue is null) <> (to_ref is null)),
  check (from_issue is not to_issue),
  check (relation != 'related' or to_issue is null or from_issue < to_issue)
);
CREATE TABLE "collaboration_meta"(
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
CREATE TABLE "collaboration_operations"(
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
CREATE TABLE "cutover_publications"(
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
CREATE TABLE repository_binding(
  id integer primary key check (id = 1),
  provider text not null check (provider in ('linear', 'github')),
  workspace text not null,
  team text not null,
  remote_project text not null,
  revision integer not null check (revision > 0),
  updated_at text not null
);
CREATE TABLE milestones(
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
CREATE TABLE issues(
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
CREATE TABLE issue_moves(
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
CREATE TABLE remote_bindings(
  generation integer not null check (typeof(generation) = 'integer' and generation > 0),
  selector_commit text not null,
  provider text not null check (provider in ('linear', 'github')),
  workspace_id text,
  team_id text,
  provider_project_id text,
  github_owner text,
  github_repo text,
  github_repository_id text,
  journal_issue_id text not null,
  writer_id text,
  audience_policy text not null default 'private-required'
    check (audience_policy in ('private-required', 'public-opt-in')),
  verified_at text not null,
  verification_json text not null,
  primary key (generation),
  check (
    (provider = 'linear'
      and workspace_id is not null and team_id is not null and provider_project_id is not null
      and github_owner is null and github_repo is null and github_repository_id is null
      and audience_policy = 'private-required')
    or
    (provider = 'github'
      and workspace_id is null and team_id is null and provider_project_id is null
      and github_owner is not null and github_repo is not null and github_repository_id is not null)
  )
);
CREATE UNIQUE INDEX remote_bindings_linear_scope
  on remote_bindings(generation, provider, workspace_id, provider_project_id)
  where provider = 'linear';
CREATE UNIQUE INDEX remote_bindings_github_scope
  on remote_bindings(generation, provider, github_repository_id)
  where provider = 'github';
CREATE TABLE remote_observations(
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
CREATE TABLE remote_issue_identities(
  generation integer not null,
  provider_issue_id text not null,
  issue_ref text,
  primary key (generation, provider_issue_id),
  foreign key (generation) references remote_observations(generation)
);
CREATE TABLE remote_outbox_batches(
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
CREATE TABLE remote_outbox(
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
CREATE TABLE remote_outbox_receipts(
  operation_id text not null,
  receipt_hash text not null,
  source text not null check (source in ('receipt','reconcile')),
  outcome text not null check (outcome in ('confirmed','unconfirmed','conflict','not-sent')),
  evidence_json text not null,
  recorded_at text not null,
  primary key (operation_id, receipt_hash),
  foreign key (operation_id) references remote_outbox(operation_id)
);
CREATE INDEX occurrences_issue_activity on occurrences(issue_id, discovered_at, id);
CREATE INDEX provenance_lookup on provenance(kind, target, issue_id);
CREATE UNIQUE INDEX issue_sync_state_external on issue_sync_state(binding_id, direction, external_id) where external_id is not null;
CREATE INDEX issue_sync_state_last_error on issue_sync_state(binding_id, updated_at desc, revision desc) where last_error is not null;
CREATE UNIQUE INDEX relations_to_ref on relations(from_issue, relation, to_ref) where to_ref is not null;
CREATE UNIQUE INDEX collaboration_operations_standalone
  on collaboration_operations(operation_id) where key_space = 'standalone';
CREATE UNIQUE INDEX collaboration_operations_composite
  on collaboration_operations(execution_store_id, execution_epoch, operation_id) where key_space = 'composite';
CREATE UNIQUE INDEX repository_binding_remote on repository_binding(provider, workspace, remote_project);
CREATE UNIQUE INDEX milestones_ordinal on milestones(ordinal);
CREATE UNIQUE INDEX milestones_name on milestones(name);
CREATE UNIQUE INDEX issues_external_identity on issues(provider, external_id) where external_id is not null;
CREATE INDEX issues_disposition on issues(disposition, severity);
CREATE INDEX issues_milestone_disposition
  on issues(milestone_id, disposition)
  where milestone_id is not null;
CREATE UNIQUE INDEX issue_moves_blocking on issue_moves(issue_ref)
  where role = 'source' and phase in (${BLOCKING_MOVE_PHASES_SQL});
${ISSUE_MOVES_BLOCKING_SOURCE_ISSUE_INDEX_SQL};
CREATE INDEX issue_moves_record on issue_moves(role, issue_ref, phase);
CREATE UNIQUE INDEX remote_issue_identities_provider on remote_issue_identities(generation, provider_issue_id);
CREATE UNIQUE INDEX remote_issue_identities_ref on remote_issue_identities(generation, issue_ref) where issue_ref is not null;
CREATE INDEX remote_outbox_batches_binding on remote_outbox_batches(generation, admitted_at);
CREATE INDEX remote_outbox_batch on remote_outbox(batch_id, operation_id);
CREATE INDEX remote_outbox_pending
  on remote_outbox(generation, state, created_at, operation_id);
${REMOTE_OUTBOX_UNSETTLED_INDEX_SQL};
CREATE INDEX remote_outbox_migration_key
  on remote_outbox(generation, migration_key) where migration_key is not null;
CREATE TRIGGER issues_move_guard_update
before update on issues
when exists (
  select 1 from issue_moves m
  where m.role = 'source' and m.phase in (${BLOCKING_MOVE_PHASES_SQL}) and m.source_issue_id = old.id
)
begin
  select raise(abort, 'issue.move-in-progress');
end;
CREATE TRIGGER issues_move_guard_delete
before delete on issues
when exists (
  select 1 from issue_moves m
  where m.role = 'source' and m.phase in (${BLOCKING_MOVE_PHASES_SQL}) and m.source_issue_id = old.id
)
begin
  select raise(abort, 'issue.move-in-progress');
end;
CREATE TRIGGER relations_move_guard_insert
before insert on relations
when exists (
  select 1 from issue_moves m
  where m.role = 'source' and m.phase in (${BLOCKING_MOVE_PHASES_SQL})
    and m.source_issue_id in (new.from_issue, new.to_issue)
)
begin
  select raise(abort, 'issue.move-in-progress');
end;
CREATE TRIGGER relations_move_guard_update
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
CREATE TRIGGER relations_move_guard_delete before delete on relations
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
CREATE TRIGGER issue_sync_state_move_guard_insert
before insert on issue_sync_state
when exists (
  select 1 from issue_moves m
  where m.role = 'source' and m.phase in (${BLOCKING_MOVE_PHASES_SQL}) and m.source_issue_id = new.local_id
)
begin
  select raise(abort, 'issue.move-in-progress');
end;
CREATE TRIGGER issue_sync_state_move_guard_update
before update on issue_sync_state
when exists (
  select 1 from issue_moves m
  where m.role = 'source' and m.phase in (${BLOCKING_MOVE_PHASES_SQL})
    and m.source_issue_id in (old.local_id, new.local_id)
)
begin
  select raise(abort, 'issue.move-in-progress');
end;
CREATE TRIGGER issue_sync_state_move_guard_delete before delete on issue_sync_state
when exists (
  select 1 from issue_moves m
  where m.role = 'source' and m.phase in (${BLOCKING_MOVE_PHASES_SQL})
    and m.source_issue_id = old.local_id
)
begin
  select raise(abort, 'issue.move-in-progress');
end;
`;
