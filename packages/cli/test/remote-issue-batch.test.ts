import { DatabaseSync } from "node:sqlite";
import { afterEach, describe, expect, test } from "bun:test";
import {
  GITHUB_REMOTE_PROJECT,
  REMOTE_PROJECT,
  RemoteCollaborationFixture,
  type GitHubOutboxIntent,
  type GitHubOutboxPermit,
  type OutboxIntent,
  type OutboxPermit,
  type ProviderIssueRecord,
  type RemoteSandbox,
  type SandboxCommand,
} from "./support/remote-collaboration-fixture";

const REMOTE = ["store", "collaboration", "remote"] as const;
const AT = "2026-11-20T00:00:00.000Z";
const MILESTONE_ID = "milestone-batch";
const EXISTING_REF = "mstar:issue:77777777-7777-4777-8777-777777777711";
const OTHER_REF = "mstar:issue:77777777-7777-4777-8777-777777777721";
const PROJECT_DOCUMENT = {
  milestones: [{ milestoneId: MILESTONE_ID, name: "Batch delivery", effortSessions: 2, status: "active", ordinal: 0, revision: 1, createdAt: AT, updatedAt: AT }],
} as const;

function seededRecord(issueRef: string, key: string, title: string, headDigit: string): ProviderIssueRecord {
  return {
    issueRef, head: [headDigit.repeat(64)],
    subject: {
      fields: { title, kind: "bug", severity: "high", disposition: "open", impact: "Batch fixture impact.", acceptance: "Batch fixture acceptance.", owner: "fullstack-dev", registeredAt: AT, closedAt: null, closureNote: null, createdAt: AT, updatedAt: AT, revision: 1, milestoneId: null },
      occurrences: [{ eventId: `aaaaaaaa-aaaa-4aaa-8aaa-0000000000${headDigit}1`, occurrenceKey: `occ-seed-${key}`, sourceKind: "review", sourceIdentity: `review:seed-${key}`, rootCauseKey: `remote.batch.${key}`, acceptanceKey: `remote.batch.${key}.ok`, location: "packages/cli/test/remote-issue-batch.test.ts", observedBehavior: "Seeded issue for remote batch tests.", evidence: ["controlled host fixture"], discoveredAt: AT, recordedAt: AT, imported: false }],
      transitions: [], relations: [], provenance: [],
    },
  };
}

const capturePayload = (key: string) => ({
  title: `New batch finding ${key}`, kind: "bug", severity: "high", impact: "Batch capture impact.",
  acceptance: "Batch capture acceptance.", sourceIdentity: `review:new-${key}`, rootCauseKey: `remote.batch.new-${key}`,
  acceptanceKey: `remote.batch.new-${key}.ok`, occurrenceKey: `occ-new-${key}`, sourceKind: "test",
  location: "src/batch.ts", observedBehavior: "Observed during remote batch admission.", evidence: ["controlled host fixture"], discoveredAt: AT,
});

const recurrencePayload = (key: string, occKey: string, extra: Record<string, unknown> = {}) => ({
  sourceIdentity: `review:seed-${key}`, rootCauseKey: `remote.batch.${key}`, acceptanceKey: `remote.batch.${key}.ok`,
  occurrenceKey: occKey, sourceKind: "test", location: "src/batch.ts", observedBehavior: "Recurred in remote batch.",
  evidence: ["controlled host fixture"], discoveredAt: AT, ...extra,
});

type ProviderHarness = Readonly<{
  name: "linear" | "github";
  existingId: string;
  otherId: string;
  unmarkedId: string;
  status: string;
  publish(fixture: RemoteCollaborationFixture): void;
  verify(fixture: RemoteCollaborationFixture): unknown;
  observe(fixture: RemoteCollaborationFixture, sandbox: RemoteSandbox, expectRevision: number): SandboxCommand;
  send(fixture: RemoteCollaborationFixture, permit: Record<string, unknown>): Record<string, unknown>;
  lookup(fixture: RemoteCollaborationFixture, intent: Record<string, unknown>): Record<string, unknown>;
}>;

const PROVIDERS: readonly ProviderHarness[] = [
  {
    name: "linear",
    existingId: "77777777-7777-4777-8777-777777777710",
    otherId: "77777777-7777-4777-8777-777777777720",
    unmarkedId: "77777777-7777-4777-8777-777777777730",
    status: "Todo",
    publish: (f) => f.publish(1),
    verify: (f) => f.verify(),
    observe: (f, s, rev) => s.observe(f.observe(REMOTE_PROJECT, rev)),
    send: (f, p) => f.send(p as unknown as OutboxPermit),
    lookup: (f, i) => f.lookup(i as unknown as OutboxIntent),
  },
  {
    name: "github",
    existingId: "900000010",
    otherId: "900000020",
    unmarkedId: "900000030",
    status: "open",
    publish: (f) => f.publishGitHub(1),
    verify: (f) => f.verifyGitHub(),
    observe: (f, s, rev) => s.observe(f.observeGitHub(GITHUB_REMOTE_PROJECT, rev)),
    send: (f, p) => f.sendGitHub(p as unknown as GitHubOutboxPermit),
    lookup: (f, i) => f.lookupGitHub(i as unknown as GitHubOutboxIntent),
  },
];

function prepareProviderFixture(fixture: RemoteCollaborationFixture, provider: ProviderHarness): RemoteSandbox {
  const label = provider.name === "linear" ? "Linear" : "GitHub";
  provider.publish(fixture);
  fixture.setIssues([
    { issueId: provider.existingId, title: `Existing ${label}`, status: provider.status, updatedAt: AT },
    { issueId: provider.otherId, title: `Other ${label}`, status: provider.status, updatedAt: AT },
    { issueId: provider.unmarkedId, title: `Unmarked ${label}`, status: provider.status, updatedAt: AT },
  ]);
  fixture.setProjectDocument(PROJECT_DOCUMENT);
  fixture.seedRecord(provider.existingId, seededRecord(EXISTING_REF, "existing", `Existing ${label}`, "2"));
  fixture.seedRecord(provider.otherId, seededRecord(OTHER_REF, "other", `Other ${label}`, "3"));
  const sandbox = fixture.sandbox(`${provider.name}-batch`);
  expect(sandbox.bind(provider.verify(fixture) as never).exitCode).toBe(0);
  expect(sandbox.init().exitCode).toBe(0);
  expect(provider.observe(fixture, sandbox, 0).exitCode).toBe(0);
  return sandbox;
}

const revisionOf = (sandbox: RemoteSandbox): number => (sandbox.status().data.project as Record<string, unknown>).revision as number;

function withCache<T>(fixture: RemoteCollaborationFixture, sandbox: RemoteSandbox, fn: (db: DatabaseSync) => T): T {
  const db = new DatabaseSync(fixture.cachePath(sandbox));
  try {
    return fn(db);
  } finally {
    db.close();
  }
}

const batchRows = (fixture: RemoteCollaborationFixture, sandbox: RemoteSandbox, batchId: string) =>
  withCache(fixture, sandbox, (db) => ({
    batch: db.prepare("select batch_id, attempt_id, kind, item_count, state from remote_outbox_batches where batch_id = ?").get(batchId) as Record<string, unknown> | undefined,
    items: db.prepare("select operation_id, state, attempt_id, batch_id from remote_outbox where batch_id = ? order by rowid").all(batchId) as Array<Record<string, unknown>>,
  }));

const outboxCount = (fixture: RemoteCollaborationFixture, sandbox: RemoteSandbox): number =>
  withCache(fixture, sandbox, (db) => (db.prepare("select count(*) as n from remote_outbox").get() as { n: number }).n);

const runBatch = (sandbox: RemoteSandbox, manifest: unknown, operationId: string): SandboxCommand =>
  sandbox.runJson(["issue", "batch", "--harness", sandbox.harness, "--file", sandbox.writeJson("batch", manifest), "--actor", "pm", "--operation-id", operationId]);

function dispatchAndSettle(
  fixture: RemoteCollaborationFixture,
  provider: ProviderHarness,
  sandbox: RemoteSandbox,
  batchId: string,
  attemptId: string,
  remainingList: readonly number[],
  receiptName: string,
) {
  const permits: Array<Record<string, unknown>> = [];
  for (const expectedRemaining of remainingList) {
    const dispatched = sandbox.runJson([...REMOTE, "migrate-dispatch", "--harness", sandbox.harness, "--batch", batchId, "--next"]);
    expect(dispatched.exitCode).toBe(0);
    expect(dispatched.data).toMatchObject({ kind: "permit", batchId, remaining: expectedRemaining });
    permits.push(dispatched.data);
    if (remainingList.length > 1) {
      const stateOnly = sandbox.runJson([...REMOTE, "migrate-dispatch", "--harness", sandbox.harness, "--operation", dispatched.data.operationId as string]);
      expect(stateOnly.exitCode).toBe(0);
      expect(stateOnly.data).toMatchObject({ kind: "state", batchId, operationId: dispatched.data.operationId, state: "unconfirmed" });
      expect(stateOnly.data.frozenRequest).toBeUndefined();
    }
  }
  const receipts = permits.map((permit) => provider.send(fixture, permit));
  const settled = sandbox.runJson([...REMOTE, "migrate-receipt", "--harness", sandbox.harness, "--input", sandbox.writeJson(receiptName, { version: 1, batchId, attemptId, receipts })]);
  expect(settled.exitCode).toBe(0);
  return { permits, receipts, settled };
}

describe("remote issue batch admission across Linear and GitHub", () => {
  const hosts: RemoteCollaborationFixture[] = [];
  const host = (name: string) => {
    const created = new RemoteCollaborationFixture(`remote-issue-batch-${name}`);
    hosts.push(created);
    return created;
  };
  afterEach(() => {
    for (const created of hosts.splice(0)) created.dispose();
  });

  for (const provider of PROVIDERS) {
    test(`${provider.name}: admits mixed batch with $<index>, dispatches one-at-a-time, replays state-only, settles receipt, and replays after invalidation`, () => {
      const fixture = host(`${provider.name}-mixed`);
      const sandbox = prepareProviderFixture(fixture, provider);
      const rev = revisionOf(sandbox);
      const manifest = {
        version: 1, expectStore: rev,
        operations: [
          { op: "add", capture: capturePayload("alpha") },
          { op: "link", id: "$0", link: { relation: "blocks", issueId: provider.existingId }, expect: 1 },
          { op: "assign-milestone", id: "$0", milestoneId: MILESTONE_ID, reason: "planned", expect: 2 },
          { op: "triage", id: "$0", triage: { reason: "escalated", severity: "critical" }, expect: 3 },
          { op: "occurrence", id: provider.existingId, occurrence: recurrencePayload("existing", "occ-batch-rec"), expect: 1 },
          { op: "close", id: provider.existingId, disposition: "obsolete", evidence: { reason: "removed", references: ["commit:deadbeef"] }, expect: 2 },
          { op: "reopen", id: provider.existingId, reason: "  returned  ", expect: 3 },
          { op: "link", id: provider.otherId, link: { relation: "related", issueId: "$0" }, expect: 1 },
        ],
      };

      const admitted = runBatch(sandbox, manifest, "batch-mixed-1");
      expect(admitted.exitCode).toBe(0);
      expect(admitted.data).toMatchObject({ kind: "admitted", operationId: "batch-mixed-1", actor: "pm", replayed: false, storeRevision: rev, observationRevision: rev, state: "enqueued" });
      const { batchId, attemptId, items, results } = admitted.data as { batchId: string; attemptId: string; items: Array<Record<string, unknown>>; results: Array<Record<string, unknown>> };
      expect(items).toHaveLength(3);
      expect(items.every((item) => item.state === "enqueued" && item.attemptId === null)).toBe(true);
      expect(items.map((item) => item.eventKind)).toEqual(["issue-create", "issue-replace", "issue-replace"]);
      const createdRef = results[0]!.issueRef as string;
      expect(createdRef).toMatch(/^mstar:issue:/);
      expect(results.slice(0, 4).every((entry) => entry.issueRef === createdRef)).toBe(true);
      expect(admitted.data.permit).toBeUndefined();
      expect(fixture.providerCalls).toHaveLength(0);

      const stored = batchRows(fixture, sandbox, batchId);
      expect(stored.batch).toMatchObject({ batch_id: batchId, attempt_id: attemptId, kind: "migration", item_count: 3, state: "admitted" });
      expect(stored.items.every((row) => row.state === "enqueued" && row.attempt_id === null)).toBe(true);
      expect(runBatch(sandbox, manifest, "batch-mixed-1").data).toMatchObject({ batchId, attemptId, replayed: true, state: "enqueued" });
      expect(outboxCount(fixture, sandbox)).toBe(3);
      expect(runBatch(sandbox, { ...manifest, operations: [{ op: "add", capture: capturePayload("other") }] }, "batch-mixed-1")).toMatchObject({ exitCode: 1, code: "remote.operation-conflict" });

      const singleDispatch = sandbox.runJson([...REMOTE, "outbox-dispatch", "--harness", sandbox.harness, "--operation", items[0]!.operationId as string]);
      expect(singleDispatch).toMatchObject({ exitCode: 1, code: "remote.dispatch-refused" });
      expect(JSON.parse(singleDispatch.result.stdout).details).toMatchObject({ reason: "batch-item", batchId });

      const { receipts, settled } = dispatchAndSettle(fixture, provider, sandbox, batchId, attemptId, [2, 1, 0], "batch-receipt");
      expect(settled.data).toMatchObject({ batchId, baseInvalidated: true });
      expect((settled.data.items as Array<Record<string, unknown>>).every((item) => item.state === "confirmed")).toBe(true);
      expect(runBatch(sandbox, manifest, "batch-mixed-1").data).toMatchObject({ batchId, attemptId, replayed: true, state: "confirmed" });

      const createdIssueId = ((receipts[0]!.outcome as Record<string, unknown>).identity as Record<string, unknown>).issueId as string;
      fixture.setIssues([
        { issueId: provider.existingId, title: `Existing ${provider.name}`, status: "open", updatedAt: AT },
        { issueId: provider.otherId, title: `Other ${provider.name}`, status: "open", updatedAt: AT },
        { issueId: provider.unmarkedId, title: `Unmarked ${provider.name}`, status: "open", updatedAt: AT },
        { issueId: createdIssueId, title: "New batch finding alpha", status: "open", updatedAt: AT },
      ]);
      expect(provider.observe(fixture, sandbox, revisionOf(sandbox)).exitCode).toBe(0);

      const shownCreated = sandbox.runJson(["issue", "show", "--harness", sandbox.harness, "--id", createdRef]);
      expect(shownCreated.data).toMatchObject({ issueRef: createdRef, severity: "critical", milestoneId: MILESTONE_ID, revision: 4, relations: [expect.objectContaining({ relation: "blocks", toIssue: EXISTING_REF })] });
      const shownExisting = sandbox.runJson(["issue", "show", "--harness", sandbox.harness, "--id", EXISTING_REF]);
      expect(shownExisting.data).toMatchObject({ issueRef: EXISTING_REF, disposition: "open", revision: 4 });
      expect(shownExisting.data.occurrences as unknown[]).toHaveLength(2);
      const transitions = shownExisting.data.transitions as Array<Record<string, unknown>>;
      expect(transitions.map((row) => `${row.fromDisposition}->${row.toDisposition}`)).toEqual(["open->obsolete", "obsolete->open"]);
      expect(transitions[1]).toMatchObject({ reason: "returned", evidence: { reason: "returned" } });
      expect(sandbox.runJson(["issue", "show", "--harness", sandbox.harness, "--id", OTHER_REF]).data.relations).toEqual([expect.objectContaining({ relation: "related", toIssue: createdRef })]);
    }, 60_000);

    test(`${provider.name}: partial receipt leaves remaining item unconfirmed for reconciliation`, () => {
      const fixture = host(`${provider.name}-partial`);
      const sandbox = prepareProviderFixture(fixture, provider);
      const admitted = runBatch(sandbox, {
        version: 1,
        operations: [
          { op: "triage", id: provider.existingId, triage: { reason: "p1", severity: "critical" }, expect: 1 },
          { op: "triage", id: provider.otherId, triage: { reason: "p2", severity: "medium" }, expect: 1 },
        ],
      }, "batch-partial-1");
      expect(admitted.exitCode).toBe(0);
      const { batchId, attemptId } = admitted.data as { batchId: string; attemptId: string };
      const firstPermit = sandbox.runJson([...REMOTE, "migrate-dispatch", "--harness", sandbox.harness, "--batch", batchId, "--next"]);
      const secondPermit = sandbox.runJson([...REMOTE, "migrate-dispatch", "--harness", sandbox.harness, "--batch", batchId, "--next"]);
      const firstReceipt = provider.send(fixture, firstPermit.data);
      provider.send(fixture, secondPermit.data);
      const partial = sandbox.runJson([...REMOTE, "migrate-receipt", "--harness", sandbox.harness, "--input", sandbox.writeJson("partial-receipt", { version: 1, batchId, attemptId, receipts: [firstReceipt] })]);
      expect(partial.exitCode).toBe(0);
      expect(partial.data).toMatchObject({ batchId, baseInvalidated: true });
      expect(batchRows(fixture, sandbox, batchId).items.map((r) => r.state)).toEqual(["confirmed", "unconfirmed"]);

      const secondOp = secondPermit.data.operationId as string;
      expect(provider.observe(fixture, sandbox, revisionOf(sandbox)).exitCode).toBe(0);
      const lookupDoc = provider.lookup(fixture, sandbox.runJson([...REMOTE, "outbox-show", "--harness", sandbox.harness, "--operation", secondOp]).data);
      expect(sandbox.runJson([...REMOTE, "outbox-reconcile", "--harness", sandbox.harness, "--input", sandbox.writeJson("reconcile", lookupDoc)]).data).toMatchObject({ operationId: secondOp, state: "confirmed" });
      expect(batchRows(fixture, sandbox, batchId).items.map((r) => r.state)).toEqual(["confirmed", "confirmed"]);
    }, 60_000);

    test(`${provider.name}: refuses move inside batch with item index and single-item recovery, plus validation guards`, () => {
      const fixture = host(`${provider.name}-refusals`);
      const sandbox = prepareProviderFixture(fixture, provider);
      const rev = revisionOf(sandbox);
      const moveRefused = runBatch(sandbox, {
        version: 1,
        operations: [
          { op: "add", capture: capturePayload("before-move") },
          { op: "move", id: provider.existingId, toAuthority: "github.com/other/repo", reason: "cross-authority", expect: 1 },
        ],
      }, "batch-move-refused");
      expect(moveRefused).toMatchObject({ exitCode: 1, code: "issue.scope-refused" });
      expect(moveRefused.message).toContain("operations[1]");
      expect(moveRefused.recovery).toContain("mstar issue move");
      expect(runBatch(sandbox, { version: 1, expectStore: rev + 5, operations: [{ op: "triage", id: provider.existingId, triage: { reason: "stale" }, expect: 1 }] }, "batch-stale-store")).toMatchObject({ exitCode: 1, code: "store.revision-conflict", recovery: expect.stringContaining("remote status") });
      expect(runBatch(sandbox, { version: 1, operations: [{ op: "add", capture: { ...capturePayload("bad"), kind: "bogus" } }] }, "batch-bad-payload")).toMatchObject({ exitCode: 1, code: "issue.invalid-payload" });
      expect(runBatch(sandbox, { version: 1, operations: [{ op: "link", id: "$1", link: { relation: "related", issueId: provider.existingId }, expect: 1 }] }, "batch-bad-ref")).toMatchObject({ exitCode: 1, code: "issue.not-found" });
      expect(runBatch(sandbox, { version: 1, operations: [{ op: "triage", id: provider.unmarkedId, triage: { reason: "unmarked" }, expect: 1 }] }, "batch-unmarked")).toMatchObject({ exitCode: 1, code: "issue.scope-refused" });
      expect(outboxCount(fixture, sandbox)).toBe(0);

      expect(runBatch(sandbox, { version: 1, operations: [{ op: "triage", id: provider.existingId, triage: { reason: "first" }, expect: 1 }] }, "batch-block-1").exitCode).toBe(0);
      const blocked = runBatch(sandbox, { version: 1, operations: [{ op: "triage", id: provider.otherId, triage: { reason: "second" }, expect: 1 }] }, "batch-block-2");
      expect(blocked).toMatchObject({ exitCode: 1, code: "remote.dispatch-refused" });
      expect(JSON.parse(blocked.result.stdout).details).toMatchObject({ aheadState: "enqueued" });
    }, 60_000);

    test(`${provider.name}: handles no-op results, padded milestone trim, and durable zero-item replay/conflict`, () => {
      const fixture = host(`${provider.name}-noop-milestone`);
      const sandbox = prepareProviderFixture(fixture, provider);
      const paddedAssign = runBatch(sandbox, {
        version: 1, expectStore: revisionOf(sandbox),
        operations: [
          { op: "assign-milestone", id: provider.existingId, milestoneId: `  ${MILESTONE_ID}  `, reason: "padded", expect: 1 },
          { op: "occurrence", id: provider.existingId, occurrence: recurrencePayload("existing", "occ-seed-existing", { sourceKind: "review", location: "packages/cli/test/remote-issue-batch.test.ts", observedBehavior: "Seeded issue for remote batch tests." }), expect: 2 },
        ],
      }, "batch-padded-milestone");
      expect(paddedAssign.exitCode).toBe(0);
      const assignResults = paddedAssign.data.results as Array<Record<string, unknown>>;
      expect(assignResults[0]).toMatchObject({ op: "assign-milestone", revision: 2, state: "enqueued" });
      expect(assignResults[1]).toMatchObject({ op: "occurrence", revision: 2, state: "confirmed" });

      dispatchAndSettle(fixture, provider, sandbox, paddedAssign.data.batchId as string, paddedAssign.data.attemptId as string, [0], "padded-receipt");
      expect(provider.observe(fixture, sandbox, revisionOf(sandbox)).exitCode).toBe(0);
      expect(sandbox.runJson(["issue", "show", "--harness", sandbox.harness, "--id", EXISTING_REF]).data).toMatchObject({ milestoneId: MILESTONE_ID, revision: 2 });

      const noopManifest = {
        version: 1, expectStore: revisionOf(sandbox),
        operations: [
          { op: "assign-milestone", id: provider.existingId, milestoneId: `  ${MILESTONE_ID}  `, reason: "unchanged", expect: 2 },
          { op: "assign-milestone", id: provider.otherId, milestoneId: null, reason: "still-null", expect: 1 },
        ],
      };
      const countBefore = outboxCount(fixture, sandbox);
      const zeroFirst = runBatch(sandbox, noopManifest, "batch-zero-1");
      expect(zeroFirst.data).toMatchObject({ kind: "admitted", operationId: "batch-zero-1", replayed: false, batchId: null, attemptId: null, state: "confirmed", items: [] });
      expect((zeroFirst.data.results as Array<Record<string, unknown>>).map((e) => [e.state, e.revision])).toEqual([["confirmed", 2], ["confirmed", 1]]);
      expect(outboxCount(fixture, sandbox)).toBe(countBefore);
      expect(runBatch(sandbox, noopManifest, "batch-zero-1").data).toMatchObject({ kind: "admitted", operationId: "batch-zero-1", replayed: true, batchId: null, attemptId: null, state: "confirmed", items: [] });
      expect(runBatch(sandbox, { version: 1, operations: [{ op: "triage", id: provider.otherId, triage: { reason: "changed" }, expect: 1 }] }, "batch-zero-1")).toMatchObject({ exitCode: 1, code: "remote.operation-conflict" });
    }, 60_000);
  }
});
