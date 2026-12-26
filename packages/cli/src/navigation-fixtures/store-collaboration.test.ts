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
import { remoteEventHead, type RemoteEvent } from "@mstar-harness/engine/collaboration";
import { openStore, resolveCollaborationLocation } from "@mstar-harness/engine/kernel";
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
  "store.backup",
  "store.composite-abandon",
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
    if (entry.isDirectory()) removeCollaborationDatabases(target);
    else if (entry.name === "collaboration.db" || entry.name.startsWith("collaboration.db-")) {
      rmSync(target, { force: true });
    }
  }
}

type Cleanable = Readonly<{ cleanup(): void }>;

function withFixture<F extends Cleanable, T>(factory: () => F, fn: (fixture: F) => T): T {
  const fixture = factory();
  try {
    return fn(fixture);
  } finally {
    fixture.cleanup();
  }
}

async function withFixtureAsync<F extends Cleanable, T>(factory: () => F, fn: (fixture: F) => Promise<T>): Promise<T> {
  const fixture = factory();
  try {
    return await fn(fixture);
  } finally {
    fixture.cleanup();
  }
}

function withRemoteAndExport(prefix: string, fn: (remote: RemoteFixture, local: ExportFixture) => void): void {
  withFixture(
    () => boundObservedRemote(prefix),
    (remote) => withFixture(() => makeExportFixture(`${prefix}manifest-`), (local) => fn(remote, local)),
  );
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

function readBindingStoreId(harness: string): string | undefined {
  try {
    const binding = JSON.parse(readFileSync(path.join(harness, "collaboration-binding.json"), "utf8")) as { storeId?: unknown };
    return typeof binding.storeId === "string" && binding.storeId !== "" ? binding.storeId : undefined;
  } catch {
    return undefined;
  }
}

/**
 * see docs/specs/architecture/agent-navigation.md — The operands a recovery must name for THIS fixture.
 */
function localRecoveryFacts(fixture: Pick<NavigationFixture, "root" | "harness">): Record<string, string> {
  const id = readBindingStoreId(fixture.harness);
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

type ProveOptions = Readonly<{
  code?: string;
  evidence?: (output: Envelope & { command?: string }) => void;
  slots?: Record<string, string> | ((argv: readonly string[]) => Record<string, string>);
}>;

function proveOutcome(
  fixture: NavigationFixture,
  id: string,
  args: readonly string[],
  status: "ok" | "refused",
  options: ProveOptions = {},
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
    for (const argv of output.next) {
      expect(argv.length).toBeGreaterThan(0);
      for (const token of argv) {
        expect(typeof token).toBe("string");
        expect(token.length).toBeGreaterThan(0);
      }
      const chain = new Map<string, string>();
      const fill = (one: readonly string[]): string[] =>
        fillHoles(one, fillHolesFixture(fixture), typeof options.slots === "function" ? options.slots(one) : options.slots, chain);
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

function makeTempRoots(prefix: string): { root: string; home: string; cleanup: () => void } {
  const root = mkdtempSync(path.join(tmpdir(), `${prefix}-`));
  try {
    const home = mkdtempSync(path.join(tmpdir(), `${prefix}home-`));
    return {
      root,
      home,
      cleanup: () => {
        rmSync(root, { recursive: true, force: true });
        rmSync(home, { recursive: true, force: true });
      },
    };
  } catch (error) {
    rmSync(root, { recursive: true, force: true });
    throw error;
  }
}

function makeLocalFixture(prefix: string): NavigationFixture {
  const home = mkdtempSync(path.join(tmpdir(), `${prefix}home-`));
  let base: Fixture;
  try {
    base = withHome(home, () => fixtureStore(prefix));
  } catch (error) {
    rmSync(home, { recursive: true, force: true });
    throw error;
  }
  const facts = localRecoveryFacts(base);
  return {
    root: base.root,
    harness: base.harness,
    home,
    scratch: base.scratch,
    planFile: base.planFile,
    workflowId: base.workflowId,
    run: (args) => withHome(home, () => runCli(args, base.root)),
    recoveryFacts: () => facts,
    cleanup: () => {
      cleanupFixture(base);
      rmSync(home, { recursive: true, force: true });
    },
  };
}

function makeEmptyLocalFixture(prefix: string): NavigationFixture {
  const temps = makeTempRoots(prefix);
  try {
    git(temps.root, ["init", "-q", "-b", "main"]);
    writeFileSync(path.join(temps.root, ".mstarc"), `[collaboration]\nmode=local\nrepo_id=${safeSlug(prefix)}\n`);
    const harness = path.join(temps.root, ".mstar");
    const planFile = path.join(harness, "plans", "plan.md");
    mkdirSync(path.dirname(planFile), { recursive: true });
    writeFileSync(planFile, "# fixture\n");
    return {
      root: temps.root,
      harness,
      home: temps.home,
      scratch: temps.root,
      planFile,
      workflowId: "plan",
      run: (args) => withHome(temps.home, () => runCli(args, temps.root)),
      recoveryFacts: () => localRecoveryFacts({ root: temps.root, harness }),
      cleanup: temps.cleanup,
    };
  } catch (error) {
    temps.cleanup();
    throw error;
  }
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

type ExportFixture = NavigationFixture & { outPath: string };

function makeExportFixture(prefix: string): ExportFixture {
  const fixture = makeEmptyLocalFixture(prefix);
  try {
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
      "--actor", "pm",
      "--operation-id", "op-issue",
      "--harness", fixture.harness,
    ]);
    if (envelope(added.stdout).status !== "ok") throw new Error(`fixture issue add refused: ${added.stdout}`);
    return { ...fixture, outPath: path.join(fixture.root, "export-manifest.json") };
  } catch (error) {
    fixture.cleanup();
    throw error;
  }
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

function makeSelectorRepos(
  prefix: string,
  repoKey: string,
  mode: "local" | "remote",
  authority: Record<string, unknown>,
  publish = true,
) {
  const temps = makeTempRoots(prefix);
  try {
    const origin = `https://${repoKey}.git`;
    const bare = path.join(temps.root, "origin.git");
    const publisher = path.join(temps.root, "publisher");
    const repo = path.join(temps.root, "repo");
    mkdirSync(bare, { recursive: true });
    git(temps.root, ["init", "-q", "--bare", bare]);
    mkdirSync(publisher, { recursive: true });
    git(publisher, ["init", "-q", "-b", "main"]);
    git(publisher, ["config", "user.name", "Selector"]);
    git(publisher, ["config", "user.email", "selector@example.test"]);
    writeJsonFile(path.join(publisher, "authority.json"), authority);
    git(publisher, ["add", "authority.json"]);
    git(publisher, ["commit", "-q", "-m", "selector"]);
    if (publish) git(publisher, ["push", "-q", "--force", bare, "HEAD:refs/heads/mstar-collaboration-authority"]);
    const commit = git(publisher, ["rev-parse", "HEAD"]);
    mkdirSync(repo, { recursive: true });
    git(repo, ["init", "-q", "-b", "main"]);
    git(repo, ["config", "user.name", "Fixture"]);
    git(repo, ["config", "user.email", "fixture@example.test"]);
    git(repo, ["config", "remote.origin.url", origin]);
    git(repo, ["config", `url.${bare}.insteadOf`, origin]);
    writeFileSync(path.join(repo, ".mstarc"), `[collaboration]\nmode=${mode}\n`);
    const harness = path.join(repo, ".mstar");
    mkdirSync(harness, { recursive: true });
    return { ...temps, bare, repo, harness, commit };
  } catch (error) {
    temps.cleanup();
    throw error;
  }
}

function makeWithdrawFixture(prefix: string) {
  const repoKey = `github.com/acme/${safeSlug(prefix)}`;
  const setup = makeSelectorRepos(prefix, repoKey, "local", {
    version: 2, repoKey, generation: 3, mode: "local", phase: "active",
    binding: null, previous: null, cutover: null,
  });
  withHome(setup.home, () => resolveCollaborationLocation({ harnessDir: setup.harness, checkoutRoot: setup.repo }));
  return {
    ...setup,
    scratch: setup.repo,
    planFile: path.join(setup.harness, "plan.md"),
    workflowId: "plan",
    run: (args: readonly string[]): CliResult => withHome(setup.home, () => runCli(args, setup.repo)),
    recoveryFacts: () => localRecoveryFacts({ root: setup.repo, harness: setup.harness }),
  };
}

function makeIssueSyncFixture(prefix: string, options: { bound?: boolean } = {}): NavigationFixture {
  const fixture = makeEmptyLocalFixture(prefix);
  try {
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
  } catch (error) {
    fixture.cleanup();
    throw error;
  }
}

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
  recoveryFacts(
    kind?: "bind" | "observe" | "adopt" | "receipt",
    context?: Readonly<{ permit?: SendPermit; operation?: string }>,
  ): Record<string, string>;
  bindSetup(): void;
  observeSetup(expectRevision?: number): Envelope;
};

function makeRemoteFixture(prefix: string, options: { publish?: boolean } = {}): RemoteFixture {
  const repoKey = `github.com/remote-nav/${safeSlug(prefix)}`;
  const generation = 3;
  const setup = makeSelectorRepos(prefix, repoKey, "remote", {
    version: 2, repoKey, generation, mode: "remote", phase: "active",
    binding: REMOTE_PROJECT, previous: null, cutover: null,
  }, options.publish !== false);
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
  let observationRevision = 0;
  const run = (args: readonly string[]): CliResult => withHome(setup.home, () => runCli(args, setup.repo));
  const writeJson = (name: string, value: unknown): string =>
    writeJsonFile(path.join(setup.root, `${String(sequence++)}-${name}.json`), value);
  const snapshot = () => ({
    asOf: new Date(Date.now() - 5_000).toISOString(),
    coverage: { kind: "complete" },
    project: { head: ["1".repeat(64)], binding: scope, milestones: [] },
    issues: [{
      identity: { ...scope, issueId: REMOTE_IDS.providerIssueId },
      nativeTitle: "Unmarked native issue",
      nativeStatus: "Todo",
      providerUpdatedAt: new Date(Date.now() - 5_000).toISOString(),
      mstar: null,
    }],
  });
  const fixture: RemoteFixture = {
    root: setup.root,
    harness: setup.harness,
    home: setup.home,
    scratch: setup.repo,
    planFile: path.join(setup.harness, "plan.md"),
    workflowId: "plan",
    repo: setup.repo,
    bare: setup.bare,
    commit: setup.commit,
    generation,
    scope,
    check,
    run,
    writeJson,
    remote: (args) => {
      const result = run(["store", "collaboration", "remote", ...args]);
      if (args[0] === "observe") {
        const output = envelope(result.stdout);
        if (output.status === "ok" && typeof output.data?.revision === "number") observationRevision = output.data.revision;
      }
      return result;
    },
    recoveryFacts: (kind = "bind", context = {}) => {
      const storeId = readBindingStoreId(setup.harness) ?? "";
      const freshCheck = { ...check, checkedAt: new Date().toISOString() };
      const document = ((): unknown => {
        if (kind === "bind") return { version: 1, selectorCommit: setup.commit, generation, checks: [freshCheck] };
        if (kind === "observe") {
          const live = envelope(fixture.remote(["status", "--harness", setup.harness]).stdout);
          const project = live.data?.project;
          const revision = typeof project === "object" && project !== null && "revision" in project ? project.revision : undefined;
          return {
            version: 1,
            selectorCommit: setup.commit,
            generation,
            check: freshCheck,
            expectRevision: typeof revision === "number" ? revision : observationRevision,
            snapshot: snapshot(),
          };
        }
        if (kind === "adopt") return ADOPTION_DOCUMENT(new Date(Date.now() - 10_000).toISOString());
        const permit = context.permit ?? (context.operation === undefined ? undefined : dispatchIntent(fixture, context.operation));
        return permit === undefined
          ? { version: 1 }
          : receiptDocument(permit, { kind: "unconfirmed", reason: "no-response" });
      })();
      return {
        "<input>": writeJson(`recovery-${kind}`, document),
        "<harness>": setup.harness,
        "<store-id>": storeId,
        "<provider-issue-id>": REMOTE_IDS.providerIssueId,
        "<operation-id>": context.operation ?? randomUUID(),
      };
    },
    bindSetup: () => {
      const input = writeJson("bind", { version: 1, selectorCommit: setup.commit, generation, checks: [check] });
      const output = envelope(fixture.remote(["bind", "--harness", setup.harness, "--input", input]).stdout);
      if (output.status !== "ok") throw new Error(`fixture remote bind refused: ${JSON.stringify(output)}`);
    },
    observeSetup: (expectRevision = 0) => {
      const input = writeJson("observe", {
        version: 1, selectorCommit: setup.commit, generation, check, expectRevision, snapshot: snapshot(),
      });
      const output = envelope(fixture.remote(["observe", "--harness", setup.harness, "--input", input]).stdout);
      if (output.status !== "ok") throw new Error(`fixture remote observe refused: ${JSON.stringify(output)}`);
      return output;
    },
    cleanup: setup.cleanup,
  };
  return fixture;
}

function boundObservedRemote(prefix: string): RemoteFixture {
  const fixture = makeRemoteFixture(prefix);
  try {
    fixture.bindSetup();
    fixture.observeSetup(0);
    return fixture;
  } catch (error) {
    fixture.cleanup();
    throw error;
  }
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
    "adopt-issue", "--issue", REMOTE_IDS.providerIssueId, "--operation", operation, "--input", input, "--harness", fixture.harness,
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

function admitAndDispatchMigration(remote: RemoteFixture, local: ExportFixture) {
  const manifest = exportManifest(local);
  const admitted = proveOutcome(remote, "store.collaboration.remote.migrate-admit", [
    "store", "collaboration", "remote", "migrate-admit", "--harness", remote.harness, "--input", manifest, "--from", "0",
  ], "ok");
  const admission = admitted.data as { batchId: string; attemptId: string; items: Array<{ operationId: string }> };
  const dispatched = proveOutcome(remote, "store.collaboration.remote.migrate-dispatch", [
    "store", "collaboration", "remote", "migrate-dispatch", "--harness", remote.harness, "--operation", admission.items[0]!.operationId,
  ], "ok");
  return { admission, permit: dispatched.data as Record<string, any> };
}

const remoteSlots = (f: RemoteFixture, extra?: (argv: readonly string[]) => Record<string, string>) =>
  (argv: readonly string[]) => ({ ...f.recoveryFacts(recoveryDocumentKind(argv)), ...extra?.(argv) });

const REMOTE_PREFIX = ["store", "collaboration", "remote"] as const;

type CommandProof = Readonly<{ id: string; ok: () => void | Promise<void>; refused: () => void | Promise<void> }>;

const PROOFS: readonly CommandProof[] = [
  {
    id: "issue-sync.pending",
    ok: () => withFixture(() => makeIssueSyncFixture("nav-issue-pending-ok-"), (f) => {
      proveOutcome(f, "issue-sync.pending", ["issue-sync", "pending", "--harness", f.harness], "ok", {
        evidence: (out) => {
          expect(typeof out.data.runId).toBe("string");
          expect(Array.isArray(out.data.items)).toBe(true);
        },
      });
    }),
    refused: () => withFixture(() => makeIssueSyncFixture("nav-issue-pending-ref-", { bound: false }), (f) => {
      proveOutcome(f, "issue-sync.pending", ["issue-sync", "pending", "--harness", f.harness], "refused", { code: "linear.binding-absent" });
    }),
  },
  {
    id: "issue-sync.apply",
    ok: () => withFixture(() => makeIssueSyncFixture("nav-issue-apply-ok-"), (f) => {
      const planned = proveOutcome(f, "issue-sync.pending", ["issue-sync", "pending", "--harness", f.harness], "ok");
      proveOutcome(f, "issue-sync.apply", [
        "issue-sync", "apply", "--results", path.join(f.root, "empty.json"), "--run", String(planned.data.runId), "--harness", f.harness,
      ], "ok", { evidence: (out) => expect(out.data.counts).toBeDefined() });
    }),
    refused: () => withFixture(() => makeIssueSyncFixture("nav-issue-apply-ref-", { bound: false }), (f) => {
      proveOutcome(f, "issue-sync.apply", [
        "issue-sync", "apply", "--results", path.join(f.root, "empty.json"), "--harness", f.harness,
      ], "refused", { code: "linear.binding-absent" });
    }),
  },
  {
    id: "issue-sync.ingest",
    ok: () => withFixture(() => makeIssueSyncFixture("nav-issue-ingest-ok-"), (f) => {
      proveOutcome(f, "issue-sync.ingest", [
        "issue-sync", "ingest", "--records", path.join(f.root, "empty.json"), "--harness", f.harness,
      ], "ok", { evidence: (out) => expect(out.data.counts).toBeDefined() });
    }),
    refused: () => withFixture(() => makeIssueSyncFixture("nav-issue-ingest-ref-", { bound: false }), (f) => {
      proveOutcome(f, "issue-sync.ingest", [
        "issue-sync", "ingest", "--records", path.join(f.root, "empty.json"), "--harness", f.harness,
      ], "refused", { code: "linear.binding-absent" });
    }),
  },
  {
    id: "store.init",
    ok: () => withFixture(() => makeEmptyLocalFixture("nav-store-init-ok-"), (f) => {
      proveOutcome(f, "store.init", ["store", "init", "--harness", f.harness], "ok", {
        evidence: (out) => expect(out.data.authorityState).toBe("active"),
      });
    }),
    refused: () => withFixture(() => makeLocalFixture("nav-store-init-ref-"), (f) => {
      proveOutcome(f, "store.init", ["store", "init", "--harness", f.harness], "refused", { code: "store.already-exists" });
    }),
  },
  {
    id: "store.upgrade",
    ok: () => withFixture(() => makeLocalFixture("nav-store-upgrade-ok-"), (f) => {
      proveOutcome(f, "store.upgrade", ["store", "upgrade", "--operator", "fixture-operator", "--harness", f.harness], "ok", {
        evidence: (out) => expect(out.data.authorityState).toBe("active"),
      });
    }),
    refused: () => withFixture(() => makeLocalFixture("nav-store-upgrade-ref-"), (f) => {
      rmSync(path.join(f.harness, "collaboration-binding.json"), { force: true });
      proveOutcome(f, "store.upgrade", ["store", "upgrade", "--operator", "fixture-operator", "--harness", f.harness], "refused", {
        slots: f.recoveryFacts(), code: "collaboration.stale-binding",
      });
    }),
  },
  {
    id: "store.backup",
    ok: () => withFixture(() => makeLocalFixture("nav-store-backup-ok-"), (f) => {
      const out = path.join(f.root, "backup.json");
      proveOutcome(f, "store.backup", ["store", "backup", "--out", out, "--harness", f.harness], "ok", {
        evidence: (output) => expect(output.data.manifestPath).toBe(out),
      });
    }),
    refused: () => withFixture(() => makeLocalFixture("nav-store-backup-ref-"), (f) => {
      const out = path.join(f.root, "backup.json");
      expect(f.run(["store", "backup", "--out", out, "--harness", f.harness]).status).toBe(0);
      proveOutcome(f, "store.backup", ["store", "backup", "--out", out, "--harness", f.harness], "refused", {
        code: "collaboration.backup-incomplete",
      });
    }),
  },
  {
    id: "store.composite-abandon",
    ok: () => withFixtureAsync(() => makeLocalFixture("nav-store-composite-ok-"), async (f) => {
      const opened = await openStore({ harnessDir: f.harness, checkoutRoot: f.root }, "write");
      try {
        const now = new Date().toISOString();
        const meta = opened.db.prepare("select store_id, authority_epoch from store_meta where id = 1").get() as {
          store_id: string; authority_epoch: number;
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
      proveOutcome(f, "store.composite-abandon", [
        "store", "composite-abandon", "--operation", "op-prepared", "--operator", "fixture-operator", "--reason", "fixture release", "--harness", f.harness,
      ], "ok", { evidence: (out) => expect(out.data.phase).toBe("declined") });
    }),
    refused: () => withFixture(() => makeLocalFixture("nav-store-composite-ref-"), (f) => {
      proveOutcome(f, "store.composite-abandon", [
        "store", "composite-abandon", "--operation", randomUUID(), "--operator", "fixture-operator", "--reason", "fixture release", "--harness", f.harness,
      ], "refused", { code: "execution.composite-not-found" });
    }),
  },
  {
    id: "store.collaboration.restore",
    ok: () => withFixture(() => makeLocalFixture("nav-collab-restore-ok-"), (f) => {
      const backup = path.join(f.root, "backup.json");
      expect(f.run(["store", "backup", "--out", backup, "--harness", f.harness]).status).toBe(0);
      removeCollaborationDatabases(f.home);
      const attestation = writeJsonFile(path.join(f.root, "attestation.json"), activationAttestation());
      proveOutcome(f, "store.collaboration.restore", [
        "store", "collaboration", "restore", "--harness", f.harness, "--backup", backup, "--operator", "fixture-operator", "--attestation", attestation,
      ], "ok", { evidence: (out) => expect(out.data.authority).toMatchObject({ state: "active" }) });
    }),
    refused: () => withFixture(() => makeLocalFixture("nav-collab-restore-ref-"), (f) => {
      const backup = path.join(f.root, "backup.json");
      expect(f.run(["store", "backup", "--out", backup, "--harness", f.harness]).status).toBe(0);
      const tampered = JSON.parse(readFileSync(backup, "utf8")) as Record<string, any>;
      tampered.collaboration.authority.revision += 1;
      const tamperedPath = writeJsonFile(path.join(path.dirname(backup), "tampered-backup.json"), tampered);
      const attestation = writeJsonFile(path.join(f.root, "attestation.json"), activationAttestation());
      proveOutcome(f, "store.collaboration.restore", [
        "store", "collaboration", "restore", "--harness", f.harness, "--backup", tamperedPath, "--operator", "fixture-operator", "--attestation", attestation,
      ], "refused", { slots: f.recoveryFacts() });
    }),
  },
  {
    id: "store.collaboration.adopt",
    ok: () => withFixture(() => makeLocalFixture("nav-collab-adopt-ok-"), (f) => {
      proveOutcome(f, "store.collaboration.adopt", ["store", "collaboration", "adopt", "--harness", f.harness], "ok", {
        evidence: (out) => expect(out.data.authority).toMatchObject({ storeId: expect.any(String) }),
      });
    }),
    refused: () => withFixture(() => makeLocalFixture("nav-collab-adopt-ref-"), (f) => {
      proveOutcome(f, "store.collaboration.adopt", [
        "store", "collaboration", "adopt", "--harness", f.harness, "--expect-store", "wrong-store-id",
      ], "refused", { code: "collaboration.stale-binding" });
    }),
  },
  {
    id: "store.collaboration.bind",
    ok: () => withFixture(() => makeIssueSyncFixture("nav-collab-bind-ok-", { bound: false }), (f) => {
      proveOutcome(f, "store.collaboration.bind", [
        "store", "collaboration", "bind", "--provider", "linear", "--remote-project", "Remote", "--operation", "op-bind-ok", "--harness", f.harness,
      ], "ok", { evidence: (out) => expect(out.data).toMatchObject({ provider: "linear", changed: true }) });
    }),
    refused: () => withFixture(() => makeLocalFixture("nav-collab-bind-ref-"), (f) => {
      proveOutcome(f, "store.collaboration.bind", [
        "store", "collaboration", "bind", "--provider", "linear", "--remote-project", "Remote", "--operation", "op-bind-ref", "--harness", f.harness,
      ], "refused", { code: "linear.provider-disabled" });
    }),
  },
  {
    id: "store.collaboration.show",
    ok: () => withFixture(() => makeLocalFixture("nav-collab-show-ok-"), (f) => {
      proveOutcome(f, "store.collaboration.show", ["store", "collaboration", "show", "--harness", f.harness], "ok", {
        evidence: (out) => expect(out.data.mode).toBe("local"),
      });
    }),
    refused: () => withFixture(() => makeRemoteFixture("nav-collab-show-ref-", { publish: false }), (f) => {
      proveOutcome(f, "store.collaboration.show", ["store", "collaboration", "show", "--harness", f.harness], "refused", {
        slots: remoteSlots(f),
      });
    }),
  },
  {
    id: "store.collaboration.migrate-export",
    ok: () => withFixture(() => makeExportFixture("nav-migrate-export-ok-"), (f) => {
      proveOutcome(f, "store.collaboration.migrate-export", [
        "store", "collaboration", "migrate-export", "--harness", f.harness, "--migration-id", randomUUID(), "--out", f.outPath,
      ], "ok", {
        evidence: (out) => {
          expect(typeof out.data.manifestDigest).toBe("string");
          expect(existsSync(f.outPath)).toBe(true);
        },
      });
    }),
    refused: () => withFixture(() => makeExportFixture("nav-migrate-export-ref-"), (f) => {
      writeFileSync(f.outPath, "already present\n");
      proveOutcome(f, "store.collaboration.migrate-export", [
        "store", "collaboration", "migrate-export", "--harness", f.harness, "--migration-id", randomUUID(), "--out", f.outPath,
      ], "refused", { code: "migration.output-exists" });
    }),
  },
  {
    id: "store.collaboration.withdraw",
    ok: () => withFixture(() => makeWithdrawFixture("nav-withdraw-ok-"), (f) => {
      git(f.bare, ["update-ref", "-d", "refs/heads/mstar-collaboration-authority"]);
      const out = path.join(f.root, "withdrawal.json");
      proveOutcome(f, "store.collaboration.withdraw", [
        "store", "collaboration", "withdraw", "--harness", f.harness, "--operator", "fixture-operator", "--reason", "left selector", "--out", out,
      ], "ok", {
        evidence: (output) => {
          expect(output.data.observation).toMatchObject({ state: "withdrawn" });
          expect(existsSync(out)).toBe(true);
        },
      });
    }),
    refused: () => withFixture(() => makeWithdrawFixture("nav-withdraw-ref-"), (f) => {
      const out = path.join(f.root, "withdrawal.json");
      proveOutcome(f, "store.collaboration.withdraw", [
        "store", "collaboration", "withdraw", "--harness", f.harness, "--operator", "fixture-operator", "--reason", "left selector", "--out", out,
      ], "refused", { code: "collaboration.withdrawal-refused" });
      expect(existsSync(out)).toBe(false);
    }),
  },
  {
    id: "store.collaboration.remote.status",
    ok: () => withFixture(() => boundObservedRemote("nav-remote-status-ok-"), (f) => {
      proveOutcome(f, "store.collaboration.remote.status", [...REMOTE_PREFIX, "status", "--harness", f.harness], "ok", {
        evidence: (out) => expect(out.data.binding).toMatchObject({ state: "bound" }),
      });
    }),
    refused: () => withFixture(() => makeRemoteFixture("nav-remote-status-ref-", { publish: false }), (f) => {
      proveOutcome(f, "store.collaboration.remote.status", [...REMOTE_PREFIX, "status", "--harness", f.harness], "refused", {
        slots: remoteSlots(f),
      });
    }),
  },
  {
    id: "store.collaboration.remote.bind",
    ok: () => withFixture(() => makeRemoteFixture("nav-remote-bind-ok-"), (f) => {
      const input = f.writeJson("bind", { version: 1, selectorCommit: f.commit, generation: f.generation, checks: [f.check] });
      proveOutcome(f, "store.collaboration.remote.bind", [...REMOTE_PREFIX, "bind", "--harness", f.harness, "--input", input], "ok", {
        evidence: (out) => expect(out.data.binding).toMatchObject({ state: "active" }),
      });
    }),
    refused: () => withFixture(() => makeRemoteFixture("nav-remote-bind-ref-"), (f) => {
      const input = f.writeJson("bind", { version: 1, selectorCommit: f.commit, generation: f.generation, checks: [] });
      proveOutcome(f, "store.collaboration.remote.bind", [...REMOTE_PREFIX, "bind", "--harness", f.harness, "--input", input], "refused", {
        slots: remoteSlots(f),
      });
    }),
  },
  {
    id: "store.collaboration.remote.observe",
    ok: () => withFixture(() => makeRemoteFixture("nav-remote-observe-ok-"), (f) => {
      f.bindSetup();
      const input = f.writeJson("observe", {
        version: 1,
        selectorCommit: f.commit,
        generation: f.generation,
        check: f.check,
        expectRevision: 0,
        snapshot: {
          asOf: new Date(Date.now() - 5_000).toISOString(),
          coverage: { kind: "complete" },
          project: { head: ["1".repeat(64)], binding: f.scope, milestones: [] },
          issues: [],
        },
      });
      proveOutcome(f, "store.collaboration.remote.observe", [...REMOTE_PREFIX, "observe", "--harness", f.harness, "--input", input], "ok", {
        evidence: (out) => expect(out.data.revision).toBe(1),
      });
    }),
    refused: () => withFixture(() => makeRemoteFixture("nav-remote-observe-ref-"), (f) => {
      f.bindSetup();
      const input = f.writeJson("observe", {
        version: 1, selectorCommit: f.commit, generation: f.generation, check: { ...f.check, outcome: { kind: "denied" } }, expectRevision: 0, snapshot: null,
      });
      proveOutcome(f, "store.collaboration.remote.observe", [...REMOTE_PREFIX, "observe", "--harness", f.harness, "--input", input], "refused", {
        code: "remote.denied", slots: remoteSlots(f),
      });
    }),
  },
  {
    id: "store.collaboration.remote.adopt-issue",
    ok: () => withFixture(() => boundObservedRemote("nav-remote-adopt-ok-"), (f) => {
      const operation = randomUUID();
      const input = f.writeJson("adopt", ADOPTION_DOCUMENT(new Date(Date.now() - 10_000).toISOString()));
      proveOutcome(f, "store.collaboration.remote.adopt-issue", [
        ...REMOTE_PREFIX, "adopt-issue", "--harness", f.harness, "--issue", REMOTE_IDS.providerIssueId, "--operation", operation, "--input", input,
      ], "ok", { evidence: (out) => expect(out.data).toMatchObject({ operationId: operation, state: "enqueued" }) });
    }),
    refused: () => withFixture(() => boundObservedRemote("nav-remote-adopt-ref-"), (f) => {
      const input = f.writeJson("adopt", ADOPTION_DOCUMENT(new Date(Date.now() - 10_000).toISOString()));
      proveOutcome(f, "store.collaboration.remote.adopt-issue", [
        ...REMOTE_PREFIX, "adopt-issue", "--harness", f.harness, "--issue", "88888888-8888-4888-8888-888888888888", "--operation", randomUUID(), "--input", input,
      ], "refused", { slots: remoteSlots(f) });
    }),
  },
  {
    id: "store.collaboration.remote.migrate-admit",
    ok: () => withRemoteAndExport("nav-remote-migrate-admit-ok-", (remote, local) => {
      proveOutcome(remote, "store.collaboration.remote.migrate-admit", [
        ...REMOTE_PREFIX, "migrate-admit", "--harness", remote.harness, "--input", exportManifest(local), "--from", "0",
      ], "ok", { evidence: (out) => expect(out.data.kind).toBe("admitted") });
    }),
    refused: () => withRemoteAndExport("nav-remote-migrate-admit-ref-", (remote, local) => {
      const manifest = exportManifest(local);
      const document = JSON.parse(readFileSync(manifest, "utf8")) as Record<string, any>;
      document.migrationId = "not-a-uuid";
      const changed = writeJsonFile(path.join(remote.root, "changed-manifest.json"), document);
      proveOutcome(remote, "store.collaboration.remote.migrate-admit", [
        ...REMOTE_PREFIX, "migrate-admit", "--harness", remote.harness, "--input", changed, "--from", "0",
      ], "refused", { code: "remote.input-invalid", slots: remoteSlots(remote, () => ({ "<input>": manifest })) });
    }),
  },
  {
    id: "store.collaboration.remote.migrate-dispatch",
    ok: () => withRemoteAndExport("nav-remote-migrate-dispatch-ok-", (remote, local) => {
      const { permit } = admitAndDispatchMigration(remote, local);
      expect(permit.kind).toBe("permit");
    }),
    refused: () => withFixture(() => boundObservedRemote("nav-remote-migrate-dispatch-ref-"), (remote) => {
      proveOutcome(remote, "store.collaboration.remote.migrate-dispatch", [
        ...REMOTE_PREFIX, "migrate-dispatch", "--harness", remote.harness, "--operation", randomUUID(),
      ], "refused", { slots: remoteSlots(remote) });
    }),
  },
  {
    id: "store.collaboration.remote.migrate-receipt",
    ok: () => withRemoteAndExport("nav-remote-migrate-receipt-ok-", (remote, local) => {
      const { admission, permit } = admitAndDispatchMigration(remote, local);
      const request = permit.frozenRequest as Record<string, any>;
      const binding = request.binding as Record<string, any>;
      const change = request.event.change as Record<string, any>;
      const recordId = randomUUID();
      const input = remote.writeJson("batch-receipt", {
        version: 1,
        batchId: admission.batchId,
        attemptId: admission.attemptId,
        receipts: [{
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
        }],
      });
      proveOutcome(remote, "store.collaboration.remote.migrate-receipt", [
        ...REMOTE_PREFIX, "migrate-receipt", "--harness", remote.harness, "--input", input,
      ], "ok", { evidence: (out) => expect(out.data.baseInvalidated).toBe(true) });
    }),
    refused: () => withRemoteAndExport("nav-remote-migrate-receipt-ref-", (remote, local) => {
      const { admission, permit } = admitAndDispatchMigration(remote, local);
      const binding = (permit.frozenRequest as Record<string, any>).binding as Record<string, any>;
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
        ...REMOTE_PREFIX, "migrate-receipt", "--harness", remote.harness, "--input", input,
      ], "refused", { slots: remoteSlots(remote) });
    }),
  },
  {
    id: "store.collaboration.remote.outbox-pending",
    ok: () => withFixture(() => boundObservedRemote("nav-outbox-pending-ok-"), (f) => {
      const operation = randomUUID();
      expect(adoptEnqueue(f, operation).status).toBe("ok");
      proveOutcome(f, "store.collaboration.remote.outbox-pending", [...REMOTE_PREFIX, "outbox-pending", "--harness", f.harness], "ok", {
        evidence: (out) => expect((out.data.intents as Array<{ operationId: string }>).some((e) => e.operationId === operation)).toBe(true),
      });
    }),
    refused: () => withFixture(() => makeRemoteFixture("nav-outbox-pending-ref-", { publish: false }), (f) => {
      proveOutcome(f, "store.collaboration.remote.outbox-pending", [...REMOTE_PREFIX, "outbox-pending", "--harness", f.harness], "refused", {
        slots: remoteSlots(f),
      });
    }),
  },
  {
    id: "store.collaboration.remote.outbox-show",
    ok: () => withFixture(() => boundObservedRemote("nav-outbox-show-ok-"), (f) => {
      const operation = randomUUID();
      expect(adoptEnqueue(f, operation).status).toBe("ok");
      proveOutcome(f, "store.collaboration.remote.outbox-show", [...REMOTE_PREFIX, "outbox-show", "--harness", f.harness, "--operation", operation], "ok", {
        evidence: (out) => expect(out.data).toMatchObject({ operationId: operation, state: "enqueued" }),
      });
    }),
    refused: () => withFixture(() => boundObservedRemote("nav-outbox-show-ref-"), (f) => {
      proveOutcome(f, "store.collaboration.remote.outbox-show", [...REMOTE_PREFIX, "outbox-show", "--harness", f.harness, "--operation", randomUUID()], "refused", {
        code: "remote.intent-not-found", slots: remoteSlots(f),
      });
    }),
  },
  {
    id: "store.collaboration.remote.outbox-dispatch",
    ok: () => withFixture(() => boundObservedRemote("nav-outbox-dispatch-ok-"), (f) => {
      const operation = randomUUID();
      expect(adoptEnqueue(f, operation).status).toBe("ok");
      proveOutcome(f, "store.collaboration.remote.outbox-dispatch", [...REMOTE_PREFIX, "outbox-dispatch", "--harness", f.harness, "--operation", operation], "ok", {
        evidence: (out) => expect(out.data.kind).toBe("permit"),
      });
    }),
    refused: () => withFixture(() => boundObservedRemote("nav-outbox-dispatch-ref-"), (f) => {
      proveOutcome(f, "store.collaboration.remote.outbox-dispatch", [...REMOTE_PREFIX, "outbox-dispatch", "--harness", f.harness, "--operation", randomUUID()], "refused", {
        code: "remote.intent-not-found", slots: remoteSlots(f),
      });
    }),
  },
  {
    id: "store.collaboration.remote.outbox-receipt",
    ok: () => withFixture(() => boundObservedRemote("nav-outbox-receipt-ok-"), (f) => {
      const permit = enqueueAndDispatch(f, randomUUID());
      const input = f.writeJson("receipt", receiptDocument(permit, { kind: "unconfirmed", reason: "no-response" }));
      proveOutcome(f, "store.collaboration.remote.outbox-receipt", [...REMOTE_PREFIX, "outbox-receipt", "--harness", f.harness, "--input", input], "ok", {
        evidence: (out) => expect(out.data.state).toBe("unconfirmed"),
      });
    }),
    refused: () => withFixture(() => boundObservedRemote("nav-outbox-receipt-ref-"), (f) => {
      const permit = enqueueAndDispatch(f, randomUUID());
      const input = f.writeJson("bad-receipt", receiptDocument(permit, { kind: "unconfirmed", reason: "no-response" }, { requestHash: "0".repeat(64) }));
      proveOutcome(f, "store.collaboration.remote.outbox-receipt", [...REMOTE_PREFIX, "outbox-receipt", "--harness", f.harness, "--input", input], "refused", {
        slots: (argv) => f.recoveryFacts(recoveryDocumentKind(argv), { permit }),
      });
    }),
  },
  {
    id: "store.collaboration.remote.outbox-reconcile",
    ok: () => withFixture(() => boundObservedRemote("nav-outbox-reconcile-ok-"), (f) => {
      const permit = enqueueAndDispatch(f, randomUUID());
      const input = f.writeJson("reconcile", receiptDocument(permit, { kind: "unconfirmed", reason: "ambiguous" }));
      proveOutcome(f, "store.collaboration.remote.outbox-reconcile", [...REMOTE_PREFIX, "outbox-reconcile", "--harness", f.harness, "--input", input], "ok", {
        evidence: (out) => expect(out.data.state).toBe("unconfirmed"),
      });
    }),
    refused: () => withFixture(() => boundObservedRemote("nav-outbox-reconcile-ref-"), (f) => {
      const waitingOp = randomUUID();
      expect(adoptEnqueue(f, waitingOp).status).toBe("ok");
      const waiting = envelope(f.remote(["outbox-show", "--harness", f.harness, "--operation", waitingOp]).stdout).data as Record<string, any>;
      const input = f.writeJson("undispatched-reconcile", {
        version: 1,
        selectorCommit: waiting.binding.selectorCommit,
        generation: waiting.generation,
        operationId: waitingOp,
        attemptId: randomUUID(),
        requestHash: waiting.requestHash,
        observedAt: new Date().toISOString(),
        outcome: { kind: "unconfirmed", reason: "no-response" },
      });
      proveOutcome(f, "store.collaboration.remote.outbox-reconcile", [...REMOTE_PREFIX, "outbox-reconcile", "--harness", f.harness, "--input", input], "refused", {
        code: "remote.dispatch-refused", slots: remoteSlots(f),
      });
    }),
  },
  {
    id: "store.collaboration.remote.outbox-resolve",
    ok: () => withFixture(() => boundObservedRemote("nav-outbox-resolve-ok-"), (f) => {
      const conflicted = randomUUID();
      const permit = enqueueAndDispatch(f, conflicted);
      const frozen = permit.frozenRequest.event;
      const competing = { ...frozen, operationId: randomUUID() };
      const head = remoteEventHead(competing);
      const conflictInput = f.writeJson("conflict-receipt", receiptDocument(permit, {
        kind: "conflict",
        expectedHeads: permit.frozenRequest.expectedHeads,
        observedHeads: [head],
        observedRecords: [{ identity: { ...f.scope, issueId: REMOTE_IDS.providerIssueId }, recordId: randomUUID(), event: competing }],
      }));
      expect(envelope(f.remote(["outbox-receipt", "--harness", f.harness, "--input", conflictInput]).stdout).data).toMatchObject({ state: "conflict" });
      if (frozen.change.kind === "repository-replace") throw new Error("fixture: an issue adoption does not freeze a repository replacement");
      const resolutionOp = randomUUID();
      const resolutionInput = f.writeJson("resolution", {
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
      proveOutcome(f, "store.collaboration.remote.outbox-resolve", [
        ...REMOTE_PREFIX, "outbox-resolve", "--harness", f.harness, "--operation", conflicted, "--input", resolutionInput,
      ], "ok", { evidence: (out) => expect(out.data).toMatchObject({ operationId: resolutionOp, state: "enqueued" }) });
    }),
    refused: () => withFixture(() => boundObservedRemote("nav-outbox-resolve-ref-"), (f) => {
      const operation = randomUUID();
      const permit = enqueueAndDispatch(f, operation);
      const resolutionInput = f.writeJson("bad-resolution", {
        operationId: operation,
        operator: "fixture-operator",
        reason: "a resolution must name a new operation id",
        event: { ...permit.frozenRequest.event, parents: permit.frozenRequest.expectedHeads },
      });
      proveOutcome(f, "store.collaboration.remote.outbox-resolve", [
        ...REMOTE_PREFIX, "outbox-resolve", "--harness", f.harness, "--operation", operation, "--input", resolutionInput,
      ], "refused", { code: "remote.operation-conflict", slots: remoteSlots(f) });
    }),
  },
  {
    id: "store.collaboration.remote.outbox-abandon",
    ok: () => withFixture(() => boundObservedRemote("nav-outbox-abandon-ok-"), (f) => {
      const operation = randomUUID();
      expect(adoptEnqueue(f, operation).status).toBe("ok");
      proveOutcome(f, "store.collaboration.remote.outbox-abandon", [
        ...REMOTE_PREFIX, "outbox-abandon", "--harness", f.harness, "--operation", operation, "--reason", "fixture abandonment",
      ], "ok", { evidence: (out) => expect(out.data.state).toBe("abandoned") });
    }),
    refused: () => withFixture(() => boundObservedRemote("nav-outbox-abandon-ref-"), (f) => {
      proveOutcome(f, "store.collaboration.remote.outbox-abandon", [
        ...REMOTE_PREFIX, "outbox-abandon", "--harness", f.harness, "--operation", randomUUID(), "--reason", "fixture abandonment",
      ], "refused", { slots: remoteSlots(f) });
    }),
  },
];

function requiredProbeOutcome(expectedId: string): CommandEnvelope {
  if (lastOutcome === undefined || lastProvenId !== expectedId) {
    throw new Error(`${expectedId}: probe returned without proving its own command outcome`);
  }
  // see docs/specs/architecture/agent-navigation.md — satisfy shared Probe return type after checking envelope above.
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
