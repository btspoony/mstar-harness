/**
 * Store/collaboration (group B) navigation fixture matrix.
 * see docs/specs/architecture/agent-navigation.md
 *
 * Every GROUP_IDS entry is proved in both ok and refused outcomes through the
 * real CLI entry on a disposable fixture. Emitted next[] is grammar-checked and
 * executed by the shared group matrix runner; terminal outcomes must publish
 * details.navigation with no details.next.
 */
import { expect, test } from "bun:test";
import { execFileSync } from "node:child_process";
import { randomUUID } from "node:crypto";
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { getCommandDefinitions } from "@mstar-harness/commands";
import { MIGRATION_MANIFEST_VERSION, MIGRATION_VOCABULARY, type MigrationManifest } from "@mstar-harness/engine/application";
import { remoteEventHead, type RemoteEvent } from "@mstar-harness/engine/collaboration";
import {
  COLLABORATION_COLUMNS,
  COLLABORATION_CUTOVER_TABLES,
  initializeStore,
  openStore,
  resolveCollaborationLocation,
} from "@mstar-harness/engine/kernel";
import type { CommandEnvelope } from "../../../commands/src/types.js";
import { assertContinuationsOk, defineGroupMatrix } from "../../test/support/navigation-group-matrix.js";
import {
  cleanupFixture,
  envelope,
  fillHoles,
  fixtureStore,
  runCli,
  type CliResult,
  type Envelope,
  type Fixture,
} from "../../test/support/fixture-navigation.js";
import type { Fixture as MatrixFixture, Probe } from "../../test/support/fixture-matrix.js";

export const GROUP_IDS = [
  "issue-sync.pending",
  "issue-sync.apply",
  "issue-sync.ingest",
  "store.init",
  "store.upgrade",
  "store.migrate",
  "store.backup",
  "store.activate",
  "store.retire",
  "store.composite-abandon",
  "store.collaboration.plan",
  "store.collaboration.apply",
  "store.collaboration.activate",
  "store.collaboration.restore",
  "store.collaboration.adopt",
  "store.collaboration.bind",
  "store.collaboration.show",
  "store.collaboration.migrate-export",
  "store.collaboration.withdraw",
  "store.collaboration.remote.status",
  "store.collaboration.remote.bind",
  "store.collaboration.remote.observe",
  "store.collaboration.remote.adopt-issue",
  "store.collaboration.remote.migrate-admit",
  "store.collaboration.remote.migrate-dispatch",
  "store.collaboration.remote.migrate-receipt",
  "store.collaboration.remote.outbox-pending",
  "store.collaboration.remote.outbox-show",
  "store.collaboration.remote.outbox-dispatch",
  "store.collaboration.remote.outbox-receipt",
  "store.collaboration.remote.outbox-reconcile",
  "store.collaboration.remote.outbox-resolve",
  "store.collaboration.remote.outbox-abandon",
] as const;

const PACKAGE_VERSION = (JSON.parse(
  readFileSync(fileURLToPath(new URL("../../../../package.json", import.meta.url)), "utf8"),
) as { version: string }).version;
const NODE_FLOOR = (JSON.parse(
  readFileSync(fileURLToPath(new URL("../../../engine/package.json", import.meta.url)), "utf8"),
) as { engines?: { node?: string } }).engines?.node ?? ">=24.0.0";
const NODE_RUNTIME_VERSION = `${Number.parseInt(NODE_FLOOR.replace(/^>=\s*/, "").split(".")[0]!, 10) + 1}.0.0`;

const REMOTE_IDS = {
  workspaceId: "11111111-1111-4111-8111-111111111111",
  teamId: "22222222-2222-4222-8222-222222222222",
  providerProjectId: "33333333-3333-4333-8333-333333333333",
  journalIssueId: "44444444-4444-4444-8444-444444444444",
  writerId: "55555555-5555-4555-8555-555555555555",
  providerIssueId: "77777777-7777-4777-8777-777777777777",
} as const;

const REMOTE_PROJECT = {
  provider: "linear",
  workspaceId: REMOTE_IDS.workspaceId,
  teamId: REMOTE_IDS.teamId,
  projectId: REMOTE_IDS.providerProjectId,
  journalIssueId: REMOTE_IDS.journalIssueId,
  writerId: REMOTE_IDS.writerId,
} as const;

const ADOPTION_DOCUMENT = (at: string) => ({
  version: 1,
  kind: "new",
  capture: {
    kind: "bug",
    severity: "high",
    impact: "The adoption fixture needs a native issue.",
    acceptance: "The adoption intent reaches the outbox.",
    sourceIdentity: "review:nav-store-fixture",
    rootCauseKey: "nav.store.adoption",
    acceptanceKey: "nav.store.adoption.stored",
    occurrenceKey: "nav-store-adoption-occurrence",
    sourceKind: "review",
    location: "packages/cli/src/navigation-fixtures",
    observedBehavior: "The fixture adoption was not frozen.",
    evidence: ["fixture"],
    discoveredAt: at,
  },
});

/** see docs/specs/architecture/agent-navigation.md — HOME is the engine's collaboration-store root; isolate it for every CLI child. */
function withHome<T>(home: string, fn: () => T): T {
  const previous = process.env.HOME;
  process.env.HOME = home;
  try {
    return fn();
  } finally {
    if (previous === undefined) delete process.env.HOME;
    else process.env.HOME = previous;
  }
}

function git(cwd: string, args: readonly string[]): string {
  return execFileSync("git", [...args], {
    cwd,
    encoding: "utf8",
    stdio: ["ignore", "pipe", "pipe"],
    env: {
      ...process.env,
      GIT_CONFIG_NOSYSTEM: "1",
      GIT_CONFIG_GLOBAL: "/dev/null",
      GIT_TERMINAL_PROMPT: "0",
    },
  }).trim();
}

function safeSlug(prefix: string): string {
  return `${prefix.toLowerCase().replace(/[^a-z0-9._-]+/g, "-")}-${randomUUID().slice(0, 8)}`;
}

function writeJsonFile(target: string, value: unknown): string {
  mkdirSync(path.dirname(target), { recursive: true });
  writeFileSync(target, `${JSON.stringify(value, null, 2)}\n`);
  return target;
}

function removeCollaborationDatabases(dir: string): void {
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const target = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      removeCollaborationDatabases(target);
    } else if (entry.name === "collaboration.db" || entry.name.startsWith("collaboration.db-")) {
      rmSync(target, { force: true });
    }
  }
}

type NavigationFixture = Readonly<{
  root: string;
  harness: string;
  home: string;
  scratch: string;
  planFile: string;
  workflowId: string;
  run(args: readonly string[]): CliResult;
  cleanup(): void;
  /* see docs/specs/architecture/agent-navigation.md — The operands a recovery must name for this fixture's own store. */
  recoveryFacts(kind?: string): Record<string, string>;
}>;

function fillHolesFixture(fixture: NavigationFixture): Fixture {
  return {
    root: fixture.root,
    scratch: fixture.scratch,
    harness: fixture.harness,
    planFile: fixture.planFile,
    workflowId: fixture.workflowId,
  };
}

/**
 * see docs/specs/architecture/agent-navigation.md — The operands a recovery must name for THIS fixture. A local fixture whose
 * binding was deleted still has a live authority, and its id is readable from
 * the store it owns — so the adoption retry names the generation that exists
 * instead of a token.
 */
function localRecoveryFacts(fixture: Pick<NavigationFixture, "root" | "harness">): Record<string, string> {
  // see docs/specs/architecture/agent-navigation.md — A probe may delete the binding, so the generation is read from the binding
  // the fixture published at build time — the store it actually owns.
  let id: string | undefined;
  try {
    const binding = JSON.parse(readFileSync(path.join(fixture.harness, "collaboration-binding.json"), "utf8")) as { storeId?: unknown };
    if (typeof binding.storeId === "string" && binding.storeId !== "") id = binding.storeId;
  } catch { /* see docs/specs/architecture/agent-navigation.md — a fixture without a published binding names no generation */ }
  return {
    "<harness>": fixture.harness,
    "<path>": fixture.root,
    "<new-harness>": path.join(fixture.root, ".mstar-fresh"),
    ...(id === undefined ? {} : { "<store-id>": id }),
  };
}

function expectedReason(id: string): "external-action-required" | "caller-decides" {
  return id === "issue-sync.pending" ? "external-action-required" : "caller-decides";
}

let lastOutcome: (Envelope & { command?: string }) | undefined;
let lastProvenId: string | undefined;

function proveOutcome(
  fixture: NavigationFixture,
  id: string,
  args: readonly string[],
  status: "ok" | "refused",
  options: Readonly<{
    code?: string;
    evidence?: (output: Envelope & { command?: string }) => void;
    // see docs/specs/architecture/agent-navigation.md — The corrected operands this fixture can actually produce: a recovery names
    // the state it wants repaired, and only the probe knows the valid document,
    // store generation or destination for that state.
    slots?: Record<string, string> | ((argv: readonly string[]) => Record<string, string>);
  }> = {},
): Envelope {
  const result = fixture.run(args);
  const output = envelope(result.stdout) as Envelope & { command?: string };
  expect(output.status, result.stdout).toBe(status);
  if (status === "refused") {
    expect(output.code).not.toBe("usage");
    expect(output.code).not.toBe("command.invalid-input");
    if (options.code !== undefined) expect(output.code).toBe(options.code);
    expect(String(output.message ?? "").length).toBeGreaterThan(0);
  }
  expect(output.details ?? {}).not.toHaveProperty("next");

  if (output.next !== undefined) {
    expect(Array.isArray(output.next)).toBe(true);
    expect(output.next.length).toBeGreaterThan(0);
    // see docs/specs/architecture/agent-navigation.md — This group's probes build the store the emitted argv names (remote binding,
    // cutover manifest, SDD checkpoint), so the argv runs HERE on its own operands
    // and must reach `ok`; each nested continuation is resolved from the same facts.
    for (const argv of output.next) {
      expect(argv.length).toBeGreaterThan(0);
      for (const token of argv) {
        expect(typeof token).toBe("string");
        expect(token.length).toBeGreaterThan(0);
      }
      // see docs/specs/architecture/agent-navigation.md — Resolve this argv from the fixture's own facts, then run it; a nested
      // continuation is resolved the same way.
      const slots = options.slots;
      const chain = new Map<string, string>();
      const fill = (one: readonly string[]): string[] => fillHoles(one, fillHolesFixture(fixture),
        typeof slots === "function" ? slots(one) : slots, chain);
      // see docs/specs/architecture/agent-navigation.md — The RAW argv is what the shared runner sees, so it is what this probe
      // records as executed; `run` resolves it from these facts before executing.
      assertContinuationsOk(argv, (one) => envelope(fixture.run(fill(one)).stdout) as {
        status: string; code: string; message?: string; next?: string[][];
      });
    }
  } else {
    const navigation = output.details?.navigation as { reason?: unknown; detail?: unknown } | undefined;
    expect(navigation).toBeDefined();
    expect(navigation?.reason).toBe(expectedReason(id));
    expect(typeof navigation?.detail).toBe("string");
    expect(String(navigation?.detail ?? "").length).toBeGreaterThan(0);
  }
  options.evidence?.(output);
  lastOutcome = output;
  lastProvenId = id;
  return output;
}

function makeLocalFixture(prefix: string): NavigationFixture {
  const home = mkdtempSync(path.join(tmpdir(), `${prefix}home-`));
  const previous = process.env.HOME;
  process.env.HOME = home;
  let base: Fixture;
  try {
    base = fixtureStore(prefix);
  } finally {
    if (previous === undefined) delete process.env.HOME;
    else process.env.HOME = previous;
  }
  return {
    root: base.root,
    harness: base.harness,
    home,
    scratch: base.scratch,
    planFile: base.planFile,
    workflowId: base.workflowId,
    run: (args) => withHome(home, () => runCli(args, base.root)),
    // see docs/specs/architecture/agent-navigation.md — The id is captured while the binding exists, so a probe that deletes it
    // still names the live generation its recovery must adopt.
    recoveryFacts: (() => {
      const facts = localRecoveryFacts(base);
      return () => facts;
    })(),
    cleanup: () => {
      cleanupFixture(base);
      rmSync(home, { recursive: true, force: true });
    },
  };
}

function makeEmptyLocalFixture(prefix: string): NavigationFixture {
  const root = mkdtempSync(path.join(tmpdir(), `${prefix}-`));
  const home = mkdtempSync(path.join(tmpdir(), `${prefix}home-`));
  git(root, ["init", "-q", "-b", "main"]);
  writeFileSync(path.join(root, ".mstarc"), `[collaboration]\nmode=local\nrepo_id=${safeSlug(prefix)}\n`);
  const harness = path.join(root, ".mstar");
  mkdirSync(harness, { recursive: true });
  const planFile = path.join(harness, "plans", "plan.md");
  mkdirSync(path.dirname(planFile), { recursive: true });
  writeFileSync(planFile, "# fixture\n");
  return {
    root,
    harness,
    home,
    scratch: root,
    planFile,
    workflowId: "plan",
    run: (args) => withHome(home, () => runCli(args, root)),
    recoveryFacts: () => localRecoveryFacts({ root, harness }),
    cleanup: () => {
      rmSync(root, { recursive: true, force: true });
      rmSync(home, { recursive: true, force: true });
    },
  };
}

async function makeCombinedSourceFixture(prefix: string): Promise<NavigationFixture> {
  const fixture = makeEmptyLocalFixture(prefix);
  const context = { harnessDir: fixture.harness, checkoutRoot: fixture.root };
  (await initializeStore(context)).close();
  const opened = await openStore(context, "write");
  try {
    const db = opened.db;
    for (const table of COLLABORATION_CUTOVER_TABLES) {
      if (table === "projects") continue;
      const columns = COLLABORATION_COLUMNS[table]!.map((column) => `${column} text`).join(", ");
      db.exec(`create table ${table} (${columns})`);
    }
    db.exec(
      "create table catalog_project_identity_legacy (" +
        "id text primary key, title text not null, description text, relative_path text not null, " +
        "lifecycle text not null, revision integer not null, registered_at text not null, " +
        "updated_at text not null, source_hash text)",
    );
    db.exec(
      "create table if not exists project_roadmaps (" +
        COLLABORATION_COLUMNS.project_roadmaps!.map((column) => `${column} text`).join(", ") +
        ")",
    );
    db.exec(
      "create table if not exists store_operations (" +
        "operation_id text primary key, request_hash text not null, result_json text not null, committed_at text not null)",
    );
    db.exec(
      "create table collaboration_cutover (" +
        "id integer primary key check (id = 1), manifest_id text not null, manifest_digest text not null, " +
        "source_store_id text not null, source_epoch integer not null, source_schema_version integer not null, " +
        "source_revision integer not null, target_store_id text not null, target_epoch integer not null, " +
        "backup_path text not null, fenced_at text not null)",
    );
    db.exec(
      "insert into catalog_project_identity_legacy(id,title,description,relative_path,lifecycle,revision,registered_at,updated_at,source_hash) " +
        "values ('p-cutover','Cutover project',null,'p-cutover/roadmap.md','active',1,'2026-11-21T00:00:00.000Z','2026-11-21T00:00:00.000Z',null)",
    );
  } finally {
    opened.close();
  }
  return fixture;
}

function activationAttestation(extra: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    version: 1,
    attestedAt: "2026-10-04T00:00:00Z",
    operator: { actor: "fixture-operator", authorizationRef: "fixture-authorization" },
    consumers: [{
      entryId: "coordinator-cli",
      kind: "coordinator",
      entrypoint: "packages/cli/src/index.ts",
      runtime: "node",
      runtimeVersion: NODE_RUNTIME_VERSION,
      version: PACKAGE_VERSION,
      current: true,
      disposition: "reloaded",
    }],
    stoppedSessions: [],
    ...extra,
  };
}

type MigrationFixture = NavigationFixture & { manifestPath: string; attestationPath: string };

function makeLegacyMigrationFixture(prefix: string): MigrationFixture {
  const fixture = makeEmptyLocalFixture(prefix);
  writeJsonFile(path.join(fixture.harness, "projects", "_default", "residuals.json"), {
    entries: {
      "plan-legacy": [{
        id: "R1",
        title: "Legacy finding",
        severity: "high",
        impact: "it broke",
        acceptance: "fixed",
        source: "qc1.md",
        scope: "plan-scope",
        decision: "defer",
        owner: "pm",
        target: "next-iteration",
        tracking: "issue",
        source_plan: "plan-legacy",
        registered_at: "2026-09-01",
      }],
    },
  });
  return {
    ...fixture,
    manifestPath: path.join(fixture.root, "migration.json"),
    attestationPath: path.join(fixture.root, "attestation.json"),
  };
}

function writeMigrationManifest(fixture: MigrationFixture): void {
  const relativePath = "_default/residuals.json";
  const register = JSON.parse(
    readFileSync(path.join(fixture.harness, "projects", relativePath), "utf8"),
  ) as { entries?: Record<string, Array<Record<string, unknown>>> };
  const entry = register.entries?.["plan-legacy"]?.[0] ?? {};
  const legacyJson = JSON.stringify(entry);
  const manifest: MigrationManifest = {
    version: MIGRATION_MANIFEST_VERSION,
    controlRoot: fixture.harness,
    sources: [{
      project: "_default",
      relativePath,
      sha256: "synthetic-source-input",
      bytes: Buffer.byteLength(legacyJson, "utf8"),
      entryCount: 1,
      openCount: 1,
      closedCount: 0,
    }],
    sourceSetDigest: "synthetic-source-set-input",
    mappings: [{
      source: { registerPath: relativePath, project: "_default", bucket: "plan-legacy", entryId: "R1" },
      classification: "issue",
      rationale: null,
      disposition: "open",
      severity: "high",
      kind: MIGRATION_VOCABULARY.kind,
      proposedIssueId: "I-000001",
      legacy: {
        lifecycle: null,
        decision: typeof entry.decision === "string" ? entry.decision : null,
        severity: typeof entry.severity === "string" ? entry.severity : null,
        closedAt: null,
      },
      legacyJson,
    }],
    unresolved: [],
    vocabulary: MIGRATION_VOCABULARY,
    retirement: { registers: [{ project: "_default", relativePath, sha256: "synthetic-source-input" }] },
    blocksApply: false,
  };
  writeJsonFile(fixture.manifestPath, manifest);
}

function applyMigration(fixture: MigrationFixture): void {
  writeMigrationManifest(fixture);
  const applied = fixture.run(["store", "migrate", "--apply", "--manifest", fixture.manifestPath, "--harness", fixture.harness]);
  const output = envelope(applied.stdout);
  if (output.status !== "ok") throw new Error(`fixture migration apply refused: ${JSON.stringify(output)}`);
}

function activatedMigrationFixture(fixture: MigrationFixture): void {
  applyMigration(fixture);
  writeJsonFile(fixture.attestationPath, activationAttestation());
  const activated = fixture.run([
    "store", "activate",
    "--manifest", fixture.manifestPath,
    "--operator", "fixture-operator",
    "--attestation", fixture.attestationPath,
    "--harness", fixture.harness,
  ]);
  const output = envelope(activated.stdout);
  if (output.status !== "ok") throw new Error(`fixture store activation refused: ${JSON.stringify(output)}`);
}

type ExportFixture = NavigationFixture & { outPath: string };

function makeExportFixture(prefix: string): ExportFixture {
  const fixture = makeEmptyLocalFixture(prefix);
  const initialized = fixture.run(["store", "init", "--harness", fixture.harness]);
  if (envelope(initialized.stdout).status !== "ok") throw new Error(`fixture store init refused: ${initialized.stdout}`);
  const added = fixture.run([
    "issue", "add",
    "--payload", JSON.stringify({
      title: "Migrated issue",
      kind: "bug",
      severity: "high",
      impact: "impact",
      acceptance: "acceptance",
      sourceIdentity: "review:nav-export",
      rootCauseKey: "nav.export",
      acceptanceKey: "nav.export.stored",
      occurrenceKey: "nav-export-occurrence",
      sourceKind: "review",
      location: "packages/cli/src/navigation-fixtures",
      observedBehavior: "The issue was captured.",
      evidence: ["fixture"],
      discoveredAt: "2026-12-01T00:00:00Z",
    }),
    "--actor", "project-manager",
    "--operation-id", "op-issue",
    "--harness", fixture.harness,
  ]);
  if (envelope(added.stdout).status !== "ok") throw new Error(`fixture issue add refused: ${added.stdout}`);
  return { ...fixture, outPath: path.join(fixture.root, "export-manifest.json") };
}

function exportManifest(fixture: ExportFixture): string {
  const exported = fixture.run([
    "store", "collaboration", "migrate-export",
    "--harness", fixture.harness,
    "--migration-id", randomUUID(),
    "--out", fixture.outPath,
  ]);
  const output = envelope(exported.stdout);
  if (output.status !== "ok") throw new Error(`fixture migrate-export refused: ${JSON.stringify(output)}`);
  return fixture.outPath;
}

function makeWithdrawFixture(prefix: string) {
  const root = mkdtempSync(path.join(tmpdir(), `${prefix}-`));
  const home = mkdtempSync(path.join(tmpdir(), `${prefix}home-`));
  const slug = safeSlug(prefix);
  const repoKey = `github.com/acme/${slug}`;
  const origin = `https://${repoKey}.git`;
  const bare = path.join(root, "origin.git");
  const publisher = path.join(root, "publisher");
  const repo = path.join(root, "repo");
  mkdirSync(bare, { recursive: true });
  git(root, ["init", "-q", "--bare", bare]);
  mkdirSync(publisher, { recursive: true });
  git(publisher, ["init", "-q", "-b", "main"]);
  git(publisher, ["config", "user.name", "Selector Test"]);
  git(publisher, ["config", "user.email", "selector@example.test"]);
  writeJsonFile(path.join(publisher, "authority.json"), {
    version: 2, repoKey, generation: 3, mode: "local", phase: "active",
    binding: null, previous: null, cutover: null,
  });
  git(publisher, ["add", "authority.json"]);
  git(publisher, ["commit", "-q", "-m", "publish selector"]);
  git(publisher, ["push", "-q", "--force", bare, "HEAD:refs/heads/mstar-collaboration-authority"]);
  mkdirSync(repo, { recursive: true });
  git(repo, ["init", "-q", "-b", "main"]);
  git(repo, ["config", "user.name", "Withdraw Fixture"]);
  git(repo, ["config", "user.email", "withdraw@example.test"]);
  git(repo, ["config", "remote.origin.url", origin]);
  git(repo, ["config", `url.${bare}.insteadOf`, origin]);
  writeFileSync(path.join(repo, ".mstarc"), "[collaboration]\nmode=local\n");
  const harness = path.join(repo, ".mstar");
  mkdirSync(harness, { recursive: true });
  withHome(home, () => resolveCollaborationLocation({ harnessDir: harness, checkoutRoot: repo }));
  const run = (args: readonly string[]): CliResult => withHome(home, () => runCli(args, repo));
  return {
    root, harness, home, scratch: repo, planFile: path.join(harness, "plan.md"), workflowId: "plan",
    bare, run,
    cleanup: () => {
      rmSync(root, { recursive: true, force: true });
      rmSync(home, { recursive: true, force: true });
    },
  };
}

function makeIssueSyncFixture(prefix: string, options: { bound?: boolean } = {}): NavigationFixture {
  const fixture = makeEmptyLocalFixture(prefix);
  const slug = safeSlug(prefix);
  git(fixture.root, ["config", "user.name", "Ada Lovelace"]);
  git(fixture.root, ["config", "user.email", "ada@example.com"]);
  git(fixture.root, ["remote", "add", "origin", `https://github.com/acme/${slug}.git`]);
  writeFileSync(
    path.join(fixture.root, ".mstarc"),
    `[linear]\nenabled=true\nmode=mirror\nworkspace=acme\nteam=ENG\n[collaboration]\nmode=mirror\nrepo_id=${slug}\n`,
  );
  const initialized = fixture.run(["store", "init", "--harness", fixture.harness]);
  if (envelope(initialized.stdout).status !== "ok") throw new Error(`fixture mirror init refused: ${initialized.stdout}`);
  if (options.bound !== false) {
    const bound = fixture.run([
      "store", "collaboration", "bind", "--provider", "linear",
      "--remote-project", "Remote", "--operation", "op-bind", "--harness", fixture.harness,
    ]);
    if (envelope(bound.stdout).status !== "ok") throw new Error(`fixture repository bind refused: ${bound.stdout}`);
  }
  writeFileSync(path.join(fixture.root, "empty.json"), "[]\n");
  return fixture;
}

/**
 * see docs/specs/architecture/agent-navigation.md — The document a recovery's `--input` must carry, read from the verb the
 * recovery itself publishes: `observe` takes an observation, `adopt-issue` an
 * adoption, the outbox receipt verbs a receipt, and everything else a bind.
 */
function recoveryDocumentKind(argv: readonly string[]): "bind" | "observe" | "adopt" | "receipt" {
  if (argv.includes("observe")) return "observe";
  if (argv.includes("adopt-issue")) return "adopt";
  if (argv.includes("outbox-receipt") || argv.includes("outbox-reconcile")) return "receipt";
  return "bind";
}

type RemoteFixture = NavigationFixture & {
  repo: string;
  bare: string;
  commit: string;
  generation: number;
  scope: Record<string, string>;
  check: Record<string, unknown>;
  remote(args: readonly string[]): CliResult;
  writeJson(name: string, value: unknown): string;
  /* see docs/specs/architecture/agent-navigation.md — The operands a recovery for THIS fixture must name to be lawful. */
  recoveryFacts(
    kind?: "bind" | "observe" | "adopt" | "receipt",
    context?: Readonly<{ permit?: SendPermit; operation?: string }>,
  ): Record<string, string>;
  bindSetup(): void;
  observeSetup(expectRevision?: number): Envelope;
};

function makeRemoteFixture(prefix: string, options: { publish?: boolean } = {}): RemoteFixture {
  const root = mkdtempSync(path.join(tmpdir(), `${prefix}-`));
  const home = mkdtempSync(path.join(tmpdir(), `${prefix}home-`));
  const slug = safeSlug(prefix);
  const repoKey = `github.com/remote-nav/${slug}`;
  const origin = `https://${repoKey}.git`;
  const bare = path.join(root, "origin.git");
  const publisher = path.join(root, "publisher");
  const repo = path.join(root, "repo");
  mkdirSync(bare, { recursive: true });
  git(root, ["init", "-q", "--bare", bare]);
  mkdirSync(repo, { recursive: true });
  git(repo, ["init", "-q", "-b", "main"]);
  git(repo, ["config", "user.name", "Remote Fixture"]);
  git(repo, ["config", "user.email", "remote@example.test"]);
  git(repo, ["config", "remote.origin.url", origin]);
  git(repo, ["config", `url.${bare}.insteadOf`, origin]);
  writeFileSync(path.join(repo, ".mstarc"), "[collaboration]\nmode=remote\n");
  const harness = path.join(repo, ".mstar");
  mkdirSync(harness, { recursive: true });
  const generation = 3;
  mkdirSync(publisher, { recursive: true });
  git(publisher, ["init", "-q", "-b", "main"]);
  git(publisher, ["config", "user.name", "Selector"]);
  git(publisher, ["config", "user.email", "selector@example.test"]);
  writeJsonFile(path.join(publisher, "authority.json"), {
    version: 2, repoKey, generation, mode: "remote", phase: "active",
    binding: REMOTE_PROJECT, previous: null, cutover: null,
  });
  git(publisher, ["add", "authority.json"]);
  git(publisher, ["commit", "-q", "-m", "selector"]);
  if (options.publish !== false) {
    git(publisher, ["push", "-q", "--force", bare, "HEAD:refs/heads/mstar-collaboration-authority"]);
  }
  const commit = git(publisher, ["rev-parse", "HEAD"]);
  const scope = {
    provider: "linear",
    workspaceId: REMOTE_IDS.workspaceId,
    teamId: REMOTE_IDS.teamId,
    projectId: REMOTE_IDS.providerProjectId,
  };
  const check = {
    scope,
    journalIssueId: REMOTE_IDS.journalIssueId,
    checkedAt: new Date(Date.now() - 1_000).toISOString(),
    outcome: {
      kind: "verified",
      readerId: "reader-one",
      writerId: REMOTE_IDS.writerId,
      capabilities: { fullRead: true, appendOnly: true, exactLookup: true, fieldFidelity: true, privateAudience: true },
    },
  };
  let sequence = 0;
  const run = (args: readonly string[]): CliResult => withHome(home, () => runCli(args, repo));
  const writeJson = (name: string, value: unknown): string =>
    writeJsonFile(path.join(root, `${String(sequence++)}-${name}.json`), value);
  const snapshot = () => ({
    asOf: new Date(Date.now() - 5_000).toISOString(),
    coverage: { kind: "complete" },
    project: {
      head: ["1".repeat(64)],
      binding: scope,
      milestones: [],
    },
    issues: [{
      identity: { ...scope, issueId: REMOTE_IDS.providerIssueId },
      nativeTitle: "Unmarked native issue",
      nativeStatus: "Todo",
      providerUpdatedAt: new Date(Date.now() - 5_000).toISOString(),
      mstar: null,
    }],
  });
  let observationRevision = 0;
  const fixture: RemoteFixture = {
    root, harness, home, scratch: repo, planFile: path.join(harness, "plan.md"), workflowId: "plan",
    repo, bare, commit, generation, scope, check, run, writeJson,
    remote: (args) => {
      const result = run(["store", "collaboration", "remote", ...args]);
      if (args[0] === "observe") {
        const output = envelope(result.stdout);
        if (output.status === "ok" && typeof output.data?.revision === "number") observationRevision = output.data.revision;
      }
      return result;
    },
    // see docs/specs/architecture/agent-navigation.md — A recovery's `--input` names the document THAT repair consumes, so the probe
    // states which one it is; each is built from this fixture's own real facts.
    recoveryFacts: (kind = "bind", context = {}) => {
      const binding = (() => {
        try {
          return JSON.parse(readFileSync(path.join(harness, "collaboration-binding.json"), "utf8")) as { storeId?: unknown };
        } catch { return {} as { storeId?: unknown }; }
      })();
      // see docs/specs/architecture/agent-navigation.md — A refresh is a NEW observation: the stale one is what the refusal reported,
      // so re-submitting its unchanged `checkedAt` could never clear it.
      const freshCheck = { ...check, checkedAt: new Date().toISOString() };
      const document = ((): unknown => {
        if (kind === "bind") return { version: 1, selectorCommit: commit, generation, checks: [freshCheck] };
        if (kind === "observe") {
          const live = envelope(fixture.remote(["status", "--harness", harness]).stdout);
          const project = live.data?.project;
          const revision = typeof project === "object" && project !== null && "revision" in project
            ? project.revision
            : undefined;
          return {
            version: 1,
            selectorCommit: commit,
            generation,
            check: freshCheck,
            expectRevision: typeof revision === "number" ? revision : observationRevision,
            snapshot: snapshot(),
          };
        }
        if (kind === "adopt") return ADOPTION_DOCUMENT(new Date(Date.now() - 10_000).toISOString());
        // see docs/specs/architecture/agent-navigation.md — A receipt settles the intent the refusal is about; it never dispatches a
        // new one, so the probe's own permit (or a recorded intent) is used.
        const permit = context.permit ?? (context.operation === undefined ? undefined : dispatchIntent(fixture, context.operation));
        if (permit === undefined) return { version: 1 };
        return receiptDocument(fixture, permit, { kind: "unconfirmed", reason: "no-response" });
      })();
      return {
        "<input>": writeJson(`recovery-${kind}`, document),
        "<harness>": harness,
        "<store-id>": typeof binding.storeId === "string" ? binding.storeId : "",
        "<provider-issue-id>": REMOTE_IDS.providerIssueId,
        "<operation-id>": context.operation ?? randomUUID(),
      };
    },
    bindSetup: () => {
      const input = writeJson("bind", { version: 1, selectorCommit: commit, generation, checks: [check] });
      const output = envelope(fixture.remote(["bind", "--harness", harness, "--input", input]).stdout);
      if (output.status !== "ok") throw new Error(`fixture remote bind refused: ${JSON.stringify(output)}`);
    },
    observeSetup: (expectRevision = 0) => {
      const input = writeJson("observe", {
        version: 1, selectorCommit: commit, generation, check, expectRevision, snapshot: snapshot(),
      });
      const output = envelope(fixture.remote(["observe", "--harness", harness, "--input", input]).stdout);
      if (output.status !== "ok") throw new Error(`fixture remote observe refused: ${JSON.stringify(output)}`);
      return output;
    },
    cleanup: () => {
      rmSync(root, { recursive: true, force: true });
      rmSync(home, { recursive: true, force: true });
    },
  };
  return fixture;
}

function boundObservedRemote(prefix: string): RemoteFixture {
  const fixture = makeRemoteFixture(prefix);
  fixture.bindSetup();
  fixture.observeSetup(0);
  return fixture;
}

type SendPermit = Readonly<{
  operationId: string;
  attemptId: string;
  requestHash: string;
  binding: Readonly<Record<string, any>>;
  frozenRequest: Readonly<{ event: RemoteEvent; target: string | null; expectedHeads: readonly string[] }>;
}>;

function adoptEnqueue(fixture: RemoteFixture, operation: string): Envelope {
  const input = fixture.writeJson("adopt", ADOPTION_DOCUMENT(new Date(Date.now() - 10_000).toISOString()));
  return envelope(fixture.remote([
    "adopt-issue",
    "--issue", REMOTE_IDS.providerIssueId,
    "--operation", operation,
    "--input", input,
    "--harness", fixture.harness,
  ]).stdout);
}

function dispatchIntent(fixture: RemoteFixture, operation: string): SendPermit {
  const output = envelope(fixture.remote(["outbox-dispatch", "--harness", fixture.harness, "--operation", operation]).stdout);
  if (output.status !== "ok") throw new Error(`fixture outbox-dispatch refused: ${JSON.stringify(output)}`);
  const data = output.data as { kind?: string; permit?: SendPermit };
  if (data.kind !== "permit" || data.permit === undefined) throw new Error(`fixture dispatch issued no permit: ${JSON.stringify(output)}`);
  return data.permit;
}

function receiptDocument(
  _fixture: RemoteFixture,
  permit: SendPermit,
  outcome: Record<string, unknown>,
  overrides: Record<string, unknown> = {},
): Record<string, unknown> {
  return {
    version: 1,
    selectorCommit: permit.binding.selectorCommit,
    generation: permit.binding.generation,
    operationId: permit.operationId,
    attemptId: permit.attemptId,
    requestHash: permit.requestHash,
    observedAt: new Date().toISOString(),
    outcome,
    ...overrides,
  };
}

function enqueueAndDispatch(fixture: RemoteFixture, operation: string): SendPermit {
  const adopted = adoptEnqueue(fixture, operation);
  if (adopted.status !== "ok") throw new Error(`fixture adopt-issue refused: ${JSON.stringify(adopted)}`);
  return dispatchIntent(fixture, operation);
}

// see docs/specs/architecture/agent-navigation.md — Track B command proofs

type CommandProof = Readonly<{ id: string; ok: () => void | Promise<void>; refused: () => void | Promise<void> }>;

const PROOFS: readonly CommandProof[] = [
  {
    id: "issue-sync.pending",
    ok: () => {
      const fixture = makeIssueSyncFixture("nav-issue-pending-ok-");
      try {
        proveOutcome(fixture, "issue-sync.pending", [
          "issue-sync", "pending", "--harness", fixture.harness,
        ], "ok", {
          evidence: (out) => {
            expect(typeof out.data.runId).toBe("string");
            expect(Array.isArray(out.data.items)).toBe(true);
          },
        });
      } finally {
        fixture.cleanup();
      }
    },
    refused: () => {
      const fixture = makeIssueSyncFixture("nav-issue-pending-ref-", { bound: false });
      try {
        proveOutcome(fixture, "issue-sync.pending", [
          "issue-sync", "pending", "--harness", fixture.harness,
        ], "refused", { code: "linear.binding-absent" });
      } finally {
        fixture.cleanup();
      }
    },
  },
  {
    id: "issue-sync.apply",
    ok: () => {
      const fixture = makeIssueSyncFixture("nav-issue-apply-ok-");
      try {
        const planned = proveOutcome(fixture, "issue-sync.pending", [
          "issue-sync", "pending", "--harness", fixture.harness,
        ], "ok");
        const runId = String(planned.data.runId);
        proveOutcome(fixture, "issue-sync.apply", [
          "issue-sync", "apply",
          "--results", path.join(fixture.root, "empty.json"),
          "--run", runId, "--harness", fixture.harness,
        ], "ok", { evidence: (out) => expect(out.data.counts).toBeDefined() });
      } finally {
        fixture.cleanup();
      }
    },
    refused: () => {
      const fixture = makeIssueSyncFixture("nav-issue-apply-ref-", { bound: false });
      try {
        proveOutcome(fixture, "issue-sync.apply", [
          "issue-sync", "apply",
          "--results", path.join(fixture.root, "empty.json"), "--harness", fixture.harness,
        ], "refused", { code: "linear.binding-absent" });
      } finally {
        fixture.cleanup();
      }
    },
  },
  {
    id: "issue-sync.ingest",
    ok: () => {
      const fixture = makeIssueSyncFixture("nav-issue-ingest-ok-");
      try {
        proveOutcome(fixture, "issue-sync.ingest", [
          "issue-sync", "ingest",
          "--records", path.join(fixture.root, "empty.json"), "--harness", fixture.harness,
        ], "ok", { evidence: (out) => expect(out.data.counts).toBeDefined() });
      } finally {
        fixture.cleanup();
      }
    },
    refused: () => {
      const fixture = makeIssueSyncFixture("nav-issue-ingest-ref-", { bound: false });
      try {
        proveOutcome(fixture, "issue-sync.ingest", [
          "issue-sync", "ingest",
          "--records", path.join(fixture.root, "empty.json"), "--harness", fixture.harness,
        ], "refused", { code: "linear.binding-absent" });
      } finally {
        fixture.cleanup();
      }
    },
  },
  {
    id: "store.init",
    ok: () => {
      const fixture = makeEmptyLocalFixture("nav-store-init-ok-");
      try {
        proveOutcome(fixture, "store.init", ["store", "init", "--harness", fixture.harness], "ok", {
          evidence: (out) => expect(out.data.authorityState).toBe("active"),
        });
      } finally {
        fixture.cleanup();
      }
    },
    refused: () => {
      const fixture = makeLocalFixture("nav-store-init-ref-");
      try {
        proveOutcome(fixture, "store.init", ["store", "init", "--harness", fixture.harness], "refused", {
          code: "store.already-exists",
        });
      } finally {
        fixture.cleanup();
      }
    },
  },
  {
    id: "store.upgrade",
    ok: () => {
      const fixture = makeLocalFixture("nav-store-upgrade-ok-");
      try {
        proveOutcome(fixture, "store.upgrade", [
          "store", "upgrade", "--operator", "fixture-operator", "--harness", fixture.harness,
        ], "ok", { evidence: (out) => expect(out.data.authorityState).toBe("active") });
      } finally {
        fixture.cleanup();
      }
    },
    refused: () => {
      const fixture = makeLocalFixture("nav-store-upgrade-ref-");
      try {
        rmSync(path.join(fixture.harness, "collaboration-binding.json"), { force: true });
        proveOutcome(fixture, "store.upgrade", [
          "store", "upgrade", "--operator", "fixture-operator", "--harness", fixture.harness,
        ], "refused", { slots: fixture.recoveryFacts(), code: "collaboration.stale-binding" });
      } finally {
        fixture.cleanup();
      }
    },
  },
  {
    id: "store.migrate",
    ok: () => {
      const fixture = makeLegacyMigrationFixture("nav-store-migrate-ok-");
      try {
        writeMigrationManifest(fixture);
        proveOutcome(fixture, "store.migrate", [
          "store", "migrate", "--apply", "--manifest", fixture.manifestPath, "--harness", fixture.harness,
        ], "ok", { evidence: (out) => expect(out.data.phase).toBe("applied") });
      } finally {
        fixture.cleanup();
      }
    },
    refused: () => {
      const fixture = makeLocalFixture("nav-store-migrate-ref-");
      try {
        proveOutcome(fixture, "store.migrate", ["store", "migrate", "--harness", fixture.harness], "refused", {
          code: "store.migration-retired",
        });
      } finally {
        fixture.cleanup();
      }
    },
  },
  {
    id: "store.backup",
    ok: () => {
      const fixture = makeLocalFixture("nav-store-backup-ok-");
      try {
        const out = path.join(fixture.root, "backup.json");
        proveOutcome(fixture, "store.backup", [
          "store", "backup", "--out", out, "--harness", fixture.harness,
        ], "ok", { evidence: (output) => expect(output.data.manifestPath).toBe(out) });
      } finally {
        fixture.cleanup();
      }
    },
    refused: () => {
      const fixture = makeLocalFixture("nav-store-backup-ref-");
      try {
        const out = path.join(fixture.root, "backup.json");
        expect(fixture.run(["store", "backup", "--out", out, "--harness", fixture.harness]).status).toBe(0);
        proveOutcome(fixture, "store.backup", [
          "store", "backup", "--out", out, "--harness", fixture.harness,
        ], "refused", { code: "collaboration.backup-incomplete" });
      } finally {
        fixture.cleanup();
      }
    },
  },
  {
    id: "store.activate",
    ok: () => {
      const fixture = makeLegacyMigrationFixture("nav-store-activate-ok-");
      try {
        applyMigration(fixture);
        writeJsonFile(fixture.attestationPath, activationAttestation());
        proveOutcome(fixture, "store.activate", [
          "store", "activate",
          "--manifest", fixture.manifestPath,
          "--operator", "fixture-operator",
          "--attestation", fixture.attestationPath,
          "--harness", fixture.harness,
        ], "ok", { evidence: (out) => expect(out.data.phase).toBe("activated") });
      } finally {
        fixture.cleanup();
      }
    },
    refused: () => {
      const fixture = makeLegacyMigrationFixture("nav-store-activate-ref-");
      try {
        writeMigrationManifest(fixture);
        writeJsonFile(fixture.attestationPath, activationAttestation());
        proveOutcome(fixture, "store.activate", [
          "store", "activate",
          "--manifest", fixture.manifestPath,
          "--operator", "fixture-operator",
          "--attestation", fixture.attestationPath,
          "--harness", fixture.harness,
        ], "refused", { code: "collaboration.not-initialized" });
      } finally {
        fixture.cleanup();
      }
    },
  },
  {
    id: "store.retire",
    ok: () => {
      const fixture = makeLegacyMigrationFixture("nav-store-retire-ok-");
      try {
        activatedMigrationFixture(fixture);
        const out = path.join(fixture.root, "retire.json");
        proveOutcome(fixture, "store.retire", [
          "store", "retire", "--manifest", fixture.manifestPath, "--out", out, "--harness", fixture.harness,
        ], "ok", {
          evidence: (output) => {
            expect(output.data.out).toBe(out);
            expect(existsSync(out)).toBe(true);
          },
        });
      } finally {
        fixture.cleanup();
      }
    },
    refused: () => {
      const fixture = makeLegacyMigrationFixture("nav-store-retire-ref-");
      try {
        writeMigrationManifest(fixture);
        proveOutcome(fixture, "store.retire", [
          "store", "retire", "--manifest", fixture.manifestPath, "--out", path.join(fixture.root, "retire.json"),
          "--harness", fixture.harness,
        ], "refused", { code: "collaboration.not-initialized" });
      } finally {
        fixture.cleanup();
      }
    },
  },
  {
    id: "store.composite-abandon",
    ok: async () => {
      const fixture = makeLocalFixture("nav-store-composite-ok-");
      try {
        const context = { harnessDir: fixture.harness, checkoutRoot: fixture.root };
        const opened = await openStore(context, "write");
        try {
          const now = new Date().toISOString();
          const meta = opened.db.prepare("select store_id, authority_epoch from store_meta where id = 1").get() as {
            store_id: string;
            authority_epoch: number;
          };
          opened.db.prepare(
            "insert into execution_collaboration_intents(execution_store_id, execution_epoch, operation_id, kind, request_hash, " +
              "workflow_id, plan_id, actor, expected_token, reserved_revision, target_json, frozen_payload, phase, created_at, updated_at) " +
              "values (?, ?, 'op-prepared', 'residual-add', 'fixture-hash', 'wf-nav', 'plan-nav', 'fixture', 'fixture-token', 1, ?, '{}', 'prepared', ?, ?)",
          ).run(meta.store_id, meta.authority_epoch, JSON.stringify({
            repoKey: "github.com/fixture/nav", mode: "local", storeId: meta.store_id, epoch: meta.authority_epoch,
          }), now, now);
        } finally {
          opened.close();
        }
        proveOutcome(fixture, "store.composite-abandon", [
          "store", "composite-abandon",
          "--operation", "op-prepared",
          "--operator", "fixture-operator",
          "--reason", "fixture release",
          "--harness", fixture.harness,
        ], "ok", { evidence: (out) => expect(out.data.phase).toBe("declined") });
      } finally {
        fixture.cleanup();
      }
    },
    refused: () => {
      const fixture = makeLocalFixture("nav-store-composite-ref-");
      try {
        proveOutcome(fixture, "store.composite-abandon", [
          "store", "composite-abandon",
          "--operation", randomUUID(),
          "--operator", "fixture-operator",
          "--reason", "fixture release",
          "--harness", fixture.harness,
        ], "refused", { code: "execution.composite-not-found" });
      } finally {
        fixture.cleanup();
      }
    },
  },
  {
    id: "store.collaboration.plan",
    ok: async () => {
      const fixture = await makeCombinedSourceFixture("nav-collab-plan-ok-");
      try {
        const manifest = path.join(fixture.root, "cutover.json");
        proveOutcome(fixture, "store.collaboration.plan", [
          "store", "collaboration", "plan", "--harness", fixture.harness, "--out", manifest,
        ], "ok", { evidence: (out) => expect(out.data.manifestFile).toBe(manifest) });
      } finally {
        fixture.cleanup();
      }
    },
    refused: () => {
      const fixture = makeLocalFixture("nav-collab-plan-ref-");
      try {
        proveOutcome(fixture, "store.collaboration.plan", [
          "store", "collaboration", "plan", "--harness", fixture.harness,
        ], "refused", { slots: fixture.recoveryFacts(), code: "collaboration.cutover-required" });
      } finally {
        fixture.cleanup();
      }
    },
  },
  {
    id: "store.collaboration.apply",
    ok: async () => {
      const fixture = await makeCombinedSourceFixture("nav-collab-apply-ok-");
      try {
        const manifest = path.join(fixture.root, "cutover.json");
        const planned = fixture.run([
          "store", "collaboration", "plan", "--harness", fixture.harness, "--out", manifest,
        ]);
        expect(envelope(planned.stdout).status).toBe("ok");
        proveOutcome(fixture, "store.collaboration.apply", [
          "store", "collaboration", "apply", "--harness", fixture.harness, "--manifest", manifest,
        ], "ok", { evidence: (out) => expect(out.data.phase).toBe("verified") });
      } finally {
        fixture.cleanup();
      }
    },
    refused: async () => {
      const fixture = await makeCombinedSourceFixture("nav-collab-apply-ref-");
      try {
        const manifest = path.join(fixture.root, "cutover.json");
        const planned = fixture.run([
          "store", "collaboration", "plan", "--harness", fixture.harness, "--out", manifest,
        ]);
        expect(envelope(planned.stdout).status).toBe("ok");
        const document = JSON.parse(readFileSync(manifest, "utf8")) as Record<string, any>;
        document.manifestId = "0".repeat(32);
        writeJsonFile(manifest, document);
        proveOutcome(fixture, "store.collaboration.apply", [
          "store", "collaboration", "apply", "--harness", fixture.harness, "--manifest", manifest,
        ], "refused", { slots: fixture.recoveryFacts() });
      } finally {
        fixture.cleanup();
      }
    },
  },
  {
    id: "store.collaboration.activate",
    ok: async () => {
      const fixture = await makeCombinedSourceFixture("nav-collab-activate-ok-");
      try {
        const manifest = path.join(fixture.root, "cutover.json");
        const planned = fixture.run([
          "store", "collaboration", "plan", "--harness", fixture.harness, "--out", manifest,
        ]);
        expect(envelope(planned.stdout).status).toBe("ok");
        const applied = fixture.run([
          "store", "collaboration", "apply", "--harness", fixture.harness, "--manifest", manifest,
        ]);
        expect(envelope(applied.stdout).status).toBe("ok");
        const document = JSON.parse(readFileSync(manifest, "utf8")) as Record<string, any>;
        const attestationPath = writeJsonFile(path.join(fixture.root, "cutover-attestation.json"), activationAttestation({
          cutover: {
            repoKey: document.repoKey,
            mode: document.mode,
            controlRoot: fixture.harness,
            sourceStoreId: document.source.storeId,
            sourceEpoch: document.source.epoch,
            schemaVersion: document.source.schemaVersion,
            stoppedHandles: [{ kind: "process", id: "mstar-cli" }],
            allHandlesStopped: true,
          },
        }));
        proveOutcome(fixture, "store.collaboration.activate", [
          "store", "collaboration", "activate",
          "--harness", fixture.harness,
          "--manifest", manifest,
          "--operator", "fixture-operator",
          "--attestation", attestationPath,
        ], "ok", { evidence: (out) => expect(out.data.phase).toBe("active") });
      } finally {
        fixture.cleanup();
      }
    },
    refused: async () => {
      const fixture = await makeCombinedSourceFixture("nav-collab-activate-ref-");
      try {
        const manifest = path.join(fixture.root, "cutover.json");
        const planned = fixture.run([
          "store", "collaboration", "plan", "--harness", fixture.harness, "--out", manifest,
        ]);
        expect(envelope(planned.stdout).status).toBe("ok");
        const applied = fixture.run([
          "store", "collaboration", "apply", "--harness", fixture.harness, "--manifest", manifest,
        ]);
        expect(envelope(applied.stdout).status).toBe("ok");
        const attestationPath = writeJsonFile(path.join(fixture.root, "attestation.json"), activationAttestation());
        proveOutcome(fixture, "store.collaboration.activate", [
          "store", "collaboration", "activate",
          "--harness", fixture.harness,
          "--manifest", manifest,
          "--operator", "fixture-operator",
          "--attestation", attestationPath,
        ], "refused", { code: "store.attestation-invalid" });
      } finally {
        fixture.cleanup();
      }
    },
  },
  {
    id: "store.collaboration.restore",
    ok: () => {
      const fixture = makeLocalFixture("nav-collab-restore-ok-");
      try {
        const backup = path.join(fixture.root, "backup.json");
        expect(fixture.run(["store", "backup", "--out", backup, "--harness", fixture.harness]).status).toBe(0);
        removeCollaborationDatabases(fixture.home);
        const attestation = writeJsonFile(path.join(fixture.root, "attestation.json"), activationAttestation());
        proveOutcome(fixture, "store.collaboration.restore", [
          "store", "collaboration", "restore",
          "--harness", fixture.harness,
          "--backup", backup,
          "--operator", "fixture-operator",
          "--attestation", attestation,
        ], "ok", { evidence: (out) => expect(out.data.authority).toMatchObject({ state: "active" }) });
      } finally {
        fixture.cleanup();
      }
    },
    refused: () => {
      const fixture = makeLocalFixture("nav-collab-restore-ref-");
      try {
        const backup = path.join(fixture.root, "backup.json");
        expect(fixture.run(["store", "backup", "--out", backup, "--harness", fixture.harness]).status).toBe(0);
        const tampered = JSON.parse(readFileSync(backup, "utf8")) as Record<string, any>;
        tampered.collaboration.authority.revision += 1;
        const tamperedPath = writeJsonFile(path.join(path.dirname(backup), "tampered-backup.json"), tampered);
        const attestation = writeJsonFile(path.join(fixture.root, "attestation.json"), activationAttestation());
        proveOutcome(fixture, "store.collaboration.restore", [
          "store", "collaboration", "restore",
          "--harness", fixture.harness,
          "--backup", tamperedPath,
          "--operator", "fixture-operator",
          "--attestation", attestation,
        ], "refused", { slots: fixture.recoveryFacts() });
      } finally {
        fixture.cleanup();
      }
    },
  },
  {
    id: "store.collaboration.adopt",
    ok: () => {
      const fixture = makeLocalFixture("nav-collab-adopt-ok-");
      try {
        proveOutcome(fixture, "store.collaboration.adopt", [
          "store", "collaboration", "adopt", "--harness", fixture.harness,
        ], "ok", { evidence: (out) => expect(out.data.authority).toMatchObject({ storeId: expect.any(String) }) });
      } finally {
        fixture.cleanup();
      }
    },
    refused: () => {
      const fixture = makeLocalFixture("nav-collab-adopt-ref-");
      try {
        proveOutcome(fixture, "store.collaboration.adopt", [
          "store", "collaboration", "adopt", "--harness", fixture.harness, "--expect-store", "wrong-store-id",
        ], "refused", { code: "collaboration.stale-binding" });
      } finally {
        fixture.cleanup();
      }
    },
  },
  {
    id: "store.collaboration.bind",
    ok: () => {
      const fixture = makeIssueSyncFixture("nav-collab-bind-ok-", { bound: false });
      try {
        proveOutcome(fixture, "store.collaboration.bind", [
          "store", "collaboration", "bind",
          "--provider", "linear",
          "--remote-project", "Remote",
          "--operation", "op-bind-ok",
          "--harness", fixture.harness,
        ], "ok", { evidence: (out) => expect(out.data).toMatchObject({ provider: "linear", changed: true }) });
      } finally {
        fixture.cleanup();
      }
    },
    refused: () => {
      const fixture = makeLocalFixture("nav-collab-bind-ref-");
      try {
        proveOutcome(fixture, "store.collaboration.bind", [
          "store", "collaboration", "bind",
          "--provider", "linear",
          "--remote-project", "Remote",
          "--operation", "op-bind-ref",
          "--harness", fixture.harness,
        ], "refused", { code: "linear.provider-disabled" });
      } finally {
        fixture.cleanup();
      }
    },
  },
  {
    id: "store.collaboration.show",
    ok: () => {
      const fixture = makeLocalFixture("nav-collab-show-ok-");
      try {
        proveOutcome(fixture, "store.collaboration.show", [
          "store", "collaboration", "show", "--harness", fixture.harness,
        ], "ok", { evidence: (out) => expect(out.data.mode).toBe("local") });
      } finally {
        fixture.cleanup();
      }
    },
    refused: () => {
      const fixture = makeRemoteFixture("nav-collab-show-ref-", { publish: false });
      try {
        proveOutcome(fixture, "store.collaboration.show", [
          "store", "collaboration", "show", "--harness", fixture.harness,
        ], "refused", { slots: (argv) => fixture.recoveryFacts(recoveryDocumentKind(argv)) });
      } finally {
        fixture.cleanup();
      }
    },
  },
  {
    id: "store.collaboration.migrate-export",
    ok: () => {
      const fixture = makeExportFixture("nav-migrate-export-ok-");
      try {
        proveOutcome(fixture, "store.collaboration.migrate-export", [
          "store", "collaboration", "migrate-export",
          "--harness", fixture.harness,
          "--migration-id", randomUUID(),
          "--out", fixture.outPath,
        ], "ok", {
          evidence: (out) => {
            expect(typeof out.data.manifestDigest).toBe("string");
            expect(existsSync(fixture.outPath)).toBe(true);
          },
        });
      } finally {
        fixture.cleanup();
      }
    },
    refused: () => {
      const fixture = makeExportFixture("nav-migrate-export-ref-");
      try {
        writeFileSync(fixture.outPath, "already present\n");
        proveOutcome(fixture, "store.collaboration.migrate-export", [
          "store", "collaboration", "migrate-export",
          "--harness", fixture.harness,
          "--migration-id", randomUUID(),
          "--out", fixture.outPath,
        ], "refused", { code: "migration.output-exists" });
      } finally {
        fixture.cleanup();
      }
    },
  },
  {
    id: "store.collaboration.withdraw",
    ok: () => {
      const fixture = makeWithdrawFixture("nav-withdraw-ok-");
      try {
        git(fixture.bare, ["update-ref", "-d", "refs/heads/mstar-collaboration-authority"]);
        const out = path.join(fixture.root, "withdrawal.json");
        proveOutcome(fixture, "store.collaboration.withdraw", [
          "store", "collaboration", "withdraw",
          "--harness", fixture.harness,
          "--operator", "fixture-operator",
          "--reason", "left selector",
          "--out", out,
        ], "ok", {
          evidence: (output) => {
            expect(output.data.observation).toMatchObject({ state: "withdrawn" });
            expect(existsSync(out)).toBe(true);
          },
        });
      } finally {
        fixture.cleanup();
      }
    },
    refused: () => {
      const fixture = makeWithdrawFixture("nav-withdraw-ref-");
      try {
        const out = path.join(fixture.root, "withdrawal.json");
        proveOutcome(fixture, "store.collaboration.withdraw", [
          "store", "collaboration", "withdraw",
          "--harness", fixture.harness,
          "--operator", "fixture-operator",
          "--reason", "left selector",
          "--out", out,
        ], "refused", { code: "collaboration.withdrawal-refused" });
        expect(existsSync(out)).toBe(false);
      } finally {
        fixture.cleanup();
      }
    },
  },
  {
    id: "store.collaboration.remote.status",
    ok: () => {
      const fixture = boundObservedRemote("nav-remote-status-ok-");
      try {
        proveOutcome(fixture, "store.collaboration.remote.status", [
          "store", "collaboration", "remote", "status", "--harness", fixture.harness,
        ], "ok", { evidence: (out) => expect(out.data.binding).toMatchObject({ state: "bound" }) });
      } finally {
        fixture.cleanup();
      }
    },
    refused: () => {
      const fixture = makeRemoteFixture("nav-remote-status-ref-", { publish: false });
      try {
        proveOutcome(fixture, "store.collaboration.remote.status", [
          "store", "collaboration", "remote", "status", "--harness", fixture.harness,
        ], "refused", { slots: (argv) => fixture.recoveryFacts(recoveryDocumentKind(argv)) });
      } finally {
        fixture.cleanup();
      }
    },
  },
  {
    id: "store.collaboration.remote.bind",
    ok: () => {
      const fixture = makeRemoteFixture("nav-remote-bind-ok-");
      try {
        const input = fixture.writeJson("bind", {
          version: 1, selectorCommit: fixture.commit, generation: fixture.generation, checks: [fixture.check],
        });
        proveOutcome(fixture, "store.collaboration.remote.bind", [
          "store", "collaboration", "remote", "bind", "--harness", fixture.harness, "--input", input,
        ], "ok", { evidence: (out) => expect(out.data.binding).toMatchObject({ state: "active" }) });
      } finally {
        fixture.cleanup();
      }
    },
    refused: () => {
      const fixture = makeRemoteFixture("nav-remote-bind-ref-");
      try {
        // see docs/specs/architecture/agent-navigation.md — A document that does not verify every selected project: its recovery is
        // `remote bind` with the corrected document for the checked selector.
        const input = fixture.writeJson("bind", {
          version: 1, selectorCommit: fixture.commit, generation: fixture.generation, checks: [],
        });
        proveOutcome(fixture, "store.collaboration.remote.bind", [
          "store", "collaboration", "remote", "bind", "--harness", fixture.harness, "--input", input,
        ], "refused", { slots: (argv) => fixture.recoveryFacts(recoveryDocumentKind(argv)) });
      } finally {
        fixture.cleanup();
      }
    },
  },
  {
    id: "store.collaboration.remote.observe",
    ok: () => {
      const fixture = makeRemoteFixture("nav-remote-observe-ok-");
      try {
        fixture.bindSetup();
        const input = fixture.writeJson("observe", {
          version: 1,
          selectorCommit: fixture.commit,
          generation: fixture.generation,
          check: fixture.check,
          expectRevision: 0,
          snapshot: {
            asOf: new Date(Date.now() - 5_000).toISOString(),
            coverage: { kind: "complete" },
            project: {
              head: ["1".repeat(64)],
              binding: fixture.scope,
              milestones: [],
            },
            issues: [],
          },
        });
        proveOutcome(fixture, "store.collaboration.remote.observe", [
          "store", "collaboration", "remote", "observe", "--harness", fixture.harness, "--input", input,
        ], "ok", { evidence: (out) => expect(out.data.revision).toBe(1) });
      } finally {
        fixture.cleanup();
      }
    },
    refused: () => {
      const fixture = makeRemoteFixture("nav-remote-observe-ref-");
      try {
        fixture.bindSetup();
        const input = fixture.writeJson("observe", {
          version: 1,
          selectorCommit: fixture.commit,
          generation: fixture.generation,
          check: { ...fixture.check, outcome: { kind: "denied" } },
          expectRevision: 0,
          snapshot: null,
        });
        proveOutcome(fixture, "store.collaboration.remote.observe", [
          "store", "collaboration", "remote", "observe", "--harness", fixture.harness, "--input", input,
        ], "refused", { code: "remote.denied", slots: (argv) => fixture.recoveryFacts(recoveryDocumentKind(argv)) });
      } finally {
        fixture.cleanup();
      }
    },
  },
  {
    id: "store.collaboration.remote.adopt-issue",
    ok: () => {
      const fixture = boundObservedRemote("nav-remote-adopt-ok-");
      try {
        const operation = randomUUID();
        const input = fixture.writeJson("adopt", ADOPTION_DOCUMENT(new Date(Date.now() - 10_000).toISOString()));
        proveOutcome(fixture, "store.collaboration.remote.adopt-issue", [
          "store", "collaboration", "remote", "adopt-issue",
          "--harness", fixture.harness,
          "--issue", REMOTE_IDS.providerIssueId,
          "--operation", operation,
          "--input", input,
        ], "ok", { evidence: (out) => expect(out.data).toMatchObject({ operationId: operation, state: "enqueued" }) });
      } finally {
        fixture.cleanup();
      }
    },
    refused: () => {
      const fixture = boundObservedRemote("nav-remote-adopt-ref-");
      try {
        const input = fixture.writeJson("adopt", ADOPTION_DOCUMENT(new Date(Date.now() - 10_000).toISOString()));
        proveOutcome(fixture, "store.collaboration.remote.adopt-issue", [
          "store", "collaboration", "remote", "adopt-issue",
          "--harness", fixture.harness,
          "--issue", "88888888-8888-4888-8888-888888888888",
          "--operation", randomUUID(),
          "--input", input,
        ], "refused", { slots: (argv) => fixture.recoveryFacts(recoveryDocumentKind(argv)) });
      } finally {
        fixture.cleanup();
      }
    },
  },
  {
    id: "store.collaboration.remote.migrate-admit",
    ok: () => {
      const remote = boundObservedRemote("nav-remote-migrate-admit-ok-");
      const local = makeExportFixture("nav-remote-admit-manifest-");
      try {
        const manifest = exportManifest(local);
        proveOutcome(remote, "store.collaboration.remote.migrate-admit", [
          "store", "collaboration", "remote", "migrate-admit",
          "--harness", remote.harness,
          "--input", manifest,
          "--from", "0",
        ], "ok", { evidence: (out) => expect(out.data.kind).toBe("admitted") });
      } finally {
        remote.cleanup();
        local.cleanup();
      }
    },
    refused: () => {
      const remote = boundObservedRemote("nav-remote-migrate-admit-ref-");
      const local = makeExportFixture("nav-remote-admit-ref-manifest-");
      try {
        const manifest = exportManifest(local);
        const document = JSON.parse(readFileSync(manifest, "utf8")) as Record<string, any>;
        document.migrationId = "not-a-uuid";
        const changed = writeJsonFile(path.join(remote.root, "changed-manifest.json"), document);
        proveOutcome(remote, "store.collaboration.remote.migrate-admit", [
          "store", "collaboration", "remote", "migrate-admit",
          "--harness", remote.harness,
          "--input", changed,
          "--from", "0",
        ], "refused", { code: "remote.input-invalid", slots: (argv) => ({
          ...remote.recoveryFacts(recoveryDocumentKind(argv)),
          "<input>": manifest,
        }) });
      } finally {
        remote.cleanup();
        local.cleanup();
      }
    },
  },
  {
    id: "store.collaboration.remote.migrate-dispatch",
    ok: () => {
      const remote = boundObservedRemote("nav-remote-migrate-dispatch-ok-");
      const local = makeExportFixture("nav-remote-dispatch-manifest-");
      try {
        const manifest = exportManifest(local);
        const admitted = proveOutcome(remote, "store.collaboration.remote.migrate-admit", [
          "store", "collaboration", "remote", "migrate-admit",
          "--harness", remote.harness,
          "--input", manifest,
          "--from", "0",
        ], "ok");
        const item = (admitted.data.items as Array<{ operationId: string }>)[0]!;
        proveOutcome(remote, "store.collaboration.remote.migrate-dispatch", [
          "store", "collaboration", "remote", "migrate-dispatch",
          "--harness", remote.harness,
          "--operation", item.operationId,
        ], "ok", { evidence: (out) => expect(out.data.kind).toBe("permit") });
      } finally {
        remote.cleanup();
        local.cleanup();
      }
    },
    refused: () => {
      const remote = boundObservedRemote("nav-remote-migrate-dispatch-ref-");
      try {
        proveOutcome(remote, "store.collaboration.remote.migrate-dispatch", [
          "store", "collaboration", "remote", "migrate-dispatch",
          "--harness", remote.harness,
          "--operation", randomUUID(),
        ], "refused", { slots: (argv) => remote.recoveryFacts(recoveryDocumentKind(argv)) });
      } finally {
        remote.cleanup();
      }
    },
  },
  {
    id: "store.collaboration.remote.migrate-receipt",
    ok: () => {
      const remote = boundObservedRemote("nav-remote-migrate-receipt-ok-");
      const local = makeExportFixture("nav-remote-receipt-manifest-");
      try {
        const manifest = exportManifest(local);
        const admitted = proveOutcome(remote, "store.collaboration.remote.migrate-admit", [
          "store", "collaboration", "remote", "migrate-admit",
          "--harness", remote.harness,
          "--input", manifest,
          "--from", "0",
        ], "ok");
        const admission = admitted.data as { batchId: string; attemptId: string; items: Array<{ operationId: string }> };
        const item = admission.items[0]!;
        const dispatched = proveOutcome(remote, "store.collaboration.remote.migrate-dispatch", [
          "store", "collaboration", "remote", "migrate-dispatch",
          "--harness", remote.harness,
          "--operation", item.operationId,
        ], "ok");
        const permit = dispatched.data as Record<string, any>;
        const request = permit.frozenRequest as Record<string, any>;
        const binding = request.binding as Record<string, any>;
        const change = request.event.change as Record<string, any>;
        const recordId = randomUUID();
        const confirmed = {
          version: 1,
          selectorCommit: binding.selectorCommit,
          generation: binding.generation,
          operationId: permit.operationId,
          attemptId: permit.attemptId,
          requestHash: permit.requestHash,
          observedAt: new Date().toISOString(),
          outcome: {
            kind: "confirmed",
            identity: {
              provider: binding.provider,
              workspaceId: binding.workspaceId,
              teamId: binding.teamId,
              projectId: binding.projectId,
              issueId: change.kind === "issue-create" ? recordId : request.target,
            },
            recordId: change.kind === "issue-create" ? recordId : randomUUID(),
            event: request.event,
          },
        };
        const input = remote.writeJson("batch-receipt", {
          version: 1,
          batchId: admission.batchId,
          attemptId: admission.attemptId,
          receipts: [confirmed],
        });
        proveOutcome(remote, "store.collaboration.remote.migrate-receipt", [
          "store", "collaboration", "remote", "migrate-receipt",
          "--harness", remote.harness,
          "--input", input,
        ], "ok", { evidence: (out) => expect(out.data.baseInvalidated).toBe(true) });
      } finally {
        remote.cleanup();
        local.cleanup();
      }
    },
    refused: () => {
      const remote = boundObservedRemote("nav-remote-migrate-receipt-ref-");
      const local = makeExportFixture("nav-remote-receipt-ref-manifest-");
      try {
        const manifest = exportManifest(local);
        const admitted = proveOutcome(remote, "store.collaboration.remote.migrate-admit", [
          "store", "collaboration", "remote", "migrate-admit",
          "--harness", remote.harness,
          "--input", manifest,
          "--from", "0",
        ], "ok");
        const admission = admitted.data as { batchId: string; attemptId: string; items: Array<{ operationId: string }> };
        const item = admission.items[0]!;
        const dispatched = proveOutcome(remote, "store.collaboration.remote.migrate-dispatch", [
          "store", "collaboration", "remote", "migrate-dispatch",
          "--harness", remote.harness,
          "--operation", item.operationId,
        ], "ok");
        const permit = dispatched.data as Record<string, any>;
        const request = permit.frozenRequest as Record<string, any>;
        const binding = request.binding as Record<string, any>;
        const input = remote.writeJson("bad-batch-receipt", {
          version: 1,
          batchId: admission.batchId,
          attemptId: admission.attemptId,
          receipts: [{
            version: 1,
            selectorCommit: binding.selectorCommit,
            generation: binding.generation,
            operationId: permit.operationId,
            attemptId: permit.attemptId,
            requestHash: "0".repeat(64),
            observedAt: new Date().toISOString(),
            outcome: { kind: "unconfirmed", reason: "no-response" },
          }],
        });
        proveOutcome(remote, "store.collaboration.remote.migrate-receipt", [
          "store", "collaboration", "remote", "migrate-receipt",
          "--harness", remote.harness,
          "--input", input,
        ], "refused", { slots: (argv) => remote.recoveryFacts(recoveryDocumentKind(argv)) });
      } finally {
        remote.cleanup();
        local.cleanup();
      }
    },
  },
  {
    id: "store.collaboration.remote.outbox-pending",
    ok: () => {
      const fixture = boundObservedRemote("nav-outbox-pending-ok-");
      try {
        const operation = randomUUID();
        const adopted = adoptEnqueue(fixture, operation);
        expect(adopted.status).toBe("ok");
        proveOutcome(fixture, "store.collaboration.remote.outbox-pending", [
          "store", "collaboration", "remote", "outbox-pending",
          "--harness", fixture.harness,
        ], "ok", {
          evidence: (out) => {
            const intents = out.data.intents as Array<{ operationId: string }>;
            expect(intents.some((entry) => entry.operationId === operation)).toBe(true);
          },
        });
      } finally {
        fixture.cleanup();
      }
    },
    refused: () => {
      const fixture = makeRemoteFixture("nav-outbox-pending-ref-", { publish: false });
      try {
        proveOutcome(fixture, "store.collaboration.remote.outbox-pending", [
          "store", "collaboration", "remote", "outbox-pending",
          "--harness", fixture.harness,
        ], "refused", { slots: (argv) => fixture.recoveryFacts(recoveryDocumentKind(argv)) });
      } finally {
        fixture.cleanup();
      }
    },
  },
  {
    id: "store.collaboration.remote.outbox-show",
    ok: () => {
      const fixture = boundObservedRemote("nav-outbox-show-ok-");
      try {
        const operation = randomUUID();
        expect(adoptEnqueue(fixture, operation).status).toBe("ok");
        proveOutcome(fixture, "store.collaboration.remote.outbox-show", [
          "store", "collaboration", "remote", "outbox-show",
          "--harness", fixture.harness,
          "--operation", operation,
        ], "ok", { evidence: (out) => expect(out.data).toMatchObject({ operationId: operation, state: "enqueued" }) });
      } finally {
        fixture.cleanup();
      }
    },
    refused: () => {
      const fixture = boundObservedRemote("nav-outbox-show-ref-");
      try {
        proveOutcome(fixture, "store.collaboration.remote.outbox-show", [
          "store", "collaboration", "remote", "outbox-show",
          "--harness", fixture.harness,
          "--operation", randomUUID(),
        ], "refused", { code: "remote.intent-not-found", slots: (argv) => fixture.recoveryFacts(recoveryDocumentKind(argv)) });
      } finally {
        fixture.cleanup();
      }
    },
  },
  {
    id: "store.collaboration.remote.outbox-dispatch",
    ok: () => {
      const fixture = boundObservedRemote("nav-outbox-dispatch-ok-");
      try {
        const operation = randomUUID();
        expect(adoptEnqueue(fixture, operation).status).toBe("ok");
        proveOutcome(fixture, "store.collaboration.remote.outbox-dispatch", [
          "store", "collaboration", "remote", "outbox-dispatch",
          "--harness", fixture.harness,
          "--operation", operation,
        ], "ok", { evidence: (out) => expect(out.data.kind).toBe("permit") });
      } finally {
        fixture.cleanup();
      }
    },
    refused: () => {
      const fixture = boundObservedRemote("nav-outbox-dispatch-ref-");
      try {
        proveOutcome(fixture, "store.collaboration.remote.outbox-dispatch", [
          "store", "collaboration", "remote", "outbox-dispatch",
          "--harness", fixture.harness,
          "--operation", randomUUID(),
        ], "refused", { code: "remote.intent-not-found", slots: (argv) => fixture.recoveryFacts(recoveryDocumentKind(argv)) });
      } finally {
        fixture.cleanup();
      }
    },
  },
  {
    id: "store.collaboration.remote.outbox-receipt",
    ok: () => {
      const fixture = boundObservedRemote("nav-outbox-receipt-ok-");
      try {
        const permit = enqueueAndDispatch(fixture, randomUUID());
        const input = fixture.writeJson("receipt", receiptDocument(fixture, permit, {
          kind: "unconfirmed", reason: "no-response",
        }));
        proveOutcome(fixture, "store.collaboration.remote.outbox-receipt", [
          "store", "collaboration", "remote", "outbox-receipt",
          "--harness", fixture.harness,
          "--input", input,
        ], "ok", { evidence: (out) => expect(out.data.state).toBe("unconfirmed") });
      } finally {
        fixture.cleanup();
      }
    },
    refused: () => {
      const fixture = boundObservedRemote("nav-outbox-receipt-ref-");
      try {
        const permit = enqueueAndDispatch(fixture, randomUUID());
        const input = fixture.writeJson("bad-receipt", receiptDocument(
          fixture,
          permit,
          { kind: "unconfirmed", reason: "no-response" },
          { requestHash: "0".repeat(64) },
        ));
        proveOutcome(fixture, "store.collaboration.remote.outbox-receipt", [
          "store", "collaboration", "remote", "outbox-receipt",
          "--harness", fixture.harness,
          "--input", input,
        ], "refused", {
          // see docs/specs/architecture/agent-navigation.md — The receipt settles THIS intent: its own permit supplies the operands.
          slots: (argv) => fixture.recoveryFacts(recoveryDocumentKind(argv), { permit }),
        });
      } finally {
        fixture.cleanup();
      }
    },
  },
  {
    id: "store.collaboration.remote.outbox-reconcile",
    ok: () => {
      const fixture = boundObservedRemote("nav-outbox-reconcile-ok-");
      try {
        const permit = enqueueAndDispatch(fixture, randomUUID());
        const input = fixture.writeJson("reconcile", receiptDocument(fixture, permit, {
          kind: "unconfirmed", reason: "ambiguous",
        }));
        proveOutcome(fixture, "store.collaboration.remote.outbox-reconcile", [
          "store", "collaboration", "remote", "outbox-reconcile",
          "--harness", fixture.harness,
          "--input", input,
        ], "ok", { evidence: (out) => expect(out.data.state).toBe("unconfirmed") });
      } finally {
        fixture.cleanup();
      }
    },
    refused: () => {
      const fixture = boundObservedRemote("nav-outbox-reconcile-ref-");
      try {
        const waitingOp = randomUUID();
        expect(adoptEnqueue(fixture, waitingOp).status).toBe("ok");
        const shown = envelope(fixture.remote(["outbox-show", "--harness", fixture.harness, "--operation", waitingOp]).stdout);
        const waiting = shown.data as Record<string, any>;
        const input = fixture.writeJson("undispatched-reconcile", {
          version: 1,
          selectorCommit: waiting.binding.selectorCommit,
          generation: waiting.generation,
          operationId: waitingOp,
          attemptId: randomUUID(),
          requestHash: waiting.requestHash,
          observedAt: new Date().toISOString(),
          outcome: { kind: "unconfirmed", reason: "no-response" },
        });
        proveOutcome(fixture, "store.collaboration.remote.outbox-reconcile", [
          "store", "collaboration", "remote", "outbox-reconcile",
          "--harness", fixture.harness,
          "--input", input,
        ], "refused", { code: "remote.dispatch-refused", slots: (argv) => fixture.recoveryFacts(recoveryDocumentKind(argv)) });
      } finally {
        fixture.cleanup();
      }
    },
  },
  {
    id: "store.collaboration.remote.outbox-resolve",
    ok: () => {
      const fixture = boundObservedRemote("nav-outbox-resolve-ok-");
      try {
        const conflicted = randomUUID();
        const permit = enqueueAndDispatch(fixture, conflicted);
        const frozen = permit.frozenRequest.event;
        const competing = { ...frozen, operationId: randomUUID() };
        const head = remoteEventHead(competing);
        const recordId = randomUUID();
        const conflictInput = fixture.writeJson("conflict-receipt", receiptDocument(fixture, permit, {
          kind: "conflict",
          expectedHeads: permit.frozenRequest.expectedHeads,
          observedHeads: [head],
          observedRecords: [{
            identity: { ...fixture.scope, issueId: REMOTE_IDS.providerIssueId },
            recordId,
            event: competing,
          }],
        }));
        const conflictedReceipt = fixture.remote([
          "outbox-receipt", "--harness", fixture.harness, "--input", conflictInput,
        ]);
        expect(envelope(conflictedReceipt.stdout).data).toMatchObject({ state: "conflict" });
        if (frozen.change.kind === "repository-replace") {
          throw new Error("fixture: an issue adoption does not freeze a repository replacement");
        }
        const resolutionOp = randomUUID();
        const resolutionInput = fixture.writeJson("resolution", {
          operationId: resolutionOp,
          operator: "fixture-operator",
          reason: "reviewed replacement cites the fork head",
          event: {
            ...frozen,
            operationId: resolutionOp,
            parents: [head],
            change: { kind: "issue-replace", issueRef: frozen.change.issueRef, mstar: frozen.change.mstar },
          },
        });
        proveOutcome(fixture, "store.collaboration.remote.outbox-resolve", [
          "store", "collaboration", "remote", "outbox-resolve",
          "--harness", fixture.harness,
          "--operation", conflicted,
          "--input", resolutionInput,
        ], "ok", { evidence: (out) => expect(out.data).toMatchObject({ operationId: resolutionOp, state: "enqueued" }) });
      } finally {
        fixture.cleanup();
      }
    },
    refused: () => {
      const fixture = boundObservedRemote("nav-outbox-resolve-ref-");
      try {
        const operation = randomUUID();
        const permit = enqueueAndDispatch(fixture, operation);
        const resolutionInput = fixture.writeJson("bad-resolution", {
          operationId: operation,
          operator: "fixture-operator",
          reason: "a resolution must name a new operation id",
          event: { ...permit.frozenRequest.event, parents: permit.frozenRequest.expectedHeads },
        });
        proveOutcome(fixture, "store.collaboration.remote.outbox-resolve", [
          "store", "collaboration", "remote", "outbox-resolve",
          "--harness", fixture.harness,
          "--operation", operation,
          "--input", resolutionInput,
        ], "refused", { code: "remote.operation-conflict", slots: (argv) => fixture.recoveryFacts(recoveryDocumentKind(argv)) });
      } finally {
        fixture.cleanup();
      }
    },
  },
  {
    id: "store.collaboration.remote.outbox-abandon",
    ok: () => {
      const fixture = boundObservedRemote("nav-outbox-abandon-ok-");
      try {
        const operation = randomUUID();
        expect(adoptEnqueue(fixture, operation).status).toBe("ok");
        proveOutcome(fixture, "store.collaboration.remote.outbox-abandon", [
          "store", "collaboration", "remote", "outbox-abandon",
          "--harness", fixture.harness,
          "--operation", operation,
          "--reason", "fixture abandonment",
        ], "ok", { evidence: (out) => expect(out.data.state).toBe("abandoned") });
      } finally {
        fixture.cleanup();
      }
    },
    refused: () => {
      const fixture = boundObservedRemote("nav-outbox-abandon-ref-");
      try {
        proveOutcome(fixture, "store.collaboration.remote.outbox-abandon", [
          "store", "collaboration", "remote", "outbox-abandon",
          "--harness", fixture.harness,
          "--operation", randomUUID(),
          "--reason", "fixture abandonment",
        ], "refused", { slots: (argv) => fixture.recoveryFacts(recoveryDocumentKind(argv)) });
      } finally {
        fixture.cleanup();
      }
    },
  },
];

function requiredProbeOutcome(expectedId: string): CommandEnvelope {
  if (lastOutcome === undefined || lastProvenId !== expectedId) {
    throw new Error(`${expectedId}: probe returned without proving its own command outcome`);
  }
  // see docs/specs/architecture/agent-navigation.md — The CLI envelope was already parsed and status/navigation-checked above; this adapter only satisfies the shared Probe return type.
  return lastOutcome as unknown as CommandEnvelope;
}

export const PROBES: Record<string, Probe> = Object.fromEntries(PROOFS.map((proof) => [
  proof.id,
  {
    ok: async (_f: MatrixFixture) => {
      lastOutcome = undefined;
      lastProvenId = undefined;
      await proof.ok();
      return requiredProbeOutcome(proof.id);
    },
    refused: async (_f: MatrixFixture) => {
      lastOutcome = undefined;
      lastProvenId = undefined;
      await proof.refused();
      return requiredProbeOutcome(proof.id);
    },
  },
]));

test("the live Track B family inventory is covered by ok and refused proofs", () => {
  const live = getCommandDefinitions()
    .map((definition) => definition.id)
    .filter((id) => id.startsWith("store.") || id.startsWith("issue-sync."))
    .sort();
  expect([...GROUP_IDS].sort()).toEqual(live);
  expect(Object.keys(PROBES).sort()).toEqual([...GROUP_IDS].sort());
  for (const proof of PROOFS) {
    expect(typeof proof.ok).toBe("function");
    expect(typeof proof.refused).toBe("function");
  }
});

defineGroupMatrix("store-collaboration", GROUP_IDS, PROBES);
