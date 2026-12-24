import { afterAll, beforeAll, describe, expect, spyOn, test } from "bun:test";
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import * as nodeOs from "node:os";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { collaborationLocationOfRepoKey, resolveCollaborationLocation } from "../kernel/collaboration-identity.js";
import {
  initializeCollaborationStore,
  readCollaborationAuthority,
  readCollaborationStage,
  writeCollaborationStage,
} from "../kernel/collaboration-store.js";
import { appendOccurrence, captureIssue, getIssue, moveIssue, type CaptureInput } from "./issue-use-cases.js";
import { discardAcrossAuthorities, moveAcrossAuthorities, stageMove, discardMove } from "./cross-authority-move.js";
import { ensureCollaborationAuthority } from "./store-activation.js";
import { advanceIssueMove, readIssueMove } from "../kernel/contracts.js";
import { initializeStore, storeDbPath, type StoreContext, type StoreDb } from "../kernel/store-db.js";
import { executionRootTokenOf, reserveCompositeIntent, runExecution } from "../kernel/uow.js";

const root = mkdtempSync(join(tmpdir(), "issue-move-"));
const context: StoreContext = { harnessDir: join(root, ".mstar") };
const triple = { sourceIdentity: "review/move", rootCauseKey: "root-move", acceptanceKey: "accept-move" };
let db: StoreDb;
let homeSpy: { mockRestore(): void } | undefined;

function capture(occurrenceKey: string, keys = triple): CaptureInput {
  return {
    title: "Finding", kind: "bug", severity: "high", impact: "impact", acceptance: "acceptance",
    ...keys, occurrenceKey, sourceKind: "test", location: "src/example.ts", observedBehavior: "fails",
    evidence: ["repro"], discoveredAt: "2026-10-25T00:00:00Z",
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
function issueRow(id: string): Record<string, unknown> {
  return db.prepare("select identity_key, revision from issues where id = ?").get(id) as Record<string, unknown>;
}
function destinationLane(name: string): string {
  const repoKey = `github.com/acme/issue-move-dest-${name}`;
  const location = collaborationLocationOfRepoKey(repoKey, "local");
  mkdirSync(join(location.dbPath, ".."), { recursive: true, mode: 0o700 });
  return repoKey;
}
async function activeDestinationLane(name: string) {
  const repoKey = destinationLane(name);
  const location = collaborationLocationOfRepoKey(repoKey, "local");
  await initializeCollaborationStore(location);
  await writeCollaborationStage(location, ({ db: lane }) => lane.prepare("update collaboration_meta set authority_state = 'active' where id = 1").run());
  return { repoKey, location };
}
function moveIntentRow(operationId: string, phase: string): Record<string, unknown> | undefined {
  const execution = new DatabaseSync(storeDbPath(context));
  try {
    return execution
      .prepare("select phase, actor from execution_collaboration_intents where operation_id = ?")
      .get(`${operationId}:move-${phase}`) as Record<string, unknown> | undefined;
  } finally {
    execution.close();
  }
}
async function seedPreparedMoveIntent(
  operationId: string,
  phase: "verified" | "switched" | "published",
  issueId: string,
  destinationAuthority: string,
  actor: string,
): Promise<void> {
  const source = await readCollaborationAuthority(context);
  const frozenPayload = JSON.stringify({ move: operationId, phase, issue: issueId, destination: destinationAuthority });
  await runExecution(context, (tx) => {
    reserveCompositeIntent(
      tx,
      {
        key: { executionStoreId: tx.storeId, executionEpoch: tx.epoch, operationId: `${operationId}:move-${phase}` },
        kind: "issue-move",
        requestHash: createHash("sha256").update(frozenPayload, "utf8").digest("hex"),
        target: { repoKey: source.repoKey, mode: source.mode, storeId: source.storeId, epoch: source.epoch },
        scope: { workflowId: null, planId: null },
        actor,
        expectedExecution: executionRootTokenOf(tx),
        frozenPayload,
      },
      { revision: tx.execution.revision },
    );
  });
}

beforeAll(async () => {
  const home = join(root, "user-home");
  mkdirSync(home, { recursive: true });
  homeSpy = spyOn(nodeOs, "homedir").mockImplementation(() => home);
  execFileSync("git", ["init", "-q", "-b", "main"], { cwd: root });
  execFileSync("git", ["-c", "user.email=t@t", "-c", "user.name=t", "commit", "-q", "--allow-empty", "-m", "init"], { cwd: root });
  writeFileSync(join(root, ".mstarc"), `[collaboration]\nmode=local\nrepo_id=fixture-${root.toLowerCase().replace(/[^a-z0-9._-]+/g, "-").slice(-110)}\n`);
  mkdirSync(context.harnessDir, { recursive: true });
  (await initializeStore(context)).close();
  await ensureCollaborationAuthority(context);
  db = new DatabaseSync(resolveCollaborationLocation(context).dbPath) as unknown as StoreDb;
});
afterAll(() => {
  db.close();
  homeSpy?.mockRestore();
  rmSync(root, { recursive: true, force: true });
});

describe("repository-scoped issue move", () => {
  test("moves across repositories with a reason-only request and receipt", async () => {
    const issue = await captureIssue(context, capture("occ-moved"), { actor: "pm", operationId: "capture-moved" });
    const repoKey = destinationLane("moved");
    const location = collaborationLocationOfRepoKey(repoKey, "local");
    mkdirSync(join(location.dbPath, ".."), { recursive: true });
    await initializeCollaborationStore(location);
    await writeCollaborationStage(location, ({ db: lane }) => lane.prepare("update collaboration_meta set authority_state = 'active' where id = 1").run());
    const mutation = { actor: "pm", operationId: "move-moved", expectedRevision: issue.revision, expectedStoreRevision: revision() };
    const request = { reason: "another repository", toAuthority: repoKey };
    const identityKey = issueRow(issue.issueId)?.identity_key;
    const receipt = await moveIssue(context, issue.issueId, request, mutation);
    expect(receipt).toMatchObject({ operationId: "move-moved", phase: "published", destinationAuthority: repoKey, destinationIssueId: "I-000001", resumedFrom: null });
    expect(db.prepare("select count(*) as n from issues where id = ?").get(issue.issueId)).toEqual({ n: 0 });
    const landed = await readCollaborationStage(location, ({ db: lane }) => lane.prepare("select id, identity_key, issue_ref from issues").all());
    expect(landed).toEqual([{ id: "I-000001", identity_key: identityKey, issue_ref: receipt.issueRef }]);
    expect(await moveIssue(context, issue.issueId, request, mutation)).toEqual({ ...receipt, resumedFrom: "published" });
  }, 60_000);

  test("refuses an intra-repository move before writing", async () => {
    const issue = await captureIssue(context, capture("occ-same"), { actor: "pm", operationId: "capture-same" });
    const before = revision();
    await expect(moveIssue(context, issue.issueId, { reason: "same repository", toAuthority: resolveCollaborationLocation(context).repoKey }, {
      actor: "pm", operationId: "move-same", expectedRevision: issue.revision, expectedStoreRevision: before,
    })).rejects.toMatchObject({ code: "issue.scope-refused" });
    expect(revision()).toBe(before);
    expect(await getIssue(context, issue.issueId)).toMatchObject({ id: issue.issueId });
  });

  test("preserves the source fence and resumes from a persisted phase", async () => {
    const issue = await captureIssue(context, capture("occ-fenced"), { actor: "pm", operationId: "capture-fenced" });
    const repoKey = destinationLane("fenced");
    const location = collaborationLocationOfRepoKey(repoKey, "local");
    await initializeCollaborationStore(location);
    await writeCollaborationStage(location, ({ db: lane }) => lane.prepare("update collaboration_meta set authority_state = 'active' where id = 1").run());
    const mutation = { actor: "pm", operationId: "move-fenced", expectedRevision: issue.revision, expectedStoreRevision: revision() };
    await moveAcrossAuthorities(context, { ...mutation, sourceIssueId: issue.issueId, destinationAuthority: repoKey, reason: "fenced" }, "staged");
    await expect(appendOccurrence(context, issue.issueId, {
      ...triple, occurrenceKey: "occ-during-fence", sourceKind: "test", location: "src/fenced.ts", observedBehavior: "observed", evidence: [], discoveredAt: "2026-11-21T00:00:05.000Z",
    }, { actor: "pm", operationId: "occurrence-during-fence" })).rejects.toMatchObject({ code: "collaboration.operation-partial" });
    const resumed = await moveIssue(context, issue.issueId, { reason: "fenced", toAuthority: repoKey }, mutation);
    expect(resumed).toMatchObject({ phase: "published", resumedFrom: "staged" });
  }, 60_000);

  test("a reused operation id cannot change the destination or reason", async () => {
    const issue = await captureIssue(context, capture("occ-bound"), { actor: "pm", operationId: "capture-bound" });
    const repoKey = destinationLane("bound");
    const elsewhere = destinationLane("elsewhere");
    for (const key of [repoKey, elsewhere]) {
      const location = collaborationLocationOfRepoKey(key, "local");
      await initializeCollaborationStore(location);
      await writeCollaborationStage(location, ({ db: lane }) => lane.prepare("update collaboration_meta set authority_state = 'active' where id = 1").run());
    }
    const mutation = { actor: "pm", operationId: "move-bound", expectedRevision: issue.revision, expectedStoreRevision: revision() };
    await stageMove(context, { ...mutation, sourceIssueId: issue.issueId, destinationAuthority: repoKey, reason: "original" });
    await expect(moveIssue(context, issue.issueId, { reason: "hijacked", toAuthority: elsewhere }, mutation))
      .rejects.toMatchObject({ code: "store.operation-conflict", details: { differing_fields: ["destinationAuthority", "reason"] } });
    expect(await readCollaborationStage(collaborationLocationOfRepoKey(elsewhere, "local"), ({ db: lane }) => lane.prepare("select count(*) as n from issue_moves").get())).toEqual({ n: 0 });
    await discardMove(context, { ...mutation, sourceIssueId: issue.issueId, destinationAuthority: repoKey, reason: "original" });
  }, 60_000);

  test("discard restores the source and removes destination staging", async () => {
    const issue = await captureIssue(context, capture("occ-discard"), { actor: "pm", operationId: "capture-discard" });
    const repoKey = destinationLane("discard");
    const location = collaborationLocationOfRepoKey(repoKey, "local");
    await initializeCollaborationStore(location);
    await writeCollaborationStage(location, ({ db: lane }) => lane.prepare("update collaboration_meta set authority_state = 'active' where id = 1").run());
    const request = { operationId: "move-discard", actor: "pm", sourceIssueId: issue.issueId, destinationAuthority: repoKey, reason: "discard" };
    await stageMove(context, request);
    expect(await discardMove(context, request)).toMatchObject({ phase: "discarded", resumedFrom: "staged" });
    expect(await getIssue(context, issue.issueId)).toMatchObject({ id: issue.issueId });
    expect(await readCollaborationStage(location, ({ db: lane }) => lane.prepare("select count(*) as n from issue_moves").get())).toEqual({ n: 0 });
  }, 60_000);
});

describe("retired project-manager move recovery", () => {
  test("resumes unfinished moves recorded under project-manager to publication at every phase", async () => {
    for (const phase of ["staged", "verified", "switched"] as const) {
      const issue = await captureIssue(context, capture(`occ-retired-finish-${phase}`), {
        actor: "pm", operationId: `capture-retired-finish-${phase}`,
      });
      const destination = await activeDestinationLane(`retired-finish-${phase}`);
      const operationId = `move-retired-finish-${phase}`;
      const reason = "recorded before the actor clean cut";
      const recorded = {
        operationId, actor: "project-manager", sourceIssueId: issue.issueId,
        destinationAuthority: destination.repoKey, reason,
      };
      await moveAcrossAuthorities(context, recorded, phase);
      expect(readIssueMove(db, operationId, "source")).toMatchObject({ phase, actor: "project-manager" });

      await expect(moveIssue(context, issue.issueId, { reason: `${reason} changed`, toAuthority: destination.repoKey }, {
        actor: "pm", operationId, expectedRevision: issue.revision, expectedStoreRevision: revision(),
      })).rejects.toMatchObject({ code: "store.operation-conflict", details: { differing_fields: ["reason"] } });
      await expect(moveIssue(context, issue.issueId, { reason, toAuthority: destination.repoKey }, {
        actor: "mgr", operationId, expectedRevision: issue.revision, expectedStoreRevision: revision(),
      })).rejects.toMatchObject({ code: "store.operation-conflict", details: { differing_fields: ["actor"] } });

      const resumed = await moveIssue(context, issue.issueId, { reason, toAuthority: destination.repoKey }, {
        actor: "pm", operationId, expectedRevision: issue.revision, expectedStoreRevision: revision(),
      });
      expect(resumed).toMatchObject({ phase: "published", resumedFrom: phase });
      expect(readIssueMove(db, operationId, "source")).toMatchObject({ phase: "published", actor: "project-manager" });
      const admitted = await readCollaborationStage(destination.location, ({ db: lane }) => ({
        row: readIssueMove(lane, operationId, "destination"),
        issues: lane.prepare("select count(*) as n from issues").get(),
      }));
      expect(admitted.row).toMatchObject({ actor: "project-manager", destinationIssueId: "I-000001" });
      expect(admitted.issues).toEqual({ n: 1 });
    }
  }, 120_000);

  test("discards unfinished moves recorded under project-manager through the supported discard route", async () => {
    for (const phase of ["staged", "verified", "switched"] as const) {
      const issue = await captureIssue(context, capture(`occ-retired-discard-${phase}`), {
        actor: "pm", operationId: `capture-retired-discard-${phase}`,
      });
      const destination = await activeDestinationLane(`retired-discard-${phase}`);
      const operationId = `move-retired-discard-${phase}`;
      const reason = "recorded before the actor clean cut";
      const recorded = {
        operationId, actor: "project-manager", sourceIssueId: issue.issueId,
        destinationAuthority: destination.repoKey, reason,
      };
      if (phase === "switched") {
        await moveAcrossAuthorities(context, recorded, "verified");
        advanceIssueMove(db, { operationId, role: "source", from: "verified", to: "switched" });
      } else {
        await moveAcrossAuthorities(context, recorded, phase);
      }
      expect(readIssueMove(db, operationId, "source")).toMatchObject({ phase, actor: "project-manager" });

      const request = {
        operationId, actor: "pm", sourceIssueId: issue.issueId,
        destinationAuthority: destination.repoKey, reason, expectedRevision: issue.revision,
      };
      const receipt = phase === "switched"
        ? await discardMove(context, request)
        : await discardAcrossAuthorities(context, request);
      expect(receipt).toMatchObject({ phase: "discarded", resumedFrom: phase });
      expect(readIssueMove(db, operationId, "source")).toMatchObject({ phase: "discarded", actor: "project-manager" });
      expect(await getIssue(context, issue.issueId)).toMatchObject({ id: issue.issueId });
      expect(await readCollaborationStage(destination.location, ({ db: lane }) => lane.prepare("select count(*) as n from issues").get())).toEqual({ n: 0 });
      if (phase === "switched") {
        expect(await readCollaborationStage(destination.location, ({ db: lane }) => lane.prepare("select count(*) as n from issue_moves").get())).toEqual({ n: 0 });
      }
    }
  }, 120_000);

  test("a fresh move under project-manager still refuses with issue.scope-refused", async () => {
    const issue = await captureIssue(context, capture("occ-retired-fresh"), { actor: "pm", operationId: "capture-retired-fresh" });
    const destination = await activeDestinationLane("retired-fresh");
    const refused = await moveIssue(context, issue.issueId, { reason: "fresh", toAuthority: destination.repoKey }, {
      actor: "project-manager", operationId: "move-retired-fresh",
      expectedRevision: issue.revision, expectedStoreRevision: revision(),
    }).then(() => null, (error: unknown) => error as { code?: string; message?: string });
    expect(refused?.code).toBe("issue.scope-refused");
    expect(refused?.message).toContain("--actor pm");
    expect(readIssueMove(db, "move-retired-fresh", "source")).toBeNull();
  });

  test("resumes a prepared move-transition intent recorded under project-manager as pm", async () => {
    for (const at of ["staged", "verified", "switched"] as const) {
      const next = at === "staged" ? "verified" : at === "verified" ? "switched" : "published";
      const issue = await captureIssue(context, capture(`occ-retired-prepared-${at}`), {
        actor: "pm", operationId: `capture-retired-prepared-${at}`,
      });
      const destination = await activeDestinationLane(`retired-prepared-${at}`);
      const operationId = `move-retired-prepared-${at}`;
      const reason = "recorded before the actor clean cut";
      const recorded = {
        operationId, actor: "project-manager", sourceIssueId: issue.issueId,
        destinationAuthority: destination.repoKey, reason,
      };
      await moveAcrossAuthorities(context, recorded, at);
      expect(readIssueMove(db, operationId, "source")).toMatchObject({ phase: at, actor: "project-manager" });

      await seedPreparedMoveIntent(operationId, next, issue.issueId, destination.repoKey, "project-manager");
      expect(moveIntentRow(operationId, next)).toMatchObject({ phase: "prepared", actor: "project-manager" });

      await expect(moveIssue(context, issue.issueId, { reason, toAuthority: destination.repoKey }, {
        actor: "mgr", operationId, expectedRevision: issue.revision, expectedStoreRevision: revision(),
      })).rejects.toMatchObject({ code: "store.operation-conflict", details: { differing_fields: ["actor"] } });
      await expect(moveIssue(context, issue.issueId, { reason: `${reason} changed`, toAuthority: destination.repoKey }, {
        actor: "pm", operationId, expectedRevision: issue.revision, expectedStoreRevision: revision(),
      })).rejects.toMatchObject({ code: "store.operation-conflict", details: { differing_fields: ["reason"] } });
      expect(moveIntentRow(operationId, next)).toMatchObject({ phase: "prepared", actor: "project-manager" });

      const resumed = await moveIssue(context, issue.issueId, { reason, toAuthority: destination.repoKey }, {
        actor: "pm", operationId, expectedRevision: issue.revision, expectedStoreRevision: revision(),
      });
      expect(resumed).toMatchObject({ phase: "published", resumedFrom: at });
      expect(readIssueMove(db, operationId, "source")).toMatchObject({ phase: "published", actor: "project-manager" });
      expect(moveIntentRow(operationId, next)).toMatchObject({ phase: "confirmed", actor: "project-manager" });
      const admitted = await readCollaborationStage(destination.location, ({ db: lane }) => ({
        row: readIssueMove(lane, operationId, "destination"),
        issues: lane.prepare("select count(*) as n from issues").get(),
      }));
      expect(admitted.row).toMatchObject({ actor: "project-manager", destinationIssueId: "I-000001" });
      expect(admitted.issues).toEqual({ n: 1 });
    }
  }, 120_000);
});
