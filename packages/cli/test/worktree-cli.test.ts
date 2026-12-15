import { describe, expect, test } from "bun:test";
import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { cliEnv, runCli, withTempDir, type RunResult } from "./harness";
import { cliEnvelope, expectUsageDiagnostic, violationCodes } from "./support/cli-assertions";

const CLI_ROOT = resolve(import.meta.dir, "..");
const WORKFLOW_ID = "wf-1";

interface CommandOutput {
  version: number;
  command: string;
  status: string;
  code: string;
  exitCode: number;
  message?: string;
  data?: Record<string, unknown>;
  details?: Record<string, unknown>;
}

function commandOutput(result: RunResult): CommandOutput {
  const value: unknown = JSON.parse(result.stdout);
  if (value === null || typeof value !== "object" || Array.isArray(value)) {
    throw new Error(`expected command envelope on stdout, received ${JSON.stringify(result.stdout)}`);
  }
  return value as CommandOutput;
}

function expectOutput(
  result: RunResult,
  status: string,
  code: string,
  exitCode: number,
  command = "worktree.verify",
): CommandOutput {
  const output = commandOutput(result);
  expect(output).toMatchObject({ version: 1, command, status, code, exitCode });
  return output;
}

function tmpRoot(prefix: string): string {
  return mkdtempSync(join(tmpdir(), prefix));
}

function git(args: string[], cwd: string): string {
  return execFileSync("git", args, { cwd, encoding: "utf8" }).trim();
}

/**
 * Create a git repo at `root` (base commit) + a linked worktree at
 * `root/linked` on branch `feature/plan-a`. Returns the linked worktree
 * path; the repo root doubles as the main worktree in fixtures.
 */
function worktreeFixture(root: string): string {
  git(["init", "-q"], root);
  git(["config", "user.email", "worktree-cli-test@example.com"], root);
  git(["config", "user.name", "Worktree CLI Test"], root);
  writeFileSync(join(root, "base.txt"), "base\n");
  git(["add", "-A"], root);
  git(["commit", "-q", "-m", "base commit"], root);
  const linked = join(root, "linked");
  git(["worktree", "add", "-q", linked, "-b", "feature/plan-a"], root);
  return linked;
}

function topologyFixture(
  root: string,
  opts: { nested?: boolean } = {},
): { linked: string; delivery: string; mainBranch: string; featureBranch: string } {
  git(["init", "-q"], root);
  git(["config", "user.email", "worktree-cli-test@example.com"], root);
  git(["config", "user.name", "Worktree CLI Test"], root);
  writeFileSync(join(root, "base.txt"), "base\n");
  git(["add", "-A"], root);
  git(["commit", "-q", "-m", "base commit"], root);
  const mainBranch = git(["branch", "--show-current"], root);
  const linked = opts.nested === true ? join(root, "nested-checkouts", "wt-plan-a") : join(root, "linked");
  git(["worktree", "add", "-q", linked, "-b", "feature/plan-a"], root);
  const delivery = join(root, "delivery");
  git(["worktree", "add", "-q", "--detach", delivery, "HEAD"], root);
  return { linked, delivery, mainBranch, featureBranch: "feature/plan-a" };
}

/**
 * Seed the ACTIVE execution graph through engine domain operations, then bind
 * its coordinator using the public CLI. No status/snapshot JSON is authority.
 */
/**
 * Seed an ACTIVE execution graph through engine domain operations, then bind
 * its coordinator using the public CLI. No status/snapshot JSON is authority.
 */
function writeSnapshot(dir: string, doc: Record<string, unknown>, workflowId: string = WORKFLOW_ID): void {
  const startedAt = "2026-10-10T00:00:00.000Z";
  const type = doc.type === "iteration" ? "iteration" : "plan";
  const snapshot = {
    schema_version: 1, id: workflowId, type, status: "running", started_at: startedAt, updated_at: startedAt,
    branch: doc.branch, delivery_worktree_path: doc.delivery_worktree_path,
    plans: Array.isArray(doc.plans) ? doc.plans : [],
  };
  const setup = `
    import { existsSync } from "node:fs";
    import { initializeStore } from "@mstar-harness/engine/kernel";
import { createExecutionWorkflow, readExecutionAuthority } from "@mstar-harness/engine/workflow";
    const context = { harnessDir: ${JSON.stringify(dir)} };
    if (!existsSync(context.harnessDir + "/store.db")) {
      const store = await initializeStore(context); store.close();
    }
    const initial = await readExecutionAuthority(context);
    const workflowId = ${JSON.stringify(workflowId)};
    const startedAt = ${JSON.stringify(startedAt)};
    const created = await createExecutionWorkflow(
      { harnessDir: context.harnessDir, caller: { sessionId: "fixture-creator-" + workflowId, role: "coordinator", workflowId, planId: null } },
      {
        entry: { id: workflowId, type: ${JSON.stringify(type)}, status: "running", started_at: startedAt, dir: "workflows/" + workflowId },
        snapshot: ${JSON.stringify(snapshot)},
        expected: initial.token,
        operationId: "create-" + workflowId,
      },
    );
    process.stdout.write(created.data.workflows.find((workflow) => workflow.state.id === workflowId).workflowToken);
  `;
  const proc = Bun.spawnSync([process.execPath, "-e", setup], { cwd: CLI_ROOT, env: cliEnv(), stdout: "pipe", stderr: "pipe" });
  if (proc.exitCode !== 0) throw new Error(`ACTIVE fixture registration failed: ${proc.stderr.toString()}`);
  const workflowToken = proc.stdout.toString().trim();
  if (workflowToken.length === 0) throw new Error("ACTIVE fixture registration returned no workflow token");
  const bound = runCli([
    "workflow", "resume", "--workflow", workflowId, "--operation", `bind-${workflowId}`,
    "--harness", dir, "--session-id", `fixture-creator-${workflowId}`,
  ], { cwd: dir });
  if (bound.exitCode !== 0) throw new Error(`ACTIVE coordinator bind failed: ${bound.stdout}${bound.stderr}`);
}


/** Base snapshot doc: single running workflow with the given plans. */
function snapshotDoc(plans: unknown[], extra: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    schema_version: 1,
    id: WORKFLOW_ID,
    type: "iteration",
    status: "running",
    // The real producer stamps PREPARE_PHASE at registration; a fixture that
    // omits it makes every reader advertise the derived-phase diagnostic on
    // stderr instead of exercising the L1 checks silently.
    phase: "phase-1-prepare",
    started_at: "2026-08-08",
    updated_at: "2026-08-08",
    plans,
    ...extra,
  };
}

function iterationSnapshotDoc(
  topo: ReturnType<typeof topologyFixture>,
  plans: unknown[],
  extra: Record<string, unknown> = {},
): Record<string, unknown> {
  return snapshotDoc(plans, {
    branch: { base: topo.mainBranch, target: topo.mainBranch },
    delivery_worktree_path: topo.delivery,
    ...extra,
  });
}

function standaloneSnapshotDoc(mainBranch: string, plans: unknown[], extra: Record<string, unknown> = {}): Record<string, unknown> {
  return snapshotDoc(plans, { type: "plan", branch: { base: mainBranch }, ...extra });
}

const PLAN_A = (worktreePath: string, workingBranch = "feature/plan-a") => ({
  id: "plan-a",
  title: "Plan A",
  file: "plans/plan-a.md",
  status: "InProgress",
  metadata: { worktree_path: worktreePath, working_branch: workingBranch },
});

describe("mstar worktree check — L1 (main residency + delivery + feature isolation)", () => {
  test("full topology: lease worktree on the lease branch → OK, exit 0, prints main residency", () => {
    const root = tmpRoot("mstar-wt-l1-ok-");
    try {
      const topo = topologyFixture(root);
      writeSnapshot(root, iterationSnapshotDoc(topo, [PLAN_A(topo.linked)]));
      const result = runCli(
        ["worktree", "verify", "plan-a", "--workflow", WORKFLOW_ID, "--harness", root, "--main-branch", topo.mainBranch], { cwd: root });
      const output = expectOutput(result, "ok", "worktree.verify.ok", 0);
      expect(output.data).toMatchObject({ ok: true, violations: [] });
      expect(result.stderr).toBe("");
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  test("switched main refuses → worktree.main.residency-switched, exit 1", () => {
    const root = tmpRoot("mstar-wt-l1-switched-");
    try {
      const topo = topologyFixture(root);
      writeSnapshot(root, iterationSnapshotDoc(topo, [PLAN_A(topo.linked)]));
      git(["checkout", "-q", "-b", "feature/main-switch"], root);
      const result = runCli(
        ["worktree", "verify", "plan-a", "--workflow", WORKFLOW_ID, "--harness", root, "--main-branch", topo.mainBranch], { cwd: root });
      expectOutput(result, "refused", "worktree.main.residency-switched", 1);
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  test("no --main-branch and no snapshot branch.base → worktree.main.expected-branch-missing, exit 1", () => {
    const root = tmpRoot("mstar-wt-l1-noexp-");
    try {
      const topo = topologyFixture(root);
      writeSnapshot(root, snapshotDoc([PLAN_A(topo.linked)], { delivery_worktree_path: topo.delivery }));
      const result = runCli(
        ["worktree", "verify", "plan-a", "--workflow", WORKFLOW_ID, "--harness", root], { cwd: root });
      expectOutput(result, "refused", "worktree.main.expected-branch-missing", 1);
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  test("recorded main branch falls back to the explicit snapshot branch.base", () => {
    const root = tmpRoot("mstar-wt-l1-basefallback-");
    try {
      const topo = topologyFixture(root);
      writeSnapshot(root, iterationSnapshotDoc(topo, [PLAN_A(topo.linked)]));
      const result = runCli(["worktree", "verify", "plan-a", "--workflow", WORKFLOW_ID, "--harness", root], { cwd: root });
      expectOutput(result, "ok", "worktree.verify.ok", 0);
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

// retired v1 file snapshot alias subject

  test("feature worktree is the main worktree → worktree.l1.feature-equals-main, exit 1", () => {
    const root = tmpRoot("mstar-wt-l1-eqmain-");
    try {
      const topo = topologyFixture(root);
      writeSnapshot(root, iterationSnapshotDoc(topo, [PLAN_A(root, topo.mainBranch)]));
      const result = runCli(
        ["worktree", "verify", "plan-a", "--workflow", WORKFLOW_ID, "--harness", root, "--main-branch", topo.mainBranch], { cwd: root });
      const output = expectOutput(result, "refused", "worktree.l1.feature-equals-main", 1);
      expect(output.details?.violations).toContainEqual(expect.objectContaining({ code: "worktree.l1.feature-equals-main", severity: "critical" }));
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  test("lease worktree directory missing → worktree.l1.feature-missing, exit 1", () => {
    const root = tmpRoot("mstar-wt-l1-miss-");
    try {
      worktreeFixture(root);
      const mainBranch = git(["branch", "--show-current"], root);
      writeSnapshot(root, standaloneSnapshotDoc(mainBranch, [PLAN_A(join(root, "no-such-worktree"))]));
      const result = runCli(
        ["worktree", "verify", "--plan", "plan-a", "--workflow", WORKFLOW_ID, "--harness", root, "--main-branch", mainBranch], { cwd: root });
      expectOutput(result, "refused", "worktree.l1.feature-missing", 1);
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  test("branch mismatch in the lease worktree → worktree.l1.branch-mismatch, exit 1", () => {
    const root = tmpRoot("mstar-wt-l1-br-");
    try {
      const linked = worktreeFixture(root);
      const mainBranch = git(["branch", "--show-current"], root);
      writeSnapshot(root, standaloneSnapshotDoc(mainBranch, [PLAN_A(linked, "feature/wrong")]));
      const result = runCli(
        ["worktree", "verify", "--plan", "plan-a", "--workflow", WORKFLOW_ID, "--harness", root, "--main-branch", mainBranch], { cwd: root });
      expectOutput(result, "refused", "worktree.l1.branch-mismatch", 1);
      expect(commandOutput(result).message).toContain("feature/plan-a");
      expect(commandOutput(result).message).toContain("feature/wrong");
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  test("no plan row → worktree.l1.plan-not-found, exit 1", () => {
    const root = tmpRoot("mstar-wt-l1-noplan-");
    try {
      writeSnapshot(root, snapshotDoc([]));
      const result = runCli(["worktree", "verify", "--plan", "plan-a", "--workflow", WORKFLOW_ID, "--harness", root]);
      expectOutput(result, "refused", "worktree.l1.plan-not-found", 1);
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  test("iteration snapshot without delivery_worktree_path → worktree.l1.delivery-path-missing, exit 1", () => {
    const root = tmpRoot("mstar-wt-l1-intmiss-");
    try {
      const topo = topologyFixture(root);
      writeSnapshot(root, snapshotDoc([PLAN_A(topo.linked)], { branch: { base: topo.mainBranch, target: topo.mainBranch } }));
      const result = runCli(
        ["worktree", "verify", "plan-a", "--workflow", WORKFLOW_ID, "--harness", root, "--main-branch", topo.mainBranch], { cwd: root });
      expectOutput(result, "refused", "worktree.l1.delivery-path-missing", 1);
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  test("hostile workflow id (path traversal) is rejected before any read, exit 1", () => {
    const root = tmpRoot("mstar-wt-l1-traversal-");
    try {
      writeSnapshot(root, snapshotDoc([]));
      for (const bad of ["../../etc", "a/b", "..", "."]) {
        const result = runCli(["worktree", "verify", "--plan", "plan-a", "--workflow", bad, "--harness", root]);
        const output = expectOutput(result, "refused", "worktree.verify.refused", 1);
        expect(output.message).toContain("invalid workflow id");
      }
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  test("positional plan-id: worktree check <plan-id> --workflow <id> → OK, exit 0", () => {
    const root = tmpRoot("mstar-wt-l1-pos-");
    try {
      const topo = topologyFixture(root);
      writeSnapshot(root, iterationSnapshotDoc(topo, [PLAN_A(topo.linked)]));
      const result = runCli(
        ["worktree", "verify", "plan-a", "--workflow", WORKFLOW_ID, "--harness", root, "--main-branch", topo.mainBranch], { cwd: root });
      expectOutput(result, "ok", "worktree.verify.ok", 0);
      expect(result.stderr).toBe("");
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  test("ACTIVE registration refuses duplicate plan identities", () => {
    const root = tmpRoot("mstar-wt-l1-duplicate-");
    try {
      const duplicateRows = [
        PLAN_A(root),
        { plan_id: "plan-a", title: "Plan A duplicate", file: "plans/plan-a.md", status: "InProgress", metadata: PLAN_A(root).metadata },
      ];
      expect(() => writeSnapshot(root, snapshotDoc(duplicateRows))).toThrow("duplicate plan identity");
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  test("nested linked worktree inside the main checkout → OK, exit 0 (arbitrary folder name)", () => {
    const root = tmpRoot("mstar-wt-l1-nested-");
    try {
      const topo = topologyFixture(root, { nested: true });
      writeSnapshot(root, iterationSnapshotDoc(topo, [PLAN_A(topo.linked)]));
      const result = runCli(
        ["worktree", "verify", "plan-a", "--workflow", WORKFLOW_ID, "--harness", root, "--main-branch", topo.mainBranch], { cwd: root });
      expectOutput(result, "ok", "worktree.verify.ok", 0);
      expect(result.stderr).toBe("");
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  test("plain subdirectory of the main checkout as feature → worktree.l1.feature-equals-main, exit 1", () => {
    const root = tmpRoot("mstar-wt-l1-subdir-");
    try {
      git(["init", "-q"], root);
      git(["config", "user.email", "worktree-cli-test@example.com"], root);
      git(["config", "user.name", "Worktree CLI Test"], root);
      writeFileSync(join(root, "base.txt"), "base\n");
      git(["add", "-A"], root);
      git(["commit", "-q", "-m", "base commit"], root);
      const subdir = join(root, "plain-subdir");
      mkdirSync(subdir);
      const mainBranch = git(["branch", "--show-current"], root);
      writeSnapshot(root, standaloneSnapshotDoc(mainBranch, [PLAN_A(subdir, mainBranch)]));
      const result = runCli(
        ["worktree", "verify", "plan-a", "--workflow", WORKFLOW_ID, "--harness", root, "--main-branch", mainBranch], { cwd: root });
      const output = expectOutput(result, "refused", "worktree.l1.feature-equals-main", 1);
      expect(output.details?.violations).toContainEqual(expect.objectContaining({ code: "worktree.l1.feature-equals-main", severity: "critical" }));
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  test("symlink alias of the main checkout as feature → worktree.l1.feature-equals-main, exit 1", () => {
    const root = tmpRoot("mstar-wt-l1-symlink-");
    try {
      git(["init", "-q"], root);
      git(["config", "user.email", "worktree-cli-test@example.com"], root);
      git(["config", "user.name", "Worktree CLI Test"], root);
      writeFileSync(join(root, "base.txt"), "base\n");
      git(["add", "-A"], root);
      git(["commit", "-q", "-m", "base commit"], root);
      const alias = join(root, "alias");
      symlinkSync(root, alias);
      const mainBranch = git(["branch", "--show-current"], root);
      writeSnapshot(root, standaloneSnapshotDoc(mainBranch, [PLAN_A(alias, mainBranch)]));
      const result = runCli(
        ["worktree", "verify", "plan-a", "--workflow", WORKFLOW_ID, "--harness", root, "--main-branch", mainBranch], { cwd: root });
      const output = expectOutput(result, "refused", "worktree.l1.feature-equals-main", 1);
      expect(output.details?.violations).toContainEqual(expect.objectContaining({ code: "worktree.l1.feature-equals-main", severity: "critical" }));
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });
});

describe("mstar worktree check — lifecycle-owned branches from ALL active workflows (L1 caller policy)", () => {
  test("a sibling active workflow's plan branch is attributed when main differs from the recorded expectation", () => {
    const root = tmpRoot("mstar-wt-l1-sibling-int-");
    try {
      const linked = worktreeFixture(root);
      const mainBranch = git(["branch", "--show-current"], root);
      writeSnapshot(root, standaloneSnapshotDoc(mainBranch, [PLAN_A(linked)]));
      writeSnapshot(root, snapshotDoc(
        [{ id: "plan-sibling", title: "Sibling plan", file: "plans/plan-sibling.md", status: "InProgress", metadata: { working_branch: mainBranch } }],
        { id: "wf-2", type: "plan", branch: { base: mainBranch, target: mainBranch } },
      ), "wf-2");
      const result = runCli(
        ["worktree", "verify", "plan-a", "--workflow", WORKFLOW_ID, "--harness", root, "--main-branch", "recorded-main"], { cwd: root });
      const output = expectOutput(result, "refused", "worktree.main.residency-switched", 1);
      expect(output.details?.violations).toContainEqual(expect.objectContaining({
        code: "worktree.main.residency-switched",
        message: expect.stringContaining("owned by workflow wf-2"),
      }));
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

// disposition: retired file-route-only malformed sibling snapshot fixture; ACTIVE sibling state is database-backed.

// disposition: retired retained/unregistered snapshot membership subject; registry membership is ACTIVE database state.

// disposition: retired corrupt root-register JSON fixture; ACTIVE root membership is held in store.db.
});

describe("mstar worktree check — process-harness discovery starts at the verified main worktree", () => {
  test("linked cwd resolves the primary process harness even with tracked-results .mstar/ present", () => {
    const root = tmpRoot("mstar-wt-l1-discovery-");
    try {
      git(["init", "-q"], root);
      git(["config", "user.email", "worktree-cli-test@example.com"], root);
      git(["config", "user.name", "Worktree CLI Test"], root);
      // Tracked-results domain committed BEFORE the worktree add, so the
      // linked checkout legitimately shows .mstar/knowledge/ — it must not
      // win process-harness discovery (no feature-local fallback).
      mkdirSync(join(root, ".mstar", "knowledge"), { recursive: true });
      writeFileSync(join(root, ".mstar", "knowledge", "note.md"), "tracked knowledge\n");
      writeFileSync(join(root, "base.txt"), "base\n");
      git(["add", "-A"], root);
      git(["commit", "-q", "-m", "base commit"], root);
      const mainBranch = git(["branch", "--show-current"], root);
      const linked = join(root, "linked");
      git(["worktree", "add", "-q", linked, "-b", "feature/plan-a"], root);
      const delivery = join(root, "delivery");
      git(["worktree", "add", "-q", "--detach", delivery, "HEAD"], root);
      // Process SSOT written only at the MAIN root (default gitignored layout).
      writeSnapshot(
        join(root, ".mstar"),
        snapshotDoc(
          [PLAN_A(linked)],
          { branch: { base: mainBranch, target: mainBranch }, delivery_worktree_path: delivery },
        ),
      );
      // No --harness: discovery must start at the verified main worktree.
      const result = runCli(
        ["worktree", "verify", "plan-a", "--workflow", WORKFLOW_ID, "--main-branch", mainBranch], { cwd: linked });
      expectOutput(result, "ok", "worktree.verify.ok", 0);
      expect(result.stderr).toBe("");
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });
});

// disposition: retired legacy snapshot/status byte assertion; ACTIVE database rows are execution authority.

describe("mstar worktree check — L2 (parallel writable tracks)", () => {
  test("tracks with existing worktrees on the right branches → OK, exit 0", () => {
    const root = tmpRoot("mstar-wt-l2-ok-");
    try {
      const linked = worktreeFixture(root);
      const tracks = JSON.stringify([{ worktreePath: linked, workingBranch: "feature/plan-a" }]);
      const result = runCli(["worktree", "verify", "--l2", "--tracks", tracks]);
      expectOutput(result, "ok", "worktree.verify.ok", 0);
      expect(result.stderr).toBe("");
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  test("missing track worktree dir → worktree.l2.track-missing, exit 1", () => {
    const root = tmpRoot("mstar-wt-l2-miss-");
    try {
      const missing = join(root, "no-such-track");
      const tracks = JSON.stringify([{ worktreePath: missing, workingBranch: "feature/plan-a" }]);
      const result = runCli(["worktree", "verify", "--l2", "--tracks", tracks]);
      expectOutput(result, "refused", "worktree.l2.track-missing", 1);
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  test("track branch mismatch → worktree.l2.branch-mismatch, exit 1", () => {
    const root = tmpRoot("mstar-wt-l2-br-");
    try {
      const linked = worktreeFixture(root);
      const tracks = JSON.stringify([{ worktreePath: linked, workingBranch: "feature/other" }]);
      const result = runCli(["worktree", "verify", "--l2", "--tracks", tracks]);
      expectOutput(result, "refused", "worktree.l2.branch-mismatch", 1);
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  test("empty tracks array → worktree.l2.no-tracks, exit 1", () => {
    const result = runCli(["worktree", "verify", "--l2", "--tracks", "[]"]);
    expectOutput(result, "refused", "worktree.l2.no-tracks", 1);
  });

  test("--l2 without --tracks → usage, exit 2", () => {
    const result = runCli(["worktree", "verify", "--l2"]);
    const output = expectOutput(result, "usage", "command.invalid-input", 2);
    expect(output.message).toContain("--tracks");
  });

  test("--tracks invalid JSON → usage, exit 2", () => {
    const result = runCli(["worktree", "verify", "--l2", "--tracks", "{not json"]);
    const output = expectOutput(result, "usage", "command.invalid-input", 2);
    const diagnostics = output.details?.diagnostics as Array<{ path: string; code: string }>;
    expect(diagnostics).toMatchObject([{ path: "tracks", code: "invalid_json" }]);
  });

  test("--tracks not an array → usage, exit 2", () => {
    const result = runCli(["worktree", "verify", "--l2", "--tracks", '{"worktreePath": "/x"}' ]);
    const output = expectOutput(result, "usage", "command.invalid-input", 2);
    const diagnostics = output.details?.diagnostics as Array<{ path: string; code: string }>;
    expect(diagnostics).toMatchObject([{ path: "tracks", code: "invalid_type" }]);
  });

  test("--tracks entry missing workingBranch → usage, exit 2", () => {
    const result = runCli(["worktree", "verify", "--l2", "--tracks", '[{"worktreePath": "/abs/path"}]']);
    const output = expectOutput(result, "usage", "command.invalid-input", 2);
    const diagnostics = output.details?.diagnostics as Array<{ path: string; code: string }>;
    expect(diagnostics).toMatchObject([{ path: "tracks[0].workingBranch", code: "invalid_type" }]);
  });
});


describe("mstar worktree check — final PR tree (--delivery-check)", () => {
  function boundaryFixture(root: string): { repo: string; base: string } {
    git(["init", "-q"], root);
    git(["config", "user.email", "worktree-cli-test@example.com"], root);
    git(["config", "user.name", "Worktree CLI Test"], root);
    writeFileSync(join(root, "base.txt"), "base\n");
    git(["add", "-A"], root);
    git(["commit", "-q", "-m", "base commit"], root);
    return { repo: root, base: git(["rev-parse", "HEAD"], root) };
  }

  function commitFiles(repo: string, files: Record<string, string | null>, message: string): string {
    for (const [name, content] of Object.entries(files)) {
      if (content === null) rmSync(join(repo, name), { force: true });
      else writeFileSync(join(repo, name), content);
    }
    git(["add", "-A"], repo);
    git(["commit", "-q", "-m", message], repo);
    return git(["rev-parse", "HEAD"], repo);
  }

  test("a red intermediate commit does not block a green final tree", () => {
    const root = tmpRoot("mstar-wt-delivery-final-");
    try {
      const { repo, base } = boundaryFixture(root);
      commitFiles(repo, { "ready.txt": "red\n" }, "intermediate red");
      commitFiles(repo, { "ready.txt": "green\n" }, "final green");
      const result = runCli(["worktree", "verify", "--delivery-check", JSON.stringify({ repo, head: "HEAD", testCommand: "test \"$(cat ready.txt)\" = green" })]);
      const output = expectOutput(result, "ok", "worktree.verify.ok", 0);
      expect(output.data?.violations).toEqual([]);
      expect(base).not.toBe(git(["rev-parse", "HEAD"], repo));
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  test("a red final tree names the head and command", () => {
    const root = tmpRoot("mstar-wt-delivery-red-");
    try {
      const { repo } = boundaryFixture(root);
      const head = commitFiles(repo, { "ready.txt": "red\n" }, "final red");
      const result = runCli(["worktree", "verify", "--delivery-check", JSON.stringify({ repo, head: "HEAD", testCommand: "test -f missing.txt" })]);
      const output = expectOutput(result, "refused", "worktree.delivery.failed", 1);
      expect(output.message).toContain(head.slice(0, 12));
      expect(output.message).toContain("testCommand");
      expect(violationCodes(result)).toEqual(["worktree.delivery.failed"]);
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  test("malformed JSON and invalid members refuse at the input boundary", () => {
    const malformed = runCli(["worktree", "verify", "--delivery-check", "{not json"]);
    const diagnostics = expectOutput(malformed, "usage", "command.invalid-input", 2).details?.diagnostics as Array<{ path: string; code: string }>;
    expect(diagnostics).toMatchObject([{ path: "deliveryCheck", code: "invalid_json" }]);
    const missing = runCli(["worktree", "verify", "--delivery-check", JSON.stringify({ repo: "/abs/repo", head: "HEAD" })]);
    const missingDiagnostics = expectOutput(missing, "usage", "command.invalid-input", 2).details?.diagnostics as Array<{ path: string }>;
    expect(missingDiagnostics.map((entry) => entry.path)).toContain("deliveryCheck.testCommand");
    for (const timeoutMs of [0, 2_147_483_648]) {
      const invalid = runCli(["worktree", "verify", "--delivery-check", JSON.stringify({ repo: "/abs/repo", head: "HEAD", testCommand: "true", timeoutMs })]);
      const invalidDiagnostics = expectOutput(invalid, "usage", "command.invalid-input", 2).details?.diagnostics as Array<{ path: string }>;
      expect(invalidDiagnostics.map((entry) => entry.path)).toContain("deliveryCheck.timeoutMs");
    }
  });

  // see packages/engine/src/domains/workflow/delivery-check.ts (deliveryCleanupTimeoutMs) - no payload field carries the
  // cleanup budget, so the environment knob is the only CLI path into it and an invalid value still refuses.
  test("an out-of-range cleanup budget from the environment refuses the delivery check", () => {
    const root = tmpRoot("mstar-wt-delivery-cleanup-budget-");
    try {
      const { repo } = boundaryFixture(root);
      const result = runCli(
        ["worktree", "verify", "--delivery-check", JSON.stringify({ repo, head: "HEAD", testCommand: "true" })],
        { env: { MSTAR_GIT_CLEANUP_TIMEOUT_MS: "0" } },
      );
      expect(violationCodes(result)).toEqual(["worktree.delivery.options-invalid"]);
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  test("--delivery-check conflicts with every other selector", () => {
    const payload = JSON.stringify({ repo: "/abs/repo", head: "HEAD", testCommand: "true" });
    for (const [args, token] of [
      [["worktree", "verify", "--l2", "--tracks", "[]", "--delivery-check", payload], "l2=true"],
      [["worktree", "verify", "--control-clean", "--delivery-check", payload], "controlClean=true"],
    ] as const) {
      const output = expectOutput(runCli([...args]), "usage", "command.invalid-input", 2);
      expect(output.message).toContain("deliveryCheck");
      expect(output.message).toContain(token);
    }
  });
});

// ---------------------------------------------------------------------------
// mstar worktree qc-alignment — byte-identical alignment fields (audit-004)
// see packages/engine/src/domains/workflow/worktree.ts
// ---------------------------------------------------------------------------

/** One QC Assignment fixture with the three alignment front matter keys — the
 * canonical PM template shape; real QC/QA packs use it.
 * see docs/knowledge/architecture-patterns/shared-frontmatter-declaration-reader.md
 */
function qcAssignmentFixture(planId: string, range: string): string {
  return `---
execute_as: qc-specialist
task_category: logic
plan_id: ${planId}
review_range: "${range}"
diff_basis: "${range}"
---
`;
}

describe("mstar worktree qc-alignment — QC/QA alignment fields (audit-004)", () => {
  test("real-shape tri pack: 3 assignments, front matter fields, byte-identical (exit 0)", () => {
    withTempDir("mstar-slice4-cli-", (dir) => {
      for (const name of ["qc1.md", "qc2.md", "qc3.md"]) {
        writeFileSync(join(dir, name), qcAssignmentFixture("20260816-audit-004", "merge-base: main + tip: HEAD"));
      }
      const result = runCli(["worktree", "qc-alignment", join(dir, "qc1.md"), join(dir, "qc2.md"), join(dir, "qc3.md")]);
      expect(result.exitCode).toBe(0);
      expect(cliEnvelope(result, "ok", "worktree.qc-alignment.ok").data?.assignments).toHaveLength(3);
    });
  });

  test("a differing Diff basis fails with qc.alignment.mismatch (exit 1)", () => {
    withTempDir("mstar-slice4-cli-", (dir) => {
      writeFileSync(join(dir, "qc1.md"), qcAssignmentFixture("20260816-audit-004", "merge-base: main + tip: HEAD"));
      writeFileSync(join(dir, "qc2.md"), qcAssignmentFixture("20260816-audit-004", "merge-base: main + tip: HEAD~1"));
      const result = runCli(["worktree", "qc-alignment", join(dir, "qc1.md"), join(dir, "qc2.md")]);
      expect(result.exitCode).toBe(1);
      expect(violationCodes(result)).toEqual(["qc.alignment.mismatch", "qc.alignment.mismatch"]);
    });
  });
  test("assignment missing an alignment key fails with qc.alignment.field.missing (exit 1)", () => {
    withTempDir("mstar-slice4-cli-", (dir) => {
      const incomplete = qcAssignmentFixture("20260816-audit-004", "merge-base: main + tip: HEAD").replace(
        'diff_basis: "merge-base: main + tip: HEAD"\n',
        "",
      );
      writeFileSync(join(dir, "qc1.md"), incomplete);
      const result = runCli(["worktree", "qc-alignment", join(dir, "qc1.md")]);
      expect(result.exitCode).toBe(1);
      expect(violationCodes(result)).toEqual(["qc.alignment.field.missing"]);
    });
  });

  test("no assignment files is a usage error (exit 2)", () => {
    const result = runCli(["worktree", "qc-alignment"]);
    expect(result.exitCode).toBe(2);
    expectUsageDiagnostic(result, "files");
  });
});
