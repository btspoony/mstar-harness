import { createHash } from "node:crypto";
import { afterEach, describe, expect, test } from "bun:test";
import { existsSync } from "node:fs";
import { DatabaseSync } from "node:sqlite";
import {
  REMOTE_PROJECT,
  RemoteCollaborationFixture,
  type RemoteSandbox,
  type SandboxCommand,
} from "./support/remote-collaboration-fixture";

const REMOTE = ["store", "collaboration", "remote"] as const;
const FIXTURE_REF = "mstar:issue:aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const AT = "2026-11-20T00:00:00.000Z";
const MOVE_OPERATION = "11111111-1111-4111-8111-111111111111";
const MARKED_ISSUE = "77777777-7777-4777-8777-777777777701";
const LEAVE_PAYLOAD = JSON.stringify({ reason: "leave the provider project" });
const CROSS_PAYLOAD = JSON.stringify({ reason: "cross to the provider" });

function markedRecord() {
  return {
    issueRef: FIXTURE_REF,
    head: ["3".repeat(64)],
    subject: {
      fields: {
        title: "Moving finding",
        kind: "bug",
        severity: "high",
        disposition: "open",
        impact: "A record must cross an authority with its history intact.",
        acceptance: "The destination carries the same reference and the same history counts.",
        owner: "fullstack-dev",
        registeredAt: AT,
        closedAt: null,
        closureNote: null,
        createdAt: AT,
        updatedAt: AT,
        revision: 2,
        milestoneId: null,
      },
      occurrences: [
        {
          eventId: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa1",
          occurrenceKey: "occ-move-1",
          sourceKind: "test",
          sourceIdentity: "review/move",
          rootCauseKey: "move.root",
          acceptanceKey: "move.accept",
          location: "packages/cli/test/cross-authority-move-remote.test.ts",
          observedBehavior: "The first observation.",
          evidence: ["controlled host fixture"],
          discoveredAt: AT,
          recordedAt: AT,
          imported: false,
        },
        {
          eventId: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa2",
          occurrenceKey: "occ-move-2",
          sourceKind: "test",
          sourceIdentity: "review/move",
          rootCauseKey: "move.root",
          acceptanceKey: "move.accept",
          location: "packages/cli/test/cross-authority-move-remote.test.ts",
          observedBehavior: "The second observation.",
          evidence: [],
          discoveredAt: AT,
          recordedAt: AT,
          imported: false,
        },
      ],
      transitions: [],
      relations: [],
      provenance: [
        {
          eventId: "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbb1",
          kind: "plan",
          target: "20261124-cross-authority-move",
          sourceHash: "4".repeat(64),
          origin: "scoped",
          legacyProject: "legacy-project",
          legacyBucket: "legacy-bucket",
          legacyEntryId: "legacy-entry",
          legacyJson: JSON.stringify({ legacyId: "legacy-1", title: "Imported finding", detailDoc: "legacy-doc" }),
          importedAt: AT,
        },
      ],
    },
  } as const;
}

function remoteHost(fixture: RemoteCollaborationFixture, name = "remote"): RemoteSandbox {
  fixture.seedRecord(MARKED_ISSUE, markedRecord());
  fixture.setIssues([{ issueId: MARKED_ISSUE, title: "Moving finding", status: "Todo", updatedAt: AT }]);
  const sandbox = fixture.sandbox(name);
  expect(sandbox.bind(fixture.verify()).exitCode).toBe(0);
  expect(sandbox.init().exitCode).toBe(0);
  expect(sandbox.observe(fixture.observe(REMOTE_PROJECT, 0)).exitCode).toBe(0);
  return sandbox;
}

function localHost(fixture: RemoteCollaborationFixture, name = "local"): RemoteSandbox {
  const sandbox = fixture.localSandbox(name);
  expect(sandbox.init().exitCode).toBe(0);
  return sandbox;
}

const generation = (sandbox: RemoteSandbox): unknown => sandbox.status().data.binding;
const laneOf = (fixture: RemoteCollaborationFixture, sandbox: RemoteSandbox): DatabaseSync => new DatabaseSync(fixture.cachePath(sandbox));

function laneGeneration(db: DatabaseSync): { storeId: string; epoch: number } {
  const row = db.prepare("select store_id as storeId, authority_epoch as epoch from collaboration_meta where id = 1").get() as { storeId?: unknown; epoch?: unknown } | undefined;
  if (typeof row?.storeId !== "string" || typeof row.epoch !== "number") throw new Error("the sandbox lane answered no store generation");
  return { storeId: row.storeId, epoch: row.epoch };
}

function moveGeneration(db: DatabaseSync, operationId: string, role: "source" | "destination"): { storeId: string; epoch: number } | null {
  const row = db.prepare("select source_store_id as storeId, source_epoch as epoch from issue_moves where operation_id = ? and role = ?").get(operationId, role) as { storeId?: unknown; epoch?: unknown } | undefined;
  if (row === undefined) return null;
  if (typeof row.storeId !== "string" || typeof row.epoch !== "number") throw new Error(`the ${role} ledger row of ${operationId} carries no generation`);
  return { storeId: row.storeId, epoch: row.epoch };
}

function withLane<T>(fixture: RemoteCollaborationFixture, sandbox: RemoteSandbox, fn: (db: DatabaseSync) => T): T {
  const db = laneOf(fixture, sandbox);
  try {
    return fn(db);
  } finally {
    db.close();
  }
}

function refusalDetails(command: SandboxCommand): Record<string, unknown> {
  try {
    const envelope = JSON.parse(command.result.stdout) as { details?: unknown };
    return typeof envelope.details === "object" && envelope.details !== null && !Array.isArray(envelope.details)
      ? (envelope.details as Record<string, unknown>)
      : {};
  } catch {
    return {};
  }
}

function moveCmd(
  sandbox: RemoteSandbox,
  opts: { id: string; to: string; payload?: string; expect?: string | number; expectStore?: string | number; opId?: string; input?: string; out?: string; discard?: boolean },
): SandboxCommand {
  const args = [
    "issue", "move",
    "--id", opts.id,
    "--to-authority", opts.to,
    "--payload", opts.payload ?? LEAVE_PAYLOAD,
    ...(opts.expect === undefined ? [] : ["--expect", String(opts.expect)]),
    ...(opts.expectStore === undefined ? [] : ["--expect-store", String(opts.expectStore)]),
    "--actor", "pm",
    "--operation-id", opts.opId ?? MOVE_OPERATION,
    ...(opts.input ? ["--input", opts.input] : []),
    ...(opts.out ? ["--out", opts.out] : []),
    ...(opts.discard ? ["--discard"] : []),
  ];
  return sandbox.runJson(args);
}

function settleOutbox(fixture: RemoteCollaborationFixture, sandbox: RemoteSandbox, operation: string, receiptName = "receipt"): { permit: { frozenRequest: { event: { change: { kind: string; issueRef: string; mstar: { fields: { disposition: string; revision: number } } } } } } } {
  const dispatch = sandbox.runJson([...REMOTE, "outbox-dispatch", "--harness", sandbox.harness, "--operation", operation]);
  expect(dispatch.exitCode).toBe(0);
  const receipt = fixture.send(dispatch.data.permit as never);
  const recorded = sandbox.runJson([...REMOTE, "outbox-receipt", "--harness", sandbox.harness, "--input", sandbox.writeJson(receiptName, receipt)]);
  expect(recorded.exitCode).toBe(0);
  expect(recorded.data.state).toBe("confirmed");
  return dispatch.data as ReturnType<typeof settleOutbox>;
}

function reobserve(source: RemoteSandbox, fixture: RemoteCollaborationFixture): SandboxCommand {
  let last = source.observe(fixture.observe(REMOTE_PROJECT, 0));
  if (last.exitCode === 0) return last;
  for (const revision of [1, 2, 3, 4, 5, 6]) {
    last = source.observe(fixture.observe(REMOTE_PROJECT, revision));
    if (last.exitCode === 0) return last;
  }
  return last;
}

function seedLocalIssue(
  sandbox: RemoteSandbox,
  opts: { title: string; severity?: string; sourceIdentity: string; rootCauseKey: string; acceptanceKey: string; occurrenceKey: string; opId: string; impact?: string; acceptance?: string; observedBehavior?: string },
): { id: string; ref: string; storeRevision: string } {
  const seeded = sandbox.runJson([
    "issue", "add",
    "--payload", JSON.stringify({
      title: opts.title,
      kind: "bug",
      severity: opts.severity ?? "high",
      impact: opts.impact ?? "i",
      acceptance: opts.acceptance ?? "a",
      sourceIdentity: opts.sourceIdentity,
      rootCauseKey: opts.rootCauseKey,
      acceptanceKey: opts.acceptanceKey,
      occurrenceKey: opts.occurrenceKey,
      sourceKind: "test",
      location: "packages/cli/test/cross-authority-move-remote.test.ts",
      observedBehavior: opts.observedBehavior ?? "observed",
      evidence: ["controlled host fixture"],
      discoveredAt: AT,
    }),
    "--actor", "pm",
    "--operation-id", opts.opId,
  ]);
  expect(seeded.result.stderr).toBe("");
  expect(seeded.exitCode).toBe(0);
  const id = String(seeded.data.issueId);
  const ref = String(sandbox.runJson(["issue", "show", "--id", id, "--harness", sandbox.harness]).data.issueRef);
  const storeRevision = String(sandbox.runJson(["issue", "list", "--harness", sandbox.harness]).data.storeRevision);
  return { id, ref, storeRevision };
}

function stageAndVerifyRemoteToLocal(fixture: RemoteCollaborationFixture, source: RemoteSandbox, destination: RemoteSandbox) {
  const requestPath = source.outPath("request");
  const staged = moveCmd(source, { id: FIXTURE_REF, to: fixture.localRepoKey, expect: 2, expectStore: 1, out: requestPath });
  expect(staged.result.stderr).toBe("");
  expect(staged.exitCode).toBe(0);
  expect(staged.data).toMatchObject({ phase: "staged", side: "source", issueRef: FIXTURE_REF });
  const stagedPath = destination.outPath("staged");
  const verified = moveCmd(destination, { id: FIXTURE_REF, to: fixture.localRepoKey, expectStore: 0, input: requestPath, out: stagedPath });
  expect(verified.result.stderr).toBe("");
  expect(verified.data).toMatchObject({ phase: "verified", side: "destination", issueRef: FIXTURE_REF });
  return { requestPath, stagedPath };
}

function requestTombstoneAndConfirm(fixture: RemoteCollaborationFixture, source: RemoteSandbox, stagedPath: string) {
  const tombstone = moveCmd(source, { id: FIXTURE_REF, to: fixture.localRepoKey, expect: 2, expectStore: 1, input: stagedPath });
  expect(tombstone.exitCode).toBe(1);
  expect(tombstone.code).toBe("remote.effect-pending");
  const details = refusalDetails(tombstone);
  const settled = settleOutbox(fixture, source, String(details.operationId), "receipt");
  return { details, settled };
}

describe("cross-authority move through two checkouts", () => {
  const fixtures: RemoteCollaborationFixture[] = [];

  function host(name: string): RemoteCollaborationFixture {
    const created = new RemoteCollaborationFixture(`cross-authority-move-${name}`);
    fixtures.push(created);
    return created;
  }

  afterEach(() => {
    for (const created of fixtures.splice(0)) created.dispose();
  });

  test("remote to local: the source tombstone is an obsolete replacement, confirmed before the destination admits", () => {
    const fixture = host("remote-to-local");
    fixture.publish(1);
    const source = remoteHost(fixture);
    const destination = localHost(fixture);

    const requestPath = source.outPath("request");
    const staged = moveCmd(source, { id: FIXTURE_REF, to: fixture.localRepoKey, expect: 2, expectStore: 1, out: requestPath });
    expect(staged.result.stderr).toBe("");
    expect(staged.exitCode).toBe(0);
    expect(staged.data).toMatchObject({ phase: "staged", side: "source", issueRef: FIXTURE_REF, out: requestPath });
    const request = source.readOut(requestPath);
    expect(request).toMatchObject({ version: 1, phase: "request", operationId: MOVE_OPERATION, issueRef: FIXTURE_REF, destinationAuthority: fixture.localRepoKey });
    const sourceGeneration = withLane(fixture, source, (db) => {
      const gen = laneGeneration(db);
      expect(request.sourceStoreId).toBe(gen.storeId);
      expect(request.sourceEpoch).toBe(gen.epoch);
      expect(moveGeneration(db, MOVE_OPERATION, "source")).toEqual(gen);
      return gen;
    });

    const blocked = source.runJson([
      "issue", "triage", "--id", FIXTURE_REF,
      "--payload", JSON.stringify({ reason: "mid-move edit", severity: "low" }),
      "--expect", "2", "--actor", "pm", "--operation-id", "22222222-2222-4222-8222-222222222222",
    ]);
    expect(blocked.exitCode).toBe(1);
    expect(blocked.code).toBe("issue.move-in-progress");

    const stagedPath = destination.outPath("staged");
    const verified = moveCmd(destination, { id: FIXTURE_REF, to: fixture.localRepoKey, expectStore: 0, input: requestPath, out: stagedPath });
    expect(verified.result.stderr).toBe("");
    expect(verified.exitCode).toBe(0);
    expect(verified.data).toMatchObject({ phase: "verified", side: "destination", issueRef: FIXTURE_REF });
    expect(destination.readOut(stagedPath)).toMatchObject({ phase: "staged", issueRef: FIXTURE_REF });

    const { details, settled } = requestTombstoneAndConfirm(fixture, source, stagedPath);
    expect(details).toMatchObject({ state: "enqueued" });
    expect(settled.permit.frozenRequest.event.change.kind).toBe("issue-replace");
    expect(settled.permit.frozenRequest.event.change.mstar.fields.disposition).toBe("obsolete");

    const switchPath = source.outPath("switch");
    const switched = moveCmd(source, { id: FIXTURE_REF, to: fixture.localRepoKey, expect: 2, expectStore: 1, input: stagedPath, out: switchPath });
    expect(switched.result.stderr).toBe("");
    expect(switched.exitCode).toBe(0);
    expect(switched.data).toMatchObject({ phase: "switched", side: "source" });
    expect(source.readOut(switchPath)).toMatchObject({ phase: "switch", issueRef: FIXTURE_REF });

    const admissionPath = destination.outPath("admission");
    const admitted = moveCmd(destination, { id: FIXTURE_REF, to: fixture.localRepoKey, expectStore: 0, input: switchPath, out: admissionPath });
    expect(admitted.result.stderr).toBe("");
    expect(admitted.exitCode).toBe(0);
    expect(admitted.data).toMatchObject({ phase: "switched", side: "destination", issueRef: FIXTURE_REF });
    expect(admitted.data.destinationIssueId).toBeTruthy();
    expect(withLane(fixture, destination, (db) => moveGeneration(db, MOVE_OPERATION, "destination"))).toEqual(sourceGeneration);

    const shown = destination.runJson(["issue", "show", "--id", String(admitted.data.destinationIssueId), "--harness", destination.harness]);
    expect(shown.exitCode).toBe(0);
    expect(shown.data).toMatchObject({ issueRef: FIXTURE_REF });
    expect(shown.data).not.toHaveProperty("projectMoves");
    expect((shown.data.occurrences as unknown[]).length).toBe(2);
    expect((shown.data.provenance as unknown[]).length).toBe(1);
    const provenance = (shown.data.provenance as Array<Record<string, unknown>>)[0]!;
    expect(JSON.parse(String(provenance.legacyJson)) as Record<string, unknown>).toMatchObject({ legacyId: "legacy-1" });
    expect(provenance.legacyProject).toBe("legacy-project");

    const published = moveCmd(source, { id: FIXTURE_REF, to: fixture.localRepoKey, expect: 2, expectStore: 1, input: admissionPath });
    expect(published.result.stderr).toBe("");
    expect(published.exitCode, published.result.stdout).toBe(0);
    expect(published.data).toMatchObject({ phase: "published", side: "source" });

    const terminalPath = source.outPath("terminal-request");
    const terminal = moveCmd(source, { id: FIXTURE_REF, to: fixture.localRepoKey, expect: 2, expectStore: 1, out: terminalPath });
    expect(terminal.result.stderr).toBe("");
    expect(terminal.exitCode).toBe(0);
    expect(terminal.data).toMatchObject({ phase: "published", document: null, out: null });
    expect(existsSync(terminalPath)).toBe(false);
    expect(generation(source)).toMatchObject({ state: "bound", generation: 1 });
  }, 240_000);

  test("a mismatched switch handoff discards the destination's own staged row, never the ledger as corrupt", () => {
    const fixture = host("destination-mismatch");
    fixture.publish(1);
    const source = remoteHost(fixture);
    const destination = localHost(fixture);
    const { stagedPath } = stageAndVerifyRemoteToLocal(fixture, source, destination);
    const tampered = destination.writeJson("tampered-switch", {
      ...destination.readOut(stagedPath),
      phase: "switch",
      stagedCounts: JSON.stringify({ occurrences: 9, issueTransitions: 0, provenance: 1, relations: 0, relationsLeftBehind: 0 }),
    });
    const refused = moveCmd(destination, { id: FIXTURE_REF, to: fixture.localRepoKey, expectStore: 0, input: tampered });
    expect(refused.exitCode).toBe(1);
    expect(refused.code).toBe("collaboration.operation-partial");
    expect(refused.message).toContain("counts");
    expect(refusalDetails(refused)).toMatchObject({ operation_id: MOVE_OPERATION, phase: "discarded" });
    withLane(fixture, destination, (lane) => {
      expect(lane.prepare("select phase from issue_moves where operation_id = ? and role = 'destination'").get(MOVE_OPERATION)).toEqual({ phase: "discarded" });
      expect(lane.prepare("select count(*) as n from issues where issue_ref = ?").get(FIXTURE_REF)).toEqual({ n: 0 });
    });
  }, 240_000);

  test("local to remote: one issue-create carrying the existing reference, and the source publishes after the receipt", () => {
    const fixture = host("local-to-remote");
    fixture.publish(1);
    const destination = remoteHost(fixture, "remote-destination");
    const source = localHost(fixture, "local-source");
    const remoteKey = fixture.repoKey;
    const { id: localId, ref: localRef, storeRevision } = seedLocalIssue(source, {
      title: "Local finding that leaves",
      impact: "A local record must carry its reference to a remote authority.",
      acceptance: "The provider holds the same reference after the move.",
      sourceIdentity: "review/local-move",
      rootCauseKey: "local.move.root",
      acceptanceKey: "local.move.accept",
      occurrenceKey: "occ-local-move",
      observedBehavior: "The record left its local authority.",
      opId: "33333333-3333-4333-8333-333333333333",
    });

    const requestPath = source.outPath("request");
    const staged = moveCmd(source, { id: localId, to: remoteKey, payload: CROSS_PAYLOAD, expect: 1, expectStore: storeRevision, out: requestPath });
    expect(staged.result.stderr).toBe("");
    expect(staged.exitCode).toBe(0);
    expect(staged.data).toMatchObject({ phase: "staged", side: "source", issueRef: localRef });
    const request = source.readOut(requestPath);
    expect(request).toMatchObject({ phase: "request", issueRef: localRef, destinationAuthority: remoteKey });
    const localGeneration = withLane(fixture, source, (db) => {
      const gen = laneGeneration(db);
      expect(request.sourceStoreId).toBe(gen.storeId);
      expect(request.sourceEpoch).toBe(gen.epoch);
      expect(moveGeneration(db, MOVE_OPERATION, "source")).toEqual(gen);
      return gen;
    });

    const blocked = source.runJson([
      "issue", "triage", "--id", localId,
      "--payload", JSON.stringify({ reason: "mid-move edit", severity: "low" }),
      "--expect", "1", "--actor", "pm", "--operation-id", "44444444-4444-4444-8444-444444444444",
    ]);
    expect(blocked.exitCode).toBe(1);
    expect(blocked.code).toBe("collaboration.operation-partial");
    expect(blocked.message).toContain("issue.move-in-progress");
    expect(blocked.message).toContain(MOVE_OPERATION);

    const pending = moveCmd(destination, { id: localRef, to: remoteKey, payload: CROSS_PAYLOAD, expectStore: 1, input: requestPath });
    expect(pending.result.stderr).toBe("");
    expect(pending.exitCode).toBe(1);
    expect(pending.code).toBe("remote.effect-pending");
    const settled = settleOutbox(fixture, destination, String(refusalDetails(pending).operationId));
    expect(settled.permit.frozenRequest.event.change.kind).toBe("issue-create");
    expect(settled.permit.frozenRequest.event.change.issueRef).toBe(localRef);
    expect(settled.permit.frozenRequest.event.change.mstar.fields.revision).toBe(2);

    const admissionPath = destination.outPath("admission");
    const admitted = moveCmd(destination, { id: localRef, to: remoteKey, payload: CROSS_PAYLOAD, expectStore: 1, input: requestPath, out: admissionPath });
    expect(admitted.result.stderr).toBe("");
    expect(admitted.exitCode).toBe(0);
    expect(admitted.data).toMatchObject({ phase: "switched", side: "destination", issueRef: localRef });
    expect(destination.readOut(admissionPath)).toMatchObject({ phase: "admission", issueRef: localRef });
    expect(withLane(fixture, destination, (db) => moveGeneration(db, MOVE_OPERATION, "destination"))).toEqual(localGeneration);

    const published = moveCmd(source, { id: localId, to: remoteKey, payload: CROSS_PAYLOAD, expect: 1, expectStore: storeRevision, input: admissionPath });
    expect(published.result.stderr).toBe("");
    expect(published.exitCode, published.result.stdout).toBe(0);
    expect(published.data).toMatchObject({ phase: "published", side: "source" });

    const terminalPath = source.outPath("terminal-request");
    const terminal = moveCmd(source, { id: localId, to: remoteKey, payload: CROSS_PAYLOAD, expect: 1, expectStore: storeRevision, out: terminalPath });
    expect(terminal.result.stderr).toBe("");
    expect(terminal.exitCode).toBe(0);
    expect(terminal.data).toMatchObject({ phase: "published", document: null, out: null });
    expect(existsSync(terminalPath)).toBe(false);
    expect(generation(destination)).toMatchObject({ state: "bound", generation: 1 });
  }, 240_000);

  test("a remote record with a live provider intent refuses to stage, and stages once the intent is abandoned", () => {
    const fixture = host("intent-pending");
    fixture.publish(1);
    const source = remoteHost(fixture);
    const destination = localHost(fixture);
    const triage = source.runJson([
      "issue", "triage", "--id", FIXTURE_REF,
      "--payload", JSON.stringify({ reason: "reclassified before the move", severity: "low" }),
      "--expect", "2", "--actor", "pm", "--operation-id", "22222222-2222-4222-8222-222222222222",
    ]);
    expect(triage.exitCode).toBe(1);
    expect(triage.code).toBe("remote.effect-pending");
    const triageOperation = String(refusalDetails(triage).operationId);

    const requestPath = source.outPath("request");
    const refused = moveCmd(source, { id: FIXTURE_REF, to: fixture.localRepoKey, expect: 2, expectStore: 1, out: requestPath });
    expect(refused.exitCode).toBe(1);
    expect(refused.code).toBe("remote.effect-pending");
    const details = refusalDetails(refused);
    expect(details).toMatchObject({ issue_ref: FIXTURE_REF, pending_intents: 1, operationId: triageOperation, state: "enqueued" });
    expect(String(details.recovery)).toContain("outbox-abandon");
    expect(existsSync(requestPath)).toBe(false);

    const abandoned = source.runJson([...REMOTE, "outbox-abandon", "--harness", source.harness, "--operation", triageOperation, "--reason", "superseded by the move"]);
    expect(abandoned.result.stderr).toBe("");
    expect(abandoned.exitCode).toBe(0);
    expect(abandoned.data.state).toBe("abandoned");

    const staged = moveCmd(source, { id: FIXTURE_REF, to: fixture.localRepoKey, expect: 2, expectStore: 1, out: requestPath });
    expect(staged.result.stderr).toBe("");
    expect(staged.exitCode).toBe(0);
    expect(staged.data).toMatchObject({ phase: "staged", side: "source", issueRef: FIXTURE_REF });
    expect(source.readOut(requestPath)).toMatchObject({ phase: "request", issueRef: FIXTURE_REF });
    const verified = moveCmd(destination, { id: FIXTURE_REF, to: fixture.localRepoKey, expectStore: 0, input: requestPath });
    expect(verified.result.stderr).toBe("");
    expect(verified.exitCode).toBe(0);
    expect(verified.data).toMatchObject({ phase: "verified", side: "destination" });
  }, 240_000);

  test("a remote to remote move still refuses collaboration.mode-unavailable", () => {
    const fixture = host("remote-to-remote");
    fixture.publish(1);
    const second = fixture.sandbox("second-remote");
    expect(second.bind(fixture.verify()).exitCode).toBe(0);
    expect(second.init().exitCode).toBe(0);
    const source = remoteHost(fixture, "first-remote");
    expect(second.status().exitCode).toBe(0);
    const refused = moveCmd(source, { id: FIXTURE_REF, to: fixture.repoKey, payload: JSON.stringify({ reason: "should refuse" }), expect: 2, expectStore: 1 });
    expect(refused.exitCode).toBe(1);
    expect(refused.code).toBe("collaboration.mode-unavailable");
  }, 240_000);

  test("an admission that arrives before the source switched is refused, leaving the provider record and the move intact", () => {
    const fixture = host("early-admission");
    fixture.publish(1);
    const source = remoteHost(fixture);
    const destination = localHost(fixture);
    const { stagedPath } = stageAndVerifyRemoteToLocal(fixture, source, destination);
    const forged = source.writeJson("forged-admission", {
      ...destination.readOut(stagedPath),
      phase: "admission",
      destinationIssueId: "66666666-6666-4666-8666-666666666666",
    });
    const refused = moveCmd(source, { id: FIXTURE_REF, to: fixture.localRepoKey, expect: 2, expectStore: 1, input: forged });
    expect(refused.exitCode).toBe(1);
    expect(refused.code).toBe("collaboration.move-phase-invalid");
    const tombstone = moveCmd(source, { id: FIXTURE_REF, to: fixture.localRepoKey, expect: 2, expectStore: 1, input: source.writeJson("staged", destination.readOut(stagedPath)) });
    expect(tombstone.exitCode).toBe(1);
    expect(tombstone.code).toBe("remote.effect-pending");
  }, 240_000);

  test.each([
    {
      name: "unadmitted-admission",
      opId: "55555555-5555-4555-8555-555555555555",
      title: "Local record facing a forged admission",
      extra: {},
      file: "forged-admission",
    },
    {
      name: "forged-confirmation",
      opId: "55555555-5555-4555-8555-555555555556",
      title: "Local record facing a fabricated confirmation",
      extra: { destinationIssueId: "88888888-8888-4888-8888-888888888888" },
      file: "forged-confirmation",
    },
  ])("forged admission ($name) never deletes the local source record", ({ name, opId, title, extra, file }) => {
    const fixture = host(name);
    fixture.publish(1);
    const destination = remoteHost(fixture, "remote-destination");
    const source = localHost(fixture, "local-source");
    const remoteKey = fixture.repoKey;
    const { id: localId, ref: localRef, storeRevision } = seedLocalIssue(source, {
      title,
      sourceIdentity: `review/${name}`,
      rootCauseKey: `${name}.root`,
      acceptanceKey: `${name}.accept`,
      occurrenceKey: `occ-${name}`,
      opId,
    });
    const requestPath = source.outPath("request");
    expect(moveCmd(source, { id: localId, to: remoteKey, payload: CROSS_PAYLOAD, expect: 1, expectStore: storeRevision, out: requestPath }).data).toMatchObject({ phase: "staged" });
    const forged = source.writeJson(file, { ...source.readOut(requestPath), phase: "admission", ...extra });
    const refused = moveCmd(source, { id: localId, to: remoteKey, payload: CROSS_PAYLOAD, expect: 1, expectStore: storeRevision, input: forged });
    expect(refused.exitCode).toBe(1);
    expect(refused.code).toBe("collaboration.move-phase-invalid");
    const shown = source.runJson(["issue", "show", "--id", localId, "--harness", source.harness]);
    expect(shown.exitCode).toBe(0);
    expect(shown.data).toMatchObject({ id: localId, issueRef: localRef, revision: 1 });
    expect(destination.status().exitCode).toBe(0);
  }, 240_000);

  test("a replay under the same operation id without a handoff is bound to the request it recorded", () => {
    const fixture = host("unbound-replay");
    fixture.publish(1);
    const source = remoteHost(fixture);
    expect(moveCmd(source, { id: FIXTURE_REF, to: fixture.localRepoKey, expect: 2, expectStore: 1, out: source.outPath("request") }).exitCode).toBe(0);
    const unbound = moveCmd(source, { id: "mstar:issue:ffffffff-ffff-4fff-8fff-ffffffffffff", to: fixture.localRepoKey, expect: 2, expectStore: 1, out: source.outPath("second-request") });
    expect(unbound.exitCode).toBe(1);
    expect(unbound.code).toBe("store.operation-conflict");
  }, 240_000);

  test("a handoff from another operation is refused, never acted on", () => {
    const fixture = host("foreign-handoff");
    const destination = localHost(fixture);
    const foreign = destination.writeJson("foreign", {
      version: 1,
      phase: "request",
      operationId: "99999999-9999-4999-8999-999999999999",
      issueRef: FIXTURE_REF,
      sourceAuthority: "github.com/other/authority",
      destinationAuthority: fixture.localRepoKey,
      actor: "pm",
      reason: "a foreign document",
      payloadJson: "{}",
      payloadDigest: "0".repeat(64),
      stagedCounts: "{}",
      sourceStoreId: "store-one",
      sourceEpoch: 1,
      sourceIssueId: null,
      destinationIssueId: null,
    });
    const refused = moveCmd(destination, { id: FIXTURE_REF, to: fixture.localRepoKey, payload: JSON.stringify({ reason: "carry my move" }), expectStore: 0, input: foreign });
    expect(refused.exitCode).toBe(1);
    expect(["remote.input-invalid", "store.operation-conflict"]).toContain(String(refused.code));
  }, 120_000);

  test("a remote source stage compares the caller's bases against the observation it froze", () => {
    const fixture = host("remote-source-base");
    fixture.publish(1);
    const source = remoteHost(fixture);
    const staleRevision = moveCmd(source, { id: FIXTURE_REF, to: fixture.localRepoKey, expect: 9, expectStore: 1, out: source.outPath("stale-revision") });
    expect(staleRevision.exitCode).toBe(1);
    expect(staleRevision.code).toBe("issue.revision-conflict");
    const staleStore = moveCmd(source, { id: FIXTURE_REF, to: fixture.localRepoKey, expect: 2, expectStore: 9, out: source.outPath("stale-store") });
    expect(staleStore.exitCode).toBe(1);
    expect(staleStore.code).toBe("milestone.revision-conflict");
    expect(existsSync(source.outPath("stale-store"))).toBe(false);
    const staged = moveCmd(source, { id: FIXTURE_REF, to: fixture.localRepoKey, expect: 2, expectStore: 1, out: source.outPath("request") });
    expect(staged.result.stderr).toBe("");
    expect(staged.exitCode).toBe(0);
    expect(staged.data).toMatchObject({ phase: "staged", side: "source" });
  }, 240_000);

  test("a destination that already holds the finding identity refuses before the source can tombstone", () => {
    const fixture = host("destination-collision");
    fixture.publish(1);
    const source = remoteHost(fixture);
    const destination = localHost(fixture);
    const { storeRevision: destStoreRev } = seedLocalIssue(destination, {
      title: "Already admitted here",
      severity: "low",
      sourceIdentity: "review/move",
      rootCauseKey: "move.root",
      acceptanceKey: "move.accept",
      occurrenceKey: "occ-collision",
      observedBehavior: "the finding is already here",
      opId: "66666666-6666-4666-8666-666666666662",
    });
    const requestPath = source.outPath("request");
    expect(moveCmd(source, { id: FIXTURE_REF, to: fixture.localRepoKey, expect: 2, expectStore: 1, out: requestPath }).data).toMatchObject({ phase: "staged" });
    const stagedPath = destination.outPath("staged");
    const refused = moveCmd(destination, { id: FIXTURE_REF, to: fixture.localRepoKey, expectStore: destStoreRev, input: requestPath, out: stagedPath });
    expect(refused.exitCode).toBe(1);
    expect(refused.code).toBe("issue.ambiguous-identity");
    expect(existsSync(stagedPath)).toBe(false);
    expect(withLane(fixture, source, (db) => db.prepare("select phase from issue_moves where operation_id = ? and role = 'source'").get(MOVE_OPERATION))).toEqual({ phase: "staged" });
  }, 240_000);

  test("a staged two-checkout exchange is released by a discard on each side", () => {
    const fixture = host("exchange-discard");
    fixture.publish(1);
    const source = remoteHost(fixture);
    const destination = localHost(fixture);
    const { requestPath } = stageAndVerifyRemoteToLocal(fixture, source, destination);
    const destinationDiscard = moveCmd(destination, { id: FIXTURE_REF, to: fixture.localRepoKey, expect: 2, discard: true });
    expect(destinationDiscard.result.stderr).toBe("");
    expect(destinationDiscard.exitCode).toBe(0);
    expect(destinationDiscard.data).toMatchObject({ phase: "discarded" });
    const replayedStage = moveCmd(destination, { id: FIXTURE_REF, to: fixture.localRepoKey, expectStore: 0, input: requestPath });
    expect(replayedStage.exitCode).toBe(1);
    expect(replayedStage.code).toBe("collaboration.move-phase-invalid");
    const sourceDiscard = moveCmd(source, { id: FIXTURE_REF, to: fixture.localRepoKey, expect: 2, discard: true });
    expect(sourceDiscard.result.stderr).toBe("");
    expect(sourceDiscard.exitCode).toBe(0);
    expect(sourceDiscard.data).toMatchObject({ phase: "discarded" });
    const replay = moveCmd(source, { id: FIXTURE_REF, to: fixture.localRepoKey, expect: 2, expectStore: 1, out: source.outPath("after-discard") });
    expect(replay.exitCode).toBe(0);
    expect(replay.data).toMatchObject({ phase: "discarded", document: null, out: null });
  }, 240_000);

  test("--discard refuses the exchange's handoff flags instead of dropping them", () => {
    const fixture = host("discard-handoff-flags");
    fixture.publish(1);
    const source = remoteHost(fixture);
    const requestPath = source.outPath("request");
    expect(moveCmd(source, { id: FIXTURE_REF, to: fixture.localRepoKey, expect: 2, expectStore: 1, out: requestPath }).data).toMatchObject({ phase: "staged" });
    const withOut = source.outPath("discarded-out");
    const refusedOut = moveCmd(source, { id: FIXTURE_REF, to: fixture.localRepoKey, expect: 2, discard: true, out: withOut });
    expect(refusedOut.exitCode).toBe(1);
    expect(refusedOut.code).toBe("issue.scope-refused");
    expect(existsSync(withOut)).toBe(false);
    const refusedInput = moveCmd(source, { id: FIXTURE_REF, to: fixture.localRepoKey, expect: 2, discard: true, input: requestPath });
    expect(refusedInput.exitCode).toBe(1);
    expect(refusedInput.code).toBe("issue.scope-refused");
    const discarded = moveCmd(source, { id: FIXTURE_REF, to: fixture.localRepoKey, expect: 2, discard: true });
    expect(discarded.exitCode).toBe(0);
    expect(discarded.data).toMatchObject({ phase: "discarded" });
  }, 240_000);

  test("a confirmed tombstone is restored by the source discard, so a cancelled exchange never strands the record", () => {
    const fixture = host("discard-after-tombstone");
    fixture.publish(1);
    const source = remoteHost(fixture);
    const destination = localHost(fixture);
    const { stagedPath } = stageAndVerifyRemoteToLocal(fixture, source, destination);
    requestTombstoneAndConfirm(fixture, source, stagedPath);
    expect(reobserve(source, fixture).exitCode).toBe(0);
    const discard = moveCmd(source, { id: FIXTURE_REF, to: fixture.localRepoKey, expect: 2, discard: true });
    expect(discard.exitCode).toBe(1);
    expect(discard.code).toBe("remote.effect-pending");
    const restoreSettled = settleOutbox(fixture, source, String(refusalDetails(discard).operationId), "restore-receipt");
    expect(restoreSettled.permit.frozenRequest.event.change.kind).toBe("issue-replace");
    expect(restoreSettled.permit.frozenRequest.event.change.mstar.fields.disposition).toBe("open");
    expect(reobserve(source, fixture).exitCode).toBe(0);
    const released = moveCmd(source, { id: FIXTURE_REF, to: fixture.localRepoKey, expect: 2, discard: true });
    expect(released.result.stderr).toBe("");
    expect(released.exitCode).toBe(0);
    expect(released.data).toMatchObject({ phase: "discarded" });
    const replay = moveCmd(source, { id: FIXTURE_REF, to: fixture.localRepoKey, expect: 2, expectStore: 1, out: source.outPath("after-restore") });
    expect(replay.exitCode).toBe(0);
    expect(replay.data).toMatchObject({ phase: "discarded", document: null, out: null });
  }, 240_000);

  test("discovery publishes the exchange handoff document the move verbs accept", () => {
    const fixture = host("move-handoff-schema");
    const sandbox = localHost(fixture);
    const described = sandbox.runJson(["schema", "--command", "issue.move"]);
    expect(described.exitCode).toBe(0);
    const schemas = (described.data.descriptor as { payloadSchemas: Record<string, { properties?: Record<string, { enum?: unknown[] }> }> }).payloadSchemas;
    expect(Object.keys(schemas)).toContain("inputDocument");
    expect(schemas.inputDocument?.properties?.route?.enum).toEqual(["local-remote", "remote-local", "remote-unknown"]);
  }, 240_000);

  test("a remote move after a selector rollover reads only the admitted generation's observations", () => {
    const fixture = host("rollover-move");
    fixture.publish(1);
    const source = remoteHost(fixture);
    const destination = localHost(fixture);
    fixture.publish(2);
    expect(source.bind(fixture.verify()).exitCode).toBe(0);
    expect(source.observe(fixture.observe(REMOTE_PROJECT, 0)).exitCode).toBe(0);
    stageAndVerifyRemoteToLocal(fixture, source, destination);
    expect(generation(source)).toMatchObject({ state: "bound", generation: 2 });
  }, 240_000);

  test("a remote destination stage after a selector rollover compares the admitted generation", () => {
    const fixture = host("rollover-destination");
    fixture.publish(1);
    const destination = remoteHost(fixture, "remote-destination");
    const source = localHost(fixture, "local-source");
    const remoteKey = fixture.repoKey;
    const { id: localId, ref: localRef, storeRevision } = seedLocalIssue(source, {
      title: "Local finding that leaves",
      sourceIdentity: "review/local-move",
      rootCauseKey: "local.move.root",
      acceptanceKey: "local.move.accept",
      occurrenceKey: "occ-local-move",
      opId: "33333333-3333-4333-8333-333333333333",
    });
    const requestPath = source.outPath("request");
    expect(moveCmd(source, { id: localId, to: remoteKey, payload: CROSS_PAYLOAD, expect: 1, expectStore: storeRevision, out: requestPath }).data).toMatchObject({ phase: "staged" });
    fixture.publish(2);
    expect(destination.bind(fixture.verify()).exitCode).toBe(0);
    expect(destination.observe(fixture.observe(REMOTE_PROJECT, 0)).exitCode).toBe(0);
    const pending = moveCmd(destination, { id: localRef, to: remoteKey, payload: CROSS_PAYLOAD, expectStore: 1, input: requestPath });
    expect(pending.exitCode).toBe(1);
    expect(pending.code).toBe("remote.effect-pending");
  }, 240_000);

  test("a restored source refuses the staged-handoff replay that would publish a duplicate", () => {
    const fixture = host("restore-then-replay");
    fixture.publish(1);
    const source = remoteHost(fixture);
    const destination = localHost(fixture);
    const { stagedPath } = stageAndVerifyRemoteToLocal(fixture, source, destination);
    requestTombstoneAndConfirm(fixture, source, stagedPath);
    expect(reobserve(source, fixture).exitCode).toBe(0);
    const discard = moveCmd(source, { id: FIXTURE_REF, to: fixture.localRepoKey, expect: 2, discard: true });
    expect(discard.exitCode).toBe(1);
    settleOutbox(fixture, source, String(refusalDetails(discard).operationId), "restore-receipt");
    expect(reobserve(source, fixture).exitCode).toBe(0);

    const switchPath = source.outPath("switch-after-restore");
    const replayed = moveCmd(source, { id: FIXTURE_REF, to: fixture.localRepoKey, expect: 2, expectStore: 1, input: stagedPath, out: switchPath });
    expect(replayed.exitCode).toBe(1);
    expect(replayed.code).toBe("collaboration.move-phase-invalid");
    expect(existsSync(switchPath)).toBe(false);
    expect(withLane(fixture, source, (db) => db.prepare("select phase from issue_moves where operation_id = ? and role = 'source'").get(MOVE_OPERATION))).toEqual({ phase: "verified" });
    expect(moveCmd(source, { id: FIXTURE_REF, to: fixture.localRepoKey, expect: 2, discard: true }).data).toMatchObject({ phase: "discarded" });
  }, 240_000);

  test("an abandoned unsent restore is re-frozen by the discard instead of stranding the closed record", () => {
    const fixture = host("abandoned-restore");
    fixture.publish(1);
    const source = remoteHost(fixture);
    const destination = localHost(fixture);
    const { stagedPath } = stageAndVerifyRemoteToLocal(fixture, source, destination);
    requestTombstoneAndConfirm(fixture, source, stagedPath);
    expect(reobserve(source, fixture).exitCode).toBe(0);

    const discard = moveCmd(source, { id: FIXTURE_REF, to: fixture.localRepoKey, expect: 2, discard: true });
    expect(discard.exitCode).toBe(1);
    const restoreOperation = String(refusalDetails(discard).operationId);
    expect(source.runJson([...REMOTE, "outbox-abandon", "--harness", source.harness, "--operation", restoreOperation, "--reason", "restore never sent"]).data.state).toBe("abandoned");

    const reissued = moveCmd(source, { id: FIXTURE_REF, to: fixture.localRepoKey, expect: 2, discard: true });
    expect(reissued.exitCode).toBe(1);
    expect(reissued.code).toBe("remote.effect-pending");
    const secondAttempt = String(refusalDetails(reissued).operationId);
    expect(secondAttempt).not.toBe(restoreOperation);

    const replayedWhileLive = moveCmd(source, { id: FIXTURE_REF, to: fixture.localRepoKey, expect: 2, expectStore: 1, input: stagedPath });
    expect(replayedWhileLive.exitCode).toBe(1);
    expect(replayedWhileLive.code).toBe("remote.effect-pending");
    const liveDetails = refusalDetails(replayedWhileLive);
    expect(liveDetails.operationId).toBe(secondAttempt);
    expect(String(liveDetails.recovery)).toContain("outbox-dispatch");
    expect(String(liveDetails.recovery)).toContain(secondAttempt);
    expect(String(liveDetails.recovery)).not.toContain("reviewed resolution");
    expect(String(liveDetails.recovery)).not.toContain("competing record");

    settleOutbox(fixture, source, secondAttempt, "restore-receipt-2");
    expect(reobserve(source, fixture).exitCode).toBe(0);
    expect(moveCmd(source, { id: FIXTURE_REF, to: fixture.localRepoKey, expect: 2, discard: true }).data).toMatchObject({ phase: "discarded" });
  }, 240_000);

  test("a carried copy that prepends an observation refuses admission instead of changing identity", () => {
    const fixture = host("carried-identity");
    fixture.publish(1);
    const source = remoteHost(fixture);
    const destination = localHost(fixture);
    const { stagedPath } = stageAndVerifyRemoteToLocal(fixture, source, destination);
    requestTombstoneAndConfirm(fixture, source, stagedPath);
    const switchPath = source.outPath("switch");
    expect(moveCmd(source, { id: FIXTURE_REF, to: fixture.localRepoKey, expect: 2, expectStore: 1, input: stagedPath, out: switchPath }).data).toMatchObject({ phase: "switched" });

    const handoff = source.readOut(switchPath) as Record<string, unknown>;
    const copy = JSON.parse(String(handoff.payloadJson)) as { occurrences: Array<Record<string, unknown>> };
    copy.occurrences.unshift({
      occurrence_key: "occ-move-prepended",
      source_kind: "test",
      source_identity: "review/another",
      root_cause_key: "another.root",
      acceptance_key: "another.accept",
      location: "packages/cli/test/cross-authority-move-remote.test.ts",
      observed_behavior: "A repair-supplied earlier observation.",
      evidence_json: "[]",
      discovered_at: AT,
      recorded_at: AT,
      imported: 0,
    });
    const payloadJson = JSON.stringify(copy);
    const counts = JSON.parse(String(handoff.stagedCounts)) as Record<string, number>;
    counts.occurrences = copy.occurrences.length;
    const tampered = destination.writeJson("tampered-switch-identity", {
      ...handoff,
      payloadJson,
      payloadDigest: createHash("sha256").update(payloadJson, "utf8").digest("hex"),
      stagedCounts: JSON.stringify(counts),
    });
    const refused = moveCmd(destination, { id: FIXTURE_REF, to: fixture.localRepoKey, expectStore: 0, input: tampered });
    expect(refused.exitCode).toBe(1);
    expect(refused.code).toBe("collaboration.operation-partial");
    withLane(fixture, destination, (lane) => {
      expect(lane.prepare("select count(*) as n from issues").get()).toEqual({ n: 0 });
      expect(lane.prepare("select phase from issue_moves where operation_id = ? and role = 'destination'").get(MOVE_OPERATION)).toEqual({ phase: "discarded" });
    });
  }, 240_000);
});
