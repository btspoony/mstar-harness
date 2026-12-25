import { afterAll, afterEach, beforeAll, describe, expect, spyOn, test } from "bun:test";
import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import * as nodeOs from "node:os";
import path from "node:path";
import { ensureCollaborationAuthority, moveAcrossAuthorities } from "@mstar-harness/engine/application";
import {
  collaborationLocationOfRepoKey,
  initializeCollaborationStore,
  initializeStore,
  ISSUE_ACTION_NAMES,
  openStore,
  writeCollaborationStage,
} from "@mstar-harness/engine/kernel";
import { admitCommandInput, executeCommand, getCommandDefinitions, getCommandSchemas, getPayloadSchema } from "../src/index.js";
import { failure as milestoneFailure } from "../src/families/milestone.js";
import { issueRecoveryFor } from "../src/families/issue.js";
import { assertClassifiedEnvelope } from "./navigation-family.test-support.js";
import type { CommandEffects, InvocationContext } from "../src/types.js";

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
    async startView() { throw new Error("not used"); },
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
    title: "Finding", kind: "bug", severity: "high", impact: "impact", acceptance: "acceptance",
    sourceIdentity: "review/1", rootCauseKey: "root-1", acceptanceKey: "accept-1", occurrenceKey: "occ-1",
    sourceKind: "qc", location: "src/example.ts", observedBehavior: "fails", evidence: ["repro"], discoveredAt: "2026-09-26T10:00:00Z",
    ...overrides,
  };
}

function conditionMatches(schema: Record<string, unknown>, value: unknown): boolean {
  if (Array.isArray(schema.required)) {
    if (typeof value !== "object" || value === null) return false;
    const record = value as Record<string, unknown>;
    if (schema.required.some((key) => typeof key === "string" && !(key in record))) return false;
  }
  if (Array.isArray(schema.enum) && !schema.enum.includes(value)) return false;
  if (schema.properties !== undefined && typeof schema.properties === "object" && schema.properties !== null) {
    if (typeof value !== "object" || value === null) return false;
    const record = value as Record<string, unknown>;
    const properties = schema.properties as Record<string, Record<string, unknown>>;
    for (const [key, child] of Object.entries(properties)) {
      if (record[key] !== undefined && !conditionMatches(child, record[key])) return false;
    }
  }
  if (schema.contains !== undefined) {
    if (!Array.isArray(value)) return false;
    const contains = schema.contains as Record<string, unknown>;
    if (!value.some((item) => conditionMatches(contains, item))) return false;
  }
  return true;
}

function publishedConditionHolds(schema: Record<string, unknown>, value: unknown): boolean {
  if (!Array.isArray(schema.allOf)) return true;
  return schema.allOf.every((entry) => {
    if (typeof entry !== "object" || entry === null) return true;
    const rule = entry as Record<string, unknown>;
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
      const actorOnly = { id: "I-000001", actor: "pm", expect: 0 };
      expect(command.input.safeParse(actorOnly).success).toBe(true);
      expect(admitCommandInput(command, actorOnly, contract).success).toBe(false);
    }
  });
  test("MCP disposition publication follows each action's terminal disposition", () => {
    const close = definition("issue.close").mcpInputOverrides?.disposition;
    expect(close?.safeParse("resolved").success).toBe(true);
    expect(close?.safeParse("obsolete").success).toBe(true);
    expect(close?.safeParse("open").success).toBe(false);
    const add = definition("issue.add");
    expect(add.mcpInputOverrides).toBeUndefined();
    expect(add.cli.options.some((option) => option.key === "disposition")).toBe(false);
  });
  test("issue payload schemas publish types; disposition rules belong to the engine", () => {
    const contracts = getCommandSchemas(getCommandDefinitions());
    for (const verb of ["close", "waive", "duplicate", "supersede"] as const) {
      const schema = definition(`issue.${verb}`).payloads?.payload?.schema;
      const contract = contracts.find(({ id }) => id === `issue.${verb}`);
      const jsonSchema = contract?.payloadSchemas.payload as { required?: string[] } | undefined;
      expect(schema?.safeParse({ reason: "done" }).success).toBe(true);
      expect(schema?.safeParse({ reason: "done", references: "not-an-array" }).success).toBe(false);
      expect(jsonSchema?.required).toContain("reason");
      expect(jsonSchema?.required ?? []).not.toContain("references");
    }
    const batchSchema = getCommandSchemas(getCommandDefinitions()).find(({ id }) => id === "issue.batch")
      ?.payloadSchemas.inputDocument as Record<string, unknown> | undefined;
    expect(batchSchema).toBeDefined();
    expect(JSON.stringify(batchSchema)).toContain("resolved");
    expect(JSON.stringify(batchSchema)).toContain("obsolete");
  });

  test("public admission and execution preserve numeric CAS and structured issue refusals", async () => {
    const context = await testContext();
    const seed = await executeCommand("issue.add", {
      payload: capture(), actor: "pm",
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
      actor: "pm",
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
      operationId: "", actor: "pm",
    }, context);
    expect(blank).toMatchObject({
      status: "refused", code: "issue.invalid-payload", details: { paths: ["operationId"] },
    });
    expect(await issueState(context)).toEqual(beforeBlank);

    const beforeMalformed = await issueState(context);
    const malformed = await executeCommand("issue.add", { payload: {}, actor: "pm" }, context);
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
      actor: "pm",
    }, context);
    expect(nextGenerated).toMatchObject({ status: "ok", data: { issueId: "I-000002" } });
    if (nextGenerated.status === "ok") expect((nextGenerated.data as { operationId: string }).operationId).toMatch(/^[0-9a-f-]{36}$/);

    const replayInput = capture({
      sourceIdentity: "review/replay", rootCauseKey: "replay-root", acceptanceKey: "replay-accept", occurrenceKey: "replay-occ",
    });
    const replayFirst = await executeCommand("issue.add", {
      payload: replayInput, operationId: "public-replay", actor: "pm",
    }, context);
    expect(replayFirst).toMatchObject({ status: "ok", data: { operationId: "public-replay" } });
    if (replayFirst.status !== "ok") return;
    const beforeReplay = await issueState(context);
    const replay = await executeCommand("issue.add", {
      payload: replayInput, operationId: "public-replay", actor: "pm",
    }, context);
    expect(replay).toEqual(replayFirst);
    expect(await issueState(context)).toEqual(beforeReplay);
    const conflict = await executeCommand("issue.add", {
      payload: { ...replayInput, title: "Conflicting request" },
      operationId: "public-replay", actor: "pm",
    }, context);
    expect(conflict).toMatchObject({ status: "refused", code: "store.operation-conflict" });
    expect(await issueState(context)).toEqual(beforeReplay);
  });

  test("closure evidence rules follow the effective disposition at execution", async () => {
    const context = await testContext();
    const added = await executeCommand("issue.add", {
      payload: capture({ sourceIdentity: "review/closure-rules", rootCauseKey: "closure-rules", acceptanceKey: "closure-rules", occurrenceKey: "closure-rules" }),
      operationId: "closure-rules-seed",
      actor: "pm",
    }, context);
    expect(added.status).toBe("ok");
    if (added.status !== "ok") return;
    const issue = added.data as { issueId: string; revision: number };
    let sequence = 0;
    const close = (disposition: string | undefined, payload: Record<string, unknown>) =>
      executeCommand("issue.duplicate", {
        id: issue.issueId,
        expect: issue.revision,
        ...(disposition === undefined ? {} : { disposition }),
        payload,
        operationId: `closure-rules-${++sequence}`,
        actor: "pm",
      }, context);

    expect(await close("resolved", { reason: "fixed", references: ["qa/evidence.md"] })).toMatchObject({
      status: "refused",
      code: "issue.invalid-disposition",
    });
    expect(await close("resolved", { reason: "fixed", alignmentRef: "QA gate" })).toMatchObject({
      status: "refused",
      code: "issue.invalid-disposition",
    });
    expect(await close("duplicate", { reason: "same issue" })).toMatchObject({
      status: "refused",
      code: "issue.invalid-disposition",
    });
    const nullCanonical = await close("obsolete", { reason: "subject removed", references: ["commit abc123 deletes src/gone.ts"], canonicalIssueId: null });
    expect(nullCanonical).toMatchObject({ status: "refused", code: "issue.invalid-disposition" });
    expect(JSON.stringify(nullCanonical)).toContain("takes no canonicalIssueId");
    const wrongType = await close("resolved", { reason: "fixed", references: "not-an-array", alignmentRef: "QA gate" });
    expect(wrongType).toMatchObject({ status: "usage", code: "command.invalid-input" });
    expect(JSON.stringify(wrongType)).toContain("payload.references");
    const target = await executeCommand("issue.add", {
      payload: capture({ sourceIdentity: "review/closure-rules-target", rootCauseKey: "closure-rules-target", acceptanceKey: "closure-rules-target", occurrenceKey: "closure-rules-target" }),
      operationId: "closure-rules-target",
      actor: "pm",
    }, context);
    if (target.status !== "ok") throw new Error("target seed failed");
    const canonical = (target.data as { issueId: string }).issueId;
    expect(await close("duplicate", { reason: "same issue", canonicalIssueId: canonical })).toMatchObject({ status: "ok" });
  });

  test("malformed capture is rejected without creating an issue", async () => {
    const context = await testContext();
    const result = await definition("issue.add").execute({ payload: {}, operationId: "bad-capture", actor: "pm" }, context);
    expect(result.status).toBe("refused");
    const page = await definition("issue.list").execute({}, context);
    expect(page.status).toBe("ok");
    if (page.status === "ok") expect((page.data as { items: unknown[] }).items).toHaveLength(0);
  });

  test("non-reopen refusals carry operation-accurate recovery, never reopen-specific guidance", async () => {
    const context = await testContext();
    // A capture whose payload names individual fields: the recovery must point
    // at those fields, not at a `payload.reason` that add does not accept.
    const invalid = await definition("issue.add").execute({ payload: { title: "only a title" }, operationId: "bad-capture-fields", actor: "pm" }, context);
    expect(invalid.status).toBe("refused");
    const invalidRecovery = invalid.status === "refused" ? invalid.details?.recovery : undefined;
    expect(String(invalidRecovery)).toContain("Correct the payload field(s) named in this refusal");
    expect(String(invalidRecovery)).not.toContain("payload.reason");
    // A malformed --payload string (no field paths): guidance is about parsing,
    // and never directs the caller to show an issue that was never created.
    const malformed = await definition("issue.add").execute({ payload: "{not json", operationId: "bad-capture-json", actor: "pm" }, context);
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

  test("remote effect-pending recovery routes by outbox state", () => {
    const operation = "11111111-1111-4111-8111-111111111111";
    const moveConflict = issueRecoveryFor("issue.move", "remote.effect-pending", "blocked", "issue-1", operation, "conflict");
    expect(moveConflict).toContain(`outbox-resolve --harness <abs> --operation ${operation} --input <file>`);
    expect(moveConflict).not.toContain("outbox-dispatch");
    const moveUnconfirmed = issueRecoveryFor("issue.move", "remote.effect-pending", "blocked", "issue-1", operation, "unconfirmed");
    expect(moveUnconfirmed).toContain("outbox-reconcile --harness <abs> --input <file|->");
    expect(moveUnconfirmed).not.toContain("outbox-dispatch");
    const moveEnqueued = issueRecoveryFor("issue.move", "remote.effect-pending", "blocked", "issue-1", operation, "enqueued");
    expect(moveEnqueued).toContain("outbox-abandon");
    expect(moveEnqueued).toContain("outbox-dispatch");
    const addConflict = issueRecoveryFor("issue.add", "remote.effect-pending", "blocked", "issue-1", operation, "conflict");
    expect(addConflict).toContain("outbox-resolve");
    expect(addConflict).not.toContain("outbox-dispatch");
    const addUnconfirmed = issueRecoveryFor("issue.add", "remote.effect-pending", "blocked", "issue-1", operation, "unconfirmed");
    expect(addUnconfirmed).toContain("outbox-reconcile");
    expect(addUnconfirmed).not.toContain("outbox-dispatch");
    const addEnqueued = issueRecoveryFor("issue.add", "remote.effect-pending", "blocked", "issue-1", operation, "enqueued");
    expect(addEnqueued).toContain("outbox-show");
    const conflictError = Object.assign(new Error("blocked"), {
      code: "remote.effect-pending",
      details: { operationId: operation, state: "conflict" },
    });
    expect(String(milestoneFailure("milestone.add", conflictError).details?.recovery)).toContain("outbox-resolve");
    const unconfirmedError = Object.assign(new Error("blocked"), {
      code: "remote.effect-pending",
      details: { operationId: operation, state: "unconfirmed" },
    });
    expect(String(milestoneFailure("milestone.add", unconfirmedError).details?.recovery)).toContain("outbox-reconcile");
  });

  test("issue read commands omit and reject the retired project selector", () => {
    for (const verb of ["list", "export", "show"]) {
      const command = definition(`issue.${verb}`);
      expect(command.cli.options.map((option) => option.key)).not.toContain("project");
      expect(command.input.safeParse({ project: "proj-a" }).success).toBe(false);
    }
  });

  test("reads list, show and export data from the same store", async () => {
    const context = await testContext();
    const added = await definition("issue.add").execute({ payload: capture(), operationId: "capture-1", actor: "pm" }, context);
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
    const added = await definition("issue.add").execute({ payload: capture(), operationId: "capture-evidence", actor: "pm" }, context);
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
    const added = await definition("issue.add").execute({ payload: capture(), operationId: "capture-2", actor: "pm" }, context);
    expect(added.status).toBe("ok");
    if (added.status !== "ok") return;
    const receipt = added.data as { issueId: string; revision: number };
    const closed = await definition("issue.close").execute({
      id: receipt.issueId, payload: { reason: "done", references: ["qa.md"], alignmentRef: "QA approved" },
      operationId: "actor-only-close", actor: "pm", expect: receipt.revision,
    }, context);
    expect(closed.status).toBe("ok");
    const shown = await definition("issue.show").execute({ id: receipt.issueId }, context);
    expect(shown.status).toBe("ok");
    if (shown.status === "ok") expect(shown.data).toMatchObject({ id: receipt.issueId, revision: receipt.revision + 1, disposition: "resolved" });
  });
  test("stale issue revision is refused without changing triage state", async () => {
    const context = await testContext();
    const added = await definition("issue.add").execute({ payload: capture(), operationId: "capture-stale", actor: "pm" }, context);
    expect(added.status).toBe("ok");
    if (added.status !== "ok") return;
    const receipt = added.data as { issueId: string; revision: number };
    const triaged = await definition("issue.triage").execute({
      id: receipt.issueId, payload: { reason: "reclassify", severity: "low" },
      operationId: "stale-triage", actor: "pm", expect: receipt.revision - 1,
    }, context);
    expect(triaged.status === "refused" ? triaged.details?.recovery : undefined).toBe(`Run \`mstar issue show --id ${receipt.issueId}\` against the same harness selection if one was supplied, then rerun the original command with \`--expect <current-revision>\` added or replacing the stale value, keeping \`--operation-id\`, \`--actor\`, and the original payload unchanged.`);
    const shown = await definition("issue.show").execute({ id: receipt.issueId }, context);
    expect(shown.status).toBe("ok");
    if (shown.status === "ok") expect(shown.data).toMatchObject({ id: receipt.issueId, revision: receipt.revision, severity: "high" });
  });
  test("stale close revision recovery names the CLI flag and close verb", async () => {
    const context = await testContext();
    const added = await definition("issue.add").execute({ payload: capture(), operationId: "capture-stale-close", actor: "pm" }, context);
    expect(added.status).toBe("ok");
    if (added.status !== "ok") return;
    const receipt = added.data as { issueId: string; revision: number };
    const closed = await definition("issue.close").execute({
      id: receipt.issueId, payload: { reason: "done", references: ["qa.md"], alignmentRef: "QA approved" },
      operationId: "stale-close", actor: "pm", expect: receipt.revision - 1,
    }, context);
    expect(closed.status === "refused" ? closed.details?.recovery : undefined).toBe(
      `Run \`mstar issue show --id ${receipt.issueId}\` against the same harness selection if one was supplied, then rerun the original command with \`--expect <current-revision>\` added or replacing the stale value, keeping \`--operation-id\`, \`--actor\`, and the original payload unchanged.`,
    );
  });

  test("payload JSON strings decode and expose domain schema links", async () => {
    const context = await testContext();
    const command = definition("issue.add");
    const result = await command.execute({
      payload: JSON.stringify(capture()), operationId: "capture-json", actor: "pm",
    }, context);
    expect(result.status).toBe("ok");
    expect(command.payloads).toHaveProperty("payload");
    expect(command.effects).toEqual(["write"]);
    expect(definition("issue.export").effects).toEqual(["read"]);
  });
  test("--expect help documents revision CAS only for CAS-enforcing issue commands", () => {
    const all = getCommandDefinitions().filter((command) => command.id.startsWith("issue."));
    const casVerbs = ["triage", "close", "waive", "duplicate", "supersede", "reopen", "link", "move"];
    const nonCasVerbs = ["add", "list", "show", "export", "occurrence", "batch"];
    for (const verb of casVerbs) {
      const command = all.find((item) => item.id === `issue.${verb}`);
      expect(command).toBeDefined();
      const help = command?.cli.options.find((option) => option.key === "expect")?.help ?? "";
      expect(help).toContain("revision CAS, not an execution token");
    }
    for (const verb of nonCasVerbs) {
      const command = all.find((item) => item.id === `issue.${verb}`);
      expect(command).toBeDefined();
      expect(command?.cli.options.some((option) => option.key === "expect")).toBe(false);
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
      actor: "pm",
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
      actor: "pm",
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
    const refused = await definition("issue.add").execute({ payload: ambiguous, operationId: "ambiguous", actor: "pm" }, context);
    expect(refused.status).toBe("refused");
    if (refused.status !== "refused") return;
    expect(refused.code).toBe("issue.ambiguous-identity");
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

    const added = await definition("issue.add").execute({ payload: capture(), operationId: "capture-owner", actor: "pm" }, context);
    expect(added.status).toBe("ok");
    if (added.status !== "ok") return;
    const receipt = added.data as { issueId: string; revision: number };
    const typed = await definition("issue.triage").execute({
      id: receipt.issueId, payload: { reason: "reclassify", owner: "reviewer" },
      operationId: "triage-owner", actor: "pm", expect: receipt.revision,
    }, context);
    expect(typed.status).toBe("ok");
    const shown = await definition("issue.show").execute({ id: receipt.issueId }, context);
    if (shown.status === "ok") expect(shown.data).toMatchObject({ owner: "reviewer" });
  });
  test("triage corrects the title without touching the dedup identity", async () => {
    const context = await testContext();
    const added = await definition("issue.add").execute({
      payload: capture(), operationId: "capture-title", actor: "pm",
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
      operationId: "triage-title", actor: "pm", expect: beforeIssue.revision,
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
      operationId: "capture-title-again", actor: "pm",
    }, context);
    expect(recaptured).toMatchObject({ status: "ok", data: { issueId: receipt.issueId, created: false } });
    const settled = await definition("issue.show").execute({ id: receipt.issueId }, context);
    if (settled.status === "ok") expect(settled.data).toMatchObject({ title: "Corrected finding title" });
  });

  test("a blank triage title is refused without a write", async () => {
    const context = await testContext();
    const added = await definition("issue.add").execute({
      payload: capture(), operationId: "capture-blank-title", actor: "pm",
    }, context);
    expect(added.status).toBe("ok");
    if (added.status !== "ok") return;
    const receipt = added.data as { issueId: string; revision: number };
    const before = await issueState(context);

    const blank = await definition("issue.triage").execute({
      id: receipt.issueId, payload: { reason: "sharpen the finding title", title: "  " },
      operationId: "triage-blank-title", actor: "pm", expect: receipt.revision,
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
      actor: "pm",
    }, context);
    const second = await command.execute({
      payload: capture({ sourceIdentity: "review/auto-2", rootCauseKey: "auto-root-2", occurrenceKey: "auto-occ-2" }),
      actor: "pm",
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
      actor: "pm",
    }, context);
    expect(blank).toMatchObject({ status: "refused", code: "issue.invalid-payload", details: { paths: ["operationId"] } });
    const afterBlank = await definition("issue.list").execute({}, context);
    expect(afterBlank.status).toBe("ok");
    if (afterBlank.status === "ok") expect((afterBlank.data as { items: unknown[] }).items).toHaveLength(2);
    const next = await command.execute({
      payload: capture({ sourceIdentity: "review/auto-3", rootCauseKey: "auto-root-3", occurrenceKey: "auto-occ-3" }),
      actor: "pm",
    }, context);
    expect(next.status).toBe("ok");
    if (next.status === "ok") expect((next.data as { issueId: string }).issueId).toBe("I-000003");

    const shown = await definition("issue.show").execute({ id: firstReceipt.issueId }, context);
    expect(shown.status).toBe("ok");
    if (shown.status !== "ok") return;
    const current = shown.data as { id: string; revision: number };
    const triaged = await definition("issue.triage").execute({
      id: current.id, payload: { reason: "reclassify", severity: "low" },
      operationId: "triage-from-show", actor: "pm", expect: current.revision,
    }, context);
    expect(triaged).toMatchObject({ status: "ok", data: { operationId: "triage-from-show", issueId: current.id } });
    const final = await definition("issue.show").execute({ id: current.id }, context);
    expect(final).toMatchObject({ status: "ok", data: { id: current.id, revision: current.revision + 1, severity: "low" } });
  });

  test("explicit replay ids replay once and reject conflicting reuse without mutation", async () => {
    const context = await testContext();
    const command = definition("issue.add");
    const input = capture();
    const first = await command.execute({ payload: input, operationId: "capture-replay", actor: "pm" }, context);
    expect(first.status).toBe("ok");
    if (first.status !== "ok") return;
    const replay = await command.execute({ payload: input, operationId: "capture-replay", actor: "pm" }, context);
    expect(replay).toEqual(first);
    expect(replay).toMatchObject({ data: { operationId: "capture-replay" } });
    const conflict = await command.execute({
      payload: capture({ title: "Different issue", occurrenceKey: "different-occurrence" }),
      operationId: "capture-replay", actor: "pm",
    }, context);
    expect(conflict).toMatchObject({ status: "refused", code: "store.operation-conflict" });
    const page = await definition("issue.list").execute({}, context);
    expect(page.status).toBe("ok");
    if (page.status === "ok") expect((page.data as { items: unknown[] }).items).toHaveLength(1);
  });

  test("published move action is cross-authority only and refuses project-scoped payloads", async () => {
    const context = await testContext();
    const added = await executeCommand("issue.add", {
      payload: capture(), operationId: "move-seed", actor: "pm",
    }, context);
    expect(added.status).toBe("ok");
    if (added.status !== "ok") return;
    const seed = added.data as { issueId: string; revision: number };

    const command = definition("issue.move");
    expect(command.cli.options.map((option) => option.key)).not.toContain("project");
    const contract = getCommandSchemas(getCommandDefinitions()).find((entry) => entry.id === command.id);
    if (contract === undefined) throw new Error("missing issue.move contract");
    expect(admitCommandInput(command, {
      id: seed.issueId, actor: "pm", expect: seed.revision, expectStore: 0, payload: { reason: "belongs elsewhere" }, toAuthority: "github.com/acme/elsewhere",
    }, contract).success).toBe(true);
    expect(command.requirements).toContainEqual(expect.objectContaining({ name: "expect", route: "cli", required: true }));
    expect(command.requirements).toContainEqual(expect.objectContaining({
      name: "expectStore", route: "cli", required: true, condition: { field: "discard", present: false },
    }));

    const beforeMove = await issueState(context);
    const beforePage = await definition("issue.list").execute({}, context);
    if (beforePage.status !== "ok") throw new Error("the seeded store answered no issue page");
    const beforeRevision = (beforePage.data as { storeRevision: number }).storeRevision;

    const projectPayload = await command.execute({
      id: seed.issueId, expect: seed.revision, expectStore: beforeRevision,
      actor: "pm", operationId: "move-project-payload",
      payload: { projectId: "proj-b", reason: "belongs to b" },
    }, context);
    expect(projectPayload).toMatchObject({ status: "refused", code: "issue.invalid-payload" });

    const noAuthority = await command.execute({
      id: seed.issueId, expect: seed.revision, expectStore: beforeRevision,
      actor: "pm", operationId: "move-no-authority",
      payload: { reason: "intra-repository move removed" },
    }, context);
    expect(noAuthority).toMatchObject({ status: "refused", code: "issue.scope-refused", details: { paths: ["toAuthority"] } });
    if (noAuthority.status === "refused") {
      expect(noAuthority.details?.recovery).toEqual(expect.stringContaining("--to-authority"));
    }
    expect(await issueState(context)).toEqual(beforeMove);
  });

  test("the move verb publishes --to-authority, --discard and the unsupported combinations", async () => {
    const command = definition("issue.move");
    expect(command.cli.options).toContainEqual(expect.objectContaining({ key: "toAuthority", flags: "--to-authority <repo-key>" }));
    expect(command.cli.options).toContainEqual(expect.objectContaining({ key: "discard", flags: "--discard" }));
    expect(command.input.safeParse({
      id: "I-000001", actor: "pm", expect: 1, expectStore: 0,
      payload: { reason: "belongs elsewhere" }, toAuthority: "github.com/acme/elsewhere",
    }).success).toBe(true);
    expect(command.input.safeParse({
      id: "I-000001", actor: "pm", expect: 1, expectStore: 0,
      payload: { reason: "belongs elsewhere" }, discard: true,
    }).success).toBe(true);

    const context = await testContext();
    const added = await executeCommand("issue.add", { payload: capture(), operationId: "move-staged-seed", actor: "pm" }, context);
    expect(added.status).toBe("ok");
    if (added.status !== "ok") return;
    const seed = added.data as { issueId: string; revision: number };
    const page = await definition("issue.list").execute({}, context);
    if (page.status !== "ok") throw new Error("the seeded store answered no issue page");
    const storeRevision = (page.data as { storeRevision: number }).storeRevision;

    const discardedLocally = await command.execute({
      id: seed.issueId, expect: seed.revision, expectStore: storeRevision,
      actor: "pm", operationId: "move-discard-local", discard: true,
      payload: { reason: "nothing to abandon" },
    }, context);
    expect(discardedLocally).toMatchObject({ status: "refused", code: "issue.scope-refused", details: { paths: ["discard"] } });
    if (discardedLocally.status === "refused") {
      expect(discardedLocally.details?.recovery).toEqual(expect.stringContaining("--to-authority"));
      expect(discardedLocally.message).toEqual(expect.stringContaining("--to-authority"));
    }
    const blankAuthority = await command.execute({
      id: seed.issueId, expect: seed.revision, expectStore: storeRevision,
      actor: "pm", operationId: "move-blank-authority", toAuthority: "  ",
      payload: { reason: "blank authority" },
    }, context);
    expect(blankAuthority).toMatchObject({ status: "refused", code: "issue.scope-refused" });
    const unknownAuthority = await command.execute({
      id: seed.issueId, expect: seed.revision, expectStore: storeRevision,
      actor: "pm", operationId: "move-unknown-authority",
      toAuthority: "github.com/acme/never-created-authority",
      payload: { reason: "typo" },
    }, context);
    expect(unknownAuthority).toMatchObject({ status: "refused", code: "collaboration.not-initialized" });
    if (unknownAuthority.status === "refused") {
      expect(unknownAuthority.details?.recovery).toEqual(expect.stringContaining("mstar store init"));
    }
    const shown = await executeCommand("issue.show", { id: seed.issueId }, context);
    expect(shown).toMatchObject({ status: "ok", data: { revision: seed.revision } });

    const discarded = await command.execute({
      id: seed.issueId, expect: seed.revision,
      actor: "pm", operationId: "move-discard-authority", discard: true,
      toAuthority: "github.com/acme/never-created-authority",
      payload: { reason: "abandon a staged move" },
    }, context);
    expect(discarded).toMatchObject({
      status: "refused",
      code: "collaboration.move-phase-invalid",
      details: { operation_id: "move-discard-authority" },
    });
    const storeBase = await command.execute({
      id: seed.issueId, expect: seed.revision, expectStore: storeRevision,
      actor: "pm", operationId: "move-discard-store-base", discard: true,
      toAuthority: "github.com/acme/never-created-authority",
      payload: { reason: "abandon with a lane base" },
    }, context);
    expect(storeBase).toMatchObject({ status: "refused", code: "issue.invalid-payload", details: { paths: ["expectStore"] } });
    for (const flag of ["input", "out"] as const) {
      const handoffOnly = await command.execute({
        id: seed.issueId, expect: seed.revision, expectStore: storeRevision,
        actor: "pm", operationId: `move-handoff-no-authority-${flag}`,
        ...(flag === "input" ? { input: "/nonexistent/handoff.json" } : { out: "/nonexistent/handoff.json" }),
        payload: { reason: "handoff without an authority" },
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
    expect(after).toMatchObject({ status: "ok", data: { revision: seed.revision } });
  }, 60_000);

  test("milestone failure fallback recovery carries no project selector", () => {
    const envelope = milestoneFailure(
      "milestone.assign",
      Object.assign(new Error("Milestone missing"), { code: "milestone.not-found" }),
    );
    expect(envelope).toMatchObject({ status: "refused", code: "milestone.not-found" });
    const recovery = String(envelope.details?.recovery);
    expect(recovery).toContain("mstar milestone");
    expect(recovery).not.toContain("--project");
  });

  test("discard through the public verb requires the issue-write seat and refuses without mutating", async () => {
    const context = await testContext();
    const added = await executeCommand("issue.add", { payload: capture(), operationId: "discard-seat-seed", actor: "pm" }, context);
    expect(added.status).toBe("ok");
    if (added.status !== "ok") return;
    const seed = added.data as { issueId: string; revision: number };
    const before = await issueState(context);
    const refused = await definition("issue.move").execute({
      id: seed.issueId, expect: seed.revision,
      actor: "leaf-observer", operationId: "discard-without-seat", discard: true,
      toAuthority: "github.com/acme/discard-seat-destination",
      payload: { reason: "not my seat" },
    }, context);
    expect(refused).toMatchObject({ status: "refused", code: "issue.scope-refused" });
    if (refused.status === "refused") expect(refused.message).toEqual(expect.stringContaining("pm"));
    expect(await issueState(context)).toEqual(before);
    const shown = await executeCommand("issue.show", { id: seed.issueId }, context);
    expect(shown).toMatchObject({ status: "ok", data: { revision: seed.revision } });
  }, 60_000);

  test("the move verb refuses a missing --expect at runtime unless a handoff document supplies the peer half", async () => {
    const context = await testContext();
    const added = await executeCommand("issue.add", { payload: capture(), operationId: "move-expect-seed", actor: "pm" }, context);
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
      actor: "pm", operationId: "move-expect-missing",
      payload: { reason: "no revision" },
    }, context);
    expect(noExpect).toMatchObject({ status: "refused", code: "issue.invalid-payload" });
    if (noExpect.status === "refused") {
      expect(noExpect.details?.paths).toEqual(["expect"]);
      expect(noExpect.details?.recovery).toEqual(expect.stringContaining("--expect"));
    }
    expect(await issueState(context)).toEqual(before);

    const stagedNoExpect = await command.execute({
      id: seed.issueId, expectStore,
      actor: "pm", operationId: "move-expect-staged",
      toAuthority: "github.com/acme/never-created-authority",
      payload: { reason: "staged without a CAS" },
    }, context);
    expect(stagedNoExpect).toMatchObject({ status: "refused", code: "issue.invalid-payload", details: { paths: ["expect"] } });

    const handoff = await command.execute({
      id: seed.issueId, expectStore,
      actor: "pm", operationId: "move-expect-handoff",
      toAuthority: "github.com/acme/never-created-authority",
      input: "/nonexistent/handoff.json",
      payload: { reason: "peer half" },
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
      const missingId = command.input.safeParse({ actor: "pm" });
      expect(missingId.success).toBe(false);
    }
    const exportCommand = definition("issue.export");
    expect(exportCommand.requirements).not.toContainEqual(expect.objectContaining({ name: "id", required: true }));
    expect(exportCommand.cli.options).toContainEqual(expect.objectContaining({ key: "id", required: false }));
    const addCommand = definition("issue.add");
    expect(addCommand.requirements).not.toContainEqual(expect.objectContaining({ name: "id" }));
    expect(addCommand.cli.options).not.toContainEqual(expect.objectContaining({ key: "id" }));
    expect(addCommand.input.safeParse({ id: "I-000001", actor: "pm", payload: {} }).success).toBe(false);
    for (const verb of ["triage", "close", "reopen", "move", "waive", "duplicate", "supersede", "link"]) {
      const conditional = verb === "move"
        ? { condition: { field: "input", present: false } }
        : {};
      expect(definition(`issue.${verb}`).requirements).toContainEqual(
        expect.objectContaining({ name: "expect", required: true, constraint: expect.stringContaining("mstar issue show"), ...conditional }),
      );
      const missingCas = definition(`issue.${verb}`).input.safeParse({
        id: "I-000001", actor: "pm", payload: {},
      });
      if (verb === "move") {
        const conditionalRequired = definition(`issue.${verb}`).requirements.filter(
          (entry) => entry.required === true && entry.condition !== undefined,
        );
        expect(conditionalRequired).toContainEqual(
          expect.objectContaining({ name: "expect", condition: { field: "input", present: false } }),
        );
        expect(definition(`issue.${verb}`).input.safeParse({
          id: "I-000001", actor: "pm", expectStore: 0, payload: {},
        }).success).toBe(true);
        continue;
      }
      expect(missingCas.success).toBe(false);
    }
  });

  test("published issue commands are exactly the engine action vocabulary plus the batch verb, in order", () => {
    expect(getCommandDefinitions().filter((command) => command.id.startsWith("issue.")).map((command) => command.id))
      .toEqual([...ISSUE_ACTION_NAMES.map((verb) => `issue.${verb}`), "issue.batch", "issue.tech-debt"]);
  });

  test("the published batch document states every close and link variant machine-readably", () => {
    const published = getCommandSchemas(getCommandDefinitions()).find((entry) => entry.id === "issue.batch")
      ?.payloadSchemas.inputDocument as Record<string, unknown> | undefined;
    if (published === undefined) throw new Error("issue.batch publishes no manifest JSON Schema");
    const operations = (published.properties as Record<string, any>).operations;
    const variants = operations.items.anyOf as Array<Record<string, any>>;
    expect(variants).toHaveLength(11);
    const closeVariants = variants.filter((variant) => variant.properties?.op?.const === "close");
    expect(closeVariants).toHaveLength(5);
    for (const variant of closeVariants) {
      expect(variant.additionalProperties).toBe(false);
      expect(variant.required).toEqual(expect.arrayContaining(["op", "id", "disposition", "evidence", "expect"]));
    }
    const evidenceOf = (disposition: string) =>
      (closeVariants.find((variant) => variant.properties.disposition.const === disposition) as Record<string, any>)
        .properties.evidence as Record<string, any>;
    const resolved = evidenceOf("resolved");
    expect(resolved.required).toEqual(expect.arrayContaining(["reason", "references", "alignmentRef"]));
    expect(resolved.properties.references.minItems).toBe(1);
    expect(resolved.properties.references.items.pattern).toBeUndefined();
    expect(resolved.properties.references.contains).toEqual({ type: "string", pattern: "\\S" });
    const waived = evidenceOf("waived");
    expect(waived.required).toEqual(expect.arrayContaining(["reason", "scope", "alignmentRef"]));
    expect(waived.required).not.toContain("references");
    const obsolete = evidenceOf("obsolete");
    expect(obsolete.required).toContain("references");
    expect(obsolete.properties.references.minItems).toBe(1);
    expect(obsolete.properties.references.contains).toEqual({ type: "string", pattern: "\\S" });
    expect(obsolete.properties.canonicalIssueId).toEqual({ not: {} });
    const duplicate = evidenceOf("duplicate");
    expect(duplicate.required).toContain("canonicalIssueId");
    expect(duplicate.required).not.toContain("references");
    expect(duplicate.properties.canonicalIssueId.minLength).toBe(1);

    const linkVariant = variants.find((variant) => variant.properties?.op?.const === "link") as Record<string, any>;
    const forms = linkVariant.properties.link.anyOf as Array<Record<string, any>>;
    expect(forms).toHaveLength(2);
    expect(forms[0]).toMatchObject({ required: ["relation", "issueId"], additionalProperties: false });
    expect(forms[1]).toMatchObject({ required: ["kind", "target"], additionalProperties: false });

    expect(published.allOf).toEqual([
      {
        if: {
          required: ["operations"],
          properties: {
            operations: {
              type: "array",
              contains: { type: "object", required: ["op"], properties: { op: { enum: ["assign-milestone"] } } },
            },
          },
        },
        then: { required: ["expectStore"] },
      },
    ]);

    const linkPayload = getPayloadSchema("IssueLink");
    expect(linkPayload.fields).toEqual([]);
    expect(linkPayload.oneOf).toHaveLength(2);
  });

  test("a malformed optional payload field refuses through the CLI from the shared schema", async () => {
    const context = await testContext();
    const refused = await definition("issue.add").execute(
      { payload: { ...capture(), owner: 42 }, actor: "pm", operationId: "cli-v18b" },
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

    const moveOperation = {
      version: 1,
      operations: [{ op: "move", id: "I-000001", reason: "r", expect: 1 }],
    };
    const assignWithoutPin = {
      version: 1,
      operations: [{ op: "assign-milestone", id: "I-000001", milestoneId: null, reason: "r", expect: 1 }],
    };
    expect(batch.payloads?.inputDocument?.schema.safeParse(moveOperation).success).toBe(false);
    expect(batch.payloads?.inputDocument?.schema.safeParse(assignWithoutPin).success).toBe(false);
    expect(batch.payloads?.inputDocument?.schema.safeParse({ ...assignWithoutPin, expectStore: 3 }).success).toBe(true);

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
                properties: { op: { enum: ["assign-milestone"] } },
              },
            },
          },
        },
        then: { required: ["expectStore"] },
      },
    ]);
    expect(publishedConditionHolds(publishedManifest, assignWithoutPin)).toBe(false);
    expect(publishedConditionHolds(publishedManifest, { ...assignWithoutPin, expectStore: 3 })).toBe(true);
    expect(publishedConditionHolds(publishedManifest, { version: 1, operations: [{ op: "add" }] })).toBe(true);
    const publishedProperties = publishedManifest.properties as
      | Record<string, { description?: string }>
      | undefined;
    expect(publishedProperties?.expectStore?.description).toContain("assign-milestone");

    const first = await executeCommand("issue.batch", { file, actor: "pm", operationId: "cli-batch" }, context);
    expect(first).toMatchObject({ status: "ok", code: "issue.batch.ok" });
    if (first.status !== "ok") return;
    const receipt = first.data as { operationId: string; replayed: boolean; results: Array<{ index: number; op: string; issueId: string; revision: number }> };
    expect(receipt).toMatchObject({ operationId: "cli-batch", replayed: false });
    expect(receipt.results.map((result) => [result.index, result.op, result.revision])).toEqual([
      [0, "add", 1],
      [1, "link", 2],
    ]);

    const replay = await executeCommand("issue.batch", { file, actor: "pm", operationId: "cli-batch" }, context);
    expect(replay).toMatchObject({ status: "ok", data: { replayed: true } });

    const unreadable = await executeCommand(
      "issue.batch",
      { file: path.join(context.cwd, "missing.json"), actor: "pm" },
      context,
    );
    expect(unreadable).toMatchObject({ status: "refused", code: "issue.invalid-payload", details: { paths: ["file"] } });
  });

  test("mgr and orche actors succeed on issue.add, issue.occurrence, and issue.batch and definitions expose all lead seats", async () => {
    const context = await testContext();
    const added = await executeCommand("issue.add", {
      payload: capture({ sourceIdentity: "review/mgr", rootCauseKey: "mgr-root", acceptanceKey: "mgr-accept", occurrenceKey: "mgr-occ-1" }),
      actor: "mgr",
      operationId: "mgr-add",
    }, context);
    expect(added).toMatchObject({ status: "ok", code: "issue.add.ok" });
    if (added.status !== "ok") return;
    const issueId = (added.data as { issueId: string }).issueId;

    const occurred = await executeCommand("issue.occurrence", {
      id: issueId,
      actor: "mgr",
      operationId: "mgr-occ",
      payload: {
        sourceIdentity: "review/mgr", rootCauseKey: "mgr-root", acceptanceKey: "mgr-accept", occurrenceKey: "mgr-occ-2",
        sourceKind: "qc", location: "src/example.ts", observedBehavior: "again", evidence: ["repro-2"], discoveredAt: "2026-12-20T00:00:00Z",
      },
    }, context);
    expect(occurred).toMatchObject({ status: "ok", code: "issue.occurrence.ok", data: { issueId, revision: 2 } });

    const manifest = {
      version: 1,
      operations: [
        { op: "add", capture: capture({ sourceIdentity: "review/mgr-batch", rootCauseKey: "mgr-b-root", acceptanceKey: "mgr-b-accept", occurrenceKey: "mgr-b-occ" }) },
      ],
    };
    const file = path.join(context.cwd, "mgr-batch.json");
    writeFileSync(file, JSON.stringify(manifest));
    const batched = await executeCommand("issue.batch", { file, actor: "mgr", operationId: "mgr-batch" }, context);
    expect(batched).toMatchObject({ status: "ok", code: "issue.batch.ok", data: { actor: "mgr" } });

    const orcheAdded = await executeCommand("issue.add", {
      payload: capture({ sourceIdentity: "review/orche", rootCauseKey: "orche-root", acceptanceKey: "orche-accept", occurrenceKey: "orche-occ-1" }),
      actor: "orche",
      operationId: "orche-add",
    }, context);
    expect(orcheAdded).toMatchObject({ status: "ok", code: "issue.add.ok" });
    if (orcheAdded.status !== "ok") return;
    const orcheIssueId = (orcheAdded.data as { issueId: string }).issueId;
    const orcheOccurred = await executeCommand("issue.occurrence", {
      id: orcheIssueId,
      actor: "orche",
      operationId: "orche-occ",
      payload: {
        sourceIdentity: "review/orche", rootCauseKey: "orche-root", acceptanceKey: "orche-accept", occurrenceKey: "orche-occ-2",
        sourceKind: "qc", location: "src/example.ts", observedBehavior: "again", evidence: ["repro-2"], discoveredAt: "2026-12-20T00:00:00Z",
      },
    }, context);
    expect(orcheOccurred).toMatchObject({ status: "ok", code: "issue.occurrence.ok", data: { issueId: orcheIssueId, revision: 2 } });
    const orcheManifest = {
      version: 1,
      operations: [
        { op: "add", capture: capture({ sourceIdentity: "review/orche-batch", rootCauseKey: "orche-b-root", acceptanceKey: "orche-b-accept", occurrenceKey: "orche-b-occ" }) },
      ],
    };
    const orcheFile = path.join(context.cwd, "orche-batch.json");
    writeFileSync(orcheFile, JSON.stringify(orcheManifest));
    const orcheBatched = await executeCommand("issue.batch", { file: orcheFile, actor: "orche", operationId: "orche-batch" }, context);
    expect(orcheBatched).toMatchObject({ status: "ok", code: "issue.batch.ok", data: { actor: "orche" } });

    const leafRefused = await executeCommand("issue.add", {
      payload: capture({ sourceIdentity: "review/leaf", rootCauseKey: "leaf-root", acceptanceKey: "leaf-accept", occurrenceKey: "leaf-occ" }),
      actor: "fullstack-dev",
      operationId: "leaf-add",
    }, context);
    expect(leafRefused).toMatchObject({ status: "refused", code: "issue.scope-refused" });
    if (leafRefused.status === "refused") {
      expect(leafRefused.message).toContain("pm");
      expect(leafRefused.message).toContain("mgr");
      expect(leafRefused.message).toContain("orche");
      const moveSeatRecovery = issueRecoveryFor(
        "issue.move",
        "issue.scope-refused",
        leafRefused.message,
        issueId,
        "<id>",
      );
      expect(moveSeatRecovery).toContain("--actor pm");
      expect(moveSeatRecovery).toContain("--actor mgr");
      expect(moveSeatRecovery).toContain("--actor orche");
    }

    const reopenRecovery = issueRecoveryFor("issue.reopen", "issue.scope-refused", "refused", issueId, "<id>");
    expect(reopenRecovery).toContain("--actor pm");
    expect(reopenRecovery).toContain("--actor mgr");
    expect(reopenRecovery).toContain("--actor orche");
    const moveRouteRecovery = issueRecoveryFor("issue.move", "issue.scope-refused", "requires --to-authority", issueId, "<id>");
    expect(moveRouteRecovery).toContain("--to-authority");
    expect(moveRouteRecovery).toContain("mgr");
    expect(moveRouteRecovery).toContain("orche");

    for (const id of ["issue.add", "issue.occurrence", "issue.batch"]) {
      const cmd = definition(id);
      expect(cmd.description).toContain("pm");
      expect(cmd.description).toContain("mgr");
      expect(cmd.description).toContain("orche");
      expect(cmd.cli.options.find((option) => option.key === "actor")?.help).toContain("orche");
      const actorReqs = cmd.requirements.filter((req) => req.name === "actor");
      expect(actorReqs.length).toBeGreaterThan(0);
      for (const req of actorReqs) {
        expect(req.constraint).toContain("pm");
        expect(req.constraint).toContain("mgr");
        expect(req.constraint).toContain("orche");
      }
    }

    const show = definition("issue.show");
    expect(show.description).not.toContain("mstar issue show");
    expect(show.cli.options.find((opt) => opt.key === "id")?.help).not.toContain("mstar issue show");
    for (const id of ["issue.show", "issue.list", "issue.export"]) {
      expect(definition(id).description).not.toContain("Actor vocabulary");
    }
  });

  test("the retired project-manager actor is refused with --actor pm recovery", async () => {
    const context = await testContext();
    const refused = await executeCommand("issue.add", { payload: capture(), actor: "project-manager" }, context);
    expect(refused).toMatchObject({ status: "refused", code: "issue.scope-refused" });
    if (refused.status === "refused") {
      expect(refused.message).toContain("project-manager");
      expect(refused.message).toContain("--actor pm");
    }
  });

  test("unfinished moves recorded under project-manager resume and discard with --actor pm", async () => {
    const context = await testContext();
    const command = definition("issue.move");
    if (context.controlRoot === null) throw new Error("test context must provide an isolated harness");
    const repoKey = `github.com/acme/retired-move-${roots.length}`;
    const location = collaborationLocationOfRepoKey(repoKey, "local");
    mkdirSync(path.join(location.dbPath, ".."), { recursive: true, mode: 0o700 });
    await initializeCollaborationStore(location);
    await writeCollaborationStage(location, ({ db: lane }) => {
      lane.prepare("update collaboration_meta set authority_state = 'active' where id = 1").run();
    });

    const seedIssue = async (tag: string) => {
      const added = await executeCommand("issue.add", {
        payload: capture({
          occurrenceKey: `occ-${tag}`,
          sourceIdentity: `review/${tag}`,
          rootCauseKey: `root-${tag}`,
          acceptanceKey: `accept-${tag}`,
        }),
        operationId: `seed-${tag}`,
        actor: "pm",
      }, context);
      if (added.status !== "ok") throw new Error(`seed failed: ${JSON.stringify(added)}`);
      const issue = added.data as { issueId: string; revision: number };
      const page = await definition("issue.list").execute({}, context);
      if (page.status !== "ok") throw new Error("issue.list failed");
      const pageData = page.data;
      if (typeof pageData !== "object" || pageData === null || !("storeRevision" in pageData) || typeof pageData.storeRevision !== "number") {
        throw new Error("issue.list returned no storeRevision");
      }
      return { issue, storeRevision: pageData.storeRevision };
    };
    const stageRecorded = async (tag: string) => {
      const { issue, storeRevision } = await seedIssue(tag);
      const operationId = `move-retired-${tag}`;
      const reason = `recorded before the clean cut ${tag}`;
      await moveAcrossAuthorities({ harnessDir: context.controlRoot! }, {
        operationId, actor: "project-manager", sourceIssueId: issue.issueId,
        destinationAuthority: repoKey, reason,
      }, "staged");
      return { issue, storeRevision, operationId, reason };
    };

    const finished = await stageRecorded("finish");
    const resumed = await command.execute({
      id: finished.issue.issueId, expect: finished.issue.revision, expectStore: finished.storeRevision,
      actor: "pm", operationId: finished.operationId, toAuthority: repoKey,
      payload: { reason: finished.reason },
    }, context);
    expect(resumed).toMatchObject({ status: "ok", data: { phase: "published", resumedFrom: "staged" } });

    const discarded = await stageRecorded("discard");
    const receipt = await command.execute({
      id: discarded.issue.issueId, expect: discarded.issue.revision,
      actor: "pm", operationId: discarded.operationId, toAuthority: repoKey, discard: true,
      payload: { reason: discarded.reason },
    }, context);
    expect(receipt).toMatchObject({ status: "ok", data: { phase: "discarded", resumedFrom: "staged" } });

    const fresh = await seedIssue("fresh");
    const refused = await command.execute({
      id: fresh.issue.issueId, expect: fresh.issue.revision, expectStore: fresh.storeRevision,
      actor: "project-manager", operationId: "move-retired-fresh", toAuthority: repoKey,
      payload: { reason: "fresh retired actor write" },
    }, context);
    expect(refused).toMatchObject({ status: "refused", code: "issue.scope-refused" });
    if (refused.status === "refused") {
      expect(refused.message).toContain("project-manager");
      expect(refused.message).toContain("--actor pm");
      expect(refused.details?.recovery).toEqual(expect.stringContaining("--actor pm"));
      expect(refused.details?.recovery).toEqual(expect.stringContaining("recorded actor stays unchanged"));
    }
  }, 120_000);

  test("issue.list refusal on an uninitialized store carries navigation", async () => {
    const root = mkdtempSync(path.join(nodeOs.tmpdir(), "nav-issue-"));
    roots.push(root);
    const navContext: InvocationContext = {
      cwd: root,
      controlRoot: null,
      versions: { engine: null, cli: null, plugin: null, host: null, platform: null },
      signal: new AbortController().signal,
      effects: {
        readInput: async () => "",
        spawn: async () => ({ exitCode: 0, signal: null, stdout: "", stderr: "" }),
        startDashboard: async () => { throw new Error("unused"); },
        startView: async () => { throw new Error("unused"); },
        openBrowser: async () => { throw new Error("unused"); },
      },
    };
    const result = await executeCommand("issue.list", { harness: root }, navContext);
    expect(["ok", "refused"]).toContain(result.status);
    assertClassifiedEnvelope(result);
  });

  test("issueRecoveryFor handles collaboration.upgrade-required, collaboration.not-initialized, and batch store.revision-conflict explicitly", () => {
    const upgrade = issueRecoveryFor("issue.list", "collaboration.upgrade-required", "schema behind", "<id>", "<id>");
    expect(upgrade).toContain("mstar store upgrade --operator <name>");
    expect(upgrade).not.toContain("Correct the issue input");

    const notInit = issueRecoveryFor("issue.list", "collaboration.not-initialized", "no store", "<id>", "<id>");
    expect(notInit).toContain("mstar store init");
    expect(notInit).toContain("remote bind");
    expect(notInit).not.toContain("Correct the issue input");

    const batchConflict = issueRecoveryFor("issue.batch", "store.revision-conflict", "stale store", "<id>", "<id>");
    expect(batchConflict).toContain("expectStore");
    expect(batchConflict).toContain("mstar issue list");
    expect(batchConflict).not.toContain("Correct the issue input");
  });
});
