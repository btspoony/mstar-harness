import { DatabaseSync } from "node:sqlite";
import { afterAll, beforeAll, describe, expect, spyOn, test } from "bun:test";
import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import * as nodeOs from "node:os";
import { join } from "node:path";
import { resolveCollaborationLocation } from "../kernel/collaboration-identity.js";
import { initializeCollaborationStore, writeCollaborationBinding } from "../kernel/collaboration-store.js";
import { assignIssueMilestone, closeIssue, getIssue, IssueError, listIssues, captureIssue } from "./issue-use-cases.js";
import { addMilestone, removeMilestone, readMilestonesOn as readMilestonesOnDb, updateMilestone } from "./issue-use-cases.js";
import type { StoreContext, StoreDb } from "../kernel/store-db.js";

const root = mkdtempSync(join(nodeOs.tmpdir(), "tmp-issue-milestone-"));
const HOME = join(root, "home");
mkdirSync(HOME);
let homeSpy: { mockRestore(): void } | undefined;
const repo = join(root, "repo");
mkdirSync(repo, { recursive: true });
execFileSync("git", ["init", "-q"], { cwd: repo, stdio: ["ignore", "ignore", "ignore"] });
execFileSync("git", ["remote", "add", "origin", "https://github.com/acme/issue-milestone.git"], { cwd: repo, stdio: ["ignore", "ignore", "ignore"] });
execFileSync("git", ["config", `url.${repo}.insteadOf`, "https://github.com/acme/issue-milestone.git"], { cwd: repo, stdio: ["ignore", "ignore", "ignore"] });
writeFileSync(join(repo, ".mstarc"), "[collaboration]\nmode=local\n");
const harness = join(repo, ".mstar");
const context: StoreContext = { harnessDir: harness };
let db: StoreDb;
let issueNumber = 0;
let issueRefSequence = 0;
function makeIssue(id: string): void {
  const issueRef = `mstar:issue:00000000-0000-4000-8000-${String(++issueRefSequence).padStart(12, "0")}`;
  db.prepare("insert into issues(id,title,kind,severity,impact,acceptance,created_at,updated_at,identity_key,issue_ref) values(?,'Issue','bug','high','impact','acceptance','now','now',?,?)").run(id, id, issueRef);
}
function revision(): number {
  const row = db.prepare("select revision from collaboration_meta where id=1").get() as { revision: number };
  return row.revision;
}
function issueRevision(id: string): number {
  const row = db.prepare("select revision from issues where id=?").get(id) as { revision: number };
  return row.revision;
}
function mutation(id: string, expectedRevision: number, expectedStoreRevision = revision(), actor = "project-manager") {
  return { operationId: id, actor, expectedRevision, expectedStoreRevision };
}
let milestoneId = "";
let otherMilestoneId = "";
beforeAll(async () => {
  homeSpy = spyOn(nodeOs, "homedir").mockImplementation(() => HOME);
  mkdirSync(harness, { recursive: true });
  const location = resolveCollaborationLocation(context);
  await initializeCollaborationStore(location);
  const seeded = new DatabaseSync(location.dbPath);
  let authority: { storeId: string; epoch: number } | null = null;
  try {
    seeded.prepare("update collaboration_meta set authority_state = 'active', activated_at = ? where id = 1").run(new Date().toISOString());
    const row = seeded.prepare("select store_id, authority_epoch from collaboration_meta where id = 1").get() as { store_id?: unknown; authority_epoch?: unknown } | undefined;
    if (typeof row?.store_id === "string" && typeof row?.authority_epoch === "number") authority = { storeId: row.store_id, epoch: row.authority_epoch };
  } finally {
    seeded.close();
  }
  if (authority === null) throw new Error("fixture: the staged collaboration lane records no store identity");
  writeCollaborationBinding(context, { repoKey: location.repoKey, mode: location.mode, storeId: authority.storeId, epoch: authority.epoch, binding: "active" });
  db = new DatabaseSync(location.dbPath);
  makeIssue("milestone-assignment-issue");
  makeIssue("milestone-membership-issue");
});
afterAll(() => { db.close(); homeSpy?.mockRestore(); rmSync(root, { recursive: true, force: true }); });

describe("issue milestone association", () => {
  test("summary and detail expose nullable milestone membership", async () => {
    expect((await listIssues(context, {})).items[0]?.milestoneId).toBeNull();
    expect((await getIssue(context, "milestone-assignment-issue")).milestoneId).toBeNull();
  });
  test("successful assignment authorizes by the project-manager seat and advances both revisions once", async () => {
    const made = await addMilestone(context, { name: `Milestone ${++issueNumber}`, effortSessions: null, ordinal: issueNumber }, { operationId: crypto.randomUUID(), expectedStoreRevision: revision() });
    milestoneId = made.milestoneId;
    const before = revision();
    const receipt = await assignIssueMilestone(context, "milestone-assignment-issue", { milestoneId, reason: "roadmap" }, mutation("milestone-assign", 1));
    expect(receipt).toMatchObject({ issueId: "milestone-assignment-issue", revision: 2, storeRevision: before + 1, created: false });
    expect((await getIssue(context, receipt.issueId)).milestoneId).toBe(milestoneId);
    expect((await listIssues(context, {})).items.find((issue) => issue.id === receipt.issueId)?.milestoneId).toBe(milestoneId);
  });
  test("a non-project-manager actor is refused before payload validation and mutates nothing", async () => {
    const before = revision();
    await expect(assignIssueMilestone(context, "milestone-assignment-issue", { milestoneId: null, reason: "clear" }, mutation("milestone-wrong-actor", 2, before, "fullstack-dev"))).rejects.toMatchObject({ code: "issue.scope-refused" });
    // The seat refusal precedes every payload check a blank request would fail.
    await expect(assignIssueMilestone(context, "milestone-assignment-issue", { milestoneId: " ", reason: " " }, mutation("milestone-seat-precedence", 2, before, "fullstack-dev"))).rejects.toMatchObject({ code: "issue.scope-refused" });
    expect(revision()).toBe(before);
    expect(issueRevision("milestone-assignment-issue")).toBe(2);
  });
  test("issue and store CAS refuse stale writes; exact replay preserves the original receipt", async () => {
    const before = revision();
    const req = { milestoneId: null, reason: "clear" };
    await expect(assignIssueMilestone(context, "milestone-assignment-issue", req, mutation("milestone-stale-issue", 1, before))).rejects.toMatchObject({ code: "issue.revision-conflict" });
    await expect(assignIssueMilestone(context, "milestone-assignment-issue", req, mutation("milestone-stale-store", 2, before - 1))).rejects.toMatchObject({ code: "milestone.revision-conflict" });
    const request = mutation("milestone-clear-replay", 2, before);
    const first = await assignIssueMilestone(context, "milestone-assignment-issue", req, request);
    expect(await assignIssueMilestone(context, "milestone-assignment-issue", req, request)).toEqual(first);
    expect(first).toMatchObject({ revision: 3, storeRevision: before + 1 });
    expect(revision()).toBe(before + 1);
  });
  test("assigns a repository milestone without a project ownership check", async () => {
    const other = await addMilestone(context, { name: "Repository milestone", effortSessions: null, ordinal: 0 }, { operationId: crypto.randomUUID(), expectedStoreRevision: revision() });
    makeIssue("milestone-cross-scope-issue");
    const receipt = await assignIssueMilestone(context, "milestone-cross-scope-issue", { milestoneId: other.milestoneId, reason: "repository scope" }, mutation("milestone-cross-scope", 1));
    expect(receipt).toMatchObject({ issueId: "milestone-cross-scope-issue", revision: 2, created: false });
    expect((await getIssue(context, receipt.issueId)).milestoneId).toBe(other.milestoneId);
  });
  test("invalid input and absent milestones use distinct refusal codes", async () => {
    const req = { milestoneId: null as string | null, reason: "valid" };
    await expect(assignIssueMilestone(context, "milestone-assignment-issue", { ...req, reason: " " }, mutation("milestone-invalid-reason", 3))).rejects.toMatchObject({ code: "issue.invalid-payload" });
    await expect(assignIssueMilestone(context, "milestone-assignment-issue", { ...req, milestoneId: " " }, mutation("milestone-invalid-id", 3))).rejects.toMatchObject({ code: "issue.invalid-payload" });
    await expect(assignIssueMilestone(context, "milestone-assignment-issue", { ...req, milestoneId: "missing-milestone" }, mutation("milestone-not-found", 3))).rejects.toMatchObject({ code: "milestone.not-found" });
  });
  test("supports explicit move and clear", async () => {
    const another = await addMilestone(context, { name: `Move target ${++issueNumber}`, effortSessions: null, ordinal: issueNumber }, { operationId: crypto.randomUUID(), expectedStoreRevision: revision() });
    otherMilestoneId = another.milestoneId;
    const moved = await assignIssueMilestone(context, "milestone-assignment-issue", { milestoneId: otherMilestoneId, reason: "reassign" }, mutation("milestone-move", 3));
    expect(moved.revision).toBe(4);
    expect((await getIssue(context, moved.issueId)).milestoneId).toBe(otherMilestoneId);
    const cleared = await assignIssueMilestone(context, moved.issueId, { milestoneId: null, reason: "unassign" }, mutation("milestone-clear", 4));
    expect(cleared.revision).toBe(5);
    expect((await getIssue(context, moved.issueId)).milestoneId).toBeNull();
  });
  test("delivered and dropped milestones refuse assignments", async () => {
    const delivered = await addMilestone(context, { name: "Terminal delivered", effortSessions: null, ordinal: ++issueNumber }, { operationId: crypto.randomUUID(), expectedStoreRevision: revision() });
    makeIssue("milestone-terminal-closed");
    const seated = await assignIssueMilestone(context, "milestone-terminal-closed", { milestoneId: delivered.milestoneId, reason: "prepare delivery" }, mutation("milestone-terminal-prepare", 1));
    await closeIssue(context, seated.issueId, "resolved", { reason: "done", references: ["test"], alignmentRef: "PM acceptance" }, { actor: "project-manager", operationId: "milestone-terminal-close", expectedRevision: seated.revision });
    await updateMilestone(context, delivered.milestoneId, { status: "active" }, { operationId: crypto.randomUUID(), expectedStoreRevision: revision() });
    await updateMilestone(context, delivered.milestoneId, { status: "delivered" }, { operationId: crypto.randomUUID(), expectedStoreRevision: revision() });
    await expect(assignIssueMilestone(context, "milestone-assignment-issue", { milestoneId: delivered.milestoneId, reason: "delivered" }, mutation("milestone-terminal-delivered", issueRevision("milestone-assignment-issue")))).rejects.toMatchObject({ code: "milestone.terminal" });
    const dropped = await addMilestone(context, { name: "Terminal dropped", effortSessions: null, ordinal: ++issueNumber }, { operationId: crypto.randomUUID(), expectedStoreRevision: revision() });
    await updateMilestone(context, dropped.milestoneId, { status: "dropped" }, { operationId: crypto.randomUUID(), expectedStoreRevision: revision() });
    await expect(assignIssueMilestone(context, "milestone-assignment-issue", { milestoneId: dropped.milestoneId, reason: "dropped" }, mutation("milestone-terminal-dropped", issueRevision("milestone-assignment-issue")))).rejects.toMatchObject({ code: "milestone.terminal" });
    const source = await addMilestone(context, { name: "Terminal source", effortSessions: null, ordinal: ++issueNumber }, { operationId: crypto.randomUUID(), expectedStoreRevision: revision() });
    makeIssue("milestone-terminal-source-issue");
    const sourceAssigned = await assignIssueMilestone(context, "milestone-terminal-source-issue", { milestoneId: source.milestoneId, reason: "source guard" }, mutation("milestone-terminal-source-assign", 1));
    await updateMilestone(context, source.milestoneId, { status: "dropped" }, { operationId: crypto.randomUUID(), expectedStoreRevision: revision() });
    await expect(assignIssueMilestone(context, sourceAssigned.issueId, { milestoneId: null, reason: "clear terminal source" }, mutation("milestone-terminal-source-clear", sourceAssigned.revision))).rejects.toMatchObject({ code: "milestone.terminal" });
  });
  test("failed assignment rolls back issue and store revisions", async () => {
    const before = revision();
    const issueBefore = issueRevision("milestone-assignment-issue");
    await expect(assignIssueMilestone(context, "milestone-assignment-issue", { milestoneId: "missing-milestone", reason: "fail" }, mutation("milestone-rollback", issueBefore, before))).rejects.toBeInstanceOf(IssueError);
    expect(revision()).toBe(before);
    expect(issueRevision("milestone-assignment-issue")).toBe(issueBefore);
  });
  test("capture and close paths preserve existing milestone membership", async () => {
    const made = await addMilestone(context, { name: `Membership ${++issueNumber}`, effortSessions: null, ordinal: issueNumber }, { operationId: crypto.randomUUID(), expectedStoreRevision: revision() });
    const assigned = await assignIssueMilestone(context, "milestone-membership-issue", { milestoneId: made.milestoneId, reason: "associate" }, mutation("milestone-membership-assign", 1));
    const capture = await captureIssue(context, { title: "Captured", kind: "bug", severity: "low", impact: "impact", acceptance: "acceptance", sourceIdentity: "milestone", rootCauseKey: "capture", acceptanceKey: "capture", occurrenceKey: "milestone-capture", sourceKind: "test", location: "test", observedBehavior: "observed", evidence: [], discoveredAt: "2026-09-29T00:00:00Z" }, { actor: "project-manager", operationId: "milestone-capture-op" });
    expect((await getIssue(context, assigned.issueId)).milestoneId).toBe(made.milestoneId);
    const closed = await closeIssue(context, assigned.issueId, "resolved", { reason: "done", references: ["test"], alignmentRef: "PM acceptance" }, { actor: "project-manager", operationId: "milestone-close", expectedRevision: assigned.revision });
    expect(capture.created).toBe(true);
    expect(closed.revision).toBe(assigned.revision + 1);
    expect((await getIssue(context, assigned.issueId)).milestoneId).toBe(made.milestoneId);
  });
});

describe("removeMilestone", () => {
  test("removes an empty milestone and refuses a milestone that still holds issues", async () => {
    const empty = await addMilestone(context, { name: "Removable", effortSessions: null, ordinal: 90 }, { operationId: "remove-empty-add", expectedStoreRevision: revision() });
    // The replay identity covers the caller's revision expectation, so the
    // retry re-presents the revision its first attempt was judged against.
    const removalRevision = revision();
    const receipt = await removeMilestone(context, empty.milestoneId, { operationId: "remove-empty", expectedStoreRevision: removalRevision });
    expect(receipt).toMatchObject({ milestoneId: empty.milestoneId, changed: true });
    // Idempotent replay through the shared operation ledger.
    expect(await removeMilestone(context, empty.milestoneId, { operationId: "remove-empty", expectedStoreRevision: removalRevision })).toEqual(receipt);

    const held = await addMilestone(context, { name: "Holding", effortSessions: null, ordinal: 91 }, { operationId: "remove-held-add", expectedStoreRevision: revision() });
    await assignIssueMilestone(
      context,
      "milestone-assignment-issue",
      { milestoneId: held.milestoneId, reason: "fixture" },
      mutation("remove-held-assign", issueRevision("milestone-assignment-issue")),
    );
    // The one hard stop, with its recovery named: reassign or clear first.
    const heldRefusal = (await removeMilestone(context, held.milestoneId, { operationId: "remove-held", expectedStoreRevision: revision() }).catch((error: unknown) => error)) as Error;
    expect(heldRefusal).toMatchObject({ code: "milestone.not-empty" });
    expect(heldRefusal.message).not.toContain("--project");
    expect(heldRefusal.message).toContain("mstar milestone assign");
    expect(heldRefusal.message).toContain("mstar milestone list");

    // A milestone carrying only RETIRED issues is still not empty: the refusal
    // counts every row and says so instead of reporting "open issues".
    const assigned = await getIssue(context, "milestone-assignment-issue");
    await closeIssue(
      context,
      "milestone-assignment-issue",
      "resolved",
      { reason: "settled for the removal fixture", references: ["issue-milestone.test.ts"], alignmentRef: "PM acceptance" },
      { actor: "project-manager", operationId: "remove-held-close", expectedRevision: assigned.revision },
    );
    const retiredRefusal = await removeMilestone(context, held.milestoneId, {
      operationId: "remove-held-retired",
      expectedStoreRevision: revision(),
    }).catch((error: unknown) => error);
    expect(retiredRefusal).toMatchObject({ code: "milestone.not-empty" });
    expect((retiredRefusal as Error).message).toContain("settled");
    expect((retiredRefusal as Error).message).toContain("mstar milestone assign");
    expect((retiredRefusal as Error).message).not.toContain("--project");
  });

  test("a stale expectedStoreRevision removal is refused and removes nothing", async () => {
    const milestone = await addMilestone(context, { name: "Stale guard", effortSessions: null, ordinal: 92 }, { operationId: "remove-stale-add", expectedStoreRevision: revision() });
    const current = revision();
    await expect(
      removeMilestone(context, milestone.milestoneId, { operationId: "remove-stale", expectedStoreRevision: current - 1 }),
    ).rejects.toMatchObject({ code: "milestone.revision-conflict" });
    // Nothing moved: the milestone and the store revision survive the refusal.
    expect(readMilestonesOnDb(db).milestones.some((entry) => entry.milestoneId === milestone.milestoneId)).toBe(true);
    expect(revision()).toBe(current);
  });
});
