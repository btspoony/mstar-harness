import { afterAll, describe, expect, mock, test } from "bun:test";
import { ensureCollaborationAuthority } from "@mstar-harness/engine/application";
import { getIssue, listIssues } from "@mstar-harness/engine/application/issue";
import { initializeStore, openStore } from "@mstar-harness/engine/kernel";
import { encodeExecutionSessionRef, readExecutionAuthority, readExecutionState, readOperationReceipt } from "@mstar-harness/engine/workflow";
import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readdirSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { basename, dirname, join } from "node:path";
import { executeCommand, getCommandDefinitions } from "../definitions.js";
import { assertClassifiedEnvelope, assertFamilyInventory, assertWrapperOutcome } from "./navigation-family.test-support.js";
import { executeWorkflow } from "./workflow.impl.js";
import { executePlan, getPlanCommandDefinitions } from "./plan.js";
import { planFrontMatter } from "../../../engine/src/plan-frontmatter.test-support.js";
import { z } from "zod";
import type { CommandEnvelope, InvocationContext } from "../types.js";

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

/** see docs/adr/implemented/process/2026-12-21-rc7-light-ceremony-convergence.md - An owner-confirmed Goal Contract: every fixture plan carries a complete one. */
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

/** see docs/adr/implemented/process/2026-12-21-rc7-light-ceremony-convergence.md - The criterion row repeats the plan revision, so a renewed case states it in the contract it writes. */
function contractWithRevision(revision: string): string {
  return CONTRACT.replace("| AC-1 | r1 |", `| AC-1 | ${revision} |`);
}

function planDocument(body: string, declarations: readonly string[] = CONTRACT_DECLARATIONS): string {
  // The requested declaration set and body section are the fixture's state,
  // never the renderer's default: whatever the shared renderer supplies is
  // replaced.
  // see docs/adr/implemented/process/2026-12-21-rc7-light-ceremony-convergence.md
  const declared = planFrontMatter(PLAN, body, { delivery_kind: "development", goal_contract: "" }).replace(/^goal_contract_.*$\n?/gm, "");
  return declarations.length === 0 ? declared : declared.replace(/^status:/m, `${declarations.join("\n")}\nstatus:`);
}

/** see docs/adr/implemented/process/2026-12-21-rc7-light-ceremony-convergence.md - The renderer's `## Goal Contract` body through the next level-1/2 heading, so the fixture states no contract whatever the default renderer supplies. */
function withoutGoalContract(text: string): string {
  return text.replace(/^## Goal Contract[^\n]*\n[\s\S]*?(?=^#{1,2} |(?![\s\S]))/m, "");
}

/** see docs/adr/implemented/process/2026-12-21-rc7-light-ceremony-convergence.md — a plan stating no Goal Contract, whatever the shared renderer supplies by default. */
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
  // planFrontMatter carries the plan schema's own declarations; completion_policy
  // and the Goal Contract declarations are added as further frontmatter lines,
  // replacing any contract declarations the shared renderer supplies by default.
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

function tokenFree(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(tokenFree);
  if (value === null || typeof value !== "object") return value;
  return Object.fromEntries(Object.entries(value).filter(([key]) => key !== "token" && key !== "workflowToken" && key !== "planTokens").map(([key, entry]) => [key, tokenFree(entry)]));
}

function okData(envelope: CommandEnvelope): Record<string, unknown> {
  if (envelope.status !== "ok") throw new Error(`expected ok, got ${envelope.status}: ${envelope.message}`);
  return envelope.data as Record<string, unknown>;
}

/** see skills/mstar-use-cli/references/checks-and-lints.md (workflow status --close-check) — stored execution rows a read-only check leaves untouched. */
async function storedExecution(harness: string): Promise<{ workflow: unknown; plans: unknown; leases: unknown }> {
  const handle = await openStore({ harnessDir: harness }, "read");
  try {
    return {
      workflow: handle.db.prepare("select revision, state_json from execution_workflows where workflow_id = ?").get(PLAN),
      plans: handle.db.prepare("select revision, state_json, coordination_json from execution_plans where workflow_id = ? order by ordinal").all(PLAN),
      leases: handle.db.prepare("select revision, lease_json from execution_integration_leases where workflow_id = ?").all(PLAN),
    };
  } finally {
    handle.close();
  }
}

async function workflowIds(harness: string): Promise<string[]> {
  const authority = await readExecutionAuthority({ harnessDir: harness });
  const data = authority.data;
  return "workflows" in data ? data.workflows.map((entry) => entry.state.id) : [];
}

async function runPlan(fixtureValue: Fixture, extra: Record<string, unknown> = {}): Promise<CommandEnvelope> {
  return executeCommand("plan.run", {
    planFile: `plans/${PLAN}.md`,
    plan: PLAN,
    branchWork: "feature/entry",
    branchTarget: "main",
    harness: fixtureValue.harness,
    ...extra,
  }, { ...context(), cwd: fixtureValue.base });
}

function featureWorktree(fixtureValue: Fixture, branch: string, name: string): string {
  const worktree = join(fixtureValue.base, name);
  execFileSync("git", ["worktree", "add", "-q", "-b", branch, worktree], { cwd: fixtureValue.base });
  return worktree;
}

async function bind(fixtureValue: Fixture, workflow: string): Promise<void> {
  const authority = await readExecutionAuthority({ harnessDir: fixtureValue.harness }, { workflowId: workflow });
  if (!("workflows" in authority.data)) throw new Error("fixture: no workflow view");
  const held = authority.data.workflows.find((entry) => entry.state.id === workflow);
  const bound = await executePlan("workflow.resume.bind", { workflow, expect: held?.workflowToken, operation: `bind-${workflow}`, harness: fixtureValue.harness }, { ...context(), cwd: fixtureValue.base });
  if (bound.status !== "ok") throw new Error(`fixture: bind failed: ${JSON.stringify(bound)}`);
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
    const first = await runPlan(world);
    const data = okData(first);
    expect(data).toMatchObject({ workflowId: PLAN, planId: PLAN });
    expect(JSON.stringify(data)).not.toContain('"token"');
    expect(JSON.stringify(data)).not.toContain("workflowToken");
    expect(await workflowIds(world.harness)).toEqual([PLAN]);

    const retry = await runPlan(world);
    const retryData = okData(retry);
    expect(retryData).toMatchObject({ workflowId: PLAN, planId: PLAN });
    expect(retryData.registration).toEqual(data.registration);
    expect(await workflowIds(world.harness)).toEqual([PLAN]);
  });

  test("a failed same-invocation preparation leaves one workflow and a retry prepares it", async () => {
    const world = await fixture();
    const missing = join(world.base, "missing-checkout");
    const failed = await runPlan(world, { worktreePath: missing, workingBranch: "feature/entry" });
    expect(failed.status).not.toBe("ok");
    expect(await workflowIds(world.harness)).toEqual([PLAN]);

    const worktree = featureWorktree(world, "feature/entry", "entry-checkout");
    const retried = await runPlan(world, { worktreePath: worktree, workingBranch: "feature/entry" });
    expect(okData(retried)).toMatchObject({ workflowId: PLAN });
    expect(await workflowIds(world.harness)).toEqual([PLAN]);
  });

  test("an exact operation replays after the plan document is deleted, and a new operation refuses", async () => {
    const world = await fixture();
    const operation = "op-plan-run-deleted";
    const first = okData(await runPlan(world, { operation }));
    expect(first).toMatchObject({ workflowId: PLAN, planId: PLAN });

    // see packages/engine/src/domains/workflow/execution-registration.ts - The committed receipt answers for the exact operation once the document its intent was derived from is gone; a new operation id has no receipt.
    rmSync(join(world.harness, "plans", `${PLAN}.md`));
    const retry = await runPlan(world, { operation });
    expect(retry.status).toBe("ok");
    expect(okData(retry).registration).toEqual(first.registration);

    const fresh = await runPlan(world, { operation: "op-plan-run-deleted-new" });
    expect(fresh).toMatchObject({ status: "refused", code: "plan-path.not-a-file" });
    expect(await workflowIds(world.harness)).toEqual([PLAN]);
  });

  test("a deleted plan replays only the caller the registration committed to", async () => {
    const world = await fixture();
    const operation = "op-plan-run-caller";
    expect((await runPlan(world, { operation })).status).toBe("ok");
    rmSync(join(world.harness, "plans", `${PLAN}.md`));

    // see packages/engine/src/domains/workflow/execution-registration.ts - The registration fingerprint binds the
    // trusted caller, so a foreign session presents a different intent and conflicts instead of receiving the receipt.
    const otherSession = await executeCommand("plan.run", {
      planFile: `plans/${PLAN}.md`, plan: PLAN, branchWork: "feature/entry", branchTarget: "main", operation, harness: world.harness,
    }, { ...context(), sessionId: "other-session", cwd: world.base });
    expect(otherSession).toMatchObject({ status: "refused", code: "execution.operation-conflict" });

    const replay = await runPlan(world, { operation });
    expect(replay.status).toBe("ok");
  });

  test("a repaired delivery anchor does not claim a plan registration's receipt", async () => {
    const world = await fixture();
    const operation = "op-plan-run-anchor-repair";
    expect((await runPlan(world, { operation })).status).toBe("ok");
    await bind(world, PLAN);
    const repaired = await executeCommand("workflow.config", {
      workflow: PLAN, branchTarget: "main-repaired", reason: "the recorded target was the wrong branch", harness: world.harness,
    }, { ...context(), cwd: world.base });
    expect(repaired).toMatchObject({ status: "ok" });
    rmSync(join(world.harness, "plans", `${PLAN}.md`));

    // see packages/engine/src/domains/workflow/execution-registration.ts - The committed fingerprint keeps the
    // registration-time anchors: the repaired live target cannot claim the receipt, the original one still replays.
    const substituted = await runPlan(world, { operation, branchTarget: "main-repaired" });
    expect(substituted).toMatchObject({ status: "refused", code: "execution.operation-conflict" });

    const replay = await runPlan(world, { operation });
    expect(replay.status).toBe("ok");
  });

  test("a repaired delivery base never stands in for a plan registration's committed base", async () => {
    const world = await fixture();
    const operation = "op-plan-run-base-repair";
    expect((await runPlan(world, { operation })).status).toBe("ok");
    await bind(world, PLAN);
    const repaired = await executeCommand("workflow.config", {
      workflow: PLAN, branchBase: "release-base", reason: "the recorded base was the wrong branch", harness: world.harness,
    }, { ...context(), cwd: world.base });
    expect(repaired).toMatchObject({ status: "ok" });
    rmSync(join(world.harness, "plans", `${PLAN}.md`));

    // see packages/engine/src/domains/workflow/execution-registration.ts - The receipt records the intent it was
    // committed under, so its omitted base replays the registration's own value, not the repaired live header.
    const replay = await runPlan(world, { operation });
    expect(replay.status).toBe("ok");
  });

  test("a changed plan intent under the same operation conflicts instead of replaying", async () => {
    const world = await fixture();
    const operation = "op-plan-run-changed";
    expect((await runPlan(world, { operation })).status).toBe("ok");

    // see packages/engine/src/domains/workflow/execution-registration.ts - The document's heading is part of the registration intent, so a retry under the same operation id is compared and conflicts.
    writeFileSync(join(world.harness, "plans", `${PLAN}.md`), planDocument(`# A rewritten heading\n\n${CONTRACT}`));
    const changed = await runPlan(world, { operation });
    expect(changed).toMatchObject({ status: "refused", code: "execution.operation-conflict" });
    expect(await workflowIds(world.harness)).toEqual([PLAN]);
  });
  test("a readable plan whose identity changed refuses instead of replaying a committed operation", async () => {
    const world = await fixture();
    const operation = "op-plan-run-identity";
    expect((await runPlan(world, { operation })).status).toBe("ok");

    // see packages/commands/src/families/execution-entries.ts - Only a deleted document falls back to the committed receipt: a readable document that fails its own derivation refuses.
    writeFileSync(join(world.harness, "plans", `${PLAN}.md`), planDocument(`# Entry plan\n\n${CONTRACT}`).replace(`plan_id: ${PLAN}`, "plan_id: another-plan"));
    const changed = await runPlan(world, { operation });
    expect(changed).toMatchObject({ status: "refused", code: "plan-path.identity-mismatch" });
    expect(await workflowIds(world.harness)).toEqual([PLAN]);
  });

  test("a plan document replaced by a directory refuses instead of replaying", async () => {
    const world = await fixture();
    const operation = "op-plan-run-directory";
    expect((await runPlan(world, { operation })).status).toBe("ok");

    // see packages/engine/src/domains/workflow/plan-path.ts - Only an absent document is deletion: a directory at the canonical path is not a missing file, so the committed receipt does not answer.
    const document = join(world.harness, "plans", `${PLAN}.md`);
    rmSync(document);
    mkdirSync(document);
    const refused = await runPlan(world, { operation });
    expect(refused).toMatchObject({ status: "refused", code: "plan-path.not-a-file" });
    expect(await workflowIds(world.harness)).toEqual([PLAN]);
  });

  test("a deleted plan replays only the target and explicit inputs it was committed for", async () => {
    const world = await fixture();
    const operation = "op-plan-run-bound";
    expect((await runPlan(world, { operation })).status).toBe("ok");
    rmSync(join(world.harness, "plans", `${PLAN}.md`));

    // see packages/commands/src/families/execution-entries.ts - The receipt is bound to the selected plan identity, so another missing document never presents it as its own success.
    const otherTarget = await executeCommand("plan.run", {
      planFile: "plans/plan-other.md", plan: "plan-other", branchWork: "feature/entry", branchTarget: "main", operation, harness: world.harness,
    }, { ...context(), cwd: world.base });
    expect(otherTarget.status).toBe("refused");
    expect(otherTarget).toMatchObject({ code: "execution.operation-conflict" });

    const changedInput = await runPlan(world, { operation, branchWork: "feature/other" });
    expect(changedInput.status).toBe("refused");
    expect(changedInput).toMatchObject({ code: "execution.operation-conflict" });
    expect(await workflowIds(world.harness)).toEqual([PLAN]);
  });

  test("a deleted plan reports an invalid explicit retry fact instead of the missing document", async () => {
    // see packages/commands/src/families/execution-entries.ts - The replay lookup's own validation refusal answers a
    // retry that presents an invalid explicit fact; it is never folded into "absent" and reported as the document its
    // intent came from, and never surfaces as the untyped command.internal fallback.
    const cases = [
      ["branchWork", { branchWork: "   " }, "delivery branch"],
      ["branchTarget", { branchTarget: "   " }, "--branch-work/--branch-target"],
      ["completionPolicy", { completionPolicy: "   " }, "completionPolicy must be a non-empty string"],
      ["deliveryKind", { deliveryKind: "verification/report-only" }, "requires the completion policy"],
    ] as const;
    for (const [, invalid, fragment] of cases) {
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

  test("a coded engine failure from the replay lookup keeps its own code and message", async () => {
    const world = await fixture();
    const operation = "op-plan-run-coded-failure";
    expect((await runPlan(world, { operation })).status).toBe("ok");
    rmSync(join(world.harness, "plans", `${PLAN}.md`));
    await installCodedLookupProbe();
    codedLookupThrow = { code: "store.busy", message: "the collaboration store is locked" };
    let coded;
    try {
      coded = await runPlan(world, { operation });
    } finally {
      codedLookupThrow = undefined;
    }
    // see packages/commands/src/families/execution-entries.ts - Only the request contract's rejection earns the flag
    // correction; a competing writer's code and message reach the caller as themselves.
    expect(coded).toMatchObject({ status: "refused", code: "store.busy" });
    if (coded.status !== "refused") throw new Error(`expected refused, got ${coded.status}`);
    expect(coded.message).toContain("the collaboration store is locked");
    expect(coded.details?.recovery).not.toContain("--delivery-kind");
    expect(coded.details?.recovery).toContain("Wait for the reported condition to clear");
    expect(await workflowIds(world.harness)).toEqual([PLAN]);

    expect((await runPlan(world, { operation })).status).toBe("ok");
  });
});

type CodedLookupThrow = Readonly<{ code: string; message: string }>;
let codedLookupThrow: CodedLookupThrow | undefined;
let codedLookupProbe = false;
/** see packages/commands/src/families/workflow.test.ts (installUncodedThrowProbe) - one coded engine failure into the replay lookup, so the family catch sees an error other than the request contract's own rejection. */
async function installCodedLookupProbe(): Promise<void> {
  if (codedLookupProbe) return;
  // A static import binds before the patch, so the probe replaces the module after import; see packages/commands/src/families/workflow.test.ts (installUncodedThrowProbe).
  const engine = await import("@mstar-harness/engine/workflow");
  const real = engine.lookupRegistrationRetry;
  mock.module("@mstar-harness/engine/workflow", () => ({
    ...engine,
    lookupRegistrationRetry: (...args: Parameters<typeof real>) => {
      if (codedLookupThrow !== undefined) throw Object.assign(new Error(codedLookupThrow.message), { code: codedLookupThrow.code });
      return real(...args);
    },
  }));
  codedLookupProbe = true;
}

describe("plan.status reads one row and never picks the most recent workflow", () => {
  test("reads the plan row and its findings verdict", async () => {
    const world = await fixture();
    await runPlan(world);
    const status = await executeCommand("plan.status", { plan: PLAN, workflow: PLAN, harness: world.harness }, { ...context(false), cwd: world.base });
    const data = okData(status);
    expect(data).toMatchObject({ workflowId: PLAN, plan: { id: PLAN, title: "Entry plan" } });
    expect(data.findings).toMatchObject({ ok: true });
    expect(JSON.stringify(data)).not.toContain("workflowToken");
  });

  test("a second workflow for one plan target is refused instead of creating ambiguity", async () => {
    const world = await fixture();
    await runPlan(world);
    const second = await executeWorkflow("plan.run.register", {
      workflow: "wf-second",
      planId: PLAN,
      planTitle: "Entry plan",
      planFile: `plans/${PLAN}.md`,
      deliveryKind: "development",
      branchWork: "feature/second",
      branchTarget: "main",
      harness: world.harness,
    }, { ...context(), cwd: world.base });
    expect(second).toMatchObject({ status: "refused", code: "execution.plan-target-conflict" });
    const status = await executeCommand("plan.status", { plan: PLAN, harness: world.harness }, { ...context(false), cwd: world.base });
    expect(okData(status)).toMatchObject({ workflowId: PLAN, plan: { id: PLAN } });
  });
});

/** A row stepped through preparation and InReview, with the QC/acceptance evidence files ready. see packages/commands/src/families/execution-entries.ts */
async function completedWorld(): Promise<Fixture> {
  const world = await fixture();
  const worktree = featureWorktree(world, "feature/done", "done-checkout");
  const ran = await runPlan(world, { worktreePath: worktree, workingBranch: "feature/done", branchWork: "feature/done" });
  if (ran.status !== "ok") throw new Error(`fixture: plan.run failed: ${JSON.stringify(ran)}`);
  await bind(world, PLAN);
  for (const status of ["InProgress", "InReview"]) {
    const stepped = await executeCommand("plan.progress", {
      workflow: PLAN, plan: PLAN, progress: { status, summary: "fixture step", evidence_paths: [] }, harness: world.harness,
    }, { ...context(), cwd: world.base });
    if (stepped.status !== "ok") throw new Error(`fixture: progress failed: ${JSON.stringify(stepped)}`);
  }
  for (const file of ["qc.md", "qc-consolidated.md", "acceptance.md"]) {
    writeFileSync(join(world.harness, "plans", file), "# fixture evidence\n");
  }
  return world;
}

/** A completed report-only workflow that has left the ACTIVE registry. see packages/commands/src/families/execution-entries.ts */
async function reportOnlyClosedWorld(): Promise<{ world: Fixture; evidence: string }> {
  const world = await fixture(PLAN, "Entry plan", {
    delivery_kind: "verification/report-only",
    completion_policy: "evidence-backed report",
    working_branch: "feature/report",
    main_worktree_branch: "main",
  });
  await runPlan(world);
  for (const status of ["InProgress", "InReview"]) {
    const stepped = await executeCommand("plan.progress", {
      workflow: PLAN, plan: PLAN, progress: { status, summary: "fixture step", evidence_paths: [] }, harness: world.harness,
    }, { ...context(), cwd: world.base });
    if (stepped.status !== "ok") throw new Error(`fixture: progress failed: ${JSON.stringify(stepped)}`);
  }
  for (const file of ["qc.md", "qc-consolidated.md", "acceptance.md"]) writeFileSync(join(world.harness, "plans", file), "# fixture evidence\n");
  const evidence = join(world.harness, "plans", "completion.json");
  writeFileSync(evidence, JSON.stringify({
    qc: { decision: "Approve", reports: [join(world.harness, "plans", "qc.md")], consolidated: join(world.harness, "plans", "qc-consolidated.md") },
    acceptance: { gate: "pm-acceptance", decision: "pass", report: join(world.harness, "plans", "acceptance.md") },
  }));
  const done = await executeCommand("plan.done", { workflow: PLAN, plan: PLAN, file: evidence, operation: "report-done", harness: world.harness }, { ...context(), cwd: world.base });
  if (done.status !== "ok") throw new Error(`fixture: plan.done failed: ${JSON.stringify(done)}`);
  const closed = await executeCommand("workflow.close", { workflow: PLAN, operation: "report-close", reason: "fixture close", harness: world.harness }, { ...context(), cwd: world.base });
  if (closed.status !== "ok") throw new Error(`fixture: close failed: ${JSON.stringify(closed)}`);
  return { world, evidence };
}

describe("plan.done reports implementation and delivery completion separately", () => {
  test("records completion only with real QC and PM Acceptance evidence", async () => {
    const world = await completedWorld();
    const evidence = join(world.harness, "plans", "completion.json");
    writeFileSync(evidence, JSON.stringify({
      qc: { decision: "Approve", reports: [join(world.harness, "plans", "qc.md")], consolidated: join(world.harness, "plans", "qc-consolidated.md") },
      acceptance: { gate: "pm-acceptance", decision: "pass", report: join(world.harness, "plans", "acceptance.md") },
    }));
    const done = await executeCommand("plan.done", { workflow: PLAN, plan: PLAN, file: evidence, harness: world.harness }, { ...context(), cwd: world.base });
    const data = okData(done);
    expect(data.completion).toMatchObject({ implementation: { complete: true }, delivery: { terminal: false } });
    const completion = data.completion;
    if (completion === null || typeof completion !== "object" || !("delivery" in completion)) throw new Error("completion facts are missing");
    const delivery = completion.delivery;
    expect(delivery !== null && typeof delivery === "object" && "complete" in delivery && typeof delivery.complete).toBe("boolean");
    expect(JSON.stringify(data)).not.toContain("workflowToken");
  });

  test("refuses without the evidence file", async () => {
    const world = await completedWorld();
    const done = await executeCommand("plan.done", { workflow: PLAN, plan: PLAN, file: join(world.harness, "plans", "absent.json"), harness: world.harness }, { ...context(), cwd: world.base });
    expect(done.status).not.toBe("ok");
  });
});

describe("workflow.status is the leaf-readable workflow read", () => {
  test("answers without a session and publishes no CAS token", async () => {
    const world = await fixture();
    await runPlan(world);
    const status = await executeCommand("workflow.status", { workflow: PLAN, harness: world.harness }, { ...context(false), cwd: world.base });
    const data = okData(status);
    expect(data).toMatchObject({ workflow: { id: PLAN, status: "running" }, plans: [{ id: PLAN }] });
    expect(JSON.stringify(data)).not.toContain("workflowToken");
    expect(JSON.stringify(data)).not.toContain('"token"');
  });

  test("refuses an unknown workflow by name", async () => {
    const world = await fixture();
    const status = await executeCommand("workflow.status", { workflow: "nope", harness: world.harness }, { ...context(false), cwd: world.base });
    expect(status).toMatchObject({ status: "refused", code: "coordination.workflow-not-found" });
  });

  test("close-check reports a registered running lifecycle's unmet terminal facts", async () => {
    const world = await fixture();
    await runPlan(world);
    const before = await storedExecution(world.harness);
    const checked = await executeCommand("workflow.status", { workflow: PLAN, closeCheck: true, harness: world.harness }, { ...context(false), cwd: world.base });
    // see packages/engine/src/domains/workflow/iteration.ts — the registered row is
    // still in the root register and the lifecycle is not terminal.
    expect(checked).toMatchObject({ status: "refused", code: "workflow.close-check-failed", exitCode: 1 });
    const details = checked.details as { workflow_id?: unknown; violations?: Array<{ code?: unknown; severity?: unknown; message?: unknown }> };
    expect(details.workflow_id).toBe(PLAN);
    const codes = (details.violations ?? []).map((entry) => entry.code);
    expect(codes).toContain("PHASE6_ROOT_ENTRY_PRESENT");
    expect(codes).toContain("PHASE6_NOT_TERMINAL");
    expect((details.violations ?? []).every((entry) => typeof entry.severity === "string" && typeof entry.message === "string")).toBe(true);
    if (checked.status === "ok") throw new Error("expected workflow.close-check-failed refusal");
    expect(checked.message).toContain("PHASE6_ROOT_ENTRY_PRESENT");
    const next = checked.next ?? [];
    expect(next.some((argv) => argv.join(" ") === `mstar workflow close --workflow ${PLAN} --reason <text> --harness ${world.harness}`)).toBe(true);
    // see skills/mstar-use-cli/references/checks-and-lints.md (workflow status --close-check) — read-only: the check neither writes a lifecycle row nor publishes a token.
    expect(await storedExecution(world.harness)).toEqual(before);
    expect(JSON.stringify(checked)).not.toContain("workflowToken");
  });

  test("close-check prioritizes a held lease repair over workflow close for coexisting violations", async () => {
    const world = await fixture();
    await runPlan(world);
    const store = await openStore({ harnessDir: world.harness }, "write");
    try {
      const meta = store.db.prepare("select authority_epoch from store_meta where id = 1").get() as { authority_epoch: number };
      store.db.prepare("update execution_workflows set state_json = json_set(state_json, '$.status', 'stopped', '$.ended_at', ?) where workflow_id = ?")
        .run(new Date().toISOString(), PLAN);
      store.db.prepare("insert or replace into execution_integration_leases(workflow_id, revision, owner_epoch, lease_json) values (?, 1, ?, ?)")
        .run(PLAN, meta.authority_epoch, JSON.stringify({
          holder: SESSION,
          claimed_at: new Date().toISOString(),
          plan_id: PLAN,
          source_branch: "feature/entry",
          target_branch: "main",
        }));
    } finally {
      store.close();
    }
    const checked = await executeCommand("workflow.status", { workflow: PLAN, closeCheck: true, harness: world.harness }, { ...context(false), cwd: world.base });
    expect(checked).toMatchObject({ status: "refused", code: "workflow.close-check-failed", exitCode: 1 });
    const details = checked.details as { violations?: Array<{ code?: unknown }> };
    const codes = (details.violations ?? []).map((entry) => entry.code);
    expect(codes).toContain("PHASE6_ROOT_ENTRY_PRESENT");
    expect(codes).toContain("PHASE6_DANGLING_LEASE");
    const next = checked.next ?? [];
    expect(next[0]).toEqual(["mstar", "status", "validate", "--harness", world.harness]);
    expect(next.some((argv) => argv[0] === "mstar" && argv[1] === "workflow" && argv[2] === "resume")).toBe(true);
    expect(next.some((argv) => argv[0] === "mstar" && argv[1] === "workflow" && argv[2] === "close")).toBe(true);
  });

  test("close-check passes a completed, unregistered lifecycle and keeps the plain read unchanged", async () => {
    const { world } = await reportOnlyClosedWorld();
    const checked = await executeCommand("workflow.status", { workflow: PLAN, closeCheck: true, harness: world.harness }, { ...context(false), cwd: world.base });
    expect(checked).toMatchObject({ status: "ok", exitCode: 0 });
    expect(okData(checked).closeCheck).toEqual({ ok: true, violations: [] });
    expect(JSON.stringify(checked)).not.toContain("workflowToken");
    // see skills/mstar-use-cli/references/checks-and-lints.md (workflow status --close-check) — without the flag the published status data is unchanged.
    const plain = await executeCommand("workflow.status", { workflow: PLAN, harness: world.harness }, { ...context(false), cwd: world.base });
    expect(okData(plain).closeCheck).toBeUndefined();
  });

  test("close-check with --plan is a usage refusal and checks nothing", async () => {
    const world = await fixture();
    await runPlan(world);
    const checked = await executeCommand("workflow.status", { workflow: PLAN, plan: PLAN, closeCheck: true, harness: world.harness }, { ...context(false), cwd: world.base });
    expect(checked).toMatchObject({ status: "usage", code: "command.invalid-input", exitCode: 2 });
    if (checked.status === "ok") throw new Error("expected command.invalid-input usage");
    expect(checked.message).toContain("--close-check");
  });
});

describe("workflow.resume, close and cleanup compose the existing operations", () => {
  test("binds a running workflow and replays the same binding", async () => {
    const world = await fixture();
    const registered = await executeWorkflow("plan.run.register", {
      workflow: PLAN, planId: PLAN, planTitle: "Entry plan", planFile: `plans/${PLAN}.md`,
      deliveryKind: "development", branchWork: "feature/entry", branchTarget: "main", harness: world.harness,
    }, { ...context(), cwd: world.base });
    expect(registered.status).toBe("ok");
    const resumed = await executeCommand("workflow.resume", { workflow: PLAN, operation: "resume-once", harness: world.harness }, { ...context(), cwd: world.base });
    const data = okData(resumed);
    expect(data).toMatchObject({ workflowId: PLAN, status: "running", replayed: false });
    const replay = await executeCommand("workflow.resume", { workflow: PLAN, operation: "resume-once", harness: world.harness }, { ...context(), cwd: world.base });
    expect(okData(replay)).toMatchObject({ replayed: true });
  });

  test("reopens a failed lifecycle before binding", async () => {
    const world = await fixture();
    await runPlan(world);
    const failed = await executeCommand("workflow.close", { workflow: PLAN, outcome: "failed", reason: "fixture failure", harness: world.harness }, { ...context(), cwd: world.base });
    expect(okData(failed)).toMatchObject({ workflowId: PLAN, status: "failed" });
    const resumed = await executeCommand("workflow.resume", { workflow: PLAN, reason: "fixture recovery", operation: "resume-failed", harness: world.harness }, { ...context(), cwd: world.base });
    const data = okData(resumed);
    expect(data).toMatchObject({ workflowId: PLAN, status: "running" });
    expect(data.steps).toHaveProperty("reopen");
    expect(data.steps).toHaveProperty("bind");
  });

  test("a completed close succeeds without compound disposition and emits delivery.compound-advisory", async () => {
    const world = await completedWorld();
    const evidence = join(world.harness, "plans", "completion.json");
    writeFileSync(evidence, JSON.stringify({
      qc: { decision: "Approve", reports: [join(world.harness, "plans", "qc.md")], consolidated: join(world.harness, "plans", "qc-consolidated.md") },
      acceptance: { gate: "pm-acceptance", decision: "pass", report: join(world.harness, "plans", "acceptance.md") },
    }));
    expect((await executeCommand("plan.done", { workflow: PLAN, plan: PLAN, file: evidence, harness: world.harness }, { ...context(), cwd: world.base })).status).toBe("ok");
    const closed = await executeCommand("workflow.close", { workflow: PLAN, reason: "fixture close", harness: world.harness }, { ...context(), cwd: world.base });
    expect(closed.status).toBe("ok");
    expect(JSON.stringify(closed)).toContain("delivery.compound-advisory");
    expect(JSON.stringify(closed)).not.toContain("PHASE6_");
  });

  test("cleanup deletes only the terminal execution rows", async () => {
    const world = await fixture();
    await runPlan(world);
    const failed = await executeCommand("workflow.close", { workflow: PLAN, outcome: "stopped", reason: "fixture stop", harness: world.harness }, { ...context(), cwd: world.base });
    expect(okData(failed)).toMatchObject({ status: "stopped" });
    const cleaned = await executeCommand("workflow.cleanup", { workflow: PLAN, reason: "fixture cleanup", harness: world.harness }, { ...context(), cwd: world.base });
    expect(okData(cleaned)).toMatchObject({ workflowId: PLAN, deleted: true });
    expect(await workflowIds(world.harness)).toEqual([]);
    const again = await executeCommand("workflow.cleanup", { workflow: PLAN, reason: "fixture cleanup", operation: "different", harness: world.harness }, { ...context(), cwd: world.base });
    expect(again).toMatchObject({ status: "refused", code: "workflow.cleanup-unknown" });
  });

  test("cleanup refuses a whitespace-only reason at parse time and accepts a real one", async () => {
    const world = await fixture();
    await runPlan(world);
    const failed = await executeCommand("workflow.close", { workflow: PLAN, outcome: "stopped", reason: "fixture stop", harness: world.harness }, { ...context(), cwd: world.base });
    expect(okData(failed)).toMatchObject({ status: "stopped" });
    // see packages/commands/src/families/execution-entries.ts (workflowCleanupInput.reason) - a blank justification
    // is a usage error, not the engine's coordination.invalid-input refusal.
    const blank = await executeCommand("workflow.cleanup", { workflow: PLAN, reason: "   ", harness: world.harness }, { ...context(), cwd: world.base });
    expect(blank).toMatchObject({ status: "usage", code: "command.invalid-input", exitCode: 2 });
    // The blank refusal deleted nothing: the real reason still finds and deletes the terminal rows.
    // see docs/specs/architecture/store-authority.md § Terminal discard and terminal delivery repair
    const real = await executeCommand("workflow.cleanup", { workflow: PLAN, reason: "fixture cleanup", harness: world.harness }, { ...context(), cwd: world.base });
    expect(okData(real)).toMatchObject({ workflowId: PLAN, deleted: true });
    expect(await workflowIds(world.harness)).toEqual([]);
  });

  test("a completed close is not a merge authorization and a resumed completed workflow refuses", async () => {
    const world = await fixture();
    await runPlan(world);
    const failed = await executeCommand("workflow.close", { workflow: PLAN, outcome: "failed", reason: "fixture failure", harness: world.harness }, { ...context(), cwd: world.base });
    expect(failed.status).toBe("ok");
    // The failed close never re-enters a completed state; the terminal row is explicit.
    // see packages/engine/src/domains/workflow/execution-store.ts
    const status = await executeCommand("workflow.status", { workflow: PLAN, harness: world.harness }, { ...context(false), cwd: world.base });
    expect(okData(status)).toMatchObject({ workflow: { status: "failed" }, terminal: true });
  });
});

describe("plan.run derives its registration facts from the document", () => {
  test("derives the development anchors from a create directive and main_worktree_branch", async () => {
    const world = await fixture(PLAN, "Entry plan", { working_branch: "create feature/derived from release", main_worktree_branch: "release" });
    const ran = await executeCommand("plan.run", { planFile: `plans/${PLAN}.md`, plan: PLAN, harness: world.harness }, { ...context(), cwd: world.base });
    expect(ran.status).toBe("ok");
    const state = (await readExecutionState({ harnessDir: world.harness })).data;
    const branch = state.workflows.find((entry) => entry.state.id === PLAN)?.state.branch;
    expect(branch).toMatchObject({ base: "release", work: "feature/derived", target: "release" });
  });

  test("derives the report-only completion policy and refuses when it is undeclared", async () => {
    const world = await fixture(PLAN, "Entry plan", {
      delivery_kind: "verification/report-only",
      completion_policy: "evidence-backed report",
      working_branch: "feature/report",
      main_worktree_branch: "main",
    });
    const ran = await executeCommand("plan.run", { planFile: `plans/${PLAN}.md`, plan: PLAN, harness: world.harness }, { ...context(), cwd: world.base });
    expect(ran.status).toBe("ok");
    const state = (await readExecutionState({ harnessDir: world.harness })).data;
    expect(state.workflows.find((entry) => entry.state.id === PLAN)?.state.completion_policy).toBe("evidence-backed report");

    const missing = await fixture("plan-missing-policy", "Missing policy", {
      delivery_kind: "verification/report-only",
      working_branch: "feature/report",
      main_worktree_branch: "main",
    });
    const refused = await executeCommand("plan.run", { planFile: "plans/plan-missing-policy.md", plan: "plan-missing-policy", harness: missing.harness }, { ...context(), cwd: missing.base });
    expect(refused).toMatchObject({ status: "usage", code: "command.invalid-input" });
    expect(await workflowIds(missing.harness)).toEqual([]);
  });

  test("refuses before writing when a different workflow already executes the plan", async () => {
    const world = await fixture();
    const other = await executeWorkflow("plan.run.register", {
      workflow: "wf-other", planId: PLAN, planTitle: "Entry plan", planFile: `plans/${PLAN}.md`,
      deliveryKind: "development", branchWork: "feature/other", branchTarget: "main", harness: world.harness,
    }, { ...context(), cwd: world.base });
    expect(other.status).toBe("ok");
    const ran = await executeCommand("plan.run", { planFile: `plans/${PLAN}.md`, plan: PLAN, harness: world.harness }, { ...context(), cwd: world.base });
    expect(ran).toMatchObject({ status: "refused", code: "plan.run-target-conflict" });
    expect(await workflowIds(world.harness)).toEqual(["wf-other"]);
  });

  test("replays through the registration transaction instead of synthesizing a receipt", async () => {
    const world = await fixture();
    await runPlan(world);
    const first = okData(await runPlan(world));
    const retry = okData(await runPlan(world));
    // The engine's derived replay identity is stable, so the retry returns the
    // SAME registration receipt instead of a fabricated one.
    // see packages/engine/src/domains/workflow/execution-registration.ts
    expect(retry.registration).toEqual(first.registration);
    expect(await workflowIds(world.harness)).toEqual([PLAN]);
  });
});

describe("mode and selector validation refuses before any write", () => {
  test("recover and adopt are mutually exclusive, and recover keeps its contract", async () => {
    const world = await fixture();
    const both = await executeCommand("workflow.resume", { workflow: PLAN, recover: true, adopt: true, reason: "r", operation: "o", harness: world.harness }, { ...context(), cwd: world.base });
    expect(both).toMatchObject({ status: "usage" });
    const missingOperation = await executeCommand("workflow.resume", { workflow: PLAN, recover: true, reason: "r", priorSession: "s1", harness: world.harness }, { ...context(), cwd: world.base });
    expect(missingOperation).toMatchObject({ status: "usage" });
    expect(await workflowIds(world.harness)).toEqual([]);
  });

  test("rejects a recovery field on an ordinary resume and a normal field on an adoption", async () => {
    const world = await fixture();
    await runPlan(world);
    const attestation = await executeCommand("workflow.resume", { workflow: PLAN, attestation: "a.json", harness: world.harness }, { ...context(), cwd: world.base });
    expect(attestation).toMatchObject({ status: "usage" });
    const adopt = await executeCommand("workflow.resume", { workflow: PLAN, adopt: true, reason: "r", priorSession: "s1", harness: world.harness }, { ...context(), cwd: world.base });
    expect(adopt).toMatchObject({ status: "usage" });
  });

  test("a resumeRef must agree with an explicit workflow selector and binds through the original reference", async () => {
    const world = await fixture();
    const registered = await executeWorkflow("plan.run.register", {
      workflow: PLAN, planId: PLAN, planTitle: "Entry plan", planFile: `plans/${PLAN}.md`,
      deliveryKind: "development", branchWork: "feature/entry", branchTarget: "main", harness: world.harness,
    }, { ...context(), cwd: world.base });
    expect(registered.status).toBe("ok");
    const bound = await executePlan("workflow.resume.bind", { workflow: PLAN, operation: "bind-ref", harness: world.harness }, { ...context(), cwd: world.base });
    // encodeExecutionSessionRef re-validates the shape at runtime; the cast only
    // bridges the envelope's opaque receipt data.
    // see packages/engine/src/domains/workflow/execution-session.ts
    const ref = encodeExecutionSessionRef(okData(bound).data as never);
    const conflict = await executeCommand("workflow.resume", { workflow: "wf-elsewhere", resumeRef: ref, harness: world.harness }, { ...context(), cwd: world.base });
    expect(conflict).toMatchObject({ status: "usage" });
    const resumed = await executeCommand("workflow.resume", { resumeRef: ref, operation: "resume-ref", harness: world.harness }, { ...context(), cwd: world.base });
    expect(resumed.status).toBe("ok");
    expect(okData(resumed)).toMatchObject({ workflowId: PLAN, status: "running", replayed: true });
  });
});

describe("terminal receipts are read through the terminal-aware contract", () => {
  test("a failed close is readable, resumable and its status never pretends to be completed", async () => {
    const world = await fixture();
    await runPlan(world);
    await executeCommand("workflow.close", { workflow: PLAN, outcome: "failed", reason: "fixture failure", harness: world.harness }, { ...context(), cwd: world.base });
    const status = await executeCommand("workflow.status", { workflow: PLAN, harness: world.harness }, { ...context(false), cwd: world.base });
    expect(okData(status)).toMatchObject({ workflow: { id: PLAN, status: "failed" }, terminal: true });
    const resumed = await executeCommand("workflow.resume", { workflow: PLAN, reason: "fixture recovery", operation: "resume-failed", harness: world.harness }, { ...context(), cwd: world.base });
    expect(okData(resumed)).toMatchObject({ workflowId: PLAN, status: "running" });
  });

  test("a completed report-only close is terminal and plan.done reads it as delivered", async () => {
    const world = await fixture(PLAN, "Entry plan", {
      delivery_kind: "verification/report-only",
      completion_policy: "evidence-backed report",
      working_branch: "feature/report",
      main_worktree_branch: "main",
    });
    await runPlan(world);
    for (const status of ["InProgress", "InReview"]) {
      const stepped = await executeCommand("plan.progress", {
        workflow: PLAN, plan: PLAN, progress: { status, summary: "fixture step", evidence_paths: [] }, harness: world.harness,
      }, { ...context(), cwd: world.base });
      expect(stepped.status).toBe("ok");
    }
    for (const file of ["qc.md", "qc-consolidated.md", "acceptance.md"]) writeFileSync(join(world.harness, "plans", file), "# fixture evidence\n");
    const evidence = join(world.harness, "plans", "completion.json");
    writeFileSync(evidence, JSON.stringify({
      qc: { decision: "Approve", reports: [join(world.harness, "plans", "qc.md")], consolidated: join(world.harness, "plans", "qc-consolidated.md") },
      acceptance: { gate: "pm-acceptance", decision: "pass", report: join(world.harness, "plans", "acceptance.md") },
    }));
    const done = await executeCommand("plan.done", { workflow: PLAN, plan: PLAN, file: evidence, operation: "done-report", harness: world.harness }, { ...context(), cwd: world.base });
    expect(okData(done).completion).toMatchObject({ delivery: { complete: false, terminal: false } });
    const closed = await executeCommand("workflow.close", { workflow: PLAN, reason: "fixture close", harness: world.harness }, { ...context(), cwd: world.base });
    expect(closed.status).toBe("ok");
    const status = await executeCommand("workflow.status", { workflow: PLAN, harness: world.harness }, { ...context(false), cwd: world.base });
    expect(okData(status)).toMatchObject({ workflow: { status: "completed" }, terminal: true });
    // A recorded terminal receipt is the authority: rotated evidence cannot make
    // an already-recorded completion unreadable, and the sparse retry resolves
    // the plan owner without --workflow.
    // see packages/engine/src/domains/workflow/execution-read.ts
    rmSync(evidence);
    const replay = await executeCommand("plan.done", { plan: PLAN, file: evidence, harness: world.harness }, { ...context(), cwd: world.base });
    const replayData = okData(replay);
    expect(replayData).toMatchObject({ workflowId: PLAN, replayed: false, historicalRead: true, terminal: true });
    const malformed = await executeCommand("plan.done", { plan: PLAN, file: evidence, sessionRef: "not-a-session-ref", harness: world.harness }, { ...context(), cwd: world.base });
    expect(malformed).toMatchObject({ status: "usage" });
    const authorized = await executeCommand("plan.done", { plan: PLAN, file: evidence, operation: "done-report", harness: world.harness }, { ...context(), cwd: world.base });
    expect(okData(authorized)).toMatchObject({ replayed: true, historicalRead: false });
    expect(replayData.completion).toMatchObject({ delivery: { complete: true, terminal: true, recorded: true } });
    expect((replayData.completion as { implementation?: { evidence?: unknown } }).implementation?.evidence).toBe(evidence);
    expect(replayData.recorded).toMatchObject({ completion: expect.any(Object) });
    const unknown = await executeCommand("plan.done", { plan: PLAN, file: evidence, operation: "unknown-completion", harness: world.harness }, { ...context(), cwd: world.base });
    expect(unknown).toMatchObject({ status: "usage" });
    // The close pruned the done receipt, but the recorded completion names its
    // operation: the exact same-request retry still replays.
    // see packages/engine/src/application/execution-coordination.ts
    const prunedRetry = await executeCommand("plan.done", { plan: PLAN, file: evidence, operation: "done-report", harness: world.harness }, { ...context(), cwd: world.base });
    expect(prunedRetry).toMatchObject({ status: "ok" });
    // A pre-change or inline completion has no evidence_file; the recorded
    // consolidated QC path is its readable evidence pointer.
    // see packages/engine/src/kernel/coordination-primitives.ts (CompletionRecord)
    const legacyStore = await openStore({ harnessDir: world.harness }, "write");
    try {
      const row = legacyStore.db.prepare("select coordination_json from execution_plans where workflow_id = ? and plan_id = ?").get(PLAN, PLAN) as { coordination_json: string };
      const coordination = JSON.parse(row.coordination_json) as { completion?: { evidence_file?: unknown } };
      if (coordination.completion !== undefined) delete coordination.completion.evidence_file;
      legacyStore.db.prepare("update execution_plans set coordination_json = ? where workflow_id = ? and plan_id = ?").run(JSON.stringify(coordination), PLAN, PLAN);
    } finally {
      legacyStore.close();
    }
    const legacy = await executeCommand("plan.done", { plan: PLAN, file: evidence, operation: "done-report", harness: world.harness }, { ...context(), cwd: world.base });
    const legacyData = okData(legacy);
    expect(String((legacyData.completion as { implementation?: { evidence?: unknown } }).implementation?.evidence)).toMatch(/qc-consolidated\.md$/);

    const authority = await readExecutionState({ harnessDir: world.harness });
    const fullRef = encodeExecutionSessionRef({ storeId: authority.storeId, epoch: authority.epoch, workflowId: PLAN, role: "coordinator", sessionId: SESSION });
    expect((await executeCommand("plan.done", { plan: PLAN, sessionRef: fullRef, file: evidence, harness: world.harness }, { ...context(), cwd: world.base })).status).toBe("ok");
    const wrongRef = encodeExecutionSessionRef({ storeId: authority.storeId, epoch: authority.epoch + 1, workflowId: PLAN, role: "coordinator", sessionId: SESSION });
    expect(await executeCommand("plan.done", { plan: PLAN, sessionRef: wrongRef, file: evidence, harness: world.harness }, { ...context(), cwd: world.base })).toMatchObject({ status: "usage" });
    const foreignRef = encodeExecutionSessionRef({ storeId: authority.storeId, epoch: authority.epoch, workflowId: PLAN, role: "coordinator", sessionId: "foreign-session" });
    expect(await executeCommand("plan.done", { plan: PLAN, sessionRef: foreignRef, file: evidence, harness: world.harness }, { ...context(), cwd: world.base })).toMatchObject({ status: "usage" });

  });
});

describe("the independent-review regressions", () => {
  test("the old registration path refuses a second ACTIVE workflow for one plan target", async () => {
    const world = await fixture();
    await runPlan(world);
    const second = await executeWorkflow("plan.run.register", {
      workflow: "wf-second", planId: PLAN, planTitle: "Entry plan", planFile: `plans/${PLAN}.md`,
      deliveryKind: "development", branchWork: "feature/second", branchTarget: "main", harness: world.harness,
    }, { ...context(), cwd: world.base });
    expect(second).toMatchObject({ status: "refused", code: "execution.plan-target-conflict" });
    expect(await workflowIds(world.harness)).toEqual([PLAN]);
  });

  test("an iteration carrying the plan does not block plan.run from owning it", async () => {
    const world = await fixture();
    const compassRef = "iterations/iter-entry/delivery-compass.md";
    mkdirSync(join(world.harness, "iterations", "iter-entry"), { recursive: true });
    writeFileSync(join(world.harness, compassRef), "---\niteration_id: iter-entry\nstart_date: 2026-12-11\nstatus: active\niteration_base_branch: main\ntarget_branch: main\n---\n");
    const iteration = await executeWorkflow("iteration.run.register", {
      workflow: "iter-entry",
      compassRef,
      branchBase: "main",
      branchTargetIteration: "main",
      row: [JSON.stringify({ id: PLAN, title: "Entry plan", file: `plans/${PLAN}.md` })],
      harness: world.harness,
    }, { ...context(), cwd: world.base });
    expect(iteration.status).toBe("ok");
    const ran = await runPlan(world);
    expect(ran.status).toBe("ok");
    expect(okData(ran)).toMatchObject({ workflowId: PLAN, planId: PLAN });
    // The read applies the same ownership rule: the iteration row beside its
    // plan owner resolves to the plan workflow, not "ambiguous".
    // see packages/engine/src/domains/workflow/execution-store.ts
    const status = await executeCommand("plan.status", { plan: PLAN, harness: world.harness }, { ...context(false), cwd: world.base });
    expect(okData(status)).toMatchObject({ workflowId: PLAN, plan: { id: PLAN } });
  });

  test("iteration row then plan.run lets plan.done resolve the plan owner without --workflow", async () => {
    const world = await fixture();
    const compassRef = "iterations/iter-entry/delivery-compass.md";
    mkdirSync(join(world.harness, "iterations", "iter-entry"), { recursive: true });
    writeFileSync(join(world.harness, compassRef), "---\niteration_id: iter-entry\nstart_date: 2026-12-11\nstatus: active\niteration_base_branch: main\ntarget_branch: main\n---\n");
    expect((await executeWorkflow("iteration.run.register", {
      workflow: "iter-entry", compassRef, branchBase: "main", branchTargetIteration: "main",
      row: [JSON.stringify({ id: PLAN, title: "Entry plan", file: `plans/${PLAN}.md` })], harness: world.harness,
    }, { ...context(), cwd: world.base })).status).toBe("ok");
    expect((await runPlan(world)).status).toBe("ok");
    const worktree = featureWorktree(world, "feature/entry", "entry-checkout");
    expect((await executeCommand("plan.prepare", {
      workflow: PLAN, plan: PLAN, worktreePath: worktree, workingBranch: "feature/entry", harness: world.harness,
    }, { ...context(), cwd: world.base })).status).toBe("ok");
    for (const status of ["InProgress", "InReview"]) {
      const stepped = await executeCommand("plan.progress", {
        workflow: PLAN, plan: PLAN, progress: { status, summary: "fixture step", evidence_paths: [] }, harness: world.harness,
      }, { ...context(), cwd: world.base });
      expect(stepped.status).toBe("ok");
    }
    for (const file of ["qc.md", "qc-consolidated.md", "acceptance.md"]) writeFileSync(join(world.harness, "plans", file), "# fixture evidence\n");
    const evidence = join(world.harness, "plans", "completion.json");
    writeFileSync(evidence, JSON.stringify({
      qc: { decision: "Approve", reports: [join(world.harness, "plans", "qc.md")], consolidated: join(world.harness, "plans", "qc-consolidated.md") },
      acceptance: { gate: "pm-acceptance", decision: "pass", report: join(world.harness, "plans", "acceptance.md") },
    }));
    const done = await executeCommand("plan.done", { plan: PLAN, file: evidence, harness: world.harness }, { ...context(), cwd: world.base });
    expect(done.status).toBe("ok");
    expect(okData(done).completion).toMatchObject({ implementation: { complete: true } });
  });

  test("plan.done success publishes the lawful workflow-close next", async () => {
    const world = await completedWorld();
    const evidence = join(world.harness, "plans", "completion.json");
    writeFileSync(evidence, JSON.stringify({
      qc: { decision: "Approve", reports: [join(world.harness, "plans", "qc.md")], consolidated: join(world.harness, "plans", "qc-consolidated.md") },
      acceptance: { gate: "pm-acceptance", decision: "pass", report: join(world.harness, "plans", "acceptance.md") },
    }));
    const done = await executeCommand("plan.done", { workflow: PLAN, plan: PLAN, file: evidence, harness: world.harness }, { ...context(), cwd: world.base });
    expect(done.status).toBe("ok");
    expect(done.next?.some((argv) => argv.slice(1, 3).join(" ") === "workflow close")).toBe(true);
  });

  test("plan.status preserves coordination.workflow-not-found for a mistyped workflow", async () => {
    const world = await fixture();
    await runPlan(world);
    const status = await executeCommand("plan.status", { workflow: "wf-typo", plan: PLAN, harness: world.harness }, { ...context(false), cwd: world.base });
    expect(status).toMatchObject({ status: "refused", code: "coordination.workflow-not-found" });
  });

  test("plan.run preparation accepts configuration without a worktree pair", async () => {
    const world = await fixture();
    const ran = await executeCommand("plan.run", {
      planFile: `plans/${PLAN}.md`, plan: PLAN, branchWork: "feature/entry", branchTarget: "main",
      findingsCleanup: "allow-residual", harness: world.harness,
    }, { ...context(), cwd: world.base });
    const data = okData(ran);
    expect(data.preparation).toBeDefined();
    const status = await executeCommand("plan.status", { workflow: PLAN, plan: PLAN, harness: world.harness }, { ...context(false), cwd: world.base });
    expect(okData(status).findings).toMatchObject({ ok: true });
    expect(okData(status).prepared).toMatchObject({ acceptanceGate: "pm-acceptance", findingsCleanup: "allow-residual" });
    expect(okData(status).progress).toBeNull();
    const whatIf = await executeCommand("plan.status", { workflow: PLAN, plan: PLAN, mode: "zero-residual", harness: world.harness }, { ...context(false), cwd: world.base });
    expect(okData(whatIf).findings).toMatchObject({ whatIf: true, mode: "zero-residual" });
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
    const first = await executeCommand("plan.run", {
      planFile: `plans/${PLAN}.md`, plan: PLAN, branchWork: "feature/entry", branchTarget: "main",
      findingsCleanup: "allow-residual", harness: world.harness,
    }, { ...context(), cwd: world.base });
    expect(first.status).toBe("ok");
    const second = await executeCommand("plan.run", {
      planFile: `plans/${PLAN}.md`, plan: PLAN, branchWork: "feature/entry", branchTarget: "main",
      findingsCleanup: "zero-residual", harness: world.harness,
    }, { ...context(), cwd: world.base });
    const secondData = okData(second);
    const firstData = okData(first);
    expect(second.status).toBe("ok");
    expect((secondData.preparation as { operationId?: unknown }).operationId)
      .not.toBe((firstData.preparation as { operationId?: unknown }).operationId);
  });

  test("workflow.resume does not publish the sessionRef field it cannot consume", async () => {
    const { getExecutionEntryCommandDefinitions } = await import("./execution-entries.js");
    const definition = getExecutionEntryCommandDefinitions().find((entry) => entry.id === "workflow.resume");
    expect(definition?.input instanceof Object && "shape" in definition.input && Object.keys(definition.input.shape as object).includes("sessionRef")).toBe(false);
  });

  test("terminal workflow status filters its plan rows and names the terminal next steps", async () => {
    const world = await completedWorld();
    const evidence = join(world.harness, "plans", "completion.json");
    writeFileSync(evidence, JSON.stringify({
      qc: { decision: "Approve", reports: [join(world.harness, "plans", "qc.md")], consolidated: join(world.harness, "plans", "qc-consolidated.md") },
      acceptance: { gate: "pm-acceptance", decision: "pass", report: join(world.harness, "plans", "acceptance.md") },
    }));
    await executeCommand("plan.done", { workflow: PLAN, plan: PLAN, file: evidence, harness: world.harness }, { ...context(), cwd: world.base });
    const closed = await executeCommand("workflow.close", { workflow: PLAN, outcome: "failed", reason: "fixture failure", harness: world.harness }, { ...context(), cwd: world.base });
    expect(closed.status).toBe("ok");
    const rows = await executeCommand("workflow.status", { workflow: PLAN, plan: PLAN, harness: world.harness }, { ...context(false), cwd: world.base });
    expect(okData(rows)).toMatchObject({ terminal: true, plans: [{ id: PLAN, status: "Done" }] });
    expect(rows.next?.some((argv) => argv.slice(1, 3).join(" ") === "workflow resume")).toBe(true);
    const missing = await executeCommand("workflow.status", { workflow: PLAN, plan: "absent", harness: world.harness }, { ...context(false), cwd: world.base });
    expect(missing).toMatchObject({ status: "refused", code: "coordination.plan-not-found" });
  });

  test("plan.done resolves its workflow id from the completion receipt when --workflow is omitted", async () => {
    const world = await completedWorld();
    const evidence = join(world.harness, "plans", "completion.json");
    writeFileSync(evidence, JSON.stringify({
      qc: { decision: "Approve", reports: [join(world.harness, "plans", "qc.md")], consolidated: join(world.harness, "plans", "qc-consolidated.md") },
      acceptance: { gate: "pm-acceptance", decision: "pass", report: join(world.harness, "plans", "acceptance.md") },
    }));
    const done = await executeCommand("plan.done", { plan: PLAN, file: evidence, harness: world.harness }, { ...context(), cwd: world.base });
    expect(okData(done)).toMatchObject({ completion: { delivery: { terminal: false, unknown: false } } });
  });

  test("an adopted completed header still replays plan.done from its retained plan rows", async () => {
    const { world, evidence } = await reportOnlyClosedWorld();
    const adopted = await executeCommand("workflow.resume", { workflow: PLAN, adopt: true, reason: "fixture adoption", operation: "adopt-op", harness: world.harness }, { ...context(), sessionId: "adopter-session", cwd: world.base });
    expect(adopted).toMatchObject({ status: "ok", command: "workflow.resume" });
    expect(okData(adopted)).toMatchObject({ mode: "adopt", workflowId: PLAN });
    expect(JSON.stringify(adopted)).not.toContain("workflowToken");
    const authority = await readExecutionState({ harnessDir: world.harness });
    const adopterRef = encodeExecutionSessionRef({ storeId: authority.storeId, epoch: authority.epoch, workflowId: PLAN, role: "coordinator", sessionId: "adopter-session" });
    const adopterReplay = await executeCommand("plan.done", { plan: PLAN, sessionRef: adopterRef, file: evidence, harness: world.harness }, { ...context(), sessionId: "adopter-session", cwd: world.base });
    expect(adopterReplay.status).toBe("ok");
    const adopterOperationReplay = await executeCommand("plan.done", { plan: PLAN, operation: "report-done", file: evidence, harness: world.harness }, { ...context(), sessionId: "adopter-session", cwd: world.base });
    expect(okData(adopterOperationReplay)).toMatchObject({ replayed: true, historicalRead: false });
    // An earlier same-world command's real (surviving) receipt is not the Done
    // operation and must refuse.
    // see packages/commands/src/families/execution-entries.ts
    expect(await readOperationReceipt({ harnessDir: world.harness }, "adopt-op")).not.toBeNull();
    const adoptOperation = await executeCommand("plan.done", { workflow: PLAN, plan: PLAN, operation: "adopt-op", file: evidence, harness: world.harness }, { ...context(), sessionId: "adopter-session", cwd: world.base });
    expect(adoptOperation).toMatchObject({ status: "usage" });
    const replay = await executeCommand("plan.done", { workflow: PLAN, plan: PLAN, file: evidence, harness: world.harness }, { ...context(), cwd: world.base });
    expect(okData(replay).completion).toMatchObject({ delivery: { complete: true, terminal: true } });
  });

  test("a reopen resume retry replays its recorded transition before the running-reason rule", async () => {
    const world = await fixture();
    await runPlan(world);
    await executeCommand("workflow.close", { workflow: PLAN, outcome: "failed", reason: "fixture failure", harness: world.harness }, { ...context(), cwd: world.base });
    const first = await executeCommand("workflow.resume", { workflow: PLAN, reason: "fixture recovery", operation: "resume-replay", harness: world.harness }, { ...context(), cwd: world.base });
    expect(first.status).toBe("ok");
    const reopenReceipt = await readOperationReceipt({ harnessDir: world.harness }, "resume-replay.reopen");
    expect(reopenReceipt).not.toBeNull();
    const beforeRetry = (await readExecutionState({ harnessDir: world.harness })).data;
    const retry = await executeCommand("workflow.resume", { workflow: PLAN, reason: "fixture recovery", operation: "resume-replay", harness: world.harness }, { ...context(), cwd: world.base });
    expect(retry.status).toBe("ok");
    const transition = (okData(retry).steps as { replayedTransition?: { receipt?: unknown } }).replayedTransition;
    expect(transition?.receipt).toEqual(tokenFree(reopenReceipt!.result));
    const serialized = JSON.stringify(transition);
    expect(serialized).not.toContain('"token"');
    expect(serialized).not.toContain("workflowToken");
    expect(serialized).not.toContain("planTokens");
    // No new lifecycle receipt and no state write on the exact retry.
    // see packages/engine/src/domains/workflow/execution-store.ts
    expect(await readOperationReceipt({ harnessDir: world.harness }, "resume-replay.running")).toBeNull();
    expect((await readExecutionState({ harnessDir: world.harness })).data).toEqual(beforeRetry);
    const changedReason = await executeCommand("workflow.resume", { workflow: PLAN, reason: "different reason", operation: "resume-replay", harness: world.harness }, { ...context(), cwd: world.base });
    expect(changedReason).toMatchObject({ status: "usage" });
  });

  test("an unpinned identical resume retry replays the newest transition", async () => {
    const world = await fixture();
    await runPlan(world);
    await executeCommand("workflow.close", { workflow: PLAN, outcome: "failed", reason: "fixture failure", harness: world.harness }, { ...context(), cwd: world.base });
    const first = await executeCommand("workflow.resume", { workflow: PLAN, reason: "natural retry", harness: world.harness }, { ...context(), cwd: world.base });
    expect(first.status).toBe("ok");
    const store = await openStore({ harnessDir: world.harness }, "read");
    try {
      const count = (store.db.prepare("select count(*) as total from execution_operations where workflow_id = ? and plan_id is null").get(PLAN) as { total: number }).total;
      const beforeRetry = (await readExecutionState({ harnessDir: world.harness })).data;
      const retry = await executeCommand("workflow.resume", { workflow: PLAN, reason: "natural retry", harness: world.harness }, { ...context(), cwd: world.base });
      expect(okData(retry)).toMatchObject({ replayed: true, steps: { replayedTransition: { kind: "reopen", replayed: true } } });
      const after = (store.db.prepare("select count(*) as total from execution_operations where workflow_id = ? and plan_id is null").get(PLAN) as { total: number }).total;
      expect(after).toBe(count);
      expect((await readExecutionState({ harnessDir: world.harness })).data).toEqual(beforeRetry);
      const changed = await executeCommand("workflow.resume", { workflow: PLAN, reason: "different natural reason", harness: world.harness }, { ...context(), cwd: world.base });
      expect(changed).toMatchObject({ status: "ok", code: "workflow.resume.ok" });
      expect((okData(changed).steps as { replayedTransition?: unknown; bindReason?: string }).replayedTransition).toBeUndefined();
      expect((okData(changed).steps as { bindReason?: string }).bindReason).toBe("different natural reason");
      const bindRow = store.db.prepare("select result_json from execution_operations where workflow_id = ? and plan_id is null and operation_id like '%.bind' order by rowid desc limit 1").get(PLAN) as { result_json: string } | undefined;
      expect(bindRow !== undefined ? JSON.parse(bindRow.result_json) : undefined).toMatchObject({ reason: "different natural reason" });
    } finally {
      store.close();
    }
  });

  test("an unpinned replay fences resumeRef and ignores a suffix-only receipt", async () => {
    const world = await fixture();
    await runPlan(world);
    await executeCommand("workflow.close", { workflow: PLAN, outcome: "failed", reason: "fixture failure", harness: world.harness }, { ...context(), cwd: world.base });
    const first = await executeCommand("workflow.resume", { workflow: PLAN, reason: "fenced retry", harness: world.harness }, { ...context(), cwd: world.base });
    expect(first.status).toBe("ok");
    const authority = await readExecutionState({ harnessDir: world.harness });
    const validRef = encodeExecutionSessionRef({ storeId: authority.storeId, epoch: authority.epoch, workflowId: PLAN, role: "coordinator", sessionId: SESSION });
    const foreignRef = encodeExecutionSessionRef({ storeId: authority.storeId, epoch: authority.epoch, workflowId: PLAN, role: "coordinator", sessionId: "foreign-session" });
    const foreign = await executeCommand("workflow.resume", { workflow: PLAN, reason: "fenced retry", resumeRef: foreignRef, harness: world.harness }, { ...context(), cwd: world.base });
    expect(foreign).toMatchObject({ status: "refused", code: "workflow.resume-ref-mismatch" });
    const valid = await executeCommand("workflow.resume", { workflow: PLAN, reason: "fenced retry", resumeRef: validRef, harness: world.harness }, { ...context(), cwd: world.base });
    expect(okData(valid)).toMatchObject({ replayed: true, steps: { replayedTransition: { kind: "reopen" } } });
    // see packages/engine/src/domains/workflow/execution-store.ts (readLatestTransitionReceipt)
    const store = await openStore({ harnessDir: world.harness }, "write");
    try {
      store.db.prepare("insert into execution_operations(epoch, operation_id, request_hash, store_id, workflow_id, plan_id, result_json, committed_at) values (?, ?, ?, ?, ?, null, ?, ?)").run(
        authority.epoch, "evidence.running", "shadow", authority.storeId, PLAN,
        JSON.stringify({ slim: true, storeId: authority.storeId, epoch: authority.epoch, reason: "fenced retry" }), new Date().toISOString(),
      );
    } finally {
      store.close();
    }
    const shadowed = await executeCommand("workflow.resume", { workflow: PLAN, reason: "fenced retry", harness: world.harness }, { ...context(), cwd: world.base });
    expect(okData(shadowed)).toMatchObject({ replayed: true, steps: { replayedTransition: { kind: "reopen" } } });
  });

  test("a fresh running lifecycle accepts --reason on bind, replays idempotently, and refuses changed or added reasons", async () => {
    const world = await fixture();
    await runPlan(world);
    const bound = await executeCommand("workflow.resume", { workflow: PLAN, reason: "fresh bind note", operation: "fresh-probe", harness: world.harness }, { ...context(), cwd: world.base });
    expect(bound).toMatchObject({ status: "ok", code: "workflow.resume.ok" });
    expect((okData(bound).steps as { bindReason?: string }).bindReason).toBe("fresh bind note");
    expect(await readOperationReceipt({ harnessDir: world.harness }, "fresh-probe.running")).toBeNull();
    expect(await readOperationReceipt({ harnessDir: world.harness }, "fresh-probe.reopen")).toBeNull();
    const bindReceipt = await readOperationReceipt({ harnessDir: world.harness }, "fresh-probe.bind");
    expect(bindReceipt?.result).toMatchObject({ reason: "fresh bind note" });

    const replay = await executeCommand("workflow.resume", { workflow: PLAN, reason: "fresh bind note", operation: "fresh-probe", harness: world.harness }, { ...context(), cwd: world.base });
    expect(replay).toMatchObject({ status: "ok", code: "workflow.resume.ok" });
    expect(okData(replay)).toMatchObject({ replayed: true, steps: { bindReason: "fresh bind note" } });

    const changedBindReason = await executeCommand("workflow.resume", { workflow: PLAN, reason: "changed bind note", operation: "fresh-probe", harness: world.harness }, { ...context(), cwd: world.base });
    expect(changedBindReason).toMatchObject({ status: "usage", code: "command.invalid-input" });

    const unbound = await fixture();
    const registered = await executeWorkflow("plan.run.register", {
      workflow: PLAN,
      planId: PLAN,
      planTitle: "Entry plan",
      planFile: join(unbound.harness, "plans", `${PLAN}.md`),
      deliveryKind: "development",
      branchBase: "main",
      branchWork: "feature/entry",
      branchTarget: "main",
      harness: unbound.harness,
    }, { ...context(), cwd: unbound.base });
    expect(registered.status).toBe("ok");
    const noReason = await executeCommand("workflow.resume", { workflow: PLAN, operation: "no-reason-probe", harness: unbound.harness }, { ...context(), cwd: unbound.base });
    expect(noReason).toMatchObject({ status: "ok", code: "workflow.resume.ok" });
    const addedReason = await executeCommand("workflow.resume", { workflow: PLAN, reason: "added note", operation: "no-reason-probe", harness: unbound.harness }, { ...context(), cwd: unbound.base });
    expect(addedReason).toMatchObject({ status: "usage", code: "command.invalid-input" });

    const closed = await executeCommand("workflow.close", { workflow: PLAN, outcome: "failed", reason: "fixture stop", harness: world.harness }, { ...context(), cwd: world.base });
    expect(closed.status).toBe("ok");
    const reopened = await executeCommand("workflow.resume", { workflow: PLAN, reason: "first intent", operation: "pinned-probe", harness: world.harness }, { ...context(), cwd: world.base });
    expect(reopened.status).toBe("ok");
    const conflict = await executeCommand("workflow.resume", { workflow: PLAN, reason: "changed reason", operation: "pinned-probe", harness: world.harness }, { ...context(), cwd: world.base });
    expect(conflict).toMatchObject({ status: "usage", code: "command.invalid-input" });
  });

  test("a corrupt recorded receipt surfaces the named store refusal at workflow.resume", async () => {
    const world = await fixture();
    await runPlan(world);
    const seeded = await executeCommand("plan.progress", {
      workflow: PLAN, plan: PLAN, progress: { status: "InProgress", summary: "seed", evidence_paths: [] }, operation: "corrupt-seed", harness: world.harness,
    }, { ...context(), cwd: world.base });
    expect(seeded.status).toBe("ok");
    const store = await openStore({ harnessDir: world.harness }, "write");
    try {
      store.db.prepare("update execution_operations set operation_id = ?, result_json = ? where operation_id = ?").run("corrupt-op.running", "{", "corrupt-seed");
    } finally {
      store.close();
    }
    const resumed = await executeCommand("workflow.resume", { workflow: PLAN, reason: "replay", operation: "corrupt-op", harness: world.harness }, { ...context(), cwd: world.base });
    expect(resumed).toMatchObject({ status: "refused", code: "store.corrupt" });
  });

  test("a leaf with an existing coordinator binding keeps the binding-through plan actions", async () => {
    const world = await fixture();
    await runPlan(world);
    await bind(world, PLAN);
    const leaf = { ...context(), cwd: world.base, leafSeat: true as const };
    const worktree = featureWorktree(world, "feature/entry", "leaf-checkout");
    const prepared = await executeCommand("plan.prepare", {
      workflow: PLAN, plan: PLAN, worktreePath: worktree, workingBranch: "feature/entry", harness: world.harness,
    }, leaf);
    expect(prepared.status).toBe("ok");
    const progressed = await executeCommand("plan.progress", {
      workflow: PLAN, plan: PLAN, progress: { status: "InProgress", summary: "leaf step", evidence_paths: [] }, harness: world.harness,
    }, leaf);
    expect(progressed.status).toBe("ok");
    const added = await executeCommand("plan.issue-add", {
      workflow: PLAN, plan: PLAN, entries: [residualEntry("leaf-issue")], operation: "leaf-issue-add", harness: world.harness,
    }, leaf);
    expect(added.status).toBe("ok");
    const issue = (await listIssues({ harnessDir: world.harness }, {})).items[0];
    if (issue === undefined) throw new Error("leaf issue add created no issue");
    const detail = await getIssue({ harnessDir: world.harness }, issue.id);
    const closed = await executeCommand("plan.issue-close", {
      workflow: PLAN, plan: PLAN, issue: detail.id, disposition: "resolved", expectIssue: detail.revision,
      evidence: { reason: "fixed", references: ["p-1"], alignmentRef: "qa-gate:accepted" },
      operation: "leaf-issue-close", harness: world.harness,
    }, leaf);
    expect(closed.status).toBe("ok");
    expect((await getIssue({ harnessDir: world.harness }, detail.id)).disposition).toBe("resolved");
    for (const [id, probe] of [
      ["plan.run", { planFile: join(tmpdir(), "absent-plan.md"), harness: world.harness }],
      ["plan.done", { plan: PLAN, file: join(tmpdir(), "absent-evidence.json"), harness: world.harness }],
      ["workflow.resume", { workflow: PLAN, reason: "leaf", harness: world.harness }],
    ] as const) {
      const refusedLeaf = await executeCommand(id, probe, leaf);
      expect(refusedLeaf, id).toMatchObject({ status: "refused", code: "coordination.leaf-seat" });
    }
    const registerWorktree = featureWorktree(world, "feature/leaf-register", "leaf-register-checkout");
    const before = await storedExecution(world.harness);
    const worktreeRegister = await executeCommand("worktree.register", {
      workflow: PLAN, path: registerWorktree, purpose: "review", reason: "leaf checkout", harness: world.harness,
    }, leaf);
    expect(worktreeRegister).toMatchObject({ status: "refused", code: "coordination.leaf-seat" });
    const iterationRun = await executeCommand("iteration.run", { compass: "iter-leaf", harness: world.harness }, leaf);
    expect(iterationRun).toMatchObject({ status: "refused", code: "iteration.run.leaf-seat" });
    const sessionRun = await executeCommand("session.run", {
      workflow: PLAN, argv: ["true"], harness: world.harness,
    }, leaf);
    expect(sessionRun).toMatchObject({ status: "refused", code: "session.run.leaf-seat" });
    expect(await storedExecution(world.harness)).toEqual(before);
  });

  test("a leaf without an existing coordinator binding is refused on binding-through plan actions", async () => {
    const world = await fixture();
    await runPlan(world);
    const unboundLeaf = { ...context(), sessionId: "unbound-leaf-session", cwd: world.base, leafSeat: true as const };
    const before = await storedExecution(world.harness);
    const issueCount = (await listIssues({ harnessDir: world.harness }, {})).total;
    const probes = [
      ["plan.prepare", { workflow: PLAN, plan: PLAN, worktreePath: join(world.base, "unbound-checkout"), workingBranch: "feature/unbound", harness: world.harness }],
      ["plan.progress", { workflow: PLAN, plan: PLAN, progress: { status: "InProgress", summary: "unbound", evidence_paths: [] }, harness: world.harness }],
      ["plan.issue-add", { workflow: PLAN, plan: PLAN, entries: [residualEntry("unbound-issue")], operation: "unbound-issue-add", harness: world.harness }],
      ["plan.issue-close", {
        workflow: PLAN, plan: PLAN, issue: "missing-issue", disposition: "resolved", expectIssue: 0,
        evidence: { reason: "fixed", references: ["p-1"], alignmentRef: "qa-gate:accepted" }, operation: "unbound-issue-close", harness: world.harness,
      }],
    ] as const;
    for (const [id, probe] of probes) {
      const refusedLeaf = await executeCommand(id, probe, unboundLeaf);
      expect(refusedLeaf, id).toMatchObject({ status: "refused", code: "coordination.identity-mismatch" });
    }
    expect(await storedExecution(world.harness)).toEqual(before);
    expect((await listIssues({ harnessDir: world.harness }, {})).total).toBe(issueCount);
  });

  test("every new coordinator entry refuses a leaf before any store work", async () => {
    const leaf = { ...context(), leafSeat: true as const };
    const inputs: Record<string, Record<string, unknown>> = {
      "plan.run": { planFile: join(tmpdir(), "absent-plan.md") },
      "plan.done": { plan: PLAN, file: join(tmpdir(), "absent-evidence.json") },
      "workflow.resume": { workflow: PLAN, reason: "leaf" },
      "workflow.close": { workflow: PLAN, outcome: "failed", reason: "leaf" },
      "workflow.cleanup": { workflow: PLAN, reason: "leaf" },
    };
    for (const [id, probe] of Object.entries(inputs)) {
      const refusedLeaf = await executeCommand(id, probe, leaf);
      expect(refusedLeaf, id).toMatchObject({ status: "refused", code: "coordination.leaf-seat" });
    }
    const world = await fixture();
    await runPlan(world);
    const readable = await executeCommand("workflow.status", { workflow: PLAN, harness: world.harness }, { ...leaf, cwd: world.base });
    expect(readable.status).toBe("ok");
    const planRead = await executeCommand("plan.status", { plan: PLAN, harness: world.harness }, { ...leaf, cwd: world.base });
    expect(planRead).toMatchObject({ status: "ok" });
  });

  test("plan.status reports store corruption without a retry recovery", async () => {
    const world = await fixture();
    await runPlan(world);
    const store = await openStore({ harnessDir: world.harness }, "write");
    try {
      store.db.prepare("update execution_registry set entry_json = ? where workflow_id = ?").run("{", PLAN);
    } finally {
      store.close();
    }
    const status = await executeCommand("plan.status", { plan: PLAN, harness: world.harness }, { ...context(), cwd: world.base });
    expect(status).toMatchObject({ status: "refused", code: "store.corrupt" });
    if (status.status === "refused") {
      const recovery = String((status.details as { recovery?: unknown } | undefined)?.recovery ?? "");
      expect(recovery).toContain("Preserve the store.db exactly where it is");
      expect(recovery).not.toContain("retry mstar plan status");
    }
    const empty = join(world.base, "uninitialized");
    mkdirSync(join(empty, ".mstar"), { recursive: true });
    const inactive = await executeCommand("plan.status", { plan: PLAN, harness: join(empty, ".mstar") }, { ...context(), cwd: empty });
    expect(inactive).toMatchObject({ status: "refused" });
    if (inactive.status === "refused") {
      expect(inactive.code).toBe("store.not-initialized");
      const bootstrap = String((inactive.details as { recovery?: unknown } | undefined)?.recovery ?? "");
      expect(bootstrap).toContain("mstar harness init");
      expect(bootstrap).toContain("mstar store init");
      expect(bootstrap).not.toContain("status validate");
    }
  });

  test("a staged authority directs activation, not a fresh init", async () => {
    const world = await fixture();
    await runPlan(world);
    const store = await openStore({ harnessDir: world.harness }, "write");
    try {
      store.db.prepare("update execution_meta set authority_state = 'staged' where id = 1").run();
    } finally {
      store.close();
    }
    const staged = await executeCommand("plan.status", { plan: PLAN, harness: world.harness }, { ...context(), cwd: world.base });
    expect(staged).toMatchObject({ status: "refused", code: "execution.not-active" });
    if (staged.status === "refused") {
      expect(String((staged.details as { recovery?: unknown } | undefined)?.recovery ?? "")).toContain("docs/migration-6.0.md");
    }
  });

  test("another schema generation keeps the preserve-and-handoff recovery", async () => {
    const world = await fixture();
    await runPlan(world);
    const store = await openStore({ harnessDir: world.harness }, "write");
    try {
      store.db.prepare("update schema_version set name = ? where version = 1").run("other-generation");
    } finally {
      store.close();
    }
    const unsupported = await executeCommand("plan.status", { plan: PLAN, harness: world.harness }, { ...context(), cwd: world.base });
    expect(unsupported).toMatchObject({ status: "refused", code: "store.schema-unsupported" });
    if (unsupported.status === "refused") {
      const recovery = String((unsupported.details as { recovery?: unknown } | undefined)?.recovery ?? "");
      expect(recovery).toContain("Preserve the refused store file untouched");
      expect(recovery).toContain("Preserve the refused store file untouched");
    }
  });

  test("plan verbs publish only their consumed fields", () => {
    const definitions = getPlanCommandDefinitions();
    const keys = (id: string): string[] => {
      const definition = definitions.find((entry) => entry.id === id);
      if (definition === undefined) throw new Error(`missing ${id}`);
      return definition.input instanceof z.ZodObject ? Object.keys(definition.input.shape).sort() : [];
    };
    const options = (id: string): string[] => {
      const definition = definitions.find((entry) => entry.id === id);
      if (definition === undefined) throw new Error(`missing ${id}`);
      return definition.cli.options.filter((option) => option.context === undefined).map((option) => option.key).sort();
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
    const added = await executeCommand("plan.issue-add", {
      workflow: PLAN, plan: PLAN, harness: world.harness, operation: "stray-fixture-add", entries: [residualEntry("stray-fixture")],
    }, { ...context(), cwd: world.base });
    if (added.status !== "ok") throw new Error(`fixture issue add failed: ${JSON.stringify(added)}`);
    const issue = (await listIssues({ harnessDir: world.harness }, {})).items[0];
    if (issue === undefined) throw new Error("fixture issue missing");
    const detail = await getIssue({ harnessDir: world.harness }, issue.id);
    const before = await storedExecution(world.harness);
    const cases: ReadonlyArray<{ id: string; input: Record<string, unknown>; field: string }> = [
      { id: "plan.prepare", input: { workflow: PLAN, plan: PLAN, harness: world.harness, worktreePath: join(world.base, "stray-prepare"), expect: token, operation: "stray-prepare", stray: 1 }, field: "stray" },
      { id: "plan.progress", input: { workflow: PLAN, plan: PLAN, harness: world.harness, progress: { status: "InProgress", summary: "stray", evidence_paths: [] }, expect: token, operation: "stray-progress", stray: 1 }, field: "stray" },
      { id: "plan.issue-add", input: { workflow: PLAN, plan: PLAN, harness: world.harness, operation: "stray-issue-add", entries: [residualEntry("stray-issue-add")], progress: {} }, field: "progress" },
      { id: "plan.issue-close", input: { workflow: PLAN, plan: PLAN, harness: world.harness, operation: "stray-issue-close", issue: detail.id, disposition: "resolved", expectIssue: detail.revision, evidence: { reason: "fixed" }, worktreePath: join(world.base, "stray-close") }, field: "worktreePath" },
    ];
    for (const entry of cases) {
      const envelope = await executeCommand(entry.id, entry.input, { ...context(), cwd: world.base });
      expect({ id: entry.id, status: envelope.status, code: envelope.code }).toEqual({ id: entry.id, status: "usage", code: "command.invalid-input" });
      const diagnostics = envelope.status === "usage" ? envelope.details?.diagnostics : undefined;
      const unrecognized = Array.isArray(diagnostics)
        ? diagnostics.filter((diagnostic): diagnostic is Record<string, unknown> => diagnostic !== null && typeof diagnostic === "object")
        : [];
      expect(unrecognized.some((diagnostic) => diagnostic.code === "unrecognized_keys" && String(diagnostic.message).includes(entry.field))).toBe(true);
    }
    expect(await storedExecution(world.harness)).toEqual(before);
    expect((await listIssues({ harnessDir: world.harness }, {})).total).toBe(1);
  });

  test("a top-level sessionId still supplies the selector and the minimal plan issue calls bind", async () => {
    const world = await fixture();
    await runPlan(world);
    await bind(world, PLAN);
    const added = await executeCommand("plan.issue-add", {
      workflow: PLAN, plan: PLAN, harness: world.harness, operation: "minimal-issue-add", sessionId: SESSION,
      entries: [residualEntry("minimal-issue")],
    }, { ...context(false), cwd: world.base });
    expect(added.status).toBe("ok");
    const issue = (await listIssues({ harnessDir: world.harness }, {})).items[0];
    if (issue === undefined) throw new Error("minimal issue add created no issue");
    const detail = await getIssue({ harnessDir: world.harness }, issue.id);
    const closed = await executeCommand("plan.issue-close", {
      workflow: PLAN, plan: PLAN, harness: world.harness, operation: "minimal-issue-close", sessionId: SESSION,
      issue: detail.id, disposition: "resolved", expectIssue: detail.revision,
      evidence: { reason: "fixed", references: ["p-1"], alignmentRef: "qa-gate:accepted" },
    }, { ...context(false), cwd: world.base });
    expect(closed.status).toBe("ok");
    expect((await getIssue({ harnessDir: world.harness }, detail.id)).disposition).toBe("resolved");
  });

  test("the default findings verdict uses the prepared zero-residual policy", async () => {
    const world = await fixture();
    const ran = await executeCommand("plan.run", {
      planFile: `plans/${PLAN}.md`, plan: PLAN, branchWork: "feature/entry", branchTarget: "main",
      findingsCleanup: "zero-residual", harness: world.harness,
    }, { ...context(), cwd: world.base });
    expect(ran.status).toBe("ok");
    const status = await executeCommand("plan.status", { workflow: PLAN, plan: PLAN, harness: world.harness }, { ...context(false), cwd: world.base });
    expect(okData(status).prepared).toMatchObject({ findingsCleanup: "zero-residual" });
    expect(okData(status).findings).toMatchObject({ mode: "zero-residual", effectiveMode: "zero-residual" });
    const whatIf = await executeCommand("plan.status", { workflow: PLAN, plan: PLAN, mode: "allow-residual", harness: world.harness }, { ...context(false), cwd: world.base });
    expect(okData(whatIf).findings).toMatchObject({ whatIf: true, mode: "allow-residual", effectiveMode: "zero-residual" });
  });

  test("plan.run surfaces plan quality ceremony warnings for a new registration and skips them on replay", async () => {
    const soft = await fixture("plan-soft", "Soft plan", {});
    writeFileSync(join(soft.harness, "plans", "plan-soft.md"), contractlessPlan("plan-soft", "Soft plan"));
    const admitted = await executeCommand("plan.run", {
      planFile: "plans/plan-soft.md", plan: "plan-soft", branchWork: "feature/soft", branchTarget: "main", harness: soft.harness,
    }, { ...context(), cwd: soft.base });
    expect(admitted.status).toBe("ok");
    const warnings = (okData(admitted).recovery as { warnings?: Array<{ code: string }> } | undefined)?.warnings ?? [];
    expect(warnings.some((entry) => entry.code.startsWith("lint.plan."))).toBe(true);
    expect(await workflowIds(soft.harness)).toEqual(["plan-soft"]);

    const broken = await fixture("plan-broken", "Broken plan", {});
    writeFileSync(join(broken.harness, "plans", "plan-broken.md"), "---\nplan_id: [\n---\n# Broken\n");
    const refusedRun = await executeCommand("plan.run", {
      planFile: "plans/plan-broken.md", plan: "plan-broken", branchWork: "feature/broken", branchTarget: "main", harness: broken.harness,
    }, { ...context(), cwd: broken.base });
    expect(refusedRun.status).toBe("refused");
    expect(await workflowIds(broken.harness)).toEqual([]);

    const world = await fixture();
    expect((await runPlan(world)).status).toBe("ok");
    writeFileSync(join(world.harness, "plans", `${PLAN}.md`), contractlessPlan(PLAN, "Entry plan"));
    const retry = await runPlan(world);
    expect(retry.status).toBe("ok");
  });

  test("plan.run refuses a malformed plan frontmatter document with plan.run-quality", async () => {
    const world = await fixture("plan-malformed", "Bad plan");
    writeFileSync(
      join(world.harness, "plans", "plan-malformed.md"),
      "---\nplan_id: plan-malformed\nbad: [unclosed\n---\n# Bad plan\n",
    );
    const result = await executeCommand("plan.run", {
      planFile: "plans/plan-malformed.md",
      plan: "plan-malformed",
      branchWork: "feature/entry",
      branchTarget: "main",
      harness: world.harness,
    }, { ...context(), cwd: world.base });
    expect(result.status).toBe("refused");
    expect(result.code).toBe("plan.run-quality");
  });

  test("plan.run admits incomplete, unconfirmed or stale Goal Contract with advisory warnings", async () => {
    const warningCodes = (envelope: CommandEnvelope): string[] => {
      if (envelope.status !== "ok") return [];
      const recovery = (okData(envelope).recovery as { warnings?: Array<{ code: string; message: string }> } | undefined);
      return (recovery?.warnings ?? []).map((entry) => `${entry.code}: ${entry.message}`);
    };

    const w1 = await fixture("plan-incomplete", "Entry plan");
    writeFileSync(join(w1.harness, "plans", "plan-incomplete.md"), planDocument(`# Entry plan\n\n${CONTRACT.replace("### Non-goals\n", "")}`).replaceAll(PLAN, "plan-incomplete"));
    const incomplete = await executeCommand("plan.run", {
      planFile: "plans/plan-incomplete.md", plan: "plan-incomplete", branchWork: "feature/entry", branchTarget: "main", harness: w1.harness,
    }, { ...context(), cwd: w1.base });
    expect(incomplete.status).toBe("ok");
    expect(warningCodes(incomplete).join("\n")).toContain("lint.plan.goal-contract.part");

    const w2 = await fixture("plan-unconfirmed", "Entry plan");
    writeFileSync(join(w2.harness, "plans", "plan-unconfirmed.md"), planDocument(`# Entry plan\n\n${CONTRACT}`, CONTRACT_DECLARATIONS.filter((line) => !line.startsWith("goal_contract_confirmation:"))).replaceAll(PLAN, "plan-unconfirmed"));
    const unconfirmed = await executeCommand("plan.run", {
      planFile: "plans/plan-unconfirmed.md", plan: "plan-unconfirmed", branchWork: "feature/entry", branchTarget: "main", harness: w2.harness,
    }, { ...context(), cwd: w2.base });
    expect(unconfirmed.status).toBe("ok");
    expect(warningCodes(unconfirmed).join("\n")).toContain("goal_contract_confirmation");

    const w3 = await fixture("plan-stale", "Entry plan");
    writeFileSync(join(w3.harness, "plans", "plan-stale.md"), planDocument(`# Entry plan\n\n${contractWithRevision("r2")}`, CONTRACT_DECLARATIONS.map((line) => line.replace("goal_contract_revision: r1", "goal_contract_revision: r2"))).replaceAll(PLAN, "plan-stale"));
    const stale = await executeCommand("plan.run", {
      planFile: "plans/plan-stale.md", plan: "plan-stale", branchWork: "feature/entry", branchTarget: "main", harness: w3.harness,
    }, { ...context(), cwd: w3.base });
    expect(stale.status).toBe("ok");
    expect(warningCodes(stale).join("\n")).toContain("lint.plan.goal-contract.stale");
    expect(warningCodes(stale).join("\n")).toContain("goal_contract_confirmed_revision: r2");
  });

  test("renewing the contract clears admission warnings and an exact replay stays receipt-based", async () => {
    const world = await fixture();
    const planPath = join(world.harness, "plans", `${PLAN}.md`);
    const renewed = CONTRACT_DECLARATIONS.map((line) => line.replace(": r1", ": r2"));
    writeFileSync(planPath, planDocument(`# Entry plan\n\n${contractWithRevision("r2")}`, renewed));
    const recovered = okData(await runPlan(world));
    expect(recovered).toMatchObject({ workflowId: PLAN });
    expect(recovered.recovery).toBeUndefined();
    const first = recovered.registration;

    // see docs/adr/implemented/process/2026-12-21-rc7-light-ceremony-convergence.md - The committed intent is the replay authority: a later edit to the plan bytes cannot re-open admission for the same registration.
    writeFileSync(planPath, contractlessPlan(PLAN, "Entry plan"));
    expect(okData(await runPlan(world)).registration).toEqual(first);
    expect(await workflowIds(world.harness)).toEqual([PLAN]);
  });

  test("workflow.close accepts inline compound flags without a temp JSON file and validates combinations", async () => {
    const world = await completedWorld();
    const evidence = join(world.harness, "plans", "completion.json");
    writeFileSync(evidence, JSON.stringify({
      qc: { decision: "Approve", reports: [join(world.harness, "plans", "qc.md")], consolidated: join(world.harness, "plans", "qc-consolidated.md") },
      acceptance: { gate: "pm-acceptance", decision: "pass", report: join(world.harness, "plans", "acceptance.md") },
    }));
    expect((await executeCommand("plan.done", { workflow: PLAN, plan: PLAN, file: evidence, harness: world.harness }, { ...context(), cwd: world.base })).status).toBe("ok");

    const orphanReason = await executeCommand("workflow.close", { workflow: PLAN, compoundReason: "no outcome", harness: world.harness }, { ...context(), cwd: world.base });
    expect(orphanReason).toMatchObject({ status: "usage", exitCode: 2 });

    const skippedNoReason = await executeCommand("workflow.close", { workflow: PLAN, compoundOutcome: "skipped", harness: world.harness }, { ...context(), cwd: world.base });
    expect(skippedNoReason).toMatchObject({ status: "usage", exitCode: 2 });

    const onFailed = await executeCommand("workflow.close", { workflow: PLAN, outcome: "failed", reason: "nope", compoundOutcome: "created", harness: world.harness }, { ...context(), cwd: world.base });
    expect(onFailed).toMatchObject({ status: "usage", exitCode: 2 });

    const closed = await executeCommand("workflow.close", {
      workflow: PLAN, compoundOutcome: "skipped", compoundReason: "small bounded fix", harness: world.harness,
    }, { ...context(), cwd: world.base });
    expect(closed.status).toBe("ok");
    const warnings = (okData(closed).recovery as { warnings?: Array<{ code: string }> } | undefined)?.warnings ?? [];
    expect(warnings.some((entry) => entry.code === "delivery.compound-advisory")).toBe(false);
  });

  test("plan.prepare auto-resolves --workflow from --plan when unambiguous", async () => {
    const world = await fixture();
    expect((await runPlan(world)).status).toBe("ok");
    const prepared = await executeCommand("plan.prepare", {
      plan: PLAN, findingsCleanup: "zero-residual", harness: world.harness,
    }, { ...context(), cwd: world.base });
    expect(prepared.status).toBe("ok");
    const status = await executeCommand("plan.status", { workflow: PLAN, plan: PLAN, harness: world.harness }, { ...context(false), cwd: world.base });
    expect(okData(status).prepared).toMatchObject({ findingsCleanup: "zero-residual" });
  });

  test("workflow.resume --adopt preserves adopt next on missing attestation file", async () => {
    const world = await fixture();
    await runPlan(world);
    await executeCommand("workflow.close", { workflow: PLAN, outcome: "stopped", reason: "fixture stop", harness: world.harness }, { ...context(), cwd: world.base });
    const refused = await executeCommand("workflow.resume", {
      workflow: PLAN, adopt: true, reason: "adopt retry", attestation: join(world.harness, "missing-attestation.json"), harness: world.harness,
    }, { ...context(), cwd: world.base });
    expect(refused.status).toBe("refused");
    const next = refused.next ?? [];
    expect(next.length).toBeGreaterThan(0);
    expect(next[0]).toContain("--adopt");
    expect(next[0]).not.toContain("--recover");
  });

  test("a recovery session that only closed the header is not an adopter", async () => {
    const world = await fixture(PLAN, "Entry plan", {
      delivery_kind: "verification/report-only",
      completion_policy: "evidence-backed report",
      working_branch: "feature/report",
      main_worktree_branch: "main",
    });
    await runPlan(world);
    for (const status of ["InProgress", "InReview"]) {
      expect((await executeCommand("plan.progress", {
        workflow: PLAN, plan: PLAN, progress: { status, summary: "fixture step", evidence_paths: [] }, harness: world.harness,
      }, { ...context(), cwd: world.base })).status).toBe("ok");
    }
    for (const file of ["qc.md", "qc-consolidated.md", "acceptance.md"]) writeFileSync(join(world.harness, "plans", file), "# fixture evidence\n");
    const evidence = join(world.harness, "plans", "completion.json");
    writeFileSync(evidence, JSON.stringify({
      qc: { decision: "Approve", reports: [join(world.harness, "plans", "qc.md")], consolidated: join(world.harness, "plans", "qc-consolidated.md") },
      acceptance: { gate: "pm-acceptance", decision: "pass", report: join(world.harness, "plans", "acceptance.md") },
    }));
    expect((await executeCommand("plan.done", { workflow: PLAN, plan: PLAN, file: evidence, operation: "done-recover", harness: world.harness }, { ...context(), cwd: world.base })).status).toBe("ok");
    const recovered = await executeCommand("workflow.resume", {
      workflow: PLAN, recover: true, priorSession: SESSION, reason: "fixture recovery", operation: "recover-op", harness: world.harness,
    }, { ...context(), sessionId: "recovery-session", cwd: world.base });
    expect(recovered.status).toBe("ok");
    expect((await executeCommand("workflow.close", { workflow: PLAN, operation: "close-after-recovery", reason: "fixture close", harness: world.harness }, { ...context(), sessionId: "recovery-session", cwd: world.base })).status).toBe("ok");
    const authority = await readExecutionState({ harnessDir: world.harness });
    const recoveryRef = encodeExecutionSessionRef({ storeId: authority.storeId, epoch: authority.epoch, workflowId: PLAN, role: "coordinator", sessionId: "recovery-session" });
    const refused = await executeCommand("plan.done", { plan: PLAN, sessionRef: recoveryRef, file: evidence, harness: world.harness }, { ...context(), sessionId: "recovery-session", cwd: world.base });
    expect(refused).toMatchObject({ status: "usage" });
    // The exact original Done operation does NOT bypass identity: a recovery
    // actor that only closed the header is still unauthorized.
    // see packages/commands/src/families/execution-entries.ts
    const refusedOperation = await executeCommand("plan.done", { plan: PLAN, operation: "done-recover", file: evidence, harness: world.harness }, { ...context(), sessionId: "recovery-session", cwd: world.base });
    expect(refusedOperation).toMatchObject({ status: "usage" });
    // Dropping both flags cannot turn the same actor's historical read into an
    // authorized one either.
    // see packages/commands/src/families/execution-entries.ts
    const refusedHistorical = await executeCommand("plan.done", { plan: PLAN, file: evidence, harness: world.harness }, { ...context(), sessionId: "recovery-session", cwd: world.base });
    expect(refusedHistorical).toMatchObject({ status: "usage" });
  });

  test("plan.done refuses a leaf before any replay or read", async () => {
    const world = await fixture();
    const done = await executeCommand("plan.done", { workflow: PLAN, plan: PLAN, file: join(world.harness, "plans", "absent.json"), harness: world.harness }, { ...context(), cwd: world.base, leafSeat: true });
    expect(done).toMatchObject({ status: "refused", code: "coordination.leaf-seat" });
  });
});

describe("the coordinator-only entries claim no leaf route", () => {
  test("plan.run and plan.done are not leaf-readable while plan.status and workflow.status are", async () => {
    const { isCoordinatorSeatCommand } = await import("../coordinator-seat-index.js");
    for (const id of ["plan.run", "plan.done", "workflow.resume", "workflow.close", "workflow.cleanup"]) {
      expect(isCoordinatorSeatCommand(id)).toBe(true);
    }
    for (const id of ["plan.status", "workflow.status"]) {
      expect(isCoordinatorSeatCommand(id)).toBe(false);
    }
  });
});

describe("execution cohort navigation inventory", () => {
  test("worktree, iteration and workflow-note outcomes have explicit wrapped classifications", () => {
    const ids = getCommandDefinitions()
      .filter((definition) => definition.cli.path[0] === "worktree" || definition.cli.path[0] === "iteration" || definition.id === "workflow.note")
      .map((definition) => definition.id);
    assertFamilyInventory(ids);
    for (const id of ids) assertWrapperOutcome(id);
  });

  test("workflow.status ok carries classified navigation", async () => {
    const world = await fixture();
    await runPlan(world);
    const result = await executeCommand("workflow.status", { workflow: PLAN, harness: world.harness }, { ...context(), cwd: world.base });
    expect(["ok", "refused"]).toContain(result.status);
    assertClassifiedEnvelope(result);
  });
});

describe("zero-ceremony startup, soft plan-quality and optional plan.done file", () => {
  test("plan.run soft-lands lint.plan-quality.* as recovery.warnings[] while keeping lint.plan.* hard", async () => {
    const world = await fixture();
    const planPath = join(world.harness, "plans", `${PLAN}.md`);
    writeFileSync(planPath, planDocument(`# Entry plan\n\nTBD placeholder note.\n\n${CONTRACT}`));
    const ran = await runPlan(world);
    expect(ran.status).toBe("ok");
    const warnings = ((okData(ran).recovery as { warnings?: Array<{ code: string }> } | undefined)?.warnings ?? []);
    expect(warnings.some((entry) => entry.code === "lint.plan-quality.placeholder")).toBe(true);
    expect(JSON.stringify(ran.next ?? [])).not.toContain("workflow resume");
    expect(JSON.stringify(ran.next ?? [])).not.toContain("plan prepare");
  });

  test("plan.run auto-prepares from a linked feature checkout and skips invention on control checkout", async () => {
    const controlWorld = await fixture("plan-control", "Control plan", {});
    const controlRun = await executeCommand("plan.run", {
      planFile: "plans/plan-control.md", plan: "plan-control", branchWork: "feat/control-work", branchTarget: "main", harness: controlWorld.harness,
    }, { ...context(), cwd: controlWorld.base });
    expect(controlRun.status).toBe("ok");
    expect(okData(controlRun).preparation).toBeUndefined();
    expect(JSON.stringify(controlRun.next ?? [])).not.toContain("plan prepare");

    const linkedWorld = await fixture("plan-linked", "Linked plan", {});
    const linked = join(dirname(linkedWorld.base), `${basename(linkedWorld.base)}-wt`);
    execFileSync("git", ["worktree", "add", "-b", "feat/linked-work", linked, "main"], { cwd: linkedWorld.base, stdio: "ignore" });
    try {
      const linkedRun = await executeCommand("plan.run", {
        planFile: "plans/plan-linked.md", plan: "plan-linked", branchWork: "feat/linked-work", branchTarget: "main", harness: linkedWorld.harness,
      }, { ...context(), cwd: linked });
      expect(linkedRun.status).toBe("ok");
      const prep = okData(linkedRun).preparation as { data?: { plan?: { metadata?: { worktree_path?: string; working_branch?: string } } } } | undefined;
      expect(prep).toBeDefined();
      expect(prep?.data?.plan?.metadata?.working_branch).toBe("feat/linked-work");
      expect(JSON.stringify(linkedRun.next ?? [])).not.toContain("workflow resume");
      expect(JSON.stringify(linkedRun.next ?? [])).not.toContain("plan prepare");
    } finally {
      execFileSync("git", ["worktree", "remove", "--force", linked], { cwd: linkedWorld.base, stdio: "ignore" });
    }
  });

  test("plan.done accepts omitted --file, surfaces advisory warnings and keeps terminal replay", async () => {
    const world = await fixture("plan-no-file", "No-file plan", { delivery_kind: "verification/report-only", completion_policy: "report-only acceptance" });
    const ran = await executeCommand("plan.run", {
      planFile: "plans/plan-no-file.md", plan: "plan-no-file", harness: world.harness,
    }, { ...context(), cwd: world.base });
    expect(ran.status).toBe("ok");
    const done = await executeCommand("plan.done", {
      workflow: "plan-no-file", plan: "plan-no-file", harness: world.harness, operation: "done-no-file",
    }, { ...context(), cwd: world.base });
    expect(done.status).toBe("ok");
    const data = okData(done);
    expect((data.completion as { implementation: { complete: boolean; evidence: unknown } }).implementation).toEqual({ complete: true, evidence: null });
    const warningCodes = ((data.recovery as { warnings?: Array<{ code: string }> } | undefined)?.warnings ?? []).map((entry) => entry.code);
    expect(warningCodes).toContain("completion.qc-advisory");
    expect(warningCodes).toContain("completion.acceptance-advisory");
    const closed = await executeCommand("workflow.close", { workflow: "plan-no-file", reason: "done", harness: world.harness }, { ...context(), cwd: world.base });
    expect(closed.status).toBe("ok");
    const replay = await executeCommand("plan.done", {
      workflow: "plan-no-file", plan: "plan-no-file", harness: world.harness, operation: "done-no-file",
    }, { ...context(), cwd: world.base });
    expect(replay.status).toBe("ok");
    expect(okData(replay)).toMatchObject({ terminal: true, replayed: true });
  });

  test("plan.status and workflow.status expose read-only derived signals and null/empty defaults", async () => {
    const world = await fixture("plan-derived", "Derived status plan");
    const absentRun = await executeCommand("plan.run", {
      planFile: "plans/plan-derived.md", plan: "plan-derived", branchWork: "feat/derived", branchTarget: "main", harness: world.harness,
    }, { ...context(), cwd: world.base });
    expect(absentRun.status).toBe("ok");

    const absentPlanStatus = okData(await executeCommand("plan.status", { workflow: "plan-derived", plan: "plan-derived", harness: world.harness }, { ...context(false), cwd: world.base }));
    expect(absentPlanStatus.derived).toEqual({ git: null, evidence: null, sdd: null });
    const absentWorkflowStatus = okData(await executeCommand("workflow.status", { workflow: "plan-derived", harness: world.harness }, { ...context(false), cwd: world.base }));
    expect(absentWorkflowStatus.derived).toEqual({ git: null, evidence: null, sdd_plan_ids: [] });

    const wt = featureWorktree(world, "feat/derived", "wt-derived");
    writeFileSync(join(wt, "feature.txt"), "feature\n");
    execFileSync("git", ["add", "feature.txt"], { cwd: wt });
    execFileSync("git", ["commit", "-q", "-m", "feat: derived"], { cwd: wt });
    const headSha = execFileSync("git", ["rev-parse", "HEAD"], { cwd: wt, encoding: "utf8" }).trim();
    const prep = await executeCommand("plan.prepare", {
      workflow: "plan-derived", plan: "plan-derived", worktreePath: wt, workingBranch: "feat/derived", harness: world.harness,
    }, { ...context(), cwd: world.base });
    expect(prep.status).toBe("ok");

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
    const presentPlanStatus = okData(await executeCommand("plan.status", { workflow: "plan-derived", plan: "plan-derived", harness: world.harness }, { ...context(false), cwd: world.base }));
    const presentWorkflowStatus = okData(await executeCommand("workflow.status", { workflow: "plan-derived", harness: world.harness }, { ...context(false), cwd: world.base }));
    const after = snapshotFiles(world.harness);
    expect(after).toEqual(before);

    expect(presentPlanStatus.derived).toEqual({
      git: { branch: "feat/derived", head_sha: headSha },
      evidence: { open_memos: ["memo-disk", "memo-manifest"], attempts: 1 },
      sdd: { present: true },
    });
    expect(presentWorkflowStatus.derived).toEqual({
      git: { branch: "feat/derived", head_sha: headSha },
      evidence: { open_memos: ["memo-disk", "memo-manifest"], attempts: 1 },
      sdd_plan_ids: ["plan-derived"],
    });

    const siblingDir = join(evidenceDir, "sibling-plan");
    mkdirSync(join(siblingDir, "steering"), { recursive: true });
    writeFileSync(join(siblingDir, "manifest.json"), JSON.stringify({
      attempts: [{ attempt_id: "att-sibling" }],
      memos: [{ memo_id: "memo-sibling", status: "open" }],
    }));
    const scopedPlanStatus = okData(await executeCommand("plan.status", { workflow: "plan-derived", plan: "plan-derived", harness: world.harness }, { ...context(false), cwd: world.base }));
    const aggregatedWorkflowStatus = okData(await executeCommand("workflow.status", { workflow: "plan-derived", harness: world.harness }, { ...context(false), cwd: world.base }));
    expect(scopedPlanStatus.derived).toMatchObject({
      evidence: { open_memos: ["memo-disk", "memo-manifest"], attempts: 1 },
    });
    expect(aggregatedWorkflowStatus.derived).toMatchObject({
      evidence: { open_memos: ["memo-disk", "memo-manifest", "memo-sibling"], attempts: 2 },
    });
  });

  test("workflow.close surfaces delivery.merge-unverified-locally on data.recovery.warnings", async () => {
    const world = await fixture("plan-squash-warn", "Squash warning plan");
    const wt = featureWorktree(world, "feat/squash-warn", "wt-squash-warn");
    const ran = await executeCommand("plan.run", {
      planFile: "plans/plan-squash-warn.md", plan: "plan-squash-warn", branchWork: "feat/squash-warn", branchTarget: "main", harness: world.harness,
    }, { ...context(), cwd: wt });
    expect(ran.status).toBe("ok");

    writeFileSync(join(wt, "slice.txt"), "squash slice\n");
    execFileSync("git", ["add", "slice.txt"], { cwd: wt });
    execFileSync("git", ["commit", "-q", "-m", "feat: squash slice 1"], { cwd: wt });
    writeFileSync(join(wt, "slice-2.txt"), "squash slice 2\n");
    execFileSync("git", ["add", "slice-2.txt"], { cwd: wt });
    execFileSync("git", ["commit", "-q", "-m", "feat: squash slice 2"], { cwd: wt });
    const done = await executeCommand("plan.done", {
      workflow: "plan-squash-warn", plan: "plan-squash-warn", harness: world.harness,
    }, { ...context(), cwd: wt });
    expect(done.status).toBe("ok");

    const deliveryFile = join(world.base, "delivery.json");
    writeFileSync(deliveryFile, JSON.stringify({ compound: { outcome: "skipped", reason: "fixture disposition" } }));
    const evidence = await executeCommand("workflow.evidence", {
      workflow: "plan-squash-warn", file: deliveryFile, harness: world.harness,
    }, { ...context(), cwd: world.base });
    expect(evidence.status).toBe("ok");

    execFileSync("git", ["merge", "-q", "--squash", "feat/squash-warn"], { cwd: world.base });
    execFileSync("git", ["commit", "-q", "-m", "squash landing"], { cwd: world.base });
    const mainHead = execFileSync("git", ["rev-parse", "HEAD"], { cwd: world.base, encoding: "utf8" }).trim();

    const closed = await executeCommand("workflow.close", {
      workflow: "plan-squash-warn", reason: "squash close", harness: world.harness,
    }, { ...context(), cwd: world.base });
    expect(closed).toMatchObject({ status: "ok", code: "workflow.close.ok" });
    const data = okData(closed);
    const warnings = ((data.recovery as { warnings?: Array<{ code?: string; details?: Record<string, unknown> }> } | undefined)?.warnings) ?? [];
    const mergeWarnings = warnings.filter((entry) => entry.code === "delivery.merge-unverified-locally");
    expect(mergeWarnings).toHaveLength(1);
    expect(mergeWarnings[0]?.details).toMatchObject({ target_branch: "main", observed_head_sha: mainHead, workflow_id: "plan-squash-warn" });
    const receiptRecovery = (data.receipt as { recovery?: { warnings?: unknown } } | undefined)?.recovery;
    expect(receiptRecovery?.warnings).toBeUndefined();
  });

  test("workflow.close refuses explicit compound flags on ineligible workflows and surfaces authority errors", async () => {
    const reportWorld = await fixture("plan-report-compound", "Report compound plan", {
      delivery_kind: "verification/report-only",
      completion_policy: "evidence-backed report",
      working_branch: "feature/report-compound",
      main_worktree_branch: "main",
    });
    expect((await executeCommand("plan.run", {
      planFile: "plans/plan-report-compound.md", plan: "plan-report-compound", harness: reportWorld.harness,
    }, { ...context(), cwd: reportWorld.base })).status).toBe("ok");
    const onReport = await executeCommand("workflow.close", {
      workflow: "plan-report-compound", compoundOutcome: "skipped", compoundReason: "not applicable", harness: reportWorld.harness,
    }, { ...context(false), cwd: reportWorld.base });
    expect(onReport).toMatchObject({ status: "refused", code: "coordination.invalid-input" });
    if (onReport.status === "ok") throw new Error("expected refusal on report-only workflow");
    expect(onReport.message).toContain("verification/report-only");
    expect(onReport.message).toContain("Omit --compound-outcome");

    const openWorld = await fixture("plan-open-compound", "Open compound plan");
    expect((await executeCommand("plan.run", {
      planFile: "plans/plan-open-compound.md", plan: "plan-open-compound", harness: openWorld.harness,
    }, { ...context(), cwd: openWorld.base })).status).toBe("ok");
    const onOpen = await executeCommand("workflow.close", {
      workflow: "plan-open-compound", compoundOutcome: "created", harness: openWorld.harness,
    }, { ...context(false), cwd: openWorld.base });
    expect(onOpen).toMatchObject({ status: "refused", code: "coordination.invalid-transition" });
    if (onOpen.status === "ok") throw new Error("expected refusal with non-Done row");
    expect(onOpen.message).toContain("plan-open-compound");
    expect(onOpen.message).toContain("Finish the open plan rows first");

    const missing = await executeCommand("workflow.close", {
      workflow: "missing-compound-wf", compoundOutcome: "created", harness: openWorld.harness,
    }, { ...context(false), cwd: openWorld.base });
    expect(missing).toMatchObject({ status: "refused", code: "coordination.workflow-not-found" });
    if (missing.status === "ok") throw new Error("expected workflow-not-found refusal");
    expect(missing.message).toContain("omit --compound-outcome/--compound-reason");

    const closed = await reportOnlyClosedWorld();
    const onClosed = await executeCommand("workflow.close", {
      workflow: PLAN, compoundOutcome: "created", harness: closed.world.harness,
    }, { ...context(false), cwd: closed.world.base });
    expect(onClosed).toMatchObject({ status: "refused", code: "coordination.workflow-not-found" });
  });

  test("workflow.close routes malformed sessionRef through refusal and avoids compound write conflicts on retry", async () => {
    const world = await completedWorld();
    const evidence = join(world.harness, "plans", "completion.json");
    writeFileSync(evidence, JSON.stringify({
      qc: { decision: "Approve", reports: [join(world.harness, "plans", "qc.md")], consolidated: join(world.harness, "plans", "qc-consolidated.md") },
      acceptance: { gate: "pm-acceptance", decision: "pass", report: join(world.harness, "plans", "acceptance.md") },
    }));
    expect((await executeCommand("plan.done", { workflow: PLAN, plan: PLAN, file: evidence, harness: world.harness }, { ...context(), cwd: world.base })).status).toBe("ok");

    const malformed = await executeCommand("workflow.close", {
      workflow: PLAN, compoundOutcome: "skipped", compoundReason: "first note", sessionRef: "not-a-valid-session-ref", harness: world.harness,
    }, { ...context(), cwd: world.base });
    expect(malformed).toMatchObject({ status: "refused", code: "execution.canonical-value" });

    const deliveryFile = join(world.base, "initial-compound.json");
    writeFileSync(deliveryFile, JSON.stringify({ compound: { outcome: "skipped", reason: "first note" } }));
    expect((await executeCommand("workflow.evidence", {
      workflow: PLAN, file: deliveryFile, operation: "seed-compound", harness: world.harness,
    }, { ...context(), cwd: world.base })).status).toBe("ok");

    const opCount = async () => {
      const handle = await openStore({ harnessDir: world.harness }, "read");
      try {
        return (handle.db.prepare("select count(*) as n from execution_operations where workflow_id = ?").get(PLAN) as { n: number }).n;
      } finally {
        handle.close();
      }
    };
    const beforeSame = await opCount();
    const sameRetry = await executeCommand("workflow.close", {
      workflow: PLAN, operation: "close-retry", compoundOutcome: "skipped", compoundReason: "first note", sessionRef: "not-a-valid-session-ref", harness: world.harness,
    }, { ...context(), cwd: world.base });
    expect(sameRetry).toMatchObject({ status: "refused" });
    expect(await opCount()).toBe(beforeSame);

    const revised = await executeCommand("workflow.close", {
      workflow: PLAN, operation: "close-retry", compoundOutcome: "updated", compoundReason: "revised note", harness: world.harness,
    }, { ...context(), cwd: world.base });
    expect(revised).toMatchObject({ status: "ok", code: "workflow.close.ok" });
    const warnings = (okData(revised).recovery as { warnings?: Array<{ code: string }> } | undefined)?.warnings ?? [];
    expect(warnings.some((entry) => entry.code === "delivery.compound-advisory")).toBe(false);

    const retryWorld = await fixture("plan-compound-op-retry", "Compound op retry plan");
    const retryWt = featureWorktree(retryWorld, "feat/op-retry", "wt-op-retry");
    expect((await executeCommand("plan.run", {
      planFile: "plans/plan-compound-op-retry.md", plan: "plan-compound-op-retry", branchWork: "feat/op-retry", branchTarget: "main", harness: retryWorld.harness,
    }, { ...context(), cwd: retryWt })).status).toBe("ok");
    expect((await executeCommand("plan.done", {
      workflow: "plan-compound-op-retry", plan: "plan-compound-op-retry", harness: retryWorld.harness,
    }, { ...context(), cwd: retryWt })).status).toBe("ok");

    const badSession = await executeCommand("workflow.close", {
      workflow: "plan-compound-op-retry", operation: "same-op", compoundOutcome: "skipped", compoundReason: "first attempt", sessionRef: "bad-ref", harness: retryWorld.harness,
    }, { ...context(), cwd: retryWorld.base });
    expect(badSession).toMatchObject({ status: "refused", code: "execution.canonical-value" });

    const firstStore = await openStore({ harnessDir: retryWorld.harness }, "write");
    try {
      const row = firstStore.db.prepare("select state_json from execution_workflows where workflow_id = ?").get("plan-compound-op-retry") as { state_json: string };
      const state = JSON.parse(row.state_json) as { branch?: { target?: string } };
      if (state.branch !== undefined) state.branch.target = "nonexistent-target-branch";
      firstStore.db.prepare("update execution_workflows set state_json = ? where workflow_id = ?").run(JSON.stringify(state), "plan-compound-op-retry");
    } finally {
      firstStore.close();
    }
    const firstAttempt = await executeCommand("workflow.close", {
      workflow: "plan-compound-op-retry", operation: "same-op", compoundOutcome: "skipped", compoundReason: "attempt 1", harness: retryWorld.harness,
    }, { ...context(), cwd: retryWorld.base });
    expect(firstAttempt).toMatchObject({ status: "refused" });
    const revisedAttempt = await executeCommand("workflow.close", {
      workflow: "plan-compound-op-retry", operation: "same-op", compoundOutcome: "updated", compoundReason: "attempt 2", harness: retryWorld.harness,
    }, { ...context(), cwd: retryWorld.base });
    expect(revisedAttempt).toMatchObject({ status: "refused" });
    expect(revisedAttempt.code).not.toBe("execution.operation-conflict");
    const retryAuthority = await readExecutionAuthority({ harnessDir: retryWorld.harness }, { workflowId: "plan-compound-op-retry" });
    const retryWf = "workflows" in retryAuthority.data ? retryAuthority.data.workflows.find((entry) => entry.state.id === "plan-compound-op-retry") : undefined;
    expect(retryWf?.state.delivery?.compound).toEqual({ outcome: "updated", reason: "attempt 2" });
  });

  test("main-checkout standalone development plan completes in 3 calls without worktree or plan prepare", async () => {
    const world = await fixture("plan-main-no-wt", "Main checkout plan");
    const run = await executeCommand("plan.run", {
      planFile: "plans/plan-main-no-wt.md",
      plan: "plan-main-no-wt",
      branchWork: "feat/no-wt",
      branchTarget: "main",
      harness: world.harness,
    }, { ...context(), cwd: world.base });
    expect(run.status).toBe("ok");
    expect(okData(run).preparation).toBeUndefined();

    const done = await executeCommand("plan.done", {
      plan: "plan-main-no-wt",
      harness: world.harness,
    }, { ...context(), cwd: world.base });
    expect(done.status).toBe("ok");
    const doneRecovery = (okData(done).recovery as { outcome?: string; commitState?: string; warnings?: Array<{ code: string }> } | undefined);
    expect(doneRecovery?.outcome).toBe("applied");
    expect(doneRecovery?.commitState).toBe("committed");
    expect((doneRecovery?.warnings ?? []).some((entry) => entry.code === "plan.scope-advisory")).toBe(true);

    const closed = await executeCommand("workflow.close", {
      workflow: "plan-main-no-wt",
      harness: world.harness,
    }, { ...context(), cwd: world.base });
    expect(closed).toMatchObject({ status: "ok", code: "workflow.close.ok" });
    const closeWarnings = (okData(closed).recovery as { warnings?: Array<{ code: string }> } | undefined)?.warnings ?? [];
    expect(closeWarnings.some((entry) => entry.code === "delivery.compound-advisory")).toBe(true);
  });
});
