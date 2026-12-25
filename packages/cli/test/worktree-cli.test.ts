import { describe, expect, test } from "bun:test";
import { execFileSync } from "node:child_process";
import { mkdirSync, symlinkSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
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

function git(args: string[], cwd: string): string {
  return execFileSync("git", args, { cwd, encoding: "utf8" }).trim();
}

function initRepo(root: string): string {
  git(["init", "-q"], root);
  git(["config", "user.email", "worktree-cli-test@example.com"], root);
  git(["config", "user.name", "Worktree CLI Test"], root);
  writeFileSync(join(root, "base.txt"), "base\n");
  git(["add", "-A"], root);
  git(["commit", "-q", "-m", "base commit"], root);
  return git(["branch", "--show-current"], root);
}

function worktreeFixture(root: string): { linked: string; mainBranch: string } {
  const mainBranch = initRepo(root);
  const linked = join(root, "linked");
  git(["worktree", "add", "-q", linked, "-b", "feature/plan-a"], root);
  return { linked, mainBranch };
}

type Topology = { linked: string; delivery: string; mainBranch: string; featureBranch: string };

function topologyFixture(root: string, opts: { nested?: boolean } = {}): Topology {
  const mainBranch = initRepo(root);
  const linked = opts.nested === true ? join(root, "nested-checkouts", "wt-plan-a") : join(root, "linked");
  git(["worktree", "add", "-q", linked, "-b", "feature/plan-a"], root);
  const delivery = join(root, "delivery");
  git(["worktree", "add", "-q", "--detach", delivery, "HEAD"], root);
  return { linked, delivery, mainBranch, featureBranch: "feature/plan-a" };
}

function writeSnapshot(dir: string, doc: Record<string, unknown>, workflowId: string = WORKFLOW_ID): void {
  const startedAt = "2026-10-10T00:00:00.000Z";
  const type = doc.type === "iteration" ? "iteration" : "plan";
  const snapshot = {
    schema_version: 1,
    id: workflowId,
    type,
    status: "running",
    started_at: startedAt,
    updated_at: startedAt,
    branch: doc.branch,
    delivery_worktree_path: doc.delivery_worktree_path,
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

function snapshotDoc(plans: unknown[], extra: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    schema_version: 1,
    id: WORKFLOW_ID,
    type: "iteration",
    status: "running",
    phase: "phase-1-prepare",
    started_at: "2026-08-08",
    updated_at: "2026-08-08",
    plans,
    ...extra,
  };
}

function iterationSnapshotDoc(topo: Topology, plans: unknown[], extra: Record<string, unknown> = {}): Record<string, unknown> {
  return snapshotDoc(plans, {
    branch: { base: topo.mainBranch, target: topo.mainBranch },
    delivery_worktree_path: topo.delivery,
    ...extra,
  });
}

function standaloneSnapshotDoc(mainBranch: string, plans: unknown[], extra: Record<string, unknown> = {}): Record<string, unknown> {
  return snapshotDoc(plans, { type: "plan", branch: { base: mainBranch }, ...extra });
}

function planFile(root: string, planId: string, mainBranch: string | null = "main"): string {
  const file = join(root, ".mstar", "plans", `${planId}.md`);
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(
    file,
    [
      "---",
      `plan_id: ${planId}`,
      ...(mainBranch === null ? [] : [`main_worktree_branch: ${mainBranch}`]),
      "---",
      `# Plan ${planId}`,
      "",
    ].join("\n"),
  );
  return file;
}

const PLAN_A = (worktreePath: string, workingBranch = "feature/plan-a", file = "plans/plan-a.md") => ({
  id: "plan-a",
  title: "Plan A",
  file,
  status: "InProgress",
  metadata: { worktree_path: worktreePath, working_branch: workingBranch },
});

function planRow(id: string, worktreePath: string, file: string, workingBranch = `feature/${id}`) {
  return { id, title: `Plan ${id}`, file, status: "InProgress", metadata: { worktree_path: worktreePath, working_branch: workingBranch } };
}

function verify(root: string, args: string[], cwd: string = root): RunResult {
  return runCli(["worktree", "verify", ...args], { cwd });
}

describe("mstar worktree check — L1 (main residency + delivery + feature isolation)", () => {
  test("full topology: lease worktree on the lease branch → OK, exit 0, prints main residency", () => {
    withTempDir("mstar-wt-l1-ok-", (root) => {
      const topo = topologyFixture(root);
      writeSnapshot(root, iterationSnapshotDoc(topo, [PLAN_A(topo.linked)]));
      const result = verify(root, ["plan-a", "--workflow", WORKFLOW_ID, "--harness", root, "--main-branch", topo.mainBranch]);
      expect(expectOutput(result, "ok", "worktree.verify.ok", 0).data).toMatchObject({ ok: true, violations: [] });
      expect(result.stderr).toBe("");
    });
  });

  test("switched main refuses → worktree.main.residency-switched, exit 1", () => {
    withTempDir("mstar-wt-l1-switched-", (root) => {
      const topo = topologyFixture(root);
      writeSnapshot(root, iterationSnapshotDoc(topo, [PLAN_A(topo.linked)]));
      git(["checkout", "-q", "-b", "feature/main-switch"], root);
      expectOutput(
        verify(root, ["plan-a", "--workflow", WORKFLOW_ID, "--harness", root, "--main-branch", topo.mainBranch]),
        "refused", "worktree.main.residency-switched", 1,
      );
    });
  });

  test("no --main-branch and no plan header declaration → worktree.main.declaration-missing, exit 1", () => {
    withTempDir("mstar-wt-l1-nodecl-", (root) => {
      const topo = topologyFixture(root);
      const file = planFile(root, "plan-a", null);
      writeSnapshot(root, iterationSnapshotDoc(topo, [PLAN_A(topo.linked, "feature/plan-a", file)]));
      const output = expectOutput(verify(root, ["plan-a", "--workflow", WORKFLOW_ID, "--harness", root]), "refused", "worktree.main.declaration-missing", 1);
      expect(String(output.details?.recovery ?? "")).toContain("main_worktree_branch");
    });
  });

  test("L1 without --main-branch uses the recorded plan header, not branch.base", () => {
    withTempDir("mstar-wt-l1-recorded-", (root) => {
      const topo = topologyFixture(root);
      const file = planFile(root, "plan-a", topo.mainBranch);
      writeSnapshot(root, iterationSnapshotDoc(topo, [PLAN_A(topo.linked, "feature/plan-a", file)], {
        branch: { base: "origin/main", target: topo.mainBranch },
      }));
      expectOutput(verify(root, ["plan-a", "--workflow", WORKFLOW_ID, "--harness", root]), "ok", "worktree.verify.ok", 0);
    });
  });

  test("L1 --main-branch overrides a missing plan declaration", () => {
    withTempDir("mstar-wt-l1-override-", (root) => {
      const topo = topologyFixture(root);
      const file = planFile(root, "plan-a", null);
      writeSnapshot(root, iterationSnapshotDoc(topo, [PLAN_A(topo.linked, "feature/plan-a", file)]));
      expectOutput(
        verify(root, ["plan-a", "--workflow", WORKFLOW_ID, "--harness", root, "--main-branch", topo.mainBranch]),
        "ok", "worktree.verify.ok", 0,
      );
    });
  });

  describe("mstar worktree verify --entry recorded main residency", () => {
    function entryFixture(root: string, rows: (topo: Topology) => unknown[]) {
      const topo = topologyFixture(root);
      writeSnapshot(root, iterationSnapshotDoc(topo, rows(topo), {
        branch: { base: "origin/main", target: topo.mainBranch },
      }));
      return topo;
    }

    test("entry passes with an origin/main base and recorded main residency", () => {
      withTempDir("mstar-wt-entry-ok-", (root) => {
        entryFixture(root, (t) => [PLAN_A(t.linked, "feature/plan-a", planFile(root, "plan-a", t.mainBranch))]);
        expectOutput(verify(root, ["--workflow", WORKFLOW_ID, "--entry", "--harness", root]), "ok", "worktree.verify.ok", 0);
      });
    });

    test("entry refuses switched and detached main", () => {
      withTempDir("mstar-wt-entry-switched-", (root) => {
        entryFixture(root, (t) => [PLAN_A(t.linked, "feature/plan-a", planFile(root, "plan-a", t.mainBranch))]);
        git(["checkout", "-q", "-b", "feature/main-switch"], root);
        expectOutput(verify(root, ["--workflow", WORKFLOW_ID, "--entry", "--harness", root]), "refused", "worktree.main.residency-switched", 1);
        git(["checkout", "-q", "--detach"], root);
        expectOutput(verify(root, ["--workflow", WORKFLOW_ID, "--entry", "--harness", root]), "refused", "worktree.main.residency-switched", 1);
      });
    }, 30_000);

    test.each([
      { scenario: "missing" as const, code: "worktree.main.declaration-missing" },
      { scenario: "malformed" as const, code: "worktree.main.declaration-malformed" },
      { scenario: "conflicting" as const, code: "worktree.main.declaration-conflicting" },
    ])("entry refuses $scenario plan declaration with named recovery", ({ scenario, code }) => {
      withTempDir(`mstar-wt-entry-${scenario}-`, (root) => {
        entryFixture(root, (t) => {
          if (scenario === "missing") return [PLAN_A(t.linked, "feature/plan-a", planFile(root, "plan-a", null))];
          if (scenario === "malformed") {
            const file = join(root, ".mstar", "plans", "plan-a.md");
            mkdirSync(dirname(file), { recursive: true });
            writeFileSync(file, "---\nplan_id: plan-a\nmain_worktree_branch: [main]\n---\n# Plan plan-a\n");
            return [PLAN_A(t.linked, "feature/plan-a", file)];
          }
          return [
            PLAN_A(t.linked, "feature/plan-a", planFile(root, "plan-a", t.mainBranch)),
            planRow("plan-b", t.linked, planFile(root, "plan-b", "release")),
          ];
        });
        const output = expectOutput(verify(root, ["--workflow", WORKFLOW_ID, "--entry", "--harness", root]), "refused", code, 1);
        expect(String(output.details?.recovery ?? "")).toContain("Declare `main_worktree_branch: <branch>`");
      });
    });
  });

  test("feature worktree is the main worktree → worktree.l1.feature-equals-main, exit 1", () => {
    withTempDir("mstar-wt-l1-eqmain-", (root) => {
      const topo = topologyFixture(root);
      writeSnapshot(root, iterationSnapshotDoc(topo, [PLAN_A(root, topo.mainBranch)]));
      const output = expectOutput(
        verify(root, ["plan-a", "--workflow", WORKFLOW_ID, "--harness", root, "--main-branch", topo.mainBranch]),
        "refused", "worktree.l1.feature-equals-main", 1,
      );
      expect(output.details?.violations).toContainEqual(expect.objectContaining({ code: "worktree.l1.feature-equals-main", severity: "critical" }));
    });
  });

  test("lease worktree directory missing → worktree.l1.feature-missing, exit 1", () => {
    withTempDir("mstar-wt-l1-miss-", (root) => {
      const { mainBranch } = worktreeFixture(root);
      writeSnapshot(root, standaloneSnapshotDoc(mainBranch, [PLAN_A(join(root, "no-such-worktree"))]));
      expectOutput(
        verify(root, ["--plan", "plan-a", "--workflow", WORKFLOW_ID, "--harness", root, "--main-branch", mainBranch]),
        "refused", "worktree.l1.feature-missing", 1,
      );
    });
  });

  test("branch mismatch in the lease worktree → worktree.l1.branch-mismatch, exit 1", () => {
    withTempDir("mstar-wt-l1-br-", (root) => {
      const { linked, mainBranch } = worktreeFixture(root);
      writeSnapshot(root, standaloneSnapshotDoc(mainBranch, [PLAN_A(linked, "feature/wrong")]));
      const result = verify(root, ["--plan", "plan-a", "--workflow", WORKFLOW_ID, "--harness", root, "--main-branch", mainBranch]);
      expectOutput(result, "refused", "worktree.l1.branch-mismatch", 1);
      expect(commandOutput(result).message).toContain("feature/plan-a");
      expect(commandOutput(result).message).toContain("feature/wrong");
    });
  });

  test("no plan row → worktree.l1.plan-not-found, exit 1", () => {
    withTempDir("mstar-wt-l1-noplan-", (root) => {
      writeSnapshot(root, snapshotDoc([]));
      expectOutput(verify(root, ["--plan", "plan-a", "--workflow", WORKFLOW_ID, "--harness", root]), "refused", "worktree.l1.plan-not-found", 1);
    });
  });

  test("iteration snapshot without delivery_worktree_path → worktree.l1.delivery-path-missing, exit 1", () => {
    withTempDir("mstar-wt-l1-intmiss-", (root) => {
      const topo = topologyFixture(root);
      writeSnapshot(root, snapshotDoc([PLAN_A(topo.linked)], { branch: { base: topo.mainBranch, target: topo.mainBranch } }));
      expectOutput(
        verify(root, ["plan-a", "--workflow", WORKFLOW_ID, "--harness", root, "--main-branch", topo.mainBranch]),
        "refused", "worktree.l1.delivery-path-missing", 1,
      );
    });
  });

  test("hostile workflow id (path traversal) is rejected before any read, exit 1", () => {
    withTempDir("mstar-wt-l1-traversal-", (root) => {
      writeSnapshot(root, snapshotDoc([]));
      for (const bad of ["../../etc", "a/b", "..", "."]) {
        const output = expectOutput(verify(root, ["--plan", "plan-a", "--workflow", bad, "--harness", root]), "refused", "worktree.verify.refused", 1);
        expect(output.message).toContain("invalid workflow id");
      }
    });
  }, 30_000);

  test("ACTIVE registration refuses duplicate plan identities", () => {
    withTempDir("mstar-wt-l1-duplicate-", (root) => {
      const duplicateRows = [
        PLAN_A(root),
        { id: "plan-a", title: "Plan A duplicate", file: "plans/plan-a.md", status: "InProgress", metadata: PLAN_A(root).metadata },
      ];
      expect(() => writeSnapshot(root, snapshotDoc(duplicateRows))).toThrow("duplicate plan identity");
    });
  });

  test("nested linked worktree inside the main checkout → OK, exit 0 (arbitrary folder name)", () => {
    withTempDir("mstar-wt-l1-nested-", (root) => {
      const topo = topologyFixture(root, { nested: true });
      writeSnapshot(root, iterationSnapshotDoc(topo, [PLAN_A(topo.linked)]));
      const result = verify(root, ["plan-a", "--workflow", WORKFLOW_ID, "--harness", root, "--main-branch", topo.mainBranch]);
      expectOutput(result, "ok", "worktree.verify.ok", 0);
      expect(result.stderr).toBe("");
    });
  });

  test.each([
    { name: "plain subdirectory of the main checkout as feature → worktree.l1.feature-equals-main, exit 1", mode: "subdir" as const },
    { name: "symlink alias of the main checkout as feature → worktree.l1.feature-equals-main, exit 1", mode: "symlink" as const },
  ])("$name", ({ mode }) => {
    withTempDir(`mstar-wt-l1-${mode}-`, (root) => {
      const mainBranch = initRepo(root);
      const featurePath = join(root, mode === "subdir" ? "plain-subdir" : "alias");
      if (mode === "subdir") mkdirSync(featurePath);
      else symlinkSync(root, featurePath);
      writeSnapshot(root, standaloneSnapshotDoc(mainBranch, [PLAN_A(featurePath, mainBranch)]));
      const output = expectOutput(
        verify(root, ["plan-a", "--workflow", WORKFLOW_ID, "--harness", root, "--main-branch", mainBranch]),
        "refused", "worktree.l1.feature-equals-main", 1,
      );
      expect(output.details?.violations).toContainEqual(expect.objectContaining({ code: "worktree.l1.feature-equals-main", severity: "critical" }));
    });
  });
});

describe("mstar worktree check — lifecycle-owned branches from ALL active workflows (L1 caller policy)", () => {
  test("a sibling active workflow's plan branch is attributed when main differs from the recorded expectation", () => {
    withTempDir("mstar-wt-l1-sibling-int-", (root) => {
      const { linked, mainBranch } = worktreeFixture(root);
      writeSnapshot(root, standaloneSnapshotDoc(mainBranch, [PLAN_A(linked)]));
      writeSnapshot(root, snapshotDoc(
        [{ id: "plan-sibling", title: "Sibling plan", file: "plans/plan-sibling.md", status: "InProgress", metadata: { working_branch: mainBranch } }],
        { id: "wf-2", type: "plan", branch: { base: mainBranch, target: mainBranch } },
      ), "wf-2");
      const output = expectOutput(
        verify(root, ["plan-a", "--workflow", WORKFLOW_ID, "--harness", root, "--main-branch", "recorded-main"]),
        "refused", "worktree.main.residency-switched", 1,
      );
      expect(output.details?.violations).toContainEqual(expect.objectContaining({
        code: "worktree.main.residency-switched",
        message: expect.stringContaining("owned by workflow wf-2"),
      }));
    });
  });
});

describe("mstar worktree check — process-harness discovery starts at the verified main worktree", () => {
  test("linked cwd resolves the primary process harness even with tracked-results .mstar/ present", () => {
    withTempDir("mstar-wt-l1-discovery-", (root) => {
      mkdirSync(join(root, ".mstar", "knowledge"), { recursive: true });
      writeFileSync(join(root, ".mstar", "knowledge", "note.md"), "tracked knowledge\n");
      const mainBranch = initRepo(root);
      const linked = join(root, "linked");
      git(["worktree", "add", "-q", linked, "-b", "feature/plan-a"], root);
      const delivery = join(root, "delivery");
      git(["worktree", "add", "-q", "--detach", delivery, "HEAD"], root);
      writeSnapshot(
        join(root, ".mstar"),
        snapshotDoc([PLAN_A(linked)], { branch: { base: mainBranch, target: mainBranch }, delivery_worktree_path: delivery }),
      );
      const result = verify(root, ["plan-a", "--workflow", WORKFLOW_ID, "--main-branch", mainBranch], linked);
      expectOutput(result, "ok", "worktree.verify.ok", 0);
      expect(result.stderr).toBe("");
    });
  });
});

describe("mstar worktree check — L2 (parallel writable tracks)", () => {
  test("tracks with existing worktrees on the right branches → OK, exit 0", () => {
    withTempDir("mstar-wt-l2-ok-", (root) => {
      const { linked } = worktreeFixture(root);
      const result = runCli(["worktree", "verify", "--l2", "--tracks", JSON.stringify([{ worktreePath: linked, workingBranch: "feature/plan-a" }])]);
      expectOutput(result, "ok", "worktree.verify.ok", 0);
      expect(result.stderr).toBe("");
    });
  });

  test("missing track worktree dir → worktree.l2.track-missing, exit 1", () => {
    withTempDir("mstar-wt-l2-miss-", (root) => {
      const tracks = JSON.stringify([{ worktreePath: join(root, "no-such-track"), workingBranch: "feature/plan-a" }]);
      expectOutput(runCli(["worktree", "verify", "--l2", "--tracks", tracks]), "refused", "worktree.l2.track-missing", 1);
    });
  });

  test("track branch mismatch → worktree.l2.branch-mismatch, exit 1", () => {
    withTempDir("mstar-wt-l2-br-", (root) => {
      const { linked } = worktreeFixture(root);
      const tracks = JSON.stringify([{ worktreePath: linked, workingBranch: "feature/other" }]);
      expectOutput(runCli(["worktree", "verify", "--l2", "--tracks", tracks]), "refused", "worktree.l2.branch-mismatch", 1);
    });
  });

  test("empty tracks array → worktree.l2.no-tracks, exit 1", () => {
    expectOutput(runCli(["worktree", "verify", "--l2", "--tracks", "[]"]), "refused", "worktree.l2.no-tracks", 1);
  });

  test.each([
    { name: "--l2 without --tracks → usage, exit 2", args: ["--l2"], messageContains: "--tracks" },
    { name: "--tracks invalid JSON → usage, exit 2", args: ["--l2", "--tracks", "{not json"], diagnostic: { path: "tracks", code: "invalid_json" } },
    { name: "--tracks not an array → usage, exit 2", args: ["--l2", "--tracks", '{"worktreePath": "/x"}'], diagnostic: { path: "tracks", code: "invalid_type" } },
    { name: "--tracks entry missing workingBranch → usage, exit 2", args: ["--l2", "--tracks", '[{"worktreePath": "/abs/path"}]'], diagnostic: { path: "tracks[0].workingBranch", code: "invalid_type" } },
  ])("$name", ({ args, messageContains, diagnostic }) => {
    const output = expectOutput(runCli(["worktree", "verify", ...args]), "usage", "command.invalid-input", 2);
    if (messageContains !== undefined) expect(output.message).toContain(messageContains);
    if (diagnostic !== undefined) {
      expect(output.details?.diagnostics).toMatchObject([diagnostic]);
    }
  });
});

describe("mstar worktree check — final PR tree (--delivery-check)", () => {
  function commitFiles(repo: string, files: Record<string, string>, message: string): string {
    for (const [name, content] of Object.entries(files)) {
      writeFileSync(join(repo, name), content);
    }
    git(["add", "-A"], repo);
    git(["commit", "-q", "-m", message], repo);
    return git(["rev-parse", "HEAD"], repo);
  }

  test("a red intermediate commit does not block a green final tree", () => {
    withTempDir("mstar-wt-delivery-final-", (root) => {
      initRepo(root);
      const base = git(["rev-parse", "HEAD"], root);
      commitFiles(root, { "ready.txt": "red\n" }, "intermediate red");
      commitFiles(root, { "ready.txt": "green\n" }, "final green");
      const result = runCli(["worktree", "verify", "--delivery-check", JSON.stringify({ repo: root, head: "HEAD", testCommand: 'test "$(cat ready.txt)" = green' })]);
      expect(expectOutput(result, "ok", "worktree.verify.ok", 0).data?.violations).toEqual([]);
      expect(base).not.toBe(git(["rev-parse", "HEAD"], root));
    });
  });

  test("a red final tree names the head and command", () => {
    withTempDir("mstar-wt-delivery-red-", (root) => {
      initRepo(root);
      const head = commitFiles(root, { "ready.txt": "red\n" }, "final red");
      const result = runCli(["worktree", "verify", "--delivery-check", JSON.stringify({ repo: root, head: "HEAD", testCommand: "test -f missing.txt" })]);
      const output = expectOutput(result, "refused", "worktree.delivery.failed", 1);
      expect(output.message).toContain(head.slice(0, 12));
      expect(output.message).toContain("testCommand");
      expect(violationCodes(result)).toEqual(["worktree.delivery.failed"]);
    });
  });

  test("malformed JSON and invalid members refuse at the input boundary", () => {
    const malformed = runCli(["worktree", "verify", "--delivery-check", "{not json"]);
    expect(expectOutput(malformed, "usage", "command.invalid-input", 2).details?.diagnostics).toMatchObject([{ path: "deliveryCheck", code: "invalid_json" }]);
    const missing = runCli(["worktree", "verify", "--delivery-check", JSON.stringify({ repo: "/abs/repo", head: "HEAD" })]);
    expect((expectOutput(missing, "usage", "command.invalid-input", 2).details?.diagnostics as Array<{ path: string }>).map((e) => e.path)).toContain("deliveryCheck.testCommand");
    for (const timeoutMs of [0, 2_147_483_648]) {
      const invalid = runCli(["worktree", "verify", "--delivery-check", JSON.stringify({ repo: "/abs/repo", head: "HEAD", testCommand: "true", timeoutMs })]);
      expect((expectOutput(invalid, "usage", "command.invalid-input", 2).details?.diagnostics as Array<{ path: string }>).map((e) => e.path)).toContain("deliveryCheck.timeoutMs");
    }
  });

  test("an out-of-range cleanup budget from the environment refuses the delivery check", () => {
    withTempDir("mstar-wt-delivery-cleanup-budget-", (root) => {
      initRepo(root);
      const result = runCli(
        ["worktree", "verify", "--delivery-check", JSON.stringify({ repo: root, head: "HEAD", testCommand: "true" })],
        { env: { MSTAR_GIT_CLEANUP_TIMEOUT_MS: "0" } },
      );
      expect(violationCodes(result)).toEqual(["worktree.delivery.options-invalid"]);
    });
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

function qcAssignmentFixture(planId: string, range: string): string {
  return `---\nexecute_as: qc-specialist\ntask_category: logic\nplan_id: ${planId}\nreview_range: "${range}"\ndiff_basis: "${range}"\n---\n`;
}

describe("mstar worktree qc-alignment — QC/QA alignment fields (audit-004)", () => {
  test("real-shape dual pack: 2 assignments, front matter fields, byte-identical (exit 0)", () => {
    withTempDir("mstar-slice4-cli-", (dir) => {
      for (const name of ["qc1.md", "qc2.md"]) {
        writeFileSync(join(dir, name), qcAssignmentFixture("20260816-audit-004", "merge-base: main + tip: HEAD"));
      }
      const result = runCli(["worktree", "qc-alignment", join(dir, "qc1.md"), join(dir, "qc2.md")]);
      expect(result.exitCode).toBe(0);
      expect(cliEnvelope(result, "ok", "worktree.qc-alignment.ok").data?.assignments).toHaveLength(2);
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
      const incomplete = qcAssignmentFixture("20260816-audit-004", "merge-base: main + tip: HEAD").replace('diff_basis: "merge-base: main + tip: HEAD"\n', "");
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
