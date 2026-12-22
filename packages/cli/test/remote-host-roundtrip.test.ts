/** see packages/cli/test/remote-host-roundtrip.test.ts - The complete host-mediated round trip and explicit adoption, at the shipped boundary. Every step runs the BUILT CLI as a subprocess in a sandbox with its own workspace and `HOME`; the provider state lives in this test runner and only the normalized bind, observation, send and lookup documents cross into the CLI. The assertions are the durable facts an operator recovers from — states, identities, receipt outcomes and refusal codes — never a byte digest, a snapshot text or a provider client. The lane: select and bind, observe a populated provider (portable project, milestone and one marked finding with occurrences, transitions, relations and provenance) beside an unmarked issue of the SAME title, refuse every non-strict adoption, adopt only the exact unmarked provider UUID, obtain exactly one send permit, record the provider's answer, re-observe and read the finding by its new `IssueRef`. The negatives run at the same host boundary: a lost response, a competing effect, and a stale base. */
import { DatabaseSync } from "node:sqlite";
import { afterEach, describe, expect, test } from "bun:test";
import { remoteEventHead, type RemoteEvent } from "@mstar-harness/engine/collaboration";
import {
  FIXTURE_ISSUE_ID,
  GITHUB_FIXTURE_ISSUE_ID,
  GITHUB_REMOTE_PROJECT,
  REMOTE_PROJECT,
  RemoteCollaborationFixture,
  type GitHubFixtureProject,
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
const SHARED_TITLE = "Shared provider title";
const MARKED_ISSUE_ID = "77777777-7777-4777-8777-777777777701";
const MARKED_ISSUE_REF = "mstar:issue:77777777-7777-4777-8777-777777777702";
const RELATED_REF = "mstar:issue:99999999-9999-4999-8999-999999999999";
const MILESTONE_ID = "milestone-roundtrip";

const ADOPT_OPERATION = "44444444-4444-4444-8444-444444444441";
const REFUSED_OPERATION = "44444444-4444-4444-8444-444444444442";
const REFUSED_TITLE_OPERATION = "44444444-4444-4444-8444-444444444446";
const REFUSED_PROJECT_OPERATION = "44444444-4444-4444-8444-444444444447";
const MARKED_OPERATION = "44444444-4444-4444-8444-444444444443";
const LOST_OPERATION = "44444444-4444-4444-8444-444444444444";
const CONFLICT_OPERATION = "44444444-4444-4444-8444-444444444445";

const PROVIDER_ISSUES = [
  { issueId: MARKED_ISSUE_ID, title: SHARED_TITLE, status: "Todo", updatedAt: AT },
  { issueId: FIXTURE_ISSUE_ID, title: SHARED_TITLE, status: "Todo", updatedAt: AT },
] as const;

/** see packages/cli/test/remote-host-roundtrip.test.ts - The extension history the provider already holds for the marked finding. A traversal must materialize it (milestone, occurrence, transition, relation, provenance), so the stock fixture's empty history fields alone would not prove the reconstruction. */
const MARKED_RECORD: ProviderIssueRecord = {
  issueRef: MARKED_ISSUE_REF,
  head: ["2".repeat(64)],
  subject: {
    fields: {
      title: SHARED_TITLE,
      kind: "bug",
      severity: "high",
      disposition: "open",
      impact: "A provider traversal must carry the whole extension history.",
      acceptance: "The observation materializes the milestone and the issue history.",
      owner: "fullstack-dev",
      registeredAt: AT,
      closedAt: null,
      closureNote: null,
      createdAt: AT,
      updatedAt: AT,
      revision: 1,
      milestoneId: MILESTONE_ID,
    },
    occurrences: [
      {
        eventId: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa",
        occurrenceKey: "occurrence-prior",
        sourceKind: "review",
        sourceIdentity: "review:prior",
        rootCauseKey: "remote.roundtrip.history",
        acceptanceKey: "remote.roundtrip.history.carried",
        location: "packages/cli/test/remote-host-roundtrip.test.ts",
        observedBehavior: "The prior finding was reconstructed from the provider.",
        evidence: ["controlled host fixture"],
        discoveredAt: AT,
        recordedAt: AT,
        imported: false,
      },
    ],
    transitions: [
      {
        eventId: "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb",
        fromDisposition: "resolved",
        toDisposition: "open",
        actor: "project-manager",
        occurredAt: AT,
        recordedAt: AT,
        reason: "Reopened by review",
        evidence: { reason: "Reopened by review", scope: null, references: [], canonicalIssueId: null, alignmentRef: null },
        issueRevision: 1,
        imported: false,
      },
    ],
    relations: [{ relation: "related", target: RELATED_REF }],
    provenance: [
      {
        eventId: "cccccccc-cccc-4ccc-8ccc-cccccccccccc",
        kind: "plan",
        target: "20261123-remote-host-lane",
        sourceHash: "3".repeat(64),
        origin: "scoped",
        legacyProject: null,
        legacyBucket: null,
        legacyEntryId: null,
        legacyRecord: null,
        importedAt: null,
      },
    ],
  },
};

const PROJECT_DOCUMENT = {
  milestones: [
    {
      milestoneId: MILESTONE_ID,
      name: "Round-trip delivery",
      effortSessions: 3,
      status: "active",
      ordinal: 0,
      revision: 1,
      createdAt: AT,
      updatedAt: AT,
    },
  ],
} as const;

function adoptionDocument(operation: string): Record<string, unknown> {
  return {
    version: 1,
    kind: "new",
    capture: {
      kind: "bug",
      severity: "high",
      impact: "A native provider issue must become an MStar finding through one explicit adoption.",
      acceptance: "The adopted finding maps to the exact provider issue it was adopted from.",
      sourceIdentity: `review:${operation}`,
      rootCauseKey: "remote.roundtrip.adoption",
      acceptanceKey: "remote.roundtrip.adoption.proven",
      occurrenceKey: `occurrence-${operation}`,
      sourceKind: "review",
      location: "remote-host-roundtrip.test.ts",
      observedBehavior: "The host adopted one observed, unmarked provider issue.",
      evidence: ["controlled host fixture"],
      discoveredAt: new Date().toISOString(),
    },
  };
}

function prepareHost(fixture: RemoteCollaborationFixture): RemoteSandbox {
  fixture.publish(1);
  fixture.setIssues(PROVIDER_ISSUES);
  fixture.setProjectDocument(PROJECT_DOCUMENT);
  fixture.seedRecord(MARKED_ISSUE_ID, MARKED_RECORD);
  const sandbox = fixture.sandbox("host");
  expect(sandbox.status().data.binding).toMatchObject({ state: "unbound" });
  expect(sandbox.bind(fixture.verify()).exitCode).toBe(0);
  expect(sandbox.init().exitCode).toBe(0);
  return sandbox;
}

function revisionOf(sandbox: RemoteSandbox): number {
  const status = sandbox.status();
  const project = status.data.project;
  if (typeof project !== "object" || project === null || !("revision" in project) || typeof project.revision !== "number") {
    throw new Error(`roundtrip: status reported no revision: ${status.result.stderr}`);
  }
  return project.revision;
}

function observeAt(fixture: RemoteCollaborationFixture, sandbox: RemoteSandbox, revision: number): SandboxCommand {
  return sandbox.observe(fixture.observe(REMOTE_PROJECT, revision));
}

function refreshHost(fixture: RemoteCollaborationFixture, sandbox: RemoteSandbox): void {
  expect(observeAt(fixture, sandbox, revisionOf(sandbox)).exitCode).toBe(0);
}

function adopt(
  sandbox: RemoteSandbox,
  operation: string,
  issueId: string,
  document: unknown = adoptionDocument(operation),
): SandboxCommand {
  return sandbox.runJson([
    ...REMOTE, "adopt-issue",
    "--harness", sandbox.harness,
    "--issue", issueId,
    "--operation", operation,
    "--input", sandbox.writeJson("adopt", document),
  ]);
}

function dispatch(sandbox: RemoteSandbox, operation: string): SandboxCommand {
  return sandbox.runJson([...REMOTE, "outbox-dispatch", "--harness", sandbox.harness, "--operation", operation]);
}

function receipt(sandbox: RemoteSandbox, document: unknown): SandboxCommand {
  return sandbox.runJson([...REMOTE, "outbox-receipt", "--harness", sandbox.harness, "--input", sandbox.writeJson("receipt", document)]);
}

describe("remote host round trip", () => {
  const hosts: RemoteCollaborationFixture[] = [];

  function host(name: string): RemoteCollaborationFixture {
    const created = new RemoteCollaborationFixture(`remote-roundtrip-${name}`);
    hosts.push(created);
    return created;
  }

  afterEach(() => {
    for (const created of hosts.splice(0)) created.dispose();
  });

  test("the host cycle observes populated history, refuses every non-strict adoption, adopts once and reads it back", () => {
    const fixture = host("cycle");
    const sandbox = prepareHost(fixture);
    const cli = (args: readonly string[]) => sandbox.runJson(args);

    const observed = observeAt(fixture, sandbox, 0);
    expect(observed.exitCode).toBe(0);
    expect(observed.data).toMatchObject({ revision: 1, completeness: "complete" });
    expect(cli([...REMOTE, "status", "--harness", sandbox.harness]).data).toMatchObject({
      available: true,
      binding: { state: "bound", generation: 1 },
    });

    const retired = cli(["roadmap", "show", "--harness", sandbox.harness]);
    expect(retired.exitCode).toBe(2);
    expect(retired.code).toBe("command.invalid-input");

    const milestones = cli(["milestone", "list", "--harness", sandbox.harness]);
    expect(milestones.exitCode).toBe(0);
    const milestoneRead = milestones.data as Record<string, unknown>;
    expect(milestoneRead).toMatchObject({
      milestones: [
        expect.objectContaining({ milestoneId: MILESTONE_ID, name: "Round-trip delivery", effortSessions: 3, totalIssues: 1, openIssues: 1 }),
      ],
      issues: [expect.objectContaining({ id: MARKED_ISSUE_REF, milestoneId: MILESTONE_ID })],
    });

    const marked = cli(["issue", "show", "--id", MARKED_ISSUE_REF, "--harness", sandbox.harness]);
    expect(marked.exitCode).toBe(0);
    const occurrences = marked.data.occurrences as Array<Record<string, unknown>>;
    const transitions = marked.data.transitions as Array<Record<string, unknown>>;
    const relations = marked.data.relations as Array<Record<string, unknown>>;
    const provenance = marked.data.provenance as Array<Record<string, unknown>>;
    expect(marked.data).toMatchObject({
      issueRef: MARKED_ISSUE_REF,
      externalId: MARKED_ISSUE_ID,
      disposition: "open",
      nativeTitle: SHARED_TITLE,
      providerIdentity: { issueId: MARKED_ISSUE_ID },
    });
    expect(occurrences).toHaveLength(1);
    expect(occurrences[0]).toMatchObject({ occurrenceKey: "occurrence-prior", sourceIdentity: "review:prior" });
    expect(transitions).toHaveLength(1);
    expect(transitions[0]).toMatchObject({ fromDisposition: "resolved", toDisposition: "open", reason: "Reopened by review" });
    expect(relations).toHaveLength(1);
    expect(relations[0]).toMatchObject({ relation: "related", toIssue: RELATED_REF, title: null });
    expect(provenance).toHaveLength(1);
    expect(provenance[0]).toMatchObject({ kind: "plan", target: "20261123-remote-host-lane" });

    const listed = cli(["issue", "list", "--harness", sandbox.harness]);
    expect(listed.data).toMatchObject({ total: 1, storeRevision: 1 });
    expect((listed.data.items as Array<Record<string, unknown>>).map((item) => item.issueRef)).toEqual([MARKED_ISSUE_REF]);
    expect(listed.data.providerIssues).toMatchObject([
      { kind: "provider-only", issueRef: null, title: SHARED_TITLE, identity: { issueId: FIXTURE_ISSUE_ID } },
    ]);
    const native = cli(["issue", "show", "--id", FIXTURE_ISSUE_ID, "--harness", sandbox.harness]);
    expect(native.exitCode).toBe(0);
    expect(native.data).toMatchObject({ kind: "provider-only", issueRef: null, title: SHARED_TITLE });

    refreshHost(fixture, sandbox);

    const missing = cli([
      ...REMOTE, "adopt-issue",
      "--harness", sandbox.harness,
      "--issue", FIXTURE_ISSUE_ID,
      "--operation", REFUSED_OPERATION,
    ]);
    expect(missing.exitCode).toBe(2);
    expect(missing.code).toBe("command.invalid-input");

    const strayField = (operation: string, field: string): Record<string, unknown> => {
      const document = adoptionDocument(operation);
      return { ...document, capture: { ...(document.capture as Record<string, unknown>), [field]: "caller-supplied" } };
    };
    const callerTitle = adopt(sandbox, REFUSED_TITLE_OPERATION, FIXTURE_ISSUE_ID, strayField(REFUSED_TITLE_OPERATION, "title"));
    expect(callerTitle.exitCode).toBe(1);
    expect(callerTitle.code).toBe("remote.input-invalid");
    const callerProject = adopt(sandbox, REFUSED_PROJECT_OPERATION, FIXTURE_ISSUE_ID, strayField(REFUSED_PROJECT_OPERATION, "projectId"));
    expect(callerProject.exitCode).toBe(1);
    expect(callerProject.code).toBe("remote.input-invalid");

    const markedAdoption = adopt(sandbox, MARKED_OPERATION, MARKED_ISSUE_ID);
    expect(markedAdoption.exitCode).toBe(1);
    expect(markedAdoption.code).toBe("remote.scope-mismatch");

    for (const operation of [REFUSED_OPERATION, REFUSED_TITLE_OPERATION, REFUSED_PROJECT_OPERATION, MARKED_OPERATION]) {
      const shown = cli([...REMOTE, "outbox-show", "--harness", sandbox.harness, "--operation", operation]);
      expect(shown.exitCode).toBe(1);
      expect(shown.code).toBe("remote.intent-not-found");
    }
    expect(cli([...REMOTE, "outbox-pending", "--harness", sandbox.harness]).data).toMatchObject({ intents: [] });
    const afterRefusals = cli(["issue", "list", "--harness", sandbox.harness]);
    expect(afterRefusals.data).toMatchObject({ total: 1 });
    expect(afterRefusals.data.providerIssues).toMatchObject([
      { issueRef: null, title: SHARED_TITLE, identity: { issueId: FIXTURE_ISSUE_ID } },
    ]);
    const stillNative = cli(["issue", "show", "--id", FIXTURE_ISSUE_ID, "--harness", sandbox.harness]);
    expect(stillNative.exitCode).toBe(0);
    expect(stillNative.data).toMatchObject({ kind: "provider-only", issueRef: null });
    expect(stillNative.data.disposition).toBeUndefined();
    expect(fixture.providerCalls).toEqual([]);

    refreshHost(fixture, sandbox);
    const adopted = adopt(sandbox, ADOPT_OPERATION, FIXTURE_ISSUE_ID);
    expect(adopted.exitCode).toBe(0);
    expect(adopted.data).toMatchObject({ state: "enqueued", operationId: ADOPT_OPERATION, target: FIXTURE_ISSUE_ID });
    const pending = cli([...REMOTE, "outbox-pending", "--harness", sandbox.harness]);
    expect(pending.data.intents).toEqual([
      expect.objectContaining({ operationId: ADOPT_OPERATION, state: "enqueued", kind: "issue-adopt", target: FIXTURE_ISSUE_ID }),
    ]);
    expect((pending.data.intents as Array<Record<string, unknown>>)[0]?.permit).toBeUndefined();

    refreshHost(fixture, sandbox);
    const dispatched = dispatch(sandbox, ADOPT_OPERATION);
    expect(dispatched.exitCode).toBe(0);
    expect(dispatched.data.kind).toBe("permit");
    const permit = dispatched.data.permit as unknown as OutboxPermit;
    expect(permit).toMatchObject({ operationId: ADOPT_OPERATION, binding: { generation: 1, provider: "linear", projectId: REMOTE_PROJECT.projectId } });
    expect(permit.frozenRequest.target).toBe(FIXTURE_ISSUE_ID);
    expect(typeof permit.attemptId).toBe("string");
    expect(typeof permit.requestHash).toBe("string");
    const replay = dispatch(sandbox, ADOPT_OPERATION);
    expect(replay.exitCode).toBe(0);
    expect(replay.data).toMatchObject({ kind: "state", state: "unconfirmed" });
    expect(replay.data.permit).toBeUndefined();

    const confirmed = receipt(sandbox, fixture.send(permit));
    expect(confirmed.exitCode).toBe(0);
    expect(confirmed.data).toMatchObject({ state: "confirmed" });
    expect(fixture.providerCalls).toEqual([{ kind: "send", operationId: ADOPT_OPERATION }]);

    expect(cli([...REMOTE, "status", "--harness", sandbox.harness]).data).toMatchObject({
      available: false,
      project: expect.objectContaining({ completeness: "unavailable", code: "remote.effect-confirmed" }),
    });
    const invalidated = cli(["issue", "list", "--harness", sandbox.harness]);
    expect(invalidated.exitCode).toBe(1);
    expect(invalidated.code).toBe("remote.unavailable");
    expect(invalidated.data.total).toBeUndefined();

    const revision = revisionOf(sandbox);
    const refreshed = observeAt(fixture, sandbox, revision);
    expect(refreshed.exitCode).toBe(0);
    expect(refreshed.data).toMatchObject({ revision: revision + 1, completeness: "complete" });

    const frozenChange = (permit.frozenRequest.event as { change: { issueRef: string } }).change;
    const issueRef = frozenChange.issueRef;
    const read = cli(["issue", "show", "--id", issueRef, "--harness", sandbox.harness]);
    expect(read.exitCode).toBe(0);
    expect(read.data).toMatchObject({
      issueRef,
      externalId: FIXTURE_ISSUE_ID,
      providerIdentity: { issueId: FIXTURE_ISSUE_ID },
      title: SHARED_TITLE,
      disposition: "open",
      revision: 1,
    });
    expect((read.data.occurrences as Array<Record<string, unknown>>)[0]).toMatchObject({
      occurrenceKey: `occurrence-${ADOPT_OPERATION}`,
      sourceIdentity: `review:${ADOPT_OPERATION}`,
    });

    fixture.setIssues([
      PROVIDER_ISSUES[0],
      { issueId: FIXTURE_ISSUE_ID, title: SHARED_TITLE, status: "Done", updatedAt: new Date().toISOString() },
    ]);
    const doneObservation = observeAt(fixture, sandbox, revision + 1);
    expect(doneObservation.exitCode).toBe(0);
    const afterDone = cli(["issue", "show", "--id", issueRef, "--harness", sandbox.harness]);
    expect(afterDone.exitCode).toBe(0);
    expect(afterDone.data).toMatchObject({ disposition: "open", nativeStatus: "Done" });
    expect(cli(["issue", "list", "--harness", sandbox.harness]).data).toMatchObject({ total: 2 });
  }, 120_000);

  test("a lost response stays unconfirmed on missing or ambiguous lookup evidence and confirms only the record it sent", () => {
    const fixture = host("lost-response");
    const sandbox = prepareHost(fixture);
    expect(observeAt(fixture, sandbox, 0).exitCode).toBe(0);
    expect(adopt(sandbox, LOST_OPERATION, FIXTURE_ISSUE_ID).data.state).toBe("enqueued");
    refreshHost(fixture, sandbox);
    const dispatched = dispatch(sandbox, LOST_OPERATION);
    expect(dispatched.exitCode).toBe(0);
    const permit = dispatched.data.permit as unknown as OutboxPermit;

    const sent = fixture.send(permit);
    const original = sent.outcome as { recordId: string; identity: unknown };
    const uncertain = receipt(sandbox, {
      ...sent,
      observedAt: new Date().toISOString(),
      outcome: { kind: "unconfirmed", reason: "no-response" },
    });
    expect(uncertain.exitCode).toBe(0);
    expect(uncertain.data).toMatchObject({ state: "unconfirmed", confirmed: null });

    const replay = dispatch(sandbox, LOST_OPERATION);
    expect(replay.exitCode).toBe(0);
    expect(replay.data).toMatchObject({ kind: "state", state: "unconfirmed" });
    expect(replay.data.permit).toBeUndefined();

    const shown = sandbox.runJson([...REMOTE, "outbox-show", "--harness", sandbox.harness, "--operation", LOST_OPERATION]);
    expect(shown.data).toMatchObject({ state: "unconfirmed", attemptId: permit.attemptId });
    const intent = shown.data as unknown as OutboxIntent;

    let tick = Date.now();
    const settle = (document: unknown): SandboxCommand =>
      sandbox.runJson([
        ...REMOTE, "outbox-reconcile", "--harness", sandbox.harness,
        "--input", sandbox.writeJson("reconcile", { ...(document as Record<string, unknown>), observedAt: new Date((tick += 2_000)).toISOString() }),
      ]);

    fixture.setAttemptObservable(permit, "stale");
    const missing = fixture.lookup(intent);
    expect(missing.outcome).toMatchObject({ kind: "unconfirmed", reason: "not-found" });
    const stillUncertain = settle(missing);
    expect(stillUncertain.exitCode).toBe(0);
    expect(stillUncertain.data).toMatchObject({ state: "unconfirmed", confirmed: null });
    const missingReplay = dispatch(sandbox, LOST_OPERATION);
    expect(missingReplay.data).toMatchObject({ kind: "state", state: "unconfirmed" });
    expect(missingReplay.data.permit).toBeUndefined();

    fixture.setAttemptObservable(permit, "duplicated");
    const ambiguous = fixture.lookup(intent);
    expect(ambiguous.outcome).toMatchObject({ kind: "unconfirmed", reason: "ambiguous" });
    const ambiguousSettlement = settle(ambiguous);
    expect(ambiguousSettlement.exitCode).toBe(0);
    expect(ambiguousSettlement.data).toMatchObject({ state: "unconfirmed", confirmed: null });
    const ambiguousReplay = dispatch(sandbox, LOST_OPERATION);
    expect(ambiguousReplay.data).toMatchObject({ kind: "state", state: "unconfirmed" });
    expect(ambiguousReplay.data.permit).toBeUndefined();

    fixture.setAttemptObservable(permit, "sole");
    const unique = fixture.lookup(intent);
    const confirmedOutcome = unique.outcome as { identity: unknown; recordId: string };
    expect(confirmedOutcome).toMatchObject({ kind: "confirmed", recordId: original.recordId });
    expect(confirmedOutcome.identity).toEqual(original.identity);
    const settled = settle(unique);
    expect(settled.exitCode).toBe(0);
    expect(settled.data.state).toBe("confirmed");
    expect(settled.data.confirmed).toMatchObject({ recordId: original.recordId, identity: original.identity });

    expect(fixture.providerCalls).toEqual([
      { kind: "send", operationId: LOST_OPERATION },
      { kind: "lookup", operationId: LOST_OPERATION },
      { kind: "lookup", operationId: LOST_OPERATION },
      { kind: "lookup", operationId: LOST_OPERATION },
    ]);

    const refreshed = observeAt(fixture, sandbox, revisionOf(sandbox));
    expect(refreshed.exitCode).toBe(0);
    const listed = sandbox.runJson(["issue", "list", "--harness", sandbox.harness]);
    expect(listed.data).toMatchObject({ total: 2 });
    const refs = (listed.data.items as Array<Record<string, unknown>>).map((item) => item.issueRef);
    expect(new Set(refs).size).toBe(2);
  }, 120_000);

  test("a competing provider effect is surfaced as a conflict, never overwritten", () => {
    const fixture = host("conflict");
    const sandbox = prepareHost(fixture);
    expect(observeAt(fixture, sandbox, 0).exitCode).toBe(0);
    expect(adopt(sandbox, CONFLICT_OPERATION, FIXTURE_ISSUE_ID).data.state).toBe("enqueued");
    refreshHost(fixture, sandbox);
    const dispatched = dispatch(sandbox, CONFLICT_OPERATION);
    expect(dispatched.exitCode).toBe(0);
    const permit = dispatched.data.permit as unknown as OutboxPermit;
    const competing = fixture.conflict(permit);
    expect(competing.outcome).toMatchObject({ kind: "conflict" });

    const surfaced = receipt(sandbox, competing);
    expect(surfaced.exitCode).toBe(0);
    expect(surfaced.data).toMatchObject({ state: "conflict", confirmed: null });
    expect(fixture.providerCalls).toEqual([{ kind: "send", operationId: CONFLICT_OPERATION }]);

    refreshHost(fixture, sandbox);
    const blocked = dispatch(sandbox, CONFLICT_OPERATION);
    expect(blocked.exitCode).toBe(1);
    expect(blocked.code).toBe("remote.dispatch-refused");
    expect(blocked.data.permit).toBeUndefined();

    const overwrite = receipt(sandbox, {
      version: 1,
      selectorCommit: permit.binding.selectorCommit,
      generation: permit.binding.generation,
      operationId: CONFLICT_OPERATION,
      attemptId: permit.attemptId,
      requestHash: permit.requestHash,
      observedAt: new Date().toISOString(),
      outcome: {
        kind: "confirmed",
        identity: {
          provider: "linear",
          workspaceId: REMOTE_PROJECT.workspaceId,
          teamId: REMOTE_PROJECT.teamId,
          projectId: REMOTE_PROJECT.projectId,
          issueId: FIXTURE_ISSUE_ID,
        },
        recordId: "88888888-8888-4888-8888-888888888888",
        event: permit.frozenRequest.event,
      },
    });
    expect(overwrite.exitCode).toBe(1);
    expect(overwrite.code).toBe("remote.dispatch-refused");

    const invalidated = sandbox.runJson(["issue", "list", "--harness", sandbox.harness]);
    expect(invalidated.exitCode).toBe(1);
    expect(invalidated.code).toBe("remote.unavailable");
    expect(invalidated.data.total).toBeUndefined();
    const shown = sandbox.runJson([...REMOTE, "outbox-show", "--harness", sandbox.harness, "--operation", CONFLICT_OPERATION]);
    expect(shown.data).toMatchObject({ state: "conflict" });

    const competingOutcome = competing.outcome as { observedHeads: readonly string[] };
    const held = fixture.confirmedIssue(CONFLICT_OPERATION);
    expect(held).not.toBeNull();
    expect(competingOutcome.observedHeads).toContain(held!.head[0]);
    expect(held!.subject).toMatchObject({ fields: { revision: 2, disposition: "open", title: SHARED_TITLE } });

    const refreshed = observeAt(fixture, sandbox, revisionOf(sandbox));
    expect(refreshed.exitCode).toBe(0);
    expect(refreshed.data).toMatchObject({ completeness: "complete" });

    const traversal = fixture.observe(REMOTE_PROJECT, 0).snapshot as { issues: Array<Record<string, unknown>> };
    const carried = traversal.issues.find((issue) => (issue.identity as { issueId: string }).issueId === FIXTURE_ISSUE_ID);
    expect(carried?.mstar).toMatchObject({
      issueRef: held!.issueRef,
      head: held!.head,
      fields: { title: SHARED_TITLE, disposition: "open", revision: 2 },
    });

    const rendered = sandbox.runJson(["issue", "show", "--id", held!.issueRef, "--harness", sandbox.harness]);
    expect(rendered.exitCode).toBe(1);
    expect(rendered.code).toBe("remote.unavailable");
    expect(rendered.data.total).toBeUndefined();
    expect(sandbox.runJson(["issue", "list", "--harness", sandbox.harness]).code).toBe("remote.unavailable");
  }, 120_000);

  test("a stale observation base refuses and leaves the admitted cache in place", () => {
    const fixture = host("stale");
    const sandbox = prepareHost(fixture);
    expect(observeAt(fixture, sandbox, 0).data).toMatchObject({ revision: 1, completeness: "complete" });

    const refusedName = "A refused base must never replace the admitted milestone.";
    fixture.setProjectDocument({
      ...PROJECT_DOCUMENT,
      milestones: [{ ...(PROJECT_DOCUMENT.milestones as Array<Record<string, unknown>>)[0]!, name: refusedName }],
    });

    const stale = observeAt(fixture, sandbox, 0);
    expect(stale.exitCode).toBe(1);
    expect(stale.code).toBe("collaboration.observation-stale");

    // see packages/cli/test/remote-host-roundtrip.test.ts - // invariant: The refused base wrote nothing: the cached revision, the admitted milestone, the
    // marked finding and the visible unmarked issue all stay as the previous observation left them.
    const milestones = sandbox.runJson(["milestone", "list", "--harness", sandbox.harness]);
    expect(milestones.exitCode).toBe(0);
    const admitted = milestones.data as { milestones: Array<{ name: string }> };
    expect(admitted.milestones[0]?.name).toBe("Round-trip delivery");
    expect(admitted.milestones[0]?.name).not.toBe(refusedName);
    const status = sandbox.status();
    expect(status.data).toMatchObject({ available: true, project: expect.objectContaining({ revision: 1, completeness: "complete" }) });
    const listed = sandbox.runJson(["issue", "list", "--harness", sandbox.harness]);
    expect(listed.data).toMatchObject({ total: 1 });
    expect(listed.data.providerIssues).toMatchObject([
      { issueRef: null, identity: { issueId: FIXTURE_ISSUE_ID } },
    ]);
    expect(fixture.providerCalls).toEqual([]);
  }, 120_000);
});

const GH_MARKED_ISSUE_ID = "900000003";
const GH_ADOPT_OP = "55555555-5555-4555-8555-555555555501";
const GH_BAD_OP = "55555555-5555-4555-8555-555555555502";
const GH_LOST_OP = "55555555-5555-4555-8555-555555555503";
const GH_CONFLICT_OP = "55555555-5555-4555-8555-555555555504";
const GH_RESOLVE_OP = "55555555-5555-4555-8555-555555555505";

const GH_ISSUES = [
  { issueId: GH_MARKED_ISSUE_ID, title: SHARED_TITLE, status: "open", updatedAt: AT },
  { issueId: GITHUB_FIXTURE_ISSUE_ID, title: SHARED_TITLE, status: "open", updatedAt: AT },
] as const;

function prepareGitHubHost(
  fixture: RemoteCollaborationFixture,
  project: GitHubFixtureProject = GITHUB_REMOTE_PROJECT,
  options: Readonly<{ privateAudience?: boolean; audiencePolicy?: "private-required" | "public-opt-in" }> = {},
): RemoteSandbox {
  fixture.publishGitHub(1, project);
  fixture.setIssues(GH_ISSUES);
  fixture.setProjectDocument(PROJECT_DOCUMENT);
  fixture.seedRecord(GH_MARKED_ISSUE_ID, MARKED_RECORD);
  const sandbox = fixture.sandbox("gh-host");
  expect(sandbox.bind(fixture.verifyGitHub(project, options)).exitCode).toBe(0);
  expect(sandbox.init().exitCode).toBe(0);
  return sandbox;
}

describe("remote host round trip (GitHub Issues)", () => {
  const hosts: RemoteCollaborationFixture[] = [];

  function host(name: string): RemoteCollaborationFixture {
    const created = new RemoteCollaborationFixture(`remote-gh-roundtrip-${name}`);
    hosts.push(created);
    return created;
  }

  afterEach(() => {
    for (const created of hosts.splice(0)) created.dispose();
  });

  test("private bind persists GitHub columns + null Linear columns and surfaces audiencePolicy in status", () => {
    const fixture = host("private-bind");
    const sandbox = prepareGitHubHost(fixture, GITHUB_REMOTE_PROJECT, { privateAudience: true });

    const db = new DatabaseSync(fixture.cachePath(sandbox));
    try {
      const row = db
        .prepare(
          "select provider, workspace_id, team_id, provider_project_id, github_owner, github_repo, " +
            "github_repository_id, audience_policy from remote_bindings where generation = 1",
        )
        .get() as Record<string, unknown>;
      expect(row).toEqual({
        provider: "github",
        workspace_id: null,
        team_id: null,
        provider_project_id: null,
        github_owner: GITHUB_REMOTE_PROJECT.owner,
        github_repo: GITHUB_REMOTE_PROJECT.repo,
        github_repository_id: GITHUB_REMOTE_PROJECT.repositoryId,
        audience_policy: "private-required",
      });
    } finally {
      db.close();
    }

    const observed = sandbox.observe(fixture.observeGitHub(GITHUB_REMOTE_PROJECT, 0, { privateAudience: true }));
    expect(observed.exitCode).toBe(0);
    expect(observed.data).toMatchObject({ revision: 1, completeness: "complete" });

    const status = sandbox.status();
    expect(status.exitCode).toBe(0);
    expect(status.data).toMatchObject({
      available: true,
      project: {
        scope: {
          provider: "github",
          owner: GITHUB_REMOTE_PROJECT.owner,
          repo: GITHUB_REMOTE_PROJECT.repo,
          repositoryId: GITHUB_REMOTE_PROJECT.repositoryId,
        },
        audiencePolicy: "private-required",
        privateAudience: true,
      },
    });
  }, 60_000);

  test("public GitHub repo enforces default refusal, single-sided refusals, and dual-declaration public-opt-in", () => {
    const defaultRefusal = host("pub-default");
    defaultRefusal.publishGitHub(1, GITHUB_REMOTE_PROJECT);
    const defaultSb = defaultRefusal.sandbox("pub-default");
    const r1 = defaultSb.bind(defaultRefusal.verifyGitHub(GITHUB_REMOTE_PROJECT, { privateAudience: false }));
    expect(r1.exitCode).toBe(1);
    expect(r1.code).toBe("remote.unsafe-fidelity");

    const hostOnly = host("pub-host-only");
    hostOnly.publishGitHub(1, { ...GITHUB_REMOTE_PROJECT, audiencePolicy: "private-required" });
    const hostOnlySb = hostOnly.sandbox("pub-host-only");
    const r2 = hostOnlySb.bind(
      hostOnly.verifyGitHub(GITHUB_REMOTE_PROJECT, { privateAudience: false, audiencePolicy: "public-opt-in" }),
    );
    expect(r2.exitCode).toBe(1);
    expect(r2.code).toBe("remote.unsafe-fidelity");

    const selectorOnly = host("pub-selector-only");
    const publicProject: GitHubFixtureProject = { ...GITHUB_REMOTE_PROJECT, audiencePolicy: "public-opt-in" };
    selectorOnly.publishGitHub(1, publicProject);
    const selectorOnlySb = selectorOnly.sandbox("pub-selector-only");
    const r3 = selectorOnlySb.bind(selectorOnly.verifyGitHub(publicProject, { privateAudience: false }));
    expect(r3.exitCode).toBe(1);
    expect(r3.code).toBe("remote.scope-mismatch");
    const r4 = selectorOnlySb.bind(
      selectorOnly.verifyGitHub(publicProject, { privateAudience: false, audiencePolicy: "private-required" }),
    );
    expect(r4.exitCode).toBe(1);
    expect(r4.code).toBe("remote.scope-mismatch");

    const dual = host("pub-dual");
    const dualSb = prepareGitHubHost(dual, publicProject, { privateAudience: false, audiencePolicy: "public-opt-in" });
    const obs = dualSb.observe(
      dual.observeGitHub(publicProject, 0, { privateAudience: false, audiencePolicy: "public-opt-in" }),
    );
    expect(obs.exitCode).toBe(0);
    expect(dualSb.status().data).toMatchObject({
      available: true,
      project: {
        audiencePolicy: "public-opt-in",
        privateAudience: false,
      },
    });
  }, 60_000);

  test("complete pagination, partial coverage gap, wrong-repo refusal, strict adopt, dispatch replay, and receipt", () => {
    const wrongFixture = host("gh-wrong");
    const wrongRepo = { ...GITHUB_REMOTE_PROJECT, repositoryId: "999999999" };
    wrongFixture.publishGitHub(1, GITHUB_REMOTE_PROJECT);
    const wrongSb = wrongFixture.sandbox("gh-wrong");
    const wrongBind = wrongSb.bind(wrongFixture.verifyGitHub(wrongRepo));
    expect(wrongBind.exitCode).toBe(1);
    expect(wrongBind.code).toBe("remote.scope-mismatch");

    const fixture = host("gh-cycle");
    const sandbox = prepareGitHubHost(fixture);
    const partial = sandbox.observe(
      fixture.observeGitHub(GITHUB_REMOTE_PROJECT, 0, {
        coverage: { kind: "partial", stream: "issues", nextCursor: "cursor-2", code: "rate-limited" },
      }),
    );
    expect(partial.exitCode).toBe(0);
    expect(partial.data).toMatchObject({ revision: 1, completeness: "partial" });
    const blockedList = sandbox.runJson(["issue", "list", "--harness", sandbox.harness]);
    expect(blockedList.exitCode).toBe(1);
    expect(blockedList.code).toBe("collaboration.observation-incomplete");

    const complete = sandbox.observe(fixture.observeGitHub(GITHUB_REMOTE_PROJECT, 1));
    expect(complete.exitCode).toBe(0);
    expect(complete.data).toMatchObject({ revision: 2, completeness: "complete" });

    expect(adopt(sandbox, GH_BAD_OP, "#42").code).toBe("remote.input-invalid");
    expect(adopt(sandbox, GH_BAD_OP, FIXTURE_ISSUE_ID).code).toBe("remote.input-invalid");
    expect(adopt(sandbox, GH_BAD_OP, GH_MARKED_ISSUE_ID).code).toBe("remote.scope-mismatch");

    const adopted = adopt(sandbox, GH_ADOPT_OP, GITHUB_FIXTURE_ISSUE_ID);
    expect(adopted.exitCode).toBe(0);
    expect(adopted.data).toMatchObject({ state: "enqueued", operationId: GH_ADOPT_OP, target: GITHUB_FIXTURE_ISSUE_ID });

    const dispatched = dispatch(sandbox, GH_ADOPT_OP);
    expect(dispatched.exitCode).toBe(0);
    expect(dispatched.data.kind).toBe("permit");
    const permit = dispatched.data.permit as unknown as GitHubOutboxPermit;
    expect(permit.binding).toMatchObject({
      provider: "github",
      repositoryId: GITHUB_REMOTE_PROJECT.repositoryId,
      owner: GITHUB_REMOTE_PROJECT.owner,
      repo: GITHUB_REMOTE_PROJECT.repo,
    });
    const replay = dispatch(sandbox, GH_ADOPT_OP);
    expect(replay.exitCode).toBe(0);
    expect(replay.data).toMatchObject({ kind: "state", state: "unconfirmed" });
    expect(replay.data.permit).toBeUndefined();

    const sent = fixture.sendGitHub(permit);
    const confirmed = receipt(sandbox, sent);
    expect(confirmed.exitCode).toBe(0);
    expect(confirmed.data).toMatchObject({ state: "confirmed" });

    const rev = revisionOf(sandbox);
    expect(sandbox.observe(fixture.observeGitHub(GITHUB_REMOTE_PROJECT, rev)).exitCode).toBe(0);
    const issueRef = (permit.frozenRequest.event as { change: { issueRef: string } }).change.issueRef;
    const read = sandbox.runJson(["issue", "show", "--id", issueRef, "--harness", sandbox.harness]);
    expect(read.exitCode).toBe(0);
    expect(read.data).toMatchObject({
      issueRef,
      externalId: GITHUB_FIXTURE_ISSUE_ID,
      providerIdentity: { provider: "github", repositoryId: GITHUB_REMOTE_PROJECT.repositoryId, issueId: GITHUB_FIXTURE_ISSUE_ID },
    });
  }, 120_000);

  test("lost-response exactLookup reconcile, conflict + outbox-resolve, and stale-base refusal on GitHub", () => {
    const fixture = host("gh-recovery");
    const sandbox = prepareGitHubHost(fixture);
    expect(sandbox.observe(fixture.observeGitHub(GITHUB_REMOTE_PROJECT, 0)).exitCode).toBe(0);

    expect(adopt(sandbox, GH_LOST_OP, GITHUB_FIXTURE_ISSUE_ID).data.state).toBe("enqueued");
    const lostPermit = dispatch(sandbox, GH_LOST_OP).data.permit as unknown as GitHubOutboxPermit;
    const sent = fixture.sendGitHub(lostPermit);
    const originalRecordId = (sent.outcome as { recordId: string }).recordId;
    expect(
      receipt(sandbox, {
        ...sent,
        observedAt: new Date().toISOString(),
        outcome: { kind: "unconfirmed", reason: "no-response" },
      }).data,
    ).toMatchObject({ state: "unconfirmed" });

    const intent = sandbox.runJson([...REMOTE, "outbox-show", "--harness", sandbox.harness, "--operation", GH_LOST_OP]).data as unknown as GitHubOutboxIntent;
    let tick = Date.now();
    const settle = (doc: unknown): SandboxCommand =>
      sandbox.runJson([
        ...REMOTE, "outbox-reconcile", "--harness", sandbox.harness,
        "--input", sandbox.writeJson("gh-reconcile", { ...(doc as Record<string, unknown>), observedAt: new Date((tick += 2_000)).toISOString() }),
      ]);

    fixture.setAttemptObservable(lostPermit, "stale");
    expect(settle(fixture.lookupGitHub(intent)).data).toMatchObject({ state: "unconfirmed", confirmed: null });

    fixture.setAttemptObservable(lostPermit, "duplicated");
    expect(settle(fixture.lookupGitHub(intent)).data).toMatchObject({ state: "unconfirmed", confirmed: null });

    fixture.setAttemptObservable(lostPermit, "sole");
    const unique = fixture.lookupGitHub(intent);
    expect(settle(unique).data).toMatchObject({
      state: "confirmed",
      confirmed: expect.objectContaining({ recordId: originalRecordId }),
    });

    const revBeforeStale = revisionOf(sandbox);
    const stale = sandbox.observe(fixture.observeGitHub(GITHUB_REMOTE_PROJECT, 0));
    expect(stale.exitCode).toBe(1);
    expect(stale.code).toBe("collaboration.observation-stale");
    expect(revisionOf(sandbox)).toBe(revBeforeStale);

    const conflictIssueId = "900000009";
    fixture.setIssues([
      ...GH_ISSUES,
      { issueId: conflictIssueId, title: "Conflict target", status: "open", updatedAt: AT },
    ]);
    expect(sandbox.observe(fixture.observeGitHub(GITHUB_REMOTE_PROJECT, revBeforeStale)).exitCode).toBe(0);
    expect(adopt(sandbox, GH_CONFLICT_OP, conflictIssueId).data.state).toBe("enqueued");
    const conflictPermit = dispatch(sandbox, GH_CONFLICT_OP).data.permit as unknown as GitHubOutboxPermit;
    const competingBase = fixture.conflictGitHub(conflictPermit);
    const competing = { ...competingBase, observedAt: new Date(Date.now() - 3_000).toISOString() };
    const surfaced = receipt(sandbox, competing);
    expect(surfaced.exitCode).toBe(0);
    expect(surfaced.data).toMatchObject({ state: "conflict", confirmed: null });

    const competingOutcome = competing.outcome as {
      observedHeads: string[];
      observedRecords: Array<{ recordId: string; event: RemoteEvent }>;
    };
    const frozenAdopt = conflictPermit.frozenRequest.event as RemoteEvent;
    if (frozenAdopt.change.kind === "repository-replace") throw new Error("expected issue-adopt");
    const resolutionIssueRef = frozenAdopt.change.issueRef;
    const resolved = sandbox.runJson([
      ...REMOTE, "outbox-resolve", "--harness", sandbox.harness,
      "--operation", GH_CONFLICT_OP,
      "--input", sandbox.writeJson("gh-resolve", {
        operationId: GH_RESOLVE_OP,
        operator: "fixture-operator",
        reason: "merged competing GitHub event records",
        event: {
          version: 1,
          repoKey: fixture.repoKey,
          operationId: GH_RESOLVE_OP,
          parents: [...competingOutcome.observedHeads].sort(),
          change: {
            kind: "issue-replace",
            issueRef: resolutionIssueRef,
            mstar: frozenAdopt.change.mstar,
          },
        },
      }),
    ]);
    expect(resolved.exitCode).toBe(0);
    expect(resolved.data).toMatchObject({ state: "enqueued", operationId: GH_RESOLVE_OP });

    const forkObs = {
      version: 1,
      selectorCommit: conflictPermit.binding.selectorCommit,
      generation: conflictPermit.binding.generation,
      conflictOperationId: GH_CONFLICT_OP,
      asOf: new Date(Date.now() + 100).toISOString(),
      coverage: "complete",
      heads: competingOutcome.observedRecords
        .map((entry) => ({
          recordId: entry.recordId,
          issueRef: resolutionIssueRef,
          head: remoteEventHead(entry.event),
        }))
        .sort((a, b) => (a.head < b.head ? -1 : a.head > b.head ? 1 : 0)),
    };
    const resolveDispatch = sandbox.runJson([
      ...REMOTE, "outbox-dispatch", "--harness", sandbox.harness,
      "--operation", GH_RESOLVE_OP,
      "--input", sandbox.writeJson("gh-fork-obs", forkObs),
    ]);
    expect(resolveDispatch.exitCode).toBe(0);
    expect(resolveDispatch.data.kind).toBe("permit");
    const resolvePermit = resolveDispatch.data.permit as unknown as GitHubOutboxPermit;
    expect(receipt(sandbox, fixture.sendGitHub(resolvePermit)).data).toMatchObject({ state: "confirmed" });
  }, 120_000);
});
