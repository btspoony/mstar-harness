import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, spyOn, test } from "bun:test";
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import * as nodeOs from "node:os";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { execFileSync } from "node:child_process";
import { randomUUID } from "node:crypto";
import { listIssues } from "@mstar-harness/engine/application/issue";
import { captureIssue } from "@mstar-harness/engine/application/issue";
import { COLLABORATION_MIGRATIONS, computeIdentityKey, initializeCollaborationStore, initializeStore, MIGRATIONS, migrationChecksum, mintIssueRef, openStore, readCollaborationBinding, resolveCollaborationLocation, SCHEMA_VERSION_TABLE_SQL, writeCollaborationBinding } from "@mstar-harness/engine/kernel";
import { bindRemoteAuthority, ingestRemoteObservation } from "@mstar-harness/engine/collaboration";
import { completeSnapshot, createRemoteScope, positiveCheck, submission, REMOTE_IDS } from "../../engine/src/remote-scope.fixture.js";
import { getCommandDefinitions, getStoreCommandDefinitions } from "../src/index.js";
import type { CommandDefinition, CommandEnvelope, InvocationContext } from "../src/types.js";
import { assertClassifiedEnvelope, assertFamilyInventory, assertWrapperOutcome } from "./navigation-family.test-support.js";

const roots: string[] = [];
const HOME = mkdtempSync(join(tmpdir(), "mstar-command-home-"));
let homeSpy: { mockRestore(): void } | undefined;
beforeAll(() => {
  homeSpy = spyOn(nodeOs, "homedir").mockImplementation(() => HOME);
});
afterAll(() => {
  homeSpy?.mockRestore();
  rmSync(HOME, { recursive: true, force: true });
});
// The default invocation control root: allocated per test and registered in the
// same `roots` array, so teardown only ever removes a directory this run made.
// It is a real directory because `invocation.controlRoot` names the Git-derived
// main worktree, which exists (I-000700).
let controlRoot = "";
beforeEach(() => {
  controlRoot = mkdtempSync(join(tmpdir(), "mstar-command-control-root-"));
  roots.push(controlRoot);
});

afterEach(() => {
  for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true });
});

let fixtureSequence = 0;

function fixture(label: string): string {
  const root = mkdtempSync(join(tmpdir(), `mstar-${label}-`));
  roots.push(root);
  execFileSync("git", ["init", "-q"], { cwd: root, stdio: ["ignore", "pipe", "pipe"] });
  writeFileSync(join(root, ".mstarc"), `[collaboration]\nmode=local\nrepo_id=fixture-${fixtureSequence++}\n`);
  return root;
}

function invocation(cwd: string, control = controlRoot): InvocationContext {
  return {
    cwd,
    controlRoot: control,
    versions: { engine: null, cli: null, plugin: null, host: null, platform: null },
    signal: new AbortController().signal,
    effects: {
      async readInput() { return ""; },
      async spawn() { return { exitCode: 1, signal: null, stdout: "", stderr: "" }; },
      async startDashboard() { throw new Error("not available in this command family"); },
      async startView() { throw new Error("not available in this command family"); },
      async openBrowser() { throw new Error("not available in this command family"); },
    },
  };
}

async function invoke(definition: CommandDefinition, input: Record<string, unknown>, cwd: string, control?: string): Promise<CommandEnvelope> {
  const parsed = definition.input.parse(input);
  return definition.execute(parsed, invocation(cwd, control));
}

function definition(id: string): CommandDefinition {
  const found = getCommandDefinitions().find((entry) => entry.id === id);
  if (found === undefined) throw new Error(`missing command definition: ${id}`);
  return found;
}

function dataOf(result: CommandEnvelope): Record<string, unknown> {
  if (result.status !== "ok" || result.data === null || typeof result.data !== "object" || Array.isArray(result.data)) {
    throw new Error(`expected successful object result, got ${JSON.stringify(result)}`);
  }
  return result.data as Record<string, unknown>;
}

const LINEAR_BLOCK = "[linear]\nenabled=true\nmode=mirror\nworkspace=acme\nteam=eng";

async function linearFixture(label: string, linearBlock: string | null = LINEAR_BLOCK): Promise<{ root: string; harness: string }> {
  const root = fixture(label);
  const collaboration = readFileSync(join(root, ".mstarc"), "utf8");
  writeFileSync(join(root, ".mstarc"), linearBlock === null ? collaboration : `${linearBlock}\n${collaboration}`);
  const harness = join(root, ".mstar");
  mkdirSync(harness, { recursive: true });
  const initialized = await invoke(definition("store.init"), { harness }, root);
  if (initialized.status !== "ok") throw new Error(JSON.stringify(initialized));
  return { root, harness };
}

async function storeSnapshot(harnessDir: string): Promise<{ revision: number; epoch: number }> {
  const store = await openStore({ harnessDir }, "read");
  try {
    return store.db.prepare("select revision, authority_epoch as epoch from store_meta where id = 1").get() as { revision: number; epoch: number };
  } finally {
    store.close();
  }
}

describe("store and execution command surface", () => {
  test("registers the store, collaboration and remote operator verbs", () => {
    expect(getStoreCommandDefinitions().map(({ id }) => id)).toEqual([
      "store.init", "store.upgrade", "store.backup",
      "store.composite-abandon",
      "store.collaboration.restore",
      "store.collaboration.adopt",
      "store.collaboration.bind", "store.collaboration.show",
      "store.collaboration.migrate-export", "store.collaboration.withdraw",
      "store.collaboration.remote.status", "store.collaboration.remote.bind", "store.collaboration.remote.observe",
      "store.collaboration.remote.adopt-issue",
      "store.collaboration.remote.migrate-admit", "store.collaboration.remote.migrate-dispatch",
      "store.collaboration.remote.migrate-receipt",
      "store.collaboration.remote.outbox-pending", "store.collaboration.remote.outbox-show",
      "store.collaboration.remote.outbox-dispatch", "store.collaboration.remote.outbox-receipt",
      "store.collaboration.remote.outbox-reconcile", "store.collaboration.remote.outbox-resolve",
      "store.collaboration.remote.outbox-abandon",
    ]);
  });

  test("a collaboration verb refuses an omitted or relative target before any store is touched", async () => {
    const root = fixture("collab-target");
    const missing = await invoke(definition("store.collaboration.show"), {}, root);
    expect(missing).toMatchObject({ status: "usage", code: "usage", exitCode: 2 });
    const relative = await invoke(definition("store.collaboration.show"), { harness: ".mstar" }, root);
    expect(relative).toMatchObject({ status: "usage", code: "usage", exitCode: 2 });
    const noBackup = await invoke(definition("store.collaboration.restore"), { harness: join(root, ".mstar"), operator: "ops" }, root);
    expect(noBackup).toMatchObject({ status: "usage", code: "usage", exitCode: 2 });
    expect(noBackup.status === "usage" ? noBackup.message : "").toContain("--backup");
  });

  test("store backup without collaboration authority publishes the terminal authority-absent recovery", async () => {
    const root = fixture("store-backup-no-authority");
    const harness = join(root, ".mstar");
    mkdirSync(harness, { recursive: true });
    const refused = await invoke(definition("store.backup"), { harness, out: join(root, "recovery.json") }, root);
    expect(refused).toMatchObject({ status: "refused", code: "collaboration.not-initialized" });
    if (refused.status !== "refused") throw new Error(`store.backup expected refused, got ${refused.status}`);
    const recovery = refused.details?.recovery;
    expect(typeof recovery).toBe("string");
    expect(recovery).toContain("No collaboration authority exists in this checkout");
    expect(recovery).toContain("mstar store collaboration restore --harness <abs> --backup <abs-manifest>");
    expect(recovery).not.toContain("run mstar store init");
    expect(refused.details?.recovery_authoritative).toBeUndefined();
    expect(refused.details?.navigation).toMatchObject({
      action: { kind: "terminal", reason: "collaboration-authority-absent" },
    });
    expect(refused.next).toBeUndefined();
  });

  test("initializes despite symlinked project residuals and backs up an explicitly named fixture store", async () => {
    const root = fixture("store-lifecycle");
    const harness = join(root, ".mstar");
    mkdirSync(harness, { recursive: true });
    const linkedProject = join(root, "linked-project");
    mkdirSync(linkedProject);
    writeFileSync(join(linkedProject, "residuals.json"), "{}\n");
    const projectsDir = join(harness, "projects");
    mkdirSync(projectsDir);
    symlinkSync(linkedProject, join(projectsDir, "linked"));
    const initialized = await invoke(definition("store.init"), { harness }, root);
    if (initialized.status !== "ok") throw new Error(JSON.stringify(initialized));
    assertClassifiedEnvelope(initialized);
    expect(dataOf(initialized).authorityState).toBe("active");
    expect(existsSync(join(harness, "store.db"))).toBe(true);

    const manifest = join(root, "recovery.json");
    const backup = await invoke(definition("store.backup"), { harness, out: manifest }, root);
    if (backup.status !== "ok") throw new Error(JSON.stringify(backup));
    const receipt = dataOf(backup) as {
      version: number;
      collaboration: { path: string; counts: Record<string, number> };
    };
    expect(receipt.version).toBe(1);
    expect(existsSync(manifest)).toBe(true);
    expect(existsSync(join(dirname(manifest), receipt.collaboration.path))).toBe(true);
    // Execution state is disposable: the receipt publishes the collaboration image only.
    // see docs/specs/architecture/store-authority.md
    expect(existsSync(`${manifest}.execution.db`)).toBe(false);
  });
  test("backs up the explicitly selected control-root store without changing its content", async () => {
    const root = fixture("store-admin-backup");
    const harness = join(root, ".mstar");
    mkdirSync(harness);
    const initialized = await invoke(definition("store.init"), { harness }, root);
    expect(initialized.status).toBe("ok");
    const finding = await captureIssue({ harnessDir: harness }, {
      title: "Canonical store finding",
      kind: "bug",
      severity: "medium",
      impact: "The canonical store backup must preserve this finding.",
      acceptance: "The recovery image contains the original issue.",
      sourceIdentity: "fixture/canonical-backup",
      rootCauseKey: "canonical-backup",
      acceptanceKey: "recoverable-content",
      occurrenceKey: "canonical-backup-first",
      sourceKind: "review",
      location: "fixture/canonical-backup",
      observedBehavior: "The explicitly selected canonical store is the administration target.",
      evidence: ["fixture finding"],
      discoveredAt: "2026-10-07T00:00:00Z",
    }, { operationId: "canonical-backup-issue", actor: "pm" });
    const before = await storeSnapshot(harness);
    const out = join(root, "recovery.json");
    const caller = fixture("store-admin-caller");
    const backup = await invoke(definition("store.backup"), { harness, out }, caller, harness);
    if (backup.status !== "ok") throw new Error(JSON.stringify(backup));
    expect(await storeSnapshot(harness)).toEqual(before);

    const receipt = dataOf(backup) as {
      manifestPath: string;
      collaboration: { path: string; counts: Record<string, number> };
    };
    expect(receipt.manifestPath).toBe(out);
    expect(receipt.collaboration.counts.issues).toBe(1);
    expect(finding.issueId).toMatch(/^I-\d+$/);
    expect(existsSync(join(dirname(out), receipt.collaboration.path))).toBe(true);
  });

  test("store init ignores retired project residuals and refuses catalog migration inputs", async () => {
    const residualRoot = fixture("store-init-project-residuals");
    const residualHarness = join(residualRoot, ".mstar");
    const residualFile = join(residualHarness, "projects", "alpha", "residuals.json");
    mkdirSync(dirname(residualFile), { recursive: true });
    writeFileSync(residualFile, "{}\n");
    const residualInit = await invoke(definition("store.init"), { harness: residualHarness }, residualRoot);
    expect(residualInit.status).toBe("ok");
    expect(existsSync(join(residualHarness, "store.db"))).toBe(true);
    expect(readFileSync(residualFile, "utf8")).toBe("{}\n");

    const root = fixture("store-init-iterations-index");
    const harness = join(root, ".mstar");
    const legacyFile = join(harness, "iterations", "README.md");
    mkdirSync(dirname(legacyFile), { recursive: true });
    writeFileSync(legacyFile, "# Iterations\n");
    const result = await invoke(definition("store.init"), { harness }, root);
    expect(result.status).toBe("refused");
    expect(result.code).toBe("store.already-exists");
    expect(existsSync(join(harness, "store.db"))).toBe(false);
  });

});

describe("store collaboration bind and show", () => {
  test("store collaboration bind records the repository Linear binding and refuses a rebind", async () => {
    const { root, harness } = await linearFixture("collab-bind");
    const bound = await invoke(
      definition("store.collaboration.bind"),
      { harness, provider: "linear", remoteProject: "Team Roadmap", operation: "op-1" },
      root,
    );
    expect(bound.status).toBe("ok");
    expect(dataOf(bound)).toMatchObject({ provider: "linear", remoteProject: "Team Roadmap", revision: 1, changed: true });

    const shown = await invoke(definition("store.collaboration.show"), { harness }, root);
    expect(shown.status).toBe("ok");
    expect(dataOf(shown)).toMatchObject({
      mode: "local",
      kind: "bound",
      binding: { provider: "linear", workspace: "acme", team: "eng", remoteProject: "Team Roadmap" },
    });

    const refused = await invoke(
      definition("store.collaboration.bind"),
      { harness, provider: "linear", remoteProject: "Other Roadmap", operation: "op-2" },
      root,
    );
    expect(refused.status).toBe("refused");
    expect(refused.code).toBe("linear.rebind-refused");
    expect(refused.status === "refused" ? String(refused.details?.recovery) : "").toContain("mstar store collaboration show");

    const stale = await invoke(
      definition("store.collaboration.bind"),
      { harness, provider: "linear", remoteProject: "Team Roadmap", operation: "op-3", expectStore: 999 },
      root,
    );
    expect(stale).toMatchObject({ status: "refused", code: "linear.revision-conflict" });
  });

  test("store collaboration show reports the named absence and bind requires an enabled repository block", async () => {
    const absent = await linearFixture("collab-show-absent");
    const shown = await invoke(definition("store.collaboration.show"), { harness: absent.harness }, absent.root);
    expect(shown.status).toBe("ok");
    expect(dataOf(shown)).toMatchObject({ mode: "local", kind: "absent", code: "linear.binding-absent" });
    expect(String(dataOf(shown).message)).toContain("mstar store collaboration bind");

    const disabled = await linearFixture("collab-bind-disabled", null);
    const refused = await invoke(
      definition("store.collaboration.bind"),
      { harness: disabled.harness, provider: "linear", remoteProject: "Team Roadmap", operation: "op-1" },
      disabled.root,
    );
    expect(refused).toMatchObject({ status: "refused", code: "linear.provider-disabled" });
    expect(refused.status === "refused" ? String(refused.details?.recovery) : "").toContain("mstar store collaboration bind");

    const bindOptions = definition("store.collaboration.bind").cli.options.map((option) => option.flags);
    expect(bindOptions).toEqual(expect.arrayContaining([
      "--harness <path>",
      "--provider <name>",
      "--remote-project <name-or-id>",
      "--operation <id>",
      "--expect-store <n>",
    ]));
    for (const id of [
      "store.collaboration.bind",
      "store.collaboration.show",
      "store.collaboration.migrate-export",
      "store.collaboration.remote.status",
      "store.collaboration.remote.adopt-issue",
      "store.collaboration.remote.migrate-admit",
    ]) {
      expect(definition(id).cli.options.map((option) => option.flags).join(" ")).not.toContain("--project");
    }
  });

  test("store collaboration show reports the remote singleton scope, generation and freshness", async () => {
    const root = mkdtempSync(join(tmpdir(), "mstar-collab-show-remote-"));
    roots.push(root);
    const scope = createRemoteScope(root, "show");
    const commit = scope.publish();
    const remoteContext = scope.context();
    await bindRemoteAuthority(remoteContext, scope.batch(commit));
    const check = positiveCheck();
    await ingestRemoteObservation(remoteContext, submission(commit, check, completeSnapshot(check), 0));
    const shown = await invoke(definition("store.collaboration.show"), { harness: scope.harness }, scope.repo);
    expect(shown.status).toBe("ok");
    expect(dataOf(shown)).toMatchObject({
      mode: "remote",
      selector: { commit, generation: 3, phase: "active" },
      project: {
        scope: { provider: "linear", workspaceId: REMOTE_IDS.workspaceId, teamId: REMOTE_IDS.teamId, projectId: REMOTE_IDS.providerProjectId },
        completeness: "complete",
        freshness: "fresh",
      },
    });
  });
});

const MIGRATION_AT = "2026-11-20T00:00:00.000Z";

describe("remote migrate-admit", () => {
  test("admits the published manifest text and a reformatted copy with recorded provenance", async () => {
    const root = mkdtempSync(join(tmpdir(), "mstar-migrate-admit-"));
    roots.push(root);
    const local = fixture("migrate-admit-export");
    const origin = "https://github.com/migrate-fixture/source.git";
    for (const args of [
      ["remote", "add", "origin", origin],
      ["config", `url.${local}.insteadOf`, origin],
    ] as const) {
      execFileSync("git", [...args], { cwd: local, stdio: "ignore" });
    }
    const harness = join(local, ".mstar");
    mkdirSync(harness, { recursive: true });
    const context = { harnessDir: harness, checkoutRoot: local };
    const location = resolveCollaborationLocation(context);
    const authority = await initializeCollaborationStore(location);
    const db = new DatabaseSync(location.dbPath);
    try {
      db.prepare("update collaboration_meta set authority_state = 'active', activated_at = ? where id = 1").run(
        MIGRATION_AT,
      );
      writeCollaborationBinding(context, { ...authority, binding: "active" });
      db.prepare(
        "insert into issues(id, title, kind, severity, disposition, impact, acceptance, owner, registered_at, " +
          "closed_at, closure_note, created_at, updated_at, revision, provider, identity_key, issue_ref, milestone_id) " +
          "values ('I-000001', 'Issue 1', 'bug', 'high', 'open', 'impact', 'acceptance', null, ?, null, null, ?, ?, 7, " +
          "'local', ?, ?, null)",
      ).run(MIGRATION_AT, MIGRATION_AT, MIGRATION_AT, computeIdentityKey("fixture-migrate", "migrate-admit", "accepted"), mintIssueRef());
    } finally {
      db.close();
    }

    const out = join(root, "manifest.json");
    const exported = await invoke(
      definition("store.collaboration.migrate-export"),
      { harness, migrationId: randomUUID(), out },
      local,
    );
    if (exported.status !== "ok") throw new Error(JSON.stringify(exported));
    expect(String(dataOf(exported).manifestDigest)).toMatch(/^[0-9a-f]{64}$/);

    const admit = async (name: string, input: string) => {
      const scope = createRemoteScope(root, name);
      const commit = scope.publish();
      const remoteContext = scope.context();
      await bindRemoteAuthority(remoteContext, scope.batch(commit));
      const check = positiveCheck();
      await ingestRemoteObservation(remoteContext, submission(commit, check, completeSnapshot(check), 0));
      const envelope = await invoke(
        definition("store.collaboration.remote.migrate-admit"),
        { harness: scope.harness, input, from: 0 },
        scope.repo,
      );
      const reader = new DatabaseSync(
        resolveCollaborationLocation({ harnessDir: scope.harness, checkoutRoot: scope.repo }).dbPath,
      );
      try {
        const rows = reader.prepare("select request_json from remote_outbox").all() as Array<Record<string, unknown>>;
        const digests = rows.map((row) => {
          const request = JSON.parse(String(row.request_json)) as {
            origin?: { request?: { manifestDigest?: unknown } };
          };
          return String(request.origin?.request?.manifestDigest);
        });
        return { envelope, digests };
      } finally {
        reader.close();
      }
    };

    const published = await admit("published", out);
    expect(published.envelope.status).toBe("ok");
    expect(dataOf(published.envelope)).toMatchObject({ kind: "admitted", total: 1 });
    expect(published.digests.length).toBeGreaterThan(0);
    for (const digest of published.digests) expect(digest).toMatch(/^[0-9a-f]{64}$/);

    const reformatted = join(root, "manifest-compact.json");
    writeFileSync(reformatted, JSON.stringify(JSON.parse(readFileSync(out, "utf8"))));
    const compact = await admit("reformatted", reformatted);
    expect(compact.envelope.status).toBe("ok");
    expect(dataOf(compact.envelope)).toMatchObject({ kind: "admitted", total: 1 });
    expect(compact.digests.length).toBeGreaterThan(0);
    for (const digest of compact.digests) expect(digest).toMatch(/^[0-9a-f]{64}$/);
  }, 60_000);

  test("a remote-family refusal injects refused_verb for the migrate verbs", async () => {
    // store.ts refused() is the injection point for the whole remote family; the outbox
    // family tests cover their own. A checkout with no collaboration authority reaches the
    // engine through the family and refuses with the verb it names.
    // see packages/commands/src/families/store.ts (refused)
    const root = fixture("migrate-refused-verb");
    const document = join(root, "refused-verb-doc.json");
    writeFileSync(document, JSON.stringify({
      manifestVersion: "migration-manifest.v1", migrationId: "11111111-1111-4111-8111-111111111111",
      items: [],
    }));
    const harness = join(root, ".mstar");
    mkdirSync(harness, { recursive: true });
    for (const [id, verb, extra] of [
      ["store.collaboration.remote.migrate-dispatch", "migrate-dispatch", { operation: "22222222-2222-4222-8222-222222222222" }],
      ["store.collaboration.remote.migrate-admit", "migrate-admit", {}],
    ] as const) {
      const refused = await invoke(definition(id), { harness, input: document, ...extra }, root);
      expect(refused.status).toBe("refused");
      expect((refused.details as { refused_verb?: unknown } | undefined)?.refused_verb).toBe(verb);
    }
  });

  test("refuses an input file that is not valid UTF-8", async () => {
    const root = fixture("migrate-admit-bytes");
    const input = join(root, "manifest-bytes.json");
    writeFileSync(input, Buffer.from([0x7b, 0x22, 0xff, 0x22, 0x7d]));
    const result = await invoke(
      definition("store.collaboration.remote.migrate-admit"),
      { harness: join(root, ".mstar"), input },
      root,
    );
    expect(result).toMatchObject({ status: "usage", code: "usage", exitCode: 2 });
    expect(result.status === "usage" ? result.message : "").toContain("UTF-8");
  });

  test("refuses an input file that begins with a UTF-8 byte-order mark", async () => {
    const root = fixture("migrate-admit-bom");
    const input = join(root, "manifest-bom.json");
    writeFileSync(input, Buffer.concat([Buffer.from([0xef, 0xbb, 0xbf]), Buffer.from('{"version":1}')]));
    const result = await invoke(
      definition("store.collaboration.remote.migrate-admit"),
      { harness: join(root, ".mstar"), input },
      root,
    );
    expect(result).toMatchObject({ status: "usage", code: "usage", exitCode: 2 });
    expect(result.status === "usage" ? result.message : "").toContain("byte-order mark");
  });
});

const LANE_CURRENT_VERSION = COLLABORATION_MIGRATIONS[COLLABORATION_MIGRATIONS.length - 1]!.version;
const LANE_LEDGER_VERSIONS = COLLABORATION_MIGRATIONS.map(({ version }) => version);

function identifyRepo(root: string): void {
  if (!existsSync(join(root, ".git"))) execFileSync("git", ["init", "-q", "-b", "main"], { cwd: root });
  writeFileSync(join(root, ".mstarc"), `[collaboration]\nmode=local\nrepo_id=fixture-${fixtureSequence++}\n`);
}

function publishSelectorFixture(options: {
  label: string;
  remoteUrl: string;
  authority: Record<string, unknown>;
  extraGitConfig?: Array<[string, string]>;
}): { root: string; bare: string; repo: string; harness: string } {
  const root = mkdtempSync(join(tmpdir(), `mstar-store-${options.label}-`));
  roots.push(root);
  const bare = join(root, "origin.git");
  execFileSync("git", ["init", "-q", "--bare", bare]);
  const publisher = join(root, "publisher");
  mkdirSync(publisher, { recursive: true });
  execFileSync("git", ["init", "-q"], { cwd: publisher });
  execFileSync("git", ["config", "user.name", "Selector Test"], { cwd: publisher });
  execFileSync("git", ["config", "user.email", "selector@example.test"], { cwd: publisher });
  writeFileSync(join(publisher, "authority.json"), `${JSON.stringify(options.authority, null, 2)}\n`);
  execFileSync("git", ["add", "authority.json"], { cwd: publisher });
  execFileSync("git", ["commit", "-q", "-m", "publish selector"], { cwd: publisher });
  execFileSync("git", ["push", "-q", "--force", bare, "HEAD:refs/heads/mstar-collaboration-authority"], { cwd: publisher });

  const repo = join(root, "checkout");
  mkdirSync(repo, { recursive: true });
  execFileSync("git", ["init", "-q"], { cwd: repo });
  execFileSync("git", ["config", "remote.origin.url", options.remoteUrl], { cwd: repo });
  execFileSync("git", ["config", `url.${bare}.insteadOf`, options.remoteUrl], { cwd: repo });
  for (const [key, value] of options.extraGitConfig ?? []) {
    execFileSync("git", ["config", key, value], { cwd: repo });
  }
  writeFileSync(join(repo, ".mstarc"), "[collaboration]\nmode=local\n");
  const harness = join(repo, ".mstar");
  mkdirSync(harness, { recursive: true });
  return { root, bare, repo, harness };
}

function writeV1Lane(root: string): string {
  const context = { harnessDir: join(root, ".mstar"), checkoutRoot: root };
  const location = resolveCollaborationLocation(context);
  mkdirSync(dirname(location.dbPath), { recursive: true, mode: 0o700 });
  const db = new DatabaseSync(location.dbPath);
  try {
    db.exec(SCHEMA_VERSION_TABLE_SQL);
    const v1 = COLLABORATION_MIGRATIONS[0]!;
    db.exec(v1.sql);
    db.prepare("insert into schema_version(version, name, checksum, applied_at) values (?, ?, ?, ?)").run(
      v1.version,
      v1.name,
      migrationChecksum(v1),
      "2026-11-21T00:00:00.000Z",
    );
    db.prepare(
      "insert into collaboration_meta(id, repository_key, mode, store_id, authority_state, authority_epoch, revision, " +
        "catalog_revision, created_at, activated_at) values (1, ?, 'local', 'v1-store', 'active', 1, 1, 0, ?, ?)",
    ).run(location.repoKey, "2026-11-21T00:00:00.000Z", "2026-11-21T00:00:00.000Z");
    db.prepare(
      "insert into issues(id, project_id, title, kind, severity, disposition, impact, acceptance, created_at, updated_at, " +
        "identity_key) values ('I-000001', 'proj-issues', 'Retained v1 finding', 'bug', 'high', 'open', 'i', 'a', ?, ?, 'v1-key')",
    ).run("2026-11-21T00:00:00.000Z", "2026-11-21T00:00:00.000Z");
    db.prepare(
      "insert into occurrences(issue_id, occurrence_key, source_kind, source_identity, root_cause_key, acceptance_key, location, " +
        "observed_behavior, evidence_json, recorded_at) values ('I-000001', 'occ-v1', 'legacy', 'src-v1', 'root-v1', 'accept-v1', " +
        "'loc', 'obs', '[]', ?)",
    ).run("2026-11-21T00:00:00.000Z");
  } finally {
    db.close();
  }
  chmodSync(location.dbPath, 0o600);
  writeCollaborationBinding(context, { repoKey: location.repoKey, mode: "local", storeId: "v1-store", epoch: 1 });
  return location.dbPath;
}

function addCombinedSourceTables(db: { exec(sql: string): void }): void {
  db.exec(`
create table issues(
  id text primary key,
  project_id text not null,
  title text not null,
  kind text not null,
  severity text not null,
  disposition text not null default 'open',
  impact text not null,
  acceptance text not null,
  created_at text not null,
  updated_at text not null,
  revision integer not null default 1,
  provider text not null default 'local',
  external_id text,
  url text,
  identity_key text not null unique,
  milestone_id text
);
create table sync_runs(
  binding_id text not null,
  direction text not null,
  run_id text not null,
  holder_pid integer not null,
  holder_host text not null,
  started_at text not null,
  reason text not null,
  primary key (binding_id, direction)
);
`);
}

function v1LaneState(dbPath: string): { versions: number[]; issueRef: boolean; issues: number } {
  const db = new DatabaseSync(dbPath);
  try {
    const versions = (db.prepare("select version from schema_version order by version").all() as Array<{ version?: unknown }>)
      .map((row) => (typeof row.version === "number" ? row.version : -1));
    const columns = (db.prepare("pragma table_info(issues)").all() as Array<{ name?: unknown }>)
      .map((row) => row.name);
    const count = db.prepare("select count(*) as n from issues").get() as { n?: unknown } | undefined;
    return { versions, issueRef: columns.includes("issue_ref"), issues: typeof count?.n === "number" ? count.n : -1 };
  } finally {
    db.close();
  }
}

test("a store usage refusal carries the shared factory metadata and keeps its code", async () => {
  const root = mkdtempSync(join(tmpdir(), "mstar-store-usage-shape-"));
  roots.push(root);
  const result = await invoke(definition("store.upgrade"), { harness: join(root, ".mstar") }, root);
  expect(result).toMatchObject({ status: "usage", code: "usage", exitCode: 2 });
  if (result.status !== "usage") throw new Error("expected usage envelope");
  expect(result.message.split("\n")[0]).toBe("--operator is required");
  expect(result.details).toMatchObject({
    helpRoute: "mstar store upgrade --help",
    recovery: "Run mstar store upgrade --help and correct the flagged input. Owning skill: mstar-conventions.",
  });
});

test("a store engine refusal keeps its code, exit 1 and message through the factory", async () => {
  const root = mkdtempSync(join(tmpdir(), "mstar-store-refused-shape-"));
  roots.push(root);
  const harness = join(root, ".mstar");
  mkdirSync(harness, { recursive: true });
  const seeded = await initializeStore({ harnessDir: harness });
  seeded.close();
  const result = await invoke(definition("store.init"), { harness }, root);
  expect(result).toMatchObject({ status: "refused", code: "store.already-exists", exitCode: 1 });
  if (result.status === "ok" || result.status === "usage") throw new Error(`expected a refusal, got ${result.status}`);
  expect(result.message.split("\n")[0]).not.toContain("Help:");
  expect(result.message).toContain("Help: mstar store init --help");
  expect(result.details).toMatchObject({ helpRoute: "mstar store init --help" });
});

test("store init on a local lane recovers by restoring origin access, never by a remote bind", async () => {
  const { repo, harness } = publishSelectorFixture({
    label: "init-local-selector",
    remoteUrl: "https://github.com/acme/local-lane.git",
    authority: { version: 1 },
    extraGitConfig: [["fetch.parallel", "bogus"]],
  });
  const refused = await invoke(definition("store.init"), { harness }, repo);
  expect(refused.status).toBe("refused");
  if (refused.status === "ok" || refused.status === "usage") throw new Error(`expected a refusal, got ${refused.status}`);
  expect(refused.code).toBe("remote.selector-unavailable");
  const recovery = typeof refused.details?.recovery === "string" ? refused.details.recovery : "";
  expect(recovery).toContain("Restore Git access");
  expect(recovery).not.toContain("remote bind");
  expect(recovery).not.toContain("remote status");
});

test("store init on a local lane prints the engine's stale-binding recovery, not adopt advice", async () => {
  const { bare, repo, harness } = publishSelectorFixture({
    label: "init-stale-selector",
    remoteUrl: "https://github.com/acme/stale-lane.git",
    authority: { version: 2, repoKey: "github.com/acme/stale-lane", generation: 3, mode: "local", phase: "active", binding: null, previous: null, cutover: null },
  });
  expect(resolveCollaborationLocation({ harnessDir: harness, checkoutRoot: repo }).mode).toBe("local");
  execFileSync("git", ["update-ref", "-d", "refs/heads/mstar-collaboration-authority"], { cwd: bare });

  const refused = await invoke(definition("store.init"), { harness }, repo);
  expect(refused.status).toBe("refused");
  if (refused.status === "ok" || refused.status === "usage") throw new Error(`expected a refusal, got ${refused.status}`);
  expect(refused.code).toBe("collaboration.stale-binding");
  const recovery = typeof refused.details?.recovery === "string" ? refused.details.recovery : "";
  expect(recovery).toContain("Re-publish the reviewed");
  expect(recovery).toContain("keeps the observation it recorded");
  expect(recovery).not.toContain("mstar store collaboration adopt");
});

test("store.collaboration.withdraw declares its required flags and publishes a create-only receipt", async () => {
  const def = definition("store.collaboration.withdraw");
  expect(def.cli.path).toEqual(["store", "collaboration", "withdraw"]);
  expect(def.cli.options.filter(({ required }) => required).map(({ key }) => key)).toEqual([
    "harness", "operator", "reason", "out",
  ]);
  const { root, bare, repo, harness } = publishSelectorFixture({
    label: "withdraw",
    remoteUrl: "https://github.com/acme/withdraw-lane.git",
    authority: { version: 2, repoKey: "github.com/acme/withdraw-lane", generation: 3, mode: "local", phase: "active", binding: null, previous: null, cutover: null },
  });
  const observation = join(harness, "collaboration-selector-observation.json");
  expect(resolveCollaborationLocation({ harnessDir: harness, checkoutRoot: repo }).mode).toBe("local");
  expect(existsSync(observation)).toBe(true);

  const out = join(root, "withdrawal.json");
  const stillPublished = await invoke(def, { harness, operator: "ops-engineer", reason: "left remote collaboration", out }, repo);
  expect(stillPublished).toMatchObject({ status: "refused", code: "collaboration.withdrawal-refused", exitCode: 1 });
  expect(existsSync(out)).toBe(false);

  execFileSync("git", ["update-ref", "-d", "refs/heads/mstar-collaboration-authority"], { cwd: bare });
  const withdrawn = await invoke(def, { harness, operator: "ops-engineer", reason: "left remote collaboration", out }, repo);
  expect(withdrawn).toMatchObject({ status: "ok", code: "store.collaboration.withdraw.ok", exitCode: 0 });
  if (withdrawn.status !== "ok") throw new Error("expected the withdrawal to succeed");
  expect(withdrawn.data).toMatchObject({
    repoKey: "github.com/acme/withdraw-lane",
    receiptFile: out,
    observation: { state: "withdrawn", generation: 3 },
    outbox: { unsettledIntents: 0 },
  });
  expect(existsSync(observation)).toBe(false);
  expect(JSON.parse(readFileSync(out, "utf8"))).toMatchObject({
    kind: "collaboration-selector-withdrawal",
    operator: "ops-engineer",
    reason: "left remote collaboration",
  });
});

test("store init on a local lane names the published mode, never a bind, when the selector disagrees", async () => {
  const { repo, harness } = publishSelectorFixture({
    label: "init-mode-selector",
    remoteUrl: "https://github.com/acme/mode-lane.git",
    authority: { version: 2, repoKey: "github.com/acme/mode-lane", generation: 3, mode: "mirror", phase: "active", binding: null, previous: null, cutover: null },
  });
  const refused = await invoke(definition("store.init"), { harness }, repo);
  expect(refused.status).toBe("refused");
  if (refused.status === "ok" || refused.status === "usage") throw new Error(`expected a refusal, got ${refused.status}`);
  expect(refused.code).toBe("collaboration.stale-binding");
  const recovery = typeof refused.details?.recovery === "string" ? refused.details.recovery : "";
  expect(recovery).toContain("mode=mirror");
  expect(recovery).not.toContain("remote bind");
  expect(recovery).not.toContain("mstar store collaboration adopt");
});

test.each(["status.json", "workflows/workflow-only/snapshot.json"] as const)(
  "store.init refuses legacy %s without creating a store",
  async (legacySurface) => {
    const root = mkdtempSync(join(tmpdir(), "mstar-store-init-legacy-"));
    roots.push(root);
    const harness = join(root, ".mstar");
    const historicalPath = join(harness, ...legacySurface.split("/"));
    const historicalBytes = Buffer.from('{"historical":"preserve exactly"}\n');
    mkdirSync(join(historicalPath, ".."), { recursive: true });
    writeFileSync(historicalPath, historicalBytes);
    const result = await invoke(definition("store.init"), { harness }, root);
    expect(result).toMatchObject({ status: "refused", code: "store.already-exists", exitCode: 1 });
    if (result.status === "ok" || result.status === "usage") throw new Error(`expected a refusal, got ${result.status}`);
    expect(result.message).toContain(historicalPath);
    expect(result.message).toContain("mstar harness init");
    expect(result.message).toContain("mstar store init");
    expect(result.message).toContain("docs/migration-6.0.md");
    expect(existsSync(join(harness, "store.db"))).toBe(false);
    expect(readFileSync(historicalPath)).toEqual(historicalBytes);
  },
);

test("default registration exposes no execution recovery verb", () => {
  const ids = getCommandDefinitions().map(({ id }) => id);
  expect(ids).not.toContain("store.safe-upgrade");
  expect(ids.filter((id) => id.startsWith("store.execution."))).toEqual([]);
});

test("store.upgrade advances an admitted v1 collaboration lane and replays without losing history", async () => {
  const root = mkdtempSync(join(tmpdir(), "mstar-store-upgrade-v1-lane-"));
  roots.push(root);
  execFileSync("git", ["init", "-q", "-b", "main"], { cwd: root });
  identifyRepo(root);
  const harness = join(root, ".mstar");
  mkdirSync(harness, { recursive: true });
  const lanePath = writeV1Lane(root);
  const upgrade = (operator: string) => invoke(definition("store.upgrade"), { harness, operator }, root);

  const first = await upgrade("fixture-operator");
  expect(first.status).toBe("ok");
  if (first.status !== "ok") throw new Error(`expected the upgrade to succeed: ${first.message}`);
  expect(first.data).toMatchObject({
    authorityState: "active",
    collaboration: { version: 1, fromVersion: 1, toVersion: LANE_CURRENT_VERSION, issuesBackfilled: 1, storeId: "v1-store", epoch: 1 },
  });
  expect(v1LaneState(lanePath)).toEqual({ versions: LANE_LEDGER_VERSIONS, issueRef: true, issues: 1 });

  const replay = await upgrade("fixture-operator");
  expect(replay.status).toBe("ok");
  if (replay.status !== "ok") throw new Error(`expected the replay to succeed: ${replay.message}`);
  expect(replay.data).toMatchObject({
    collaboration: { fromVersion: LANE_CURRENT_VERSION, toVersion: LANE_CURRENT_VERSION, issuesBackfilled: 0 },
  });

  const listed = await listIssues({ harnessDir: harness, checkoutRoot: root }, { disposition: "open" });
  expect(listed.items).toHaveLength(1);
  expect(listed.items[0]).toMatchObject({ id: "I-000001", title: "Retained v1 finding" });
  expect(listed.items[0]).not.toHaveProperty("projectId");
});

test("store.upgrade returns from the admitted lane without opening an unsupported execution store", async () => {
  const root = mkdtempSync(join(tmpdir(), "mstar-store-upgrade-lane-only-"));
  roots.push(root);
  identifyRepo(root);
  const harness = join(root, ".mstar");
  mkdirSync(harness, { recursive: true });
  expect((await invoke(definition("store.init"), { harness }, root)).status).toBe("ok");

  const rawPath = join(harness, "store.db");
  const tamper = new DatabaseSync(rawPath);
  try {
    tamper.prepare("update schema_version set name = 'issue-core' where version = 1").run();
  } finally {
    tamper.close();
  }
  await expect(openStore({ harnessDir: harness }, "read")).rejects.toMatchObject({ code: "store.schema-unsupported" });

  const upgraded = await invoke(definition("store.upgrade"), { harness, operator: "fixture-operator" }, root);
  expect(upgraded).toMatchObject({ status: "ok", code: "store.upgrade.ok" });
  if (upgraded.status !== "ok") throw new Error(JSON.stringify(upgraded));
  expect(upgraded.data).toMatchObject({
    authorityState: "active",
    collaboration: { version: 1, fromVersion: LANE_CURRENT_VERSION, toVersion: LANE_CURRENT_VERSION },
  });

  const after = new DatabaseSync(rawPath);
  try {
    expect(after.prepare("select name from schema_version where version = 1").get()).toEqual({ name: "issue-core" });
    expect(after.prepare("select count(*) as n from schema_version").get()).toEqual({ n: 1 });
  } finally {
    after.close();
  }
});

test("store.upgrade refuses a v1 lane this checkout is not bound to and leaves it untouched", async () => {
  const root = mkdtempSync(join(tmpdir(), "mstar-store-upgrade-stale-binding-"));
  roots.push(root);
  execFileSync("git", ["init", "-q", "-b", "main"], { cwd: root });
  identifyRepo(root);
  const harness = join(root, ".mstar");
  mkdirSync(harness, { recursive: true });
  const dbPath = writeV1Lane(root);
  const context = { harnessDir: harness, checkoutRoot: root };
  const location = resolveCollaborationLocation(context);
  const untouched = { versions: [1], issueRef: false, issues: 1 };
  expect(v1LaneState(dbPath)).toEqual(untouched);

  writeCollaborationBinding(context, { repoKey: location.repoKey, mode: "local", storeId: "superseded-store", epoch: 4 });
  const upgrade = () => invoke(definition("store.upgrade"), { harness, operator: "fixture-operator" }, root);
  expect(await upgrade()).toMatchObject({ status: "refused", code: "collaboration.stale-binding", exitCode: 1 });
  expect(v1LaneState(dbPath)).toEqual(untouched);

  rmSync(join(harness, "collaboration-binding.json"), { force: true });
  expect(await upgrade()).toMatchObject({ status: "refused", code: "collaboration.stale-binding", exitCode: 1 });
  expect(v1LaneState(dbPath)).toEqual(untouched);

  writeCollaborationBinding(context, { repoKey: location.repoKey, mode: "local", storeId: "v1-store", epoch: 1 });
  const owned = await upgrade();
  expect(owned.status).toBe("ok");
  if (owned.status !== "ok") throw new Error(`expected the owned upgrade to succeed: ${owned.message}`);
  expect(owned.data).toMatchObject({
    collaboration: { version: 1, fromVersion: 1, toVersion: LANE_CURRENT_VERSION, issuesBackfilled: 1, storeId: "v1-store", epoch: 1 },
  });
  expect(v1LaneState(dbPath)).toEqual({ versions: LANE_LEDGER_VERSIONS, issueRef: true, issues: 1 });
});

test("store.init names the executable adopt recovery for a replacement checkout of a published authority", async () => {
  const root = mkdtempSync(join(tmpdir(), "mstar-store-init-adopt-"));
  roots.push(root);
  const repoId = `fixture-adopt-${String(Date.now())}`;
  const publisher = join(root, "publisher");
  const replacement = join(root, "replacement");
  for (const dir of [publisher, replacement]) {
    mkdirSync(dir, { recursive: true });
    execFileSync("git", ["init", "-q", "-b", "main"], { cwd: dir });
    writeFileSync(join(dir, ".mstarc"), `[collaboration]\nmode=local\nrepo_id=${repoId}\n`);
    mkdirSync(join(dir, ".mstar"), { recursive: true });
  }
  const harnessOf = (dir: string): string => join(dir, ".mstar");
  const initAt = (dir: string) => invoke(definition("store.init"), { harness: harnessOf(dir) }, dir);
  expect((await initAt(publisher)).status).toBe("ok");
  const bound = readCollaborationBinding({ harnessDir: harnessOf(publisher), checkoutRoot: publisher });
  if (bound === null) throw new Error("store.init recorded no collaboration binding");

  const refused = await initAt(replacement);
  expect(refused).toMatchObject({ status: "refused", code: "collaboration.stale-binding", exitCode: 1 });
  if (refused.status === "ok") throw new Error("expected the unbound init to refuse");
  const details: unknown = refused.details;
  const recovery = details !== null && typeof details === "object" && "recovery" in details && typeof details.recovery === "string"
    ? details.recovery
    : "";
  expect(recovery).toContain("mstar store collaboration adopt --harness <abs> --expect-store <store-id>");
  expect(recovery).not.toContain("starts a new checkout for the other repository");
  expect(existsSync(join(harnessOf(replacement), "store.db"))).toBe(false);

  const adopted = await invoke(
    definition("store.collaboration.adopt"),
    { harness: harnessOf(replacement), expectStore: bound.storeId, out: join(root, "adopt-receipt.json") },
    replacement,
  );
  expect(adopted.status).toBe("ok");
  expect(await initAt(replacement)).toMatchObject({ status: "ok" });
});

test("store.upgrade refuses a collaboration lane that is not ACTIVE before any write", async () => {
  const root = mkdtempSync(join(tmpdir(), "mstar-store-upgrade-lane-state-"));
  roots.push(root);
  identifyRepo(root);
  const harness = join(root, ".mstar");
  mkdirSync(harness, { recursive: true });
  const dbPath = writeV1Lane(root);
  const lane = new DatabaseSync(dbPath);
  try {
    lane.prepare("update collaboration_meta set authority_state = 'staged' where id = 1").run();
  } finally {
    lane.close();
  }
  const refused = await invoke(definition("store.upgrade"), { harness, operator: "fixture-operator" }, root);
  expect(refused.status, refused.status !== "ok" ? JSON.stringify(refused) : "").toBe("refused");
  if (refused.status === "ok" || refused.status === "usage") throw new Error("expected the upgrade to refuse");
  expect(refused.code).toBe("collaboration.not-active");
  expect(v1LaneState(dbPath)).toEqual({ versions: [1], issueRef: false, issues: 1 });
});

test("store.upgrade refuses a combined source at the cutover gate without advancing its execution schema", async () => {
  const root = mkdtempSync(join(tmpdir(), "mstar-store-upgrade-combined-"));
  roots.push(root);
  identifyRepo(root);
  const harness = join(root, ".mstar");
  mkdirSync(harness, { recursive: true });
  const initialized = await initializeStore({ harnessDir: harness, checkoutRoot: root });
  addCombinedSourceTables(initialized.db);
  initialized.db.prepare(
    "insert into issues(id, project_id, title, kind, severity, disposition, impact, acceptance, created_at, updated_at, " +
      "identity_key) values ('I-000001', '_default', 'Combined source finding', 'bug', 'high', 'open', 'i', 'a', ?, ?, 'combined-key')",
  ).run("2026-11-21T00:00:00.000Z", "2026-11-21T00:00:00.000Z");
  initialized.close();

  const refused = await invoke(definition("store.upgrade"), { harness, operator: "fixture-operator" }, root);
  expect(refused).toMatchObject({ status: "refused", code: "collaboration.cutover-required", exitCode: 1 });
  if (refused.status !== "refused") throw new Error("expected the cutover refusal");
  expect(refused.message).toContain("docs/migration-6.0.md");
  expect(refused.details?.recovery).toContain("only the release that wrote it can stage");
  expect(refused.details?.recovery).toContain("docs/migration-6.0.md");
  expect(refused.details?.recovery).not.toContain("mstar store collaboration plan --harness");
  expect(refused.next).toBeUndefined();
  expect(refused.details?.navigation).toMatchObject({
    reason: "caller-decides",
    action: { kind: "terminal", reason: "cutover-source-incomplete" },
  });

  const store = await openStore({ harnessDir: harness }, "read");
  try {
    expect(store.schemaVersion).toBe(MIGRATIONS[MIGRATIONS.length - 1]!.version);
    expect(store.db.prepare("select count(*) as n from issues").get()).toEqual({ n: 1 });
  } finally {
    store.close();
  }
  expect(existsSync(resolveCollaborationLocation({ harnessDir: harness, checkoutRoot: root }).dbPath)).toBe(false);
});

test("store.upgrade refuses a combined source that holds an open mirror run and preserves the run row", async () => {
  const root = mkdtempSync(join(tmpdir(), "mstar-store-upgrade-run-open-"));
  roots.push(root);
  identifyRepo(root);
  const harness = join(root, ".mstar");
  mkdirSync(harness, { recursive: true });
  const initialized = await initializeStore({ harnessDir: harness, checkoutRoot: root });
  addCombinedSourceTables(initialized.db);
  initialized.db.prepare(
    "insert into issues(id, project_id, title, kind, severity, disposition, impact, acceptance, created_at, updated_at, " +
      "identity_key) values ('I-000001', '_default', 'Combined source finding', 'bug', 'high', 'open', 'i', 'a', ?, ?, 'run-open-key')",
  ).run("2026-11-21T00:00:00.000Z", "2026-11-21T00:00:00.000Z");
  initialized.db.prepare(
    "insert into sync_runs(binding_id, direction, run_id, holder_pid, holder_host, started_at, reason) " +
      "values ('linear:p-one', 'push', 'run-open', 4242, 'host-a', '2026-11-21T00:00:00.000Z', 'issue-sync pending')",
  ).run();
  initialized.close();

  const upgrade = () => invoke(definition("store.upgrade"), { harness, operator: "fixture-operator" }, root);
  expect(await upgrade()).toMatchObject({ status: "refused", code: "collaboration.cutover-required", exitCode: 1 });
  const after = await openStore({ harnessDir: harness }, "read");
  try {
    expect(after.schemaVersion).toBe(MIGRATIONS[MIGRATIONS.length - 1]!.version);
    expect(after.db.prepare("select run_id from sync_runs").all()).toEqual([{ run_id: "run-open" }]);
  } finally {
    after.close();
  }

  const settle = new DatabaseSync(join(harness, "store.db"));
  try {
    settle.prepare("delete from sync_runs where run_id = 'run-open'").run();
  } finally {
    settle.close();
  }
  expect(await upgrade()).toMatchObject({ status: "refused", code: "collaboration.cutover-required", exitCode: 1 });
  const upgraded = await openStore({ harnessDir: harness }, "read");
  try {
    expect(upgraded.schemaVersion).toBe(MIGRATIONS[MIGRATIONS.length - 1]!.version);
    expect(upgraded.db.prepare("select count(*) as n from issues").get()).toEqual({ n: 1 });
  } finally {
    upgraded.close();
  }
});

test("store.upgrade keeps a non-combined store's execution rows and demands no attestation for them", async () => {
  const root = mkdtempSync(join(tmpdir(), "mstar-store-upgrade-execution-rows-"));
  roots.push(root);
  identifyRepo(root);
  const harness = join(root, ".mstar");
  mkdirSync(harness, { recursive: true });
  const workflowId = "retained-workflow";
  const sessionId = "retained-holder";
  const initialized = await initializeStore({ harnessDir: harness, checkoutRoot: root });
  initialized.db.prepare(
    "insert into execution_workflows(workflow_id, revision, state_json, created_at, updated_at) values (?, 1, ?, ?, ?)",
  ).run(workflowId, JSON.stringify({
    schema_version: 1, id: workflowId, type: "plan", status: "running", started_at: "2026-10-04", updated_at: "2026-10-04",
    delivery_kind: "development", branch: { work: "feature/retained", target: "main" },
  }), "2026-10-04", "2026-10-04");
  initialized.db.prepare(
    "insert into execution_sessions(workflow_id, role, session_id, epoch, revision, state, bound_at) " +
      "values (?, 'coordinator', ?, 1, 1, 'active', '2026-10-04T00:00:00Z')",
  ).run(workflowId, sessionId);
  initialized.db.prepare(
    "insert into execution_integration_leases(workflow_id, revision, owner_epoch, lease_json) values (?, 1, 1, ?)",
  ).run(workflowId, JSON.stringify({
    holder: sessionId, plan_id: `${workflowId}-plan`, claimed_at: "2026-10-04T00:30:00Z",
    source_branch: "feature/retained", target_branch: "main", status: "held",
  }));
  initialized.close();
  const executionRows = async () => {
    const store = await openStore({ harnessDir: harness }, "read");
    try {
      return {
        workflows: store.db.prepare("select workflow_id, state_json from execution_workflows where workflow_id = ?").all(workflowId),
        sessions: store.db.prepare("select workflow_id, role, session_id, state, bound_at from execution_sessions where workflow_id = ?").all(workflowId),
        leases: store.db.prepare("select workflow_id, revision, owner_epoch, lease_json from execution_integration_leases where workflow_id = ?").all(workflowId),
      };
    } finally {
      store.close();
    }
  };
  const before = await executionRows();
  const upgraded = await invoke(definition("store.upgrade"), { harness, operator: "fixture-operator" }, root);
  expect(upgraded.status, upgraded.status !== "ok" ? JSON.stringify(upgraded) : "").toBe("ok");
  expect(await executionRows()).toEqual(before);
});

describe("store family navigation", () => {
  test("every store and outbox outcome has an explicit wrapped classification", () => {
    const ids = getCommandDefinitions().filter((definition) => definition.cli.path[0] === "store").map((definition) => definition.id);
    assertFamilyInventory(ids);
    for (const id of ids) assertWrapperOutcome(id);
  });
});
