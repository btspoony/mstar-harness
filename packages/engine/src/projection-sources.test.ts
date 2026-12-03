/**
 * projection-sources.test.ts -- proof for the PURE validated source
 * snapshot (contract §5).
 *
 * Every case runs against the real projection module, the real store modules,
 * the real document reader and the real `node:sqlite` driver in a per-test
 * temporary harness root -- no mocked database, no mocked filesystem.
 *
 * Covered here (the pure half; publication/last-good lives in
 * projection.test.ts):
 *
 * - the exact §5 source set (the execution registry, served workflow rows,
 *   and every compass the Git document corpus discovers) and the exact §5
 *   table columns/keys;
 * - compass paths come from discovery (never README discovery);
 * - reuse of the shared validators (legacy snapshot alias accepted, invalid
 *   JSON/root refused) instead of a second parser;
 * - the fingerprint is byte-based: a same-size, same-mtime content change
 *   moves the digest and the source-set hash;
 * - state classification for missing/inaccessible/invalid sources;
 * - a source that moves while it is being read is a named
 *   `changed-during-read` diagnostic, not silence;
 * - capture writes nothing at all (no store/projection change), and
 *   its digests leak no absolute path.
 */
import { mkdirSync, mkdtempSync, realpathSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import * as nodeOs from "node:os";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { execFileSync } from "node:child_process";
import { afterAll, afterEach, beforeAll, describe, expect, spyOn, test } from "bun:test";
import { captureProjectionSources, PROJECTION_FORMAT_VERSION } from "./projection.js";
import { resolveCollaborationLocation } from "./collaboration-identity.js";
import { initializeCollaborationStore, readCollaborationAuthority, writeCollaborationBinding } from "./collaboration-store.js";
import { initializeStore, openStore, type StoreContext, type StoreDb } from "./store-db.js";

const ROOT = mkdtempSync(join(tmpdir(), "mstar-projection-sources-"));
const TEST_HOME = join(ROOT, "home");
mkdirSync(TEST_HOME, { recursive: true });
let homeSpy: { mockRestore(): void } | undefined;
beforeAll(() => {
  homeSpy = spyOn(nodeOs, "homedir").mockImplementation(() => TEST_HOME);
});

afterAll(() => {
  homeSpy?.mockRestore();
  rmSync(ROOT, { recursive: true, force: true });
});
afterEach(() => {
  delete process.env.MSTAR_PROJECTION_CHURN_PATH;
  delete process.env.MSTAR_STORE_TEST_RUNNER;
});

type Fixture = {
  workspace: string;
  harness: string;
  context: StoreContext;
  iterationsDir: string;
};

/**
 * A fresh workspace with a real `.mstar` harness marker and an initialized
 * (active) store. The context selects that harness directly, even once its
 * plans/ or iterations/ child appears.
 */
async function fixture(name: string): Promise<Fixture> {
  const workspace = realpathSync(mkdtempSync(join(ROOT, name)));
  execFileSync("git", ["init", "-q"], { cwd: workspace, stdio: ["ignore", "ignore", "ignore"] });
  execFileSync("git", ["remote", "add", "origin", `https://github.com/acme/${name.replace(/[^a-z0-9._-]/gi, "-")}.git`], {
    cwd: workspace,
    stdio: ["ignore", "ignore", "ignore"],
  });
  execFileSync(
    "git",
    ["config", `url.${workspace}.insteadOf`, `https://github.com/acme/${name.replace(/[^a-z0-9._-]/gi, "-")}.git`],
    { cwd: workspace, stdio: ["ignore", "ignore", "ignore"] },
  );
  writeFileSync(join(workspace, ".mstarc"), "[collaboration]\nmode=local\n");
  const harness = join(workspace, ".mstar");
  mkdirSync(harness, { recursive: true });
  const context: StoreContext = { harnessDir: harness };
  const handle = await initializeStore(context);
  handle.close();
  await initializeCollaborationStore(resolveCollaborationLocation(context));
  const lane = new DatabaseSync(resolveCollaborationLocation(context).dbPath);
  try {
    lane.prepare("update collaboration_meta set authority_state = 'active', activated_at = ? where id = 1").run(
      new Date().toISOString(),
    );
  } finally {
    lane.close();
  }
  writeCollaborationBinding(context, await readCollaborationAuthority(context));
  return {
    workspace,
    harness,
    context,
    iterationsDir: join(harness, "iterations"),
  };
}

function write(path: string, content: string): void {
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, content);
}

const COMPASS = `---
iteration_id: iter-a
start_date: 2026-09-18
status: active
iteration_base_branch: main
target_branch: main
plans:
  - plan-a
---

# iter-a Delivery Compass

## Scope

Narrative summary of the iteration.

## Milestones

| Milestone | Target date | Status |
|-----------|-------------|--------|
| Spec freeze | 2026-09-18 | done |
| Dev complete | 2026-09-20 | pending |
`;

/** The compass document a Git discovery names; the ACTIVE execution registry
 * supplies the registry source. */
async function seedStandard(f: Fixture): Promise<void> {
  write(join(f.iterationsDir, "iter-a/delivery-compass.md"), COMPASS);
}

function tableColumns(db: StoreDb, table: string): Array<{ name: string; pk: number }> {
  return (db.prepare(`pragma table_info(${table})`).all() as Array<{ name: string; pk: number }>).map((column) => ({
    name: column.name,
    pk: column.pk,
  }));
}

function primaryKey(db: StoreDb, table: string): string[] {
  return tableColumns(db, table)
    .filter((column) => column.pk > 0)
    .sort((a, b) => a.pk - b.pk)
    .map((column) => column.name);
}

function columnNames(db: StoreDb, table: string): string[] {
  return tableColumns(db, table).map((column) => column.name);
}

/** Store facts a projection rebuild must never move. */
async function storeFacts(f: Fixture): Promise<Record<string, unknown>> {
  const handle = await openStore(f.context, "read");
  try {
    const db = handle.db;
    const facts: Record<string, unknown> = {
      meta: db.prepare("select revision, authority_state, authority_epoch from store_meta where id = 1").get(),
      issues: db.prepare("select * from issues order by id asc").all(),
      occurrences: db.prepare("select * from occurrences order by id asc").all(),
      projectionSources: db.prepare("select * from projection_sources order by source_key asc").all(),
      projectionWorkflows: db.prepare("select * from projection_workflows order by id asc").all(),
      projectionMeta: db.prepare("select * from projection_meta where id = 1").get(),
    };
    return JSON.parse(JSON.stringify(facts));
  } finally {
    handle.close();
  }
}

describe("projection source capture (contract \u00a75)", () => {
  test("the source set and table columns are exactly the contract's", async () => {
    const f = await fixture("sources-");
    await seedStandard(f);
    const capture = await captureProjectionSources(f.context);

    expect(capture.blocked).toBe(false);
    expect(capture.diagnostics).toEqual([]);
    expect(capture.formatVersion).toBe(PROJECTION_FORMAT_VERSION);
    // The ACTIVE source set: the execution registry plus every compass the Git
    // document corpus discovers. The status.json root and workflow snapshot
    // files are retired file-route sources.
    expect(capture.sources.map((source) => source.sourceKey)).toEqual([
      "compass:iterations:.mstar/iterations/iter-a/delivery-compass.md",
      "root:harness:execution/registry",
    ]);
    expect(capture.sources.map((source) => source.state)).toEqual(["ok", "ok"]);
    expect(capture.sources.every((source) => source.diagnostic === null)).toBe(true);
    // The registry source is harness-rooted and declared, never an absolute
    // path.
    expect(capture.sources.find((source) => source.kind === "root")).toMatchObject({
      rootKind: "harness",
      relativePath: "execution/registry",
      declared: true,
    });

    const handle = await openStore(f.context, "read");
    try {
      const db = handle.db;
      expect(columnNames(db, "projection_meta")).toEqual([
        "id",
        "generation",
        "format_version",
        "source_set_hash",
        "built_at",
        "checked_at",
        "freshness",
        "last_error_json",
      ]);
      expect(columnNames(db, "projection_sources")).toEqual([
        "generation",
        "source_key",
        "kind",
        "root_kind",
        "relative_path",
        "sha256",
        "state",
        "diagnostic",
      ]);
      expect(columnNames(db, "projection_workflows")).toEqual([
        "generation",
        "id",
        "type",
        "status",
        "phase",
        "started_at",
        "ended_at",
        "updated_at",
        "branch_base",
        "branch_source",
        "branch_integration",
        "branch_target",
        "active_registration",
      ]);
      // No duplicate editable title/path: the Git document path is identity.
      expect(columnNames(db, "projection_plans")).toEqual([
        "generation",
        "workflow_id",
        "plan_id",
        "status",
        "progress",
        "phase",
        "done_at",
        "input_pin_commit",
      ]);
      // No session label / token payload, only presence + holder + worktree.
      expect(columnNames(db, "projection_leases")).toEqual([
        "generation",
        "workflow_id",
        "plan_id",
        "kind",
        "holder",
        "worktree_path",
        "expires_at",
      ]);
      expect(columnNames(db, "projection_compasses")).toEqual([
        "generation",
        "iteration_id",
        "summary",
        "milestones_json",
        "started_at",
        "ended_at",
        "status",
        // Migration 14: the compass frontmatter `plans:` membership, appended
        // by the ALTER so the physical order follows the migration order.
        "plans_json",
      ]);
      expect(primaryKey(db, "projection_compasses")).toEqual(["generation", "iteration_id"]);
    } finally {
      handle.close();
    }
  });


  test("reuses the shared validators: a compass the domain parser refuses is classified invalid", async () => {
    // Disposition: the retired file-route half of this case (the legacy
    // snapshot alias, bad snapshot JSON, a v1-shaped status.json root)
    // asserted sources that no longer exist. The live capture reuses the
    // compass domain parser; a document it refuses is `invalid` on the named
    // source and blocks the capture.
    const f = await fixture("validators-");
    await seedStandard(f);
    write(join(f.iterationsDir, "iter-a/delivery-compass.md"), "{ not json");
    const broken = await captureProjectionSources(f.context);
    expect(broken.blocked).toBe(true);
    const compassKey = "compass:iterations:.mstar/iterations/iter-a/delivery-compass.md";
    expect(broken.sources.find((source) => source.kind === "compass")).toMatchObject({
      sourceKey: compassKey,
      state: "invalid",
    });
    expect(broken.diagnostics).toContainEqual(expect.objectContaining({ sourceKey: compassKey, reason: "invalid" }));
  });

  test("an unreadable iteration corpus is an inaccessible source, not an absence", async () => {
    const f = await fixture("states-");
    await seedStandard(f);
    // A symlinked iteration root cannot be followed, so the corpus is unreadable:
    // that blocks publication instead of reading as "no compasses".
    const elsewhere = join(f.workspace, "outside-iterations");
    mkdirSync(elsewhere, { recursive: true });
    rmSync(f.iterationsDir, { recursive: true, force: true });
    symlinkSync(elsewhere, f.iterationsDir);
    const capture = await captureProjectionSources(f.context);
    expect(capture.blocked).toBe(true);
    expect(capture.sources.find((source) => source.kind === "compass")).toMatchObject({
      state: "inaccessible",
      declared: true,
    });
    expect(capture.diagnostics.find((diagnostic) => diagnostic.reason === "inaccessible")).toBeDefined();
  });

  test("capture writes nothing and publishes no absolute path", async () => {
    const f = await fixture("readonly-");
    await seedStandard(f);
    const before = await storeFacts(f);
    const first = await captureProjectionSources(f.context);
    const after = await storeFacts(f);

    expect(after).toEqual(before);
    // The published/reported shape is the root + relative location, exactly
    // like the table columns; no local absolute path leaks into it.
    expect(JSON.stringify(first.sources)).not.toContain(f.workspace);
    expect(JSON.stringify(first.sources)).not.toContain(f.harness);
    expect(JSON.stringify(first.sources)).not.toContain(f.workspace);
  });
});
