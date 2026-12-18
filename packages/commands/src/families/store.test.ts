import { expect, beforeAll, afterAll, describe, spyOn, test } from "bun:test";
import { execFileSync, spawn } from "node:child_process";
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import * as nodeFs from "node:fs";
import * as nodeOs from "node:os";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { MIGRATION_MANIFEST_VERSION, MIGRATION_VOCABULARY, activateStore, applyStoreMigration, readLegacyRetirement, type MigrationManifest } from "@mstar-harness/engine/application";
import { listIssues } from "@mstar-harness/engine/application/issue";
import { ACTIVATION_PROTOCOL_VERSION, COLLABORATION_MIGRATIONS, WORKFLOW_SNAPSHOT_FILE, initializeCollaborationStore, initializeStore, MIGRATIONS, migrationChecksum, openStore, readCollaborationBinding, resolveCollaborationLocation, SCHEMA_VERSION_TABLE_SQL, writeCollaborationBinding } from "@mstar-harness/engine/kernel";
import type { CommandEnvelope, InvocationContext } from "../types.js";
import { wrapCommandNavigation } from "../navigation-coverage.js";
import { getStoreCommandDefinitions } from "./store.js";
import { assertFamilyInventory, assertWrapperOutcome, assertClassifiedEnvelope } from "./navigation-family.test-support.js";

const storeDefinitions = getStoreCommandDefinitions().map((definition) => wrapCommandNavigation(definition));
async function executeCommand(id: string, input: unknown, context: InvocationContext): Promise<CommandEnvelope> {
  const definition = storeDefinitions.find((entry) => entry.id === id);
  if (definition === undefined) throw new Error(`unknown store command ${id}`);
  return definition.execute(definition.input.parse(input), context);
}
function getCommandDefinitions() {
  return storeDefinitions;
}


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
    branch: { work: "feature/upgrade-fixture", target: "main" },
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

test("store init on a local lane recovers by restoring origin access, never by a remote bind", async () => {
  const root = mkdtempSync(join(tmpdir(), "mstar-store-init-local-selector-"));
  try {
    const bare = join(root, "origin.git");
    execFileSync("git", ["init", "-q", "--bare", bare]);
    const publisher = join(root, "publisher");
    mkdirSync(publisher, { recursive: true });
    execFileSync("git", ["init", "-q"], { cwd: publisher });
    execFileSync("git", ["config", "user.name", "Selector Test"], { cwd: publisher });
    execFileSync("git", ["config", "user.email", "selector@example.test"], { cwd: publisher });
    writeFileSync(join(publisher, "authority.json"), '{"version":1}\n');
    execFileSync("git", ["add", "authority.json"], { cwd: publisher });
    execFileSync("git", ["commit", "-q", "-m", "publish selector"], { cwd: publisher });
    execFileSync("git", ["push", "-q", "--force", bare, "HEAD:refs/heads/mstar-collaboration-authority"], {
      cwd: publisher,
    });

    const repo = join(root, "checkout");
    mkdirSync(repo, { recursive: true });
    execFileSync("git", ["init", "-q"], { cwd: repo });
    execFileSync("git", ["config", "remote.origin.url", "https://github.com/acme/local-lane.git"], { cwd: repo });
    execFileSync("git", ["config", `url.${bare}.insteadOf`, "https://github.com/acme/local-lane.git"], { cwd: repo });
    execFileSync("git", ["config", "fetch.parallel", "bogus"], { cwd: repo });
    writeFileSync(join(repo, ".mstarc"), "[collaboration]\nmode=local\n");
    const harness = join(repo, ".mstar");
    mkdirSync(harness, { recursive: true });

    const refused = await executeCommand("store.init", { harness }, invocation(repo));
    expect(refused.status).toBe("refused");
    if (refused.status === "ok" || refused.status === "usage") throw new Error(`expected a refusal, got ${refused.status}`);
    expect(refused.code).toBe("remote.selector-unavailable");
    const recovery = typeof refused.details?.recovery === "string" ? refused.details.recovery : "";
    expect(recovery).toContain("Restore Git access");
    expect(recovery).not.toContain("remote bind");
    expect(recovery).not.toContain("remote status");
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test("store init on a local lane prints the engine's stale-binding recovery, not adopt advice", async () => {
  const root = mkdtempSync(join(tmpdir(), "mstar-store-init-stale-selector-"));
  try {
    const bare = join(root, "origin.git");
    execFileSync("git", ["init", "-q", "--bare", bare]);
    const publisher = join(root, "publisher");
    mkdirSync(publisher, { recursive: true });
    execFileSync("git", ["init", "-q"], { cwd: publisher });
    execFileSync("git", ["config", "user.name", "Selector Test"], { cwd: publisher });
    execFileSync("git", ["config", "user.email", "selector@example.test"], { cwd: publisher });
    writeFileSync(
      join(publisher, "authority.json"),
      `${JSON.stringify(
        { version: 2, repoKey: "github.com/acme/stale-lane", generation: 3, mode: "local", phase: "active", binding: null, previous: null, cutover: null },
        null,
        2,
      )}\n`,
    );
    execFileSync("git", ["add", "authority.json"], { cwd: publisher });
    execFileSync("git", ["commit", "-q", "-m", "publish selector"], { cwd: publisher });
    execFileSync("git", ["push", "-q", "--force", bare, "HEAD:refs/heads/mstar-collaboration-authority"], {
      cwd: publisher,
    });

    const repo = join(root, "checkout");
    mkdirSync(repo, { recursive: true });
    execFileSync("git", ["init", "-q"], { cwd: repo });
    execFileSync("git", ["config", "remote.origin.url", "https://github.com/acme/stale-lane.git"], { cwd: repo });
    execFileSync("git", ["config", `url.${bare}.insteadOf`, "https://github.com/acme/stale-lane.git"], { cwd: repo });
    writeFileSync(join(repo, ".mstarc"), "[collaboration]\nmode=local\n");
    const harness = join(repo, ".mstar");
    mkdirSync(harness, { recursive: true });

    const context = { harnessDir: harness, checkoutRoot: repo };
    expect(resolveCollaborationLocation(context).mode).toBe("local");
    execFileSync("git", ["update-ref", "-d", "refs/heads/mstar-collaboration-authority"], { cwd: bare });

    const refused = await executeCommand("store.init", { harness }, invocation(repo));
    expect(refused.status).toBe("refused");
    if (refused.status === "ok" || refused.status === "usage") throw new Error(`expected a refusal, got ${refused.status}`);
    expect(refused.code).toBe("collaboration.stale-binding");
    const recovery = typeof refused.details?.recovery === "string" ? refused.details.recovery : "";
    expect(recovery).toContain("Re-publish the reviewed");
    expect(recovery).toContain("keeps the observation it recorded");
    expect(recovery).not.toContain("mstar store collaboration adopt");
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test("store.collaboration.withdraw declares its required flags and publishes a create-only receipt", async () => {
  const definition = getStoreCommandDefinitions().find(({ id }) => id === "store.collaboration.withdraw");
  if (definition === undefined) throw new Error("missing store.collaboration.withdraw definition");
  expect(definition.cli.path).toEqual(["store", "collaboration", "withdraw"]);
  expect(definition.cli.options.filter(({ required }) => required).map(({ key }) => key)).toEqual([
    "harness",
    "operator",
    "reason",
    "out",
  ]);

  const root = mkdtempSync(join(tmpdir(), "mstar-store-withdraw-"));
  try {
    const bare = join(root, "origin.git");
    execFileSync("git", ["init", "-q", "--bare", bare]);
    const publisher = join(root, "publisher");
    mkdirSync(publisher, { recursive: true });
    execFileSync("git", ["init", "-q"], { cwd: publisher });
    execFileSync("git", ["config", "user.name", "Selector Test"], { cwd: publisher });
    execFileSync("git", ["config", "user.email", "selector@example.test"], { cwd: publisher });
    writeFileSync(
      join(publisher, "authority.json"),
      `${JSON.stringify(
        { version: 2, repoKey: "github.com/acme/withdraw-lane", generation: 3, mode: "local", phase: "active", binding: null, previous: null, cutover: null },
        null,
        2,
      )}\n`,
    );
    execFileSync("git", ["add", "authority.json"], { cwd: publisher });
    execFileSync("git", ["commit", "-q", "-m", "publish selector"], { cwd: publisher });
    execFileSync("git", ["push", "-q", "--force", bare, "HEAD:refs/heads/mstar-collaboration-authority"], { cwd: publisher });

    const repo = join(root, "checkout");
    mkdirSync(repo, { recursive: true });
    execFileSync("git", ["init", "-q"], { cwd: repo });
    execFileSync("git", ["config", "remote.origin.url", "https://github.com/acme/withdraw-lane.git"], { cwd: repo });
    execFileSync("git", ["config", `url.${bare}.insteadOf`, "https://github.com/acme/withdraw-lane.git"], { cwd: repo });
    writeFileSync(join(repo, ".mstarc"), "[collaboration]\nmode=local\n");
    const harness = join(repo, ".mstar");
    mkdirSync(harness, { recursive: true });
    const observation = join(harness, "collaboration-selector-observation.json");
    expect(resolveCollaborationLocation({ harnessDir: harness, checkoutRoot: repo }).mode).toBe("local");
    expect(existsSync(observation)).toBe(true);

    // see docs/specs/architecture/collaboration-authority.md — a still-published selector refuses before anything is written.
    const out = join(root, "withdrawal.json");
    const stillPublished = await executeCommand(
      "store.collaboration.withdraw",
      { harness, operator: "ops-engineer", reason: "left remote collaboration", out },
      invocation(repo),
    );
    expect(stillPublished).toMatchObject({ status: "refused", code: "collaboration.withdrawal-refused", exitCode: 1 });
    expect(existsSync(out)).toBe(false);

    execFileSync("git", ["update-ref", "-d", "refs/heads/mstar-collaboration-authority"], { cwd: bare });
    const withdrawn = await executeCommand(
      "store.collaboration.withdraw",
      { harness, operator: "ops-engineer", reason: "left remote collaboration", out },
      invocation(repo),
    );
    expect(withdrawn).toMatchObject({ status: "ok", code: "store.collaboration.withdraw.ok", exitCode: 0 });
    if (withdrawn.status !== "ok") throw new Error("expected the withdrawal to succeed");
    expect(withdrawn.data).toMatchObject({
      repoKey: "github.com/acme/withdraw-lane",
      receiptFile: out,
      observation: { state: "withdrawn", generation: 3 },
      outbox: { unsettledIntents: 0 },
    });
    expect(existsSync(observation)).toBe(false);
    expect(JSON.parse(readFileSync(out, "utf8"))).toMatchObject({
      kind: "collaboration-selector-withdrawal",
      operator: "ops-engineer",
      reason: "left remote collaboration",
    });
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test("store init on a local lane names the published mode, never a bind, when the selector disagrees", async () => {
  const root = mkdtempSync(join(tmpdir(), "mstar-store-init-mode-selector-"));
  try {
    const bare = join(root, "origin.git");
    execFileSync("git", ["init", "-q", "--bare", bare]);
    const publisher = join(root, "publisher");
    mkdirSync(publisher, { recursive: true });
    execFileSync("git", ["init", "-q"], { cwd: publisher });
    execFileSync("git", ["config", "user.name", "Selector Test"], { cwd: publisher });
    execFileSync("git", ["config", "user.email", "selector@example.test"], { cwd: publisher });
    writeFileSync(
      join(publisher, "authority.json"),
      `${JSON.stringify(
        { version: 2, repoKey: "github.com/acme/mode-lane", generation: 3, mode: "mirror", phase: "active", binding: null, previous: null, cutover: null },
        null,
        2,
      )}\n`,
    );
    execFileSync("git", ["add", "authority.json"], { cwd: publisher });
    execFileSync("git", ["commit", "-q", "-m", "publish selector"], { cwd: publisher });
    execFileSync("git", ["push", "-q", "--force", bare, "HEAD:refs/heads/mstar-collaboration-authority"], {
      cwd: publisher,
    });

    const repo = join(root, "checkout");
    mkdirSync(repo, { recursive: true });
    execFileSync("git", ["init", "-q"], { cwd: repo });
    execFileSync("git", ["config", "remote.origin.url", "https://github.com/acme/mode-lane.git"], { cwd: repo });
    execFileSync("git", ["config", `url.${bare}.insteadOf`, "https://github.com/acme/mode-lane.git"], { cwd: repo });
    writeFileSync(join(repo, ".mstarc"), "[collaboration]\nmode=local\n");
    const harness = join(repo, ".mstar");
    mkdirSync(harness, { recursive: true });

    const refused = await executeCommand("store.init", { harness }, invocation(repo));
    expect(refused.status).toBe("refused");
    if (refused.status === "ok" || refused.status === "usage") throw new Error(`expected a refusal, got ${refused.status}`);
    expect(refused.code).toBe("collaboration.stale-binding");
    const recovery = typeof refused.details?.recovery === "string" ? refused.details.recovery : "";
    expect(recovery).toContain("mode=mirror");
    expect(recovery).not.toContain("remote bind");
    expect(recovery).not.toContain("mstar store collaboration adopt");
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
      expect(result.message).toContain("mstar harness init");
      expect(result.message).toContain("mstar store init");
      expect(result.message).toContain("mstar store init --discard-legacy");
      expect(result.message).toContain(`--harness '${harness}'`);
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
  registerPath: string;
}> {
  identify(root);
  const harness = join(root, ".mstar");
  mkdirSync(harness, { recursive: true });
  const registerPath = join(harness, "projects", "_default", "residuals.json");
  mkdirSync(dirname(registerPath), { recursive: true });
  const legacyEntry = {
    id: "R1", title: "Legacy finding", severity: "high", impact: "it broke", acceptance: "fixed",
    source: "qc1.md", scope: "plan", decision: "defer", owner: "pm", target: "next-iteration",
    tracking: "issue", source_plan: "plan-1", registered_at: "2026-09-01",
  };
  writeFileSync(registerPath, JSON.stringify({ entries: { "plan-alpha": [legacyEntry] } }));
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
  const manifest: MigrationManifest = {
    version: MIGRATION_MANIFEST_VERSION,
    controlRoot: harness,
    sources: [{
      project: "_default",
      relativePath: "_default/residuals.json",
      sha256: "synthetic-source-input",
      bytes: Buffer.byteLength(JSON.stringify({ entries: { "plan-alpha": [legacyEntry] } }), "utf8"),
      entryCount: 1,
      openCount: 1,
      closedCount: 0,
    }],
    sourceSetDigest: "synthetic-source-set-input",
    mappings: [{
      source: { registerPath: "_default/residuals.json", project: "_default", bucket: "plan-alpha", entryId: "R1" },
      classification: "issue",
      rationale: null,
      disposition: "open",
      severity: "high",
      kind: MIGRATION_VOCABULARY.kind,
      proposedIssueId: "I-000001",
      legacy: { lifecycle: null, decision: "defer", severity: "high", closedAt: null },
      legacyJson: JSON.stringify(legacyEntry),
    }],
    unresolved: [],
    vocabulary: MIGRATION_VOCABULARY,
    retirement: { registers: [{ project: "_default", relativePath: "_default/residuals.json", sha256: "synthetic-source-input" }] },
    blocksApply: false,
  };
  const applied = await applyStoreMigration(context, manifest);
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
  return { harness, epoch: activation.epoch, manifestPath, attestationPath, context, registerPath };
}

test("store init --discard-legacy retires inputs through the ledger and the same manifest replays the activation", async () => {
  const root = mkdtempSync(join(tmpdir(), "mstar-store-init-discard-"));
  try {
    const { harness, epoch, manifestPath, attestationPath, context, registerPath } = await pendingDiscardRecovery(root);
    const registerBytes = readFileSync(registerPath, "utf8");
    const plain = await executeCommand("store.init", { harness }, invocation(root));
    expect(plain).toMatchObject({ status: "refused", code: "store.already-exists" });
    if (plain.status !== "ok" && plain.status !== "usage") {
      expect(plain.message).toContain("legacy execution state exists at");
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
    expect(readFileSync(registerPath, "utf8")).toBe(registerBytes);
    const archivedStatus = JSON.parse(readFileSync(byKind.get("status")!.to, "utf8")) as { version?: number };
    expect(archivedStatus.version).toBe(2);

    const ledger = await readLegacyRetirement(context);
    expect(ledger.map((row) => row.kind).sort()).toEqual(["iteration-index", "status"]);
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
    const again = await executeCommand("store.activate", activateInput, invocation(root));
    expect(again.status, again.status !== "ok" ? JSON.stringify(again) : "").toBe("ok");
    if (again.status !== "ok") throw new Error("expected the same-manifest replay to succeed");
    expect((again.data as { replayed: boolean }).replayed).toBe(true);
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
      expect(details.moved.map((entry) => entry.kind).sort()).toEqual(["status"]);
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
    expect(data.discardedInputs).toHaveLength(2);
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
    expect(data.discardedInputs).toHaveLength(2);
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
    } finally {
      staged.close();
    }

    const discard = await executeCommand("store.init", { harness, discardLegacy: true }, invocation(root));
    expect(discard.status, discard.status !== "ok" ? JSON.stringify(discard) : "").toBe("ok");
    const activated = await executeCommand("store.activate", activateInput, invocation(root));
    expect(activated.status, activated.status !== "ok" ? JSON.stringify(activated) : "").toBe("ok");
    const replay = await executeCommand("store.activate", activateInput, invocation(root));
    expect(replay.status, replay.status !== "ok" ? JSON.stringify(replay) : "").toBe("ok");
    if (replay.status !== "ok") throw new Error("expected the replay to succeed");
    expect((replay.data as { replayed: boolean }).replayed).toBe(true);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

  test("store init --discard-legacy creates no store when the legacy input layout is unusable", async () => {
    const root = mkdtempSync(join(tmpdir(), "mstar-store-init-discard-preflight-layout-"));
    try {
      const { harness } = await pendingDiscardRecovery(root);
      const statusPath = join(harness, "status.json");
      const statusBytes = readFileSync(statusPath);
      rmSync(statusPath, { force: true });
      mkdirSync(statusPath);

      const refused = await executeCommand("store.init", { harness, discardLegacy: true }, invocation(root));
      expect(refused).toMatchObject({ status: "refused", code: "store.upgrade-state-changed" });
      if (refused.status !== "ok" && refused.status !== "usage") {
        expect(refused.details).toMatchObject({ reason: "discard-legacy-preflight-failed" });
      }
      expect(existsSync(join(harness, "store.db"))).toBe(false);

      rmSync(statusPath, { recursive: true, force: true });
      writeFileSync(statusPath, statusBytes);
      const retried = await executeCommand("store.init", { harness, discardLegacy: true }, invocation(root));
      expect(retried.status, retried.status !== "ok" ? JSON.stringify(retried) : "").toBe("ok");
      if (retried.status !== "ok") throw new Error("expected the retry to succeed");
      const data = retried.data as { resumed: boolean; discardedInputs: unknown[] };
      expect(data.resumed).toBe(false);
      expect(data.discardedInputs).toHaveLength(2);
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

    // see docs/migration-5.0.md — after the bridge published and bound the lane, the flag has nothing to
    // retire: the execution store is missing and the lane is ACTIVE, so the supported finish is plain init.
    const laneRoot = mkdtempSync(join(tmpdir(), "mstar-store-init-discard-lane-"));
    try {
      identify(laneRoot);
      const laneHarness = join(laneRoot, ".mstar");
      mkdirSync(laneHarness, { recursive: true });
      writeCurrentActiveLane(laneRoot);
      const laneRefusal = await executeCommand("store.init", { harness: laneHarness, discardLegacy: true }, invocation(laneRoot));
      expect(laneRefusal).toMatchObject({ status: "refused", code: "store.upgrade-state-changed" });
      if (laneRefusal.status === "ok" || laneRefusal.status === "usage") throw new Error("expected a refusal");
      expect(laneRefusal.details).toMatchObject({ reason: "discard-legacy-not-applicable" });
      const laneRecovery = typeof laneRefusal.details?.recovery === "string" ? laneRefusal.details.recovery : "";
      expect(laneRecovery).toContain("mstar store init --harness <abs>");
      expect(laneRecovery).toContain("file-era inputs");
      expect(existsSync(join(laneHarness, "store.db"))).toBe(false);

      const plain = await executeCommand("store.init", { harness: laneHarness }, invocation(laneRoot));
      expect(plain).toMatchObject({ status: "ok" });
      const initialized = await openStore({ harnessDir: laneHarness, checkoutRoot: laneRoot }, "read");
      try {
        expect(initialized.schemaVersion).toBe(MIGRATIONS[MIGRATIONS.length - 1]!.version);
      } finally {
        initialized.close();
      }
    } finally {
      rmSync(laneRoot, { recursive: true, force: true });
    }
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

function laneMeta(dbPath: string): { storeId: string; state: string; epoch: number; revision: number } {
  const db = new DatabaseSync(dbPath, { readOnly: true });
  try {
    const row = db
      .prepare("select store_id, authority_state, authority_epoch, revision from collaboration_meta where id = 1")
      .get() as Record<string, unknown>;
    return {
      storeId: String(row.store_id),
      state: String(row.authority_state),
      epoch: Number(row.authority_epoch),
      revision: Number(row.revision),
    };
  } finally {
    db.close();
  }
}

test("store init --discard-legacy accepts a cutover-published ACTIVE lane and retires leftover inputs", async () => {
  const root = mkdtempSync(join(tmpdir(), "mstar-store-init-discard-cutover-lane-"));
  try {
    identify(root);
    const harness = join(root, ".mstar");
    mkdirSync(join(harness, "iterations"), { recursive: true });
    const indexPath = join(harness, "iterations", "README.md");
    writeFileSync(indexPath, "# Iterations\n");
    const lanePath = writeCurrentActiveLane(root);
    // see docs/specs/architecture/collaboration-authority.md - a reviewed cutover records lineage in cutover_publications, not a migration phase.
    const lane = new DatabaseSync(lanePath);
    try {
      lane
        .prepare(
          "insert into cutover_publications(manifest_id, phase, source_store_id, source_epoch, source_schema_version, " +
            "source_revision, manifest_digest, target_store_id, target_epoch, verified_at, fenced_at, activated_at) " +
            "values ('cutover-fixture', 'active', 'combined-source', 1, 1, 1, 'digest', 'bridge-store', 1, ?, ?, ?)",
        )
        .run("2026-11-21T00:00:00.000Z", "2026-11-21T00:00:00.000Z", "2026-11-21T00:00:00.000Z");
    } finally {
      lane.close();
    }
    const laneBefore = laneMeta(lanePath);

    const result = await executeCommand("store.init", { harness, discardLegacy: true }, invocation(root));
    expect(result).toMatchObject({ status: "ok" });
    if (result.status !== "ok") throw new Error(`expected success: ${result.message}`);
    const data = result.data as {
      authorityState: string;
      collaboration: { storeId: string; epoch: number; state: string };
      discardedInputs: unknown[];
    };
    expect(data).toMatchObject({
      authorityState: "active",
      collaboration: { storeId: "bridge-store", epoch: 1, state: "active" },
    });
    expect(data.discardedInputs).toEqual([expect.objectContaining({ kind: "iteration-index", from: indexPath })]);
    expect(existsSync(indexPath)).toBe(false);
    expect(existsSync(join(harness, "retired-legacy", "1", "iterations", "README.md"))).toBe(true);
    const store = await openStore({ harnessDir: harness, checkoutRoot: root }, "read");
    try {
      expect(store.schemaVersion).toBe(MIGRATIONS[MIGRATIONS.length - 1]!.version);
    } finally {
      store.close();
    }
    expect(laneMeta(lanePath)).toEqual(laneBefore);
    const after = new DatabaseSync(lanePath, { readOnly: true });
    try {
      expect(
        after.prepare("select count(*) as n from cutover_publications where manifest_id = 'cutover-fixture'").get(),
      ).toEqual({ n: 1 });
    } finally {
      after.close();
    }
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test("default registration exposes no execution recovery verb", () => {
  const ids = getCommandDefinitions().map(({ id }) => id);
  expect(ids).not.toContain("store.safe-upgrade");
  // see docs/specs/architecture/store-authority.md
  // The staged protocol faces and the independent restore/export trio all went:
  // execution state is disposable, so no verb recovers it.
  // see docs/specs/architecture/store-authority.md
  expect(ids.filter((id) => id.startsWith("store.execution."))).toEqual([]);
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
    expect(result.status).toBe("refused");
    if (result.status !== "refused") throw new Error("expected the retired preview to refuse");
    expect(result.code).toBe("store.migration-retired");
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
    db.prepare(
      "insert into occurrences(issue_id, occurrence_key, source_kind, source_identity, root_cause_key, acceptance_key, location, " +
        "observed_behavior, evidence_json, recorded_at) values ('I-000001', 'occ-v1', 'legacy', 'src-v1', 'root-v1', 'accept-v1', " +
        "'loc', 'obs', '[]', ?)",
    ).run("2026-11-21T00:00:00.000Z");
  } finally {
    db.close();
  }
  chmodSync(location.dbPath, 0o600);
  writeCollaborationBinding(context, { repoKey: location.repoKey, mode: "local", storeId: "v1-store", epoch: 1 });
  return location.dbPath;
}

/** see docs/migration-5.0.md - the ACTIVE lane without an activation row that the 5.1.0 bridge leaves after adoption. */
function writeCurrentActiveLane(root: string): string {
  const context = { harnessDir: join(root, ".mstar"), checkoutRoot: root };
  const location = resolveCollaborationLocation(context);
  mkdirSync(dirname(location.dbPath), { recursive: true, mode: 0o700 });
  const db = new DatabaseSync(location.dbPath);
  try {
    db.exec(SCHEMA_VERSION_TABLE_SQL);
    for (const migration of COLLABORATION_MIGRATIONS) {
      db.exec(migration.sql);
      db.prepare("insert into schema_version(version, name, checksum, applied_at) values (?, ?, ?, ?)").run(
        migration.version,
        migration.name,
        migrationChecksum(migration),
        "2026-11-21T00:00:00.000Z",
      );
    }
    db.prepare(
      "insert into collaboration_meta(id, repository_key, mode, store_id, authority_state, authority_epoch, revision, " +
        "created_at, activated_at) values (1, ?, 'local', 'bridge-store', 'active', 1, 1, ?, ?)",
    ).run(location.repoKey, "2026-11-21T00:00:00.000Z", "2026-11-21T00:00:00.000Z");
  } finally {
    db.close();
  }
  chmodSync(location.dbPath, 0o600);
  writeCollaborationBinding(context, { repoKey: location.repoKey, mode: "local", storeId: "bridge-store", epoch: 1 });
  return location.dbPath;
}

/**
 * see docs/specs/architecture/store-authority.md
 *
 * The collaboration tables a pre-cutover COMBINED source carried beside the
 * execution schema (the previous generation's base schema). The active-only
 * base schema no longer creates them, so a synthetic combined source states
 * them explicitly.
 */
function addCombinedSourceTables(db: { exec(sql: string): void }): void {
  db.exec(`
create table issues(
  id text primary key,
  project_id text not null,
  title text not null,
  kind text not null,
  severity text not null,
  disposition text not null default 'open',
  impact text not null,
  acceptance text not null,
  created_at text not null,
  updated_at text not null,
  revision integer not null default 1,
  provider text not null default 'local',
  external_id text,
  url text,
  identity_key text not null unique,
  milestone_id text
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
`);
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
    // see packages/engine/src/kernel/collaboration-store.ts — the admitted v1 lane is advanced to this build's lane
    // version and its one issue is backfilled, so the receipt names the real source generation.
    expect(first.data).toMatchObject({
      authorityState: "active",
      collaboration: {
        version: 1, fromVersion: 1, toVersion: LANE_CURRENT_VERSION, issuesBackfilled: 1,
        storeId: "v1-store", epoch: 1,
      },
    });
    expect(v1LaneState(lanePath)).toEqual({ versions: LANE_LEDGER_VERSIONS, issueRef: true, issues: 1 });

    const replay = await upgrade("fixture-operator");
    expect(replay.status).toBe("ok");
    if (replay.status !== "ok") throw new Error(`expected the replay to succeed: ${replay.message}`);
    expect(replay.data).toMatchObject({
      collaboration: { fromVersion: LANE_CURRENT_VERSION, toVersion: LANE_CURRENT_VERSION, issuesBackfilled: 0 },
    });

    const listed = await listIssues({ harnessDir: harness, checkoutRoot: root }, { disposition: "open" });
    expect(listed.items).toHaveLength(1);
    expect(listed.items[0]).toMatchObject({ id: "I-000001", title: "Retained v1 finding" });
    expect(listed.items[0]).not.toHaveProperty("projectId");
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

test("store.upgrade returns from the admitted lane without opening an unsupported execution store", async () => {
  const root = mkdtempSync(join(tmpdir(), "mstar-store-upgrade-lane-only-"));
  try {
    identify(root);
    const harness = join(root, ".mstar");
    mkdirSync(harness, { recursive: true });
    const initialized = await executeCommand("store.init", { harness }, invocation(root));
    expect(initialized.status).toBe("ok");

    // An execution generation this build refuses, beside the admitted lane. see packages/engine/src/kernel/store-db.ts
    const rawPath = join(harness, "store.db");
    const tamper = new DatabaseSync(rawPath);
    try {
      tamper.prepare("update schema_version set name = 'issue-core' where version = 1").run();
    } finally {
      tamper.close();
    }
    await expect(openStore({ harnessDir: harness }, "read")).rejects.toMatchObject({ code: "store.schema-unsupported" });

    const upgraded = await executeCommand("store.upgrade", { harness, operator: "fixture-operator" }, invocation(root));
    expect(upgraded).toMatchObject({ status: "ok", code: "store.upgrade.ok" });
    if (upgraded.status !== "ok") throw new Error(JSON.stringify(upgraded));
    expect(upgraded.data).toMatchObject({
      authorityState: "active",
      collaboration: { version: 1, fromVersion: LANE_CURRENT_VERSION, toVersion: LANE_CURRENT_VERSION },
    });

    // The refused execution store was never opened, repaired or rewritten. see packages/commands/src/families/store.ts
    const after = new DatabaseSync(rawPath);
    try {
      expect(after.prepare("select name from schema_version where version = 1").get()).toEqual({ name: "issue-core" });
      expect(after.prepare("select count(*) as n from schema_version").get()).toEqual({ n: 1 });
    } finally {
      after.close();
    }
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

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
      collaboration: {
        version: 1, fromVersion: 1, toVersion: LANE_CURRENT_VERSION, issuesBackfilled: 1,
        storeId: "v1-store", epoch: 1,
      },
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

test("store.upgrade refuses a collaboration lane that is not ACTIVE before any write", async () => {
  const root = mkdtempSync(join(tmpdir(), "mstar-store-upgrade-lane-state-"));
  try {
    identify(root);
    const harness = join(root, ".mstar");
    mkdirSync(harness, { recursive: true });
    const dbPath = writeV1Lane(root);
    const untouched = { versions: [1], issueRef: false, issues: 1 };
    const lane = new DatabaseSync(dbPath);
    try {
      lane.prepare("update collaboration_meta set authority_state = 'staged' where id = 1").run();
    } finally {
      lane.close();
    }

    const refused = await executeCommand("store.upgrade", { harness, operator: "fixture-operator" }, invocation(root));

    expect(refused.status, refused.status !== "ok" ? JSON.stringify(refused) : "").toBe("refused");
    if (refused.status === "ok" || refused.status === "usage") throw new Error("expected the upgrade to refuse");
    expect(refused.code).toBe("collaboration.not-active");
    expect(v1LaneState(dbPath)).toEqual(untouched);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test("store.upgrade refuses a combined source at the cutover gate without advancing its execution schema", async () => {
  const root = mkdtempSync(join(tmpdir(), "mstar-store-upgrade-combined-"));
  try {
    identify(root);
    const harness = join(root, ".mstar");
    mkdirSync(harness, { recursive: true });
    const initialized = await initializeStore({ harnessDir: harness, checkoutRoot: root });
    addCombinedSourceTables(initialized.db);
    initialized.db
      .prepare(
        "insert into issues(id, project_id, title, kind, severity, disposition, impact, acceptance, created_at, updated_at, " +
          "identity_key) values ('I-000001', '_default', 'Combined source finding', 'bug', 'high', 'open', 'i', 'a', ?, ?, 'combined-key')",
      )
      .run("2026-11-21T00:00:00.000Z", "2026-11-21T00:00:00.000Z");
    initialized.close();

    const definition = getStoreCommandDefinitions().find(({ id }) => id === "store.upgrade");
    if (definition === undefined) throw new Error("missing store.upgrade definition");
    const upgrade = () => definition.execute(definition.input.parse({ harness, operator: "fixture-operator" }), invocation(root));

    const refused = await upgrade();
    expect(refused).toMatchObject({ status: "refused", code: "collaboration.cutover-required", exitCode: 1 });
    if (refused.status !== "refused") throw new Error("expected the cutover refusal");
    // see docs/specs/architecture/store-authority.md — a combined source is
    // redirected to the reviewed 5.x cutover bridge, and nothing is written.
    expect(refused.message).toContain("docs/migration-6.0.md");
    expect(refused.details?.recovery).toContain("only the release that wrote it can stage");
    expect(refused.details?.recovery).toContain("docs/migration-6.0.md");
    expect(refused.details?.recovery).not.toContain("mstar store collaboration plan --harness");
    expect(refused.next).toBeUndefined();
    expect(refused.details?.navigation).toMatchObject({
      reason: "caller-decides",
      action: { kind: "terminal", reason: "cutover-source-incomplete" },
    });

    const store = await openStore({ harnessDir: harness }, "read");
    try {
      expect(store.schemaVersion).toBe(MIGRATIONS[MIGRATIONS.length - 1]!.version);
      expect(store.db.prepare("select count(*) as n from issues").get()).toEqual({ n: 1 });
    } finally {
      store.close();
    }
    expect(existsSync(resolveCollaborationLocation({ harnessDir: harness, checkoutRoot: root }).dbPath)).toBe(false);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test("store.upgrade refuses a combined source that holds an open mirror run and preserves the run row", async () => {
  const root = mkdtempSync(join(tmpdir(), "mstar-store-upgrade-run-open-"));
  try {
    identify(root);
    const harness = join(root, ".mstar");
    mkdirSync(harness, { recursive: true });
    const initialized = await initializeStore({ harnessDir: harness, checkoutRoot: root });
    addCombinedSourceTables(initialized.db);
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

    const definition = getStoreCommandDefinitions().find(({ id }) => id === "store.upgrade");
    if (definition === undefined) throw new Error("missing store.upgrade definition");
    const upgrade = () => definition.execute(definition.input.parse({ harness, operator: "fixture-operator" }), invocation(root));

    // see docs/specs/architecture/store-authority.md — the cutover gate refuses
    // a combined source before any execution-schema write, and the evidence of
    // the open run stays in its table rather than being settled or dropped here.
    const refused = await upgrade();
    expect(refused).toMatchObject({ status: "refused", code: "collaboration.cutover-required", exitCode: 1 });
    const after = await openStore({ harnessDir: harness }, "read");
    try {
      expect(after.schemaVersion).toBe(MIGRATIONS[MIGRATIONS.length - 1]!.version);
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
      expect(upgraded.db.prepare("select count(*) as n from issues").get()).toEqual({ n: 1 });
    } finally {
      upgraded.close();
    }
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test("store.upgrade keeps a non-combined store's execution rows and demands no attestation for them", async () => {
  const root = mkdtempSync(join(tmpdir(), "mstar-store-upgrade-execution-rows-"));
  try {
    identify(root);
    const harness = join(root, ".mstar");
    mkdirSync(harness, { recursive: true });
    const workflowId = "retained-workflow";
    const sessionId = "retained-holder";
    const initialized = await initializeStore({ harnessDir: harness, checkoutRoot: root });
    initialized.db.prepare(
      "insert into execution_workflows(workflow_id, revision, state_json, created_at, updated_at) values (?, 1, ?, ?, ?)",
    ).run(workflowId, JSON.stringify({
      schema_version: 1, id: workflowId, type: "plan", status: "running", started_at: "2026-10-04", updated_at: "2026-10-04",
      delivery_kind: "development", branch: { work: "feature/retained", target: "main" },
    }), "2026-10-04", "2026-10-04");
    initialized.db.prepare(
      "insert into execution_sessions(workflow_id, role, session_id, epoch, revision, state, bound_at) " +
        "values (?, 'coordinator', ?, 1, 1, 'active', '2026-10-04T00:00:00Z')",
    ).run(workflowId, sessionId);
    initialized.db.prepare(
      "insert into execution_integration_leases(workflow_id, revision, owner_epoch, lease_json) values (?, 1, 1, ?)",
    ).run(workflowId, JSON.stringify({
      holder: sessionId, plan_id: `${workflowId}-plan`, claimed_at: "2026-10-04T00:30:00Z",
      source_branch: "feature/retained", target_branch: "main", status: "held",
    }));
    initialized.close();
    const executionRows = async () => {
      const store = await openStore({ harnessDir: harness }, "read");
      try {
        return {
          workflows: store.db.prepare("select workflow_id, state_json from execution_workflows where workflow_id = ?").all(workflowId),
          sessions: store.db
            .prepare("select workflow_id, role, session_id, state, bound_at from execution_sessions where workflow_id = ?")
            .all(workflowId),
          leases: store.db
            .prepare("select workflow_id, revision, owner_epoch, lease_json from execution_integration_leases where workflow_id = ?")
            .all(workflowId),
        };
      } finally {
        store.close();
      }
    };
    const before = await executionRows();

    const upgraded = await executeCommand("store.upgrade", { harness, operator: "fixture-operator" }, invocation(root));
    expect(upgraded.status, upgraded.status !== "ok" ? JSON.stringify(upgraded) : "").toBe("ok");
    // see packages/engine/src/kernel/store-db.ts — the base schema performs no claim
    // settlement, so retained execution rows need no attestation and survive.
    expect(await executionRows()).toEqual(before);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test("a staged discard whose published handle cannot be opened keeps the discard recovery", async () => {
  const root = mkdtempSync(join(tmpdir(), "mstar-store-init-discard-handle-"));
  try {
    identify(root);
    const harness = join(root, ".mstar");
    mkdirSync(harness, { recursive: true });
    // see docs/specs/architecture/store-authority.md
    // An execution-only legacy input routes the discard through the fresh staged
    // bootstrap, the entry whose published handle this case contends.
    writeFileSync(join(harness, "status.json"), '{"version":2}\n');
    const storePath = join(harness, "store.db");
    const scriptPath = join(root, "lock-holder.mjs");
    const readyPath = join(root, "lock-ready");
    const releasePath = join(root, "lock-release");
    writeFileSync(scriptPath, LOCK_HOLDER_SCRIPT);
    const holder = spawn(process.execPath, [scriptPath, storePath, readyPath, releasePath], { stdio: "ignore" });
    const holderDone = Promise.withResolvers<void>();
    holder.once("error", holderDone.reject);
    holder.once("exit", (code) =>
      code === 0 ? holderDone.resolve() : holderDone.reject(new Error(`lock holder exited ${String(code)}`)),
    );
    // see docs/specs/architecture/store-authority.md
    // The creator is held at its directory barrier until the child reports that
    // it owns the published store's write lock, so its own reopen meets a held
    // lock on every run instead of racing a microtask.
    const realFsync = nodeFs.fsyncSync;
    const spy = spyOn(nodeFs, "fsyncSync").mockImplementation(((fd: number) => {
      if (namesDirectory(fd) && existsSync(storePath)) waitForFile(readyPath, 15_000);
      return realFsync(fd);
    }) as never);
    let refused: CommandEnvelope;
    try {
      refused = await executeCommand("store.init", { harness, discardLegacy: true }, invocation(root));
    } finally {
      spy.mockRestore();
      writeFileSync(releasePath, "release");
    }
    await holderDone.promise;
    expect(refused).toMatchObject({ status: "refused", code: "store.created-handle-failed", exitCode: 1 });
    if (refused.status === "ok" || refused.status === "usage") throw new Error(`expected a refusal, got ${refused.status}`);
    const recovery = typeof refused.details?.recovery === "string" ? refused.details.recovery : "";
    // see docs/specs/architecture/store-authority.md
    // The staged discard continuation, never the plain-ACTIVE one.
    expect(recovery).toContain("mstar store init --discard-legacy");
    expect(recovery).not.toContain("mstar status validate");
    // see docs/specs/architecture/store-authority.md
    // The published staged store is the state that continuation resumes.
    const staged = await openStore({ harnessDir: harness }, "read");
    try {
      expect(
        staged.db.prepare("select authority_state, legacy_input_retirement from store_meta where id = 1").get(),
      ).toEqual({ authority_state: "staged", legacy_input_retirement: "started" });
    } finally {
      staged.close();
    }
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test("store init --discard-legacy surfaces a prior-generation refusal with its retention recovery", async () => {
  const root = mkdtempSync(join(tmpdir(), "mstar-store-init-discard-old-generation-"));
  try {
    identify(root);
    const harness = join(root, ".mstar");
    mkdirSync(harness, { recursive: true });
    const initialized = await initializeStore({ harnessDir: harness, checkoutRoot: root });
    addCombinedSourceTables(initialized.db);
    initialized.db
      .prepare(
        "insert into issues(id, project_id, title, kind, severity, disposition, impact, acceptance, created_at, updated_at, " +
          "identity_key) values ('I-000001', '_default', 'Held finding', 'bug', 'high', 'open', 'i', 'a', ?, ?, 'held-key')",
      )
      .run("2026-11-21T00:00:00.000Z", "2026-11-21T00:00:00.000Z");
    initialized.db.prepare("update schema_version set name = 'execution-base' where version = 1").run();
    initialized.close();

    const refused = await executeCommand("store.init", { harness, discardLegacy: true }, invocation(root));
    // see docs/specs/architecture/store-authority.md
    // The typed generation refusal is preserved, not flattened into the gate.
    expect(refused).toMatchObject({ status: "refused", code: "store.schema-unsupported", exitCode: 1 });
    if (refused.status === "ok" || refused.status === "usage") throw new Error(`expected a refusal, got ${refused.status}`);
    expect(refused.message).toContain("execution-base-active-only");
    const recovery = typeof refused.details?.recovery === "string" ? refused.details.recovery : "";
    // see docs/specs/architecture/store-authority.md
    // The refusal keeps the retention/handoff fact of the rows only this file holds.
    expect(recovery).toContain("exist only in this file");
    expect(refused.details?.reason).toBeUndefined();

    // see docs/specs/architecture/store-authority.md
    // Nothing was mutated: same recorded generation, same held rows, no lane.
    const raw = new DatabaseSync(join(harness, "store.db"));
    try {
      expect(raw.prepare("select name from schema_version where version = 1").get()).toEqual({ name: "execution-base" });
      expect(raw.prepare("select count(*) as n from issues").get()).toEqual({ n: 1 });
    } finally {
      raw.close();
    }
    expect(existsSync(resolveCollaborationLocation({ harnessDir: harness, checkoutRoot: root }).dbPath)).toBe(false);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

/** see docs/specs/architecture/store-authority.md - whether this descriptor names a directory (the barrier's own target). */
function namesDirectory(fd: number): boolean {
  try {
    return nodeFs.fstatSync(fd).isDirectory();
  } catch {
    return false;
  }
}

/** see docs/specs/architecture/store-authority.md - child that owns the published store's write lock until the release file appears. */
const LOCK_HOLDER_SCRIPT = `
import { existsSync, writeFileSync } from "node:fs";
import { DatabaseSync } from "node:sqlite";
const [storePath, readyPath, releasePath] = process.argv.slice(2);
const sleep = (ms) => Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);
const deadline = Date.now() + 15000;
while (!existsSync(storePath)) {
  if (Date.now() > deadline) process.exit(2);
  sleep(5);
}
const db = new DatabaseSync(storePath);
db.exec("begin immediate");
writeFileSync(readyPath, String(process.pid));
while (!existsSync(releasePath)) {
  if (Date.now() > deadline + 15000) process.exit(3);
  sleep(5);
}
db.exec("rollback");
db.close();
`;

/** see docs/specs/architecture/store-authority.md - synchronous bounded wait for a handshake file: readiness, never elapsed time. */
function waitForFile(path: string, timeoutMs: number): void {
  const deadline = Date.now() + timeoutMs;
  while (!existsSync(path)) {
    if (Date.now() > deadline) throw new Error(`timed out waiting for ${path}`);
    Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 5);
  }
}

test("a staged discard whose directory barrier fails keeps the discard recovery", async () => {
  const root = mkdtempSync(join(tmpdir(), "mstar-store-init-discard-barrier-"));
  try {
    identify(root);
    const harness = join(root, ".mstar");
    mkdirSync(harness, { recursive: true });
    writeFileSync(join(harness, "status.json"), '{"version":2}\n');
    const storePath = join(harness, "store.db");
    // see docs/specs/architecture/store-authority.md
    // Fail only the barrier that publishes the store, so the collaboration lane
    // this discard creates first is unaffected.
    const realFsync = nodeFs.fsyncSync;
    const spy = spyOn(nodeFs, "fsyncSync").mockImplementation(((fd: number) => {
      if (existsSync(storePath) && namesDirectory(fd)) {
        throw Object.assign(new Error("simulated directory fsync failure"), { code: "EIO" });
      }
      return realFsync(fd);
    }) as never);
    let refused: CommandEnvelope;
    try {
      refused = await executeCommand("store.init", { harness, discardLegacy: true }, invocation(root));
    } finally {
      spy.mockRestore();
    }
    expect(refused).toMatchObject({ status: "refused", code: "store.publication-barrier-failed", exitCode: 1 });
    if (refused.status === "ok" || refused.status === "usage") throw new Error(`expected a refusal, got ${refused.status}`);
    const recovery = typeof refused.details?.recovery === "string" ? refused.details.recovery : "";
    // see docs/specs/architecture/store-authority.md
    // The structured discard continuation, never the plain-ACTIVE one.
    expect(recovery).toContain("mstar store init --discard-legacy");
    expect(recovery).not.toContain("mstar status validate");
    // see docs/specs/architecture/store-authority.md
    // The published staged store is the state that continuation resumes.
    const staged = await openStore({ harnessDir: harness }, "read");
    try {
      expect(
        staged.db.prepare("select authority_state, legacy_input_retirement from store_meta where id = 1").get(),
      ).toEqual({ authority_state: "staged", legacy_input_retirement: "started" });
    } finally {
      staged.close();
    }
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

describe("store family navigation", () => {
  test("every store and outbox outcome has an explicit wrapped classification", () => {
    const ids = getCommandDefinitions().filter((definition) => definition.cli.path[0] === "store").map((definition) => definition.id);
    assertFamilyInventory(ids);
    for (const id of ids) assertWrapperOutcome(id);
  });

  test("store.init ok carries classified navigation", async () => {
    const root = mkdtempSync(join(tmpdir(), "nav-store-"));
    try {
      execFileSync("git", ["init", "-q", "-b", "main"], { cwd: root, stdio: "ignore" });
      const harness = join(root, ".mstar");
      const context: InvocationContext = {
        cwd: root, controlRoot: null, versions: { engine: null, cli: null, plugin: null, host: null, platform: null },
        signal: new AbortController().signal,
        effects: {
          readInput: async () => "", spawn: async () => ({ exitCode: 0, signal: null, stdout: "", stderr: "" }),
          startDashboard: async () => { throw new Error("unused"); }, openBrowser: async () => { throw new Error("unused"); },
        },
      };
      const result = await executeCommand("store.init", { harness }, context);
      expect(["ok", "refused"]).toContain(result.status);
      assertClassifiedEnvelope(result);
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });
});
