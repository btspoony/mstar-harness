import { afterAll, describe, expect, test } from "bun:test";
import { execFileSync } from "node:child_process";
import { lstatSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, statSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { ensureCollaborationAuthority } from "@mstar-harness/engine/application";
import { initializeStore, openStore } from "@mstar-harness/engine/kernel";
import { readExecutionAuthority, readExecutionState } from "@mstar-harness/engine/workflow";
import { evaluateRegisteredPhaseGate } from "../src/families/coordination-checks.impl.js";
import { assertClassifiedEnvelope } from "./navigation-family.test-support.js";
import { executeCommand, getCommandDefinitions, getCommandSchemas } from "../src/index.js";
import type { InvocationContext } from "../src/types.js";
import { planFrontMatter } from "../../engine/src/plan-frontmatter.test-support.js";

const roots: string[] = [];
afterAll(() => { for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true }); });

function context(cwd: string, sessionId?: string, spawn?: InvocationContext["effects"]["spawn"]): InvocationContext {
  return {
    cwd, controlRoot: null, ...(sessionId === undefined ? {} : { sessionId }),
    versions: { engine: null, cli: null, plugin: null, host: null, platform: null },
    signal: new AbortController().signal,
    effects: {
      async readInput() { return ""; },
      spawn: spawn ?? (async () => { throw new Error("iteration and worktree commands must not spawn a process"); }),
      async startDashboard() { throw new Error("dashboard is unavailable in this test"); },
      async startView() { throw new Error("viewer is unavailable in this test"); },
      async openBrowser() { throw new Error("browser is unavailable in this test"); },
    },
  };
}

function git(cwd: string, ...args: string[]): string {
  return execFileSync("git", args, { cwd, encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] });
}

/**
 * see packages/commands/src/families/workflow.impl.ts — a control root holding an ACTIVE execution authority, two plan documents and
 * one reviewed compass whose `plans` list names them.
 */
async function iterationFixture(
  extraPlans: readonly string[] = [],
): Promise<{ root: string; harness: string; planA: string; planB: string; compassRef: string }> {
  const root = mkdtempSync(join(tmpdir(), "iteration-commands-"));
  roots.push(root);
  git(root, "init", "-q", "-b", "main");
  git(root, "-c", "user.email=t@t", "-c", "user.name=t", "commit", "-q", "--allow-empty", "-m", "init");
  writeFileSync(join(root, ".mstarc"), `[collaboration]\nmode=local\nrepo_id=fixture-${root.toLowerCase().replace(/[^a-z0-9._-]+/g, "-").slice(-110)}\n`);
  const harness = join(root, ".mstar");
  const planA = "plan-iteration-a";
  const planB = "plan-iteration-b";
  const planIds = [planA, planB, ...extraPlans];
  mkdirSync(join(harness, "plans"), { recursive: true });
  writeFileSync(join(harness, "plans", `${planA}.md`), planFrontMatter(planA, "# Iteration plan A\n"));
  writeFileSync(join(harness, "plans", `${planB}.md`), planFrontMatter(planB, "# Iteration plan B\n"));
  for (const planId of extraPlans) writeFileSync(join(harness, "plans", `${planId}.md`), planFrontMatter(planId, `# ${planId}\n`));
  const iteration = "iter-object-first";
  const compassRef = `iterations/${iteration}/delivery-compass.md`;
  mkdirSync(dirname(join(harness, compassRef)), { recursive: true });
  writeFileSync(
    join(harness, compassRef),
    `---\niteration_id: ${iteration}\nstart_date: 2026-12-11\nstatus: active\niteration_base_branch: main\ntarget_branch: main\nplans: [${planIds.join(", ")}]\npr_merge_policy: reviewed-auto\n---\n\n# ${iteration}\n\n## Plans\n\n| plan_id | Name | Status | Notes |\n|---|---|---|---|\n${planIds.map((planId) => `| ${planId} | Plan ${planId} | Todo | |`).join("\n")}\n\n## PR stack\n\n| # | Accountable plan | Repo / PR | Branch refs | Witnessed base -> head | Readiness | Merge evidence |\n|---|---|---|---|---|---|---|\n| s1 | ${planA} | o/r #1 | layer-1 <- main | a -> b | landed | pending |\n| s2 | ${planB} | o/r #2 | layer-2 <- layer-1 | b -> c | landed | pending |\n`,
  );
  (await initializeStore({ harnessDir: harness })).close();
  await ensureCollaborationAuthority({ harnessDir: harness });
  return { root, harness, planA, planB, compassRef };
}

async function activeWorkflowState(harness: string, id: string) {
  const authority = await readExecutionAuthority({ harnessDir: harness }, { workflowId: id });
  if (!("workflows" in authority.data)) throw new Error("fixture: registration produced no workflow view");
  const held = authority.data.workflows.find((entry) => entry.state.id === id);
  if (held === undefined) throw new Error(`fixture: workflow ${id} absent from the execution view`);
  return held;
}

describe("iteration.run", () => {
  test("registers one iteration from its compass and never routes an existing one back through registration", async () => {
    const fixture = await iterationFixture();
    const ctx = context(fixture.root, "iteration-session");
    const first = await executeCommand("iteration.run", { compass: "iter-object-first", harness: fixture.harness }, ctx);
    expect(first).toMatchObject({ status: "ok", data: { iteration: "iter-object-first", created: true, phase: "phase-1-prepare" } });

    const held = await activeWorkflowState(fixture.harness, "iter-object-first");
    expect(held.plans.map(({ plan }) => plan.id).sort()).toEqual([fixture.planA, fixture.planB]);
    expect(held.plans.every(({ plan }) => String(plan.title).startsWith("Iteration plan"))).toBe(true);
    expect(held.state.branch).toEqual({ base: "main", target: "main" });
    expect(held.state.compass_ref).toBe(fixture.compassRef);
    expect(held.state.execution_policy).toEqual({ pr_merge_policy: "reviewed-auto" });

    const unbound = await executeCommand("iteration.run", { compass: "iter-object-first", harness: fixture.harness }, ctx);
    expect(unbound).toMatchObject({ status: "ok", data: { replayed: true, created: false, phase: "phase-1-prepare" } });

    const bound = await executeCommand("workflow.resume", {
      workflow: "iter-object-first", operation: "iteration-bind", harness: fixture.harness,
    }, ctx);
    expect(bound).toMatchObject({ status: "ok" });
    const transition = await executeCommand("iteration.run", { compass: "iter-object-first", operation: "op-to-execute", harness: fixture.harness }, ctx);
    expect(transition).toMatchObject({ status: "ok", data: { iteration: "iter-object-first", transition: "phase-2-execute", applied: true } });
    const state = await readExecutionState({ harnessDir: fixture.harness });
    expect(state.data.workflows.filter((entry) => entry.state.id === "iter-object-first")).toHaveLength(1);
  });

  test("applies only the transition the phase gate proves on an existing iteration", async () => {
    const fixture = await iterationFixture();
    const ctx = context(fixture.root, "iteration-session");
    const registered = await executeCommand("iteration.run", { compass: fixture.compassRef, harness: fixture.harness }, ctx);
    if (registered.status !== "ok") throw new Error(`fixture: run failed: ${JSON.stringify(registered)}`);
    const bound = await executeCommand("workflow.resume", {
      workflow: "iter-object-first", operation: "iteration-bind", harness: fixture.harness,
    }, ctx);
    expect(bound).toMatchObject({ status: "ok" });

    const transition = await executeCommand("iteration.run", { compass: "iter-object-first", operation: "op-to-execute", harness: fixture.harness }, ctx);
    expect(transition).toMatchObject({
      status: "ok",
      data: { iteration: "iter-object-first", transition: "phase-2-execute", phase: "phase-2-execute", applied: true },
    });
    const afterFirst = await activeWorkflowState(fixture.harness, "iter-object-first");
    const second = await executeCommand("iteration.run", { compass: "iter-object-first", operation: "op-to-execute", harness: fixture.harness }, ctx);
    expect(second).toMatchObject({ status: "ok", data: { transition: "phase-2-execute", applied: false } });
    const afterSecond = await activeWorkflowState(fixture.harness, "iter-object-first");
    expect(afterSecond.workflowToken).toBe(afterFirst.workflowToken);
  });

  test("refuses a blocked gate and records no transition", async () => {
    const fixture = await iterationFixture();
    const ctx = context(fixture.root, "iteration-session");
    const registered = await executeCommand("iteration.run", { compass: "iter-object-first", harness: fixture.harness }, ctx);
    if (registered.status !== "ok") throw new Error(`fixture: run failed: ${JSON.stringify(registered)}`);
    await executeCommand("workflow.resume", { workflow: "iter-object-first", operation: "iteration-bind", harness: fixture.harness }, ctx);
    // see packages/commands/src/families/coordination-checks.impl.ts — an unreadable `## Plans` header makes the gate prove nothing at all.
    const compassPath = join(fixture.harness, fixture.compassRef);
    writeFileSync(compassPath, readFileSync(compassPath, "utf8").replace(/## Plans[\s\S]*$/, "## Plans\n\n| plan_id |\n"));
    const before = await activeWorkflowState(fixture.harness, "iter-object-first");
    const refused = await executeCommand("iteration.run", { compass: "iter-object-first", operation: "op-blocked", harness: fixture.harness }, ctx);
    expect(refused).toMatchObject({ status: "refused", details: { gate: { ok: false } } });
    const verdict = await executeCommand("iteration.next", { iteration: "iter-object-first", harness: fixture.harness }, context(fixture.root));
    expect(verdict).toMatchObject({ status: "ok", data: { transition: "phase-2-execute", blocked: true } });
    if (verdict.status !== "ok") throw new Error("unreachable");
    expect(verdict.next).toBeUndefined();
    const after = await activeWorkflowState(fixture.harness, "iter-object-first");
    expect(after.workflowToken).toBe(before.workflowToken);
    expect(after.state.phase).toBe("phase-1-prepare");
  });

  test("refuses registration-only anchors on an existing iteration", async () => {
    const fixture = await iterationFixture();
    const ctx = context(fixture.root, "iteration-session");
    await executeCommand("iteration.run", { compass: "iter-object-first", harness: fixture.harness }, ctx);
    await executeCommand("workflow.resume", { workflow: "iter-object-first", operation: "iteration-bind", harness: fixture.harness }, ctx);
    const boundState = await activeWorkflowState(fixture.harness, "iter-object-first");
    const refused = await executeCommand("iteration.run", {
      compass: "iter-object-first", branchBase: "main", operation: "op-anchors", harness: fixture.harness,
    }, ctx);
    expect(refused).toMatchObject({ status: "usage", code: "command.invalid-input" });
    const after = await activeWorkflowState(fixture.harness, "iter-object-first");
    expect(after.workflowToken).toBe(boundState.workflowToken);
  });

  test("refuses a bare compass id whose document declares another iteration", async () => {
    const fixture = await iterationFixture();
    const compassPath = join(fixture.harness, fixture.compassRef);
    writeFileSync(compassPath, readFileSync(compassPath, "utf8").replace("iteration_id: iter-object-first", "iteration_id: iter-other"));
    const refused = await executeCommand("iteration.run", { compass: "iter-object-first", harness: fixture.harness }, context(fixture.root, "iteration-session"));
    expect(refused).toMatchObject({ status: "refused", code: "iteration.run.compass-id-mismatch" });
    const state = await readExecutionState({ harnessDir: fixture.harness });
    expect(state.data.workflows).toHaveLength(0);
  });

  test("leaves the compass byte-unchanged whenever the create arm refuses", async () => {
    const missingPlan = await iterationFixture();
    const missingPath = join(missingPlan.harness, missingPlan.compassRef);
    writeFileSync(missingPath, readFileSync(missingPath, "utf8")
      .replace("iteration_base_branch: main\n", "").replace("pr_merge_policy: reviewed-auto\n", ""));
    const beforeMissing = readFileSync(missingPath, "utf8");
    rmSync(join(missingPlan.harness, "plans", `${missingPlan.planA}.md`));
    const missing = await executeCommand("iteration.run", {
      compass: "iter-object-first", branchBase: "release", mergePolicy: "reviewed-bot", harness: missingPlan.harness,
    }, context(missingPlan.root, "iteration-session"));
    expect(missing).toMatchObject({ status: "refused", code: "plan-path.not-a-file" });
    expect(readFileSync(missingPath, "utf8")).toBe(beforeMissing);

    const probe = await iterationFixture();
    const probePath = join(probe.harness, probe.compassRef);
    writeFileSync(probePath, readFileSync(probePath, "utf8").replace("iteration_base_branch: main\n", ""));
    const beforeProbe = readFileSync(probePath, "utf8");
    const transitionOnly = await executeCommand("iteration.run", { compass: "iter-object-first", deliveryHead: "abc123", branchBase: "release", harness: probe.harness }, context(probe.root, "iteration-session"));
    expect(transitionOnly).toMatchObject({ status: "usage", code: "iteration.run.transition-only-input" });
    expect(readFileSync(probePath, "utf8")).toBe(beforeProbe);

    const scoped = await iterationFixture();
    const scopedPath = join(scoped.harness, scoped.compassRef);
    writeFileSync(scopedPath, readFileSync(scopedPath, "utf8").replace("iteration_base_branch: main\n", ""));
    const beforeScoped = readFileSync(scopedPath, "utf8");
    const wrongScope = await executeCommand("iteration.run", { compass: "iter-object-first", branchBase: "release", harness: scoped.harness }, {
      ...context(scoped.root, "iteration-session"),
      executionIdentity: { source: "host", sessionId: "iteration-session", workflowId: "iter-sibling", role: "coordinator" },
    });
    expect(wrongScope).toMatchObject({ status: "usage", code: "command.invalid-input" });
    expect(readFileSync(scopedPath, "utf8")).toBe(beforeScoped);
  });

  test("returns the committed registration receipt for a bound no-ID Prepare run and never writes the phase", async () => {
    const fixture = await iterationFixture();
    const ctx = context(fixture.root, "iteration-session");
    const first = await executeCommand("iteration.run", { compass: "iter-object-first", harness: fixture.harness }, ctx);
    if (first.status !== "ok") throw new Error("unreachable");
    await executeCommand("workflow.resume", { workflow: "iter-object-first", operation: "iteration-bind", harness: fixture.harness }, ctx);
    const before = await activeWorkflowState(fixture.harness, "iter-object-first");
    const retry = await executeCommand("iteration.run", { compass: "iter-object-first", harness: fixture.harness }, ctx);
    expect(retry).toMatchObject({ status: "ok", data: { replayed: true, phase: "phase-1-prepare", operationId: (first.data as { operationId: string }).operationId } });
    const after = await activeWorkflowState(fixture.harness, "iter-object-first");
    expect(after.state.phase).toBe("phase-1-prepare");
    expect(after.workflowToken).toBe(before.workflowToken);
  });

  test("refuses a shell leaf before the applied:false no-op arm", async () => {
    const fixture = await iterationFixture();
    const ctx = context(fixture.root, "iteration-session");
    await executeCommand("iteration.run", { compass: "iter-object-first", harness: fixture.harness }, ctx);
    await executeCommand("workflow.resume", { workflow: "iter-object-first", operation: "iteration-bind", harness: fixture.harness }, ctx);
    const applied = await executeCommand("iteration.run", { compass: "iter-object-first", operation: "op-to-execute", harness: fixture.harness }, ctx);
    expect(applied).toMatchObject({ status: "ok", data: { transition: "phase-2-execute", applied: true } });
    const before = await activeWorkflowState(fixture.harness, "iter-object-first");
    const leaf = await executeCommand("iteration.run", { compass: "iter-object-first", harness: fixture.harness }, { ...ctx, leafSeat: true });
    expect(leaf).toMatchObject({ status: "refused", code: "iteration.run.leaf-seat" });
    const after = await activeWorkflowState(fixture.harness, "iter-object-first");
    expect(after.workflowToken).toBe(before.workflowToken);
    expect(after.state.phase).toBe("phase-2-execute");
  });

  test("refuses a no-op run from a session without the live binding", async () => {
    const fixture = await iterationFixture();
    const ctx = context(fixture.root, "iteration-session");
    await executeCommand("iteration.run", { compass: "iter-object-first", harness: fixture.harness }, ctx);
    await executeCommand("workflow.resume", { workflow: "iter-object-first", operation: "iteration-bind", harness: fixture.harness }, ctx);
    await executeCommand("iteration.run", { compass: "iter-object-first", operation: "op-to-execute", harness: fixture.harness }, ctx);
    const stranger = await executeCommand("iteration.run", { compass: "iter-object-first", operation: "op-stranger", harness: fixture.harness }, context(fixture.root, "other-session"));
    expect(stranger).toMatchObject({ status: "refused", code: "coordination.session-not-found" });
  });

  test("records the close-entry transition once every plan is Done", async () => {
    const fixture = await iterationFixture();
    const ctx = context(fixture.root, "iteration-session");
    await executeCommand("iteration.run", { compass: "iter-object-first", harness: fixture.harness }, ctx);
    await executeCommand("workflow.resume", { workflow: "iter-object-first", operation: "iteration-bind", harness: fixture.harness }, ctx);
    const store = await openStore({ harnessDir: fixture.harness }, "write");
    try {
      store.db.exec("begin immediate");
      for (const planId of [fixture.planA, fixture.planB]) {
        const row = store.db.prepare("select state_json from execution_plans where workflow_id = ? and plan_id = ?").get("iter-object-first", planId) as { state_json: string };
        const state = JSON.parse(row.state_json) as Record<string, unknown>;
        state.status = "Done";
        store.db.prepare("update execution_plans set state_json = ? where workflow_id = ? and plan_id = ?").run(JSON.stringify(state), "iter-object-first", planId);
      }
      store.db.exec("commit");
    } finally {
      store.close();
    }
    const exitProbe = await evaluateRegisteredPhaseGate(fixture.harness, "iter-object-first", { deliveryHead: "recorded-head" });
    expect(exitProbe.ok).toBe(true);
    if (!exitProbe.ok) throw new Error("unreachable");
    expect(exitProbe.facts.gate.exit.violations.map((entry) => entry.code)).toContain("EXIT_PR_BASE_UNVERIFIABLE");
    const entryNext = await executeCommand("iteration.next", { iteration: "iter-object-first", harness: fixture.harness }, context(fixture.root));
    expect(entryNext).toMatchObject({ status: "ok", data: { transition: "phase-3-close", blocked: false, phase: "phase-1-prepare" } });
    if (entryNext.status !== "ok") throw new Error("unreachable");
    expect(entryNext.next?.[0]?.slice(0, 5)).toEqual(["mstar", "iteration", "run", "--compass", join(fixture.harness, fixture.compassRef)]);
    expect(entryNext.next?.[0]).toContain("--operation");
    const close = await executeCommand("iteration.run", { compass: "iter-object-first", operation: "op-to-close", harness: fixture.harness }, ctx);
    expect(close).toMatchObject({ status: "ok", data: { transition: "phase-3-close", phase: "phase-3-close", applied: true, gate: { ok: false, entry: { ok: true } } } });
    if (close.status !== "ok") throw new Error("unreachable");
    expect(close.next).toEqual([["mstar", "iteration", "next", "--iteration", "iter-object-first", "--harness", fixture.harness]]);
    const after = await activeWorkflowState(fixture.harness, "iter-object-first");
    expect(after.state.phase).toBe("phase-3-close");
    const closeNext = await executeCommand("iteration.next", { iteration: "iter-object-first", harness: fixture.harness }, context(fixture.root));
    expect(closeNext).toMatchObject({ status: "ok", data: { transition: "phase-3-close", blocked: false } });
    if (closeNext.status !== "ok") throw new Error("unreachable");
    expect(closeNext.next).toBeUndefined();
    const closeStatus = await executeCommand("iteration.status", { iteration: "iter-object-first", harness: fixture.harness }, context(fixture.root));
    if (closeStatus.status !== "ok") throw new Error("unreachable");
    expect(closeStatus.next).toBeUndefined();
  });

  test("replays an exact registration retry by operation id before any phase intent", async () => {
    const fixture = await iterationFixture();
    const ctx = context(fixture.root, "iteration-session");
    const request = { compass: "iter-object-first", operation: "op-iteration-register", harness: fixture.harness };
    const first = await executeCommand("iteration.run", request, ctx);
    expect(first).toMatchObject({ status: "ok", data: { created: true, phase: "phase-1-prepare" } });
    const retry = await executeCommand("iteration.run", request, ctx);
    expect(retry).toMatchObject({ status: "ok", data: { replayed: true, created: false, phase: "phase-1-prepare" } });
    await executeCommand("workflow.resume", { workflow: "iter-object-first", operation: "iteration-bind", harness: fixture.harness }, ctx);
    const boundRetry = await executeCommand("iteration.run", request, ctx);
    expect(boundRetry).toMatchObject({ status: "ok", data: { replayed: true, phase: "phase-1-prepare" } });
    const after = await activeWorkflowState(fixture.harness, "iter-object-first");
    expect(after.state.phase).toBe("phase-1-prepare");
  });

  test("refuses a compass with no base-branch anchor and no explicit value", async () => {
    const fixture = await iterationFixture();
    const compassPath = join(fixture.harness, fixture.compassRef);
    writeFileSync(compassPath, readFileSync(compassPath, "utf8").replace("iteration_base_branch: main\n", ""));
    const refused = await executeCommand("iteration.run", { compass: "iter-object-first", harness: fixture.harness }, context(fixture.root, "iteration-session"));
    expect(refused).toMatchObject({ status: "usage", code: "iteration.run.anchor-missing" });
  });

  test("authors explicit fallbacks into the compass for later consumers", async () => {
    const fixture = await iterationFixture();
    const compassPath = join(fixture.harness, fixture.compassRef);
    const text = readFileSync(compassPath, "utf8");
    writeFileSync(compassPath, text.replace("iteration_base_branch: main\n", "").replace("pr_merge_policy: reviewed-auto\n", ""));
    const registered = await executeCommand("iteration.run", {
      compass: "iter-object-first", branchBase: "release", mergePolicy: "reviewed-bot", harness: fixture.harness,
    }, context(fixture.root, "iteration-session"));
    expect(registered).toMatchObject({ status: "ok", data: { created: true } });
    const authoredText = readFileSync(compassPath, "utf8");
    expect(authoredText).toContain('iteration_base_branch: "release"');
    expect(authoredText).toContain('pr_merge_policy: "reviewed-bot"');
    const held = await activeWorkflowState(fixture.harness, "iter-object-first");
    expect(held.state.branch).toEqual({ base: "release", target: "main" });
    expect(held.state.execution_policy).toEqual({ pr_merge_policy: "reviewed-bot" });
    await executeCommand("workflow.resume", { workflow: "iter-object-first", operation: "iteration-bind", harness: fixture.harness }, context(fixture.root, "iteration-session"));
    const transition = await executeCommand("iteration.run", { compass: "iter-object-first", operation: "op-to-execute", harness: fixture.harness }, context(fixture.root, "iteration-session"));
    expect(transition).toMatchObject({ status: "ok", data: { transition: "phase-2-execute", applied: true } });
  });

  test("refuses a declared-policy replacement and a transition-only probe on the create arm", async () => {
    const fixture = await iterationFixture();
    const replaced = await executeCommand("iteration.run", {
      compass: "iter-object-first", mergePolicy: "owner-gated", harness: fixture.harness,
    }, context(fixture.root, "iteration-session"));
    expect(replaced).toMatchObject({ status: "usage", code: "iteration.run.declared-policy-conflict" });
    const probe = await executeCommand("iteration.run", {
      compass: "iter-object-first", deliveryHead: "abc123", harness: fixture.harness,
    }, context(fixture.root, "iteration-session"));
    expect(probe).toMatchObject({ status: "usage", code: "iteration.run.transition-only-input" });
    const state = await readExecutionState({ harnessDir: fixture.harness });
    expect(state.data.workflows).toHaveLength(0);
  });

  test("resolves a bare compass id through the configured iteration directory", async () => {
    const fixture = await iterationFixture();
    const custom = join(fixture.harness, "custom-iterations");
    mkdirSync(join(custom, "iter-custom"), { recursive: true });
    writeFileSync(join(fixture.root, ".mstarc"), `${readFileSync(join(fixture.root, ".mstarc"), "utf8")}\n[config]\niteration_dir=.mstar/custom-iterations\n`);
    const source = join(fixture.harness, fixture.compassRef);
    writeFileSync(join(custom, "iter-custom", "delivery-compass.md"), readFileSync(source, "utf8").replace("iter-object-first", "iter-custom"));
    const registered = await executeCommand("iteration.run", { compass: "iter-custom", harness: fixture.harness }, context(fixture.root, "iteration-session"));
    expect(registered).toMatchObject({ status: "ok", data: { iteration: "iter-custom", created: true } });
  });

  test("replays an omitted-ID registration retry and an explicit retry after phase advance", async () => {
    const fixture = await iterationFixture();
    const ctx = context(fixture.root, "iteration-session");
    const first = await executeCommand("iteration.run", { compass: "iter-object-first", harness: fixture.harness }, ctx);
    if (first.status !== "ok") throw new Error(`fixture: run failed: ${JSON.stringify(first)}`);
    const registrationId = (first.data as { operationId: string }).operationId;
    const omittedRetry = await executeCommand("iteration.run", { compass: "iter-object-first", harness: fixture.harness }, ctx);
    expect(omittedRetry).toMatchObject({ status: "ok", data: { operationId: registrationId, replayed: true, phase: "phase-1-prepare" } });

    const explicitFixture = await iterationFixture();
    const explicitCtx = context(explicitFixture.root, "iteration-session");
    await executeCommand("iteration.run", { compass: "iter-object-first", operation: "op-post-phase", harness: explicitFixture.harness }, explicitCtx);
    await executeCommand("workflow.resume", { workflow: "iter-object-first", operation: "iteration-bind", harness: explicitFixture.harness }, explicitCtx);
    const phase = await executeCommand("iteration.run", { compass: "iter-object-first", operation: "op-phase", harness: explicitFixture.harness }, explicitCtx);
    expect(phase).toMatchObject({ status: "ok", data: { transition: "phase-2-execute", applied: true } });
    const phaseReplay = await executeCommand("iteration.run", { compass: "iter-object-first", operation: "op-phase", harness: explicitFixture.harness }, explicitCtx);
    expect(phaseReplay).toMatchObject({ status: "ok", data: { phase: "phase-2-execute", applied: false } });
    const postAdvance = await executeCommand("iteration.run", { compass: "iter-object-first", operation: "op-post-phase", harness: explicitFixture.harness }, explicitCtx);
    expect(postAdvance).toMatchObject({ status: "ok", data: { operationId: "op-post-phase", replayed: true, phase: "phase-2-execute" } });
  });

  test("refuses a changed registration intent behind the same explicit operation id", async () => {
    const fixture = await iterationFixture();
    const ctx = context(fixture.root, "iteration-session");
    const first = await executeCommand("iteration.run", { compass: "iter-object-first", operation: "op-intent", harness: fixture.harness }, ctx);
    expect(first).toMatchObject({ status: "ok", data: { created: true } });
    const compassPath = join(fixture.harness, fixture.compassRef);
    const before = readFileSync(compassPath, "utf8");
    writeFileSync(compassPath, before.replace("pr_merge_policy: reviewed-auto", "pr_merge_policy: reviewed-bot"));
    const changedPolicy = readFileSync(compassPath, "utf8");
    const conflict = await executeCommand("iteration.run", { compass: "iter-object-first", operation: "op-intent", harness: fixture.harness }, ctx);
    expect(conflict).toMatchObject({ status: "refused", code: "execution.operation-conflict" });
    expect(readFileSync(compassPath, "utf8")).toBe(changedPolicy);
    writeFileSync(compassPath, before);
    await executeCommand("workflow.resume", { workflow: "iter-object-first", expect: (await activeWorkflowState(fixture.harness, "iter-object-first")).workflowToken, operation: "iteration-bind", harness: fixture.harness }, ctx);
    const omitted = await executeCommand("iteration.run", { compass: "iter-object-first", harness: fixture.harness }, ctx);
    expect(omitted).toMatchObject({ status: "usage", code: "iteration.run.operation-required" });
    const held = await activeWorkflowState(fixture.harness, "iter-object-first");
    expect(held.state.phase).toBe("phase-1-prepare");
  });

  test("authors and restores through a compass symlink without replacing the link", async () => {
    const fixture = await iterationFixture();
    const ctx = context(fixture.root, "iteration-session");
    const compassPath = join(fixture.harness, fixture.compassRef);
    const target = join(fixture.harness, "iterations", "iter-object-first", "canonical-compass.md");
    const text = readFileSync(compassPath, "utf8")
      .replace("iteration_base_branch: main\n", "")
      .replace("pr_merge_policy: reviewed-auto\n", "");
    writeFileSync(target, text);
    rmSync(compassPath);
    symlinkSync(target, compassPath);
    const registered = await executeCommand("iteration.run", {
      compass: "iter-object-first", branchBase: "main", mergePolicy: "reviewed-auto", harness: fixture.harness,
    }, ctx);
    expect(registered).toMatchObject({ status: "ok", data: { created: true } });
    expect(lstatSync(compassPath).isSymbolicLink()).toBe(true);
    expect(realpathSync(compassPath)).toBe(realpathSync(target));
    expect(readFileSync(target, "utf8")).toContain('iteration_base_branch: "main"');

    const refusedFixture = await iterationFixture();
    const refusedCtx = context(refusedFixture.root, "iteration-session");
    const first = await executeCommand("iteration.run", { compass: "iter-object-first", operation: "op-alias-reused", harness: refusedFixture.harness }, refusedCtx);
    expect(first).toMatchObject({ status: "ok" });
    const aliasTarget = join(refusedFixture.harness, "iterations", "iter-second", "canonical-compass.md");
    mkdirSync(dirname(aliasTarget), { recursive: true });
    const secondRef = "iterations/iter-second/delivery-compass.md";
    const secondPath = join(refusedFixture.harness, secondRef);
    const authored = readFileSync(join(refusedFixture.harness, refusedFixture.compassRef), "utf8")
      .replaceAll("iter-object-first", "iter-second")
      .replace("iteration_base_branch: main\n", "")
      .replace("pr_merge_policy: reviewed-auto\n", "");
    writeFileSync(aliasTarget, authored);
    symlinkSync(aliasTarget, secondPath);
    const refused = await executeCommand("iteration.run", {
      compass: secondRef, branchBase: "main", mergePolicy: "reviewed-auto", operation: "op-alias-reused", harness: refusedFixture.harness,
    }, refusedCtx);
    expect(refused).toMatchObject({ status: "refused", code: "execution.operation-conflict" });
    expect(lstatSync(secondPath).isSymbolicLink()).toBe(true);
    expect(realpathSync(secondPath)).toBe(realpathSync(aliasTarget));
    expect(readFileSync(aliasTarget, "utf8")).toBe(authored);
  });

  test("refuses to author a compass whose canonical path leaves the harness", async () => {
    const outside = mkdtempSync(join(tmpdir(), "iteration-outside-"));
    roots.push(outside);
    const externalCompass = join(outside, "delivery-compass.md");
    const fixture = await iterationFixture();
    const text = readFileSync(join(fixture.harness, fixture.compassRef), "utf8")
      .replace("iteration_base_branch: main\n", "")
      .replace("pr_merge_policy: reviewed-auto\n", "");
    writeFileSync(externalCompass, text);
    const external = await executeCommand("iteration.run", {
      compass: externalCompass, branchBase: "main", mergePolicy: "reviewed-auto", harness: fixture.harness,
    }, context(fixture.root, "iteration-session"));
    expect(external).toMatchObject({ status: "refused", code: "iteration.run.compass-not-authorable" });
    expect(readFileSync(externalCompass, "utf8")).toBe(text);

    const linkedParentFixture = await iterationFixture();
    const externalDir = join(outside, "linked-iterations");
    mkdirSync(join(externalDir, "iter-object-first"), { recursive: true });
    const linkedCompass = join(externalDir, "iter-object-first", "delivery-compass.md");
    const linkedText = readFileSync(join(linkedParentFixture.harness, linkedParentFixture.compassRef), "utf8")
      .replace("iteration_base_branch: main\n", "")
      .replace("pr_merge_policy: reviewed-auto\n", "");
    writeFileSync(linkedCompass, linkedText);
    const linkedRoot = join(linkedParentFixture.harness, "linked-iterations");
    symlinkSync(externalDir, linkedRoot);
    const throughParent = await executeCommand("iteration.run", {
      compass: join(linkedRoot, "iter-object-first", "delivery-compass.md"), branchBase: "main", mergePolicy: "reviewed-auto", harness: linkedParentFixture.harness,
    }, context(linkedParentFixture.root, "iteration-session"));
    expect(throughParent).toMatchObject({ status: "refused", code: "iteration.run.compass-not-authorable" });
    expect(lstatSync(linkedRoot).isSymbolicLink()).toBe(true);
    expect(readFileSync(linkedCompass, "utf8")).toBe(linkedText);

    const outsideDirFixture = await iterationFixture();
    const outsideIterations = join(outside, "iterations");
    mkdirSync(join(outsideIterations, "iter-object-first"), { recursive: true });
    const outsideCompass = join(outsideIterations, "iter-object-first", "delivery-compass.md");
    const outsideText = readFileSync(join(outsideDirFixture.harness, outsideDirFixture.compassRef), "utf8")
      .replace("iteration_base_branch: main\n", "")
      .replace("pr_merge_policy: reviewed-auto\n", "");
    writeFileSync(outsideCompass, outsideText);
    writeFileSync(join(outsideDirFixture.root, ".mstarc"), `${readFileSync(join(outsideDirFixture.root, ".mstarc"), "utf8")}\n[config]\niteration_dir=${outsideIterations}\n`);
    const outsideIterationDir = await executeCommand("iteration.run", {
      compass: "iter-object-first", branchBase: "main", mergePolicy: "reviewed-auto", harness: outsideDirFixture.harness,
    }, context(outsideDirFixture.root, "iteration-session"));
    expect(outsideIterationDir).toMatchObject({ status: "refused", code: "iteration.run.compass-not-authorable" });
    expect(readFileSync(outsideCompass, "utf8")).toBe(outsideText);
    const state = await readExecutionState({ harnessDir: outsideDirFixture.harness });
    expect(state.data.workflows).toHaveLength(0);
  });

  test("restores the original compass when the commit refuses after authoring", async () => {
    const fixture = await iterationFixture();
    const ctx = context(fixture.root, "iteration-session");
    const first = await executeCommand("iteration.run", { compass: "iter-object-first", operation: "op-reused", harness: fixture.harness }, ctx);
    expect(first).toMatchObject({ status: "ok", data: { created: true } });

    const secondRef = "iterations/iter-second/delivery-compass.md";
    const secondPath = join(fixture.harness, secondRef);
    mkdirSync(dirname(secondPath), { recursive: true });
    const authored = readFileSync(join(fixture.harness, fixture.compassRef), "utf8")
      .replaceAll("iter-object-first", "iter-second")
      .replace("iteration_base_branch: main\n", "")
      .replace("target_branch: main\n", "")
      .replace("pr_merge_policy: reviewed-auto\n", "");
    writeFileSync(secondPath, authored);
    const refused = await executeCommand("iteration.run", {
      compass: secondRef, branchBase: "main", branchTargetIteration: "main", mergePolicy: "reviewed-auto", operation: "op-reused", harness: fixture.harness,
    }, ctx);
    expect(refused).toMatchObject({ status: "refused", code: "execution.operation-conflict" });
    expect(readFileSync(secondPath, "utf8")).toBe(authored);
    const state = await readExecutionState({ harnessDir: fixture.harness });
    expect(state.data.workflows.some((entry) => entry.state.id === "iter-second")).toBe(false);
  });

  test("a deleted compass replays only the caller and identity the registration committed to", async () => {
    const fixture = await iterationFixture();
    const ctx = context(fixture.root, "iteration-session");
    await executeCommand("iteration.run", { compass: "iter-object-first", operation: "op-replay-caller", harness: fixture.harness }, ctx);
    rmSync(join(fixture.harness, fixture.compassRef));

    // see packages/engine/src/domains/workflow/execution-registration.ts - The registration fingerprint binds the
    // trusted caller session, so document absence removes document proof, never caller proof.
    const otherSession = await executeCommand("iteration.run", { compass: "iter-object-first", operation: "op-replay-caller", harness: fixture.harness }, context(fixture.root, "another-session"));
    expect(otherSession).toMatchObject({ status: "refused", code: "execution.operation-conflict" });

    const foreignIdentity = await executeCommand("iteration.run", { compass: "iter-object-first", operation: "op-replay-caller", harness: fixture.harness }, {
      ...ctx,
      executionIdentity: { source: "host", sessionId: "iteration-session", workflowId: "iter-foreign", role: "coordinator" },
    });
    expect(foreignIdentity).toMatchObject({ status: "usage", code: "command.invalid-input" });

    const replay = await executeCommand("iteration.run", { compass: "iter-object-first", operation: "op-replay-caller", harness: fixture.harness }, ctx);
    expect(replay).toMatchObject({ status: "ok", data: { operationId: "op-replay-caller", replayed: true, created: false } });
  });

  test("a repaired delivery anchor does not claim the registration's receipt and the original anchor still replays", async () => {
    const fixture = await iterationFixture();
    const ctx = context(fixture.root, "iteration-session");
    const operation = "op-replay-anchor-repair";
    await executeCommand("iteration.run", {
      compass: "iter-object-first", branchTargetIteration: "main", operation, harness: fixture.harness,
    }, ctx);
    await executeCommand("workflow.resume", { workflow: "iter-object-first", operation: "iteration-bind", harness: fixture.harness }, ctx);
    const repaired = await executeCommand("workflow.config", {
      workflow: "iter-object-first", branchTarget: "main-repaired", reason: "the recorded target was the wrong branch", harness: fixture.harness,
    }, ctx);
    expect(repaired).toMatchObject({ status: "ok" });
    rmSync(join(fixture.harness, fixture.compassRef));

    // see packages/engine/src/domains/workflow/execution-registration.ts - The receipt keeps the intent it was
    // committed under, so the repaired live anchor cannot stand in for the caller's original selection.
    const substituted = await executeCommand("iteration.run", {
      compass: "iter-object-first", branchTargetIteration: "main-repaired", operation, harness: fixture.harness,
    }, ctx);
    expect(substituted).toMatchObject({ status: "refused", code: "execution.operation-conflict" });

    const replay = await executeCommand("iteration.run", {
      compass: "iter-object-first", branchTargetIteration: "main", operation, harness: fixture.harness,
    }, ctx);
    expect(replay).toMatchObject({ status: "ok", data: { operationId: operation, replayed: true, created: false } });
  });

  test("a dangling alias refuses as present-but-unreadable and its deleted entry still replays", async () => {
    const fixture = await iterationFixture();
    const ctx = context(fixture.root, "iteration-session");
    const alias = join(fixture.harness, "compass-alias.md");
    symlinkSync(join(fixture.harness, fixture.compassRef), alias);
    const operation = "op-replay-compass-alias";
    const registered = await executeCommand("iteration.run", { compass: alias, operation, harness: fixture.harness }, ctx);
    expect(registered).toMatchObject({ status: "ok", data: { created: true } });
    rmSync(join(fixture.harness, fixture.compassRef));

    // see packages/engine/src/domains/workflow/plan-path.ts (planDocumentAbsent) - a dangling alias still has a
    // directory entry, so it is present-but-unreadable and never the deleted document a replay answers.
    const dangling = await executeCommand("iteration.run", { compass: alias, operation, harness: fixture.harness }, ctx);
    expect(dangling).toMatchObject({ status: "usage", code: "iteration.run.compass-not-found" });
    if (dangling.status !== "usage") throw new Error("unreachable");
    expect(dangling.message).toContain(`the compass target ${alias} exists but is not a readable file`);

    rmSync(alias);
    // see packages/engine/src/domains/workflow/execution-registration-request.ts - The identity keeps the caller's
    // compass spelling, so the now-absent alias still replays its own operation instead of comparing the alias name
    // against the canonical live pointer.
    const replay = await executeCommand("iteration.run", { compass: alias, operation, harness: fixture.harness }, ctx);
    expect(replay).toMatchObject({ status: "ok", data: { operationId: operation, replayed: true, created: false } });

    const otherReference = await executeCommand("iteration.run", { compass: "iter-object-first", operation, harness: fixture.harness }, ctx);
    expect(otherReference).toMatchObject({ status: "refused", code: "execution.operation-conflict" });
  });

  test("a repaired delivery base never stands in for the base the registration committed", async () => {
    const fixture = await iterationFixture();
    const ctx = context(fixture.root, "iteration-session");
    const operation = "op-replay-base-repair";
    // see packages/commands/src/families/workflow.impl.ts - The compass declares the base, so the caller supplies only the target.
    const registered = await executeCommand("iteration.run", {
      compass: "iter-object-first", branchTargetIteration: "main", operation, harness: fixture.harness,
    }, ctx);
    expect(registered).toMatchObject({ status: "ok", data: { created: true } });
    await executeCommand("workflow.resume", { workflow: "iter-object-first", operation: "iteration-bind", harness: fixture.harness }, ctx);
    const repaired = await executeCommand("workflow.config", {
      workflow: "iter-object-first", branchBase: "release-base", reason: "the recorded base was the wrong branch", harness: fixture.harness,
    }, ctx);
    expect(repaired).toMatchObject({ status: "ok" });
    rmSync(join(fixture.harness, fixture.compassRef));

    // see packages/engine/src/domains/workflow/execution-registration.ts - The receipt records the intent it was
    // committed under, so the omitted base replays the registration's own value, not the repaired live header.
    const replay = await executeCommand("iteration.run", {
      compass: "iter-object-first", branchTargetIteration: "main", operation, harness: fixture.harness,
    }, ctx);
    expect(replay).toMatchObject({ status: "ok", data: { operationId: operation, replayed: true, created: false } });
  });

  test("an alias shaped like another iteration's canonical compass path answers only its own registration", async () => {
    const fixture = await iterationFixture();
    const ctx = context(fixture.root, "iteration-session");
    const aliasDir = join(fixture.harness, "iterations", "iter-other-canonical");
    mkdirSync(aliasDir, { recursive: true });
    const alias = join(aliasDir, "delivery-compass.md");
    symlinkSync(join(fixture.harness, fixture.compassRef), alias);
    const operation = "op-replay-canonical-shaped-alias";
    const registered = await executeCommand("iteration.run", { compass: alias, operation, harness: fixture.harness }, ctx);
    expect(registered).toMatchObject({ status: "ok", data: { created: true } });
    rmSync(join(fixture.harness, fixture.compassRef));

    // see packages/engine/src/domains/workflow/plan-path.ts (planDocumentAbsent) - the dangling alias is present-but-unreadable, so it refuses instead of replaying.
    const dangling = await executeCommand("iteration.run", { compass: alias, operation, harness: fixture.harness }, ctx);
    expect(dangling).toMatchObject({ status: "usage", code: "iteration.run.compass-not-found" });

    rmSync(alias);
    // see packages/engine/src/domains/workflow/execution-registration.ts - The workflow id is the receipt's, never
    // the id the alias path happens to spell, so this retry replays its own registration.
    const replay = await executeCommand("iteration.run", { compass: alias, operation, harness: fixture.harness }, ctx);
    expect(replay).toMatchObject({
      status: "ok",
      data: { operationId: operation, iteration: "iter-object-first", replayed: true, created: false },
    });

    const unrelatedDir = join(fixture.harness, "iterations", "iter-unrelated");
    mkdirSync(unrelatedDir, { recursive: true });
    const unrelated = join(unrelatedDir, "delivery-compass.md");
    symlinkSync(join(fixture.harness, "iterations", "nowhere", "delivery-compass.md"), unrelated);
    const refused = await executeCommand("iteration.run", { compass: unrelated, operation, harness: fixture.harness }, ctx);
    expect(refused).toMatchObject({ status: "usage", code: "iteration.run.compass-not-found" });
    if (refused.status !== "usage") throw new Error("unreachable");
    expect(refused.message).toContain(`the compass target ${unrelated} exists but is not a readable file`);
  });

  test("a bare missing selector never replays a receipt committed under its own spelling for another iteration", async () => {
    const fixture = await iterationFixture();
    const ctx = context(fixture.root, "iteration-session");
    const rootSpelling = join(fixture.harness, "iter-foreign");
    // see packages/commands/src/families/iteration.ts - an explicit path is the caller's own document and may declare
    // any iteration, so the receipt keeps that root-level spelling.
    writeFileSync(rootSpelling, readFileSync(join(fixture.harness, fixture.compassRef), "utf8"));
    const operation = "op-replay-bare-foreign-id";
    const registered = await executeCommand("iteration.run", { compass: rootSpelling, operation, harness: fixture.harness }, ctx);
    expect(registered).toMatchObject({ status: "ok", data: { created: true, iteration: "iter-object-first" } });
    rmSync(rootSpelling);

    // see packages/commands/src/families/workflow.impl.ts - a bare id selects its own iteration, so the same spelling
    // must never answer with a receipt committed for a different workflow.
    const refused = await executeCommand("iteration.run", { compass: "iter-foreign", operation, harness: fixture.harness }, ctx);
    expect(refused).toMatchObject({ status: "refused", code: "execution.operation-conflict" });
  });

  test("a dangling compass selector refuses as present-but-unreadable instead of replaying", async () => {
    const fixture = await iterationFixture();
    const ctx = context(fixture.root, "iteration-session");
    const operation = "op-dangling-compass-selector";
    const registered = await executeCommand("iteration.run", { compass: "iter-object-first", operation, harness: fixture.harness }, ctx);
    expect(registered).toMatchObject({ status: "ok", data: { created: true } });
    rmSync(join(fixture.harness, fixture.compassRef));
    const selector = join(fixture.harness, "iter-object-first");
    symlinkSync(join(fixture.harness, "iterations", "gone", "delivery-compass.md"), selector);

    // see packages/engine/src/domains/workflow/plan-path.ts (planDocumentAbsent) - a dangling symlink still has a
    // directory entry, so the selector names a present target that is not a readable document; the committed
    // operation does not turn that into the deleted compass a replay may answer.
    const refused = await executeCommand("iteration.run", { compass: "iter-object-first", operation, harness: fixture.harness }, ctx);
    expect(refused).toMatchObject({ status: "usage", code: "iteration.run.compass-not-found" });
    if (refused.status !== "usage") throw new Error("unreachable");
    expect(refused.message).toContain(`the compass target ${selector} exists but is not a readable file`);

    rmSync(selector);
    const replay = await executeCommand("iteration.run", { compass: "iter-object-first", operation, harness: fixture.harness }, ctx);
    expect(replay).toMatchObject({ status: "ok", data: { operationId: operation, replayed: true, created: false } });
  });

  test("a changed readable sibling refuses a replay whose other row document is gone", async () => {
    const fixture = await iterationFixture();
    const ctx = context(fixture.root, "iteration-session");
    const operation = "op-replay-missing-row-sibling";
    const registered = await executeCommand("iteration.run", { compass: "iter-object-first", operation, harness: fixture.harness }, ctx);
    expect(registered).toMatchObject({ status: "ok", data: { created: true } });
    rmSync(join(fixture.harness, "plans", `${fixture.planA}.md`));
    writeFileSync(join(fixture.harness, "plans", `${fixture.planB}.md`), planFrontMatter(fixture.planB, "# A rewritten sibling title\n"));

    // see packages/commands/src/families/workflow.impl.ts - only the absent row's facts come from the retained
    // registration intent; the readable sibling still forms the request, so its changed title conflicts.
    const refused = await executeCommand("iteration.run", { compass: "iter-object-first", operation, harness: fixture.harness }, ctx);
    expect(refused).toMatchObject({ status: "refused", code: "execution.operation-conflict" });
  });

  test("a repaired live anchor never colours the diagnosis of the readable fact that changed", async () => {
    const fixture = await iterationFixture();
    const ctx = context(fixture.root, "iteration-session");
    const operation = "op-replay-repaired-diagnosis";
    const registered = await executeCommand("iteration.run", { compass: "iter-object-first", operation, harness: fixture.harness }, ctx);
    expect(registered).toMatchObject({ status: "ok", data: { created: true } });
    await executeCommand("workflow.resume", { workflow: "iter-object-first", operation: "iteration-bind", harness: fixture.harness }, ctx);
    const repaired = await executeCommand("workflow.config", {
      workflow: "iter-object-first", branchBase: "main-repaired", reason: "the recorded base was the wrong branch", harness: fixture.harness,
    }, ctx);
    expect(repaired).toMatchObject({ status: "ok" });
    rmSync(join(fixture.harness, "plans", `${fixture.planA}.md`));

    // see packages/commands/src/families/workflow.impl.ts - the repaired live base is not the registration's intent,
    // so the deleted row alone replays and the repair never becomes a fact the retry is judged against.
    const replay = await executeCommand("iteration.run", { compass: "iter-object-first", operation, harness: fixture.harness }, ctx);
    expect(replay).toMatchObject({ status: "ok", data: { operationId: operation, replayed: true } });

    const compassPath = join(fixture.harness, fixture.compassRef);
    const original = readFileSync(compassPath, "utf8");
    writeFileSync(compassPath, original.replace("target_branch: main", "target_branch: release"));
    const changedCompass = await executeCommand("iteration.run", { compass: "iter-object-first", operation, harness: fixture.harness }, ctx);
    // see packages/commands/src/families/workflow.impl.ts - the readable target broke the fingerprint; the
    // untouched live base is not a difference to report.
    expect(changedCompass).toMatchObject({ status: "refused", code: "execution.operation-conflict" });
    if (changedCompass.status !== "refused") throw new Error("unreachable");
    expect(changedCompass.message).toContain("branch target 'release', not 'main'");
    expect(changedCompass.message).not.toContain("main-repaired");

    writeFileSync(compassPath, original);
    writeFileSync(join(fixture.harness, "plans", `${fixture.planB}.md`), planFrontMatter(fixture.planB, "# A rewritten sibling title\n"));
    const changedRow = await executeCommand("iteration.run", { compass: "iter-object-first", operation, harness: fixture.harness }, ctx);
    expect(changedRow).toMatchObject({ status: "refused", code: "execution.operation-conflict" });
    if (changedRow.status !== "refused") throw new Error("unreachable");
    expect(changedRow.message).toContain(`plan row '${fixture.planB}' is committed with title`);
    expect(changedRow.message).not.toContain("main-repaired");
  });

  test("surfaces a genuine registration proof error on an omitted-ID retry", async () => {
    const fixture = await iterationFixture();
    const ctx = context(fixture.root, "iteration-session");
    const first = await executeCommand("iteration.run", { compass: "iter-object-first", harness: fixture.harness }, ctx);
    if (first.status !== "ok") throw new Error("unreachable");
    const registrationId = (first.data as { operationId: string }).operationId;
    rmSync(join(fixture.harness, "plans", `${fixture.planA}.md`));
    const refused = await executeCommand("iteration.run", { compass: "iter-object-first", harness: fixture.harness }, ctx);
    expect(refused).toMatchObject({ status: "refused", code: "plan-path.not-a-file" });
    const explicit = await executeCommand("iteration.run", { compass: "iter-object-first", operation: registrationId, harness: fixture.harness }, ctx);
    // see packages/commands/src/families/workflow.impl.ts (committedRegistrationReceipt) - one committed operation id is authoritative for one intent, so the explicit retry is answered by its receipt even after the plan document is deleted.
    expect(explicit).toMatchObject({ status: "ok", data: { operationId: registrationId, replayed: true } });
  });

  test("surfaces a registration-retry conflict instead of falling into the phase arm", async () => {
    const fixture = await iterationFixture();
    const ctx = context(fixture.root, "iteration-session");
    await executeCommand("iteration.run", { compass: "iter-object-first", operation: "op-replay", harness: fixture.harness }, ctx);
    const alternateRef = "iterations/iter-object-first/alternate-compass.md";
    mkdirSync(dirname(join(fixture.harness, alternateRef)), { recursive: true });
    writeFileSync(join(fixture.harness, alternateRef), readFileSync(join(fixture.harness, fixture.compassRef), "utf8"));
    const conflict = await executeCommand("iteration.run", { compass: alternateRef, operation: "op-replay", harness: fixture.harness }, ctx);
    expect(conflict).toMatchObject({ status: "refused", code: "execution.operation-conflict" });
  });

  test("authors blank-but-declared anchors and refuses non-string declarations", async () => {
    const fixture = await iterationFixture();
    const compassPath = join(fixture.harness, fixture.compassRef);
    const text = readFileSync(compassPath, "utf8")
      .replace("iteration_base_branch: main", "iteration_base_branch:")
      .replace("target_branch: main", "target_branch:");
    writeFileSync(compassPath, text);
    const registered = await executeCommand("iteration.run", {
      compass: "iter-object-first", branchBase: "release", branchTargetIteration: "main", harness: fixture.harness,
    }, context(fixture.root, "iteration-session"));
    expect(registered).toMatchObject({ status: "ok", data: { created: true } });
    expect(readFileSync(compassPath, "utf8")).toContain('iteration_base_branch: "release"');

    const other = await iterationFixture();
    const otherPath = join(other.harness, other.compassRef);
    writeFileSync(otherPath, readFileSync(otherPath, "utf8").replace("iteration_base_branch: main", "iteration_base_branch: [main]"));
    const refused = await executeCommand("iteration.run", { compass: "iter-object-first", branchBase: "release", harness: other.harness }, context(other.root, "iteration-session"));
    expect(refused).toMatchObject({ status: "refused", code: "iteration.run.invalid-compass" });

    const invalidStatus = await iterationFixture();
    const invalidStatusPath = join(invalidStatus.harness, invalidStatus.compassRef);
    writeFileSync(invalidStatusPath, readFileSync(invalidStatusPath, "utf8").replace("status: active", "status: bogus"));
    const statusRefused = await executeCommand("iteration.run", { compass: "iter-object-first", harness: invalidStatus.harness }, context(invalidStatus.root, "iteration-session"));
    expect(statusRefused).toMatchObject({ status: "refused", code: "iteration.run.invalid-compass" });
    if (statusRefused.status !== "ok") {
      expect(statusRefused.details?.recovery).toContain("iteration_id, status, iteration_base_branch, target_branch");
      expect(statusRefused.details?.recovery).not.toContain("start_date");
    }

    const policyFixture = await iterationFixture();
    const policyPath = join(policyFixture.harness, policyFixture.compassRef);
    writeFileSync(policyPath, readFileSync(policyPath, "utf8").replace("pr_merge_policy: reviewed-auto", "pr_merge_policy: [reviewed-auto]"));
    const beforePolicy = readFileSync(policyPath, "utf8");
    const policyRefused = await executeCommand("iteration.run", { compass: "iter-object-first", mergePolicy: "reviewed-auto", harness: policyFixture.harness }, context(policyFixture.root, "iteration-session"));
    expect(policyRefused).toMatchObject({ status: "refused", code: "iteration.run.invalid-compass" });
    expect(readFileSync(policyPath, "utf8")).toBe(beforePolicy);
  });

  test("reports the wrong kind before a missing compass on a colliding plan workflow id", async () => {
    const fixture = await iterationFixture();
    const ctx = context(fixture.root, "iteration-session");
    writeFileSync(join(fixture.harness, "plans", "iter-object-first.md"), planFrontMatter("iter-object-first", "# Colliding plan\n"));
    const registered = await executeCommand("plan.run", {
      planFile: join(fixture.harness, "plans", "iter-object-first.md"),
      deliveryKind: "verification/report-only", completionPolicy: "report: plans/plan-anchor-report.md", harness: fixture.harness,
    } as never, ctx);
    expect(registered).toMatchObject({ status: "ok" });
    const refused = await executeCommand("iteration.run", { compass: "iter-object-first", operation: "op-wrong-kind", harness: fixture.harness }, ctx);
    expect(refused).toMatchObject({ status: "refused", code: "iteration.wrong-kind" });
  });

  test("refuses a sibling action's field before any execution", async () => {
    const fixture = await iterationFixture();
    const sibling = await executeCommand("iteration.run", {
      compass: "iter-object-first", iteration: "iter-object-first", harness: fixture.harness,
    }, context(fixture.root, "iteration-session"));
    expect(sibling).toMatchObject({ status: "usage", code: "command.invalid-input" });
    const state = await readExecutionState({ harnessDir: fixture.harness });
    expect(state.data.workflows).toHaveLength(0);
  });
});

function addReviewedPlans(fixture: { harness: string; compassRef: string }, planIds: readonly string[]): void {
  const compassPath = join(fixture.harness, fixture.compassRef);
  const text = readFileSync(compassPath, "utf8");
  const declared = /^plans: \[(.*)\]$/m.exec(text)?.[1]?.split(",").map((entry) => entry.trim()).filter((entry) => entry !== "") ?? [];
  for (const planId of planIds) writeFileSync(join(fixture.harness, "plans", `${planId}.md`), planFrontMatter(planId, `# ${planId}\n`));
  writeFileSync(compassPath, text.replace(/^plans: \[.*\]$/m, `plans: [${[...declared, ...planIds].join(", ")}]`));
}

describe("iteration.run: reviewed plan-row reconciliation", () => {
  const REGISTERED_EXTRAS = ["plan-iteration-c", "plan-iteration-d"];
  const APPENDED = ["plan-iteration-e", "plan-iteration-f"];

  async function registeredIteration(fixture: { root: string; harness: string }, ctx: InvocationContext, operation: string): Promise<void> {
    const registered = await executeCommand("iteration.run", { compass: "iter-object-first", operation, harness: fixture.harness }, ctx);
    expect(registered).toMatchObject({ status: "ok", data: { created: true } });
    await executeCommand("workflow.resume", { workflow: "iter-object-first", operation: `${operation}-bind`, harness: fixture.harness }, ctx);
  }

  test("grows four registered rows to six before the gate, appends them Todo and replays without duplication", async () => {
    const fixture = await iterationFixture(REGISTERED_EXTRAS);
    const ctx = context(fixture.root, "iteration-session");
    await registeredIteration(fixture, ctx, "op-register");
    const before = await activeWorkflowState(fixture.harness, "iter-object-first");
    expect(before.plans.map(({ plan }) => plan.id)).toEqual([fixture.planA, fixture.planB, ...REGISTERED_EXTRAS]);

    addReviewedPlans(fixture, APPENDED);
    const beforeGate = await evaluateRegisteredPhaseGate(fixture.harness, "iter-object-first");
    if (!beforeGate.ok) throw new Error("fixture: the gate could not be evaluated");
    expect(beforeGate.facts.gate.entry.violations.filter((entry) => entry.code === "PLAN_NOT_IN_STATUS")).toHaveLength(APPENDED.length);

    const grown = await executeCommand("iteration.run", { compass: "iter-object-first", operation: "op-grow", harness: fixture.harness }, ctx);
    expect(grown).toMatchObject({ status: "ok", data: { rowsAdded: APPENDED } });

    const after = await activeWorkflowState(fixture.harness, "iter-object-first");
    expect(after.plans.map(({ plan }) => plan.id)).toEqual([fixture.planA, fixture.planB, ...REGISTERED_EXTRAS, ...APPENDED]);
    expect(after.plans.slice(2 + REGISTERED_EXTRAS.length).map(({ plan }) => plan.status)).toEqual(["Todo", "Todo"]);
    const store = await openStore({ harnessDir: fixture.harness }, "read");
    try {
      const pins = store.db
        .prepare("select plan_id from execution_inputs where workflow_id = ? order by plan_id")
        .all("iter-object-first") as Array<{ plan_id: string }>;
      expect(pins.map((row) => row.plan_id)).toEqual([fixture.planA, fixture.planB, ...REGISTERED_EXTRAS, ...APPENDED].sort());
    } finally {
      store.close();
    }
    const afterGate = await evaluateRegisteredPhaseGate(fixture.harness, "iter-object-first");
    if (!afterGate.ok) throw new Error("fixture: the gate could not be evaluated");
    expect(afterGate.facts.gate.entry.violations.map((entry) => entry.code)).not.toContain("PLAN_NOT_IN_STATUS");
    const verdict = await executeCommand("iteration.next", { iteration: "iter-object-first", harness: fixture.harness }, context(fixture.root));
    if (verdict.status !== "ok") throw new Error(`fixture: iteration next failed: ${JSON.stringify(verdict)}`);
    expect(JSON.stringify(verdict.data)).not.toContain("PLAN_NOT_IN_STATUS");

    const retry = await executeCommand("iteration.run", { compass: "iter-object-first", operation: "op-grow", harness: fixture.harness }, ctx);
    expect(retry).toMatchObject({ status: "ok", data: { rowsAdded: [] } });
    const replayed = await activeWorkflowState(fixture.harness, "iter-object-first");
    expect(replayed.plans).toHaveLength(6);
  });

  test("a committed --operation refuses a grown plan set instead of appending under a reused id", async () => {
    const fixture = await iterationFixture(REGISTERED_EXTRAS);
    const ctx = context(fixture.root, "iteration-session");
    await registeredIteration(fixture, ctx, "op-committed");
    const phased = await executeCommand("iteration.run", { compass: "iter-object-first", operation: "op-phase-first", harness: fixture.harness }, ctx);
    expect(phased).toMatchObject({ status: "ok", data: { transition: "phase-2-execute", applied: true } });
    addReviewedPlans(fixture, APPENDED);
    const reusedPhase = await executeCommand("iteration.run", { compass: "iter-object-first", operation: "op-phase-first", harness: fixture.harness }, ctx);
    expect(reusedPhase).toMatchObject({ status: "refused", code: "execution.operation-conflict" });
    const reusedRegistration = await executeCommand("iteration.run", { compass: "iter-object-first", operation: "op-committed", harness: fixture.harness }, ctx);
    expect(reusedRegistration).toMatchObject({ status: "refused", code: "execution.operation-conflict" });
    const after = await activeWorkflowState(fixture.harness, "iter-object-first");
    expect(after.plans).toHaveLength(4);
  });

  test("reconciling in phase-2-execute adds rows as a no-op, and a second growth under the same --operation conflicts", async () => {
    const fixture = await iterationFixture(REGISTERED_EXTRAS);
    const ctx = context(fixture.root, "iteration-session");
    await registeredIteration(fixture, ctx, "op-noop");
    const phased = await executeCommand("iteration.run", { compass: "iter-object-first", operation: "op-noop-phase", harness: fixture.harness }, ctx);
    expect(phased).toMatchObject({ status: "ok", data: { transition: "phase-2-execute", applied: true } });

    addReviewedPlans(fixture, APPENDED);
    const reconciled = await executeCommand("iteration.run", { compass: "iter-object-first", operation: "op-noop-reconcile", harness: fixture.harness }, ctx);
    expect(reconciled).toMatchObject({ status: "ok", data: { applied: false, phase: "phase-2-execute", rowsAdded: APPENDED } });

    // see packages/commands/src/families/workflow.impl.ts - the append id is derived from (workflow, --operation), so the same --operation with
    // a changed row set is a changed intent and conflicts instead of appending twice.
    addReviewedPlans(fixture, ["plan-iteration-g", "plan-iteration-h"]);
    const conflicted = await executeCommand("iteration.run", { compass: "iter-object-first", operation: "op-noop-reconcile", harness: fixture.harness }, ctx);
    expect(conflicted).toMatchObject({ status: "refused", code: "execution.operation-conflict" });
    const after = await activeWorkflowState(fixture.harness, "iter-object-first");
    expect(after.plans.map(({ plan }) => plan.id)).toEqual([fixture.planA, fixture.planB, ...REGISTERED_EXTRAS, ...APPENDED]);
  });

  test("an unchanged row set is a no-op that adds nothing", async () => {
    const fixture = await iterationFixture(REGISTERED_EXTRAS);
    const ctx = context(fixture.root, "iteration-session");
    await registeredIteration(fixture, ctx, "op-unchanged");
    const before = await activeWorkflowState(fixture.harness, "iter-object-first");
    const unchanged = await executeCommand("iteration.run", { compass: "iter-object-first", operation: "op-unchanged-run", harness: fixture.harness }, ctx);
    expect(unchanged).toMatchObject({ status: "ok", data: { rowsAdded: [] } });
    const after = await activeWorkflowState(fixture.harness, "iter-object-first");
    expect(after.plans).toHaveLength(before.plans.length);
  });

  test("a blocked gate after the append discloses the rows it kept", async () => {
    const fixture = await iterationFixture(REGISTERED_EXTRAS);
    const ctx = context(fixture.root, "iteration-session");
    await registeredIteration(fixture, ctx, "op-blocked");
    addReviewedPlans(fixture, APPENDED);
    // see packages/commands/src/families/coordination-checks.impl.ts — an unreadable `## Plans` header makes the gate prove nothing at all.
    const compassPath = join(fixture.harness, fixture.compassRef);
    writeFileSync(compassPath, readFileSync(compassPath, "utf8").replace(/## Plans[\s\S]*$/, "## Plans\n\n| plan_id |\n"));
    const refused = await executeCommand("iteration.run", { compass: "iter-object-first", operation: "op-blocked-grow", harness: fixture.harness }, ctx);
    expect(refused).toMatchObject({ status: "refused", details: { rowsAdded: APPENDED } });
    const after = await activeWorkflowState(fixture.harness, "iter-object-first");
    expect(after.plans.map(({ plan }) => plan.id)).toEqual([fixture.planA, fixture.planB, ...REGISTERED_EXTRAS, ...APPENDED]);
    expect(after.state.phase).toBe("phase-1-prepare");
  });

  test("a compass that is not the registered document cannot reconcile rows", async () => {
    const fixture = await iterationFixture(REGISTERED_EXTRAS);
    const ctx = context(fixture.root, "iteration-session");
    await registeredIteration(fixture, ctx, "op-copy");
    addReviewedPlans(fixture, APPENDED);
    const copy = join(fixture.harness, "iterations", "iter-object-first", "other-compass.md");
    writeFileSync(copy, readFileSync(join(fixture.harness, fixture.compassRef), "utf8"));
    const refused = await executeCommand("iteration.run", { compass: copy, operation: "op-copy-run", harness: fixture.harness }, ctx);
    expect(refused).toMatchObject({ status: "refused", code: "coordination.scope-mismatch" });
    expect((await activeWorkflowState(fixture.harness, "iter-object-first")).plans).toHaveLength(4);
  });

  test("a compass row with no plan document refuses and appends nothing", async () => {
    const fixture = await iterationFixture(REGISTERED_EXTRAS);
    const ctx = context(fixture.root, "iteration-session");
    await registeredIteration(fixture, ctx, "op-missing");
    const compassPath = join(fixture.harness, fixture.compassRef);
    writeFileSync(compassPath, readFileSync(compassPath, "utf8").replace(/^plans: \[.*\]$/m, `plans: [${[fixture.planA, fixture.planB, ...REGISTERED_EXTRAS, ...APPENDED].join(", ")}]`));
    const refused = await executeCommand("iteration.run", { compass: "iter-object-first", operation: "op-missing-run", harness: fixture.harness }, ctx);
    expect(refused).toMatchObject({ status: "refused", code: "plan-path.not-a-file" });
    expect((await activeWorkflowState(fixture.harness, "iter-object-first")).plans).toHaveLength(4);
  });

});

describe("iteration.status / iteration.next / iteration.push-check", () => {
  test("reads the authored and execution projections without writing or publishing a token", async () => {
    const fixture = await iterationFixture();
    const ctx = context(fixture.root, "iteration-session");
    const registered = await executeCommand("iteration.run", { compass: "iter-object-first", harness: fixture.harness }, ctx);
    if (registered.status !== "ok") throw new Error(`fixture: run failed: ${JSON.stringify(registered)}`);
    const before = await activeWorkflowState(fixture.harness, "iter-object-first");

    const status = await executeCommand("iteration.status", { iteration: "iter-object-first", harness: fixture.harness }, context(fixture.root));
    expect(status).toMatchObject({
      status: "ok",
      data: {
        iteration: "iter-object-first",
        authored: { status: "active", plans: [fixture.planA, fixture.planB] },
        execution: { status: "running", phase: "phase-1-prepare" },
        plans: expect.arrayContaining([expect.objectContaining({ id: fixture.planA, status: "Todo" })]),
      },
    });
    if (status.status !== "ok") throw new Error("unreachable");
    expect(JSON.stringify(status.data)).not.toContain("Token");

    const next = await executeCommand("iteration.next", { iteration: "iter-object-first", harness: fixture.harness }, context(fixture.root));
    expect(next).toMatchObject({
      status: "ok",
      data: { iteration: "iter-object-first", transition: "phase-2-execute", gate: { transition: "phase-2-execute" } },
    });
    if (next.status !== "ok") throw new Error("unreachable");
    expect(next.next?.[0]?.slice(0, 5)).toEqual(["mstar", "iteration", "run", "--compass", join(fixture.harness, fixture.compassRef)]);
    expect(next.next?.[0]).toContain("--operation");

    const allowed = await executeCommand("iteration.push-check", { iteration: "iter-object-first" }, context(fixture.root));
    expect(allowed).toMatchObject({ status: "ok", data: { iteration: "iter-object-first", allowed: true, blockers: [] } });
    const blocked = await executeCommand("iteration.push-check", { iteration: "iter-object-first", ciRunning: true }, context(fixture.root));
    expect(blocked).toMatchObject({ status: "refused", details: { iteration: "iter-object-first" } });

    const after = await activeWorkflowState(fixture.harness, "iter-object-first");
    expect(after.workflowToken).toBe(before.workflowToken);
  });

  test("--pr scans PR commits through effects.spawn without changing the iteration", async () => {
    const fixture = await iterationFixture();
    const ctx = context(fixture.root, "iteration-session");
    const registered = await executeCommand("iteration.run", { compass: "iter-object-first", harness: fixture.harness }, ctx);
    if (registered.status !== "ok") throw new Error(`fixture: run failed: ${JSON.stringify(registered)}`);
    const before = await activeWorkflowState(fixture.harness, "iter-object-first");
    const view = { url: "https://github.com/acme/widget/pull/7", headRefOid: "bbbbbbb" };
    const commits = [{ sha: "aaaaaaa" }, { sha: "bbbbbbb" }];
    const checks: Record<string, Array<{ name: string; status: string }>> = {
      aaaaaaa: [{ name: "mstar-inspector review", status: "in_progress" }],
      bbbbbbb: [{ name: "mstar-inspector test", status: "queued" }],
    };
    const gh = async (request: { argv: readonly string[] }) => {
      const argv = request.argv;
      const endpoint = typeof argv[2] === "string" ? argv[2] : "";
      const body = argv[1] === "pr" && argv[2] === "view"
        ? view
        : endpoint.includes("/pulls/7/commits?")
          ? commits
          : checks[/\/commits\/([^/]+)\/check-runs\?/.exec(endpoint)?.[1] ?? ""] ?? [];
      return { exitCode: 0, signal: null, stdout: JSON.stringify(body), stderr: "" };
    };
    const refused = await executeCommand("iteration.push-check", { iteration: "iter-object-first", pr: 7 }, context(fixture.root, "iteration-session", gh));
    expect(refused).toMatchObject({
      status: "refused", code: "iteration.push-check.inspector-active", exitCode: 1,
      details: {
        iteration: "iter-object-first", pr: 7,
        blockers: [
          { sha: "aaaaaaa", name: "mstar-inspector review", status: "in_progress" },
          { sha: "bbbbbbb", name: "mstar-inspector test", status: "queued" },
        ],
      },
    });
    const afterRefusal = await activeWorkflowState(fixture.harness, "iter-object-first");
    expect(afterRefusal.workflowToken).toBe(before.workflowToken);

    checks.aaaaaaa![0]!.status = "completed";
    checks.bbbbbbb![0]!.status = "completed";
    const allowed = await executeCommand("iteration.push-check", { iteration: "iter-object-first", pr: 7 }, context(fixture.root, "iteration-session", gh));
    expect(allowed).toMatchObject({
      status: "ok",
      data: { iteration: "iter-object-first", allowed: true, blockers: [], pr: 7, scannedCommits: 2 },
    });
    if (allowed.status === "ok") {
      expect(Object.keys(allowed.data as Record<string, unknown>).sort()).toEqual(["allowed", "blockers", "iteration", "pr", "scannedCommits"]);
    }
    const after = await activeWorkflowState(fixture.harness, "iter-object-first");
    expect(after.workflowToken).toBe(before.workflowToken);
  });

  test("iteration.push-check ok and refused outcomes carry navigation", async () => {
    const spawn = async () => ({ exitCode: 0, signal: null, stdout: "", stderr: "" });
    const ok = await executeCommand("iteration.push-check", { iteration: "i1" }, context(process.cwd(), undefined, spawn));
    expect(ok.status).toBe("ok");
    assertClassifiedEnvelope(ok);
    const refused = await executeCommand("iteration.push-check", { iteration: "i1", ciRunning: true }, context(process.cwd(), undefined, spawn));
    expect(refused.status).toBe("refused");
    assertClassifiedEnvelope(refused);
  });

  test("iteration.push-check publishes the optional positive-integer pr input", () => {
    const definition = getCommandDefinitions().find((entry) => entry.id === "iteration.push-check");
    if (definition === undefined) throw new Error("iteration.push-check is not published");
    expect(definition.effects).toEqual(["read", "validate", "process"]);
    expect(definition.cli.options).toContainEqual(
      expect.objectContaining({ key: "pr", flags: "--pr <n>", required: false, help: expect.any(String) }),
    );
    const prOption = definition.cli.options.find((entry) => entry.key === "pr");
    expect(prOption?.help?.trim().length).toBeGreaterThan(0);
    expect(prOption?.help).not.toBe("pr");
    expect(definition.input.safeParse({ iteration: "i1", pr: 7 }).success).toBe(true);
    expect(definition.input.safeParse({ iteration: "i1", pr: 0 }).success).toBe(false);
    expect(definition.input.safeParse({ iteration: "i1", pr: 1.5 }).success).toBe(false);
    const prRequirements = definition.requirements?.filter((entry) => entry.name === "pr") ?? [];
    expect(prRequirements.map((entry) => entry.route).sort()).toEqual(["cli", "mcp"]);
    expect(prRequirements.every((entry) => entry.ownership === "caller" && entry.required === false)).toBe(true);
    expect(definition.description).toContain("with --pr");
  });

  test("iteration.push-check --pr refusals carry navigation", async () => {
    const activeGh = async (request: { argv: readonly string[] }) => {
      const endpoint = typeof request.argv[2] === "string" ? request.argv[2] : "";
      const body = request.argv[1] === "pr" && request.argv[2] === "view"
        ? { url: "https://github.com/acme/widget/pull/7", headRefOid: "bbbbbbb" }
        : endpoint.includes("/pulls/7/commits?")
          ? [{ sha: "bbbbbbb" }]
          : [{ name: "mstar-inspector review", status: "in_progress" }];
      return { exitCode: 0, signal: null, stdout: JSON.stringify(body), stderr: "" };
    };
    const active = await executeCommand("iteration.push-check", { iteration: "i1", pr: 7 }, context(process.cwd(), undefined, activeGh));
    expect(active).toMatchObject({ status: "refused", code: "iteration.push-check.inspector-active" });
    assertClassifiedEnvelope(active);
    const unreadable = await executeCommand(
      "iteration.push-check",
      { iteration: "i1", pr: 7 },
      context(process.cwd(), undefined, async () => { throw Object.assign(new Error("spawn gh ENOENT"), { name: "ENOENT" }); }),
    );
    expect(unreadable).toMatchObject({ status: "refused", code: "iteration.push-check.pr-unreadable" });
    assertClassifiedEnvelope(unreadable);
  });

  test("publishes a fresh operation id in the Phase-2 entry argv that actually transitions", async () => {
    const fixture = await iterationFixture();
    const ctx = context(fixture.root, "iteration-session");
    await executeCommand("iteration.run", { compass: "iter-object-first", harness: fixture.harness }, ctx);
    await executeCommand("workflow.resume", { workflow: "iter-object-first", operation: "iteration-bind", harness: fixture.harness }, ctx);
    const first = await executeCommand("iteration.next", { iteration: "iter-object-first", harness: fixture.harness }, context(fixture.root));
    if (first.status !== "ok") throw new Error("unreachable");
    const argv = first.next?.[0] ?? [];
    const at = argv.indexOf("--operation");
    const operation = at >= 0 ? argv[at + 1] : undefined;
    expect(operation).toEqual(expect.stringMatching(/^[0-9a-f-]{36}$/));
    const second = await executeCommand("iteration.next", { iteration: "iter-object-first", harness: fixture.harness }, context(fixture.root));
    if (second.status !== "ok") throw new Error("unreachable");
    const secondOperation = second.next?.[0]?.[(second.next?.[0] ?? []).indexOf("--operation") + 1];
    expect(secondOperation).not.toBe(operation);
    const applied = await executeCommand("iteration.run", { compass: "iter-object-first", operation, harness: fixture.harness }, ctx);
    expect(applied).toMatchObject({ status: "ok", data: { transition: "phase-2-execute", applied: true } });
    const omittedAfter = await executeCommand("iteration.run", { compass: "iter-object-first", harness: fixture.harness }, ctx);
    expect(omittedAfter).toMatchObject({ status: "usage", code: "iteration.run.operation-required" });
  });

  test("surfaces a broken registered compass instead of reporting an absent one", async () => {
    const fixture = await iterationFixture();
    const ctx = context(fixture.root, "iteration-session");
    const registered = await executeCommand("iteration.run", { compass: "iter-object-first", harness: fixture.harness }, ctx);
    if (registered.status !== "ok") throw new Error(`fixture: run failed: ${JSON.stringify(registered)}`);
    rmSync(join(fixture.harness, fixture.compassRef));
    const status = await executeCommand("iteration.status", { iteration: "iter-object-first", harness: fixture.harness }, context(fixture.root));
    expect(status).toMatchObject({ status: "ok", data: { authored: null, authoredError: { code: "iteration.status.compass-unreadable" } } });
  });

  test("refuses an unknown iteration instead of selecting another one", async () => {
    const fixture = await iterationFixture();
    const status = await executeCommand("iteration.status", { iteration: "iter-absent", harness: fixture.harness }, context(fixture.root));
    expect(status).toMatchObject({ status: "refused", code: "iteration.status.not-active" });
    const next = await executeCommand("iteration.next", { iteration: "iter-absent", harness: fixture.harness }, context(fixture.root));
    expect(next).toMatchObject({ status: "refused", code: "iteration.next.not-active" });
  });
});

async function worktreeWorld(): Promise<{ root: string; harness: string; worktree: string; ctx: InvocationContext }> {
  const root = mkdtempSync(join(tmpdir(), "worktree-register-"));
  roots.push(root);
  git(root, "init", "-q", "-b", "main");
  git(root, "-c", "user.email=t@t", "-c", "user.name=t", "commit", "-q", "--allow-empty", "-m", "init");
  writeFileSync(join(root, ".mstarc"), `[collaboration]\nmode=local\nrepo_id=fixture-${root.toLowerCase().replace(/[^a-z0-9._-]+/g, "-").slice(-110)}\n`);
  const harness = join(root, ".mstar");
  mkdirSync(join(harness, "plans"), { recursive: true });
  writeFileSync(join(harness, "plans", "plan-wt.md"), planFrontMatter("plan-wt", "# Worktree plan\n"));
  (await initializeStore({ harnessDir: harness })).close();
  await ensureCollaborationAuthority({ harnessDir: harness });
  const worktree = join(root, "review-checkout");
  git(root, "worktree", "add", "-q", "--detach", worktree, "main");
  const ctx = context(root, "worktree-session");
  const registered = await executeCommand("plan.run", {
    planFile: join(harness, "plans", "plan-wt.md"),
    deliveryKind: "development", branchBase: "main", branchWork: "feature/worktree", branchTarget: "main", harness,
  } as never, ctx);
  expect(registered).toMatchObject({ status: "ok" });
  const bound = await executeCommand("workflow.resume", { workflow: "plan-wt", operation: "wt-bind", harness }, ctx);
  expect(bound).toMatchObject({ status: "ok" });
  return { root, harness, worktree, ctx };
}

describe("worktree.register", () => {
  test("records one operation checkout without creating or deleting a worktree, and replays", async () => {
    const { root, harness, worktree, ctx } = await worktreeWorld();

    const checkoutsBefore = execFileSync("git", ["worktree", "list", "--porcelain"], { cwd: root, encoding: "utf8" }).trim().split("\n").filter((line: string) => line.startsWith("worktree ")).length;
    const record = { workflow: "plan-wt", path: worktree, reason: "review checkout", purpose: "review", harness };
    const first = await executeCommand("worktree.register", record, ctx);
    expect(first).toMatchObject({ status: "ok" });
    const beforeSecond = await activeWorkflowState(harness, "plan-wt");
    const second = await executeCommand("worktree.register", { ...record, status: "active" }, ctx);
    expect(second).toMatchObject({ status: "ok", data: { operationId: first.status === "ok" ? (first.data as { operationId: string }).operationId : undefined, replayed: true } });
    const afterSecond = await activeWorkflowState(harness, "plan-wt");
    expect(afterSecond.workflowToken).toBe(beforeSecond.workflowToken);
    if (second.status !== "ok") throw new Error("unreachable");
    expect(second.next).toBeUndefined();
    expect(JSON.stringify(second.data)).not.toContain("token");
    expect(JSON.stringify(second.data)).not.toContain("root");

    const after = await activeWorkflowState(harness, "plan-wt");
    const checkouts = (after.state.operation_checkouts ?? []) as Array<{ path: string; state: string }>;
    expect(checkouts.filter((entry) => entry.path === realpathSync(worktree) && entry.state === "active")).toHaveLength(1);
    const checkoutsAfter = execFileSync("git", ["worktree", "list", "--porcelain"], { cwd: root, encoding: "utf8" }).trim().split("\n").filter((line: string) => line.startsWith("worktree ")).length;
    expect(checkoutsAfter).toBe(checkoutsBefore);
    expect(statSync(worktree).isDirectory()).toBe(true);
  });

  test("replays the retained workflow checkout through the new entry with the same intent", async () => {
    const { harness, worktree, ctx } = await worktreeWorld();
    const retained = await executeCommand("worktree.register", {
      workflow: "plan-wt", path: worktree, purpose: "review", reason: "review checkout", harness,
    }, ctx);
    expect(retained).toMatchObject({ status: "ok" });
    if (retained.status !== "ok") throw new Error("unreachable");
    const operationId = (retained.data as { operationId: string }).operationId;
    const shared = await executeCommand("worktree.register", {
      workflow: "plan-wt", path: worktree, purpose: "review", reason: "review checkout", harness,
    }, ctx);
    expect(shared).toMatchObject({ status: "ok", data: { operationId, replayed: true } });
  });

  test("registers the delivery checkout and emits a runnable workflow-level entry check", async () => {
    const { harness, worktree, ctx } = await worktreeWorld();
    const registered = await executeCommand("worktree.register", {
      workflow: "plan-wt", path: worktree, delivery: true, reason: "delivery checkout under test", harness,
    }, ctx);
    expect(registered).toMatchObject({ status: "ok" });
    expect(registered.next?.[0]).toEqual(["mstar", "worktree", "verify", "--workflow", "plan-wt", "--entry", "--harness", harness]);
    const checked = await executeCommand("worktree.verify", { workflow: "plan-wt", entry: true, harness }, ctx);
    expect(checked).toMatchObject({ status: "ok" });
    const firstExplicit = await executeCommand("worktree.register", {
      workflow: "plan-wt", path: worktree, delivery: true, reason: "first justification", operation: "op-delivery", harness,
    }, ctx);
    expect(firstExplicit).toMatchObject({ status: "ok" });
    const changedReason = await executeCommand("worktree.register", {
      workflow: "plan-wt", path: worktree, delivery: true, reason: "changed justification", operation: "op-delivery", harness,
    }, ctx);
    expect(changedReason).toMatchObject({ status: "refused", code: "execution.operation-conflict" });
    const retained = await executeCommand("worktree.register", {
      workflow: "plan-wt", path: worktree, delivery: true, reason: "delivery checkout under test", harness,
    }, ctx);
    expect(retained).toMatchObject({ status: "ok" });
    if (retained.status !== "ok" || registered.status !== "ok") throw new Error("unreachable");
    expect((retained.data as { operationId: string }).operationId).toBe((registered.data as { operationId: string }).operationId);
    const shared = await executeCommand("worktree.register", {
      workflow: "plan-wt", path: worktree, delivery: true, reason: "delivery checkout under test", harness,
    }, ctx);
    expect(shared).toMatchObject({ status: "ok", data: { replayed: true } });
  });

  test("refuses a relationship-marked CLI leaf before session.run can spawn", async () => {
    const { harness, ctx } = await worktreeWorld();
    const refused = await executeCommand("session.run", {
      workflow: "plan-wt", argv: ["true"], harness,
    }, { ...ctx, leafSeat: true });
    expect(refused).toMatchObject({ status: "refused", code: "session.run.leaf-seat" });
  });

  test("refuses a standalone workflow id on the iteration reads", async () => {
    const { harness } = await worktreeWorld();
    const status = await executeCommand("iteration.status", { iteration: "plan-wt", harness }, context(process.cwd()));
    expect(status).toMatchObject({ status: "refused", code: "iteration.status.wrong-kind" });
    const next = await executeCommand("iteration.next", { iteration: "plan-wt", harness }, context(process.cwd()));
    expect(next).toMatchObject({ status: "refused", code: "iteration.next.wrong-kind" });
  });

  test("refuses both modes at once and the unselected mode's fields before any write", async () => {
    const fixture = await iterationFixture();
    const record = { workflow: "wf-absent", path: join(fixture.root, "checkout"), reason: "mode conflict", harness: fixture.harness };
    const both = await executeCommand("worktree.register", { ...record, delivery: true, purpose: "review" }, context(fixture.root, "worktree-session"));
    expect(both).toMatchObject({ status: "usage", code: "command.invalid-input" });
    const statusOnly = await executeCommand("worktree.register", { ...record, delivery: true, status: "active" }, context(fixture.root, "worktree-session"));
    expect(statusOnly).toMatchObject({ status: "usage", code: "command.invalid-input" });
    const neither = await executeCommand("worktree.register", record, context(fixture.root, "worktree-session"));
    expect(neither).toMatchObject({ status: "usage", code: "command.invalid-input" });
    const state = await readExecutionState({ harnessDir: fixture.harness });
    expect(state.data.workflows).toHaveLength(0);
  });
});

describe("workflow.delivery-snapshot", () => {
  /** see docs/specs/architecture/store-authority.md - the registered iteration plus a real delivery line: s1 accepted, s2 reviewed, s3 the current tip. */
  async function snapshotWorld(): Promise<{
    root: string;
    harness: string;
    accepted: string;
    reviewed: string;
    tip: string;
    base: string;
  }> {
    const fixture = await iterationFixture();
    const ctx = context(fixture.root, "snapshot-session");
    const registered = await executeCommand("iteration.run", { compass: "iter-object-first", harness: fixture.harness }, ctx);
    if (registered.status !== "ok") throw new Error(`fixture: iteration registration failed: ${JSON.stringify(registered)}`);
    const bound = await executeCommand("workflow.resume", { workflow: "iter-object-first", operation: "snapshot-bind", harness: fixture.harness }, ctx);
    if (bound.status !== "ok") throw new Error(`fixture: coordinator bind failed: ${JSON.stringify(bound)}`);
    const workflow = "iter-object-first";
    const ref = (layer: string): string => `iteration-stack/${workflow}/${layer}`;
    const base = git(fixture.root, "rev-parse", "HEAD").trim();
    const delivery = join(fixture.root, "wt-snapshot");
    git(fixture.root, "worktree", "add", "-q", "--detach", delivery);
    const commit = (message: string, text: string): string => {
      writeFileSync(join(delivery, "layer.txt"), text);
      git(delivery, "add", "-A");
      git(delivery, "-c", "user.email=t@t", "-c", "user.name=t", "commit", "-q", "-m", message);
      return git(delivery, "rev-parse", "HEAD").trim();
    };
    const publish = (layer: string, sha: string): void => {
      git(fixture.root, "update-ref", `refs/heads/${ref(layer)}`, sha);
      git(fixture.root, "-c", "user.email=t@t", "-c", "user.name=t", "merge", "-q", "--no-ff", "-m", `land ${layer}`, ref(layer));
    };
    const accepted = commit("layer one", "one\n");
    publish("s1", accepted);
    const reviewed = commit("layer two", "two\n");
    publish("s2", reviewed);
    git(delivery, "-c", "user.email=t@t", "-c", "user.name=t", "commit", "-q", "--allow-empty", "-m", "close successor");
    const tip = git(delivery, "rev-parse", "HEAD").trim();
    git(fixture.root, "update-ref", `refs/heads/${ref("s3")}`, tip);

    const store = await openStore({ harnessDir: fixture.harness }, "write");
    try {
      const row = store.db.prepare("select state_json from execution_workflows where workflow_id = ?").get(workflow) as { state_json: string };
      const state = JSON.parse(row.state_json) as Record<string, unknown>;
      state.delivery = {
        head_ref: ref("s3"),
        head_sha: tip,
        accepted_floor: { head_ref: ref("s1"), head_sha: accepted },
        base_sha: base,
      };
      state.delivery_worktree_path = realpathSync(delivery);
      store.db.prepare("update execution_workflows set state_json = ? where workflow_id = ?").run(JSON.stringify(state), workflow);
      for (const plan of [fixture.planA, fixture.planB]) {
        const planRow = store.db.prepare("select state_json from execution_plans where workflow_id = ? and plan_id = ?").get(workflow, plan) as { state_json: string };
        store.db.prepare("update execution_plans set state_json = ? where workflow_id = ? and plan_id = ?").run(
          JSON.stringify({ ...(JSON.parse(planRow.state_json) as Record<string, unknown>), status: "Done" }),
          workflow,
          plan,
        );
      }
    } finally {
      store.close();
    }
    return { root: fixture.root, harness: fixture.harness, accepted, reviewed, tip, base };
  }

  /** see docs/specs/architecture/store-authority.md - floorless accepted snapshot rewritten by a landed layer. */
  async function rewriteWorld(): Promise<{
    root: string;
    harness: string;
    workflow: string;
    landedRef: string;
    landed: string;
    previous: string;
    base: string;
  }> {
    const fixture = await iterationFixture();
    const ctx = context(fixture.root, "snapshot-session");
    const registered = await executeCommand("iteration.run", { compass: "iter-object-first", harness: fixture.harness }, ctx);
    if (registered.status !== "ok") throw new Error(`fixture: iteration registration failed: ${JSON.stringify(registered)}`);
    const bound = await executeCommand("workflow.resume", { workflow: "iter-object-first", operation: "snapshot-rewrite-bind", harness: fixture.harness }, ctx);
    if (bound.status !== "ok") throw new Error(`fixture: coordinator bind failed: ${JSON.stringify(bound)}`);
    const workflow = "iter-object-first";
    const base = git(fixture.root, "rev-parse", "HEAD").trim();
    const delivery = join(fixture.root, "wt-rewrite");
    git(fixture.root, "worktree", "add", "-q", "--detach", delivery);
    const commit = (message: string, text: string): string => {
      writeFileSync(join(delivery, "layer.txt"), text);
      git(delivery, "add", "-A");
      git(delivery, "-c", "user.email=t@t", "-c", "user.name=t", "commit", "-q", "-m", message);
      return git(delivery, "rev-parse", "HEAD").trim();
    };
    const previous = commit("accepted layer", "accepted\n");
    git(fixture.root, "update-ref", `refs/heads/iteration-stack/${workflow}/s1`, previous);
    git(delivery, "reset", "-q", "--hard", base);
    const landed = commit("rewritten layer", "rewritten\n");
    const landedRef = `iteration-stack/${workflow}/s2`;
    git(fixture.root, "update-ref", `refs/heads/${landedRef}`, landed);
    git(fixture.root, "-c", "user.email=t@t", "-c", "user.name=t", "merge", "-q", "--no-ff", "-m", "land rewritten layer", landedRef);
    const store = await openStore({ harnessDir: fixture.harness }, "write");
    try {
      const row = store.db.prepare("select state_json from execution_workflows where workflow_id = ?").get(workflow) as { state_json: string };
      const state = JSON.parse(row.state_json) as Record<string, unknown>;
      state.delivery = { head_ref: landedRef, head_sha: previous, base_sha: base };
      state.delivery_worktree_path = realpathSync(delivery);
      store.db.prepare("update execution_workflows set state_json = ? where workflow_id = ?").run(JSON.stringify(state), workflow);
      for (const plan of [fixture.planA, fixture.planB]) {
        const planRow = store.db.prepare("select state_json from execution_plans where workflow_id = ? and plan_id = ?").get(workflow, plan) as { state_json: string };
        store.db.prepare("update execution_plans set state_json = ? where workflow_id = ? and plan_id = ?").run(
          JSON.stringify({ ...(JSON.parse(planRow.state_json) as Record<string, unknown>), status: "Done" }),
          workflow,
          plan,
        );
      }
    } finally {
      store.close();
    }
    return { root: fixture.root, harness: fixture.harness, workflow, landedRef, landed, previous, base };
  }

  test("recovers a rewritten landed layer with provenance, refuses invalid inputs and replays its operation", async () => {
    const { root, harness, workflow, landedRef, landed, previous, base } = await rewriteWorld();
    const ctx = context(root, "snapshot-session");
    const baseInput = {
      workflow,
      headRef: landedRef,
      headSha: landed,
      reason: "the delivery line was rewritten after acceptance",
      harness,
    };
    const before = (await activeWorkflowState(harness, workflow)).state.delivery;

    const strict = await executeCommand("workflow.delivery-snapshot", { ...baseInput, operation: "cmd-rewrite-strict" }, ctx);
    expect(strict).toMatchObject({ status: "refused", code: "coordination.invalid-transition" });
    expect("message" in strict ? strict.message : "").toContain("records no accepted delivery snapshot");
    expect((await activeWorkflowState(harness, workflow)).state.delivery).toEqual(before);

    const missingReason = await executeCommand("workflow.delivery-snapshot", {
      workflow, headRef: landedRef, headSha: landed, acceptRewritten: true, harness,
    }, ctx);
    expect(missingReason).toMatchObject({ status: "usage", code: "command.invalid-input", exitCode: 2 });
    const missingMessage = "message" in missingReason ? missingReason.message : "";
    expect(missingMessage).toContain("--reason");
    expect(missingMessage).toContain("--accept-rewritten");

    const foreignRef = await executeCommand("workflow.delivery-snapshot", {
      ...baseInput, headRef: "main", acceptRewritten: true, operation: "cmd-rewrite-foreign-ref",
    }, ctx);
    expect(foreignRef).toMatchObject({ status: "refused", code: "coordination.delivery-diverged" });
    expect((await activeWorkflowState(harness, workflow)).state.delivery).toEqual(before);

    const foreignCaller = await executeCommand("workflow.delivery-snapshot", { ...baseInput, acceptRewritten: true }, {
      ...ctx,
      executionIdentity: { source: "local", sessionId: "snapshot-session", workflowId: "other-workflow", role: "coordinator" },
    });
    expect(foreignCaller).toMatchObject({ status: "usage", code: "command.invalid-input" });
    expect("message" in foreignCaller ? foreignCaller.message : "").toContain("does not address the selected coordinator workflow");
    expect((await activeWorkflowState(harness, workflow)).state.delivery).toEqual(before);

    const input = { ...baseInput, acceptRewritten: true, operation: "cmd-rewrite-replay" };
    const recovered = await executeCommand("workflow.delivery-snapshot", input, ctx);
    expect(recovered).toMatchObject({ status: "ok", data: { replayed: false } });
    const held = await activeWorkflowState(harness, workflow);
    expect(held.state.delivery).toEqual({
      head_ref: landedRef,
      head_sha: landed,
      accepted_floor: { head_ref: landedRef, head_sha: landed },
      base_sha: base,
      snapshot_rewrite: {
        previous_head_ref: landedRef,
        previous_head_sha: previous,
        previous_floor: false,
        reason: "the delivery line was rewritten after acceptance",
        operation_id: "cmd-rewrite-replay",
      },
    });

    const replay = await executeCommand("workflow.delivery-snapshot", input, ctx);
    expect(replay).toMatchObject({ status: "ok", data: { replayed: true } });
    expect((await activeWorkflowState(harness, workflow)).state.delivery).toEqual(held.state.delivery);

    const stale = await executeCommand("workflow.delivery-snapshot", { ...baseInput, acceptRewritten: true, operation: "cmd-rewrite-stale" }, ctx);
    expect(stale).toMatchObject({ status: "refused", code: "coordination.invalid-transition" });
    expect("message" in stale ? stale.message : "").toContain("equals the previous accepted snapshot");
    expect((await activeWorkflowState(harness, workflow)).state.delivery).toEqual(held.state.delivery);
  });

  test("repairs the accepted floor under the coordinator seat and replays its operation", async () => {
    const { root, harness, reviewed, tip, base } = await snapshotWorld();
    const ctx = context(root, "snapshot-session");
    const input = {
      workflow: "iter-object-first",
      headRef: "iteration-stack/iter-object-first/s2",
      headSha: reviewed,
      reason: "the reviewed line advanced past the first accepted snapshot",
      operation: "cmd-snapshot-replay",
      harness,
    };
    const repaired = await executeCommand("workflow.delivery-snapshot", input, ctx);
    expect(repaired).toMatchObject({ status: "ok", data: { replayed: false } });
    const held = await activeWorkflowState(harness, "iter-object-first");
    expect(held.state.delivery).toEqual({
      head_ref: "iteration-stack/iter-object-first/s3",
      head_sha: tip,
      accepted_floor: { head_ref: "iteration-stack/iter-object-first/s2", head_sha: reviewed },
      base_sha: base,
    });
    const replay = await executeCommand("workflow.delivery-snapshot", input, ctx);
    expect(replay).toMatchObject({ status: "ok", data: { replayed: true } });
    expect((await activeWorkflowState(harness, "iter-object-first")).state.delivery).toEqual(held.state.delivery);
  });

  test("refuses an incomplete or unauthenticated repair before any state change", async () => {
    const fixture = await iterationFixture();
    const authenticated = context(fixture.root, "snapshot-session");
    const missing = await executeCommand("workflow.delivery-snapshot", { harness: fixture.harness }, authenticated);
    expect(missing).toMatchObject({ status: "usage", code: "command.invalid-input", exitCode: 2 });
    const missingText = "message" in missing ? missing.message : "";
    expect(missingText).toContain("workflow is required");
    expect(missingText).toContain("--head-ref is required");
    expect(missingText).toContain("--head-sha is required");
    expect(missingText).toContain("a non-empty reason is required");

    const fields = {
      workflow: "iter-object-first",
      headRef: "iteration-stack/iter-object-first/s2",
      headSha: "a".repeat(40),
      reason: "an unauthenticated repair",
      harness: fixture.harness,
    };
    const unauthenticated = await executeCommand("workflow.delivery-snapshot", fields, context(fixture.root));
    expect(unauthenticated).toMatchObject({ status: "usage", code: "command.invalid-input", exitCode: 2 });
    expect("message" in unauthenticated ? unauthenticated.message : "").toContain("requires an acquired coordinator identity");

    // see docs/specs/architecture/store-authority.md - the foreign-ref refusal is an engine verdict, so the workflow must first
    // exist and be bound to this coordinator identity.
    const registered = await executeCommand("iteration.run", { compass: "iter-object-first", harness: fixture.harness }, authenticated);
    if (registered.status !== "ok") throw new Error(`fixture: iteration registration failed: ${JSON.stringify(registered)}`);
    const bound = await executeCommand("workflow.resume", { workflow: "iter-object-first", operation: "snapshot-refusal-bind", harness: fixture.harness }, authenticated);
    if (bound.status !== "ok") throw new Error(`fixture: coordinator bind failed: ${JSON.stringify(bound)}`);
    const foreign = await executeCommand("workflow.delivery-snapshot", { ...fields, headRef: "main" }, authenticated);
    expect(foreign).toMatchObject({ status: "refused", code: "coordination.delivery-diverged" });

    const definition = getCommandDefinitions().find((entry) => entry.id === "workflow.delivery-snapshot");
    const flags = definition?.cli.options.map((option) => option.flags).join(" ") ?? "";
    expect(flags).toContain("--head-ref");
    expect(flags).toContain("--head-sha");
    expect(flags).toContain("--accept-rewritten");
    expect(flags).not.toContain("--accept-rewritten <");
    expect(definition?.description).toContain("delivery.accepted_floor");
    expect(definition?.description).toContain("--accept-rewritten");
    if (definition === undefined) throw new Error("workflow.delivery-snapshot is not published");
    const descriptor = getCommandSchemas([definition])[0]!;
    const input = descriptor.input;
    if (typeof input !== "object" || input === null || Array.isArray(input) || !("properties" in input)) {
      throw new Error("workflow.delivery-snapshot publishes no input properties");
    }
    const properties = input.properties;
    if (typeof properties !== "object" || properties === null || Array.isArray(properties)) {
      throw new Error("workflow.delivery-snapshot input properties are not an object");
    }
    const acceptRewritten = "acceptRewritten" in properties ? properties.acceptRewritten : undefined;
    if (typeof acceptRewritten !== "object" || acceptRewritten === null || Array.isArray(acceptRewritten) || !("type" in acceptRewritten)) {
      throw new Error("acceptRewritten is absent from the workflow.delivery-snapshot schema");
    }
    expect(acceptRewritten.type).toBe("boolean");
    expect(descriptor.required).not.toContain("acceptRewritten");
    expect(descriptor.requirements.some((entry) => entry.name === "acceptRewritten" && entry.route === "cli")).toBe(true);
  });
});

describe("object-first discovery", () => {
  test("publishes exactly the consumed fields for each entry", () => {
    const expected: Record<string, string[]> = {
      "iteration.run": ["branchBase", "branchTargetIteration", "compass", "deliveryHead", "harness", "mergePolicy", "operation"],
      "iteration.status": ["harness", "iteration"],
      "iteration.next": ["deliveryHead", "harness", "iteration", "target"],
      "iteration.push-check": ["ciRunning", "iteration", "pr", "reviewWave"],
      "worktree.register": ["delivery", "harness", "operation", "path", "purpose", "reason", "status", "workflow"],
    };
    for (const [id, fields] of Object.entries(expected)) {
      const definition = getCommandDefinitions().find((entry) => entry.id === id);
      if (definition === undefined) throw new Error(`missing definition ${id}`);
      const properties = Object.keys((getCommandSchemas([definition])[0]!.input as { properties: Record<string, unknown> }).properties).sort();
      expect({ id, properties }).toEqual({ id, properties: [...fields].sort() });
    }
  });
});
