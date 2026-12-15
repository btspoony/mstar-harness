// see docs/adr/implemented/architecture/2026-12-10-object-first-command-surface.md §1 and .mstar/plans/20261215-command-contracts-hardening.md (D13) — each issue action publishes only the fields it consumes across CLI, schema and admission.
import { afterAll, afterEach, beforeAll, describe, expect, spyOn, test } from "bun:test";
import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import * as nodeOs from "node:os";
import path from "node:path";
import { ensureCollaborationAuthority } from "@mstar-harness/engine/application";
import { registerProject } from "@mstar-harness/engine/collaboration";
import { initializeStore, ISSUE_ACTION_NAMES } from "@mstar-harness/engine/kernel";
import { executeCommand, getCommandDefinitions } from "../definitions.js";
import type { CommandDefinition, CommandEffects, CommandEnvelope, InvocationContext } from "../types.js";

const HOME_ROOT = mkdtempSync(path.join(nodeOs.tmpdir(), "commands-issue-contracts-home-"));
let homeSpy: { mockRestore(): void } | undefined;
beforeAll(() => {
  homeSpy = spyOn(nodeOs, "homedir").mockImplementation(() => HOME_ROOT);
});
afterAll(() => {
  homeSpy?.mockRestore();
  rmSync(HOME_ROOT, { recursive: true, force: true });
});

const roots: string[] = [];
afterEach(() => { for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true }); });

const CONSUMED: Record<string, readonly string[]> = {
  "issue.list": ["disposition", "harness", "kind", "limit", "offset", "project", "query", "severity"],
  "issue.export": ["disposition", "harness", "id", "kind", "limit", "offset", "project", "query", "severity"],
  "issue.show": ["harness", "id", "project"],
  "issue.batch": ["actor", "file", "harness", "operationId"],
  "issue.add": ["actor", "file", "harness", "operationId", "payload"],
  "issue.occurrence": ["actor", "file", "harness", "id", "operationId", "payload"],
  "issue.triage": ["actor", "expect", "file", "harness", "id", "operationId", "payload"],
  "issue.reopen": ["actor", "expect", "file", "harness", "id", "operationId", "payload"],
  "issue.close": ["actor", "disposition", "expect", "file", "harness", "id", "operationId", "payload"],
  "issue.waive": ["actor", "disposition", "expect", "file", "harness", "id", "operationId", "payload"],
  "issue.duplicate": ["actor", "disposition", "expect", "file", "harness", "id", "operationId", "payload"],
  "issue.supersede": ["actor", "disposition", "expect", "file", "harness", "id", "operationId", "payload"],
  "issue.link": ["actor", "expect", "file", "harness", "id", "operationId", "payload"],
  "issue.move": ["actor", "discard", "expect", "expectStore", "file", "harness", "id", "input", "operationId", "out", "payload", "toAuthority"],
};

function definitionOf(id: string): CommandDefinition {
  const definition = getCommandDefinitions().find((candidate) => candidate.id === id);
  if (definition === undefined) throw new Error(`missing command: ${id}`);
  return definition;
}

function syntaxKeys(definition: CommandDefinition): string[] {
  return [
    ...definition.cli.arguments.map(({ key }) => key),
    ...definition.cli.options.filter(({ context }) => context === undefined).map(({ key }) => key),
  ].sort();
}

function schemaKeys(definition: CommandDefinition): string[] {
  const json = definition.input.toJSONSchema() as Record<string, unknown>;
  const properties = json.properties;
  return properties !== null && typeof properties === "object" ? Object.keys(properties).sort() : [];
}

function diagnosticsOf(envelope: CommandEnvelope): readonly Record<string, unknown>[] {
  const diagnostics = envelope.status === "usage" ? envelope.details?.diagnostics : undefined;
  return Array.isArray(diagnostics)
    ? diagnostics.filter((entry): entry is Record<string, unknown> => entry !== null && typeof entry === "object" && !Array.isArray(entry))
    : [];
}

function invocation(cwd: string): InvocationContext {
  const effects: CommandEffects = {
    async readInput() { return ""; },
    async spawn() { throw new Error("issue contracts must not spawn a process"); },
    async startDashboard() { throw new Error("dashboard is unavailable in this test"); },
    async openBrowser() { throw new Error("browser is unavailable in this test"); },
  };
  return {
    cwd,
    controlRoot: null,
    versions: { engine: null, cli: "test", plugin: null, host: null, platform: "test" },
    signal: new AbortController().signal,
    effects,
  };
}

async function testContext(): Promise<InvocationContext> {
  const root = mkdtempSync(path.join(nodeOs.tmpdir(), "commands-issue-contracts-"));
  roots.push(root);
  const harness = path.join(root, ".mstar");
  execFileSync("git", ["init", "-q"], { cwd: root, stdio: ["ignore", "ignore", "ignore"] });
  writeFileSync(path.join(root, ".mstarc"), `[collaboration]\nmode=local\nrepo_id=fixture-${root.toLowerCase().replace(/[^a-z0-9._-]+/g, "-").slice(-110)}\n`);
  mkdirSync(harness, { recursive: true });
  await ensureCollaborationAuthority({ harnessDir: harness });
  await (await initializeStore({ harnessDir: harness })).close();
  return {
    cwd: root,
    controlRoot: harness,
    versions: { engine: null, cli: null, plugin: null, host: null, platform: null },
    signal: new AbortController().signal,
    effects: {
      async readInput() { return ""; },
      async spawn() { throw new Error("not used"); },
      async startDashboard() { throw new Error("not used"); },
      async openBrowser() { throw new Error("not used"); },
    },
  };
}

function capture(overrides: Record<string, unknown> = {}) {
  return {
    projectId: "proj-a", title: "Finding", kind: "bug", severity: "high", impact: "impact", acceptance: "acceptance",
    sourceIdentity: "review/1", rootCauseKey: "root-1", acceptanceKey: "accept-1", occurrenceKey: "occ-1",
    sourceKind: "qc", location: "src/example.ts", observedBehavior: "fails", evidence: ["repro"], discoveredAt: "2026-09-26T10:00:00Z",
    ...overrides,
  };
}

describe("issue per-verb input contracts", () => {
  test("every action publishes exactly its consumed fields across CLI and schema", () => {
    const issueDefinitions = getCommandDefinitions().filter((definition) => definition.id.startsWith("issue."));
    expect(issueDefinitions.map((definition) => definition.id)).toEqual([
      ...ISSUE_ACTION_NAMES.map((verb) => `issue.${verb}`),
      "issue.batch",
    ]);
    for (const definition of issueDefinitions) {
      const expected = CONSUMED[definition.id];
      if (expected === undefined) throw new Error(`missing expected fields for ${definition.id}`);
      expect({ id: definition.id, schema: schemaKeys(definition) }).toEqual({ id: definition.id, schema: [...expected] });
      expect({ id: definition.id, syntax: syntaxKeys(definition) }).toEqual({ id: definition.id, syntax: [...expected] });
      expect({ id: definition.id, options: definition.cli.options.map(({ key }) => key).sort() }).toEqual({ id: definition.id, options: [...expected] });
    }
  });

  test("every action refuses a foreign sibling field at parse time", () => {
    for (const [id, fields] of Object.entries(CONSUMED)) {
      const definition = definitionOf(id);
      const parsed = definition.input.safeParse({ foreignField: true });
      expect({ id, success: parsed.success }).toEqual({ id, success: false });
      if (parsed.success) continue;
      expect({ id, codes: parsed.error.issues.map((issue) => issue.code) }).toEqual({
        id,
        codes: expect.arrayContaining(["unrecognized_keys"]),
      });
      expect({ id, accepted: parsed.error.issues.some((issue) => issue.code === "unrecognized_keys" && issue.keys.includes("foreignField")) })
        .toEqual({ id, accepted: true });
      for (const field of fields) expect(definition.cli.options.some((option) => option.key === field)).toBe(true);
    }
  });

  test("sibling fields refuse at direct admission with an unrecognized diagnostic and write nothing", async () => {
    const cases: ReadonlyArray<{ id: string; input: Record<string, unknown>; field: string }> = [
      { id: "issue.show", input: { id: "I-000001", query: "x" }, field: "query" },
      { id: "issue.show", input: { id: "I-000001", limit: 1 }, field: "limit" },
      { id: "issue.list", input: { discard: true }, field: "discard" },
      { id: "issue.list", input: { expect: 1 }, field: "expect" },
      { id: "issue.add", input: { actor: "project-manager", payload: capture(), offset: 1 }, field: "offset" },
      { id: "issue.add", input: { actor: "project-manager", payload: capture(), project: "proj-a" }, field: "project" },
    ];
    for (const entry of cases) {
      const root = mkdtempSync(path.join(nodeOs.tmpdir(), "issue-contract-reject-"));
      roots.push(root);
      const envelope = await executeCommand(entry.id, entry.input, invocation(root));
      expect({ id: entry.id, field: entry.field, status: envelope.status, code: envelope.code }).toEqual({
        id: entry.id, field: entry.field, status: "usage", code: "command.invalid-input",
      });
      const diagnostics = diagnosticsOf(envelope);
      expect({
        id: entry.id,
        diagnostic: diagnostics.some((diagnostic) => diagnostic.code === "unrecognized_keys" && String(diagnostic.message).includes(entry.field)),
      }).toEqual({ id: entry.id, diagnostic: true });
      expect(readdirSync(root)).toEqual([]);
    }
  });

  test("minimal consumed-field calls succeed or reach their handler without an admission refusal", async () => {
    const context = await testContext();
    const base = { harness: context.controlRoot! };
    const listed = await executeCommand("issue.list", base, context);
    expect(listed).toMatchObject({ status: "ok", code: "issue.list.ok" });

    const added = await executeCommand("issue.add", { ...base, actor: "project-manager", payload: capture() }, context);
    expect(added.status).toBe("ok");
    if (added.status !== "ok") return;
    const addedData = added.data;
    if (addedData === null || typeof addedData !== "object"
      || !("issueId" in addedData) || typeof addedData.issueId !== "string"
      || !("revision" in addedData) || typeof addedData.revision !== "number") throw new Error("issue.add returned no issue receipt");
    const seed = { issueId: addedData.issueId, revision: addedData.revision };

    const shown = await executeCommand("issue.show", { ...base, id: seed.issueId }, context);
    expect(shown).toMatchObject({ status: "ok", data: { id: seed.issueId } });
    const exported = await executeCommand("issue.export", { ...base, id: seed.issueId }, context);
    expect(exported).toMatchObject({ status: "ok", data: { id: seed.issueId } });

    const triaged = await executeCommand("issue.triage", {
      ...base, id: seed.issueId, actor: "project-manager", expect: seed.revision,
      payload: { reason: "reclassify", severity: "low" },
    }, context);
    expect(triaged).toMatchObject({ status: "ok", code: "issue.triage.ok" });
    if (triaged.status !== "ok") return;
    const triagedData = triaged.data;
    if (triagedData === null || typeof triagedData !== "object"
      || !("revision" in triagedData) || typeof triagedData.revision !== "number") throw new Error("issue.triage returned no revision");
    const triageRevision = triagedData.revision;

    const harnessDir = context.controlRoot;
    if (harnessDir === null) throw new Error("test context must provide a harness");
    await registerProject({ harnessDir }, { projectId: "proj-b", title: "Project B", relativePath: "proj-b" }, { operationId: "contract-project-b" });
    const page = await executeCommand("issue.list", base, context);
    if (page.status !== "ok") throw new Error("expected issue page");
    const pageData = page.data;
    if (pageData === null || typeof pageData !== "object"
      || !("storeRevision" in pageData) || typeof pageData.storeRevision !== "number") throw new Error("issue.list returned no store revision");
    const storeRevision = pageData.storeRevision;
    const moved = await executeCommand("issue.move", {
      ...base, id: seed.issueId, actor: "project-manager", expect: triageRevision, expectStore: storeRevision,
      payload: { projectId: "proj-b", reason: "belongs to b" },
    }, context);
    expect(moved).toMatchObject({ status: "ok", code: "issue.move.ok" });

    const discard = await executeCommand("issue.move", {
      ...base, id: seed.issueId, actor: "project-manager", expect: triageRevision + 1, discard: true,
      toAuthority: "github.com/acme/never-created-authority",
      payload: { projectId: "proj-b", reason: "abandon a staged move" },
    }, context);
    expect(discard.status).not.toBe("usage");
    expect(discard.code).not.toBe("command.invalid-input");

    const manifest = {
      version: 1,
      operations: [{ op: "add", capture: capture({ occurrenceKey: "batch-occ-1" }) }],
    };
    const file = path.join(context.cwd, "batch.json");
    writeFileSync(file, JSON.stringify(manifest));
    const batch = await executeCommand("issue.batch", { ...base, file, actor: "project-manager", operationId: "contract-batch" }, context);
    expect(batch).toMatchObject({ status: "ok", code: "issue.batch.ok" });
    expect(existsSync(file)).toBe(true);
  }, 60_000);
});
