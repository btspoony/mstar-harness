import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import * as nodeOs from "node:os";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { afterAll, beforeAll, describe, expect, spyOn, test } from "bun:test";
import { resolveCollaborationLocation } from "./collaboration-identity.js";
import {
  COLLABORATION_GITHUB_PROVIDER_NAME,
  COLLABORATION_GITHUB_PROVIDER_VERSION,
} from "./collaboration-github-provider.js";
import {
  COLLABORATION_CURRENT_COLUMNS,
  COLLABORATION_MIGRATIONS,
  applyCollaborationLadder,
  initializeCollaborationStore,
} from "./collaboration-store.js";
import { moveHandoffDocumentSchema } from "./move-handoff-document.js";
import {
  remoteBindDocumentSchema,
  remoteForkObservationDocumentSchema,
  remoteReceiptDocumentSchema,
} from "../domains/collaboration/remote-documents.js";
import { SCHEMA_VERSION_TABLE_SQL, migrationChecksum } from "./store-db.js";

const AT = "2026-12-22T00:00:00.000Z";
const SHA = "a".repeat(64);
const COMMIT = "b".repeat(40);
const UUID_1 = "11111111-1111-4111-8111-111111111111";
const UUID_2 = "22222222-2222-4222-8222-222222222222";
const UUID_3 = "33333333-3333-4333-8333-333333333333";
const UUID_4 = "44444444-4444-4444-8444-444444444444";
const UUID_5 = "55555555-5555-4555-8555-555555555555";
const ISSUE_REF = `mstar:issue:${UUID_5}`;
const ROOT = mkdtempSync(join(tmpdir(), "mstar-github-provider-"));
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

let seq = 0;

function tempDb(label: string): string {
  const dir = join(ROOT, `${label}-${seq++}`);
  mkdirSync(dir, { recursive: true });
  return join(dir, "collaboration.db");
}

function withDb<T>(dbPath: string, fn: (db: DatabaseSync) => T): T {
  const db = new DatabaseSync(dbPath);
  try {
    return fn(db);
  } finally {
    db.close();
  }
}

function createV12Lane(label: string, seed?: (db: DatabaseSync) => void): string {
  const dbPath = tempDb(label);
  withDb(dbPath, (db) => {
    db.exec(SCHEMA_VERSION_TABLE_SQL);
    for (const migration of COLLABORATION_MIGRATIONS.slice(0, 12)) {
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
        "created_at, activated_at) values (1, 'github.com/acme/lane', 'local', 'v12-store', 'active', 1, 3, ?, ?)",
    ).run(AT, AT);
    seed?.(db);
  });
  return dbPath;
}

function initFreshRepo(label: string): string {
  const repo = join(ROOT, `${label}-${seq++}`);
  mkdirSync(repo, { recursive: true });
  execFileSync("git", ["-C", repo, "init", "-q"]);
  execFileSync("git", ["-C", repo, "remote", "add", "origin", `https://github.com/acme/${label}-${seq}.git`]);
  writeFileSync(join(repo, ".mstarc"), "[collaboration]\nmode=local\n");
  return repo;
}

function insertLinearRemoteBinding(
  db: DatabaseSync,
  generation: number,
  extra?: { audiencePolicy?: string; githubOwner?: string | null; githubRepo?: string | null; githubRepositoryId?: string | null },
): void {
  db.prepare(
    "insert into remote_bindings(generation, selector_commit, provider, workspace_id, team_id, provider_project_id, " +
      "github_owner, github_repo, github_repository_id, journal_issue_id, writer_id, audience_policy, verified_at, " +
      "verification_json) values (?, ?, 'linear', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, '{}')",
  ).run(
    generation,
    COMMIT,
    UUID_1,
    UUID_2,
    UUID_3,
    extra?.githubOwner ?? null,
    extra?.githubRepo ?? null,
    extra?.githubRepositoryId ?? null,
    UUID_4,
    UUID_5,
    extra?.audiencePolicy ?? "private-required",
    AT,
  );
}

function insertGitHubRemoteBinding(
  db: DatabaseSync,
  generation: number,
  opts?: { audiencePolicy?: string; repositoryId?: string; workspaceId?: string | null },
): void {
  db.prepare(
    "insert into remote_bindings(generation, selector_commit, provider, workspace_id, team_id, provider_project_id, " +
      "github_owner, github_repo, github_repository_id, journal_issue_id, writer_id, audience_policy, verified_at, " +
      "verification_json) values (?, ?, 'github', ?, null, null, 'acme', 'widgets', ?, '987654321', '420001', ?, ?, '{}')",
  ).run(
    generation,
    COMMIT,
    opts?.workspaceId ?? null,
    opts?.repositoryId ?? "123456789",
    opts?.audiencePolicy ?? "private-required",
    AT,
  );
}

describe("v13 GitHub provider migration", () => {
  test("upgrades a v12 store with Linear and remote child rows cleanly to v13", () => {
    const dbPath = createV12Lane("upgrade-v12", (db) => {
      db.prepare(
        "insert into repository_binding(id, provider, workspace, team, remote_project, revision, updated_at) " +
          "values (1, 'linear', 'acme', 'eng', 'proj-1', 2, ?)",
      ).run(AT);
      db.prepare(
        "insert into remote_bindings(generation, selector_commit, provider, workspace_id, team_id, provider_project_id, " +
          "journal_issue_id, writer_id, verified_at, verification_json) " +
          "values (1, ?, 'linear', ?, ?, ?, ?, ?, ?, '{\"ok\":true}')",
      ).run(COMMIT, UUID_1, UUID_2, UUID_3, UUID_4, UUID_5, AT);
      db.prepare(
        "insert into remote_observations(generation, revision, as_of, completeness, code, snapshot_json, received_at) " +
          "values (1, 1, null, 'unavailable', null, null, ?)",
      ).run(AT);
      db.prepare(
        "insert into remote_issue_identities(generation, provider_issue_id, issue_ref) values (1, ?, ?)",
      ).run(UUID_4, ISSUE_REF);
      db.prepare(
        "insert into remote_outbox_batches(batch_id, attempt_id, kind, generation, origin_json, observation_revision, " +
          "as_of, item_count, from_index, admitted_at, state) values (?, ?, 'migration', 1, '{}', 1, ?, 1, 0, ?, 'admitted')",
      ).run(UUID_1, UUID_2, AT, AT);
      db.prepare(
        "insert into remote_outbox(operation_id, generation, request_hash, request_json, state, created_at, updated_at, batch_id) " +
          "values (?, 1, ?, '{}', 'enqueued', ?, ?, ?)",
      ).run(UUID_3, SHA, AT, AT, UUID_1);
    });

    const result = withDb(dbPath, (db) => {
      db.exec("pragma foreign_keys = ON");
      db.exec("begin immediate");
      const ladder = applyCollaborationLadder(db, dbPath);
      db.exec("commit");
      return {
        ladder,
        maxVersion: (db.prepare("select max(version) as v from schema_version").get() as { v: number }).v,
        latestName: (db.prepare("select name from schema_version order by version desc limit 1").get() as { name: string }).name,
        fkViolations: db.prepare("pragma foreign_key_check").all(),
        repoBinding: db.prepare("select provider, workspace, team, remote_project from repository_binding").get(),
        remoteBinding: db.prepare("select * from remote_bindings where generation = 1").get() as Record<string, unknown>,
        obsCount: (db.prepare("select count(*) as n from remote_observations").get() as { n: number }).n,
        idCount: (db.prepare("select count(*) as n from remote_issue_identities").get() as { n: number }).n,
        outboxCount: (db.prepare("select count(*) as n from remote_outbox").get() as { n: number }).n,
        batchCount: (db.prepare("select count(*) as n from remote_outbox_batches").get() as { n: number }).n,
      };
    });

    expect(result.ladder.fromVersion).toBe(12);
    expect(result.maxVersion).toBe(COLLABORATION_GITHUB_PROVIDER_VERSION);
    expect(result.latestName).toBe(COLLABORATION_GITHUB_PROVIDER_NAME);
    expect(result.fkViolations).toEqual([]);
    expect(result.repoBinding).toEqual({ provider: "linear", workspace: "acme", team: "eng", remote_project: "proj-1" });
    expect(result.remoteBinding).toMatchObject({
      generation: 1,
      provider: "linear",
      workspace_id: UUID_1,
      team_id: UUID_2,
      provider_project_id: UUID_3,
      github_owner: null,
      github_repo: null,
      github_repository_id: null,
      audience_policy: "private-required",
      verification_json: '{"ok":true}',
    });
    expect(result.obsCount).toBe(1);
    expect(result.idCount).toBe(1);
    expect(result.outboxCount).toBe(1);
    expect(result.batchCount).toBe(1);
  });

  test("fresh initialization lands directly on v13 schema and enforces constraints", async () => {
    const repo = initFreshRepo("fresh-v13");
    const location = resolveCollaborationLocation({ harnessDir: join(repo, ".mstar"), checkoutRoot: repo }, { userHome: HOME });
    const authority = await initializeCollaborationStore(location);
    expect(authority.schemaVersion).toBe(COLLABORATION_MIGRATIONS[COLLABORATION_MIGRATIONS.length - 1]!.version);

    withDb(location.dbPath, (db) => {
      db.exec("pragma foreign_keys = ON");
      const columns = (db.prepare("pragma table_info(remote_bindings)").all() as Array<{ name: string }>).map((c) => c.name);
      expect([...columns].sort()).toEqual([...COLLABORATION_CURRENT_COLUMNS.remote_bindings!].sort());

      const indexes = db
        .prepare("select name, sql from sqlite_master where type = 'index' and tbl_name = 'remote_bindings' order by name")
        .all() as Array<{ name: string; sql: string }>;
      expect(indexes.map((index) => index.name)).toEqual([
        "remote_bindings_github_scope",
        "remote_bindings_linear_scope",
      ]);
      expect(indexes[0]!.sql.toLowerCase()).toContain("where provider = 'github'");
      expect(indexes[1]!.sql.toLowerCase()).toContain("where provider = 'linear'");

      db.prepare(
        "insert into repository_binding(id, provider, workspace, team, remote_project, revision, updated_at) " +
          "values (1, 'github', 'acme', 'widgets', '123456789', 1, ?)",
      ).run(AT);
      expect(() =>
        db.prepare(
          "insert into repository_binding(id, provider, workspace, team, remote_project, revision, updated_at) " +
            "values (2, 'gitlab', 'acme', 'widgets', '123456789', 1, ?)",
        ).run(AT),
      ).toThrow();

      insertLinearRemoteBinding(db, 1);
      insertGitHubRemoteBinding(db, 2, { audiencePolicy: "private-required" });
      insertGitHubRemoteBinding(db, 3, { audiencePolicy: "public-opt-in", repositoryId: "123456790" });

      expect(() => insertLinearRemoteBinding(db, 10, { githubOwner: "acme" })).toThrow();
      expect(() => insertLinearRemoteBinding(db, 11, { githubRepo: "widgets" })).toThrow();
      expect(() => insertLinearRemoteBinding(db, 12, { githubRepositoryId: "123" })).toThrow();
      expect(() => insertLinearRemoteBinding(db, 13, { audiencePolicy: "public-opt-in" })).toThrow();
      expect(() => insertGitHubRemoteBinding(db, 14, { workspaceId: UUID_1 })).toThrow();
      expect(() => insertGitHubRemoteBinding(db, 15, { audiencePolicy: "public" })).toThrow();
      expect(() =>
        db.prepare(
          "insert into remote_bindings(generation, selector_commit, provider, workspace_id, team_id, provider_project_id, " +
            "journal_issue_id, verified_at, verification_json) values (16, ?, 'gitlab', null, null, null, '1', ?, '{}')",
        ).run(COMMIT, AT),
      ).toThrow();
    });
  });
});

describe("remote document schemas for GitHub and Linear", () => {
  const githubScope = { provider: "github" as const, owner: "acme", repo: "widgets", repositoryId: "123456789" };
  const linearScope = { provider: "linear" as const, workspaceId: UUID_1, teamId: UUID_2, projectId: UUID_3 };
  const baseEvent = {
    version: 1 as const,
    repoKey: "github.com/acme/widgets",
    operationId: UUID_1,
    parents: [],
    change: { kind: "repository-replace" as const, milestones: [] },
  };

  test("scopeCheck accepts GitHub public-opt-in and rejects Linear public-opt-in and mismatched journalIssueId", () => {
    const validGitHub = remoteBindDocumentSchema.safeParse({
      version: 1,
      selectorCommit: COMMIT,
      generation: 1,
      checks: [
        {
          scope: githubScope,
          journalIssueId: "987654321",
          audiencePolicy: "public-opt-in",
          checkedAt: AT,
          outcome: {
            kind: "verified",
            readerId: "420001",
            writerId: "420001",
            capabilities: {
              fullRead: true,
              appendOnly: true,
              exactLookup: true,
              fieldFidelity: true,
              privateAudience: false,
            },
          },
        },
      ],
    });
    expect(validGitHub.success).toBe(true);

    const linearPublicOptIn = remoteBindDocumentSchema.safeParse({
      version: 1,
      selectorCommit: COMMIT,
      generation: 1,
      checks: [
        {
          scope: linearScope,
          journalIssueId: UUID_4,
          audiencePolicy: "public-opt-in",
          checkedAt: AT,
          outcome: { kind: "unavailable" },
        },
      ],
    });
    expect(linearPublicOptIn.success).toBe(false);

    const wrongJournalId = remoteBindDocumentSchema.safeParse({
      version: 1,
      selectorCommit: COMMIT,
      generation: 1,
      checks: [
        {
          scope: githubScope,
          journalIssueId: UUID_4,
          checkedAt: AT,
          outcome: { kind: "unavailable" },
        },
      ],
    });
    expect(wrongJournalId.success).toBe(false);
  });

  test("confirmed receipt and fork observation cross-check provider recordId formats", () => {
    const okReceipt = remoteReceiptDocumentSchema.safeParse({
      version: 1,
      selectorCommit: COMMIT,
      generation: 1,
      operationId: UUID_1,
      attemptId: UUID_2,
      requestHash: SHA,
      observedAt: AT,
      outcome: {
        kind: "confirmed",
        identity: { ...githubScope, issueId: "55555" },
        recordId: "77777",
        event: baseEvent,
      },
    });
    expect(okReceipt.success).toBe(true);

    const mismatchedReceipt = remoteReceiptDocumentSchema.safeParse({
      version: 1,
      selectorCommit: COMMIT,
      generation: 1,
      operationId: UUID_1,
      attemptId: UUID_2,
      requestHash: SHA,
      observedAt: AT,
      outcome: {
        kind: "confirmed",
        identity: { ...githubScope, issueId: "55555" },
        recordId: UUID_4,
        event: baseEvent,
      },
    });
    expect(mismatchedReceipt.success).toBe(false);

    expect(
      remoteForkObservationDocumentSchema.safeParse({
        version: 1,
        selectorCommit: COMMIT,
        generation: 1,
        conflictOperationId: UUID_1,
        asOf: AT,
        coverage: "complete",
        heads: [
          { recordId: "77777", issueRef: ISSUE_REF, head: SHA },
          { recordId: UUID_4, issueRef: ISSUE_REF, head: SHA },
        ],
      }).success,
    ).toBe(true);
  });

  test("move handoff keeps MStar UUIDs strict while accepting GitHub destinationIssueId", () => {
    const base = {
      version: 1 as const,
      phase: "admission" as const,
      route: "local-remote" as const,
      operationId: UUID_1,
      issueRef: ISSUE_REF,
      sourceAuthority: "github.com/acme/a",
      destinationAuthority: "github.com/acme/b",
      actor: "alice",
      reason: "transfer",
      payloadJson: "{}",
      payloadDigest: SHA,
      stagedCounts: "{}",
      sourceStoreId: "store-a",
      sourceEpoch: 1,
      sourceIssueId: "I-000001",
      destinationIssueId: "55555",
      confirmation: {
        operationId: UUID_2,
        providerIssueId: "55555",
        counts: { occurrences: 1, issueTransitions: 0, provenance: 0, relations: 0 },
      },
    };
    expect(moveHandoffDocumentSchema.safeParse(base).success).toBe(true);
    expect(moveHandoffDocumentSchema.safeParse({ ...base, operationId: "55555" }).success).toBe(false);
    expect(moveHandoffDocumentSchema.safeParse({ ...base, destinationIssueId: "#55" }).success).toBe(false);
  });
});
