/**
 * SDD/review/process (group C) navigation fixture matrix.
 * see docs/specs/architecture/agent-navigation.md
 *
 * Every GROUP_IDS command proves both ok and refused outcomes through the
 * shared fixture helper; emitted next[] runs through the real CLI, terminal
 * outcomes are checked in the shared assertion, and structurally unreachable
 * outcomes carry a source reason plus a concrete observation.
 */
import { describe, expect, test } from "bun:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, realpathSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { spawnProcess } from "../../../commands/src/effects/process.js";
import { getCommandDefinitions } from "../../../commands/src/definitions.js";
import type { CommandEnvelope, InvocationContext } from "../../../commands/src/types.js";
import { defineGroupMatrix } from "../../test/support/navigation-group-matrix.js";
import {
  regDev, run,
  type Fixture, type Probe, type UnreachableOutcome,
} from "../../test/support/fixture-matrix.js";

export const GROUP_IDS = [
  "sdd.workspace",
  "sdd.task-brief",
  "sdd.review-package",
  "sdd.check-context",
  "sdd.checkpoint",
  "sdd.resume",
  "verify.init",
  "verify.packet",
  "verify.record",
  "verify.resolve-memo",
  "verify.status",
  "verify.lock-tests",
  "verify.unlock-tests",
  "verify.bootstrap",
  "verify.doctor",
  "verify.journey",
  "worktree.verify",
  "worktree.qc-alignment",
  "review.seats",
  "lint",
  "review.run",
  "review.prepare",
  "review.seat-prompt",
  "review.tally",
  "review.report-path",
  "review.verify",
  "pr.review.post",
  "pr.checks",
  "pr.merge-gate",
  "sdd.exec",
  "worktree.cleanup",
  "review.cleanup",
] as const;

// see docs/specs/architecture/agent-navigation.md — Commands in the same top-level families that belong to other fixture groups.
const OTHER_GROUP_COMMANDS = ["worktree.register", "review.size", "review.budget", "review.validate-qc-report"] as const;

type SpawnEffect = InvocationContext["effects"]["spawn"];

const git = (cwd: string, args: string[]): string => execFileSync("git", args, { cwd, encoding: "utf8" }).trim();
function dataOf<T = Record<string, unknown>>(envelope: CommandEnvelope): T {
  if (!("data" in envelope) || envelope.data === null || typeof envelope.data !== "object" || Array.isArray(envelope.data)) {
    return {} as T;
  }
  // see docs/specs/architecture/agent-navigation.md — Probe assertions name the ok payload type for this command.
  return envelope.data as T;
}

async function ok(promise: Promise<CommandEnvelope>): Promise<CommandEnvelope> {
  const envelope = await promise;
  assert.equal(envelope.status, "ok", `${envelope.command}: expected ok, got ${envelope.status} ${envelope.code}`);
  return envelope;
}

async function refused(promise: Promise<CommandEnvelope>): Promise<CommandEnvelope> {
  const envelope = await promise;
  assert.equal(envelope.status, "refused", `${envelope.command}: expected refused, got ${envelope.status} ${envelope.code}`);
  return envelope;
}

const unreachable = (source: string, observedStatus: "usage" | "error", observe: (f: Fixture) => Promise<CommandEnvelope>): UnreachableOutcome =>
  ({ unreachable: true, source, observedStatus, observe });

function addPlanTask(f: Fixture): void {
  writeFileSync(f.planFile, readFileSync(f.planFile, "utf8").replace(
    "# Plan A\n",
    "# Plan A\n\n## Task 1: first\n\nSatisfies: AC-1\n\n- step\n",
  ));
}

async function sddFixture(f: Fixture): Promise<{ context: string; worktree: string; sddDir: string }> {
  addPlanTask(f);
  const worktree = join(f.scratch, "feature");
  git(f.root, ["worktree", "add", "-q", "-b", "feature/walk", worktree]);
  await ok(regDev(f));
  const sddDir = join(f.harness, "sdd", f.planId);
  mkdirSync(sddDir, { recursive: true });
  const context = join(sddDir, "context.json");
  writeFileSync(context, JSON.stringify({
    planId: f.planId,
    controlHarnessRoot: f.harness,
    featureCwd: worktree,
    workingBranch: "feature/walk",
    planFile: f.planFile,
    sddDir,
  }));
  return { context, worktree, sddDir };
}

function secondCommit(f: Fixture): { base: string; head: string } {
  writeFileSync(join(f.root, "README.md"), "fixture\nchanged\n");
  git(f.root, ["add", "README.md"]);
  git(f.root, ["commit", "-q", "-m", "second"]);
  return { base: git(f.root, ["rev-parse", "HEAD~1"]), head: git(f.root, ["rev-parse", "HEAD"]) };
}

function fakePrSpawn(opts: { head: string; nodes?: unknown[]; reviews?: unknown[] }): SpawnEffect {
  return async (request) => {
    const argv = request.argv.map(String);
    const stdout = (() => {
      if (argv[0] === "gh" && argv[1] === "pr" && argv[2] === "view") {
        return JSON.stringify({
          url: "https://github.com/o/r/pull/7",
          headRefOid: opts.head,
          baseRefOid: opts.head,
          commits: [{ oid: opts.head }],
        });
      }
      if (argv[0] === "gh" && argv[1] === "pr" && argv[2] === "checks") {
        return JSON.stringify([{ name: "ci", state: "SUCCESS", bucket: "pass" }]);
      }
      if (argv[0] === "gh" && argv[1] === "api" && argv[2]?.includes("/check-runs") === true) {
        return JSON.stringify({ check_runs: [] });
      }
      if (argv[0] === "gh" && argv[1] === "api" && (argv[2]?.includes("/issues/7/comments") === true || argv[2]?.includes("/pulls/7/comments") === true)) {
        return JSON.stringify([]);
      }
      if (argv[0] === "gh" && argv[1] === "api" && argv[2] === "graphql") {
        return JSON.stringify({
          data: {
            repository: {
              pullRequest: {
                headRefOid: opts.head,
                reviewThreads: {
                  pageInfo: { hasNextPage: false, endCursor: null },
                  nodes: opts.nodes ?? [],
                },
              },
            },
          },
        });
      }
      if (argv[0] === "gh" && argv[1] === "api" && argv[2]?.includes("/reviews?per_page") === true) {
        return JSON.stringify(opts.reviews ?? []);
      }
      if (argv[0] === "gh" && argv[1] === "api" && argv.includes("POST")) {
        return JSON.stringify({ html_url: "https://github.com/o/r/pull/7#pullrequestreview-1" });
      }
      return "";
    })();
    return { exitCode: 0, signal: null, stdout, stderr: "" };
  };
}

function qcAssignment(planId: string, range: string): string {
  return `---\nexecute_as: qc-specialist\ntask_category: logic\nplan_id: ${planId}\nreview_range: "${range}"\ndiff_basis: "${range}"\n---\n`;
}

function prReport(score: string): string {
  return `---
type: pr-review
verdict: needs fixes
score_pct: ${score}
tally: { must-fix: 0, should-fix: 1, may-fix: 0, nit: 2 }
comments: posted
review_url: https://github.com/example/repo/pull/134#pullrequestreview-1
generated_at: 2026-08-24
---

body
`;
}

export const PROBES: Record<string, Probe> = {
  "sdd.workspace": {
    ok: async (f) => {
      const envelope = await ok(run(f, "sdd.workspace", { planId: f.planId }));
      assert.match(String(dataOf<{ sddDir: string }>(envelope).sddDir), new RegExp(`/sdd/${f.planId}$`));
      return envelope;
    },
    refused: async (f) => {
      const envelope = await refused(run(f, "sdd.workspace", { planId: f.planId }, { cwd: f.scratch, controlRoot: null }));
      assert.match(String("message" in envelope ? envelope.message : ""), /cannot verify the main worktree/);
      return envelope;
    },
  },
  "sdd.task-brief": {
    ok: async (f) => {
      addPlanTask(f);
      const outfile = join(f.scratch, "brief.md");
      const envelope = await ok(run(f, "sdd.task-brief", { planFile: f.planFile, taskNumber: "1", outfile }));
      assert.equal(dataOf<{ outfile: string }>(envelope).outfile, outfile);
      assert.equal(existsSync(outfile), true);
      return envelope;
    },
    refused: async (f) => {
      addPlanTask(f);
      const envelope = await refused(run(f, "sdd.task-brief", {
        planFile: f.planFile, taskNumber: "9", outfile: join(f.scratch, "missing-brief.md"),
      }));
      assert.match(String("message" in envelope ? envelope.message : ""), /task 9 not found/);
      return envelope;
    },
  },
  "sdd.review-package": {
    ok: async (f) => {
      const { base, head } = secondCommit(f);
      const outfile = join(f.scratch, "review.md");
      const envelope = await ok(run(f, "sdd.review-package", { base, head, outfile }));
      assert.equal(dataOf<{ outfile: string }>(envelope).outfile, outfile);
      assert.match(readFileSync(outfile, "utf8"), /^# Review package:/);
      return envelope;
    },
    refused: async (f) => {
      const { head } = secondCommit(f);
      const envelope = await refused(run(f, "sdd.review-package", {
        base: head, head, outfile: join(f.scratch, "empty-review.md"),
      }));
      assert.match(String("message" in envelope ? envelope.message : ""), /is empty/);
      return envelope;
    },
  },
  "sdd.check-context": {
    ok: async (f) => {
      const { context } = await sddFixture(f);
      const envelope = await ok(run(f, "sdd.check-context", { context, kind: "launch" }));
      assert.deepEqual(dataOf(envelope), { kind: "launch", planId: f.planId });
      return envelope;
    },
    refused: async (f) => {
      const { context } = await sddFixture(f);
      const envelope = await refused(run(f, "sdd.check-context", { context, kind: "source" }, { cwd: f.root }));
      assert.match(String("message" in envelope ? envelope.message : ""), /sdd\.context\.source-cwd-outside-feature/);
      return envelope;
    },
  },
  "sdd.checkpoint": {
    ok: async (f) => {
      const { context } = await sddFixture(f);
      const envelope = await ok(run(f, "sdd.checkpoint", { context, phase: "started", task: "1", operation: "op-1" }));
      assert.equal(dataOf<{ checkpoint: { operation: { phase: string } } }>(envelope).checkpoint.operation.phase, "started");
      return envelope;
    },
    refused: async (f) => {
      const { context } = await sddFixture(f);
      await ok(run(f, "sdd.checkpoint", { context, phase: "started", task: "1", operation: "op-1" }));
      const envelope = await refused(run(f, "sdd.checkpoint", { context, phase: "started", task: "1", operation: "op-2" }));
      assert.equal(envelope.code, "resume.ambiguous-operation");
      return envelope;
    },
  },
  "sdd.resume": {
    ok: async (f) => {
      const { context } = await sddFixture(f);
      const envelope = await ok(run(f, "sdd.resume", { context }));
      assert.deepEqual(dataOf<{ unfinished: number[] }>(envelope).unfinished, [1]);
      return envelope;
    },
    refused: async (f) => {
      const { context } = await sddFixture(f);
      await ok(run(f, "sdd.checkpoint", { context, phase: "started", task: "1", operation: "op-1" }));
      const envelope = await refused(run(f, "sdd.resume", { context }));
      assert.equal(envelope.code, "resume.ambiguous-operation");
      return envelope;
    },
  },
  "verify.init": {
    ok: async (f) => {
      const syncPlan = join(f.scratch, "verify-sync-plan.md");
      writeFileSync(
        syncPlan,
        "---\nverification_cadence: sync-checkpoint\nverification_surface: cli\ngoal_contract_revision: gc-1\n---\n\n## Goal Contract\n\nVerify CLI.\n\n## Verification Checkpoints\n\n- CP1: Basic check\n",
      );
      const envelope = await ok(run(f, "verify.init", {
        workflow: f.workflowId, plan: f.planId, planFile: syncPlan, harness: f.harness,
      }));
      assert.equal(dataOf<{ manifest: { verification_cadence: string } }>(envelope).manifest.verification_cadence, "sync-checkpoint");
      return envelope;
    },
    refused: async (f) => {
      const syncPlan = join(f.scratch, "verify-conflict-plan.md");
      const asyncPlan = join(f.scratch, "verify-conflict-async-plan.md");
      writeFileSync(
        syncPlan,
        "---\nverification_cadence: sync-checkpoint\nverification_surface: cli\ngoal_contract_revision: gc-1\n---\n\n## Goal Contract\n\nVerify CLI.\n\n## Verification Checkpoints\n\n- CP1: Basic check\n",
      );
      writeFileSync(
        asyncPlan,
        "---\nverification_cadence: async-sidecar\nverification_surface: cli\ngoal_contract_revision: gc-1\n---\n\n## Goal Contract\n\nVerify CLI.\n",
      );
      await ok(run(f, "verify.init", {
        workflow: f.workflowId, plan: f.planId, planFile: syncPlan, harness: f.harness,
      }));
      const envelope = await refused(run(f, "verify.init", {
        workflow: f.workflowId, plan: f.planId, planFile: asyncPlan, harness: f.harness,
      }));
      assert.equal(envelope.code, "verify.manifest-conflict");
      return envelope;
    },
  },
  "verify.packet": {
    ok: async (f) => {
      const syncPlan = join(f.scratch, "verify-pkt-plan.md");
      const obs = join(f.scratch, "obs.txt");
      writeFileSync(
        syncPlan,
        "---\nverification_cadence: sync-checkpoint\nverification_surface: cli\ngoal_contract_revision: gc-1\n---\n\n## Goal Contract\n\nVerify CLI.\n\n## Verification Checkpoints\n\n- CP1: Basic check\n",
      );
      writeFileSync(obs, "clean observation output\n");
      await ok(run(f, "verify.init", { workflow: f.workflowId, plan: f.planId, planFile: syncPlan, harness: f.harness }));
      const envelope = await ok(run(f, "verify.packet", {
        workflow: f.workflowId, cp: "CP1", observation: obs, harness: f.harness,
      }));
      assert.equal(dataOf<{ cp: string }>(envelope).cp, "CP1");
      return envelope;
    },
    refused: async (f) => {
      const syncPlan = join(f.scratch, "verify-pkt-bad-plan.md");
      const badObs = join(f.scratch, "bad.diff");
      writeFileSync(
        syncPlan,
        "---\nverification_cadence: sync-checkpoint\nverification_surface: cli\ngoal_contract_revision: gc-1\n---\n\n## Goal Contract\n\nVerify CLI.\n\n## Verification Checkpoints\n\n- CP1: Basic check\n",
      );
      writeFileSync(badObs, "diff --git a/x b/x\n@@ -1 +1 @@\n");
      await ok(run(f, "verify.init", { workflow: f.workflowId, plan: f.planId, planFile: syncPlan, harness: f.harness }));
      const envelope = await refused(run(f, "verify.packet", {
        workflow: f.workflowId, cp: "CP1", observation: badObs, harness: f.harness,
      }));
      assert.equal(envelope.code, "verify.packet-contaminated");
      return envelope;
    },
  },
  "verify.record": {
    ok: async (f) => {
      const syncPlan = join(f.scratch, "verify-rec-plan.md");
      const report = join(f.scratch, "verify-report.md");
      writeFileSync(
        syncPlan,
        "---\nverification_cadence: sync-checkpoint\nverification_surface: cli\ngoal_contract_revision: gc-1\n---\n\n## Goal Contract\n\nVerify CLI.\n\n## Verification Checkpoints\n\n- CP1: Basic check\n",
      );
      writeFileSync(report, "verified\n");
      await ok(run(f, "verify.init", { workflow: f.workflowId, plan: f.planId, planFile: syncPlan, harness: f.harness }));
      const envelope = await ok(run(f, "verify.record", {
        workflow: f.workflowId, cp: "CP1", cpSha: "abc123", verdict: "on-track", report, harness: f.harness,
      }));
      assert.equal(dataOf<{ attempt: { verdict: string } }>(envelope).attempt.verdict, "on-track");
      return envelope;
    },
    refused: async (f) => {
      const syncPlan = join(f.scratch, "verify-rec-dup-plan.md");
      writeFileSync(
        syncPlan,
        "---\nverification_cadence: sync-checkpoint\nverification_surface: cli\ngoal_contract_revision: gc-1\n---\n\n## Goal Contract\n\nVerify CLI.\n\n## Verification Checkpoints\n\n- CP1: Basic check\n",
      );
      await ok(run(f, "verify.init", { workflow: f.workflowId, plan: f.planId, planFile: syncPlan, harness: f.harness }));
      await ok(run(f, "verify.record", {
        workflow: f.workflowId, cp: "CP1", cpSha: "abc123", verdict: "on-track", attemptId: "att-fixed", harness: f.harness,
      }));
      const envelope = await refused(run(f, "verify.record", {
        workflow: f.workflowId, cp: "CP1", cpSha: "abc123", verdict: "on-track", attemptId: "att-fixed", harness: f.harness,
      }));
      assert.equal(envelope.code, "verify.attempt-duplicate");
      return envelope;
    },
  },
  "verify.resolve-memo": {
    ok: async (f) => {
      const syncPlan = join(f.scratch, "verify-memo-plan.md");
      const report = join(f.scratch, "verify-memo-report.md");
      writeFileSync(
        syncPlan,
        "---\nverification_cadence: sync-checkpoint\nverification_surface: cli\ngoal_contract_revision: gc-1\n---\n\n## Goal Contract\n\nVerify CLI.\n\n## Verification Checkpoints\n\n- CP1: Basic check\n",
      );
      writeFileSync(report, "drift observed\n");
      await ok(run(f, "verify.init", { workflow: f.workflowId, plan: f.planId, planFile: syncPlan, harness: f.harness }));
      const rec = await ok(run(f, "verify.record", {
        workflow: f.workflowId, cp: "CP1", cpSha: "abc123", verdict: "impl-drift", report, harness: f.harness,
      }));
      const memoId = dataOf<{ memo: { memo_id: string } }>(rec).memo.memo_id;
      const envelope = await ok(run(f, "verify.resolve-memo", {
        workflow: f.workflowId, memo: memoId, disposition: "owner-waived", reason: "accepted", harness: f.harness,
      }));
      assert.equal(dataOf<{ memo: { status: string } }>(envelope).memo.status, "resolved");
      return envelope;
    },
    refused: async (f) => {
      const syncPlan = join(f.scratch, "verify-memo-bad-plan.md");
      writeFileSync(
        syncPlan,
        "---\nverification_cadence: sync-checkpoint\nverification_surface: cli\ngoal_contract_revision: gc-1\n---\n\n## Goal Contract\n\nVerify CLI.\n\n## Verification Checkpoints\n\n- CP1: Basic check\n",
      );
      await ok(run(f, "verify.init", { workflow: f.workflowId, plan: f.planId, planFile: syncPlan, harness: f.harness }));
      const envelope = await refused(run(f, "verify.resolve-memo", {
        workflow: f.workflowId, memo: "memo-999", disposition: "owner-waived", reason: "missing", harness: f.harness,
      }));
      assert.equal(envelope.code, "verify.memo-not-found");
      return envelope;
    },
  },
  "verify.status": {
    ok: async (f) => {
      const envelope = await ok(run(f, "verify.status", { workflow: f.workflowId, harness: f.harness }));
      assert.equal(dataOf<{ exists: boolean }>(envelope).exists, false);
      return envelope;
    },
    refused: unreachable(
      "packages/commands/src/families/verify.ts execute(status) returns ok with exists: false when no manifest exists; unsafe workflow ids fail assertSafePathComponent with status: 'refused' (verify.invalid-input, exit 1), and an unresolvable harness root returns status: 'refused' (verify.harness-unresolved, exit 1). A blank workflow id fails schema admission with status: 'usage' (exit 2).",
      "usage",
      (f) => run(f, "verify.status", { workflow: "", harness: f.harness }),
    ),
  },
  "verify.lock-tests": {
    ok: async (f) => {
      const testFile = join(f.root, "README.md");
      assert.equal(existsSync(testFile), true);
      const envelope = await ok(run(f, "verify.lock-tests", {
        paths: "README.md",
        reason: "lock fixture contract",
        harness: f.harness,
      }));
      assert.deepEqual(dataOf<{ added: string[] }>(envelope).added, ["README.md"]);
      return envelope;
    },
    refused: async (f) => {
      const envelope = await refused(run(f, "verify.lock-tests", {
        paths: "../outside.test.ts",
        harness: f.harness,
      }));
      assert.equal(envelope.code, "verify.invalid-input");
      return envelope;
    },
  },
  "verify.unlock-tests": {
    ok: async (f) => {
      await ok(run(f, "verify.lock-tests", {
        paths: "README.md",
        reason: "lock fixture contract",
        harness: f.harness,
      }));
      const envelope = await ok(run(f, "verify.unlock-tests", {
        paths: "README.md",
        reason: "fixture unlocked",
        actor: "pm",
        harness: f.harness,
      }));
      assert.deepEqual(dataOf<{ unlocked: string[] }>(envelope).unlocked, ["README.md"]);
      return envelope;
    },
    refused: async (f) => {
      const envelope = await refused(run(f, "verify.unlock-tests", {
        paths: "README.md",
        harness: f.harness,
      }));
      assert.equal(envelope.code, "verify.invalid-input");
      return envelope;
    },
  },
  "verify.bootstrap": {
    ok: async (f) => {
      const envelope = await ok(run(f, "verify.bootstrap", {
        projectDir: f.root,
        app: "fixture-app",
        harness: f.harness,
      }));
      assert.equal(dataOf<{ skill_name: string }>(envelope).skill_name, "verify-fixture-app");
      return envelope;
    },
    refused: async (f) => {
      const envelope = await refused(run(f, "verify.bootstrap", {
        projectDir: f.root,
        app: "../escape",
        harness: f.harness,
      }));
      assert.equal(envelope.code, "verify.invalid-input");
      return envelope;
    },
  },
  "verify.doctor": {
    ok: async (f) => {
      await ok(run(f, "verify.bootstrap", {
        projectDir: f.root,
        app: "fixture-app",
        harness: f.harness,
      }));
      const envelope = await ok(run(f, "verify.doctor", {
        projectDir: f.root,
        app: "fixture-app",
        harness: f.harness,
      }));
      assert.equal(typeof dataOf<{ ok: boolean }>(envelope).ok, "boolean");
      return envelope;
    },
    refused: async (f) => {
      const envelope = await refused(run(f, "verify.doctor", {
        projectDir: f.root,
        app: "../escape",
        harness: f.harness,
      }));
      assert.equal(envelope.code, "verify.invalid-input");
      return envelope;
    },
  },
  "verify.journey": {
    ok: async (f) => {
      const envelope = await ok(run(f, "verify.journey", {
        workflow: "wf-journey-nav",
        scenario: "smoke-check",
        outcome: "passed",
        abilityToFail: "fails when smoke endpoint returns non-zero",
        harness: f.harness,
      }));
      assert.equal(dataOf<{ outcome: string }>(envelope).outcome, "passed");
      return envelope;
    },
    refused: async (f) => {
      const envelope = await refused(run(f, "verify.journey", {
        workflow: "wf-journey-nav",
        scenario: "smoke-check",
        command: "bun test packages/engine/src/sample.test.ts",
        harness: f.harness,
      }));
      assert.equal(envelope.code, "verify.invalid-input");
      return envelope;
    },
  },
  "worktree.verify": {
    ok: async (f) => {
      const envelope = await ok(run(f, "worktree.verify", {
        l2: true, tracks: [{ worktreePath: f.root, workingBranch: "main" }],
      }));
      assert.equal(dataOf<{ ok: boolean }>(envelope).ok, true);
      return envelope;
    },
    refused: async (f) => {
      const envelope = await refused(run(f, "worktree.verify", {
        planId: f.planId, workflow: "missing-workflow", harness: f.harness,
      }));
      assert.equal(envelope.code, "worktree.l1.workflow-not-found");
      return envelope;
    },
  },
  "worktree.qc-alignment": {
    ok: async (f) => {
      const first = join(f.scratch, "qc1.md");
      const second = join(f.scratch, "qc2.md");
      writeFileSync(first, qcAssignment(f.planId, "merge-base: main + tip: HEAD"));
      writeFileSync(second, qcAssignment(f.planId, "merge-base: main + tip: HEAD"));
      const envelope = await ok(run(f, "worktree.qc-alignment", { files: [first, second] }));
      assert.equal(dataOf<{ assignments: unknown[] }>(envelope).assignments.length, 2);
      return envelope;
    },
    refused: async (f) => {
      const first = join(f.scratch, "qc1.md");
      const second = join(f.scratch, "qc2.md");
      writeFileSync(first, qcAssignment(f.planId, "merge-base: main + tip: HEAD"));
      writeFileSync(second, qcAssignment(f.planId, "merge-base: main + tip: HEAD~1"));
      const envelope = await refused(run(f, "worktree.qc-alignment", { files: [first, second] }));
      assert.equal(envelope.code, "qc.alignment.mismatch");
      assert.match(JSON.stringify(envelope.details ?? {}), /qc\.alignment\.mismatch/);
      return envelope;
    },
  },
  "review.seats": {
    ok: async (f) => {
      const assignment = join(f.scratch, "assignment.md");
      writeFileSync(assignment, "---\nexecute_as: fullstack-dev\ndelegation: forbidden\ntask_category: logic\nexecution_mode: sdd\nworking_branch: feature/walk\n---\n\n## Assignment\n");
      const envelope = await ok(run(f, "review.seats", { assignmentFile: assignment, risks: ["none"] }));
      assert.equal(dataOf<{ n: number }>(envelope).n, 1);
      return envelope;
    },
    refused: async (f) => {
      const assignment = join(f.scratch, "assignment.md");
      writeFileSync(assignment, "---\nexecute_as: fullstack-dev\ndelegation: forbidden\ntask_category: logic\nexecution_mode: sdd\nworking_branch: feature/walk\n---\n\n## Assignment\n");
      const envelope = await refused(run(f, "review.seats", { assignmentFile: assignment }));
      assert.equal(envelope.code, "review-selection.risks.missing");
      return envelope;
    },
  },
  lint: {
    ok: async (f) => {
      const envelope = await ok(run(f, "lint", { target: f.planFile, type: "plan", profile: "mstar" }));
      assert.deepEqual(dataOf<{ results: Array<{ violations: unknown[] }> }>(envelope).results[0]?.violations, []);
      return envelope;
    },
    refused: async (f) => {
      const file = join(f.scratch, "bad-plan.md");
      writeFileSync(file, "# Not a plan\n");
      const envelope = await refused(run(f, "lint", { target: file, type: "plan", profile: "mstar" }));
      assert.equal(envelope.code, "lint.plan.frontmatter.absent");
      assert.match(JSON.stringify(envelope.details ?? {}), /lint\.plan\.frontmatter\.absent/);
      return envelope;
    },
  },
  "review.run": {
    ok: async (f) => {
      const { base, head } = secondCommit(f);
      const diffFile = join(f.scratch, "prepared.diff");
      writeFileSync(diffFile, "diff --git a/README.md b/README.md\n");
      const envelope = await ok(run(f, "review.run", {
        target: `diff:${base}..${head}`,
        diffFile,
        reviewsDir: join(f.scratch, "reviews"),
        date: "2026-12-01",
      }, { spawn: spawnProcess }));
      assert.match(String(dataOf<{ runDir: string }>(envelope).runDir), /2026-12-01-diff-/);
      assert.ok(Array.isArray(envelope.next) && envelope.next.length > 0);
      return envelope;
    },
    refused: async (f) => {
      const diffFile = join(f.scratch, "prepared.diff");
      writeFileSync(diffFile, "diff --git a/README.md b/README.md\n");
      const envelope = await refused(run(f, "review.run", {
        target: "diff:HEAD..missing",
        diffFile,
        reviewsDir: join(f.scratch, "reviews"),
        date: "2026-12-02",
      }, { spawn: spawnProcess }));
      assert.equal(envelope.code, "review.run.unresolved-head");
      return envelope;
    },
  },
  "review.prepare": {
    ok: async (f) => {
      writeFileSync(join(f.root, "README.md"), "fixture\nchanged\n");
      const envelope = await ok(run(f, "review.prepare", { workingTree: true }, { spawn: spawnProcess }));
      assert.equal(dataOf<{ worktreePath: string }>(envelope).worktreePath, realpathSync(f.root));
      return envelope;
    },
    refused: async (f) => {
      const envelope = await refused(run(f, "review.prepare", { branch: "missing-branch" }, { spawn: spawnProcess }));
      assert.equal(envelope.code, "prreview.preflight.refs-unresolved");
      return envelope;
    },
  },
  "review.seat-prompt": {
    ok: async (f) => {
      const skillRoot = join(f.root, "skills/mstar-audit");
      mkdirSync(join(skillRoot, "references"), { recursive: true });
      const envelope = await ok(run(f, "review.seat-prompt", {
        stage: "1", domain: "backend", seat: "7", worktree: f.root, skillRoot,
      }));
      assert.match(String(dataOf<{ prompt: string }>(envelope).prompt), /Stage 1/);
      return envelope;
    },
    refused: unreachable(
      "packages/commands/src/families/pr-review.impl.ts execute(seat-prompt) has only UsageError (status usage) and an uncaught TypeError (status error); it returns no refusalEnvelope.",
      "usage",
      (f) => run(f, "review.seat-prompt", {
        stage: "3", domain: "d", seat: "s", worktree: f.root, skillRoot: join(f.root, "skills/mstar-audit"),
      }),
    ),
  },
  "review.tally": {
    ok: async (f) => {
      const findings = join(f.scratch, "findings.json");
      writeFileSync(findings, JSON.stringify([{ mergeClass: "nit" }]));
      const envelope = await ok(run(f, "review.tally", {
        findings, requiredDomains: "persist", openedDomains: "persist", diffBasis: "readable",
      }));
      assert.equal(dataOf<{ verdict: string }>(envelope).verdict, "ship it");
      return envelope;
    },
    refused: unreachable(
      "packages/commands/src/families/pr-review.impl.ts execute(tally) collects faults into UsageError (status usage); computePrTally has no refusal branch, so no status refused path exists.",
      "usage",
      (f) => run(f, "review.tally", { findings: join(f.scratch, "missing.json") }),
    ),
  },
  "review.report-path": {
    ok: async (f) => {
      const reviewsDir = join(f.scratch, "reviews");
      const envelope = await ok(run(f, "review.report-path", { reviewsDir, target: "pr:9", date: "2026-08-24" }));
      assert.equal(dataOf<{ path: string }>(envelope).path, join(reviewsDir, "2026-08-24-pr9", "report.md"));
      return envelope;
    },
    refused: unreachable(
      "packages/commands/src/families/pr-review.impl.ts execute(report-path) throws UsageError for invalid target/date/stage (status usage); no refusalEnvelope is constructed.",
      "usage",
      (f) => run(f, "review.report-path", { target: "sha:deadbeef" }),
    ),
  },
  "review.verify": {
    ok: async (f) => {
      const file = join(f.scratch, "report.md");
      writeFileSync(file, prReport("85"));
      const envelope = await ok(run(f, "review.verify", { reportFile: file }));
      assert.equal(dataOf<{ ok: boolean }>(envelope).ok, true);
      return envelope;
    },
    refused: async (f) => {
      const file = join(f.scratch, "report.md");
      writeFileSync(file, prReport("90"));
      const envelope = await refused(run(f, "review.verify", { reportFile: file }));
      assert.equal(envelope.code, "review.verify.invalid");
      assert.match(JSON.stringify(envelope.details ?? {}), /prreview\.report\.score-mismatch/);
      return envelope;
    },
  },
  "pr.review.post": {
    ok: async (f) => {
      const head = git(f.root, ["rev-parse", "HEAD"]);
      const bodyFile = join(f.scratch, "body.md");
      writeFileSync(bodyFile, "Review body\n");
      const envelope = await ok(run(f, "pr.review.post", {
        pr: "7", bodyFile, provider: "github",
      }, { spawn: fakePrSpawn({ head }) }));
      assert.equal(dataOf<{ posted: boolean }>(envelope).posted, true);
      return envelope;
    },
    refused: async (f) => {
      const bodyFile = join(f.scratch, "body.md");
      writeFileSync(bodyFile, "Review body\n");
      const envelope = await refused(run(f, "pr.review.post", {
        pr: "7", bodyFile, provider: "no-such-provider",
      }));
      assert.equal(envelope.code, "pr.review.post.unsupported-provider");
      return envelope;
    },
  },
  "pr.checks": {
    ok: async (f) => {
      const head = git(f.root, ["rev-parse", "HEAD"]);
      const envelope = await ok(run(f, "pr.checks", {
        pr: "7", provider: "github",
      }, { spawn: fakePrSpawn({ head }) }));
      assert.equal(dataOf<{ settled: boolean }>(envelope).settled, true);
      return envelope;
    },
    refused: async (f) => {
      const envelope = await refused(run(f, "pr.checks", {
        pr: "7", provider: "no-such-provider",
      }));
      assert.equal(envelope.code, "pr.checks.unsupported-provider");
      return envelope;
    },
  },
  "pr.merge-gate": {
    ok: async (f) => {
      const head = git(f.root, ["rev-parse", "HEAD"]);
      const envelope = await ok(run(f, "pr.merge-gate", {
        pr: "7", provider: "github",
      }, { spawn: fakePrSpawn({ head }) }));
      assert.equal(dataOf<{ mergeAllowed: boolean }>(envelope).mergeAllowed, true);
      return envelope;
    },
    refused: async (f) => {
      const head = git(f.root, ["rev-parse", "HEAD"]);
      const envelope = await refused(run(f, "pr.merge-gate", {
        pr: "7", provider: "github",
      }, {
        spawn: fakePrSpawn({
          head,
          nodes: [{ id: "PRRT_1", isResolved: false, isOutdated: false, path: "README.md", line: 1, comments: { nodes: [] } }],
        }),
      }));
      assert.equal(envelope.code, "pr.merge-gate.unresolved");
      const unresolved = envelope.details?.unresolved;
      assert.ok(Array.isArray(unresolved));
      assert.equal(unresolved.length, 1);
      return envelope;
    },
  },
  "sdd.exec": {
    ok: async (f) => {
      const { context, worktree } = await sddFixture(f);
      const previous = process.env.MSTAR_RUN_ORIGIN;
      process.env.MSTAR_RUN_ORIGIN = JSON.stringify({ runId: "run-fixture", startedAt: "2026-12-10T00:00:00.000Z" });
      try {
        const envelope = await ok(run(f, "sdd.exec", {
          context,
          argv: [process.execPath, "-e", "process.stdout.write('child-ok')"],
        }, { spawn: spawnProcess }));
        assert.equal(dataOf<{ stdout: string }>(envelope).stdout, "child-ok");
        assert.equal(existsSync(worktree), true);
        return envelope;
      } finally {
        if (previous === undefined) delete process.env.MSTAR_RUN_ORIGIN;
        else process.env.MSTAR_RUN_ORIGIN = previous;
      }
    },
    refused: async (f) => {
      const { context } = await sddFixture(f);
      const previous = process.env.MSTAR_RUN_ORIGIN;
      delete process.env.MSTAR_RUN_ORIGIN;
      try {
        const envelope = await refused(run(f, "sdd.exec", {
          context,
          argv: [process.execPath, "-e", "process.exit(0)"],
        }, { spawn: spawnProcess }));
        assert.equal(envelope.code, "sdd.exec.run-origin-missing");
        return envelope;
      } finally {
        if (previous !== undefined) process.env.MSTAR_RUN_ORIGIN = previous;
      }
    },
  },
  "review.cleanup": {
    ok: async (f) => {
      const worktree = join(f.scratch, "review-wt");
      git(f.root, ["worktree", "add", "-q", "-b", "review/walk", worktree]);
      writeFileSync(join(f.scratch, ".review-wt.prreview.json"), JSON.stringify({
        reviewBranch: "review/walk",
        repoRoot: f.root,
        reportSaved: true,
      }));
      return ok(run(f, "review.cleanup", {
        worktreePath: worktree, branch: "review/walk", reportSaved: true,
      }, { spawn: spawnProcess }));
    },
    refused: unreachable(
      "packages/commands/src/families/pr-review.impl.ts execute(worktree-cleanup) throws for a missing sidecar or mismatched branch and returns no refusalEnvelope.",
      "error",
      (f) => run(f, "review.cleanup", {
        worktreePath: join(f.scratch, "missing-review-wt"), branch: "review/walk",
      }, { spawn: spawnProcess }),
    ),
  },
  "worktree.cleanup": {
    ok: async (f) => {
      await ok(regDev(f));
      const envelope = await ok(run(f, "worktree.cleanup", {
        workflow: f.workflowId, harness: f.harness,
      }, { spawn: spawnProcess }));
      assert.equal(dataOf<{ dryRun: boolean }>(envelope).dryRun, true);
      return envelope;
    },
    refused: async (f) => {
      const envelope = await refused(run(f, "worktree.cleanup", {
        workflow: "missing-workflow", harness: f.harness,
      }, { spawn: spawnProcess }));
      assert.equal(envelope.code, "coordination.workflow-not-found");
      return envelope;
    },
  },
};

describe("group C inventory", () => {
  test("family commands match GROUP_IDS so removals and unproven additions fail closed", () => {
    const live = getCommandDefinitions().map((definition) => definition.id);
    for (const id of GROUP_IDS) expect(live).toContain(id);
    const family = live.filter((id) =>
      id.startsWith("sdd.") || id.startsWith("verify.") || id.startsWith("pr.") || id === "lint"
      || id.startsWith("worktree.") || id.startsWith("review."));
    const proven = family.filter((id) => !(OTHER_GROUP_COMMANDS as readonly string[]).includes(id)).sort();
    expect(proven).toEqual([...GROUP_IDS].sort());
  });
});

defineGroupMatrix("group C sdd/review/process navigation fixtures", GROUP_IDS, PROBES);
