/**
 * CLI `mstar worktree check` — thin engine-backed wrapper over
 * `l1PreDispatchCheck` (main-worktree residency + integration topology +
 * feature/lease isolation) and `l2PreDispatchCheck` (parallel writable
 * tracks) — mstar-branch-worktree L1/L2 tables.
 * A sibling `worktree qc-alignment` group verifies assignment alignment
 * fields independently of worktree isolation and topology.
 *
 * L1 input comes from the workflow snapshot through the canonical reader
 * (`readWorkflowSnapshot` — the v1 `control_worktree_path` key is accepted as
 * an in-memory alias with a medium migration advisory): prepared plan metadata
 * (`worktree_path`, `working_branch`), `integration_worktree_path` +
 * `branch.integration`, and the Git-derived main worktree. `--integration`
 * overrides the snapshot integration path; `--control` is the deprecated
 * one-release alias (stderr notice; both flags together are usage exit 2).
 * `--main-branch` transports the RECORDED main-worktree branch (plan
 * header); the expectation falls back to the explicit `branch.base`, never
 * to the branch observed at check time. Process-harness resolution starts
 * at the verified main worktree, so a tracked-results `.mstar/` in a linked
 * feature checkout cannot win discovery. L2 is unchanged.
 *
 * Exit codes: 0 = OK, 1 = violations / status errors, 2 = usage.
 */
import { describe, expect, test } from "bun:test";
import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { cliEnv, runCli, withTempDir, SRC_ENTRY, type RunResult } from "./harness";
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
  command = "worktree.check",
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

/**
 * Three-domain topology fixture: main repo at `root` on its default branch
 * (the recorded residency), a feature worktree at `root/linked` on
 * `feature/plan-a` (optionally nested under an arbitrary folder — the
 * documented `.worktrees` layout), and the dedicated integration worktree
 * at `root/integration` on `iteration/<WORKFLOW_ID>`.
 */
function topologyFixture(
  root: string,
  opts: { nested?: boolean } = {},
): { linked: string; integration: string; mainBranch: string; featureBranch: string; integrationBranch: string } {
  git(["init", "-q"], root);
  git(["config", "user.email", "worktree-cli-test@example.com"], root);
  git(["config", "user.name", "Worktree CLI Test"], root);
  writeFileSync(join(root, "base.txt"), "base\n");
  git(["add", "-A"], root);
  git(["commit", "-q", "-m", "base commit"], root);
  const mainBranch = git(["branch", "--show-current"], root);
  const linked = opts.nested === true ? join(root, "nested-checkouts", "wt-plan-a") : join(root, "linked");
  git(["worktree", "add", "-q", linked, "-b", "feature/plan-a"], root);
  const integration = join(root, "integration");
  const integrationBranch = `iteration/${WORKFLOW_ID}`;
  git(["worktree", "add", "-q", integration, "-b", integrationBranch], root);
  return { linked, integration, mainBranch, featureBranch: "feature/plan-a", integrationBranch };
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
    branch: doc.branch, integration_worktree_path: doc.integration_worktree_path,
    plans: Array.isArray(doc.plans) ? doc.plans : [],
  };
  const setup = `
    import { existsSync } from "node:fs";
    import { initializeStore, readExecutionAuthority, createExecutionWorkflow } from "@mstar-harness/engine";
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
    "plan", "bind", "--execution", "--workflow", workflowId, "--coordinator",
    "--expect", workflowToken, "--operation", `bind-${workflowId}`,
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

/** Full-iteration snapshot over a topology: branch anchors + integration path. */
function iterationSnapshotDoc(
  topo: ReturnType<typeof topologyFixture>,
  plans: unknown[],
  extra: Record<string, unknown> = {},
): Record<string, unknown> {
  return snapshotDoc(plans, {
    branch: { base: topo.mainBranch, integration: topo.integrationBranch },
    integration_worktree_path: topo.integration,
    ...extra,
  });
}

/** Standalone-plan snapshot: main vs feature only (no integration topology). */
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

describe("mstar worktree check — L1 (main residency + integration + feature isolation)", () => {
  test("full topology: lease worktree on the lease branch → OK, exit 0, prints main residency", () => {
    const root = tmpRoot("mstar-wt-l1-ok-");
    try {
      const topo = topologyFixture(root);
      writeSnapshot(root, iterationSnapshotDoc(topo, [PLAN_A(topo.linked)]));
      const result = runCli(
        ["worktree", "check", "plan-a", "--workflow", WORKFLOW_ID, "--harness", root, "--main-branch", topo.mainBranch], { cwd: root });
      const output = expectOutput(result, "ok", "worktree.check.ok", 0);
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
        ["worktree", "check", "plan-a", "--workflow", WORKFLOW_ID, "--harness", root, "--main-branch", topo.mainBranch], { cwd: root });
      expectOutput(result, "refused", "worktree.main.residency-switched", 1);
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  test("no --main-branch and no snapshot branch.base → worktree.main.expected-branch-missing, exit 1", () => {
    const root = tmpRoot("mstar-wt-l1-noexp-");
    try {
      const topo = topologyFixture(root);
      writeSnapshot(root, snapshotDoc([PLAN_A(topo.linked)], { integration_worktree_path: topo.integration }));
      const result = runCli(
        ["worktree", "check", "plan-a", "--workflow", WORKFLOW_ID, "--harness", root], { cwd: root });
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
      const result = runCli(["worktree", "check", "plan-a", "--workflow", WORKFLOW_ID, "--harness", root], { cwd: root });
      expectOutput(result, "ok", "worktree.check.ok", 0);
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

// retired v1 file snapshot alias subject

  test("--integration override wins over the snapshot integration_worktree_path", () => {
    const root = tmpRoot("mstar-wt-l1-int-");
    try {
      const topo = topologyFixture(root);
      writeSnapshot(
        root,
        iterationSnapshotDoc(topo, [PLAN_A(topo.linked)], { integration_worktree_path: join(root, "bogus-integration") }),
      );
      const result = runCli(
        [
          "worktree", "check", "plan-a", "--workflow", WORKFLOW_ID, "--harness", root,
          "--main-branch", topo.mainBranch, "--integration", topo.integration,
        ], { cwd: root });
      expectOutput(result, "ok", "worktree.check.ok", 0);
      expect(result.stderr).toBe("");
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  test("deprecated --control alias behaves identically and warns on stderr", () => {
    const root = tmpRoot("mstar-wt-l1-alias-flag-");
    try {
      const topo = topologyFixture(root);
      writeSnapshot(
        root,
        iterationSnapshotDoc(topo, [PLAN_A(topo.linked)], { integration_worktree_path: join(root, "bogus-integration") }),
      );
      const result = runCli(
        [
          "worktree", "check", "plan-a", "--workflow", WORKFLOW_ID, "--harness", root,
          "--main-branch", topo.mainBranch, "--control", topo.integration,
        ], { cwd: root });
      expectOutput(result, "ok", "worktree.check.ok", 0);
      expect(result.stderr).toContain("--control");
      expect(result.stderr).toContain("deprecated");
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  test("--integration together with --control → usage, exit 2", () => {
    const root = tmpRoot("mstar-wt-l1-bothflags-");
    try {
      const result = runCli(
        ["worktree", "check", "plan-a", "--workflow", WORKFLOW_ID, "--integration", root, "--control", root], { cwd: root });
      const output = expectOutput(result, "usage", "usage", 2);
      expect(output.message).toContain("usage: worktree check <plan-id>");
      expect(output.message).toContain("--control");
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  test("feature worktree is the main worktree → worktree.l1.feature-equals-main, exit 1", () => {
    const root = tmpRoot("mstar-wt-l1-eqmain-");
    try {
      const topo = topologyFixture(root);
      writeSnapshot(root, iterationSnapshotDoc(topo, [PLAN_A(root, topo.mainBranch)]));
      const result = runCli(
        ["worktree", "check", "plan-a", "--workflow", WORKFLOW_ID, "--harness", root, "--main-branch", topo.mainBranch], { cwd: root });
      const output = expectOutput(result, "refused", "worktree.l1.feature-equals-main", 1);
      expect(output.details?.violations).toContainEqual(expect.objectContaining({ code: "worktree.l1.feature-equals-main", severity: "critical" }));
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  test("lease worktree directory missing → worktree.l1.feature-missing, exit 1", () => {
    const root = tmpRoot("mstar-wt-l1-miss-");
    try {
      const linked = worktreeFixture(root);
      const mainBranch = git(["branch", "--show-current"], root);
      writeSnapshot(root, standaloneSnapshotDoc(mainBranch, [PLAN_A(join(root, "no-such-worktree"))]));
      const result = runCli(
        ["worktree", "check", "--plan", "plan-a", "--workflow", WORKFLOW_ID, "--harness", root, "--main-branch", mainBranch], { cwd: root });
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
        ["worktree", "check", "--plan", "plan-a", "--workflow", WORKFLOW_ID, "--harness", root, "--main-branch", mainBranch], { cwd: root });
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
      const result = runCli(["worktree", "check", "--plan", "plan-a", "--workflow", WORKFLOW_ID, "--harness", root]);
      expectOutput(result, "refused", "worktree.l1.plan-not-found", 1);
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  test("iteration snapshot without integration_worktree_path → worktree.l1.integration-missing, exit 1", () => {
    const root = tmpRoot("mstar-wt-l1-intmiss-");
    try {
      const topo = topologyFixture(root);
      writeSnapshot(root, snapshotDoc([PLAN_A(topo.linked)], { branch: { base: topo.mainBranch } }));
      const result = runCli(
        ["worktree", "check", "plan-a", "--workflow", WORKFLOW_ID, "--harness", root, "--main-branch", topo.mainBranch], { cwd: root });
      expectOutput(result, "refused", "worktree.l1.integration-missing", 1);
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  test("hostile workflow id (path traversal) is rejected before any read, exit 1", () => {
    const root = tmpRoot("mstar-wt-l1-traversal-");
    try {
      writeSnapshot(root, snapshotDoc([]));
      for (const bad of ["../../etc", "a/b", "..", "."]) {
        const result = runCli(["worktree", "check", "--plan", "plan-a", "--workflow", bad, "--harness", root]);
        const output = expectOutput(result, "refused", "worktree.check.refused", 1);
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
        ["worktree", "check", "plan-a", "--workflow", WORKFLOW_ID, "--harness", root, "--main-branch", topo.mainBranch], { cwd: root });
      expectOutput(result, "ok", "worktree.check.ok", 0);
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
        ["worktree", "check", "plan-a", "--workflow", WORKFLOW_ID, "--harness", root, "--main-branch", topo.mainBranch], { cwd: root });
      expectOutput(result, "ok", "worktree.check.ok", 0);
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
        ["worktree", "check", "plan-a", "--workflow", WORKFLOW_ID, "--harness", root, "--main-branch", mainBranch], { cwd: root });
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
        ["worktree", "check", "plan-a", "--workflow", WORKFLOW_ID, "--harness", root, "--main-branch", mainBranch], { cwd: root });
      const output = expectOutput(result, "refused", "worktree.l1.feature-equals-main", 1);
      expect(output.details?.violations).toContainEqual(expect.objectContaining({ code: "worktree.l1.feature-equals-main", severity: "critical" }));
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });
});

describe("mstar worktree check — lifecycle-owned branches from ALL active workflows (L1 caller policy)", () => {
  test("a sibling active workflow integration branch is attributed when main differs from the recorded expectation", () => {
    const root = tmpRoot("mstar-wt-l1-sibling-int-");
    try {
      // Standalone governing plan (no integration topology of its own).
      const linked = worktreeFixture(root);
      const mainBranch = git(["branch", "--show-current"], root);
      writeSnapshot(root, standaloneSnapshotDoc(mainBranch, [PLAN_A(linked)]));
      // A second ACTIVE workflow whose branch.integration IS the branch main
      // currently sits on — the ownership evidence must come from the
      // sibling snapshot, not only the governing one.
      writeSnapshot(root, snapshotDoc([], { id: "wf-2", type: "plan", branch: { integration: mainBranch } }), "wf-2");
      const result = runCli(
        ["worktree", "check", "plan-a", "--workflow", WORKFLOW_ID, "--harness", root, "--main-branch", "recorded-main"], { cwd: root });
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
      const integration = join(root, "integration");
      const integrationBranch = `iteration/${WORKFLOW_ID}`;
      git(["worktree", "add", "-q", integration, "-b", integrationBranch], root);
      // Process SSOT written only at the MAIN root (default gitignored layout).
      writeSnapshot(
        join(root, ".mstar"),
        snapshotDoc(
          [PLAN_A(linked)],
          { branch: { base: mainBranch, integration: integrationBranch }, integration_worktree_path: integration },
        ),
      );
      // No --harness: discovery must start at the verified main worktree.
      const result = runCli(
        ["worktree", "check", "plan-a", "--workflow", WORKFLOW_ID, "--main-branch", mainBranch], { cwd: linked });
      expectOutput(result, "ok", "worktree.check.ok", 0);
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
      const result = runCli(["worktree", "check", "--l2", "--tracks", tracks]);
      expectOutput(result, "ok", "worktree.check.ok", 0);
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
      const result = runCli(["worktree", "check", "--l2", "--tracks", tracks]);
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
      const result = runCli(["worktree", "check", "--l2", "--tracks", tracks]);
      expectOutput(result, "refused", "worktree.l2.branch-mismatch", 1);
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  test("empty tracks array → worktree.l2.no-tracks, exit 1", () => {
    const result = runCli(["worktree", "check", "--l2", "--tracks", "[]"]);
    expectOutput(result, "refused", "worktree.l2.no-tracks", 1);
  });

  test("--l2 without --tracks → usage, exit 2", () => {
    const result = runCli(["worktree", "check", "--l2"]);
    const output = expectOutput(result, "usage", "usage", 2);
    expect(output.message).toContain("usage: worktree check --l2 --tracks");
  });

  test("--tracks invalid JSON → usage, exit 2", () => {
    const result = runCli(["worktree", "check", "--l2", "--tracks", "{not json"]);
    const output = expectOutput(result, "usage", "command.invalid-input", 2);
    const diagnostics = output.details?.diagnostics as Array<{ path: string; code: string }>;
    expect(diagnostics).toMatchObject([{ path: "tracks", code: "invalid_json" }]);
  });

  test("--tracks not an array → usage, exit 2", () => {
    const result = runCli(["worktree", "check", "--l2", "--tracks", '{"worktreePath": "/x"}' ]);
    const output = expectOutput(result, "usage", "command.invalid-input", 2);
    const diagnostics = output.details?.diagnostics as Array<{ path: string; code: string }>;
    expect(diagnostics).toMatchObject([{ path: "tracks", code: "invalid_type" }]);
  });

  test("--tracks entry missing workingBranch → usage, exit 2", () => {
    const result = runCli(["worktree", "check", "--l2", "--tracks", '[{"worktreePath": "/abs/path"}]']);
    const output = expectOutput(result, "usage", "command.invalid-input", 2);
    const diagnostics = output.details?.diagnostics as Array<{ path: string; code: string }>;
    expect(diagnostics).toMatchObject([{ path: "tracks[0].workingBranch", code: "invalid_type" }]);
  });
});


describe("mstar worktree check — commit boundary (--commit-boundary)", () => {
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

  test("a green range → ok, exit 0, no violations", () => {
    const root = tmpRoot("mstar-wt-boundary-green-");
    try {
      const { repo, base } = boundaryFixture(root);
      commitFiles(repo, { "ready.txt": "one\n" }, "green boundary 1");
      commitFiles(repo, { "ready.txt": "two\n" }, "green boundary 2");
      const result = runCli([
        "worktree", "check", "--commit-boundary",
        JSON.stringify({ repo, base, head: "HEAD", testCommand: "test -f ready.txt" }),
      ]);
      const output = expectOutput(result, "ok", "worktree.check.ok", 0);
      expect(output.data?.violations).toEqual([]);
      expect(result.stderr).toBe("");
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  test("the first red boundary → worktree.commit.failed naming that commit and its exit", () => {
    const root = tmpRoot("mstar-wt-boundary-red-");
    try {
      const { repo, base } = boundaryFixture(root);
      commitFiles(repo, { "ready.txt": "one\n" }, "green boundary");
      const red = commitFiles(repo, { "ready.txt": null }, "interleaved red boundary");
      const result = runCli([
        "worktree", "check", "--commit-boundary",
        JSON.stringify({ repo, base, head: "HEAD", testCommand: "test -f ready.txt" }),
      ]);
      const output = expectOutput(result, "refused", "worktree.commit.failed", 1);
      expect(output.message).toContain(red.slice(0, 12));
      expect(output.message).toContain("commit 2/2");
      expect(output.message).toContain("exited 1");
      expect(violationCodes(result)).toEqual(["worktree.commit.failed"]);
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  test("a caller-supplied maxCommits bounds the range", () => {
    const root = tmpRoot("mstar-wt-boundary-max-");
    try {
      const { repo, base } = boundaryFixture(root);
      commitFiles(repo, { "one.txt": "one\n" }, "boundary 1");
      commitFiles(repo, { "two.txt": "two\n" }, "boundary 2");
      const result = runCli([
        "worktree", "check", "--commit-boundary",
        JSON.stringify({ repo, base, head: "HEAD", testCommand: "true", maxCommits: 1 }),
      ]);
      const output = expectOutput(result, "refused", "worktree.commit.range-too-large", 1);
      expect(output.message).toContain("maxCommits=1");
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  test("a caller-supplied timeoutMs bounds the boundary command", () => {
    const root = tmpRoot("mstar-wt-boundary-timeout-");
    try {
      const { repo, base } = boundaryFixture(root);
      commitFiles(repo, { "slow.txt": "slow\n" }, "slow boundary");
      const result = runCli([
        "worktree", "check", "--commit-boundary",
        JSON.stringify({ repo, base, head: "HEAD", testCommand: "sleep 5", timeoutMs: 250 }),
      ]);
      const output = expectOutput(result, "refused", "worktree.commit.timeout", 1);
      expect(output.message).toContain("250ms");
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  // see skills/mstar-coding-behavior/references/test-reliability.md - a spawned CLI writes the marker, so the poll is the awaited condition; fake timers cannot observe the child.
  async function waitFor(predicate: () => boolean, what: string, timeoutMs = 10_000): Promise<void> {
    const deadline = Date.now() + timeoutMs;
    while (!predicate()) {
      if (Date.now() > deadline) throw new Error(`timed out waiting for ${what}`);
      await Bun.sleep(20);
    }
  }

  for (const signal of ["SIGINT", "SIGTERM"] as const) {
    test(`${signal} during a boundary → worktree.commit.cancelled, no later boundary, cleanup completes`, async () => {
      const root = tmpRoot(`mstar-wt-boundary-${signal.toLowerCase()}-`);
      try {
        const { repo, base } = boundaryFixture(root);
        const log = join(root, "boundaries.log");
        writeFileSync(log, "");
        commitFiles(repo, { "one.txt": "one\n" }, "boundary 1");
        commitFiles(repo, { "two.txt": "two\n" }, "boundary 2");
        const testCommand = `echo start >> ${JSON.stringify(log)}; sleep 5`;
        const proc = Bun.spawn([
          process.execPath, "run", process.env.MSTAR_CLI_ENTRY ?? SRC_ENTRY,
          "worktree", "check", "--commit-boundary",
          JSON.stringify({ repo, base, head: "HEAD", testCommand }),
        ], { cwd: CLI_ROOT, env: cliEnv(), stdout: "pipe", stderr: "pipe" });
        const guard = setTimeout(() => proc.kill("SIGKILL"), 20_000);
        try {
          await waitFor(() => readFileSync(log, "utf8").trim() !== "", `${signal} fixture command to start`);
          proc.kill(signal);
          const stdout = await new Response(proc.stdout).text();
          await proc.exited;
          const output = JSON.parse(stdout) as CommandOutput;
          expect(output).toMatchObject({ command: "worktree.check", status: "refused", code: "worktree.commit.cancelled", exitCode: 1 });
          expect(output.message).toContain("cancelled during boundary 1/2");
          expect(readFileSync(log, "utf8").trim().split("\n")).toHaveLength(1);
          const worktrees = git(["worktree", "list", "--porcelain"], repo).split("\n").filter((line) => line.startsWith("worktree "));
          expect(worktrees).toHaveLength(1);
        } finally {
          clearTimeout(guard);
        }
      } finally {
        rmSync(root, { recursive: true, force: true });
      }
    });
  }

  test("malformed payload JSON → usage before execution", () => {
    const result = runCli(["worktree", "check", "--commit-boundary", "{not json"]);
    const output = expectOutput(result, "usage", "command.invalid-input", 2);
    const diagnostics = output.details?.diagnostics as Array<{ path: string; code: string }>;
    expect(diagnostics).toMatchObject([{ path: "commitBoundary", code: "invalid_json" }]);
  });

  test("a missing required member refuses at the input boundary", () => {
    const result = runCli([
      "worktree", "check", "--commit-boundary",
      JSON.stringify({ repo: "/abs/repo", base: "base", head: "HEAD" }),
    ]);
    const output = expectOutput(result, "usage", "command.invalid-input", 2);
    const diagnostics = output.details?.diagnostics as Array<{ path: string }>;
    expect(diagnostics.map((entry) => entry.path)).toContain("commitBoundary.testCommand");
  });

  test("out-of-range limits and NUL members refuse at the input boundary", () => {
    for (const [payload, member, token] of [
      [{ repo: "/abs/repo", base: "base", head: "HEAD", testCommand: "true", maxCommits: 1501 }, "commitBoundary.maxCommits", "1..1500"],
      [{ repo: "/abs/repo", base: "base", head: "HEAD", testCommand: "true", timeoutMs: 2_147_483_648 }, "commitBoundary.timeoutMs", "1..2147483647"],
      [{ repo: "/abs/repo", base: "base", head: "HEAD", testCommand: "true\u0000" }, "commitBoundary.testCommand", "NUL"],
      [{ repo: "/abs/repo\u0000", base: "base", head: "HEAD", testCommand: "true" }, "commitBoundary.repo", "NUL"],
      [{ repo: "/abs/repo", base: "ba\u0000se", head: "HEAD", testCommand: "true" }, "commitBoundary.base", "NUL"],
      [{ repo: "/abs/repo", base: "base", head: "HE\u0000AD", testCommand: "true" }, "commitBoundary.head", "NUL"],
    ] as const) {
      const result = runCli(["worktree", "check", "--commit-boundary", JSON.stringify(payload)]);
      expectOutput(result, "usage", "command.invalid-input", 2);
      const serialized = JSON.stringify(JSON.parse(result.stdout));
      expect(serialized).toContain(member);
      expect(serialized).toContain(token);
    }
  });

  test("--commit-boundary conflicts with every other selector", () => {
    const payload = JSON.stringify({ repo: "/abs/repo", base: "base", head: "HEAD", testCommand: "true" });
    const cases = [
      { args: ["worktree", "check", "--l2", "--tracks", "[]", "--commit-boundary", payload], token: "--l2" },
      { args: ["worktree", "check", "plan-a", "--commit-boundary", payload], token: "the <plan-id> argument" },
      { args: ["worktree", "check", "--plan", "plan-a", "--commit-boundary", payload], token: "--plan" },
      { args: ["worktree", "check", "--workflow", "wf-1", "--commit-boundary", payload], token: "--workflow" },
      { args: ["worktree", "check", "--integration", "/tmp/integration", "--commit-boundary", payload], token: "--integration" },
      { args: ["worktree", "check", "--main-branch", "main", "--commit-boundary", payload], token: "--main-branch" },
      { args: ["worktree", "check", "--control", "/tmp/control", "--commit-boundary", payload], token: "--control" },
      { args: ["worktree", "check", "--entry", "--commit-boundary", payload], token: "--entry" },
      { args: ["worktree", "check", "--control-clean", "--commit-boundary", payload], token: "--control-clean" },
    ];
    for (const { args, token } of cases) {
      const output = expectOutput(runCli(args), "usage", "usage", 2);
      expect(output.message).toContain("--commit-boundary");
      expect(output.message).toContain(token);
    }
  });

  test("--harness is transport context: the payload refusal is identical with and without it", () => {
    const root = tmpRoot("mstar-wt-boundary-harness-");
    try {
      const { repo, base } = boundaryFixture(root);
      commitFiles(repo, { "ready.txt": "one\n" }, "green boundary");
      const red = commitFiles(repo, { "ready.txt": null }, "interleaved red boundary");
      const payload = JSON.stringify({ repo, base, head: "HEAD", testCommand: "test -f ready.txt" });
      const plain = expectOutput(
        runCli(["worktree", "check", "--commit-boundary", payload]),
        "refused",
        "worktree.commit.failed",
        1,
      );
      const withHarness = expectOutput(
        runCli(["worktree", "check", "--harness", root, "--commit-boundary", payload]),
        "refused",
        "worktree.commit.failed",
        1,
      );
      expect(withHarness.message).toBe(plain.message);
      expect(withHarness.message).toContain(red.slice(0, 12));
      expect(withHarness.message).toContain('"test -f ready.txt"');
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  test("--help publishes the payload members, bounds, defaults and termination contract", () => {
    const help = runCli(["worktree", "check", "--help"]);
    expect(help.exitCode).toBe(0);
    const helpText = help.stdout.replace(/\s+/g, " ");
    expect(helpText).toContain("--commit-boundary <json>");
    expect(helpText).toContain("maxCommits");
    expect(helpText).toContain("default 50");
    expect(helpText).toContain("1..1500");
    expect(helpText).toContain("timeoutMs");
    expect(helpText).toContain("default 10000");
    expect(helpText).toContain("1..2147483647");
    expect(helpText).toContain("independent");
    expect(helpText).toContain("shell-interpreted");
    expect(helpText).toContain("install/build");
    expect(helpText).toContain("not a sandbox");
    expect(helpText).toContain("attempted");
    expect(helpText).toContain("unconfirmed");
    expect(helpText).toContain("process group");
    expect(helpText).toContain("win32");
    expect(helpText).toContain("grace");
    expect(helpText).toContain("reverse-topological");
    expect(helpText).toContain("traversal bound");
    expect(helpText).toContain("after enumeration");
    expect(helpText).toContain("worktree.commit.range-timeout");
    expect(helpText).toContain("worktree.commit.range-too-large");
    expect(helpText).toContain("bases its recovery on the walk count");
    expect(helpText).toContain("cannot admit it");
    expect(helpText).toContain("to at least that count");
    expect(helpText).toContain("Git id-budget overflow can only narrow or split");
    expect(helpText).toContain("does not widen the fixed id budget");
    expect(helpText).toContain("attempts to terminate");
    expect(helpText).toContain("does not confirm a descendant exited");
    expect(helpText).toContain("reported separately");
    expect(helpText).toContain("MCP root admission/transport context");
    expect(helpText).toContain("never replaces the payload's repo, base, head or testCommand");
    expect(helpText).toContain("not a boundary mode selector");
    expect(helpText).toContain("cancelled");
    expect(helpText).not.toContain("two-phase");
    expect(helpText).not.toContain("still cleans up");
    expect(helpText).not.toContain("terminates the active tree");
  });
});

// disposition: retired retained JSON-byte assertion and legacy coordinator operations; ACTIVE store rows are the authority.

test("degraded Git refuses a linked checkout marker before local harness discovery", () => {
  const root = tmpRoot("mstar-degraded-linked-");
  try {
    writeFileSync(join(root, ".git"), "gitdir: /unavailable/worktrees/linked\n");
    mkdirSync(join(root, ".mstar"));
    const proc = runCli(["status", "validate"], { cwd: root, env: { PATH: root } });
    expect(proc.exitCode).toBe(1);
    // The refusal text is engine-owned (`resolveProcessHarnessDir` in
    // engine/coordination.ts): the CLI no longer rewords the linked-checkout
    // marker, so the assertion tracks the engine's own reason string.
    expect(proc.stderr).toContain("The linked checkout's main worktree cannot be read.");
  } finally { rmSync(root, { recursive: true, force: true }); }
});

// ---------------------------------------------------------------------------
// mstar worktree qc-alignment — byte-identical alignment fields (audit-004)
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
