import { execFileSync, spawn } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import * as nodeOs from "node:os";
import { basename, dirname, join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { fileURLToPath } from "node:url";
import { afterAll, beforeAll, describe, expect, spyOn, test } from "bun:test";
import { collaborationLocationOfRepoKey, resolveCollaborationLocation } from "../kernel/collaboration-identity.js";
import { assertIssueRef, initializeCollaborationStore, openCollaborationStore, withCollaborationWrite, writeCollaborationBinding, writeCollaborationStage } from "../kernel/collaboration-store.js";
import { bindRemoteAuthority, ingestRemoteObservation, type RemoteSnapshot } from "../domains/collaboration/collaboration-remote.js";
import { completeSnapshot, createRemoteScope, positiveCheck, REMOTE_IDS, submission } from "../remote-scope.fixture.js";
import { moveAcrossAuthorities } from "./cross-authority-move.js";
import { initializeStore, openStore, type StoreContext, type StoreDb } from "../kernel/store-db.js";
import {
  assertIssueLinkedToPlanOn,
  assertTerminalDisposition,
  IssueError,
  ISSUE_ACTIONS,
  ISSUE_ACTION_NAMES,
  ISSUE_DISPOSITIONS,
  ISSUE_PAYLOAD_SCHEMAS,
  TERMINAL_DISPOSITIONS,
  appendOccurrence,
  captureIssue,
  closeIssue,
  getIssue,
  showIssue,
  reopenIssue,
  computeIdentityKey,
  linkIssue,
  listIssues,
  linkIssueScoped,
  addMilestone,
  assignIssueMilestone,
  triageIssue,
  type CaptureInput,
  type Disposition,
  type IssueKind,
  type IssueLink,
  type MutationContext,
  type OccurrenceInput,
  type Severity,
} from "./issue-use-cases.js";
import { closeIssue as closeIssueFromIndex, linkIssue as linkIssueFromIndex, triageIssue as triageIssueFromIndex } from "./issue.js";
import { parseIssuePayload } from "../domains/issue/issue-payload-schema.js";
import { collisionIdentityKey } from "../kernel/contracts.js";

const ROOT = mkdtempSync(join(tmpdir(), "mstar-issue-test-"));
const HOME = join(ROOT, "home");
const SRC_DIR = dirname(fileURLToPath(import.meta.url));
const PLAN_A = "20260918-a";
const PLAN_B = "20260918-b";

let homeSpy: { mockRestore(): void } | undefined;
beforeAll(() => {
  mkdirSync(HOME, { recursive: true });
  homeSpy = spyOn(nodeOs, "homedir").mockImplementation(() => HOME);
});
afterAll(() => {
  homeSpy?.mockRestore();
  rmSync(ROOT, { recursive: true, force: true });
});

function ctx(name: string): { harnessDir: string; checkoutRoot: string } {
  const checkoutRoot = mkdtempSync(join(ROOT, name));
  const origin = `https://github.com/acme/${basename(checkoutRoot)}.git`;
  execFileSync("git", ["init", "-q"], { cwd: checkoutRoot, stdio: ["ignore", "ignore", "ignore"] });
  execFileSync("git", ["config", "user.name", "Issue Store Test"], { cwd: checkoutRoot });
  execFileSync("git", ["config", "user.email", "issue@example.test"], { cwd: checkoutRoot });
  execFileSync("git", ["remote", "add", "origin", origin], { cwd: checkoutRoot });
  execFileSync("git", ["config", `url.${checkoutRoot}.insteadOf`, origin], { cwd: checkoutRoot });
  writeFileSync(join(checkoutRoot, ".mstarc"), "[collaboration]\nmode=local\n");
  const harnessDir = join(checkoutRoot, ".mstar");
  mkdirSync(harnessDir, { recursive: true });
  return { harnessDir, checkoutRoot };
}

function activate(context: StoreContext): void {
  const location = resolveCollaborationLocation(context);
  const db = new DatabaseSync(location.dbPath);
  let storeId = "";
  let epoch = 0;
  try {
    db.prepare("update collaboration_meta set authority_state = 'active', activated_at = ? where id = 1").run(new Date().toISOString());
    const row = db.prepare("select store_id, authority_epoch from collaboration_meta where id = 1").get() as { store_id?: unknown; authority_epoch?: unknown } | undefined;
    if (typeof row?.store_id === "string") storeId = row.store_id;
    if (typeof row?.authority_epoch === "number") epoch = row.authority_epoch;
  } finally {
    db.close();
  }
  writeCollaborationBinding(context, { repoKey: location.repoKey, mode: location.mode, storeId, epoch, binding: "active" });
}

async function stagedIssueStore(context: StoreContext): Promise<void> {
  await initializeCollaborationStore(resolveCollaborationLocation(context));
}

async function activeIssueStore(context: StoreContext): Promise<void> {
  await stagedIssueStore(context);
  activate(context);
}

async function freshActive(name: string): Promise<{ harnessDir: string; checkoutRoot: string }> {
  const context = ctx(name);
  await activeIssueStore(context);
  return context;
}

const seedCollab = <T>(context: StoreContext, fn: (db: StoreDb) => T): Promise<T> =>
  withCollaborationWrite(context, ({ db }) => fn(db));

async function readCollab<T>(context: StoreContext, fn: (db: StoreDb) => T): Promise<T> {
  const handle = await openCollaborationStore(context, "read");
  try {
    return fn(handle.db);
  } finally {
    handle.close();
  }
}

const collaborationRevision = (context: StoreContext): Promise<number> =>
  readCollab(context, (db) => (db.prepare("select revision from collaboration_meta where id = 1").get() as { revision: number }).revision);

const mut = (operationId: string, actor = "pm", extra: Partial<MutationContext> = {}): MutationContext => ({
  operationId,
  actor,
  ...extra,
});

function baseInput(overrides: Partial<CaptureInput> = {}): CaptureInput {
  return {
    title: "Shared title",
    kind: "bug",
    severity: "high",
    impact: "users see a failure",
    acceptance: "failure no longer reproduces",
    sourceIdentity: "qc/review.md",
    rootCauseKey: "missing-null-check",
    acceptanceKey: "null-guard-present",
    occurrenceKey: "run-1",
    sourceKind: "qc",
    location: "packages/engine/src/store-db.ts:10",
    observedBehavior: "throws on empty path",
    evidence: ["stack: TypeError"],
    discoveredAt: "2026-09-18T10:00:00.000Z",
    ...overrides,
  };
}

function occInput(overrides: Partial<OccurrenceInput> = {}): OccurrenceInput {
  return {
    sourceIdentity: "qc/review.md",
    rootCauseKey: "missing-null-check",
    acceptanceKey: "null-guard-present",
    occurrenceKey: "run-1",
    sourceKind: "qc",
    location: "packages/engine/src/store-db.ts:10",
    observedBehavior: "throws on empty path",
    evidence: ["stack: TypeError"],
    discoveredAt: "2026-09-18T10:00:00.000Z",
    ...overrides,
  };
}

function catchPayloadError(fn: () => unknown): IssueError {
  try {
    fn();
  } catch (error) {
    if (error instanceof IssueError) return error;
    throw error;
  }
  throw new Error("expected IssueError");
}

test("triage payload rejects array values instead of coercing them to keys", () => {
  const failure = catchPayloadError(() => parseIssuePayload("IssueTriage", { reason: "triage", kind: ["bug"] }));
  expect(failure).toMatchObject({ code: "issue.invalid-payload" });
  expect(failure.details.errors).toContainEqual(expect.objectContaining({ path: "kind" }));
});

describe("collaboration issues", () => {
  test("capture, triage and close advance the collaboration revision once per accepted effect, and a replay does not", async () => {
    const context = await freshActive("collaboration-issues-");
    expect(await collaborationRevision(context)).toBe(0);

    const captured = await captureIssue(context, baseInput(), mut("collab-capture"));
    expect(captured).toMatchObject({ created: true, storeRevision: 1 });
    expect(await collaborationRevision(context)).toBe(1);
    expect(await captureIssue(context, baseInput(), mut("collab-capture"))).toEqual(captured);
    expect(await collaborationRevision(context)).toBe(1);

    const triaged = await triageIssue(context, captured.issueId, { severity: "medium", reason: "reclassified" }, mut("collab-triage", "pm", { expectedRevision: captured.revision }));
    expect(triaged.storeRevision).toBe(2);
    expect(await collaborationRevision(context)).toBe(2);

    await closeIssue(context, captured.issueId, "resolved", { reason: "accepted", references: ["qa/run.md"], alignmentRef: "QA gate: Approve" }, mut("collab-close", "pm", { expectedRevision: triaged.revision }));
    expect(await collaborationRevision(context)).toBe(3);
    expect(await readCollab(context, (db) => db.prepare("select count(*) as n from issues").get())).toEqual({ n: 1 });
  });

  test("an execution store revision is never accepted as the collaboration CAS", async () => {
    const context = await freshActive("collaboration-cas-");
    await initializeStore(context).then((handle) => handle.close());
    const captured = await captureIssue(context, baseInput(), mut("cas-capture"));
    await captureIssue(context, baseInput({ rootCauseKey: "second", occurrenceKey: "second" }), mut("cas-capture-2"));
    expect(await collaborationRevision(context)).toBe(2);

    const execution = await openStore(context, "read");
    let executionRevision: number;
    try {
      executionRevision = (execution.db.prepare("select revision from store_meta where id = 1").get() as { revision: number }).revision;
    } finally {
      execution.close();
    }
    expect(executionRevision).not.toBe(await collaborationRevision(context));
    const milestone = await addMilestone(context, { name: "CAS milestone", effortSessions: null, ordinal: 0 }, { operationId: "cas-milestone", expectedStoreRevision: await collaborationRevision(context) });
    await expect(
      assignIssueMilestone(context, captured.issueId, { milestoneId: milestone.milestoneId, reason: "wrong lane" }, { ...mut("cas-move", "pm", { expectedRevision: captured.revision }), expectedStoreRevision: executionRevision }),
    ).rejects.toMatchObject({ code: "milestone.revision-conflict" });
    expect((await getIssue(context, captured.issueId)).milestoneId).toBeNull();
  });

  test("an operation id another collaboration domain recorded refuses a reused payload", async () => {
    const context = await freshActive("collaboration-operation-");
    const at = "2026-11-21T00:00:00.000Z";
    await seedCollab(context, (db) => {
      db.prepare(
        "insert into issues(id, title, kind, severity, disposition, impact, acceptance, created_at, updated_at, revision, provider, identity_key, issue_ref)" +
          " values ('I-000001', 'Ledger row', 'bug', 'high', 'open', 'i', 'a', ?, ?, 1, 'local', 'ledger-row', 'mstar:issue:11111111-1111-4111-8111-111111111111')",
      ).run(at, at);
      db.prepare(
        "insert into collaboration_operations(key_space, operation_id, request_hash, result_json, committed_at)" +
          " values ('standalone', 'shared-operation', 'ledger-hash', '{}', ?)",
      ).run(at);
    });
    await expect(captureIssue(context, baseInput(), mut("shared-operation"))).rejects.toMatchObject({ code: "store.operation-conflict" });
    expect(await readCollab(context, (db) => db.prepare("select count(*) as n from issues").get())).toEqual({ n: 1 });
  });

  test("capture mints one portable IssueRef per issue and a recurrence keeps it", async () => {
    const context = await freshActive("issue-ref-");
    const created = await captureIssue(context, baseInput(), mut("ref-first"));
    const rows = await readCollab(context, (db) => db.prepare("select id, issue_ref from issues order by id").all() as Array<{ id: string; issue_ref: string }>);
    expect(rows).toHaveLength(1);
    expect(rows[0]!.id).toBe(created.issueId);
    assertIssueRef(rows[0]!.issue_ref);

    expect((await captureIssue(context, baseInput({ occurrenceKey: "run-2" }), mut("ref-second"))).issueId).toBe(created.issueId);
    const other = await captureIssue(context, baseInput({ rootCauseKey: "other-cause", occurrenceKey: "run-3" }), mut("ref-third"));
    expect(other.issueId).not.toBe(created.issueId);
    const after = await readCollab(context, (db) => db.prepare("select issue_ref from issues order by id").all() as Array<{ issue_ref: string }>);
    expect(after.map((r) => String(r.issue_ref))).toEqual([rows[0]!.issue_ref, expect.stringMatching(/^mstar:issue:[0-9a-f-]{36}$/)]);
  });

  test("a staged collaboration store is not issue read authority", async () => {
    const context = ctx("collaboration-staged-");
    await stagedIssueStore(context);
    await expect(listIssues(context, {})).rejects.toMatchObject({ code: "collaboration.not-active" });
    await expect(captureIssue(context, baseInput(), mut("staged-capture"))).rejects.toMatchObject({ code: "collaboration.not-active" });
  });

  test("issue reads and pages carry no project scope, and intra-repository move helpers are removed", async () => {
    const context = await freshActive("issue-no-project-");
    const created = await captureIssue(context, baseInput(), mut("no-project"));
    const page = await listIssues(context, {});
    expect("projectCount" in page).toBe(false);
    expect(page.items[0]).not.toHaveProperty("projectId");
    const detail = await getIssue(context, created.issueId);
    expect(detail).not.toHaveProperty("projectId");
    expect(detail).not.toHaveProperty("projectMoves");
    const mod = await import("./issue-use-cases.js");
    expect("moveIssueOn" in mod).toBe(false);
    expect("moveIssueLocal" in mod).toBe(false);
  });
});

describe("capture identity", () => {
  test("captureIssue allocates I- plus six-digit id with counter, occurrence, provenance and receipt together", async () => {
    const context = await freshActive("capture-id-");
    const receipt = await captureIssue(context, baseInput(), mut("op-1"));
    expect(receipt).toMatchObject({ created: true, issueId: "I-000001", occurrenceId: 1, revision: 1, storeRevision: 1 });
    const detail = await getIssue(context, receipt.issueId);
    expect(detail.identityKey).toBe(computeIdentityKey("qc/review.md", "missing-null-check", "null-guard-present"));
    expect(detail.occurrences).toHaveLength(1);
    expect(detail.provenance).toHaveLength(1);
    expect(detail.disposition).toBe("open");
  });

  test("blank operation ids are rejected before issue capture writes", async () => {
    const context = await freshActive("capture-blank-operation-");
    await expect(captureIssue(context, baseInput(), mut(""))).rejects.toMatchObject({ name: "IssueError", code: "issue.invalid-operation-id" });
    expect((await listIssues(context, {})).total).toBe(0);
    expect((await captureIssue(context, baseInput(), mut("capture-after-blank"))).issueId).toBe("I-000001");
  });

  test("two concurrent processes capturing the same identity create exactly one issue", async () => {
    const context = await freshActive("capture-concurrent-");
    const worker = join(ROOT, "capture-worker.mjs");
    writeFileSync(
      worker,
      `
import { captureIssue } from ${JSON.stringify(join(SRC_DIR, "issue.ts"))};
const context = { harnessDir: process.argv[2] };
const receipt = await captureIssue(context, {
  title: "Shared title", kind: "bug", severity: "high", impact: "users see a failure",
  acceptance: "failure no longer reproduces", sourceIdentity: "qc/review.md",
  rootCauseKey: "missing-null-check", acceptanceKey: "null-guard-present",
  occurrenceKey: process.argv[3], sourceKind: "qc", location: "packages/engine/src/store-db.ts:10",
  observedBehavior: "throws on empty path", evidence: ["stack: TypeError"], discoveredAt: "2026-09-18T10:00:00.000Z",
}, { operationId: process.argv[4], actor: "pm" });
process.stdout.write(JSON.stringify(receipt));
`,
    );
    const run = (occurrenceKey: string, operationId: string) =>
      new Promise<{ status: number | null }>((resolve) => {
        spawn("bun", [worker, context.harnessDir, occurrenceKey, operationId], { env: { ...process.env, HOME } }).on("close", (status) => resolve({ status }));
      });
    const [a, b] = await Promise.all([run("run-a", "op-a"), run("run-b", "op-b")]);
    expect(a.status).toBe(0);
    expect(b.status).toBe(0);
    const page = await listIssues(context, {});
    expect(page.total).toBe(1);
    expect(page.items[0]?.id).toBe("I-000001");
    expect((await getIssue(context, "I-000001")).occurrences).toHaveLength(2);
  });

  test("distinct root causes sharing a title remain distinct issues", async () => {
    const context = await freshActive("capture-title-");
    const a = await captureIssue(context, baseInput({ rootCauseKey: "cause-a", occurrenceKey: "o1" }), mut("t1"));
    const b = await captureIssue(context, baseInput({ rootCauseKey: "cause-b", occurrenceKey: "o2" }), mut("t2"));
    expect(a.issueId).not.toBe(b.issueId);
    expect(a.created && b.created).toBe(true);
    expect((await listIssues(context, {})).total).toBe(2);
  });

  test("unknown semantic identity returns triage ambiguity rather than a guessed dedup", async () => {
    const context = await freshActive("capture-ambiguous-");
    await expect(captureIssue(context, baseInput({ rootCauseKey: "unknown" }), mut("amb"))).rejects.toMatchObject({ code: "issue.ambiguous-identity" });
    await expect(captureIssue(context, baseInput({ acceptanceKey: "?" }), mut("amb2"))).rejects.toMatchObject({ code: "issue.ambiguous-identity" });
    expect((await listIssues(context, {})).total).toBe(0);
  });

  test("capture payload reports every malformed required field in one pass", () => {
    const failure = catchPayloadError(() => parseIssuePayload("CaptureInput", { title: "only supplied field" }));
    expect(failure).toMatchObject({ code: "issue.invalid-payload" });
    const paths = failure.details.errors as Array<{ path: string }>;
    for (const field of [
      "impact", "acceptance", "kind", "severity", "sourceIdentity", "rootCauseKey", "acceptanceKey",
      "occurrenceKey", "sourceKind", "location", "observedBehavior", "evidence", "discoveredAt",
    ]) {
      expect(paths).toContainEqual(expect.objectContaining({ path: field }));
    }
  });

  test("capture enum refusals name the invalid field and its vocabulary without echoing secrets or objects", () => {
    const kindErr = catchPayloadError(() => parseIssuePayload("CaptureInput", baseInput({ kind: "tech-debt" as IssueKind })));
    expect(kindErr).toMatchObject({ code: "issue.invalid-payload" });
    const kindErrors = kindErr.details.errors as Array<{ path: string; message: string }>;
    expect(kindErrors).toHaveLength(1);
    expect(kindErrors[0]?.path).toBe("kind");
    expect(kindErrors[0]?.message).toContain("bug");
    expect(ISSUE_PAYLOAD_SCHEMAS.CaptureInput.kind.values).toContain("bug");

    const sevErr = catchPayloadError(() => parseIssuePayload("CaptureInput", baseInput({ severity: "urgent" as Severity })));
    expect((sevErr.details.errors as Array<{ path: string }>).map((e) => e.path)).toEqual(["severity"]);

    const secret = `sk_live_${"a".repeat(24)}`;
    for (const [field, value] of [["kind", secret], ["severity", secret], ["kind", { token: secret }], ["severity", { token: secret }]] as const) {
      const failure = catchPayloadError(() => parseIssuePayload("CaptureInput", baseInput({ [field]: value } as Partial<CaptureInput>)));
      expect(JSON.stringify({ message: failure.message, details: failure.details })).not.toContain(secret);
      expect(failure).toMatchObject({ code: "issue.invalid-payload" });
      expect((failure.details.errors as Array<{ path: string }>).map((e) => e.path)).toContain(field);
    }
  });

  test("reopening the DB retains captured data", async () => {
    const context = await freshActive("capture-reopen-");
    const receipt = await captureIssue(context, baseInput(), mut("reopen-1"));
    expect(await readCollab(context, (db) => db.prepare("select count(*) as n from issues").get())).toEqual({ n: 1 });
    const detail = await getIssue(context, receipt.issueId);
    expect(detail.title).toBe("Shared title");
    expect(detail.occurrences[0]?.occurrenceKey).toBe("run-1");
  });
});

describe("occurrence replay and recurrence", () => {
  test("distinct sightings append evidence without altering disposition", async () => {
    const context = await freshActive("occurrence-append-");
    const first = await captureIssue(context, baseInput(), mut("occ-1"));
    await seedCollab(context, (db) => db.prepare("update issues set disposition = 'resolved' where id = ?").run(first.issueId));
    const second = await captureIssue(context, baseInput({ occurrenceKey: "run-2", discoveredAt: "2026-09-18T11:00:00.000Z" }), mut("occ-2"));
    expect(second).toMatchObject({ created: false, issueId: first.issueId });
    const detail = await getIssue(context, first.issueId);
    expect(detail.disposition).toBe("resolved");
    expect(detail.occurrences).toHaveLength(2);
  });

  test("capture dedups on the canonical key and append accepts a collision-key issue", async () => {
    const context = await freshActive("collision-identity-");
    const canonical = await captureIssue(context, baseInput(), mut("collision-capture-canonical"));
    const collisionRef = "mstar:issue:cccccccc-cccc-4ccc-8ccc-cccccccccccc";
    const collisionKey = collisionIdentityKey(collisionRef, "qc/review.md", "missing-null-check", "null-guard-present");
    await seedCollab(context, (db) => {
      db.prepare(
        "insert into issues(id, title, kind, severity, disposition, impact, acceptance, created_at, updated_at, revision, provider, identity_key, issue_ref)" +
          " values ('I-000002', 'Collision sibling', 'bug', 'high', 'open', 'i', 'a', 'now', 'now', 1, 'local', ?, ?)",
      ).run(collisionKey, collisionRef);
    });
    expect(await captureIssue(context, baseInput({ occurrenceKey: "collision-recurrence" }), mut("collision-capture-recurrence"))).toMatchObject({ issueId: canonical.issueId, created: false });
    expect(await appendOccurrence(context, "I-000002", occInput({ occurrenceKey: "collision-append" }), mut("collision-append"))).toMatchObject({ issueId: "I-000002", revision: 2, created: false });
  });

  test("a recurrence for a different root cause refuses without appending", async () => {
    const context = await freshActive("occurrence-identity-");
    const created = await captureIssue(context, baseInput(), mut("cap-occ-id"));
    await expect(appendOccurrence(context, created.issueId, occInput({ rootCauseKey: "different-root-cause", occurrenceKey: "run-other" }), mut("occ-mismatch"))).rejects.toMatchObject({ code: "issue.ambiguous-identity" });
    await expect(appendOccurrence(context, created.issueId, occInput({ sourceIdentity: "other/source.md", occurrenceKey: "run-other" }), mut("occ-mismatch-src"))).rejects.toMatchObject({ code: "issue.ambiguous-identity" });
    const detail = await getIssue(context, created.issueId);
    expect(detail.occurrences).toHaveLength(1);
    expect(detail.revision).toBe(created.revision);
    expect(detail.identityKey).toBe(computeIdentityKey("qc/review.md", "missing-null-check", "null-guard-present"));
  });

  test("an imported row refuses a by-id occurrence", async () => {
    const context = await freshActive("occurrence-mirrored-");
    const created = await captureIssue(context, baseInput(), mut("cap-mirrored"));
    await seedCollab(context, (db) => db.prepare("update issues set provider = 'linear' where id = ?").run(created.issueId));
    await expect(appendOccurrence(context, created.issueId, occInput({ occurrenceKey: "run-onto-mirror" }), mut("occ-onto-mirror"))).rejects.toMatchObject({
      code: "issue.provider-managed",
      message: expect.stringContaining("mstar issue-sync ingest"),
    });
    expect(await readCollab(context, (db) => db.prepare("select revision, provider from issues where id = ?").get(created.issueId))).toEqual({ revision: created.revision, provider: "linear" });
  });

  test("a provider-backed cached issue refuses every local write verb", async () => {
    const context = await freshActive("provider-managed-issue-");
    const cached = await captureIssue(context, baseInput(), mut("cap-provider-managed"));
    const other = await captureIssue(context, baseInput({ rootCauseKey: "provider-other", acceptanceKey: "provider-other-accept", occurrenceKey: "run-other", title: "Other" }), mut("cap-provider-other"));
    await seedCollab(context, (db) => db.prepare("update issues set provider = 'github', external_id = '9001' where id = ?").run(cached.issueId));
    const before = await readCollab(context, (db) => db.prepare("select revision, title, disposition, milestone_id, provider from issues where id = ?").get(cached.issueId));
    const storeRevision = await collaborationRevision(context);
    const expected = { code: "issue.provider-managed", message: expect.stringContaining("mstar issue-sync ingest") };
    await expect(triageIssue(context, cached.issueId, { severity: "low", reason: "local edit" }, mut("pm-triage", "pm", { expectedRevision: cached.revision }))).rejects.toMatchObject(expected);
    await expect(closeIssue(context, cached.issueId, "resolved", { reason: "done", references: ["qa.md"], alignmentRef: "QA gate: Approve" }, mut("pm-close", "pm", { expectedRevision: cached.revision }))).rejects.toMatchObject(expected);
    await expect(reopenIssue(context, cached.issueId, { reason: "reopen" }, mut("pm-reopen", "pm", { expectedRevision: cached.revision }))).rejects.toMatchObject(expected);
    await expect(appendOccurrence(context, cached.issueId, occInput({ occurrenceKey: "run-cached" }), mut("pm-occ"))).rejects.toMatchObject(expected);
    await expect(linkIssue(context, cached.issueId, { relation: "related", issueId: other.issueId }, mut("pm-link", "pm", { expectedRevision: cached.revision }))).rejects.toMatchObject(expected);
    await expect(linkIssue(context, other.issueId, { relation: "related", issueId: cached.issueId }, mut("pm-link-to-cached", "pm", { expectedRevision: other.revision }))).rejects.toMatchObject(expected);
    await expect(assignIssueMilestone(context, cached.issueId, { milestoneId: null, reason: "clear" }, { ...mut("pm-assign", "pm", { expectedRevision: cached.revision }), expectedStoreRevision: storeRevision })).rejects.toMatchObject(expected);
    const destination = ctx("provider-managed-destination-");
    const destinationLocation = resolveCollaborationLocation(destination);
    mkdirSync(join(destinationLocation.dbPath, ".."), { recursive: true, mode: 0o700 });
    await initializeCollaborationStore(destinationLocation);
    await writeCollaborationStage(destinationLocation, ({ db }) => {
      db.prepare("update collaboration_meta set authority_state = 'active' where id = 1").run();
    });
    await expect(moveAcrossAuthorities(context, { operationId: "pm-move", actor: "pm", sourceIssueId: cached.issueId, destinationAuthority: destinationLocation.repoKey, reason: "move" })).rejects.toMatchObject(expected);
    expect(await readCollab(context, (db) => db.prepare("select revision, title, disposition, milestone_id, provider from issues where id = ?").get(cached.issueId))).toEqual(before);
    expect(await readCollab(context, (db) => db.prepare("select count(*) as n from relations where from_issue = ? or to_issue = ?").get(cached.issueId, cached.issueId))).toEqual({ n: 0 });
  });

  test("exact and cross-operation identical replays return the existing occurrence and receipt", async () => {
    const context = await freshActive("occurrence-replay-");
    const first = await captureIssue(context, baseInput(), mut("replay-1"));
    expect(await captureIssue(context, baseInput(), mut("replay-1"))).toEqual(first);
    expect(await captureIssue(context, baseInput(), mut("replay-2"))).toMatchObject({ issueId: first.issueId, occurrenceId: first.occurrenceId, created: false });
    expect(await appendOccurrence(context, first.issueId, occInput(), mut("replay-append"))).toMatchObject({ occurrenceId: first.occurrenceId, created: false });
    expect((await getIssue(context, first.issueId)).occurrences).toHaveLength(1);
  });

  test("reusing an occurrence_key under a different identity refuses without a second issue", async () => {
    const context = await freshActive("occurrence-key-collision-");
    const first = await captureIssue(context, baseInput(), mut("col-1"));
    await expect(captureIssue(context, baseInput({ rootCauseKey: "other-cause", occurrenceKey: "run-1" }), mut("col-2"))).rejects.toMatchObject({ code: "issue.ambiguous-identity" });
    const page = await listIssues(context, {});
    expect(page.total).toBe(1);
    expect(page.items[0]?.id).toBe(first.issueId);
    const detail = await getIssue(context, first.issueId);
    expect(detail.occurrences).toHaveLength(1);
    expect(detail.occurrences[0]?.occurrenceKey).toBe("run-1");
  });

  test("appendOccurrence with the same key and a different payload refuses and keeps original bytes", async () => {
    const context = await freshActive("occurrence-payload-conflict-");
    const first = await captureIssue(context, baseInput(), mut("pay-1"));
    const original = (await getIssue(context, first.issueId)).occurrences[0];
    await expect(appendOccurrence(context, first.issueId, occInput({ observedBehavior: "different observed failure" }), mut("pay-2"))).rejects.toMatchObject({ code: "issue.occurrence-conflict" });
    const after = await getIssue(context, first.issueId);
    expect(after.occurrences).toHaveLength(1);
    expect(after.occurrences[0]).toEqual(original);
  });
});

describe("query order and literal search", () => {
  test("listIssues query default order ranks severity then last real activity; null historical activity sorts last", async () => {
    const context = await freshActive("query-order-");
    const now = "2026-09-18T12:00:00.000Z";
    await seedCollab(context, (db) => {
      const insert = db.prepare(
        "insert into issues(id, title, kind, severity, disposition, impact, acceptance, registered_at, created_at, updated_at, revision, identity_key, issue_ref) values (?, ?, 'bug', ?, 'open', 'i', 'a', ?, ?, ?, 1, ?, ?)",
      );
      insert.run("I-000010", "null-activity", "high", null, now, now, "k-null", "mstar:issue:10000000-0000-4000-8000-000000000000");
      insert.run("I-000011", "older-high", "high", "2026-09-01T00:00:00.000Z", now, now, "k-old", "mstar:issue:11000000-0000-4000-8000-000000000000");
      insert.run("I-000012", "newer-medium", "medium", "2026-09-18T00:00:00.000Z", now, now, "k-med", "mstar:issue:12000000-0000-4000-8000-000000000000");
      insert.run("I-000013", "critical-old", "critical", "2026-08-01T00:00:00.000Z", now, now, "k-crit", "mstar:issue:13000000-0000-4000-8000-000000000000");
    });
    const page = await listIssues(context, {});
    expect(page.items.map((item) => item.id)).toEqual(["I-000013", "I-000011", "I-000010", "I-000012"]);
    expect(page.items[2]?.lastActivity).toBeNull();
  });

  test("query treats a literal wildcard as text, not SQL", async () => {
    const context = await freshActive("query-wildcard-");
    await captureIssue(context, baseInput({ title: "plain finding", occurrenceKey: "w1" }), mut("q1"));
    await captureIssue(context, baseInput({ title: "100% complete", rootCauseKey: "other-cause", occurrenceKey: "w2", observedBehavior: "uses _underscore_" }), mut("q2"));
    const percent = await listIssues(context, { query: "%" });
    expect(percent.total).toBe(1);
    expect(percent.items[0]?.title).toBe("100% complete");
    expect((await listIssues(context, { query: "_underscore_" })).total).toBe(1);
  });
});

describe("failed capture leaves no partial finding", () => {
  test("capture refuses blank title without allocating an id", async () => {
    const context = await freshActive("capture-partial-");
    await expect(captureIssue(context, baseInput({ title: "  " }), mut("bad"))).rejects.toBeInstanceOf(IssueError);
    expect((await listIssues(context, { disposition: "open" })).total).toBe(0);
  });

  test("required occurrence fields reject missing evidence and blank timestamps", () => {
    const absentEvidence = { ...baseInput(), evidence: undefined } as unknown as CaptureInput;
    for (const [payload, path] of [[absentEvidence, "evidence"], [baseInput({ discoveredAt: " " }), "discoveredAt"]] as const) {
      const failure = catchPayloadError(() => parseIssuePayload("CaptureInput", payload));
      expect(failure).toMatchObject({ code: "issue.invalid-payload" });
      expect(failure.details.errors).toContainEqual(expect.objectContaining({ path }));
    }
  });
});

describe("capture actor auditing", () => {
  test("leaf seats cannot capture or append, and the PM seat captures without a plan", async () => {
    const context = await freshActive("capture-seat-");
    for (const actor of ["fullstack-dev", "frontend-dev", "qc-specialist-2", "ops-engineer"]) {
      await expect(captureIssue(context, baseInput(), mut("cap-leaf", actor))).rejects.toMatchObject({ code: "issue.scope-refused" });
    }
    const created = await captureIssue(context, baseInput(), mut("cap-pm"));
    expect(created.created).toBe(true);
    await expect(appendOccurrence(context, created.issueId, occInput({ occurrenceKey: "leaf-occ" }), mut("occ-leaf", "qc-specialist"))).rejects.toMatchObject({ code: "issue.scope-refused" });
    expect((await listIssues(context, {})).total).toBe(1);
    expect((await getIssue(context, created.issueId)).occurrences).toHaveLength(1);
  });

  test("only the PM actor can mutate; accepted mutations record that actor", async () => {
    const context = await freshActive("authorization-seat-");
    const created = await captureIssue(context, baseInput(), mut("cap-seat"));
    const other = await captureIssue(context, baseInput({ occurrenceKey: "seat-b", rootCauseKey: "seat-other" }), mut("cap-seat-b"));
    await expect(linkIssue(context, created.issueId, { relation: "related", issueId: other.issueId }, mut("link-wrong-seat", "fullstack-dev", { expectedRevision: created.revision }))).rejects.toMatchObject({ code: "issue.scope-refused" });
    await expect(triageIssue(context, created.issueId, { severity: "low", reason: "downgrade" }, mut("triage-inherited", "toString", { expectedRevision: created.revision }))).rejects.toMatchObject({ code: "issue.scope-refused" });
    const after = await getIssue(context, created.issueId);
    expect(after).toMatchObject({ revision: created.revision, severity: "high", relations: [] });
    const triaged = await triageIssue(context, created.issueId, { severity: "low", reason: "downgrade" }, mut("triage-actor-only", "pm", { expectedRevision: created.revision }));
    expect(triaged.revision).toBe(created.revision + 1);
  });

  test("inherited Object.prototype keys are refused as kind, severity and disposition", async () => {
    const context = await freshActive("vocabulary-inherited-");
    await expect(captureIssue(context, baseInput({ kind: "toString" as IssueKind }), mut("cap-proto-kind"))).rejects.toMatchObject({ code: "issue.invalid-payload" });
    await expect(captureIssue(context, baseInput({ severity: "constructor" as Severity }), mut("cap-proto-sev"))).rejects.toMatchObject({ code: "issue.invalid-payload" });
    const created = await captureIssue(context, baseInput(), mut("cap-vocab"));
    await expect(triageIssue(context, created.issueId, { kind: "hasOwnProperty" as IssueKind, reason: "reclass" }, mut("triage-proto-kind", "pm", { expectedRevision: created.revision }))).rejects.toMatchObject({ code: "issue.invalid-payload" });
    await expect(listIssues(context, { disposition: "toString" as Disposition })).rejects.toMatchObject({ code: "issue.scope-refused" });
    await expect(listIssues(context, { kind: "valueOf" as IssueKind })).rejects.toMatchObject({ code: "issue.scope-refused" });
    expect((await listIssues(context, {})).total).toBe(1);
    expect((await getIssue(context, created.issueId)).revision).toBe(created.revision);
  });
});

describe("issue dispositions, revisions, and relations", () => {
  test("stale revision leaves issue and history unchanged", async () => {
    const context = await freshActive("revision-stale-");
    const created = await captureIssue(context, baseInput(), mut("cap-1"));
    await expect(closeIssue(context, created.issueId, "resolved", { reason: "fixed", references: ["qa.md"], alignmentRef: "qa gate" }, mut("close-stale", "pm", { expectedRevision: 0 }))).rejects.toMatchObject({ code: "issue.revision-conflict" });
    expect(await getIssue(context, created.issueId)).toMatchObject({ disposition: "open", revision: created.revision, transitions: [] });
  });

  test("ACTIVE execution authority accepts actor-only issue writes without workflow or sessions", async () => {
    const context = await freshActive("actor-only-active-");
    await initializeStore(context).then((handle) => handle.close());
    const store = await openStore(context, "read");
    try {
      expect(store.execution?.authorityState).toBe("active");
      expect(store.db.prepare("select count(*) as count from execution_workflows").get()).toEqual({ count: 0 });
      expect(store.db.prepare("select count(*) as count from execution_sessions").get()).toEqual({ count: 0 });
    } finally {
      store.close();
    }

    const resolvedIssue = await captureIssue(context, baseInput(), mut("actor-only-resolved"));
    const resolved = await closeIssue(context, resolvedIssue.issueId, "resolved", { reason: "acceptance verified", references: ["qa/run.md"], alignmentRef: "QA gate: Approve" }, mut("actor-only-close-resolved", "pm", { expectedRevision: resolvedIssue.revision }));
    expect((await getIssue(context, resolved.issueId)).disposition).toBe("resolved");

    const target = await captureIssue(context, baseInput({ occurrenceKey: "target", rootCauseKey: "target" }), mut("actor-only-target"));
    const issue = await captureIssue(context, baseInput({ occurrenceKey: "triage", rootCauseKey: "triage" }), mut("actor-only-triage-seed"));
    const triaged = await triageIssue(context, issue.issueId, { severity: "medium", reason: "reclassified" }, mut("actor-only-triage", "pm", { expectedRevision: issue.revision }));
    const linked = await Reflect.apply(linkIssueFromIndex, undefined, [context, issue.issueId, { kind: "plan", target: "unregistered-plan-label" }, mut("actor-only-link", "pm", { expectedRevision: triaged.revision }), { origin: "scoped" }]);
    const superseded = await closeIssue(context, issue.issueId, "superseded", { reason: "replaced", canonicalIssueId: target.issueId }, mut("actor-only-supersede", "pm", { expectedRevision: linked.revision }));
    expect(superseded.revision).toBe(issue.revision + 3);
    const detail = await getIssue(context, issue.issueId);
    expect(detail.disposition).toBe("superseded");
    expect(detail.provenance).toContainEqual(expect.objectContaining({ kind: "capture", origin: "unscoped" }));
    expect(detail.provenance).toContainEqual(expect.objectContaining({ kind: "plan", target: "unregistered-plan-label", origin: "unscoped" }));
    expect(detail.severity).toBe("medium");
    expect(detail.transitions[0]?.actor).toBe("pm");
  });

  test("non-PM actor still cannot write an issue", async () => {
    const context = await freshActive("actor-only-refusal-");
    const created = await captureIssue(context, baseInput(), mut("actor-only-seed"));
    await expect(closeIssue(context, created.issueId, "resolved", { reason: "looks good", references: ["note"], alignmentRef: "qa gate" }, mut("actor-only-leaf", "fullstack-dev", { expectedRevision: created.revision }))).rejects.toMatchObject({ code: "issue.scope-refused" });
  });

  test("valid closure records the exact evidence", async () => {
    const context = await freshActive("disposition-evidence-");
    const created = await captureIssue(context, baseInput(), mut("cap-3"));
    const evidence = { reason: "acceptance met in qa-run-9", references: ["qa/run-9.md"], scope: "proj-a", alignmentRef: "QA gate: Approve \u2014 qa/run-9.md" };
    const closed = await closeIssue(context, created.issueId, "resolved", evidence, mut("close-ok", "pm", { expectedRevision: created.revision }));
    const detail = await getIssue(context, created.issueId);
    expect(detail).toMatchObject({ disposition: "resolved", closureNote: evidence.reason, revision: closed.revision });
    expect(detail.transitions).toHaveLength(1);
    expect(detail.transitions[0]?.toDisposition).toBe("resolved");
    expect(detail.transitions[0]?.evidence).toEqual({ reason: evidence.reason, scope: evidence.scope, references: evidence.references, canonicalIssueId: null, alignmentRef: evidence.alignmentRef });
    expect(await closeIssue(context, created.issueId, "resolved", evidence, mut("close-ok", "pm", { expectedRevision: created.revision }))).toEqual(closed);
    await expect(closeIssue(context, created.issueId, "waived", { reason: "won't", scope: "proj-a", alignmentRef: "user-ok" }, mut("close-other", "pm", { expectedRevision: closed.revision }))).rejects.toMatchObject({ code: "issue.invalid-disposition" });
  });

  test("reopen restores open state, appends reason, preserves closure note and replays by operation id", async () => {
    const context = await freshActive("reopen-terminal-");
    const created = await captureIssue(context, baseInput(), mut("reopen-seed"));
    const closed = await closeIssue(context, created.issueId, "resolved", { reason: "acceptance verified", references: ["qa/reopen.md"], alignmentRef: "QA gate: Approve" }, mut("reopen-close", "pm", { expectedRevision: created.revision }));
    const beforeReopen = await listIssues(context, {});
    const reason = "new evidence reopens investigation";
    const reopened = await reopenIssue(context, created.issueId, { reason }, mut("reopen-once", "pm", { expectedRevision: closed.revision }));
    expect(reopened.revision).toBe(closed.revision + 1);
    expect(reopened.storeRevision).toBe(beforeReopen.storeRevision + 1);

    const detail = await getIssue(context, created.issueId);
    expect(detail).toMatchObject({ disposition: "open", closedAt: null, closureNote: "acceptance verified", revision: reopened.revision });
    expect(detail.transitions).toHaveLength(2);
    expect(detail.transitions[1]).toMatchObject({ fromDisposition: "resolved", toDisposition: "open", reason, evidence: { reason }, actor: "pm", issueRevision: reopened.revision });
    expect(await reopenIssue(context, created.issueId, { reason }, mut("reopen-once", "pm", { expectedRevision: closed.revision }))).toEqual(reopened);
    await expect(reopenIssue(context, created.issueId, { reason: "again" }, mut("reopen-open-guard", "pm", { expectedRevision: reopened.revision }))).rejects.toMatchObject({
      code: "issue.invalid-disposition",
      message: "[issue.invalid-disposition] Only terminal\u2192open is accepted; open cannot transition to open",
    });
    await expect(reopenIssue(context, created.issueId, { reason }, mut("reopen-stale", "pm", { expectedRevision: closed.revision }))).rejects.toMatchObject({ code: "issue.revision-conflict" });
    const again = await getIssue(context, created.issueId);
    expect({ ...again, collaboration: { ...again.collaboration, asOf: "same" } }).toEqual({ ...detail, collaboration: { ...detail.collaboration, asOf: "same" } });
  });

  test("duplicate and superseded require a canonical issue", async () => {
    const context = await freshActive("disposition-canonical-");
    const original = await captureIssue(context, baseInput({ occurrenceKey: "orig" }), mut("cap-orig"));
    const dup = await captureIssue(context, baseInput({ occurrenceKey: "dup", rootCauseKey: "other-cause" }), mut("cap-dup"));
    await expect(closeIssue(context, dup.issueId, "duplicate", { reason: "same bug" }, mut("dup-missing", "pm", { expectedRevision: dup.revision }))).rejects.toMatchObject({ code: "issue.invalid-disposition" });
    await expect(closeIssue(context, dup.issueId, "duplicate", { reason: "same bug", canonicalIssueId: "I-999999" }, mut("dup-missing-id", "pm", { expectedRevision: dup.revision }))).rejects.toMatchObject({ code: "issue.not-found" });
    const closed = await closeIssue(context, dup.issueId, "duplicate", { reason: "same bug", canonicalIssueId: original.issueId }, mut("dup-ok", "pm", { expectedRevision: dup.revision }));
    const detail = await getIssue(context, dup.issueId);
    expect(detail.disposition).toBe("duplicate");
    const relation = detail.relations.find((r) => r.relation === "duplicate-of" && r.toIssue === original.issueId);
    expect(relation?.title).toBe(baseInput().title);
    expect(closed.revision).toBe(dup.revision + 1);

    const later = await captureIssue(context, baseInput({ occurrenceKey: "sup", rootCauseKey: "third-cause" }), mut("cap-sup"));
    await closeIssue(context, later.issueId, "superseded", { reason: "replaced", canonicalIssueId: original.issueId }, mut("sup-ok", "pm", { expectedRevision: later.revision }));
    expect((await getIssue(context, later.issueId)).disposition).toBe("superseded");
  });

  test("obsolete records a removed subject: evidence required, no canonical id, reopenable", async () => {
    const context = await freshActive("obsolete-disposition-");
    const created = await captureIssue(context, baseInput(), mut("cap-obsolete"));
    const evidence = { reason: "subject removed", references: ["commit abc123 removes packages/engine/src/gone.ts"] };
    let refusal: unknown;
    try {
      await closeIssue(context, created.issueId, "obsolete", { reason: "gone", references: [] }, mut("obsolete-no-refs", "pm", { expectedRevision: created.revision }));
    } catch (error) {
      refusal = error;
    }
    expect(refusal).toMatchObject({ code: "issue.invalid-disposition" });
    expect((refusal as IssueError).details.errors).toContainEqual(expect.objectContaining({ path: "references" }));
    await expect(closeIssue(context, created.issueId, "obsolete", { reason: "gone", references: ["   "] }, mut("obsolete-blank-ref", "pm", { expectedRevision: created.revision }))).rejects.toMatchObject({ code: "issue.invalid-disposition" });
    for (const [operationId, canonicalIssueId] of [["obsolete-canonical", "I-000001"], ["obsolete-canonical-blank", ""], ["obsolete-canonical-null", null]] as const) {
      await expect(closeIssue(context, created.issueId, "obsolete", { ...evidence, canonicalIssueId }, mut(operationId, "pm", { expectedRevision: created.revision }))).rejects.toMatchObject({ code: "issue.invalid-disposition" });
    }
    expect(await getIssue(context, created.issueId)).toMatchObject({ disposition: "open", revision: created.revision, transitions: [] });

    const closed = await closeIssue(context, created.issueId, "obsolete", evidence, mut("obsolete-ok", "pm", { expectedRevision: created.revision }));
    const detail = await getIssue(context, created.issueId);
    expect(detail).toMatchObject({ disposition: "obsolete", closureNote: evidence.reason });
    expect(detail.transitions).toHaveLength(1);
    expect(detail.transitions[0]).toMatchObject({ fromDisposition: "open", toDisposition: "obsolete", reason: evidence.reason, evidence: { reason: evidence.reason, references: evidence.references, canonicalIssueId: null, alignmentRef: null } });
    expect((await listIssues(context, { disposition: "obsolete" })).items.map((row) => row.id)).toEqual([created.issueId]);
    expect((await listIssues(context, { disposition: "resolved" })).items).toEqual([]);
    const reopened = await reopenIssue(context, created.issueId, { reason: "the subject came back" }, mut("obsolete-reopen", "pm", { expectedRevision: closed.revision }));
    expect((await getIssue(context, created.issueId)).disposition).toBe("open");
    expect(reopened.revision).toBe(closed.revision + 1);
  });

  test("terminal recurrence records an occurrence without reopening", async () => {
    const context = await freshActive("disposition-recurrence-");
    const created = await captureIssue(context, baseInput(), mut("cap-term"));
    await closeIssue(context, created.issueId, "resolved", { reason: "fixed", references: ["qa.md"], alignmentRef: "PM acceptance \u2014 handoff evidence" }, mut("close-term", "pm", { expectedRevision: created.revision }));
    await appendOccurrence(context, created.issueId, occInput({ occurrenceKey: "run-later", evidence: ["again"], discoveredAt: "2026-09-18T12:00:00.000Z" }), mut("occ-later"));
    const detail = await getIssue(context, created.issueId);
    expect(detail.disposition).toBe("resolved");
    expect(detail.occurrences).toHaveLength(2);
  });

  test("multi-plan obligation cannot be resolved from one linked plan alone", async () => {
    const context = await freshActive("relation-multiplan-");
    const created = await captureIssue(context, baseInput(), mut("cap-mp"));
    const afterPlan1 = await linkIssueScoped(context, created.issueId, { kind: "plan", target: PLAN_A }, mut("link-a", "pm", { expectedRevision: created.revision }));
    const afterPlan2 = await linkIssueScoped(context, created.issueId, { kind: "plan", target: PLAN_B }, mut("link-b", "pm", { expectedRevision: afterPlan1.revision }));
    await expect(closeIssue(context, created.issueId, "resolved", { reason: "one plan done", references: [PLAN_A], alignmentRef: "QA gate: Approve" }, mut("close-one-plan", "pm", { expectedRevision: afterPlan2.revision }))).rejects.toMatchObject({ code: "issue.invalid-disposition" });
    expect((await getIssue(context, created.issueId)).disposition).toBe("open");
    await closeIssue(context, created.issueId, "resolved", { reason: "both plans verified", references: [PLAN_A, PLAN_B], scope: "all", alignmentRef: "QA gate: Approve" }, mut("close-all-plans", "pm", { expectedRevision: afterPlan2.revision }));
    expect((await getIssue(context, created.issueId)).disposition).toBe("resolved");
  });

  test("unscoped plan label neither satisfies membership nor creates a multi-plan obligation", async () => {
    const context = await freshActive("relation-unscoped-plan-");
    const created = await captureIssue(context, baseInput(), mut("cap-unscoped-plan"));
    const linked = await linkIssueScoped(context, created.issueId, { kind: "plan", target: PLAN_A }, mut("unscoped-primary", "pm", { expectedRevision: created.revision }));
    await linkIssue(context, created.issueId, { kind: "plan", target: PLAN_B }, mut("unscoped-poison", "pm", { expectedRevision: linked.revision }));
    await readCollab(context, (db) => {
      assertIssueLinkedToPlanOn(db, created.issueId, PLAN_A);
      expect(() => assertIssueLinkedToPlanOn(db, created.issueId, PLAN_B)).toThrow(expect.objectContaining({ code: "issue.scope-refused" }));
    });
    await closeIssue(context, created.issueId, "resolved", { reason: "single plan complete", references: [PLAN_A], alignmentRef: "QA gate: Approve" }, mut("close-single-plan", "pm", { expectedRevision: linked.revision + 1 }));
    expect((await getIssue(context, created.issueId)).disposition).toBe("resolved");
  });

  test("relation form refuses self-edges and canonicalizes related order", async () => {
    const context = await freshActive("relation-related-");
    const a = await captureIssue(context, baseInput({ occurrenceKey: "a" }), mut("cap-a"));
    const b = await captureIssue(context, baseInput({ occurrenceKey: "b", rootCauseKey: "other" }), mut("cap-b"));
    await expect(linkIssue(context, a.issueId, { relation: "related", issueId: a.issueId }, mut("self", "pm", { expectedRevision: a.revision }))).rejects.toMatchObject({ code: "issue.scope-refused" });
    const linked = await linkIssue(context, b.issueId, { relation: "related", issueId: a.issueId }, mut("rel-1", "pm", { expectedRevision: b.revision }));
    expect(await linkIssue(context, b.issueId, { relation: "related", issueId: a.issueId }, mut("rel-1", "pm", { expectedRevision: b.revision }))).toEqual(linked);
    const detail = await getIssue(context, a.issueId);
    expect(detail.relations).toHaveLength(1);
    expect(detail.relations[0]!.fromIssue < detail.relations[0]!.toIssue!).toBe(true);
    expect(detail.relations[0]?.relation).toBe("related");
  });

  test("triage records kind severity impact owner acceptance without changing identity", async () => {
    const context = await freshActive("revision-triage-");
    const created = await captureIssue(context, baseInput(), mut("cap-triage"));
    const before = await getIssue(context, created.issueId);
    await triageIssue(context, created.issueId, { kind: "risk", severity: "medium", impact: "ops delay", acceptance: "runbook exists", owner: "ops", reason: "reclass" }, mut("triage-1", "pm", { expectedRevision: created.revision }));
    expect(await getIssue(context, created.issueId)).toMatchObject({ kind: "risk", severity: "medium", impact: "ops delay", acceptance: "runbook exists", owner: "ops", identityKey: before.identityKey });
  });

  test("unsupported and inherited Object.prototype relation or provenance kinds yield a domain refusal", async () => {
    const context = await freshActive("relation-vocab-");
    const created = await captureIssue(context, baseInput(), mut("cap-vocab"));
    for (const [opId, link] of [
      ["bad-rel", { relation: "depends-on", issueId: "I-000002" }],
      ["bad-kind", { kind: "ticket", target: "T-1" }],
      ["bad-rel-proto", { relation: "toString", issueId: "I-000002" }],
      ["bad-kind-proto", { kind: "constructor", target: "T-1" }],
    ] as const) {
      await expect(linkIssue(context, created.issueId, link as unknown as IssueLink, mut(opId, "pm", { expectedRevision: created.revision }))).rejects.toMatchObject({ code: "issue.invalid-payload" });
    }
    const after = await getIssue(context, created.issueId);
    expect(after.relations).toEqual([]);
    expect(after.provenance.every((row) => row.kind === "capture")).toBe(true);
    expect(after.revision).toBe(created.revision);
  });

  test("a closure carrying QA-gate acceptance evidence is accepted and stays distinguishable", async () => {
    const context = await freshActive("closure-acceptance-");
    const created = await captureIssue(context, baseInput(), mut("cap-accept"));
    await expect(closeIssue(context, created.issueId, "resolved", { reason: "the QA seat said so", references: ["sdd/plan/review/qa.md"] }, mut("close-no-authority", "pm", { expectedRevision: created.revision }))).rejects.toMatchObject({ code: "issue.invalid-disposition" });
    await expect(closeIssue(context, created.issueId, "resolved", { reason: "trust the gate", references: [], alignmentRef: "QA gate: Approve" }, mut("close-no-evidence", "pm", { expectedRevision: created.revision }))).rejects.toMatchObject({ code: "issue.invalid-disposition" });
    expect((await getIssue(context, created.issueId)).disposition).toBe("open");

    const qaAcceptance = "QA gate: Approve \u2014 .mstar/sdd/20260918-a/review/qa.md";
    await closeIssue(context, created.issueId, "resolved", { reason: "acceptance met", references: ["sdd/20260918-a/review/qa.md"], alignmentRef: qaAcceptance }, mut("close-qa-gate", "pm", { expectedRevision: created.revision }));
    const qaTransition = await getIssue(context, created.issueId);
    expect(qaTransition.disposition).toBe("resolved");
    expect(qaTransition.transitions).toHaveLength(1);
    expect(qaTransition.transitions[0]?.evidence).toEqual({ reason: "acceptance met", scope: null, references: ["sdd/20260918-a/review/qa.md"], canonicalIssueId: null, alignmentRef: qaAcceptance });

    const second = await captureIssue(context, baseInput({ occurrenceKey: "pm-accept", rootCauseKey: "pm-accept-cause" }), mut("cap-pm-accept"));
    await closeIssue(context, second.issueId, "resolved", { reason: "PM verified the fix", references: ["sdd/20260918-a/handoff.md"], alignmentRef: "PM acceptance \u2014 handoff.md" }, mut("close-pm-accept", "pm", { expectedRevision: second.revision }));
    const pmTransition = await getIssue(context, second.issueId);
    expect(pmTransition.transitions[0]?.evidence).toEqual({ reason: "PM verified the fix", scope: null, references: ["sdd/20260918-a/handoff.md"], canonicalIssueId: null, alignmentRef: "PM acceptance \u2014 handoff.md" });
    expect(pmTransition.transitions[0]?.evidence).not.toEqual(qaTransition.transitions[0]?.evidence);
  });

  test("C3 verbs are reachable through the issue application entrypoint", () => {
    expect(typeof triageIssueFromIndex).toBe("function");
    expect(typeof closeIssueFromIndex).toBe("function");
    expect(typeof linkIssueFromIndex).toBe("function");
  });
});

describe("the disposition vocabulary is one authored tuple", () => {
  test("open plus every terminal is the whole set, and obsolete is terminal exactly once", () => {
    expect([...ISSUE_DISPOSITIONS]).toEqual(["open", ...TERMINAL_DISPOSITIONS]);
    expect(TERMINAL_DISPOSITIONS.filter((value) => value === "obsolete")).toHaveLength(1);
    const references = ISSUE_PAYLOAD_SCHEMAS.ClosureEvidence.references;
    expect(references.requiredWhen).toEqual(expect.arrayContaining(["resolved", "obsolete"]));
    expect(references.minItems).toBe(1);
    for (const disposition of TERMINAL_DISPOSITIONS) expect(() => assertTerminalDisposition(disposition)).not.toThrow();
    expect(() => assertTerminalDisposition("gone" as never)).toThrow(expect.objectContaining({ code: "issue.invalid-disposition", message: expect.stringContaining("obsolete") }));
  });
});

describe("issue action vocabulary", () => {
  test("one table owns the tokens, the payload registry links and the closure defaults", () => {
    expect(ISSUE_ACTION_NAMES).toEqual(["add", "list", "show", "occurrence", "triage", "close", "reopen", "move", "waive", "duplicate", "supersede", "link", "export"]);
    const registry = Object.keys(ISSUE_PAYLOAD_SCHEMAS);
    for (const [verb, action] of Object.entries(ISSUE_ACTIONS)) {
      if (action.payload !== null) expect(registry).toContain(action.payload);
      else expect(action.read).toBe(true);
      if (action.disposition !== null) expect(["close", "waive", "duplicate", "supersede"]).toContain(verb);
    }
    expect(ISSUE_ACTION_NAMES.filter((verb) => ISSUE_ACTIONS[verb].read)).toEqual(["list", "show", "export"]);
    expect(ISSUE_ACTION_NAMES.filter((verb) => ISSUE_ACTIONS[verb].cas)).toEqual(["triage", "close", "reopen", "move", "waive", "duplicate", "supersede", "link"]);
    expect(ISSUE_ACTION_NAMES.flatMap((verb) => (ISSUE_ACTIONS[verb].disposition === null ? [] : [[verb, ISSUE_ACTIONS[verb].disposition]]))).toEqual([["close", "resolved"], ["waive", "waived"], ["duplicate", "duplicate"], ["supersede", "superseded"]]);
  });
});

describe("remote issue reads", () => {
  async function observedRemote(label: string, extraIssues?: (base: RemoteSnapshot, scope: ReturnType<typeof positiveCheck>["scope"]) => RemoteSnapshot["issues"]): Promise<StoreContext> {
    const fixture = createRemoteScope(ROOT, label);
    const commit = fixture.publish();
    const context = fixture.context();
    await bindRemoteAuthority(context, fixture.batch(commit));
    const check = positiveCheck();
    const base = completeSnapshot(check);
    const snapshot: RemoteSnapshot = extraIssues ? { ...base, issues: extraIssues(base, check.scope) } : base;
    await ingestRemoteObservation(context, submission(commit, check, snapshot, 0));
    return context;
  }

  test("a remote checkout reads admitted findings and keeps an unmarked issue visible", async () => {
    const context = await observedRemote("issue-remote");
    const page = await listIssues(context, {});
    expect(page.total).toBe(1);
    expect(page.items[0]).toMatchObject({ id: REMOTE_IDS.issueRef, issueRef: REMOTE_IDS.issueRef, nativeStatus: "Todo" });
    expect(page.providerIssues).toEqual([expect.objectContaining({ kind: "provider-only", issueRef: null, nativeStatus: "Done" })]);
    expect(page.collaboration).toMatchObject({ source: "remote", completeness: "complete" });
    expect(await showIssue(context, REMOTE_IDS.issueRef)).toMatchObject({ issueRef: REMOTE_IDS.issueRef });
    expect(await showIssue(context, REMOTE_IDS.providerOnlyIssueId)).toMatchObject({ kind: "provider-only", issueRef: null, nativeStatus: "Done" });
    await expect(getIssue(context, REMOTE_IDS.providerOnlyIssueId)).rejects.toMatchObject({ code: "issue.scope-refused" });
    await expect(showIssue(context, "I-000001")).rejects.toMatchObject({ code: "issue.scope-refused" });
    await expect(closeIssue(context, REMOTE_IDS.issueRef, "resolved", { reason: "native done", references: ["native-status"], alignmentRef: "fixture" }, mut(crypto.randomUUID()))).rejects.toMatchObject({
      code: "collaboration.mode-unavailable",
      details: { recovery: expect.stringContaining("mstar issue-sync ingest") },
    });
    await expect(closeIssue(context, REMOTE_IDS.issueRef, "resolved", { reason: "native done", references: ["native-status"], alignmentRef: "fixture" }, mut(crypto.randomUUID(), "pm", { expectedRevision: 1 }))).rejects.toMatchObject({ code: "collaboration.mode-unavailable" });
  });

  test.each([
    {
      label: "issue-remote-page",
      keepUnmarked: true,
      extras: [
        ["aaaaaaaa-0000-4000-8000-000000000001", "Native newest", "2026-11-20T00:00:01.000Z"],
        ["aaaaaaaa-0000-4000-8000-000000000002", "Native middle", "2026-11-20T00:00:00.500Z"],
        ["aaaaaaaa-0000-4000-8000-000000000003", "Native oldest", "2026-11-19T00:00:00.000Z"],
      ],
      checks: [
        [{ limit: 2 }, ["Native newest", "Native middle"]],
        [{ limit: 2, offset: 2 }, ["Unmarked native issue", "Native oldest"]],
        [{ limit: 1, offset: 3 }, ["Native oldest"]],
      ],
    },
    {
      label: "issue-remote-page-instants",
      keepUnmarked: false,
      extras: [
        ["aaaaaaaa-0000-4000-8000-000000000001", "Fractional half", "2026-11-20T00:00:00.500Z"],
        ["aaaaaaaa-0000-4000-8000-000000000002", "Whole second", "2026-11-20T00:00:00Z"],
        ["aaaaaaaa-0000-4000-8000-000000000003", "Earlier", "2026-11-19T23:59:59.999Z"],
      ],
      checks: [
        [{ limit: 1 }, ["Fractional half"]],
        [{ limit: 2, offset: 1 }, ["Whole second", "Earlier"]],
      ],
    },
    {
      label: "issue-remote-page-submillis",
      keepUnmarked: false,
      extras: [
        ["aaaaaaaa-0000-4000-8000-000000000001", "Sub-millisecond earlier", "2026-11-20T00:00:00.000100Z"],
        ["aaaaaaaa-0000-4000-8000-000000000002", "Sub-millisecond later", "2026-11-20T00:00:00.000900Z"],
        ["aaaaaaaa-0000-4000-8000-000000000003", "Half second", "2026-11-20T00:00:00.5Z"],
        ["aaaaaaaa-0000-4000-8000-000000000004", "Half second padded", "2026-11-20T00:00:00.500Z"],
      ],
      checks: [
        [{ limit: 4 }, ["Half second", "Half second padded", "Sub-millisecond later", "Sub-millisecond earlier"]],
        [{ limit: 1, offset: 2 }, ["Sub-millisecond later"]],
      ],
    },
  ] as const)("provider-only pages order $label stably by instant and identity", async ({ label, keepUnmarked, extras, checks }) => {
    const context = await observedRemote(label, (base, scope) => [
      ...(keepUnmarked ? base.issues : base.issues.filter((issue) => issue.mstar !== null)),
      ...extras.map(([issueId, nativeTitle, providerUpdatedAt]) => ({ identity: { ...scope, issueId }, nativeTitle, nativeStatus: "Todo", providerUpdatedAt, mstar: null })),
    ]);
    for (const [query, expected] of checks) {
      const page = await listIssues(context, query);
      expect(page.total).toBe(1);
      expect(page.providerIssues?.map((issue) => issue.title)).toEqual([...expected]);
    }
  });
});

describe("cross-authority relations", () => {
  async function bareLane(repoKey: string): Promise<void> {
    const location = collaborationLocationOfRepoKey(repoKey, "local");
    mkdirSync(join(location.dbPath, ".."), { recursive: true, mode: 0o700 });
    await initializeCollaborationStore(location);
    await writeCollaborationStage(location, ({ db }) => {
      db.prepare("update collaboration_meta set authority_state = 'active' where id = 1").run();
    });
  }

  test("an unresolved relation reads toIssue null with the target's reference, and a local one is unchanged", async () => {
    const context = await freshActive("unresolved-relation-");
    const a = await captureIssue(context, baseInput(), mut("cap-unres-a"));
    const b = await captureIssue(context, baseInput({ occurrenceKey: "unres-b", rootCauseKey: "unres-other", title: "Staying" }), mut("cap-unres-b"));
    await linkIssue(context, a.issueId, { relation: "related", issueId: b.issueId }, mut("link-local", "pm", { expectedRevision: a.revision }));
    const aRef = ((await readCollab(context, (db) => db.prepare("select issue_ref from issues where id = ?").get(a.issueId))) as { issue_ref: string }).issue_ref;
    const gone = "mstar:issue:bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";
    await seedCollab(context, (db) => db.prepare("insert into relations(from_issue, relation, to_ref) values (?, 'blocks', ?)").run(a.issueId, gone));
    const detail = await getIssue(context, a.issueId);
    expect(detail.issueRef).toBe(aRef);
    expect(detail.relations).toContainEqual({ fromIssue: a.issueId, relation: "related", toIssue: b.issueId, toRef: null, title: "Staying" });
    expect(detail.relations).toContainEqual({ fromIssue: a.issueId, relation: "blocks", toIssue: null, toRef: gone, title: null });
  });

  test("a switched source record is refused by the domain read with collaboration.operation-partial", async () => {
    const context = await freshActive("switched-refusal-");
    const a = await captureIssue(context, baseInput(), mut("cap-switched"));
    const repoKey = resolveCollaborationLocation(context).repoKey;
    const aRef = ((await readCollab(context, (db) => db.prepare("select issue_ref from issues where id = ?").get(a.issueId))) as { issue_ref: string }).issue_ref;
    await seedCollab(context, (db) => {
      db.prepare(
        "insert into issue_moves(operation_id, role, request_hash, issue_ref, source_issue_id, destination_issue_id, " +
          "source_authority, destination_authority, actor, reason, phase, payload_json, " +
          "staged_counts, source_store_id, source_epoch, created_at, updated_at, route) " +
          "values ('move-refusal', 'source', 'hash', ?, ?, 'I-000001', ?, 'github.com/acme/elsewhere', " +
          "'project-manager', 'moved on', 'switched', '{}', '{}', 'store-one', 1, '2026-11-21T00:00:00.000Z', '2026-11-21T00:00:00.000Z', 'local-remote')",
      ).run(aRef, a.issueId, repoKey);
    });
    const refused = await getIssue(context, a.issueId).then(() => null, (error: unknown) => error as { code?: string; details?: Record<string, unknown> });
    expect(refused?.code).toBe("collaboration.operation-partial");
    expect(refused?.details).toMatchObject({ phase: "switched", operation_id: "move-refusal" });
  });

  test("a canonical related swap replaces the unresolved edge stored from the local issue", async () => {
    const context = await freshActive("related-swap-");
    const lower = await captureIssue(context, baseInput({ occurrenceKey: "swap-lower", rootCauseKey: "swap-lower", title: "Lower target" }), mut("cap-swap-lower"));
    const higher = await captureIssue(context, baseInput({ occurrenceKey: "swap-higher", rootCauseKey: "swap-higher", title: "Higher local" }), mut("cap-swap-higher"));
    expect(higher.issueId > lower.issueId).toBe(true);
    const lowerRef = ((await readCollab(context, (db) => db.prepare("select issue_ref from issues where id = ?").get(lower.issueId))) as { issue_ref: string }).issue_ref;
    await seedCollab(context, (db) => db.prepare("insert into relations(from_issue, relation, to_ref) values (?, 'related', ?)").run(higher.issueId, lowerRef));
    await linkIssue(context, higher.issueId, { relation: "related", issueId: lower.issueId }, mut("link-swap", "pm", { expectedRevision: higher.revision }));
    expect((await getIssue(context, higher.issueId)).relations).toEqual([{ fromIssue: lower.issueId, relation: "related", toIssue: higher.issueId, toRef: null, title: "Lower target" }]);
    expect(await readCollab(context, (db) => db.prepare("select count(*) as n from relations where to_ref = ?").get(lowerRef))).toEqual({ n: 0 });
  });

  test("an unresolved edge resolves in the transaction that admits its target back into the lane", async () => {
    const context = await freshActive("arrival-source-");
    await initializeStore(context).then((handle) => handle.close());
    const moving = await captureIssue(context, baseInput({ title: "Moving target" }), mut("cap-arrival-t"));
    const staying = await captureIssue(context, baseInput({ occurrenceKey: "arrival-b", rootCauseKey: "arrival-staying", title: "Staying" }), mut("cap-arrival-b"));
    await linkIssue(context, staying.issueId, { relation: "blocks", issueId: moving.issueId }, mut("link-arrival", "pm", { expectedRevision: staying.revision }));

    const bound = ctx("arrival-second-");
    const boundLocation = resolveCollaborationLocation(bound);
    await bareLane(boundLocation.repoKey);
    await moveAcrossAuthorities(context, { operationId: "move-out", actor: "pm", sourceIssueId: moving.issueId, destinationAuthority: boundLocation.repoKey, reason: "to the other authority" });

    const unresolved = await getIssue(context, staying.issueId);
    expect(unresolved.relations).toHaveLength(1);
    expect(unresolved.relations[0]).toMatchObject({ fromIssue: staying.issueId, relation: "blocks", toIssue: null, title: null });
    const movingRef = unresolved.relations[0]!.toRef!;
    expect(movingRef).toMatch(/^mstar:issue:/);

    const admitted = new DatabaseSync(boundLocation.dbPath);
    let admittedId: string;
    try {
      admittedId = (admitted.prepare("select destination_issue_id as id from issue_moves where operation_id = 'move-out'").get() as { id: string }).id;
    } finally {
      admitted.close();
    }
    await initializeStore(bound).then((handle) => handle.close());
    activate(bound);
    await moveAcrossAuthorities(bound, { operationId: "move-back", actor: "pm", sourceIssueId: admittedId, destinationAuthority: resolveCollaborationLocation(context).repoKey, reason: "back to the first authority" });

    const [edge, ...rest] = (await getIssue(context, staying.issueId)).relations;
    expect(rest).toHaveLength(0);
    expect(edge).toMatchObject({ relation: "blocks", toRef: null, title: "Moving target" });
    expect(edge?.toIssue).not.toBeNull();
    expect(await readCollab(context, (db) => db.prepare("select count(*) as n from relations where to_ref = ?").get(movingRef))).toEqual({ n: 0 });
  }, 120_000);
});
