import { execFileSync } from "node:child_process";
import { randomUUID } from "node:crypto";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { devNull, tmpdir } from "node:os";
import { join } from "node:path";
import { remoteEventHead, type RemoteEvent } from "@mstar-harness/engine/collaboration";
import { CLI_ROOT, type RunResult } from "../harness";

export const AUTHORITY_REF = "refs/heads/mstar-collaboration-authority";
/** note: The tracked branch a sandbox clones; its `.mstarc` is Git content, never fixture-written checkout state. */
export const TRACKED_BRANCH = "fixture-main";
/** note: The verification subject is the built artifact; the TS source entry would not prove it. */
export const BUILT_CLI_ENTRY: string = join(CLI_ROOT, "dist/mstar-harness.js");

export type AudiencePolicy = "private-required" | "public-opt-in";

/** note: The one repository binding every Linear fixture sandbox observes. */
export type FixtureProject = Readonly<{
  provider: "linear";
  workspaceId: string;
  teamId: string;
  projectId: string;
  journalIssueId: string;
  writerId: string;
}>;

/** note: A GitHub Issues repository binding with canonical base-10 numeric GITHUB_IDs. */
export type GitHubFixtureProject = Readonly<{
  provider: "github";
  owner: string;
  repo: string;
  repositoryId: string;
  journalIssueId: string;
  writerId: string;
  audiencePolicy?: AudiencePolicy;
}>;

/** note: The one repository binding every fixture sandbox observes. */
export const REMOTE_PROJECT: FixtureProject = {
  provider: "linear",
  workspaceId: "11111111-1111-4111-8111-111111111111",
  teamId: "22222222-2222-4222-8222-222222222222",
  projectId: "33333333-3333-4333-8333-333333333333",
  journalIssueId: "44444444-4444-4444-8444-444444444444",
  writerId: "55555555-5555-4555-8555-555555555555",
};

/** note: Default GitHub Issues fixture binding using immutable base-10 numeric IDs. */
export const GITHUB_REMOTE_PROJECT: GitHubFixtureProject = {
  provider: "github",
  owner: "octo-org",
  repo: "widgets",
  repositoryId: "123456789",
  journalIssueId: "900000001",
  writerId: "420001",
};

export type FixtureIssue = Readonly<{ issueId: string; title: string; status: string; updatedAt: string }>;

/** note: The unmarked native issue every Linear fixture observation carries by default. */
export const FIXTURE_ISSUE_ID = "77777777-7777-4777-8777-777777777777";

/** note: Default unmarked native GitHub issue (canonical base-10 numeric ID, never #number). */
export const GITHUB_FIXTURE_ISSUE_ID = "900000002";

export type GitHubScopeCheckDocument = Readonly<{
  scope: Readonly<{ provider: "github"; owner: string; repo: string; repositoryId: string }>;
  journalIssueId: string;
  audiencePolicy?: AudiencePolicy;
  checkedAt: string;
  outcome:
    | Readonly<{
        kind: "verified";
        readerId: string;
        writerId: string;
        capabilities: Readonly<{
          fullRead: boolean;
          appendOnly: boolean;
          exactLookup: boolean;
          fieldFidelity: boolean;
          privateAudience: boolean;
        }>;
      }>
    | Readonly<{ kind: "unavailable" | "scope-mismatch" | "denied" | "revoked" | "unsafe-fidelity" }>;
}>;

export type GitHubObservationDocument = Readonly<{
  version: 1;
  selectorCommit: string;
  generation: number;
  check: GitHubScopeCheckDocument;
  expectRevision: number;
  snapshot: unknown;
}>;

export type GitHubOutboxPermit = Readonly<{
  operationId: string;
  attemptId: string;
  requestHash: string;
  binding: Readonly<{
    generation: number;
    selectorCommit: string;
    provider: "github";
    owner: string;
    repo: string;
    repositoryId: string;
    journalIssueId: string;
    writerId: string | null;
    audiencePolicy?: AudiencePolicy;
  }>;
  frozenRequest: Readonly<{ event: unknown; target: string | null; expectedHeads: readonly string[] }>;
}>;

export type GitHubOutboxIntent = Readonly<{
  operationId: string;
  generation: number;
  attemptId: string;
  requestHash: string;
  binding: GitHubOutboxPermit["binding"];
  target?: string | null;
  event?: RemoteEvent | null;
}>;

export type ScopeCheckDocument = Readonly<{
  scope: Readonly<{ provider: "linear"; workspaceId: string; teamId: string; projectId: string }>;
  journalIssueId: string;
  checkedAt: string;
  outcome:
    | Readonly<{
        kind: "verified";
        readerId: string;
        writerId: string;
        capabilities: Readonly<{
          fullRead: boolean;
          appendOnly: boolean;
          exactLookup: boolean;
          fieldFidelity: boolean;
          privateAudience: boolean;
        }>;
      }>
    | Readonly<{ kind: "unavailable" | "scope-mismatch" | "denied" | "revoked" | "unsafe-fidelity" }>;
}>;

export type ObservationDocument = Readonly<{
  version: 1;
  selectorCommit: string;
  generation: number;
  check: ScopeCheckDocument;
  expectRevision: number;
  snapshot: unknown;
}>;

/** note: One CLI answer: the refusal text a caller recovers from, plus the raw run. */
export type SandboxCommand = Readonly<{
  exitCode: number | null;
  ok: boolean;
  code: unknown;
  message: string;
  recovery: string;
  data: Record<string, unknown>;
  result: RunResult;
}>;

export type RemoteSandbox = Readonly<{
  name: string;
  dir: string;
  repo: string;
  harness: string;
  home: string;
  entry: string;
  environment: Readonly<Record<string, string>>;
  run(args: readonly string[]): RunResult;
  runJson(args: readonly string[]): SandboxCommand;
  writeJson(name: string, value: unknown): string;
  outPath(name: string): string;
  readOut(path: string): Record<string, unknown>;
  status(): SandboxCommand;
  bind(check: ScopeCheckDocument | GitHubScopeCheckDocument): SandboxCommand;
  init(): SandboxCommand;
  observe(submission: ObservationDocument | GitHubObservationDocument): SandboxCommand;
}>;

export type PublishedSelector = Readonly<{ commit: string; generation: number }>;

/** note: The one send permit `outbox-dispatch` issued, as its envelope carries it. */
export type OutboxPermit = Readonly<{
  operationId: string;
  attemptId: string;
  requestHash: string;
  binding: Readonly<{
    generation: number;
    selectorCommit: string;
    provider: "linear";
    workspaceId: string;
    teamId: string;
    projectId: string;
    journalIssueId: string;
    writerId: string | null;
  }>;
  frozenRequest: Readonly<{ event: unknown; target: string | null; expectedHeads: readonly string[] }>;
}>;

/** note: One intent as `outbox-show` discloses it; a lookup runs under that original binding. */
export type OutboxIntent = Readonly<{
  operationId: string;
  generation: number;
  attemptId: string;
  requestHash: string;
  binding: OutboxPermit["binding"];
}>;

/** note: A receipt the HOST submits through `outbox-receipt`/`outbox-reconcile`; never produced by the CLI. */
export type OutboxReceiptDocument = Readonly<{
  version: 1;
  selectorCommit: string;
  generation: number;
  operationId: string;
  attemptId: string;
  requestHash: string;
  observedAt: string;
  outcome: unknown;
}>;

function childEnvironment(home: string): Readonly<Record<string, string>> {
  return {
    PATH: process.env.PATH ?? "/usr/local/bin:/usr/bin:/bin",
    HOME: home,
    TMPDIR: process.env.TMPDIR ?? tmpdir(),
    TZ: "UTC",
  };
}

const CHILD_TIMEOUT_MS = 120_000;
const TIMEOUT_EXIT_CODE = 124;
const FIXTURE_GIT_HOME = join(tmpdir(), "mstar-fixture-git-home");

function gitEnvironment(home: string): Record<string, string> {
  mkdirSync(home, { recursive: true });
  return {
    PATH: process.env.PATH ?? "/usr/local/bin:/usr/bin:/bin",
    HOME: home,
    TMPDIR: process.env.TMPDIR ?? tmpdir(),
    TZ: "UTC",
    GIT_CONFIG_NOSYSTEM: "1",
    GIT_CONFIG_GLOBAL: devNull,
    GIT_TERMINAL_PROMPT: "0",
  };
}

/** note: One bounded fixture Git child under that environment; `home` is the sandbox's own when cloning. */
export function fixtureGit(cwd: string, args: readonly string[], home: string = FIXTURE_GIT_HOME): string {
  return execFileSync("git", [...args], {
    cwd,
    env: gitEnvironment(home),
    encoding: "utf8",
    stdio: ["ignore", "pipe", "pipe"],
    timeout: CHILD_TIMEOUT_MS,
    killSignal: "SIGKILL",
  }).trim();
}

/**
 * note: One bounded synchronous child. A child that hits the deadline is reported as a failed
 * run before any caller asserts its exit status, so a hang never reads as a product answer.
 */
export function boundedRun(command: readonly string[], options: { cwd: string; env: Record<string, string> }): RunResult {
  const proc = Bun.spawnSync([...command], {
    cwd: options.cwd,
    env: { ...options.env },
    stdout: "pipe",
    stderr: "pipe",
    timeout: CHILD_TIMEOUT_MS,
    killSignal: "SIGKILL",
  });
  const stderr = proc.stderr.toString();
  return {
    exitCode: proc.exitCode ?? TIMEOUT_EXIT_CODE,
    stdout: proc.stdout.toString(),
    stderr:
      proc.exitCode === null
        ? `${stderr}\nfixture: the child was killed after ${String(CHILD_TIMEOUT_MS)}ms without exiting\n`
        : stderr,
  };
}
function asRecord(value: unknown): Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value) ? (value as Record<string, unknown>) : {};
}

/** note: One CLI run's envelope, parsed the same way for bun- and node-spawned children. */
export function parseSandboxCommand(result: RunResult): SandboxCommand {
  let envelope: Record<string, unknown> = {};
  try {
    envelope = asRecord(JSON.parse(result.stdout));
  } catch {
  }
  const details = asRecord(envelope.details);
  return {
    exitCode: result.exitCode,
    ok: envelope.status === "ok",
    code: envelope.code,
    message: typeof envelope.message === "string" ? envelope.message : "",
    recovery: typeof details.recovery === "string" ? details.recovery : "",
    data: asRecord(envelope.data),
    result,
  };
}

/**
 * note: The confirmed record the provider holds for one operation: the frozen event's
 * reference and head plus its complete MStar subject. A traversal renders it onto the
 * native issue it names; losing the record leaves that issue visible and unmarked.
 */
export type ProviderIssueRecord = Readonly<{
  issueRef: string;
  head: readonly string[];
  subject: Readonly<Record<string, unknown>>;
}>;

type ProviderEffect = Readonly<{
  operationId: string;
  attemptId: string;
  recordId: string;
  identity: Record<string, unknown>;
  event: RemoteEvent;
}>;

function providerRecord(effect: ProviderEffect): ProviderIssueRecord | null {
  const { change } = effect.event;
  return change.kind === "project-replace"
    ? null
    : { issueRef: change.issueRef, head: [remoteEventHead(effect.event)], subject: change.mstar };
}

export class RemoteCollaborationFixture {
  private readonly root: string;
  private readonly origin: string;
  private readonly bare: string;
  private readonly publisher: string;
  private readonly localBare: string;
  private readonly localPublisher: string;
  private sandboxSequence = 0;
  private githubRecordSequence = 9990001000;
  private published: PublishedSelector | null = null;
  private readonly effects: ProviderEffect[] = [];
  private readonly withheld: ProviderEffect[] = [];
  private readonly seeded: Array<Readonly<{ issueId: string; record: ProviderIssueRecord }>> = [];
  private projectDocument: Readonly<Record<string, unknown>> | null = null;
  readonly providerCalls: Array<Readonly<{ kind: "send" | "lookup"; operationId: string }>> = [];
  private issues: readonly FixtureIssue[] = [
    {
      issueId: FIXTURE_ISSUE_ID,
      title: "Observed native issue",
      status: "Todo",
      updatedAt: "2026-11-20T00:00:00.000Z",
    },
  ];

  readonly repoKey: string;
  readonly localRepoKey: string;

  constructor(name: string) {
    this.root = realpathSync(mkdtempSync(join(tmpdir(), `mstar-${name}-`)));
    const slug = `${name}-${String(Date.now())}-${String(Math.floor(Math.random() * 1e6))}`;
    this.repoKey = `github.com/remote-collab/${slug}`;
    this.localRepoKey = `github.com/local-collab/${slug}`;
    this.origin = `https://${this.repoKey}.git`;
    this.bare = join(this.root, "origin.git");
    this.publisher = join(this.root, "publisher");
    mkdirSync(this.bare, { recursive: true });
    fixtureGit(this.root, ["init", "-q", "--bare", this.bare]);
    this.localBare = join(this.root, "local-origin.git");
    this.localPublisher = join(this.root, "local-publisher");
    mkdirSync(this.localBare, { recursive: true });
    fixtureGit(this.root, ["init", "-q", "--bare", this.localBare]);
    mkdirSync(this.localPublisher, { recursive: true });
    fixtureGit(this.localPublisher, ["init", "-q", "-b", TRACKED_BRANCH]);
    fixtureGit(this.localPublisher, ["config", "user.name", "Local Selector"]);
    fixtureGit(this.localPublisher, ["config", "user.email", "local@example.test"]);
    writeFileSync(join(this.localPublisher, ".mstarc"), `[collaboration]\nmode=local\nrepo_id=${this.localRepoKey}\n`);
    fixtureGit(this.localPublisher, ["add", ".mstarc"]);
    fixtureGit(this.localPublisher, ["commit", "-q", "-m", "declare local collaboration"]);
    fixtureGit(this.localPublisher, ["push", "-q", this.localBare, `HEAD:refs/heads/${TRACKED_BRANCH}`]);
    mkdirSync(this.publisher, { recursive: true });
    fixtureGit(this.publisher, ["init", "-q", "-b", TRACKED_BRANCH]);
    fixtureGit(this.publisher, ["config", "user.name", "Remote Selector"]);
    fixtureGit(this.publisher, ["config", "user.email", "selector@example.test"]);
    writeFileSync(join(this.publisher, ".mstarc"), "[collaboration]\nmode=remote\n");
    fixtureGit(this.publisher, ["add", ".mstarc"]);
    fixtureGit(this.publisher, ["commit", "-q", "-m", "declare remote collaboration"]);
    fixtureGit(this.publisher, ["push", "-q", this.bare, `HEAD:refs/heads/${TRACKED_BRANCH}`]);
  }

  dispose(): void {
    rmSync(this.root, { recursive: true, force: true });
  }

  sandbox(name: string): RemoteSandbox {
    return this.checkout(name, "remote", this.bare, this.origin);
  }

  localSandbox(name: string): RemoteSandbox {
    return this.checkout(name, "local", this.localBare, `https://${this.localRepoKey}.git`);
  }

  private checkout(name: string, lane: "remote" | "local", bare: string, origin: string): RemoteSandbox {
    const dir = join(this.root, `sandbox-${lane}-${name}-${String(this.sandboxSequence++)}`);
    const repo = join(dir, "repo");
    const home = join(dir, "home");
    mkdirSync(dir, { recursive: true });
    mkdirSync(home, { recursive: true });
    fixtureGit(this.root, [
      "clone",
      "-q",
      "--branch",
      TRACKED_BRANCH,
      "-c",
      `url.${bare}.insteadOf=${origin}`,
      origin,
      repo,
    ], home);
    fixtureGit(repo, ["config", "user.name", `Sandbox ${name}`], home);
    fixtureGit(repo, ["config", "user.email", `sandbox-${name}@example.test`], home);
    const harness = join(repo, ".mstar");
    mkdirSync(harness, { recursive: true });
    const hosts = join(dir, "host");
    mkdirSync(hosts, { recursive: true });
    const entry = process.env.MSTAR_CLI_ENTRY ?? BUILT_CLI_ENTRY;
    if (!existsSync(entry)) {
      throw new Error(`fixture: the locally built CLI is missing at ${entry}; run bun run --cwd packages/cli build`);
    }
    const environment = childEnvironment(home);
    let hostSequence = 0;

    const run = (args: readonly string[]): RunResult =>
      boundedRun([process.execPath, "run", entry, ...args], { cwd: repo, env: { ...environment } });
    const runJson = (args: readonly string[]): SandboxCommand => parseSandboxCommand(run(args));
    const writeJson = (name: string, value: unknown): string => {
      const path = join(hosts, `${String(hostSequence++)}-${name}.json`);
      writeFileSync(path, `${JSON.stringify(value)}\n`);
      return path;
    };
    const remote = ["store", "collaboration", "remote"] as const;
    return {
      name,
      dir,
      repo,
      harness,
      home,
      entry,
      environment,
      run,
      runJson,
      writeJson,
      outPath: (outName) => join(hosts, `${String(hostSequence++)}-${outName}.json`),
      readOut: (outPath) => JSON.parse(readFileSync(outPath, "utf8")) as Record<string, unknown>,
      status: () => runJson([...remote, "status", "--harness", harness]),
      bind: (check) =>
        runJson([
          ...remote,
          "bind",
          "--harness",
          harness,
          "--input",
          writeJson("bind", {
            version: 1,
            selectorCommit: this.requirePublished().commit,
            generation: this.requirePublished().generation,
            checks: [check],
          }),
        ]),
      init: () => runJson(["store", "init", "--harness", harness]),
      observe: (submission) =>
        runJson([...remote, "observe", "--harness", harness, "--input", writeJson("observe", submission)]),
    };
  }

  publish(generation: number, overrides: Readonly<Record<string, unknown>> = {}): PublishedSelector {
    const previous = this.published;
    const payload = {
      version: 2,
      repoKey: this.repoKey,
      generation,
      mode: "remote",
      phase: "active",
      binding: {
        provider: REMOTE_PROJECT.provider,
        workspaceId: REMOTE_PROJECT.workspaceId,
        teamId: REMOTE_PROJECT.teamId,
        projectId: REMOTE_PROJECT.projectId,
        journalIssueId: REMOTE_PROJECT.journalIssueId,
        writerId: REMOTE_PROJECT.writerId,
      },
      previous:
        previous === null
          ? null
          : { selectorCommit: previous.commit, generation: previous.generation, mode: "remote" },
      cutover:
        previous === null
          ? null
          : {
              operator: "fixture-operator",
              reviewedAt: "2026-11-22T00:00:00Z",
              sourceFenced: true,
              pendingOperationIds: [],
              verifiedTargetDigest: "f".repeat(64),
            },
      ...overrides,
    };
    writeFileSync(join(this.publisher, "authority.json"), `${JSON.stringify(payload, null, 2)}\n`);
    writeFileSync(join(this.publisher, "generation.txt"), `${String(generation)}-${String(Date.now())}-${String(Math.random())}\n`);
    fixtureGit(this.publisher, ["add", "authority.json", "generation.txt"]);
    fixtureGit(this.publisher, ["commit", "-q", "-m", `publish generation ${String(generation)}`]);
    fixtureGit(this.publisher, ["push", "-q", "--force", this.bare, `HEAD:${AUTHORITY_REF}`]);
    const commit = fixtureGit(this.publisher, ["rev-parse", "HEAD"]);
    this.published = { commit, generation };
    return this.published;
  }

  publishGitHub(
    generation: number,
    project: GitHubFixtureProject = GITHUB_REMOTE_PROJECT,
    overrides: Readonly<Record<string, unknown>> = {},
  ): PublishedSelector {
    const binding = {
      provider: "github",
      owner: project.owner,
      repo: project.repo,
      repositoryId: project.repositoryId,
      journalIssueId: project.journalIssueId,
      writerId: project.writerId,
      ...(project.audiencePolicy === undefined ? {} : { audiencePolicy: project.audiencePolicy }),
    };
    return this.publish(generation, { binding, ...overrides });
  }

  private nextGitHubRecordId(): string {
    this.githubRecordSequence += 1;
    return String(this.githubRecordSequence);
  }

  setIssues(issues: readonly FixtureIssue[]): void {
    this.issues = issues;
  }

  /** see packages/cli/test/support/remote-collaboration-fixture.ts - Replace the portable project document (identity, milestones) a traversal renders. */
  setProjectDocument(project: Readonly<Record<string, unknown>>): void {
    this.projectDocument = project;
  }

  conflict(permit: OutboxPermit): OutboxReceiptDocument {
    this.providerCalls.push({ kind: "send", operationId: permit.operationId });
    const frozen = permit.frozenRequest.event as RemoteEvent;
    if (frozen.change.kind === "repository-replace") {
      throw new Error("fixture: a repository replacement has no issue record to fork");
    }
    const observedRecords = [1, 2].map((index) => {
      const event: RemoteEvent = {
        ...frozen,
        operationId: randomUUID(),
        parents: [String(index).repeat(64)],
        change: {
          kind: frozen.change.kind,
          issueRef: frozen.change.issueRef,
          mstar: {
            ...frozen.change.mstar,
            fields: { ...(frozen.change.mstar.fields as Record<string, unknown>), revision: index + 1 },
          },
        },
      } as RemoteEvent;
      return {
        identity: {
          provider: "linear" as const,
          workspaceId: permit.binding.workspaceId,
          teamId: permit.binding.teamId,
          projectId: permit.binding.projectId,
          issueId: permit.frozenRequest.target ?? "",
        },
        recordId: randomUUID(),
        event,
        head: remoteEventHead(event),
      };
    });
    for (const observed of observedRecords) {
      this.effects.push({
        operationId: permit.operationId,
        attemptId: permit.attemptId,
        recordId: observed.recordId,
        identity: observed.identity,
        event: observed.event,
      });
    }
    return {
      version: 1,
      selectorCommit: permit.binding.selectorCommit,
      generation: permit.binding.generation,
      operationId: permit.operationId,
      attemptId: permit.attemptId,
      requestHash: permit.requestHash,
      observedAt: new Date().toISOString(),
      outcome: {
        kind: "conflict",
        expectedHeads: permit.frozenRequest.expectedHeads,
        observedHeads: observedRecords.map((entry) => entry.head).sort(),
        observedRecords: observedRecords.map(({ head: _head, ...entry }) => entry),
      },
    };
  }

  conflictGitHub(permit: GitHubOutboxPermit): OutboxReceiptDocument {
    this.providerCalls.push({ kind: "send", operationId: permit.operationId });
    const frozen = permit.frozenRequest.event as RemoteEvent;
    if (frozen.change.kind === "repository-replace") {
      throw new Error("fixture: a repository replacement has no issue record to fork");
    }
    const observedRecords = [1, 2].map((index) => {
      const event: RemoteEvent = {
        ...frozen,
        operationId: randomUUID(),
        parents: [String(index).repeat(64)],
        change: {
          kind: frozen.change.kind,
          issueRef: frozen.change.issueRef,
          mstar: {
            ...frozen.change.mstar,
            fields: { ...(frozen.change.mstar.fields as Record<string, unknown>), revision: index + 1 },
          },
        },
      } as RemoteEvent;
      return {
        identity: {
          provider: "github" as const,
          owner: permit.binding.owner,
          repo: permit.binding.repo,
          repositoryId: permit.binding.repositoryId,
          issueId: permit.frozenRequest.target ?? "",
        },
        recordId: this.nextGitHubRecordId(),
        event,
        head: remoteEventHead(event),
      };
    });
    for (const observed of observedRecords) {
      this.effects.push({
        operationId: permit.operationId,
        attemptId: permit.attemptId,
        recordId: observed.recordId,
        identity: observed.identity,
        event: observed.event,
      });
    }
    return {
      version: 1,
      selectorCommit: permit.binding.selectorCommit,
      generation: permit.binding.generation,
      operationId: permit.operationId,
      attemptId: permit.attemptId,
      requestHash: permit.requestHash,
      observedAt: new Date().toISOString(),
      outcome: {
        kind: "conflict",
        expectedHeads: permit.frozenRequest.expectedHeads,
        observedHeads: observedRecords.map((entry) => entry.head).sort(),
        observedRecords: observedRecords.map(({ head: _head, ...entry }) => entry),
      },
    };
  }

  setAttemptObservable(permit: OutboxPermit | GitHubOutboxPermit, observable: "stale" | "sole" | "duplicated"): void {
    const owned = (effect: ProviderEffect): boolean =>
      effect.operationId === permit.operationId && effect.attemptId === permit.attemptId;
    for (let index = this.withheld.length - 1; index >= 0; index -= 1) {
      const effect = this.withheld[index]!;
      if (!owned(effect)) continue;
      this.withheld.splice(index, 1);
      this.effects.push(effect);
    }
    const [record] = this.effects.filter(owned);
    if (record === undefined) {
      throw new Error(`fixture: the provider holds no record for attempt ${permit.attemptId}`);
    }
    for (let index = this.effects.length - 1; index >= 0; index -= 1) {
      const effect = this.effects[index]!;
      if (owned(effect) && effect.recordId !== record.recordId) this.effects.splice(index, 1);
    }
    if (observable === "duplicated") {
      const duplicateRecordId =
        record.identity.provider === "github" ? this.nextGitHubRecordId() : randomUUID();
      this.effects.push({ ...record, recordId: duplicateRecordId });
    }
    if (observable === "stale") {
      this.effects.splice(this.effects.indexOf(record), 1);
      this.withheld.push(record);
    }
  }

  confirmedIssue(operationId: string): ProviderIssueRecord | null {
    const effect = this.effects.find((entry) => entry.operationId === operationId);
    return effect === undefined ? null : providerRecord(effect);
  }

  discardEffects(operationId: string): void {
    for (let index = this.effects.length - 1; index >= 0; index -= 1) {
      if (this.effects[index]!.operationId === operationId) this.effects.splice(index, 1);
    }
  }

  seedRecord(issueId: string, record: ProviderIssueRecord): void {
    this.seeded.push({ issueId, record });
  }

  private recordFor(issueId: string): ProviderIssueRecord | null {
    const effect = this.effects.find((entry) => entry.identity.issueId === issueId);
    if (effect !== undefined) return providerRecord(effect);
    return this.seeded.find((entry) => entry.issueId === issueId)?.record ?? null;
  }

  send(permit: OutboxPermit): OutboxReceiptDocument {
    this.providerCalls.push({ kind: "send", operationId: permit.operationId });
    const recordId = randomUUID();
    const identity = {
      provider: "linear",
      workspaceId: permit.binding.workspaceId,
      teamId: permit.binding.teamId,
      projectId: permit.binding.projectId,
      issueId: permit.frozenRequest.target ?? recordId,
    };
    this.effects.push({
      operationId: permit.operationId,
      attemptId: permit.attemptId,
      recordId,
      identity,
      event: permit.frozenRequest.event as RemoteEvent,
    });
    return {
      version: 1,
      selectorCommit: permit.binding.selectorCommit,
      generation: permit.binding.generation,
      operationId: permit.operationId,
      attemptId: permit.attemptId,
      requestHash: permit.requestHash,
      observedAt: new Date().toISOString(),
      outcome: { kind: "confirmed", identity, recordId, event: permit.frozenRequest.event },
    };
  }

  sendGitHub(permit: GitHubOutboxPermit, explicitRecordId?: string): OutboxReceiptDocument {
    this.providerCalls.push({ kind: "send", operationId: permit.operationId });
    const frozen = permit.frozenRequest.event as RemoteEvent;
    const isCreate = frozen.change.kind === "issue-create";
    const recordId = explicitRecordId ?? (isCreate && permit.frozenRequest.target !== null ? permit.frozenRequest.target : this.nextGitHubRecordId());
    const identity = {
      provider: "github",
      owner: permit.binding.owner,
      repo: permit.binding.repo,
      repositoryId: permit.binding.repositoryId,
      issueId: permit.frozenRequest.target ?? recordId,
    };
    this.effects.push({
      operationId: permit.operationId,
      attemptId: permit.attemptId,
      recordId,
      identity,
      event: frozen,
    });
    return {
      version: 1,
      selectorCommit: permit.binding.selectorCommit,
      generation: permit.binding.generation,
      operationId: permit.operationId,
      attemptId: permit.attemptId,
      requestHash: permit.requestHash,
      observedAt: new Date().toISOString(),
      outcome: { kind: "confirmed", identity, recordId, event: frozen },
    };
  }

  lookup(intent: OutboxIntent): OutboxReceiptDocument {
    this.providerCalls.push({ kind: "lookup", operationId: intent.operationId });
    const found = this.effects.filter(
      (effect) => effect.operationId === intent.operationId && effect.attemptId === intent.attemptId,
    );
    const envelope = {
      version: 1 as const,
      selectorCommit: intent.binding.selectorCommit,
      generation: intent.generation,
      operationId: intent.operationId,
      attemptId: intent.attemptId,
      requestHash: intent.requestHash,
      observedAt: new Date().toISOString(),
    };
    if (found.length === 1) {
      const [only] = found;
      return { ...envelope, outcome: { kind: "confirmed", identity: only!.identity, recordId: only!.recordId, event: only!.event } };
    }
    const reason = found.length === 0 ? ("not-found" as const) : ("ambiguous" as const);
    return { ...envelope, outcome: { kind: "unconfirmed", reason } };
  }

  lookupGitHub(intent: GitHubOutboxIntent): OutboxReceiptDocument {
    this.providerCalls.push({ kind: "lookup", operationId: intent.operationId });
    const targetDigest = intent.event != null ? remoteEventHead(intent.event) : null;
    const found = this.effects.filter((effect) => {
      if (effect.identity.provider !== "github") return false;
      if (effect.identity.repositoryId !== intent.binding.repositoryId) return false;
      if (targetDigest !== null) {
        const expectedTarget = intent.target ?? intent.binding.journalIssueId;
        return remoteEventHead(effect.event) === targetDigest && effect.identity.issueId === expectedTarget;
      }
      return effect.operationId === intent.operationId && effect.attemptId === intent.attemptId;
    });
    const envelope = {
      version: 1 as const,
      selectorCommit: intent.binding.selectorCommit,
      generation: intent.generation,
      operationId: intent.operationId,
      attemptId: intent.attemptId,
      requestHash: intent.requestHash,
      observedAt: new Date().toISOString(),
    };
    if (found.length === 1) {
      const [only] = found;
      return { ...envelope, outcome: { kind: "confirmed", identity: only!.identity, recordId: only!.recordId, event: only!.event } };
    }
    const reason = found.length === 0 ? ("not-found" as const) : ("ambiguous" as const);
    return { ...envelope, outcome: { kind: "unconfirmed", reason } };
  }

  verify(project: FixtureProject = REMOTE_PROJECT): ScopeCheckDocument {
    return {
      scope: {
        provider: "linear",
        workspaceId: project.workspaceId,
        teamId: project.teamId,
        projectId: project.projectId,
      },
      journalIssueId: project.journalIssueId,
      checkedAt: new Date(Date.now() - 1_000).toISOString(),
      outcome: {
        kind: "verified",
        readerId: "fixture-reader",
        writerId: project.writerId,
        capabilities: {
          fullRead: true,
          appendOnly: true,
          exactLookup: true,
          fieldFidelity: true,
          privateAudience: true,
        },
      },
    };
  }

  verifyGitHub(
    project: GitHubFixtureProject = GITHUB_REMOTE_PROJECT,
    options: Readonly<{
      privateAudience?: boolean;
      audiencePolicy?: AudiencePolicy;
      checkedAt?: string;
      outcomeKind?: "unavailable" | "scope-mismatch" | "denied" | "revoked" | "unsafe-fidelity";
    }> = {},
  ): GitHubScopeCheckDocument {
    const policy = options.audiencePolicy;
    return {
      scope: {
        provider: "github",
        owner: project.owner,
        repo: project.repo,
        repositoryId: project.repositoryId,
      },
      journalIssueId: project.journalIssueId,
      ...(policy === undefined ? {} : { audiencePolicy: policy }),
      checkedAt: options.checkedAt ?? new Date(Date.now() - 1_000).toISOString(),
      outcome:
        options.outcomeKind !== undefined
          ? { kind: options.outcomeKind }
          : {
              kind: "verified",
              readerId: "900001",
              writerId: project.writerId,
              capabilities: {
                fullRead: true,
                appendOnly: true,
                exactLookup: true,
                fieldFidelity: true,
                privateAudience: options.privateAudience ?? true,
              },
            },
    };
  }

  observeGitHub(
    project: GitHubFixtureProject = GITHUB_REMOTE_PROJECT,
    expectRevision = 0,
    options: Readonly<{
      privateAudience?: boolean;
      audiencePolicy?: AudiencePolicy;
      checkedAt?: string;
      coverage?:
        | Readonly<{ kind: "complete" }>
        | Readonly<{ kind: "partial"; stream: "issues" | "comments" | "journal"; nextCursor: string | null; code: string }>;
      projectHead?: readonly string[] | null;
      snapshotAsOf?: string;
    }> = {},
  ): GitHubObservationDocument {
    const published = this.requirePublished();
    const check = this.verifyGitHub(project, {
      privateAudience: options.privateAudience,
      audiencePolicy: options.audiencePolicy,
      checkedAt: options.checkedAt,
    });
    return {
      version: 1,
      selectorCommit: published.commit,
      generation: published.generation,
      check,
      expectRevision,
      snapshot: {
        asOf: options.snapshotAsOf ?? new Date(Date.parse(check.checkedAt) - 5_000).toISOString(),
        coverage: options.coverage ?? { kind: "complete" },
        project: {
          head: options.projectHead === undefined ? null : options.projectHead,
          binding: check.scope,
          milestones: [],
          ...this.projectDocument,
        },
        issues: this.issues.map((issue) => {
          const record = this.recordFor(issue.issueId);
          return {
            identity: {
              provider: "github",
              owner: project.owner,
              repo: project.repo,
              repositoryId: project.repositoryId,
              issueId: issue.issueId,
            },
            nativeTitle: issue.title,
            nativeStatus: issue.status,
            providerUpdatedAt: issue.updatedAt,
            mstar: record === null ? null : { issueRef: record.issueRef, head: record.head, ...record.subject },
          };
        }),
      },
    };
  }

  observe(project: FixtureProject = REMOTE_PROJECT, expectRevision = 0): ObservationDocument {
    const published = this.requirePublished();
    const check = this.verify(project);
    return {
      version: 1,
      selectorCommit: published.commit,
      generation: published.generation,
      check,
      expectRevision,
      snapshot: {
        asOf: new Date(Date.parse(check.checkedAt) - 5_000).toISOString(),
        coverage: { kind: "complete" },
        project: {
          head: ["1".repeat(64)],
          binding: check.scope,
          milestones: [],
          ...this.projectDocument,
        },
        issues: this.issues.map((issue) => {
          const record = this.recordFor(issue.issueId);
          return {
            identity: {
              provider: "linear",
              workspaceId: project.workspaceId,
              teamId: project.teamId,
              projectId: project.projectId,
              issueId: issue.issueId,
            },
            nativeTitle: issue.title,
            nativeStatus: issue.status,
            providerUpdatedAt: issue.updatedAt,
            mstar: record === null ? null : { issueRef: record.issueRef, head: record.head, ...record.subject },
          };
        }),
      },
    };
  }

  cachePath(sandbox: RemoteSandbox): string {
    const found: string[] = [];
    const walk = (dir: string): void => {
      for (const entry of readdirSync(dir, { withFileTypes: true })) {
        const path = join(dir, entry.name);
        if (entry.isDirectory()) walk(path);
        else if (entry.name === "collaboration.db") found.push(path);
      }
    };
    walk(join(sandbox.home, ".mstar"));
    if (found.length !== 1) throw new Error(`fixture: expected one remote cache for ${sandbox.name}, found ${String(found.length)}`);
    return found[0]!;
  }

  private requirePublished(): PublishedSelector {
    if (this.published === null) throw new Error("fixture: no selector has been published");
    return this.published;
  }
}
