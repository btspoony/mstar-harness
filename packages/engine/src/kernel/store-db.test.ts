import { afterAll, describe, expect, spyOn, test } from "bun:test";
import { spawn, spawnSync } from "node:child_process";
import * as nodeFs from "node:fs";
import { chmodSync, existsSync, fstatSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import {
  MIGRATIONS,
  StoreError,
  type StoreRuntimeInfo,
  assertStoreRuntimeSupported,
  compareVersions,
  initializeStore,
  openStore,
  readStoreAuthority,
  withDshWriteTransaction,
  withExecutionReadGuard,
} from "./store-db.js";
import { backupStore } from "../application/store-activation.js";
import { withRawRead } from "../domains/workflow/store-file-probe.js";

const ROOT = mkdtempSync(join(tmpdir(), "mstar-store-db-test-"));
const NODE_BIN = process.env.MSTAR_TEST_NODE_BIN ?? "node";
afterAll(() => {
  rmSync(ROOT, { recursive: true, force: true });
});

function mkDir(prefix: string): string {
  return mkdtempSync(join(ROOT, prefix));
}

function readNodeFloor(): string {
  const manifest = JSON.parse(readFileSync(join(import.meta.dir, "../..", "package.json"), "utf8")) as {
    engines?: { node?: string };
  };
  const floor = (manifest.engines?.node ?? "").replace(/^>=\s*/, "").trim();
  if (floor === "") throw new Error("the engine manifest declares no engines.node floor");
  return floor;
}

function syncRefusal(body: () => unknown): unknown {
  try {
    body();
    return null;
  } catch (error) {
    return error;
  }
}

function asyncRefusal(body: () => Promise<unknown>): Promise<unknown> {
  return body().then(() => null, (error: unknown) => error);
}

async function seedStore(dir: string, bumpRevision = false): Promise<void> {
  const writer = await initializeStore({ harnessDir: dir });
  try {
    if (bumpRevision) writer.db.prepare("update store_meta set revision = 1 where id = 1").run();
  } finally {
    writer.close();
  }
}

async function assertActiveStore(dir: string, opts: { bump?: boolean; expectRevision?: number } = {}): Promise<void> {
  if (opts.bump) {
    const writer = await openStore({ harnessDir: dir }, "write");
    try {
      writer.db.prepare("update store_meta set revision = revision + 1 where id = 1").run();
    } finally {
      writer.close();
    }
  }
  const reader = await openStore({ harnessDir: dir }, "read");
  try {
    expect(reader.epoch).toBe(1);
    expect(reader.schemaVersion).toBe(MIGRATIONS.length);
    expect(reader.db.prepare("select authority_state from store_meta where id = 1").get()).toEqual({ authority_state: "active" });
    if (opts.expectRevision !== undefined) {
      expect(reader.db.prepare("select revision from store_meta where id = 1").get()).toEqual({ revision: opts.expectRevision });
    }
  } finally {
    reader.close();
  }
}

const stagingFiles = (dir: string) => readdirSync(dir).filter((name) => name.startsWith(".store.db.init-"));

function parseChildOutcome(
  output: string,
): { epoch?: number; schemaVersion?: number; refused?: string; observed?: boolean; verdict?: string } {
  const value: unknown = JSON.parse(output);
  if (value === null || typeof value !== "object") throw new Error(`unexpected child output: ${output}`);
  const outcome: { epoch?: number; schemaVersion?: number; refused?: string; observed?: boolean; verdict?: string } = {};
  if ("refused" in value && typeof value.refused === "string") outcome.refused = value.refused;
  if ("epoch" in value && typeof value.epoch === "number") outcome.epoch = value.epoch;
  if ("schemaVersion" in value && typeof value.schemaVersion === "number") outcome.schemaVersion = value.schemaVersion;
  if ("observed" in value && typeof value.observed === "boolean") outcome.observed = value.observed;
  if ("verdict" in value && typeof value.verdict === "string") outcome.verdict = value.verdict;
  return outcome;
}

function spawnReadyChild(script: string, args: string[], pipeStdin: boolean) {
  const child = spawn(process.execPath, [script, ...args], { stdio: [pipeStdin ? "pipe" : "ignore", "pipe", "pipe"] });
  let stdout = "";
  child.stdout!.on("data", (chunk) => { stdout += String(chunk); });
  const ready = Promise.withResolvers<void>();
  child.stdout!.once("data", () => ready.resolve());
  const closed = Promise.withResolvers<number | null>();
  child.on("close", (code) => closed.resolve(code));
  return {
    ready: ready.promise,
    release: () => { if (pipeStdin) child.stdin?.end("go\n"); },
    done: closed.promise.then(() => stdout),
  };
}

describe("store-db runtime floors (declared manifest floor)", () => {
  test("compareVersions orders synthetic vectors numerically", () => {
    expect(compareVersions("0.0.1", "0.0.1")).toBe(0);
    expect(compareVersions("0.0.9", "0.0.10")).toBeLessThan(0);
    expect(compareVersions("0.0.10", "0.0.9")).toBeGreaterThan(0);
  });

  test("below-floor and missing-capability refusals name only the Node floor and leave Bun uncapped", () => {
    const floor = readNodeFloor();
    const floorMajor = Number.parseInt(floor.split(".")[0]!, 10);
    const below = `${floorMajor - 1}.0.0`;
    const atOrAbove = `${floorMajor + 1}.0.0`;
    const probes: readonly { info: StoreRuntimeInfo; names: RegExp }[] = [
      { info: { isBun: false, version: below }, names: new RegExp(`Node >=${floor.replaceAll(".", "\\.")}`) },
      { info: { isBun: false, version: below, hasSqlite: false }, names: /node:sqlite/ },
      { info: { isBun: false, version: floor, hasSqlite: false }, names: /node:sqlite/ },
    ];
    for (const { info, names } of probes) {
      const error = syncRefusal(() => assertStoreRuntimeSupported(info));
      expect(error).toBeInstanceOf(StoreError);
      const message = (error as Error).message;
      expect(message).toContain("Node");
      expect(message).toMatch(names);
      expect(message).not.toMatch(/[Bb]un/);
    }
    expect(() => assertStoreRuntimeSupported({ isBun: false, version: atOrAbove })).not.toThrow();
    expect(() => assertStoreRuntimeSupported({ isBun: true, version: "0.0.0-synthetic" })).not.toThrow();
  });
});

describe("store-db read-open repair and corrupt inputs", () => {
  test("WAL-shaped bytes, corrupt bytes, and malformed store_meta refuse as store.corrupt without sidecars", async () => {
    const walDir = mkDir("wal-shaped-bytes-");
    const walBytes = Buffer.alloc(100);
    walBytes.write("this is not a sqlite database", 0, "latin1");
    walBytes[18] = 2;
    walBytes[19] = 2;
    writeFileSync(join(walDir, "store.db"), walBytes);
    await expect(openStore({ harnessDir: walDir }, "read")).rejects.toMatchObject({
      code: "store.corrupt",
      message: expect.stringMatching(/unable to open database file|not a database/i),
    });
    expect(existsSync(join(walDir, "store.db-wal"))).toBe(false);

    const corruptDir = mkDir("corrupt-");
    writeFileSync(join(corruptDir, "store.db"), "this is not a sqlite database");
    await expect(openStore({ harnessDir: corruptDir }, "read")).rejects.toMatchObject({ code: "store.corrupt" });

    const metaDir = mkDir("meta-");
    const handle = await initializeStore({ harnessDir: metaDir });
    handle.db.exec("delete from store_meta where id = 1");
    handle.close();
    await expect(openStore({ harnessDir: metaDir }, "read")).rejects.toMatchObject({ code: "store.corrupt" });
  });

  test("symlinked and dangling store.db paths refuse both intents without touching targets or legacy files", async () => {
    const targetDir = mkDir("symlink-target-");
    await seedStore(targetDir);
    const linkDir = mkDir("symlink-store-");
    symlinkSync(join(targetDir, "store.db"), join(linkDir, "store.db"));
    const targetBefore = readdirSync(targetDir).sort().join(" ");
    await expect(openStore({ harnessDir: linkDir }, "read")).rejects.toMatchObject({ code: "store.corrupt" });
    await expect(openStore({ harnessDir: linkDir }, "write")).rejects.toMatchObject({ code: "store.corrupt" });
    expect(existsSync(join(linkDir, "store.db-wal"))).toBe(false);
    expect(readdirSync(targetDir).sort().join(" ")).toBe(targetBefore);

    const danglingDir = mkDir("dangling-link-");
    symlinkSync(join(danglingDir, "target-elsewhere.db"), join(danglingDir, "store.db"));
    writeFileSync(join(danglingDir, "status.json"), JSON.stringify({ version: 2, updated_at: "2026-01-02", workflows: [] }));
    await expect(openStore({ harnessDir: danglingDir }, "read")).rejects.toMatchObject({ code: "store.corrupt" });
    await expect(openStore({ harnessDir: danglingDir }, "write")).rejects.toMatchObject({ code: "store.corrupt" });
    expect(existsSync(join(danglingDir, "store.db-wal"))).toBe(false);
    expect(existsSync(join(danglingDir, "status.json"))).toBe(true);
  });
});

describe("store-db authority, initialization, busy waits, and key guards", () => {
  test("reads raw authority columns and reports missing row instead of throwing", async () => {
    const dir = mkDir("authority-read-");
    const handle = await initializeStore({ harnessDir: dir });
    try {
      expect(readStoreAuthority(handle.db)).toMatchObject({
        missing: false, authorityState: "active", storeId: expect.any(String), epoch: expect.any(Number), revision: expect.any(Number),
      });
      handle.db.exec("update store_meta set authority_state = 'staged' where id = 1");
      expect(readStoreAuthority(handle.db).authorityState).toBe("staged");
      handle.db.exec("delete from store_meta where id = 1");
      expect(readStoreAuthority(handle.db)).toEqual({
        authorityState: undefined, revision: undefined, storeId: undefined, epoch: undefined, missing: true,
      });
    } finally {
      handle.close();
    }
  });

  test("competing and concurrent initializers preserve winner without overwriting", async () => {
    const claimDir = mkDir("claim-window-");
    const claimPath = join(claimDir, "store.db");
    const loser = initializeStore({ harnessDir: claimDir });
    const winner = new DatabaseSync(claimPath);
    winner.exec("create table winner_keep(note text)");
    winner.exec("insert into winner_keep(note) values ('keep-me')");
    winner.exec("begin immediate");
    await expect(loser).rejects.toMatchObject({ code: "store.already-exists" });
    winner.exec("rollback");
    winner.close();
    expect(existsSync(claimPath)).toBe(true);
    const check = new DatabaseSync(claimPath, { readOnly: true });
    expect(check.prepare("select note from winner_keep").get()).toEqual({ note: "keep-me" });
    check.close();

    const raceDir = mkDir("concurrent-");
    const results = await Promise.allSettled([initializeStore({ harnessDir: raceDir }), initializeStore({ harnessDir: raceDir })]);
    const ok = results.filter((r) => r.status === "fulfilled");
    const refused = results.filter((r) => r.status === "rejected" && r.reason instanceof StoreError && r.reason.code === "store.already-exists");
    expect(ok).toHaveLength(1);
    expect(refused).toHaveLength(1);
    if (ok[0]?.status === "fulfilled") ok[0].value.close();
    await assertActiveStore(raceDir);
  });

  test("pre-existing sqlite without schema_version and empty file are refused untouched", async () => {
    const foreignDir = mkDir("preexist-noschema-");
    const foreignPath = join(foreignDir, "store.db");
    const foreign = new DatabaseSync(foreignPath);
    foreign.exec("create table leftover(id integer primary key, note text)");
    foreign.exec("insert into leftover(note) values ('keep-me')");
    foreign.close();
    await expect(initializeStore({ harnessDir: foreignDir })).rejects.toMatchObject({ code: "store.already-exists" });
    const check = new DatabaseSync(foreignPath, { readOnly: true });
    expect(check.prepare("select note from leftover").get()).toEqual({ note: "keep-me" });
    expect(check.prepare("select name from sqlite_master where type='table' and name='schema_version'").all()).toEqual([]);
    check.close();

    const emptyDir = mkDir("preexist-empty-");
    const emptyPath = join(emptyDir, "store.db");
    writeFileSync(emptyPath, "");
    await expect(initializeStore({ harnessDir: emptyDir })).rejects.toMatchObject({ code: "store.already-exists" });
    expect(existsSync(emptyPath)).toBe(true);
    expect(statSync(emptyPath).size).toBe(0);
  });

  test("fresh init activates epoch-1 store, writes one instant across stamps, and enforces migration-1 key guards", async () => {
    const dir = mkDir("fresh-absent-");
    expect(existsSync(join(dir, "store.db"))).toBe(false);
    const handle = await initializeStore({ harnessDir: dir });
    try {
      expect(handle.epoch).toBe(1);
      expect(handle.schemaVersion).toBe(MIGRATIONS.length);
      expect(handle.execution?.authorityState).toBe("active");
      expect(handle.db.prepare("select authority_state, authority_epoch from store_meta where id = 1").get())
        .toEqual({ authority_state: "active", authority_epoch: 1 });

      const store = handle.db.prepare("select created_at, activated_at from store_meta where id = 1").get() as { created_at: string; activated_at: string };
      const execution = handle.db.prepare("select root_updated_at, activated_at from execution_meta where id = 1").get() as { root_updated_at: string; activated_at: string };
      const projection = handle.db.prepare("select checked_at from projection_meta where id = 1").get() as { checked_at: string };
      const applied = (handle.db.prepare("select distinct applied_at from schema_version").all() as Array<{ applied_at: string }>).map((r) => r.applied_at);
      expect(new Set([store.created_at, store.activated_at, execution.root_updated_at, execution.activated_at, projection.checked_at, ...applied]).size).toBe(1);

      handle.db.prepare("insert into execution_workflows(workflow_id, revision, state_json, created_at, updated_at) values ('wf-1', 1, '{}', '2026-09-18T00:00:00.000Z', '2026-09-18T00:00:00.000Z')").run();
      expect(() =>
        handle.db.prepare("insert into execution_plans(workflow_id, plan_id, revision, ordinal, state_json, coordination_json) values ('wf-1', 'p-1', 0, 0, '{}', '{}')").run(),
      ).toThrow();
    } finally {
      handle.close();
    }
  });

  test("bounded wait defaults, normalizes out-of-domain values to 5000ms, and reports integer timeout on busy refusal", async () => {
    const busyTimeout = (h: { db: { prepare(sql: string): { get(): unknown } } }) => {
      const row = h.db.prepare("pragma busy_timeout").get() as { timeout?: number; busy_timeout?: number };
      return row.timeout ?? row.busy_timeout;
    };
    const defaultHandle = await initializeStore({ harnessDir: mkDir("busy-") });
    try {
      expect(busyTimeout(defaultHandle)).toBe(5000);
    } finally {
      defaultHandle.close();
    }
    for (const value of [Number.NaN, Number.POSITIVE_INFINITY, Number.NEGATIVE_INFINITY, 0, -1, 2147483648]) {
      const h = await initializeStore({ harnessDir: mkDir("busy-out-of-domain-") }, { busyTimeoutMs: value });
      try {
        expect({ value, timeout: busyTimeout(h) }).toEqual({ value, timeout: 5000 });
      } finally {
        h.close();
      }
    }

    const dir = mkDir("busy-fraction-");
    const held = mkDir("busy-fraction-holder-");
    const handle = await initializeStore({ harnessDir: dir }, { busyTimeoutMs: 1.5 });
    const effective = busyTimeout(handle);
    expect(effective).toBe(1);
    await backupStore({ harnessDir: dir }, { out: join(held, "store.db") });
    handle.close();
    const holder = new DatabaseSync(join(held, "store.db"));
    try {
      holder.exec("pragma busy_timeout=0");
      holder.exec("pragma journal_mode=delete");
      holder.exec("begin exclusive");
      holder.prepare("select count(*) as n from store_meta").get();
      const refusal = await asyncRefusal(() => openStore({ harnessDir: held }, "write", { busyTimeoutMs: 1.5 }));
      expect(refusal).toMatchObject({ code: "store.busy" });
      expect(refusal instanceof Error ? refusal.message : "").toContain(`bounded wait (${effective}ms)`);
    } finally {
      try { holder.exec("rollback"); } catch {}
      holder.close();
    }
  });
});

describe("store-db read-open converges across the writer-close window", () => {
  test("close-then-read converges across single read and 20 iterations, while persistent unreadable stays store.corrupt", async () => {
    const dir = mkDir("read-open-window-");
    await seedStore(dir, true);
    Bun.gc(false);
    await assertActiveStore(dir, { expectRevision: 1 });

    for (let i = 0; i < 20; i++) {
      const loopDir = mkDir(`read-open-loop-${i}-`);
      await seedStore(loopDir, true);
      Bun.gc(false);
      const reader = await openStore({ harnessDir: loopDir }, "read");
      try {
        expect(reader.db.prepare("select count(*) as n from store_meta").get()).toEqual({ n: 1 });
      } finally {
        reader.close();
      }
    }

    const badDir = mkDir("read-open-persistent-");
    const bytes = Buffer.alloc(100);
    bytes.write("SQLite format 3\u0000", 0, "latin1");
    bytes.writeUInt16BE(4096, 16);
    bytes[18] = 2; bytes[19] = 2; bytes[21] = 64; bytes[22] = 32; bytes[23] = 32;
    writeFileSync(join(badDir, "store.db"), bytes);
    await expect(openStore({ harnessDir: badDir }, "read")).rejects.toMatchObject({
      code: "store.corrupt",
      message: expect.stringMatching(/unable to open database file|not a database|disk image is malformed/),
    });
  });
});

describe("store-db schema-unsupported reports store / build / first-unknown distinctly", () => {
  test("a store written past this build's supported maximum reports all three facts without mutating rows", async () => {
    const dir = mkDir("schema-facts-");
    const handle = await initializeStore({ harnessDir: dir });
    const supportedMax = Math.max(...MIGRATIONS.map((migration) => migration.version));
    const insert = handle.db.prepare("insert into schema_version(version, name, checksum, applied_at) values(?, ?, ?, ?)");
    insert.run(supportedMax + 1, "from-a-newer-build", "f".repeat(64), "2026-09-18T00:00:00.000Z");
    insert.run(supportedMax + 2, "from-an-even-newer-build", "e".repeat(64), "2026-09-18T00:00:00.000Z");
    handle.close();

    const highestApplied = supportedMax + 2;
    const firstUnsupported = supportedMax + 1;
    const versionsBefore = withRawRead(DatabaseSync, join(dir, "store.db"), (db) => db.prepare("select version from schema_version order by version").all());
    const refusal = await asyncRefusal(() => openStore({ harnessDir: dir }, "read"));
    expect(refusal).toMatchObject({
      code: "store.schema-unsupported",
      details: { storeSchemaVersion: highestApplied, supportedSchemaMax: supportedMax, firstUnsupportedMigration: firstUnsupported },
    });
    const message = refusal instanceof Error ? refusal.message : "";
    expect(message).toContain(`highest applied schema version is ${highestApplied}`);
    expect(message).not.toContain(`highest applied schema version is ${firstUnsupported}`);
    expect(message).toContain(`this build supports versions 1..${supportedMax}`);
    expect(message).toContain(`first unsupported migration is ${firstUnsupported}`);
    expect(withRawRead(DatabaseSync, join(dir, "store.db"), (db) => db.prepare("select version from schema_version order by version").all())).toEqual(versionsBefore);
  });
});

describe("store-db creation publishes atomically", () => {
  test("a read peer during a concurrent first creation never reads a partial store", async () => {
    const dir = mkDir("publish-atomic-");
    const observer = join(ROOT, "upgrade-observer.mjs");
    writeFileSync(observer, `
import { existsSync } from "node:fs";
import { openStore } from ${JSON.stringify(join(import.meta.dir, "store-db.ts"))};
const harnessDir = process.argv[2];
const storePath = harnessDir + "/store.db";
process.stdout.write("ready\\n");
for (let turn = 0; turn < 2000000 && !existsSync(storePath); turn++) {
  const turnDone = Promise.withResolvers();
  setImmediate(turnDone.resolve);
  await turnDone.promise;
}
if (!existsSync(storePath)) {
  process.stdout.write(JSON.stringify({ observed: false }));
} else {
  try {
    const handle = await openStore({ harnessDir }, "read");
    handle.close();
    process.stdout.write(JSON.stringify({ observed: true, verdict: "opened" }));
  } catch (error) {
    process.stdout.write(JSON.stringify({ observed: true, verdict: String(error?.code ?? error?.message ?? error) }));
  }
}
`);
    const child = spawnReadyChild(observer, [dir], false);
    await child.ready;
    expect(await initializeStore({ harnessDir: dir }).then((h) => { h.close(); return "created"; })).toBe("created");
    expect(existsSync(join(dir, "store.db"))).toBe(true);
    const payload = parseChildOutcome((await child.done).slice("ready\n".length));
    expect(payload.observed).toBe(true);
    expect(payload.verdict === "opened" || payload.verdict === "store.busy").toBe(true);
    await assertActiveStore(dir);
    expect(stagingFiles(dir)).toEqual([]);
  }, 30_000);

  test("barrier-released first initializers publish exactly one complete store", async () => {
    const dir = mkDir("concurrent-create-");
    const worker = join(ROOT, "initialize-worker.mjs");
    writeFileSync(worker, `
import { initializeStore } from ${JSON.stringify(join(import.meta.dir, "store-db.ts"))};
const [harnessDir] = process.argv.slice(2);
process.stdout.write("ready\\n");
const reader = Bun.stdin.stream().getReader();
await reader.read();
reader.releaseLock();
try {
  const store = await initializeStore({ harnessDir });
  const published = { epoch: store.epoch, schemaVersion: store.schemaVersion, storeId: store.storeId };
  store.close();
  process.stdout.write(JSON.stringify(published));
} catch (error) {
  process.stdout.write(JSON.stringify({ refused: String(error?.code ?? error?.message ?? error) }));
}
`);
    const children = Array.from({ length: 4 }, () => spawnReadyChild(worker, [dir], true));
    await Promise.all(children.map((c) => c.ready));
    for (const c of children) c.release();
    const outcomes = (await Promise.all(children.map((c) => c.done))).map((out) => parseChildOutcome(out.slice("ready\n".length)));
    const published = outcomes.filter((o) => o.refused === undefined);
    const refused = outcomes.filter((o) => o.refused !== undefined);
    expect(published).toHaveLength(1);
    expect(refused).toHaveLength(3);
    for (const outcome of refused) expect(outcome.refused).toBe("store.already-exists");
    expect(published[0]).toMatchObject({ epoch: 1, schemaVersion: MIGRATIONS.length });
    await assertActiveStore(dir, { bump: true, expectRevision: 1 });
    expect(stagingFiles(dir)).toEqual([]);
    expect(existsSync(join(dir, ".status-write.lockdir"))).toBe(false);
    expect(existsSync(join(dir, ".execution-maintenance"))).toBe(false);
  }, 60_000);

  test("interrupted create, invalid pre-existing bytes, publication failure, and post-publication handle failure recover cleanly", async () => {
    const interrupted = mkDir("interrupted-create-");
    chmodSync(interrupted, 0o500);
    let refusal: unknown;
    try {
      refusal = await asyncRefusal(() => initializeStore({ harnessDir: interrupted }));
    } finally {
      chmodSync(interrupted, 0o755);
    }
    expect(refusal).toMatchObject({ code: "store.publication-failed" });
    const msg = refusal instanceof Error ? refusal.message : "";
    expect(msg).toContain("NO store was published at");
    expect(msg).toMatch(/EACCES|permission denied|Read-only/i);
    expect(msg).toContain("--harness");
    expect(existsSync(join(interrupted, "store.db"))).toBe(false);
    expect(readdirSync(interrupted)).toEqual([]);
    const staleScratch = join(interrupted, ".store.db.init-999999-crash.tmp");
    writeFileSync(staleScratch, "stale staging bytes from a killed creator");
    await seedStore(interrupted);
    expect(existsSync(join(interrupted, "store.db"))).toBe(true);
    expect(readFileSync(staleScratch, "utf8")).toBe("stale staging bytes from a killed creator");

    const invalid = mkDir("invalid-bytes-");
    const invalidPath = join(invalid, "store.db");
    const retained = Buffer.from("SQLite format 3\u0000truncated retained bytes, not a real store");
    writeFileSync(invalidPath, retained);
    await expect(initializeStore({ harnessDir: invalid })).rejects.toMatchObject({ code: "store.already-exists" });
    await expect(openStore({ harnessDir: invalid }, "read")).rejects.toMatchObject({ code: "store.corrupt" });
    expect([...readFileSync(invalidPath)]).toEqual([...retained]);
    expect(stagingFiles(invalid)).toEqual([]);

    const partial = mkDir("partial-publication-");
    const partialPath = join(partial, "store.db");
    const competitorDone = Promise.withResolvers<void>();
    const competitor = (async () => {
      for (let turn = 0; turn < 200000 && !existsSync(partialPath); turn++) await Promise.resolve();
      if (!existsSync(partialPath)) return;
      const rival = new DatabaseSync(partialPath);
      try {
        rival.exec("begin immediate");
        await competitorDone.promise;
        rival.exec("rollback");
      } finally {
        rival.close();
      }
    })();
    const handleRefusal = await asyncRefusal(() => initializeStore({ harnessDir: partial }, { busyTimeoutMs: 50 }));
    competitorDone.resolve();
    await competitor;
    expect(handleRefusal).toMatchObject({ code: "store.created-handle-failed" });
    const handleMsg = handleRefusal instanceof Error ? handleRefusal.message : "";
    for (const token of ["created and published", "NOT modified, rolled back or removed", "create-only", "mstar status validate"]) {
      expect(handleMsg).toContain(token);
    }
    expect(handleMsg).toMatch(/store\.busy|bounded wait/);
    await assertActiveStore(partial, { bump: true, expectRevision: 1 });
    await expect(initializeStore({ harnessDir: partial })).rejects.toMatchObject({ code: "store.already-exists" });
  }, 30_000);
});

describe("store-db publication durability, floorless bundle, and staged guards", () => {
  test("a failed creation barrier never reports success and retains both names", async () => {
    const dir = mkDir("barrier-create-");
    const storePath = join(dir, "store.db");
    const realFsyncSync = nodeFs.fsyncSync;
    const spy = spyOn(nodeFs, "fsyncSync").mockImplementation(((fd: number) => {
      let isDir = false;
      try { isDir = fstatSync(fd).isDirectory(); } catch {}
      if (isDir) throw Object.assign(new Error("simulated directory fsync failure"), { code: "EIO" });
      return realFsyncSync(fd);
    }) as never);
    let refusal: unknown;
    try {
      refusal = await asyncRefusal(() => initializeStore({ harnessDir: dir }));
    } finally {
      spy.mockRestore();
    }
    expect(refusal).toMatchObject({ code: "store.publication-barrier-failed", details: { path: storePath, published: true, barrier: "creation" } });
    const message = refusal instanceof Error ? refusal.message : "";
    expect(message).toMatch(/EIO|simulated directory fsync failure/);
    expect(message).toContain("not CONFIRMED");
    expect(message).toContain("staging name is retained");
    const stagers = stagingFiles(dir).filter((name) => name.endsWith(".tmp"));
    expect(stagers).toHaveLength(1);
    expect(statSync(join(dir, stagers[0]!)).ino).toBe(statSync(storePath).ino);
    await expect(initializeStore({ harnessDir: dir })).rejects.toMatchObject({ code: "store.already-exists" });
    await assertActiveStore(dir, { bump: true, expectRevision: 1 });
  }, 60_000);

  test("a manifest-less layout names the skipped comparison on stderr", () => {
    const dir = mkdtempSync(join(tmpdir(), "mstar-floorless-"));
    try {
      const bundle = join(dir, "store-db.mjs");
      expect(spawnSync(process.execPath, ["build", join(import.meta.dir, "store-db.ts"), "--target", "node", "--outfile", bundle], { encoding: "utf8" }).status).toBe(0);
      const probe = join(dir, "probe.mjs");
      writeFileSync(
        probe,
        `import { assertStoreRuntimeSupported } from ${JSON.stringify(bundle)};\nassertStoreRuntimeSupported({ isBun: false, version: "0.0.0-synthetic" });\nconsole.log("no refusal");\n`,
      );
      const ran = spawnSync(NODE_BIN, [probe], { encoding: "utf8" });
      expect(ran.status).toBe(0);
      expect(ran.stdout).toContain("no refusal");
      for (const token of ["uncheckable", "engines.node", "Recovery:"]) expect(ran.stderr).toContain(token);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  }, 30_000);

  test("staged guards name the 5.x bridge recovery", async () => {
    const dir = mkDir("staged-guards-");
    await seedStore(dir);
    const writer = await openStore({ harnessDir: dir }, "write");
    try {
      writer.db.prepare("update execution_meta set authority_state = 'staged' where id = 1").run();
      writer.db.prepare("update store_meta set authority_state = 'staged' where id = 1").run();
    } finally {
      writer.close();
    }
    for (const guard of [() => withExecutionReadGuard({ harnessDir: dir }, () => "read"), () => withDshWriteTransaction({ harnessDir: dir }, () => "write")]) {
      const refusal = syncRefusal(guard);
      expect(refusal).toMatchObject({ code: "store.not-active" });
      if (!(refusal instanceof StoreError)) throw new Error("expected guard refusal");
      expect(refusal.message).toContain("docs/migration-6.0.md");
      expect(refusal.message).not.toContain("--discard-legacy");
      expect(refusal.details?.recovery).toEqual(expect.stringContaining("docs/migration-6.0.md"));
    }
  });
});
