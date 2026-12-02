import { createHash } from "node:crypto";
import { resolveCollaborationLocation } from "./collaboration-identity.js";
import { openCollaborationStore, type IssueRef } from "./collaboration-store.js";
import type { RemoteMilestone } from "./collaboration-remote.js";
import { portableSubjectOfCopy, type MoveCopy } from "./cross-authority-move.js";
import { ProjectError, readProjectIdentity } from "./project.js";
import { StoreError, type StoreContext, type StoreDb } from "./store-db.js";

/**
 * note: One admission is one receipt document and one transaction, so the provider append window
 * stays bounded: 100 frozen requests (about 2 KB each) commit far inside one `BEGIN IMMEDIATE`,
 * and 100 sequential appends bound the lost-response window. The milestone set counts as one item
 * because it is one `project-replace` event.
 */
export const REMOTE_MIGRATION_BATCH_LIMIT = 100;

/** note: One issue as the provider journal carries it, keyed by the identity the migration preserves. */
export type RemoteMigrationIssue = Readonly<{
  issueRef: IssueRef;
  fields: Record<string, unknown>;
  occurrences: readonly Record<string, unknown>[];
  transitions: readonly Record<string, unknown>[];
  relations: readonly Record<string, unknown>[];
  provenance: readonly Record<string, unknown>[];
  projectMoves: readonly Record<string, unknown>[];
}>;

/**
 * note: One `migrate-export` document: every issue of a project as a portable subject and every
 * milestone with its source identity. It carries no operation ids: each item's id is derived from
 * `(migrationId, issueRef)` (and `:milestones`), so an edit to one item never re-keys the rest.
 */
export type RemoteMigrationManifest = Readonly<{
  version: 1;
  migrationId: string;
  projectId: string;
  source: Readonly<{ repoKey: string; storeId: string; epoch: number }>;
  milestones: readonly RemoteMilestone[];
  issues: readonly RemoteMigrationIssue[];
}>;

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

const ISSUE_COLUMNS =
  "id, project_id, title, kind, severity, disposition, impact, acceptance, owner, registered_at, closed_at, " +
  "closure_note, created_at, updated_at, revision, milestone_id, issue_ref";

function historyOf(db: StoreDb, projectId: string): Map<string, Omit<MoveCopy, "issue">> {
  const rows = (sql: string): Array<Record<string, unknown>> => db.prepare(sql).all(projectId) as Array<Record<string, unknown>>;
  const byIssue = new Map<string, Omit<MoveCopy, "issue">>();
  const target = (issueId: unknown): Omit<MoveCopy, "issue"> => {
    const id = String(issueId);
    const current = byIssue.get(id);
    if (current !== undefined) return current;
    const created: Omit<MoveCopy, "issue"> = { occurrences: [], transitions: [], provenance: [], projectMoves: [], relations: [] };
    byIssue.set(id, created);
    return created;
  };
  for (const row of rows(
    "select issue_id, occurrence_key, source_kind, source_identity, root_cause_key, acceptance_key, location, " +
      "observed_behavior, evidence_json, discovered_at, recorded_at, imported from occurrences " +
      "where issue_id in (select id from issues where project_id = ?) order by id asc",
  )) {
    target(row.issue_id).occurrences.push(row);
  }
  for (const row of rows(
    "select issue_id, from_disposition, to_disposition, actor, occurred_at, recorded_at, reason, evidence_json, imported, " +
      "issue_revision from issue_transitions " +
      "where issue_id in (select id from issues where project_id = ?) order by id asc",
  )) {
    target(row.issue_id).transitions.push(row);
  }
  for (const row of rows(
    "select issue_id, kind, target, source_hash, legacy_project, legacy_bucket, legacy_entry_id, legacy_json, imported_at, " +
      "origin from provenance where issue_id in (select id from issues where project_id = ?) order by id asc",
  )) {
    target(row.issue_id).provenance.push(row);
  }
  for (const row of rows(
    "select issue_id, from_project_id, to_project_id, actor, reason, occurred_at, recorded_at, issue_revision " +
      "from issue_project_moves where issue_id in (select id from issues where project_id = ?) order by id asc",
  )) {
    target(row.issue_id).projectMoves.push(row);
  }
  for (const row of rows(
    "select from_issue as issue_id, relation, coalesce(to_ref, (select i.issue_ref from issues i where i.id = to_issue)) as toRef " +
      "from relations where from_issue in (select id from issues where project_id = ?) order by relation asc, toRef asc",
  )) {
    target(row.issue_id).relations.push({ relation: String(row.relation), toRef: String(row.toRef) });
  }
  return byIssue;
}

function milestonesOf(db: StoreDb, projectId: string): RemoteMilestone[] {
  const rows = db
    .prepare(
      "select milestone_id, name, effort_sessions, status, ordinal, revision, created_at, updated_at from project_milestones " +
        "where project_id = ? order by ordinal asc, milestone_id asc",
    )
    .all(projectId) as Array<Record<string, unknown>>;
  return rows.map((row) => ({
    milestoneId: String(row.milestone_id),
    name: String(row.name),
    effortSessions: typeof row.effort_sessions === "number" ? row.effort_sessions : null,
    status: row.status as RemoteMilestone["status"],
    ordinal: Number(row.ordinal),
    revision: Number(row.revision),
    createdAt: String(row.created_at),
    updatedAt: String(row.updated_at),
  }));
}

/**
 * `store collaboration migrate-export`: read one project out of a local/mirror lane as the portable
 * document the remote checkout admits. Identity, timestamps, revision and every history member are
 * preserved (the move path's `advance`/append policy is not used here), and no document-catalog
 * payload is carried. The digest is the SHA-256 of the manifest's compact JSON, so a reviewer can
 * recompute it from the written file.
 */
export async function exportRemoteMigration(
  context: StoreContext,
  request: Readonly<{ projectId: string; migrationId: string }>,
): Promise<Readonly<{ manifest: RemoteMigrationManifest; manifestDigest: string }>> {
  const projectId = typeof request?.projectId === "string" ? request.projectId.trim() : "";
  const migrationId = typeof request?.migrationId === "string" ? request.migrationId.trim() : "";
  if (projectId === "" || !UUID.test(migrationId)) {
    throw new StoreError(
      "remote.input-invalid",
      `${projectId === "" ? "--project" : "--migration-id"} is missing or malformed (a lowercase UUID for ` +
        "--migration-id). Nothing was read or written. Run `mstar schema --command store.collaboration.migrate-export` " +
        "for this verb's options.",
    );
  }
  const location = resolveCollaborationLocation(context);
  if (location.mode === "remote") {
    throw new StoreError(
      "collaboration.mode-unavailable",
      "This checkout resolves remote collaboration, where the provider is the authority and there is no local lane to " +
        "export. Run `migrate-export` in the local or mirror checkout BEFORE its remote bind retires the lane; nothing was read.",
    );
  }
  if ((await readProjectIdentity(context, projectId)) === null) {
    throw new ProjectError(
      "project.not-found",
      `Project ${projectId} is not registered in this checkout, so there is nothing to export. Register it with ` +
        "`mstar project register`; nothing was read.",
    );
  }
  const handle = await openCollaborationStore(context, "read");
  try {
    const db = handle.db;
    const history = historyOf(db, projectId);
    const issues = (db.prepare(`select ${ISSUE_COLUMNS} from issues where project_id = ? order by id asc`).all(projectId) as Array<
      Record<string, unknown>
    >).map((row): RemoteMigrationIssue => {
      const issueRef = row.issue_ref;
      if (typeof issueRef !== "string" || issueRef === "") {
        throw new StoreError(
          "collaboration.unreadable",
          `Issue ${String(row.id)} carries no portable reference, so it cannot be migrated without inventing an identity. ` +
            "Nothing was exported.",
          { issueId: row.id },
        );
      }
      const carried = history.get(String(row.id));
      const copy: MoveCopy = {
        issue: row,
        occurrences: carried?.occurrences ?? [],
        transitions: carried?.transitions ?? [],
        provenance: carried?.provenance ?? [],
        projectMoves: carried?.projectMoves ?? [],
        relations: carried?.relations ?? [],
      };
      return {
        issueRef: issueRef as IssueRef,
        ...(portableSubjectOfCopy(copy, {
          revision: "preserve",
          milestoneId: "source",
          appendProjectMove: false,
        }) as Omit<RemoteMigrationIssue, "issueRef">),
      };
    });
    const manifest: RemoteMigrationManifest = {
      version: 1,
      migrationId,
      projectId,
      source: { repoKey: location.repoKey, storeId: handle.authority.storeId, epoch: handle.authority.epoch },
      milestones: milestonesOf(db, projectId),
      issues,
    };
    return { manifest, manifestDigest: manifestDigestOf(manifest) };
  } finally {
    handle.close();
  }
}

/** note: The digest a reviewer recomputes from the written manifest file: SHA-256 of its compact JSON. */
export function manifestDigestOf(manifest: RemoteMigrationManifest): string {
  return createHash("sha256").update(JSON.stringify(manifest), "utf8").digest("hex");
}
