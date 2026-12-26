import { afterAll, describe, expect, test } from "bun:test";
import { ensureCollaborationAuthority } from "@mstar-harness/engine/application";
import { getIssue, listIssues } from "@mstar-harness/engine/application/issue";
import { initializeStore, openStore } from "@mstar-harness/engine/kernel";
import { encodeExecutionSessionRef, readExecutionAuthority, readExecutionState, readOperationReceipt } from "@mstar-harness/engine/workflow";
import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readdirSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { basename, dirname, join } from "node:path";
import { executeCommand, getCommandDefinitions } from "../src/definitions.js";
import { assertClassifiedEnvelope, assertFamilyInventory, assertWrapperOutcome } from "./navigation-family.test-support.js";
import { executeWorkflow } from "../src/families/workflow.impl.js";
import { executePlan, getPlanCommandDefinitions } from "../src/families/plan.js";
import { planFrontMatter } from "../../engine/src/plan-frontmatter.test-support.js";
import { z } from "zod";
import type { CommandEnvelope, InvocationContext } from "../src/types.js";

const PLAN = "plan-entry";
const SESSION = "entry-session";

function context(session = true): InvocationContext {
  return {
    cwd: process.cwd(),
    controlRoot: null,
    versions: { engine: null, cli: null, plugin: null, host: null, platform: null },
    signal: new AbortController().signal,
    ...(session ? { sessionId: SESSION } : {}),
    effects: {
      readInput: async () => "",
      spawn: async () => ({ exitCode: 0, signal: null, stdout: "", stderr: "" }),
      startDashboard: async () => { throw new Error("unused"); },
      startView: async () => { throw new Error("unused"); },
      openBrowser: async () => { throw new Error("unused"); },
    },
  };
}

const roots: string[] = [];
afterAll(() => { for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true }); });

type Fixture = Readonly<{ base: string; harness: string }>;
type StoreHandle = Awaited<ReturnType<typeof openStore>>;

/** see docs/adr/implemented/process/2026-12-21-rc7-light-ceremony-convergence.md */
const CONTRACT = [
  "## Goal Contract",
  "### Goal",
  "Admit the fixture plan.",
  "### Target users",
  "The registration producers.",
  "### Expected behavior change",
  "A complete contract registers.",
  "### Non-goals",
  "New commands and store rows.",
  "### Success signals",
  "- G1: The fixture registers and replays.",
  "### Assumptions",
  "The frontmatter reader stays the admission seam.",
  "## Acceptance Criteria",
  "",
  "| ID | Contract revision | Goal items | Evidence type | Prototype revision | Definition |",
  "|---|---|---|---|---|---|",
  "| AC-1 | r1 | G1 | contract-integration | N/A | The fixture registers. |",
].join("\n");

const CONTRACT_DECLARATIONS = [
  "goal_contract_revision: r1",
  "goal_contract_confirmed_revision: r1",
  "goal_contract_confirmation: owner-confirmed",
  "goal_contract_confirmed_at: 2026-12-11",
];

function contractWithRevision(revision: string): string {
  return CONTRACT.replace("| AC-1 | r1 |", `| AC-1 | ${revision} |`);
}

function planDocument(body: string, declarations: readonly string[] = CONTRACT_DECLARATIONS): string {
  // see docs/adr/implemented/process/2026-12-21-rc7-light-ceremony-convergence.md
  const declared = planFrontMatter(PLAN, body, { delivery_kind: "development", goal_contract: "" }).replace(/^goal_contract_.*$\n?/gm, "");
  return declarations.length === 0 ? declared : declared.replace(/^status:/m, `${declarations.join("\n")}\nstatus:`);
}

function withoutGoalContract(text: string): string {
  return text.replace(/^## Goal Contract[^\n]*\n[\s\S]*?(?=^#{1,2} |(?![\s\S]))/m, "");
}

function contractlessPlan(planId: string, title: string): string {
  return withoutGoalContract(planFrontMatter(planId, `# ${title}\n\nTBD\n`, { delivery_kind: "development" })).replace(/^goal_contract_.*$\n?/gm, "");
}

async function fixture(planId = PLAN, title = "Entry plan", fields: Record<string, string> = {}): Promise<Fixture> {
  const base = mkdtempSync(join(tmpdir(), "execution-entries-"));
  roots.push(base);
  execFileSync("git", ["init", "-q", "-b", "main"], { cwd: base, stdio: ["ignore", "ignore", "ignore"] });
  execFileSync("git", ["config", "user.name", "Test"], { cwd: base });
  execFileSync("git", ["config", "user.email", "test@example.com"], { cwd: base });
  execFileSync("git", ["commit", "-q", "--allow-empty", "-m", "init"], { cwd: base });
  writeFileSync(join(base, ".mstarc"), `[collaboration]\nmode=local\nrepo_id=fixture-${base.toLowerCase().replace(/[^a-z0-9._-]+/g, "-").slice(-110)}\n`);
  const harness = join(base, ".mstar");
  mkdirSync(join(harness, "plans"), { recursive: true });
  const declared = planFrontMatter(planId, `# ${title}\n\n${CONTRACT}\n`, { delivery_kind: "development", goal_contract: "", ...fields });
  // see packages/engine/src/plan-frontmatter.test-support.ts
  const extra = [
    ...(fields.completion_policy === undefined ? [] : [`completion_policy: ${fields.completion_policy}`]),
    ...CONTRACT_DECLARATIONS,
  ];
  const content = declared.replace(/^goal_contract_.*$\n?/gm, "").replace(/^status:/m, `${extra.join("\n")}\nstatus:`);
  writeFileSync(join(harness, "plans", `${planId}.md`), content);
  (await initializeStore({ harnessDir: harness })).close();
  await ensureCollaborationAuthority({ harnessDir: harness });
  return { base, harness };
}

function cmd(
  world: Fixture,
  id: string,
  input: Record<string, unknown>,
  ctxOverrides: Partial<InvocationContext> & { session?: boolean } = {},
): Promise<CommandEnvelope> {
  const { session = true, ...rest } = ctxOverrides;
  return executeCommand(id, { harness: world.harness, ...input }, { ...context(session), cwd: world.base, ...rest });
}

function runPlan(world: Fixture, extra: Record<string, unknown> = {}, ctxOverrides: Partial<InvocationContext> = {}): Promise<CommandEnvelope> {
  return cmd(world, "plan.run", { planFile: `plans/${PLAN}.md`, plan: PLAN, branchWork: "feature/entry", branchTarget: "main", ...extra }, ctxOverrides);
}

function runNamedPlan(world: Fixture, planId: string, extra: Record<string, unknown> = {}): Promise<CommandEnvelope> {
  return cmd(world, "plan.run", { planFile: `plans/${planId}.md`, plan: planId, branchWork: "feature/entry", branchTarget: "main", ...extra });
}

function registerPlan(world: Fixture, overrides: Record<string, unknown> = {}): Promise<CommandEnvelope> {
  return executeWorkflow("plan.run.register", {
    workflow: PLAN,
    planId: PLAN,
    planTitle: "Entry plan",
    planFile: `plans/${PLAN}.md`,
    deliveryKind: "development",
    branchWork: "feature/entry",
    branchTarget: "main",
    harness: world.harness,
    ...overrides,
  }, { ...context(), cwd: world.base });
}

async function withStore<T>(harness: string, mode: "read" | "write", fn: (store: StoreHandle) => T): Promise<T> {
  const store = await openStore({ harnessDir: harness }, mode);
  try { return fn(store); } finally { store.close(); }
}

function tokenFree(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(tokenFree);
  if (value === null || typeof value !== "object") return value;
  return Object.fromEntries(Object.entries(value).filter(([key]) => key !== "token" && key !== "workflowToken" && key !== "planTokens").map(([key, entry]) => [key, tokenFree(entry)]));
}

function okData(envelope: CommandEnvelope): Record<string, unknown> {
  if (envelope.status !== "ok") throw new Error(`expected ok, got ${envelope.status}: ${envelope.message}`);
  return envelope.data as Record<string, unknown>;
}

function warningList(envelope: CommandEnvelope): Array<{ code?: string; message?: string; details?: Record<string, unknown> }> {
  if (envelope.status !== "ok") return [];
  return ((okData(envelope).recovery as { warnings?: Array<{ code?: string; message?: string; details?: Record<string, unknown> }> } | undefined)?.warnings) ?? [];
}

/** see skills/mstar-use-cli/references/checks-and-lints.md (workflow status --close-check) */
function storedExecution(harness: string): Promise<{ workflow: unknown; plans: unknown; leases: unknown }> {
  return withStore(harness, "read", (handle) => ({
    workflow: handle.db.prepare("select revision, state_json from execution_workflows where workflow_id = ?").get(PLAN),
    plans: handle.db.prepare("select revision, state_json, coordination_json from execution_plans where workflow_id = ? order by ordinal").all(PLAN),
    leases: handle.db.prepare("select revision, lease_json from execution_integration_leases where workflow_id = ?").all(PLAN),
  }));
}

async function workflowIds(harness: string): Promise<string[]> {
  const authority = await readExecutionAuthority({ harnessDir: harness });
  return "workflows" in authority.data ? authority.data.workflows.map((entry) => entry.state.id) : [];
}

function featureWorktree(world: Fixture, branch: string, name: string): string {
  const worktree = join(world.base, name);
  execFileSync("git", ["worktree", "add", "-q", "-b", branch, worktree], { cwd: world.base });
  return worktree;
}

async function bind(world: Fixture, workflow: string): Promise<void> {
  const authority = await readExecutionAuthority({ harnessDir: world.harness }, { workflowId: workflow });
  if (!("workflows" in authority.data)) throw new Error("fixture: no workflow view");
  const held = authority.data.workflows.find((entry) => entry.state.id === workflow);
  const bound = await executePlan("workflow.resume.bind", { workflow, expect: held?.workflowToken, operation: `bind-${workflow}`, harness: world.harness }, { ...context(), cwd: world.base });
  if (bound.status !== "ok") throw new Error(`fixture: bind failed: ${JSON.stringify(bound)}`);
}

async function stepToInReview(world: Fixture, workflow = PLAN, plan = PLAN): Promise<void> {
  for (const status of ["InProgress", "InReview"]) {
    const stepped = await cmd(world, "plan.progress", { workflow, plan, progress: { status, summary: "fixture step", evidence_paths: [] } });
    if (stepped.status !== "ok") throw new Error(`fixture: progress failed: ${JSON.stringify(stepped)}`);
  }
}

function writeCompletionEvidence(world: Fixture): string {
  for (const file of ["qc.md", "qc-consolidated.md", "acceptance.md"]) writeFileSync(join(world.harness, "plans", file), "# fixture evidence\n");
  const evidence = join(world.harness, "plans", "completion.json");
  writeFileSync(evidence, JSON.stringify({
    qc: { decision: "Approve", reports: [join(world.harness, "plans", "qc.md")], consolidated: join(world.harness, "plans", "qc-consolidated.md") },
    acceptance: { gate: "pm-acceptance", decision: "pass", report: join(world.harness, "plans", "acceptance.md") },
  }));
  return evidence;
}

async function completedWorld(): Promise<{ world: Fixture; evidence: string }> {
  const world = await fixture();
  const worktree = featureWorktree(world, "feature/done", "done-checkout");
  const ran = await runPlan(world, { worktreePath: worktree, workingBranch: "feature/done", branchWork: "feature/done" });
  if (ran.status !== "ok") throw new Error(`fixture: plan.run failed: ${JSON.stringify(ran)}`);
  await bind(world, PLAN);
  await stepToInReview(world);
  return { world, evidence: writeCompletionEvidence(world) };
}

async function reportOnlyWorld(doneOperation?: string): Promise<{ world: Fixture; evidence: string }> {
  const world = await fixture(PLAN, "Entry plan", {
    delivery_kind: "verification/report-only",
    completion_policy: "evidence-backed report",
    working_branch: "feature/report",
    main_worktree_branch: "main",
  });
  await runPlan(world);
  await stepToInReview(world);
  const evidence = writeCompletionEvidence(world);
  if (doneOperation !== undefined) {
    const done = await cmd(world, "plan.done", { workflow: PLAN, plan: PLAN, file: evidence, operation: doneOperation });
    if (done.status !== "ok") throw new Error(`fixture: plan.done failed: ${JSON.stringify(done)}`);
  }
  return { world, evidence };
}

async function reportOnlyClosedWorld(): Promise<{ world: Fixture; evidence: string }> {
  const { world, evidence } = await reportOnlyWorld("report-done");
  const closed = await cmd(world, "workflow.close", { workflow: PLAN, operation: "report-close", reason: "fixture close" });
  if (closed.status !== "ok") throw new Error(`fixture: close failed: ${JSON.stringify(closed)}`);
  return { world, evidence };
}

async function seedIteration(world: Fixture): Promise<void> {
  const compassRef = "iterations/iter-entry/delivery-compass.md";
  mkdirSync(join(world.harness, "iterations", "iter-entry"), { recursive: true });
  writeFileSync(join(world.harness, compassRef), "---\niteration_id: iter-entry\nstart_date: 2026-12-11\nstatus: active\niteration_base_branch: main\ntarget_branch: main\n---\n");
  const iteration = await executeWorkflow("iteration.run.register", {
    workflow: "iter-entry", compassRef, branchBase: "main", branchTargetIteration: "main",
    row: [JSON.stringify({ id: PLAN, title: "Entry plan", file: `plans/${PLAN}.md` })], harness: world.harness,
  }, { ...context(), cwd: world.base });
  expect(iteration.status).toBe("ok");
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

describe("plan.run admits a derived plan without duplicating state", () => {
  test("derives id, title and pointer, exposes no token and reuses the workflow on retry", async () => {
    const world = await fixture();
    const data = okData(await runPlan(world));
    expect(data).toMatchObject({ workflowId: PLAN, planId: PLAN });
    expect(JSON.stringify(data)).not.toContain('"token"');
    expect(JSON.stringify(data)).not.toContain("workflowToken");
    expect(await workflowIds(world.harness)).toEqual([PLAN]);

    const retryData = okData(await runPlan(world));
    expect(retryData).toMatchObject({ workflowId: PLAN, planId: PLAN });
    expect(retryData.registration).toEqual(data.registration);
    expect(await workflowIds(world.harness)).toEqual([PLAN]);
  });

  test("a failed same-invocation preparation leaves one workflow and a retry prepares it", async () => {
    const world = await fixture();
    expect((await runPlan(world, { worktreePath: join(world.base, "missing-checkout"), workingBranch: "feature/entry" })).status).not.toBe("ok");
    expect(await workflowIds(world.harness)).toEqual([PLAN]);
    const worktree = featureWorktree(world, "feature/entry", "entry-checkout");
    expect(okData(await runPlan(world, { worktreePath: worktree, workingBranch: "feature/entry" }))).toMatchObject({ workflowId: PLAN });
    expect(await workflowIds(world.harness)).toEqual([PLAN]);
  });

  test("an exact operation replays after the plan document is deleted, and a new operation refuses", async () => {
    const world = await fixture();
    const operation = "op-plan-run-deleted";
    const first = okData(await runPlan(world, { operation }));
    expect(first).toMatchObject({ workflowId: PLAN, planId: PLAN });
    // see packages/engine/src/domains/workflow/execution-registration.ts
    rmSync(join(world.harness, "plans", `${PLAN}.md`));
    const retry = await runPlan(world, { operation });
    expect(retry.status).toBe("ok");
    expect(okData(retry).registration).toEqual(first.registration);
    expect(await runPlan(world, { operation: "op-plan-run-deleted-new" })).toMatchObject({ status: "refused", code: "plan-path.not-a-file" });
    expect(await workflowIds(world.harness)).toEqual([PLAN]);
  });

  test("a deleted plan replays only the caller the registration committed to", async () => {
    const world = await fixture();
    const operation = "op-plan-run-caller";
    expect((await runPlan(world, { operation })).status).toBe("ok");
    rmSync(join(world.harness, "plans", `${PLAN}.md`));
    // see packages/engine/src/domains/workflow/execution-registration.ts
    expect(await runPlan(world, { operation }, { sessionId: "other-session" })).toMatchObject({ status: "refused", code: "execution.operation-conflict" });
    expect((await runPlan(world, { operation })).status).toBe("ok");
  });

  test.each([
    ["a repaired delivery anchor does not claim a plan registration's receipt", "op-plan-run-anchor-repair", { branchTarget: "main-repaired", reason: "wrong target" }, { branchTarget: "main-repaired" }],
    ["a repaired delivery base never stands in for a plan registration's committed base", "op-plan-run-base-repair", { branchBase: "release-base", reason: "wrong base" }, undefined],
  ] as const)("%s", async (_title, operation, repair, substituted) => {
    const world = await fixture();
    expect((await runPlan(world, { operation })).status).toBe("ok");
    await bind(world, PLAN);
    expect(await cmd(world, "workflow.config", { workflow: PLAN, ...repair })).toMatchObject({ status: "ok" });
    rmSync(join(world.harness, "plans", `${PLAN}.md`));
    // see packages/engine/src/domains/workflow/execution-registration.ts
    if (substituted !== undefined) {
      expect(await runPlan(world, { operation, ...substituted })).toMatchObject({ status: "refused", code: "execution.operation-conflict" });
    }
    expect((await runPlan(world, { operation })).status).toBe("ok");
  });

  test.each([
    ["a changed plan intent under the same operation conflicts instead of replaying", "op-plan-run-changed", (w: Fixture) => writeFileSync(join(w.harness, "plans", `${PLAN}.md`), planDocument(`# A rewritten heading\n\n${CONTRACT}`)), "execution.operation-conflict"],
    ["a readable plan whose identity changed refuses instead of replaying a committed operation", "op-plan-run-identity", (w: Fixture) => writeFileSync(join(w.harness, "plans", `${PLAN}.md`), planDocument(`# Entry plan\n\n${CONTRACT}`).replace(`plan_id: ${PLAN}`, "plan_id: another-plan")), "plan-path.identity-mismatch"],
    ["a plan document replaced by a directory refuses instead of replaying", "op-plan-run-directory", (w: Fixture) => { const doc = join(w.harness, "plans", `${PLAN}.md`); rmSync(doc); mkdirSync(doc); }, "plan-path.not-a-file"],
  ] as const)("%s", async (_title, operation, mutate, code) => {
    const world = await fixture();
    expect((await runPlan(world, { operation })).status).toBe("ok");
    mutate(world);
    expect(await runPlan(world, { operation })).toMatchObject({ status: "refused", code });
    expect(await workflowIds(world.harness)).toEqual([PLAN]);
  });

  test("a deleted plan replays only the target and explicit inputs it was committed for", async () => {
    const world = await fixture();
    const operation = "op-plan-run-bound";
    expect((await runPlan(world, { operation })).status).toBe("ok");
    rmSync(join(world.harness, "plans", `${PLAN}.md`));
    // see packages/commands/src/families/execution-entries.ts
    expect(await cmd(world, "plan.run", { planFile: "plans/plan-other.md", plan: "plan-other", branchWork: "feature/entry", branchTarget: "main", operation }))
      .toMatchObject({ status: "refused", code: "execution.operation-conflict" });
    expect(await runPlan(world, { operation, branchWork: "feature/other" })).toMatchObject({ status: "refused", code: "execution.operation-conflict" });
    expect(await workflowIds(world.harness)).toEqual([PLAN]);
  });

  test("a deleted plan reports an invalid explicit retry fact instead of the missing document", async () => {
    // see packages/commands/src/families/execution-entries.ts
    const cases = [
      [{ branchWork: "   " }, "delivery branch"],
      [{ branchTarget: "   " }, "--branch-work/--branch-target"],
      [{ completionPolicy: "   " }, "completionPolicy must be a non-empty string"],
      [{ deliveryKind: "verification/report-only" }, "requires the completion policy"],
    ] as const;
    for (const [invalid, fragment] of cases) {
      const world = await fixture();
      const operation = "op-plan-run-invalid-fact";
      expect((await runPlan(world, { operation })).status).toBe("ok");
      rmSync(join(world.harness, "plans", `${PLAN}.md`));
      const invalidFact = await runPlan(world, { operation, ...invalid });
      expect(invalidFact).toMatchObject({ status: "refused", code: "coordination.invalid-input" });
      if (invalidFact.status !== "refused") throw new Error(`expected refused, got ${invalidFact.status}`);
      expect(invalidFact.message).toContain("request.workflow.options");
      expect(invalidFact.message).toContain(fragment);
      expect(invalidFact.details?.recovery).toContain("--operation");
      expect(await workflowIds(world.harness)).toEqual([PLAN]);
      expect((await runPlan(world, { operation })).status).toBe("ok");
    }
  });
});

describe("plan.status reads one row and never picks the most recent workflow", () => {
  test("reads the plan row and its findings verdict", async () => {
    const world = await fixture();
    await runPlan(world);
    const data = okData(await cmd(world, "plan.status", { plan: PLAN, workflow: PLAN }, { session: false }));
    expect(data).toMatchObject({ workflowId: PLAN, plan: { id: PLAN, title: "Entry plan" }, findings: { ok: true } });
    expect(JSON.stringify(data)).not.toContain("workflowToken");
  });

  test("a second workflow for one plan target is refused instead of creating ambiguity", async () => {
    const world = await fixture();
    await runPlan(world);
    expect(await registerPlan(world, { workflow: "wf-second", branchWork: "feature/second" }))
      .toMatchObject({ status: "refused", code: "execution.plan-target-conflict" });
    expect(okData(await cmd(world, "plan.status", { plan: PLAN }, { session: false }))).toMatchObject({ workflowId: PLAN, plan: { id: PLAN } });
  });
});

describe("plan.done reports implementation and delivery completion separately", () => {
  test("records completion only with real QC and PM Acceptance evidence", async () => {
    const { world, evidence } = await completedWorld();
    const data = okData(await cmd(world, "plan.done", { workflow: PLAN, plan: PLAN, file: evidence }));
    expect(data.completion).toMatchObject({ implementation: { complete: true }, delivery: { terminal: false } });
    const delivery = (data.completion as { delivery?: { complete?: unknown } }).delivery;
    expect(typeof delivery?.complete).toBe("boolean");
    expect(JSON.stringify(data)).not.toContain("workflowToken");
  });

  test("refuses without the evidence file", async () => {
    const { world } = await completedWorld();
    expect((await cmd(world, "plan.done", { workflow: PLAN, plan: PLAN, file: join(world.harness, "plans", "absent.json") })).status).not.toBe("ok");
  });
});

describe("workflow.status is the leaf-readable workflow read", () => {
  test("answers without a session and publishes no CAS token", async () => {
    const world = await fixture();
    await runPlan(world);
    const data = okData(await cmd(world, "workflow.status", { workflow: PLAN }, { session: false }));
    expect(data).toMatchObject({ workflow: { id: PLAN, status: "running" }, plans: [{ id: PLAN }] });
    expect(JSON.stringify(data)).not.toContain("workflowToken");
    expect(JSON.stringify(data)).not.toContain('"token"');
  });

  test("refuses an unknown workflow by name", async () => {
    const world = await fixture();
    expect(await cmd(world, "workflow.status", { workflow: "nope" }, { session: false })).toMatchObject({ status: "refused", code: "coordination.workflow-not-found" });
  });

  test("close-check reports a registered running lifecycle's unmet terminal facts", async () => {
    const world = await fixture();
    await runPlan(world);
    const before = await storedExecution(world.harness);
    const checked = await cmd(world, "workflow.status", { workflow: PLAN, closeCheck: true }, { session: false });
    // see packages/engine/src/domains/workflow/iteration.ts
    expect(checked).toMatchObject({ status: "refused", code: "workflow.close-check-failed", exitCode: 1 });
    const details = checked.details as { workflow_id?: unknown; violations?: Array<{ code?: unknown; severity?: unknown; message?: unknown }> };
    expect(details.workflow_id).toBe(PLAN);
    const codes = (details.violations ?? []).map((entry) => entry.code);
    expect(codes).toContain("PHASE6_ROOT_ENTRY_PRESENT");
    expect(codes).toContain("PHASE6_NOT_TERMINAL");
    expect((details.violations ?? []).every((entry) => typeof entry.severity === "string" && typeof entry.message === "string")).toBe(true);
    if (checked.status === "ok") throw new Error("expected workflow.close-check-failed refusal");
    expect(checked.message).toContain("PHASE6_ROOT_ENTRY_PRESENT");
    expect((checked.next ?? []).some((argv) => argv.join(" ") === `mstar workflow close --workflow ${PLAN} --reason <text> --harness ${world.harness}`)).toBe(true);
    expect(await storedExecution(world.harness)).toEqual(before);
    expect(JSON.stringify(checked)).not.toContain("workflowToken");
  });

  test("close-check prioritizes a held lease repair over workflow close for coexisting violations", async () => {
    const world = await fixture();
    await runPlan(world);
    await withStore(world.harness, "write", (store) => {
      const meta = store.db.prepare("select authority_epoch from store_meta where id = 1").get() as { authority_epoch: number };
      store.db.prepare("update execution_workflows set state_json = json_set(state_json, '$.status', 'stopped', '$.ended_at', ?) where workflow_id = ?")
        .run(new Date().toISOString(), PLAN);
      store.db.prepare("insert or replace into execution_integration_leases(workflow_id, revision, owner_epoch, lease_json) values (?, 1, ?, ?)")
        .run(PLAN, meta.authority_epoch, JSON.stringify({ holder: SESSION, claimed_at: new Date().toISOString(), plan_id: PLAN, source_branch: "feature/entry", target_branch: "main" }));
    });
    const checked = await cmd(world, "workflow.status", { workflow: PLAN, closeCheck: true }, { session: false });
    expect(checked).toMatchObject({ status: "refused", code: "workflow.close-check-failed", exitCode: 1 });
    const codes = ((checked.details as { violations?: Array<{ code?: unknown }> }).violations ?? []).map((entry) => entry.code);
    expect(codes).toContain("PHASE6_ROOT_ENTRY_PRESENT");
    expect(codes).toContain("PHASE6_DANGLING_LEASE");
    const next = checked.next ?? [];
    expect(next[0]).toEqual(["mstar", "status", "validate", "--harness", world.harness]);
    expect(next.some((argv) => argv[0] === "mstar" && argv[1] === "workflow" && argv[2] === "resume")).toBe(true);
    expect(next.some((argv) => argv[0] === "mstar" && argv[1] === "workflow" && argv[2] === "close")).toBe(true);
  });

  test("close-check passes a completed, unregistered lifecycle and keeps the plain read unchanged", async () => {
    const { world } = await reportOnlyClosedWorld();
    const checked = await cmd(world, "workflow.status", { workflow: PLAN, closeCheck: true }, { session: false });
    expect(checked).toMatchObject({ status: "ok", exitCode: 0 });
    expect(okData(checked).closeCheck).toEqual({ ok: true, violations: [] });
    expect(JSON.stringify(checked)).not.toContain("workflowToken");
    expect(okData(await cmd(world, "workflow.status", { workflow: PLAN }, { session: false })).closeCheck).toBeUndefined();
  });

  test("close-check with --plan is a usage refusal and checks nothing", async () => {
    const world = await fixture();
    await runPlan(world);
    const checked = await cmd(world, "workflow.status", { workflow: PLAN, plan: PLAN, closeCheck: true }, { session: false });
    expect(checked).toMatchObject({ status: "usage", code: "command.invalid-input", exitCode: 2 });
    if (checked.status === "ok") throw new Error("expected command.invalid-input usage");
    expect(checked.message).toContain("--close-check");
  });
});

describe("workflow.resume, close and cleanup compose the existing operations", () => {
  test("binds a running workflow and replays the same binding", async () => {
    const world = await fixture();
    expect((await registerPlan(world)).status).toBe("ok");
    expect(okData(await cmd(world, "workflow.resume", { workflow: PLAN, operation: "resume-once" }))).toMatchObject({ workflowId: PLAN, status: "running", replayed: false });
    expect(okData(await cmd(world, "workflow.resume", { workflow: PLAN, operation: "resume-once" }))).toMatchObject({ replayed: true });
  });

  test("reopens a failed lifecycle before binding", async () => {
    const world = await fixture();
    await runPlan(world);
    expect(okData(await cmd(world, "workflow.close", { workflow: PLAN, outcome: "failed", reason: "fixture failure" }))).toMatchObject({ workflowId: PLAN, status: "failed" });
    const data = okData(await cmd(world, "workflow.resume", { workflow: PLAN, reason: "fixture recovery", operation: "resume-failed" }));
    expect(data).toMatchObject({ workflowId: PLAN, status: "running" });
    expect(data.steps).toHaveProperty("reopen");
    expect(data.steps).toHaveProperty("bind");
  });

  test("a completed close succeeds without compound disposition and emits delivery.compound-advisory", async () => {
    const { world, evidence } = await completedWorld();
    expect((await cmd(world, "plan.done", { workflow: PLAN, plan: PLAN, file: evidence })).status).toBe("ok");
    const closed = await cmd(world, "workflow.close", { workflow: PLAN, reason: "fixture close" });
    expect(closed.status).toBe("ok");
    expect(JSON.stringify(closed)).toContain("delivery.compound-advisory");
    expect(JSON.stringify(closed)).not.toContain("PHASE6_");
  });

  test("cleanup deletes only the terminal execution rows", async () => {
    const world = await fixture();
    await runPlan(world);
    expect(okData(await cmd(world, "workflow.close", { workflow: PLAN, outcome: "stopped", reason: "fixture stop" }))).toMatchObject({ status: "stopped" });
    expect(okData(await cmd(world, "workflow.cleanup", { workflow: PLAN, reason: "fixture cleanup" }))).toMatchObject({ workflowId: PLAN, deleted: true });
    expect(await workflowIds(world.harness)).toEqual([]);
    expect(await cmd(world, "workflow.cleanup", { workflow: PLAN, reason: "fixture cleanup", operation: "different" }))
      .toMatchObject({ status: "refused", code: "workflow.cleanup-unknown" });
  });

  test("cleanup refuses a whitespace-only reason at parse time and accepts a real one", async () => {
    const world = await fixture();
    await runPlan(world);
    expect(okData(await cmd(world, "workflow.close", { workflow: PLAN, outcome: "stopped", reason: "fixture stop" }))).toMatchObject({ status: "stopped" });
    // see packages/commands/src/families/execution-entries.ts (workflowCleanupInput.reason)
    expect(await cmd(world, "workflow.cleanup", { workflow: PLAN, reason: "   " })).toMatchObject({ status: "usage", code: "command.invalid-input", exitCode: 2 });
    expect(okData(await cmd(world, "workflow.cleanup", { workflow: PLAN, reason: "fixture cleanup" }))).toMatchObject({ workflowId: PLAN, deleted: true });
    expect(await workflowIds(world.harness)).toEqual([]);
  });

  test("a completed close is not a merge authorization and a resumed completed workflow refuses", async () => {
    const world = await fixture();
    await runPlan(world);
    expect((await cmd(world, "workflow.close", { workflow: PLAN, outcome: "failed", reason: "fixture failure" })).status).toBe("ok");
    expect(okData(await cmd(world, "workflow.status", { workflow: PLAN }, { session: false }))).toMatchObject({ workflow: { status: "failed" }, terminal: true });
  });
});

describe("plan.run derives its registration facts from the document", () => {
  test("derives the development anchors from a create directive and main_worktree_branch", async () => {
    const world = await fixture(PLAN, "Entry plan", { working_branch: "create feature/derived from release", main_worktree_branch: "release" });
    expect((await cmd(world, "plan.run", { planFile: `plans/${PLAN}.md`, plan: PLAN })).status).toBe("ok");
    const state = (await readExecutionState({ harnessDir: world.harness })).data;
    expect(state.workflows.find((entry) => entry.state.id === PLAN)?.state.branch).toMatchObject({ base: "release", work: "feature/derived", target: "release" });
  });

  test("derives the report-only completion policy and refuses when it is undeclared", async () => {
    const world = await fixture(PLAN, "Entry plan", {
      delivery_kind: "verification/report-only", completion_policy: "evidence-backed report", working_branch: "feature/report", main_worktree_branch: "main",
    });
    expect((await cmd(world, "plan.run", { planFile: `plans/${PLAN}.md`, plan: PLAN })).status).toBe("ok");
    const state = (await readExecutionState({ harnessDir: world.harness })).data;
    expect(state.workflows.find((entry) => entry.state.id === PLAN)?.state.completion_policy).toBe("evidence-backed report");

    const missing = await fixture("plan-missing-policy", "Missing policy", {
      delivery_kind: "verification/report-only", working_branch: "feature/report", main_worktree_branch: "main",
    });
    expect(await cmd(missing, "plan.run", { planFile: "plans/plan-missing-policy.md", plan: "plan-missing-policy" }))
      .toMatchObject({ status: "usage", code: "command.invalid-input" });
    expect(await workflowIds(missing.harness)).toEqual([]);
  });

  test("refuses before writing when a different workflow already executes the plan", async () => {
    const world = await fixture();
    expect((await registerPlan(world, { workflow: "wf-other", branchWork: "feature/other" })).status).toBe("ok");
    expect(await cmd(world, "plan.run", { planFile: `plans/${PLAN}.md`, plan: PLAN }))
      .toMatchObject({ status: "refused", code: "plan.run-target-conflict" });
    expect(await workflowIds(world.harness)).toEqual(["wf-other"]);
  });

  test("replays through the registration transaction instead of synthesizing a receipt", async () => {
    const world = await fixture();
    const first = okData(await runPlan(world));
    const retry = okData(await runPlan(world));
    expect(retry.registration).toEqual(first.registration);
    expect(await workflowIds(world.harness)).toEqual([PLAN]);
  });
});

describe("mode and selector validation refuses before any write", () => {
  test("recover and adopt are mutually exclusive, and recover keeps its contract", async () => {
    const world = await fixture();
    expect(await cmd(world, "workflow.resume", { workflow: PLAN, recover: true, adopt: true, reason: "r", operation: "o" })).toMatchObject({ status: "usage" });
    expect(await cmd(world, "workflow.resume", { workflow: PLAN, recover: true, reason: "r", priorSession: "s1" })).toMatchObject({ status: "usage" });
    expect(await workflowIds(world.harness)).toEqual([]);
  });

  test("rejects a recovery field on an ordinary resume and a normal field on an adoption", async () => {
    const world = await fixture();
    await runPlan(world);
    expect(await cmd(world, "workflow.resume", { workflow: PLAN, attestation: "a.json" })).toMatchObject({ status: "usage" });
    expect(await cmd(world, "workflow.resume", { workflow: PLAN, adopt: true, reason: "r", priorSession: "s1" })).toMatchObject({ status: "usage" });
  });

  test("a resumeRef must agree with an explicit workflow selector and binds through the original reference", async () => {
    const world = await fixture();
    expect((await registerPlan(world)).status).toBe("ok");
    const bound = await executePlan("workflow.resume.bind", { workflow: PLAN, operation: "bind-ref", harness: world.harness }, { ...context(), cwd: world.base });
    // see packages/engine/src/domains/workflow/execution-session.ts
    const ref = encodeExecutionSessionRef(okData(bound).data as never);
    expect(await cmd(world, "workflow.resume", { workflow: "wf-elsewhere", resumeRef: ref })).toMatchObject({ status: "usage" });
    const resumed = await cmd(world, "workflow.resume", { resumeRef: ref, operation: "resume-ref" });
    expect(resumed.status).toBe("ok");
    expect(okData(resumed)).toMatchObject({ workflowId: PLAN, status: "running", replayed: true });
  });
});

describe("terminal receipts are read through the terminal-aware contract", () => {
  test("a failed close is readable, resumable and its status never pretends to be completed", async () => {
    const world = await fixture();
    await runPlan(world);
    await cmd(world, "workflow.close", { workflow: PLAN, outcome: "failed", reason: "fixture failure" });
    expect(okData(await cmd(world, "workflow.status", { workflow: PLAN }, { session: false }))).toMatchObject({ workflow: { id: PLAN, status: "failed" }, terminal: true });
    expect(okData(await cmd(world, "workflow.resume", { workflow: PLAN, reason: "fixture recovery", operation: "resume-failed" }))).toMatchObject({ workflowId: PLAN, status: "running" });
  });

  test("a completed report-only close is terminal and plan.done reads it as delivered", async () => {
    const { world, evidence } = await reportOnlyWorld("done-report");
    expect((await cmd(world, "workflow.close", { workflow: PLAN, reason: "fixture close" })).status).toBe("ok");
    expect(okData(await cmd(world, "workflow.status", { workflow: PLAN }, { session: false }))).toMatchObject({ workflow: { status: "completed" }, terminal: true });
    // see packages/engine/src/domains/workflow/execution-read.ts
    rmSync(evidence);
    const replayData = okData(await cmd(world, "plan.done", { plan: PLAN, file: evidence }));
    expect(replayData).toMatchObject({ workflowId: PLAN, replayed: false, historicalRead: true, terminal: true });
    expect(await cmd(world, "plan.done", { plan: PLAN, file: evidence, sessionRef: "not-a-session-ref" })).toMatchObject({ status: "usage" });
    expect(okData(await cmd(world, "plan.done", { plan: PLAN, file: evidence, operation: "done-report" }))).toMatchObject({ replayed: true, historicalRead: false });
    expect(replayData.completion).toMatchObject({ delivery: { complete: true, terminal: true, recorded: true } });
    expect((replayData.completion as { implementation?: { evidence?: unknown } }).implementation?.evidence).toBe(evidence);
    expect(replayData.recorded).toMatchObject({ completion: expect.any(Object) });
    expect(await cmd(world, "plan.done", { plan: PLAN, file: evidence, operation: "unknown-completion" })).toMatchObject({ status: "usage" });
    expect(await cmd(world, "plan.done", { plan: PLAN, file: evidence, operation: "done-report" })).toMatchObject({ status: "ok" });

    // see packages/engine/src/kernel/coordination-primitives.ts (CompletionRecord)
    await withStore(world.harness, "write", (legacyStore) => {
      const row = legacyStore.db.prepare("select coordination_json from execution_plans where workflow_id = ? and plan_id = ?").get(PLAN, PLAN) as { coordination_json: string };
      const coordination = JSON.parse(row.coordination_json) as { completion?: { evidence_file?: unknown } };
      if (coordination.completion !== undefined) delete coordination.completion.evidence_file;
      legacyStore.db.prepare("update execution_plans set coordination_json = ? where workflow_id = ? and plan_id = ?").run(JSON.stringify(coordination), PLAN, PLAN);
    });
    const legacyData = okData(await cmd(world, "plan.done", { plan: PLAN, file: evidence, operation: "done-report" }));
    expect(String((legacyData.completion as { implementation?: { evidence?: unknown } }).implementation?.evidence)).toMatch(/qc-consolidated\.md$/);

    const authority = await readExecutionState({ harnessDir: world.harness });
    const fullRef = encodeExecutionSessionRef({ storeId: authority.storeId, epoch: authority.epoch, workflowId: PLAN, role: "coordinator", sessionId: SESSION });
    expect((await cmd(world, "plan.done", { plan: PLAN, sessionRef: fullRef, file: evidence })).status).toBe("ok");
    const wrongRef = encodeExecutionSessionRef({ storeId: authority.storeId, epoch: authority.epoch + 1, workflowId: PLAN, role: "coordinator", sessionId: SESSION });
    expect(await cmd(world, "plan.done", { plan: PLAN, sessionRef: wrongRef, file: evidence })).toMatchObject({ status: "usage" });
    const foreignRef = encodeExecutionSessionRef({ storeId: authority.storeId, epoch: authority.epoch, workflowId: PLAN, role: "coordinator", sessionId: "foreign-session" });
    expect(await cmd(world, "plan.done", { plan: PLAN, sessionRef: foreignRef, file: evidence })).toMatchObject({ status: "usage" });
  });
});

describe("the independent-review regressions", () => {
  test("the old registration path refuses a second ACTIVE workflow for one plan target", async () => {
    const world = await fixture();
    await runPlan(world);
    expect(await registerPlan(world, { workflow: "wf-second", branchWork: "feature/second" }))
      .toMatchObject({ status: "refused", code: "execution.plan-target-conflict" });
    expect(await workflowIds(world.harness)).toEqual([PLAN]);
  });

  test("an iteration carrying the plan does not block plan.run from owning it", async () => {
    const world = await fixture();
    await seedIteration(world);
    expect(okData(await runPlan(world))).toMatchObject({ workflowId: PLAN, planId: PLAN });
    expect(okData(await cmd(world, "plan.status", { plan: PLAN }, { session: false }))).toMatchObject({ workflowId: PLAN, plan: { id: PLAN } });
  });

  test("iteration row then plan.run lets plan.done resolve the plan owner without --workflow", async () => {
    const world = await fixture();
    await seedIteration(world);
    expect((await runPlan(world)).status).toBe("ok");
    const worktree = featureWorktree(world, "feature/entry", "entry-checkout");
    expect((await cmd(world, "plan.prepare", { workflow: PLAN, plan: PLAN, worktreePath: worktree, workingBranch: "feature/entry" })).status).toBe("ok");
    await stepToInReview(world);
    const evidence = writeCompletionEvidence(world);
    const done = await cmd(world, "plan.done", { plan: PLAN, file: evidence });
    expect(done.status).toBe("ok");
    expect(okData(done).completion).toMatchObject({ implementation: { complete: true } });
  });

  test("plan.done success publishes the lawful workflow-close next", async () => {
    const { world, evidence } = await completedWorld();
    const done = await cmd(world, "plan.done", { workflow: PLAN, plan: PLAN, file: evidence });
    expect(done.status).toBe("ok");
    expect(done.next?.some((argv) => argv.slice(1, 3).join(" ") === "workflow close")).toBe(true);
  });

  test("plan.status preserves coordination.workflow-not-found for a mistyped workflow", async () => {
    const world = await fixture();
    await runPlan(world);
    expect(await cmd(world, "plan.status", { workflow: "wf-typo", plan: PLAN }, { session: false }))
      .toMatchObject({ status: "refused", code: "coordination.workflow-not-found" });
  });

  test("plan.run preparation accepts configuration without a worktree pair", async () => {
    const world = await fixture();
    expect(okData(await runPlan(world, { findingsCleanup: "allow-residual" })).preparation).toBeDefined();
    const status = okData(await cmd(world, "plan.status", { workflow: PLAN, plan: PLAN }, { session: false }));
    expect(status.findings).toMatchObject({ ok: true });
    expect(status.prepared).toMatchObject({ acceptanceGate: "pm-acceptance", findingsCleanup: "allow-residual" });
    expect(status.progress).toBeNull();
    expect(okData(await cmd(world, "plan.status", { workflow: PLAN, plan: PLAN, mode: "zero-residual" }, { session: false })).findings)
      .toMatchObject({ whatIf: true, mode: "zero-residual" });
  });

  test("a retry without --operation reuses the registration-derived bind and prepare receipts", async () => {
    const world = await fixture();
    const worktree = featureWorktree(world, "feature/stable", "stable-checkout");
    const first = okData(await runPlan(world, { worktreePath: worktree, workingBranch: "feature/stable", branchWork: "feature/stable" }));
    const retry = okData(await runPlan(world, { worktreePath: worktree, workingBranch: "feature/stable", branchWork: "feature/stable" }));
    expect((retry.binding as { operationId?: unknown }).operationId).toBe((first.binding as { operationId?: unknown }).operationId);
    expect((retry.preparation as { operationId?: unknown }).operationId).toBe((first.preparation as { operationId?: unknown }).operationId);
  });

  test("a changed preparation payload gets its own operation instead of colliding", async () => {
    const world = await fixture();
    const firstData = okData(await runPlan(world, { findingsCleanup: "allow-residual" }));
    const secondData = okData(await runPlan(world, { findingsCleanup: "zero-residual" }));
    expect((secondData.preparation as { operationId?: unknown }).operationId)
      .not.toBe((firstData.preparation as { operationId?: unknown }).operationId);
  });

  test("workflow.resume does not publish the sessionRef field it cannot consume", async () => {
    const { getExecutionEntryCommandDefinitions } = await import("../src/families/execution-entries.js");
    const definition = getExecutionEntryCommandDefinitions().find((entry) => entry.id === "workflow.resume");
    expect(definition?.input instanceof Object && "shape" in definition.input && Object.keys(definition.input.shape as object).includes("sessionRef")).toBe(false);
  });

  test("terminal workflow status filters its plan rows and names the terminal next steps", async () => {
    const { world, evidence } = await completedWorld();
    await cmd(world, "plan.done", { workflow: PLAN, plan: PLAN, file: evidence });
    expect((await cmd(world, "workflow.close", { workflow: PLAN, outcome: "failed", reason: "fixture failure" })).status).toBe("ok");
    const rows = await cmd(world, "workflow.status", { workflow: PLAN, plan: PLAN }, { session: false });
    expect(okData(rows)).toMatchObject({ terminal: true, plans: [{ id: PLAN, status: "Done" }] });
    expect(rows.next?.some((argv) => argv.slice(1, 3).join(" ") === "workflow resume")).toBe(true);
    expect(await cmd(world, "workflow.status", { workflow: PLAN, plan: "absent" }, { session: false }))
      .toMatchObject({ status: "refused", code: "coordination.plan-not-found" });
  });

  test("plan.done resolves its workflow id from the completion receipt when --workflow is omitted", async () => {
    const { world, evidence } = await completedWorld();
    expect(okData(await cmd(world, "plan.done", { plan: PLAN, file: evidence }))).toMatchObject({ completion: { delivery: { terminal: false, unknown: false } } });
  });

  test("an adopted completed header still replays plan.done from its retained plan rows", async () => {
    const { world, evidence } = await reportOnlyClosedWorld();
    const adopted = await cmd(world, "workflow.resume", { workflow: PLAN, adopt: true, reason: "fixture adoption", operation: "adopt-op" }, { sessionId: "adopter-session" });
    expect(adopted).toMatchObject({ status: "ok", command: "workflow.resume" });
    expect(okData(adopted)).toMatchObject({ mode: "adopt", workflowId: PLAN });
    expect(JSON.stringify(adopted)).not.toContain("workflowToken");
    const authority = await readExecutionState({ harnessDir: world.harness });
    const adopterRef = encodeExecutionSessionRef({ storeId: authority.storeId, epoch: authority.epoch, workflowId: PLAN, role: "coordinator", sessionId: "adopter-session" });
    expect((await cmd(world, "plan.done", { plan: PLAN, sessionRef: adopterRef, file: evidence }, { sessionId: "adopter-session" })).status).toBe("ok");
    expect(okData(await cmd(world, "plan.done", { plan: PLAN, operation: "report-done", file: evidence }, { sessionId: "adopter-session" }))).toMatchObject({ replayed: true, historicalRead: false });
    expect(await readOperationReceipt({ harnessDir: world.harness }, "adopt-op")).not.toBeNull();
    expect(await cmd(world, "plan.done", { workflow: PLAN, plan: PLAN, operation: "adopt-op", file: evidence }, { sessionId: "adopter-session" })).toMatchObject({ status: "usage" });
    expect(okData(await cmd(world, "plan.done", { workflow: PLAN, plan: PLAN, file: evidence })).completion).toMatchObject({ delivery: { complete: true, terminal: true } });
  });

  test("a reopen resume retry replays its recorded transition before the running-reason rule", async () => {
    const world = await fixture();
    await runPlan(world);
    await cmd(world, "workflow.close", { workflow: PLAN, outcome: "failed", reason: "fixture failure" });
    expect((await cmd(world, "workflow.resume", { workflow: PLAN, reason: "fixture recovery", operation: "resume-replay" })).status).toBe("ok");
    const reopenReceipt = await readOperationReceipt({ harnessDir: world.harness }, "resume-replay.reopen");
    expect(reopenReceipt).not.toBeNull();
    const beforeRetry = (await readExecutionState({ harnessDir: world.harness })).data;
    const retry = await cmd(world, "workflow.resume", { workflow: PLAN, reason: "fixture recovery", operation: "resume-replay" });
    expect(retry.status).toBe("ok");
    const transition = (okData(retry).steps as { replayedTransition?: { receipt?: unknown } }).replayedTransition;
    expect(transition?.receipt).toEqual(tokenFree(reopenReceipt!.result));
    const serialized = JSON.stringify(transition);
    expect(serialized).not.toContain('"token"');
    expect(serialized).not.toContain("workflowToken");
    expect(serialized).not.toContain("planTokens");
    expect(await readOperationReceipt({ harnessDir: world.harness }, "resume-replay.running")).toBeNull();
    expect((await readExecutionState({ harnessDir: world.harness })).data).toEqual(beforeRetry);
    expect(await cmd(world, "workflow.resume", { workflow: PLAN, reason: "different reason", operation: "resume-replay" })).toMatchObject({ status: "usage" });
  });

  test("an unpinned identical resume retry replays the newest transition", async () => {
    const world = await fixture();
    await runPlan(world);
    await cmd(world, "workflow.close", { workflow: PLAN, outcome: "failed", reason: "fixture failure" });
    expect((await cmd(world, "workflow.resume", { workflow: PLAN, reason: "natural retry" })).status).toBe("ok");
    const opCount = () => withStore(world.harness, "read", (s) => (s.db.prepare("select count(*) as total from execution_operations where workflow_id = ? and plan_id is null").get(PLAN) as { total: number }).total);
    const count = await opCount();
    const beforeRetry = (await readExecutionState({ harnessDir: world.harness })).data;
    expect(okData(await cmd(world, "workflow.resume", { workflow: PLAN, reason: "natural retry" }))).toMatchObject({ replayed: true, steps: { replayedTransition: { kind: "reopen", replayed: true } } });
    expect(await opCount()).toBe(count);
    expect((await readExecutionState({ harnessDir: world.harness })).data).toEqual(beforeRetry);
    const changed = await cmd(world, "workflow.resume", { workflow: PLAN, reason: "different natural reason" });
    expect(changed).toMatchObject({ status: "ok", code: "workflow.resume.ok" });
    expect((okData(changed).steps as { replayedTransition?: unknown; bindReason?: string }).replayedTransition).toBeUndefined();
    expect((okData(changed).steps as { bindReason?: string }).bindReason).toBe("different natural reason");
    const bindRow = await withStore(world.harness, "read", (s) => s.db.prepare("select result_json from execution_operations where workflow_id = ? and plan_id is null and operation_id like '%.bind' order by rowid desc limit 1").get(PLAN) as { result_json: string } | undefined);
    expect(bindRow !== undefined ? JSON.parse(bindRow.result_json) : undefined).toMatchObject({ reason: "different natural reason" });
  });

  test("an unpinned replay fences resumeRef and ignores a suffix-only receipt", async () => {
    const world = await fixture();
    await runPlan(world);
    await cmd(world, "workflow.close", { workflow: PLAN, outcome: "failed", reason: "fixture failure" });
    expect((await cmd(world, "workflow.resume", { workflow: PLAN, reason: "fenced retry" })).status).toBe("ok");
    const authority = await readExecutionState({ harnessDir: world.harness });
    const validRef = encodeExecutionSessionRef({ storeId: authority.storeId, epoch: authority.epoch, workflowId: PLAN, role: "coordinator", sessionId: SESSION });
    const foreignRef = encodeExecutionSessionRef({ storeId: authority.storeId, epoch: authority.epoch, workflowId: PLAN, role: "coordinator", sessionId: "foreign-session" });
    expect(await cmd(world, "workflow.resume", { workflow: PLAN, reason: "fenced retry", resumeRef: foreignRef })).toMatchObject({ status: "refused", code: "workflow.resume-ref-mismatch" });
    expect(okData(await cmd(world, "workflow.resume", { workflow: PLAN, reason: "fenced retry", resumeRef: validRef }))).toMatchObject({ replayed: true, steps: { replayedTransition: { kind: "reopen" } } });
    // see packages/engine/src/domains/workflow/execution-store.ts (readLatestTransitionReceipt)
    await withStore(world.harness, "write", (store) => {
      store.db.prepare("insert into execution_operations(epoch, operation_id, request_hash, store_id, workflow_id, plan_id, result_json, committed_at) values (?, ?, ?, ?, ?, null, ?, ?)").run(
        authority.epoch, "evidence.running", "shadow", authority.storeId, PLAN,
        JSON.stringify({ slim: true, storeId: authority.storeId, epoch: authority.epoch, reason: "fenced retry" }), new Date().toISOString(),
      );
    });
    expect(okData(await cmd(world, "workflow.resume", { workflow: PLAN, reason: "fenced retry" }))).toMatchObject({ replayed: true, steps: { replayedTransition: { kind: "reopen" } } });
  });

  test("a fresh running lifecycle accepts --reason on bind, replays idempotently, and refuses changed or added reasons", async () => {
    const world = await fixture();
    await runPlan(world);
    const bound = await cmd(world, "workflow.resume", { workflow: PLAN, reason: "fresh bind note", operation: "fresh-probe" });
    expect(bound).toMatchObject({ status: "ok", code: "workflow.resume.ok" });
    expect((okData(bound).steps as { bindReason?: string }).bindReason).toBe("fresh bind note");
    expect(await readOperationReceipt({ harnessDir: world.harness }, "fresh-probe.running")).toBeNull();
    expect(await readOperationReceipt({ harnessDir: world.harness }, "fresh-probe.reopen")).toBeNull();
    expect((await readOperationReceipt({ harnessDir: world.harness }, "fresh-probe.bind"))?.result).toMatchObject({ reason: "fresh bind note" });
    expect(okData(await cmd(world, "workflow.resume", { workflow: PLAN, reason: "fresh bind note", operation: "fresh-probe" }))).toMatchObject({ replayed: true, steps: { bindReason: "fresh bind note" } });
    expect(await cmd(world, "workflow.resume", { workflow: PLAN, reason: "changed bind note", operation: "fresh-probe" })).toMatchObject({ status: "usage", code: "command.invalid-input" });

    const unbound = await fixture();
    expect((await registerPlan(unbound, { planFile: join(unbound.harness, "plans", `${PLAN}.md`), branchBase: "main" })).status).toBe("ok");
    expect(await cmd(unbound, "workflow.resume", { workflow: PLAN, operation: "no-reason-probe" })).toMatchObject({ status: "ok", code: "workflow.resume.ok" });
    expect(await cmd(unbound, "workflow.resume", { workflow: PLAN, reason: "added note", operation: "no-reason-probe" })).toMatchObject({ status: "usage", code: "command.invalid-input" });

    expect((await cmd(world, "workflow.close", { workflow: PLAN, outcome: "failed", reason: "fixture stop" })).status).toBe("ok");
    expect((await cmd(world, "workflow.resume", { workflow: PLAN, reason: "first intent", operation: "pinned-probe" })).status).toBe("ok");
    expect(await cmd(world, "workflow.resume", { workflow: PLAN, reason: "changed reason", operation: "pinned-probe" })).toMatchObject({ status: "usage", code: "command.invalid-input" });
  });

  test("a corrupt recorded receipt surfaces the named store refusal at workflow.resume", async () => {
    const world = await fixture();
    await runPlan(world);
    expect((await cmd(world, "plan.progress", { workflow: PLAN, plan: PLAN, progress: { status: "InProgress", summary: "seed", evidence_paths: [] }, operation: "corrupt-seed" })).status).toBe("ok");
    await withStore(world.harness, "write", (store) => {
      store.db.prepare("update execution_operations set operation_id = ?, result_json = ? where operation_id = ?").run("corrupt-op.running", "{", "corrupt-seed");
    });
    expect(await cmd(world, "workflow.resume", { workflow: PLAN, reason: "replay", operation: "corrupt-op" })).toMatchObject({ status: "refused", code: "store.corrupt" });
  });

  test("a leaf with an existing coordinator binding keeps the binding-through plan actions", async () => {
    const world = await fixture();
    await runPlan(world);
    await bind(world, PLAN);
    const leaf = { leafSeat: true as const };
    const worktree = featureWorktree(world, "feature/entry", "leaf-checkout");
    expect((await cmd(world, "plan.prepare", { workflow: PLAN, plan: PLAN, worktreePath: worktree, workingBranch: "feature/entry" }, leaf)).status).toBe("ok");
    expect((await cmd(world, "plan.progress", { workflow: PLAN, plan: PLAN, progress: { status: "InProgress", summary: "leaf step", evidence_paths: [] } }, leaf)).status).toBe("ok");
    expect((await cmd(world, "plan.issue-add", { workflow: PLAN, plan: PLAN, entries: [residualEntry("leaf-issue")], operation: "leaf-issue-add" }, leaf)).status).toBe("ok");
    const issue = (await listIssues({ harnessDir: world.harness }, {})).items[0]!;
    const detail = await getIssue({ harnessDir: world.harness }, issue.id);
    expect((await cmd(world, "plan.issue-close", {
      workflow: PLAN, plan: PLAN, issue: detail.id, disposition: "resolved", expectIssue: detail.revision,
      evidence: { reason: "fixed", references: ["p-1"], alignmentRef: "qa-gate:accepted" }, operation: "leaf-issue-close",
    }, leaf)).status).toBe("ok");
    expect((await getIssue({ harnessDir: world.harness }, detail.id)).disposition).toBe("resolved");

    const before = await storedExecution(world.harness);
    const registerWorktree = featureWorktree(world, "feature/leaf-register", "leaf-register-checkout");
    for (const [id, probe, code] of [
      ["plan.run", { planFile: join(tmpdir(), "absent-plan.md") }, "coordination.leaf-seat"],
      ["plan.done", { plan: PLAN, file: join(tmpdir(), "absent-evidence.json") }, "coordination.leaf-seat"],
      ["workflow.resume", { workflow: PLAN, reason: "leaf" }, "coordination.leaf-seat"],
      ["worktree.register", { workflow: PLAN, path: registerWorktree, purpose: "review", reason: "leaf checkout" }, "coordination.leaf-seat"],
      ["iteration.run", { compass: "iter-leaf" }, "iteration.run.leaf-seat"],
      ["session.run", { workflow: PLAN, argv: ["true"] }, "session.run.leaf-seat"],
    ] as const) {
      expect(await cmd(world, id, probe, leaf), id).toMatchObject({ status: "refused", code });
    }
    expect(await storedExecution(world.harness)).toEqual(before);
  });

  test("a leaf without an existing coordinator binding is refused on binding-through plan actions", async () => {
    const world = await fixture();
    await runPlan(world);
    const unboundLeaf = { sessionId: "unbound-leaf-session", leafSeat: true as const };
    const before = await storedExecution(world.harness);
    const issueCount = (await listIssues({ harnessDir: world.harness }, {})).total;
    for (const [id, probe] of [
      ["plan.prepare", { workflow: PLAN, plan: PLAN, worktreePath: join(world.base, "unbound-checkout"), workingBranch: "feature/unbound" }],
      ["plan.progress", { workflow: PLAN, plan: PLAN, progress: { status: "InProgress", summary: "unbound", evidence_paths: [] } }],
      ["plan.issue-add", { workflow: PLAN, plan: PLAN, entries: [residualEntry("unbound-issue")], operation: "unbound-issue-add" }],
      ["plan.issue-close", { workflow: PLAN, plan: PLAN, issue: "missing-issue", disposition: "resolved", expectIssue: 0, evidence: { reason: "fixed", references: ["p-1"], alignmentRef: "qa-gate:accepted" }, operation: "unbound-issue-close" }],
    ] as const) {
      expect(await cmd(world, id, probe, unboundLeaf), id).toMatchObject({ status: "refused", code: "coordination.identity-mismatch" });
    }
    expect(await storedExecution(world.harness)).toEqual(before);
    expect((await listIssues({ harnessDir: world.harness }, {})).total).toBe(issueCount);
  });

  test("every new coordinator entry refuses a leaf before any store work", async () => {
    const leaf = { ...context(), leafSeat: true as const };
    for (const [id, probe] of [
      ["plan.run", { planFile: join(tmpdir(), "absent-plan.md") }],
      ["plan.done", { plan: PLAN, file: join(tmpdir(), "absent-evidence.json") }],
      ["workflow.resume", { workflow: PLAN, reason: "leaf" }],
      ["workflow.close", { workflow: PLAN, outcome: "failed", reason: "leaf" }],
      ["workflow.cleanup", { workflow: PLAN, reason: "leaf" }],
    ] as const) {
      expect(await executeCommand(id, probe, leaf), id).toMatchObject({ status: "refused", code: "coordination.leaf-seat" });
    }
    const world = await fixture();
    await runPlan(world);
    expect((await cmd(world, "workflow.status", { workflow: PLAN }, { leafSeat: true })).status).toBe("ok");
    expect(await cmd(world, "plan.status", { plan: PLAN }, { leafSeat: true })).toMatchObject({ status: "ok" });
  });

  test("plan.status reports store corruption without a retry recovery", async () => {
    const world = await fixture();
    await runPlan(world);
    await withStore(world.harness, "write", (store) => {
      store.db.prepare("update execution_registry set entry_json = ? where workflow_id = ?").run("{", PLAN);
    });
    const status = await cmd(world, "plan.status", { plan: PLAN });
    expect(status).toMatchObject({ status: "refused", code: "store.corrupt" });
    if (status.status === "refused") {
      const recovery = String((status.details as { recovery?: unknown } | undefined)?.recovery ?? "");
      expect(recovery).toContain("Preserve the store.db exactly where it is");
      expect(recovery).not.toContain("retry mstar plan status");
    }
    const empty = join(world.base, "uninitialized");
    mkdirSync(join(empty, ".mstar"), { recursive: true });
    const inactive = await executeCommand("plan.status", { plan: PLAN, harness: join(empty, ".mstar") }, { ...context(), cwd: empty });
    expect(inactive).toMatchObject({ status: "refused", code: "store.not-initialized" });
    if (inactive.status === "refused") {
      const bootstrap = String((inactive.details as { recovery?: unknown } | undefined)?.recovery ?? "");
      expect(bootstrap).toContain("mstar harness init");
      expect(bootstrap).toContain("mstar store init");
      expect(bootstrap).not.toContain("status validate");
    }
  });

  test.each([
    ["a staged authority directs activation, not a fresh init", "update execution_meta set authority_state = 'staged' where id = 1", "execution.not-active", "docs/migration-6.0.md"],
    ["another schema generation keeps the preserve-and-handoff recovery", "update schema_version set name = 'other-generation' where version = 1", "store.schema-unsupported", "Preserve the refused store file untouched"],
  ] as const)("%s", async (_title, sql, code, recoveryNeedle) => {
    const world = await fixture();
    await runPlan(world);
    await withStore(world.harness, "write", (store) => { store.db.prepare(sql).run(); });
    const result = await cmd(world, "plan.status", { plan: PLAN });
    expect(result).toMatchObject({ status: "refused", code });
    if (result.status === "refused") {
      expect(String((result.details as { recovery?: unknown } | undefined)?.recovery ?? "")).toContain(recoveryNeedle);
    }
  });

  test("plan verbs publish only their consumed fields", () => {
    const definitions = getPlanCommandDefinitions();
    const keys = (id: string) => {
      const def = definitions.find((entry) => entry.id === id);
      if (def === undefined) throw new Error(`missing ${id}`);
      return def.input instanceof z.ZodObject ? Object.keys(def.input.shape).sort() : [];
    };
    const options = (id: string) => {
      const def = definitions.find((entry) => entry.id === id);
      if (def === undefined) throw new Error(`missing ${id}`);
      return def.cli.options.filter((option) => option.context === undefined).map((option) => option.key).sort();
    };
    const issueAdd = ["entries", "expect", "file", "harness", "operation", "plan", "sessionRef", "workflow"];
    const issueClose = ["disposition", "evidence", "expect", "expectIssue", "file", "harness", "issue", "operation", "plan", "sessionRef", "workflow"];
    expect(keys("plan.prepare")).toEqual(["expect", "findingsCleanup", "harness", "operation", "plan", "protectWorktreePath", "sessionRef", "unprotectWorktreePath", "workflow", "workingBranch", "worktreePath"]);
    expect(keys("plan.progress")).toEqual(["expect", "file", "harness", "operation", "plan", "progress", "sessionRef", "workflow"]);
    expect(keys("plan.issue-add")).toEqual(issueAdd);
    expect(options("plan.issue-add")).toEqual(issueAdd);
    expect(keys("plan.issue-close")).toEqual(issueClose);
    expect(options("plan.issue-close")).toEqual(issueClose);
  });

  test("direct executeCommand refuses an unknown top-level key before the handler writes", async () => {
    const world = await fixture();
    await runPlan(world);
    await bind(world, PLAN);
    const token = (await readExecutionAuthority({ harnessDir: world.harness }, { workflowId: PLAN, planId: PLAN })).token;
    expect((await cmd(world, "plan.issue-add", { workflow: PLAN, plan: PLAN, operation: "stray-fixture-add", entries: [residualEntry("stray-fixture")] })).status).toBe("ok");
    const issue = (await listIssues({ harnessDir: world.harness }, {})).items[0]!;
    const detail = await getIssue({ harnessDir: world.harness }, issue.id);
    const before = await storedExecution(world.harness);
    for (const [id, input, field] of [
      ["plan.prepare", { workflow: PLAN, plan: PLAN, worktreePath: join(world.base, "stray-prepare"), expect: token, operation: "stray-prepare", stray: 1 }, "stray"],
      ["plan.progress", { workflow: PLAN, plan: PLAN, progress: { status: "InProgress", summary: "stray", evidence_paths: [] }, expect: token, operation: "stray-progress", stray: 1 }, "stray"],
      ["plan.issue-add", { workflow: PLAN, plan: PLAN, operation: "stray-issue-add", entries: [residualEntry("stray-issue-add")], progress: {} }, "progress"],
      ["plan.issue-close", { workflow: PLAN, plan: PLAN, operation: "stray-issue-close", issue: detail.id, disposition: "resolved", expectIssue: detail.revision, evidence: { reason: "fixed" }, worktreePath: join(world.base, "stray-close") }, "worktreePath"],
    ] as const) {
      const envelope = await cmd(world, id, input);
      expect({ id, status: envelope.status, code: envelope.code }).toEqual({ id, status: "usage", code: "command.invalid-input" });
      const diagnostics = envelope.status === "usage" ? envelope.details?.diagnostics : undefined;
      const unrecognized = Array.isArray(diagnostics) ? diagnostics.filter((d): d is Record<string, unknown> => d !== null && typeof d === "object") : [];
      expect(unrecognized.some((d) => d.code === "unrecognized_keys" && String(d.message).includes(field))).toBe(true);
    }
    expect(await storedExecution(world.harness)).toEqual(before);
    expect((await listIssues({ harnessDir: world.harness }, {})).total).toBe(1);
  });

  test("a top-level sessionId still supplies the selector and the minimal plan issue calls bind", async () => {
    const world = await fixture();
    await runPlan(world);
    await bind(world, PLAN);
    expect((await cmd(world, "plan.issue-add", { workflow: PLAN, plan: PLAN, operation: "minimal-issue-add", sessionId: SESSION, entries: [residualEntry("minimal-issue")] }, { session: false })).status).toBe("ok");
    const issue = (await listIssues({ harnessDir: world.harness }, {})).items[0]!;
    const detail = await getIssue({ harnessDir: world.harness }, issue.id);
    expect((await cmd(world, "plan.issue-close", {
      workflow: PLAN, plan: PLAN, operation: "minimal-issue-close", sessionId: SESSION, issue: detail.id,
      disposition: "resolved", expectIssue: detail.revision, evidence: { reason: "fixed", references: ["p-1"], alignmentRef: "qa-gate:accepted" },
    }, { session: false })).status).toBe("ok");
    expect((await getIssue({ harnessDir: world.harness }, detail.id)).disposition).toBe("resolved");
  });

  test("the default findings verdict uses the prepared zero-residual policy", async () => {
    const world = await fixture();
    expect((await runPlan(world, { findingsCleanup: "zero-residual" })).status).toBe("ok");
    const status = okData(await cmd(world, "plan.status", { workflow: PLAN, plan: PLAN }, { session: false }));
    expect(status.prepared).toMatchObject({ findingsCleanup: "zero-residual" });
    expect(status.findings).toMatchObject({ mode: "zero-residual", effectiveMode: "zero-residual" });
    expect(okData(await cmd(world, "plan.status", { workflow: PLAN, plan: PLAN, mode: "allow-residual" }, { session: false })).findings)
      .toMatchObject({ whatIf: true, mode: "allow-residual", effectiveMode: "zero-residual" });
  });

  test("plan.run surfaces plan quality ceremony warnings for a new registration and skips them on replay", async () => {
    const soft = await fixture("plan-soft", "Soft plan");
    writeFileSync(join(soft.harness, "plans", "plan-soft.md"), contractlessPlan("plan-soft", "Soft plan"));
    const admitted = await runNamedPlan(soft, "plan-soft", { branchWork: "feature/soft" });
    expect(admitted.status).toBe("ok");
    expect(warningList(admitted).some((entry) => entry.code?.startsWith("lint.plan."))).toBe(true);
    expect(await workflowIds(soft.harness)).toEqual(["plan-soft"]);

    const broken = await fixture("plan-broken", "Broken plan");
    writeFileSync(join(broken.harness, "plans", "plan-broken.md"), "---\nplan_id: [\n---\n# Broken\n");
    expect((await runNamedPlan(broken, "plan-broken", { branchWork: "feature/broken" })).status).toBe("refused");
    expect(await workflowIds(broken.harness)).toEqual([]);

    const world = await fixture();
    expect((await runPlan(world)).status).toBe("ok");
    writeFileSync(join(world.harness, "plans", `${PLAN}.md`), contractlessPlan(PLAN, "Entry plan"));
    expect((await runPlan(world)).status).toBe("ok");
  });

  test("plan.run refuses a malformed plan frontmatter document with plan.run-quality", async () => {
    const world = await fixture("plan-malformed", "Bad plan");
    writeFileSync(join(world.harness, "plans", "plan-malformed.md"), "---\nplan_id: plan-malformed\nbad: [unclosed\n---\n# Bad plan\n");
    const result = await runNamedPlan(world, "plan-malformed");
    expect(result.status).toBe("refused");
    expect(result.code).toBe("plan.run-quality");
  });

  test("plan.run admits incomplete, unconfirmed or stale Goal Contract with advisory warnings", async () => {
    const warningText = (envelope: CommandEnvelope) => warningList(envelope).map((e) => `${e.code}: ${e.message}`).join("\n");
    for (const [id, content, needles] of [
      ["plan-incomplete", planDocument(`# Entry plan\n\n${CONTRACT.replace("### Non-goals\n", "")}`).replaceAll(PLAN, "plan-incomplete"), ["lint.plan.goal-contract.part"]],
      ["plan-unconfirmed", planDocument(`# Entry plan\n\n${CONTRACT}`, CONTRACT_DECLARATIONS.filter((l) => !l.startsWith("goal_contract_confirmation:"))).replaceAll(PLAN, "plan-unconfirmed"), ["goal_contract_confirmation"]],
      ["plan-stale", planDocument(`# Entry plan\n\n${contractWithRevision("r2")}`, CONTRACT_DECLARATIONS.map((l) => l.replace("goal_contract_revision: r1", "goal_contract_revision: r2"))).replaceAll(PLAN, "plan-stale"), ["lint.plan.goal-contract.stale", "goal_contract_confirmed_revision: r2"]],
    ] as const) {
      const world = await fixture(id, "Entry plan");
      writeFileSync(join(world.harness, "plans", `${id}.md`), content);
      const res = await runNamedPlan(world, id);
      expect(res.status).toBe("ok");
      const text = warningText(res);
      for (const needle of needles) expect(text).toContain(needle);
    }
  });

  test("renewing the contract clears admission warnings and an exact replay stays receipt-based", async () => {
    const world = await fixture();
    const planPath = join(world.harness, "plans", `${PLAN}.md`);
    writeFileSync(planPath, planDocument(`# Entry plan\n\n${contractWithRevision("r2")}`, CONTRACT_DECLARATIONS.map((line) => line.replace(": r1", ": r2"))));
    const recovered = okData(await runPlan(world));
    expect(recovered).toMatchObject({ workflowId: PLAN });
    expect(recovered.recovery).toBeUndefined();
    // see docs/adr/implemented/process/2026-12-21-rc7-light-ceremony-convergence.md
    writeFileSync(planPath, contractlessPlan(PLAN, "Entry plan"));
    expect(okData(await runPlan(world)).registration).toEqual(recovered.registration);
    expect(await workflowIds(world.harness)).toEqual([PLAN]);
  });

  test("workflow.close accepts inline compound flags without a temp JSON file and validates combinations", async () => {
    const { world, evidence } = await completedWorld();
    expect((await cmd(world, "plan.done", { workflow: PLAN, plan: PLAN, file: evidence })).status).toBe("ok");
    for (const invalid of [
      { workflow: PLAN, compoundReason: "no outcome" },
      { workflow: PLAN, compoundOutcome: "skipped" },
      { workflow: PLAN, outcome: "failed", reason: "nope", compoundOutcome: "created" },
    ]) {
      expect(await cmd(world, "workflow.close", invalid)).toMatchObject({ status: "usage", exitCode: 2 });
    }
    const closed = await cmd(world, "workflow.close", { workflow: PLAN, compoundOutcome: "skipped", compoundReason: "small bounded fix" });
    expect(closed.status).toBe("ok");
    expect(warningList(closed).some((entry) => entry.code === "delivery.compound-advisory")).toBe(false);
  });

  test("plan.prepare auto-resolves --workflow from --plan when unambiguous", async () => {
    const world = await fixture();
    expect((await runPlan(world)).status).toBe("ok");
    expect((await cmd(world, "plan.prepare", { plan: PLAN, findingsCleanup: "zero-residual" })).status).toBe("ok");
    expect(okData(await cmd(world, "plan.status", { workflow: PLAN, plan: PLAN }, { session: false })).prepared).toMatchObject({ findingsCleanup: "zero-residual" });
  });

  test("workflow.resume --adopt preserves adopt next on missing attestation file", async () => {
    const world = await fixture();
    await runPlan(world);
    await cmd(world, "workflow.close", { workflow: PLAN, outcome: "stopped", reason: "fixture stop" });
    const refused = await cmd(world, "workflow.resume", { workflow: PLAN, adopt: true, reason: "adopt retry", attestation: join(world.harness, "missing-attestation.json") });
    expect(refused.status).toBe("refused");
    const next = refused.next ?? [];
    expect(next.length).toBeGreaterThan(0);
    expect(next[0]).toContain("--adopt");
    expect(next[0]).not.toContain("--recover");
  });

  test("a recovery session that only closed the header is not an adopter", async () => {
    const { world, evidence } = await reportOnlyWorld("done-recover");
    expect((await cmd(world, "workflow.resume", { workflow: PLAN, recover: true, priorSession: SESSION, reason: "fixture recovery", operation: "recover-op" }, { sessionId: "recovery-session" })).status).toBe("ok");
    expect((await cmd(world, "workflow.close", { workflow: PLAN, operation: "close-after-recovery", reason: "fixture close" }, { sessionId: "recovery-session" })).status).toBe("ok");
    const authority = await readExecutionState({ harnessDir: world.harness });
    const recoveryRef = encodeExecutionSessionRef({ storeId: authority.storeId, epoch: authority.epoch, workflowId: PLAN, role: "coordinator", sessionId: "recovery-session" });
    for (const extra of [{ sessionRef: recoveryRef }, { operation: "done-recover" }, {}]) {
      expect(await cmd(world, "plan.done", { plan: PLAN, file: evidence, ...extra }, { sessionId: "recovery-session" })).toMatchObject({ status: "usage" });
    }
  });

  test("plan.done refuses a leaf before any replay or read", async () => {
    const world = await fixture();
    expect(await cmd(world, "plan.done", { workflow: PLAN, plan: PLAN, file: join(world.harness, "plans", "absent.json") }, { leafSeat: true }))
      .toMatchObject({ status: "refused", code: "coordination.leaf-seat" });
  });
});

describe("the coordinator-only entries claim no leaf route", () => {
  test("plan.run and plan.done are not leaf-readable while plan.status and workflow.status are", async () => {
    const { isCoordinatorSeatCommand } = await import("../src/coordinator-seat-index.js");
    for (const id of ["plan.run", "plan.done", "workflow.resume", "workflow.close", "workflow.cleanup"]) expect(isCoordinatorSeatCommand(id)).toBe(true);
    for (const id of ["plan.status", "workflow.status"]) expect(isCoordinatorSeatCommand(id)).toBe(false);
  });
});

describe("execution cohort navigation inventory", () => {
  test("worktree, iteration and workflow-note outcomes have explicit wrapped classifications", () => {
    const ids = getCommandDefinitions()
      .filter((def) => def.cli.path[0] === "worktree" || def.cli.path[0] === "iteration" || def.id === "workflow.note")
      .map((def) => def.id);
    assertFamilyInventory(ids);
    for (const id of ids) assertWrapperOutcome(id);
  });

  test("workflow.status ok carries classified navigation", async () => {
    const world = await fixture();
    await runPlan(world);
    const result = await cmd(world, "workflow.status", { workflow: PLAN });
    expect(["ok", "refused"]).toContain(result.status);
    assertClassifiedEnvelope(result);
  });
});

describe("zero-ceremony startup, soft plan-quality and optional plan.done file", () => {
  test("plan.run soft-lands lint.plan-quality.* as recovery.warnings[] while keeping lint.plan.* hard", async () => {
    const world = await fixture();
    writeFileSync(join(world.harness, "plans", `${PLAN}.md`), planDocument(`# Entry plan\n\nTBD placeholder note.\n\n${CONTRACT}`));
    const ran = await runPlan(world);
    expect(ran.status).toBe("ok");
    expect(warningList(ran).some((entry) => entry.code === "lint.plan-quality.placeholder")).toBe(true);
    expect(JSON.stringify(ran.next ?? [])).not.toContain("workflow resume");
    expect(JSON.stringify(ran.next ?? [])).not.toContain("plan prepare");
  });

  test("plan.run auto-prepares from a linked feature checkout and skips invention on control checkout", async () => {
    const controlWorld = await fixture("plan-control", "Control plan");
    const controlRun = await runNamedPlan(controlWorld, "plan-control", { branchWork: "feat/control-work" });
    expect(controlRun.status).toBe("ok");
    expect(okData(controlRun).preparation).toBeUndefined();
    expect(JSON.stringify(controlRun.next ?? [])).not.toContain("plan prepare");

    const linkedWorld = await fixture("plan-linked", "Linked plan");
    const linked = join(dirname(linkedWorld.base), `${basename(linkedWorld.base)}-wt`);
    execFileSync("git", ["worktree", "add", "-b", "feat/linked-work", linked, "main"], { cwd: linkedWorld.base, stdio: "ignore" });
    try {
      const linkedRun = await cmd(linkedWorld, "plan.run", { planFile: "plans/plan-linked.md", plan: "plan-linked", branchWork: "feat/linked-work", branchTarget: "main" }, { cwd: linked });
      expect(linkedRun.status).toBe("ok");
      const prep = okData(linkedRun).preparation as { data?: { plan?: { metadata?: { working_branch?: string } } } } | undefined;
      expect(prep?.data?.plan?.metadata?.working_branch).toBe("feat/linked-work");
      expect(JSON.stringify(linkedRun.next ?? [])).not.toContain("workflow resume");
      expect(JSON.stringify(linkedRun.next ?? [])).not.toContain("plan prepare");
    } finally {
      execFileSync("git", ["worktree", "remove", "--force", linked], { cwd: linkedWorld.base, stdio: "ignore" });
    }
  });

  test("plan.done accepts omitted --file, surfaces advisory warnings and keeps terminal replay", async () => {
    const world = await fixture("plan-no-file", "No-file plan", { delivery_kind: "verification/report-only", completion_policy: "report-only acceptance" });
    expect((await cmd(world, "plan.run", { planFile: "plans/plan-no-file.md", plan: "plan-no-file" })).status).toBe("ok");
    const done = await cmd(world, "plan.done", { workflow: "plan-no-file", plan: "plan-no-file", operation: "done-no-file" });
    expect(done.status).toBe("ok");
    expect((okData(done).completion as { implementation: { complete: boolean; evidence: unknown } }).implementation).toEqual({ complete: true, evidence: null });
    const warningCodes = warningList(done).map((entry) => entry.code);
    expect(warningCodes).toContain("completion.qc-advisory");
    expect(warningCodes).toContain("completion.acceptance-advisory");
    expect((await cmd(world, "workflow.close", { workflow: "plan-no-file", reason: "done" })).status).toBe("ok");
    expect(okData(await cmd(world, "plan.done", { workflow: "plan-no-file", plan: "plan-no-file", operation: "done-no-file" }))).toMatchObject({ terminal: true, replayed: true });
  });

  test("plan.status and workflow.status expose read-only derived signals and null/empty defaults", async () => {
    const world = await fixture("plan-derived", "Derived status plan");
    expect((await runNamedPlan(world, "plan-derived", { branchWork: "feat/derived" })).status).toBe("ok");
    expect(okData(await cmd(world, "plan.status", { workflow: "plan-derived", plan: "plan-derived" }, { session: false })).derived).toEqual({ git: null, evidence: null, sdd: null });
    expect(okData(await cmd(world, "workflow.status", { workflow: "plan-derived" }, { session: false })).derived).toEqual({ git: null, evidence: null, sdd_plan_ids: [] });

    const wt = featureWorktree(world, "feat/derived", "wt-derived");
    writeFileSync(join(wt, "feature.txt"), "feature\n");
    execFileSync("git", ["add", "feature.txt"], { cwd: wt });
    execFileSync("git", ["commit", "-q", "-m", "feat: derived"], { cwd: wt });
    const headSha = execFileSync("git", ["rev-parse", "HEAD"], { cwd: wt, encoding: "utf8" }).trim();
    expect((await cmd(world, "plan.prepare", { workflow: "plan-derived", plan: "plan-derived", worktreePath: wt, workingBranch: "feat/derived" })).status).toBe("ok");

    const evidenceDir = join(world.harness, "evidence", "plan-derived");
    const steeringDir = join(evidenceDir, "steering");
    mkdirSync(steeringDir, { recursive: true });
    writeFileSync(join(evidenceDir, "manifest.json"), JSON.stringify({
      attempts: [{ attempt_id: "att-1" }],
      memos: [{ memo_id: "memo-manifest", status: "open" }, { memo_id: "memo-closed", status: "resolved" }],
    }));
    writeFileSync(join(steeringDir, "memo-disk.md"), "---\nmemo_id: memo-disk\nstatus: open\n---\nopen memo\n");
    writeFileSync(join(steeringDir, "memo-resolved.md"), "---\nmemo_id: memo-resolved\nstatus: resolved\n---\nclosed memo\n");
    mkdirSync(join(world.harness, "sdd", "plan-derived"), { recursive: true });

    const snapshotFiles = (root: string): string[] => {
      const rows: string[] = [];
      const walk = (dir: string): void => {
        for (const name of readdirSync(dir).sort()) {
          const full = join(dir, name);
          const info = statSync(full);
          if (info.isDirectory()) walk(full);
          else if (name === "store.db-shm" || (name === "store.db-wal" && info.size === 0)) continue;
          else rows.push(`${full}|${info.size}|${Math.trunc(info.mtimeMs)}`);
        }
      };
      walk(root);
      return rows;
    };

    const before = snapshotFiles(world.harness);
    const presentPlanStatus = okData(await cmd(world, "plan.status", { workflow: "plan-derived", plan: "plan-derived" }, { session: false }));
    const presentWorkflowStatus = okData(await cmd(world, "workflow.status", { workflow: "plan-derived" }, { session: false }));
    expect(snapshotFiles(world.harness)).toEqual(before);
    expect(presentPlanStatus.derived).toEqual({ git: { branch: "feat/derived", head_sha: headSha }, evidence: { open_memos: ["memo-disk", "memo-manifest"], attempts: 1 }, sdd: { present: true } });
    expect(presentWorkflowStatus.derived).toEqual({ git: { branch: "feat/derived", head_sha: headSha }, evidence: { open_memos: ["memo-disk", "memo-manifest"], attempts: 1 }, sdd_plan_ids: ["plan-derived"] });

    const siblingDir = join(evidenceDir, "sibling-plan");
    mkdirSync(join(siblingDir, "steering"), { recursive: true });
    writeFileSync(join(siblingDir, "manifest.json"), JSON.stringify({ attempts: [{ attempt_id: "att-sibling" }], memos: [{ memo_id: "memo-sibling", status: "open" }] }));
    expect(okData(await cmd(world, "plan.status", { workflow: "plan-derived", plan: "plan-derived" }, { session: false })).derived)
      .toMatchObject({ evidence: { open_memos: ["memo-disk", "memo-manifest"], attempts: 1 } });
    expect(okData(await cmd(world, "workflow.status", { workflow: "plan-derived" }, { session: false })).derived)
      .toMatchObject({ evidence: { open_memos: ["memo-disk", "memo-manifest", "memo-sibling"], attempts: 2 } });
  });

  test("workflow.close surfaces delivery.merge-unverified-locally on data.recovery.warnings", async () => {
    const world = await fixture("plan-squash-warn", "Squash warning plan");
    const wt = featureWorktree(world, "feat/squash-warn", "wt-squash-warn");
    expect((await cmd(world, "plan.run", { planFile: "plans/plan-squash-warn.md", plan: "plan-squash-warn", branchWork: "feat/squash-warn", branchTarget: "main" }, { cwd: wt })).status).toBe("ok");
    for (const [file, msg] of [["slice.txt", "feat: squash slice 1"], ["slice-2.txt", "feat: squash slice 2"]] as const) {
      writeFileSync(join(wt, file), `${msg}\n`);
      execFileSync("git", ["add", file], { cwd: wt });
      execFileSync("git", ["commit", "-q", "-m", msg], { cwd: wt });
    }
    expect((await cmd(world, "plan.done", { workflow: "plan-squash-warn", plan: "plan-squash-warn" }, { cwd: wt })).status).toBe("ok");
    const deliveryFile = join(world.base, "delivery.json");
    writeFileSync(deliveryFile, JSON.stringify({ compound: { outcome: "skipped", reason: "fixture disposition" } }));
    expect((await cmd(world, "workflow.evidence", { workflow: "plan-squash-warn", file: deliveryFile })).status).toBe("ok");
    execFileSync("git", ["merge", "-q", "--squash", "feat/squash-warn"], { cwd: world.base });
    execFileSync("git", ["commit", "-q", "-m", "squash landing"], { cwd: world.base });
    const mainHead = execFileSync("git", ["rev-parse", "HEAD"], { cwd: world.base, encoding: "utf8" }).trim();

    const closed = await cmd(world, "workflow.close", { workflow: "plan-squash-warn", reason: "squash close" });
    expect(closed).toMatchObject({ status: "ok", code: "workflow.close.ok" });
    const mergeWarnings = warningList(closed).filter((entry) => entry.code === "delivery.merge-unverified-locally");
    expect(mergeWarnings).toHaveLength(1);
    expect(mergeWarnings[0]?.details).toMatchObject({ target_branch: "main", observed_head_sha: mainHead, workflow_id: "plan-squash-warn" });
    expect((okData(closed).receipt as { recovery?: { warnings?: unknown } } | undefined)?.recovery?.warnings).toBeUndefined();
  });

  test("workflow.close refuses explicit compound flags on ineligible workflows and surfaces authority errors", async () => {
    const reportWorld = await fixture("plan-report-compound", "Report compound plan", {
      delivery_kind: "verification/report-only", completion_policy: "evidence-backed report", working_branch: "feature/report-compound", main_worktree_branch: "main",
    });
    expect((await cmd(reportWorld, "plan.run", { planFile: "plans/plan-report-compound.md", plan: "plan-report-compound" })).status).toBe("ok");
    const onReport = await cmd(reportWorld, "workflow.close", { workflow: "plan-report-compound", compoundOutcome: "skipped", compoundReason: "not applicable" }, { session: false });
    expect(onReport).toMatchObject({ status: "refused", code: "coordination.invalid-input" });
    if (onReport.status === "ok") throw new Error("expected refusal on report-only workflow");
    expect(onReport.message).toContain("verification/report-only");
    expect(onReport.message).toContain("Omit --compound-outcome");

    const openWorld = await fixture("plan-open-compound", "Open compound plan");
    expect((await cmd(openWorld, "plan.run", { planFile: "plans/plan-open-compound.md", plan: "plan-open-compound" })).status).toBe("ok");
    const onOpen = await cmd(openWorld, "workflow.close", { workflow: "plan-open-compound", compoundOutcome: "created" }, { session: false });
    expect(onOpen).toMatchObject({ status: "refused", code: "coordination.invalid-transition" });
    if (onOpen.status === "ok") throw new Error("expected refusal with non-Done row");
    expect(onOpen.message).toContain("plan-open-compound");
    expect(onOpen.message).toContain("Finish the open plan rows first");

    const missing = await cmd(openWorld, "workflow.close", { workflow: "missing-compound-wf", compoundOutcome: "created" }, { session: false });
    expect(missing).toMatchObject({ status: "refused", code: "coordination.workflow-not-found" });
    if (missing.status === "ok") throw new Error("expected workflow-not-found refusal");
    expect(missing.message).toContain("omit --compound-outcome/--compound-reason");

    const closed = await reportOnlyClosedWorld();
    expect(await cmd(closed.world, "workflow.close", { workflow: PLAN, compoundOutcome: "created" }, { session: false }))
      .toMatchObject({ status: "refused", code: "coordination.workflow-not-found" });
  });

  test("workflow.close routes malformed sessionRef through refusal and avoids compound write conflicts on retry", async () => {
    const { world, evidence } = await completedWorld();
    expect((await cmd(world, "plan.done", { workflow: PLAN, plan: PLAN, file: evidence })).status).toBe("ok");
    expect(await cmd(world, "workflow.close", { workflow: PLAN, compoundOutcome: "skipped", compoundReason: "first note", sessionRef: "not-a-valid-session-ref" }))
      .toMatchObject({ status: "refused", code: "execution.canonical-value" });

    const deliveryFile = join(world.base, "initial-compound.json");
    writeFileSync(deliveryFile, JSON.stringify({ compound: { outcome: "skipped", reason: "first note" } }));
    expect((await cmd(world, "workflow.evidence", { workflow: PLAN, file: deliveryFile, operation: "seed-compound" })).status).toBe("ok");
    const opCount = () => withStore(world.harness, "read", (s) => (s.db.prepare("select count(*) as n from execution_operations where workflow_id = ?").get(PLAN) as { n: number }).n);
    const beforeSame = await opCount();
    expect(await cmd(world, "workflow.close", { workflow: PLAN, operation: "close-retry", compoundOutcome: "skipped", compoundReason: "first note", sessionRef: "not-a-valid-session-ref" })).toMatchObject({ status: "refused" });
    expect(await opCount()).toBe(beforeSame);

    const revised = await cmd(world, "workflow.close", { workflow: PLAN, operation: "close-retry", compoundOutcome: "updated", compoundReason: "revised note" });
    expect(revised).toMatchObject({ status: "ok", code: "workflow.close.ok" });
    expect(warningList(revised).some((entry) => entry.code === "delivery.compound-advisory")).toBe(false);

    const retryWorld = await fixture("plan-compound-op-retry", "Compound op retry plan");
    const retryWt = featureWorktree(retryWorld, "feat/op-retry", "wt-op-retry");
    expect((await cmd(retryWorld, "plan.run", { planFile: "plans/plan-compound-op-retry.md", plan: "plan-compound-op-retry", branchWork: "feat/op-retry", branchTarget: "main" }, { cwd: retryWt })).status).toBe("ok");
    expect((await cmd(retryWorld, "plan.done", { workflow: "plan-compound-op-retry", plan: "plan-compound-op-retry" }, { cwd: retryWt })).status).toBe("ok");
    expect(await cmd(retryWorld, "workflow.close", { workflow: "plan-compound-op-retry", operation: "same-op", compoundOutcome: "skipped", compoundReason: "first attempt", sessionRef: "bad-ref" }))
      .toMatchObject({ status: "refused", code: "execution.canonical-value" });

    await withStore(retryWorld.harness, "write", (store) => {
      const row = store.db.prepare("select state_json from execution_workflows where workflow_id = ?").get("plan-compound-op-retry") as { state_json: string };
      const state = JSON.parse(row.state_json) as { branch?: { target?: string } };
      if (state.branch !== undefined) state.branch.target = "nonexistent-target-branch";
      store.db.prepare("update execution_workflows set state_json = ? where workflow_id = ?").run(JSON.stringify(state), "plan-compound-op-retry");
    });
    expect(await cmd(retryWorld, "workflow.close", { workflow: "plan-compound-op-retry", operation: "same-op", compoundOutcome: "skipped", compoundReason: "attempt 1" })).toMatchObject({ status: "refused" });
    const revisedAttempt = await cmd(retryWorld, "workflow.close", { workflow: "plan-compound-op-retry", operation: "same-op", compoundOutcome: "updated", compoundReason: "attempt 2" });
    expect(revisedAttempt).toMatchObject({ status: "refused" });
    expect(revisedAttempt.code).not.toBe("execution.operation-conflict");
    const retryAuthority = await readExecutionAuthority({ harnessDir: retryWorld.harness }, { workflowId: "plan-compound-op-retry" });
    const retryWf = "workflows" in retryAuthority.data ? retryAuthority.data.workflows.find((entry) => entry.state.id === "plan-compound-op-retry") : undefined;
    expect(retryWf?.state.delivery?.compound).toEqual({ outcome: "updated", reason: "attempt 2" });
  });

  test("main-checkout standalone development plan completes in 3 calls without worktree or plan prepare", async () => {
    const world = await fixture("plan-main-no-wt", "Main checkout plan");
    const run = await runNamedPlan(world, "plan-main-no-wt", { branchWork: "feat/no-wt" });
    expect(run.status).toBe("ok");
    expect(okData(run).preparation).toBeUndefined();
    const done = await cmd(world, "plan.done", { plan: "plan-main-no-wt" });
    expect(done.status).toBe("ok");
    const doneRecovery = okData(done).recovery as { outcome?: string; commitState?: string; warnings?: Array<{ code: string }> } | undefined;
    expect(doneRecovery?.outcome).toBe("applied");
    expect(doneRecovery?.commitState).toBe("committed");
    expect((doneRecovery?.warnings ?? []).some((entry) => entry.code === "plan.scope-advisory")).toBe(true);
    const closed = await cmd(world, "workflow.close", { workflow: "plan-main-no-wt" });
    expect(closed).toMatchObject({ status: "ok", code: "workflow.close.ok" });
    expect(warningList(closed).some((entry) => entry.code === "delivery.compound-advisory")).toBe(true);
  });
});
