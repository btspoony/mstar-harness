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
const EXISTING_LINEAR_ID = "77777777-7777-4777-8777-777777777710";
const EXISTING_GITHUB_ID = "900000010";
const EXISTING_REF = "mstar:issue:77777777-7777-4777-8777-777777777711";
const OTHER_LINEAR_ID = "77777777-7777-4777-8777-777777777720";
const OTHER_GITHUB_ID = "900000020";
const OTHER_REF = "mstar:issue:77777777-7777-4777-8777-777777777721";
const UNMARKED_LINEAR_ID = "77777777-7777-4777-8777-777777777730";
const UNMARKED_GITHUB_ID = "900000030";

const PROJECT_DOCUMENT = {
  milestones: [
    {
      milestoneId: MILESTONE_ID,
      name: "Batch delivery",
      effortSessions: 2,
      status: "active",
      ordinal: 0,
      revision: 1,
      createdAt: AT,
      updatedAt: AT,
    },
  ],
} as const;

function seededRecord(issueRef: string, key: string, title: string, headDigit: string): ProviderIssueRecord {
  return {
    issueRef,
    head: [headDigit.repeat(64)],
    subject: {
      fields: {
        title,
        kind: "bug",
        severity: "high",
        disposition: "open",
        impact: "Batch fixture impact.",
        acceptance: "Batch fixture acceptance.",
        owner: "fullstack-dev",
        registeredAt: AT,
        closedAt: null,
        closureNote: null,
        createdAt: AT,
        updatedAt: AT,
        revision: 1,
        milestoneId: null,
      },
      occurrences: [
        {
          eventId: `aaaaaaaa-aaaa-4aaa-8aaa-0000000000${headDigit}1`,
          occurrenceKey: `occ-seed-${key}`,
          sourceKind: "review",
          sourceIdentity: `review:seed-${key}`,
          rootCauseKey: `remote.batch.${key}`,
          acceptanceKey: `remote.batch.${key}.ok`,
          location: "packages/cli/test/remote-issue-batch.test.ts",
          observedBehavior: "Seeded issue for remote batch tests.",
          evidence: ["controlled host fixture"],
          discoveredAt: AT,
          recordedAt: AT,
          imported: false,
        },
      ],
      transitions: [],
      relations: [],
      provenance: [],
    },
  };
}

function capturePayload(key: string) {
  return {
    title: `New batch finding ${key}`,
    kind: "bug",
    severity: "high",
    impact: "Batch capture impact.",
    acceptance: "Batch capture acceptance.",
    sourceIdentity: `review:new-${key}`,
    rootCauseKey: `remote.batch.new-${key}`,
    acceptanceKey: `remote.batch.new-${key}.ok`,
    occurrenceKey: `occ-new-${key}`,
    sourceKind: "test",
    location: "src/batch.ts",
    observedBehavior: "Observed during remote batch admission.",
    evidence: ["controlled host fixture"],
    discoveredAt: AT,
  };
}

function recurrencePayload(key: string, occKey: string) {
  return {
    sourceIdentity: `review:seed-${key}`,
    rootCauseKey: `remote.batch.${key}`,
    acceptanceKey: `remote.batch.${key}.ok`,
    occurrenceKey: occKey,
    sourceKind: "test",
    location: "src/batch.ts",
    observedBehavior: "Recurred in remote batch.",
    evidence: ["controlled host fixture"],
    discoveredAt: AT,
  };
}

type ProviderHarness = Readonly<{
  name: "linear" | "github";
  existingId: string;
  otherId: string;
  unmarkedId: string;
  prepare(fixture: RemoteCollaborationFixture): RemoteSandbox;
  observe(fixture: RemoteCollaborationFixture, sandbox: RemoteSandbox, expectRevision: number): SandboxCommand;
  send(fixture: RemoteCollaborationFixture, permit: Record<string, unknown>): Record<string, unknown>;
  lookup(fixture: RemoteCollaborationFixture, intent: Record<string, unknown>): Record<string, unknown>;
}>;

const PROVIDERS: readonly ProviderHarness[] = [
  {
    name: "linear",
    existingId: EXISTING_LINEAR_ID,
    otherId: OTHER_LINEAR_ID,
    unmarkedId: UNMARKED_LINEAR_ID,
    prepare(fixture) {
      fixture.publish(1);
      fixture.setIssues([
        { issueId: EXISTING_LINEAR_ID, title: "Existing Linear", status: "Todo", updatedAt: AT },
        { issueId: OTHER_LINEAR_ID, title: "Other Linear", status: "Todo", updatedAt: AT },
        { issueId: UNMARKED_LINEAR_ID, title: "Unmarked Linear", status: "Todo", updatedAt: AT },
      ]);
      fixture.setProjectDocument(PROJECT_DOCUMENT);
      fixture.seedRecord(EXISTING_LINEAR_ID, seededRecord(EXISTING_REF, "existing", "Existing Linear", "2"));
      fixture.seedRecord(OTHER_LINEAR_ID, seededRecord(OTHER_REF, "other", "Other Linear", "3"));
      const sandbox = fixture.sandbox("linear-batch");
      expect(sandbox.bind(fixture.verify()).exitCode).toBe(0);
      expect(sandbox.init().exitCode).toBe(0);
      return sandbox;
    },
    observe: (fixture, sandbox, expectRevision) => sandbox.observe(fixture.observe(REMOTE_PROJECT, expectRevision)),
    send: (fixture, permit) => fixture.send(permit as unknown as OutboxPermit),
    lookup: (fixture, intent) => fixture.lookup(intent as unknown as OutboxIntent),
  },
  {
    name: "github",
    existingId: EXISTING_GITHUB_ID,
    otherId: OTHER_GITHUB_ID,
    unmarkedId: UNMARKED_GITHUB_ID,
    prepare(fixture) {
      fixture.publishGitHub(1);
      fixture.setIssues([
        { issueId: EXISTING_GITHUB_ID, title: "Existing GitHub", status: "open", updatedAt: AT },
        { issueId: OTHER_GITHUB_ID, title: "Other GitHub", status: "open", updatedAt: AT },
        { issueId: UNMARKED_GITHUB_ID, title: "Unmarked GitHub", status: "open", updatedAt: AT },
      ]);
      fixture.setProjectDocument(PROJECT_DOCUMENT);
      fixture.seedRecord(EXISTING_GITHUB_ID, seededRecord(EXISTING_REF, "existing", "Existing GitHub", "2"));
      fixture.seedRecord(OTHER_GITHUB_ID, seededRecord(OTHER_REF, "other", "Other GitHub", "3"));
      const sandbox = fixture.sandbox("github-batch");
      expect(sandbox.bind(fixture.verifyGitHub()).exitCode).toBe(0);
      expect(sandbox.init().exitCode).toBe(0);
      return sandbox;
    },
    observe: (fixture, sandbox, expectRevision) =>
      sandbox.observe(fixture.observeGitHub(GITHUB_REMOTE_PROJECT, expectRevision)),
    send: (fixture, permit) => fixture.sendGitHub(permit as unknown as GitHubOutboxPermit),
    lookup: (fixture, intent) => fixture.lookupGitHub(intent as unknown as GitHubOutboxIntent),
  },
];

function revisionOf(sandbox: RemoteSandbox): number {
  const status = sandbox.status();
  const project = status.data.project as Record<string, unknown>;
  return project.revision as number;
}

function batchRows(fixture: RemoteCollaborationFixture, sandbox: RemoteSandbox, batchId: string) {
  const db = new DatabaseSync(fixture.cachePath(sandbox));
  try {
    const batch = db
      .prepare("select batch_id, attempt_id, kind, item_count, state from remote_outbox_batches where batch_id = ?")
      .get(batchId) as Record<string, unknown> | undefined;
    const items = db
      .prepare("select operation_id, state, attempt_id, batch_id from remote_outbox where batch_id = ? order by rowid")
      .all(batchId) as Array<Record<string, unknown>>;
    return { batch, items };
  } finally {
    db.close();
  }
}

function outboxCount(fixture: RemoteCollaborationFixture, sandbox: RemoteSandbox): number {
  const db = new DatabaseSync(fixture.cachePath(sandbox));
  try {
    return (db.prepare("select count(*) as n from remote_outbox").get() as { n: number }).n;
  } finally {
    db.close();
  }
}

function runBatch(sandbox: RemoteSandbox, manifest: unknown, operationId: string): SandboxCommand {
  return sandbox.runJson([
    "issue",
    "batch",
    "--harness",
    sandbox.harness,
    "--file",
    sandbox.writeJson("batch", manifest),
    "--actor",
    "project-manager",
    "--operation-id",
    operationId,
  ]);
}

describe("remote issue batch admission across Linear and GitHub", () => {
  const hosts: RemoteCollaborationFixture[] = [];

  function host(name: string): RemoteCollaborationFixture {
    const created = new RemoteCollaborationFixture(`remote-issue-batch-${name}`);
    hosts.push(created);
    return created;
  }

  afterEach(() => {
    for (const created of hosts.splice(0)) created.dispose();
  });

  for (const provider of PROVIDERS) {
    test(`${provider.name}: admits mixed batch with $<index>, dispatches one-at-a-time, replays state-only, settles receipt, and replays after invalidation`, () => {
      const fixture = host(`${provider.name}-mixed`);
      const sandbox = provider.prepare(fixture);
      expect(provider.observe(fixture, sandbox, 0).exitCode).toBe(0);
      const rev = revisionOf(sandbox);

      const manifest = {
        version: 1,
        expectStore: rev,
        operations: [
          { op: "add", capture: capturePayload("alpha") },
          { op: "link", id: "$0", link: { relation: "blocks", issueId: provider.existingId }, expect: 1 },
          { op: "assign-milestone", id: "$0", milestoneId: MILESTONE_ID, reason: "planned", expect: 2 },
          { op: "triage", id: "$0", triage: { reason: "escalated", severity: "critical" }, expect: 3 },
          { op: "occurrence", id: provider.existingId, occurrence: recurrencePayload("existing", "occ-batch-rec"), expect: 1 },
          {
            op: "close",
            id: provider.existingId,
            disposition: "obsolete",
            evidence: { reason: "removed", references: ["commit:deadbeef"] },
            expect: 2,
          },
          { op: "reopen", id: provider.existingId, reason: "  returned  ", expect: 3 },
          { op: "link", id: provider.otherId, link: { relation: "related", issueId: "$0" }, expect: 1 },
        ],
      };

      const admitted = runBatch(sandbox, manifest, "batch-mixed-1");
      expect(admitted.exitCode).toBe(0);
      expect(admitted.data).toMatchObject({
        kind: "admitted",
        operationId: "batch-mixed-1",
        actor: "project-manager",
        replayed: false,
        storeRevision: rev,
        observationRevision: rev,
        state: "enqueued",
      });
      const batchId = admitted.data.batchId as string;
      const attemptId = admitted.data.attemptId as string;
      const items = admitted.data.items as Array<Record<string, unknown>>;
      const results = admitted.data.results as Array<Record<string, unknown>>;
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

      const replay = runBatch(sandbox, manifest, "batch-mixed-1");
      expect(replay.exitCode).toBe(0);
      expect(replay.data).toMatchObject({ batchId, attemptId, replayed: true, state: "enqueued" });
      expect(outboxCount(fixture, sandbox)).toBe(3);

      const conflict = runBatch(sandbox, { ...manifest, operations: [{ op: "add", capture: capturePayload("other") }] }, "batch-mixed-1");
      expect(conflict.exitCode).toBe(1);
      expect(conflict.code).toBe("remote.operation-conflict");

      const firstOp = items[0]!.operationId as string;
      const singleDispatch = sandbox.runJson([...REMOTE, "outbox-dispatch", "--harness", sandbox.harness, "--operation", firstOp]);
      expect(singleDispatch.exitCode).toBe(1);
      expect(singleDispatch.code).toBe("remote.dispatch-refused");
      expect(JSON.parse(singleDispatch.result.stdout).details).toMatchObject({ reason: "batch-item", batchId });

      const permits: Array<Record<string, unknown>> = [];
      for (const expectedRemaining of [2, 1, 0]) {
        const dispatched = sandbox.runJson([
          ...REMOTE,
          "migrate-dispatch",
          "--harness",
          sandbox.harness,
          "--batch",
          batchId,
          "--next",
        ]);
        expect(dispatched.exitCode).toBe(0);
        expect(dispatched.data).toMatchObject({ kind: "permit", batchId, remaining: expectedRemaining });
        permits.push(dispatched.data);

        const secondDispatch = sandbox.runJson([
          ...REMOTE,
          "migrate-dispatch",
          "--harness",
          sandbox.harness,
          "--operation",
          dispatched.data.operationId as string,
        ]);
        expect(secondDispatch.exitCode).toBe(0);
        expect(secondDispatch.data).toMatchObject({
          kind: "state",
          batchId,
          operationId: dispatched.data.operationId,
          state: "unconfirmed",
        });
        expect(secondDispatch.data.frozenRequest).toBeUndefined();
      }

      const receipts = permits.map((permit) => provider.send(fixture, permit));
      const settled = sandbox.runJson([
        ...REMOTE,
        "migrate-receipt",
        "--harness",
        sandbox.harness,
        "--input",
        sandbox.writeJson("batch-receipt", { version: 1, batchId, attemptId, receipts }),
      ]);
      expect(settled.exitCode).toBe(0);
      expect(settled.data).toMatchObject({ batchId, baseInvalidated: true });
      expect((settled.data.items as Array<Record<string, unknown>>).every((item) => item.state === "confirmed")).toBe(true);

      const postReplay = runBatch(sandbox, manifest, "batch-mixed-1");
      expect(postReplay.exitCode).toBe(0);
      expect(postReplay.data).toMatchObject({ batchId, attemptId, replayed: true, state: "confirmed" });

      const createdOutcome = (receipts[0]!.outcome as Record<string, unknown>).identity as Record<string, unknown>;
      const createdIssueId = createdOutcome.issueId as string;
      fixture.setIssues([
        { issueId: provider.existingId, title: `Existing ${provider.name}`, status: "open", updatedAt: AT },
        { issueId: provider.otherId, title: `Other ${provider.name}`, status: "open", updatedAt: AT },
        { issueId: provider.unmarkedId, title: `Unmarked ${provider.name}`, status: "open", updatedAt: AT },
        { issueId: createdIssueId, title: "New batch finding alpha", status: "open", updatedAt: AT },
      ]);
      expect(provider.observe(fixture, sandbox, revisionOf(sandbox)).exitCode).toBe(0);

      const shownCreated = sandbox.runJson(["issue", "show", "--harness", sandbox.harness, "--id", createdRef]);
      expect(shownCreated.exitCode).toBe(0);
      expect(shownCreated.data).toMatchObject({
        issueRef: createdRef,
        severity: "critical",
        milestoneId: MILESTONE_ID,
        revision: 4,
      });
      expect(shownCreated.data.relations).toEqual([
        expect.objectContaining({ relation: "blocks", toIssue: EXISTING_REF }),
      ]);

      const shownExisting = sandbox.runJson(["issue", "show", "--harness", sandbox.harness, "--id", EXISTING_REF]);
      expect(shownExisting.exitCode).toBe(0);
      expect(shownExisting.data).toMatchObject({ issueRef: EXISTING_REF, disposition: "open", revision: 4 });
      expect(shownExisting.data.occurrences as unknown[]).toHaveLength(2);
      const existingTransitions = shownExisting.data.transitions as Array<Record<string, unknown>>;
      expect(existingTransitions.map((row) => `${row.fromDisposition}->${row.toDisposition}`)).toEqual([
        "open->obsolete",
        "obsolete->open",
      ]);
      expect(existingTransitions[1]).toMatchObject({
        reason: "returned",
        evidence: { reason: "returned" },
      });

      const shownOther = sandbox.runJson(["issue", "show", "--harness", sandbox.harness, "--id", OTHER_REF]);
      expect(shownOther.exitCode).toBe(0);
      expect(shownOther.data.relations).toEqual([
        expect.objectContaining({ relation: "related", toIssue: createdRef }),
      ]);
    }, 60_000);

    test(`${provider.name}: partial receipt leaves remaining item unconfirmed for reconciliation`, () => {
      const fixture = host(`${provider.name}-partial`);
      const sandbox = provider.prepare(fixture);
      expect(provider.observe(fixture, sandbox, 0).exitCode).toBe(0);

      const admitted = runBatch(
        sandbox,
        {
          version: 1,
          operations: [
            { op: "triage", id: provider.existingId, triage: { reason: "p1", severity: "critical" }, expect: 1 },
            { op: "triage", id: provider.otherId, triage: { reason: "p2", severity: "medium" }, expect: 1 },
          ],
        },
        "batch-partial-1",
      );
      expect(admitted.exitCode).toBe(0);
      const batchId = admitted.data.batchId as string;
      const attemptId = admitted.data.attemptId as string;

      const firstPermit = sandbox.runJson([...REMOTE, "migrate-dispatch", "--harness", sandbox.harness, "--batch", batchId, "--next"]);
      const secondPermit = sandbox.runJson([...REMOTE, "migrate-dispatch", "--harness", sandbox.harness, "--batch", batchId, "--next"]);
      expect(firstPermit.data.kind).toBe("permit");
      expect(secondPermit.data.kind).toBe("permit");

      const firstReceipt = provider.send(fixture, firstPermit.data);
      provider.send(fixture, secondPermit.data);
      const partial = sandbox.runJson([
        ...REMOTE,
        "migrate-receipt",
        "--harness",
        sandbox.harness,
        "--input",
        sandbox.writeJson("partial-receipt", { version: 1, batchId, attemptId, receipts: [firstReceipt] }),
      ]);
      expect(partial.exitCode).toBe(0);
      expect(partial.data).toMatchObject({ batchId, baseInvalidated: true });

      const mid = batchRows(fixture, sandbox, batchId);
      expect(mid.items.map((row) => row.state)).toEqual(["confirmed", "unconfirmed"]);

      const secondOp = secondPermit.data.operationId as string;
      expect(provider.observe(fixture, sandbox, revisionOf(sandbox)).exitCode).toBe(0);
      const shown = sandbox.runJson([...REMOTE, "outbox-show", "--harness", sandbox.harness, "--operation", secondOp]);
      expect(shown.exitCode).toBe(0);
      const lookupDoc = provider.lookup(fixture, shown.data);
      const reconciled = sandbox.runJson([
        ...REMOTE,
        "outbox-reconcile",
        "--harness",
        sandbox.harness,
        "--input",
        sandbox.writeJson("reconcile", lookupDoc),
      ]);
      expect(reconciled.exitCode).toBe(0);
      expect(reconciled.data).toMatchObject({ operationId: secondOp, state: "confirmed" });

      const after = batchRows(fixture, sandbox, batchId);
      expect(after.items.map((row) => row.state)).toEqual(["confirmed", "confirmed"]);
    }, 60_000);

    test(`${provider.name}: refuses move inside batch with item index and single-item recovery, plus validation guards`, () => {
      const fixture = host(`${provider.name}-refusals`);
      const sandbox = provider.prepare(fixture);
      expect(provider.observe(fixture, sandbox, 0).exitCode).toBe(0);
      const rev = revisionOf(sandbox);

      const moveRefused = runBatch(
        sandbox,
        {
          version: 1,
          operations: [
            { op: "add", capture: capturePayload("before-move") },
            { op: "move", id: provider.existingId, toAuthority: "github.com/other/repo", reason: "cross-authority", expect: 1 },
          ],
        },
        "batch-move-refused",
      );
      expect(moveRefused.exitCode).toBe(1);
      expect(moveRefused.code).toBe("issue.scope-refused");
      expect(moveRefused.message).toContain("operations[1]");
      expect(moveRefused.recovery).toContain("mstar issue move");
      expect(outboxCount(fixture, sandbox)).toBe(0);

      const staleStore = runBatch(
        sandbox,
        {
          version: 1,
          expectStore: rev + 5,
          operations: [{ op: "triage", id: provider.existingId, triage: { reason: "stale" }, expect: 1 }],
        },
        "batch-stale-store",
      );
      expect(staleStore.exitCode).toBe(1);
      expect(staleStore.code).toBe("milestone.revision-conflict");
      expect(staleStore.recovery).toContain("remote status");
      expect(outboxCount(fixture, sandbox)).toBe(0);

      const badPayload = runBatch(
        sandbox,
        {
          version: 1,
          operations: [{ op: "add", capture: { ...capturePayload("bad"), kind: "bogus" } }],
        },
        "batch-bad-payload",
      );
      expect(badPayload.exitCode).toBe(1);
      expect(badPayload.code).toBe("issue.invalid-payload");
      expect(outboxCount(fixture, sandbox)).toBe(0);

      const badRef = runBatch(
        sandbox,
        {
          version: 1,
          operations: [{ op: "link", id: "$1", link: { relation: "related", issueId: provider.existingId }, expect: 1 }],
        },
        "batch-bad-ref",
      );
      expect(badRef.exitCode).toBe(1);
      expect(badRef.code).toBe("issue.not-found");
      expect(outboxCount(fixture, sandbox)).toBe(0);

      const unmarked = runBatch(
        sandbox,
        {
          version: 1,
          operations: [{ op: "triage", id: provider.unmarkedId, triage: { reason: "unmarked" }, expect: 1 }],
        },
        "batch-unmarked",
      );
      expect(unmarked.exitCode).toBe(1);
      expect(unmarked.code).toBe("issue.scope-refused");
      expect(outboxCount(fixture, sandbox)).toBe(0);

      const first = runBatch(
        sandbox,
        { version: 1, operations: [{ op: "triage", id: provider.existingId, triage: { reason: "first" }, expect: 1 }] },
        "batch-block-1",
      );
      expect(first.exitCode).toBe(0);
      const blocked = runBatch(
        sandbox,
        { version: 1, operations: [{ op: "triage", id: provider.otherId, triage: { reason: "second" }, expect: 1 }] },
        "batch-block-2",
      );
      expect(blocked.exitCode).toBe(1);
      expect(blocked.code).toBe("remote.dispatch-refused");
      expect(JSON.parse(blocked.result.stdout).details).toMatchObject({ aheadState: "enqueued" });
    }, 60_000);

    test(`${provider.name}: handles no-op results, padded milestone trim, and durable zero-item replay/conflict`, () => {
      const fixture = host(`${provider.name}-noop-milestone`);
      const sandbox = provider.prepare(fixture);
      expect(provider.observe(fixture, sandbox, 0).exitCode).toBe(0);

      const rev = revisionOf(sandbox);
      const paddedAssign = runBatch(
        sandbox,
        {
          version: 1,
          expectStore: rev,
          operations: [
            { op: "assign-milestone", id: provider.existingId, milestoneId: `  ${MILESTONE_ID}  `, reason: "padded", expect: 1 },
            { op: "occurrence", id: provider.existingId, occurrence: {
              sourceIdentity: "review:seed-existing",
              rootCauseKey: "remote.batch.existing",
              acceptanceKey: "remote.batch.existing.ok",
              occurrenceKey: "occ-seed-existing",
              sourceKind: "review",
              location: "packages/cli/test/remote-issue-batch.test.ts",
              observedBehavior: "Seeded issue for remote batch tests.",
              evidence: ["controlled host fixture"],
              discoveredAt: AT,
            }, expect: 2 },
          ],
        },
        "batch-padded-milestone",
      );
      expect(paddedAssign.exitCode).toBe(0);
      const assignResults = paddedAssign.data.results as Array<Record<string, unknown>>;
      expect(assignResults[0]).toMatchObject({ op: "assign-milestone", revision: 2, state: "enqueued" });
      expect(assignResults[1]).toMatchObject({ op: "occurrence", revision: 2, state: "confirmed" });

      const batchId = paddedAssign.data.batchId as string;
      const attemptId = paddedAssign.data.attemptId as string;
      const permit = sandbox.runJson([...REMOTE, "migrate-dispatch", "--harness", sandbox.harness, "--batch", batchId, "--next"]);
      expect(permit.exitCode).toBe(0);
      const receipt = provider.send(fixture, permit.data);
      const settled = sandbox.runJson([
        ...REMOTE,
        "migrate-receipt",
        "--harness",
        sandbox.harness,
        "--input",
        sandbox.writeJson("padded-receipt", { version: 1, batchId, attemptId, receipts: [receipt] }),
      ]);
      expect(settled.exitCode).toBe(0);
      expect(provider.observe(fixture, sandbox, revisionOf(sandbox)).exitCode).toBe(0);

      const shownAssigned = sandbox.runJson(["issue", "show", "--harness", sandbox.harness, "--id", EXISTING_REF]);
      expect(shownAssigned.exitCode).toBe(0);
      expect(shownAssigned.data).toMatchObject({ milestoneId: MILESTONE_ID, revision: 2 });

      const settledRev = revisionOf(sandbox);
      const noopManifest = {
        version: 1,
        expectStore: settledRev,
        operations: [
          { op: "assign-milestone", id: provider.existingId, milestoneId: `  ${MILESTONE_ID}  `, reason: "unchanged", expect: 2 },
          { op: "assign-milestone", id: provider.otherId, milestoneId: null, reason: "still-null", expect: 1 },
        ],
      };
      const countBefore = outboxCount(fixture, sandbox);
      const zeroFirst = runBatch(sandbox, noopManifest, "batch-zero-1");
      expect(zeroFirst.exitCode).toBe(0);
      expect(zeroFirst.data).toMatchObject({
        kind: "admitted",
        operationId: "batch-zero-1",
        replayed: false,
        batchId: null,
        attemptId: null,
        state: "confirmed",
        items: [],
      });
      const zeroResults = zeroFirst.data.results as Array<Record<string, unknown>>;
      expect(zeroResults.map((entry) => entry.state)).toEqual(["confirmed", "confirmed"]);
      expect(zeroResults[0]!.revision).toBe(2);
      expect(zeroResults[1]!.revision).toBe(1);
      expect(outboxCount(fixture, sandbox)).toBe(countBefore);

      const zeroReplay = runBatch(sandbox, noopManifest, "batch-zero-1");
      expect(zeroReplay.exitCode).toBe(0);
      expect(zeroReplay.data).toMatchObject({
        kind: "admitted",
        operationId: "batch-zero-1",
        replayed: true,
        batchId: null,
        attemptId: null,
        state: "confirmed",
        items: [],
      });

      const zeroConflict = runBatch(
        sandbox,
        {
          version: 1,
          operations: [{ op: "triage", id: provider.otherId, triage: { reason: "changed" }, expect: 1 }],
        },
        "batch-zero-1",
      );
      expect(zeroConflict.exitCode).toBe(1);
      expect(zeroConflict.code).toBe("remote.operation-conflict");
    }, 60_000);
  }
});
