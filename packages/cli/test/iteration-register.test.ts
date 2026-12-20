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
  // The requested declaration set is the fixture's state, never the renderer's
  // default: whatever the shared renderer supplies is replaced.
  // see docs/adr/proposed/process/2026-12-11-goal-driven-delivery.md
  const revision = /^goal_contract_revision:\s*(\S+)/m.exec(declarations.join("\n"))?.[1] ?? "r1";
  const body = `# Plan ${id}\n\n${GOAL_CONTRACT}\n\n## Acceptance Criteria\n\n| ID | Contract revision | Goal items | Evidence type | Prototype revision | Definition |\n|---|---|---|---|---|---|\n| AC-1 | ${revision} | G1 | test | N/A | The fixture plan registers. |\n`;
  const declared = planFrontMatter(id, body, { goal_contract: "" }).replace(/^goal_contract_.*$\n?/gm, "");
  return declarations.length === 0 ? declared : declared.replace(/^status:/m, `${declarations.join("\n")}\nstatus:`);
}

/** see docs/adr/proposed/process/2026-12-11-goal-driven-delivery.md - The renderer's `## Goal Contract` body through the next level-1/2 heading, so the fixture states no contract whatever the default renderer supplies. */
function withoutGoalContract(text: string): string {
  return text.replace(/^## Goal Contract[^\n]*\n[\s\S]*?(?=^#{1,2} |(?![\s\S]))/m, "");
}

/** see docs/adr/proposed/process/2026-12-11-goal-driven-delivery.md — a row document stating no Goal Contract, whatever the shared renderer supplies by default. */
function contractlessDocument(id: string): string {
  return withoutGoalContract(planFrontMatter(id, `# Plan ${id}\n`)).replace(/^goal_contract_.*$\n?/gm, "");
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
      expect((envelope(first).data as { binding?: unknown }).binding).toBeDefined();
      expect(JSON.stringify((envelope(first).data as { binding?: unknown }).binding)).not.toContain('"token"');
      const before = await registeredState(harness);

      const retry = runCli(registerArgs(harness));
      expect(retry.exitCode).toBe(0);
      expect(envelope(retry)).toMatchObject({ command: "iteration.run", status: "ok", code: "iteration.run.ok" });
      const receiptOnly = (data: unknown) => receiptStable({ ...(data as Record<string, unknown>), created: undefined, binding: undefined });
      expect(receiptOnly(envelope(retry).data)).toEqual(receiptOnly(envelope(first).data));
      expect(await registeredState(harness)).toEqual(before);
    });
  });

  test("a row document with no confirmed Goal Contract refuses the new registration", async () => {
    await setupHarness(async (harness) => {
      // see packages/engine/src/domains/workflow/execution-registration-request.ts - Iteration registration runs the same admission as standalone, so a row the standalone route would refuse cannot register through an iteration.
      writeFileSync(join(harness, "plans", `${PLAN_A}.md`), contractlessDocument(PLAN_A));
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

  test("confirming the row contracts admits and a committed registration replays after its documents are deleted", async () => {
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

      const receiptOnly = (data: unknown) => receiptStable({ ...(data as Record<string, unknown>), created: undefined, binding: undefined });

      // see packages/engine/src/domains/workflow/execution-registration-request.ts - The committed operation id replays, so deleting a row document afterwards cannot re-open admission for the same intent.
      for (const id of [PLAN_A, PLAN_B]) rmSync(join(harness, "plans", `${id}.md`));
      const rowless = runCli(registerArgs(harness, ["--operation", operation]));
      expect(rowless.exitCode, rowless.stdout).toBe(0);
      expect(receiptOnly(envelope(rowless).data)).toEqual(receiptOnly(envelope(first).data));

      // see packages/commands/src/families/workflow.impl.ts — a new operation id has no receipt, so the deleted rows refuse it again.
      const refusedNew = runCli(registerArgs(harness, ["--operation", "op-iteration-register-contract-new"]));
      expect(refusedNew.exitCode, refusedNew.stdout).toBe(1);
      expect(envelope(refusedNew).code).toBe("plan-path.not-a-file");

      // see packages/commands/src/families/workflow.impl.ts - The compass is the other intent input: the same committed operation replays without it.
      rmSync(compassPath(harness));
      const compassless = runCli(registerArgs(harness, ["--operation", operation]));
      expect(compassless.exitCode, compassless.stdout).toBe(0);
      expect(receiptOnly(envelope(compassless).data)).toEqual(receiptOnly(envelope(first).data));
      expect(await registeredState(harness)).toEqual(before);
    });
  });

  test("a changed compass intent under the same operation conflicts instead of replaying", async () => {
    await setupHarness(async (harness) => {
      const args = ["iteration", "run", "--compass", compassPath(harness), "--operation", "op-iteration-run-changed-intent", "--harness", harness];
      expect(runCli(args).exitCode).toBe(0);
      const before = await registeredState(harness);

      // see packages/engine/src/domains/workflow/execution-registration.ts - The merge policy is part of the registration intent: a changed intent behind the same operation id conflicts and writes nothing.
      writeFileSync(compassPath(harness), compassFrontmatter(WORKFLOW_ID).replace("pr_merge_policy: reviewed-auto", "pr_merge_policy: owner-gated"));
      const changed = runCli(args);
      expect(changed.exitCode, changed.stdout).toBe(1);
      expect(envelope(changed).code).toBe("execution.operation-conflict");
      expect(await registeredState(harness)).toEqual(before);
    });
  });

  test("a missing compass replays only its own iteration and matching explicit facts", async () => {
    await setupHarness(async (harness) => {
      const operation = "op-iteration-run-bound";
      const args = registerArgs(harness, ["--operation", operation]);
      expect(runCli(args).exitCode).toBe(0);
      const before = await registeredState(harness);
      rmSync(compassPath(harness));

      // see packages/commands/src/families/workflow.impl.ts - A receipt is bound to the registration it committed: a missing compass of another iteration never replays it.
      const other = runCli(["iteration", "run", "--compass", join(harness, "iterations", "20260918-iteration-other", "delivery-compass.md"), "--operation", operation, "--harness", harness]);
      expect(other.exitCode, other.stdout).toBe(1);
      expect(envelope(other).code).toBe("execution.operation-conflict");

      const changedPolicy = runCli([...args, "--merge-policy", "owner-gated"]);
      expect(changedPolicy.exitCode, changedPolicy.stdout).toBe(1);
      expect(envelope(changedPolicy).code).toBe("execution.operation-conflict");

      const replay = runCli(args);
      expect(replay.exitCode, replay.stdout).toBe(0);
      expect(envelope(replay).data).toMatchObject({ workflowId: WORKFLOW_ID, iteration: WORKFLOW_ID, replayed: true });
      expect(await registeredState(harness)).toEqual(before);
    });
  });

  test("an ambiguous compass selector refuses instead of replaying a committed registration", async () => {
    await setupHarness(async (harness) => {
      const operation = "op-iteration-run-ambiguous";
      expect(runCli(registerArgs(harness, ["--operation", operation])).exitCode).toBe(0);
      const before = await registeredState(harness);

      // see packages/commands/src/families/workflow.impl.ts - A bare id that also names a harness-relative document is ambiguous, so no document is selected and nothing replays.
      writeFileSync(join(harness, WORKFLOW_ID), compassFrontmatter(WORKFLOW_ID));
      const ambiguous = runCli(["iteration", "run", "--compass", WORKFLOW_ID, "--operation", operation, "--harness", harness]);
      expect(ambiguous.exitCode, ambiguous.stdout).toBe(2);
      expect(envelope(ambiguous).code).toBe("iteration.run.compass-not-found");
      expect(message(ambiguous)).toContain("names both");
      expect(await registeredState(harness)).toEqual(before);
    });
  });

  test("a plan registration receipt never replays as an iteration success", async () => {
    await setupHarness(async (harness) => {
      const operation = "op-plan-registration-receipt";
      const registered = runCli(["plan", "run", "--plan-file", join(harness, "plans", `${PLAN_A}.md`), "--plan", PLAN_A, "--operation", operation, "--harness", harness]);
      expect(registered.exitCode, registered.stdout).toBe(0);
      const before = await registeredState(harness);

      // see packages/commands/src/families/workflow.impl.ts - The receipt answers for its own kind and target: a missing compass of another iteration never replays a plan registration.
      const replayed = runCli(["iteration", "run", "--compass", join(harness, "iterations", "20260918-iteration-unregistered", "delivery-compass.md"), "--operation", operation, "--harness", harness]);
      expect(replayed.exitCode, replayed.stdout).toBe(1);
      expect(envelope(replayed).code).toBe("execution.operation-conflict");
      expect(message(replayed)).toContain("plan");
      expect(await registeredState(harness)).toEqual(before);
    });
  });

  test("a changed readable compass with a missing row refuses instead of replaying", async () => {
    await setupHarness(async (harness) => {
      const operation = "op-iteration-run-changed-with-missing-row";
      expect(runCli(registerArgs(harness, ["--operation", operation])).exitCode).toBe(0);
      const before = await registeredState(harness);
      rmSync(join(harness, "plans", `${PLAN_B}.md`));
      writeFileSync(compassPath(harness), compassFrontmatter(WORKFLOW_ID).replace("target_branch: main", "target_branch: release"));

      // see packages/commands/src/families/workflow.impl.ts - A missing row only hides the row list; every fact the readable compass still states is compared, so a changed anchor refuses.
      const changed = runCli(registerArgs(harness, ["--operation", operation]));
      expect(changed.exitCode, changed.stdout).toBe(1);
      expect(envelope(changed).code).toBe("execution.operation-conflict");
      expect(message(changed)).toContain("branch target");
      expect(await registeredState(harness)).toEqual(before);
    });
  });

  test("a missing row hides no later row: a changed readable title refuses instead of replaying", async () => {
    await setupHarness(async (harness) => {
      const operation = "op-iteration-run-missing-then-changed-title";
      expect(runCli(registerArgs(harness, ["--operation", operation])).exitCode).toBe(0);
      const before = await registeredState(harness);
      rmSync(join(harness, "plans", `${PLAN_A}.md`));
      writeFileSync(join(harness, "plans", `${PLAN_B}.md`), planDocument(PLAN_B).replace(`# Plan ${PLAN_B}`, "# Rewritten beta"));

      // see packages/commands/src/families/workflow.impl.ts - One absent row only leaves the comparison; every later readable row is still derived and compared to its committed title.
      const changed = runCli(registerArgs(harness, ["--operation", operation]));
      expect(changed.exitCode, changed.stdout).toBe(1);
      expect(envelope(changed).code).toBe("execution.operation-conflict");
      expect(message(changed)).toContain(`plan row '${PLAN_B}'`);
      expect(await registeredState(harness)).toEqual(before);
    });
  });

  test("a missing row hides no later row: an invalid readable plan_id refuses with its own error", async () => {
    await setupHarness(async (harness) => {
      const operation = "op-iteration-run-missing-then-invalid-row";
      expect(runCli(registerArgs(harness, ["--operation", operation])).exitCode).toBe(0);
      const before = await registeredState(harness);
      rmSync(join(harness, "plans", `${PLAN_A}.md`));
      writeFileSync(join(harness, "plans", `${PLAN_B}.md`), planDocument(PLAN_B).replace(`plan_id: ${PLAN_B}`, "plan_id: another-plan"));

      // see packages/commands/src/families/workflow.impl.ts - A readable row's derivation error is propagated, never converted into the missing-row replay.
      const changed = runCli(registerArgs(harness, ["--operation", operation]));
      expect(changed.exitCode, changed.stdout).toBe(1);
      expect(envelope(changed).code).toBe("plan-path.identity-mismatch");
      expect(await registeredState(harness)).toEqual(before);
    });
  });

  test("a row document replaced by a directory refuses instead of replaying", async () => {
    await setupHarness(async (harness) => {
      const operation = "op-iteration-run-directory-row";
      expect(runCli(registerArgs(harness, ["--operation", operation])).exitCode).toBe(0);
      const before = await registeredState(harness);
      rmSync(join(harness, "plans", `${PLAN_A}.md`));
      mkdirSync(join(harness, "plans", `${PLAN_A}.md`));

      // see packages/engine/src/domains/workflow/plan-path.ts - Only a genuinely absent document is deletion: an entry that exists but is not a readable file refuses.
      const refused = runCli(registerArgs(harness, ["--operation", operation]));
      expect(refused.exitCode, refused.stdout).toBe(1);
      expect(envelope(refused).code).toBe("plan-path.not-a-file");
      expect(message(refused)).toContain("not a readable file");
      expect(await registeredState(harness)).toEqual(before);
    });
  });

  test("a compass replaced by a directory refuses instead of replaying", async () => {
    await setupHarness(async (harness) => {
      const operation = "op-iteration-run-directory-compass";
      expect(runCli(registerArgs(harness, ["--operation", operation])).exitCode).toBe(0);
      const before = await registeredState(harness);
      rmSync(compassPath(harness));
      mkdirSync(compassPath(harness));

      // see packages/commands/src/families/workflow.impl.ts - The compass resolver distinguishes an absent target from one that is present and not a readable file, and only the former replays.
      const refused = runCli(registerArgs(harness, ["--operation", operation]));
      expect(refused.exitCode, refused.stdout).toBe(2);
      expect(envelope(refused).code).toBe("iteration.run.compass-not-found");
      expect(message(refused)).toContain("not a readable file");
      expect(await registeredState(harness)).toEqual(before);
    });
  });

  test("a bare id whose root path is a directory refuses instead of replaying", async () => {
    await setupHarness(async (harness) => {
      const operation = "op-iteration-run-directory-root";
      expect(runCli(registerArgs(harness, ["--operation", operation])).exitCode).toBe(0);
      const before = await registeredState(harness);
      rmSync(compassPath(harness));
      mkdirSync(join(harness, WORKFLOW_ID));

      // see packages/commands/src/families/workflow.impl.ts - A present target that is not a readable file refuses for a bare selector too, so no receipt answers a directory.
      const refused = runCli(["iteration", "run", "--compass", WORKFLOW_ID, "--operation", operation, "--harness", harness]);
      expect(refused.exitCode, refused.stdout).toBe(2);
      expect(envelope(refused).code).toBe("iteration.run.compass-not-found");
      expect(message(refused)).toContain("not a readable file");
      expect(await registeredState(harness)).toEqual(before);
    });
  });

  test("a bare id whose root path is a directory still selects the readable canonical compass", async () => {
    await setupHarness(async (harness) => {
      mkdirSync(join(harness, WORKFLOW_ID));

      // see packages/commands/src/families/workflow.impl.ts - The readable iteration compass is the bare selector's own
      // document, so a same-named root-level entry that is not a file never shadows it.
      const registered = runCli(["iteration", "run", "--compass", WORKFLOW_ID, "--operation", "op-iteration-run-root-directory-shadow", "--harness", harness]);
      expect(registered.exitCode, registered.stdout).toBe(0);
      expect(envelope(registered).data).toMatchObject({ workflowId: WORKFLOW_ID, iteration: WORKFLOW_ID });
    });
  });

  test("a bare id whose canonical compass is a directory refuses instead of replaying", async () => {
    await setupHarness(async (harness) => {
      const operation = "op-iteration-run-canonical-directory";
      expect(runCli(registerArgs(harness, ["--operation", operation])).exitCode).toBe(0);
      const before = await registeredState(harness);
      rmSync(compassPath(harness));
      mkdirSync(compassPath(harness));

      // see packages/commands/src/families/workflow.impl.ts - An unreadable candidate is present, not deleted, so no
      // receipt answers it.
      const refused = runCli(["iteration", "run", "--compass", WORKFLOW_ID, "--operation", operation, "--harness", harness]);
      expect(refused.exitCode, refused.stdout).toBe(2);
      expect(envelope(refused).code).toBe("iteration.run.compass-not-found");
      expect(message(refused)).toContain("not a readable file");
      expect(await registeredState(harness)).toEqual(before);
    });
  });

  test("a missing explicit compass path replays only the reference it was registered from", async () => {
    await setupHarness(async (harness) => {
      const operation = "op-iteration-run-alternate-compass";
      const alternate = join(harness, "alt", "compass-alpha.md");
      mkdirSync(dirname(alternate), { recursive: true });
      writeFileSync(alternate, compassFrontmatter(WORKFLOW_ID));
      expect(runCli(registerArgs(harness, ["--operation", operation], alternate)).exitCode).toBe(0);
      const before = await registeredState(harness);
      rmSync(alternate);
      rmSync(compassPath(harness));

      // see packages/commands/src/families/workflow.impl.ts - A missing explicit path is bound to the registration's recorded compass reference: the canonical path of the same iteration id is another document and never replays.
      const canonical = runCli(registerArgs(harness, ["--operation", operation]));
      expect(canonical.exitCode, canonical.stdout).toBe(1);
      expect(envelope(canonical).code).toBe("execution.operation-conflict");
      expect(message(canonical)).toContain("recorded compass");

      const replay = runCli(registerArgs(harness, ["--operation", operation], alternate));
      expect(replay.exitCode, replay.stdout).toBe(0);
      expect(envelope(replay).data).toMatchObject({ workflowId: WORKFLOW_ID, iteration: WORKFLOW_ID, replayed: true });
      expect(await registeredState(harness)).toEqual(before);
    });
  });

  test("a missing root-level bare compass replays the registration recorded from that document", async () => {
    await setupHarness(async (harness) => {
      const operation = "op-iteration-run-root-level-bare";
      rmSync(compassPath(harness));
      writeFileSync(join(harness, WORKFLOW_ID), compassFrontmatter(WORKFLOW_ID));
      expect(runCli(registerArgs(harness, ["--operation", operation], WORKFLOW_ID)).exitCode).toBe(0);
      const before = await registeredState(harness);

      rmSync(join(harness, WORKFLOW_ID));
      // see packages/commands/src/families/workflow.impl.ts - A bare id names either a root-level document or the canonical iteration compass; the receipt records which one, and that reference replays after deletion.
      const replay = runCli(["iteration", "run", "--compass", WORKFLOW_ID, "--operation", operation, "--harness", harness]);
      expect(replay.exitCode, replay.stdout).toBe(0);
      expect(envelope(replay).data).toMatchObject({ workflowId: WORKFLOW_ID, iteration: WORKFLOW_ID, replayed: true });
      expect(await registeredState(harness)).toEqual(before);
    });
  });

  test("a missing canonical bare compass replays the registration recorded from that document", async () => {
    await setupHarness(async (harness) => {
      const operation = "op-iteration-run-canonical-bare";
      expect(runCli(registerArgs(harness, ["--operation", operation])).exitCode).toBe(0);
      const before = await registeredState(harness);

      rmSync(compassPath(harness));
      const replay = runCli(["iteration", "run", "--compass", WORKFLOW_ID, "--operation", operation, "--harness", harness]);
      expect(replay.exitCode, replay.stdout).toBe(0);
      expect(envelope(replay).data).toMatchObject({ workflowId: WORKFLOW_ID, iteration: WORKFLOW_ID, replayed: true });
      expect(await registeredState(harness)).toEqual(before);
    });
  });

  test("a bare compass never replays a receipt recorded from another reference", async () => {
    await setupHarness(async (harness) => {
      const operation = "op-iteration-run-bare-foreign-reference";
      const alternate = join(harness, "alt", "compass-alpha.md");
      mkdirSync(dirname(alternate), { recursive: true });
      writeFileSync(alternate, compassFrontmatter(WORKFLOW_ID));
      expect(runCli(registerArgs(harness, ["--operation", operation], alternate)).exitCode).toBe(0);
      const before = await registeredState(harness);
      rmSync(alternate);
      rmSync(compassPath(harness));

      // see packages/commands/src/families/workflow.impl.ts - The bare selector's two targets are its own root-level document and the canonical compass; a receipt recorded from any other reference is a different document, not a missing spelling.
      const bare = runCli(["iteration", "run", "--compass", WORKFLOW_ID, "--operation", operation, "--harness", harness]);
      expect(bare.exitCode, bare.stdout).toBe(1);
      expect(envelope(bare).code).toBe("execution.operation-conflict");
      expect(message(bare)).toContain("recorded compass");
      expect(await registeredState(harness)).toEqual(before);
    });
  });

  test("an explicit canonical path never replays a receipt recorded from the root-level document", async () => {
    await setupHarness(async (harness) => {
      const operation = "op-iteration-run-root-level-explicit";
      rmSync(compassPath(harness));
      writeFileSync(join(harness, WORKFLOW_ID), compassFrontmatter(WORKFLOW_ID));
      expect(runCli(registerArgs(harness, ["--operation", operation], WORKFLOW_ID)).exitCode).toBe(0);
      const before = await registeredState(harness);

      rmSync(join(harness, WORKFLOW_ID));
      // see packages/commands/src/families/workflow.impl.ts - The root-level document replays only through the bare selector: an explicit canonical path names a different document, even for the same iteration id.
      const explicit = runCli(registerArgs(harness, ["--operation", operation], `iterations/${WORKFLOW_ID}/delivery-compass.md`));
      expect(explicit.exitCode, explicit.stdout).toBe(1);
      expect(envelope(explicit).code).toBe("execution.operation-conflict");
      expect(message(explicit)).toContain("recorded compass");
      expect(await registeredState(harness)).toEqual(before);
    });
  });

  test("an unreadable row document refuses instead of replaying", async () => {
    await setupHarness(async (harness) => {
      const operation = "op-iteration-run-unreadable-row";
      expect(runCli(registerArgs(harness, ["--operation", operation])).exitCode).toBe(0);
      const before = await registeredState(harness);
      writeFileSync(join(harness, "plans", `${PLAN_A}.md`), planDocument(PLAN_A).replace(`plan_id: ${PLAN_A}`, "plan_id: another-plan"));

      // see packages/commands/src/families/workflow.impl.ts - Only a deleted document falls back to the receipt: a readable row that fails its own proof refuses on its own error.
      const changed = runCli(registerArgs(harness, ["--operation", operation]));
      expect(changed.exitCode, changed.stdout).toBe(1);
      expect(envelope(changed).code).toBe("plan-path.identity-mismatch");
      expect(await registeredState(harness)).toEqual(before);
    });
  });

  test("an invalid row refuses before an explicit compass fact is authored", async () => {
    await setupHarness(async (harness) => {
      // see packages/commands/src/families/workflow.impl.ts — the compass omits pr_merge_policy and the caller supplies it, so without a pre-authoring admission the document is written and renamed before the row is refused.
      const original = compassFrontmatter(WORKFLOW_ID).replace("pr_merge_policy: reviewed-auto\n", "");
      writeFileSync(compassPath(harness), original);
      writeFileSync(join(harness, "plans", `${PLAN_A}.md`), contractlessDocument(PLAN_A));
      const compassIdentity = statSync(compassPath(harness));

      const refused = runCli([...registerArgs(harness), "--merge-policy", "reviewed-auto"]);
      expect(refused.exitCode, refused.stdout).toBe(1);
      expect(envelope(refused).code).toBe("coordination.invalid-input");
      expect(message(refused)).toContain("lint.plan.goal-contract.missing");

      // see packages/commands/src/families/workflow.impl.ts — the file's bytes and its own inode/mtime are the proof that no write or rename happened.
      const unchanged = statSync(compassPath(harness));
      expect({ ino: unchanged.ino, mtimeMs: unchanged.mtimeMs }).toEqual({ ino: compassIdentity.ino, mtimeMs: compassIdentity.mtimeMs });
      // see packages/commands/src/families/workflow.impl.ts — the compass still states its own facts and gained no authored policy, so no write happened.
      const unchangedDoc = parseCompassFrontmatterText(readFileSync(compassPath(harness), "utf8"), compassPath(harness));
      expect(unchangedDoc).toMatchObject({ iteration_id: WORKFLOW_ID, iteration_base_branch: "main", target_branch: "main" });
      expect(unchangedDoc).not.toHaveProperty("pr_merge_policy");
      expect((await registeredState(harness)).data.workflows).toEqual([]);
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

  test("a distinct operation on an already-bound iteration transitions in place without creating a second workflow", async () => {
    await setupHarness(async (harness) => {
      expect(runCli(registerArgs(harness)).exitCode).toBe(0);
      const distinct = runCli(registerArgs(harness, ["--operation", "op-iteration-run-distinct"]));
      expect(distinct.exitCode).toBe(0);
      expect(envelope(distinct).data).toMatchObject({ iteration: WORKFLOW_ID, phase: "phase-2-execute", applied: true });
      expect((await registeredState(harness)).data.workflows.map((view) => view.state.id)).toEqual([WORKFLOW_ID]);
    });
  });

  test("auto-binds the caller so follow-up plan progress succeeds without workflow resume and auto-prepares linked feature checkouts", async () => {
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
          "plan", "progress",
          "--workflow", WORKFLOW_ID,
          "--plan", PLAN_A,
          "--progress", JSON.stringify({ status: "InProgress", summary: "started directly" }),
          "--harness", harness,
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
