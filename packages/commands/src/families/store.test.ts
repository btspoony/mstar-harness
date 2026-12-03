import { expect, beforeAll, afterAll, spyOn, test } from "bun:test";
import { execFileSync } from "node:child_process";
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import * as nodeOs from "node:os";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { z } from "zod";
import { DatabaseSync } from "node:sqlite";
import {
  ACTIVATION_PROTOCOL_VERSION,
  COLLABORATION_MIGRATIONS,
  WORKFLOW_SNAPSHOT_FILE,
  activateStore,
  applyStoreMigration,
  initializeCollaborationStore,
  initializeStore,
  planStoreMigration,
  listIssues,
  MIGRATIONS,
  migrationChecksum,
  openStore,
  readCollaborationBinding,
  readLegacyRetirement,
  resolveCollaborationLocation,
  SCHEMA_VERSION_TABLE_SQL,
  writeCollaborationBinding,
} from "@mstar-harness/engine";
import type { InvocationContext } from "../types.js";
import { executeCommand, getCommandDefinitions } from "../definitions.js";
import { getStoreCommandDefinitions } from "../index.js";


type EngineManifest = { engines?: { node?: string } };
// Repo manifest read at runtime: no test pins the runtime floor, and
// package.json stays the sole version authority.
const engineManifest = JSON.parse(
  readFileSync(join(import.meta.dir, "..", "..", "..", "engine", "package.json"), "utf8"),
) as EngineManifest;
const LANE_CURRENT_VERSION = COLLABORATION_MIGRATIONS[COLLABORATION_MIGRATIONS.length - 1]!.version;
const LANE_LEDGER_VERSIONS = COLLABORATION_MIGRATIONS.map(({ version }) => version);
const declaredNodeFloor = (engineManifest.engines?.node ?? "").replace(/^>=\s*/, "").trim();
const floorMajor = Number.parseInt(declaredNodeFloor.split(".")[0]!, 10);
/** Injected current runtime: at/above the declared floor. */
const atOrAboveRuntime = `${floorMajor + 1}.0.0`;
/** Injected below-floor runtime: the floor major minus one, minor/patch zeroed. */
const belowFloorRuntime = `${floorMajor - 1}.0.0`;


const LANE_HOME = mkdtempSync(join(tmpdir(), "mstar-store-command-home-"));
let laneHomeSpy: { mockRestore(): void } | undefined;
beforeAll(() => {
  laneHomeSpy = spyOn(nodeOs, "homedir").mockImplementation(() => LANE_HOME);
});
afterAll(() => {
  laneHomeSpy?.mockRestore();
  rmSync(LANE_HOME, { recursive: true, force: true });
});

let repoSequence = 0;

function identify(root: string): void {
  if (!existsSync(join(root, ".git"))) execFileSync("git", ["init", "-q", "-b", "main"], { cwd: root });
  writeFileSync(join(root, ".mstarc"), `[collaboration]\nmode=local\nrepo_id=fixture-${repoSequence++}\n`);
}

function legacyWorkspace(harness: string): void {
  const workflowId = "upgrade-fixture-workflow";
  const workflowDir = join(harness, "workflows", workflowId);
  mkdirSync(workflowDir, { recursive: true });
  writeFileSync(join(harness, "status.json"), JSON.stringify({
    version: 2,
    updated_at: "2026-10-04",
    workflows: [{ id: workflowId, type: "plan", started_at: "2026-10-04", dir: `workflows/${workflowId}` }],
  }));
  writeFileSync(join(workflowDir, WORKFLOW_SNAPSHOT_FILE), JSON.stringify({
    schema_version: 1,
    id: workflowId,
    type: "plan",
    status: "running",
    started_at: "2026-10-04",
    updated_at: "2026-10-04",
    delivery_kind: "development",
    project: "_default",
    branch: { source: "feature/upgrade-fixture", target: "main" },
    plans: [{ id: `${workflowId}-plan`, title: "Upgrade fixture", file: "plan.md", status: "Todo", metadata: {} }],
  }));
}

function invocation(cwd: string): InvocationContext {
  const messages: string[] = [];
  return {
    cwd,
    controlRoot: join(cwd, ".mstar"),
    versions: { engine: null, cli: null, plugin: null, host: null, platform: null },
    signal: new AbortController().signal,
    effects: {
      async readInput() { return ""; },
      async spawn() { return { exitCode: 1, signal: null, stdout: "", stderr: "" }; },
      async startDashboard() { throw new Error("not available in this command family"); },
      async openBrowser() { throw new Error("not available in this command family"); },
      writeStderr(message) { messages.push(message); },
    },
  };
}

async function protectedStoreState(harness: string) {
  const store = await openStore({ harnessDir: harness }, "read");
  try {
    const schema = z.array(z.object({
      type: z.string(), name: z.string(), tbl_name: z.string(), sql: z.string().nullable(),
    })).parse(store.db.prepare(
      "select type, name, tbl_name, sql from sqlite_schema where name not like 'sqlite_%' order by type, name",
    ).all());
    // Capture every stored surface, including registry, inputs, operations,
    // sessions, claims, authority metadata and migration records, not counts.
    const tables = Object.fromEntries(schema.filter(({ type }) => type === "table").map(({ name }) => [
      name,
      store.db.prepare(`select * from "${name.replaceAll('"', '""')}"`).all(),
    ]));
    return { schemaVersion: store.schemaVersion, schema, tables };
  } finally {
    store.close();
  }
}

test("store.upgrade discovers the canonical project harness and imports its legacy workflow without attestation", async () => {
  const root = mkdtempSync(join(tmpdir(), "mstar-store-upgrade-command-"));
  try {
    execFileSync("git", ["init", "-q", "-b", "main"], { cwd: root });
    identify(root);
    const harness = join(root, ".mstar");
    mkdirSync(harness, { recursive: true });
    legacyWorkspace(harness);
    const definition = getStoreCommandDefinitions().find(({ id }) => id === "store.upgrade");
    if (definition === undefined) throw new Error("missing store.upgrade definition");
    const result = await definition.execute(definition.input.parse({ operator: "fixture-operator" }), invocation(root));
    expect(result.status).toBe("ok");
    if (result.status === "ok") expect(result.data).toMatchObject({ verdict: "upgraded", authorityState: "active", imported: 1 });
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test("store.upgrade records and replays under the caller's --operation id", async () => {
  const root = mkdtempSync(join(tmpdir(), "mstar-store-upgrade-operation-"));
  try {
    execFileSync("git", ["init", "-q", "-b", "main"], { cwd: root });
    identify(root);
    const harness = join(root, ".mstar");
    mkdirSync(harness, { recursive: true });
    legacyWorkspace(harness);
    const definition = getStoreCommandDefinitions().find(({ id }) => id === "store.upgrade");
    if (definition === undefined) throw new Error("missing store.upgrade definition");
    const upgrade = (operation: string) =>
      definition.execute(definition.input.parse({ harness, operator: "fixture-operator", operation }), invocation(root));

    const first = await upgrade("caller-owned-operation");
    expect(first.status).toBe("ok");
    if (first.status !== "ok") throw new Error(`expected the upgrade to succeed: ${first.message}`);

    const operations = () => {
      const store = new DatabaseSync(join(harness, "store.db"));
      try {
        return store.prepare("select operation_id from store_operations order by rowid").all()
          .map((row) => String((row as { operation_id?: unknown }).operation_id));
      } finally {
        store.close();
      }
    };
    const recorded = operations()
    expect(recorded.length).toBeGreaterThan(0);
    expect(recorded.every((id) => id.startsWith("caller-owned-operation"))).toBe(true);

    const replay = await upgrade("caller-owned-operation");
    expect(replay.status).toBe("ok");
    expect(operations()).toEqual(recorded);

    const changedRequest = await definition.execute(
      definition.input.parse({
        harness,
        operator: "fixture-operator",
        operation: "caller-owned-operation",
        ackSkipWorkflow: ["upgrade-fixture-workflow"],
      }),
      invocation(root),
    );
    expect(changedRequest).toMatchObject({ status: "refused", code: "execution.operation-conflict" });
    expect(operations()).toEqual(recorded);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test("store.upgrade replays its committed execution half when a retry adds --ack-skip-dsh", async () => {
  const root = mkdtempSync(join(tmpdir(), "mstar-store-upgrade-dsh-ack-replay-"));
  try {
    identify(root);
    const harness = join(root, ".mstar");
    mkdirSync(harness, { recursive: true });
    legacyWorkspace(harness);
    const workflowDir = join(harness, "workflows", "upgrade-fixture-workflow");
    writeFileSync(join(workflowDir, "agent-flow-ids.jsonl"), '{"id":"accepted","d":"digest"}\nmalformed\n');
    const definition = getStoreCommandDefinitions().find(({ id }) => id === "store.upgrade");
    if (definition === undefined) throw new Error("missing store.upgrade definition");
    const upgrade = (extra: Record<string, unknown>) =>
      definition.execute(definition.input.parse({ harness, operator: "fixture-operator", operation: "replayed-operation", ...extra }), invocation(root));

    const refused = await upgrade({});
    expect(refused).toMatchObject({ status: "refused", code: "store.upgrade-dsh-source-refused" });

    const recovered = await upgrade({ ackSkipDsh: ["dsh-ledger:upgrade-fixture-workflow"] });
    expect(recovered.status).toBe("ok");
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test("store.upgrade refuses a malformed --operation before it touches the schema", async () => {
  const root = mkdtempSync(join(tmpdir(), "mstar-store-upgrade-bad-operation-"));
  try {
    identify(root);
    const harness = join(root, ".mstar");
    mkdirSync(harness, { recursive: true });
    legacyWorkspace(harness);
    const definition = getStoreCommandDefinitions().find(({ id }) => id === "store.upgrade");
    if (definition === undefined) throw new Error("missing store.upgrade definition");

    const refused = await definition.execute(
      definition.input.parse({ harness, operator: "fixture-operator", operation: "import 1" }),
      invocation(root),
    );
    expect(refused).toMatchObject({ status: "refused", code: "coordination.invalid-input", exitCode: 1 });
    expect(existsSync(join(harness, "store.db"))).toBe(false);
    const accepted = await definition.execute(
      definition.input.parse({ harness, operator: "fixture-operator", operation: "import-1" }),
      invocation(root),
    );
    expect(accepted.status).toBe("ok");
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test("store.upgrade names the required operator input before writing", async () => {
  const root = mkdtempSync(join(tmpdir(), "mstar-store-upgrade-missing-operator-"));
  try {
    const definition = getStoreCommandDefinitions().find(({ id }) => id === "store.upgrade");
    if (definition === undefined) throw new Error("missing store.upgrade definition");
    const result = await definition.execute(definition.input.parse({ harness: join(root, ".mstar") }), invocation(root));
    expect(result).toMatchObject({ status: "usage", message: "--operator is required" });
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test("a store usage refusal carries the shared factory metadata and keeps its code", async () => {
  const root = mkdtempSync(join(tmpdir(), "mstar-store-usage-shape-"));
  try {
    const definition = getStoreCommandDefinitions().find(({ id }) => id === "store.upgrade");
    if (definition === undefined) throw new Error("missing store.upgrade definition");
    const result = await definition.execute(definition.input.parse({ harness: join(root, ".mstar") }), invocation(root));
    expect(result).toMatchObject({ status: "usage", code: "usage", exitCode: 2 });
    if (result.status !== "usage") throw new Error("expected usage envelope");
    expect(result.message.split("\n")[0]).toBe("--operator is required");
    expect(result.details).toMatchObject({
      helpRoute: "mstar store upgrade --help",
      recovery: "Run mstar store upgrade --help and correct the flagged input. Owning skill: mstar-conventions.",
    });
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test("a store engine refusal keeps its code, exit 1 and message through the factory", async () => {
  const root = mkdtempSync(join(tmpdir(), "mstar-store-refused-shape-"));
  try {
    const definition = getStoreCommandDefinitions().find(({ id }) => id === "store.init");
    if (definition === undefined) throw new Error("missing store.init definition");
    const harness = join(root, ".mstar");
    mkdirSync(harness, { recursive: true });
    // An existing store makes `store.init` refuse from the engine (exit 1).
    const seeded = await initializeStore({ harnessDir: harness });
    seeded.close();
    const result = await definition.execute(definition.input.parse({ harness }), invocation(root));
    expect(result).toMatchObject({ status: "refused", code: "store.already-exists", exitCode: 1 });
    if (result.status === "ok" || result.status === "usage") throw new Error(`expected a refusal, got ${result.status}`);
    expect(result.message.split("\n")[0]).not.toContain("Help:");
    expect(result.message).toContain("Help: mstar store init --help");
    expect(result.details).toMatchObject({ helpRoute: "mstar store init --help" });
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

for (const legacySurface of ["status.json", "workflows/workflow-only/snapshot.json"] as const) {
  test(`store.init refuses legacy ${legacySurface} without creating a store`, async () => {
    const root = mkdtempSync(join(tmpdir(), "mstar-store-init-legacy-"));
    const harness = join(root, ".mstar");
    const historicalPath = join(harness, ...legacySurface.split("/"));
    const historicalBytes = Buffer.from('{"historical":"preserve exactly"}\n');
    try {
      mkdirSync(join(historicalPath, ".."), { recursive: true });
      writeFileSync(historicalPath, historicalBytes);
      const definition = getStoreCommandDefinitions().find(({ id }) => id === "store.init");
      if (definition === undefined) throw new Error("missing store.init definition");
      const result = await definition.execute(definition.input.parse({ harness }), invocation(root));

      expect(result).toMatchObject({ status: "refused", code: "store.already-exists", exitCode: 1 });
      if (result.status === "ok" || result.status === "usage") throw new Error(`expected a refusal, got ${result.status}`);
      expect(result.message).toContain(historicalPath);
      expect(result.message).toContain("mstar harness scaffold");
      expect(result.message).toContain("mstar store init");
      expect(result.message).toContain("mstar store upgrade");
      expect(existsSync(join(harness, "store.db"))).toBe(false);
      expect(readFileSync(historicalPath)).toEqual(historicalBytes);
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });
}

async function pendingDiscardRecovery(root: string): Promise<{
  harness: string;
  epoch: number;
  manifestPath: string;
  attestationPath: string;
  context: { harnessDir: string };
}> {
  identify(root);
  const harness = join(root, ".mstar");
  mkdirSync(harness, { recursive: true });
  const registerPath = join(harness, "projects", "_default", "residuals.json");
  mkdirSync(dirname(registerPath), { recursive: true });
  writeFileSync(
    registerPath,
    JSON.stringify({
      entries: {
        "plan-alpha": [{
          id: "R1", title: "Legacy finding", severity: "high", impact: "it broke", acceptance: "fixed",
          source: "qc1.md", scope: "plan", decision: "defer", owner: "pm", target: "next-iteration",
          tracking: "issue", source_plan: "plan-1", registered_at: "2026-09-01",
        }],
      },
    }),
  );
  mkdirSync(join(harness, "iterations", "iter-one"), { recursive: true });
  writeFileSync(
    join(harness, "iterations", "README.md"),
    "# Iterations\n\n| Iteration | Path | Description | Status |\n|-----------|------|-------------|--------|\n" +
      "| `iter-one` | `iter-one/` | First iteration | `active` |\n",
  );
  writeFileSync(join(harness, "iterations", "iter-one", "delivery-compass.md"), "# iter-one compass\n");
  writeFileSync(join(harness, "status.json"), '{"version":2,"workflows":[]}\n');

  const context = { harnessDir: harness };
  await initializeCollaborationStore(resolveCollaborationLocation(context));
  (await initializeStore(context)).close();
  const staged = await openStore(context, "write");
  try {
    staged.db.prepare("update store_meta set authority_state = 'staged' where id = 1").run();
  } finally {
    staged.close();
  }
  const manifest = await planStoreMigration(context);
  const applied = await applyStoreMigration(context, manifest);
  expect(applied.catalogApplied).toBe(false);
  const attestationPath = join(root, "attestation.json");
  const attestation = {
    version: ACTIVATION_PROTOCOL_VERSION,
    attestedAt: "2026-10-04T04:00:00Z",
    operator: { actor: "fixture-operator", authorizationRef: "fixture-authorization" },
    consumers: [{
      entryId: "coordinator-cli", kind: "coordinator" as const,
      entrypoint: "packages/cli/src/index.ts", runtime: "node" as const, runtimeVersion: atOrAboveRuntime,
      version: "0.0.0-synthetic", current: true, disposition: "reloaded" as const,
    }],
    stoppedSessions: [],
  };
  writeFileSync(attestationPath, JSON.stringify(attestation));
  const activation = await activateStore(context, applied, attestation);
  expect(activation.replayed).toBe(false);
  const storePath = join(harness, "store.db");
  for (const suffix of ["", "-wal", "-shm", "-journal"]) rmSync(`${storePath}${suffix}`, { force: true });
  const manifestPath = join(root, "migration.json");
  writeFileSync(manifestPath, JSON.stringify(manifest));
  return { harness, epoch: activation.epoch, manifestPath, attestationPath, context };
}

test("store init --discard-legacy retires inputs through the ledger and the same manifest finishes the pending delta", async () => {
  const root = mkdtempSync(join(tmpdir(), "mstar-store-init-discard-"));
  try {
    const { harness, epoch, manifestPath, attestationPath, context } = await pendingDiscardRecovery(root);
    const plain = await executeCommand("store.init", { harness }, invocation(root));
    expect(plain).toMatchObject({ status: "refused", code: "store.already-exists" });
    if (plain.status !== "ok" && plain.status !== "usage") {
      expect(plain.message).toContain("legacy catalog data exists at");
    }

    const discarded = await executeCommand("store.init", { harness, discardLegacy: true }, invocation(root));
    expect(discarded.status, discarded.status !== "ok" ? JSON.stringify(discarded) : "").toBe("ok");
    if (discarded.status !== "ok") throw new Error("expected the discard initialization to succeed");
    const data = discarded.data as {
      discardedInputs: Array<{ kind: string; from: string; to: string; sha256: string }>;
      resumed: boolean;
      executionRowsRestored: number;
      authorityState: string;
    };
    expect(data.resumed).toBe(false);
    expect(data.executionRowsRestored).toBe(0);
    expect(data.authorityState).toBe("active");
    expect(data.discardedInputs.map((entry) => entry.kind).sort()).toEqual([
      "iteration-index",
      "project-register",
      "status",
    ]);
    const retiredRoot = join(harness, "retired-legacy", String(epoch));
    for (const entry of data.discardedInputs) {
      expect(existsSync(entry.from)).toBe(false);
      expect(existsSync(entry.to)).toBe(true);
      expect(entry.to.startsWith(retiredRoot)).toBe(true);
      expect(entry.sha256).toMatch(/^[0-9a-f]{64}$/);
    }
    const byKind = new Map(data.discardedInputs.map((entry) => [entry.kind, entry]));
    const archivedIndex = readFileSync(byKind.get("iteration-index")!.to, "utf8");
    expect(archivedIndex).toContain("# Iterations");
    expect(archivedIndex).toContain("| `iter-one` |");
    const archivedRegister = JSON.parse(readFileSync(byKind.get("project-register")!.to, "utf8")) as {
      entries?: Record<string, Array<{ id?: string; severity?: string }>>;
    };
    expect(archivedRegister.entries?.["plan-alpha"]?.[0]).toMatchObject({ id: "R1", severity: "high" });
    const archivedStatus = JSON.parse(readFileSync(byKind.get("status")!.to, "utf8")) as { version?: number };
    expect(archivedStatus.version).toBe(2);

    const ledger = await readLegacyRetirement(context);
    expect(ledger.map((row) => row.kind).sort()).toEqual(["iteration-index", "project-register", "status"]);
    expect(ledger.every((row) => row.state === "moved" && row.movedAt !== null && row.cause === null)).toBe(true);
    const store = await openStore(context, "read");
    try {
      expect(store.db.prepare("select authority_state from store_meta where id = 1").get()).toEqual({
        authority_state: "active",
      });
    } finally {
      store.close();
    }

    const activateInput = { harness, manifest: manifestPath, operator: "fixture-operator", attestation: attestationPath };
    const resumedActivation = await executeCommand("store.activate", activateInput, invocation(root));
    expect(resumedActivation.status, resumedActivation.status !== "ok" ? JSON.stringify(resumedActivation) : "").toBe("ok");
    const deltaSize = (JSON.parse(readFileSync(manifestPath, "utf8")) as {
      catalog: { entities: Array<{ kind: string }> };
    }).catalog.entities.filter((entity) => entity.kind !== "project").length;
    const catalog = await openStore(context, "read");
    try {
      const row = catalog.db.prepare("select count(*) as n from catalog_entities").get();
      expect(row !== null && typeof row === "object" && "n" in row ? row.n : -1).toBe(deltaSize);
    } finally {
      catalog.close();
    }
    const again = await executeCommand("store.activate", activateInput, invocation(root));
    expect(again.status, again.status !== "ok" ? JSON.stringify(again) : "").toBe("ok");
    if (again.status !== "ok") throw new Error("expected the same-manifest replay to succeed");
    expect((again.data as { replayed: boolean }).replayed).toBe(true);
    const reread = await openStore(context, "read");
    try {
      const row = reread.db.prepare("select count(*) as n from catalog_entities").get();
      expect(row !== null && typeof row === "object" && "n" in row ? row.n : -1).toBe(deltaSize);
    } finally {
      reread.close();
    }
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test("store init --discard-legacy resumes a partial retirement and reports the full list", async () => {
  const root = mkdtempSync(join(tmpdir(), "mstar-store-init-discard-resume-"));
  try {
    const { harness, epoch, context } = await pendingDiscardRecovery(root);
    const blocker = join(harness, "retired-legacy", String(epoch), "iterations");
    mkdirSync(dirname(blocker), { recursive: true });
    writeFileSync(blocker, "blocked");

    const partial = await executeCommand("store.init", { harness, discardLegacy: true }, invocation(root));
    expect(partial).toMatchObject({ status: "refused", code: "store.upgrade-state-changed" });
    if (partial.status !== "ok" && partial.status !== "usage") {
      expect(partial.details).toMatchObject({ reason: "discard-legacy-retirement-incomplete" });
      const details = partial.details as { moved: Array<{ kind: string }>; remaining: Array<{ kind: string }> };
      expect(details.moved.map((entry) => entry.kind).sort()).toEqual(["project-register", "status"]);
      expect(details.remaining.map((entry) => entry.kind)).toEqual(["iteration-index"]);
    }
    const stagedStore = await openStore(context, "read");
    try {
      expect(stagedStore.db.prepare("select authority_state from store_meta where id = 1").get()).toEqual({
        authority_state: "staged",
      });
    } finally {
      stagedStore.close();
    }

    const movedStatus = (partial.details as { moved: Array<{ kind: string; toPath: string }> }).moved.find(
      (entry) => entry.kind === "status",
    )!;
    const statusBytes = readFileSync(movedStatus.toPath);
    rmSync(movedStatus.toPath, { force: true });
    const archiveMissing = await executeCommand("store.init", { harness, discardLegacy: true }, invocation(root));
    expect(archiveMissing).toMatchObject({ status: "refused", code: "store.upgrade-state-changed" });
    if (archiveMissing.status !== "ok" && archiveMissing.status !== "usage") {
      expect(archiveMissing.details).toMatchObject({ reason: "discard-legacy-archive-missing" });
    }
    const stillStaged = await openStore(context, "read");
    try {
      expect(stillStaged.db.prepare("select authority_state from store_meta where id = 1").get()).toEqual({
        authority_state: "staged",
      });
    } finally {
      stillStaged.close();
    }
    mkdirSync(dirname(movedStatus.toPath), { recursive: true });
    writeFileSync(movedStatus.toPath, statusBytes);

    rmSync(blocker, { force: true });
    const resumed = await executeCommand("store.init", { harness, discardLegacy: true }, invocation(root));
    expect(resumed.status, resumed.status !== "ok" ? JSON.stringify(resumed) : "").toBe("ok");
    if (resumed.status !== "ok") throw new Error("expected the resumed retirement to succeed");
    const data = resumed.data as {
      discardedInputs: Array<{ kind: string }>;
      resumed: boolean;
      authorityState: string;
      executionRowsRestored: number;
    };
    expect(data.resumed).toBe(true);
    expect(data.authorityState).toBe("active");
    expect(data.executionRowsRestored).toBe(0);
    expect(data.discardedInputs.map((entry) => entry.kind).sort()).toEqual([
      "iteration-index",
      "project-register",
      "status",
    ]);
    const ledger = await readLegacyRetirement(context);
    expect(ledger.every((row) => row.state === "moved")).toBe(true);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test("store init --discard-legacy removes its fresh staged store when retirement fails before any ledger row", async () => {
  const root = mkdtempSync(join(tmpdir(), "mstar-store-init-discard-preflight-"));
  try {
    const { harness, epoch, context } = await pendingDiscardRecovery(root);
    const occupied = join(harness, "retired-legacy", String(epoch), "status.json");
    mkdirSync(dirname(occupied), { recursive: true });
    writeFileSync(occupied, "occupied");

    const refused = await executeCommand("store.init", { harness, discardLegacy: true }, invocation(root));
    expect(refused).toMatchObject({ status: "refused", code: "store.upgrade-state-changed" });
    if (refused.status !== "ok" && refused.status !== "usage") {
      expect(refused.details).toMatchObject({ reason: "discard-legacy-destination-occupied" });
    }
    expect(existsSync(join(harness, "store.db"))).toBe(false);
    expect(existsSync(join(harness, "iterations", "README.md"))).toBe(true);

    rmSync(occupied, { force: true });
    const retried = await executeCommand("store.init", { harness, discardLegacy: true }, invocation(root));
    expect(retried.status, retried.status !== "ok" ? JSON.stringify(retried) : "").toBe("ok");
    if (retried.status !== "ok") throw new Error("expected the retry to succeed");
    const data = retried.data as { resumed: boolean; discardedInputs: unknown[] };
    expect(data.resumed).toBe(false);
    expect(data.discardedInputs).toHaveLength(3);
    const store = await openStore(context, "read");
    try {
      expect(store.db.prepare("select authority_state from store_meta where id = 1").get()).toEqual({
        authority_state: "active",
      });
    } finally {
      store.close();
    }
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test("store init --discard-legacy resumes a staged store published before the first ledger row", async () => {
  const root = mkdtempSync(join(tmpdir(), "mstar-store-init-discard-crash-window-"));
  try {
    const { harness, context } = await pendingDiscardRecovery(root);
    (await initializeStore(context, { authorityState: "staged", legacyInputRetirement: "started" })).close();
    expect(await readLegacyRetirement(context)).toEqual([]);

    const resumed = await executeCommand("store.init", { harness, discardLegacy: true }, invocation(root));
    expect(resumed.status, resumed.status !== "ok" ? JSON.stringify(resumed) : "").toBe("ok");
    if (resumed.status !== "ok") throw new Error("expected the crash-window retry to succeed");
    const data = resumed.data as { resumed: boolean; discardedInputs: unknown[]; authorityState: string };
    expect(data.resumed).toBe(true);
    expect(data.authorityState).toBe("active");
    expect(data.discardedInputs).toHaveLength(3);
    const ledger = await readLegacyRetirement(context);
    expect(ledger.every((row) => row.state === "moved")).toBe(true);
    const store = await openStore(context, "read");
    try {
      expect(store.db.prepare("select authority_state, legacy_input_retirement from store_meta where id = 1").get()).toEqual({
        authority_state: "active",
        legacy_input_retirement: "complete",
      });
    } finally {
      store.close();
    }
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test("store activate refuses a started legacy-input retirement until the discard completes", async () => {
  const root = mkdtempSync(join(tmpdir(), "mstar-store-activate-discard-gate-"));
  try {
    const { harness, context, manifestPath, attestationPath } = await pendingDiscardRecovery(root);
    (await initializeStore(context, { authorityState: "staged", legacyInputRetirement: "started" })).close();
    expect(await readLegacyRetirement(context)).toEqual([]);

    const activateInput = { harness, manifest: manifestPath, operator: "fixture-operator", attestation: attestationPath };
    const blocked = await executeCommand("store.activate", activateInput, invocation(root));
    expect(blocked).toMatchObject({ status: "refused", code: "store.activation-blocked" });
    if (blocked.status !== "ok" && blocked.status !== "usage") {
      expect(blocked.details).toMatchObject({ reason: "discard-legacy-pending" });
      expect(blocked.message).toContain("mstar store init --discard-legacy");
    }
    const staged = await openStore(context, "read");
    try {
      expect(staged.db.prepare("select authority_state, legacy_input_retirement from store_meta where id = 1").get()).toEqual({
        authority_state: "staged",
        legacy_input_retirement: "started",
      });
      expect(staged.db.prepare("select count(*) as n from catalog_entities").get()).toEqual({ n: 0 });
    } finally {
      staged.close();
    }

    const discard = await executeCommand("store.init", { harness, discardLegacy: true }, invocation(root));
    expect(discard.status, discard.status !== "ok" ? JSON.stringify(discard) : "").toBe("ok");
    const deltaSize = (JSON.parse(readFileSync(manifestPath, "utf8")) as {
      catalog: { entities: Array<{ kind: string }> };
    }).catalog.entities.filter((entity) => entity.kind !== "project").length;
    const activated = await executeCommand("store.activate", activateInput, invocation(root));
    expect(activated.status, activated.status !== "ok" ? JSON.stringify(activated) : "").toBe("ok");
    const catalog = await openStore(context, "read");
    try {
      const row = catalog.db.prepare("select count(*) as n from catalog_entities").get();
      expect(row !== null && typeof row === "object" && "n" in row ? row.n : -1).toBe(deltaSize);
    } finally {
      catalog.close();
    }
    const replay = await executeCommand("store.activate", activateInput, invocation(root));
    expect(replay.status, replay.status !== "ok" ? JSON.stringify(replay) : "").toBe("ok");
    if (replay.status !== "ok") throw new Error("expected the replay to succeed");
    expect((replay.data as { replayed: boolean }).replayed).toBe(true);
    const reread = await openStore(context, "read");
    try {
      const row = reread.db.prepare("select count(*) as n from catalog_entities").get();
      expect(row !== null && typeof row === "object" && "n" in row ? row.n : -1).toBe(deltaSize);
    } finally {
      reread.close();
    }
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test("store init --discard-legacy creates no store when the legacy input layout is unusable", async () => {
  const root = mkdtempSync(join(tmpdir(), "mstar-store-init-discard-preflight-layout-"));
  try {
    const { harness } = await pendingDiscardRecovery(root);
    const projects = join(harness, "projects");
    const registerPath = join(projects, "_default", "residuals.json");
    const registerBytes = readFileSync(registerPath);
    rmSync(projects, { recursive: true, force: true });
    writeFileSync(projects, "not a directory");

    const refused = await executeCommand("store.init", { harness, discardLegacy: true }, invocation(root));
    expect(refused).toMatchObject({ status: "refused", code: "store.upgrade-state-changed" });
    if (refused.status !== "ok" && refused.status !== "usage") {
      expect(refused.details).toMatchObject({ reason: "discard-legacy-preflight-failed" });
    }
    expect(existsSync(join(harness, "store.db"))).toBe(false);

    rmSync(projects, { force: true });
    mkdirSync(join(projects, "_default"), { recursive: true });
    writeFileSync(registerPath, registerBytes);
    const retried = await executeCommand("store.init", { harness, discardLegacy: true }, invocation(root));
    expect(retried.status, retried.status !== "ok" ? JSON.stringify(retried) : "").toBe("ok");
    if (retried.status !== "ok") throw new Error("expected the retry to succeed");
    const data = retried.data as { resumed: boolean; discardedInputs: unknown[] };
    expect(data.resumed).toBe(false);
    expect(data.discardedInputs).toHaveLength(3);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test("store init --discard-legacy refuses an inapplicable state before any write", async () => {
  const root = mkdtempSync(join(tmpdir(), "mstar-store-init-discard-refused-"));
  try {
    identify(root);
    const harness = join(root, ".mstar");
    mkdirSync(join(harness, "iterations"), { recursive: true });
    const indexPath = join(harness, "iterations", "README.md");
    writeFileSync(indexPath, "# Iterations\n");
    const result = await executeCommand("store.init", { harness, discardLegacy: true }, invocation(root));
    expect(result).toMatchObject({ status: "refused", code: "store.upgrade-state-changed" });
    if (result.status !== "ok" && result.status !== "usage") {
      expect(result.message).toContain("--discard-legacy");
      expect(result.details).toMatchObject({ reason: "discard-legacy-not-applicable" });
    }
    expect(existsSync(join(harness, "store.db"))).toBe(false);
    expect(existsSync(indexPath)).toBe(true);
    expect(readFileSync(indexPath, "utf8")).toContain("# Iterations");

    (await initializeStore({ harnessDir: harness })).close();
    const activeStore = await executeCommand("store.init", { harness, discardLegacy: true }, invocation(root));
    expect(activeStore).toMatchObject({ status: "refused", code: "store.upgrade-state-changed" });
    if (activeStore.status !== "ok" && activeStore.status !== "usage") {
      expect(activeStore.details).toMatchObject({ reason: "discard-legacy-not-applicable" });
    }
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test("default registration removes only staged protocol faces and keeps independent restore/export", () => {
  const definitions = getCommandDefinitions();
  const ids = new Set(definitions.map(({ id }) => id));
  expect(ids.has("store.safe-upgrade")).toBe(false);
  for (const verb of ["preview", "apply", "activate", "retire", "abort"]) {
    expect(ids.has(`store.execution.${verb}`)).toBe(false);
  }
  expect(ids.has("store.execution.restore-preview")).toBe(true);
  expect(ids.has("store.execution.restore")).toBe(true);
  expect(ids.has("store.execution.export")).toBe(true);
});

test("a held retired schema-8 claim refuses without mutation and settles on the same public command's attested retry", async () => {
  const root = mkdtempSync(join(tmpdir(), "mstar-store-upgrade-retired-claim-"));
  try {
    identify(root);
    const harness = join(root, ".mstar");
    mkdirSync(harness, { recursive: true });
    const workflowId = "retired-claim-workflow";
    const planId = `${workflowId}-plan`;
    const sessionId = "retired-plan-holder";
    const worktreePath = join(root, "wt-retired");
    const workingBranch = `feature/${planId}`;
    const businessPlan = { id: planId, title: "Retired claim plan", file: `${planId}.md`, status: "InProgress" };
    const workflowState = {
      schema_version: 1, id: workflowId, type: "plan", status: "running",
      started_at: "2026-10-04", updated_at: "2026-10-04",
      delivery_kind: "development", branch: { source: workingBranch, target: "main" },
    };
    const prepared = {
      qa_gate: "mandatory", findings_cleanup: "allow-residual",
      prepared_by: "host-coord", prepared_at: "2026-10-04T00:00:00Z",
    };
    // Reconstruct the ACTUAL schema-8 store from the owning engine's own
    // migration SQL: versions 1..8 applied verbatim, so the historical
    // execution_sessions (plan-pm seat), execution_leases and
    // execution_integration_leases exist exactly as migration 8 left them, and
    // the attested retry below applies migrations 9..11 — including the
    // retirement normalize — against true history rather than a demolished
    // schema-11 file.
    const db = new DatabaseSync(join(harness, "store.db"));
    db.exec("pragma foreign_keys=on");
    db.exec("begin immediate");
    db.exec(SCHEMA_VERSION_TABLE_SQL);
    for (const migration of MIGRATIONS.slice(0, 8)) {
      db.exec(migration.sql);
      db.prepare("insert into schema_version(version, name, checksum, applied_at) values (?, ?, ?, ?)").run(
        migration.version,
        migration.name,
        migrationChecksum(migration),
        "2026-10-04T00:00:00.000Z",
      );
    }
    db.exec("commit");
    db.close();
    const initialized = await openStore({ harnessDir: harness }, "write");
    try {
      initialized.db.prepare("update execution_meta set authority_state = 'active' where id = 1").run();
      // Historical FK order: workflow, registry/business row, then identities
      // and claims. Retirement is keyed by this actual workflow/session pair.
      initialized.db.prepare(
        "insert into execution_workflows(workflow_id, revision, state_json, created_at, updated_at) values (?, 1, ?, ?, ?)",
      ).run(workflowId, JSON.stringify(workflowState), "2026-10-04", "2026-10-04");
      initialized.db.prepare("insert into execution_registry(workflow_id, entry_json) values (?, ?)").run(
        workflowId,
        JSON.stringify({ id: workflowId, type: "plan", started_at: "2026-10-04", dir: `workflows/${workflowId}` }),
      );
      initialized.db.prepare(
        "insert into execution_plans(workflow_id, plan_id, revision, ordinal, state_json, coordination_json) values (?, ?, 1, 0, ?, ?)",
      ).run(workflowId, planId, JSON.stringify(businessPlan), JSON.stringify({
        revision: 1,
        prepared,
        session: { session_id: sessionId, session_file: join(root, "plan-pm.json"), bound_at: "2026-10-04T00:00:00Z" },
      }));
      initialized.db.prepare(
        "insert into execution_sessions(workflow_id, role, session_id, plan_id, epoch, revision, state, bound_at) " +
          "values (?, 'coordinator', 'host-coord', null, 1, 1, 'active', '2026-10-04T00:00:00Z')",
      ).run(workflowId);
      initialized.db.prepare(
        "insert into execution_sessions(workflow_id, role, session_id, plan_id, epoch, revision, state, bound_at) " +
          "values (?, 'plan-pm', ?, ?, 1, 1, 'suspended', '2026-10-04T00:00:00Z')",
      ).run(workflowId, sessionId, planId);
      initialized.db.prepare(
        "insert into execution_leases(workflow_id, plan_id, revision, owner_epoch, lease_json) values (?, ?, 1, 1, ?)",
      ).run(workflowId, planId, JSON.stringify({
        holder: sessionId, holder_session_id: sessionId, holder_role: "plan-pm",
        claimed_at: "2026-10-04T00:00:00Z",
        worktree_path: worktreePath, working_branch: workingBranch, status: "held",
      }));
      initialized.db.prepare(
        "insert into execution_integration_leases(workflow_id, revision, owner_epoch, lease_json) values (?, 1, 1, ?)",
      ).run(workflowId, JSON.stringify({
        holder: sessionId, plan_id: planId, claimed_at: "2026-10-04T00:30:00Z",
        source_branch: workingBranch, target_branch: "main", status: "held",
      }));
    } finally {
      initialized.close();
    }

    const before = await protectedStoreState(harness);
    expect(before.schemaVersion).toBe(8);
    // Without an attestation the upgrade GENERATES the operator document
    // (I-000297); the Bun test runtime is never an admissible attested
    // consumer, so this commands-level run refuses with the named cause and
    // the installed-Node-CLI recovery — the documented escape, not a dead end.
    const refused = await executeCommand("store.upgrade", { harness, operator: "fixture-operator" }, invocation(root));
    expect(refused).toMatchObject({ status: "refused", code: "store.attestation-invalid", exitCode: 1 });
    expect(refused.status === "ok" ? undefined : refused.message).toContain("the running process is Bun");
    expect(refused.status === "ok" ? undefined : (refused.details as { recovery?: string }).recovery)
      .toContain("mstar store upgrade --operator <name>");
    expect(await protectedStoreState(harness)).toEqual(before);

    // The same protected store also witnesses the public file-input boundary:
    // none of these caller mistakes may start the schema cutover.
    const malformedPath = join(root, "malformed-attestation.json");
    writeFileSync(malformedPath, "{");
    const malformedBytes = readFileSync(malformedPath);
    for (const attestation of ["attestation.json", join(root, "absent-attestation.json"), malformedPath]) {
      const invalid = await executeCommand("store.upgrade", {
        harness, operator: "fixture-operator", attestation,
      }, invocation(root));
      expect(invalid).toMatchObject({ status: "usage", code: "usage", exitCode: 2 });
      expect(await protectedStoreState(harness)).toEqual(before);
    }
    expect(readFileSync(malformedPath)).toEqual(malformedBytes);

    // Every invalid document reaches the real engine validator through the
    // store command's absolute-file transport; none may start the cutover.
    const validAttestation = {
      version: 1,
      attestedAt: "2026-10-04T04:00:00Z",
      operator: { actor: "fixture-operator", authorizationRef: "fixture-authorization" },
      consumers: [{
        entryId: "coordinator-cli", kind: "coordinator" as const,
        entrypoint: "packages/cli/src/index.ts", runtime: "node" as const, runtimeVersion: atOrAboveRuntime,
        // Synthetic carried plugin version, not a release number.
        version: "0.0.0-synthetic", current: true, disposition: "reloaded" as const,
      }],
      stoppedSessions: [{ sessionId, host: "omp", state: "stopped" as const }],
    };
    const nonCoordinator = {
      ...validAttestation,
      consumers: [{ ...validAttestation.consumers[0]!, kind: "cli" as const }],
    };
    const multipleCurrent = {
      ...validAttestation,
      consumers: [
        ...validAttestation.consumers,
        { ...validAttestation.consumers[0]!, entryId: "second-current" },
      ],
    };
    const credentialMarker = "synthetic-secret-marker-do-not-disclose-9f3b";
    const invalidDocuments: unknown[] = [
      { ...validAttestation, operator: { ...validAttestation.operator, actor: "   " } },
      { ...validAttestation, attestedAt: "not-an-instant" },
      { ...validAttestation, consumers: [{ ...validAttestation.consumers[0]!, runtimeVersion: belowFloorRuntime }] },
      { ...validAttestation, consumers: [{ ...validAttestation.consumers[0]!, current: false }] },
      multipleCurrent,
      nonCoordinator,
      { ...validAttestation, sessionCredential: credentialMarker },
      { ...validAttestation, consumers: [{ ...validAttestation.consumers[0]!, sessionCredential: credentialMarker }] },
    ];
    const attestationPath = join(root, "attestation.json");
    for (const invalidDocument of invalidDocuments) {
      writeFileSync(attestationPath, JSON.stringify(invalidDocument));
      const invalid = await executeCommand("store.upgrade", {
        harness, operator: "fixture-operator", attestation: attestationPath,
      }, invocation(root));
      expect(invalid.status).toBe("refused");
      expect(JSON.stringify(invalid)).not.toContain(credentialMarker);
      expect(await protectedStoreState(harness)).toEqual(before);
    }
    // The same actual consumer accepts the corrected proof after all failures.
    writeFileSync(attestationPath, JSON.stringify(validAttestation));
    const attestationBytes = readFileSync(attestationPath);
    const result = await executeCommand("store.upgrade", {
      harness, operator: "fixture-operator", attestation: attestationPath,
    }, invocation(root));
    expect(result.status, result.status !== "ok" ? JSON.stringify(result) : "").toBe("ok");
    expect(readFileSync(attestationPath)).toEqual(attestationBytes);

    const store = await openStore({ harnessDir: harness }, "read");
    try {
      // The attested retry applies every pending migration of this build.
      expect(store.schemaVersion).toBe(MIGRATIONS.length);
      expect(store.db.prepare("select name from sqlite_schema where type = 'table' and name = 'execution_leases'").get()).toBeUndefined();
      expect(store.db.prepare("select * from execution_sessions where workflow_id = ? and session_id = ?").get(workflowId, sessionId)).toBeUndefined();
      expect(store.db.prepare("select * from execution_sessions where workflow_id = ?").all(workflowId)).toEqual([{
        workflow_id: workflowId, role: "coordinator", session_id: "host-coord",
        epoch: 1, revision: 1, state: "active", bound_at: "2026-10-04T00:00:00Z",
      }]);
      const plan = z.object({ revision: z.number(), state_json: z.string(), coordination_json: z.string() }).parse(
        store.db.prepare(
          "select revision, state_json, coordination_json from execution_plans where workflow_id = ? and plan_id = ?",
        ).get(workflowId, planId),
      );
      expect(plan.revision).toBe(1);
      expect(JSON.parse(plan.state_json)).toEqual({
        ...businessPlan, metadata: { worktree_path: worktreePath, working_branch: workingBranch },
      });
      expect(JSON.parse(plan.coordination_json)).toEqual({ prepared });
      const workflow = z.object({ state_json: z.string() }).parse(
        store.db.prepare("select state_json from execution_workflows where workflow_id = ?").get(workflowId),
      );
      expect(JSON.parse(workflow.state_json)).toEqual(workflowState);
      expect(store.db.prepare("select * from execution_registry where workflow_id = ?").get(workflowId))
        .toEqual(before.tables.execution_registry[0]);
      const claim = z.object({ revision: z.number(), owner_epoch: z.number(), lease_json: z.string() }).parse(
        store.db.prepare(
          "select revision, owner_epoch, lease_json from execution_integration_leases where workflow_id = ?",
        ).get(workflowId),
      );
      expect(claim.revision).toBe(2);
      expect(claim.owner_epoch).toBe(1);
      expect(JSON.parse(claim.lease_json)).toEqual({
        holder: sessionId, plan_id: planId, claimed_at: "2026-10-04T00:30:00Z",
        source_branch: workingBranch, target_branch: "main", status: "released",
        prior_holder: sessionId, released_by: "store-upgrade",
        // The supplied document's own authorizationRef, copied verbatim.
        released_at: "2026-10-04T04:00:00Z", release_reason: "fixture-authorization",
      });
      for (const table of ["execution_lease_cutover", "execution_session_cutover", "execution_integration_cutover"]) {
        expect(store.db.prepare("select name from sqlite_schema where type = 'table' and name = ?").get(table)).toBeUndefined();
      }
    } finally {
      store.close();
    }
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test("a report destination is create-only: an existing file is never truncated, even by the read-only plan verb", async () => {
  const root = mkdtempSync(join(tmpdir(), "mstar-store-report-"));
  try {
    identify(root);
    const harness = join(root, ".mstar");
    mkdirSync(harness, { recursive: true });
    legacyWorkspace(harness);
    const destination = join(root, "operator-file.json");
    writeFileSync(destination, "operator bytes\n");
    const definition = getStoreCommandDefinitions().find(({ id }) => id === "store.migrate");
    if (definition === undefined) throw new Error("missing store.migrate definition");
    const result = await definition.execute(definition.input.parse({ harness, out: destination }), invocation(root));
    expect(result.status).toBe("ok");
    if (result.status !== "ok") throw new Error("expected the preview to succeed");
    expect(result.data).toMatchObject({ manifestFile: null, reportError: { code: "store.report-not-published" } });
    expect(readFileSync(destination, "utf8")).toBe("operator bytes\n");
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

function writeV1Lane(root: string): string {
  const context = { harnessDir: join(root, ".mstar"), checkoutRoot: root };
  const location = resolveCollaborationLocation(context);
  mkdirSync(dirname(location.dbPath), { recursive: true, mode: 0o700 });
  const db = new DatabaseSync(location.dbPath);
  try {
    db.exec(SCHEMA_VERSION_TABLE_SQL);
    const v1 = COLLABORATION_MIGRATIONS[0]!;
    db.exec(v1.sql);
    db.prepare("insert into schema_version(version, name, checksum, applied_at) values (?, ?, ?, ?)").run(
      v1.version,
      v1.name,
      migrationChecksum(v1),
      "2026-11-21T00:00:00.000Z",
    );
    db.prepare(
      "insert into collaboration_meta(id, repository_key, mode, store_id, authority_state, authority_epoch, revision, " +
        "catalog_revision, created_at, activated_at) values (1, ?, 'local', 'v1-store', 'active', 1, 1, 0, ?, ?)",
    ).run(location.repoKey, "2026-11-21T00:00:00.000Z", "2026-11-21T00:00:00.000Z");
    db.prepare(
      "insert into issues(id, project_id, title, kind, severity, disposition, impact, acceptance, created_at, updated_at, " +
        "identity_key) values ('I-000001', 'proj-issues', 'Retained v1 finding', 'bug', 'high', 'open', 'i', 'a', ?, ?, 'v1-key')",
    ).run("2026-11-21T00:00:00.000Z", "2026-11-21T00:00:00.000Z");
  } finally {
    db.close();
  }
  chmodSync(location.dbPath, 0o600);
  writeCollaborationBinding(context, { repoKey: location.repoKey, mode: "local", storeId: "v1-store", epoch: 1 });
  return location.dbPath;
}

test("store.upgrade advances an admitted v1 collaboration lane and replays without losing history", async () => {
  const root = mkdtempSync(join(tmpdir(), "mstar-store-upgrade-v1-lane-"));
  try {
    execFileSync("git", ["init", "-q", "-b", "main"], { cwd: root });
    identify(root);
    const harness = join(root, ".mstar");
    mkdirSync(harness, { recursive: true });
    const lanePath = writeV1Lane(root);
    const definition = getStoreCommandDefinitions().find(({ id }) => id === "store.upgrade");
    if (definition === undefined) throw new Error("missing store.upgrade definition");
    const upgrade = (operator: string) =>
      definition.execute(definition.input.parse({ harness, operator }), invocation(root));

    const first = await upgrade("fixture-operator");
    expect(first.status).toBe("ok");
    if (first.status !== "ok") throw new Error(`expected the upgrade to succeed: ${first.message}`);
    expect(first.data).toMatchObject({
      verdict: "upgraded",
      relocation: { phase: "done", sourceStoreId: "v1-store", sourceEpoch: 1, entityCount: 0, linkCount: 0 },
      collaboration: { version: 1, fromVersion: LANE_CURRENT_VERSION, toVersion: LANE_CURRENT_VERSION, issuesBackfilled: 0 },
    });
    expect(v1LaneState(lanePath)).toEqual({ versions: LANE_LEDGER_VERSIONS, issueRef: true, issues: 1 });

    const replay = await upgrade("fixture-operator");
    expect(replay.status).toBe("ok");
    if (replay.status !== "ok") throw new Error(`expected the replay to succeed: ${replay.message}`);
    expect(replay.data).toMatchObject({
      relocation: { phase: "done" },
      collaboration: { fromVersion: LANE_CURRENT_VERSION, toVersion: LANE_CURRENT_VERSION, issuesBackfilled: 0 },
    });

    const listed = await listIssues({ harnessDir: harness, checkoutRoot: root }, { disposition: "open" });
    expect(listed.items).toHaveLength(1);
    expect(listed.items[0]).toMatchObject({ id: "I-000001", title: "Retained v1 finding", projectId: "proj-issues" });
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

function v1LaneState(dbPath: string): { versions: number[]; issueRef: boolean; issues: number } {
  const db = new DatabaseSync(dbPath);
  try {
    const versions = (db.prepare("select version from schema_version order by version").all() as Array<{ version?: unknown }>)
      .map((row) => (typeof row.version === "number" ? row.version : -1));
    const columns = (db.prepare("pragma table_info(issues)").all() as Array<{ name?: unknown }>)
      .map((row) => row.name);
    const count = db.prepare("select count(*) as n from issues").get() as { n?: unknown } | undefined;
    return { versions, issueRef: columns.includes("issue_ref"), issues: typeof count?.n === "number" ? count.n : -1 };
  } finally {
    db.close();
  }
}

test("store.upgrade refuses a v1 lane this checkout is not bound to and leaves it untouched", async () => {
  const root = mkdtempSync(join(tmpdir(), "mstar-store-upgrade-stale-binding-"));
  try {
    execFileSync("git", ["init", "-q", "-b", "main"], { cwd: root });
    identify(root);
    const harness = join(root, ".mstar");
    mkdirSync(harness, { recursive: true });
    const dbPath = writeV1Lane(root);
    const context = { harnessDir: harness, checkoutRoot: root };
    const location = resolveCollaborationLocation(context);
    const untouched = { versions: [1], issueRef: false, issues: 1 };
    expect(v1LaneState(dbPath)).toEqual(untouched);

    writeCollaborationBinding(context, {
      repoKey: location.repoKey,
      mode: "local",
      storeId: "superseded-store",
      epoch: 4,
    });

    const definition = getStoreCommandDefinitions().find(({ id }) => id === "store.upgrade");
    if (definition === undefined) throw new Error("missing store.upgrade definition");
    const upgrade = () =>
      definition.execute(definition.input.parse({ harness, operator: "fixture-operator" }), invocation(root));

    const stale = await upgrade();
    expect(stale).toMatchObject({ status: "refused", code: "collaboration.stale-binding", exitCode: 1 });
    expect(v1LaneState(dbPath)).toEqual(untouched);

    rmSync(join(harness, "collaboration-binding.json"), { force: true });
    const unbound = await upgrade();
    expect(unbound).toMatchObject({ status: "refused", code: "collaboration.stale-binding", exitCode: 1 });
    expect(v1LaneState(dbPath)).toEqual(untouched);

    writeCollaborationBinding(context, { repoKey: location.repoKey, mode: "local", storeId: "v1-store", epoch: 1 });
    const owned = await upgrade();
    expect(owned.status).toBe("ok");
    if (owned.status !== "ok") throw new Error(`expected the owned upgrade to succeed: ${owned.message}`);
    expect(owned.data).toMatchObject({
      relocation: { phase: "done" },
      collaboration: { version: 1, fromVersion: LANE_CURRENT_VERSION, toVersion: LANE_CURRENT_VERSION, issuesBackfilled: 0 },
    });
    expect(v1LaneState(dbPath)).toEqual({ versions: LANE_LEDGER_VERSIONS, issueRef: true, issues: 1 });
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test("store.init names the executable adopt recovery for a replacement checkout of a published authority", async () => {
  const root = mkdtempSync(join(tmpdir(), "mstar-store-init-adopt-"));
  const repoId = `fixture-adopt-${String(Date.now())}`;
  try {
    const publisher = join(root, "publisher");
    const replacement = join(root, "replacement");
    for (const dir of [publisher, replacement]) {
      mkdirSync(dir, { recursive: true });
      execFileSync("git", ["init", "-q", "-b", "main"], { cwd: dir });
      writeFileSync(join(dir, ".mstarc"), `[collaboration]\nmode=local\nrepo_id=${repoId}\n`);
      mkdirSync(join(dir, ".mstar"), { recursive: true });
    }
    const storeInit = getStoreCommandDefinitions().find(({ id }) => id === "store.init");
    const adopt = getStoreCommandDefinitions().find(({ id }) => id === "store.collaboration.adopt");
    if (storeInit === undefined || adopt === undefined) throw new Error("missing store.init/store.collaboration.adopt definitions");
    const harnessOf = (dir: string): string => join(dir, ".mstar");
    const initAt = (dir: string) => storeInit.execute(storeInit.input.parse({ harness: harnessOf(dir) }), invocation(dir));

    expect((await initAt(publisher)).status).toBe("ok");
    const bound = readCollaborationBinding({ harnessDir: harnessOf(publisher), checkoutRoot: publisher });
    if (bound === null) throw new Error("store.init recorded no collaboration binding");
    const storeId = bound.storeId;

    const refused = await initAt(replacement);
    expect(refused).toMatchObject({ status: "refused", code: "collaboration.stale-binding", exitCode: 1 });
    if (refused.status === "ok") throw new Error("expected the unbound init to refuse");
    const details: unknown = refused.details;
    const recovery =
      details !== null && typeof details === "object" && "recovery" in details && typeof details.recovery === "string"
        ? details.recovery
        : "";
    expect(recovery).toContain("mstar store collaboration adopt --harness <abs> --expect-store <store-id>");
    expect(recovery).not.toContain("starts a new checkout for the other repository");
    expect(existsSync(join(harnessOf(replacement), "store.db"))).toBe(false);

    const adopted = await adopt.execute(
      adopt.input.parse({ harness: harnessOf(replacement), expectStore: storeId, out: join(root, "adopt-receipt.json") }),
      invocation(replacement),
    );
    expect(adopted.status).toBe("ok");
    expect(await initAt(replacement)).toMatchObject({ status: "ok" });
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test("store.upgrade advances a combined source's execution schema before directing to the cutover", async () => {
  const root = mkdtempSync(join(tmpdir(), "mstar-store-upgrade-combined-"));
  try {
    identify(root);
    const harness = join(root, ".mstar");
    mkdirSync(harness, { recursive: true });
    const initialized = await initializeStore({ harnessDir: harness, checkoutRoot: root });
    initialized.db
      .prepare(
        "insert into issues(id, project_id, title, kind, severity, disposition, impact, acceptance, created_at, updated_at, " +
          "identity_key) values ('I-000001', '_default', 'Combined source finding', 'bug', 'high', 'open', 'i', 'a', ?, ?, 'combined-key')",
      )
      .run("2026-11-21T00:00:00.000Z", "2026-11-21T00:00:00.000Z");
    initialized.close();

    rewindToReleasedSchema(harness);
    // A store rewound from THIS build carries a projection table created
    // without the retired `branch_integration` member (the rewind only deletes
    // version rows; it cannot restore a dropped column). The upgrade must
    // succeed against that shape — the conditional migration-25 pre-step drops
    // nothing it does not find.
    const before = new DatabaseSync(join(harness, "store.db"));
    try {
      expect((before.prepare("pragma table_info(projection_workflows)").all() as Array<{ name?: string }>)
        .map((column) => column.name)).not.toContain("branch_integration");
    } finally {
      before.close();
    }

    const definition = getStoreCommandDefinitions().find(({ id }) => id === "store.upgrade");
    if (definition === undefined) throw new Error("missing store.upgrade definition");
    const upgrade = () => definition.execute(definition.input.parse({ harness, operator: "fixture-operator" }), invocation(root));

    const refused = await upgrade();
    expect(refused).toMatchObject({ status: "refused", code: "collaboration.cutover-required", exitCode: 1 });
    if (refused.status !== "refused") throw new Error("expected the cutover refusal");
    expect(refused.message).toContain("The execution schema now stands at version");
    expect(refused.message).toContain("store.schema-unsupported");
    expect(refused.message).toContain("refuses this store as `store.schema-unsupported` even after the cutover");
    expect(refused.message).toContain("Complete the cutover ladder with this newer build");

    const store = await openStore({ harnessDir: harness }, "read");
    try {
      expect(store.schemaVersion).toBe(MIGRATIONS[MIGRATIONS.length - 1]!.version);
      // The missing-column shape is already the cut's end state.
      expect((store.db.prepare("pragma table_info(projection_workflows)").all() as Array<{ name?: string }>)
        .map((column) => column.name)).not.toContain("branch_integration");
    } finally {
      store.close();
    }
    const planned = await executeCommand("store.collaboration.plan", { harness }, invocation(root));
    expect(planned.status, planned.status !== "ok" ? JSON.stringify(planned) : "").toBe("ok");
    if (planned.status === "ok" && planned.data !== null && typeof planned.data === "object" && "source" in planned.data) {
      const source: unknown = planned.data.source;
      expect(source !== null && typeof source === "object" && "schemaVersion" in source ? source.schemaVersion : undefined)
        .toBe(MIGRATIONS[MIGRATIONS.length - 1]!.version);
    }
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

function rewindToReleasedSchema(harness: string): void {
  const fenceVersion = MIGRATIONS.find((migration) => migration.name === "collaboration-cutover-fence")!.version;
  const effortVersion = MIGRATIONS.find((migration) => migration.name === "milestone-effort-sessions")!.version;
  const rewind = new DatabaseSync(join(harness, "store.db"));
  try {
    rewind.prepare("delete from schema_version where version >= ?").run(fenceVersion);
    rewind.exec("drop table collaboration_cutover; drop table execution_collaboration_intents;");
    // v24 tables are recreated by its own migration; a rewind must remove them
    // or the re-apply fails on an existing table.
    // see docs/specs/architecture/store-authority.md
    rewind.exec(
      "drop table if exists catalog_relocation;" +
        "drop table if exists legacy_input_retirement;" +
        "drop table if exists execution_collaboration_intents_legacy;" +
        "drop table if exists catalog_project_identity_legacy;" +
        "alter table store_meta drop column legacy_input_retirement;",
    );
    if (effortVersion >= fenceVersion) {
      rewind.exec(
        "alter table project_milestones add column target text; alter table project_milestones drop column effort_sessions;",
      );
    }
  } finally {
    rewind.close();
  }
}

function recoveryOf(envelope: { details?: unknown }): string {
  const details = envelope.details;
  return details !== null && typeof details === "object" && "recovery" in details && typeof details.recovery === "string"
    ? details.recovery
    : "";
}

test("store.upgrade refuses an open mirror run before the schema leaves the released build, and settling it proceeds", async () => {
  const root = mkdtempSync(join(tmpdir(), "mstar-store-upgrade-run-open-"));
  try {
    identify(root);
    const harness = join(root, ".mstar");
    mkdirSync(harness, { recursive: true });
    const initialized = await initializeStore({ harnessDir: harness, checkoutRoot: root });
    initialized.db
      .prepare(
        "insert into issues(id, project_id, title, kind, severity, disposition, impact, acceptance, created_at, updated_at, " +
          "identity_key) values ('I-000001', '_default', 'Combined source finding', 'bug', 'high', 'open', 'i', 'a', ?, ?, 'run-open-key')",
      )
      .run("2026-11-21T00:00:00.000Z", "2026-11-21T00:00:00.000Z");
    initialized.db
      .prepare(
        "insert into sync_runs(binding_id, direction, run_id, holder_pid, holder_host, started_at, reason) " +
          "values ('linear:p-one', 'push', 'run-open', 4242, 'host-a', '2026-11-21T00:00:00.000Z', 'issue-sync pending')",
      )
      .run();
    initialized.close();
    rewindToReleasedSchema(harness);
    // Faithful v24 shape: the released build's projection table still carried
    // the retired `branch_integration` member (a rewind only deletes version
    // rows), so restore it. This arm proves the PRESENT-column path — the
    // settled upgrade must drop it and finish at schema 25.
    const restored = new DatabaseSync(join(harness, "store.db"));
    try {
      restored.exec("alter table projection_workflows add column branch_integration text");
      expect((restored.prepare("pragma table_info(projection_workflows)").all() as Array<{ name?: string }>)
        .map((column) => column.name)).toContain("branch_integration");
    } finally {
      restored.close();
    }
    const releasedSchema = MIGRATIONS.find((migration) => migration.name === "collaboration-cutover-fence")!.version - 1;

    const definition = getStoreCommandDefinitions().find(({ id }) => id === "store.upgrade");
    if (definition === undefined) throw new Error("missing store.upgrade definition");
    const upgrade = () => definition.execute(definition.input.parse({ harness, operator: "fixture-operator" }), invocation(root));

    const refused = await upgrade();
    expect(refused).toMatchObject({ status: "refused", code: "store.upgrade-sync-run-open", exitCode: 1 });
    if (refused.status === "ok" || refused.status === "usage") throw new Error("expected the run-open refusal");
    expect(refused.message).toContain("run-open");
    expect(recoveryOf(refused)).toContain("mstar issue-sync apply --harness <same-control-root> --project <project-id> --results <file|->");
    expect(recoveryOf(refused)).toContain("mstar store upgrade --harness <same-control-root> --operator <name>");
    const after = await openStore({ harnessDir: harness }, "read");
    try {
      expect(after.schemaVersion).toBe(releasedSchema);
      expect(after.db.prepare("select run_id from sync_runs").all()).toEqual([{ run_id: "run-open" }]);
    } finally {
      after.close();
    }

    const settle = new DatabaseSync(join(harness, "store.db"));
    try {
      settle.prepare("delete from sync_runs where run_id = 'run-open'").run();
    } finally {
      settle.close();
    }
    expect(await upgrade()).toMatchObject({ status: "refused", code: "collaboration.cutover-required", exitCode: 1 });
    const upgraded = await openStore({ harnessDir: harness }, "read");
    try {
      expect(upgraded.schemaVersion).toBe(MIGRATIONS[MIGRATIONS.length - 1]!.version);
      // The present member was dropped by migration 25's conditional pre-step.
      expect((upgraded.db.prepare("pragma table_info(projection_workflows)").all() as Array<{ name?: string }>)
        .map((column) => column.name)).not.toContain("branch_integration");
    } finally {
      upgraded.close();
    }
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test("store.upgrade's combined branch reaches the same generated-attestation path as the import branch", async () => {
  const root = mkdtempSync(join(tmpdir(), "mstar-store-upgrade-combined-claim-"));
  try {
    identify(root);
    const harness = join(root, ".mstar");
    mkdirSync(harness, { recursive: true });
    const workflowId = "combined-claim-workflow";
    const planId = `${workflowId}-plan`;
    const sessionId = "combined-claim-holder";
    const db = new DatabaseSync(join(harness, "store.db"));
    db.exec("pragma foreign_keys=on");
    db.exec("begin immediate");
    db.exec(SCHEMA_VERSION_TABLE_SQL);
    for (const migration of MIGRATIONS.slice(0, 8)) {
      db.exec(migration.sql);
      db.prepare("insert into schema_version(version, name, checksum, applied_at) values (?, ?, ?, ?)").run(
        migration.version, migration.name, migrationChecksum(migration), "2026-10-04T00:00:00.000Z",
      );
    }
    db.exec("commit");
    db.close();
    const initialized = await openStore({ harnessDir: harness }, "write");
    try {
      initialized.db.prepare("update execution_meta set authority_state = 'active' where id = 1").run();
      initialized.db.prepare(
        "insert into issues(id, project_id, title, kind, severity, disposition, impact, acceptance, created_at, updated_at, identity_key) " +
          "values ('I-000001', '_default', 'Combined claim finding', 'bug', 'high', 'open', 'i', 'a', '2026-10-04', '2026-10-04', 'claim-key')",
      ).run();
      initialized.db.prepare(
        "insert into execution_workflows(workflow_id, revision, state_json, created_at, updated_at) values (?, 1, ?, ?, ?)",
      ).run(workflowId, JSON.stringify({
        schema_version: 1, id: workflowId, type: "plan", status: "running", started_at: "2026-10-04", updated_at: "2026-10-04",
        delivery_kind: "development", branch: { source: `feature/${planId}`, target: "main" },
      }), "2026-10-04", "2026-10-04");
      initialized.db.prepare(
        "insert into execution_plans(workflow_id, plan_id, revision, ordinal, state_json, coordination_json) values (?, ?, 1, 0, ?, '{}')",
      ).run(workflowId, planId, JSON.stringify({ id: planId, title: "Combined claim plan", file: `${planId}.md`, status: "InProgress" }));
      initialized.db.prepare(
        "insert into execution_sessions(workflow_id, role, session_id, plan_id, epoch, revision, state, bound_at) " +
          "values (?, 'plan-pm', ?, ?, 1, 1, 'suspended', '2026-10-04T00:00:00Z')",
      ).run(workflowId, sessionId, planId);
      initialized.db.prepare(
        "insert into execution_integration_leases(workflow_id, revision, owner_epoch, lease_json) values (?, 1, 1, ?)",
      ).run(workflowId, JSON.stringify({
        holder: sessionId, plan_id: planId, claimed_at: "2026-10-04T00:30:00Z",
        source_branch: `feature/${planId}`, target_branch: "main", status: "held",
      }));
    } finally {
      initialized.close();
    }
    const before = await protectedStoreState(harness);

    const refused = await executeCommand("store.upgrade", { harness, operator: "fixture-operator" }, invocation(root));
    expect(refused).toMatchObject({ status: "refused", code: "store.attestation-invalid", exitCode: 1 });
    if (refused.status === "ok" || refused.status === "usage") throw new Error("expected the generated-attestation refusal");
    expect(refused.message).toContain("the running process is Bun");
    expect(recoveryOf(refused)).toContain("mstar store upgrade --operator <name>");
    expect(await protectedStoreState(harness)).toEqual(before);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test("store.upgrade refuses a prepared legacy composite before either file moves, and the release makes the retry proceed", async () => {
  const root = mkdtempSync(join(tmpdir(), "mstar-store-upgrade-composite-open-"));
  try {
    identify(root);
    const harness = join(root, ".mstar");
    mkdirSync(harness, { recursive: true });
    const previous = MIGRATIONS.find((migration) => migration.name === "execution-issue-move-intent")!.version;
    const db = new DatabaseSync(join(harness, "store.db"));
    try {
      db.exec("pragma foreign_keys=on; begin immediate");
      db.exec(SCHEMA_VERSION_TABLE_SQL);
      for (const migration of MIGRATIONS.filter((entry) => entry.version <= previous)) {
        db.exec(migration.sql);
        db.prepare("insert into schema_version values(?, ?, ?, ?)").run(
          migration.version,
          migration.name,
          migrationChecksum(migration),
          "2026-09-01T00:00:00Z",
        );
      }
      db.exec("update store_meta set authority_state='active' where id=1");
      const identity = db.prepare("select store_id, authority_epoch from store_meta where id = 1").get() as {
        store_id: string;
        authority_epoch: number;
      };
      db.prepare(
        "insert into execution_collaboration_intents(execution_store_id, execution_epoch, operation_id, kind, request_hash, " +
          "workflow_id, plan_id, actor, expected_token, reserved_revision, target_json, frozen_payload, phase, receipt_json, " +
          "cause_code, cause_message, cause_details_json, created_at, updated_at) " +
          "values (?, ?, 'legacy-register', 'execution-register', 'legacy-hash', 'wf-legacy', 'plan-legacy', 'ops-engineer', " +
          "'cas-token', 1, ?, '{}', 'prepared', null, null, null, null, '2026-11-01T00:00:00.000Z', '2026-11-01T00:00:00.000Z')",
      ).run(
        identity.store_id,
        identity.authority_epoch,
        JSON.stringify({
          repoKey: "local:fixture",
          mode: "local",
          storeId: identity.store_id,
          epoch: identity.authority_epoch,
        }),
      );
      db.exec("commit");
    } finally {
      db.close();
    }

    const definition = getStoreCommandDefinitions().find(({ id }) => id === "store.upgrade");
    if (definition === undefined) throw new Error("missing store.upgrade definition");
    const upgrade = () =>
      definition.execute(definition.input.parse({ harness, operator: "fixture-operator" }), invocation(root));

    const refused = await upgrade();
    expect(refused).toMatchObject({ status: "refused", code: "store.upgrade-composite-open", exitCode: 1 });
    if (refused.status === "ok" || refused.status === "usage") throw new Error("expected the composite-open refusal");
    expect((refused.details as { open_composites?: unknown }).open_composites).toEqual([
      {
        operation_id: "legacy-register",
        kind: "execution-register",
        workflow_id: "wf-legacy",
        plan_id: "plan-legacy",
        reserved_revision: 1,
        created_at: "2026-11-01T00:00:00.000Z",
      },
    ]);
    expect(recoveryOf(refused)).toContain(
      "mstar store composite-abandon --harness <abs> --operation <id> --operator <name> --reason <text>",
    );
    expect(recoveryOf(refused)).toContain("legacy-register");

    const location = resolveCollaborationLocation({ harnessDir: harness, checkoutRoot: root });
    expect(existsSync(location.dbPath)).toBe(false);
    const after = new DatabaseSync(join(harness, "store.db"));
    try {
      expect(after.prepare("select max(version) as version from schema_version").get()).toEqual({ version: previous });
      expect(
        after.prepare("select operation_id, phase from execution_collaboration_intents").all(),
      ).toEqual([{ operation_id: "legacy-register", phase: "prepared" }]);
    } finally {
      after.close();
    }

    const abandon = getStoreCommandDefinitions().find(({ id }) => id === "store.composite-abandon");
    if (abandon === undefined) throw new Error("missing store.composite-abandon definition");
    const released = await abandon.execute(
      abandon.input.parse({
        harness,
        operation: "legacy-register",
        operator: "fixture-operator",
        reason: "the owning registration verb no longer exists",
      }),
      invocation(root),
    );
    expect(released).toMatchObject({ status: "ok", code: "store.composite-abandon.ok" });
    if (released.status !== "ok") throw new Error("expected the release receipt");
    expect(released.data).toMatchObject({
      operationId: "legacy-register",
      phase: "declined",
      replayed: false,
      cause: { code: "execution.composite-abandoned", details: { confirmed_components: [], abandoned_components: [] } },
    });

    const retried = await upgrade();
    expect(retried.code).not.toBe("store.upgrade-composite-open");
    const upgraded = new DatabaseSync(join(harness, "store.db"));
    try {
      expect(upgraded.prepare("select max(version) as version from schema_version").get()).toEqual({
        version: MIGRATIONS[MIGRATIONS.length - 1]!.version,
      });
      expect(
        upgraded
          .prepare("select operation_id, phase, cause_code from execution_collaboration_intents_legacy order by operation_id")
          .all(),
      ).toEqual([{ operation_id: "legacy-register", phase: "declined", cause_code: "execution.composite-abandoned" }]);
    } finally {
      upgraded.close();
    }
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});
