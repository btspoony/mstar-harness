import { randomUUID, createHash } from "node:crypto";
import {
  closeSync,
  existsSync,
  fsyncSync,
  linkSync,
  mkdirSync,
  openSync,
  rmSync,
  writeSync,
} from "node:fs";
import { basename, dirname, isAbsolute, join } from "node:path";
import { resolveCollaborationLocation } from "../../kernel/collaboration-identity.js";
import { openCollaborationStore, type IssueRef } from "../../kernel/collaboration-store.js";
import type { RemoteMilestone } from "./collaboration-remote.js";
import { portableSubjectOfCopy, StoreError, type MoveCopy, type StoreContext, type StoreDb } from "../../kernel/contracts.js";
import { ProjectError, readProjectIdentity } from "./project.js";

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
  source: Readonly<{ repoKey: string; storeId: string; epoch: number; revision: number }>;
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
 * `store collaboration migrate-export`: read one project out of a local/mirror lane in ONE deferred
 * read transaction, then publish the manifest create-only. Identity, timestamps, revision and every
 * history member are preserved; `source.revision` names the exact lane snapshot the export read.
 * Exit-success facts are produced only after the publish; a failure leaves any existing `--out`
 * byte-identical.
 */
export async function exportRemoteMigration(
  context: StoreContext,
  request: Readonly<{ projectId: string; migrationId: string; out: string }>,
): Promise<
  Readonly<{ manifestDigest: string; issues: number; milestones: number; sourceRevision: number; manifestFile: string }>
> {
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
  const out = typeof request?.out === "string" ? request.out : "";
  if (out === "" || !isAbsolute(out)) {
    throw new StoreError(
      "remote.input-invalid",
      "--out must be an absolute path for the manifest this export publishes. Nothing was read or written.",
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
    let manifest: RemoteMigrationManifest;
    let sourceRevision: number;
    db.exec("begin");
    try {
      const revision = db.prepare("select revision from collaboration_meta where id = 1").get() as
        | { revision?: unknown }
        | undefined;
      if (typeof revision?.revision !== "number" || !Number.isSafeInteger(revision.revision)) {
        throw new StoreError(
          "collaboration.unreadable",
          "The lane records no readable revision, so the export cannot name the snapshot it read. Nothing was exported.",
        );
      }
      sourceRevision = revision.revision;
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
      manifest = {
        version: 1,
        migrationId,
        projectId,
        source: {
          repoKey: location.repoKey,
          storeId: handle.authority.storeId,
          epoch: handle.authority.epoch,
          revision: sourceRevision,
        },
        milestones: milestonesOf(db, projectId),
        issues,
      };
      db.exec("commit");
    } catch (error) {
      try {
        db.exec("rollback");
      } catch {
      }
      throw error;
    }
    const manifestText = manifestCanonicalText(manifest);
    const manifestDigest = manifestDigestOf(manifestText);
    const manifestFile = publishManifest(out, manifestText);
    return {
      manifestDigest,
      issues: manifest.issues.length,
      milestones: manifest.milestones.length,
      sourceRevision,
      manifestFile,
    };
  } finally {
    handle.close();
  }
}

function publishManifest(out: string, manifestText: string): string {
  if (existsSync(out)) {
    throw new StoreError(
      "migration.output-exists",
      `A file already exists at ${out}; a manifest is create-only and is never overwritten. The existing file is ` +
        "byte-identical and unchanged. Choose a new --out path.",
    );
  }
  const dir = dirname(out);
  const tmp = join(dir, `.${basename(out)}.${String(process.pid)}.${randomUUID()}.tmp`);
  try {
    mkdirSync(dir, { recursive: true });
    const fd = openSync(tmp, "wx", 0o600);
    try {
      const bytes = Buffer.from(manifestText, "utf8");
      let offset = 0;
      while (offset < bytes.length) {
        const written = writeSync(fd, bytes, offset, bytes.length - offset);
        if (written <= 0) {
          throw new StoreError(
            "migration.publish-failed",
            `The manifest could not be published at ${out}: the file accepted no bytes at offset ${String(offset)}. ` +
              "The temp file was removed and any existing file is unchanged.",
          );
        }
        offset += written;
      }
      fsyncSync(fd);
    } finally {
      closeSync(fd);
    }
    linkSync(tmp, out);
    try {
      const directory = openSync(dir, "r");
      try {
        fsyncSync(directory);
      } finally {
        closeSync(directory);
      }
    } catch {
    }
    return out;
  } catch (error) {
    if (error instanceof StoreError) throw error;
    const code = error !== null && typeof error === "object" && "code" in error ? String(error.code) : "";
    if (code === "EEXIST" && existsSync(out)) {
      throw new StoreError(
        "migration.output-exists",
        `A file was published at ${out} while this manifest was being written; a manifest is create-only and never ` +
          "overwrites. That file is unchanged and no temp file remains.",
      );
    }
    throw new StoreError(
      "migration.publish-failed",
      `The manifest could not be published at ${out}: ${error instanceof Error ? error.message : String(error)}. The temp ` +
        "file was removed and any existing file is unchanged.",
    );
  } finally {
    try {
      rmSync(tmp, { force: true });
    } catch {
    }
  }
}

/**
 * note: The one manifest encoding: the exact bytes `migrate-export` publishes and the text every
 * manifest digest hashes. Pretty JSON, two-space indent, trailing newline.
 */
export function manifestCanonicalText(manifest: RemoteMigrationManifest): string {
  return `${JSON.stringify(manifest, null, 2)}\n`;
}

/**
 * note: The digest of a manifest's canonical text. A parsed manifest is re-serialized canonically; a string is
 * the published text already in hand, hashed verbatim.
 */
export function manifestDigestOf(source: RemoteMigrationManifest | string): string {
  return createHash("sha256")
    .update(typeof source === "string" ? source : manifestCanonicalText(source), "utf8")
    .digest("hex");
}
