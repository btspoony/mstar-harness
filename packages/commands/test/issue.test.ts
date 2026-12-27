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
  withCollaborationWrite,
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

const UNUSED_EFFECTS: CommandEffects = {
  async readInput() { return ""; },
  async spawn() { throw new Error("not used"); },
  async startView() { throw new Error("not used"); },
  async openBrowser() { throw new Error("not used"); },
};

async function testContext(): Promise<InvocationContext> {
  const root = mkdtempSync(path.join(nodeOs.tmpdir(), "commands-issue-"));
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
    effects: UNUSED_EFFECTS,
  };
}

function definition(id: string) {
  const found = getCommandDefinitions().find((item) => item.id === id);
  if (found === undefined) throw new Error(`missing command definition: ${id}`);
  return found;
}

const contractOf = (id: string) => {
  const found = getCommandSchemas(getCommandDefinitions()).find((entry) => entry.id === id);
  if (found === undefined) throw new Error(`missing command contract: ${id}`);
  return found;
};

async function issueState(context: InvocationContext) {
  const store = await openStore({ harnessDir: context.controlRoot! }, "read");
  try {
    const tables = new Set((store.db.prepare("select name from sqlite_master where type='table'").all() as { name: string }[]).map(({ name }) => name));
    const count = (table: string) => (tables.has(table) ? (store.db.prepare(`select count(*) as n from ${table}`).get() as { n: number }).n : null);
    const meta = tables.has("store_meta") ? (store.db.prepare("select revision from store_meta where id = 1").get() as { revision: number } | null) : null;
    return {
      issues: count("issues"),
      issueTransitions: count("issue_transitions"),
      storeOperations: count("store_operations"),
      executionOperations: count("execution_operations"),
      storeMetaRevision: meta?.revision ?? null,
      issueCounter: tables.has("issue_counter") ? store.db.prepare("select * from issue_counter").all() : null,
    };
  } finally {
    store.close();
  }
}

const capture = (overrides: Record<string, unknown> = {}) => ({
  title: "Finding", kind: "bug", severity: "high", impact: "impact", acceptance: "acceptance",
  sourceIdentity: "review/1", rootCauseKey: "root-1", acceptanceKey: "accept-1", occurrenceKey: "occ-1",
  sourceKind: "qc", location: "src/example.ts", observedBehavior: "fails", evidence: ["repro"], discoveredAt: "2026-09-26T10:00:00Z",
  ...overrides,
});

const keysFor = (tag: string, extra: Record<string, unknown> = {}) =>
  capture({ sourceIdentity: `review/${tag}`, rootCauseKey: `${tag}-root`, acceptanceKey: `${tag}-accept`, occurrenceKey: `${tag}-occ`, ...extra });

async function seedIssue(context: InvocationContext, overrides: Record<string, unknown> = {}, opts: { operationId?: string; actor?: string } = {}) {
  const added = await executeCommand("issue.add", {
    payload: capture(overrides),
    actor: opts.actor ?? "pm",
    ...(opts.operationId !== undefined ? { operationId: opts.operationId } : {}),
  }, context);
  expect(added.status).toBe("ok");
  if (added.status !== "ok") throw new Error(`seed failed: ${JSON.stringify(added)}`);
  const receipt = added.data as { issueId: string; revision: number; operationId: string };
  const page = await definition("issue.list").execute({}, context);
  if (page.status !== "ok") throw new Error("issue.list failed");
  return { ...receipt, storeRevision: (page.data as { storeRevision: number }).storeRevision };
}

const staleRevisionRecovery = (issueId: string) =>
  `Run \`mstar issue show --id ${issueId}\` against the same harness selection if one was supplied, then rerun the original command with \`--expect <current-revision>\` added or replacing the stale value, keeping \`--operation-id\`, \`--actor\`, and the original payload unchanged.`;

function conditionMatches(schema: Record<string, unknown>, value: unknown): boolean {
  if (Array.isArray(schema.required)) {
    if (typeof value !== "object" || value === null) return false;
    if (schema.required.some((key) => typeof key === "string" && !(key in (value as Record<string, unknown>)))) return false;
  }
  if (Array.isArray(schema.enum) && !schema.enum.includes(value)) return false;
  if (schema.properties !== undefined && typeof schema.properties === "object" && schema.properties !== null) {
    if (typeof value !== "object" || value === null) return false;
    for (const [key, child] of Object.entries(schema.properties as Record<string, Record<string, unknown>>)) {
      const record = value as Record<string, unknown>;
      if (record[key] !== undefined && !conditionMatches(child, record[key])) return false;
    }
  }
  if (schema.contains !== undefined) {
    return Array.isArray(value) && value.some((item) => conditionMatches(schema.contains as Record<string, unknown>, item));
  }
  return true;
}

const publishedConditionHolds = (schema: Record<string, unknown>, value: unknown): boolean =>
  !Array.isArray(schema.allOf) || schema.allOf.every((entry) => {
    if (typeof entry !== "object" || entry === null) return true;
    const rule = entry as Record<string, unknown>;
    return rule.if === undefined || !conditionMatches(rule.if as Record<string, unknown>, value) || rule.then === undefined || conditionMatches(rule.then as Record<string, unknown>, value);
  });

describe("issue command family", () => {
  test("closure input schemas allow optional payloads while admission retains payload requirements", () => {
    for (const verb of ["close", "supersede", "reopen"] as const) {
      const command = definition(`issue.${verb}`);
      const actorOnly = { id: "I-000001", actor: "pm", expect: 0 };
      expect(command.input.safeParse(actorOnly).success).toBe(true);
      expect(admitCommandInput(command, actorOnly, contractOf(command.id)).success).toBe(false);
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
    for (const verb of ["close", "waive", "duplicate", "supersede"] as const) {
      const schema = definition(`issue.${verb}`).payloads?.payload?.schema;
      const jsonSchema = contractOf(`issue.${verb}`).payloadSchemas.payload as { required?: string[] } | undefined;
      expect(schema?.safeParse({ reason: "done" }).success).toBe(true);
      expect(schema?.safeParse({ reason: "done", references: "not-an-array" }).success).toBe(false);
      expect(jsonSchema?.required).toContain("reason");
      expect(jsonSchema?.required ?? []).not.toContain("references");
    }
    const batchSchema = contractOf("issue.batch").payloadSchemas.inputDocument;
    expect(batchSchema).toBeDefined();
    expect(JSON.stringify(batchSchema)).toContain("resolved");
    expect(JSON.stringify(batchSchema)).toContain("obsolete");
  });

  test("public admission and execution preserve numeric CAS and structured issue refusals", async () => {
    const context = await testContext();
    const seed = await seedIssue(context);
    expect(seed.operationId).toMatch(/^[0-9a-f-]{36}$/);
    const shown = await executeCommand("issue.show", { id: seed.issueId }, context);
    expect(shown).toMatchObject({ status: "ok", data: { id: seed.issueId, revision: seed.revision } });

    const triageDef = definition("issue.triage");
    const triageContract = contractOf("issue.triage");
    const triageInput = { id: seed.issueId, actor: "pm", payload: { reason: "publicly admitted numeric revision" } };
    expect(admitCommandInput(triageDef, { ...triageInput, expect: seed.revision }, triageContract).success).toBe(true);
    for (const bad of [triageInput, { ...triageInput, expect: "not-a-revision" }]) {
      expect(admitCommandInput(triageDef, bad, triageContract)).toMatchObject({ success: false, envelope: { status: "usage", code: "command.invalid-input" } });
    }
    const beforeInvalidCas = await issueState(context);
    for (const bad of [triageInput, { ...triageInput, expect: "not-a-revision" }]) {
      expect(await executeCommand("issue.triage", bad, context)).toMatchObject({ status: "usage", code: "command.invalid-input" });
    }
    expect(await issueState(context)).toEqual(beforeInvalidCas);

    expect(await executeCommand("issue.triage", { ...triageInput, expect: seed.revision, operationId: "public-numeric-triage" }, context)).toMatchObject({
      status: "ok", data: { issueId: seed.issueId, revision: seed.revision + 1, operationId: "public-numeric-triage" },
    });
    const beforeStale = await issueState(context);
    expect(await executeCommand("issue.triage", { ...triageInput, expect: seed.revision, operationId: "public-stale-triage" }, context)).toMatchObject({ status: "refused", code: "issue.revision-conflict" });
    expect(await issueState(context)).toEqual(beforeStale);

    const beforeBlank = await issueState(context);
    expect(await executeCommand("issue.add", { payload: keysFor("blank"), operationId: "", actor: "pm" }, context)).toMatchObject({ status: "refused", code: "issue.invalid-payload", details: { paths: ["operationId"] } });
    expect(await issueState(context)).toEqual(beforeBlank);

    const malformed = await executeCommand("issue.add", { payload: {}, actor: "pm" }, context);
    expect(malformed).toMatchObject({
      status: "usage", code: "command.invalid-input",
      details: { diagnostics: expect.arrayContaining([expect.objectContaining({ path: "payload.rootCauseKey", code: "invalid_type", expected: "string", received: "undefined" })]) },
    });
    const next = await seedIssue(context, keysFor("next"));
    expect(next.issueId).toBe("I-000002");
    expect(next.operationId).toMatch(/^[0-9a-f-]{36}$/);

    const replayInput = keysFor("replay");
    const replayFirst = await executeCommand("issue.add", { payload: replayInput, operationId: "public-replay", actor: "pm" }, context);
    expect(replayFirst).toMatchObject({ status: "ok", data: { operationId: "public-replay" } });
    const beforeReplay = await issueState(context);
    expect(await executeCommand("issue.add", { payload: replayInput, operationId: "public-replay", actor: "pm" }, context)).toEqual(replayFirst);
    expect(await executeCommand("issue.add", { payload: { ...replayInput, title: "Conflicting request" }, operationId: "public-replay", actor: "pm" }, context)).toMatchObject({ status: "refused", code: "store.operation-conflict" });
    expect(await issueState(context)).toEqual(beforeReplay);
  });

  test("closure evidence rules follow the effective disposition at execution", async () => {
    const context = await testContext();
    const issue = await seedIssue(context, keysFor("closure-rules"), { operationId: "closure-rules-seed" });
    let sequence = 0;
    const close = (disposition: string, payload: Record<string, unknown>) =>
      executeCommand("issue.duplicate", { id: issue.issueId, expect: issue.revision, disposition, payload, operationId: `closure-rules-${++sequence}`, actor: "pm" }, context);

    for (const [disp, payload] of [
      ["resolved", { reason: "fixed", references: ["qa/evidence.md"] }],
      ["resolved", { reason: "fixed", alignmentRef: "QA gate" }],
      ["duplicate", { reason: "same issue" }],
    ] as const) {
      expect(await close(disp, payload)).toMatchObject({ status: "refused", code: "issue.invalid-disposition" });
    }
    const nullCanonical = await close("obsolete", { reason: "subject removed", references: ["commit abc123 deletes src/gone.ts"], canonicalIssueId: null });
    expect(nullCanonical).toMatchObject({ status: "refused", code: "issue.invalid-disposition" });
    expect(JSON.stringify(nullCanonical)).toContain("takes no canonicalIssueId");
    const wrongType = await close("resolved", { reason: "fixed", references: "not-an-array", alignmentRef: "QA gate" });
    expect(wrongType).toMatchObject({ status: "usage", code: "command.invalid-input" });
    expect(JSON.stringify(wrongType)).toContain("payload.references");
    const target = await seedIssue(context, keysFor("closure-rules-target"), { operationId: "closure-rules-target" });
    expect(await close("duplicate", { reason: "same issue", canonicalIssueId: target.issueId })).toMatchObject({ status: "ok" });
  });

  test("malformed capture and non-reopen refusals carry operation-accurate recovery", async () => {
    const context = await testContext();
    expect((await definition("issue.add").execute({ payload: {}, operationId: "bad-capture", actor: "pm" }, context)).status).toBe("refused");
    const page = await definition("issue.list").execute({}, context);
    expect(page.status === "ok" ? (page.data as { items: unknown[] }).items : null).toEqual([]);

    for (const [input, mustContain, mustExclude] of [
      [{ payload: { title: "only a title" }, operationId: "bad-capture-fields", actor: "pm" }, "Correct the payload field(s) named in this refusal", "payload.reason"],
      [{ payload: "{not json", operationId: "bad-capture-json", actor: "pm" }, "parses as a JSON object", "Run mstar issue show"],
      [{ payload: capture(), operationId: "bad-capture-seat", actor: "qc-specialist" }, "As an authorized actor", "payload.reason"],
    ] as const) {
      const refused = await definition("issue.add").execute(input, context);
      expect(refused.status).toBe("refused");
      const recovery = refused.status === "refused" ? String(refused.details?.recovery) : "";
      expect(recovery).toContain(mustContain);
      expect(recovery).not.toContain(mustExclude);
    }
  });

  test("milestone mode-unavailable and provider-managed recoveries name local or mirror ingest", () => {
    const modeUnavailable = String(
      milestoneFailure("milestone.add", Object.assign(new Error("remote"), { code: "collaboration.mode-unavailable" })).details?.recovery,
    );
    expect(modeUnavailable).toContain("mstar issue-sync ingest --records <file|->");
    expect(modeUnavailable).toContain("from a local or mirror checkout");
    const managed = String(
      milestoneFailure("milestone.update", Object.assign(new Error("managed"), { code: "milestone.provider-managed" })).details?.recovery,
    );
    expect(managed).toContain("mstar issue-sync ingest --records <file|->");
    expect(managed).toContain("from a local or mirror checkout");
  });

  test("remote effect-pending recovery describes the legacy cache rebuild route without retired outbox verbs", () => {
    const recovery = issueRecoveryFor("issue.move", "remote.effect-pending", "blocked", "issue-1");
    expect(recovery).toContain("mstar store collaboration remote bind --harness <abs> --input <file|->");
    expect(recovery).toContain("mstar store collaboration remote observe --input <file|->");
    expect(recovery).toContain("retained name");
    expect(recovery).not.toContain("outbox");
    expect(recovery).not.toContain("issue-sync ingest");
    const addRecovery = issueRecoveryFor("issue.add", "remote.effect-pending", "blocked", "issue-1");
    expect(addRecovery).toBe(recovery);
    const milestoneRecovery = String(
      milestoneFailure("milestone.add", Object.assign(new Error("blocked"), {
        code: "remote.effect-pending",
        details: { condition: "remote-unsafe-rewrite", reasons: ["remote_outbox_receipts present"], counts: {} },
      })).details?.recovery,
    );
    expect(milestoneRecovery).toContain("mstar store collaboration remote bind --harness <abs> --input <file|->");
    expect(milestoneRecovery).toContain("mstar store collaboration remote observe --input <file|->");
    expect(milestoneRecovery).not.toContain("outbox");
    expect(milestoneRecovery).not.toContain("issue-sync ingest");
  });

  test("issue read commands omit and reject the retired project selector", () => {
    for (const verb of ["list", "export", "show"]) {
      const command = definition(`issue.${verb}`);
      expect(command.cli.options.map((option) => option.key)).not.toContain("project");
      expect(command.input.safeParse({ project: "proj-a" }).success).toBe(false);
    }
  });

  test("reads list, show and export carry observation evidence from the same store", async () => {
    const context = await testContext();
    const { issueId } = await seedIssue(context, {}, { operationId: "capture-1" });
    const listed = await definition("issue.list").execute({}, context);
    const shown = await definition("issue.show").execute({ id: issueId }, context);
    const exported = await definition("issue.export").execute({ id: issueId }, context);
    expect(listed.status).toBe("ok");
    expect(shown.status).toBe("ok");
    expect(exported.status).toBe("ok");
    if (listed.status !== "ok" || shown.status !== "ok" || exported.status !== "ok") return;
    const page = listed.data as { items: Array<{ id: string }>; storeRevision: number; collaboration: { scope: { kind: string; key: string }; completeness: string; asOf: string; revision: number } };
    expect(page.items.map(({ id }) => id)).toContain(issueId);
    expect(page.collaboration).toMatchObject({ completeness: "complete", revision: page.storeRevision, scope: { kind: "query" } });
    expect(page.collaboration.scope.key.startsWith("issues:")).toBe(true);
    expect(Number.isNaN(Date.parse(page.collaboration.asOf))).toBe(false);
    expect(shown.data).toMatchObject({ id: issueId, title: "Finding", collaboration: { scope: { kind: "query", key: `issue:${issueId}` }, revision: page.storeRevision } });
    expect(exported.data).toMatchObject({ id: issueId, title: "Finding" });
  });

  test("actor-only disposition closes an issue and stale triage/close revisions share exact CLI recovery", async () => {
    const context = await testContext();
    const seed = await seedIssue(context, {}, { operationId: "capture-stale" });
    const expected = staleRevisionRecovery(seed.issueId);
    const staleTriage = await definition("issue.triage").execute({ id: seed.issueId, payload: { reason: "reclassify", severity: "low" }, operationId: "stale-triage", actor: "pm", expect: seed.revision - 1 }, context);
    expect(staleTriage.status === "refused" ? staleTriage.details?.recovery : undefined).toBe(expected);
    const staleClose = await definition("issue.close").execute({ id: seed.issueId, payload: { reason: "done", references: ["qa.md"], alignmentRef: "QA approved" }, operationId: "stale-close", actor: "pm", expect: seed.revision - 1 }, context);
    expect(staleClose.status === "refused" ? staleClose.details?.recovery : undefined).toBe(expected);
    expect(await definition("issue.show").execute({ id: seed.issueId }, context)).toMatchObject({ status: "ok", data: { id: seed.issueId, revision: seed.revision, severity: "high" } });
    expect((await definition("issue.close").execute({ id: seed.issueId, payload: { reason: "done", references: ["qa.md"], alignmentRef: "QA approved" }, operationId: "actor-only-close", actor: "pm", expect: seed.revision }, context)).status).toBe("ok");
    expect(await definition("issue.show").execute({ id: seed.issueId }, context)).toMatchObject({ status: "ok", data: { id: seed.issueId, revision: seed.revision + 1, disposition: "resolved" } });
  });

  test("provider-backed cached issues refuse local triage and close with ingest recovery", async () => {
    const context = await testContext();
    const seed = await seedIssue(context, {}, { operationId: "capture-cached-issue" });
    await withCollaborationWrite({ harnessDir: context.controlRoot! }, ({ db }) => {
      db.prepare("update issues set provider = 'linear', external_id = 'linear-ext-1' where id = ?").run(seed.issueId);
    });
    const triage = await definition("issue.triage").execute({ id: seed.issueId, payload: { reason: "reclassify", severity: "low" }, operationId: "cached-triage", actor: "pm", expect: seed.revision }, context);
    expect(triage).toMatchObject({ status: "refused", code: "issue.provider-managed" });
    expect(triage.status === "refused" ? triage.details?.recovery : undefined).toContain("mstar issue-sync ingest");
    expect(triage.status === "refused" ? triage.details?.recovery : undefined).toContain("from a local or mirror checkout");
    const close = await definition("issue.close").execute({ id: seed.issueId, payload: { reason: "done", references: ["qa.md"], alignmentRef: "QA approved" }, operationId: "cached-close", actor: "pm", expect: seed.revision }, context);
    expect(close).toMatchObject({ status: "refused", code: "issue.provider-managed" });
    expect(close.status === "refused" ? close.details?.recovery : undefined).toContain("read-only cache row");
    expect(close.status === "refused" ? close.details?.recovery : undefined).toContain("from a local or mirror checkout");
    expect(await definition("issue.show").execute({ id: seed.issueId }, context)).toMatchObject({ status: "ok", data: { id: seed.issueId, revision: seed.revision, severity: "high", disposition: "open" } });
  });

  test("payload JSON strings decode and expose domain schema links", async () => {
    const context = await testContext();
    const command = definition("issue.add");
    expect((await command.execute({ payload: JSON.stringify(capture()), operationId: "capture-json", actor: "pm" }, context)).status).toBe("ok");
    expect(command.payloads).toHaveProperty("payload");
    expect(command.effects).toEqual(["write"]);
    expect(definition("issue.export").effects).toEqual(["read"]);
  });

  test("--expect help documents revision CAS only for CAS-enforcing issue commands", () => {
    for (const verb of ["triage", "close", "waive", "duplicate", "supersede", "reopen", "link", "move"]) {
      expect(definition(`issue.${verb}`).cli.options.find((o) => o.key === "expect")?.help ?? "").toContain("revision CAS, not an execution token");
    }
    for (const verb of ["add", "list", "show", "export", "occurrence", "batch"]) {
      expect(definition(`issue.${verb}`).cli.options.some((o) => o.key === "expect")).toBe(false);
    }
  });

  test("payload schema refusals project per-field diagnostics, enum facts, and engine causes", async () => {
    const context = await testContext();
    const command = definition("issue.add");
    expect(command.payloads?.payload?.schema.safeParse({}).success).toBe(false);
    expect(command.payloads?.payload?.schema.safeParse(capture()).success).toBe(true);

    const invalid = await command.execute({ payload: { ...capture(), title: 42 }, operationId: "invalid-payload", actor: "pm" }, context);
    expect(invalid.status).toBe("refused");
    if (invalid.status === "refused") {
      expect(invalid.details?.paths).toContain("payload.title");
      expect(invalid.details?.diagnostics).toContainEqual(expect.objectContaining({ path: "payload.title", code: "invalid_type", expected: "string", received: "42" }));
    }
    const missingActor = await command.execute({ payload: capture() }, context);
    expect(missingActor.status === "refused" ? missingActor.details?.paths : undefined).toEqual(["actor"]);

    const badEnum = await command.execute({ payload: { ...capture(), kind: "not-a-kind" }, operationId: "invalid-enum", actor: "pm" }, context);
    expect(badEnum.status === "refused" ? badEnum.details?.diagnostics : undefined).toContainEqual(expect.objectContaining({
      path: "payload.kind", code: "invalid_value", expected: "bug | risk | improvement | request | decision | review-obligation", received: "not-a-kind",
    }));

    const ambiguous = await command.execute({ payload: capture({ sourceIdentity: "unknown", rootCauseKey: "unknown", acceptanceKey: "?" }), operationId: "ambiguous", actor: "pm" }, context);
    expect(ambiguous).toMatchObject({ status: "refused", code: "issue.ambiguous-identity" });
    const causes = (ambiguous.status === "refused" ? ambiguous.details?.causes : undefined) as Array<{ code: string }> | undefined;
    expect(causes?.length).toBeGreaterThanOrEqual(2);
    expect(causes?.every((cause) => cause.code === "issue.ambiguous-identity")).toBe(true);
  });

  test("triage enforces typed nullable owner, updates title without changing identity, and refuses blank title", async () => {
    const context = await testContext();
    const triage = definition("issue.triage").payloads?.payload?.schema;
    expect(triage?.safeParse({ reason: "reclassify", owner: "reviewer" }).success).toBe(true);
    expect(triage?.safeParse({ reason: "reclassify", owner: null }).success).toBe(true);
    expect(triage?.safeParse({ reason: "reclassify", owner: 7 }).success).toBe(false);
    expect(triage?.safeParse({ reason: "reclassify", owner: { role: "pm" } }).success).toBe(false);

    const seed = await seedIssue(context, {}, { operationId: "capture-title" });
    const before = await definition("issue.show").execute({ id: seed.issueId }, context);
    const identityKey = before.status === "ok" ? (before.data as { identityKey: string }).identityKey : "";
    expect(await definition("issue.triage").execute({ id: seed.issueId, payload: { reason: "reclassify", owner: "reviewer", title: "Corrected finding title" }, operationId: "triage-title", actor: "pm", expect: seed.revision }, context)).toMatchObject({ status: "ok", data: { revision: seed.revision + 1 } });
    expect(await definition("issue.show").execute({ id: seed.issueId }, context)).toMatchObject({ status: "ok", data: { title: "Corrected finding title", owner: "reviewer", revision: seed.revision + 1, identityKey } });

    const beforeBlank = await issueState(context);
    expect(await definition("issue.triage").execute({ id: seed.issueId, payload: { reason: "sharpen", title: "  " }, operationId: "triage-blank-title", actor: "pm", expect: seed.revision + 1 }, context)).toMatchObject({ status: "refused", code: "issue.invalid-payload", details: { paths: ["payload.title"] } });
    expect(await issueState(context)).toEqual(beforeBlank);
  });

  test("omitted replay ids stay distinct while explicit replay ids replay once and reject conflicts", async () => {
    const context = await testContext();
    const first = await seedIssue(context, keysFor("auto-1"));
    const second = await seedIssue(context, keysFor("auto-2"));
    expect(first.operationId).not.toBe(second.operationId);
    expect(first.operationId).toMatch(/^[0-9a-f-]{36}$/);
    const input = keysFor("replay");
    const explicit = await executeCommand("issue.add", { payload: input, operationId: "capture-replay", actor: "pm" }, context);
    expect(explicit.status).toBe("ok");
    expect(await executeCommand("issue.add", { payload: input, operationId: "capture-replay", actor: "pm" }, context)).toEqual(explicit);
    expect(await executeCommand("issue.add", { payload: capture({ title: "Different issue", occurrenceKey: "different-occurrence" }), operationId: "capture-replay", actor: "pm" }, context)).toMatchObject({ status: "refused", code: "store.operation-conflict" });
  });

  test("published move action is cross-authority only and refuses unsupported combinations", async () => {
    const context = await testContext();
    const seed = await seedIssue(context, {}, { operationId: "move-seed" });
    const command = definition("issue.move");
    expect(command.cli.options.map((o) => o.key)).not.toContain("project");
    expect(command.cli.options).toContainEqual(expect.objectContaining({ key: "toAuthority", flags: "--to-authority <repo-key>" }));
    expect(command.cli.options).toContainEqual(expect.objectContaining({ key: "discard", flags: "--discard" }));
    expect(admitCommandInput(command, { id: seed.issueId, actor: "pm", expect: seed.revision, expectStore: 0, payload: { reason: "belongs elsewhere" }, toAuthority: "github.com/acme/elsewhere" }, contractOf(command.id)).success).toBe(true);
    expect(command.requirements).toContainEqual(expect.objectContaining({ name: "expect", route: "cli", required: true }));
    expect(command.requirements).toContainEqual(expect.objectContaining({ name: "expectStore", route: "cli", required: true, condition: { field: "discard", present: false } }));

    const base = { id: seed.issueId, expect: seed.revision, expectStore: seed.storeRevision, actor: "pm" };
    expect(await command.execute({ ...base, operationId: "move-project-payload", payload: { projectId: "proj-b", reason: "belongs to b" } }, context)).toMatchObject({ status: "refused", code: "issue.invalid-payload" });
    const noAuthority = await command.execute({ ...base, operationId: "move-no-authority", payload: { reason: "intra-repository move removed" } }, context);
    expect(noAuthority).toMatchObject({ status: "refused", code: "issue.scope-refused", details: { paths: ["toAuthority"] } });
    if (noAuthority.status === "refused") expect(noAuthority.details?.recovery).toEqual(expect.stringContaining("--to-authority"));

    const discardedLocally = await command.execute({ ...base, operationId: "move-discard-local", discard: true, payload: { reason: "nothing to abandon" } }, context);
    expect(discardedLocally).toMatchObject({ status: "refused", code: "issue.scope-refused", details: { paths: ["discard"] } });
    if (discardedLocally.status === "refused") expect(discardedLocally.details?.recovery).toEqual(expect.stringContaining("--to-authority"));
    expect(await command.execute({ ...base, operationId: "move-blank-authority", toAuthority: "  ", payload: { reason: "blank" } }, context)).toMatchObject({ status: "refused", code: "issue.scope-refused" });
    const unknownAuth = await command.execute({ ...base, operationId: "move-unknown-authority", toAuthority: "github.com/acme/never-created-authority", payload: { reason: "typo" } }, context);
    expect(unknownAuth).toMatchObject({ status: "refused", code: "collaboration.not-initialized" });
    if (unknownAuth.status === "refused") expect(unknownAuth.details?.recovery).toEqual(expect.stringContaining("mstar store init"));
    expect(await command.execute({ id: seed.issueId, expect: seed.revision, actor: "pm", operationId: "move-discard-authority", discard: true, toAuthority: "github.com/acme/never-created-authority", payload: { reason: "abandon" } }, context)).toMatchObject({ status: "refused", code: "collaboration.move-phase-invalid", details: { operation_id: "move-discard-authority" } });
    expect(await command.execute({ ...base, operationId: "move-discard-store-base", discard: true, toAuthority: "github.com/acme/never-created-authority", payload: { reason: "abandon" } }, context)).toMatchObject({ status: "refused", code: "issue.invalid-payload", details: { paths: ["expectStore"] } });
    for (const flag of ["input", "out"] as const) {
      const handoffOnly = await command.execute({ ...base, operationId: `move-handoff-no-authority-${flag}`, ...(flag === "input" ? { input: "/nonexistent/handoff.json" } : { out: "/nonexistent/handoff.json" }), payload: { reason: "handoff" } }, context);
      expect(handoffOnly).toMatchObject({ status: "refused", code: "issue.scope-refused", details: { paths: [flag] } });
    }
    const noExpect = await command.execute({ id: seed.issueId, expectStore: seed.storeRevision, actor: "pm", operationId: "move-expect-missing", payload: { reason: "no revision" } }, context);
    expect(noExpect).toMatchObject({ status: "refused", code: "issue.invalid-payload", details: { paths: ["expect"] } });
    expect(await command.execute({ id: seed.issueId, expectStore: seed.storeRevision, actor: "pm", operationId: "move-expect-staged", toAuthority: "github.com/acme/never-created-authority", payload: { reason: "no cas" } }, context)).toMatchObject({ status: "refused", code: "issue.invalid-payload", details: { paths: ["expect"] } });
    expect(await command.execute({ id: seed.issueId, expectStore: seed.storeRevision, actor: "pm", operationId: "move-expect-handoff", toAuthority: "github.com/acme/never-created-authority", input: "/nonexistent/handoff.json", payload: { reason: "peer half" } }, context)).toMatchObject({ status: "refused", code: "issue.invalid-payload", details: { paths: ["input"] } });

    const beforeSeat = await issueState(context);
    const badSeat = await command.execute({ id: seed.issueId, expect: seed.revision, actor: "leaf-observer", operationId: "discard-without-seat", discard: true, toAuthority: "github.com/acme/discard-seat-destination", payload: { reason: "not my seat" } }, context);
    expect(badSeat).toMatchObject({ status: "refused", code: "issue.scope-refused" });
    if (badSeat.status === "refused") expect(badSeat.message).toEqual(expect.stringContaining("pm"));
    expect(await issueState(context)).toEqual(beforeSeat);
  }, 60_000);

  test("milestone failure fallback recovery carries no project selector", () => {
    const envelope = milestoneFailure("milestone.assign", Object.assign(new Error("Milestone missing"), { code: "milestone.not-found" }));
    expect(envelope).toMatchObject({ status: "refused", code: "milestone.not-found" });
    expect(String(envelope.details?.recovery)).toContain("mstar milestone");
    expect(String(envelope.details?.recovery)).not.toContain("--project");
  });

  test("addressed issue mutations publish issue id and revision CAS minima", () => {
    for (const verb of ["occurrence", "triage", "close", "reopen", "move", "waive", "duplicate", "supersede", "link"]) {
      const command = definition(`issue.${verb}`);
      for (const route of ["cli", "mcp"] as const) expect(command.requirements).toContainEqual(expect.objectContaining({ name: "id", route, required: true }));
      expect(command.cli.options).toContainEqual(expect.objectContaining({ key: "id", required: true }));
      expect(command.input.safeParse({ actor: "pm" }).success).toBe(false);
    }
    expect(definition("issue.export").cli.options).toContainEqual(expect.objectContaining({ key: "id", required: false }));
    expect(definition("issue.add").cli.options.some((o) => o.key === "id")).toBe(false);
    expect(definition("issue.add").input.safeParse({ id: "I-000001", actor: "pm", payload: {} }).success).toBe(false);
    for (const verb of ["triage", "close", "reopen", "move", "waive", "duplicate", "supersede", "link"]) {
      const command = definition(`issue.${verb}`);
      const conditional = verb === "move" ? { condition: { field: "input", present: false } } : {};
      expect(command.requirements).toContainEqual(expect.objectContaining({ name: "expect", required: true, constraint: expect.stringContaining("mstar issue show"), ...conditional }));
      if (verb !== "move") expect(command.input.safeParse({ id: "I-000001", actor: "pm", payload: {} }).success).toBe(false);
    }
    expect(definition("issue.move").input.safeParse({ id: "I-000001", actor: "pm", expectStore: 0, payload: {} }).success).toBe(true);
  });

  test("published issue commands are exactly the engine action vocabulary plus the batch verb, in order", () => {
    expect(getCommandDefinitions().filter((command) => command.id.startsWith("issue.")).map((command) => command.id))
      .toEqual([...ISSUE_ACTION_NAMES.map((verb) => `issue.${verb}`), "issue.batch", "issue.tech-debt"]);
  });

  test("the published batch document states every close and link variant machine-readably", () => {
    const published = contractOf("issue.batch").payloadSchemas.inputDocument as Record<string, unknown> | undefined;
    if (published === undefined) throw new Error("issue.batch publishes no manifest JSON Schema");
    const variants = (published.properties as Record<string, any>).operations.items.anyOf as Array<Record<string, any>>;
    expect(variants).toHaveLength(11);
    const closeVariants = variants.filter((variant) => variant.properties?.op?.const === "close");
    expect(closeVariants).toHaveLength(5);
    for (const variant of closeVariants) {
      expect(variant.additionalProperties).toBe(false);
      expect(variant.required).toEqual(expect.arrayContaining(["op", "id", "disposition", "evidence", "expect"]));
    }
    const evidenceOf = (d: string) => (closeVariants.find((v) => v.properties.disposition.const === d) as Record<string, any>).properties.evidence as Record<string, any>;
    expect(evidenceOf("resolved").properties.references.contains).toEqual({ type: "string", pattern: "\\S" });
    expect(evidenceOf("waived").required).not.toContain("references");
    expect(evidenceOf("obsolete").properties.canonicalIssueId).toEqual({ not: {} });
    expect(evidenceOf("duplicate").properties.canonicalIssueId.minLength).toBe(1);
    const forms = (variants.find((v) => v.properties?.op?.const === "link") as Record<string, any>).properties.link.anyOf as Array<Record<string, any>>;
    expect(forms).toHaveLength(2);
    expect(forms[0]).toMatchObject({ required: ["relation", "issueId"], additionalProperties: false });
    expect(forms[1]).toMatchObject({ required: ["kind", "target"], additionalProperties: false });
    expect(published.allOf).toEqual([
      {
        if: { required: ["operations"], properties: { operations: { type: "array", contains: { type: "object", required: ["op"], properties: { op: { enum: ["assign-milestone"] } } } } } },
        then: { required: ["expectStore"] },
      },
    ]);
    const linkPayload = getPayloadSchema("IssueLink");
    expect(linkPayload.fields).toEqual([]);
    expect(linkPayload.oneOf).toHaveLength(2);
  });

  test("a malformed optional payload field refuses through the CLI from the shared schema", async () => {
    const context = await testContext();
    const refused = await definition("issue.add").execute({ payload: { ...capture(), owner: 42 }, actor: "pm", operationId: "cli-v18b" }, context);
    expect(refused).toMatchObject({ status: "refused", code: "issue.invalid-payload" });
    if (refused.status === "refused") expect(refused.details?.paths).toContain("payload.owner");
  });

  test("issue batch publishes its manifest document and applies it from --file", async () => {
    const context = await testContext();
    const manifest = { version: 1, operations: [{ op: "add", capture: capture({ occurrenceKey: "batch-occ-1" }) }, { op: "link", id: "$0", link: { kind: "plan", target: "plan-batch" }, expect: 1 }] };
    const file = path.join(context.cwd, "batch.json");
    writeFileSync(file, JSON.stringify(manifest));
    const batch = definition("issue.batch");
    expect(batch.payloads?.inputDocument?.schema.safeParse(manifest).success).toBe(true);
    expect(batch.requirements).toContainEqual(expect.objectContaining({ name: "file", route: "cli", required: true }));
    const assignWithoutPin = { version: 1, operations: [{ op: "assign-milestone", id: "I-000001", milestoneId: null, reason: "r", expect: 1 }] };
    expect(batch.payloads?.inputDocument?.schema.safeParse({ version: 1, operations: [{ op: "move", id: "I-000001", reason: "r", expect: 1 }] }).success).toBe(false);
    expect(batch.payloads?.inputDocument?.schema.safeParse(assignWithoutPin).success).toBe(false);
    expect(batch.payloads?.inputDocument?.schema.safeParse({ ...assignWithoutPin, expectStore: 3 }).success).toBe(true);

    const publishedManifest = contractOf("issue.batch").payloadSchemas.inputDocument as Record<string, unknown>;
    expect(publishedConditionHolds(publishedManifest, assignWithoutPin)).toBe(false);
    expect(publishedConditionHolds(publishedManifest, { ...assignWithoutPin, expectStore: 3 })).toBe(true);
    expect(publishedConditionHolds(publishedManifest, { version: 1, operations: [{ op: "add" }] })).toBe(true);
    expect((publishedManifest.properties as Record<string, { description?: string }>)?.expectStore?.description).toContain("assign-milestone");

    const first = await executeCommand("issue.batch", { file, actor: "pm", operationId: "cli-batch" }, context);
    expect(first).toMatchObject({ status: "ok", code: "issue.batch.ok", data: { operationId: "cli-batch", replayed: false } });
    expect(await executeCommand("issue.batch", { file, actor: "pm", operationId: "cli-batch" }, context)).toMatchObject({ status: "ok", data: { replayed: true } });
    expect(await executeCommand("issue.batch", { file: path.join(context.cwd, "missing.json"), actor: "pm" }, context)).toMatchObject({ status: "refused", code: "issue.invalid-payload", details: { paths: ["file"] } });
  });

  test("mgr and orche actors succeed on issue.add, issue.occurrence, and issue.batch and definitions expose all lead seats", async () => {
    const context = await testContext();
    for (const actor of ["mgr", "orche"] as const) {
      const added = await seedIssue(context, keysFor(actor), { actor, operationId: `${actor}-add` });
      expect(await executeCommand("issue.occurrence", {
        id: added.issueId, actor, operationId: `${actor}-occ`,
        payload: { sourceIdentity: `review/${actor}`, rootCauseKey: `${actor}-root`, acceptanceKey: `${actor}-accept`, occurrenceKey: `${actor}-occ-2`, sourceKind: "qc", location: "src/example.ts", observedBehavior: "again", evidence: ["repro-2"], discoveredAt: "2026-12-20T00:00:00Z" },
      }, context)).toMatchObject({ status: "ok", code: "issue.occurrence.ok", data: { issueId: added.issueId, revision: 2 } });
      const file = path.join(context.cwd, `${actor}-batch.json`);
      writeFileSync(file, JSON.stringify({ version: 1, operations: [{ op: "add", capture: keysFor(`${actor}-batch`) }] }));
      expect(await executeCommand("issue.batch", { file, actor, operationId: `${actor}-batch` }, context)).toMatchObject({ status: "ok", code: "issue.batch.ok", data: { actor } });
    }

    const leafRefused = await executeCommand("issue.add", { payload: keysFor("leaf"), actor: "fullstack-dev", operationId: "leaf-add" }, context);
    expect(leafRefused).toMatchObject({ status: "refused", code: "issue.scope-refused" });
    if (leafRefused.status === "refused") {
      for (const seat of ["pm", "mgr", "orche"]) expect(leafRefused.message).toContain(seat);
      const rec = issueRecoveryFor("issue.move", "issue.scope-refused", leafRefused.message, "I-000001");
      for (const seat of ["--actor pm", "--actor mgr", "--actor orche"]) expect(rec).toContain(seat);
    }
    const reopenRec = issueRecoveryFor("issue.reopen", "issue.scope-refused", "refused", "I-000001");
    for (const seat of ["--actor pm", "--actor mgr", "--actor orche"]) expect(reopenRec).toContain(seat);
    for (const token of ["--to-authority", "mgr", "orche"]) expect(issueRecoveryFor("issue.move", "issue.scope-refused", "requires --to-authority", "I-000001")).toContain(token);
    for (const id of ["issue.add", "issue.occurrence", "issue.batch"]) {
      const cmd = definition(id);
      for (const seat of ["pm", "mgr", "orche"]) expect(cmd.description).toContain(seat);
      expect(cmd.cli.options.find((o) => o.key === "actor")?.help).toContain("orche");
      for (const req of cmd.requirements.filter((r) => r.name === "actor")) {
        for (const seat of ["pm", "mgr", "orche"]) expect(req.constraint).toContain(seat);
      }
    }
    for (const id of ["issue.show", "issue.list", "issue.export"]) expect(definition(id).description).not.toContain("Actor vocabulary");
    expect(definition("issue.show").description).not.toContain("mstar issue show");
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
    const repoKey = `github.com/acme/retired-move-${roots.length}`;
    const location = collaborationLocationOfRepoKey(repoKey, "local");
    mkdirSync(path.join(location.dbPath, ".."), { recursive: true, mode: 0o700 });
    await initializeCollaborationStore(location);
    await writeCollaborationStage(location, ({ db: lane }) => lane.prepare("update collaboration_meta set authority_state = 'active' where id = 1").run());
    const stageRecorded = async (tag: string) => {
      const seed = await seedIssue(context, keysFor(tag), { operationId: `seed-${tag}` });
      const operationId = `move-retired-${tag}`;
      const reason = `recorded before the clean cut ${tag}`;
      await moveAcrossAuthorities({ harnessDir: context.controlRoot! }, { operationId, actor: "project-manager", sourceIssueId: seed.issueId, destinationAuthority: repoKey, reason }, "staged");
      return { seed, operationId, reason };
    };
    const finished = await stageRecorded("finish");
    expect(await command.execute({ id: finished.seed.issueId, expect: finished.seed.revision, expectStore: finished.seed.storeRevision, actor: "pm", operationId: finished.operationId, toAuthority: repoKey, payload: { reason: finished.reason } }, context)).toMatchObject({ status: "ok", data: { phase: "published", resumedFrom: "staged" } });
    const discarded = await stageRecorded("discard");
    expect(await command.execute({ id: discarded.seed.issueId, expect: discarded.seed.revision, actor: "pm", operationId: discarded.operationId, toAuthority: repoKey, discard: true, payload: { reason: discarded.reason } }, context)).toMatchObject({ status: "ok", data: { phase: "discarded", resumedFrom: "staged" } });
    const fresh = await seedIssue(context, keysFor("fresh"), { operationId: "seed-fresh" });
    const refused = await command.execute({ id: fresh.issueId, expect: fresh.revision, expectStore: fresh.storeRevision, actor: "project-manager", operationId: "move-retired-fresh", toAuthority: repoKey, payload: { reason: "fresh retired actor write" } }, context);
    expect(refused).toMatchObject({ status: "refused", code: "issue.scope-refused" });
    if (refused.status === "refused") {
      expect(refused.message).toContain("--actor pm");
      expect(refused.details?.recovery).toEqual(expect.stringContaining("recorded actor stays unchanged"));
    }
  }, 120_000);

  test("issue.list refusal on an uninitialized store carries navigation", async () => {
    const root = mkdtempSync(path.join(nodeOs.tmpdir(), "nav-issue-"));
    roots.push(root);
    const result = await executeCommand("issue.list", { harness: root }, {
      cwd: root, controlRoot: null, versions: { engine: null, cli: null, plugin: null, host: null, platform: null }, signal: new AbortController().signal, effects: UNUSED_EFFECTS,
    });
    expect(["ok", "refused"]).toContain(result.status);
    assertClassifiedEnvelope(result);
  });

  test("issueRecoveryFor handles collaboration.upgrade-required, collaboration.not-initialized, and batch store.revision-conflict explicitly", () => {
    expect(issueRecoveryFor("issue.list", "collaboration.upgrade-required", "schema behind", "<id>")).toContain("mstar store upgrade --operator <name>");
    const notInit = issueRecoveryFor("issue.list", "collaboration.not-initialized", "no store", "<id>");
    expect(notInit).toContain("mstar store init");
    expect(notInit).toContain("remote bind");
    const batchConflict = issueRecoveryFor("issue.batch", "store.revision-conflict", "stale store", "<id>");
    expect(batchConflict).toContain("expectStore");
    expect(batchConflict).toContain("mstar issue list");
  });
});
