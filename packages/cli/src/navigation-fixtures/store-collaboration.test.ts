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
  "store.collaboration.withdraw",
  "store.collaboration.remote.status",
  "store.collaboration.remote.bind",
  "store.collaboration.remote.observe",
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
  providerIssueId: "77777777-7777-4777-8777-777777777777",
} as const;

const REMOTE_PROJECT = {
  provider: "linear",
  workspaceId: REMOTE_IDS.workspaceId,
  teamId: REMOTE_IDS.teamId,
  projectId: REMOTE_IDS.providerProjectId,
} as const;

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
        "--workspace-id", REMOTE_IDS.workspaceId,
        "--team-id", REMOTE_IDS.teamId,
        "--project-id", REMOTE_IDS.providerProjectId,
        "--operation", "op-bind", "--harness", fixture.harness,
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

function recoveryDocumentKind(argv: readonly string[]): "bind" | "observe" {
  return argv.includes("observe") ? "observe" : "bind";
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
  recoveryFacts(kind?: "bind" | "observe"): Record<string, string>;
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
    checkedAt: new Date(Date.now() - 1_000).toISOString(),
    outcome: {
      kind: "verified",
      readerId: "reader-one",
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
    project: { binding: scope, milestones: [] },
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
    recoveryFacts: (kind = "bind") => {
      const storeId = readBindingStoreId(setup.harness) ?? "";
      const freshCheck = { ...check, checkedAt: new Date().toISOString() };
      const document = ((): unknown => {
        if (kind === "bind") return { version: 1, selectorCommit: setup.commit, generation, checks: [freshCheck] };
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
      })();
      return {
        "<input>": writeJson(`recovery-${kind}`, document),
        "<harness>": setup.harness,
        "<store-id>": storeId,
        "<provider-issue-id>": REMOTE_IDS.providerIssueId,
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

const remoteSlots = (f: RemoteFixture) =>
  (argv: readonly string[]) => f.recoveryFacts(recoveryDocumentKind(argv));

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
        "store", "collaboration", "bind", "--provider", "linear",
        "--workspace-id", REMOTE_IDS.workspaceId,
        "--team-id", REMOTE_IDS.teamId,
        "--project-id", REMOTE_IDS.providerProjectId,
        "--operation", "op-bind-ok", "--harness", f.harness,
      ], "ok", { evidence: (out) => expect(out.data).toMatchObject({ provider: "linear", changed: true }) });
    }),
    refused: () => withFixture(() => makeIssueSyncFixture("nav-collab-bind-ref-", { bound: false }), (f) => {
      const first = f.run([
        "store", "collaboration", "bind", "--provider", "linear",
        "--workspace-id", REMOTE_IDS.workspaceId,
        "--team-id", REMOTE_IDS.teamId,
        "--project-id", REMOTE_IDS.providerProjectId,
        "--operation", "op-bind-first", "--harness", f.harness,
      ]);
      if (envelope(first.stdout).status !== "ok") throw new Error(`fixture bind refused: ${first.stdout}`);
      proveOutcome(f, "store.collaboration.bind", [
        "store", "collaboration", "bind", "--provider", "linear",
        "--workspace-id", REMOTE_IDS.workspaceId,
        "--team-id", REMOTE_IDS.teamId,
        "--project-id", "44444444-4444-4444-8444-444444444444",
        "--operation", "op-bind-ref", "--harness", f.harness,
      ], "refused", { code: "linear.rebind-refused" });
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
          project: { binding: f.scope, milestones: [] },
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
