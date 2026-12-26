import { afterAll, describe, expect, test } from "bun:test";
import { readDeclaredNodeFloor } from "../kernel/core.js";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { adoptTerminalWorkflow, readExecutionState, type ExecutionContext } from "../domains/workflow/execution-store.js";
import type { ActivationAttestation } from "./store-activation.js";
import { initializeStore, openStore, type StoreContext, type StoreDb } from "../kernel/store-db.js";

const atOrAboveRuntime = (() => {
  const floor = readDeclaredNodeFloor() ?? "0.0.0";
  return `${Number.parseInt(floor.split(".")[0]!, 10) + 1}.0.0`;
})();
const roots: string[] = [];
afterAll(() => {
  for (const root of roots) rmSync(root, { recursive: true, force: true });
});

type StrandedFixture = { context: StoreContext; caller: ExecutionContext["caller"]; epoch: number };

async function withDb<T>(context: StoreContext, mode: "read" | "write", fn: (db: StoreDb) => T): Promise<T> {
  const handle = await openStore(context, mode);
  try {
    return fn(handle.db);
  } finally {
    handle.close();
  }
}

async function strandedTerminal(holderSessionId?: string): Promise<StrandedFixture> {
  const harnessDir = mkdtempSync(join(tmpdir(), "mstar-terminal-adoption-"));
  roots.push(harnessDir);
  const context = { harnessDir };
  (await initializeStore(context)).close();
  const authority = await readExecutionState(context);
  await withDb(context, "write", (db) => {
    db.prepare(
      "insert into execution_workflows(workflow_id, revision, creator_session_id, state_json, created_at, updated_at) values (?, 1, null, ?, ?, ?)",
    ).run(
      "wf-stranded",
      JSON.stringify({
        id: "wf-stranded", schema_version: 1, type: "plan", status: "stopped",
        started_at: "2026-10-01T00:00:00.000Z", ended_at: "2026-10-01T01:00:00.000Z",
        updated_at: "2026-10-01T01:00:00.000Z", stop_reason: "fixture terminal stop",
      }),
      "2026-10-01T00:00:00.000Z",
      "2026-10-01T01:00:00.000Z",
    );
    const storeRow = db.prepare("select store_id from store_meta where id = 1").get();
    const storeId = typeof storeRow === "object" && storeRow !== null && "store_id" in storeRow ? storeRow.store_id : undefined;
    if (typeof storeId !== "string") throw new Error("fixture: missing store id");
    const insertReceipt = db.prepare(
      "insert into execution_operations(epoch, operation_id, request_hash, store_id, workflow_id, plan_id, result_json, committed_at) " +
        "values (?, ?, ?, ?, ?, null, '{}', ?)",
    );
    insertReceipt.run(authority.epoch, "prior-addressed-receipt", "fixture-hash", storeId, "wf-stranded", "2026-10-01T00:30:00.000Z");
    insertReceipt.run(authority.epoch, "prior-sibling-receipt", "fixture-hash", storeId, "wf-sibling", "2026-10-01T00:30:00.000Z");
    if (holderSessionId !== undefined) {
      db.prepare(
        "insert into execution_sessions(workflow_id, role, session_id, epoch, revision, state, bound_at) values (?, 'coordinator', ?, ?, 1, 'active', ?)",
      ).run("wf-stranded", holderSessionId, authority.epoch, "2026-10-01T00:00:00.000Z");
    }
  });
  return { context, caller: { sessionId: "adopter-session", role: "coordinator", workflowId: "wf-stranded" }, epoch: authority.epoch };
}

async function refusalOf(run: () => Promise<unknown>): Promise<{ message: string; code?: unknown; details?: unknown }> {
  try {
    await run();
  } catch (error) {
    if (error instanceof Error) {
      return {
        message: error.message,
        ...("code" in error ? { code: error.code } : {}),
        ...("details" in error ? { details: error.details } : {}),
      };
    }
    return { message: String(error) };
  }
  throw new Error("expected the adoption to refuse");
}

const footprint = (context: StoreContext) =>
  withDb(context, "read", (db) => ({
    headers: db.prepare("select workflow_id, revision, state_json, updated_at from execution_workflows order by workflow_id").all(),
    sessions: db.prepare("select workflow_id, role, session_id, epoch, revision, state, bound_at from execution_sessions order by workflow_id, session_id").all(),
    meta: db.prepare("select revision, root_updated_at from execution_meta where id = 1").get(),
    store: db.prepare("select revision from store_meta where id = 1").get(),
    operations: (db.prepare("select count(*) as n from execution_operations").get() as { n: number }).n,
  }));

const setHeaderState = (context: StoreContext, state: Record<string, unknown>, updatedAt?: string) =>
  withDb(context, "write", (db) => {
    if (updatedAt === undefined) {
      db.prepare("update execution_workflows set state_json = ? where workflow_id = ?").run(JSON.stringify(state), "wf-stranded");
    } else {
      db.prepare("update execution_workflows set state_json = ?, updated_at = ? where workflow_id = ?").run(JSON.stringify(state), updatedAt, "wf-stranded");
    }
  });

const expectedAdoption = (status: "completed" | "failed" | "stopped", reason: string, operationId: string, actorSessionId = "adopter-session") => [{
  id: "wf-stranded", status, revision: 2, token: expect.any(String),
  lifecycle_adopted_at: expect.any(String), adopt_reason: reason,
  actor_session_id: actorSessionId, operation_id: operationId,
}];

function attestation(stoppedSessionIds: readonly string[]): ActivationAttestation {
  return {
    version: 1,
    attestedAt: "2026-10-08T00:00:00.000Z",
    operator: { actor: "recovery-operator", authorizationRef: "operator-authorization-fixture" },
    consumers: [{
      entryId: "mstar-cli", kind: "coordinator", entrypoint: "packages/cli/src/index.ts",
      runtime: "node", runtimeVersion: atOrAboveRuntime, version: "0.0.0-synthetic-b", current: true, disposition: "reloaded",
    }],
    stoppedSessions: stoppedSessionIds.map((sessionId) => ({ sessionId, host: "fixture-host", state: "stopped" as const })),
  };
}

const attestationVariant = (changes: Record<string, unknown>): ActivationAttestation =>
  ({ ...attestation(["active-holder"]), ...changes }) as ActivationAttestation;

const adopt = (stranded: StrandedFixture, input: { attestation?: ActivationAttestation; expectedRevision?: number; reason?: string; operationId?: string } = {}) =>
  adoptTerminalWorkflow(
    { harnessDir: stranded.context.harnessDir, caller: stranded.caller },
    {
      workflowId: stranded.caller.workflowId,
      ...(input.expectedRevision === undefined ? {} : { expectedRevision: input.expectedRevision }),
      reason: input.reason ?? "settle the stranded holder",
      operationId: input.operationId ?? "adopt-settle-1",
      ...(input.attestation === undefined ? {} : { attestation: input.attestation }),
    },
  );

describe("terminal workflow adoption", () => {
  test("records adoption, prunes prior receipts, and replays the retained terminal receipt", async () => {
    const stranded = await strandedTerminal();
    const request = { expectedRevision: 1, reason: "close the imported terminal record", operationId: "adopt-op-1" };
    expect(await withDb(stranded.context, "read", (db) =>
      db.prepare("select workflow_id, operation_id from execution_operations order by operation_id").all(),
    )).toEqual([
      { workflow_id: "wf-stranded", operation_id: "prior-addressed-receipt" },
      { workflow_id: "wf-sibling", operation_id: "prior-sibling-receipt" },
    ]);

    const applied = await adopt(stranded, request);
    expect(applied.replayed).toBe(false);
    expect(applied.data.terminalUnregistered).toBeUndefined();
    expect(applied.data.terminalAdoptions).toEqual(expectedAdoption("stopped", request.reason, request.operationId, stranded.caller.sessionId));
    await withDb(stranded.context, "read", (db) => {
      expect((db.prepare("select count(*) as n from execution_registry where workflow_id = ?").get("wf-stranded") as { n: number }).n).toBe(0);
      expect(db.prepare("select revision, json_extract(state_json, '$.status') as status, json_extract(state_json, '$.stop_reason') as stop_reason from execution_workflows where workflow_id = ?").get("wf-stranded")).toEqual({
        revision: 2, status: "stopped", stop_reason: "fixture terminal stop",
      });
      expect(db.prepare("select workflow_id, operation_id from execution_operations order by operation_id").all()).toEqual([
        { workflow_id: "wf-stranded", operation_id: request.operationId },
        { workflow_id: "wf-sibling", operation_id: "prior-sibling-receipt" },
      ]);
    });

    const retry = await adopt(stranded, request);
    expect(retry.replayed).toBe(true);
    expect(retry.data).toEqual(applied.data);
    const changed = await refusalOf(() => adopt(stranded, { reason: request.reason, operationId: "adopt-op-different" }));
    expect(changed.code).toBe("execution.adoption-refused");
    expect(changed.message).toContain("already has a terminal-adoption record");
    expect((await readExecutionState(stranded.context)).data.terminalAdoptions).toEqual(applied.data.terminalAdoptions);
  });

  test.each(["stopped", "completed"] as const)("leaves already-terminal %s header status and ended_at untouched", async (terminal) => {
    const stranded = await strandedTerminal();
    await setHeaderState(stranded.context, {
      id: "wf-stranded", schema_version: 1, type: "plan", status: terminal,
      started_at: "2026-10-01T00:00:00.000Z", ended_at: "2026-10-01T01:00:00.000Z",
      updated_at: "2026-10-01T01:00:00.000Z", stop_reason: "fixture terminal stop",
    });
    const recorded = () => withDb(stranded.context, "read", (db) =>
      db.prepare("select json_extract(state_json, '$.status') as status, json_extract(state_json, '$.ended_at') as ended_at, json_extract(state_json, '$.updated_at') as updated_at from execution_workflows where workflow_id = ?").get("wf-stranded"),
    );
    const before = await recorded();
    expect(before).toEqual({ status: terminal, ended_at: "2026-10-01T01:00:00.000Z", updated_at: "2026-10-01T01:00:00.000Z" });
    const reason = `adopt the ${terminal} record`;
    const opId = `adopt-terminal-${terminal}`;
    const applied = await adopt(stranded, { expectedRevision: 1, reason, operationId: opId });
    expect(applied.replayed).toBe(false);
    expect(applied.data.terminalAdoptions).toEqual(expectedAdoption(terminal, reason, opId, stranded.caller.sessionId));
    expect(await recorded()).toEqual(before);
  });

  test.each([
    ["stale updated_at only", { updated_at: "2026-10-01T01:00:00.000Z" }],
    ["stale updated_at and ended_at", { updated_at: "2026-10-01T01:00:00.000Z", ended_at: "2026-10-01T00:30:00.000Z" }],
  ] as const)("never-closed adopted header stamps adoption instant (%s)", async (_label, stale) => {
    const stranded = await strandedTerminal();
    await setHeaderState(stranded.context, { id: "wf-stranded", schema_version: 1, type: "plan", status: "running", started_at: "2026-10-01T00:00:00.000Z", ...stale }, stale.updated_at);
    const before = new Date().toISOString();
    await adopt(stranded, { expectedRevision: 1, reason: "adopt a never-closed header", operationId: "adopt-fresh-timestamps" });
    const after = new Date().toISOString();
    const row = await withDb(stranded.context, "read", (db) =>
      db.prepare("select json_extract(state_json, '$.status') as status, json_extract(state_json, '$.ended_at') as ended_at, json_extract(state_json, '$.updated_at') as updated_at from execution_workflows where workflow_id = ?").get("wf-stranded") as { status: string; ended_at: string; updated_at: string },
    );
    expect(row.status).toBe("stopped");
    expect(row.ended_at).toBe(row.updated_at);
    expect(row.ended_at >= before && row.ended_at <= after).toBe(true);
  });

  test("refuses stale CAS and registered rows, while settling an ACTIVE holder or running orphan", async () => {
    const stale = await strandedTerminal();
    const staleBefore = await footprint(stale.context);
    await expect(adopt(stale, { expectedRevision: 2, reason: "stale", operationId: "adopt-stale" })).rejects.toMatchObject({ code: "execution.header-revision-conflict" });
    await expect(footprint(stale.context)).resolves.toEqual(staleBefore);

    const registered = await strandedTerminal();
    await withDb(registered.context, "write", (db) => {
      db.prepare("insert into execution_registry(workflow_id, entry_json) values (?, ?)")
        .run("wf-stranded", JSON.stringify({ id: "wf-stranded", type: "plan", started_at: "2026-10-01T00:00:00.000Z", dir: "workflows/wf-stranded" }));
    });
    const registeredBefore = await footprint(registered.context);
    await expect(adopt(registered, { expectedRevision: 1, reason: "registered", operationId: "adopt-registered" })).rejects.toMatchObject({ code: "execution.adoption-refused" });
    await expect(footprint(registered.context)).resolves.toEqual(registeredBefore);

    const active = await strandedTerminal("active-holder");
    const activeAdopted = await adopt(active, { expectedRevision: 1, reason: "active", operationId: "adopt-active" });
    expect(activeAdopted.recovery).toMatchObject({
      outcome: "applied",
      applied: ["execution_sessions(wf-stranded, coordinator, active-holder) revoked"],
      resolvedFrom: [
        { path: "attestation.operator", source: `${active.caller.sessionId} (adopt-active)` },
        { path: "attestation.attestedAt", source: expect.any(String) },
        { path: "attestation.stoppedSessions", source: "active-holder" },
      ],
    });
    expect(await withDb(active.context, "read", (db) =>
      db.prepare("select state from execution_sessions where workflow_id = ? and session_id = ?").get("wf-stranded", "active-holder"),
    )).toEqual({ state: "revoked" });

    const nonterminal = await strandedTerminal();
    await setHeaderState(nonterminal.context, {
      id: "wf-stranded", schema_version: 1, type: "plan", status: "running",
      started_at: "2026-10-01T00:00:00.000Z", updated_at: "2026-10-01T01:00:00.000Z",
    });
    const adopted = await adopt(nonterminal, { expectedRevision: 1, reason: "running", operationId: "adopt-running" });
    expect(adopted.data.terminalAdoptions).toEqual(expectedAdoption("stopped", "running", "adopt-running", nonterminal.caller.sessionId));
    expect(await withDb(nonterminal.context, "read", (db) =>
      db.prepare("select revision, json_extract(state_json, '$.status') as status, json_extract(state_json, '$.ended_at') as ended_at from execution_workflows where workflow_id = ?").get("wf-stranded"),
    )).toMatchObject({ revision: 2, status: "stopped", ended_at: expect.any(String) });
  });
});

describe("terminal adoption session settlement", () => {
  test("settles the exact attested ACTIVE holder atomically, records provenance, and replays slim receipt", async () => {
    const stranded = await strandedTerminal("active-holder");
    const proof = attestation(["active-holder"]);
    const applied = await adopt(stranded, { attestation: proof });
    expect(applied.replayed).toBe(false);
    expect(applied.recovery).toMatchObject({
      outcome: "applied",
      target: { workflowId: "wf-stranded" },
      applied: ["execution_sessions(wf-stranded, coordinator, active-holder) revoked"],
      resolvedFrom: [
        { path: "attestation.operator", source: "recovery-operator (operator-authorization-fixture)" },
        { path: "attestation.attestedAt", source: "2026-10-08T00:00:00.000Z" },
        { path: "attestation.stoppedSessions", source: "active-holder" },
      ],
      commitState: "committed",
    });
    expect(applied.data.terminalAdoptions).toEqual(expectedAdoption("stopped", "settle the stranded holder", "adopt-settle-1", stranded.caller.sessionId));
    await withDb(stranded.context, "read", (db) => {
      expect(db.prepare("select state, revision from execution_sessions where workflow_id = ? and session_id = ?").get("wf-stranded", "active-holder"))
        .toEqual({ state: "revoked", revision: 2 });
      expect((db.prepare("select count(*) as n from execution_registry where workflow_id = ?").get("wf-stranded") as { n: number }).n).toBe(0);
      expect((db.prepare("select count(*) as n from execution_operations where operation_id = ?").get("adopt-settle-1") as { n: number }).n).toBe(1);
      const selected = db.prepare("select result_json from execution_operations where operation_id = ?").get("adopt-settle-1") as { result_json: string };
      const envelope = JSON.parse(selected.result_json) as Record<string, unknown>;
      expect(Object.keys(envelope).sort()).toEqual(["epoch", "operationRecovery", "slim", "storeId", "token"]);
      expect(envelope).toEqual({ slim: true, token: applied.token, storeId: applied.storeId, epoch: applied.epoch, operationRecovery: applied.recovery });
    });

    const retry = await adopt(stranded, { attestation: proof });
    expect(retry.replayed).toBe(true);
    expect(retry.data).toEqual(applied.data);
    expect(retry.recovery).toEqual(applied.recovery);
    expect((await readExecutionState(stranded.context)).data.terminalAdoptions).toHaveLength(1);
  });

  test("settles stopped header without stop reason and terminalizes paused unregistered header", async () => {
    const noReason = await strandedTerminal("active-holder");
    await setHeaderState(noReason.context, {
      id: "wf-stranded", schema_version: 1, type: "plan", status: "stopped",
      started_at: "2026-10-01T00:00:00.000Z", ended_at: "2026-10-01T01:00:00.000Z", updated_at: "2026-10-01T01:00:00.000Z",
    });
    expect(await withDb(noReason.context, "read", (db) =>
      db.prepare("select json_extract(state_json, '$.stop_reason') as stop_reason, json_extract(state_json, '$.reason') as reason from execution_workflows where workflow_id = ?").get("wf-stranded"),
    )).toEqual({ stop_reason: null, reason: null });
    const noReasonApplied = await adopt(noReason, { attestation: attestation(["active-holder"]) });
    expect(noReasonApplied.replayed).toBe(false);
    expect(noReasonApplied.data.terminalAdoptions).toEqual(expectedAdoption("stopped", "settle the stranded holder", "adopt-settle-1", noReason.caller.sessionId));
    expect(await withDb(noReason.context, "read", (db) =>
      db.prepare("select state, revision from execution_sessions where workflow_id = ? and session_id = ?").get("wf-stranded", "active-holder"),
    )).toEqual({ state: "revoked", revision: 2 });

    const paused = await strandedTerminal("active-holder");
    await setHeaderState(paused.context, {
      id: "wf-stranded", schema_version: 1, type: "plan", status: "paused",
      started_at: "2026-10-01T00:00:00.000Z", updated_at: "2026-10-01T01:00:00.000Z",
    });
    const pausedApplied = await adopt(paused, { attestation: attestation(["active-holder"]) });
    expect(pausedApplied.replayed).toBe(false);
    expect(pausedApplied.recovery).toMatchObject({ outcome: "applied", applied: ["execution_sessions(wf-stranded, coordinator, active-holder) revoked"] });
    expect(pausedApplied.data.terminalAdoptions).toEqual(expectedAdoption("stopped", "settle the stranded holder", "adopt-settle-1", paused.caller.sessionId));
    await withDb(paused.context, "read", (db) => {
      expect(db.prepare("select state, revision from execution_sessions where workflow_id = ? and session_id = ?").get("wf-stranded", "active-holder"))
        .toEqual({ state: "revoked", revision: 2 });
      expect(db.prepare("select json_extract(state_json, '$.status') as status from execution_workflows where workflow_id = ?").get("wf-stranded"))
        .toEqual({ status: "stopped" });
      expect(db.prepare(
        "select workflow_id, json_extract(state_json, '$.status') as status from execution_workflows " +
          "where json_extract(state_json, '$.lifecycle_adopted_at') is not null and json_extract(state_json, '$.status') not in ('completed','stopped','failed')",
      ).all()).toEqual([]);
    });
  });

  test("generates proof when omitted; refuses stale CAS, incomplete proof, malformed/credentialed doc, and self-settlement without mutation", async () => {
    const unproven = await strandedTerminal("active-holder");
    const generated = await adopt(unproven, {});
    expect(generated.replayed).toBe(false);
    expect(generated.recovery).toMatchObject({
      outcome: "applied",
      applied: ["execution_sessions(wf-stranded, coordinator, active-holder) revoked"],
      resolvedFrom: [
        { path: "attestation.operator", source: `${unproven.caller.sessionId} (adopt-settle-1)` },
        { path: "attestation.attestedAt", source: expect.any(String) },
        { path: "attestation.stoppedSessions", source: "active-holder" },
      ],
    });
    expect(await withDb(unproven.context, "read", (db) =>
      db.prepare("select state from execution_sessions where workflow_id = ? and session_id = ?").get("wf-stranded", "active-holder"),
    )).toEqual({ state: "revoked" });

    const refusedHolder = await strandedTerminal("active-holder");
    const beforeHolder = await footprint(refusedHolder.context);
    expect(await refusalOf(() => adopt(refusedHolder, { expectedRevision: 2, attestation: attestation(["active-holder"]) })))
      .toMatchObject({ code: "execution.header-revision-conflict" });
    expect(await refusalOf(() => adopt(refusedHolder, { attestation: attestation(["foreign-session"]) }))).toMatchObject({
      code: "execution.adoption-refused",
      details: { active_holder_sessions: ["active-holder"], unattested_sessions: ["active-holder"], adoption_refusal: "active-session-proof-incomplete" },
    });
    expect(await refusalOf(() => adopt(refusedHolder, { attestation: attestationVariant({ version: 2 }) })))
      .toMatchObject({ code: "store.attestation-invalid" });
    const credential = await refusalOf(() => adopt(refusedHolder, { attestation: attestationVariant({ token: ["fixture", "credential-value"].join("-") }) }));
    expect(credential).toMatchObject({ code: "store.attestation-invalid" });
    expect(JSON.stringify(credential)).not.toContain("fixture-credential-value");
    await expect(footprint(refusedHolder.context)).resolves.toEqual(beforeHolder);

    const selfHolder = await strandedTerminal("adopter-session");
    const beforeSelf = await footprint(selfHolder.context);
    const selfRefused = await refusalOf(() => adopt(selfHolder, { attestation: attestation(["adopter-session"]) }));
    expect(selfRefused).toMatchObject({
      code: "execution.adoption-refused",
      details: { caller_session_id: "adopter-session", adoption_refusal: "self-settlement" },
    });
    expect(selfRefused.message).toContain("Omit --attestation");
    expect(selfRefused.message).toContain("relinquishes the caller's own ACTIVE row");
    expect(selfRefused.message).toContain("stoppedSessions");
    expect(selfRefused.message).not.toContain("distinct operator identity");
    await expect(footprint(selfHolder.context)).resolves.toEqual(beforeSelf);
  });

  test("relinquishes caller's own ACTIVE row and keeps ordinary/unneeded no-ACTIVE adoptions honest", async () => {
    const selfStranded = await strandedTerminal("adopter-session");
    const selfApplied = await adopt(selfStranded, {});
    expect(selfApplied.replayed).toBe(false);
    expect(selfApplied.recovery).toMatchObject({
      outcome: "applied",
      target: { workflowId: "wf-stranded" },
      applied: ["execution_sessions(wf-stranded, coordinator, adopter-session) revoked"],
      resolvedFrom: [
        { path: "attestation.operator", source: "adopter-session (adopt-settle-1)" },
        { path: "attestation.attestedAt", source: expect.any(String) },
        { path: "attestation.stoppedSessions", source: "none" },
      ],
    });
    expect(selfApplied.data.terminalAdoptions).toEqual(expectedAdoption("stopped", "settle the stranded holder", "adopt-settle-1", selfStranded.caller.sessionId));
    await withDb(selfStranded.context, "read", (db) => {
      expect(db.prepare("select state, revision from execution_sessions where workflow_id = ? and session_id = ?").get("wf-stranded", "adopter-session"))
        .toEqual({ state: "revoked", revision: 2 });
      expect(db.prepare("select count(*) as n from execution_sessions where workflow_id = ? and role = 'coordinator' and state = 'active'").get("wf-stranded"))
        .toEqual({ n: 0 });
    });

    const ordinary = await strandedTerminal();
    const applied = await adopt(ordinary, {});
    expect(applied.replayed).toBe(false);
    expect(applied.recovery).toMatchObject({ outcome: "already-satisfied", applied: [], warnings: [] });
    expect(applied.recovery?.resolvedFrom).toContainEqual({ path: "attestation.stoppedSessions", source: "none" });
    expect((await readExecutionState(ordinary.context)).data.terminalAdoptions ?? []).toHaveLength(1);

    const unneeded = await strandedTerminal();
    const supplied = await adopt(unneeded, { attestation: attestation([]) });
    const retry = await adopt(unneeded, { attestation: attestation([]) });
    expect(retry.replayed).toBe(true);
    expect(retry.data).toEqual(supplied.data);
    expect(supplied.replayed).toBe(false);
    expect(supplied.recovery).toMatchObject({ outcome: "already-satisfied", applied: [], warnings: [{ code: "execution.adoption.nothing-to-settle" }] });
  });

  test("settles only the addressed workflow's rows and never a foreign workflow's ACTIVE holder", async () => {
    const stranded = await strandedTerminal("active-holder");
    await withDb(stranded.context, "write", (db) => {
      db.prepare("insert into execution_workflows(workflow_id, revision, creator_session_id, state_json, created_at, updated_at) values (?, 1, null, ?, ?, ?)")
        .run("wf-foreign", JSON.stringify({
          id: "wf-foreign", schema_version: 1, type: "plan", status: "stopped",
          started_at: "2026-10-01T00:00:00.000Z", ended_at: "2026-10-01T01:00:00.000Z",
          updated_at: "2026-10-01T01:00:00.000Z", stop_reason: "fixture foreign stop",
        }), "2026-10-01T00:00:00.000Z", "2026-10-01T01:00:00.000Z");
      db.prepare("insert into execution_sessions(workflow_id, role, session_id, epoch, revision, state, bound_at) values (?, 'coordinator', ?, ?, 1, 'active', ?)")
        .run("wf-foreign", "foreign-holder", stranded.epoch, "2026-10-01T00:00:00.000Z");
    });
    const before = await footprint(stranded.context);
    expect(await refusalOf(() => adopt(stranded, { attestation: attestation(["foreign-holder"]) }))).toMatchObject({
      code: "execution.adoption-refused",
      details: { adoption_refusal: "active-session-proof-incomplete", unattested_sessions: ["active-holder"] },
    });
    await expect(footprint(stranded.context)).resolves.toEqual(before);

    expect((await adopt(stranded, { attestation: attestation(["active-holder"]) })).replayed).toBe(false);
    await withDb(stranded.context, "read", (db) => {
      expect(db.prepare("select state from execution_sessions where workflow_id = ? and session_id = ?").get("wf-stranded", "active-holder"))
        .toEqual({ state: "revoked" });
      expect(db.prepare("select state, revision from execution_sessions where workflow_id = ? and session_id = ?").get("wf-foreign", "foreign-holder"))
        .toEqual({ state: "active", revision: 1 });
      expect(db.prepare("select revision from execution_workflows where workflow_id = ?").get("wf-foreign"))
        .toEqual({ revision: 1 });
    });
  });
});
