import { execFileSync } from "node:child_process";
import { randomUUID } from "node:crypto";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { afterAll, describe, expect, test } from "bun:test";
import { resolveCollaborationLocation } from "../../kernel/collaboration-identity.js";
import type { StoreContext } from "../../kernel/store-db.js";
import {
  bindRemoteAuthority,
  dispatchRemoteIntent,
  ingestRemoteObservation,
  prepareRemoteAdoption,
  readRemoteIntent,
  readRemoteStatus,
  recordRemoteReceipt,
  remoteEventHead,
  type GitHubProjectScope,
  type RemoteSnapshot,
  type ScopeCheck,
} from "./collaboration-remote.js";
import { openRemoteReadView, remoteIssuePage, remoteIssueRead } from "./collaboration-remote-read.js";

const ROOT = mkdtempSync(join(tmpdir(), "mstar-github-remote-"));
afterAll(() => {
  rmSync(ROOT, { recursive: true, force: true });
});

const GH = {
  owner: "octo-org",
  repo: "widgets",
  repositoryId: "123456789",
  journalIssueId: "900000001",
  writerId: "420001",
  unmarkedIssueId: "900000002",
  markedIssueId: "900000003",
  issueRef: "mstar:issue:aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa",
} as const;

const LINEAR_IDS = {
  workspaceId: "11111111-1111-4111-8111-111111111111",
  teamId: "22222222-2222-4222-8222-222222222222",
  projectId: "33333333-3333-4333-8333-333333333333",
  journalIssueId: "44444444-4444-4444-8444-444444444444",
  writerId: "55555555-5555-4555-8555-555555555555",
} as const;

function git(cwd: string, ...args: string[]): string {
  return execFileSync("git", args, { cwd, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] }).trim();
}

function githubScope(overrides: Partial<GitHubProjectScope> = {}): GitHubProjectScope {
  return {
    provider: "github",
    owner: GH.owner,
    repo: GH.repo,
    repositoryId: GH.repositoryId,
    ...overrides,
  };
}

function createScope(name: string, binding: Record<string, unknown>) {
  const slug = `${name}-${Math.random().toString(36).slice(2, 10)}`;
  const origin = `https://github.com/remote-fixture/${slug}.git`;
  const repoKey = `github.com/remote-fixture/${slug}`;
  const bare = join(ROOT, `origin-${slug}.git`);
  git(ROOT, "init", "-q", "--bare", bare);
  const repo = join(ROOT, `repo-${slug}`);
  mkdirSync(repo, { recursive: true });
  git(repo, "init", "-q");
  git(repo, "config", "user.name", "GitHub Remote Test");
  git(repo, "config", "user.email", "gh-remote@example.test");
  git(repo, "config", "remote.origin.url", origin);
  git(repo, "config", `url.${bare}.insteadOf`, origin);
  writeFileSync(join(repo, ".mstarc"), "[collaboration]\nmode=remote\n");
  const harness = join(repo, ".mstar");
  mkdirSync(harness, { recursive: true });
  const publisher = join(ROOT, `pub-${slug}`);
  mkdirSync(publisher, { recursive: true });
  git(publisher, "init", "-q");
  git(publisher, "config", "user.name", "GitHub Publisher Test");
  git(publisher, "config", "user.email", "gh-pub@example.test");
  const context: StoreContext = { harnessDir: harness, checkoutRoot: repo };
  const publish = (generation = 1, nextBinding: Record<string, unknown> = binding): string => {
    const payload = {
      version: 2,
      repoKey,
      generation,
      mode: "remote",
      phase: "active",
      binding: nextBinding,
      previous: null,
      cutover: null,
    };
    writeFileSync(join(publisher, "authority.json"), `${JSON.stringify(payload, null, 2)}\n`);
    git(publisher, "add", "authority.json");
    git(publisher, "commit", "-q", "-m", "publish selector");
    git(publisher, "push", "-q", "--force", bare, "HEAD:refs/heads/mstar-collaboration-authority");
    return git(publisher, "rev-parse", "HEAD");
  };
  return { repo, harness, repoKey, context, publish };
}

function ghCheck(overrides: Partial<ScopeCheck> & { privateAudience?: boolean } = {}): ScopeCheck {
  const { privateAudience = true, ...rest } = overrides;
  return {
    scope: githubScope(),
    journalIssueId: GH.journalIssueId,
    checkedAt: new Date(Date.now() - 500).toISOString(),
    outcome: {
      kind: "verified",
      readerId: "900001",
      writerId: GH.writerId,
      capabilities: {
        fullRead: true,
        appendOnly: true,
        exactLookup: true,
        fieldFidelity: true,
        privateAudience,
      },
    },
    ...rest,
  };
}

function ghSnapshot(asOf: string, issues: RemoteSnapshot["issues"] = []): RemoteSnapshot {
  return {
    asOf,
    coverage: { kind: "complete" },
    project: {
      head: null,
      binding: githubScope(),
      milestones: [],
    },
    issues,
  };
}

function ghBinding(audiencePolicy?: "private-required" | "public-opt-in"): Record<string, unknown> {
  return {
    provider: "github",
    owner: GH.owner,
    repo: GH.repo,
    repositoryId: GH.repositoryId,
    journalIssueId: GH.journalIssueId,
    writerId: GH.writerId,
    ...(audiencePolicy === undefined ? {} : { audiencePolicy }),
  };
}

function linearBinding(): Record<string, unknown> {
  return {
    provider: "linear",
    workspaceId: LINEAR_IDS.workspaceId,
    teamId: LINEAR_IDS.teamId,
    projectId: LINEAR_IDS.projectId,
    journalIssueId: LINEAR_IDS.journalIssueId,
    writerId: LINEAR_IDS.writerId,
  };
}

describe("GitHub Issues remote provider (Stage 2.3)", () => {
  test("binds, observes, persists null Linear cols, and surfaces audiencePolicy + privateAudience in status", async () => {
    const scope = createScope("gh-private", ghBinding());
    const commit = scope.publish(1);
    const check = ghCheck({ privateAudience: true });
    await bindRemoteAuthority(scope.context, { version: 1, selectorCommit: commit, generation: 1, checks: [check] });

    const location = resolveCollaborationLocation(scope.context);
    const db = new DatabaseSync(location.dbPath);
    try {
      const row = db
        .prepare(
          "select provider, workspace_id, team_id, provider_project_id, github_owner, github_repo, " +
            "github_repository_id, audience_policy from remote_bindings where generation = 1",
        )
        .get() as Record<string, unknown>;
      expect(row).toEqual({
        provider: "github",
        workspace_id: null,
        team_id: null,
        provider_project_id: null,
        github_owner: GH.owner,
        github_repo: GH.repo,
        github_repository_id: GH.repositoryId,
        audience_policy: "private-required",
      });
    } finally {
      db.close();
    }

    const observeCheck = ghCheck({ privateAudience: true });
    await ingestRemoteObservation(scope.context, {
      version: 1,
      selectorCommit: commit,
      generation: 1,
      check: observeCheck,
      expectRevision: 0,
      snapshot: ghSnapshot(observeCheck.checkedAt),
    });

    const status = await readRemoteStatus(scope.context);
    expect(status.available).toBe(true);
    expect(status.project.scope).toEqual(githubScope());
    expect(status.project.audiencePolicy).toBe("private-required");
    expect(status.project.privateAudience).toBe(true);
  });

  test("dual-declaration public-opt-in gate enforces all refusal and admission cases", async () => {
    // 1. Selector private-required (default) + host omitted + privateAudience: false -> remote.unsafe-fidelity
    {
      const scope = createScope("gate-default-false", ghBinding());
      const commit = scope.publish(1);
      await expect(
        bindRemoteAuthority(scope.context, {
          version: 1,
          selectorCommit: commit,
          generation: 1,
          checks: [ghCheck({ privateAudience: false })],
        }),
      ).rejects.toMatchObject({ code: "remote.unsafe-fidelity" });
    }

    // 2. Selector private-required + host public-opt-in + privateAudience: false -> remote.unsafe-fidelity
    {
      const scope = createScope("gate-host-only", ghBinding("private-required"));
      const commit = scope.publish(1);
      await expect(
        bindRemoteAuthority(scope.context, {
          version: 1,
          selectorCommit: commit,
          generation: 1,
          checks: [ghCheck({ privateAudience: false, audiencePolicy: "public-opt-in" })],
        }),
      ).rejects.toMatchObject({ code: "remote.unsafe-fidelity" });
    }

    // 3. Selector public-opt-in + host omitted / private-required + privateAudience: false -> remote.scope-mismatch
    {
      const scope = createScope("gate-selector-only", ghBinding("public-opt-in"));
      const commit = scope.publish(1);
      await expect(
        bindRemoteAuthority(scope.context, {
          version: 1,
          selectorCommit: commit,
          generation: 1,
          checks: [ghCheck({ privateAudience: false })],
        }),
      ).rejects.toMatchObject({ code: "remote.scope-mismatch" });
      await expect(
        bindRemoteAuthority(scope.context, {
          version: 1,
          selectorCommit: commit,
          generation: 1,
          checks: [ghCheck({ privateAudience: false, audiencePolicy: "private-required" })],
        }),
      ).rejects.toMatchObject({ code: "remote.scope-mismatch" });
    }

    // 4. Selector public-opt-in + privateAudience: true -> remote.scope-mismatch
    {
      const scope = createScope("gate-now-private", ghBinding("public-opt-in"));
      const commit = scope.publish(1);
      await expect(
        bindRemoteAuthority(scope.context, {
          version: 1,
          selectorCommit: commit,
          generation: 1,
          checks: [ghCheck({ privateAudience: true, audiencePolicy: "public-opt-in" })],
        }),
      ).rejects.toMatchObject({ code: "remote.scope-mismatch" });
    }

    // 5. Selector public-opt-in + host public-opt-in + privateAudience: false -> accepted & persisted
    {
      const scope = createScope("gate-dual-opt-in", ghBinding("public-opt-in"));
      const commit = scope.publish(1);
      const check = ghCheck({ privateAudience: false, audiencePolicy: "public-opt-in" });
      await bindRemoteAuthority(scope.context, { version: 1, selectorCommit: commit, generation: 1, checks: [check] });

      const obsCheck = ghCheck({ privateAudience: false, audiencePolicy: "public-opt-in" });
      await ingestRemoteObservation(scope.context, {
        version: 1,
        selectorCommit: commit,
        generation: 1,
        check: obsCheck,
        expectRevision: 0,
        snapshot: ghSnapshot(obsCheck.checkedAt),
      });

      const status = await readRemoteStatus(scope.context);
      expect(status.available).toBe(true);
      expect(status.project.audiencePolicy).toBe("public-opt-in");
      expect(status.project.privateAudience).toBe(false);

      // Subsequent observe reverting host declaration fails closed
      const unacked = ghCheck({ privateAudience: false, audiencePolicy: "private-required" });
      await expect(
        ingestRemoteObservation(scope.context, {
          version: 1,
          selectorCommit: commit,
          generation: 1,
          check: unacked,
          expectRevision: 1,
          snapshot: ghSnapshot(unacked.checkedAt),
        }),
      ).rejects.toMatchObject({ code: "remote.scope-mismatch" });
    }

    // 6. Linear + host public-opt-in -> remote.unsafe-fidelity
    {
      const scope = createScope("gate-linear-public", linearBinding());
      const commit = scope.publish(1);
      await expect(
        bindRemoteAuthority(scope.context, {
          version: 1,
          selectorCommit: commit,
          generation: 1,
          checks: [{
            scope: {
              provider: "linear",
              workspaceId: LINEAR_IDS.workspaceId,
              teamId: LINEAR_IDS.teamId,
              projectId: LINEAR_IDS.projectId,
            },
            journalIssueId: LINEAR_IDS.journalIssueId,
            audiencePolicy: "public-opt-in",
            checkedAt: new Date(Date.now() - 500).toISOString(),
            outcome: {
              kind: "verified",
              readerId: "reader-1",
              writerId: LINEAR_IDS.writerId,
              capabilities: {
                fullRead: true,
                appendOnly: true,
                exactLookup: true,
                fieldFidelity: true,
                privateAudience: true,
              },
            },
          }],
        }),
      ).rejects.toMatchObject({ code: "remote.unsafe-fidelity" });
    }
  });

  test("rejects renamed GitHub owner/repo slug even with same repositoryId", async () => {
    const scope = createScope("gh-rename", ghBinding());
    const commit = scope.publish(1);
    const renamed = ghCheck({ scope: githubScope({ owner: "renamed-org", repo: "widgets" }) });
    await expect(
      bindRemoteAuthority(scope.context, { version: 1, selectorCommit: commit, generation: 1, checks: [renamed] }),
    ).rejects.toMatchObject({ code: "remote.scope-mismatch" });
  });

  test("adopts, dispatches, confirms receipt, and reads a GitHub issue by immutable numeric ID", async () => {
    const scope = createScope("gh-adopt", ghBinding("public-opt-in"));
    const commit = scope.publish(1);
    const check = ghCheck({ privateAudience: false, audiencePolicy: "public-opt-in" });
    await bindRemoteAuthority(scope.context, { version: 1, selectorCommit: commit, generation: 1, checks: [check] });

    const unmarkedIssue: RemoteSnapshot["issues"][number] = {
      identity: { ...githubScope(), issueId: GH.unmarkedIssueId },
      nativeTitle: "Unmarked native GitHub bug",
      nativeStatus: "open",
      providerUpdatedAt: check.checkedAt,
      mstar: null,
    };
    const obsCheck = ghCheck({ privateAudience: false, audiencePolicy: "public-opt-in" });
    await ingestRemoteObservation(scope.context, {
      version: 1,
      selectorCommit: commit,
      generation: 1,
      check: obsCheck,
      expectRevision: 0,
      snapshot: ghSnapshot(obsCheck.checkedAt, [unmarkedIssue]),
    });

    // Rejects mutable #number and Linear UUID on GitHub binding
    const badOp = randomUUID();
    await expect(
      prepareRemoteAdoption(scope.context, {
        issueId: "#42",
        operationId: badOp,
        adoption: {
          version: 1,
          kind: "new",
          capture: {
            kind: "bug",
            severity: "high",
            impact: "blocks ci",
            acceptance: "ci passes",
            sourceIdentity: "test",
            rootCauseKey: "gh-root",
            acceptanceKey: "gh-acc",
            occurrenceKey: "gh-occ",
            sourceKind: "test",
            location: "src/index.ts",
            observedBehavior: "fails",
            evidence: ["log"],
            discoveredAt: check.checkedAt,
          },
        },
      }),
    ).rejects.toMatchObject({ code: "remote.input-invalid" });

    await expect(
      prepareRemoteAdoption(scope.context, {
        issueId: LINEAR_IDS.journalIssueId,
        operationId: badOp,
        adoption: {
          version: 1,
          kind: "new",
          capture: {
            kind: "bug",
            severity: "high",
            impact: "blocks ci",
            acceptance: "ci passes",
            sourceIdentity: "test",
            rootCauseKey: "gh-root",
            acceptanceKey: "gh-acc",
            occurrenceKey: "gh-occ",
            sourceKind: "test",
            location: "src/index.ts",
            observedBehavior: "fails",
            evidence: ["log"],
            discoveredAt: check.checkedAt,
          },
        },
      }),
    ).rejects.toMatchObject({ code: "remote.input-invalid" });

    // Valid adoption with immutable numeric GitHub issue ID
    const opId = randomUUID();
    const intent = await prepareRemoteAdoption(scope.context, {
      issueId: GH.unmarkedIssueId,
      operationId: opId,
      adoption: {
        version: 1,
        kind: "new",
        capture: {
          kind: "bug",
          severity: "high",
          impact: "blocks ci",
          acceptance: "ci passes",
          sourceIdentity: "test",
          rootCauseKey: "gh-root",
          acceptanceKey: "gh-acc",
          occurrenceKey: "gh-occ",
          sourceKind: "test",
          location: "src/index.ts",
          observedBehavior: "fails",
          evidence: ["log"],
          discoveredAt: check.checkedAt,
        },
      },
    });
    expect(intent.state).toBe("enqueued");
    expect(intent.target).toBe(GH.unmarkedIssueId);

    const dispatched = await dispatchRemoteIntent(scope.context, opId);
    expect(dispatched.kind).toBe("permit");
    if (dispatched.kind !== "permit") throw new Error("expected permit");
    expect(dispatched.permit.binding.provider).toBe("github");

    const commentRecordId = "9990001234";
    const confirmed = await recordRemoteReceipt(scope.context, {
      version: 1,
      selectorCommit: commit,
      generation: 1,
      operationId: opId,
      attemptId: dispatched.permit.attemptId,
      requestHash: dispatched.permit.requestHash,
      observedAt: new Date().toISOString(),
      outcome: {
        kind: "confirmed",
        identity: { ...githubScope(), issueId: GH.unmarkedIssueId },
        recordId: commentRecordId,
        event: dispatched.permit.frozenRequest.event,
      },
    });
    expect(confirmed.state).toBe("confirmed");

    const readBack = await readRemoteIntent(scope.context, opId);
    expect(readBack.confirmed?.recordId).toBe(commentRecordId);
    const frozenEvent = readBack.confirmed?.event;
    if (!frozenEvent || frozenEvent.change.kind === "repository-replace") {
      throw new Error("expected issue-adopt event");
    }

    const finalCheck = ghCheck({ privateAudience: false, audiencePolicy: "public-opt-in" });
    const adoptedSnapshot = ghSnapshot(finalCheck.checkedAt, [{
      identity: { ...githubScope(), issueId: GH.unmarkedIssueId },
      nativeTitle: unmarkedIssue.nativeTitle,
      nativeStatus: "open",
      providerUpdatedAt: finalCheck.checkedAt,
      mstar: {
        issueRef: frozenEvent.change.issueRef,
        head: [remoteEventHead(frozenEvent)],
        fields: frozenEvent.change.mstar.fields as Record<string, unknown>,
        occurrences: frozenEvent.change.mstar.occurrences as Record<string, unknown>[],
        transitions: frozenEvent.change.mstar.transitions as Record<string, unknown>[],
        relations: frozenEvent.change.mstar.relations as Record<string, unknown>[],
        provenance: frozenEvent.change.mstar.provenance as Record<string, unknown>[],
      },
    }]);
    await ingestRemoteObservation(scope.context, {
      version: 1,
      selectorCommit: commit,
      generation: 1,
      check: finalCheck,
      expectRevision: 2,
      snapshot: adoptedSnapshot,
    });

    const view = await openRemoteReadView(scope.context);
    const page = remoteIssuePage(view, {});
    expect(page.items).toHaveLength(1);
    const byGhId = remoteIssueRead(view, GH.unmarkedIssueId);
    expect(byGhId.kind).toBe("mstar");
    if (byGhId.kind === "mstar") {
      expect(byGhId.detail.provider).toBe("github");
      expect(byGhId.detail.externalId).toBe(GH.unmarkedIssueId);
    }
    expect(() => remoteIssueRead(view, "#42")).toThrow();
  });
});
