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
  return { provider: "github", owner: GH.owner, repo: GH.repo, repositoryId: GH.repositoryId, ...overrides };
}

function createScope(name: string, binding: Record<string, unknown>) {
  const slug = `${name}-${Math.random().toString(36).slice(2, 10)}`;
  const origin = `https://github.com/remote-fixture/${slug}.git`;
  const bare = join(ROOT, `origin-${slug}.git`);
  git(ROOT, "init", "-q", "--bare", bare);
  const repo = join(ROOT, `repo-${slug}`);
  const publisher = join(ROOT, `pub-${slug}`);
  for (const dir of [repo, publisher]) {
    mkdirSync(dir, { recursive: true });
    git(dir, "init", "-q");
    git(dir, "config", "user.name", "GitHub Remote Test");
    git(dir, "config", "user.email", "gh-remote@example.test");
  }
  git(repo, "config", "remote.origin.url", origin);
  git(repo, "config", `url.${bare}.insteadOf`, origin);
  writeFileSync(join(repo, ".mstarc"), "[collaboration]\nmode=remote\n");
  const harness = join(repo, ".mstar");
  mkdirSync(harness, { recursive: true });
  const context: StoreContext = { harnessDir: harness, checkoutRoot: repo };
  const publish = (generation = 1, nextBinding: Record<string, unknown> = binding): string => {
    const payload = {
      version: 2,
      repoKey: `github.com/remote-fixture/${slug}`,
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
  return { context, publish };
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
      capabilities: { fullRead: true, appendOnly: true, exactLookup: true, fieldFidelity: true, privateAudience },
    },
    ...rest,
  };
}

function ghSnapshot(asOf: string, issues: RemoteSnapshot["issues"] = []): RemoteSnapshot {
  return { asOf, coverage: { kind: "complete" }, project: { head: null, binding: githubScope(), milestones: [] }, issues };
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

function linearPublicCheck(): ScopeCheck {
  return {
    scope: { provider: "linear", workspaceId: LINEAR_IDS.workspaceId, teamId: LINEAR_IDS.teamId, projectId: LINEAR_IDS.projectId },
    journalIssueId: LINEAR_IDS.journalIssueId,
    audiencePolicy: "public-opt-in",
    checkedAt: new Date(Date.now() - 500).toISOString(),
    outcome: {
      kind: "verified",
      readerId: "reader-1",
      writerId: LINEAR_IDS.writerId,
      capabilities: { fullRead: true, appendOnly: true, exactLookup: true, fieldFidelity: true, privateAudience: true },
    },
  };
}

function adoptionPayload(discoveredAt: string) {
  return {
    version: 1 as const,
    kind: "new" as const,
    capture: {
      kind: "bug" as const,
      severity: "high" as const,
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
      discoveredAt,
    },
  };
}

async function bindAndObserve(
  name: string,
  binding: Record<string, unknown>,
  makeCheck: () => ScopeCheck,
  issues: RemoteSnapshot["issues"] = [],
) {
  const scope = createScope(name, binding);
  const commit = scope.publish(1);
  await bindRemoteAuthority(scope.context, { version: 1, selectorCommit: commit, generation: 1, checks: [makeCheck()] });
  const obsCheck = makeCheck();
  await ingestRemoteObservation(scope.context, {
    version: 1,
    selectorCommit: commit,
    generation: 1,
    check: obsCheck,
    expectRevision: 0,
    snapshot: ghSnapshot(obsCheck.checkedAt, issues),
  });
  return { ...scope, commit, obsCheck };
}

describe("GitHub Issues remote provider (Stage 2.3)", () => {
  test("binds, observes, persists null Linear cols, and surfaces audiencePolicy + privateAudience in status", async () => {
    const { context } = await bindAndObserve("gh-private", ghBinding(), () => ghCheck({ privateAudience: true }));
    const db = new DatabaseSync(resolveCollaborationLocation(context).dbPath);
    try {
      expect(
        db.prepare(
          "select provider, workspace_id, team_id, provider_project_id, github_owner, github_repo, " +
            "github_repository_id, audience_policy from remote_bindings where generation = 1",
        ).get(),
      ).toEqual({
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

    const status = await readRemoteStatus(context);
    expect(status.available).toBe(true);
    expect(status.project.scope).toEqual(githubScope());
    expect(status.project.audiencePolicy).toBe("private-required");
    expect(status.project.privateAudience).toBe(true);
  }, { timeout: 30_000 });

  test.each([
    ["default false", ghBinding(), () => [ghCheck({ privateAudience: false })], "remote.unsafe-fidelity"],
    ["host-only opt-in", ghBinding("private-required"), () => [ghCheck({ privateAudience: false, audiencePolicy: "public-opt-in" })], "remote.unsafe-fidelity"],
    ["selector-only opt-in", ghBinding("public-opt-in"), () => [ghCheck({ privateAudience: false }), ghCheck({ privateAudience: false, audiencePolicy: "private-required" })], "remote.scope-mismatch"],
    ["now private under public-opt-in", ghBinding("public-opt-in"), () => [ghCheck({ privateAudience: true, audiencePolicy: "public-opt-in" })], "remote.scope-mismatch"],
    ["linear public-opt-in", { provider: "linear", ...LINEAR_IDS }, () => [linearPublicCheck()], "remote.unsafe-fidelity"],
    ["renamed owner slug", ghBinding(), () => [ghCheck({ scope: githubScope({ owner: "renamed-org", repo: "widgets" }) })], "remote.scope-mismatch"],
  ] as const)("bind refusal: %s", async (label, binding, makeChecks, code) => {
    const scope = createScope(`refuse-${label.replace(/[^a-z0-9]+/gi, "-")}`, binding);
    const commit = scope.publish(1);
    for (const check of makeChecks()) {
      await expect(
        bindRemoteAuthority(scope.context, { version: 1, selectorCommit: commit, generation: 1, checks: [check] }),
      ).rejects.toMatchObject({ code });
    }
  }, { timeout: 30_000 });

  test("dual-declaration public-opt-in admits matching checks and refuses unacked observations", async () => {
    const { context, commit } = await bindAndObserve(
      "gate-dual-opt-in",
      ghBinding("public-opt-in"),
      () => ghCheck({ privateAudience: false, audiencePolicy: "public-opt-in" }),
    );
    const status = await readRemoteStatus(context);
    expect(status.available).toBe(true);
    expect(status.project.audiencePolicy).toBe("public-opt-in");
    expect(status.project.privateAudience).toBe(false);

    const unacked = ghCheck({ privateAudience: false, audiencePolicy: "private-required" });
    await expect(
      ingestRemoteObservation(context, {
        version: 1,
        selectorCommit: commit,
        generation: 1,
        check: unacked,
        expectRevision: 1,
        snapshot: ghSnapshot(unacked.checkedAt),
      }),
    ).rejects.toMatchObject({ code: "remote.scope-mismatch" });
  }, { timeout: 30_000 });

  test("adopts, dispatches, confirms receipt, and reads a GitHub issue by immutable numeric ID", async () => {
    const publicCheck = () => ghCheck({ privateAudience: false, audiencePolicy: "public-opt-in" });
    const check = publicCheck();
    const unmarkedIssue: RemoteSnapshot["issues"][number] = {
      identity: { ...githubScope(), issueId: GH.unmarkedIssueId },
      nativeTitle: "Unmarked native GitHub bug",
      nativeStatus: "open",
      providerUpdatedAt: check.checkedAt,
      mstar: null,
    };
    const { context, commit } = await bindAndObserve("gh-adopt", ghBinding("public-opt-in"), publicCheck, [unmarkedIssue]);

    const badOp = randomUUID();
    for (const badId of ["#42", LINEAR_IDS.journalIssueId]) {
      await expect(
        prepareRemoteAdoption(context, { issueId: badId, operationId: badOp, adoption: adoptionPayload(check.checkedAt) }),
      ).rejects.toMatchObject({ code: "remote.input-invalid" });
    }

    const opId = randomUUID();
    const intent = await prepareRemoteAdoption(context, {
      issueId: GH.unmarkedIssueId,
      operationId: opId,
      adoption: adoptionPayload(check.checkedAt),
    });
    expect(intent.state).toBe("enqueued");
    expect(intent.target).toBe(GH.unmarkedIssueId);

    const dispatched = await dispatchRemoteIntent(context, opId);
    expect(dispatched.kind).toBe("permit");
    if (dispatched.kind !== "permit") throw new Error("expected permit");
    expect(dispatched.permit.binding.provider).toBe("github");

    const commentRecordId = "9990001234";
    const confirmed = await recordRemoteReceipt(context, {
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

    const frozenEvent = (await readRemoteIntent(context, opId)).confirmed?.event;
    if (!frozenEvent || frozenEvent.change.kind === "repository-replace") {
      throw new Error("expected issue-adopt event");
    }
    expect((await readRemoteIntent(context, opId)).confirmed?.recordId).toBe(commentRecordId);

    const finalCheck = publicCheck();
    await ingestRemoteObservation(context, {
      version: 1,
      selectorCommit: commit,
      generation: 1,
      check: finalCheck,
      expectRevision: 2,
      snapshot: ghSnapshot(finalCheck.checkedAt, [{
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
      }]),
    });

    const view = await openRemoteReadView(context);
    expect(remoteIssuePage(view, {}).items).toHaveLength(1);
    const byGhId = remoteIssueRead(view, GH.unmarkedIssueId);
    expect(byGhId.kind).toBe("mstar");
    if (byGhId.kind === "mstar") {
      expect(byGhId.detail.provider).toBe("github");
      expect(byGhId.detail.externalId).toBe(GH.unmarkedIssueId);
    }
    expect(() => remoteIssueRead(view, "#42")).toThrow();
  }, { timeout: 30_000 });
});
