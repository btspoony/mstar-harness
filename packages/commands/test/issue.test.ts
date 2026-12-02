import { afterAll, afterEach, beforeAll, describe, expect, spyOn, test } from "bun:test";
import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import * as nodeOs from "node:os";
import path from "node:path";
import { ensureCollaborationAuthority, initializeStore, ISSUE_ACTION_NAMES, openStore, registerProject } from "@mstar-harness/engine";
import { admitCommandInput, executeCommand, getCommandDefinitions, getCommandSchemas } from "../src/index.js";
import { failure as milestoneFailure } from "../src/families/milestone.js";
import type { CommandEffects, InvocationContext } from "../src/types.js";
import { z } from "zod";

const HOME_ROOT = mkdtempSync(path.join(nodeOs.tmpdir(), "commands-issue-home-"));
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

async function testContext(): Promise<InvocationContext> {
  const root = mkdtempSync(path.join(nodeOs.tmpdir(), "commands-issue-"));
  roots.push(root);
  const harness = path.join(root, ".mstar");
  execFileSync("git", ["init", "-q"], { cwd: root, stdio: ["ignore", "ignore", "ignore"] });
  writeFileSync(path.join(root, ".mstarc"), `[collaboration]\nmode=local\nrepo_id=fixture-${root.toLowerCase().replace(/[^a-z0-9._-]+/g, "-").slice(-110)}\n`);
  mkdirSync(harness, { recursive: true });
  await ensureCollaborationAuthority({ harnessDir: harness });
  await (await initializeStore({ harnessDir: harness })).close();
  const effects: CommandEffects = {
    async readInput() { return ""; },
    async spawn() { throw new Error("not used"); },
    async startDashboard() { throw new Error("not used"); },
    async openBrowser() { throw new Error("not used"); },
  };
  return {
    cwd: root,
    controlRoot: harness,
    versions: { engine: null, cli: null, plugin: null, host: null, platform: null },
    signal: new AbortController().signal,
    effects,
  };
}

function definition(id: string) {
  const found = getCommandDefinitions().find((item) => item.id === id);
  if (found === undefined) throw new Error(`missing command definition: ${id}`);
  return found;
}

async function issueState(context: InvocationContext) {
  const harnessDir = context.controlRoot;
  if (harnessDir === null) throw new Error("test context must provide an isolated harness");
  const store = await openStore({ harnessDir }, "read");
  try {
    const tables = new Set((store.db.prepare("select name from sqlite_master where type='table'").all() as { name: string }[]).map(({ name }) => name));
    const count = (table: string) => tables.has(table)
      ? (store.db.prepare(`select count(*) as n from ${table}`).get() as { n: number }).n
      : null;
    const meta = tables.has("store_meta")
      ? store.db.prepare("select revision from store_meta where id = 1").get() as { revision: number } | null
      : null;
    const issueCounter = tables.has("issue_counter") ? store.db.prepare("select * from issue_counter").all() : null;
    return {
      issues: count("issues"),
      issueTransitions: count("issue_transitions"),
      storeOperations: count("store_operations"),
      executionOperations: count("execution_operations"),
      storeMetaRevision: meta?.revision ?? null,
      issueCounter,
    };
  } finally {
    store.close();
  }
}

function capture(overrides: Record<string, unknown> = {}) {
  return {
    projectId: "proj-a", title: "Finding", kind: "bug", severity: "high", impact: "impact", acceptance: "acceptance",
    sourceIdentity: "review/1", rootCauseKey: "root-1", acceptanceKey: "accept-1", occurrenceKey: "occ-1",
    sourceKind: "qc", location: "src/example.ts", observedBehavior: "fails", evidence: ["repro"], discoveredAt: "2026-09-26T10:00:00Z",
    ...overrides,
  };
}

/**
 * Evaluate one published JSON Schema conditional. The repo carries no JSON
 * Schema validator, so this reads exactly the keywords the batch manifest's
 * condition uses: `allOf` / `if` / `then` / `required` / `properties` /
 * `contains` / `enum`.
 */
function conditionMatches(schema: Record<string, unknown>, value: unknown): boolean {
  if (Array.isArray(schema.required)) {
    if (typeof value !== "object" || value === null) return false;
    const record = value as Record<string, unknown>; // guarded above
    if (schema.required.some((key) => typeof key === "string" && !(key in record))) return false;
  }
  if (Array.isArray(schema.enum) && !schema.enum.includes(value)) return false;
  if (schema.properties !== undefined && typeof schema.properties === "object" && schema.properties !== null) {
    if (typeof value !== "object" || value === null) return false;
    const record = value as Record<string, unknown>; // guarded above
    const properties = schema.properties as Record<string, Record<string, unknown>>; // keyword bag
    for (const [key, child] of Object.entries(properties)) {
      if (record[key] !== undefined && !conditionMatches(child, record[key])) return false;
    }
  }
  if (schema.contains !== undefined) {
    if (!Array.isArray(value)) return false;
    const contains = schema.contains as Record<string, unknown>; // keyword schema
    if (!value.some((item) => conditionMatches(contains, item))) return false;
  }
  return true;
}

function publishedConditionHolds(schema: Record<string, unknown>, value: unknown): boolean {
  if (!Array.isArray(schema.allOf)) return true;
  return schema.allOf.every((entry) => {
    if (typeof entry !== "object" || entry === null) return true;
    const rule = entry as Record<string, unknown>; // JSON Schema keyword bag
    if (rule.if === undefined || !conditionMatches(rule.if as Record<string, unknown>, value)) return true;
    return rule.then === undefined || conditionMatches(rule.then as Record<string, unknown>, value);
  });
}

describe("issue command family", () => {
  test("closure input schemas allow optional payloads while admission retains payload requirements", () => {
    const definitions = getCommandDefinitions();
    const contracts = getCommandSchemas(definitions);
    for (const verb of ["close", "supersede", "reopen"] as const) {
      const command = definition(`issue.${verb}`);
      const contract = contracts.find(({ id }) => id === command.id);
      if (contract === undefined) throw new Error(`missing ${command.id} contract`);
      const actorOnly = { id: "I-000001", actor: "project-manager", expect: 0 };
      expect(command.input.safeParse(actorOnly).success).toBe(true);
      expect(admitCommandInput(command, actorOnly, contract).success).toBe(false);
    }
  });
  test("published issue payload schema requires engine-conditional closure evidence", () => {
    const contracts = getCommandSchemas(getCommandDefinitions());
    for (const [verb, fields] of [
      ["close", ["references", "alignmentRef"]],
      ["waive", ["scope", "alignmentRef"]],
      ["duplicate", ["canonicalIssueId"]],
      ["supersede", ["canonicalIssueId"]],
    ] as const) {
      const schema = definition(`issue.${verb}`).payloads?.payload?.schema;
      const contract = contracts.find(({ id }) => id === `issue.${verb}`);
      const jsonSchema = contract?.payloadSchemas.payload as { required?: string[] } | undefined;
      expect(schema?.safeParse({ reason: "done" }).success).toBe(false);
      expect(jsonSchema?.required).toEqual(expect.arrayContaining(fields));
      const valid = {
        reason: "done",
        references: ["evidence"],
        alignmentRef: "authority",
        scope: "scope",
        canonicalIssueId: "issue-canonical",
      };
      expect(schema?.safeParse(valid).success).toBe(true);
    }
  });

  test("public admission and execution preserve numeric CAS and structured issue refusals", async () => {
    const context = await testContext();
    const seed = await executeCommand("issue.add", {
      payload: capture(), actor: "project-manager",
    }, context);
    expect(seed.status).toBe("ok");
    if (seed.status !== "ok") return;
    const seedReceipt = seed.data as { issueId: string; operationId: string };
    expect(seedReceipt.operationId).toMatch(/^[0-9a-f-]{36}$/);
    const shown = await executeCommand("issue.show", { id: seedReceipt.issueId }, context);
    expect(shown.status).toBe("ok");
    if (shown.status !== "ok") return;
    const shownIssue = shown.data as { id: string; revision: number };
    expect(typeof shownIssue.revision).toBe("number");

    const triageDefinition = definition("issue.triage");
    const triageContract = getCommandSchemas(getCommandDefinitions()).find(({ id }) => id === "issue.triage");
    if (triageContract === undefined) throw new Error("missing canonical issue.triage command contract");
    const triageInput = {
      id: shownIssue.id,
      actor: "project-manager",
      payload: { reason: "publicly admitted numeric revision" },
    };
    const numericAdmission = admitCommandInput(triageDefinition, { ...triageInput, expect: shownIssue.revision }, triageContract);
    expect(numericAdmission.success).toBe(true);
    const missingAdmission = admitCommandInput(triageDefinition, triageInput, triageContract);
    expect(missingAdmission).toMatchObject({
      success: false,
      envelope: { status: "usage", code: "command.invalid-input" },
    });
    const stringAdmission = admitCommandInput(triageDefinition, { ...triageInput, expect: "not-a-revision" }, triageContract);
    expect(stringAdmission).toMatchObject({
      success: false,
      envelope: { status: "usage", code: "command.invalid-input" },
    });
    const beforeInvalidCas = await issueState(context);
    const missingCas = await executeCommand("issue.triage", triageInput, context);
    expect(missingCas).toMatchObject({ status: "usage", code: "command.invalid-input" });
    const stringCas = await executeCommand("issue.triage", { ...triageInput, expect: "not-a-revision" }, context);
    expect(stringCas).toMatchObject({ status: "usage", code: "command.invalid-input" });
    expect(await issueState(context)).toEqual(beforeInvalidCas);

    const numericTriage = await executeCommand("issue.triage", {
      ...triageInput, expect: shownIssue.revision, operationId: "public-numeric-triage",
    }, context);
    expect(numericTriage).toMatchObject({
      status: "ok",
      data: { issueId: shownIssue.id, revision: shownIssue.revision + 1, operationId: "public-numeric-triage" },
    });
    const beforeStale = await issueState(context);
    const stale = await executeCommand("issue.triage", {
      ...triageInput, expect: shownIssue.revision, operationId: "public-stale-triage",
    }, context);
    expect(stale).toMatchObject({ status: "refused", code: "issue.revision-conflict" });
    expect(await issueState(context)).toEqual(beforeStale);

    const beforeBlank = await issueState(context);
    const blank = await executeCommand("issue.add", {
      payload: capture({ sourceIdentity: "review/blank", rootCauseKey: "blank-root", acceptanceKey: "blank-accept", occurrenceKey: "blank-occ" }),
      operationId: "", actor: "project-manager",
    }, context);
    expect(blank).toMatchObject({
      status: "refused", code: "issue.invalid-payload", details: { paths: ["operationId"] },
    });
    expect(await issueState(context)).toEqual(beforeBlank);

    const beforeMalformed = await issueState(context);
    const malformed = await executeCommand("issue.add", { payload: {}, actor: "project-manager" }, context);
    // The nested payload shape is part of the admitted input contract on both
    // transports, so the public entry refuses it at admission with the grouped
    // per-field diagnostics rather than reaching the family's own mapper.
    expect(malformed).toMatchObject({
      status: "usage", code: "command.invalid-input",
      details: { diagnostics: expect.arrayContaining([
        expect.objectContaining({ path: "payload.rootCauseKey", code: "invalid_type", expected: "string", received: "undefined" }),
      ]) },
    });
    expect(await issueState(context)).toEqual(beforeMalformed);
    const nextGenerated = await executeCommand("issue.add", {
      payload: capture({ sourceIdentity: "review/next", rootCauseKey: "next-root", acceptanceKey: "next-accept", occurrenceKey: "next-occ" }),
      actor: "project-manager",
    }, context);
    expect(nextGenerated).toMatchObject({ status: "ok", data: { issueId: "I-000002" } });
    if (nextGenerated.status === "ok") expect((nextGenerated.data as { operationId: string }).operationId).toMatch(/^[0-9a-f-]{36}$/);

    const replayInput = capture({
      sourceIdentity: "review/replay", rootCauseKey: "replay-root", acceptanceKey: "replay-accept", occurrenceKey: "replay-occ",
    });
    const replayFirst = await executeCommand("issue.add", {
      payload: replayInput, operationId: "public-replay", actor: "project-manager",
    }, context);
    expect(replayFirst).toMatchObject({ status: "ok", data: { operationId: "public-replay" } });
    if (replayFirst.status !== "ok") return;
    const beforeReplay = await issueState(context);
    const replay = await executeCommand("issue.add", {
      payload: replayInput, operationId: "public-replay", actor: "project-manager",
    }, context);
    expect(replay).toEqual(replayFirst);
    expect(await issueState(context)).toEqual(beforeReplay);
    const conflict = await executeCommand("issue.add", {
      payload: { ...replayInput, title: "Conflicting request" },
      operationId: "public-replay", actor: "project-manager",
    }, context);
    expect(conflict).toMatchObject({ status: "refused", code: "store.operation-conflict" });
    expect(await issueState(context)).toEqual(beforeReplay);
  });

  test("closure payload requiredness follows effective disposition", async () => {
    const context = await testContext();
    const added = await executeCommand("issue.add", {
      payload: capture({ sourceIdentity: "review/closure-target", rootCauseKey: "closure-target", acceptanceKey: "closure-target", occurrenceKey: "closure-target" }),
      operationId: "closure-target-seed",
      actor: "project-manager",
    }, context);
    expect(added.status).toBe("ok");
    if (added.status !== "ok") return;
    const target = added.data as { issueId: string };
    const duplicateDefinition = definition("issue.duplicate");
    const duplicateContract = getCommandSchemas(getCommandDefinitions()).find(({ id }) => id === "issue.duplicate");
    if (duplicateContract === undefined) throw new Error("missing issue.duplicate contract");
    const composedSchema = duplicateDefinition.input;
    const resolvedAdmission = admitCommandInput(duplicateDefinition, {
      id: "I-000002",
      expect: 0,
      disposition: "resolved",
      payload: { reason: "acceptance verified", references: ["qa/evidence.md"], alignmentRef: "QA gate" },
      actor: "project-manager",
    }, duplicateContract, composedSchema);
    expect(resolvedAdmission.success).toBe(true);
    const waivedAdmission = admitCommandInput(duplicateDefinition, {
      id: "I-000002",
      expect: 0,
      disposition: "waived",
      payload: { reason: "outside accepted scope", scope: "legacy behavior", alignmentRef: "user approval" },
      actor: "project-manager",
    }, duplicateContract, composedSchema);
    expect(waivedAdmission.success).toBe(true);
    expect(admitCommandInput(duplicateDefinition, {
      id: "I-000002",
      expect: 0,
      disposition: "resolved",
      payload: { reason: "incomplete", references: ["qa/evidence.md"] },
      actor: "project-manager",
    }, duplicateContract, composedSchema).success).toBe(false);
    expect(admitCommandInput(duplicateDefinition, {
      id: "I-000002",
      expect: 0,
      disposition: "duplicate",
      payload: { reason: "same issue", canonicalIssueId: target.issueId },
      actor: "project-manager",
    }, duplicateContract, composedSchema).success).toBe(true);
    expect(admitCommandInput(duplicateDefinition, {
      id: "I-000002",
      expect: 0,
      disposition: "resolved",
      payload: { reason: "wrong branch", scope: "scope", alignmentRef: "approval" },
      actor: "project-manager",
    }, duplicateContract, composedSchema).success).toBe(false);
    // `obsolete` is an admitted disposition whose evidence rule belongs to the
    // ENGINE: the transport must not shadow `issue.invalid-disposition` (and its
    // removal-evidence recovery) with a generic payload refusal.
    expect(admitCommandInput(duplicateDefinition, {
      id: "I-000002",
      expect: 0,
      disposition: "obsolete",
      payload: { reason: "subject removed", references: ["commit abc123 deletes src/gone.ts"] },
      actor: "project-manager",
    }, duplicateContract, composedSchema).success).toBe(true);
    expect(admitCommandInput(duplicateDefinition, {
      id: "I-000002",
      expect: 0,
      disposition: "obsolete",
      payload: { reason: "subject removed" },
      actor: "project-manager",
    }, duplicateContract, composedSchema).success).toBe(true);
    // The published contract still declares the requirement the engine enforces.
    const closureSchema = getCommandSchemas(getCommandDefinitions()).find(({ id }) => id === "issue.close");
    expect(JSON.stringify(closureSchema?.descriptor?.payloads ?? closureSchema)).toContain("obsolete");
    // An explicitly null id is the same claim: the transport carries it so the
    // engine can name `issue.invalid-disposition` and its recovery, instead of
    // the schema answering with a generic payload error.
    expect(admitCommandInput(duplicateDefinition, {
      id: "I-000002",
      expect: 0,
      disposition: "obsolete",
      payload: { reason: "subject removed", references: ["commit abc123 deletes src/gone.ts"], canonicalIssueId: null },
      actor: "project-manager",
    }, duplicateContract, composedSchema).success).toBe(true);

    const duplicateSource = await executeCommand("issue.add", {
      payload: capture({ sourceIdentity: "review/closure-duplicate", rootCauseKey: "closure-duplicate", acceptanceKey: "closure-duplicate", occurrenceKey: "closure-duplicate" }),
      operationId: "closure-duplicate-seed",
      actor: "project-manager",
    }, context);
    expect(duplicateSource.status).toBe("ok");
    if (duplicateSource.status !== "ok") return;
    const duplicate = duplicateSource.data as { issueId: string; revision: number };
    const duplicateClosure = await executeCommand("issue.close", {
      id: duplicate.issueId,
      expect: duplicate.revision,
      disposition: "duplicate",
      payload: { reason: "same issue", canonicalIssueId: target.issueId },
      operationId: "closure-duplicate",
      actor: "project-manager",
    }, context);
    expect(duplicateClosure).toMatchObject({ status: "ok" });

    const unresolvedSource = await executeCommand("issue.add", {
      payload: capture({ sourceIdentity: "review/closure-default", rootCauseKey: "closure-default", acceptanceKey: "closure-default", occurrenceKey: "closure-default" }),
      operationId: "closure-default-seed",
      actor: "project-manager",
    }, context);
    expect(unresolvedSource.status).toBe("ok");
    if (unresolvedSource.status !== "ok") return;
    const unresolved = unresolvedSource.data as { issueId: string; revision: number };
    const missingReferences = await executeCommand("issue.close", {
      id: unresolved.issueId,
      expect: unresolved.revision,
      payload: { reason: "acceptance verified", alignmentRef: "QA gate" },
      operationId: "closure-default",
      actor: "project-manager",
    }, context);
    expect(missingReferences).toMatchObject({ status: "usage", code: "command.invalid-input" });
    const invalidOpen = await executeCommand("issue.duplicate", {
      id: unresolved.issueId,
      expect: unresolved.revision,
      disposition: "open",
      payload: { reason: "not terminal" },
      operationId: "closure-open",
      actor: "project-manager",
    }, context);
    expect(invalidOpen).toMatchObject({ status: "usage", code: "command.invalid-input" });

    // The null id's refusal comes from the engine, with the disposition's own
    // recovery — never the transport's generic payload error.
    const obsoleteSource = await executeCommand("issue.add", {
      payload: capture({ sourceIdentity: "review/closure-obsolete-null", rootCauseKey: "closure-obsolete-null", acceptanceKey: "closure-obsolete-null", occurrenceKey: "closure-obsolete-null" }),
      operationId: "closure-obsolete-null-seed",
      actor: "project-manager",
    }, context);
    expect(obsoleteSource.status).toBe("ok");
    if (obsoleteSource.status !== "ok") return;
    const obsolete = obsoleteSource.data as { issueId: string; revision: number };
    const nullCanonical = await executeCommand("issue.close", {
      id: obsolete.issueId,
      expect: obsolete.revision,
      disposition: "obsolete",
      payload: { reason: "subject removed", references: ["commit abc123 deletes src/gone.ts"], canonicalIssueId: null },
      operationId: "closure-obsolete-null",
      actor: "project-manager",
    }, context);
    expect(nullCanonical).toMatchObject({ status: "refused", code: "issue.invalid-disposition" });
    expect(JSON.stringify(nullCanonical)).toContain("takes no canonicalIssueId");
  });

  test("malformed capture is rejected without creating an issue", async () => {
    const context = await testContext();
    const result = await definition("issue.add").execute({ payload: {}, operationId: "bad-capture", actor: "project-manager" }, context);
    expect(result.status).toBe("refused");
    const page = await definition("issue.list").execute({}, context);
    expect(page.status).toBe("ok");
    if (page.status === "ok") expect((page.data as { items: unknown[] }).items).toHaveLength(0);
  });

  test("non-reopen refusals carry operation-accurate recovery, never reopen-specific guidance", async () => {
    const context = await testContext();
    // A capture whose payload names individual fields: the recovery must point
    // at those fields, not at a `payload.reason` that add does not accept.
    const invalid = await definition("issue.add").execute({ payload: { title: "only a title" }, operationId: "bad-capture-fields", actor: "project-manager" }, context);
    expect(invalid.status).toBe("refused");
    const invalidRecovery = invalid.status === "refused" ? invalid.details?.recovery : undefined;
    expect(String(invalidRecovery)).toContain("Correct the payload field(s) named in this refusal");
    expect(String(invalidRecovery)).not.toContain("payload.reason");
    // A malformed --payload string (no field paths): guidance is about parsing,
    // and never directs the caller to show an issue that was never created.
    const malformed = await definition("issue.add").execute({ payload: "{not json", operationId: "bad-capture-json", actor: "project-manager" }, context);
    expect(malformed.status).toBe("refused");
    const malformedRecovery = malformed.status === "refused" ? malformed.details?.recovery : undefined;
    expect(String(malformedRecovery)).toContain("parses as a JSON object");
    expect(String(malformedRecovery)).not.toContain("Run mstar issue show");
    // An unauthorized seat keeps its actor-scoped guidance rather than reopen prose.
    const scoped = await definition("issue.add").execute({ payload: capture(), operationId: "bad-capture-seat", actor: "qc-specialist" }, context);
    expect(scoped.status).toBe("refused");
    const scopedRecovery = scoped.status === "refused" ? scoped.details?.recovery : undefined;
    expect(String(scopedRecovery)).toContain("As an authorized actor");
    expect(String(scopedRecovery)).not.toContain("payload.reason");
  });

  test("reads list, show and export data from the same store", async () => {
    const context = await testContext();
    const added = await definition("issue.add").execute({ payload: capture(), operationId: "capture-1", actor: "project-manager" }, context);
    expect(added.status).toBe("ok");
    if (added.status !== "ok") return;
    const id = (added.data as { issueId: string }).issueId;
    const listed = await definition("issue.list").execute({}, context);
    const shown = await definition("issue.show").execute({ id }, context);
    const exported = await definition("issue.export").execute({ id }, context);
    expect(listed.status).toBe("ok");
    expect(shown.status).toBe("ok");
    expect(exported.status).toBe("ok");
    if (listed.status === "ok") expect((listed.data as { items: Array<{ id: string }> }).items.map(({ id: itemId }) => itemId)).toContain(id);
    if (shown.status === "ok") expect(shown.data).toMatchObject({ id, title: "Finding" });
    if (exported.status === "ok") expect(exported.data).toMatchObject({ id, title: "Finding" });
  });

  test("collaboration command evidence: list and show carry the read's own observation", async () => {
    const context = await testContext();
    const added = await definition("issue.add").execute({ payload: capture(), operationId: "capture-evidence", actor: "project-manager" }, context);
    expect(added.status).toBe("ok");
    if (added.status !== "ok") return;
    const { issueId } = added.data as { issueId: string };

    const listed = await definition("issue.list").execute({}, context);
    expect(listed.status).toBe("ok");
    if (listed.status !== "ok") return;
    const page = listed.data as {
      storeRevision: number;
      collaboration: { scope: { kind: string; key: string }; completeness: string; asOf: string; revision: number };
    };
    expect(page.collaboration.completeness).toBe("complete");
    expect(page.collaboration.revision).toBe(page.storeRevision);
    expect(page.collaboration.scope.kind).toBe("query");
    expect(page.collaboration.scope.key.startsWith("issues:")).toBe(true);
    expect(Number.isNaN(Date.parse(page.collaboration.asOf))).toBe(false);

    const shown = await definition("issue.show").execute({ id: issueId }, context);
    expect(shown.status).toBe("ok");
    if (shown.status !== "ok") return;
    const detail = shown.data as { collaboration: { scope: { kind: string; key: string }; revision: number } };
    expect(detail.collaboration).toMatchObject({ scope: { kind: "query", key: `issue:${issueId}` }, revision: page.storeRevision });
  });

  test("actor-only disposition closes an issue without session authority", async () => {
    const context = await testContext();
    const added = await definition("issue.add").execute({ payload: capture(), operationId: "capture-2", actor: "project-manager" }, context);
    expect(added.status).toBe("ok");
    if (added.status !== "ok") return;
    const receipt = added.data as { issueId: string; revision: number };
    const closed = await definition("issue.close").execute({
      id: receipt.issueId, payload: { reason: "done", references: ["qa.md"], alignmentRef: "QA approved" },
      operationId: "actor-only-close", actor: "project-manager", expect: receipt.revision,
    }, context);
    expect(closed.status).toBe("ok");
    const shown = await definition("issue.show").execute({ id: receipt.issueId }, context);
    expect(shown.status).toBe("ok");
    if (shown.status === "ok") expect(shown.data).toMatchObject({ id: receipt.issueId, revision: receipt.revision + 1, disposition: "resolved" });
  });
  test("stale issue revision is refused without changing triage state", async () => {
    const context = await testContext();
    const added = await definition("issue.add").execute({ payload: capture(), operationId: "capture-stale", actor: "project-manager" }, context);
    expect(added.status).toBe("ok");
    if (added.status !== "ok") return;
    const receipt = added.data as { issueId: string; revision: number };
    const triaged = await definition("issue.triage").execute({
      id: receipt.issueId, payload: { reason: "reclassify", severity: "low" },
      operationId: "stale-triage", actor: "project-manager", expect: receipt.revision - 1,
    }, context);
    expect(triaged.status === "refused" ? triaged.details?.recovery : undefined).toBe(`Run \`mstar issue show --id ${receipt.issueId}\` against the same harness selection if one was supplied, then rerun the original command with \`--expect <current-revision>\` added or replacing the stale value, keeping \`--operation-id\`, \`--actor\`, and the original payload unchanged.`);
    const shown = await definition("issue.show").execute({ id: receipt.issueId }, context);
    expect(shown.status).toBe("ok");
    if (shown.status === "ok") expect(shown.data).toMatchObject({ id: receipt.issueId, revision: receipt.revision, severity: "high" });
  });
  test("stale close revision recovery names the CLI flag and close verb", async () => {
    const context = await testContext();
    const added = await definition("issue.add").execute({ payload: capture(), operationId: "capture-stale-close", actor: "project-manager" }, context);
    expect(added.status).toBe("ok");
    if (added.status !== "ok") return;
    const receipt = added.data as { issueId: string; revision: number };
    const closed = await definition("issue.close").execute({
      id: receipt.issueId, payload: { reason: "done", references: ["qa.md"], alignmentRef: "QA approved" },
      operationId: "stale-close", actor: "project-manager", expect: receipt.revision - 1,
    }, context);
    expect(closed.status === "refused" ? closed.details?.recovery : undefined).toBe(
      `Run \`mstar issue show --id ${receipt.issueId}\` against the same harness selection if one was supplied, then rerun the original command with \`--expect <current-revision>\` added or replacing the stale value, keeping \`--operation-id\`, \`--actor\`, and the original payload unchanged.`,
    );
  });

  test("payload JSON strings decode and expose domain schema links", async () => {
    const context = await testContext();
    const command = definition("issue.add");
    const result = await command.execute({
      payload: JSON.stringify(capture()), operationId: "capture-json", actor: "project-manager",
    }, context);
    expect(result.status).toBe("ok");
    expect(command.payloads).toHaveProperty("payload");
    expect(command.effects).toEqual(["write"]);
    expect(definition("issue.export").effects).toEqual(["read"]);
  });
  test("--expect help documents revision CAS only for CAS-enforcing issue commands", () => {
    const commands = getCommandDefinitions().filter((command) =>
      command.id.startsWith("issue.") && command.cli.options.some((option) => option.key === "expect"),
    );
    const casVerbs = ["triage", "close", "waive", "duplicate", "supersede", "reopen", "link"];
    const nonCasVerbs = ["add", "list", "show", "export", "occurrence"];
    for (const verb of casVerbs) {
      const command = commands.find((item) => item.id === `issue.${verb}`);
      expect(command).toBeDefined();
      const help = command?.cli.options.find((option) => option.key === "expect")?.help ?? "";
      expect(help).toContain("revision CAS, not an execution token");
    }
    for (const verb of nonCasVerbs) {
      const command = commands.find((item) => item.id === `issue.${verb}`);
      expect(command).toBeDefined();
      const help = command?.cli.options.find((option) => option.key === "expect")?.help ?? "";
      expect(help).not.toContain("revision CAS");
    }
  });

  test("payload schema exposes registry constraints and refusals identify invalid and missing paths", async () => {
    const context = await testContext();
    const command = definition("issue.add");
    const schema = command.payloads?.payload?.schema;
    expect(schema?.safeParse({}).success).toBe(false);
    expect(schema?.safeParse(capture()).success).toBe(true);

    const invalid = await command.execute({
      payload: { ...capture(), title: 42 },
      operationId: "invalid-payload",
      actor: "project-manager",
    }, context);
    expect(invalid.status).toBe("refused");
    if (invalid.status === "refused") {
      expect(invalid.details?.paths).toContain("payload.title");
      // The nested failure is projected through the shared input-aware decoder:
      // a per-field code/expected/received fact, not a prose name list.
      expect(invalid.details?.diagnostics).toContainEqual(expect.objectContaining({
        path: "payload.title", code: "invalid_type", expected: "string", received: "42",
      }));
    }

    const missingMutation = await command.execute({ payload: capture() }, context);
    expect(missingMutation.status).toBe("refused");
    if (missingMutation.status === "refused") expect(missingMutation.details?.paths).toEqual(["actor"]);
  });

  test("a nested payload enum violation carries its per-field facts", async () => {
    const context = await testContext();
    const invalid = await definition("issue.add").execute({
      payload: { ...capture(), kind: "not-a-kind" },
      operationId: "invalid-enum",
      actor: "project-manager",
    }, context);
    expect(invalid.status).toBe("refused");
    if (invalid.status !== "refused") return;
    expect(invalid.details?.diagnostics).toContainEqual(expect.objectContaining({
      path: "payload.kind",
      code: "invalid_value",
      expected: "bug | risk | improvement | request | decision | review-obligation",
      received: "not-a-kind",
    }));
  });

  test("an aggregated capture failure keeps its typed engine causes alongside the family paths", async () => {
    const context = await testContext();
    const ambiguous = capture({ sourceIdentity: "unknown", rootCauseKey: "unknown", acceptanceKey: "?" });
    const refused = await definition("issue.add").execute({ payload: ambiguous, operationId: "ambiguous", actor: "project-manager" }, context);
    expect(refused.status).toBe("refused");
    if (refused.status !== "refused") return;
    expect(refused.code).toBe("issue.ambiguous-identity");
    // The engine's structured causes survive the family mapper instead of
    // being dropped when the family has its own paths to report. Both guessed
    // keys are one dedup identity, so the body reports each of them.
    const causes = refused.details?.causes as Array<{ code: string }> | undefined;
    expect(causes?.length).toBeGreaterThanOrEqual(2);
    expect(causes?.every((cause) => cause.code === "issue.ambiguous-identity")).toBe(true);
  });

  test("a declared string-or-null payload field keeps its type instead of accepting any JSON", async () => {
    const context = await testContext();
    // `IssueTriage.owner` is the registry's `"string | null"` field: the
    // published schema must reject a value the domain does not declare, not
    // fall back to an unbounded `z.unknown()`.
    const triage = definition("issue.triage").payloads?.payload?.schema;
    expect(triage?.safeParse({ reason: "reclassify", owner: "reviewer" }).success).toBe(true);
    expect(triage?.safeParse({ reason: "reclassify", owner: null }).success).toBe(true);
    expect(triage?.safeParse({ reason: "reclassify", owner: 7 }).success).toBe(false);
    expect(triage?.safeParse({ reason: "reclassify", owner: { role: "pm" } }).success).toBe(false);

    const added = await definition("issue.add").execute({ payload: capture(), operationId: "capture-owner", actor: "project-manager" }, context);
    expect(added.status).toBe("ok");
    if (added.status !== "ok") return;
    const receipt = added.data as { issueId: string; revision: number };
    const typed = await definition("issue.triage").execute({
      id: receipt.issueId, payload: { reason: "reclassify", owner: "reviewer" },
      operationId: "triage-owner", actor: "project-manager", expect: receipt.revision,
    }, context);
    expect(typed.status).toBe("ok");
    const shown = await definition("issue.show").execute({ id: receipt.issueId }, context);
    if (shown.status === "ok") expect(shown.data).toMatchObject({ owner: "reviewer" });
  });
  test("triage corrects the title without touching the dedup identity", async () => {
    const context = await testContext();
    const added = await definition("issue.add").execute({
      payload: capture(), operationId: "capture-title", actor: "project-manager",
    }, context);
    expect(added.status).toBe("ok");
    if (added.status !== "ok") return;
    const receipt = added.data as { issueId: string; revision: number };
    const before = await definition("issue.show").execute({ id: receipt.issueId }, context);
    expect(before.status).toBe("ok");
    if (before.status !== "ok") return;
    const beforeIssue = before.data as { revision: number; title: string; identityKey: string };
    expect(beforeIssue.title).toBe("Finding");

    const triaged = await definition("issue.triage").execute({
      id: receipt.issueId, payload: { reason: "sharpen the finding title", title: "Corrected finding title" },
      operationId: "triage-title", actor: "project-manager", expect: beforeIssue.revision,
    }, context);
    expect(triaged).toMatchObject({ status: "ok", data: { revision: beforeIssue.revision + 1 } });
    const after = await definition("issue.show").execute({ id: receipt.issueId }, context);
    expect(after).toMatchObject({
      status: "ok",
      data: { title: "Corrected finding title", revision: beforeIssue.revision + 1, identityKey: beforeIssue.identityKey },
    });

    // The corrected title survives a recapture of the same identity: another
    // observation of one finding never rewrites the issue row.
    const recaptured = await definition("issue.add").execute({
      payload: capture({ occurrenceKey: "occ-2", title: "Stale title from the source" }),
      operationId: "capture-title-again", actor: "project-manager",
    }, context);
    expect(recaptured).toMatchObject({ status: "ok", data: { issueId: receipt.issueId, created: false } });
    const settled = await definition("issue.show").execute({ id: receipt.issueId }, context);
    if (settled.status === "ok") expect(settled.data).toMatchObject({ title: "Corrected finding title" });
  });

  test("a blank triage title is refused without a write", async () => {
    const context = await testContext();
    const added = await definition("issue.add").execute({
      payload: capture(), operationId: "capture-blank-title", actor: "project-manager",
    }, context);
    expect(added.status).toBe("ok");
    if (added.status !== "ok") return;
    const receipt = added.data as { issueId: string; revision: number };
    const before = await issueState(context);

    const blank = await definition("issue.triage").execute({
      id: receipt.issueId, payload: { reason: "sharpen the finding title", title: "  " },
      operationId: "triage-blank-title", actor: "project-manager", expect: receipt.revision,
    }, context);
    expect(blank).toMatchObject({
      status: "refused",
      code: "issue.invalid-payload",
      details: { paths: ["payload.title"] },
    });
    expect(await issueState(context)).toEqual(before);
  });

  test("omitted replay ids are fresh per mutation while explicit blank remains invalid without a write", async () => {
    const context = await testContext();
    const command = definition("issue.add");
    const first = await command.execute({
      payload: capture({ sourceIdentity: "review/auto-1", rootCauseKey: "auto-root-1", occurrenceKey: "auto-occ-1" }),
      actor: "project-manager",
    }, context);
    const second = await command.execute({
      payload: capture({ sourceIdentity: "review/auto-2", rootCauseKey: "auto-root-2", occurrenceKey: "auto-occ-2" }),
      actor: "project-manager",
    }, context);
    expect(first.status).toBe("ok");
    expect(second.status).toBe("ok");
    if (first.status !== "ok" || second.status !== "ok") return;
    const firstReceipt = first.data as { issueId: string; revision: number; operationId: string };
    const secondReceipt = second.data as { issueId: string; revision: number; operationId: string };
    expect(firstReceipt.operationId).not.toBe(secondReceipt.operationId);
    expect(firstReceipt.operationId).toMatch(/^[0-9a-f-]{36}$/);
    const blank = await command.execute({
      payload: capture({ sourceIdentity: "review/blank", rootCauseKey: "blank-root", occurrenceKey: "blank-occ" }),
      operationId: "",
      actor: "project-manager",
    }, context);
    expect(blank).toMatchObject({ status: "refused", code: "issue.invalid-payload", details: { paths: ["operationId"] } });
    const afterBlank = await definition("issue.list").execute({}, context);
    expect(afterBlank.status).toBe("ok");
    if (afterBlank.status === "ok") expect((afterBlank.data as { items: unknown[] }).items).toHaveLength(2);
    const next = await command.execute({
      payload: capture({ sourceIdentity: "review/auto-3", rootCauseKey: "auto-root-3", occurrenceKey: "auto-occ-3" }),
      actor: "project-manager",
    }, context);
    expect(next.status).toBe("ok");
    if (next.status === "ok") expect((next.data as { issueId: string }).issueId).toBe("I-000003");

    const shown = await definition("issue.show").execute({ id: firstReceipt.issueId }, context);
    expect(shown.status).toBe("ok");
    if (shown.status !== "ok") return;
    const current = shown.data as { id: string; revision: number };
    const triaged = await definition("issue.triage").execute({
      id: current.id, payload: { reason: "reclassify", severity: "low" },
      operationId: "triage-from-show", actor: "project-manager", expect: current.revision,
    }, context);
    expect(triaged).toMatchObject({ status: "ok", data: { operationId: "triage-from-show", issueId: current.id } });
    const final = await definition("issue.show").execute({ id: current.id }, context);
    expect(final).toMatchObject({ status: "ok", data: { id: current.id, revision: current.revision + 1, severity: "low" } });
  });

  test("explicit replay ids replay once and reject conflicting reuse without mutation", async () => {
    const context = await testContext();
    const command = definition("issue.add");
    const input = capture();
    const first = await command.execute({ payload: input, operationId: "capture-replay", actor: "project-manager" }, context);
    expect(first.status).toBe("ok");
    if (first.status !== "ok") return;
    const replay = await command.execute({ payload: input, operationId: "capture-replay", actor: "project-manager" }, context);
    expect(replay).toEqual(first);
    expect(replay).toMatchObject({ data: { operationId: "capture-replay" } });
    const conflict = await command.execute({
      payload: capture({ title: "Different issue", occurrenceKey: "different-occurrence" }),
      operationId: "capture-replay", actor: "project-manager",
    }, context);
    expect(conflict).toMatchObject({ status: "refused", code: "store.operation-conflict" });
    const page = await definition("issue.list").execute({}, context);
    expect(page.status).toBe("ok");
    if (page.status === "ok") expect((page.data as { items: unknown[] }).items).toHaveLength(1);
  });

  test("published move action reassigns the project under issue and store revision CAS", async () => {
    const context = await testContext();
    const added = await executeCommand("issue.add", {
      payload: capture(), operationId: "move-seed", actor: "project-manager",
    }, context);
    expect(added.status).toBe("ok");
    if (added.status !== "ok") return;
    const seed = added.data as { issueId: string; revision: number };
    const harnessDir = context.controlRoot;
    if (harnessDir === null) throw new Error("test context must provide an isolated harness");
    await registerProject({ harnessDir }, { projectId: "proj-b", title: "Project B", relativePath: "proj-b" }, { operationId: "move-project-b" });

    const command = definition("issue.move");
    const contract = getCommandSchemas(getCommandDefinitions()).find((entry) => entry.id === command.id);
    if (contract === undefined) throw new Error("missing issue.move contract");
    expect(admitCommandInput(command, {
      id: seed.issueId, actor: "project-manager", expect: seed.revision, payload: { projectId: "proj-b", reason: "belongs to b" },
    }, contract).success).toBe(false);
    expect(command.requirements).toContainEqual(expect.objectContaining({ name: "expect", route: "cli", required: true }));
    expect(command.requirements).toContainEqual(expect.objectContaining({
      name: "expectStore", route: "cli", required: true, condition: { field: "discard", present: false },
    }));

    const beforeMove = await issueState(context);
    const beforePage = await definition("issue.list").execute({}, context);
    if (beforePage.status !== "ok") throw new Error("the seeded store answered no issue page");
    const beforeRevision = (beforePage.data as { storeRevision: number }).storeRevision;
    const stale = await command.execute({
      id: seed.issueId, expect: seed.revision, expectStore: beforeRevision - 1,
      actor: "project-manager", operationId: "move-stale-store",
      payload: { projectId: "proj-b", reason: "stale store view" },
    }, context);
    expect(stale).toMatchObject({ status: "refused", code: "milestone.revision-conflict" });
    expect(await issueState(context)).toEqual(beforeMove);

    const moved = await command.execute({
      id: seed.issueId, expect: seed.revision, expectStore: beforeRevision,
      actor: "project-manager", operationId: "move-public",
      payload: { projectId: "proj-b", reason: "belongs to b" },
    }, context);
    expect(moved).toMatchObject({
      status: "ok",
      code: "issue.move.ok",
      data: { issueId: seed.issueId, revision: seed.revision + 1, operationId: "move-public" },
    });
    const shown = await executeCommand("issue.show", { id: seed.issueId }, context);
    expect(shown).toMatchObject({ status: "ok", data: { projectId: "proj-b", milestoneId: null } });

    const afterMove = await issueState(context);
    const afterPage = await definition("issue.list").execute({}, context);
    if (afterPage.status !== "ok") throw new Error("the moved store answered no issue page");
    const afterRevision = (afterPage.data as { storeRevision: number }).storeRevision;
    const refused = await command.execute({
      id: seed.issueId, expect: seed.revision + 1, expectStore: afterRevision,
      actor: "project-manager", operationId: "move-absent",
      payload: { projectId: "proj-absent", reason: "typo" },
    }, context);
    expect(refused).toMatchObject({ status: "refused", code: "issue.not-found" });
    if (refused.status === "refused") {
      expect(refused.details?.projectId).toBe("proj-absent");
      expect(refused.details?.recovery).toEqual(expect.stringContaining("mstar project register"));
    }
  });

  test("the move verb publishes --to-authority, --discard and the unsupported combinations", async () => {
    const command = definition("issue.move");
    expect(command.cli.options).toContainEqual(expect.objectContaining({ key: "toAuthority", flags: "--to-authority <repo-key>" }));
    expect(command.cli.options).toContainEqual(expect.objectContaining({ key: "discard", flags: "--discard" }));
    expect(command.input.safeParse({
      id: "I-000001", actor: "project-manager", expect: 1, expectStore: 0,
      payload: { projectId: "proj-b", reason: "belongs to b" }, toAuthority: "github.com/acme/elsewhere",
    }).success).toBe(true);
    expect(command.input.safeParse({
      id: "I-000001", actor: "project-manager", expect: 1, expectStore: 0,
      payload: { projectId: "proj-b", reason: "belongs to b" }, discard: true,
    }).success).toBe(true);

    const context = await testContext();
    const added = await executeCommand("issue.add", { payload: capture(), operationId: "move-staged-seed", actor: "project-manager" }, context);
    expect(added.status).toBe("ok");
    if (added.status !== "ok") return;
    const seed = added.data as { issueId: string; revision: number };
    const page = await definition("issue.list").execute({}, context);
    if (page.status !== "ok") throw new Error("the seeded store answered no issue page");
    const storeRevision = (page.data as { storeRevision: number }).storeRevision;

    const discardedLocally = await command.execute({
      id: seed.issueId, expect: seed.revision, expectStore: storeRevision,
      actor: "project-manager", operationId: "move-discard-local", discard: true,
      payload: { projectId: "proj-b", reason: "nothing to abandon" },
    }, context);
    expect(discardedLocally).toMatchObject({ status: "refused", code: "issue.scope-refused", details: { paths: ["discard"] } });
    if (discardedLocally.status === "refused") {
      expect(discardedLocally.details?.recovery).toEqual(expect.stringContaining("--to-authority"));
      expect(discardedLocally.message).toEqual(expect.stringContaining("--to-authority"));
    }
    const blankAuthority = await command.execute({
      id: seed.issueId, expect: seed.revision, expectStore: storeRevision,
      actor: "project-manager", operationId: "move-blank-authority", toAuthority: "  ",
      payload: { projectId: "proj-b", reason: "blank authority" },
    }, context);
    expect(blankAuthority).toMatchObject({ status: "refused", code: "issue.scope-refused" });
    const unknownAuthority = await command.execute({
      id: seed.issueId, expect: seed.revision, expectStore: storeRevision,
      actor: "project-manager", operationId: "move-unknown-authority",
      toAuthority: "github.com/acme/never-created-authority",
      payload: { projectId: "proj-b", reason: "typo" },
    }, context);
    expect(unknownAuthority).toMatchObject({ status: "refused", code: "collaboration.not-initialized" });
    if (unknownAuthority.status === "refused") {
      expect(unknownAuthority.details?.recovery).toEqual(expect.stringContaining("mstar store init"));
    }
    const shown = await executeCommand("issue.show", { id: seed.issueId }, context);
    expect(shown).toMatchObject({ status: "ok", data: { projectId: "proj-a", revision: seed.revision } });

    const discarded = await command.execute({
      id: seed.issueId, expect: seed.revision,
      actor: "project-manager", operationId: "move-discard-authority", discard: true,
      toAuthority: "github.com/acme/never-created-authority",
      payload: { projectId: "proj-b", reason: "abandon a staged move" },
    }, context);
    expect(discarded).toMatchObject({
      status: "refused",
      code: "collaboration.move-phase-invalid",
      details: { operation_id: "move-discard-authority" },
    });
    const storeBase = await command.execute({
      id: seed.issueId, expect: seed.revision, expectStore: storeRevision,
      actor: "project-manager", operationId: "move-discard-store-base", discard: true,
      toAuthority: "github.com/acme/never-created-authority",
      payload: { projectId: "proj-b", reason: "abandon with a lane base" },
    }, context);
    expect(storeBase).toMatchObject({ status: "refused", code: "issue.invalid-payload", details: { paths: ["expectStore"] } });
    for (const flag of ["input", "out"] as const) {
      const handoffOnly = await command.execute({
        id: seed.issueId, expect: seed.revision, expectStore: storeRevision,
        actor: "project-manager", operationId: `move-handoff-no-authority-${flag}`,
        ...(flag === "input" ? { input: "/nonexistent/handoff.json" } : { out: "/nonexistent/handoff.json" }),
        payload: { projectId: "proj-b", reason: "handoff without an authority" },
      }, context);
      expect(handoffOnly).toMatchObject({
        status: "refused",
        code: "issue.scope-refused",
        details: { paths: [flag] },
      });
      if (handoffOnly.status === "refused") {
        expect(handoffOnly.details?.recovery).toEqual(expect.stringContaining("--to-authority"));
      }
    }
    const after = await executeCommand("issue.show", { id: seed.issueId }, context);
    expect(after).toMatchObject({ status: "ok", data: { projectId: "proj-a", revision: seed.revision } });
  }, 60_000);

  test("milestone project mismatch refusal names the cause and both alignment routes", () => {
    const envelope = milestoneFailure(
      "milestone.assign",
      Object.assign(new Error("Issue does not belong to the requested project"), { code: "milestone.project-mismatch" }),
    );
    expect(envelope).toMatchObject({ status: "refused", code: "milestone.project-mismatch" });
    expect(envelope.details?.recovery).toEqual(
      expect.stringContaining("The issue and the milestone must belong to the same project"),
    );
    expect(envelope.details?.recovery).toEqual(expect.stringContaining("mstar issue move"));
    expect(envelope.details?.recovery).toEqual(expect.stringContaining("--expect-store"));
    expect(envelope.details?.recovery).toEqual(expect.stringContaining("mstar milestone add"));
  });

  test("discard through the public verb requires the issue-write seat and refuses without mutating", async () => {
    const context = await testContext();
    const added = await executeCommand("issue.add", { payload: capture(), operationId: "discard-seat-seed", actor: "project-manager" }, context);
    expect(added.status).toBe("ok");
    if (added.status !== "ok") return;
    const seed = added.data as { issueId: string; revision: number };
    const before = await issueState(context);
    const refused = await definition("issue.move").execute({
      id: seed.issueId, expect: seed.revision,
      actor: "leaf-observer", operationId: "discard-without-seat", discard: true,
      toAuthority: "github.com/acme/discard-seat-destination",
      payload: { projectId: "proj-a", reason: "not my seat" },
    }, context);
    expect(refused).toMatchObject({ status: "refused", code: "issue.scope-refused" });
    if (refused.status === "refused") expect(refused.message).toEqual(expect.stringContaining("project-manager"));
    expect(await issueState(context)).toEqual(before);
    const shown = await executeCommand("issue.show", { id: seed.issueId }, context);
    expect(shown).toMatchObject({ status: "ok", data: { revision: seed.revision } });
  }, 60_000);

  test("the move verb refuses a missing --expect at runtime unless a handoff document supplies the peer half", async () => {
    const context = await testContext();
    const added = await executeCommand("issue.add", { payload: capture(), operationId: "move-expect-seed", actor: "project-manager" }, context);
    expect(added.status).toBe("ok");
    if (added.status !== "ok") return;
    const seed = added.data as { issueId: string; revision: number };
    const page = await definition("issue.list").execute({}, context);
    if (page.status !== "ok") throw new Error("the seeded store answered no issue page");
    const expectStore = (page.data as { storeRevision: number }).storeRevision;
    const before = await issueState(context);
    const command = definition("issue.move");

    const noExpect = await command.execute({
      id: seed.issueId, expectStore,
      actor: "project-manager", operationId: "move-expect-missing",
      payload: { projectId: "proj-a", reason: "no revision" },
    }, context);
    expect(noExpect).toMatchObject({ status: "refused", code: "issue.invalid-payload" });
    if (noExpect.status === "refused") {
      expect(noExpect.details?.paths).toEqual(["expect"]);
      expect(noExpect.details?.recovery).toEqual(expect.stringContaining("--expect"));
    }
    expect(await issueState(context)).toEqual(before);

    const stagedNoExpect = await command.execute({
      id: seed.issueId, expectStore,
      actor: "project-manager", operationId: "move-expect-staged",
      toAuthority: "github.com/acme/never-created-authority",
      payload: { projectId: "proj-b", reason: "staged without a CAS" },
    }, context);
    expect(stagedNoExpect).toMatchObject({ status: "refused", code: "issue.invalid-payload", details: { paths: ["expect"] } });

    const handoff = await command.execute({
      id: seed.issueId, expectStore,
      actor: "project-manager", operationId: "move-expect-handoff",
      toAuthority: "github.com/acme/never-created-authority",
      input: "/nonexistent/handoff.json",
      payload: { projectId: "proj-b", reason: "peer half" },
    }, context);
    expect(handoff).toMatchObject({ status: "refused", code: "issue.invalid-payload", details: { paths: ["input"] } });
  }, 60_000);

  test("addressed issue mutations publish issue id and revision CAS minima", () => {
    const addressed = ["occurrence", "triage", "close", "reopen", "move", "waive", "duplicate", "supersede", "link"];
    for (const verb of addressed) {
      const command = definition(`issue.${verb}`);
      for (const route of ["cli", "mcp"] as const) {
        expect(command.requirements).toContainEqual(expect.objectContaining({ name: "id", route, required: true }));
      }
      expect(command.cli.options).toContainEqual(expect.objectContaining({ key: "id", required: true }));
      const missingId = command.input.safeParse({ actor: "project-manager" });
      expect(missingId.success).toBe(false);
    }
    for (const verb of ["add", "export"]) {
      const command = definition(`issue.${verb}`);
      expect(command.requirements).not.toContainEqual(expect.objectContaining({ name: "id", required: true }));
      expect(command.cli.options).toContainEqual(expect.objectContaining({ key: "id", required: false }));
    }
    for (const verb of ["triage", "close", "reopen", "move", "waive", "duplicate", "supersede", "link"]) {
      const conditional = verb === "move"
        ? { condition: { field: "input", present: false } }
        : {};
      expect(definition(`issue.${verb}`).requirements).toContainEqual(
        expect.objectContaining({ name: "expect", required: true, constraint: expect.stringContaining("mstar issue show"), ...conditional }),
      );
      const missingCas = definition(`issue.${verb}`).input.safeParse({
        id: "I-000001", actor: "project-manager", payload: {},
      });
      if (verb === "move") {
        const conditionalRequired = definition(`issue.${verb}`).requirements.filter(
          (entry) => entry.required === true && entry.condition !== undefined,
        );
        expect(conditionalRequired).toContainEqual(
          expect.objectContaining({ name: "expect", condition: { field: "input", present: false } }),
        );
        expect(definition(`issue.${verb}`).input.safeParse({
          id: "I-000001", actor: "project-manager", expectStore: 0, payload: {},
        }).success).toBe(true);
        continue;
      }
      expect(missingCas.success).toBe(false);
    }
  });

  test("published issue commands are exactly the engine action vocabulary plus the batch verb, in order", () => {
    // The family derives its verbs from the engine table, so this cannot drift;
    // the assertion pins the published surface to that one source. `batch`
    // composes those verbs, so it is published beside them, not inside the
    // single-item payload/CAS vocabulary.
    expect(getCommandDefinitions().filter((command) => command.id.startsWith("issue.")).map((command) => command.id))
      .toEqual([...ISSUE_ACTION_NAMES.map((verb) => `issue.${verb}`), "issue.batch"]);
  });

  test("a malformed optional payload field refuses through the CLI from the shared schema", async () => {
    const context = await testContext();
    const refused = await definition("issue.add").execute(
      { payload: { ...capture(), owner: 42 }, actor: "project-manager", operationId: "cli-v18b" },
      context,
    );
    expect(refused).toMatchObject({ status: "refused", code: "issue.invalid-payload" });
    if (refused.status === "refused") expect(refused.details?.paths).toContain("payload.owner");
  });

  test("issue batch publishes its manifest document and applies it from --file", async () => {
    const context = await testContext();
    const manifest = {
      version: 1,
      operations: [
        { op: "add", capture: capture({ occurrenceKey: "batch-occ-1" }) },
        { op: "link", id: "$0", link: { kind: "plan", target: "plan-batch" }, expect: 1 },
      ],
    };
    const file = path.join(context.cwd, "batch.json");
    writeFileSync(file, JSON.stringify(manifest));

    const batch = definition("issue.batch");
    expect(batch.payloads?.inputDocument?.schema.safeParse(manifest).success).toBe(true);
    expect(batch.requirements).toContainEqual(expect.objectContaining({ name: "file", route: "cli", required: true }));

    const moveWithoutPin = {
      version: 1,
      operations: [{ op: "move", id: "I-000001", projectId: "proj-b", reason: "r", expect: 1 }],
    };
    const assignWithoutPin = {
      version: 1,
      operations: [{ op: "assign-milestone", id: "I-000001", projectId: "proj-b", milestoneId: null, reason: "r", expect: 1 }],
    };
    expect(batch.payloads?.inputDocument?.schema.safeParse(moveWithoutPin).success).toBe(false);
    expect(batch.payloads?.inputDocument?.schema.safeParse({ ...moveWithoutPin, expectStore: 3 }).success).toBe(true);
    expect(batch.payloads?.inputDocument?.schema.safeParse(assignWithoutPin).success).toBe(false);
    expect(batch.payloads?.inputDocument?.schema.safeParse({ ...assignWithoutPin, expectStore: 3 }).success).toBe(true);

    // The published JSON Schema states the same rule as a machine-readable
    // conditional (`if` any operation is move/assign-milestone `then` require
    // expectStore), never only as prose.
    const publishedManifest = getCommandSchemas(getCommandDefinitions()).find((entry) => entry.id === "issue.batch")
      ?.payloadSchemas?.inputDocument as Record<string, unknown> | undefined;
    if (publishedManifest === undefined) throw new Error("issue.batch publishes no manifest JSON Schema");
    expect(publishedManifest.allOf).toEqual([
      {
        if: {
          required: ["operations"],
          properties: {
            operations: {
              type: "array",
              contains: {
                type: "object",
                required: ["op"],
                properties: { op: { enum: ["move", "assign-milestone"] } },
              },
            },
          },
        },
        then: { required: ["expectStore"] },
      },
    ]);
    expect(publishedConditionHolds(publishedManifest, moveWithoutPin)).toBe(false);
    expect(publishedConditionHolds(publishedManifest, { ...moveWithoutPin, expectStore: 3 })).toBe(true);
    expect(publishedConditionHolds(publishedManifest, assignWithoutPin)).toBe(false);
    expect(publishedConditionHolds(publishedManifest, { ...assignWithoutPin, expectStore: 3 })).toBe(true);
    expect(publishedConditionHolds(publishedManifest, { version: 1, operations: [{ op: "add" }] })).toBe(true);
    const publishedProperties = publishedManifest.properties as
      | Record<string, { description?: string }>
      | undefined; // published JSON Schema properties
    expect(publishedProperties?.expectStore?.description).toContain("move or assign-milestone");

    const first = await executeCommand("issue.batch", { file, actor: "project-manager", operationId: "cli-batch" }, context);
    expect(first).toMatchObject({ status: "ok", code: "issue.batch.ok" });
    if (first.status !== "ok") return;
    const receipt = first.data as { operationId: string; replayed: boolean; results: Array<{ index: number; op: string; issueId: string; revision: number }> };
    expect(receipt).toMatchObject({ operationId: "cli-batch", replayed: false });
    expect(receipt.results.map((result) => [result.index, result.op, result.revision])).toEqual([
      [0, "add", 1],
      [1, "link", 2],
    ]);

    const replay = await executeCommand("issue.batch", { file, actor: "project-manager", operationId: "cli-batch" }, context);
    expect(replay).toMatchObject({ status: "ok", data: { replayed: true } });

    const unreadable = await executeCommand(
      "issue.batch",
      { file: path.join(context.cwd, "missing.json"), actor: "project-manager" },
      context,
    );
    expect(unreadable).toMatchObject({ status: "refused", code: "issue.invalid-payload", details: { paths: ["file"] } });
  });
});
