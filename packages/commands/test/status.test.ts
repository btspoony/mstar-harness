import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync, mkdirSync } from "node:fs";
import { tmpdir } from "node:os";
import * as nodeOs from "node:os";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import { afterAll, beforeAll, describe, expect, spyOn, test } from "bun:test";
import { ensureCollaborationAuthority } from "@mstar-harness/engine/application";
import { COLLABORATION_MIGRATIONS, MIGRATIONS, initializeStore, openStore, resolveCollaborationLocation } from "@mstar-harness/engine/kernel";
import type { ExecutionIdentity } from "@mstar-harness/engine/kernel";
import {
  bindExecutionSession,
  createExecutionWorkflow,
  executionContextFor,
  initVerification,
  inspectVerification,
  readActiveExecutionState,
  readExecutionState,
  recordVerification,
} from "@mstar-harness/engine/workflow";
import { executeCommand } from "../src/definitions.js";
import { getCommandDefinitions } from "../src/index.js";
import { workflowCloseRecovery } from "../src/families/status.js";
import { assertClassifiedEnvelope } from "./navigation-family.test-support.js";
import type { InvocationContext } from "../src/types.js";

const HOME_ROOT = mkdtempSync(path.join(tmpdir(), "status-command-home-"));
let homeSpy: { mockRestore(): void } | undefined;
beforeAll(() => {
  homeSpy = spyOn(nodeOs, "homedir").mockImplementation(() => HOME_ROOT);
});
afterAll(() => {
  homeSpy?.mockRestore();
  rmSync(HOME_ROOT, { recursive: true, force: true });
});

function context(cwd: string): InvocationContext {
  return {
    cwd,
    controlRoot: cwd,
    versions: { engine: null, cli: null, plugin: null, host: null, platform: null },
    signal: new AbortController().signal,
    effects: {
      async readInput() { return ""; },
      async spawn() { return { exitCode: 0, signal: null, stdout: "", stderr: "" }; },
      async startDashboard() { return { url: "http://127.0.0.1", async close() {} }; },
      async startView() { return { url: "http://127.0.0.1", port: 0, async close() {} }; },
      async openBrowser() {},
    },
  };
}

function statusDefinition(id: string) {
  const definition = getCommandDefinitions().find((entry) => entry.id === id);
  if (definition === undefined) throw new Error(`missing ${id}`);
  return definition;
}

async function withTempDir<T>(prefix: string, fn: (dir: string) => Promise<T> | T): Promise<T> {
  const dir = mkdtempSync(path.join(tmpdir(), prefix));
  try {
    return await fn(dir);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

async function withIssueStore(prefix: string, fn: (dir: string) => Promise<void>): Promise<void> {
  await withTempDir(prefix, async (dir) => {
    execFileSync("git", ["init", "-q"], { cwd: dir, stdio: ["ignore", "ignore", "ignore"] });
    writeFileSync(path.join(dir, ".mstarc"), `[collaboration]\nmode=local\nrepo_id=fixture-${dir.toLowerCase().replace(/[^a-z0-9._-]+/g, "-").slice(-110)}\n`);
    await ensureCollaborationAuthority({ harnessDir: dir });
    (await initializeStore({ harnessDir: dir })).close();
    await fn(dir);
  });
}

function writeGoalContract(harness: string, relativeDir = "notes/2026-12-25/pkt"): void {
  mkdirSync(path.join(harness, relativeDir), { recursive: true });
  writeFileSync(
    path.join(harness, relativeDir, "goal-contract.md"),
    "---\nrevision: r1\ndecisions:\n  - key: lock-1\n    title: Lock\n    prompt: Lock direction.\n    options:\n      - id: approve\n        label: Approve\n        recommended: true\n---\n# Goal\n",
    "utf8",
  );
}

async function seedWorkflow(
  harness: string,
  opts: { id: string; sessionId: string; operationId: string; bind?: boolean; snapshot: Record<string, unknown> },
) {
  (await initializeStore({ harnessDir: harness })).close();
  const identity: ExecutionIdentity = { source: "local", sessionId: opts.sessionId, workflowId: opts.id, role: "coordinator" };
  const ctx = executionContextFor({ harnessDir: harness }, identity);
  const initialized = await readExecutionState({ harnessDir: harness });
  await createExecutionWorkflow(ctx, {
    entry: { id: opts.id, type: "plan", started_at: String(opts.snapshot.started_at), dir: `workflows/${opts.id}` },
    operationId: opts.operationId,
    expected: initialized.token,
    snapshot: opts.snapshot as never,
  });
  if (opts.bind) await bindExecutionSession(ctx, { workflowId: opts.id, operationId: `${opts.operationId}-bind` });
}

function seedVerification(harness: string, workflowId: string, opts: { planId?: string; goal: string; cp: string; verdict: "impl-drift" | "on-track"; summary: string; attemptId: string }) {
  const scope = { harnessRoot: harness, workflowId, ...(opts.planId === undefined ? {} : { planId: opts.planId }) };
  initVerification({ ...scope, goal: opts.goal });
  recordVerification({ ...scope, cp: opts.cp, verdict: opts.verdict, summary: opts.summary, attemptId: opts.attemptId });
}

describe("status command family", () => {
  test("rejects malformed input, omits retired path option, and refuses retired endedAt without mutation", async () => {
    expect(statusDefinition("status.validate").cli.options.map((option) => option.key)).not.toContain("path");
    expect(await statusDefinition("status.validate").execute({ harness: 42 }, context(process.cwd())))
      .toMatchObject({ status: "usage", code: "command.invalid-input", exitCode: 2 });

    await withTempDir("status-close-", async (dir) => {
      const workflowDir = path.join(dir, "workflows", "closed-flow");
      mkdirSync(workflowDir, { recursive: true });
      const snapshotPath = path.join(workflowDir, "snapshot.json");
      writeFileSync(snapshotPath, JSON.stringify({ schema_version: 1, id: "closed-flow", type: "plan", status: "invalid", started_at: "2026-01-01", updated_at: "2026-01-01", plans: [] }));
      const before = readFileSync(snapshotPath, "utf8");
      const result = await statusDefinition("workflow.close").execute({ workflow: "closed-flow", harness: dir, endedAt: "2026-01-01T00:00:00.000Z" }, { ...context(dir), sessionId: "close-session" });
      expect(result).toMatchObject({ status: "usage", code: "command.invalid-input", exitCode: 2 });
      if (result.status === "ok") throw new Error("expected a usage refusal");
      expect(String(result.message)).toContain("endedAt");
      expect(readFileSync(snapshotPath, "utf8")).toBe(before);
    });
  });

  test("store-less control root refuses close with help/recovery and names ACTIVE bootstrap", async () => {
    await withTempDir("status-close-sparse-", async (dir) => {
      const workflow = "wf-sparse";
      const workflowDir = path.join(dir, "workflows", workflow);
      mkdirSync(workflowDir, { recursive: true });
      writeFileSync(path.join(dir, "status.json"), JSON.stringify({
        version: 2, updated_at: "2026-08-19",
        workflows: [{ id: workflow, type: "plan", started_at: "2026-08-01", dir: `workflows/${workflow}` }],
      }));
      writeFileSync(path.join(workflowDir, "snapshot.json"), JSON.stringify({
        schema_version: 1, id: workflow, type: "plan", status: "running", started_at: "2026-08-01", updated_at: "2026-08-19",
        delivery_kind: "development", branch: { work: "feature/plan-a", target: "main" },
        delivery: { compound: { outcome: "created" }, pr: { repo: "example/project", head: "feature/plan-a", target: "main" }, merge: { provider: "github", evidence: "PR merged" } },
        plans: [{ id: "plan-a", title: "Plan A", file: "plans/plan-a.md", status: "Done" }],
      }));
      const result = await statusDefinition("workflow.close").execute({ workflow, harness: dir }, { ...context(dir), sessionId: "close-session" });
      expect(result).toMatchObject({ status: "refused", code: "store.not-initialized", exitCode: 1 });
      if (result.status !== "refused") throw new Error("expected a refusal");
      expect(result.message.split("\n")[0]).not.toContain("Help:");
      expect(result.message).toContain("Help: mstar workflow close --help");
      expect(result.details).toMatchObject({ helpRoute: "mstar workflow close --help" });
      expect(String(result.details?.recovery ?? result.details?.helpRoute ?? "")).toContain("mstar store init");
      expect(JSON.parse(readFileSync(path.join(dir, "status.json"), "utf8")).workflows).toHaveLength(1);
      expect(JSON.parse(readFileSync(path.join(workflowDir, "snapshot.json"), "utf8")).status).toBe("running");
    });
  });

  test("refused active workflow-close carries engine typed details and recovery sidecar", async () => {
    await withTempDir("status-close-details-", async (dir) => {
      const store = await initializeStore({ harnessDir: dir });
      const { epoch } = store;
      store.close();
      const writer = await openStore({ harnessDir: dir }, "write");
      try {
        const at = "2026-01-01T00:00:00.000Z";
        writer.db.prepare("insert into execution_workflows(workflow_id, revision, creator_session_id, state_json, created_at, updated_at) values (?, 1, null, ?, ?, ?)")
          .run("wf-close", JSON.stringify({ schema_version: 1, id: "wf-close", type: "plan", status: "running", started_at: at, updated_at: at }), at, at);
        writer.db.prepare("insert into execution_registry(workflow_id, entry_json) values (?, ?)")
          .run("wf-close", JSON.stringify({ id: "wf-close", type: "plan", status: "running", started_at: at, dir: "workflows/wf-close" }));
        writer.db.prepare("insert into execution_sessions(workflow_id, role, session_id, epoch, revision, state, bound_at) values (?, 'coordinator', ?, ?, 1, 'active', ?)")
          .run("wf-close", "main-session", epoch, at);
        writer.db.prepare("update store_meta set authority_epoch = authority_epoch + 1 where id = 1").run();
      } finally {
        writer.close();
      }
      const result = await statusDefinition("workflow.close").execute(
        { workflow: "wf-close", harness: dir, operation: "close-1", reason: "wave complete" },
        { ...context(dir), sessionId: "main-session" },
      );
      expect(result).toMatchObject({ status: "refused", code: "execution.session-unavailable", exitCode: 1 });
      const details = result.status === "ok" ? undefined : result.details;
      expect(details?.available_work).toEqual(expect.arrayContaining([expect.stringContaining("epoch 2")]));
    });
  });

  test("collaboration command evidence: tech-debt rollup and structured schema-unsupported refusal", async () => {
    await withIssueStore("status-tech-debt-evidence-", async (dir) => {
      const ok = await statusDefinition("issue.tech-debt").execute({ harness: dir }, context(dir));
      expect(ok).toMatchObject({ status: "ok", code: "issue.tech-debt.ok", data: { total_open: 0, by_severity: { critical: 0, high: 0, medium: 0, low: 0, nit: 0 } } });
      if (ok.status === "ok") {
        const collaboration = (ok.data as { collaboration?: { scope?: { kind?: string; key?: string }; completeness?: string; asOf?: string; revision?: number } }).collaboration;
        expect(collaboration).toMatchObject({ scope: { kind: "repository", key: "open-issues:repository" }, completeness: "complete", revision: 0 });
        expect(Number.isNaN(Date.parse(String(collaboration?.asOf)))).toBe(false);
      }

      const unsupported = Math.max(...COLLABORATION_MIGRATIONS.map((m) => m.version)) + 1;
      const writer = new DatabaseSync(resolveCollaborationLocation({ harnessDir: dir }).dbPath);
      try {
        writer.prepare("insert into schema_version(version, name, checksum, applied_at) values (?, ?, 'fixture', '2026-11-21')").run(unsupported, "future-schema-1");
        writer.prepare("insert into schema_version(version, name, checksum, applied_at) values (?, ?, 'fixture', '2026-11-21')").run(unsupported + 1, "future-schema-2");
      } finally {
        writer.close();
      }
      const refused = await statusDefinition("issue.tech-debt").execute({ harness: dir }, context(dir));
      expect(refused).toMatchObject({ status: "refused", code: "store.schema-unsupported" });
      if (refused.status !== "ok") {
        expect(refused.details).toMatchObject({ storeSchemaVersion: unsupported + 1, supportedSchemaMax: unsupported - 1, firstUnsupportedMigration: unsupported });
      }
    });
  });

  test("execution-only status view never queries collaboration, and status.validate declares sessionId + navigation", async () => {
    expect(statusDefinition("status.validate").cli.options.find((entry) => entry.context === "sessionId"))
      .toMatchObject({ key: "sessionId", flags: "--session-id <value>", required: false });
    await withTempDir("status-execution-only-", async (dir) => {
      execFileSync("git", ["init", "-q"], { cwd: dir, stdio: ["ignore", "ignore", "ignore"] });
      const harness = path.join(dir, ".mstar");
      mkdirSync(harness, { recursive: true });
      (await initializeStore({ harnessDir: harness })).close();
      const result = await statusDefinition("status.validate").execute({}, context(dir));
      expect(result.status).toBe("ok");
      if (result.status === "ok") expect(JSON.stringify(result.data)).not.toMatch(/"(?:token|workflowToken|planTokens)"/);

      const navContext: InvocationContext = { ...context(dir), controlRoot: null };
      const ok = await executeCommand("status.validate", { harness }, navContext);
      expect(ok.status).toBe("ok");
      assertClassifiedEnvelope(ok);
      const refused = await executeCommand("status.validate", { harness: path.join(dir, "missing") }, navContext);
      expect(refused.status).toBe("refused");
      assertClassifiedEnvelope(refused);
    });
  });

  test("the caller block reports this session's own identity and binding beside the redacted authority", async () => {
    await withTempDir("status-caller-", async (dir) => {
      execFileSync("git", ["init", "-q", "-b", "main"], { cwd: dir, stdio: ["ignore", "ignore", "ignore"] });
      const harness = path.join(dir, ".mstar");
      mkdirSync(harness, { recursive: true });
      await seedWorkflow(harness, {
        id: "wf-caller", sessionId: "caller-session", operationId: "create-caller", bind: true,
        snapshot: {
          schema_version: 1, id: "wf-caller", type: "plan", status: "running",
          started_at: "2026-12-01T00:00:00.000Z", updated_at: "2026-12-01T00:00:00.000Z",
          plans: [{ id: "plan-caller", title: "Caller plan", file: "plans/plan-caller.md", status: "Todo" }],
        },
      });
      const callerOf = async (ctx: InvocationContext) => {
        const result = await statusDefinition("status.validate").execute({}, ctx);
        if (result.status !== "ok") throw new Error(`expected an ok envelope, got ${result.code}`);
        return result.data as { caller?: unknown; authority?: { workflows?: Array<{ coordinator?: { sessionId?: string } | null }> } };
      };
      const bound = await callerOf({ ...context(dir), sessionId: "caller-session" });
      expect(bound.caller).toEqual({ sessionId: "caller-session", role: "coordinator", workflowId: "wf-caller", bound: true, holder: "caller-session" });
      expect(bound.authority?.workflows?.[0]?.coordinator?.sessionId).toBe("[redacted]");

      for (const [ctx, expected] of [
        [{ ...context(dir), sessionId: "caller-session", executionIdentity: { source: "local", sessionId: "caller-session", workflowId: "wf-other", role: "coordinator" } as ExecutionIdentity },
          { sessionId: "caller-session", role: "coordinator", workflowId: "wf-other", bound: true, holder: "caller-session" }],
        [{ ...context(dir), sessionId: "other-session", executionIdentity: { source: "host", sessionId: "other-session", workflowId: "wf-other", role: "coordinator" } as ExecutionIdentity },
          { sessionId: "other-session", role: "coordinator", workflowId: "wf-other", bound: false, holder: null }],
        [{ ...context(dir), sessionId: "other-session" },
          { sessionId: "other-session", role: "coordinator", workflowId: null, bound: false, holder: null }],
        [context(dir), { sessionId: null, role: null, workflowId: null, bound: false, holder: null }],
      ] as Array<[InvocationContext, Record<string, unknown>]>) {
        expect((await callerOf(ctx)).caller).toEqual(expected);
      }
    });
  });

  test("retired status verbs are absent and usage refusal carries factory metadata", async () => {
    await withTempDir("status-retired-", (dir) => {
      writeFileSync(path.join(dir, "sentinel"), "unchanged");
      const before = readdirSync(dir).sort();
      for (const id of ["status.archive-residuals", "status.backlog-register", "status.backlog-close"]) {
        expect(getCommandDefinitions().some((definition) => definition.id === id)).toBe(false);
      }
      expect(readdirSync(dir).sort()).toEqual(before);
      expect(readFileSync(path.join(dir, "sentinel"), "utf8")).toBe("unchanged");
    });

    const result = await statusDefinition("workflow.close").execute({}, context(process.cwd()));
    expect(result).toMatchObject({ status: "usage", code: "command.invalid-input", exitCode: 2 });
    if (result.status !== "usage") throw new Error("expected usage envelope");
    expect(result.message.split("\n")[0]).toBe("workflow selector or acquired workflow identity is required");
    expect(result.details).toMatchObject({
      helpRoute: "mstar workflow close --help",
      recovery: "Run mstar workflow close --help and correct the flagged input. Owning skill: mstar-artifacts.",
    });
  });

  test.each([
    ["scratch write", "coordination.git-scratch-unavailable", { path: "/tmp/mstar-patchid-1", cause: "EACCES" }, ["TMPDIR"], ["control root"]],
    ["git unavailable", "coordination.git-unavailable", { command: "git status", cause: "ENOENT" }, ["control root"], ["TMPDIR"]],
    ["missing merge proof", "coordination.invalid-transition", { code: "PHASE6_DELIVERY_MERGE_UNPROVEN", recovery: ["Fetch the target branch into the recorded checkout and retry the close."] },
      ["Verify the target branch and recorded checkout", "mstar workflow close", "--outcome stopped"],
      ["mstar workflow evidence", "in landing order", "delivery-snapshot"]],
    ["snapshot repair supported", "coordination.invalid-transition", { code: "PHASE6_DELIVERY_MERGE_UNPROVEN", snapshot_repair_supported: true },
      ["mstar workflow delivery-snapshot"], ["--accept-rewritten"]],
    ["snapshot rewrite supported", "coordination.invalid-transition", { code: "PHASE6_DELIVERY_MERGE_UNPROVEN", snapshot_rewrite_supported: true },
      ["--accept-rewritten"], []],
    ["standalone plan merge proof", "coordination.invalid-transition", { code: "PLAN_DELIVERY_MERGE_UNPROVEN", snapshot_repair_supported: true, snapshot_rewrite_supported: true },
      ["Verify the target branch and recorded checkout", "mstar workflow close", "--outcome stopped"],
      ["delivery-snapshot", "--accept-rewritten"]],
    ["other invalid transition", "coordination.invalid-transition", { code: "PHASE5_ROW_NOT_DONE" },
      ["Correct the reported workflow terminal problem"], ["mstar workflow evidence"]],
  ] as const)("workflowCloseRecovery: %s", (_label, code, details, includes, excludes) => {
    const text = workflowCloseRecovery(code, details);
    for (const part of includes) expect(text).toContain(part);
    for (const part of excludes) expect(text).not.toContain(part);
  });

  test("an unreadable store keeps the engine's code, machine details and recovery facts", async () => {
    await withTempDir("status-schema-facts-", async (dir) => {
      execFileSync("git", ["init", "-q", "-b", "main"], { cwd: dir });
      const harnessDir = path.join(dir, ".mstar");
      mkdirSync(harnessDir, { recursive: true });
      const store = await initializeStore({ harnessDir });
      const supportedMax = Math.max(...MIGRATIONS.map((migration) => migration.version));
      const insert = store.db.prepare("insert into schema_version(version, name, checksum, applied_at) values(?, ?, ?, ?)");
      insert.run(supportedMax + 1, "from-a-newer-build", "f".repeat(64), "2026-09-18T00:00:00.000Z");
      insert.run(supportedMax + 2, "from-an-even-newer-build", "e".repeat(64), "2026-09-18T00:00:00.000Z");
      store.close();

      const result = await statusDefinition("status.validate").execute({}, context(dir));
      expect(result).toMatchObject({ status: "refused", code: "store.schema-unsupported", exitCode: 1 });
      if (result.status !== "refused") throw new Error("expected the store refusal");
      expect(result.details).toMatchObject({ storeSchemaVersion: supportedMax + 2, supportedSchemaMax: supportedMax, firstUnsupportedMigration: supportedMax + 1 });
      expect(result.message).toContain(`highest applied schema version is ${supportedMax + 2}`);
      expect(result.message).toContain(`first unsupported migration is ${supportedMax + 1}`);

      const after = new DatabaseSync(path.join(harnessDir, "store.db"), { readOnly: true });
      try {
        expect(after.prepare("select version from schema_version order by version").all().map((row) => Object.values(row)[0]))
          .toEqual(Array.from({ length: supportedMax + 2 }, (_, index) => index + 1));
      } finally {
        after.close();
      }
    });
  });

  test("status.snapshot projects active workflows and derived verification stats without leaking internal authority fields", async () => {
    await withTempDir("status-snapshot-active-", async (root) => {
      execFileSync("git", ["init", "-q", "-b", "main"], { cwd: root });
      const harness = path.join(root, ".mstar");
      writeGoalContract(harness);
      seedVerification(harness, "wf-snap", { goal: "Root verification goal", cp: "cp-1", verdict: "impl-drift", summary: "Root probe drifted", attemptId: "att-1" });
      seedVerification(harness, "wf-snap", { planId: "plan-a", goal: "Plan A goal", cp: "cp-2", verdict: "on-track", summary: "Plan A on track", attemptId: "att-2" });
      const rootInspect = inspectVerification({ harnessRoot: harness, workflowId: "wf-snap" });
      const planInspect = inspectVerification({ harnessRoot: harness, workflowId: "wf-snap", planId: "plan-a" });
      const expectedOpenMemos = new Set([...rootInspect.open_memos, ...planInspect.open_memos]).size;
      const expectedAttempts = rootInspect.attempts_count + planInspect.attempts_count;
      expect(expectedAttempts).toBe(2);
      expect(expectedOpenMemos).toBeGreaterThanOrEqual(1);
      await seedWorkflow(harness, {
        id: "wf-snap", sessionId: "secret-coord-session", operationId: "op-snap-1", bind: true,
        snapshot: {
          schema_version: 1, id: "wf-snap", type: "plan", status: "running", phase: "execute", delivery_kind: "development",
          started_at: "2026-12-25T00:00:00.000Z", updated_at: "2026-12-25T00:00:00.000Z",
          branch: { base: "main", work: "feat/snap", target: "main" },
          plans: [{ id: "plan-a", title: "Plan A", file: "plans/plan-a.md", status: "InProgress", metadata: { worktree_path: "/tmp/wt-a", working_branch: "feat/snap" } }],
        },
      });

      const result = await executeCommand("status.snapshot", { harness }, context(root));
      expect(result.status).toBe("ok");
      const serialized = JSON.stringify(result);
      for (const secret of ["secret-coord-session", "workflowToken", "planTokens", "terminalUnregistered", "terminalAdoptions"]) {
        expect(serialized).not.toContain(secret);
      }
      const data = result.data as {
        execution: { available: boolean; workflows: Array<Record<string, unknown>> };
        review: { bundles: Array<{ bundleId: string }>; pendingDecisions: Array<{ bundleId: string }> };
      };
      expect(data.execution.available).toBe(true);
      expect(data.execution.workflows).toHaveLength(1);
      expect(data.execution.workflows[0]).toMatchObject({
        id: "wf-snap", phase: "execute", deliveryKind: "development",
        branch: { base: "main", work: "feat/snap", target: "main" },
        plans: [{ id: "plan-a", title: "Plan A", status: "InProgress", worktreePath: "/tmp/wt-a", workingBranch: "feat/snap", progress: null }],
        derived: { openMemos: expectedOpenMemos, attempts: expectedAttempts },
      });
      expect(data.review.bundles.some((b) => b.bundleId === "notes:2026-12-25/pkt")).toBe(true);
      expect(data.review.pendingDecisions.some((d) => d.bundleId === "notes:2026-12-25/pkt")).toBe(true);

      const pendingOnly = await executeCommand("status.snapshot", { harness, root: "notes", pending: true }, context(root));
      expect(pendingOnly.status).toBe("ok");
      const filtered = (pendingOnly.data as { review: { bundles: Array<{ root: string }>; pendingDecisions: Array<{ bundleId: string }> } }).review;
      expect(filtered.bundles.every((b) => b.root === "notes")).toBe(true);
      expect(filtered.pendingDecisions.every((d) => d.bundleId.startsWith("notes:"))).toBe(true);
    });
  });

  test("status.snapshot degrades execution gracefully when store is missing, corrupt, or unsupported", async () => {
    await withTempDir("status-snapshot-degrade-", async (root) => {
      const harness = path.join(root, ".mstar");
      writeGoalContract(harness);

      const absent = await executeCommand("status.snapshot", { harness }, context(root));
      expect(absent.status).toBe("ok");
      const absentData = absent.data as { execution: { available: boolean; code?: string; reason?: string; recovery?: string }; review: { bundles: Array<{ bundleId: string }>; pendingDecisions: Array<{ bundleId: string }> } };
      expect(absentData.execution.available).toBe(false);
      for (const key of ["code", "reason", "recovery"] as const) expect(typeof absentData.execution[key]).toBe("string");
      expect(absentData.review.bundles.map((b) => b.bundleId)).toEqual(["notes:2026-12-25/pkt"]);
      expect(absentData.review.pendingDecisions.length).toBeGreaterThan(0);
      expect(absentData.review.pendingDecisions.every((d) => d.bundleId === "notes:2026-12-25/pkt")).toBe(true);

      writeFileSync(path.join(harness, "store.db"), "not-a-sqlite-database", "utf8");
      const corrupt = await executeCommand("status.snapshot", { harness }, context(root));
      expect(corrupt.status).toBe("ok");
      const corruptData = corrupt.data as { execution: { available: boolean; code?: string; recovery?: string }; review: { bundles: Array<{ bundleId: string }> } };
      expect(corruptData.execution.available).toBe(false);
      expect(typeof corruptData.execution.code).toBe("string");
      expect(typeof corruptData.execution.recovery).toBe("string");
      expect(corruptData.review.bundles.map((b) => b.bundleId)).toEqual(["notes:2026-12-25/pkt"]);

      const missing = await executeCommand("status.snapshot", { harness: path.join(root, "nope") }, context(root));
      expect(missing).toMatchObject({ status: "refused", code: "status.harness-not-found", exitCode: 1 });
      assertClassifiedEnvelope(missing);
    });

    await withTempDir("status-snapshot-recovery-", async (root) => {
      const harness = path.join(root, ".mstar");
      mkdirSync(harness, { recursive: true });
      (await initializeStore({ harnessDir: harness })).close();
      const writer = new DatabaseSync(path.join(harness, "store.db"));
      try {
        writer.prepare("insert into schema_version(version, name, checksum, applied_at) values(?, ?, ?, ?)").run(999, "drift-test", "f".repeat(64), "2026-12-25T00:00:00.000Z");
      } finally {
        writer.close();
      }
      const result = await executeCommand("status.snapshot", { harness }, context(root));
      expect(result.status).toBe("ok");
      const execution = (result.data as { execution: { available: boolean; recovery?: string } }).execution;
      expect(execution.available).toBe(false);
      expect(String(execution.recovery ?? "")).not.toContain("status validate");
    });
  });

  test("status.snapshot isolates corrupt sibling manifests, scopes memo ids per directory, skips packets/, and catches harness resolution throws", async () => {
    await withTempDir("status-snapshot-qc-fixes-", async (root) => {
      execFileSync("git", ["init", "-q", "-b", "main"], { cwd: root });
      const harness = path.join(root, ".mstar");
      const wfId = "wf-iso";
      const wfDir = path.join(harness, "evidence", wfId);
      seedVerification(harness, wfId, { goal: "Root goal", cp: "cp-1", verdict: "impl-drift", summary: "Root probe drifted", attemptId: "att-root" });
      seedVerification(harness, wfId, { planId: "plan-a", goal: "Plan A goal", cp: "cp-a", verdict: "impl-drift", summary: "Plan A probe drifted", attemptId: "att-a" });
      mkdirSync(path.join(wfDir, "packets", "steering"), { recursive: true });
      writeFileSync(path.join(wfDir, "packets", "steering", "memo-pk.md"), "---\nmemo_id: memo-pk\nstatus: open\n---\n# Decoy Packets Memo\n", "utf8");
      mkdirSync(path.join(wfDir, "plan-bad"), { recursive: true });
      writeFileSync(path.join(wfDir, "plan-bad", "manifest.json"), "{corrupt-json", "utf8");
      seedVerification(harness, wfId, { planId: "plan-b", goal: "Plan B goal", cp: "cp-b", verdict: "on-track", summary: "Plan B healthy", attemptId: "att-b" });

      expect(inspectVerification({ harnessRoot: harness, workflowId: wfId }).open_memos).toEqual(["memo-001"]);
      expect(inspectVerification({ harnessRoot: harness, workflowId: wfId, planId: "plan-a" }).open_memos).toEqual(["memo-001"]);
      await seedWorkflow(harness, {
        id: wfId, sessionId: "iso-coord", operationId: "op-iso-1",
        snapshot: { schema_version: 1, id: wfId, type: "plan", status: "running", started_at: "2026-12-25T00:00:00.000Z", updated_at: "2026-12-25T00:00:00.000Z", plans: [] },
      });
      const result = await executeCommand("status.snapshot", { harness }, context(root));
      expect(result.status).toBe("ok");
      expect((result.data as { execution: { workflows: Array<{ derived: { openMemos: number; attempts: number } }> } }).execution.workflows[0]?.derived)
        .toEqual({ openMemos: 2, attempts: 3 });

      const broken = path.join(root, "broken-worktree");
      mkdirSync(broken, { recursive: true });
      writeFileSync(path.join(broken, ".git"), "gitdir: /nonexistent-mstar-gitdir\n", "utf8");
      const refused = await executeCommand("status.snapshot", {}, context(broken));
      expect(refused).toMatchObject({ status: "refused", code: "coordination.not-in-git", exitCode: 1 });
      if (refused.status === "refused") expect(String(refused.details?.recovery ?? "")).toContain("status snapshot");
      assertClassifiedEnvelope(refused);
    });
  });

  test("readActiveExecutionState skips closed terminal workflows that readExecutionState returns", async () => {
    await withTempDir("status-active-read-only-", async (root) => {
      const harness = path.join(root, ".mstar");
      mkdirSync(harness, { recursive: true });
      (await initializeStore({ harnessDir: harness })).close();
      const writer = await openStore({ harnessDir: harness }, "write");
      try {
        const at = "2026-12-25T00:00:00.000Z";
        const insert = writer.db.prepare("insert into execution_workflows(workflow_id, revision, creator_session_id, state_json, created_at, updated_at) values (?, ?, null, ?, ?, ?)");
        insert.run("wf-closed", 2, JSON.stringify({ schema_version: 1, id: "wf-closed", type: "plan", status: "completed", started_at: at, updated_at: at, ended_at: at }), at, at);
        insert.run("wf-adopted", 3, JSON.stringify({
          schema_version: 1, id: "wf-adopted", type: "plan", status: "completed", started_at: at, updated_at: at,
          lifecycle_adopted_at: at, adopt_reason: "adopted fixture", adoption_actor_session_id: "adopt-session", adoption_operation_id: "adopt-op",
        }), at, at);
      } finally {
        writer.close();
      }
      const full = await readExecutionState({ harnessDir: harness });
      expect(full.data.terminalUnregistered?.map((entry) => entry.id)).toEqual(["wf-closed"]);
      expect(full.data.terminalAdoptions?.map((entry) => entry.id)).toEqual(["wf-adopted"]);

      const active = await readActiveExecutionState({ harnessDir: harness });
      expect(active.data.workflows).toHaveLength(0);
      expect(active.data.terminalUnregistered).toBeUndefined();
      expect(active.data.terminalAdoptions).toBeUndefined();

      const snap = await executeCommand("status.snapshot", { harness }, context(root));
      expect(snap.status).toBe("ok");
      const serialized = JSON.stringify(snap);
      for (const secret of ["wf-closed", "wf-adopted", "terminalUnregistered", "terminalAdoptions"]) {
        expect(serialized).not.toContain(secret);
      }
    });
  });
});
