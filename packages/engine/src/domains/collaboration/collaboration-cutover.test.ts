/**
 * why: collaboration cutover -- reviewed manifest, verified staged copy, activation
 * claim, durable source fence, guarded publication and replay.
 *
 * Run with `bun test packages/engine/src/domains/collaboration/collaboration-cutover.test.ts`.
 *
 * Every case builds a synthetic checkout, a combined control store and an
 * isolated user home under the temp root; the home is installed at the one
 * runtime boundary the identity resolver calls (`node:os` `homedir`), so no case
 * reads the real home or the control harness store.
 */
import { execFileSync, spawn, spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import * as nodeOs from "node:os";
import { hostname } from "node:os";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { afterAll, beforeAll, describe, expect, spyOn, test } from "bun:test";
import { resolveCollaborationLocation, type CollaborationLocation } from "../../kernel/collaboration-identity.js";
import {
  applyCollaborationCutover,
  activateCollaborationCutover,
  fenceCollaborationCutoverSource,
  planCollaborationCutover,
} from "./collaboration-cutover.js";
import {
  readCollaborationAuthority,
  readCollaborationStage,
  type CollaborationAuthority,
} from "../../kernel/collaboration-store.js";
import {
  ACTIVATION_PROTOCOL_VERSION,
  backupStore,
  type ActivationAttestation,
} from "../../application/store-activation.js";
import { readHarnessVersion } from "../../kernel/core.js";

import {
  MIGRATIONS,
  initializeStore,
  openStore,
  readAppliedMigrations,
  readCollaborationFence,
  readStoreAuthority,
  StoreError,
  validateAppliedMigrations,
  type StoreContext,
} from "../../kernel/store-db.js";

const ROOT = realpathSync(mkdtempSync(join(tmpdir(), "mstar-collab-cutover-")));
const HOME = join(ROOT, "home");
mkdirSync(HOME);
let resolvedHome = HOME;

let homeSpy: { mockRestore(): void } | undefined;

beforeAll(() => {
  homeSpy = spyOn(nodeOs, "homedir").mockImplementation(() => resolvedHome);
});

afterAll(() => {
  homeSpy?.mockRestore();
  rmSync(ROOT, { recursive: true, force: true });
});

let sequence = 0;

function git(cwd: string, ...args: string[]): string {
  return execFileSync("git", args, { cwd, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] }).trim();
}

function makeRepo(origin: string, mode = "local"): string {
  const dir = join(ROOT, `repo-${sequence++}`);
  mkdirSync(dir, { recursive: true });
  git(dir, "init", "-q");
  git(dir, "config", "user.name", "Cutover Test");
  git(dir, "config", "user.email", "cutover@example.test");
  git(dir, "config", "remote.origin.url", origin);
  git(dir, "config", `url.${dir}.insteadOf`, origin);
  writeFileSync(
    join(dir, ".mstarc"),
    `[collaboration]\nmode=${mode}\nrepo_id=fixture-${dir.toLowerCase().replace(/[^a-z0-9._-]+/g, "-").slice(-110)}\n`,
  );
  return dir;
}

function contextAt(root: string): StoreContext {
  const harnessDir = join(root, ".mstar");
  mkdirSync(harnessDir, { recursive: true });
  return { harnessDir, checkoutRoot: root };
}

function locationAt(root: string): CollaborationLocation {
  return resolveCollaborationLocation(contextAt(root));
}

type StoppedHandle = { kind: "process" | "session" | "host" | "consumer"; id: string };

function cutoverOptions(
  context: StoreContext,
  source: { storeId: string; epoch: number; schemaVersion: number },
  variant: {
    stopped?: readonly string[];
    handles?: readonly StoppedHandle[];
    build?: string;
    repoKey?: string;
    mode?: "local" | "mirror";
    controlRoot?: string;
    sourceStoreId?: string;
    sourceEpoch?: number;
    allHandlesStopped?: boolean | "missing";
    omitCutover?: boolean;
  } = {},
): { operator: string; attestation: ActivationAttestation } {
  const location = resolveCollaborationLocation(context);
  const stopped = variant.stopped ?? ["session-one"];
  const handles: readonly StoppedHandle[] = variant.handles ?? [
    { kind: "session", id: "session-one" },
    { kind: "process", id: "mstar-cli" },
  ];
  const attestation: ActivationAttestation = {
    version: ACTIVATION_PROTOCOL_VERSION,
    attestedAt: "2026-11-21T00:00:00.000Z",
    operator: { actor: "ops-engineer", authorizationRef: "iteration compass / cutover decision" },
    consumers: [
      {
        entryId: "coordinator-omp",
        kind: "coordinator",
        entrypoint: "/opt/mstar/omp/dist/index.js",
        runtime: "node",
        runtimeVersion: process.versions.node,
        version: variant.build ?? readHarnessVersion(),
        current: true,
        disposition: "reloaded",
      },
    ],
    stoppedSessions: stopped.map((sessionId) => ({ sessionId, host: "omp", state: "stopped" as const })),
  };
  if (variant.omitCutover !== true) {
    const block: Record<string, unknown> = {
      repoKey: variant.repoKey ?? location.repoKey,
      mode: variant.mode ?? location.mode,
      controlRoot: variant.controlRoot ?? resolve(context.harnessDir),
      sourceStoreId: variant.sourceStoreId ?? source.storeId,
      sourceEpoch: variant.sourceEpoch ?? source.epoch,
      schemaVersion: source.schemaVersion,
      stoppedHandles: [...handles],
    };
    if (variant.allHandlesStopped !== "missing") block.allHandlesStopped = variant.allHandlesStopped ?? true;
    attestation.cutover = block as unknown as ActivationAttestation["cutover"];
  }
  return { operator: "ops-engineer", attestation };
}

const ROADMAP_CONTENT =
  "---\nproject_id: p-one\ntitle: Synthetic roadmap\nstatus: active\ncreated_at: 2026-09-25\n---\n\n" +
  "## Direction\n\nCutover fixture.\n\n## Goals\n\n- [ ] Parent goal\n";

/**
 * see docs/specs/architecture/collaboration-authority.md
 *
 * The collaboration tables a pre-cutover COMBINED source carried beside the
 * execution schema: an earlier generation's base schema. The active-only base
 * schema no longer creates them, so the fixture states the historical shape
 * explicitly — including the column defaults its seeding relies on.
 */
const COMBINED_SOURCE_SCHEMA_SQL = `
create table project_milestones(
  milestone_id text primary key not null,
  project_id text not null,
  project_kind text not null default 'project',
  name text not null,
  status text not null default 'planned',
  ordinal integer not null,
  revision integer not null default 1,
  created_at text not null,
  updated_at text not null,
  effort_sessions integer
);
create table issue_counter(
  id integer primary key check (id = 1),
  next_value integer not null check (next_value > 0)
);
create table issues(
  id text primary key,
  project_id text not null,
  title text not null,
  kind text not null,
  severity text not null,
  disposition text not null default 'open',
  impact text not null,
  acceptance text not null,
  owner text,
  registered_at text,
  closed_at text,
  closure_note text,
  created_at text not null,
  updated_at text not null,
  revision integer not null default 1,
  provider text not null default 'local',
  external_id text,
  url text,
  identity_key text not null unique,
  milestone_id text references project_milestones(milestone_id)
);
create table occurrences(
  id integer primary key,
  issue_id text not null references issues(id),
  occurrence_key text not null unique,
  source_kind text not null,
  source_identity text not null,
  root_cause_key text not null,
  acceptance_key text not null,
  location text not null,
  observed_behavior text not null,
  evidence_json text not null,
  discovered_at text,
  recorded_at text not null,
  imported integer not null default 0
);
create table relations(
  from_issue text not null references issues(id),
  relation text not null,
  to_issue text references issues(id),
  to_ref text,
  primary key (from_issue, relation, to_issue),
  check ((to_issue is null) <> (to_ref is null))
);
create table provenance(
  id integer primary key,
  issue_id text not null references issues(id),
  kind text not null,
  target text not null,
  source_hash text not null,
  legacy_project text,
  legacy_bucket text,
  legacy_entry_id text,
  legacy_json text,
  imported_at text,
  origin text not null default 'scoped'
);
create table issue_transitions(
  id integer primary key,
  issue_id text not null references issues(id),
  from_disposition text not null,
  to_disposition text not null,
  actor text,
  occurred_at text,
  recorded_at text not null,
  reason text not null,
  evidence_json text not null,
  imported integer not null default 0,
  issue_revision integer not null
);
create table issue_project_moves(
  id integer primary key,
  issue_id text not null references issues(id),
  from_project_id text not null,
  to_project_id text not null,
  actor text not null,
  reason text not null,
  occurred_at text not null,
  recorded_at text not null,
  issue_revision integer not null
);
create table issue_sync_state(
  binding_id text not null,
  direction text not null,
  local_id text not null,
  external_id text,
  item_state text not null,
  last_remote_updated_at text,
  last_error text,
  last_skip_reason text,
  revision integer not null,
  updated_at text not null,
  pending_target text,
  last_request_hash text,
  last_kind_label text,
  primary key (binding_id, direction, local_id)
);
create table sync_cursor(
  binding_id text not null,
  direction text not null,
  cursor text not null,
  updated_at text not null,
  primary key (binding_id, direction)
);
create table sync_runs(
  binding_id text not null,
  direction text not null,
  run_id text not null,
  holder_pid integer not null,
  holder_host text not null,
  started_at text not null,
  reason text not null,
  primary key (binding_id, direction)
);
create table project_bindings(
  project_id text primary key,
  provider text not null,
  workspace text not null,
  team text not null,
  remote_project text not null,
  revision integer not null,
  updated_at text not null
);
create table project_roadmaps(
  project_id text primary key,
  project_kind text not null default 'project',
  content_markdown text not null,
  content_hash text not null,
  revision integer not null,
  updated_at text not null
);
create table store_operations(
  operation_id text primary key,
  request_hash text not null,
  result_json text not null,
  committed_at text not null
);
create table collaboration_cutover(
  id integer primary key check (id = 1),
  manifest_id text not null,
  manifest_digest text not null,
  source_store_id text not null,
  source_epoch integer not null,
  source_schema_version integer not null,
  source_revision integer not null,
  target_store_id text not null,
  target_epoch integer not null,
  backup_path text not null,
  fenced_at text not null
);
insert into issue_counter(id, next_value) values (1, 1);
`;

async function seedSource(repo: string): Promise<{ context: StoreContext; storeId: string }> {
  const context = contextAt(repo);
  const handle = await initializeStore(context);
  let storeId: string;
  try {
    const db = handle.db;
    db.exec(COMBINED_SOURCE_SCHEMA_SQL);
    db.exec(`
create table catalog_project_identity_legacy(
  id text primary key,
  title text not null,
  description text,
  relative_path text not null,
  lifecycle text not null,
  revision integer not null,
  registered_at text not null,
  updated_at text not null,
  source_hash text
);
insert into catalog_project_identity_legacy(id, title, description, relative_path, lifecycle, revision, registered_at, updated_at, source_hash)
values ('p-one', 'Project One', null, 'p-one/roadmap.md', 'active', 1, '2026-11-21T00:00:00.000Z', '2026-11-21T00:00:00.000Z', null);
insert into project_milestones(milestone_id, project_id, name, ordinal, created_at, updated_at)
values ('m-one', 'p-one', 'Milestone One', 0, '2026-11-21T00:00:00.000Z', '2026-11-21T00:00:00.000Z');
insert into issues(id, project_id, title, kind, severity, disposition, impact, acceptance, created_at, updated_at, identity_key, milestone_id)
values ('I-000001', 'p-one', 'First finding', 'bug', 'high', 'open', 'It broke', 'It stays fixed', '2026-11-21T00:00:00.000Z', '2026-11-21T00:00:00.000Z', 'identity-one', 'm-one');
insert into issues(id, project_id, title, kind, severity, disposition, impact, acceptance, created_at, updated_at, identity_key)
values ('I-000002', 'p-one', 'Second finding', 'risk', 'medium', 'resolved', 'Risk', 'Mitigated', '2026-11-21T00:00:00.000Z', '2026-11-21T00:00:00.000Z', 'identity-two');
insert into occurrences(issue_id, occurrence_key, source_kind, source_identity, root_cause_key, acceptance_key, location, observed_behavior, evidence_json, discovered_at, recorded_at)
values ('I-000001', 'occ-one', 'test', 'suite/one', 'root-one', 'accept-one', 'packages/engine', 'observed', '{}', '2026-11-21T00:00:00.000Z', '2026-11-21T00:00:00.000Z');
insert into occurrences(issue_id, occurrence_key, source_kind, source_identity, root_cause_key, acceptance_key, location, observed_behavior, evidence_json, discovered_at, recorded_at)
values ('I-000002', 'occ-two', 'test', 'suite/two', 'root-two', 'accept-two', 'packages/engine', 'observed', '{}', '2026-11-21T00:00:00.000Z', '2026-11-21T00:00:00.000Z');
insert into issue_transitions(issue_id, from_disposition, to_disposition, actor, occurred_at, recorded_at, reason, evidence_json, issue_revision)
values ('I-000002', 'open', 'resolved', 'tester', '2026-11-21T00:00:00.000Z', '2026-11-21T00:00:00.000Z', 'fixed', '{}', 2);
insert into provenance(issue_id, kind, target, source_hash, origin)
values ('I-000001', 'plan', 'plan-one', 'hash-one', 'scoped');
insert into relations(from_issue, relation, to_issue) values ('I-000001', 'related', 'I-000002');
insert into relations(from_issue, relation, to_issue, to_ref) values ('I-000001', 'blocks', null, 'external:issue-9');
insert into project_bindings(project_id, provider, workspace, team, remote_project, revision, updated_at)
values ('p-one', 'linear', 'acme', 'ENG', 'acme/eng', 1, '2026-11-21T00:00:00.000Z');
insert into execution_workflows(workflow_id, revision, creator_session_id, state_json, created_at, updated_at)
values ('wf-live', 1, 'session-one', '{}', '2026-11-21T00:00:00.000Z', '2026-11-21T00:00:00.000Z');
insert into execution_sessions(workflow_id, role, session_id, epoch, revision, state, bound_at)
values ('wf-live', 'coordinator', 'session-one', 1, 1, 'active', '2026-11-21T00:00:00.000Z');
insert into store_operations(operation_id, request_hash, result_json, committed_at)
values ('issue-op-legacy', 'legacy-request-hash', '{"issueId":"I-000001","revision":1,"storeRevision":7,"created":true}', '2026-11-21T00:00:00.000Z');
insert into store_operations(operation_id, request_hash, result_json, committed_at)
values ('restore-attempt:customer-request', 'customer-hash', '{"issueId":"I-000002","revision":2,"storeRevision":7,"created":false}', '2026-11-21T00:00:01.000Z');
insert into store_operations(operation_id, request_hash, result_json, committed_at)
values ('restore-attempt:abc', 'restore-hash', '{"recoveryVersion":1,"phase":"replaced","storeId":"restored-store","verified":{"integrity":"ok","foreignKeys":"ok","schemaVersion":19}}', '2026-11-21T00:00:02.000Z');
insert into store_operations(operation_id, request_hash, result_json, committed_at)
values ('upgrade-op', 'upgrade-hash', '{"verdict":"upgraded","imported":1,"importedIds":["wf-imported"],"skipped":[],"dispositions":[],"sourceDigest":"source-digest","inputDigest":"input-digest"}', '2026-11-21T00:00:03.000Z');
insert into store_operations(operation_id, request_hash, result_json, committed_at)
values ('upgrade-op-old', 'upgrade-old-hash', '{"verdict":"upgraded","imported":1,"importedIds":["wf-historical"],"skipped":[],"dispositions":[],"sourceDigest":"historical-digest"}', '2026-11-21T00:00:07.000Z');
update issue_counter set next_value = 3 where id = 1;
`);
    const roadmapResult = {
      projectId: "p-one",
      revision: 1,
      contentHash: createHash("sha256").update(ROADMAP_CONTENT).digest("hex"),
      storeRevision: 7,
      outcome: "committed",
      provenance: null,
    };
    const roadmapReplayKey = createHash("sha256")
      .update(
        JSON.stringify({
          domain: "roadmap-content-authority",
          projectId: "p-one",
          declaredProjectRevision: 1,
          declaredRoadmapRevision: "absent",
          contentHash: roadmapResult.contentHash,
          provenance: null,
        }),
      )
      .digest("hex");
    db.prepare(
      "insert into store_operations(operation_id, request_hash, result_json, committed_at) values (?, ?, ?, ?)",
    ).run("roadmap-op", roadmapReplayKey, JSON.stringify(roadmapResult), "2026-11-21T00:00:04.000Z");
    storeId = handle.storeId;
  } finally {
    handle.close();
  }
  const counters = await openStore(context, "write");
  try {
    counters.db.exec("update store_meta set revision = 7 where id = 1");
  } finally {
    counters.close();
  }
  return { context, storeId };
}

type StagedRows = Readonly<{
  authority: CollaborationAuthority;
  rows: Record<string, Array<Record<string, unknown>>>;
  foreignKeyViolations: unknown[];
}>;

async function stagedRows(location: CollaborationLocation): Promise<StagedRows> {
  return readCollaborationStage(location, ({ db, authority }) => {
    const rows: Record<string, Array<Record<string, unknown>>> = {};
    for (const table of [
      "milestones",
      "issues",
      "issue_counter",
      "occurrences",
      "issue_transitions",
      "provenance",
      "relations",
      "repository_binding",
    ]) {
      rows[table] = db.prepare(`select * from ${table}`).all() as Array<Record<string, unknown>>;
    }
    return { authority, rows, foreignKeyViolations: db.prepare("pragma foreign_key_check").all() };
  });
}

async function cutoverState(location: CollaborationLocation): Promise<{
  authority: CollaborationAuthority;
  publications: Array<Record<string, unknown>>;
  claims: unknown[];
  receipts: Array<Record<string, unknown>>;
}> {
  return readCollaborationStage(location, ({ db, authority }) => ({
    authority,
    publications: db.prepare("select manifest_id, phase from cutover_publications order by manifest_id").all() as Array<
      Record<string, unknown>
    >,
    claims: db
      .prepare(
        "select operation_id from collaboration_operations " +
          "where key_space = 'standalone' and operation_id = 'collaboration-cutover-claim'",
      )
      .all(),
    receipts: db
      .prepare(
        "select key_space, operation_id, request_hash, result_json, committed_at from collaboration_operations " +
          "where key_space = 'standalone' and operation_id <> 'collaboration-cutover-claim' order by operation_id",
      )
      .all() as Array<Record<string, unknown>>,
  }));
}

const LOCK_BASENAME = "collaboration-cutover.lock";

function lockPathOf(context: StoreContext): string {
  return join(context.harnessDir, LOCK_BASENAME);
}

async function refusalOf(work: () => Promise<unknown>): Promise<{ code?: string; message: string }> {
  try {
    await work();
    return { message: "no refusal" };
  } catch (error) {
    const typed = error as { code?: string; message?: string };
    return { ...(typed.code === undefined ? {} : { code: typed.code }), message: String(typed.message) };
  }
}

function ids(rows: Array<Record<string, unknown>>, column: string): string[] {
  return rows.map((row) => String(row[column])).sort();
}

function canonicalJson(value: unknown): string {
  if (value === null || typeof value !== "object") return JSON.stringify(value);
  if (Array.isArray(value)) return `[${value.map((entry) => canonicalJson(entry)).join(",")}]`;
  const record = value as Record<string, unknown>;
  const keys = Object.keys(record).filter((key) => record[key] !== undefined).sort();
  return `{${keys.map((key) => `${JSON.stringify(key)}:${canonicalJson(record[key])}`).join(",")}}`;
}

describe("collaboration cutover", () => {
  test("a combined source that carries no collaboration project identity is refused with its recovery", async () => {
    const repo = makeRepo("https://github.com/acme/cutover-incomplete.git");
    const context = contextAt(repo);
    const handle = await initializeStore(context);
    handle.close();
    const refusal = await refusalOf(() => planCollaborationCutover(context));
    expect(refusal.code).toBe("collaboration.cutover-required");
    expect(refusal.message).toContain("project identity");
  });

  test("stage copies exact keys, history, foreign keys and revisions without activating", async () => {
    const repo = makeRepo("https://github.com/acme/cutover-stage.git");
    const source = await seedSource(repo);
    const location = locationAt(repo);

    const manifest = await planCollaborationCutover(source.context);
    expect(manifest.blockers).toEqual([]);
    expect(manifest.source).toMatchObject({ storeId: source.storeId, epoch: 1, schemaVersion: MIGRATIONS.length, revision: 7 });
    expect(manifest.counts).toMatchObject({ issues: 2, occurrences: 2, relations: 2, provenance: 1, issue_counter: 1 });

    const receipt = await applyCollaborationCutover(source.context, manifest);
    expect(receipt).toMatchObject({ manifestId: manifest.manifestId, phase: "verified", replayed: false });
    expect(receipt.source).toEqual(manifest.source);
    expect(receipt.target).toMatchObject({ repoKey: "github.com/acme/cutover-stage", mode: "local", epoch: 1 });

    const staged = await stagedRows(location);
    expect(staged.authority).toMatchObject({ state: "staged", revision: 7 });
    expect(ids(staged.rows.issues!, "id")).toEqual(["I-000001", "I-000002"]);
    expect(staged.rows.issues!.find((row) => row.id === "I-000001")?.milestone_id).toBe("m-one");
    expect(staged.rows.issues!.find((row) => row.id === "I-000002")?.disposition).toBe("resolved");
    expect(staged.rows.issues!.every((row) => !("project_id" in row))).toBe(true);
    expect(staged.rows.issues!.every((row) => typeof row.issue_ref === "string" && row.issue_ref.startsWith("mstar:issue:"))).toBe(true);
    expect(staged.rows.issue_counter![0]?.next_value).toBe(3);
    expect(ids(staged.rows.milestones!, "milestone_id")).toEqual(["m-one"]);
    expect(staged.rows.milestones![0]).toMatchObject({ name: "Milestone One", ordinal: 0, effort_sessions: null });
    expect(ids(staged.rows.issue_transitions!, "to_disposition")).toEqual(["resolved"]);
    expect(staged.rows.repository_binding![0]).toMatchObject({ id: 1, remote_project: "acme/eng" });
    expect(staged.rows.relations).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ from_issue: "I-000001", relation: "related", to_issue: "I-000002", to_ref: null }),
        expect.objectContaining({ from_issue: "I-000001", relation: "blocks", to_issue: null, to_ref: "external:issue-9" }),
      ]),
    );
    expect(staged.foreignKeyViolations).toEqual([]);

    await expect(readCollaborationAuthority(source.context)).rejects.toMatchObject({ code: "collaboration.not-active" });
    const sourceHandle = await openStore(source.context, "read");
    try {
      const counted = sourceHandle.db.prepare("select count(*) as n from issues").get() as { n?: unknown };
      expect(counted.n).toBe(2);
    } finally {
      sourceHandle.close();
    }
  });

  test("a historical combined source converts its catalog project rows with every key intact", async () => {
    const repo = makeRepo("https://github.com/acme/cutover-catalog-projects.git");
    const source = await seedSource(repo);
    const location = locationAt(repo);
    const seeded = await openStore(source.context, "write");
    try {
      seeded.db.exec(`
drop table catalog_project_identity_legacy;
create table catalog_entities(
  kind text not null,
  id text not null,
  title text not null,
  description text,
  root_kind text not null,
  relative_path text not null,
  document_kind text,
  lifecycle text not null default 'active',
  revision integer not null default 1,
  registered_at text not null,
  updated_at text not null,
  source_hash text,
  primary key (kind, id)
);
insert into catalog_entities(kind, id, title, description, root_kind, relative_path, lifecycle, revision, registered_at, updated_at)
values ('project', 'p-one', 'Project One', null, 'projects', 'p-one/roadmap.md', 'active', 1, '2026-09-01T00:00:00.000Z', '2026-11-21T00:00:00.000Z');
insert into catalog_entities(kind, id, title, root_kind, relative_path, document_kind, lifecycle, revision, registered_at, updated_at)
values ('document', 'doc-one', 'Doc One', 'knowledge', 'notes/one.md', 'knowledge', 'active', 1, '2026-09-02T00:00:00.000Z', '2026-11-21T00:00:00.000Z');
`);
    } finally {
      seeded.close();
    }

    const manifest = await planCollaborationCutover(source.context);
    expect(manifest.source.revision).toBe(7);
    expect((await applyCollaborationCutover(source.context, manifest)).phase).toBe("verified");

    const staged = await stagedRows(location);
    expect(staged.rows.milestones).toEqual([
      expect.objectContaining({ milestone_id: "m-one", name: "Milestone One", ordinal: 0 }),
    ]);
    expect(staged.rows.repository_binding![0]).toMatchObject({ id: 1, provider: "linear", remote_project: "acme/eng" });
    expect(staged.rows.issues!.find((row) => row.id === "I-000001")?.milestone_id).toBe("m-one");
    expect(staged.foreignKeyViolations).toEqual([]);

    expect((await activateCollaborationCutover(source.context, manifest, cutoverOptions(source.context, manifest.source))).phase).toBe("active");
    const fenced = await openStore(source.context, "read");
    try {
      expect(fenced.db.prepare("pragma foreign_key_check").all()).toEqual([]);
      for (const dropped of ["projects", "project_milestones", "issues"]) {
        expect(() => fenced.db.prepare(`select count(*) as n from ${dropped}`).get()).toThrow();
      }
    } finally {
      fenced.close();
    }
    const active = await cutoverState(location);
    expect(active.authority.state).toBe("active");
    expect(active.publications.map((row) => row.phase)).toEqual(["active"]);
  });

  test("the fence drops only the collaboration tables and keeps the execution rows", async () => {
    const repo = makeRepo("https://github.com/acme/cutover-roadmap-source.git");
    const source = await seedSource(repo);
    const location = locationAt(repo);
    const seeded = await openStore(source.context, "write");
    try {
      seeded.db.exec(`
insert into project_roadmaps(project_id, content_markdown, content_hash, revision, updated_at)
values ('p-one', '# Roadmap', 'roadmap-hash', 1, '2026-11-21T00:00:00.000Z');
`);
    } finally {
      seeded.close();
    }

    const manifest = await planCollaborationCutover(source.context);
    expect(manifest.blockers).toEqual([]);
    expect((await applyCollaborationCutover(source.context, manifest)).phase).toBe("verified");
    const staged = await stagedRows(location);
    expect(staged.rows.milestones!.map((row) => row.milestone_id)).toEqual(["m-one"]);
    expect(staged.rows.repository_binding![0]?.remote_project).toBe("acme/eng");
    expect(staged.foreignKeyViolations).toEqual([]);

    expect((await activateCollaborationCutover(source.context, manifest, cutoverOptions(source.context, manifest.source))).phase).toBe("active");
    const fenced = await openStore(source.context, "read");
    try {
      const tables = (fenced.db.prepare("select name from sqlite_master where type = 'table'").all() as Array<{ name: string }>).map(
        (row) => row.name,
      );
      expect(tables).not.toContain("project_roadmaps");
      expect(tables).not.toContain("issues");
      expect(tables).not.toContain("projects");
      expect(tables).toContain("store_meta");
      expect(tables).toContain("execution_workflows");
    } finally {
      fenced.close();
    }
  });

  test("an open mirror run blocks the manifest and its apply", async () => {
    const repo = makeRepo("https://github.com/acme/cutover-pending.git");
    const source = await seedSource(repo);
    const seed = await openStore(source.context, "write");
    try {
      seed.db.exec(`
insert into sync_runs(binding_id, direction, run_id, holder_pid, holder_host, started_at, reason)
values ('p-one:linear', 'pull', 'run-9', 42, 'host-a', '2026-11-21T00:00:00.000Z', 'pending');
`);
    } finally {
      seed.close();
    }

    const manifest = await planCollaborationCutover(source.context);
    const subjects = manifest.blockers.map((blocker) => blocker.subject);
    expect(manifest.blockers.every((blocker) => blocker.code === "collaboration.cutover-not-quiescent")).toBe(true);
    expect(subjects.some((subject) => subject.includes("mirror run"))).toBe(true);

    await expect(applyCollaborationCutover(source.context, manifest)).rejects.toMatchObject({
      code: "collaboration.cutover-not-quiescent",
    });
    expect(existsSync(locationAt(repo).dbPath)).toBe(false);
  });

  test("a manifest whose counts name extra tables is refused by evidence, never mis-applied", async () => {
    const repo = makeRepo("https://github.com/acme/cutover-old-manifest.git");
    const source = await seedSource(repo);
    const plan = await planCollaborationCutover(source.context);
    const counts = { ...plan.counts, retired: 3 };
    const body = {
      version: plan.version,
      source: plan.source,
      repoKey: plan.repoKey,
      mode: plan.mode,
      counts,
      sourceDigest: plan.sourceDigest,
      blockers: plan.blockers.map((blocker) => ({ code: blocker.code, subject: blocker.subject })),
    };
    const manifestId = createHash("sha256").update(canonicalJson(body)).digest("hex").slice(0, 32);
    const stale = { ...plan, counts, manifestId };

    const refusal = await refusalOf(() => applyCollaborationCutover(source.context, stale));
    expect(refusal.code).toBe("collaboration.cutover-conflict");
    expect(refusal.message).toContain("Re-plan against the source's current state");
    expect(existsSync(locationAt(repo).dbPath)).toBe(false);
  });

  test("a repeated identical apply reuses the verified receipt and copies once", async () => {
    const repo = makeRepo("https://github.com/acme/cutover-repeat.git");
    const source = await seedSource(repo);
    const manifest = await planCollaborationCutover(source.context);

    const first = await applyCollaborationCutover(source.context, manifest);
    const second = await applyCollaborationCutover(source.context, manifest);
    expect(second).toEqual({ ...first, replayed: true });
    expect(second.verifiedAt).toBe(first.verifiedAt);

    const staged = await stagedRows(locationAt(repo));
    expect(staged.rows.issues).toHaveLength(2);
  });

  test("a source whose rows drifted without a counter advance cannot reuse its manifest", async () => {
    const repo = makeRepo("https://github.com/acme/cutover-drift.git");
    const source = await seedSource(repo);
    const manifest = await planCollaborationCutover(source.context);

    const drifted = await openStore(source.context, "write");
    try {
      drifted.db.exec(`
insert into issues(id, project_id, title, kind, severity, disposition, impact, acceptance, created_at, updated_at, identity_key)
values ('I-000003', 'p-one', 'Late finding', 'bug', 'low', 'open', 'late', 'stays fixed', '2026-11-21T00:00:00.000Z', '2026-11-21T00:00:00.000Z', 'identity-three');
insert into occurrences(issue_id, occurrence_key, source_kind, source_identity, root_cause_key, acceptance_key, location, observed_behavior, evidence_json, discovered_at, recorded_at)
values ('I-000003', 'occ-three', 'test', 'suite/three', 'root-three', 'accept-three', 'packages/engine', 'observed', '{}', '2026-11-21T00:00:00.000Z', '2026-11-21T00:00:00.000Z');
`);
    } finally {
      drifted.close();
    }

    await expect(applyCollaborationCutover(source.context, manifest)).rejects.toMatchObject({
      code: "collaboration.cutover-conflict",
    });
    expect(existsSync(locationAt(repo).dbPath)).toBe(false);
  });

  test("a crash after the claim keeps it resumable and the source unfenced", async () => {
    const repo = makeRepo("https://github.com/acme/cutover-claim.git");
    const source = await seedSource(repo);
    const manifest = await planCollaborationCutover(source.context);
    await applyCollaborationCutover(source.context, manifest);

    const blocker = join(source.context.harnessDir, "archived");
    writeFileSync(blocker, "not a directory");
    try {
      await expect(
        activateCollaborationCutover(source.context, manifest, cutoverOptions(source.context, manifest.source)),
      ).rejects.toMatchObject({ code: "collaboration.backup-incomplete" });
    } finally {
      rmSync(blocker, { force: true });
    }

    expect(await planCollaborationCutover(source.context)).toEqual(manifest);
    expect((await stagedRows(locationAt(repo))).authority.state).toBe("staged");

    const receipt = await activateCollaborationCutover(source.context, manifest, cutoverOptions(source.context, manifest.source));
    expect(receipt.phase).toBe("active");
    expect(receipt.replayed).toBe(false);
  });

  test("a fence that committed before publication is resumed by the same activation", async () => {
    const repo = makeRepo("https://github.com/acme/cutover-fence.git");
    const source = await seedSource(repo);
    const manifest = await planCollaborationCutover(source.context);
    await applyCollaborationCutover(source.context, manifest);

    const fenced = await fenceCollaborationCutoverSource(source.context, manifest, cutoverOptions(source.context, manifest.source));
    expect(fenced.phase).toBe("source-fenced");
    expect(fenced.fencedAt).toBeDefined();
    expect(fenced.activatedAt).toBeUndefined();

    await expect(planCollaborationCutover(source.context)).rejects.toMatchObject({
      code: "collaboration.cutover-conflict",
    });
    const sourceHandle = await openStore(source.context, "read");
    try {
      const fence = readCollaborationFence(sourceHandle.db);
      expect(fence).toMatchObject({ manifestId: manifest.manifestId, sourceStoreId: source.storeId, targetEpoch: 1 });
      expect(fence?.backupPath.endsWith(`collaboration-cutover-${manifest.manifestId}.db`)).toBe(true);
      expect(existsSync(fence!.backupPath)).toBe(true);
      expect(() => sourceHandle.db.prepare("select count(*) as n from issues").get()).toThrow();
      const schema = sourceHandle.db.prepare("select max(version) as v from schema_version").get() as { v?: unknown };
      expect(schema.v).toBe(MIGRATIONS.length);
      expect(() =>
        validateAppliedMigrations(readAppliedMigrations(sourceHandle.db, false), MIGRATIONS.slice(0, -1)),
      ).toThrow(/schema/);
    } finally {
      sourceHandle.close();
    }
    expect((await stagedRows(locationAt(repo))).authority.state).toBe("staged");

    const receipt = await activateCollaborationCutover(source.context, manifest, cutoverOptions(source.context, manifest.source));
    expect(receipt.phase).toBe("active");
    expect(receipt.fencedAt).toBe(fenced.fencedAt);
    expect(receipt.activatedAt).toBeDefined();

    const active = await readCollaborationAuthority(source.context);
    expect(active).toMatchObject({ state: "active", storeId: receipt.target.storeId, revision: 7 });
  });

  test("an exact activation replay returns the recorded receipt", async () => {
    const repo = makeRepo("https://github.com/acme/cutover-replay.git");
    const source = await seedSource(repo);
    const manifest = await planCollaborationCutover(source.context);
    await applyCollaborationCutover(source.context, manifest);
    const options = cutoverOptions(source.context, manifest.source);

    const first = await activateCollaborationCutover(source.context, manifest, options);
    const second = await activateCollaborationCutover(source.context, manifest, options);
    expect(second).toEqual({ ...first, replayed: true });
    expect(second.activatedAt).toBe(first.activatedAt);

    const sourceHandle = await openStore(source.context, "read");
    try {
      expect(readCollaborationFence(sourceHandle.db)?.fencedAt).toBe(first.fencedAt);
    } finally {
      sourceHandle.close();
    }
  });

  test("extraction leaves execution rows, tokens and the source epoch unchanged", async () => {
    const repo = makeRepo("https://github.com/acme/cutover-execution.git");
    const source = await seedSource(repo);
    const manifest = await planCollaborationCutover(source.context);
    await applyCollaborationCutover(source.context, manifest);

    const before = await openStore(source.context, "read");
    const authorityBefore = readStoreAuthority(before.db);
    const executionBefore = before.execution;
    const metaBefore = before.db.prepare("select * from store_meta").all();
    before.close();

    await activateCollaborationCutover(source.context, manifest, cutoverOptions(source.context, manifest.source));

    const after = await openStore(source.context, "read");
    try {
      expect(readStoreAuthority(after.db)).toEqual(authorityBefore);
      expect(after.execution).toEqual(executionBefore);
      expect(after.db.prepare("select * from store_meta").all()).toEqual(metaBefore);
    } finally {
      after.close();
    }
  });

  test("a competing clone refuses before either source is fenced", async () => {
    const repoA = makeRepo("https://github.com/acme/cutover-competing.git");
    const repoB = makeRepo("https://github.com/acme/cutover-competing.git");
    const sourceA = await seedSource(repoA);
    const sourceB = await seedSource(repoB);
    expect(sourceA.storeId).not.toBe(sourceB.storeId);

    const manifestA = await planCollaborationCutover(sourceA.context);
    const manifestB = await planCollaborationCutover(sourceB.context);
    expect(manifestA.source.storeId).not.toBe(manifestB.source.storeId);

    await applyCollaborationCutover(sourceA.context, manifestA);
    await expect(applyCollaborationCutover(sourceB.context, manifestB)).rejects.toMatchObject({
      code: "collaboration.cutover-conflict",
    });
    expect(await planCollaborationCutover(sourceA.context)).toEqual(manifestA);
    expect(await planCollaborationCutover(sourceB.context)).toEqual(manifestB);

    const receipt = await activateCollaborationCutover(sourceA.context, manifestA, cutoverOptions(sourceA.context, manifestA.source));
    expect(receipt.phase).toBe("active");
  });

  test("a foreign target cannot win by force", async () => {
    const repo = makeRepo("https://github.com/acme/cutover-forced.git");
    const foreign = makeRepo("https://github.com/other/cutover-forced.git");
    const source = await seedSource(repo);
    const manifest = await planCollaborationCutover(source.context);
    await applyCollaborationCutover(source.context, manifest);

    await seedSource(foreign);
    const foreignManifest = await planCollaborationCutover(contextAt(foreign));
    await applyCollaborationCutover(contextAt(foreign), foreignManifest);
    rmSync(locationAt(repo).dbPath, { force: true });
    writeFileSync(locationAt(repo).dbPath, Buffer.alloc(0));
    rmSync(locationAt(repo).dbPath, { force: true });
    execFileSync("cp", [locationAt(foreign).dbPath, locationAt(repo).dbPath]);

    await expect(
      activateCollaborationCutover(source.context, manifest, cutoverOptions(source.context, manifest.source)),
    ).rejects.toMatchObject({ code: "collaboration.stale-binding" });
    expect(await planCollaborationCutover(source.context)).toEqual(manifest);
  });

  test("a stale binding refuses a clone whose configured mode disagrees", async () => {
    const repo = makeRepo("https://github.com/acme/cutover-binding.git");
    const source = await seedSource(repo);
    const manifest = await planCollaborationCutover(source.context);
    await applyCollaborationCutover(source.context, manifest);
    await activateCollaborationCutover(source.context, manifest, cutoverOptions(source.context, manifest.source));

    const mirror = makeRepo("https://github.com/acme/cutover-binding.git", "mirror");
    await expect(readCollaborationAuthority(contextAt(mirror))).rejects.toMatchObject({
      code: "collaboration.stale-binding",
    });
    await expect(applyCollaborationCutover(contextAt(mirror), manifest)).rejects.toMatchObject({
      code: "collaboration.stale-binding",
    });
  });

  test("a replacement clone with no execution DB reads the same authority", async () => {
    const repo = makeRepo("https://github.com/acme/cutover-clone.git");
    const source = await seedSource(repo);
    const manifest = await planCollaborationCutover(source.context);
    await applyCollaborationCutover(source.context, manifest);
    const activated = await activateCollaborationCutover(source.context, manifest, cutoverOptions(source.context, manifest.source));

    const clone = makeRepo("https://github.com/acme/cutover-clone.git");
    const cloneContext = contextAt(clone);
    expect(existsSync(join(cloneContext.harnessDir, "store.db"))).toBe(false);

    const read = await readCollaborationAuthority(cloneContext);
    expect(read).toMatchObject({
      state: "active",
      storeId: activated.target.storeId,
      epoch: activated.target.epoch,
      revision: 7,
    });
    await expect(openStore(cloneContext, "read")).rejects.toMatchObject({ code: "store.not-initialized" });
  });

  test("a drifted activation claim is released so the source can be re-planned", async () => {
    const repo = makeRepo("https://github.com/acme/cutover-claim-drift.git");
    const source = await seedSource(repo);
    const location = locationAt(repo);
    const manifest = await planCollaborationCutover(source.context);
    await applyCollaborationCutover(source.context, manifest);

    const blocker = join(source.context.harnessDir, "archived");
    writeFileSync(blocker, "not a directory");
    try {
      await expect(activateCollaborationCutover(source.context, manifest, cutoverOptions(source.context, manifest.source))).rejects.toMatchObject({
        code: "collaboration.backup-incomplete",
      });
    } finally {
      rmSync(blocker, { force: true });
    }

    const drifted = await openStore(source.context, "write");
    try {
      drifted.db.exec(`
insert into issues(id, project_id, title, kind, severity, disposition, impact, acceptance, created_at, updated_at, identity_key)
values ('I-000003', 'p-one', 'Late finding', 'bug', 'low', 'open', 'late', 'stays fixed', '2026-11-21T00:00:00.000Z', '2026-11-21T00:00:00.000Z', 'identity-three');
insert into occurrences(issue_id, occurrence_key, source_kind, source_identity, root_cause_key, acceptance_key, location, observed_behavior, evidence_json, discovered_at, recorded_at)
values ('I-000003', 'occ-three', 'test', 'suite/three', 'root-three', 'accept-three', 'packages/engine', 'observed', '{}', '2026-11-21T00:00:00.000Z', '2026-11-21T00:00:00.000Z');
`);
    } finally {
      drifted.close();
    }

    await expect(activateCollaborationCutover(source.context, manifest, cutoverOptions(source.context, manifest.source))).rejects.toMatchObject({
      code: "collaboration.cutover-conflict",
    });
    expect((await cutoverState(location)).claims).toEqual([]);
    expect((await stagedRows(location)).authority.state).toBe("staged");
    expect(await planCollaborationCutover(source.context)).not.toEqual(manifest);

    const replanned = await planCollaborationCutover(source.context);
    await expect(applyCollaborationCutover(source.context, manifest)).rejects.toMatchObject({
      code: "collaboration.cutover-conflict",
    });
    expect((await applyCollaborationCutover(source.context, replanned)).phase).toBe("verified");
    expect((await activateCollaborationCutover(source.context, replanned, cutoverOptions(source.context, replanned.source))).phase).toBe("active");

    const state = await cutoverState(location);
    expect(state.publications).toEqual([{ manifest_id: replanned.manifestId, phase: "active" }]);
    expect(state.claims).toEqual([]);
  });

  test("the cutover attestation must name this exact root, source and stopped handles", async () => {
    const repo = makeRepo("https://github.com/acme/cutover-attestation.git");
    const source = await seedSource(repo);
    const location = locationAt(repo);
    const manifest = await planCollaborationCutover(source.context);
    await applyCollaborationCutover(source.context, manifest);

    const refusals = [
      cutoverOptions(source.context, manifest.source, { omitCutover: true }),
      cutoverOptions(source.context, manifest.source, { stopped: [], handles: [] }),
      cutoverOptions(source.context, manifest.source, { controlRoot: join(source.context.harnessDir, "elsewhere") }),
      cutoverOptions(source.context, manifest.source, { sourceStoreId: "another-store" }),
      cutoverOptions(source.context, manifest.source, { sourceEpoch: 9 }),
      cutoverOptions(source.context, manifest.source, { repoKey: "github.com/acme/other" }),
      cutoverOptions(source.context, manifest.source, { mode: "mirror" }),
      cutoverOptions(source.context, manifest.source, { build: "0.0.0-foreign" }),
      cutoverOptions(source.context, manifest.source, {
        stopped: ["session-elsewhere"],
        handles: [{ kind: "process", id: "mstar-cli" }],
      }),
      cutoverOptions(source.context, manifest.source, {
        stopped: [],
        handles: [{ kind: "session", id: "session-elsewhere" }],
      }),
      cutoverOptions(source.context, manifest.source, { stopped: [], handles: [{ kind: "process", id: "mstar-cli" }] }),
      cutoverOptions(source.context, manifest.source, { allHandlesStopped: "missing" }),
      cutoverOptions(source.context, manifest.source, { allHandlesStopped: false }),
    ];
    for (const options of refusals) {
      await expect(activateCollaborationCutover(source.context, manifest, options)).rejects.toMatchObject({
        code: "store.attestation-invalid",
      });
    }

    expect(await planCollaborationCutover(source.context)).toEqual(manifest);
    expect((await stagedRows(location)).authority.state).toBe("staged");
    expect((await cutoverState(location)).claims).toEqual([]);

    const quiet = makeRepo("https://github.com/acme/cutover-attestation-quiet.git");
    const quietSource = await seedSource(quiet);
    const quietDb = await openStore(quietSource.context, "write");
    try {
      quietDb.db.exec("delete from execution_sessions");
    } finally {
      quietDb.close();
    }
    const quietManifest = await planCollaborationCutover(quietSource.context);
    await applyCollaborationCutover(quietSource.context, quietManifest);
    await expect(
      activateCollaborationCutover(
        quietSource.context,
        quietManifest,
        cutoverOptions(quietSource.context, quietManifest.source, { stopped: [], handles: [] }),
      ),
    ).rejects.toMatchObject({ code: "store.attestation-invalid" });
    const quietReceipt = await activateCollaborationCutover(
      quietSource.context,
      quietManifest,
      cutoverOptions(quietSource.context, quietManifest.source, {
        stopped: [],
        handles: [{ kind: "process", id: "mstar-cli" }],
      }),
    );
    expect(quietReceipt.phase).toBe("active");

    expect(
      (await activateCollaborationCutover(source.context, manifest, cutoverOptions(source.context, manifest.source))).phase,
    ).toBe("active");
  });

  test("a recovery point that does not preserve the reviewed rows blocks the fence", async () => {
    const repo = makeRepo("https://github.com/acme/cutover-backup-rows.git");
    const source = await seedSource(repo);
    const location = locationAt(repo);
    const manifest = await planCollaborationCutover(source.context);
    await applyCollaborationCutover(source.context, manifest);
    const backupPath = join(
      source.context.harnessDir,
      "archived",
      "store-migration",
      "backups",
      `collaboration-cutover-${manifest.manifestId}.db`,
    );

    const drifted = await openStore(source.context, "write");
    try {
      drifted.db.exec(`
insert into issues(id, project_id, title, kind, severity, disposition, impact, acceptance, created_at, updated_at, identity_key)
values ('I-000009', 'p-one', 'Unannounced finding', 'bug', 'low', 'open', 'late', 'stays fixed', '2026-11-21T00:00:00.000Z', '2026-11-21T00:00:00.000Z', 'identity-nine');
insert into occurrences(issue_id, occurrence_key, source_kind, source_identity, root_cause_key, acceptance_key, location, observed_behavior, evidence_json, discovered_at, recorded_at)
values ('I-000009', 'occ-nine', 'test', 'suite/nine', 'root-nine', 'accept-nine', 'packages/engine', 'observed', '{}', '2026-11-21T00:00:00.000Z', '2026-11-21T00:00:00.000Z');
`);
    } finally {
      drifted.close();
    }
    mkdirSync(dirname(backupPath), { recursive: true });
    await backupStore(source.context, { out: backupPath });
    const restored = await openStore(source.context, "write");
    try {
      restored.db.exec(
        "delete from occurrences where issue_id = 'I-000009'; delete from issues where id = 'I-000009'",
      );
    } finally {
      restored.close();
    }

    const refusal = await activateCollaborationCutover(
      source.context,
      manifest,
      cutoverOptions(source.context, manifest.source),
    ).then(
      () => null,
      (error: unknown) => error as StoreError,
    );
    expect(refusal).toMatchObject({ code: "collaboration.backup-incomplete" });
    // see docs/specs/architecture/collaboration-authority.md — a bad image is replaced from the same unchanged reviewed attempt; a moved source is a separate risk that keeps the claim.
    expect(refusal?.details).toMatchObject({ cause: "reviewed-rows-mismatch" });
    const recovery = typeof refusal?.details?.recovery === "string" ? refusal.details.recovery : "";
    expect(recovery).toContain("Replace the retained image");
    expect(recovery).toContain("must stay unchanged");
    expect(recovery).toContain("preserve the retained claim");
    expect(recovery).toContain("do not plan, apply or activate");
    expect(recovery).not.toContain("Re-plan against");
    expect((await cutoverState(location)).claims).toHaveLength(1);
    expect(await planCollaborationCutover(source.context)).toEqual(manifest);
    expect((await stagedRows(location)).authority.state).toBe("staged");
  });

  test("a single disposable execution-row violation is cleaned in place and the same manifest activates", async () => {
    const repo = makeRepo("https://github.com/acme/cutover-execution-fk.git");
    const source = await seedSource(repo);
    const location = locationAt(repo);
    const manifest = await planCollaborationCutover(source.context);
    await applyCollaborationCutover(source.context, manifest);
    const backupPath = join(
      source.context.harnessDir,
      "archived",
      "store-migration",
      "backups",
      `collaboration-cutover-${manifest.manifestId}.db`,
    );

    // see packages/engine/src/kernel/store-db.ts - the store opener enforces foreign keys, so this raw fixture connection disables them.
    const raw = new DatabaseSync(join(source.context.harnessDir, "store.db"));
    try {
      raw.exec("pragma foreign_keys=OFF");
      raw.exec(
        "insert into execution_inputs(workflow_id, plan_id, revision, input_json, input_hash) " +
          "values ('orphan-workflow', 'orphan-plan', 1, '{}', 'orphan-hash')",
      );
    } finally {
      raw.close();
    }

    const first = await activateCollaborationCutover(
      source.context,
      manifest,
      cutoverOptions(source.context, manifest.source),
    ).then(
      () => null,
      (error: unknown) => error as StoreError,
    );
    expect(first).toMatchObject({ code: "collaboration.backup-incomplete", details: { cause: "store.activation-stale" } });
    const recovery = typeof first?.details?.recovery === "string" ? first.details.recovery : "";
    // see docs/migration-5.0.md — execution rows are outside the collaboration projection and digest,
    // so exactly that row is cleaned on the same source and the same reviewed manifest continues.
    expect(recovery).toContain("unverified snapshot was removed");
    expect(recovery).toContain("clean exactly the execution row this diagnostic names");
    expect(recovery).toContain("SAME manifest activate");
    expect(recovery).toContain("outside the collaboration projection and digest");
    expect(recovery).toContain("Never change a collaboration row");
    expect((await cutoverState(location)).claims).toHaveLength(1);
    expect(existsSync(backupPath)).toBe(false);
    const unfenced = await openStore(source.context, "read");
    try {
      expect(readCollaborationFence(unfenced.db)).toBeNull();
    } finally {
      unfenced.close();
    }
    expect((await stagedRows(location)).authority.state).toBe("staged");

    const cleaned = await openStore(source.context, "write");
    try {
      const deleted = cleaned.db
        .prepare("delete from execution_inputs where workflow_id = 'orphan-workflow' and plan_id = 'orphan-plan'")
        .run() as { changes?: number };
      expect(deleted.changes).toBe(1);
      expect(cleaned.db.prepare("pragma foreign_key_check").all()).toEqual([]);
    } finally {
      cleaned.close();
    }

    const receipt = await activateCollaborationCutover(
      source.context,
      manifest,
      cutoverOptions(source.context, manifest.source),
    );
    expect(receipt.phase).toBe("active");
    const fenced = await openStore(source.context, "read");
    try {
      expect(readCollaborationFence(fenced.db)).not.toBeNull();
    } finally {
      fenced.close();
    }
    expect((await cutoverState(location)).authority.state).toBe("active");
  });

  test("a fresh snapshot with corruption outside the single disposable case stops instead of cleaning", async () => {
    const repo = makeRepo("https://github.com/acme/cutover-fresh-corrupt.git");
    const source = await seedSource(repo);
    const location = locationAt(repo);
    const manifest = await planCollaborationCutover(source.context);
    await applyCollaborationCutover(source.context, manifest);
    const backupPath = join(
      source.context.harnessDir,
      "archived",
      "store-migration",
      "backups",
      `collaboration-cutover-${manifest.manifestId}.db`,
    );

    const raw = new DatabaseSync(join(source.context.harnessDir, "store.db"));
    try {
      raw.exec("pragma foreign_keys=OFF");
      raw.exec(
        "insert into execution_inputs(workflow_id, plan_id, revision, input_json, input_hash) " +
          "values ('orphan-one', 'plan-one', 1, '{}', 'hash-one'), ('orphan-two', 'plan-two', 1, '{}', 'hash-two')",
      );
    } finally {
      raw.close();
    }

    const first = await activateCollaborationCutover(
      source.context,
      manifest,
      cutoverOptions(source.context, manifest.source),
    ).then(
      () => null,
      (error: unknown) => error as StoreError,
    );
    expect(first).toMatchObject({ code: "collaboration.backup-incomplete", details: { cause: "store.activation-stale" } });
    const recovery = typeof first?.details?.recovery === "string" ? first.details.recovery : "";
    // see docs/migration-5.0.md — a fresh snapshot that fails outside the single disposable case means the source is corrupt.
    expect(recovery).toContain("unverified snapshot taken for this attempt was removed");
    expect(recovery).toContain("source itself fails consistency");
    expect(recovery).toContain("Do not take another snapshot, clean source rows, or build a new manifest");
    expect(recovery).not.toContain("clean exactly the execution row");
    expect((await cutoverState(location)).claims).toHaveLength(1);
    expect(existsSync(backupPath)).toBe(false);
    const unfenced = await openStore(source.context, "read");
    try {
      expect(readCollaborationFence(unfenced.db)).toBeNull();
    } finally {
      unfenced.close();
    }
    expect((await stagedRows(location)).authority.state).toBe("staged");
  });

  test("a disposable violation confined to a retained image never authorizes a source delete", async () => {
    const repo = makeRepo("https://github.com/acme/cutover-retained-execution-fk.git");
    const source = await seedSource(repo);
    const location = locationAt(repo);
    const manifest = await planCollaborationCutover(source.context);
    await applyCollaborationCutover(source.context, manifest);
    const backupPath = join(
      source.context.harnessDir,
      "archived",
      "store-migration",
      "backups",
      `collaboration-cutover-${manifest.manifestId}.db`,
    );
    mkdirSync(dirname(backupPath), { recursive: true });
    await backupStore(source.context, { out: backupPath });
    const image = new DatabaseSync(backupPath);
    try {
      image.exec("pragma foreign_keys=OFF");
      image.exec(
        "insert into execution_inputs(workflow_id, plan_id, revision, input_json, input_hash) " +
          "values ('image-only', 'image-plan', 1, '{}', 'image-hash')",
      );
    } finally {
      image.close();
    }

    const first = await activateCollaborationCutover(
      source.context,
      manifest,
      cutoverOptions(source.context, manifest.source),
    ).then(
      () => null,
      (error: unknown) => error as StoreError,
    );
    expect(first).toMatchObject({ code: "collaboration.backup-incomplete", details: { cause: "store.activation-stale" } });
    const recovery = typeof first?.details?.recovery === "string" ? first.details.recovery : "";
    // see docs/migration-5.0.md — a retained image may be the wrong copy; only a read-only source preflight may authorize a source delete.
    expect(recovery).toContain("Do not delete a source row from image evidence alone");
    expect(recovery).toContain("read-only preflight");
    expect(recovery).toContain("move the failed image aside only if it still exists");
    expect(recovery).toContain("(3) anything else - preserve the image, the retained claim");
    expect(recovery).toContain("SAME manifest activate");
    expect(recovery).not.toContain("source itself fails consistency");
    expect(existsSync(backupPath)).toBe(true);
    expect((await cutoverState(location)).claims).toHaveLength(1);
    const unfenced = await openStore(source.context, "read");
    try {
      expect(readCollaborationFence(unfenced.db)).toBeNull();
    } finally {
      unfenced.close();
    }
    expect((await stagedRows(location)).authority.state).toBe("staged");

    rmSync(backupPath, { force: true });
    const receipt = await activateCollaborationCutover(
      source.context,
      manifest,
      cutoverOptions(source.context, manifest.source),
    );
    expect(receipt.phase).toBe("active");
    expect((await cutoverState(location)).authority.state).toBe("active");
  });

  test("a retained image beside a source with multiple violations stops and preserves everything", async () => {
    const repo = makeRepo("https://github.com/acme/cutover-retained-source-corrupt.git");
    const source = await seedSource(repo);
    const location = locationAt(repo);
    const manifest = await planCollaborationCutover(source.context);
    await applyCollaborationCutover(source.context, manifest);
    const backupPath = join(
      source.context.harnessDir,
      "archived",
      "store-migration",
      "backups",
      `collaboration-cutover-${manifest.manifestId}.db`,
    );
    mkdirSync(dirname(backupPath), { recursive: true });
    await backupStore(source.context, { out: backupPath });
    const image = new DatabaseSync(backupPath);
    try {
      image.exec("pragma foreign_keys=OFF");
      image.exec(
        "insert into execution_inputs(workflow_id, plan_id, revision, input_json, input_hash) " +
          "values ('image-only', 'image-plan', 1, '{}', 'image-hash')",
      );
    } finally {
      image.close();
    }
    const raw = new DatabaseSync(join(source.context.harnessDir, "store.db"));
    try {
      raw.exec("pragma foreign_keys=OFF");
      raw.exec(
        "insert into execution_inputs(workflow_id, plan_id, revision, input_json, input_hash) " +
          "values ('source-one', 'source-plan-one', 1, '{}', 'source-hash-one'), " +
          "('source-two', 'source-plan-two', 1, '{}', 'source-hash-two')",
      );
    } finally {
      raw.close();
    }

    const first = await activateCollaborationCutover(
      source.context,
      manifest,
      cutoverOptions(source.context, manifest.source),
    ).then(
      () => null,
      (error: unknown) => error as StoreError,
    );
    expect(first).toMatchObject({ code: "collaboration.backup-incomplete", details: { cause: "store.activation-stale" } });
    const recovery = typeof first?.details?.recovery === "string" ? first.details.recovery : "";
    // see docs/migration-5.0.md — outcome (3) preserves the image, the claim and every artifact; nothing is moved or retried.
    expect(recovery).toContain("(3) anything else - preserve the image, the retained claim");
    expect(recovery).toContain(
      "do not move the image, retry the snapshot, clean source rows or build a new manifest while the claim exists",
    );
    expect(existsSync(backupPath)).toBe(true);
    expect((await cutoverState(location)).claims).toHaveLength(1);
    const unfenced = await openStore(source.context, "read");
    try {
      expect(readCollaborationFence(unfenced.db)).toBeNull();
    } finally {
      unfenced.close();
    }
    expect((await stagedRows(location)).authority.state).toBe("staged");
  });

  test("a retained image's own orphan never decides which source row is cleaned", async () => {
    const repo = makeRepo("https://github.com/acme/cutover-retained-distinct-source-row.git");
    const source = await seedSource(repo);
    const location = locationAt(repo);
    const manifest = await planCollaborationCutover(source.context);
    await applyCollaborationCutover(source.context, manifest);
    const backupPath = join(
      source.context.harnessDir,
      "archived",
      "store-migration",
      "backups",
      `collaboration-cutover-${manifest.manifestId}.db`,
    );
    mkdirSync(dirname(backupPath), { recursive: true });
    const imageOrphanRowid = 18;
    const sourceOrphanRowid = 19;
    await backupStore(source.context, { out: backupPath });
    const image = new DatabaseSync(backupPath);
    try {
      image.exec("pragma foreign_keys=OFF");
      image.exec(
        "insert into execution_inputs(rowid, workflow_id, plan_id, revision, input_json, input_hash) " +
          `values (${imageOrphanRowid}, 'image-only', 'image-plan', 1, '{}', 'image-hash')`,
      );
    } finally {
      image.close();
    }
    const raw = new DatabaseSync(join(source.context.harnessDir, "store.db"));
    try {
      raw.exec("pragma foreign_keys=OFF");
      raw.exec(
        "insert into execution_inputs(rowid, workflow_id, plan_id, revision, input_json, input_hash) " +
          `values (${sourceOrphanRowid}, 'source-only', 'source-plan', 1, '{}', 'source-hash')`,
      );
    } finally {
      raw.close();
    }

    const first = await activateCollaborationCutover(
      source.context,
      manifest,
      cutoverOptions(source.context, manifest.source),
    ).then(
      () => null,
      (error: unknown) => error as StoreError,
    );
    expect(first).toMatchObject({ code: "collaboration.backup-incomplete", details: { cause: "store.activation-stale" } });
    const recovery = typeof first?.details?.recovery === "string" ? first.details.recovery : "";
    // see docs/migration-5.0.md — the image only selects the branch; the source preflight names the row, and one source violation is outcome (2).
    expect(recovery).toContain("the image diagnostic only selects this recovery");
    expect(recovery).toContain("eligibility and the row's identity come from the read-only preflight");
    expect(recovery).toContain("(2) exactly one disposable execution violation - clean exactly the row the preflight names");
    expect(recovery).not.toContain("source itself fails consistency");
    expect(first?.message).toContain(`"rowid":${imageOrphanRowid}`);
    expect(first?.message).not.toContain(`"rowid":${sourceOrphanRowid}`);
    const sourceProbe = new DatabaseSync(join(source.context.harnessDir, "store.db"), { readOnly: true });
    let sourceRowid: number | null = null;
    try {
      const sourceViolations = sourceProbe.prepare("pragma foreign_key_check").all() as Array<{ rowid?: unknown }>;
      sourceRowid = typeof sourceViolations[0]?.rowid === "number" ? sourceViolations[0].rowid : null;
    } finally {
      sourceProbe.close();
    }
    expect(sourceRowid).toBe(sourceOrphanRowid);
    expect(sourceRowid).not.toBe(imageOrphanRowid);
    expect(existsSync(backupPath)).toBe(true);
    expect((await cutoverState(location)).claims).toHaveLength(1);
    const unfenced = await openStore(source.context, "read");
    try {
      expect(readCollaborationFence(unfenced.db)).toBeNull();
    } finally {
      unfenced.close();
    }
    expect((await stagedRows(location)).authority.state).toBe("staged");

    if (sourceRowid === null) throw new Error("the source preflight named no rowid");
    const cleaned = await openStore(source.context, "write");
    try {
      const deleted = cleaned.db.prepare("delete from execution_inputs where rowid = ?").run(sourceRowid) as {
        changes?: number;
      };
      expect(deleted.changes).toBe(1);
      expect(cleaned.db.prepare("pragma foreign_key_check").all()).toEqual([]);
    } finally {
      cleaned.close();
    }
    rmSync(backupPath, { force: true });
    const receipt = await activateCollaborationCutover(
      source.context,
      manifest,
      cutoverOptions(source.context, manifest.source),
    );
    expect(receipt.phase).toBe("active");
    expect((await cutoverState(location)).authority.state).toBe("active");
  });

  test("a collaboration-row violation is never authorized for cleanup", async () => {
    const repo = makeRepo("https://github.com/acme/cutover-backup-foreign-key.git");
    const source = await seedSource(repo);
    const location = locationAt(repo);
    const manifest = await planCollaborationCutover(source.context);
    await applyCollaborationCutover(source.context, manifest);
    const backupPath = join(
      source.context.harnessDir,
      "archived",
      "store-migration",
      "backups",
      `collaboration-cutover-${manifest.manifestId}.db`,
    );
    mkdirSync(dirname(backupPath), { recursive: true });
    await backupStore(source.context, { out: backupPath });
    const image = new DatabaseSync(backupPath);
    try {
      image.exec("pragma foreign_keys=OFF");
      image.exec(`
insert into issues(id, project_id, title, kind, severity, impact, acceptance, created_at, updated_at, identity_key, milestone_id)
values ('I-000010', 'p-one', 'Orphaned finding', 'bug', 'low', 'i', 'a', '2026-11-21T00:00:00.000Z', '2026-11-21T00:00:00.000Z', 'identity-orphan', 'missing-milestone');
insert into occurrences(issue_id, occurrence_key, source_kind, source_identity, root_cause_key, acceptance_key, location, observed_behavior, evidence_json, discovered_at, recorded_at)
values ('I-000010', 'occ-ten', 'test', 'suite/ten', 'root-ten', 'accept-ten', 'packages/engine', 'observed', '{}', '2026-11-21T00:00:00.000Z', '2026-11-21T00:00:00.000Z');
`);
    } finally {
      image.close();
    }

    const refusal = await activateCollaborationCutover(
      source.context,
      manifest,
      cutoverOptions(source.context, manifest.source),
    ).then(
      () => null,
      (error: unknown) => error as StoreError,
    );
    expect(refusal).toMatchObject({ code: "collaboration.backup-incomplete", details: { cause: "store.activation-stale" } });
    const recovery = typeof refusal?.details?.recovery === "string" ? refusal.details.recovery : "";
    // see docs/migration-5.0.md — only the image is replaced; collaboration corruption keeps the claim and never authorizes row cleanup.
    expect(recovery).toContain("fresh snapshot of the SAME unchanged reviewed source");
    expect(recovery).toContain("never authorizes cleaning source rows");
    expect(recovery).toContain("preserve the retained claim");
    expect(recovery).toContain("do not plan, apply or activate");
    expect(recovery).not.toContain("Clean exactly the execution row");
    expect((await cutoverState(location)).claims).toHaveLength(1);
    const sourceHandle = await openStore(source.context, "read");
    try {
      expect(readCollaborationFence(sourceHandle.db)).toBeNull();
    } finally {
      sourceHandle.close();
    }
    expect((await stagedRows(location)).authority.state).toBe("staged");
  });

  test("a damaged recovery point is replaced, never sent to the source cleanup", async () => {
    const repo = makeRepo("https://github.com/acme/cutover-backup-damaged.git");
    const source = await seedSource(repo);
    const location = locationAt(repo);
    const manifest = await planCollaborationCutover(source.context);
    await applyCollaborationCutover(source.context, manifest);
    const backupPath = join(
      source.context.harnessDir,
      "archived",
      "store-migration",
      "backups",
      `collaboration-cutover-${manifest.manifestId}.db`,
    );
    mkdirSync(dirname(backupPath), { recursive: true });
    writeFileSync(backupPath, "not a sqlite database");

    const refusal = await activateCollaborationCutover(
      source.context,
      manifest,
      cutoverOptions(source.context, manifest.source),
    ).then(
      () => null,
      (error: unknown) => error as StoreError,
    );
    expect(refusal).toMatchObject({ code: "collaboration.backup-incomplete" });
    const cause = typeof refusal?.details?.cause === "string" ? refusal.details.cause : "";
    expect(cause).not.toBe("");
    expect(cause).not.toBe("store.activation-stale");
    const recovery = typeof refusal?.details?.recovery === "string" ? refusal.details.recovery : "";
    // see docs/migration-5.0.md — an unreadable image is replaced from the same unchanged source; no cleanup path applies.
    expect(recovery).toContain("fresh snapshot of the SAME unchanged reviewed source");
    expect(recovery).toContain("does not conclude the source is corrupt");
    expect(recovery).not.toContain("cleanup");
    expect(recovery).not.toContain("isolated");
    expect((await cutoverState(location)).claims).toHaveLength(1);
    const sourceHandle = await openStore(source.context, "read");
    try {
      expect(readCollaborationFence(sourceHandle.db)).toBeNull();
    } finally {
      sourceHandle.close();
    }
    expect((await stagedRows(location)).authority.state).toBe("staged");
  });

  test("a fresh snapshot of a structurally invalid source stops instead of retrying", async () => {
    const repo = makeRepo("https://github.com/acme/cutover-fresh-unreadable.git");
    const source = await seedSource(repo);
    const location = locationAt(repo);
    const manifest = await planCollaborationCutover(source.context);
    await applyCollaborationCutover(source.context, manifest);
    const backupPath = join(
      source.context.harnessDir,
      "archived",
      "store-migration",
      "backups",
      `collaboration-cutover-${manifest.manifestId}.db`,
    );
    // see packages/engine/src/kernel/store-db.ts - the live open tolerates a missing base authority table while the snapshot inspection refuses it.
    const raw = new DatabaseSync(join(source.context.harnessDir, "store.db"));
    try {
      raw.exec("drop table dsh_scan_bounds");
    } finally {
      raw.close();
    }

    const refusal = await activateCollaborationCutover(
      source.context,
      manifest,
      cutoverOptions(source.context, manifest.source),
    ).then(
      () => null,
      (error: unknown) => error as StoreError,
    );
    expect(refusal).toMatchObject({ code: "collaboration.backup-incomplete", details: { cause: "store.activation-stale" } });
    const recovery = typeof refusal?.details?.recovery === "string" ? refusal.details.recovery : "";
    // see docs/migration-5.0.md — a schema/authority-table defect belongs to the source, so a retry cannot succeed.
    expect(recovery).toContain("source itself fails the schema or authority-table check");
    expect(recovery).toContain("a new snapshot of the same source cannot succeed");
    expect(recovery).toContain("Preserve the retained claim and every artifact and stop");
    expect(recovery).toContain("Do not rerun the activate, clean rows, or build a new manifest");
    expect(recovery).not.toContain("does not conclude the source is corrupt");
    expect(recovery).not.toContain("rerun the same activate so a fresh snapshot");
    expect(recovery).not.toContain("source itself fails consistency");
    expect(existsSync(backupPath)).toBe(false);
    expect((await cutoverState(location)).claims).toHaveLength(1);
    const unfenced = await openStore(source.context, "read");
    try {
      expect(readCollaborationFence(unfenced.db)).toBeNull();
    } finally {
      unfenced.close();
    }
    expect((await stagedRows(location)).authority.state).toBe("staged");
  });

  test("a retained image with a structural defect is replaced only from a valid source", async () => {
    const repo = makeRepo("https://github.com/acme/cutover-retained-structural.git");
    const source = await seedSource(repo);
    const location = locationAt(repo);
    const manifest = await planCollaborationCutover(source.context);
    await applyCollaborationCutover(source.context, manifest);
    const backupPath = join(
      source.context.harnessDir,
      "archived",
      "store-migration",
      "backups",
      `collaboration-cutover-${manifest.manifestId}.db`,
    );
    mkdirSync(dirname(backupPath), { recursive: true });
    await backupStore(source.context, { out: backupPath });
    const image = new DatabaseSync(backupPath);
    try {
      image.exec("drop table dsh_scan_bounds");
    } finally {
      image.close();
    }

    const refusal = await activateCollaborationCutover(
      source.context,
      manifest,
      cutoverOptions(source.context, manifest.source),
    ).then(
      () => null,
      (error: unknown) => error as StoreError,
    );
    expect(refusal).toMatchObject({ code: "collaboration.backup-incomplete", details: { cause: "store.activation-stale" } });
    const recovery = typeof refusal?.details?.recovery === "string" ? refusal.details.recovery : "";
    expect(recovery).toContain("does not carry this build's schema ledger or a required authority table");
    expect(recovery).toContain("replace the image only when the source is structurally valid");
    expect(recovery).toContain("The image alone does not prove the source corrupt");
    expect(recovery).not.toContain("source itself fails the schema or authority-table check");
    expect(existsSync(backupPath)).toBe(true);
    expect((await cutoverState(location)).claims).toHaveLength(1);
    const unfenced = await openStore(source.context, "read");
    try {
      expect(readCollaborationFence(unfenced.db)).toBeNull();
    } finally {
      unfenced.close();
    }
    expect((await stagedRows(location)).authority.state).toBe("staged");
  });

  test("an active target beside an unfenced source refuses to replay", async () => {
    const repo = makeRepo("https://github.com/acme/cutover-two-authorities.git");
    const source = await seedSource(repo);
    const manifest = await planCollaborationCutover(source.context);
    await applyCollaborationCutover(source.context, manifest);
    await activateCollaborationCutover(source.context, manifest, cutoverOptions(source.context, manifest.source));

    const fenced = await openStore(source.context, "read");
    const fence = readCollaborationFence(fenced.db);
    fenced.close();
    expect(fence).not.toBeNull();

    const sourcePath = join(source.context.harnessDir, "store.db");
    rmSync(`${sourcePath}-wal`, { force: true });
    rmSync(`${sourcePath}-shm`, { force: true });
    copyFileSync(fence!.backupPath, sourcePath);

    const restored = await openStore(source.context, "read");
    expect(readCollaborationFence(restored.db)).toBeNull();
    restored.close();
    await expect(activateCollaborationCutover(source.context, manifest, cutoverOptions(source.context, manifest.source))).rejects.toMatchObject({
      code: "collaboration.cutover-conflict",
    });
    await expect(applyCollaborationCutover(source.context, manifest)).rejects.toMatchObject({
      code: "collaboration.cutover-conflict",
    });
  });

  test("a replaced target is not published under another target's fence", async () => {
    const repo = makeRepo("https://github.com/acme/cutover-foreign-target.git");
    const source = await seedSource(repo);
    const location = locationAt(repo);
    const manifest = await planCollaborationCutover(source.context);
    await applyCollaborationCutover(source.context, manifest);
    expect((await fenceCollaborationCutoverSource(source.context, manifest, cutoverOptions(source.context, manifest.source))).phase).toBe(
      "source-fenced",
    );

    const target = new DatabaseSync(location.dbPath);
    try {
      target.exec("update collaboration_meta set store_id = 'foreign-store-id'");
      target.exec("update cutover_publications set target_store_id = 'foreign-store-id'");
    } finally {
      target.close();
    }

    await expect(activateCollaborationCutover(source.context, manifest, cutoverOptions(source.context, manifest.source))).rejects.toMatchObject({
      code: "collaboration.cutover-conflict",
    });
    const state = await cutoverState(location);
    expect(state.authority.state).toBe("staged");
    expect(state.publications).toEqual([{ manifest_id: manifest.manifestId, phase: "source-fenced" }]);
  });

  test("a stage cannot run while a source writer holds the fence slot", async () => {
    const repo = makeRepo("https://github.com/acme/cutover-stage-barrier.git");
    const source = await seedSource(repo);
    const manifest = await planCollaborationCutover(source.context);

    const holder = new DatabaseSync(join(source.context.harnessDir, "store.db"));
    try {
      holder.exec("begin immediate");
      await expect(applyCollaborationCutover(source.context, manifest)).rejects.toMatchObject({ code: "store.busy" });
    } finally {
      holder.exec("rollback");
      holder.close();
    }
    expect((await applyCollaborationCutover(source.context, manifest)).phase).toBe("verified");
  }, 20000);

  test("a competing restage cannot remove the publication a fence needs", async () => {
    const repo = makeRepo("https://github.com/acme/cutover-restage-fence.git");
    const source = await seedSource(repo);
    const location = locationAt(repo);
    const manifest = await planCollaborationCutover(source.context);
    await applyCollaborationCutover(source.context, manifest);

    const blocker = join(source.context.harnessDir, "archived");
    writeFileSync(blocker, "not a directory");
    try {
      await expect(
        activateCollaborationCutover(source.context, manifest, cutoverOptions(source.context, manifest.source)),
      ).rejects.toMatchObject({ code: "collaboration.backup-incomplete" });
    } finally {
      rmSync(blocker, { force: true });
    }
    const drifted = await openStore(source.context, "write");
    try {
      drifted.db.exec(`
insert into issues(id, project_id, title, kind, severity, disposition, impact, acceptance, created_at, updated_at, identity_key)
values ('I-000004', 'p-one', 'Racing finding', 'bug', 'low', 'open', 'race', 'stays fixed', '2026-11-21T00:00:00.000Z', '2026-11-21T00:00:00.000Z', 'identity-four');
insert into occurrences(issue_id, occurrence_key, source_kind, source_identity, root_cause_key, acceptance_key, location, observed_behavior, evidence_json, discovered_at, recorded_at)
values ('I-000004', 'occ-four', 'test', 'suite/four', 'root-four', 'accept-four', 'packages/engine', 'observed', '{}', '2026-11-21T00:00:00.000Z', '2026-11-21T00:00:00.000Z');
`);
    } finally {
      drifted.close();
    }
    const replanned = await planCollaborationCutover(source.context);

    await Promise.allSettled([
      activateCollaborationCutover(source.context, manifest, cutoverOptions(source.context, manifest.source)),
      applyCollaborationCutover(source.context, replanned),
      activateCollaborationCutover(source.context, replanned, cutoverOptions(source.context, replanned.source)),
    ]);

    const fencedSource = await openStore(source.context, "read");
    const fence = readCollaborationFence(fencedSource.db);
    fencedSource.close();
    const state = await cutoverState(location);
    if (fence !== null) {
      expect(state.publications.some((row) => row.manifest_id === fence.manifestId)).toBe(true);
    }
    if (state.authority.state === "active") {
      expect(fence).not.toBeNull();
      const published = state.publications.find((row) => row.phase === "active");
      expect(published?.manifest_id).toBe(fence?.manifestId);
    }
  }, 30000);

  test("legacy receipts move with the domain and replay exactly", async () => {
    const repo = makeRepo("https://github.com/acme/cutover-receipts.git");
    const source = await seedSource(repo);
    const location = locationAt(repo);
    const manifest = await planCollaborationCutover(source.context);
    expect(manifest.counts.store_operations).toBe(3);

    const sourceReceipt = async (operationId: string): Promise<Record<string, unknown> | undefined> => {
      const handle = await openStore(source.context, "read");
      try {
        return handle.db
          .prepare("select request_hash, result_json, committed_at from store_operations where operation_id = ?")
          .get(operationId) as Record<string, unknown> | undefined;
      } finally {
        handle.close();
      }
    };
    const roadmapSource = await sourceReceipt("roadmap-op");
    expect(roadmapSource).toBeDefined();
    expect(JSON.parse(String(roadmapSource?.result_json))).toMatchObject({
      projectId: "p-one",
      outcome: "committed",
      provenance: null,
    });

    await applyCollaborationCutover(source.context, manifest);
    const expectedIds = ["issue-op-legacy", "restore-attempt:customer-request", "roadmap-op"];
    const state = await cutoverState(location);
    expect(state.receipts.map((row) => row.operation_id).sort()).toEqual(expectedIds);

    const roadmap = state.receipts.find((row) => row.operation_id === "roadmap-op")!;
    expect(roadmap.request_hash).toBe(roadmapSource?.request_hash);
    expect(roadmap.result_json).toBe(roadmapSource?.result_json);
    expect(roadmap.committed_at).toBe(roadmapSource?.committed_at);
    const replayKey = createHash("sha256")
      .update(
        JSON.stringify({
          domain: "roadmap-content-authority",
          projectId: "p-one",
          declaredProjectRevision: 1,
          declaredRoadmapRevision: "absent",
          contentHash: createHash("sha256").update(ROADMAP_CONTENT).digest("hex"),
          provenance: null,
        }),
      )
      .digest("hex");
    expect(roadmap.request_hash).toBe(replayKey);
    const differentKey = createHash("sha256")
      .update(
        JSON.stringify({
          domain: "roadmap-content-authority",
          projectId: "p-one",
          declaredProjectRevision: 1,
          declaredRoadmapRevision: "absent",
          contentHash: createHash("sha256").update(`${ROADMAP_CONTENT}x`).digest("hex"),
          provenance: null,
        }),
      )
      .digest("hex");
    expect(differentKey === roadmap.request_hash).toBe(false);

    for (const operationId of ["restore-attempt:abc", "upgrade-op", "upgrade-op-old"]) {
      expect(state.receipts.some((row) => row.operation_id === operationId)).toBe(false);
    }

    expect((await applyCollaborationCutover(source.context, manifest)).replayed).toBe(true);
    expect((await cutoverState(location)).receipts.map((row) => row.operation_id).sort()).toEqual(expectedIds);
    await activateCollaborationCutover(source.context, manifest, cutoverOptions(source.context, manifest.source));
    expect((await cutoverState(location)).receipts.map((row) => row.operation_id).sort()).toEqual(expectedIds);
  });

  test("two concurrent activations leave exactly one fence and one active authority", async () => {
    const repo = makeRepo("https://github.com/acme/cutover-concurrent-activation.git");
    const source = await seedSource(repo);
    const location = locationAt(repo);
    const manifest = await planCollaborationCutover(source.context);
    await applyCollaborationCutover(source.context, manifest);

    const results = await Promise.allSettled([
      activateCollaborationCutover(source.context, manifest, cutoverOptions(source.context, manifest.source)),
      activateCollaborationCutover(source.context, manifest, cutoverOptions(source.context, manifest.source)),
    ]);
    expect(results.filter((result) => result.status === "fulfilled").length).toBeGreaterThanOrEqual(1);
    for (const result of results) {
      if (result.status === "rejected") {
        expect(["collaboration.cutover-conflict", "collaboration.cutover-not-quiescent", "store.busy"]).toContain(
          result.reason?.code,
        );
      }
    }

    expect((await readCollaborationAuthority(source.context)).state).toBe("active");
    const state = await cutoverState(location);
    expect(state.publications).toEqual([{ manifest_id: manifest.manifestId, phase: "active" }]);
    expect(state.claims).toEqual([]);
    const fenced = await openStore(source.context, "read");
    try {
      expect(readCollaborationFence(fenced.db)?.manifestId).toBe(manifest.manifestId);
    } finally {
      fenced.close();
    }
  }, 20000);

  test("concurrent identical applies copy the rows once", async () => {
    const repo = makeRepo("https://github.com/acme/cutover-concurrent-apply.git");
    const source = await seedSource(repo);
    const manifest = await planCollaborationCutover(source.context);

    const results = await Promise.allSettled([
      applyCollaborationCutover(source.context, manifest),
      applyCollaborationCutover(source.context, manifest),
    ]);
    expect(results.some((result) => result.status === "fulfilled")).toBe(true);
    for (const result of results) {
      if (result.status === "rejected") {
        expect(["collaboration.cutover-conflict", "store.busy"]).toContain(result.reason?.code);
      }
    }
    const staged = await stagedRows(locationAt(repo));
    expect(staged.rows.issues).toHaveLength(2);
    expect(staged.authority.state).toBe("staged");
  }, 20000);

  test("the cutover holds one local lock for its whole critical section", async () => {
    const repo = makeRepo("https://github.com/acme/cutover-lock.git");
    const source = await seedSource(repo);
    const lockPath = lockPathOf(source.context);
    const manifest = await planCollaborationCutover(source.context);
    expect(existsSync(lockPath)).toBe(false);
    await applyCollaborationCutover(source.context, manifest);
    expect(existsSync(lockPath)).toBe(false);

    writeFileSync(
      lockPath,
      `${JSON.stringify({ pid: process.pid, host: hostname(), startedAt: "2026-11-21T00:00:00.000Z", token: "held" })}\n`,
    );
    try {
      for (const entry of [
        () => planCollaborationCutover(source.context),
        () => applyCollaborationCutover(source.context, manifest),
        () => activateCollaborationCutover(source.context, manifest, cutoverOptions(source.context, manifest.source)),
      ]) {
        const refusal = await refusalOf(entry);
        expect(refusal.code).toBe("collaboration.cutover-conflict");
        expect(refusal.message).toContain("Another collaboration cutover is running on this host");
      }
    } finally {
      rmSync(lockPath, { force: true });
    }

    expect((await activateCollaborationCutover(source.context, manifest, cutoverOptions(source.context, manifest.source))).phase).toBe("active");
    expect(existsSync(lockPath)).toBe(false);
    expect((await applyCollaborationCutover(source.context, manifest)).phase).toBe("active");
    expect(existsSync(lockPath)).toBe(false);
  });

  test("a stale lock from a dead local process is recovered", async () => {
    const repo = makeRepo("https://github.com/acme/cutover-lock-stale.git");
    const source = await seedSource(repo);
    const lockPath = lockPathOf(source.context);
    const child = spawn(process.execPath, ["-e", "process.exit(0)"]);
    const deadPid = child.pid;
    await new Promise<void>((settle) => child.on("exit", () => settle()));
    expect(typeof deadPid).toBe("number");

    writeFileSync(
      lockPath,
      `${JSON.stringify({ pid: deadPid, host: hostname(), startedAt: "2026-11-21T00:00:00.000Z", token: "dead" })}\n`,
    );
    const manifest = await planCollaborationCutover(source.context);
    expect(manifest.counts.issues).toBe(2);
    expect(existsSync(lockPath)).toBe(false);
  });

  test("a stale recovery is serialized by its recovery slot", async () => {
    const repo = makeRepo("https://github.com/acme/cutover-lock-recovery-slot.git");
    const source = await seedSource(repo);
    const lockPath = lockPathOf(source.context);
    const recoveryPath = `${lockPath}.recover`;
    writeFileSync(
      lockPath,
      `${JSON.stringify({ pid: 999999, host: hostname(), startedAt: "2026-11-21T00:00:00.000Z", token: "dead" })}\n`,
    );

    writeFileSync(
      recoveryPath,
      `${JSON.stringify({ pid: process.pid, host: hostname(), startedAt: "2026-11-21T00:00:00.000Z", token: `rec-${process.pid}-overing` })}\n`,
    );
    try {
      const busy = await refusalOf(() => planCollaborationCutover(source.context));
      expect(busy.code).toBe("collaboration.cutover-conflict");
      expect(busy.message).toContain("recovering the stale collaboration cutover lock");
      expect(readFileSync(lockPath, "utf8")).toContain('"token":"dead"');
    } finally {
      rmSync(recoveryPath, { force: true });
    }

    expect((await planCollaborationCutover(source.context)).counts.issues).toBe(2);
    expect(existsSync(lockPath)).toBe(false);
    expect(existsSync(recoveryPath)).toBe(false);
  });

  test("competing stale-lock recoveries never admit two owners", async () => {
    const repo = makeRepo("https://github.com/acme/cutover-lock-race.git");
    const source = await seedSource(repo);
    const lockPath = lockPathOf(source.context);
    const script = join(ROOT, `child-hold-${sequence++}.ts`);
    writeFileSync(
      script,
      [
        `import { withCollaborationCutoverLock } from ${JSON.stringify(join(import.meta.dir, "collaboration-cutover.ts"))};`,
        "const [harnessDir, checkoutRoot, holdMs] = process.argv.slice(2);",
        "const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));",
        "try {",
        "  await withCollaborationCutoverLock({ harnessDir, checkoutRoot }, async () => {",
        '    console.log("enter " + Date.now());',
        "    await sleep(Number(holdMs));",
        '    console.log("exit " + Date.now());',
        "  });",
        "} catch (error) {",
        '  console.log("code:" + String((error as { code?: string }).code));',
        "}",
        "",
      ].join("\n"),
    );

    const dead = spawn(process.execPath, ["-e", "process.exit(0)"]);
    const deadPid = dead.pid!;
    await new Promise<void>((settle) => dead.on("exit", () => settle()));
    writeFileSync(
      lockPath,
      `${JSON.stringify({ pid: deadPid, host: hostname(), startedAt: "2026-11-21T00:00:00.000Z", token: "dead" })}\n`,
    );

    const env = { ...process.env, HOME: resolvedHome };
    const children = [0, 1, 2].map(() =>
      spawn(process.execPath, [script, source.context.harnessDir, source.context.checkoutRoot!, "700"], {
        env,
        stdio: ["ignore", "pipe", "ignore"],
      }),
    );
    const outputs = await Promise.all(
      children.map(async (child) => {
        let output = "";
        child.stdout.on("data", (chunk) => {
          output += String(chunk);
        });
        await new Promise<void>((settle) => child.on("exit", () => settle()));
        return output;
      }),
    );

    const intervals = outputs.flatMap((output): Array<readonly [number, number]> => {
      const enter = /enter (\d+)/.exec(output);
      const exit = /exit (\d+)/.exec(output);
      return enter !== null && exit !== null ? [[Number(enter[1]), Number(exit[1])] as const] : [];
    });
    expect(intervals.length).toBeGreaterThanOrEqual(1);
    for (let first = 0; first < intervals.length; first++) {
      for (let second = first + 1; second < intervals.length; second++) {
        const a = intervals[first]!;
        const b = intervals[second]!;
        expect(a[1] < b[0] || b[1] < a[0]).toBe(true);
      }
    }
    for (const output of outputs) {
      if (!output.includes("enter ")) expect(output).toContain("code:collaboration.cutover-conflict");
    }
    expect(existsSync(lockPath)).toBe(false);
    expect(existsSync(`${lockPath}.recover`)).toBe(false);
  }, 30000);

  test("a foreign-host or unreadable lock refuses with its recovery", async () => {
    const repo = makeRepo("https://github.com/acme/cutover-lock-foreign.git");
    const source = await seedSource(repo);
    const lockPath = lockPathOf(source.context);

    writeFileSync(
      lockPath,
      `${JSON.stringify({ pid: 1, host: "another-host", startedAt: "2026-11-21T00:00:00.000Z", token: "foreign" })}\n`,
    );
    const foreign = await refusalOf(() => planCollaborationCutover(source.context));
    expect(foreign.code).toBe("collaboration.cutover-conflict");
    expect(foreign.message).toContain("another-host");
    expect(foreign.message).toContain("remove the lock file only then");

    writeFileSync(lockPath, "not a lock document\n");
    const malformed = await refusalOf(() => planCollaborationCutover(source.context));
    expect(malformed.code).toBe("collaboration.cutover-conflict");
    expect(malformed.message).toContain("unreadable or malformed");
    expect(malformed.message).toContain("remove that file");

    rmSync(lockPath, { force: true });
    expect((await planCollaborationCutover(source.context)).counts.issues).toBe(2);
  });

  test("a cutover lock held by another process refuses this process", async () => {
    const repo = makeRepo("https://github.com/acme/cutover-lock-cross.git");
    const source = await seedSource(repo);
    const lockPath = lockPathOf(source.context);
    const script = join(ROOT, `child-plan-${sequence++}.ts`);
    writeFileSync(
      script,
      [
        `import { planCollaborationCutover } from ${JSON.stringify(join(import.meta.dir, "collaboration-cutover.ts"))};`,
        "const [harnessDir, checkoutRoot] = process.argv.slice(2);",
        "try {",
        "  const manifest = await planCollaborationCutover({ harnessDir, checkoutRoot });",
        '  console.log("ok:" + manifest.manifestId);',
        "} catch (error) {",
        '  console.log("code:" + String((error as { code?: string }).code));',
        "}",
        "",
      ].join("\n"),
    );
    const child = (): { stdout: string } =>
      spawnSync(process.execPath, [script, source.context.harnessDir, source.context.checkoutRoot!], {
        env: { ...process.env, HOME: resolvedHome },
        encoding: "utf8",
      }) as { stdout: string };

    writeFileSync(
      lockPath,
      `${JSON.stringify({ pid: process.pid, host: hostname(), startedAt: "2026-11-21T00:00:00.000Z", token: "parent" })}\n`,
    );
    try {
      expect(child().stdout).toContain("code:collaboration.cutover-conflict");
    } finally {
      rmSync(lockPath, { force: true });
    }
    expect(child().stdout).toContain("ok:");
  }, 20000);

  test("an unproven legacy receipt refuses the cutover instead of being guessed", async () => {
    const repo = makeRepo("https://github.com/acme/cutover-receipts-unproven.git");
    const source = await seedSource(repo);
    const manifest = await planCollaborationCutover(source.context);

    const injected = await openStore(source.context, "write");
    try {
      injected.db.exec(`
insert into store_operations(operation_id, request_hash, result_json, committed_at)
values ('mystery-op', 'mystery-hash', '{"note":"hand written"}', '2026-11-21T00:00:04.000Z');
insert into store_operations(operation_id, request_hash, result_json, committed_at)
values ('malformed-op', 'malformed-hash', 'not-json', '2026-11-21T00:00:05.000Z');
insert into store_operations(operation_id, request_hash, result_json, committed_at)
values ('incomplete-op', 'incomplete-hash', '{"verdict":"upgraded","importedIds":[]}', '2026-11-21T00:00:06.000Z');
`);
    } finally {
      injected.close();
    }

    const refused = await refusalOf(() => planCollaborationCutover(source.context));
    expect(refused.code).toBe("collaboration.cutover-conflict");
    expect(refused.message).toContain("cannot be proven collaboration- or execution-owned");
    expect(existsSync(locationAt(repo).dbPath)).toBe(false);
    await expect(applyCollaborationCutover(source.context, manifest)).rejects.toMatchObject({
      code: "collaboration.cutover-conflict",
    });

    const cleaned = await openStore(source.context, "write");
    try {
      cleaned.db.exec("delete from store_operations where operation_id in ('mystery-op','malformed-op','incomplete-op')");
    } finally {
      cleaned.close();
    }
    const replanned = await planCollaborationCutover(source.context);
    expect(replanned.counts.store_operations).toBe(3);
    expect(replanned.manifestId).toBe(manifest.manifestId);
  });

  test("a pre-importedIds execution upgrade receipt is owned rather than blocking the cutover", async () => {
    const repo = makeRepo("https://github.com/acme/cutover-receipts-historical-import.git");
    const source = await seedSource(repo);
    const location = locationAt(repo);
    const legacyId = "postmerge-pr405-schema9-upgrade-20261007";

    const injected = await openStore(source.context, "write");
    try {
      injected.db
        .prepare("insert into store_operations(operation_id, request_hash, result_json, committed_at) values (?, ?, ?, ?)")
        .run(
          legacyId,
          "historical-request-hash",
          JSON.stringify({
            verdict: "upgraded",
            imported: 0,
            skipped: [],
            dispositions: [],
            sourceDigest: "4f53cda18c2baa0c0354bb5f9a3ecbe5ed12ab4d8e11ba873c2f11161202b945",
          }),
          "2026-10-07T00:00:00.000Z",
        );
    } finally {
      injected.close();
    }

    const manifest = await planCollaborationCutover(source.context);
    expect(manifest.blockers).toEqual([]);
    expect(manifest.counts.store_operations).toBe(3);

    await applyCollaborationCutover(source.context, manifest);
    expect(
      (await activateCollaborationCutover(source.context, manifest, cutoverOptions(source.context, manifest.source))).phase,
    ).toBe("active");

    const staged = await cutoverState(location);
    expect(staged.receipts.map((row) => row.operation_id)).not.toContain(legacyId);
    expect(staged.receipts.map((row) => row.operation_id)).toContain("issue-op-legacy");
    expect(staged.authority.state).toBe("active");
  });

  test("the fence preserves history and execution rows while the collaboration tables leave", async () => {
    const repo = makeRepo("https://github.com/acme/cutover-schema19.git");
    const source = await seedSource(repo);
    const location = locationAt(repo);
    const manifest = await planCollaborationCutover(source.context);
    expect(manifest.source).toMatchObject({ storeId: source.storeId, epoch: 1, schemaVersion: MIGRATIONS.length, revision: 7 });

    const before = await openStore(source.context, "read");
    const executionBefore = before.execution;
    const storeAuthorityBefore = readStoreAuthority(before.db);
    const historyBefore = before.db
      .prepare("select id, disposition, revision from issues order by id")
      .all() as Array<{ id: string; disposition: string; revision: number }>;
    before.close();

    expect((await applyCollaborationCutover(source.context, manifest)).phase).toBe("verified");
    const receipt = await activateCollaborationCutover(
      source.context,
      manifest,
      cutoverOptions(source.context, manifest.source),
    );
    expect(receipt.phase).toBe("active");
    expect(receipt.source.schemaVersion).toBe(MIGRATIONS.length);

    const after = await openStore(source.context, "read");
    try {
      expect(readCollaborationFence(after.db)).toMatchObject({
        manifestId: manifest.manifestId,
        sourceSchemaVersion: MIGRATIONS.length,
        sourceRevision: 7,
      });
      expect(after.db.prepare("pragma foreign_key_check").all()).toEqual([]);
      expect(readStoreAuthority(after.db)).toEqual(storeAuthorityBefore);
      expect(after.execution).toEqual(executionBefore);
      for (const dropped of ["projects", "issues", "project_milestones", "project_bindings"]) {
        expect(() => after.db.prepare(`select count(*) as n from ${dropped}`).get()).toThrow();
      }
    } finally {
      after.close();
    }

    const staged = await stagedRows(location);
    expect(staged.authority).toMatchObject({ state: "active", revision: 7 });
    expect(staged.rows.issues!.map((row) => ({ id: row.id, disposition: row.disposition, revision: row.revision }))).toEqual(
      historyBefore,
    );
    expect(staged.rows.issue_transitions).toHaveLength(1);
    expect(staged.rows.repository_binding![0]?.remote_project).toBe("acme/eng");
    expect((await cutoverState(location)).receipts.map((row) => row.operation_id)).toEqual([
      "issue-op-legacy",
      "restore-attempt:customer-request",
      "roadmap-op",
    ]);
  });

  test("a fence commit failure is reported as unconfirmed, never as unchanged", async () => {
    const repo = makeRepo("https://github.com/acme/cutover-commit-unconfirmed.git");
    const source = await seedSource(repo);
    const location = locationAt(repo);
    const manifest = await planCollaborationCutover(source.context);
    await applyCollaborationCutover(source.context, manifest);

    const blocker = new DatabaseSync(join(source.context.harnessDir, "store.db"));
    try {
      blocker.exec(
        "create table issue_notes(id integer primary key, issue_id text not null references issues(id) deferrable initially deferred);" +
          "insert into issue_notes(issue_id) values ('I-000001')",
      );
    } finally {
      blocker.close();
    }

    const failure = await refusalOf(() =>
      activateCollaborationCutover(source.context, manifest, cutoverOptions(source.context, manifest.source)),
    );
    expect(failure.code).toBe("collaboration.cutover-unconfirmed");
    expect(failure.message).toContain("UNCONFIRMED");
    expect(failure.message).toContain("do not treat the combined source as unchanged");
    expect(failure.message).toContain("Inspect the persisted fence record");
    expect(failure.message).toContain("FOREIGN KEY constraint failed");
    expect(failure.message).not.toContain("is still at its pre-cutover schema with no fence record");
    expect(failure.message).not.toContain("nothing was fenced and no target publication was made");
    expect((await cutoverState(location)).authority.state).toBe("staged");
  });

  test("a failed fence rolls the source back and publishes nothing", async () => {
    const repo = makeRepo("https://github.com/acme/cutover-schema19-rollback.git");
    const source = await seedSource(repo);
    const location = locationAt(repo);
    const manifest = await planCollaborationCutover(source.context);
    await applyCollaborationCutover(source.context, manifest);

    const before = await openStore(source.context, "read");
    const issuesBefore = before.db.prepare("select id, disposition from issues order by id").all() as Array<{
      id: string;
      disposition: string;
    }>;
    before.close();

    const blocker = new DatabaseSync(join(source.context.harnessDir, "store.db"));
    try {
      blocker.exec(
        "create table issue_notes(id integer primary key, issue_id text not null references issues(id));" +
          "insert into issue_notes(issue_id) values ('I-000001')",
      );
    } finally {
      blocker.close();
    }

    await expect(
      activateCollaborationCutover(source.context, manifest, cutoverOptions(source.context, manifest.source)),
    ).rejects.toMatchObject({ code: "store.corrupt" });

    const restored = await openStore(source.context, "read");
    try {
      expect(readCollaborationFence(restored.db)).toBeNull();
      expect(restored.db.prepare("select id, disposition from issues order by id").all()).toEqual(issuesBefore);
    } finally {
      restored.close();
    }
    const staged = await cutoverState(location);
    expect(staged.authority.state).toBe("staged");
    expect(staged.publications).toEqual([{ manifest_id: manifest.manifestId, phase: "verified" }]);

    const unblocked = new DatabaseSync(join(source.context.harnessDir, "store.db"));
    try {
      unblocked.exec("drop table issue_notes");
    } finally {
      unblocked.close();
    }
    expect(
      (await activateCollaborationCutover(source.context, manifest, cutoverOptions(source.context, manifest.source))).phase,
    ).toBe("active");
  });
});
