import { execFileSync } from "node:child_process";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import {
  type ProviderProjectScope,
  type RemoteSnapshot,
  type ScopeCapabilities,
  type ScopeCheck,
} from "./domains/collaboration/collaboration-remote.js";
import type { StoreContext } from "./kernel/contracts.js";

export const REMOTE_SELECTOR_REF = "refs/heads/mstar-collaboration-authority";

export const REMOTE_IDS = {
  projectId: "fixture-project",
  workspaceId: "11111111-1111-4111-8111-111111111111",
  teamId: "22222222-2222-4222-8222-222222222222",
  providerProjectId: "33333333-3333-4333-8333-333333333333",
  markedIssueId: "66666666-6666-4666-8666-666666666666",
  providerOnlyIssueId: "77777777-7777-4777-8777-777777777777",
  issueRef: "mstar:issue:aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa",
  secondIssueRef: "mstar:issue:bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb",
} as const;

/** note: The generated selectors the fixture published, for exact assertions. */
export const FIXTURE_AT = "2026-11-20T00:00:00.000Z";

function git(cwd: string, ...args: string[]): string {
  return execFileSync("git", args, { cwd, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] }).trim();
}

export type RemoteScopeFixture = {
  repo: string;
  harness: string;
  origin: string;
  bare: string;
  repoKey: string;
  context(): StoreContext;
  publish(overrides?: Record<string, unknown>): string;
  batch(commit: string, generation?: number, extra?: ScopeCheck[]): { version: 1; selectorCommit: string; generation: number; checks: ScopeCheck[] };
};

/**
 * One isolated remote checkout: unique canonical origin (its own lane path), a
 * bare origin the selector is pushed to, and the checkout that resolves it.
 */
export function createRemoteScope(root: string, name: string): RemoteScopeFixture {
  const slug = `${name}-${Math.random().toString(36).slice(2, 10)}`;
  const origin = `https://github.com/remote-fixture/${slug}.git`;
  const repoKey = `github.com/remote-fixture/${slug}`;
  const bare = join(root, `remote-origin-${slug}.git`);
  git(root, "init", "-q", "--bare", bare);
  const repo = join(root, `remote-repo-${slug}`);
  mkdirSync(repo, { recursive: true });
  git(repo, "init", "-q");
  git(repo, "config", "user.name", "Remote Store Test");
  git(repo, "config", "user.email", "remote-store@example.test");
  git(repo, "config", "remote.origin.url", origin);
  git(repo, "config", `url.${bare}.insteadOf`, origin);
  writeFileSync(join(repo, ".mstarc"), "[collaboration]\nmode=remote\n");
  const harness = join(repo, ".mstar");
  mkdirSync(harness, { recursive: true });
  const publisher = join(root, `remote-publisher-${slug}`);
  mkdirSync(publisher, { recursive: true });
  git(publisher, "init", "-q");
  git(publisher, "config", "user.name", "Remote Selector Test");
  git(publisher, "config", "user.email", "publisher@example.test");
  const context: StoreContext = { harnessDir: harness, checkoutRoot: repo };
  return {
    repo,
    harness,
    origin,
    bare: bare,
    repoKey,
    context: () => context,
    publish(overrides = {}) {
      const payload = {
        version: 2,
        repoKey,
        generation: 3,
        mode: "remote",
        phase: "active",
        binding: {
          provider: "linear",
          workspaceId: REMOTE_IDS.workspaceId,
          teamId: REMOTE_IDS.teamId,
          projectId: REMOTE_IDS.providerProjectId,
        },
        previous: null,
        cutover: null,
        ...overrides,
      };
      writeFileSync(join(publisher, "authority.json"), `${JSON.stringify(payload, null, 2)}\n`);
      git(publisher, "add", "authority.json");
      git(publisher, "commit", "-q", "-m", "publish selector");
      git(publisher, "push", "-q", "--force", bare, `HEAD:${REMOTE_SELECTOR_REF}`);
      return git(publisher, "rev-parse", "HEAD");
    },
    batch(commit, generation = 3, extra: ScopeCheck[] = []) {
      return { version: 1, selectorCommit: commit, generation, checks: [positiveCheck(), ...extra] };
    },
  };
}

export function providerScope(): ProviderProjectScope {
  return {
    provider: "linear",
    workspaceId: REMOTE_IDS.workspaceId,
    teamId: REMOTE_IDS.teamId,
    projectId: REMOTE_IDS.providerProjectId,
  };
}

const CAPABILITIES: ScopeCapabilities = {
  fullRead: true,
  appendOnly: true,
  exactLookup: true,
  fieldFidelity: true,
  privateAudience: true,
};

/** note: A positive check, current unless the caller overrides `checkedAt`. */
export function positiveCheck(overrides: Partial<ScopeCheck> = {}): ScopeCheck {
  return {
    scope: providerScope(),
    checkedAt: new Date(Date.now() - 1_000).toISOString(),
    outcome: { kind: "verified", readerId: "reader-one", capabilities: CAPABILITIES },
    ...overrides,
  };
}

export function negativeCheck(overrides: Partial<ScopeCheck> = {}): ScopeCheck {
  return {
    ...positiveCheck(),
    ...overrides,
    outcome: { kind: "denied" },
  };
}

function mstarIssue(check: ScopeCheck, overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    identity: { ...check.scope, issueId: REMOTE_IDS.markedIssueId },
    nativeTitle: "Native title one",
    nativeStatus: "Todo",
    providerUpdatedAt: FIXTURE_AT,
    mstar: {
      issueRef: REMOTE_IDS.issueRef,
      fields: {
        title: "Adopted title",
        kind: "bug",
        severity: "high",
        disposition: "open",
        impact: "Users cannot ingest the project journal.",
        acceptance: "A complete observation is stored and served.",
        owner: "fullstack-dev",
        registeredAt: FIXTURE_AT,
        closedAt: null,
        closureNote: null,
        createdAt: FIXTURE_AT,
        updatedAt: FIXTURE_AT,
        revision: 1,
        milestoneId: "milestone-1",
      },
      occurrences: [
        {
          eventId: "11111111-1111-4111-8111-111111111111",
          occurrenceKey: "occurrence-one",
          sourceKind: "review",
          sourceIdentity: "review:fixture",
          rootCauseKey: "remote.observation",
          acceptanceKey: "remote.observation.stored",
          location: "packages/engine/src/collaboration-remote.ts",
          observedBehavior: "The store refused a complete scope.",
          evidence: ["review-fixture"],
          discoveredAt: FIXTURE_AT,
          recordedAt: FIXTURE_AT,
          imported: false,
        },
      ],
      transitions: [],
      relations: [{ relation: "related", target: REMOTE_IDS.secondIssueRef }],
      provenance: [
        {
          eventId: "33333333-3333-4333-8333-333333333333",
          kind: "plan",
          target: "20261122-remote-authority",
          sourceHash: "3".repeat(64),
          origin: "scoped",
          legacyProject: null,
          legacyBucket: null,
          legacyEntryId: null,
          legacyRecord: null,
          importedAt: null,
        },
      ],
      ...((overrides.mstar as Record<string, unknown> | undefined) ?? {}),
    },
  };
}

/** note: A complete fixture scope: project binding, milestone and both issues. */
export function completeSnapshot(check: ScopeCheck = positiveCheck()): RemoteSnapshot {
  return {
    asOf: new Date(Date.parse(check.checkedAt) - 5_000).toISOString(),
    coverage: { kind: "complete" },
    project: {
      binding: check.scope,
      milestones: [
        {
          milestoneId: "milestone-1",
          name: "First delivery",
          effortSessions: 3,
          status: "active",
          ordinal: 0,
          revision: 1,
          createdAt: FIXTURE_AT,
          updatedAt: FIXTURE_AT,
        },
      ],
    },
    issues: [
      mstarIssue(check) as never,
      {
        identity: { ...check.scope, issueId: REMOTE_IDS.providerOnlyIssueId },
        nativeTitle: "Unmarked native issue",
        nativeStatus: "Done",
        providerUpdatedAt: FIXTURE_AT,
        mstar: null,
      },
    ],
  };
}

/** note: The same project with ONE declared stream gap: issues only up to a cursor. */
export function partialSnapshot(check: ScopeCheck = positiveCheck()): RemoteSnapshot {
  return {
    ...completeSnapshot(check),
    coverage: { kind: "partial", stream: "issues", nextCursor: "cursor-2", code: "remote.observation.partial" },
  };
}

/** note: The observation submission the Host Agent posts for one snapshot. */
export function submission(commit: string, check: ScopeCheck, snapshot: RemoteSnapshot | null, expectRevision: number) {
  return { version: 1 as const, selectorCommit: commit, generation: 3, check, expectRevision, snapshot };
}
