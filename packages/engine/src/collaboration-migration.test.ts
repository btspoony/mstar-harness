/**
 * collaboration-migration.test.ts — the bounded remote migration lane: export fidelity, one-observation
 * admission, the 100-item bound, idempotent replay, per-item settlement with ONE base invalidation, and
 * partial-failure recovery through the existing outbox verbs.
 */
import { execFileSync } from "node:child_process";
import { randomUUID } from "node:crypto";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import * as nodeOs from "node:os";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { afterAll, beforeAll, describe, expect, spyOn, test } from "bun:test";
import { resolveCollaborationLocation } from "./collaboration-identity.js";
import {
  abandonRemoteIntent,
  admitRemoteBatch,
  bindRemoteAuthority,
  ingestRemoteObservation,
  recordRemoteBatchReceipt,
  type RemoteBatchAdmission,
  type RemoteMigrationPermitItem,
} from "./collaboration-remote.js";
import {
  exportRemoteMigration,
  manifestDigestOf,
  REMOTE_MIGRATION_BATCH_LIMIT,
  type RemoteMigrationManifest,
} from "./collaboration-migration.js";
import { initializeCollaborationStore, mintIssueRef, writeCollaborationBinding } from "./collaboration-store.js";
import { derivedOperationUuid } from "./composite-identity.js";
import { remoteBatchReceiptDocumentSchema, remoteMigrationManifestSchema } from "./remote-documents.js";
import type { StoreContext } from "./store-db.js";
import { completeSnapshot, createRemoteScope, positiveCheck, REMOTE_IDS, submission } from "./remote-scope.fixture.js";

const ROOT = mkdtempSync(join(tmpdir(), "mstar-migration-test-"));
const HOME = join(ROOT, "home");
const AT = "2026-11-20T00:00:00.000Z";
const PROJECT = REMOTE_IDS.projectId;
const MILESTONE = "migrated-milestone";
let homeSpy: { mockRestore(): void } | undefined;

beforeAll(() => {
  mkdirSync(HOME, { recursive: true });
  homeSpy = spyOn(nodeOs, "homedir").mockImplementation(() => HOME);
});
afterAll(() => {
  homeSpy?.mockRestore();
  rmSync(ROOT, { recursive: true, force: true });
});

function git(cwd: string, ...args: string[]): void {
  execFileSync("git", args, { cwd, stdio: ["ignore", "ignore", "ignore"] });
}

/** One local checkout whose origin resolves to a local path, so repo identity needs no network. */
function localCheckout(name: string): StoreContext {
  const repo = join(ROOT, name);
  mkdirSync(repo, { recursive: true });
  git(repo, "init", "-q");
  git(repo, "remote", "add", "origin", `https://github.com/acme/${name}.git`);
  git(repo, "config", `url.${repo}.insteadOf`, `https://github.com/acme/${name}.git`);
  writeFileSync(join(repo, ".mstarc"), "[collaboration]\nmode=local\n");
  return { harnessDir: join(repo, ".mstar") };
}

type LocalLane = Readonly<{ context: StoreContext; db: DatabaseSync }>;

/**
 * A local lane holding one project, one milestone and `issueCount` issues (the first carries one
 * occurrence, one transition, one provenance row and one relation to the second).
 */
async function localLane(name: string, issueCount: number): Promise<LocalLane> {
  const context = localCheckout(name);
  mkdirSync(context.harnessDir!, { recursive: true });
  const location = resolveCollaborationLocation(context);
  const authority = await initializeCollaborationStore(location);
  const db = new DatabaseSync(location.dbPath);
  db.prepare("update collaboration_meta set authority_state = 'active', activated_at = ? where id = 1").run(AT);
  writeCollaborationBinding(context, { ...authority, binding: "active" });
  db.prepare(
    "insert into projects(project_id, title, description, relative_path, lifecycle, revision, registered_at, updated_at) " +
      "values (?, ?, null, ?, 'active', 1, ?, ?)",
  ).run(PROJECT, "Migration project", `${PROJECT}/roadmap.md`, AT, AT);
  db.prepare(
    "insert into project_milestones(milestone_id, project_id, project_kind, name, effort_sessions, status, ordinal, revision, " +
      "created_at, updated_at) values (?, ?, 'project', ?, 4, 'active', 2, 5, ?, ?)",
  ).run(MILESTONE, PROJECT, "Migrated delivery", AT, AT);
  const refs: string[] = [];
  for (let index = 0; index < issueCount; index += 1) {
    const id = `I-${String(index + 1).padStart(6, "0")}`;
    const ref = mintIssueRef();
    refs.push(ref);
    db.prepare(
      "insert into issues(id, project_id, title, kind, severity, disposition, impact, acceptance, owner, registered_at, " +
        "closed_at, closure_note, created_at, updated_at, revision, provider, identity_key, issue_ref, milestone_id) " +
        "values (?, ?, ?, 'bug', 'high', 'open', 'impact', 'acceptance', null, ?, null, null, ?, ?, 7, 'local', ?, ?, ?)",
    ).run(id, PROJECT, `Issue ${index + 1}`, AT, AT, AT, `${PROJECT}:${id}`, ref, index === 0 ? MILESTONE : null);
  }
  db.prepare(
    "insert into occurrences(issue_id, occurrence_key, source_kind, source_identity, root_cause_key, acceptance_key, " +
      "location, observed_behavior, evidence_json, discovered_at, recorded_at, imported) " +
      "values ('I-000001', 'occ-1', 'review', 'review:1', 'root', 'accept', 'src/a.ts', 'observed', '[\"evidence\"]', ?, ?, 0)",
  ).run(AT, AT);
  db.prepare(
    "insert into issue_transitions(issue_id, from_disposition, to_disposition, actor, occurred_at, recorded_at, reason, " +
      "evidence_json, imported, issue_revision) values ('I-000001', 'open', 'resolved', 'dev', ?, ?, 'fixed', '{}', 0, 7)",
  ).run(AT, AT);
  db.prepare(
    "insert into provenance(issue_id, kind, target, source_hash, legacy_project, legacy_bucket, legacy_entry_id, legacy_json, " +
      "imported_at, origin) values ('I-000001', 'capture', 'review', ?, null, null, null, null, ?, 'scoped')",
  ).run("a".repeat(64), AT);
  if (issueCount > 1) {
    db.prepare("insert into relations(from_issue, relation, to_issue) values ('I-000001', 'blocks', 'I-000002')").run();
  }
  return { context, db };
}

async function exportedManifest(name: string, issueCount = 2): Promise<RemoteMigrationManifest> {
  const lane = await localLane(name, issueCount);
  try {
    const exported = await exportRemoteMigration(lane.context, { projectId: PROJECT, migrationId: randomUUID() });
    return exported.manifest;
  } finally {
    lane.db.close();
  }
}

type RemoteLane = Readonly<{ context: StoreContext; commit: string; db: DatabaseSync }>;

async function remoteLane(name: string): Promise<RemoteLane> {
  const fixture = createRemoteScope(ROOT, name);
  const commit = fixture.publish();
  const context = fixture.context();
  await bindRemoteAuthority(context, fixture.batch(commit));
  const check = positiveCheck();
  await ingestRemoteObservation(context, submission(commit, check, completeSnapshot(check), 0));
  return { context, commit, db: new DatabaseSync(resolveCollaborationLocation(context).dbPath) };
}

function permitOf(admission: RemoteBatchAdmission): Extract<RemoteBatchAdmission, { kind: "permit" }> {
  if (admission.kind !== "permit") throw new Error(`fixture: admission returned ${admission.kind}, not a permit`);
  return admission;
}

function confirmedReceipt(permit: RemoteMigrationPermitItem, recordId: string): Record<string, unknown> {
  const request = permit.frozenRequest;
  return {
    version: 1,
    selectorCommit: request.binding.selectorCommit,
    generation: request.binding.generation,
    projectId: request.binding.projectKey,
    operationId: permit.operationId,
    attemptId: permit.attemptId,
    requestHash: permit.requestHash,
    observedAt: new Date().toISOString(),
    outcome: {
      kind: "confirmed",
      identity: {
        provider: request.binding.provider,
        workspaceId: request.binding.workspaceId,
        teamId: request.binding.teamId,
        projectId: request.binding.projectId,
        issueId: request.event.change.kind === "issue-create" ? recordId : request.target,
      },
      recordId: request.event.change.kind === "issue-create" ? recordId : randomUUID(),
      event: request.event,
    },
  };
}

function batchOf(lane: RemoteLane, batchId: string) {
  return lane.db
    .prepare("select item_count, from_index, observation_revision, attempt_id from remote_outbox_batches where batch_id = ?")
    .get(batchId) as { item_count?: unknown; from_index?: unknown; observation_revision?: unknown; attempt_id?: unknown };
}

function observation(lane: RemoteLane): { revision: number; completeness: string } {
  const row = lane.db
    .prepare("select revision, completeness from remote_observations where project_key = ?")
    .get(PROJECT) as { revision?: unknown; completeness?: unknown };
  return { revision: Number(row.revision), completeness: String(row.completeness) };
}

describe("migrate-export", () => {
  test("preserves identity, timestamps, revision and history, and carries no catalog payload", async () => {
    const lane = await localLane("export-fidelity", 2);
    try {
      const migrationId = randomUUID();
      const exported = await exportRemoteMigration(lane.context, { projectId: PROJECT, migrationId });
      const manifest = exported.manifest;
      expect(exported.manifestDigest).toBe(manifestDigestOf(manifest));
      // Bun's toMatchObject substitutes asymmetric matchers into the received object, so the
      // source fields are read directly and the manifest stays exactly what the export wrote.
      expect(manifest.source.epoch).toBe(1);
      expect(manifest.source.repoKey).toContain("github.com/acme/");
      expect(manifest.milestones).toEqual([
        {
          milestoneId: MILESTONE,
          name: "Migrated delivery",
          effortSessions: 4,
          status: "active",
          ordinal: 2,
          revision: 5,
          createdAt: AT,
          updatedAt: AT,
        },
      ]);
      expect(manifest.issues).toHaveLength(2);
      const first = manifest.issues[0]!;
      expect(first.fields).toMatchObject({
        title: "Issue 1",
        revision: 7,
        milestoneId: MILESTONE,
        createdAt: AT,
        updatedAt: AT,
      });
      expect(first.occurrences).toHaveLength(1);
      expect(first.transitions).toHaveLength(1);
      expect(first.provenance).toHaveLength(1);
      expect(first.projectMoves).toEqual([]);
      expect(first.relations).toEqual([{ relation: "blocks", target: manifest.issues[1]!.issueRef }]);
      expect(manifest.issues[1]!.fields).toMatchObject({ milestoneId: null, revision: 7 });
      // The published `migrate-admit --input` schema accepts the document the export writes.
      expect(remoteMigrationManifestSchema.safeParse(manifest).error?.issues ?? []).toEqual([]);
      // The document catalog is execution authority and never travels in a migration item.
      expect("catalogEntities" in first).toBe(false);
      expect(JSON.stringify(manifest)).not.toContain("catalogEntities");
    } finally {
      lane.db.close();
    }
  });

  test("refuses a remote checkout: export runs before the remote bind retires the lane", async () => {
    const remote = await remoteLane("export-remote-refusal");
    try {
      await expect(
        exportRemoteMigration(remote.context, { projectId: PROJECT, migrationId: randomUUID() }),
      ).rejects.toMatchObject({ code: "collaboration.mode-unavailable" });
    } finally {
      remote.db.close();
    }
  });
});

describe("migrate-admit", () => {
  test("one observation admits the milestone set plus at most 100 items under one batch and one permit", async () => {
    const manifest = await exportedManifest("admit-bound", 101);
    const remote = await remoteLane("admit-bound");
    try {
      const admission = permitOf(await admitRemoteBatch(remote.context, manifest, 0, PROJECT));
      expect(admission.permits).toHaveLength(REMOTE_MIGRATION_BATCH_LIMIT);
      expect(admission.excluded).toEqual([]);
      expect(admission.total).toBe(101);
      expect(admission.from).toBe(0);
      expect(admission.observation).toMatchObject({ generation: 3, revision: 1 });
      const batch = batchOf(remote, admission.batchId);
      expect(batch).toMatchObject({ item_count: 100, from_index: 0, observation_revision: 1 });
      expect(new Set(admission.permits.map((entry) => entry.attemptId)).size).toBe(100);
      const rows = remote.db
        .prepare("select operation_id, state, batch_id, attempt_id, batch_id as batch from remote_outbox where batch_id = ?")
        .all(admission.batchId) as Array<Record<string, unknown>>;
      expect(rows).toHaveLength(100);
      for (const row of rows) {
        expect(row.state).toBe("unconfirmed");
        expect(typeof row.attempt_id).toBe("string");
        expect(row.batch).toBe(admission.batchId);
      }
      const milestone = admission.permits.find((entry) => entry.frozenRequest.event.change.kind === "project-replace");
      const project = milestone?.frozenRequest.event.change;
      if (project?.kind !== "project-replace") throw new Error("fixture: the milestone item is not a project-replace");
      const milestones = project.project.milestones as Array<{ milestoneId: string }>;
      expect(milestones.map((entry) => entry.milestoneId)).toEqual(["milestone-1", MILESTONE]);
      expect("catalogEntities" in project.project).toBe(false);
      expect("catalogLinks" in project.project).toBe(false);
      // An item beyond the window is not admitted yet, and the admission keeps the binding's FIFO:
      // the next window waits for this batch's outcomes.
      const lastIssueRef = manifest.issues[100]!.issueRef;
      expect(admission.permits.some((entry) => entry.operationId === derivedOperationUuid(`migrate:${manifest.migrationId}:${lastIssueRef}`))).toBe(false);
      await expect(admitRemoteBatch(remote.context, manifest, 99, PROJECT)).rejects.toMatchObject({
        code: "remote.dispatch-refused",
      });
      await expect(admitRemoteBatch(remote.context, manifest, 500, PROJECT)).rejects.toMatchObject({
        code: "remote.input-invalid",
      });
    } finally {
      remote.db.close();
    }
  });

  test("derives per-item ids, replays without a second permit, and conflicts on changed content", async () => {
    const manifest = await exportedManifest("admit-replay");
    const remote = await remoteLane("admit-replay");
    try {
      const first = permitOf(await admitRemoteBatch(remote.context, manifest, 0, PROJECT));
      expect(first.permits).toHaveLength(3);
      for (const [index, item] of manifest.issues.entries()) {
        const permit = first.permits[index]!;
        expect(permit.operationId).toBe(derivedOperationUuid(`migrate:${manifest.migrationId}:${item.issueRef}`));
        expect(permit.frozenRequest.event.operationId).toBe(permit.operationId);
      }
      expect(first.permits[2]!.operationId).toBe(derivedOperationUuid(`migrate:${manifest.migrationId}:milestones`));
      const replay = await admitRemoteBatch(remote.context, manifest, 0, PROJECT);
      expect(replay).toMatchObject({ kind: "state", batchId: first.batchId });
      expect(replay.kind === "state" ? replay.excluded.map((entry) => entry.state) : []).toEqual([
        "unconfirmed",
        "unconfirmed",
        "unconfirmed",
      ]);
      const changed: RemoteMigrationManifest = {
        ...manifest,
        issues: manifest.issues.map((item, index) =>
          index === 0 ? { ...item, fields: { ...item.fields, title: "Issue 1 (edited)" } } : item,
        ),
      };
      await expect(admitRemoteBatch(remote.context, changed, 0, PROJECT)).rejects.toMatchObject({
        code: "remote.operation-conflict",
      });
    } finally {
      remote.db.close();
    }
  });

  test("refuses an issue reference the observed authority already binds", async () => {
    const manifest = await exportedManifest("admit-bound-ref");
    const remote = await remoteLane("admit-bound-ref");
    try {
      const bound: RemoteMigrationManifest = {
        ...manifest,
        issues: manifest.issues.map((item, index) =>
          index === 0 ? { ...item, issueRef: REMOTE_IDS.issueRef as typeof item.issueRef } : item,
        ),
      };
      await expect(admitRemoteBatch(remote.context, bound, 0, PROJECT)).rejects.toMatchObject({
        code: "remote.scope-mismatch",
      });
      expect(remote.db.prepare("select count(*) as n from remote_outbox").get()).toEqual({ n: 0 });
      expect(remote.db.prepare("select count(*) as n from remote_outbox_batches").get()).toEqual({ n: 0 });
    } finally {
      remote.db.close();
    }
  });
});

describe("migrate-receipt", () => {
  test("settles every item in one transaction and invalidates the observation base once", async () => {
    const manifest = await exportedManifest("receipt-settle");
    const remote = await remoteLane("receipt-settle");
    try {
      const admission = permitOf(await admitRemoteBatch(remote.context, manifest, 0, PROJECT));
      const before = observation(remote);
      expect(before).toEqual({ revision: 1, completeness: "complete" });
      const receipts = admission.permits.map((permit) => confirmedReceipt(permit, randomUUID()));
      const document = {
        version: 1 as const,
        batchId: admission.batchId,
        attemptId: admission.attemptId,
        receipts,
      };
      // The published `migrate-receipt --input` schema accepts the document the host submits.
      expect(remoteBatchReceiptDocumentSchema.safeParse(document).success).toBe(true);
      const result = await recordRemoteBatchReceipt(remote.context, document);
      expect(result.baseInvalidated).toBe(true);
      expect(result.items.map((item) => item.state)).toEqual(["confirmed", "confirmed", "confirmed"]);
      expect(result.items[0]!.issueRef).toBe(manifest.issues[0]!.issueRef);
      expect(result.items[2]!.issueRef).toBeNull();
      // ONE invalidation for three settled items.
      expect(observation(remote)).toEqual({ revision: 2, completeness: "unavailable" });
      const replay = await recordRemoteBatchReceipt(remote.context, {
        version: 1,
        batchId: admission.batchId,
        attemptId: admission.attemptId,
        receipts,
      });
      expect(replay.baseInvalidated).toBe(false);
      expect(observation(remote).revision).toBe(2);
    } finally {
      remote.db.close();
    }
  });

  test("recovers a partial failure through the existing outbox verbs", async () => {
    const manifest = await exportedManifest("receipt-partial");
    const remote = await remoteLane("receipt-partial");
    try {
      const admission = permitOf(await admitRemoteBatch(remote.context, manifest, 0, PROJECT));
      const [firstIssue, secondIssue, milestone] = admission.permits;
      // One item landed, one was provably never sent, one stays uncertain.
      const partial = await recordRemoteBatchReceipt(remote.context, {
        version: 1,
        batchId: admission.batchId,
        attemptId: admission.attemptId,
        receipts: [
          confirmedReceipt(firstIssue!, randomUUID()),
          {
            version: 1,
            selectorCommit: secondIssue!.frozenRequest.binding.selectorCommit,
            generation: secondIssue!.frozenRequest.binding.generation,
            projectId: secondIssue!.frozenRequest.binding.projectKey,
            operationId: secondIssue!.operationId,
            attemptId: secondIssue!.attemptId,
            requestHash: secondIssue!.requestHash,
            observedAt: new Date().toISOString(),
            outcome: { kind: "not-sent", code: "preflight-refused" },
          },
        ],
      });
      expect(partial.items.map((item) => item.state)).toEqual(["confirmed", "unconfirmed"]);
      await abandonRemoteIntent(remote.context, {
        operationId: secondIssue!.operationId,
        reason: "the provider refused this item",
      });
      // The confirmed item invalidated the base, so the next window starts from one fresh observation.
      const check = positiveCheck();
      await ingestRemoteObservation(
        remote.context,
        submission(remote.commit, check, completeSnapshot(check), observation(remote).revision),
      );
      const pending = await admitRemoteBatch(remote.context, manifest, 0, PROJECT);
      expect(pending).toMatchObject({ kind: "state", batchId: admission.batchId });
      if (pending.kind !== "state") throw new Error("fixture: a fully settled admission returned a permit");
      expect(pending.excluded).toEqual(
        expect.arrayContaining([
          { operationId: firstIssue!.operationId, issueRef: manifest.issues[0]!.issueRef, state: "confirmed" },
          { operationId: secondIssue!.operationId, issueRef: manifest.issues[1]!.issueRef, state: "abandoned" },
          { operationId: milestone!.operationId, issueRef: null, state: "unconfirmed" },
        ]),
      );
      expect(pending.excluded).toHaveLength(3);
    } finally {
      remote.db.close();
    }
  });
});
