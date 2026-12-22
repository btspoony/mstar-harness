import { StoreError, type StoreDb } from "./contracts.js";

export const COLLABORATION_GITHUB_PROVIDER_VERSION = 13;
export const COLLABORATION_GITHUB_PROVIDER_NAME = "collaboration-github-provider";

/**
 * Clean-cut v13 migration SQL: widens `repository_binding.provider` and `remote_bindings.provider`
 * to accept `'linear'` and `'github'`, adds explicit nullable GitHub scope columns and
 * `audience_policy` to `remote_bindings`, enforces mutually exclusive per-provider column sets
 * (and `'private-required'` on Linear rows), and replaces the single unique scope index with
 * partial unique indexes per provider.
 */
export const COLLABORATION_GITHUB_PROVIDER_SQL = `
pragma defer_foreign_keys = ON;
create table remote_outbox_receipts_v13_stage as select * from remote_outbox_receipts;
create table remote_outbox_v13_stage as select * from remote_outbox;
create table remote_outbox_batches_v13_stage as select * from remote_outbox_batches;
create table remote_issue_identities_v13_stage as select * from remote_issue_identities;
create table remote_observations_v13_stage as select * from remote_observations;
delete from remote_outbox_receipts;
delete from remote_outbox;
delete from remote_outbox_batches;
delete from remote_issue_identities;
delete from remote_observations;
create table repository_binding_v13(
  id integer primary key check (id = 1),
  provider text not null check (provider in ('linear', 'github')),
  workspace text not null,
  team text not null,
  remote_project text not null,
  revision integer not null check (revision > 0),
  updated_at text not null
);
insert into repository_binding_v13(id, provider, workspace, team, remote_project, revision, updated_at)
  select id, provider, workspace, team, remote_project, revision, updated_at
  from repository_binding;
drop table repository_binding;
alter table repository_binding_v13 rename to repository_binding;
create unique index repository_binding_remote on repository_binding(provider, workspace, remote_project);
create table remote_bindings_v13(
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
insert into remote_bindings_v13(
  generation, selector_commit, provider, workspace_id, team_id, provider_project_id,
  github_owner, github_repo, github_repository_id,
  journal_issue_id, writer_id, audience_policy, verified_at, verification_json
)
  select
    generation, selector_commit, provider, workspace_id, team_id, provider_project_id,
    null, null, null,
    journal_issue_id, writer_id, 'private-required', verified_at, verification_json
  from remote_bindings;
drop table remote_bindings;
alter table remote_bindings_v13 rename to remote_bindings;
create unique index remote_bindings_linear_scope
  on remote_bindings(generation, provider, workspace_id, provider_project_id)
  where provider = 'linear';
create unique index remote_bindings_github_scope
  on remote_bindings(generation, provider, github_repository_id)
  where provider = 'github';
insert into remote_observations select * from remote_observations_v13_stage;
insert into remote_issue_identities select * from remote_issue_identities_v13_stage;
insert into remote_outbox_batches select * from remote_outbox_batches_v13_stage;
insert into remote_outbox select * from remote_outbox_v13_stage;
insert into remote_outbox_receipts select * from remote_outbox_receipts_v13_stage;
drop table remote_observations_v13_stage;
drop table remote_issue_identities_v13_stage;
drop table remote_outbox_batches_v13_stage;
drop table remote_outbox_v13_stage;
drop table remote_outbox_receipts_v13_stage;
`;

export const REMOTE_BINDINGS_PROVIDER_COLUMNS_CHECK =
  "check ( (provider = 'linear' and workspace_id is not null and team_id is not null " +
  "and provider_project_id is not null and github_owner is null and github_repo is null " +
  "and github_repository_id is null and audience_policy = 'private-required') or " +
  "(provider = 'github' and workspace_id is null and team_id is null and provider_project_id is null " +
  "and github_owner is not null and github_repo is not null and github_repository_id is not null) )";

function countOf(db: StoreDb, table: string): number {
  const row = db.prepare(`select count(*) as n from ${table}`).get() as { n?: unknown } | undefined;
  return typeof row?.n === "number" ? row.n : 0;
}

/**
 * Run the clean-cut v12 -> v13 migration inside the caller's open write transaction and verify
 * foreign-key integrity and row counts before returning.
 */
export function applyCollaborationGitHubProvider(db: StoreDb, dbPath = "collaboration store"): void {
  const repositoryBindingsBefore = countOf(db, "repository_binding");
  const remoteBindingsBefore = countOf(db, "remote_bindings");

  db.exec(COLLABORATION_GITHUB_PROVIDER_SQL);

  const violations = db.prepare("pragma foreign_key_check").all() as Array<Record<string, unknown>>;
  if (violations.length > 0) {
    throw new StoreError(
      "store.corrupt",
      `The collaboration store at ${dbPath} failed its v13 foreign_key_check after the rebuild. Nothing was committed; ` +
        `restore a verified backup pair and report the lane to the harness maintainers.`,
      { condition: "v13-foreign-key", first: violations[0] },
    );
  }
  const repositoryBindingsAfter = countOf(db, "repository_binding");
  const remoteBindingsAfter = countOf(db, "remote_bindings");
  if (repositoryBindingsAfter !== repositoryBindingsBefore || remoteBindingsAfter !== remoteBindingsBefore) {
    throw new StoreError(
      "store.corrupt",
      `The collaboration store at ${dbPath} did not preserve its binding row counts through the v13 rebuild ` +
        `(repository_binding: ${String(repositoryBindingsBefore)} -> ${String(repositoryBindingsAfter)}; ` +
        `remote_bindings: ${String(remoteBindingsBefore)} -> ${String(remoteBindingsAfter)}). ` +
        `Nothing was committed; restore a verified backup pair and report the lane to the harness maintainers.`,
      {
        condition: "v13-row-count",
        repositoryBindingsBefore,
        repositoryBindingsAfter,
        remoteBindingsBefore,
        remoteBindingsAfter,
      },
    );
  }
}
