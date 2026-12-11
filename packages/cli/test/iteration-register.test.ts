/**
 * CLI `mstar iteration run` — the one-shot iteration entry (successor of the
 * retired `iteration register`). Contract pinned here:
 * - exit 0: a reviewed compass registers the iteration — the workflow id is the
 *   compass `iteration_id`, its Todo rows are the compass plans list resolved
 *   through each plan document, and the registered workflow accepts a
 *   coordinator bind (`workflow resume`);
 * - replay: the same operation id returns the recorded receipt, including after
 *   the compass or the row contracts are gone;
 * - admission: a NEW registration refuses a row document without a complete,
 *   owner-confirmed Goal Contract, exactly as the standalone route does;
 * - exit 1: an occupied ACTIVE identity and an unusable compass refuse without
 *   artifacts; exit 2: usage; help exits 0.
 *
 * Every case runs the real CLI as a subprocess against an isolated temp fixture
 * harness — no live harness is ever touched.
 *
 * see packages/commands/src/families/iteration.ts (iteration.run)
 */
import { describe, expect, test } from "bun:test";
import { ensureCollaborationAuthority } from "@mstar-harness/engine/application";
import { initializeStore } from "@mstar-harness/engine/kernel";
import { readExecutionState, type ExecutionState } from "@mstar-harness/engine/workflow";
import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, realpathSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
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

/** The reviewed compass frontmatter of one iteration (the mstar-iteration §1.3 field set). */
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

function envelope(result: RunResult): CommandEnvelope {
  return JSON.parse(result.stdout) as CommandEnvelope;
}

function message(result: RunResult): string {
  return envelope(result).message ?? "";
}

function runCli(args: string[], cwd = CLI_ROOT): RunResult {
  return spawnCli(args, { cwd, env: { MSTAR_HOST_SESSION_ID: FIXTURE_SESSION_ID } });
}

function compassPath(harness: string, ref = COMPASS_REF): string {
  return join(harness, ref);
}

/** see docs/adr/proposed/process/2026-12-11-goal-driven-delivery.md - An owner-confirmed Goal Contract: every registered row document admits under the shared gate. */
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
  "The fixture registers and replays.",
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
  const declared = planFrontMatter(id, `# Plan ${id}\n\n${GOAL_CONTRACT}\n`);
  // see docs/adr/proposed/process/2026-12-11-goal-driven-delivery.md - The shared renderer may declare the contract itself; keep a single copy.
  return /^goal_contract_revision:/m.test(declared) ? declared : declared.replace(/^status:/m, `${declarations.join("\n")}\nstatus:`);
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

async function registeredState(harness: string): Promise<ExecutionState> {
  return readExecutionState({ harnessDir: harness });
}

describe("mstar iteration run", () => {
  test("registers a reviewed compass end to end: DB-only workflow with its Todo rows", async () => {
    await setupHarness(async (harness, { root, snapshot }) => {
      const result = runCli(registerArgs(harness));
      expect(result.stdout).toBeDefined();
      expect(result.exitCode, result.stdout).toBe(0);
      expect(envelope(result)).toMatchObject({ command: "iteration.run", status: "ok", code: "iteration.run.ok" });

      expect(existsSync(snapshot)).toBe(false);
      expect(existsSync(root)).toBe(false);

      const registered = await registeredState(harness);
      const view = registered.data.workflows[0]!;
      expect(view.state).toMatchObject({
        id: WORKFLOW_ID,
        type: "iteration",
        status: "running",
        compass_ref: COMPASS_REF,
      });
      expect(view.state.branch).toEqual({ base: "main", target: "main" });
      expect(view.plans.map((item) => [item.plan.id, item.plan.status])).toEqual([
        [PLAN_A, "Todo"],
        [PLAN_B, "Todo"],
      ]);
      for (const item of view.plans) {
        expect(item.plan.file).toBe(realpathSync(join(harness, "plans", `${item.plan.id}.md`)));
      }
    });
  });

  test("the registered workflow accepts a coordinator binding (exit 0)", async () => {
    await setupHarness(async (harness) => {
      expect(runCli(registerArgs(harness)).exitCode).toBe(0);
      const bind = runCli(["workflow", "resume", "--workflow", WORKFLOW_ID, "--operation", "op-bind", "--harness", harness, "--session-id", FIXTURE_SESSION_ID], harness);
      expect(bind.exitCode, bind.stdout).toBe(0);
      const payload = envelope(bind).data as { steps?: { bind?: { data?: { role?: string; workflowId?: string } } } } | undefined;
      const session = payload?.steps?.bind?.data;
      expect(session?.role).toBe("coordinator");
      expect(session?.workflowId).toBe(WORKFLOW_ID);
    });
  });

  test("an exact retry replays the same ACTIVE registration without changing state", async () => {
    await setupHarness(async (harness) => {
      const first = runCli(registerArgs(harness));
      expect(first.exitCode).toBe(0);
      const before = await registeredState(harness);

      const retry = runCli(registerArgs(harness));
      expect(retry.exitCode).toBe(0);
      expect(envelope(retry)).toMatchObject({ command: "iteration.run", status: "ok", code: "iteration.run.ok" });
      const withoutCreated = (data: unknown) => receiptStable({ ...(data as Record<string, unknown>), created: undefined });
      expect(withoutCreated(envelope(retry).data)).toEqual(withoutCreated(envelope(first).data));
      expect(await registeredState(harness)).toEqual(before);
    });
  });

  test("a row document with no confirmed Goal Contract refuses the new registration", async () => {
    await setupHarness(async (harness) => {
      // see packages/engine/src/domains/workflow/execution-registration-request.ts - Iteration registration runs the same admission as standalone, so a row the standalone route would refuse cannot register through an iteration.
      writeFileSync(join(harness, "plans", `${PLAN_A}.md`), planFrontMatter(PLAN_A, `# Plan ${PLAN_A}\n`));
      const refused = runCli(registerArgs(harness, ["--operation", "op-iteration-admission-missing"]));
      expect(refused.exitCode, refused.stdout).toBe(1);
      expect(envelope(refused).code).toBe("coordination.invalid-input");
      expect(message(refused)).toContain("lint.plan.goal-contract.missing");
      expect((await registeredState(harness)).data.workflows).toEqual([]);
    });
  });

  test("a revision the owner has not confirmed refuses and names the renewal", async () => {
    await setupHarness(async (harness) => {
      writeFileSync(join(harness, "plans", `${PLAN_A}.md`), planDocument(
        PLAN_A,
        CONTRACT_DECLARATIONS.map((line) => line.replace("goal_contract_revision: r1", "goal_contract_revision: r2")),
      ));
      const refused = runCli(registerArgs(harness, ["--operation", "op-iteration-admission-stale"]));
      expect(refused.exitCode, refused.stdout).toBe(1);
      expect(envelope(refused).code).toBe("coordination.invalid-input");
      expect(message(refused)).toContain("lint.plan.goal-contract.stale");
      expect(message(refused)).toContain("goal_contract_confirmed_revision: r2");
      expect((await registeredState(harness)).data.workflows).toEqual([]);
    });
  });

  test("confirming the row contracts admits and a committed registration replays", async () => {
    await setupHarness(async (harness) => {
      const operation = "op-iteration-register-contract";
      writeFileSync(join(harness, "plans", `${PLAN_A}.md`), planDocument(
        PLAN_A,
        CONTRACT_DECLARATIONS.map((line) => line.replace("goal_contract_revision: r1", "goal_contract_revision: r2")),
      ));
      expect(runCli(registerArgs(harness, ["--operation", operation])).exitCode).toBe(1);

      writeFileSync(join(harness, "plans", `${PLAN_A}.md`), planDocument(PLAN_A, CONTRACT_DECLARATIONS.map((line) => line.replace(": r1", ": r2"))));
      const first = runCli(registerArgs(harness, ["--operation", operation]));
      expect(first.exitCode, first.stdout).toBe(0);
      const before = await registeredState(harness);
      expect(before.data.workflows.map((view) => view.state.id)).toEqual([WORKFLOW_ID]);

      // see packages/engine/src/domains/workflow/execution-registration-request.ts - The committed operation id replays, so removing the row contracts afterwards cannot re-open admission for the same intent.
      for (const id of [PLAN_A, PLAN_B]) {
        writeFileSync(join(harness, "plans", `${id}.md`), planFrontMatter(id, `# Plan ${id}\n`));
      }
      const retry = runCli(registerArgs(harness, ["--operation", operation]));
      expect(retry.exitCode, retry.stdout).toBe(0);
      const withoutCreated = (data: unknown) => receiptStable({ ...(data as Record<string, unknown>), created: undefined });
      expect(withoutCreated(envelope(retry).data)).toEqual(withoutCreated(envelope(first).data));
      expect(await registeredState(harness)).toEqual(before);

      const refusedNew = runCli(registerArgs(harness, ["--operation", "op-iteration-register-contract-new"]));
      expect(refusedNew.exitCode).toBe(1);
      expect(await registeredState(harness)).toEqual(before);
    });
  });

  test("a compass under a symlinked --harness registers against its real document", async () => {
    await setupHarness(async (harness) => {
      const realHarness = realpathSync(harness);
      const linkedRoot = mkdtempSync(join(tmpdir(), "mstar-iteration-register-link-"));
      const harnessLink = join(linkedRoot, "harness");
      symlinkSync(realHarness, harnessLink);
      try {
        const absolute = runCli(registerArgs(harnessLink, [], join(realHarness, COMPASS_REF)));
        expect(absolute.exitCode, absolute.stdout).toBe(0);
        expect(envelope(absolute)).toMatchObject({ command: "iteration.run", status: "ok" });
        const registered = await registeredState(realHarness);
        expect(registered.data.workflows.map((view) => [view.state.id, view.state.compass_ref])).toEqual([[WORKFLOW_ID, COMPASS_REF]]);
      } finally {
        rmSync(linkedRoot, { recursive: true, force: true });
      }
    });
  });

  test("a distinct registration intent refuses an occupied ACTIVE workflow identity", async () => {
    await setupHarness(async (harness) => {
      expect(runCli(registerArgs(harness)).exitCode).toBe(0);
      const before = await registeredState(harness);
      const distinct = runCli(registerArgs(harness, ["--operation", "op-iteration-run-distinct"]));
      expect(distinct.exitCode).toBe(1);
      expect(await registeredState(harness)).toEqual(before);
    });
  });

  test("usage errors exit 2 without artifacts; help exits 0", async () => {
    await setupHarness((harness, { root, snapshot }) => {
      const base = registerArgs(harness);
      const variants: string[][] = [
        ["iteration", "run", "--operation", "op-x", "--harness", harness],
        [...base, "--merge-policy", " "],
        [...base, "--unknown-flag"],
        [...base, "excess-argument"],
      ];
      for (const args of variants) {
        const result = runCli(args);
        if (result.exitCode !== 2) throw new Error(`expected usage for ${args.join(" ")}, got: ${result.stdout}`);
      }
      expect(existsSync(root)).toBe(false);
      expect(existsSync(snapshot)).toBe(false);

      const help = runCli(["iteration", "run", "--help"]);
      expect(help.exitCode).toBe(0);
    });
  }, MULTI_CLI_TEST_TIMEOUT_MS);

  test("an unusable compass exits 1 without creating artifacts", async () => {
    await setupHarness((harness, { root, snapshot }) => {
      const outside = join(harness, "..", "outside-compass.md");
      writeFileSync(outside, compassFrontmatter("20260918-outside"));
      const refused = runCli(registerArgs(harness, ["--operation", "op-iteration-run-outside"], outside));
      expect(refused.exitCode).toBe(1);
      expect(message(refused)).toBeDefined();
      expect(existsSync(root)).toBe(false);
      expect(existsSync(snapshot)).toBe(false);
    });
  });
});
