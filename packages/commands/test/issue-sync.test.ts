import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import * as nodeOs from "node:os";
import { basename, join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { afterAll, beforeAll, describe, expect, spyOn, test } from "bun:test";
import { readItem, readRun, PUSH_DIRECTION, normalizeRepoRemote } from "@mstar-harness/engine/issue";
import type { ProviderItem } from "@mstar-harness/engine/issue";
import { initializeCollaborationStore, openCollaborationStore, readCollaborationAuthority, resolveCollaborationLocation, withCollaborationWrite, writeCollaborationBinding } from "@mstar-harness/engine/kernel";
import type { StoreDb } from "@mstar-harness/engine/kernel";
import { executeCommand, getCommandDefinitions } from "../src/definitions.js";
import { assertClassifiedEnvelope, assertFamilyInventory, assertWrapperOutcome } from "./navigation-family.test-support.js";
import type { InvocationContext } from "../src/types.js";

const ROOT = mkdtempSync(join(tmpdir(), "mstar-issue-sync-command-"));
const HOME = join(ROOT, "home");
const savedGlobal = process.env.GIT_CONFIG_GLOBAL;
const savedSystem = process.env.GIT_CONFIG_NOSYSTEM;
const REPO_PREFIX = "acme/widgets";
const AUTHOR = "Ada Lovelace <ada@example.com>";
const LOCAL_IDS = ["I-000101", "I-000102", "I-000103"];
const UNUSED_EFFECTS = {
  readInput: async () => "",
  spawn: async () => ({ exitCode: 0, signal: null, stdout: "", stderr: "" }),
  startDashboard: async () => { throw new Error("unused"); },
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

const git = (repo: string, args: string[]) => execFileSync("git", ["-C", repo, ...args], { stdio: ["ignore", "pipe", "pipe"] });

type Fixture = {
  repo: string;
  repoRoot: string;
  harnessDir: string;
  context: InvocationContext;
  withStdin(payload: string): InvocationContext;
  read<T>(fn: (db: StoreDb) => T): Promise<T>;
};

async function fixture(name: string, options: { enabled?: boolean; bind?: boolean; email?: string; collaborationMode?: "local" | "mirror"; localIds?: readonly string[] } = {}): Promise<Fixture> {
  const dir = mkdtempSync(join(ROOT, name));
  const repoRoot = join(dir, "repo");
  mkdirSync(repoRoot, { recursive: true });
  git(repoRoot, ["init", "-q"]);
  const canonical = `git@github.com:${REPO_PREFIX}-${basename(dir)}.git`;
  git(repoRoot, ["remote", "add", "origin", canonical]);
  git(repoRoot, ["config", `url.${repoRoot}.insteadOf`, canonical]);
  const repo = normalizeRepoRemote(execFileSync("git", ["-C", repoRoot, "remote", "get-url", "origin"], { encoding: "utf8" }).trim());
  if (repo === null) throw new Error("fixture origin must name a repository");
  git(repoRoot, ["config", "user.name", "Ada Lovelace"]);
  git(repoRoot, ["config", "user.email", options.email ?? "ada@example.com"]);
  writeFileSync(join(repoRoot, ".mstarc"), `[linear]\nenabled=${options.enabled === false ? "false" : "true"}\nmode=mirror\nworkspace=acme\nteam=ENG\n[collaboration]\nmode=${options.collaborationMode ?? "mirror"}\n`);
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
      db.prepare("insert into repository_binding(id, provider, workspace, team, remote_project, revision, updated_at) values (1, 'linear', 'acme', 'ENG', 'Remote', 1, ?)").run(new Date().toISOString());
    }
    for (const [index, localId] of (options.localIds ?? LOCAL_IDS).entries()) {
      db.prepare("insert into issues(id, title, kind, severity, disposition, impact, acceptance, created_at, updated_at, identity_key, issue_ref) values (?, ?, ?, 'high', 'open', 'impact body', 'acceptance body', 'now', 'now', ?, ?)").run(localId, `Issue ${localId}`, index === 1 ? "risk" : "bug", `sync-issue-${localId}`, `mstar:issue:00000000-0000-4000-8000-${String(index + 1).padStart(12, "0")}`);
    }
  });
  const base = { cwd: repoRoot, controlRoot: null, versions: { engine: null, cli: null, plugin: null, host: null, platform: null }, signal: new AbortController().signal };
  return {
    repo,
    repoRoot,
    harnessDir,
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
  };
}

type Result = { status: string; code: string; message?: string; details?: Record<string, unknown>; data?: any };

const markerOf = (repo: string, localId: string, overrides: { author?: string } = {}) =>
  `<!-- mstar-sync: repo=${repo}; local=${localId}; author=${overrides.author ?? AUTHOR} -->`;

const record = (f: Fixture, externalId: string, localId: string, overrides: Partial<ProviderItem> = {}): ProviderItem => ({
  externalId, title: `Issue ${localId}`,
  description: `## Impact\n\nimpact body\n\n## Acceptance\n\nacceptance body\n\n${markerOf(f.repo, localId)}`,
  state: "Todo", priority: "2", labels: ["bug"], updatedAt: "2026-11-19T12:00:00.000Z",
  url: `https://linear.app/acme/issue/${externalId}`,
  ...overrides,
});

const run = (verb: string, input: Record<string, unknown>, context: InvocationContext) =>
  executeCommand(`issue-sync.${verb}`, input, context) as Promise<Result>;

const bodyFile = (f: Fixture, name: string, body: unknown): string => {
  const filePath = join(f.repoRoot, name);
  writeFileSync(filePath, JSON.stringify(body));
  return filePath;
};

const applyFile = (f: Fixture, fileName: string, body: unknown, extra: Record<string, unknown> = {}) =>
  run("apply", { results: bodyFile(f, fileName, body), ...extra }, f.context);

const rowOf = (f: Fixture, localId: string) => f.read((db) => readItem(db, { direction: PUSH_DIRECTION, localId }));

async function openResidueAndLaterRun(name: string) {
  const f = await fixture(name);
  await run("pending", {}, f.context);
  await run("apply", { results: "-", takeRun: true }, f.withStdin("[]"));
  await Bun.sleep(2);
  const later = await run("pending", {}, f.context);
  expect(later.status).toBe("ok");
  return { f, laterRunId: later.data.runId as string };
}

async function expectStaleBindingRefused(name: string, file: string, mutate: (f: Fixture) => Promise<void> | void, messageMatch?: string) {
  const f = await fixture(name);
  const pending = await run("pending", {}, f.context);
  await mutate(f);
  const stale = await applyFile(f, file, [{ localId: "I-000101", outcome: "confirmed", externalId: "LIN-71" }], { run: pending.data.runId });
  expect(stale).toMatchObject({ status: "refused", code: "collaboration.stale-binding" });
  if (messageMatch) expect(stale.message).toContain(messageMatch);
  expect(await rowOf(f, "I-000101")).toMatchObject({ itemState: "pending", externalId: null });
  return f;
}

describe("pending", () => {
  test("hands back the payloads, the marker and the run lease, and sends nothing", async () => {
    const f = await fixture("pending-shape");
    const result = await run("pending", {}, f.context);
    expect(result.status).toBe("ok");
    const data = result.data;
    expect(data.binding).toEqual({ provider: "linear", workspace: "acme", team: "ENG", remoteProject: "Remote" });
    expect(data.identity).toEqual({ repo: f.repo, author: AUTHOR });
    expect(typeof data.runId).toBe("string");
    expect(data.skipped).toEqual([]);
    expect(data.unresolved).toEqual([]);
    expect(data.items.map((entry: { localId: string }) => entry.localId)).toEqual(LOCAL_IDS);
    const first = data.items[0];
    expect(first).toMatchObject({ localId: "I-000101", operation: "create", externalId: null, marker: markerOf(f.repo, "I-000101"), payload: { title: "Issue I-000101", priority: 2, state: "Todo", labels: ["bug"] } });
    expect(typeof first.requestHash).toBe("string");
    expect(first.payload.description.endsWith(`\n\n${first.marker}`)).toBe(true);
    expect(await rowOf(f, "I-000101")).toMatchObject({ itemState: "pending", externalId: null });
  });

  test("a second run is refused by name while the first still holds the lease", async () => {
    const f = await fixture("pending-run-held");
    await run("pending", {}, f.context);
    const refusedRun = await run("pending", {}, f.context);
    expect(refusedRun).toMatchObject({ status: "refused", code: "sync.run-held" });
    expect(refusedRun.details?.recovery).toContain("--take-run");
  });

  test.each([
    ["pending-disabled", { enabled: false }, "linear.provider-disabled", "enabled"],
    ["pending-unbound", { bind: false }, "linear.binding-absent", "store collaboration bind"],
    ["pending-anonymous", { email: "" }, "linear.author-unresolved", "git config user.email"],
  ] as const)("refuses %s with %s", async (name, opts, code, fragment) => {
    const f = await fixture(name, opts);
    const result = await run("pending", {}, f.context);
    expect(result.code).toBe(code);
    expect(result.message).toContain(fragment);
  });

  test("nothing in the sync path opens a socket", () => {
    const files = [
      join(import.meta.dir, "../src/families/issue-sync.ts"),
      ...readdirSync(join(import.meta.dir, "../../engine/src/domains/issue/issue-sync"))
        .filter((name) => name.endsWith(".ts") && !name.endsWith(".test.ts"))
        .map((name) => join(import.meta.dir, "../../engine/src/domains/issue/issue-sync", name)),
    ];
    for (const file of files) {
      const source = readFileSync(file, "utf8");
      for (const forbidden of ["node:http", "node:https", "node:net", "mcp.linear.app", "fetch("]) {
        expect([file, forbidden, source.includes(forbidden)]).toEqual([file, forbidden, false]);
      }
    }
  });
});

describe("apply", () => {
  test("records all three outcomes and ends the run", async () => {
    const f = await fixture("apply-outcomes");
    const pending = await run("pending", {}, f.context);
    const result = await applyFile(f, "results.json", [
      { localId: "I-000101", outcome: "confirmed", externalId: "LIN-11", remoteUpdatedAt: "2026-11-19T12:00:00.000Z" },
      { localId: "I-000102", outcome: "refused", cause: "label risk does not exist in team ENG" },
      { localId: "I-000103", outcome: "ambiguous", cause: "tool call timed out after send" },
    ], { run: pending.data.runId });
    expect(result.status).toBe("ok");
    expect(result.data.runId).toBe(pending.data.runId);
    expect(result.data.counts).toEqual({ applied: 1, unconfirmed: 1, refused: 1 });
    expect(result.data.items).toEqual([
      { localId: "I-000101", outcome: "confirmed", externalId: "LIN-11", remoteUpdatedAt: "2026-11-19T12:00:00.000Z" },
      { localId: "I-000102", outcome: "refused", externalId: null, cause: expect.stringContaining("[linear.write-refused] label risk does not exist in team ENG") },
      { localId: "I-000103", outcome: "ambiguous", externalId: null, cause: expect.stringContaining("tool call timed out") },
    ]);
    expect(result.data.items[1].cause).toContain("mstar issue-sync pending");
    expect(result.data.items[2].cause).toContain("mstar issue-sync ingest");
    expect(await rowOf(f, "I-000101")).toMatchObject({ itemState: "applied", externalId: "LIN-11" });
    expect(await rowOf(f, "I-000102")).toMatchObject({ itemState: "failed", externalId: null });
    expect(await rowOf(f, "I-000103")).toMatchObject({ itemState: "pending", externalId: null });
    expect(await f.read((db) => readRun(db, { direction: PUSH_DIRECTION }))).toBeNull();
    expect((await run("pending", {}, f.context)).status).toBe("ok");
  });

  test("echoes caller-supplied url and remoteUpdatedAt only on confirmed items", async () => {
    const f = await fixture("apply-echo-metadata");
    const pending = await run("pending", {}, f.context);
    const result = await applyFile(f, "echo-results.json", [
      { localId: "I-000101", outcome: "confirmed", externalId: "LIN-42", url: "https://linear.app/acme/issue/LIN-42", remoteUpdatedAt: "2026-12-22T09:00:00.000Z" },
      { localId: "I-000102", outcome: "refused", url: "https://linear.app/acme/issue/LIN-99", remoteUpdatedAt: "2026-12-22T09:01:00.000Z", cause: "permission denied" },
      { localId: "I-000103", outcome: "ambiguous", url: "https://linear.app/acme/issue/LIN-100", remoteUpdatedAt: "2026-12-22T09:02:00.000Z", cause: "timeout" },
    ], { run: pending.data.runId });
    expect(result.status).toBe("ok");
    expect(result.data.items[0]).toEqual({ localId: "I-000101", outcome: "confirmed", externalId: "LIN-42", url: "https://linear.app/acme/issue/LIN-42", remoteUpdatedAt: "2026-12-22T09:00:00.000Z" });
    for (const idx of [1, 2]) {
      expect(result.data.items[idx]).not.toHaveProperty("url");
      expect(result.data.items[idx]).not.toHaveProperty("remoteUpdatedAt");
    }
  });

  test("an unknown local id and a missing field are per-item refusals, not a failed run", async () => {
    const f = await fixture("apply-per-item");
    const pending = await run("pending", {}, f.context);
    const result = await applyFile(f, "bad-results.json", [
      { localId: "I-999999", outcome: "confirmed", externalId: "LIN-9" },
      { localId: "I-000101", outcome: "confirmed" },
    ], { run: pending.data.runId });
    expect(result.status).toBe("ok");
    expect(result.data.counts).toEqual({ applied: 0, unconfirmed: 0, refused: 2 });
    expect(result.data.items[0].cause).toContain("externalId");
    expect(result.data.items[1].cause).toContain("no push ledger row");
    expect(await rowOf(f, "I-000101")).toMatchObject({ itemState: "pending", externalId: null });
  });

  test("results that name no run are refused as unattributed, with the reconciliation recovery", async () => {
    const f = await fixture("apply-unattributed");
    const result = await applyFile(f, "orphan.json", [{ localId: "I-000101", outcome: "confirmed", externalId: "LIN-81" }]);
    expect(result).toMatchObject({ status: "refused", code: "sync.run-held" });
    for (const token of ["unattributed", "--run <runId>", "issue-sync ingest", "--adopt"]) expect(result.message).toContain(token);
    expect(await rowOf(f, "I-000101")).toBeNull();
    expect(await f.read((db) => readRun(db, { direction: PUSH_DIRECTION }))).toBeNull();
  });

  test("--take-run refuses to record results and ends a dead holder's run on an empty array", async () => {
    const f = await fixture("apply-take-run");
    const pending = await run("pending", {}, f.context);
    const rejected = await applyFile(f, "takeover.json", [{ localId: "I-000101", outcome: "confirmed", externalId: "LIN-82" }], { takeRun: true });
    expect(rejected).toMatchObject({ status: "refused", code: "sync.run-held" });
    expect(rejected.message).toContain("takeover records no results");
    expect(await rowOf(f, "I-000101")).toMatchObject({ itemState: "pending", externalId: null });
    expect((await f.read((db) => readRun(db, { direction: PUSH_DIRECTION })))?.runId).toBe(pending.data.runId);

    const takeover = await run("apply", { results: "-", takeRun: true }, f.withStdin("[]"));
    expect(takeover.status).toBe("ok");
    expect(takeover.data.counts).toEqual({ applied: 0, unconfirmed: 0, refused: 0 });
    expect(await f.read((db) => readRun(db, { direction: PUSH_DIRECTION }))).toBeNull();
    expect((await run("pending", {}, f.context)).status).toBe("ok");
  });

  test("a stale apply cannot continue a run a later pending opened", async () => {
    const { f, laterRunId } = await openResidueAndLaterRun("apply-stale-run");
    const stale = await applyFile(f, "stale.json", [{ localId: "I-000101", outcome: "confirmed", externalId: "LIN-9" }], { run: laterRunId });
    expect(stale).toMatchObject({ status: "refused", code: "sync.run-held" });
    expect(stale.message).toContain("earlier run");
    for (const token of ["--adopt", "mstar issue-sync ingest", "not the repair here"]) expect(String(stale.details?.recovery)).toContain(token);
    expect((await rowOf(f, "I-000101"))!.externalId).toBeNull();
    expect((await f.read((db) => readRun(db, { direction: PUSH_DIRECTION })))?.runId).toBe(laterRunId);
  });

  test.each([
    { name: "apply-stale-run-adopted", adopt: ["I-000101=LIN-9"], ok: true },
    { name: "apply-stale-run-url-adopt", adopt: ["I-000101=https://linear.app/acme/issue/LIN-9/url-form"], ok: true },
    { name: "apply-stale-run-uncovered", adopt: ["I-000101=LIN-10"], ok: false },
  ])("stale result adoption ($name)", async ({ name, adopt, ok }) => {
    const { f, laterRunId } = await openResidueAndLaterRun(name);
    const result = await applyFile(f, `${name}.json`, [{ localId: "I-000101", outcome: "confirmed", externalId: "LIN-9", remoteUpdatedAt: "2026-11-19T12:00:00.000Z" }], { adopt, run: laterRunId });
    if (ok) {
      expect(result.status).toBe("ok");
      expect(result.data.adopted).toEqual([{ localId: "I-000101", externalId: "LIN-9" }]);
      expect(await rowOf(f, "I-000101")).toMatchObject({ itemState: "applied", externalId: "LIN-9" });
      if (name === "apply-stale-run-adopted") {
        expect(result.data).toMatchObject({ counts: { applied: 1, unconfirmed: 0, refused: 0 }, lease: "released", runId: laterRunId });
        expect(await f.read((db) => readRun(db, { direction: PUSH_DIRECTION }))).toBeNull();
      }
    } else {
      expect(result).toMatchObject({ status: "refused", code: "sync.run-held" });
      expect((await rowOf(f, "I-000101"))!.externalId).toBeNull();
    }
  });

  test("--release clears an unconfirmed create, and an associated item is not releasable", async () => {
    const f = await fixture("apply-release");
    const pendingRelease = await run("pending", {}, f.context);
    await applyFile(f, "residue.json", [
      { localId: "I-000103", outcome: "ambiguous", cause: "connection closed mid-call" },
      { localId: "I-000101", outcome: "confirmed", externalId: "LIN-11" },
    ], { run: pendingRelease.data.runId });
    const released = await run("apply", { results: "-", release: ["I-000103"] }, f.withStdin("[]"));
    expect(released.status).toBe("ok");
    expect(released.data.released).toEqual(["I-000103"]);
    expect((await rowOf(f, "I-000103"))!.itemState).toBe("failed");
    const refusedRelease = await run("apply", { results: "-", release: ["I-000101"] }, f.withStdin("[]"));
    expect(refusedRelease.code).toBe("sync.illegal-transition");
    expect(refusedRelease.message).toContain("names no unresolved create");
  });

  test("--adopt records an identity without any Linear call", async () => {
    const f = await fixture("apply-adopt");
    await run("pending", {}, f.context);
    const adopted = await run("apply", { results: "-", adopt: ["I-000102=https://linear.app/acme/issue/LIN-77/some-slug"] }, f.withStdin("[]"));
    expect(adopted.status).toBe("ok");
    expect(adopted.data.adopted).toEqual([{ localId: "I-000102", externalId: "LIN-77" }]);
    expect((await rowOf(f, "I-000102"))!.externalId).toBe("LIN-77");
  });

  test("a malformed payload is a usage refusal that names the flag", async () => {
    const f = await fixture("apply-usage");
    const notJson = join(f.repoRoot, "broken.json");
    writeFileSync(notJson, "nope");
    expect((await run("apply", { results: notJson }, f.context))).toMatchObject({ status: "usage", message: expect.stringContaining("--results") });
    expect((await applyFile(f, "not-array.json", {}))).toMatchObject({ status: "usage", message: expect.stringContaining("JSON array") });
  });
});

describe("mirror stale run", () => {
  test("--run continues the exact run `pending` returned and refuses earlier/foreign/absent runs", async () => {
    const f = await fixture("run-correlated");
    const pending = await run("pending", {}, f.context);
    const stale = await applyFile(f, "stale.json", [{ localId: "I-000101", outcome: "confirmed", externalId: "LIN-52" }], { run: "run-from-an-earlier-attempt" });
    expect(stale).toMatchObject({ status: "refused", code: "sync.run-held" });
    expect(stale.message).toContain(pending.data.runId);
    expect(await rowOf(f, "I-000101")).toMatchObject({ itemState: "pending", externalId: null });
    expect((await f.read((db) => readRun(db, { direction: PUSH_DIRECTION })))?.runId).toBe(pending.data.runId);

    const accepted = await applyFile(f, "correlated.json", [{ localId: "I-000101", outcome: "confirmed", externalId: "LIN-51" }], { run: pending.data.runId });
    expect(accepted.status).toBe("ok");
    expect(accepted.data).toMatchObject({ runId: pending.data.runId, counts: { applied: 1 } });
    expect(await rowOf(f, "I-000101")).toMatchObject({ itemState: "applied", externalId: "LIN-51" });
    expect(await f.read((db) => readRun(db, { direction: PUSH_DIRECTION }))).toBeNull();

    const absent = await applyFile(f, "nobody.json", [{ localId: "I-000101", outcome: "confirmed", externalId: "LIN-91" }], { run: "nobody" });
    expect(absent).toMatchObject({ status: "refused", code: "sync.run-held", message: expect.stringContaining("continues nothing") });
  });

  test.each([
    {
      name: "run-rebind",
      file: "rebound.json",
      msg: "different destination or collaboration generation",
      mutate: (f: Fixture) => withCollaborationWrite({ harnessDir: f.harnessDir }, ({ db }) => db.prepare("update repository_binding set team = ?, revision = revision + 1, updated_at = ? where id = 1").run("ENG-OPS", new Date().toISOString())),
      recoverRebind: true,
    },
    {
      name: "run-author-change",
      file: "author.json",
      msg: "different destination or collaboration generation",
      mutate: (f: Fixture) => git(f.repoRoot, ["config", "user.email", "someone-else@example.com"]),
      recoverRebind: false,
    },
    {
      name: "run-changed-connection",
      file: "changed.json",
      msg: undefined,
      mutate: (f: Fixture) => writeFileSync(join(f.repoRoot, ".mstarc"), "[linear]\nenabled=true\nmode=mirror\nworkspace=other\nteam=ENG\n[collaboration]\nmode=mirror\n"),
      recoverRebind: false,
    },
    {
      name: "run-epoch",
      file: "restored.json",
      msg: undefined,
      mutate: async (f: Fixture) => {
        const live = await readCollaborationAuthority({ harnessDir: f.harnessDir });
        await withCollaborationWrite({ harnessDir: f.harnessDir }, ({ db }) => db.prepare("update collaboration_meta set authority_epoch = authority_epoch + 1 where id = 1").run());
        writeCollaborationBinding({ harnessDir: f.harnessDir }, { repoKey: live.repoKey, mode: live.mode, storeId: live.storeId, epoch: live.epoch + 1, binding: "active" });
      },
      recoverRebind: false,
    },
  ])("stale binding refuses after $name", async ({ name, file, msg, mutate, recoverRebind }) => {
    const f = await expectStaleBindingRefused(name, file, mutate, msg);
    if (recoverRebind) {
      expect((await run("apply", { results: "-", takeRun: true }, f.withStdin("[]"))).status).toBe("ok");
      const replanned = await run("pending", {}, f.context);
      expect(replanned.status).toBe("ok");
      const unadopted = await applyFile(f, "rebound-2.json", [{ localId: "I-000101", outcome: "confirmed", externalId: "LIN-71" }], { run: replanned.data.runId });
      expect(unadopted).toMatchObject({ status: "refused", code: "sync.run-held", message: expect.stringContaining("earlier run") });
      const applied = await applyFile(f, "rebound-3.json", [{ localId: "I-000101", outcome: "confirmed", externalId: "LIN-71" }], { adopt: ["I-000101=LIN-71"], run: replanned.data.runId });
      expect(applied.status).toBe("ok");
      expect(applied.data.counts.applied).toBe(1);
    }
  });

  test("an update result from an earlier run is refused instead of proving the current payload", async () => {
    const f = await fixture("run-old-update");
    const first = await run("pending", {}, f.context);
    const confirmed = await applyFile(f, "first.json", [{ localId: "I-000101", outcome: "confirmed", externalId: "LIN-61", remoteUpdatedAt: "2026-11-19T12:00:00.000Z" }], { run: first.data.runId });
    expect(confirmed.data.counts.applied).toBe(1);
    const provenHash = (await rowOf(f, "I-000101"))!.lastRequestHash;
    await withCollaborationWrite({ harnessDir: f.harnessDir }, ({ db }) => db.prepare("update issues set title = ?, updated_at = ? where id = ?").run("Issue I-000101 (edited)", new Date().toISOString(), "I-000101"));
    const second = await run("pending", {}, f.context);
    expect(second.data.items).toEqual([expect.objectContaining({ localId: "I-000101", operation: "update", externalId: "LIN-61" })]);
    const stale = await applyFile(f, "stale-update.json", [{ localId: "I-000101", outcome: "confirmed", externalId: "LIN-61", remoteUpdatedAt: "2026-11-19T12:00:00.000Z" }], { run: first.data.runId });
    expect(stale).toMatchObject({ status: "refused", code: "sync.run-held" });
    expect((await rowOf(f, "I-000101"))!.lastRequestHash).toBe(provenHash);
    expect((await f.read((db) => readRun(db, { direction: PUSH_DIRECTION })))?.runId).toBe(second.data.runId);
  });

  test("one pending command advances the collaboration revision once for its whole batch", async () => {
    const f = await fixture("run-batch-revision");
    const revision = () => f.read((db) => (db.prepare("select revision from collaboration_meta where id = 1").get() as { revision: number }).revision);
    expect(await revision()).toBe(0);
    expect((await run("pending", {}, f.context)).data.items).toHaveLength(3);
    expect(await revision()).toBe(1);
  });

  test("--run and --take-run are contradictory flags", async () => {
    const f = await fixture("run-contradiction");
    await run("pending", {}, f.context);
    expect(await applyFile(f, "none.json", [], { run: "x", takeRun: true })).toMatchObject({ status: "usage", message: expect.stringContaining("--take-run") });
  });

  test("empty and all-skipped cycles complete their own runs cleanly", async () => {
    const empty = await fixture("run-empty-project", { localIds: [] });
    const p1 = await run("pending", {}, empty.context);
    expect(p1.data.items).toEqual([]);
    const c1 = await applyFile(empty, "no-work.json", [], { run: p1.data.runId });
    expect(c1.data).toMatchObject({ counts: { applied: 0, unconfirmed: 0, refused: 0 }, lease: "released" });
    expect(await empty.read((db) => readRun(db, { direction: PUSH_DIRECTION }))).toBeNull();
    expect((await run("pending", {}, empty.context)).status).toBe("ok");

    const skipped = await fixture("run-all-skipped", { localIds: ["I-000101"] });
    const first = await run("pending", {}, skipped.context);
    await applyFile(skipped, "settled.json", [{ localId: "I-000101", outcome: "confirmed", externalId: "LIN-98" }], { run: first.data.runId });
    const second = await run("pending", {}, skipped.context);
    expect(second.data.items).toEqual([]);
    expect(second.data.skipped).toHaveLength(1);
    expect((await applyFile(skipped, "skipped.json", [], { run: second.data.runId })).data.lease).toBe("released");
    expect(await skipped.read((db) => readRun(db, { direction: PUSH_DIRECTION }))).toBeNull();
  });

  test("empty, invalid-only, and operator-only batches leave a borrowed live run intact", async () => {
    const f = await fixture("run-borrowed-live");
    const pending = await run("pending", {}, f.context);
    expect(await run("apply", { results: "-" }, f.withStdin("[]"))).toMatchObject({ status: "usage", message: expect.stringContaining("nothing to record") });
    expect(await applyFile(f, "invalid.json", [{ localId: "I-999999", outcome: "confirmed", externalId: "LIN-95" }])).toMatchObject({ status: "refused", code: "sync.run-held" });
    expect((await run("apply", { results: "-", adopt: ["I-000102=LIN-77"] }, f.withStdin("[]"))).data.lease).toBe("left-to-the-holder");
    expect((await f.read((db) => readRun(db, { direction: PUSH_DIRECTION })))?.runId).toBe(pending.data.runId);
  });

  test("the mirror runs on a checkout with no execution store and refuses local-mode repositories", async () => {
    const f = await fixture("run-no-execution-store");
    expect(existsSync(join(f.harnessDir, "store.db"))).toBe(false);
    const pending = await run("pending", {}, f.context);
    expect((await applyFile(f, "no-exec.json", [{ localId: "I-000101", outcome: "confirmed", externalId: "LIN-96" }], { run: pending.data.runId })).data.counts.applied).toBe(1);
    expect(existsSync(join(f.harnessDir, "store.db"))).toBe(false);

    const local = await fixture("run-local-mode", { collaborationMode: "local" });
    expect(await run("pending", {}, local.context)).toMatchObject({ status: "refused", code: "collaboration.mode-unavailable", message: expect.stringContaining("local") });
    expect(await rowOf(local, "I-000101")).toBeNull();
  });
});

describe("ingest", () => {
  test("one record per bucket, and no local issue is written", async () => {
    const f = await fixture("ingest-buckets");
    const planned = await run("pending", {}, f.context);
    await applyFile(f, "confirmed.json", [{ localId: "I-000102", outcome: "confirmed", externalId: "LIN-32" }], { run: planned.data.runId });
    const before = await f.read((db) => db.prepare("select id, title, updated_at from issues order by id").all());
    const records = [
      record(f, "LIN-31", "I-000101"),
      record(f, "LIN-32", "I-000102", { title: "edited in Linear" }),
      record(f, "LIN-33", "I-000103", { description: `body\n\n${markerOf(f.repo, "I-000103", { author: "Bo <bo@example.test>" })}` }),
      record(f, "LIN-34", "I-999999", { description: `body\n\n${markerOf(f.repo, "I-999999")}` }),
      record(f, "LIN-35", "I-000101", { description: "## Impact\n\nno marker at all" }),
      record(f, "LIN-36", "I-000101", { description: "body\n\n<!-- mstar-sync: acme/ENG/store-alpha/I-000101 -->" }),
    ];
    const result = await run("ingest", { records: "-" }, f.withStdin(JSON.stringify(records)));
    expect(result.status).toBe("ok");
    expect(result.data).toMatchObject({
      counts: { associated: 1, drift: 1, foreign: 1, orphan: 1, unmanaged: 2 },
      identity: { repo: f.repo, author: AUTHOR },
      associated: [{ localId: "I-000101", externalId: "LIN-31", url: "https://linear.app/acme/issue/LIN-31" }],
    });
    expect(result.data.drift[0]).toMatchObject({ localId: "I-000102", externalId: "LIN-32" });
    expect(result.data.foreign[0].cause).toContain("Bo <bo@example.test>");
    expect(result.data.orphan[0].localId).toBe("I-999999");
    expect(result.data.unmanaged.map((entry: { externalId: string }) => entry.externalId)).toEqual(["LIN-35", "LIN-36"]);
    expect((await rowOf(f, "I-000101"))!.externalId).toBe("LIN-31");
    expect(await f.read((db) => db.prepare("select id, title, updated_at from issues order by id").all())).toEqual(before);
  });

  test("remote content equal to the confirmed payload is associated, and an edit drifts", async () => {
    const f = await fixture("ingest-converged");
    const planned = await run("pending", {}, f.context);
    await applyFile(f, "confirmed.json", [{ localId: "I-000101", outcome: "confirmed", externalId: "LIN-41" }], { run: planned.data.runId });
    const converged = record(f, "LIN-41", "I-000101");
    expect((await run("ingest", { records: bodyFile(f, "converged.json", [converged]) }, f.context)).data.counts).toEqual({ associated: 1, drift: 0, foreign: 0, orphan: 0, unmanaged: 0 });
    const edited = await run("ingest", { records: bodyFile(f, "edited.json", [{ ...converged, title: "edited in Linear" }]) }, f.context);
    expect(edited.data.counts).toEqual({ associated: 0, drift: 1, foreign: 0, orphan: 0, unmanaged: 0 });
    expect(edited.data.drift[0].cause).toContain("differs from the payload mstar last pushed");
  });

  test.each([
    ["no-updated.json", [{ externalId: "LIN-1", description: "x" }], ["--records[0]", "updatedAt"]],
    ["no-external.json", [{ updatedAt: 1 }], ["externalId"]],
  ] as const)("malformed listing (%s) is a usage refusal naming the entry", async (file, body, tokens) => {
    const f = await fixture(`ingest-usage-${file}`);
    const refused = await run("ingest", { records: bodyFile(f, file, body) }, f.context);
    expect(refused.status).toBe("usage");
    for (const token of tokens) expect(refused.message).toContain(token);
  });
});

describe("issue-sync family navigation", () => {
  test("every outcome has an explicit wrapped classification", () => {
    const ids = getCommandDefinitions().filter((d) => d.cli.path[0] === "issue-sync").map((d) => d.id);
    assertFamilyInventory(ids);
    for (const id of ids) assertWrapperOutcome(id);
  });

  test("every issue-sync verb omits and rejects the retired project selector", () => {
    for (const verb of ["pending", "apply", "ingest"]) {
      const def = getCommandDefinitions().find((entry) => entry.id === `issue-sync.${verb}`);
      if (def === undefined) throw new Error(`missing issue-sync.${verb}`);
      expect(def.cli.options.map((o) => o.key)).not.toContain("project");
      expect(def.input.safeParse({ project: "proj-a" }).success).toBe(false);
    }
  });

  test("issue-sync.pending carries readable navigation in a refusal", async () => {
    const f = await fixture("navigation-pending");
    const result = await executeCommand("issue-sync.pending", {}, f.context);
    expect(["ok", "refused"]).toContain(result.status);
    assertClassifiedEnvelope(result);
  });
});
