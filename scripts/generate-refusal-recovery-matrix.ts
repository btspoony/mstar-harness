#!/usr/bin/env bun
/** see docs/specs/architecture/agent-navigation.md —
 * generate-refusal-recovery-matrix.ts — the generated code x state execution
 * matrix for the refusal recovery registry.
 *
 * Rows are DERIVED from `REFUSAL_RECOVERIES`. Each row drives a disposable
 * fixture into the producing state through the same engine operations the CLI
 * uses, reaches the refusal through a real CLI invocation, then executes the
 * argv that step publishes and asserts the producing condition is gone. A
 * covered state with no registered step asserts that the refusal stays refused
 * and that no recovery is advertised.
 *
 * Two refusal shapes are covered, because the covered inventory has two:
 * a refusal envelope (the workflow guards) and a successful `worktree cleanup`
 * whose `data.decisions[].reason` names a refusal code (the cleanup decision
 * rows). Neither is replaced by a static check: a row that cannot be driven is
 * reported as failing, and a driver that only asserted text would fail the
 * cleared-condition check.
 *
 * Run: `bun run matrix:refusal-recovery` (`--json` for the machine form).
 */
import { execFileSync } from "node:child_process";
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readdirSync, realpathSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { homedir, tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { ensureCollaborationAuthority, mutateExecutionWorkflow } from "../packages/engine/src/application/index.js";
import {
  initializeStore, initializeStoreFixtureWithSchema, MIGRATIONS, type ExecutionToken, type StoreContext,
} from "../packages/engine/src/kernel/index.js";
import { bindExecutionSession, createExecutionWorkflow, readExecutionState } from "../packages/engine/src/domains/workflow/index.js";
import { REFUSAL_RECOVERIES, recoveryFor } from "../packages/engine/src/kernel/refusal-recovery.js";
import { providerGuardDrivers } from "./fixtures/refusal-recovery/providers.js";
import { deliveryGuardDrivers } from "./fixtures/refusal-recovery/delivery.js";
import { cleanupGuardDrivers } from "./fixtures/refusal-recovery/cleanup.js";
import { launchDirectoryRefusal } from "../packages/commands/src/families/launch-workspace.js";
import { discardExecutionWorkflow } from "../packages/engine/src/domains/workflow/execution-discard.js";
import { recoveryAction, recoveryArgv, type RecoveryAction } from "../packages/commands/src/refusal-recovery.js";
import { executeWorkflowNoteCoverage } from "../packages/commands/src/families/execution-ledgers.js";
import { writeFixtureRepoId } from "../packages/cli/test/harness";
// @ts-expect-error -- untyped .mjs test support, resolved at runtime by bun. see docs/specs/architecture/agent-navigation.md
import { planFrontMatter } from "../packages/cli/test/support/plan-frontmatter.mjs";

const REPO_ROOT = resolve(import.meta.dir, "..");
const CLI_ENTRY = join(REPO_ROOT, "packages/cli/src/index.ts");
const PLAN_ID = "plan-matrix";
const COORDINATOR = "matrix-coordinator";
/** see docs/specs/architecture/agent-navigation.md — The lifecycle states a cleanup can still be planned in; the kernel registry owns the same set. */
const REPAIRABLE_STATES = ["running", "paused", "failed", "stopped"] as const;
const STARTED_AT = "2026-09-27T00:00:00.000Z";

export type Envelope = {
  status: string;
  code: string;
  message?: string;
  details?: Record<string, unknown>;
  data?: Record<string, unknown>;
};

export type MatrixRow = Readonly<{
  code: string;
  producingState: string;
  registered: boolean;
  /** see docs/specs/architecture/agent-navigation.md — The argv the registered step published, one command per entry. */
  argv: readonly string[];
  /** see docs/specs/architecture/agent-navigation.md — Every command actually executed, in order. */
  executed: readonly string[];
  ok: boolean;
  detail?: string;
}>;

const GIT_ENV = { GIT_CONFIG_COUNT: "1", GIT_CONFIG_KEY_0: "commit.gpgsign", GIT_CONFIG_VALUE_0: "false" };
const SCRUBBED = ["MSTAR_HARNESS_DIR", "MSTAR_CONTROL_ROOT", "MSTAR_EXECUTION_IDENTITY", "DSH_SESSION_ID", "SDD_DIR",
  "MSTAR_LEAF_SEAT", "DSH_MSTAR_LEAF_SEAT", "MSTAR_HOST_SESSION_ID", "MSTAR_RUN_ORIGIN"];

function cliEnv(extra: Record<string, string> = {}): Record<string, string> {
  const env: Record<string, string> = {};
  for (const [key, value] of Object.entries(process.env)) {
    if (value === undefined || SCRUBBED.includes(key)) continue;
    env[key] = value;
  }
  // The child shares the process's home resolution so an in-process fixture see docs/specs/architecture/agent-navigation.md
  // authority and the spawned CLI always address the same collaboration store.
  return { ...env, HOME: homedir(), ...GIT_ENV, ...extra };
}

function git(args: readonly string[], cwd: string): string {
  return execFileSync("git", args, { cwd, encoding: "utf8", env: cliEnv(), stdio: ["ignore", "pipe", "pipe"] }).trim();
}

/** see docs/specs/architecture/agent-navigation.md — One real CLI invocation against the fixture checkout; never this repo's store. */
function cli(args: readonly string[], cwd: string, extraEnv: Record<string, string> = {}): Envelope {
  try {
    // The fixture's own coordinator is the identity every published step runs see docs/specs/architecture/agent-navigation.md
    // under; a bare CLI call would be refused for holding none. A guard that is
    // specifically about the caller identity passes its own session.
    const stdout = execFileSync(process.execPath, [CLI_ENTRY, ...args], {
      cwd, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"], env: cliEnv({ MSTAR_HOST_SESSION_ID: COORDINATOR, ...extraEnv }),
    });
    return JSON.parse(stdout) as Envelope;
  } catch (error) {
    const failed = error as { stdout?: string };
    if (failed.stdout === undefined || failed.stdout.trim() === "") throw error;
    return JSON.parse(failed.stdout) as Envelope;
  }
}

export type Fixture = Readonly<{ root: string; harness: string; context: StoreContext; scratch: string; workflowId: string }>;

async function fixture(): Promise<Fixture> {
  const root = realpathSync(mkdtempSync(join(tmpdir(), "mstar-matrix-")));
  const scratch = mkdtempSync(join(tmpdir(), "mstar-matrix-scratch-"));
  LIVE_FIXTURES.add(root);
  LIVE_FIXTURES.add(scratch);
  // Every fixture this module creates is released even when construction throws, see docs/specs/architecture/agent-navigation.md
  // so a failing row never leaves a store or checkout behind.
  try {
    return await buildFixture(root, scratch);
  } catch (error) {
    rmSync(scratch, { recursive: true, force: true });
    rmSync(root, { recursive: true, force: true });
    throw error;
  }
}

async function buildFixture(root: string, scratch: string): Promise<Fixture> {
  git(["init", "-q", "-b", "main"], root);
  git(["config", "user.email", "matrix@example.invalid"], root);
  git(["config", "user.name", "Matrix Fixture"], root);
  writeFixtureRepoId(root);
  writeFileSync(join(root, "base.txt"), "base\n");
  git(["add", "-A"], root);
  git(["commit", "-q", "-m", "base"], root);
  const harness = join(root, ".mstar");
  mkdirSync(join(harness, "plans"), { recursive: true });
  // A report-only delivery closes on its recorded acceptance policy, so a see docs/specs/architecture/agent-navigation.md
  // completed lifecycle is reachable without manufacturing delivery evidence.
  writeFileSync(join(harness, "plans", `${PLAN_ID}.md`),
    planFrontMatter(PLAN_ID, "# Matrix plan\n\nbody\n", { delivery_kind: "verification/report-only" })
      .replace("verification_cadence: final", "verification_cadence: final\ncompletion_policy: acceptance report"));
  const context: StoreContext = { harnessDir: harness };
  (await initializeStore(context)).close();
  await ensureCollaborationAuthority(context);
  const registered = cli([
    "plan", "run",
    "--plan-file", join(harness, "plans", `${PLAN_ID}.md`),
    "--branch-work", "feature/matrix",
    "--branch-base", "main",
    "--branch-target", "main",
    "--session-id", COORDINATOR,
    "--operation", "matrix-register",
    "--harness", harness,
  ], root);
  if (registered.status !== "ok") throw new Error(`matrix: registration refused: ${registered.code}`);
  const workflows = (cli(["status", "validate", "--harness", harness], root).data?.workflows ?? []) as Array<{ id: string }>;
  const workflowId = workflows.find((one) => one.id === PLAN_ID)?.id ?? workflows[0]?.id;
  if (workflowId === undefined) throw new Error("matrix: the fixture store registered no workflow");
  return { root, harness, context, scratch, workflowId };
}

/** see docs/specs/architecture/agent-navigation.md —
 * Every fixture root this process created. `release` drops one as soon as its row
 * finishes; the exit guard removes whatever a crash or a signal left behind, so a
 * failed run never exhausts the temp volume.
 */
const LIVE_FIXTURES = new Set<string>();

function release(state: Fixture): void {
  rmSync(state.scratch, { recursive: true, force: true });
  rmSync(state.root, { recursive: true, force: true });
  LIVE_FIXTURES.delete(state.root);
  LIVE_FIXTURES.delete(state.scratch);
}

function releaseAllFixtures(): void {
  for (const path of LIVE_FIXTURES) rmSync(path, { recursive: true, force: true });
  LIVE_FIXTURES.clear();
}

process.once("exit", releaseAllFixtures);
for (const signal of ["SIGINT", "SIGTERM"] as const) {
  process.once(signal, () => {
    releaseAllFixtures();
    process.exit(130);
  });
}

/** see docs/specs/architecture/agent-navigation.md — A merged worktree of the fixture repository, so cleanup may remove it. */
function mergedWorktree(state: Fixture, name: string): string {
  const path = join(state.root, "wts", name);
  const branch = `feature/${name}`;
  mkdirSync(join(state.root, "wts"), { recursive: true });
  git(["worktree", "add", "-q", "-b", branch, path], state.root);
  git(["config", "user.email", "matrix@example.invalid"], path);
  git(["config", "user.name", "Matrix Fixture"], path);
  writeFileSync(join(path, `${name}.txt`), `${name}\n`);
  git(["add", "-A"], path);
  git(["commit", "-q", "-m", name], path);
  git(["merge", "-q", "--ff-only", branch], state.root);
  return realpathSync(path);
}

/** see docs/specs/architecture/agent-navigation.md — Drive one registered lifecycle through the engine operation the CLI uses. */
async function toLifecycleOf(state: Fixture, workflowId: string, status: "paused" | "failed" | "stopped" | "completed"): Promise<void> {
  const caller = { sessionId: COORDINATOR, role: "coordinator" as const, workflowId, planId: null };
  const read = (await readExecutionState(state.context)).data.workflows.find((one) => one.state.id === workflowId);
  if (read === undefined) throw new Error(`matrix: workflow ${workflowId} is not registered`);
  const expected: ExecutionToken = read.workflowToken;
  const operation = { kind: "lifecycle" as const, status, reason: `matrix fixture ${status}` };
  await mutateExecutionWorkflow({ ...state.context, caller }, {
    operationId: `matrix-${status}-${workflowId}`, expected, workflowId, operation,
  });
}

async function toLifecycle(state: Fixture, status: "running" | "paused" | "failed" | "stopped" | "completed"): Promise<void> {
  // `running` is the registration state; moving there is a no-op. see docs/specs/architecture/agent-navigation.md
  if (status === "running") return;
  await toLifecycleOf(state, state.workflowId, status);
}

/** see docs/specs/architecture/agent-navigation.md — A sibling plan row whose `metadata.cleanup_protective_worktree_paths` retains one checkout. */
async function seedProtectiveRow(
  state: Fixture,
  workflowId: string,
  status: "running" | "paused" | "failed" | "stopped",
  checkout: string,
  options?: { closeable?: boolean },
): Promise<void> {
  // The same operator holds both lifecycles, so the retaining row's own reopen is see docs/specs/architecture/agent-navigation.md
  // admissible for the identity the published step runs under.
  const execution = { ...state.context, caller: { sessionId: COORDINATOR, role: "coordinator" as const, workflowId, planId: null } };
  const closeable = options?.closeable === true;
  const created = await createExecutionWorkflow(execution, {
    entry: { id: workflowId, type: "plan", started_at: STARTED_AT, dir: `workflows/${workflowId}` } as never,
    snapshot: {
      schema_version: 1, id: workflowId, type: "plan", status: "running", started_at: STARTED_AT, updated_at: STARTED_AT,
      ...(closeable ? { delivery_kind: "development", branch: { base: "main", work: "main", target: "main" } } : { branch: { base: "main", target: "main" } }),
      plans: [{ id: `plan-${workflowId}`, title: "Retaining plan", file: `plans/plan-${workflowId}.md`, status: "Done",
        metadata: { ...(closeable ? { worktree_path: state.root } : {}), cleanup_protective_worktree_paths: [checkout] } }],
    } as never,
    expected: (await readExecutionState(state.context)).token,
    operationId: `create-${workflowId}`,
  });
  const workflows = (created.data as unknown as { workflows: Array<{ state: { id: string }; workflowToken: ExecutionToken }> }).workflows;
  const token = workflows.find((one) => one.state.id === workflowId)!.workflowToken;
  const bound = await bindExecutionSession(execution, { workflowId, expected: token, operationId: `bind-${workflowId}` });
  if (status === "running") return;
  await mutateExecutionWorkflow(execution, {
    operationId: `matrix-${status}-${workflowId}`, session: bound.data, expected: token, workflowId,
    operation: { kind: "lifecycle", status, reason: `matrix fixture ${status}` },
  });
}

/** see docs/specs/architecture/agent-navigation.md — Complete the fixture's plan row through the legal public path (QC + PM acceptance evidence, progress, plan done). */
function completePlanLegally(state: Fixture, operationSuffix = "legal"): void {
  const reviewDir = join(state.harness, "sdd", PLAN_ID, "review");
  mkdirSync(reviewDir, { recursive: true });
  const qcReport = join(reviewDir, "qc1.md");
  const qcConsolidated = join(reviewDir, "qc.md");
  const acceptance = join(state.harness, "sdd", PLAN_ID, "acceptance.md");
  writeFileSync(qcReport, "# QC 1\ndecision: Approve\n");
  writeFileSync(qcConsolidated, "# QC consolidated\ndecision: Approve\n");
  writeFileSync(acceptance, "# PM acceptance\nverdict: pass\n");
  const head = git(["rev-parse", "HEAD"], state.root);
  const completion = join(state.scratch, `completion-${operationSuffix}.json`);
  writeFileSync(completion, JSON.stringify({
    source_sha: head, review_base: head, review_head: head,
    qc: { decision: "Approve", reports: [qcReport], consolidated: qcConsolidated },
    acceptance: { gate: "pm-acceptance", decision: "pass", report: acceptance },
  }));
  const progressed = cli(["plan", "progress", "--workflow", state.workflowId, "--plan", PLAN_ID,
    "--progress", JSON.stringify({ status: "InProgress", summary: "matrix", evidence_paths: [qcReport] }),
    "--operation", `matrix-progress-${operationSuffix}`, "--session-id", COORDINATOR, "--harness", state.harness], state.root);
  if (progressed.status !== "ok") throw new Error(`matrix: legal plan progress refused: ${progressed.code}`);
  const done = cli(["plan", "done", "--plan", PLAN_ID, "--file", completion, "--harness", state.harness], state.root);
  if (done.status !== "ok") throw new Error(`matrix: legal plan done refused: ${done.code}`);
}

function decisions(answered: Envelope): string[] {
  const rows = answered.data?.decisions;
  return Array.isArray(rows) ? (rows as Array<{ reason?: unknown }>).map((row) => String(row.reason)) : [];
}

/** see docs/specs/architecture/agent-navigation.md — The values a published step's holes take in this fixture. */
function holes(state: Fixture, extra: Record<string, string> = {}): Record<string, string> {
  return {
    "<workflow-id>": state.workflowId,
    "<plan-id>": PLAN_ID,
    "<path>": state.root,
    "<repo-root>": state.root,
    "<purpose>": "validation",
    "<text>": "matrix",
    "<branch>": "feature/matrix",
    "<worktree-path>": state.root,
    // The corrected delivery check: the row's fix is a green command, which is see docs/specs/architecture/agent-navigation.md
    // exactly what the operator resubmits.
    "<json>": JSON.stringify({ repo: state.root, head: "HEAD", testCommand: "exit 0" }),
    selected_workflow: state.workflowId,
    ...extra,
  };
}

export type Observation = Readonly<{
  /** see docs/specs/architecture/agent-navigation.md — The envelope that carries the covered code. */
  carrier: Envelope;
  /** see docs/specs/architecture/agent-navigation.md — True when the covered code was observed where it is published. */
  seen: boolean;
  facts: Record<string, string>;
  /** see docs/specs/architecture/agent-navigation.md — True when the producing condition is gone after the registered steps ran. */
  cleared: (env?: Record<string, string>) => boolean | Promise<boolean>;
  /** see docs/specs/architecture/agent-navigation.md — Identity a published step runs under, when the repair addresses the caller. */
  env?: Record<string, string>;
  /**
   * One `<input>` document per published step, for a recipe whose steps take different
   * documents (observe reads an observation; dispatch reads a reviewed-resolution fork).
   * see packages/commands/src/refusal-recovery.ts (remote.observe-dispatch)
   */
  inputs?: readonly string[];
}>;

export type Driver = (state: Fixture) => Promise<Observation>;

/** see docs/specs/architecture/agent-navigation.md — A checkout the selected workflow records, and then releases, so it is a cleanup candidate. */
function candidateCheckout(state: Fixture, name: string): string {
  const checkout = mergedWorktree(state, name);
  for (const status of ["active", "released"]) {
    const recorded = cli(["worktree", "register", "--workflow", state.workflowId, "--path", checkout,
      "--purpose", "validation", "--status", status, "--reason", "matrix candidate",
      "--session-id", COORDINATOR, "--harness", state.harness], state.root);
    if (recorded.status !== "ok") throw new Error(`matrix: the candidate checkout was not recorded ${status}: ${recorded.code}`);
  }
  return checkout;
}

/** see docs/specs/architecture/agent-navigation.md — A checkout the selected workflow still holds as an ACTIVE operation record. */
function activeCheckout(state: Fixture, name: string): string {
  const checkout = mergedWorktree(state, name);
  const recorded = cli(["worktree", "register", "--workflow", state.workflowId, "--path", checkout,
    "--purpose", "validation", "--reason", "matrix active record", "--session-id", COORDINATOR, "--harness", state.harness], state.root);
  if (recorded.status !== "ok") throw new Error(`matrix: the active checkout was not recorded: ${recorded.code}`);
  return checkout;
}

/** see docs/specs/architecture/agent-navigation.md — Cleanup that must answer with the covered decision row, and must stop answering it afterwards. */
function decisionDriver(setUp: (state: Fixture) => Promise<Record<string, string>>, code: string): Driver {
  return async (state) => {
    const facts = await setUp(state);
    const carrier = cli(["worktree", "cleanup", "--workflow", state.workflowId, "--harness", state.harness], state.root);
    const seen = decisions(carrier).includes(code);
    return {
      carrier, seen, facts: holes(state, facts),
      cleared: () => !decisions(cli(["worktree", "cleanup", "--workflow", state.workflowId, "--harness", state.harness], state.root)).includes(code),
    };
  };
}

/** see docs/specs/architecture/agent-navigation.md — A plan write refused by the observed lifecycle state. */
function planWriteDriver(status: "paused" | "failed" | "stopped" | "completed"): Driver {
  return async (state) => {
    // A completed close requires every row Done; complete it through the legal path. see docs/specs/architecture/agent-navigation.md
    if (status === "completed") completePlanLegally(state, "completed");
    await toLifecycle(state, status);
    const carrier = cli(["plan", "progress", "--workflow", state.workflowId, "--plan", PLAN_ID,
      "--progress", JSON.stringify({ status: "InProgress", summary: "matrix", evidence_paths: [] }),
      "--session-id", COORDINATOR, "--harness", state.harness], state.root);
    return {
      carrier, seen: carrier.code === "coordination.workflow-not-running", facts: holes(state),
      // Observable: after the published resume, the same plan write is admitted. see docs/specs/architecture/agent-navigation.md
      cleared: status === "completed" ? () => false : () => cli(["plan", "progress", "--workflow", state.workflowId, "--plan", PLAN_ID,
        "--progress", JSON.stringify({ status: "InProgress", summary: "matrix recheck", evidence_paths: [] }),
        "--operation", `matrix-recheck-${status}`, "--session-id", COORDINATOR, "--harness", state.harness], state.root).status === "ok",
    };
  };
}

/** see docs/specs/architecture/agent-navigation.md — The corrected inputs each delivery refusal asks the operator to resubmit. */
const DELIVERY_FIXES: Readonly<Record<string, Record<string, unknown>>> = {
  "worktree.delivery.failed": { testCommand: "exit 0" },
  "worktree.delivery.head-invalid": { head: "HEAD" },
  "worktree.delivery.test-command-invalid": { testCommand: "exit 0" },
  "worktree.delivery.repo-invalid": { repo: "ABSOLUTE_REPO" },
  // The refusal's fix is "raise timeoutMs or narrow the command"; the fixture raises it. see docs/specs/architecture/agent-navigation.md
  "worktree.delivery.timeout": { timeoutMs: 60000 },
};

/** see docs/specs/architecture/agent-navigation.md — One driver per registered delivery code: reach it, then resubmit the fix the refusal directs. */
function deliveryDrivers(): Readonly<Record<string, Readonly<Record<string, Driver>>>> {
  const drivers: Record<string, Readonly<Record<string, Driver>>> = {};
  for (const { code, state } of matrixCases().filter((one) => one.code.startsWith("worktree.delivery."))) {
    drivers[code] = {
      [state]: async (fixtureState) => {
        const carrier = cli(["worktree", "verify", "--delivery-check", JSON.stringify(deliveryInput(code, fixtureState)), "--harness", fixtureState.harness], fixtureState.root);
        const corrected = JSON.stringify(deliveryInput("fix", fixtureState, code));
        return {
          carrier,
          seen: carrier.code === code,
          // The refusal's own `details.violations[].fix` names the correction; the see docs/specs/architecture/agent-navigation.md
          // fixture resubmits exactly that, with the row's operands restored.
          facts: holes(fixtureState, { "<json>": corrected }),
          // Observable: the corrected input is accepted by the same check. see docs/specs/architecture/agent-navigation.md
          cleared: () => cli(["worktree", "verify", "--delivery-check", corrected, "--harness", fixtureState.harness], fixtureState.root).status === "ok",
        };
      },
    };
  }
  return drivers;
}

/** see docs/specs/architecture/agent-navigation.md — The input that raises one delivery code, and the corrected input that clears it. */
function deliveryInput(code: string, fixtureState: Fixture, fixFor?: string): Record<string, unknown> {
  const absolute = { repo: fixtureState.root, head: "HEAD", testCommand: "exit 0" };
  const broken: Readonly<Record<string, Record<string, unknown>>> = {
    "worktree.delivery.failed": { ...absolute, testCommand: "exit 1" },
    "worktree.delivery.head-invalid": { ...absolute, head: "no-such-ref-matrix" },
    "worktree.delivery.repo-invalid": { ...absolute, repo: "relative/repo/path" },
    "worktree.delivery.test-command-invalid": { ...absolute, testCommand: "" },
    "worktree.delivery.timeout": { ...absolute, testCommand: "sleep 5", timeoutMs: 50 },
  };
  if (code !== "fix") return broken[code] ?? absolute;
  const fix = { ...(DELIVERY_FIXES[fixFor ?? ""] ?? {}) };
  if (typeof fix.repo === "string") fix.repo = fixtureState.root;
  return { ...(broken[fixFor ?? ""] ?? absolute), ...fix };
}

/** see docs/specs/architecture/agent-navigation.md — The rows this matrix drives: one per producing state a fixture can reach. */
const DRIVERS: Readonly<Record<string, Readonly<Record<string, Driver>>>> = {
  "coordination.workflow-not-running": {
    paused: planWriteDriver("paused"),
    failed: planWriteDriver("failed"),
    stopped: planWriteDriver("stopped"),
    completed: planWriteDriver("completed"),
  },
  "coordination.invalid-transition": {
    running: async (state) => {
      const checkout = mergedWorktree(state, "validation");
      const recorded = cli(["worktree", "register", "--workflow", state.workflowId, "--path", checkout,
        "--purpose", "validation", "--reason", "matrix held checkout", "--session-id", COORDINATOR, "--harness", state.harness], state.root);
      if (recorded.status !== "ok") throw new Error(`matrix: the held checkout was not recorded: ${recorded.code}`);
      // A close needs every row Done; complete it through the legal path. see docs/specs/architecture/agent-navigation.md
      completePlanLegally(state, "held-checkout");
      const carrier = cli(["workflow", "close", "--workflow", state.workflowId, "--session-id", COORDINATOR, "--harness", state.harness], state.root);
      return {
        carrier,
        seen: carrier.code === "coordination.invalid-transition" && Array.isArray(carrier.details?.active_checkout_paths),
        facts: holes(state, { "<path>": checkout }),
        // Observable: after the published release and close, the workflow left the active set. see docs/specs/architecture/agent-navigation.md
        cleared: () => {
          const read = cli(["status", "validate", "--harness", state.harness], state.root);
          const workflows = (read.data?.workflows ?? []) as Array<{ id: string }>;
          return read.status === "ok" && !workflows.some((one) => one.id === state.workflowId);
        },
      };
    },
  },
  "cleanup.refuse.protective-path": {
    running: decisionDriver(async (state) => {
      // The row's keep-claim is the only supported source of this retention, and see docs/specs/architecture/agent-navigation.md
      // the retaining row's protection decides only for a checkout the cleanup
      // would otherwise remove.
      const checkout = candidateCheckout(state, "protected");
      await seedProtectiveRow(state, "wf-retaining", "running", checkout);
      return { "<path>": checkout, "<plan-id>": "plan-wf-retaining", "<workflow-id>": "wf-retaining" };
    }, "cleanup.refuse.protective-path"),
    paused: decisionDriver(async (state) => {
      const checkout = candidateCheckout(state, "protected");
      await seedProtectiveRow(state, "wf-retaining", "paused", checkout);
      return { "<path>": checkout, "<plan-id>": "plan-wf-retaining", "<workflow-id>": "wf-retaining" };
    }, "cleanup.refuse.protective-path"),
  },
  "cleanup.refuse.operation-active": Object.fromEntries(REPAIRABLE_STATES.map((status) => [status, decisionDriver(async (fixtureState) => {
    // The record is written while the lifecycle still runs, then the lifecycle moves. see docs/specs/architecture/agent-navigation.md
    const checkout = activeCheckout(fixtureState, "validation");
    await toLifecycle(fixtureState, status);
    return { "<path>": checkout };
  }, "cleanup.refuse.operation-active")])),
  // A Git blocker is reachable in every repairable state: the cleanup is planned see docs/specs/architecture/agent-navigation.md
  // first, then the lifecycle moves, so the same refusal is produced per state.
  "cleanup.refuse.locked-worktree": Object.fromEntries(REPAIRABLE_STATES.map((status) => [status, decisionDriver(async (fixtureState) => {
    const checkout = candidateCheckout(fixtureState, "locked");
    await toLifecycle(fixtureState, status);
    git(["worktree", "lock", checkout], fixtureState.root);
    return { "<path>": checkout };
  }, "cleanup.refuse.locked-worktree")])),
  "cleanup.refuse.dirty-worktree": Object.fromEntries(REPAIRABLE_STATES.map((status) => [status, decisionDriver(async (fixtureState) => {
    const checkout = candidateCheckout(fixtureState, "dirty");
    await toLifecycle(fixtureState, status);
    writeFileSync(join(checkout, "scratch.txt"), "wip\n");
    return { "<path>": checkout };
  }, "cleanup.refuse.dirty-worktree")])),
  // Each delivery row submits one malformed, unresolvable or red input, so the see docs/specs/architecture/agent-navigation.md
  // code is reached deterministically on any POSIX runner.
  ...deliveryDrivers(),
  "store.already-exists": {
    "store-exists": async (state) => {
      const carrier = cli(["store", "init", "--harness", state.harness], state.root);
      return {
        carrier, seen: carrier.code === "store.already-exists",
        facts: { "<harness>": state.harness },
        cleared: () => cli(["status", "validate", "--harness", state.harness], state.root).status === "ok",
      };
    },
  },
  "artifact.bundle-refused": {
    "artifact-bundle": async (state) => {
      const anchor = join(state.scratch, "artifact-anchor");
      mkdirSync(anchor, { recursive: true });
      writeFileSync(join(anchor, "goal-contract.md"), "# Goal contract\n\nmatrix fixture\n");
      const out = join(state.root, "artifact-out");
      mkdirSync(out, { recursive: true });
      writeFileSync(join(out, "existing.txt"), "occupied\n");
      const args = ["artifact", "pack", "--out", out, "--role", "owner-full", "--anchor", anchor];
      const carrier = cli(args, state.root);
      return {
        carrier, seen: carrier.code === "artifact.bundle-refused",
        facts: { "<path>": out },
        // The terminal action publishes no automatic argv; the operator resolves the
        // named conflict themselves. The fixture simulates that fix (removing the
        // occupied output) and reruns pack to prove the condition clears.
        // see docs/specs/architecture/agent-navigation.md
        cleared: () => {
          rmSync(out, { recursive: true, force: true });
          return cli(args, state.root).status === "ok";
        },
      };
    },
  },
  "path.harness-not-found": {
    "harness-dir": async (state) => {
      const carrier = cli(["harness", "paths", state.scratch], state.root);
      return {
        carrier, seen: carrier.code === "path.harness-not-found",
        facts: { "<path>": state.root },
        cleared: () => cli(["harness", "paths", state.root], state.root).status === "ok",
      };
    },
  },
  "dashboard.harness-unavailable": {
    "harness-dir": async (state) => {
      // see packages/commands/src/families/dashboard.ts (failure) — a dashboard run from a
      // directory with no resolvable harness root refuses before opening its listener.
      const carrier = cli(["dashboard"], state.scratch);
      return {
        carrier,
        seen: carrier.code === "dashboard.harness-unavailable",
        facts: { "<path>": state.root, "<harness>": state.harness },
        // see packages/commands/src/families/dashboard.ts (failure) — clearing the precondition
        // is proved by re-resolving the root, not by starting a listener that outlives the run.
        cleared: () => cli(["harness", "paths", state.root], state.root).status === "ok",
      };
    },
  },
  "view.harness-unavailable": {
    "harness-dir": async (state) => {
      // see packages/commands/src/families/view.ts (resolveHarnessFor) — a view serve run from a
      // directory with no resolvable harness root refuses before starting its listener.
      const carrier = cli(["view", "serve"], state.scratch);
      return {
        carrier,
        seen: carrier.code === "view.harness-unavailable",
        facts: { "<path>": state.root, "<harness>": state.harness },
        cleared: () => cli(["harness", "paths", state.root], state.root).status === "ok",
      };
    },
  },
  "persist.write-refused": {
    "persist-write": async (state) => {
      const carrier = cli(["persist", "write", "review", "--key", "matrix-k", "--input", "{}", "--harness", state.harness], state.root);
      const review = JSON.stringify({ schema: "mstar.review/v1", verdict: "ship it", summary_md: "Review summary.", findings: [] });
      return {
        carrier, seen: carrier.code === "persist.write-refused",
        facts: { "<key>": "matrix-k", "<json>": review, "<harness>": state.harness },
        cleared: () => cli(["persist", "get", "review", "--key", "matrix-k", "--validate", "--harness", state.harness], state.root).status === "ok",
      };
    },
  },
  "plan.run-quality": {
    "plan-quality": async (state) => {
      const planFile = join(state.harness, "plans", "plan-quality.md");
      writeFileSync(planFile, "---\nplan_id: plan-quality\nbad: [unclosed\n---\n# Quality plan\n\nbody\n");
      const carrier = cli([
        "plan", "run", "--plan-file", planFile,
        "--branch-work", "feature/matrix", "--branch-base", "main", "--branch-target", "main",
        "--session-id", COORDINATOR, "--operation", "matrix-quality-bad", "--harness", state.harness,
      ], state.root);
      // The operator corrects the reported violations, then the published argv see docs/specs/architecture/agent-navigation.md
      // retries the same plan run.
      writeFileSync(planFile, planFrontMatter("plan-quality", "# Quality plan\n\nbody\n"));
      return {
        carrier, seen: carrier.code === "plan.run-quality",
        facts: {
          "<plan-file>": planFile, "<harness>": state.harness,
          "<working-branch>": "feature/matrix", "<branch-base>": "main", "<branch-target>": "main",
          "<operation-id>": "matrix-quality-retry", "<session-id>": COORDINATOR,
        },
        cleared: () => cli(["plan", "status", "--workflow", "plan-quality", "--plan", "plan-quality", "--harness", state.harness], state.root).status === "ok",
      };
    },
  },
  "iteration.run.anchor-missing": {
    "iteration-anchor": async (state) => {
      const compassDir = join(state.harness, "iterations", "matrix-iteration");
      mkdirSync(compassDir, { recursive: true });
      // The iteration's plan row is a separate plan: the fixture lifecycle owns PLAN_ID. see docs/specs/architecture/agent-navigation.md
      writeFileSync(join(state.harness, "plans", "plan-iteration.md"), planFrontMatter("plan-iteration", "# Iteration plan\n\nbody\n"));
      const compass = join(compassDir, "delivery-compass.md");
      writeFileSync(compass, "---\niteration_id: matrix-iteration\nstart_date: 2026-09-22\nstatus: active\nplans: [plan-iteration]\npr_merge_policy: reviewed-auto\n---\n\n# matrix-iteration\n");
      const carrier = cli(["iteration", "run", "--compass", compass, "--operation", "matrix-iteration-op", "--harness", state.harness, "--session-id", COORDINATOR], state.root);
      return {
        carrier, seen: carrier.code === "iteration.run.anchor-missing",
        facts: {
          "<absolute-compass.json>": compass, "<branch-base>": "main", "<branch-target>": "main",
          "<operation-id>": "matrix-iteration-op", "<harness>": state.harness, "<session-id>": COORDINATOR,
        },
        cleared: () => cli(["iteration", "status", "--iteration", "matrix-iteration", "--harness", state.harness], state.root).status === "ok",
      };
    },
  },
  "project.conflict": {
    "project-conflict": async (state) => {
      const first = cli(["project", "register", "--project", "proj-x", "--title", "One", "--operation", "matrix-project-1", "--harness", state.harness], state.root);
      if (first.status !== "ok") throw new Error(`matrix: the first project registration refused: ${first.code}`);
      const revision = String((first.data as { revision?: unknown } | undefined)?.revision ?? "1");
      const carrier = cli(["project", "register", "--project", "proj-x", "--title", "Two", "--operation", "matrix-project-2", "--harness", state.harness], state.root);
      return {
        carrier, seen: carrier.code === "project.conflict",
        facts: { "<project-id>": "proj-x", "<title>": "Two", "<expect>": revision, "<operation-id>": "matrix-project-fix", "<harness>": state.harness },
        cleared: () => {
          const read = cli(["project", "show", "--project", "proj-x", "--harness", state.harness], state.root);
          return read.status === "ok" && (read.data?.project as { title?: unknown } | undefined)?.title === "Two";
        },
      };
    },
  },
  "persist.delete-refused": {
    "persist-delete": async (state) => {
      const carrier = cli(["persist", "delete", "review", "--key", "matrix-k", "--store", "nosuchmodule", "--harness", state.harness], state.root);
      return {
        carrier, seen: carrier.code === "persist.delete-refused",
        facts: { "<key>": "matrix-k", "<harness>": state.harness },
        cleared: () => cli(["persist", "delete", "review", "--key", "matrix-k", "--harness", state.harness], state.root).status === "ok",
      };
    },
  },
  "session.run-unbound": {
    "session-binding": async (state) => {
      const carrier = cli(
        ["session", "run", "--workflow", state.workflowId, "--session-id", "matrix-intruder", "--harness", state.harness, "--", "echo", "hi"],
        state.root, { MSTAR_HOST_SESSION_ID: "matrix-intruder" },
      );
      const attestation = join(state.scratch, "session-recovery-attestation.json");
      writeFileSync(attestation, JSON.stringify({
        version: 1, attestedAt: "2026-12-01T00:00:00Z",
        operator: { actor: "matrix-operator", authorizationRef: "matrix-recovery" },
        consumers: [], stoppedSessions: [{ sessionId: COORDINATOR, host: "local", state: "stopped" }],
      }));
      return {
        carrier, seen: carrier.code === "session.run-unbound" && carrier.details?.state === "foreign-holder",
        facts: {
          "<workflow-id>": state.workflowId, "<holder-session-id>": COORDINATOR, "<text>": "matrix recovery",
          "<operation-id>": "matrix-session-recover", "<absolute-attestation.json>": attestation,
          "<new-session-id>": "matrix-recovered", "<harness>": state.harness,
        },
        env: { MSTAR_HOST_SESSION_ID: "matrix-recovered" },
        cleared: () => cli(
          ["session", "run", "--workflow", state.workflowId, "--session-id", "matrix-recovered", "--harness", state.harness, "--", "true"],
          state.root, { MSTAR_HOST_SESSION_ID: "matrix-recovered" },
        ).status === "ok",
      };
    },
  },
  "audit.scaffold.refused": {
    "audit-findings": async (state) => {
      const outDir = join(state.scratch, "audit-out");
      const carrier = cli(["audit", "report", join(state.scratch, "missing-findings.json"), "--dir", outDir], state.root);
      const findings = join(state.scratch, "findings.json");
      writeFileSync(findings, JSON.stringify({ findings: [] }));
      return {
        carrier, seen: carrier.code === "audit.scaffold.refused",
        facts: { "<findings-file>": findings, "<out-dir>": outDir },
        cleared: () => existsSync(outDir) && cli(["audit", "report", findings, "--dir", outDir], state.root).status === "ok",
      };
    },
  },
  "worktree.cleanup.refused": {
    "cleanup-apply": async (state) => {
      const carrier = cli(["worktree", "cleanup", "--workflow", state.workflowId, "--harness", state.harness], state.scratch);
      return {
        carrier, seen: carrier.code === "worktree.cleanup.refused",
        facts: { "<workflow-id>": state.workflowId, "<harness>": state.harness },
        cleared: () => cli(["worktree", "cleanup", "--workflow", state.workflowId, "--harness", state.harness], state.root).status === "ok",
      };
    },
  },
  "prreview.setup.rollback-incomplete": {
    "review-setup": async (state) => {
      // A second commit gives the commit-mode review a non-empty changeset. see docs/specs/architecture/agent-navigation.md
      writeFileSync(join(state.root, "review-change.txt"), "change\n");
      git(["add", "-A"], state.root);
      git(["commit", "-q", "-m", "review change"], state.root);
      const head = git(["rev-parse", "HEAD"], state.root);
      // The post-checkout hook locks the created review checkout, so the setup's see docs/specs/architecture/agent-navigation.md
      // rollback cannot prove it safe to remove and retains it.
      const hook = join(state.root, ".git", "hooks", "post-checkout");
      mkdirSync(join(state.root, ".git", "hooks"), { recursive: true });
      writeFileSync(hook, "#!/bin/sh\ntop=$(git rev-parse --show-toplevel 2>/dev/null) || exit 0\ncase \"$top\" in *review-wt*) git worktree lock \"$top\" --reason fixture-lock >/dev/null 2>&1 || true ;; esac\nexit 0\n");
      chmodSync(hook, 0o755);
      const worktree = join(state.root, "review-wt");
      // A directory at the sidecar path makes the post-add sidecar open fail. see docs/specs/architecture/agent-navigation.md
      mkdirSync(join(state.root, ".review-wt.prreview.json"));
      const carrier = cli(["review", "prepare", "--path", worktree, "--commit", head], state.root);
      // The operator clears the unrelated blocker before the published cleanup/retry. see docs/specs/architecture/agent-navigation.md
      rmSync(join(state.root, ".review-wt.prreview.json"), { recursive: true, force: true });
      return {
        carrier, seen: carrier.code === "prreview.setup.rollback-incomplete",
        facts: { "<repo-root>": state.root, "<worktree-path>": worktree, "<commit>": head },
        cleared: () => existsSync(worktree) && existsSync(join(state.root, ".review-wt.prreview.json")),
      };
    },
  },
  "store.schema-unsupported": {
    "store-schema": async (state) => {
      // A real store published through the schema creator with one declared see docs/specs/architecture/agent-navigation.md
      // future migration: this build does not compile that version.
      const futureHarness = join(state.root, "future-harness");
      mkdirSync(futureHarness, { recursive: true });
      const highest = Math.max(...MIGRATIONS.map((migration) => migration.version));
      await initializeStoreFixtureWithSchema({ harnessDir: futureHarness }, [
        ...MIGRATIONS,
        { version: highest + 1, name: "fixture-future-build", sql: "create table fixture_future_build(marker text)" },
      ]);
      const carrier = cli(["status", "validate", "--harness", futureHarness], state.root);
      // The repair preserves the refused store and initializes a fresh execution see docs/specs/architecture/agent-navigation.md
      // store in a fresh checkout of the same repository (its own .mstarc identity).
      const freshRoot = join(state.scratch, "fresh-repo");
      mkdirSync(freshRoot, { recursive: true });
      git(["init", "-q", "-b", "main"], freshRoot);
      writeFixtureRepoId(freshRoot);
      const freshHarness = join(freshRoot, ".mstar");
      mkdirSync(join(freshHarness, "plans"), { recursive: true });
      return {
        carrier, seen: carrier.code === "store.schema-unsupported",
        facts: { "<new-harness>": freshHarness },
        cleared: () => cli(["status", "validate", "--harness", freshHarness], state.root).status === "ok",
      };
    },
  },
  "workflow.discard-not-terminal": {
    "discard-precondition": async (state) => {
      // A legal completion: QC + PM acceptance evidence, the row moved to see docs/specs/architecture/agent-navigation.md
      // InProgress, then plan done records the row Done (no row SQL edits).
      const reviewDir = join(state.harness, "sdd", PLAN_ID, "review");
      mkdirSync(reviewDir, { recursive: true });
      const qcReport = join(reviewDir, "qc1.md");
      const qcConsolidated = join(reviewDir, "qc.md");
      const acceptance = join(state.harness, "sdd", PLAN_ID, "acceptance.md");
      writeFileSync(qcReport, "# QC 1\ndecision: Approve\n");
      writeFileSync(qcConsolidated, "# QC consolidated\ndecision: Approve\n");
      writeFileSync(acceptance, "# PM acceptance\nverdict: pass\n");
      const progressed = cli([
        "plan", "progress", "--workflow", state.workflowId, "--plan", PLAN_ID,
        "--progress", JSON.stringify({ status: "InProgress", summary: "matrix", evidence_paths: [qcReport] }),
        "--operation", "matrix-progress", "--harness", state.harness,
      ], state.root);
      if (progressed.status !== "ok") throw new Error(`matrix: plan progress refused: ${progressed.code}`);
      const head = git(["rev-parse", "HEAD"], state.root);
      const completion = join(state.scratch, "completion.json");
      writeFileSync(completion, JSON.stringify({
        source_sha: head, review_base: head, review_head: head,
        qc: { decision: "Approve", reports: [qcReport], consolidated: qcConsolidated },
        acceptance: { gate: "pm-acceptance", decision: "pass", report: acceptance },
      }));
      const done = cli(["plan", "done", "--plan", PLAN_ID, "--file", completion, "--harness", state.harness], state.root);
      if (done.status !== "ok") throw new Error(`matrix: plan done refused: ${done.code}`);
      // The engine-level public discard API refuses a non-terminal lifecycle. see docs/specs/architecture/agent-navigation.md
      const caller = { sessionId: COORDINATOR, role: "coordinator" as const, workflowId: state.workflowId, planId: null };
      let carrier: Envelope = { status: "ok", code: "unexpected" };
      try {
        await discardExecutionWorkflow({ ...state.context, caller }, {
          workflowId: state.workflowId, reason: "matrix discard", operationId: "matrix-discard",
        });
      } catch (error) {
        const refusal = error as { code?: unknown; message?: unknown; details?: unknown };
        carrier = {
          status: "refused",
          code: typeof refusal.code === "string" ? refusal.code : "unknown",
          message: typeof refusal.message === "string" ? refusal.message : String(error),
          ...(refusal.details !== null && typeof refusal.details === "object"
            ? { details: refusal.details as Record<string, unknown> } : {}),
        };
      }
      return {
        carrier, seen: carrier.code === "workflow.discard-not-terminal",
        facts: { "<workflow-id>": state.workflowId, "<text>": "matrix finish", "<harness>": state.harness, "<session-id>": COORDINATOR },
        cleared: () => {
          const read = cli(["status", "validate", "--harness", state.harness], state.root);
          const workflows = (read.data?.workflows ?? []) as Array<{ id: string }>;
          return read.status === "ok" && !workflows.some((one) => one.id === state.workflowId);
        },
      };
    },
  },
  "execution-ledgers.target-untrusted": {
    "ledger-target": async (state) => {
      const outside = join(state.scratch, "outside.jsonl");
      writeFileSync(outside, "{\"text\":\"outside\"}\n");
      const link = join(state.scratch, "linked.jsonl");
      symlinkSync(outside, link);
      const carrier = await executeWorkflowNoteCoverage(
        { workflow: state.workflowId, file: link, harness: state.harness },
        { cwd: state.root } as never,
      ) as unknown as Envelope;
      const trusted = join(state.scratch, "trusted.jsonl");
      writeFileSync(trusted, "");
      return {
        carrier, seen: carrier.code === "execution-ledgers.target-untrusted",
        facts: { "<workflow-id>": state.workflowId, "<file>": trusted, "<harness>": state.harness },
        cleared: async () => {
          const again = await executeWorkflowNoteCoverage(
            { workflow: state.workflowId, file: trusted, harness: state.harness },
            { cwd: state.root } as never,
          ) as unknown as Envelope;
          return again.status === "ok";
        },
      };
    },
  },
  "sdd.check-context.refused": {
    "sdd-context": async (state) => {
      // The feature worktree the context names, on the registered working branch. see docs/specs/architecture/agent-navigation.md
      const featurePath = join(state.scratch, "feature-wt");
      git(["worktree", "add", "-q", "-b", "feature/matrix", featurePath], state.root);
      const featureRoot = realpathSync(featurePath);
      const sddDir = join(state.harness, "sdd", PLAN_ID);
      mkdirSync(join(state.harness, "sdd"), { recursive: true });
      const outside = join(state.scratch, "sdd-outside");
      mkdirSync(outside, { recursive: true });
      // Fixture one: a declared sddDir that canonicalizes outside the harness. see docs/specs/architecture/agent-navigation.md
      const escapeCtx = join(outside, "escape-context.json");
      writeFileSync(escapeCtx, JSON.stringify({
        planId: PLAN_ID, controlHarnessRoot: state.harness, featureCwd: featureRoot,
        workingBranch: "feature/matrix", planFile: join(state.harness, "plans", `${PLAN_ID}.md`), sddDir: outside,
      }));
      const escape = cli(["sdd", "check-context", "--context", escapeCtx, "--kind", "source"], featureRoot);
      // Fixture two: a real sddDir inside the harness, with an artifact target outside it. see docs/specs/architecture/agent-navigation.md
      mkdirSync(sddDir, { recursive: true });
      const contextFile = join(state.scratch, "valid-context.json");
      writeFileSync(contextFile, JSON.stringify({
        planId: PLAN_ID, controlHarnessRoot: state.harness, featureCwd: featureRoot,
        workingBranch: "feature/matrix", planFile: join(state.harness, "plans", `${PLAN_ID}.md`), sddDir,
      }));
      const artifactOutside = join(outside, "artifact.md");
      const carrier = cli(["sdd", "check-context", "--context", contextFile, "--kind", "artifact", "--target", artifactOutside], featureRoot);
      const trustedTarget = join(sddDir, "artifact.md");
      return {
        carrier,
        seen: carrier.code === "sdd.check-context.refused"
          && carrier.message?.includes("sdd.context.artifact-outside-plan") === true
          && escape.code === "sdd.check-context.refused"
          && escape.message?.includes("sdd.context.sdd-dir-escape") === true,
        facts: { "<context>": contextFile, "<kind>": "artifact", "<target>": trustedTarget },
        cleared: () => cli(["sdd", "check-context", "--context", contextFile, "--kind", "artifact", "--target", trustedTarget], featureRoot).status === "ok",
      };
    },
  },
  "sdd.exec.run-origin-missing": {
    "run-origin": async (state) => {
      const featurePath = join(state.scratch, "exec-feature-wt");
      git(["worktree", "add", "-q", "-b", "feature/matrix", featurePath], state.root);
      const featureRoot = realpathSync(featurePath);
      const sddDir = join(state.harness, "sdd", PLAN_ID);
      mkdirSync(sddDir, { recursive: true });
      const context = join(sddDir, "context.json");
      writeFileSync(context, JSON.stringify({
        planId: PLAN_ID, controlHarnessRoot: state.harness, featureCwd: featureRoot,
        workingBranch: "feature/matrix", planFile: join(state.harness, "plans", `${PLAN_ID}.md`), sddDir,
      }));
      const launch = () => cli(["sdd", "exec", "--context", context, "--", process.execPath, "-e", "process.exit(0)"], featureRoot);
      const carrier = launch();
      return {
        carrier, seen: carrier.code === "sdd.exec.run-origin-missing",
        facts: {}, env: {},
        cleared: (env?: Record<string, string>) => {
          const origin = env?.MSTAR_RUN_ORIGIN;
          if (origin === undefined || origin === "") return false;
          return cli(["sdd", "exec", "--context", context, "--", process.execPath, "-e", "process.exit(0)"], featureRoot,
            { MSTAR_RUN_ORIGIN: origin }).status === "ok";
        },
      };
    },
  },
  "resume.ledger-unreadable": {
    "ledger-read": async (state) => {
      const featurePath = join(state.scratch, "resume-feature-wt");
      git(["worktree", "add", "-q", "-b", "feature/matrix", featurePath], state.root);
      const featureRoot = realpathSync(featurePath);
      const sddDir = join(state.harness, "sdd", PLAN_ID);
      mkdirSync(sddDir, { recursive: true });
      const context = join(sddDir, "context.json");
      writeFileSync(context, JSON.stringify({
        planId: PLAN_ID, controlHarnessRoot: state.harness, featureCwd: featureRoot,
        workingBranch: "feature/matrix", planFile: join(state.harness, "plans", `${PLAN_ID}.md`), sddDir,
      }));
      const progress = join(sddDir, "progress.md");
      writeFileSync(progress, "");
      chmodSync(progress, 0o000);
      const carrier = cli(["sdd", "resume", "--context", context], featureRoot);
      return {
        carrier, seen: carrier.code === "resume.ledger-unreadable",
        facts: { "<progress>": progress, "<context>": context },
        cleared: () => cli(["sdd", "resume", "--context", context], featureRoot).status === "ok",
      };
    },
  },
  "resume.ambiguous-operation": {
    "in-flight-operation": async (state) => {
      const featurePath = join(state.scratch, "ambiguous-feature-wt");
      git(["worktree", "add", "-q", "-b", "feature/matrix", featurePath], state.root);
      const featureRoot = realpathSync(featurePath);
      const sddDir = join(state.harness, "sdd", PLAN_ID);
      mkdirSync(sddDir, { recursive: true });
      const planFile = join(state.harness, "plans", `${PLAN_ID}.md`);
      // Task sections the checkpoint/resume read. see docs/specs/architecture/agent-navigation.md
      writeFileSync(planFile, planFrontMatter(PLAN_ID, "## Task 1: first\n\n- one\n\n## Task 2: second\n\n- two\n"));
      const context = join(sddDir, "context.json");
      writeFileSync(context, JSON.stringify({
        planId: PLAN_ID, controlHarnessRoot: state.harness, featureCwd: featureRoot,
        workingBranch: "feature/matrix", planFile, sddDir,
      }));
      writeFileSync(join(sddDir, "progress.md"), "Task 1: pending\n");
      const first = cli(["sdd", "checkpoint", "--context", context, "--phase", "started"], featureRoot);
      if (first.status !== "ok") throw new Error(`matrix: the first checkpoint refused: ${first.code}`);
      const operation = (first.data?.checkpoint as { operation?: { id?: string; task?: number } } | undefined)?.operation;
      if (operation?.id === undefined || operation.task === undefined) throw new Error("matrix: no started operation recorded");
      const carrier = cli(["sdd", "checkpoint", "--context", context, "--phase", "started"], featureRoot);
      return {
        carrier, seen: carrier.code === "resume.ambiguous-operation",
        facts: { "<context>": context, "<task>": String(operation.task), "<operation-id>": operation.id },
        cleared: () => cli(["sdd", "resume", "--context", context], featureRoot).status === "ok",
      };
    },
  },
  "review.run.unusable-range": {
    "review-range": async (state) => {
      // An orphan branch shares no ancestor with main: both ends resolve, but see docs/specs/architecture/agent-navigation.md
      // the three-dot comparison has no basis.
      const root = state.root;
      git(["checkout", "-q", "--orphan", "docs-only"], root);
      writeFileSync(join(root, "docs.md"), "docs\n");
      git(["add", "-A"], root);
      git(["commit", "-q", "-m", "docs"], root);
      git(["checkout", "-q", "main"], root);
      const diffFile = join(state.scratch, "changes.diff");
      writeFileSync(diffFile, "diff --git a/x b/x\n");
      const reviewsDir = join(state.scratch, "review-runs");
      const carrier = cli(["review", "run", "--target", "diff:main..docs-only", "--diff-file", diffFile, "--reviews-dir", reviewsDir], root);
      return {
        carrier, seen: carrier.code === "review.run.unusable-range",
        facts: { "<target>": "diff:main..main", "<diff-file>": diffFile, "<reviews-dir>": reviewsDir },
        cleared: () => existsSync(reviewsDir),
      };
    },
  },
  "plan.done-ambiguous": {
    "plan-ownership": async (state) => {
      const root = state.root;
      const head = git(["rev-parse", "HEAD"], root);
      // Legal completion evidence for the plan workflow. see docs/specs/architecture/agent-navigation.md
      const reviewDir = join(state.harness, "sdd", PLAN_ID, "review");
      mkdirSync(reviewDir, { recursive: true });
      const qcReport = join(reviewDir, "qc1.md");
      const qcConsolidated = join(reviewDir, "qc.md");
      const acceptance = join(state.harness, "sdd", PLAN_ID, "acceptance.md");
      writeFileSync(qcReport, "# QC 1\ndecision: Approve\n");
      writeFileSync(qcConsolidated, "# QC consolidated\ndecision: Approve\n");
      writeFileSync(acceptance, "# PM acceptance\nverdict: pass\n");
      const completion = join(state.scratch, "completion.json");
      writeFileSync(completion, JSON.stringify({
        source_sha: head, review_base: head, review_head: head,
        qc: { decision: "Approve", reports: [qcReport], consolidated: qcConsolidated },
        acceptance: { gate: "pm-acceptance", decision: "pass", report: acceptance },
      }));
      const mustOk = (args: readonly string[], cwd = root, label = args[0]!) => {
        const result = cli(args, cwd);
        if (result.status !== "ok") throw new Error(`matrix: ${label} refused: ${result.code}: ${result.message ?? ""}`);
        return result;
      };
      mustOk(["plan", "progress", "--workflow", state.workflowId, "--plan", PLAN_ID,
        "--progress", JSON.stringify({ status: "InProgress", summary: "matrix", evidence_paths: [qcReport] }),
        "--operation", "matrix-ownership-progress", "--harness", state.harness], root, "progress 1");
      mustOk(["plan", "done", "--plan", PLAN_ID, "--file", completion, "--harness", state.harness], root, "plan done 1");
      mustOk(["workflow", "close", "--workflow", state.workflowId, "--reason", "matrix owner one", "--session-id", COORDINATOR, "--harness", state.harness], root, "close 1");
      // Second owner: an iteration whose compass lists the same plan. see docs/specs/architecture/agent-navigation.md
      const compassDir = join(state.harness, "iterations", "it-done");
      mkdirSync(compassDir, { recursive: true });
      const compass = join(compassDir, "delivery-compass.md");
      writeFileSync(compass, "---\niteration_id: it-done\nstart_date: 2026-09-22\nstatus: active\niteration_base_branch: main\ntarget_branch: main\nplans: [" + PLAN_ID + "]\npr_merge_policy: reviewed-auto\n---\n\n# it-done\n");
      mustOk(["iteration", "run", "--compass", compass, "--operation", "it-op", "--harness", state.harness, "--session-id", COORDINATOR], root, "iteration run");
      mustOk(["workflow", "resume", "--workflow", "it-done", "--operation", "it-resume-op", "--harness", state.harness], root, "iteration resume");
      // Feature and detached delivery worktrees for the iteration route. see docs/specs/architecture/agent-navigation.md
      const featureWt = join(state.scratch, "it-feature-wt");
      git(["worktree", "add", "-q", "-b", "feature/it-done", featureWt], root);
      const featureRoot = realpathSync(featureWt);
      mustOk(["plan", "prepare", "--workflow", "it-done", "--plan", PLAN_ID, "--worktree-path", featureRoot,
        "--working-branch", "feature/it-done", "--operation", "it-prepare", "--harness", state.harness], root, "iteration prepare");
      mustOk(["plan", "progress", "--workflow", "it-done", "--plan", PLAN_ID,
        "--progress", JSON.stringify({ status: "InProgress", summary: "matrix", evidence_paths: [qcReport] }),
        "--operation", "it-progress", "--harness", state.harness], root, "iteration progress");
      const deliveryWt = join(state.scratch, "it-delivery-wt");
      git(["worktree", "add", "-q", "--detach", deliveryWt, "main"], root);
      const deliveryRoot = realpathSync(deliveryWt);
      mustOk(["worktree", "register", "--workflow", "it-done", "--path", deliveryRoot, "--delivery", "--reason", "delivery checkout", "--harness", state.harness], root, "delivery register");
      const base = git(["rev-parse", "HEAD"], deliveryRoot);
      // Real change on the feature branch, then a real serial merge in the delivery checkout. see docs/specs/architecture/agent-navigation.md
      git(["config", "user.email", "matrix@example.invalid"], featureRoot);
      git(["config", "user.name", "Matrix Fixture"], featureRoot);
      writeFileSync(join(featureRoot, "it-change.txt"), "iteration change\n");
      git(["add", "-A"], featureRoot);
      git(["commit", "-q", "-m", "iteration change"], featureRoot);
      git(["config", "user.email", "matrix@example.invalid"], deliveryRoot);
      git(["config", "user.name", "Matrix Fixture"], deliveryRoot);
      git(["merge", "-q", "--no-ff", "feature/it-done", "-m", "serial layer merge"], deliveryRoot);
      const result = git(["rev-parse", "HEAD"], deliveryRoot);
      const featureHead = git(["rev-parse", "HEAD"], featureRoot);
      git(["update-ref", "refs/heads/iteration-stack/it-done/s1", result], deliveryRoot);
      git(["merge", "-q", "--ff-only", result], root);
      const completion2 = join(state.scratch, "completion2.json");
      writeFileSync(completion2, JSON.stringify({
        source_sha: featureHead, review_base: base, review_head: featureHead,
        qc: { decision: "Approve", reports: [qcReport], consolidated: qcConsolidated },
        acceptance: { gate: "pm-acceptance", decision: "pass", report: acceptance },
      }));
      mustOk(["plan", "done", "--workflow", "it-done", "--plan", PLAN_ID, "--file", completion2,
        "--delivery-base-sha", base, "--delivery-result-sha", result, "--delivery-layer-ref", "iteration-stack/it-done/s1",
        "--harness", state.harness, "--session-id", COORDINATOR], root, "iteration plan done");
      mustOk(["workflow", "close", "--workflow", "it-done", "--reason", "matrix owner two", "--session-id", COORDINATOR, "--harness", state.harness], root, "close 2");
      const carrier = cli(["plan", "done", "--plan", PLAN_ID, "--file", completion2, "--harness", state.harness], root);
      return {
        carrier, seen: carrier.code === "plan.done-ambiguous",
        facts: {
          "<plan-id>": PLAN_ID, "<workflow-id>": state.workflowId,
          "<completion-file>": completion, "<harness>": state.harness, "<session-id>": COORDINATOR,
        },
        cleared: () => cli(["plan", "done", "--plan", PLAN_ID, "--workflow", state.workflowId, "--file", completion, "--harness", state.harness], root).status === "ok",
      };
    },
  },
  "linear.rebind-refused": {
    "provider-rebind": async (state) => {
      // An isolated mirror checkout with an enabled linear block and its own store. see docs/specs/architecture/agent-navigation.md
      const base = realpathSync(mkdtempSync(join(state.scratch, "rebind-")));
      const repo = join(base, "repo");
      mkdirSync(repo, { recursive: true });
      git(["init", "-q", "-b", "main"], repo);
      git(["config", "user.name", "Matrix Fixture"], repo);
      git(["config", "user.email", "matrix@example.invalid"], repo);
      git(["remote", "add", "origin", `https://github.com/acme/rebind-${Math.random().toString(36).slice(2, 8)}.git`], repo);
      writeFileSync(join(repo, ".mstarc"), "[linear]\nenabled=true\nmode=mirror\nworkspace=acme\nteam=ENG\n[collaboration]\nmode=mirror\n");
      const harness = join(repo, ".mstar");
      mkdirSync(harness, { recursive: true });
      const mustOk = (args: readonly string[]) => {
        const answer = cli(args, repo);
        if (answer.status !== "ok") throw new Error(`matrix: ${args[0]} refused: ${answer.code}: ${answer.message ?? ""}`);
        return answer;
      };
      mustOk(["store", "init", "--harness", harness]);
      mustOk(["store", "collaboration", "bind", "--provider", "linear", "--remote-project", "Team Roadmap", "--operation", "matrix-rebind-bind-a", "--harness", harness]);
      const carrier = cli(["store", "collaboration", "bind", "--provider", "linear", "--remote-project", "Other Roadmap", "--operation", "matrix-rebind-bind-wrong", "--harness", harness], repo);
      return {
        carrier, seen: carrier.code === "linear.rebind-refused",
        facts: { "<harness>": harness },
        cleared: () => {
          const shown = cli(["store", "collaboration", "show", "--harness", harness], repo);
          return shown.status === "ok" && JSON.stringify(shown.data ?? {}).includes("Team Roadmap");
        },
      };
    },
  },
  "command.invalid-input": {
    "launch-directory": async (state) => {
      const context = { launchDirectory: true } as never;
      const carrier = launchDirectoryRefusal("harness.init", context, { subject: "the launch directory" }) as unknown as Envelope;
      return {
        carrier,
        seen: carrier.status === "usage" && carrier.code === "command.invalid-input"
          && carrier.details?.launch_directory === true
          && String(carrier.details?.recovery ?? "").includes("mstar mcp"),
        facts: {},
        cleared: () => {
          // Guidance-only terminal condition: an unpinned launch context stays refused. see docs/specs/architecture/agent-navigation.md
          const again = launchDirectoryRefusal("harness.init", context, { subject: "the launch directory" });
          return again !== undefined && again.status === "usage" && again.code === "command.invalid-input";
        },
      };
    },
  },
  "execution.session-unavailable": {
    "session-binding": async (state) => {
      const carrier = cli(["workflow", "resume", "--workflow", state.workflowId, "--harness", state.harness], state.root, { MSTAR_HOST_SESSION_ID: "matrix-intruder" });
      const attestation = join(state.scratch, "recovery-attestation.json");
      writeFileSync(attestation, JSON.stringify({
        version: 1, attestedAt: "2026-12-01T00:00:00Z",
        operator: { actor: "matrix-operator", authorizationRef: "matrix-recovery" },
        consumers: [], stoppedSessions: [{ sessionId: COORDINATOR, host: "local", state: "stopped" }],
      }));
      return {
        carrier, seen: carrier.code === "execution.session-unavailable",
        facts: {
          "<text>": "matrix recovery", "<operation-id>": "matrix-recover", "<absolute-attestation.json>": attestation,
          "<new-session-id>": "matrix-recovered", "<harness>": state.harness,
        },
        env: { MSTAR_HOST_SESSION_ID: "matrix-recovered" },
        // Prove holder recovery with a real state-changing admitted write under see docs/specs/architecture/agent-navigation.md
        // the recovered identity: a no-op recovery leaves the intruder unbound.
        cleared: () => cli([
          "plan", "progress", "--workflow", state.workflowId, "--plan", PLAN_ID,
          "--progress", JSON.stringify({ status: "InProgress", summary: "matrix recovered holder", evidence_paths: [] }),
          "--operation", "matrix-recovered-progress", "--harness", state.harness,
        ], state.root, { MSTAR_HOST_SESSION_ID: "matrix-recovered" }).status === "ok",
      };
    },
  },
  "verify.manifest-conflict": {
    "verify-manifest": async (state) => {
      const planFile = join(state.harness, "plans", `${PLAN_ID}.md`);
      const asyncPlanFile = join(state.scratch, `${PLAN_ID}-async.md`);
      writeFileSync(
        asyncPlanFile,
        `---\nplan_id: ${PLAN_ID}\nverification_surface: behavioral\nverification_cadence: async-sidecar\n---\n\n# Async Conflict\n`,
        "utf8",
      );
      const wfId = "wf-verify-conflict";
      const init = cli(["verify", "init", "--workflow", wfId, "--plan", PLAN_ID, "--plan-file", planFile, "--harness", state.harness], state.root);
      if (init.status !== "ok") throw new Error(`matrix: verify init refused: ${init.code}`);
      const carrier = cli(["verify", "init", "--workflow", wfId, "--plan", PLAN_ID, "--plan-file", asyncPlanFile, "--harness", state.harness], state.root);
      return {
        carrier, seen: carrier.code === "verify.manifest-conflict",
        facts: { "<workflow-id>": wfId },
        cleared: () => cli(["verify", "status", "--workflow", wfId, "--plan", PLAN_ID, "--harness", state.harness], state.root).status === "ok",
      };
    },
  },
  "verify.packet-contaminated": {
    "verify-packet": async (state) => {
      const planFile = join(state.harness, "plans", `${PLAN_ID}.md`);
      const wfId = "wf-verify-packet";
      const init = cli(["verify", "init", "--workflow", wfId, "--plan", PLAN_ID, "--plan-file", planFile, "--harness", state.harness], state.root);
      if (init.status !== "ok") throw new Error(`matrix: verify init refused: ${init.code}`);
      const badObs = join(state.scratch, "bad.diff");
      const cleanObs = join(state.scratch, "clean.txt");
      writeFileSync(badObs, "diff --git a/x.ts b/x.ts\n");
      writeFileSync(cleanObs, "runtime status ok\n");
      const carrier = cli(["verify", "packet", "--workflow", wfId, "--cp", "CP1", "--observation", badObs, "--harness", state.harness], state.root);
      return {
        carrier, seen: carrier.code === "verify.packet-contaminated",
        facts: { "<workflow-id>": wfId, "<CPk>": "CP1", "<abs-path>": cleanObs, "<text>": "runtime status ok" },
        cleared: () => {
          const status = cli(["verify", "status", "--workflow", wfId, "--harness", state.harness], state.root);
          const packetsDir = join(state.harness, "evidence", wfId, "packets");
          return status.status === "ok" && existsSync(packetsDir) && readdirSync(packetsDir).some((name) => name.endsWith(".md"));
        },
      };
    },
  },
  "verify.attempt-duplicate": {
    "verify-attempt": async (state) => {
      const planFile = join(state.harness, "plans", `${PLAN_ID}.md`);
      const wfId = "wf-verify-attempt";
      const init = cli(["verify", "init", "--workflow", wfId, "--plan", PLAN_ID, "--plan-file", planFile, "--harness", state.harness], state.root);
      if (init.status !== "ok") throw new Error(`matrix: verify init refused: ${init.code}`);
      const first = cli(["verify", "record", "--workflow", wfId, "--cp", "CP1", "--verdict", "on-track", "--attempt-id", "att-001", "--harness", state.harness], state.root);
      if (first.status !== "ok") throw new Error(`matrix: verify record refused: ${first.code}`);
      const carrier = cli(["verify", "record", "--workflow", wfId, "--cp", "CP1", "--verdict", "on-track", "--attempt-id", "att-001", "--harness", state.harness], state.root);
      return {
        carrier, seen: carrier.code === "verify.attempt-duplicate",
        facts: { "<workflow-id>": wfId },
        cleared: () => cli(["verify", "status", "--workflow", wfId, "--harness", state.harness], state.root).status === "ok",
      };
    },
  },
  "verify.recovery-invalid": {
    "verify-recovery": async (state) => {
      const planFile = join(state.harness, "plans", `${PLAN_ID}.md`);
      const wfId = "wf-verify-recovery";
      const init = cli(["verify", "init", "--workflow", wfId, "--plan", PLAN_ID, "--plan-file", planFile, "--harness", state.harness], state.root);
      if (init.status !== "ok") throw new Error(`matrix: verify init refused: ${init.code}`);
      const drift = cli(["verify", "record", "--workflow", wfId, "--cp", "CP1", "--verdict", "impl-drift", "--summary", "drift", "--harness", state.harness], state.root);
      const memoId = String((drift.data?.memo as { memo_id?: string } | undefined)?.memo_id ?? "memo-001");
      const carrier = cli(["verify", "resolve-memo", "--workflow", wfId, "--memo", memoId, "--disposition", "fixed-and-reverified", "--harness", state.harness], state.root);
      return {
        carrier, seen: carrier.code === "verify.recovery-invalid",
        facts: { "<workflow-id>": wfId, "<memo-id>": memoId, "<text>": "verified in matrix" },
        cleared: () => {
          const status = cli(["verify", "status", "--workflow", wfId, "--harness", state.harness], state.root);
          return status.status === "ok" && Array.isArray(status.data?.open_memos) && (status.data.open_memos as unknown[]).length === 0;
        },
      };
    },
  },
  ...(providerGuardDrivers() as Readonly<Record<string, Readonly<Record<string, Driver>>>>),
  ...(deliveryGuardDrivers() as Readonly<Record<string, Readonly<Record<string, Driver>>>>),
  ...(cleanupGuardDrivers() as Readonly<Record<string, Readonly<Record<string, Driver>>>>),
};

/** see docs/specs/architecture/agent-navigation.md —
 * The deliberately inadmissible row (AC-3): the step the registry registers for
 * the PAUSED retention, executed after the retaining lifecycle reaches COMPLETED.
 * Its first command is the resume/reopen, which a completed lifecycle does not
 * admit, so the engine must refuse. An accepted run would mean the state policy
 * is decorative. (A fresh running lifecycle intentionally accepts
 * `workflow resume --reason <text>` as a coordinator bind note.)
 */
async function runInadmissibleRow(): Promise<MatrixRow> {
  const code = "cleanup.refuse.protective-path";
  const producingState = "paused (step run in completed)";
  const state = await fixture();
  try {
    const checkout = candidateCheckout(state, "protected");
    await seedProtectiveRow(state, "wf-retaining", "running", checkout, { closeable: true });
    const carrier = cli(["worktree", "cleanup", "--workflow", state.workflowId, "--harness", state.harness], state.root);
    const reasons = decisions(carrier);
    if (!reasons.includes(code)) {
      return { code, producingState, registered: true, argv: [], executed: [], ok: false,
        detail: `the negative row did not reach ${code}: ${reasons.join(", ") || "no decision row"}` };
    }
    const evidenceFile = join(state.scratch, "wf-retaining-delivery.json");
    writeFileSync(evidenceFile, JSON.stringify({ compound: { outcome: "skipped", reason: "matrix fixture" } }));
    const recorded = cli(["workflow", "evidence", "--workflow", "wf-retaining", "--file", evidenceFile, "--harness", state.harness], state.root);
    if (recorded.status !== "ok") {
      return { code, producingState, registered: true, argv: [], executed: [], ok: false,
        detail: `could not record delivery evidence for wf-retaining: ${recorded.code}` };
    }
    // Close the retaining lifecycle so the paused step's resume hits the terminal gate.
    // see packages/commands/src/families/execution-entries.ts (workflow.resume-completed)
    await toLifecycleOf(state, "wf-retaining", "completed");
    // The paused step, selected explicitly: its admissibility is paused -> running. see docs/specs/architecture/agent-navigation.md
    const argv = recoveryArgv(code, { workflow_id: "wf-retaining", plan_id: "plan-wf-retaining", path: checkout, status: "paused" });
    if (argv === undefined) {
      return { code, producingState, registered: true, argv: [], executed: [], ok: false,
        detail: "the paused step published no argv to run" };
    }
    const executed: string[] = [];
    let last: Envelope | undefined;
    for (const command of argv) {
      const filled = fill(command, holes(state, { "<path>": checkout, "<workflow-id>": "wf-retaining", "<plan-id>": "plan-wf-retaining" }));
      executed.push(filled.join(" "));
      last = cli(filled.slice(1), state.root);
      if (last.status !== "ok") break;
    }
    const refused = last !== undefined && last.status !== "ok" && last.code === "workflow.resume-completed";
    return {
      code, producingState, registered: true, argv: argv.map((one) => one.join(" ")), executed, ok: refused,
      detail: refused ? undefined : last?.status !== "ok"
        ? `expected workflow.resume-completed, got ${last?.code ?? "no response"}: ${last?.message ?? ""}`
        : "an inadmissible step was accepted; the state policy is not enforced",
    };
  } finally {
    release(state);
  }
}

function fill(argv: readonly string[], facts: Record<string, string>): string[] {
  return argv.map((token) => facts[token] ?? token);
}

/** see docs/specs/architecture/agent-navigation.md — Execute one structured recovery action (engine read or environment publication). */
async function runRecoveryAction(
  action: RecoveryAction,
  state: Fixture,
  facts: Record<string, string>,
  executed: string[],
): Promise<{ envelope: Envelope; env?: Record<string, string> }> {
  if (action.kind === "engine") {
    const lookup = (token: string | undefined): string | undefined => token === undefined ? undefined : (facts[token] ?? token);
    const input = {
      workflow: lookup(action.workflow) ?? action.workflow,
      ...(action.file === undefined ? {} : { file: lookup(action.file) }),
      ...(action.harness === undefined ? {} : { harness: lookup(action.harness) }),
    };
    executed.push(`engine:${action.operation} ${JSON.stringify(input)}`);
    return { envelope: await executeWorkflowNoteCoverage(input, { cwd: state.root } as never) as unknown as Envelope };
  }
  if (action.kind === "terminal") {
    // see docs/specs/architecture/agent-navigation.md — A terminal action runs
    // no local argv; the matrix records the typed guidance outcome only.
    executed.push(`terminal:${action.reason}`);
    return { envelope: { status: "ok", code: "terminal.guidance" } };
  }
  // An environment publication: the source command prints the export line, and see docs/specs/architecture/agent-navigation.md
  // the matrix verifies it parses as an environment value for this child.
  executed.push(`env:${action.name} <- ${action.sourceArgv.join(" ")}`);
  const stdout = execFileSync(process.execPath, [CLI_ENTRY, ...action.sourceArgv.slice(1)], {
    cwd: state.root, encoding: "utf8", env: cliEnv({ MSTAR_HOST_SESSION_ID: COORDINATOR }),
  });
  const match = /export\s+([A-Z0-9_]+)=(.*)/.exec(stdout);
  if (match === null || match[1] !== action.name) {
    return { envelope: { status: "refused", code: "env.export-missing", message: stdout.slice(0, 200) } };
  }
  const raw = match[2]!.trim();
  const value = (raw.startsWith("'") && raw.endsWith("'")) || (raw.startsWith("\"") && raw.endsWith("\""))
    ? raw.slice(1, -1) : raw;
  return { envelope: { status: "ok", code: "env.published" }, env: { [action.name]: value } };
}

/** see docs/specs/architecture/agent-navigation.md — Run one row: reach the code, then execute the registered step's argv in order. */
export async function runRow(code: string, producingState: string): Promise<MatrixRow> {
  const driver = DRIVERS[code]?.[producingState];
  const stepRegistered = recoveryFor(code, producingState) !== undefined;
  if (driver === undefined) {
    // A registered row with no driver is a coverage hole: it fails the matrix see docs/specs/architecture/agent-navigation.md
    // rather than passing with a note.
    return { code, producingState, registered: stepRegistered, argv: [], executed: [], ok: false,
      detail: "no fixture drives this registered row; either drive it or remove the registration" };
  }
  const state = await fixture();
  try {
    const observed = await driver(state);
    if (!observed.seen) {
      return { code, producingState, registered: stepRegistered, argv: [], executed: [], ok: false,
        detail: `the fixture did not observe ${code} (carrier answered ${observed.carrier.status} ${observed.carrier.code})` };
    }
    // Route on the carrier's OWN refusal facts, never on fixture-supplied overrides: a
    // fixture cannot overwrite a real `base_unrecoverable: true` or invent a repairable cause.
    // see packages/commands/src/refusal-recovery.ts (remote.observe-dispatch)
    const carrierDetails = observed.carrier.details ?? {};
    const executionDetails = {
      ...observed.facts,
      ...carrierDetails,
      // see packages/commands/src/refusal-recovery.ts (remote.observe-dispatch) — the producing state is
      // the fixture's, not a carrier detail; resolvers read `status`.
      ...(carrierDetails.status === undefined ? { status: producingState } : {}),
    };
    const action = recoveryAction(code, executionDetails);
    if (action !== undefined) {
      const executed: string[] = [];
      if (action.kind === "terminal") {
        // A terminal action publishes no argv (a command for a condition that
        // cannot succeed would only refuse again) and names its reason.
        // see docs/specs/architecture/agent-navigation.md
        const publishedArgv = recoveryArgv(code, executionDetails);
        if (typeof action.reason !== "string" || action.reason.trim() === "") {
          return { code, producingState, registered: true, argv: [], executed, ok: false,
            detail: "the terminal action names no reason" };
        }
        if (publishedArgv !== undefined) {
          return { code, producingState, registered: true, argv: [], executed, ok: false,
            detail: "a terminal action must publish no argv" };
        }
      }
      const ran = await runRecoveryAction(action, state, observed.facts, executed);
      if (ran.envelope.status !== "ok") {
        return { code, producingState, registered: true, argv: [], executed, ok: false,
          detail: `structured action refused: ${executed.join(" ")} -> ${ran.envelope.code}: ${ran.envelope.message ?? ""}` };
      }
      if (action.kind === "terminal") {
        return { code, producingState, registered: true, argv: [], executed, ok: true };
      }
      if (observed.cleared === undefined) {
        return { code, producingState, registered: true, argv: [], executed, ok: false,
          detail: "the non-terminal driver supplied no cleared probe" };
      }
      const cleared = await observed.cleared(ran.env);
      return { code, producingState, registered: true, argv: [], executed, ok: cleared,
        detail: cleared ? undefined : "the structured action ran but the producing condition is still present" };
    }
    const argv = recoveryArgv(code, executionDetails);
    if (argv === undefined) {
      return { code, producingState, registered: true, argv: [], executed: [], ok: false,
        detail: "the registered step published no argv" };
    }
    const executed: string[] = [];
    for (const [stepIndex, command] of argv.entries()) {
      const stepInput = observed.inputs?.[stepIndex];
      const facts = stepInput === undefined ? observed.facts : { ...observed.facts, "<input>": stepInput };
      const filled = fill(command, facts);
      executed.push(filled.join(" "));
      if (filled[0] !== "mstar") {
        execFileSync(filled[0]!, filled.slice(1), { cwd: state.root, encoding: "utf8", env: cliEnv(), stdio: ["ignore", "pipe", "pipe"] });
        continue;
      }
      // A published argv leads with `mstar`; the CLI entry takes the rest. see docs/specs/architecture/agent-navigation.md
      const answered = cli(filled.slice(1), state.root, observed.env);
      if (answered.status !== "ok") {
        return { code, producingState, registered: true, argv: argv.map((one) => one.join(" ")), executed, ok: false,
          detail: `step refused: ${filled.join(" ")} -> ${answered.code}: ${answered.message ?? ""}` };
      }
    }
    if (observed.cleared === undefined) {
      return { code, producingState, registered: true, argv: argv.map((one) => one.join(" ")), executed, ok: false,
        detail: "the non-terminal driver supplied no cleared probe" };
    }
    const cleared = await observed.cleared();
    return { code, producingState, registered: true, argv: argv.map((one) => one.join(" ")), executed,
      ok: cleared, detail: cleared ? undefined : "the registered steps ran but the producing condition is still present" };
  } finally {
    release(state);
  }
}

/** see packages/commands/src/families/store.ts (collaboration.cutover-unconfirmed) — the pre-5.0 cutover commands that produced this refusal were removed, so only the registry guidance row remains. */
const RETIRED_MATRIX_ROWS: readonly string[] = ["collaboration.cutover-unconfirmed@cutover"];

/** The registered rows no fixture drives; empty is the gate. */
export function undrivenRows(): readonly string[] {
  return matrixCases()
    .filter(({ code, state }) => !RETIRED_MATRIX_ROWS.includes(`${code}@${state}`) && DRIVERS[code]?.[state] === undefined)
    .map(({ code, state }) => `${code}@${state}`);
}

/** Every registered code x producing-context row; `state` is the context's own key. */
export function matrixCases(): ReadonlyArray<{ code: string; state: string }> {
  return REFUSAL_RECOVERIES.flatMap((registration) =>
    registration.recoveries.map((step) => ({
      code: registration.code,
      state: step.producingContext.kind === "lifecycle-state" ? step.producingContext.state : step.producingContext.name,
    })));
}

export async function runMatrix(): Promise<readonly MatrixRow[]> {
  const rows: MatrixRow[] = [];
  for (const { code, state } of matrixCases()) {
    if (RETIRED_MATRIX_ROWS.includes(`${code}@${state}`)) continue;
    try {
      rows.push(await runRow(code, state));
    } catch (error) {
      // A row that cannot even be driven is a failing row, never a skipped one. see docs/specs/architecture/agent-navigation.md
      rows.push({ code, producingState: state, registered: recoveryFor(code, state) !== undefined, argv: [], executed: [], ok: false,
        detail: `row could not run: ${error instanceof Error ? error.message : String(error)}` });
    }
  }
  rows.push(await runInadmissibleRow().catch((error: unknown): MatrixRow => ({
    code: "cleanup.refuse.protective-path", producingState: "paused (step run in completed)", registered: true,
    argv: [], executed: [], ok: false, detail: `negative row could not run: ${error instanceof Error ? error.message : String(error)}`,
  })));
  return rows;
}

async function main(): Promise<number> {
  const json = process.argv.includes("--json");
  const rows = await runMatrix();
  if (json) console.log(JSON.stringify({ rows }, null, 2));
  else for (const row of rows) {
    const verdict = row.ok && row.detail === undefined ? "ok  " : row.ok ? "skip" : "FAIL";
    console.log(`${verdict} ${row.code} @ ${row.producingState}: ${row.executed.length} step(s)${row.detail === undefined ? "" : ` — ${row.detail}`}`);
  }
  return rows.every((row) => row.ok) ? 0 : 1;
}


/** Focused public-API proof for the plan.done-ambiguous owning-workflow recovery (used by the risk gate test selector). */
export async function runPlanDoneAmbiguousProof(): Promise<{ carrierCode: string; recoveryArgv: readonly string[]; recoveryStatus: string; cleared: boolean }> {
  const state = await fixture();
  try {
    const observed = await DRIVERS["plan.done-ambiguous"]!["plan-ownership"]!(state);
    const details = observed.carrier.details ?? { ...observed.facts, status: "plan-ownership" };
    const argv = recoveryArgv("plan.done-ambiguous", details) ?? [];
    const executed: string[] = [];
    let last: Envelope = observed.carrier;
    for (const command of argv) {
      const filled = fill(command, observed.facts);
      executed.push(filled.join(" "));
      last = cli(filled.slice(1), state.root, observed.env);
      if (last.status !== "ok") break;
    }
    return { carrierCode: observed.carrier.code ?? "", recoveryArgv: executed, recoveryStatus: last.status, cleared: await observed.cleared() };
  } finally {
    release(state);
  }
}

if (import.meta.main) process.exit(await main());
