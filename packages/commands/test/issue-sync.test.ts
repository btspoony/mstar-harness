import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import * as nodeOs from "node:os";
import { basename, join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { afterAll, beforeAll, describe, expect, spyOn, test } from "bun:test";
import { readItem, PUSH_DIRECTION, normalizeRepoRemote } from "@mstar-harness/engine/issue";
import type { SyncProvider } from "@mstar-harness/engine/issue";
import {
  initializeCollaborationStore,
  openCollaborationStore,
  readCollaborationAuthority,
  resolveCollaborationLocation,
  withCollaborationWrite,
  writeCollaborationBinding,
} from "@mstar-harness/engine/kernel";
import type { StoreDb } from "@mstar-harness/engine/kernel";
import { executeCommand, getCommandDefinitions } from "../src/definitions.js";
import { assertClassifiedEnvelope, assertFamilyInventory, assertWrapperOutcome } from "./navigation-family.test-support.js";
import type { InvocationContext } from "../src/types.js";

const ROOT = mkdtempSync(join(tmpdir(), "mstar-issue-sync-command-"));
const HOME = join(ROOT, "home");
const savedGlobal = process.env.GIT_CONFIG_GLOBAL;
const savedSystem = process.env.GIT_CONFIG_NOSYSTEM;
const LOCAL_IDS = ["I-000101", "I-000102", "I-000103"];
const UNUSED_EFFECTS = {
  readInput: async () => "",
  spawn: async () => ({ exitCode: 0, signal: null, stdout: "", stderr: "" }),
  startView: async () => { throw new Error("unused"); },
  openBrowser: async () => { throw new Error("unused"); },
};

let homeSpy: { mockRestore(): void } | undefined;
beforeAll(() => {
  mkdirSync(HOME, { recursive: true });
  process.env.GIT_CONFIG_GLOBAL = "/dev/null";
  process.env.GIT_CONFIG_NOSYSTEM = "1";
  homeSpy = spyOn(nodeOs, "homedir").mockImplementation(() => HOME);
});
afterAll(() => {
  homeSpy?.mockRestore();
  if (savedGlobal === undefined) delete process.env.GIT_CONFIG_GLOBAL;
  else process.env.GIT_CONFIG_GLOBAL = savedGlobal;
  if (savedSystem === undefined) delete process.env.GIT_CONFIG_NOSYSTEM;
  else process.env.GIT_CONFIG_NOSYSTEM = savedSystem;
  rmSync(ROOT, { recursive: true, force: true });
});

const git = (repo: string, args: string[]) =>
  execFileSync("git", ["-C", repo, ...args], { stdio: ["ignore", "pipe", "pipe"], encoding: "utf8" }).trim();

type Fixture = {
  repo: string;
  repoRoot: string;
  harnessDir: string;
  provider: SyncProvider;
  context: InvocationContext;
  withStdin(payload: string): InvocationContext;
  read<T>(fn: (db: StoreDb) => T): Promise<T>;
  write<T>(fn: (db: StoreDb) => T): Promise<T>;
  writeFile(name: string, content: string | Buffer): string;
};

async function fixture(
  name: string,
  options: { provider?: SyncProvider; bind?: boolean; collaborationMode?: "local" | "mirror"; localIds?: readonly string[] } = {},
): Promise<Fixture> {
  const provider = options.provider ?? "github";
  const dir = mkdtempSync(join(ROOT, name));
  const repoRoot = join(dir, "repo");
  mkdirSync(repoRoot, { recursive: true });
  git(repoRoot, ["init", "-q"]);
  const canonical = `git@github.com:acme/widgets-${basename(dir)}.git`;
  git(repoRoot, ["remote", "add", "origin", canonical]);
  git(repoRoot, ["config", `url.${repoRoot}.insteadOf`, canonical]);
  const repo = normalizeRepoRemote(git(repoRoot, ["remote", "get-url", "origin"]));
  if (repo === null) throw new Error("fixture origin must name a repository");
  git(repoRoot, ["config", "user.name", "Ada Lovelace"]);
  git(repoRoot, ["config", "user.email", "ada@example.com"]);
  writeFileSync(join(repoRoot, ".mstarc"), `[collaboration]\nmode=${options.collaborationMode ?? "local"}\n`);
  const harnessDir = join(repoRoot, ".mstar");
  mkdirSync(harnessDir, { recursive: true });
  const collaboration = resolveCollaborationLocation({ harnessDir });
  await initializeCollaborationStore(collaboration);
  const staged = new DatabaseSync(collaboration.dbPath);
  try {
    staged.prepare("update collaboration_meta set authority_state = 'active', activated_at = ? where id = 1").run(new Date().toISOString());
  } finally {
    staged.close();
  }
  writeCollaborationBinding({ harnessDir }, await readCollaborationAuthority({ harnessDir }));
  await withCollaborationWrite({ harnessDir }, ({ db }) => {
    if (options.bind !== false) {
      if (provider === "github") {
        db.prepare(
          "insert into repository_binding(id, provider, owner, repo, repository_id, audience_policy, revision, updated_at)" +
            " values (1, 'github', 'acme', 'widgets', '123456789', 'private-required', 1, ?)",
        ).run(new Date().toISOString());
      } else {
        db.prepare(
          "insert into repository_binding(id, provider, workspace_id, team_id, project_id, revision, updated_at)" +
            " values (1, 'linear', '11111111-1111-4111-8111-111111111111', '22222222-2222-4222-8222-222222222222', '33333333-3333-4333-8333-333333333333', 1, ?)",
        ).run(new Date().toISOString());
      }
    }
    for (const [index, localId] of (options.localIds ?? LOCAL_IDS).entries()) {
      db.prepare(
        "insert into issues(id, title, kind, severity, disposition, impact, acceptance, created_at, updated_at, identity_key, issue_ref)" +
          " values (?, ?, ?, 'high', 'open', 'impact body', 'acceptance body', 'now', 'now', ?, ?)",
      ).run(
        localId,
        `Issue ${localId}`,
        index === 1 ? "risk" : "bug",
        `sync-issue-${localId}`,
        `mstar:issue:00000000-0000-4000-8000-${String(index + 1).padStart(12, "0")}`,
      );
    }
  });
  const base = { cwd: repoRoot, controlRoot: null, versions: { engine: null, cli: null, plugin: null, host: null, platform: null }, signal: new AbortController().signal };
  return {
    repo,
    repoRoot,
    harnessDir,
    provider,
    context: { ...base, effects: { ...UNUSED_EFFECTS } },
    withStdin: (payload) => ({ ...base, effects: { ...UNUSED_EFFECTS, readInput: async () => payload } }),
    async read<T>(fn: (db: StoreDb) => T): Promise<T> {
      const opened = await openCollaborationStore({ harnessDir }, "read");
      try {
        return fn(opened.db);
      } finally {
        opened.close();
      }
    },
    async write<T>(fn: (db: StoreDb) => T): Promise<T> {
      return withCollaborationWrite({ harnessDir }, ({ db }) => fn(db));
    },
    writeFile(name: string, content: string | Buffer): string {
      const target = join(repoRoot, name);
      writeFileSync(target, content);
      return target;
    },
  };
}

type Result = { status: string; code: string; message?: string; details?: Record<string, unknown>; data?: any };

const markerOf = (localId: string) => `<!-- mstar:issue id=${localId} -->`;
const run = (verb: string, input: Record<string, unknown>, context: InvocationContext) =>
  executeCommand(`issue-sync.${verb}`, input, context) as Promise<Result>;
const bodyFile = (f: Fixture, name: string, body: unknown): string => f.writeFile(name, JSON.stringify(body));
const applyFile = (f: Fixture, fileName: string, body: unknown) =>
  run("apply", { results: bodyFile(f, fileName, body) }, f.context);
const rowOf = (f: Fixture, localId: string) => f.read((db) => readItem(db, { direction: PUSH_DIRECTION, localId }));

function remoteModeRepo(name: string): { repoRoot: string; harnessDir: string; context: InvocationContext } {
  const dir = mkdtempSync(join(ROOT, name));
  const bare = join(dir, "origin.git");
  const publisher = join(dir, "publisher");
  const repoRoot = join(dir, "repo");
  mkdirSync(bare, { recursive: true });
  git(dir, ["init", "-q", "--bare", bare]);
  const slug = `remote-${basename(dir)}`.toLowerCase().replace(/[^a-z0-9-]/g, "-");
  const origin = `https://github.com/acme/${slug}.git`;
  const repoKey = `github.com/acme/${slug}`;
  mkdirSync(publisher, { recursive: true });
  git(publisher, ["init", "-q", "-b", "main"]);
  git(publisher, ["config", "user.name", "Selector"]);
  git(publisher, ["config", "user.email", "selector@example.test"]);
  writeFileSync(
    join(publisher, "authority.json"),
    JSON.stringify({
      version: 2,
      repoKey,
      generation: 1,
      mode: "remote",
      phase: "active",
      binding: {
        provider: "linear",
        workspaceId: "11111111-1111-4111-8111-111111111111",
        teamId: "22222222-2222-4222-8222-222222222222",
        projectId: "33333333-3333-4333-8333-333333333333",
      },
      previous: null,
      cutover: null,
    }) + "\n",
  );
  git(publisher, ["add", "authority.json"]);
  git(publisher, ["commit", "-q", "-m", "selector"]);
  git(publisher, ["push", "-q", "--force", bare, "HEAD:refs/heads/mstar-collaboration-authority"]);
  mkdirSync(repoRoot, { recursive: true });
  git(repoRoot, ["init", "-q", "-b", "main"]);
  git(repoRoot, ["config", "user.name", "Remote Fixture"]);
  git(repoRoot, ["config", "user.email", "remote@example.test"]);
  git(repoRoot, ["remote", "add", "origin", origin]);
  git(repoRoot, ["config", `url.${bare}.insteadOf`, origin]);
  writeFileSync(join(repoRoot, ".mstarc"), "[collaboration]\nmode=remote\n");
  const harnessDir = join(repoRoot, ".mstar");
  mkdirSync(harnessDir, { recursive: true });
  const base = { cwd: repoRoot, controlRoot: null, versions: { engine: null, cli: null, plugin: null, host: null, platform: null }, signal: new AbortController().signal };
  return { repoRoot, harnessDir, context: { ...base, effects: { ...UNUSED_EFFECTS } } };
}

describe("pending", () => {
  test("plans one-step create payloads with the marker as the last body line and sends nothing", async () => {
    const f = await fixture("pending-shape");
    const result = await run("pending", {}, f.context);
    expect(result.status).toBe("ok");
    const data = result.data;
    expect(data.provider).toBe("github");
    expect(data.binding).toMatchObject({ provider: "github", owner: "acme", repo: "widgets", repositoryId: "123456789" });
    expect(data.skipped).toEqual([]);
    expect(data.items.map((entry: { localId: string }) => entry.localId)).toEqual(LOCAL_IDS);
    const first = data.items[0];
    expect(first).toMatchObject({ localId: "I-000101", action: "create", externalId: null, marker: markerOf("I-000101") });
    expect(first.body).toContain("## Impact\n\nimpact body");
    expect(first.body).toContain("## Acceptance\n\nacceptance body");
    expect(first.body.split("\n").at(-1)).toBe(first.marker);
    expect(await rowOf(f, "I-000101")).toMatchObject({ itemState: "pending", externalId: null, pendingTarget: "create" });
  });

  test("supports a linear binding without .mstarc [linear]", async () => {
    const f = await fixture("pending-linear", { provider: "linear" });
    const result = await run("pending", {}, f.context);
    expect(result.status).toBe("ok");
    expect(result.data.provider).toBe("linear");
    expect(result.data.binding).toMatchObject({
      provider: "linear",
      workspaceId: "11111111-1111-4111-8111-111111111111",
      teamId: "22222222-2222-4222-8222-222222222222",
      projectId: "33333333-3333-4333-8333-333333333333",
    });
    expect(result.data.items).toHaveLength(3);
  });

  test("--bundle adds a local file URI and computed sha256 pointer, and refuses unsafe bundles", async () => {
    const f = await fixture("pending-bundle");
    const bundle = f.writeFile("smoke-bundle.tar.gz", "synthetic bundle bytes");
    const result = await run("pending", { bundle }, f.context);
    expect(result.status).toBe("ok");
    const item = result.data.items[0];
    expect(item.bundle.sha256).toMatch(/^[0-9a-f]{64}$/);
    expect(item.bundle.uri.startsWith("file://")).toBe(true);
    expect(item.bundle.uri.endsWith("smoke-bundle.tar.gz")).toBe(true);
    expect(item.marker).toBe(`<!-- mstar:issue id=I-000101 bundle=${item.bundle.uri} sha256=${item.bundle.sha256} -->`);
    expect(item.body.split("\n").at(-1)).toBe(item.marker);

    await applyFile(f, "bundle-confirmed.json", [{ localId: "I-000101", outcome: "confirmed", externalId: "9001" }]);
    const changed = f.writeFile("smoke-bundle.tar.gz", "different bundle bytes");
    const second = await run("pending", { bundle: changed }, f.context);
    expect(second.data.items[0].action).toBe("update");
    expect(second.data.items[0].bundle.sha256).not.toBe(item.bundle.sha256);

    const missing = await run("pending", { bundle: join(f.repoRoot, "missing.tar.gz") }, f.context);
    expect(missing).toMatchObject({ status: "refused", code: "sync.invalid-input" });
    expect(missing.details?.recovery).toContain("mstar artifact pack");

    const notTar = f.writeFile("bundle.zip", "zip");
    expect(await run("pending", { bundle: notTar }, f.context)).toMatchObject({ status: "refused", code: "sync.invalid-input" });

    const link = join(f.repoRoot, "link.tar.gz");
    symlinkSync(bundle, link);
    const symlinked = await run("pending", { bundle: link }, f.context);
    expect(symlinked).toMatchObject({ status: "refused", code: "sync.invalid-input" });
    expect(symlinked.message).toContain("symbolic link");
  });

  test("skips unchanged items, plans updates after edits, and plans closes for terminal dispositions", async () => {
    const f = await fixture("pending-transitions", { localIds: ["I-000101"] });
    await run("pending", {}, f.context);
    await applyFile(f, "created.json", [{ localId: "I-000101", outcome: "confirmed", externalId: "9001" }]);
    const unchanged = await run("pending", {}, f.context);
    expect(unchanged.data.items).toEqual([]);
    expect(unchanged.data.skipped).toEqual([{ localId: "I-000101", reason: "unchanged" }]);

    await f.write((db) => db.prepare("update issues set title = 'Edited title' where id = 'I-000101'").run());
    const update = await run("pending", {}, f.context);
    expect(update.data.items[0]).toMatchObject({ localId: "I-000101", action: "update", externalId: "9001" });
    await applyFile(f, "updated.json", [{ localId: "I-000101", outcome: "confirmed", externalId: "9001" }]);

    await f.write((db) => db.prepare("update issues set disposition = 'resolved' where id = 'I-000101'").run());
    const close = await run("pending", {}, f.context);
    expect(close.data.items[0]).toMatchObject({ localId: "I-000101", action: "close", externalId: "9001" });
    await applyFile(f, "closed.json", [{ localId: "I-000101", outcome: "confirmed", externalId: "9001" }]);
    const settled = await run("pending", {}, f.context);
    expect(settled.data.skipped).toEqual([{ localId: "I-000101", reason: "unchanged" }]);
  });

  test("refuses an unbound repository with linear.binding-absent and a bind recovery", async () => {
    const f = await fixture("pending-unbound", { bind: false });
    const result = await run("pending", {}, f.context);
    expect(result).toMatchObject({ status: "refused", code: "linear.binding-absent" });
    expect(result.details?.recovery).toContain("store collaboration bind");
  });

  test("apply refuses a stale collaboration binding with collaboration.stale-binding", async () => {
    const f = await fixture("apply-stale-binding");
    const bindingPath = join(f.harnessDir, "collaboration-binding.json");
    const binding = JSON.parse(readFileSync(bindingPath, "utf8")) as Record<string, unknown>;
    writeFileSync(bindingPath, JSON.stringify({ ...binding, storeId: "foreign-store" }));
    const result = await applyFile(f, "stale-results.json", []);
    expect(result).toMatchObject({ status: "refused", code: "collaboration.stale-binding" });
    expect(result.details?.recovery).toEqual(expect.any(String));
  });

  test("refuses remote collaboration with collaboration.mode-unavailable and actionable recovery", async () => {
    const remote = remoteModeRepo("pending-remote");
    for (const verb of ["pending", "apply", "ingest"]) {
      const input = verb === "pending" ? {} : verb === "apply" ? { results: "-" } : { records: "-" };
      const context = { ...remote.context, effects: { ...UNUSED_EFFECTS, readInput: async () => "[]" } };
      const result = await run(verb, input, context);
      expect(result).toMatchObject({ status: "refused", code: "collaboration.mode-unavailable" });
      expect(result.details?.recovery).toContain("mstar issue-sync ingest");
      expect(result.details?.recovery).toContain("from a local or mirror checkout");
      expect(result.details?.recovery).toContain("remote checkout only reads the observation cache");
    }
  });

  test("refuses remote collaboration without a readable selector with a selector-unavailable recovery", async () => {
    const dir = mkdtempSync(join(ROOT, "pending-selector-unavailable"));
    const repoRoot = join(dir, "repo");
    mkdirSync(repoRoot, { recursive: true });
    git(repoRoot, ["init", "-q"]);
    writeFileSync(join(repoRoot, ".mstarc"), "[collaboration]\nmode=remote\nrepo_id=selector-unavailable\n");
    const base = {
      cwd: repoRoot, controlRoot: null,
      versions: { engine: null, cli: null, plugin: null, host: null, platform: null },
      signal: new AbortController().signal,
    };
    for (const verb of ["pending", "apply", "ingest"]) {
      const input = verb === "pending" ? {} : verb === "apply" ? { results: "-" } : { records: "-" };
      const context: InvocationContext = { ...base, effects: { ...UNUSED_EFFECTS, readInput: async () => "[]" } };
      const result = await run(verb, input, context);
      expect(result).toMatchObject({ status: "refused", code: "remote.selector-unavailable" });
      expect(result.details?.recovery).toContain("mstar store collaboration remote status --harness <abs>");
      expect(result.details?.recovery).toContain("canonical origin");
      expect(result.details?.recovery).toContain("from a local or mirror checkout");
      expect(result.details?.recovery).toContain("mstar issue-sync ingest --records <file|->");
    }
  });

  test("propagates collaboration.repo-identity-unresolved with its own recovery", async () => {
    const dir = mkdtempSync(join(ROOT, "pending-identity"));
    const repoRoot = join(dir, "repo");
    mkdirSync(repoRoot, { recursive: true });
    git(repoRoot, ["init", "-q"]);
    writeFileSync(join(repoRoot, ".mstarc"), "[collaboration]\nmode=local\n");
    mkdirSync(join(repoRoot, ".mstar"), { recursive: true });
    const base = {
      cwd: repoRoot, controlRoot: null,
      versions: { engine: null, cli: null, plugin: null, host: null, platform: null },
      signal: new AbortController().signal,
    };
    for (const verb of ["pending", "apply", "ingest"]) {
      const input = verb === "pending" ? {} : verb === "apply" ? { results: "-" } : { records: "-" };
      const context: InvocationContext = { ...base, effects: { ...UNUSED_EFFECTS, readInput: async () => "[]" } };
      const result = await run(verb, input, context);
      expect(result).toMatchObject({ status: "refused", code: "collaboration.repo-identity-unresolved" });
      expect(result.details?.recovery).toContain("repo_id");
      expect(result.details?.recovery).toContain("mode=local|mirror|remote");
    }
  });
});

describe("apply", () => {
  test("apply records confirmed, refused and ambiguous receipts", async () => {
    const f = await fixture("apply-outcomes");
    await run("pending", {}, f.context);
    const result = await applyFile(f, "results.json", [
      { localId: "I-000101", outcome: "confirmed", externalId: "9001", url: "https://github.com/acme/widgets/issues/1", remoteUpdatedAt: "2026-11-19T12:00:00.000Z" },
      { localId: "I-000102", outcome: "refused", cause: "permission denied" },
      { localId: "I-000103", outcome: "ambiguous", cause: "tool call timed out after send" },
    ]);
    expect(result.status).toBe("ok");
    expect(result.data.provider).toBe("github");
    expect(result.data.counts).toEqual({ applied: 1, unconfirmed: 1, refused: 1 });
    expect(result.data.items[0]).toEqual({
      localId: "I-000101",
      outcome: "confirmed",
      externalId: "9001",
      url: "https://github.com/acme/widgets/issues/1",
      remoteUpdatedAt: "2026-11-19T12:00:00.000Z",
    });
    expect(result.data.items[1]).toMatchObject({ localId: "I-000102", outcome: "refused", externalId: null });
    expect(result.data.items[1].cause).toContain("[sync.write-refused] permission denied");
    expect(result.data.items[2].cause).toContain("mstar issue-sync ingest");
    expect(await rowOf(f, "I-000101")).toMatchObject({ itemState: "applied", externalId: "9001", lastRemoteUpdatedAt: "2026-11-19T12:00:00.000Z" });
    expect(await rowOf(f, "I-000102")).toMatchObject({ itemState: "failed", externalId: null });
    expect(await rowOf(f, "I-000103")).toMatchObject({ itemState: "pending", externalId: null });
    const local = await f.read((db) => db.prepare("select provider, title, disposition from issues where id = 'I-000101'").get());
    expect(local).toEqual({ provider: "local", title: "Issue I-000101", disposition: "open" });
  });

  test("an unknown local id and a missing externalId are per-item refusals", async () => {
    const f = await fixture("apply-per-item");
    await run("pending", {}, f.context);
    const result = await applyFile(f, "bad-results.json", [
      { localId: "I-999999", outcome: "confirmed", externalId: "9009" },
      { localId: "I-000101", outcome: "confirmed" },
    ]);
    expect(result.status).toBe("ok");
    expect(result.data.counts).toEqual({ applied: 0, unconfirmed: 0, refused: 2 });
    expect(result.data.items[0].cause).toContain("externalId");
    expect(result.data.items[1].cause).toContain("no push ledger row");
  });

  test("a confirmed result naming a different identity is refused per item", async () => {
    const f = await fixture("apply-identity", { localIds: ["I-000101"] });
    await run("pending", {}, f.context);
    await applyFile(f, "first.json", [{ localId: "I-000101", outcome: "confirmed", externalId: "9001" }]);
    const result = await applyFile(f, "second.json", [{ localId: "I-000101", outcome: "confirmed", externalId: "9002" }]);
    expect(result.data.counts).toEqual({ applied: 0, unconfirmed: 0, refused: 1 });
    expect(result.data.items[0].cause).toContain("[sync.identity-conflict]");
    expect((await rowOf(f, "I-000101"))?.externalId).toBe("9001");
  });

  test("a malformed payload is a usage refusal naming --results", async () => {
    const f = await fixture("apply-usage");
    const notJson = f.writeFile("broken.json", "nope");
    expect(await run("apply", { results: notJson }, f.context)).toMatchObject({ status: "usage", message: expect.stringContaining("--results") });
    expect(await applyFile(f, "not-array.json", {})).toMatchObject({ status: "usage", message: expect.stringContaining("JSON array") });
  });
});

describe("ingest", () => {
  test("ingest caches native issues and milestones and associates markers", async () => {
    const f = await fixture("ingest-cache");
    const planned = (await run("pending", {}, f.context)).data.items[0];
    const records = [
      { externalId: "9001", title: planned.title, body: planned.body, state: "open", updatedAt: "2026-11-19T12:00:00.000Z", url: "https://github.com/acme/widgets/issues/1" },
      { externalId: "9002", title: "Unmarked remote issue", body: "plain body", state: "closed", updatedAt: "2026-11-19T12:00:00.000Z", url: "https://github.com/acme/widgets/issues/2" },
      { kind: "milestone", externalId: "7", name: "M1", state: "open", updatedAt: "2026-11-19T12:00:00.000Z", url: "https://github.com/acme/widgets/milestone/7" },
    ];
    const result = await run("ingest", { records: "-" }, f.withStdin(JSON.stringify(records)));
    expect(result.status).toBe("ok");
    expect(result.data.provider).toBe("github");
    expect(result.data.counts).toEqual({ associated: 1, cached: 2, milestones: 1, drift: 0, unmanaged: 1 });
    expect(result.data.associated[0]).toMatchObject({ localId: "I-000101", externalId: "9001" });
    expect(result.data.milestones[0]).toMatchObject({ externalId: "7", milestoneId: "ms-github-7" });
    expect(await rowOf(f, "I-000101")).toMatchObject({ itemState: "applied", externalId: "9001" });
    const cached = await f.read((db) =>
      db.prepare("select id, title, disposition, impact, acceptance, provider, external_id, url from issues where identity_key = 'github:9001'").get(),
    ) as Record<string, unknown>;
    expect(cached).toMatchObject({
      title: "Issue I-000101",
      disposition: "open",
      impact: "impact body",
      acceptance: "acceptance body",
      provider: "github",
      external_id: "9001",
      url: "https://github.com/acme/widgets/issues/1",
    });
    const local = await f.read((db) => db.prepare("select provider, title, impact, acceptance from issues where id = 'I-000101'").get());
    expect(local).toEqual({ provider: "local", title: "Issue I-000101", impact: "impact body", acceptance: "acceptance body" });
    const milestone = await f.read((db) =>
      db.prepare("select milestone_id, name, status, ordinal, provider, external_id, url from milestones where external_id = '7'").get(),
    );
    expect(milestone).toEqual({
      milestone_id: "ms-github-7",
      name: "M1",
      status: "planned",
      ordinal: 0,
      provider: "github",
      external_id: "7",
      url: "https://github.com/acme/widgets/milestone/7",
    });
    const cachedClosed = await f.read((db) => db.prepare("select disposition from issues where identity_key = 'github:9002'").get());
    expect(cachedClosed).toEqual({ disposition: "resolved" });
  });

  test("ingest uses the binding provider by default and reports drift without rewriting local issues", async () => {
    const f = await fixture("ingest-linear", { provider: "linear", localIds: ["I-000101"] });
    await run("pending", {}, f.context);
    await applyFile(f, "confirmed.json", [{ localId: "I-000101", outcome: "confirmed", externalId: "LIN-1" }]);
    const body = "## Impact\n\nimpact body\n\n## Acceptance\n\nacceptance body\n\n" + markerOf("I-000101");
    const result = await run("ingest", { records: "-" }, f.withStdin(JSON.stringify([
      { externalId: "LIN-1", title: "Edited remotely", body, state: "Done", updatedAt: "2026-11-19T12:00:00.000Z" },
      { kind: "milestone", externalId: "lin-ms-1", name: "Linear milestone", state: "completed", updatedAt: "2026-11-19T12:00:00.000Z" },
    ])));
    expect(result.status).toBe("ok");
    expect(result.data.provider).toBe("linear");
    expect(result.data.counts).toMatchObject({ drift: 1, milestones: 1 });
    expect(result.data.drift[0]).toMatchObject({ localId: "I-000101", externalId: "LIN-1" });
    expect(result.data.drift[0].cause).toContain("differs from the payload mstar last confirmed");
    expect(await f.read((db) => db.prepare("select title from issues where id = 'I-000101'").get())).toEqual({ title: "Issue I-000101" });
    expect(await f.read((db) => db.prepare("select status from milestones where milestone_id = 'ms-linear-lin-ms-1'").get())).toEqual({ status: "delivered" });
  });

  test("ingest refuses a stale collaboration binding with collaboration.stale-binding", async () => {
    const f = await fixture("ingest-stale-binding");
    const bindingPath = join(f.harnessDir, "collaboration-binding.json");
    const binding = JSON.parse(readFileSync(bindingPath, "utf8")) as Record<string, unknown>;
    writeFileSync(bindingPath, JSON.stringify({ ...binding, storeId: "foreign-store" }));
    const result = await run("ingest", { records: "-" }, f.withStdin("[]"));
    expect(result).toMatchObject({ status: "refused", code: "collaboration.stale-binding" });
    expect(result.details?.recovery).toEqual(expect.any(String));
  });

  test("malformed records are a usage refusal naming the entry", async () => {
    const f = await fixture("ingest-usage");
    const cases: Array<[string, unknown[], string[]]> = [
      ["no-updated.json", [{ externalId: "9001", title: "t", state: "open" }], ["--records[0]", "updatedAt"]],
      ["no-external.json", [{ title: "t", state: "open", updatedAt: "2026-11-19T12:00:00Z" }], ["externalId"]],
      ["bad-kind.json", [{ kind: "pull-request", externalId: "1" }], ["kind"]],
    ];
    for (const [file, body, tokens] of cases) {
      const refused = await run("ingest", { records: bodyFile(f, file, body) }, f.context);
      expect(refused.status).toBe("usage");
      for (const token of tokens) expect(refused.message).toContain(token);
    }
  });
});

describe("issue-sync family navigation", () => {
  test("nothing in the sync path opens a socket", () => {
    const files = [
      join(import.meta.dir, "../src/families/issue-sync.ts"),
      ...readdirSync(join(import.meta.dir, "../../engine/src/domains/issue/issue-sync"))
        .filter((name) => name.endsWith(".ts") && !name.endsWith(".test.ts"))
        .map((name) => join(import.meta.dir, "../../engine/src/domains/issue/issue-sync", name)),
    ];
    for (const file of files) {
      const source = readFileSync(file, "utf8");
      for (const forbidden of ["node:http", "node:https", "node:net", "mcp.linear.app", "api.github.com", "fetch("]) {
        expect([file, forbidden, source.includes(forbidden)]).toEqual([file, forbidden, false]);
      }
    }
  });

  test("every outcome has an explicit wrapped classification", () => {
    const ids = getCommandDefinitions().filter((d) => d.cli.path[0] === "issue-sync").map((d) => d.id);
    assertFamilyInventory(ids);
    for (const id of ids) assertWrapperOutcome(id);
  });

  test("every issue-sync verb omits the retired run, adopt and release flags", () => {
    for (const verb of ["pending", "apply", "ingest"]) {
      const def = getCommandDefinitions().find((entry) => entry.id === `issue-sync.${verb}`);
      if (def === undefined) throw new Error(`missing issue-sync.${verb}`);
      const keys = def.cli.options.map((o) => o.key);
      for (const retired of ["run", "takeRun", "adopt", "forceAdopt", "release", "project"]) {
        expect(keys).not.toContain(retired);
        expect(def.input.safeParse({ [retired]: "x" }).success).toBe(false);
      }
    }
  });

  test("issue-sync.ingest help states content drift is informational and repaired by changing local content", () => {
    const definition = getCommandDefinitions().find((entry) => entry.id === "issue-sync.ingest");
    if (definition === undefined) throw new Error("missing issue-sync.ingest");
    const description = definition.description;
    expect(description).toMatch(/drift/i);
    expect(description).toMatch(/informational|information only/i);
    expect(description).toMatch(/local issue content/i);
    expect(description).toMatch(/issue-sync pending/);
    expect(description).toMatch(/payload hash/i);
  });

  test("issue-sync.pending carries readable navigation in a refusal", async () => {
    const f = await fixture("navigation-pending", { bind: false });
    const result = await executeCommand("issue-sync.pending", {}, f.context);
    expect(["ok", "refused"]).toContain(result.status);
    assertClassifiedEnvelope(result);
  });
});
