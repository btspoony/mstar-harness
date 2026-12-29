import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import * as nodeOs from "node:os";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { afterAll, beforeAll, describe, expect, spyOn, test } from "bun:test";
import {
  COLLABORATION_MIGRATIONS,
  applyCollaborationLadder,
  openCollaborationStore,
} from "./collaboration-store.js";
import { ensureCollaborationAuthority } from "../domains/collaboration/collaboration-authority.js";
import { COLLABORATION_LIGHTWEIGHT_VERSION } from "./collaboration-v14.js";
import { SCHEMA_VERSION_TABLE_SQL, migrationChecksum } from "./sqlite-runtime.js";

const AT = "2026-12-22T00:00:00.000Z";
const UUID_1 = "11111111-1111-4111-8111-111111111111";
const UUID_2 = "22222222-2222-4222-8222-222222222222";
const UUID_3 = "33333333-3333-4333-8333-333333333333";
const ROOT = realpathSync(mkdtempSync(join(tmpdir(), "mstar-collaboration-v14-")));
const HOME = join(ROOT, "home");
mkdirSync(HOME);
let homeSpy: { mockRestore(): void } | undefined;
let seq = 0;

beforeAll(() => {
  homeSpy = spyOn(nodeOs, "homedir").mockImplementation(() => HOME);
});

afterAll(() => {
  homeSpy?.mockRestore();
  rmSync(ROOT, { recursive: true, force: true });
});

function tempDb(label: string): string {
  const dir = join(ROOT, `${label}-${seq++}`);
  mkdirSync(dir, { recursive: true });
  return join(dir, "collaboration.db");
}

function createV13Lane(label: string): string {
  const dbPath = tempDb(label);
  const db = new DatabaseSync(dbPath);
  try {
    db.exec(SCHEMA_VERSION_TABLE_SQL);
    for (const migration of COLLABORATION_MIGRATIONS.slice(0, COLLABORATION_LIGHTWEIGHT_VERSION - 1)) {
      db.exec(migration.sql);
      db.prepare("insert into schema_version(version, name, checksum, applied_at) values (?, ?, ?, ?)").run(
        migration.version,
        migration.name,
        migrationChecksum(migration),
        AT,
      );
    }
    db.prepare(
      "insert into collaboration_meta(id, repository_key, mode, store_id, authority_state, authority_epoch, revision, " +
        "created_at, activated_at) values (1, 'github.com/acme/v14', 'local', 'v13-store', 'active', 1, 4, ?, ?)",
    ).run(AT, AT);
    db.prepare(
      "insert into repository_binding(id, provider, workspace, team, remote_project, revision, updated_at) " +
        "values (1, 'linear', ?, ?, ?, 2, ?)",
    ).run(UUID_1, UUID_2, UUID_3, AT);
    db.prepare(
      "insert into remote_bindings(generation, selector_commit, provider, workspace_id, team_id, provider_project_id, " +
        "github_owner, github_repo, github_repository_id, journal_issue_id, writer_id, audience_policy, verified_at, " +
        "verification_json) values (2, ?, 'linear', ?, ?, ?, null, null, null, ?, ?, 'private-required', ?, '{}')",
    ).run("b".repeat(40), UUID_1, UUID_2, UUID_3, UUID_1, UUID_2, AT);
    db.prepare(
      "insert into remote_observations(generation, revision, as_of, completeness, code, snapshot_json, received_at) " +
        "values (2, 1, ?, 'partial', 'code', '{}', ?)",
    ).run(AT, AT);
    db.prepare(
      "insert into remote_issue_identities(generation, provider_issue_id, issue_ref) values (2, ?, null)",
    ).run(UUID_3);
    db.prepare(
      "insert into milestones(milestone_id, name, effort_sessions, status, ordinal, revision, created_at, updated_at) " +
        "values ('m-1', 'First', 2, 'active', 0, 1, ?, ?)",
    ).run(AT, AT);
    db.prepare(
      "insert into issues(id, title, kind, severity, disposition, impact, acceptance, created_at, updated_at, revision, " +
        "provider, identity_key, issue_ref, milestone_id) values ('I-000001', 'Issue', 'bug', 'high', 'open', 'i', 'a', " +
        "?, ?, 1, 'local', 'k-1', 'mstar:issue:aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', 'm-1')",
    ).run(AT, AT);
    db.prepare(
      "insert into issue_sync_state(binding_id, direction, local_id, external_id, item_state, revision, updated_at, " +
        "last_kind_label) values ('linear:repository', 'push', 'I-000001', ?, 'applied', 2, ?, 'bug')",
    ).run(UUID_3, AT);
    db.prepare(
      "insert into issue_moves(operation_id, role, request_hash, issue_ref, source_issue_id, destination_issue_id, " +
        "source_authority, destination_authority, actor, reason, phase, payload_json, payload_digest, staged_counts, " +
        "source_store_id, source_epoch, removed_sync_rows, created_at, updated_at, route) " +
        "values (?, 'source', 'rh', 'mstar:issue:aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', 'I-000001', null, 'a', 'b', " +
        "'pm', 'reason', 'staged', '{}', 'digest', '{}', 'v13-store', 1, 0, ?, ?, 'local-remote')",
    ).run(UUID_1, AT, AT);
    db.prepare(
      "insert into remote_outbox_batches(batch_id, attempt_id, kind, generation, origin_json, observation_revision, as_of, " +
        "item_count, from_index, admitted_at, state) values ('batch-1', 'attempt-1', 'migration', 2, '{}', 1, ?, 1, 0, ?, 'admitted')",
    ).run(AT, AT);
    db.prepare(
      "insert into remote_outbox(operation_id, generation, request_hash, request_json, state, created_at, updated_at, batch_id) " +
        "values (?, 2, 'h', '{}', 'enqueued', ?, ?, 'batch-1')",
    ).run(UUID_2, AT, AT);
    db.prepare(
      "insert into remote_outbox_receipts(operation_id, receipt_hash, source, outcome, evidence_json, recorded_at) " +
        "values (?, 'r', 'receipt', 'confirmed', '{}', ?)",
    ).run(UUID_2, AT);
    db.prepare(
      "insert into sync_cursor(binding_id, direction, cursor, updated_at) values ('linear:repository', 'push', 'c', ?)",
    ).run(AT);
    db.prepare(
      "insert into sync_runs(binding_id, direction, run_id, holder_pid, holder_host, started_at, reason) " +
        "values ('linear:repository', 'push', 'run', 1, 'host', ?, 'reason')",
    ).run(AT);
  } finally {
    db.close();
  }
  return dbPath;
}

function columnsOf(db: DatabaseSync, table: string): string[] {
  return (db.prepare(`pragma table_info(${table})`).all() as Array<{ name?: unknown }>).map((column) => String(column.name));
}

function tablesOf(db: DatabaseSync): string[] {
  return (db.prepare("select name from sqlite_master where type = 'table'").all() as Array<{ name?: unknown }>)
    .map((row) => String(row.name))
    .filter((name) => !name.startsWith("sqlite_"))
    .sort();
}

describe("collaboration v14 clean cut", () => {
  test("a v13 lane upgrades to v14 preserving rows and dropping retired tables and columns", () => {
    const dbPath = createV13Lane("upgrade");
    const db = new DatabaseSync(dbPath);
    try {
      db.exec("begin immediate");
      const ladder = applyCollaborationLadder(db, dbPath);
      db.exec("commit");
      expect(ladder.fromVersion).toBe(COLLABORATION_LIGHTWEIGHT_VERSION - 1);

      expect((db.prepare("select max(version) as n from schema_version").get() as { n: number }).n).toBe(
        COLLABORATION_LIGHTWEIGHT_VERSION,
      );
      const tables = tablesOf(db);
      for (const retired of ["remote_outbox", "remote_outbox_receipts", "remote_outbox_batches", "sync_runs", "sync_cursor"]) {
        expect(tables).not.toContain(retired);
      }
      expect(columnsOf(db, "remote_bindings")).not.toContain("journal_issue_id");
      expect(columnsOf(db, "remote_bindings")).not.toContain("writer_id");
      expect(columnsOf(db, "issue_moves")).not.toContain("payload_digest");
      expect(columnsOf(db, "issue_sync_state")).not.toContain("last_kind_label");
      expect(columnsOf(db, "repository_binding")).toEqual(expect.arrayContaining([
        "workspace_id", "team_id", "project_id", "owner", "repo", "repository_id", "audience_policy",
      ]));
      expect(columnsOf(db, "milestones")).toEqual(expect.arrayContaining(["provider", "external_id", "url"]));

      expect(db.prepare("select count(*) as n from repository_binding").get()).toEqual({ n: 1 });
      expect(db.prepare("select workspace_id, team_id, project_id, audience_policy from repository_binding where id = 1").get()).toEqual({
        workspace_id: UUID_1,
        team_id: UUID_2,
        project_id: UUID_3,
        audience_policy: "private-required",
      });
      expect(db.prepare("select count(*) as n from remote_bindings").get()).toEqual({ n: 1 });
      expect(db.prepare("select count(*) as n from remote_observations").get()).toEqual({ n: 1 });
      expect(db.prepare("select count(*) as n from remote_issue_identities").get()).toEqual({ n: 1 });
      expect(db.prepare("select count(*) as n from issue_moves").get()).toEqual({ n: 1 });
      expect(db.prepare("select count(*) as n from milestones").get()).toEqual({ n: 1 });
      expect(db.prepare("select count(*) as n from issue_sync_state").get()).toEqual({ n: 1 });
      expect(db.prepare("pragma foreign_key_check").all()).toEqual([]);
    } finally {
      db.close();
    }
  });

  test("the upgraded lane admits the provider-discriminated repository binding", () => {
    const dbPath = createV13Lane("binding-check");
    const db = new DatabaseSync(dbPath);
    try {
      db.exec("begin immediate");
      applyCollaborationLadder(db, dbPath);
      db.exec("commit");
      expect(() =>
        db.prepare(
          "update repository_binding set provider = 'github', workspace_id = null, team_id = null, project_id = null, " +
            "owner = 'acme', repo = 'roadmap', repository_id = '123', audience_policy = 'public-opt-in' where id = 1",
        ).run(),
      ).not.toThrow();
      expect(() =>
        db.prepare("update repository_binding set audience_policy = 'private-required' where id = 1").run(),
      ).not.toThrow();
      expect(() =>
        db.prepare("update repository_binding set workspace_id = ? where id = 1").run(UUID_1),
      ).toThrow();
    } finally {
      db.close();
    }
  });

  test("a fresh v14 store initializes with the current schema and no retired tables", async () => {
    const repo = join(ROOT, `repo-${seq++}`);
    mkdirSync(repo, { recursive: true });
    execFileSync("git", ["init", "-q"], { cwd: repo });
    execFileSync("git", ["remote", "add", "origin", "https://github.com/acme/v14-fresh.git"], { cwd: repo });
    writeFileSync(join(repo, ".mstarc"), "[collaboration]\nmode=local\n");
    const harnessDir = join(repo, ".mstar");
    mkdirSync(harnessDir, { recursive: true });
    const context = { harnessDir };
    await ensureCollaborationAuthority(context);
    const handle = await openCollaborationStore(context, "read");
    try {
      expect(handle.authority.schemaVersion).toBe(COLLABORATION_LIGHTWEIGHT_VERSION);
      const tables = (handle.db.prepare("select name from sqlite_master where type = 'table'").all() as Array<{ name?: unknown }>)
        .map((row) => String(row.name));
      expect(tables).not.toContain("remote_outbox");
      const moveColumns = (handle.db.prepare("pragma table_info(issue_moves)").all() as Array<{ name?: unknown }>)
        .map((column) => String(column.name));
      expect(moveColumns).not.toContain("payload_digest");
    } finally {
      handle.close();
    }
  });
});
