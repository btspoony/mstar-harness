// see docs/specs/architecture/object-first-command-surface.md — each issue action publishes only the fields it consumes across CLI, schema and admission.
import { afterAll, afterEach, beforeAll, describe, expect, spyOn, test } from "bun:test";
import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import * as nodeOs from "node:os";
import path from "node:path";
import { ensureCollaborationAuthority } from "@mstar-harness/engine/application";
import { initializeStore, ISSUE_ACTION_NAMES } from "@mstar-harness/engine/kernel";
import { executeCommand, getCommandDefinitions } from "../src/definitions.js";
import type { CommandDefinition, CommandEffects, InvocationContext } from "../src/types.js";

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
  "issue.tech-debt": ["harness"],
  "issue.list": ["disposition", "harness", "kind", "limit", "offset", "query", "severity"],
  "issue.export": ["disposition", "harness", "id", "kind", "limit", "offset", "query", "severity"],
  "issue.show": ["harness", "id"],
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

const UNUSED_EFFECTS: CommandEffects = {
  async readInput() { return ""; },
  async spawn() { throw new Error("issue contracts must not spawn a process"); },
  async startDashboard() { throw new Error("unused"); },
  async startView() { throw new Error("unused"); },
  async openBrowser() { throw new Error("unused"); },
};

const makeInvocation = (cwd: string, controlRoot: string | null = null): InvocationContext => ({
  cwd,
  controlRoot,
  versions: { engine: null, cli: "test", plugin: null, host: null, platform: "test" },
  signal: new AbortController().signal,
  effects: UNUSED_EFFECTS,
});

const definitionOf = (id: string): CommandDefinition => {
  const found = getCommandDefinitions().find((c) => c.id === id);
  if (found === undefined) throw new Error(`missing command: ${id}`);
  return found;
};

const syntaxKeys = (def: CommandDefinition) =>
  [...def.cli.arguments.map(({ key }) => key), ...def.cli.options.filter(({ context }) => context === undefined).map(({ key }) => key)].sort();

const schemaKeys = (def: CommandDefinition) => {
  const props = (def.input.toJSONSchema() as Record<string, unknown>).properties;
  return props !== null && typeof props === "object" ? Object.keys(props).sort() : [];
};

const capture = (overrides: Record<string, unknown> = {}) => ({
  title: "Finding", kind: "bug", severity: "high", impact: "impact", acceptance: "acceptance",
  sourceIdentity: "review/1", rootCauseKey: "root-1", acceptanceKey: "accept-1", occurrenceKey: "occ-1",
  sourceKind: "qc", location: "src/example.ts", observedBehavior: "fails", evidence: ["repro"], discoveredAt: "2026-09-26T10:00:00Z",
  ...overrides,
});

async function testContext(): Promise<InvocationContext> {
  const root = mkdtempSync(path.join(nodeOs.tmpdir(), "commands-issue-contracts-"));
  roots.push(root);
  const harness = path.join(root, ".mstar");
  execFileSync("git", ["init", "-q"], { cwd: root, stdio: ["ignore", "ignore", "ignore"] });
  writeFileSync(path.join(root, ".mstarc"), `[collaboration]\nmode=local\nrepo_id=fixture-${root.toLowerCase().replace(/[^a-z0-9._-]+/g, "-").slice(-110)}\n`);
  mkdirSync(harness, { recursive: true });
  await ensureCollaborationAuthority({ harnessDir: harness });
  await (await initializeStore({ harnessDir: harness })).close();
  return makeInvocation(root, harness);
}

describe("issue per-verb input contracts", () => {
  test("every action publishes exactly its consumed fields across CLI and schema", () => {
    const issueDefs = getCommandDefinitions().filter((d) => d.id.startsWith("issue."));
    expect(issueDefs.map((d) => d.id)).toEqual([...ISSUE_ACTION_NAMES.map((verb) => `issue.${verb}`), "issue.batch", "issue.tech-debt"]);
    for (const def of issueDefs) {
      const expected = CONSUMED[def.id];
      if (expected === undefined) throw new Error(`missing expected fields for ${def.id}`);
      expect({ id: def.id, schema: schemaKeys(def) }).toEqual({ id: def.id, schema: [...expected] });
      expect({ id: def.id, syntax: syntaxKeys(def) }).toEqual({ id: def.id, syntax: [...expected] });
      expect({ id: def.id, options: def.cli.options.map(({ key }) => key).sort() }).toEqual({ id: def.id, options: [...expected] });
    }
  });

  test("every action refuses a foreign sibling field at parse time", () => {
    for (const [id, fields] of Object.entries(CONSUMED)) {
      const def = definitionOf(id);
      const parsed = def.input.safeParse({ foreignField: true });
      expect({ id, success: parsed.success }).toEqual({ id, success: false });
      if (!parsed.success) {
        expect(parsed.error.issues.some((issue) => issue.code === "unrecognized_keys" && issue.keys.includes("foreignField"))).toBe(true);
      }
      for (const field of fields) expect(def.cli.options.some((option) => option.key === field)).toBe(true);
    }
  });

  test("sibling fields refuse at direct admission with an unrecognized diagnostic and write nothing", async () => {
    for (const [id, input, field] of [
      ["issue.show", { id: "I-000001", query: "x" }, "query"],
      ["issue.show", { id: "I-000001", limit: 1 }, "limit"],
      ["issue.list", { discard: true }, "discard"],
      ["issue.list", { expect: 1 }, "expect"],
      ["issue.add", { actor: "pm", payload: capture(), offset: 1 }, "offset"],
      ["issue.add", { actor: "pm", payload: capture(), project: "proj-a" }, "project"],
    ] as const) {
      const root = mkdtempSync(path.join(nodeOs.tmpdir(), "issue-contract-reject-"));
      roots.push(root);
      const envelope = await executeCommand(id, input, makeInvocation(root));
      expect({ id, field, status: envelope.status, code: envelope.code }).toEqual({ id, field, status: "usage", code: "command.invalid-input" });
      const diagnostics = envelope.status === "usage" && Array.isArray(envelope.details?.diagnostics) ? (envelope.details.diagnostics as Array<Record<string, unknown>>) : [];
      expect(diagnostics.some((d) => d.code === "unrecognized_keys" && String(d.message).includes(field))).toBe(true);
      expect(readdirSync(root)).toEqual([]);
    }
  });

  test("minimal consumed-field calls succeed or reach their handler without an admission refusal", async () => {
    const context = await testContext();
    const base = { harness: context.controlRoot! };
    expect(await executeCommand("issue.list", base, context)).toMatchObject({ status: "ok", code: "issue.list.ok" });
    const added = await executeCommand("issue.add", { ...base, actor: "pm", payload: capture() }, context);
    expect(added.status).toBe("ok");
    if (added.status !== "ok") return;
    const seed = added.data as { issueId: string; revision: number };
    expect(await executeCommand("issue.show", { ...base, id: seed.issueId }, context)).toMatchObject({ status: "ok", data: { id: seed.issueId } });
    expect(await executeCommand("issue.export", { ...base, id: seed.issueId }, context)).toMatchObject({ status: "ok", data: { id: seed.issueId } });
    const triaged = await executeCommand("issue.triage", { ...base, id: seed.issueId, actor: "pm", expect: seed.revision, payload: { reason: "reclassify", severity: "low" } }, context);
    expect(triaged).toMatchObject({ status: "ok", code: "issue.triage.ok" });
    if (triaged.status !== "ok") return;
    const triageRevision = (triaged.data as { revision: number }).revision;
    const page = await executeCommand("issue.list", base, context);
    if (page.status !== "ok") throw new Error("expected issue page");
    const storeRevision = (page.data as { storeRevision: number }).storeRevision;
    for (const moveInput of [
      { ...base, id: seed.issueId, actor: "pm", expect: triageRevision, expectStore: storeRevision, toAuthority: "github.com/acme/never-created-authority", payload: { reason: "cross-authority move" } },
      { ...base, id: seed.issueId, actor: "pm", expect: triageRevision + 1, discard: true, toAuthority: "github.com/acme/never-created-authority", payload: { reason: "abandon" } },
    ]) {
      const res = await executeCommand("issue.move", moveInput, context);
      expect(res.status).not.toBe("usage");
      expect(res.code).not.toBe("command.invalid-input");
    }
    const file = path.join(context.cwd, "batch.json");
    writeFileSync(file, JSON.stringify({ version: 1, operations: [{ op: "add", capture: capture({ occurrenceKey: "batch-occ-1" }) }] }));
    expect(await executeCommand("issue.batch", { ...base, file, actor: "pm", operationId: "contract-batch" }, context)).toMatchObject({ status: "ok", code: "issue.batch.ok" });
    expect(existsSync(file)).toBe(true);
  }, 60_000);
});
