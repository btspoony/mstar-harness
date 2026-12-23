// see docs/specs/architecture/object-first-command-surface.md — CLI leaf shell consistency: a leaf with an existing coordinator binding succeeds on binding-through plan actions while coordinator-only entries refuse before store work.
import { afterEach, describe, expect, test } from "bun:test";
import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { executeCommand, type InvocationContext } from "@mstar-harness/commands";
import { ensureCollaborationAuthority } from "@mstar-harness/engine/application";
import { getIssue, listIssues } from "@mstar-harness/engine/application/issue";
import { initializeStore } from "@mstar-harness/engine/kernel";
import { resolveCliSessionIdentity } from "../src/command-adapter";
import { clearIdentityChannels, restoreIdentityChannels, writeFixtureRepoId } from "./harness";
import { planFrontMatter } from "./support/plan-frontmatter.mjs";

const PLAN_ID = "plan-leaf-actions";
const COORDINATOR_SESSION = "coordinator-session";

afterEach(restoreIdentityChannels);

function baseContext(base: string, root: string): InvocationContext {
  return {
    cwd: base,
    controlRoot: root,
    versions: { engine: null, cli: null, plugin: null, host: null, platform: null },
    signal: new AbortController().signal,
    effects: {
      readInput: async () => "",
      spawn: async () => ({ exitCode: 0, signal: null, stdout: "", stderr: "" }),
      startDashboard: async () => {
        throw new Error("unused");
      },
      startView: async () => {
        throw new Error("unused");
      },
      openBrowser: async () => {
        throw new Error("unused");
      },
    },
  };
}

function cliContext(base: string, root: string, sessionId: string, leaf: boolean): InvocationContext {
  clearIdentityChannels();
  process.env.MSTAR_HOST_SESSION_ID = sessionId;
  if (leaf) process.env.MSTAR_LEAF_SEAT = "1";
  const identity = resolveCliSessionIdentity(undefined);
  expect(identity.leafSeat).toBe(leaf ? true : undefined);
  return { ...baseContext(base, root), ...identity };
}

async function fixture(): Promise<{ base: string; root: string }> {
  const base = mkdtempSync(join(tmpdir(), "mstar-cli-leaf-actions-"));
  execFileSync("git", ["init", "-q", "-b", "main"], { cwd: base });
  execFileSync("git", ["-c", "user.email=t@t", "-c", "user.name=t", "commit", "-q", "--allow-empty", "-m", "init"], { cwd: base });
  writeFixtureRepoId(base);
  const root = join(base, ".mstar");
  mkdirSync(join(root, "plans"), { recursive: true });
  writeFileSync(join(root, "plans", `${PLAN_ID}.md`), planFrontMatter(PLAN_ID, `# ${PLAN_ID}\n`));
  (await initializeStore({ harnessDir: root })).close();
  await ensureCollaborationAuthority({ harnessDir: root });
  return { base, root };
}

function residualEntry(occurrenceKey: string) {
  return {
    title: "leaf residual",
    kind: "bug",
    severity: "high",
    impact: "the residual is unfixed",
    acceptance: "the residual is fixed",
    sourceIdentity: "qc/review.md",
    rootCauseKey: "missing-guard",
    acceptanceKey: "guard-present",
    occurrenceKey,
    sourceKind: "qc",
    location: "packages/cli/test/cli-leaf-seat-actions.test.ts:1",
    observedBehavior: "the finding is visible",
    evidence: ["stack: TypeError"],
    discoveredAt: "2026-09-18T10:00:00.000Z",
  };
}

describe("CLI leaf shell with an existing coordinator binding", () => {
  test("binding-through plan actions succeed while coordinator-only entries refuse", async () => {
    const { base, root } = await fixture();
    try {
      const coordinator = cliContext(base, root, COORDINATOR_SESSION, false);
      const ran = await executeCommand("plan.run", {
        planFile: join(root, "plans", `${PLAN_ID}.md`),
        plan: PLAN_ID,
        branchWork: "feature/leaf",
        branchTarget: "main",
        harness: root,
      }, coordinator);
      expect(ran.status).toBe("ok");
      const bound = await executeCommand("workflow.resume", {
        workflow: PLAN_ID, operation: "coordinator-bind", harness: root,
      }, coordinator);
      expect(bound.status).toBe("ok");

      const leaf = cliContext(base, root, COORDINATOR_SESSION, true);
      const worktree = join(base, "leaf-checkout");
      execFileSync("git", ["worktree", "add", "-q", "-b", "feature/leaf", worktree], { cwd: base });
      const prepared = await executeCommand("plan.prepare", {
        workflow: PLAN_ID, plan: PLAN_ID, worktreePath: worktree, workingBranch: "feature/leaf", harness: root,
      }, leaf);
      expect(prepared, JSON.stringify(prepared)).toMatchObject({ status: "ok" });
      const progressed = await executeCommand("plan.progress", {
        workflow: PLAN_ID, plan: PLAN_ID, progress: { status: "InProgress", summary: "leaf step", evidence_paths: [] }, harness: root,
      }, leaf);
      expect(progressed, JSON.stringify(progressed)).toMatchObject({ status: "ok" });
      const added = await executeCommand("plan.issue-add", {
        workflow: PLAN_ID, plan: PLAN_ID, entries: [residualEntry("cli-leaf-issue")], operation: "cli-leaf-issue-add", harness: root,
      }, leaf);
      expect(added, JSON.stringify(added)).toMatchObject({ status: "ok" });
      const issue = (await listIssues({ harnessDir: root }, {})).items[0];
      if (issue === undefined) throw new Error("leaf issue add created no issue");
      const detail = await getIssue({ harnessDir: root }, issue.id);
      const closed = await executeCommand("plan.issue-close", {
        workflow: PLAN_ID, plan: PLAN_ID, issue: detail.id, disposition: "resolved", expectIssue: detail.revision,
        evidence: { reason: "fixed", references: ["p-1"], alignmentRef: "qa-gate:accepted" },
        operation: "cli-leaf-issue-close", harness: root,
      }, leaf);
      expect(closed.status).toBe("ok");
      expect((await getIssue({ harnessDir: root }, detail.id)).disposition).toBe("resolved");

      for (const [id, probe] of [
        ["plan.run", { planFile: join(root, "plans", `${PLAN_ID}.md`), plan: PLAN_ID, branchWork: "feature/other", branchTarget: "main", harness: root }],
        ["plan.done", { plan: PLAN_ID, file: join(root, "plans", "absent.json"), harness: root }],
        ["workflow.resume", { workflow: PLAN_ID, harness: root }],
        ["workflow.close", { workflow: PLAN_ID, outcome: "failed", reason: "leaf", harness: root }],
        ["workflow.cleanup", { workflow: PLAN_ID, reason: "leaf", harness: root }],
      ] as const) {
        const refusedLeaf = await executeCommand(id, probe, leaf);
        expect(refusedLeaf, id).toMatchObject({ status: "refused", code: "coordination.leaf-seat" });
      }
      const iterationRun = await executeCommand("iteration.run", { compass: "iter-leaf", harness: root }, leaf);
      expect(iterationRun).toMatchObject({ status: "refused", code: "iteration.run.leaf-seat" });
      const sessionRun = await executeCommand("session.run", {
        workflow: PLAN_ID, argv: ["true"], harness: root,
      }, leaf);
      expect(sessionRun).toMatchObject({ status: "refused", code: "session.run.leaf-seat" });
      const registerWorktree = await executeCommand("worktree.register", {
        workflow: PLAN_ID, path: worktree, purpose: "review", reason: "leaf checkout", harness: root,
      }, leaf);
      expect(registerWorktree).toMatchObject({ status: "refused", code: "coordination.leaf-seat" });

      const unboundLeaf = cliContext(base, root, "unbound-leaf-session", true);
      for (const [id, probe] of [
        ["plan.prepare", { workflow: PLAN_ID, plan: PLAN_ID, worktreePath: worktree, workingBranch: "feature/leaf", harness: root }],
        ["plan.progress", { workflow: PLAN_ID, plan: PLAN_ID, progress: { status: "InProgress", summary: "unbound", evidence_paths: [] }, harness: root }],
        ["plan.issue-add", { workflow: PLAN_ID, plan: PLAN_ID, entries: [residualEntry("cli-unbound-issue")], operation: "cli-unbound-issue-add", harness: root }],
        ["plan.issue-close", {
          workflow: PLAN_ID, plan: PLAN_ID, issue: "missing-issue", disposition: "resolved", expectIssue: 0,
          evidence: { reason: "fixed", references: ["p-1"], alignmentRef: "qa-gate:accepted" }, operation: "cli-unbound-issue-close", harness: root,
        }],
      ] as const) {
        const refusedUnbound = await executeCommand(id, probe, unboundLeaf);
        expect(refusedUnbound, id).toMatchObject({ status: "refused", code: "coordination.identity-mismatch" });
      }
    } finally {
      rmSync(base, { recursive: true, force: true });
    }
  }, 30_000);
});
