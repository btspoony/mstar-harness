import { randomUUID } from "node:crypto";
import { afterEach, describe, expect, test } from "bun:test";
import { mkdirSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { zod } from "@oh-my-pi/pi-coding-agent";
import type { ExtensionAPI, ExtensionContext, SessionEntry } from "@oh-my-pi/pi-coding-agent";
import { initializeStore } from "@mstar-harness/engine/kernel";
import {
  bindExecutionSession,
  createExecutionWorkflow,
  discardExecutionWorkflow,
  readExecutionAuthority,
  readExecutionCleanupState,
  readExecutionState,
} from "@mstar-harness/engine/workflow";
import {
  ensureCollaborationAuthority,
  mutateExecutionWorkflow,
} from "@mstar-harness/engine/application";
import type {
  ExecutionCaller,
  ExecutionContext,
  WorkflowSnapshot,
} from "@mstar-harness/engine/kernel";
import { afterEachCleanup, makeFixture, WORKFLOW_ID, PLAN_ID } from "../../engine/test/support/coordination-fixtures.js";
import { PHASE2_CUSTOM_TYPE, PHASE2_PHASE, default as phase2Orchestration, derivePhase2State } from "../src/extensions/phase2-orchestration";

afterEach(() => afterEachCleanup());

async function activeFixture(options: { closeable?: boolean } = {}) {
  const fixture = makeFixture();
  rmSync(join(fixture.harness, "status.json"), { force: true });
  rmSync(join(fixture.harness, "workflows"), { recursive: true, force: true });
  const store = { harnessDir: fixture.harness };
  (await initializeStore(store)).close();
  await ensureCollaborationAuthority(store);
  const caller: ExecutionCaller = { sessionId: "active-coordinator", role: "coordinator", workflowId: WORKFLOW_ID };
  const domain: ExecutionContext = { harnessDir: fixture.harness, caller };
  const snapshot: WorkflowSnapshot = {
    schema_version: 1,
    id: WORKFLOW_ID,
    type: "plan",
    status: "running",
    phase: PHASE2_PHASE,
    started_at: "2026-01-01T00:00:00.000Z",
    updated_at: "2026-01-01T00:00:00.000Z",
    plans: [{ id: PLAN_ID, title: PLAN_ID, file: `plans/${PLAN_ID}.md`, status: options.closeable === true ? "Done" : "Todo" }],
    ...(options.closeable === true ? { delivery_kind: "verification/report-only" as const, completion_policy: "report-only" } : {}),
  };
  const created = await createExecutionWorkflow(domain, { entry: { id: WORKFLOW_ID, type: "plan", started_at: snapshot.started_at, dir: `workflows/${WORKFLOW_ID}` }, snapshot, expected: (await readExecutionState(store)).token, operationId: "create-phase2-workflow" });
  const bound = await bindExecutionSession(domain, { workflowId: WORKFLOW_ID, expected: created.data.workflows[0]!.workflowToken, operationId: "bind-phase2-coordinator" });
  mkdirSync(join(fixture.harness, "workflows", WORKFLOW_ID), { recursive: true });
  writeFileSync(join(fixture.harness, "status.json"), JSON.stringify({ version: 2, updated_at: "2026-01-01", workflows: [] }));
  writeFileSync(join(fixture.harness, "workflows", WORKFLOW_ID, "snapshot.json"), JSON.stringify({ schema_version: 1, id: WORKFLOW_ID, status: "completed" }));
  return { fixture, domain, session: bound.data };
}

type ToolResult = { content: Array<{ text: string }>; details: Record<string, unknown> & { mstarPhase2?: { code?: string; applied?: boolean } }; isError?: boolean };
type ToolDefinition = { name: string; description: string; parameters: { parse(value: unknown): unknown }; execute(id: string, params: unknown, signal: unknown, update: unknown, ctx: ExtensionContext): Promise<ToolResult> };

function phase2Host(cwd: string, sessionId = "active-coordinator") {
  const entries: SessionEntry[] = [];
  const tools: ToolDefinition[] = [];
  const messages: unknown[] = [];
  const handlers = new Map<string, (event: unknown, ctx: ExtensionContext) => unknown>();
  let snapshot: unknown = { running: [], recent: [], delivery: { queued: 0, delivering: false, pendingJobIds: [] } };
  const api = {
    zod,
    registerTool: (tool: ToolDefinition) => tools.push(tool),
    on: (name: string, handler: (event: unknown, ctx: ExtensionContext) => unknown) => handlers.set(name, handler),
    appendEntry: (customType: string, data: unknown) => entries.push({ type: "custom", customType, data } as unknown as SessionEntry),
    sendMessage: (message: unknown) => messages.push(message),
  } as unknown as ExtensionAPI;
  phase2Orchestration(api);
  const tool = tools.find(({ name }) => name === "mstar_phase2");
  if (tool === undefined) throw new Error("phase2 extension did not register its consumer tool");
  const ctx = {
    cwd,
    sessionManager: { getSessionId: () => sessionId, getEntries: () => entries },
    getAsyncJobSnapshot: () => snapshot,
    hasPendingMessages: () => false,
  } as unknown as ExtensionContext;
  return {
    description: tool.description,
    entries,
    messages,
    setSnapshot: (value: unknown) => { snapshot = value; },
    emit: async (event: string, payload: unknown = {}) => handlers.get(event)?.(payload, ctx),
    call: async (params: Record<string, unknown>) => tool.execute("test-call", tool.parameters.parse(params), undefined, undefined, ctx),
  };
}

function jobSnapshot(running: readonly Readonly<{ id: string; type: string; status: string }>[], recent: readonly Readonly<{ id: string; status: string }>[], pendingJobIds: readonly string[] = []) {
  return { running, recent, delivery: { queued: pendingJobIds.length, delivering: false, pendingJobIds } };
}

describe("phase2 extension ACTIVE authority", () => {
  test("bind and checkpoint use the extension entry against the ACTIVE coordinator binding", async () => {
    const { fixture, session } = await activeFixture();
    const host = phase2Host(fixture.root);
    expect(host.description).toContain("ACTIVE DB coordinator binding");
    expect(host.description).not.toMatch(/pre-activation|envelope/i);

    const bound = await host.call({ operation: "bind", workflowId: WORKFLOW_ID });
    if (bound.isError === true) throw new Error(JSON.stringify(bound));
    expect(bound.details.mstarPhase2).toMatchObject({ code: "bound", applied: true, workflowId: WORKFLOW_ID, storeId: session.storeId, epoch: session.epoch });
    const state = derivePhase2State(host.entries, "active-coordinator");
    expect(state.binding?.executionBinding.session).toEqual(session);

    const checkpoint = await host.call({ operation: "checkpoint", reason: "before-wait", decision: "wait", note: "re-evaluated the scheduling checkpoint" });
    expect(checkpoint.isError).not.toBe(true);
    expect(checkpoint.details.mstarPhase2?.code).toBe("recorded");
    expect(host.entries.filter((entry) => entry.type === "custom" && entry.customType === PHASE2_CUSTOM_TYPE)).toHaveLength(2);
  });

  test("ACTIVE checkpoint refuses without this session's observation binding", async () => {
    const { fixture } = await activeFixture();
    const host = phase2Host(fixture.root);
    const result = await host.call({ operation: "checkpoint", reason: "before-wait", decision: "wait", note: "unbound coordinator" });
    expect(result.isError).toBe(true);
    expect(result.details.mstarPhase2?.code).toBe("phase2.not-bound");
    expect(host.entries).toEqual([]);
  });

  test("re-binding the same observation is an applied:false receipt and writes no second record", async () => {
    const { fixture } = await activeFixture();
    const host = phase2Host(fixture.root);
    await host.call({ operation: "bind", workflowId: WORKFLOW_ID });
    const again = await host.call({ operation: "bind", workflowId: WORKFLOW_ID });
    expect(again.isError).not.toBe(true);
    expect(again.details.mstarPhase2).toMatchObject({ code: "already-bound", applied: false, workflowId: WORKFLOW_ID });
    expect(host.entries.filter((entry) => entry.type === "custom" && entry.customType === PHASE2_CUSTOM_TYPE)).toHaveLength(1);
  });

  test("foreign coordinators cannot bind the ACTIVE observation", async () => {
    const { fixture } = await activeFixture();
    const host = phase2Host(fixture.root, "foreign-coordinator");
    const result = await host.call({ operation: "bind", workflowId: WORKFLOW_ID });
    expect(result.isError).toBe(true);
    expect(result.details.mstarPhase2?.code).toBe("phase2.coordinator-mismatch");
    expect(host.entries).toEqual([]);
  });

  test("ACTIVE coordinator receives bounded reminders once per changed running observation", async () => {
    const { fixture } = await activeFixture();
    const host = phase2Host(fixture.root);
    await host.call({ operation: "bind", workflowId: WORKFLOW_ID });
    host.setSnapshot(jobSnapshot([{ id: "job-1", type: "task", status: "running" }], []));
    await host.emit("agent_end");
    await host.emit("agent_end");
    expect(host.messages).toHaveLength(1);
    host.setSnapshot(jobSnapshot([{ id: "job-2", type: "task", status: "running" }], []));
    await host.emit("agent_end");
    expect(host.messages).toHaveLength(2);
    expect(host.entries.filter((entry) => entry.type === "custom" && entry.customType === PHASE2_CUSTOM_TYPE)).toHaveLength(3);
  });

  test("native completion delivery suppresses a duplicate ACTIVE reminder", async () => {
    const { fixture } = await activeFixture();
    const host = phase2Host(fixture.root);
    await host.call({ operation: "bind", workflowId: WORKFLOW_ID });
    host.setSnapshot(jobSnapshot([{ id: "job-1", type: "task", status: "running" }], []));
    await host.emit("agent_end");
    host.setSnapshot(jobSnapshot([], [{ id: "job-1", status: "completed" }], ["job-1"]));
    await host.emit("agent_end");
    expect(host.messages).toHaveLength(1);
  });

  test("a retained terminal lifecycle is silent on agent_end and its checkpoint names the executable action", async () => {
    const { fixture, domain } = await activeFixture({ closeable: true });
    const host = phase2Host(fixture.root);
    await host.call({ operation: "bind", workflowId: WORKFLOW_ID });

    await mutateExecutionWorkflow(domain, {
      workflowId: WORKFLOW_ID,
      operationId: randomUUID(),
      operation: { kind: "lifecycle", status: "completed", reason: "closed through workflow close" },
    });
    await expect(readExecutionAuthority({ harnessDir: fixture.harness }, { workflowId: WORKFLOW_ID })).rejects.toThrow();

    host.setSnapshot(jobSnapshot([{ id: "job-1", type: "task", status: "running" }], []));
    await host.emit("agent_end");
    expect(host.messages).toEqual([]);

    const checkpoint = await host.call({ operation: "checkpoint", reason: "result-settled", decision: "wait", note: "closed workflow" });
    expect(checkpoint.isError).toBe(true);
    expect(checkpoint.details.mstarPhase2?.code).toBe("phase2.workflow-retired");
    expect(checkpoint.content[0]!.text).toContain("ended");
    expect(checkpoint.content[0]!.text).not.toContain('re-run {operation:"bind"');
    // The bind and the durable retirement latch it: no checkpoint was recorded.
    const recorded = host.entries.filter((entry) => entry.type === "custom" && entry.customType === PHASE2_CUSTOM_TYPE);
    expect(recorded).toHaveLength(2);
    expect(recorded[1]!.data).toMatchObject({ kind: "retire", workflowId: WORKFLOW_ID, status: "completed" });
  });

  test("a cleanup-deleted lifecycle retires the adopted observation and still allows a later bind", async () => {
    const { fixture, domain } = await activeFixture({ closeable: true });
    const host = phase2Host(fixture.root);
    expect((await host.call({ operation: "bind", workflowId: WORKFLOW_ID })).isError).not.toBe(true);

    await mutateExecutionWorkflow(domain, {
      workflowId: WORKFLOW_ID,
      operationId: randomUUID(),
      operation: { kind: "lifecycle", status: "stopped", reason: "closed before cleanup" },
    });
    // The discard deletes the header, the coordinator session row and every
    // receipt except its own: the old binding's resume must fail while the
    // retained discard receipt still proves the lifecycle ended.
    await discardExecutionWorkflow(
      { harnessDir: fixture.harness, caller: { sessionId: "active-coordinator", role: "coordinator", workflowId: WORKFLOW_ID } },
      { workflowId: WORKFLOW_ID, reason: "cleanup", operationId: "cleanup-phase2-observation" },
    );
    await expect(readExecutionCleanupState({ harnessDir: fixture.harness }, WORKFLOW_ID)).rejects.toThrow();

    host.setSnapshot(jobSnapshot([{ id: "job-1", type: "task", status: "running" }], []));
    await host.emit("agent_end");
    expect(host.messages).toEqual([]);
    // The retained discard receipt proves the end, so the observation latches
    // its retirement instead of noting a missing session every turn.
    const recorded = host.entries.filter((entry) => entry.type === "custom" && entry.customType === PHASE2_CUSTOM_TYPE);
    expect(recorded).toHaveLength(2);
    expect(recorded[1]!.data).toMatchObject({ kind: "retire", workflowId: WORKFLOW_ID, status: "stopped" });
    await host.emit("agent_end");
    expect(host.messages).toEqual([]);

    const checkpoint = await host.call({ operation: "checkpoint", reason: "result-settled", decision: "wait", note: "cleaned workflow" });
    expect(checkpoint.isError).toBe(true);
    expect(checkpoint.details.mstarPhase2?.code).toBe("phase2.workflow-retired");
    expect(checkpoint.content[0]!.text).toContain("ended");

    // The retired binding is history for the old id only: the newest bind
    // supersedes it, so a different ACTIVE lifecycle is still adoptable.
    const nextId = "wf-phase2-successor";
    const store = { harnessDir: fixture.harness };
    const nextSnapshot: WorkflowSnapshot = {
      schema_version: 1,
      id: nextId,
      type: "plan",
      status: "running",
      phase: PHASE2_PHASE,
      started_at: "2026-01-01T00:00:00.000Z",
      updated_at: "2026-01-01T00:00:00.000Z",
      plans: [{ id: "plan-successor", title: "plan-successor", file: "plans/plan-successor.md", status: "Todo" }],
    };
    const nextDomain = {
      harnessDir: fixture.harness,
      caller: { sessionId: "active-coordinator", role: "coordinator" as const, workflowId: nextId },
    };
    const created = await createExecutionWorkflow(nextDomain, {
      entry: { id: nextId, type: "plan", started_at: nextSnapshot.started_at, dir: `workflows/${nextId}` },
      snapshot: nextSnapshot,
      expected: (await readExecutionState(store)).token,
      operationId: "create-phase2-successor",
    });
    await bindExecutionSession(nextDomain, {
      workflowId: nextId,
      expected: created.data.workflows[0]!.workflowToken,
      operationId: "bind-phase2-successor",
    });
    const rebound = await host.call({ operation: "bind", workflowId: nextId });
    expect(rebound.isError).not.toBe(true);
    expect(rebound.details.mstarPhase2).toMatchObject({ code: "bound", workflowId: nextId });
  });

  test("a stale discard receipt never retires a re-registered ACTIVE lifecycle", async () => {
    const { fixture, domain } = await activeFixture({ closeable: true });
    await mutateExecutionWorkflow(domain, {
      workflowId: WORKFLOW_ID,
      operationId: randomUUID(),
      operation: { kind: "lifecycle", status: "stopped", reason: "first lifecycle ended" },
    });
    await discardExecutionWorkflow(
      { harnessDir: fixture.harness, caller: { sessionId: "active-coordinator", role: "coordinator", workflowId: WORKFLOW_ID } },
      { workflowId: WORKFLOW_ID, reason: "first cleanup", operationId: "discard-first-lifecycle" },
    );

    // The same id is registered again: the header now decides, so the older
    // discard receipt must not report this ACTIVE lifecycle as ended.
    const store = { harnessDir: fixture.harness };
    const activeSnapshot: WorkflowSnapshot = {
      schema_version: 1,
      id: WORKFLOW_ID,
      type: "plan",
      status: "running",
      phase: PHASE2_PHASE,
      started_at: "2026-01-02T00:00:00.000Z",
      updated_at: "2026-01-02T00:00:00.000Z",
      plans: [{ id: PLAN_ID, title: PLAN_ID, file: `plans/${PLAN_ID}.md`, status: "Todo" }],
    };
    const created = await createExecutionWorkflow(domain, {
      entry: { id: WORKFLOW_ID, type: "plan", started_at: activeSnapshot.started_at, dir: `workflows/${WORKFLOW_ID}` },
      snapshot: activeSnapshot,
      expected: (await readExecutionState(store)).token,
      operationId: "recreate-phase2-workflow",
    });
    const bound = await bindExecutionSession(domain, {
      workflowId: WORKFLOW_ID,
      expected: created.data.workflows[0]!.workflowToken,
      operationId: "rebind-phase2-coordinator",
    });

    const host = phase2Host(fixture.root);
    host.entries.push({
      type: "custom",
      customType: PHASE2_CUSTOM_TYPE,
      data: {
        version: 2,
        kind: "bind",
        workflowId: WORKFLOW_ID,
        hostSessionId: "active-coordinator",
        executionBinding: { version: 1, harnessRoot: fixture.harness, session: { ...bound.data, epoch: bound.data.epoch + 1 } },
      },
    } as unknown as SessionEntry);

    const checkpoint = await host.call({ operation: "checkpoint", reason: "before-wait", decision: "wait", note: "stale active binding" });
    expect(checkpoint.details.mstarPhase2?.code).not.toBe("phase2.workflow-retired");
    expect(["execution.session-unavailable", "store.stale-epoch"]).toContain(checkpoint.details.mstarPhase2?.code ?? "");
    await host.emit("agent_end");
    expect(JSON.stringify(host.messages)).toMatch(/execution\.session-unavailable|store\.stale-epoch/);
    expect(JSON.stringify(host.messages)).not.toContain("phase2.workflow-retired");
  });

  test("an unknown workflow id still diagnoses and its bind refusal names the ACTIVE listing", async () => {
    const { fixture, session } = await activeFixture();
    const unknownId = "wf-never-registered";
    const host = phase2Host(fixture.root);
    host.entries.push({
      type: "custom",
      customType: PHASE2_CUSTOM_TYPE,
      data: { version: 2, kind: "bind", workflowId: unknownId, hostSessionId: "active-coordinator", executionBinding: { version: 1, harnessRoot: fixture.harness, session } },
    } as unknown as SessionEntry);

    await host.emit("agent_end");
    expect(host.messages).toHaveLength(1);
    expect(JSON.stringify(host.messages[0])).toContain("coordination.workflow-not-found");

    const bound = await host.call({ operation: "bind", workflowId: unknownId });
    expect(bound.isError).toBe(true);
    expect(bound.details.mstarPhase2?.code).toBe("coordination.workflow-not-found");
    expect(bound.content[0]!.text).toContain("no active lifecycle");
    expect(bound.content[0]!.text).toContain("mstar status validate");
  });
});

