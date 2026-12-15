/**
 * Test-only schema creator for the pre-cutover combined store shape. It owns
 * the historical collaboration table layout (schema only, no row DML) so
 * provider fixtures reach real cutover refusals without hand-editing rows.
 */
export type SchemaTarget = { exec(sql: string): void };

export type HistoricalCombinedSchemaOptions = Readonly<{
  /** see docs/specs/architecture/agent-navigation.md — Add a deferred FK probe to the fence ledger so its first commit fails unconfirmed. */
  deferredFenceBlocker?: boolean;
}>;

const HISTORICAL_COMBINED_TABLES_SQL = `
create table project_milestones(
  milestone_id text primary key not null,
  project_id text not null,
  project_kind text not null default 'project',
  name text not null,
  status text not null default 'planned',
  ordinal integer not null,
  revision integer not null default 1,
  created_at text not null,
  updated_at text not null,
  effort_sessions integer
);
create table issue_counter(
  id integer primary key check (id = 1),
  next_value integer not null check (next_value > 0)
);
create table issues(
  id text primary key,
  project_id text not null,
  title text not null,
  kind text not null,
  severity text not null,
  disposition text not null default 'open',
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
  imported integer not null default 0
);
create table relations(
  from_issue text not null references issues(id),
  relation text not null,
  to_issue text not null references issues(id),
  primary key (from_issue, relation, to_issue)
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
  origin text not null default 'scoped'
);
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
  imported integer not null default 0,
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
create table issue_sync_state(
  binding_id text not null,
  direction text not null,
  local_id text not null,
  external_id text,
  item_state text not null,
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
create table project_bindings(
  project_id text primary key,
  provider text not null,
  workspace text not null,
  team text not null,
  remote_project text not null,
  revision integer not null,
  updated_at text not null
);
create table project_roadmaps(
  project_id text primary key,
  project_kind text not null default 'project',
  content_markdown text not null,
  content_hash text not null,
  revision integer not null,
  updated_at text not null
);
create table store_operations(
  operation_id text primary key,
  request_hash text not null,
  result_json text not null,
  committed_at text not null
);
create table catalog_project_identity_legacy(
  id text primary key,
  title text not null,
  description text,
  relative_path text not null,
  lifecycle text not null,
  revision integer not null,
  registered_at text not null,
  updated_at text not null,
  source_hash text
);
`;

function collaborationCutoverTableSql(blocker: boolean): string {
  const probe = blocker
    ? ",\n  probe_ref text not null default 'I-000001' references issues(id) deferrable initially deferred"
    : "";
  return `create table collaboration_cutover(
  id integer primary key check (id = 1),
  manifest_id text not null,
  manifest_digest text not null,
  source_store_id text not null,
  source_epoch integer not null,
  source_schema_version integer not null,
  source_revision integer not null,
  target_store_id text not null,
  target_epoch integer not null,
  backup_path text not null,
  fenced_at text not null${probe}
);`;
}

/** Create the historical combined-source schema (tables only, no data). */
export function createHistoricalCombinedSourceSchema(
  db: SchemaTarget,
  options: HistoricalCombinedSchemaOptions = {},
): void {
  db.exec(HISTORICAL_COMBINED_TABLES_SQL);
  db.exec(collaborationCutoverTableSql(options.deferredFenceBlocker === true));
}

/** Restore the fence ledger schema without the deferred probe after the refusal. */
export function clearDeferredFenceBlocker(db: SchemaTarget): void {
  db.exec("drop table collaboration_cutover");
  db.exec(collaborationCutoverTableSql(false));
}
