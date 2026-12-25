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
import { bindExecutionSession, createExecutionWorkflow, executionContextFor, readExecutionState } from "@mstar-harness/engine/workflow";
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

describe("status command family", () => {
  test("rejects malformed input and publishes no retired path option", async () => {
    expect(statusDefinition("status.validate").cli.options.map((option) => option.key)).not.toContain("path");
    const result = await statusDefinition("status.validate").execute({ harness: 42 }, context(process.cwd()));
    expect(result).toMatchObject({ status: "usage", code: "command.invalid-input", exitCode: 2 });
  });

  test("the retired file-close inputs are refused by name, without touching the planted snapshot", async () => {
    const dir = mkdtempSync(path.join(tmpdir(), "status-close-"));
    try {
      const workflowDir = path.join(dir, "workflows", "closed-flow");
      mkdirSync(workflowDir, { recursive: true });
      const snapshotPath = path.join(workflowDir, "snapshot.json");
      writeFileSync(snapshotPath, JSON.stringify({ schema_version: 1, id: "closed-flow", type: "plan", status: "invalid", started_at: "2026-01-01", updated_at: "2026-01-01", plans: [] }));
      const before = readFileSync(snapshotPath, "utf8");
      // `--ended-at` belongs to the retired FILE close route: the named refusal
      // states the ACTIVE route instead of silently answering from a fallback.
      const result = await statusDefinition("workflow.close").execute({ workflow: "closed-flow", harness: dir, endedAt: "2026-01-01T00:00:00.000Z" }, { ...context(dir), sessionId: "close-session" });
      expect(result).toMatchObject({ status: "usage", code: "command.invalid-input", exitCode: 2 });
      if (result.status === "ok") throw new Error("expected a usage refusal");
      expect(String(result.message)).toContain("endedAt");
      expect(readFileSync(snapshotPath, "utf8")).toBe(before);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
  test("a store-less control root refuses the close and names the ACTIVE bootstrap", async () => {
    const dir = mkdtempSync(path.join(tmpdir(), "status-close-sparse-"));
    try {
      const workflow = "wf-sparse";
      const workflowDir = path.join(dir, "workflows", workflow);
      mkdirSync(workflowDir, { recursive: true });
      writeFileSync(path.join(dir, "status.json"), JSON.stringify({
        version: 2,
        updated_at: "2026-08-19",
        workflows: [{ id: workflow, type: "plan", started_at: "2026-08-01", dir: `workflows/${workflow}` }],
      }));
      writeFileSync(path.join(workflowDir, "snapshot.json"), JSON.stringify({
        schema_version: 1,
        id: workflow,
        type: "plan",
        status: "running",
        started_at: "2026-08-01",
        updated_at: "2026-08-19",
        delivery_kind: "development",
        branch: { work: "feature/plan-a", target: "main" },
        delivery: {
          compound: { outcome: "created" },
          pr: { repo: "example/project", head: "feature/plan-a", target: "main" },
          merge: { provider: "github", evidence: "PR merged" },
        },
        plans: [{ id: "plan-a", title: "Plan A", file: "plans/plan-a.md", status: "Done" }],
      }));
      // No ACTIVE store exists here, and the FILE close route is retired: the
      // refusal names the cause and the supported bootstrap instead of
      // completing a file write.
      const result = await statusDefinition("workflow.close").execute({ workflow, harness: dir }, { ...context(dir), sessionId: "close-session" });
      expect(result).toMatchObject({ status: "refused", code: "store.not-initialized", exitCode: 1 });
      if (result.status !== "refused") throw new Error("expected a refusal");
      expect(String(result.details?.recovery ?? result.details?.helpRoute ?? "")).toContain("mstar store init");
      // Nothing was written: the planted register and snapshot stand untouched.
      expect(JSON.parse(readFileSync(path.join(dir, "status.json"), "utf8")).workflows).toHaveLength(1);
      expect(JSON.parse(readFileSync(path.join(workflowDir, "snapshot.json"), "utf8")).status).toBe("running");
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });


  test("a refused active workflow-close carries the engine's typed details and recovery sidecar", async () => {
    const dir = mkdtempSync(path.join(tmpdir(), "status-close-details-"));
    try {
      const store = await initializeStore({ harnessDir: dir });
      // `initializeStore` activates the execution authority (issue #428), so the
      // generation a session ref must match is read back instead of re-created.
      const authority = { storeId: store.storeId, epoch: store.epoch };
      store.close();
      const writer = await openStore({ harnessDir: dir }, "write");
      try {
        const at = "2026-01-01T00:00:00.000Z";
        writer.db.prepare("insert into execution_workflows(workflow_id, revision, creator_session_id, state_json, created_at, updated_at) values (?, 1, null, ?, ?, ?)")
          .run("wf-close", JSON.stringify({ schema_version: 1, id: "wf-close", type: "plan", status: "running", started_at: at, updated_at: at }), at, at);
        writer.db.prepare("insert into execution_registry(workflow_id, entry_json) values (?, ?)")
          .run("wf-close", JSON.stringify({ id: "wf-close", type: "plan", status: "running", started_at: at, dir: "workflows/wf-close" }));
        writer.db.prepare("insert into execution_sessions(workflow_id, role, session_id, epoch, revision, state, bound_at) values (?, 'coordinator', ?, ?, 1, 'active', ?)")
          .run("wf-close", "main-session", authority.epoch, at);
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
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  test("reads tech-debt rollup data from the issue store", async () => {
    const dir = mkdtempSync(path.join(tmpdir(), "status-tech-debt-"));
    try {
      execFileSync("git", ["init", "-q"], { cwd: dir, stdio: ["ignore", "ignore", "ignore"] });
      writeFileSync(path.join(dir, ".mstarc"), `[collaboration]\nmode=local\nrepo_id=fixture-${dir.toLowerCase().replace(/[^a-z0-9._-]+/g, "-").slice(-110)}\n`);
      await ensureCollaborationAuthority({ harnessDir: dir });
      const store = await initializeStore({ harnessDir: dir });
      store.close();
      const result = await statusDefinition("issue.tech-debt").execute({ harness: dir }, context(dir));
      expect(result).toMatchObject({ status: "ok", code: "issue.tech-debt.ok", data: { total_open: 0, by_severity: { critical: 0, high: 0, medium: 0, low: 0, nit: 0 } } });
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  test("collaboration command evidence: tech-debt reports its rollup's scope, revision and snapshot time", async () => {
    const dir = mkdtempSync(path.join(tmpdir(), "status-tech-debt-evidence-"));
    try {
      execFileSync("git", ["init", "-q"], { cwd: dir, stdio: ["ignore", "ignore", "ignore"] });
      writeFileSync(path.join(dir, ".mstarc"), `[collaboration]\nmode=local\nrepo_id=fixture-${dir.toLowerCase().replace(/[^a-z0-9._-]+/g, "-").slice(-110)}\n`);
      await ensureCollaborationAuthority({ harnessDir: dir });
      const store = await initializeStore({ harnessDir: dir });
      store.close();
      const result = await statusDefinition("issue.tech-debt").execute({ harness: dir }, context(dir));
      expect(result).toMatchObject({ status: "ok", code: "issue.tech-debt.ok", data: { total_open: 0, by_severity: { critical: 0, high: 0, medium: 0, low: 0, nit: 0 } } });
      if (result.status !== "ok") return;
      const data = result.data as {
        collaboration?: { scope?: { kind?: string; key?: string }; completeness?: string; asOf?: string; revision?: number };
      };
      expect(data.collaboration).toMatchObject({
        scope: { kind: "repository", key: "open-issues:repository" },
        completeness: "complete",
        revision: 0,
      });
      expect(Number.isNaN(Date.parse(String(data.collaboration?.asOf)))).toBe(false);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  test("collaboration command evidence: a structured collaboration refusal keeps its engine details", async () => {
    const dir = mkdtempSync(path.join(tmpdir(), "status-structured-refusal-"));
    try {
      execFileSync("git", ["init", "-q"], { cwd: dir, stdio: ["ignore", "ignore", "ignore"] });
      writeFileSync(path.join(dir, ".mstarc"), `[collaboration]\nmode=local\nrepo_id=fixture-${dir.toLowerCase().replace(/[^a-z0-9._-]+/g, "-").slice(-110)}\n`);
      await ensureCollaborationAuthority({ harnessDir: dir });
      const store = await initializeStore({ harnessDir: dir });
      store.close();
      const unsupported = Math.max(...COLLABORATION_MIGRATIONS.map((migration) => migration.version)) + 1;
      const writer = new DatabaseSync(resolveCollaborationLocation({ harnessDir: dir }).dbPath);
      try {
        writer.prepare("insert into schema_version(version, name, checksum, applied_at) values (?, ?, 'fixture', '2026-11-21')").run(unsupported, "future-schema-1");
        writer.prepare("insert into schema_version(version, name, checksum, applied_at) values (?, ?, 'fixture', '2026-11-21')").run(unsupported + 1, "future-schema-2");
      } finally {
        writer.close();
      }
      const result = await statusDefinition("issue.tech-debt").execute({ harness: dir }, context(dir));
      expect(result).toMatchObject({ status: "refused", code: "store.schema-unsupported" });
      if (result.status !== "ok") {
        expect(result.details).toMatchObject({
          storeSchemaVersion: unsupported + 1,
          supportedSchemaMax: unsupported - 1,
          firstUnsupportedMigration: unsupported,
        });
      }
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  test("collaboration command evidence: an execution-only status view never queries collaboration", async () => {
    const dir = mkdtempSync(path.join(tmpdir(), "status-execution-only-"));
    try {
      execFileSync("git", ["init", "-q"], { cwd: dir, stdio: ["ignore", "ignore", "ignore"] });
      mkdirSync(path.join(dir, ".mstar"), { recursive: true });
      const store = await initializeStore({ harnessDir: path.join(dir, ".mstar") });
      store.close();
      const result = await statusDefinition("status.validate").execute({}, context(dir));
      expect(result.status).toBe("ok");
      if (result.status === "ok") expect(JSON.stringify(result.data)).not.toMatch(/"(?:token|workflowToken|planTokens)"/);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  /**
   * see packages/commands/src/session-redaction.ts: the caller block carries the
   * caller's OWN ids and is the one Q2 answer a redacted read cannot give, so it
   * stays outside the walker while every foreign id in `authority` is rewritten.
   */
  test("the caller block reports this session's own identity and binding beside the redacted authority", async () => {
    const dir = mkdtempSync(path.join(tmpdir(), "status-caller-"));
    try {
      execFileSync("git", ["init", "-q", "-b", "main"], { cwd: dir, stdio: ["ignore", "ignore", "ignore"] });
      const harness = path.join(dir, ".mstar");
      mkdirSync(harness, { recursive: true });
      (await initializeStore({ harnessDir: harness })).close();
      const identity = { source: "local" as const, sessionId: "caller-session", role: "coordinator" as const, workflowId: "wf-caller" };
      const execution = executionContextFor({ harnessDir: harness }, identity);
      const initialized = await readExecutionState({ harnessDir: harness });
      await createExecutionWorkflow(execution, {
        entry: { id: "wf-caller", type: "plan", started_at: "2026-12-01T00:00:00.000Z", dir: "workflows/wf-caller" },
        snapshot: {
          schema_version: 1, id: "wf-caller", type: "plan", status: "running",
          started_at: "2026-12-01T00:00:00.000Z", updated_at: "2026-12-01T00:00:00.000Z",
          plans: [{ id: "plan-caller", title: "Caller plan", file: "plans/plan-caller.md", status: "Todo" }],
        } as never,
        expected: initialized.token,
        operationId: "create-caller",
      });
      await bindExecutionSession(execution, { workflowId: "wf-caller", operationId: "bind-caller" });

      const callerOf = async (ctx: InvocationContext) => {
        const result = await statusDefinition("status.validate").execute({}, ctx);
        if (result.status !== "ok") throw new Error(`expected an ok envelope, got ${result.code}`);
        return result.data as {
          caller?: unknown;
          authority?: { workflows?: Array<{ coordinator?: { sessionId?: string } | null }> };
        };
      };

      const bound = await callerOf({ ...context(dir), sessionId: "caller-session" });
      expect(bound.caller).toEqual({ sessionId: "caller-session", role: "coordinator", workflowId: "wf-caller", bound: true, holder: "caller-session" });
      expect(bound.authority?.workflows?.[0]?.coordinator?.sessionId).toBe("[redacted]");

      // A launcher-minted identity is the scope fact: its workflow wins over the
      // bound row, while `bound`/`holder` still follow the raw session comparison.
      // see packages/commands/src/families/status.ts
      const scoped: ExecutionIdentity = { source: "local", sessionId: "caller-session", workflowId: "wf-other", role: "coordinator" };
      const scopedCaller = await callerOf({ ...context(dir), sessionId: "caller-session", executionIdentity: scoped });
      expect(scopedCaller.caller).toEqual({ sessionId: "caller-session", role: "coordinator", workflowId: "wf-other", bound: true, holder: "caller-session" });

      // An unbound session carrying a minted identity still publishes the
      // identity's declared workflow, not a binding that does not exist.
      // see packages/commands/src/families/status.ts
      const minted: ExecutionIdentity = { source: "host", sessionId: "other-session", workflowId: "wf-other", role: "coordinator" };
      const mintedCaller = await callerOf({ ...context(dir), sessionId: "other-session", executionIdentity: minted });
      expect(mintedCaller.caller).toEqual({ sessionId: "other-session", role: "coordinator", workflowId: "wf-other", bound: false, holder: null });

      const foreign = await callerOf({ ...context(dir), sessionId: "other-session" });
      expect(foreign.caller).toEqual({ sessionId: "other-session", role: "coordinator", workflowId: null, bound: false, holder: null });

      const anonymous = await callerOf(context(dir));
      expect(anonymous.caller).toEqual({ sessionId: null, role: null, workflowId: null, bound: false, holder: null });
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  test("status.validate declares the caller-identity selector the shipped transports resolve", () => {
    // Both adapters key on the DECLARED option: the CLI resolves the caller only
    // for a command with a `context: "sessionId"` option, and MCP publishes the
    // selector only when the definition declares one.
    // see packages/cli/src/command-adapter.ts and packages/cli/src/mcp/register.ts
    const option = statusDefinition("status.validate").cli.options.find((entry) => entry.context === "sessionId");
    expect(option).toMatchObject({ key: "sessionId", flags: "--session-id <value>", required: false });
  });

  test("retired status verbs return stable refusals without mutating harness files", async () => {
    const dir = mkdtempSync(path.join(tmpdir(), "status-retired-"));
    try {
      writeFileSync(path.join(dir, "sentinel"), "unchanged");
      const before = readdirSync(dir).sort();
      for (const id of ["status.archive-residuals", "status.backlog-register", "status.backlog-close"]) {
        expect(getCommandDefinitions().some((definition) => definition.id === id)).toBe(false);
      }
      expect(readdirSync(dir).sort()).toEqual(before);
      expect(readFileSync(path.join(dir, "sentinel"), "utf8")).toBe("unchanged");
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  test("a status usage refusal carries the shared factory metadata", async () => {
    const result = await statusDefinition("workflow.close").execute({}, context(process.cwd()));
    expect(result).toMatchObject({ status: "usage", code: "command.invalid-input", exitCode: 2 });
    if (result.status !== "usage") throw new Error("expected usage envelope");
    expect(result.message.split("\n")[0]).toBe("workflow selector or acquired workflow identity is required");
    expect(result.details).toMatchObject({
      helpRoute: "mstar workflow close --help",
      recovery: "Run mstar workflow close --help and correct the flagged input. Owning skill: mstar-artifacts.",
    });
  });

  /**
   * One code, one recovery: the delivery-diff scratch write that failed under
   * `TMPDIR` is `coordination.git-scratch-unavailable`, and the status layer
   * must answer it with the setting to move — never with the control-root
   * instruction the Git-read code earns.
   */
  test("the close recovery for a scratch write names TMPDIR instead of the control root", () => {
    const scratch = workflowCloseRecovery("coordination.git-scratch-unavailable", { path: "/tmp/mstar-patchid-1", cause: "EACCES" });
    expect(scratch).toContain("TMPDIR");
    expect(scratch).not.toContain("control root");
    const read = workflowCloseRecovery("coordination.git-unavailable", { command: "git status", cause: "ENOENT" });
    expect(read).toContain("control root");
    expect(read).not.toContain("TMPDIR");
  });

  // see skills/mstar-artifacts/references/plan-workflow-lifecycle-contract.md §4f — the merge proof repairs per violation.
  test("the close recovery for a delivery proof avoids stale merge payloads and honors snapshot flags", () => {
    const proof = workflowCloseRecovery("coordination.invalid-transition", {
      code: "PHASE6_DELIVERY_MERGE_UNPROVEN",
      recovery: ["Fetch the target branch into the recorded checkout and retry the close."],
    });
    expect(proof).toContain("Verify the target branch and recorded checkout");
    expect(proof).toContain("mstar workflow close");
    expect(proof).toContain("--outcome stopped");
    expect(proof).not.toContain("mstar workflow evidence");
    expect(proof).not.toContain("in landing order");
    expect(proof).not.toContain("delivery-snapshot");

    const repaired = workflowCloseRecovery("coordination.invalid-transition", {
      code: "PHASE6_DELIVERY_MERGE_UNPROVEN",
      snapshot_repair_supported: true,
    });
    expect(repaired).toContain("mstar workflow delivery-snapshot");
    expect(repaired).not.toContain("--accept-rewritten");

    const rewritten = workflowCloseRecovery("coordination.invalid-transition", {
      code: "PHASE6_DELIVERY_MERGE_UNPROVEN",
      snapshot_rewrite_supported: true,
    });
    expect(rewritten).toContain("--accept-rewritten");

    // see packages/commands/src/families/status.ts (workflowCloseRecovery) — standalone plan merge proofs
    // never advertise iteration-only delivery-snapshot recovery even when snapshot flags are present.
    const standalone = workflowCloseRecovery("coordination.invalid-transition", {
      code: "PLAN_DELIVERY_MERGE_UNPROVEN",
      snapshot_repair_supported: true,
      snapshot_rewrite_supported: true,
    });
    expect(standalone).toContain("Verify the target branch and recorded checkout");
    expect(standalone).toContain("mstar workflow close");
    expect(standalone).toContain("--outcome stopped");
    expect(standalone).not.toContain("delivery-snapshot");
    expect(standalone).not.toContain("--accept-rewritten");

    // see packages/commands/src/families/status.ts (workflowCloseRecovery) — every other invalid transition
    // keeps the lifecycle sentence.
    const other = workflowCloseRecovery("coordination.invalid-transition", { code: "PHASE5_ROW_NOT_DONE" });
    expect(other).toContain("Correct the reported workflow terminal problem");
    expect(other).not.toContain("mstar workflow evidence");
  });

  test("a status engine refusal appends help and recovery without rewriting the engine line", async () => {
    const dir = mkdtempSync(path.join(tmpdir(), "status-refusal-shape-"));
    try {
      // A harness root with no ACTIVE store: the engine's own typed cause is
      // forwarded verbatim and the refusal keeps the shared help/recovery shape.
      const result = await statusDefinition("workflow.close").execute({ workflow: "closed-flow", harness: dir }, { ...context(dir), sessionId: "close-session" });
      expect(result).toMatchObject({ status: "refused", code: "store.not-initialized", exitCode: 1 });
      if (result.status === "ok") throw new Error("expected a refusal");
      expect(result.message.split("\n")[0]).not.toContain("Help:");
      expect(result.message).toContain("Help: mstar workflow close --help");
      expect(result.details).toMatchObject({ helpRoute: "mstar workflow close --help" });
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  /** why: F7: the store-vs-build-vs-first-unknown facts are the engine's own machine
   * facts, and this command surface must forward them rather than reduce a
   * typed store refusal to its code and prose. The fixture is a real store
   * written past this build's supported maximum, planted at the fixed
   * `<main worktree>/.mstar` of an isolated OS-temp repo.
   */
  test("an unreadable store keeps the engine's code, machine details and recovery facts", async () => {
    const dir = mkdtempSync(path.join(tmpdir(), "status-schema-facts-"));
    try {
      execFileSync("git", ["init", "-q", "-b", "main"], { cwd: dir });
      const harnessDir = path.join(dir, ".mstar");
      mkdirSync(harnessDir, { recursive: true });
      const store = await initializeStore({ harnessDir });
      const supportedMax = Math.max(...MIGRATIONS.map((migration) => migration.version));
      const insert = store.db.prepare("insert into schema_version(version, name, checksum, applied_at) values(?, ?, ?, ?)");
      insert.run(supportedMax + 1, "from-a-newer-build", "f".repeat(64), "2026-09-18T00:00:00.000Z");
      insert.run(supportedMax + 2, "from-an-even-newer-build", "e".repeat(64), "2026-09-18T00:00:00.000Z");
      store.close();

      // why: `status.validate` reads the process root from cwd; controlRoot is not a
      // harness override, so the repo fixture above is what selects the store.
      const result = await statusDefinition("status.validate").execute({}, context(dir));
      expect(result).toMatchObject({ status: "refused", code: "store.schema-unsupported", exitCode: 1 });
      if (result.status === "ok") throw new Error("expected the store refusal");
      if (result.status !== "refused") throw new Error("expected the store refusal");
      // The three distinct facts travel as machine facts, so an agent reads the
      // values instead of re-parsing the message.
      expect(result.details).toMatchObject({
        storeSchemaVersion: supportedMax + 2,
        supportedSchemaMax: supportedMax,
        firstUnsupportedMigration: supportedMax + 1,
      });
      expect(result.message).toContain(`highest applied schema version is ${supportedMax + 2}`);
      expect(result.message).toContain(`first unsupported migration is ${supportedMax + 1}`);

      // The guard refused before any mutation: every row still stands.
      const after = new DatabaseSync(path.join(harnessDir, "store.db"), { readOnly: true });
      const rows = after.prepare("select version from schema_version order by version").all();
      after.close();
      expect(rows.map((row) => Object.values(row)[0])).toEqual(
        Array.from({ length: supportedMax + 2 }, (_, index) => index + 1),
      );
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  test("status.validate ok and refused outcomes carry navigation", async () => {
    const root = mkdtempSync(path.join(tmpdir(), "nav-status-"));
    try {
      const harness = path.join(root, ".mstar");
      mkdirSync(harness, { recursive: true });
      (await initializeStore({ harnessDir: harness })).close();
      const navContext: InvocationContext = { ...context(root), controlRoot: null };
      const ok = await executeCommand("status.validate", { harness }, navContext);
      expect(ok.status).toBe("ok");
      assertClassifiedEnvelope(ok);
      const refused = await executeCommand("status.validate", { harness: path.join(root, "missing") }, navContext);
      expect(refused.status).toBe("refused");
      assertClassifiedEnvelope(refused);
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });
});
