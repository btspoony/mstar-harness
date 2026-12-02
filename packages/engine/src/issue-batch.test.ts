import { afterAll, beforeAll, describe, expect, spyOn, test } from "bun:test";
import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import * as nodeOs from "node:os";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { resolveCollaborationLocation } from "./collaboration-identity.js";
import { derivedOperationUuid } from "./composite-identity.js";
import { recordIssueMove } from "./cross-authority-move.js";
import { initializeStore, MIGRATIONS, StoreError, type StoreContext, type StoreDb } from "./store-db.js";
import { ensureCollaborationAuthority } from "./store-activation.js";
import { batchIssues, type IssueBatchReceipt } from "./issue-batch.js";
import { ISSUE_BATCH_LIMIT, ISSUE_BATCH_SCHEMA, issuePayloadSchema, parseIssuePayload } from "./issue-payload-schema.js";
import { IssueError, appendOccurrence, captureIssue, closeIssue, getIssue, linkIssue, triageIssue, type CaptureInput, type OccurrenceInput } from "./issue.js";
import * as issueBodies from "./issue.js";
import { addMilestone } from "./milestone-store.js";
import { registerProject } from "./project.js";

const root = mkdtempSync(join(tmpdir(), "issue-batch-"));
const context: StoreContext = { harnessDir: join(root, ".mstar") };
const projectA = "batch-project-a";
const projectB = "batch-project-b";
let db: StoreDb;
let milestoneId = "";
let homeSpy: { mockRestore(): void } | undefined;

function identity(seed: string) {
  return { sourceIdentity: `review/${seed}`, rootCauseKey: `root-${seed}`, acceptanceKey: `accept-${seed}` };
}

function capture(projectId: string, occurrenceKey: string, keys = identity("batch")): CaptureInput {
  return {
    projectId,
    title: "Finding",
    kind: "bug",
    severity: "high",
    impact: "impact",
    acceptance: "acceptance",
    ...keys,
    occurrenceKey,
    sourceKind: "test",
    location: "src/example.ts",
    observedBehavior: "fails",
    evidence: ["repro"],
    discoveredAt: "2026-12-02T00:00:00Z",
  };
}

function occurrence(occurrenceKey: string, keys = identity("batch")): OccurrenceInput {
  return {
    ...keys,
    occurrenceKey,
    sourceKind: "test",
    location: "src/example.ts",
    observedBehavior: "again",
    evidence: ["repro"],
    discoveredAt: "2026-12-02T00:00:01Z",
  };
}

function revision(): number {
  const lane = new DatabaseSync(resolveCollaborationLocation(context).dbPath);
  try {
    return (lane.prepare("select revision from collaboration_meta where id = 1").get() as { revision: number }).revision;
  } finally {
    lane.close();
  }
}

function issueCount(): number {
  return (db.prepare("select count(*) as n from issues").get() as { n: number }).n;
}

function nextIssueNumber(): number {
  return (db.prepare("select next_value from issue_counter where id = 1").get() as { next_value: number }).next_value;
}

function occurrenceCount(issueId: string): number {
  return (db.prepare("select count(*) as n from occurrences where issue_id = ?").get(issueId) as { n: number }).n;
}

function storedOperation(operationId: string): { request_hash: string; result_json: string } | undefined {
  return db
    .prepare("select request_hash, result_json from collaboration_operations where key_space = 'standalone' and operation_id = ?")
    .get(operationId) as { request_hash: string; result_json: string } | undefined;
}

async function seedIssue(occurrenceKey: string, keys = identity("batch")) {
  return captureIssue(context, capture(projectA, occurrenceKey, keys), {
    actor: "project-manager",
    operationId: `seed-${occurrenceKey}`,
  });
}

beforeAll(async () => {
  const home = join(root, "user-home");
  mkdirSync(home, { recursive: true });
  homeSpy = spyOn(nodeOs, "homedir").mockImplementation(() => home);
  execFileSync("git", ["init", "-q", "-b", "main"], { cwd: root });
  execFileSync("git", ["-c", "user.email=t@t", "-c", "user.name=t", "commit", "-q", "--allow-empty", "-m", "init"], { cwd: root });
  writeFileSync(
    join(root, ".mstarc"),
    `[collaboration]\nmode=local\nrepo_id=fixture-${root.toLowerCase().replace(/[^a-z0-9._-]+/g, "-").slice(-110)}\n`,
  );
  mkdirSync(context.harnessDir, { recursive: true });
  const store = await initializeStore(context);
  const version = (store.db.prepare("select max(version) as version from schema_version").get() as { version: number }).version;
  expect(version).toBe(MIGRATIONS.length);
  store.close();
  await ensureCollaborationAuthority(context);
  db = new DatabaseSync(resolveCollaborationLocation(context).dbPath) as unknown as StoreDb;
  for (const id of [projectA, projectB]) {
    await registerProject(context, { projectId: id, title: id, relativePath: id }, { operationId: `register-${id}` });
  }
  const milestone = await addMilestone(
    context,
    { projectId: projectA, name: "Milestone A", effortSessions: null, ordinal: 0 },
    { operationId: "milestone-a", expectedStoreRevision: revision() },
  );
  milestoneId = milestone.milestoneId;
});

afterAll(() => {
  db.close();
  homeSpy?.mockRestore();
  rmSync(root, { recursive: true, force: true });
});

describe("local issue batch", () => {
  test("one manifest applies all eight composable operations in one transaction", async () => {
    const existing = await seedIssue("occ-eight-existing", identity("eight"));
    const entry = revision();
    const manifest = {
      version: 1,
      expectStore: entry,
      operations: [
        { op: "add", capture: capture(projectA, "occ-eight-new", identity("eight-new")) },
        { op: "link", id: "$0", link: { relation: "blocks", issueId: existing.issueId }, expect: 1 },
        { op: "assign-milestone", id: "$0", projectId: projectA, milestoneId, reason: "planned", expect: 2 },
        { op: "triage", id: "$0", triage: { reason: "severity corrected", severity: "critical" }, expect: 3 },
        { op: "occurrence", id: existing.issueId, occurrence: occurrence("occ-eight-recurrence", identity("eight")), expect: 1 },
        {
          op: "close",
          id: existing.issueId,
          disposition: "obsolete",
          evidence: { reason: "the subject was removed", references: ["commit:abc123 removed src/example.ts"] },
          expect: 2,
        },
        { op: "reopen", id: existing.issueId, reason: "the subject returned", expect: 3 },
        { op: "move", id: "$0", projectId: projectB, reason: "belongs to the other project", expect: 4 },
      ],
    };

    const receipt = await batchIssues(context, manifest, { operationId: "batch-eight", actor: "project-manager" });

    expect(receipt).toMatchObject({ operationId: "batch-eight", actor: "project-manager", replayed: false, storeRevision: entry + 1 });
    expect(receipt.results.map((result) => [result.index, result.op, result.revision])).toEqual([
      [0, "add", 1],
      [1, "link", 2],
      [2, "assign-milestone", 3],
      [3, "triage", 4],
      [4, "occurrence", 2],
      [5, "close", 3],
      [6, "reopen", 4],
      [7, "move", 5],
    ]);
    // One revision advance for the whole batch, and every item reports it.
    expect(revision()).toBe(entry + 1);
    expect(receipt.results.every((result) => result.storeRevision === entry + 1)).toBe(true);

    const created = receipt.results[0]!.issueId;
    const moved = await getIssue(context, created);
    expect(moved).toMatchObject({ projectId: projectB, disposition: "open", milestoneId: null, severity: "critical" });
    expect(db.prepare("select relation, to_issue from relations where from_issue = ?").all(created)).toEqual([
      { relation: "blocks", to_issue: existing.issueId },
    ]);
    expect(receipt.results[7]).toMatchObject({ index: 7, op: "move", clearedMilestoneId: milestoneId, fromProject: projectA, toProject: projectB });

    const closed = await getIssue(context, existing.issueId);
    expect(closed.disposition).toBe("open");
    expect(closed.occurrences).toHaveLength(2);
    expect(closed.transitions.map((transition) => `${transition.fromDisposition}->${transition.toDisposition}`)).toEqual([
      "open->obsolete",
      "obsolete->open",
    ]);

    const record = storedOperation("batch-eight");
    expect(record).toBeDefined();
    const stored = JSON.parse(record!.result_json) as IssueBatchReceipt;
    expect(stored.results).toHaveLength(8);
    for (let index = 0; index < 8; index += 1) {
      expect(storedOperation(derivedOperationUuid(`issue-batch:batch-eight:${index}`))).toBeDefined();
    }
  });

  test("any item's refusal rolls back every item and the batch receipt", async () => {
    const before = revision();
    const issuesBefore = issueCount();
    const notesBefore = nextIssueNumber();
    const manifest = {
      version: 1,
      operations: [
        { op: "add", capture: capture(projectA, "occ-rollback", identity("rollback")) },
        {
          op: "close",
          id: "I-999999",
          disposition: "obsolete",
          evidence: { reason: "the subject was removed", references: ["commit:abc123"] },
          expect: 1,
        },
      ],
    };

    await expect(batchIssues(context, manifest, { operationId: "batch-rollback", actor: "project-manager" })).rejects.toMatchObject({
      code: "issue.not-found",
      details: { index: 1, op: "close", issueId: "I-999999" },
    });
    expect(revision()).toBe(before);
    expect(issueCount()).toBe(issuesBefore);
    expect(nextIssueNumber()).toBe(notesBefore);
    expect(storedOperation("batch-rollback")).toBeUndefined();
    expect(storedOperation(derivedOperationUuid("issue-batch:batch-rollback:0"))).toBeUndefined();
  });

  test("a StoreError from an item body keeps its code and details and gains the failing index", async () => {
    const issue = await seedIssue("occ-store-error", identity("store-error"));
    const before = revision();
    const issuesBefore = issueCount();
    // A body that refuses with the other refusal class proves the decoration is
    // not tied to `IssueError`; no validated manifest reaches it today.
    const bodySpy = spyOn(issueBodies, "triageIssueOn").mockImplementation(() => {
      throw new StoreError(
        "collaboration.operation-partial",
        "the record is frozen by an in-flight move; nothing was changed.",
        { phase: "switched" },
      );
    });
    try {
      const failure = await batchIssues(
        context,
        {
          version: 1,
          operations: [
            { op: "add", capture: capture(projectA, "occ-store-error-member", identity("store-error-member")) },
            { op: "triage", id: issue.issueId, triage: { reason: "frozen record" }, expect: 1 },
          ],
        },
        { operationId: "batch-store-error", actor: "project-manager" },
      ).catch((error: unknown) => error as StoreError);
      expect(failure).toBeInstanceOf(StoreError);
      expect(failure).toMatchObject({
        code: "collaboration.operation-partial",
        details: { phase: "switched", index: 1, op: "triage", issueId: issue.issueId },
      });
    } finally {
      bodySpy.mockRestore();
    }
    expect(revision()).toBe(before);
    expect(issueCount()).toBe(issuesBefore);
    expect(storedOperation("batch-store-error")).toBeUndefined();
  });

  test("a move-frozen record refuses as the coded move refusal, named by the failing item", async () => {
    const issue = await seedIssue("occ-move-frozen", identity("move-frozen"));
    const before = revision();
    const issuesBefore = issueCount();
    // The lane's own trigger is the fence: one staged source row freezes `issue`
    // for every `issues` write, so the second item meets a raw driver abort.
    const move = recordIssueMove(db, {
      operationId: "batch-move-freeze",
      role: "source",
      route: "local-local",
      requestHash: "request-hash",
      issueRef: "mstar:issue:33333333-3333-4333-8333-333333333333",
      sourceIssueId: issue.issueId,
      destinationIssueId: null,
      sourceAuthority: "github.com/acme/source",
      destinationAuthority: "github.com/acme/destination",
      destinationProject: projectB,
      actor: "project-manager",
      reason: "fixture",
      phase: "staged",
      payloadJson: "{}",
      payloadDigest: "digest",
      stagedCounts: "{}",
      sourceStoreId: "store-one",
      sourceEpoch: 1,
      removedSyncRows: 0,
    });
    try {
      const failure = (await batchIssues(
        context,
        {
          version: 1,
          operations: [
            { op: "add", capture: capture(projectA, "occ-move-frozen-member", identity("move-frozen-member")) },
            { op: "triage", id: issue.issueId, triage: { reason: "frozen record" }, expect: 1 },
          ],
        },
        { operationId: "batch-move-frozen", actor: "project-manager" },
      ).catch((error: unknown) => error)) as StoreError;
      expect(failure).toBeInstanceOf(StoreError);
      expect(failure).toMatchObject({
        code: "collaboration.operation-partial",
        details: {
          cause: "issue.move-in-progress",
          index: 1,
          op: "triage",
          issueId: issue.issueId,
          blocking_moves: [
            expect.objectContaining({
              operation_id: move.operationId,
              source_issue_id: issue.issueId,
              phase: "staged",
            }),
          ],
        },
      });
      expect(String(failure.details?.recovery)).toContain("Reissue the move to finish it");
    } finally {
      db.prepare("delete from issue_moves where operation_id = ?").run(move.operationId);
    }
    expect(revision()).toBe(before);
    expect(issueCount()).toBe(issuesBefore);
    expect(storedOperation("batch-move-frozen")).toBeUndefined();
    expect(storedOperation(derivedOperationUuid("issue-batch:batch-move-frozen:0"))).toBeUndefined();
  });

  test("a replay answers the recorded receipt and a changed manifest conflicts", async () => {
    const manifest = {
      version: 1,
      operations: [{ op: "add", capture: capture(projectA, "occ-replay", identity("replay")) }],
    };
    const first = await batchIssues(context, manifest, { operationId: "batch-replay", actor: "project-manager" });
    const settled = revision();
    const replay = await batchIssues(context, manifest, { operationId: "batch-replay", actor: "project-manager" });
    expect(replay).toEqual({ ...first, replayed: true });
    expect(revision()).toBe(settled);

    const changed = {
      version: 1,
      operations: [{ op: "add", capture: capture(projectA, "occ-replay", identity("replay-changed")) }],
    };
    await expect(batchIssues(context, changed, { operationId: "batch-replay", actor: "project-manager" })).rejects.toMatchObject({
      code: "store.operation-conflict",
    });
    expect(revision()).toBe(settled);
  });

  test("the store pin refuses a stale expectStore and store-pinned items demand it", async () => {
    const issue = await seedIssue("occ-store-pin", identity("store-pin"));
    const before = revision();
    await expect(
      batchIssues(
        context,
        { version: 1, expectStore: before - 1, operations: [{ op: "triage", id: issue.issueId, triage: { reason: "stale view" }, expect: 1 }] },
        { operationId: "batch-stale-store", actor: "project-manager" },
      ),
    ).rejects.toMatchObject({
      code: "milestone.revision-conflict",
      details: { expectStore: before - 1, storeRevision: before },
    });
    expect(revision()).toBe(before);

    await expect(
      batchIssues(
        context,
        { version: 1, operations: [{ op: "move", id: issue.issueId, projectId: projectB, reason: "unpinned", expect: 1 }] },
        { operationId: "batch-unpinned-store", actor: "project-manager" },
      ),
    ).rejects.toMatchObject({
      code: "issue.invalid-payload",
      details: { errors: [expect.objectContaining({ index: 0, op: "move", path: "operations[0].expectStore" })] },
    });
    expect(revision()).toBe(before);
  });

  test("$<index> and portable references resolve, and a bad reference names its index", async () => {
    const issue = await seedIssue("occ-reference", identity("reference"));
    const portableRow = db.prepare("select issue_ref from issues where id = ?").get(issue.issueId) as { issue_ref: string } | undefined;
    expect(portableRow?.issue_ref).toMatch(/^mstar:issue:/);
    const portable = portableRow!.issue_ref;

    const receipt = await batchIssues(
      context,
      { version: 1, operations: [{ op: "triage", id: portable, triage: { reason: "by portable reference" }, expect: 1 }] },
      { operationId: "batch-portable-reference", actor: "project-manager" },
    );
    expect(receipt.results[0]).toMatchObject({ index: 0, op: "triage", issueId: issue.issueId, revision: 2 });

    await expect(
      batchIssues(
        context,
        { version: 1, operations: [{ op: "link", id: "$1", link: { relation: "related", issueId: issue.issueId }, expect: 2 }] },
        { operationId: "batch-forward-reference", actor: "project-manager" },
      ),
    ).rejects.toMatchObject({ code: "issue.not-found", details: { index: 0, reference: "$1" } });
  });

  test("close carries every terminal disposition in one transaction", async () => {
    const canonical = await seedIssue("occ-disposition-canonical", identity("canonical"));
    const resolved = await seedIssue("occ-disposition-resolved", identity("resolved"));
    const waived = await seedIssue("occ-disposition-waived", identity("waived"));
    const duplicate = await seedIssue("occ-disposition-duplicate", identity("duplicate"));
    const superseded = await seedIssue("occ-disposition-superseded", identity("superseded"));
    const obsolete = await seedIssue("occ-disposition-obsolete", identity("obsolete-disposition"));
    const entry = revision();

    const receipt = await batchIssues(
      context,
      {
        version: 1,
        operations: [
          {
            op: "close",
            id: resolved.issueId,
            disposition: "resolved",
            evidence: { reason: "fixed", references: ["accepted"], alignmentRef: "pm-acceptance" },
            expect: 1,
          },
          {
            op: "close",
            id: waived.issueId,
            disposition: "waived",
            evidence: { reason: "risk accepted", scope: "release-1", alignmentRef: "user-alignment" },
            expect: 1,
          },
          {
            op: "close",
            id: duplicate.issueId,
            disposition: "duplicate",
            evidence: { reason: "same subject", canonicalIssueId: canonical.issueId },
            expect: 1,
          },
          {
            op: "close",
            id: superseded.issueId,
            disposition: "superseded",
            evidence: { reason: "replaced", canonicalIssueId: canonical.issueId },
            expect: 1,
          },
          {
            op: "close",
            id: obsolete.issueId,
            disposition: "obsolete",
            evidence: { reason: "subject removed", references: ["commit:abc123 removed src/example.ts"] },
            expect: 1,
          },
        ],
      },
      { operationId: "batch-dispositions", actor: "project-manager" },
    );

    expect(receipt.storeRevision).toBe(entry + 1);
    expect(receipt.results.map((result) => result.op)).toEqual(["close", "close", "close", "close", "close"]);
    const closures = [
      [resolved, "resolved"],
      [waived, "waived"],
      [duplicate, "duplicate"],
      [superseded, "superseded"],
      [obsolete, "obsolete"],
    ] as const;
    for (const [issue, disposition] of closures) {
      expect((await getIssue(context, issue.issueId)).disposition).toBe(disposition);
    }
    expect(db.prepare("select relation, to_issue from relations where from_issue = ?").all(duplicate.issueId)).toEqual([
      { relation: "duplicate-of", to_issue: canonical.issueId },
    ]);
  });

  test("obsolete needs removal evidence, stays reopenable, and delete is not an op", async () => {
    const issue = await seedIssue("occ-obsolete", identity("obsolete"));
    await expect(
      batchIssues(
        context,
        {
          version: 1,
          operations: [
            { op: "close", id: issue.issueId, disposition: "obsolete", evidence: { reason: "subject removed", references: [] }, expect: 1 },
          ],
        },
        { operationId: "batch-obsolete-no-evidence", actor: "project-manager" },
      ),
    ).rejects.toMatchObject({ code: "issue.invalid-disposition" });
    const obsoleteRefusal = await batchIssues(
      context,
      {
        version: 1,
        operations: [
          { op: "close", id: issue.issueId, disposition: "obsolete", evidence: { reason: "subject removed", references: [] }, expect: 1 },
        ],
      },
      { operationId: "batch-obsolete-no-evidence-2", actor: "project-manager" },
    ).catch((error: unknown) => error);
    expect(obsoleteRefusal).toBeInstanceOf(IssueError);
    expect((obsoleteRefusal as IssueError).details.errors).toContainEqual(
      expect.objectContaining({ index: 0, op: "close", path: "operations[0].evidence.references" }),
    );
    expect((await getIssue(context, issue.issueId)).disposition).toBe("open");

    await expect(
      batchIssues(
        context,
        { version: 1, operations: [{ op: "delete", id: issue.issueId }] },
        { operationId: "batch-delete-alias", actor: "project-manager" },
      ),
    ).rejects.toMatchObject({
      code: "issue.invalid-payload",
      details: { errors: [expect.objectContaining({ index: 0, op: "delete", path: "operations[0].op" })] },
    });
    expect((await getIssue(context, issue.issueId)).disposition).toBe("open");
  });

  test("the manifest is bounded, versioned and its op vocabulary is closed", async () => {
    const operation = { op: "add", capture: capture(projectA, "occ-bounds", identity("bounds")) };
    await expect(
      batchIssues(context, { version: 1, operations: [] }, { operationId: "batch-empty", actor: "project-manager" }),
    ).rejects.toMatchObject({
      code: "issue.invalid-payload",
      details: { errors: [expect.objectContaining({ index: null, op: null, path: "operations" })] },
    });
    await expect(
      batchIssues(context, { version: 2, operations: [operation] }, { operationId: "batch-version", actor: "project-manager" }),
    ).rejects.toMatchObject({
      code: "issue.invalid-payload",
      details: { errors: [expect.objectContaining({ index: null, op: null, path: "version" })] },
    });
    await expect(
      batchIssues(
        context,
        { version: 1, operations: Array.from({ length: ISSUE_BATCH_LIMIT + 1 }, () => operation) },
        { operationId: "batch-too-large", actor: "project-manager" },
      ),
    ).rejects.toMatchObject({
      code: "issue.invalid-payload",
      details: { errors: [expect.objectContaining({ index: null, op: null, path: "operations" })] },
    });
  });

  test("an occurrence expect is a real revision guard inside the batch", async () => {
    const issue = await seedIssue("occ-guarded", identity("guarded"));
    const before = revision();
    const issuesBefore = issueCount();
    await expect(
      batchIssues(
        context,
        {
          version: 1,
          operations: [
            { op: "add", capture: capture(projectA, "occ-guarded-new", identity("guarded-new")) },
            {
              op: "occurrence",
              id: issue.issueId,
              occurrence: occurrence("occ-guarded-recurrence", identity("guarded")),
              expect: 2,
            },
          ],
        },
        { operationId: "batch-stale-occurrence", actor: "project-manager" },
      ),
    ).rejects.toMatchObject({
      code: "issue.revision-conflict",
      details: { index: 1, op: "occurrence", issueId: issue.issueId },
    });
    expect(revision()).toBe(before);
    expect(issueCount()).toBe(issuesBefore);
    expect(occurrenceCount(issue.issueId)).toBe(1);

    const receipt = await batchIssues(
      context,
      {
        version: 1,
        operations: [
          { op: "occurrence", id: issue.issueId, occurrence: occurrence("occ-guarded-recurrence", identity("guarded")), expect: 1 },
        ],
      },
      { operationId: "batch-fresh-occurrence", actor: "project-manager" },
    );
    expect(receipt.results[0]).toMatchObject({ index: 0, op: "occurrence", issueId: issue.issueId, revision: 2 });
    expect(occurrenceCount(issue.issueId)).toBe(2);
  });

  test("the engine validates nested payloads like the single-item routes", async () => {
    const issue = await seedIssue("occ-payload", identity("payload"));
    const other = await seedIssue("occ-payload-other", identity("payload-other"));
    const before = revision();
    const cases = [
      {
        op: "add",
        operation: { op: "add", capture: { ...capture(projectA, "occ-bad-kind", identity("bad-kind")), kind: "bogus" } },
      },
      {
        op: "link",
        operation: { op: "link", id: issue.issueId, link: { relation: "frobnicates", issueId: other.issueId }, expect: 1 },
      },
      {
        op: "triage",
        operation: { op: "triage", id: issue.issueId, triage: { reason: "bad severity", severity: "blocker" }, expect: 1 },
      },
    ] as const;
    for (const [index, entry] of cases.entries()) {
      await expect(
        batchIssues(
          context,
          { version: 1, operations: [entry.operation] },
          { operationId: `batch-payload-${index}`, actor: "project-manager" },
        ),
      ).rejects.toMatchObject({
        code: "issue.invalid-payload",
        details: { errors: [expect.objectContaining({ index: 0, op: entry.op })] },
      });
    }
    expect(revision()).toBe(before);
    expect((await getIssue(context, issue.issueId)).revision).toBe(1);
  });

  test("the store pin is part of the replay identity", async () => {
    const manifest = (occurrenceKey: string) => ({
      version: 1,
      operations: [{ op: "add", capture: capture(projectA, occurrenceKey, identity(`pin-${occurrenceKey}`)) }],
    });
    const unpinned = manifest("occ-pin-added");
    await batchIssues(context, unpinned, { operationId: "batch-pin-added", actor: "project-manager" });
    const settled = revision();
    // Added pin, and changed pin, under the same operation id: both are new requests.
    await expect(
      batchIssues(context, { ...unpinned, expectStore: settled }, { operationId: "batch-pin-added", actor: "project-manager" }),
    ).rejects.toMatchObject({ code: "store.operation-conflict" });
    await expect(
      batchIssues(context, { ...unpinned, expectStore: settled - 1 }, { operationId: "batch-pin-added", actor: "project-manager" }),
    ).rejects.toMatchObject({ code: "store.operation-conflict" });
    expect(revision()).toBe(settled);

    const pinned = { ...manifest("occ-pin-removed"), expectStore: revision() };
    await batchIssues(context, pinned, { operationId: "batch-pin-removed", actor: "project-manager" });
    const settledPinned = revision();
    // Removed pin under the same operation id: also a new request.
    await expect(
      batchIssues(
        context,
        { version: 1, operations: pinned.operations },
        { operationId: "batch-pin-removed", actor: "project-manager" },
      ),
    ).rejects.toMatchObject({ code: "store.operation-conflict" });
    expect(revision()).toBe(settledPinned);
  });

  test("$<index> may only reference an earlier add", async () => {
    const first = await seedIssue("occ-ref-a", identity("ref-a"));
    const second = await seedIssue("occ-ref-b", identity("ref-b"));
    const before = revision();
    await expect(
      batchIssues(
        context,
        {
          version: 1,
          operations: [
            { op: "link", id: first.issueId, link: { relation: "related", issueId: second.issueId }, expect: 1 },
            { op: "link", id: "$0", link: { relation: "related", issueId: second.issueId }, expect: 2 },
          ],
        },
        { operationId: "batch-non-add-reference", actor: "project-manager" },
      ),
    ).rejects.toMatchObject({
      code: "issue.scope-refused",
      details: { index: 1, reference: "$0", targetIndex: 0, targetOp: "link" },
    });
    expect(revision()).toBe(before);
  });
});

describe("V18b shared payload schema: malformed optional fields", () => {
  test("one direct batch call reports every malformed field with its index, op and path, and writes nothing", async () => {
    const a = await seedIssue("occ-v18-a", identity("v18-a"));
    const b = await seedIssue("occ-v18-b", identity("v18-b"));
    const c = await seedIssue("occ-v18-c", identity("v18-c"));
    const d = await seedIssue("occ-v18-d", identity("v18-d"));
    const e = await seedIssue("occ-v18-e", identity("v18-e"));
    const before = revision();
    const issuesBefore = issueCount();

    const manifest = {
      version: 1,
      expectStore: before,
      operations: [
        { op: "add", capture: { ...capture(projectA, "occ-v18-new", identity("v18-new")), owner: 42 } },
        { op: "triage", id: a.issueId, triage: { reason: "reclass", owner: {} }, expect: 1 },
        {
          op: "close",
          id: b.issueId,
          disposition: "resolved",
          evidence: { reason: "fixed", references: ["accepted"], alignmentRef: { ref: "x" } },
          expect: 1,
        },
        {
          op: "close",
          id: c.issueId,
          disposition: "resolved",
          evidence: { reason: "fixed", references: ["", " "], alignmentRef: "pm-acceptance" },
          expect: 1,
        },
        {
          op: "close",
          id: d.issueId,
          disposition: "duplicate",
          evidence: { reason: "same", canonicalIssueId: 123 },
          expect: 1,
        },
        {
          op: "occurrence",
          id: e.issueId,
          occurrence: { ...occurrence("occ-v18-evidence", identity("v18-e")), evidence: [1] },
          expect: 1,
        },
        {
          op: "occurrence",
          id: e.issueId,
          occurrence: { ...occurrence("occ-v18-discovered", identity("v18-e")), discoveredAt: 7 },
          expect: 1,
        },
        { op: "move", id: a.issueId, projectId: projectB, reason: "belongs elsewhere", expect: -1 },
      ],
    };

    let failure: unknown;
    try {
      await batchIssues(context, manifest, { operationId: "batch-v18b", actor: "project-manager" });
    } catch (error) {
      failure = error;
    }
    expect(failure).toBeInstanceOf(IssueError);
    expect(failure).not.toBeInstanceOf(TypeError);
    expect(failure).toMatchObject({ code: "issue.invalid-payload" });
    const errors = (failure as IssueError).details.errors as Array<{ index: number | null; op: string | null; path: string; code: string }>;
    expect(errors).toContainEqual(expect.objectContaining({ index: 0, op: "add", path: "operations[0].capture.owner", code: "issue.invalid-payload" }));
    expect(errors).toContainEqual(expect.objectContaining({ index: 1, op: "triage", path: "operations[1].triage.owner", code: "issue.invalid-payload" }));
    // A disposition-rule failure on a field the disposition selects maps to the
    // engine's own refusal code.
    expect(errors).toContainEqual(expect.objectContaining({ index: 2, op: "close", path: "operations[2].evidence.alignmentRef", code: "issue.invalid-payload" }));
    expect(errors).toContainEqual(expect.objectContaining({ index: 3, op: "close", code: "issue.invalid-disposition" }));
    expect(errors.find((entry) => entry.index === 3)?.path).toBe("operations[3].evidence.references");
    expect(errors).toContainEqual(expect.objectContaining({ index: 4, op: "close", path: "operations[4].evidence.canonicalIssueId", code: "issue.invalid-payload" }));
    expect(errors).toContainEqual(expect.objectContaining({ index: 5, op: "occurrence", code: "issue.invalid-payload" }));
    expect(errors.find((entry) => entry.index === 5)?.path).toMatch(/^operations\[5\]\.occurrence\.evidence/);
    expect(errors).toContainEqual(expect.objectContaining({ index: 6, op: "occurrence", path: "operations[6].occurrence.discoveredAt", code: "issue.invalid-payload" }));
    expect(errors).toContainEqual(expect.objectContaining({ index: 7, op: "move", path: "operations[7].expect", code: "issue.invalid-payload" }));

    expect(revision()).toBe(before);
    expect(issueCount()).toBe(issuesBefore);
    expect(storedOperation("batch-v18b")).toBeUndefined();
    for (const issue of [a, b, c, d, e]) {
      const detail = await getIssue(context, issue.issueId);
      expect(detail.revision).toBe(1);
      expect(detail.disposition).toBe("open");
    }
  });

  test("the single-item entries refuse the same fields with the same codes and paths", async () => {
    const issue = await seedIssue("occ-v18-single", identity("v18-single"));
    const canonical = await seedIssue("occ-v18-canonical", identity("v18-canonical"));
    const before = revision();

    const cases: Array<{ label: string; path: string; code: "issue.invalid-payload" | "issue.invalid-disposition"; call: () => Promise<unknown> }> = [
      {
        label: "capture owner",
        path: "owner",
        code: "issue.invalid-payload",
        call: () => captureIssue(context, { ...capture(projectA, "occ-v18-single-new", identity("v18-single-new")), owner: 42 } as unknown as CaptureInput, { actor: "project-manager", operationId: "v18-single-capture" }),
      },
      {
        label: "triage owner",
        path: "owner",
        code: "issue.invalid-payload",
        call: () => triageIssue(context, issue.issueId, { reason: "reclass", owner: {} } as never, { actor: "project-manager", operationId: "v18-single-triage", expectedRevision: 1 }),
      },
      {
        label: "close alignmentRef",
        path: "alignmentRef",
        code: "issue.invalid-payload",
        call: () => closeIssue(context, issue.issueId, "resolved", { reason: "fixed", references: ["accepted"], alignmentRef: { ref: "x" } } as never, { actor: "project-manager", operationId: "v18-single-close", expectedRevision: 1 }),
      },
      {
        label: "close duplicate canonical",
        path: "canonicalIssueId",
        code: "issue.invalid-payload",
        call: () => closeIssue(context, issue.issueId, "duplicate", { reason: "same", canonicalIssueId: 123 } as never, { actor: "project-manager", operationId: "v18-single-dup", expectedRevision: 1 }),
      },
      {
        label: "occurrence evidence",
        path: "evidence",
        code: "issue.invalid-payload",
        call: () => appendOccurrence(context, issue.issueId, { ...occurrence("occ-v18-single-recurrence", identity("v18-single")), evidence: [1] } as never, { actor: "project-manager", operationId: "v18-single-occurrence" }),
      },
      {
        label: "occurrence discoveredAt",
        path: "discoveredAt",
        code: "issue.invalid-payload",
        call: () => appendOccurrence(context, issue.issueId, { ...occurrence("occ-v18-single-time", identity("v18-single")), discoveredAt: 7 } as never, { actor: "project-manager", operationId: "v18-single-time" }),
      },
    ];

    for (const entry of cases) {
      let failure: IssueError | undefined;
      try {
        await entry.call();
      } catch (error) {
        if (error instanceof IssueError) failure = error;
      }
      expect(failure, entry.label).toMatchObject({ code: entry.code });
      expect(failure, entry.label).not.toBeInstanceOf(TypeError);
      const errors = failure?.details.errors as Array<{ path: string }>;
      expect(errors.some((error) => error.path === entry.path || error.path.startsWith(`${entry.path}[`)), entry.label).toBe(true);
    }

    expect(revision()).toBe(before);
    const detail = await getIssue(context, issue.issueId);
    expect(detail.revision).toBe(1);
    expect(detail.disposition).toBe("open");
    expect(detail.occurrences).toHaveLength(1);
    expect(canonical.revision).toBe(1);
  });
});

describe("V18c shared payload schema: link forms, closure conditions, trimming", () => {
  function refusal(call: () => unknown): IssueError {
    try {
      call();
    } catch (error) {
      if (error instanceof IssueError) return error;
      throw error;
    }
    throw new Error("expected a refusal");
  }

  test("IssueLink is a closed two-form union", () => {
    for (const malformed of [{}, { relation: "blocks" }, { kind: "plan" }, { relation: "blocks", issueId: "I-000002", kind: "plan", target: "p" }]) {
      const error = refusal(() => parseIssuePayload("IssueLink", malformed));
      expect(error).toMatchObject({ code: "issue.invalid-payload" });
      const errors = error.details.errors as Array<{ path: string }>;
      expect(errors.length).toBeGreaterThan(0);
    }
    expect(issuePayloadSchema("IssueLink").safeParse({ relation: "blocks", issueId: "I-000002" }).success).toBe(true);
    expect(issuePayloadSchema("IssueLink").safeParse({ kind: "plan", target: "plan-a" }).success).toBe(true);
    // Strict forms: an extra key is not silently stripped.
    expect(issuePayloadSchema("IssueLink").safeParse({ relation: "blocks", issueId: "I-000002", extra: 1 }).success).toBe(false);
  });

  test("batch link is the same union and refuses discriminator-less or mixed forms", async () => {
    const issue = await seedIssue("occ-v18c-link", identity("v18c-link"));
    const target = await seedIssue("occ-v18c-target", identity("v18c-target"));
    for (const [index, link] of [{}, { relation: "blocks" }, { relation: "blocks", issueId: target.issueId, kind: "plan", target: "p" }].entries()) {
      let failure: IssueError | undefined;
      try {
        await batchIssues(
          context,
          { version: 1, operations: [{ op: "link", id: issue.issueId, link, expect: 1 }] },
          { operationId: `batch-v18c-link-${index}`, actor: "project-manager" },
        );
      } catch (error) {
        if (error instanceof IssueError) failure = error;
      }
      expect(failure).toMatchObject({ code: "issue.invalid-payload" });
      const errors = failure?.details.errors as Array<{ index: number | null; path: string }>;
      expect(errors).toContainEqual(expect.objectContaining({ index: 0 }));
      expect(errors.find((entry) => entry.index === 0)?.path).toMatch(/^operations\[0\]\.link/);
    }

    const valid = await batchIssues(
      context,
      { version: 1, operations: [{ op: "link", id: issue.issueId, link: { relation: "blocks", issueId: target.issueId }, expect: 1 }] },
      { operationId: "batch-v18c-link-valid", actor: "project-manager" },
    );
    expect(valid.results[0]).toMatchObject({ op: "link", issueId: issue.issueId, revision: 2 });
  });

  test("closure disposition conditionals map to the engine's refusal codes", () => {
    const cases: Array<{ disposition: "resolved" | "waived" | "duplicate" | "superseded" | "obsolete"; evidence: Record<string, unknown>; code: string }> = [
      { disposition: "resolved", evidence: { reason: "fixed" }, code: "issue.invalid-disposition" },
      { disposition: "resolved", evidence: { reason: "fixed", references: ["ok"] }, code: "issue.invalid-disposition" },
      { disposition: "resolved", evidence: { reason: "fixed", references: [], alignmentRef: "pm" }, code: "issue.invalid-disposition" },
      { disposition: "resolved", evidence: { reason: "fixed", references: ["  "], alignmentRef: "pm" }, code: "issue.invalid-disposition" },
      { disposition: "waived", evidence: { reason: "accepted", alignmentRef: "user" }, code: "issue.invalid-disposition" },
      { disposition: "obsolete", evidence: { reason: "gone" }, code: "issue.invalid-disposition" },
      { disposition: "obsolete", evidence: { reason: "gone", references: ["commit"] , canonicalIssueId: "I-000002" }, code: "issue.invalid-disposition" },
      { disposition: "obsolete", evidence: { reason: "gone", references: ["commit"], canonicalIssueId: null }, code: "issue.invalid-disposition" },
      { disposition: "duplicate", evidence: { reason: "same" }, code: "issue.invalid-disposition" },
      { disposition: "duplicate", evidence: { reason: "same", canonicalIssueId: "  " }, code: "issue.invalid-disposition" },
      { disposition: "superseded", evidence: { reason: "newer", canonicalIssueId: 3 }, code: "issue.invalid-payload" },
    ];
    for (const entry of cases) {
      const error = refusal(() => parseIssuePayload("ClosureEvidence", entry.evidence, entry.disposition));
      expect(error, `${entry.disposition} ${JSON.stringify(entry.evidence)}`).toMatchObject({ code: entry.code });
    }

    expect(parseIssuePayload("ClosureEvidence", { reason: "fixed", references: ["ok"], alignmentRef: "pm" }, "resolved")).toBeDefined();
    // One non-blank reference is enough; the other items stay strings.
    expect(parseIssuePayload("ClosureEvidence", { reason: "fixed", references: ["", "evidence"], alignmentRef: "pm" }, "resolved")).toBeDefined();
    expect(parseIssuePayload("ClosureEvidence", { reason: "gone", references: ["", "commit abc"], }, "obsolete")).toBeDefined();
    for (const disposition of ["resolved", "obsolete"] as const) {
      const evidence = disposition === "resolved"
        ? { reason: "fixed", references: ["", "  "], alignmentRef: "pm" }
        : { reason: "gone", references: ["", "  "] };
      const error = refusal(() => parseIssuePayload("ClosureEvidence", evidence, disposition));
      expect(error, disposition).toMatchObject({ code: "issue.invalid-disposition" });
    }
    expect(parseIssuePayload("ClosureEvidence", { reason: "won't", scope: "release", alignmentRef: "user" }, "waived")).toBeDefined();
    // Optional under the active condition: an empty references array is valid
    // for duplicate/superseded/waived, and a wrong type is refused everywhere.
    expect(parseIssuePayload("ClosureEvidence", { reason: "same", canonicalIssueId: "I-000002", references: [] }, "duplicate")).toBeDefined();
    expect(parseIssuePayload("ClosureEvidence", { reason: "newer", canonicalIssueId: "I-000002", references: [] }, "superseded")).toBeDefined();
    expect(parseIssuePayload("ClosureEvidence", { reason: "won't", scope: "release", alignmentRef: "user", references: [] }, "waived")).toBeDefined();
    const wrongType = [
      { disposition: "resolved", evidence: { reason: "r", references: "x", alignmentRef: "a" } },
      { disposition: "waived", evidence: { reason: "r", references: "x", scope: "s", alignmentRef: "a" } },
      { disposition: "duplicate", evidence: { reason: "r", references: "x", canonicalIssueId: "I-000002" } },
      { disposition: "superseded", evidence: { reason: "r", references: "x", canonicalIssueId: "I-000002" } },
      { disposition: "obsolete", evidence: { reason: "r", references: "x" } },
    ] as const;
    for (const entry of wrongType) {
      const error = refusal(() => parseIssuePayload("ClosureEvidence", entry.evidence, entry.disposition));
      expect(error, entry.disposition).toMatchObject({ code: "issue.invalid-payload" });
    }
  });

  test("link ids are trimmed before lookup, hash and replay", async () => {
    const issue = await seedIssue("occ-v18c-trim", identity("v18c-trim"));
    const target = await seedIssue("occ-v18c-trim-target", identity("v18c-trim-target"));
    const padded = `  ${target.issueId}  `;
    const first = await linkIssue(context, issue.issueId, { relation: "blocks", issueId: padded }, { actor: "project-manager", operationId: "v18c-trim-link", expectedRevision: 1 });
    expect(first).toMatchObject({ issueId: issue.issueId, revision: 2 });
    expect(db.prepare("select to_issue from relations where from_issue = ?").all(issue.issueId)).toEqual([{ to_issue: target.issueId }]);
    // Same operation id, unpadded id: the parsed request is identical, so replay.
    const replay = await linkIssue(context, issue.issueId, { relation: "blocks", issueId: target.issueId }, { actor: "project-manager", operationId: "v18c-trim-link", expectedRevision: 1 });
    expect(replay).toEqual(first);

    const batchFirst = await batchIssues(
      context,
      { version: 1, operations: [{ op: "link", id: issue.issueId, link: { kind: "plan", target: "  plan-v18c  " }, expect: 2 }] },
      { operationId: "v18c-trim-batch", actor: "project-manager" },
    );
    expect(db.prepare("select target from provenance where issue_id = ? and kind = 'plan'").all(issue.issueId)).toEqual([{ target: "plan-v18c" }]);
    const batchReplay = await batchIssues(
      context,
      { version: 1, operations: [{ op: "link", id: issue.issueId, link: { kind: "plan", target: "plan-v18c" }, expect: 2 }] },
      { operationId: "v18c-trim-batch", actor: "project-manager" },
    );
    expect(batchReplay).toEqual({ ...batchFirst, replayed: true });
  });

  test("the manifest refuses an unknown op and additional properties", async () => {
    const issue = await seedIssue("occ-v18c-strict", identity("v18c-strict"));
    await expect(
      batchIssues(context, { version: 1, operations: [{ op: "delete", id: issue.issueId }] }, { operationId: "v18c-unknown-op", actor: "project-manager" }),
    ).rejects.toMatchObject({
      code: "issue.invalid-payload",
      details: { errors: [expect.objectContaining({ index: 0, op: "delete", path: "operations[0].op", code: "issue.invalid-payload" })] },
    });
    await expect(
      batchIssues(
        context,
        {
          version: 1,
          operations: [
            { op: "close", id: issue.issueId, disposition: "duplicate", evidence: { reason: "same", canonicalIssueId: "I-000002" }, expect: 1, extra: true },
          ],
        },
        { operationId: "v18c-additional", actor: "project-manager" },
      ),
    ).rejects.toMatchObject({
      code: "issue.invalid-payload",
      details: { errors: [expect.objectContaining({ index: 0, op: "close", code: "issue.invalid-payload" })] },
    });
  });

  test("a valid manifest is admitted and executes", async () => {
    const issue = await seedIssue("occ-v18c-valid", identity("v18c-valid"));
    const target = await seedIssue("occ-v18c-valid-target", identity("v18c-valid-target"));
    const manifest = {
      version: 1,
      operations: [
        { op: "add", capture: capture(projectA, "occ-v18c-valid-new", identity("v18c-valid-new")) },
        { op: "link", id: "$0", link: { relation: "related", issueId: target.issueId }, expect: 1 },
        { op: "close", id: issue.issueId, disposition: "duplicate", evidence: { reason: "same", canonicalIssueId: target.issueId, references: [] }, expect: 1 },
      ],
    };
    expect(ISSUE_BATCH_SCHEMA.safeParse(manifest).success).toBe(true);
    const receipt = await batchIssues(context, manifest, { operationId: "v18c-valid", actor: "project-manager" });
    expect(receipt.results.map((result) => result.op)).toEqual(["add", "link", "close"]);
    expect((await getIssue(context, issue.issueId)).disposition).toBe("duplicate");
  });
});
