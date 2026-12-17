import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, spyOn, test } from "bun:test";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import * as nodeOs from "node:os";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { execFileSync } from "node:child_process";
import { randomUUID } from "node:crypto";
import { captureIssue } from "@mstar-harness/engine/application/issue";
import { computeIdentityKey, initializeCollaborationStore, mintIssueRef, openStore, resolveCollaborationLocation, writeCollaborationBinding } from "@mstar-harness/engine/kernel";
import { bindRemoteAuthority, ingestRemoteObservation } from "@mstar-harness/engine/collaboration";
import { completeSnapshot, createRemoteScope, positiveCheck, submission, REMOTE_IDS } from "../../engine/src/remote-scope.fixture.js";
import { getCommandDefinitions, getStoreCommandDefinitions } from "../src/index.js";
import type { CommandDefinition, CommandEnvelope, InvocationContext } from "../src/types.js";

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

function writeJson(path: string, value: unknown): void {
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, `${JSON.stringify(value, null, 2)}\n`);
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
      "store.init", "store.upgrade", "store.migrate", "store.backup", "store.activate", "store.retire",
      "store.composite-abandon",
      "store.collaboration.plan", "store.collaboration.apply", "store.collaboration.activate", "store.collaboration.restore",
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
    const missing = await invoke(definition("store.collaboration.plan"), {}, root);
    expect(missing).toMatchObject({ status: "usage", code: "usage", exitCode: 2 });
    const relative = await invoke(definition("store.collaboration.plan"), { harness: ".mstar" }, root);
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

  test("initializes despite symlinked project residuals, refuses the retired migration preview and backs up an explicitly named fixture store", async () => {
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
    expect(dataOf(initialized).authorityState).toBe("active");
    expect(existsSync(join(harness, "store.db"))).toBe(true);

    const migrate = await invoke(definition("store.migrate"), { harness }, root);
    expect(migrate).toMatchObject({ status: "refused", code: "store.migration-retired" });
    expect(migrate.status === "refused" ? String(migrate.details?.recovery) : "").toContain("docs/migration-6.0.md");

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
    }, { operationId: "canonical-backup-issue", actor: "project-manager" });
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

  test("refuses activation of an unapplied migration at the control-root store", async () => {
    const root = fixture("store-barriers");
    const control = join(root, "control");
    mkdirSync(control, { recursive: true });
    const init = await invoke(definition("store.init"), { harness: control }, root);
    expect(init.status).toBe("ok");
    const before = await storeSnapshot(control);

    const manifestPath = join(root, "manifest.json");
    writeJson(manifestPath, {
      version: 1,
      controlRoot: control,
      sources: [],
      sourceSetDigest: "synthetic-source-set",
      mappings: [],
      unresolved: [],
      vocabulary: { lifecycle: {}, severity: {}, kind: "review-obligation" },
      retirement: { registers: [] },
      blocksApply: false,
    });
    const attestationPath = join(root, "attestation.json");
    writeJson(attestationPath, { attestedAt: "2026-09-26T00:00:00.000Z", operator: "fixture-operator", consumers: [], stoppedSessions: [] });
    // `--operator` is required since the attestation is generated (I-000297):
    // the barrier's precondition failure this test pins is the engine's stale
    // refusal, reached with a complete input.
    const activation = await invoke(definition("store.activate"), { harness: control, manifest: manifestPath, operator: "fixture-operator", attestation: attestationPath }, root, control);
    expect(activation.status).toBe("refused");
    if (activation.status === "refused") expect(activation.code).toBe("store.activation-stale");
    expect(await storeSnapshot(control)).toEqual(before);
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
