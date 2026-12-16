import { ensureCollaborationAuthority } from "@mstar-harness/engine/application";
import { initializeStore } from "@mstar-harness/engine/kernel";
import { readExecutionAuthority, createExecutionWorkflow, executionContextFor } from "@mstar-harness/engine/workflow";

import { executeCommand } from "../../../commands/src/definitions.js";
import { OUTCOME_CLASSIFICATION } from "../../../commands/src/navigation-coverage.js";
import { recoveryArgv } from "../../../commands/src/refusal-recovery.js";
import { dshFallbacksVersion } from "../../../commands/src/host-health/dsh.js";
import type { CommandEnvelope, InvocationContext } from "../../../commands/src/types.js";
import { planFrontMatter } from "../../../engine/src/plan-frontmatter.test-support.js";

import { execFileSync } from "node:child_process";
import { chmodSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
const REPO = fileURLToPath(new URL("../../../../", import.meta.url));
let fixtureSequence = 0;
function writeFixtureRepoId(root: string): void {
  const id = `fixture-${fixtureSequence++}-${root.toLowerCase().replace(/[^a-z0-9._-]+/g, "-").slice(-80)}`;
  writeFileSync(join(root, ".mstarc"), `[collaboration]\nmode=local\nrepo_id=${id}\n`);
}

export type Fixture = { root: string; scratch: string; harness: string; planFile: string; planId: string; workflowId: string; sessionId: string };
type SpawnEffect = NonNullable<InvocationContext["effects"]["spawn"]>;
export const systemSpawn: SpawnEffect = async (request) => {
  try {
    const stdout = execFileSync(request.argv[0]!, request.argv.slice(1), { cwd: request.cwd, encoding: "utf8", input: request.stdin });
    return { exitCode: 0, signal: null, stdout, stderr: "" };
  } catch (error) {
    const failure = error as { status?: number | null; stdout?: string; stderr?: string };
    return { exitCode: failure.status ?? 1, signal: null, stdout: failure.stdout ?? "", stderr: failure.stderr ?? "" };
  }
};
const fixtures: Fixture[] = [];
export function cleanupAll() { for (const f of fixtures.splice(0)) { rmSync(f.scratch, { recursive: true, force: true }); rmSync(f.root, { recursive: true, force: true }); } }

export async function newFixture(opts: { deliveryKind?: "development" | "report-only"; planId?: string; message?: string } = {}): Promise<Fixture> {
  const root = mkdtempSync(join(tmpdir(), "nav-matrix-"));
  const scratch = mkdtempSync(join(tmpdir(), "nav-matrix-scratch-"));
  execFileSync("git", ["init", "-q", "-b", "main"], { cwd: root });
  execFileSync("git", ["config", "user.email", "fixture@example.test"], { cwd: root });
  execFileSync("git", ["config", "user.name", "Fixture"], { cwd: root });
  writeFileSync(join(root, "README.md"), "fixture\n");
  execFileSync("git", ["add", "-A"], { cwd: root });
  execFileSync("git", ["commit", "-q", "-m", "init"], { cwd: root });
  writeFixtureRepoId(root);
  const harness = join(root, ".mstar");
  mkdirSync(join(harness, "plans"), { recursive: true });
  const planId = opts.planId ?? "plan-a";
  const workflowId = opts.planId ?? "plan-a";
  const planFile = join(harness, "plans", `${planId}.md`);
  writeFileSync(planFile, planFrontMatter(planId, "# Plan A\n", { delivery_kind: opts.deliveryKind ?? "development" }));
  (await initializeStore({ harnessDir: harness })).close();
  await ensureCollaborationAuthority({ harnessDir: harness });
  const f = { root, scratch, harness, planFile, planId, workflowId, sessionId: "walk-holder" };
  fixtures.push(f);
  return f;
}

export function ctxOf(f: Fixture, opts: { sessionId?: string; cwd?: string; controlRoot?: string | null; spawn?: CommandEffects["spawn"] } = {}): InvocationContext {
  return {
    cwd: opts.cwd ?? f.root,
    controlRoot: opts.controlRoot === undefined ? f.harness : opts.controlRoot,
    ...(opts.sessionId === undefined ? {} : { sessionId: opts.sessionId }),
    versions: { engine: null, cli: null, plugin: null, host: null, platform: null },
    signal: new AbortController().signal,
    effects: {
      readInput: async () => "",
      spawn: opts.spawn ?? (async () => ({ exitCode: 0, signal: null, stdout: "", stderr: "" })),
      startDashboard: async () => ({ url: "http://127.0.0.1:0/", close: async () => {} }) as never,
      openBrowser: async () => undefined,
    },
  };
}
type CommandEffects = InvocationContext["effects"];

export const run = (f: Fixture, id: string, input: unknown, opts?: Parameters<typeof ctxOf>[1]) => {
  if (opts?.sessionId !== undefined) f.sessionId = opts.sessionId;
  return executeCommand(id, input, ctxOf(f, opts));
};
export const regDev = async (f: Fixture) => {
  f.sessionId = "walk-holder";
  const r = await run(f, "plan.run", {
    planFile: f.planFile, branchBase: "main", branchWork: "feature/walk", branchTarget: "main", harness: f.harness,
  }, { sessionId: "walk-holder" });
  return r;
};
export async function boundWorkflow(f: Fixture, opts: { status?: string; type?: string; plans?: Array<{ id: string; status: string }> } = {}) {
  f.sessionId = "runtime-coordinator";
  const planId = f.planId;
  const workflow = planId;
  const storeContext = { harnessDir: f.harness };
  const initialized = await readExecutionAuthority(storeContext);
  const identity = { source: "local" as const, sessionId: "runtime-coordinator", workflowId: workflow, role: "coordinator" as const };
  const plans = opts.plans ?? [{ id: planId, status: opts.status ?? "Todo" }];
  await createExecutionWorkflow(executionContextFor(storeContext, identity), {
    entry: { id: workflow, type: opts.type ?? "iteration", status: "running", started_at: "2026-09-26T00:00:00Z", dir: `workflows/${workflow}` } as never,
    snapshot: {
      schema_version: 1, id: workflow, type: opts.type ?? "iteration", status: "running",
      started_at: "2026-09-26T00:00:00Z", updated_at: "2026-09-26T00:00:00Z", branch: { base: "main", work: "feature/walk", target: "main" },
      plans: plans.map((p) => ({ id: p.id, plan_id: p.id, title: p.id, file: `plans/${p.id}.md`, status: p.status, metadata: { project_id: "_default" } })),
    } as never,
    expected: initialized.token,
    operationId: `create-${workflow}-${Math.random().toString(36).slice(2)}`,
  });
  const ctx = { ...ctxOf(f, { sessionId: "runtime-coordinator" }) };
  const bound = await executeCommand("workflow.resume", { workflow, harness: f.harness, operation: `bind-${Math.random().toString(36).slice(2)}` }, ctx);
  if (bound.status !== "ok") throw new Error(`fixture bind failed: ${JSON.stringify(bound)}`);
  return { workflow, planId, ctx: { ...ctx, controlRoot: f.harness } };
}
export const addProject = async (f: Fixture, id = "proj-a", title = "Project A") => {
  const r = await run(f, "project.register", { project: id, title, operation: `op-project-${id}`, harness: f.harness });
  if (r.status !== "ok") throw new Error(`project.register fixture failed: ${JSON.stringify(r)}`);
  return r;
};
export const addIssue = async (f: Fixture, overrides: Record<string, unknown> = {}, op = `op-issue-${Math.random().toString(36).slice(2)}`) => {
  const payload = {
    projectId: "proj-a", title: "Finding", kind: "bug", severity: "high", impact: "impact", acceptance: "acceptance",
    sourceIdentity: "review/1", rootCauseKey: "root-1", acceptanceKey: "accept-1", occurrenceKey: `occ-${op}`,
    sourceKind: "qc", location: "src/example.ts", observedBehavior: "fails", evidence: ["repro"], discoveredAt: "2026-09-26T10:00:00Z",
    ...overrides,
  };
  const r = await run(f, "issue.add", { payload, operationId: op, actor: "project-manager" });
  if (r.status !== "ok") throw new Error(`issue.add fixture failed: ${JSON.stringify(r)}`);
  const data = r.data as { issueId: string; revision: number; operationId: string };
  const page = await run(f, "issue.list", {});
  if (page.status !== "ok") throw new Error("issue.list fixture failed");
  return { ...data, storeRevision: (page.data as { storeRevision: number }).storeRevision };
};

export type OutcomeProbe = (f: Fixture) => Promise<CommandEnvelope>;
/**
 * A structurally unreachable outcome: the producer has no refusal/ok branch for
 * this status. The observe function executes the closest real command path and
 * must return the declared non-target status with no navigation published.
 */
export type UnreachableOutcome = Readonly<{
  unreachable: true;
  source: string;
  observedStatus: "ok" | "usage" | "error";
  observe: OutcomeProbe;
}>;
export type Probe = { ok: OutcomeProbe | UnreachableOutcome; refused: OutcomeProbe | UnreachableOutcome };
export const isUnreachableOutcome = (probe: OutcomeProbe | UnreachableOutcome): probe is UnreachableOutcome =>
  typeof probe !== "function" && probe.unreachable === true;
export const PROBES: Record<string, Probe> = {};

const ok = async (p: Promise<CommandEnvelope>) => { const e = await p; if (e.status !== "ok") throw new Error(`expected ok got ${e.status} ${e.code} ${"message" in e ? e.message : ""}`); return e; };
const refused = async (p: Promise<CommandEnvelope>) => { const e = await p; if (e.status !== "refused") throw new Error(`expected refused got ${e.status} ${e.code} ${"message" in e ? e.message : ""}`); return e; };

PROBES["status.validate"] = {
  ok: (f) => ok(run(f, "status.validate", { harness: f.harness })),
  refused: (f) => refused(run(f, "status.validate", { harness: f.harness, path: "status.json" })),
};
PROBES["status.findings-cleanup"] = {
  ok: (f) => ok(run(f, "status.findings-cleanup", { harness: f.harness, planId: f.planId })),
  refused: (f) => refused(run(f, "status.findings-cleanup", { harness: f.scratch, planId: f.planId })),
};
PROBES["status.tech-debt"] = {
  ok: (f) => ok(run(f, "status.tech-debt", { harness: f.harness })),
  refused: (f) => refused(run(f, "status.tech-debt", { harness: join(f.root, "missing-harness") })),
};
PROBES["persist.write"] = {
  ok: (f) => ok(run(f, "persist.write", { kind: "review", key: "k1", input: JSON.stringify({ schema: "mstar.review/v1", verdict: "ship it", summary_md: "ok", findings: [] }), harness: f.harness })),
  refused: (f) => refused(run(f, "persist.write", { kind: "review", key: "k1", input: "{}", harness: f.harness })),
};
PROBES["persist.get"] = {
  ok: async (f) => { await ok(run(f, "persist.write", { kind: "review", key: "k1", input: JSON.stringify({ schema: "mstar.review/v1", verdict: "ship it", summary_md: "ok", findings: [] }), harness: f.harness })); return ok(run(f, "persist.get", { kind: "review", key: "k1", harness: f.harness })); },
  refused: (f) => refused(run(f, "persist.get", { kind: "review", key: "missing", harness: f.harness })),
};
PROBES["persist.list"] = {
  ok: (f) => ok(run(f, "persist.list", { kind: "review", harness: f.harness })),
  refused: (f) => refused(run(f, "persist.list", { kind: "review", store: "nosuchmodule", harness: f.harness })),
};
PROBES["persist.delete"] = {
  ok: (f) => ok(run(f, "persist.delete", { kind: "review", key: "k1", harness: f.harness })),
  refused: (f) => refused(run(f, "persist.delete", { kind: "review", key: "../bad", harness: f.harness })),
};
PROBES["plan.run"] = {
  ok: (f) => ok(regDev(f)),
  refused: async (f) => {
    const bad = join(f.harness, "plans", "bad.md");
    writeFileSync(bad, "# Not a valid plan\n");
    return refused(run(f, "plan.run", { planFile: bad, branchBase: "main", branchWork: "feature/bad", branchTarget: "main", harness: f.harness }, { sessionId: "walk-holder" }));
  },
};
PROBES["plan.status"] = {
  ok: async (f) => { await ok(regDev(f)); return ok(run(f, "plan.status", { workflow: f.workflowId, plan: f.planId, harness: f.harness })); },
  refused: (f) => refused(run(f, "plan.status", { workflow: "missing", plan: "missing", harness: f.harness })),
};
const makeWorktree = (f: Fixture, branch = "feature/walk") => {
  const wt = join(f.scratch, "wt");
  execFileSync("git", ["worktree", "add", "-q", "-b", branch, wt], { cwd: f.root });
  return wt;
};
PROBES["plan.prepare"] = {
  ok: async (f) => { const w = await boundWorkflow(f); const wt = makeWorktree(f); return ok(run(f, "plan.prepare", { workflow: w.workflow, plan: w.planId, harness: f.harness, worktreePath: wt, workingBranch: "feature/walk" }, { sessionId: "runtime-coordinator" })); },
  refused: async (f) => { const w = await boundWorkflow(f, { status: "Done" }); const wt = makeWorktree(f); return refused(run(f, "plan.prepare", { workflow: w.workflow, plan: w.planId, harness: f.harness, worktreePath: wt, workingBranch: "feature/walk" }, { sessionId: "runtime-coordinator" })); },
};
PROBES["plan.progress"] = {
  ok: async (f) => { const w = await boundWorkflow(f); return ok(run(f, "plan.progress", { workflow: w.workflow, plan: w.planId, harness: f.harness, progress: { status: "InProgress", summary: "started", evidence_paths: [] } }, { sessionId: "runtime-coordinator" })); },
  refused: async (f) => { const w = await boundWorkflow(f); return refused(run(f, "plan.progress", { workflow: w.workflow, plan: w.planId, harness: f.harness, progress: { status: "InReview", summary: "skip", evidence_paths: [] } }, { sessionId: "runtime-coordinator" })); },
};
const residualEntry = (key: string) => ({
  title: "residual finding", kind: "bug", severity: "high", impact: "unfixed", acceptance: "fixed",
  sourceIdentity: "qc/review.md", rootCauseKey: "missing-guard", acceptanceKey: "guard-present", occurrenceKey: key,
  sourceKind: "qc", location: "packages/commands/src/families/plan.ts:1", observedBehavior: "visible",
  evidence: ["stack"], discoveredAt: "2026-09-18T10:00:00.000Z",
});
PROBES["plan.issue-add"] = {
  ok: async (f) => { const w = await boundWorkflow(f); return ok(run(f, "plan.issue-add", { workflow: w.workflow, plan: w.planId, harness: f.harness, operation: "residual-add-1", entries: [residualEntry("occ-a")] }, { sessionId: "runtime-coordinator" })); },
  refused: async (f) => {
    const w = await boundWorkflow(f);
    await ok(run(f, "plan.issue-add", { workflow: w.workflow, plan: w.planId, harness: f.harness, operation: "residual-add-2", entries: [residualEntry("occ-a")] }, { sessionId: "runtime-coordinator" }));
    return refused(run(f, "plan.issue-add", { workflow: w.workflow, plan: w.planId, harness: f.harness, operation: "residual-add-2", entries: [residualEntry("occ-b")] }, { sessionId: "runtime-coordinator" }));
  },
};
PROBES["plan.issue-close"] = {
  ok: async (f) => {
    const w = await boundWorkflow(f);
    const added = await ok(run(f, "plan.issue-add", { workflow: w.workflow, plan: w.planId, harness: f.harness, operation: "residual-add-1", entries: [residualEntry("occ-a")] }, { sessionId: "runtime-coordinator" }));
    const token = (added.data as { token: string }).token;
    const page = await ok(run(f, "issue.list", { harness: f.harness }));
    const issue = (page.data as { items: Array<{ id: string; revision: number }> }).items[0]!;
    return ok(run(f, "plan.issue-close", { workflow: w.workflow, plan: w.planId, harness: f.harness, expect: token, operation: "residual-close-1", issue: issue.id, disposition: "resolved", expectIssue: issue.revision, evidence: { reason: "fixed", references: ["p-1"], alignmentRef: "qa-gate:accepted" } }, { sessionId: "runtime-coordinator" }));
  },
  refused: async (f) => {
    const w = await boundWorkflow(f);
    const added = await ok(run(f, "plan.issue-add", { workflow: w.workflow, plan: w.planId, harness: f.harness, operation: "residual-add-1", entries: [residualEntry("occ-a")] }, { sessionId: "runtime-coordinator" }));
    const token = (added.data as { token: string }).token;
    return refused(run(f, "plan.issue-close", { workflow: w.workflow, plan: w.planId, harness: f.harness, expect: token, operation: "residual-close-2", issue: "I-999999", disposition: "resolved", expectIssue: 0, evidence: { reason: "fixed", references: ["p-1"], alignmentRef: "qa-gate:accepted" } }, { sessionId: "runtime-coordinator" }));
  },
};
PROBES["plan.done"] = {
  ok: async (f) => { const w = await reportOnlyWorld(f, "InReview" as never); return ok(run(f, "plan.done", { workflow: w.workflow, plan: w.planId, harness: f.harness, file: w.evidenceFile }, { sessionId: "coordinator-a" })); },
  refused: async (f) => { const w = await reportOnlyWorld(f, "Todo"); return refused(run(f, "plan.done", { workflow: w.workflow, plan: w.planId, harness: f.harness, file: w.evidenceFile }, { sessionId: "coordinator-a" })); },
};
PROBES["workflow.status"] = {
  ok: async (f) => { const w = await boundWorkflow(f); return ok(run(f, "workflow.status", { workflow: w.workflow, harness: f.harness }, { sessionId: "runtime-coordinator" })); },
  refused: (f) => refused(run(f, "workflow.status", { workflow: "missing", harness: f.harness })),
};
PROBES["workflow.resume"] = {
  ok: async (f) => { await ok(regDev(f)); return ok(run(f, "workflow.resume", { workflow: f.workflowId, harness: f.harness, operation: "bind-1" }, { sessionId: "walk-holder" })); },
  refused: (f) => refused(run(f, "workflow.resume", { workflow: "missing", harness: f.harness, operation: "bind-x" }, { sessionId: "walk-holder" })),
};
PROBES["workflow.cleanup"] = {
  ok: async (f) => {
    const w = await boundWorkflow(f);
    await ok(run(f, "workflow.close", { workflow: w.workflow, harness: f.harness, reason: "failed", outcome: "failed" }, { sessionId: "runtime-coordinator" }));
    return ok(run(f, "workflow.cleanup", { workflow: w.workflow, reason: "cleanup", harness: f.harness }, { sessionId: "runtime-coordinator" }));
  },
  refused: async (f) => {
    const w = await reportOnlyWorld(f, "Done");
    return refused(run(f, "workflow.cleanup", { workflow: w.workflow, reason: "cleanup", harness: f.harness }, { sessionId: "coordinator-a" }));
  },
};
PROBES["workflow.close"] = {
  ok: async (f) => { const w = await boundWorkflow(f); return ok(run(f, "workflow.close", { workflow: w.workflow, harness: f.harness, reason: "failed", outcome: "failed" }, { sessionId: "runtime-coordinator" })); },
  refused: async (f) => { const w = await boundWorkflow(f); return refused(run(f, "workflow.close", { workflow: w.workflow, harness: f.harness, reason: "not done" }, { sessionId: "runtime-coordinator" })); },
};
PROBES["session.run"] = {
  ok: async (f) => { const w = await boundWorkflow(f); return ok(run(f, "session.run", { workflow: w.workflow, role: "coordinator", argv: [process.execPath, "-e", ""], harness: f.harness }, { sessionId: "runtime-coordinator" })); },
  refused: (f) => refused(run(f, "session.run", { workflow: "missing", role: "coordinator", argv: ["true"], harness: f.harness }, { sessionId: "walk-holder" })),
};
PROBES["iteration.push-check"] = {
  ok: (f) => ok(run(f, "iteration.push-check", { iteration: f.planId })),
  refused: (f) => refused(run(f, "iteration.push-check", { iteration: f.planId, ciRunning: true })),
};
PROBES["project.register"] = {
  ok: (f) => ok(run(f, "project.register", { project: "p-reg", title: "Reg", operation: "reg-1", harness: f.harness })),
  refused: (f) => refused(run(f, "project.register", { project: "p-reg", title: "Reg", operation: "reg-1", harness: join(f.root, "missing-harness") })),
};
PROBES["project.show"] = {
  ok: async (f) => { await addProject(f); return ok(run(f, "project.show", { project: "proj-a", harness: f.harness })); },
  refused: (f) => refused(run(f, "project.show", { project: "proj-a", harness: f.scratch })),
};
PROBES["project.bind"] = {
  ok: async (f) => {
    const existing = readFileSync(join(f.root, ".mstarc"), "utf8");
    writeFileSync(join(f.root, ".mstarc"), "[linear]\nenabled=true\nmode=mirror\nworkspace=acme\nteam=eng\n" + existing);
    await addProject(f);
    return ok(run(f, "project.bind", { project: "proj-a", provider: "linear", remoteProject: "Team", operation: "bind-1", harness: f.harness }));
  },
  refused: async (f) => { await addProject(f); return refused(run(f, "project.bind", { project: "proj-a", provider: "linear", remoteProject: "Team", operation: "bind-1", harness: f.harness })); },
};
PROBES["project.update"] = {
  ok: async (f) => { await addProject(f); return ok(run(f, "project.update", { project: "proj-a", title: "Updated", expect: 1, operation: "upd-1", harness: f.harness })); },
  refused: (f) => refused(run(f, "project.update", { project: "missing", title: "Updated", expect: 1, operation: "upd-2", harness: f.harness })),
};
PROBES["milestone.add"] = {
  ok: async (f) => { await addProject(f); return ok(run(f, "milestone.add", { project: "proj-a", name: "First", ordinal: 0, expectStore: 1, operation: "ms-add-1", harness: f.harness })); },
  refused: async (f) => { await addProject(f); return refused(run(f, "milestone.add", { project: "missing", name: "First", ordinal: 0, expectStore: 1, operation: "ms-add-2", harness: f.harness })); },
};
PROBES["milestone.update"] = {
  ok: async (f) => { await addProject(f); const r = await ok(run(f, "milestone.add", { project: "proj-a", name: "First", ordinal: 0, expectStore: 1, operation: "ms-add-1", harness: f.harness })); const m = r.data as { milestoneId: string; storeRevision: number }; return ok(run(f, "milestone.update", { project: "proj-a", id: m.milestoneId, name: "Second", expectStore: m.storeRevision, operation: "ms-upd-1", harness: f.harness })); },
  refused: async (f) => { await addProject(f); return refused(run(f, "milestone.update", { project: "proj-a", id: "missing", name: "Second", expectStore: 1, operation: "ms-upd-2", harness: f.harness })); },
};
PROBES["milestone.list"] = {
  ok: async (f) => { await addProject(f); return ok(run(f, "milestone.list", { project: "proj-a", harness: f.harness })); },
  refused: (f) => refused(run(f, "milestone.list", { project: "missing", harness: f.harness })),
};
PROBES["milestone.status"] = {
  ok: async (f) => { await addProject(f); const m = await ok(run(f, "milestone.add", { project: "proj-a", name: "First", ordinal: 0, expectStore: 1, operation: "ms-add-1", harness: f.harness })); const { milestoneId } = m.data as { milestoneId: string }; return ok(run(f, "milestone.status", { project: "proj-a", id: milestoneId, harness: f.harness })); },
  refused: async (f) => { await addProject(f); return refused(run(f, "milestone.status", { project: "proj-a", id: "missing", harness: f.harness })); },
};
PROBES["milestone.assign"] = {
  ok: async (f) => {
    await addProject(f); const m = await ok(run(f, "milestone.add", { project: "proj-a", name: "First", ordinal: 0, expectStore: 1, operation: "ms-add-1", harness: f.harness }));
    const { milestoneId } = m.data as { milestoneId: string };
    const issue = await addIssue(f);
    return ok(run(f, "milestone.assign", { project: "proj-a", issue: issue.issueId, id: milestoneId, reason: "assign", expectIssue: issue.revision, expectStore: issue.storeRevision, operation: "ms-assign-1", actor: "project-manager", harness: f.harness }));
  },
  refused: async (f) => {
    await addProject(f); const m = await ok(run(f, "milestone.add", { project: "proj-a", name: "First", ordinal: 0, expectStore: 1, operation: "ms-add-1", harness: f.harness }));
    const { storeRevision } = m.data as { storeRevision: number };
    return refused(run(f, "milestone.assign", { project: "proj-a", issue: "I-999999", clear: true, reason: "assign", expectIssue: 0, expectStore: storeRevision, operation: "ms-assign-2", actor: "project-manager", harness: f.harness }));
  },
};
PROBES["planboard.check"] = {
  ok: (f) => ok(run(f, "planboard.check", { harness: f.harness })),
  refused: (f) => refused(run(f, "planboard.check", {}, { cwd: f.scratch, controlRoot: null })),
};
export async function reportOnlyWorld(f: Fixture, status: "Todo" | "Done") {
  f.sessionId = "coordinator-a";
  const planId = f.planId;
  const workflow = planId;
  const storeContext = { harnessDir: f.harness };
  const initialized = await readExecutionAuthority(storeContext);
  const identity = { source: "local" as const, sessionId: "coordinator-a", workflowId: workflow, role: "coordinator" as const };
  const planDir = join(f.harness, "plans");
  const evidencePath = (name: string) => { const p = join(planDir, name); writeFileSync(p, `${name}\n`); return p; };
  await createExecutionWorkflow(executionContextFor(storeContext, identity), {
    entry: { id: workflow, type: "plan", status: "running", started_at: "2026-09-26T00:00:00Z", dir: `workflows/${workflow}` } as never,
    snapshot: {
      schema_version: 1, id: workflow, type: "plan", status: "running",
      started_at: "2026-09-26T00:00:00Z", updated_at: "2026-09-26T00:00:00Z",
      delivery_kind: "verification/report-only", completion_policy: "acceptance report at .mstar/plans/acceptance.md",
      branch: { base: "main", work: "feature/walk", target: "main" },
      plans: [{ id: planId, plan_id: planId, title: "Report plan", file: `plans/${planId}.md`, status, metadata: { project_id: "_default" } }],
    } as never,
    expected: initialized.token, operationId: `create-report-${status}`,
  });
  const ctx = ctxOf(f, { sessionId: "coordinator-a" });
  const bound = await executeCommand("workflow.resume", { workflow, harness: f.harness, operation: `bind-report-${status}` }, ctx);
  if (bound.status !== "ok") throw new Error(`report bind failed: ${JSON.stringify(bound)}`);
  const evidence = {
    qc: { decision: "Approve", reports: [evidencePath("qc-report.md")], consolidated: evidencePath("qc-consolidated.md") },
    acceptance: { gate: "pm-acceptance", decision: "pass", report: evidencePath("acceptance.md") },
  };
  const evidenceFile = join(f.root, "evidence.json");
  writeFileSync(evidenceFile, JSON.stringify(evidence));
  return { workflow, planId, ctx, evidenceFile };
}

const capturePayload = (overrides: Record<string, unknown> = {}) => ({
  projectId: "proj-a", title: "Finding", kind: "bug", severity: "high", impact: "impact", acceptance: "acceptance",
  sourceIdentity: "review/1", rootCauseKey: "root-1", acceptanceKey: "accept-1", occurrenceKey: `occ-${Math.random().toString(36).slice(2)}`,
  sourceKind: "qc", location: "src/example.ts", observedBehavior: "fails", evidence: ["repro"], discoveredAt: "2026-09-26T10:00:00Z", ...overrides,
});
PROBES["issue.add"] = {
  ok: (f) => ok(run(f, "issue.add", { payload: capturePayload(), operationId: "op-add", actor: "project-manager" })),
  refused: (f) => refused(run(f, "issue.add", { payload: capturePayload(), operationId: "op-refused", actor: "qc-specialist" })),
};
PROBES["issue.list"] = {
  ok: (f) => ok(run(f, "issue.list", {})),
  refused: (f) => refused(run(f, "issue.list", { harness: f.scratch })),
};
PROBES["issue.show"] = {
  ok: async (f) => { const i = await addIssue(f); return ok(run(f, "issue.show", { id: i.issueId })); },
  refused: (f) => refused(run(f, "issue.show", { id: "I-999999" })),
};
PROBES["issue.export"] = {
  ok: async (f) => { const i = await addIssue(f); return ok(run(f, "issue.export", { id: i.issueId })); },
  refused: (f) => refused(run(f, "issue.export", { id: "I-999999" })),
};
PROBES["issue.occurrence"] = {
  ok: async (f) => {
    const i = await addIssue(f);
    return ok(run(f, "issue.occurrence", { id: i.issueId, payload: { sourceIdentity: "review/1", rootCauseKey: "root-1", acceptanceKey: "accept-1", occurrenceKey: "occ-2", sourceKind: "qc", location: "src/example.ts", observedBehavior: "fails again", evidence: ["repro2"], discoveredAt: "2026-09-26T11:00:00Z" }, operationId: "op-occ", actor: "project-manager" }));
  },
  refused: async (f) => {
    const i = await addIssue(f);
    return refused(run(f, "issue.occurrence", { id: i.issueId, payload: { sourceIdentity: "other/2", rootCauseKey: "other-root", acceptanceKey: "other-accept", occurrenceKey: "occ-3", sourceKind: "qc", location: "src/example.ts", observedBehavior: "fails", evidence: ["repro"], discoveredAt: "2026-09-26T11:00:00Z" }, operationId: "op-occ-r", actor: "project-manager" }));
  },
};
PROBES["issue.triage"] = {
  ok: async (f) => { const i = await addIssue(f); return ok(run(f, "issue.triage", { id: i.issueId, payload: { reason: "triage", severity: "low" }, operationId: "op-triage", actor: "project-manager", expect: i.revision })); },
  refused: async (f) => { const i = await addIssue(f); return refused(run(f, "issue.triage", { id: i.issueId, payload: { reason: "stale", severity: "low" }, operationId: "op-triage-r", actor: "project-manager", expect: i.revision - 1 })); },
};
PROBES["issue.close"] = {
  ok: async (f) => { const i = await addIssue(f); return ok(run(f, "issue.close", { id: i.issueId, payload: { reason: "done", references: ["qa.md"], alignmentRef: "QA approved" }, operationId: "op-close", actor: "project-manager", expect: i.revision })); },
  refused: async (f) => { const i = await addIssue(f); return refused(run(f, "issue.close", { id: i.issueId, payload: { reason: "done", references: ["qa.md"], alignmentRef: "QA approved" }, operationId: "op-close-r", actor: "project-manager", expect: i.revision - 1 })); },
};
PROBES["issue.reopen"] = {
  ok: async (f) => {
    const i = await addIssue(f); const closed = await ok(run(f, "issue.close", { id: i.issueId, payload: { reason: "done", references: ["qa.md"], alignmentRef: "QA approved" }, operationId: "op-close", actor: "project-manager", expect: i.revision }));
    const rev = (closed.data as { revision: number }).revision;
    return ok(run(f, "issue.reopen", { id: i.issueId, payload: { reason: "reopen" }, operationId: "op-reopen", actor: "project-manager", expect: rev }));
  },
  refused: async (f) => { const i = await addIssue(f); return refused(run(f, "issue.reopen", { id: i.issueId, payload: { reason: "still open" }, operationId: "op-reopen-r", actor: "project-manager", expect: i.revision })); },
};
PROBES["issue.move"] = {
  ok: async (f) => {
    await addProject(f, "proj-a"); await addProject(f, "proj-b"); const i = await addIssue(f);
    return ok(run(f, "issue.move", { id: i.issueId, expect: i.revision, expectStore: i.storeRevision, actor: "project-manager", operationId: "op-move", payload: { projectId: "proj-b", reason: "belongs" } }));
  },
  refused: async (f) => {
    await addProject(f, "proj-a"); const i = await addIssue(f);
    return refused(run(f, "issue.move", { id: i.issueId, expect: i.revision, expectStore: i.storeRevision, actor: "project-manager", operationId: "op-move-r", payload: { projectId: "proj-absent", reason: "typo" } }));
  },
};
const closureWith = async (f: Fixture, disposition: string, payloadOf: (canonical?: string) => Record<string, unknown>, target = false) => {
  const i = await addIssue(f);
  const canonical = target ? (await addIssue(f, { sourceIdentity: `canon-${Math.random()}`, rootCauseKey: `canon-root-${Math.random()}`, acceptanceKey: `canon-accept-${Math.random()}`, occurrenceKey: `canon-${Math.random()}` })).issueId : undefined;
  return run(f, `issue.${disposition}`, { id: i.issueId, payload: payloadOf(canonical), operationId: `op-${disposition}`, actor: "project-manager", expect: i.revision });
};
PROBES["issue.waive"] = {
  ok: (f) => closureWith(f, "waive", () => ({ reason: "waived", scope: "release", alignmentRef: "QA approved" })).then((e) => ok(Promise.resolve(e))),
  refused: async (f) => { const i = await addIssue(f); return refused(run(f, "issue.waive", { id: i.issueId, payload: { reason: "waived", scope: "release", alignmentRef: "QA" }, operationId: "op-waive-r", actor: "project-manager", expect: i.revision - 1 })); },
};
PROBES["issue.duplicate"] = {
  ok: (f) => ok(closureWith(f, "duplicate", (canonical) => ({ reason: "same", canonicalIssueId: canonical }), true)),
  refused: (f) => refused(closureWith(f, "duplicate", () => ({ reason: "missing canonical" }))),
};
PROBES["issue.supersede"] = {
  ok: (f) => ok(closureWith(f, "supersede", (canonical) => ({ reason: "superseded", canonicalIssueId: canonical }), true)),
  refused: async (f) => { const i = await addIssue(f); return refused(run(f, "issue.supersede", { id: i.issueId, payload: { reason: "missing canonical" }, operationId: "op-supersede-r", actor: "project-manager", expect: i.revision })); },
};
PROBES["issue.link"] = {
  ok: async (f) => { const a = await addIssue(f); const b = await addIssue(f, { sourceIdentity: `b-src-${Math.random()}`, rootCauseKey: `b-root-${Math.random()}`, acceptanceKey: `b-acc-${Math.random()}`, occurrenceKey: `b-${Math.random()}` }); return ok(run(f, "issue.link", { id: a.issueId, payload: { relation: "related", issueId: b.issueId }, operationId: "op-link", actor: "project-manager", expect: a.revision })); },
  refused: async (f) => { const a = await addIssue(f); return refused(run(f, "issue.link", { id: a.issueId, payload: { relation: "related", issueId: "I-999999" }, operationId: "op-link-r", actor: "project-manager", expect: a.revision })); },
};
PROBES["issue.batch"] = {
  ok: async (f) => { const file = join(f.root, "batch.json"); writeFileSync(file, JSON.stringify({ version: 1, operations: [{ op: "add", capture: capturePayload({ occurrenceKey: "batch-1" }) }] })); return ok(run(f, "issue.batch", { file, actor: "project-manager", operationId: "op-batch" })); },
  refused: (f) => refused(run(f, "issue.batch", { file: join(f.root, "missing-batch.json"), actor: "project-manager" })),
};

PROBES["run.origin"] = {
  ok: (f) => ok(run(f, "run.origin", {})),
  refused: {
    unreachable: true,
    source: "run.ts execute mints an origin and always returns ok; no refusalEnvelope branch",
    observedStatus: "ok",
    observe: (f) => run(f, "run.origin", {}),
  },
};
PROBES["host.detect"] = {
  ok: (f) => ok(run(f, "host.detect", { signals: "subagent" })),
  refused: {
    unreachable: true,
    source: "local.ts host.detect returns ok or usage for signals; no refused branch",
    observedStatus: "usage",
    observe: (f) => run(f, "host.detect", { signals: "unknown" }, { cwd: f.root }),
  },
};
PROBES["host.skill-root"] = {
  ok: (f) => ok(run(f, "host.skill-root", { host: "devin", skill: "sample" }, { cwd: f.root })),
  refused: {
    unreachable: true,
    source: "local.ts host.skill-root returns ok or usage for unknown host; no refused branch",
    observedStatus: "usage",
    observe: (f) => run(f, "host.skill-root", { host: "not-a-host", skill: "sample" }, { cwd: f.root }),
  },
};
PROBES["harness.init"] = {
  ok: async (f) => { const h = join(f.scratch, "h-new"); mkdirSync(h, { recursive: true }); return ok(run(f, "harness.init", { path: h }, { cwd: f.root, controlRoot: null })); },
  refused: {
    unreachable: true,
    source: "local.ts scaffoldHarnessAt returns ok for an existing/fresh root; no refused branch in harness.init",
    observedStatus: "ok",
    observe: (f) => run(f, "harness.init", { path: f.scratch }, { cwd: f.root, controlRoot: null }),
  },
};
PROBES["harness.paths"] = {
  ok: (f) => ok(run(f, "harness.paths", {}, { cwd: f.root })),
  refused: (f) => refused(run(f, "harness.paths", {}, { cwd: f.scratch, controlRoot: null })),
};
PROBES["doctor"] = {
  ok: async (f) => {
    // see packages/commands/src/host-health/dsh.ts — hermetic fake dsh + profile versions so CI's real PATH/home never decides health.
    const root = join(f.scratch, "doctor-dsh");
    const binDir = join(root, "bin");
    const dshHome = join(root, "home");
    const profileDir = join(dshHome, "profiles", "web");
    mkdirSync(binDir, { recursive: true });
    mkdirSync(join(profileDir, "node_modules", "@mstar-harness", "dsh"), { recursive: true });
    mkdirSync(join(profileDir, "node_modules", "dsh-llm-fallbacks"), { recursive: true });
    mkdirSync(join(profileDir, "node_modules", "@deepseek-ai", "dsh-mcp-client"), { recursive: true });
    writeFileSync(join(profileDir, "node_modules", "@deepseek-ai", "dsh-mcp-client", "package.json"), JSON.stringify({ name: "@deepseek-ai/dsh-mcp-client", version: "0.0.0-fixture" }));
    writeFileSync(join(profileDir, "node_modules", "@mstar-harness", "dsh", "package.json"), JSON.stringify({ name: "@mstar-harness/dsh", version: "0.0.0-fixture" }));
    writeFileSync(join(profileDir, "node_modules", "dsh-llm-fallbacks", "package.json"), JSON.stringify({ name: "dsh-llm-fallbacks", version: dshFallbacksVersion() }));
    const binPath = join(binDir, "dsh");
    writeFileSync(binPath, [
      "#!/bin/sh",
      'if [ "$1" = "--version" ]; then exit 0; fi',
      'if [ "$1" = "--profile" ] && [ "$3" = "--dump-config" ]; then',
      "  printf '%s\\n' '- id: mstar' \"  name: '@mstar-harness/dsh'\" '- id: fallbacks' '  name: dsh-llm-fallbacks' '- id: mcp' \"  name: '@deepseek-ai/dsh-mcp-client'\" '  serverName: mstar'",
      "  exit 0",
      "fi",
      "exit 1",
    ].join("\n") + "\n");
    chmodSync(binPath, 0o755);
    const nodePath = join(binDir, "node");
    writeFileSync(nodePath, "#!/bin/sh\nprintf '%s\\n' 'v99.0.0'\n");
    chmodSync(nodePath, 0o755);
    const previousPath = process.env.PATH;
    const previousDshHome = process.env.DSH_HOME;
    process.env.PATH = binDir;
    process.env.DSH_HOME = dshHome;
    try {
      return await ok(run(f, "doctor", { target: "dsh" }, { cwd: f.root }));
    } finally {
      if (previousPath === undefined) delete process.env.PATH;
      else process.env.PATH = previousPath;
      if (previousDshHome === undefined) delete process.env.DSH_HOME;
      else process.env.DSH_HOME = previousDshHome;
    }
  },
  refused: (f) => refused(run(f, "doctor", { target: "omp" }, { cwd: join(f.root, "missing-dir") })),
};
PROBES["plugin.validate"] = {
  ok: async (f) => { const root = join(f.scratch, "plugin"); mkdirSync(root, { recursive: true }); writeFileSync(join(root, "plugin.json"), JSON.stringify({ "$schema": "https://agent-plugins.org/schemas/1.0.0/plugin.schema.json", name: "fixture-plugin" })); return ok(run(f, "plugin.validate", { root }, { cwd: f.root })); },
  refused: (f) => refused(run(f, "plugin.validate", { root: join(f.scratch, "missing-plugin") }, { cwd: f.root })),
};
PROBES["dashboard"] = {
  ok: (f) => ok(run(f, "dashboard", { harness: f.harness, port: 0 }, { cwd: f.root })),
  refused: (f) => refused(run(f, "dashboard", {}, { cwd: f.scratch, controlRoot: null })),
};
PROBES["report"] = {
  ok: (f) => ok(run(f, "report", { title: "Fixture report" }, { cwd: f.root })),
  refused: (f) => refused(run(f, "report", { title: "x".repeat(9000) }, { cwd: f.root })),
};
PROBES["schema"] = {
  ok: (f) => ok(run(f, "schema", { command: "status.validate" })),
  refused: {
    unreachable: true,
    source: "schema.ts schema discovery returns ok or usage command.invalid-input; no refused branch",
    observedStatus: "usage",
    observe: (f) => run(f, "schema", {}),
  },
};
PROBES["audit.report"] = {
  ok: async (f) => { const findings = join(f.root, "findings.json"); writeFileSync(findings, JSON.stringify({ findings: [] })); const dir = join(f.scratch, "audit-out"); return ok(run(f, "audit.report", { findings, dir }, { cwd: f.root })); },
  refused: (f) => refused(run(f, "audit.report", { findings: join(f.root, "missing.json") }, { cwd: f.root })),
};
PROBES["audit.scan"] = {
  ok: (f) => ok(run(f, "audit.scan", { kind: "secret-scan", path: f.root }, { cwd: f.root })),
  refused: async (f) => {
    writeFileSync(join(f.root, ".env"), "SECRET=fixture\n");
    execFileSync("git", ["add", ".env"], { cwd: f.root });
    execFileSync("git", ["-c", "user.email=fixture@example.test", "-c", "user.name=Fixture", "commit", "-q", "-m", "add env"], { cwd: f.root });
    return refused(run(f, "audit.scan", { kind: "secret-scan", path: f.root }, { cwd: f.root, spawn: systemSpawn }));
  },
};
PROBES["audit.validate"] = {
  ok: async (f) => {
    const report = join(f.root, "audit-report.md");
    writeFileSync(report, "# Codebase audit\n\nClean report.\n");
    return ok(run(f, "audit.validate", { report }, { cwd: f.root }));
  },
  refused: (f) => refused(run(f, "audit.validate", { report: join(f.root, "missing-report.md") }, { cwd: f.root })),
};
const assignmentText = "---\nexecute_as: fullstack-dev\ndelegation: forbidden\ntask_category: logic\ntask_budget: one round\nworking_branch: feature/walk\n---\n\n## Assignment\n\nBody prose.\n";
PROBES["dispatch.validate"] = {
  ok: async (f) => { const file = join(f.root, "assignment.md"); writeFileSync(file, assignmentText); return ok(run(f, "dispatch.validate", { assignmentFile: file }, { cwd: f.root })); },
  refused: (f) => refused(run(f, "dispatch.validate", { assignmentFile: join(f.root, "missing.md") }, { cwd: f.root })),
};
PROBES["design-md.validate"] = {
  ok: (f) => ok(run(f, "design-md.validate", { dir: REPO }, { cwd: f.root })),
  refused: async (f) => { const dir = join(f.root, "bad-design"); mkdirSync(dir, { recursive: true }); writeFileSync(join(dir, "DESIGN.md"), "# Design\n\nNo tokens.\n"); return refused(run(f, "design-md.validate", { dir }, { cwd: f.root })); },
};
PROBES["compound.validate"] = {
  ok: (f) => ok(run(f, "compound.validate", { docPath: join(REPO, "docs/knowledge/architecture-patterns/append-only-ledger-bounds.md") }, { cwd: f.root })),
  refused: async (f) => { const file = join(f.root, "bad-knowledge.md"); writeFileSync(file, "No frontmatter.\n"); return refused(run(f, "compound.validate", { docPath: file }, { cwd: f.root })); },
};
PROBES["skill.lint"] = {
  ok: (f) => ok(run(f, "skill.lint", { skillDir: join(REPO, "skills/mstar-conventions") }, { cwd: f.root })),
  refused: async (f) => { const dir = join(f.root, "bad-skill"); mkdirSync(dir); writeFileSync(join(dir, "SKILL.md"), "---\nname: Bad Name\n---\nBody\n"); return refused(run(f, "skill.lint", { skillDir: dir }, { cwd: f.root })); },
};
PROBES["roles.validate"] = {
  ok: (f) => ok(run(f, "roles.validate", { rolesDir: join(REPO, "skills/mstar-roles"), skillsDir: join(REPO, "skills") }, { cwd: f.root })),
  refused: async (f) => { const dir = join(f.root, "bad-roles"); mkdirSync(dir); return refused(run(f, "roles.validate", { rolesDir: dir, skillsDir: f.root }, { cwd: f.root })); },
};
PROBES["roles.direct"] = {
  ok: (f) => ok(run(f, "roles.direct", { skillsDir: join(REPO, "skills"), role: "frontend-dev", mode: "writable" }, { cwd: f.root })),
  refused: (f) => refused(run(f, "roles.direct", { skillsDir: join(REPO, "skills"), role: "not-a-role" }, { cwd: f.root })),
};
PROBES["qc.validate-report"] = {
  ok: async (f) => {
    const report = join(f.root, "qc-report-valid.md");
    writeFileSync(report, "---\nreport_kind: qc\nreviewer: qc-specialist\nreviewer_index: 0\nplan_id: plan-a\nverdict: Approve\ngenerated_at: 2026-09-14\n---\n\n**Verdict**: Approve\n\n## Summary\n| Severity | Count |\n|---|---|\n| Critical | 0 |\n| Warning | 0 |\n| Suggestion | 0 |\n| Unconfirmed | 0 |\n\n## Findings\n### Critical\nNone.\n### Warning\nNone.\n### Suggestion\nNone.\n### Unconfirmed\nNone.\n");
    return ok(run(f, "qc.validate-report", { reportFile: report }, { cwd: f.root }));
  },
  refused: (f) => refused(run(f, "qc.validate-report", { reportFile: join(f.root, "missing-report.md") }, { cwd: f.root })),
};
PROBES["review.size"] = {
  ok: (f) => ok(run(f, "review.size", { base: "main", head: "HEAD" }, { cwd: f.root })),
  refused: (f) => refused(run(f, "review.size", { base: "missing-ref", head: "HEAD" }, {
    cwd: f.root,
    spawn: async () => { const error = new Error("git unavailable") as Error & { code: string }; error.code = "coordination.git-unavailable"; throw error; },
  })),
};
PROBES["review.budget"] = {
  ok: (f) => ok(run(f, "review.budget", {}, { cwd: f.root })),
  refused: {
    unreachable: true,
    source: "pr-review.impl.ts execute budget always returns ok; no refusalEnvelope path exists",
    observedStatus: "ok",
    observe: (f) => run(f, "review.budget", {}, { cwd: f.root }),
  },
};


export type OutcomeKind = "ok" | "refused";

/** Assert one fixture-executed outcome publishes exactly one navigation form. */
export function assertOutcomeNavigation(envelope: CommandEnvelope, id: string, kind: OutcomeKind): void {
  if (envelope.command !== id) throw new Error(`${id}: command identity mismatch: ${envelope.command}`);
  if (envelope.status !== kind) throw new Error(`${id}.${kind}: expected status ${kind}, got ${envelope.status} (${envelope.code}) ${"message" in envelope ? envelope.message : ""}`);
  if (envelope.details !== undefined && "next" in envelope.details) throw new Error(`${id}.${kind}: retired details.next present`);
  const cell = OUTCOME_CLASSIFICATION[id];
  if (cell === undefined) throw new Error(`${id}: no outcome classification row`);
  const next = envelope.next;
  if (next !== undefined) {
    if (!Array.isArray(next) || next.length === 0) throw new Error(`${id}.${kind}: next[] must be non-empty`);
    for (const argv of next) {
      if (!Array.isArray(argv) || argv.length === 0 || argv[0] !== "mstar") throw new Error(`${id}.${kind}: malformed argv ${JSON.stringify(argv)}`);
    }
    return;
  }
  const expectedReason = kind === "ok" ? cell.ok : cell.refused;
  if (typeof expectedReason !== "string") throw new Error(`${id}.${kind}: refused/ok cell misconfigured`);
  const navigation = envelope.details?.navigation;
  if (navigation === null || typeof navigation !== "object" || Array.isArray(navigation)) {
    throw new Error(`${id}.${kind}: no next[] and no terminal details.navigation`);
  }
  const record = navigation as Record<string, unknown>;
  if (record.reason !== expectedReason) throw new Error(`${id}.${kind}: terminal reason ${String(record.reason)} != ${expectedReason}`);
  if (typeof record.detail !== "string" || record.detail.trim() === "") throw new Error(`${id}.${kind}: terminal detail missing`);
  // see packages/commands/src/refusal-recovery.ts (recoveryArgv) — Concrete no-argv observation: the registry must not resolve an argv for this outcome.
  if (recoveryArgv(envelope.code, envelope.details) !== undefined) throw new Error(`${id}.${kind}: terminal reason published although recoveryArgv resolves`);
}
