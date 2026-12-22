import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import * as nodeOs from "node:os";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { afterAll, beforeAll, describe, expect, spyOn, test } from "bun:test";
import { resolveCollaborationLocation } from "./collaboration-identity.js";
import {
  COLLABORATION_CURRENT_COLUMNS,
  COLLABORATION_MIGRATIONS,
  applyCollaborationLadder,
  initializeCollaborationStore,
} from "./collaboration-store.js";
import {
  COLLABORATION_REPOSITORY_SCOPE_NAME,
  COLLABORATION_REPOSITORY_SCOPE_VERSION,
  REMOTE_CACHE_REBUILD_ROUTE,
  applyCollaborationRepositoryScope,
  planRepositoryIdentities,
  planRepositoryMilestones,
} from "./collaboration-repository-scope.js";
import { collisionIdentityKey, computeIdentityKey } from "./contracts.js";
import { SCHEMA_VERSION_TABLE_SQL, migrationChecksum } from "./store-db.js";

const AT = "2026-11-21T00:00:00.000Z";
const ROOT = mkdtempSync(join(tmpdir(), "mstar-repository-scope-"));
const HOME = join(ROOT, "home");
mkdirSync(HOME);
let homeSpy: { mockRestore(): void } | undefined;

beforeAll(() => {
  homeSpy = spyOn(nodeOs, "homedir").mockImplementation(() => HOME);
});

afterAll(() => {
  homeSpy?.mockRestore();
  rmSync(ROOT, { recursive: true, force: true });
});

let sequence = 0;

function ref(suffix: string): string {
  return `mstar:issue:${suffix.padStart(8, "0")}-1111-4111-8111-${suffix.padStart(12, "0")}`;
}

function tempRoot(label: string): string {
  const root = join(ROOT, `${label}-${sequence++}`);
  mkdirSync(root, { recursive: true });
  return root;
}

type Seed = (db: DatabaseSync) => void;

function writeLedger(db: DatabaseSync, migrations: readonly { version: number; name: string; sql: string }[], count: number): void {
  db.exec(SCHEMA_VERSION_TABLE_SQL);
  for (const migration of migrations.slice(0, count)) {
    db.exec(migration.sql);
    db.prepare("insert into schema_version(version, name, checksum, applied_at) values (?, ?, ?, ?)").run(
      migration.version,
      migration.name,
      migrationChecksum(migration),
      AT,
    );
  }
}

function createV11Lane(label: string, seed: Seed): string {
  const root = tempRoot(label);
  const dbPath = join(root, "collaboration.db");
  const db = new DatabaseSync(dbPath);
  try {
    writeLedger(db, COLLABORATION_MIGRATIONS, 11);
    db.prepare(
      "insert into collaboration_meta(id, repository_key, mode, store_id, authority_state, authority_epoch, revision, " +
        "created_at, activated_at) values (1, 'github.com/acme/lane', 'local', 'v11-store', 'active', 1, 2, ?, ?)",
    ).run(AT, AT);
    seed(db);
  } finally {
    db.close();
  }
  return dbPath;
}

function createV7Lane(label: string, seed: Seed): string {
  const root = tempRoot(label);
  const dbPath = join(root, "collaboration.db");
  const db = new DatabaseSync(dbPath);
  try {
    writeLedger(db, COLLABORATION_MIGRATIONS, 7);
    db.prepare(
      "insert into collaboration_meta(id, repository_key, mode, store_id, authority_state, authority_epoch, revision, " +
        "catalog_revision, created_at, activated_at) values (1, 'github.com/acme/lane', 'local', 'v7-store', 'active', 1, 2, 0, ?, ?)",
    ).run(AT, AT);
    seed(db);
  } finally {
    db.close();
  }
  return dbPath;
}

function withDb<T>(dbPath: string, apply: (db: DatabaseSync) => T): T {
  const db = new DatabaseSync(dbPath);
  try {
    return apply(db);
  } finally {
    db.close();
  }
}

function runTransform(dbPath: string) {
  return withDb(dbPath, (db) => {
    db.exec("begin immediate");
    try {
      const receipt = applyCollaborationRepositoryScope(db, dbPath);
      db.exec("commit");
      return receipt;
    } catch (error) {
      try {
        db.exec("rollback");
      } catch {
      }
      throw error;
    }
  });
}

function runLadder(dbPath: string) {
  return withDb(dbPath, (db) => {
    db.exec("begin immediate");
    try {
      const result = applyCollaborationLadder(db, dbPath);
      db.exec("commit");
      return result;
    } catch (error) {
      try {
        db.exec("rollback");
      } catch {
      }
      throw error;
    }
  });
}

function tableNames(db: DatabaseSync): string[] {
  return (db.prepare("select name from sqlite_master where type = 'table' order by name").all() as Array<{ name: string }>)
    .map((row) => row.name)
    .filter((name) => !name.startsWith("sqlite_"));
}

function tableColumns(db: DatabaseSync, table: string): string[] {
  return (db.prepare(`pragma table_info(${table})`).all() as Array<{ name: string }>).map((row) => row.name);
}

function rows(db: DatabaseSync, sql: string): Array<Record<string, unknown>> {
  return db.prepare(sql).all() as Array<Record<string, unknown>>;
}

function insertIssue(
  db: DatabaseSync,
  input: {
    id: string;
    projectId: string;
    issueRef: string;
    identityKey: string;
    title?: string;
    milestoneId?: string | null;
  },
): void {
  db.prepare(
    "insert into issues(id, project_id, title, kind, severity, disposition, impact, acceptance, created_at, " +
      "updated_at, revision, provider, identity_key, issue_ref, milestone_id) " +
      "values (?, ?, ?, 'bug', 'high', 'open', 'impact', 'acceptance', ?, ?, 1, 'local', ?, ?, ?)",
  ).run(
    input.id,
    input.projectId,
    input.title ?? `Issue ${input.id}`,
    AT,
    AT,
    input.identityKey,
    input.issueRef,
    input.milestoneId ?? null,
  );
}

function insertOccurrence(
  db: DatabaseSync,
  input: {
    id: number;
    issueId: string;
    occurrenceKey: string;
    sourceIdentity: string;
    rootCauseKey?: string;
    acceptanceKey?: string;
  },
): void {
  db.prepare(
    "insert into occurrences(id, issue_id, occurrence_key, source_kind, source_identity, root_cause_key, " +
      "acceptance_key, location, observed_behavior, evidence_json, discovered_at, recorded_at) " +
      "values (?, ?, ?, 'review', ?, ?, ?, 'loc', 'observed', '[]', ?, ?)",
  ).run(
    input.id,
    input.issueId,
    input.occurrenceKey,
    input.sourceIdentity,
    input.rootCauseKey ?? "root",
    input.acceptanceKey ?? "accept",
    AT,
    AT,
  );
}

function insertMilestone(
  db: DatabaseSync,
  input: { id: string; projectId: string; name: string; ordinal: number; status?: string },
): void {
  db.prepare(
    "insert into project_milestones(milestone_id, project_id, project_kind, name, effort_sessions, status, ordinal, " +
      "revision, created_at, updated_at) values (?, ?, 'project', ?, null, ?, ?, 1, ?, ?)",
  ).run(input.id, input.projectId, input.name, input.status ?? "planned", input.ordinal, AT, AT);
}

function insertProject(db: DatabaseSync, projectId: string): void {
  db.prepare(
    "insert into projects(project_id, title, description, relative_path, lifecycle, revision, registered_at, " +
      "updated_at, source_hash) values (?, ?, null, ?, 'active', 1, ?, ?, null)",
  ).run(projectId, `Project ${projectId}`, `projects/${projectId}`, AT, AT);
}

function insertMove(
  db: DatabaseSync,
  input: { operationId: string; phase: string; route: string; issueRef: string; sourceIssueId?: string | null },
): void {
  db.prepare(
    "insert into issue_moves(operation_id, role, route, request_hash, issue_ref, source_issue_id, destination_issue_id, " +
      "source_authority, destination_authority, destination_project, actor, reason, phase, payload_json, payload_digest, " +
      "staged_counts, source_store_id, source_epoch, removed_sync_rows, created_at, updated_at) " +
      "values (?, 'source', ?, 'hash', ?, ?, null, 'source-repo', 'dest-repo', 'p-dest', 'project-manager', 'move', ?, " +
      "'{\"reason\":\"move\"}', 'digest', '{}', 'v11-store', 1, 0, ?, ?)",
  ).run(input.operationId, input.route, input.issueRef, input.sourceIssueId ?? null, input.phase, AT, AT);
}

function semanticSnapshot(dbPath: string): Record<string, unknown> {
  return withDb(dbPath, (db) => ({
    issues: rows(
      db,
      "select id, title, kind, severity, disposition, impact, acceptance, owner, registered_at, closed_at, " +
        "closure_note, created_at, updated_at, revision, provider, external_id, url, issue_ref, milestone_id " +
        "from issues order by id",
    ),
    occurrences: rows(db, "select * from occurrences order by id"),
    transitions: rows(db, "select * from issue_transitions order by id"),
    relations: rows(db, "select * from relations order by from_issue, relation, to_issue"),
    provenance: rows(db, "select * from provenance order by id"),
    counter: rows(db, "select * from issue_counter"),
    meta: rows(db, "select * from collaboration_meta"),
  }));
}

describe("repository-scoped identity helpers", () => {
  test("canonical and collision keys depend on the normalized triple and issue_ref", () => {
    const canonical = computeIdentityKey("src/path", "root", "accept");
    expect(computeIdentityKey("  src/path  ", "root", "accept")).toBe(canonical);
    expect(computeIdentityKey("src/path", "other-root", "accept")).not.toBe(canonical);
    const collision = collisionIdentityKey(ref("1"), "src/path", "root", "accept");
    expect(collision).not.toBe(canonical);
    expect(collisionIdentityKey(ref("2"), "src/path", "root", "accept")).not.toBe(collision);
  });

  test("milestone planning renumbers globally and disambiguates folded name collisions", () => {
    const plan = planRepositoryMilestones([
      { milestone_id: "m-b1", project_id: "p-b", name: "caf\u00e9", effort_sessions: null, status: "planned", ordinal: 0, revision: 1, created_at: AT, updated_at: AT },
      { milestone_id: "m-a2", project_id: "p-a", name: "Backlog [m-b0]", effort_sessions: 2, status: "active", ordinal: 1, revision: 1, created_at: AT, updated_at: AT },
      { milestone_id: "m-b0", project_id: "p-b", name: "Backlog", effort_sessions: null, status: "planned", ordinal: 0, revision: 1, created_at: AT, updated_at: AT },
      { milestone_id: "m-a1", project_id: "p-a", name: "Backlog", effort_sessions: null, status: "planned", ordinal: 0, revision: 1, created_at: AT, updated_at: AT },
      { milestone_id: "m-b2", project_id: "p-b", name: "CAFE\u0301", effort_sessions: null, status: "planned", ordinal: 1, revision: 1, created_at: AT, updated_at: AT },
    ]);
    expect(plan.ordered.map((row) => row.milestone_id)).toEqual(["m-a1", "m-a2", "m-b0", "m-b1", "m-b2"]);
    expect(plan.ordered.map((row) => plan.byId[row.milestone_id]!.new_ordinal)).toEqual([0, 1, 2, 3, 4]);
    expect(plan.byId["m-a1"]!.new_name).toBe("Backlog");
    expect(plan.byId["m-b0"]!.new_name).toBe("Backlog [m-b0]-2");
    expect(plan.renames.map((entry) => entry.milestone_id)).toContain("m-b0");
  });

  test("identity planning keeps the first colliding issue canonical by (issue_ref, id)", () => {
    const identityKey = computeIdentityKey("shared", "root", "accept");
    const plan = planRepositoryIdentities(
      [
        { id: "I-000002", project_id: "p-a", issue_ref: ref("1"), identity_key: identityKey },
        { id: "I-000001", project_id: "p-b", issue_ref: ref("2"), identity_key: identityKey },
        { id: "I-000003", project_id: "p-a", issue_ref: ref("3"), identity_key: computeIdentityKey("other", "root", "accept") },
      ],
      [
        { id: 1, issue_id: "I-000002", source_identity: "shared", root_cause_key: "root", acceptance_key: "accept" },
        { id: 2, issue_id: "I-000001", source_identity: " shared ", root_cause_key: "root", acceptance_key: "accept" },
        { id: 3, issue_id: "I-000003", source_identity: "other", root_cause_key: "root", acceptance_key: "accept" },
      ],
    );
    expect(plan.byId["I-000002"]!.role).toBe("first-keeps-canonical");
    expect(plan.byId["I-000001"]!.role).toBe("collision-key");
    expect(plan.byId["I-000001"]!.newIdentityKey).not.toBe(plan.byId["I-000002"]!.newIdentityKey);
    expect(plan.byId["I-000003"]!.role).toBe("unique-canonical");
    expect(plan.collisions).toHaveLength(1);
    expect(plan.collisions[0]!.members.map((member) => member.id)).toEqual(["I-000002", "I-000001"]);
  });
});

describe("fresh v12 collaboration store creation", () => {
  test("creates the v12 inventory with no project tables or columns", async () => {
    const checkout = tempRoot("fresh-store");
    execFileSync("git", ["init", "-q"], { cwd: checkout });
    execFileSync("git", ["remote", "add", "origin", "https://github.com/acme/repo-scope-fresh.git"], { cwd: checkout });
    writeFileSync(join(checkout, ".mstarc"), "[collaboration]\nmode=local\n");
    const context = { harnessDir: join(checkout, ".mstar"), checkoutRoot: checkout };
    const location = resolveCollaborationLocation(context);
    const authority = await initializeCollaborationStore(location);
    const latest = COLLABORATION_MIGRATIONS[COLLABORATION_MIGRATIONS.length - 1]!;
    expect(authority.schemaVersion).toBe(latest.version);
    withDb(location.dbPath, (db) => {
      const tables = tableNames(db);
      expect(tables).not.toContain("projects");
      expect(tables).not.toContain("project_bindings");
      expect(tables).not.toContain("project_milestones");
      expect(tables).not.toContain("issue_project_moves");
      expect(tables).toContain("repository_binding");
      expect(tables).toContain("milestones");
      expect(new Set(tables)).toEqual(new Set([...Object.keys(COLLABORATION_CURRENT_COLUMNS), "schema_version"]));
      for (const table of tables) {
        if (table === "schema_version") continue;
        const columns = tableColumns(db, table);
        expect([...columns].sort()).toEqual([...COLLABORATION_CURRENT_COLUMNS[table]!].sort());
      }
      const ledger = rows(db, "select version, name from schema_version order by version");
      expect(ledger.find((entry) => entry.version === COLLABORATION_REPOSITORY_SCOPE_VERSION)).toEqual({
        version: COLLABORATION_REPOSITORY_SCOPE_VERSION,
        name: COLLABORATION_REPOSITORY_SCOPE_NAME,
      });
      expect(ledger.at(-1)).toEqual({
        version: COLLABORATION_MIGRATIONS[COLLABORATION_MIGRATIONS.length - 1]!.version,
        name: COLLABORATION_MIGRATIONS[COLLABORATION_MIGRATIONS.length - 1]!.name,
      });
      expect(db.prepare("pragma foreign_key_check").all()).toEqual([]);
    });
  });
});

describe("v11 to v12 repository-scope transform", () => {
  test("flattens projects, resolves ordinal/name/identity collisions and preserves semantics", () => {
    const dbPath = createV11Lane("collisions", (db) => {
      insertProject(db, "p-a");
      insertProject(db, "p-b");
      db.prepare(
        "insert into project_bindings(project_id, provider, workspace, team, remote_project, revision, updated_at) " +
          "values ('p-a', 'linear', '42ch', 'NSD', 'P-NSD-1', 2, ?)",
      ).run(AT);
      insertMilestone(db, { id: "m-a1", projectId: "p-a", name: "Backlog", ordinal: 0, status: "active" });
      insertMilestone(db, { id: "m-a2", projectId: "p-a", name: "Backlog [m-b0]", ordinal: 1 });
      insertMilestone(db, { id: "m-b0", projectId: "p-b", name: "Backlog", ordinal: 0 });
      insertMilestone(db, { id: "m-b1", projectId: "p-b", name: "backlog ", ordinal: 1 });
      insertIssue(db, { id: "I-000002", projectId: "p-a", issueRef: ref("1"), identityKey: "legacy-key-a", milestoneId: "m-a1" });
      insertIssue(db, { id: "I-000001", projectId: "p-b", issueRef: ref("2"), identityKey: "legacy-key-b", milestoneId: "m-b0" });
      insertIssue(db, {
        id: "I-000003",
        projectId: "ghost-project",
        issueRef: ref("3"),
        identityKey: computeIdentityKey("orphan/source", "root", "accept"),
      });
      insertOccurrence(db, { id: 1, issueId: "I-000002", occurrenceKey: "occ-1", sourceIdentity: "review/collide", rootCauseKey: "root-collide", acceptanceKey: "accept-collide" });
      insertOccurrence(db, { id: 2, issueId: "I-000001", occurrenceKey: "occ-2", sourceIdentity: " review/collide ", rootCauseKey: "root-collide", acceptanceKey: "accept-collide" });
      insertOccurrence(db, { id: 3, issueId: "I-000003", occurrenceKey: "occ-3", sourceIdentity: "orphan/source" });
      db.prepare(
        "insert into issue_transitions(id, issue_id, from_disposition, to_disposition, recorded_at, reason, evidence_json, " +
          "issue_revision) values (1, 'I-000002', 'open', 'resolved', ?, 'closed', '[]', 2)",
      ).run(AT);
      db.prepare(
        "insert into relations(from_issue, relation, to_issue) values ('I-000001', 'related', 'I-000002')",
      ).run();
      db.prepare(
        "insert into provenance(id, issue_id, kind, target, source_hash) values (1, 'I-000003', 'review', 'src', 'sha')",
      ).run();
      db.prepare(
        "insert into issue_project_moves(id, issue_id, from_project_id, to_project_id, actor, reason, occurred_at, " +
          "recorded_at, issue_revision) values (1, 'I-000002', 'p-a', 'p-b', 'project-manager', 'moved', ?, ?, 1)",
      ).run(AT, AT);
    });
    const before = semanticSnapshot(dbPath);
    const receipt = runTransform(dbPath);
    expect(receipt.fromVersion).toBe(11);
    expect(receipt.toVersion).toBe(COLLABORATION_REPOSITORY_SCOPE_VERSION);
    expect(receipt.repositoryBinding).toEqual({
      provider: "linear",
      workspace: "42ch",
      team: "NSD",
      remote_project: "P-NSD-1",
      revision: 2,
      updated_at: AT,
    });
    expect(receipt.archived.projects).toHaveLength(2);
    expect(receipt.archived.projectBindings).toHaveLength(1);
    expect(receipt.archived.issueProjectMoves).toHaveLength(1);
    expect(receipt.orphanIssueProjectCount).toBe(1);
    expect(receipt.identityCollisions).toHaveLength(1);
    expect(receipt.milestoneRenames.map((entry) => entry.milestone_id).sort()).toEqual(["m-b0", "m-b1"]);
    expect(receipt.milestoneNameCollisions).toHaveLength(1);
    expect(receipt.milestoneNameCollisions[0]!.members).toHaveLength(3);

    withDb(dbPath, (db) => {
      const tables = tableNames(db);
      for (const dropped of ["projects", "project_bindings", "project_milestones", "issue_project_moves"]) {
        expect(tables).not.toContain(dropped);
      }
      for (const table of tables) {
        if (table === "schema_version") continue;
        for (const forbidden of ["project_id", "project_key", "destination_project", "project_kind"]) {
          expect(tableColumns(db, table)).not.toContain(forbidden);
        }
      }
      const binding = rows(db, "select * from repository_binding");
      expect(binding).toEqual([
        {
          id: 1,
          provider: "linear",
          workspace: "42ch",
          team: "NSD",
          remote_project: "P-NSD-1",
          revision: 2,
          updated_at: AT,
        },
      ]);
      const milestones = rows(db, "select * from milestones order by ordinal");
      expect(milestones.map((row) => row.milestone_id)).toEqual(["m-a1", "m-a2", "m-b0", "m-b1"]);
      expect(milestones.map((row) => row.ordinal)).toEqual([0, 1, 2, 3]);
      expect(milestones.map((row) => row.name)).toEqual(["Backlog", "Backlog [m-b0]", "Backlog [m-b0]-2", "backlog  [m-b1]"]);
      expect(milestones.find((row) => row.milestone_id === "m-a1")!.status).toBe("active");
      const issues = rows(db, "select * from issues order by id");
      expect(issues).toHaveLength(3);
      expect(issues.find((row) => row.id === "I-000002")!.identity_key).not.toBe(
        issues.find((row) => row.id === "I-000001")!.identity_key,
      );
      expect(issues.find((row) => row.id === "I-000010")).toBeUndefined();
      expect(issues.find((row) => row.id === "I-000003")!.milestone_id).toBeNull();
      expect(rows(db, "select count(*) as n from occurrences")[0]!.n).toBe(3);
      expect(db.prepare("pragma foreign_key_check").all()).toEqual([]);
    });
    const after = semanticSnapshot(dbPath);
    expect(after).toEqual(before);
  });

  test("folds the sync ledger and archives terminal local-local moves", () => {
    const dbPath = createV11Lane("moves-sync", (db) => {
      insertIssue(db, { id: "I-000001", projectId: "p-a", issueRef: ref("1"), identityKey: computeIdentityKey("s1", "r", "a") });
      insertOccurrence(db, { id: 1, issueId: "I-000001", occurrenceKey: "occ-1", sourceIdentity: "s1" });
      db.prepare(
        "insert into issue_sync_state(binding_id, direction, local_id, external_id, item_state, revision, updated_at) " +
          "values ('old-binding-a', 'push', 'I-000001', 'EXT-1', 'applied', 1, ?), ('old-binding-b', 'pull', 'I-000001', null, 'pending', 2, ?)",
      ).run(AT, AT);
      db.prepare("insert into sync_cursor(binding_id, direction, cursor, updated_at) values ('old-a', 'push', 'c1', ?)").run(AT);
      db.prepare(
        "insert into sync_runs(binding_id, direction, run_id, holder_pid, holder_host, started_at, reason) " +
          "values ('old-a', 'push', 'run-1', 42, 'host', ?, 'sync')",
      ).run(AT);
      insertMove(db, { operationId: "op-local-local", phase: "published", route: "local-local", issueRef: ref("9") });
      insertMove(db, { operationId: "op-cross", phase: "discarded", route: "local-remote", issueRef: ref("8"), sourceIssueId: "I-000001" });
    });
    const receipt = runTransform(dbPath);
    expect(receipt.archived.terminalLocalLocalMoves).toHaveLength(1);
    expect(receipt.archived.terminalLocalLocalMoves[0]!.operation_id).toBe("op-local-local");
    withDb(dbPath, (db) => {
      expect(rows(db, "select distinct binding_id from issue_sync_state")).toEqual([{ binding_id: "linear:repository" }]);
      expect(rows(db, "select binding_id from sync_cursor")).toEqual([{ binding_id: "linear:repository" }]);
      expect(rows(db, "select binding_id from sync_runs")).toEqual([{ binding_id: "linear:repository" }]);
      const moves = rows(db, "select operation_id, route, payload_json from issue_moves");
      expect(moves).toEqual([{ operation_id: "op-cross", route: "local-remote", payload_json: '{"reason":"move"}' }]);
      const info = db.prepare("pragma table_info(issue_moves)").all() as Array<{ name: string; dflt_value: unknown }>;
      expect(info.map((row) => row.name)).not.toContain("destination_project");
      expect(info.find((row) => row.name === "route")!.dflt_value).toBeNull();
    });
  });

  test("v7 lanes run v8 through v12 in one ladder", () => {
    const dbPath = createV7Lane("v7-ladder", (db) => {
      db.prepare(
        "insert into catalog_entities(kind, id, title, description, root_kind, relative_path, lifecycle, revision, " +
          "registered_at, updated_at) values ('project', 'p-v7', 'V7 Project', null, 'projects', 'projects/p-v7', 'active', 1, ?, ?)",
      ).run(AT, AT);
      insertIssue(db, { id: "I-000001", projectId: "p-v7", issueRef: ref("1"), identityKey: computeIdentityKey("legacy", "r", "a") });
      insertOccurrence(db, { id: 1, issueId: "I-000001", occurrenceKey: "occ-1", sourceIdentity: "legacy" });
    });
    const before = withDb(dbPath, (db) => rows(db, "select * from occurrences order by id"));
    const result = runLadder(dbPath);
    expect(result.fromVersion).toBe(7);
    expect(result.repositoryScope?.fromVersion).toBe(11);
    expect(result.repositoryScope?.toVersion).toBe(COLLABORATION_REPOSITORY_SCOPE_VERSION);
    withDb(dbPath, (db) => {
      expect(rows(db, "select version from schema_version order by version").map((row) => row.version)).toEqual(
        COLLABORATION_MIGRATIONS.map((migration) => migration.version),
      );
      expect(tableNames(db)).not.toContain("projects");
      expect(tableNames(db)).toContain("repository_binding");
      expect(tableNames(db)).toContain("milestones");
      expect(rows(db, "select id, identity_key, issue_ref from issues").map((row) => row.id)).toEqual(["I-000001"]);
      expect(rows(db, "select * from occurrences order by id")).toEqual(before);
      expect(db.prepare("pragma foreign_key_check").all()).toEqual([]);
    });
  });
});

describe("repository-scope preflight refusals", () => {
  test("two effective project bindings refuse without mutation", () => {
    const dbPath = createV11Lane("two-bindings", (db) => {
      insertProject(db, "p-a");
      insertProject(db, "p-b");
      db.prepare(
        "insert into project_bindings(project_id, provider, workspace, team, remote_project, revision, updated_at) " +
          "values ('p-a', 'linear', '42ch', 'NSD', 'P-A', 1, ?), ('p-b', 'linear', '42ch', 'NSD', 'P-B', 1, ?)",
      ).run(AT, AT);
    });
    expect(() => runTransform(dbPath)).toThrow(/multiple-effective-bindings|effective Linear project bindings/);
    withDb(dbPath, (db) => {
      expect(rows(db, "select count(*) as n from project_bindings")[0]!.n).toBe(2);
      expect(tableNames(db)).toContain("projects");
    });
  });

  test("a non-terminal cross-authority move refuses without mutation", () => {
    const dbPath = createV11Lane("non-terminal-move", (db) => {
      insertMove(db, { operationId: "op-staged", phase: "staged", route: "local-remote", issueRef: ref("1") });
    });
    expect(() => runTransform(dbPath)).toThrow(/non-terminal cross-authority move/);
    withDb(dbPath, (db) => {
      expect(rows(db, "select phase from issue_moves")).toEqual([{ phase: "staged" }]);
    });
  });

  test("an issue without an occurrence refuses", () => {
    const dbPath = createV11Lane("missing-occurrence", (db) => {
      insertIssue(db, { id: "I-000001", projectId: "p-a", issueRef: ref("1"), identityKey: "old-key" });
    });
    expect(() => runTransform(dbPath)).toThrow(/have no occurrence/);
    withDb(dbPath, (db) => {
      expect(tableNames(db)).toContain("projects");
    });
  });

  test("duplicate sync ledger rows refuse", () => {
    const dbPath = createV11Lane("sync-duplicate", (db) => {
      insertIssue(db, { id: "I-000001", projectId: "p-a", issueRef: ref("1"), identityKey: "old-key" });
      insertOccurrence(db, { id: 1, issueId: "I-000001", occurrenceKey: "occ-1", sourceIdentity: "s1" });
      db.prepare(
        "insert into issue_sync_state(binding_id, direction, local_id, item_state, revision, updated_at) " +
          "values ('binding-a', 'push', 'I-000001', 'applied', 1, ?), ('binding-b', 'push', 'I-000001', 'pending', 2, ?)",
      ).run(AT, AT);
    });
    expect(() => runTransform(dbPath)).toThrow(/fold its sync ledger/);
  });

  test("a tampered v1-v11 checksum refuses the ladder", () => {
    const dbPath = createV11Lane("checksum-tamper", (db) => {
      db.prepare("update schema_version set checksum = ? where version = 4").run("e".repeat(64));
    });
    expect(() => runLadder(dbPath)).toThrow(/not this build's compiled/);
    withDb(dbPath, (db) => {
      expect(rows(db, "select max(version) as n from schema_version")[0]!.n).toBe(11);
    });
  });

  test("the v11 upgrade leaves v1-v11 ledger names and checksums untouched", () => {
    const dbPath = createV11Lane("ledger-history", (db) => {
      insertProject(db, "p-a");
      insertIssue(db, { id: "I-000001", projectId: "p-a", issueRef: ref("1"), identityKey: computeIdentityKey("s1", "r", "a") });
      insertOccurrence(db, { id: 1, issueId: "I-000001", occurrenceKey: "occ-1", sourceIdentity: "s1" });
    });
    const history = withDb(dbPath, (db) => rows(db, "select version, name, checksum from schema_version order by version"));
    const result = runLadder(dbPath);
    expect(result.repositoryScope).not.toBeNull();
    withDb(dbPath, (db) => {
      const ledger = rows(db, "select version, name, checksum from schema_version order by version");
      expect(ledger.slice(0, 11)).toEqual(history);
      expect(ledger.find((entry) => entry.version === COLLABORATION_REPOSITORY_SCOPE_VERSION)).toMatchObject({
        version: COLLABORATION_REPOSITORY_SCOPE_VERSION,
        name: COLLABORATION_REPOSITORY_SCOPE_NAME,
      });
      expect(ledger.at(-1)).toMatchObject({
        version: COLLABORATION_MIGRATIONS[COLLABORATION_MIGRATIONS.length - 1]!.version,
        name: COLLABORATION_MIGRATIONS[COLLABORATION_MIGRATIONS.length - 1]!.name,
      });
    });
  });
});

describe("remote cache v12 rewrite and refusal", () => {
  function seedRemote(db: DatabaseSync, options: { outbox?: (db: DatabaseSync) => void; batches?: boolean } = {}): void {
    db.prepare(
      "insert into remote_bindings(generation, project_key, selector_commit, provider, workspace_id, team_id, " +
        "provider_project_id, journal_issue_id, writer_id, verified_at, verification_json) " +
        "values (3, 'p-a', ?, 'linear', 'ws-1', 'team-1', 'provider-project-1', 'journal-1', 'writer-1', ?, ?)",
    ).run(
      "a".repeat(40),
      AT,
      JSON.stringify({
        projectId: "p-a",
        scope: { provider: "linear", workspaceId: "ws-1", teamId: "team-1", projectId: "provider-project-1" },
        journalIssueId: "journal-1",
        checkedAt: AT,
        outcome: { kind: "verified", readerId: "reader-1", writerId: "writer-1", capabilities: {} },
      }),
    );
    db.prepare(
      "insert into remote_observations(generation, project_key, revision, as_of, completeness, code, snapshot_json, received_at) " +
        "values (3, 'p-a', 2, ?, 'complete', null, '{\"asOf\":\"2026-11-21T00:00:00.000Z\"}', ?)",
    ).run(AT, AT);
    db.prepare(
      "insert into remote_issue_identities(generation, project_key, provider_issue_id, issue_ref) values (3, 'p-a', 'prov-1', ?)",
    ).run(ref("1"));
    if (options.batches !== false) {
      db.prepare(
        "insert into remote_outbox_batches(batch_id, attempt_id, kind, generation, project_key, origin_json, " +
          "observation_revision, as_of, item_count, from_index, admitted_at, state) " +
          "values ('batch-1', 'batch-attempt-1', 'migration', 3, 'p-a', '{\"migrationId\":\"mig-1\"}', 2, ?, 2, 0, ?, 'admitted')",
      ).run(AT, AT);
    }
    options.outbox?.(db);
  }

  test("a cache with sent or unsettled outbox work refuses with the rebuild route", () => {
    const scenarios: Array<{ name: string; seed: (db: DatabaseSync) => void }> = [
      {
        name: "unconfirmed",
        seed: (db) => {
          db.prepare(
            "insert into remote_outbox(operation_id, generation, project_key, request_hash, request_json, state, " +
              "attempt_id, created_at, updated_at) values ('op-1', 3, 'p-a', 'hash', '{}', 'unconfirmed', 'attempt-1', ?, ?)",
          ).run(AT, AT);
        },
      },
      {
        name: "receipt",
        seed: (db) => {
          db.prepare(
            "insert into remote_outbox(operation_id, generation, project_key, request_hash, request_json, state, " +
              "created_at, updated_at) values ('op-1', 3, 'p-a', 'hash', '{}', 'enqueued', ?, ?)",
          ).run(AT, AT);
          db.prepare(
            "insert into remote_outbox_receipts(operation_id, receipt_hash, source, outcome, evidence_json, recorded_at) " +
              "values ('op-1', 'receipt-hash', 'receipt', 'confirmed', '{}', ?)",
          ).run(AT);
        },
      },
      {
        name: "conflict-chain",
        seed: (db) => {
          db.prepare(
            "insert into remote_outbox(operation_id, generation, project_key, request_hash, request_json, state, " +
              "created_at, updated_at) values ('op-2', 3, 'p-a', 'hash', '{}', 'conflict', ?, ?)",
          ).run(AT, AT);
          db.prepare(
            "insert into remote_outbox(operation_id, generation, project_key, request_hash, request_json, state, " +
              "resolved_by, created_at, updated_at) values ('op-1', 3, 'p-a', 'hash', '{}', 'conflict', 'op-2', ?, ?)",
          ).run(AT, AT);
        },
      },
    ];
    for (const scenario of scenarios) {
      const dbPath = createV11Lane(`remote-unsafe-${scenario.name}`, (db) => {
        seedRemote(db, { batches: false, outbox: scenario.seed });
      });
      expect(() => runTransform(dbPath)).toThrow(REMOTE_CACHE_REBUILD_ROUTE.slice(0, 80));
      withDb(dbPath, (db) => {
        expect(tableNames(db)).toContain("projects");
        expect(rows(db, "select project_key from remote_bindings")).toEqual([{ project_key: "p-a" }]);
      });
    }
  });

  test("multiple remote bindings in one generation refuse", () => {
    const dbPath = createV11Lane("remote-multi", (db) => {
      seedRemote(db, {
        batches: false,
        outbox: (lane) => {
          lane.prepare(
            "insert into remote_bindings(generation, project_key, selector_commit, provider, workspace_id, team_id, " +
              "provider_project_id, journal_issue_id, writer_id, verified_at, verification_json) " +
              "values (3, 'p-b', ?, 'linear', 'ws-1', 'team-1', 'provider-project-2', 'journal-2', 'writer-1', ?, '{}')",
          ).run("a".repeat(40), AT);
        },
      });
    });
    expect(() => runTransform(dbPath)).toThrow(/one binding per generation/);
  });

  test("a safe unsent remote cache is rewritten and its observations invalidated", () => {
    const callerOperation = "11111111-1111-4111-8111-111111111111";
    const oldMigrationOperation = "22222222-2222-4222-8222-222222222222";
    const migrationId = "33333333-3333-4333-8333-333333333333";
    const migrationKey = `${migrationId}:${ref("1")}`;
    let oldOrdinaryHash = "";
    let oldMigrationHash = "";
    const dbPath = createV11Lane("remote-safe", (db) => {
      seedRemote(db, {
        outbox: (lane) => {
          const ordinaryRequest = {
            binding: {
              generation: 3,
              projectKey: "p-a",
              selectorCommit: "a".repeat(40),
              provider: "linear",
              workspaceId: "ws-1",
              teamId: "team-1",
              projectId: "provider-project-1",
              journalIssueId: "journal-1",
              writerId: "writer-1",
            },
            event: {
              version: 1,
              repoKey: "github.com/acme/lane",
              projectId: "p-a",
              operationId: callerOperation,
              parents: [],
              change: {
                kind: "issue-create",
                issueRef: ref("1"),
                mstar: {
                  fields: {
                    title: "Issue",
                    kind: "bug",
                    severity: "high",
                    disposition: "open",
                    impact: "i",
                    acceptance: "a",
                    owner: null,
                    registeredAt: null,
                    closedAt: null,
                    closureNote: null,
                    createdAt: AT,
                    updatedAt: AT,
                    revision: 1,
                    milestoneId: null,
                  },
                  occurrences: [],
                  transitions: [],
                  relations: [],
                  provenance: [],
                  projectMoves: [],
                },
              },
            },
            target: null,
            expectedHeads: [],
            origin: { verb: "captureIssue", request: { input: { projectId: "p-a", title: "Issue" }, actor: "project-manager" } },
          };
          const migrationRequest = {
            binding: {
              generation: 3,
              projectKey: "p-a",
              selectorCommit: "a".repeat(40),
              provider: "linear",
              workspaceId: "ws-1",
              teamId: "team-1",
              projectId: "provider-project-1",
              journalIssueId: "journal-1",
              writerId: "writer-1",
            },
            event: {
              version: 1,
              repoKey: "github.com/acme/lane",
              projectId: "p-a",
              operationId: oldMigrationOperation,
              parents: [],
              change: {
                kind: "project-replace",
                project: { projectId: "p-a", milestones: [{ milestoneId: "m-1", name: "M1", status: "planned", ordinal: 0, effortSessions: null }] },
              },
            },
            target: "journal-1",
            expectedHeads: [],
            origin: {
              verb: "remote-migrate",
              request: { migrationId, issueRef: ref("1"), attempt: 1, manifestDigest: "digest" },
            },
          };
          lane
            .prepare(
              "insert into remote_outbox(operation_id, generation, project_key, request_hash, request_json, state, " +
                "batch_id, created_at, updated_at) values (?, 3, 'p-a', 'old-ordinary-hash', ?, 'enqueued', null, ?, ?)",
            )
            .run(callerOperation, JSON.stringify(ordinaryRequest), AT, AT);
          lane
            .prepare(
              "insert into remote_outbox(operation_id, generation, project_key, request_hash, request_json, state, " +
                "batch_id, migration_key, created_at, updated_at) values (?, 3, 'p-a', 'old-migration-hash', ?, 'enqueued', 'batch-1', ?, ?, ?)",
            )
            .run(oldMigrationOperation, JSON.stringify(migrationRequest), migrationKey, AT, AT);
          oldOrdinaryHash = rows(lane, "select request_hash from remote_outbox where operation_id = '11111111-1111-4111-8111-111111111111'")[0]!
            .request_hash as string;
          oldMigrationHash = rows(lane, "select request_hash from remote_outbox where operation_id = '22222222-2222-4222-8222-222222222222'")[0]!
            .request_hash as string;
        },
      });
    });
    const receipt = runTransform(dbPath);
    expect(receipt.remoteDecision.decision).toBe("safe-rewrite-applied");
    withDb(dbPath, (db) => {
      const binding = rows(db, "select * from remote_bindings")[0]!;
      expect(binding).not.toHaveProperty("project_key");
      const verification = JSON.parse(String(binding.verification_json)) as Record<string, unknown>;
      expect(verification).not.toHaveProperty("projectId");
      expect(verification.scope).toEqual({
        provider: "linear",
        workspaceId: "ws-1",
        teamId: "team-1",
        projectId: "provider-project-1",
      });
      const observation = rows(db, "select * from remote_observations")[0]!;
      expect(observation).toMatchObject({
        generation: 3,
        revision: 3,
        completeness: "unavailable",
        code: "remote.reobserve-required",
        snapshot_json: null,
        as_of: null,
      });
      expect(rows(db, "select count(*) as n from remote_issue_identities")[0]!.n).toBe(0);
      const outbox = rows(db, "select * from remote_outbox order by created_at, operation_id");
      expect(outbox).toHaveLength(2);
      const ordinary = outbox.find((row) => row.operation_id === callerOperation)!;
      expect(ordinary).toBeDefined();
      expect(ordinary.request_hash).not.toBe(oldOrdinaryHash);
      const ordinaryRequest = JSON.parse(String(ordinary.request_json)) as Record<string, unknown>;
      expect(ordinaryRequest.binding).not.toHaveProperty("projectKey");
      expect((ordinaryRequest.event as Record<string, unknown>)).not.toHaveProperty("projectId");
      expect(
        ((ordinaryRequest.origin as Record<string, unknown>).request as Record<string, unknown>).input,
      ).toEqual({ title: "Issue" });
      const migrated = outbox.find((row) => row.operation_id !== callerOperation)!;
      expect(typeof migrated.operation_id).toBe("string");
      expect(migrated.migration_key).toBe(migrationKey);
      expect(migrated.request_hash).not.toBe(oldMigrationHash);
      const migrationRequest = JSON.parse(String(migrated.request_json)) as Record<string, unknown>;
      const migrationEvent = migrationRequest.event as Record<string, unknown>;
      expect(migrationEvent.operationId).toBe(migrated.operation_id);
      expect(migrationEvent).not.toHaveProperty("projectId");
      const change = migrationEvent.change as Record<string, unknown>;
      expect(change.kind).toBe("repository-replace");
      expect(change).not.toHaveProperty("project");
      expect(Array.isArray(change.milestones)).toBe(true);
      expect(migrationRequest.binding).not.toHaveProperty("projectKey");
      expect(rows(db, "select * from remote_outbox_batches").map((row) => row.batch_id)).toEqual(["batch-1"]);
      expect(tableColumns(db, "remote_outbox_batches")).not.toContain("project_key");
      expect(db.prepare("pragma foreign_key_check").all()).toEqual([]);
    });
  });
});
