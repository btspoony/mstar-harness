/** see skills/mstar-remote-collaboration/references/batch-migration.md for the remote migration lane. */
import { execFileSync } from "node:child_process";
import { randomUUID } from "node:crypto";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import * as nodeOs from "node:os";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { afterAll, beforeAll, describe, expect, setDefaultTimeout, spyOn, test } from "bun:test";
import { resolveCollaborationLocation } from "../../kernel/collaboration-identity.js";
import {
  abandonRemoteIntent,
  admitRemoteBatch,
  admitRemoteBatchDocument,
  admitRemoteBatchText,
  bindRemoteAuthority,
  conflictMerged,
  dispatchRemoteBatch,
  dispatchRemoteIntent,
  ingestRemoteObservation,
  prepareRemoteProjectWrite,
  prepareRemoteIntent,
  prepareRemoteResolution,
  readRemoteIntent,
  recordRemoteBatchReceipt,
  recordRemoteReceipt,
  remoteEventHead,
  type RemoteBatchAdmission,
  type RemoteBatchAdmissionItem,
  type RemoteBatchDispatch,
  type RemoteSnapshot,
} from "./collaboration-remote.js";
import {
  exportRemoteMigration,
  REMOTE_MIGRATION_BATCH_LIMIT,
  type RemoteMigrationManifest,
} from "./collaboration-migration.js";
import { initializeCollaborationStore, mintIssueRef, writeCollaborationBinding } from "../../kernel/collaboration-store.js";
import { derivedOperationUuid } from "../../kernel/composite-identity.js";
import { remoteBatchReceiptDocumentSchema, remoteMigrationManifestSchema } from "./remote-documents.js";
import type { StoreContext } from "../../kernel/store-db.js";
import { completeSnapshot, conflictFrozenIntent, createRemoteScope, positiveCheck, REMOTE_IDS, submission } from "../../remote-scope.fixture.js";

setDefaultTimeout(240_000);

const ROOT = mkdtempSync(join(tmpdir(), "mstar-migration-test-"));
const HOME = join(ROOT, "home");
const AT = "2026-11-20T00:00:00.000Z";
const PROJECT = REMOTE_IDS.projectId;
const MILESTONE = "migrated-milestone";
const MILESTONE_TWO = "migrated-milestone-two";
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
  db.exec("begin");
  try {
    for (let index = 0; index < issueCount; index += 1) {
      const id = `I-${String(index + 1).padStart(6, "0")}`;
      db.prepare(
        "insert into issues(id, project_id, title, kind, severity, disposition, impact, acceptance, owner, registered_at, " +
          "closed_at, closure_note, created_at, updated_at, revision, provider, identity_key, issue_ref, milestone_id) " +
          "values (?, ?, ?, 'bug', 'high', 'open', 'impact', 'acceptance', null, ?, null, null, ?, ?, 7, 'local', ?, ?, ?)",
      ).run(id, PROJECT, `Issue ${index + 1}`, AT, AT, AT, `${PROJECT}:${id}`, mintIssueRef(), index === 0 ? MILESTONE : null);
    }
    db.exec("commit");
  } catch (error) {
    db.exec("rollback");
    throw error;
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
  db.prepare(
    "insert into issue_project_moves(issue_id, from_project_id, to_project_id, actor, reason, occurred_at, recorded_at, " +
      "issue_revision) values ('I-000001', 'old-project', ?, 'dev', 'moved', ?, ?, 6)",
  ).run(PROJECT, AT, AT);
  return { context, db };
}

type ExportedManifest = Readonly<{
  manifest: RemoteMigrationManifest;
  manifestDigest: string;
  sourceRevision: number;
  manifestFile: string;
}>;

async function exportManifest(lane: LocalLane, migrationId: string, out?: string): Promise<ExportedManifest> {
  const manifestFile = out ?? join(ROOT, `manifest-${randomUUID()}.json`);
  const exported = await exportRemoteMigration(lane.context, { projectId: PROJECT, migrationId, out: manifestFile });
  const manifest = JSON.parse(readFileSync(manifestFile, "utf8")) as RemoteMigrationManifest;
  return { manifest, ...exported };
}

async function exportedManifest(name: string, issueCount = 2, migrationId = randomUUID()): Promise<RemoteMigrationManifest> {
  const lane = await localLane(name, issueCount);
  try {
    return (await exportManifest(lane, migrationId)).manifest;
  } finally {
    lane.db.close();
  }
}

function addSecondMilestone(lane: LocalLane): void {
  lane.db
    .prepare(
      "insert into project_milestones(milestone_id, project_id, project_kind, name, effort_sessions, status, ordinal, revision, " +
        "created_at, updated_at) values (?, ?, 'project', ?, 2, 'planned', 3, 1, ?, ?)",
    )
    .run(MILESTONE_TWO, PROJECT, "Second delivery", AT, AT);
}

async function exportedManifestWith(
  name: string,
  issueCount: number,
  prepare: (lane: LocalLane) => void,
): Promise<RemoteMigrationManifest> {
  const lane = await localLane(name, issueCount);
  try {
    prepare(lane);
    return (await exportManifest(lane, randomUUID())).manifest;
  } finally {
    lane.db.close();
  }
}

type RemoteLane = Readonly<{
  context: StoreContext;
  commit: string;
  db: DatabaseSync;
}>;

async function remoteLane(name: string): Promise<RemoteLane> {
  const fixture = createRemoteScope(ROOT, name);
  const commit = fixture.publish();
  const context = fixture.context();
  await bindRemoteAuthority(context, fixture.batch(commit));
  const check = positiveCheck();
  await ingestRemoteObservation(context, submission(commit, check, completeSnapshot(check), 0));
  return { context, commit, db: new DatabaseSync(resolveCollaborationLocation(context).dbPath) };
}

async function observeBound(lane: RemoteLane, refs: readonly string[], expectRevision: number): Promise<void> {
  const check = positiveCheck();
  const base = completeSnapshot(check);
  const template = base.issues.find((issue) => issue.mstar !== null);
  if (template?.mstar == null) throw new Error("fixture: the complete snapshot carries no marked issue");
  const bound = refs.map((issueRef, index) => ({
    ...template,
    identity: { ...template.identity, issueId: derivedOperationUuid(`bound:${issueRef}:${String(index)}`) },
    nativeTitle: `Migrated ${String(index)}`,
    providerUpdatedAt: AT,
    mstar: { ...template.mstar!, issueRef, head: [] },
  }));
  const snapshot: RemoteSnapshot = { ...base, issues: [...base.issues, ...bound] };
  await ingestRemoteObservation(lane.context, submission(lane.commit, check, snapshot, expectRevision));
}

type WindowPermit = Extract<RemoteBatchDispatch, { kind: "permit" }>;

type OpenedWindow = Readonly<{
  admission: RemoteBatchAdmission;
  permits: readonly WindowPermit[];
}>;

async function dispatchAll(lane: RemoteLane, batchId: string): Promise<readonly WindowPermit[]> {
  const permits: WindowPermit[] = [];
  for (;;) {
    const next = await dispatchRemoteBatch(lane.context, { batchId, next: true });
    if (next.kind !== "permit") return permits;
    permits.push(next);
  }
}

function permitsOf(window: OpenedWindow): readonly WindowPermit[] {
  return window.permits;
}

function outstandingOf(admission: RemoteBatchAdmission): readonly RemoteBatchAdmissionItem[] {
  return admission.items.filter((entry) => entry.state === "outstanding");
}

async function openWindow(
  lane: RemoteLane,
  manifest: RemoteMigrationManifest,
  from = 0,
): Promise<OpenedWindow> {
  const admission = await admitRemoteBatch(lane.context, manifest, from, PROJECT);
  return { admission, permits: await dispatchAll(lane, admission.batchId) };
}

function confirmedReceipt(permit: WindowPermit, recordId: string): Record<string, unknown> {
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

async function settleAll(lane: RemoteLane, window: OpenedWindow): Promise<void> {
  const result = await recordRemoteBatchReceipt(lane.context, {
    version: 1,
    batchId: window.admission.batchId,
    attemptId: window.admission.attemptId,
    receipts: window.permits.map((permit) => confirmedReceipt(permit, randomUUID())),
  });
  expect(result.items.every((item) => item.state === "confirmed")).toBe(true);
}

function notSentReceipt(permit: WindowPermit): Record<string, unknown> {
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
    outcome: { kind: "not-sent", code: "preflight-refused" },
  };
}

async function notSentAndAbandon(
  lane: RemoteLane,
  admission: RemoteBatchAdmission,
  permit: WindowPermit,
): Promise<void> {
  await recordRemoteBatchReceipt(lane.context, {
    version: 1,
    batchId: admission.batchId,
    attemptId: admission.attemptId,
    receipts: [notSentReceipt(permit)],
  });
  await abandonRemoteIntent(lane.context, { operationId: permit.operationId, reason: "preflight refused" });
}

function observationRevision(lane: RemoteLane): number {
  const row = lane.db
    .prepare("select revision from remote_observations where project_key = ?")
    .get(PROJECT) as { revision?: unknown };
  return Number(row.revision);
}

function batchCount(lane: RemoteLane): number {
  return Number((lane.db.prepare("select count(*) as n from remote_outbox_batches").get() as { n: number }).n);
}

function admittedDigests(lane: RemoteLane, batchId: string): string[] {
  const rows = lane.db
    .prepare("select request_json from remote_outbox where batch_id = ?")
    .all(batchId) as Array<Record<string, unknown>>;
  return rows.map((row) => {
    const request = JSON.parse(String(row.request_json)) as {
      origin?: { request?: { manifestDigest?: unknown } };
    };
    return String(request.origin?.request?.manifestDigest);
  });
}

function expectRecordedDigests(lane: RemoteLane, batchId: string): void {
  const digests = admittedDigests(lane, batchId);
  expect(digests.length).toBeGreaterThan(0);
  for (const digest of digests) expect(digest).toMatch(/^[0-9a-f]{64}$/);
}

function chainOf(lane: RemoteLane): Map<string, Readonly<{ state: string; resolvedBy: string | null }>> {
  const rows = lane.db
    .prepare("select operation_id, state, resolved_by from remote_outbox")
    .all() as Array<Record<string, unknown>>;
  const chain = new Map<string, Readonly<{ state: string; resolvedBy: string | null }>>();
  for (const row of rows) {
    if (typeof row.operation_id !== "string" || typeof row.state !== "string") continue;
    chain.set(row.operation_id, {
      state: row.state,
      resolvedBy: typeof row.resolved_by === "string" ? row.resolved_by : null,
    });
  }
  return chain;
}

describe("migrate-export", () => {
  test("reads one snapshot, names its revision, preserves identity and history, and publishes the manifest", async () => {
    const lane = await localLane("export-fidelity", 2);
    try {
      const migrationId = randomUUID();
      const exported = await exportManifest(lane, migrationId);
      const manifest = exported.manifest;
      expect(existsSync(exported.manifestFile)).toBe(true);
      expect(exported.manifestDigest).toMatch(/^[0-9a-f]{64}$/);
      expect(exported.sourceRevision).toBe(manifest.source.revision);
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
      expect(first.relations).toEqual([{ relation: "blocks", target: manifest.issues[1]!.issueRef }]);
      expect(first.projectMoves).toEqual([
        expect.objectContaining({ fromProject: "old-project", toProject: PROJECT, occurredAt: AT, recordedAt: AT }),
      ]);
      expect(manifest.issues[1]!.fields).toMatchObject({ milestoneId: null, revision: 7 });
      expect(remoteMigrationManifestSchema.safeParse(manifest).error?.issues ?? []).toEqual([]);
      expect(JSON.stringify(manifest)).not.toContain("catalogEntities");
    } finally {
      lane.db.close();
    }
  });

  test("admits the published manifest text and records well-formed provenance", async () => {
    const migrationId = randomUUID();
    const out = join(ROOT, `digest-${migrationId}.json`);
    const lane = await localLane("export-digest", 2);
    try {
      const exported = await exportManifest(lane, migrationId, out);
      expect(exported.manifestDigest).toMatch(/^[0-9a-f]{64}$/);
    } finally {
      lane.db.close();
    }
    const remote = await remoteLane("export-digest");
    try {
      await expect(admitRemoteBatchText(remote.context, "{not json", 0, PROJECT)).rejects.toMatchObject({
        code: "remote.input-invalid",
      });
      await expect(admitRemoteBatch(remote.context, "{not json", 0, PROJECT)).rejects.toMatchObject({
        code: "remote.input-invalid",
      });
      expect(batchCount(remote)).toBe(0);

      const admission = await admitRemoteBatchText(remote.context, readFileSync(out, "utf8"), 0, PROJECT);
      expect(admission.kind).toBe("admitted");
      expectRecordedDigests(remote, admission.batchId);
    } finally {
      remote.db.close();
    }
  });

  test("refuses a remote checkout: export runs before the remote bind retires the lane", async () => {
    const remote = await remoteLane("export-remote-refusal");
    try {
      await expect(
        exportRemoteMigration(remote.context, {
          projectId: PROJECT,
          migrationId: randomUUID(),
          out: join(ROOT, "never.json"),
        }),
      ).rejects.toMatchObject({ code: "collaboration.mode-unavailable" });
    } finally {
      remote.db.close();
    }
  });

  test("publishes create-only and reports no success when the manifest cannot be published", async () => {
    const lane = await localLane("export-publication", 1);
    try {
      const existing = join(ROOT, "existing-manifest.json");
      writeFileSync(existing, '{"kept":"byte-identical"}');
      const before = readFileSync(existing, "utf8");
      await expect(
        exportRemoteMigration(lane.context, { projectId: PROJECT, migrationId: randomUUID(), out: existing }),
      ).rejects.toMatchObject({ code: "migration.output-exists" });
      expect(readFileSync(existing, "utf8")).toBe(before);

      const blocked = join(ROOT, "blocked-parent");
      writeFileSync(blocked, "not a directory");
      const target = join(blocked, "manifest.json");
      await expect(
        exportRemoteMigration(lane.context, { projectId: PROJECT, migrationId: randomUUID(), out: target }),
      ).rejects.toMatchObject({ code: "migration.publish-failed" });
      expect(existsSync(target)).toBe(false);
      const leftovers = readdirSync(ROOT).filter((entry) => entry.includes(".manifest.json."));
      expect(leftovers).toEqual([]);
    } finally {
      lane.db.close();
    }
  });
});

describe("migrate-admit", () => {
  test("one observation admits the milestone set plus at most 100 items, keyed per item", async () => {
    const manifest = await exportedManifest("admit-bound", 101);
    const remote = await remoteLane("admit-bound");
    try {
      const admission = await admitRemoteBatch(remote.context, manifest, 0, PROJECT);
      expect(admission.kind).toBe("admitted");
      expect(outstandingOf(admission)).toHaveLength(REMOTE_MIGRATION_BATCH_LIMIT);
      expect(admission.items).toHaveLength(REMOTE_MIGRATION_BATCH_LIMIT);
      const batch = remote.db
        .prepare("select item_count, from_index, observation_revision from remote_outbox_batches where batch_id = ?")
        .get(admission.batchId) as { item_count?: unknown; from_index?: unknown; observation_revision?: unknown };
      expect(batch).toMatchObject({ item_count: 100, from_index: 0, observation_revision: 1 });
      const rows = remote.db
        .prepare("select operation_id, state, attempt_id, migration_key, request_json from remote_outbox where batch_id = ?")
        .all(admission.batchId) as Array<Record<string, unknown>>;
      expect(rows).toHaveLength(100);
      for (const row of rows) {
        expect(row.state).toBe("enqueued");
        expect(row.attempt_id).toBeNull();
        expect(typeof row.migration_key).toBe("string");
        const request = JSON.parse(String(row.request_json)) as Record<string, unknown>;
        expect(request.origin).toMatchObject({ verb: "remote-migrate" });
        expect((request.origin as { request: unknown }).request).toMatchObject({ migrationId: manifest.migrationId, attempt: 1 });
      }

      const permits = await dispatchAll(remote, admission.batchId);
      expect(permits).toHaveLength(100);
      expect(new Set(permits.map((entry) => entry.attemptId)).size).toBe(100);
      expect(permits.map((entry) => entry.remaining)).toEqual(
        Array.from({ length: 100 }, (_, offset) => 99 - offset),
      );
      const milestone = permits.find((entry) => entry.frozenRequest.event.change.kind === "project-replace");
      const change = milestone?.frozenRequest.event.change;
      if (change?.kind !== "project-replace") throw new Error("fixture: the milestone item is not a project-replace");
      expect((change.project.milestones as Array<{ milestoneId: string }>).map((entry) => entry.milestoneId)).toEqual([
        "milestone-1",
        MILESTONE,
      ]);
      expect("catalogEntities" in change.project).toBe(false);
      expect("catalogLinks" in change.project).toBe(false);
      const dispatched = remote.db
        .prepare("select state, attempt_id from remote_outbox where batch_id = ?")
        .all(admission.batchId) as Array<Record<string, unknown>>;
      expect(dispatched.every((row) => row.state === "unconfirmed" && typeof row.attempt_id === "string")).toBe(true);

      const next = await admitRemoteBatch(remote.context, manifest, 99, PROJECT);
      expect(outstandingOf(next)).toHaveLength(2);
      expect(outstandingOf(next).some((entry) => entry.issueRef === null)).toBe(false);
      await expect(admitRemoteBatch(remote.context, manifest, 500, PROJECT)).rejects.toMatchObject({
        code: "remote.input-invalid",
      });
    } finally {
      remote.db.close();
    }
  }, 60_000);

  test("admits matching and edited content with well-formed recorded provenance", async () => {
    const migrationId = randomUUID();
    const out = join(ROOT, `digest-${migrationId}.json`);
    const lane = await localLane("admit-digest", 2);
    try {
      await exportManifest(lane, migrationId, out);
    } finally {
      lane.db.close();
    }
    const manifest = JSON.parse(readFileSync(out, "utf8")) as RemoteMigrationManifest;
    const remote = await remoteLane("admit-digest");
    try {
      const first = await admitRemoteBatch(remote.context, manifest, 0, PROJECT);
      expect(first.kind).toBe("admitted");
      expectRecordedDigests(remote, first.batchId);

      const edited: RemoteMigrationManifest = {
        ...manifest,
        issues: manifest.issues.map((item) => ({ ...item, fields: { ...item.fields, title: "Issue 1 (edited)" } })),
      };
      const second = await admitRemoteBatch(remote.context, edited, 0, PROJECT);
      expect(second.kind).toBe("admitted");
      expectRecordedDigests(remote, second.batchId);
    } finally {
      remote.db.close();
    }
  });

  test("the object entry refuses a JSON string that the text and document entries admit", async () => {
    const migrationId = randomUUID();
    const out = join(ROOT, `digest-${migrationId}.json`);
    const lane = await localLane("object-entry-refusal", 2);
    try {
      await exportManifest(lane, migrationId, out);
    } finally {
      lane.db.close();
    }
    const text = readFileSync(out, "utf8");

    const remote = await remoteLane("object-entry-refusal");
    try {
      await expect(admitRemoteBatch(remote.context, text, 0, PROJECT)).rejects.toMatchObject({
        code: "remote.input-invalid",
      });
      expect(batchCount(remote)).toBe(0);
      const admitted = await admitRemoteBatchText(remote.context, text, 0, PROJECT);
      expect(admitted.kind).toBe("admitted");
      expectRecordedDigests(remote, admitted.batchId);
    } finally {
      remote.db.close();
    }

    const documentRemote = await remoteLane("object-entry-document");
    try {
      const admitted = await admitRemoteBatchDocument(documentRemote.context, JSON.parse(text), text, 0, PROJECT);
      expect(admitted.kind).toBe("admitted");
      expectRecordedDigests(documentRemote, admitted.batchId);
    } finally {
      documentRemote.db.close();
    }
  });

  test("refuses manifest text that begins with a byte-order mark", async () => {
    const manifest = await exportedManifest("manifest-bom", 1);
    const remote = await remoteLane("manifest-bom");
    try {
      await expect(admitRemoteBatchText(remote.context, `\uFEFF${JSON.stringify(manifest)}`, 0, PROJECT)).rejects.toMatchObject({
        code: "remote.input-invalid",
      });
      await expect(
        admitRemoteBatchDocument(remote.context, manifest, `\uFEFF${JSON.stringify(manifest)}`, 0, PROJECT),
      ).rejects.toMatchObject({ code: "remote.input-invalid" });
      expect(batchCount(remote)).toBe(0);
    } finally {
      remote.db.close();
    }
  });

  test("runs 206 issues over three windows while earlier windows' effects are present", async () => {
    const manifest = await exportedManifest("admit-multi-window", 206);
    const remote = await remoteLane("admit-multi-window");
    try {
      const first = await openWindow(remote, manifest, 0);
      expect(outstandingOf(first.admission)).toHaveLength(100);
      expect(permitsOf(first).some((entry) => entry.frozenRequest.event.change.kind === "project-replace")).toBe(
        true,
      );
      await settleAll(remote, first);

      const firstRefs = manifest.issues.slice(0, 99).map((item) => item.issueRef);
      await observeBound(remote, firstRefs, observationRevision(remote));
      const second = await openWindow(remote, manifest, 99);
      expect(outstandingOf(second.admission)).toHaveLength(100);
      expect(permitsOf(second).some((entry) => entry.frozenRequest.event.change.kind === "project-replace")).toBe(
        false,
      );
      await settleAll(remote, second);

      const secondRefs = manifest.issues.slice(99, 199).map((item) => item.issueRef);
      await observeBound(remote, secondRefs, observationRevision(remote));
      const third = await openWindow(remote, manifest, 199);
      expect(outstandingOf(third.admission)).toHaveLength(7);
      await settleAll(remote, third);

      const remaining = manifest.issues.slice(199).map((item) => item.issueRef);
      await observeBound(remote, remaining, observationRevision(remote));
      const replay = await admitRemoteBatch(remote.context, manifest, 0, PROJECT);
      expect(replay.kind).toBe("admitted");
      expect(replay.items).toHaveLength(100);
      expect(replay.items.every((entry) => entry.state === "replayed" && entry.intentState === "confirmed")).toBe(true);
      expect(replay.items.filter((entry) => entry.issueRef === null)).toHaveLength(1);
      expect((await dispatchRemoteBatch(remote.context, { batchId: replay.batchId, next: true })).kind).toBe("state");
    } finally {
      remote.db.close();
    }
  }, 60_000);

  test("re-admits a provably-unsent item under attempt + 1 with the content present now", async () => {
    const manifest = await exportedManifest("admit-reattempt", 1);
    const remote = await remoteLane("admit-reattempt");
    try {
      const first = await openWindow(remote, manifest, 0);
      const [original] = permitsOf(first);
      expect(original).toBeDefined();
      const notSent = await recordRemoteBatchReceipt(remote.context, {
        version: 1,
        batchId: first.admission.batchId,
        attemptId: first.admission.attemptId,
        receipts: [
          {
            version: 1,
            selectorCommit: original!.frozenRequest.binding.selectorCommit,
            generation: original!.frozenRequest.binding.generation,
            projectId: original!.frozenRequest.binding.projectKey,
            operationId: original!.operationId,
            attemptId: original!.attemptId,
            requestHash: original!.requestHash,
            observedAt: new Date().toISOString(),
            outcome: { kind: "not-sent", code: "preflight-refused" },
          },
        ],
      });
      expect(notSent.items[0]?.state).toBe("unconfirmed");

      const whileUncertain = await admitRemoteBatch(remote.context, manifest, 0, PROJECT);
      expect(whileUncertain.kind).toBe("admitted");
      expect(whileUncertain.leftBehind[0]).toMatchObject({
        operationId: original!.operationId,
        state: "unconfirmed",
      });
      expect(whileUncertain.items.some((entry) => entry.operationId === original!.operationId)).toBe(false);
      expect((await dispatchRemoteBatch(remote.context, { batchId: first.admission.batchId, next: true })).kind).toBe(
        "state",
      );

      await abandonRemoteIntent(remote.context, { operationId: original!.operationId, reason: "the provider refused" });
      const edited: RemoteMigrationManifest = {
        ...manifest,
        issues: manifest.issues.map((item) => ({ ...item, fields: { ...item.fields, title: "Issue 1 (edited)" } })),
      };
      const retry = await openWindow(remote, edited, 0);
      const [retried] = permitsOf(retry);
      expect(retried).toBeDefined();
      expect(retried!.operationId).not.toBe(original!.operationId);
      expect(retried!.operationId).toBe(
        derivedOperationUuid(`migrate:${PROJECT}:${manifest.migrationId}:${manifest.issues[0]!.issueRef}:2`),
      );
      const retriedChange = retried!.frozenRequest.event.change;
      if (retriedChange.kind === "project-replace") throw new Error("fixture: an issue item carried a project-replace");
      const retriedFields = retriedChange.mstar.fields as { title?: unknown };
      expect(retriedFields.title).toBe("Issue 1 (edited)");

      await settleAll(remote, retry);
      await observeBound(remote, [manifest.issues[0]!.issueRef], observationRevision(remote));
      const settled = await admitRemoteBatch(remote.context, edited, 0, PROJECT);
      expect(settled.kind).toBe("admitted");
      expect(settled.items[0]).toMatchObject({ operationId: retried!.operationId, intentState: "confirmed" });
    } finally {
      remote.db.close();
    }
  });

  test("replays the milestone set from its persisted source set even when the observation carries the confirmed event", async () => {
    const manifest = await exportedManifestWith("milestone-replay", 1, addSecondMilestone);
    const remote = await remoteLane("milestone-replay");
    try {
      const window = await openWindow(remote, manifest, 0);
      const milestone = permitsOf(window).find(
        (entry) => entry.frozenRequest.event.change.kind === "project-replace",
      );
      if (milestone === undefined) throw new Error("fixture: the window carries no milestone item");
      const persisted = remote.db
        .prepare("select request_json from remote_outbox where operation_id = ?")
        .get(milestone.operationId) as { request_json?: unknown };
      const request = JSON.parse(String(persisted.request_json)) as {
        origin?: { request?: { sourceMilestones?: Array<{ milestoneId: string }> } };
      };
      expect(request.origin?.request?.sourceMilestones?.map((entry) => entry.milestoneId)).toEqual([
        MILESTONE,
        MILESTONE_TWO,
      ]);
      await settleAll(remote, window);

      const check = positiveCheck();
      const base = completeSnapshot(check);
      const snapshot: RemoteSnapshot = {
        ...base,
        project: { ...base.project, milestones: [...base.project.milestones, ...manifest.milestones] },
      };
      await ingestRemoteObservation(
        remote.context,
        submission(remote.commit, check, snapshot, observationRevision(remote)),
      );
      const replay = await admitRemoteBatch(remote.context, manifest, 0, PROJECT);
      expect(replay.kind).toBe("admitted");
      const replayed = replay.items.find((entry) => entry.issueRef === null);
      expect(replayed).toMatchObject({
        operationId: milestone.operationId,
        state: "replayed",
        intentState: "confirmed",
      });
    } finally {
      remote.db.close();
    }
  });

  test("a changed milestone set replaces the unsent row instead of refusing", async () => {
    const manifest = await exportedManifestWith("milestone-removal", 1, addSecondMilestone);
    const remote = await remoteLane("milestone-removal");
    try {
      const first = await admitRemoteBatch(remote.context, manifest, 0, PROJECT);
      const original = first.items.find((entry) => entry.issueRef === null);
      if (original === undefined) throw new Error("fixture: the window carries no milestone item");
      const part: RemoteMigrationManifest = { ...manifest, milestones: manifest.milestones.slice(0, 1) };
      const changed = await admitRemoteBatch(remote.context, part, 0, PROJECT);
      const replacement = changed.items.find((entry) => entry.issueRef === null);
      expect(replacement?.state).toBe("content-changed");
      expect(replacement?.operationId).not.toBe(original.operationId);
      const old = remote.db
        .prepare("select state, abandon_reason from remote_outbox where operation_id = ?")
        .get(original.operationId) as Record<string, unknown> | undefined;
      expect(old).toMatchObject({ state: "abandoned", abandon_reason: "content-changed" });
      expect(changed.items.find((entry) => entry.issueRef !== null)?.state).toBe("replayed");
      const empty: RemoteMigrationManifest = { ...manifest, milestones: [] };
      const emptied = await admitRemoteBatch(remote.context, empty, 0, PROJECT);
      expect(emptied.items.find((entry) => entry.issueRef === null)?.state).toBe("content-changed");
      expect(batchCount(remote)).toBe(3);
    } finally {
      remote.db.close();
    }
  });

  test("rejects duplicate source milestone ids before comparison, so A+A never equals A+B", async () => {
    const manifest = await exportedManifestWith("milestone-duplicate", 1, addSecondMilestone);
    const remote = await remoteLane("milestone-duplicate");
    try {
      await admitRemoteBatch(remote.context, manifest, 0, PROJECT);
      const rowsBefore = Number((remote.db.prepare("select count(*) as n from remote_outbox").get() as { n: number }).n);
      const duplicated: RemoteMigrationManifest = {
        ...manifest,
        milestones: [manifest.milestones[0]!, manifest.milestones[0]!],
      };
      await expect(admitRemoteBatch(remote.context, duplicated, 0, PROJECT)).rejects.toMatchObject({
        code: "remote.input-invalid",
        details: { milestoneId: manifest.milestones[0]!.milestoneId },
      });
      expect(Number((remote.db.prepare("select count(*) as n from remote_outbox").get() as { n: number }).n)).toBe(
        rowsBefore,
      );
      expect(batchCount(remote)).toBe(1);
      const replay = await admitRemoteBatch(remote.context, manifest, 0, PROJECT);
      expect(replay.kind).toBe("admitted");
      expect(replay.items.every((entry) => entry.state === "replayed" && entry.intentState === "enqueued")).toBe(true);
    } finally {
      remote.db.close();
    }
  });

  test("replaces changed content for an unsent item and replays the untouched ones", async () => {
    const manifest = await exportedManifest("admit-content", 2);
    const remote = await remoteLane("admit-content");
    try {
      const first = await admitRemoteBatch(remote.context, manifest, 0, PROJECT);
      const original = first.items.find((entry) => entry.issueRef === manifest.issues[0]!.issueRef);
      if (original === undefined) throw new Error("fixture: the window carries no first issue");
      const newcomer = { ...manifest.issues[0]!, issueRef: mintIssueRef() };
      const edited: RemoteMigrationManifest = {
        ...manifest,
        issues: [
          { ...manifest.issues[0]!, fields: { ...manifest.issues[0]!.fields, title: "Issue 1 (edited)" } },
          manifest.issues[1]!,
          newcomer,
        ],
      };
      const changed = await admitRemoteBatch(remote.context, edited, 0, PROJECT);
      const replaced = changed.items.find((entry) => entry.issueRef === manifest.issues[0]!.issueRef);
      expect(replaced?.state).toBe("content-changed");
      expect(replaced?.operationId).not.toBe(original.operationId);
      expect(changed.items.find((entry) => entry.issueRef === manifest.issues[1]!.issueRef)?.state).toBe("replayed");
      expect(changed.items.find((entry) => entry.issueRef === newcomer.issueRef)?.state).toBe("outstanding");
      expect(batchCount(remote)).toBe(2);
      const old = remote.db
        .prepare("select state, abandon_reason from remote_outbox where operation_id = ?")
        .get(original.operationId) as Record<string, unknown> | undefined;
      expect(old).toMatchObject({ state: "abandoned", abandon_reason: "content-changed" });
      const prior = remote.db
        .prepare("select state from remote_outbox_batches where batch_id = ?")
        .get(first.batchId) as { state?: unknown };
      expect(prior.state).toBe("admitted");
    } finally {
      remote.db.close();
    }
  });

  test("V11f an externally bound issue is abandoned and never refrozen", async () => {
    const manifest = await exportedManifest("rebase-observed-binding", 1);
    const remote = await remoteLane("rebase-observed-binding");
    try {
      const admission = await admitRemoteBatch(remote.context, manifest, 0, PROJECT);
      const original = admission.items.find((entry) => entry.issueRef !== null);
      if (original === undefined || original.operationId === null) throw new Error("fixture: no issue item");
      const foreignId = randomUUID();
      remote.db
        .prepare(
          "insert into remote_outbox(operation_id, generation, project_key, request_hash, request_json, " +
            "execution_key_json, state, created_at, updated_at) values (?, 3, ?, 'foreign-hash', ?, null, 'confirmed', ?, ?)",
        )
        .run(
          foreignId,
          PROJECT,
          JSON.stringify({
            event: { change: { kind: "issue-create", issueRef: original.issueRef } },
            origin: { verb: "issue-create", request: { issueRef: original.issueRef } },
          }),
          AT,
          AT,
        );
      await observeBound(remote, [original.issueRef!], observationRevision(remote));
      const again = await admitRemoteBatch(remote.context, manifest, 0, PROJECT);
      const entry = again.items.find((item) => item.issueRef === original.issueRef);
      expect(entry).toMatchObject({
        state: "observed-binding",
        operationId: original.operationId,
        alreadyPresent: true,
        ownerProven: true,
        owner: { operationId: foreignId, kind: "issue-create" },
      });
      const old = remote.db
        .prepare("select state, abandon_reason from remote_outbox where operation_id = ?")
        .get(original.operationId) as Record<string, unknown> | undefined;
      expect(old).toMatchObject({ state: "abandoned", abandon_reason: "observed-binding" });
      const frozenCount = remote.db
        .prepare("select count(*) as n from remote_outbox where migration_key = ?")
        .get(`${manifest.migrationId}:${original.issueRef}`) as { n?: unknown } | undefined;
      expect(frozenCount?.n).toBe(1);
    } finally {
      remote.db.close();
    }
  });

  test("V11f a moved single journal head rebases the milestone item; an unchanged head rebinds it", async () => {
    const manifest = await exportedManifestWith("rebase-heads", 1, addSecondMilestone);
    const remote = await remoteLane("rebase-heads");
    try {
      const admission = await admitRemoteBatch(remote.context, manifest, 0, PROJECT);
      const milestone = admission.items.find((entry) => entry.issueRef === null);
      if (milestone === undefined) throw new Error("fixture: the window carries no milestone item");
      await observeBound(remote, [], observationRevision(remote));
      const unchanged = await admitRemoteBatch(remote.context, manifest, 0, PROJECT);
      expect(unchanged.items.find((entry) => entry.issueRef === null)).toMatchObject({
        state: "rebound",
        operationId: milestone.operationId,
      });

      const moved = "a".repeat(64);
      const check = positiveCheck();
      const base = completeSnapshot(check);
      await ingestRemoteObservation(
        remote.context,
        submission(remote.commit, check, { ...base, project: { ...base.project, head: [moved] } }, observationRevision(remote)),
      );
      const rebased = await admitRemoteBatch(remote.context, manifest, 0, PROJECT);
      const entry = rebased.items.find((item) => item.issueRef === null);
      expect(entry?.state).toBe("rebased");
      expect(entry?.operationId).not.toBe(milestone.operationId);
      const old = remote.db
        .prepare("select state, abandon_reason from remote_outbox where operation_id = ?")
        .get(milestone.operationId) as Record<string, unknown> | undefined;
      expect(old).toMatchObject({ state: "abandoned", abandon_reason: "journal-head-moved" });
      const frozen = remote.db
        .prepare("select request_json from remote_outbox where operation_id = ?")
        .get(entry!.operationId!) as { request_json?: unknown } | undefined;
      if (frozen === undefined) throw new Error("fixture: the rebased item was not frozen");
      const request = JSON.parse(String(frozen.request_json)) as {
        event: { parents: string[] };
        origin?: { request?: { sourceMilestones?: Array<{ milestoneId: string }> } };
      };
      expect(request.event.parents).toEqual([moved]);
      expect(request.origin?.request?.sourceMilestones?.map((item) => item.milestoneId)).toEqual(
        manifest.milestones.map((item) => item.milestoneId),
      );
    } finally {
      remote.db.close();
    }
  });

  test("V11f an observed reference stops our own unsent create even with no foreign owner", async () => {
    const manifest = await exportedManifest("observed-own-unsent", 1);
    const remote = await remoteLane("observed-own-unsent");
    try {
      const admission = await admitRemoteBatch(remote.context, manifest, 0, PROJECT);
      const original = admission.items.find((entry) => entry.issueRef !== null);
      if (original === undefined) throw new Error("fixture: the window carries no issue item");
      await observeBound(remote, [original.issueRef!], observationRevision(remote));
      const again = await admitRemoteBatch(remote.context, manifest, 0, PROJECT);
      const entry = again.items.find((item) => item.issueRef === original.issueRef);
      expect(entry).toMatchObject({
        state: "observed-binding",
        operationId: original.operationId,
        alreadyPresent: true,
        ownerProven: false,
      });
      expect(entry?.owner).toBeUndefined();
      const old = remote.db
        .prepare("select state, abandon_reason from remote_outbox where operation_id = ?")
        .get(original.operationId) as Record<string, unknown> | undefined;
      expect(old).toMatchObject({ state: "abandoned", abandon_reason: "observed-binding" });
    } finally {
      remote.db.close();
    }
  });

  test("V11f a journal fork refuses before a content replacement or an unsent retry", async () => {
    const contentLane = await remoteLane("fork-content-change");
    try {
      const manifest = await exportedManifestWith("fork-content-change", 1, addSecondMilestone);
      await admitRemoteBatch(contentLane.context, manifest, 0, PROJECT);
      const check = positiveCheck();
      const base = completeSnapshot(check);
      await ingestRemoteObservation(
        contentLane.context,
        submission(
          contentLane.commit,
          check,
          { ...base, project: { ...base.project, head: ["a".repeat(64), "b".repeat(64)] } },
          observationRevision(contentLane),
        ),
      );
      const part: RemoteMigrationManifest = { ...manifest, milestones: manifest.milestones.slice(0, 1) };
      const contentForked = await admitRemoteBatch(contentLane.context, part, 0, PROJECT);
      expect(contentForked.items.find((entry) => entry.issueRef === null)?.state).toBe("journal-fork");
      expect(contentForked.items.find((entry) => entry.issueRef !== null)?.state).toBe("rebound");
      const contentKept = contentLane.db
        .prepare("select state from remote_outbox where migration_key = ?")
        .get(`${manifest.migrationId}:milestones`) as { state?: unknown } | undefined;
      expect(contentKept?.state).toBe("enqueued");
    } finally {
      contentLane.db.close();
    }

    const retryLane = await remoteLane("fork-retry");
    try {
      const manifest = await exportedManifestWith("fork-retry", 1, addSecondMilestone);
      const admission = await admitRemoteBatch(retryLane.context, manifest, 0, PROJECT);
      const milestone = admission.items.find((entry) => entry.issueRef === null);
      if (milestone?.operationId === null || milestone === undefined) throw new Error("fixture: no milestone item");
      await abandonRemoteIntent(retryLane.context, { operationId: milestone.operationId, reason: "never sent" });
      const check = positiveCheck();
      const base = completeSnapshot(check);
      await ingestRemoteObservation(
        retryLane.context,
        submission(
          retryLane.commit,
          check,
          { ...base, project: { ...base.project, head: ["a".repeat(64), "b".repeat(64)] } },
          observationRevision(retryLane),
        ),
      );
      const retryForked = await admitRemoteBatch(retryLane.context, manifest, 0, PROJECT);
      expect(retryForked.items.find((entry) => entry.issueRef === null)?.state).toBe("journal-fork");
      const retryKept = retryLane.db
        .prepare("select state from remote_outbox where operation_id = ?")
        .get(milestone.operationId) as { state?: unknown } | undefined;
      expect(retryKept?.state).toBe("abandoned");
    } finally {
      retryLane.db.close();
    }
  });

  test("V11f an unconfirmed send that the observation binds is never replayed", async () => {
    const manifest = await exportedManifest("observed-in-flight", 1);
    const remote = await remoteLane("observed-in-flight");
    try {
      const admission = await admitRemoteBatch(remote.context, manifest, 0, PROJECT);
      const item = admission.items.find((entry) => entry.issueRef !== null);
      if (item === undefined || item.operationId === null) throw new Error("fixture: no issue item");
      const permit = await dispatchRemoteBatch(remote.context, { operationId: item.operationId });
      expect(permit.kind).toBe("permit");
      await observeBound(remote, [item.issueRef!], observationRevision(remote));
      const again = await admitRemoteBatch(remote.context, manifest, 0, PROJECT);
      const entry = again.items.find((candidate) => candidate.issueRef === item.issueRef);
      expect(entry).toMatchObject({
        state: "observed-binding",
        ownerProven: false,
        intentState: "unconfirmed",
      });
      expect(entry?.owner).toBeUndefined();
      expect(again.leftBehind.some((candidate) => candidate.operationId === item.operationId)).toBe(false);
      const row = remote.db
        .prepare("select state from remote_outbox where operation_id = ?")
        .get(item.operationId) as { state?: unknown } | undefined;
      expect(row?.state).toBe("unconfirmed");
    } finally {
      remote.db.close();
    }
  });

  test("V11f a journal fork refuses only the milestone set and its share of a source-id conflict", async () => {
    const manifest = await exportedManifestWith("rebase-fork", 1, addSecondMilestone);
    const remote = await remoteLane("rebase-fork");
    try {
      const first = await admitRemoteBatch(remote.context, manifest, 0, PROJECT);
      const milestone = first.items.find((entry) => entry.issueRef === null);
      const check = positiveCheck();
      const base = completeSnapshot(check);
      await ingestRemoteObservation(
        remote.context,
        submission(
          remote.commit,
          check,
          { ...base, project: { ...base.project, head: ["a".repeat(64), "b".repeat(64)] } },
          observationRevision(remote),
        ),
      );
      const forked = await admitRemoteBatch(remote.context, manifest, 0, PROJECT);
      expect(forked.items.find((entry) => entry.issueRef === null)).toMatchObject({
        state: "journal-fork",
        operationId: milestone?.operationId,
      });
      expect(forked.items.find((entry) => entry.issueRef !== null)?.state).toBe("rebound");
      const kept = remote.db
        .prepare("select state from remote_outbox where migration_key = ?")
        .get(`${manifest.migrationId}:milestones`) as { state?: unknown } | undefined;
      expect(kept?.state).toBe("enqueued");
    } finally {
      remote.db.close();
    }

    const conflictLane = await remoteLane("rebase-milestone-observed");
    try {
      const conflictManifest = await exportedManifestWith("rebase-milestone-observed", 1, addSecondMilestone);
      await admitRemoteBatch(conflictLane.context, conflictManifest, 0, PROJECT);
      const check = positiveCheck();
      const base = completeSnapshot(check);
      await ingestRemoteObservation(
        conflictLane.context,
        submission(
          conflictLane.commit,
          check,
          {
            ...base,
            project: {
              ...base.project,
              head: ["c".repeat(64)],
              milestones: [...base.project.milestones, ...conflictManifest.milestones],
            },
          },
          observationRevision(conflictLane),
        ),
      );
      await expect(admitRemoteBatch(conflictLane.context, conflictManifest, 0, PROJECT)).rejects.toMatchObject({
        code: "remote.scope-mismatch",
        details: { milestoneId: conflictManifest.milestones[0]!.milestoneId },
      });
    } finally {
      conflictLane.db.close();
    }
  });

  test("V11g two projects sharing a migration id and reference stay independent", async () => {
    const manifest = await exportedManifest("two-projects", 1);
    const remote = await remoteLane("two-projects");
    try {
      const admission = await admitRemoteBatch(remote.context, manifest, 0, PROJECT);
      const item = admission.items.find((entry) => entry.issueRef !== null);
      if (item === undefined || item.operationId === null) throw new Error("fixture: no issue item");
      const otherProject = "other-project";
      const otherOperationId = derivedOperationUuid(
        `migrate:${otherProject}:${manifest.migrationId}:${item.issueRef}:1`,
      );
      expect(otherOperationId).not.toBe(item.operationId);
      const otherBatchId = randomUUID();
      const otherAttempt = randomUUID();
      remote.db
        .prepare(
          "insert into remote_bindings(generation, project_key, selector_commit, provider, workspace_id, team_id, " +
            "provider_project_id, journal_issue_id, writer_id, verified_at, verification_json) " +
            "values (3, ?, ?, 'linear', ?, ?, ?, ?, ?, ?, '{}')",
        )
        .run(
          otherProject,
          "b".repeat(40),
          REMOTE_IDS.workspaceId,
          REMOTE_IDS.teamId,
          "other-linear-project",
          "other-journal-issue",
          REMOTE_IDS.writerId,
          AT,
        );
      remote.db
        .prepare(
          "insert into remote_outbox_batches(batch_id, attempt_id, kind, generation, project_key, origin_json, " +
            "observation_revision, as_of, item_count, from_index, admitted_at) " +
            "values (?, ?, 'migration', 3, ?, ?, 1, ?, 1, 0, ?)",
        )
        .run(otherBatchId, otherAttempt, otherProject, JSON.stringify({ migrationId: manifest.migrationId }), AT, AT);
      remote.db
        .prepare(
          "insert into remote_outbox(operation_id, generation, project_key, request_hash, request_json, " +
            "execution_key_json, state, created_at, updated_at, batch_id, migration_key) " +
            "values (?, 3, ?, ?, ?, null, 'enqueued', ?, ?, ?, ?)",
        )
        .run(
          otherOperationId,
          otherProject,
          "a".repeat(64),
          JSON.stringify({ event: { change: { kind: "issue-create", issueRef: item.issueRef } } }),
          AT,
          AT,
          otherBatchId,
          `${manifest.migrationId}:${item.issueRef}`,
        );

      await observeBound(remote, [item.issueRef!], observationRevision(remote));
      const again = await admitRemoteBatch(remote.context, manifest, 0, PROJECT);
      expect(again.items.find((candidate) => candidate.issueRef === item.issueRef)).toMatchObject({
        state: "observed-binding",
        ownerProven: false,
      });
      const otherRow = remote.db
        .prepare("select state, batch_id from remote_outbox where operation_id = ?")
        .get(otherOperationId) as { state?: unknown; batch_id?: unknown } | undefined;
      expect(otherRow).toMatchObject({ state: "enqueued", batch_id: otherBatchId });
      const otherBatch = remote.db
        .prepare("select state, project_key from remote_outbox_batches where batch_id = ?")
        .get(otherBatchId) as { state?: unknown; project_key?: unknown } | undefined;
      expect(otherBatch).toMatchObject({ state: "admitted", project_key: otherProject });

      const lost = await dispatchRemoteBatch(remote.context, { operationId: item.operationId });
      expect(lost).toMatchObject({ projectKey: PROJECT });
      const binding = remote.db
        .prepare("select selector_commit from remote_bindings where project_key = ?")
        .get(PROJECT) as { selector_commit?: unknown } | undefined;
      if (typeof binding?.selector_commit !== "string") throw new Error("fixture: no binding");
      await expect(
        recordRemoteBatchReceipt(remote.context, {
          version: 1,
          batchId: admission.batchId,
          attemptId: admission.attemptId,
          receipts: [
            {
              version: 1,
              selectorCommit: binding.selector_commit,
              generation: 3,
              projectId: PROJECT,
              operationId: otherOperationId,
              attemptId: otherAttempt,
              requestHash: "a".repeat(64),
              observedAt: AT,
              outcome: { kind: "not-sent", code: "cross-project" },
            },
          ],
        }),
      ).rejects.toMatchObject({ code: "remote.input-invalid", details: { reason: "not-a-member" } });

      const milestone = again.items.find((entry) => entry.issueRef === null);
      if (milestone?.operationId === null || milestone === undefined) throw new Error("fixture: no milestone item");
      const permit = await dispatchRemoteBatch(remote.context, { operationId: milestone.operationId });
      if (permit.kind !== "permit") throw new Error("fixture: the rebound milestone issued no permit");
      const before = observationRevision(remote);
      const settled = await recordRemoteBatchReceipt(remote.context, {
        version: 1,
        batchId: again.batchId,
        attemptId: again.attemptId,
        receipts: [confirmedReceipt(permit, randomUUID())],
      });
      expect(settled.projectKey).toBe(PROJECT);
      expect(observationRevision(remote)).toBe(before + 1);
      const otherRowAfter = remote.db
        .prepare("select state, batch_id from remote_outbox where operation_id = ?")
        .get(otherOperationId) as { state?: unknown; batch_id?: unknown } | undefined;
      expect(otherRowAfter).toMatchObject({ state: "enqueued", batch_id: otherBatchId });
      const otherBatchAfter = remote.db
        .prepare("select state from remote_outbox_batches where batch_id = ?")
        .get(otherBatchId) as { state?: unknown } | undefined;
      expect(otherBatchAfter?.state).toBe("admitted");
    } finally {
      remote.db.close();
    }
  });

  test("selects the current attempt by durable origin attempt, not timestamps", async () => {
    const manifest = await exportedManifest("admit-attempt", 1);
    const remote = await remoteLane("admit-attempt");
    const ref = manifest.issues[0]!.issueRef;
    const issueItem = (admission: RemoteBatchAdmission): RemoteBatchAdmissionItem => {
      const item = admission.items.find((entry) => entry.issueRef === ref);
      if (item === undefined) throw new Error("fixture: the window carries no issue item");
      return item;
    };
    const issuePermit = (window: OpenedWindow): WindowPermit => {
      const permit = permitsOf(window).find((entry) => entry.frozenRequest.event.change.kind === "issue-create");
      if (permit === undefined) throw new Error("fixture: the window carries no issue item");
      return permit;
    };
    try {
      const first = await openWindow(remote, manifest, 0);
      const attempt1 = issuePermit(first);
      await notSentAndAbandon(remote, first.admission, attempt1);

      const second = await openWindow(remote, manifest, 0);
      const attempt2 = issuePermit(second);
      expect(attempt2.operationId).toBe(
        derivedOperationUuid(`migrate:${PROJECT}:${manifest.migrationId}:${manifest.issues[0]!.issueRef}:2`),
      );
      await notSentAndAbandon(remote, second.admission, attempt2);

      const third = await openWindow(remote, manifest, 0);
      const attempt3 = issuePermit(third);
      expect(attempt3.operationId).toBe(
        derivedOperationUuid(`migrate:${PROJECT}:${manifest.migrationId}:${manifest.issues[0]!.issueRef}:3`),
      );

      const reorder = remote.db.prepare("update remote_outbox set created_at = ? where operation_id = ?");
      reorder.run("2030-01-01T00:00:00.000Z", attempt1.operationId);
      reorder.run("2030-01-01T00:00:01.000Z", attempt2.operationId);
      reorder.run("1999-01-01T00:00:00.000Z", attempt3.operationId);
      const replay = await admitRemoteBatch(remote.context, manifest, 0, PROJECT);
      expect(replay.kind).toBe("admitted");
      expect(replay.leftBehind[0]).toMatchObject({ operationId: attempt3.operationId, state: "unconfirmed" });
      expect(replay.items.some((entry) => entry.issueRef === ref)).toBe(false);

      remote.db
        .prepare("update remote_outbox set request_json = json_set(request_json, '$.origin.request.attempt', 9) where operation_id = ?")
        .run(attempt1.operationId);
      const advanced = await admitRemoteBatch(remote.context, manifest, 0, PROJECT);
      const attempt10 = issueItem(advanced);
      expect(attempt10.state).toBe("outstanding");
      expect(attempt10.operationId).toBe(
        derivedOperationUuid(`migrate:${PROJECT}:${manifest.migrationId}:${manifest.issues[0]!.issueRef}:10`),
      );
    } finally {
      remote.db.close();
    }
  });

  test("reports a foreign identity collision and refuses an unsettled foreign intent", async () => {
    const manifest = await exportedManifest("admit-foreign", 2);
    const remote = await remoteLane("admit-foreign");
    try {
      const bound: RemoteMigrationManifest = {
        ...manifest,
        issues: manifest.issues.map((item, index) =>
          index === 0 ? { ...item, issueRef: REMOTE_IDS.issueRef as typeof item.issueRef } : item,
        ),
      };
      const collided = await admitRemoteBatch(remote.context, bound, 0, PROJECT);
      expect(collided.items.find((entry) => entry.issueRef === REMOTE_IDS.issueRef)).toMatchObject({
        state: "observed-binding",
        operationId: null,
        alreadyPresent: true,
      });
      expect(collided.items.some((entry) => entry.issueRef === REMOTE_IDS.issueRef && entry.owner !== undefined)).toBe(
        false,
      );
      expect(remote.db.prepare("select count(*) as n from remote_outbox").get()).toEqual({ n: 2 });
      expect(batchCount(remote)).toBe(1);

      const binding = remote.db
        .prepare("select selector_commit, generation from remote_bindings where project_key = ?")
        .get(PROJECT) as { selector_commit: string; generation: number };
      const sourceItem = manifest.issues[0]!;
      const foreignSubject: Record<string, unknown> = {
        fields: sourceItem.fields,
        occurrences: sourceItem.occurrences,
        transitions: sourceItem.transitions,
        relations: sourceItem.relations,
        provenance: sourceItem.provenance,
        projectMoves: sourceItem.projectMoves,
      };
      const intentBinding = {
        generation: binding.generation,
        projectKey: PROJECT,
        selectorCommit: binding.selector_commit,
        provider: "linear" as const,
        workspaceId: REMOTE_IDS.workspaceId,
        teamId: REMOTE_IDS.teamId,
        projectId: REMOTE_IDS.providerProjectId,
        journalIssueId: REMOTE_IDS.journalIssueId,
        writerId: REMOTE_IDS.writerId,
      };

      const abandonedId = randomUUID();
      await prepareRemoteIntent(remote.context, {
        binding: intentBinding,
        event: {
          version: 1,
          repoKey: resolveCollaborationLocation(remote.context).repoKey,
          projectId: PROJECT,
          operationId: abandonedId,
          parents: [],
          change: { kind: "issue-create", issueRef: REMOTE_IDS.issueRef, mstar: foreignSubject },
        },
        target: null,
        expectedHeads: [],
      });
      await abandonRemoteIntent(remote.context, { operationId: abandonedId, reason: "never sent" });
      const again = await admitRemoteBatch(remote.context, bound, 0, PROJECT);
      const abandonedOwner = again.items.find((entry) => entry.issueRef === REMOTE_IDS.issueRef);
      expect(abandonedOwner).toMatchObject({ state: "observed-binding", operationId: null, alreadyPresent: true });
      expect(abandonedOwner?.owner).toBeUndefined();

      const foreignRef = mintIssueRef();
      await prepareRemoteIntent(remote.context, {
        binding: intentBinding,
        event: {
          version: 1,
          repoKey: resolveCollaborationLocation(remote.context).repoKey,
          projectId: PROJECT,
          operationId: randomUUID(),
          parents: [],
          change: { kind: "issue-create", issueRef: foreignRef, mstar: foreignSubject },
        },
        target: null,
        expectedHeads: [],
      });
      const withForeign: RemoteMigrationManifest = {
        ...manifest,
        issues: manifest.issues.map((item, index) => (index === 0 ? { ...item, issueRef: foreignRef } : item)),
      };
      await expect(admitRemoteBatch(remote.context, withForeign, 0, PROJECT)).rejects.toMatchObject({
        code: "remote.dispatch-refused",
      });
    } finally {
      remote.db.close();
    }
  });

  test("a confirmed repair exempts its conflict from the FIFO; a withdrawn repair still blocks", async () => {
    const manifest = await exportedManifest("admit-repair", 101);
    const remote = await remoteLane("admit-repair");
    try {
      const conflictedId = randomUUID();
      await prepareRemoteProjectWrite(remote.context, {
        projectId: PROJECT,
        operationId: conflictedId,
        origin: { verb: "milestone-update", request: { projectId: PROJECT, operationId: conflictedId } },
        next: (current) => current,
      });
      const heads = await conflictFrozenIntent(remote.context, conflictedId);
      const conflicted = await readRemoteIntent(remote.context, conflictedId);
      if (conflicted.event === null) throw new Error("fixture: the conflicted intent discloses no event");
      const repairId = randomUUID();
      const replacement = { ...conflicted.event, operationId: repairId, parents: heads };
      await prepareRemoteResolution(remote.context, conflictedId, {
        operationId: repairId,
        operator: "fix-1",
        reason: "the fork is repaired",
        event: replacement,
      });
      const evidence = conflicted.receipts.find((entry) => entry.outcome.kind === "conflict");
      if (evidence?.outcome.kind !== "conflict") throw new Error("fixture: the conflict carries no fork evidence");
      const forkHeads = evidence.outcome.observedRecords
        .map((record) => ({ recordId: record.recordId, issueRef: REMOTE_IDS.issueRef, head: remoteEventHead(record.event) }))
        .sort((left, right) => (left.head < right.head ? -1 : left.head > right.head ? 1 : 0));
      const permit = await dispatchRemoteIntent(remote.context, repairId, {
        version: 1,
        selectorCommit: conflicted.binding.selectorCommit,
        generation: conflicted.generation,
        projectId: conflicted.projectId,
        conflictOperationId: conflictedId,
        asOf: new Date(Date.parse(evidence.recordedAt) + 1_000).toISOString(),
        coverage: "complete",
        heads: forkHeads,
      });
      if (permit.kind !== "permit") throw new Error("fixture: the repair issued no permit");
      await recordRemoteReceipt(remote.context, {
        version: 1,
        selectorCommit: conflicted.binding.selectorCommit,
        generation: conflicted.generation,
        projectId: conflicted.projectId,
        operationId: repairId,
        attemptId: permit.permit.attemptId,
        requestHash: permit.permit.requestHash,
        observedAt: new Date().toISOString(),
        outcome: {
          kind: "confirmed",
          identity: {
            provider: conflicted.binding.provider,
            workspaceId: conflicted.binding.workspaceId,
            teamId: conflicted.binding.teamId,
            projectId: conflicted.binding.projectId,
            issueId: conflicted.target!,
          },
          recordId: randomUUID(),
          event: replacement,
        },
      });
      const check = positiveCheck();
      const base = completeSnapshot(check);
      const snapshot: RemoteSnapshot = {
        ...base,
        project: { ...base.project, head: [remoteEventHead(replacement)] },
      };
      await ingestRemoteObservation(remote.context, submission(remote.commit, check, snapshot, observationRevision(remote)));
      const first = await openWindow(remote, manifest, 0);
      expect(outstandingOf(first.admission)).toHaveLength(100);
      const milestonePermit = permitsOf(first).find(
        (entry) => entry.frozenRequest.event.change.kind === "project-replace",
      );
      if (milestonePermit === undefined) throw new Error("fixture: the first window carries no milestone item");
      const milestoneHead = remoteEventHead(milestonePermit.frozenRequest.event);

      const descendantTip: RemoteSnapshot = { ...base, project: { ...base.project, head: [milestoneHead] } };
      expect(conflictMerged(remote.db, chainOf(remote), conflictedId, descendantTip)).toBe(false);
      await settleAll(remote, first);
      expect(conflictMerged(remote.db, chainOf(remote), conflictedId, descendantTip)).toBe(true);

      await ingestRemoteObservation(
        remote.context,
        submission(remote.commit, positiveCheck(), descendantTip, observationRevision(remote)),
      );
      const next = await admitRemoteBatch(remote.context, manifest, 99, PROJECT);
      expect(next.kind).toBe("admitted");
      expect(outstandingOf(next)).toHaveLength(2);
      expect(outstandingOf(next).every((entry) => entry.issueRef !== null)).toBe(true);

      const secondRemote = await remoteLane("admit-repair-withdrawn");
      try {
        const conflicted2 = randomUUID();
        await prepareRemoteProjectWrite(secondRemote.context, {
          projectId: PROJECT,
          operationId: conflicted2,
          origin: { verb: "milestone-update", request: { projectId: PROJECT, operationId: conflicted2 } },
          next: (current) => current,
        });
        const heads2 = await conflictFrozenIntent(secondRemote.context, conflicted2);
        const read2 = await readRemoteIntent(secondRemote.context, conflicted2);
        if (read2.event === null) throw new Error("fixture: the conflicted intent discloses no event");
        const repair2 = randomUUID();
        await prepareRemoteResolution(secondRemote.context, conflicted2, {
          operationId: repair2,
          operator: "fix-1",
          reason: "withdrawn",
          event: { ...read2.event, operationId: repair2, parents: heads2 },
        });
        await abandonRemoteIntent(secondRemote.context, { operationId: repair2, reason: "withdrawn" });
        const check2 = positiveCheck();
        await ingestRemoteObservation(
          secondRemote.context,
          submission(secondRemote.commit, check2, completeSnapshot(check2), observationRevision(secondRemote)),
        );
        await expect(admitRemoteBatch(secondRemote.context, manifest, 0, PROJECT)).rejects.toMatchObject({
          code: "remote.dispatch-refused",
        });
      } finally {
        secondRemote.db.close();
      }
    } finally {
      remote.db.close();
    }
  }, 120_000);
});

describe("migrate-receipt", () => {
  test("settles every item in one transaction and invalidates the observation base once", async () => {
    const manifest = await exportedManifest("receipt-settle");
    const remote = await remoteLane("receipt-settle");
    try {
      const window = await openWindow(remote, manifest, 0);
      const outstanding = permitsOf(window);
      expect(outstanding).toHaveLength(3);
      const before = observationRevision(remote);
      const receipts = outstanding.map((permit) => confirmedReceipt(permit, randomUUID()));
      const document = {
        version: 1 as const,
        batchId: window.admission.batchId,
        attemptId: window.admission.attemptId,
        receipts,
      };
      expect(remoteBatchReceiptDocumentSchema.safeParse(document).error?.issues ?? []).toEqual([]);
      const result = await recordRemoteBatchReceipt(remote.context, document);
      expect(result.baseInvalidated).toBe(true);
      expect(result.items.map((item) => item.state)).toEqual(["confirmed", "confirmed", "confirmed"]);
      expect(result.items[0]!.issueRef).toBe(manifest.issues[0]!.issueRef);
      expect(result.items[2]!.issueRef).toBeNull();
      const after = remote.db
        .prepare("select revision, completeness from remote_observations where project_key = ?")
        .get(PROJECT) as { revision?: unknown; completeness?: unknown };
      expect(after).toEqual({ revision: before + 1, completeness: "unavailable" });
      const replay = await recordRemoteBatchReceipt(remote.context, document);
      expect(replay.baseInvalidated).toBe(false);
      expect(observationRevision(remote)).toBe(before + 1);
    } finally {
      remote.db.close();
    }
  });
});

describe("migrate-dispatch", () => {
  test("a lost admission response replays the same window without issuing a permit", async () => {
    const manifest = await exportedManifest("dispatch-admit-lost", 2);
    const remote = await remoteLane("dispatch-admit-lost");
    try {
      const first = await admitRemoteBatch(remote.context, manifest, 0, PROJECT);
      const replay = await admitRemoteBatch(remote.context, manifest, 0, PROJECT);
      expect(replay.batchId).toBe(first.batchId);
      expect(replay.items.map((entry) => entry.operationId)).toEqual(first.items.map((entry) => entry.operationId));
      expect(
        replay.items.every(
          (entry) => entry.state === "replayed" && entry.intentState === "enqueued" && entry.attemptId === null,
        ),
      ).toBe(true);
      expect(batchCount(remote)).toBe(1);
      const rows = remote.db
        .prepare("select state, attempt_id from remote_outbox where batch_id = ?")
        .all(first.batchId) as Array<Record<string, unknown>>;
      expect(rows.length).toBeGreaterThan(0);
      expect(rows.every((row) => row.state === "enqueued" && row.attempt_id === null)).toBe(true);
    } finally {
      remote.db.close();
    }
  });

  test("V11 dispatch touches one item at a time and leaves the suffix enqueued", async () => {
    const manifest = await exportedManifest("dispatch-per-item", 2);
    const remote = await remoteLane("dispatch-per-item");
    try {
      const admission = await admitRemoteBatch(remote.context, manifest, 0, PROJECT);
      expect(admission.items).toHaveLength(3);
      const first = await dispatchRemoteBatch(remote.context, { batchId: admission.batchId, next: true });
      if (first.kind !== "permit") throw new Error("fixture: the first item issued no permit");
      expect(first.batchId).toBe(admission.batchId);
      expect(first.operationId).toBe(admission.items[0]!.operationId!);
      expect(first.remaining).toBe(2);
      expect(first.expiresAt).toBe(new Date(Date.parse(first.observation.asOf!) + 60_000).toISOString());
      const rows = remote.db
        .prepare("select operation_id, state, attempt_id from remote_outbox where batch_id = ? order by rowid")
        .all(admission.batchId) as Array<Record<string, unknown>>;
      expect(rows.filter((row) => row.state === "unconfirmed")).toHaveLength(1);
      expect(rows.filter((row) => row.state === "enqueued")).toHaveLength(2);
      expect(rows[0]!.attempt_id).toBe(first.attemptId);

      const lastItem = admission.items[admission.items.length - 1]!;
      const outOfOrder = await dispatchRemoteBatch(remote.context, { operationId: lastItem.operationId! });
      if (outOfOrder.kind !== "permit") throw new Error("fixture: the out-of-order item issued no permit");
      expect(outOfOrder.operationId).toBe(lastItem.operationId!);
      expect(outOfOrder.remaining).toBe(1);
      expect(outOfOrder.attemptId).not.toBe(first.attemptId);

      const middle = await dispatchRemoteBatch(remote.context, { batchId: admission.batchId, next: true });
      if (middle.kind !== "permit") throw new Error("fixture: the middle item issued no permit");
      expect(middle.operationId).toBe(admission.items[1]!.operationId!);
      expect(middle.remaining).toBe(0);
      expect((await dispatchRemoteBatch(remote.context, { batchId: admission.batchId, next: true })).kind).toBe("state");
    } finally {
      remote.db.close();
    }
  });

  test("V11c a crash resumes at the next enqueued item and one receipt settles every append", async () => {
    const manifest = await exportedManifest("dispatch-crash-suffix", 2);
    const remote = await remoteLane("dispatch-crash-suffix");
    try {
      const admission = await admitRemoteBatch(remote.context, manifest, 0, PROJECT);
      const first = await dispatchRemoteBatch(remote.context, { batchId: admission.batchId, next: true });
      if (first.kind !== "permit") throw new Error("fixture: the first item issued no permit");
      const resumed = await dispatchRemoteBatch(remote.context, { batchId: admission.batchId, next: true });
      if (resumed.kind !== "permit") throw new Error("fixture: the suffix did not resume");
      expect(resumed.operationId).not.toBe(first.operationId);
      const third = await dispatchRemoteBatch(remote.context, { batchId: admission.batchId, next: true });
      if (third.kind !== "permit") throw new Error("fixture: the last item issued no permit");
      expect(third.remaining).toBe(0);

      const before = observationRevision(remote);
      const result = await recordRemoteBatchReceipt(remote.context, {
        version: 1,
        batchId: admission.batchId,
        attemptId: admission.attemptId,
        receipts: [third, resumed, first].map((permit) => confirmedReceipt(permit, randomUUID())),
      });
      expect(result.items.every((item) => item.state === "confirmed")).toBe(true);
      expect(result.baseInvalidated).toBe(true);
      expect(observationRevision(remote)).toBe(before + 1);
      expect((await dispatchRemoteBatch(remote.context, { operationId: first.operationId })).kind).toBe("state");
    } finally {
      remote.db.close();
    }
  });

  test("V11c a mid-window receipt invalidates the base and the suffix refuses observation-stale", async () => {
    const manifest = await exportedManifest("dispatch-mid-receipt", 2);
    const remote = await remoteLane("dispatch-mid-receipt");
    try {
      const admission = await admitRemoteBatch(remote.context, manifest, 0, PROJECT);
      const first = await dispatchRemoteBatch(remote.context, { batchId: admission.batchId, next: true });
      if (first.kind !== "permit") throw new Error("fixture: the first item issued no permit");
      await recordRemoteBatchReceipt(remote.context, {
        version: 1,
        batchId: admission.batchId,
        attemptId: admission.attemptId,
        receipts: [confirmedReceipt(first, randomUUID())],
      });
      const refused = await dispatchRemoteBatch(remote.context, { batchId: admission.batchId, next: true }).then(
        () => null,
        (error: unknown) => error as { code?: string; details?: Record<string, unknown> },
      );
      expect(refused?.code).toBe("collaboration.observation-stale");
      const suffix = remote.db
        .prepare("select state, attempt_id from remote_outbox where batch_id = ? and state = 'enqueued'")
        .all(admission.batchId) as Array<Record<string, unknown>>;
      expect(suffix).toHaveLength(2);
      expect(suffix.every((row) => row.attempt_id === null)).toBe(true);
    } finally {
      remote.db.close();
    }
  });

  test("V11c a replaced snapshot and revoked access refuse without changing a row", async () => {
    const snapshotLane = await remoteLane("dispatch-replaced-snapshot");
    try {
      const manifest = await exportedManifest("dispatch-replaced-snapshot", 1);
      const admission = await admitRemoteBatch(snapshotLane.context, manifest, 0, PROJECT);
      await ingestRemoteObservation(
        snapshotLane.context,
        submission(snapshotLane.commit, positiveCheck(), completeSnapshot(positiveCheck()), observationRevision(snapshotLane)),
      );
      const replaced = await dispatchRemoteBatch(snapshotLane.context, { batchId: admission.batchId, next: true }).then(
        () => null,
        (error: unknown) => error as { code?: string; details?: Record<string, unknown> },
      );
      expect(replaced?.code).toBe("collaboration.observation-stale");
      const rows = snapshotLane.db
        .prepare("select state, attempt_id from remote_outbox where batch_id = ?")
        .all(admission.batchId) as Array<Record<string, unknown>>;
      expect(rows.every((row) => row.state === "enqueued" && row.attempt_id === null)).toBe(true);
    } finally {
      snapshotLane.db.close();
    }

    const revokedLane = await remoteLane("dispatch-access-revoked");
    try {
      const manifest = await exportedManifest("dispatch-access-revoked", 1);
      const admission = await admitRemoteBatch(revokedLane.context, manifest, 0, PROJECT);
      revokedLane.db
        .prepare("update remote_bindings set verified_at = ? where project_key = ?")
        .run(new Date(Date.now() - 61_000).toISOString(), PROJECT);
      const revoked = await dispatchRemoteBatch(revokedLane.context, { batchId: admission.batchId, next: true }).then(
        () => null,
        (error: unknown) => error as { code?: string; details?: Record<string, unknown> },
      );
      expect(revoked?.code).toBe("remote.revoked");
      expect(revoked?.details).toMatchObject({ batchId: admission.batchId, reason: "access-revoked" });
      const rows = revokedLane.db
        .prepare("select state, attempt_id from remote_outbox where batch_id = ?")
        .all(admission.batchId) as Array<Record<string, unknown>>;
      expect(rows.every((row) => row.state === "enqueued" && row.attempt_id === null)).toBe(true);
    } finally {
      revokedLane.db.close();
    }
  });

  test("a draining selector refuses dispatch as remote.dispatch-refused with a boolean intent fact", async () => {
    // The draining arm reads the intent to publish reviewed_resolution; that read must be
    // awaited under the previous-generation admission, the refusal must stay
    // remote.dispatch-refused (never collaboration.stale-binding), and the fact must be a
    // BOOLEAN rather than a pending Promise.
    // see packages/engine/src/domains/collaboration/collaboration-remote.ts (dispatchRemoteIntent)
    const fixture = createRemoteScope(ROOT, "draining-dispatch-arm");
    const commit = fixture.publish();
    const context = fixture.context();
    await bindRemoteAuthority(context, fixture.batch(commit));
    const check = positiveCheck();
    await ingestRemoteObservation(context, submission(commit, check, completeSnapshot(check), 0));
    const lane = { context, commit, db: new DatabaseSync(resolveCollaborationLocation(context).dbPath) };
    try {
      // see packages/engine/src/domains/collaboration/collaboration-remote.ts (dispatchRemoteIntent) —
      // republish as draining so the checkout holds a binding and the draining arm runs.
      fixture.publish({
        generation: 4,
        phase: "draining",
        previous: { selectorCommit: commit, generation: 3, mode: "remote" },
        cutover: {
          operator: "ops-engineer",
          reviewedAt: "2026-12-15T00:00:00Z",
          sourceFenced: false,
          pendingOperationIds: ["00000000-0000-4000-8000-000000000001"],
          verifiedTargetDigest: "e".repeat(64),
        },
      });
      // see packages/engine/src/domains/collaboration/collaboration-remote.ts (dispatchRemoteIntent) —
      // the draining arm reads this row's `resolves` column to publish reviewed_resolution.
      const intentId = "00000000-0000-4000-8000-000000000002";
      lane.db
        .prepare(
          "insert into remote_outbox(operation_id, generation, project_key, request_hash, request_json, " +
            "execution_key_json, state, created_at, updated_at, resolves) values (?, 3, ?, 'draining-hash', ?, null, 'enqueued', ?, ?, ?)",
        )
        .run(
          intentId,
          PROJECT,
          JSON.stringify({
            event: { change: { kind: "issue-create", issueRef: "mstar:issue:draining" }, parents: [] },
            origin: { verb: "issue-create", request: { issueRef: "mstar:issue:draining" } },
          }),
          "2026-12-15T00:00:00Z",
          "2026-12-15T00:00:00Z",
          null,
        );
      const unhandled: unknown[] = [];
      const onUnhandled = (reason: unknown): void => { unhandled.push(reason); };
      process.on("unhandledRejection", onUnhandled);
      try {
        const attempt = dispatchRemoteIntent(context, intentId);
        await expect(attempt).rejects.toMatchObject({ code: "remote.dispatch-refused" });
        await attempt.catch((error: { details?: { reviewed_resolution?: unknown } }) => {
          expect(typeof error.details?.reviewed_resolution).toBe("boolean");
          expect(error.details?.reviewed_resolution instanceof Promise).toBe(false);
        });
        await new Promise((resolve) => setTimeout(resolve, 25));
        expect(unhandled).toEqual([]);
      } finally {
        process.off("unhandledRejection", onUnhandled);
      }
    } finally {
      lane.db.close();
    }
  });

  test("outbox-dispatch refuses a batch item with reason batch-item", async () => {
    const manifest = await exportedManifest("dispatch-single-refusal", 1);
    const remote = await remoteLane("dispatch-single-refusal");
    try {
      const window = await openWindow(remote, manifest, 0);
      const [permit] = permitsOf(window);
      await expect(dispatchRemoteIntent(remote.context, permit!.operationId)).rejects.toMatchObject({
        code: "remote.dispatch-refused",
        details: { reason: "batch-item", batchId: window.admission.batchId },
      });
    } finally {
      remote.db.close();
    }
  });

  test("V11d a dispatched item answers state and an expired window refuses the next permit", async () => {
    const manifest = await exportedManifest("dispatch-expiry", 1);
    const remote = await remoteLane("dispatch-expiry");
    const realNow = Date.now.bind(Date);
    const sampled = Date.now();
    const clock = spyOn(Date, "now").mockImplementation(() => sampled);
    try {
      const admission = await admitRemoteBatch(remote.context, manifest, 0, PROJECT);
      const first = await dispatchRemoteBatch(remote.context, { batchId: admission.batchId, next: true });
      if (first.kind !== "permit") throw new Error("fixture: the first item issued no permit");
      const lost = await dispatchRemoteBatch(remote.context, { operationId: first.operationId });
      expect(lost.kind).toBe("state");
      if (lost.kind !== "state") throw new Error("fixture: the dispatched item reproduced a permit");
      expect(lost).toMatchObject({
        batchId: admission.batchId,
        operationId: first.operationId,
        attemptId: first.attemptId,
        state: "unconfirmed",
        requestHash: first.requestHash,
      });
      expect((await dispatchRemoteBatch(remote.context, { operationId: first.operationId })).kind).toBe("state");

      clock.mockImplementation(() => sampled + 120_000);
      const expired = await dispatchRemoteBatch(remote.context, { batchId: admission.batchId, next: true }).then(
        () => null,
        (error: unknown) => error as { code?: string; details?: Record<string, unknown> },
      );
      expect(expired?.code).toBe("remote.dispatch-refused");
      expect((expired?.details ?? {}).reason).toBe("permit-expired");
      const untouched = remote.db
        .prepare("select state, attempt_id from remote_outbox where batch_id = ? and state = 'enqueued'")
        .all(admission.batchId) as Array<Record<string, unknown>>;
      expect(untouched).toHaveLength(1);
      expect(untouched[0]!.attempt_id).toBeNull();

      clock.mockImplementation(() => realNow());
      await notSentAndAbandon(remote, admission, first);
      await observeBound(remote, [], observationRevision(remote));
      const retry = await admitRemoteBatch(remote.context, manifest, 0, PROJECT);
      const change = first.frozenRequest.event.change;
      if (change.kind === "project-replace") throw new Error("fixture: the first item is not an issue create");
      const retried = retry.items.find((entry) => entry.issueRef === change.issueRef);
      expect(retried?.state).toBe("outstanding");
      expect(retry.items.some((entry) => entry.state === "rebound")).toBe(true);
      const fresh = await dispatchRemoteBatch(remote.context, { operationId: retried!.operationId! });
      if (fresh.kind !== "permit") throw new Error("fixture: the attempt-2 permit was refused");
      expect(fresh.attemptId).not.toBe(first.attemptId);
      expect(fresh.expiresAt).toBe(new Date(Date.parse(fresh.observation.asOf!) + 60_000).toISOString());
      expect(fresh.expiresAt).not.toBe(first.expiresAt);
    } finally {
      clock.mockRestore();
      remote.db.close();
    }
  });

  test("V11e re-admission rebinds the unchanged suffix and supersedes the old batch", async () => {
    const manifest = await exportedManifest("dispatch-rebind", 2);
    const remote = await remoteLane("dispatch-rebind");
    try {
      const admission = await admitRemoteBatch(remote.context, manifest, 0, PROJECT);
      const first = await dispatchRemoteBatch(remote.context, { batchId: admission.batchId, next: true });
      if (first.kind !== "permit") throw new Error("fixture: the first item issued no permit");
      await observeBound(remote, [], observationRevision(remote));
      const rebound = await admitRemoteBatch(remote.context, manifest, 0, PROJECT);
      expect(rebound.batchId).not.toBe(admission.batchId);
      expect(rebound.leftBehind).toEqual([
        expect.objectContaining({ operationId: first.operationId, state: "unconfirmed", attemptId: first.attemptId }),
      ]);
      const suffix = rebound.items.filter((entry) => entry.state === "rebound");
      expect(suffix).toHaveLength(2);
      expect(suffix.map((entry) => entry.operationId).sort()).toEqual(
        admission.items
          .filter((entry) => entry.operationId !== first.operationId)
          .map((entry) => entry.operationId)
          .sort(),
      );
      const moved = remote.db
        .prepare("select operation_id, batch_id, state from remote_outbox where operation_id in (?, ?, ?) order by operation_id")
        .all(first.operationId, suffix[0]!.operationId, suffix[1]!.operationId) as Array<Record<string, unknown>>;
      expect(moved.filter((row) => row.batch_id === rebound.batchId && row.state === "enqueued")).toHaveLength(2);
      expect(moved.find((row) => row.operation_id === first.operationId)?.batch_id).toBe(admission.batchId);
      const prior = remote.db
        .prepare("select state from remote_outbox_batches where batch_id = ?")
        .get(admission.batchId) as { state?: unknown };
      expect(prior.state).toBe("superseded");

      const before = batchCount(remote);
      const again = await admitRemoteBatch(remote.context, manifest, 0, PROJECT);
      expect(again.batchId).toBe(rebound.batchId);
      expect(again.leftBehind).toHaveLength(1);
      expect(again.items.filter((entry) => entry.state === "replayed")).toHaveLength(2);
      expect(batchCount(remote)).toBe(before);

      const settled = await recordRemoteBatchReceipt(remote.context, {
        version: 1,
        batchId: admission.batchId,
        attemptId: admission.attemptId,
        receipts: [confirmedReceipt(first, randomUUID())],
      });
      expect(settled.items[0]!.state).toBe("confirmed");
    } finally {
      remote.db.close();
    }
  });

  test("V11e changed content abandons the unsent row and freezes attempt 2", async () => {
    const manifest = await exportedManifest("dispatch-content-changed", 1);
    const remote = await remoteLane("dispatch-content-changed");
    try {
      const admission = await admitRemoteBatch(remote.context, manifest, 0, PROJECT);
      const original = admission.items.find((entry) => entry.issueRef !== null);
      if (original === undefined) throw new Error("fixture: the window carries no issue item");
      const edited: RemoteMigrationManifest = {
        ...manifest,
        issues: manifest.issues.map((item) => ({ ...item, fields: { ...item.fields, title: "Changed after review" } })),
      };
      const changed = await admitRemoteBatch(remote.context, edited, 0, PROJECT);
      const entry = changed.items.find((item) => item.issueRef === manifest.issues[0]!.issueRef);
      expect(entry?.state).toBe("content-changed");
      expect(entry?.operationId).not.toBe(original.operationId);
      const old = remote.db
        .prepare("select state, abandon_reason from remote_outbox where operation_id = ?")
        .get(original.operationId) as Record<string, unknown> | undefined;
      expect(old).toMatchObject({ state: "abandoned", abandon_reason: "content-changed" });
      const frozen = await dispatchRemoteBatch(remote.context, { operationId: entry!.operationId! });
      expect(frozen.kind).toBe("permit");
      const milestone = changed.items.find((item) => item.issueRef === null);
      expect(milestone?.state).toBe("replayed");
    } finally {
      remote.db.close();
    }
  });

});
