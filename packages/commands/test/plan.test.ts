import { execFileSync } from "node:child_process";
import { afterAll, afterEach, beforeAll, describe, expect, mock, spyOn, test } from "bun:test";
import { mkdtempSync, mkdirSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import * as nodeOs from "node:os";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import { mutateExecutionWorkflow } from "@mstar-harness/engine/application";
import { getIssue, listIssues } from "@mstar-harness/engine/application/issue";
import { initializeCollaborationStore, initializeStore, openStore, readCollaborationAuthority, resolveCollaborationLocation, storeDbPath, writeCollaborationBinding } from "@mstar-harness/engine/kernel";
import { createExecutionWorkflow, encodeExecutionSessionRef, executionContextFor, readExecutionAuthority } from "@mstar-harness/engine/workflow";
import { executeCommand, getCommandDefinitions, getCommandSchemas } from "../src/index.js";
import { completeOperation, getPlanCommandDefinitions } from "../src/families/plan.js";
import { IDENTITY_SUPPLIES } from "../src/identity-supplies.js";
import type { CommandEnvelope } from "../src/types.js";
import { planFrontMatter } from "../../engine/src/plan-frontmatter.test-support.js";

const roots: string[] = [];
afterEach(() => {
  for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true });
});

const HOME_ROOT = mkdtempSync(path.join(os.tmpdir(), "plan-command-home-"));
let homeSpy: { mockRestore(): void } | undefined;
beforeAll(() => {
  homeSpy = spyOn(nodeOs, "homedir").mockImplementation(() => HOME_ROOT);
});
afterAll(() => {
  homeSpy?.mockRestore();
  rmSync(HOME_ROOT, { recursive: true, force: true });
});

function fixture() {
  const root = mkdtempSync(path.join(os.tmpdir(), "plan-command-"));
  roots.push(root);
  execFileSync("git", ["init", "-q", "-b", "main"], { cwd: root });
  execFileSync("git", ["-c", "user.email=t@t", "-c", "user.name=t", "commit", "-q", "--allow-empty", "-m", "init"], { cwd: root });
  const harness = path.join(root, ".mstar");
  const workflow = "wf-plan";
  const plan = "plan-a";
  const workflowDir = path.join(harness, "workflows", workflow);
  mkdirSync(workflowDir, { recursive: true });
  mkdirSync(path.join(harness, "plans"), { recursive: true });
  writeFileSync(path.join(harness, "plans", `${plan}.md`), planFrontMatter(plan, "# Plan A\n"));
  writeFileSync(path.join(harness, "status.json"), JSON.stringify({
    version: 2,
    updated_at: "2026-09-26T00:00:00Z",
    workflows: [{ id: workflow, status: "running", type: "iteration", started_at: "2026-09-26T00:00:00Z", dir: `workflows/${workflow}` }],
  }));
  writeFileSync(path.join(workflowDir, "snapshot.json"), JSON.stringify({
    schema_version: 1,
    id: workflow,
    type: "iteration",
    status: "running",
    started_at: "2026-09-26T00:00:00Z",
    updated_at: "2026-09-26T00:00:00Z",
    plans: [{ id: plan, plan_id: plan, title: "Plan A", file: `plans/${plan}.md`, status: "Todo", metadata: { project_id: "_default" } }],
  }));
  return { root, harness, workflow, plan };
}
function activeFixture() {
  const root = mkdtempSync(path.join(os.tmpdir(), "plan-active-command-"));
  roots.push(root);
  execFileSync("git", ["init", "-q", "-b", "main"], { cwd: root });
  execFileSync("git", ["-c", "user.email=t@t", "-c", "user.name=t", "commit", "-q", "--allow-empty", "-m", "init"], { cwd: root });
  const harness = path.join(root, ".mstar");
  mkdirSync(harness, { recursive: true });
  return { root, harness, workflow: "wf-plan", plan: "plan-a" };
}

function context(cwd: string, sessionId?: string): InvocationContext {
  return {
    cwd,
    controlRoot: null,
    ...(sessionId === undefined ? {} : { sessionId }),
    versions: { engine: null, cli: null, plugin: null, host: null, platform: null },
    signal: new AbortController().signal,
    effects: {
      async readInput() { return ""; },
      async spawn() { throw new Error("plan commands must not spawn a process"); },
      async startDashboard() { throw new Error("dashboard is unavailable in this test"); },
      async openBrowser() { throw new Error("browser is unavailable in this test"); },
    },
  };
}

function definition(id: string) {
  const found = getPlanCommandDefinitions().find((entry) => entry.id === id);
  if (found === undefined) throw new Error(`Missing command definition: ${id}`);
  return found;
}

function workflowTokenOf(created: { data: unknown }): ExecutionToken {
  const data = created.data;
  if (data === null || typeof data !== "object" || !("workflows" in data) || !Array.isArray(data.workflows)) {
    throw new Error("createExecutionWorkflow returned no workflows array");
  }
  const [workflow] = data.workflows;
  if (workflow === null || typeof workflow !== "object" || !("workflowToken" in workflow)) {
    throw new Error("createExecutionWorkflow returned no workflow token");
  }
  return workflow.workflowToken as ExecutionToken;
}

/** The plan row inside a `plan.show` ExecutionRead envelope, narrowed at runtime. */
function planRowOf(envelope: { status: string; data: unknown }): { id: string } {
  if (envelope.status !== "ok" || envelope.data === null || typeof envelope.data !== "object" || !("data" in envelope.data)) {
    throw new Error("plan.show returned no ExecutionRead payload");
  }
  const read = envelope.data.data;
  if (read === null || typeof read !== "object" || !("plan" in read) || read.plan === null || typeof read.plan !== "object" || !("id" in read.plan)) {
    throw new Error("plan.show returned no plan row");
  }
  return read.plan as { id: string };
}

const NAVIGATION_STATUSES = ["Todo", "InProgress", "Blocked", "InReview", "Done"] as const;
type NavigationStatus = (typeof NAVIGATION_STATUSES)[number];
const navigationRowId = (status: NavigationStatus) => `row-${status.toLowerCase()}`;

/** One plan row per status a plan admits; see packages/engine/src/domains/workflow/coordination-transitions.ts (PROGRESS_TRANSITIONS). */
async function navigationWorld() {
  const data = activeFixture();
  const storeContext = { harnessDir: data.harness };
  (await initializeStore(storeContext)).close();
  const initialized = await readExecutionAuthority(storeContext);
  const identity = { source: "local" as const, sessionId: "coordinator-a", workflowId: data.workflow, role: "coordinator" as const };
  const created = await createExecutionWorkflow(executionContextFor(storeContext, identity), {
    entry: { id: data.workflow, type: "iteration", status: "running", started_at: "2026-09-26T00:00:00Z", dir: `workflows/${data.workflow}` } as never,
    snapshot: {
      schema_version: 1, id: data.workflow, type: "iteration", status: "running",
      started_at: "2026-09-26T00:00:00Z", updated_at: "2026-09-26T00:00:00Z", branch: { base: "main" },
      plans: NAVIGATION_STATUSES.map((status) => {
        const id = navigationRowId(status);
        return { id, plan_id: id, title: status, file: `plans/${id}.md`, status, metadata: { project_id: "_default" } };
      }),
    } as never,
    expected: initialized.token,
    operationId: "create-navigation-world",
  });
  const ctx = { ...context(data.root, "coordinator-a"), controlRoot: data.harness };
  const bindInput = { workflow: data.workflow, harness: data.harness, expect: workflowTokenOf(created), operation: "bind-navigation" };
  const bound = await definition("plan.bind").execute(bindInput as never, ctx);
  if (bound.status !== "ok") throw new Error(`fixture: navigation bind failed: ${JSON.stringify(bound)}`);
  return { ...data, storeContext, identity, created, ctx, bindInput, bound };
}

/** A single-row report-only workflow; see packages/engine/src/domains/workflow/workflow.ts (isStandaloneReportOnlyWorkflow). */
async function reportOnlyWorld(status: "Todo" | "Done") {
  const data = activeFixture();
  execFileSync("git", ["remote", "add", "origin", `https://github.com/acme/report-only-${status.toLowerCase()}.git`], { cwd: data.root });
  execFileSync("git", ["config", `url.${data.root}.insteadOf`, `https://github.com/acme/report-only-${status.toLowerCase()}.git`], { cwd: data.root });
  writeFileSync(path.join(data.root, ".mstarc"), "[collaboration]\nmode=local\n");
  const storeContext = { harnessDir: data.harness };
  (await initializeStore(storeContext)).close();
  const location = resolveCollaborationLocation(storeContext);
  await initializeCollaborationStore(location);
  const collaborationDb = new DatabaseSync(location.dbPath);
  try {
    collaborationDb.prepare("update collaboration_meta set authority_state = 'active', activated_at = ? where id = 1").run(new Date().toISOString());
  } finally {
    collaborationDb.close();
  }
  writeCollaborationBinding(storeContext, await readCollaborationAuthority(storeContext));
  const initialized = await readExecutionAuthority(storeContext);
  const identity = { source: "local" as const, sessionId: "coordinator-a", workflowId: data.workflow, role: "coordinator" as const };
  const plan = navigationRowId(status);
  const planDir = path.join(data.harness, "plans");
  mkdirSync(planDir, { recursive: true });
  const evidencePath = (name: string) => {
    const file = path.join(planDir, name);
    writeFileSync(file, `${name}\n`);
    return file;
  };
  const created = await createExecutionWorkflow(executionContextFor(storeContext, identity), {
    entry: { id: data.workflow, type: "plan", status: "running", started_at: "2026-09-26T00:00:00Z", dir: `workflows/${data.workflow}` } as never,
    snapshot: {
      schema_version: 1, id: data.workflow, type: "plan", status: "running",
      started_at: "2026-09-26T00:00:00Z", updated_at: "2026-09-26T00:00:00Z",
      delivery_kind: "verification/report-only",
      completion_policy: "acceptance report at .mstar/plans/acceptance.md",
      plans: [{ id: plan, plan_id: plan, title: "Report plan", file: `plans/${plan}.md`, status, metadata: { project_id: "_default" } }],
    } as never,
    expected: initialized.token,
    operationId: `create-report-${status.toLowerCase()}`,
  });
  const ctx = { ...context(data.root, "coordinator-a"), controlRoot: data.harness };
  const bound = await definition("plan.bind").execute(
    { workflow: data.workflow, harness: data.harness, expect: workflowTokenOf(created), operation: `bind-report-${status.toLowerCase()}` } as never,
    ctx,
  );
  if (bound.status !== "ok") throw new Error(`fixture: report-only bind failed: ${JSON.stringify(bound)}`);
  return {
    harness: data.harness,
    workflow: data.workflow,
    plan,
    ctx,
    evidence: {
      qc: { decision: "Approve", reports: [evidencePath("qc-report.md")], consolidated: evidencePath("qc-consolidated.md") },
      acceptance: { gate: "pm-acceptance", decision: "pass", report: evidencePath("acceptance.md") },
    },
  };
}

type NavigationRow = {
  command: string;
  scenario: string;
  /** Named reason a branch has no lawful argv step; see docs/adr/implemented/architecture/2026-12-01-engine-output-as-agent-navigation.md. */
  noNextReason?: string;
  run: () => Promise<CommandEnvelope<unknown>>;
  assert?: (envelope: CommandEnvelope<unknown>) => void;
};

describe("plan command family", () => {
  test("only plan.prepare publishes the keep-claim flag pair", () => {
    // see packages/commands/src/families/plan.ts (P1 input narrowing) — each
    // verb publishes exactly the fields its handler consumes.
    const pair = ["--protect-worktree-path <value>", "--unprotect-worktree-path <value>"];
    for (const planDefinition of getPlanCommandDefinitions()) {
      const verb = planDefinition.cli.path[1];
      if (verb !== "prepare" && verb !== "progress") continue;
      const options = planDefinition.cli.options.filter((option) => pair.includes(option.flags));
      expect(options, verb).toHaveLength(verb === "prepare" ? 2 : 0);
    }
  });

  test("a plan verb that does not consume a keep-claim flag refuses it and names prepare", async () => {
    const world = activeFixture();
    const refused = await definition("plan.show").execute(
      { workflow: world.workflow, plan: world.plan, protectWorktreePath: path.join(world.root, "keep") },
      context(world.root, "coordinator-a"),
    );
    expect(refused).toMatchObject({ status: "usage", code: "command.invalid-input", exitCode: 2 });
    expect(refused.message).toContain("--protect-worktree-path");
    expect(refused.message).toContain("only plan prepare consumes it");
    expect(refused.details?.recovery ?? "").toContain("mstar plan prepare --workflow <workflow-id> --plan <plan-id> --protect-worktree-path");
  });

  test("plan.complete publishes a lossless engine-compatible evidence shape", () => {
    const definition = getCommandDefinitions().find(({ id }) => id === "plan.complete");
    const contract = getCommandSchemas(getCommandDefinitions()).find(({ id }) => id === "plan.complete");
    if (definition === undefined || contract === undefined) throw new Error("missing plan.complete contract");
    const valid = {
      workflow: "wf-plan",
      plan: "plan-a",
      evidence: {
        evidence_paths: ["/repo/.mstar/plans/plan-a.md"],
        qc: { decision: "Approve", reports: ["qc.md"], consolidated: "qc-consolidated.md", extraEngineField: true },
        acceptance: { gate: "pm-acceptance", decision: "pass", report: "acceptance.md", extraEngineField: true },
        extraEngineField: true,
      },
    };
    const parsed = definition.input.safeParse(valid);
    expect(parsed.success).toBe(true);
    if (parsed.success) {
      expect((parsed.data.evidence as Record<string, unknown>).evidence_paths).toEqual(valid.evidence.evidence_paths);
      expect((parsed.data.evidence as Record<string, unknown>).extraEngineField).toBe(true);
    }
    expect(definition.input.safeParse({
      ...valid,
      evidence: { ...valid.evidence, qc: { ...valid.evidence.qc, reports: [] } },
    }).success).toBe(false);
    expect(definition.input.safeParse({ ...valid, evidence: { qc: {}, acceptance: {} } }).success).toBe(false);
    expect(contract.input.properties).toHaveProperty("evidence");
    expect(contract.payloadSchemas.evidence).toBeDefined();

    for (const verb of ["progress", "issue-add", "issue-close"] as const) {
      expect(getPlanCommandDefinitions().find(({ id }) => id === `plan.${verb}`)?.payloads).toBeDefined();
    }
  });

  test("plan family payload decode rejects malformed fields with accurate paths", () => {
    const planProgress = definition("plan.progress");
    const malformed = planProgress.input.safeParse({ progress: "not-an-object" });
    expect(malformed.success).toBe(false);
    if (!malformed.success) expect(malformed.error.issues[0]?.path).toEqual(["progress"]);
  });

  test("plan.progress refuses a free-text value with a recovery naming the object shape", async () => {
    const refused = await definition("plan.progress").execute(
      { workflow: "wf-plan", plan: "plan-a", progress: "started the work" } as never,
      context(os.tmpdir(), "coordinator-a"),
    );
    expect(refused).toMatchObject({ status: "usage", code: "command.invalid-input", exitCode: 2 });
    expect(recoveryOf(refused)).toContain("JSON progress object (status, summary, evidence_paths)");
    expect(recoveryOf(refused)).toContain("mstar plan progress --workflow <workflow-id> --plan <plan-id> --progress '<json-progress-object>'");
  });

  test("bind requires runtime identity; the active route binds, reports progress and cannot bypass completion", async () => {
    const data = activeFixture();
    const bindDefinition = definition("plan.bind");

    // Identity and addressing are validated before any route work.
    const suppliedOnly = await bindDefinition.execute({ workflow: data.workflow, harness: data.harness, sessionId: "caller-chosen" } as never, context(data.root));
    expect(suppliedOnly).toMatchObject({ status: "usage", code: "command.invalid-input" });
    const rejectedPlanBind = await bindDefinition.execute({ workflow: data.workflow, plan: data.plan, harness: data.harness } as never, context(data.root, "runtime-coordinator"));
    expect(rejectedPlanBind).toMatchObject({ status: "usage", code: "command.invalid-input" });
    const resumeWithoutIdentity = await bindDefinition.execute({ resumeRef: "exec-session-v1:e30", harness: data.harness } as never, context(data.root));
    expect(resumeWithoutIdentity).toMatchObject({ status: "usage", code: "command.invalid-input" });
    expect(resumeWithoutIdentity.message).toContain(IDENTITY_SUPPLIES);
    expect(recoveryOf(resumeWithoutIdentity)).toContain("mstar plan bind --resume-ref <session-ref>");

    // The ACTIVE route: one active store, one running workflow, one coordinator.
    const storeContext = { harnessDir: data.harness };
    (await initializeStore(storeContext)).close();
    const initialized = await readExecutionAuthority(storeContext);
    const identity = {
      source: "local" as const,
      sessionId: "runtime-coordinator",
      workflowId: data.workflow,
      role: "coordinator" as const,
    };
    const created = await createExecutionWorkflow(executionContextFor(storeContext, identity), {
      entry: { id: data.workflow, type: "iteration", status: "running", started_at: "2026-09-26T00:00:00Z", dir: `workflows/${data.workflow}` } as never,
      snapshot: {
        schema_version: 1,
        id: data.workflow,
        type: "iteration",
        status: "running",
        started_at: "2026-09-26T00:00:00Z",
        updated_at: "2026-09-26T00:00:00Z",
        branch: { base: "main" },
        plans: [{ id: data.plan, plan_id: data.plan, title: "Plan A", file: `plans/${data.plan}.md`, status: "Todo", metadata: { project_id: "_default" } }],
      } as never,
      expected: initialized.token,
      operationId: "create-plan-workflow",
    });
    const workflowToken = workflowTokenOf(created);
    const ctx = { ...context(data.root, "runtime-coordinator"), controlRoot: data.harness };

    const bound = await bindDefinition.execute({ workflow: data.workflow, harness: data.harness, expect: workflowToken, operation: "bind-coordinator" } as never, ctx);
    expect(bound.status).toBe("ok");

    const shown = await definition("plan.show").execute({ workflow: data.workflow, plan: data.plan } as never, ctx);
    expect(shown.status).toBe("ok");
    if (shown.status !== "ok") throw new Error(`plan show failed: ${JSON.stringify(shown)}`);
    const shownRow = planRowOf(shown);
    expect(shownRow.id).toBe(data.plan);

    const started = await definition("plan.progress").execute({ workflow: data.workflow, plan: data.plan, progress: { status: "InProgress", summary: "started", evidence_paths: [] } } as never, ctx);
    expect(started.status).toBe("ok");
    if (started.status !== "ok") throw new Error(`plan progress failed: ${JSON.stringify(started)}`);

    // The recorded completion cannot be bypassed by an unsupported transition.
    const denied = await definition("plan.progress").execute({ workflow: data.workflow, plan: data.plan, progress: { status: "Done", summary: "x", evidence_paths: [] } } as never, ctx);
    expect(denied).toMatchObject({ status: "refused", exitCode: 1 });
  });

  test("plan.bind shared admission refuses the retired execution and coordinator inputs", async () => {
    // The published contract no longer advertises the retired keys at all: a stricter
    // schema that still listed them would invite the request it refuses.
    // see packages/commands/src/families/plan.ts (bindInputSchema)
    const bindDescriptor = getCommandSchemas(getCommandDefinitions()).find(({ id }) => id === "plan.bind");
    const published = bindDescriptor?.input as { properties?: Record<string, unknown> } | undefined;
    expect(published?.properties ?? {}).not.toHaveProperty("execution");
    expect(published?.properties ?? {}).not.toHaveProperty("coordinator");
    for (const field of ["execution", "coordinator"] as const) {
      for (const value of [true, false]) {
        const envelope = await executeCommand(
          "plan.bind",
          { workflow: "wf-plan", [field]: value },
          context(os.tmpdir()),
        );
        expect(envelope, `${field}=${String(value)}`).toMatchObject({ status: "usage", code: "command.invalid-input", exitCode: 2 });
        expect(envelope.message, `${field}=${String(value)}`).toContain(field);
        const details = envelope.details as { diagnostics?: Array<Record<string, unknown>>; recovery?: string } | undefined;
        expect(details?.diagnostics ?? [], `${field}=${String(value)}`).toContainEqual(expect.objectContaining({ code: "unrecognized_keys" }));
        expect(details?.recovery ?? "", `${field}=${String(value)}`).toContain("mstar plan bind --workflow <workflow-id>");
      }
    }
  });

  test("plan bind short form: --workflow alone is the whole coordinator bind", async () => {
    const data = activeFixture();
    const storeContext = { harnessDir: data.harness };
    (await initializeStore(storeContext)).close();
    // `store init` already activated execution authority with the schema.
    const initialized = await readExecutionAuthority(storeContext);
    const identity = {
      source: "local" as const,
      sessionId: "coordinator-a",
      workflowId: data.workflow,
      role: "coordinator" as const,
    };
    await createExecutionWorkflow(executionContextFor(storeContext, identity), {
      entry: { id: data.workflow, type: "iteration", status: "running", started_at: "2026-09-26T00:00:00Z", dir: `workflows/${data.workflow}` } as never,
      snapshot: {
        schema_version: 1,
        id: data.workflow,
        type: "iteration",
        status: "running",
        started_at: "2026-09-26T00:00:00Z",
        updated_at: "2026-09-26T00:00:00Z",
        branch: { base: "main" },
        plans: [{ id: data.plan, plan_id: data.plan, title: "Plan A", file: `plans/${data.plan}.md`, status: "Todo", metadata: { project_id: "_default" } }],
      } as never,
      expected: initialized.token,
      operationId: "create-plan-workflow",
    });

    const ctx = context(data.root, "coordinator-a");

    // `--workflow` alone is the whole coordinator bind.
    // see packages/commands/src/families/plan.ts (the active bind arm)
    const short = await definition("plan.bind").execute(
      { workflow: data.workflow, harness: data.harness, operation: "bind-short" } as never,
      ctx,
    );
    expect(short.status).toBe("ok");
  });

  test("plan bind names a recovery per refusal cause", async () => {
    const data = activeFixture();
    const storeContext = { harnessDir: data.harness };
    (await initializeStore(storeContext)).close();
    const initialized = await readExecutionAuthority(storeContext);
    const identity = {
      source: "local" as const,
      sessionId: "coordinator-a",
      workflowId: data.workflow,
      role: "coordinator" as const,
    };
    const created = await createExecutionWorkflow(executionContextFor(storeContext, identity), {
      entry: { id: data.workflow, type: "iteration", status: "running", started_at: "2026-09-26T00:00:00Z", dir: `workflows/${data.workflow}` } as never,
      snapshot: {
        schema_version: 1,
        id: data.workflow,
        type: "iteration",
        status: "running",
        started_at: "2026-09-26T00:00:00Z",
        updated_at: "2026-09-26T00:00:00Z",
        branch: { base: "main" },
        plans: [{ id: data.plan, plan_id: data.plan, title: "Plan A", file: `plans/${data.plan}.md`, status: "Todo", metadata: { project_id: "_default" } }],
      } as never,
      expected: initialized.token,
      operationId: "create-plan-workflow",
    });
    const workflowToken = workflowTokenOf(created);
    const ctx = { ...context(data.root, "coordinator-a"), controlRoot: data.harness };
    const bind = {
      workflow: data.workflow,
      harness: data.harness,
      expect: workflowToken,
      operation: "bind-coordinator",
    };
    const first = await definition("plan.bind").execute(bind as never, ctx);
    expect(first.status).toBe("ok");

    const shortForm = await definition("plan.bind").execute(
      { workflow: data.workflow, harness: data.harness, operation: "bind-short-form" } as never,
      context(data.root, "coordinator-a"),
    );
    expect(shortForm.status).toBe("ok");

    const staleToken = await definition("plan.bind").execute({ ...bind, operation: "bind-stale" } as never, ctx);
    expect(staleToken).toMatchObject({ status: "refused", code: "execution.stale-token", exitCode: 1 });
    // see packages/engine/src/domains/workflow/execution-store.ts (assertExecutionToken): a stale token is repaired by re-reading.
    expect(recoveryOf(staleToken)).toContain("mstar status validate");
    expect(recoveryOf(staleToken)).toContain("--expect <current-token>");
    expect(recoveryOf(staleToken)).toContain("mstar plan bind --workflow <workflow-id>");
    expect(recoveryOf(staleToken)).not.toContain("--resume-ref");

    // see packages/engine/src/domains/workflow/execution-store.ts (readCommittedOperation): a reused id with a new request conflicts.
    const conflict = await definition("plan.bind").execute({ ...bind, expect: undefined, operation: "bind-coordinator" } as never, ctx);
    expect(conflict).toMatchObject({ status: "refused", code: "execution.operation-conflict", exitCode: 1 });
    expect(recoveryOf(conflict)).toContain("idempotency key");
    expect(recoveryOf(conflict)).toContain("--operation <new-operation-id>");
    expect(recoveryOf(conflict)).not.toContain("--resume-ref");
    expect(recoveryOf(conflict)).not.toContain("mstar session recover");

    const current = await readExecutionAuthority(storeContext, { workflowId: data.workflow });
    const live = { ...bind, expect: current.token };

    const foreignHolder = await definition("plan.bind").execute(
      { ...live, operation: "bind-foreign" } as never,
      { ...context(data.root, "coordinator-b"), controlRoot: data.harness },
    );
    expect(foreignHolder).toMatchObject({ status: "refused", code: "execution.session-unavailable", details: { holder: "coordinator-a" } });
    expect(recoveryOf(foreignHolder)).toContain("mstar session recover");
    expect(recoveryOf(foreignHolder)).toContain("--prior-session <holder-session-id>");
    // see packages/engine/src/application/execution-workflow.ts (recoverExecutionCoordinator): stop evidence precedes the recovery.
    expect(recoveryOf(foreignHolder)).toContain("stop or reload");

    const suspended = new DatabaseSync(storeDbPath(storeContext));
    try {
      suspended.prepare("update execution_sessions set state = 'suspended' where workflow_id = ?").run(data.workflow);
    } finally {
      suspended.close();
    }
    const staleRow = await definition("plan.bind").execute({ ...live, operation: "bind-suspended" } as never, ctx);
    expect(staleRow).toMatchObject({ status: "refused", code: "execution.session-unavailable", details: { row_state: "suspended" } });
    expect(recoveryOf(staleRow)).toContain("mstar session recover");
    expect(recoveryOf(staleRow)).toContain("--session-id <new-session-id>");
    expect(recoveryOf(staleRow)).toContain("mstar plan show --workflow <workflow-id> --plan <plan-id>");
    expect(recoveryOf(staleRow)).toContain("stop or reload this session");
    expect(recoveryOf(staleRow)).not.toContain("then bind");

    const foreignCreator = await definition("plan.bind").execute(
      { ...live, operation: "bind-foreign-creator" } as never,
      { ...context(data.root, "coordinator-b"), controlRoot: data.harness },
    );
    expect(foreignCreator).toMatchObject({ status: "refused", code: "execution.session-unavailable", details: { creator_session_id: "coordinator-a" } });
    expect(recoveryOf(foreignCreator)).toContain(
      'mstar session recover --workflow <workflow-id> --prior-session <holder-session-id> --reason <text> --operation <id>',
    );
    expect(recoveryOf(foreignCreator)).toContain("--session-id <new-session-id>");
    expect(recoveryOf(foreignCreator)).toContain("mstar plan show --workflow <workflow-id> --plan <plan-id>");
    expect(recoveryOf(foreignCreator)).not.toContain("then bind");
    expect(recoveryOf(foreignCreator)).not.toContain("--unowned");

    const ownerless = new DatabaseSync(storeDbPath(storeContext));
    try {
      ownerless.prepare("update execution_workflows set creator_session_id = null where workflow_id = ?").run(data.workflow);
    } finally {
      ownerless.close();
    }
    const noCreator = await definition("plan.bind").execute(
      { ...live, operation: "bind-ownerless" } as never,
      { ...context(data.root, "coordinator-b"), controlRoot: data.harness },
    );
    expect(noCreator).toMatchObject({ status: "refused", code: "execution.session-unavailable", details: { coordinator_rows: 1, holder: "coordinator-a" } });
    expect(recoveryOf(noCreator)).toContain(
      'mstar session recover --workflow <workflow-id> --prior-session <holder-session-id> --reason <text> --operation <id>',
    );
    expect(recoveryOf(noCreator)).toContain("--session-id <new-session-id>");
    expect(recoveryOf(noCreator)).not.toContain("--unowned");

    const rowless = new DatabaseSync(storeDbPath(storeContext));
    try {
      rowless.prepare("delete from execution_sessions where workflow_id = ?").run(data.workflow);
      rowless.prepare("update execution_workflows set creator_session_id = 'coordinator-z' where workflow_id = ?").run(data.workflow);
    } finally {
      rowless.close();
    }
    const rowlessCreator = await definition("plan.bind").execute(
      { ...live, operation: "bind-rowless-creator" } as never,
      { ...context(data.root, "coordinator-b"), controlRoot: data.harness },
    );
    expect(rowlessCreator).toMatchObject({ status: "refused", code: "execution.session-unavailable", details: { creator_session_id: "coordinator-z" } });
    expect(rowlessCreator.details).not.toHaveProperty("holder");
    expect(recoveryOf(rowlessCreator)).toContain(
      "mstar session recover --workflow <workflow-id> --unowned --reason <text> --operation <id>",
    );
    expect(recoveryOf(rowlessCreator)).toContain("--session-id <new-session-id>");
    expect(rowlessCreator.next?.[0]).toContain("--unowned");
    expect(rowlessCreator.next?.[0]).not.toContain("--prior-session");
  });

  test("plan bind names the lifecycle repair for a terminated workflow", async () => {
    for (const status of ["paused", "stopped"] as const) {
      const data = activeFixture();
      const storeContext = { harnessDir: data.harness };
      (await initializeStore(storeContext)).close();
      const initialized = await readExecutionAuthority(storeContext);
      const identity = { source: "local" as const, sessionId: "coordinator-a", workflowId: data.workflow, role: "coordinator" as const };
      const created = await createExecutionWorkflow(executionContextFor(storeContext, identity), {
        entry: { id: data.workflow, type: "iteration", status: "running", started_at: "2026-09-26T00:00:00Z", dir: `workflows/${data.workflow}` } as never,
        snapshot: {
          schema_version: 1,
          id: data.workflow,
          type: "iteration",
          status: "running",
          started_at: "2026-09-26T00:00:00Z",
          updated_at: "2026-09-26T00:00:00Z",
          branch: { base: "main" },
          plans: [{ id: data.plan, plan_id: data.plan, title: "Plan A", file: `plans/${data.plan}.md`, status: "Todo", metadata: { project_id: "_default" } }],
        } as never,
        expected: initialized.token,
        operationId: "create-lifecycle-workflow",
      });
      const ctx = { ...context(data.root, "coordinator-a"), controlRoot: data.harness };
      const bound = await definition("plan.bind").execute(
        { workflow: data.workflow, harness: data.harness, expect: workflowTokenOf(created), operation: "bind-lifecycle" } as never,
        ctx,
      );
      if (bound.status !== "ok") throw new Error(`fixture: bind failed: ${JSON.stringify(bound)}`);
      await mutateExecutionWorkflow(executionContextFor(storeContext, identity), {
        workflowId: data.workflow,
        expected: (await readExecutionAuthority(storeContext, { workflowId: data.workflow })).token,
        operationId: `lifecycle-${status}`,
        operation: { kind: "lifecycle", status, reason: "fixture lifecycle" },
      });
      const refused = await definition("plan.bind").execute(
        { workflow: data.workflow, harness: data.harness, operation: "bind-terminal" } as never,
        ctx,
      );
      expect(refused, status).toMatchObject({ status: "refused", code: "coordination.invalid-transition", details: { status } });
      expect(recoveryOf(refused), status).toContain(
        status === "paused"
          ? "mstar workflow lifecycle --workflow <workflow-id> --status running"
          : "mstar workflow reopen --workflow <workflow-id> --reason <text>",
      );
      expect(recoveryOf(refused), status).not.toContain("mstar plan bind");
      expect(refused.next?.[0]?.join(" "), status).not.toContain("mstar plan show");
      expect(refused.next?.[0]?.join(" "), status).not.toContain("mstar plan bind");
      expect(refused.next?.[0]?.slice(0, 2), status).toEqual(["mstar", "workflow"]);
    }
  });

  test("plan bind forwards an omitted --expect so an identical retry replays", async () => {
    const data = activeFixture();
    const storeContext = { harnessDir: data.harness };
    (await initializeStore(storeContext)).close();
    const initialized = await readExecutionAuthority(storeContext);
    const identity = { source: "local" as const, sessionId: "coordinator-a", workflowId: data.workflow, role: "coordinator" as const };
    await createExecutionWorkflow(executionContextFor(storeContext, identity), {
      entry: { id: data.workflow, type: "iteration", status: "running", started_at: "2026-09-26T00:00:00Z", dir: `workflows/${data.workflow}` } as never,
      snapshot: {
        schema_version: 1,
        id: data.workflow,
        type: "iteration",
        status: "running",
        started_at: "2026-09-26T00:00:00Z",
        updated_at: "2026-09-26T00:00:00Z",
        branch: { base: "main" },
        plans: [{ id: data.plan, plan_id: data.plan, title: "Plan A", file: `plans/${data.plan}.md`, status: "Todo", metadata: { project_id: "_default" } }],
      } as never,
      expected: initialized.token,
      operationId: "create-omitted-bind",
    });
    const ctx = { ...context(data.root, "coordinator-a"), controlRoot: data.harness };
    const argv = { workflow: data.workflow, harness: data.harness, operation: "bind-omitted" } as never;
    const first = await definition("plan.bind").execute(argv, ctx);
    expect(first.status).toBe("ok");
    const retried = await definition("plan.bind").execute(argv, ctx);
    expect(retried).toMatchObject({ status: "ok" });
    if (retried.status !== "ok") throw new Error(`unreachable: ${JSON.stringify(retried)}`);
    const receipt = retried.data;
    expect(receipt !== null && typeof receipt === "object" && "replayed" in receipt ? receipt.replayed : undefined).toBe(true);
  });

  test("plan.bind ok carries next, whose first entry is the row read", async () => {
    const data = activeFixture();
    const storeContext = { harnessDir: data.harness };
    (await initializeStore(storeContext)).close();
    const initialized = await readExecutionAuthority(storeContext);
    const identity = { source: "local" as const, sessionId: "coordinator-a", workflowId: data.workflow, role: "coordinator" as const };
    const created = await createExecutionWorkflow(executionContextFor(storeContext, identity), {
      entry: { id: data.workflow, type: "iteration", status: "running", started_at: "2026-09-26T00:00:00Z", dir: `workflows/${data.workflow}` } as never,
      snapshot: {
        schema_version: 1, id: data.workflow, type: "iteration", status: "running",
        started_at: "2026-09-26T00:00:00Z", updated_at: "2026-09-26T00:00:00Z", branch: { base: "main" },
        plans: [{ id: data.plan, plan_id: data.plan, title: "Plan A", file: `plans/${data.plan}.md`, status: "Todo", metadata: { project_id: "_default" } }],
      } as never,
      expected: initialized.token,
      operationId: "create-bind-next",
    });
    const ctx = { ...context(data.root, "coordinator-a"), controlRoot: data.harness };
    const argv = { workflow: data.workflow, harness: data.harness, expect: workflowTokenOf(created), operation: "bind-next" } as never;
    const bound = await definition("plan.bind").execute(argv, ctx);
    expect(bound.status).toBe("ok");
    if (bound.status !== "ok") throw new Error(`bind failed: ${JSON.stringify(bound)}`);
    expect(bound.next?.[0]?.slice(0, 5)).toEqual(["mstar", "plan", "show", "--workflow", data.workflow]);
    expect(bound.next?.[0]).toContain("--plan");

    const repeated = await definition("plan.bind").execute(argv, ctx);
    expect(repeated.status).toBe("ok");
    if (repeated.status !== "ok") throw new Error(`repeat bind failed: ${JSON.stringify(repeated)}`);
    expect(repeated.next).toEqual(bound.next);
  });

  test("plan.bind's foreign-holder refusal carries next naming session recover", async () => {
    const data = activeFixture();
    const storeContext = { harnessDir: data.harness };
    (await initializeStore(storeContext)).close();
    const initialized = await readExecutionAuthority(storeContext);
    const identity = { source: "local" as const, sessionId: "coordinator-a", workflowId: data.workflow, role: "coordinator" as const };
    const created = await createExecutionWorkflow(executionContextFor(storeContext, identity), {
      entry: { id: data.workflow, type: "iteration", status: "running", started_at: "2026-09-26T00:00:00Z", dir: `workflows/${data.workflow}` } as never,
      snapshot: {
        schema_version: 1, id: data.workflow, type: "iteration", status: "running",
        started_at: "2026-09-26T00:00:00Z", updated_at: "2026-09-26T00:00:00Z", branch: { base: "main" },
        plans: [{ id: data.plan, plan_id: data.plan, title: "Plan A", file: `plans/${data.plan}.md`, status: "Todo", metadata: { project_id: "_default" } }],
      } as never,
      expected: initialized.token,
      operationId: "create-foreign-next",
    });
    const token = workflowTokenOf(created);
    const ctxA = { ...context(data.root, "coordinator-a"), controlRoot: data.harness };
    expect((await definition("plan.bind").execute({ workflow: data.workflow, harness: data.harness, expect: token, operation: "bind-owner" } as never, ctxA)).status).toBe("ok");
    const current = await readExecutionAuthority(storeContext, { workflowId: data.workflow });
    const foreign = await definition("plan.bind").execute(
      { workflow: data.workflow, harness: data.harness, expect: current.token, operation: "bind-foreign-next" } as never,
      { ...context(data.root, "coordinator-b"), controlRoot: data.harness },
    );
    expect(foreign).toMatchObject({ status: "refused", code: "execution.session-unavailable", details: { holder: "coordinator-a" } });
    expect(foreign.next?.[0]?.slice(0, 3)).toEqual(["mstar", "session", "recover"]);
    expect(foreign.next?.[0]).toContain("coordinator-a");
    expect(foreign.next?.[0]).toContain("--prior-session");
    expect(foreign.next?.[0]).not.toContain("--unowned");
    expect(foreign.message).toContain("\nRecovery: ");
    expect(foreign.message.trimEnd().split("\n").at(-1)).toContain("mstar session recover");
  });

  test("resuming a revoked reference names the row recovery, never an ownerless claim", async () => {
    const data = activeFixture();
    const storeContext = { harnessDir: data.harness };
    (await initializeStore(storeContext)).close();
    const initialized = await readExecutionAuthority(storeContext);
    const identity = { source: "local" as const, sessionId: "coordinator-a", workflowId: data.workflow, role: "coordinator" as const };
    const created = await createExecutionWorkflow(executionContextFor(storeContext, identity), {
      entry: { id: data.workflow, type: "iteration", status: "running", started_at: "2026-09-26T00:00:00Z", dir: `workflows/${data.workflow}` } as never,
      snapshot: {
        schema_version: 1, id: data.workflow, type: "iteration", status: "running",
        started_at: "2026-09-26T00:00:00Z", updated_at: "2026-09-26T00:00:00Z", branch: { base: "main" },
        plans: [{ id: data.plan, plan_id: data.plan, title: "Plan A", file: `plans/${data.plan}.md`, status: "Todo", metadata: { project_id: "_default" } }],
      } as never,
      expected: initialized.token,
      operationId: "create-resume-next",
    });
    const ctx = { ...context(data.root, "coordinator-a"), controlRoot: data.harness };
    const bound = await definition("plan.bind").execute(
      { workflow: data.workflow, harness: data.harness, expect: workflowTokenOf(created), operation: "bind-resume-next" } as never,
      ctx,
    );
    if (bound.status !== "ok") throw new Error(`bind failed: ${JSON.stringify(bound)}`);
    const sessionRef = encodeExecutionSessionRef((bound.data as { data: never }).data);
    // see packages/engine/src/application/execution-workflow.ts (recoverExecutionCoordinator: --prior-session names a recorded row)
    const revoked = new DatabaseSync(storeDbPath(storeContext));
    try {
      revoked.prepare("update execution_sessions set state = 'revoked' where workflow_id = ?").run(data.workflow);
    } finally {
      revoked.close();
    }
    const refused = await definition("plan.bind").execute({ resumeRef: sessionRef, harness: data.harness } as never, ctx);
    expect(refused).toMatchObject({ status: "refused", code: "execution.session-unavailable", details: { row_state: "revoked", session_id: "coordinator-a" } });
    expect(refused.next?.[0]?.slice(0, 3)).toEqual(["mstar", "session", "recover"]);
    expect(refused.next?.[0]).toEqual(expect.arrayContaining(["--prior-session", "coordinator-a", "--session-id", "<new-session-id>"]));
    expect(refused.next?.[0]).not.toContain("--unowned");
  });

  test("resuming a revoked reference while a different holder is live names that holder, never a bind", async () => {
    // A stale reference to a replaced predecessor is refused by the live holder's
    // own recovery, and the caller's flag identity is not appended a second time.
    // see packages/engine/src/application/execution-workflow.ts (recoverExecutionCoordinator)
    const data = activeFixture();
    const storeContext = { harnessDir: data.harness };
    (await initializeStore(storeContext)).close();
    const initialized = await readExecutionAuthority(storeContext);
    const identity = { source: "local" as const, sessionId: "coordinator-a", workflowId: data.workflow, role: "coordinator" as const };
    const created = await createExecutionWorkflow(executionContextFor(storeContext, identity), {
      entry: { id: data.workflow, type: "iteration", status: "running", started_at: "2026-09-26T00:00:00Z", dir: `workflows/${data.workflow}` } as never,
      snapshot: {
        schema_version: 1, id: data.workflow, type: "iteration", status: "running",
        started_at: "2026-09-26T00:00:00Z", updated_at: "2026-09-26T00:00:00Z", branch: { base: "main" },
        plans: [{ id: data.plan, plan_id: data.plan, title: "Plan A", file: `plans/${data.plan}.md`, status: "Todo", metadata: { project_id: "_default" } }],
      } as never,
      expected: initialized.token,
      operationId: "create-live-holder",
    });
    const ctx = { ...context(data.root, "coordinator-a"), controlRoot: data.harness };
    const bound = await definition("plan.bind").execute(
      { workflow: data.workflow, harness: data.harness, expect: workflowTokenOf(created), operation: "bind-live-holder" } as never,
      ctx,
    );
    if (bound.status !== "ok") throw new Error(`bind failed: ${JSON.stringify(bound)}`);
    const predecessor = encodeExecutionSessionRef((bound.data as { data: never }).data);
    // The recorded predecessor is revoked and a DIFFERENT session now holds the
    // workflow: the live holder is a fact of the store, not of this reference.
    // see packages/engine/src/domains/workflow/execution-store.ts (liveSession)
    const replaced = new DatabaseSync(storeDbPath(storeContext));
    try {
      replaced.prepare("update execution_sessions set state = 'revoked' where workflow_id = ?").run(data.workflow);
      replaced.prepare("insert into execution_sessions(workflow_id, role, session_id, epoch, revision, state, bound_at) values (?, 'coordinator', 'coordinator-b', 1, 1, 'active', ?)")
        .run(data.workflow, "2026-09-26T00:00:00Z");
    } finally {
      replaced.close();
    }
    const refused = await definition("plan.bind").execute(
      { resumeRef: predecessor, harness: data.harness } as never,
      { ...context(data.root, "coordinator-a"), controlRoot: data.harness, sessionIdSource: "flag" },
    );
    expect(refused).toMatchObject({ status: "refused", code: "execution.session-unavailable", details: { holder: "coordinator-b", row_state: "revoked" } });
    // The audited recovery names the LIVE holder, never the revoked row it replaced.
    // see packages/engine/src/application/execution-workflow.ts (recoverExecutionCoordinator)
    expect(refused.next?.[0]).toEqual(expect.arrayContaining(["--prior-session", "coordinator-b"]));
    expect(refused.next?.[0]).not.toContain("coordinator-a");
    // The recovery states its own replacement identity; the caller's flag id is not a second one.
    // see packages/commands/src/families/session.ts (session.recover --session-id)
    expect(refused.next?.[0]?.filter((arg) => arg === "--session-id")).toHaveLength(1);
  });

  test("a revoked reference beside a live holder points at that holder's own recovery", async () => {
    // The recovery replaces only the holder it NAMES, so a continuation over the
    // revoked predecessor would be refused by the live holder.
    // see packages/engine/src/application/execution-workflow.ts (recoverExecutionCoordinator)
    const data = activeFixture();
    const storeContext = { harnessDir: data.harness };
    (await initializeStore(storeContext)).close();
    const initialized = await readExecutionAuthority(storeContext);
    const identity = { source: "local" as const, sessionId: "coordinator-a", workflowId: data.workflow, role: "coordinator" as const };
    const created = await createExecutionWorkflow(executionContextFor(storeContext, identity), {
      entry: { id: data.workflow, type: "iteration", status: "running", started_at: "2026-09-26T00:00:00Z", dir: `workflows/${data.workflow}` } as never,
      snapshot: {
        schema_version: 1, id: data.workflow, type: "iteration", status: "running",
        started_at: "2026-09-26T00:00:00Z", updated_at: "2026-09-26T00:00:00Z", branch: { base: "main" },
        plans: [{ id: data.plan, plan_id: data.plan, title: "Plan A", file: `plans/${data.plan}.md`, status: "Todo", metadata: { project_id: "_default" } }],
      } as never,
      expected: initialized.token,
      operationId: "create-revoked-beside-holder",
    });
    const ctx = { ...context(data.root, "coordinator-a"), controlRoot: data.harness };
    const bound = await definition("plan.bind").execute(
      { workflow: data.workflow, harness: data.harness, expect: workflowTokenOf(created), operation: "bind-revoked-beside-holder" } as never,
      ctx,
    );
    if (bound.status !== "ok") throw new Error(`bind failed: ${JSON.stringify(bound)}`);
    const predecessor = encodeExecutionSessionRef((bound.data as { data: never }).data);
    const replaced = new DatabaseSync(storeDbPath(storeContext));
    try {
      replaced.prepare("update execution_sessions set state = 'revoked' where workflow_id = ?").run(data.workflow);
      replaced.prepare("insert into execution_sessions(workflow_id, role, session_id, epoch, revision, state, bound_at) values (?, 'coordinator', 'coordinator-b', 1, 1, 'active', ?)")
        .run(data.workflow, "2026-09-26T00:00:00Z");
    } finally {
      replaced.close();
    }
    const refused = await definition("plan.bind").execute(
      { resumeRef: predecessor, harness: data.harness } as never,
      { ...context(data.root, "coordinator-a"), controlRoot: data.harness, sessionIdSource: "flag" },
    );
    expect(refused).toMatchObject({ status: "refused", code: "execution.session-unavailable", details: { holder: "coordinator-b", row_state: "revoked" } });
    const recovery = recoveryOf(refused);
    // see packages/engine/src/domains/workflow/execution-store.ts (coordinatorRecoveryWork: the recovery names the live holder)
    expect(recovery).toContain("live holder session <holder-session-id>");
    expect(recovery).toContain("--prior-session <holder-session-id>");
    expect(recovery).toContain("--attestation <absolute-attestation.json>");
    expect(recovery).not.toContain("--unowned");
    // see packages/engine/src/application/execution-workflow.ts (the caller-supplied attestation is the stop evidence)
    expect(recovery).toContain("your attestation document is that authorization");
    expect(recovery).not.toContain("the recovery records the operator authorization");
    const read = await definition("plan.show").execute(
      { sessionRef: predecessor, plan: data.plan, harness: data.harness } as never,
      { ...context(data.root, "coordinator-a"), controlRoot: data.harness, sessionIdSource: "flag" },
    );
    expect(read).toMatchObject({ status: "refused", code: "execution.session-unavailable", details: { holder: "coordinator-b", row_state: "revoked" } });
    expect(read.next?.[0]).toEqual(expect.arrayContaining(["--prior-session", "coordinator-b"]));
    expect(read.next?.[0]).not.toContain("coordinator-a");
  });

  test("a refusal from a root outside the process cwd reads through the plan row", async () => {
    const data = activeFixture();
    const scratch = mkdtempSync(path.join(os.tmpdir(), "plan-foreign-root-"));
    roots.push(scratch);
    execFileSync("git", ["init", "-q", "-b", "main"], { cwd: scratch });
    execFileSync("git", ["-c", "user.email=t@t", "-c", "user.name=t", "commit", "-q", "--allow-empty", "-m", "init"], { cwd: scratch });
    mkdirSync(path.join(scratch, ".mstar"), { recursive: true });
    const storeContext = { harnessDir: data.harness };
    (await initializeStore(storeContext)).close();
    const initialized = await readExecutionAuthority(storeContext);
    const identity = { source: "local" as const, sessionId: "coordinator-a", workflowId: data.workflow, role: "coordinator" as const };
    const created = await createExecutionWorkflow(executionContextFor(storeContext, identity), {
      entry: { id: data.workflow, type: "iteration", status: "running", started_at: "2026-09-26T00:00:00Z", dir: `workflows/${data.workflow}` } as never,
      snapshot: {
        schema_version: 1, id: data.workflow, type: "iteration", status: "running",
        started_at: "2026-09-26T00:00:00Z", updated_at: "2026-09-26T00:00:00Z", branch: { base: "main" },
        plans: [{ id: data.plan, plan_id: data.plan, title: "Plan A", file: `plans/${data.plan}.md`, status: "Done", metadata: { project_id: "_default" } }],
      } as never,
      expected: initialized.token,
      operationId: "create-root-read",
    });
    const ctx = { ...context(scratch, "coordinator-a"), controlRoot: data.harness };
    expect((await definition("plan.bind").execute(
      { workflow: data.workflow, harness: data.harness, expect: workflowTokenOf(created), operation: "bind-root-read" } as never,
      ctx,
    )).status).toBe("ok");
    // A status read from another cwd names the addressed root explicitly.
    // see packages/commands/src/families/status.ts (status.validate --harness)
    const planRead = ["mstar", "status", "validate", "--harness", data.harness];

    const shown = await definition("plan.show").execute({ workflow: data.workflow, plan: data.plan, harness: data.harness } as never, ctx);
    expect(shown.status).toBe("ok");
    expect(shown.next).toBeUndefined();

    const prepared = await definition("plan.prepare").execute(
      { workflow: data.workflow, plan: data.plan, harness: data.harness, worktreePath: scratch, workingBranch: "main" } as never,
      ctx,
    );
    expect(prepared).toMatchObject({ status: "refused", code: "coordination.prepare-status" });
    expect(prepared.next?.[0]).toEqual(planRead);

    const wrongKind = await definition("plan.bind").execute(
      { workflow: data.workflow, harness: data.harness, expect: initialized.token, operation: "bind-wrong-kind" } as never,
      ctx,
    );
    expect(wrongKind).toMatchObject({ status: "refused", code: "execution.token-kind" });
    expect(wrongKind.next).toEqual([
      ["mstar", "status", "validate", "--harness", data.harness],
      ["mstar", "plan", "bind", "--workflow", data.workflow, "--expect", "<current-token>", "--harness", data.harness],
    ]);
  });

  test("a complete invoked through --session-ref still restates the delivery values", async () => {
    // A public call may address the workflow only through its session reference;
    // the operation-conflict retry still has to name the workflow it retries.
    // see packages/engine/src/application/execution-coordination.ts (captureCompletionWitnesses)
    const data = await residualFixture("conflict-by-session-ref");
    const authority = await readExecutionAuthority({ harnessDir: data.harness }, { workflowId: data.workflow });
    if (!("workflows" in authority.data)) throw new Error("fixture: registration produced no workflow view");
    const view = authority.data.workflows.find((entry) => entry.state.id === data.workflow);
    if (view?.coordinator === undefined || view.coordinator === null) throw new Error("fixture: coordinator never bound");
    const sessionRef = encodeExecutionSessionRef(view.coordinator);
    // see packages/engine/src/domains/workflow/execution-store.ts (readOperationReplay: the committed id conflicts before evidence is read)
    const conflicted = await definition("plan.complete").execute({
      sessionRef, plan: data.plan, harness: data.harness, operation: `create-conflict-by-session-ref`,
      evidence: { qc: { decision: "Approve", reports: [], consolidated: "x" }, acceptance: { gate: "pm-acceptance", decision: "pass", report: "y" } },
    } as never, data.ctx);
    expect(conflicted).toMatchObject({ status: "refused", code: "execution.operation-conflict" });
    const retry = conflicted.next?.[0] ?? [];
    // see packages/commands/src/families/plan.ts (retryArgv restates the resolved workflow)
    expect(retry).toEqual(expect.arrayContaining(["--workflow", data.workflow, "--plan", data.plan]));
    expect(retry).toEqual(expect.arrayContaining([
      "--delivery-base-sha", "<delivery-base-sha>", "--delivery-result-sha", "<delivery-result-sha>", "--delivery-layer-ref", "<delivery-layer-ref>",
    ]));
  });

  test("a completion conflict on the integration route restates the delivery values it omitted", async () => {
    // The route is read from the authority, not from the refused request: a
    // receipt-first conflict returns before the missing-pair refusal, and the
    // retry must still state the performed merge.
    // see packages/engine/src/application/execution-coordination.ts (captureCompletionWitnesses)
    const data = await residualFixture("conflict-integration-route");
    // The fixture's own creation id is committed for a different request, so this
    // completion conflicts on the READ route before any evidence is consulted.
    // see packages/engine/src/domains/workflow/execution-store.ts (readOperationReplay)
    const conflicted = await definition("plan.complete").execute({
      workflow: data.workflow, plan: data.plan, harness: data.harness, operation: "create-conflict-integration-route",
      evidence: { qc: { decision: "Approve", reports: [], consolidated: "x" }, acceptance: { gate: "pm-acceptance", decision: "pass", report: "y" } },
    } as never, data.ctx);
    expect(conflicted).toMatchObject({ status: "refused", code: "execution.operation-conflict" });
    expect(conflicted.next?.[0]).toEqual(expect.arrayContaining([
      "--delivery-base-sha", "<delivery-base-sha>", "--delivery-result-sha", "<delivery-result-sha>", "--delivery-layer-ref", "<delivery-layer-ref>",
    ]));
  });

  test("a continuation restates a flag-supplied identity and the named harness", async () => {
    const data = activeFixture();
    const storeContext = { harnessDir: data.harness };
    (await initializeStore(storeContext)).close();
    const initialized = await readExecutionAuthority(storeContext);
    const identity = { source: "local" as const, sessionId: "coordinator-a", workflowId: data.workflow, role: "coordinator" as const };
    const created = await createExecutionWorkflow(executionContextFor(storeContext, identity), {
      entry: { id: data.workflow, type: "iteration", status: "running", started_at: "2026-09-26T00:00:00Z", dir: `workflows/${data.workflow}` } as never,
      snapshot: {
        schema_version: 1, id: data.workflow, type: "iteration", status: "running",
        started_at: "2026-09-26T00:00:00Z", updated_at: "2026-09-26T00:00:00Z", branch: { base: "main" },
        plans: [{ id: data.plan, plan_id: data.plan, title: "Plan A", file: `plans/${data.plan}.md`, status: "Todo", metadata: { project_id: "_default" } }],
      } as never,
      expected: initialized.token,
      operationId: "create-flag-context",
    });
    const bound = await definition("plan.bind").execute(
      { workflow: data.workflow, harness: data.harness, expect: workflowTokenOf(created), operation: "bind-flag-context" } as never,
      { ...context(data.root, "coordinator-a"), controlRoot: data.harness, sessionIdSource: "flag" },
    );
    if (bound.status !== "ok") throw new Error(`bind failed: ${JSON.stringify(bound)}`);
    expect(bound.next?.[0]?.slice(-4)).toEqual(["--session-id", "coordinator-a", "--harness", data.harness]);

    const ambient = await definition("plan.show").execute(
      { workflow: data.workflow, plan: data.plan, harness: data.harness } as never,
      { ...context(data.root, "coordinator-a"), controlRoot: data.harness },
    );
    if (ambient.status !== "ok") throw new Error(`show failed: ${JSON.stringify(ambient)}`);
    expect(ambient.next?.[0]).not.toContain("--session-id");
  });

  test("plan.show ok carries the row's lawful next verbs", async () => {
    const data = activeFixture();
    const storeContext = { harnessDir: data.harness };
    (await initializeStore(storeContext)).close();
    const initialized = await readExecutionAuthority(storeContext);
    const identity = { source: "local" as const, sessionId: "coordinator-a", workflowId: data.workflow, role: "coordinator" as const };
    const created = await createExecutionWorkflow(executionContextFor(storeContext, identity), {
      entry: { id: data.workflow, type: "iteration", status: "running", started_at: "2026-09-26T00:00:00Z", dir: `workflows/${data.workflow}` } as never,
      snapshot: {
        schema_version: 1, id: data.workflow, type: "iteration", status: "running",
        started_at: "2026-09-26T00:00:00Z", updated_at: "2026-09-26T00:00:00Z", branch: { base: "main" },
        plans: [{ id: data.plan, plan_id: data.plan, title: "Plan A", file: `plans/${data.plan}.md`, status: "Todo", metadata: { project_id: "_default" } }],
      } as never,
      expected: initialized.token,
      operationId: "create-show-next",
    });
    const ctx = { ...context(data.root, "coordinator-a"), controlRoot: data.harness };
    expect((await definition("plan.bind").execute({ workflow: data.workflow, harness: data.harness, expect: workflowTokenOf(created), operation: "bind-show-next" } as never, ctx)).status).toBe("ok");
    const shown = await definition("plan.show").execute({ workflow: data.workflow, plan: data.plan } as never, ctx);
    expect(shown.status).toBe("ok");
    if (shown.status !== "ok") throw new Error(`show failed: ${JSON.stringify(shown)}`);
    expect(shown.next?.[0]?.slice(0, 3)).toEqual(["mstar", "plan", "progress"]);
    expect(shown.next?.[0]).toEqual(expect.arrayContaining(["--workflow", data.workflow, "--plan", data.plan]));

    const again = await definition("plan.show").execute({ workflow: data.workflow, plan: data.plan } as never, ctx);
    expect(again.status).toBe("ok");
    if (again.status !== "ok") throw new Error(`second show failed: ${JSON.stringify(again)}`);
    expect(again.next).toEqual(shown.next);
  });

  test("a receipt whose row reached InReview names the completion as next", async () => {
    const data = activeFixture();
    const storeContext = { harnessDir: data.harness };
    (await initializeStore(storeContext)).close();
    const initialized = await readExecutionAuthority(storeContext);
    const identity = { source: "local" as const, sessionId: "coordinator-a", workflowId: data.workflow, role: "coordinator" as const };
    const created = await createExecutionWorkflow(executionContextFor(storeContext, identity), {
      entry: { id: data.workflow, type: "iteration", status: "running", started_at: "2026-09-26T00:00:00Z", dir: `workflows/${data.workflow}` } as never,
      snapshot: {
        schema_version: 1, id: data.workflow, type: "iteration", status: "running",
        started_at: "2026-09-26T00:00:00Z", updated_at: "2026-09-26T00:00:00Z", branch: { base: "main" },
        plans: [{ id: data.plan, plan_id: data.plan, title: "Plan A", file: `plans/${data.plan}.md`, status: "Todo", metadata: { project_id: "_default" } }],
      } as never,
      expected: initialized.token,
      operationId: "create-review-next",
    });
    const ctx = { ...context(data.root, "coordinator-a"), controlRoot: data.harness };
    expect((await definition("plan.bind").execute({ workflow: data.workflow, harness: data.harness, expect: workflowTokenOf(created), operation: "bind-review-next" } as never, ctx)).status).toBe("ok");
    const started = await definition("plan.progress").execute({ workflow: data.workflow, plan: data.plan, progress: { status: "InProgress", summary: "started", evidence_paths: [] } } as never, ctx);
    expect(started.status).toBe("ok");
    if (started.status !== "ok") throw new Error(`progress failed: ${JSON.stringify(started)}`);
    expect(started.next?.[0]?.slice(0, 3)).toEqual(["mstar", "plan", "progress"]);
    const reviewed = await definition("plan.progress").execute({ workflow: data.workflow, plan: data.plan, progress: { status: "InReview", summary: "reviewed", evidence_paths: [] } } as never, ctx);
    expect(reviewed.status).toBe("ok");
    if (reviewed.status !== "ok") throw new Error(`review progress failed: ${JSON.stringify(reviewed)}`);
    expect(reviewed.next?.[0]?.slice(0, 3)).toEqual(["mstar", "plan", "complete"]);
    expect(reviewed.next?.[0]).toEqual(expect.arrayContaining(["--workflow", data.workflow, "--plan", data.plan]));
    // see packages/engine/src/application/execution-coordination.ts (deliveryRouteOf: an iteration completes on the integration route)
    expect(reviewed.next?.[0]).toEqual(expect.arrayContaining([
      "--delivery-base-sha", "<delivery-base-sha>", "--delivery-result-sha", "<delivery-result-sha>", "--delivery-layer-ref", "<delivery-layer-ref>",
    ]));
  });

  test("plan.progress's transition refusal names the row read, not the refused write", async () => {
    const data = activeFixture();
    const storeContext = { harnessDir: data.harness };
    (await initializeStore(storeContext)).close();
    const initialized = await readExecutionAuthority(storeContext);
    const identity = { source: "local" as const, sessionId: "coordinator-a", workflowId: data.workflow, role: "coordinator" as const };
    const created = await createExecutionWorkflow(executionContextFor(storeContext, identity), {
      entry: { id: data.workflow, type: "iteration", status: "running", started_at: "2026-09-26T00:00:00Z", dir: `workflows/${data.workflow}` } as never,
      snapshot: {
        schema_version: 1, id: data.workflow, type: "iteration", status: "running",
        started_at: "2026-09-26T00:00:00Z", updated_at: "2026-09-26T00:00:00Z", branch: { base: "main" },
        plans: [{ id: data.plan, plan_id: data.plan, title: "Plan A", file: `plans/${data.plan}.md`, status: "Todo", metadata: { project_id: "_default" } }],
      } as never,
      expected: initialized.token,
      operationId: "create-transition-next",
    });
    const ctx = { ...context(data.root, "coordinator-a"), controlRoot: data.harness };
    expect((await definition("plan.bind").execute({ workflow: data.workflow, harness: data.harness, expect: workflowTokenOf(created), operation: "bind-transition-next" } as never, ctx)).status).toBe("ok");
    const refused = await definition("plan.progress").execute({ workflow: data.workflow, plan: data.plan, progress: { status: "InReview", summary: "x", evidence_paths: [] } } as never, ctx);
    expect(refused).toMatchObject({ status: "refused", code: "coordination.progress-transition" });
    expect(refused.next?.[0]?.slice(0, 3)).toEqual(["mstar", "plan", "show"]);
    expect(refused.next?.[0]).not.toContain("mstar plan progress");
  });

  test("every plan navigation branch carries a top-level next or a named no-argv reason", async () => {
    const world = await navigationWorld();
    const currentToken = (await readExecutionAuthority(world.storeContext, { workflowId: world.workflow })).token;
    const unreviewed = await reportOnlyWorld("Todo");
    const completed = await reportOnlyWorld("Done");
    const residual = await residualFixture("navigation-enumeration");
    const added = await definition("plan.issue-add").execute({
      workflow: residual.workflow, plan: residual.plan, harness: residual.harness,
      operation: "navigation-critical-add", entries: [{ ...residualEntry("navigation-critical"), severity: "critical" }],
    } as never, residual.ctx);
    if (added.status !== "ok") throw new Error(`fixture: critical residual failed: ${JSON.stringify(added)}`);
    // A second open critical finding makes the continuation assertion cover ordering
    // across more than one issue-close argv.
    // see packages/commands/src/families/navigation.ts (issueCloseArgv)
    const secondAdded = await definition("plan.issue-add").execute({
      workflow: residual.workflow, plan: residual.plan, harness: residual.harness,
      operation: "navigation-critical-add-2",
      entries: [{ ...residualEntry("navigation-critical-2"), severity: "critical", rootCauseKey: "missing-guard-2", acceptanceKey: "guard-present-2" }],
    } as never, residual.ctx);
    if (secondAdded.status !== "ok") throw new Error(`fixture: second critical residual failed: ${JSON.stringify(secondAdded)}`);
    const residualStore = { harnessDir: residual.harness };
    const issues = await listIssues(residualStore, {});
    const critical = issues.items[0];
    if (critical === undefined) throw new Error("fixture: the critical residual was not captured");
    const criticalIssue = await getIssue(residualStore, critical.id);
    const absent = await residualFixture("navigation-absent", { collaboration: "absent" });
    const staged = await residualFixture("navigation-staged");
    const stagedLocation = resolveCollaborationLocation({ harnessDir: staged.harness });
    const stagedDb = new DatabaseSync(stagedLocation.dbPath);
    try {
      stagedDb.prepare("update collaboration_meta set authority_state = 'staged' where id = 1").run();
    } finally {
      stagedDb.close();
    }
    const lifecycle = await navigationWorld();
    const evidence = {
      qc: { decision: "Approve", reports: ["/tmp/qc.md"], consolidated: "/tmp/qc-consolidated.md" },
      acceptance: { gate: "pm-acceptance", decision: "pass", report: "/tmp/acceptance.md" },
    };

    const rows: NavigationRow[] = [
      {
        command: "plan.bind",
        scenario: "holder replay",
        run: () => definition("plan.bind").execute(world.bindInput as never, world.ctx),
        assert: (envelope) => {
          expect(envelope.status).toBe("ok");
          const data = envelope.status === "ok" ? envelope.data : undefined;
          expect(data !== null && typeof data === "object" && "replayed" in data ? data.replayed : undefined).toBe(true);
          expect(envelope.next).toEqual(world.bound.next);
        },
      },
      {
        command: "plan.bind",
        scenario: "foreign holder",
        run: () => definition("plan.bind").execute(
          { ...world.bindInput, expect: currentToken, operation: "bind-navigation-foreign" } as never,
          { ...context(world.root, "coordinator-b"), controlRoot: world.harness },
        ),
        assert: (envelope) => expect(envelope.next?.[0]?.slice(0, 3)).toEqual(["mstar", "session", "recover"]),
      },
      {
        command: "plan.bind",
        scenario: "stale token",
        run: () => definition("plan.bind").execute({ ...world.bindInput, operation: "bind-navigation-stale" } as never, world.ctx),
        assert: (envelope) => {
          expect(envelope).toMatchObject({ code: "execution.stale-token" });
          expect(envelope.next?.[0]).toEqual(expect.arrayContaining(["--expect", "<current-token>"]));
        },
      },
      {
        command: "plan.bind",
        scenario: "operation conflict",
        run: () => definition("plan.bind").execute({ ...world.bindInput, expect: currentToken } as never, world.ctx),
        assert: (envelope) => {
          expect(envelope).toMatchObject({ code: "execution.operation-conflict" });
          expect(envelope.next?.[0]).toEqual(expect.arrayContaining(["--operation", "<new-operation-id>"]));
        },
      },
      {
        command: "plan.show",
        scenario: "unknown plan",
        run: () => definition("plan.show").execute({ workflow: world.workflow, plan: "row-missing", harness: world.harness } as never, world.ctx),
        assert: (envelope) => {
          expect(envelope).toMatchObject({ code: "coordination.plan-not-found" });
          // A missing id is never re-read: the repair lists the rows this store holds,
          // naming the root the refused call resolved.
          // see packages/commands/src/families/plan.ts (coordination.plan-not-found)
          expect(envelope.next).toEqual([["mstar", "status", "validate", "--harness", world.harness]]);
        },
      },
      {
        command: "plan.prepare",
        scenario: "completed row",
        run: () => definition("plan.prepare").execute({
          workflow: world.workflow, plan: navigationRowId("Done"), harness: world.harness,
          worktreePath: world.root, workingBranch: "main",
        } as never, world.ctx),
        assert: (envelope) => expect(envelope).toMatchObject({ code: "coordination.prepare-status" }),
      },
      {
        command: "plan.progress",
        scenario: "forbidden transition",
        run: () => definition("plan.progress").execute({
          workflow: world.workflow, plan: navigationRowId("Todo"), harness: world.harness,
          progress: { status: "InReview", summary: "jump", evidence_paths: [] },
        } as never, world.ctx),
        assert: (envelope) => expect(envelope).toMatchObject({ code: "coordination.progress-transition" }),
      },
      {
        command: "plan.progress",
        scenario: "token from another address",
        run: () => definition("plan.progress").execute({
          workflow: world.workflow, plan: navigationRowId("Todo"), harness: world.harness,
          expect: workflowTokenOf(world.created),
          progress: { status: "InProgress", summary: "start", evidence_paths: [] },
        } as never, world.ctx),
        assert: (envelope) => {
          expect(envelope).toMatchObject({ code: "execution.token-kind" });
          expect(envelope.next?.[0]?.slice(0, 3)).toEqual(["mstar", "plan", "show"]);
        },
      },
      {
        command: "plan.complete",
        scenario: "operation conflict",
        run: () => definition("plan.complete").execute({
          workflow: world.workflow, plan: navigationRowId("Todo"), harness: world.harness,
          operation: "create-navigation-world", evidence,
        } as never, world.ctx),
        assert: (envelope) => expect(envelope).toMatchObject({ code: "execution.operation-conflict" }),
      },
      {
        command: "plan.complete",
        scenario: "unreviewed row",
        run: () => definition("plan.complete").execute({
          workflow: unreviewed.workflow, plan: unreviewed.plan, harness: unreviewed.harness,
          operation: "navigation-unreviewed-row", evidence: unreviewed.evidence,
        } as never, unreviewed.ctx),
        assert: (envelope) => {
          expect(envelope).toMatchObject({ code: "coordination.plan-status", details: { status: "Todo" } });
          expect(envelope.next?.[0]?.slice(0, 3)).toEqual(["mstar", "plan", "progress"]);
        },
      },
      {
        command: "plan.complete",
        scenario: "already completed row",
        run: () => definition("plan.complete").execute({
          workflow: completed.workflow, plan: completed.plan, harness: completed.harness,
          operation: "navigation-completed-row", evidence: completed.evidence,
        } as never, completed.ctx),
        assert: (envelope) => {
          expect(envelope).toMatchObject({ code: "coordination.plan-status", details: { status: "Done" } });
          expect(envelope.next?.[0]?.slice(0, 3)).toEqual(["mstar", "plan", "show"]);
        },
      },
      {
        command: "plan.complete",
        scenario: "open findings",
        run: () => definition("plan.complete").execute({
          workflow: residual.workflow, plan: residual.plan, harness: residual.harness,
          operation: "navigation-findings-open",
          deliveryBaseSha: "a".repeat(40), deliveryResultSha: "b".repeat(40), deliveryLayerRef: "iteration-stack/wf-plan/s01",
          evidence,
        } as never, residual.ctx),
        assert: (envelope) => {
          expect(envelope).toMatchObject({ code: "coordination.findings-open" });
          // Every open finding keeps its own close argv, in the engine's order.
          // see packages/commands/src/families/navigation.ts (issueCloseArgv)
          const details = envelope.details;
          const findings = details !== undefined && "findings" in details && Array.isArray(details.findings)
            ? details.findings
            : [];
          expect(findings.length).toBeGreaterThan(1);
          expect(findings).toContain(criticalIssue.id);
          expect(envelope.next?.map((argv) => argv[argv.indexOf("--issue") + 1])).toEqual(findings);
        },
      },
      {
        command: "plan.issue-close",
        scenario: "stale issue revision",
        run: () => definition("plan.issue-close").execute({
          workflow: residual.workflow, plan: residual.plan, harness: residual.harness,
          operation: "navigation-revision-conflict",
          issue: criticalIssue.id, disposition: "resolved", expectIssue: criticalIssue.revision + 1,
          evidence: { reason: "fixed", references: ["p-1"], alignmentRef: "qa-gate:accepted" },
        } as never, residual.ctx),
        assert: (envelope) => {
          expect(envelope).toMatchObject({ code: "issue.revision-conflict" });
          expect(envelope.next?.[0]).toEqual(expect.arrayContaining(["--id", criticalIssue.id]));
        },
      },
      {
        command: "plan.issue-add",
        scenario: "unknown plan",
        run: () => definition("plan.issue-add").execute({
          workflow: residual.workflow, plan: "row-missing", harness: residual.harness,
          operation: "navigation-unknown-plan", entries: [residualEntry("navigation-unknown-plan")],
        } as never, residual.ctx),
        assert: (envelope) => {
          expect(envelope).toMatchObject({ code: "coordination.plan-not-found" });
          // see packages/commands/src/families/plan.ts (coordination.plan-not-found)
          expect(envelope.next).toEqual([["mstar", "status", "validate", "--harness", residual.harness]]);
        },
      },
      {
        command: "plan.issue-add",
        scenario: "unavailable collaboration authority",
        run: () => definition("plan.issue-add").execute({
          workflow: absent.workflow, plan: absent.plan, harness: absent.harness,
          operation: "navigation-absent-add", entries: [residualEntry("navigation-absent")],
        } as never, absent.ctx),
        assert: (envelope) => {
          expect(envelope).toMatchObject({ code: "collaboration.not-initialized" });
          expect(envelope.next).toEqual([["mstar", "store", "upgrade", "--operator", "<name>", "--harness", absent.harness]]);
        },
      },
      {
        command: "plan.issue-add",
        scenario: "staged collaboration authority",
        run: () => definition("plan.issue-add").execute({
          workflow: staged.workflow, plan: staged.plan, harness: staged.harness,
          operation: "navigation-staged-add", entries: [residualEntry("navigation-staged")],
        } as never, staged.ctx),
        assert: (envelope) => {
      expect(envelope).toMatchObject({ code: "collaboration.not-active" });
          expect(envelope.next).toEqual([[
            "mstar", "store", "collaboration", "activate",
            "--manifest", "<absolute-manifest.json>", "--operator", "<name>",
            "--attestation", "<absolute-attestation.json>", "--harness", staged.harness,
          ]]);
        },
      },
      {
        command: "plan.progress",
        scenario: "paused workflow",
        run: async () => {
          await mutateExecutionWorkflow(executionContextFor(lifecycle.storeContext, lifecycle.identity), {
            workflowId: lifecycle.workflow,
            expected: (await readExecutionAuthority(lifecycle.storeContext, { workflowId: lifecycle.workflow })).token,
            operationId: "navigation-pause",
            operation: { kind: "lifecycle", status: "paused", reason: "navigation fixture" },
          });
          return await definition("plan.progress").execute({
            workflow: lifecycle.workflow, plan: navigationRowId("Todo"), harness: lifecycle.harness,
            progress: { status: "InProgress", summary: "start", evidence_paths: [] },
          } as never, lifecycle.ctx);
        },
        assert: (envelope) => {
          expect(envelope).toMatchObject({ code: "coordination.workflow-not-running", details: { status: "paused" } });
          expect(envelope.next?.[0]).toEqual(expect.arrayContaining(["mstar", "workflow", "lifecycle", "--status", "running"]));
        },
      },
      {
        command: "plan.progress",
        scenario: "stopped workflow",
        run: async () => {
          const lifecycleContext = executionContextFor(lifecycle.storeContext, lifecycle.identity);
          await mutateExecutionWorkflow(lifecycleContext, {
            workflowId: lifecycle.workflow,
            expected: (await readExecutionAuthority(lifecycle.storeContext, { workflowId: lifecycle.workflow })).token,
            operationId: "navigation-resume",
            operation: { kind: "lifecycle", status: "running", reason: "navigation fixture" },
          });
          await mutateExecutionWorkflow(lifecycleContext, {
            workflowId: lifecycle.workflow,
            expected: (await readExecutionAuthority(lifecycle.storeContext, { workflowId: lifecycle.workflow })).token,
            operationId: "navigation-stop",
            operation: { kind: "lifecycle", status: "stopped", reason: "navigation fixture" },
          });
          return await definition("plan.progress").execute({
            workflow: lifecycle.workflow, plan: navigationRowId("Todo"), harness: lifecycle.harness,
            progress: { status: "InProgress", summary: "start", evidence_paths: [] },
          } as never, lifecycle.ctx);
        },
        assert: (envelope) => {
          expect(envelope).toMatchObject({ code: "coordination.workflow-not-running", details: { status: "stopped" } });
          expect(envelope.next?.[0]).toEqual(expect.arrayContaining(["mstar", "workflow", "reopen"]));
        },
      },
    ];

    for (const status of NAVIGATION_STATUSES) {
      rows.push({
        command: "plan.show",
        scenario: `${status} row`,
        run: () => definition("plan.show").execute({
          workflow: world.workflow, plan: navigationRowId(status), harness: world.harness,
        } as never, world.ctx),
        ...(status === "Done"
          ? { noNextReason: "the row recorded Done, so no plan verb follows it" }
          : {
              assert: (envelope: CommandEnvelope<unknown>) => expect(envelope.next?.[0]?.slice(0, 3))
                .toEqual(status === "InReview" ? ["mstar", "plan", "complete"] : ["mstar", "plan", "progress"]),
            }),
      });
    }

    const missing: string[] = [];
    const envelopes: CommandEnvelope<unknown>[] = [];
    for (const row of rows) {
      const label = `${row.command} / ${row.scenario}`;
      const envelope = await row.run();
      envelopes.push(envelope);
      const next = envelope.next;
      if (row.noNextReason === undefined) {
        if (next === undefined || next.length === 0) missing.push(label);
        for (const argv of next ?? []) {
          expect(argv.length, label).toBeGreaterThan(0);
          expect(argv[0], label).toBe("mstar");
        }
      } else if (next !== undefined) {
        missing.push(`${label} (unexpected next: ${row.noNextReason})`);
      }
    }
    expect(missing, "plan branches without a lawful continuation").toEqual([]);
    for (const [index, row] of rows.entries()) row.assert?.(envelopes[index]!);
  });

  test("the plan token repair reads the refused row with its resolved selectors", async () => {
    const world = await navigationWorld();
    const row = navigationRowId("Todo");
    const before = await definition("plan.show").execute({ workflow: world.workflow, plan: row, harness: world.harness } as never, world.ctx);
    const currentToken = planTokenOf(before);
    const refused = await definition("plan.progress").execute({
      workflow: world.workflow, plan: row, harness: world.harness,
      expect: workflowTokenOf(world.created),
      progress: { status: "InProgress", summary: "start", evidence_paths: [] },
    } as never, world.ctx);
    expect(refused).toMatchObject({ code: "execution.token-kind" });
    const argv = refused.next?.[0] ?? [];
    // see docs/adr/implemented/architecture/2026-12-01-engine-output-as-agent-navigation.md:
    // both selectors were already resolved by the refused call, so no placeholder
    // remains for the operator to fill.
    expect(argv).toEqual(["mstar", "plan", "show", "--workflow", world.workflow, "--plan", row, "--harness", world.harness]);
    expect(argv.some((token) => token.startsWith("<"))).toBe(false);

    // see packages/commands/src/families/plan.ts (plan.show): the emitted read runs
    // unchanged and addresses the row whose token was refused, publishing the
    // current token the retry must carry.
    const options: Record<string, string> = {};
    for (let index = 2; index < argv.length; index += 1) {
      const flag = argv[index]!;
      if (!flag.startsWith("--")) continue;
      options[flag.slice(2)] = argv[index + 1]!;
      index += 1;
    }
    const read = await definition("plan.show").execute(options as never, world.ctx);
    expect(planRowOf(read).id).toBe(row);
    expect(planTokenOf(read)).toBe(currentToken);
  });

  test("a flag identity reaches only grammar-accepting continuations and activation names the absolute root", async () => {
    const absent = await residualFixture("navigation-flag-absent", { collaboration: "absent" });
    const staged = await residualFixture("navigation-flag-staged");
    const stagedLocation = resolveCollaborationLocation({ harnessDir: staged.harness });
    const stagedDb = new DatabaseSync(stagedLocation.dbPath);
    try {
      stagedDb.prepare("update collaboration_meta set authority_state = 'staged' where id = 1").run();
    } finally {
      stagedDb.close();
    }

    // see packages/commands/src/families/navigation.ts (SESSION_SELECTOR_VERBS):
    // `store upgrade` declares no session selector, so the flag-supplied identity
    // must not be copied onto it.
    const missing = await definition("plan.issue-add").execute({
      workflow: absent.workflow, plan: absent.plan, harness: absent.harness,
      operation: "navigation-flag-absent", entries: [residualEntry("navigation-flag-absent")],
    } as never, { ...absent.ctx, sessionIdSource: "flag" });
    expect(missing).toMatchObject({ code: "collaboration.not-initialized" });
    expect(missing.next).toEqual([["mstar", "store", "upgrade", "--operator", "<name>", "--harness", absent.harness]]);

    // see packages/engine/src/domains/workflow/coordination.ts (resolveProcessHarnessDir): the call
    // names no harness at all, so the activation target is the root its own cwd
    // resolves, stated absolutely for the next process.
    const activated = await definition("plan.issue-add").execute({
      workflow: staged.workflow, plan: staged.plan,
      operation: "navigation-flag-staged", entries: [residualEntry("navigation-flag-staged")],
    } as never, { ...staged.ctx, sessionIdSource: "flag" });
    expect(activated).toMatchObject({ code: "collaboration.not-active" });
    expect(activated.next).toEqual([[
      "mstar", "store", "collaboration", "activate",
      "--manifest", "<absolute-manifest.json>", "--operator", "<name>",
      "--attestation", "<absolute-attestation.json>", "--harness", realpathSync(staged.harness),
    ]]);

    // see packages/engine/src/domains/workflow/coordination.ts (resolveProcessHarnessDir): an unreadable
    // linked main worktree throws coordination.not-in-git, and that throw must stay a
    // structured refusal with a recovery, never command.internal.
    const linked = mkdtempSync(path.join(os.tmpdir(), "plan-linked-command-"));
    roots.push(linked);
    writeFileSync(path.join(linked, ".git"), "gitdir: /nonexistent-main-worktree\n");
    const unresolved = await definition("plan.issue-add").execute({
      workflow: staged.workflow, plan: staged.plan,
      operation: "navigation-unresolved-staged", entries: [residualEntry("navigation-unresolved-staged")],
    } as never, { ...staged.ctx, cwd: linked, sessionIdSource: "flag" });
    expect(unresolved.status).toBe("refused");
    expect(unresolved).toMatchObject({ code: "coordination.not-in-git", details: { cwd: linked } });
    expect(unresolved.message).toMatch(/mstar path resolve/);
  });

  test("an activation continuation survives a resolver that throws after the refusal", async () => {
    const staged = await residualFixture("navigation-guard-staged");
    const stagedLocation = resolveCollaborationLocation({ harnessDir: staged.harness });
    const stagedDb = new DatabaseSync(stagedLocation.dbPath);
    try {
      stagedDb.prepare("update collaboration_meta set authority_state = 'staged' where id = 1").run();
    } finally {
      stagedDb.close();
    }
    await installContinuationResolverProbe();
    continuationResolverThrows = true;
    continuationThrowCount = 0;
    try {
      const envelope = await definition("plan.issue-add").execute({
        workflow: staged.workflow, plan: staged.plan, harness: staged.harness,
        operation: "navigation-guard-staged", entries: [residualEntry("navigation-guard-staged")],
      } as never, staged.ctx);
      // The throw ran exactly once, so the guard is the only reason this refusal exists.
      // see packages/commands/src/families/plan.ts (collaboration.not-active)
      expect(continuationThrowCount).toBe(1);
      expect(envelope).toMatchObject({ code: "collaboration.not-active" });
      expect(recoveryOf(envelope)).toContain("mstar store upgrade --operator <name>");
      expect(envelope.next).toEqual([[
        "mstar", "store", "collaboration", "activate",
        "--manifest", "<absolute-manifest.json>", "--operator", "<name>",
        "--attestation", "<absolute-attestation.json>", "--harness", staged.harness,
      ]]);
    } finally {
      continuationResolverThrows = false;
    }
  });
});

let continuationResolverThrows = false;
let continuationThrowCount = 0;
let continuationProbeInstalled = false;
let uncodedThrowFlag = false;
/**
 * The guard's probe: every call delegates to the real resolver, and only a call made
 * from the continuation throws. The wrapper stays installed so a later test never sees
 * a partially restored module graph.
 * see packages/commands/src/families/plan.ts (collaboration.not-active)
 */
async function installContinuationResolverProbe(): Promise<void> {
  if (continuationProbeInstalled) return;
  const planEngine = await import("@mstar-harness/engine/workflow");
  const kernelEngine = await import("@mstar-harness/engine/kernel");
  const realResolve = kernelEngine.resolveProcessHarnessDir;
  const realReadPlan = planEngine.readExecutionPlan;
  mock.module("@mstar-harness/engine/workflow", () => ({
    ...planEngine,
    readExecutionPlan: (...args: Parameters<typeof realReadPlan>) => {
      // An engine read that throws an uncoded Error exercises the family's own catch.
      // see packages/commands/src/families/plan.ts (failure)
      if (uncodedThrowFlag) throw new Error("boom");
      return realReadPlan(...args);
    },
  }));
  mock.module("@mstar-harness/engine/kernel", () => ({
    ...kernelEngine,
    resolveProcessHarnessDir: (cwd?: string, harness?: string) => {
      if (continuationResolverThrows && (new Error().stack ?? "").includes("planRefusedNext")) {
        continuationThrowCount += 1;
        throw Object.assign(new Error("linked checkout"), { code: "coordination.not-in-git" });
      }
      return realResolve(cwd, harness);
    },
  }));
  continuationProbeInstalled = true;
}

function recoveryOf(envelope: { details?: unknown }): string {
  const details = envelope.details;
  if (details === null || typeof details !== "object" || !("recovery" in details)) {
    throw new Error(`refusal carries no details.recovery: ${JSON.stringify(envelope)}`);
  }
  return String(details.recovery);
}

async function residualFixture(
  name: string,
  options: { collaboration?: "active" | "absent"; earlierPlans?: readonly string[] } = {},
): Promise<{ root: string; harness: string; workflow: string; plan: string; ctx: InvocationContext }> {
  const root = mkdtempSync(path.join(os.tmpdir(), `plan-${name}-`));
  roots.push(root);
  execFileSync("git", ["init", "-q", "-b", "main"], { cwd: root });
  execFileSync("git", ["-c", "user.email=t@t", "-c", "user.name=t", "commit", "-q", "--allow-empty", "-m", "init"], { cwd: root });
  execFileSync("git", ["remote", "add", "origin", `https://github.com/acme/${name}.git`], { cwd: root });
  execFileSync("git", ["config", `url.${root}.insteadOf`, `https://github.com/acme/${name}.git`], { cwd: root });
  writeFileSync(path.join(root, ".mstarc"), "[collaboration]\nmode=local\n");
  const harness = path.join(root, ".mstar");
  mkdirSync(path.join(harness, "plans"), { recursive: true });
  const workflow = "wf-plan";
  const plan = "plan-a";
  writeFileSync(path.join(harness, "plans", `${plan}.md`), planFrontMatter(plan, "# Plan A\n"));
  const storeContext = { harnessDir: harness };
  (await initializeStore(storeContext)).close();
  if ((options.collaboration ?? "active") === "active") {
    const location = resolveCollaborationLocation(storeContext);
    await initializeCollaborationStore(location);
    const db = new DatabaseSync(location.dbPath);
    try {
      db.prepare("update collaboration_meta set authority_state = 'active', activated_at = ? where id = 1").run(new Date().toISOString());
    } finally {
      db.close();
    }
    writeCollaborationBinding(storeContext, await readCollaborationAuthority(storeContext));
  }
  const initialized = await readExecutionAuthority(storeContext);
  const identity = { source: "local" as const, sessionId: "runtime-coordinator", workflowId: workflow, role: "coordinator" as const };
  const created = await createExecutionWorkflow(executionContextFor(storeContext, identity), {
    entry: { id: workflow, type: "iteration", status: "running", started_at: "2026-09-26T00:00:00Z", dir: `workflows/${workflow}` } as never,
    snapshot: {
      schema_version: 1,
      id: workflow,
      type: "iteration",
      status: "running",
      started_at: "2026-09-26T00:00:00Z",
      updated_at: "2026-09-26T00:00:00Z",
      branch: { base: "main" },
      // see docs/adr/implemented/process/2026-11-27-iteration-layer-publication-lint.md
      plans: [
        ...(options.earlierPlans ?? []).map((id) => ({ id, plan_id: id, title: id, file: `plans/${id}.md`, status: "Done", metadata: { project_id: "_default" } })),
        { id: plan, plan_id: plan, title: "Plan A", file: `plans/${plan}.md`, status: "Todo", metadata: { project_id: "_default" } },
      ],
    } as never,
    expected: initialized.token,
    operationId: `create-${name}`,
  });
  const ctx = { ...context(root, "runtime-coordinator"), controlRoot: harness };
  const bound = await definition("plan.bind").execute(
    { workflow, harness, expect: workflowTokenOf(created), operation: `bind-${name}` } as never,
    ctx,
  );
  if (bound.status !== "ok") throw new Error(`fixture: coordinator bind failed: ${JSON.stringify(bound)}`);
  return { root, harness, workflow, plan, ctx };
}

function planTokenOf(envelope: { status: string; data: unknown }): string {
  if (envelope.status !== "ok" || envelope.data === null || typeof envelope.data !== "object" || !("token" in envelope.data)) {
    throw new Error(`plan.show returned no execution token: ${JSON.stringify(envelope)}`);
  }
  const token = envelope.data.token;
  if (typeof token !== "string") throw new Error("plan.show returned a non-string execution token");
  return token;
}

function residualEntry(occurrenceKey: string) {
  return {
    title: "residual finding",
    kind: "bug",
    severity: "high",
    impact: "the residual is unfixed",
    acceptance: "the residual is fixed",
    sourceIdentity: "qc/review.md",
    rootCauseKey: "missing-guard",
    acceptanceKey: "guard-present",
    occurrenceKey,
    sourceKind: "qc",
    location: "packages/commands/src/families/plan.ts:1",
    observedBehavior: "the finding is visible",
    evidence: ["stack: TypeError"],
    discoveredAt: "2026-09-18T10:00:00.000Z",
  };
}

describe("plan residual-add / residual-close composite commands", () => {
  test("plan.issue-add and plan.issue-close carry the cross-store composite and replay exactly", async () => {
    const data = await residualFixture("residual-add-close");
    const shown = await definition("plan.show").execute({ workflow: data.workflow, plan: data.plan, harness: data.harness } as never, data.ctx);
    const request = {
      workflow: data.workflow,
      plan: data.plan,
      harness: data.harness,
      expect: planTokenOf(shown),
      operation: "residual-add-command-1",
      entries: [residualEntry("command-event-1")],
    };
    const added = await definition("plan.issue-add").execute(request as never, data.ctx);
    expect(added.status).toBe("ok");
    if (added.status !== "ok") throw new Error(`plan.issue-add failed: ${JSON.stringify(added)}`);
    const receipt = added.data as { replayed: boolean; token: string };
    expect(receipt.replayed).toBe(false);
    expect(added.next?.[0]?.slice(0, 3)).toEqual(["mstar", "plan", "progress"]);
    expect(added.next?.[0]).not.toContain("issue-close");

    const replayed = await definition("plan.issue-add").execute(request as never, data.ctx);
    expect(replayed.status).toBe("ok");
    if (replayed.status !== "ok") throw new Error(`plan.issue-add replay failed: ${JSON.stringify(replayed)}`);
    expect((replayed.data as { replayed: boolean }).replayed).toBe(true);

    const storeContext = { harnessDir: data.harness };
    const issues = await listIssues(storeContext, {});
    expect(issues.total).toBe(1);
    const [finding] = issues.items;
    if (finding === undefined) throw new Error("fixture: the residual was not captured");
    const detail = await getIssue(storeContext, finding.id);

    const closed = await definition("plan.issue-close").execute({
      workflow: data.workflow,
      plan: data.plan,
      harness: data.harness,
      expect: receipt.token,
      operation: "residual-close-command-1",
      issue: detail.id,
      disposition: "resolved",
      expectIssue: detail.revision,
      evidence: { reason: "fixed", references: ["p-1"], alignmentRef: "qa-gate:accepted" },
    } as never, data.ctx);
    expect(closed.status).toBe("ok");
    if (closed.status !== "ok") throw new Error(`plan.issue-close failed: ${JSON.stringify(closed)}`);
    expect((await getIssue(storeContext, detail.id)).disposition).toBe("resolved");
    expect((closed.data as { replayed: boolean }).replayed).toBe(false);
  });

  test("an unavailable collaboration authority refuses the residual without reporting success and names the same-id recovery", async () => {
    const data = await residualFixture("residual-unavailable", { collaboration: "absent" });
    const shown = await definition("plan.show").execute({ workflow: data.workflow, plan: data.plan, harness: data.harness } as never, data.ctx);
    const refused = await definition("plan.issue-add").execute({
      workflow: data.workflow,
      plan: data.plan,
      harness: data.harness,
      expect: planTokenOf(shown),
      operation: "residual-unavailable-1",
      entries: [residualEntry("command-event-unavailable")],
    } as never, data.ctx);
    expect(refused.status).toBe("refused");
    expect(refused.code).toBe("collaboration.not-initialized");
    const details = refused.details;
    if (details === null || typeof details !== "object" || !("recovery" in details)) {
      throw new Error("plan.issue-add refusal carries no details.recovery");
    }
    expect(String(details.recovery)).toContain("same --operation id");
  });

  test("a coordination.layer-unpublished refusal maps to the compass-row repair, not to re-submitted evidence", async () => {
    const data = await residualFixture("layer-unpublished-recovery", { earlierPlans: ["p-earlier"] });
    // Register the compass pointer and write a compass whose `## Plans` marks an
    // EARLIER plan Done with no `## PR stack` row: the completion refuses before
    // any evidence or Git proof, so this exercises the transport mapping only.
    // see docs/adr/implemented/process/2026-11-27-iteration-layer-publication-lint.md
    const compassRef = "iterations/iter-layer/delivery-compass.md";
    const compassPath = path.join(data.harness, compassRef);
    mkdirSync(path.dirname(compassPath), { recursive: true });
    writeFileSync(compassPath, [
      "## Plans",
      "",
      "| plan_id | Name | Status | Notes |",
      "|---|---|---|---|",
      "| p-earlier | Earlier | Done | |",
      `| ${data.plan} | Plan A | InProgress | |`,
      "",
    ].join("\n"));
    const storeContext = { harnessDir: data.harness };
    const store = await openStore(storeContext, "write");
    try {
      store.db.prepare("update execution_workflows set state_json = json_set(state_json, '$.compass_ref', ?)").run(compassRef);
    } finally {
      store.close();
    }
    const refused = await definition("plan.complete").execute({
      workflow: data.workflow,
      plan: data.plan,
      harness: data.harness,
      operation: "layer-unpublished-1",
      deliveryBaseSha: "a".repeat(40),
      deliveryResultSha: "b".repeat(40),
      deliveryLayerRef: "iteration-stack/wf-test/s1",
      evidence: {
        qc: { decision: "Approve", reports: ["/tmp/qc.md"], consolidated: "/tmp/qc-consolidated.md" },
        acceptance: { gate: "pm-acceptance", decision: "pass", report: "/tmp/qa.md" },
      },
    } as never, data.ctx);
    expect(refused).toMatchObject({ status: "refused", code: "coordination.layer-unpublished" });
    // see docs/adr/implemented/process/2026-11-27-iteration-layer-publication-lint.md
    expect(refused.next).toBeUndefined();
    const details = refused.status === "refused" ? refused.details : undefined;
    const recovery = typeof details?.recovery === "string" ? details.recovery : "";
    expect(recovery).toContain("## PR stack");
    expect(recovery).toContain("retry mstar plan complete");
    // The cause is a missing RECORD, so the repair is the row, not more evidence.
    // see docs/adr/implemented/process/2026-11-27-iteration-layer-publication-lint.md
    expect(recovery).not.toContain("Delivery-route evidence");
    expect(recovery).not.toContain("mstar workflow evidence");
    // see docs/adr/implemented/process/2026-11-27-iteration-layer-publication-lint.md
    expect(recovery).toContain("--delivery-base-sha");
    expect(recovery).toContain("--delivery-result-sha");
    expect(recovery).toContain("--delivery-layer-ref");
    expect(recovery).toContain("same --operation id");
  });

  test("a complete on the integration route states the performed delivery values, and no unknown cause retries the same write", async () => {
    // An unrecognized cause's repair is whatever its refusal states; the old
    // default repeated the refused write, which only recreated the refusal.
    // see packages/engine/src/application/execution-coordination.ts (captureCompletionWitnesses)
    const data = await residualFixture("unknown-cause-next");
    const refused = await definition("plan.complete").execute({
      workflow: data.workflow,
      plan: data.plan,
      harness: data.harness,
      operation: "unknown-cause-1",
      evidence: {
        qc: { decision: "Approve", reports: ["/tmp/qc.md"], consolidated: "/tmp/qc-consolidated.md" },
        acceptance: { gate: "pm-acceptance", decision: "pass", report: "/tmp/qa.md" },
      },
    } as never, data.ctx);
    expect(refused).toMatchObject({ status: "refused", code: "coordination.invalid-input", details: { missing: "delivery" } });
    // see packages/engine/src/application/execution-coordination.ts (captureCompletionWitnesses)
    expect(refused.next?.[0]).toEqual(expect.arrayContaining([
      "mstar", "plan", "complete", "--workflow", data.workflow, "--plan", data.plan,
      "--delivery-base-sha", "<delivery-base-sha>", "--delivery-result-sha", "<delivery-result-sha>", "--delivery-layer-ref", "<delivery-layer-ref>",
    ]));
  });

  test("an uncoded plan throw publishes the classifier failure facts", async () => {
    const data = await residualFixture("uncoded-plan");
    await installContinuationResolverProbe();
    uncodedThrowFlag = true;
    let envelope;
    try {
      envelope = await definition("plan.show").execute({ workflow: data.workflow, plan: data.plan, harness: data.harness } as never, data.ctx);
    } finally {
      uncodedThrowFlag = false;
    }
    // see packages/commands/src/families/plan.ts (failure): the uncoded throw routes
    // through the same classifier the generic catch uses.
    expect(envelope).toMatchObject({
      status: "error", code: "command.internal",
      category: "internal", cause: "command.internal", commitState: "unknown", retryable: false,
    });
    expect((envelope as { diagnosticId?: string }).diagnosticId).toEqual(expect.any(String));
  });

  test("an aborted uncoded plan throw is command.cancelled with the carried commit state", async () => {
    const data = await residualFixture("aborted-plan");
    await installContinuationResolverProbe();
    uncodedThrowFlag = true;
    let envelope;
    try {
      envelope = await definition("plan.show").execute(
        { workflow: data.workflow, plan: data.plan, harness: data.harness } as never,
        { ...data.ctx, signal: AbortSignal.abort() },
      );
    } finally {
      uncodedThrowFlag = false;
    }
    // see packages/commands/src/families/plan.ts (failure): a signal alone does not
    // place the write boundary, so an uncarried state stays unknown.
    expect(envelope).toMatchObject({
      status: "error", code: "command.cancelled",
      category: "state", cause: "command.cancelled", commitState: "unknown", retryable: false, message: "cancelled",
    });
    expect((envelope as { diagnosticId?: string }).diagnosticId).toEqual(expect.any(String));
  });

  test("a missing plan lists the same store rows from another cwd with an explicit harness", async () => {
    // The refused call ran from a scratch cwd and named its store with --harness; the
    // continuation must carry that root, not the cwd's discovered store.
    // see packages/commands/src/families/plan.ts (coordination.plan-not-found)
    const world = await navigationWorld();
    const scratch = mkdtempSync(path.join(os.tmpdir(), "plan-foreign-cwd-"));
    roots.push(scratch);
    const refused = await definition("plan.show").execute(
      { workflow: world.workflow, plan: "row-missing", harness: world.harness } as never,
      { ...world.ctx, cwd: scratch },
    );
    expect(refused).toMatchObject({ status: "refused", code: "coordination.plan-not-found" });
    const recovery = refused.next?.[0];
    if (recovery === undefined) throw new Error("missing-plan refusal published no recovery");
    expect(recovery).toEqual(["mstar", "status", "validate", "--harness", world.harness]);
    // Running the emitted recovery verbatim from the same foreign cwd reads the same store.
    // see packages/commands/src/families/status.ts (status.validate --harness)
    const listed = await executeCommand("status.validate", { harness: world.harness }, { ...world.ctx, cwd: scratch });
    expect(listed.status).toBe("ok");
    const data = listed.status === "ok" ? (listed.data as { authority?: { workflows?: Array<{ state?: { id?: string }; plans?: Array<{ plan?: { id?: string } }> }> } }) : undefined;
    const workflow = data?.authority?.workflows?.find((entry) => entry.state?.id === world.workflow);
    const planIds = (workflow?.plans ?? []).map((row) => row.plan?.id);
    expect(planIds).toEqual(expect.arrayContaining(NAVIGATION_STATUSES.map((status) => navigationRowId(status))));
  });

  test("a missing plan without an explicit harness lists the store rows instead of re-reading the plan", async () => {
    // The refused plan id is never re-read: `plan show` on it refuses again. The repair
    // is the listing read of the store this call discovered from its cwd.
    // see packages/commands/src/families/plan.ts (coordination.plan-not-found)
    const world = await navigationWorld();
    const refused = await definition("plan.show").execute(
      { workflow: world.workflow, plan: "row-missing" } as never,
      world.ctx,
    );
    expect(refused).toMatchObject({ status: "refused", code: "coordination.plan-not-found" });
    expect(refused.next).toEqual([["mstar", "status", "validate"]]);
  });

  test("a named harness that holds no store publishes no rootless recovery", async () => {
    // see packages/commands/src/families/plan.ts (planRefusedNext): the plan-not-found
    // repair always names the addressed root through statusRead's required fallback, and a
    // root that cannot be read at all publishes no continuation instead of another store's.
    const world = await navigationWorld();
    const refused = await definition("plan.show").execute(
      { workflow: world.workflow, plan: "row-missing", harness: path.join(world.root, "missing-harness") } as never,
      world.ctx,
    );
    expect(refused).toMatchObject({ status: "refused", code: "store.not-initialized" });
    expect(refused.next).toBeUndefined();
  });

  test("a retired mandatory gate names the resolved selectors in its prepare continuation", async () => {
    // A stored pre-rename row can still carry the mandatory gate; the completion refusal
    // repairs it through plan prepare, and the continuation names this workflow and row.
    // see packages/engine/src/domains/workflow/coordination-transitions.ts (assertCompletionReviewDecision)
    const world = await reportOnlyWorld("Todo");
    const db = new DatabaseSync(storeDbPath({ harnessDir: world.harness }));
    try {
      const stored = db.prepare("select coordination_json from execution_plans where workflow_id = ? and plan_id = ?")
        .get(world.workflow, world.plan) as { coordination_json: string };
      const coordination = JSON.parse(stored.coordination_json) as Record<string, unknown>;
      coordination.prepared = {
        qa_gate: "mandatory", findings_cleanup: "allow-residual",
        prepared_by: "coordinator-a", prepared_at: "2026-09-26T00:00:00Z",
      };
      db.prepare("update execution_plans set coordination_json = ? where workflow_id = ? and plan_id = ?")
        .run(JSON.stringify(coordination), world.workflow, world.plan);
    } finally {
      db.close();
    }
    const refused = await definition("plan.complete").execute({
      workflow: world.workflow, plan: world.plan, harness: world.harness, operation: "retired-gate-selectors",
      evidence: world.evidence,
    } as never, world.ctx);
    expect(refused).toMatchObject({ code: "coordination.invalid-transition", details: { required: "mandatory" } });
    // see packages/commands/src/families/plan.ts (coordination.invalid-transition)
    expect(refused.next?.[0]).toEqual(expect.arrayContaining([
      "mstar", "plan", "prepare", "--workflow", world.workflow, "--plan", world.plan, "--acceptance-gate", "pm-acceptance",
    ]));
    expect(refused.next?.[0]).not.toContain("<workflow-id>");
    expect(refused.next?.[0]).not.toContain("<plan-id>");
  });

  test("the delivery group is all-or-none: a partial triple is a usage refusal naming every member", async () => {
    const data = await residualFixture("delivery-group-partial");
    const refused = await definition("plan.complete").execute({
      workflow: data.workflow,
      plan: data.plan,
      harness: data.harness,
      operation: "delivery-group-partial-1",
      deliveryBaseSha: "a".repeat(40),
      deliveryResultSha: "b".repeat(40),
      evidence: {
        qc: { decision: "Approve", reports: ["/tmp/qc.md"], consolidated: "/tmp/qc-consolidated.md" },
        acceptance: { gate: "pm-acceptance", decision: "pass", report: "/tmp/qa.md" },
      },
    } as never, data.ctx);
    expect(refused).toMatchObject({ status: "usage", code: "command.invalid-input", exitCode: 2 });
    expect(refused.message).toContain("--delivery-base-sha");
    expect(refused.message).toContain("--delivery-result-sha");
    expect(refused.message).toContain("--delivery-layer-ref");
    expect(refused.message).toContain("supply all three, or none");
  });

  test("a coordination.layer-build-unproven refusal maps to the Build-cell repair", async () => {
    const data = await residualFixture("layer-build-unproven-recovery", { earlierPlans: ["p-earlier"] });
    // The earlier plan's row exists and names a real PR, so only the Build cell
    // is owed; the transport must not send the caller back for a row or evidence.
    // see skills/mstar-iteration/references/pr-stack.md \u00a7 Records
    const compassRef = "iterations/iter-layer/delivery-compass.md";
    const compassPath = path.join(data.harness, compassRef);
    mkdirSync(path.dirname(compassPath), { recursive: true });
    writeFileSync(compassPath, [
      "## Plans",
      "",
      "| plan_id | Name | Status | Notes |",
      "|---|---|---|---|",
      "| p-earlier | Earlier | Done | |",
      `| ${data.plan} | Plan A | InProgress | |`,
      "",
      "## PR stack",
      "",
      "| # | Accountable plan | Repo / PR | Build |",
      "|---|---|---|---|",
      "| s1 | p-earlier | o/r #6 | |",
      "",
    ].join("\n"));
    const storeContext = { harnessDir: data.harness };
    const store = await openStore(storeContext, "write");
    try {
      store.db.prepare("update execution_workflows set state_json = json_set(state_json, '$.compass_ref', ?)").run(compassRef);
    } finally {
      store.close();
    }
    const refused = await definition("plan.complete").execute({
      workflow: data.workflow,
      plan: data.plan,
      harness: data.harness,
      operation: "layer-build-unproven-1",
      deliveryBaseSha: "a".repeat(40),
      deliveryResultSha: "b".repeat(40),
      deliveryLayerRef: "iteration-stack/wf-test/s1",
      evidence: {
        qc: { decision: "Approve", reports: ["/tmp/qc.md"], consolidated: "/tmp/qc-consolidated.md" },
        acceptance: { gate: "pm-acceptance", decision: "pass", report: "/tmp/qa.md" },
      },
    } as never, data.ctx);
    expect(refused).toMatchObject({ status: "refused", code: "coordination.layer-build-unproven" });
    const details = refused.status === "refused" ? refused.details : undefined;
    const recovery = typeof details?.recovery === "string" ? details.recovery : "";
    expect(recovery).toContain("`Build` cell");
    expect(recovery).toContain("pass (<command>)");
    expect(recovery).toContain("retry mstar plan complete");
    expect(recovery).toContain("--delivery-base-sha");
    expect(recovery).toContain("--delivery-result-sha");
    expect(recovery).toContain("--delivery-layer-ref");
    expect(recovery).toContain("same --operation id");
    expect(recovery).not.toContain("Delivery-route evidence");
  });
});

describe("completion evidence source", () => {
  test("file-only persists the consumed file path and inline-only persists none", () => {
    const dir = mkdtempSync(path.join(os.tmpdir(), "completion-source-"));
    roots.push(dir);
    const file = path.join(dir, "evidence.json");
    writeFileSync(file, JSON.stringify({ acceptance: { gate: "pm-acceptance" } }));
    expect((completeOperation({ file } as never) as { evidence_file?: string }).evidence_file).toBe(file);
    expect((completeOperation({ evidence: { ok: true } } as never) as { evidence_file?: string }).evidence_file).toBeUndefined();
    expect(() => completeOperation({ evidence: { ok: true }, file } as never)).toThrow(/exactly one/);
  });
});
