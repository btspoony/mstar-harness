/** SQL literal list of non-terminal `issue_moves.phase` values that freeze a source issue. */
export const BLOCKING_MOVE_PHASES_SQL = "'staged','verified','switched'";

export const ISSUE_MOVES_BLOCKING_SOURCE_ISSUE_INDEX_SQL =
  `create index if not exists issue_moves_blocking_source_issue on issue_moves(source_issue_id) where role = 'source' and phase in (${BLOCKING_MOVE_PHASES_SQL})`;

/** note: The repository binding CHECK shared with the v14 migration SQL. */
export const REPOSITORY_BINDING_PROVIDER_COLUMNS_CHECK =
  "check ( (provider = 'linear' and workspace_id is not null and team_id is not null and project_id is not null " +
  "and owner is null and repo is null and repository_id is null and audience_policy = 'private-required') or " +
  "(provider = 'github' and workspace_id is null and team_id is null and project_id is null " +
  "and owner is not null and repo is not null and repository_id is not null) )";

/**
 * One fresh 6.0 collaboration store baseline (schema v14).
 *
 * A new collaboration lane executes this final schema directly and records the
 * immutable v1..v14 migration ledger rows; existing pre-v14 lanes still advance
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
  primary key (binding_id, direction, local_id)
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
  workspace_id text,
  team_id text,
  project_id text,
  owner text,
  repo text,
  repository_id text,
  audience_policy text not null default 'private-required'
    check (audience_policy in ('private-required', 'public-opt-in')),
  revision integer not null check (revision > 0),
  updated_at text not null,
  ${REPOSITORY_BINDING_PROVIDER_COLUMNS_CHECK}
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
  updated_at text not null,
  provider text,
  external_id text,
  url text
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
CREATE INDEX occurrences_issue_activity on occurrences(issue_id, discovered_at, id);
CREATE INDEX provenance_lookup on provenance(kind, target, issue_id);
CREATE UNIQUE INDEX issue_sync_state_external on issue_sync_state(binding_id, direction, external_id) where external_id is not null;
CREATE INDEX issue_sync_state_last_error on issue_sync_state(binding_id, updated_at desc, revision desc) where last_error is not null;
CREATE UNIQUE INDEX relations_to_ref on relations(from_issue, relation, to_ref) where to_ref is not null;
CREATE UNIQUE INDEX collaboration_operations_standalone
  on collaboration_operations(operation_id) where key_space = 'standalone';
CREATE UNIQUE INDEX collaboration_operations_composite
  on collaboration_operations(execution_store_id, execution_epoch, operation_id) where key_space = 'composite';
CREATE UNIQUE INDEX repository_binding_scope
  on repository_binding(provider, workspace_id, team_id, project_id, owner, repo, repository_id);
CREATE UNIQUE INDEX milestones_ordinal on milestones(ordinal);
CREATE UNIQUE INDEX milestones_name on milestones(name);
CREATE UNIQUE INDEX milestones_provider_external on milestones(provider, external_id) where external_id is not null;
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
