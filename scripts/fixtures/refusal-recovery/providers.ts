/**
 * Offline refusal/recovery drivers for the provider, collaboration and remote
 * guards. Every driver builds its own isolated repositories and home under the
 * matrix scratch directory, reaches the refusal through the real CLI or engine
 * operation, and returns the facts the registered recovery argv needs. No live
 * network is touched; the only provider substitute is the narrow `gh` stub the
 * two PR drivers install on PATH.
 *
 * The self-check runs the table with its own recovery argv when executed
 * directly: `bun scripts/fixtures/refusal-recovery/providers.ts`.
 */
import { execFileSync } from "node:child_process";
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import {
  completeSnapshot,
  positiveCheck,
  REMOTE_IDS,
  submission,
} from "../../../packages/engine/src/remote-scope.fixture.js";
import { readHarnessVersion } from "../../../packages/engine/src/kernel/core.js";
import { initializeStore, openStore } from "../../../packages/engine/src/kernel/store-db.js";
import { acquireRun, releaseRun } from "../../../packages/engine/src/domains/issue/issue-sync.js";
import { REFUSAL_RECOVERIES } from "../../../packages/engine/src/kernel/refusal-recovery.js";
import { remoteEventHead } from "../../../packages/engine/src/domains/collaboration/index.js";
import { recoveryArgv } from "../../../packages/commands/src/refusal-recovery.js";
import { clearDeferredFenceBlocker, createHistoricalCombinedSourceSchema } from "./combined-source.fixture.js";

type Envelope = {
  status: string;
  code?: string;
  message?: string;
  details?: Record<string, unknown>;
  data?: Record<string, unknown>;
  [key: string]: unknown;
};

type Observation = Readonly<{
  carrier: Envelope;
  seen: boolean;
  facts: Record<string, string>;
  cleared: () => boolean;
  env?: Record<string, string>;
}>;

type FixtureState = Readonly<{
  root: string;
  harness: string;
  context: unknown;
  scratch: string;
  workflowId: string;
}>;

type Driver = (state: FixtureState) => Promise<Observation>;

const REPO_ROOT = resolve(import.meta.dir, "../../..");
const CLI_ENTRY = join(REPO_ROOT, "packages/cli/src/index.ts");
const GIT_ENV = { GIT_CONFIG_COUNT: "1", GIT_CONFIG_KEY_0: "commit.gpgsign", GIT_CONFIG_VALUE_0: "false" };
const SCRUBBED = ["MSTAR_HARNESS_DIR", "MSTAR_CONTROL_ROOT", "MSTAR_EXECUTION_IDENTITY", "DSH_SESSION_ID", "SDD_DIR",
  "MSTAR_LEAF_SEAT", "DSH_MSTAR_LEAF_SEAT", "MSTAR_HOST_SESSION_ID", "MSTAR_RUN_ORIGIN"];

function baseEnv(home: string, extra: Record<string, string> = {}): Record<string, string> {
  const env: Record<string, string> = {};
  for (const [key, value] of Object.entries(process.env)) {
    if (value === undefined || SCRUBBED.includes(key)) continue;
    env[key] = value;
  }
  return {
    ...env,
    HOME: home,
    GIT_CONFIG_NOSYSTEM: "1",
    GIT_CONFIG_GLOBAL: "/dev/null",
    GIT_TERMINAL_PROMPT: "0",
    ...GIT_ENV,
    ...extra,
  };
}

function git(cwd: string, args: readonly string[], env: Record<string, string>): string {
  return execFileSync("git", args, { cwd, env, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] }).trim();
}

/** see docs/specs/architecture/agent-navigation.md — Run the real CLI against one isolated checkout; never this repository's store. */
function cli(cwd: string, args: readonly string[], env: Record<string, string>): Envelope {
  try {
    const stdout = execFileSync(process.execPath, [CLI_ENTRY, ...args], {
      cwd, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"], env,
    });
    return JSON.parse(stdout) as Envelope;
  } catch (error) {
    const failed = error as { stdout?: string; stderr?: string };
    if (failed.stdout === undefined || failed.stdout.trim() === "") {
      throw new Error(`cli ${args.join(" ")} failed without a JSON envelope: ${failed.stderr ?? String(error)}`);
    }
    return JSON.parse(failed.stdout) as Envelope;
  }
}

type Workspace = Readonly<{
  base: string;
  home: string;
  repo: string;
  harness: string;
  env: Record<string, string>;
  repoKey: string;
}>;

function workspace(scratch: string, label: string, mstarc: string, owner = "acme"): Workspace {
  const base = realpathSync(mkdtempSync(join(scratch, `${label}-`)));
  const home = join(base, "home");
  mkdirSync(home, { recursive: true });
  const env = baseEnv(home);
  const visual = join(base, "repo");
  mkdirSync(visual, { recursive: true });
  git(visual, ["init", "-q", "-b", "main"], env);
  git(visual, ["config", "user.name", "Provider Fixture"], env);
  git(visual, ["config", "user.email", "provider-fixture@example.test"], env);
  const slug = `${label}-${base.split(/[^a-zA-Z0-9]/).filter(Boolean).pop() ?? "x"}`.toLowerCase();
  const repoKey = `github.com/${owner}/${slug}`;
  git(visual, ["remote", "add", "origin", `https://${repoKey}.git`], env);
  writeFileSync(join(visual, ".mstarc"), mstarc);
  const harness = join(visual, ".mstar");
  mkdirSync(harness, { recursive: true });
  return { base, home, repo: visual, harness, env, repoKey };
}

function writeJson(dir: string, name: string, value: unknown): string {
  mkdirSync(dir, { recursive: true });
  const path = join(dir, `${name}-${Math.random().toString(36).slice(2, 8)}.json`);
  writeFileSync(path, `${JSON.stringify(value)}\n`);
  return path;
}

/** see docs/specs/architecture/agent-navigation.md — A local/mirror repository with the collaboration store and authority initialized. */
function initializedWorkspace(
  scratch: string,
  label: string,
  mode: "local" | "mirror",
): Workspace & { storeId: string } {
  const linear = mode === "mirror"
    ? "[linear]\nenabled=true\nmode=mirror\nworkspace=acme\nteam=ENG\n"
    : "";
  const mstarc = `${linear}[collaboration]\nmode=${mode}\n`;
  const space = workspace(scratch, label, mstarc);
  const init = cli(space.repo, ["store", "init", "--harness", space.harness], space.env);
  if (init.status !== "ok") throw new Error(`fixture: store init refused: ${init.code} ${init.message ?? ""}`);
  const collaboration = init.data?.collaboration as Record<string, unknown> | undefined;
  const storeId = typeof collaboration?.storeId === "string" ? collaboration.storeId : "";
  return { ...space, storeId };
}

// see docs/specs/architecture/agent-navigation.md — remote fixture section

type RemoteFixture = {
  space: Workspace;
  repoKey: string;
  origin: string;
  bare: string;
  commit: string;
  check(overrides?: Record<string, unknown>): Record<string, unknown>;
  bindDocument(check?: Record<string, unknown>): Record<string, unknown>;
  observeDocument(check: Record<string, unknown>, expectRevision: number): Record<string, unknown>;
  path(name: string, value: unknown): string;
  dispose(): void;
};

let remoteSequence = 0;

function remoteFixture(scratch: string, label: string): RemoteFixture {
  const root = realpathSync(mkdtempSync(join(scratch, `remote-${label}-`)));
  const home = join(root, "home");
  mkdirSync(home, { recursive: true });
  const env = baseEnv(home);
  const slug = `${label}-${String(remoteSequence++)}-${String(Date.now())}`;
  const repoKey = `github.com/remote-fixture/${slug}`;
  const origin = `https://${repoKey}.git`;
  const bare = join(root, "origin.git");
  git(root, ["init", "-q", "--bare", bare], env);
  const publisher = join(root, "publisher");
  mkdirSync(publisher, { recursive: true });
  git(publisher, ["init", "-q", "-b", "main"], env);
  git(publisher, ["config", "user.name", "Selector Fixture"], env);
  git(publisher, ["config", "user.email", "selector@example.test"], env);
  writeFileSync(join(publisher, "authority.json"), `${JSON.stringify({
    version: 1,
    repoKey,
    generation: 3,
    mode: "remote",
    phase: "active",
    projects: [{
      localProjectId: REMOTE_IDS.projectId,
      provider: "linear",
      workspaceId: REMOTE_IDS.workspaceId,
      teamId: REMOTE_IDS.teamId,
      projectId: REMOTE_IDS.providerProjectId,
      journalIssueId: REMOTE_IDS.journalIssueId,
      writerId: REMOTE_IDS.writerId,
    }],
    previous: null,
    cutover: null,
  })}\n`);
  git(publisher, ["add", "authority.json"], env);
  git(publisher, ["commit", "-q", "-m", "publish selector"], env);
  git(publisher, ["push", "-q", "--force", bare, "HEAD:refs/heads/mstar-collaboration-authority"], env);
  const commit = git(publisher, ["rev-parse", "HEAD"], env);
  const repo = join(root, "repo");
  mkdirSync(repo, { recursive: true });
  git(repo, ["init", "-q", "-b", "main"], env);
  git(repo, ["config", "user.name", "Remote Fixture"], env);
  git(repo, ["config", "user.email", "remote-fixture@example.test"], env);
  git(repo, ["remote", "add", "origin", origin], env);
  git(repo, ["config", `url.${bare}.insteadOf`, origin], env);
  writeFileSync(join(repo, ".mstarc"), "[collaboration]\nmode=remote\n");
  const harness = join(repo, ".mstar");
  mkdirSync(harness, { recursive: true });
  const space: Workspace = { base: root, home, repo, harness, env, repoKey };
  const check = (overrides: Record<string, unknown> = {}): Record<string, unknown> => ({
    ...positiveCheck(),
    checkedAt: new Date(Date.now() - 1_000).toISOString(),
    ...overrides,
  });
  const bindDocument = (scope = check()): Record<string, unknown> => ({
    version: 1,
    selectorCommit: commit,
    generation: 3,
    checks: [scope],
  });
  const observeDocument = (scope: Record<string, unknown>, expectRevision: number): Record<string, unknown> => {
    const base = submission(commit, scope as never, null, expectRevision);
    const checkAt = typeof scope.checkedAt === "string" ? scope.checkedAt : new Date().toISOString();
    return {
      ...base,
      snapshot: { ...completeSnapshot(scope as never), asOf: new Date(Date.parse(checkAt) - 5_000).toISOString() },
    };
  };
  let seq = 0;
  const path = (name: string, value: unknown): string => {
    const target = join(root, `${name}-${String(seq++)}.json`);
    writeFileSync(target, `${JSON.stringify(value)}\n`);
    return target;
  };
  return { space, repoKey, origin, bare, commit, check, bindDocument, observeDocument, path, dispose: () => rmSync(root, { recursive: true, force: true }) };
}

function bindPositive(fixture: RemoteFixture): Envelope {
  const bindDoc = fixture.path("bind", fixture.bindDocument());
  return cli(fixture.space.repo, ["store", "collaboration", "remote", "bind", "--input", bindDoc, "--harness", fixture.space.harness], fixture.space.env);
}

function initRemote(fixture: RemoteFixture): Envelope {
  return cli(fixture.space.repo, ["store", "init", "--harness", fixture.space.harness], fixture.space.env);
}

function bindRecoveryDriver(
  code: "remote.denied" | "remote.revoked" | "remote.scope-mismatch" | "remote.input-invalid",
  label: string,
): Driver {
  return async (state) => {
    const fixture = remoteFixture(state.scratch, `bind-${label}`);
    try {
      let badDoc: unknown;
      if (code === "remote.input-invalid") {
        badDoc = { version: 1 };
      } else if (code === "remote.denied" || code === "remote.revoked") {
        badDoc = fixture.bindDocument(fixture.check({ outcome: { kind: label } }));
      } else {
        badDoc = fixture.bindDocument(fixture.check({ scope: { ...positiveCheck().scope, teamId: REMOTE_IDS.teamId, projectId: "99999999-9999-4999-8999-999999999999" } }));
      }
      const badPath = fixture.path("bad-bind", badDoc);
      const carrier = cli(fixture.space.repo, ["store", "collaboration", "remote", "bind", "--input", badPath, "--harness", fixture.space.harness], fixture.space.env);
      const good = fixture.path("good-bind", fixture.bindDocument());
      const env = { ...fixture.space.env };
      return {
        carrier,
        seen: carrier.status === "refused" && carrier.code === code,
        facts: { "<input>": good, "<harness>": fixture.space.harness },
        env,
        cleared: () => {
          const status = cli(fixture.space.repo, ["store", "collaboration", "remote", "status", "--harness", fixture.space.harness], fixture.space.env);
          const binding = status.data?.binding as Record<string, unknown> | undefined;
          return status.status === "ok" && binding?.state === "bound";
        },
      };
    } finally {
      // The driver returns before cleanup through `cleared`; keep the tree for see docs/specs/architecture/agent-navigation.md
      // the matrix row and let the generator release the scratch root.
    }
  };
}

// see docs/specs/architecture/agent-navigation.md — workspace fixture section

function mirrorSetup(scratch: string, label: string): Workspace & { storeId: string } {
  return initializedWorkspace(scratch, label, "mirror");
}

function captureIssue(space: Workspace, title: string, operationId: string): Envelope {
  return cli(space.repo, [
    "issue", "add", "--project", "p", "--actor", "project-manager", "--operation-id", operationId,
    "--payload", JSON.stringify({
      projectId: "p", title, kind: "bug", severity: "high", impact: "impact", acceptance: "acceptance",
      sourceIdentity: `review/${operationId}`, rootCauseKey: `root-${operationId}`, acceptanceKey: `accept-${operationId}`,
      occurrenceKey: `occ-${operationId}`, sourceKind: "review", location: "src/a.ts", observedBehavior: "bad",
      evidence: ["fixture"], discoveredAt: "2026-11-21T00:00:00.000Z",
    }),
    "--harness", space.harness,
  ], space.env);
}

function registerAndBind(space: Workspace): void {
  const registered = cli(space.repo, ["project", "register", "--project", "p", "--title", "Mirror", "--operation", "op-register", "--harness", space.harness], space.env);
  if (registered.status !== "ok") throw new Error(`fixture: project register refused: ${registered.code}`);
  const bound = cli(space.repo, ["project", "bind", "--project", "p", "--provider", "linear", "--remote-project", "Remote", "--operation", "op-bind", "--harness", space.harness], space.env);
  if (bound.status !== "ok") throw new Error(`fixture: project bind refused: ${bound.code}`);
}

// see docs/specs/architecture/agent-navigation.md — PRs fixture section

type StubState = { resolvedPr: number; head: string; base: string; unresolved: boolean; posted: number };

function ghStub(scratch: string, initial: Partial<StubState> = {}): { bin: string; statePath: string; read(): StubState; write(next: Partial<StubState>): void } {
  const dir = mkdtempSync(join(scratch, "pr-stub-"));
  const bin = join(dir, "bin");
  mkdirSync(bin, { recursive: true });
  const statePath = join(dir, "state.json");
  const state: StubState = { resolvedPr: 42, head: "1".repeat(40), base: "2".repeat(40), unresolved: true, posted: 0, ...initial };
  writeFileSync(statePath, JSON.stringify(state));
  const script = join(bin, "gh");
  writeFileSync(script, `#!/bin/sh
state="${statePath}"
resolvedPr=$(grep -o '"resolvedPr":[0-9]*' "$state" | cut -d: -f2)
head=$(grep -o '"head":"[0-9a-f]*"' "$state" | cut -d'"' -f4)
base=$(grep -o '"base":"[0-9a-f]*"' "$state" | cut -d'"' -f4)
unresolved=$(grep -q '"unresolved":true' "$state" && printf true || printf false)
if [ "$1" = "pr" ] && [ "$2" = "view" ]; then
  printf '{"url":"https://github.com/owner/repo/pull/%s","headRefOid":"%s","baseRefOid":"%s"}\\n' "$resolvedPr" "$head" "$base"
  exit 0
fi
if [ "$1" = "api" ] && [ "$2" = "graphql" ]; then
  if [ "$unresolved" = "true" ]; then
    printf '{"data":{"repository":{"pullRequest":{"headRefOid":"%s","reviewThreads":{"pageInfo":{"hasNextPage":false,"endCursor":null},"nodes":[{"id":"T1","isResolved":false,"isOutdated":false,"path":"src/a.ts","line":1,"comments":{"nodes":[{"author":{"login":"bot"},"body":"fix"}]}}]}}}}}\\n' "$head"
  else
    printf '{"data":{"repository":{"pullRequest":{"headRefOid":"%s","reviewThreads":{"pageInfo":{"hasNextPage":false,"endCursor":null},"nodes":[]}}}}}\\n' "$head"
  fi
  exit 0
fi
if [ "$1" = "api" ]; then
  case "$*" in
    *"/reviews?per_page="*) printf '[]\\n'; exit 0 ;;
    *"--method POST"*) printf '{"html_url":"https://github.com/owner/repo/pull/%s#review-1"}\\n' "$resolvedPr"; exit 0 ;;
  esac
  printf '{"html_url":"https://github.com/owner/repo/pull/%s#review-1"}\\n' "$resolvedPr"
  exit 0
fi
printf 'stub gh: unsupported argv %s\\n' "$*" >&2
exit 1
`);
  chmodSync(script, 0o755);
  return {
    bin,
    statePath,
    read: () => JSON.parse(readFileSync(statePath, "utf8")) as StubState,
    write: (next) => {
      const current = JSON.parse(readFileSync(statePath, "utf8")) as StubState;
      writeFileSync(statePath, JSON.stringify({ ...current, ...next }));
    },
  };
}

function withPath(env: Record<string, string>, bin: string): Record<string, string> {
  return { ...env, PATH: `${bin}:${env.PATH ?? ""}` };
}

// see docs/specs/architecture/agent-navigation.md — cutover fixture section

type CombinedWorkspace = Workspace & Readonly<{ storeId: string }>;

async function combinedWorkspace(
  scratch: string,
  label: string,
  options: { deferredFenceBlocker?: boolean } = {},
): Promise<CombinedWorkspace> {
  const space = workspace(scratch, label, "[collaboration]\nmode=local\n");
  const context = { harnessDir: space.harness, checkoutRoot: space.repo };
  const initialized = await initializeStore(context);
  const storeId = initialized.storeId;
  initialized.close();
  const handle = await openStore(context, "write");
  try {
    createHistoricalCombinedSourceSchema(handle.db, options);
  } finally {
    handle.close();
  }
  return { ...space, storeId };
}

async function cutoverAttestation(
  space: CombinedWorkspace,
  manifest: Record<string, unknown>,
): Promise<string> {
  const source = manifest.source as Record<string, unknown>;
  return writeJson(space.base, "cutover-attestation", {
    version: 1,
    attestedAt: "2026-11-21T00:00:00.000Z",
    operator: { actor: "ops-engineer", authorizationRef: "fixture cutover recovery" },
    consumers: [{
      entryId: "coordinator-fixture",
      kind: "coordinator",
      entrypoint: "/opt/mstar/omp/dist/index.js",
      runtime: "node",
      runtimeVersion: "99.0.0",
      version: readHarnessVersion(),
      current: true,
      disposition: "reloaded",
    }],
    stoppedSessions: [],
    cutover: {
      repoKey: String(manifest.repoKey ?? space.repoKey),
      mode: "local",
      controlRoot: space.harness,
      sourceStoreId: source.storeId,
      sourceEpoch: source.epoch,
      schemaVersion: source.schemaVersion,
      stoppedHandles: [{ kind: "process", id: "mstar-cli" }],
      allHandlesStopped: true,
    },
  });
}

// see docs/specs/architecture/agent-navigation.md — drivers fixture section

export function providerGuardDrivers(): Readonly<Record<string, Readonly<Record<string, Driver>>>> {
  return {
    "collaboration.backup-incomplete": {
      backup: async (state) => {
        const space = initializedWorkspace(state.scratch, "backup", "local");
        const occupied = join(space.base, "occupied-backup.json");
        writeFileSync(occupied, "{\"occupied\":true}\n");
        const carrier = cli(space.repo, ["store", "backup", "--out", occupied, "--harness", space.harness], space.env);
        const fresh = join(space.base, "fresh-backup.json");
        return {
          carrier,
          seen: carrier.status === "refused" && carrier.code === "collaboration.backup-incomplete",
          facts: { "<path>": fresh, "<harness>": space.harness },
          env: { HOME: space.home },
          cleared: () => {
            if (!existsSync(fresh)) return false;
            const manifest = JSON.parse(readFileSync(fresh, "utf8")) as { collaboration?: { authority?: { state?: string } } };
            return manifest.collaboration?.authority?.state === "active"
              && existsSync(`${fresh}.collaboration.db`)
              && !cli(space.repo, ["store", "backup", "--out", occupied, "--harness", space.harness], space.env).status.includes("ok");
          },
        };
      },
    },
    "collaboration.observation-stale": {
      observation: async (state) => {
        const fixture = remoteFixture(state.scratch, "observe");
        const bound = bindPositive(fixture);
        if (bound.status !== "ok") throw new Error(`fixture: remote bind refused: ${bound.code}`);
        const initialized = initRemote(fixture);
        if (initialized.status !== "ok") throw new Error(`fixture: remote init refused: ${initialized.code}`);
        const future = fixture.check({ checkedAt: new Date(Date.now() + 120_000).toISOString() });
        const bad = fixture.path("stale-observe", { ...fixture.observeDocument(future, 0), snapshot: null });
        const carrier = cli(fixture.space.repo, ["store", "collaboration", "remote", "observe", "--input", bad, "--harness", fixture.space.harness], fixture.space.env);
        const freshCheck = fixture.check();
        const good = fixture.path("fresh-observe", fixture.observeDocument(freshCheck, 0));
        return {
          carrier,
          seen: carrier.status === "refused" && carrier.code === "collaboration.observation-stale",
          facts: { "<input>": good, "<harness>": fixture.space.harness },
          env: { HOME: fixture.space.home },
          cleared: () => {
            const status = cli(fixture.space.repo, ["store", "collaboration", "remote", "status", "--harness", fixture.space.harness], fixture.space.env);
            const projects = status.data?.projects as Array<Record<string, unknown>> | undefined;
            return status.status === "ok" && projects?.[0]?.completeness === "complete";
          },
        };
      },
    },
    "collaboration.stale-binding": {
      binding: async (state) => {
        const origin = `https://github.com/acme/stale-binding-${String(Date.now())}-${Math.random().toString(36).slice(2, 7)}.git`;
        const make = (name: string): Workspace => {
          const base = realpathSync(mkdtempSync(join(state.scratch, `${name}-`)));
          const home = join(base, "home");
          mkdirSync(home, { recursive: true });
          const env = baseEnv(home);
          const repo = join(base, "repo");
          mkdirSync(repo, { recursive: true });
          git(repo, ["init", "-q", "-b", "main"], env);
          git(repo, ["config", "user.name", "Adopt Fixture"], env);
          git(repo, ["config", "user.email", "adopt@example.test"], env);
          git(repo, ["remote", "add", "origin", origin], env);
          writeFileSync(join(repo, ".mstarc"), "[collaboration]\nmode=local\n");
          const harness = join(repo, ".mstar");
          mkdirSync(harness, { recursive: true });
          return { base, home, repo, harness, env, repoKey: origin.replace(/^https:\/\//, "").replace(/\.git$/, "") };
        };
        // Both checkouts share a home and an origin, so they resolve one lane. see docs/specs/architecture/agent-navigation.md
        const first = make("first");
        const second = make("second");
        const secondEnv = { ...second.env, HOME: first.home };
        const published = cli(first.repo, ["store", "init", "--harness", first.harness], first.env);
        if (published.status !== "ok") throw new Error(`fixture: first store init refused: ${published.code}`);
        const storeId = String((published.data?.collaboration as Record<string, unknown> | undefined)?.storeId ?? "");
        const carrier = cli(second.repo, ["store", "init", "--harness", second.harness], secondEnv);
        return {
          carrier,
          seen: carrier.status === "refused" && carrier.code === "collaboration.stale-binding",
          // The registered adopt step names the absolute harness as <abs>.
          // see packages/commands/src/refusal-recovery.ts (collab.adopt)
          facts: { "<harness>": second.harness, "<abs>": second.harness, "<store-id>": storeId },
          env: { HOME: first.home },
          cleared: () => {
            const adopted = cli(second.repo, ["store", "collaboration", "adopt", "--harness", second.harness, "--expect-store", storeId], secondEnv);
            const retried = cli(second.repo, ["store", "init", "--harness", second.harness], secondEnv);
            return adopted.status === "ok" && retried.status === "ok";
          },
        };
      },
    },
    "remote.denied": { "remote-authority": bindRecoveryDriver("remote.denied", "denied") },
    "remote.revoked": { "remote-operation": bindRecoveryDriver("remote.revoked", "revoked") },
    "remote.scope-mismatch": { "remote-scope": bindRecoveryDriver("remote.scope-mismatch", "scope-mismatch") },
    "remote.input-invalid": { "remote-input": bindRecoveryDriver("remote.input-invalid", "input-invalid") },
    "remote.dispatch-refused": {
      "remote-dispatch": async (state) => {
        const fixture = remoteFixture(state.scratch, "dispatch");
        if (bindPositive(fixture).status !== "ok") throw new Error("fixture: bind failed");
        if (initRemote(fixture).status !== "ok") throw new Error("fixture: init failed");
        const freshCheck = fixture.check();
        const firstObserve = fixture.path("observe-1", fixture.observeDocument(freshCheck, 0));
        const observed = cli(fixture.space.repo, ["store", "collaboration", "remote", "observe", "--input", firstObserve, "--harness", fixture.space.harness], fixture.space.env);
        if (observed.status !== "ok") throw new Error(`fixture: observe failed: ${observed.code}`);
        const operation = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
        const adoption = {
          version: 1,
          kind: "new",
          capture: {
            kind: "bug", severity: "high", impact: "Adopt the native issue.", acceptance: "The adoption intent is frozen.",
            sourceIdentity: "review:dispatch", rootCauseKey: "dispatch.root", acceptanceKey: "dispatch.accept",
            occurrenceKey: `occ-${operation}`, sourceKind: "review", location: "providers.ts",
            observedBehavior: "Observed unmarked issue.", evidence: ["fixture"], discoveredAt: new Date().toISOString(),
          },
        };
        const adoptDoc = fixture.path("adopt", adoption);
        const adopted = cli(fixture.space.repo, [
          "store", "collaboration", "remote", "adopt-issue", "--harness", fixture.space.harness,
          "--project", REMOTE_IDS.projectId, "--issue", REMOTE_IDS.providerOnlyIssueId,
          "--operation", operation, "--input", adoptDoc,
        ], fixture.space.env);
        if (adopted.status !== "ok") throw new Error(`fixture: adopt refused: ${adopted.code} ${adopted.message ?? ""}`);
        const negative = fixture.check({ outcome: { kind: "denied" } });
        const badObserve = fixture.path("observe-negative", { ...fixture.observeDocument(negative, 1), check: negative, snapshot: null });
        const invalidated = cli(fixture.space.repo, ["store", "collaboration", "remote", "observe", "--input", badObserve, "--harness", fixture.space.harness], fixture.space.env);
        if (invalidated.status !== "refused" || invalidated.code !== "remote.denied") {
          throw new Error(`fixture: negative observe expected remote.denied, got ${invalidated.status} ${invalidated.code}`);
        }
        const carrier = cli(fixture.space.repo, ["store", "collaboration", "remote", "outbox-dispatch", "--operation", operation, "--harness", fixture.space.harness], fixture.space.env);
        const refreshedCheck = fixture.check();
        const refreshed = fixture.path("observe-fresh", fixture.observeDocument(refreshedCheck, 2));
        return {
          carrier,
          seen: carrier.status === "refused" && carrier.code === "remote.dispatch-refused",
          // The matrix prefers the carrier's own details; strip the fixture's internal state key
          // so the arm routes on the dispatch facts, not on a test harness field.
          // see packages/commands/src/refusal-recovery.ts (remote.observe-dispatch)
          routingDetails: { refused_verb: "outbox-dispatch", reviewed_resolution: false, base_unrecoverable: false },
          // An ordinary intent: only the observe step takes a document; dispatch takes none.
          // see packages/commands/src/refusal-recovery.ts (remote.observe-dispatch)
          facts: {
            "<operation-id>": operation,
            "<harness>": fixture.space.harness,
            // The arm routes on these; they mirror the carrier's own facts.
            // see packages/commands/src/refusal-recovery.ts (remote.observe-dispatch)
            refused_verb: "outbox-dispatch",
            reviewed_resolution: false,
          },
          inputs: [refreshed],
          env: { HOME: fixture.space.home },
          cleared: () => {
            const shown = cli(fixture.space.repo, ["store", "collaboration", "remote", "outbox-show", "--operation", operation, "--harness", fixture.space.harness], fixture.space.env);
            return shown.status === "ok" && shown.data?.state === "unconfirmed";
          },
        };
      },
    },
    "remote.intent-not-found": {
      "remote-intent": async (state) => {
        const fixture = remoteFixture(state.scratch, "intent");
        if (bindPositive(fixture).status !== "ok") throw new Error("fixture: bind failed");
        if (initRemote(fixture).status !== "ok") throw new Error("fixture: init failed");
        const check = fixture.check();
        const observeDoc = fixture.path("observe", fixture.observeDocument(check, 0));
        if (cli(fixture.space.repo, ["store", "collaboration", "remote", "observe", "--input", observeDoc, "--harness", fixture.space.harness], fixture.space.env).status !== "ok") {
          throw new Error("fixture: observe failed");
        }
        const unknown = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";
        const recorded = "dddddddd-dddd-4ddd-8ddd-dddddddddddd";
        const adoption = {
          version: 1,
          kind: "new",
          capture: {
            kind: "bug", severity: "high", impact: "Freeze one adoption intent.", acceptance: "The named operation exists.",
            sourceIdentity: "review:intent", rootCauseKey: "intent.root", acceptanceKey: "intent.accept",
            occurrenceKey: `occ-${recorded}`, sourceKind: "review", location: "providers.ts",
            observedBehavior: "Observed unmarked issue.", evidence: ["fixture"], discoveredAt: new Date().toISOString(),
          },
        };
        const adoptDoc = fixture.path("adopt", adoption);
        const adopted = cli(fixture.space.repo, [
          "store", "collaboration", "remote", "adopt-issue", "--harness", fixture.space.harness,
          "--project", REMOTE_IDS.projectId, "--issue", REMOTE_IDS.providerOnlyIssueId,
          "--operation", recorded, "--input", adoptDoc,
        ], fixture.space.env);
        if (adopted.status !== "ok") throw new Error(`fixture: adopt refused: ${adopted.code}`);
        const carrier = cli(fixture.space.repo, ["store", "collaboration", "remote", "outbox-show", "--operation", unknown, "--harness", fixture.space.harness], fixture.space.env);
        const pending = cli(fixture.space.repo, ["store", "collaboration", "remote", "outbox-pending", "--project", REMOTE_IDS.projectId, "--harness", fixture.space.harness], fixture.space.env);
        const intents = Array.isArray(pending.data?.intents) ? pending.data.intents as Array<Record<string, unknown>> : [];
        const listed = intents.find((intent) => intent.operationId === recorded);
        // see packages/commands/src/refusal-recovery.ts (remote.inspect-intent) — the
        // recovery reads the intent outbox-pending lists, not the unknown id, and never adopts.
        return {
          carrier,
          seen: carrier.status === "refused" && carrier.code === "remote.intent-not-found" && listed !== undefined,
          facts: {
            "<project-id>": REMOTE_IDS.projectId,
            "<provider-issue-id>": REMOTE_IDS.providerOnlyIssueId,
            "<operation-id>": recorded,
            "<input>": adoptDoc,
            "<harness>": fixture.space.harness,
          },
          env: { HOME: fixture.space.home },
          cleared: () => {
            const shown = cli(fixture.space.repo, ["store", "collaboration", "remote", "outbox-show", "--operation", recorded, "--harness", fixture.space.harness], fixture.space.env);
            return shown.status === "ok" && shown.data?.state === "enqueued";
          },
        };
      },
    },
    "remote.operation-conflict": {
      "remote-operation": async (state) => {
        const fixture = remoteFixture(state.scratch, "conflict");
        if (bindPositive(fixture).status !== "ok") throw new Error("fixture: bind failed");
        if (initRemote(fixture).status !== "ok") throw new Error("fixture: init failed");
        const observeDoc = fixture.path("observe", fixture.observeDocument(fixture.check(), 0));
        if (cli(fixture.space.repo, ["store", "collaboration", "remote", "observe", "--input", observeDoc, "--harness", fixture.space.harness], fixture.space.env).status !== "ok") {
          throw new Error("fixture: observe failed");
        }
        const operation = "cccccccc-cccc-4ccc-8ccc-cccccccccccc";
        const adoption = {
          version: 1,
          kind: "new",
          capture: {
            kind: "bug", severity: "high", impact: "Adopt the native issue.", acceptance: "The receipt settles the attempt.",
            sourceIdentity: "review:conflict", rootCauseKey: "conflict.root", acceptanceKey: "conflict.accept",
            occurrenceKey: `occ-${operation}`, sourceKind: "review", location: "providers.ts",
            observedBehavior: "Observed unmarked issue.", evidence: ["fixture"], discoveredAt: new Date().toISOString(),
          },
        };
        const adopt = cli(fixture.space.repo, [
          "store", "collaboration", "remote", "adopt-issue", "--harness", fixture.space.harness,
          "--project", REMOTE_IDS.projectId, "--issue", REMOTE_IDS.providerOnlyIssueId,
          "--operation", operation, "--input", fixture.path("adopt", adoption),
        ], fixture.space.env);
        if (adopt.status !== "ok") throw new Error(`fixture: adopt refused: ${adopt.code}`);
        const dispatched = cli(fixture.space.repo, ["store", "collaboration", "remote", "outbox-dispatch", "--operation", operation, "--harness", fixture.space.harness], fixture.space.env);
        if (dispatched.status !== "ok") throw new Error(`fixture: dispatch refused: ${dispatched.code} ${dispatched.message ?? ""}`);
        const permit = dispatched.data?.permit as Record<string, unknown>;
        const attemptId = String(permit.attemptId);
        const requestHash = String(permit.requestHash);
        const read = cli(fixture.space.repo, ["store", "collaboration", "remote", "outbox-show", "--operation", operation, "--harness", fixture.space.harness], fixture.space.env);
        const binding = read.data?.binding as Record<string, unknown>;
        const receipt = (hash: string) => ({
          version: 1,
          selectorCommit: binding.selectorCommit,
          generation: binding.generation,
          projectId: REMOTE_IDS.projectId,
          operationId: operation,
          attemptId,
          requestHash: hash,
          observedAt: new Date().toISOString(),
          outcome: { kind: "unconfirmed", reason: "no-response" },
        });
        const badReceipt = fixture.path("bad-receipt", receipt("0".repeat(64)));
        const carrier = cli(fixture.space.repo, ["store", "collaboration", "remote", "outbox-receipt", "--input", badReceipt, "--harness", fixture.space.harness], fixture.space.env);
        return {
          carrier,
          seen: carrier.status === "refused" && carrier.code === "remote.operation-conflict",
          facts: { "<input>": fixture.path("good-receipt", receipt(requestHash)), "<harness>": fixture.space.harness },
          env: { HOME: fixture.space.home },
          cleared: () => {
            const shown = cli(fixture.space.repo, ["store", "collaboration", "remote", "outbox-show", "--operation", operation, "--harness", fixture.space.harness], fixture.space.env);
            return shown.status === "ok" && shown.data?.state === "unconfirmed" && shown.data?.attemptId === attemptId;
          },
        };
      },
    },
    "linear.binding-incomplete": {
      "provider-binding": async (state) => {
        const space = mirrorSetup(state.scratch, "linear-incomplete");
        registerAndBind(space);
        const valid = "[linear]\nenabled=true\nmode=mirror\nworkspace=acme\nteam=ENG\n[collaboration]\nmode=mirror\n";
        const incomplete = "[linear]\nenabled=true\nmode=mirror\nworkspace=acme\n[collaboration]\nmode=mirror\n";
        const mstarc = join(space.repo, ".mstarc");
        writeFileSync(mstarc, incomplete);
        const carrier = cli(space.repo, ["issue-sync", "pending", "--project", "p", "--harness", space.harness], space.env);
        const fixed = join(space.base, "fixed-mstarc");
        writeFileSync(fixed, valid);
        return {
          carrier,
          seen: carrier.status === "refused" && carrier.code === "linear.binding-incomplete",
          facts: { "<fixed-mstarc>": fixed, "<mstarc>": mstarc, "<project-id>": "p", "<harness>": space.harness },
          env: { HOME: space.home },
          cleared: () => {
            const retried = cli(space.repo, ["issue-sync", "pending", "--project", "p", "--harness", space.harness], space.env);
            return retried.status === "ok";
          },
        };
      },
    },
    "sync.run-held": {
      "sync-run": async (state) => {
        const space = mirrorSetup(state.scratch, "sync-held");
        registerAndBind(space);
        const added = captureIssue(space, "Held run issue", "op-add-1");
        if (added.status !== "ok") throw new Error(`fixture: issue add refused: ${added.code} ${added.message ?? ""}`);
        const first = cli(space.repo, ["issue-sync", "pending", "--project", "p", "--harness", space.harness], space.env);
        if (first.status !== "ok") throw new Error(`fixture: first pending refused: ${first.code} ${first.message ?? ""}`);
        const carrier = cli(space.repo, ["issue-sync", "pending", "--project", "p", "--harness", space.harness], space.env);
        const empty = writeJson(space.base, "empty-results", []);
        return {
          carrier,
          seen: carrier.status === "refused" && carrier.code === "sync.run-held",
          facts: { "<project-id>": "p", "<results-file>": empty, "<harness>": space.harness },
          env: { HOME: space.home },
          cleared: () => cli(space.repo, ["issue-sync", "pending", "--project", "p", "--harness", space.harness], space.env).status === "ok",
        };
      },
    },
    "sync.illegal-transition": {
      "sync-transition": async (state) => {
        const space = mirrorSetup(state.scratch, "sync-illegal");
        registerAndBind(space);
        const added = captureIssue(space, "Illegal transition issue", "op-add-2");
        if (added.status !== "ok") throw new Error(`fixture: issue add refused: ${added.code} ${added.message ?? ""}`);
        const localId = String(added.data?.issueId ?? "");
        const first = cli(space.repo, ["issue-sync", "pending", "--project", "p", "--harness", space.harness], space.env);
        if (first.status !== "ok") throw new Error(`fixture: first pending refused: ${first.code}`);
        const runId = String(first.data?.runId ?? "");
        const confirmedResults = writeJson(space.base, "confirmed-results", [{ localId, outcome: "confirmed", externalId: "LIN-1" }]);
        const applied = cli(space.repo, [
          "issue-sync", "apply", "--project", "p", "--results", confirmedResults, "--run", runId, "--harness", space.harness,
        ], space.env);
        if (applied.status !== "ok") throw new Error(`fixture: apply failed: ${applied.code} ${applied.message ?? ""}`);
        const empty = writeJson(space.base, "empty", []);
        const carrier = cli(space.repo, [
          "issue-sync", "apply", "--project", "p", "--results", empty, "--release", localId, "--harness", space.harness,
        ], space.env);
        return {
          carrier,
          seen: carrier.status === "refused" && carrier.code === "sync.illegal-transition",
          facts: {
            "<project-id>": "p",
            "<local-id>": localId,
            "<external-id>": "LIN-1",
            "<adopt-pair>": `${localId}=LIN-1`,
            "<results-file>": empty,
            "<harness>": space.harness,
          },
          env: { HOME: space.home },
          cleared: () => {
            const retried = cli(space.repo, ["issue-sync", "pending", "--project", "p", "--harness", space.harness], space.env);
            if (retried.status !== "ok") return false;
            const skipped = (retried.data?.skipped ?? []) as Array<{ localId?: unknown; reason?: unknown }>;
            const items = (retried.data?.items ?? []) as Array<{ localId?: unknown; externalId?: unknown }>;
            return skipped.some((entry) => entry.localId === localId && entry.reason === "unchanged")
              || items.some((entry) => entry.localId === localId && entry.externalId === "LIN-1");
          },
        };
      },
    },
    "pr.merge-gate.unresolved": {
      "merge-gate": async (state) => {
        const stub = ghStub(state.scratch, { unresolved: true });
        const env = withPath(baseEnv(join(state.scratch, "pr-merge-home")), stub.bin);
        const carrier = cli(state.root, ["pr", "merge-gate", "--pr", "42"], env);
        stub.write({ unresolved: false });
        return {
          carrier,
          seen: carrier.status === "refused" && carrier.code === "pr.merge-gate.unresolved",
          facts: { "<pr>": "42" },
          env: { HOME: env.HOME, PATH: env.PATH },
          cleared: () => {
            const retried = cli(state.root, ["pr", "merge-gate", "--pr", "42"], env);
            return retried.status === "ok" && retried.data?.mergeAllowed === true;
          },
        };
      },
    },
    "pr.review.post.wrong-target": {
      "review-target": async (state) => {
        const stub = ghStub(state.scratch, { resolvedPr: 41 });
        const dir = mkdtempSync(join(state.scratch, "pr-review-"));
        const bodyText = join(dir, "review-body.md");
        writeFileSync(bodyText, "Review summary\n");
        const env = withPath(baseEnv(join(state.scratch, "pr-review-home")), stub.bin);
        const carrier = cli(state.root, ["pr", "review", "post", "--pr", "42", "--body-file", bodyText], env);
        stub.write({ resolvedPr: 42 });
        return {
          carrier,
          seen: carrier.status === "refused" && carrier.code === "pr.review.post.wrong-target",
          facts: { "<pr>": "42", "<body-file>": bodyText },
          env: { HOME: env.HOME, PATH: env.PATH },
          cleared: () => {
            const retried = cli(state.root, ["pr", "review", "post", "--pr", "42", "--body-file", bodyText], env);
            return retried.status === "ok";
          },
        };
      },
    },
    "collaboration.cutover-conflict": {
      cutover: async (state) => {
        const space = await combinedWorkspace(state.scratch, "cutover-conflict");
        const planned = cli(space.repo, ["store", "collaboration", "plan", "--harness", space.harness], space.env);
        if (planned.status !== "ok") throw new Error(`fixture: cutover plan refused: ${planned.code} ${planned.message ?? ""}`);
        const manifest = planned.data as Record<string, unknown>;
        const counts = { ...(manifest.counts as Record<string, unknown>), retired: 3 };
        const bad = writeJson(space.base, "bad-manifest", { ...manifest, counts });
        const carrier = cli(space.repo, ["store", "collaboration", "apply", "--harness", space.harness, "--manifest", bad], space.env);
        const fresh = join(space.base, "fresh-manifest.json");
        return {
          carrier,
          seen: carrier.status === "refused" && carrier.code === "collaboration.cutover-conflict",
          facts: { "<manifest>": fresh, "<harness>": space.harness },
          env: { HOME: space.home },
          cleared: () => {
            if (!existsSync(fresh)) return false;
            const replay = cli(space.repo, ["store", "collaboration", "apply", "--harness", space.harness, "--manifest", fresh], space.env);
            return replay.status === "ok";
          },
        };
      },
    },
    "collaboration.cutover-not-quiescent": {
      cutover: async (state) => {
        const source = mirrorSetup(state.scratch, "move-source");
        registerAndBind(source);
        const added = captureIssue(source, "Pending mirror issue", "op-add-move");
        if (added.status !== "ok") throw new Error(`fixture: issue add refused: ${added.code} ${added.message ?? ""}`);
        const localId = String(added.data?.issueId ?? "");
        const pending = cli(source.repo, ["issue-sync", "pending", "--project", "p", "--harness", source.harness], source.env);
        if (pending.status !== "ok") throw new Error(`fixture: pending refused: ${pending.code} ${pending.message ?? ""}`);
        const runId = String(pending.data?.runId ?? "");
        const destination = workspace(state.scratch, "move-dest", "[collaboration]\nmode=local\n");
        const destinationEnv = { ...destination.env, HOME: source.home };
        const destInit = cli(destination.repo, ["store", "init", "--harness", destination.harness], destinationEnv);
        if (destInit.status !== "ok") throw new Error(`fixture: destination init refused: ${destInit.code}`);
        const destRegistered = cli(destination.repo, ["project", "register", "--project", "p-dest", "--title", "Destination", "--operation", "op-dest-reg", "--harness", destination.harness], destinationEnv);
        if (destRegistered.status !== "ok") throw new Error(`fixture: destination register refused: ${destRegistered.code}`);
        const shown = cli(source.repo, ["issue", "show", "--id", localId, "--harness", source.harness], source.env);
        const issueRevision = Number(shown.data?.revision);
        const listed = cli(source.repo, ["issue", "list", "--project", "p", "--harness", source.harness], source.env);
        const storeRevision = Number(listed.data?.storeRevision);
        const operationId = `move-quiescent-${String(Date.now())}`;
        const moveArgs = [
          "issue", "move", "--id", localId, "--to-authority", destination.repoKey,
          "--payload", JSON.stringify({ projectId: "p-dest", reason: "belongs to the other authority" }),
          "--expect", String(issueRevision), "--expect-store", String(storeRevision),
          "--actor", "project-manager", "--operation-id", operationId, "--harness", source.harness,
        ];
        const carrier = cli(source.repo, moveArgs, source.env);
        if (!Number.isFinite(issueRevision) || !Number.isFinite(storeRevision)) {
          throw new Error(`fixture: move inputs unavailable (issue ${String(shown.data?.revision)}, store ${String(listed.data?.storeRevision)})`);
        }
        const results = writeJson(source.base, "move-results", [{ localId, outcome: "confirmed", externalId: "LIN-1" }]);
        return {
          carrier,
          seen: carrier.status === "refused" && carrier.code === "collaboration.cutover-not-quiescent",
          facts: {
            "<project-id>": "p",
            "<results-file>": results,
            "<run-id>": runId,
            "<harness>": source.harness,
          },
          env: { HOME: source.home },
          cleared: () => {
            const now = cli(source.repo, ["issue", "show", "--id", localId, "--harness", source.harness], source.env);
            const page = cli(source.repo, ["issue", "list", "--project", "p", "--harness", source.harness], source.env);
            const revision = Number(now.data?.revision);
            const storeRevisionNow = Number(page.data?.storeRevision);
            const retried = cli(source.repo, [
              "issue", "move", "--id", localId, "--to-authority", destination.repoKey,
              "--payload", JSON.stringify({ projectId: "p-dest", reason: "belongs to the other authority" }),
              "--expect", String(revision), "--expect-store", String(storeRevisionNow),
              "--actor", "project-manager", "--operation-id", operationId, "--harness", source.harness,
            ], source.env);
            return retried.status === "ok";
          },
        };
      },
    },
    "collaboration.cutover-required": {
      cutover: async (state) => {
        const space = await combinedWorkspace(state.scratch, "cutover-required");
        const planning = await openStore({ harnessDir: space.harness, checkoutRoot: space.repo }, "write");
        let runId = "";
        try {
          runId = acquireRun(planning.db, {
            bindingId: "linear:p-one", direction: "push", holderPid: 4242, holderHost: "host-a",
            reason: "fixture open mirror run",
          }).runId;
        } finally {
          planning.close();
        }
        const planned = cli(space.repo, ["store", "collaboration", "plan", "--harness", space.harness], space.env);
        if (planned.status !== "ok") throw new Error(`fixture: cutover plan refused: ${planned.code} ${planned.message ?? ""}`);
        const attestation = await cutoverAttestation(space, planned.data as Record<string, unknown>);
        const carrier = cli(space.repo, ["store", "upgrade", "--operator", "ops-engineer", "--harness", space.harness], space.env);
        const settling = await openStore({ harnessDir: space.harness, checkoutRoot: space.repo }, "write");
        try {
          releaseRun(settling.db, { bindingId: "linear:p-one", direction: "push", runId });
        } finally {
          settling.close();
        }
        const manifest = join(space.base, "cutover-manifest.json");
        return {
          carrier,
          seen: carrier.status === "refused" && carrier.code === "collaboration.cutover-required",
          facts: {
            "<manifest>": manifest,
            "<operator>": "ops-engineer",
            "<attestation>": attestation,
            "<harness>": space.harness,
          },
          env: { HOME: space.home },
          cleared: () => cli(space.repo, ["issue", "list", "--harness", space.harness], space.env).status === "ok",
        };
      },
    },
    "collaboration.cutover-unconfirmed": {
      cutover: async (state) => {
        const space = await combinedWorkspace(state.scratch, "cutover-unconfirmed", { deferredFenceBlocker: true });
        const planned = cli(space.repo, ["store", "collaboration", "plan", "--harness", space.harness, "--out", join(space.base, "manifest.json")], space.env);
        if (planned.status !== "ok") throw new Error(`fixture: cutover plan refused: ${planned.code} ${planned.message ?? ""}`);
        const manifestPath = join(space.base, "manifest.json");
        const manifest = JSON.parse(readFileSync(manifestPath, "utf8")) as Record<string, unknown>;
        const attestation = await cutoverAttestation(space, manifest);
        const applied = cli(space.repo, ["store", "collaboration", "apply", "--harness", space.harness, "--manifest", manifestPath], space.env);
        if (applied.status !== "ok") throw new Error(`fixture: cutover apply refused: ${applied.code} ${applied.message ?? ""}`);
        const carrier = cli(space.repo, [
          "store", "collaboration", "activate", "--harness", space.harness, "--manifest", manifestPath,
          "--operator", "ops-engineer", "--attestation", attestation,
        ], space.env);
        const removal = await openStore({ harnessDir: space.harness, checkoutRoot: space.repo }, "write");
        try {
          clearDeferredFenceBlocker(removal.db);
        } finally {
          removal.close();
        }
        return {
          carrier,
          seen: carrier.status === "refused" && carrier.code === "collaboration.cutover-unconfirmed",
          facts: {
            "<manifest>": manifestPath,
            "<operator>": "ops-engineer",
            "<attestation>": attestation,
            "<harness>": space.harness,
          },
          env: { HOME: space.home },
          cleared: () => cli(space.repo, ["issue", "list", "--harness", space.harness], space.env).status === "ok",
        };
      },
    },
  };
}

/**
 * Executable proof for the reviewed-resolution outbox-dispatch retry grammar:
 * a reviewed resolution refuses without fork evidence, and the published
 * remote.retry-verb argv carries --input and succeeds with the observation.
 */
export async function runReviewedResolutionDispatchRecoveryProof(): Promise<{
  carrier: Envelope;
  /** Published argv keeps the placeholder; `executed` is the same argv with the real file. see packages/commands/src/refusal-recovery.ts (remote.retry-verb) */
  recoveryArgv: readonly string[];
  executed: readonly string[];
  recoveryStatus: string;
  permit: boolean;
  /**
   * The SAME reviewed intent refused with a mismatched fork document: the refusal comes from
   * assertForkObservation after --input was supplied, so the published recovery must still
   * carry --input and replay must reach that validation, not "missing input".
   * see packages/engine/src/domains/collaboration/collaboration-remote.ts (assertForkObservation)
   */
  afterInput: Readonly<{ carrier: Envelope; published: readonly string[]; replayed: Envelope }>;
}> {
  const scratch = realpathSync(mkdtempSync(join(
    typeof process.env.TMPDIR === "string" && process.env.TMPDIR !== "" ? process.env.TMPDIR : "/tmp",
    "mstar-dispatch-proof-",
  )));
  try {
    const fixture = remoteFixture(scratch, "dispatch-proof");
    if (bindPositive(fixture).status !== "ok") throw new Error("proof: bind failed");
    if (initRemote(fixture).status !== "ok") throw new Error("proof: init failed");
    const observeDoc = fixture.path("observe", fixture.observeDocument(fixture.check(), 0));
    if (cli(fixture.space.repo, ["store", "collaboration", "remote", "observe", "--input", observeDoc, "--harness", fixture.space.harness], fixture.space.env).status !== "ok") {
      throw new Error("proof: observe failed");
    }
    const conflictOperation = "99999999-9999-4999-8999-999999999999";
    const resolutionOperation = "eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee";
    const adoption = {
      version: 1,
      kind: "new",
      capture: {
        kind: "bug", severity: "high", impact: "Adopt the native issue.", acceptance: "The resolution is dispatched.",
        sourceIdentity: "review:dispatch-proof", rootCauseKey: "dispatch.proof", acceptanceKey: "dispatch.accept",
        occurrenceKey: `occ-${conflictOperation}`, sourceKind: "review", location: "providers.ts",
        observedBehavior: "Observed unmarked issue.", evidence: ["fixture"], discoveredAt: new Date().toISOString(),
      },
    };
    const adopted = cli(fixture.space.repo, [
      "store", "collaboration", "remote", "adopt-issue", "--harness", fixture.space.harness,
      "--project", REMOTE_IDS.projectId, "--issue", REMOTE_IDS.providerOnlyIssueId,
      "--operation", conflictOperation, "--input", fixture.path("adopt", adoption),
    ], fixture.space.env);
    if (adopted.status !== "ok") throw new Error(`proof: adopt refused: ${String(adopted.code)}`);
    const dispatched = cli(fixture.space.repo, [
      "store", "collaboration", "remote", "outbox-dispatch", "--operation", conflictOperation, "--harness", fixture.space.harness,
    ], fixture.space.env);
    if (dispatched.status !== "ok") throw new Error(`proof: dispatch refused: ${String(dispatched.code)} ${String(dispatched.message ?? "")}`);
    const permit = dispatched.data?.permit as {
      attemptId: string;
      requestHash: string;
      binding: { selectorCommit: string };
      frozenRequest: { expectedHeads: unknown; event: Record<string, unknown> };
    };
    const frozen = permit.frozenRequest.event;
    const competing = { ...frozen, operationId: "14141414-1414-4414-8414-141414141414" };
    const head = remoteEventHead(competing as never);
    const recordId = "15151515-1515-4515-8515-151515151515";
    const conflictReceipt = cli(fixture.space.repo, [
      "store", "collaboration", "remote", "outbox-receipt", "--harness", fixture.space.harness,
      "--input", fixture.path("conflict", {
        version: 1,
        selectorCommit: permit.binding.selectorCommit,
        generation: 3,
        projectId: REMOTE_IDS.projectId,
        operationId: conflictOperation,
        attemptId: permit.attemptId,
        requestHash: permit.requestHash,
        observedAt: new Date().toISOString(),
        outcome: {
          kind: "conflict",
          expectedHeads: permit.frozenRequest.expectedHeads,
          observedHeads: [head],
          observedRecords: [{
            identity: { ...positiveCheck().scope, issueId: REMOTE_IDS.providerOnlyIssueId },
            recordId,
            event: competing,
          }],
        },
      }),
    ], fixture.space.env);
    if (conflictReceipt.status !== "ok") throw new Error(`proof: conflict receipt refused: ${String(conflictReceipt.code)}`);
    const adoptedChange = frozen.change as { issueRef?: unknown; mstar?: unknown; kind?: unknown };
    if (adoptedChange.kind === "project-replace" || typeof adoptedChange.issueRef !== "string" || adoptedChange.mstar === undefined) {
      throw new Error("proof: adopted event carries no issue replacement payload");
    }
    const resolved = cli(fixture.space.repo, [
      "store", "collaboration", "remote", "outbox-resolve", "--harness", fixture.space.harness,
      "--operation", conflictOperation,
      "--input", fixture.path("resolution", {
        version: 1,
        operationId: resolutionOperation,
        operator: "ops",
        reason: "the reviewed replacement cites both branches",
        event: {
          ...frozen,
          operationId: resolutionOperation,
          parents: [head],
          change: { kind: "issue-replace", issueRef: adoptedChange.issueRef, mstar: adoptedChange.mstar },
        },
      }),
    ], fixture.space.env);
    if (resolved.status !== "ok") throw new Error(`proof: resolution refused: ${String(resolved.code)}`);
    const competingChange = competing.change as { issueRef?: unknown; kind?: unknown };
    const competingIssueRef = competingChange.kind === "project-replace"
      ? "mstar:issue:00000000-0000-4000-8000-000000000000"
      : String(competingChange.issueRef);
    const forkPath = fixture.path("fork", {
      version: 1,
      selectorCommit: permit.binding.selectorCommit,
      generation: 3,
      projectId: REMOTE_IDS.projectId,
      conflictOperationId: conflictOperation,
      asOf: new Date(Date.now() + 2_000).toISOString(),
      coverage: "complete",
      heads: [{ recordId, issueRef: competingIssueRef, head }],
    });
    const carrier = cli(fixture.space.repo, [
      "store", "collaboration", "remote", "outbox-dispatch", "--operation", resolutionOperation, "--harness", fixture.space.harness,
    ], fixture.space.env);
    // Derive the recipe from the OBSERVED carrier: the refusal this run actually produced
    // names its own recovery, so a hardcoded code could pass while the real one is broken.
    // see packages/commands/src/refusal-recovery.ts (recoveryArgv)
    const observedCode = carrier.code ?? "";
    if (observedCode === "") throw new Error("proof: the dispatch carrier published no refusal code");
    const published = recoveryArgv(observedCode, {
      refused_verb: typeof carrier.details?.refused_verb === "string" ? carrier.details.refused_verb : "outbox-dispatch",
      // The refusal's own fact decides whether dispatch needs a document; the proof must not
      // fabricate it. see packages/engine/src/domains/collaboration/collaboration-remote.ts (assertDispatchBase)
      reviewed_resolution: carrier.details?.reviewed_resolution === true,
      operation: resolutionOperation,
      input: forkPath,
      harness: fixture.space.harness,
    });
    if (published === undefined || published.length === 0) throw new Error("proof: reviewed-resolution recovery published no argv");
    // The registered sequence is observe -> outbox-dispatch. `observe` re-reads the current
    // selector state; `outbox-dispatch` takes the reviewed-resolution fork document. Each
    // step gets the operand its own verb requires, and the whole sequence must reach ok.
    // see packages/commands/src/refusal-recovery.ts (remote.observe-dispatch)
    // The first step must observe the SAME check and revision the admitted one did; a fresh
    // document at revision 0 is stale by now, and the fixture already recorded the valid one.
    // Before running the lawful recipe, dispatch the SAME reviewed intent with a document
    // that names another conflict: this is the post-input refusal path.
    const mismatch = fixture.path("mismatch-fork", {
      version: 1, selectorCommit: permit.binding.selectorCommit, generation: 3,
      projectId: REMOTE_IDS.projectId,
      conflictOperationId: "dddddddd-dddd-4ddd-8ddd-dddddddddddd",
      asOf: new Date(Date.now() + 2_000).toISOString(), coverage: "complete",
      heads: [{ recordId, issueRef: competingIssueRef, head }],
    });
    const mismatchCarrier = cli(fixture.space.repo, [
      "store", "collaboration", "remote", "outbox-dispatch", "--operation", resolutionOperation,
      "--input", mismatch, "--harness", fixture.space.harness,
    ], fixture.space.env);
    const afterInputPublished = recoveryArgv(mismatchCarrier.code ?? "remote.dispatch-refused", {
      refused_verb: "outbox-dispatch",
      reviewed_resolution: mismatchCarrier.details?.reviewed_resolution === true,
      operation: resolutionOperation, input: mismatch, harness: fixture.space.harness,
    })?.[1] ?? [];
    const afterInputReplay = afterInputPublished.length === 0
      ? mismatchCarrier
      : cli(fixture.space.repo, afterInputPublished.map((token) => (token === "<input>" ? mismatch : token)).slice(1), fixture.space.env);
    const observePath = observeDoc;
    // Step 1 observes the current scope; step 2 dispatches the reviewed resolution with the
    // fork document that is its evidence. They are different documents by contract.
    // see packages/engine/src/domains/collaboration/collaboration-remote.ts (assertDispatchBase)
    const stepInputs = [observePath, forkPath];
    const executed: string[][] = [];
    let last = carrier;
    for (const [index, step] of published.entries()) {
      const filled = step.map((token) => token === "<input>" ? (stepInputs[index] ?? forkPath) : token);
      if (filled[0] !== "mstar") throw new Error(`proof: unexpected recovery argv ${filled.join(" ")}`);
      executed.push(filled);
      last = cli(fixture.space.repo, filled.slice(1), fixture.space.env);
      // `observe` is a replay of an ALREADY-ADMITTED observation, so it may refuse as a
      // duplicate while the dispatch step that follows is the one that must succeed.
      // see packages/engine/src/domains/collaboration/collaboration-remote.ts (observation replay)
      if (last.status !== "ok" && index < published.length - 1) continue;
      if (last.status !== "ok") break;
    }
    return {
      carrier,
      // The published sequence and the whole executed trace: a reviewed resolution needs
      // BOTH steps to run, so reporting only the last one would hide a dead observe.
      // see packages/commands/src/refusal-recovery.ts (remote.observe-dispatch)
      recoveryArgv: published[0] ?? [],
      executed: executed.flat(),
      recoveryStatus: last.status,
      permit: (last.data as { kind?: unknown } | undefined)?.kind === "permit",
      afterInput: { carrier: mismatchCarrier, published: afterInputPublished, replayed: afterInputReplay },
    };
  } finally {
    rmSync(scratch, { recursive: true, force: true });
  }
}

/** see docs/specs/architecture/agent-navigation.md — Recovery argv the self-check executes after each driver observes its refusal. */
const SELF_CHECK_RECOVERY: Readonly<Record<string, readonly (readonly string[])[]>> = {
  "collaboration.backup-incomplete": [["mstar", "store", "backup", "--out", "<path>", "--harness", "<harness>"]],
  "collaboration.cutover-conflict": [
    ["mstar", "store", "collaboration", "plan", "--harness", "<harness>", "--out", "<manifest>"],
    ["mstar", "store", "collaboration", "apply", "--harness", "<harness>", "--manifest", "<manifest>"],
  ],
  "collaboration.cutover-not-quiescent": [
    ["mstar", "issue-sync", "apply", "--project", "<project-id>", "--results", "<results-file>", "--run", "<run-id>", "--harness", "<harness>"],
  ],
  "collaboration.cutover-required": [
    ["mstar", "store", "collaboration", "plan", "--harness", "<harness>", "--out", "<manifest>"],
    ["mstar", "store", "collaboration", "apply", "--harness", "<harness>", "--manifest", "<manifest>"],
    ["mstar", "store", "collaboration", "activate", "--harness", "<harness>", "--manifest", "<manifest>", "--operator", "<operator>", "--attestation", "<attestation>"],
  ],
  "collaboration.cutover-unconfirmed": [
    ["mstar", "store", "collaboration", "activate", "--harness", "<harness>", "--manifest", "<manifest>", "--operator", "<operator>", "--attestation", "<attestation>"],
  ],
  "collaboration.observation-stale": [["mstar", "store", "collaboration", "remote", "observe", "--input", "<input>", "--harness", "<harness>"]],
  "collaboration.stale-binding": [["mstar", "store", "collaboration", "adopt", "--harness", "<abs>", "--expect-store", "<store-id>"]],
  "remote.denied": [["mstar", "store", "collaboration", "remote", "bind", "--input", "<input>", "--harness", "<harness>"]],
  "remote.dispatch-refused": [
    ["mstar", "store", "collaboration", "remote", "observe", "--input", "<input>", "--harness", "<harness>"],
    ["mstar", "store", "collaboration", "remote", "outbox-dispatch", "--operation", "<operation-id>", "--input", "<input>", "--harness", "<harness>"],
  ],
  "remote.input-invalid": [["mstar", "store", "collaboration", "remote", "bind", "--input", "<input>", "--harness", "<harness>"]],
  "remote.intent-not-found": [
    ["mstar", "store", "collaboration", "remote", "outbox-show", "--operation", "<operation-id>", "--harness", "<harness>"],
  ],
  "remote.operation-conflict": [["mstar", "store", "collaboration", "remote", "outbox-receipt", "--input", "<input>", "--harness", "<harness>"]],
  "remote.revoked": [["mstar", "store", "collaboration", "remote", "bind", "--input", "<input>", "--harness", "<harness>"]],
  "remote.scope-mismatch": [["mstar", "store", "collaboration", "remote", "bind", "--input", "<input>", "--harness", "<harness>"]],
  "linear.binding-incomplete": [["cp", "<fixed-mstarc>", "<mstarc>"]],
  "sync.illegal-transition": [
    ["mstar", "issue-sync", "apply", "--project", "<project-id>", "--results", "<results-file>", "--adopt", "<adopt-pair>", "--harness", "<harness>"],
  ],
  "sync.run-held": [["mstar", "issue-sync", "apply", "--project", "<project-id>", "--results", "<results-file>", "--take-run", "--harness", "<harness>"]],
  "pr.merge-gate.unresolved": [["mstar", "pr", "merge-gate", "--pr", "<pr>"]],
  "pr.review.post.wrong-target": [["mstar", "pr", "review", "post", "--pr", "<pr>", "--body-file", "<body-file>"]],
};

function selfCheckEnv(overrides: Record<string, string> | undefined): Record<string, string> {
  const env: Record<string, string> = {};
  for (const [key, value] of Object.entries(process.env)) {
    if (value === undefined || SCRUBBED.includes(key)) continue;
    env[key] = value;
  }
  return { ...env, ...GIT_ENV, ...(overrides ?? {}) };
}

async function runSelfCheck(): Promise<number> {
  const scratch = realpathSync(mkdtempSync(join(typeof process.env.TMPDIR === "string" && process.env.TMPDIR !== "" ? process.env.TMPDIR : "/tmp", "mstar-provider-self-check-")));
  const root = join(scratch, "root");
  mkdirSync(root, { recursive: true });
  const initEnv = baseEnv(join(scratch, "init-home"));
  mkdirSync(initEnv.HOME, { recursive: true });
  git(root, ["init", "-q", "-b", "main"], initEnv);
  git(root, ["config", "user.name", "Self Check"], initEnv);
  git(root, ["config", "user.email", "self-check@example.test"], initEnv);
  writeFileSync(join(root, "base.txt"), "base\n");
  git(root, ["add", "-A"], initEnv);
  git(root, ["commit", "-q", "-m", "base"], initEnv);
  const work = join(scratch, "scratch");
  mkdirSync(work, { recursive: true });
  const state: FixtureState = { root, harness: join(root, ".mstar"), context: {}, scratch: work, workflowId: "wf" };
  const drivers = providerGuardDrivers();
  const codes = Object.keys(drivers);
  let failed = 0;
  try {
    // Derived from the registry: the provider/collaboration families this table covers. see docs/specs/architecture/agent-navigation.md
    // Store-init's own refusal is driven by the store fixture row, not this table;
    // every other code raised from a provider-family source is driven here.
    const elsewhere = new Set(["store.already-exists"]);
    const expected = REFUSAL_RECOVERIES.filter((registration) =>
      !elsewhere.has(registration.code) &&
      registration.sources.some((source) =>
        /families\/(?:store|store-remote-outbox|issue-sync|pr|pr-review)(?:\.impl)?\.ts$/.test(source))).length;
    if (codes.length !== expected) throw new Error(`expected ${String(expected)} provider drivers, found ${String(codes.length)}`);
    for (const code of Object.keys(SELF_CHECK_RECOVERY)) {
      const entry = Object.entries(drivers[code] ?? {})[0];
      if (entry === undefined) { console.log(`FAIL ${code}: no driver`); failed += 1; continue; }
      const [, driver] = entry;
      try {
        const observed = await driver(state);
        if (!observed.seen) {
          console.log(`FAIL ${code}: carrier ${String(observed.carrier.status)} ${String(observed.carrier.code)}`);
          failed += 1;
          continue;
        }
        const env = selfCheckEnv(observed.env);
        let recovered = true;
        for (const argv of SELF_CHECK_RECOVERY[code]!) {
          const filled = argv.map((token) => observed.facts[token] ?? token);
          if (filled[0] === "mstar") {
            const answer = cli(root, filled.slice(1), env);
            if (answer.status !== "ok") {
              console.log(`FAIL ${code}: recovery ${filled.join(" ")} -> ${String(answer.code)} ${String(answer.message ?? "").slice(0, 120)}`);
              recovered = false;
              break;
            }
          } else {
            execFileSync(filled[0]!, filled.slice(1), { cwd: root, env, stdio: ["ignore", "pipe", "pipe"] });
          }
        }
        if (!recovered) { failed += 1; continue; }
        const cleared = observed.cleared();
        console.log(`${cleared ? "OK  " : "FAIL"} ${code} (carrier ${String(observed.carrier.code)}, cleared=${String(cleared)})`);
        if (!cleared) failed += 1;
      } catch (error) {
        console.log(`FAIL ${code}: ${error instanceof Error ? error.message : String(error)}`);
        failed += 1;
      }
    }
  } finally {
    rmSync(scratch, { recursive: true, force: true });
  }
  return failed === 0 ? 0 : 1;
}

if (import.meta.main) process.exit(await runSelfCheck());
