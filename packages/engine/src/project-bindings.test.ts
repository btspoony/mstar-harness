import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import * as nodeOs from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { afterAll, beforeAll, describe, expect, spyOn, test } from "bun:test";
import { randomUUID } from "node:crypto";
import { linkCatalogEntities, registerCatalogEntity } from "./catalog.js";
import { resolveCollaborationLocation } from "./collaboration-identity.js";
import { bindRemoteAuthority, ingestRemoteObservation } from "./collaboration-remote.js";
import { completeSnapshot, createRemoteScope, positiveCheck, REMOTE_IDS, SECOND_IDS, submission } from "./remote-scope.fixture.js";
import { initializeCollaborationStore, openCollaborationStore, writeCollaborationBinding } from "./collaboration-store.js";
import { captureIssue, listIssues } from "./issue.js";
import { addMilestone } from "./milestone-store.js";
import { bindProject, BindingError, projectExists, readProjectBinding, readProjectIdentity, registerProject, updateProject } from "./project.js";
import { initializeStore, openStore, type StoreContext } from "./store-db.js";

const ROOT = mkdtempSync(join(nodeOs.tmpdir(), "tmp-project-bindings-"));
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

const TARGET = { provider: "linear", workspace: "acme", team: "eng", remoteProject: "Team Roadmap" };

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
    db.prepare("update collaboration_meta set authority_state = 'active', activated_at = ? where id = 1").run(new Date().toISOString());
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

async function workspace(name: string, projects: string[] = ["proj-a"]): Promise<StoreContext> {
  const { context } = checkout(name);
  (await initializeStore(context)).close();
  await initializeCollaborationStore(resolveCollaborationLocation(context));
  activate(context);
  for (const id of projects) {
    await registerProject(context, { projectId: id, title: `Project ${id}` }, { operationId: `register-${id}` });
  }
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

describe("bindProject / readProjectBinding", () => {
  test("bind then read returns the recorded correspondence", async () => {
    const context = await workspace("bound");
    const receipt = await bindProject(context, "proj-a", TARGET, { operationId: nextOperation() });
    expect(receipt).toMatchObject({ projectId: "proj-a", provider: "linear", remoteProject: "Team Roadmap", revision: 1, changed: true });

    const read = await readProjectBinding(context, "proj-a");
    expect(read.kind).toBe("bound");
    if (read.kind === "bound") {
      expect(read.binding).toMatchObject({ projectId: "proj-a", provider: "linear", workspace: "acme", team: "eng", remoteProject: "Team Roadmap" });
    }
  });

  test("an unbound project answers the NAMED absence, not a silent null", async () => {
    const context = await workspace("absent");
    const read = await readProjectBinding(context, "proj-a");
    expect(read).toMatchObject({ kind: "absent", code: "linear.binding-absent" });
    if (read.kind === "absent") expect(read.message).toContain("mstar project bind --project proj-a");
  });

  test("re-binding the identical pair is a no-op success, never a refusal", async () => {
    const context = await workspace("rebind-same");
    const first = await bindProject(context, "proj-a", TARGET, { operationId: nextOperation() });
    const second = await bindProject(context, "proj-a", TARGET, { operationId: nextOperation() });
    expect(second.changed).toBe(false);
    expect(second.revision).toBe(first.revision);
    expect(second.storeRevision).toBe(first.storeRevision);
  });

  test("a retried operationId replays the receipt instead of double-writing", async () => {
    const context = await workspace("replay");
    const operationId = nextOperation();
    const first = await bindProject(context, "proj-a", TARGET, { operationId });
    const replay = await bindProject(context, "proj-a", TARGET, { operationId });
    expect(replay).toEqual(first);
    const mismatched = bindProject(context, "proj-a", { ...TARGET, remoteProject: "Other" }, { operationId });
    await expect(mismatched).rejects.toThrow(/\[store\.operation-conflict\]/);
  });

  test("re-binding a project to a DIFFERENT remote project is refused by name", async () => {
    const context = await workspace("rebind-different");
    await bindProject(context, "proj-a", TARGET, { operationId: nextOperation() });
    const refusal = bindProject(context, "proj-a", { ...TARGET, remoteProject: "Another Roadmap" }, { operationId: nextOperation() });
    await expect(refusal).rejects.toThrow(/\[linear\.rebind-refused\] Project proj-a already mirrors linear project Team Roadmap/);
    const read = await readProjectBinding(context, "proj-a");
    expect(read.kind === "bound" ? read.binding.remoteProject : null).toBe("Team Roadmap");
  });

  test("binding an unregistered project is refused by name", async () => {
    const context = await workspace("unregistered", []);
    const refusal = bindProject(context, "ghost", TARGET, { operationId: nextOperation() });
    await expect(refusal).rejects.toThrow(/\[linear\.project-unregistered\] Project ghost is not registered in the collaboration projects authority/);
    await expect(refusal).rejects.toBeInstanceOf(BindingError);
  });

  test("one external project can back only one store project", async () => {
    const context = await workspace("remote-taken", ["proj-a", "proj-b"]);
    await bindProject(context, "proj-a", TARGET, { operationId: nextOperation() });
    const refusal = bindProject(context, "proj-b", TARGET, { operationId: nextOperation() });
    await expect(refusal).rejects.toThrow(/\[linear\.binding-conflict\] linear project Team Roadmap in workspace acme already backs store project proj-a/);
  });

  test("the verb writes only the binding row and never touches issue rows", async () => {
    const context = await workspace("issue-untouched");
    const before = await snapshotIssueTables(context);
    await bindProject(context, "proj-a", TARGET, { operationId: nextOperation() });
    expect(await snapshotIssueTables(context)).toEqual(before);
  });
});

describe("project identity verbs", () => {
  test("register and update write the collaboration projects table and never an execution catalog row", async () => {
    const context = await workspace("project-identity-verbs", []);
    const created = await registerProject(context, { projectId: "proj-x", title: "X" }, { operationId: "project-reg" });
    expect(created).toMatchObject({ projectId: "proj-x", revision: 1, changed: true });
    expect(await projectExists(context, "proj-x")).toBe(true);
    expect(await projectExists(context, "ghost")).toBe(false);
    expect(await readProjectIdentity(context, "proj-x")).toMatchObject({ title: "X", lifecycle: "active", revision: 1 });

    const updated = await updateProject(context, "proj-x", { title: "Y", lifecycle: "archived" }, 1, {
      operationId: "project-upd",
    });
    expect(updated).toMatchObject({ projectId: "proj-x", revision: 2, changed: true });
    expect(await readProjectIdentity(context, "proj-x")).toMatchObject({ title: "Y", lifecycle: "archived", revision: 2 });

    const handle = await openStore(context, "read");
    const projectRows = handle.db.prepare("select count(*) as n from catalog_entities where kind = 'project'").get() as { n: number };
    handle.close();
    expect(projectRows.n).toBe(0);
  });
});

describe("collaboration governance", () => {
  test("stable keys: a project identity move keeps the binding identity and moves only the lane revision", async () => {
    const context = await workspace("governance-stable");
    const beforeBind = await collaborationRevision(context);
    const receipt = await bindProject(context, "proj-a", TARGET, { operationId: nextOperation() });
    const laneBefore = await collaborationRevision(context);

    const moved = await updateProject(context, "proj-a", { description: "moved" }, 1, { operationId: nextOperation() });
    expect(moved).toMatchObject({ projectId: "proj-a", revision: 2, changed: true });
    expect(await collaborationRevision(context)).toBe(laneBefore + 1);
    expect(receipt.storeRevision).toBe(beforeBind + 1);

    const read = await readProjectBinding(context, "proj-a");
    expect(read.kind).toBe("bound");
    if (read.kind === "bound") {
      expect(read.binding).toMatchObject({ projectId: "proj-a", revision: 1, remoteProject: "Team Roadmap" });
    }
    expect(await readProjectIdentity(context, "proj-a")).toMatchObject({ title: "Project proj-a", description: "moved", revision: 2 });
  });

  test("source absence stays a named absence and is never adopted implicitly", async () => {
    const context = await workspace("governance-absence", ["proj-a", "_default"]);
    expect(await readProjectBinding(context, "_default")).toMatchObject({ kind: "absent", code: "linear.binding-absent" });
    expect(await readProjectBinding(context, "ghost")).toMatchObject({ kind: "absent", code: "linear.binding-absent" });

    await bindProject(context, "proj-a", TARGET, { operationId: nextOperation() });
    expect(await readProjectBinding(context, "_default")).toMatchObject({ kind: "absent" });
    await expect(bindProject(context, "ghost", TARGET, { operationId: nextOperation() })).rejects.toMatchObject({
      code: "linear.project-unregistered",
    });
    await expect(bindProject(context, "_default", TARGET, { operationId: nextOperation() })).rejects.toMatchObject({
      code: "linear.binding-conflict",
    });
  });

  test("stale lane revisions: the execution store revision is never the collaboration CAS", async () => {
    const context = await workspace("governance-cas", ["proj-a", "proj-b"]);
    const execution = await openStore(context, "read");
    let executionRevision: number;
    try {
      const row = execution.db.prepare("select revision from store_meta where id = 1").get() as { revision: number };
      executionRevision = row.revision;
    } finally {
      execution.close();
    }
    const first = await bindProject(context, "proj-a", TARGET, { operationId: nextOperation() });
    expect(first.storeRevision).not.toBe(executionRevision);

    await expect(
      bindProject(context, "proj-b", { ...TARGET, remoteProject: "Second Roadmap" }, { operationId: nextOperation(), expectedStoreRevision: executionRevision }),
    ).rejects.toMatchObject({ code: "linear.revision-conflict" });

    const accepted = await bindProject(context, "proj-b", { ...TARGET, remoteProject: "Second Roadmap" }, {
      operationId: nextOperation(),
      expectedStoreRevision: first.storeRevision,
    });
    expect(accepted.storeRevision).toBe(first.storeRevision + 1);
    await expect(
      bindProject(context, "proj-b", { ...TARGET, remoteProject: "Second Roadmap" }, {
        operationId: nextOperation(),
        expectedStoreRevision: first.storeRevision,
      }),
    ).rejects.toMatchObject({ code: "linear.revision-conflict" });
  });

  test("`_default` keeps its own issue scope and a missing milestone parent is refused", async () => {
    const context = await workspace("governance-default", ["_default", "proj-a"]);
    const captured = await captureIssue(
      context,
      {
        projectId: "_default",
        title: "Fallback scope finding",
        kind: "bug",
        severity: "low",
        impact: "project-less flow records a finding",
        acceptance: "the finding stays in _default",
        sourceIdentity: "governance/default",
        rootCauseKey: "default-scope",
        acceptanceKey: "default-scope-guard",
        occurrenceKey: "default-scope-run-1",
        sourceKind: "test",
        location: "project-bindings.test.ts",
        observedBehavior: "recorded under _default",
        evidence: [],
        discoveredAt: "2026-11-21T00:00:00.000Z",
      },
      { operationId: nextOperation(), actor: "project-manager" },
    );
    expect((await listIssues(context, { projectId: "_default" })).items.map((issue) => issue.id)).toEqual([captured.issueId]);
    expect((await listIssues(context, { projectId: "proj-a" })).items).toEqual([]);

    const milestone = await addMilestone(
      context,
      { projectId: "_default", name: "Fallback milestone", effortSessions: null, ordinal: 0 },
      { operationId: nextOperation(), expectedStoreRevision: await collaborationRevision(context) },
    );
    expect(milestone.storeRevision).toBe(captured.storeRevision + 1);

    await expect(
      addMilestone(context, { projectId: "missing", name: "Orphan", effortSessions: null, ordinal: 0 }, {
        operationId: nextOperation(),
        expectedStoreRevision: milestone.storeRevision,
      }),
    ).rejects.toMatchObject({ code: "milestone.project-not-found" });
    expect(await collaborationRevision(context)).toBe(milestone.storeRevision);
  });
});

async function snapshotIssueTables(context: StoreContext): Promise<Record<string, number>> {
  const handle = await openCollaborationStore(context, "read");
  try {
    const tables = ["issues", "issue_transitions", "occurrences", "issue_sync_state", "sync_cursor"];
    const out: Record<string, number> = {};
    for (const table of tables) {
      const row = handle.db.prepare(`select count(*) as n from ${table}`).get() as { n: number };
      out[table] = row.n;
    }
    return out;
  } finally {
    handle.close();
  }
}

describe("remote project binding", () => {
  test("a remote checkout reads the selected provider tuple and refuses a local binding write", async () => {
    const fixture = createRemoteScope(ROOT, "remote-binding");
    const commit = fixture.publish();
    const context = fixture.context();
    await bindRemoteAuthority(context, fixture.batch(commit));
    const check = positiveCheck();
    await ingestRemoteObservation(context, submission(commit, check, completeSnapshot(check), 0));

    const read = await readProjectBinding(context, REMOTE_IDS.projectId);
    expect(read).toMatchObject({
      kind: "bound",
      binding: {
        projectId: REMOTE_IDS.projectId,
        provider: "linear",
        workspace: REMOTE_IDS.workspaceId,
        team: REMOTE_IDS.teamId,
        remoteProject: REMOTE_IDS.providerProjectId,
      },
      collaboration: { source: "remote", completeness: "complete" },
    });

    await expect(readProjectBinding(context, "proj-other")).rejects.toMatchObject({ code: "remote.scope-mismatch" });
    await expect(
      bindProject(
        context,
        REMOTE_IDS.projectId,
        { provider: "linear", workspace: "acme", team: "eng", remoteProject: "Team Roadmap" },
        { operationId: randomUUID() },
      ),
    ).rejects.toMatchObject({ code: "collaboration.mode-unavailable" });
    for (const refused of [
      await registerProject(context, { projectId: REMOTE_IDS.projectId, title: "Provider project" }, { operationId: randomUUID() }).then(
        () => null,
        (error: unknown) => error as { code?: string; details?: { recovery?: string } },
      ),
      await updateProject(context, REMOTE_IDS.projectId, { title: "Renamed" }, 1, { operationId: randomUUID() }).then(
        () => null,
        (error: unknown) => error as { code?: string; details?: { recovery?: string } },
      ),
    ]) {
      expect(refused?.code).toBe("collaboration.mode-unavailable");
      const recovery = typeof refused?.details?.recovery === "string" ? refused.details.recovery : "";
      expect(recovery.length).toBeGreaterThan(0);
      expect(recovery.includes("provider-authoritative")).toBe(true);
      expect(recovery.includes("local/mirror")).toBe(true);
      expect(recovery.includes("provider-native")).toBe(true);
      expect(recovery.includes("mstar project register")).toBe(false);
    }
  });

  test("a bound project without a catalog project row still links and reads its identity", async () => {
    const fixture = createRemoteScope(ROOT, "remote-project-identity");
    const commit = fixture.publish();
    const context = fixture.context();
    await bindRemoteAuthority(context, fixture.batch(commit));
    const check = positiveCheck();
    const snapshot = completeSnapshot(check);
    const project = {
      ...snapshot.project,
      catalogEntities: snapshot.project.catalogEntities.filter((row) => row.kind !== "project"),
      catalogLinks: snapshot.project.catalogLinks.filter((row) => row.fromKind !== "project" && row.toKind !== "project"),
    };
    await ingestRemoteObservation(context, submission(commit, check, { ...snapshot, project }, 0));

    expect(await projectExists(context, REMOTE_IDS.projectId)).toBe(true);
    expect(await readProjectIdentity(context, REMOTE_IDS.projectId)).toMatchObject({
      projectId: REMOTE_IDS.projectId,
      title: REMOTE_IDS.projectId,
      description: null,
      lifecycle: "active",
    });
    expect((await readProjectBinding(context, REMOTE_IDS.projectId)).kind).toBe("bound");

    (await initializeStore(context)).close();
    await registerCatalogEntity(
      context,
      { kind: "plan", id: "remote-plan", title: "Remote Plan", rootKind: "plans", relativePath: "remote-plan.md" },
      { operationId: "remote-plan", actor: "test" },
    );
    const linked = await linkCatalogEntities(
      context,
      { from: { kind: "plan", id: "remote-plan" }, relation: "belongs-to", to: { kind: "project", id: REMOTE_IDS.projectId } },
      { operationId: "remote-link", actor: "test" },
    );
    expect(linked).toMatchObject({ kind: "plan", id: "remote-plan", revision: 2 });
  });

  test("a bound project with no observation still exists, links and shows", async () => {
    const fixture = createRemoteScope(ROOT, "remote-project-no-observation");
    const commit = fixture.publish();
    const context = fixture.context();
    await bindRemoteAuthority(context, fixture.batch(commit));

    expect(await projectExists(context, REMOTE_IDS.projectId)).toBe(true);
    expect(await readProjectIdentity(context, REMOTE_IDS.projectId)).toMatchObject({
      projectId: REMOTE_IDS.projectId,
      title: REMOTE_IDS.projectId,
      lifecycle: "active",
    });
    expect((await readProjectBinding(context, REMOTE_IDS.projectId)).kind).toBe("bound");

    (await initializeStore(context)).close();
    await registerCatalogEntity(
      context,
      { kind: "plan", id: "remote-plan-no-observation", title: "Plan", rootKind: "plans", relativePath: "plan.md" },
      { operationId: "remote-plan-no-observation", actor: "test" },
    );
    expect(
      await linkCatalogEntities(
        context,
        {
          from: { kind: "plan", id: "remote-plan-no-observation" },
          relation: "belongs-to",
          to: { kind: "project", id: REMOTE_IDS.projectId },
        },
        { operationId: "remote-link-no-observation", actor: "test" },
      ),
    ).toMatchObject({ kind: "plan", id: "remote-plan-no-observation", revision: 2 });
  });

  test("a stale observation does not erase a bound project", async () => {
    const fixture = createRemoteScope(ROOT, "remote-project-stale-observation");
    const commit = fixture.publish();
    const context = fixture.context();
    await bindRemoteAuthority(context, fixture.batch(commit));
    const check = positiveCheck();
    await ingestRemoteObservation(context, submission(commit, check, completeSnapshot(check), 0));
    const lane = new DatabaseSync(resolveCollaborationLocation(context).dbPath);
    try {
      lane.prepare("update remote_bindings set verified_at = ? where generation = 3").run(
        new Date(Date.now() - 3_600_000).toISOString(),
      );
    } finally {
      lane.close();
    }

    expect(await projectExists(context, REMOTE_IDS.projectId)).toBe(true);
    expect(await readProjectIdentity(context, REMOTE_IDS.projectId)).toMatchObject({ projectId: REMOTE_IDS.projectId });
    expect((await readProjectBinding(context, REMOTE_IDS.projectId)).kind).toBe("bound");
    (await initializeStore(context)).close();
    await registerCatalogEntity(
      context,
      { kind: "plan", id: "remote-plan-stale", title: "Plan", rootKind: "plans", relativePath: "plan.md" },
      { operationId: "remote-plan-stale", actor: "test" },
    );
    expect(
      await linkCatalogEntities(
        context,
        { from: { kind: "plan", id: "remote-plan-stale" }, relation: "belongs-to", to: { kind: "project", id: REMOTE_IDS.projectId } },
        { operationId: "remote-link-stale", actor: "test" },
      ),
    ).toMatchObject({ kind: "plan", id: "remote-plan-stale", revision: 2 });
  });

  test("a selector advance with the old binding active refuses identity, show and link", async () => {
    const fixture = createRemoteScope(ROOT, "remote-selector-advance");
    const first = fixture.publish();
    const context = fixture.context();
    await bindRemoteAuthority(context, fixture.batch(first));
    expect(await projectExists(context, REMOTE_IDS.projectId)).toBe(true);

    // A new selector generation selects the same project plus a new one, while the old binding file stays active.
    fixture.publish({
      generation: 4,
      projects: [
        {
          localProjectId: REMOTE_IDS.projectId,
          provider: "linear",
          workspaceId: REMOTE_IDS.workspaceId,
          teamId: REMOTE_IDS.teamId,
          projectId: REMOTE_IDS.providerProjectId,
          journalIssueId: REMOTE_IDS.journalIssueId,
          writerId: REMOTE_IDS.writerId,
        },
        {
          localProjectId: SECOND_IDS.projectId,
          provider: "linear",
          workspaceId: REMOTE_IDS.workspaceId,
          teamId: REMOTE_IDS.teamId,
          projectId: SECOND_IDS.providerProjectId,
          journalIssueId: SECOND_IDS.journalIssueId,
          writerId: REMOTE_IDS.writerId,
        },
      ],
    });

    for (const projectId of [REMOTE_IDS.projectId, SECOND_IDS.projectId]) {
      await expect(projectExists(context, projectId)).rejects.toMatchObject({ code: "collaboration.stale-binding" });
      await expect(readProjectIdentity(context, projectId)).rejects.toMatchObject({ code: "collaboration.stale-binding" });
      await expect(readProjectBinding(context, projectId)).rejects.toMatchObject({ code: "collaboration.stale-binding" });
    }
    await expect(
      linkCatalogEntities(
        context,
        { from: { kind: "plan", id: "remote-plan-unwritten" }, relation: "belongs-to", to: { kind: "project", id: SECOND_IDS.projectId } },
        { operationId: "remote-link-advance", actor: "test" },
      ),
    ).rejects.toMatchObject({ code: "collaboration.stale-binding" });
  });
});
