import { afterAll, beforeAll, describe, expect, spyOn, test } from "bun:test";
import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import * as nodeOs from "node:os";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { resolveCollaborationLocation } from "./collaboration-identity.js";
import { derivedOperationUuid } from "./composite-identity.js";
import { initializeStore, MIGRATIONS, type StoreContext, type StoreDb } from "./store-db.js";
import { ensureCollaborationAuthority } from "./store-activation.js";
import { batchIssues, ISSUE_BATCH_LIMIT, type IssueBatchReceipt } from "./issue-batch.js";
import { captureIssue, getIssue, type CaptureInput, type OccurrenceInput } from "./issue.js";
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
    ).rejects.toMatchObject({ code: "issue.scope-refused", details: { index: 0, op: "move", field: "expectStore" } });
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
            evidence: { reason: "same subject", references: [], canonicalIssueId: canonical.issueId },
            expect: 1,
          },
          {
            op: "close",
            id: superseded.issueId,
            disposition: "superseded",
            evidence: { reason: "replaced", references: [], canonicalIssueId: canonical.issueId },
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
    ).rejects.toMatchObject({ code: "issue.invalid-disposition", details: { index: 0, op: "close", issueId: issue.issueId } });
    expect((await getIssue(context, issue.issueId)).disposition).toBe("open");

    await expect(
      batchIssues(
        context,
        { version: 1, operations: [{ op: "delete", id: issue.issueId }] },
        { operationId: "batch-delete-alias", actor: "project-manager" },
      ),
    ).rejects.toMatchObject({ code: "issue.scope-refused", details: { index: 0, field: "op" } });
    expect((await getIssue(context, issue.issueId)).disposition).toBe("open");
  });

  test("the manifest is bounded, versioned and its op vocabulary is closed", async () => {
    const operation = { op: "add", capture: capture(projectA, "occ-bounds", identity("bounds")) };
    await expect(
      batchIssues(context, { version: 1, operations: [] }, { operationId: "batch-empty", actor: "project-manager" }),
    ).rejects.toMatchObject({ code: "issue.scope-refused", details: { field: "operations" } });
    await expect(
      batchIssues(context, { version: 2, operations: [operation] }, { operationId: "batch-version", actor: "project-manager" }),
    ).rejects.toMatchObject({ code: "issue.scope-refused", details: { field: "version" } });
    await expect(
      batchIssues(
        context,
        { version: 1, operations: Array.from({ length: ISSUE_BATCH_LIMIT + 1 }, () => operation) },
        { operationId: "batch-too-large", actor: "project-manager" },
      ),
    ).rejects.toMatchObject({ code: "issue.scope-refused", details: { field: "operations", limit: ISSUE_BATCH_LIMIT } });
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
      ).rejects.toMatchObject({ code: "issue.scope-refused", details: { index: 0, op: entry.op } });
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
