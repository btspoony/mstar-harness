import { afterAll, beforeAll, describe, expect, spyOn, test } from "bun:test";
import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import * as nodeOs from "node:os";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { resolveCollaborationLocation } from "../src/kernel/collaboration-identity.js";
import { derivedOperationUuid } from "../src/kernel/composite-identity.js";
import { recordIssueMove } from "../src/application/cross-authority-move.js";
import { initializeStore, MIGRATIONS, StoreError, type StoreContext, type StoreDb } from "../src/kernel/store-db.js";
import { ensureCollaborationAuthority } from "../src/application/store-activation.js";
import { batchIssues } from "../src/application/issue-batch.js";
import type { IssueBatchReceipt } from "../src/domains/issue/issue-batch.js";
import { ISSUE_BATCH_LIMIT, ISSUE_BATCH_OPS, ISSUE_BATCH_SCHEMA, issuePayloadSchema, parseIssuePayload } from "../src/domains/issue/issue-payload-schema.js";
import { IssueError, appendOccurrence, captureIssue, closeIssue, getIssue, linkIssue, triageIssue, addMilestone, type CaptureInput, type OccurrenceInput } from "../src/application/issue-use-cases.js";

const root = mkdtempSync(join(tmpdir(), "issue-batch-"));
const context: StoreContext = { harnessDir: join(root, ".mstar") };
let db: StoreDb;
let milestoneId = "";
let homeSpy: { mockRestore(): void } | undefined;

const identity = (seed: string) => ({ sourceIdentity: `review/${seed}`, rootCauseKey: `root-${seed}`, acceptanceKey: `accept-${seed}` });

function capture(occurrenceKey: string, keys = identity("batch")): CaptureInput {
  return {
    title: "Finding", kind: "bug", severity: "high", impact: "impact", acceptance: "acceptance",
    ...keys, occurrenceKey, sourceKind: "test", location: "src/example.ts",
    observedBehavior: "fails", evidence: ["repro"], discoveredAt: "2026-12-02T00:00:00Z",
  };
}

function occurrence(occurrenceKey: string, keys = identity("batch")): OccurrenceInput {
  return { ...keys, occurrenceKey, sourceKind: "test", location: "src/example.ts", observedBehavior: "again", evidence: ["repro"], discoveredAt: "2026-12-02T00:00:01Z" };
}

function revision(): number {
  const lane = new DatabaseSync(resolveCollaborationLocation(context).dbPath);
  try {
    return (lane.prepare("select revision from collaboration_meta where id = 1").get() as { revision: number }).revision;
  } finally {
    lane.close();
  }
}

const issueCount = (): number => (db.prepare("select count(*) as n from issues").get() as { n: number }).n;
const nextIssueNumber = (): number => (db.prepare("select next_value from issue_counter where id = 1").get() as { next_value: number }).next_value;
const occurrenceCount = (issueId: string): number => (db.prepare("select count(*) as n from occurrences where issue_id = ?").get(issueId) as { n: number }).n;
const storedOperation = (operationId: string) =>
  db.prepare("select request_hash, result_json from collaboration_operations where key_space = 'standalone' and operation_id = ?").get(operationId) as { request_hash: string; result_json: string } | undefined;
const seedIssue = (occurrenceKey: string, keys = identity("batch")) => captureIssue(context, capture(occurrenceKey, keys), { actor: "pm", operationId: `seed-${occurrenceKey}` });
const runBatch = (manifest: unknown, operationId: string) => batchIssues(context, manifest, { operationId, actor: "pm" });

async function refusalOf(work: () => Promise<unknown>): Promise<IssueError> {
  try {
    await work();
  } catch (error) {
    if (error instanceof IssueError) return error;
    throw error;
  }
  throw new Error("expected IssueError");
}

function syncRefusal(call: () => unknown): IssueError {
  try {
    call();
  } catch (error) {
    if (error instanceof IssueError) return error;
    throw error;
  }
  throw new Error("expected IssueError");
}

type BatchErrorEntry = { index: number | null; op: string | null; path: string; code: string };
const batchErrorsOf = async (manifest: unknown, opId: string): Promise<BatchErrorEntry[]> => {
  const failure = await refusalOf(() => runBatch(manifest, opId));
  expect(failure).not.toBeInstanceOf(TypeError);
  expect(failure).toMatchObject({ code: "issue.invalid-payload" });
  return failure.details.errors as BatchErrorEntry[];
};

beforeAll(async () => {
  const home = join(root, "user-home");
  mkdirSync(home, { recursive: true });
  homeSpy = spyOn(nodeOs, "homedir").mockImplementation(() => home);
  execFileSync("git", ["init", "-q", "-b", "main"], { cwd: root });
  execFileSync("git", ["-c", "user.email=t@t", "-c", "user.name=t", "commit", "-q", "--allow-empty", "-m", "init"], { cwd: root });
  writeFileSync(join(root, ".mstarc"), `[collaboration]\nmode=local\nrepo_id=fixture-${root.toLowerCase().replace(/[^a-z0-9._-]+/g, "-").slice(-110)}\n`);
  mkdirSync(context.harnessDir, { recursive: true });
  const store = await initializeStore(context);
  expect((store.db.prepare("select max(version) as version from schema_version").get() as { version: number }).version).toBe(MIGRATIONS.length);
  store.close();
  await ensureCollaborationAuthority(context);
  db = new DatabaseSync(resolveCollaborationLocation(context).dbPath) as unknown as StoreDb;
  milestoneId = (await addMilestone(context, { name: "Milestone A", effortSessions: null, ordinal: 0 }, { operationId: "milestone-a", expectedStoreRevision: revision() })).milestoneId;
});

afterAll(() => {
  db.close();
  homeSpy?.mockRestore();
  rmSync(root, { recursive: true, force: true });
});

describe("local issue batch", () => {
  test("one manifest applies all seven composable operations in one transaction", async () => {
    const existing = await seedIssue("occ-eight-existing", identity("eight"));
    const entry = revision();
    const receipt = await runBatch({
      version: 1, expectStore: entry,
      operations: [
        { op: "add", capture: capture("occ-eight-new", identity("eight-new")) },
        { op: "link", id: "$0", link: { relation: "blocks", issueId: existing.issueId }, expect: 1 },
        { op: "assign-milestone", id: "$0", milestoneId, reason: "planned", expect: 2 },
        { op: "triage", id: "$0", triage: { reason: "severity corrected", severity: "critical" }, expect: 3 },
        { op: "occurrence", id: existing.issueId, occurrence: occurrence("occ-eight-recurrence", identity("eight")), expect: 1 },
        { op: "close", id: existing.issueId, disposition: "obsolete", evidence: { reason: "the subject was removed", references: ["commit:abc123 removed src/example.ts"] }, expect: 2 },
        { op: "reopen", id: existing.issueId, reason: "the subject returned", expect: 3 },
      ],
    }, "batch-eight");

    expect(receipt).toMatchObject({ operationId: "batch-eight", actor: "pm", replayed: false, storeRevision: entry + 1 });
    expect(receipt.results.map((r) => [r.index, r.op, r.revision])).toEqual([[0, "add", 1], [1, "link", 2], [2, "assign-milestone", 3], [3, "triage", 4], [4, "occurrence", 2], [5, "close", 3], [6, "reopen", 4]]);
    expect(revision()).toBe(entry + 1);
    expect(receipt.results.every((r) => r.storeRevision === entry + 1)).toBe(true);

    const created = receipt.results[0]!.issueId;
    expect(await getIssue(context, created)).toMatchObject({ disposition: "open", milestoneId, severity: "critical" });
    expect(db.prepare("select relation, to_issue from relations where from_issue = ?").all(created)).toEqual([{ relation: "blocks", to_issue: existing.issueId }]);
    const closed = await getIssue(context, existing.issueId);
    expect(closed.disposition).toBe("open");
    expect(closed.occurrences).toHaveLength(2);
    expect(closed.transitions.map((t) => `${t.fromDisposition}->${t.toDisposition}`)).toEqual(["open->obsolete", "obsolete->open"]);

    const record = storedOperation("batch-eight");
    expect(record).toBeDefined();
    expect((JSON.parse(record!.result_json) as IssueBatchReceipt).results).toHaveLength(7);
    for (let i = 0; i < 7; i += 1) expect(storedOperation(derivedOperationUuid(`issue-batch:batch-eight:${i}`))).toBeDefined();
  });

  test("any item's refusal rolls back every item and the batch receipt", async () => {
    const before = revision();
    const issuesBefore = issueCount();
    const notesBefore = nextIssueNumber();
    await expect(runBatch({
      version: 1,
      operations: [
        { op: "add", capture: capture("occ-rollback", identity("rollback")) },
        { op: "close", id: "I-999999", disposition: "obsolete", evidence: { reason: "the subject was removed", references: ["commit:abc123"] }, expect: 1 },
      ],
    }, "batch-rollback")).rejects.toMatchObject({ code: "issue.not-found", details: { index: 1, op: "close", issueId: "I-999999" } });
    expect([revision(), issueCount(), nextIssueNumber()]).toEqual([before, issuesBefore, notesBefore]);
    expect(storedOperation("batch-rollback")).toBeUndefined();
    expect(storedOperation(derivedOperationUuid("issue-batch:batch-rollback:0"))).toBeUndefined();
  });

  test("a move-frozen record refuses as the coded move refusal, preserving phase and failing item details", async () => {
    for (const [phaseIndex, phase] of (["staged", "switched"] as const).entries()) {
      const issue = await seedIssue(`occ-move-frozen-${phase}`, identity(`move-frozen-${phase}`));
      const before = revision();
      const issuesBefore = issueCount();
      const move = recordIssueMove(db, {
        operationId: `batch-move-freeze-${phase}`, role: "source", route: "local-remote", requestHash: `request-hash-${phase}`,
        issueRef: `mstar:issue:33333333-3333-4333-8333-33333333333${phaseIndex}`, sourceIssueId: issue.issueId, destinationIssueId: null,
        sourceAuthority: "github.com/acme/source", destinationAuthority: "github.com/acme/destination",
        actor: "pm", reason: "fixture", phase, payloadJson: "{}", payloadDigest: "digest", stagedCounts: "{}",
        sourceStoreId: "store-one", sourceEpoch: 1, removedSyncRows: 0,
      });
      try {
        const failure = (await runBatch({
          version: 1,
          operations: [
            { op: "add", capture: capture(`occ-move-frozen-member-${phase}`, identity(`move-frozen-member-${phase}`)) },
            { op: "triage", id: issue.issueId, triage: { reason: "frozen record" }, expect: 1 },
          ],
        }, `batch-move-frozen-${phase}`).catch((error: unknown) => error)) as StoreError;
        expect(failure).toBeInstanceOf(StoreError);
        expect(failure).toMatchObject({
          code: "collaboration.operation-partial",
          details: { cause: "issue.move-in-progress", index: 1, op: "triage", issueId: issue.issueId, blocking_moves: [expect.objectContaining({ operation_id: move.operationId, source_issue_id: issue.issueId, phase })] },
        });
        expect(String(failure.details?.recovery)).toContain("Reissue the move to finish it");
      } finally {
        db.prepare("delete from issue_moves where operation_id = ?").run(move.operationId);
      }
      expect([revision(), issueCount()]).toEqual([before, issuesBefore]);
      expect(storedOperation(`batch-move-frozen-${phase}`)).toBeUndefined();
      expect(storedOperation(derivedOperationUuid(`issue-batch:batch-move-frozen-${phase}:0`))).toBeUndefined();
    }
  });

  test("a replay answers the recorded receipt and a changed manifest conflicts", async () => {
    const manifest = { version: 1, operations: [{ op: "add", capture: capture("occ-replay", identity("replay")) }] };
    const first = await runBatch(manifest, "batch-replay");
    const settled = revision();
    expect(await runBatch(manifest, "batch-replay")).toEqual({ ...first, replayed: true });
    expect(revision()).toBe(settled);
    await expect(runBatch({ version: 1, operations: [{ op: "add", capture: capture("occ-replay", identity("replay-changed")) }] }, "batch-replay")).rejects.toMatchObject({ code: "store.operation-conflict" });
    expect(revision()).toBe(settled);
  });

  test("the store pin refuses a stale expectStore and store-pinned items demand it", async () => {
    const issue = await seedIssue("occ-store-pin", identity("store-pin"));
    const before = revision();
    await expect(runBatch({ version: 1, expectStore: before - 1, operations: [{ op: "triage", id: issue.issueId, triage: { reason: "stale view" }, expect: 1 }] }, "batch-stale-store")).rejects.toMatchObject({
      code: "store.revision-conflict",
      details: { expectStore: before - 1, storeRevision: before, recovery: expect.stringContaining("mstar issue list") },
    });
    expect(await batchErrorsOf({ version: 1, operations: [{ op: "assign-milestone", id: issue.issueId, milestoneId, reason: "unpinned", expect: 1 }] }, "batch-unpinned-store")).toContainEqual(expect.objectContaining({ index: null, op: null, path: "expectStore" }));
    expect(revision()).toBe(before);
  });

  test("$<index> and portable references resolve, and a bad reference names its index", async () => {
    const issue = await seedIssue("occ-reference", identity("reference"));
    const portable = (db.prepare("select issue_ref from issues where id = ?").get(issue.issueId) as { issue_ref: string }).issue_ref;
    expect(portable).toMatch(/^mstar:issue:/);
    const receipt = await runBatch({ version: 1, operations: [{ op: "triage", id: portable, triage: { reason: "by portable reference" }, expect: 1 }] }, "batch-portable-reference");
    expect(receipt.results[0]).toMatchObject({ index: 0, op: "triage", issueId: issue.issueId, revision: 2 });
    await expect(runBatch({ version: 1, operations: [{ op: "link", id: "$1", link: { relation: "related", issueId: issue.issueId }, expect: 2 }] }, "batch-forward-reference")).rejects.toMatchObject({ code: "issue.not-found", details: { index: 0, reference: "$1" } });
  });

  test("close carries every terminal disposition in one transaction", async () => {
    const canonical = await seedIssue("occ-disposition-canonical", identity("canonical"));
    const targets = await Promise.all(([
      ["resolved", { reason: "fixed", references: ["accepted"], alignmentRef: "pm-acceptance" }],
      ["waived", { reason: "risk accepted", scope: "release-1", alignmentRef: "user-alignment" }],
      ["duplicate", { reason: "same subject", canonicalIssueId: canonical.issueId }],
      ["superseded", { reason: "replaced", canonicalIssueId: canonical.issueId }],
      ["obsolete", { reason: "subject removed", references: ["commit:abc123 removed src/example.ts"] }],
    ] as const).map(async ([disposition, evidence]) => ({ disposition, evidence, issue: await seedIssue(`occ-disposition-${disposition}`, identity(disposition === "obsolete" ? "obsolete-disposition" : disposition)) })));
    const entry = revision();
    const receipt = await runBatch({
      version: 1,
      operations: targets.map(({ issue, disposition, evidence }) => ({ op: "close", id: issue.issueId, disposition, evidence, expect: 1 })),
    }, "batch-dispositions");
    expect(receipt.storeRevision).toBe(entry + 1);
    expect(receipt.results.map((r) => r.op)).toEqual(["close", "close", "close", "close", "close"]);
    for (const { issue, disposition } of targets) expect((await getIssue(context, issue.issueId)).disposition).toBe(disposition);
    const dupIssue = targets.find((t) => t.disposition === "duplicate")!.issue;
    expect(db.prepare("select relation, to_issue from relations where from_issue = ?").all(dupIssue.issueId)).toEqual([{ relation: "duplicate-of", to_issue: canonical.issueId }]);
  });

  test("obsolete needs removal evidence, stays reopenable, and delete/move are not ops", async () => {
    const issue = await seedIssue("occ-obsolete", identity("obsolete"));
    const obsoleteRefusal = await refusalOf(() => runBatch({
      version: 1,
      operations: [{ op: "close", id: issue.issueId, disposition: "obsolete", evidence: { reason: "subject removed", references: [] }, expect: 1 }],
    }, "batch-obsolete-no-evidence"));
    expect(obsoleteRefusal).toMatchObject({ code: "issue.invalid-disposition" });
    expect(obsoleteRefusal.details.errors).toContainEqual(expect.objectContaining({ index: 0, op: "close", path: "operations[0].evidence.references" }));

    for (const [opId, op, extra] of [
      ["batch-delete-alias", "delete", {}],
      ["batch-move-retired", "move", { reason: "retired op" }],
    ] as const) {
      expect(await batchErrorsOf({ version: 1, operations: [{ op, id: issue.issueId, ...extra }] }, opId)).toContainEqual(expect.objectContaining({ index: 0, op, path: "operations[0].op" }));
    }
    expect(ISSUE_BATCH_OPS).toEqual(["add", "occurrence", "triage", "close", "reopen", "link", "assign-milestone"]);
    expect((await getIssue(context, issue.issueId)).disposition).toBe("open");
  });

  test("the manifest is bounded, versioned and its op vocabulary is closed", async () => {
    const operation = { op: "add", capture: capture("occ-bounds", identity("bounds")) };
    for (const [opId, manifest, path] of [
      ["batch-empty", { version: 1, operations: [] }, "operations"],
      ["batch-version", { version: 2, operations: [operation] }, "version"],
      ["batch-too-large", { version: 1, operations: Array.from({ length: ISSUE_BATCH_LIMIT + 1 }, () => operation) }, "operations"],
    ] as const) {
      expect(await batchErrorsOf(manifest, opId)).toContainEqual(expect.objectContaining({ index: null, op: null, path }));
    }
  });

  test("an occurrence expect is a real revision guard inside the batch", async () => {
    const issue = await seedIssue("occ-guarded", identity("guarded"));
    const before = revision();
    const issuesBefore = issueCount();
    await expect(runBatch({
      version: 1,
      operations: [
        { op: "add", capture: capture("occ-guarded-new", identity("guarded-new")) },
        { op: "occurrence", id: issue.issueId, occurrence: occurrence("occ-guarded-recurrence", identity("guarded")), expect: 2 },
      ],
    }, "batch-stale-occurrence")).rejects.toMatchObject({ code: "issue.revision-conflict", details: { index: 1, op: "occurrence", issueId: issue.issueId } });
    expect([revision(), issueCount(), occurrenceCount(issue.issueId)]).toEqual([before, issuesBefore, 1]);
    const receipt = await runBatch({ version: 1, operations: [{ op: "occurrence", id: issue.issueId, occurrence: occurrence("occ-guarded-recurrence", identity("guarded")), expect: 1 }] }, "batch-fresh-occurrence");
    expect(receipt.results[0]).toMatchObject({ index: 0, op: "occurrence", issueId: issue.issueId, revision: 2 });
    expect(occurrenceCount(issue.issueId)).toBe(2);
  });

  test("the engine validates nested payloads like the single-item routes", async () => {
    const issue = await seedIssue("occ-payload", identity("payload"));
    const other = await seedIssue("occ-payload-other", identity("payload-other"));
    const before = revision();
    for (const [index, [op, operation]] of ([
      ["add", { op: "add", capture: { ...capture("occ-bad-kind", identity("bad-kind")), kind: "bogus" } }],
      ["link", { op: "link", id: issue.issueId, link: { relation: "frobnicates", issueId: other.issueId }, expect: 1 }],
      ["triage", { op: "triage", id: issue.issueId, triage: { reason: "bad severity", severity: "blocker" }, expect: 1 }],
    ] as const).entries()) {
      expect(await batchErrorsOf({ version: 1, operations: [operation] }, `batch-payload-${index}`)).toContainEqual(expect.objectContaining({ index: 0, op }));
    }
    expect(revision()).toBe(before);
    expect((await getIssue(context, issue.issueId)).revision).toBe(1);
  });

  test("the store pin is part of the replay identity", async () => {
    const manifest = (key: string) => ({ version: 1, operations: [{ op: "add", capture: capture(key, identity(`pin-${key}`)) }] });
    const unpinned = manifest("occ-pin-added");
    await runBatch(unpinned, "batch-pin-added");
    const settled = revision();
    await expect(runBatch({ ...unpinned, expectStore: settled }, "batch-pin-added")).rejects.toMatchObject({ code: "store.operation-conflict" });
    await expect(runBatch({ ...unpinned, expectStore: settled - 1 }, "batch-pin-added")).rejects.toMatchObject({ code: "store.operation-conflict" });
    expect(revision()).toBe(settled);

    const pinned = { ...manifest("occ-pin-removed"), expectStore: revision() };
    await runBatch(pinned, "batch-pin-removed");
    const settledPinned = revision();
    await expect(runBatch({ version: 1, operations: pinned.operations }, "batch-pin-removed")).rejects.toMatchObject({ code: "store.operation-conflict" });
    expect(revision()).toBe(settledPinned);
  });

  test("$<index> may only reference an earlier add", async () => {
    const first = await seedIssue("occ-ref-a", identity("ref-a"));
    const second = await seedIssue("occ-ref-b", identity("ref-b"));
    const before = revision();
    await expect(runBatch({
      version: 1,
      operations: [
        { op: "link", id: first.issueId, link: { relation: "related", issueId: second.issueId }, expect: 1 },
        { op: "link", id: "$0", link: { relation: "related", issueId: second.issueId }, expect: 2 },
      ],
    }, "batch-non-add-reference")).rejects.toMatchObject({ code: "issue.scope-refused", details: { index: 1, reference: "$0", targetIndex: 0, targetOp: "link" } });
    expect(revision()).toBe(before);
  });
});

describe("V18b shared payload schema: malformed optional fields", () => {
  test("one direct batch call reports every malformed field with its index, op and path, and writes nothing", async () => {
    const [a, b, c, d, e] = await Promise.all(["a", "b", "c", "d", "e"].map((k) => seedIssue(`occ-v18-${k}`, identity(`v18-${k}`))));
    const before = revision();
    const issuesBefore = issueCount();
    const errors = await batchErrorsOf({
      version: 1, expectStore: before,
      operations: [
        { op: "add", capture: { ...capture("occ-v18-new", identity("v18-new")), owner: 42 } },
        { op: "triage", id: a!.issueId, triage: { reason: "reclass", owner: {} }, expect: 1 },
        { op: "close", id: b!.issueId, disposition: "resolved", evidence: { reason: "fixed", references: ["accepted"], alignmentRef: { ref: "x" } }, expect: 1 },
        { op: "close", id: c!.issueId, disposition: "resolved", evidence: { reason: "fixed", references: ["", " "], alignmentRef: "pm-acceptance" }, expect: 1 },
        { op: "close", id: d!.issueId, disposition: "duplicate", evidence: { reason: "same", canonicalIssueId: 123 }, expect: 1 },
        { op: "occurrence", id: e!.issueId, occurrence: { ...occurrence("occ-v18-evidence", identity("v18-e")), evidence: [1] }, expect: 1 },
        { op: "occurrence", id: e!.issueId, occurrence: { ...occurrence("occ-v18-discovered", identity("v18-e")), discoveredAt: 7 }, expect: 1 },
      ],
    }, "batch-v18b");
    expect(errors).toContainEqual(expect.objectContaining({ index: 0, op: "add", path: "operations[0].capture.owner", code: "issue.invalid-payload" }));
    expect(errors).toContainEqual(expect.objectContaining({ index: 1, op: "triage", path: "operations[1].triage.owner", code: "issue.invalid-payload" }));
    expect(errors).toContainEqual(expect.objectContaining({ index: 2, op: "close", path: "operations[2].evidence.alignmentRef", code: "issue.invalid-payload" }));
    expect(errors).toContainEqual(expect.objectContaining({ index: 3, op: "close", path: "operations[3].evidence.references", code: "issue.invalid-disposition" }));
    expect(errors).toContainEqual(expect.objectContaining({ index: 4, op: "close", path: "operations[4].evidence.canonicalIssueId", code: "issue.invalid-payload" }));
    expect(errors).toContainEqual(expect.objectContaining({ index: 5, op: "occurrence", code: "issue.invalid-payload" }));
    expect(errors.find((entry) => entry.index === 5)?.path).toMatch(/^operations\[5\]\.occurrence\.evidence/);
    expect(errors).toContainEqual(expect.objectContaining({ index: 6, op: "occurrence", path: "operations[6].occurrence.discoveredAt", code: "issue.invalid-payload" }));

    expect([revision(), issueCount()]).toEqual([before, issuesBefore]);
    expect(storedOperation("batch-v18b")).toBeUndefined();
    for (const issue of [a!, b!, c!, d!, e!]) expect(await getIssue(context, issue.issueId)).toMatchObject({ revision: 1, disposition: "open" });
  });

  test("the single-item entries refuse the same fields with the same codes and paths", async () => {
    const issue = await seedIssue("occ-v18-single", identity("v18-single"));
    const canonical = await seedIssue("occ-v18-canonical", identity("v18-canonical"));
    const before = revision();
    for (const [label, path, call] of [
      ["capture owner", "owner", () => captureIssue(context, { ...capture("occ-v18-single-new", identity("v18-single-new")), owner: 42 } as unknown as CaptureInput, { actor: "pm", operationId: "v18-single-capture" })],
      ["triage owner", "owner", () => triageIssue(context, issue.issueId, { reason: "reclass", owner: {} } as never, { actor: "pm", operationId: "v18-single-triage", expectedRevision: 1 })],
      ["close alignmentRef", "alignmentRef", () => closeIssue(context, issue.issueId, "resolved", { reason: "fixed", references: ["accepted"], alignmentRef: { ref: "x" } } as never, { actor: "pm", operationId: "v18-single-close", expectedRevision: 1 })],
      ["close duplicate canonical", "canonicalIssueId", () => closeIssue(context, issue.issueId, "duplicate", { reason: "same", canonicalIssueId: 123 } as never, { actor: "pm", operationId: "v18-single-dup", expectedRevision: 1 })],
      ["occurrence evidence", "evidence", () => appendOccurrence(context, issue.issueId, { ...occurrence("occ-v18-single-recurrence", identity("v18-single")), evidence: [1] } as never, { actor: "pm", operationId: "v18-single-occurrence" })],
      ["occurrence discoveredAt", "discoveredAt", () => appendOccurrence(context, issue.issueId, { ...occurrence("occ-v18-single-time", identity("v18-single")), discoveredAt: 7 } as never, { actor: "pm", operationId: "v18-single-time" })],
    ] as const) {
      const failure = await refusalOf(call);
      expect(failure, label).toMatchObject({ code: "issue.invalid-payload" });
      expect(failure, label).not.toBeInstanceOf(TypeError);
      expect((failure.details.errors as Array<{ path: string }>).some((e) => e.path === path || e.path.startsWith(`${path}[`)), label).toBe(true);
    }
    expect(revision()).toBe(before);
    const detail = await getIssue(context, issue.issueId);
    expect(detail).toMatchObject({ revision: 1, disposition: "open" });
    expect(detail.occurrences).toHaveLength(1);
    expect(canonical.revision).toBe(1);
  });
});

describe("V18c shared payload schema: link forms, closure conditions, trimming", () => {
  test("IssueLink is a closed two-form union", () => {
    for (const malformed of [{}, { relation: "blocks" }, { kind: "plan" }, { relation: "blocks", issueId: "I-000002", kind: "plan", target: "p" }]) {
      const error = syncRefusal(() => parseIssuePayload("IssueLink", malformed));
      expect(error).toMatchObject({ code: "issue.invalid-payload" });
      expect((error.details.errors as Array<{ path: string }>).length).toBeGreaterThan(0);
    }
    expect(issuePayloadSchema("IssueLink").safeParse({ relation: "blocks", issueId: "I-000002" }).success).toBe(true);
    expect(issuePayloadSchema("IssueLink").safeParse({ kind: "plan", target: "plan-a" }).success).toBe(true);
    expect(issuePayloadSchema("IssueLink").safeParse({ relation: "blocks", issueId: "I-000002", extra: 1 }).success).toBe(false);
  });

  test("batch link is the same union and refuses discriminator-less or mixed forms", async () => {
    const issue = await seedIssue("occ-v18c-link", identity("v18c-link"));
    const target = await seedIssue("occ-v18c-target", identity("v18c-target"));
    for (const [index, link] of [{}, { relation: "blocks" }, { relation: "blocks", issueId: target.issueId, kind: "plan", target: "p" }].entries()) {
      const errors = await batchErrorsOf({ version: 1, operations: [{ op: "link", id: issue.issueId, link, expect: 1 }] }, `batch-v18c-link-${index}`);
      expect(errors.find((entry) => entry.index === 0)?.path).toMatch(/^operations\[0\]\.link/);
    }
    expect((await runBatch({ version: 1, operations: [{ op: "link", id: issue.issueId, link: { relation: "blocks", issueId: target.issueId }, expect: 1 }] }, "batch-v18c-link-valid")).results[0]).toMatchObject({ op: "link", issueId: issue.issueId, revision: 2 });
  });

  test("closure disposition conditionals map to the engine's refusal codes", () => {
    for (const [disposition, evidence, code] of [
      ["resolved", { reason: "fixed" }, "issue.invalid-disposition"],
      ["resolved", { reason: "fixed", references: ["ok"] }, "issue.invalid-disposition"],
      ["resolved", { reason: "fixed", references: [], alignmentRef: "pm" }, "issue.invalid-disposition"],
      ["resolved", { reason: "fixed", references: ["  "], alignmentRef: "pm" }, "issue.invalid-disposition"],
      ["resolved", { reason: "fixed", references: ["", "  "], alignmentRef: "pm" }, "issue.invalid-disposition"],
      ["waived", { reason: "accepted", alignmentRef: "user" }, "issue.invalid-disposition"],
      ["obsolete", { reason: "gone" }, "issue.invalid-disposition"],
      ["obsolete", { reason: "gone", references: ["", "  "] }, "issue.invalid-disposition"],
      ["obsolete", { reason: "gone", references: ["commit"], canonicalIssueId: "I-000002" }, "issue.invalid-disposition"],
      ["obsolete", { reason: "gone", references: ["commit"], canonicalIssueId: null }, "issue.invalid-disposition"],
      ["duplicate", { reason: "same" }, "issue.invalid-disposition"],
      ["duplicate", { reason: "same", canonicalIssueId: "  " }, "issue.invalid-disposition"],
      ["superseded", { reason: "newer", canonicalIssueId: 3 }, "issue.invalid-payload"],
      ["resolved", { reason: "r", references: "x", alignmentRef: "a" }, "issue.invalid-payload"],
      ["waived", { reason: "r", references: "x", scope: "s", alignmentRef: "a" }, "issue.invalid-payload"],
      ["duplicate", { reason: "r", references: "x", canonicalIssueId: "I-000002" }, "issue.invalid-payload"],
      ["superseded", { reason: "r", references: "x", canonicalIssueId: "I-000002" }, "issue.invalid-payload"],
      ["obsolete", { reason: "r", references: "x" }, "issue.invalid-payload"],
    ] as const) {
      expect(syncRefusal(() => parseIssuePayload("ClosureEvidence", evidence, disposition)), `${disposition} ${JSON.stringify(evidence)}`).toMatchObject({ code });
    }
    for (const [disposition, evidence] of [
      ["resolved", { reason: "fixed", references: ["ok"], alignmentRef: "pm" }],
      ["resolved", { reason: "fixed", references: ["", "evidence"], alignmentRef: "pm" }],
      ["obsolete", { reason: "gone", references: ["", "commit abc"] }],
      ["waived", { reason: "won't", scope: "release", alignmentRef: "user" }],
      ["waived", { reason: "won't", scope: "release", alignmentRef: "user", references: [] }],
      ["duplicate", { reason: "same", canonicalIssueId: "I-000002", references: [] }],
      ["superseded", { reason: "newer", canonicalIssueId: "I-000002", references: [] }],
    ] as const) {
      expect(parseIssuePayload("ClosureEvidence", evidence, disposition)).toBeDefined();
    }
  });

  test("link ids are trimmed before lookup, hash and replay", async () => {
    const issue = await seedIssue("occ-v18c-trim", identity("v18c-trim"));
    const target = await seedIssue("occ-v18c-trim-target", identity("v18c-trim-target"));
    const first = await linkIssue(context, issue.issueId, { relation: "blocks", issueId: `  ${target.issueId}  ` }, { actor: "pm", operationId: "v18c-trim-link", expectedRevision: 1 });
    expect(first).toMatchObject({ issueId: issue.issueId, revision: 2 });
    expect(db.prepare("select to_issue from relations where from_issue = ?").all(issue.issueId)).toEqual([{ to_issue: target.issueId }]);
    expect(await linkIssue(context, issue.issueId, { relation: "blocks", issueId: target.issueId }, { actor: "pm", operationId: "v18c-trim-link", expectedRevision: 1 })).toEqual(first);

    const batchFirst = await runBatch({ version: 1, operations: [{ op: "link", id: issue.issueId, link: { kind: "plan", target: "  plan-v18c  " }, expect: 2 }] }, "v18c-trim-batch");
    expect(db.prepare("select target from provenance where issue_id = ? and kind = 'plan'").all(issue.issueId)).toEqual([{ target: "plan-v18c" }]);
    expect(await runBatch({ version: 1, operations: [{ op: "link", id: issue.issueId, link: { kind: "plan", target: "plan-v18c" }, expect: 2 }] }, "v18c-trim-batch")).toEqual({ ...batchFirst, replayed: true });
  });

  test("the manifest refuses an unknown op and additional properties", async () => {
    const issue = await seedIssue("occ-v18c-strict", identity("v18c-strict"));
    expect(await batchErrorsOf({ version: 1, operations: [{ op: "delete", id: issue.issueId }] }, "v18c-unknown-op")).toContainEqual(expect.objectContaining({ index: 0, op: "delete", path: "operations[0].op", code: "issue.invalid-payload" }));
    expect(await batchErrorsOf({ version: 1, operations: [{ op: "close", id: issue.issueId, disposition: "duplicate", evidence: { reason: "same", canonicalIssueId: "I-000002" }, expect: 1, extra: true }] }, "v18c-additional")).toContainEqual(expect.objectContaining({ index: 0, op: "close", code: "issue.invalid-payload" }));
  });

  test("a valid manifest is admitted and executes", async () => {
    const issue = await seedIssue("occ-v18c-valid", identity("v18c-valid"));
    const target = await seedIssue("occ-v18c-valid-target", identity("v18c-valid-target"));
    const manifest = {
      version: 1,
      operations: [
        { op: "add", capture: capture("occ-v18c-valid-new", identity("v18c-valid-new")) },
        { op: "link", id: "$0", link: { relation: "related", issueId: target.issueId }, expect: 1 },
        { op: "close", id: issue.issueId, disposition: "duplicate", evidence: { reason: "same", canonicalIssueId: target.issueId, references: [] }, expect: 1 },
      ],
    };
    expect(ISSUE_BATCH_SCHEMA.safeParse(manifest).success).toBe(true);
    expect((await runBatch(manifest, "v18c-valid")).results.map((r) => r.op)).toEqual(["add", "link", "close"]);
    expect((await getIssue(context, issue.issueId)).disposition).toBe("duplicate");
  });
});
