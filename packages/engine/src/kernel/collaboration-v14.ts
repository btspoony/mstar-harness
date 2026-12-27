import { StoreError, type StoreDb } from "./contracts.js";
import { REMOTE_BINDINGS_PROVIDER_COLUMNS_CHECK } from "./collaboration-github-provider.js";
import { BLOCKING_MOVE_PHASES_SQL, REPOSITORY_BINDING_PROVIDER_COLUMNS_CHECK } from "./collaboration-baseline.js";

export const COLLABORATION_LIGHTWEIGHT_VERSION = 14;
export const COLLABORATION_LIGHTWEIGHT_NAME = "collaboration-lightweight-remote";

/**
 * Clean-cut v14 migration SQL: retires the remote outbox, sync run/cursor tables and journal/writer/
 * digest/kind-label columns, rebuilds `repository_binding` as a provider-discriminated singleton and
 * adds nullable provider cache columns to `milestones`.
 */
export const COLLABORATION_LIGHTWEIGHT_SQL = `
pragma defer_foreign_keys = ON;
drop table remote_outbox_receipts;
drop table remote_outbox;
drop table remote_outbox_batches;
drop table sync_runs;
drop table sync_cursor;
alter table remote_bindings drop column journal_issue_id;
alter table remote_bindings drop column writer_id;
create table repository_binding_v14(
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
insert into repository_binding_v14(
  id, provider, workspace_id, team_id, project_id, owner, repo, repository_id, audience_policy, revision, updated_at
)
  select id, provider, workspace, team, remote_project, null, null, null, 'private-required', revision, updated_at
  from repository_binding;
drop table repository_binding;
alter table repository_binding_v14 rename to repository_binding;
create unique index repository_binding_scope
  on repository_binding(provider, workspace_id, team_id, project_id, owner, repo, repository_id);
alter table issue_moves drop column payload_digest;
alter table issue_sync_state drop column last_kind_label;
alter table milestones add column provider text;
alter table milestones add column external_id text;
alter table milestones add column url text;
create unique index milestones_provider_external on milestones(provider, external_id) where external_id is not null;
`;

function countOf(db: StoreDb, table: string): number {
  const row = db.prepare(`select count(*) as n from ${table}`).get() as { n?: unknown } | undefined;
  return typeof row?.n === "number" ? row.n : 0;
}

/**
 * Run the clean-cut v13 -> v14 migration inside the caller's open write transaction and verify
 * foreign-key integrity and row counts before returning.
 */
export function applyCollaborationLightweight(db: StoreDb, dbPath = "collaboration store"): void {
  const tables = [
    "repository_binding",
    "remote_bindings",
    "remote_observations",
    "remote_issue_identities",
    "issue_moves",
    "milestones",
  ] as const;
  const before = Object.fromEntries(tables.map((table) => [table, countOf(db, table)]));

  db.exec(COLLABORATION_LIGHTWEIGHT_SQL);

  const violations = db.prepare("pragma foreign_key_check").all() as Array<Record<string, unknown>>;
  if (violations.length > 0) {
    throw new StoreError(
      "store.corrupt",
      `The collaboration store at ${dbPath} failed its v14 foreign_key_check after the rebuild. Nothing was committed; ` +
        `restore a verified backup pair and report the lane to the harness maintainers.`,
      { condition: "v14-foreign-key", first: violations[0] },
    );
  }
  const changed = tables.filter((table) => countOf(db, table) !== before[table]);
  if (changed.length > 0) {
    throw new StoreError(
      "store.corrupt",
      `The collaboration store at ${dbPath} did not preserve its row counts through the v14 rebuild ` +
        `(${changed.map((table) => `${table}: ${String(before[table])} -> ${String(countOf(db, table))}`).join("; ")}). ` +
        `Nothing was committed; restore a verified backup pair and report the lane to the harness maintainers.`,
      {
        condition: "v14-row-count",
        counts: Object.fromEntries(changed.map((table) => [table, { before: before[table], after: countOf(db, table) }])),
      },
    );
  }
}
