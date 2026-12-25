import { execFileSync } from "node:child_process";
import { chmodSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import * as nodeOs from "node:os";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { afterAll, beforeAll, describe, expect, spyOn, test } from "bun:test";
import {
  advanceIssueMove,
  assertMoveTransition,
  assertRecordWritable,
  blockingMoveFor,
  discardAcrossAuthorities,
  discardMove,
  exchangeLocalToRemote,
  frozenMoveRefusal,
  isForwardMoveTransition,
  moveAcrossAuthorities,
  moveCopyOfRemoteSubject,
  portableSubjectOfCopy,
  publishMove,
  readIssueMove,
  recordIssueMove,
  setMoveGapForTest,
  stageMove,
  stagedMismatch,
  switchMove,
  verifyMove,
  type IssueMovePhase,
  type MoveRequest,
} from "./cross-authority-move.js";
import {
  COLLABORATION_MIGRATIONS,
  applyCollaborationLadder,
  initializeCollaborationStore,
  readCollaborationStage,
  writeCollaborationStage,
} from "../kernel/collaboration-store.js";
import { collaborationLocationOfRepoKey, resolveCollaborationLocation, type CollaborationLocation } from "../kernel/collaboration-identity.js";
import { moveHandoffDocumentSchema } from "../kernel/move-handoff-document.js";
import { ensureCollaborationAuthority } from "./store-activation.js";
import { appendOccurrence, captureIssue, computeIdentityKey, getIssue, linkIssue } from "./issue-use-cases.js";
import { SCHEMA_VERSION_TABLE_SQL, initializeStore, migrationChecksum, type StoreContext, type StoreDb } from "../kernel/store-db.js";

const ROOT = realpathSync(mkdtempSync(join(tmpdir(), "mstar-cross-authority-move-")));
const HOME = join(ROOT, "home");
const REF_1 = "mstar:issue:11111111-1111-4111-8111-111111111111";
const REF_2 = "mstar:issue:22222222-2222-4222-8222-222222222222";
const REF_3 = "mstar:issue:33333333-3333-4333-8333-333333333333";
const SELECTOR_REF = "refs/heads/mstar-collaboration-authority";
const SELECTED_PROJECT = {
  localProjectId: "fixture-project",
  provider: "linear",
  workspaceId: "11111111-1111-4111-8111-111111111111",
  teamId: "22222222-2222-4222-8222-222222222222",
  projectId: "33333333-3333-4333-8333-333333333333",
  journalIssueId: "44444444-4444-4444-8444-444444444444",
  writerId: "55555555-5555-4555-8555-555555555555",
} as const;

let sequence = 0;
let engineSequence = 0;
let homeSpy: { mockRestore(): void } | undefined;

beforeAll(() => {
  homeSpy = spyOn(nodeOs, "homedir").mockImplementation(() => HOME);
});

afterAll(() => {
  homeSpy?.mockRestore();
  rmSync(ROOT, { recursive: true, force: true });
});

type RefusalShape = { code?: string; message?: string; details?: Record<string, unknown> };

const refusalOf = (action: Promise<unknown>): Promise<RefusalShape | null> =>
  action.then(() => null, (error: unknown) => error as RefusalShape);

const laneCount = (db: StoreDb, sql: string, ...params: unknown[]): number =>
  (db.prepare(sql).get(...params) as { n: number }).n;

const destCount = (loc: CollaborationLocation, sql: string): Promise<number> =>
  readCollaborationStage(loc, ({ db }) => laneCount(db, sql));

const insertIssueSql = (db: StoreDb, id: string, title: string, key: string, ref: string, kind = "risk", severity = "low", at = "2026-11-21T00:00:00.000Z") =>
  db.prepare(
    "insert into issues(id, title, kind, severity, disposition, impact, acceptance, created_at, updated_at, identity_key, issue_ref) " +
      "values (?, ?, ?, ?, 'open', 'i', 'a', ?, ?, ?, ?)",
  ).run(id, title, kind, severity, at, at, key, ref);

const laneRevision = (db: StoreDb): number => (db.prepare("select revision from collaboration_meta where id = 1").get() as { revision: number }).revision;
const laneIssueRevision = (db: StoreDb, id: string): number => (db.prepare("select revision from issues where id = ?").get(id) as { revision: number }).revision;
const issueRefOf = (db: StoreDb, id: string): string => (db.prepare("select issue_ref from issues where id = ?").get(id) as { issue_ref: string }).issue_ref;

async function freshLane(): Promise<{ db: StoreDb; dbPath: string }> {
  const location = collaborationLocationOfRepoKey(`github.com/acme/move-fixture-${sequence++}`, "local");
  mkdirSync(join(location.dbPath, ".."), { recursive: true, mode: 0o700 });
  await initializeCollaborationStore(location);
  const db = new DatabaseSync(location.dbPath) as unknown as StoreDb;
  db.exec("pragma foreign_keys=on");
  db.exec("update collaboration_meta set authority_state = 'active' where id = 1");
  insertIssueSql(db, "I-000001", "Moving finding", "move-key", REF_1, "bug", "high");
  return { db, dbPath: location.dbPath };
}

async function withFreshLane(fn: (db: StoreDb) => unknown | Promise<unknown>): Promise<void> {
  const { db } = await freshLane();
  try {
    await fn(db);
  } finally {
    db.close();
  }
}

function sourceRow(issueRef: string, phase: IssueMovePhase, operationId = "move-one"): Parameters<typeof recordIssueMove>[1] {
  return {
    operationId,
    role: "source",
    route: "local-remote",
    requestHash: "request-hash",
    issueRef,
    sourceIssueId: "I-000001",
    destinationIssueId: null,
    sourceAuthority: "github.com/acme/move-fixture",
    destinationAuthority: "github.com/acme/elsewhere",
    actor: "pm",
    reason: "fixture",
    phase,
    payloadJson: "{}",
    payloadDigest: "digest",
    stagedCounts: "{}",
    sourceStoreId: "store-one",
    sourceEpoch: 1,
    removedSyncRows: 0,
  };
}

async function sourceCheckout(): Promise<{ context: StoreContext; db: StoreDb; repoKey: string }> {
  const root = join(ROOT, `source-${engineSequence++}`);
  mkdirSync(root, { recursive: true, mode: 0o700 });
  execFileSync("git", ["init", "-q"], { cwd: root });
  writeFileSync(join(root, ".mstarc"), `[collaboration]\nmode=local\nrepo_id=fixture-${String(engineSequence)}\n`);
  const context: StoreContext = { harnessDir: join(root, ".mstar") };
  mkdirSync(context.harnessDir, { recursive: true });
  (await initializeStore(context)).close();
  await ensureCollaborationAuthority(context);
  const location = resolveCollaborationLocation(context);
  const db = new DatabaseSync(location.dbPath) as unknown as StoreDb;
  db.exec("pragma foreign_keys=on");
  return { context, db, repoKey: location.repoKey };
}

async function destinationLane(): Promise<{ repoKey: string; location: CollaborationLocation }> {
  const repoKey = `github.com/acme/dest-${engineSequence++}`;
  const location = collaborationLocationOfRepoKey(repoKey, "local");
  mkdirSync(join(location.dbPath, ".."), { recursive: true, mode: 0o700 });
  await initializeCollaborationStore(location);
  await writeCollaborationStage(location, ({ db }) => {
    db.prepare("update collaboration_meta set authority_state = 'active' where id = 1").run();
  });
  return { repoKey, location };
}

function remoteCheckout(): { context: StoreContext; repoKey: string } {
  const repoKey = `github.com/acme/remote-${engineSequence++}`;
  const canonicalOrigin = `https://${repoKey}.git`;
  const bare = join(ROOT, `remote-origin-${engineSequence}.git`);
  const publisher = join(ROOT, `remote-publisher-${engineSequence}`);
  const repo = join(ROOT, `remote-repo-${engineSequence}`);
  execFileSync("git", ["init", "-q", "--bare", bare], { cwd: ROOT });
  mkdirSync(publisher, { recursive: true });
  execFileSync("git", ["init", "-q"], { cwd: publisher });
  execFileSync("git", ["config", "user.name", "Selector Test"], { cwd: publisher });
  execFileSync("git", ["config", "user.email", "selector@example.test"], { cwd: publisher });
  writeFileSync(
    join(publisher, "authority.json"),
    `${JSON.stringify({ version: 1, repoKey, generation: 1, mode: "remote", phase: "active", projects: [SELECTED_PROJECT], previous: null, cutover: null }, null, 2)}\n`,
  );
  execFileSync("git", ["add", "authority.json"], { cwd: publisher });
  execFileSync("git", ["commit", "-q", "-m", "publish selector"], { cwd: publisher });
  execFileSync("git", ["push", "-q", "--force", bare, `HEAD:${SELECTOR_REF}`], { cwd: publisher });

  mkdirSync(repo, { recursive: true });
  execFileSync("git", ["init", "-q"], { cwd: repo });
  execFileSync("git", ["config", "user.name", "Remote Discard Test"], { cwd: repo });
  execFileSync("git", ["config", "user.email", "remote-discard@example.test"], { cwd: repo });
  execFileSync("git", ["config", "--add", "remote.origin.url", canonicalOrigin], { cwd: repo });
  execFileSync("git", ["config", `url.${bare}.insteadOf`, canonicalOrigin], { cwd: repo });
  writeFileSync(join(repo, ".mstarc"), "[collaboration]\nmode=remote\n");
  const harnessDir = join(repo, ".mstar");
  mkdirSync(harnessDir, { recursive: true });
  return { context: { harnessDir, checkoutRoot: repo }, repoKey };
}

async function seededRecord(context: StoreContext, db: StoreDb, tag = ""): Promise<string> {
  const receipt = await captureIssue(
    context,
    {
      title: "Moving finding",
      kind: "bug",
      severity: "high",
      impact: "impact",
      acceptance: "acceptance",
      sourceIdentity: `review/move${tag}`,
      rootCauseKey: `root-move${tag}`,
      acceptanceKey: `accept-move${tag}`,
      occurrenceKey: `occ-move-1${tag}`,
      sourceKind: "test",
      location: "src/a.ts",
      observedBehavior: "fails",
      evidence: ["repro"],
      discoveredAt: "2026-11-21T00:00:00.000Z",
    },
    { actor: "pm", operationId: `capture-${String(engineSequence)}${tag}` },
  );
  await appendOccurrence(
    context,
    receipt.issueId,
    {
      sourceIdentity: `review/move${tag}`,
      rootCauseKey: `root-move${tag}`,
      acceptanceKey: `accept-move${tag}`,
      occurrenceKey: `occ-move-2${tag}`,
      sourceKind: "test",
      location: "src/b.ts",
      observedBehavior: "fails again",
      evidence: [],
      discoveredAt: "2026-11-21T00:00:01.000Z",
    },
    { actor: "pm", operationId: `occurrence-${String(engineSequence)}${tag}` },
  );
  db.prepare(
    "insert into issue_sync_state(binding_id, direction, local_id, item_state, revision, updated_at) " +
      "values ('linear:p', 'push', ?, 'applied', 1, '2026-11-21T00:00:00.000Z')",
  ).run(receipt.issueId);
  db.prepare(
    "insert into provenance(issue_id, kind, target, source_hash, origin) values (?, 'plan', 'plan-one', 'hash', 'scoped')",
  ).run(receipt.issueId);
  db.prepare("update issues set revision = revision + 1 where id = ?").run(receipt.issueId);
  return receipt.issueId;
}

const makeRequest = (operationId: string, sourceIssueId: string, destinationAuthority: string, reason = "abandon", extra: Partial<MoveRequest> = {}): MoveRequest => ({
  operationId,
  actor: "pm",
  sourceIssueId,
  destinationAuthority,
  reason,
  ...extra,
});

interface MovePair {
  context: StoreContext;
  db: StoreDb;
  repoKey: string;
  destination: { repoKey: string; location: CollaborationLocation };
  issueId: string;
}

async function withMovePair(fn: (pair: MovePair) => Promise<void>, opts?: { seedTag?: string; clearGap?: boolean }): Promise<void> {
  const { context, db, repoKey } = await sourceCheckout();
  try {
    const destination = await destinationLane();
    const issueId = await seededRecord(context, db, opts?.seedTag ?? "");
    await fn({ context, db, repoKey, destination, issueId });
  } finally {
    if (opts?.clearGap) setMoveGapForTest(undefined);
    db.close();
  }
}

function recordImage(db: StoreDb, issueId: string) {
  const one = (sql: string): unknown[] => db.prepare(sql).all(issueId);
  return {
    issue: db.prepare("select * from issues where id = ?").all(issueId) as Array<{ issue_ref: string }>,
    occurrences: one("select * from occurrences where issue_id = ? order by id"),
    transitions: one("select * from issue_transitions where issue_id = ? order by id"),
    provenance: one("select * from provenance where issue_id = ? order by id"),
    relations: one("select * from relations where from_issue = ? order by relation"),
    sync: one("select * from issue_sync_state where local_id = ? order by binding_id"),
  };
}

function seedOutboxIntent(db: StoreDb, issueRef: string, operationId: string, state: "enqueued" | "unconfirmed" | "conflict"): void {
  db.prepare(
    "insert or ignore into remote_bindings(generation, selector_commit, provider, workspace_id, team_id, " +
      "provider_project_id, journal_issue_id, writer_id, verified_at, verification_json) " +
      "values (1, ?, 'linear', 'ws', 'team', 'provider-project', 'journal-issue', null, ?, '{}')",
  ).run("a".repeat(40), "2026-11-21T00:00:00.000Z");
  db.prepare(
    "insert into remote_outbox(operation_id, generation, request_hash, request_json, state, created_at, updated_at) " +
      "values (?, 1, 'hash', ?, ?, '2026-11-21T00:00:00.000Z', '2026-11-21T00:00:00.000Z')",
  ).run(operationId, JSON.stringify({ event: { change: { kind: "issue-replace", issueRef } }, target: "provider-issue" }), state);
}

describe("cross-authority move ledger", () => {
  test("a relation with both targets null or both set is refused by the table", () =>
    withFreshLane((db) => {
      insertIssueSql(db, "I-000002", "Second finding", "second-key", REF_2);
      expect(() => db.prepare("insert into relations(from_issue, relation) values ('I-000001', 'blocks')").run()).toThrow(/CHECK/i);
      expect(() => db.prepare("insert into relations(from_issue, relation, to_issue, to_ref) values ('I-000002', 'blocks', 'I-000001', ?)").run(REF_1)).toThrow(/CHECK/i);
      db.prepare("insert into relations(from_issue, relation, to_issue) values ('I-000001', 'related', 'I-000002')").run();
      db.prepare("insert into relations(from_issue, relation, to_ref) values ('I-000001', 'blocks', ?)").run(REF_3);
      expect(() => db.prepare("insert into relations(from_issue, relation, to_ref) values ('I-000001', 'blocks', ?)").run(REF_3)).toThrow(/UNIQUE/i);
    }));

  test("a move row moves only forward along its progress path or into discarded before the switch", () => {
    for (const [from, to, allowed] of [
      ["staged", "verified", true],
      ["verified", "switched", true],
      ["switched", "published", true],
      ["staged", "discarded", true],
      ["verified", "discarded", true],
      ["switched", "discarded", true],
      ["published", "discarded", false],
      ["verified", "staged", false],
      ["switched", "verified", false],
    ] as const) {
      expect(isForwardMoveTransition(from, to)).toBe(allowed);
    }
    expect(() => assertMoveTransition("published", "switched")).toThrow(/collaboration\.move-phase-invalid/);
  });

  test("a persisted row rejects an illegal transition and records the legal one once", () =>
    withFreshLane((db) => {
      recordIssueMove(db, sourceRow(REF_1, "staged"));
      expect(readIssueMove(db, "move-one", "source")?.phase).toBe("staged");
      expect(() => advanceIssueMove(db, { operationId: "move-one", role: "source", from: "staged", to: "published" })).toThrow(/collaboration\.move-phase-invalid/);
      expect(readIssueMove(db, "move-one", "source")?.phase).toBe("staged");
      expect(advanceIssueMove(db, { operationId: "move-one", role: "source", from: "staged", to: "verified" }).phase).toBe("verified");
      expect(() => advanceIssueMove(db, { operationId: "move-one", role: "source", from: "staged", to: "verified" })).toThrow(/not staged/);
      expect(readIssueMove(db, "move-one", "source")?.phase).toBe("verified");
    }));

  test("a corrupt ledger count is refused as corrupt instead of resuming from a guessed zero", () =>
    withFreshLane((db) => {
      recordIssueMove(db, sourceRow(REF_1, "staged"));
      db.exec("pragma ignore_check_constraints = on");
      db.prepare("update issue_moves set source_epoch = -1 where operation_id = 'move-one'").run();
      expect(() => readIssueMove(db, "move-one", "source")).toThrow(/store\.corrupt.*source_epoch/);
      db.prepare("update issue_moves set source_epoch = 1, removed_sync_rows = -1 where operation_id = 'move-one'").run();
      expect(() => advanceIssueMove(db, { operationId: "move-one", role: "source", from: "staged", to: "verified" })).toThrow(/store\.corrupt.*removed_sync_rows/);
      db.exec("pragma ignore_check_constraints = off");
      db.prepare("update issue_moves set removed_sync_rows = 0 where operation_id = 'move-one'").run();
      expect(advanceIssueMove(db, { operationId: "move-one", role: "source", from: "staged", to: "verified" }).phase).toBe("verified");
    }));

  test("the source row blocks every write to its record from staged on", () =>
    withFreshLane((db) => {
      expect(blockingMoveFor(db, "I-000001")).toBeNull();
      assertRecordWritable(db, "I-000001");
      insertIssueSql(db, "I-000002", "Second finding", "fence-key", REF_2);
      db.exec(
        "insert into relations(from_issue, relation, to_issue) values ('I-000001', 'related', 'I-000002');\n" +
          "insert into issue_sync_state(binding_id, direction, local_id, item_state, revision, updated_at) " +
          "values ('linear:p-one', 'push', 'I-000001', 'pending', 1, '2026-11-21T00:00:00.000Z');",
      );

      recordIssueMove(db, sourceRow(REF_1, "staged"));
      expect(blockingMoveFor(db, "I-000001")).toEqual({ operationId: "move-one", phase: "staged" });
      for (const sql of [
        "update issues set title = 'edited' where id = 'I-000001'",
        "delete from issues where id = 'I-000001'",
        "insert into relations(from_issue, relation, to_issue) values ('I-000002', 'blocks', 'I-000001')",
        "update relations set relation = 'blocks' where from_issue = 'I-000001'",
        "insert into issue_sync_state(binding_id, direction, local_id, item_state, revision, updated_at) values ('linear:p-one', 'pull', 'I-000001', 'pending', 1, '2026-11-21T00:00:00.000Z')",
        "update issue_sync_state set item_state = 'applied' where local_id = 'I-000001'",
      ]) {
        expect(() => db.prepare(sql).run()).toThrow(/issue\.move-in-progress/);
      }
      expect(() => {
        db.exec("begin immediate");
        try {
          db.prepare(
            "insert into occurrences(issue_id, occurrence_key, source_kind, source_identity, root_cause_key, " +
              "acceptance_key, location, observed_behavior, evidence_json, recorded_at) values ('I-000001', 'occ-1', " +
              "'test', 'suite/one', 'root', 'accept', 'loc', 'obs', '{}', '2026-11-21T00:00:00.000Z')",
          ).run();
          db.prepare("update issues set revision = revision + 1 where id = 'I-000001'").run();
          db.exec("commit");
        } catch (error) {
          db.exec("rollback");
          throw error;
        }
      }).toThrow(/issue\.move-in-progress/);
      expect(laneCount(db, "select count(*) as n from occurrences")).toBe(0);
      expect(() => assertRecordWritable(db, "I-000001")).toThrow(/move-one/);

      recordIssueMove(db, { ...sourceRow(REF_2, "switched", "move-two"), sourceIssueId: "I-000002" });
      expect(blockingMoveFor(db, "I-000002")).toEqual({ operationId: "move-two", phase: "switched" });
      let switchedRefusal = "";
      try {
        assertRecordWritable(db, "I-000002");
      } catch (error) {
        switchedRefusal = error instanceof Error ? error.message : String(error);
      }
      expect(switchedRefusal).toContain("discard it from switched");
      expect(switchedRefusal).not.toContain("published");
      expect(() => db.prepare("update issues set title = 'edited' where id = 'I-000002'").run()).toThrow(/issue\.move-in-progress/);
      advanceIssueMove(db, { operationId: "move-two", role: "source", from: "switched", to: "published" });
      expect(blockingMoveFor(db, "I-000002")).toBeNull();
      db.prepare("update issues set title = 'published edit' where id = 'I-000002'").run();

      advanceIssueMove(db, { operationId: "move-one", role: "source", from: "staged", to: "discarded" });
      expect(blockingMoveFor(db, "I-000001")).toBeNull();
      db.prepare("update issues set title = 'edited' where id = 'I-000001'").run();
      expect((db.prepare("select title from issues where id = 'I-000001'").get() as { title: string }).title).toBe("edited");
    }));

  test("a frozen record refuses relation and sync-state deletes until the move leaves the fence", () =>
    withFreshLane((db) => {
      db.prepare("insert into relations(from_issue, relation, to_ref) values ('I-000001', 'blocks', 'mstar:issue:99999999-9999-4999-8999-999999999999')").run();
      insertIssueSql(db, "I-000003", "Linked finding", "third-key", REF_3, "bug");
      db.prepare("insert into relations(from_issue, relation, to_issue) values ('I-000003', 'blocks', 'I-000001')").run();
      db.prepare("insert into issue_sync_state(binding_id, direction, local_id, item_state, revision, updated_at) values ('linear:p', 'push', 'I-000001', 'applied', 1, '2026-11-21T00:00:00.000Z')").run();
      recordIssueMove(db, sourceRow(REF_1, "staged"));

      for (const sql of [
        "delete from issue_sync_state where local_id = 'I-000001'",
        "delete from relations where from_issue = 'I-000001'",
        "delete from relations where to_issue = 'I-000001'",
      ]) {
        expect(() => db.prepare(sql).run()).toThrow(/issue\.move-in-progress/);
      }
      expect(laneCount(db, "select count(*) as n from relations")).toBe(2);
      expect(laneCount(db, "select count(*) as n from issue_sync_state")).toBe(1);

      for (const [from, to] of [["staged", "verified"], ["verified", "switched"], ["switched", "published"]] as const) {
        advanceIssueMove(db, { operationId: "move-one", role: "source", from, to });
      }
      db.prepare("delete from issue_sync_state where local_id = 'I-000001'").run();
      db.prepare("delete from relations where to_issue = 'I-000001'").run();
      expect(laneCount(db, "select count(*) as n from issue_sync_state")).toBe(0);
      expect(laneCount(db, "select count(*) as n from relations where to_issue = 'I-000001'")).toBe(0);
    }));

  test("a fenced write names the record's own move while another move is in flight", () =>
    withFreshLane((db) => {
      insertIssueSql(db, "I-000002", "Second finding", "second-key", REF_2);
      recordIssueMove(db, sourceRow(REF_1, "staged"));
      recordIssueMove(db, { ...sourceRow(REF_2, "staged", "move-two"), sourceIssueId: "I-000002" });
      let triggerErr: unknown = null;
      try {
        db.prepare("update issues set title = 'blocked' where id = 'I-000002'").run();
      } catch (error) {
        triggerErr = error;
      }
      const refusal = frozenMoveRefusal(db, triggerErr, "I-000002");
      expect(refusal?.message).toContain("issue I-000002 is frozen by move move-two in phase staged");
      expect(refusal?.details?.blocking_moves).toHaveLength(2);
      expect(frozenMoveRefusal(db, new Error("issue.move-in-progress"))?.message).toContain("2 cross-authority moves are in flight");
    }));

  test("a lane is at the registry's top generation and a v3 lane reaches it through the ladder, gaining the recorded route", async () => {
    const topGen = COLLABORATION_MIGRATIONS[COLLABORATION_MIGRATIONS.length - 1]!.version;
    await withFreshLane((db) => {
      expect((db.prepare("select max(version) as v from schema_version").get() as { v: number }).v).toBe(topGen);
      expect((db.prepare("pragma table_info(issue_moves)").all() as Array<{ name: string }>).map((c) => c.name)).toEqual(
        expect.arrayContaining(["operation_id", "route"]),
      );
    });

    const legacy = collaborationLocationOfRepoKey(`github.com/acme/legacy-v3-${sequence++}`, "local");
    mkdirSync(join(legacy.dbPath, ".."), { recursive: true, mode: 0o700 });
    const raw = new DatabaseSync(legacy.dbPath);
    try {
      raw.exec("pragma foreign_keys=on");
      raw.exec(SCHEMA_VERSION_TABLE_SQL);
      for (const migration of COLLABORATION_MIGRATIONS.filter((entry) => entry.version <= 3)) {
        raw.exec(migration.sql);
        raw.prepare("insert into schema_version values(?, ?, ?, ?)").run(migration.version, migration.name, migrationChecksum(migration), "2026-11-21T00:00:00.000Z");
      }
      raw.prepare(
        "insert into collaboration_meta(id, repository_key, mode, store_id, authority_state, authority_epoch, revision, " +
          "catalog_revision, created_at) values (1, ?, 'local', 'legacy-store', 'active', 1, 0, 0, ?)",
      ).run(legacy.repoKey, "2026-11-21T00:00:00.000Z");
    } finally {
      raw.close();
    }
    const upgraded = new DatabaseSync(legacy.dbPath) as unknown as StoreDb;
    try {
      upgraded.exec("begin immediate");
      const receipt = applyCollaborationLadder(upgraded, legacy.dbPath);
      upgraded.exec("commit");
      expect(receipt.fromVersion).toBe(3);
      expect((upgraded.prepare("select max(version) as v from schema_version").get() as { v: number }).v).toBe(topGen);
      expect((upgraded.prepare("pragma table_info(issue_moves)").all() as Array<{ name: string }>).map((c) => c.name)).toContain("route");
      expect(laneCount(upgraded, "select count(*) as n from sqlite_master where type = 'table' and name = 'issue_moves'")).toBe(1);
    } finally {
      upgraded.close();
    }
  });
});

describe("cross-authority move phase engine", () => {
  test("stage carries the same issue_ref and every child row into the destination lane", () =>
    withMovePair(async ({ context, db, destination, issueId }) => {
      const other = await captureIssue(
        context,
        {
          title: "Stays behind",
          kind: "risk",
          severity: "low",
          impact: "impact",
          acceptance: "acceptance",
          sourceIdentity: "review/stay",
          rootCauseKey: "root-stay",
          acceptanceKey: "accept-stay",
          occurrenceKey: "occ-stay",
          sourceKind: "test",
          location: "src/c.ts",
          observedBehavior: "observed",
          evidence: [],
          discoveredAt: "2026-11-21T00:00:00.000Z",
        },
        { actor: "pm", operationId: "capture-stay" },
      );
      await linkIssue(context, issueId, { relation: "blocks", issueId: other.issueId }, {
        actor: "pm",
        operationId: "link-for-move",
        expectedRevision: laneIssueRevision(db, issueId),
      });
      const before = recordImage(db, issueId);

      expect(await stageMove(context, makeRequest("move-stage", issueId, destination.repoKey, "belongs to the other authority"))).toBeUndefined();
      const sourceRowNow = readIssueMove(db, "move-stage", "source")!;
      const destinationRow = await readCollaborationStage(destination.location, ({ db: lane }) => readIssueMove(lane, "move-stage", "destination"));
      expect(destinationRow).not.toBeNull();
      expect(destinationRow!.issueRef).toBe(sourceRowNow.issueRef);
      expect(destinationRow!.payloadDigest).toBe(sourceRowNow.payloadDigest);
      expect(destinationRow!.payloadJson).not.toContain(issueId);
      expect(JSON.parse(sourceRowNow.stagedCounts)).toEqual({ occurrences: 2, issueTransitions: 0, provenance: 2, relations: 1, relationsLeftBehind: 0 });
      expect(recordImage(db, issueId)).toEqual(before);
      expect(() => db.prepare("update issues set title = 'edited' where id = ?").run(issueId)).toThrow(/issue\.move-in-progress/);
      expect(stagedMismatch(sourceRowNow, destinationRow!)).toBeNull();
    }), 60_000);

  test("a terminal source row answers its receipt, never a re-emitted request document", () =>
    withMovePair(async ({ context, db, destination, issueId }) => {
      const request = makeRequest("move-terminal-document", issueId, destination.repoKey, "leave this authority");
      const staged = await exchangeLocalToRemote(context, request, null);
      expect(staged.phase).toBe("staged");
      expect(staged.document).not.toBeNull();
      for (const phase of ["published", "discarded"] as const) {
        db.prepare("update issue_moves set phase = ? where operation_id = ? and role = 'source'").run(phase, request.operationId);
        expect(await exchangeLocalToRemote(context, request, null)).toMatchObject({ phase, document: null });
      }
    }), 60_000);

  test("resumes and discards a two-checkout source recorded under project-manager with --actor pm", () =>
    withMovePair(async ({ context, db, destination, issueId }) => {
      const request = makeRequest("move-exchange-retired", issueId, destination.repoKey, "exchange before the actor clean cut", { actor: "project-manager" });
      const staged = await exchangeLocalToRemote(context, request, null);
      expect(staged.phase).toBe("staged");
      expect(staged.document).toMatchObject({ actor: "project-manager", phase: "request" });
      if (staged.document === null) throw new Error("staged exchange emitted no request document");

      expect(await exchangeLocalToRemote(context, { ...request, actor: "pm" }, null)).toMatchObject({ phase: "staged", side: "source", document: { actor: "project-manager" } });
      expect((await refusalOf(exchangeLocalToRemote(context, { ...request, actor: "pm" }, staged.document)))?.code).toBe("collaboration.move-phase-invalid");
      const refusedActor = await refusalOf(exchangeLocalToRemote(context, { ...request, actor: "mgr" }, null));
      expect(refusedActor?.code).toBe("store.operation-conflict");
      expect(refusedActor?.details?.differing_fields).toEqual(["actor"]);
      expect(await discardAcrossAuthorities(context, { ...request, actor: "pm" })).toMatchObject({ phase: "discarded", resumedFrom: "staged" });
      expect(readIssueMove(db, request.operationId, "source")).toMatchObject({ phase: "discarded", actor: "project-manager" });
    }), 60_000);

  test("a count or digest mismatch discards the move and leaves the source record untouched", () =>
    withMovePair(async ({ context, db, destination, issueId }) => {
      const before = recordImage(db, issueId);
      const request = makeRequest("move-verify-counts", issueId, destination.repoKey, "mismatch");
      await stageMove(context, request);
      await writeCollaborationStage(destination.location, ({ db: lane }) => {
        lane.prepare("update issue_moves set staged_counts = ? where operation_id = 'move-verify-counts'").run(
          JSON.stringify({ occurrences: 9, issueTransitions: 0, provenance: 2, relations: 1, relationsLeftBehind: 0 }),
        );
      });
      const refused = await refusalOf(moveAcrossAuthorities(context, request));
      expect(refused?.code).toBe("collaboration.operation-partial");
      expect(String(refused?.message)).toContain("counts");
      expect(refused?.details?.phase).toBe("discarded");
      expect(recordImage(db, issueId)).toEqual(before);
      expect(readIssueMove(db, "move-verify-counts", "source")?.phase).toBe("discarded");
      expect(await readCollaborationStage(destination.location, ({ db: lane }) => readIssueMove(lane, "move-verify-counts", "destination"))).toBeNull();
      expect(blockingMoveFor(db, issueId)).toBeNull();
    }), 60_000);

  test("a rewritten staged payload fails its own digest even when the counts still agree", () =>
    withMovePair(async ({ context, db, destination, issueId }) => {
      await stageMove(context, makeRequest("move-verify-digest", issueId, destination.repoKey, "digest"));
      const sourceRowNow = readIssueMove(db, "move-verify-digest", "source")!;
      const rewritten = { ...(JSON.parse(sourceRowNow.payloadJson) as Record<string, unknown>), rewritten: true };
      expect(stagedMismatch(sourceRowNow, { ...sourceRowNow, payloadJson: JSON.stringify(rewritten) })).toContain("no longer hashes");
    }), 60_000);

  test("switch commits the source row first, then admits the record into the destination", () =>
    withMovePair(async ({ context, db, destination, issueId }) => {
      const receipt = await moveAcrossAuthorities(context, makeRequest("move-full", issueId, destination.repoKey, "belongs to the other authority"));
      expect(receipt).toMatchObject({ phase: "published", resumedFrom: null });
      expect(laneCount(db, "select count(*) as n from issues where id = ?", issueId)).toBe(0);
      expect(laneCount(db, "select count(*) as n from occurrences where issue_id = ?", issueId)).toBe(0);
      expect(readIssueMove(db, "move-full", "source")).toMatchObject({ phase: "published", removedSyncRows: 1 });
      expect(blockingMoveFor(db, issueId)).toBeNull();
      const admitted = await readCollaborationStage(destination.location, ({ db: lane }) => ({
        row: readIssueMove(lane, "move-full", "destination"),
        issue: lane.prepare("select id, issue_ref from issues").all() as Array<{ id: string; issue_ref: string }>,
        occurrences: laneCount(lane, "select count(*) as n from occurrences"),
        provenance: laneCount(lane, "select count(*) as n from provenance"),
      }));
      expect(admitted.row).toMatchObject({ phase: "switched" });
      expect(admitted.issue).toHaveLength(1);
      expect(admitted.issue[0]).toMatchObject({ id: "I-000001", issue_ref: receipt.issueRef });
      expect(receipt.destinationIssueId).toBe(admitted.issue[0]!.id);
      expect(admitted.occurrences).toBe(2);
      expect(admitted.provenance).toBe(2);
    }), 60_000);

  test("a source write after staged is refused by the trigger, and a switched record is not presented", () =>
    withMovePair(async ({ context, db, destination, issueId }) => {
      const request = makeRequest("move-fence", issueId, destination.repoKey, "fence");
      await stageMove(context, request);
      const refused = await refusalOf(
        appendOccurrence(
          context,
          issueId,
          { sourceIdentity: "review/move", rootCauseKey: "root-move", acceptanceKey: "accept-move", occurrenceKey: "occ-during-move", sourceKind: "test", location: "src/d.ts", observedBehavior: "observed", evidence: [], discoveredAt: "2026-11-21T00:00:02.000Z" },
          { actor: "pm", operationId: "occurrence-during-move" },
        ),
      );
      expect(refused?.code).toBe("collaboration.operation-partial");
      expect(refused?.details?.cause).toBe("issue.move-in-progress");
      expect(JSON.stringify(refused?.details)).toContain("move-fence");
      expect(laneCount(db, "select count(*) as n from occurrences where issue_id = ?", issueId)).toBe(2);

      await moveAcrossAuthorities(context, request, "switched");
      await expect(getIssue(context, issueId)).rejects.toMatchObject({ code: "collaboration.operation-partial" });
      expect(() => db.prepare("update issues set title = 'edited' where id = ?").run(issueId)).toThrow(/issue\.move-in-progress/);
      expect((await moveAcrossAuthorities(context, request)).phase).toBe("published");
      expect(laneCount(db, "select count(*) as n from issues where id = ?", issueId)).toBe(0);
    }), 60_000);

  test("publication happens once per operation id and a replay reports the same phase", () =>
    withMovePair(async ({ context, db, destination, issueId }) => {
      const request = makeRequest("move-once", issueId, destination.repoKey, "once");
      const first = await moveAcrossAuthorities(context, request);
      expect(await moveAcrossAuthorities(context, request)).toEqual({ ...first, resumedFrom: "published" });
      expect(await destCount(destination.location, "select count(*) as n from issues")).toBe(1);
      expect(laneCount(db, "select count(*) as n from issue_moves where phase = 'published'")).toBe(1);
    }), 60_000);

  test("two moves linked by relations publish through each other's fence", () =>
    withMovePair(async ({ context, db, destination, issueId: firstId }) => {
      const secondId = await seededRecord(context, db, "-second");
      await linkIssue(context, firstId, { relation: "blocks", issueId: secondId }, { actor: "pm", operationId: `link-out-${String(engineSequence)}`, expectedRevision: laneIssueRevision(db, firstId) });
      await linkIssue(context, secondId, { relation: "blocks", issueId: firstId }, { actor: "pm", operationId: `link-back-${String(engineSequence)}`, expectedRevision: laneIssueRevision(db, secondId) });
      const first = makeRequest("move-linked-first", firstId, destination.repoKey, "linked departure");
      const second = makeRequest("move-linked-second", secondId, destination.repoKey, "linked departure");

      await moveAcrossAuthorities(context, first, "switched");
      await moveAcrossAuthorities(context, second, "switched");
      expect(blockingMoveFor(db, firstId)?.phase).toBe("switched");
      expect(blockingMoveFor(db, secondId)?.phase).toBe("switched");
      expect((await moveAcrossAuthorities(context, second)).phase).toBe("published");
      expect((await moveAcrossAuthorities(context, first)).phase).toBe("published");
      expect(laneCount(db, "select count(*) as n from issues where id in (?, ?)", firstId, secondId)).toBe(0);
      const admitted = await readCollaborationStage(destination.location, ({ db: lane }) => ({
        issues: laneCount(lane, "select count(*) as n from issues"),
        relations: lane.prepare("select relation, to_issue as toIssue, to_ref as toRef from relations order by from_issue, relation").all(),
      }));
      expect(admitted.issues).toBe(2);
      expect(admitted.relations).toHaveLength(2);
    }), 60_000);

  test("discard leaves the source record byte-identical and deletes the destination row", () =>
    withMovePair(async ({ context, db, destination, issueId }) => {
      const before = recordImage(db, issueId);
      const request = makeRequest("move-discard", issueId, destination.repoKey);
      await stageMove(context, request);
      expect(blockingMoveFor(db, issueId)).not.toBeNull();
      expect(await discardMove(context, request)).toMatchObject({ phase: "discarded", issueRef: before.issue[0]!.issue_ref });
      expect(recordImage(db, issueId)).toEqual(before);
      expect(blockingMoveFor(db, issueId)).toBeNull();
      expect(await destCount(destination.location, "select count(*) as n from issue_moves")).toBe(0);
      expect(readIssueMove(db, "move-discard", "source")?.phase).toBe("discarded");
      db.prepare("update issues set title = 'writable again' where id = ?").run(issueId);
    }), 60_000);

  test("a discard that carries a stale record base refuses before anything is unfrozen", () =>
    withMovePair(async ({ context, db, destination, issueId }) => {
      const request = makeRequest("move-discard-stale", issueId, destination.repoKey);
      await stageMove(context, request);
      const before = recordImage(db, issueId);
      const staleRecord = await refusalOf(discardMove(context, { ...request, expectedRevision: laneIssueRevision(db, issueId) + 1 }));
      expect(staleRecord?.code).toBe("issue.revision-conflict");
      expect(staleRecord?.details?.recovery).toEqual(expect.stringContaining("--expect"));
      expect(recordImage(db, issueId)).toEqual(before);
      expect(readIssueMove(db, "move-discard-stale", "source")?.phase).toBe("staged");
      expect(blockingMoveFor(db, issueId)?.phase).toBe("staged");
      expect(await discardMove(context, { ...request, expectedRevision: laneIssueRevision(db, issueId) })).toMatchObject({ phase: "discarded", resumedFrom: "staged" });
      expect(blockingMoveFor(db, issueId)).toBeNull();
      expect(recordImage(db, issueId)).toEqual(before);
    }), 60_000);

  test("the live-intent refusal names the outbox step that works in the state it reports", () =>
    withMovePair(async ({ context, db, destination, issueId }) => {
      const issueRef = issueRefOf(db, issueId);
      const request = makeRequest("move-intent-state", issueId, destination.repoKey, "cross");
      for (const [state, operationId, mustContain, mustExclude] of [
        ["enqueued", "intent-enqueued", ["outbox-abandon", "outbox-dispatch"], []],
        ["unconfirmed", "intent-unconfirmed", ["outbox-receipt", "outbox-reconcile"], ["outbox-dispatch"]],
        ["conflict", "intent-conflict", ["outbox-resolve"], ["outbox-dispatch"]],
      ] as const) {
        seedOutboxIntent(db, issueRef, operationId, state);
        const refused = await refusalOf(moveAcrossAuthorities(context, request));
        expect(refused?.code).toBe("remote.effect-pending");
        expect(refused?.details).toMatchObject({ operationId, state });
        const recovery = String(refused?.details?.recovery ?? "");
        for (const token of mustContain) expect(recovery).toContain(token);
        for (const token of mustExclude) expect(recovery).not.toContain(token);
        db.prepare("update remote_outbox set state = 'confirmed' where operation_id = ?").run(operationId);
      }
      expect(readIssueMove(db, request.operationId, "source")).toBeNull();
    }), 60_000);

  test("the same command resumes from every persisted phase", async () => {
    for (const stop of ["staged", "verified", "switched"] as const) {
      await withMovePair(async ({ context, db, destination, issueId }) => {
        const request = makeRequest(`move-resume-${stop}`, issueId, destination.repoKey, "resume");
        expect((await moveAcrossAuthorities(context, request, stop)).phase).toBe(stop);
        expect(blockingMoveFor(db, issueId)?.phase).toBe(stop);
        expect(await moveAcrossAuthorities(context, request)).toMatchObject({ phase: "published", resumedFrom: stop });
        expect(laneCount(db, "select count(*) as n from issues where id = ?", issueId)).toBe(0);
        const admitted = await readCollaborationStage(destination.location, ({ db: lane }) => ({
          row: readIssueMove(lane, request.operationId, "destination"),
          issues: laneCount(lane, "select count(*) as n from issues"),
        }));
        expect(admitted).toMatchObject({ row: { phase: "switched", destinationIssueId: "I-000001" }, issues: 1 });
      });
    }
  }, 120_000);

  test("an unadmitted destination refuses publication instead of deleting the only copy", () =>
    withMovePair(async ({ context, db, destination, issueId }) => {
      const before = recordImage(db, issueId);
      const request = makeRequest("move-unadmitted", issueId, destination.repoKey, "unadmitted");
      await stageMove(context, request);
      await verifyMove(context, request);
      await switchMove(context, request);
      await writeCollaborationStage(destination.location, ({ db: lane }) => {
        lane.prepare("delete from issue_moves where role = 'destination'").run();
      });
      const refused = await refusalOf(publishMove(context, request));
      expect(refused?.code).toBe("collaboration.operation-partial");
      expect(String(refused?.message)).toContain("only copy of the record");
      expect(refused?.details).toMatchObject({ phase: "switched" });
      expect(recordImage(db, issueId)).toEqual(before);
      expect(readIssueMove(db, "move-unadmitted", "source")?.phase).toBe("switched");
      await expect(getIssue(context, issueId)).rejects.toMatchObject({ code: "collaboration.operation-partial" });
      expect((await moveAcrossAuthorities(context, request)).phase).toBe("published");
      expect(laneCount(db, "select count(*) as n from issues where id = ?", issueId)).toBe(0);
    }), 60_000);

  test("the initial store CAS holds only on the run that stages, so the same command resumes", async () => {
    for (const stop of ["staged", "verified", "switched"] as const) {
      await withMovePair(async ({ context, db, destination, issueId }) => {
        const observed = laneRevision(db);
        const request = makeRequest(`move-base-${stop}`, issueId, destination.repoKey, "base", { expectedStoreRevision: observed });
        expect((await moveAcrossAuthorities(context, request, stop)).phase).toBe(stop);
        expect(laneRevision(db)).toBeGreaterThan(observed);
        expect((await moveAcrossAuthorities(context, request)).phase).toBe("published");
      });
    }
  }, 120_000);

  test("a stale base refuses before anything is frozen", () =>
    withMovePair(async ({ context, db, destination, issueId }) => {
      const before = recordImage(db, issueId);
      const current = laneIssueRevision(db, issueId);
      const request = makeRequest("move-base-stale", issueId, destination.repoKey, "stale", { expectedStoreRevision: laneRevision(db), expectedRevision: current - 1 });
      const refused = await refusalOf(moveAcrossAuthorities(context, request));
      expect(refused?.code).toBe("issue.revision-conflict");
      expect(refused?.details?.recovery).toEqual(expect.stringContaining(`mstar issue show --id ${issueId}`));
      expect(recordImage(db, issueId)).toEqual(before);
      expect(readIssueMove(db, "move-base-stale", "source")).toBeNull();
      expect(await destCount(destination.location, "select count(*) as n from issue_moves")).toBe(0);
      expect((await moveAcrossAuthorities(context, { ...request, expectedRevision: current })).phase).toBe("published");
    }), 60_000);

  test("a stale store base refuses before anything is frozen", () =>
    withMovePair(async ({ context, db, destination, issueId }) => {
      const before = recordImage(db, issueId);
      const refused = await refusalOf(moveAcrossAuthorities(context, makeRequest("move-store-stale", issueId, destination.repoKey, "stale store", { expectedStoreRevision: 0 })));
      expect(refused?.code).toBe("milestone.revision-conflict");
      expect(refused?.details?.recovery).toEqual(expect.stringContaining("--expect-store"));
      expect(recordImage(db, issueId)).toEqual(before);
      expect(readIssueMove(db, "move-store-stale", "source")).toBeNull();
    }), 60_000);

  test("a record holding a pending provider intent refuses to stage, and stages once it is settled", () =>
    withMovePair(async ({ context, db, destination, issueId }) => {
      const issueRef = issueRefOf(db, issueId);
      const before = recordImage(db, issueId);
      const request = makeRequest("move-intent-pending", issueId, destination.repoKey, "cross");
      seedOutboxIntent(db, issueRef, "intent-ahead", "enqueued");
      const refused = await refusalOf(moveAcrossAuthorities(context, request));
      expect(refused?.code).toBe("remote.effect-pending");
      expect(refused?.details).toMatchObject({ issue_ref: issueRef, pending_intents: 1, operationId: "intent-ahead", state: "enqueued" });
      expect(refused?.details?.recovery).toEqual(expect.stringContaining("outbox-receipt"));
      expect(readIssueMove(db, request.operationId, "source")).toBeNull();
      expect(recordImage(db, issueId)).toEqual(before);
      expect(() => assertRecordWritable(db, issueId)).not.toThrow();
      db.prepare("update remote_outbox set state = 'confirmed' where operation_id = ?").run("intent-ahead");
      expect(await stageMove(context, request)).toBeUndefined();
      expect(readIssueMove(db, request.operationId, "source")?.phase).toBe("staged");
    }), 60_000);

  test("a reused operation id cannot carry another record, authority or project", () =>
    withMovePair(async ({ context, db, destination, issueId }) => {
      const elsewhere = await destinationLane();
      const before = recordImage(db, issueId);
      await stageMove(context, makeRequest("move-bound", issueId, destination.repoKey, "bound"));
      const refused = await refusalOf(moveAcrossAuthorities(context, makeRequest("move-bound", issueId, elsewhere.repoKey, "hijack")));
      expect(refused?.code).toBe("store.operation-conflict");
      expect(refused?.details?.differing_fields).toEqual(["destinationAuthority", "reason"]);
      expect(recordImage(db, issueId)).toEqual(before);
      expect(await readCollaborationStage(elsewhere.location, ({ db: lane }) => readIssueMove(lane, "move-bound", "destination"))).toBeNull();
      expect(readIssueMove(db, "move-bound", "source")?.phase).toBe("staged");
    }), 60_000);

  test("a terminal row read under a different request refuses instead of reporting its result", () =>
    withMovePair(async ({ context, destination, issueId }) => {
      const request = makeRequest("move-terminal-bound", issueId, destination.repoKey, "finish");
      await moveAcrossAuthorities(context, request);
      expect((await refusalOf(moveAcrossAuthorities(context, { ...request, actor: "other" })))?.code).toBe("store.operation-conflict");
    }), 60_000);

  test("a destination collision refuses before the switch when its record is not the frozen copy", () =>
    withMovePair(async ({ context, db, destination, issueId }) => {
      const before = recordImage(db, issueId);
      const carriedRef = issueRefOf(db, issueId);
      await writeCollaborationStage(destination.location, ({ db: lane }) => {
        insertIssueSql(lane, "I-000009", "Older copy", "older-key", carriedRef, "bug", "low", "2026-11-20T00:00:00.000Z");
      });
      const refused = await refusalOf(moveAcrossAuthorities(context, makeRequest("move-collision", issueId, destination.repoKey, "collision")));
      expect(refused?.code).toBe("collaboration.move-destination-occupied");
      expect(refused?.details?.differing_sections).toContain("title");
      expect(recordImage(db, issueId)).toEqual(before);
      expect(readIssueMove(db, "move-collision", "source")?.phase).toBe("verified");
      expect(await readCollaborationStage(destination.location, ({ db: lane }) => lane.prepare("select title from issues where id = 'I-000009'").get())).toEqual({ title: "Older copy" });
    }), 60_000);

  test("an identical destination copy under the same reference is adopted, not re-inserted", () =>
    withMovePair(async ({ context, db, destination, issueId }) => {
      const request = makeRequest("move-adopt", issueId, destination.repoKey, "adopt");
      await moveAcrossAuthorities(context, request, "switched");
      await writeCollaborationStage(destination.location, ({ db: lane }) => {
        lane.prepare("delete from issue_moves where role = 'destination'").run();
      });
      expect((await moveAcrossAuthorities(context, request)).phase).toBe("published");
      const admitted = await readCollaborationStage(destination.location, ({ db: lane }) => ({
        issues: laneCount(lane, "select count(*) as n from issues"),
        occurrences: laneCount(lane, "select count(*) as n from occurrences"),
      }));
      expect(admitted).toEqual({ issues: 1, occurrences: 2 });
      expect(laneCount(db, "select count(*) as n from issues where id = ?", issueId)).toBe(0);
    }), 60_000);

  test("a switched source that never admitted is discardable, and the record comes back", () =>
    withMovePair(async ({ context, db, destination, issueId }) => {
      const before = recordImage(db, issueId);
      const request = makeRequest("move-stranded", issueId, destination.repoKey, "stranded");
      await moveAcrossAuthorities(context, request, "switched");
      await writeCollaborationStage(destination.location, ({ db: lane }) => {
        lane.prepare("delete from issue_moves where role = 'destination'").run();
      });
      expect(await discardMove(context, request)).toMatchObject({ phase: "discarded", resumedFrom: "switched" });
      expect(recordImage(db, issueId)).toEqual(before);
      expect(blockingMoveFor(db, issueId)).toBeNull();
      db.prepare("update issues set title = 'writable again' where id = ?").run(issueId);
      await expect(getIssue(context, issueId)).resolves.toMatchObject({ id: issueId });
    }), 60_000);

  test("discard refuses a move the destination already admitted", () =>
    withMovePair(async ({ context, db, destination, issueId }) => {
      const request = makeRequest("move-admitted-discard", issueId, destination.repoKey, "admitted");
      await moveAcrossAuthorities(context, request, "switched");
      const before = recordImage(db, issueId);
      const refused = await refusalOf(discardMove(context, request));
      expect(refused?.code).toBe("collaboration.move-phase-invalid");
      expect(refused?.details).toMatchObject({ allowed: ["published"] });
      expect(recordImage(db, issueId)).toEqual(before);
      expect(await destCount(destination.location, "select count(*) as n from issues")).toBe(1);
    }), 60_000);

  test("a crash between the discard commit and the destination delete is finished by the same command", () =>
    withMovePair(async ({ context, db, destination, issueId }) => {
      const before = recordImage(db, issueId);
      const request = makeRequest("move-discard-crash", issueId, destination.repoKey, "crash");
      await stageMove(context, request);
      const recorded = readIssueMove(db, "move-discard-crash", "source")!;
      await discardMove(context, request);
      await writeCollaborationStage(destination.location, ({ db: lane }) => {
        recordIssueMove(lane, { ...recorded, role: "destination", phase: "staged" });
      });
      expect(await destCount(destination.location, "select count(*) as n from issue_moves")).toBe(1);
      expect(await moveAcrossAuthorities(context, request)).toMatchObject({ phase: "discarded", resumedFrom: "discarded" });
      expect(await destCount(destination.location, "select count(*) as n from issue_moves")).toBe(0);
      expect(recordImage(db, issueId)).toEqual(before);
    }), 60_000);

  test("a destination record inserted after the preflight is refused at admission, never adopted", () =>
    withMovePair(async ({ context, db, destination, issueId }) => {
      const before = recordImage(db, issueId);
      const carriedRef = issueRefOf(db, issueId);
      const request = makeRequest("move-race-occupant", issueId, destination.repoKey, "race");
      await stageMove(context, request);
      await verifyMove(context, request);
      setMoveGapForTest(async (point) => {
        if (point !== "switch") return;
        await writeCollaborationStage(destination.location, ({ db: lane }) => {
          insertIssueSql(lane, "I-000009", "Late occupant", "late-key", carriedRef, "bug", "low", "2026-11-20T00:00:00.000Z");
        });
      });
      const refused = await refusalOf(switchMove(context, request));
      expect(refused?.code).toBe("collaboration.move-destination-occupied");
      expect(refused?.details?.differing_sections).toContain("title");
      expect(recordImage(db, issueId)).toEqual(before);
      expect(readIssueMove(db, "move-race-occupant", "source")?.phase).toBe("switched");
      expect(
        await readCollaborationStage(destination.location, ({ db: lane }) => ({
          occupant: lane.prepare("select title from issues where id = 'I-000009'").get(),
          issues: laneCount(lane, "select count(*) as n from issues"),
        })),
      ).toEqual({ occupant: { title: "Late occupant" }, issues: 1 });
      expect(await discardMove(context, request)).toMatchObject({ phase: "discarded", resumedFrom: "switched" });
      expect(recordImage(db, issueId)).toEqual(before);
      expect(blockingMoveFor(db, issueId)).toBeNull();
      db.prepare("update issues set title = 'writable again' where id = ?").run(issueId);
    }, { clearGap: true }), 60_000);

  test("an admission that commits while a discard reads leaves one member, not two", () =>
    withMovePair(async ({ context, db, destination, issueId }) => {
      const request = makeRequest("move-race-admit-wins", issueId, destination.repoKey, "race");
      await stageMove(context, request);
      await verifyMove(context, request);
      let fired = false;
      setMoveGapForTest(async (point) => {
        if (point !== "discard" || fired) return;
        fired = true;
        await switchMove(context, request);
      });
      const refused = await refusalOf(discardMove(context, request));
      expect(refused?.code).toBe("collaboration.move-phase-invalid");
      expect(refused?.details).toMatchObject({ allowed: ["published"] });
      expect(readIssueMove(db, "move-race-admit-wins", "source")?.phase).toBe("switched");
      expect(
        await readCollaborationStage(destination.location, ({ db: lane }) => ({
          issues: laneCount(lane, "select count(*) as n from issues"),
          row: readIssueMove(lane, "move-race-admit-wins", "destination"),
        })),
      ).toMatchObject({ issues: 1, row: { phase: "switched", destinationIssueId: "I-000001" } });
      expect(await publishMove(context, request)).toBeUndefined();
      expect(laneCount(db, "select count(*) as n from issues where id = ?", issueId)).toBe(0);
      expect(readIssueMove(db, "move-race-admit-wins", "source")?.phase).toBe("published");
    }, { clearGap: true }), 60_000);

  test("a discard that commits before the admission refuses the switch and restores the record", () =>
    withMovePair(async ({ context, db, destination, issueId }) => {
      const before = recordImage(db, issueId);
      const request = makeRequest("move-race-discard-wins", issueId, destination.repoKey, "race");
      await stageMove(context, request);
      await verifyMove(context, request);
      let fired = false;
      setMoveGapForTest(async (point) => {
        if (point !== "switch" || fired) return;
        fired = true;
        await discardMove(context, request);
      });
      expect((await refusalOf(switchMove(context, request)))?.code).toBe("collaboration.move-phase-invalid");
      expect(
        await readCollaborationStage(destination.location, ({ db: lane }) => ({
          issues: laneCount(lane, "select count(*) as n from issues"),
          rows: laneCount(lane, "select count(*) as n from issue_moves"),
        })),
      ).toEqual({ issues: 0, rows: 0 });
      expect(recordImage(db, issueId)).toEqual(before);
      expect(blockingMoveFor(db, issueId)).toBeNull();
      expect(db.prepare("update issues set title = 'writable again' where id = ?").run(issueId) as { changes?: number }).toMatchObject({ changes: 1 });
      await expect(getIssue(context, issueId)).resolves.toMatchObject({ id: issueId });
    }, { clearGap: true }), 60_000);

  test("an identity another writer inserts after the preflight refuses the admission too", () =>
    withMovePair(async ({ context, db, destination, issueId }) => {
      const before = recordImage(db, issueId);
      const request = makeRequest("move-race-identity", issueId, destination.repoKey, "race");
      await stageMove(context, request);
      await verifyMove(context, request);
      setMoveGapForTest(async (point) => {
        if (point !== "switch") return;
        await writeCollaborationStage(destination.location, ({ db: lane }) => {
          insertIssueSql(lane, "I-000010", "Identity rival", computeIdentityKey("review/move", "root-move", "accept-move"), "mstar:issue:99999999-9999-4999-8999-999999999999", "bug", "low", "2026-11-20T00:00:00.000Z");
        });
      });
      const refused = await refusalOf(switchMove(context, request));
      expect(refused?.code).toBe("issue.ambiguous-identity");
      expect(refused?.details?.collidingIssueId).toBe("I-000010");
      expect(recordImage(db, issueId)).toEqual(before);
      expect(readIssueMove(db, "move-race-identity", "source")?.phase).toBe("switched");
      expect(await discardMove(context, request)).toMatchObject({ phase: "discarded", resumedFrom: "switched" });
      expect(blockingMoveFor(db, issueId)).toBeNull();
    }, { clearGap: true }), 60_000);

  test("a crash after the discard claim is finished by the same command", () =>
    withMovePair(async ({ context, db, destination, issueId }) => {
      const before = recordImage(db, issueId);
      const request = makeRequest("move-claim-crash", issueId, destination.repoKey, "claim crash");
      await stageMove(context, request);
      await verifyMove(context, request);
      await writeCollaborationStage(destination.location, ({ db: lane }) => {
        advanceIssueMove(lane, { operationId: "move-claim-crash", role: "destination", from: "verified", to: "discarded" });
      });
      expect(await moveAcrossAuthorities(context, request)).toMatchObject({ phase: "discarded", resumedFrom: "verified" });
      expect(recordImage(db, issueId)).toEqual(before);
      expect(blockingMoveFor(db, issueId)).toBeNull();
      expect(await destCount(destination.location, "select count(*) as n from issue_moves")).toBe(0);
      db.prepare("update issues set title = 'writable again' where id = ?").run(issueId);
    }), 60_000);

  test("a crash at the freeze cannot leave a staged row whose revision never advanced", () =>
    withMovePair(async ({ context, db, destination, issueId }) => {
      const before = recordImage(db, issueId);
      const observed = laneRevision(db);
      const request = makeRequest("move-freeze-atomic", issueId, destination.repoKey, "atomic");
      db.exec("create trigger injected_revision_crash before update on collaboration_meta begin select raise(abort, 'injected crash'); end");
      expect(await refusalOf(moveAcrossAuthorities(context, request))).not.toBeNull();
      expect(readIssueMove(db, "move-freeze-atomic", "source")).toBeNull();
      expect(laneRevision(db)).toBe(observed);
      expect(recordImage(db, issueId)).toEqual(before);
      expect(blockingMoveFor(db, issueId)).toBeNull();
      db.exec("drop trigger injected_revision_crash");
      expect((await moveAcrossAuthorities(context, request)).phase).toBe("published");
      expect(laneCount(db, "select count(*) as n from issues where id = ?", issueId)).toBe(0);
    }), 60_000);

  test("a discard follows the recorded route, and a move this lane never staged refuses by name", async () => {
    const cases: Array<{ name: string; tag: string; setup: "local-route" | "missing-peer" | "corrupt-peer" | "dest-checkout" | "absent" }> = [
      { name: "router", tag: "", setup: "local-route" },
      { name: "peer", tag: "-peer", setup: "missing-peer" },
      { name: "dmg", tag: "-peer-dmg", setup: "corrupt-peer" },
      { name: "dest", tag: "-dest", setup: "dest-checkout" },
      { name: "never", tag: "-never", setup: "absent" },
    ];
    for (const entry of cases) {
      const { context, db } = await sourceCheckout();
      let peerDb: StoreDb | undefined;
      try {
        const issueId = await seededRecord(context, db, entry.tag);
        const before = recordImage(db, issueId);
        const opId = `move-discard-${entry.name}-${String(engineSequence)}`;
        if (entry.setup === "absent") {
          const request = makeRequest(opId, issueId, "absent-authority");
          const refused = await refusalOf(discardAcrossAuthorities(context, request));
          expect(refused?.code).toBe("collaboration.move-phase-invalid");
          expect(refused?.details).toMatchObject({ operation_id: opId });
          expect(String(refused?.message)).toContain("No cross-authority move is recorded");
          continue;
        }
        if (entry.setup === "dest-checkout") {
          const peer = await sourceCheckout();
          peerDb = peer.db;
          const request = makeRequest(opId, issueId, peer.repoKey);
          await stageMove(context, request);
          expect(await discardAcrossAuthorities(peer.context, request)).toMatchObject({ phase: "discarded", resumedFrom: "staged" });
          expect(readIssueMove(db, opId, "source")?.phase).toBe("staged");
          expect(await readCollaborationStage(resolveCollaborationLocation(peer.context), ({ db: lane }) => readIssueMove(lane, opId, "destination"))).toMatchObject({ phase: "discarded" });
          continue;
        }
        const destination = await destinationLane();
        const request = makeRequest(opId, issueId, destination.repoKey);
        await stageMove(context, request);
        if (entry.setup === "missing-peer") rmSync(destination.location.dbPath, { force: true });
        if (entry.setup === "corrupt-peer") writeFileSync(destination.location.dbPath, "not a sqlite file");
        expect(await discardAcrossAuthorities(context, request)).toMatchObject({ phase: "discarded", resumedFrom: "staged" });
        expect(recordImage(db, issueId)).toEqual(before);
        expect(blockingMoveFor(db, issueId)).toBeNull();
        if (entry.setup === "local-route") {
          expect(await destCount(destination.location, "select count(*) as n from issue_moves")).toBe(1);
        } else {
          expect(readIssueMove(db, opId, "source")?.phase).toBe("discarded");
        }
      } finally {
        peerDb?.close();
        db.close();
      }
    }
  }, 120_000);

  test("a discard of a never-recorded move names its id and the staging checkout, never 'start the move'", async () => {
    const { context, db } = await sourceCheckout();
    try {
      const destination = await destinationLane();
      const refused = await refusalOf(discardAcrossAuthorities(context, makeRequest("move-never-staged", "I-009999", destination.repoKey)));
      expect(refused?.code).toBe("collaboration.move-phase-invalid");
      expect(refused?.details).toMatchObject({ operation_id: "move-never-staged" });
      const recovery = String(refused?.details?.recovery);
      expect(recovery).toContain("Reissue this --discard from the checkout that ran the move");
      expect(recovery).toContain("--operation-id you used");
      for (const forbidden of ["staging run", "--out", "ledger", "Start the move"]) expect(recovery).not.toContain(forbidden);
    } finally {
      db.close();
    }
  }, 60_000);

  test("an unbound remote checkout's discard refuses before any ledger question", () =>
    withMovePair(async ({ context, db, destination, issueId }) => {
      const remote = remoteCheckout();
      const request = makeRequest(`move-discard-remote-${String(engineSequence)}`, issueId, destination.repoKey);
      await stageMove(context, request);
      const refused = await refusalOf(discardAcrossAuthorities(remote.context, request));
      expect(refused?.code).toBe("remote.selector-unavailable");
      expect(String(refused?.message)).toContain("remote bind");
      expect(readIssueMove(db, request.operationId, "source")?.phase).toBe("staged");
    }, { seedTag: "-remote" }), 120_000);

  test("publication refuses an incoming relation that landed after the freeze", () =>
    withMovePair(async ({ context, db, destination, issueId }) => {
      const late = await seededRecord(context, db, "-late");
      const request = makeRequest("move-late-edge", issueId, destination.repoKey, "late edge");
      await moveAcrossAuthorities(context, request, "switched");
      const before = recordImage(db, issueId);
      expect((JSON.parse(readIssueMove(db, request.operationId, "source")!.stagedCounts) as { relationsLeftBehind: number }).relationsLeftBehind).toBe(0);
      const edge = db.prepare("insert into relations(from_issue, relation, to_issue) values (?, 'blocks', ?)");
      expect(() => edge.run(late, issueId)).toThrow(/issue\.move-in-progress/);
      db.exec("drop trigger relations_move_guard_insert");
      edge.run(late, issueId);
      const refused = await refusalOf(publishMove(context, request));
      expect(refused?.code).toBe("collaboration.operation-partial");
      expect(String(refused?.message)).toContain("landed while the move was in flight");
      expect(refused?.details).toMatchObject({ expected: 0, rewritten: 1 });
      expect(readIssueMove(db, request.operationId, "source")?.phase).toBe("switched");
      expect(recordImage(db, issueId)).toEqual(before);
      expect(laneCount(db, "select count(*) as n from relations where to_issue = ?", issueId)).toBe(1);
    }), 60_000);

  test("a second request under the same operation id refuses instead of staging the first payload", () =>
    withMovePair(async ({ context, db, destination: first, issueId }) => {
      const second = await destinationLane();
      const original = makeRequest("move-two-writers", issueId, first.repoKey, "first");
      let fired = false;
      setMoveGapForTest(async (point) => {
        if (point !== "stage" || fired) return;
        fired = true;
        await stageMove(context, original);
      });
      const refused = await refusalOf(moveAcrossAuthorities(context, { ...original, destinationAuthority: second.repoKey, reason: "second" }));
      expect(refused?.code).toBe("store.operation-conflict");
      expect(refused?.details?.differing_fields).toEqual(["destinationAuthority", "reason"]);
      expect(await destCount(second.location, "select count(*) as n from issue_moves")).toBe(0);
      expect(readIssueMove(db, "move-two-writers", "source")).toMatchObject({ phase: "staged", reason: "first" });
    }, { clearGap: true }), 60_000);

  test("a changed reason or actor on replay refuses and the membership keeps the staged reason", () =>
    withMovePair(async ({ context, db, destination, issueId }) => {
      const request = makeRequest("move-reason-bound", issueId, destination.repoKey, "the staged reason");
      await stageMove(context, request);
      const changedReason = await refusalOf(moveAcrossAuthorities(context, { ...request, reason: "another reason" }));
      expect(changedReason?.code).toBe("store.operation-conflict");
      expect(changedReason?.details?.differing_fields).toEqual(["reason"]);
      const changedActor = await refusalOf(moveAcrossAuthorities(context, { ...request, actor: "someone-else" }));
      expect(changedActor?.code).toBe("store.operation-conflict");
      expect(changedActor?.details?.differing_fields).toEqual(["actor"]);
      expect(readIssueMove(db, "move-reason-bound", "source")).toMatchObject({ phase: "staged", reason: "the staged reason", actor: "pm" });
      expect((await moveAcrossAuthorities(context, request)).phase).toBe("published");
    }), 60_000);

  test("trigger and switched-read refusals name a command that runs as written", () =>
    withMovePair(async ({ context, db, destination, issueId }) => {
      const operationId = "move-rec-o'v\"b\\x";
      const request = makeRequest(operationId, issueId, destination.repoKey, "a reason with 'quotes' and \"double\" and \\slash");
      const bin = join(ROOT, "fake-bin");
      mkdirSync(bin, { recursive: true });
      const argsFile = join(bin, "args");
      writeFileSync(join(bin, "mstar"), '#!/bin/sh\n: > "$MSTAR_ARGS"\nfor arg in "$@"; do printf \'%s\\n\' "$arg" >> "$MSTAR_ARGS"; done\n');
      chmodSync(join(bin, "mstar"), 0o755);
      const run = (command: string): string[] => {
        writeFileSync(argsFile, "");
        execFileSync("/bin/sh", ["-c", command], { env: { ...process.env, PATH: `${bin}:${process.env.PATH ?? ""}`, MSTAR_ARGS: argsFile }, stdio: "pipe" });
        const raw = readFileSync(argsFile, "utf8");
        return raw === "" ? [] : raw.slice(0, -1).split("\n");
      };
      const expected = (issueRevision: number, storeRevision?: number): string[] => [
        "issue", "move", "--id", issueId, "--to-authority", destination.repoKey,
        "--payload", JSON.stringify({ reason: request.reason }), "--expect", String(issueRevision),
        ...(storeRevision === undefined ? [] : ["--expect-store", String(storeRevision)]),
        "--actor", "pm", "--operation-id", operationId,
        ...(storeRevision === undefined ? ["--discard"] : []),
      ];

      await stageMove(context, request);
      const frozen = await refusalOf(
        appendOccurrence(
          context,
          issueId,
          { sourceIdentity: "review/move", rootCauseKey: "root-move", acceptanceKey: "accept-move", occurrenceKey: "occ-recovery", sourceKind: "test", location: "src/e.ts", observedBehavior: "observed", evidence: [], discoveredAt: "2026-11-21T00:00:03.000Z" },
          { actor: "pm", operationId: "occurrence-recovery" },
        ),
      );
      const commands = String(frozen?.details?.recovery).match(/`([^`]+)`/g)?.map((quoted) => quoted.slice(1, -1)) ?? [];
      expect(commands).toHaveLength(2);
      expect(run(commands[0]!)).toEqual(expected(laneIssueRevision(db, issueId), laneRevision(db)));
      expect(run(commands[1]!)).toEqual(expected(laneIssueRevision(db, issueId)));

      await moveAcrossAuthorities(context, request, "switched");
      const readCommand = String((await refusalOf(getIssue(context, issueId)))?.details?.recovery);
      expect(run(readCommand.match(/`([^`]+)`/)?.[1] ?? readCommand)).toEqual(expected(laneIssueRevision(db, issueId), laneRevision(db)));
    }), 60_000);

  test("a switched local-exchange source refuses its own discard just like a remote one", async () => {
    const { context, db } = await sourceCheckout();
    try {
      const issueId = await seededRecord(context, db);
      const request = makeRequest("move-local-remote-switch", issueId, "github.com/acme/other-checkout", "exchange");
      expect(await exchangeLocalToRemote(context, request, null)).toMatchObject({ phase: "staged", side: "source" });
      db.prepare("update issue_moves set phase = 'switched' where operation_id = ?").run(request.operationId);
      const refused = await refusalOf(discardAcrossAuthorities(context, request));
      expect(refused?.code).toBe("collaboration.move-phase-invalid");
      expect(refused?.message).toContain("handed its switch document");
      expect(db.prepare("select phase from issue_moves where operation_id = ?").get(request.operationId)).toEqual({ phase: "switched" });
    } finally {
      db.close();
    }
  });
});

describe("cross-authority move package surface", () => {
  test("the package publishes the move routes it documents and keeps the phase engine internal", async () => {
    const surface = (await import("./issue.js")) as unknown as Record<string, unknown>;
    for (const name of ["discardAcrossAuthorities", "discardMove", "moveAcrossAuthorities", "moveAcrossByDocument", "moveDocumentOf"]) {
      expect(typeof surface[name]).toBe("function");
    }
    for (const name of [
      "advanceIssueMove", "assertMoveTransition", "assertPresented", "assertRecordWritable",
      "blockingMoveFor", "blockingMoveForRef", "exchangeLocalDestination", "exchangeLocalToRemote",
      "exchangeRemoteDestination", "exchangeRemoteSource", "frozenMoveRefusal", "isForwardMoveTransition",
      "publishMove", "readIssueMove", "recordIssueMove", "remoteMoveOperationId",
      "stageMove", "stagedMismatch", "switchMove", "switchedMoveFor", "verifyMove",
    ]) {
      expect(surface[name]).toBeUndefined();
    }
  });
});

describe("portable repository-scope copy", () => {
  test("carries the repository-scoped subject without project-move history", () => {
    const copy = moveCopyOfRemoteSubject({
      issueRef: "mstar:issue:aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa",
      generation: 1,
      storeRevision: 1,
      fields: {
        title: "Issue",
        kind: "bug",
        severity: "high",
        disposition: "open",
        impact: "impact",
        acceptance: "acceptance",
        revision: 3,
        createdAt: "2026-01-02T03:04:05.000Z",
        updatedAt: "2026-02-03T04:05:06.500Z",
      },
      occurrences: [],
      transitions: [],
      relations: [],
      provenance: [],
    });
    expect(copy).not.toHaveProperty("projectMoves");
    expect(portableSubjectOfCopy(copy, { revision: "preserve", milestoneId: "source" })).not.toHaveProperty("projectMoves");
  });

  test("Handoff document accepts canonical GitHub numeric IDs and rejects #number/non-canonical IDs", () => {
    const base = {
      version: 1 as const,
      phase: "admission" as const,
      route: "local-remote" as const,
      operationId: "11111111-1111-4111-8111-111111111111",
      issueRef: "mstar:issue:22222222-2222-4222-8222-222222222222",
      sourceAuthority: "github.com/org/source",
      destinationAuthority: "github.com/org/dest",
      actor: "pm",
      reason: "move to GitHub remote authority",
      payloadJson: "{}",
      payloadDigest: "a".repeat(64),
      stagedCounts: "{}",
      sourceStoreId: "store-1",
      sourceEpoch: 1,
      sourceIssueId: "I-000001",
      destinationIssueId: "900000042",
      confirmation: {
        operationId: "33333333-3333-4333-8333-333333333333",
        providerIssueId: "900000042",
        counts: { occurrences: 1, issueTransitions: 0, provenance: 1, relations: 0 },
      },
    };
    expect(moveHandoffDocumentSchema.safeParse(base).success).toBe(true);
    for (const badId of ["#42", "00900000042", "I_kwDOAbc123", "issue-42", "0", ""]) {
      expect(moveHandoffDocumentSchema.safeParse({ ...base, destinationIssueId: badId }).success).toBe(false);
      expect(moveHandoffDocumentSchema.safeParse({ ...base, confirmation: { ...base.confirmation, providerIssueId: badId } }).success).toBe(false);
    }
    expect(moveHandoffDocumentSchema.safeParse({ ...base, operationId: "900000042" }).success).toBe(false);
    expect(moveHandoffDocumentSchema.safeParse({ ...base, issueRef: "mstar:issue:900000042" }).success).toBe(false);
  });
});
