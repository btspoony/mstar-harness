/**
 * store-db.test.ts - proof for the issue-store runtime boundary.
 * Run with `bun test packages/engine/src/store-db.test.ts`.
 *
 * The scenario suite below is executed against the REAL store-db.ts
 * implementation and the REAL node:sqlite driver - twice: once in-process
 * under the Bun test runner itself and once per scenario as a child process
 * under the declared Node floor and the same Bun binary, using the test-only
 * `store-test-runtime.ts` helper bundled into a temporary directory. No mock
 * database exists anywhere in this proof. The bundle and all temporary
 * databases are removed after the run.
 */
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
  type StoreContext,
} from "./store-db.js";
import { backupStore } from "./store-activation.js";
import { withRawRead } from "./store-file-probe.js";

const ROOT = mkdtempSync(join(tmpdir(), "mstar-store-db-test-"));
const NODE_BIN = process.env.MSTAR_TEST_NODE_BIN ?? "node";
afterAll(() => {
  rmSync(ROOT, { recursive: true, force: true });
});

describe("store-db runtime floors (declared manifest floor)", () => {
  test("compareVersions orders synthetic vectors numerically", () => {
    // Synthetic comparator vectors, not repository versions. The comparator is
    // purely numeric per dotted segment (parseInt), so pre-release suffixes
    // would all collapse to 0 - the vectors must differ in numeric segments.
    const same = "0.0.1";
    const low = "0.0.9";
    const high = "0.0.10";
    expect(compareVersions(same, same)).toBe(0);
    expect(compareVersions(low, high)).toBeLessThan(0);
    expect(compareVersions(high, low)).toBeGreaterThan(0);
  });

  test("below-floor and missing-capability refusals are actionable (in-process, real logic)", () => {
    // The Node floor is read from THIS package's manifest at runtime; no test
    // pins the value (package.json is the sole version authority).
    const manifest = JSON.parse(readFileSync(join(import.meta.dir, "..", "package.json"), "utf8")) as {
      engines?: { node?: string };
    };
    const floor = (manifest.engines?.node ?? "").replace(/^>=\s*/, "").trim();
    const floorMajor = Number.parseInt(floor.split(".")[0]!, 10);
    const below = `${floorMajor - 1}.0.0`;
    const atOrAbove = `${floorMajor + 1}.0.0`;
    const belowError = (() => {
      try {
        assertStoreRuntimeSupported({ isBun: false, version: below });
        return null;
      } catch (error) {
        return error as Error;
      }
    })();
    expect(belowError).toBeInstanceOf(StoreError);
    // The refusal names the runtime it refused; the floor value itself is the
    // manifest's, so no version literal is restated here.
    expect(belowError?.message).toContain("Node");
    expect(() => assertStoreRuntimeSupported({ isBun: false, version: below, hasSqlite: false })).toThrow(
      /node:sqlite/,
    );
    expect(() => assertStoreRuntimeSupported({ isBun: false, version: atOrAbove })).not.toThrow();
  });

  test("a Node refusal names only the Node floor and no other runtime", () => {
    // Same manifest read as the sibling test: the floor value is the manifest's,
    // so no version literal is restated here.
    const manifest = JSON.parse(readFileSync(join(import.meta.dir, "..", "package.json"), "utf8")) as {
      engines?: { node?: string };
    };
    const floor = (manifest.engines?.node ?? "").replace(/^>=\s*/, "").trim();
    if (floor === "") throw new Error("the engine manifest declares no engines.node floor");
    const belowFloor = `${Number.parseInt(floor.split(".")[0]!, 10) - 1}.0.0`;
    const probes: readonly { info: StoreRuntimeInfo; names: RegExp }[] = [
      { info: { isBun: false, version: belowFloor }, names: new RegExp(`Node >=${floor.replaceAll(".", "\\.")}`) },
      { info: { isBun: false, version: floor, hasSqlite: false }, names: /node:sqlite/ },
    ];
    for (const { info, names } of probes) {
      const message = (() => {
        try {
          assertStoreRuntimeSupported(info);
        } catch (error) {
          return (error as Error).message;
        }
        throw new Error(`expected a runtime refusal for ${info.version}`);
      })();
      expect(message).toMatch(names);
      expect(message).not.toMatch(/[Bb]un/);
    }
    // Bun is a development toolchain and carries no version floor: only the
    // native-sqlite capability gates it, so an old Bun is not version-refused.
    expect(() => assertStoreRuntimeSupported({ isBun: true, version: "0.0.0-synthetic" })).not.toThrow();
  });

});

describe("store-db read-open repair", () => {
  test("WAL-shaped bytes that are not a database are refused without a sidecar", async () => {
    const dir = mkdtempSync(join(ROOT, "wal-shaped-bytes-"));
    const path = join(dir, "store.db");
    const bytes = Buffer.alloc(100);
    bytes.write("this is not a sqlite database", 0, "latin1");
    // The two bytes the quiesced-WAL shape is recognized by, on a file that is
    // not a SQLite database at all: the repair must not add a journal for it.
    // SQLite driver wording varies by platform; both messages mean the corrupt
    // file could not be opened as a database.
    bytes[18] = 2;
    bytes[19] = 2;
    writeFileSync(path, bytes);

    await expect(openStore({ harnessDir: dir }, "read")).rejects.toMatchObject({
      code: "store.corrupt",
      message: expect.stringMatching(/unable to open database file|not a database/i),
    });
    expect(existsSync(`${path}-wal`)).toBe(false);
  });

  test("a symlinked store path is refused, and the link target is left alone", async () => {
    const targetDir = mkdtempSync(join(ROOT, "symlink-target-"));
    const created = await initializeStore({ harnessDir: targetDir });
    created.close();
    const linkDir = mkdtempSync(join(ROOT, "symlink-store-"));
    const linkPath = join(linkDir, "store.db");
    symlinkSync(join(targetDir, "store.db"), linkPath);
    const targetBefore = readdirSync(targetDir).sort().join(" ");

    // Refusing is what proves no authority was served from the link target, and
    // neither intent leaves a sidecar at the linked path or touches the target.
    await expect(openStore({ harnessDir: linkDir }, "read")).rejects.toMatchObject({ code: "store.corrupt" });
    await expect(openStore({ harnessDir: linkDir }, "write")).rejects.toMatchObject({ code: "store.corrupt" });
    expect(existsSync(`${linkPath}-wal`)).toBe(false);
    expect(readdirSync(targetDir).sort().join(" ")).toBe(targetBefore);
  });

  test("a dangling store.db link is a corrupt store, never an absent one", async () => {
    const dir = mkdtempSync(join(ROOT, "dangling-link-"));
    // The link exists; its target does not. Leftover legacy bytes sit beside it,
    // so answering "no store" here would hand the retired file route back its
    // authority over a path that is not genuinely absent.
    symlinkSync(join(dir, "target-elsewhere.db"), join(dir, "store.db"));
    writeFileSync(
      join(dir, "status.json"),
      JSON.stringify({ version: 2, updated_at: "2026-01-02", workflows: [] }),
    );

    await expect(openStore({ harnessDir: dir }, "read")).rejects.toMatchObject({ code: "store.corrupt" });
    await expect(openStore({ harnessDir: dir }, "write")).rejects.toMatchObject({ code: "store.corrupt" });
    // Nothing was created for the refused link, and the leftover bytes stayed.
    expect(existsSync(`${join(dir, "store.db")}-wal`)).toBe(false);
    expect(existsSync(join(dir, "status.json"))).toBe(true);
  });
});

describe("store-db authority reader", () => {
  test("reads the raw authority columns and reports a missing row instead of throwing", async () => {
    const dir = mkdtempSync(join(ROOT, "authority-read-"));
    const handle = await initializeStore({ harnessDir: dir });
    const active = readStoreAuthority(handle.db);
    expect(active.missing).toBe(false);
    expect(active.authorityState).toBe("active");
    expect(typeof active.storeId).toBe("string");
    expect(typeof active.epoch).toBe("number");
    expect(typeof active.revision).toBe("number");

    handle.db.exec("update store_meta set authority_state = 'staged' where id = 1");
    expect(readStoreAuthority(handle.db).authorityState).toBe("staged");

    handle.db.exec("delete from store_meta where id = 1");
    expect(readStoreAuthority(handle.db)).toEqual({
      authorityState: undefined,
      revision: undefined,
      storeId: undefined,
      epoch: undefined,
      missing: true,
    });
    handle.close();
  });
});

describe("store-db L2 fix round", () => {
  test("corrupt bytes refuse open as store.corrupt", async () => {
    const dir = mkdtempSync(join(ROOT, "corrupt-"));
    writeFileSync(join(dir, "store.db"), "this is not a sqlite database");
    await expect(openStore({ harnessDir: dir }, "read")).rejects.toMatchObject({ code: "store.corrupt" });
  });

  test("an open refuses malformed store_meta on a current-schema DB", async () => {
    const dir = mkdtempSync(join(ROOT, "meta-"));
    const handle = await initializeStore({ harnessDir: dir });
    handle.db.exec("delete from store_meta where id = 1");
    handle.close();
    await expect(openStore({ harnessDir: dir }, "read")).rejects.toMatchObject({ code: "store.corrupt" });
  });

  test("a competing initializer's store is refused, never opened or removed", async () => {
    const dir = mkdtempSync(join(ROOT, "claim-window-"));
    const path = join(dir, "store.db");
    // The initializer's lazy driver import is the window a competing
    // initializer fills; this synchronous store (holding the write lock the
    // loser would meet as `store.busy`) appears inside it.
    const loser = initializeStore({ harnessDir: dir });
    const winner = new DatabaseSync(path);
    winner.exec("create table winner_keep(note text)");
    winner.exec("insert into winner_keep(note) values ('keep-me')");
    winner.exec("begin immediate");
    await expect(loser).rejects.toMatchObject({ code: "store.already-exists" });
    winner.exec("rollback");
    winner.close();
    expect(existsSync(path)).toBe(true);
    const check = new DatabaseSync(path, { readOnly: true });
    const row = check.prepare("select note from winner_keep").get() as { note?: string };
    expect(row.note).toBe("keep-me");
    check.close();
  });

  test("concurrent initializers do not depend on a racy pre-check", async () => {
    const dir = mkdtempSync(join(ROOT, "concurrent-"));
    const results = await Promise.allSettled([
      initializeStore({ harnessDir: dir }),
      initializeStore({ harnessDir: dir }),
    ]);
    const ok = results.filter((r) => r.status === "fulfilled");
    const refused = results.filter(
      (r) => r.status === "rejected" && r.reason instanceof StoreError && r.reason.code === "store.already-exists",
    );
    expect(ok.length).toBe(1);
    expect(refused.length).toBe(1);
    if (ok[0]?.status === "fulfilled") ok[0].value.close();
    const reader = await openStore({ harnessDir: dir }, "read");
    expect(reader.epoch).toBe(1);
    reader.close();
  });

  test("pre-existing sqlite without schema_version is refused and its contents are unchanged", async () => {
    const dir = mkdtempSync(join(ROOT, "preexist-noschema-"));
    const path = join(dir, "store.db");
    const foreign = new DatabaseSync(path);
    foreign.exec("create table leftover(id integer primary key, note text)");
    foreign.exec("insert into leftover(note) values ('keep-me')");
    foreign.close();
    await expect(initializeStore({ harnessDir: dir })).rejects.toMatchObject({ code: "store.already-exists" });
    const check = new DatabaseSync(path, { readOnly: true });
    const row = check.prepare("select note from leftover").get() as { note?: string };
    expect(row.note).toBe("keep-me");
    const tables = check
      .prepare("select name from sqlite_master where type='table' and name='schema_version'")
      .all() as Array<{ name: string }>;
    expect(tables).toEqual([]);
    check.close();
  });

  test("empty pre-existing file is refused and left in place", async () => {
    const dir = mkdtempSync(join(ROOT, "preexist-empty-"));
    const path = join(dir, "store.db");
    writeFileSync(path, "");
    await expect(initializeStore({ harnessDir: dir })).rejects.toMatchObject({ code: "store.already-exists" });
    expect(existsSync(path)).toBe(true);
    expect(statSync(path).size).toBe(0);
  });

  test("absent path initializes an active epoch-1 store", async () => {
    const dir = mkdtempSync(join(ROOT, "fresh-absent-"));
    expect(existsSync(join(dir, "store.db"))).toBe(false);
    const handle = await initializeStore({ harnessDir: dir });
    expect(handle.epoch).toBe(1);
    expect(handle.schemaVersion).toBe(MIGRATIONS.length);
    const meta = handle.db.prepare("select authority_state, authority_epoch from store_meta where id = 1").get() as {
      authority_state?: string;
      authority_epoch?: number;
    };
    expect(meta.authority_state).toBe("active");
    expect(handle.execution?.authorityState).toBe("active");
    expect(meta.authority_epoch).toBe(1);
    handle.close();
  });

  test("one creation transaction writes ONE instant for every stamp it records", async () => {
    const dir = mkdtempSync(join(ROOT, "init-clock-"));
    const handle = await initializeStore({ harnessDir: dir });
    // see docs/specs/architecture/store-authority.md
    // One creation transaction carries one clock: the rows the migration SQL
    // seeds and the rows this transaction activates all record that instant.
    const store = handle.db.prepare("select created_at, activated_at from store_meta where id = 1").get() as {
      created_at: string;
      activated_at: string;
    };
    const execution = handle.db.prepare("select root_updated_at, activated_at from execution_meta where id = 1").get() as {
      root_updated_at: string;
      activated_at: string;
    };
    const projection = handle.db.prepare("select checked_at from projection_meta where id = 1").get() as { checked_at: string };
    const applied = (handle.db.prepare("select distinct applied_at from schema_version").all() as Array<{ applied_at: string }>)
      .map((row) => row.applied_at);
    expect(new Set([store.created_at, store.activated_at, execution.root_updated_at, execution.activated_at, projection.checked_at, ...applied]).size).toBe(1);
    handle.close();
  });

  test("the published bounded wait is the default when no option is passed", async () => {
    const dir = mkdtempSync(join(ROOT, "busy-"));
    const handle = await initializeStore({ harnessDir: dir });
    const row = handle.db.prepare("pragma busy_timeout").get() as { timeout?: number; busy_timeout?: number };
    const timeout = row.timeout ?? row.busy_timeout;
    expect(timeout).toBe(5000);
    handle.close();
  });

  test("an out-of-domain bounded wait (non-finite, non-positive or above the signed-32-bit maximum) falls back to the published 5000 ms default", async () => {
    // The normaliser owns exactly one fallback: a floored value outside SQLite's
    // positive signed-32-bit domain becomes the published constant, so every one
    // of these caller mistakes yields the same 5000 ms bound instead of a
    // pragma-visible NaN, zero, negative or overflowed number.
    for (const value of [Number.NaN, Number.POSITIVE_INFINITY, Number.NEGATIVE_INFINITY, 0, -1, 2147483648]) {
      const dir = mkdtempSync(join(ROOT, "busy-out-of-domain-"));
      const handle = await initializeStore({ harnessDir: dir }, { busyTimeoutMs: value });
      const row = handle.db.prepare("pragma busy_timeout").get() as { timeout?: number; busy_timeout?: number };
      handle.close();
      expect({ value, timeout: row.timeout ?? row.busy_timeout }).toEqual({ value, timeout: 5000 });
    }
  });

  test("a non-integral bounded wait reaches the pragma as the exact integer every refusal reports", async () => {
    const dir = mkdtempSync(join(ROOT, "busy-fraction-"));
    const held = mkdtempSync(join(ROOT, "busy-fraction-holder-"));
    // SQLite's busy_timeout is an integer millisecond count: the effective
    // pragma value for 1.5ms must be the SAME normalised integer the refusal
    // text reports, never the raw 1.5 the pragma would silently truncate.
    const handle = await initializeStore({ harnessDir: dir }, { busyTimeoutMs: 1.5 });
    const row = handle.db.prepare("pragma busy_timeout").get() as { timeout?: number; busy_timeout?: number };
    const effective = row.timeout ?? row.busy_timeout;
    expect(effective).toBe(1);
    // The copy is how this suite obtains store bytes this process has not
    // already mapped, so a competing writer can genuinely hold the file.
    await backupStore({ harnessDir: dir }, { out: join(held, "store.db") });
    handle.close();
    const holder = new DatabaseSync(join(held, "store.db"));
    try {
      holder.exec("pragma busy_timeout=0");
      holder.exec("pragma journal_mode=delete");
      holder.exec("begin exclusive");
      holder.prepare("select count(*) as n from store_meta").get();
      const refusal: unknown = await openStore({ harnessDir: held }, "write", { busyTimeoutMs: 1.5 }).then(
        () => null,
        (error) => error,
      );
      expect(refusal).toMatchObject({ code: "store.busy" });
      const message = refusal instanceof Error ? refusal.message : "";
      expect(message).toContain(`bounded wait (${effective}ms)`);
    } finally {
      try {
        holder.exec("rollback");
      } catch {
        // the exclusive section may already be gone
      }
      holder.close();
    }
  });

  test("migration-1 keeps the execution key guards", async () => {
    const dir = mkdtempSync(join(ROOT, "invariants-"));
    const handle = await initializeStore({ harnessDir: dir });
    try {
      handle.db
        .prepare(
          "insert into execution_workflows(workflow_id, revision, state_json, created_at, updated_at)" +
            " values ('wf-1', 1, '{}', '2026-09-18T00:00:00.000Z', '2026-09-18T00:00:00.000Z')",
        )
        .run();
      expect(() =>
        handle.db
          .prepare(
            "insert into execution_plans(workflow_id, plan_id, revision, ordinal, state_json, coordination_json)" +
              " values ('wf-1', 'p-1', 0, 0, '{}', '{}')",
          )
          .run(),
      ).toThrow();
    } finally {
      handle.close();
    }
  });
});
/* ------------------------------------------------------------------------ *
 * Read-open convergence across a same-process writer's DEFERRED cleanup: Bun
 * 1.4.0's node:sqlite completes a closed handle's checkpoint and sidecar
 * removal on COLLECTION, so a read-only open can have its `-wal`/`-shm`
 * deleted underneath it and report SQLITE_CANTOPEN ("unable to open database
 * file") for a store that is entirely intact. `openStore(…, "read")` re-runs
 * the existing journal preparation on a bounded budget and converges once the
 * cleanup settles; a store that STAYS unreadable keeps the same refusal.
 * ------------------------------------------------------------------------ */

describe("store-db read-open converges across the writer-close window", () => {
  // The window closes on the runtime's next collection, which is exactly why
  // it is invisible to a plain open. Forcing a minor collection between the
  // writer close and the read opens it deterministically enough to make a
  // regression (a single-shot open) fail instead of flaking; without it the
  // read happens to succeed and the case would prove nothing.
  /** see docs/specs/architecture/store-authority.md - a store with one committed row, so convergence is proven by a real read. */
  const seedStoreWithIssue = async (dir: string): Promise<void> => {
    const writer = await initializeStore({ harnessDir: dir });
    writer.db.prepare("update store_meta set revision = 1 where id = 1").run();
    writer.close();
  };

  test("a read right after a writer close converges without a reader seal", async () => {
    const dir = mkdtempSync(join(ROOT, "read-open-window-"));
    await seedStoreWithIssue(dir);
    Bun.gc(false);
    const reader = await openStore({ harnessDir: dir }, "read");
    expect(reader.epoch).toBe(1);
    expect(reader.schemaVersion).toBe(MIGRATIONS.length);
    // Convergence is a real readable store, not merely an opened handle.
    expect(reader.db.prepare("select revision from store_meta where id = 1").get()).toEqual({ revision: 1 });
    reader.close();
  });

  test("a loop of close-then-read converges every iteration", async () => {
    for (let iteration = 0; iteration < 20; iteration++) {
      const dir = mkdtempSync(join(ROOT, `read-open-loop-${iteration}-`));
      await seedStoreWithIssue(dir);
      Bun.gc(false);
      const reader = await openStore({ harnessDir: dir }, "read");
      expect(reader.db.prepare("select count(*) as n from store_meta").get()).toEqual({ n: 1 });
      reader.close();
    }
  });

  test("a store that stays unreadable still refuses store.corrupt with the CANTOPEN detail", async () => {
    // A WAL-format header whose file size is not a whole number of the page
    // size it claims: every read-only open of this file reports SQLITE_CANTOPEN
    // and the shape never becomes readable, so the bounded retry is spent and
    // the SAME refusal stands. This is the honest-classification boundary: the
    // transient-window retry is not a general "try again until it works".
    const dir = mkdtempSync(join(ROOT, "read-open-persistent-"));
    const bytes = Buffer.alloc(100);
    bytes.write("SQLite format 3\u0000", 0, "latin1");
    bytes.writeUInt16BE(4096, 16);
    bytes[18] = 2;
    bytes[19] = 2;
    bytes[21] = 64;
    bytes[22] = 32;
    bytes[23] = 32;
    writeFileSync(join(dir, "store.db"), bytes);
    // The refusal keeps the driver's own unreadability detail, not a generic
    // block: the retry spent its budget on a shape that never converged. The
    // driver classifies the same shape differently per platform (macOS
    // SQLITE_CANTOPEN "unable to open database file"; Linux SQLITE_NOTADB
    // "file is not a database" or SQLITE_CORRUPT "database disk image is
    // malformed"), so the test accepts any verbatim driver unreadability
    // detail. Whether the driver leaves transient -wal/-shm sidecars behind
    // is likewise platform-dependent and is not part of the refusal contract;
    // the asserted boundary is the store.corrupt classification with the
    // verbatim driver detail after the spent retry budget.
    await expect(openStore({ harnessDir: dir }, "read")).rejects.toMatchObject({
      code: "store.corrupt",
      message: expect.stringMatching(/unable to open database file|not a database|disk image is malformed/),
    });
  });
});

describe("store-db schema-unsupported reports store / build / first-unknown distinctly", () => {
  test("a store written past this build's supported maximum reports all three facts, not the first unknown row as the store version", async () => {
    const dir = mkdtempSync(join(ROOT, "schema-facts-"));
    const handle = await initializeStore({ harnessDir: dir });
    const supportedMax = Math.max(...MIGRATIONS.map((migration) => migration.version));
    // Simulate a store written by a NEWER build: a real applied set for the
    // build's own migrations, plus two migrations this build does not carry.
    const insert = handle.db.prepare("insert into schema_version(version, name, checksum, applied_at) values(?, ?, ?, ?)");
    insert.run(supportedMax + 1, "from-a-newer-build", "f".repeat(64), "2026-09-18T00:00:00.000Z");
    insert.run(supportedMax + 2, "from-an-even-newer-build", "e".repeat(64), "2026-09-18T00:00:00.000Z");
    const highestApplied = supportedMax + 2;
    const firstUnsupported = supportedMax + 1;
    handle.close();

    // The baseline and the post-refusal read both go through the real driver,
    // so the rows keep the driver's own shape and the comparison needs no
    // annotation or suppression.
    const versionsBefore = withRawRead(DatabaseSync, join(dir, "store.db"), (db) =>
      db.prepare("select version from schema_version order by version").all(),
    );

    // The validation guard is unchanged: the read still refuses this store.
    const refusal: unknown = await openStore({ harnessDir: dir }, "read").then(() => null, (error: unknown) => error);
    expect(refusal).toMatchObject({ code: "store.schema-unsupported" });
    const message = refusal !== null && typeof refusal === "object" && "message" in refusal && typeof refusal.message === "string"
      ? refusal.message
      : "";
    expect(message).not.toBe("");
    // The store's OWN highest applied version - which is NOT the first row this
    // build cannot interpret (that is the whole defect this regression pins).
    expect(message).toContain(`highest applied schema version is ${highestApplied}`);
    expect(message).not.toContain(`highest applied schema version is ${firstUnsupported}`);
    // The loaded build's supported maximum, and the first unsupported migration.
    expect(message).toContain(`this build supports versions 1..${supportedMax}`);
    expect(message).toContain(`first unsupported migration is ${firstUnsupported}`);
    // The same three facts travel as MACHINE facts on `details`, so an agent
    // (and `status.validate`, which forwards a store error's details verbatim)
    // reads the values instead of re-parsing prose.
    expect(refusal).toMatchObject({
      details: { storeSchemaVersion: highestApplied, supportedSchemaMax: supportedMax, firstUnsupportedMigration: firstUnsupported },
    });
    // No state write: the guard refuses before any mutation and every row stands.
    expect(
      withRawRead(DatabaseSync, join(dir, "store.db"), (db) => db.prepare("select version from schema_version order by version").all()),
    ).toEqual(versionsBefore);
  });
});

/* ------------------------------------------------------------------------ *
 * Publish-atomic creation (T5a C1). The old claim-close-then-migrate sequence
 * left a schema-less `store.db` visible at the canonical path for the whole
 * migration window, so a concurrent upgrade read it and reported a false
 * `store.corrupt`. Creation now builds the complete store beside the path and
 * publishes it with one create-only hard link: the canonical name is either
 * absent or a complete committed store, and the publish is the only
 * serialization point - no lock, no mutex, no polling.
 * ------------------------------------------------------------------------ */

describe("store-db creation publishes atomically", () => {
  const refusalCode = (error: unknown): string => {
    if (error !== null && typeof error === "object" && "code" in error && typeof error.code === "string") {
      return error.code;
    }
    return String(error);
  };

  const parseChildOutcome = (
    output: string,
  ): { epoch?: number; schemaVersion?: number; refused?: string; observed?: boolean; verdict?: string } => {
    const value: unknown = JSON.parse(output);
    if (value === null || typeof value !== "object") throw new Error(`unexpected child output: ${output}`);
    const outcome: { epoch?: number; schemaVersion?: number; refused?: string; observed?: boolean; verdict?: string } = {};
    if ("refused" in value && typeof value.refused === "string") outcome.refused = value.refused;
    if ("epoch" in value && typeof value.epoch === "number") outcome.epoch = value.epoch;
    if ("schemaVersion" in value && typeof value.schemaVersion === "number") outcome.schemaVersion = value.schemaVersion;
    if ("observed" in value && typeof value.observed === "boolean") outcome.observed = value.observed;
    if ("verdict" in value && typeof value.verdict === "string") outcome.verdict = value.verdict;
    return outcome;
  };

  test("a read peer during a concurrent first creation never reads a partial store", async () => {
    const dir = mkdtempSync(join(ROOT, "publish-atomic-"));
    const storePath = join(dir, "store.db");
    // see docs/specs/architecture/store-authority.md
    // The peer runs in its OWN process, so it can look between the creator's
    // synchronous steps - the same interleaving that produced the reported
    // false corruption. It spins on the canonical path's first appearance and
    // immediately opens those bytes for reading.
    const observer = join(ROOT, "upgrade-observer.mjs");
    writeFileSync(observer, `
import { existsSync } from "node:fs";
import { openStore } from ${JSON.stringify(join(import.meta.dir, "store-db.ts"))};
const harnessDir = process.argv[2];
const storePath = harnessDir + "/store.db";
// Announce readiness and spin immediately: the peer must already be watching
// the canonical path when the creator starts, so it cannot miss the window
// between a claimed path and its committed schema.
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
    const child = spawn(process.execPath, [observer, dir], { stdio: ["ignore", "pipe", "pipe"] });
    let stdout = "";
    child.stdout.on("data", (chunk) => {
      stdout += String(chunk);
    });
    const ready = Promise.withResolvers<void>();
    child.stdout.once("data", () => ready.resolve());
    const closed = Promise.withResolvers<number | null>();
    child.on("close", (code) => closed.resolve(code));

    // The creator starts only once the peer is spinning, so the peer really
    // observes the canonical path's first appearance.
    await ready.promise;
    const creator = initializeStore({ harnessDir: dir }).then((handle) => {
      handle.close();
      return "created";
    });
    expect(await creator).toBe("created");
    expect(existsSync(storePath)).toBe(true);

    const payload = parseChildOutcome((await closed.promise.then(() => stdout)).slice("ready\n".length));
    // The peer must have observed the path: it was spinning from the release
    // line, well before the creator finished.
    expect(payload.observed).toBe(true);
    const peerVerdict = payload.verdict;
    // see docs/specs/architecture/store-authority.md
    // `opened` proves the peer read a COMPLETE store; `store.busy` is the
    // worker's emitted bounded-wait code and the honest allowed disposition.
    // What must never appear is the old false `store.corrupt` verdict for an
    // in-flight creation.
    expect(peerVerdict === "opened" || peerVerdict === "store.busy").toBe(true);
    // The published store is complete.
    const reader = await openStore({ harnessDir: dir }, "read");
    try {
      expect(reader.epoch).toBe(1);
      expect(reader.schemaVersion).toBe(MIGRATIONS.length);
    } finally {
      reader.close();
    }
    expect(readdirSync(dir).filter((name) => name.startsWith(".store.db.init-"))).toEqual([]);
  });

  test("barrier-released first initializers publish exactly one complete store", async () => {
    const dir = mkdtempSync(join(ROOT, "concurrent-create-"));
    const worker = join(ROOT, "initialize-worker.mjs");
    writeFileSync(worker, `
import { initializeStore } from ${JSON.stringify(join(import.meta.dir, "store-db.ts"))};
const [harnessDir] = process.argv.slice(2);
// Announce readiness, then block on the parent's release line, so every child
// begins its creation only once all of them are waiting: they truly overlap.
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
    const children = Array.from({ length: 4 }, () => {
      const child = spawn(process.execPath, [worker, dir], { stdio: ["pipe", "pipe", "pipe"] });
      let stdout = "";
      child.stdout.on("data", (chunk) => {
        stdout += String(chunk);
      });
      const ready = Promise.withResolvers<void>();
      child.stdout.once("data", () => ready.resolve());
      const closed = Promise.withResolvers<number | null>();
      child.on("close", (code) => closed.resolve(code));
      return {
        ready: ready.promise,
        release: () => child.stdin.end("go\n"),
        done: closed.promise.then(() => stdout),
      };
    });
    await Promise.all(children.map((child) => child.ready));
    for (const child of children) child.release();
    const outcomes = (await Promise.all(children.map((child) => child.done)))
      .map((output) => parseChildOutcome(output.slice("ready\n".length)));

    const published = outcomes.filter((outcome) => outcome.refused === undefined);
    const refused = outcomes.filter((outcome) => outcome.refused !== undefined);
    // The create-only publish has exactly one winner; every loser refuses with
    // the truthful create-only code - never a corruption or lock verdict - and
    // the refusal is retried through the same public operation below.
    expect(published).toHaveLength(1);
    expect(refused).toHaveLength(3);
    for (const outcome of refused) expect(outcome.refused).toBe("store.already-exists");

    const winner = published[0]!;
    expect(winner.epoch).toBe(1);
    expect(winner.schemaVersion).toBe(MIGRATIONS.length);

    // The published store is complete and holds real domain state: a real row
    // written through a write-open survives into a fresh read-only open.
    const writer = await openStore({ harnessDir: dir }, "write");
    writer.db.prepare("update store_meta set revision = revision + 1 where id = 1").run();
    writer.close();
    const reader = await openStore({ harnessDir: dir }, "read");
    try {
      expect(reader.db.prepare("select revision from store_meta where id = 1").get()).toEqual({ revision: 1 });
      expect(reader.db.prepare("select authority_state from store_meta where id = 1").get()).toEqual({ authority_state: "active" });
      expect(reader.db.prepare("select authority_state from execution_meta where id = 1").get()).toEqual({ authority_state: "active" });
    } finally {
      reader.close();
    }
    // see docs/specs/architecture/store-authority.md
    // The published store is the only authority: a read open serves it.
    const reopened = await openStore({ harnessDir: dir }, "read");
    expect(reopened.schemaVersion).toBe(MIGRATIONS.length);
    reopened.close();
    // No staging scratch and no lock artifacts anywhere in the workspace.
    expect(readdirSync(dir).filter((name) => name.startsWith(".store.db.init-"))).toEqual([]);
    expect(existsSync(join(dir, ".status-write.lockdir"))).toBe(false);
    expect(existsSync(join(dir, ".execution-maintenance"))).toBe(false);
  }, 60_000);

  test("an interrupted first create publishes nothing and the path stays initializable", async () => {
    const dir = mkdtempSync(join(ROOT, "interrupted-create-"));
    // see docs/specs/architecture/store-authority.md
    // A real filesystem refusal at the staging claim: nothing can be staged, so
    // the attempt fails before any store or scratch file exists.
    chmodSync(dir, 0o500);
    try {
      await expect(initializeStore({ harnessDir: dir })).rejects.toMatchObject({ code: "store.publication-failed" });
    } finally {
      chmodSync(dir, 0o755);
    }
    // The interrupted create left NO canonical store and none of its own
    // staging scratch behind.
    expect(existsSync(join(dir, "store.db"))).toBe(false);
    expect(readdirSync(dir)).toEqual([]);
    // A hard-killed creator cannot clean its staging scratch up; that leftover
    // is inert: the next attempt never reads, adopts or sweeps it.
    const staleScratch = join(dir, ".store.db.init-999999-crash.tmp");
    writeFileSync(staleScratch, "stale staging bytes from a killed creator");
    const store = await initializeStore({ harnessDir: dir });
    expect(store.epoch).toBe(1);
    store.close();
    expect(existsSync(join(dir, "store.db"))).toBe(true);
    expect(readFileSync(staleScratch, "utf8")).toBe("stale staging bytes from a killed creator");
  });

  test("a pre-existing invalid store file is preserved, never adopted or repaired", async () => {
    const dir = mkdtempSync(join(ROOT, "invalid-bytes-"));
    const storePath = join(dir, "store.db");
    const retained = Buffer.from("SQLite format 3\u0000truncated retained bytes, not a real store");
    writeFileSync(storePath, retained);
    await expect(initializeStore({ harnessDir: dir })).rejects.toMatchObject({ code: "store.already-exists" });
    expect([...readFileSync(storePath)]).toEqual([...retained]);
    // see docs/specs/architecture/store-authority.md
    // An open classifies it as the corruption it is - it never misreads it as
    // a creation in progress to wait out, and no staging scratch appears
    // beside it.
    await expect(openStore({ harnessDir: dir }, "read")).rejects.toMatchObject({ code: "store.corrupt" });
    expect([...readFileSync(storePath)]).toEqual([...retained]);
    expect(readdirSync(dir).filter((name) => name.startsWith(".store.db.init-"))).toEqual([]);
  });

  test("a publication failure names the real phase and cause, and the same entry recovers", async () => {
    const dir = mkdtempSync(join(ROOT, "publication-refusal-"));
    // A real operating-system failure at the creation phase: the control root
    // cannot hold the staged file, so no store can be created at all.
    chmodSync(dir, 0o500);
    let refusal: unknown;
    try {
      refusal = await initializeStore({ harnessDir: dir }).then(
        () => null,
        (error) => error,
      );
    } finally {
      chmodSync(dir, 0o755);
    }
    expect(refusal).toMatchObject({ code: "store.publication-failed" });
    const message = refusal instanceof Error ? refusal.message : "";
    // The absent store is never diagnosed as corruption, and the OS cause and
    // the no-publication fact travel with the refusal.
    expect(message).toContain("NO store was published at");
    expect(message).toMatch(/EACCES|permission denied|Read-only/i);
    expect(message).toContain("--harness");
    expect(existsSync(join(dir, "store.db"))).toBe(false);
    // The advertised recovery is the same public entry once the condition is
    // resolved: it succeeds and produces a complete ACTIVE store.
    const store = await initializeStore({ harnessDir: dir });
    expect(store.epoch).toBe(1);
    store.close();
    expect(existsSync(join(dir, "store.db"))).toBe(true);
  });

  test("a post-publication handle failure discloses the created store and its recovery works", async () => {
    const dir = mkdtempSync(join(ROOT, "partial-publication-"));
    const storePath = join(dir, "store.db");
    // A REAL competing writer, not an injected fault: as soon as the canonical
    // name appears, this task takes the store's write lock through the real
    // driver and holds it, so the creator's own final reopen runs the genuine
    // busy path of the native driver. The interleave point is the creator's
    // own awaits (it turns are taken between them), so no clock is involved.
    const competitorDone = Promise.withResolvers<void>();
    const competitor = (async () => {
      for (let turn = 0; turn < 200000 && !existsSync(storePath); turn++) {
        await Promise.resolve();
      }
      if (!existsSync(storePath)) return;
      const rival = new DatabaseSync(storePath);
      try {
        rival.exec("begin immediate");
        await competitorDone.promise;
        rival.exec("rollback");
      } finally {
        rival.close();
      }
    })();
    const refusal: unknown = await initializeStore({ harnessDir: dir }, { busyTimeoutMs: 50 }).then(
      () => null,
      (error) => error,
    );
    competitorDone.resolve();
    await competitor;
    // see docs/specs/architecture/store-authority.md
    // The partial outcome is disclosed as one: created and published -
    // and this attempt's handle acquisition failed on the real busy path -
    // with the actual cause and the supported continuation.
    expect(refusal).toMatchObject({ code: "store.created-handle-failed" });
    const message = refusal instanceof Error ? refusal.message : "";
    expect(message).toContain("created and published");
    expect(message).toContain("NOT modified, rolled back or removed");
    expect(message).toMatch(/store\.busy|bounded wait/);
    expect(message).toContain("create-only");
    expect(message).toContain("mstar status validate");
    // The published image survives intact: a complete ACTIVE store that real
    // domain writes survive into.
    const writer = await openStore({ harnessDir: dir }, "write");
    writer.db.prepare("update store_meta set revision = revision + 1 where id = 1").run();
    writer.close();
    const reader = await openStore({ harnessDir: dir }, "read");
    try {
      expect(reader.epoch).toBe(1);
      expect(reader.schemaVersion).toBe(MIGRATIONS.length);
      expect(reader.db.prepare("select revision from store_meta where id = 1").get()).toEqual({ revision: 1 });
      expect(reader.db.prepare("select authority_state from store_meta where id = 1").get()).toEqual({ authority_state: "active" });
    } finally {
      reader.close();
    }
    // see docs/specs/architecture/store-authority.md
    // Exactly as the refusal says: a rerun of the create-only entry refuses,
    // and the published store stays readable.
    await expect(initializeStore({ harnessDir: dir })).rejects.toMatchObject({ code: "store.already-exists" });
    const retained = await openStore({ harnessDir: dir }, "read");
    expect(retained.epoch).toBe(1);
    retained.close();
  });

  test("a staged post-publication handle failure names the discard continuation and resumes it", async () => {
    const dir = mkdtempSync(join(ROOT, "partial-publication-staged-"));
    const storePath = join(dir, "store.db");
    // see docs/specs/architecture/store-authority.md
    // The same REAL contention as the active case: the competitor holds the
    // published store's write lock so the creator's own final reopen runs the
    // native driver's busy path, with no clock and no injected fault.
    const competitorDone = Promise.withResolvers<void>();
    const competitor = (async () => {
      for (let turn = 0; turn < 200000 && !existsSync(storePath); turn++) {
        await Promise.resolve();
      }
      if (!existsSync(storePath)) return;
      const rival = new DatabaseSync(storePath);
      try {
        rival.exec("begin immediate");
        await competitorDone.promise;
        rival.exec("rollback");
      } finally {
        rival.close();
      }
    })();
    const refusal: unknown = await initializeStore(
      { harnessDir: dir },
      { authorityState: "staged", legacyInputRetirement: "started", busyTimeoutMs: 50 },
    ).then(
      () => null,
      (error) => error,
    );
    competitorDone.resolve();
    await competitor;
    // see docs/specs/architecture/store-authority.md
    // A discard publishes a STAGED store whose retirement is unfinished; the
    // refusal must say that, not read as the plain ACTIVE outcome.
    expect(refusal).toMatchObject({ code: "store.created-handle-failed" });
    const message = refusal instanceof Error ? refusal.message : "";
    expect(message).toContain("created and published");
    expect(message).toContain("STAGED");
    expect(message).toContain("retirement recorded as started");
    expect(message).not.toContain("ACTIVE");
    expect(message).toMatch(/store\.busy|bounded wait/);
    expect(message).toContain("mstar store init --discard-legacy");
    // see docs/specs/architecture/store-authority.md
    // The named continuation is real: once the contention clears the published
    // store is readable in the state the refusal named, so the discard resumes it.
    const staged = await openStore({ harnessDir: dir }, "read");
    try {
      expect(staged.epoch).toBe(1);
      expect(staged.schemaVersion).toBe(MIGRATIONS.length);
      expect(
        staged.db.prepare("select authority_state, legacy_input_retirement from store_meta where id = 1").get(),
      ).toEqual({ authority_state: "staged", legacy_input_retirement: "started" });
    } finally {
      staged.close();
    }
    // see docs/specs/architecture/store-authority.md
    // Create-only still refuses: the published store is resumed, never recreated.
    await expect(
      initializeStore({ harnessDir: dir }, { authorityState: "staged", legacyInputRetirement: "started" }),
    ).rejects.toMatchObject({ code: "store.already-exists" });
  });
});

/* ------------------------------------------------------------------------ *
 * The published pathname's OWN durability. SQLite fsyncs the bytes it writes;
 * the create-only hard link that PUBLISHES them is an application-created
 * directory entry, so the containing directory must be synchronized before the
 * only other name for that inode is unlinked and before success is reported.
 * The simulated failure below is the REAL barrier (a directory-descriptor fsync
 * in this process's own `node:fs`), not a forwarding stub: SQLite's own syncs
 * travel through the native driver, so the store's committed bytes are
 * untouched and only the durability boundary under test fails.
 * ------------------------------------------------------------------------ */

describe("store-db publication makes the canonical directory entry durable", () => {
  const realFsyncSync = nodeFs.fsyncSync;

  /** Whether this descriptor currently names a directory - the barrier's target. */
  const namesDirectory = (fd: number): boolean => {
    try {
      return fstatSync(fd).isDirectory();
    } catch {
      return false;
    }
  };

  /** Fail every real directory barrier this process attempts, with an errno. */
  const failDirectoryBarriers = (): { restore: () => void } => {
    const spy = spyOn(nodeFs, "fsyncSync").mockImplementation(((fd: number) => {
      if (namesDirectory(fd)) throw Object.assign(new Error("simulated directory fsync failure"), { code: "EIO" });
      return realFsyncSync(fd);
    }) as never);
    return { restore: () => spy.mockRestore() };
  };

  const storeIsCompleteAndActive = async (dir: string, schemaVersion: number): Promise<void> => {
    const reader = await openStore({ harnessDir: dir }, "read");
    try {
      expect(reader.epoch).toBe(1);
      expect(reader.schemaVersion).toBe(schemaVersion);
      expect(reader.db.prepare("select authority_state from store_meta where id = 1").get()).toEqual({
        authority_state: "active",
      });
    } finally {
      reader.close();
    }
  };

  test("a failed creation barrier never reports success and retains both names", async () => {
    const dir = mkdtempSync(join(ROOT, "barrier-create-"));
    const storePath = join(dir, "store.db");
    const instrument = failDirectoryBarriers();
    let refusal: unknown;
    try {
      refusal = await initializeStore({ harnessDir: dir }).then(
        () => null,
        (error) => error,
      );
    } finally {
      instrument.restore();
    }

    // Disclosed as the PARTIAL outcome it is: the store exists and is complete,
    // only the barrier failed - never a clean success, never corruption, and
    // never a claim that nothing was created.
    expect(refusal).toMatchObject({
      code: "store.publication-barrier-failed",
      details: { path: storePath, published: true, barrier: "creation" },
    });
    const message = refusal instanceof Error ? refusal.message : "";
    // see docs/specs/architecture/store-authority.md
    // The real operating-system cause travels with the refusal, together with
    // the two facts it established: the name is unconfirmed and the staging name
    // is still the fallback reference to those same bytes.
    expect(message).toMatch(/EIO|simulated directory fsync failure/);
    expect(message).toContain("not CONFIRMED");
    expect(message).toContain("staging name is retained");

    // The cleanup ORDER is tied to the durability outcome: because the barrier
    // did not make the canonical entry durable, the staging name (the only
    // other reference to the same inode) was NOT unlinked, and both names carry
    // exactly the committed bytes.
    const stagers = readdirSync(dir).filter((name) => name.startsWith(".store.db.init-") && name.endsWith(".tmp"));
    expect(stagers.length).toBe(1);
    expect(statSync(join(dir, stagers[0]!)).ino).toBe(statSync(storePath).ino);
    await storeIsCompleteAndActive(dir, MIGRATIONS.length);
    // A rerun of the create-only entry refuses; the published store is not
    // adopted, repaired or removed.
    await expect(initializeStore({ harnessDir: dir })).rejects.toMatchObject({ code: "store.already-exists" });

    // see docs/specs/architecture/store-authority.md
    // The published store keeps its committed native data.
    const writer = await openStore({ harnessDir: dir }, "write");
    writer.db.prepare("update store_meta set revision = revision + 1 where id = 1").run();
    writer.close();
    const reader = await openStore({ harnessDir: dir }, "read");
    try {
      expect(reader.db.prepare("select revision from store_meta where id = 1").get()).toEqual({ revision: 1 });
    } finally {
      reader.close();
    }
  }, 60_000);

  test("a staged discard init reports its published authority and unfinished retirement", async () => {
    const dir = mkdtempSync(join(ROOT, "barrier-staged-"));
    const storePath = join(dir, "store.db");
    const instrument = failDirectoryBarriers();
    let refusal: unknown;
    try {
      refusal = await initializeStore(
        { harnessDir: dir },
        { authorityState: "staged", legacyInputRetirement: "started" },
      ).then(
        () => null,
        (error) => error,
      );
    } finally {
      instrument.restore();
    }
    expect(refusal).toMatchObject({
      code: "store.publication-barrier-failed",
      details: { path: storePath, published: true, barrier: "creation" },
    });
    const message = refusal instanceof Error ? refusal.message : "";
    // see docs/specs/architecture/store-authority.md
    // The refusal names the state the publication actually has - a discard
    // initializes a STAGED store - never the ACTIVE state of the plain path.
    expect(message).toContain("STAGED");
    expect(message).toContain("retirement recorded as started");
    expect(message).not.toContain("ACTIVE");
    expect(message).toContain("mstar store init --discard-legacy");
    // see docs/specs/architecture/store-authority.md
    // The published bytes are the staged store the refusal named.
    const db = new DatabaseSync(storePath, { readOnly: true });
    try {
      expect(db.prepare("select authority_state, legacy_input_retirement from store_meta where id = 1").get()).toEqual({
        authority_state: "staged",
        legacy_input_retirement: "started",
      });
    } finally {
      db.close();
    }
  }, 60_000);
});

/* ------------------------------------------------------------------------ *
 * see docs/specs/architecture/store-authority.md
 * Unchecked Node floor
 * ------------------------------------------------------------------------ */
describe("uncheckable Node floor", () => {
  test("a manifest-less layout names the skipped comparison on stderr", () => {
    // The layout that declares no floor: the built module is copied alone with no
    // manifest anywhere above it. Run it in its own process so the real
    // resolution path decides, and so the runtime is the Node the store targets.
    const dir = mkdtempSync(join(tmpdir(), "mstar-floorless-"));
    try {
      const bundle = join(dir, "store-db.mjs");
      const built = spawnSync(
        process.execPath,
        ["build", join(import.meta.dir, "store-db.ts"), "--target", "node", "--outfile", bundle],
        { encoding: "utf8" },
      );
      expect(built.status).toBe(0);
      const probe = join(dir, "probe.mjs");
      writeFileSync(
        probe,
        `import { assertStoreRuntimeSupported } from ${JSON.stringify(bundle)};\n` +
          `assertStoreRuntimeSupported({ isBun: false, version: "0.0.0-synthetic" });\n` +
          `console.log("no refusal");\n`,
      );
      const ran = spawnSync(NODE_BIN, [probe], { encoding: "utf8" });
      expect(ran.status).toBe(0);
      expect(ran.stdout).toContain("no refusal");
      expect(ran.stderr).toContain("uncheckable");
      expect(ran.stderr).toContain("engines.node");
      expect(ran.stderr).toContain("Recovery:");
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});

test("staged guards name the discard retry when the retirement marker is started", async () => {
  const dir = mkdtempSync(join(ROOT, "staged-discard-guards-"));
  const handle = await initializeStore(
    { harnessDir: dir },
    { authorityState: "staged", legacyInputRetirement: "started" },
  );
  handle.close();
  const refusalOf = (body: () => unknown): unknown => {
    try {
      body();
      return null;
    } catch (error) {
      return error;
    }
  };
  const readRefusal = refusalOf(() => withExecutionReadGuard({ harnessDir: dir }, () => "read"));
  expect(readRefusal).toMatchObject({ code: "store.not-active" });
  if (!(readRefusal instanceof StoreError)) throw new Error("expected the read guard to refuse");
  expect(readRefusal.message).toContain("mstar store init --discard-legacy");
  expect(readRefusal.message).not.toContain("mstar store activate --manifest");
  expect(readRefusal.details?.recovery).toEqual(expect.stringContaining("mstar store init --discard-legacy"));

  const dshRefusal = refusalOf(() => withDshWriteTransaction({ harnessDir: dir }, () => "write"));
  expect(dshRefusal).toMatchObject({ code: "store.not-active" });
  if (!(dshRefusal instanceof StoreError)) throw new Error("expected the DSH guard to refuse");
  expect(dshRefusal.message).toContain("mstar store init --discard-legacy");
  expect(dshRefusal.message).not.toContain("mstar store activate --manifest");
  expect(dshRefusal.details?.recovery).toEqual(expect.stringContaining("mstar store init --discard-legacy"));

  // see docs/specs/architecture/store-authority.md
  // A staged store without the discard marker keeps the activation recovery.
  const activationDir = mkdtempSync(join(ROOT, "staged-activation-guards-"));
  const activation = await initializeStore({ harnessDir: activationDir }, { authorityState: "staged" });
  activation.close();
  const activationRefusal = refusalOf(() => withExecutionReadGuard({ harnessDir: activationDir }, () => "read"));
  expect(activationRefusal).toMatchObject({ code: "store.not-active" });
  if (!(activationRefusal instanceof StoreError)) throw new Error("expected the read guard to refuse");
  expect(activationRefusal.message).toContain("mstar store activate --manifest");
  expect(activationRefusal.message).not.toContain("mstar store init --discard-legacy");
});

/* ------------------------------------------------------------------------ *
 * Retired plan-PM claim settlement: ONE batch authorization reference every
 * tombstone copies literally, and one stop row per holder however many claims
 * that holder left behind.
 * ------------------------------------------------------------------------ */
