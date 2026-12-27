import { execFileSync } from "node:child_process";
import * as nodeFs from "node:fs";
import {
  appendFileSync,
  chmodSync,
  copyFileSync,
  existsSync,
  fstatSync,
  linkSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  realpathSync,
  renameSync,
  rmSync,
  statSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import * as nodeOs from "node:os";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { DatabaseSync, type SQLInputValue } from "node:sqlite";
import { afterAll, beforeAll, describe, expect, spyOn, test } from "bun:test";
import {
  collaborationLocationOfRepoKey,
  resolveCollaborationLocation,
  type CollaborationLocation,
  type CollaborationMode,
} from "./collaboration-identity.js";
import {
  COLLABORATION_MIGRATIONS,
  initializeCollaborationStore,
  openCollaborationStore,
  probeCollaborationAuthority,
  readCollaborationAuthority,
  readCollaborationBinding,
  upgradeCollaborationStore,
  withCollaborationWrite,
  writeCollaborationBinding,
  type CollaborationStamp,
  type CollaborationStoreHandle,
} from "./collaboration-store.js";

const SELECTOR_REF = "refs/heads/mstar-collaboration-authority";
const LANE_CURRENT_VERSION = COLLABORATION_MIGRATIONS[COLLABORATION_MIGRATIONS.length - 1]!.version;
const LANE_LEDGER_VERSIONS = COLLABORATION_MIGRATIONS.map(({ version }) => version);
const LANE_LEDGER_ROWS = COLLABORATION_MIGRATIONS.map(({ version, name }) => ({ version, name }));
import { openRemoteReadView, remoteMilestones } from "../domains/collaboration/collaboration-remote-read.js";
import { MIGRATIONS, SCHEMA_VERSION_TABLE_SQL, initializeStore, migrationChecksum, openStore, storeDbPath, type StoreContext } from "./store-db.js";

import {
  abandonCompositeReservation,
  remoteCompositeEntryOperationId,
  remoteCompositeOperationId,
  reserveCompositeIntent,
  runCollaborationComposite,
  setCompositeAbandonAfterSettlementForTest,
  setCompositeAbandonBeforeSettlementForTest,
  setCompositeDeclineGapForTest,
  type CollaborationEffectReceipt,
  type CompositeIntent,
} from "../application/collaboration-operations.js";
import {
  bindExecutionSession,
  createExecutionWorkflow,
  readExecutionPlan,
  readExecutionState,
  withExecutionTransaction,
  type ExecutionCaller,
  type ExecutionSessionRef,
  type ExecutionToken,
  type ExecutionTransaction,
} from "../domains/workflow/execution-store.js";
import { deriveResidualEntries, residualAddExecutionPlan, residualCloseExecutionPlan } from "../application/execution-coordination.js";
import { commitExecutionRegistration } from "../domains/workflow/execution-registration.js";
import type { WorkflowEntry } from "../domains/workflow/status.js";
import type { WorkflowSnapshot } from "../domains/workflow/workflow.js";
import type { CaptureInput } from "../domains/workflow/coordination.js";
import { appendOccurrence, assignIssueMilestone, captureIssue, closeIssue, getIssue, moveIssue } from "../application/issue-use-cases.js";
import { discardAcrossAuthorities, moveAcrossByDocument, recordIssueMove, remoteMoveOperationId, setMoveGapForTest } from "../application/cross-authority-move.js";
import { addMilestone, removeMilestone, updateMilestone } from "../application/issue-use-cases.js";
import { ensureCollaborationAuthority, restoreCollaborationBackup, type RepositoryBackupReceipt, type ActivationAttestation } from "../application/store-activation.js";
import { planFrontMatter } from "../plan-frontmatter.test-support.js";

const ROOT = realpathSync(mkdtempSync(join(tmpdir(), "mstar-collab-store-")));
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

const COLLABORATION_TABLES = [
  "collaboration_meta",
  "collaboration_operations",
  "cutover_publications",
  "issue_counter",
  "issue_moves",
  "issue_sync_state",
  "issue_transitions",
  "issues",
  "milestones",
  "occurrences",
  "provenance",
  "relations",
  "remote_bindings",
  "remote_issue_identities",
  "remote_observations",
  "repository_binding",
  "schema_version",
];

function receiptInsert(operationId: string): string {
  return (
    "insert into collaboration_operations(key_space, operation_id, request_hash, result_json, committed_at) " +
    `values ('standalone', '${operationId}', 'hash', '{}', '2026-11-21T00:00:00.000Z')`
  );
}

let sequence = 0;

function git(cwd: string, ...args: string[]): string {
  return execFileSync("git", args, { cwd, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] }).trim();
}

const EMPTY_GIT_DIR = join(ROOT, ".template-git");
const EMPTY_BARE_DIR = join(ROOT, ".template-bare.git");
mkdirSync(EMPTY_GIT_DIR, { recursive: true });
execFileSync("git", ["init", "-q"], { cwd: EMPTY_GIT_DIR, stdio: ["ignore", "pipe", "pipe"] });
execFileSync("git", ["init", "-q", "--bare", EMPTY_BARE_DIR], { cwd: ROOT, stdio: ["ignore", "pipe", "pipe"] });

function withDb<T>(dbPath: string, fn: (db: DatabaseSync) => T, readOnly = false): T {
  const db = readOnly ? new DatabaseSync(dbPath, { readOnly: true }) : new DatabaseSync(dbPath);
  try {
    return fn(db);
  } finally {
    db.close();
  }
}

async function setupActiveLocal(origin: string) {
  const repo = makeRepo(origin);
  const context = contextAt(repo);
  const location = locationAt(repo);
  const staged = await initializeCollaborationStore(location);
  activate(location.dbPath);
  return { repo, context, location, staged, stamp: stampOf(staged) };
}

function sqlOne<T = Record<string, unknown>>(dbPath: string, sql: string, ...params: SQLInputValue[]): T | undefined {
  return withDb(dbPath, (db) => db.prepare(sql).get(...params) as T | undefined);
}

function sqlAll<T = Record<string, unknown>>(dbPath: string, sql: string, ...params: SQLInputValue[]): T[] {
  return withDb(dbPath, (db) => db.prepare(sql).all(...params) as T[]);
}

function sqlExec(dbPath: string, sql: string): void {
  withDb(dbPath, (db) => { db.exec(sql); });
}

function sqlRun(dbPath: string, sql: string, ...params: SQLInputValue[]): void {
  withDb(dbPath, (db) => { db.prepare(sql).run(...params); });
}

async function refusalOf(work: () => Promise<unknown>): Promise<{ code: string; message: string; details?: unknown }> {
  try {
    await work();
    throw new Error("expected a refusal");
  } catch (error) {
    return error as { code: string; message: string; details?: unknown };
  }
}

function detailsOf(refusal: { details?: unknown }): Record<string, unknown> {
  if (refusal.details === null || typeof refusal.details !== "object") throw new Error("refusal carries no details");
  return refusal.details as Record<string, unknown>;
}

async function expectRefused(work: () => Promise<unknown>, code: string, messagePart?: string | RegExp): Promise<{ code: string; message: string; details?: unknown }> {
  const refused = await refusalOf(work);
  expect(refused.code).toBe(code);
  if (messagePart !== undefined) {
    if (typeof messagePart === "string") expect(refused.message).toContain(messagePart);
    else expect(refused.message).toMatch(messagePart);
  }
  return refused;
}

function publishSelector(
  bare: string,
  payload: Record<string, unknown>,
  author: { name: string; email: string },
  state: { parent: string | undefined },
): string {
  const env = {
    ...process.env,
    GIT_AUTHOR_NAME: author.name,
    GIT_AUTHOR_EMAIL: author.email,
    GIT_COMMITTER_NAME: author.name,
    GIT_COMMITTER_EMAIL: author.email,
  };
  const blob = execFileSync("git", ["hash-object", "-w", "--stdin"], {
    cwd: bare,
    input: `${JSON.stringify(payload, null, 2)}\n`,
    encoding: "utf8",
    stdio: ["pipe", "pipe", "pipe"],
  }).trim();
  const tree = execFileSync("git", ["mktree"], {
    cwd: bare,
    input: `100644 blob ${blob}\tauthority.json\n`,
    encoding: "utf8",
    stdio: ["pipe", "pipe", "pipe"],
  }).trim();
  const args =
    state.parent === undefined
      ? ["commit-tree", tree, "-m", "publish selector"]
      : ["commit-tree", tree, "-p", state.parent, "-m", "publish selector"];
  const commit = execFileSync("git", args, {
    cwd: bare,
    encoding: "utf8",
    env,
    stdio: ["ignore", "pipe", "pipe"],
  }).trim();
  execFileSync("git", ["update-ref", SELECTOR_REF, commit], { cwd: bare, stdio: ["ignore", "pipe", "pipe"] });
  state.parent = commit;
  return commit;
}

function cloneGitTemplate(dir: string, name: string, email: string, origin: string, insteadOfTarget: string, mode: CollaborationMode): void {
  mkdirSync(dir, { recursive: true });
  nodeFs.cpSync(join(EMPTY_GIT_DIR, ".git"), join(dir, ".git"), { recursive: true });
  const quoted = (value: string) => value.replaceAll("\\", "\\\\").replaceAll("\"", "\\\"");
  appendFileSync(
    join(dir, ".git", "config"),
    `[user]\n\tname = ${name}\n\temail = ${email}\n` +
      `[remote "origin"]\n\turl = ${origin}\n` +
      `[url "${quoted(insteadOfTarget)}"]\n\tinsteadOf = ${origin}\n`,
  );
  writeFileSync(join(dir, ".mstarc"), `[collaboration]\nmode=${mode}\n`);
}

function repoWithBare(prefix: string, name: string, mode: CollaborationMode, author: { name: string; email: string }) {
  const slug = `${name}-${sequence++}`;
  const origin = `https://github.com/${prefix}-fixture/${slug}.git`;
  const repoKey = `github.com/${prefix}-fixture/${slug}`;
  const bare = join(ROOT, `${prefix}-origin-${slug}.git`);
  nodeFs.cpSync(EMPTY_BARE_DIR, bare, { recursive: true });
  const repo = join(ROOT, `${prefix}-repo-${slug}`);
  cloneGitTemplate(repo, author.name, author.email, origin, bare, mode);
  const state: { parent: string | undefined } = { parent: undefined };
  return {
    repoKey,
    repo,
    origin,
    bare,
    publish(payload: Record<string, unknown>): string {
      return publishSelector(bare, payload, author, state);
    },
  };
}

function makeRepo(origin: string): string {
  const dir = join(ROOT, `repo-${sequence++}`);
  cloneGitTemplate(dir, "Collaboration Store Test", "store@example.test", origin, dir, "local");
  return dir;
}

const contextsByDbPath = new Map<string, StoreContext>();

function contextAt(root: string): StoreContext {
  const harnessDir = join(root, ".mstar");
  mkdirSync(harnessDir, { recursive: true });
  const context = { harnessDir, checkoutRoot: root };
  try {
    const location = resolveCollaborationLocation(context);
    contextsByDbPath.set(location.dbPath, context);
  } catch {
  }
  return context;
}

function locationAt(root: string): CollaborationLocation {
  return resolveCollaborationLocation(contextAt(root));
}

function activate(dbPath: string): void {
  const { storeId, epoch } = withDb(dbPath, (db) => {
    db.prepare("update collaboration_meta set authority_state = 'active', activated_at = ? where id = 1").run(new Date().toISOString());
    const row = db.prepare("select store_id, authority_epoch from collaboration_meta where id = 1").get() as
      | { store_id?: unknown; authority_epoch?: unknown }
      | undefined;
    return {
      storeId: typeof row?.store_id === "string" ? row.store_id : "",
      epoch: typeof row?.authority_epoch === "number" ? row.authority_epoch : 0,
    };
  });
  const context = contextsByDbPath.get(dbPath);
  if (context !== undefined) {
    const location = resolveCollaborationLocation(context);
    writeCollaborationBinding(context, { repoKey: location.repoKey, mode: location.mode, storeId, epoch, binding: "active" });
  }
}

const tableNames = (dbPath: string): string[] =>
  sqlAll<{ name: string }>(dbPath, "select name from sqlite_master where type = 'table' order by name").map((row) => row.name);

const metaRecord = (dbPath: string) =>
  sqlOne<{ repository_key: string; mode: string; store_id: string; authority_state: string; authority_epoch: number }>(
    dbPath,
    "select repository_key, mode, store_id, authority_state, authority_epoch from collaboration_meta where id = 1",
  )!;

/** see packages/engine/src/kernel/collaboration-store.ts - `BEGIN EXCLUSIVE` proves no handle holds the lane. */
function laneIsFree(dbPath: string): boolean {
  return withDb(dbPath, (db) => {
    try {
      db.exec("begin exclusive");
      db.exec("rollback");
      return true;
    } catch {
      return false;
    }
  });
}

const journalMode = (dbPath: string): string =>
  sqlOne<{ journal_mode: string }>(dbPath, "pragma journal_mode")!.journal_mode;

const receipts = (dbPath: string): string[] =>
  sqlAll<{ operation_id: string }>(dbPath, "select operation_id from collaboration_operations order by operation_id").map(
    (row) => row.operation_id,
  );

const REAL_FSYNC = nodeFs.fsyncSync;

function namesDirectory(fd: number): boolean {
  try {
    return fstatSync(fd).isDirectory();
  } catch {
    return false;
  }
}

function failDirectoryBarriers(): { restore: () => void } {
  const spy = spyOn(nodeFs, "fsyncSync").mockImplementation(((fd: number) => {
    if (namesDirectory(fd)) throw Object.assign(new Error("simulated directory fsync failure"), { code: "EIO" });
    return REAL_FSYNC(fd);
  }) as never);
  return { restore: () => spy.mockRestore() };
}

function observeDirectoryBarriers(): { restore: () => void; synced: () => number } {
  let synced = 0;
  const spy = spyOn(nodeFs, "fsyncSync").mockImplementation(((fd: number) => {
    if (namesDirectory(fd)) synced += 1;
    return REAL_FSYNC(fd);
  }) as never);
  return { restore: () => spy.mockRestore(), synced: () => synced };
}

function aliasesOf(dir: string, inode: number): string[] {
  return nodeFs.readdirSync(dir).filter((name) => {
    const stats = nodeFs.lstatSync(join(dir, name));
    return stats.isFile() && stats.ino === inode;
  });
}

function stagingLeftovers(dir: string): string[] {
  return nodeFs.readdirSync(dir).filter((name) => name.startsWith(".staging-"));
}

function stampOf(authority: {
  repoKey: string;
  mode: CollaborationMode;
  storeId: string;
  epoch: number;
}): CollaborationStamp {
  return { repoKey: authority.repoKey, mode: authority.mode, storeId: authority.storeId, epoch: authority.epoch };
}

describe("collaboration store", () => {
  test("initialization publishes one staged collaboration schema and continues the same stage", async () => {
    const location = locationAt(makeRepo("https://github.com/acme/staged.git"));
    expect(existsSync(location.dbPath)).toBe(false);

    const first = await initializeCollaborationStore(location);
    expect(first).toMatchObject({
      repoKey: "github.com/acme/staged",
      mode: "local",
      state: "staged",
      schemaVersion: LANE_CURRENT_VERSION,
      epoch: 1,
      revision: 0,
    });
    expect(first.storeId).toMatch(/^[0-9a-f-]{36}$/);

    const again = await initializeCollaborationStore(location);
    expect(again).toEqual(first);
    expect(sqlAll(location.dbPath, "select version, name from schema_version order by version")).toEqual(LANE_LEDGER_ROWS);
    expect(tableNames(location.dbPath).length).toBe(COLLABORATION_TABLES.length);
    expect(receipts(location.dbPath)).toEqual([]);
    expect(statSync(location.dbPath).mode & 0o777).toBe(0o600);
    expect(statSync(dirname(location.dbPath)).mode & 0o777).toBe(0o700);
  });

  test("the staged schema is the closed collaboration inventory with no execution table", async () => {
    const location = locationAt(makeRepo("https://github.com/acme/inventory.git"));
    await initializeCollaborationStore(location);
    const tables = tableNames(location.dbPath);
    expect(tables).toEqual(COLLABORATION_TABLES);
    for (const name of tables) expect(name.startsWith("execution_") || name.startsWith("projection_") || name.startsWith("dsh_")).toBe(false);
    expect(sqlOne<{ n: number }>(location.dbPath, "select count(*) as n from issues")?.n).toBe(0);
    expect(sqlOne<{ n: number }>(location.dbPath, "select count(*) as n from repository_binding")?.n).toBe(0);
  });

  test("read admission requires an active authority and creates no database", async () => {
    const repo = makeRepo("https://github.com/acme/admission.git");
    const context = contextAt(repo);
    const location = locationAt(repo);

    await expect(openCollaborationStore(context, "read")).rejects.toMatchObject({
      code: "collaboration.not-initialized",
    });
    await expect(openCollaborationStore(context, "write")).rejects.toMatchObject({
      code: "collaboration.not-initialized",
    });
    await expect(readCollaborationAuthority(context)).rejects.toMatchObject({
      code: "collaboration.not-initialized",
    });
    expect(existsSync(dirname(location.dbPath))).toBe(false);

    const staged = await initializeCollaborationStore(location);
    await expect(openCollaborationStore(context, "read")).rejects.toMatchObject({ code: "collaboration.not-active" });
    await expect(readCollaborationAuthority(context)).rejects.toMatchObject({ code: "collaboration.not-active" });
    await expect(withCollaborationWrite(context, () => "unused")).rejects.toMatchObject({
      code: "collaboration.not-active",
    });
    expect(await initializeCollaborationStore(location)).toEqual(staged);
  });

  test("canonical repository keys isolate their stores", async () => {
    const locations = [
      locationAt(makeRepo("https://github.com/acme/widgets.git")),
      locationAt(makeRepo("https://github.com/fork/widgets.git")),
      locationAt(makeRepo("ssh://git@git.example.com:2222/team/widgets.git")),
    ];
    expect(new Set(locations.map((location) => location.dbPath)).size).toBe(3);
    expect(new Set(locations.map((location) => location.repoKey)).size).toBe(3);

    const authorities = [];
    for (const location of locations) authorities.push(await initializeCollaborationStore(location));
    expect(new Set(authorities.map((authority) => authority.storeId)).size).toBe(3);

    for (let index = 0; index < locations.length; index++) {
      expect(authorities[index].repoKey).toBe(locations[index].repoKey);
      expect(metaRecord(locations[index].dbPath).repository_key).toBe(locations[index].repoKey);
    }

    const upperRoot = makeRepo("https://git.example.com/Team/Repo.git");
    const upperLocation = locationAt(upperRoot);
    const upperStaged = await initializeCollaborationStore(upperLocation);
    expect(upperLocation.dbPath).toContain("%54eam");
    activate(upperLocation.dbPath);
    await withCollaborationWrite(
      contextAt(upperRoot),
      (write) => {
        write.db.prepare(receiptInsert("op-upper")).run();
        return "ok";
      },
      { repoKey: upperStaged.repoKey, mode: upperStaged.mode, storeId: upperStaged.storeId, epoch: upperStaged.epoch },
    );
    expect(receipts(upperLocation.dbPath)).toEqual(["op-upper"]);
  });

  test("corrupt bytes refuse as unreadable and are preserved", async () => {
    const location = locationAt(makeRepo("https://github.com/acme/corrupt.git"));
    mkdirSync(dirname(location.dbPath), { recursive: true, mode: 0o700 });
    writeFileSync(location.dbPath, "not a collaboration database", { mode: 0o600 });
    await expect(initializeCollaborationStore(location)).rejects.toMatchObject({ code: "collaboration.unreadable" });
    expect(readFileSync(location.dbPath, "utf8")).toBe("not a collaboration database");
  });

  test("a newer ledger with a changed inventory reports the upgrade verdict", async () => {
    const root = makeRepo("https://github.com/acme/future.git");
    const context = contextAt(root);
    const location = locationAt(root);
    await initializeCollaborationStore(location);
    withDb(location.dbPath, (db) => {
      db.prepare("insert into schema_version(version, name, checksum, applied_at) values (?, 'future', 'x', ?)").run(LANE_CURRENT_VERSION + 1, "2026-11-21T00:00:00.000Z");
      db.exec("create table future_extra(id text primary key)");
    });
    const expected = {
      code: "store.schema-unsupported",
      details: { storeSchemaVersion: LANE_CURRENT_VERSION + 1, supportedSchemaMax: LANE_CURRENT_VERSION, firstUnsupportedMigration: LANE_CURRENT_VERSION + 1 },
    };
    await expect(initializeCollaborationStore(location)).rejects.toMatchObject(expected);
    await expect(openCollaborationStore(context, "read")).rejects.toMatchObject(expected);
    await expect(withCollaborationWrite(context, () => "unused")).rejects.toMatchObject(expected);
  });

  test("a symlinked final target refuses without following it", async () => {
    const targetRoot = makeRepo("https://github.com/acme/link-target.git");
    const target = locationAt(targetRoot);
    const authority = await initializeCollaborationStore(target);
    const linked = locationAt(makeRepo("https://github.com/acme/linked.git"));
    mkdirSync(dirname(linked.dbPath), { recursive: true, mode: 0o700 });
    symlinkSync(target.dbPath, linked.dbPath);
    await expect(initializeCollaborationStore(linked)).rejects.toMatchObject({
      code: "collaboration.unreadable",
      message: expect.stringContaining("symbolic link"),
    });
    expect(await initializeCollaborationStore(target)).toEqual(authority);
    expect(metaRecord(target.dbPath).repository_key).toBe("github.com/acme/link-target");
  });

  test("a symlinked storage ancestor refuses without publishing outside the tree", async () => {
    const location = locationAt(makeRepo("https://github.com/acme/linked-ancestor.git"));
    const storeDir = dirname(location.dbPath);
    mkdirSync(dirname(storeDir), { recursive: true, mode: 0o700 });
    const outside = join(ROOT, `outside-${sequence++}`);
    mkdirSync(outside, { recursive: true, mode: 0o700 });
    rmSync(storeDir, { recursive: true, force: true });
    symlinkSync(outside, storeDir);

    await expect(initializeCollaborationStore(location)).rejects.toMatchObject({
      code: "collaboration.unreadable",
      message: expect.stringContaining("symbolic link"),
    });
    expect(nodeFs.readdirSync(outside)).toEqual([]);
    expect(existsSync(location.dbPath)).toBe(false);
  });

  test("existing nonprivate storage refuses", async () => {
    const dirRoot = makeRepo("https://github.com/acme/permissive-dir.git");
    const dirContext = contextAt(dirRoot);
    const dirLocation = locationAt(dirRoot);
    await initializeCollaborationStore(dirLocation);
    chmodSync(dirname(dirLocation.dbPath), 0o755);
    try {
      await expect(openCollaborationStore(dirContext, "read")).rejects.toMatchObject({
        code: "collaboration.unreadable",
        message: expect.stringContaining("not private"),
      });
    } finally {
      chmodSync(dirname(dirLocation.dbPath), 0o700);
    }

    const fileRoot = makeRepo("https://github.com/acme/permissive-file.git");
    const fileContext = contextAt(fileRoot);
    const fileLocation = locationAt(fileRoot);
    await initializeCollaborationStore(fileLocation);
    chmodSync(fileLocation.dbPath, 0o644);
    try {
      await expect(readCollaborationAuthority(fileContext)).rejects.toMatchObject({
        code: "collaboration.unreadable",
        message: expect.stringContaining("not private"),
      });
    } finally {
      chmodSync(fileLocation.dbPath, 0o600);
    }
  });

  test("an active store missing a required table refuses as unreadable", async () => {
    const { context, location } = await setupActiveLocal("https://github.com/acme/damaged.git");
    sqlExec(location.dbPath, "drop table issues");
    await expectRefused(() => openCollaborationStore(context, "read"), "collaboration.unreadable", "issues");
    await expectRefused(() => readCollaborationAuthority(context), "collaboration.unreadable");
    await expectRefused(() => withCollaborationWrite(context, () => "unused"), "collaboration.unreadable");
  });

  test("a current table name without its required columns refuses as unreadable", async () => {
    const { context, location } = await setupActiveLocal("https://github.com/acme/damaged-columns.git");
    sqlExec(location.dbPath, "alter table issues rename to issues_original; create table issues(id text primary key); drop table issues_original");
    await expectRefused(() => openCollaborationStore(context, "read"), "collaboration.unreadable", /issues\(.*impact/);
    await expectRefused(() => withCollaborationWrite(context, () => "unused"), "collaboration.unreadable", /issues\(.*impact/);
  });

  test("write admission enforces the active stamp and rolls a refused effect back", async () => {
    const { context, location, staged, stamp } = await setupActiveLocal("https://github.com/acme/cas.git");
    const authority = await readCollaborationAuthority(context);
    expect(authority).toMatchObject({ state: "active", repoKey: staged.repoKey, mode: staged.mode, storeId: staged.storeId, epoch: staged.epoch });
    const handle = await openCollaborationStore(context, "read", stamp);
    expect(handle.authority).toEqual(authority);
    handle.close();

    let applied = false;
    const stale = { ...stamp, epoch: stamp.epoch + 1 };
    await expectRefused(() => withCollaborationWrite(context, () => { applied = true; return "unreachable"; }, stale), "collaboration.stale-binding");
    expect(applied).toBe(false);
    await expectRefused(() => openCollaborationStore(context, "read", stale), "collaboration.stale-binding");

    expect(await withCollaborationWrite(context, (write) => { write.db.prepare(receiptInsert("op-committed")).run(); return write.authority.revision; }, stamp)).toBe(authority.revision);
    await expect(withCollaborationWrite(context, (write) => { write.db.prepare(receiptInsert("op-rolled-back")).run(); throw new Error("domain refusal"); }, stamp)).rejects.toThrow("domain refusal");
    expect(receipts(location.dbPath)).toEqual(["op-committed"]);
  });

  test("a public handle can never mutate outside the guarded transaction", async () => {
    const { context, location, stamp } = await setupActiveLocal("https://github.com/acme/handle.git");
    const authority = await readCollaborationAuthority(context);
    for (const mode of ["read", "write"] as const) {
      const handle = await openCollaborationStore(context, mode, stamp);
      expect(() => handle.db.prepare(receiptInsert(`op-${mode}-prepared`)).run()).toThrow();
      expect(() => handle.db.exec(receiptInsert(`op-${mode}-exec`))).toThrow();
      handle.close();
    }
    expect(receipts(location.dbPath)).toEqual([]);

    const retained = await openCollaborationStore(context, "write", stamp);
    sqlExec(location.dbPath, "update collaboration_meta set authority_epoch = authority_epoch + 1 where id = 1");
    expect(() => retained.db.exec(receiptInsert("op-after-epoch-change"))).toThrow();
    retained.close();
    expect(receipts(location.dbPath)).toEqual([]);

    writeCollaborationBinding(context, { repoKey: authority.repoKey, mode: authority.mode, storeId: authority.storeId, epoch: authority.epoch + 1, binding: "active" });
    let escaped: CollaborationStoreHandle | undefined;
    await withCollaborationWrite(context, (write) => { escaped = write; return "ok"; }, { ...stamp, epoch: stamp.epoch + 1 });
    expect(() => escaped?.db.prepare("select 1").get()).toThrow();
  });

  test("an asynchronous effect is rejected before commit and leaves no unhandled rejection", async () => {
    const { context, location, stamp } = await setupActiveLocal("https://github.com/acme/async.git");
    const unhandled: unknown[] = [];
    const onUnhandled = (reason: unknown) => unhandled.push(reason);
    process.on("unhandledRejection", onUnhandled);
    try {
      await expectRefused(() => withCollaborationWrite(context, async (write) => { write.db.prepare(receiptInsert("op-async")).run(); await Promise.resolve(); throw new Error("async effect"); }, stamp), "store.corrupt", "synchronous");
      const drained = Promise.withResolvers<void>();
      setImmediate(drained.resolve);
      await drained.promise;
      expect(unhandled).toEqual([]);
    } finally {
      process.off("unhandledRejection", onUnhandled);
    }
    expect(receipts(location.dbPath)).toEqual([]);
  });

  test("a callable thenable effect is rejected before commit", async () => {
    const { context, location, stamp } = await setupActiveLocal("https://github.com/acme/callable-thenable.git");
    await expectRefused(() => withCollaborationWrite(context, (write) => {
      write.db.prepare(receiptInsert("op-callable-thenable")).run();
      return Object.assign(() => "callable", { then: (_resolve: unknown, reject?: (reason: unknown) => void) => { reject?.(new Error("callable thenable")); } });
    }, stamp), "store.corrupt", "synchronous");
    expect(receipts(location.dbPath)).toEqual([]);
  });

  test("an unconfirmed directory entry refuses on continuation and the same initializer confirms it", async () => {
    const location = locationAt(makeRepo("https://github.com/acme/barrier.git"));
    const failing = failDirectoryBarriers();
    const refusal = await initializeCollaborationStore(location).then(
      () => null,
      (error: unknown) => error,
    );
    failing.restore();

    expect(refusal).toMatchObject({ code: "collaboration.unreadable", details: { published: true } });
    expect(refusal instanceof Error ? refusal.message : "").toMatch(/EIO|simulated directory fsync failure/);
    const published = metaRecord(location.dbPath);
    expect(published.authority_state).toBe("staged");

    const storeDir = dirname(location.dbPath);
    expect(aliasesOf(storeDir, statSync(location.dbPath).ino)).toEqual(["collaboration.db"]);
    expect(stagingLeftovers(storeDir)).toEqual([]);

    const observer = observeDirectoryBarriers();
    let authority;
    try {
      authority = await initializeCollaborationStore(location);
    } finally {
      const synced = observer.synced();
      observer.restore();
      expect(synced).toBeGreaterThan(0);
    }
    expect(authority.storeId).toBe(published.store_id);
    expect(authority.state).toBe("staged");
    expect(aliasesOf(storeDir, statSync(location.dbPath).ino)).toEqual(["collaboration.db"]);
    expect(stagingLeftovers(storeDir)).toEqual([]);
  });

  test("a competing publication continues the published record only after confirming its directory entry", async () => {
    const location = locationAt(makeRepo("https://github.com/acme/competitor.git"));
    const competitor = spyOn(nodeFs, "linkSync").mockImplementation(((from: string, to: string) => {
      copyFileSync(from, to);
      throw Object.assign(new Error("EEXIST: file already exists"), { code: "EEXIST" });
    }) as never);
    try {
      const failing = failDirectoryBarriers();
      const refusal = await initializeCollaborationStore(location).then(
        () => null,
        (error: unknown) => error,
      );
      failing.restore();
      expect(refusal).toMatchObject({ code: "collaboration.unreadable", details: { published: true } });

      rmSync(location.dbPath);
      const observer = observeDirectoryBarriers();
      let authority;
      try {
        authority = await initializeCollaborationStore(location);
      } finally {
        const synced = observer.synced();
        observer.restore();
        expect(synced).toBeGreaterThan(0);
      }
      expect(authority.state).toBe("staged");
      expect(authority.repoKey).toBe(location.repoKey);
      expect(metaRecord(location.dbPath).store_id).toBe(authority.storeId);
      const storeDir = dirname(location.dbPath);
      expect(aliasesOf(storeDir, statSync(location.dbPath).ino)).toEqual(["collaboration.db"]);
      expect(stagingLeftovers(storeDir)).toEqual([]);
    } finally {
      competitor.mockRestore();
    }
  });

  test("a refused write leaves the staged or stale database unchanged", async () => {
    const repo = makeRepo("https://github.com/acme/no-mutation.git");
    const context = contextAt(repo);
    const location = locationAt(repo);
    await initializeCollaborationStore(location);
    const stagedBytes = readFileSync(location.dbPath);
    expect(journalMode(location.dbPath)).toBe("delete");

    await expect(withCollaborationWrite(context, () => "unused")).rejects.toMatchObject({
      code: "collaboration.not-active",
    });
    expect(readFileSync(location.dbPath).equals(stagedBytes)).toBe(true);
    expect(journalMode(location.dbPath)).toBe("delete");
    expect(existsSync(`${location.dbPath}-wal`)).toBe(false);
    expect(existsSync(`${location.dbPath}-shm`)).toBe(false);

    activate(location.dbPath);
    const activeBytes = readFileSync(location.dbPath);
    const authority = await readCollaborationAuthority(context);
    const stale: CollaborationStamp = {
      repoKey: authority.repoKey,
      mode: authority.mode,
      storeId: authority.storeId,
      epoch: authority.epoch + 1,
    };
    await expect(withCollaborationWrite(context, () => "unused", stale)).rejects.toMatchObject({
      code: "collaboration.stale-binding",
    });
    expect(readFileSync(location.dbPath).equals(activeBytes)).toBe(true);
    expect(journalMode(location.dbPath)).toBe("delete");
    expect(existsSync(`${location.dbPath}-wal`)).toBe(false);
  });

  test("a database moved between admission and the writer open is never recreated", async () => {
    const repo = makeRepo("https://github.com/acme/probe-race.git");
    const context = contextAt(repo);
    const location = locationAt(repo);
    await initializeCollaborationStore(location);
    activate(location.dbPath);
    const movedPath = `${location.dbPath}.moved`;

    const realLstat = nodeFs.lstatSync;
    let checks = 0;
    const racer = spyOn(nodeFs, "lstatSync").mockImplementation(((target: string) => {
      if (target === location.dbPath) {
        checks += 1;
        if (checks === 4) renameSync(location.dbPath, movedPath);
      }
      return realLstat(target);
    }) as never);
    try {
      await expect(withCollaborationWrite(context, () => "unused")).rejects.toMatchObject({
        code: "collaboration.not-initialized",
      });
    } finally {
      racer.mockRestore();
    }
    expect(existsSync(location.dbPath)).toBe(false);
    expect(metaRecord(movedPath).authority_state).toBe("active");
  });

  test("a replacement staged file before the writer open is refused untouched", async () => {
    const repo = makeRepo("https://github.com/acme/replacement.git");
    const context = contextAt(repo);
    const location = locationAt(repo);
    await initializeCollaborationStore(location);
    activate(location.dbPath);
    const stagedLocation = locationAt(makeRepo("https://github.com/acme/replacement-other.git"));
    await initializeCollaborationStore(stagedLocation);
    const stagedBytes = readFileSync(stagedLocation.dbPath);

    const realLstat = nodeFs.lstatSync;
    let checks = 0;
    const racer = spyOn(nodeFs, "lstatSync").mockImplementation(((target: string) => {
      if (target === location.dbPath) {
        checks += 1;
        if (checks === 4) copyFileSync(stagedLocation.dbPath, location.dbPath);
      }
      return realLstat(target);
    }) as never);
    try {
      await expect(withCollaborationWrite(context, () => "unused")).rejects.toMatchObject({
        code: "collaboration.stale-binding",
      });
    } finally {
      racer.mockRestore();
    }
    expect(readFileSync(location.dbPath).equals(stagedBytes)).toBe(true);
    expect(journalMode(location.dbPath)).toBe("delete");
    expect(existsSync(`${location.dbPath}-wal`)).toBe(false);
  });

  test("a WAL-journal store is refused without opening, repairing or creating a journal", async () => {
    const repo = makeRepo("https://github.com/acme/wal-refusal.git");
    const context = contextAt(repo);
    const location = locationAt(repo);
    await initializeCollaborationStore(location);
    activate(location.dbPath);

    const authority = await readCollaborationAuthority(context);
    expect(authority.state).toBe("active");
    expect(existsSync(`${location.dbPath}-wal`)).toBe(false);
    expect(existsSync(`${location.dbPath}-shm`)).toBe(false);

    const mainBytes = readFileSync(location.dbPath);
    writeFileSync(`${location.dbPath}-wal`, "wal sidecar presence marker", { mode: 0o600 });
    const sidecarBytes = readFileSync(`${location.dbPath}-wal`);
    await expect(openCollaborationStore(context, "read")).rejects.toMatchObject({
      code: "collaboration.unreadable",
      message: expect.stringContaining("WAL-journal store"),
    });
    await expect(withCollaborationWrite(context, () => "unused")).rejects.toMatchObject({
      code: "collaboration.unreadable",
    });
    expect(readFileSync(location.dbPath).equals(mainBytes)).toBe(true);
    expect(readFileSync(`${location.dbPath}-wal`).equals(sidecarBytes)).toBe(true);
    expect(existsSync(`${location.dbPath}-shm`)).toBe(false);
    rmSync(`${location.dbPath}-wal`, { force: true });

    sqlExec(location.dbPath, "pragma journal_mode=wal");
    rmSync(`${location.dbPath}-wal`, { force: true });
    rmSync(`${location.dbPath}-shm`, { force: true });
    await expectRefused(() => readCollaborationAuthority(context), "collaboration.unreadable", "header records WAL");
    expect(existsSync(`${location.dbPath}-wal`)).toBe(false);
    expect(existsSync(`${location.dbPath}-shm`)).toBe(false);
  });

  test("an effect cannot control the wrapper's transaction", async () => {
    const { context, location, stamp } = await setupActiveLocal("https://github.com/acme/ownership.git");
    const attempts: Array<(write: CollaborationStoreHandle) => unknown> = [
      (write) => write.db.exec("commit"),
      (write) => write.db.exec("/* the wrapper owns it */ rollback"),
      (write) => write.db.exec(`${receiptInsert("op-batch")}; commit`),
      (write) => write.db.prepare("end").run(),
      (write) => write.db.exec("savepoint inner"),
      (write) => write.close(),
      (write) => write.db.prepare("; commit").run(),
      (write) => write.db.prepare(";; rollback").run(),
      (write) => write.db.prepare("  ; /* lead */ -- then\n ; end").run(),
    ];
    for (const attempt of attempts) await expectRefused(() => withCollaborationWrite(context, attempt, stamp), "store.corrupt", "owned");
    expect(receipts(location.dbPath)).toEqual([]);
    await withCollaborationWrite(context, (write) => { write.db.prepare(receiptInsert("op-owned")).run(); return "ok"; }, stamp);
    expect(receipts(location.dbPath)).toEqual(["op-owned"]);
  });

  test("new directory ancestors are synchronized before success", async () => {
    const freshHome = join(ROOT, `fresh-home-${sequence++}`);
    mkdirSync(freshHome, { recursive: true });
    const previousHome = resolvedHome;
    resolvedHome = freshHome;
    const syncedInodes = new Set<number>();
    try {
      const location = locationAt(makeRepo("https://github.com/acme/ancestors.git"));
      const observer = spyOn(nodeFs, "fsyncSync").mockImplementation(((fd: number) => {
        if (namesDirectory(fd)) syncedInodes.add(fstatSync(fd).ino);
        return REAL_FSYNC(fd);
      }) as never);
      try {
        await initializeCollaborationStore(location);
      } finally {
        observer.mockRestore();
      }
      const anchor = join(freshHome, ".mstar");
      const chain = [
        anchor,
        join(anchor, "repos"),
        join(anchor, "repos", "github.com"),
        join(anchor, "repos", "github.com", "acme"),
        dirname(location.dbPath),
      ];
      for (const dir of chain) expect(syncedInodes.has(statSync(dir).ino)).toBe(true);
    } finally {
      resolvedHome = previousHome;
    }
  });

  test("a failed ancestor barrier is retried on continuation", async () => {
    const freshHome = join(ROOT, `ancestor-retry-${sequence++}`);
    mkdirSync(freshHome, { recursive: true });
    const previousHome = resolvedHome;
    resolvedHome = freshHome;
    try {
      const location = locationAt(makeRepo("https://github.com/acme/ancestor-retry.git"));
      const mstarcDir = join(freshHome, ".mstar");
      const failing = spyOn(nodeFs, "fsyncSync").mockImplementation(((fd: number) => {
        if (namesDirectory(fd)) {
          let ancestorInode: number | undefined;
          try {
            ancestorInode = statSync(mstarcDir).ino;
          } catch {
            ancestorInode = undefined;
          }
          if (ancestorInode !== undefined && fstatSync(fd).ino === ancestorInode) {
            throw Object.assign(new Error("simulated ancestor fsync failure"), { code: "EIO" });
          }
        }
        return REAL_FSYNC(fd);
      }) as never);
      const refusal = await initializeCollaborationStore(location).then(
        () => null,
        (error: unknown) => error,
      );
      failing.mockRestore();
      expect(refusal).toMatchObject({ code: "collaboration.unreadable", details: { published: true } });
      expect(existsSync(location.dbPath)).toBe(true);

      const syncedInodes = new Set<number>();
      const observer = spyOn(nodeFs, "fsyncSync").mockImplementation(((fd: number) => {
        if (namesDirectory(fd)) syncedInodes.add(fstatSync(fd).ino);
        return REAL_FSYNC(fd);
      }) as never);
      let authority;
      try {
        authority = await initializeCollaborationStore(location);
      } finally {
        observer.mockRestore();
      }
      expect(authority.repoKey).toBe(location.repoKey);
      const anchor = join(freshHome, ".mstar");
      const chain = [
        anchor,
        join(anchor, "repos"),
        join(anchor, "repos", "github.com"),
        join(anchor, "repos", "github.com", "acme"),
        dirname(location.dbPath),
      ];
      for (const dir of chain) expect(syncedInodes.has(statSync(dir).ino)).toBe(true);
    } finally {
      resolvedHome = previousHome;
    }
  });

  test.each([
    ["open", "begin exclusive", (ctx: StoreContext) => openCollaborationStore(ctx, "read"), false],
    ["transaction", "begin immediate", (ctx: StoreContext) => withCollaborationWrite(ctx, () => "unused"), true],
  ] as const)("%s contention keeps the bounded busy refusal", async (kind, lockSql, op, checkDuration) => {
    const { context, location } = await setupActiveLocal(`https://github.com/acme/${kind}-busy.git`);
    const holder = new DatabaseSync(location.dbPath);
    holder.exec(lockSql);
    const started = Date.now();
    try {
      await expectRefused(() => op(context), "store.busy");
      if (checkDuration) expect(Date.now() - started).toBeGreaterThanOrEqual(4_000);
    } finally {
      try { holder.exec("rollback"); } finally { holder.close(); }
    }
  }, 20_000);

  test("collaboration initialization leaves the execution store and its lazy open unchanged", async () => {
    const repo = makeRepo("https://github.com/acme/legacy.git");
    const context = contextAt(repo);
    await initializeCollaborationStore(locationAt(repo));

    expect(existsSync(join(context.harnessDir, "store.db"))).toBe(false);
    await expect(openStore(context, "read")).rejects.toMatchObject({ code: "store.not-initialized" });

    const handle = await initializeStore(context);
    try {
      expect(handle.schemaVersion).toBe(MIGRATIONS.length);
      const tables = (
        handle.db.prepare("select name from sqlite_master where type = 'table' order by name").all() as Array<{ name: string }>
      ).map((row) => row.name);
      expect(tables).toEqual(expect.arrayContaining(["execution_meta", "store_meta"]));
      expect(tables).not.toContain("collaboration_meta");
    } finally {
      handle.close();
    }
    expect(tableNames(locationAt(repo).dbPath)).toEqual(COLLABORATION_TABLES);
  });
});

