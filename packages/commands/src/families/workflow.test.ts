import { afterAll, describe, expect, test } from "bun:test";
import {
  ensureCollaborationAuthority, initializeCollaborationStore, initializeStore, openStore, readCollaborationAuthority,
  readExecutionAuthority, resolveCollaborationLocation, writeCollaborationBinding,
} from "@mstar-harness/engine";
import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { DatabaseSync } from "node:sqlite";
import { dirname, join } from "node:path";
import { executeCommand } from "../definitions.js";
import { refusalMessageBody } from "../envelope.js";
import type { CommandEnvelope, InvocationContext } from "../types.js";
import { planFrontMatter } from "../plan-frontmatter.test-support.js";

const WORKFLOW = "wf-anchor";
const PLAN = "plan-anchor";
const SESSION = "anchor-session";

/**
 * Handler-level workflow family cases. The schema layer's own diagnostics are
 * covered by `input-diagnostics.test.ts`; these cases pass admission and prove
 * what the handler does with the admitted value.
 */
function context(): InvocationContext {
  return {
    cwd: process.cwd(),
    controlRoot: null,
    versions: { engine: null, cli: null, plugin: null, host: null, platform: null },
    signal: new AbortController().signal,
    effects: {
      readInput: async () => "",
      spawn: async () => ({ exitCode: 0, signal: null, stdout: "", stderr: "" }),
      startDashboard: async () => {
        throw new Error("unused in workflow family tests");
      },
      openBrowser: async () => {
        throw new Error("unused in workflow family tests");
      },
    },
  };
}

/** A caller holding the coordinator session the repair verb requires. */
function sessionContext(): InvocationContext {
  return { ...context(), sessionId: SESSION };
}

const roots: string[] = [];
afterAll(() => { for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true }); });

/**
 * A temp harness holding one ACTIVE store and the plan document the
 * registration resolves its id and title from.
 */
async function harness(): Promise<string> {
  const root = mkdtempSync(join(tmpdir(), "workflow-family-"));
  roots.push(root);
  execFileSync("git", ["init", "-q"], { cwd: root, stdio: ["ignore", "ignore", "ignore"] });
  // A born HEAD keeps the control-branch probe and `git worktree add` usable.
  execFileSync("git", ["-c", "user.email=t@t", "-c", "user.name=t", "commit", "-q", "--allow-empty", "-m", "init"], { cwd: root });
  writeFileSync(
    join(root, ".mstarc"),
    `[collaboration]\nmode=local\nrepo_id=fixture-${root.toLowerCase().replace(/[^a-z0-9._-]+/g, "-").slice(-110)}\n`,
  );
  const harnessDir = join(root, ".mstar");
  mkdirSync(join(harnessDir, "plans"), { recursive: true });
  writeFileSync(join(harnessDir, "plans", "plan-anchor.md"), planFrontMatter("plan-anchor", "# Anchor plan\n"));
  (await initializeStore({ harnessDir })).close();
  await ensureCollaborationAuthority({ harnessDir });
  return harnessDir;
}

async function register(harnessDir: string, branches: { base: string; work: string; target: string }): Promise<CommandEnvelope<unknown>> {
  return executeCommand("workflow.register", {
    workflow: "wf-anchor",
    planId: "plan-anchor",
    planTitle: "Anchor plan",
    planFile: "plans/plan-anchor.md",
    deliveryKind: "development",
    project: "engine",
    branchBase: branches.base,
    branchWork: branches.work,
    branchTarget: branches.target,
    harness: harnessDir,
  }, context());
}

/** The ok envelope's advisory payload; the envelope's data is opaque to this seat. */
function warningsOf(envelope: CommandEnvelope<unknown>): string[] {
  if (envelope.status !== "ok") throw new Error(`expected an ok envelope, got ${envelope.status}: ${envelope.message}`);
  const { data } = envelope;
  if (data === null || typeof data !== "object" || !("warnings" in data)) return [];
  const { warnings } = data as { warnings: unknown };
  if (!Array.isArray(warnings)) throw new Error("envelope data.warnings is not an array");
  return warnings.map((warning) => String(warning));
}

/** Bind the registering identity as coordinator so the repair verb is admitted. */
async function bind(harnessDir: string, workflow: string = WORKFLOW): Promise<void> {
  const authority = await readExecutionAuthority({ harnessDir }, { workflowId: workflow });
  if (!("workflows" in authority.data)) throw new Error("registration did not produce a workflow view");
  const boundWorkflow = authority.data.workflows.find((entry) => entry.state.id === workflow);
  if (boundWorkflow === undefined) throw new Error("registered workflow was absent from the execution view");
  const bound = await executeCommand("plan.bind", {
    execution: true, workflow, coordinator: true,
    expect: boundWorkflow.workflowToken, operation: "anchor-bind", harness: harnessDir,
  }, sessionContext());
  expect(bound).toMatchObject({ status: "ok" });
}

/** The registered anchors as the authority holds them after a repair. */
async function storedBranch(harnessDir: string): Promise<unknown> {
  const authority = await readExecutionAuthority({ harnessDir }, { workflowId: WORKFLOW });
  if (!("workflows" in authority.data)) throw new Error("repair did not produce a workflow view");
  const workflow = authority.data.workflows.find((entry) => entry.state.id === WORKFLOW);
  if (workflow === undefined) throw new Error("registered workflow was absent from the execution view");
  return workflow.state.branch;
}

function deliverAnchors(harnessDir: string, anchors: { base?: string; work?: string; target?: string }): Promise<CommandEnvelope<unknown>> {
  return executeCommand("workflow.delivery-anchors", {
    workflow: WORKFLOW,
    ...(anchors.base === undefined ? {} : { branchBase: anchors.base }),
    ...(anchors.work === undefined ? {} : { branchWork: anchors.work }),
    ...(anchors.target === undefined ? {} : { branchTarget: anchors.target }),
    reason: "anchor repair under test",
    harness: harnessDir,
  }, sessionContext());
}

/** plan.complete's findings gate reads the collaboration lane; activate it. */
async function activateCollaboration(harnessDir: string): Promise<void> {
  const storeContext = { harnessDir };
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

/** The recorded progress deltas completion admits: the row reaches InReview. */
async function stepToReview(harnessDir: string, workflow: string): Promise<void> {
  for (const status of ["InProgress", "InReview"] as const) {
    const stepped = await executeCommand("plan.progress", {
      workflow, plan: PLAN, progress: { status, summary: "fixture step", evidence_paths: [] }, harness: harnessDir,
    }, sessionContext());
    expect(stepped).toMatchObject({ status: "ok" });
  }
}

/** Review evidence the plan-area rule accepts: real files inside {PLAN_DIR}. */
function writeEvidenceFiles(harnessDir: string): { qc: string; consolidated: string; acceptance: string } {
  const qc = join(harnessDir, "plans", "qc.md");
  const consolidated = join(harnessDir, "plans", "qc-consolidated.md");
  const acceptance = join(harnessDir, "plans", "acceptance.md");
  for (const file of [qc, consolidated, acceptance]) writeFileSync(file, "# fixture evidence\n");
  return { qc, consolidated, acceptance };
}

describe("workflow family advisories", () => {
  test("workflow.register refuses an array-shaped project instead of dropping it", async () => {
    // `project` is repeatable for `iteration.register` and shares one schema,
    // so an MCP caller can reach this handler with an array. A plan workflow
    // records one project id: the value is refused by name, never discarded.
    const envelope = await executeCommand(
      "workflow.register",
      {
        workflow: "wf-plan-project",
        planId: "plan-project",
        planTitle: "Plan project",
        planFile: "plans/plan-project.md",
        deliveryKind: "development",
        project: ["proj-a"],
      },
      context(),
    );
    expect(envelope).toMatchObject({ status: "usage", code: "command.invalid-input", exitCode: 2 });
    if (envelope.status !== "usage") throw new Error(`expected a usage envelope, got ${envelope.status}`);
    expect(envelope.message).toContain("project takes one value");
    expect(envelope.message).toContain('["proj-a"]');
    // The recovery names the supported single-project form and the iteration
    // surface that does carry many.
    expect(String(envelope.details?.recovery)).toContain("--project <projectId>");
    expect(String(envelope.details?.recovery)).toContain("mstar catalog link");
  });

  test("a delivery branch created from the delivery branch warns and still registers", async () => {
    // The creation base recorded as the work branch makes the delivery branch
    // the source of its own change, so the anchors cannot describe a delivery
    // PR. The target names a different branch here: only `base === work` trips.
    const harnessDir = await harness();
    const envelope = await register(harnessDir, { base: "feature/plan-anchor", work: "feature/plan-anchor", target: "main" });
    expect(envelope).toMatchObject({ status: "ok", code: "workflow.register.ok", exitCode: 0 });
    const warnings = warningsOf(envelope);
    expect(warnings).toHaveLength(1);
    // The advisory names both anchors in the collision and both corrections
    // that can break it, so neither the anchor nor the repair is one-sided.
    expect(warnings[0]).toContain("--branch-base/--branch-work");
    expect(warnings[0]).toContain('"feature/plan-anchor"');
    expect(warnings[0]).toContain("--branch-base");
    expect(warnings[0]).toContain("--branch-work");
    expect(warnings[0]).toContain("mstar workflow delivery-anchors");
    // Registration still stores the suspicious pair it warned about.
    expect(await storedBranch(harnessDir)).toEqual({ base: "feature/plan-anchor", work: "feature/plan-anchor", target: "main" });
  });

  test("the correction the advisory names on `base === work` clears the collision", async () => {
    // `base` holds the real creation anchor here, so moving the work branch is
    // the legitimate repair - the one the advisory must name, because
    // `--branch-base` on this shape re-records an anchor that is already right
    // and returns ok with the collision intact.
    const harnessDir = await harness();
    expect(warningsOf(await register(harnessDir, { base: "main", work: "main", target: "release" }))).toHaveLength(1);
    await bind(harnessDir);
    expect(await deliverAnchors(harnessDir, { work: "feature/plan-anchor" })).toMatchObject({
      status: "ok", code: "workflow.delivery-anchors.ok",
    });
    expect(await storedBranch(harnessDir)).toEqual({ base: "main", work: "feature/plan-anchor", target: "release" });
  });

  test("the correction the advisory names on `work === target` clears the collision", async () => {
    // The mirrored shape: `work` holds the real delivery branch, so the target
    // is what gets re-recorded. Without the second correction the advisory
    // would send the operator to rewrite an anchor that is already right.
    const harnessDir = await harness();
    expect(warningsOf(await register(harnessDir, { base: "main", work: "feature/plan-anchor", target: "feature/plan-anchor" }))).toHaveLength(1);
    await bind(harnessDir);
    expect(await deliverAnchors(harnessDir, { target: "main" })).toMatchObject({
      status: "ok", code: "workflow.delivery-anchors.ok",
    });
    expect(await storedBranch(harnessDir)).toEqual({ base: "main", work: "feature/plan-anchor", target: "main" });
  });

  test("all three anchors recorded as one branch warns twice and still registers", async () => {
    // Such a triple names no delivery at all: the delivery branch is its own
    // target and its own creation base. Each collision keeps its own sentence,
    // and the work === target one comes first.
    const harnessDir = await harness();
    const envelope = await register(harnessDir, { base: "main", work: "main", target: "main" });
    expect(envelope).toMatchObject({ status: "ok", code: "workflow.register.ok", exitCode: 0 });
    const warnings = warningsOf(envelope);
    expect(warnings).toHaveLength(2);
    expect(warnings[0]).toContain("--branch-work/--branch-target");
    expect(warnings[1]).toContain("--branch-base/--branch-work");
    // Registration still stores the triple it warned about.
    expect(await storedBranch(harnessDir)).toEqual({ base: "main", work: "main", target: "main" });
  });

  test("a coherent anchor triple carries no advisory", async () => {
    // base and target name the protected merge anchor; only work is a feature.
    const envelope = await register(await harness(), { base: "main", work: "feature/plan-anchor", target: "main" });
    expect(envelope).toMatchObject({ status: "ok", code: "workflow.register.ok" });
    expect(warningsOf(envelope)).toEqual([]);
  });

  test("a front-matter plan registers; a body-label plan refuses and names the front matter recovery", async () => {
    // The helper renders the front matter form; registration consumes the
    // declared plan_id through resolveRegisteredPlanFile.
    // see docs/knowledge/conventions/plan-frontmatter-declarations.md
    const harnessDir = await harness();
    const passed = await register(harnessDir, { base: "main", work: "feature/plan-anchor", target: "main" });
    expect(passed).toMatchObject({ status: "ok", code: "workflow.register.ok" });

    // The same call against a body-label plan: `**plan_id:**` outside the fence
    // declares nothing, so the identity proof refuses and names the recovery.
    // see docs/knowledge/architecture-patterns/assignment-file-carrier.md
    const bodyHarness = await harness();
    writeFileSync(join(bodyHarness, "plans", "plan-anchor.md"), "# Anchor plan\n\n**plan_id:** plan-anchor\n");
    const refused = await register(bodyHarness, { base: "main", work: "feature/plan-anchor", target: "main" });
    expect(refused).toMatchObject({ status: "refused", code: "plan-path.identity-mismatch" });
    if (refused.status === "ok") throw new Error("the body-label plan registered; the front matter comparison did not run");
    expect(refused.message).toContain("front matter");
    expect(refused.message).toContain("plan_id: line inside the front matter fence");
  });
});

describe("workflow envelopes carry next", () => {
  test("workflow.register ok names the bind as its first next", async () => {
    const harnessDir = await harness();
    const registered = await register(harnessDir, { base: "main", work: "feature/plan-anchor", target: "main" });
    expect(registered.status).toBe("ok");
    if (registered.status !== "ok") throw new Error(`register failed: ${JSON.stringify(registered)}`);
    expect(registered.next?.[0]?.slice(0, 5)).toEqual(["mstar", "plan", "bind", "--execution", "--coordinator"]);
    expect(registered.next?.[0]).toContain(WORKFLOW);
  });

  test("a paused lifecycle's ok envelope names its resume, not a row read", async () => {
    const harnessDir = await harness();
    expect(await register(harnessDir, { base: "main", work: "feature/plan-anchor", target: "main" })).toMatchObject({ status: "ok" });
    await bind(harnessDir);
    const paused = await executeCommand("workflow.lifecycle", {
      workflow: WORKFLOW, status: "paused", reason: "fixture pause", harness: harnessDir,
    }, sessionContext());
    expect(paused).toMatchObject({ status: "ok", code: "workflow.lifecycle.ok" });
    expect(paused.next?.[0]).toEqual(["mstar", "workflow", "lifecycle", "--workflow", WORKFLOW, "--status", "running", "--reason", "<text>", "--harness", harnessDir]);
  });

  test("a refused reopen of a paused lifecycle names its resume and one Next suffix", async () => {
    const harnessDir = await harness();
    expect(await register(harnessDir, { base: "main", work: "feature/plan-anchor", target: "main" })).toMatchObject({ status: "ok" });
    await bind(harnessDir);
    expect(await executeCommand("workflow.lifecycle", {
      workflow: WORKFLOW, status: "paused", reason: "fixture pause", harness: harnessDir,
    }, sessionContext())).toMatchObject({ status: "ok" });
    const refused = await executeCommand("workflow.reopen", {
      workflow: WORKFLOW, reason: "fixture reopen of a paused lifecycle", harness: harnessDir,
    }, sessionContext());
    expect(refused).toMatchObject({ status: "refused", code: "workflow.reopen-not-terminal", details: { status: "paused" } });
    if (refused.status === "ok") throw new Error("the paused lifecycle reopened; the guard did not run");
    expect(refused.next?.[0]).toEqual(["mstar", "workflow", "lifecycle", "--workflow", WORKFLOW, "--status", "running", "--reason", "<text>", "--harness", harnessDir]);
    expect(refused.message).toContain("\nNext: mstar workflow lifecycle");
    expect(refused.message.trimEnd().split("\n").at(-1)).toContain("mstar workflow lifecycle");

    const again = await executeCommand("workflow.reopen", {
      workflow: WORKFLOW, reason: "fixture reopen of a paused lifecycle", harness: harnessDir,
    }, sessionContext());
    expect(again.next).toEqual(refused.next);

    const details = refused.details ?? {};
    expect(refusalMessageBody(refused.message, String(details.helpRoute), String(details.recovery), refused.next))
      .not.toContain("Next:");
  });

  test("a title the plan document contradicts names the same registration with the canonical H1", async () => {
    const harnessDir = await harness();
    const refused = await executeCommand("workflow.register", {
      workflow: "wf-title-next", planId: "plan-anchor", planTitle: "A title the document does not state",
      planFile: "plans/plan-anchor.md", deliveryKind: "development",
      branchBase: "main", branchWork: "feature/plan-anchor", branchTarget: "main",
      harness: harnessDir,
    }, context());
    expect(refused).toMatchObject({ status: "refused", code: "workflow.register.title-constraint" });
    expect(refused.next?.[0]).toEqual(expect.arrayContaining([
      "mstar", "workflow", "register", "--workflow", "wf-title-next", "--plan-id", "<plan-id>",
      "--plan-title", "<plan-title>", "--plan-file", "<plan-file>", "--delivery-kind", "<delivery-kind>", "--harness", harnessDir,
    ]));
    expect(refused.status === "refused" ? refused.message : "").toContain("\nNext: mstar workflow register");
  });

  test("a development close missing its compound disposition names the evidence recording", async () => {
    // The close's delivery gate refuses before the merge proof: the compound
    // disposition is the missing report, and recording it as evidence is the
    // continuation. The row is completed through the public verbs so the gate,
    // not the not-Done guard, is the refusal under test.
    // see packages/engine/src/workflow.ts (consultDeliveryEvidence)
    const harnessDir = await harness();
    await activateCollaboration(harnessDir);
    const root = dirname(harnessDir);
    // The control checkout stays on its default branch; the delivery branch
    // gets its own worktree, which is the checkout plan.complete's Git proof
    // reads. see packages/engine/src/execution-coordination.ts (assertWorkingBranchIsFeature)
    const worktree = join(root, "delivery-checkout");
    execFileSync("git", ["worktree", "add", "-q", "-b", "feature/plan-anchor", worktree], { cwd: root });
    expect(await register(harnessDir, { base: "main", work: "feature/plan-anchor", target: "main" })).toMatchObject({ status: "ok" });
    await bind(harnessDir);
    expect(await executeCommand("plan.prepare", {
      workflow: WORKFLOW, plan: PLAN, worktreePath: worktree, workingBranch: "feature/plan-anchor",
      acceptanceGate: "pm-acceptance", harness: harnessDir,
    }, sessionContext())).toMatchObject({ status: "ok" });
    await stepToReview(harnessDir, WORKFLOW);
    const reviewed = await executeCommand("plan.show", { workflow: WORKFLOW, plan: PLAN, harness: harnessDir }, sessionContext());
    if (reviewed.status !== "ok") throw new Error(`plan show failed: ${JSON.stringify(reviewed)}`);
    // see packages/engine/src/execution-coordination.ts (deliveryRouteOf)
    expect(reviewed.next?.[0]).toEqual(expect.arrayContaining(["mstar", "plan", "complete"]));
    expect(reviewed.next?.[0]).not.toContain("--integration-base-sha");
    const files = writeEvidenceFiles(harnessDir);
    expect(await executeCommand("plan.complete", {
      workflow: WORKFLOW, plan: PLAN, harness: harnessDir, operation: "dev-complete",
      evidence: {
        qc: { decision: "Approve", reports: [files.qc], consolidated: files.consolidated },
        acceptance: { gate: "pm-acceptance", decision: "pass", report: files.acceptance },
      },
    }, sessionContext())).toMatchObject({ status: "ok" });
    const refused = await executeCommand("workflow.lifecycle", {
      workflow: WORKFLOW, status: "completed", reason: "fixture close", harness: harnessDir,
    }, sessionContext());
    expect(refused).toMatchObject({
      status: "refused",
      code: "coordination.invalid-transition",
      details: { code: "PHASE6_DELIVERY_EVIDENCE_INCOMPLETE" },
    });
    expect(refused.details?.missing).toEqual(["delivery.compound (compound disposition, \u00a74c)"]);
    expect(refused.next?.[0]).toEqual(["mstar", "workflow", "evidence", "--workflow", WORKFLOW, "--file", "<absolute-json>", "--harness", harnessDir]);
  });

  test("a report-only close missing its completion policy names the replacement registration, not evidence", async () => {
    // completion_policy is fixed at registration, so no evidence payload can
    // supply it: the continuation is the honest failed close that precedes the
    // replacement workflow. Registration enforces the policy today, so the
    // fixture registers one legally and then strips the header field to stand
    // for a workflow registered before that enforcement.
    // see packages/engine/src/workflow.ts (consultDeliveryEvidence)
    const harnessDir = await harness();
    await activateCollaboration(harnessDir);
    const registered = await executeCommand("workflow.register", {
      workflow: "wf-report-next", planId: PLAN, planTitle: "Anchor plan",
      planFile: "plans/plan-anchor.md", deliveryKind: "verification/report-only",
      project: "engine", completionPolicy: "report: plans/plan-anchor-report.md", harness: harnessDir,
    }, context());
    expect(registered).toMatchObject({ status: "ok" });
    const store = await openStore({ harnessDir }, "write");
    try {
      store.db.prepare("update execution_workflows set state_json = json_remove(state_json, '$.completion_policy') where workflow_id = ?").run("wf-report-next");
    } finally {
      store.close();
    }
    await bind(harnessDir, "wf-report-next");
    await stepToReview(harnessDir, "wf-report-next");
    const files = writeEvidenceFiles(harnessDir);
    expect(await executeCommand("plan.complete", {
      workflow: "wf-report-next", plan: PLAN, harness: harnessDir, operation: "report-complete",
      evidence: {
        qc: { decision: "Approve", reports: [files.qc], consolidated: files.consolidated },
        acceptance: { gate: "pm-acceptance", decision: "pass", report: files.acceptance },
      },
    }, sessionContext())).toMatchObject({ status: "ok" });
    const refused = await executeCommand("workflow.lifecycle", {
      workflow: "wf-report-next", status: "completed", reason: "fixture close", harness: harnessDir,
    }, sessionContext());
    expect(refused).toMatchObject({
      status: "refused",
      code: "coordination.invalid-transition",
      details: { code: "PHASE6_DELIVERY_EVIDENCE_INCOMPLETE" },
    });
    expect(refused.next?.[0]).toEqual([
      "mstar", "workflow", "lifecycle", "--workflow", "wf-report-next", "--status", "failed", "--reason", "<text>", "--harness", harnessDir,
    ]);
    expect(JSON.stringify(refused.next)).not.toContain("workflow evidence");
  });

  test("a refused reopen attestation names the same verb without --attestation", async () => {
    // The engine refuses a SUPPLIED document on its version before anything
    // else, and the verb's own generated document is the supported recovery.
    // see packages/engine/src/store-activation.ts (attestationHeader)
    const harnessDir = await harness();
    expect(await register(harnessDir, { base: "main", work: "feature/plan-anchor", target: "main" })).toMatchObject({ status: "ok" });
    await bind(harnessDir);
    expect(await executeCommand("workflow.lifecycle", {
      workflow: WORKFLOW, status: "failed", reason: "fixture terminal", harness: harnessDir,
    }, sessionContext())).toMatchObject({ status: "ok" });
    const attestationPath = join(dirname(harnessDir), "attestation.json");
    writeFileSync(attestationPath, JSON.stringify({ version: 2 }));
    const refused = await executeCommand("workflow.reopen", {
      workflow: WORKFLOW, reason: "fixture reopen", attestation: attestationPath, harness: harnessDir,
    }, sessionContext());
    expect(refused).toMatchObject({ status: "refused", code: "store.attestation-invalid" });
    expect(refused.next?.[0]).toEqual(["mstar", "workflow", "reopen", "--workflow", WORKFLOW, "--reason", "<text>", "--harness", harnessDir]);
    expect(JSON.stringify(refused.next)).not.toContain("--attestation");
  });

  test("a terminal close names the reopen, and a stale reopen token is never re-sent", async () => {
    const harnessDir = await harness();
    expect(await register(harnessDir, { base: "main", work: "feature/plan-anchor", target: "main" })).toMatchObject({ status: "ok" });
    await bind(harnessDir);
    const closed = await executeCommand("workflow.lifecycle", {
      workflow: WORKFLOW, status: "failed", reason: "fixture terminal", harness: harnessDir,
    }, sessionContext());
    expect(closed).toMatchObject({ status: "ok" });
    // see packages/engine/src/execution-store.ts (the terminal projection serves a closed header)
    expect(closed.next?.[0]).toEqual(["mstar", "workflow", "reopen", "--workflow", WORKFLOW, "--reason", "<text>", "--harness", harnessDir]);

    const authority = await readExecutionAuthority({ harnessDir });
    const terminalToken = "terminalUnregistered" in authority.data
      ? authority.data.terminalUnregistered?.find((entry) => entry.id === WORKFLOW)?.token
      : undefined;
    if (terminalToken === undefined) throw new Error("fixture: the closed header published no terminal token");
    expect(await executeCommand("workflow.reopen", {
      workflow: WORKFLOW, reason: "fixture reopen", harness: harnessDir, expect: terminalToken, operation: "reopen-first",
    }, sessionContext())).toMatchObject({ status: "ok" });
    expect(await executeCommand("workflow.lifecycle", {
      workflow: WORKFLOW, status: "failed", reason: "fixture terminal again", harness: harnessDir,
    }, sessionContext())).toMatchObject({ status: "ok" });

    const stale = await executeCommand("workflow.reopen", {
      workflow: WORKFLOW, reason: "fixture stale reopen", harness: harnessDir, expect: terminalToken, operation: "reopen-stale",
    }, sessionContext());
    expect(stale).toMatchObject({ status: "refused", code: "execution.stale-token" });
    // see packages/engine/src/execution-store.ts (assertExecutionToken: a terminal header publishes no token)
    expect(stale.next?.[0]).toEqual(["mstar", "workflow", "reopen", "--workflow", WORKFLOW, "--reason", "<text>", "--harness", harnessDir]);
  });

  test("a refused reopen of a running lifecycle names the row read", async () => {
    const harnessDir = await harness();
    expect(await register(harnessDir, { base: "main", work: "feature/plan-anchor", target: "main" })).toMatchObject({ status: "ok" });
    await bind(harnessDir);
    const refused = await executeCommand("workflow.reopen", {
      workflow: WORKFLOW, reason: "fixture reopen", harness: harnessDir,
    }, sessionContext());
    expect(refused).toMatchObject({ status: "refused", code: "workflow.reopen-not-terminal", details: { status: "running" } });
    expect(refused.next?.[0]).toEqual(["mstar", "status", "validate"]);
  });

  test("a development close missing a registered anchor names the anchor repair, not evidence", async () => {
    const harnessDir = await harness();
    await activateCollaboration(harnessDir);
    const root = dirname(harnessDir);
    const worktree = join(root, "delivery-checkout");
    execFileSync("git", ["worktree", "add", "-q", "-b", "feature/plan-anchor", worktree], { cwd: root });
    expect(await register(harnessDir, { base: "main", work: "feature/plan-anchor", target: "main" })).toMatchObject({ status: "ok" });
    await bind(harnessDir);
    expect(await executeCommand("plan.prepare", {
      workflow: WORKFLOW, plan: PLAN, worktreePath: worktree, workingBranch: "feature/plan-anchor",
      acceptanceGate: "pm-acceptance", harness: harnessDir,
    }, sessionContext())).toMatchObject({ status: "ok" });
    await stepToReview(harnessDir, WORKFLOW);
    const files = writeEvidenceFiles(harnessDir);
    expect(await executeCommand("plan.complete", {
      workflow: WORKFLOW, plan: PLAN, harness: harnessDir, operation: "anchor-complete",
      evidence: {
        qc: { decision: "Approve", reports: [files.qc], consolidated: files.consolidated },
        acceptance: { gate: "pm-acceptance", decision: "pass", report: files.acceptance },
      },
    }, sessionContext())).toMatchObject({ status: "ok" });
    // see packages/engine/src/workflow.ts (consultDeliveryEvidence: an anchor is repaired, never recorded as evidence)
    const store = await openStore({ harnessDir }, "write");
    try {
      store.db.prepare("update execution_workflows set state_json = json_remove(state_json, '$.branch.target') where workflow_id = ?").run(WORKFLOW);
    } finally {
      store.close();
    }
    const refused = await executeCommand("workflow.lifecycle", {
      workflow: WORKFLOW, status: "completed", reason: "fixture close", harness: harnessDir,
    }, sessionContext());
    expect(refused).toMatchObject({ status: "refused", code: "coordination.invalid-transition", details: { code: "PHASE6_DELIVERY_EVIDENCE_INCOMPLETE" } });
    expect(refused.details?.missing).toEqual(expect.arrayContaining(["branch.target"]));
    expect(refused.next?.[0]).toEqual([
      "mstar", "workflow", "delivery-anchors", "--workflow", WORKFLOW, "--branch-target", "<branch>", "--reason", "<text>", "--harness", harnessDir,
    ]);
  });
});
