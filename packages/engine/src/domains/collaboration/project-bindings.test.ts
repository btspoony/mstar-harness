import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import * as nodeOs from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { afterAll, beforeAll, describe, expect, spyOn, test } from "bun:test";
import { resolveCollaborationLocation } from "../../kernel/collaboration-identity.js";
import {
  initializeCollaborationStore,
  openCollaborationStore,
  withCollaborationWrite,
  writeCollaborationBinding,
} from "../../kernel/collaboration-store.js";
import { initializeStore, type StoreContext } from "../../kernel/store-db.js";
import {
  BindingError,
  REPOSITORY_BINDING_ID,
  bindRepositoryBinding,
  readRepositoryBinding,
} from "./repository-binding.js";
import { assertPlanFindingsCurrent, findingsCleanupGate, observePlanFindings } from "./collaboration-findings.js";

const ROOT = mkdtempSync(join(nodeOs.tmpdir(), "tmp-repository-binding-"));
const HOME = join(ROOT, "home");
mkdirSync(HOME);
let homeSpy: { mockRestore(): void } | undefined;

beforeAll(() => {
  homeSpy = spyOn(nodeOs, "homedir").mockImplementation(() => HOME);
});

afterAll(() => {
  homeSpy?.mockRestore();
  rmSync(ROOT, { recursive: true, force: true });
});

const TARGET = { provider: "linear" as const, workspaceId: "11111111-1111-4111-8111-111111111111", teamId: "22222222-2222-4222-8222-222222222222", projectId: "33333333-3333-4333-8333-333333333333" };
const GITHUB_TARGET = { provider: "github" as const, owner: "acme", repo: "roadmap", repositoryId: "123456", audiencePolicy: "public-opt-in" as const };

function checkout(name: string): { root: string; context: StoreContext } {
  const root = mkdtempSync(join(ROOT, name));
  execFileSync("git", ["init", "-q"], { cwd: root, stdio: ["ignore", "ignore", "ignore"] });
  execFileSync("git", ["remote", "add", "origin", `https://github.com/acme/${name.replace(/[^a-z0-9._-]/gi, "-")}.git`], {
    cwd: root,
    stdio: ["ignore", "ignore", "ignore"],
  });
  execFileSync(
    "git",
    ["config", `url.${root}.insteadOf`, `https://github.com/acme/${name.replace(/[^a-z0-9._-]/gi, "-")}.git`],
    { cwd: root, stdio: ["ignore", "ignore", "ignore"] },
  );
  writeFileSync(join(root, ".mstarc"), "[collaboration]\nmode=local\n");
  const harnessDir = join(root, ".mstar");
  mkdirSync(harnessDir, { recursive: true });
  return { root, context: { harnessDir } };
}

function activate(context: StoreContext): void {
  const location = resolveCollaborationLocation(context);
  const db = new DatabaseSync(location.dbPath);
  let storeId = "";
  let epoch = 0;
  try {
    db.prepare("update collaboration_meta set authority_state = 'active', activated_at = ? where id = 1").run(
      new Date().toISOString(),
    );
    const row = db.prepare("select store_id, authority_epoch from collaboration_meta where id = 1").get() as
      | { store_id?: unknown; authority_epoch?: unknown }
      | undefined;
    if (typeof row?.store_id === "string") storeId = row.store_id;
    if (typeof row?.authority_epoch === "number") epoch = row.authority_epoch;
  } finally {
    db.close();
  }
  writeCollaborationBinding(context, { repoKey: location.repoKey, mode: location.mode, storeId, epoch, binding: "active" });
}

async function workspace(name: string, active = true): Promise<StoreContext> {
  const { context } = checkout(name);
  (await initializeStore(context)).close();
  await initializeCollaborationStore(resolveCollaborationLocation(context));
  if (active) activate(context);
  return context;
}

let counter = 0;
const nextOperation = (): string => `bind-op-${++counter}`;

async function collaborationRevision(context: StoreContext): Promise<number> {
  const handle = await openCollaborationStore(context, "read");
  try {
    const row = handle.db.prepare("select revision from collaboration_meta where id = 1").get() as { revision: number };
    return row.revision;
  } finally {
    handle.close();
  }
}

async function issueRowCounts(context: StoreContext): Promise<Record<string, number>> {
  const handle = await openCollaborationStore(context, "read");
  try {
    const out: Record<string, number> = {};
    for (const table of ["issues", "provenance", "issue_sync_state"]) {
      out[table] = (handle.db.prepare(`select count(*) as n from ${table}`).get() as { n: number }).n;
    }
    return out;
  } finally {
    handle.close();
  }
}

async function insertPlanFinding(
  context: StoreContext,
  id: string,
  severity: "critical" | "medium",
  planId: string,
): Promise<void> {
  await withCollaborationWrite(context, (handle) => {
    handle.db
      .prepare(
        "insert into issues(id, title, kind, severity, disposition, impact, acceptance, created_at, updated_at, provider, identity_key, issue_ref) " +
          "values (?, ?, 'bug', ?, 'open', 'impact', 'acceptance', 'now', 'now', 'local', ?, ?)",
      )
      .run(id, `Finding ${id}`, severity, `identity:${id}`, `ref:${id}`);
    handle.db
      .prepare("insert into provenance(issue_id, kind, target, source_hash, origin) values (?, 'plan', ?, ?, 'scoped')")
      .run(id, planId, `source:${id}`);
  });
}

describe("repository binding", () => {
  test("an absent binding is the named linear.binding-absent with the supported bind recovery", async () => {
    const context = await workspace("absent");
    const read = await readRepositoryBinding(context);
    expect(read).toMatchObject({ kind: "absent", code: "linear.binding-absent" });
    if (read.kind === "absent") {
      expect(read.message).toContain("mstar store collaboration bind");
      expect(read.message).toContain("--provider linear");
      expect(read.message).toContain("--workspace-id");
    }
    expect(read.collaboration.scope).toEqual({ kind: "repository", key: REPOSITORY_BINDING_ID });
    expect(read.collaboration.completeness).toBe("complete");
  });

  test("single bind records one singleton row and read returns it", async () => {
    const context = await workspace("bound");
    const before = await collaborationRevision(context);
    const receipt = await bindRepositoryBinding(context, TARGET, { operationId: nextOperation() });
    expect(receipt).toMatchObject({
      provider: "linear",
      projectId: TARGET.projectId,
      revision: 1,
      changed: true,
      storeRevision: before + 1,
    });

    const read = await readRepositoryBinding(context);
    expect(read.kind).toBe("bound");
    if (read.kind === "bound") {
      expect(read.binding).toMatchObject({
        provider: "linear",
        workspaceId: TARGET.workspaceId,
        teamId: TARGET.teamId,
        projectId: TARGET.projectId,
        revision: 1,
      });
      expect(Number.isNaN(Date.parse(read.binding.updatedAt))).toBe(false);
    }
    const lane = new DatabaseSync(resolveCollaborationLocation(context).dbPath);
    try {
      const rows = lane.prepare("select id, provider, workspace_id, team_id, project_id, owner, audience_policy from repository_binding").all();
      expect(rows).toEqual([{
        id: 1,
        provider: "linear",
        workspace_id: TARGET.workspaceId,
        team_id: TARGET.teamId,
        project_id: TARGET.projectId,
        owner: null,
        audience_policy: "private-required",
      }]);
    } finally {
      lane.close();
    }
  });

  test("a GitHub binding records the provider scope and audience policy", async () => {
    const context = await workspace("github-bound");
    const receipt = await bindRepositoryBinding(context, GITHUB_TARGET, { operationId: nextOperation() });
    expect(receipt).toMatchObject({
      provider: "github",
      owner: "acme",
      repo: "roadmap",
      repositoryId: "123456",
      audiencePolicy: "public-opt-in",
      changed: true,
    });
    const read = await readRepositoryBinding(context);
    expect(read).toEqual({
      kind: "bound",
      binding: expect.objectContaining({ ...GITHUB_TARGET, revision: 1 }),
      collaboration: expect.anything(),
    });
  });

  test("the verb writes only the binding row and never touches issue tables", async () => {
    const context = await workspace("issue-untouched");
    await insertPlanFinding(context, "I-000001", "medium", "plan-a");
    const before = await issueRowCounts(context);
    await bindRepositoryBinding(context, TARGET, { operationId: nextOperation() });
    expect(await issueRowCounts(context)).toEqual(before);
  });

  test("rebinding the identical scope is a no-op while a changed scope or provider is refused", async () => {
    const context = await workspace("rebind-same");
    const first = await bindRepositoryBinding(context, TARGET, { operationId: nextOperation() });
    const revisionAfterFirst = await collaborationRevision(context);
    const second = await bindRepositoryBinding(context, TARGET, { operationId: nextOperation() });
    expect(second).toMatchObject({ changed: false, revision: 1, storeRevision: first.storeRevision });
    expect(await collaborationRevision(context)).toBe(revisionAfterFirst);

    await expect(
      bindRepositoryBinding(context, { ...TARGET, teamId: "99999999-9999-4999-8999-999999999999" }, { operationId: nextOperation() }),
    ).rejects.toMatchObject({ code: "linear.rebind-refused" });
    await expect(
      bindRepositoryBinding(context, GITHUB_TARGET, { operationId: nextOperation() }),
    ).rejects.toMatchObject({ code: "linear.rebind-refused" });
    const read = await readRepositoryBinding(context);
    expect(read.kind === "bound" ? read.binding.provider : null).toBe("linear");
  });

  test("a retried operationId replays the receipt instead of double-writing", async () => {
    const context = await workspace("replay");
    const operationId = nextOperation();
    const first = await bindRepositoryBinding(context, TARGET, { operationId });
    const replay = await bindRepositoryBinding(context, TARGET, { operationId });
    expect(replay).toEqual(first);
    await expect(
      bindRepositoryBinding(context, { ...TARGET, projectId: "44444444-4444-4444-8444-444444444444" }, { operationId }),
    ).rejects.toMatchObject({ code: "store.operation-conflict" });
  });

  test("binding a different project is refused by name and keeps the prior binding", async () => {
    const context = await workspace("rebind-different");
    await bindRepositoryBinding(context, TARGET, { operationId: nextOperation() });
    const refusal = bindRepositoryBinding(
      context,
      { ...TARGET, projectId: "55555555-5555-4555-8555-555555555555" },
      { operationId: nextOperation() },
    );
    await expect(refusal).rejects.toMatchObject({ code: "linear.rebind-refused" });
    await expect(refusal).rejects.toBeInstanceOf(BindingError);
    const read = await readRepositoryBinding(context);
    expect(read.kind === "bound" && read.binding.provider === "linear" ? read.binding.projectId : null).toBe(TARGET.projectId);
  });

  test("invalid targets and operation ids are named linear.binding-invalid", async () => {
    const context = await workspace("invalid");
    await expect(
      bindRepositoryBinding(context, { ...TARGET, workspaceId: " " }, { operationId: nextOperation() }),
    ).rejects.toMatchObject({ code: "linear.binding-invalid" });
    await expect(
      bindRepositoryBinding(context, { ...TARGET, provider: "gitlab" as never }, { operationId: nextOperation() }),
    ).rejects.toMatchObject({ code: "linear.binding-invalid" });
    await expect(
      bindRepositoryBinding(context, { ...GITHUB_TARGET, audiencePolicy: "private-required", workspaceId: TARGET.workspaceId } as never, { operationId: nextOperation() }),
    ).rejects.toMatchObject({ code: "linear.binding-invalid" });
    await expect(bindRepositoryBinding(context, null as never, { operationId: nextOperation() })).rejects.toMatchObject({
      code: "linear.binding-invalid",
    });
    await expect(bindRepositoryBinding(context, TARGET, { operationId: " " })).rejects.toMatchObject({
      code: "linear.binding-invalid",
    });
  });

  test("malformed provider scope identifiers are named linear.binding-invalid before any write", async () => {
    const context = await workspace("invalid-scope");
    const before = await collaborationRevision(context);
    const cases: ReadonlyArray<{ target: unknown; label: string }> = [
      { target: { ...TARGET, workspaceId: "not-a-uuid" }, label: "workspaceId" },
      { target: { ...TARGET, teamId: "22222222-2222-4222-8222-22222222222A" }, label: "teamId" },
      { target: { ...TARGET, projectId: "33333333-3333-4333-8333-33333333333" }, label: "projectId" },
      { target: { ...GITHUB_TARGET, repositoryId: "#123456" }, label: "repositoryId" },
      { target: { ...GITHUB_TARGET, repositoryId: "0123456" }, label: "repositoryId" },
      { target: { ...GITHUB_TARGET, owner: "Acme" }, label: "owner" },
      { target: { ...GITHUB_TARGET, repo: "Roadmap.git" }, label: "repo" },
    ];
    for (const { target, label } of cases) {
      await expect(bindRepositoryBinding(context, target as never, { operationId: nextOperation() })).rejects.toMatchObject({
        code: "linear.binding-invalid",
        message: expect.stringContaining(label),
      });
    }
    expect(await collaborationRevision(context)).toBe(before);
    expect((await readRepositoryBinding(context)).kind).toBe("absent");
  });

  test("store revision is a CAS guard against the collaboration revision", async () => {
    const context = await workspace("cas");
    const first = await bindRepositoryBinding(context, TARGET, { operationId: nextOperation() });
    await expect(
      bindRepositoryBinding(context, TARGET, {
        operationId: nextOperation(),
        expectedStoreRevision: first.storeRevision - 1,
      }),
    ).rejects.toMatchObject({ code: "linear.revision-conflict" });
    const accepted = await bindRepositoryBinding(context, TARGET, {
      operationId: nextOperation(),
      expectedStoreRevision: first.storeRevision,
    });
    expect(accepted).toMatchObject({ provider: "linear", changed: false, revision: 1, storeRevision: first.storeRevision });
    await expect(
      bindRepositoryBinding(context, GITHUB_TARGET, {
        operationId: nextOperation(),
        expectedStoreRevision: first.storeRevision,
      }),
    ).rejects.toMatchObject({ code: "linear.rebind-refused" });
  });

  test("binding a staged collaboration lane refuses collaboration.not-active", async () => {
    const context = await workspace("staged", false);
    await expect(bindRepositoryBinding(context, TARGET, { operationId: nextOperation() })).rejects.toMatchObject({
      code: "collaboration.not-active",
    });
  });
});

describe("collaboration findings module", () => {
  test("a missing, staged or corrupt lane refuses instead of reading as no findings", async () => {
    const missingContext = checkout("findings-uninitialized").context;
    await expect(observePlanFindings(missingContext, "plan-a")).rejects.toThrow(/collaboration\.not-initialized/);

    const staged = await workspace("findings-staged", false);
    await expect(observePlanFindings(staged, "plan-a")).rejects.toThrow(/collaboration\.not-active/);

    const corrupt = await workspace("findings-corrupt");
    writeFileSync(resolveCollaborationLocation(corrupt).dbPath, "not a sqlite database\n");
    await expect(observePlanFindings(corrupt, "plan-a")).rejects.toThrow(/collaboration\.unreadable/);
  });

  test("complete observations and gate violation codes stay unchanged while stale decisions refuse", async () => {
    const context = await workspace("findings-complete");
    const empty = await findingsCleanupGate(context, "plan-empty", { mode: "zero-residual" });
    expect(empty.ok).toBe(true);
    expect(empty.violations).toEqual([]);
    expect(empty.collaboration.completeness).toBe("complete");

    await insertPlanFinding(context, "I-000001", "critical", "plan-a");
    await insertPlanFinding(context, "I-000002", "medium", "plan-a");
    const observed = await observePlanFindings(context, "plan-a");
    expect(observed.scope).toEqual({ kind: "plan", key: "plan-a" });
    expect(observed.completeness).toBe("complete");
    expect(observed.open).toEqual([
      { id: "I-000001", severity: "critical" },
      { id: "I-000002", severity: "medium" },
    ]);

    const allow = await findingsCleanupGate(context, "plan-a", { mode: "allow-residual" });
    expect(allow.ok).toBe(false);
    expect(allow.violations.map((violation) => violation.code)).toEqual(["findings.allow-residual-critical"]);
    const zero = await findingsCleanupGate(context, "plan-a", { mode: "zero-residual" });
    expect(zero.ok).toBe(false);
    expect(zero.violations.map((violation) => violation.code)).toEqual([
      "findings.zero-residual-critical",
      "findings.zero-residual-open-issue",
    ]);

    await expect(assertPlanFindingsCurrent(context, observed)).resolves.toBeUndefined();
    await expect(
      assertPlanFindingsCurrent(context, { ...observed, scope: { kind: "repository", key: "plan-a" } }),
    ).rejects.toMatchObject({ code: "collaboration.observation-incomplete" });

    await withCollaborationWrite(context, (handle) => {
      handle.db.prepare("update collaboration_meta set revision = revision + 1 where id = 1").run();
    });
    await expect(assertPlanFindingsCurrent(context, observed)).rejects.toMatchObject({
      code: "collaboration.observation-stale",
    });
  });
});
