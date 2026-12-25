// see packages/commands/src/families/iteration.ts (iteration.run)
import { describe, expect, test } from "bun:test";
import { ensureCollaborationAuthority } from "@mstar-harness/engine/application";
import { initializeStore } from "@mstar-harness/engine/kernel";
import { parseCompassFrontmatterText, readExecutionState, type ExecutionState } from "@mstar-harness/engine/workflow";
import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, statSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { CLI_ROOT, receiptStable, runCli as spawnCli, writeFixtureRepoId, type RunResult } from "./harness";
import { planFrontMatter } from "./support/plan-frontmatter.mjs";

const WORKFLOW_ID = "20260918-iteration-register-cli";
const COMPASS_REF = `iterations/${WORKFLOW_ID}/delivery-compass.md`;
const PLAN_A = "20260918-plan-alpha";
const PLAN_B = "20260918-plan-beta";
const FIXTURE_SESSION_ID = "0f0e0d0c-0b0a-4901-8a7b-000000000001";
const MULTI_CLI_TEST_TIMEOUT_MS = 120_000;

function compassFrontmatter(iterationId: string, plans: readonly string[] = [PLAN_A, PLAN_B]): string {
  const rows = plans.map((plan) => `| ${plan} | Plan ${plan} | Todo | |`).join("\n");
  return `---\niteration_id: ${iterationId}\nstart_date: 2026-09-18\nstatus: active\niteration_base_branch: main\ntarget_branch: main\nplans: [${plans.join(", ")}]\npr_merge_policy: reviewed-auto\n---\n\n# Iteration compass\n\n## Plans\n\n| plan_id | Name | Status | Notes |\n|---|---|---|---|\n${rows}\n`;
}

interface CommandEnvelope {
  command: string;
  status: "ok" | "refused" | "usage";
  code: string;
  exitCode: number;
  message?: string;
  data?: unknown;
  token?: string;
}

const envelope = (result: RunResult): CommandEnvelope => JSON.parse(result.stdout) as CommandEnvelope;
const message = (result: RunResult): string => envelope(result).message ?? "";
const runCli = (args: string[], cwd = CLI_ROOT): RunResult =>
  spawnCli(args, { cwd, env: { MSTAR_HOST_SESSION_ID: FIXTURE_SESSION_ID } });
const compassPath = (harness: string, ref = COMPASS_REF): string => join(harness, ref);

const GOAL_CONTRACT = [
  "## Goal Contract",
  "### Goal",
  "Register the fixture iteration.",
  "### Target users",
  "The iteration registration producer.",
  "### Expected behavior change",
  "A complete contract registers.",
  "### Non-goals",
  "New commands and store rows.",
  "### Success signals",
  "- G1: The fixture registers and replays.",
  "### Assumptions",
  "The frontmatter reader stays the admission seam.",
].join("\n");

const CONTRACT_DECLARATIONS = [
  "goal_contract_revision: r1",
  "goal_contract_confirmed_revision: r1",
  "goal_contract_confirmation: owner-confirmed",
  "goal_contract_confirmed_at: 2026-12-11",
];

function planDocument(id: string, declarations: readonly string[] = CONTRACT_DECLARATIONS): string {
  const revision = /^goal_contract_revision:\s*(\S+)/m.exec(declarations.join("\n"))?.[1] ?? "r1";
  const body = `# Plan ${id}\n\n${GOAL_CONTRACT}\n\n## Acceptance Criteria\n\n| ID | Contract revision | Goal items | Evidence type | Prototype revision | Definition |\n|---|---|---|---|---|---|\n| AC-1 | ${revision} | G1 | contract-integration | N/A | The fixture plan registers. |\n`;
  const declared = planFrontMatter(id, body, { goal_contract: "" }).replace(/^goal_contract_.*$\n?/gm, "");
  return declarations.length === 0 ? declared : declared.replace(/^status:/m, `${declarations.join("\n")}\nstatus:`);
}

function contractlessDocument(id: string): string {
  return planFrontMatter(id, `# Plan ${id}\n`)
    .replace(/^## Goal Contract[^\n]*\n[\s\S]*?(?=^#{1,2} |(?![\s\S]))/m, "")
    .replace(/^goal_contract_.*$\n?/gm, "");
}

function registerArgs(harness: string, extra: string[] = [], compass = compassPath(harness)): string[] {
  return ["iteration", "run", "--compass", compass, "--operation", "op-iteration-run-fixture", "--harness", harness, ...extra];
}

async function setupHarness(fn: (harness: string, paths: { root: string; snapshot: string }) => void | Promise<void>): Promise<void> {
  const repo = mkdtempSync(join(tmpdir(), "mstar-iteration-register-"));
  execFileSync("git", ["init", "-b", "main"], { cwd: repo, stdio: "ignore" });
  writeFixtureRepoId(repo);
  execFileSync("git", ["-c", "user.name=Fixture", "-c", "user.email=fixture@example.invalid", "-c", "commit.gpgsign=false", "commit", "--allow-empty", "-m", "Fixture source"], { cwd: repo, stdio: "ignore" });
  const harness = join(repo, ".mstar");
  mkdirSync(join(harness, "plans"), { recursive: true });
  for (const id of [PLAN_A, PLAN_B, "20260918-plan-gamma"]) {
    writeFileSync(join(harness, "plans", `${id}.md`), planDocument(id));
  }
  mkdirSync(dirname(compassPath(harness)), { recursive: true });
  writeFileSync(compassPath(harness), compassFrontmatter(WORKFLOW_ID));
  await initializeStore({ harnessDir: harness }).then((handle) => handle.close());
  await ensureCollaborationAuthority({ harnessDir: harness });
  try {
    await fn(harness, {
      root: join(harness, "status.json"),
      snapshot: join(harness, "workflows", WORKFLOW_ID, "snapshot.json"),
    });
  } finally {
    rmSync(repo, { recursive: true, force: true });
  }
}

const registeredState = (harness: string): Promise<ExecutionState> => readExecutionState({ harnessDir: harness });

describe("mstar iteration run — CLI end-to-end journeys", () => {
  test("registers DB-only workflow with Todo rows, replays cleanly, and accepts coordinator bind", async () => {
    await setupHarness(async (harness, { root, snapshot }) => {
      const first = runCli(registerArgs(harness));
      expect(first.exitCode, first.stdout).toBe(0);
      expect(envelope(first)).toMatchObject({ command: "iteration.run", status: "ok", code: "iteration.run.ok" });
      expect((envelope(first).data as { binding?: unknown }).binding).toBeDefined();
      expect(JSON.stringify((envelope(first).data as { binding?: unknown }).binding)).not.toContain('"token"');
      expect(existsSync(snapshot)).toBe(false);
      expect(existsSync(root)).toBe(false);

      const registered = await registeredState(harness);
      const view = registered.data.workflows[0]!;
      expect(view.state).toMatchObject({ id: WORKFLOW_ID, type: "iteration", status: "running", compass_ref: COMPASS_REF });
      expect(view.state.branch).toEqual({ base: "main", target: "main" });
      expect(view.plans.map((item) => [item.plan.id, item.plan.status])).toEqual([[PLAN_A, "Todo"], [PLAN_B, "Todo"]]);
      for (const item of view.plans) {
        expect(item.plan.file).toBe(realpathSync(join(harness, "plans", `${item.plan.id}.md`)));
      }

      const retry = runCli(registerArgs(harness));
      expect(retry.exitCode).toBe(0);
      const receiptOnly = (data: unknown) => receiptStable({ ...(data as Record<string, unknown>), created: undefined, binding: undefined });
      expect(receiptOnly(envelope(retry).data)).toEqual(receiptOnly(envelope(first).data));
      expect(await registeredState(harness)).toEqual(registered);

      const bind = runCli(["workflow", "resume", "--workflow", WORKFLOW_ID, "--operation", "op-bind", "--harness", harness, "--session-id", FIXTURE_SESSION_ID], harness);
      expect(bind.exitCode, bind.stdout).toBe(0);
      const session = (envelope(bind).data as { steps?: { bind?: { data?: { role?: string; workflowId?: string } } } } | undefined)?.steps?.bind?.data;
      expect(session).toMatchObject({ role: "coordinator", workflowId: WORKFLOW_ID });
    });
  });

  test.each([
    {
      name: "missing Goal Contract admits with advisory warnings",
      op: "op-iteration-admission-missing",
      content: () => contractlessDocument(PLAN_A),
    },
    {
      name: "unconfirmed Goal Contract revision admits without hard block",
      op: "op-iteration-admission-stale",
      content: () => planDocument(PLAN_A, CONTRACT_DECLARATIONS.map((line) => line.replace("goal_contract_revision: r1", "goal_contract_revision: r2"))),
    },
  ])("$name", async ({ op, content }) => {
    await setupHarness(async (harness) => {
      writeFileSync(join(harness, "plans", `${PLAN_A}.md`), content());
      const admitted = runCli(registerArgs(harness, ["--operation", op]));
      expect(admitted.exitCode, admitted.stdout).toBe(0);
      expect(envelope(admitted)).toMatchObject({ command: "iteration.run", status: "ok", code: "iteration.run.ok" });
      expect((await registeredState(harness)).data.workflows.map((view) => view.state.id)).toEqual([WORKFLOW_ID]);
    });
  });

  test("malformed row refuses before authoring compass; valid registration replays after docs are deleted", async () => {
    await setupHarness(async (harness) => {
      const originalCompass = compassFrontmatter(WORKFLOW_ID).replace("pr_merge_policy: reviewed-auto\n", "");
      writeFileSync(compassPath(harness), originalCompass);
      writeFileSync(join(harness, "plans", `${PLAN_A}.md`), `---\nplan_id: ${PLAN_A}\nbad: [unclosed\n---\n# Bad\n`);
      const compassIdentity = statSync(compassPath(harness));

      const refused = runCli([...registerArgs(harness, ["--operation", "op-iteration-register-contract"]), "--merge-policy", "reviewed-auto"]);
      expect(refused.exitCode, refused.stdout).toBe(1);
      expect(message(refused)).toContain("unsupported flow array");
      const unchanged = statSync(compassPath(harness));
      expect({ ino: unchanged.ino, mtimeMs: unchanged.mtimeMs }).toEqual({ ino: compassIdentity.ino, mtimeMs: compassIdentity.mtimeMs });
      const unchangedDoc = parseCompassFrontmatterText(readFileSync(compassPath(harness), "utf8"), compassPath(harness));
      expect(unchangedDoc).not.toHaveProperty("pr_merge_policy");

      writeFileSync(compassPath(harness), compassFrontmatter(WORKFLOW_ID));
      writeFileSync(join(harness, "plans", `${PLAN_A}.md`), planDocument(PLAN_A, CONTRACT_DECLARATIONS.map((line) => line.replace(": r1", ": r2"))));
      const first = runCli(registerArgs(harness, ["--operation", "op-iteration-register-contract"]));
      expect(first.exitCode, first.stdout).toBe(0);
      const before = await registeredState(harness);

      const receiptOnly = (data: unknown) => receiptStable({ ...(data as Record<string, unknown>), created: undefined, binding: undefined });
      for (const id of [PLAN_A, PLAN_B]) rmSync(join(harness, "plans", `${id}.md`));
      const rowless = runCli(registerArgs(harness, ["--operation", "op-iteration-register-contract"]));
      expect(rowless.exitCode, rowless.stdout).toBe(0);
      expect(receiptOnly(envelope(rowless).data)).toEqual(receiptOnly(envelope(first).data));

      const refusedNew = runCli(registerArgs(harness, ["--operation", "op-iteration-register-contract-new"]));
      expect(refusedNew.exitCode, refusedNew.stdout).toBe(1);
      expect(envelope(refusedNew).code).toBe("plan-path.not-a-file");

      rmSync(compassPath(harness));
      const compassless = runCli(registerArgs(harness, ["--operation", "op-iteration-register-contract"]));
      expect(compassless.exitCode, compassless.stdout).toBe(0);
      expect(receiptOnly(envelope(compassless).data)).toEqual(receiptOnly(envelope(first).data));
      expect(await registeredState(harness)).toEqual(before);
    });
  });

  test("registers through symlinked --harness and transitions in place on distinct operation", async () => {
    await setupHarness(async (harness) => {
      const realHarness = realpathSync(harness);
      const linkedRoot = mkdtempSync(join(tmpdir(), "mstar-iteration-register-link-"));
      const harnessLink = join(linkedRoot, "harness");
      symlinkSync(realHarness, harnessLink);
      try {
        const absolute = runCli(registerArgs(harnessLink, [], join(realHarness, COMPASS_REF)));
        expect(absolute.exitCode, absolute.stdout).toBe(0);
        expect(envelope(absolute)).toMatchObject({ command: "iteration.run", status: "ok" });
        expect((await registeredState(realHarness)).data.workflows.map((view) => [view.state.id, view.state.compass_ref]))
          .toEqual([[WORKFLOW_ID, COMPASS_REF]]);
      } finally {
        rmSync(linkedRoot, { recursive: true, force: true });
      }

      const distinct = runCli(registerArgs(harness, ["--operation", "op-iteration-run-distinct"]));
      expect(distinct.exitCode).toBe(0);
      expect(envelope(distinct).data).toMatchObject({ iteration: WORKFLOW_ID, phase: "phase-2-execute", applied: true });
      expect((await registeredState(harness)).data.workflows.map((view) => view.state.id)).toEqual([WORKFLOW_ID]);
    });
  });

  test("auto-binds caller and auto-prepares linked feature checkout for follow-up plan progress", async () => {
    await setupHarness(async (harness) => {
      for (const id of [PLAN_A, PLAN_B]) {
        const planPath = join(harness, "plans", `${id}.md`);
        writeFileSync(planPath, readFileSync(planPath, "utf8").replace(/^working_branch:\s*main$/m, "working_branch: feat/iter-auto"));
      }
      const repo = dirname(harness);
      const linked = mkdtempSync(join(tmpdir(), "mstar-iteration-linked-"));
      rmSync(linked, { recursive: true, force: true });
      execFileSync("git", ["worktree", "add", "-b", "feat/iter-auto", linked, "main"], { cwd: repo, stdio: "ignore" });
      try {
        const reg = runCli(registerArgs(harness), linked);
        expect(reg.exitCode, reg.stdout).toBe(0);
        const data = envelope(reg).data as { binding?: unknown; preparations?: Array<{ planId: string }> };
        expect(data.binding).toBeDefined();
        expect(JSON.stringify(data.binding)).not.toContain('"token"');
        expect(data.preparations?.map((entry) => entry.planId)).toEqual([PLAN_A, PLAN_B]);

        const progress = runCli([
          "plan", "progress", "--workflow", WORKFLOW_ID, "--plan", PLAN_A,
          "--progress", JSON.stringify({ status: "InProgress", summary: "started directly" }), "--harness", harness,
        ], linked);
        expect(progress.exitCode, progress.stdout).toBe(0);
      } finally {
        execFileSync("git", ["worktree", "remove", "--force", linked], { cwd: repo, stdio: "ignore" });
      }
    });
  });

  test("skips auto-prepare when invoked from a linked feature worktree of a different repository", async () => {
    await setupHarness(async (harness) => {
      for (const id of [PLAN_A, PLAN_B]) {
        const planPath = join(harness, "plans", `${id}.md`);
        writeFileSync(planPath, readFileSync(planPath, "utf8").replace(/^working_branch:\s*main$/m, "working_branch: feat/iter-auto"));
      }
      const foreignRepo = mkdtempSync(join(tmpdir(), "mstar-iteration-foreign-repo-"));
      const foreignWorktree = mkdtempSync(join(tmpdir(), "mstar-iteration-foreign-wt-"));
      rmSync(foreignWorktree, { recursive: true, force: true });
      try {
        execFileSync("git", ["init", "-b", "main"], { cwd: foreignRepo, stdio: "ignore" });
        execFileSync("git", ["config", "user.name", "Fixture User"], { cwd: foreignRepo, stdio: "ignore" });
        execFileSync("git", ["config", "user.email", "fixture@example.com"], { cwd: foreignRepo, stdio: "ignore" });
        writeFileSync(join(foreignRepo, "README.md"), "# Foreign repo\n");
        execFileSync("git", ["add", "README.md"], { cwd: foreignRepo, stdio: "ignore" });
        execFileSync("git", ["commit", "-m", "init"], { cwd: foreignRepo, stdio: "ignore" });
        execFileSync("git", ["worktree", "add", "-b", "feat/iter-auto", foreignWorktree, "main"], { cwd: foreignRepo, stdio: "ignore" });

        const reg = runCli(registerArgs(harness), foreignWorktree);
        expect(reg.exitCode, reg.stdout).toBe(0);
        const data = envelope(reg).data as { binding?: unknown; preparations?: Array<{ planId: string }> };
        expect(data.binding).toBeDefined();
        expect(data.preparations).toBeUndefined();
      } finally {
        rmSync(foreignWorktree, { recursive: true, force: true });
        rmSync(foreignRepo, { recursive: true, force: true });
      }
    });
  });

  test("usage errors exit 2, outside compass exits 1 without artifacts, and help exits 0", async () => {
    await setupHarness((harness, { root, snapshot }) => {
      const base = registerArgs(harness);
      for (const args of [
        ["iteration", "run", "--operation", "op-x", "--harness", harness],
        [...base, "--merge-policy", " "],
        [...base, "--unknown-flag"],
        [...base, "excess-argument"],
      ]) {
        const result = runCli(args);
        expect(result.exitCode, `${args.join(" ")}: ${result.stdout}`).toBe(2);
      }

      const outside = join(harness, "..", "outside-compass.md");
      writeFileSync(outside, compassFrontmatter("20260918-outside"));
      const refused = runCli(registerArgs(harness, ["--operation", "op-iteration-run-outside"], outside));
      expect(refused.exitCode).toBe(1);
      expect(message(refused)).toBeDefined();
      expect(existsSync(root)).toBe(false);
      expect(existsSync(snapshot)).toBe(false);
      expect(runCli(["iteration", "run", "--help"]).exitCode).toBe(0);
    });
  }, MULTI_CLI_TEST_TIMEOUT_MS);
});
