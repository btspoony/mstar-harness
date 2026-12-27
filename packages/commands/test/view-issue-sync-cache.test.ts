import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import * as nodeOs from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { afterAll, afterEach, beforeAll, describe, expect, spyOn, test } from "bun:test";
import { readDashboardView, listIssues } from "@mstar-harness/engine/application";
import {
  initializeCollaborationStore,
  initializeStore,
  resolveCollaborationLocation,
  withCollaborationWrite,
  writeCollaborationBinding,
  type StoreContext,
} from "@mstar-harness/engine/kernel";
import { executeCommand } from "../src/definitions.js";
import type { InvocationContext } from "../src/types.js";

const ROOT = realpathSync(mkdtempSync(join(tmpdir(), "mstar-view-sync-cache-")));
const TEST_HOME = join(ROOT, "home");
mkdirSync(TEST_HOME, { recursive: true });
let homeSpy: { mockRestore(): void } | undefined;
const cleanup: string[] = [];

beforeAll(() => {
  homeSpy = spyOn(nodeOs, "homedir").mockImplementation(() => TEST_HOME);
});

afterEach(() => {
  for (const dir of cleanup.splice(0)) rmSync(dir, { recursive: true, force: true });
});

afterAll(() => {
  homeSpy?.mockRestore();
  rmSync(ROOT, { recursive: true, force: true });
});

function activateCollaboration(context: StoreContext): void {
  const location = resolveCollaborationLocation(context);
  const lane = new DatabaseSync(location.dbPath);
  let storeId = "";
  let epoch = 0;
  try {
    lane
      .prepare("update collaboration_meta set authority_state = 'active', activated_at = ? where id = 1")
      .run(new Date().toISOString());
    const row = lane.prepare("select store_id, authority_epoch from collaboration_meta where id = 1").get() as
      | { store_id?: unknown; authority_epoch?: unknown }
      | undefined;
    if (typeof row?.store_id === "string") storeId = row.store_id;
    if (typeof row?.authority_epoch === "number") epoch = row.authority_epoch;
  } finally {
    lane.close();
  }
  writeCollaborationBinding(context, { repoKey: location.repoKey, mode: location.mode, storeId, epoch, binding: "active" });
}

async function workspace(name: string): Promise<{ harnessDir: string; repoRoot: string }> {
  const dir = realpathSync(mkdtempSync(join(ROOT, `ws-${name}-`)));
  cleanup.push(dir);
  const remote = `https://github.com/acme/${name}.git`;
  const git = (args: string[]): void => {
    execFileSync("git", args, { cwd: dir, stdio: ["ignore", "ignore", "ignore"] });
  };
  git(["init", "-q"]);
  git(["remote", "add", "origin", remote]);
  git(["config", `url.${dir}.insteadOf`, remote]);
  writeFileSync(join(dir, ".mstarc"), "[collaboration]\nmode=local\n");
  const harnessDir = join(dir, ".mstar");
  mkdirSync(harnessDir, { recursive: true });
  const context: StoreContext = { harnessDir };
  const handle = await initializeStore(context);
  handle.close();
  await initializeCollaborationStore(resolveCollaborationLocation(context));
  activateCollaboration(context);
  await withCollaborationWrite(context, ({ db }) => {
    db.prepare(
      "insert into repository_binding(id, provider, owner, repo, repository_id, audience_policy, revision, updated_at)" +
        " values (1, 'github', 'acme', 'widgets', '123456789', 'private-required', 1, ?)",
    ).run(new Date().toISOString());
    db.prepare(
      "insert into issues(id, title, kind, severity, disposition, impact, acceptance, created_at, updated_at, identity_key, issue_ref)" +
        " values ('I-000001', 'Local open issue', 'bug', 'high', 'open', 'local impact', 'local acceptance', 'now', 'now', 'sync-issue-local', 'mstar:issue:00000000-0000-4000-8000-000000000001')",
    ).run();
    db.prepare("update issue_counter set next_value = 2 where id = 1").run();
    db.prepare(
      "insert into milestones(milestone_id, name, effort_sessions, status, ordinal, revision, created_at, updated_at)" +
        " values ('ms-local', 'Existing local', null, 'planned', 0, 1, 'now', 'now')",
    ).run();
  });
  return { harnessDir, repoRoot: dir };
}

function contextFor(cwd: string, stdin: string): InvocationContext {
  return {
    cwd,
    controlRoot: null,
    versions: { engine: null, cli: null, plugin: null, host: null, platform: null },
    signal: new AbortController().signal,
    effects: {
      readInput: async () => stdin,
      spawn: async () => ({ exitCode: 0, signal: null, stdout: "", stderr: "" }),
      startView: async () => { throw new Error("unused"); },
      openBrowser: async () => { throw new Error("unused"); },
    },
  };
}

describe("issue-sync cache rendering", () => {
  test("imported native issues and milestones render through issue list and view routes", async () => {
    const { harnessDir, repoRoot } = await workspace("cache-render");
    const marker = "<!-- mstar:issue id=I-000001 bundle=file:///tmp/bundle.tar.gz sha256=" + "d".repeat(64) + " -->";
    const records = [
      {
        externalId: "9001",
        title: "Remote issue",
        body: "## Impact\n\nremote impact\n\n## Acceptance\n\nremote acceptance\n\n" + marker,
        state: "open",
        updatedAt: "2026-11-19T12:00:00.000Z",
        url: "https://github.com/acme/widgets/issues/1",
      },
      {
        externalId: "9002",
        title: "Remote resolved issue",
        body: "closed remotely",
        state: "closed",
        updatedAt: "2026-11-19T12:00:00.000Z",
        url: "https://github.com/acme/widgets/issues/2",
      },
      {
        kind: "milestone",
        externalId: "5",
        name: "Remote milestone",
        state: "active",
        updatedAt: "2026-11-19T12:00:00.000Z",
        url: "https://github.com/acme/widgets/milestone/5",
      },
    ];
    const ingest = await executeCommand(
      "issue-sync.ingest",
      { records: "-", harness: harnessDir },
      contextFor(repoRoot, JSON.stringify(records)),
    );
    if (ingest.status !== "ok") throw new Error("ingest refused: " + ingest.code + " " + String(ingest.message));
    const cachedId = String(ingest.data.cached.find((entry) => entry.externalId === "9001")?.localId);
    expect(cachedId).toMatch(/^I-\d{6}$/);

    const list = await executeCommand("issue.list", { harness: harnessDir }, contextFor(repoRoot, ""));
    if (list.status !== "ok") throw new Error("issue list refused: " + list.code);
    const listed = list.data.items;
    expect(listed).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ id: "I-000001", title: "Local open issue", provider: "local" }),
        expect.objectContaining({ id: cachedId, title: "Remote issue", provider: "github" }),
      ]),
    );

    const engineList = await listIssues({ harnessDir }, { limit: 50 });
    expect(engineList.items.map((item) => item.title)).toEqual(expect.arrayContaining(["Local open issue", "Remote issue"]));

    const issuesView = await readDashboardView({ context: { harnessDir }, view: "issues" });
    const page = issuesView.data as { items: Array<{ id: string; title: string; provider?: string }>; total: number };
    expect(page.items).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ id: cachedId, title: "Remote issue", provider: "github" }),
        expect.objectContaining({ id: "I-000001", title: "Local open issue", provider: "local" }),
      ]),
    );

    const resolvedView = await readDashboardView({ context: { harnessDir }, view: "issues", params: { disposition: "resolved" } });
    const resolved = resolvedView.data as { items: Array<{ title: string; provider?: string }> };
    expect(resolved.items).toEqual([expect.objectContaining({ title: "Remote resolved issue", provider: "github" })]);

    const detailView = await readDashboardView({ context: { harnessDir }, view: "issue-detail", id: cachedId });
    const detail = detailView.data as unknown as Record<string, unknown>;
    expect(detail).toMatchObject({
      id: cachedId,
      title: "Remote issue",
      provider: "github",
      externalId: "9001",
      url: "https://github.com/acme/widgets/issues/1",
    });
    expect(String(detail.acceptance)).toContain("bundle.tar.gz");

    const milestonesView = await readDashboardView({ context: { harnessDir }, view: "milestones" });
    const milestones = milestonesView.data as { milestones: Array<Record<string, unknown>> };
    expect(milestones.milestones).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ milestoneId: "ms-local", name: "Existing local", status: "planned", ordinal: 0 }),
        expect.objectContaining({ milestoneId: "ms-github-5", name: "Remote milestone", status: "active", ordinal: 1 }),
      ]),
    );
  });
});
