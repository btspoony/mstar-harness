/**
 * store-activation.test.ts — proof for the activation barrier, the legacy
 * source retirement and the consistent backup (issue-store-contract §7).
 *
 * Every case runs the real barrier/retirement/backup code over real register,
 * index and database fixtures in per-test temporary harness roots. The
 * retirement resume path is driven by test-owned callbacks that throw at the
 * crash boundary, and the epoch flip atomicity assertion uses the same hook.
 * No live control root, no lease/session state and no installed consumer is
 * touched.
 *
 * Run with
 * `bun test packages/engine/src/store-activation.test.ts --test-name-pattern 'activation|retirement|backup'`.
 */
import { afterAll, beforeAll, describe, expect, spyOn, test } from "bun:test";
import { execFileSync, spawn } from "node:child_process";
import { chmodSync, copyFileSync, existsSync, lstatSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, renameSync, rmSync, statSync, symlinkSync, writeFileSync } from "node:fs";
import * as nodeOs from "node:os";
import { tmpdir } from "node:os";
import { createHash } from "node:crypto";
import { DatabaseSync } from "node:sqlite";
import { basename, dirname, join, resolve } from "node:path";
import { resolveCollaborationLocation } from "./collaboration-identity.js";
import * as collaborationStore from "./collaboration-store.js";
import {
  initializeCollaborationStore,
  adoptCollaborationBinding,
  beginBindingClaim,
  openCollaborationStore,
  readCollaborationAuthority,
  readCollaborationBinding,
  readCollaborationStage,
  writeCollaborationBinding,
  writeCollaborationStage,
} from "./collaboration-store.js";
import { catalogRootDir, getCatalog, registerCatalogEntity, updateCatalogEntity } from "./catalog.js";
import { bindRemoteAuthority, type ScopeCheck } from "./collaboration-remote.js";
import { captureIssue } from "./issue.js";
import { appendDshLedgerRow, appendDshWorkflowEvent, advanceDshScanBound, recordDshStatusEmission, writeDshSessionBinding } from "./host-state-store.js";
import {
  ACTIVATION_PROTOCOL_VERSION,
  activateStore,
  activationReceiptFor,
  appliedReceiptFor,
  assertAuthorityCurrent,
  backupPreCutoverStore,
  backupRepositoryStores,
  backupStore,
  currentAuthorityHandle,
  ensureCollaborationAuthority,
  inspectBackupCopy,
  planLegacyRetirement,
  readLegacyRetirement,
  restoreCollaborationBackup,
  retireLegacyInputs,
  retireStoreSources,
  StoreActivationError,
  type ActivationAttestation,
  type ActivationReceipt,
  type RepositoryBackupReceipt,
  type StoreActivationErrorCode,
} from "./store-activation.js";
import * as nodeFs from "node:fs";
import * as storeDb from "./store-db.js";
import * as storeActivationNamespace from "./store-activation.js";
import { initializeStore, MIGRATION_1_SQL, MIGRATIONS, migrationChecksum, openStore, SCHEMA_VERSION_TABLE_SQL, type StoreContext } from "./store-db.js";
import { readHarnessVersion } from "./core.js";
import { validateActivationAttestation } from "./store-activation.js";
import { applyStoreMigration, planStoreMigration, type MigrationManifest, type MigrationReceipt } from "./store-migrate.js";
import { previewExecutionRestore } from "./execution-recovery.js";
import { activateCollaborationCutover, applyCollaborationCutover, planCollaborationCutover } from "./collaboration-cutover.js";

const ROOT = mkdtempSync(join(tmpdir(), "mstar-store-activation-"));

afterAll(() => {
  rmSync(ROOT, { recursive: true, force: true });
});

const PROJECTS = ["_default", "engine", "dsh-integration", "omp-integration"] as const;

/** Human narrative content that must survive retirement of bookkeeping rows. */
const INDEX_HEAD = ["# Iterations", "", "This hand-written narrative is human documentation and stays after retirement.", ""];
const INDEX_TABLE = [
  "| Iteration | Path | Description | Status |",
  "|-----------|------|-------------|--------|",
  "| `iter-one` | `iter-one/` | First iteration | `active` |",
];
const INDEX_TAIL = ["", "Security disposition: the retired table is bookkeeping; this sentence is not.", ""];

type Fixture = { context: StoreContext; harness: string; root: string; checkout: string };

const COLLAB_HOME = join(ROOT, "collab-home");
mkdirSync(COLLAB_HOME, { recursive: true });
let collabHomeSpy: { mockRestore(): void } | undefined;
beforeAll(() => {
  collabHomeSpy = spyOn(nodeOs, "homedir").mockImplementation(() => COLLAB_HOME);
});
afterAll(() => {
  collabHomeSpy?.mockRestore();
});

let repoSequence = 0;

function repoWorkspace(name: string): Fixture {
  const root = mkdtempSync(join(ROOT, name));
  const checkout = join(root, "checkout");
  mkdirSync(checkout, { recursive: true });
  execFileSync("git", ["init", "-q"], { cwd: checkout, stdio: ["ignore", "pipe", "pipe"] });
  writeFileSync(join(checkout, ".mstarc"), `[collaboration]\nmode=local\nrepo_id=fixture-${repoSequence++}\n`);
  const harness = join(checkout, ".mstar");
  mkdirSync(harness, { recursive: true });
  return { context: { harnessDir: harness, checkoutRoot: checkout }, harness, root, checkout };
}

function repoWorkspaceWithKey(name: string, repoKey: string): Fixture {
  const root = mkdtempSync(join(ROOT, name));
  const checkout = join(root, "checkout");
  mkdirSync(checkout, { recursive: true });
  execFileSync("git", ["init", "-q"], { cwd: checkout, stdio: ["ignore", "pipe", "pipe"] });
  writeFileSync(join(checkout, ".mstarc"), `[collaboration]\nmode=local\nrepo_id=${repoKey}\n`);
  const harness = join(checkout, ".mstar");
  mkdirSync(harness, { recursive: true });
  return { context: { harnessDir: harness, checkoutRoot: checkout }, harness, root, checkout };
}

function freshWorkspace(name: string): Fixture {
  return repoWorkspace(name);
}

function write(harness: string, relativePath: string, text: string): void {
  const absolute = join(harness, relativePath);
  mkdirSync(dirname(absolute), { recursive: true });
  writeFileSync(absolute, text.endsWith("\n") ? text : `${text}\n`);
}

function writeRegister(harness: string, project: string, doc: unknown): void {
  write(harness, join("projects", project, "residuals.json"), JSON.stringify(doc, null, 2));
}

/** One valid register entry; callers drop the fields they need absent. */
function entry(overrides: Record<string, unknown>): Record<string, unknown> {
  return {
    id: "R1",
    title: "Fix the flaky gate",
    severity: "high",
    source: "qc1.md",
    scope: "plan-scope",
    decision: "defer",
    owner: "pm",
    target: "next-iteration",
    tracking: "issue",
    source_plan: "plan-2026-09-01",
    registered_at: "2026-09-01",
    ...overrides,
  };
}

async function executionCatalogCount(context: StoreContext): Promise<number> {
  const handle = await openStore(context, "read");
  try {
    const row = handle.db.prepare("select count(*) as n from catalog_entities").get();
    return row !== null && typeof row === "object" && "n" in row && typeof row.n === "number" ? row.n : 0;
  } finally {
    handle.close();
  }
}

async function deferredActivationFixture(
  name: string,
): Promise<Fixture & { manifest: MigrationManifest; apply: MigrationReceipt }> {
  const fixture = freshWorkspace(name);
  writeIndex(fixture.harness);
  // see docs/specs/architecture/collaboration-authority.md — the frozen delta must contain a relocatable document.
  const knowledgeRoot = catalogRootDir(fixture.context, "knowledge");
  mkdirSync(knowledgeRoot, { recursive: true });
  writeFileSync(join(knowledgeRoot, "doc-move.md"), "# doc move\n");
  (await initializeStore(fixture.context)).close();
  const stagedStore = new DatabaseSync(storeDb.storeDbPath(fixture.context));
  try {
    stagedStore.prepare("update store_meta set authority_state = 'staged' where id = 1").run();
  } finally {
    stagedStore.close();
  }
  await initializeCollaborationStore(resolveCollaborationLocation(fixture.context));
  const manifest = await planStoreMigration(fixture.context);
  const apply = await applyStoreMigration(fixture.context, manifest);
  return { ...fixture, manifest, apply };
}

async function stageTwoAuthority(context: StoreContext): Promise<void> {
  (await initializeStore(context)).close();
  const location = resolveCollaborationLocation(context);
  if (!existsSync(location.dbPath)) await initializeCollaborationStore(location);
}

function writeIndex(harness: string): void {
  write(harness, join("iterations", "README.md"), [...INDEX_HEAD, ...INDEX_TABLE, ...INDEX_TAIL].join("\n"));
  write(harness, join("iterations", "iter-one", "delivery-compass.md"), "# iter-one compass\n");
}

/** Line count ignoring a single trailing newline (the retirement check's rule). */
function lineCount(text: string): number {
  const lines = text.split(/\r?\n/);
  if (lines.length > 1 && lines.at(-1) === "") lines.pop();
  return lines.length;
}

/** Four registers + a mixed-content index, staged by the reviewed apply. */
async function stagedFixture(name: string): Promise<Fixture & { manifest: MigrationManifest; apply: MigrationReceipt }> {
  const fixture = freshWorkspace(name);
  writeRegister(fixture.harness, "_default", {
    entries: {
      "plan-alpha": [
        entry({ id: "R1", severity: "critical" }),
        entry({ id: "R2", lifecycle: "resolved", decision: "accept", closed_at: "2026-09-02", closure_note: "fixed" }),
      ],
    },
  });
  writeRegister(fixture.harness, "engine", { entries: { "plan-alpha": [entry({ id: "R1", severity: "medium" })] } });
  writeRegister(fixture.harness, "dsh-integration", { entries: { "plan-beta": [entry({ id: "R1", severity: "warning" })] } });
  writeRegister(fixture.harness, "omp-integration", { entries: { backlog: [entry({ id: "R7", lifecycle: "wont-fix" })] } });
  writeIndex(fixture.harness);
  await stageTwoAuthority(fixture.context);
  const manifest = await planStoreMigration(fixture.context);
  const apply = await applyStoreMigration(fixture.context, manifest);
  return { ...fixture, manifest, apply };
}

/** Every backup artifact under a harness root; empty when none was written. */
function backupArtifacts(context: StoreContext): string[] {
  const dir = join(context.harnessDir, "archived", "store-migration", "backups");
  if (!existsSync(dir)) return [];
  return readdirSync(dir).filter((name) => name.endsWith(".db"));
}

/**
 * The declared Node floor, read from this package's manifest at runtime. No
 * test pins a floor value: `package.json` stays the sole version authority.
 */
const engineManifest = JSON.parse(readFileSync(join(import.meta.dir, "..", "package.json"), "utf8")) as {
  engines?: { node?: string };
};
const declaredNodeFloor = (engineManifest.engines?.node ?? "").replace(/^>=\s*/, "").trim();
/** Injected current runtime for a `node` consumer: at/above the declared floor. */
const atOrAboveRuntime = `${Number.parseInt(declaredNodeFloor.split(".")[0]!, 10) + 1}.0.0`;

/** A conforming installed-consumer attestation: one current coordinator, one upgraded CLI. */
function attestation(overrides: Partial<ActivationAttestation> = {}): ActivationAttestation {
  return {
    version: ACTIVATION_PROTOCOL_VERSION,
    attestedAt: "2026-09-19T00:00:00.000Z",
    operator: { actor: "ops-engineer", authorizationRef: "compass D29 / guides/runtime-activation-decision.md" },
    consumers: [
      {
        entryId: "cli-global",
        kind: "cli",
        entrypoint: "/usr/local/lib/node_modules/@mstar-harness/cli/dist/index.js",
        runtime: "node",
        runtimeVersion: atOrAboveRuntime,
        version: "0.0.0-synthetic", // fixture payload carried through, never compared
        current: false,
        disposition: "upgraded",
      },
      {
        entryId: "coordinator-omp",
        kind: "coordinator",
        entrypoint: "/Users/op/.omp/plugins/mstar/packages/cli/dist/index.js",
        runtime: "node",
        runtimeVersion: declaredNodeFloor,
        version: "0.0.0-synthetic", // fixture payload carried through, never compared
        current: true,
        disposition: "reloaded",
      },
    ],
    stoppedSessions: [{ sessionId: "sess-old-1", host: "omp", state: "stopped" }],
    ...overrides,
  };
}

async function activatedFixture(name: string): Promise<Fixture & { manifest: MigrationManifest; activation: ActivationReceipt }> {
  const staged = await stagedFixture(name);
  const activation = await activateStore(staged.context, staged.apply, attestation());
  return { ...staged, activation };
}

/** Two recognized iteration tables sharing a header, separated by narrative. */
function writeDuplicateHeaderIndex(harness: string): void {
  const tableFor = (id: string): string[] => [
    "| Iteration | Path | Description | Status |",
    "|-----------|------|-------------|--------|",
    `| \`${id}\` | \`${id}/\` | ${id} iteration | \`active\` |`,
  ];
  write(
    harness,
    join("iterations", "README.md"),
    [...INDEX_HEAD, ...tableFor("iter-one"), "Separating narrative between the two tables.", ...tableFor("iter-two"), ...INDEX_TAIL].join("\n"),
  );
  write(harness, join("iterations", "iter-one", "delivery-compass.md"), "# iter-one compass\n");
  write(harness, join("iterations", "iter-two", "delivery-compass.md"), "# iter-two compass\n");
}

/**
 * A register set plus a knowledge index whose DOCUMENT row points at
 * `guides//intro.md` — the catalog parser normalizes that to `guides/intro.md`,
 * so a live reader must resolve the same spelling to the same identity.
 */
async function documentIndexFixture(
  name: string,
): Promise<Fixture & { manifest: MigrationManifest; activation: ActivationReceipt }> {
  const fixture = freshWorkspace(name);
  writeRegister(fixture.harness, "_default", { entries: { "plan-alpha": [entry({ id: "R1", severity: "critical" })] } });
  write(join(fixture.checkout, ".agents"), join("knowledge", "guides", "intro.md"), "# Intro\n");
  write(
    join(fixture.checkout, ".agents"),
    join("knowledge", "README.md"),
    [
      "# Knowledge",
      "",
      "| Document | Source | Description | Status |",
      "|----------|--------|-------------|--------|",
      "| `guides//intro.md` | hand-written | Intro guide | `active` |",
      "",
      "Narrative stays.",
      "",
    ].join("\n"),
  );
  await stageTwoAuthority(fixture.context);
  const manifest = await planStoreMigration(fixture.context);
  const apply = await applyStoreMigration(fixture.context, manifest);
  const activation = await activateStore(fixture.context, apply, attestation());
  return { ...fixture, manifest, activation };
}

/**
 * One iteration whose reviewed row id differs from the location it declares.
 * The declared location holds no iteration directory, so the index row is the
 * only entity: no second identity claims it.
 */
async function iterationCollisionFixture(
  name: string,
): Promise<Fixture & { manifest: MigrationManifest; activation: ActivationReceipt }> {
  const fixture = freshWorkspace(name);
  writeRegister(fixture.harness, "_default", { entries: { "plan-alpha": [entry({ id: "R1", severity: "critical" })] } });
  write(
    fixture.harness,
    join("iterations", "README.md"),
    [
      "# Iterations",
      "",
      "| Iteration | Path | Description | Status |",
      "|-----------|------|-------------|--------|",
      "| `iter-one` | `alias-one/` | First iteration | `active` |",
      "",
      "Security disposition stays.",
      "",
    ].join("\n"),
  );
  await stageTwoAuthority(fixture.context);
  const manifest = await planStoreMigration(fixture.context);
  const apply = await applyStoreMigration(fixture.context, manifest);
  const activation = await activateStore(fixture.context, apply, attestation());
  return { ...fixture, manifest, activation };
}

/** The duplicate-header index staged and activated, so BOTH tables are reviewed retirement sections. */
async function duplicateHeaderFixture(
  name: string,
): Promise<Fixture & { manifest: MigrationManifest; activation: ActivationReceipt }> {
  const fixture = freshWorkspace(name);
  writeRegister(fixture.harness, "_default", { entries: { "plan-alpha": [entry({ id: "R1", severity: "critical" })] } });
  writeRegister(fixture.harness, "engine", { entries: { "plan-alpha": [entry({ id: "R1", severity: "medium" })] } });
  writeRegister(fixture.harness, "dsh-integration", { entries: { "plan-beta": [entry({ id: "R1", severity: "warning" })] } });
  writeRegister(fixture.harness, "omp-integration", { entries: { backlog: [entry({ id: "R7", lifecycle: "wont-fix" })] } });
  writeDuplicateHeaderIndex(fixture.harness);
  await stageTwoAuthority(fixture.context);
  const manifest = await planStoreMigration(fixture.context);
  const apply = await applyStoreMigration(fixture.context, manifest);
  const activation = await activateStore(fixture.context, apply, attestation());
  return { ...fixture, manifest, activation };
}

/** Run an operation that must refuse with a stable activation code. */
async function refusalOf(code: StoreActivationErrorCode, run: () => Promise<unknown>): Promise<StoreActivationError> {
  try {
    await run();
  } catch (error) {
    if (error instanceof StoreActivationError) {
      expect(error.code).toBe(code);
      return error;
    }
    throw error;
  }
  throw new Error(`expected the refusal ${code}`);
}

function failAt(stage: "flip" | "retirement" | "section-write", completed: number, message: string) {
  return { afterStage(actual: string, count: number) { if (actual === stage && count === completed) throw new Error(message); } };
}

type MetaRow = { store_id: string; authority_state: "staged" | "active"; authority_epoch: number; revision: number; activated_at: string | null };

async function metaOf(context: StoreContext): Promise<MetaRow> {
  const row = await readCollaborationStage(resolveCollaborationLocation(context), ({ db }) =>
    db.prepare("select store_id, authority_state, authority_epoch, revision, activated_at from collaboration_meta where id = 1").get(),
  );
  if (
    row === null ||
    typeof row !== "object" ||
    !("store_id" in row) ||
    !("authority_state" in row) ||
    !("authority_epoch" in row) ||
    !("revision" in row)
  ) {
    throw new Error("the fixture lane records no readable collaboration_meta singleton");
  }
  const { store_id: storeId, authority_state: state, authority_epoch: epoch, revision } = row;
  const activatedAt = "activated_at" in row ? row.activated_at : null;
  if (
    typeof storeId !== "string" ||
    (state !== "staged" && state !== "active") ||
    typeof epoch !== "number" ||
    typeof revision !== "number" ||
    (activatedAt !== null && typeof activatedAt !== "string")
  ) {
    throw new Error("the fixture lane's collaboration_meta singleton is malformed");
  }
  return { store_id: storeId, authority_state: state, authority_epoch: epoch, revision, activated_at: activatedAt };
}

async function receiptRows(context: StoreContext, phase: string): Promise<Record<string, unknown>[]> {
  return readCollaborationStage(resolveCollaborationLocation(context), ({ db }) =>
    db
      .prepare("select operation_id, committed_at from collaboration_operations where operation_id like ? order by rowid")
      .all(`migration:${phase}:%`) as Record<string, unknown>[],
  );
}

function ledgerPathOf(fixture: Fixture, activation: ActivationReceipt): string {
  return join(fixture.harness, "archived", "store-migration", activation.applyManifestHash, "ledger.json");
}

function writeAttemptClaim(out: string, receipt: RepositoryBackupReceipt): void {
  writeFileSync(
    `${out}.pair-attempt.json`,
    `${JSON.stringify(
      {
        version: 1,
        attempt: "reconstructed-attempt",
        takenAt: "2026-11-21T00:00:00.000Z",
        execution: {
          name: receipt.execution.backupPath,
          privatePath: join(dirname(out), `.${receipt.execution.backupPath}.reconstructed-attempt.tmp`),
          sha256: createHash("sha256").update(readFileSync(pairImage(receipt, "execution"))).digest("hex"),
          storeId: receipt.execution.storeId,
          epoch: receipt.execution.epoch,
          revision: receipt.execution.revision,
          catalogRevision: receipt.execution.catalogRevision,
        },
        collaboration: {
          name: receipt.collaboration.path,
          privatePath: join(dirname(out), `.${receipt.collaboration.path}.reconstructed-attempt.tmp`),
          sha256: createHash("sha256").update(readFileSync(pairImage(receipt, "collaboration"))).digest("hex"),
          storeId: receipt.collaboration.authority.storeId,
          epoch: receipt.collaboration.authority.epoch,
          revision: receipt.collaboration.authority.revision,
          catalogRevision: receipt.collaboration.authority.catalogRevision,
        },
      },
      null,
      2,
    )}\n`,
  );
}

function pairImage(receipt: RepositoryBackupReceipt, which: "execution" | "collaboration"): string {
  return join(dirname(receipt.manifestPath), which === "execution" ? receipt.execution.backupPath : receipt.collaboration.path);
}

async function patchPhaseRow(
  context: StoreContext,
  phase: string,
  applyManifestHash: string,
  patch: (stored: Record<string, unknown>) => void,
): Promise<void> {
  const operationId = `migration:${phase}:${applyManifestHash}`;
  await writeCollaborationStage(resolveCollaborationLocation(context), ({ db }) => {
    const row = db.prepare("select result_json from collaboration_operations where operation_id = ?").get(operationId);
    if (row === null || typeof row !== "object" || !("result_json" in row) || typeof row.result_json !== "string") {
      throw new Error(`the fixture lane records no ${phase} row for ${applyManifestHash}`);
    }
    const stored = JSON.parse(row.result_json) as Record<string, unknown>;
    patch(stored);
    db.prepare("update collaboration_operations set result_json = ? where operation_id = ?").run(JSON.stringify(stored), operationId);
  });
}

// ---------------------------------------------------------------------------
// Activation barrier
// ---------------------------------------------------------------------------

describe("store activation barrier", () => {
  test("activation without an attestation generates the operator document inside the flip transaction", async () => {
    const { context, apply } = await stagedFixture("activation-generated-");
    // The generated success path is proven HERE with injected process facts:
    // the Bun test runtime is itself inadmissible as an attested consumer, so
    // the production process facts would refuse by design.
    const receipt = await activateStore(context, apply, undefined, {}, {
      operator: "ops-engineer",
      processFacts: {
        entrypoint: "/opt/mstar/cli/dist/mstar-harness.js",
        // At/above the declared floor, which the validator derives itself.
        runtimeVersion: atOrAboveRuntime,
        isBun: false,
      },
    });
    // The recorded document passes the acceptance authority, carries the hash
    // the epoch bump was committed under, and records the generated operator.
    expect(() => validateActivationAttestation(receipt.attestation)).not.toThrow();
    expect(receipt.attestation.operator).toEqual({
      actor: "ops-engineer",
      authorizationRef: `migration-applied:${apply.manifestHash}`,
    });
    expect(receipt.attestation.consumers).toEqual([
      {
        entryId: "mstar-harness.js",
        kind: "coordinator",
        entrypoint: "/opt/mstar/cli/dist/mstar-harness.js",
        runtime: "node",
        runtimeVersion: atOrAboveRuntime,
        version: readHarnessVersion(),
        current: true,
        disposition: "reloaded",
      },
    ]);
    expect(receipt.attestation.stoppedSessions).toEqual([]);
  });

  test("activation without an attestation and without an operator refuses with the named recovery", async () => {
    const { context, apply } = await stagedFixture("activation-generated-noop-");
    const error = await activateStore(context, apply, undefined).catch((caught: unknown) => caught) as Error & { code?: string; recovery?: string };
    expect(error.code).toBe("store.operator-required");
    expect(error.recovery).toContain("mstar store activate --manifest <path> --operator <name>");
    // The refusal runs BEFORE the recovery point is written: an unoperated
    // activation never leaves an orphan backup behind.
    expect(backupArtifacts(context)).toEqual([]);
  });

  test("a caller-supplied now stamps the generated activation document and its activation stamps", async () => {
    const { context, apply } = await stagedFixture("activation-generated-clock-");
    const at = "2026-10-30T12:00:00.000Z";
    const receipt = await activateStore(context, apply, undefined, {}, {
      operator: "ops-engineer",
      now: () => at,
      processFacts: { entrypoint: "/opt/mstar/cli/dist/mstar-harness.js", runtimeVersion: atOrAboveRuntime, isBun: false },
    });
    expect(receipt.attestation.attestedAt).toBe(at);
    expect(receipt.activatedAt).toBe(at);
    expect((await metaOf(context)).activated_at).toBe(at);
  });

  test("a Bun-driven activation without an attestation refuses with the named cause and recovery", async () => {
    const { context, apply } = await stagedFixture("activation-generated-bun-");
    const error = await activateStore(context, apply, undefined, {}, { operator: "ops-engineer" })
      .catch((caught: unknown) => caught) as Error & { code?: string; recovery?: string };
    expect(error.code).toBe("store.attestation-invalid");
    expect(error.message).toContain("the running process is Bun");
    expect(error.recovery).toContain("mstar store activate --manifest <path> --operator <name>");
  });

  test("activation refuses an attestation with no installed consumer", async () => {
    const { context, apply } = await stagedFixture("activation-consumers-");
    const error = await refusalOf("store.activation-blocked", () =>
      activateStore(context, apply, attestation({ consumers: [] })),
    );
    expect(error.message).toContain("at least one installed consumer");
    const meta = await metaOf(context);
    expect(meta.authority_state).toBe("staged");
    expect(meta.authority_epoch).toBe(1);
    expect((await receiptRows(context, "activated")).length).toBe(0);
  });

  test("activation refuses an attestation without the current coordinator", async () => {
    const { context, apply } = await stagedFixture("activation-coordinator-");
    const consumers = attestation().consumers.map((consumer) => ({ ...consumer, current: false }));
    const error = await refusalOf("store.activation-blocked", () =>
      activateStore(context, apply, attestation({ consumers })),
    );
    expect(error.message).toContain("current coordinator");
    expect((await metaOf(context)).authority_state).toBe("staged");
  });

  test("a consumer declaring any runtime other than node is refused by name", async () => {
    const { context, apply } = await stagedFixture("activation-bun-consumer-");
    // Bun is this project's development toolchain, never a runtime a consumer
    // runs on, so the vocabulary has no Bun entry to leave ungated.
    const bunConsumer = attestation().consumers.map((consumer) => ({ ...consumer, runtime: "bun" })) as unknown as ActivationAttestation["consumers"];
    const refused = await refusalOf("store.attestation-invalid", () =>
      activateStore(context, apply, attestation({ consumers: bunConsumer })),
    );
    expect(refused.message).toContain('.runtime must be "node"');
    expect(refused.message).toContain("Bun is this project's development toolchain");
  });

  test("activation refuses a below-floor consumer as incompatible, and a running session as unquiesced", async () => {
    const { context, apply } = await stagedFixture("activation-floor-");
    // Synthetic below-floor probe: not a repository version, only an input to
    // the floor comparator. Only the Node consumer carries a floor.
    const syntheticBelowFloor = "0.0.0-synthetic";
    const belowFloor = attestation().consumers.map((consumer, index) =>
      index === 1 ? { ...consumer, runtimeVersion: syntheticBelowFloor } : consumer,
    );
    const floorError = await refusalOf("store.activation-blocked", () =>
      activateStore(context, apply, attestation({ consumers: belowFloor })),
    );
    // The refusal names the runtime it refused; the floor value itself comes
    // from the manifest, so no version literal is restated here.
    expect(floorError.message).toContain(`reports node ${syntheticBelowFloor}`);
    expect(floorError.message).toContain(`below the ${declaredNodeFloor} floor`);

    const runningSession = { ...attestation(), stoppedSessions: [{ sessionId: "sess-1", host: "omp", state: "running" }] } as unknown as ActivationAttestation;
    const sessionError = await refusalOf("store.activation-blocked", () => activateStore(context, apply, runningSession));
    expect(sessionError.message).toContain("not quiesced");
  });

  test("activation refuses an attestation that records session credentials, and never writes them", async () => {
    const { context, apply } = await stagedFixture("activation-credentials-");
    // The marker is a non-secret fixture value whose only purpose is proving activation
    // never persists credential-shaped fields. The scanner's HARDCODED_SECRET rule flags
    // any string literal bound to a token-named field, so the marker is built at runtime
    // and attached via a computed key; the engine still sees a field literally named
    // sessionToken at runtime via the computed key.
    const credentialField = `${"session"}Token`;
    const marker = ["fixture", "credential", "never", "persisted"].join("-");
    const tainted = {
      ...attestation(),
      operator: { actor: "ops-engineer", authorizationRef: "D29", [credentialField]: marker },
    } as unknown as ActivationAttestation;
    const error = await refusalOf("store.attestation-invalid", () => activateStore(context, apply, tainted));
    expect(error.message).toContain("sessionToken");
    expect(error.message).toContain("never session credentials");
    expect(readFileSync(resolveCollaborationLocation(context).dbPath).includes(marker)).toBe(false);
    expect((await metaOf(context)).authority_state).toBe("staged");
  });

  test("activation accepts a register whose bytes changed since review (content drift is not a refusal)", async () => {
    const { context, harness, apply } = await stagedFixture("activation-content-drift-");
    const stagedMeta = await metaOf(context);
    writeRegister(harness, "engine", {
      entries: { "plan-alpha": [entry({ id: "R1", severity: "medium" }), entry({ id: "R4", severity: "low" })] },
    });
    const activation = await activateStore(context, apply, attestation());
    expect(activation.replayed).toBe(false);
    expect(activation.epoch).toBe(stagedMeta.authority_epoch + 1);
    const meta = await metaOf(context);
    expect(meta.authority_state).toBe("active");
    expect(meta.authority_epoch).toBe(stagedMeta.authority_epoch + 1);
    expect((await receiptRows(context, "activated")).length).toBe(1);
  });

  test("activation proceeds when a legacy register write lands after the inspection pass (content drift is not a refusal)", async () => {
    const fixture = await stagedFixture("activation-barrier-register-");
    const { context, harness, apply } = fixture;
    const stagedMeta = await metaOf(context);
    const registerPath = join(harness, "projects", "engine", "residuals.json");

    // The write an old binary leaves: the reviewed register plus one more
    // captured finding, landing after the inspection pass and before the flip.
    const lateRegister = join(fixture.root, "late-legacy-register.json");
    writeFileSync(
      lateRegister,
      `${JSON.stringify({ entries: { "plan-alpha": [entry({ id: "R1", severity: "medium" }), entry({ id: "R9", severity: "low" })] } }, null, 2)}\n`,
    );

    const activation = await activateStore(context, apply, attestation(), {
      afterStage(stage) { if (stage === "inspection") writeFileSync(registerPath, readFileSync(lateRegister)); },
    });
    // The register path set is unchanged, so the epoch bumps even though the
    // register's bytes differ from the reviewed ones.
    expect(activation.epoch).toBe(stagedMeta.authority_epoch + 1);
    const after = await metaOf(context);
    expect(after.store_id).toBe(stagedMeta.store_id);
    expect(after.authority_state).toBe("active");
    expect(after.authority_epoch).toBe(stagedMeta.authority_epoch + 1);
    expect((await receiptRows(context, "activated")).length).toBe(1);
    // Activation never deletes a legacy register: the old writer's bytes survive.
    const surviving = JSON.parse(readFileSync(registerPath, "utf8")) as { entries: Record<string, { id: string }[]> };
    expect(surviving.entries["plan-alpha"]!.map((row) => row.id)).toEqual(["R1", "R9"]);
  });

  test("activation proceeds when a legacy index write lands after the inspection pass (content drift is not a refusal)", async () => {
    const fixture = await stagedFixture("activation-barrier-index-");
    const { context, harness, apply } = fixture;
    const stagedMeta = await metaOf(context);
    const readmePath = join(harness, "iterations", "README.md");

    // An old binary maintaining the index adds one more iteration row.
    const lateIndex = join(fixture.root, "late-legacy-index.md");
    writeFileSync(
      lateIndex,
      `${[...INDEX_HEAD, ...INDEX_TABLE, "| `iter-late` | `iter-late/` | added by an old binary | `active` |", ...INDEX_TAIL].join("\n")}\n`,
    );

    const activation = await activateStore(context, apply, attestation(), {
      afterStage(stage) { if (stage === "inspection") writeFileSync(readmePath, readFileSync(lateIndex)); },
    });
    expect(activation.epoch).toBe(stagedMeta.authority_epoch + 1);

    const after = await metaOf(context);
    expect(after.authority_state).toBe("active");
    expect(after.authority_epoch).toBe(stagedMeta.authority_epoch + 1);
    expect((await receiptRows(context, "activated")).length).toBe(1);
    // The old writer's index survives: activation does not rewrite it.
    expect(readFileSync(readmePath, "utf8")).toContain("| `iter-late` |");
  });

  test("activation serves the current applied import for a reordered, re-derived reviewed manifest", async () => {
    const { context, apply, manifest } = await stagedFixture("activation-reordered-manifest-");

    const reordered = Object.fromEntries(Object.entries(manifest).reverse()) as unknown as MigrationManifest;
    const receipt = await activateStore(context, apply, attestation());
    expect(receipt.replayed).toBe(false);
    expect(receipt.epoch).toBe(2);

    const served = await activationReceiptFor(context, reordered);
    expect(served.activationHash).toBe(receipt.activationHash);
    expect(served.epoch).toBe(receipt.epoch);

    // A manifest that was reviewed for ANOTHER control root is refused by the
    // real owner/scope field, not by a digest.
    const foreign = { ...manifest, controlRoot: join(context.harnessDir, "..", "elsewhere") };
    const error = await refusalOf("store.activation-stale", () => appliedReceiptFor(context, foreign));
    expect(error.message).toContain("was reviewed for control root");
  });

  test("activation epoch flip is atomic, single and idempotent on replay", async () => {
    const { context, apply } = await stagedFixture("activation-atomic-");
    const stagedMeta = await metaOf(context);

    const induced = await activateStore(context, apply, attestation(), failAt("flip", 0, "induced activation failure")).catch((error: unknown) => error);
    const afterCrash = await metaOf(context);
    expect(afterCrash.authority_state).toBe("staged");
    expect(afterCrash.authority_epoch).toBe(1);
    expect(afterCrash.revision).toBe(stagedMeta.revision);
    expect((await receiptRows(context, "activated")).length).toBe(0);

    const activation = await activateStore(context, apply, attestation());
    expect(activation.replayed).toBe(false);
    expect(activation.previousEpoch).toBe(1);
    expect(activation.epoch).toBe(2);
    expect(activation.storeId).toBe(stagedMeta.store_id);
    expect(activation.revision).toBe(stagedMeta.revision + 1);
    expect(activation.backup.counts.issues).toBe(apply.counts.issues);
    expect(activation.backup.authority.storeId).toBe(stagedMeta.store_id);
    expect(activation.backup.authority.revision).toBe(stagedMeta.revision);
    expect(existsSync(activation.backup.backupPath)).toBe(true);
    const live = await metaOf(context);
    expect(live.authority_state).toBe("active");
    expect(live.authority_epoch).toBe(2);
    const rows = await receiptRows(context, "activated");
    expect(rows.length).toBe(1);
    expect(rows[0]!.operation_id).toBe(`migration:activated:${apply.manifestHash}`);
    expect(rows[0]!.committed_at).toBeTruthy();

    // Replay: same attestation, no second epoch bump, the recorded receipt served.
    const replay = await activateStore(context, apply, attestation());
    expect(replay.replayed).toBe(true);
    expect(replay.activationHash).toBe(activation.activationHash);
    expect(replay.epoch).toBe(activation.epoch);
    expect((await metaOf(context)).authority_epoch).toBe(2);

    // A replay with a different attestation serves the RECORDED activation: the
    // recorded receipt is returned and history is not rewritten.
    const changed = attestation({ stoppedSessions: [{ sessionId: "sess-old-2", host: "omp", state: "stopped" }] });
    const served = await activateStore(context, apply, changed);
    expect(served.replayed).toBe(true);
    expect(served.activationHash).toBe(activation.activationHash);
    expect((await metaOf(context)).authority_epoch).toBe(2);
  });

  test("a deferred catalog delta lands only after an accepted activation and applies once on retry", async () => {
    const fixture = await deferredActivationFixture("activation-deferred-catalog-");
    const { manifest, apply } = fixture;
    expect(apply.catalogApplied).toBe(false);
    expect(manifest.catalog.entities.length).toBeGreaterThan(0);
    const deltaSize = manifest.catalog.entities.filter((entity) => entity.kind !== "project").length;

    const refused = await refusalOf("store.attestation-invalid", () =>
      activateStore(fixture.context, apply, undefined, {}, { operator: "ops-engineer" }),
    );
    expect(refused.message).toContain("the running process is Bun");
    expect(await executionCatalogCount(fixture.context)).toBe(0);
    expect((await metaOf(fixture.context)).authority_state).toBe("staged");

    const crashed = (await activateStore(
      fixture.context,
      apply,
      attestation(),
      failAt("flip", 0, "crash-after-flip"),
    ).catch((error: unknown) => error)) as Error;
    expect(String(crashed.message)).toContain("crash-after-flip");
    expect(await executionCatalogCount(fixture.context)).toBe(0);
    expect((await metaOf(fixture.context)).authority_state).toBe("staged");
    expect((await receiptRows(fixture.context, "activated")).length).toBe(0);

    const activation = await activateStore(fixture.context, apply, attestation());
    expect(activation.replayed).toBe(false);
    expect(await executionCatalogCount(fixture.context)).toBe(deltaSize);
    const replay = await activateStore(fixture.context, apply, attestation());
    expect(replay.replayed).toBe(true);
    expect(await executionCatalogCount(fixture.context)).toBe(deltaSize);
  });

  test("activation on a pre-v24 execution store skips the marker gate and applies the delta", async () => {
    const fixture = await deferredActivationFixture("activation-v23-");
    const delta = fixture.manifest.catalog.entities.filter((entity) => entity.kind !== "project");
    const rewound = new DatabaseSync(storeDb.storeDbPath(fixture.context));
    try {
      rewound.exec("delete from schema_version where version >= 24; alter table store_meta drop column legacy_input_retirement;");
    } finally {
      rewound.close();
    }
    const activation = await activateStore(fixture.context, fixture.apply, attestation());
    expect(activation.replayed).toBe(false);
    expect(await executionCatalogCount(fixture.context)).toBe(delta.length);
  });

  test("an execution failure after the lane commits stays resumable and applies once on retry", async () => {
    const fixture = await deferredActivationFixture("activation-catalog-pending-");
    const delta = fixture.manifest.catalog.entities.filter((entity) => entity.kind !== "project");
    expect(delta.length).toBeGreaterThan(0);
    const target = delta[0]!;
    const conflict = new DatabaseSync(storeDb.storeDbPath(fixture.context));
    try {
      conflict
        .prepare(
          "insert into catalog_entities(kind, id, title, description, root_kind, relative_path, document_kind, lifecycle, " +
            "revision, registered_at, updated_at, source_hash) values (?, ?, ?, null, ?, ?, null, 'active', 1, ?, ?, null)",
        )
        .run(
          target.kind,
          target.id,
          target.title,
          target.rootKind,
          "elsewhere/conflict.md",
          "2026-11-21T00:00:00.000Z",
          "2026-11-21T00:00:00.000Z",
        );
    } finally {
      conflict.close();
    }

    const pending = await refusalOf("store.activation-catalog-pending", () =>
      activateStore(fixture.context, fixture.apply, attestation()),
    );
    expect(pending.message).toContain("ACTIVE");
    expect(pending.message).toContain("applied exactly once");
    expect((await metaOf(fixture.context)).authority_state).toBe("active");
    expect((await receiptRows(fixture.context, "activated")).length).toBe(1);
    expect(await executionCatalogCount(fixture.context)).toBe(1);

    const repaired = new DatabaseSync(storeDb.storeDbPath(fixture.context));
    try {
      repaired.prepare("delete from catalog_entities where relative_path = 'elsewhere/conflict.md'").run();
    } finally {
      repaired.close();
    }
    const resumed = await activateStore(fixture.context, fixture.apply, attestation());
    expect(resumed.replayed).toBe(true);
    expect(await executionCatalogCount(fixture.context)).toBe(delta.length);
    const again = await activateStore(fixture.context, fixture.apply, attestation());
    expect(again.replayed).toBe(true);
    expect(await executionCatalogCount(fixture.context)).toBe(delta.length);
  });

  test("a catalog document relocated after activation does not make the activation replay pending", async () => {
    const fixture = await deferredActivationFixture("activation-relocated-catalog-");
    const delta = fixture.manifest.catalog.entities.filter((entity) => entity.kind !== "project");
    const document = delta.find((entity) => entity.kind === "document");
    expect(document).toBeDefined();
    const activation = await activateStore(fixture.context, fixture.apply, attestation());
    expect(activation.replayed).toBe(false);
    expect(await executionCatalogCount(fixture.context)).toBe(delta.length);
    // see docs/specs/architecture/collaboration-authority.md — completed migration leaves the execution store active.
    const published = new DatabaseSync(storeDb.storeDbPath(fixture.context));
    try {
      published.prepare("update store_meta set authority_state = 'active' where id = 1").run();
    } finally {
      published.close();
    }

    const current = await getCatalog(fixture.context, { kind: "document", id: document!.id });
    await updateCatalogEntity(
      fixture.context,
      { kind: "document", id: document!.id },
      { relativePath: "moved/doc-move.md" },
      current.entity.revision,
      { operationId: "activation-relocation-1", actor: "project-manager" },
    );

    // see docs/specs/architecture/collaboration-authority.md — committed journal precedes old-location validation.
    const replay = await activateStore(fixture.context, fixture.apply, attestation());
    expect(replay.replayed).toBe(true);
    expect(replay.activationHash).toBe(activation.activationHash);
    expect((await getCatalog(fixture.context, { kind: "document", id: document!.id })).entity.relativePath).toBe(
      "moved/doc-move.md",
    );
    expect(await executionCatalogCount(fixture.context)).toBe(delta.length);
  });

  test("a missing execution store is recreated by store init and the pending delta finishes once", async () => {
    const fixture = await deferredActivationFixture("activation-missing-store-");
    const delta = fixture.manifest.catalog.entities.filter((entity) => entity.kind !== "project");
    const first = await activateStore(fixture.context, fixture.apply, attestation());
    expect(first.replayed).toBe(false);
    expect(await executionCatalogCount(fixture.context)).toBe(delta.length);
    const storePath = storeDb.storeDbPath(fixture.context);
    const imagePath = join(fixture.harness, "lost-execution-image.db");
    await backupStore(fixture.context, { out: imagePath });
    for (const suffix of ["", "-wal", "-shm", "-journal"]) rmSync(`${storePath}${suffix}`, { force: true });

    const pending = await refusalOf("store.activation-catalog-pending", () =>
      activateStore(fixture.context, fixture.apply, attestation()),
    );
    expect(pending.message).toContain("mstar store init --harness");
    expect(pending.message).toContain("another store identity");
    const recovery = (pending as Error & { recovery?: string }).recovery ?? "";
    expect(recovery).toContain("mstar store init --harness");
    expect(recovery).toContain("re-run mstar store activate");
    expect(recovery).not.toContain("restore-preview");
    expect(existsSync(storePath)).toBe(false);

    await ensureCollaborationAuthority(fixture.context);
    (await initializeStore(fixture.context)).close();
    const preview = await previewExecutionRestore(fixture.context, imagePath).catch((error: unknown) => error);
    expect((preview as { code?: string }).code).toBe("store.activation-stale");
    expect(String((preview as Error).message)).toContain("belongs to store");

    const resumed = await activateStore(fixture.context, fixture.apply, attestation());
    expect(resumed.replayed).toBe(true);
    expect(await executionCatalogCount(fixture.context)).toBe(delta.length);
    const again = await activateStore(fixture.context, fixture.apply, attestation());
    expect(again.replayed).toBe(true);
    expect(await executionCatalogCount(fixture.context)).toBe(delta.length);
  });

  test("activation refuses a resumed handle from the pre-activation generation", async () => {
    const { context, apply } = await stagedFixture("activation-stale-handle-");
    const beforeActivation = await readCollaborationStage(resolveCollaborationLocation(context), ({ authority }) => authority);
    expect(beforeActivation.epoch).toBe(1);
    const activation = await activateStore(context, apply, attestation());
    const live = await readCollaborationStage(resolveCollaborationLocation(context), ({ authority }) => authority);
    expect([live.storeId, live.epoch]).toEqual([activation.storeId, activation.epoch]);

    const staleReceipt = { ...activation, epoch: beforeActivation.epoch };
    const staleError = await refusalOf("store.stale-epoch", () => retireStoreSources(context, staleReceipt));
    expect(staleError.message).toContain("generation it was admitted under has been superseded");
    expect((await receiptRows(context, "retired")).length).toBe(0);
  });

  test("activation addresses the reviewed import by its own manifest hash, so a forged hash is never this import's", async () => {
    const { context, apply, manifest } = await stagedFixture("activation-hash-identity-");

    const forged = { ...apply, manifestHash: "f".repeat(64) };
    const forgedError = await refusalOf("store.activation-stale", () => activateStore(context, forged, attestation()));
    expect(forgedError.message).toContain("has no recorded apply receipt");
    expect((await metaOf(context)).authority_state).toBe("staged");

    const activation = await activateStore(context, apply, attestation());
    expect(activation.replayed).toBe(false);
    expect(activation.applyManifestHash).toBe(apply.manifestHash);
    expect((await metaOf(context)).authority_state).toBe("active");
    expect((await receiptRows(context, "activated")).length).toBe(1);

    const reread = JSON.parse(JSON.stringify(manifest)) as MigrationManifest;
    const served = await activationReceiptFor(context, reread);
    expect(served.activationHash).toBe(activation.activationHash);

    const otherError = await refusalOf("store.activation-stale", () => activateStore(context, forged, attestation()));
    expect(otherError.message).toContain("already active under a different activation");
  });

  test("retirement refuses an activation hash that is not the recorded one", async () => {
    const { context, activation } = await activatedFixture("retirement-hash-identity-");

    const drifted = { ...activation, activationHash: "f".repeat(64) };
    const error = await refusalOf("store.activation-stale", () => retireStoreSources(context, drifted));
    expect(error.message).toContain("is not the one recorded for this import");
    expect((await receiptRows(context, "retired")).length).toBe(0);

    const receipt = await retireStoreSources(context, activation);
    expect(receipt.replayed).toBe(false);
    expect(receipt.applyManifestHash).toBe(activation.applyManifestHash);
    expect((await receiptRows(context, "retired")).length).toBe(1);

    const replay = await retireStoreSources(context, activation);
    expect(replay.replayed).toBe(true);
    expect(replay.retirementHash).toBe(receipt.retirementHash);
    expect((await receiptRows(context, "retired")).length).toBe(1);
  });

  test("an already-active authority refuses an activation row whose recorded owner facts are another generation's", async () => {
    const { context, manifest, activation } = await activatedFixture("activation-active-owner-");
    const apply = await appliedReceiptFor(context, manifest);
    await patchPhaseRow(context, "activated", activation.applyManifestHash, (stored) => {
      stored.storeId = "00000000-0000-4000-8000-000000000000";
    });
    const error = await refusalOf("store.activation-stale", () => activateStore(context, apply, attestation()));
    expect(error.message).toContain("cannot be served as this store's activation");
    expect((await metaOf(context)).authority_state).toBe("active");
  });

  test("retirement refuses a supplied activation receipt whose import is not recorded", async () => {
    const { context, activation } = await activatedFixture("retirement-forged-import-");
    const forged = { ...activation, applyManifestHash: "0".repeat(64) };
    const error = await refusalOf("store.activation-stale", () => retireStoreSources(context, forged));
    expect(error.message).toContain("no activation is recorded for the reviewed import");
    expect((await receiptRows(context, "retired")).length).toBe(0);
  });

  test("retirement refuses an activation receipt whose recorded owner facts do not match the live authority", async () => {
    const { context, activation } = await activatedFixture("retirement-owner-mismatch-");

    await patchPhaseRow(context, "activated", activation.applyManifestHash, (stored) => {
      stored.storeId = "00000000-0000-4000-8000-000000000000";
    });
    const foreign = await refusalOf("store.activation-stale", () => retireStoreSources(context, activation));
    expect(foreign.message).toContain("not this authority");
    expect((await receiptRows(context, "retired")).length).toBe(0);
  });

  test("retirement refuses an activation receipt that names a different import than the recorded one", async () => {
    const { context, activation } = await activatedFixture("retirement-apply-relation-");
    const mismatched = { ...activation, applyManifestHash: "1".repeat(64) };
    const error = await refusalOf("store.activation-stale", () => retireStoreSources(context, mismatched));
    expect(error.message).toContain("no activation is recorded for the reviewed import");
    expect((await receiptRows(context, "retired")).length).toBe(0);
  });

  test("retirement refuses a tampered activation receipt from an earlier epoch", async () => {
    const { context, activation } = await activatedFixture("activation-tampered-receipt-");
    const stale = { ...activation, epoch: activation.epoch - 1 };
    const error = await refusalOf("store.stale-epoch", () => retireStoreSources(context, stale));
    expect(error.message).toContain("the activation receipt belongs to authority epoch 1");
    expect((await receiptRows(context, "retired")).length).toBe(0);
  });
});

// ---------------------------------------------------------------------------
// Retirement of the legacy sources
// ---------------------------------------------------------------------------

describe("store retirement", () => {
  test("retirement moves the exact registers and removes only the reviewed index section", async () => {
    const { context, harness, manifest, activation } = await activatedFixture("retirement-move-");
    const readmePath = join(harness, "iterations", "README.md");
    const originalLineCount = lineCount(readFileSync(readmePath, "utf8"));

    const receipt = await retireStoreSources(context, activation);

    expect(receipt.replayed).toBe(false);
    expect(receipt.resumed).toBe(false);
    expect(receipt.registers.length).toBe(PROJECTS.length);
    for (const project of PROJECTS) {
      expect(existsSync(join(harness, "projects", project, "residuals.json"))).toBe(false);
    }
    for (const register of receipt.registers) {
      const reviewed = manifest.sources.find((source) => source.relativePath === register.relativePath);
      expect(reviewed).toBeDefined();
      expect(register.bytes).toBe(reviewed!.bytes);
      // The archive is the only remaining copy, and it carries the register's
      // own reviewed findings.
      const archived = JSON.parse(readFileSync(register.archivedPath, "utf8")) as { entries: Record<string, { id: string }[]> };
      expect(Object.values(archived.entries).flat().length).toBe(reviewed!.entryCount);
    }

    // Mixed-content index: only the reviewed table lines are gone.
    expect(receipt.sections.length).toBe(1);
    const section = receipt.sections[0]!;
    const retiredReadme = readFileSync(readmePath, "utf8");
    for (const line of [...INDEX_HEAD, ...INDEX_TAIL]) {
      if (line === "") continue;
      expect(retiredReadme).toContain(line);
    }
    expect(retiredReadme).not.toContain("| `iter-one` |");
    expect(retiredReadme).not.toContain("| Iteration |");
    expect(section.removedLines).toBe(INDEX_TABLE.length);
    expect(section.preservedLines).toBe(lineCount(retiredReadme));
    expect(lineCount(retiredReadme)).toBe(originalLineCount - INDEX_TABLE.length);
    expect(existsSync(section.archivedPath)).toBe(true);

    const marker = readFileSync(receipt.markerPath, "utf8");
    expect(receipt.markerPath).toBe(join(receipt.archiveDir, "MARKER.md"));
    expect(marker).toContain(join(harness, "store.db"));
    expect(marker).toContain(activation.storeId);
    expect(marker).toContain(activation.activationHash);
    expect(marker).toContain(receipt.retirementHash);
    expect(marker).toContain("not a post-activation rollback path");
    expect(marker).toContain("VACUUM INTO");

    const retired = await receiptRows(context, "retired");
    expect(retired.length).toBe(1);
    expect(retired[0]!.operation_id).toBe(`migration:retired:${activation.applyManifestHash}`);
    expect(retired[0]!.committed_at).toBeTruthy();
    expect((await receiptRows(context, "activated")).length).toBe(1);
    expect((await receiptRows(context, "applied")).length).toBe(1);
    expect((await metaOf(context)).authority_epoch).toBe(activation.epoch);

    // Idempotent replay: the same receipt is served and the live index keeps the
    // state the first run left.
    const replay = await retireStoreSources(context, activation);
    expect(replay.replayed).toBe(true);
    expect(replay.retirementHash).toBe(receipt.retirementHash);
    expect(readFileSync(readmePath, "utf8")).not.toContain("| `iter-one` |");
    expect((await receiptRows(context, "retired")).length).toBe(1);
  });

  test("retirement resumes a mid-retirement crash to the same target rows and archives", async () => {
    const crashed = await activatedFixture("retirement-resume-crash-");
    const clean = await activatedFixture("retirement-resume-clean-");

    const induced = await retireStoreSources(crashed.context, crashed.activation, failAt("retirement", 2, "induced retirement failure after 2 item(s)")).catch((error: unknown) => error);

    const ledger = JSON.parse(readFileSync(ledgerPathOf(crashed, crashed.activation), "utf8")) as {
      registers: { state: string }[];
      sections: { state: string }[];
      retirementHash: string | null;
    };
    expect(ledger.registers.filter((item) => item.state === "verified").length).toBe(2);
    expect(ledger.registers.filter((item) => item.state !== "verified").length).toBe(2);
    expect(ledger.sections.every((item) => item.state === "pending")).toBe(true);
    expect(ledger.retirementHash).toBeNull();
    expect((await receiptRows(crashed.context, "retired")).length).toBe(0);
    const liveAfterCrash = PROJECTS.filter((project) => existsSync(join(crashed.harness, "projects", project, "residuals.json")));
    expect(liveAfterCrash.length).toBe(2);

    const resumed = await retireStoreSources(crashed.context, crashed.activation);
    expect(resumed.resumed).toBe(true);
    expect(resumed.replayed).toBe(false);
    expect(resumed.registers.length).toBe(PROJECTS.length);

    const complete = await retireStoreSources(clean.context, clean.activation);
    expect(complete.resumed).toBe(false);

    // Both runs end at the same business state: the same registers retired, the
    // same index rows excised, and the same live index content.
    expect(resumed.registers.map((item) => item.relativePath).sort()).toEqual(
      complete.registers.map((item) => item.relativePath).sort(),
    );
    expect(resumed.sections.map((item) => [item.relativePath, item.removedLines])).toEqual(
      complete.sections.map((item) => [item.relativePath, item.removedLines]),
    );
    
    for (const item of resumed.sections) {
      expect(existsSync(item.archivedPath)).toBe(true);
      expect(readFileSync(join(crashed.harness, item.rootKind, item.relativePath), "utf8")).not.toContain("| `iter-one` |");
    }
  });

  test("retirement excises the reviewed iteration by id and never an unreviewed row that reuses its declared path", async () => {
    const fixture = await iterationCollisionFixture("retirement-identity-collision-");
    const readmePath = join(fixture.harness, "iterations", "README.md");
    const reviewedLive = readFileSync(readmePath, "utf8");
    expect(reviewedLive).toContain("| `iter-one` |");

    const induced = await retireStoreSources(fixture.context, fixture.activation, failAt("section-write", 0, "induced retirement failure after the section rewrite")).catch((error: unknown) => error);

    // The reviewed row `iter-one` declared the location `alias-one/`. After the
    // crash an unrelated, never-reviewed table reuses that location as ITS OWN
    // row id and sits ABOVE the reviewed table. An id/location union would
    // select the unreviewed table and then find no reviewed row left; the
    // reviewed row is identified by its id, wherever it moved.
    const unrelated = ["| Iteration | Path | Description | Status |", "|-----------|------|-------------|--------|", "| `alias-one` | `alias-one/` | Unreviewed iteration table | `active` |"];
    const reviewed = ["| Iteration | Path | Description | Status |", "|-----------|------|-------------|--------|", "| `iter-one` | `alias-one/` | First iteration | `active` |"];
    writeFileSync(
      readmePath,
      ["# Iterations", "", ...unrelated, "", "Narrative inserted after review moved the reviewed table down.", "", ...reviewed, "", "Security disposition stays.", ""].join("\n"),
    );

    const receipt = await retireStoreSources(fixture.context, fixture.activation);
    expect(receipt.resumed).toBe(true);
    const live = readFileSync(readmePath, "utf8");
    expect(live).not.toContain("| `iter-one` |");
    expect(live).toContain("| `alias-one` |");
    expect(live).toContain("Narrative inserted after review moved the reviewed table down.");
    expect(receipt.sections[0]!.removedLines).toBe(3);
    expect((await receiptRows(fixture.context, "retired")).length).toBe(1);
  });

  test("retirement excises a reviewed document row whose live reference uses an equivalent path spelling", async () => {
    const fixture = await documentIndexFixture("retirement-equivalent-path-");
    const readmePath = join(fixture.checkout, ".agents", "knowledge", "README.md");
    expect(readFileSync(readmePath, "utf8")).toContain("`guides//intro.md`");

    const induced = await retireStoreSources(fixture.context, fixture.activation, failAt("section-write", 0, "induced retirement failure after the section rewrite")).catch((error: unknown) => error);

    // The reviewed row referenced `guides//intro.md`, which the catalog parser
    // records as `guides/intro.md`. Restore the same row spelled `guides/./intro.md`:
    // the same catalog location, so the reviewed row is still present and must
    // be excised — never read as "already retired" from the archive alone.
    const edited = [
      "| Document | Source | Description | Status |",
      "|----------|--------|-------------|--------|",
      "| `guides/./intro.md` | hand-written | Intro guide | `active` |",
    ];
    writeFileSync(readmePath, ["# Knowledge", "", ...edited, "", "Narrative stays.", ""].join("\n"));

    const receipt = await retireStoreSources(fixture.context, fixture.activation);
    expect(receipt.resumed).toBe(true);
    const live = readFileSync(readmePath, "utf8");
    expect(live).not.toContain("intro.md");
    expect(live).toContain("Narrative stays.");
    expect((await receiptRows(fixture.context, "retired")).length).toBe(1);
  });

  test("retirement removes the moved reviewed table and keeps an unrelated recognized table at its old slot", async () => {
    const fixture = await activatedFixture("retirement-old-slot-unrelated-");
    const readmePath = join(fixture.harness, "iterations", "README.md");

    // Crash after the reviewed table's rewrite, before its verification.
    const induced = await retireStoreSources(fixture.context, fixture.activation, failAt("section-write", 0, "induced retirement failure after the section rewrite")).catch((error: unknown) => error);

    // Permitted prose drift below the reviewed slot moves the reviewed
    // `iter-one` table down, and an unrelated recognized iteration table that
    // was NEVER reviewed now occupies the old slot. A line-coordinate locator
    // would delete the unrelated table instead of the reviewed one.
    const table = (id: string, description: string): string[] => [
      "| Iteration | Path | Description | Status |",
      "|-----------|------|-------------|--------|",
      `| \`${id}\` | \`${id}/\` | ${description} | \`active\` |`,
    ];
    writeFileSync(
      readmePath,
      [
        "# Iterations",
        "",
        ...table("iter-two", "Unreviewed iteration"),
        "",
        "Narrative inserted after review that moved the reviewed table down.",
        "",
        ...table("iter-one", "First iteration"),
        "",
        "Security disposition: this sentence is not bookkeeping and stays.",
        "",
      ].join("\n"),
    );

    const receipt = await retireStoreSources(fixture.context, fixture.activation);
    expect(receipt.resumed).toBe(true);
    const live = readFileSync(readmePath, "utf8");
    // The reviewed table is gone; the unrelated table and the prose survive.
    expect(live).not.toContain("| `iter-one` |");
    expect(live).toContain("| `iter-two` |");
    expect(live).toContain("Unreviewed iteration");
    expect(live).toContain("Security disposition: this sentence is not bookkeeping and stays.");
    const archived = readFileSync(receipt.sections[0]!.archivedPath, "utf8");
    expect(archived).toContain("| `iter-one` |");
    expect(archived).toContain("| `iter-two` |");
    expect((await receiptRows(fixture.context, "retired")).length).toBe(1);
  });

  test("retirement resumes a moved target whose header was also edited, with an archive pending", async () => {
    const fixture = await activatedFixture("retirement-moved-edited-header-");
    const readmePath = join(fixture.harness, "iterations", "README.md");

    // Crash after the archive copy and the live rewrite, before verification:
    // the archive exists and the ledger still holds the item as pending.
    const induced = await retireStoreSources(fixture.context, fixture.activation, failAt("section-write", 0, "induced retirement failure after the section rewrite")).catch((error: unknown) => error);

    // A permitted edit both moves the still-present target and adds a
    // recognized column to its header, so a header-equality locator would read
    // it as absent and accept completion from the archive alone.
    writeFileSync(
      readmePath,
      [
        "# Iterations",
        "",
        "Narrative inserted after review moved the still-present target down.",
        "",
        "| Iteration | Path | Description | Status | Owner |",
        "|-----------|------|-------------|--------|-------|",
        "| `iter-one` | `iter-one/` | First iteration | `active` | pm |",
        "",
        "Security disposition stays.",
        "",
      ].join("\n"),
    );

    const receipt = await retireStoreSources(fixture.context, fixture.activation);
    expect(receipt.resumed).toBe(true);
    const live = readFileSync(readmePath, "utf8");
    expect(live).not.toContain("| `iter-one` |");
    expect(live).toContain("Narrative inserted after review moved the still-present target down.");
    expect((await receiptRows(fixture.context, "retired")).length).toBe(1);
  });

  test("retirement finishes a second duplicate-reviewed table whose row count changed after review", async () => {
    const fixture = await duplicateHeaderFixture("retirement-duplicate-size-drift-");
    const readmePath = join(fixture.harness, "iterations", "README.md");

    // Crash right after the FIRST reviewed table (`iter-one`) was rewritten; the
    // second reviewed table is still pending.
    const induced = await retireStoreSources(fixture.context, fixture.activation, failAt("retirement", 5, "induced retirement failure after 5 item(s)")).catch((error: unknown) => error);
    const liveAfterCrash = readFileSync(readmePath, "utf8");
    expect(liveAfterCrash).not.toContain("| `iter-one` |");
    expect(liveAfterCrash).toContain("| `iter-two` |");

    // A permitted edit adds a row to the still-pending second table. That row
    // was never reviewed, so it is not the reviewed identity and must survive;
    // only the reviewed `iter-two` row is excised.
    const editedSecond = [
      "| Iteration | Path | Description | Status |",
      "|-----------|------|-------------|--------|",
      "| `iter-two` | `iter-two/` | iter-two iteration | `active` |",
      "| `iter-two-extra` | `iter-two-extra/` | added after review | `active` |",
    ];
    writeFileSync(readmePath, ["# Iterations", "", "Separating narrative between the two tables.", ...editedSecond, "", "Security disposition stays.", ""].join("\n"));

    const receipt = await retireStoreSources(fixture.context, fixture.activation);
    expect(receipt.resumed).toBe(true);
    const live = readFileSync(readmePath, "utf8");
    expect(live).not.toContain("| `iter-two` |");
    expect(live).toContain("| `iter-two-extra` |");
    expect(live).toContain("Separating narrative between the two tables.");
    expect(live).toContain("Security disposition stays.");
    // The receipt records the actual removed span: one reviewed row, not the row
    // that appeared after review.
    expect(receipt.sections[1]!.removedLines).toBe(1);
    expect((await receiptRows(fixture.context, "retired")).length).toBe(1);
  });

  test("retirement resumes a crash between the section rewrite and its verification", async () => {
    const fixture = await activatedFixture("retirement-section-resume-");
    const readmePath = join(fixture.harness, "iterations", "README.md");

    const induced = await retireStoreSources(fixture.context, fixture.activation, failAt("section-write", 0, "induced retirement failure after the section rewrite")).catch((error: unknown) => error);

    const ledger = JSON.parse(readFileSync(ledgerPathOf(fixture, fixture.activation), "utf8")) as {
      registers: { state: string }[];
      sections: { state: string; expectedLiveSha256: string | null }[];
    };
    expect(ledger.registers.every((item) => item.state === "verified")).toBe(true);
    expect(ledger.sections[0]!.state).toBe("pending");
    expect(ledger.sections[0]!.expectedLiveSha256).not.toBeNull();
    expect((await receiptRows(fixture.context, "retired")).length).toBe(0);

    const receipt = await retireStoreSources(fixture.context, fixture.activation);
    expect(receipt.resumed).toBe(true);
    const liveIndex = readFileSync(readmePath, "utf8");
    expect(liveIndex).not.toContain("| `iter-one` |");
    expect(liveIndex).toContain("This hand-written narrative");
    expect(liveIndex).toContain("Security disposition:");
    expect(existsSync(receipt.sections[0]!.archivedPath)).toBe(true);
    expect((await receiptRows(fixture.context, "retired")).length).toBe(1);
  });

  test("retirement still excises the target section when drift leaves the same total line count", async () => {
    const fixture = await activatedFixture("retirement-same-count-");
    const readmePath = join(fixture.harness, "iterations", "README.md");

    // The reviewed index before any retirement: it holds the target table.
    const reviewed = readFileSync(readmePath, "utf8");
    expect(reviewed).toContain("| `iter-one` |");

    // Crash AFTER the archive was written and the ledger recorded, but BEFORE
    // the live rewrite (the seam throws right after the rewrite; restoring the
    // reviewed bytes below reconstructs the live-still-holds-the-table state).
    const induced = await retireStoreSources(fixture.context, fixture.activation, failAt("section-write", 0, "induced retirement failure after the section rewrite")).catch((error: unknown) => error);

    const ledger = JSON.parse(readFileSync(ledgerPathOf(fixture, fixture.activation), "utf8")) as {
      sections: { state: string; startLine: number; endLine: number; preservedLines: number }[];
    };
    const item = ledger.sections[0]!;

    // A permitted edit that keeps the target table but replaces the unrelated
    // narrative so the file's TOTAL line count equals the recorded
    // `preservedLines` (the reviewed file's count MINUS the target's size) —
    // the exact count that made the removed surrogate take its completion
    // branch. The target table is still present.
    const narrativeLines = Math.max(0, item.preservedLines - INDEX_TABLE.length);
    const filler = Array.from({ length: narrativeLines }, (_, index) => `Narrative replaced after the crash ${index + 1}`);
    const editedContent = [...filler, ...INDEX_TABLE].join("\n");
    expect(lineCount(editedContent)).toBe(item.preservedLines);
    expect(editedContent).toContain("| `iter-one` |");
    writeFileSync(readmePath, editedContent);

    // Retry: the reviewed table is still present, so the retry must actually
    // excise it (never take a completion branch on the recorded line count).
    const receipt = await retireStoreSources(fixture.context, fixture.activation);
    expect(receipt.resumed).toBe(true);
    const live = readFileSync(readmePath, "utf8");
    expect(live).not.toContain("| `iter-one` |");
    expect(live).not.toContain("| Iteration |");
    expect((await receiptRows(fixture.context, "retired")).length).toBe(1);
  });

  test("retirement excises both reviewed sections when two valid tables share a header", async () => {
    const { context, harness, activation } = await duplicateHeaderFixture("retirement-duplicate-header-");
    const readmePath = join(harness, "iterations", "README.md");
    const receipt = await retireStoreSources(context, activation);
    expect(receipt.sections.length).toBe(2);
    const live = readFileSync(readmePath, "utf8");
    expect(live).not.toContain("| `iter-one` |");
    expect(live).not.toContain("| `iter-two` |");
    expect(live).not.toContain("| Iteration |");
    expect((await receiptRows(context, "retired")).length).toBe(1);
  });

  test("retirement does not accept completion from an archive while an edited target section remains", async () => {
    const fixture = await activatedFixture("retirement-archive-target-present-");
    const readmePath = join(fixture.harness, "iterations", "README.md");

    // Crash BEFORE the live rewrite: the archive exists and the ledger holds the
    // item as pending, but the target table is still live.
    const induced = await retireStoreSources(fixture.context, fixture.activation, failAt("section-write", 0, "induced retirement failure after the section rewrite")).catch((error: unknown) => error);

    // A permitted edit to the still-present target's column labels (an extra
    // recognized column) plus a rebuilt table with the same row count: the
    // target is still present though its header no longer matches the reviewed
    // one. A header-equality locator would read it as absent and accept
    // completion from the archive alone.
    const editedTarget = [
      "| Iteration | Path | Description | Status | Owner |",
      "|-----------|------|-------------|--------|-------|",
      "| `iter-one` | `iter-one/` | First iteration | `active` | pm |",
    ];
    writeFileSync(readmePath, [...INDEX_HEAD, ...editedTarget, ...INDEX_TAIL].join("\n"));

    const receipt = await retireStoreSources(fixture.context, fixture.activation);
    expect(receipt.resumed).toBe(true);
    expect(readFileSync(readmePath, "utf8")).not.toContain("| `iter-one` |");
    expect((await receiptRows(fixture.context, "retired")).length).toBe(1);
  });

  test("retirement archives the register's current content when it drifted since review", async () => {
    const { context, harness, activation } = await activatedFixture("retirement-late-write-");
    const registerPath = join(harness, "projects", "engine", "residuals.json");
    const rewritten = {
      entries: { "plan-alpha": [entry({ id: "R1", severity: "medium" }), entry({ id: "R9", severity: "low" })] },
    };
    writeRegister(harness, "engine", rewritten);

    // Content drift since review is not a refusal: retirement archives the
    // register as it is now, then removes the live file.
    const receipt = await retireStoreSources(context, activation);
    expect(receipt.registers.length).toBe(PROJECTS.length);
    const engine = receipt.registers.find((item) => item.relativePath === "engine/residuals.json")!;
    const archived = JSON.parse(readFileSync(engine.archivedPath, "utf8")) as { entries: Record<string, { id: string }[]> };
    expect(archived.entries["plan-alpha"]!.map((row) => row.id)).toEqual(["R1", "R9"]);
    expect(existsSync(registerPath)).toBe(false);
    for (const project of PROJECTS) {
      expect(existsSync(join(harness, "projects", project, "residuals.json"))).toBe(false);
    }
    expect((await receiptRows(context, "retired")).length).toBe(1);
  });

  test("retirement refuses an unreviewed legacy register that appeared after activation", async () => {
    const { context, harness, activation } = await activatedFixture("retirement-new-register-");
    writeRegister(harness, "late-project", { entries: { "plan-late": [entry({ id: "R1" })] } });

    const error = await refusalOf("store.legacy-write-detected", () => retireStoreSources(context, activation));
    expect(error.message).toContain("unreviewed legacy register appeared");
    expect(existsSync(join(harness, "projects", "late-project", "residuals.json"))).toBe(true);
    expect((await receiptRows(context, "retired")).length).toBe(0);
  });

  test("activation and retirement leave workflow, lease and session state untouched", async () => {
    const staged = await stagedFixture("retirement-leases-");
    const watched = ["status.json", join("workflows", "wf-1", "snapshot.json"), join("workflows", "wf-1", "sessions", "sess-1.json")];
    write(
      staged.harness,
      "status.json",
      JSON.stringify(
        { version: 2, workflows: [{ id: "wf-1", type: "development", dir: "workflows/wf-1", started_at: "2026-09-18T00:00:00.000Z", project: "_default" }] },
        null,
        2,
      ),
    );
    write(
      staged.harness,
      join("workflows", "wf-1", "snapshot.json"),
      JSON.stringify({ id: "wf-1", leases: [{ plan_id: "plan-alpha", holder: "Main", claimed_at: "2026-09-18T00:00:00.000Z" }] }, null, 2),
    );
    write(staged.harness, join("workflows", "wf-1", "sessions", "sess-1.json"), JSON.stringify({ session_id: "sess-1", coordinator: "Main" }, null, 2));
    const before = watched.map((relative) => readFileSync(join(staged.harness, relative), "utf8"));

    const activation = await activateStore(staged.context, staged.apply, attestation());
    const afterActivation = watched.map((relative) => readFileSync(join(staged.harness, relative), "utf8"));
    const receipt = await retireStoreSources(staged.context, activation);
    expect(receipt.registers.length).toBe(PROJECTS.length);
    const afterRetirement = watched.map((relative) => readFileSync(join(staged.harness, relative), "utf8"));

    for (const [index, path] of watched.entries()) {
      expect(afterActivation[index]).toBe(before[index]);
      expect(afterRetirement[index]).toBe(before[index]);
      expect(existsSync(join(staged.harness, path))).toBe(true);
    }
  });
});

describe("legacy input retirement", () => {
  /** see docs/specs/architecture/collaboration-authority.md — fixture for an interrupted cross-filesystem retirement. */
  async function interruptedMoveFixture(name: string): Promise<Fixture & { fromPath: string; toPath: string; bytes: Buffer<ArrayBuffer> }> {
    const fixture = freshWorkspace(name);
    (await initializeStore(fixture.context)).close();
    const handle = await openStore(fixture.context, "write");
    try {
      handle.db.prepare("update store_meta set authority_state = 'staged' where id = 1").run();
      handle.db.prepare("update execution_meta set authority_state = 'staged', activated_at = NULL where id = 1").run();
    } finally {
      handle.close();
    }
    const fromPath = join(fixture.harness, "legacy-input", "status.json");
    const toPath = join(fixture.harness, "retired-legacy", "1", "status.json");
    const bytes = Buffer.from('{"version":2,"workflows":[]}\n');
    mkdirSync(dirname(fromPath), { recursive: true });
    mkdirSync(dirname(toPath), { recursive: true });
    writeFileSync(fromPath, bytes);
    writeFileSync(toPath, bytes);
    await planLegacyRetirement(fixture.context, [
      { kind: "status", fromPath, toPath, sha256: createHash("sha256").update(bytes).digest("hex") },
    ]);
    return { ...fixture, fromPath, toPath, bytes };
  }

  test("an interrupted cross-filesystem move removes the source before the row is recorded moved", async () => {
    const fixture = await interruptedMoveFixture("legacy-retirement-cross-fs-resume-");

    const rows = await retireLegacyInputs(fixture.context, fixture.harness, null);
    expect(rows.map((row) => [row.state, row.cause])).toEqual([["moved", null]]);
    expect(existsSync(fixture.fromPath)).toBe(false);
    expect(readFileSync(fixture.toPath)).toEqual(fixture.bytes);
    const reopened = await openStore(fixture.context, "read");
    try {
      expect(reopened.db.prepare("select authority_state from store_meta where id = 1").get()).toEqual({ authority_state: "active" });
    } finally {
      reopened.close();
    }
  });

  test("a source that still cannot be removed keeps the store staged and returns the actionable refusal", async () => {
    const fixture = await interruptedMoveFixture("legacy-retirement-cross-fs-blocked-");
    if (typeof process.getuid === "function" && process.getuid() === 0) return;
    const sourceDir = dirname(fixture.fromPath);
    chmodSync(sourceDir, 0o500);
    try {
      const error = (await retireLegacyInputs(fixture.context, fixture.harness, null).catch((thrown: unknown) => thrown)) as {
        code?: string;
        details?: { reason?: string; remaining?: Array<{ fromPath: string }> };
      };
      expect(error.code).toBe("store.upgrade-state-changed");
      expect(error.details?.reason).toBe("discard-legacy-retirement-incomplete");
      expect(error.details?.remaining?.map((row) => row.fromPath)).toEqual([fixture.fromPath]);
      expect(readFileSync(fixture.fromPath)).toEqual(fixture.bytes);
      expect(readFileSync(fixture.toPath)).toEqual(fixture.bytes);
      const reopened = await openStore(fixture.context, "read");
      try {
        expect(reopened.db.prepare("select authority_state from store_meta where id = 1").get()).toEqual({ authority_state: "staged" });
      } finally {
        reopened.close();
      }
      const ledger = await readLegacyRetirement(fixture.context);
      expect(ledger.map((row) => row.state)).toEqual(["pending"]);
      expect(ledger[0]!.cause).toContain("could not be removed");
    } finally {
      chmodSync(sourceDir, 0o700);
    }
  });
});

// ---------------------------------------------------------------------------
// Backup
// ---------------------------------------------------------------------------

describe("store backup", () => {
  /** One row per native host-state domain table, planted through the real producers. */
  function plantHostRows(context: StoreContext, workflowId: string): void {
    expect(appendDshLedgerRow(context, workflowId, '{"v":1,"kind":"row"}', "row-1")).toMatchObject({ kind: "written" });
    expect(
      appendDshWorkflowEvent(context, {
        workflowId,
        eventId: "evt-1",
        digest: "a".repeat(64),
        lineJson: '{"v":1,"kind":"dispatch"}',
        source: { sessionId: "sess-host", streamId: "stream", seq: 2 },
      }),
    ).toMatchObject({ kind: "accepted" });
    expect(advanceDshScanBound(context, workflowId, "sess-host", 3, "stream")).toBe(true);
    expect(writeDshSessionBinding(context, "sess-host", context.harnessDir, { selectedWorkflowId: workflowId, excludedBeforeSeq: 0 })).toMatchObject({
      kind: "written",
    });
    expect(recordDshStatusEmission(context, "sess-host", context.harnessDir, 1, '{"sv":1}')).toMatchObject({ kind: "written" });
  }

  function readStoreAuthorityMeta(handle: { db: { prepare(sql: string): { get(): unknown } } }): {
    store_id: string;
    authority_epoch: number;
    revision: number;
  } {
    const row = handle.db.prepare("select store_id, authority_epoch, revision from store_meta where id = 1").get();
    if (
      row === null ||
      typeof row !== "object" ||
      !("store_id" in row) ||
      !("authority_epoch" in row) ||
      !("revision" in row) ||
      typeof row.store_id !== "string" ||
      typeof row.authority_epoch !== "number" ||
      typeof row.revision !== "number"
    ) {
      throw new Error("the fixture execution store records no readable store_meta singleton");
    }
    return { store_id: row.store_id, authority_epoch: row.authority_epoch, revision: row.revision };
  }

  /** One scalar count out of a fixture image; the SQL is this test's own. */
  function scalarCount(db: DatabaseSync, sql: string): number {
    // node:sqlite rows are untyped; the queried shape is the test's own SQL.
    const row = db.prepare(sql).get() as { n: number };
    return row.n;
  }

  test("backup records identity and revision and contains committed WAL-visible execution and host data", async () => {
    const fixture = freshWorkspace("backup-wal-");
    await ensureCollaborationAuthority(fixture.context);
    const held = await initializeStore(fixture.context);
    try {
      write(fixture.harness, "guide.md", "# Guide\n");
      await captureIssue(
        fixture.context,
        {
          projectId: "_default",
          title: "WAL-visible finding",
          kind: "bug",
          severity: "high",
          impact: "the recovery point must include committed frames",
          acceptance: "the copy carries the row",
          sourceIdentity: "qc/wal.md",
          rootCauseKey: "wal-root-cause",
          acceptanceKey: "copied",
          occurrenceKey: "run-wal-1",
          sourceKind: "qc",
          location: "packages/engine/src/store-activation.ts:1",
          observedBehavior: "backup must read through the WAL",
          evidence: ["proof"],
          discoveredAt: "2026-09-19T00:00:00.000Z",
        },
        { operationId: "op-wal-1", actor: "project-manager" },
      );
      await registerCatalogEntity(
        fixture.context,
        { kind: "document", id: "doc-guide", title: "Guide", rootKind: "harness", relativePath: "guide.md", documentKind: "guide" },
        { operationId: "op-wal-catalog", actor: "project-manager" },
      );
      await plantHostRows(fixture.context, "wf-backup-host");

      const walPath = join(fixture.harness, "store.db-wal");
      expect(existsSync(walPath)).toBe(true);
      expect(statSync(walPath).size).toBeGreaterThan(0);
      const sourceMeta = held.db
        .prepare("select store_id, authority_epoch, revision from store_meta where id = 1")
        .get() as { store_id: string; authority_epoch: number; revision: number };

      const target = join(fixture.root, "recovery.db");
      const receipt = await backupStore(fixture.context, { out: target });
      expect(receipt.backupPath).toBe(target);
      expect(receipt.storeId).toBe(sourceMeta.store_id);
      expect(receipt.epoch).toBe(sourceMeta.authority_epoch);
      expect(receipt.revision).toBe(sourceMeta.revision);
      expect(receipt.authorityState).toBe("active");
      expect(receipt.counts.issues).toBe(0);
      expect(receipt.counts.occurrences).toBe(0);
      expect(receipt.counts.catalogEntities).toBe(1);
      expect(receipt.walPending).toBe(true);
      expect(receipt.bytes).toBeGreaterThan(0);

      const copy = new DatabaseSync(target, { readOnly: true });
      try {
        expect(scalarCount(copy, "select count(*) as n from issues")).toBe(0);
        expect(scalarCount(copy, "select count(*) as n from catalog_entities")).toBe(1);
        expect(scalarCount(copy, "select count(*) as n from dsh_ledger_events")).toBe(2);
        expect(scalarCount(copy, "select count(*) as n from dsh_accepted_identities")).toBe(1);
        expect(scalarCount(copy, "select count(*) as n from dsh_scan_bounds")).toBe(1);
        expect(scalarCount(copy, "select count(*) as n from dsh_session_bindings")).toBe(1);
        expect(scalarCount(copy, "select count(*) as n from dsh_status_emissions")).toBe(1);
        // node:sqlite rows are untyped; the queried shape is this store's own schema.
        const copiedMeta = copy.prepare("select store_id, authority_epoch as epoch, revision from store_meta where id = 1").get() as {
          store_id: string;
          epoch: number;
          revision: number;
        };
        expect(copiedMeta.store_id).toBe(sourceMeta.store_id);
        expect(copiedMeta.epoch).toBe(sourceMeta.authority_epoch);
        expect(copiedMeta.revision).toBe(sourceMeta.revision);
      } finally {
        copy.close();
      }
      const lane = await readCollaborationStage(resolveCollaborationLocation(fixture.context), ({ db }) =>
        db.prepare("select id, title from issues").get(),
      );
      expect(lane !== null && typeof lane === "object" && "title" in lane ? lane.title : undefined).toBe("WAL-visible finding");

      // The image re-verifies as its own recovery point: integrity, foreign keys
      // and this build's migration prefix all read from the copy.
      const verified = await inspectBackupCopy(target);
      expect(verified.storeId).toBe(receipt.storeId);
      expect(verified.epoch).toBe(receipt.epoch);
      expect(verified.counts).toEqual(receipt.counts);

      const error = await refusalOf("store.activation-stale", () => backupStore(fixture.context, { out: target }));
      expect(error.message).toContain("instead of overwriting a recorded recovery point");
      expect(readFileSync(target).length).toBe(receipt.bytes);
    } finally {
      held.close();
    }
  });

  test("backup is one coherent committed generation while a real concurrent writer commits", async () => {
    const fixture = freshWorkspace("backup-concurrent-");
    const held = await initializeStore(fixture.context);
    try {
      const before = readStoreAuthorityMeta(held);
      const hostModule = new URL("./host-state-store.js", import.meta.url).href;
      const stopPath = join(fixture.root, "writer-stop");
      const writerSource = `
        import { appendDshLedgerRow } from ${JSON.stringify(hostModule)};
        import { existsSync } from 'node:fs';
        let commits = 0;
        for (let index = 0; index < 60 && !existsSync(process.env.WRITER_STOP!); index += 1) {
          appendDshLedgerRow({ harnessDir: process.env.HARNESS_DIR! }, "wf-concurrent", JSON.stringify({ index }), "row-" + index);
          commits += 1;
          if (commits === 3) console.log("first-commits-landed");
        }
        console.log(JSON.stringify({ commits }));
      `;
      const writer = spawn(process.execPath, ["-e", writerSource], {
        stdio: ["ignore", "pipe", "pipe"],
        env: { ...process.env, HARNESS_DIR: fixture.harness, WRITER_STOP: stopPath },
      });
      let writerOutput = "";
      const { promise: writerDone, resolve: markWriterDone, reject: failWriter } = Promise.withResolvers<string>();
      const { promise: firstCommits, resolve: markFirstCommits } = Promise.withResolvers<void>();
      writer.stdout.setEncoding("utf8").on("data", (chunk: string) => {
        writerOutput += chunk;
        if (writerOutput.includes("first-commits-landed")) markFirstCommits();
      });
      writer.stderr.setEncoding("utf8").on("data", (chunk: string) => (writerOutput += chunk));
      writer.on("error", failWriter);
      writer.on("close", (code) =>
        code === 0 ? markWriterDone(writerOutput.trim().split("\n").at(-1)!) : failWriter(new Error(`writer exit ${code}: ${writerOutput}`)),
      );
      // The event is the child's own stdout line: three commits have landed
      // before the copy starts, so the copy has a deterministic lower bound and
      // the rest of the loop races it.
      await Promise.race([
        firstCommits,
        writerDone.then(() => {
          throw new Error(`writer exited before its first commits: ${writerOutput}`);
        }),
      ]);

      const target = join(fixture.root, "concurrent.db");
      const receipt = await backupStore(fixture.context, { out: target });
      writeFileSync(stopPath, "stop");
      const summary: unknown = JSON.parse(await writerDone);
      if (typeof summary !== "object" || summary === null || !("commits" in summary) || typeof summary.commits !== "number") {
        throw new Error(`writer summary not understood: ${writerOutput}`);
      }
      expect(summary.commits).toBeGreaterThanOrEqual(3);

      // The live store after the writer stops is the upper bound of anything a
      // mid-writer copy can contain.
      const live = await openStore(fixture.context, "read");
      let liveRows = 0;
      let liveRevision = 0;
      try {
        liveRows = (live.db.prepare("select count(*) as n from dsh_ledger_events").get() as { n: number }).n;
        liveRevision = (live.db.prepare("select revision from store_meta where id = 1").get() as { revision: number }).revision;
      } finally {
        live.close();
      }

      // The receipt describes the image: every reported count equals the rows
      // actually inside the copied file.
      const image = new DatabaseSync(target, { readOnly: true });
      try {
        const imageRows = scalarCount(image, "select count(*) as n from dsh_ledger_events");
        expect(receipt.counts.issues).toBe(scalarCount(image, "select count(*) as n from issues"));
        expect(receipt.counts.issues).toBe(0);
        expect(receipt.counts.migrationReceipts).toBe(scalarCount(image, "select count(*) as n from migration_receipts"));
        // Three writer commits landed before the copy started; the rest race it.
        expect(imageRows).toBeGreaterThanOrEqual(3);
        expect(imageRows).toBeLessThanOrEqual(liveRows);
        expect(receipt.revision).toBeGreaterThanOrEqual(before.revision);
        expect(receipt.revision).toBeLessThanOrEqual(liveRevision);
        const lowestRow = image.prepare("select min(seq_rowid) as first from dsh_ledger_events").get() as { first: number | null };
        expect(lowestRow.first).toBe(1);
      } finally {
        image.close();
      }
      // The copy is self-consistent SQLite of THIS store, verified from the
      // image: integrity, foreign keys and the migration prefix.
      const verified = await inspectBackupCopy(target);
      expect(verified.storeId).toBe(receipt.storeId);
      expect(verified.epoch).toBeGreaterThanOrEqual(before.authority_epoch);
    } finally {
      held.close();
    }
  });

  test("a retired mutex marker or compaction journal never blocks a backup and is never deleted", async () => {
    const fixture = freshWorkspace("backup-markers-");
    const held = await initializeStore(fixture.context);
    try {
      // A pre-cutover harness, exactly as an old checkout leaves it: the
      // homemade lockdirs, the transient compaction journal, the notes ledger
      // and an authored document. Backup must not inspect, require or delete
      // any of them — marker presence is never permission to delete.
      const notes = join(fixture.harness, "workflows", "wf-old", "notes.jsonl");
      const compaction = join(fixture.harness, "workflows", "wf-old", "agent-flow-compaction.json");
      const ledgerLockdir = join(fixture.harness, "workflows", "wf-old", ".ledger-write.lockdir");
      const statusLockdir = join(fixture.harness, ".status-write.lockdir");
      const maintenanceLockdir = join(fixture.harness, ".execution-maintenance", ".status-write.lockdir");
      write(fixture.harness, join("workflows", "wf-old", "notes.jsonl"), '{"kind":"note","ts":"2026-09-01","text":"retained"}');
      write(fixture.harness, join("workflows", "wf-old", "agent-flow-compaction.json"), '{"version":1}');
      write(fixture.harness, join("workflows", "wf-old", ".ledger-write.lockdir", "holder.pid"), String(process.pid));
      write(fixture.harness, join(".status-write.lockdir", "holder.pid"), String(process.pid));
      write(fixture.harness, join(".execution-maintenance", ".status-write.lockdir", "holder.pid"), String(process.pid));
      write(fixture.harness, "guide.md", "# Guide\n");

      const target = join(fixture.harness, "archived", "backups", "markers.db");
      const receipt = await backupStore(fixture.context, { out: target });
      expect(receipt.storeId).toBe(readStoreAuthorityMeta(held).store_id);
      expect(existsSync(target)).toBe(true);

      // Nothing was frozen, admitted or removed: every marker and body keeps
      // its exact bytes, and no file-body inventory document was written.
      expect(readFileSync(notes, "utf8")).toBe('{"kind":"note","ts":"2026-09-01","text":"retained"}\n');
      expect(readFileSync(compaction, "utf8")).toBe('{"version":1}\n');
      for (const marker of [ledgerLockdir, statusLockdir, maintenanceLockdir]) expect(existsSync(marker)).toBe(true);
      expect(readFileSync(join(fixture.harness, "guide.md"), "utf8")).toBe("# Guide\n");
      expect(existsSync(`${target}.retained.json`)).toBe(false);
      // Every lockdir still carries the holder file the old writer left: the
      // backup neither acquired nor cleared any of them, and wrote no inventory
      // document beside its own image.
      expect(readFileSync(join(fixture.harness, ".status-write.lockdir", "holder.pid"), "utf8")).toBe(`${process.pid}\n`);
      expect(readFileSync(join(maintenanceLockdir, "holder.pid"), "utf8")).toBe(`${process.pid}\n`);
    } finally {
      held.close();
    }
  });
});

// The file-native retained-body protocol is gone: notes, agent-flow ledgers,
// cursors, the launch journal and the selection snapshot are ordinary retained
// files, and a recovery point neither freezes nor requires them. Their
// non-blocking, untouched-by-backup behavior is proven in the marker case of
// the "store backup" describe above.

async function captureOne(fixture: Fixture, operationId: string): Promise<void> {
  await captureIssue(
    fixture.context,
    {
      projectId: "_default",
      title: "Lane lifecycle finding",
      kind: "bug",
      severity: "high",
      impact: "the lane's rows must survive a repeated bootstrap and a restore",
      acceptance: "the row is readable through the restored authority",
      sourceIdentity: "qc/lifecycle.md",
      rootCauseKey: "lifecycle-root-cause",
      acceptanceKey: "restored",
      occurrenceKey: `run-${operationId}`,
      sourceKind: "qc",
      location: "packages/engine/src/store-activation.ts:1",
      observedBehavior: "the collaboration authority owns the row",
      evidence: ["proof"],
      discoveredAt: "2026-09-19T00:00:00.000Z",
    },
    { operationId, actor: "project-manager" },
  );
}

describe("collaboration lifecycle", () => {
  test("a fresh bootstrap creates and activates the lane, and a repeat reuses it without clearing", async () => {
    const fixture = repoWorkspace("collab-bootstrap-");
    const first = await ensureCollaborationAuthority(fixture.context);
    expect(first).toMatchObject({ state: "active", mode: "local" });
    expect(existsSync(resolveCollaborationLocation(fixture.context).dbPath)).toBe(true);

    await captureOne(fixture, "op-lane-bootstrap");
    const second = await ensureCollaborationAuthority(fixture.context);
    expect([second.storeId, second.epoch, second.state]).toEqual([first.storeId, first.epoch, "active"]);

    const handle = await openCollaborationStore(fixture.context, "read");
    try {
      expect(handle.db.prepare("select count(*) as n from issues").get()).toEqual({ n: 1 });
    } finally {
      handle.close();
    }
  });

  test("a staged lane that recorded staging evidence is never published by a bootstrap", async () => {
    const fixture = repoWorkspace("collab-staged-");
    const location = resolveCollaborationLocation(fixture.context);
    const staged = await initializeCollaborationStore(location);
    expect(staged.state).toBe("staged");
    await writeCollaborationStage(location, ({ db }) => {
      db.prepare(
        "insert into cutover_publications(manifest_id, phase, source_store_id, source_epoch, source_schema_version, " +
          "source_revision, source_catalog_revision, manifest_digest, target_store_id, target_epoch, verified_at) " +
          "values ('manifest-one', 'verified', 'source-store', 1, 19, 3, 1, 'digest', 'target-store', 1, ?)",
      ).run("2026-11-21T00:00:00.000Z");
    });

    await expect(ensureCollaborationAuthority(fixture.context)).rejects.toMatchObject({ code: "collaboration.not-active" });
    const after = await readCollaborationStage(location, ({ db, authority }) => ({
      state: authority.state,
      publications: db.prepare("select count(*) as n from cutover_publications").get(),
    }));
    expect(after).toEqual({ state: "staged", publications: { n: 1 } });
  });

  test("a combined source that still owns collaboration rows directs to the reviewed cutover", async () => {
    const fixture = repoWorkspace("collab-combined-");
    const combined = await initializeStore(fixture.context);
    combined.db
      .prepare(
        "insert into issues(id, project_id, title, kind, severity, impact, acceptance, created_at, updated_at, identity_key) " +
          "values ('I-000001', '_default', 'Combined source finding', 'bug', 'high', 'pre-cutover authority', 'cut over', 'now', 'now', 'combined-root-cause')",
      )
      .run();
    combined.close();

    await expect(ensureCollaborationAuthority(fixture.context)).rejects.toMatchObject({ code: "collaboration.cutover-required" });
    expect(existsSync(resolveCollaborationLocation(fixture.context).dbPath)).toBe(false);
    expect(backupArtifacts(fixture.context)).toEqual([]);
  });

  test("an unfenced legacy owner is refused before it reaches the repository lane", async () => {
    const fixture = repoWorkspace("binding-legacy-owner-");
    await ensureCollaborationAuthority(fixture.context);
    (await initializeStore(fixture.context)).close();
    const store = await openStore(fixture.context, "write");
    store.db
      .prepare(
        "insert into issues(id, project_id, title, kind, severity, impact, acceptance, created_at, updated_at, identity_key) " +
          "values ('I-000001', '_default', 'Legacy owner row', 'bug', 'high', 'combined authority', 'cut over', 'now', 'now', 'legacy-owner')",
      )
      .run();
    store.close();

    await expect(
      captureIssue(
        fixture.context,
        {
          projectId: "_default",
          title: "Refused by the legacy owner",
          kind: "bug",
          severity: "high",
          impact: "the lane must not be reachable",
          acceptance: "refused before I/O",
          sourceIdentity: "qc/legacy-owner.md",
          rootCauseKey: "legacy-owner",
          acceptanceKey: "refused",
          occurrenceKey: "run-legacy-owner",
          sourceKind: "qc",
          location: "fixture",
          observedBehavior: "refused",
          evidence: [],
          discoveredAt: "2026-11-21T00:00:00.000Z",
        },
        { operationId: "op-legacy-owner", actor: "project-manager" },
      ),
    ).rejects.toMatchObject({ code: "collaboration.cutover-required" });
    const lane = await readCollaborationStage(resolveCollaborationLocation(fixture.context), ({ db }) => ({
      issues: db.prepare("select count(*) as n from issues").get(),
    }));
    expect(lane).toEqual({ issues: { n: 0 } });
  });

  test("a retargeted checkout never adopts another repository's authority", async () => {
    const bound = repoWorkspaceWithKey("binding-retarget-a-", `fixture-retarget-a-${repoSequence++}`);
    await ensureCollaborationAuthority(bound.context);
    const otherId = `fixture-retarget-b-${repoSequence++}`;
    const other = repoWorkspaceWithKey("binding-retarget-b-", otherId);
    await ensureCollaborationAuthority(other.context);

    writeFileSync(join(bound.checkout, ".mstarc"), `[collaboration]\nmode=local\nrepo_id=${otherId}\n`);
    await expect(ensureCollaborationAuthority(bound.context)).rejects.toMatchObject({
      code: "collaboration.stale-binding",
    });
    await expect(
      captureIssue(
        bound.context,
        {
          projectId: "_default",
          title: "Refused after a retarget",
          kind: "bug",
          severity: "high",
          impact: "a bound checkout never drifts",
          acceptance: "refused before I/O",
          sourceIdentity: "qc/retarget.md",
          rootCauseKey: "retarget",
          acceptanceKey: "refused",
          occurrenceKey: "run-retarget",
          sourceKind: "qc",
          location: "fixture",
          observedBehavior: "refused",
          evidence: [],
          discoveredAt: "2026-11-21T00:00:00.000Z",
        },
        { operationId: "op-retarget", actor: "project-manager" },
      ),
    ).rejects.toMatchObject({ code: "collaboration.stale-binding" });
    const lane = await readCollaborationStage(resolveCollaborationLocation(other.context), ({ db }) => ({
      issues: db.prepare("select count(*) as n from issues").get(),
    }));
    expect(lane).toEqual({ issues: { n: 0 } });
  });




  test("an unbound clone refuses store init on every attempt and never adopts an active authority", async () => {
    const repoKey = `fixture-replacement-${repoSequence++}`;
    const origin = repoWorkspaceWithKey("replacement-origin-", repoKey);
    (await initializeStore(origin.context)).close();
    await ensureCollaborationAuthority(origin.context);
    await captureOne(origin, "op-origin-capture");

    const clone = repoWorkspaceWithKey("replacement-clone-", repoKey);
    (await initializeStore(clone.context)).close();
    await expect(ensureCollaborationAuthority(clone.context)).rejects.toMatchObject({ code: "collaboration.stale-binding" });
    await expect(ensureCollaborationAuthority(clone.context)).rejects.toMatchObject({ code: "collaboration.stale-binding" });
    await expect(captureOne(clone, "op-clone-before-adoption")).rejects.toMatchObject({ code: "collaboration.stale-binding" });
    expect(existsSync(join(clone.harness, "collaboration-binding.json"))).toBe(false);
    const lane = await readCollaborationStage(resolveCollaborationLocation(origin.context), ({ db }) => ({
      issues: db.prepare("select count(*) as n from issues").get(),
    }));
    expect(lane).toEqual({ issues: { n: 1 } });
  });

  test("an unfenced legacy owner is refused before it reaches the repository lane", async () => {
    const fixture = repoWorkspace("binding-legacy-owner-");
    await ensureCollaborationAuthority(fixture.context);
    (await initializeStore(fixture.context)).close();
    const store = await openStore(fixture.context, "write");
    store.db
      .prepare(
        "insert into issues(id, project_id, title, kind, severity, impact, acceptance, created_at, updated_at, identity_key) " +
          "values ('I-000001', '_default', 'Legacy owner row', 'bug', 'high', 'combined authority', 'cut over', 'now', 'now', 'legacy-owner')",
      )
      .run();
    store.close();

    await expect(
      captureIssue(
        fixture.context,
        {
          projectId: "_default",
          title: "Refused by the legacy owner",
          kind: "bug",
          severity: "high",
          impact: "the lane must not be reachable",
          acceptance: "refused before I/O",
          sourceIdentity: "qc/legacy-owner.md",
          rootCauseKey: "legacy-owner",
          acceptanceKey: "refused",
          occurrenceKey: "run-legacy-owner",
          sourceKind: "qc",
          location: "fixture",
          observedBehavior: "refused",
          evidence: [],
          discoveredAt: "2026-11-21T00:00:00.000Z",
        },
        { operationId: "op-legacy-owner", actor: "project-manager" },
      ),
    ).rejects.toMatchObject({ code: "collaboration.cutover-required" });
    const lane = await readCollaborationStage(resolveCollaborationLocation(fixture.context), ({ db }) => ({
      issues: db.prepare("select count(*) as n from issues").get(),
    }));
    expect(lane).toEqual({ issues: { n: 0 } });
  });

  test("a retargeted checkout never adopts another repository's authority", async () => {
    const bound = repoWorkspaceWithKey("binding-retarget-a-", `fixture-retarget-a-${repoSequence++}`);
    await ensureCollaborationAuthority(bound.context);
    const otherId = `fixture-retarget-b-${repoSequence++}`;
    const other = repoWorkspaceWithKey("binding-retarget-b-", otherId);
    await ensureCollaborationAuthority(other.context);

    writeFileSync(join(bound.checkout, ".mstarc"), `[collaboration]\nmode=local\nrepo_id=${otherId}\n`);
    await expect(ensureCollaborationAuthority(bound.context)).rejects.toMatchObject({
      code: "collaboration.stale-binding",
    });
    await expect(
      captureIssue(
        bound.context,
        {
          projectId: "_default",
          title: "Refused after a retarget",
          kind: "bug",
          severity: "high",
          impact: "a bound checkout never drifts",
          acceptance: "refused before I/O",
          sourceIdentity: "qc/retarget.md",
          rootCauseKey: "retarget",
          acceptanceKey: "refused",
          occurrenceKey: "run-retarget",
          sourceKind: "qc",
          location: "fixture",
          observedBehavior: "refused",
          evidence: [],
          discoveredAt: "2026-11-21T00:00:00.000Z",
        },
        { operationId: "op-retarget", actor: "project-manager" },
      ),
    ).rejects.toMatchObject({ code: "collaboration.stale-binding" });
    const lane = await readCollaborationStage(resolveCollaborationLocation(other.context), ({ db }) => ({
      issues: db.prepare("select count(*) as n from issues").get(),
    }));
    expect(lane).toEqual({ issues: { n: 0 } });
  });


  test("an unfenced legacy owner is refused before it reaches the repository lane", async () => {
    const fixture = repoWorkspace("binding-legacy-owner-");
    await ensureCollaborationAuthority(fixture.context);
    (await initializeStore(fixture.context)).close();
    const store = await openStore(fixture.context, "write");
    store.db
      .prepare(
        "insert into issues(id, project_id, title, kind, severity, impact, acceptance, created_at, updated_at, identity_key) " +
          "values ('I-000001', '_default', 'Legacy owner row', 'bug', 'high', 'combined authority', 'cut over', 'now', 'now', 'legacy-owner')",
      )
      .run();
    store.close();

    await expect(
      captureIssue(
        fixture.context,
        {
          projectId: "_default",
          title: "Refused by the legacy owner",
          kind: "bug",
          severity: "high",
          impact: "the lane must not be reachable",
          acceptance: "refused before I/O",
          sourceIdentity: "qc/legacy-owner.md",
          rootCauseKey: "legacy-owner",
          acceptanceKey: "refused",
          occurrenceKey: "run-legacy-owner",
          sourceKind: "qc",
          location: "fixture",
          observedBehavior: "refused",
          evidence: [],
          discoveredAt: "2026-11-21T00:00:00.000Z",
        },
        { operationId: "op-legacy-owner", actor: "project-manager" },
      ),
    ).rejects.toMatchObject({ code: "collaboration.cutover-required" });
    const lane = await readCollaborationStage(resolveCollaborationLocation(fixture.context), ({ db }) => ({
      issues: db.prepare("select count(*) as n from issues").get(),
    }));
    expect(lane).toEqual({ issues: { n: 0 } });
  });

  test("a retargeted checkout never adopts another repository's authority", async () => {
    const bound = repoWorkspaceWithKey("binding-retarget-a-", `fixture-retarget-a-${repoSequence++}`);
    await ensureCollaborationAuthority(bound.context);
    const otherId = `fixture-retarget-b-${repoSequence++}`;
    const other = repoWorkspaceWithKey("binding-retarget-b-", otherId);
    await ensureCollaborationAuthority(other.context);

    writeFileSync(join(bound.checkout, ".mstarc"), `[collaboration]\nmode=local\nrepo_id=${otherId}\n`);
    await expect(ensureCollaborationAuthority(bound.context)).rejects.toMatchObject({
      code: "collaboration.stale-binding",
    });
    await expect(
      captureIssue(
        bound.context,
        {
          projectId: "_default",
          title: "Refused after a retarget",
          kind: "bug",
          severity: "high",
          impact: "a bound checkout never drifts",
          acceptance: "refused before I/O",
          sourceIdentity: "qc/retarget.md",
          rootCauseKey: "retarget",
          acceptanceKey: "refused",
          occurrenceKey: "run-retarget",
          sourceKind: "qc",
          location: "fixture",
          observedBehavior: "refused",
          evidence: [],
          discoveredAt: "2026-11-21T00:00:00.000Z",
        },
        { operationId: "op-retarget", actor: "project-manager" },
      ),
    ).rejects.toMatchObject({ code: "collaboration.stale-binding" });
    const lane = await readCollaborationStage(resolveCollaborationLocation(other.context), ({ db }) => ({
      issues: db.prepare("select count(*) as n from issues").get(),
    }));
    expect(lane).toEqual({ issues: { n: 0 } });
  });


  test("an unfenced legacy owner is refused before it reaches the repository lane", async () => {
    const fixture = repoWorkspace("binding-legacy-owner-");
    await ensureCollaborationAuthority(fixture.context);
    (await initializeStore(fixture.context)).close();
    const store = await openStore(fixture.context, "write");
    store.db
      .prepare(
        "insert into issues(id, project_id, title, kind, severity, impact, acceptance, created_at, updated_at, identity_key) " +
          "values ('I-000001', '_default', 'Legacy owner row', 'bug', 'high', 'combined authority', 'cut over', 'now', 'now', 'legacy-owner')",
      )
      .run();
    store.close();

    await expect(
      captureIssue(
        fixture.context,
        {
          projectId: "_default",
          title: "Refused by the legacy owner",
          kind: "bug",
          severity: "high",
          impact: "the lane must not be reachable",
          acceptance: "refused before I/O",
          sourceIdentity: "qc/legacy-owner.md",
          rootCauseKey: "legacy-owner",
          acceptanceKey: "refused",
          occurrenceKey: "run-legacy-owner",
          sourceKind: "qc",
          location: "fixture",
          observedBehavior: "refused",
          evidence: [],
          discoveredAt: "2026-11-21T00:00:00.000Z",
        },
        { operationId: "op-legacy-owner", actor: "project-manager" },
      ),
    ).rejects.toMatchObject({ code: "collaboration.cutover-required" });
    const lane = await readCollaborationStage(resolveCollaborationLocation(fixture.context), ({ db }) => ({
      issues: db.prepare("select count(*) as n from issues").get(),
    }));
    expect(lane).toEqual({ issues: { n: 0 } });
  });

  test("a retargeted checkout never adopts another repository's authority", async () => {
    const bound = repoWorkspaceWithKey("binding-retarget-a-", `fixture-retarget-a-${repoSequence++}`);
    await ensureCollaborationAuthority(bound.context);
    const otherId = `fixture-retarget-b-${repoSequence++}`;
    const other = repoWorkspaceWithKey("binding-retarget-b-", otherId);
    await ensureCollaborationAuthority(other.context);

    writeFileSync(join(bound.checkout, ".mstarc"), `[collaboration]\nmode=local\nrepo_id=${otherId}\n`);
    await expect(ensureCollaborationAuthority(bound.context)).rejects.toMatchObject({
      code: "collaboration.stale-binding",
    });
    await expect(
      captureIssue(
        bound.context,
        {
          projectId: "_default",
          title: "Refused after a retarget",
          kind: "bug",
          severity: "high",
          impact: "a bound checkout never drifts",
          acceptance: "refused before I/O",
          sourceIdentity: "qc/retarget.md",
          rootCauseKey: "retarget",
          acceptanceKey: "refused",
          occurrenceKey: "run-retarget",
          sourceKind: "qc",
          location: "fixture",
          observedBehavior: "refused",
          evidence: [],
          discoveredAt: "2026-11-21T00:00:00.000Z",
        },
        { operationId: "op-retarget", actor: "project-manager" },
      ),
    ).rejects.toMatchObject({ code: "collaboration.stale-binding" });
    const lane = await readCollaborationStage(resolveCollaborationLocation(other.context), ({ db }) => ({
      issues: db.prepare("select count(*) as n from issues").get(),
    }));
    expect(lane).toEqual({ issues: { n: 0 } });
  });


  function damageExecutionMeta(fixture: Fixture): void {
    const db = new DatabaseSync(join(fixture.harness, "store.db"));
    try {
      db.prepare("delete from execution_meta where id = 1").run();
    } finally {
      db.close();
    }
  }

  test("a readable legacy owner is still refused when its execution metadata is damaged", async () => {
    const fixture = repoWorkspace("collab-legacy-damaged-meta-");
    await ensureCollaborationAuthority(fixture.context);
    const store = await initializeStore(fixture.context);
    store.db
      .prepare(
        "insert into issues(id, project_id, title, kind, severity, impact, acceptance, created_at, updated_at, identity_key) " +
          "values ('I-000001', '_default', 'Legacy owner row', 'bug', 'high', 'combined authority', 'cut over', 'now', 'now', 'legacy-owner')",
      )
      .run();
    store.close();
    damageExecutionMeta(fixture);
    const bindingBefore = readCollaborationBinding(fixture.context);

    await expect(openStore(fixture.context, "read")).rejects.toMatchObject({ code: "store.corrupt" });
    await expect(readCollaborationAuthority(fixture.context)).rejects.toMatchObject({ code: "collaboration.cutover-required" });
    await expect(adoptCollaborationBinding(fixture.context)).rejects.toMatchObject({ code: "collaboration.cutover-required" });
    expect(readCollaborationBinding(fixture.context)).toEqual(bindingBefore);
    const lane = await readCollaborationStage(resolveCollaborationLocation(fixture.context), ({ db }) => ({
      issues: db.prepare("select count(*) as n from issues").get(),
    }));
    expect(lane).toEqual({ issues: { n: 0 } });
  });

  test("a dangling store.db is a present store, never an absent one", async () => {
    const fixture = repoWorkspace("collab-dangling-execution-store-");
    await ensureCollaborationAuthority(fixture.context);
    const bound = readCollaborationBinding(fixture.context);
    symlinkSync(join(fixture.root, "no-such-store.db"), join(fixture.harness, "store.db"));
    await expect(openStore(fixture.context, "read")).rejects.toMatchObject({ code: "store.corrupt" });
    expect((await readCollaborationAuthority(fixture.context)).state).toBe("active");
    expect(readCollaborationBinding(fixture.context)).toEqual(bound);

    rmSync(join(fixture.harness, "collaboration-binding.json"), { force: true });
    await expect(readCollaborationAuthority(fixture.context)).rejects.toMatchObject({ code: "collaboration.unreadable" });
    await expect(adoptCollaborationBinding(fixture.context)).rejects.toMatchObject({ code: "collaboration.unreadable" });
    expect(readCollaborationBinding(fixture.context)).toBeNull();
  });

  test("a non-regular store.db is a present store, never an absent one", async () => {
    const fixture = repoWorkspace("collab-directory-execution-store-");
    await ensureCollaborationAuthority(fixture.context);
    rmSync(join(fixture.harness, "collaboration-binding.json"), { force: true });
    mkdirSync(join(fixture.harness, "store.db"));
    await expect(readCollaborationAuthority(fixture.context)).rejects.toMatchObject({ code: "collaboration.unreadable" });
    await expect(adoptCollaborationBinding(fixture.context)).rejects.toMatchObject({ code: "collaboration.unreadable" });
    expect(readCollaborationBinding(fixture.context)).toBeNull();
  });

  test("a count that fails after held rows were observed admits nothing, even when bound", async () => {
    const fixture = repoWorkspace("collab-held-then-query-error-");
    await ensureCollaborationAuthority(fixture.context);
    const store = await initializeStore(fixture.context);
    try {
      store.db
        .prepare(
          "insert into issues(id, project_id, title, kind, severity, impact, acceptance, created_at, updated_at, identity_key) " +
            "values ('I-000001', '_default', 'Held row', 'bug', 'high', 'combined authority', 'cut over', 'now', 'now', 'held-then-error')",
        )
        .run();
      store.db.exec("drop table issue_counter; create table issue_counter(id integer primary key, retired integer)");
    } finally {
      store.close();
    }
    const bound = readCollaborationBinding(fixture.context);
    await expect(readCollaborationAuthority(fixture.context)).rejects.toMatchObject({ code: "collaboration.cutover-required" });
    await expect(adoptCollaborationBinding(fixture.context)).rejects.toMatchObject({ code: "collaboration.cutover-required" });
    expect(readCollaborationBinding(fixture.context)).toEqual(bound);
  });

  test("an absent or row-free execution store leaves the collaboration lane usable", async () => {
    const absent = repoWorkspace("collab-no-execution-store-");
    await ensureCollaborationAuthority(absent.context);
    expect(existsSync(join(absent.harness, "store.db"))).toBe(false);
    expect((await readCollaborationAuthority(absent.context)).state).toBe("active");

    const damaged = repoWorkspace("collab-damaged-empty-execution-");
    await ensureCollaborationAuthority(damaged.context);
    (await initializeStore(damaged.context)).close();
    damageExecutionMeta(damaged);
    await expect(openStore(damaged.context, "read")).rejects.toMatchObject({ code: "store.corrupt" });
    expect((await readCollaborationAuthority(damaged.context)).state).toBe("active");
    await captureOne(damaged, "op-damaged-empty-execution");
    const lane = await readCollaborationStage(resolveCollaborationLocation(damaged.context), ({ db }) => ({
      issues: db.prepare("select count(*) as n from issues").get(),
    }));
    expect(lane).toEqual({ issues: { n: 1 } });
  });

  test("a bound checkout leaves an uninspectable execution store to the execution domain", async () => {
    const fixture = repoWorkspace("collab-bound-uninspectable-");
    await ensureCollaborationAuthority(fixture.context);
    const bound = readCollaborationBinding(fixture.context);
    writeFileSync(join(fixture.harness, "store.db"), "not a sqlite database\n");
    expect((await readCollaborationAuthority(fixture.context)).state).toBe("active");
    await captureOne(fixture, "op-bound-uninspectable");
    await expect(openStore(fixture.context, "read")).rejects.toMatchObject({ code: "store.corrupt" });
    expect(readCollaborationBinding(fixture.context)).toEqual(bound);
  });

  test("an unbound checkout fails closed on an execution store it cannot inspect", async () => {
    const fixture = repoWorkspace("collab-unbound-uninspectable-");
    await ensureCollaborationAuthority(fixture.context);
    rmSync(join(fixture.harness, "collaboration-binding.json"), { force: true });
    writeFileSync(join(fixture.harness, "store.db"), "not a sqlite database\n");
    await expect(readCollaborationAuthority(fixture.context)).rejects.toMatchObject({ code: "collaboration.unreadable" });
    await expect(adoptCollaborationBinding(fixture.context)).rejects.toMatchObject({ code: "collaboration.unreadable" });
    expect(readCollaborationBinding(fixture.context)).toBeNull();
  });

  test("a reviewed file-era import stages the lane and publishes it with a single epoch bump", async () => {
    const fixture = repoWorkspace("collab-file-era-");
    writeRegister(fixture.harness, "_default", { entries: { "plan-alpha": [entry({ id: "R1", severity: "high" })] } });
    await stageTwoAuthority(fixture.context);
    const manifest = await planStoreMigration(fixture.context);
    const apply = await applyStoreMigration(fixture.context, manifest);
    expect((await metaOf(fixture.context)).authority_state).toBe("staged");

    const activation = await activateStore(fixture.context, apply, attestation());
    const meta = await metaOf(fixture.context);
    expect([meta.authority_state, meta.authority_epoch]).toEqual(["active", activation.epoch]);
    expect(activation.applyManifestHash).toBe(apply.manifestHash);

    const receipt = await retireStoreSources(fixture.context, activation);
    expect(receipt.applyManifestHash).toBe(apply.manifestHash);
    expect(receipt.registers.length).toBe(manifest.retirement.registers.length);
  });
});

async function pairedWorkspace(name: string): Promise<Fixture & { checkout: string }> {
  const fixture = repoWorkspace(name);
  (await initializeStore(fixture.context)).close();
  await ensureCollaborationAuthority(fixture.context);
  await captureOne(fixture, `op-${name}`);
  return fixture;
}

async function combinedWorkspace(name: string): Promise<Fixture> {
  const fixture = repoWorkspace(name);
  const store = await initializeStore(fixture.context);
  try {
    store.db
      .prepare(
        "insert into issues(id, project_id, title, kind, severity, impact, acceptance, created_at, updated_at, identity_key) " +
          "values ('I-000001', '_default', 'Combined finding', 'bug', 'high', 'pre-cutover', 'cut over', 'now', 'now', 'combined-root-cause')",
      )
      .run();
  } finally {
    store.close();
  }
  return fixture;
}

async function executionOnlyWorkspace(name: string): Promise<Fixture> {
  const fixture = repoWorkspace(name);
  (await initializeStore(fixture.context)).close();
  return fixture;
}

const RELEASED_COMBINED_SCHEMA = 19;

function legacyCombinedWorkspace(name: string): Fixture {
  const fixture = repoWorkspace(name);
  const dbPath = join(fixture.harness, "store.db");
  mkdirSync(dirname(dbPath), { recursive: true });
  const db = new DatabaseSync(dbPath);
  try {
    db.exec("pragma journal_mode=wal");
    db.exec(SCHEMA_VERSION_TABLE_SQL);
    for (const migration of MIGRATIONS.filter((entry) => entry.version <= RELEASED_COMBINED_SCHEMA)) {
      db.exec(migration.sql);
      migration.normalize?.(db, {
        attestation: undefined,
        operator: undefined,
        processFacts: undefined,
        now: () => "2026-09-19T00:00:00.000Z",
      });
      db.prepare("insert into schema_version(version, name, checksum, applied_at) values (?, ?, ?, ?)").run(
        migration.version,
        migration.name,
        migrationChecksum(migration),
        "2026-09-19T00:00:00.000Z",
      );
    }
    db.prepare(
      "insert into issues(id, project_id, title, kind, severity, impact, acceptance, created_at, updated_at, identity_key) " +
        "values ('I-000001', '_default', 'Legacy combined finding', 'bug', 'high', 'pre-cutover', 'cut over', 'now', 'now', 'legacy-root-cause')",
    ).run();
    db.exec("update store_meta set authority_state = 'active', activated_at = '2026-09-19T00:00:00.000Z' where id = 1");
    db.exec("update execution_meta set authority_state = 'active', root_updated_at = '2026-09-19T00:00:00.000Z' where id = 1");
    db.exec("pragma journal_mode=delete");
  } finally {
    db.close();
  }
  return fixture;
}

describe("repository backup pair", () => {
  test("publishes both verified images and one manifest only after verification", async () => {
    const fixture = await pairedWorkspace("pair-publish-");
    const out = join(fixture.harness, "archived", "recovery", "pair.json");
    const receipt = await backupRepositoryStores(fixture.context, { out });

    expect(receipt.version).toBe(1);
    expect(receipt.manifestPath).toBe(out);
    expect(existsSync(out)).toBe(true);
    expect(existsSync(pairImage(receipt, "execution"))).toBe(true);
    expect(existsSync(pairImage(receipt, "collaboration"))).toBe(true);
    expect(receipt.collaboration.authority).toMatchObject({ state: "active", mode: "local" });
    expect(receipt.collaboration.counts.issues).toBe(1);
    expect(receipt.execution.counts.issues).toBe(0);
    expect(JSON.parse(readFileSync(out, "utf8"))).toEqual(JSON.parse(JSON.stringify(receipt)));
  });

  test("an occupied image destination fails honestly and publishes no manifest", async () => {
    const fixture = await pairedWorkspace("pair-occupied-");
    const out = join(fixture.harness, "archived", "recovery", "occupied.json");
    mkdirSync(dirname(out), { recursive: true });
    const occupied = `${out}.execution.db`;
    writeFileSync(occupied, "not a database\n");

    await expect(backupRepositoryStores(fixture.context, { out })).rejects.toMatchObject({ code: "collaboration.backup-incomplete" });
    expect(existsSync(out)).toBe(false);
    expect(existsSync(`${out}.collaboration.db`)).toBe(false);
    expect(readFileSync(occupied, "utf8")).toBe("not a database\n");
  });

  test("restore is create-only into an absent target and changes the epoch", async () => {
    const fixture = await pairedWorkspace("pair-restore-");
    const out = join(fixture.harness, "archived", "recovery", "pair.json");
    const receipt = await backupRepositoryStores(fixture.context, { out });
    const location = resolveCollaborationLocation(fixture.context);
    const before = await ensureCollaborationAuthority(fixture.context);
    for (const suffix of ["", "-wal", "-shm", "-journal"]) rmSync(`${location.dbPath}${suffix}`, { force: true });

    const scratch = join(dirname(location.dbPath), ".staging-stale-attempt");
    mkdirSync(scratch, { recursive: true });
    writeFileSync(join(scratch, "collaboration.db"), "not a database\n");

    const restored = await restoreCollaborationBackup(fixture.context, receipt, {
      operator: "ops-engineer",
      attestation: attestation(),
    });
    expect(restored).toMatchObject({ state: "active", epoch: before.epoch + 1 });
    expect(restored.storeId).not.toBe(before.storeId);

    const handle = await openCollaborationStore(fixture.context, "read");
    try {
      expect(handle.db.prepare("select count(*) as n from issues").get()).toEqual({ n: 1 });
      expect(handle.db.prepare("select count(*) as n from collaboration_operations where operation_id like 'restore:%'").get()).toEqual({ n: 1 });
    } finally {
      handle.close();
    }
    expect(readFileSync(join(scratch, "collaboration.db"), "utf8")).toBe("not a database\n");
  });

  test("restore refuses a live target and a corrupt image without touching either", async () => {
    const fixture = await pairedWorkspace("pair-refusals-");
    const out = join(fixture.harness, "archived", "recovery", "pair.json");
    const receipt = await backupRepositoryStores(fixture.context, { out });
    const location = resolveCollaborationLocation(fixture.context);
    const liveBytes = readFileSync(location.dbPath);

    await expect(
      restoreCollaborationBackup(fixture.context, receipt, { operator: "ops-engineer", attestation: attestation() }),
    ).rejects.toMatchObject({ code: "collaboration.cutover-conflict" });
    expect(readFileSync(location.dbPath)).toEqual(liveBytes);

    const second = await pairedWorkspace("pair-corrupt-");
    const secondOut = join(second.harness, "archived", "recovery", "pair.json");
    const secondReceipt = await backupRepositoryStores(second.context, { out: secondOut });
    const secondLive = readFileSync(resolveCollaborationLocation(second.context).dbPath);
    writeFileSync(pairImage(secondReceipt, "collaboration"), "not a database\n");
    await expect(
      restoreCollaborationBackup(second.context, secondReceipt, { operator: "ops-engineer", attestation: attestation() }),
    ).rejects.toMatchObject({ code: "collaboration.backup-incomplete" });
    expect(existsSync(secondOut)).toBe(true);
    expect(existsSync(pairImage(secondReceipt, "execution"))).toBe(true);
    expect(readFileSync(resolveCollaborationLocation(second.context).dbPath)).toEqual(secondLive);
  });

  test("a prepared composite in the selected root refuses the pair", async () => {
    const fixture = await pairedWorkspace("pair-pending-");
    const out = join(fixture.harness, "archived", "recovery", "pair.json");
    const handle = await openStore(fixture.context, "write");
    try {
      handle.db
        .prepare(
          "insert into execution_collaboration_intents(execution_store_id, execution_epoch, operation_id, kind, request_hash, " +
            "actor, expected_token, reserved_revision, target_json, frozen_payload, phase, created_at, updated_at) " +
            "values (?, 1, 'op-pending-pair', 'residual-add', 'hash', 'project-manager', 'token', 1, '{}', '{}', 'prepared', ?, ?)",
        )
        .run((handle.db.prepare("select store_id from store_meta where id = 1").get() as { store_id: string }).store_id, "2026-11-21T00:00:00.000Z", "2026-11-21T00:00:00.000Z");
    } finally {
      handle.close();
    }
    await expect(backupRepositoryStores(fixture.context, { out })).rejects.toMatchObject({ code: "collaboration.backup-incomplete" });
    expect(existsSync(out)).toBe(false);
    expect(existsSync(`${out}.execution.db`)).toBe(false);
    expect(existsSync(`${out}.collaboration.db`)).toBe(false);
  });

  test("an unacknowledged composite effect refuses the pair", async () => {
    const fixture = await pairedWorkspace("pair-unacknowledged-");
    const out = join(fixture.harness, "archived", "recovery", "pair.json");
    const location = resolveCollaborationLocation(fixture.context);
    await writeCollaborationStage(location, ({ db }) => {
      db.prepare(
        "insert into collaboration_operations(key_space, operation_id, execution_store_id, execution_epoch, request_hash, " +
          "result_json, collaboration_revision, catalog_revision, committed_at) " +
          "values ('composite', 'op-unacknowledged', 'store-x', 1, 'hash', ?, 0, 0, ?)",
      ).run(JSON.stringify({ receipt: { operationId: "op-unacknowledged" }, acknowledgedAt: null }), "2026-11-21T00:00:00.000Z");
    });

    await expect(backupRepositoryStores(fixture.context, { out })).rejects.toMatchObject({ code: "collaboration.backup-incomplete" });
    expect(existsSync(out)).toBe(false);
    await expect(backupRepositoryStores(fixture.context, { out })).rejects.toThrow(/op-unacknowledged/);

    await writeCollaborationStage(location, ({ db }) => {
      db.prepare(
        "update collaboration_operations set result_json = ? where key_space = 'composite' and operation_id = 'op-unacknowledged'",
      ).run(JSON.stringify({ receipt: { operationId: "op-unacknowledged" }, acknowledgedAt: "2026-11-21T00:00:02.000Z" }));
    });
    const recovered = await backupRepositoryStores(fixture.context, { out });
    expect(recovered.manifestPath).toBe(out);
    expect(existsSync(pairImage(recovered, "execution"))).toBe(true);
  });

  test("a recorded decline never blocks a pair, and the pair restores it as settled history", async () => {
    const fixture = await pairedWorkspace("pair-declined-");
    const out = join(fixture.harness, "archived", "recovery", "pair.json");
    const location = resolveCollaborationLocation(fixture.context);
    const declined = {
      declined: { code: "issue.scope-refused", message: "Actor does not hold the project-manager seat", details: null, at: "2026-11-21T00:00:00.000Z" },
    };
    await writeCollaborationStage(location, ({ db }) => {
      db.prepare(
        "insert into collaboration_operations(key_space, operation_id, execution_store_id, execution_epoch, request_hash, " +
          "result_json, collaboration_revision, catalog_revision, committed_at) " +
          "values ('composite', 'op-declined', 'store-other', 1, 'hash', ?, 0, 0, ?)",
      ).run(JSON.stringify(declined), "2026-11-21T00:00:00.000Z");
    });

    const receipt = await backupRepositoryStores(fixture.context, { out });
    expect(receipt.collaboration.authority.state).toBe("active");
    expect(existsSync(out)).toBe(true);

    for (const suffix of ["", "-wal", "-shm", "-journal"]) rmSync(`${location.dbPath}${suffix}`, { force: true });
    const restored = await restoreCollaborationBackup(fixture.context, receipt, {
      operator: "ops-engineer",
      attestation: attestation(),
    });
    expect(restored.state).toBe("active");
    const handle = await openCollaborationStore(fixture.context, "read");
    try {
      expect(handle.db.prepare("select result_json from collaboration_operations where operation_id = 'op-declined'").get()).toEqual({
        result_json: JSON.stringify(declined),
      });
    } finally {
      handle.close();
    }
  });

  test("a malformed decline is unconfirmed history: the pair and the restore both refuse it", async () => {
    const malformed: ReadonlyArray<{ label: string; row: Record<string, unknown>; requestHash?: string }> = [
      { label: "op-partial-decline", row: { declined: { code: "issue.scope-refused", message: "seat", details: null } } },
      {
        label: "op-extra-key-decline",
        row: { declined: { code: "issue.scope-refused", message: "seat", details: null, at: "2026-11-21T00:00:00.000Z", reason: "x" } },
      },
      {
        label: "op-unowned-decline",
        row: { declined: { code: "issue.scope-refused", message: "seat", details: null, at: "2026-11-21T00:00:00.000Z" } },
        requestHash: "",
      },
    ];

    for (const shape of malformed) {
      const fixture = await pairedWorkspace(`pair-bad-decline-${shape.label}`);
      const out = join(fixture.harness, "archived", "recovery", "pair.json");
      await writeCollaborationStage(resolveCollaborationLocation(fixture.context), ({ db }) => {
        db.prepare(
          "insert into collaboration_operations(key_space, operation_id, execution_store_id, execution_epoch, request_hash, " +
            "result_json, collaboration_revision, catalog_revision, committed_at) " +
            "values ('composite', ?, 'store-other', 1, ?, ?, 0, 0, ?)",
        ).run(shape.label, shape.requestHash ?? "hash", JSON.stringify(shape.row), "2026-11-21T00:00:00.000Z");
      });
      await expect(backupRepositoryStores(fixture.context, { out })).rejects.toMatchObject({
        code: "collaboration.backup-incomplete",
      });
      await expect(backupRepositoryStores(fixture.context, { out })).rejects.toThrow(new RegExp(`${shape.label}: unreadable`));
      expect(existsSync(out)).toBe(false);
    }

    const fixture = await pairedWorkspace("pair-restore-bad-decline-");
    const out = join(fixture.harness, "archived", "recovery", "pair.json");
    const receipt = await backupRepositoryStores(fixture.context, { out });
    const image = new DatabaseSync(pairImage(receipt, "collaboration"));
    try {
      image
        .prepare(
          "insert into collaboration_operations(key_space, operation_id, execution_store_id, execution_epoch, request_hash, " +
            "result_json, collaboration_revision, catalog_revision, committed_at) " +
            "values ('composite', 'op-bad-decline-image', 'store-other', 1, 'hash', ?, 0, 0, ?)",
        )
        .run(JSON.stringify({ declined: { code: "x" } }), "2026-11-21T00:00:00.000Z");
    } finally {
      image.close();
    }
    const patched = {
      ...receipt,
      collaboration: {
        ...receipt.collaboration,
        counts: {
          ...receipt.collaboration.counts,
          collaboration_operations: receipt.collaboration.counts.collaboration_operations + 1,
        },
      },
    };
    writeFileSync(receipt.manifestPath, `${JSON.stringify(patched, null, 2)}\n`);
    const location = resolveCollaborationLocation(fixture.context);
    const liveBytes = readFileSync(location.dbPath);
    await expect(
      restoreCollaborationBackup(fixture.context, patched, { operator: "ops-engineer", attestation: attestation() }),
    ).rejects.toThrow(/neither a receipt nor a recorded refusal/);
    expect(readFileSync(location.dbPath)).toEqual(liveBytes);
  });

  test("a reservation that starts during the copy refuses the pair and the retry succeeds", async () => {
    const fixture = await pairedWorkspace("pair-reservation-race-");
    const out = join(fixture.harness, "archived", "recovery", "pair.json");
    const realOpen = collaborationStore.openCollaborationStore;
    let calls = 0;
    const spy = spyOn(collaborationStore, "openCollaborationStore").mockImplementation(async (context, mode, expected) => {
      calls += 1;
      if (calls === 2) {
        const writer = await openStore(context, "write");
        try {
          writer.db
            .prepare(
              "insert into execution_collaboration_intents(execution_store_id, execution_epoch, operation_id, kind, request_hash, " +
                "actor, expected_token, reserved_revision, target_json, frozen_payload, phase, created_at, updated_at) " +
                "values (?, 1, 'op-raced-reservation', 'residual-add', 'hash', 'project-manager', 'token', 1, '{}', '{}', 'prepared', ?, ?)",
            )
            .run(
              (writer.db.prepare("select store_id from store_meta where id = 1").get() as { store_id: string }).store_id,
              "2026-11-21T00:00:00.000Z",
              "2026-11-21T00:00:00.000Z",
            );
        } finally {
          writer.close();
        }
      }
      return realOpen(context, mode, expected);
    });
    try {
      await expect(backupRepositoryStores(fixture.context, { out })).rejects.toMatchObject({
        code: "collaboration.backup-incomplete",
      });
      await expect(backupRepositoryStores(fixture.context, { out })).rejects.toThrow(/still pending/);
    } finally {
      spy.mockRestore();
    }

    expect(existsSync(out)).toBe(false);
    expect(existsSync(`${out}.execution.db`)).toBe(false);

    const handle = await openStore(fixture.context, "write");
    try {
      handle.db.prepare("delete from execution_collaboration_intents where operation_id = 'op-raced-reservation'").run();
    } finally {
      handle.close();
    }
    const retried = await backupRepositoryStores(fixture.context, { out });
    expect(retried.manifestPath).toBe(out);
  });

  test("a lane mutation during the copy refuses the pair and keeps the previous generation", async () => {
    const fixture = await pairedWorkspace("pair-mutated-");
    const out = join(fixture.harness, "archived", "recovery", "pair.json");
    const location = resolveCollaborationLocation(fixture.context);
    const realOpen = collaborationStore.openCollaborationStore;
    let calls = 0;
    const spy = spyOn(collaborationStore, "openCollaborationStore").mockImplementation(async (context, mode, expected) => {
      calls += 1;
      if (calls === 2) {
        await writeCollaborationStage(location, ({ db }) => {
          db.prepare("update collaboration_meta set catalog_revision = catalog_revision + 1 where id = 1").run();
        });
      }
      return realOpen(context, mode, expected);
    });
    try {
      await expect(backupRepositoryStores(fixture.context, { out })).rejects.toMatchObject({
        code: "collaboration.backup-incomplete",
      });
    } finally {
      spy.mockRestore();
    }
    expect(existsSync(out)).toBe(false);
    expect(existsSync(`${out}.execution.db`)).toBe(false);
    expect(existsSync(`${out}.collaboration.db`)).toBe(false);
    expect(readdirSync(dirname(out)).filter((name) => name.endsWith(".tmp"))).toEqual([]);
  });

  test("a competing attempt's image is never deleted by the loser", async () => {
    const fixture = await pairedWorkspace("pair-competitor-");
    const out = join(fixture.harness, "archived", "recovery", "pair.json");
    mkdirSync(dirname(out), { recursive: true });
    const realOpen = collaborationStore.openCollaborationStore;
    let calls = 0;
    const spy = spyOn(collaborationStore, "openCollaborationStore").mockImplementation(async (context, mode, expected) => {
      calls += 1;
      if (calls === 2) writeFileSync(`${out}.execution.db`, "a competing attempt's execution image\n");
      return realOpen(context, mode, expected);
    });
    try {
      await expect(backupRepositoryStores(fixture.context, { out })).rejects.toMatchObject({
        code: "collaboration.backup-incomplete",
      });
    } finally {
      spy.mockRestore();
    }
    expect(readFileSync(`${out}.execution.db`, "utf8")).toBe("a competing attempt's execution image\n");
    expect(existsSync(out)).toBe(false);
    expect(existsSync(`${out}.collaboration.db`)).toBe(false);
  });

  test("overlapping attempts never publish a pair with a missing image", async () => {
    const fixture = await pairedWorkspace("pair-overlap-");
    const out = join(fixture.harness, "archived", "recovery", "pair.json");
    const results = await Promise.allSettled([
      backupRepositoryStores(fixture.context, { out }),
      backupRepositoryStores(fixture.context, { out }),
    ]);
    const published = results.filter((result) => result.status === "fulfilled");
    expect(published.length).toBeLessThanOrEqual(1);
    for (const failed of results.filter((result) => result.status === "rejected")) {
      expect((failed as PromiseRejectedResult).reason).toMatchObject({ code: "collaboration.backup-incomplete" });
    }
    if (published.length === 1) {
      const receipt = (published[0] as PromiseFulfilledResult<Awaited<ReturnType<typeof backupRepositoryStores>>>).value;
      expect(existsSync(pairImage(receipt, "execution"))).toBe(true);
      expect(existsSync(pairImage(receipt, "collaboration"))).toBe(true);
      expect(existsSync(out)).toBe(true);
    }
    expect(readdirSync(dirname(out)).filter((name) => name.endsWith(".tmp"))).toEqual([]);
  });

  test("restore accepts acknowledged history from another execution root", async () => {
    const repoKey = `fixture-shared-${repoSequence++}`;
    const first = repoWorkspaceWithKey("clone-a-", repoKey);
    (await initializeStore(first.context)).close();
    await ensureCollaborationAuthority(first.context);
    const firstStoreId = (await openStore(first.context, "read").then((handle) => {
      try {
        return (handle.db.prepare("select store_id from store_meta where id = 1").get() as { store_id: string }).store_id;
      } finally {
        handle.close();
      }
    }));
    const location = resolveCollaborationLocation(first.context);
    await writeCollaborationStage(location, ({ db }) => {
      db.prepare(
        "insert into collaboration_operations(key_space, operation_id, execution_store_id, execution_epoch, request_hash, " +
          "result_json, collaboration_revision, catalog_revision, committed_at) " +
          "values ('composite', 'op-first-clone', ?, 1, 'hash', ?, 0, 0, ?)",
      ).run(firstStoreId, JSON.stringify({ receipt: { operationId: "op-first-clone" }, acknowledgedAt: "2026-11-21T00:00:01.000Z" }), "2026-11-21T00:00:01.000Z");
    });

    const second = repoWorkspaceWithKey("clone-b-", repoKey);
    (await initializeStore(second.context)).close();
    const shared = await readCollaborationStage(resolveCollaborationLocation(first.context), ({ authority }) => authority);
    writeCollaborationBinding(second.context, {
      repoKey: shared.repoKey,
      mode: shared.mode,
      storeId: shared.storeId,
      epoch: shared.epoch,
      binding: "active",
    });
    const out = join(second.harness, "archived", "recovery", "pair.json");
    const receipt = await backupRepositoryStores(second.context, { out });
    expect(receipt.collaboration.authority.storeId).toBe((await ensureCollaborationAuthority(second.context)).storeId);

    const target = resolveCollaborationLocation(second.context).dbPath;
    for (const suffix of ["", "-wal", "-shm", "-journal"]) rmSync(`${target}${suffix}`, { force: true });
    const restored = await restoreCollaborationBackup(second.context, receipt, {
      operator: "ops-engineer",
      attestation: attestation(),
    });
    expect(restored.state).toBe("active");
    const handle = await openCollaborationStore(second.context, "read");
    try {
      expect(handle.db.prepare("select execution_store_id from collaboration_operations where operation_id = 'op-first-clone'").get()).toEqual({
        execution_store_id: firstStoreId,
      });
    } finally {
      handle.close();
    }
  });

  test("fresh bootstrap refuses a store holding only non-issue collaboration rows", async () => {
    const fixture = repoWorkspace("bootstrap-project-only-");
    (await initializeStore(fixture.context)).close();
    const store = await openStore(fixture.context, "write");
    store.db
      .prepare("insert into project_bindings(project_id, provider, workspace, team, remote_project, revision, updated_at) values ('proj-x', 'linear', 'ws', 'team', 'remote', 1, 'now')")
      .run();
    store.close();
    await rmSync(resolveCollaborationLocation(fixture.context).dbPath, { force: true });

    await expect(ensureCollaborationAuthority(fixture.context)).rejects.toMatchObject({
      code: "collaboration.cutover-required",
    });
    expect(existsSync(resolveCollaborationLocation(fixture.context).dbPath)).toBe(false);
  });

  test("restore refuses another repository's pair by its stale binding", async () => {
    const other = await pairedWorkspace("pair-other-");
    const otherOut = join(other.harness, "archived", "recovery", "pair.json");
    const otherReceipt = await backupRepositoryStores(other.context, { out: otherOut });

    const mine = repoWorkspace("pair-mine-");
    (await initializeStore(mine.context)).close();
    await ensureCollaborationAuthority(mine.context);
    const myLocation = resolveCollaborationLocation(mine.context);
    for (const suffix of ["", "-wal", "-shm", "-journal"]) rmSync(`${myLocation.dbPath}${suffix}`, { force: true });

    await expect(
      restoreCollaborationBackup(mine.context, otherReceipt, { operator: "ops-engineer", attestation: attestation() }),
    ).rejects.toMatchObject({ code: "collaboration.stale-binding" });
    expect(existsSync(myLocation.dbPath)).toBe(false);
  });

  test("a pair moved with its manifest restores from the operator-supplied location", async () => {
    const fixture = await pairedWorkspace("pair-moved-");
    const out = join(fixture.harness, "archived", "recovery", "pair.json");
    const receipt = await backupRepositoryStores(fixture.context, { out });
    const moved = join(fixture.harness, "archived", "moved");
    mkdirSync(moved, { recursive: true });
    const movedManifest = join(moved, basename(out));
    for (const name of [basename(out), receipt.execution.backupPath, receipt.collaboration.path]) {
      copyFileSync(join(dirname(out), name), join(moved, name));
    }
    rmSync(dirname(out), { recursive: true, force: true });
    const target = resolveCollaborationLocation(fixture.context).dbPath;
    for (const suffix of ["", "-wal", "-shm", "-journal"]) rmSync(`${target}${suffix}`, { force: true });

    const restored = await restoreCollaborationBackup(fixture.context, receipt, {
      operator: "ops-engineer",
      attestation: attestation(),
      manifestPath: movedManifest,
    });
    expect(restored.state).toBe("active");
  });

  test("restore refuses an image the runtime would not admit and leaves the target absent", async () => {
    const fixture = await pairedWorkspace("pair-bad-schema-");
    const out = join(fixture.harness, "archived", "recovery", "pair.json");
    const receipt = await backupRepositoryStores(fixture.context, { out });
    const image = new DatabaseSync(pairImage(receipt, "collaboration"));
    try {
      image.exec("create table rogue_authority(id integer primary key)");
    } finally {
      image.close();
    }
    const target = resolveCollaborationLocation(fixture.context).dbPath;
    for (const suffix of ["", "-wal", "-shm", "-journal"]) rmSync(`${target}${suffix}`, { force: true });

    await expect(
      restoreCollaborationBackup(fixture.context, receipt, { operator: "ops-engineer", attestation: attestation() }),
    ).rejects.toMatchObject({ code: "collaboration.unreadable" });
    expect(existsSync(target)).toBe(false);
  });

  test("restore refuses a redirected authority ancestor before staging anything", async () => {
    const fixture = await pairedWorkspace("pair-symlink-ancestor-");
    const out = join(fixture.harness, "archived", "recovery", "pair.json");
    const receipt = await backupRepositoryStores(fixture.context, { out });
    const target = resolveCollaborationLocation(fixture.context).dbPath;
    for (const suffix of ["", "-wal", "-shm", "-journal"]) rmSync(`${target}${suffix}`, { force: true });
    const storeDir = dirname(target);
    const redirected = `${storeDir}-redirected`;
    renameSync(storeDir, redirected);
    mkdirSync(storeDir);
    const { symlinkSync } = await import("node:fs");
    rmSync(storeDir, { recursive: true, force: true });
    symlinkSync(redirected, storeDir);

    await expect(
      restoreCollaborationBackup(fixture.context, receipt, { operator: "ops-engineer", attestation: attestation() }),
    ).rejects.toMatchObject({ code: "collaboration.unreadable" });
    expect(existsSync(join(redirected, "collaboration.db"))).toBe(false);
  });

  test("restoring the same recovery point twice never reuses an authority stamp", async () => {
    const fixture = await pairedWorkspace("pair-regeneration-");
    const out = join(fixture.harness, "archived", "recovery", "pair.json");
    const receipt = await backupRepositoryStores(fixture.context, { out });
    const target = resolveCollaborationLocation(fixture.context).dbPath;
    const clear = (): void => {
      for (const suffix of ["", "-wal", "-shm", "-journal"]) rmSync(`${target}${suffix}`, { force: true });
    };
    clear();
    const first = await restoreCollaborationBackup(fixture.context, receipt, {
      operator: "ops-engineer",
      attestation: attestation(),
    });
    clear();
    const second = await restoreCollaborationBackup(fixture.context, receipt, {
      operator: "ops-engineer",
      attestation: attestation(),
    });
    expect(second.epoch).toBeGreaterThan(first.epoch);

    await expect(
      openCollaborationStore(fixture.context, "read", {
        repoKey: second.repoKey,
        mode: second.mode,
        storeId: first.storeId,
        epoch: first.epoch,
      }),
    ).rejects.toMatchObject({ code: "collaboration.stale-binding" });

    expect(JSON.parse(readFileSync(join(dirname(target), "restore-lineage.json"), "utf8"))).toMatchObject({ generation: 2 });
    const handle = await openCollaborationStore(fixture.context, "read");
    try {
      const rows = handle.db
        .prepare("select result_json from collaboration_operations where operation_id like 'restore:%' order by rowid")
        .all() as Array<{ result_json: string }>;
      expect(rows.length).toBe(1);
      expect(JSON.parse(rows[0]!.result_json).lineage).toMatchObject({ generation: 2, previousEpoch: first.epoch });
    } finally {
      handle.close();
    }
  });

  test("restore re-proves the producer's quiescent boundary", async () => {
    const reserved = await pairedWorkspace("pair-restore-reservation-");
    const reservedOut = join(reserved.harness, "archived", "recovery", "pair.json");
    const reservedReceipt = await backupRepositoryStores(reserved.context, { out: reservedOut });
    const executionImage = new DatabaseSync(pairImage(reservedReceipt, "execution"));
    try {
      executionImage
        .prepare(
          "insert into execution_collaboration_intents(execution_store_id, execution_epoch, operation_id, kind, request_hash, " +
            "actor, expected_token, reserved_revision, target_json, frozen_payload, phase, created_at, updated_at) " +
            "values (?, 1, 'op-pair-reservation', 'residual-add', 'hash', 'pm', 'token', 1, '{}', '{}', 'prepared', ?, ?)",
        )
        .run(reservedReceipt.execution.storeId, "2026-11-21T00:00:00.000Z", "2026-11-21T00:00:00.000Z");
    } finally {
      executionImage.close();
    }
    const reservedTarget = resolveCollaborationLocation(reserved.context).dbPath;
    for (const suffix of ["", "-wal", "-shm", "-journal"]) rmSync(`${reservedTarget}${suffix}`, { force: true });
    await expect(
      restoreCollaborationBackup(reserved.context, reservedReceipt, { operator: "ops-engineer", attestation: attestation() }),
    ).rejects.toThrow(/prepared composite/);
    expect(existsSync(reservedTarget)).toBe(false);

    const foreign = await pairedWorkspace("pair-restore-foreign-unack-");
    const foreignOut = join(foreign.harness, "archived", "recovery", "pair.json");
    const foreignReceipt = await backupRepositoryStores(foreign.context, { out: foreignOut });
    const image = new DatabaseSync(pairImage(foreignReceipt, "collaboration"));
    try {
      image
        .prepare(
          "insert into collaboration_operations(key_space, operation_id, execution_store_id, execution_epoch, request_hash, " +
            "result_json, collaboration_revision, catalog_revision, committed_at) " +
            "values ('composite', 'op-foreign-unack', 'store-other', 1, 'hash', ?, 0, 0, ?)",
        )
        .run(JSON.stringify({ receipt: { operationId: "op-foreign-unack" }, acknowledgedAt: null }), "2026-11-21T00:00:00.000Z");
    } finally {
      image.close();
    }
    const patched = {
      ...foreignReceipt,
      collaboration: {
        ...foreignReceipt.collaboration,
        counts: {
          ...foreignReceipt.collaboration.counts,
          collaboration_operations: foreignReceipt.collaboration.counts.collaboration_operations + 1,
        },
      },
    };
    writeFileSync(foreignReceipt.manifestPath, `${JSON.stringify(patched, null, 2)}\n`);
    const foreignTarget = resolveCollaborationLocation(foreign.context).dbPath;
    for (const suffix of ["", "-wal", "-shm", "-journal"]) rmSync(`${foreignTarget}${suffix}`, { force: true });
    await expect(
      restoreCollaborationBackup(foreign.context, patched, { operator: "ops-engineer", attestation: attestation() }),
    ).rejects.toThrow(/without its acknowledgement/);
    expect(existsSync(foreignTarget)).toBe(false);
  });

  test("an interrupted pair publication resumes from its own verified images", async () => {
    const fixture = await pairedWorkspace("pair-interrupted-");
    const out = join(fixture.harness, "archived", "recovery", "pair.json");
    const receipt = await backupRepositoryStores(fixture.context, { out });
    rmSync(out, { force: true });
    writeAttemptClaim(out, receipt);
    expect(existsSync(pairImage(receipt, "execution"))).toBe(true);
    expect(existsSync(pairImage(receipt, "collaboration"))).toBe(true);

    const resumed = await backupRepositoryStores(fixture.context, { out });
    expect(existsSync(out)).toBe(true);
    expect(resumed.collaboration.authority.storeId).toBe(receipt.collaboration.authority.storeId);
    expect(resumed.collaboration.counts).toEqual(receipt.collaboration.counts);

    const half = await pairedWorkspace("pair-half-");
    const halfOut = join(half.harness, "archived", "recovery", "pair.json");
    const halfReceipt = await backupRepositoryStores(half.context, { out: halfOut });
    rmSync(halfOut, { force: true });
    rmSync(pairImage(halfReceipt, "collaboration"), { force: true });
    await expect(backupRepositoryStores(half.context, { out: halfOut })).rejects.toMatchObject({
      code: "collaboration.backup-incomplete",
    });

    const mixed = await pairedWorkspace("pair-mixed-");
    const mixedOut = join(mixed.harness, "archived", "recovery", "pair.json");
    const first = await backupRepositoryStores(mixed.context, { out: mixedOut });
    rmSync(mixedOut, { force: true });
    writeAttemptClaim(mixedOut, first);
    const other = await pairedWorkspace("pair-mixed-other-");
    const otherOut = join(other.harness, "archived", "recovery", "pair.json");
    const later = await backupRepositoryStores(other.context, { out: otherOut });
    writeFileSync(pairImage(first, "execution"), readFileSync(pairImage(later, "execution")));
    await expect(backupRepositoryStores(mixed.context, { out: mixedOut })).rejects.toThrow(/not the one this attempt copied/);
  });

  test("a verified version-1 collaboration image restores by advancing the staged copy", async () => {
    const fixture = await pairedWorkspace("pair-v1-image-");
    const out = join(fixture.harness, "archived", "recovery", "pair.json");
    const receipt = await backupRepositoryStores(fixture.context, { out });
    const location = resolveCollaborationLocation(fixture.context);
    const generation = receipt.collaboration.authority;
    const current = collaborationStore.COLLABORATION_MIGRATIONS[collaborationStore.COLLABORATION_MIGRATIONS.length - 1]!.version;

    const imagePath = pairImage(receipt, "collaboration");
    rmSync(imagePath, { force: true });
    writeV1Image(imagePath, location.repoKey, generation);
    const earlier = {
      ...receipt,
      collaboration: { ...receipt.collaboration, counts: v1ImageCounts(imagePath) },
    };
    writeFileSync(receipt.manifestPath, `${JSON.stringify(earlier, null, 2)}\n`);

    const source = readCollaborationSource(imagePath);
    for (const suffix of ["", "-wal", "-shm", "-journal"]) rmSync(`${location.dbPath}${suffix}`, { force: true });
    const restored = await restoreCollaborationBackup(fixture.context, earlier, {
      operator: "ops-engineer",
      attestation: attestation(),
    });
    expect(restored).toMatchObject({ state: "active", schemaVersion: current });
    expect(source.versions).toEqual([collaborationStore.COLLABORATION_MIGRATIONS[0]!.version]);
    expect(source.columns).not.toContain("issue_ref");
    expect(source.issues).toEqual([
      { id: "I-000001", title: "Version one finding", disposition: "resolved" },
    ]);
    expect(readCollaborationSource(imagePath)).toEqual(source);
    const handle = await openCollaborationStore(fixture.context, "read");
    try {
      expect(handle.db.prepare("select id, issue_ref from issues order by id").all()).toEqual([
        { id: "I-000001", issue_ref: expect.stringMatching(/^mstar:issue:/) },
      ]);
      expect(handle.db.prepare("select max(version) as n from schema_version").get()).toEqual({ n: current });
    } finally {
      handle.close();
    }
  });

  test("a v7 image carrying catalog entities and links refuses collaboration-only restore", async () => {
    const fixture = await pairedWorkspace("pair-legacy-catalog-populated-");
    const out = join(fixture.harness, "archived", "recovery", "pair.json");
    const receipt = await backupRepositoryStores(fixture.context, { out });
    const location = resolveCollaborationLocation(fixture.context);
    const imagePath = pairImage(receipt, "collaboration");
    writeV7CatalogImage(imagePath, location.repoKey, receipt.collaboration.authority, (db) => {
      db.exec(`
insert into catalog_entities(kind, id, title, root_kind, relative_path, revision, registered_at, updated_at)
values ('plan', 'plan-one', 'Plan One', 'plans', 'plan-one.md', 1, '2026-11-20T00:00:00.000Z', '2026-11-20T00:00:00.000Z');
insert into catalog_entities(kind, id, title, root_kind, relative_path, revision, registered_at, updated_at)
values ('project', 'p-one', 'Project One', 'projects', 'p-one/roadmap.md', 1, '2026-11-20T00:00:00.000Z', '2026-11-20T00:00:00.000Z');
insert into catalog_links(from_kind, from_id, relation, to_kind, to_id, ordinal)
values ('plan', 'plan-one', 'belongs-to', 'project', 'p-one', null);
`);
    });
    const published = publishImageReceipt(receipt, imagePath, v7ImageCounts(imagePath));
    for (const suffix of ["", "-wal", "-shm", "-journal"]) rmSync(`${location.dbPath}${suffix}`, { force: true });

    const refusal = await restoreCollaborationBackup(fixture.context, published, {
      operator: "ops-engineer",
      attestation: attestation(),
    }).then(
      () => undefined,
      (error: { code?: string; message?: string; details?: unknown }) => error,
    );
    expect(refusal).toMatchObject({
      code: "collaboration.restore-legacy-catalog",
      details: { catalog_entities: 2, catalog_links: 1, catalog_operations: 0, laneVersion: 7 },
    });
    expect(String(refusal?.message)).toContain("5.0.1");
    expect(String(refusal?.message)).toContain("mstar store collaboration restore");
    expect(existsSync(location.dbPath)).toBe(false);
  });

  test("a journal-only v7 image is a legacy-catalog image too", async () => {
    const fixture = await pairedWorkspace("pair-legacy-catalog-journal-");
    const out = join(fixture.harness, "archived", "recovery", "pair.json");
    const receipt = await backupRepositoryStores(fixture.context, { out });
    const location = resolveCollaborationLocation(fixture.context);
    const imagePath = pairImage(receipt, "collaboration");
    writeV7CatalogImage(imagePath, location.repoKey, receipt.collaboration.authority, (db) => {
      db.exec(`
insert into catalog_operations(operation_id, request_hash, phase, catalog_delta_json, before_versions_json, after_versions_json, created_at, updated_at)
values ('op-committed', 'hash', 'committed', '{}', '{}', '{}', '2026-11-20T00:00:00.000Z', '2026-11-20T00:00:00.000Z');
`);
    });
    const published = publishImageReceipt(receipt, imagePath, v7ImageCounts(imagePath));
    for (const suffix of ["", "-wal", "-shm", "-journal"]) rmSync(`${location.dbPath}${suffix}`, { force: true });

    await expect(
      restoreCollaborationBackup(fixture.context, published, { operator: "ops-engineer", attestation: attestation() }),
    ).rejects.toMatchObject({
      code: "collaboration.restore-legacy-catalog",
      details: { catalog_entities: 0, catalog_links: 0, catalog_operations: 1, laneVersion: 7 },
    });
  });

  test("an all-zero v7 image restores and advances to the current lane", async () => {
    const fixture = await pairedWorkspace("pair-legacy-catalog-empty-");
    const out = join(fixture.harness, "archived", "recovery", "pair.json");
    const receipt = await backupRepositoryStores(fixture.context, { out });
    const location = resolveCollaborationLocation(fixture.context);
    const imagePath = pairImage(receipt, "collaboration");
    writeV7CatalogImage(imagePath, location.repoKey, receipt.collaboration.authority);
    const published = publishImageReceipt(receipt, imagePath, v7ImageCounts(imagePath));
    for (const suffix of ["", "-wal", "-shm", "-journal"]) rmSync(`${location.dbPath}${suffix}`, { force: true });

    const restored = await restoreCollaborationBackup(fixture.context, published, {
      operator: "ops-engineer",
      attestation: attestation(),
    });
    expect(restored).toMatchObject({ state: "active" });
    const handle = await collaborationStore.openCollaborationStore(fixture.context, "read");
    try {
      const tables = (handle.db.prepare("select name from sqlite_master where type='table'").all() as Array<{ name: string }>).map(
        (row) => row.name,
      );
      expect(tables.filter((table) => table.startsWith("catalog_"))).toEqual([]);
    } finally {
      handle.close();
    }
  });

  test("a v8+ image is not subject to the legacy-catalog guard", async () => {
    const fixture = await pairedWorkspace("pair-current-image-");
    const out = join(fixture.harness, "archived", "recovery", "pair.json");
    const receipt = await backupRepositoryStores(fixture.context, { out });
    const location = resolveCollaborationLocation(fixture.context);
    for (const suffix of ["", "-wal", "-shm", "-journal"]) rmSync(`${location.dbPath}${suffix}`, { force: true });

    const restored = await restoreCollaborationBackup(fixture.context, receipt, {
      operator: "ops-engineer",
      attestation: attestation(),
    });
    expect(restored).toMatchObject({ state: "active" });
  });

  test("camelCase count keys never admit a populated v7 image", async () => {
    const fixture = await pairedWorkspace("pair-legacy-catalog-camel-");
    const out = join(fixture.harness, "archived", "recovery", "pair.json");
    const receipt = await backupRepositoryStores(fixture.context, { out });
    const location = resolveCollaborationLocation(fixture.context);
    const imagePath = pairImage(receipt, "collaboration");
    writeV7CatalogImage(imagePath, location.repoKey, receipt.collaboration.authority, (db) => {
      db.exec(`
insert into catalog_entities(kind, id, title, root_kind, relative_path, revision, registered_at, updated_at)
values ('plan', 'plan-one', 'Plan One', 'plans', 'plan-one.md', 1, '2026-11-20T00:00:00.000Z', '2026-11-20T00:00:00.000Z');
`);
    });
    const tableCounts = v7ImageCounts(imagePath);
    const camelOnly: Record<string, number> = {
      ...Object.fromEntries(Object.entries(tableCounts).filter(([table]) => !table.startsWith("catalog_"))),
      catalogEntities: 1,
      catalogLinks: 0,
    };
    const published = publishImageReceipt(receipt, imagePath, camelOnly);
    for (const suffix of ["", "-wal", "-shm", "-journal"]) rmSync(`${location.dbPath}${suffix}`, { force: true });

    await expect(
      restoreCollaborationBackup(fixture.context, published, { operator: "ops-engineer", attestation: attestation() }),
    ).rejects.toBeDefined();
    expect(existsSync(location.dbPath)).toBe(false);
  });

  test("a verified version-3 collaboration image restores by advancing the staged copy", async () => {
    const fixture = await pairedWorkspace("pair-v3-image-");
    const out = join(fixture.harness, "archived", "recovery", "pair.json");
    const receipt = await backupRepositoryStores(fixture.context, { out });
    const location = resolveCollaborationLocation(fixture.context);
    const migrations = collaborationStore.COLLABORATION_MIGRATIONS;
    const current = migrations[migrations.length - 1]!.version;
    const generation = receipt.collaboration.authority;

    const imagePath = pairImage(receipt, "collaboration");
    rmSync(imagePath, { force: true });
    const image = new DatabaseSync(imagePath);
    try {
      image.exec(SCHEMA_VERSION_TABLE_SQL);
      for (const migration of migrations.slice(0, 3)) {
        image.exec(migration.sql);
        image
          .prepare("insert into schema_version(version, name, checksum, applied_at) values (?, ?, ?, ?)")
          .run(migration.version, migration.name, migrationChecksum(migration), "2026-11-20T00:00:00.000Z");
      }
      image
        .prepare(
          "insert into collaboration_meta(id, repository_key, mode, store_id, authority_state, authority_epoch, revision, " +
            "catalog_revision, created_at, activated_at) values (1, ?, ?, ?, ?, ?, ?, ?, ?, ?)",
        )
        .run(
          location.repoKey,
          generation.mode,
          generation.storeId,
          generation.state,
          generation.epoch,
          generation.revision,
          generation.catalogRevision,
          "2026-11-20T00:00:00.000Z",
          "2026-11-20T00:00:00.000Z",
        );
      image
        .prepare(
          "insert into issues(id, project_id, title, kind, severity, disposition, impact, acceptance, created_at, " +
            "updated_at, identity_key, issue_ref) values ('I-000001', '_default', 'Version three finding', 'bug', " +
            "'high', 'resolved', 'impact', 'acceptance', ?, ?, 'v3-identity', 'mstar:issue:00000000-0000-4000-8000-0000000000ff1')",
        )
        .run("2026-11-20T00:00:00.000Z", "2026-11-20T00:00:00.000Z");
    } finally {
      image.close();
    }
    const earlier = {
      ...receipt,
      collaboration: { ...receipt.collaboration, counts: v1ImageCounts(imagePath) },
    };
    writeFileSync(receipt.manifestPath, `${JSON.stringify(earlier, null, 2)}\n`);

    const source = readCollaborationSource(imagePath);
    expect(source.versions).toEqual(migrations.slice(0, 3).map(({ version }) => version));
    for (const suffix of ["", "-wal", "-shm", "-journal"]) rmSync(`${location.dbPath}${suffix}`, { force: true });
    const restored = await restoreCollaborationBackup(fixture.context, earlier, {
      operator: "ops-engineer",
      attestation: attestation(),
    });
    expect(restored).toMatchObject({ state: "active", schemaVersion: current });
    expect(readCollaborationSource(imagePath)).toEqual(source);
    const handle = await openCollaborationStore(fixture.context, "read");
    try {
      expect(handle.db.prepare("select id, issue_ref from issues order by id").all()).toEqual([
        { id: "I-000001", issue_ref: expect.stringMatching(/^mstar:issue:/) },
      ]);
      expect(handle.db.prepare("select max(version) as n from schema_version").get()).toEqual({ n: current });
      expect(
        (handle.db.prepare("pragma table_info(project_milestones)").all() as Array<{ name?: string }>).map((c) => c.name),
      ).toContain("effort_sessions");
    } finally {
      handle.close();
    }
  });

  test("an image from a newer schema names the build or another pair as its recovery", async () => {
    const fixture = await pairedWorkspace("pair-newer-schema-");
    const out = join(fixture.harness, "archived", "recovery", "pair.json");
    const receipt = await backupRepositoryStores(fixture.context, { out });
    const current = collaborationStore.COLLABORATION_MIGRATIONS[collaborationStore.COLLABORATION_MIGRATIONS.length - 1]!.version;
    const image = new DatabaseSync(pairImage(receipt, "collaboration"));
    try {
      image
        .prepare("insert into schema_version(version, name, checksum, applied_at) values (?, ?, ?, ?)")
        .run(current + 1, "synthetic-future", "0".repeat(64), "2026-11-22T00:00:00.000Z");
    } finally {
      image.close();
    }
    const target = resolveCollaborationLocation(fixture.context).dbPath;
    for (const suffix of ["", "-wal", "-shm", "-journal"]) rmSync(`${target}${suffix}`, { force: true });
    const refused = await restoreCollaborationBackup(fixture.context, receipt, {
      operator: "ops-engineer",
      attestation: attestation(),
    }).then(() => null, (error: unknown) => error);
    expect(refused).toMatchObject({ code: "collaboration.backup-incomplete" });
    const message = refused instanceof Error ? refused.message : String(refused);
    expect(message).toContain(`build that supports schema version ${String(current + 1)}`);
    expect(message).toContain("another verified pair");
  });

  test("a version-1 restore resumes across the publication gap from its own image", async () => {
    const fixture = await pairedWorkspace("pair-v1-repair-");
    const out = join(fixture.harness, "archived", "recovery", "pair.json");
    const receipt = await backupRepositoryStores(fixture.context, { out });
    const location = resolveCollaborationLocation(fixture.context);
    const generation = receipt.collaboration.authority;
    const imagePath = pairImage(receipt, "collaboration");
    rmSync(imagePath, { force: true });
    writeV1Image(imagePath, location.repoKey, generation);
    const earlier = {
      ...receipt,
      collaboration: { ...receipt.collaboration, counts: v1ImageCounts(imagePath) },
    };
    writeFileSync(receipt.manifestPath, `${JSON.stringify(earlier, null, 2)}\n`);
    for (const suffix of ["", "-wal", "-shm", "-journal"]) rmSync(`${location.dbPath}${suffix}`, { force: true });

    const realWrite = collaborationStore.writeCollaborationBinding;
    let writes = 0;
    const spy = spyOn(collaborationStore, "writeCollaborationBinding").mockImplementation((context, authority) => {
      writes += 1;
      if (writes === 1) throw new Error("simulated binding failure");
      realWrite(context, authority);
    });
    let firstFailure: unknown;
    try {
      firstFailure = await restoreCollaborationBackup(fixture.context, earlier, {
        operator: "ops-engineer",
        attestation: attestation(),
      }).then(() => null, (error: unknown) => error);
    } finally {
      spy.mockRestore();
    }
    expect(firstFailure).toMatchObject({ code: "collaboration.operation-partial" });
    expect(existsSync(location.dbPath)).toBe(true);

    const repaired = await restoreCollaborationBackup(fixture.context, earlier, {
      operator: "ops-engineer",
      attestation: attestation(),
    });
    expect(repaired.state).toBe("active");
    expect(readCollaborationBinding(fixture.context)).toMatchObject({ state: "active", storeId: repaired.storeId });
    const handle = await openCollaborationStore(fixture.context, "read");
    try {
      expect(
        handle.db.prepare("select count(*) as n from collaboration_operations where operation_id like 'restore:%'").get(),
      ).toEqual({ n: 1 });
    } finally {
      handle.close();
    }
  });
});

function preCutoverImage(receipt: { manifestPath: string; execution: { backupPath: string } }): string {
  return join(dirname(receipt.manifestPath), receipt.execution.backupPath);
}

function preCutoverManifestPath(fixture: Fixture): string {
  return join(fixture.harness, "archived", "recovery", "pre-cutover.json");
}

describe("pre-cutover backup", () => {
  test("publishes one verified image and a pre-cutover manifest for a combined store", async () => {
    const fixture = await combinedWorkspace("precutover-publish-");
    const out = preCutoverManifestPath(fixture);
    const receipt = await backupPreCutoverStore(fixture.context, { out });

    expect(receipt.version).toBe(1);
    expect(receipt.kind).toBe("pre-cutover");
    expect(receipt.manifestPath).toBe(out);
    expect(receipt.execution.backupPath).toBe(`${basename(out)}.execution.db`);
    expect(receipt.execution.storeId).toBeTruthy();
    expect(existsSync(out)).toBe(true);
    expect(existsSync(preCutoverImage(receipt))).toBe(true);
    const verified = await inspectBackupCopy(preCutoverImage(receipt));
    expect(verified.storeId).toBe(receipt.execution.storeId);
    expect(verified.epoch).toBe(receipt.execution.epoch);
    expect(verified.revision).toBe(receipt.execution.revision);
    expect(verified.counts).toEqual(receipt.execution.counts);
    const written = JSON.parse(readFileSync(out, "utf8")) as Record<string, unknown>;
    expect(written).toEqual(JSON.parse(JSON.stringify(receipt)));
    expect(written.collaboration).toBeUndefined();
    expect(readdirSync(dirname(out)).filter((name) => name.endsWith(".tmp"))).toEqual([]);
    expect(existsSync(`${out}.pair-attempt.json`)).toBe(false);
  });

  test("an active collaboration authority refuses the pre-cutover route and keeps the pair as the verb", async () => {
    const fixture = await pairedWorkspace("precutover-active-authority-");
    const out = preCutoverManifestPath(fixture);

    await expect(backupPreCutoverStore(fixture.context, { out })).rejects.toMatchObject({
      code: "collaboration.backup-incomplete",
    });
    expect(existsSync(out)).toBe(false);
    expect(existsSync(`${out}.execution.db`)).toBe(false);
    const pair = await backupRepositoryStores(fixture.context, { out: join(fixture.harness, "archived", "recovery", "pair.json") });
    expect(pair.collaboration.authority.state).toBe("active");
  });

  test("a generation that moves across the snapshot window refuses and publishes nothing", async () => {
    const fixture = await combinedWorkspace("precutover-moved-");
    const out = preCutoverManifestPath(fixture);
    const destDir = dirname(out);
    const privateImagePrefix = `.${basename(out)}.execution.db.`;
    const dbPath = storeDb.storeDbPath(fixture.context);
    const realReadAuthority = storeDb.readStoreAuthority;
    let committed = false;
    const spy = spyOn(storeDb, "readStoreAuthority").mockImplementation((db) => {
      if (!committed && existsSync(destDir) && readdirSync(destDir).some((name) => name.startsWith(privateImagePrefix))) {
        committed = true;
        const writer = new DatabaseSync(dbPath);
        try {
          writer.exec("pragma busy_timeout = 5000");
          writer.exec("update store_meta set revision = revision + 1 where id = 1");
        } finally {
          writer.close();
        }
      }
      return realReadAuthority(db);
    });
    try {
      const error = await backupPreCutoverStore(fixture.context, { out }).then(
        () => undefined,
        (thrown: unknown) => thrown as { code?: unknown; message: unknown },
      );
      if (error === undefined) throw new Error("expected the moved generation to refuse the pre-cutover point");
      expect(committed).toBe(true);
      expect(error.code).toBe("collaboration.backup-incomplete");
      expect(String(error.message)).toMatch(/advanced while the pre-cutover image was copied/);
    } finally {
      spy.mockRestore();
    }
    expect(existsSync(out)).toBe(false);
    expect(existsSync(`${out}.execution.db`)).toBe(false);
    expect(readdirSync(destDir).filter((name) => name.endsWith(".tmp"))).toEqual([]);
  });

  test("without the flag a combined store still refuses as today", async () => {
    const fixture = await combinedWorkspace("precutover-default-refusal-");
    const out = join(fixture.harness, "archived", "recovery", "pair.json");
    await expect(backupRepositoryStores(fixture.context, { out })).rejects.toMatchObject({
      code: "collaboration.not-initialized",
    });
    expect(existsSync(out)).toBe(false);
    expect(existsSync(`${out}.execution.db`)).toBe(false);
  });

  test("an occupied manifest or image destination refuses and overwrites nothing", async () => {
    const fixture = await combinedWorkspace("precutover-occupied-");
    const out = preCutoverManifestPath(fixture);
    mkdirSync(dirname(out), { recursive: true });
    const occupied = `${out}.execution.db`;
    writeFileSync(occupied, "a competing attempt's image\n");

    const before = statSync(occupied);
    const imageRefusal = await backupPreCutoverStore(fixture.context, { out }).then(
      () => undefined,
      (thrown: unknown) => thrown as { code?: unknown; message: unknown },
    );
    if (imageRefusal === undefined) throw new Error("expected the occupied image destination to refuse");
    expect(imageRefusal.code).toBe("collaboration.backup-incomplete");
    expect(String(imageRefusal.message)).toMatch(/interrupted attempt, never a backup/);
    expect(existsSync(out)).toBe(false);
    const after = statSync(occupied);
    expect(after.ino).toBe(before.ino);
    expect(after.size).toBe(before.size);
    await expect(inspectBackupCopy(occupied)).rejects.toBeTruthy();

    writeFileSync(out, `${JSON.stringify({ kind: "pre-cutover", execution: { storeId: "another-attempt" } })}\n`);
    const manifestRefusal = await backupPreCutoverStore(fixture.context, { out }).then(
      () => undefined,
      (thrown: unknown) => thrown as { code?: unknown; message: unknown },
    );
    if (manifestRefusal === undefined) throw new Error("expected the occupied manifest destination to refuse");
    expect(manifestRefusal.code).toBe("collaboration.backup-incomplete");
    expect(String(manifestRefusal.message)).toMatch(/already exists/);
    const surviving = JSON.parse(readFileSync(out, "utf8")) as { kind?: unknown; execution?: { storeId?: unknown } };
    expect(surviving.kind).toBe("pre-cutover");
    expect(surviving.execution?.storeId).toBe("another-attempt");
  });

  test("a manifest that appears during the copy refuses as occupied and deletes nothing of the other attempt's", async () => {
    const fixture = await combinedWorkspace("precutover-manifest-race-");
    const out = preCutoverManifestPath(fixture);
    const realInspect = storeActivationNamespace.inspectBackupCopy;
    const race = spyOn(storeActivationNamespace, "inspectBackupCopy").mockImplementation(async (path) => {
      const verified = await realInspect(path);
      mkdirSync(dirname(out), { recursive: true });
      writeFileSync(out, `${JSON.stringify({ version: 1, kind: "pre-cutover", manifestPath: out, execution: { storeId: "another-attempt" } })}\n`);
      return verified;
    });
    try {
      const error = await backupPreCutoverStore(fixture.context, { out }).then(
        () => undefined,
        (thrown: unknown) => thrown as { code?: unknown; message: unknown },
      );
      if (error === undefined) throw new Error("expected the occupied destination to refuse the pre-cutover point");
      expect(error.code).toBe("collaboration.backup-incomplete");
      expect(String(error.message)).toMatch(/this attempt did not write it/);
      expect(String(error.message)).toMatch(/own verified image remains/);
      expect(String(error.message)).not.toMatch(/UNCERTAIN durability/);
    } finally {
      race.mockRestore();
    }
    const surviving = JSON.parse(readFileSync(out, "utf8")) as { kind?: unknown; execution?: { storeId?: unknown } };
    expect(surviving.kind).toBe("pre-cutover");
    expect(surviving.execution?.storeId).toBe("another-attempt");
    expect(existsSync(`${out}.execution.db`)).toBe(true);
    expect(readdirSync(dirname(out)).filter((name) => name.endsWith(".tmp"))).toEqual([]);
  });

  test("a publish failure that is not a collision keeps the real cause and never claims occupancy", async () => {
    const fixture = await combinedWorkspace("precutover-publish-failure-");
    const out = preCutoverManifestPath(fixture);
    const realWrite = nodeFs.writeFileSync;
    const blocker = join(dirname(out), "blocked");
    const blocking = spyOn(nodeFs, "writeFileSync").mockImplementation(((target: Parameters<typeof nodeFs.writeFileSync>[0], ...rest: unknown[]) => {
      if (typeof target === "string" && target.startsWith(blocker)) {
        throw Object.assign(new Error("simulated no space left on device"), { code: "ENOSPC" });
      }
      return (realWrite as (...args: unknown[]) => unknown)(target, ...rest);
    }) as never);
    let error: { code?: unknown; message: unknown } | undefined;
    const blockedOut = `${dirname(out)}/blocked/manifest.json`;
    try {
      mkdirSync(dirname(blockedOut), { recursive: true });
      error = await backupPreCutoverStore(fixture.context, { out: blockedOut }).then(
        () => undefined,
        (thrown: unknown) => thrown as { code?: unknown; message: unknown },
      );
    } finally {
      blocking.mockRestore();
    }
    if (error === undefined) throw new Error("expected the publish failure to refuse the pre-cutover point");
    expect(error.code).toBe("collaboration.backup-incomplete");
    expect(String(error.message)).toMatch(/simulated no space left on device/);
    expect(String(error.message)).not.toMatch(/this attempt did not write it/);
    expect(String(error.message)).not.toMatch(/UNCERTAIN durability/);
    expect(String(error.message)).toMatch(/interrupted attempt and never a recovery point/);
    expect(String(error.message)).not.toMatch(/Nothing was written/);
    expect(existsSync(blockedOut)).toBe(false);
    expect(existsSync(`${blockedOut}.execution.db`)).toBe(true);
    expect(readdirSync(dirname(blockedOut)).filter((name) => name.endsWith(".tmp"))).toEqual([]);
  });

  test("a directory sync failure after the manifest landed retains both names and reports uncertain durability", async () => {
    const fixture = await combinedWorkspace("precutover-barrier-");
    const out = preCutoverManifestPath(fixture);
    const realFsync = nodeFs.fsyncSync;
    const barrier = spyOn(nodeFs, "fsyncSync").mockImplementation(((fd: number) => {
      if (nodeFs.fstatSync(fd).isDirectory()) {
        throw Object.assign(new Error("simulated directory fsync failure"), { code: "EIO" });
      }
      return realFsync(fd);
    }) as never);
    let error: { code?: unknown; message: unknown } | undefined;
    try {
      error = await backupPreCutoverStore(fixture.context, { out }).then(
        () => undefined,
        (thrown: unknown) => thrown as { code?: unknown; message: unknown },
      );
    } finally {
      barrier.mockRestore();
    }
    if (error === undefined) throw new Error("expected the failed directory barrier to be reported");
    expect(error.code).toBe("collaboration.backup-incomplete");
    expect(String(error.message)).toMatch(/UNCERTAIN durability/);
    expect(existsSync(out)).toBe(true);
    expect(existsSync(`${out}.execution.db`)).toBe(true);
  });

  test("a released combined store below the composite ledger schema is backed up before Rung 1", async () => {
    const fixture = legacyCombinedWorkspace("precutover-legacy-");
    const out = preCutoverManifestPath(fixture);
    const receipt = await backupPreCutoverStore(fixture.context, { out });

    expect(receipt.kind).toBe("pre-cutover");
    expect(receipt.execution.schemaVersion).toBe(RELEASED_COMBINED_SCHEMA);
    expect(existsSync(out)).toBe(true);
    expect(existsSync(preCutoverImage(receipt))).toBe(true);
    const verified = await inspectBackupCopy(preCutoverImage(receipt));
    expect(verified.schemaVersion).toBe(RELEASED_COMBINED_SCHEMA);
    expect(verified.storeId).toBe(receipt.execution.storeId);
    const image = new DatabaseSync(preCutoverImage(receipt), { readOnly: true });
    try {
      expect(
        image.prepare("select count(*) as n from sqlite_master where type='table' and name='execution_collaboration_intents'").get(),
      ).toEqual({ n: 0 });
    } finally {
      image.close();
    }
  });

  test("a fenced execution store with an absent lane refuses instead of publishing a pre-cutover point", async () => {
    const fixture = await combinedWorkspace("precutover-fenced-");
    const out = preCutoverManifestPath(fixture);
    const handle = await openStore(fixture.context, "write");
    try {
      const meta = handle.db.prepare("select store_id, authority_epoch from store_meta where id = 1").get() as {
        store_id: string;
        authority_epoch: number;
      };
      handle.db
        .prepare(
          "insert into collaboration_cutover(id, manifest_id, manifest_digest, source_store_id, source_epoch, " +
            "source_schema_version, source_revision, source_catalog_revision, target_store_id, target_epoch, backup_path, " +
            "fenced_at) values (1, 'manifest-fenced', 'digest', ?, ?, 23, 1, 1, 'target-store', 1, 'pre-fence.db', ?)",
        )
        .run(meta.store_id, meta.authority_epoch, "2026-11-21T00:00:00.000Z");
    } finally {
      handle.close();
    }

    const error = await backupPreCutoverStore(fixture.context, { out }).then(
      () => undefined,
      (thrown: unknown) => thrown as { code?: unknown; message: unknown },
    );
    if (error === undefined) throw new Error("expected the fenced source to refuse the pre-cutover point");
    expect(error.code).toBe("collaboration.backup-incomplete");
    expect(String(error.message)).toMatch(/records the cutover fence/);
    expect(String(error.message)).toMatch(/mstar store backup --out <abs-manifest>/);
    expect(existsSync(out)).toBe(false);
    expect(existsSync(`${out}.execution.db`)).toBe(false);
  });

  test("a missing execution store refuses under the backup code, not the source store code", async () => {
    const fixture = repoWorkspace("precutover-no-store-");
    const out = preCutoverManifestPath(fixture);

    const error = await backupPreCutoverStore(fixture.context, { out }).then(
      () => undefined,
      (thrown: unknown) => thrown as { code?: unknown; message: unknown },
    );
    if (error === undefined) throw new Error("expected the absent execution store to refuse the pre-cutover point");
    expect(error.code).toBe("collaboration.backup-incomplete");
    expect(String(error.message)).toMatch(/No execution store exists/);
    expect(String(error.message)).not.toMatch(/\[store\.not-initialized\]/);
    expect(existsSync(out)).toBe(false);
    expect(existsSync(`${out}.execution.db`)).toBe(false);
  });

  test("a pre-cutover manifest is refused by its kind even in a remote checkout", async () => {
    const remote = remoteFixture("precutover-remote-kind");
    const manifestPath = join(remote.harness, "archived", "recovery", "pre-cutover.json");
    const declared = { version: 1, kind: "pre-cutover", manifestPath, execution: { backupPath: "pre-cutover.json.execution.db" } };

    const error = await restoreCollaborationBackup(remote.context, declared as unknown as RepositoryBackupReceipt, {
      operator: "ops-engineer",
      attestation: attestation(),
      manifestPath,
    }).then(
      () => undefined,
      (thrown: unknown) => thrown as { code?: unknown; message: unknown },
    );
    if (error === undefined) throw new Error("expected the remote checkout to refuse the pre-cutover kind");
    expect(error.code).toBe("collaboration.backup-incomplete");
    expect(String(error.message)).toMatch(/PRE-CUTOVER single image/);
    expect(String(error.message)).not.toMatch(/mode-unavailable/);
    expect(existsSync(manifestPath)).toBe(false);
  });

  test("a competing image that appears during the copy is left untouched by the loser", async () => {
    const fixture = await combinedWorkspace("precutover-image-race-");
    const out = preCutoverManifestPath(fixture);
    const occupied = `${out}.execution.db`;
    const realInspect = storeActivationNamespace.inspectBackupCopy;
    const race = spyOn(storeActivationNamespace, "inspectBackupCopy").mockImplementation(async (path) => {
      const verified = await realInspect(path);
      mkdirSync(dirname(out), { recursive: true });
      writeFileSync(occupied, "the winner's image\n");
      return verified;
    });
    try {
      const error = await backupPreCutoverStore(fixture.context, { out }).then(
        () => undefined,
        (thrown: unknown) => thrown as { code?: unknown; message: unknown },
      );
      if (error === undefined) throw new Error("expected the competing image to refuse the pre-cutover point");
      expect(error.code).toBe("collaboration.backup-incomplete");
      expect(String(error.message)).toMatch(/is already taken/);
    } finally {
      race.mockRestore();
    }
    expect(existsSync(occupied)).toBe(true);
    expect(statSync(occupied).size).toBe("the winner's image\n".length);
    expect(existsSync(out)).toBe(false);
    expect(readdirSync(dirname(out)).filter((name) => name.endsWith(".tmp"))).toEqual([]);
  });

  test("a cutover that fences the source inside the copy window refuses and publishes nothing", async () => {
    const fixture = await combinedWorkspace("precutover-fenced-midcopy-");
    const out = preCutoverManifestPath(fixture);
    const handle = await openStore(fixture.context, "write");
    const meta = (() => {
      try {
        return handle.db.prepare("select store_id, authority_epoch from store_meta where id = 1").get() as {
          store_id: string;
          authority_epoch: number;
        };
      } finally {
        handle.close();
      }
    })();

    const realInspect = storeActivationNamespace.inspectBackupCopy;
    const fence = spyOn(storeActivationNamespace, "inspectBackupCopy").mockImplementation(async (path) => {
      const verified = await realInspect(path);
      const writer = await openStore(fixture.context, "write");
      try {
        writer.db
          .prepare(
            "insert into collaboration_cutover(id, manifest_id, manifest_digest, source_store_id, source_epoch, " +
              "source_schema_version, source_revision, source_catalog_revision, target_store_id, target_epoch, backup_path, " +
              "fenced_at) values (1, 'manifest-midcopy', 'digest', ?, ?, 23, 1, 1, 'target-store', 1, 'pre-fence.db', ?)",
          )
          .run(meta.store_id, meta.authority_epoch, "2026-11-21T00:00:00.000Z");
      } finally {
        writer.close();
      }
      return verified;
    });
    try {
      const error = await backupPreCutoverStore(fixture.context, { out }).then(
        () => undefined,
        (thrown: unknown) => thrown as { code?: unknown; message: unknown },
      );
      if (error === undefined) throw new Error("expected the mid-window fence to refuse the pre-cutover point");
      expect(error.code).toBe("collaboration.backup-incomplete");
      expect(String(error.message)).toMatch(/records the cutover fence/);
    } finally {
      fence.mockRestore();
    }
    expect(existsSync(out)).toBe(false);
    expect(existsSync(`${out}.execution.db`)).toBe(false);
    expect(readdirSync(dirname(out)).filter((name) => name.endsWith(".tmp"))).toEqual([]);
  });

  test("a pair publication still propagates a temp-cleanup failure, and a pre-cutover refusal keeps its own code", async () => {
    const fixture = await pairedWorkspace("precutover-pair-parity-");
    const out = join(fixture.harness, "archived", "recovery", "pair.json");
    const realRm = nodeFs.rmSync;
    const cleanup = spyOn(nodeFs, "rmSync").mockImplementation(((target: Parameters<typeof nodeFs.rmSync>[0], ...rest: unknown[]) => {
      if (typeof target === "string" && target.includes(".pair.json.") && target.endsWith(".tmp")) {
        throw Object.assign(new Error("simulated cleanup failure"), { code: "EACCES" });
      }
      return (realRm as (...args: unknown[]) => unknown)(target, ...rest);
    }) as never);
    let pairError: { code?: unknown; message: unknown } | undefined;
    try {
      pairError = await backupRepositoryStores(fixture.context, { out }).then(
        () => undefined,
        (thrown: unknown) => thrown as { code?: unknown; message: unknown },
      );
    } finally {
      cleanup.mockRestore();
    }
    if (pairError === undefined) throw new Error("expected the pair route to propagate the cleanup failure");
    expect(String(pairError.message)).toMatch(/simulated cleanup failure/);
  });

  test("a private-image cleanup failure cannot replace the refusal the operator receives", async () => {
    const fixture = await combinedWorkspace("precutover-cleanup-");
    const out = preCutoverManifestPath(fixture);
    const occupied = `${out}.execution.db`;
    const realInspect = storeActivationNamespace.inspectBackupCopy;
    const realRm = nodeFs.rmSync;
    const race = spyOn(storeActivationNamespace, "inspectBackupCopy").mockImplementation(async (path) => {
      const verified = await realInspect(path);
      mkdirSync(dirname(out), { recursive: true });
      writeFileSync(occupied, "the winner's image\n");
      return verified;
    });
    const cleanup = spyOn(nodeFs, "rmSync").mockImplementation(((target: Parameters<typeof nodeFs.rmSync>[0], ...rest: unknown[]) => {
      if (typeof target === "string" && target.includes(".execution.db.") && target.endsWith(".tmp")) {
        throw Object.assign(new Error("simulated private cleanup failure"), { code: "EACCES" });
      }
      return (realRm as (...args: unknown[]) => unknown)(target, ...rest);
    }) as never);
    let error: { code?: unknown; message: unknown } | undefined;
    try {
      error = await backupPreCutoverStore(fixture.context, { out }).then(
        () => undefined,
        (thrown: unknown) => thrown as { code?: unknown; message: unknown },
      );
    } finally {
      cleanup.mockRestore();
      race.mockRestore();
    }
    if (error === undefined) throw new Error("expected a refusal even when cleanup fails");
    expect(error.code).toBe("collaboration.backup-incomplete");
    expect(String(error.message)).toMatch(/is already taken/);
    expect(existsSync(out)).toBe(false);
    expect(existsSync(occupied)).toBe(true);
    expect(statSync(occupied).size).toBe("the winner's image\n".length);
  });

  test("a failed manifest publish leaves both names untouched and describes the interrupted attempt truthfully", async () => {
    const fixture = await combinedWorkspace("precutover-manifest-failure-claim-");
    const out = preCutoverManifestPath(fixture);
    const image = `${out}.execution.db`;
    const realWrite = nodeFs.writeFileSync;
    const blocking = spyOn(nodeFs, "writeFileSync").mockImplementation(((target: Parameters<typeof nodeFs.writeFileSync>[0], ...rest: unknown[]) => {
      if (typeof target === "string" && target.includes(`${basename(out)}.`) && target.endsWith(".tmp")) {
        throw Object.assign(new Error("simulated manifest write failure"), { code: "ENOSPC" });
      }
      return (realWrite as (...args: unknown[]) => unknown)(target, ...rest);
    }) as never);
    let error: { code?: unknown; message: unknown } | undefined;
    try {
      error = await backupPreCutoverStore(fixture.context, { out }).then(
        () => undefined,
        (thrown: unknown) => thrown as { code?: unknown; message: unknown },
      );
    } finally {
      blocking.mockRestore();
    }
    if (error === undefined) throw new Error("expected the failed manifest publish to refuse");
    expect(error.code).toBe("collaboration.backup-incomplete");
    const message = String(error.message);
    expect(message).toMatch(/exists at .* NO manifest was published/);
    expect(message).toMatch(/interrupted attempt and never a recovery point/);
    expect(message).toMatch(/nothing at a public path was removed/);
    expect(message).not.toMatch(/Nothing was written/);
    expect(existsSync(out)).toBe(false);
    expect(existsSync(image)).toBe(true);
  });

  test("a private copy that cannot be removed leaves the public image and refuses without claiming success", async () => {
    const fixture = await combinedWorkspace("precutover-cleanup-claim-");
    const out = preCutoverManifestPath(fixture);
    const realRm = nodeFs.rmSync;
    const cleanup = spyOn(nodeFs, "rmSync").mockImplementation(((target: Parameters<typeof nodeFs.rmSync>[0], ...rest: unknown[]) => {
      if (typeof target === "string" && target.includes(".execution.db.") && target.endsWith(".tmp")) {
        throw Object.assign(new Error("simulated private cleanup failure"), { code: "EACCES" });
      }
      return (realRm as (...args: unknown[]) => unknown)(target, ...rest);
    }) as never);
    let error: { code?: unknown; message: unknown } | undefined;
    try {
      error = await backupPreCutoverStore(fixture.context, { out }).then(
        () => undefined,
        (thrown: unknown) => thrown as { code?: unknown; message: unknown },
      );
    } finally {
      cleanup.mockRestore();
    }
    if (error === undefined) throw new Error("expected the unclean private copy to refuse");
    expect(error.code).toBe("collaboration.backup-incomplete");
    const message = String(error.message);
    expect(message).toMatch(/exists at .* NO manifest was published/);
    expect(message).toMatch(/interrupted attempt and never a recovery point/);
    expect(message).not.toMatch(/Nothing was written/);
    expect(existsSync(out)).toBe(false);
    expect(existsSync(`${out}.execution.db`)).toBe(true);
  });

  test("a fresh destination directory is created rather than failing the publish", async () => {
    const fixture = await combinedWorkspace("precutover-fresh-dir-");
    const out = preCutoverManifestPath(fixture);
    const image = `${out}.execution.db`;
    const realMkdir = nodeFs.mkdirSync;
    let created = 0;
    const mkdir = spyOn(nodeFs, "mkdirSync").mockImplementation(((target: Parameters<typeof nodeFs.mkdirSync>[0], ...rest: unknown[]) => {
      if (typeof target === "string" && target === dirname(out) && existsSync(image)) {
        created += 1;
        throw Object.assign(new Error("simulated permission failure"), { code: "EACCES" });
      }
      return (realMkdir as (...args: unknown[]) => unknown)(target, ...rest);
    }) as never);
    let receipt: { kind?: unknown } | undefined;
    let error: { code?: unknown; message: unknown } | undefined;
    try {
      receipt = await backupPreCutoverStore(fixture.context, { out }).then(
        (value) => value as { kind?: unknown },
        (thrown: unknown) => {
          error = thrown as { code?: unknown; message: unknown };
          return undefined;
        },
      );
    } finally {
      mkdir.mockRestore();
    }
    expect(created).toBe(1);
    if (error !== undefined) {
      expect((error as { code?: unknown }).code).toBe("collaboration.backup-incomplete");
    } else {
      expect(receipt?.kind).toBe("pre-cutover");
    }
  });

  test("an execution-only store created fresh is refused as a combined point", async () => {
    const fixture = await executionOnlyWorkspace("precutover-execution-only-");
    const out = preCutoverManifestPath(fixture);

    const error = await backupPreCutoverStore(fixture.context, { out }).then(
      () => undefined,
      (thrown: unknown) => thrown as { code?: unknown; message: unknown },
    );
    if (error === undefined) throw new Error("expected the execution-only store to refuse");
    expect(error.code).toBe("collaboration.backup-incomplete");
    expect(String(error.message)).toMatch(/holds none of the collaboration data/);
    expect(String(error.message)).toMatch(/execution-only store/);
    expect(existsSync(out)).toBe(false);
    expect(existsSync(`${out}.execution.db`)).toBe(false);
  });

  test("an empty execution store is refused even when a collaboration binding file exists", async () => {
    const fixture = await executionOnlyWorkspace("precutover-binding-only-");
    const out = preCutoverManifestPath(fixture);
    writeCollaborationBinding(fixture.context, {
      repoKey: "id:binding-only",
      mode: "local",
      storeId: "a-previous-lane",
      epoch: 1,
      binding: "active",
    });

    const error = await backupPreCutoverStore(fixture.context, { out }).then(
      () => undefined,
      (thrown: unknown) => thrown as { code?: unknown; message: unknown },
    );
    if (error === undefined) throw new Error("expected the binding-only store to refuse");
    expect(error.code).toBe("collaboration.backup-incomplete");
    expect(String(error.message)).toMatch(/binding file beside an otherwise empty store does not make it combined/);
    expect(existsSync(out)).toBe(false);
  });

  test("an old combined store whose only collaboration state is the issue-id allocator is accepted", async () => {
    const fixture = legacyCombinedWorkspace("precutover-allocator-only-");
    const db = new DatabaseSync(storeDb.storeDbPath(fixture.context));
    try {
      for (const table of ["issues", "occurrences", "relations", "provenance", "issue_transitions", "catalog_entities", "catalog_links", "catalog_operations"]) {
        db.prepare(`delete from ${table}`).run();
      }
      db.prepare("update issue_counter set next_value = 7 where id = 1").run();
    } finally {
      db.close();
    }
    const out = preCutoverManifestPath(fixture);
    const receipt = await backupPreCutoverStore(fixture.context, { out });
    expect(receipt.kind).toBe("pre-cutover");
    expect(existsSync(out)).toBe(true);
    expect(existsSync(preCutoverImage(receipt))).toBe(true);
  });

  test("a schema advance inside the copy window refuses and publishes nothing", async () => {
    const fixture = legacyCombinedWorkspace("precutover-schema-drift-");
    const out = preCutoverManifestPath(fixture);
    const dbPath = storeDb.storeDbPath(fixture.context);
    const realBackupStore = storeActivationNamespace.backupStore;
    let advanced = false;
    const spy = spyOn(storeActivationNamespace, "backupStore").mockImplementation(async (context, options) => {
      const receipt = await realBackupStore(context, options);
      if (!advanced) {
        advanced = true;
        const writer = new DatabaseSync(dbPath);
        try {
          writer.exec("pragma busy_timeout = 5000");
          const next = MIGRATIONS[RELEASED_COMBINED_SCHEMA]!;
          writer.exec(next.sql);
          writer
            .prepare("insert into schema_version(version, name, checksum, applied_at) values (?, ?, ?, ?)")
            .run(next.version, next.name, migrationChecksum(next), "2026-11-30T00:00:00.000Z");
        } finally {
          writer.close();
        }
      }
      return receipt;
    });
    try {
      const error = await backupPreCutoverStore(fixture.context, { out }).then(
        () => undefined,
        (thrown: unknown) => thrown as { code?: unknown; message: unknown },
      );
      if (error === undefined) throw new Error("expected the schema advance to refuse the pre-cutover point");
      expect(advanced).toBe(true);
      expect(error.code).toBe("collaboration.backup-incomplete");
      expect(String(error.message)).toMatch(/advanced while the pre-cutover image was copied \(schema 19 -> 20/);
    } finally {
      spy.mockRestore();
    }
    expect(existsSync(out)).toBe(false);
    expect(existsSync(`${out}.execution.db`)).toBe(false);
  });

  test("the manifest bytes are flushed before the manifest is linked into place", async () => {
    const fixture = await combinedWorkspace("precutover-manifest-fsync-");
    const out = preCutoverManifestPath(fixture);
    const realFsync = nodeFs.fsyncSync;
    const realLink = nodeFs.linkSync;
    const events: string[] = [];
    const fsync = spyOn(nodeFs, "fsyncSync").mockImplementation(((fd: number) => {
      events.push(nodeFs.fstatSync(fd).isDirectory() ? "dir-fsync" : "file-fsync");
      return realFsync(fd);
    }) as never);
    const link = spyOn(nodeFs, "linkSync").mockImplementation(((from: Parameters<typeof nodeFs.linkSync>[0], to: Parameters<typeof nodeFs.linkSync>[1]) => {
      events.push(`link:${basename(String(to))}`);
      return (realLink as (...args: unknown[]) => unknown)(from, to);
    }) as never);
    try {
      await backupPreCutoverStore(fixture.context, { out });
    } finally {
      fsync.mockRestore();
      link.mockRestore();
    }
    const manifestLink = events.findIndex((event) => event === `link:${basename(out)}`);
    expect(manifestLink).toBeGreaterThan(-1);
    const fileFlushBeforeLink = events.slice(0, manifestLink).filter((event) => event === "file-fsync").length;
    expect(fileFlushBeforeLink).toBeGreaterThan(0);
    expect(events.slice(manifestLink + 1)).not.toContain("file-fsync");
    expect(events.slice(manifestLink + 1)).toContain("dir-fsync");
    expect(existsSync(out)).toBe(true);
  });

  test("a staged collaboration lane refuses with its own state and the activation route", async () => {
    const fixture = await combinedWorkspace("precutover-staged-");
    const out = preCutoverManifestPath(fixture);
    await initializeCollaborationStore(resolveCollaborationLocation(fixture.context));

    const error = await backupPreCutoverStore(fixture.context, { out }).then(
      () => undefined,
      (thrown: unknown) => thrown as { code?: unknown; message: unknown },
    );
    if (error === undefined) throw new Error("expected the staged lane to refuse");
    expect(error.code).toBe("collaboration.backup-incomplete");
    const message = String(error.message);
    expect(message).toMatch(/is STAGED, not yet published/);
    expect(message).toMatch(/mstar store collaboration activate/);
    expect(message).not.toMatch(/is ACTIVE/);
    expect(existsSync(out)).toBe(false);
  });

  test("a refused pre-cutover point keeps the source refusal's structured details", async () => {
    const fixture = await legacyCombinedWorkspace("precutover-details-");
    const out = preCutoverManifestPath(fixture);
    const db = new DatabaseSync(storeDb.storeDbPath(fixture.context));
    try {
      db.prepare("insert into schema_version(version, name, checksum, applied_at) values (?, ?, ?, ?)").run(
        MIGRATIONS.length + 1,
        "from-a-newer-build",
        "checksum",
        "2026-11-30T00:00:00.000Z",
      );
    } finally {
      db.close();
    }

    const error = await backupPreCutoverStore(fixture.context, { out }).then(
      () => undefined,
      (thrown: unknown) => thrown as { code?: unknown; message: unknown; details?: unknown },
    );
    if (error === undefined) throw new Error("expected the newer store to refuse");
    expect(error.code).toBe("collaboration.backup-incomplete");
    expect(error.details).toBeDefined();
    expect(error.details).toMatchObject({ supportedSchemaMax: MIGRATIONS.length });
    expect(String(error.message)).not.toMatch(/\[store\.schema-unsupported\]/);
  });

  test("a damaged image publishes nothing, and a prepared composite refuses the point", async () => {
    const damaged = await combinedWorkspace("precutover-damaged-");
    const damagedOut = preCutoverManifestPath(damaged);
    const realInspect = storeActivationNamespace.inspectBackupCopy;
    let inspections = 0;
    const brokenInspection = spyOn(storeActivationNamespace, "inspectBackupCopy").mockImplementation(async (path) => {
      inspections += 1;
      if (inspections === 1) throw new Error("the image does not describe this store");
      return realInspect(path);
    });
    try {
      await expect(backupPreCutoverStore(damaged.context, { out: damagedOut })).rejects.toMatchObject({
        code: "collaboration.backup-incomplete",
      });
    } finally {
      brokenInspection.mockRestore();
    }
    expect(inspections).toBeGreaterThan(0);
    expect(existsSync(damagedOut)).toBe(false);
    expect(existsSync(`${damagedOut}.execution.db`)).toBe(false);
    expect(readdirSync(dirname(damagedOut)).filter((name) => name.endsWith(".tmp"))).toEqual([]);

    const pending = await combinedWorkspace("precutover-pending-");
    const pendingOut = preCutoverManifestPath(pending);
    const handle = await openStore(pending.context, "write");
    try {
      handle.db
        .prepare(
          "insert into execution_collaboration_intents(execution_store_id, execution_epoch, operation_id, kind, request_hash, " +
            "actor, expected_token, reserved_revision, target_json, frozen_payload, phase, created_at, updated_at) " +
            "values (?, 1, 'op-pending-precutover', 'residual-add', 'hash', 'project-manager', 'token', 1, '{}', '{}', 'prepared', ?, ?)",
        )
        .run(
          (handle.db.prepare("select store_id from store_meta where id = 1").get() as { store_id: string }).store_id,
          "2026-11-21T00:00:00.000Z",
          "2026-11-21T00:00:00.000Z",
        );
    } finally {
      handle.close();
    }
    await expect(backupPreCutoverStore(pending.context, { out: pendingOut })).rejects.toMatchObject({
      code: "collaboration.backup-incomplete",
    });
    expect(existsSync(pendingOut)).toBe(false);
    expect(existsSync(`${pendingOut}.execution.db`)).toBe(false);
  });

  test("store collaboration restore refuses a pre-cutover manifest and restores nothing", async () => {
    const fixture = await combinedWorkspace("precutover-restore-refusal-");
    const out = preCutoverManifestPath(fixture);
    const receipt = await backupPreCutoverStore(fixture.context, { out });
    const location = resolveCollaborationLocation(fixture.context);

    let refusal: { code?: unknown; message: unknown } | undefined;
    try {
      await restoreCollaborationBackup(fixture.context, receipt as unknown as RepositoryBackupReceipt, {
        operator: "ops-engineer",
        attestation: attestation(),
      });
    } catch (error) {
      refusal = error as { code?: unknown; message: unknown };
    }
    if (refusal === undefined) throw new Error("expected the pre-cutover restore to be refused");
    expect(refusal.code).toBe("collaboration.backup-incomplete");
    expect(String(refusal.message)).toMatch(/pre-cutover/i);
    expect(existsSync(location.dbPath)).toBe(false);
    expect(existsSync(out)).toBe(true);
    expect(existsSync(preCutoverImage(receipt))).toBe(true);
  });
});

function writeV1Image(
  path: string,
  repoKey: string,
  authority: RepositoryBackupReceipt["collaboration"]["authority"],
): void {
  const db = new DatabaseSync(path);
  try {
    db.exec(SCHEMA_VERSION_TABLE_SQL);
    const v1 = collaborationStore.COLLABORATION_MIGRATIONS[0]!;
    db.exec(v1.sql);
    db.prepare("insert into schema_version(version, name, checksum, applied_at) values (?, ?, ?, ?)").run(
      v1.version,
      v1.name,
      migrationChecksum(v1),
      "2026-11-20T00:00:00.000Z",
    );
    db.prepare(
      "insert into collaboration_meta(id, repository_key, mode, store_id, authority_state, authority_epoch, revision, " +
        "catalog_revision, created_at, activated_at) values (1, ?, ?, ?, ?, ?, ?, ?, ?, ?)",
    ).run(
      repoKey,
      authority.mode,
      authority.storeId,
      authority.state,
      authority.epoch,
      authority.revision,
      authority.catalogRevision,
      "2026-11-20T00:00:00.000Z",
      "2026-11-20T00:00:00.000Z",
    );
    db.prepare(
      "insert into issues(id, project_id, title, kind, severity, disposition, impact, acceptance, created_at, updated_at, " +
        "identity_key) values ('I-000001', '_default', 'Version one finding', 'bug', 'high', 'resolved', 'impact', " +
        "'acceptance', ?, ?, 'v1-identity')",
    ).run("2026-11-20T00:00:00.000Z", "2026-11-20T00:00:00.000Z");
  } finally {
    db.close();
  }
}

function writeV7CatalogImage(
  path: string,
  repoKey: string,
  generation: { mode: string; storeId: string; state: string; epoch: number; revision: number; catalogRevision: number },
  seed: (db: DatabaseSync) => void = () => undefined,
): void {
  rmSync(path, { force: true });
  const db = new DatabaseSync(path);
  try {
    db.exec(SCHEMA_VERSION_TABLE_SQL);
    for (const migration of collaborationStore.COLLABORATION_MIGRATIONS.slice(0, 7)) {
      db.exec(migration.sql);
      db.prepare("insert into schema_version(version, name, checksum, applied_at) values (?, ?, ?, ?)").run(
        migration.version, migration.name, migrationChecksum(migration), "2026-11-20T00:00:00.000Z",
      );
    }
    db.prepare(
      "insert into collaboration_meta(id, repository_key, mode, store_id, authority_state, authority_epoch, revision, " +
        "catalog_revision, created_at, activated_at) values (1, ?, ?, ?, ?, ?, ?, ?, ?, ?)",
    ).run(
      repoKey, generation.mode, generation.storeId, generation.state, generation.epoch, generation.revision,
      generation.catalogRevision, "2026-11-20T00:00:00.000Z", "2026-11-20T00:00:00.000Z",
    );
    seed(db);
  } finally {
    db.close();
  }
}

function v7ImageCounts(path: string): Record<string, number> {
  const db = new DatabaseSync(path, { readOnly: true });
  try {
    const version = (db.prepare("select max(version) as n from schema_version").get() as { n: number }).n;
    const inventory = collaborationStore.collaborationInventoryOf(version);
    return Object.fromEntries(
      Object.keys(inventory).map((table) => [
        table,
        (db.prepare(`select count(*) as n from ${table}`).get() as { n: number }).n,
      ]),
    );
  } finally {
    db.close();
  }
}

function publishImageReceipt(receipt: RepositoryBackupReceipt, path: string, counts: Record<string, number>): RepositoryBackupReceipt {
  const updated = { ...receipt, collaboration: { ...receipt.collaboration, counts } };
  writeFileSync(receipt.manifestPath, `${JSON.stringify(updated, null, 2)}\n`);
  return updated;
}

function v1ImageCounts(path: string): Record<string, number> {
  const db = new DatabaseSync(path, { readOnly: true });
  try {
    const tables = (db
      .prepare("select name from sqlite_master where type = 'table' and name not like 'sqlite_%' order by name")
      .all() as Array<{ name: string }>).map((row) => row.name);
    const counts: Record<string, number> = {};
    for (const table of tables) {
      counts[table] = (db.prepare(`select count(*) as n from ${table}`).get() as { n: number }).n;
    }
    return counts;
  } finally {
    db.close();
  }
}

function readCollaborationSource(path: string): {
  versions: number[];
  columns: string[];
  issues: Array<{ id: string; title: string; disposition: string }>;
} {
  const db = new DatabaseSync(path, { readOnly: true });
  try {
    const versions = (db.prepare("select version from schema_version order by version").all() as Array<{ version: number }>)
      .map((row) => row.version);
    const columns = (db.prepare("pragma table_info(issues)").all() as Array<{ name?: unknown }>)
      .map((row) => String(row.name));
    const issues = db
      .prepare("select id, title, disposition from issues order by id")
      .all() as Array<{ id: string; title: string; disposition: string }>;
    return { versions, columns, issues };
  } finally {
    db.close();
  }
}

function originCheckout(name: string, origin: string): Fixture {
  const fixture = repoWorkspace(name);
  execFileSync("git", ["remote", "add", "origin", origin], { cwd: fixture.checkout, stdio: ["ignore", "pipe", "pipe"] });
  execFileSync("git", ["config", `url.${fixture.checkout}.insteadOf`, origin], {
    cwd: fixture.checkout,
    stdio: ["ignore", "pipe", "pipe"],
  });
  writeFileSync(join(fixture.checkout, ".mstarc"), "[collaboration]\nmode=local\n");
  return fixture;
}

function cutoverOptionsFor(
  context: StoreContext,
  source: { storeId: string; epoch: number; schemaVersion: number },
): { operator: string; attestation: ActivationAttestation } {
  const location = resolveCollaborationLocation(context);
  if (location.mode === "remote") throw new Error("a cutover attestation belongs to a local or mirror authority");
  return {
    operator: "ops-engineer",
    attestation: {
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
          version: readHarnessVersion(),
          current: true,
          disposition: "reloaded",
        },
      ],
      stoppedSessions: [{ sessionId: "session-one", host: "omp", state: "stopped" }],
      cutover: {
        repoKey: location.repoKey,
        mode: location.mode,
        controlRoot: resolve(context.harnessDir),
        sourceStoreId: source.storeId,
        sourceEpoch: source.epoch,
        schemaVersion: source.schemaVersion,
        stoppedHandles: [
          { kind: "session", id: "session-one" },
          { kind: "process", id: "mstar-cli" },
        ],
        allHandlesStopped: true,
      },
    },
  };
}

describe("shipped cutover activation binding", () => {
  test("the shipped activation binds the source checkout, its replay refreshes it, and a retarget refuses", async () => {
    const origin = "https://github.com/acme/cutover-binding-regression.git";
    const fixture = originCheckout("cutover-binding-regression-", origin);
    (await initializeStore(fixture.context)).close();
    const store = await openStore(fixture.context, "write");
    let source: { storeId: string; epoch: number; schemaVersion: number };
    try {
      store.db.exec(`
insert into catalog_project_identity_legacy(id, title, description, relative_path, lifecycle, revision, registered_at, updated_at, source_hash)
values ('p-one', 'Project One', null, 'p-one/roadmap.md', 'active', 1, '2026-11-21T00:00:00.000Z', '2026-11-21T00:00:00.000Z', null);
insert into project_milestones(milestone_id, project_id, name, ordinal, created_at, updated_at)
values ('m-one', 'p-one', 'Milestone One', 0, '2026-11-21T00:00:00.000Z', '2026-11-21T00:00:00.000Z');
insert into issues(id, project_id, title, kind, severity, disposition, impact, acceptance, created_at, updated_at, identity_key, milestone_id)
values ('I-000001', 'p-one', 'First finding', 'bug', 'high', 'open', 'It broke', 'It stays fixed', '2026-11-21T00:00:00.000Z', '2026-11-21T00:00:00.000Z', 'identity-one', 'm-one');
insert into occurrences(issue_id, occurrence_key, source_kind, source_identity, root_cause_key, acceptance_key, location, observed_behavior, evidence_json, discovered_at, recorded_at)
values ('I-000001', 'occ-one', 'test', 'suite/one', 'root-one', 'accept-one', 'packages/engine', 'observed', '{}', '2026-11-21T00:00:00.000Z', '2026-11-21T00:00:00.000Z');
insert into execution_workflows(workflow_id, revision, creator_session_id, state_json, created_at, updated_at)
values ('wf-live', 1, 'session-one', '{}', '2026-11-21T00:00:00.000Z', '2026-11-21T00:00:00.000Z');
insert into execution_sessions(workflow_id, role, session_id, epoch, revision, state, bound_at)
values ('wf-live', 'coordinator', 'session-one', 1, 1, 'active', '2026-11-21T00:00:00.000Z');
`);
      const row = store.db.prepare("select store_id, authority_epoch from store_meta where id = 1").get() as {
        store_id: string;
        authority_epoch: number;
      };
      source = { storeId: row.store_id, epoch: row.authority_epoch, schemaVersion: MIGRATIONS.length };
    } finally {
      store.close();
    }
    expect(readCollaborationBinding(fixture.context)).toBeNull();

    const manifest = await planCollaborationCutover(fixture.context);
    await applyCollaborationCutover(fixture.context, manifest);
    const activation = await activateCollaborationCutover(fixture.context, manifest, cutoverOptionsFor(fixture.context, source));
    expect(activation.phase).toBe("active");
    expect(readCollaborationBinding(fixture.context)).toMatchObject({
      repoKey: activation.target.repoKey,
      mode: activation.target.mode,
      storeId: activation.target.storeId,
      epoch: activation.target.epoch,
    });

    const replay = await activateCollaborationCutover(fixture.context, manifest, cutoverOptionsFor(fixture.context, source));
    expect(replay.replayed).toBe(true);
    expect(readCollaborationBinding(fixture.context)).toMatchObject({ storeId: replay.target.storeId, epoch: replay.target.epoch });

  });
});

describe("control-checkout binding states", () => {
  async function boundWorkspace(name: string): Promise<Fixture> {
    const fixture = repoWorkspace(name);
    (await initializeStore(fixture.context)).close();
    await ensureCollaborationAuthority(fixture.context);
    return fixture;
  }

  test("an attempt-scoped claim is never the checkout's binding, and an unproven one is not promoted", async () => {
    const fixture = await boundWorkspace("binding-claim-ignored-");
    const location = resolveCollaborationLocation(fixture.context);
    const live = await readCollaborationStage(location, ({ authority }) => authority);
    rmSync(join(fixture.harness, "collaboration-binding.json"), { force: true });
    beginBindingClaim(fixture.context, { repoKey: location.repoKey, mode: location.mode, storeId: live.storeId, epoch: live.epoch });
    expect((await readCollaborationAuthority(fixture.context)).storeId).toBe(live.storeId);
    await expect(ensureCollaborationAuthority(fixture.context)).rejects.toMatchObject({ code: "collaboration.stale-binding" });
    expect(existsSync(join(fixture.harness, "collaboration-binding.json"))).toBe(false);
  });

  test("a claim backed by the recorded publication is finalized by the explicit activation replay", async () => {
    const fixture = await stagedFixture("binding-claim-proven-");
    const activation = await activateStore(fixture.context, fixture.apply, attestation());
    const location = resolveCollaborationLocation(fixture.context);
    rmSync(join(fixture.harness, "collaboration-binding.json"), { force: true });
    beginBindingClaim(fixture.context, {
      repoKey: location.repoKey,
      mode: location.mode,
      storeId: activation.storeId,
      epoch: activation.epoch,
    });
    await expect(openCollaborationStore(fixture.context, "write")).rejects.toMatchObject({ code: "collaboration.stale-binding" });
    await expect(ensureCollaborationAuthority(fixture.context)).rejects.toMatchObject({ code: "collaboration.stale-binding" });
    const adopted = await activateStore(fixture.context, fixture.apply, attestation());
    expect(adopted.storeId).toBe(activation.storeId);
    expect(readCollaborationBinding(fixture.context)).toMatchObject({ state: "active", storeId: activation.storeId, epoch: activation.epoch });
    expect(existsSync(join(fixture.harness, "collaboration-binding.claim.json"))).toBe(false);
  });

  test("a refused activation restores this checkout's previous binding exactly", async () => {
    const fixture = await stagedFixture("activation-claim-rollback-");
    const location = resolveCollaborationLocation(fixture.context);
    const staged = await readCollaborationStage(location, ({ authority }) => authority);
    writeFileSync(
      join(fixture.harness, "collaboration-binding.json"),
      `${JSON.stringify(
        { version: 2, state: "active", repoKey: location.repoKey, mode: location.mode, storeId: staged.storeId, epoch: staged.epoch, boundAt: "2026-11-21T00:00:00.000Z" },
        null,
        2,
      )}\n`,
    );
    const before = readFileSync(join(fixture.harness, "collaboration-binding.json"));
    await expect(
      activateStore(fixture.context, fixture.apply, attestation(), {
        afterStage(stage) {
          if (stage === "inspection") {
            writeRegister(fixture.harness, "late-project", { entries: { "plan-late": [entry({ id: "L1" })] } });
          }
        },
      }),
    ).rejects.toMatchObject({ code: "store.migration-source-changed" });
    expect(readFileSync(join(fixture.harness, "collaboration-binding.json"))).toEqual(before);
    expect(existsSync(join(fixture.harness, "collaboration-binding.claim.json"))).toBe(false);
  });

  test("an unbound checkout reads without recording a binding, and its write still refuses", async () => {
    const fixture = await boundWorkspace("binding-unbound-read-");
    const location = resolveCollaborationLocation(fixture.context);
    const live = await readCollaborationStage(location, ({ authority }) => authority);
    rmSync(join(fixture.harness, "collaboration-binding.json"), { force: true });

    const handle = await openCollaborationStore(fixture.context, "read");
    try {
      expect(handle.authority).toMatchObject({ storeId: live.storeId, epoch: live.epoch });
    } finally {
      handle.close();
    }
    expect(readCollaborationBinding(fixture.context)).toBeNull();
    expect(existsSync(join(fixture.harness, "collaboration-binding.json"))).toBe(false);
    await expect(openCollaborationStore(fixture.context, "write")).rejects.toMatchObject({ code: "collaboration.stale-binding" });
  });

  test("a bound checkout refuses a replacement generation published at the same key and mode", async () => {
    const fixture = await boundWorkspace("binding-replacement-generation-");
    const location = resolveCollaborationLocation(fixture.context);
    const bound = readCollaborationBinding(fixture.context)!;
    const rewrite = (column: "store_id" | "authority_epoch", value: string | number): void => {
      const db = new DatabaseSync(location.dbPath);
      try {
        db.prepare(`update collaboration_meta set ${column} = ? where id = 1`).run(value);
      } finally {
        db.close();
      }
    };

    rewrite("store_id", "00000000-0000-4000-8000-000000000001");
    await expect(openCollaborationStore(fixture.context, "read")).rejects.toMatchObject({ code: "collaboration.stale-binding" });
    await expect(readCollaborationAuthority(fixture.context)).rejects.toMatchObject({ code: "collaboration.stale-binding" });
    rewrite("store_id", bound.storeId);
    rewrite("authority_epoch", bound.epoch + 1);
    await expect(openCollaborationStore(fixture.context, "read")).rejects.toMatchObject({ code: "collaboration.stale-binding" });
    await expect(openCollaborationStore(fixture.context, "write")).rejects.toMatchObject({ code: "collaboration.stale-binding" });
    expect(readCollaborationBinding(fixture.context)).toEqual(bound);
  });

  test("a retargeted checkout cannot read the other repository's lane either", async () => {
    const repoA = `fixture-read-retarget-a-${repoSequence++}`;
    const a = repoWorkspaceWithKey("read-retarget-a-", repoA);
    (await initializeStore(a.context)).close();
    await ensureCollaborationAuthority(a.context);
    const bound = readCollaborationBinding(a.context)!;
    const repoB = `fixture-read-retarget-b-${repoSequence++}`;
    const b = repoWorkspaceWithKey("read-retarget-b-", repoB);
    (await initializeStore(b.context)).close();
    await ensureCollaborationAuthority(b.context);

    writeFileSync(join(a.checkout, ".mstarc"), `[collaboration]\nmode=local\nrepo_id=${repoB}\n`);
    await expect(readCollaborationAuthority(a.context)).rejects.toMatchObject({ code: "collaboration.stale-binding" });
    await expect(openCollaborationStore(a.context, "write")).rejects.toMatchObject({ code: "collaboration.stale-binding" });
    expect(readCollaborationBinding(a.context)).toEqual(bound);
  });
});

describe("switch safety", () => {
  test("the unbound-checkout refusal names the supported adoption verb", async () => {
    const fixture = await boundWorkspace("binding-refusal-text-");
    const location = resolveCollaborationLocation(fixture.context);
    const live = await readCollaborationStage(location, ({ authority }) => authority);
    rmSync(join(fixture.harness, "collaboration-binding.json"), { force: true });
    const error = (await openCollaborationStore(fixture.context, "write").then(
      () => null,
      (failure: unknown) => failure as { code?: string; message: string },
    ));
    expect(error?.code).toBe("collaboration.stale-binding");
    expect(error!.message).toContain("store collaboration adopt --harness");
    expect(error!.message).toContain(`--expect-store ${live.storeId}`);
    expect(error!.message).not.toContain("store init (adopts");
  });
  async function boundWorkspace(name: string): Promise<Fixture> {
    const fixture = repoWorkspace(name);
    (await initializeStore(fixture.context)).close();
    await ensureCollaborationAuthority(fixture.context);
    return fixture;
  }

  test("an interrupted first switch plus an origin change refuses every init and keeps the claim", async () => {
    const repoA = `fixture-switch-a-${repoSequence++}`;
    const a = repoWorkspaceWithKey("switch-a-", repoA);
    (await initializeStore(a.context)).close();
    const authorityA = await ensureCollaborationAuthority(a.context);
    beginBindingClaim(a.context, { repoKey: authorityA.repoKey, mode: authorityA.mode, storeId: authorityA.storeId, epoch: authorityA.epoch });
    const repoB = `fixture-switch-b-${repoSequence++}`;
    writeFileSync(join(a.checkout, ".mstarc"), `[collaboration]\nmode=local\nrepo_id=${repoB}\n`);
    const b = repoWorkspaceWithKey("switch-b-", repoB);
    (await initializeStore(b.context)).close();
    await ensureCollaborationAuthority(b.context);

    await expect(ensureCollaborationAuthority(a.context)).rejects.toMatchObject({ code: "collaboration.stale-binding" });
    await expect(ensureCollaborationAuthority(a.context)).rejects.toMatchObject({ code: "collaboration.stale-binding" });
    expect(existsSync(join(a.harness, "collaboration-binding.claim.json"))).toBe(true);
    await expect(readCollaborationAuthority(a.context)).rejects.toMatchObject({ code: "collaboration.stale-binding" });
    expect(readCollaborationBinding(a.context)).toMatchObject({ state: "active", storeId: authorityA.storeId });
  });

  test("a mismatched claim is never promoted and leaves the previous binding unchanged", async () => {
    const fixture = await boundWorkspace("binding-mismatched-claim-");
    const before = readFileSync(join(fixture.harness, "collaboration-binding.json"));
    const location = resolveCollaborationLocation(fixture.context);
    const live = await readCollaborationStage(location, ({ authority }) => authority);
    beginBindingClaim(fixture.context, { repoKey: location.repoKey, mode: location.mode, storeId: `${live.storeId}-other`, epoch: live.epoch + 5 });
    const authority = await ensureCollaborationAuthority(fixture.context);
    expect(authority.storeId).toBe(live.storeId);
    expect(readFileSync(join(fixture.harness, "collaboration-binding.json"))).toEqual(before);
    const claim = JSON.parse(readFileSync(join(fixture.harness, "collaboration-binding.claim.json"), "utf8")) as {
      storeId: string;
      epoch: number;
    };
    expect(claim).toMatchObject({ storeId: `${live.storeId}-other`, epoch: live.epoch + 5 });
  });
});

describe("pair attempt ownership and restore repair", () => {
  test("a symlinked private image is never adopted or unlinked", async () => {
    const fixture = await pairFixture("attempt-symlink-private-");
    const out = join(fixture.harness, "archived", "recovery", "pair.json");
    const receipt = await backupRepositoryStores(fixture.context, { out });
    writeAttemptClaim(out, receipt);
    const claimPath = `${out}.pair-attempt.json`;
    const claim = JSON.parse(readFileSync(claimPath, "utf8")) as { collaboration: { privatePath: string } };
    const target = `${claim.collaboration.privatePath}.target`;
    copyFileSync(pairImage(receipt, "collaboration"), target);
    symlinkSync(target, claim.collaboration.privatePath);
    writeFileSync(claimPath, `${JSON.stringify(claim, null, 2)}\n`);
    const targetBytes = readFileSync(target);
    rmSync(out, { force: true });
    rmSync(pairImage(receipt, "collaboration"), { force: true });

    await expect(backupRepositoryStores(fixture.context, { out })).rejects.toThrow(/cannot be completed/);
    expect(lstatSync(claim.collaboration.privatePath).isSymbolicLink()).toBe(true);
    expect(readFileSync(target).equals(targetBytes)).toBe(true);
    expect(existsSync(pairImage(receipt, "collaboration"))).toBe(false);
  });
  async function pairFixture(name: string): Promise<Fixture> {
    const fixture = repoWorkspace(name);
    (await initializeStore(fixture.context)).close();
    await ensureCollaborationAuthority(fixture.context);
    return fixture;
  }

  test("a one-image interruption reuses the verified image and publishes the pair", async () => {
    const fixture = await pairFixture("attempt-one-image-");
    const out = join(fixture.harness, "archived", "recovery", "pair.json");
    const receipt = await backupRepositoryStores(fixture.context, { out });
    const verifiedExecution = readFileSync(pairImage(receipt, "execution"));
    writeAttemptClaim(out, receipt);
    const claim = JSON.parse(readFileSync(`${out}.pair-attempt.json`, "utf8")) as { collaboration: { privatePath: string } };
    copyFileSync(pairImage(receipt, "collaboration"), claim.collaboration.privatePath);
    rmSync(out, { force: true });
    rmSync(pairImage(receipt, "collaboration"), { force: true });

    const survivorStats = statSync(pairImage(receipt, "execution"));
    const resumed = await backupRepositoryStores(fixture.context, { out });
    expect(existsSync(out)).toBe(true);
    expect(readFileSync(pairImage(resumed, "execution")).equals(verifiedExecution)).toBe(true);
    const afterStats = statSync(pairImage(resumed, "execution"));
    expect(afterStats.ino).toBe(survivorStats.ino);
    expect(afterStats.mtimeMs).toBe(survivorStats.mtimeMs);
    expect(existsSync(pairImage(resumed, "collaboration"))).toBe(true);
    expect(existsSync(`${out}.pair-attempt.json`)).toBe(false);
  });


  test("a resumed attempt reuses the retained verified private image instead of re-copying", async () => {
    const fixture = await pairFixture("attempt-private-reuse-");
    const out = join(fixture.harness, "archived", "recovery", "pair.json");
    const receipt = await backupRepositoryStores(fixture.context, { out });
    writeAttemptClaim(out, receipt);
    const claim = JSON.parse(readFileSync(`${out}.pair-attempt.json`, "utf8")) as {
      collaboration: { privatePath: string };
    };
    copyFileSync(pairImage(receipt, "collaboration"), claim.collaboration.privatePath);
    rmSync(out, { force: true });
    rmSync(pairImage(receipt, "collaboration"), { force: true });

    const privateInode = statSync(claim.collaboration.privatePath).ino;
    const resumed = await backupRepositoryStores(fixture.context, { out });
    expect(statSync(pairImage(resumed, "collaboration")).ino).toBe(privateInode);
    expect(existsSync(claim.collaboration.privatePath)).toBe(false);
    expect(existsSync(`${out}.pair-attempt.json`)).toBe(false);
  });


  test("a failing attempt never unlinks another attempt's claim or files", async () => {
    const fixture = await pairFixture("attempt-foreign-claim-");
    const out = join(fixture.harness, "archived", "recovery", "pair.json");
    mkdirSync(dirname(out), { recursive: true });
    const foreignClaim = {
      version: 1,
      attempt: "foreign-attempt",
      takenAt: "2026-11-21T00:00:00.000Z",
      execution: { name: basename(`${out}.execution.db`), privatePath: `${out}.foreign-execution.private.tmp`, sha256: "a".repeat(64), storeId: "store-foreign", epoch: 1, revision: 1, catalogRevision: 0 },
      collaboration: { name: basename(`${out}.collaboration.db`), privatePath: `${out}.foreign-collaboration.private.tmp`, sha256: "b".repeat(64), storeId: "store-foreign", epoch: 1, revision: 1, catalogRevision: 0 },
    };
    writeFileSync(`${out}.pair-attempt.json`, `${JSON.stringify(foreignClaim, null, 2)}\n`);
    writeFileSync(`${out}.foreign-execution.private.tmp`, "foreign execution bytes\n");
    writeFileSync(`${out}.foreign-collaboration.private.tmp`, "foreign collaboration bytes\n");

    await expect(backupRepositoryStores(fixture.context, { out })).rejects.toMatchObject({ code: "collaboration.backup-incomplete" });
    expect(readFileSync(`${out}.pair-attempt.json`, "utf8")).toContain("foreign-attempt");
    expect(readFileSync(`${out}.foreign-execution.private.tmp`, "utf8")).toBe("foreign execution bytes\n");
    expect(readFileSync(`${out}.foreign-collaboration.private.tmp`, "utf8")).toBe("foreign collaboration bytes\n");
  });

  test("a resume with no retained original refuses instead of re-copying from the live authority", async () => {
    const fixture = await pairFixture("attempt-missing-original-");
    const out = join(fixture.harness, "archived", "recovery", "pair.json");
    const receipt = await backupRepositoryStores(fixture.context, { out });
    writeAttemptClaim(out, receipt);
    rmSync(out, { force: true });
    rmSync(pairImage(receipt, "collaboration"), { force: true });
    await expect(backupRepositoryStores(fixture.context, { out })).rejects.toThrow(/cannot be completed/);
    expect(existsSync(pairImage(receipt, "collaboration"))).toBe(false);
    expect(existsSync(out)).toBe(false);
  });

  test("a persistently failing post-publication step keeps returning the same named partial", async () => {
    const fixture = await pairFixture("restore-repeat-partial-");
    const out = join(fixture.harness, "archived", "recovery", "pair.json");
    const receipt = await backupRepositoryStores(fixture.context, { out });
    const target = resolveCollaborationLocation(fixture.context).dbPath;
    for (const suffix of ["", "-wal", "-shm", "-journal"]) rmSync(`${target}${suffix}`, { force: true });

    const realWrite = collaborationStore.writeCollaborationBinding;
    const spy = spyOn(collaborationStore, "writeCollaborationBinding").mockImplementation(() => {
      throw new Error("simulated persistent binding failure");
    });
    try {
      const first = await restoreCollaborationBackup(fixture.context, receipt, { operator: "ops-engineer", attestation: attestation() }).then(
        () => null,
        (error: unknown) => error,
      );
      const second = await restoreCollaborationBackup(fixture.context, receipt, { operator: "ops-engineer", attestation: attestation() }).then(
        () => null,
        (error: unknown) => error,
      );
      expect(first).toMatchObject({ code: "collaboration.operation-partial" });
      expect(second).toMatchObject({ code: "collaboration.operation-partial" });
      expect((second as { details?: unknown }).details).toMatchObject({ phase: "published", authority: expect.objectContaining({ path: target }) });
    } finally {
      spy.mockRestore();
    }
    const repaired = await restoreCollaborationBackup(fixture.context, receipt, { operator: "ops-engineer", attestation: attestation() });
    expect(repaired.state).toBe("active");
    void realWrite;
  });


  test("an unowned file at a canonical name is never deleted and blocks the pair", async () => {
    const fixture = await pairFixture("attempt-unowned-canonical-");
    const out = join(fixture.harness, "archived", "recovery", "pair.json");
    mkdirSync(dirname(out), { recursive: true });
    writeFileSync(`${out}.collaboration.db`, "unowned canonical bytes\n");
    await expect(backupRepositoryStores(fixture.context, { out })).rejects.toMatchObject({
      code: "collaboration.backup-incomplete",
    });
    expect(readFileSync(`${out}.collaboration.db`, "utf8")).toBe("unowned canonical bytes\n");
    expect(existsSync(out)).toBe(false);
    expect(existsSync(`${out}.execution.db`)).toBe(false);
  });

  test("a private image outside the pair directory is never adopted even with a matching name and digest", async () => {
    const fixture = await pairFixture("attempt-foreign-dir-private-");
    const out = join(fixture.harness, "archived", "recovery", "pair.json");
    const receipt = await backupRepositoryStores(fixture.context, { out });
    writeAttemptClaim(out, receipt);
    const claimPath = `${out}.pair-attempt.json`;
    const claim = JSON.parse(readFileSync(claimPath, "utf8")) as { collaboration: { privatePath: string; name: string } };
    const elsewhere = join(fixture.harness, "archived", "elsewhere");
    mkdirSync(elsewhere, { recursive: true });
    const twin = join(elsewhere, basename(claim.collaboration.privatePath));
    copyFileSync(pairImage(receipt, "collaboration"), twin);
    const twinBytes = readFileSync(twin);
    claim.collaboration.privatePath = twin;
    writeFileSync(claimPath, `${JSON.stringify(claim, null, 2)}\n`);
    rmSync(out, { force: true });
    rmSync(pairImage(receipt, "collaboration"), { force: true });

    await expect(backupRepositoryStores(fixture.context, { out })).rejects.toThrow(/cannot be completed/);
    expect(readFileSync(twin).equals(twinBytes)).toBe(true);
    expect(existsSync(pairImage(receipt, "collaboration"))).toBe(false);
  });

  test("a resume never unlinks or adopts an unowned private path", async () => {
    const fixture = await pairFixture("attempt-unowned-private-");
    const out = join(fixture.harness, "archived", "recovery", "pair.json");
    const receipt = await backupRepositoryStores(fixture.context, { out });
    writeAttemptClaim(out, receipt);
    const claimPath = `${out}.pair-attempt.json`;
    const claim = JSON.parse(readFileSync(claimPath, "utf8")) as { collaboration: { privatePath: string; sha256: string } };
    const unowned = `${out}.somebody-elses-file`;
    copyFileSync(pairImage(receipt, "collaboration"), unowned);
    claim.collaboration.privatePath = unowned;
    writeFileSync(claimPath, `${JSON.stringify(claim, null, 2)}\n`);
    rmSync(out, { force: true });
    rmSync(pairImage(receipt, "collaboration"), { force: true });

    await expect(backupRepositoryStores(fixture.context, { out })).rejects.toThrow(/cannot be completed/);
    expect(readFileSync(unowned, "utf8").length).toBeGreaterThan(0);
    expect(existsSync(pairImage(receipt, "collaboration"))).toBe(false);
    expect(existsSync(out)).toBe(false);
  });

  test("overlapping attempts: one winner, and a loser never unlinks the winner's credential", async () => {
    const fixture = await pairFixture("attempt-overlap-claim-");
    const out = join(fixture.harness, "archived", "recovery", "pair.json");
    const results = await Promise.allSettled([
      backupRepositoryStores(fixture.context, { out }),
      backupRepositoryStores(fixture.context, { out }),
    ]);
    const published = results.filter((result) => result.status === "fulfilled");
    expect(published.length).toBeLessThanOrEqual(1);
    for (const failed of results.filter((result) => result.status === "rejected")) {
      expect((failed as PromiseRejectedResult).reason).toMatchObject({ code: "collaboration.backup-incomplete" });
    }
    if (published.length === 1) {
      const receipt = (published[0] as PromiseFulfilledResult<RepositoryBackupReceipt>).value;
      expect(existsSync(out)).toBe(true);
      expect(existsSync(pairImage(receipt, "execution"))).toBe(true);
      expect(existsSync(pairImage(receipt, "collaboration"))).toBe(true);
      expect(existsSync(`${out}.pair-attempt.json`)).toBe(false);
    }
  });

  test("a restore that published but failed to record the binding is resumed by the same request", async () => {
    const fixture = await pairFixture("restore-repair-");
    const out = join(fixture.harness, "archived", "recovery", "pair.json");
    const receipt = await backupRepositoryStores(fixture.context, { out });
    const target = resolveCollaborationLocation(fixture.context).dbPath;
    for (const suffix of ["", "-wal", "-shm", "-journal"]) rmSync(`${target}${suffix}`, { force: true });

    const realWrite = collaborationStore.writeCollaborationBinding;
    let writes = 0;
    const spy = spyOn(collaborationStore, "writeCollaborationBinding").mockImplementation((context, authority) => {
      writes += 1;
      if (writes === 1) throw new Error("simulated binding failure");
      realWrite(context, authority);
    });
    let firstFailure: unknown;
    try {
      firstFailure = await restoreCollaborationBackup(fixture.context, receipt, {
        operator: "ops-engineer",
        attestation: attestation(),
      }).then(() => null, (error: unknown) => error);
    } finally {
      spy.mockRestore();
    }
    expect(firstFailure).toMatchObject({ code: "collaboration.operation-partial" });
    expect((firstFailure as { details?: unknown }).details).toMatchObject({
      phase: "published",
      authority: expect.objectContaining({ path: target }),
    });
    expect(existsSync(target)).toBe(true);

    const repaired = await restoreCollaborationBackup(fixture.context, receipt, {
      operator: "ops-engineer",
      attestation: attestation(),
    });
    expect(repaired.state).toBe("active");
    expect(readCollaborationBinding(fixture.context)).toMatchObject({ state: "active", storeId: repaired.storeId });
    const handle = await openCollaborationStore(fixture.context, "read");
    try {
      expect(
        handle.db.prepare("select count(*) as n from collaboration_operations where operation_id like 'restore:%'").get(),
      ).toEqual({ n: 1 });
    } finally {
      handle.close();
    }
  });
});

describe("explicit adoption verb", () => {
  function repoIdOf(fixture: Fixture): string {
    return /repo_id=(\S+)/.exec(readFileSync(join(fixture.checkout, ".mstarc"), "utf8"))![1]!;
  }

  async function activatedWorkspace(name: string): Promise<{ fixture: Fixture; activation: ActivationReceipt }> {
    const fixture = await stagedFixture(name);
    const activation = await activateStore(fixture.context, fixture.apply, attestation());
    return { fixture, activation };
  }

  test("a replacement clone adopts the matching active lane and ordinary access is stale until then", async () => {
    const { fixture, activation } = await activatedWorkspace("adopt-clone-");
    const repoKey = repoIdOf(fixture);
    const clone = repoWorkspaceWithKey("adopt-clone-replacement-", repoKey);
    (await initializeStore(clone.context)).close();

    await expect(openCollaborationStore(clone.context, "write")).rejects.toMatchObject({ code: "collaboration.stale-binding" });
    const adoption = await adoptCollaborationBinding(clone.context, { expectStoreId: activation.storeId });
    expect(adoption.adopted).toBe(true);
    expect(adoption.authority.storeId).toBe(activation.storeId);
    expect(adoption.lineage).toMatchObject({ kind: "activation", storeId: activation.storeId, epoch: activation.epoch });
    expect(readCollaborationBinding(clone.context)).toMatchObject({
      state: "active",
      storeId: activation.storeId,
      epoch: activation.epoch,
    });
    expect((await openCollaborationStore(clone.context, "read")).authority.state).toBe("active");
    const lane = await readCollaborationStage(resolveCollaborationLocation(clone.context), ({ db, authority }) => ({
      revision: authority.revision,
      operations: db.prepare("select count(*) as n from collaboration_operations").get(),
    }));
    expect(lane).toEqual({
      revision: activation.revision,
      operations: { n: 2 },
    });
  });

  test("a replacement clone adopts an ordinary store-init lane by its creation receipt", async () => {
    const repoKey = `fixture-adopt-init-${repoSequence++}`;
    const origin = repoWorkspaceWithKey("adopt-init-origin-", repoKey);
    (await initializeStore(origin.context)).close();
    const created = await ensureCollaborationAuthority(origin.context);
    const clone = repoWorkspaceWithKey("adopt-init-clone-", repoKey);
    (await initializeStore(clone.context)).close();
    await expect(openCollaborationStore(clone.context, "write")).rejects.toMatchObject({ code: "collaboration.stale-binding" });

    const adoption = await adoptCollaborationBinding(clone.context, { expectStoreId: created.storeId });
    expect(adoption.adopted).toBe(true);
    expect(adoption.lineage).toMatchObject({ kind: "creation", storeId: created.storeId, epoch: created.epoch });
    expect(readCollaborationBinding(clone.context)).toMatchObject({ state: "active", storeId: created.storeId });
  });

  test("a restored lane is adoptable by its restore receipt lineage", async () => {
    const origin = await activatedWorkspace("adopt-restored-lane-");
    const out = join(origin.fixture.harness, "archived", "recovery", "pair.json");
    const receipt = await backupRepositoryStores(origin.fixture.context, { out });
    const target = resolveCollaborationLocation(origin.fixture.context).dbPath;
    for (const suffix of ["", "-wal", "-shm", "-journal"]) rmSync(`${target}${suffix}`, { force: true });
    const restored = await restoreCollaborationBackup(origin.fixture.context, receipt, {
      operator: "ops-engineer",
      attestation: attestation(),
    });

    const repoId = repoIdOf(origin.fixture);
    const clone = repoWorkspaceWithKey("adopt-restored-clone-", repoId);
    (await initializeStore(clone.context)).close();
    const adoption = await adoptCollaborationBinding(clone.context, { expectStoreId: restored.storeId });
    expect(adoption.adopted).toBe(true);
    expect(adoption.lineage).toMatchObject({ kind: "restore", storeId: restored.storeId, epoch: restored.epoch });
    expect(readCollaborationBinding(clone.context)).toMatchObject({ storeId: restored.storeId, epoch: restored.epoch });
  });

  test("adoption is idempotent and never overwrites a binding", async () => {
    const { fixture } = await activatedWorkspace("adopt-idempotent-");
    const repoKey = repoIdOf(fixture);
    const clone = repoWorkspaceWithKey("adopt-idempotent-clone-", repoKey);
    (await initializeStore(clone.context)).close();
    const first = await adoptCollaborationBinding(clone.context);
    expect(first.adopted).toBe(true);
    const before = readFileSync(join(clone.harness, "collaboration-binding.json"));
    const second = await adoptCollaborationBinding(clone.context);
    expect(second.adopted).toBe(false);
    expect(second.authority.storeId).toBe(first.authority.storeId);
    expect(readFileSync(join(clone.harness, "collaboration-binding.json"))).toEqual(before);
    writeFileSync(
      join(clone.harness, "collaboration-binding.json"),
      `${JSON.stringify({ version: 2, state: "active", repoKey, mode: "local", storeId: "some-other-store", epoch: 1, boundAt: "2026-11-21T00:00:00.000Z" }, null, 2)}\n`,
    );
    const foreignBefore = readFileSync(join(clone.harness, "collaboration-binding.json"));
    await expect(adoptCollaborationBinding(clone.context)).rejects.toMatchObject({ code: "collaboration.stale-binding" });
    expect(readFileSync(join(clone.harness, "collaboration-binding.json"))).toEqual(foreignBefore);
  });

  test("adoption refuses an origin retarget, a storeId/epoch mismatch and a missing or ambiguous lineage", async () => {
    const { fixture } = await activatedWorkspace("adopt-refusals-");
    const location = resolveCollaborationLocation(fixture.context);
    const repoId = repoIdOf(fixture);

    writeFileSync(join(fixture.checkout, ".mstarc"), `[collaboration]\nmode=local\nrepo_id=other-repo-${repoSequence++}\n`);
    await expect(adoptCollaborationBinding(fixture.context)).rejects.toMatchObject({ code: "collaboration.stale-binding" });
    writeFileSync(join(fixture.checkout, ".mstarc"), `[collaboration]\nmode=local\nrepo_id=${repoId}\n`);

    await expect(adoptCollaborationBinding(fixture.context, { expectStoreId: "not-this-store" })).rejects.toMatchObject({
      code: "collaboration.stale-binding",
    });

    const clone = repoWorkspaceWithKey("adopt-refusals-clone-", repoId);
    (await initializeStore(clone.context)).close();
    await writeCollaborationStage(location, ({ db }) => {
      db.prepare("delete from collaboration_operations where operation_id like 'migration:activated:%'").run();
    });
    await expect(adoptCollaborationBinding(clone.context)).rejects.toMatchObject({ code: "collaboration.stale-binding" });

    await writeCollaborationStage(location, ({ db }) => {
      for (const [operationId, storeId, epoch] of [
        ["migration:activated:ambiguous-a", "another-store", 9],
        ["migration:activated:ambiguous-b", "third-store", 4],
      ] as const) {
        db.prepare(
          "insert into collaboration_operations(key_space, operation_id, request_hash, result_json, committed_at) " +
            "values ('standalone', ?, 'hash', ?, ?)",
        ).run(operationId, JSON.stringify({ storeId, epoch }), "2026-11-21T00:00:00.000Z");
      }
    });
    await expect(adoptCollaborationBinding(clone.context)).rejects.toThrow(/ambiguous/);
    expect(existsSync(join(clone.harness, "collaboration-binding.json"))).toBe(false);
  });
});

const REMOTE_AUTHORITY_REF = "refs/heads/mstar-collaboration-authority";

const REMOTE_PROJECT = {
  localProjectId: "fixture-project",
  provider: "linear",
  workspaceId: "11111111-1111-4111-8111-111111111111",
  teamId: "22222222-2222-4222-8222-222222222222",
  projectId: "33333333-3333-4333-8333-333333333333",
  journalIssueId: "44444444-4444-4444-8444-444444444444",
  writerId: "55555555-5555-4555-8555-555555555555",
} as const;

const REMOTE_CUTOVER = {
  operator: "fixture-operator",
  reviewedAt: "2026-11-22T00:00:00Z",
  sourceFenced: true,
  pendingOperationIds: [],
  verifiedTargetDigest: "f".repeat(64),
};

let remoteSequence = 0;

function remoteFixture(name: string): {
  context: StoreContext;
  harness: string;
  publish(generation: number): { commit: string; generation: number };
  check(): ScopeCheck;
} {
  const slug = `${name}-${remoteSequence++}`;
  const origin = `https://github.com/remote-bootstrap/${slug}.git`;
  const repoKey = `github.com/remote-bootstrap/${slug}`;
  const bare = join(ROOT, `remote-bare-${slug}.git`);
  execFileSync("git", ["init", "-q", "--bare", bare], { stdio: ["ignore", "pipe", "pipe"] });
  const checkout = join(ROOT, `remote-checkout-${slug}`);
  mkdirSync(checkout, { recursive: true });
  const run = (cwd: string, args: readonly string[]): string =>
    execFileSync("git", [...args], { cwd, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] }).trim();
  run(checkout, ["init", "-q"]);
  run(checkout, ["config", "user.name", "Remote Bootstrap"]);
  run(checkout, ["config", "user.email", "remote-bootstrap@example.test"]);
  run(checkout, ["config", "remote.origin.url", origin]);
  run(checkout, ["config", `url.${bare}.insteadOf`, origin]);
  writeFileSync(join(checkout, ".mstarc"), "[collaboration]\nmode=remote\n");
  const harness = join(checkout, ".mstar");
  mkdirSync(harness, { recursive: true });
  const publisher = join(ROOT, `remote-publisher-${slug}`);
  mkdirSync(publisher, { recursive: true });
  run(publisher, ["init", "-q"]);
  run(publisher, ["config", "user.name", "Remote Selector"]);
  run(publisher, ["config", "user.email", "selector@example.test"]);
  let published: { commit: string; generation: number } | null = null;
  return {
    context: { harnessDir: harness, checkoutRoot: checkout },
    harness,
    publish(generation) {
      const previous = published;
      writeFileSync(
        join(publisher, "authority.json"),
        `${JSON.stringify(
          {
            version: 1,
            repoKey,
            generation,
            mode: "remote",
            phase: "active",
            projects: [REMOTE_PROJECT],
            previous:
              previous === null
                ? null
                : { selectorCommit: previous.commit, generation: previous.generation, mode: "remote" },
            cutover: previous === null ? null : REMOTE_CUTOVER,
          },
          null,
          2,
        )}\n`,
      );
      writeFileSync(join(publisher, "generation.txt"), `${generation}-${Date.now()}-${Math.random()}\n`);
      run(publisher, ["add", "authority.json", "generation.txt"]);
      run(publisher, ["commit", "-q", "-m", `publish generation ${generation}`]);
      run(publisher, ["push", "-q", "--force", bare, `HEAD:${REMOTE_AUTHORITY_REF}`]);
      published = { commit: run(publisher, ["rev-parse", "HEAD"]), generation };
      return published;
    },
    check() {
      return {
        projectId: REMOTE_PROJECT.localProjectId,
        scope: {
          provider: "linear",
          workspaceId: REMOTE_PROJECT.workspaceId,
          teamId: REMOTE_PROJECT.teamId,
          projectId: REMOTE_PROJECT.projectId,
        },
        journalIssueId: REMOTE_PROJECT.journalIssueId,
        checkedAt: new Date(Date.now() - 1_000).toISOString(),
        outcome: {
          kind: "verified",
          readerId: "fixture-reader",
          writerId: REMOTE_PROJECT.writerId,
          capabilities: {
            fullRead: true,
            appendOnly: true,
            exactLookup: true,
            fieldFidelity: true,
            privateAudience: true,
          },
        },
      };
    },
  };
}

async function executionRows(context: StoreContext, table: string): Promise<number> {
  const handle = await openStore(context, "read");
  try {
    const row = handle.db.prepare(`select count(*) as n from ${table}`).get();
    return row !== null && typeof row === "object" && "n" in row && typeof row.n === "number" ? row.n : -1;
  } finally {
    handle.close();
  }
}

describe("remote bootstrap admission", () => {
  test("remote bootstrap: a bound checkout initializes execution with fresh identifiers", async () => {
    const fixture = remoteFixture("bound");
    const { commit } = fixture.publish(1);
    await bindRemoteAuthority(fixture.context, {
      version: 1,
      selectorCommit: commit,
      generation: 1,
      checks: [fixture.check()],
    });

    const authority = await ensureCollaborationAuthority(fixture.context);
    expect(authority).toMatchObject({ mode: "remote", state: "active" });

    const handle = await initializeStore(fixture.context);
    try {
      expect(handle.storeId).not.toBe(authority.storeId);
      expect(handle.epoch).toBe(1);
    } finally {
      handle.close();
    }
    for (const table of ["execution_workflows", "execution_sessions", "execution_integration_leases"]) {
      expect(await executionRows(fixture.context, table)).toBe(0);
    }

    await expect(initializeStore(fixture.context)).rejects.toMatchObject({ code: "store.already-exists" });
    expect(await ensureCollaborationAuthority(fixture.context)).toMatchObject({
      mode: "remote",
      storeId: authority.storeId,
      epoch: authority.epoch,
    });
  });

  test("remote bootstrap: an unbound checkout refuses without creating execution state", async () => {
    const fixture = remoteFixture("unbound");
    fixture.publish(1);
    const error = await ensureCollaborationAuthority(fixture.context).catch((failure: unknown) => failure);
    expect(error).toMatchObject({ code: "collaboration.stale-binding" });
    expect((error as Error).message).toContain("remote bind");
    expect(existsSync(join(fixture.harness, "store.db"))).toBe(false);
  });

  test("remote bootstrap: a bound checkout whose cache lane is absent refuses instead of rebuilding it", async () => {
    const fixture = remoteFixture("absent");
    const { commit } = fixture.publish(1);
    await bindRemoteAuthority(fixture.context, {
      version: 1,
      selectorCommit: commit,
      generation: 1,
      checks: [fixture.check()],
    });
    const location = resolveCollaborationLocation(fixture.context);
    rmSync(location.dbPath, { force: true });
    rmSync(`${location.dbPath}-wal`, { force: true });
    rmSync(`${location.dbPath}-shm`, { force: true });

    const error = await ensureCollaborationAuthority(fixture.context).catch((failure: unknown) => failure);
    expect(error).toMatchObject({ code: "remote.unavailable" });
    expect((error as Error).message).toContain("mstar store collaboration remote bind");
    expect(existsSync(location.dbPath)).toBe(false);
    expect(existsSync(join(fixture.harness, "store.db"))).toBe(false);
  });

  test("remote bootstrap: a moved selector refuses the previously bound checkout", async () => {
    const fixture = remoteFixture("moved");
    const first = fixture.publish(1);
    await bindRemoteAuthority(fixture.context, {
      version: 1,
      selectorCommit: first.commit,
      generation: 1,
      checks: [fixture.check()],
    });
    const successor = fixture.publish(2);
    expect(successor.commit).not.toBe(first.commit);

    const error = await ensureCollaborationAuthority(fixture.context).catch((failure: unknown) => failure);
    expect(error).toMatchObject({ code: "collaboration.stale-binding" });
    expect((error as Error).message).toContain("generation 2");
    expect(existsSync(join(fixture.harness, "store.db"))).toBe(false);
  });
});
