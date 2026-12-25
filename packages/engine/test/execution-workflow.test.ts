/**
 * execution-workflow - the DB transport of the WORKFLOW-LEVEL transitions and
 * the explicit coordinator recovery bootstrap (primary spec §2.3/§3/§4.1/§4.2).
 *
 * Run with
 * `bun test packages/engine/src/application/execution-workflow.test.ts --test-name-pattern 'execution-workflow|execution-coordinator-recovery'`.
 *
 * Every fixture is a real Git control harness in its own temporary directory:
 * the compass a phase transition reads is a real `delivery-compass.md`, the
 * integration checkout is a real `git worktree`, and the plan rows are the
 * store's own rows. No test reads or writes this checkout's `store.db`.
 *
 * The consumer-visible contract asserted here:
 * - `mutateExecutionWorkflow` refuses an unauthorized, skipped-phase,
 *   contradicted-evidence, stale-evidence or invalid-payload transition with
 *   the accepted state untouched, and applies a valid one leaving the
 *   lifecycle's identity anchors byte-identical;
 * - one accepted transition advances the addressed workflow once and the store
 *   once; a terminal close additionally advances the ROOT once, removes
 *   registry routing and commits the terminal state in ONE transaction while
 *   the history rows stay - and a refused close changes none of them;
 * - `recoverExecutionCoordinator` refuses without a named, attested-stopped
 *   prior holder and never replaces a live owner; on success it invalidates the
 *   old reference, binds the caller, and replays idempotently.
 */
import { afterAll, describe, expect, setSystemTime, test } from "bun:test";
import { execFileSync, spawnSync } from "node:child_process";
import { randomUUID } from "node:crypto";
import { existsSync, chmodSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, renameSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import type { WorkflowExecutionOperation } from "../src/kernel/contracts.js";
import {
  bindExecutionSession,
  createExecutionWorkflow,
  executionToken,
  readExecutionPlan,
  readExecutionState,
  type ExecutionCaller,
  type ExecutionContext,
  type ExecutionPlanWitness,
  type ExecutionSessionRef,
  type ExecutionToken,
} from "../src/domains/workflow/execution-store.js";
import {
  mutateExecutionPlan,
  withExecutionPlanAuthority,
} from "../src/application/execution-coordination.js";
import {
  mutateExecutionWorkflow,
  recoverExecutionCoordinator,
  reopenExecutionWorkflow,
  setWorkflowWitnessGapForTest,
} from "../src/application/execution-workflow.js";
import { evaluatePostMergeCloseFromExecutionAuthority } from "../src/domains/workflow/iteration.js";
import { initializeStore, storeDbPath, type StoreContext, type StoreDb } from "../src/kernel/store-db.js";
import type { CompletionEvidence, PlanProgress } from "../src/kernel/coordination-primitives.js";
import { assertDetachedDeliveryCheckout, snapshotRepairAdmissibility, verifyDeliveryEvidence } from "../src/domains/workflow/coordination.js";
import { ACTIVATION_PROTOCOL_VERSION, ensureCollaborationAuthority, validateActivationAttestation, type ActivationAttestation } from "../src/application/store-activation.js";
import type { WorkflowEntry } from "../src/domains/workflow/status.js";
import type { WorkflowSnapshot } from "../src/domains/workflow/workflow.js";
import { deliveryBranchOf } from "../src/domains/workflow/workflow.js";
import { deliveryAnchors } from "../src/domains/workflow/coordination-transitions.js";
import {
  buildVerificationPacket,
  initVerification,
  recordVerification,
  resolveSteeringMemo,
} from "../src/domains/workflow/verification.js";
import { planFrontMatter } from "../src/plan-frontmatter.test-support.js";

const ROOT = mkdtempSync(join(tmpdir(), "mstar-execution-workflow-"));
afterAll(() => {
  rmSync(ROOT, { recursive: true, force: true });
});

const TS = "2026-01-02T03:04:05.000Z";
/** Declared Node floor, read from the owning manifest at runtime (package.json
 * is the sole version authority); a node consumer below it would be refused. */
function declaredNodeFloorFromManifest(file: string): string {
  const parsed: unknown = JSON.parse(readFileSync(file, "utf8"));
  if (typeof parsed !== "object" || parsed === null) return "";
  const engines = "engines" in parsed ? parsed.engines : undefined;
  if (typeof engines !== "object" || engines === null) return "";
  const node = "node" in engines ? engines.node : undefined;
  return typeof node === "string" ? node.replace(/^>=\s*/, "").trim() : "";
}
const declaredNodeFloor = declaredNodeFloorFromManifest(join(import.meta.dir, "..", "package.json"));
/** Injected current runtime for `node` consumers: at/above the declared floor. */
const atOrAboveRuntime = `${Number.parseInt(declaredNodeFloor.split(".")[0]!, 10) + 1}.0.0`;
const WORKFLOW_ID = "wf-1";
const PLAN_ID = "p-1";
const COORDINATOR_ID = "host-coord";

const RECOVERY_ID = "host-coord-next";
const ITERATION_ID = "iter-20260101-workflow";
const COMPASS_REF = `iterations/${ITERATION_ID}/delivery-compass.md`;
const DELIVERY_REF = `iteration-stack/${WORKFLOW_ID}/s1`;
const SOURCE_BRANCH = `feature/${PLAN_ID}`;

/* ------------------------------------------------------------------------ *
 * Fixtures
 * ------------------------------------------------------------------------ */

function trustedCaller(sessionId: string, role: "coordinator"): ExecutionCaller {
  return { sessionId, role, workflowId: WORKFLOW_ID };
}

function domainContext(context: StoreContext, who: ExecutionCaller): ExecutionContext {
  return { harnessDir: context.harnessDir, caller: who };
}

/** Run one raw fixture read/write directly against the store's own DB file. */
function withRaw<T>(context: StoreContext, body: (db: StoreDb) => T): T {
  const db = new DatabaseSync(storeDbPath(context));
  try {
    return body(db as unknown as StoreDb);
  } finally {
    db.close();
  }
}

function rows(context: StoreContext, sql: string): Array<Record<string, unknown>> {
  return withRaw(context, (db) => db.prepare(sql).all() as Array<Record<string, unknown>>);
}

function parsedJson(value: unknown): Record<string, unknown> {
  return JSON.parse(String(value)) as Record<string, unknown>;
}

/**
 * The lifecycle's identity anchors: the fields no workflow-level operation may
 * rekey. `registerPlanWorkflow`/`createExecutionWorkflow` fix them, and a
 * transition that changed one would be a re-registration in disguise.
 */
function identityAnchors(state: Record<string, unknown>): Record<string, unknown> {
  const anchors: Record<string, unknown> = {};
  for (const key of [
    "schema_version",
    "id",
    "type",
    "started_at",
    "project",
    "compass_ref",
    "delivery_kind",
    "completion_policy",
    "branch",
  ] as const) {
    if (state[key] !== undefined) anchors[key] = state[key];
  }
  return anchors;
}

/** The three revisions one accepted workflow transition must account for. */
function revisions(context: StoreContext): { root: number; store: number; workflow: number } {
  const [row] = rows(
    context,
    "select (select revision from execution_meta where id = 1) as root, " +
      "(select revision from store_meta where id = 1) as store, " +
      `(select revision from execution_workflows where workflow_id = '${WORKFLOW_ID}') as workflow`,
  );
  return { root: Number(row!.root), store: Number(row!.store), workflow: Number(row!.workflow) };
}

/** Everything a refused transition must leave untouched, as one comparable value. */
function workflowFootprint(context: StoreContext): Record<string, unknown> {
  const [row] = rows(
    context,
    "select (select revision from execution_meta where id = 1) as root_revision, " +
      "(select revision from store_meta where id = 1) as store_revision, " +
      `(select revision from execution_workflows where workflow_id = '${WORKFLOW_ID}') as workflow_revision, ` +
      `(select state_json from execution_workflows where workflow_id = '${WORKFLOW_ID}') as workflow_state, ` +
      `(select count(*) as n from execution_registry where workflow_id = '${WORKFLOW_ID}') as registered, ` +
      "(select count(*) as n from execution_operations) as operations, " +
      "(select count(*) as n from execution_sessions) as sessions",
  );
  const protectedRows: Record<string, Array<Record<string, unknown>>> = {};
  for (const table of [
    "store_meta", "execution_meta", "execution_workflows", "execution_registry",
    "execution_plans", "execution_inputs", "execution_sessions",
    "execution_integration_leases", "execution_operations",
  ]) {
    protectedRows[table] = rows(context, `select * from ${table} order by rowid`);
  }
  return { ...row!, protectedRows };
}
/** The plan row's stored completion record, parsed — the provenance a close must not rewrite. */
function storedCompletion(context: StoreContext): unknown {
  const [row] = rows(
    context,
    `select json_extract(coordination_json, '$.completion') as completion from execution_plans where workflow_id = '${WORKFLOW_ID}' and plan_id = '${PLAN_ID}'`,
  );
  if (row === undefined) throw new Error(`fixture: no plan row for ${PLAN_ID}`);
  const value = row.completion;
  return value === null || value === undefined ? null : parsedJson(value);
}

/** The workflow token of the stored header, built from its own revision. */
function workflowTokenOfRow(context: StoreContext): ExecutionToken {
  const [workflow] = rows(
    context,
    `select revision from execution_workflows where workflow_id = '${WORKFLOW_ID}'`,
  );
  const [store] = rows(context, "select store_id, authority_epoch from store_meta where id = 1");
  return executionToken("workflow", String(store!.store_id), Number(store!.authority_epoch), [WORKFLOW_ID], Number(workflow!.revision));
}

/** One Git command in a fixture repository (never the caller's checkout). */
function runGit(args: string[], cwd: string): void {
  execFileSync("git", args, { cwd, stdio: ["ignore", "ignore", "ignore"] });
}

function gitStatus(args: string[], cwd: string): number {
  return spawnSync("git", args, { cwd, stdio: "ignore" }).status ?? -1;
}

function writeText(path: string, text: string): void {
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, text);
}

/** The lifecycle's own compass frontmatter (the mstar-iteration §1.3 field set). */
function writeCompass(
  path: string,
  input: { status: string; plans: readonly string[]; targetBranch: string; endDate?: string },
): void {
  const lines = [
    "---",
    `iteration_id: ${ITERATION_ID}`,
    "start_date: 2026-01-01",
    `status: ${input.status}`,
    "iteration_base_branch: main",
    `target_branch: ${input.targetBranch}`,
    `plans: [${input.plans.join(", ")}]`,
    ...(input.endDate === undefined ? [] : [`end_date: ${input.endDate}`]),
    "---",
    "",
    `# ${ITERATION_ID}`,
  ];
  writeText(path, `${lines.join("\n")}\n`);
}

/**
 * One real control harness: a Git repository whose `.mstar` is the store's
 * control root, an integration worktree on the registered integration branch,
 * the lifecycle's own compass and ONE plan row (`Todo`).
 */
type Fixture = {
  context: StoreContext;
  repoRoot: string;
  integrationPath: string;
  planPath: string;
  compassPath: string;
  storeId: string;
  epoch: number;
  coordinator: ExecutionSessionRef;
  coordinatorCaller: ExecutionCaller;
};

async function workflowFixture(
  label: string,
  additionalPlanIds: readonly string[] = [],
  workflowType: "plan" | "iteration" = "plan",
  laterPlanIds: readonly string[] = [],
): Promise<Fixture> {
  const repoRoot = realpathSync(mkdtempSync(join(ROOT, `${label}-`)));
  runGit(["init", "-q", "-b", "main"], repoRoot);
  runGit(["-c", "user.email=t@t", "-c", "user.name=t", "commit", "-q", "--allow-empty", "-m", "init"], repoRoot);
  const harnessRoot = join(repoRoot, ".mstar");
  mkdirSync(harnessRoot, { recursive: true });
  writeFileSync(
    join(repoRoot, ".mstarc"),
    `[collaboration]\nmode=local\nrepo_id=fixture-${repoRoot.toLowerCase().replace(/[^a-z0-9._-]+/g, "-").slice(-110)}\n`,
  );
  const context: StoreContext = { harnessDir: harnessRoot };
  const store = await initializeStore(context);
  store.close();
  await ensureCollaborationAuthority(context);
  const initialized = await readExecutionState(context);
  const integrationPath = join(repoRoot, "wt-integration");
  runGit(["worktree", "add", "-q", "--detach", integrationPath], repoRoot);
  runGit(["branch", DELIVERY_REF, "main"], repoRoot);
  // The plan's OWN checkout, on its registered delivery branch: a worktree of
  // the same repository, so the delivery tip starts at the `main` tip and the
  // close's ancestry proof has a real fact to read. A test that needs an
  // unmerged delivery commits here without merging.
  const planPath = join(repoRoot, "wt-plan");
  runGit(["worktree", "add", "-q", "-b", SOURCE_BRANCH, planPath], repoRoot);
  const compassPath = join(harnessRoot, COMPASS_REF);
  // An iteration completes plans in registration order, so its extra rows are
  // registered BEFORE the completing one.
  // see docs/adr/implemented/process/2026-11-27-iteration-layer-publication-lint.md
  const planIds = workflowType === "iteration"
    ? [...additionalPlanIds, PLAN_ID, ...laterPlanIds]
    : [PLAN_ID, ...additionalPlanIds];
  writeCompass(compassPath, { status: "active", plans: planIds, targetBranch: "main" });

  const coordinatorCaller = trustedCaller(COORDINATOR_ID, "coordinator");
  const created = await createExecutionWorkflow(domainContext(context, coordinatorCaller), {
    entry: { id: WORKFLOW_ID, type: workflowType, started_at: TS, dir: `workflows/${WORKFLOW_ID}` } as WorkflowEntry,
    snapshot: {
      schema_version: 1,
      id: WORKFLOW_ID,
      type: workflowType,
      status: "running",
      started_at: TS,
      updated_at: TS,
      phase: "phase-1-prepare",
      project: "harness",
      compass_ref: COMPASS_REF,
      ...(workflowType === "plan" ? { delivery_kind: "development" } : {}),
      branch: {
        base: "main",
        ...(workflowType === "plan" ? { work: SOURCE_BRANCH } : {}),
        target: "main",
      },
      delivery_worktree_path: integrationPath,
      execution_policy: { plan_parallelism: "serial", worktree_mode: "required" },
      plans: planIds.map((id) => ({
        id, title: `${id} title`, file: `plans/${id}.md`, status: "Todo",
        // The plan row records its own checkout: the close's merge proof reads
        // the delivery/target refs from THAT repository, never from the caller.
        metadata: {
          working_branch: id === PLAN_ID ? SOURCE_BRANCH : `feature/${id}`,
          ...(id === PLAN_ID ? { worktree_path: planPath } : {}),
        },
      })),
    } as unknown as WorkflowSnapshot,
    expected: initialized.token,
    operationId: `create-${label}`,
  });
  const [workflow] = created.data.workflows;
  const coordinator = await bindExecutionSession(domainContext(context, coordinatorCaller), {
    workflowId: WORKFLOW_ID,
    expected: workflow.workflowToken,
    operationId: `bind-coordinator-${label}`,
  });
  return {
    context,
    repoRoot,
    integrationPath,
    planPath,
    compassPath,
    storeId: created.storeId,
    epoch: created.epoch,
    coordinator: coordinator.data,
    coordinatorCaller,
  };
}

/** The workflow token the store serves right now (the CAS a call presents back). */
async function liveWorkflowToken(fixture: Fixture): Promise<ExecutionToken> {
  const state = await readExecutionState(fixture.context);
  const workflow = state.data.workflows.find((candidate) => candidate.state.id === WORKFLOW_ID);
  if (workflow === undefined) throw new Error("fixture: the workflow is not registered");
  return workflow.workflowToken;
}

/** One `mutateExecutionWorkflow` call, at the token read right now unless given. */
function workflowMutation(
  fixture: Fixture,
  operationId: string,
  operation: WorkflowExecutionOperation,
  options: { expected?: ExecutionToken; who?: ExecutionCaller; session?: ExecutionSessionRef } = {},
) {
  const who = options.who ?? fixture.coordinatorCaller;
  const session = options.session ?? fixture.coordinator;
  return (async () => {
    const expected = options.expected ?? (await liveWorkflowToken(fixture));
    return mutateExecutionWorkflow(domainContext(fixture.context, who), {
      operationId,
      session,
      expected,
      workflowId: WORKFLOW_ID,
      operation,
    });
  })();
}

/** §Workflow one plan row's status, planted without moving the row revision. */
function setRowStatus(context: StoreContext, planId: string, status: string): void {
  withRaw(context, (db) => {
    const row = db
      .prepare("select state_json from execution_plans where workflow_id = ? and plan_id = ?")
      .get(WORKFLOW_ID, planId) as { state_json?: unknown } | undefined;
    if (row === undefined) throw new Error(`fixture: no plan row ${planId}`);
    const state = parsedJson(row.state_json);
    state.status = status;
    db.prepare("update execution_plans set state_json = ? where workflow_id = ? and plan_id = ?").run(
      JSON.stringify(state),
      WORKFLOW_ID,
      planId,
    );
  });
}

function headOf(cwd: string): string {
  return execFileSync("git", ["rev-parse", "HEAD"], { cwd, encoding: "utf8" }).trim();
}

function publishDeliveryRef(fixture: Fixture, ref = DELIVERY_REF): string {
  const tip = headOf(fixture.integrationPath);
  runGit(["update-ref", `refs/heads/${ref}`, tip], fixture.repoRoot);
  return tip;
}

/** see docs/specs/architecture/store-authority.md - publish one commit as this workflow's layer ref, so a refusal test proves the rule it names, not the ref pair. */
function publishLayerAt(fixture: Fixture, ref: string, commit: string): string {
  runGit(["update-ref", `refs/heads/${ref}`, commit], fixture.repoRoot);
  return ref;
}

function seedDeliveryHeadRef(fixture: Fixture, ref = DELIVERY_REF): void {
  const accepted = execFileSync("git", ["rev-parse", `refs/heads/${ref}`], { cwd: fixture.repoRoot, encoding: "utf8" }).trim();
  withRaw(fixture.context, (db) => {
    const row = db.prepare("select state_json from execution_workflows where workflow_id = ?").get(WORKFLOW_ID) as { state_json: string };
    const state = parsedJson(row.state_json);
    const delivery = state.delivery !== null && typeof state.delivery === "object" ? state.delivery as Record<string, unknown> : {};
    state.delivery = { ...delivery, head_ref: ref, head_sha: accepted };
    db.prepare("update execution_workflows set state_json = ? where workflow_id = ?").run(JSON.stringify(state), WORKFLOW_ID);
  });
}

/** see docs/specs/architecture/store-authority.md - plant one whole `delivery` block: the fixture needs histories the public verbs cannot produce. */
function seedDelivery(fixture: Fixture, delivery: Record<string, unknown>): void {
  withRaw(fixture.context, (db) => {
    const row = db.prepare("select state_json from execution_workflows where workflow_id = ?").get(WORKFLOW_ID) as { state_json: string };
    const state = parsedJson(row.state_json);
    state.delivery = delivery;
    db.prepare("update execution_workflows set state_json = ? where workflow_id = ?").run(JSON.stringify(state), WORKFLOW_ID);
  });
}

function seedDeliveryBase(fixture: Fixture, baseSha: string): void {
  withRaw(fixture.context, (db) => {
    const row = db.prepare("select state_json from execution_workflows where workflow_id = ?").get(WORKFLOW_ID) as { state_json: string };
    const state = parsedJson(row.state_json);
    const delivery = state.delivery !== null && typeof state.delivery === "object" ? state.delivery as Record<string, unknown> : {};
    state.delivery = { ...delivery, base_sha: baseSha };
    db.prepare("update execution_workflows set state_json = ? where workflow_id = ?").run(JSON.stringify(state), WORKFLOW_ID);
  });
}

/**
 * Plant one execution lease. No W-phase verb produces a lease held by a session
 * that is not its own, so the crash states the recovery bootstrap repairs are
 * planted here - exactly as the W4 fixtures plant a foreign merge lease.
 */




function sessionState(context: StoreContext, sessionId: string): unknown {
  const [row] = rows(
    context,
    `select state from execution_sessions where workflow_id = '${WORKFLOW_ID}' and session_id = '${sessionId}'`,
  );
  return row?.state ?? null;
}

/** A conforming installed-consumer attestation naming the given stopped sessions. */
function attestation(stopped: readonly string[]): ActivationAttestation {
  return {
    version: ACTIVATION_PROTOCOL_VERSION,
    attestedAt: "2026-01-02T04:00:00.000Z",
    operator: { actor: "ops-engineer", authorizationRef: "compass D29 / coordinator recovery decision" },
    consumers: [
      {
        entryId: "coordinator-omp",
        kind: "coordinator",
        entrypoint: "/opt/mstar/coordinator/dist/index.js",
        runtime: "node",
        // Synthetic carried plugin version; the runtime is the manifest-derived
        // at-or-above value so the activation floor check accepts this consumer.
        runtimeVersion: atOrAboveRuntime,
        version: "0.0.0-synthetic-b",
        current: true,
        disposition: "reloaded",
      },
    ],
    stoppedSessions: stopped.map((sessionId) => ({ sessionId, host: "omp", state: "stopped" as const })),
  };
}

/** Run an operation that must refuse; return its stable code, message and details. */
async function refusalOf(
  work: () => Promise<unknown>,
): Promise<{ code?: string; message: string; details: Record<string, unknown> }> {
  try {
    await work();
  } catch (error) {
    const typed = error as { code?: string; message?: string; details?: Record<string, unknown> };
    return { ...(typed.code === undefined ? {} : { code: typed.code }), message: String(typed.message), details: typed.details ?? {} };
  }
  throw new Error("expected the call to refuse, but it resolved");
}

function expectMergeUnverifiedWarning(
  receipt: { recovery?: { warnings?: ReadonlyArray<{ code: string; message: string; details?: Record<string, unknown> }> } },
  targetBranch: string,
  observedHeadSha: string,
  messageIncludes: readonly string[] = [],
): void {
  const warnings = (receipt.recovery?.warnings ?? []).filter((entry) => entry.code === "delivery.merge-unverified-locally");
  expect(warnings).toHaveLength(1);
  const warning = warnings[0]!;
  expect(warning.message).toContain(targetBranch);
  expect(warning.message).toContain(observedHeadSha);
  for (const snippet of messageIncludes) expect(warning.message).toContain(snippet);
  expect(warning.details).toEqual({
    target_branch: targetBranch,
    observed_head_sha: observedHeadSha,
    workflow_id: WORKFLOW_ID,
  });
}

function expectNoMergeUnverifiedWarning(
  receipt: { recovery?: { warnings?: ReadonlyArray<{ code: string }> } },
): void {
  const warnings = (receipt.recovery?.warnings ?? []).filter((entry) => entry.code === "delivery.merge-unverified-locally");
  expect(warnings).toEqual([]);
}

async function readWorkflowSnapshot(fixture: Fixture): Promise<WorkflowSnapshot> {
  const workflow = (await readExecutionState(fixture.context)).data.workflows[0]!.state;
  const planRows = rows(
    fixture.context,
    `select state_json from execution_plans where workflow_id = '${WORKFLOW_ID}' order by plan_id`,
  ).map((row) => parsedJson(row.state_json) as unknown as NonNullable<WorkflowSnapshot["plans"]>[number]);
  return { ...(workflow as unknown as WorkflowSnapshot), plans: planRows };
}



/**
 * The development delivery tail every close needs (contract §4c): the compound
 * disposition ONLY. `delivery.merge` is optional and absent here, because the
 * ordinary shape - the delivery branch tip contained in the registered target -
 * is proven from local Git; a squash/rebase delivery records its provider
 * commit instead.
 */
const DELIVERY_TAIL = {
  compound: { outcome: "created" },
} as const;


/* ------------------------------------------------------------------------ *
 * §3 mutateExecutionWorkflow
 * ------------------------------------------------------------------------ */

describe("execution-workflow: \u00A73 workflow-level phase, lifecycle, policy, checkout and delivery", () => {
  test("a phase transition is decided by the registered compass and preserves the lifecycle identity", async () => {
    const fixture = await workflowFixture("phase-valid");
    const before = await readExecutionState(fixture.context);
    const initialState = before.data.workflows[0]!.state as unknown as Record<string, unknown>;
    const revisionsBefore = revisions(fixture.context);

    const receipt = await workflowMutation(fixture, "op-phase-2", {
      kind: "phase",
      phase: "phase-2-execute",
      compassPath: fixture.compassPath,
    });

    expect(receipt.replayed).toBe(false);
    const after = await readExecutionState(fixture.context);
    // The receipt witnesses the advance it committed: it IS the current root token.
    expect(receipt.token).toBe(after.token);
    const state = after.data.workflows[0]!.state as unknown as Record<string, unknown>;
    expect(state.phase).toBe("phase-2-execute");
    // Identity anchors are not writable through this route.
    expect(identityAnchors(state)).toEqual(identityAnchors(initialState));
    expect(state.delivery_worktree_path).toEqual(initialState.delivery_worktree_path);
    expect(state.execution_policy).toEqual(initialState.execution_policy);
    expect(after.data.workflows[0]!.coordinator).toEqual(fixture.coordinator);
    // §3.1 one accepted operation: the workflow advances once, the store once,
    // and registry membership (the root) is untouched.
    expect(revisions(fixture.context)).toEqual({
      root: revisionsBefore.root,
      store: revisionsBefore.store + 1,
      workflow: revisionsBefore.workflow + 1,
    });
  });

  test("a skipped phase and a compass that contradicts the request are refused with no mutation", async () => {
    const fixture = await workflowFixture("phase-skipped");
    const before = await workflowFootprint(fixture.context);

    // see skills/mstar-artifacts/references/plan-workflow-lifecycle-contract.md — the row is Todo, so the gate produces phase-2-execute and the close request is refused.
    const skipped = await refusalOf(() =>
      workflowMutation(fixture, "op-phase-close", {
        kind: "phase",
        phase: "phase-3-close",
        compassPath: fixture.compassPath,
      }),
    );
    expect(skipped.code).toBe("coordination.invalid-transition");
    expect(skipped.details.gate).toBe("phase-2-execute");
    expect(await workflowFootprint(fixture.context)).toEqual(before);

    // A compass that is not the lifecycle's registered one never enters the decision.
    const foreign = join(fixture.repoRoot, "compass-elsewhere.md");
    writeCompass(foreign, { status: "completed", plans: [PLAN_ID], targetBranch: "main", endDate: "2026-01-02" });
    const outsider = await refusalOf(() =>
      workflowMutation(fixture, "op-phase-foreign", {
        kind: "phase",
        phase: "phase-3-close",
        compassPath: foreign,
      }),
    );
    expect(outsider.code).toBe("coordination.scope-mismatch");

    // Evidence that contradicts the requested phase: a closed compass over a Todo row.
    writeCompass(fixture.compassPath, {
      status: "completed",
      plans: [PLAN_ID],
      targetBranch: "main",
      endDate: "2026-01-02",
    });
    const contradicted = await refusalOf(() =>
      workflowMutation(fixture, "op-phase-close-again", {
        kind: "phase",
        phase: "phase-3-close",
        compassPath: fixture.compassPath,
      }),
    );
    expect(contradicted.code).toBe("coordination.invalid-transition");
    expect(await workflowFootprint(fixture.context)).toEqual(before);
  });

  test("phase-3-close is accepted exactly when the gate's own evidence is complete", async () => {
    const fixture = await workflowFixture("phase-close");
    setRowStatus(fixture.context, PLAN_ID, "Done");
    // see skills/mstar-artifacts/references/plan-workflow-lifecycle-contract.md
    // §4d — the recorded PR identity is the only probe the DB authority holds,
    // so that evidence is what makes the close verifiable at all.
    await workflowMutation(fixture, "op-delivery-4", { kind: "delivery", delivery: DELIVERY_TAIL });
    writeCompass(fixture.compassPath, {
      status: "completed",
      plans: [PLAN_ID],
      targetBranch: "main",
      endDate: "2026-01-02",
    });

    // see skills/mstar-artifacts/references/plan-workflow-lifecycle-contract.md —
    // every row Done with green checklists IS the close; a PR-stage request here is refused.
    const skipped = await refusalOf(() =>
      workflowMutation(fixture, "op-phase-execute-again", {
        kind: "phase",
        phase: "phase-2-execute",
        compassPath: fixture.compassPath,
      }),
    );
    expect(skipped.code).toBe("coordination.invalid-transition");
    expect(skipped.details.gate).toBe("phase-3-close");

    const receipt = await workflowMutation(fixture, "op-phase-close-ok", {
      kind: "phase",
      phase: "phase-3-close",
      compassPath: fixture.compassPath,
    });
    const state = receipt.data.workflows[0]!.state as unknown as Record<string, unknown>;
    expect(state.phase).toBe("phase-3-close");
  });

  test("a compass edited between the gate read and the commit does not refuse the phase (record, not seal)", async () => {
    const fixture = await workflowFixture("phase-edited");
    // The phase is decided by the compass the preflight read, which the gate
    // evaluation uses. An edit that lands in the read→commit window is not a
    // refusal: the transition stands on the gate verdict it computed, and the
    // compass file is a record that has moved on.
    setWorkflowWitnessGapForTest(() => {
      writeCompass(fixture.compassPath, { status: "locked", plans: [PLAN_ID], targetBranch: "main" });
    });
    let receipt;
    try {
      receipt = await workflowMutation(fixture, "op-phase-edited", {
        kind: "phase",
        phase: "phase-2-execute",
        compassPath: fixture.compassPath,
      });
    } finally {
      setWorkflowWitnessGapForTest(undefined);
    }
    expect(receipt.replayed).toBe(false);
    expect((receipt.data.workflows[0]!.state as unknown as Record<string, unknown>).phase).toBe("phase-2-execute");
  });

  test("an execution-policy change stores only the closed policy vocabulary", async () => {
    const fixture = await workflowFixture("policy");
    const before = (await readExecutionState(fixture.context)).data.workflows[0]!.state as unknown as Record<string, unknown>;
    const receipt = await workflowMutation(fixture, "op-policy", {
      kind: "execution-policy",
      policy: { plan_parallelism: "parallel", worktree_mode: "required" },
    });
    const state = receipt.data.workflows[0]!.state as unknown as Record<string, unknown>;
    expect(state.execution_policy).toEqual({ plan_parallelism: "parallel", worktree_mode: "required" });
    expect(identityAnchors(state)).toEqual(identityAnchors(before));

    const invalid = await refusalOf(() =>
      workflowMutation(fixture, "op-policy-invalid", { kind: "execution-policy", policy: { plan_parallelism: "sometimes" } }),
    );
    expect(invalid.code).toBe("coordination.invalid-input");
    const unknown = await refusalOf(() =>
      workflowMutation(fixture, "op-policy-unknown", {
        kind: "execution-policy",
        policy: { plan_parallelism: "serial", extra: true },
      } as never),
    );
    expect(unknown.code).toBe("coordination.forbidden-field");
  });

  test("the delivery worktree is recorded only when it is a distinct detached checkout of this repository", async () => {
    const fixture = await workflowFixture("worktree");

    const before = (await readExecutionState(fixture.context)).data.workflows[0]!.state as unknown as Record<string, unknown>;
    const detached = join(fixture.repoRoot, "wt-delivery");
    runGit(["worktree", "add", "-q", "--detach", detached], fixture.repoRoot);
    const receipt = await workflowMutation(fixture, "op-worktree-ok", {
      kind: "delivery-worktree",
      path: detached,
    });
    const state = receipt.data.workflows[0]!.state as unknown as Record<string, unknown>;
    expect(state.delivery_worktree_path).toBe(realpathSync(detached));
    expect(identityAnchors(state)).toEqual(identityAnchors(before));

    const fresh = join(fixture.repoRoot, "wt-delivery-2");
    runGit(["worktree", "add", "-q", "--detach", fresh], fixture.repoRoot);
    const moved = await workflowMutation(fixture, "op-worktree-moved", {
      kind: "delivery-worktree",
      path: fresh,
    });
    expect((moved.data.workflows[0]!.state as unknown as Record<string, unknown>).delivery_worktree_path).toBe(
      realpathSync(fresh),
    );

    const mainCheckout = await refusalOf(() =>
      workflowMutation(fixture, "op-worktree-main", { kind: "delivery-worktree", path: fixture.repoRoot }),
    );
    expect(mainCheckout.code).toBe("coordination.invalid-transition");

    // A plain subdirectory of the main checkout is not a distinct checkout.
    const subdirectory = join(fixture.repoRoot, "plain-directory");
    mkdirSync(subdirectory, { recursive: true });
    const notDistinct = await refusalOf(() =>
      workflowMutation(fixture, "op-worktree-plain", { kind: "delivery-worktree", path: subdirectory }),
    );
    expect(notDistinct.code).toBe("coordination.invalid-transition");

    // A directory that is not in any repository is not a checkout at all.
    const outside = mkdtempSync(join(ROOT, "not-a-repo-"));
    const notACheckout = await refusalOf(() =>
      workflowMutation(fixture, "op-worktree-outside", { kind: "delivery-worktree", path: outside }),
    );
    expect(notACheckout.code).toBe("coordination.not-in-git");

    // A checkout of ANOTHER repository never becomes this lifecycle's checkout.
    const otherRepo = realpathSync(mkdtempSync(join(ROOT, "other-repo-")));
    runGit(["init", "-q", "-b", "main"], otherRepo);
    runGit(["-c", "user.email=t@t", "-c", "user.name=t", "commit", "-q", "--allow-empty", "-m", "init"], otherRepo);
    const foreign = await refusalOf(() =>
      workflowMutation(fixture, "op-worktree-foreign", { kind: "delivery-worktree", path: otherRepo }),
    );
    expect(foreign.code).toBe("coordination.scope-mismatch");

    const attachedPath = join(fixture.repoRoot, "wt-attached");
    runGit(["worktree", "add", "-q", "-b", "feature/attached", attachedPath], fixture.repoRoot);
    const branchAttached = await refusalOf(() =>
      workflowMutation(fixture, "op-worktree-branch", { kind: "delivery-worktree", path: attachedPath }),
    );
    expect(branchAttached.code).toBe("coordination.delivery-diverged");
    expect(branchAttached.message).toContain("never branch-attached");
  });

  test("the first delivery-worktree selection pins the REGISTERED base, never the selected checkout's arbitrary HEAD", async () => {
    const fixture = await workflowFixture("worktree-base-mismatch");
    runGit(["-c", "user.email=t@t", "-c", "user.name=t", "commit", "-q", "--allow-empty", "-m", "main advanced"], fixture.repoRoot);
    const older = execFileSync("git", ["rev-parse", "HEAD^"], { cwd: fixture.repoRoot, encoding: "utf8" }).trim();
    const candidate = join(fixture.repoRoot, "wt-older");
    runGit(["worktree", "add", "-q", "--detach", candidate, older], fixture.repoRoot);
    const before = await workflowFootprint(fixture.context);
    const refused = await refusalOf(() => workflowMutation(fixture, "op-worktree-older", {
      kind: "delivery-worktree",
      path: candidate,
    }));
    expect(refused.code).toBe("coordination.delivery-diverged");
    expect(refused.message).toContain("registered base");
    expect(await workflowFootprint(fixture.context)).toEqual(before);
    const state = (await readExecutionState(fixture.context)).data.workflows[0]!.state as unknown as Record<string, unknown>;
    expect(state.delivery).toBeUndefined();
  });

  test("the registered base resolves as a commit, so a tag or a full commit id pins its detached checkout", async () => {
    const tagged = await workflowFixture("worktree-base-tag");
    const tagHead = execFileSync("git", ["rev-parse", "HEAD"], { cwd: tagged.repoRoot, encoding: "utf8" }).trim();
    runGit(["-c", "tag.gpgSign=false", "tag", "release-2026"], tagged.repoRoot);
    await workflowMutation(tagged, "op-anchor-tag", {
      kind: "delivery-anchors",
      branch: { base: "release-2026" },
      reason: "the release tag is the registered base",
    });
    const tagCheckout = join(tagged.repoRoot, "wt-tagged");
    runGit(["worktree", "add", "-q", "--detach", tagCheckout, tagHead], tagged.repoRoot);
    const tagReceipt = await workflowMutation(tagged, "op-worktree-tag", { kind: "delivery-worktree", path: tagCheckout });
    const tagState = tagReceipt.data.workflows[0]!.state as unknown as Record<string, unknown>;
    expect(tagState.delivery_worktree_path).toBe(realpathSync(tagCheckout));
    expect(tagState.delivery).toMatchObject({ base_sha: tagHead });

    const pinned = await workflowFixture("worktree-base-sha");
    const pinnedHead = execFileSync("git", ["rev-parse", "HEAD"], { cwd: pinned.repoRoot, encoding: "utf8" }).trim();
    await workflowMutation(pinned, "op-anchor-sha", {
      kind: "delivery-anchors",
      branch: { base: pinnedHead },
      reason: "the full commit id is the registered base",
    });
    const shaCheckout = join(pinned.repoRoot, "wt-pinned");
    runGit(["worktree", "add", "-q", "--detach", shaCheckout, pinnedHead], pinned.repoRoot);
    const shaReceipt = await workflowMutation(pinned, "op-worktree-sha", { kind: "delivery-worktree", path: shaCheckout });
    const shaState = shaReceipt.data.workflows[0]!.state as unknown as Record<string, unknown>;
    expect(shaState.delivery_worktree_path).toBe(realpathSync(shaCheckout));
    expect(shaState.delivery).toMatchObject({ base_sha: pinnedHead });
  });

  test("a concurrent base-anchor repair refuses the first pin instead of pinning the stale commit", async () => {
    const fixture = await workflowFixture("worktree-base-repaired");
    const candidate = join(fixture.repoRoot, "wt-base-candidate");
    runGit(["worktree", "add", "-q", "--detach", candidate], fixture.repoRoot);
    setWorkflowWitnessGapForTest(() => {
      withRaw(fixture.context, (db) => {
        db.prepare("update execution_workflows set state_json = json_set(state_json, '$.branch.base', ?) where workflow_id = ?")
          .run("release", WORKFLOW_ID);
      });
    });
    let refused;
    try {
      refused = await refusalOf(() => workflowMutation(fixture, "op-worktree-base-repaired", {
        kind: "delivery-worktree",
        path: candidate,
      }));
    } finally {
      setWorkflowWitnessGapForTest(undefined);
    }
    expect(refused.code).toBe("coordination.delivery-diverged");
    expect(refused.message).toContain("branch.base changed");
    const state = (await readExecutionState(fixture.context)).data.workflows[0]!.state as unknown as Record<string, unknown>;
    expect(state.delivery).toBeUndefined();
    expect(state.delivery_worktree_path).toBe(fixture.integrationPath);
    expect((state.branch as Record<string, unknown>).base).toBe("release");
  });

  test("a path-only reselection preserves the original delivery base pin", async () => {
    const fixture = await workflowFixture("worktree-base-preserved");
    const registeredBase = headOf(fixture.integrationPath);
    const selected = await workflowMutation(fixture, "op-worktree-first", {
      kind: "delivery-worktree",
      path: fixture.integrationPath,
    });
    const pinned = (selected.data.workflows[0]!.state as unknown as Record<string, unknown>).delivery as Record<string, unknown>;
    expect(pinned).toMatchObject({ base_sha: registeredBase });
    runGit(["-c", "user.email=t@t", "-c", "user.name=t", "commit", "-q", "--allow-empty", "-m", "base advanced"], fixture.repoRoot);
    const fresh = join(fixture.repoRoot, "wt-base-moved");
    runGit(["worktree", "add", "-q", "--detach", fresh], fixture.repoRoot);
    const moved = await workflowMutation(fixture, "op-worktree-second", { kind: "delivery-worktree", path: fresh });
    const state = moved.data.workflows[0]!.state as unknown as Record<string, unknown>;
    expect(state.delivery).toMatchObject({ base_sha: registeredBase });
    expect(state.delivery_worktree_path).toBe(realpathSync(fresh));
  });

  function advertisedCheckoutCommit(message: string): string | undefined {
    return /git worktree add --detach <fresh-path> "([^"]+)"/.exec(message)?.[1];
  }

  test("a missing delivery worktree advertises the resolved registered base for a first selection, and following it pins that base", async () => {
    const fixture = await workflowFixture("worktree-recovery-first", [], "iteration");
    const registeredBase = headOf(fixture.repoRoot);
    const fresh = join(fixture.repoRoot, "wt-recovered-first");
    const refused = await refusalOf(() =>
      workflowMutation(fixture, "op-recover-first", { kind: "delivery-worktree", path: fresh }),
    );
    expect(refused.code).toBe("coordination.invalid-transition");
    const admitted = advertisedCheckoutCommit(refused.message);
    expect(admitted).toBe(registeredBase);
    expect(refused.message).toContain("the registered base");
    runGit(["worktree", "add", "-q", "--detach", fresh, admitted!], fixture.repoRoot);
    const selected = await workflowMutation(fixture, "op-recover-first-ok", { kind: "delivery-worktree", path: fresh });
    const state = selected.data.workflows[0]!.state as unknown as Record<string, unknown>;
    expect(state.delivery_worktree_path).toBe(realpathSync(fresh));
    expect(state.delivery).toMatchObject({ base_sha: registeredBase });
  });

  test("before a layer lands, replacement recovery names the pinned base, not an advanced branch", async () => {
    const fixture = await workflowFixture("worktree-recovery-pin", [], "iteration");
    const pinned = headOf(fixture.repoRoot);
    seedDeliveryBase(fixture, pinned);
    runGit(["-c", "user.email=t@t", "-c", "user.name=t", "commit", "-q", "--allow-empty", "-m", "base advanced"], fixture.repoRoot);
    const advanced = headOf(fixture.repoRoot);
    expect(advanced).not.toBe(pinned);
    const attached = join(fixture.repoRoot, "wt-recovered-attached");
    runGit(["worktree", "add", "-q", "-b", "feature/recover-attached", attached], fixture.repoRoot);
    const attachedRefused = await refusalOf(() =>
      workflowMutation(fixture, "op-recover-attached", { kind: "delivery-worktree", path: attached }),
    );
    expect(attachedRefused.code).toBe("coordination.delivery-diverged");
    expect(attachedRefused.message).toContain(`git -C '${realpathSync(attached)}' checkout --detach "${pinned}"`);
    runGit(["-C", attached, "checkout", "-q", "--detach", pinned], fixture.repoRoot);
    const attachedSelected = await workflowMutation(fixture, "op-recover-attached-ok", { kind: "delivery-worktree", path: attached });
    expect((attachedSelected.data.workflows[0]!.state as unknown as Record<string, unknown>).delivery_worktree_path).toBe(realpathSync(attached));

    const fresh = join(fixture.repoRoot, "wt-recovered-pin");
    const refused = await refusalOf(() =>
      workflowMutation(fixture, "op-recover-pin", { kind: "delivery-worktree", path: fresh }),
    );
    expect(refused.code).toBe("coordination.invalid-transition");
    expect(advertisedCheckoutCommit(refused.message)).toBe(pinned);
    expect(refused.message).toContain("the pinned delivery base");
    runGit(["worktree", "add", "-q", "--detach", fresh, pinned], fixture.repoRoot);
    const selected = await workflowMutation(fixture, "op-recover-pin-ok", { kind: "delivery-worktree", path: fresh });
    expect((selected.data.workflows[0]!.state as unknown as Record<string, unknown>).delivery).toMatchObject({ base_sha: pinned });
  });

  test("after a layer lands, replacement recovery names the recorded layer tip", async () => {
    const fixture = await workflowFixture("worktree-recovery-layer", [], "iteration");
    const pinned = headOf(fixture.repoRoot);
    seedDeliveryBase(fixture, pinned);
    writeText(join(fixture.integrationPath, "layer.txt"), "layer\n");
    runGit(["add", "-A"], fixture.integrationPath);
    runGit(["-c", "user.email=t@t", "-c", "user.name=t", "commit", "-q", "-m", "layer one"], fixture.integrationPath);
    const layerTip = publishDeliveryRef(fixture);
    seedDeliveryHeadRef(fixture, DELIVERY_REF);
    expect(layerTip).not.toBe(pinned);
    const fresh = join(fixture.repoRoot, "wt-recovered-layer");
    const refused = await refusalOf(() =>
      workflowMutation(fixture, "op-recover-layer", { kind: "delivery-worktree", path: fresh }),
    );
    expect(refused.code).toBe("coordination.invalid-transition");
    expect(advertisedCheckoutCommit(refused.message)).toBe(layerTip);
    expect(refused.message).toContain("the recorded delivery line");
    runGit(["worktree", "add", "-q", "--detach", fresh, layerTip], fixture.repoRoot);
    const selected = await workflowMutation(fixture, "op-recover-layer-ok", { kind: "delivery-worktree", path: fresh });
    const state = selected.data.workflows[0]!.state as unknown as Record<string, unknown>;
    expect(state.delivery_worktree_path).toBe(realpathSync(fresh));
    expect(state.delivery).toMatchObject({ base_sha: pinned, head_ref: DELIVERY_REF, head_sha: layerTip });
  });

  test("a HEAD move during delivery-worktree selection refuses the base pin instead of committing a stale fact", async () => {
    const fixture = await workflowFixture("worktree-detached");
    withRaw(fixture.context, (db) => {
      db.prepare(
        "update execution_workflows set state_json = json_set(state_json, '$.delivery_worktree_path', ?) where workflow_id = ?",
      ).run(join(fixture.repoRoot, "wt-recorded-earlier"), WORKFLOW_ID);
    });
    const detached = join(fixture.repoRoot, "wt-recorded-earlier");
    runGit(["worktree", "add", "-q", "--detach", detached], fixture.repoRoot);
    const before = await workflowFootprint(fixture.context);
    setWorkflowWitnessGapForTest(() => {
      runGit(["-c", "user.email=t@t", "-c", "user.name=t", "commit", "-q", "--allow-empty", "-m", "window move"], detached);
    });
    let refused;
    try {
      refused = await refusalOf(() => workflowMutation(fixture, "op-worktree-same-branch", {
        kind: "delivery-worktree",
        path: detached,
      }));
    } finally {
      setWorkflowWitnessGapForTest(undefined);
    }
    expect(refused.code).toBe("coordination.delivery-diverged");
    expect(refused.message).toContain("HEAD changed after the selection witnessed");
    expect(await workflowFootprint(fixture.context)).toEqual(before);
  });

  test("delivery evidence follows the declared kind, records once and refuses an unused or malformed member", async () => {
    const fixture = await workflowFixture("delivery");
    // §R5/A19 the delivery tail (compound | merge) is EXTERNAL evidence: it is
    // captured when it is observed, whatever the row's own `Done` projection is,
    // because the close composes that projection itself from the same evidence -
    // the ordering is bookkeeping, never a caller ceremony.
    const captured = await workflowMutation(fixture, "op-delivery-early", {
      kind: "delivery",
      delivery: { compound: { outcome: "created" } },
    });
    expect(captured.data.workflows[0]!.state.delivery).toMatchObject({ compound: { outcome: "created" } });
    setRowStatus(fixture.context, PLAN_ID, "Done");

    const before = (await readExecutionState(fixture.context)).data.workflows[0]!.state as unknown as Record<string, unknown>;
    const receipt = await workflowMutation(fixture, "op-delivery-tail", { kind: "delivery", delivery: DELIVERY_TAIL });
    const state = receipt.data.workflows[0]!.state as unknown as Record<string, unknown>;
    expect(state.delivery).toMatchObject({ compound: { outcome: "created" } });
    expect(identityAnchors(state)).toEqual(identityAnchors(before));

    // §4d the PR identity is the registered anchors, so a recorded copy is an
    // unused member: the delivery kind has exactly compound and merge.
    const unusedPr = await refusalOf(() =>
      workflowMutation(fixture, "op-delivery-pr", {
        kind: "delivery",
        delivery: { pr: { repo: "o/r", head: SOURCE_BRANCH, target: "main" } } as never,
      }),
    );
    expect(unusedPr.code).toBe("coordination.invalid-transition");
    expect(unusedPr.message).toContain("pr");
    expect((await readExecutionState(fixture.context)).data.workflows[0]!.state.delivery).toEqual(receipt.data.workflows[0]!.state.delivery);

    const foreignMember = await refusalOf(() =>
      workflowMutation(fixture, "op-delivery-member", {
        kind: "delivery",
        delivery: { completion: { policy: "x", evidence: "y" } } as never,
      }),
    );
    expect(foreignMember.code).toBe("coordination.invalid-transition");

    // The merge member carries ONE optional fact: a full commit id.
    const malformed = await refusalOf(() =>
      workflowMutation(fixture, "op-delivery-malformed", {
        kind: "delivery",
        delivery: { merge: { commit: "not-a-commit" } } as never,
      }),
    );
    expect(malformed.code).toBe("coordination.invalid-input");
    const providerShape = await refusalOf(() =>
      workflowMutation(fixture, "op-delivery-provider", {
        kind: "delivery",
        delivery: { merge: { provider: "github", evidence: "PR #255 merged" } } as never,
      }),
    );
    expect(providerShape.code).toBe("coordination.invalid-input");
    // An EMPTY merge is not a fact: the member's whole content is its commit.
    const emptyMerge = await refusalOf(() =>
      workflowMutation(fixture, "op-delivery-empty-merge", {
        kind: "delivery",
        delivery: { merge: {} } as never,
      }),
    );
    expect(emptyMerge.code).toBe("coordination.invalid-input");
    expect(JSON.stringify(emptyMerge.details)).toContain("merge must record its commit");

    // see packages/engine/src/domains/workflow/workflow.ts (deliveryEvidenceViolations) — several landings record in order.
    const delivered = headOf(fixture.planPath);
    const many = await workflowMutation(fixture, "op-delivery-commits", {
      kind: "delivery",
      delivery: { merge: { commits: [delivered, delivered] } },
    });
    const manyDelivery = (many.data.workflows[0]!.state as unknown as Record<string, unknown>).delivery;
    expect(manyDelivery).toMatchObject({ merge: { commits: [delivered, delivered] } });
    expect(JSON.stringify(manyDelivery)).not.toContain('"commit":');

    // see packages/engine/src/domains/workflow/workflow.ts (deliveryEvidenceViolations) — one landing shape per delivery.
    const bothForms = await refusalOf(() =>
      workflowMutation(fixture, "op-delivery-both-forms", {
        kind: "delivery",
        delivery: { merge: { commit: delivered, commits: [delivered] } } as never,
      }),
    );
    expect(bothForms.code).toBe("coordination.invalid-input");
    expect(JSON.stringify(bothForms.details)).toContain("not both");

    // see packages/engine/src/domains/workflow/workflow.ts (deliveryEvidenceViolations) — an empty list records no landing.
    const emptyList = await refusalOf(() =>
      workflowMutation(fixture, "op-delivery-empty-list", {
        kind: "delivery",
        delivery: { merge: { commits: [] } } as never,
      }),
    );
    expect(emptyList.code).toBe("coordination.invalid-input");
    expect(JSON.stringify(emptyList.details)).toContain("at least one commit");

    // see packages/cli/AGENTS.md (aggregated validation) — one response names every bad entry, so a
    // caller fixing a mistyped list is never sent back for them one refusal at a time.
    const badEntries = await refusalOf(() =>
      workflowMutation(fixture, "op-delivery-bad-entries", {
        kind: "delivery",
        delivery: { merge: { commits: ["not-a-commit", delivered.slice(0, 12)] } } as never,
      }),
    );
    expect(badEntries.code).toBe("coordination.invalid-input");
    const badStated = JSON.stringify(badEntries.details);
    expect(badStated).toContain("merge.commits[0] must be a full lowercase");
    expect(badStated).toContain("merge.commits[1] must be a full lowercase");
  });

  test("a terminal close refuses an unfinished row and outstanding ownership, and soft-lands missing compound", async () => {
    const fixture = await workflowFixture("close-refusals");
    const before = await workflowFootprint(fixture.context);

    // §R5/§R10 (A18) the close COMPOSES a row that its recorded evidence can
    // complete; a row that records no reviewed evidence at all is the ONE
    // decision the close cannot supply, and it is named on its own.
    const notDone = await refusalOf(() =>
      workflowMutation(fixture, "op-close-notdone", { kind: "lifecycle", status: "completed", reason: "done" }),
    );
    expect(notDone.code).toBe("coordination.invalid-transition");
    expect(notDone.details.recoveryFacts).toMatchObject({ outcome: "unresolved", commitState: "none" });
    expect(await workflowFootprint(fixture.context)).toEqual(before);

    setRowStatus(fixture.context, PLAN_ID, "Done");
    await workflowMutation(fixture, "op-close-evidence", { kind: "delivery", delivery: DELIVERY_TAIL });
    plantMergeClaim(fixture.context, { ownerEpoch: fixture.epoch, holder: COORDINATOR_ID });
    const readyToClose = await workflowFootprint(fixture.context);
    const dangling = await refusalOf(() =>
      workflowMutation(fixture, "op-close-dangling", { kind: "lifecycle", status: "completed", reason: "done" }),
    );
    expect(dangling.code).toBe("coordination.invalid-transition");

    // A failed close leaves the routing, the header and the ledger untouched.
    const after = await workflowFootprint(fixture.context);
    expect(after).toEqual(readyToClose);
    expect(parsedJson(after.workflow_state).status).toBe("running");
    expect(parsedJson(after.workflow_state).ended_at).toBeUndefined();
    expect(after.registered).toBe(1);
  });

/* ------------------------------------------------------------------------ *
 * §4f the delivery merge proof — local Git association, never an attestation
 * ------------------------------------------------------------------------ */

/** One real commit on the plan's delivery branch, returned as its full id. */
function commitDelivery(fixture: Fixture, message: string): string {
  writeText(join(fixture.planPath, "delivery.txt"), `${message}\n`);
  runGit(["add", "-A"], fixture.planPath);
  runGit(["-c", "user.email=t@t", "-c", "user.name=t", "commit", "-q", "-m", message], fixture.planPath);
  return headOf(fixture.planPath);
}

/** One real commit on the target branch, returned as its full id. */
function commitMain(fixture: Fixture, message: string): string {
  writeText(join(fixture.repoRoot, "main.txt"), `${message}\n`);
  runGit(["add", "-A"], fixture.repoRoot);
  runGit(["-c", "user.email=t@t", "-c", "user.name=t", "commit", "-q", "-m", message], fixture.repoRoot);
  return headOf(fixture.repoRoot);
}

/** see packages/engine/src/domains/workflow/coordination.ts (deliveryMergeViolations) — one provider squash, as its full id. */
function squashIntoMain(fixture: Fixture, message: string): string {
  runGit(["merge", "--squash", "-q", SOURCE_BRANCH], fixture.repoRoot);
  runGit(["-c", "user.email=t@t", "-c", "user.name=t", "commit", "-q", "-m", message], fixture.repoRoot);
  return headOf(fixture.repoRoot);
}

/**
 * see packages/engine/src/domains/workflow/coordination.ts (deliveryMergeViolations): the two-squash
 * delivery — a reviewed slice lands as one squash, the delivery branch continues FROM that
 * landed state (a fix-forward commit), and the fix lands as a second squash on the same
 * branch, so no single commit carries the whole delivery diff and only the pair proves it.
 */
function landTwoSquashes(fixture: Fixture): { first: string; last: string } {
  commitDelivery(fixture, "the reviewed slice");
  const first = squashIntoMain(fixture, "land the reviewed slice");
  // see packages/engine/src/domains/workflow/coordination.ts (deliveryMergeViolations) — updating FROM the
  // landed state is what keeps the second squash a delta, the way a provider's "update branch" does.
  runGit(["-c", "user.email=t@t", "-c", "user.name=t", "merge", "-q", "-m", "update from the target", "main"], fixture.planPath);
  commitDelivery(fixture, "the fix-forward slice");
  const last = squashIntoMain(fixture, "land the fix-forward slice");
  return { first, last };
}

/** Record each plan row's checkout, the way `mstar plan prepare` writes it. */
function plantWorktreePaths(context: StoreContext, paths: Record<string, string>): void {
  withRaw(context, (db) => {
    for (const [planId, path] of Object.entries(paths)) {
      const row = db
        .prepare("select state_json from execution_plans where workflow_id = ? and plan_id = ?")
        .get(WORKFLOW_ID, planId) as { state_json?: unknown } | undefined;
      if (row === undefined) throw new Error(`fixture: no plan row ${planId}`);
      const state = parsedJson(row.state_json);
      state.metadata = { ...(state.metadata as Record<string, unknown> | undefined), worktree_path: path };
      db.prepare("update execution_plans set state_json = ? where workflow_id = ? and plan_id = ?").run(
        JSON.stringify(state),
        WORKFLOW_ID,
        planId,
      );
    }
  });
}

describe("execution-workflow: \u00A74f the delivery merge proof", () => {
  test("a close completes with no evidence payload when the delivery tip is contained in the target", async () => {
    const fixture = await workflowFixture("merge-ancestor");
    setRowStatus(fixture.context, PLAN_ID, "Done");
    // Only the compound disposition is recorded: no `merge` member exists, and
    // the close still passes because the proof reads the delivery tip and the
    // target ref itself.
    await workflowMutation(fixture, "op-ancestor-tail", { kind: "delivery", delivery: DELIVERY_TAIL });
    const closed = await workflowMutation(fixture, "op-ancestor-close", {
      kind: "lifecycle",
      status: "completed",
      reason: "the delivery was verified",
    });
    expect(closed.data.workflows.some((workflow) => workflow.state.id === WORKFLOW_ID)).toBe(false);
    expectNoMergeUnverifiedWarning(closed);
  });

  test("a fetched remote target proves the merge even when the local target head is stale", async () => {
    const fixture = await workflowFixture("merge-stale-local-target");
    setRowStatus(fixture.context, PLAN_ID, "Done");
    await workflowMutation(fixture, "op-stale-tail", { kind: "delivery", delivery: DELIVERY_TAIL });
    const delivered = commitDelivery(fixture, "delivered while the local target stayed behind");
    // `git fetch` advances the remote ref, never the local head: this IS the
    // recovery the refusal names, so it must be enough. The local `main` here
    // still points before the delivery.
    runGit(["update-ref", "refs/remotes/origin/main", delivered], fixture.repoRoot);
    const localMain = execFileSync("git", ["rev-parse", "refs/heads/main"], { cwd: fixture.repoRoot, encoding: "utf8" }).trim();
    expect(localMain).not.toBe(delivered);
    const closed = await workflowMutation(fixture, "op-stale-close", {
      kind: "lifecycle",
      status: "completed",
      reason: "the fetched target contains the delivery",
    });
    expect(closed.data.workflows.some((workflow) => workflow.state.id === WORKFLOW_ID)).toBe(false);
    expectNoMergeUnverifiedWarning(closed);
  });

  test("an unmerged delivery closes with delivery.merge-unverified-locally and replays the warning, while the gate skips re-proof", async () => {
    const fixture = await workflowFixture("merge-unproven");
    setRowStatus(fixture.context, PLAN_ID, "Done");
    await workflowMutation(fixture, "op-unproven-tail", { kind: "delivery", delivery: DELIVERY_TAIL });
    commitDelivery(fixture, "work the target never received");
    const targetHead = execFileSync("git", ["rev-parse", "refs/heads/main"], { cwd: fixture.repoRoot, encoding: "utf8" }).trim();
    const expected = await liveWorkflowToken(fixture);
    const closed = await workflowMutation(fixture, "op-unproven-close", {
      kind: "lifecycle",
      status: "completed",
      reason: "done",
    }, { expected });
    expect(closed.data.workflows.some((workflow) => workflow.state.id === WORKFLOW_ID)).toBe(false);
    expectMergeUnverifiedWarning(closed, "main", targetHead, ["is not contained in main"]);

    const replayed = await workflowMutation(fixture, "op-unproven-close", {
      kind: "lifecycle",
      status: "completed",
      reason: "done",
    }, { expected });
    expect(replayed.replayed).toBe(true);
    expectMergeUnverifiedWarning(replayed, "main", targetHead, ["is not contained in main"]);

    const gate = await evaluatePostMergeCloseFromExecutionAuthority(fixture.context, WORKFLOW_ID);
    const codes = gate.violations.map((entry) => entry.code);
    expect(codes.filter((code) => code.startsWith("PHASE6_DELIVERY_"))).toEqual([]);
  });

  test("a squash merge is proven by its recorded commit with no warning, and warns when the commit is not in the target", async () => {
    const fixture = await workflowFixture("merge-squash");
    setRowStatus(fixture.context, PLAN_ID, "Done");
    await workflowMutation(fixture, "op-squash-tail", { kind: "delivery", delivery: DELIVERY_TAIL });
    const delivery = commitDelivery(fixture, "squashed work");
    const targetHead = execFileSync("git", ["rev-parse", "refs/heads/main"], { cwd: fixture.repoRoot, encoding: "utf8" }).trim();

    await workflowMutation(fixture, "op-squash-tip", { kind: "delivery", delivery: { merge: { commit: delivery } } });
    const precheck = verifyDeliveryEvidence(await readWorkflowSnapshot(fixture));
    expect(precheck.violations).toEqual([]);
    expectMergeUnverifiedWarning({ recovery: { warnings: precheck.warnings } }, "main", targetHead, ["is not contained in main"]);

    runGit(["merge", "--squash", "-q", SOURCE_BRANCH], fixture.repoRoot);
    runGit(["-c", "user.email=t@t", "-c", "user.name=t", "commit", "-q", "-m", "squash the delivery"], fixture.repoRoot);
    const squash = execFileSync("git", ["rev-parse", "HEAD"], { cwd: fixture.repoRoot, encoding: "utf8" }).trim();
    await workflowMutation(fixture, "op-squash-commit", { kind: "delivery", delivery: { merge: { commit: squash } } });
    const closed = await workflowMutation(fixture, "op-squash-close", {
      kind: "lifecycle",
      status: "completed",
      reason: "the squash merge was verified",
    });
    expect(closed.data.workflows.some((workflow) => workflow.state.id === WORKFLOW_ID)).toBe(false);
    expectNoMergeUnverifiedWarning(closed);
  });

  test("the QC counterexample warns instead of claiming proof: recording the delivery's own fork point proves nothing", async () => {
    const fixture = await workflowFixture("merge-fork-point");
    setRowStatus(fixture.context, PLAN_ID, "Done");
    await workflowMutation(fixture, "op-fork-tail", { kind: "delivery", delivery: DELIVERY_TAIL });
    commitDelivery(fixture, "work the target never received");
    commitMain(fixture, "unrelated target work");
    runGit(["-c", "user.email=t@t", "-c", "user.name=t", "rebase", "main"], fixture.planPath);
    const fork = execFileSync("git", ["merge-base", "main", SOURCE_BRANCH], { cwd: fixture.repoRoot, encoding: "utf8" }).trim();
    const targetHead = headOf(fixture.repoRoot);
    expect(() =>
      execFileSync("git", ["merge-base", "--is-ancestor", fork, "main"], { cwd: fixture.repoRoot, stdio: "ignore" }),
    ).not.toThrow();
    await workflowMutation(fixture, "op-fork-commit", { kind: "delivery", delivery: { merge: { commit: fork } } });
    const closed = await workflowMutation(fixture, "op-fork-close", {
      kind: "lifecycle",
      status: "completed",
      reason: "done",
    });
    expect(closed.data.workflows.some((workflow) => workflow.state.id === WORKFLOW_ID)).toBe(false);
    expectMergeUnverifiedWarning(closed, "main", targetHead, ["is an ancestor of main", "carries different content"]);
  });

  test("a rebase is proven with no recorded commit (every delivery commit patch-equivalent upstream)", async () => {
    const fixture = await workflowFixture("merge-rebase");
    setRowStatus(fixture.context, PLAN_ID, "Done");
    await workflowMutation(fixture, "op-rebase-tail", { kind: "delivery", delivery: DELIVERY_TAIL });
    const delivered = commitDelivery(fixture, "rebased work");
    // The provider rebased the delivery onto `main`: the target carries a
    // patch-equivalent commit while the delivery branch itself is unmerged.
    runGit(["-c", "user.email=t@t", "-c", "user.name=t", "cherry-pick", delivered], fixture.repoRoot);
    const closed = await workflowMutation(fixture, "op-rebase-close", {
      kind: "lifecycle",
      status: "completed",
      reason: "the rebase was verified",
    });
    expect(closed.data.workflows.some((workflow) => workflow.state.id === WORKFLOW_ID)).toBe(false);
    expectNoMergeUnverifiedWarning(closed);
  });

  test("the cherry shortcut warns on the A/C/M delivery: a merge commit carries content `git cherry` hides", async () => {
    const fixture = await workflowFixture("merge-cherry-merge-commit");
    setRowStatus(fixture.context, PLAN_ID, "Done");
    await workflowMutation(fixture, "op-acm-tail", { kind: "delivery", delivery: DELIVERY_TAIL });
    const a = commitDelivery(fixture, "delivery commit A");
    runGit(["checkout", "-q", "-b", "side", "main"], fixture.repoRoot);
    writeText(join(fixture.repoRoot, "c.txt"), "delivery commit C\n");
    runGit(["add", "-A"], fixture.repoRoot);
    runGit(["-c", "user.email=t@t", "-c", "user.name=t", "commit", "-q", "-m", "delivery commit C"], fixture.repoRoot);
    const c = headOf(fixture.repoRoot);
    runGit(["-c", "user.email=t@t", "-c", "user.name=t", "merge", "-q", "--no-ff", "-m", "merge C into A", "side"], fixture.planPath);
    writeText(join(fixture.planPath, "z.txt"), "merge-only content\n");
    runGit(["add", "-A"], fixture.planPath);
    runGit(["-c", "user.email=t@t", "-c", "user.name=t", "commit", "-q", "--amend", "--no-edit"], fixture.planPath);
    const mergeTip = headOf(fixture.planPath);
    runGit(["checkout", "-q", "main"], fixture.repoRoot);
    runGit(["-c", "user.email=t@t", "-c", "user.name=t", "cherry-pick", a], fixture.repoRoot);
    runGit(["-c", "user.email=t@t", "-c", "user.name=t", "cherry-pick", c], fixture.repoRoot);
    const targetHead = headOf(fixture.repoRoot);
    const cherry = execFileSync("git", ["cherry", "main", SOURCE_BRANCH], { cwd: fixture.repoRoot, encoding: "utf8" }).trim();
    expect(cherry.split("\n").every((line) => line.startsWith("-"))).toBe(true);
    expect(execFileSync("git", ["rev-list", "--merges", `main..${SOURCE_BRANCH}`], { cwd: fixture.repoRoot, encoding: "utf8" }).trim()).not.toBe("");
    expect(() => execFileSync("git", ["cat-file", "-e", "main:z.txt"], { cwd: fixture.repoRoot, stdio: "ignore" })).toThrow();
    expect(() => execFileSync("git", ["merge-base", "--is-ancestor", mergeTip, "main"], { cwd: fixture.repoRoot, stdio: "ignore" })).toThrow();

    const closed = await workflowMutation(fixture, "op-acm-close", {
      kind: "lifecycle",
      status: "completed",
      reason: "done",
    });
    expect(closed.data.workflows.some((workflow) => workflow.state.id === WORKFLOW_ID)).toBe(false);
    expectMergeUnverifiedWarning(closed, "main", targetHead, ["carries merge commits"]);
  });

  test("a multi-commit squash warns without its recorded commit, and patch equality proves it with no warning", async () => {
    const fixture = await workflowFixture("merge-multi-squash");
    setRowStatus(fixture.context, PLAN_ID, "Done");
    await workflowMutation(fixture, "op-multi-tail", { kind: "delivery", delivery: DELIVERY_TAIL });
    commitDelivery(fixture, "first delivery commit");
    commitDelivery(fixture, "second delivery commit");
    runGit(["merge", "--squash", "-q", SOURCE_BRANCH], fixture.repoRoot);
    runGit(["-c", "user.email=t@t", "-c", "user.name=t", "commit", "-q", "-m", "squash the delivery"], fixture.repoRoot);
    const squash = headOf(fixture.repoRoot);
    const precheck = verifyDeliveryEvidence(await readWorkflowSnapshot(fixture));
    expect(precheck.violations).toEqual([]);
    expectMergeUnverifiedWarning({ recovery: { warnings: precheck.warnings } }, "main", squash, ["no delivery.merge.commit is recorded"]);

    await workflowMutation(fixture, "op-multi-commit", { kind: "delivery", delivery: { merge: { commit: squash } } });
    const closed = await workflowMutation(fixture, "op-multi-close", {
      kind: "lifecycle",
      status: "completed",
      reason: "the squash was verified",
    });
    expect(closed.data.workflows.some((workflow) => workflow.state.id === WORKFLOW_ID)).toBe(false);
    expectNoMergeUnverifiedWarning(closed);
  });

  test("a recorded aggregate proves the two-squash delivery through its last landing", async () => {
    const fixture = await workflowFixture("merge-recorded-aggregate");
    setRowStatus(fixture.context, PLAN_ID, "Done");
    await workflowMutation(fixture, "op-aggregate-tail", { kind: "delivery", delivery: DELIVERY_TAIL });
    const { first, last } = landTwoSquashes(fixture);
    expect(last).not.toBe(first);
    expect(gitStatus(["merge-base", "--is-ancestor", headOf(fixture.planPath), "main"], fixture.repoRoot)).not.toBe(0);
    expect(gitStatus(["merge-base", "--is-ancestor", last, "main"], fixture.repoRoot)).toBe(0);

    await workflowMutation(fixture, "op-aggregate-single", { kind: "delivery", delivery: { merge: { commit: first } } });
    const precheck = verifyDeliveryEvidence(await readWorkflowSnapshot(fixture));
    expect(precheck.violations).toEqual([]);
    expectMergeUnverifiedWarning({ recovery: { warnings: precheck.warnings } }, "main", last, ["carries different content"]);

    await workflowMutation(fixture, "op-aggregate-commits", { kind: "delivery", delivery: { merge: { commits: [first, last] } } });
    const closed = await workflowMutation(fixture, "op-aggregate-close", {
      kind: "lifecycle",
      status: "completed",
      reason: "both landings were verified",
    });
    expect(closed.data.workflows.some((workflow) => workflow.state.id === WORKFLOW_ID)).toBe(false);
    expectNoMergeUnverifiedWarning(closed);
  });

  test("a recorded aggregate that stops before the last landing warns with the missing paths", async () => {
    const fixture = await workflowFixture("merge-aggregate-partial");
    setRowStatus(fixture.context, PLAN_ID, "Done");
    await workflowMutation(fixture, "op-partial-tail", { kind: "delivery", delivery: DELIVERY_TAIL });
    const { first, last } = landTwoSquashes(fixture);
    await workflowMutation(fixture, "op-partial-commits", { kind: "delivery", delivery: { merge: { commits: [first] } } });
    const closed = await workflowMutation(fixture, "op-partial-close", {
      kind: "lifecycle",
      status: "completed",
      reason: "done",
    });
    expect(closed.data.workflows.some((workflow) => workflow.state.id === WORKFLOW_ID)).toBe(false);
    expectMergeUnverifiedWarning(closed, "main", last, [
      `the last recorded delivery.merge.commits[0] ${first}`,
      "does not carry the delivery's changed paths",
      "delivery.txt",
    ]);
  });

  test("unrelated recorded commits warn without claiming local proof", async () => {
    const fixture = await workflowFixture("merge-aggregate-unrelated");
    setRowStatus(fixture.context, PLAN_ID, "Done");
    await workflowMutation(fixture, "op-unrelated-set-tail", { kind: "delivery", delivery: DELIVERY_TAIL });
    commitDelivery(fixture, "work the target never received");
    const firstTargetSide = commitMain(fixture, "target-side work");
    const secondTargetSide = commitMain(fixture, "more target-side work");
    await workflowMutation(fixture, "op-unrelated-set", {
      kind: "delivery",
      delivery: { merge: { commits: [firstTargetSide, secondTargetSide] } },
    });
    const closed = await workflowMutation(fixture, "op-unrelated-set-close", {
      kind: "lifecycle",
      status: "completed",
      reason: "done",
    });
    expect(closed.data.workflows.some((workflow) => workflow.state.id === WORKFLOW_ID)).toBe(false);
    expectMergeUnverifiedWarning(closed, "main", secondTargetSide, [
      `the last recorded delivery.merge.commits[1] ${secondTargetSide}`,
      "delivery.txt",
    ]);
  });

  test("a delivery path whose name carries boundary whitespace is compared exactly in the warning", async () => {
    const fixture = await workflowFixture("merge-aggregate-boundary-space");
    setRowStatus(fixture.context, PLAN_ID, "Done");
    await workflowMutation(fixture, "op-space-tail", { kind: "delivery", delivery: DELIVERY_TAIL });
    commitDelivery(fixture, "the reviewed slice");
    const first = squashIntoMain(fixture, "land the reviewed slice");
    runGit(["-c", "user.email=t@t", "-c", "user.name=t", "merge", "-q", "-m", "update from the target", "main"], fixture.planPath);
    const spaced = " delivery.txt ";
    writeText(join(fixture.planPath, spaced), "the fix-forward slice\n");
    runGit(["add", "-A"], fixture.planPath);
    runGit(["-c", "user.email=t@t", "-c", "user.name=t", "commit", "-q", "-m", "the fix-forward slice"], fixture.planPath);
    const tip = headOf(fixture.planPath);
    const unrelated = commitMain(fixture, "target-side work");
    await workflowMutation(fixture, "op-space-commits", {
      kind: "delivery",
      delivery: { merge: { commits: [first, unrelated] } },
    });
    const closed = await workflowMutation(fixture, "op-space-close", {
      kind: "lifecycle",
      status: "completed",
      reason: "done",
    });
    expect(closed.data.workflows.some((workflow) => workflow.state.id === WORKFLOW_ID)).toBe(false);
    expectMergeUnverifiedWarning(closed, "main", unrelated, [
      `does not carry the delivery's changed paths: ${spaced} differ between it and the delivery tip ${tip}`,
    ]);
  });

  test("a recorded aggregate warns with every entry that is missing or never landed", async () => {
    const fixture = await workflowFixture("merge-aggregate-unlanded");
    setRowStatus(fixture.context, PLAN_ID, "Done");
    await workflowMutation(fixture, "op-unlanded-tail", { kind: "delivery", delivery: DELIVERY_TAIL });
    const unmerged = commitDelivery(fixture, "work the target never received");
    const targetHead = headOf(fixture.repoRoot);
    const absent = "0".repeat(40);
    await workflowMutation(fixture, "op-unlanded-commits", {
      kind: "delivery",
      delivery: { merge: { commits: [absent, unmerged] } },
    });
    const closed = await workflowMutation(fixture, "op-unlanded-close", {
      kind: "lifecycle",
      status: "completed",
      reason: "done",
    });
    expect(closed.data.workflows.some((workflow) => workflow.state.id === WORKFLOW_ID)).toBe(false);
    expectMergeUnverifiedWarning(closed, "main", targetHead, [
      `records delivery.merge.commits[0] ${absent}, which is not a commit in the plan checkout`,
      `delivery.merge.commits[1] ${unmerged} is not contained in main`,
    ]);
  });

  test("a recorded aggregate with no delivery ref warns on a target-resolvable checkout", async () => {
    const fixture = await workflowFixture("merge-aggregate-no-ref");
    setRowStatus(fixture.context, PLAN_ID, "Done");
    await workflowMutation(fixture, "op-no-ref-tail", { kind: "delivery", delivery: DELIVERY_TAIL });
    const { first, last } = landTwoSquashes(fixture);
    const targetOnly = realpathSync(mkdtempSync(join(ROOT, "merge-no-ref-clone-")));
    runGit(["clone", "-q", "--single-branch", "--branch", "main", fixture.repoRoot, targetOnly], ROOT);
    plantWorktreePaths(fixture.context, { [PLAN_ID]: targetOnly });
    await workflowMutation(fixture, "op-no-ref-commits", { kind: "delivery", delivery: { merge: { commits: [first, last] } } });
    const closed = await workflowMutation(fixture, "op-no-ref-close", {
      kind: "lifecycle",
      status: "completed",
      reason: "done",
    });
    expect(closed.data.workflows.some((workflow) => workflow.state.id === WORKFLOW_ID)).toBe(false);
    expectMergeUnverifiedWarning(closed, "main", last, [`${SOURCE_BRANCH} has no ref in ${targetOnly}`]);
  });

  test("one recorded commit in the several form proves the same single landing", async () => {
    const fixture = await workflowFixture("merge-aggregate-single-entry");
    setRowStatus(fixture.context, PLAN_ID, "Done");
    await workflowMutation(fixture, "op-single-entry-tail", { kind: "delivery", delivery: DELIVERY_TAIL });
    commitDelivery(fixture, "the whole delivery in one commit");
    const squash = squashIntoMain(fixture, "squash the delivery");
    await workflowMutation(fixture, "op-single-entry-commits", { kind: "delivery", delivery: { merge: { commits: [squash] } } });
    const closed = await workflowMutation(fixture, "op-single-entry-close", {
      kind: "lifecycle",
      status: "completed",
      reason: "the single landing was verified",
    });
    expect(closed.data.workflows.some((workflow) => workflow.state.id === WORKFLOW_ID)).toBe(false);
    expectNoMergeUnverifiedWarning(closed);
  });

  test("a recorded commit the target contains but the delivery never produced warns without claiming proof", async () => {
    const fixture = await workflowFixture("merge-unrelated-ancestor");
    setRowStatus(fixture.context, PLAN_ID, "Done");
    await workflowMutation(fixture, "op-unrelated-tail", { kind: "delivery", delivery: DELIVERY_TAIL });
    commitDelivery(fixture, "work the target never received");
    const unrelated = commitMain(fixture, "target-side work");
    await workflowMutation(fixture, "op-unrelated-commit", { kind: "delivery", delivery: { merge: { commit: unrelated } } });
    const closed = await workflowMutation(fixture, "op-unrelated-close", {
      kind: "lifecycle",
      status: "completed",
      reason: "done",
    });
    expect(closed.data.workflows.some((workflow) => workflow.state.id === WORKFLOW_ID)).toBe(false);
    expectMergeUnverifiedWarning(closed, "main", unrelated, [
      `the recorded delivery.merge.commit ${unrelated} is an ancestor of main`,
      "carries different content",
    ]);
  });

  test("a squash that resolved conflicts differently closes with delivery.merge-unverified-locally", async () => {
    const fixture = await workflowFixture("merge-conflict-squash");
    setRowStatus(fixture.context, PLAN_ID, "Done");
    await workflowMutation(fixture, "op-conflict-squash-tail", { kind: "delivery", delivery: DELIVERY_TAIL });
    commitDelivery(fixture, "delivery work");
    runGit(["merge", "--squash", "-q", SOURCE_BRANCH], fixture.repoRoot);
    writeText(join(fixture.repoRoot, "delivery.txt"), "conflict resolved differently\n");
    runGit(["add", "-A"], fixture.repoRoot);
    runGit(["-c", "user.email=t@t", "-c", "user.name=t", "commit", "-q", "-m", "squash with a different resolution"], fixture.repoRoot);
    const squash = headOf(fixture.repoRoot);
    await workflowMutation(fixture, "op-conflict-squash-commit", { kind: "delivery", delivery: { merge: { commit: squash } } });
    const closed = await workflowMutation(fixture, "op-conflict-squash-close", {
      kind: "lifecycle",
      status: "completed",
      reason: "done",
    });
    expect(closed.data.workflows.some((workflow) => workflow.state.id === WORKFLOW_ID)).toBe(false);
    expectMergeUnverifiedWarning(closed, "main", squash, ["carries different content"]);
  });

  test("the proof prefers a recorded checkout that resolves the target ref", async () => {
    const fixture = await workflowFixture("merge-repointed-checkout", ["p-2"]);
    setRowStatus(fixture.context, PLAN_ID, "Done");
    setRowStatus(fixture.context, "p-2", "Done");
    await workflowMutation(fixture, "op-repoint-tail", { kind: "delivery", delivery: DELIVERY_TAIL });
    // A clone that exists but holds neither ref, recorded on the FIRST row: a
    // path repointed since preparation must not decide the proof.
    const repointed = realpathSync(mkdtempSync(join(ROOT, "merge-repointed-")));
    runGit(["init", "-q", "-b", "main"], repointed);
    plantWorktreePaths(fixture.context, { [PLAN_ID]: repointed, "p-2": fixture.planPath });
    const closed = await workflowMutation(fixture, "op-repoint-close", {
      kind: "lifecycle",
      status: "completed",
      reason: "the merge was verified",
    });
    expect(closed.data.workflows.some((workflow) => workflow.state.id === WORKFLOW_ID)).toBe(false);
    expectNoMergeUnverifiedWarning(closed);
  });

  test("a recorded merge commit that is not a commit in the checkout warns with that cause", async () => {
    const fixture = await workflowFixture("merge-absent-commit");
    setRowStatus(fixture.context, PLAN_ID, "Done");
    await workflowMutation(fixture, "op-absent-tail", { kind: "delivery", delivery: DELIVERY_TAIL });
    commitDelivery(fixture, "work the target never received");
    const targetHead = headOf(fixture.repoRoot);
    const absent = "0".repeat(40);
    await workflowMutation(fixture, "op-absent-commit", { kind: "delivery", delivery: { merge: { commit: absent } } });
    const closed = await workflowMutation(fixture, "op-absent-close", {
      kind: "lifecycle",
      status: "completed",
      reason: "done",
    });
    expect(closed.data.workflows.some((workflow) => workflow.state.id === WORKFLOW_ID)).toBe(false);
    expectMergeUnverifiedWarning(closed, "main", targetHead, [
      `records delivery.merge.commit ${absent}, which is not a commit in the plan checkout`,
    ]);
  });

  test("an unreadable target ref still hard-refuses the completed close", async () => {
    const fixture = await workflowFixture("merge-unreadable-target");
    setRowStatus(fixture.context, PLAN_ID, "Done");
    await workflowMutation(fixture, "op-unreadable-target-tail", { kind: "delivery", delivery: DELIVERY_TAIL });
    const missingTarget = realpathSync(mkdtempSync(join(ROOT, "merge-no-target-ref-")));
    runGit(["init", "-q", "-b", "other"], missingTarget);
    writeText(join(missingTarget, "init.txt"), "init\n");
    runGit(["add", "-A"], missingTarget);
    runGit(["-c", "user.email=t@t", "-c", "user.name=t", "commit", "-q", "-m", "init"], missingTarget);
    plantWorktreePaths(fixture.context, { [PLAN_ID]: missingTarget });
    const before = await workflowFootprint(fixture.context);
    const refused = await refusalOf(() =>
      workflowMutation(fixture, "op-unreadable-target-close", { kind: "lifecycle", status: "completed", reason: "done" }),
    );
    expect(refused.code).toBe("coordination.invalid-transition");
    expect(refused.details.code).toBe("PLAN_DELIVERY_MERGE_UNPROVEN");
    expect(JSON.stringify(refused.details)).toContain("neither refs/remotes/origin/main nor refs/heads/main");
    expect(await workflowFootprint(fixture.context)).toEqual(before);
  });

  test("a dangling target ref still hard-refuses the completed close", async () => {
    const fixture = await workflowFixture("merge-dangling-target");
    setRowStatus(fixture.context, PLAN_ID, "Done");
    await workflowMutation(fixture, "op-dangling-target-tail", { kind: "delivery", delivery: DELIVERY_TAIL });
    commitDelivery(fixture, "delivery work");
    const dangling = "d".repeat(40);
    writeText(join(fixture.repoRoot, ".git", "refs", "heads", "main"), `${dangling}\n`);
    const before = await workflowFootprint(fixture.context);
    const refused = await refusalOf(() =>
      workflowMutation(fixture, "op-dangling-target-close", { kind: "lifecycle", status: "completed", reason: "done" }),
    );
    expect(refused.code).toBe("coordination.invalid-transition");
    expect(refused.details.code).toBe("PLAN_DELIVERY_MERGE_UNPROVEN");
    expect(JSON.stringify(refused.details)).toContain("neither refs/remotes/origin/main nor refs/heads/main");
    expect(await workflowFootprint(fixture.context)).toEqual(before);
  });

  test("an unreadable development history read still hard-refuses the completed close", async () => {
    const fixture = await workflowFixture("merge-unreadable-history");
    setRowStatus(fixture.context, PLAN_ID, "Done");
    await workflowMutation(fixture, "op-unreadable-history-tail", { kind: "delivery", delivery: DELIVERY_TAIL });
    const broken = commitDelivery(fixture, "intermediate delivery commit");
    writeText(join(fixture.planPath, "delivery-2.txt"), "second delivery commit\n");
    runGit(["add", "-A"], fixture.planPath);
    runGit(["-c", "user.email=t@t", "-c", "user.name=t", "commit", "-q", "-m", "second delivery commit"], fixture.planPath);
    rmSync(join(fixture.repoRoot, ".git", "objects", broken.slice(0, 2), broken.slice(2)));
    const before = await workflowFootprint(fixture.context);
    const refused = await refusalOf(() =>
      workflowMutation(fixture, "op-unreadable-history-close", { kind: "lifecycle", status: "completed", reason: "done" }),
    );
    expect(refused.code).toBe("coordination.invalid-transition");
    expect(refused.details.code).toBe("PLAN_DELIVERY_MERGE_UNPROVEN");
    expect(JSON.stringify(refused.details)).toContain("could not be read in");
    expect(await workflowFootprint(fixture.context)).toEqual(before);
  });

  test("missing compound delivery evidence soft-lands the completed close with delivery.compound-advisory", async () => {
    const fixture = await workflowFixture("merge-compound-missing");
    setRowStatus(fixture.context, PLAN_ID, "Done");
    const closed = await workflowMutation(fixture, "op-compound-missing-close", { kind: "lifecycle", status: "completed", reason: "done" });
    const warnings = (closed.recovery?.warnings ?? []) as ReadonlyArray<{ code: string; message: string }>;
    expect(warnings.some((entry) => entry.code === "delivery.compound-advisory")).toBe(true);
    expect(JSON.stringify(warnings)).toContain("--compound-outcome");
  });

  test("iteration recovery text never suggests a merge payload to workflow evidence", async () => {
    const fixture = await workflowFixture("iteration-recovery-no-merge-payload", [], "iteration");
    setRowStatus(fixture.context, PLAN_ID, "Done");
    seedDeliveryHeadRef(fixture);
    const missingTarget = realpathSync(mkdtempSync(join(ROOT, "iter-no-target-ref-")));
    runGit(["init", "-q", "-b", "other"], missingTarget);
    writeText(join(missingTarget, "init.txt"), "init\n");
    runGit(["add", "-A"], missingTarget);
    runGit(["-c", "user.email=t@t", "-c", "user.name=t", "commit", "-q", "-m", "init"], missingTarget);
    withRaw(fixture.context, (db) => {
      const row = db.prepare("select state_json from execution_workflows where workflow_id = ?").get(WORKFLOW_ID) as { state_json: string };
      const state = parsedJson(row.state_json);
      state.delivery_worktree_path = missingTarget;
      db.prepare("update execution_workflows set state_json = ? where workflow_id = ?").run(JSON.stringify(state), WORKFLOW_ID);
    });
    plantWorktreePaths(fixture.context, { [PLAN_ID]: missingTarget });
    const refused = await refusalOf(() =>
      workflowMutation(fixture, "op-iter-no-target-close", { kind: "lifecycle", status: "completed", reason: "done" }),
    );
    expect(refused.details.code).toBe("PHASE6_DELIVERY_MERGE_UNPROVEN");
    const recovery = JSON.stringify(refused.details.recovery);
    expect(recovery).toContain("workflow close --workflow");
    expect(recovery).toContain("--outcome stopped");
    expect(recovery).not.toContain("--status stopped");
    expect(recovery).not.toContain("workflow evidence");
    expect(recovery).not.toContain("merge.commit");
    expect(recovery).not.toContain("merge.commits");
    expect(recovery).not.toContain('{"merge"');
  });

  test("an unwritable TMPDIR refuses the close, naming the scratch write and the TMPDIR recovery", async () => {
    // Root ignores mode bits, so a mode-locked directory cannot express EACCES
    // there; the case is unprivileged by construction (no fixture needs root).
    if (typeof process.getuid === "function" && process.getuid() === 0) return;
    const fixture = await workflowFixture("merge-scratch-unwritable");
    setRowStatus(fixture.context, PLAN_ID, "Done");
    await workflowMutation(fixture, "op-scratch-tail", { kind: "delivery", delivery: DELIVERY_TAIL });
    commitDelivery(fixture, "work the target never received");
    const before = await workflowFootprint(fixture.context);
    // Only the close runs under the locked root: every fixture directory above
    // was created first, and `finally` puts the environment back. Mode 0o500 is
    // unwritable for an ordinary user too, so the case needs no privilege.
    const locked = join(ROOT, `scratch-unwritable-${randomUUID()}`);
    mkdirSync(locked);
    chmodSync(locked, 0o500);
    const outer = process.env.TMPDIR;
    process.env.TMPDIR = locked;
    let refused: { code?: string; message: string; details: Record<string, unknown> };
    try {
      refused = await refusalOf(() =>
        workflowMutation(fixture, "op-scratch-close", { kind: "lifecycle", status: "completed", reason: "done" }),
      );
    } finally {
      if (outer === undefined) delete process.env.TMPDIR;
      else process.env.TMPDIR = outer;
      chmodSync(locked, 0o700);
    }
    // The obstacle is the scratch write, not the repository: the cause names the
    // file it could not create and the setting an operator can move, instead of
    // sending them to repair a checkout that is fine.
    expect(refused.code).toBe("coordination.git-scratch-unavailable");
    expect(refused.message).toContain("could not be written to its scratch file");
    expect(refused.message).toContain("Point TMPDIR at a writable directory");
    // The cause names the file it could not create, under the locked root.
    expect(JSON.stringify(refused.details)).toContain(join(locked, "mstar-patchid-"));
    expect(await workflowFootprint(fixture.context)).toEqual(before);
  });

  test("routine cleanup that removes the checkout and the merged branch leaves the gate passing", async () => {
    const fixture = await workflowFixture("merge-cleanup-after-close");
    setRowStatus(fixture.context, PLAN_ID, "Done");
    await workflowMutation(fixture, "op-cleanup-tail", { kind: "delivery", delivery: DELIVERY_TAIL });
    const closed = await workflowMutation(fixture, "op-cleanup-close", {
      kind: "lifecycle",
      status: "completed",
      reason: "the merge was proven",
    });
    expect(closed.data.workflows.some((workflow) => workflow.state.id === WORKFLOW_ID)).toBe(false);

    // Supported cleanup: the plan worktree and then the merged branch go away.
    runGit(["worktree", "remove", "--force", fixture.planPath], fixture.repoRoot);
    runGit(["branch", "-D", SOURCE_BRANCH], fixture.repoRoot);

    const gate = await evaluatePostMergeCloseFromExecutionAuthority(fixture.context, WORKFLOW_ID);
    expect(gate.ok).toBe(true);
    expect(gate.violations).toEqual([]);
  });

  test("a store holding the retired delivery.proof is refused by snapshot validation", async () => {
    const fixture = await workflowFixture("merge-legacy-proof-store");
    setRowStatus(fixture.context, PLAN_ID, "Done");
    await workflowMutation(fixture, "op-proof-store-tail", { kind: "delivery", delivery: DELIVERY_TAIL });
    await workflowMutation(fixture, "op-proof-store-close", {
      kind: "lifecycle",
      status: "completed",
      reason: "the merge was proven",
    });

    // The intermediate revision persisted this member, so a store written then
    // carries it. The gate validates the stored snapshot before reading facts:
    // an unreadable state is exactly the PHASE6_INVALID_SNAPSHOT this must not be.
    withRaw(fixture.context, (db) => {
      const row = db.prepare("select state_json from execution_workflows where workflow_id = ?").get(WORKFLOW_ID) as { state_json: string };
      const state = JSON.parse(row.state_json) as Record<string, unknown>;
      const delivery = state.delivery !== null && typeof state.delivery === "object" ? (state.delivery as Record<string, unknown>) : {};
      state.delivery = { ...delivery, proof: { target: "main", tip: "a".repeat(40), at: TS } };
      db.prepare("update execution_workflows set state_json = ? where workflow_id = ?").run(JSON.stringify(state), WORKFLOW_ID);
    });

    const gate = await evaluatePostMergeCloseFromExecutionAuthority(fixture.context, WORKFLOW_ID);
    expect(gate.ok).toBe(false);
    expect(JSON.stringify(gate.violations)).toContain("PHASE6_INVALID_SNAPSHOT");
  });

  test("a delivery whose diff exceeds the old 1 MiB buffer still proves itself", async () => {
    const fixture = await workflowFixture("merge-large-diff");
    setRowStatus(fixture.context, PLAN_ID, "Done");
    await workflowMutation(fixture, "op-large-tail", { kind: "delivery", delivery: DELIVERY_TAIL });
    // ~2 MiB of unique content: the default execFileSync buffer would have
    // refused this close before its proof could run.
    for (let i = 0; i < 24; i += 1) {
      writeText(join(fixture.planPath, `bulk-${String(i).padStart(2, "0")}.txt`), `${"x".repeat(90_000)}\n${i}\n`);
    }
    runGit(["add", "-A"], fixture.planPath);
    runGit(["-c", "user.email=t@t", "-c", "user.name=t", "commit", "-q", "-m", "bulk delivery"], fixture.planPath);
    runGit(["merge", "--squash", "-q", SOURCE_BRANCH], fixture.repoRoot);
    runGit(["-c", "user.email=t@t", "-c", "user.name=t", "commit", "-q", "-m", "squash the bulk delivery"], fixture.repoRoot);
    const squash = headOf(fixture.repoRoot);
    await workflowMutation(fixture, "op-large-commit", { kind: "delivery", delivery: { merge: { commit: squash } } });
    const closed = await workflowMutation(fixture, "op-large-close", {
      kind: "lifecycle",
      status: "completed",
      reason: "the large squash was verified",
    });
    expect(closed.data.workflows.some((workflow) => workflow.state.id === WORKFLOW_ID)).toBe(false);
  });

  test("an iteration close needs the delivery line tip on the target, and proves it after the merge", async () => {
    const fixture = await workflowFixture("iteration-unmerged", [], "iteration");
    setRowStatus(fixture.context, PLAN_ID, "Done");
    seedDeliveryHeadRef(fixture);
    // see skills/mstar-artifacts/references/plan-workflow-lifecycle-contract.md §4f —
    // every fixture starts the delivery line at the target tip, so ancestry
    // would pass for free; this divergent, unmerged commit is the honest block.
    writeText(join(fixture.integrationPath, "layer.txt"), "a landed layer the target never received\n");
    runGit(["add", "-A"], fixture.integrationPath);
    runGit(["-c", "user.email=t@t", "-c", "user.name=t", "commit", "-q", "-m", "layer one"], fixture.integrationPath);
    const tip = publishDeliveryRef(fixture);
    expect(() => execFileSync("git", ["merge-base", "--is-ancestor", tip, "main"], { cwd: fixture.repoRoot, stdio: "ignore" })).toThrow();

    const targetHead = headOf(fixture.repoRoot);
    const precheck = verifyDeliveryEvidence(await readWorkflowSnapshot(fixture));
    expect(precheck.violations).toEqual([]);
    expectMergeUnverifiedWarning({ recovery: { warnings: precheck.warnings } }, "main", targetHead, [
      `the delivery line ${DELIVERY_REF} tip ${tip} is not on main`,
    ]);

    runGit(["-c", "user.email=t@t", "-c", "user.name=t", "merge", "-q", "--no-ff", "-m", "land the stack", DELIVERY_REF], fixture.repoRoot);
    const closed = await workflowMutation(fixture, "op-iteration-merged-close", {
      kind: "lifecycle",
      status: "completed",
      reason: "the stacked delivery landed",
    });
    expect(closed.data.workflows.some((workflow) => workflow.state.id === WORKFLOW_ID)).toBe(false);
    expectNoMergeUnverifiedWarning(closed);
  });
  test("an iteration close accepts a provider squash with the delivery tip's exact tree", async () => {
    const fixture = await workflowFixture("iteration-squash", [], "iteration");
    setRowStatus(fixture.context, PLAN_ID, "Done");
    writeText(join(fixture.integrationPath, "layer.txt"), "the squashed layer\n");
    runGit(["add", "-A"], fixture.integrationPath);
    runGit(["-c", "user.email=t@t", "-c", "user.name=t", "commit", "-q", "-m", "layer one"], fixture.integrationPath);
    const tip = publishDeliveryRef(fixture);
    seedDeliveryHeadRef(fixture);
    runGit(["merge", "--squash", "-q", DELIVERY_REF], fixture.repoRoot);
    runGit(["-c", "user.email=t@t", "-c", "user.name=t", "commit", "-q", "-m", "squash the stack"], fixture.repoRoot);
    expect(gitStatus(["merge-base", "--is-ancestor", tip, "main"], fixture.repoRoot)).toBe(1);

    const closed = await workflowMutation(fixture, "op-iteration-squash-close", {
      kind: "lifecycle",
      status: "completed",
      reason: "the provider squash carries the delivery tree",
    });
    expect(closed.data.workflows.some((workflow) => workflow.state.id === WORKFLOW_ID)).toBe(false);
  });

  test("an iteration close accepts a reconciliation merge that contains the target with its exact tree", async () => {
    const fixture = await workflowFixture("iteration-reconciliation", [], "iteration");
    setRowStatus(fixture.context, PLAN_ID, "Done");
    writeText(join(fixture.integrationPath, "layer.txt"), "the landed layer\n");
    runGit(["add", "-A"], fixture.integrationPath);
    runGit(["-c", "user.email=t@t", "-c", "user.name=t", "commit", "-q", "-m", "layer one"], fixture.integrationPath);
    publishDeliveryRef(fixture);
    seedDeliveryHeadRef(fixture);
    // see skills/mstar-artifacts/references/plan-workflow-lifecycle-contract.md §4f — the provider
    // squashes the accepted layer, then the target moves on.
    runGit(["merge", "--squash", "-q", DELIVERY_REF], fixture.repoRoot);
    runGit(["-c", "user.email=t@t", "-c", "user.name=t", "commit", "-q", "-m", "squash the stack"], fixture.repoRoot);
    writeText(join(fixture.repoRoot, "target.txt"), "target work after the squash\n");
    runGit(["add", "-A"], fixture.repoRoot);
    runGit(["-c", "user.email=t@t", "-c", "user.name=t", "commit", "-q", "-m", "target moved on"], fixture.repoRoot);
    // see skills/mstar-artifacts/references/plan-workflow-lifecycle-contract.md §4f —
    // reconciling the current target into the delivery line adds no delivery
    // content: the tip contains the target and carries its exact tree.
    runGit(["-c", "user.email=t@t", "-c", "user.name=t", "merge", "-q", "--no-ff", "-m", "reconcile target", "main"], fixture.integrationPath);
    const reconciled = publishDeliveryRef(fixture);
    expect(gitStatus(["merge-base", "--is-ancestor", "main", reconciled], fixture.repoRoot)).toBe(0);
    expect(gitStatus(["diff", "--quiet", reconciled, "main"], fixture.repoRoot)).toBe(0);
    expect(gitStatus(["merge-base", "--is-ancestor", reconciled, "main"], fixture.repoRoot)).toBe(1);

    const closed = await workflowMutation(fixture, "op-iteration-reconcile-close", {
      kind: "lifecycle",
      status: "completed",
      reason: "the reconciliation merge carries the target",
    });
    expect(closed.data.workflows.some((workflow) => workflow.state.id === WORKFLOW_ID)).toBe(false);
  });

  test("a merge-commit landing plus a recorded same-tree successor closes without a squash", async () => {
    const fixture = await workflowFixture("iteration-merge-landing-successor", [], "iteration");
    setRowStatus(fixture.context, PLAN_ID, "Done");
    const baseCommit = headOf(fixture.repoRoot);
    writeText(join(fixture.integrationPath, "layer.txt"), "the delivered layer\n");
    runGit(["add", "-A"], fixture.integrationPath);
    runGit(["-c", "user.email=t@t", "-c", "user.name=t", "commit", "-q", "-m", "layer one"], fixture.integrationPath);
    const accepted = publishDeliveryRef(fixture);
    seedDeliveryHeadRef(fixture);
    withRaw(fixture.context, (db) => {
      const row = db.prepare("select state_json from execution_workflows where workflow_id = ?").get(WORKFLOW_ID) as { state_json: string };
      const state = parsedJson(row.state_json);
      state.branch = { ...(state.branch as Record<string, unknown>), base: baseCommit };
      db.prepare("update execution_workflows set state_json = ? where workflow_id = ?").run(JSON.stringify(state), WORKFLOW_ID);
    });
    // see skills/mstar-artifacts/references/plan-workflow-lifecycle-contract.md §4f — the
    // delivery lands through a normal merge commit, never a squash.
    runGit(["-c", "user.email=t@t", "-c", "user.name=t", "merge", "-q", "--no-ff", "-m", "land the stack", DELIVERY_REF], fixture.repoRoot);
    const landed = headOf(fixture.repoRoot);
    expect(execFileSync("git", ["rev-list", "--parents", "-n", "1", landed], { cwd: fixture.repoRoot, encoding: "utf8" }).trim().split(" ")).toHaveLength(3);
    // see skills/mstar-artifacts/references/plan-workflow-lifecycle-contract.md §4f — a
    // recorded same-tree successor advances the line; its tree still equals the target's.
    runGit(["-c", "user.email=t@t", "-c", "user.name=t", "commit", "-q", "--allow-empty", "-m", "close successor"], fixture.integrationPath);
    const successor = publishDeliveryRef(fixture);
    expect(gitStatus(["diff", "--quiet", accepted, successor], fixture.repoRoot)).toBe(0);
    expect(gitStatus(["diff", "--quiet", successor, "main"], fixture.repoRoot)).toBe(0);
    expect(gitStatus(["merge-base", "--is-ancestor", "main", successor], fixture.repoRoot)).toBe(1);

    const closed = await workflowMutation(fixture, "op-iteration-merge-landing-close", {
      kind: "lifecycle",
      status: "completed",
      reason: "the merge landing carries the accepted tree",
    });
    expect(closed.data.workflows.some((workflow) => workflow.state.id === WORKFLOW_ID)).toBe(false);
  });

  test("a normal merge landing closes when the target advanced independently", async () => {
    const fixture = await workflowFixture("iteration-merge-progress", [], "iteration");
    setRowStatus(fixture.context, PLAN_ID, "Done");
    const baseCommit = headOf(fixture.repoRoot);
    writeText(join(fixture.integrationPath, "layer.txt"), "the delivered layer\n");
    runGit(["add", "-A"], fixture.integrationPath);
    runGit(["-c", "user.email=t@t", "-c", "user.name=t", "commit", "-q", "-m", "layer one"], fixture.integrationPath);
    const accepted = publishDeliveryRef(fixture);
    seedDeliveryHeadRef(fixture);
    withRaw(fixture.context, (db) => {
      const row = db.prepare("select state_json from execution_workflows where workflow_id = ?").get(WORKFLOW_ID) as { state_json: string };
      const state = parsedJson(row.state_json);
      state.branch = { ...(state.branch as Record<string, unknown>), base: baseCommit };
      db.prepare("update execution_workflows set state_json = ? where workflow_id = ?").run(JSON.stringify(state), WORKFLOW_ID);
    });
    // see skills/mstar-artifacts/references/plan-workflow-lifecycle-contract.md §4f — independent
    // target work before the landing must not break the content proof.
    writeText(join(fixture.repoRoot, "target.txt"), "target work\n");
    runGit(["add", "-A"], fixture.repoRoot);
    runGit(["-c", "user.email=t@t", "-c", "user.name=t", "commit", "-q", "-m", "target work"], fixture.repoRoot);
    runGit(["-c", "user.email=t@t", "-c", "user.name=t", "merge", "-q", "--no-ff", "-m", "land the stack", DELIVERY_REF], fixture.repoRoot);
    // see skills/mstar-artifacts/references/plan-workflow-lifecycle-contract.md §4f — a recorded
    // same-tree successor keeps the delivery line current without a squash.
    runGit(["-c", "user.email=t@t", "-c", "user.name=t", "commit", "-q", "--allow-empty", "-m", "close successor"], fixture.integrationPath);
    publishDeliveryRef(fixture);
    expect(gitStatus(["diff", "--quiet", accepted, "main"], fixture.repoRoot)).toBe(1);

    const closed = await workflowMutation(fixture, "op-iteration-merge-progress-close", {
      kind: "lifecycle",
      status: "completed",
      reason: "the merge landing carries the delivered paths",
    });
    expect(closed.data.workflows.some((workflow) => workflow.state.id === WORKFLOW_ID)).toBe(false);
  });

  test("a normal merge landing closes directly without a recorded successor", async () => {
    const fixture = await workflowFixture("iteration-merge-direct", [], "iteration");
    setRowStatus(fixture.context, PLAN_ID, "Done");
    writeText(join(fixture.integrationPath, "layer.txt"), "the delivered layer\n");
    runGit(["add", "-A"], fixture.integrationPath);
    runGit(["-c", "user.email=t@t", "-c", "user.name=t", "commit", "-q", "-m", "layer one"], fixture.integrationPath);
    publishDeliveryRef(fixture);
    seedDeliveryHeadRef(fixture);
    // see skills/mstar-artifacts/references/plan-workflow-lifecycle-contract.md §4f — the landing
    // merge itself is an ancestor of the target, so no successor is needed.
    runGit(["-c", "user.email=t@t", "-c", "user.name=t", "merge", "-q", "--no-ff", "-m", "land the stack", DELIVERY_REF], fixture.repoRoot);

    const closed = await workflowMutation(fixture, "op-iteration-merge-direct-close", {
      kind: "lifecycle",
      status: "completed",
      reason: "the landing merge contains the accepted tip",
    });
    expect(closed.data.workflows.some((workflow) => workflow.state.id === WORKFLOW_ID)).toBe(false);
  });

  test("a merge landing that later deleted a delivered path closes with delivery.merge-unverified-locally", async () => {
    const fixture = await workflowFixture("iteration-merge-deleted", [], "iteration");
    setRowStatus(fixture.context, PLAN_ID, "Done");
    const baseCommit = headOf(fixture.repoRoot);
    writeText(join(fixture.integrationPath, "layer.txt"), "the delivered layer\n");
    runGit(["add", "-A"], fixture.integrationPath);
    runGit(["-c", "user.email=t@t", "-c", "user.name=t", "commit", "-q", "-m", "layer one"], fixture.integrationPath);
    const accepted = publishDeliveryRef(fixture);
    seedDeliveryHeadRef(fixture);
    withRaw(fixture.context, (db) => {
      const row = db.prepare("select state_json from execution_workflows where workflow_id = ?").get(WORKFLOW_ID) as { state_json: string };
      const state = parsedJson(row.state_json);
      state.branch = { ...(state.branch as Record<string, unknown>), base: baseCommit };
      db.prepare("update execution_workflows set state_json = ? where workflow_id = ?").run(JSON.stringify(state), WORKFLOW_ID);
    });
    // see skills/mstar-artifacts/references/plan-workflow-lifecycle-contract.md §4f — the target
    // lands the delivery normally, then deletes a delivered path.
    runGit(["-c", "user.email=t@t", "-c", "user.name=t", "merge", "-q", "--no-ff", "-m", "land the stack", DELIVERY_REF], fixture.repoRoot);
    runGit(["rm", "-q", "layer.txt"], fixture.repoRoot);
    runGit(["-c", "user.email=t@t", "-c", "user.name=t", "commit", "-q", "-m", "delete the delivered path"], fixture.repoRoot);
    // see skills/mstar-artifacts/references/plan-workflow-lifecycle-contract.md §4f — a same-tree
    // successor keeps the tip off the target's ancestry.
    runGit(["-c", "user.email=t@t", "-c", "user.name=t", "commit", "-q", "--allow-empty", "-m", "close successor"], fixture.integrationPath);
    publishDeliveryRef(fixture);
    expect(gitStatus(["diff", "--quiet", accepted, "main"], fixture.repoRoot)).toBe(1);

    const targetHead = headOf(fixture.repoRoot);
    const closed = await workflowMutation(fixture, "op-iteration-merge-deleted-close", {
      kind: "lifecycle",
      status: "completed",
      reason: "done",
    });
    expect(closed.data.workflows.some((workflow) => workflow.state.id === WORKFLOW_ID)).toBe(false);
    expectMergeUnverifiedWarning(closed, "main", targetHead);
  });

  test("a landed squash followed by a deleted delivered path closes with delivery.merge-unverified-locally", async () => {
    const fixture = await workflowFixture("iteration-squash-deleted", [], "iteration");
    setRowStatus(fixture.context, PLAN_ID, "Done");
    writeText(join(fixture.integrationPath, "layer.txt"), "the delivered layer\n");
    runGit(["add", "-A"], fixture.integrationPath);
    runGit(["-c", "user.email=t@t", "-c", "user.name=t", "commit", "-q", "-m", "layer one"], fixture.integrationPath);
    publishDeliveryRef(fixture);
    seedDeliveryHeadRef(fixture);
    // see skills/mstar-artifacts/references/plan-workflow-lifecycle-contract.md §4f — the target
    // lands the squash, then deletes the delivered path.
    runGit(["merge", "--squash", "-q", DELIVERY_REF], fixture.repoRoot);
    runGit(["-c", "user.email=t@t", "-c", "user.name=t", "commit", "-q", "-m", "squash the stack"], fixture.repoRoot);
    runGit(["rm", "-q", "layer.txt"], fixture.repoRoot);
    runGit(["-c", "user.email=t@t", "-c", "user.name=t", "commit", "-q", "-m", "delete the delivered path"], fixture.repoRoot);
    // see skills/mstar-artifacts/references/plan-workflow-lifecycle-contract.md §4f — a same-tree
    // successor keeps the tip off the target's ancestry.
    runGit(["-c", "user.email=t@t", "-c", "user.name=t", "commit", "-q", "--allow-empty", "-m", "close successor"], fixture.integrationPath);
    publishDeliveryRef(fixture);

    const targetHead = headOf(fixture.repoRoot);
    const closed = await workflowMutation(fixture, "op-iteration-squash-deleted-close", {
      kind: "lifecycle",
      status: "completed",
      reason: "done",
    });
    expect(closed.data.workflows.some((workflow) => workflow.state.id === WORKFLOW_ID)).toBe(false);
    expectMergeUnverifiedWarning(closed, "main", targetHead, ["the accepted delivery content is not carried at the main tip"]);
  });

  test("a reconciliation after a deleted delivered path closes with delivery.merge-unverified-locally", async () => {
    const fixture = await workflowFixture("iteration-reconcile-deleted", [], "iteration");
    setRowStatus(fixture.context, PLAN_ID, "Done");
    const baseCommit = headOf(fixture.repoRoot);
    writeText(join(fixture.integrationPath, "layer.txt"), "the delivered layer\n");
    runGit(["add", "-A"], fixture.integrationPath);
    runGit(["-c", "user.email=t@t", "-c", "user.name=t", "commit", "-q", "-m", "layer one"], fixture.integrationPath);
    const accepted = publishDeliveryRef(fixture);
    seedDeliveryHeadRef(fixture);
    withRaw(fixture.context, (db) => {
      const row = db.prepare("select state_json from execution_workflows where workflow_id = ?").get(WORKFLOW_ID) as { state_json: string };
      const state = parsedJson(row.state_json);
      state.branch = { ...(state.branch as Record<string, unknown>), base: baseCommit };
      db.prepare("update execution_workflows set state_json = ? where workflow_id = ?").run(JSON.stringify(state), WORKFLOW_ID);
    });
    // see skills/mstar-artifacts/references/plan-workflow-lifecycle-contract.md §4f — the target
    // lands normally, then deletes the delivered path.
    runGit(["-c", "user.email=t@t", "-c", "user.name=t", "merge", "-q", "--no-ff", "-m", "land the stack", DELIVERY_REF], fixture.repoRoot);
    runGit(["rm", "-q", "layer.txt"], fixture.repoRoot);
    runGit(["-c", "user.email=t@t", "-c", "user.name=t", "commit", "-q", "-m", "delete the delivered path"], fixture.repoRoot);
    // see skills/mstar-artifacts/references/plan-workflow-lifecycle-contract.md §4f — the delivery
    // reconciles that target and records a same-tree successor.
    runGit(["-c", "user.email=t@t", "-c", "user.name=t", "merge", "-q", "--no-ff", "--no-commit", "main"], fixture.integrationPath);
    runGit(["-c", "user.email=t@t", "-c", "user.name=t", "commit", "-q", "-m", "reconcile with the target"], fixture.integrationPath);
    const closeRef = `iteration-stack/${WORKFLOW_ID}/s2`;
    const successor = publishDeliveryRef(fixture, closeRef);
    const recorded = await workflowMutation(fixture, "op-iteration-reconcile-deleted-record", {
      kind: "delivery",
      delivery: { delivery_close: { base_sha: accepted, result_sha: successor, layer_ref: closeRef } },
    });
    const stored = (recorded.data.workflows[0]!.state as unknown as Record<string, unknown>).delivery as Record<string, unknown>;
    expect(stored.accepted_floor).toEqual({ head_ref: DELIVERY_REF, head_sha: accepted });

    const targetHead = headOf(fixture.repoRoot);
    const closed = await workflowMutation(fixture, "op-iteration-reconcile-deleted-close", {
      kind: "lifecycle",
      status: "completed",
      reason: "done",
    });
    expect(closed.data.workflows.some((workflow) => workflow.state.id === WORKFLOW_ID)).toBe(false);
    expectMergeUnverifiedWarning(closed, "main", targetHead, ["the accepted delivery content is not carried by main"]);
  });

  test("an iteration close proves every layer of a multi-layer delivery", async () => {
    const fixture = await workflowFixture("iteration-multi-layer", [], "iteration");
    setRowStatus(fixture.context, PLAN_ID, "Done");
    const baseCommit = headOf(fixture.repoRoot);
    writeText(join(fixture.integrationPath, "layer-1.txt"), "layer one\n");
    runGit(["add", "-A"], fixture.integrationPath);
    runGit(["-c", "user.email=t@t", "-c", "user.name=t", "commit", "-q", "-m", "layer one"], fixture.integrationPath);
    writeText(join(fixture.integrationPath, "layer-2.txt"), "layer two\n");
    runGit(["add", "-A"], fixture.integrationPath);
    runGit(["-c", "user.email=t@t", "-c", "user.name=t", "commit", "-q", "-m", "layer two"], fixture.integrationPath);
    const accepted = publishDeliveryRef(fixture);
    seedDeliveryHeadRef(fixture);
    withRaw(fixture.context, (db) => {
      const row = db.prepare("select state_json from execution_workflows where workflow_id = ?").get(WORKFLOW_ID) as { state_json: string };
      const state = parsedJson(row.state_json);
      state.delivery = { ...(state.delivery as Record<string, unknown>), base_sha: baseCommit };
      db.prepare("update execution_workflows set state_json = ? where workflow_id = ?").run(JSON.stringify(state), WORKFLOW_ID);
    });
    // see skills/mstar-artifacts/references/plan-workflow-lifecycle-contract.md §4f — the pinned
    // base starts the range, so every layer is measured.
    writeText(join(fixture.repoRoot, "target.txt"), "target work\n");
    runGit(["add", "-A"], fixture.repoRoot);
    runGit(["-c", "user.email=t@t", "-c", "user.name=t", "commit", "-q", "-m", "target work"], fixture.repoRoot);
    runGit(["-c", "user.email=t@t", "-c", "user.name=t", "merge", "-q", "--no-ff", "-m", "land the stack", DELIVERY_REF], fixture.repoRoot);
    runGit(["-c", "user.email=t@t", "-c", "user.name=t", "commit", "-q", "--allow-empty", "-m", "close successor"], fixture.integrationPath);
    publishDeliveryRef(fixture);
    expect(gitStatus(["diff", "--quiet", accepted, "main"], fixture.repoRoot)).toBe(1);

    const closed = await workflowMutation(fixture, "op-iteration-multi-layer-close", {
      kind: "lifecycle",
      status: "completed",
      reason: "every layer landed",
    });
    expect(closed.data.workflows.some((workflow) => workflow.state.id === WORKFLOW_ID)).toBe(false);
  });

  test("a multi-layer landing that later deleted an earlier layer path closes with delivery.merge-unverified-locally", async () => {
    const fixture = await workflowFixture("iteration-multi-layer-deleted", [], "iteration");
    setRowStatus(fixture.context, PLAN_ID, "Done");
    const baseCommit = headOf(fixture.repoRoot);
    writeText(join(fixture.integrationPath, "layer-1.txt"), "layer one\n");
    runGit(["add", "-A"], fixture.integrationPath);
    runGit(["-c", "user.email=t@t", "-c", "user.name=t", "commit", "-q", "-m", "layer one"], fixture.integrationPath);
    writeText(join(fixture.integrationPath, "layer-2.txt"), "layer two\n");
    runGit(["add", "-A"], fixture.integrationPath);
    runGit(["-c", "user.email=t@t", "-c", "user.name=t", "commit", "-q", "-m", "layer two"], fixture.integrationPath);
    publishDeliveryRef(fixture);
    seedDeliveryHeadRef(fixture);
    withRaw(fixture.context, (db) => {
      const row = db.prepare("select state_json from execution_workflows where workflow_id = ?").get(WORKFLOW_ID) as { state_json: string };
      const state = parsedJson(row.state_json);
      state.branch = { ...(state.branch as Record<string, unknown>), base: baseCommit };
      db.prepare("update execution_workflows set state_json = ? where workflow_id = ?").run(JSON.stringify(state), WORKFLOW_ID);
    });
    // see skills/mstar-artifacts/references/plan-workflow-lifecycle-contract.md §4f — the target
    // lands the whole stack, then deletes the FIRST layer's path.
    runGit(["-c", "user.email=t@t", "-c", "user.name=t", "merge", "-q", "--no-ff", "-m", "land the stack", DELIVERY_REF], fixture.repoRoot);
    runGit(["rm", "-q", "layer-1.txt"], fixture.repoRoot);
    runGit(["-c", "user.email=t@t", "-c", "user.name=t", "commit", "-q", "-m", "delete the first layer path"], fixture.repoRoot);
    runGit(["-c", "user.email=t@t", "-c", "user.name=t", "commit", "-q", "--allow-empty", "-m", "close successor"], fixture.integrationPath);
    publishDeliveryRef(fixture);

    const targetHead = headOf(fixture.repoRoot);
    const closed = await workflowMutation(fixture, "op-iteration-multi-layer-deleted-close", {
      kind: "lifecycle",
      status: "completed",
      reason: "done",
    });
    expect(closed.data.workflows.some((workflow) => workflow.state.id === WORKFLOW_ID)).toBe(false);
    expectMergeUnverifiedWarning(closed, "main", targetHead);
  });

  test("literal delivered paths such as app/[id]/page.tsx are proven", async () => {
    const fixture = await workflowFixture("iteration-literal-paths", [], "iteration");
    setRowStatus(fixture.context, PLAN_ID, "Done");
    const baseCommit = headOf(fixture.repoRoot);
    writeText(join(fixture.integrationPath, "app/[id]/page.tsx"), "the dynamic page\n");
    writeText(join(fixture.integrationPath, "notes/*.txt"), "the literal wildcard name\n");
    runGit(["add", "-A"], fixture.integrationPath);
    runGit(["-c", "user.email=t@t", "-c", "user.name=t", "commit", "-q", "-m", "deliver literal paths"], fixture.integrationPath);
    const accepted = publishDeliveryRef(fixture);
    seedDeliveryHeadRef(fixture);
    withRaw(fixture.context, (db) => {
      const row = db.prepare("select state_json from execution_workflows where workflow_id = ?").get(WORKFLOW_ID) as { state_json: string };
      const state = parsedJson(row.state_json);
      state.branch = { ...(state.branch as Record<string, unknown>), base: baseCommit };
      db.prepare("update execution_workflows set state_json = ? where workflow_id = ?").run(JSON.stringify(state), WORKFLOW_ID);
    });
    // see skills/mstar-artifacts/references/plan-workflow-lifecycle-contract.md §4f — the paths are
    // literal file names, so the proof reads them as pathspecs with globbing off.
    writeText(join(fixture.repoRoot, "target.txt"), "target work\n");
    runGit(["add", "-A"], fixture.repoRoot);
    runGit(["-c", "user.email=t@t", "-c", "user.name=t", "commit", "-q", "-m", "target work"], fixture.repoRoot);
    runGit(["-c", "user.email=t@t", "-c", "user.name=t", "merge", "-q", "--no-ff", "-m", "land the stack", DELIVERY_REF], fixture.repoRoot);
    runGit(["-c", "user.email=t@t", "-c", "user.name=t", "commit", "-q", "--allow-empty", "-m", "close successor"], fixture.integrationPath);
    publishDeliveryRef(fixture);
    expect(gitStatus(["diff", "--quiet", accepted, "main"], fixture.repoRoot)).toBe(1);

    const closed = await workflowMutation(fixture, "op-iteration-literal-close", {
      kind: "lifecycle",
      status: "completed",
      reason: "the literal delivered paths are on the target",
    });
    expect(closed.data.workflows.some((workflow) => workflow.state.id === WORKFLOW_ID)).toBe(false);
  });

  test("a moving base ref cannot prove a deleted earlier layer path", async () => {
    const fixture = await workflowFixture("iteration-multi-layer-moving-base", [], "iteration");
    setRowStatus(fixture.context, PLAN_ID, "Done");
    writeText(join(fixture.integrationPath, "layer-1.txt"), "layer one\n");
    runGit(["add", "-A"], fixture.integrationPath);
    runGit(["-c", "user.email=t@t", "-c", "user.name=t", "commit", "-q", "-m", "layer one"], fixture.integrationPath);
    writeText(join(fixture.integrationPath, "layer-2.txt"), "layer two\n");
    runGit(["add", "-A"], fixture.integrationPath);
    runGit(["-c", "user.email=t@t", "-c", "user.name=t", "commit", "-q", "-m", "layer two"], fixture.integrationPath);
    publishDeliveryRef(fixture);
    seedDeliveryHeadRef(fixture);
    // see skills/mstar-artifacts/references/plan-workflow-lifecycle-contract.md §4f — no pinned
    // base: branch.base is the moving ref `main`, which the landing has already swallowed, so
    // the range cannot be proven rather than collapsing to an empty pass.
    runGit(["-c", "user.email=t@t", "-c", "user.name=t", "merge", "-q", "--no-ff", "-m", "land the stack", DELIVERY_REF], fixture.repoRoot);
    runGit(["rm", "-q", "layer-1.txt"], fixture.repoRoot);
    runGit(["-c", "user.email=t@t", "-c", "user.name=t", "commit", "-q", "-m", "delete the first layer path"], fixture.repoRoot);
    runGit(["-c", "user.email=t@t", "-c", "user.name=t", "commit", "-q", "--allow-empty", "-m", "close successor"], fixture.integrationPath);
    publishDeliveryRef(fixture);

    const targetHead = headOf(fixture.repoRoot);
    const closed = await workflowMutation(fixture, "op-iteration-multi-layer-moving-base-close", {
      kind: "lifecycle",
      status: "completed",
      reason: "done",
    });
    expect(closed.data.workflows.some((workflow) => workflow.state.id === WORKFLOW_ID)).toBe(false);
    expectMergeUnverifiedWarning(closed, "main", targetHead);
  });

  test("an unresolvable base pin fails the terminal close", async () => {
    const fixture = await workflowFixture("iteration-pin-unresolved", [], "iteration");
    setRowStatus(fixture.context, PLAN_ID, "Done");
    writeText(join(fixture.integrationPath, "layer-1.txt"), "layer one\n");
    runGit(["add", "-A"], fixture.integrationPath);
    runGit(["-c", "user.email=t@t", "-c", "user.name=t", "commit", "-q", "-m", "layer one"], fixture.integrationPath);
    writeText(join(fixture.integrationPath, "layer-2.txt"), "layer two\n");
    runGit(["add", "-A"], fixture.integrationPath);
    runGit(["-c", "user.email=t@t", "-c", "user.name=t", "commit", "-q", "-m", "layer two"], fixture.integrationPath);
    publishDeliveryRef(fixture);
    seedDeliveryHeadRef(fixture);
    // see skills/mstar-artifacts/references/plan-workflow-lifecycle-contract.md §4f — a recorded
    // pin that cannot resolve is authoritative and fails closed, with the base name unusable too.
    const missingPin = "0".repeat(40);
    withRaw(fixture.context, (db) => {
      const row = db.prepare("select state_json from execution_workflows where workflow_id = ?").get(WORKFLOW_ID) as { state_json: string };
      const state = parsedJson(row.state_json);
      state.delivery = { ...(state.delivery as Record<string, unknown>), base_sha: missingPin };
      state.branch = { ...(state.branch as Record<string, unknown>), base: "no-such-base" };
      db.prepare("update execution_workflows set state_json = ? where workflow_id = ?").run(JSON.stringify(state), WORKFLOW_ID);
    });
    runGit(["-c", "user.email=t@t", "-c", "user.name=t", "commit", "-q", "--allow-empty", "-m", "close successor"], fixture.integrationPath);
    publishDeliveryRef(fixture);

    const before = await workflowFootprint(fixture.context);
    const refused = await refusalOf(() =>
      workflowMutation(fixture, "op-iteration-pin-unresolved-close", { kind: "lifecycle", status: "completed", reason: "done" }),
    );
    expect(refused.details.code).toBe("PHASE6_DELIVERY_MERGE_UNPROVEN");
    expect(JSON.stringify(refused.details)).toContain(missingPin);
    expect(await workflowFootprint(fixture.context)).toEqual(before);
  });

  test("an iteration close accepts a landing that sits exactly on the delivery/target fork", async () => {
    const fixture = await workflowFixture("iteration-fork-landing", [], "iteration");
    setRowStatus(fixture.context, PLAN_ID, "Done");
    // see skills/mstar-artifacts/references/plan-workflow-lifecycle-contract.md §4f — the target
    // lands the accepted content as a normal commit, and the delivery forks exactly there.
    writeText(join(fixture.repoRoot, "layer.txt"), "the landed layer\n");
    runGit(["add", "-A"], fixture.repoRoot);
    runGit(["-c", "user.email=t@t", "-c", "user.name=t", "commit", "-q", "-m", "land the layer"], fixture.repoRoot);
    const landed = headOf(fixture.repoRoot);
    runGit(["reset", "--hard", "main"], fixture.integrationPath);
    runGit(["-c", "user.email=t@t", "-c", "user.name=t", "commit", "-q", "--allow-empty", "-m", "accepted predecessor"], fixture.integrationPath);
    const accepted = publishDeliveryRef(fixture);
    seedDeliveryHeadRef(fixture);
    expect(gitStatus(["diff", "--quiet", accepted, landed], fixture.repoRoot)).toBe(0);
    // see skills/mstar-artifacts/references/plan-workflow-lifecycle-contract.md §4f — the target
    // then moves on, so the accepted snapshot IS the fork commit.
    writeText(join(fixture.repoRoot, "target.txt"), "target work\n");
    runGit(["add", "-A"], fixture.repoRoot);
    runGit(["-c", "user.email=t@t", "-c", "user.name=t", "commit", "-q", "-m", "target moves on"], fixture.repoRoot);
    expect(gitStatus(["diff", "--quiet", accepted, "main"], fixture.repoRoot)).toBe(1);
    const fork = execFileSync("git", ["merge-base", "main", accepted], { cwd: fixture.repoRoot, encoding: "utf8" }).trim();
    expect(fork).toBe(landed);

    const closed = await workflowMutation(fixture, "op-iteration-fork-landing-close", {
      kind: "lifecycle",
      status: "completed",
      reason: "the accepted snapshot landed at the fork",
    });
    expect(closed.data.workflows.some((workflow) => workflow.state.id === WORKFLOW_ID)).toBe(false);
  });

  test("an iteration close warns on an unrelated side branch whose tree equals the target", async () => {
    const fixture = await workflowFixture("iteration-reconcile-side", [], "iteration");
    setRowStatus(fixture.context, PLAN_ID, "Done");
    writeText(join(fixture.integrationPath, "layer.txt"), "the delivered layer\n");
    runGit(["add", "-A"], fixture.integrationPath);
    runGit(["-c", "user.email=t@t", "-c", "user.name=t", "commit", "-q", "-m", "layer one"], fixture.integrationPath);
    const accepted = publishDeliveryRef(fixture);
    seedDeliveryHeadRef(fixture);
    // see skills/mstar-artifacts/references/plan-workflow-lifecycle-contract.md §4f — a
    // same-tree successor alone is not landing: the target gains that tree through
    // an unrelated side branch, so the accepted snapshot never appears on its
    // first-parent history.
    writeText(join(fixture.integrationPath, "other.txt"), "other content\n");
    runGit(["add", "-A"], fixture.integrationPath);
    runGit(["-c", "user.email=t@t", "-c", "user.name=t", "commit", "-q", "-m", "same-tree successor"], fixture.integrationPath);
    const tip = publishDeliveryRef(fixture);
    const side = execFileSync(
      "git",
      ["-c", "user.email=t@t", "-c", "user.name=t", "commit-tree", `${tip}^{tree}`, "-p", "main", "-m", "side snapshot"],
      { cwd: fixture.repoRoot, encoding: "utf8" },
    ).trim();
    runGit(["-c", "user.email=t@t", "-c", "user.name=t", "merge", "--no-ff", "-q", "-m", "merge side snapshot", side], fixture.repoRoot);
    expect(gitStatus(["diff", "--quiet", tip, "main"], fixture.repoRoot)).toBe(0);
    expect(gitStatus(["merge-base", "--is-ancestor", "main", tip], fixture.repoRoot)).toBe(1);
    expect(gitStatus(["merge-base", "--is-ancestor", accepted, "main"], fixture.repoRoot)).toBe(1);

    const targetHead = headOf(fixture.repoRoot);
    const closed = await workflowMutation(fixture, "op-iteration-reconcile-side-close", {
      kind: "lifecycle",
      status: "completed",
      reason: "done",
    });
    expect(closed.data.workflows.some((workflow) => workflow.state.id === WORKFLOW_ID)).toBe(false);
    expectMergeUnverifiedWarning(closed, "main", targetHead, [
      "no non-merge commit on main's first-parent line after the fork carries the same tree",
    ]);
  });

  test("an iteration close warns on a reconciliation merge that drops the accepted delivery content", async () => {
    const fixture = await workflowFixture("iteration-reconcile-dropped", [], "iteration");
    setRowStatus(fixture.context, PLAN_ID, "Done");
    writeText(join(fixture.integrationPath, "layer.txt"), "the delivered layer\n");
    runGit(["add", "-A"], fixture.integrationPath);
    runGit(["-c", "user.email=t@t", "-c", "user.name=t", "commit", "-q", "-m", "layer one"], fixture.integrationPath);
    const accepted = publishDeliveryRef(fixture);
    seedDeliveryHeadRef(fixture);
    // see skills/mstar-artifacts/references/plan-workflow-lifecycle-contract.md §4f —
    // the target never received the delivery; it only moved on with its own file.
    writeText(join(fixture.repoRoot, "target.txt"), "target work\n");
    runGit(["add", "-A"], fixture.repoRoot);
    runGit(["-c", "user.email=t@t", "-c", "user.name=t", "commit", "-q", "-m", "target work"], fixture.repoRoot);
    // see skills/mstar-artifacts/references/plan-workflow-lifecycle-contract.md §4f — the delivery line
    // reconciles that target and resolves by DROPPING the delivered file, so the tip tree equals the target's tree.
    runGit(["-c", "user.email=t@t", "-c", "user.name=t", "merge", "-q", "--no-ff", "--no-commit", "main"], fixture.integrationPath);
    runGit(["rm", "-q", "-f", "layer.txt"], fixture.integrationPath);
    runGit(["-c", "user.email=t@t", "-c", "user.name=t", "commit", "-q", "-m", "reconcile by dropping the delivery"], fixture.integrationPath);
    const reconciled = publishDeliveryRef(fixture);
    expect(gitStatus(["merge-base", "--is-ancestor", "main", reconciled], fixture.repoRoot)).toBe(0);
    expect(gitStatus(["diff", "--quiet", reconciled, "main"], fixture.repoRoot)).toBe(0);
    expect(gitStatus(["merge-base", "--is-ancestor", accepted, reconciled], fixture.repoRoot)).toBe(0);

    const targetHead = headOf(fixture.repoRoot);
    const closed = await workflowMutation(fixture, "op-iteration-reconcile-dropped-close", {
      kind: "lifecycle",
      status: "completed",
      reason: "done",
    });
    expect(closed.data.workflows.some((workflow) => workflow.state.id === WORKFLOW_ID)).toBe(false);
    expectMergeUnverifiedWarning(closed, "main", targetHead, ["the accepted delivery content is not carried by main"]);
  });

  test("an iteration close warns on a pre-fork target tree that equals the accepted tree", async () => {
    const fixture = await workflowFixture("iteration-reconcile-prefork-tree", [], "iteration");
    setRowStatus(fixture.context, PLAN_ID, "Done");
    // see skills/mstar-artifacts/references/plan-workflow-lifecycle-contract.md §4f — the
    // target once carried the accepted tree, then dropped it before the delivery forked.
    writeText(join(fixture.repoRoot, "shared.txt"), "shared content\n");
    runGit(["add", "-A"], fixture.repoRoot);
    runGit(["-c", "user.email=t@t", "-c", "user.name=t", "commit", "-q", "-m", "target once carried the shared tree"], fixture.repoRoot);
    runGit(["rm", "-q", "shared.txt"], fixture.repoRoot);
    runGit(["-c", "user.email=t@t", "-c", "user.name=t", "commit", "-q", "-m", "target dropped the shared tree"], fixture.repoRoot);
    // see skills/mstar-artifacts/references/plan-workflow-lifecycle-contract.md §4f — the delivery
    // forks AFTER that drop and adds the same content on its own line.
    runGit(["reset", "--hard", "main"], fixture.integrationPath);
    writeText(join(fixture.integrationPath, "shared.txt"), "shared content\n");
    runGit(["add", "-A"], fixture.integrationPath);
    runGit(["-c", "user.email=t@t", "-c", "user.name=t", "commit", "-q", "-m", "accepted layer"], fixture.integrationPath);
    const accepted = publishDeliveryRef(fixture);
    seedDeliveryHeadRef(fixture);
    writeText(join(fixture.repoRoot, "target.txt"), "target work\n");
    runGit(["add", "-A"], fixture.repoRoot);
    runGit(["-c", "user.email=t@t", "-c", "user.name=t", "commit", "-q", "-m", "target work after the fork"], fixture.repoRoot);
    // see skills/mstar-artifacts/references/plan-workflow-lifecycle-contract.md §4f — reconciliation
    // drops the delivered file, so the tip tree equals the target's.
    runGit(["-c", "user.email=t@t", "-c", "user.name=t", "merge", "-q", "--no-ff", "--no-commit", "main"], fixture.integrationPath);
    runGit(["rm", "-q", "-f", "shared.txt"], fixture.integrationPath);
    runGit(["-c", "user.email=t@t", "-c", "user.name=t", "commit", "-q", "-m", "reconcile by dropping the delivery"], fixture.integrationPath);
    const reconciled = publishDeliveryRef(fixture);
    expect(gitStatus(["merge-base", "--is-ancestor", "main", reconciled], fixture.repoRoot)).toBe(0);
    expect(gitStatus(["diff", "--quiet", reconciled, "main"], fixture.repoRoot)).toBe(0);

    // see skills/mstar-artifacts/references/plan-workflow-lifecycle-contract.md §4f — the untouched
    // PRE-fork target tree DOES equal the accepted tree; only the accepted/target fork bound keeps
    // it from standing in for a landing.
    const acceptedTree = execFileSync("git", ["rev-parse", `${accepted}^{tree}`], { cwd: fixture.repoRoot, encoding: "utf8" }).trim();
    const carried = execFileSync("git", ["log", "--first-parent", "--format=%T", "main"], { cwd: fixture.repoRoot, encoding: "utf8" }).trim().split("\n");
    expect(carried).toContain(acceptedTree);
    const acceptedFork = execFileSync("git", ["merge-base", "main", accepted], { cwd: fixture.repoRoot, encoding: "utf8" }).trim();
    const afterFork = execFileSync("git", ["log", "--first-parent", "--format=%T", `${acceptedFork}..main`], { cwd: fixture.repoRoot, encoding: "utf8" }).trim().split("\n");
    expect(afterFork).not.toContain(acceptedTree);

    const targetHead = headOf(fixture.repoRoot);
    const closed = await workflowMutation(fixture, "op-iteration-prefork-tree-close", {
      kind: "lifecycle",
      status: "completed",
      reason: "done",
    });
    expect(closed.data.workflows.some((workflow) => workflow.state.id === WORKFLOW_ID)).toBe(false);
    expectMergeUnverifiedWarning(closed, "main", targetHead, ["the accepted delivery content is not carried by main"]);
  });

  test("an iteration close warns on a same-tree fork reachable only through a side branch", async () => {
    const fixture = await workflowFixture("iteration-fork-side-parent", [], "iteration");
    setRowStatus(fixture.context, PLAN_ID, "Done");
    writeText(join(fixture.integrationPath, "layer.txt"), "the landed layer\n");
    runGit(["add", "-A"], fixture.integrationPath);
    runGit(["-c", "user.email=t@t", "-c", "user.name=t", "commit", "-q", "-m", "layer one"], fixture.integrationPath);
    const sideTip = headOf(fixture.integrationPath);
    // see skills/mstar-artifacts/references/plan-workflow-lifecycle-contract.md §4f — the target
    // lands it through a merge, so it is reachable but never on the first-parent line.
    runGit(["-c", "user.email=t@t", "-c", "user.name=t", "merge", "-q", "--no-ff", "-m", "merge the side layer", sideTip], fixture.repoRoot);
    writeText(join(fixture.repoRoot, "target.txt"), "target work\n");
    runGit(["add", "-A"], fixture.repoRoot);
    runGit(["-c", "user.email=t@t", "-c", "user.name=t", "commit", "-q", "-m", "target moves on"], fixture.repoRoot);
    // see skills/mstar-artifacts/references/plan-workflow-lifecycle-contract.md §4f — the delivery
    // forks at that side commit and records a same-tree predecessor.
    runGit(["-c", "user.email=t@t", "-c", "user.name=t", "commit", "-q", "--allow-empty", "-m", "accepted predecessor"], fixture.integrationPath);
    publishDeliveryRef(fixture);
    seedDeliveryHeadRef(fixture);
    const firstParent = execFileSync("git", ["rev-list", "--first-parent", "main"], { cwd: fixture.repoRoot, encoding: "utf8" }).trim().split("\n");
    expect(firstParent).not.toContain(sideTip);
    expect(gitStatus(["merge-base", "--is-ancestor", sideTip, "main"], fixture.repoRoot)).toBe(0);

    const targetHead = headOf(fixture.repoRoot);
    const closed = await workflowMutation(fixture, "op-iteration-fork-side-close", {
      kind: "lifecycle",
      status: "completed",
      reason: "done",
    });
    expect(closed.data.workflows.some((workflow) => workflow.state.id === WORKFLOW_ID)).toBe(false);
    expectMergeUnverifiedWarning(closed, "main", targetHead, [
      "no non-merge commit on main's first-parent line after the fork carries the same tree",
    ]);
  });

  test("a recorded close delta warns on a reconciliation that drops a delivered path", async () => {
    const fixture = await workflowFixture("iteration-delta-dropped", [], "iteration");
    setRowStatus(fixture.context, PLAN_ID, "Done");
    writeText(join(fixture.integrationPath, "layer.txt"), "the delivered layer\n");
    runGit(["add", "-A"], fixture.integrationPath);
    runGit(["-c", "user.email=t@t", "-c", "user.name=t", "commit", "-q", "-m", "layer one"], fixture.integrationPath);
    const accepted = publishDeliveryRef(fixture);
    seedDeliveryHeadRef(fixture);
    writeText(join(fixture.repoRoot, "target.txt"), "target work\n");
    runGit(["add", "-A"], fixture.repoRoot);
    runGit(["-c", "user.email=t@t", "-c", "user.name=t", "commit", "-q", "-m", "target work"], fixture.repoRoot);
    // see skills/mstar-artifacts/references/plan-workflow-lifecycle-contract.md §4f — the recorded
    // successor reconciles that target and DROPS the delivered path, so its tree equals the
    // target's tree.
    runGit(["-c", "user.email=t@t", "-c", "user.name=t", "merge", "-q", "--no-ff", "--no-commit", "main"], fixture.integrationPath);
    runGit(["rm", "-q", "-f", "layer.txt"], fixture.integrationPath);
    runGit(["-c", "user.email=t@t", "-c", "user.name=t", "commit", "-q", "-m", "reconcile by dropping the delivered path"], fixture.integrationPath);
    const successor = headOf(fixture.integrationPath);
    const closeRef = `iteration-stack/${WORKFLOW_ID}/s2`;
    runGit(["update-ref", `refs/heads/${closeRef}`, successor], fixture.repoRoot);
    const recorded = await workflowMutation(fixture, "op-delta-dropped-record", {
      kind: "delivery",
      delivery: { delivery_close: { base_sha: accepted, result_sha: successor, layer_ref: closeRef } },
    });
    const stored = (recorded.data.workflows[0]!.state as unknown as Record<string, unknown>).delivery as Record<string, unknown>;
    expect(stored.accepted_floor).toEqual({ head_ref: DELIVERY_REF, head_sha: accepted });
    expect(gitStatus(["diff", "--quiet", successor, "main"], fixture.repoRoot)).toBe(0);
    expect(gitStatus(["merge-base", "--is-ancestor", "main", successor], fixture.repoRoot)).toBe(0);

    const targetHead = headOf(fixture.repoRoot);
    const closed = await workflowMutation(fixture, "op-delta-dropped-close", {
      kind: "lifecycle",
      status: "completed",
      reason: "done",
    });
    expect(closed.data.workflows.some((workflow) => workflow.state.id === WORKFLOW_ID)).toBe(false);
    expectMergeUnverifiedWarning(closed, "main", targetHead, ["the accepted delivery content is not carried by main"]);
  });

  test("a recorded close delta warns on a pre-fork old tree", async () => {
    const fixture = await workflowFixture("iteration-delta-prefork", [], "iteration");
    setRowStatus(fixture.context, PLAN_ID, "Done");
    writeText(join(fixture.repoRoot, "shared.txt"), "shared content\n");
    runGit(["add", "-A"], fixture.repoRoot);
    runGit(["-c", "user.email=t@t", "-c", "user.name=t", "commit", "-q", "-m", "target once carried the shared tree"], fixture.repoRoot);
    runGit(["rm", "-q", "shared.txt"], fixture.repoRoot);
    runGit(["-c", "user.email=t@t", "-c", "user.name=t", "commit", "-q", "-m", "target dropped the shared tree"], fixture.repoRoot);
    runGit(["reset", "--hard", "main"], fixture.integrationPath);
    writeText(join(fixture.integrationPath, "shared.txt"), "shared content\n");
    runGit(["add", "-A"], fixture.integrationPath);
    runGit(["-c", "user.email=t@t", "-c", "user.name=t", "commit", "-q", "-m", "accepted layer"], fixture.integrationPath);
    const accepted = publishDeliveryRef(fixture);
    seedDeliveryHeadRef(fixture);
    // see skills/mstar-artifacts/references/plan-workflow-lifecycle-contract.md §4f — the close
    // delta preserves the pre-delta accepted floor.
    runGit(["-c", "user.email=t@t", "-c", "user.name=t", "commit", "-q", "--allow-empty", "-m", "close successor"], fixture.integrationPath);
    const closeRef = `iteration-stack/${WORKFLOW_ID}/s2`;
    const successor = publishDeliveryRef(fixture, closeRef);
    await workflowMutation(fixture, "op-delta-prefork-record", {
      kind: "delivery",
      delivery: { delivery_close: { base_sha: accepted, result_sha: successor, layer_ref: closeRef } },
    });
    writeText(join(fixture.repoRoot, "target.txt"), "target work\n");
    runGit(["add", "-A"], fixture.repoRoot);
    runGit(["-c", "user.email=t@t", "-c", "user.name=t", "commit", "-q", "-m", "target moves on after the fork"], fixture.repoRoot);
    const acceptedTree = execFileSync("git", ["rev-parse", `${accepted}^{tree}`], { cwd: fixture.repoRoot, encoding: "utf8" }).trim();
    const carried = execFileSync("git", ["log", "--first-parent", "--format=%T", "main"], { cwd: fixture.repoRoot, encoding: "utf8" }).trim().split("\n");
    expect(carried).toContain(acceptedTree);

    const targetHead = headOf(fixture.repoRoot);
    const closed = await workflowMutation(fixture, "op-delta-prefork-close", {
      kind: "lifecycle",
      status: "completed",
      reason: "done",
    });
    expect(closed.data.workflows.some((workflow) => workflow.state.id === WORKFLOW_ID)).toBe(false);
    expectMergeUnverifiedWarning(closed, "main", targetHead);
  });

  test("a recorded floor without its head_sha fails the terminal close instead of falling back", async () => {
    const fixture = await workflowFixture("iteration-floor-malformed", [], "iteration");
    setRowStatus(fixture.context, PLAN_ID, "Done");
    seedDeliveryHeadRef(fixture);
    // see skills/mstar-artifacts/references/plan-workflow-lifecycle-contract.md §4f — a floor
    // that exists without a head_sha is authoritative for the proof and never falls
    // back to the successor head.
    withRaw(fixture.context, (db) => {
      const row = db.prepare("select state_json from execution_workflows where workflow_id = ?").get(WORKFLOW_ID) as { state_json: string };
      const state = parsedJson(row.state_json);
      const delivery = state.delivery as Record<string, unknown>;
      state.delivery = { ...delivery, accepted_floor: { head_ref: DELIVERY_REF } };
      db.prepare("update execution_workflows set state_json = ? where workflow_id = ?").run(JSON.stringify(state), WORKFLOW_ID);
    });

    const before = await workflowFootprint(fixture.context);
    const refused = await refusalOf(() =>
      workflowMutation(fixture, "op-floor-malformed-close", { kind: "lifecycle", status: "completed", reason: "done" }),
    );
    expect(refused.details.code).toBe("PHASE6_DELIVERY_MERGE_UNPROVEN");
    expect(await workflowFootprint(fixture.context)).toEqual(before);
  });

  test("an iteration close warns on a target commit with a different tree", async () => {
    const fixture = await workflowFixture("iteration-squash-mismatch", [], "iteration");
    setRowStatus(fixture.context, PLAN_ID, "Done");
    seedDeliveryHeadRef(fixture);
    writeText(join(fixture.integrationPath, "layer.txt"), "the delivered layer\n");
    runGit(["add", "-A"], fixture.integrationPath);
    runGit(["-c", "user.email=t@t", "-c", "user.name=t", "commit", "-q", "-m", "layer one"], fixture.integrationPath);
    publishDeliveryRef(fixture);
    writeText(join(fixture.repoRoot, "unrelated.txt"), "different target content\n");
    runGit(["add", "-A"], fixture.repoRoot);
    runGit(["-c", "user.email=t@t", "-c", "user.name=t", "commit", "-q", "-m", "different content"], fixture.repoRoot);
    const targetHead = headOf(fixture.repoRoot);
    const closed = await workflowMutation(fixture, "op-iteration-mismatch-close", {
      kind: "lifecycle",
      status: "completed",
      reason: "done",
    });
    expect(closed.data.workflows.some((workflow) => workflow.state.id === WORKFLOW_ID)).toBe(false);
    expectMergeUnverifiedWarning(closed, "main", targetHead, [
      "no non-merge commit on main's first-parent line after the fork carries the same tree",
    ]);
  });

  test("an iteration close warns on an old side-branch tree outside the fork ancestry", async () => {
    const fixture = await workflowFixture("iteration-squash-old-side-tree", [], "iteration");
    setRowStatus(fixture.context, PLAN_ID, "Done");
    const root = headOf(fixture.repoRoot);
    writeText(join(fixture.repoRoot, "base.txt"), "base\n");
    runGit(["add", "base.txt"], fixture.repoRoot);
    runGit(["-c", "user.email=t@t", "-c", "user.name=t", "commit", "-q", "-m", "delivery fork"], fixture.repoRoot);
    // see skills/mstar-artifacts/references/plan-workflow-lifecycle-contract.md §4f — the
    // delivery line forks here and carries the layer a provider would squash.
    runGit(["reset", "--hard", "main"], fixture.integrationPath);
    writeText(join(fixture.integrationPath, "layer.txt"), "the delivered layer\n");
    runGit(["add", "layer.txt"], fixture.integrationPath);
    runGit(["-c", "user.email=t@t", "-c", "user.name=t", "commit", "-q", "-m", "layer one"], fixture.integrationPath);
    const tip = publishDeliveryRef(fixture);
    seedDeliveryHeadRef(fixture);
    // see skills/mstar-artifacts/references/plan-workflow-lifecycle-contract.md §4f — an older
    // side branch that never descended from the fork carries the delivery tip's exact tree; it
    // lands and is reverted, so the target ends without that content while `fork..target` still
    // names its commit.
    const side = execFileSync(
      "git",
      ["-c", "user.email=t@t", "-c", "user.name=t", "commit-tree", `${tip}^{tree}`, "-p", root, "-m", "old side branch"],
      { cwd: fixture.repoRoot, encoding: "utf8" },
    ).trim();
    runGit(["-c", "user.email=t@t", "-c", "user.name=t", "merge", "--no-ff", "-q", "-m", "merge old side branch", side], fixture.repoRoot);
    const landed = headOf(fixture.repoRoot);
    runGit(["-c", "user.email=t@t", "-c", "user.name=t", "revert", "-m", "1", "--no-edit", landed], fixture.repoRoot);
    expect(gitStatus(["diff", "--quiet", tip, "main"], fixture.repoRoot)).toBe(1);

    const targetHead = headOf(fixture.repoRoot);
    const closed = await workflowMutation(fixture, "op-iteration-old-side-close", {
      kind: "lifecycle",
      status: "completed",
      reason: "done",
    });
    expect(closed.data.workflows.some((workflow) => workflow.state.id === WORKFLOW_ID)).toBe(false);
    expectMergeUnverifiedWarning(closed, "main", targetHead, [
      "no non-merge commit on main's first-parent line after the fork carries the same tree",
    ]);
  });

  test("an iteration close warns on a side-branch tree forked after the delivery fork", async () => {
    const fixture = await workflowFixture("iteration-squash-post-fork-side-tree", [], "iteration");
    setRowStatus(fixture.context, PLAN_ID, "Done");
    writeText(join(fixture.repoRoot, "base.txt"), "base\n");
    runGit(["add", "base.txt"], fixture.repoRoot);
    runGit(["-c", "user.email=t@t", "-c", "user.name=t", "commit", "-q", "-m", "delivery fork"], fixture.repoRoot);
    runGit(["reset", "--hard", "main"], fixture.integrationPath);
    writeText(join(fixture.integrationPath, "layer.txt"), "the delivered layer\n");
    runGit(["add", "layer.txt"], fixture.integrationPath);
    runGit(["-c", "user.email=t@t", "-c", "user.name=t", "commit", "-q", "-m", "layer one"], fixture.integrationPath);
    const tip = publishDeliveryRef(fixture);
    seedDeliveryHeadRef(fixture);
    writeText(join(fixture.repoRoot, "main.txt"), "target work\n");
    runGit(["add", "main.txt"], fixture.repoRoot);
    runGit(["-c", "user.email=t@t", "-c", "user.name=t", "commit", "-q", "-m", "target work after the fork"], fixture.repoRoot);
    const mainline = headOf(fixture.repoRoot);
    // see skills/mstar-artifacts/references/plan-workflow-lifecycle-contract.md §4f — a side
    // branch forked after the delivery fork carries the tip's exact tree, then lands and is
    // reverted: it sits on the ancestry path but never on the target's first-parent line.
    const side = execFileSync(
      "git",
      ["-c", "user.email=t@t", "-c", "user.name=t", "commit-tree", `${tip}^{tree}`, "-p", mainline, "-m", "side snapshot"],
      { cwd: fixture.repoRoot, encoding: "utf8" },
    ).trim();
    runGit(["-c", "user.email=t@t", "-c", "user.name=t", "merge", "--no-ff", "-q", "-m", "merge side snapshot", side], fixture.repoRoot);
    const landed = headOf(fixture.repoRoot);
    runGit(["-c", "user.email=t@t", "-c", "user.name=t", "revert", "-m", "1", "--no-edit", landed], fixture.repoRoot);
    expect(gitStatus(["diff", "--quiet", tip, "main"], fixture.repoRoot)).toBe(1);

    const targetHead = headOf(fixture.repoRoot);
    const closed = await workflowMutation(fixture, "op-iteration-post-fork-side-close", {
      kind: "lifecycle",
      status: "completed",
      reason: "done",
    });
    expect(closed.data.workflows.some((workflow) => workflow.state.id === WORKFLOW_ID)).toBe(false);
    expectMergeUnverifiedWarning(closed, "main", targetHead, [
      "no non-merge commit on main's first-parent line after the fork carries the same tree",
    ]);
  });

  test("an iteration close reports unreadable delivery ancestry instead of a rewind", async () => {
    const fixture = await workflowFixture("iteration-squash-unreadable-delivery", [], "iteration");
    setRowStatus(fixture.context, PLAN_ID, "Done");
    writeText(join(fixture.integrationPath, "layer-1.txt"), "layer one\n");
    runGit(["add", "layer-1.txt"], fixture.integrationPath);
    runGit(["-c", "user.email=t@t", "-c", "user.name=t", "commit", "-q", "-m", "layer one"], fixture.integrationPath);
    publishDeliveryRef(fixture);
    seedDeliveryHeadRef(fixture);
    writeText(join(fixture.integrationPath, "layer-2.txt"), "layer two\n");
    runGit(["add", "layer-2.txt"], fixture.integrationPath);
    runGit(["-c", "user.email=t@t", "-c", "user.name=t", "commit", "-q", "-m", "layer two"], fixture.integrationPath);
    const broken = headOf(fixture.integrationPath);
    writeText(join(fixture.integrationPath, "layer-3.txt"), "layer three\n");
    runGit(["add", "layer-3.txt"], fixture.integrationPath);
    runGit(["-c", "user.email=t@t", "-c", "user.name=t", "commit", "-q", "-m", "layer three"], fixture.integrationPath);
    publishDeliveryRef(fixture);
    // see skills/mstar-artifacts/references/plan-workflow-lifecycle-contract.md §4f — the delivery
    // history between the accepted layer and the tip is unreadable, so Git cannot answer whether the
    // tip still contains the accepted result; the close must not report a proven rewind.
    rmSync(join(fixture.repoRoot, ".git", "objects", broken.slice(0, 2), broken.slice(2)));

    const before = await workflowFootprint(fixture.context);
    const refused = await refusalOf(() =>
      workflowMutation(fixture, "op-iteration-unreadable-delivery-close", { kind: "lifecycle", status: "completed", reason: "done" }),
    );
    expect(refused.details.code).toBe("PHASE6_DELIVERY_MERGE_UNPROVEN");
    const stated = JSON.stringify(refused.details);
    expect(stated).toContain("could not read the delivery line");
    expect(stated).toContain("whether the tip still contains the accepted layer is unknown");
    expect(stated).not.toContain("head ref was rewound");
    expect(await workflowFootprint(fixture.context)).toEqual(before);
  });

  test("an iteration close reports unreadable history instead of missing content", async () => {
    const fixture = await workflowFixture("iteration-squash-unreadable-history", [], "iteration");
    setRowStatus(fixture.context, PLAN_ID, "Done");
    writeText(join(fixture.repoRoot, "base.txt"), "base\n");
    runGit(["add", "base.txt"], fixture.repoRoot);
    runGit(["-c", "user.email=t@t", "-c", "user.name=t", "commit", "-q", "-m", "delivery fork"], fixture.repoRoot);
    runGit(["reset", "--hard", "main"], fixture.integrationPath);
    writeText(join(fixture.integrationPath, "layer.txt"), "the delivered layer\n");
    runGit(["add", "layer.txt"], fixture.integrationPath);
    runGit(["-c", "user.email=t@t", "-c", "user.name=t", "commit", "-q", "-m", "layer one"], fixture.integrationPath);
    publishDeliveryRef(fixture);
    seedDeliveryHeadRef(fixture);
    commitMain(fixture, "target work after the fork");
    const walk = headOf(fixture.repoRoot);
    commitMain(fixture, "more target work");
    // see skills/mstar-artifacts/references/plan-workflow-lifecycle-contract.md §4f — the checkout
    // lost a commit on the target's walk, so the proof cannot read history and must not blame the content.
    rmSync(join(fixture.repoRoot, ".git", "objects", walk.slice(0, 2), walk.slice(2)));

    const before = await workflowFootprint(fixture.context);
    const refused = await refusalOf(() =>
      workflowMutation(fixture, "op-iteration-unreadable-close", { kind: "lifecycle", status: "completed", reason: "done" }),
    );
    expect(refused.details.code).toBe("PHASE6_DELIVERY_MERGE_UNPROVEN");
    const stated = JSON.stringify(refused.details);
    expect(stated).toContain("could not be read in");
    expect(stated).not.toContain("no non-merge commit on main's first-parent line after the fork carries the same tree");
    expect(await workflowFootprint(fixture.context)).toEqual(before);
  });

  test("an iteration close hard-refuses when accepted content range is unreadable", async () => {
    const fixture = await workflowFixture("iteration-unreadable-accepted-range", [], "iteration");
    setRowStatus(fixture.context, PLAN_ID, "Done");
    writeText(join(fixture.integrationPath, "layer.txt"), "the delivered layer\n");
    runGit(["add", "layer.txt"], fixture.integrationPath);
    runGit(["-c", "user.email=t@t", "-c", "user.name=t", "commit", "-q", "-m", "layer one"], fixture.integrationPath);
    const accepted = publishDeliveryRef(fixture);
    seedDeliveryHeadRef(fixture);
    const emptyTree = execFileSync("git", ["mktree"], { cwd: fixture.repoRoot, input: "", encoding: "utf8" }).trim();
    const orphanBase = execFileSync(
      "git",
      ["-c", "user.email=t@t", "-c", "user.name=t", "commit-tree", emptyTree, "-m", "unrelated pinned base"],
      { cwd: fixture.repoRoot, encoding: "utf8" },
    ).trim();
    withRaw(fixture.context, (db) => {
      const row = db.prepare("select state_json from execution_workflows where workflow_id = ?").get(WORKFLOW_ID) as { state_json: string };
      const state = parsedJson(row.state_json);
      state.delivery = { ...(state.delivery as Record<string, unknown>), base_sha: orphanBase };
      db.prepare("update execution_workflows set state_json = ? where workflow_id = ?").run(JSON.stringify(state), WORKFLOW_ID);
    });
    commitMain(fixture, "target work");
    runGit(["-c", "user.email=t@t", "-c", "user.name=t", "merge", "-q", "--no-ff", "--no-commit", "main"], fixture.integrationPath);
    runGit(["rm", "-q", "-f", "layer.txt"], fixture.integrationPath);
    runGit(["-c", "user.email=t@t", "-c", "user.name=t", "commit", "-q", "-m", "reconcile matching target tree"], fixture.integrationPath);
    publishDeliveryRef(fixture);
    expect(gitStatus(["merge-base", "--is-ancestor", accepted, headOf(fixture.integrationPath)], fixture.repoRoot)).toBe(0);

    const before = await workflowFootprint(fixture.context);
    const refused = await refusalOf(() =>
      workflowMutation(fixture, "op-iteration-unreadable-range-close", { kind: "lifecycle", status: "completed", reason: "done" }),
    );
    expect(refused.code).toBe("coordination.invalid-transition");
    expect(refused.details.code).toBe("PHASE6_DELIVERY_MERGE_UNPROVEN");
    const stated = JSON.stringify(refused.details);
    expect(stated).toContain("could not read the accepted delivery range");
    expect(stated).not.toContain("were dropped");
    expect(await workflowFootprint(fixture.context)).toEqual(before);
  });

  test("a qualified refs/heads/ target anchor still resolves for the close proof", async () => {
    // see skills/mstar-artifacts/references/plan-workflow-lifecycle-contract.md
    // §4f — registration preserves the anchor string it is handed and the
    // proof composes `refs/heads/<target>` itself, so a recorded
    // `refs/heads/main` must name `main`, never `refs/heads/refs/heads/main`.
    const fixture = await workflowFixture("iteration-qualified-target", [], "iteration");
    setRowStatus(fixture.context, PLAN_ID, "Done");
    seedDeliveryHeadRef(fixture);
    const anchored = await workflowMutation(fixture, "op-qualified-anchor", {
      kind: "delivery-anchors",
      branch: { target: "refs/heads/main" },
      reason: "the target was recorded in its qualified ref form",
    });
    expect(anchored.replayed).toBe(false);
    const closed = await workflowMutation(fixture, "op-qualified-close", {
      kind: "lifecycle",
      status: "completed",
      reason: "the qualified target resolved",
    });
    expect(closed.data.workflows.some((workflow) => workflow.state.id === WORKFLOW_ID)).toBe(false);
  });

  test("a nested refs/heads/ branch name normalizes exactly once, so an unrelated branch cannot satisfy the proof", async () => {
    // see skills/mstar-artifacts/references/plan-workflow-lifecycle-contract.md
    // §4f — the close route strips the qualified record prefix ONCE; the ref
    // resolution must not strip again, or a branch literally named
    // `refs/heads/release` (ref refs/heads/refs/heads/release) collapses onto
    // the unrelated branch `release`, and a chain that landed only there
    // would close an iteration whose recorded target never received it.
    const fixture = await workflowFixture("iteration-nested-qualified-target", [], "iteration");
    setRowStatus(fixture.context, PLAN_ID, "Done");
    seedDeliveryHeadRef(fixture);
    // see skills/mstar-artifacts/references/plan-workflow-lifecycle-contract.md
    // §4f — both branches exist at the init commit, with divergent ancestry ahead.
    runGit(["branch", "release"], fixture.repoRoot);
    runGit(["branch", "refs/heads/release"], fixture.repoRoot);
    // see skills/mstar-artifacts/references/plan-workflow-lifecycle-contract.md
    // §4f — the chain advances past the target: one landed layer on the delivery line.
    writeText(join(fixture.integrationPath, "layer.txt"), "a landed layer the target never received\n");
    runGit(["add", "-A"], fixture.integrationPath);
    runGit(["-c", "user.email=t@t", "-c", "user.name=t", "commit", "-q", "-m", "layer one"], fixture.integrationPath);
    const tip = publishDeliveryRef(fixture);
    // see skills/mstar-artifacts/references/plan-workflow-lifecycle-contract.md
    // §4f — the chain lands on the unrelated branch `release` ONLY (fast-forward);
    // the recorded target `refs/heads/release` stays at the init commit.
    runGit(["worktree", "add", "-q", join(fixture.repoRoot, "wt-release"), "release"], fixture.repoRoot);
    runGit(["merge", "-q", "--ff-only", DELIVERY_REF], join(fixture.repoRoot, "wt-release"));
    await workflowMutation(fixture, "op-nested-anchor", {
      kind: "delivery-anchors",
      branch: { target: "refs/heads/refs/heads/release" },
      reason: "the target branch is literally named refs/heads/release",
    });
    // see skills/mstar-artifacts/references/plan-workflow-lifecycle-contract.md
    // §4f — landing on `release` alone must NOT satisfy the proof: the recorded
    // target is the nested branch, and only a double strip would read it.
    const targetHead = execFileSync("git", ["rev-parse", "refs/heads/refs/heads/release"], { cwd: fixture.repoRoot, encoding: "utf8" }).trim();
    const precheck = verifyDeliveryEvidence(await readWorkflowSnapshot(fixture));
    expect(precheck.violations).toEqual([]);
    expectMergeUnverifiedWarning({ recovery: { warnings: precheck.warnings } }, "refs/heads/release", targetHead, [
      `the delivery line ${DELIVERY_REF} tip ${tip} is not on refs/heads/release`,
    ]);
    expect(precheck.warnings[0]!.message).not.toContain("is not on release");
    // see skills/mstar-artifacts/references/plan-workflow-lifecycle-contract.md
    // §4f — when the chain reaches the recorded nested branch too, the close proves
    // itself against THAT ref with no warning.
    runGit(["update-ref", "refs/heads/refs/heads/release", tip], fixture.repoRoot);
    const closed = await workflowMutation(fixture, "op-nested-proven-close", {
      kind: "lifecycle",
      status: "completed",
      reason: "the chain landed on the recorded nested target",
    });
    expect(closed.data.workflows.some((workflow) => workflow.state.id === WORKFLOW_ID)).toBe(false);
    expectNoMergeUnverifiedWarning(closed);
  });


  test("an iteration whose delivery line never advanced still closes", async () => {
    // see skills/mstar-artifacts/references/plan-workflow-lifecycle-contract.md §4f —
    // the fixture starts the integration branch at the target tip, so the
    // proof is one ancestry read that succeeds.
    const fixture = await workflowFixture("iteration-already-landed", [], "iteration");
    setRowStatus(fixture.context, PLAN_ID, "Done");
    seedDeliveryHeadRef(fixture);
    const closed = await workflowMutation(fixture, "op-iteration-landed-close", {
      kind: "lifecycle",
      status: "completed",
      reason: "nothing to land",
    });
    expect(closed.data.workflows.some((workflow) => workflow.state.id === WORKFLOW_ID)).toBe(false);
  });

  test("a landed iteration closes on its recorded integration checkout once the plan worktrees are cleaned up", async () => {
    const fixture = await workflowFixture("iteration-cleaned-plans", [], "iteration");
    setRowStatus(fixture.context, PLAN_ID, "Done");
    seedDeliveryHeadRef(fixture);
    // Land the delivery line on the target, then take away every plan-row
    // worktree the snapshot still names — the documented post-Done cleanup
    // state (see skills/mstar-artifacts/references/plan-workflow-lifecycle-contract.md §4f).
    writeText(join(fixture.integrationPath, "layer.txt"), "a landed layer\n");
    runGit(["add", "-A"], fixture.integrationPath);
    runGit(["-c", "user.email=t@t", "-c", "user.name=t", "commit", "-q", "-m", "layer one"], fixture.integrationPath);
    publishDeliveryRef(fixture);
    runGit(["-c", "user.email=t@t", "-c", "user.name=t", "merge", "-q", "--no-ff", "-m", "land the stack", DELIVERY_REF], fixture.repoRoot);
    runGit(["worktree", "remove", "--force", fixture.planPath], fixture.repoRoot);
    const closed = await workflowMutation(fixture, "op-iteration-cleaned-close", {
      kind: "lifecycle",
      status: "completed",
      reason: "landed; plan checkouts already cleaned",
    });
    expect(closed.data.workflows.some((workflow) => workflow.state.id === WORKFLOW_ID)).toBe(false);
  });

  test("a chain landed through separate per-layer merges closes with no integration merge on the target", async () => {
    const fixture = await workflowFixture("iteration-separate-merges", [], "iteration");
    setRowStatus(fixture.context, PLAN_ID, "Done");
    seedDeliveryHeadRef(fixture);
    // Each layer is merged into the target on its own: the chain top is an
    // ancestor while the target carries no merge of the delivery line itself
    // (see skills/mstar-artifacts/references/plan-workflow-lifecycle-contract.md §4f).
    writeText(join(fixture.integrationPath, "layer-1.txt"), "layer one\n");
    runGit(["add", "-A"], fixture.integrationPath);
    runGit(["-c", "user.email=t@t", "-c", "user.name=t", "commit", "-q", "-m", "layer one"], fixture.integrationPath);
    publishDeliveryRef(fixture);
    runGit(["-c", "user.email=t@t", "-c", "user.name=t", "merge", "-q", "--no-ff", "-m", "layer one lands", DELIVERY_REF], fixture.repoRoot);
    writeText(join(fixture.integrationPath, "layer-2.txt"), "layer two\n");
    runGit(["add", "-A"], fixture.integrationPath);
    runGit(["-c", "user.email=t@t", "-c", "user.name=t", "commit", "-q", "-m", "layer two"], fixture.integrationPath);
    publishDeliveryRef(fixture);
    runGit(["-c", "user.email=t@t", "-c", "user.name=t", "merge", "-q", "--no-ff", "-m", "layer two lands", DELIVERY_REF], fixture.repoRoot);
    // One more target-side commit makes the chain top only a TRANSITIVE
    // ancestor: a direct-parent-only proof would fail here — see
    // skills/mstar-artifacts/references/plan-workflow-lifecycle-contract.md §4f.
    commitMain(fixture, "target work after the layers");
    const closed = await workflowMutation(fixture, "op-iteration-separate-close", {
      kind: "lifecycle",
      status: "completed",
      reason: "every layer landed on its own merge",
    });
    expect(closed.data.workflows.some((workflow) => workflow.state.id === WORKFLOW_ID)).toBe(false);
  });

  test("a close delta advances only as a nonempty forward continuation after every plan is Done", async () => {
    const fixture = await workflowFixture("iteration-close-delta", [], "iteration", ["p-later"]);
    setRowStatus(fixture.context, PLAN_ID, "Done");
    seedDeliveryHeadRef(fixture);
    const floor = execFileSync("git", ["rev-parse", `refs/heads/${DELIVERY_REF}`], { cwd: fixture.repoRoot, encoding: "utf8" }).trim();
    const closeRef = `iteration-stack/${WORKFLOW_ID}/s2`;
    const closeEvidence = { kind: "lifecycle" as const, status: "completed" as const, reason: "the close delta landed" };
    const attempt = (operationId: string, close: { base_sha: string; result_sha: string; layer_ref: string }) =>
      refusalOf(() => workflowMutation(fixture, operationId, { kind: "delivery", delivery: { delivery_close: close } }));

    const earlyBefore = await workflowFootprint(fixture.context);
    const early = await attempt("op-close-delta-early", { base_sha: floor, result_sha: floor, layer_ref: closeRef });
    expect(early.code).toBe("coordination.invalid-transition");
    expect(JSON.stringify(early.details)).toContain("p-later");
    expect(await workflowFootprint(fixture.context)).toEqual(earlyBefore);
    setRowStatus(fixture.context, "p-later", "Done");
    const before = await workflowFootprint(fixture.context);

    publishDeliveryRef(fixture, closeRef);
    const noDelta = await attempt("op-close-delta-nodelta", { base_sha: floor, result_sha: floor, layer_ref: closeRef });
    expect(noDelta.code).toBe("coordination.delivery-diverged");
    expect(noDelta.message).toContain("equals its base, so the ref switch publishes nothing");
    expect(await workflowFootprint(fixture.context)).toEqual(before);

    writeText(join(fixture.integrationPath, "compound.txt"), "compound work\n");
    runGit(["add", "-A"], fixture.integrationPath);
    runGit(["-c", "user.email=t@t", "-c", "user.name=t", "commit", "-q", "-m", "compound on the layer"], fixture.integrationPath);
    const compound = publishDeliveryRef(fixture);
    const sideTree = execFileSync("git", ["-C", fixture.repoRoot, "rev-parse", `${floor}^{tree}`], { encoding: "utf8" }).trim();
    const side = execFileSync("git", ["-C", fixture.repoRoot, "-c", "user.email=t@t", "-c", "user.name=t", "commit-tree", sideTree, "-p", floor, "-m", "side descendant"], { encoding: "utf8" }).trim();
    runGit(["update-ref", `refs/heads/${closeRef}`, side], fixture.repoRoot);
    runGit(["checkout", "-q", "--detach", side], fixture.integrationPath);
    const sideRefusal = await attempt("op-close-delta-side", { base_sha: side, result_sha: side, layer_ref: closeRef });
    expect(sideRefusal.code).toBe("coordination.delivery-diverged");
    expect(sideRefusal.message).toContain("is not the current delivery tip");
    expect(await workflowFootprint(fixture.context)).toEqual(before);

    runGit(["checkout", "-q", "--detach", compound], fixture.integrationPath);
    writeText(join(fixture.integrationPath, "close-delta.txt"), "the close delta\n");
    runGit(["add", "-A"], fixture.integrationPath);
    runGit(["-c", "user.email=t@t", "-c", "user.name=t", "commit", "-q", "-m", "close delta"], fixture.integrationPath);
    const result = publishDeliveryRef(fixture, closeRef);
    const closeDelta = { base_sha: compound, result_sha: result, layer_ref: closeRef };
    const advanced = await workflowMutation(fixture, "op-close-delta", { kind: "delivery", delivery: { delivery_close: closeDelta } });
    expect(advanced.replayed).toBe(false);
    const header = advanced.data.workflows[0]!.state as unknown as Record<string, unknown>;
    expect(header.delivery).toMatchObject({ head_ref: closeRef, head_sha: result });

    const replay = await workflowMutation(fixture, "op-close-delta", { kind: "delivery", delivery: { delivery_close: closeDelta } });
    expect(replay.replayed).toBe(true);
    expect(replay.data).toEqual(advanced.data);
    const beforeConflict = await workflowFootprint(fixture.context);
    const changed = await refusalOf(() => workflowMutation(fixture, "op-close-delta", {
      kind: "delivery",
      delivery: { delivery_close: { base_sha: compound, result_sha: result, layer_ref: `iteration-stack/${WORKFLOW_ID}/s3` } },
    }));
    expect(changed.code).toBe("execution.operation-conflict");
    expect(await workflowFootprint(fixture.context)).toEqual(beforeConflict);

    const targetHead = headOf(fixture.repoRoot);
    const precheck = verifyDeliveryEvidence(await readWorkflowSnapshot(fixture));
    expect(precheck.violations).toEqual([]);
    expectMergeUnverifiedWarning({ recovery: { warnings: precheck.warnings } }, "main", targetHead, [closeRef]);

    runGit(["-c", "user.email=t@t", "-c", "user.name=t", "merge", "-q", "--no-ff", "-m", "land the close delta", closeRef], fixture.repoRoot);
    const closed = await workflowMutation(fixture, "op-close-delta-landed", closeEvidence);
    expect(closed.data.workflows.some((workflow) => workflow.state.id === WORKFLOW_ID)).toBe(false);
    expectNoMergeUnverifiedWarning(closed);
  });

  test("a distinct same-tree close successor is recordable, and the landed close still proves the chain", async () => {
    const fixture = await workflowFixture("iteration-close-same-tree", [], "iteration");
    setRowStatus(fixture.context, PLAN_ID, "Done");
    writeText(join(fixture.integrationPath, "layer.txt"), "the landed layer\n");
    runGit(["add", "-A"], fixture.integrationPath);
    runGit(["-c", "user.email=t@t", "-c", "user.name=t", "commit", "-q", "-m", "layer one"], fixture.integrationPath);
    const accepted = publishDeliveryRef(fixture);
    seedDeliveryHeadRef(fixture);
    expect(gitStatus(["merge-base", "--is-ancestor", accepted, "main"], fixture.repoRoot)).toBe(1);

    // see skills/mstar-artifacts/references/plan-workflow-lifecycle-contract.md §4f — a fully landed
    // delivery still needs a successor commit to advance its line; that successor changes no tree, and it is only a record.
    runGit(["-c", "user.email=t@t", "-c", "user.name=t", "commit", "-q", "--allow-empty", "-m", "close successor"], fixture.integrationPath);
    const result = headOf(fixture.integrationPath);
    expect(gitStatus(["diff", "--quiet", accepted, result], fixture.repoRoot)).toBe(0);
    const successor = `iteration-stack/${WORKFLOW_ID}/s2`;
    runGit(["update-ref", `refs/heads/${successor}`, result], fixture.repoRoot);
    const closeDelta = { base_sha: accepted, result_sha: result, layer_ref: successor };
    const advanced = await workflowMutation(fixture, "op-close-same-tree", {
      kind: "delivery",
      delivery: { delivery_close: closeDelta },
    });
    expect(advanced.replayed).toBe(false);
    expect((advanced.data.workflows[0]!.state as unknown as Record<string, unknown>).delivery)
      .toMatchObject({ head_ref: successor, head_sha: result });

    const replay = await workflowMutation(fixture, "op-close-same-tree", {
      kind: "delivery",
      delivery: { delivery_close: closeDelta },
    });
    expect(replay.replayed).toBe(true);
    expect(replay.data).toEqual(advanced.data);

    // see skills/mstar-artifacts/references/plan-workflow-lifecycle-contract.md §4f — recording the successor never
    // proves the chain: an unlanded tree still refuses, and only the exact-tree landing below completes the close.
    const targetHead = headOf(fixture.repoRoot);
    const precheck = verifyDeliveryEvidence(await readWorkflowSnapshot(fixture));
    expect(precheck.violations).toEqual([]);
    expectMergeUnverifiedWarning({ recovery: { warnings: precheck.warnings } }, "main", targetHead);

    runGit(["merge", "--squash", "-q", DELIVERY_REF], fixture.repoRoot);
    runGit(["-c", "user.email=t@t", "-c", "user.name=t", "commit", "-q", "-m", "squash the stack"], fixture.repoRoot);
    const closed = await workflowMutation(fixture, "op-close-same-tree-landed", {
      kind: "lifecycle",
      status: "completed",
      reason: "the accepted tree is on the target",
    });
    expect(closed.data.workflows.some((workflow) => workflow.state.id === WORKFLOW_ID)).toBe(false);
    expectNoMergeUnverifiedWarning(closed);
  });

  test("a close delta that names the accepted head ref gets successor guidance from its current tip, and that successor completes it", async () => {
    const fixture = await workflowFixture("iteration-close-successor", [], "iteration");
    setRowStatus(fixture.context, PLAN_ID, "Done");
    seedDeliveryHeadRef(fixture);
    const accepted = execFileSync("git", ["rev-parse", `refs/heads/${DELIVERY_REF}`], { cwd: fixture.repoRoot, encoding: "utf8" }).trim();
    writeText(join(fixture.integrationPath, "compound.txt"), "compound work\n");
    runGit(["add", "-A"], fixture.integrationPath);
    runGit(["-c", "user.email=t@t", "-c", "user.name=t", "commit", "-q", "-m", "compound on the layer"], fixture.integrationPath);
    const compound = publishDeliveryRef(fixture);
    expect(compound).not.toBe(accepted);
    writeText(join(fixture.integrationPath, "close.txt"), "close work\n");
    runGit(["add", "-A"], fixture.integrationPath);
    runGit(["-c", "user.email=t@t", "-c", "user.name=t", "commit", "-q", "-m", "close delta"], fixture.integrationPath);
    const result = headOf(fixture.integrationPath);
    const before = await workflowFootprint(fixture.context);

    const refused = await refusalOf(() => workflowMutation(fixture, "op-close-successor", {
      kind: "delivery",
      delivery: { delivery_close: { base_sha: compound, result_sha: result, layer_ref: DELIVERY_REF } },
    }));
    expect(refused.code).toBe("coordination.delivery-diverged");
    expect(refused.message).toContain("a close delta never advances it");
    expect(refused.message).toContain(`Keep it at its current tip ${compound}`);
    expect(refused.message).toContain(`branch <successor-layer-ref> ${result}`);
    expect(refused.message).not.toContain(accepted);
    expect(refused.message).not.toContain("update-ref");
    expect(await workflowFootprint(fixture.context)).toEqual(before);

    const staleFloor = await refusalOf(() => workflowMutation(fixture, "op-close-successor-floor", {
      kind: "delivery",
      delivery: { delivery_close: { base_sha: accepted, result_sha: result, layer_ref: DELIVERY_REF } },
    }));
    expect(staleFloor.code).toBe("coordination.delivery-diverged");
    expect(staleFloor.message).toContain(`Keep it at its current tip ${compound}`);
    expect(staleFloor.message).toContain("submit that observed tip as base_sha");
    expect(staleFloor.message).not.toContain(`update-ref refs/heads/${DELIVERY_REF}`);
    expect(staleFloor.message).not.toContain(accepted);
    expect(await workflowFootprint(fixture.context)).toEqual(before);

    runGit(["update-ref", `refs/heads/${DELIVERY_REF}`, result], fixture.repoRoot);
    const moved = await refusalOf(() => workflowMutation(fixture, "op-close-successor-moved", {
      kind: "delivery",
      delivery: { delivery_close: { base_sha: compound, result_sha: result, layer_ref: DELIVERY_REF } },
    }));
    expect(moved.code).toBe("coordination.delivery-diverged");
    expect(moved.message).toContain(`update-ref refs/heads/${DELIVERY_REF} <pre-close-tip> ${result}`);
    expect(moved.message).not.toContain(compound);
    expect(moved.message).not.toContain(accepted);
    runGit(["update-ref", `refs/heads/${DELIVERY_REF}`, compound], fixture.repoRoot);

    const successor = `iteration-stack/${WORKFLOW_ID}/s2`;
    runGit(["branch", successor, result], fixture.repoRoot);
    const advanced = await workflowMutation(fixture, "op-close-successor-ok", {
      kind: "delivery",
      delivery: { delivery_close: { base_sha: compound, result_sha: result, layer_ref: successor } },
    });
    expect((advanced.data.workflows[0]!.state as unknown as Record<string, unknown>).delivery)
      .toMatchObject({ head_ref: successor, head_sha: result });
  });

  test("an absent close-delta ref gets create-only guidance, and a missing predecessor is recreated before a successor carries the result", async () => {
    const fixture = await workflowFixture("iteration-close-missing-ref", [], "iteration");
    setRowStatus(fixture.context, PLAN_ID, "Done");
    seedDeliveryHeadRef(fixture);
    const accepted = execFileSync("git", ["rev-parse", `refs/heads/${DELIVERY_REF}`], { cwd: fixture.repoRoot, encoding: "utf8" }).trim();
    writeText(join(fixture.integrationPath, "close.txt"), "close work\n");
    runGit(["add", "-A"], fixture.integrationPath);
    runGit(["-c", "user.email=t@t", "-c", "user.name=t", "commit", "-q", "-m", "close delta"], fixture.integrationPath);
    const result = headOf(fixture.integrationPath);
    const successor = `iteration-stack/${WORKFLOW_ID}/s2`;

    const created = await refusalOf(() => workflowMutation(fixture, "op-close-create", {
      kind: "delivery",
      delivery: { delivery_close: { base_sha: accepted, result_sha: result, layer_ref: successor } },
    }));
    expect(created.code).toBe("coordination.delivery-diverged");
    expect(created.message).toContain(`branch ${successor} ${result}`);
    expect(created.message).not.toContain("update-ref");

    runGit(["update-ref", "-d", `refs/heads/${DELIVERY_REF}`], fixture.repoRoot);
    const predecessor = await refusalOf(() => workflowMutation(fixture, "op-close-predecessor-missing", {
      kind: "delivery",
      delivery: { delivery_close: { base_sha: accepted, result_sha: result, layer_ref: DELIVERY_REF } },
    }));
    expect(predecessor.code).toBe("coordination.delivery-diverged");
    expect(predecessor.message).toContain("recreate it only because it is missing");
    expect(predecessor.message).toContain(`branch ${DELIVERY_REF} <pre-close-tip>`);
    expect(predecessor.message).not.toContain(`branch ${DELIVERY_REF} ${accepted}`);
    expect(predecessor.message).toContain("branch <successor-layer-ref>");

    runGit(["branch", DELIVERY_REF, accepted], fixture.repoRoot);
    runGit(["branch", successor, result], fixture.repoRoot);
    const advanced = await workflowMutation(fixture, "op-close-predecessor-ok", {
      kind: "delivery",
      delivery: { delivery_close: { base_sha: accepted, result_sha: result, layer_ref: successor } },
    });
    expect((advanced.data.workflows[0]!.state as unknown as Record<string, unknown>).delivery)
      .toMatchObject({ head_ref: successor, head_sha: result });
  });

  test("a concurrent close advance or checkout reselection refuses the close delta with no write", async () => {
    const fixture = await workflowFixture("iteration-close-delta-race", [], "iteration");
    setRowStatus(fixture.context, PLAN_ID, "Done");
    seedDeliveryHeadRef(fixture);
    const floor = execFileSync("git", ["rev-parse", `refs/heads/${DELIVERY_REF}`], { cwd: fixture.repoRoot, encoding: "utf8" }).trim();
    const closeRef = `iteration-stack/${WORKFLOW_ID}/s2`;
    writeText(join(fixture.integrationPath, "close-delta.txt"), "the close delta\n");
    runGit(["add", "-A"], fixture.integrationPath);
    runGit(["-c", "user.email=t@t", "-c", "user.name=t", "commit", "-q", "-m", "close delta"], fixture.integrationPath);
    const result = publishDeliveryRef(fixture, closeRef);
    const closeDelta = { kind: "delivery" as const, delivery: { delivery_close: { base_sha: floor, result_sha: result, layer_ref: closeRef } } };
    const before = await workflowFootprint(fixture.context);

    setWorkflowWitnessGapForTest(() => {
      const tree = execFileSync("git", ["-C", fixture.repoRoot, "rev-parse", `${floor}^{tree}`], { encoding: "utf8" }).trim();
      const forward = execFileSync("git", ["-C", fixture.repoRoot, "-c", "user.email=t@t", "-c", "user.name=t", "commit-tree", tree, "-p", floor, "-m", "concurrent compound"], { encoding: "utf8" }).trim();
      runGit(["update-ref", `refs/heads/${DELIVERY_REF}`, forward], fixture.repoRoot);
    });
    try {
      const moved = await refusalOf(() => workflowMutation(fixture, "op-close-delta-moved", closeDelta));
      expect(moved.code).toBe("coordination.delivery-diverged");
      expect(moved.message).toContain("current delivery tip");
    } finally {
      setWorkflowWitnessGapForTest(undefined);
    }
    expect(await workflowFootprint(fixture.context)).toEqual(before);

    const tip = execFileSync("git", ["rev-parse", `refs/heads/${DELIVERY_REF}`], { cwd: fixture.repoRoot, encoding: "utf8" }).trim();
    runGit(["checkout", "-q", "--detach", tip], fixture.integrationPath);
    writeText(join(fixture.integrationPath, "close-delta-2.txt"), "another close delta\n");
    runGit(["add", "-A"], fixture.integrationPath);
    runGit(["-c", "user.email=t@t", "-c", "user.name=t", "commit", "-q", "-m", "close delta two"], fixture.integrationPath);
    const result2 = publishDeliveryRef(fixture, closeRef);
    const other = join(fixture.repoRoot, "wt-other-delivery");
    runGit(["worktree", "add", "-q", "--detach", other], fixture.repoRoot);
    setWorkflowWitnessGapForTest(() => {
      withRaw(fixture.context, (db) => {
        db.prepare("update execution_workflows set state_json = json_set(state_json, '$.delivery_worktree_path', ?) where workflow_id = ?")
          .run(other, WORKFLOW_ID);
      });
    });
    try {
      const reselected = await refusalOf(() => workflowMutation(fixture, "op-close-delta-reselected", {
        kind: "delivery",
        delivery: { delivery_close: { base_sha: tip, result_sha: result2, layer_ref: closeRef } },
      }));
      expect(reselected.code).toBe("coordination.delivery-diverged");
      expect(reselected.message).toContain("reselect");
    } finally {
      setWorkflowWitnessGapForTest(undefined);
    }
    const header = (await readExecutionState(fixture.context)).data.workflows[0]!.state as unknown as Record<string, unknown>;
    expect(header.delivery).toMatchObject({ head_ref: DELIVERY_REF, head_sha: floor });
  });

  test("a deleted recorded checkout soft-lands via control checkout proof, and no recorded checkout refuses", async () => {
    const fixture = await workflowFixture("merge-no-checkout");
    setRowStatus(fixture.context, PLAN_ID, "Done");
    await workflowMutation(fixture, "op-nocheckout-tail", { kind: "delivery", delivery: DELIVERY_TAIL });
    withRaw(fixture.context, (db) => {
      const row = db.prepare("select state_json from execution_plans where workflow_id = ? and plan_id = ?").get(WORKFLOW_ID, PLAN_ID) as { state_json: string };
      const state = JSON.parse(row.state_json) as Record<string, unknown>;
      state.metadata = { ...(state.metadata as Record<string, unknown>), worktree_path: join(fixture.repoRoot, "wt-gone") };
      db.prepare("update execution_plans set state_json = ? where workflow_id = ? and plan_id = ?").run(JSON.stringify(state), WORKFLOW_ID, PLAN_ID);
    });
    // see packages/engine/src/domains/workflow/coordination.ts (deliveryCheckoutOf)
    const deadPath = await workflowMutation(fixture, "op-nocheckout-dead", { kind: "lifecycle", status: "completed", reason: "done" });
    expect(deadPath.data.workflows).toEqual([]);

    // see packages/engine/src/domains/workflow/coordination.ts (mergeUnverifiedWarning)
    const unmergedFixture = await workflowFixture("merge-no-checkout-unmerged");
    setRowStatus(unmergedFixture.context, PLAN_ID, "Done");
    commitDelivery(unmergedFixture, "unmerged delivery commit");
    await workflowMutation(unmergedFixture, "op-nocheckout-unmerged-tail", { kind: "delivery", delivery: DELIVERY_TAIL });
    withRaw(unmergedFixture.context, (db) => {
      const row = db.prepare("select state_json from execution_plans where workflow_id = ? and plan_id = ?").get(WORKFLOW_ID, PLAN_ID) as { state_json: string };
      const state = JSON.parse(row.state_json) as Record<string, unknown>;
      state.metadata = { ...(state.metadata as Record<string, unknown>), worktree_path: join(unmergedFixture.repoRoot, "wt-gone") };
      db.prepare("update execution_plans set state_json = ? where workflow_id = ? and plan_id = ?").run(JSON.stringify(state), WORKFLOW_ID, PLAN_ID);
    });
    const deadUnmerged = await workflowMutation(unmergedFixture, "op-nocheckout-dead-unmerged", { kind: "lifecycle", status: "completed", reason: "done" });
    const deadWarnings = (deadUnmerged.recovery?.warnings ?? []) as ReadonlyArray<{ code: string }>;
    expect(deadWarnings.some((entry) => entry.code === "delivery.merge-unverified-locally")).toBe(true);

    // see packages/engine/src/domains/workflow/coordination.ts (deliveryCheckoutOf)
    const emptyFixture = await workflowFixture("merge-no-checkout-empty");
    setRowStatus(emptyFixture.context, PLAN_ID, "Done");
    await workflowMutation(emptyFixture, "op-nocheckout-empty-tail", { kind: "delivery", delivery: DELIVERY_TAIL });
    withRaw(emptyFixture.context, (db) => {
      const row = db.prepare("select state_json from execution_plans where workflow_id = ? and plan_id = ?").get(WORKFLOW_ID, PLAN_ID) as { state_json: string };
      const state = JSON.parse(row.state_json) as Record<string, unknown>;
      const metadata = { ...(state.metadata as Record<string, unknown>) };
      delete metadata.worktree_path;
      state.metadata = metadata;
      db.prepare("update execution_plans set state_json = ? where workflow_id = ? and plan_id = ?").run(JSON.stringify(state), WORKFLOW_ID, PLAN_ID);
    });
    const empty = await workflowMutation(emptyFixture, "op-nocheckout-empty", { kind: "lifecycle", status: "completed", reason: "done" });
    expect(empty.data.workflows).toEqual([]);
  });
});

  test("a report-only close completes with no fulfilment record and never synthesizes one from QA", async () => {
    const fixture = await workflowFixture("close-report-only-no-fulfilment");
    withRaw(fixture.context, (db) => {
      const row = db.prepare("select state_json from execution_workflows where workflow_id = ?").get(WORKFLOW_ID) as { state_json: string };
      const state = JSON.parse(row.state_json) as Record<string, unknown>;
      state.delivery_kind = "verification/report-only";
      state.completion_policy = "acceptance report";
      delete state.branch;
      // No delivery evidence at all: the report-only route never records one.
      delete state.delivery;
      db.prepare("update execution_workflows set state_json = ? where workflow_id = ?").run(JSON.stringify(state), WORKFLOW_ID);
    });
    // The row is already Done with a REAL passing QC/QA completion record.
    setRowStatus(fixture.context, PLAN_ID, "Done");
    withRaw(fixture.context, (db) => {
      db.prepare("update execution_plans set coordination_json = ? where workflow_id = ? and plan_id = ?").run(
        JSON.stringify({
          completion: {
            source_branch: SOURCE_BRANCH,
            source_sha: null,
            worktree_path: null,
            review_base: null,
            review_head: null,
            qc: { decision: "Approve", reports: [{ path: join(fixture.repoRoot, "qc.md"), sha256: "b".repeat(64) }], consolidated: { path: join(fixture.repoRoot, "qc-s.md"), sha256: "c".repeat(64) } },
            qa: { gate: "mandatory", decision: "pass", report: { path: join(fixture.repoRoot, "qa.md"), sha256: "d".repeat(64) } },
            completed_by: COORDINATOR_ID,
            completed_at: TS,
          },
        }),
        WORKFLOW_ID,
        PLAN_ID,
      );
    });
    const completionBefore = storedCompletion(fixture.context);
    // No `mstar workflow evidence` call happens here: the registered policy is
    // a registration-time declaration, so the close is the whole remaining act.
    const closed = await workflowMutation(fixture, "op-close-report-only", {
      kind: "lifecycle",
      status: "completed",
      reason: "acceptance report verified",
    });
    expect(closed.data.workflows.some((workflow) => workflow.state.id === WORKFLOW_ID)).toBe(false);
    const [after] = rows(
      fixture.context,
      `select (select count(*) as n from execution_registry where workflow_id = '${WORKFLOW_ID}') as registered, ` +
        `(select json_extract(state_json, '$.status') from execution_workflows where workflow_id = '${WORKFLOW_ID}') as status, ` +
        `(select json_extract(state_json, '$.delivery') from execution_workflows where workflow_id = '${WORKFLOW_ID}') as delivery`,
    );
    expect(after!.registered).toBe(0);
    expect(after!.status).toBe("completed");
    expect(after!.delivery).toBeNull();
    // A QA pass never becomes fulfilment: the completion record the caller
    // recorded stays exactly as it was.
    expect(storedCompletion(fixture.context)).toEqual(completionBefore);
  });

  test("recording a report-only fulfilment is refused as an unused member", async () => {
    const fixture = await workflowFixture("close-report-only-refused-member");
    setRowStatus(fixture.context, PLAN_ID, "Done");
    withRaw(fixture.context, (db) => {
      const row = db.prepare("select state_json from execution_workflows where workflow_id = ?").get(WORKFLOW_ID) as { state_json: string };
      const state = JSON.parse(row.state_json) as Record<string, unknown>;
      state.delivery_kind = "verification/report-only";
      state.completion_policy = "acceptance report";
      delete state.branch;
      db.prepare("update execution_workflows set state_json = ? where workflow_id = ?").run(JSON.stringify(state), WORKFLOW_ID);
    });
    const before = await workflowFootprint(fixture.context);
    // A report-only workflow has no recordable delivery member: the retired
    // `completion` payload is refused as unused and nothing is written.
    const refused = await refusalOf(() =>
      workflowMutation(fixture, "op-report-only-completion", {
        kind: "delivery",
        delivery: { completion: { policy: "acceptance report", evidence: "acceptance.md" } } as never,
      }),
    );
    expect(refused.code).toBe("coordination.invalid-transition");
    expect(refused.message).toContain("completion");
    expect(refused.message).toContain("records no delivery evidence");
    expect(await workflowFootprint(fixture.context)).toEqual(before);

    const closed = await workflowMutation(fixture, "op-report-only-close", {
      kind: "lifecycle",
      status: "completed",
      reason: "acceptance report verified",
    });
    expect(closed.data.workflows.some((workflow) => workflow.state.id === WORKFLOW_ID)).toBe(false);
  });

  test("the terminal close removes routing and keeps history in ONE commit", async () => {
    const fixture = await workflowFixture("close-ok");
    const siblingId = "wf-registered-sibling";
    const siblingPlanId = `${PLAN_ID}-sibling`;
    const siblingCaller: ExecutionCaller = { workflowId: siblingId, sessionId: "sibling-coordinator", role: "coordinator" };
    const stateBeforeSibling = await readExecutionState(fixture.context);
    const siblingCreated = await createExecutionWorkflow(domainContext(fixture.context, siblingCaller), {
      expected: stateBeforeSibling.token,
      operationId: "op-register-sibling",
      entry: { id: siblingId, type: "plan", started_at: TS, dir: `workflows/${siblingId}` } as WorkflowEntry,
      snapshot: {
        ...stateBeforeSibling.data.workflows[0]!.state,
        id: siblingId,
        branch: { base: "main", work: "feature/sibling", target: "main" },
        plans: [{ id: siblingPlanId, title: "sibling plan", file: `plans/${siblingPlanId}.md`, status: "Todo",
          metadata: { working_branch: "feature/sibling" } }],
      } as WorkflowSnapshot,
    });
    await bindExecutionSession(domainContext(fixture.context, siblingCaller), {
      workflowId: siblingId,
      operationId: "op-bind-sibling",
      expected: siblingCreated.data.workflows.find((workflow) => workflow.state.id === siblingId)!.workflowToken,
    });
    withRaw(fixture.context, (db) => {
      db.prepare("update execution_sessions set state = 'revoked' where workflow_id = ? and session_id = ?")
        .run(siblingId, siblingCaller.sessionId);
    });
    const siblingRecoveryCaller: ExecutionCaller = { workflowId: siblingId, sessionId: "sibling-recovery", role: "coordinator" };
    const siblingBeforeRecovery = await readExecutionState(fixture.context);
    const siblingRecoveryRequest = {
      expected: siblingBeforeRecovery.data.workflows.find((workflow) => workflow.state.id === siblingId)!.workflowToken,
      operationId: "op-recover-sibling",
      priorSessionId: siblingCaller.sessionId,
      reason: "sibling coordinator stopped",
      attestation: attestation([siblingCaller.sessionId]),
    };
    const siblingRecovery = await recoverExecutionCoordinator(domainContext(fixture.context, siblingRecoveryCaller), siblingRecoveryRequest);
    const siblingPlanRead = await readExecutionPlan(domainContext(fixture.context, siblingRecoveryCaller), siblingRecovery.data, siblingPlanId);
    const siblingPlanReceipt = await mutateExecutionPlan(domainContext(fixture.context, siblingRecoveryCaller), {
      operationId: "op-plan-sibling",
      planId: siblingPlanId,
      session: siblingRecovery.data,
      expected: siblingPlanRead.token,
      operation: { kind: "progress", progress: { status: "InProgress", summary: "sibling remains active", evidence_paths: [] } },
    });
    expect(siblingPlanReceipt.data.plan.status).toBe("InProgress");
    setRowStatus(fixture.context, PLAN_ID, "Done");
    await workflowMutation(fixture, "op-close-ok-evidence", { kind: "delivery", delivery: DELIVERY_TAIL });
    const before = revisions(fixture.context);

    const receipt = await workflowMutation(fixture, "op-close-ok", {
      kind: "lifecycle",
      status: "completed",
      reason: "delivery tail verified",
    });

    // Routing is gone from the receipt's own state.
    expect(receipt.data.workflows.some((workflow) => workflow.state.id === WORKFLOW_ID)).toBe(false);
    const [stored] = rows(
      fixture.context,
      `select (select count(*) as n from execution_registry where workflow_id = '${WORKFLOW_ID}') as registered, ` +
        `(select json_extract(state_json, '$.status') from execution_workflows where workflow_id = '${WORKFLOW_ID}') as status, ` +
        `(select json_extract(state_json, '$.ended_at') from execution_workflows where workflow_id = '${WORKFLOW_ID}') as ended_at, ` +
        `(select count(*) as n from execution_plans where workflow_id = '${WORKFLOW_ID}') as plans`,
    );
    // History stays: the terminal header and its plan rows are still there.
    expect(stored!.registered).toBe(0);
    expect(stored!.status).toBe("completed");
    expect(String(stored!.ended_at)).not.toBe("");
    expect(stored!.plans).toBe(1);
    expect(rows(fixture.context, `select count(*) as n from execution_operations where workflow_id = '${WORKFLOW_ID}'`)[0]!.n).toBe(1);
    expect(rows(fixture.context,
      `select workflow_id, count(*) as receipts from execution_operations where workflow_id in ('${WORKFLOW_ID}', '${siblingId}') group by workflow_id order by workflow_id`,
    )).toEqual([
      { workflow_id: WORKFLOW_ID, receipts: 1 },
      { workflow_id: siblingId, receipts: 4 },
    ]);
    expect(rows(fixture.context,
      `select operation_id from execution_operations where workflow_id = '${WORKFLOW_ID}'`,
    )).toEqual([{ operation_id: "op-close-ok" }]);
    expect(rows(fixture.context,
      `select operation_id from execution_operations where workflow_id = '${siblingId}' order by operation_id`,
    )).toEqual([
      { operation_id: "op-bind-sibling" },
      { operation_id: "op-plan-sibling" },
      { operation_id: "op-recover-sibling" },
      { operation_id: "op-register-sibling" },
    ]);
    const recoveryContinuation = await recoverExecutionCoordinator(
      domainContext(fixture.context, siblingRecoveryCaller),
      siblingRecoveryRequest,
    );
    expect(recoveryContinuation.replayed).toBe(true);
    expect(recoveryContinuation.data).toEqual(siblingRecovery.data);
    const recoveryReceipt = JSON.parse(String(rows(
      fixture.context,
      "select result_json from execution_operations where operation_id = 'op-recover-sibling'",
    )[0]!.result_json)) as Record<string, unknown>;
    expect(recoveryReceipt.slim).toBeUndefined();
    expect(recoveryReceipt.data).toEqual({
      epoch: siblingRecovery.epoch,
      storeId: siblingRecovery.storeId,
      workflowId: siblingId,
      role: "coordinator",
      sessionId: siblingRecoveryCaller.sessionId,
    });
    expect(recoveryReceipt.recovery).toEqual({
      prior_session_id: siblingRecoveryRequest.priorSessionId,
      reason: siblingRecoveryRequest.reason,
      attested_at: siblingRecoveryRequest.attestation.attestedAt,
      operator: siblingRecoveryRequest.attestation.operator,
      stopped_sessions: [siblingCaller.sessionId],
    });
    // registry loss advances the root once.
    expect(revisions(fixture.context)).toEqual({
      root: before.root + 1,
      store: before.store + 1,
      workflow: before.workflow + 1,
    });

    // A closed lifecycle is never amended, and recovery never reopens it.
    const amended = await refusalOf(() =>
      workflowMutation(fixture, "op-close-amend", { kind: "lifecycle", status: "running", reason: "reopen" }, {
        expected: workflowTokenOfRow(fixture.context),
      }),
    );
    expect(amended.code).toBe("coordination.workflow-not-found");
    const reopened = await refusalOf(() =>
      recoverExecutionCoordinator(domainContext(fixture.context, trustedCaller("closed-recovery", "coordinator")), {
        expected: workflowTokenOfRow(fixture.context),
        operationId: "op-close-recover",
        priorSessionId: COORDINATOR_ID,
        reason: "reopen a closed lifecycle",
        attestation: attestation([COORDINATOR_ID]),
      }),
    );
    expect(reopened.code).toBe("coordination.invalid-transition");
  });

  test("the terminal close's receipt witnesses the root revision it committed", async () => {
    const fixture = await workflowFixture("close-root-token");
    setRowStatus(fixture.context, PLAN_ID, "Done");
    await workflowMutation(fixture, "op-close-token-evidence", { kind: "delivery", delivery: DELIVERY_TAIL });
    const before = revisions(fixture.context);
    // The CAS the close is admitted against, captured so the retry below is an
    // EXACT retry of the same request: a different expected token is a different
    // request hash, not a replay.
    const expected = await liveWorkflowToken(fixture);

    const receipt = await workflowMutation(
      fixture,
      "op-close-token",
      { kind: "lifecycle", status: "completed", reason: "delivery tail verified" },
      { expected },
    );
    expect(receipt.replayed).toBe(false);

    // §3.1 the receipt witnesses the COMMITTED root this close produced: the
    // registry loss advanced the root revision and its timestamp in the SAME
    // transaction, so the token the caller stores back as CAS is the POST-close
    // root token, not the pre-close token captured at BEGIN.
    const after = await readExecutionState(fixture.context);
    expect(revisions(fixture.context).root).toBe(before.root + 1);
    expect(receipt.token).toBe(after.token);
    expect(receipt.data.root.updated_at).toBe(after.data.root.updated_at);

    const committedRevisions = revisions(fixture.context);
    // The terminal receipt survives the prune and serves the exact same request.
    const retry = await workflowMutation(
      fixture,
      "op-close-token",
      { kind: "lifecycle", status: "completed", reason: "delivery tail verified" },
      { expected },
    );
    expect(retry.replayed).toBe(true);
    expect(retry.data).toEqual(receipt.data);
    expect(revisions(fixture.context)).toEqual(committedRevisions);
  });

  test("pause and resume keep the lifecycle and never touch the integration claim", async () => {
    const fixture = await workflowFixture("pause-resume");
    plantMergeClaim(fixture.context, { ownerEpoch: fixture.epoch, holder: COORDINATOR_ID });
    const claimsBefore = storedMergeClaim(fixture.context);

    const before = (await readExecutionState(fixture.context)).data.workflows[0]!.state as unknown as Record<string, unknown>;
    const paused = await workflowMutation(fixture, "op-pause", {
      kind: "lifecycle",
      status: "paused",
      reason: "operator hold",
    });
    const pausedState = paused.data.workflows[0]!.state as unknown as Record<string, unknown>;
    expect(pausedState.status).toBe("paused");
    expect(identityAnchors(pausedState)).toEqual(identityAnchors(before));
    const resumed = await workflowMutation(fixture, "op-resume", {
      kind: "lifecycle",
      status: "running",
      reason: "hold lifted",
    });
    expect((resumed.data.workflows[0]!.state as unknown as Record<string, unknown>).status).toBe("running");
    // Retaining ownership IS the rule: the integration claim row is byte-identical.
    expect(storedMergeClaim(fixture.context)).toEqual(claimsBefore);
  });

  test("a terminal status refuses while a live integration claim is held and never deletes one", async () => {
    const fixture = await workflowFixture("stop-claim");
    // A LIVE holder's integration claim: the close withholds the outcome rather
    // than releasing an ownership that is another session's.
    plantMergeClaim(fixture.context, { ownerEpoch: fixture.epoch, holder: COORDINATOR_ID });
    const held = await refusalOf(() =>
      workflowMutation(fixture, "op-stop-held", { kind: "lifecycle", status: "stopped", reason: "operator cancelled" }),
    );
    expect(held.code).toBe("coordination.invalid-transition");
    expect(held.details.status).toBe("stopped");
    expect(storedMergeClaim(fixture.context)).toMatchObject({ holder: COORDINATOR_ID });
    expect(storedMergeClaim(fixture.context).released_by).toBeUndefined();
  });

  test("an unauthorized, foreign, stale or staged address is refused before any write", async () => {
    const fixture = await workflowFixture("unauthorized");
    const before = await workflowFootprint(fixture.context);

    // A coordinator reference of another workflow authorizes nothing here.
    const foreignCaller: ExecutionCaller = { sessionId: "host-other", role: "coordinator", workflowId: "wf-other" };
    const foreign = await refusalOf(() =>
      workflowMutation(fixture, "op-unauthorized-session", { kind: "lifecycle", status: "paused", reason: "not mine" }, {
        who: foreignCaller,
        session: { ...fixture.coordinator, sessionId: "host-other", workflowId: "wf-other" },
      }),
    );
    expect(foreign.code).toBe("execution.scope-mismatch");

    // A token of a SUPERSEDED AUTHORITY GENERATION is a generation fence: it
    // authorizes nothing, is reported with the typed re-resolution cause, and
    // nothing is replayed (A26). A superseded REVISION alone is not a fence - the
    // intent is recomputed against the current state instead (the
    // `unrelated revision` case below).
    const [storeRow] = rows(fixture.context, "select store_id, authority_epoch from store_meta where id = 1");
    const [headerRow] = rows(
      fixture.context,
      `select revision from execution_workflows where workflow_id = '${WORKFLOW_ID}'`,
    );
    const futureEpochToken = executionToken(
      "workflow",
      String(storeRow!.store_id),
      Number(storeRow!.authority_epoch) + 1,
      [WORKFLOW_ID],
      Number(headerRow!.revision),
    );
    const staleEpochRefusal = await refusalOf(() =>
      workflowMutation(fixture, "op-stale-epoch", { kind: "lifecycle", status: "paused", reason: "stale" }, {
        expected: futureEpochToken,
      }),
    );
    expect(staleEpochRefusal.code).toBe("store.stale-epoch");
    expect(recoveryOf(staleEpochRefusal.details).commitState).toBe("none");

    // A staged authority serves no workflow transition at all.
    withRaw(fixture.context, (db) => {
      db.prepare("update execution_meta set authority_state = 'staged' where id = 1").run();
    });
    const stagedBefore = workflowFootprint(fixture.context);
    const staged = await refusalOf(() =>
      workflowMutation(fixture, "op-staged", { kind: "lifecycle", status: "paused", reason: "staged" }),
    );
    expect(staged.code).toBe("execution.not-active");
    expect(workflowFootprint(fixture.context)).toEqual(stagedBefore);
    withRaw(fixture.context, (db) => {
      db.prepare("update execution_meta set authority_state = 'active' where id = 1").run();
    });

    expect(await workflowFootprint(fixture.context)).toEqual(before);
  });
});

/* ------------------------------------------------------------------------ *
 * §4.1/§4.2 semantic replay, reconciliation and typed causes
 * ------------------------------------------------------------------------ */

/** The typed cause one refusal carries, as the consumer contract exposes it. */
function recoveryOf(details: Record<string, unknown>): Record<string, unknown> {
  const recovery = details.recoveryFacts;
  if (typeof recovery !== "object" || recovery === null || Array.isArray(recovery)) {
    throw new Error(`the refusal carries no recovery sidecar: ${JSON.stringify(details)}`);
  }
  return recovery as Record<string, unknown>;
}

/** The unresolved components of one recovery sidecar, in order. */
function problemsOf(recovery: Record<string, unknown>): Array<Record<string, unknown>> {
  const unresolved = recovery.unresolved;
  if (!Array.isArray(unresolved)) throw new Error("the recovery sidecar lists no unresolved components");
  return unresolved as Array<Record<string, unknown>>;
}

/** One string list of a recovery sidecar or problem, as one line a consumer can read. */
function listOf(owner: Record<string, unknown>, key: string): string {
  const value = owner[key];
  if (!Array.isArray(value)) throw new Error(`the recovery report carries no ${key}`);
  return value.map((entry) => String(entry)).join("; ");
}

/**
 * The ONE thing a committed plan operation does to the workflow it belongs to:
 * `advancePlanOperationRevisions` moves the workflow's revision and the store's
 * revision without touching the workflow header. A caller's token for that header
 * is then stale for a reason that says nothing about the intent it carries.
 */
function commitSiblingPlanChange(context: StoreContext): void {
  withRaw(context, (db) => {
    db.prepare("update execution_workflows set revision = revision + 1 where workflow_id = ?").run(WORKFLOW_ID);
    db.prepare("update store_meta set revision = revision + 1 where id = 1").run();
  });
}

describe("execution-workflow: \u00A74.1/\u00A74.2 semantic replay and typed causes", () => {
  test("semantic replay: a repeat that re-read the state replays the recorded receipt with zero churn (A09/A01)", async () => {
    const fixture = await workflowFixture("replay-zero-churn");
    const policy = { plan_parallelism: "parallel" };
    const firstToken = await liveWorkflowToken(fixture);
    const first = await workflowMutation(fixture, "op-replay-policy", { kind: "execution-policy", policy }, {
      expected: firstToken,
    });
    expect(first.replayed).toBe(false);
    expect(first.recovery?.outcome).toBe("applied");
    expect(first.recovery?.commitState).toBe("committed");
    const settled = await workflowFootprint(fixture.context);

    // The retry re-read the state first, so it presents a token read AFTER the
    // commit: the transport freshness moved, the intent did not. That is the
    // replay - the recorded receipt, and not one revision or receipt row more.
    const retryToken = await liveWorkflowToken(fixture);
    expect(retryToken).not.toBe(firstToken);
    const again = await workflowMutation(fixture, "op-replay-policy", { kind: "execution-policy", policy });
    expect(again.replayed).toBe(true);
    expect(again.operationId).toBe("op-replay-policy");
    expect(again.token).toBe(first.token);
    expect(again.recovery?.outcome).toBe("already-satisfied");
    expect(again.recovery?.commitState).toBe("committed");
    expect(await workflowFootprint(fixture.context)).toEqual(settled);
  });
  test("persisted transition graph receipts stay bounded as plan count grows", async () => {
    const receiptSize = async (count: number) => {
      const fixture = await workflowFixture(
        `bounded-transition-${count}`,
        Array.from({ length: count - 1 }, (_, index) => `plan-${index}`),
      );
      const committed = await workflowMutation(fixture, `bounded-transition-op-${count}`, {
        kind: "execution-policy",
        policy: { plan_parallelism: "parallel" },
      });
      const payload = String(rows(
        fixture.context,
        `select result_json from execution_operations where operation_id = 'bounded-transition-op-${count}'`,
      )[0]!.result_json);
      const envelope = JSON.parse(payload) as Record<string, unknown>;
      expect(Object.keys(envelope).sort()).toEqual(["epoch", "slim", "storeId", "token"]);
      return { bytes: Buffer.byteLength(payload), fatBytes: Buffer.byteLength(JSON.stringify(committed)) };
    };
    const small = await receiptSize(2);
    const large = await receiptSize(25);
    expect(small.bytes).toBeLessThanOrEqual(512);
    expect(large.bytes).toBeLessThanOrEqual(512);
    expect(Math.abs(large.bytes - small.bytes)).toBeLessThanOrEqual(32);
    expect(large.fatBytes).toBeGreaterThan(large.bytes * 10);
  });

  test("semantic replay: a distinct operation id re-applies the effect against current state (A12)", async () => {
    const fixture = await workflowFixture("satisfied-effect");
    const policy = { plan_parallelism: "parallel" };
    const expected = await liveWorkflowToken(fixture);
    await workflowMutation(fixture, "op-settled-policy", { kind: "execution-policy", policy }, { expected });
    const settled = await workflowFootprint(fixture.context);

    // A DIFFERENT operation id and the token read BEFORE the commit: the effect
    // is already held, but there is no effect-held no-op — a distinct operation
    // acts on the state this transaction reads, re-applying the same policy
    // under its own receipt. The token drift is reported as provenance (A10),
    // never as a refusal.
    const fresh = await workflowMutation(fixture, "op-distinct-policy", { kind: "execution-policy", policy }, { expected });
    expect(fresh.replayed).toBe(false);
    expect(fresh.recovery?.outcome).toBe("applied");
    expect(fresh.recovery?.warnings?.[0]?.code).toBe("execution.token-drifted");
    expect(fresh.recovery?.warnings?.[0]?.path).toBe("expected");
    const after = await workflowFootprint(fixture.context);
    expect(Number(after.workflow_revision)).toBe(Number(settled.workflow_revision) + 1);
    const state = (await readExecutionState(fixture.context)).data.workflows[0]!.state as unknown as Record<string, unknown>;
    expect(state.execution_policy).toEqual(policy);
  });

  test("unrelated revision: a token drifted by a committed sibling change is recomputed, sibling retained (A10)", async () => {
    const fixture = await workflowFixture("unrelated-drift");
    const expected = await liveWorkflowToken(fixture);
    const before = revisions(fixture.context);
    // A committed operation on a CHILD of the workflow: the row moves and the
    // workflow's revision with it, while the header - the read set of a policy
    // change - is byte-identical to what the caller read.
    setRowStatus(fixture.context, PLAN_ID, "InProgress");
    commitSiblingPlanChange(fixture.context);
    const drifted = revisions(fixture.context);
    expect(drifted.workflow).toBe(before.workflow + 1);
    expect(drifted.store).toBe(before.store + 1);

    const receipt = await workflowMutation(
      fixture,
      "op-drift-policy",
      { kind: "execution-policy", policy: { plan_parallelism: "parallel" } },
      { expected },
    );
    expect(receipt.replayed).toBe(false);
    expect(receipt.recovery?.outcome).toBe("applied");
    expect(receipt.recovery?.warnings?.[0]?.code).toBe("execution.token-drifted");

    // The sibling's own work is retained, the header carries the requested
    // policy, and this accepted operation spends ONE revision of each counter.
    const [row] = rows(
      fixture.context,
      `select json_extract(state_json, '$.status') as status from execution_plans ` +
        `where workflow_id = '${WORKFLOW_ID}' and plan_id = '${PLAN_ID}'`,
    );
    expect(row!.status).toBe("InProgress");
    const [header] = rows(
      fixture.context,
      `select json_extract(state_json, '$.execution_policy') as policy from execution_workflows where workflow_id = '${WORKFLOW_ID}'`,
    );
    expect(JSON.parse(String(header!.policy))).toEqual({ plan_parallelism: "parallel" });
    expect(revisions(fixture.context)).toEqual({
      root: drifted.root,
      store: drifted.store + 1,
      workflow: drifted.workflow + 1,
    });
  });

  test("relevant conflict: a phase the current gate does not produce is refused with its exact field (A11)", async () => {
    const fixture = await workflowFixture("relevant-conflict");
    setRowStatus(fixture.context, PLAN_ID, "Done");
    await workflowMutation(fixture, "op-conflict-evidence", { kind: "delivery", delivery: DELIVERY_TAIL });
    writeCompass(fixture.compassPath, {
      status: "completed",
      plans: [PLAN_ID],
      targetBranch: "main",
      endDate: "2026-01-02",
    });
    const before = await workflowFootprint(fixture.context);

    // The gate of this lifecycle produces phase-3-close and the request asks
    // for phase-2 — see skills/mstar-artifacts/references/plan-workflow-lifecycle-contract.md;
    // the refusal names the conflicting field, both values and the one decision left.
    const refused = await refusalOf(() =>
      workflowMutation(fixture, "op-conflict-phase", {
        kind: "phase",
        phase: "phase-2-execute",
        compassPath: fixture.compassPath,
      }),
    );
    expect(refused.code).toBe("coordination.invalid-transition");
    expect(refused.details.gate).toBe("phase-3-close");
    const recovery = recoveryOf(refused.details);
    expect(recovery.outcome).toBe("unresolved");
    expect(recovery.commitState).toBe("none");
    const problems = problemsOf(recovery);
    expect(problems).toHaveLength(1);
    expect(problems[0]!.component).toBe("workflow-header");
    expect(problems[0]!.path).toBe("operation.phase");
    expect(listOf(problems[0]!, "currentFacts")).toContain("phase-3-close");
    expect(String(problems[0]!.withheldEffect)).toContain("was not overwritten");
    expect(String(problems[0]!.needed)).toContain("phase-2-execute");
    expect(listOf(problems[0]!, "availableWork")).toContain("read the current state of workflow");
    expect(await workflowFootprint(fixture.context)).toEqual(before);
  });

  test("relevant conflict: an operation id reused for a different payload is disclosed, not replayed (A13)", async () => {
    const fixture = await workflowFixture("reused-operation-id");
    const first = await workflowMutation(fixture, "op-reused", {
      kind: "execution-policy",
      policy: { plan_parallelism: "parallel" },
    });
    expect(first.replayed).toBe(false);
    const settled = await workflowFootprint(fixture.context);

    // The same id with a DIFFERENT business payload is not the same intent: the
    // recorded receipt must not answer it, and the typed cause names both the
    // committed fingerprint and the requested one.
    const refused = await refusalOf(() =>
      workflowMutation(fixture, "op-reused", { kind: "execution-policy", policy: { plan_parallelism: "serial" } }),
    );
    expect(refused.code).toBe("execution.operation-conflict");
    const recovery = recoveryOf(refused.details);
    expect(recovery.outcome).toBe("unresolved");
    // This call committed nothing; the RECORDED operation is the committed one,
    // and the facts say so.
    expect(recovery.commitState).toBe("none");
    const problems = problemsOf(recovery);
    expect(problems).toHaveLength(1);
    expect(problems[0]!.component).toBe("operation");
    expect(listOf(problems[0]!, "currentFacts")).toContain("is committed for workflow");
    expect(String(problems[0]!.needed)).toContain("new operation id");
    expect(await workflowFootprint(fixture.context)).toEqual(settled);
  });

  test("retry semantics: a repeat of the same operation id replays, a new one acts on current state (A13)", async () => {
    const fixture = await workflowFixture("superseded-receipt");
    const pause = await workflowMutation(fixture, "op-supersede", {
      kind: "lifecycle",
      status: "paused",
      reason: "operator hold",
    });
    expect(pause.replayed).toBe(false);
    // A later accepted operation moves the SAME field on.
    const released = await workflowMutation(fixture, "op-supersede-on", { kind: "lifecycle", status: "running", reason: "operator release" });
    const current = await workflowFootprint(fixture.context);
    expect(parsedJson(current.workflow_state).status).toBe("running");

    // The same id replays the committed operation while serving the live graph
    // and token produced by the later transition, without revision churn.
    const replay = await workflowMutation(fixture, "op-supersede", { kind: "lifecycle", status: "paused", reason: "operator hold" });
    expect(replay.replayed).toBe(true);
    expect(replay.recovery?.outcome).toBe("already-satisfied");
    expect(replay.data).toEqual(released.data);
    expect(replay.token).toBe(released.token);
    expect(await workflowFootprint(fixture.context)).toEqual(current);

    // A DISTINCT operation id is a fresh operation acting on current state: it
    // re-applies the pause and spends its own revision.
    const fresh = await workflowMutation(fixture, "op-supersede-again", {
      kind: "lifecycle",
      status: "paused",
      reason: "operator hold again",
    });
    expect(fresh.replayed).toBe(false);
    expect(parsedJson((await workflowFootprint(fixture.context)).workflow_state).status).toBe("paused");
  });

  test("authority epoch: a generation change is re-resolved and never replays the old epoch (A26)", async () => {
    const fixture = await workflowFixture("epoch-generation");
    const expected = await liveWorkflowToken(fixture);
    const policy = { plan_parallelism: "parallel" };
    const first = await workflowMutation(fixture, "op-epoch-policy", { kind: "execution-policy", policy }, { expected });
    expect(first.replayed).toBe(false);
    const committed = await workflowFootprint(fixture.context);

    // A real generation change: the store's authority epoch advances (the step
    // the activation path performs), while this caller's reference and token
    // still name the old one. The committed receipt of the OLD epoch must not
    // answer this call, and the cause names the re-resolution it needs.
    withRaw(fixture.context, (db) => {
      db.prepare("update store_meta set authority_epoch = authority_epoch + 1 where id = 1").run();
    });
    const before = workflowFootprint(fixture.context);
    expect(before.workflow_state).toBe(committed.workflow_state);
    const refused = await refusalOf(() =>
      workflowMutation(fixture, "op-epoch-policy", { kind: "execution-policy", policy }, { expected }),
    );
    expect(refused.code).toBe("store.stale-epoch");
    const recovery = recoveryOf(refused.details);
    expect(recovery.outcome).toBe("unresolved");
    expect(recovery.commitState).toBe("none");
    const problems = problemsOf(recovery);
    expect(problems).toHaveLength(1);
    expect(problems[0]!.path).toBe("epoch");
    expect(listOf(problems[0]!, "currentFacts")).toContain("current authority epoch");
    expect(listOf(problems[0]!, "availableWork")).toContain("resume or rebind your own execution session");
    expect(await workflowFootprint(fixture.context)).toEqual(before);
  });

  test("relevant conflict: an unavailable prerequisite is typed with no commit (A25)", async () => {
    const fixture = await workflowFixture("git-unavailable");
    const before = await workflowFootprint(fixture.context);

    // Git is genuinely required to prove an integration checkout belongs to this
    // repository. With no readable Git worktree the transition is reported as an
    // unavailable prerequisite with its known commit boundary (none) and the work
    // that remains possible - never as a missing user field and never as a
    // fabricated substitute fact.
    rmSync(join(fixture.repoRoot, ".git"), { recursive: true, force: true });
    const refused = await refusalOf(() =>
      workflowMutation(fixture, "op-git-unavailable", {
        kind: "delivery-worktree",
        path: fixture.integrationPath,
      }),
    );
    expect(refused.code).toBe("coordination.not-in-git");
    const recovery = recoveryOf(refused.details);
    expect(recovery.outcome).toBe("unresolved");
    expect(recovery.commitState).toBe("none");
    const problems = problemsOf(recovery);
    expect(problems).toHaveLength(1);
    expect(problems[0]!.component).toBe("operation-prerequisite");
    expect(problems[0]!.code).toBe("coordination.not-in-git");
    expect(refused.details.stage).toBe("read");
    expect(listOf(problems[0]!, "currentFacts")).toContain("did not get past that read");
    expect(listOf(problems[0]!, "availableWork")).toContain("lifecycle, execution-policy, delivery");
    expect(await workflowFootprint(fixture.context)).toEqual(before);
  });

  test("a compass-ref repair's prerequisite report names the compass document it reads, never Git evidence (A25)", async () => {
    // The default `plan` fixture carries no reviewed delivery compass, so the
    // repair refuses at its evidence read. That read is the compass DOCUMENT the
    // repair names — no checkout and no Git probe is involved — so the typed
    // cause must name what this transition actually reads.
    const fixture = await workflowFixture("compass-ref-prerequisite");
    const refused = await refusalOf(() =>
      workflowMutation(fixture, "op-compass-ref-prerequisite", {
        kind: "compass-ref",
        compassPath: COMPASS_REF,
        reason: "record the pointer registration refused",
      }),
    );
    const problems = problemsOf(recoveryOf(refused.details));
    expect(problems).toHaveLength(1);
    expect(problems[0]!.path).toBe("operation.compassPath");
    const sourcesTried = listOf(problems[0]!, "sourcesTried");
    expect(sourcesTried).toContain("reviewed delivery compass document");
    expect(sourcesTried).not.toContain("Git probes");
  });
});

/* ------------------------------------------------------------------------ *
 * §2.3/§4.2 recoverExecutionCoordinator
 * ------------------------------------------------------------------------ */

describe("execution-coordinator-recovery: \u00A72.3/\u00A74.2 the named recovery bootstrap", () => {
  test("recovery without a named, attested-stopped holder refuses", async () => {
    const fixture = await workflowFixture("recovery-refusals");
    const before = await workflowFootprint(fixture.context);
    const expected = await liveWorkflowToken(fixture);
    const recover = (input: { operationId: string; priorSessionId: string | null; attestation: ActivationAttestation }) =>
      recoverExecutionCoordinator(domainContext(fixture.context, trustedCaller(RECOVERY_ID, "coordinator")), {
        expected,
        operationId: input.operationId,
        priorSessionId: input.priorSessionId,
        reason: "coordinator process stopped",
        attestation: input.attestation,
      });

    // The attestation does not name the holder being replaced.
    const unnamed = await refusalOf(() =>
      recover({ operationId: "op-recover-unnamed", priorSessionId: COORDINATOR_ID, attestation: attestation(["host-elsewhere"]) }),
    );
    expect(unnamed.code).toBe("coordination.invalid-transition");

    // A holder the workflow does not record.
    const unknown = await refusalOf(() =>
      recover({ operationId: "op-recover-unknown", priorSessionId: "host-ghost", attestation: attestation(["host-ghost"]) }),
    );
    expect(unknown.code).toBe("coordination.session-not-found");

    // Claiming there is no prior holder while the workflow records one.
    const hidden = await refusalOf(() =>
      recover({ operationId: "op-recover-hidden", priorSessionId: null, attestation: attestation([COORDINATOR_ID]) }),
    );
    expect(hidden.code).toBe("coordination.invalid-transition");

    // An incomplete attestation document never reaches the store.
    const document = { ...attestation([COORDINATOR_ID]), operator: { actor: "ops-engineer", authorizationRef: "   " } };
    const invalidDocument = await refusalOf(() =>
      recover({ operationId: "op-recover-document", priorSessionId: COORDINATOR_ID, attestation: document }),
    );
    expect(invalidDocument.code).toBe("store.attestation-invalid");

    expect(await workflowFootprint(fixture.context)).toEqual(before);
  });

  test("recovery validates an operator attestation without installed consumers, and activation still refuses one", async () => {
    const fixture = await workflowFixture("recovery-no-consumers");
    // Recovery runs against an ALREADY-active store, so the document is the
    // operator authorization plus the attested stops: no consumer list.
    const operatorOnly = attestation([COORDINATOR_ID]) as Partial<ActivationAttestation>;
    delete operatorOnly.consumers;
    const receipt = await recoverExecutionCoordinator(
      domainContext(fixture.context, trustedCaller(RECOVERY_ID, "coordinator")),
      {
        expected: await liveWorkflowToken(fixture),
        operationId: "op-recover-no-consumers",
        priorSessionId: COORDINATOR_ID,
        reason: "coordinator process stopped",
        attestation: operatorOnly as ActivationAttestation,
      },
    );
    expect(receipt.replayed).toBe(false);
    expect(sessionState(fixture.context, COORDINATOR_ID)).toBe("revoked");
    expect(sessionState(fixture.context, RECOVERY_ID)).toBe("active");

    // The activation barrier keeps its installed-consumer obligation.
    const activationRefusal = await refusalOf(async () => validateActivationAttestation(operatorOnly));
    expect(activationRefusal.code).toBe("store.attestation-invalid");
  });

  test("recovery without an attestation generates the operator document from the recovery's own recorded facts", async () => {
    const fixture = await workflowFixture("recovery-generated");
    // The replay below must re-present the SAME expected token its first
    // attempt was judged on, so it is captured once.
    const expected = await liveWorkflowToken(fixture);
    const receipt = await recoverExecutionCoordinator(
      domainContext(fixture.context, trustedCaller(RECOVERY_ID, "coordinator")),
      {
        expected,
        operationId: "op-recover-generated",
        priorSessionId: COORDINATOR_ID,
        reason: "coordinator process stopped",
      },
    );
    expect(receipt.replayed).toBe(false);
    // The generated stop names exactly the prior holder row this recovery
    // revokes, and the replacement binds as the live coordinator.
    expect(sessionState(fixture.context, COORDINATOR_ID)).toBe("revoked");
    expect(sessionState(fixture.context, RECOVERY_ID)).toBe("active");
    const recorded = JSON.parse(String(rows(
      fixture.context,
      "select result_json from execution_operations where operation_id = 'op-recover-generated'",
    )[0]!.result_json)) as { recovery?: Record<string, unknown> };
    // The generated facts: the caller is the operator, the replay id is the
    // durable authorizationRef, the stop list is the named prior holder, and
    // the clock is the transaction's own instant.
    expect(recorded.recovery).toMatchObject({
      operator: { actor: RECOVERY_ID, authorizationRef: "op-recover-generated" },
      stopped_sessions: [COORDINATOR_ID],
    });
    expect(typeof recorded.recovery?.attested_at).toBe("string");
    // The holder was LIVE when attested stopped: the narrowed provenance
    // warning survives generation unchanged.
    expect(recorded.recovery?.holder_live_warning).toMatchObject({ code: "recovery.holder-live", holder: COORDINATOR_ID });
    // An identical generated retry replays instead of rebinding: the request
    // hash is the supplied input's, not the generated document's.
    const replay = await recoverExecutionCoordinator(
      domainContext(fixture.context, trustedCaller(RECOVERY_ID, "coordinator")),
      {
        expected,
        operationId: "op-recover-generated",
        priorSessionId: COORDINATOR_ID,
        reason: "coordinator process stopped",
      },
    );
    expect(replay.replayed).toBe(true);
    expect(replay.data).toEqual(receipt.data);
  });

  test("an unowned recovery generates an empty stop list: no prior row is revoked", async () => {
    const fixture = await workflowFixture("recovery-generated-unowned");
    // A workflow with NO recorded coordinator row: --unowned is the truthful
    // source, and the generated document therefore carries stoppedSessions: []
    // (the recovery validator accepts an empty stop list).
    const state = await readExecutionState(fixture.context);
    const siblingId = "wf-ownerless-sibling";
    const siblingCaller: ExecutionCaller = { workflowId: siblingId, sessionId: "ownerless-coordinator", role: "coordinator" };
    const created = await createExecutionWorkflow(domainContext(fixture.context, siblingCaller), {
      expected: state.token,
      operationId: "op-register-ownerless",
      entry: { id: siblingId, type: "plan", started_at: TS, dir: `workflows/${siblingId}` } as WorkflowEntry,
      snapshot: {
        ...state.data.workflows[0]!.state,
        id: siblingId,
        branch: { base: "main", work: "feature/ownerless", target: "main" },
        plans: [{ id: `${PLAN_ID}-ownerless`, title: "ownerless plan", file: `plans/${PLAN_ID}-ownerless.md`, status: "Todo",
          metadata: { working_branch: "feature/ownerless" } }],
      } as WorkflowSnapshot,
    });
    const receipt = await recoverExecutionCoordinator(domainContext(fixture.context, siblingCaller), {
      expected: created.data.workflows.find((workflow) => workflow.state.id === siblingId)!.workflowToken,
      operationId: "op-recover-ownerless",
      priorSessionId: null,
      reason: "no coordinator was ever recorded",
    });
    expect(receipt.replayed).toBe(false);
    expect(receipt.data).toMatchObject({ workflowId: siblingId, sessionId: "ownerless-coordinator" });
    const recorded = JSON.parse(String(rows(
      fixture.context,
      "select result_json from execution_operations where operation_id = 'op-recover-ownerless'",
    )[0]!.result_json)) as { recovery?: Record<string, unknown> };
    expect(recorded.recovery).toMatchObject({
      operator: { actor: "ownerless-coordinator", authorizationRef: "op-recover-ownerless" },
      stopped_sessions: [],
    });
  });

  test("a caller naming itself as the prior holder is refused by the engine on both document branches", async () => {
    const fixture = await workflowFixture("recovery-self-settlement");
    const before = await workflowFootprint(fixture.context);
    const expected = await liveWorkflowToken(fixture);
    // The caller is COORDINATOR_ID, and it names COORDINATOR_ID as the holder it
    // replaces. On the GENERATED branch the engine would otherwise build stop
    // evidence for the identity making the call; on the SUPPLIED branch the same
    // fact is a self-attested replacement. One engine-level refusal covers both,
    // so a transport that never runs the CLI's usage gate cannot bypass it.
    for (const [label, attestationArg] of [
      ["generated", {}],
      ["supplied", { attestation: attestation([COORDINATOR_ID]) }],
    ] as const) {
      const refused = await refusalOf(() =>
        recoverExecutionCoordinator(domainContext(fixture.context, fixture.coordinatorCaller), {
          expected,
          operationId: `op-recover-self-${label}`,
          priorSessionId: COORDINATOR_ID,
          reason: "recover my own seat",
          ...attestationArg,
        }),
      );
      expect(refused.code, label).toBe("coordination.recovery-self-settlement");
      expect(refused.details, label).toMatchObject({
        workflow_id: WORKFLOW_ID,
        session_id: COORDINATOR_ID,
        prior_session_id: COORDINATOR_ID,
        recovery_refusal: "self-settlement",
      });
      // The recovery names the supported route, not a dead end: a distinct
      // replacement session on the same CLI verb.
      expect(String(refused.details.recovery), label).toContain("mstar workflow resume --workflow");
      expect(String(refused.details.recovery), label).toContain("--session-id");
      // Nothing was written on either branch.
      expect(await workflowFootprint(fixture.context), label).toEqual(before);
    }

    // The same caller still recovers a DIFFERENT holder: the rule refuses only
    // the self-settlement fact, never recovery itself.
    const recovered = await recoverExecutionCoordinator(
      domainContext(fixture.context, trustedCaller(RECOVERY_ID, "coordinator")),
      { expected, operationId: "op-recover-distinct", priorSessionId: COORDINATOR_ID, reason: "coordinator stopped" },
    );
    expect(recovered.replayed).toBe(false);
    expect(sessionState(fixture.context, COORDINATOR_ID)).toBe("revoked");
    expect(sessionState(fixture.context, RECOVERY_ID)).toBe("active");
  });

  test("recovery never takes over an owner it may not replace", async () => {
    const fixture = await workflowFixture("recovery-live");
    // A live holder with NO stop evidence: the engine cannot observe a dead
    // process, so this is the silent takeover the transition must refuse.
    const expected = await liveWorkflowToken(fixture);
    const before = await workflowFootprint(fixture.context);
    const silent = await refusalOf(() =>
      recoverExecutionCoordinator(domainContext(fixture.context, trustedCaller(RECOVERY_ID, "coordinator")), {
        expected,
        operationId: "op-recover-silent",
        priorSessionId: COORDINATOR_ID,
        reason: "take over a live coordinator",
        attestation: attestation([]),
      }),
    );
    expect(silent.code).toBe("coordination.invalid-transition");
    expect(silent.message).toContain("stop evidence");
    expect(await workflowFootprint(fixture.context)).toEqual(before);

    // After an authorized replacement, the replaced identity may not be named
    // again while the new holder is live.
    await recoverExecutionCoordinator(domainContext(fixture.context, trustedCaller(RECOVERY_ID, "coordinator")), {
      expected,
      operationId: "op-recover-live-first",
      priorSessionId: COORDINATOR_ID,
      reason: "coordinator process stopped",
      attestation: attestation([COORDINATOR_ID]),
    });
    const replacedBefore = workflowFootprint(fixture.context);
    const named = await refusalOf(() =>
      recoverExecutionCoordinator(domainContext(fixture.context, trustedCaller(RECOVERY_ID, "coordinator")), {
        expected: workflowTokenOfRow(fixture.context),
        operationId: "op-recover-live-second",
        priorSessionId: COORDINATOR_ID,
        reason: "replace the replaced identity",
        attestation: attestation([COORDINATOR_ID]),
      }),
    );
    expect(named.code).toBe("coordination.invalid-transition");
    expect(named.details.cause).toBe("no held integration claim remains");

    // see docs/adr/implemented/architecture/2026-12-01-engine-output-as-agent-navigation.md rule 2: a foreign identity naming the replaced holder while the new holder is live — the refusal states the live holder, the recovery that names it, and that recovery's stop/operator-authorization precondition.
    const third = await refusalOf(() =>
      recoverExecutionCoordinator(domainContext(fixture.context, trustedCaller("host-third-live", "coordinator")), {
        expected: workflowTokenOfRow(fixture.context),
        operationId: "op-recover-live-third",
        priorSessionId: COORDINATOR_ID,
        reason: "replace the live holder from another identity",
        attestation: attestation([COORDINATOR_ID]),
      }),
    );
    expect(third.code).toBe("coordination.invalid-transition");
    expect(third.message).toMatch(
      new RegExp(`^workflow ${WORKFLOW_ID} holds the ACTIVE coordinator session ${RECOVERY_ID} at epoch ${fixture.epoch}`),
    );
    // see docs/adr/implemented/architecture/2026-12-01-engine-output-as-agent-navigation.md (rule 2: the advertised command is literal, the concrete targets ride in details)
    expect(third.message).toContain("mstar workflow resume --workflow <workflow-id> --prior-session <holder-session-id>");
    // see docs/adr/implemented/architecture/2026-12-01-engine-output-as-agent-navigation.md rule 2: regression — the suggested recovery auto-provisions its stop attestation, so the message must state the stop/reload and operator-authorization prerequisite before presenting it.
    expect(third.message).toContain("stop or reload the recorded holder");
    expect(third.message).toContain("explicit operator authorization before the audited recovery");
    expect(third.message).toContain("from a distinct replacement session run mstar workflow resume --workflow");
    expect(third.message).not.toContain("Ownership");
    expect(third.details).toMatchObject({ workflow_id: WORKFLOW_ID, holder: RECOVERY_ID, named: COORDINATOR_ID });
    expect(String(third.details.note)).toContain("ownership is not replaceable");
    expect(workflowFootprint(fixture.context)).toEqual(replacedBefore);
  });

  test("a recovery that revokes the still-live holder warns on the receipt, and the later close carries the warning", async () => {
    const fixture = await workflowFixture("recovery-live-holder-receipt");
    const recoveryCaller = trustedCaller(RECOVERY_ID, "coordinator");
    // The named prior holder IS the still-live row: only the operator's attested
    // stop makes this admissible, so the receipt records exactly that.
    expect(sessionState(fixture.context, COORDINATOR_ID)).toBe("active");
    const recoverRequest = {
      expected: await liveWorkflowToken(fixture),
      operationId: "op-recover-live-holder",
      priorSessionId: COORDINATOR_ID,
      reason: "operator replaced the coordinator",
      attestation: attestation([COORDINATOR_ID]),
    };
    const recovered = await recoverExecutionCoordinator(domainContext(fixture.context, recoveryCaller), recoverRequest);
    expect(recovered.replayed).toBe(false);
    expect(sessionState(fixture.context, COORDINATOR_ID)).toBe("revoked");
    expect(recovered.holder_live_warning).toEqual({
      code: "recovery.holder-live",
      holder: COORDINATOR_ID,
      epoch: fixture.epoch,
      // What the engine saw, plus the instant the OPERATOR attested: no field
      // claims the process was observed dead or the authorization verified.
      observed_state: "active",
      attested_at: recoverRequest.attestation.attestedAt,
    });
    // The immutable record keeps the same warning, and the replay serves it too.
    const stored = parsedJson(rows(
      fixture.context,
      "select result_json from execution_operations where operation_id = 'op-recover-live-holder'",
    )[0]!.result_json) as { recovery?: Record<string, unknown> };
    expect(stored.recovery?.holder_live_warning).toEqual(recovered.holder_live_warning);
    const recoverReplay = await recoverExecutionCoordinator(domainContext(fixture.context, recoveryCaller), recoverRequest);
    expect(recoverReplay.replayed).toBe(true);
    expect(recoverReplay.holder_live_warning).toEqual(recovered.holder_live_warning);

    const stopExpected = await liveWorkflowToken(fixture);
    const stopRequest = {
      kind: "lifecycle" as const,
      status: "stopped" as const,
      reason: "the lifecycle is stopped after that recovery",
    };
    const stopped = await workflowMutation(fixture, "op-stop-after-recover", stopRequest, {
      who: recoveryCaller, session: recovered.data, expected: stopExpected,
    });
    expect(stopped.actor_session_id).toBe(RECOVERY_ID);
    expect(stopped.reason).toBe(stopRequest.reason);
    expect(stopped.holder_live_warning).toEqual(recovered.holder_live_warning);

    // The close pruned the recover receipt; the surviving closing receipt is
    // where the attribution and the predecessor warning live.
    expect(rows(fixture.context,
      `select operation_id from execution_operations where workflow_id = '${WORKFLOW_ID}'`,
    )).toEqual([{ operation_id: "op-stop-after-recover" }]);
    const surviving = JSON.parse(String(rows(
      fixture.context,
      "select result_json from execution_operations where operation_id = 'op-stop-after-recover'",
    )[0]!.result_json)) as Record<string, unknown>;
    expect(surviving).toMatchObject({
      slim: true,
      actor_session_id: RECOVERY_ID,
      reason: stopRequest.reason,
      holder_live_warning: recovered.holder_live_warning,
    });
    // The replay of the close returns the same attributed receipt.
    const stopReplay = await workflowMutation(fixture, "op-stop-after-recover", stopRequest, {
      who: recoveryCaller, session: recovered.data, expected: stopExpected,
    });
    expect(stopReplay.replayed).toBe(true);
    expect(stopReplay.actor_session_id).toBe(RECOVERY_ID);
    expect(stopReplay.reason).toBe(stopRequest.reason);
    expect(stopReplay.holder_live_warning).toEqual(recovered.holder_live_warning);

    // The closed lifecycle's projection serves that same attribution, the
    // carried warning and the plan-file baseline the close left behind: the
    // discovery state of the incident this chain reproduces.
    const projected = [{
      id: WORKFLOW_ID, status: "stopped" as const, revision: expect.any(Number), token: expect.any(String),
      actor_session_id: RECOVERY_ID,
      reason: stopRequest.reason,
      warnings: [recovered.holder_live_warning!],
      plans: [{ id: PLAN_ID, file: `plans/${PLAN_ID}.md`, status: "Todo" }],
    }];
    expect((await readExecutionState(fixture.context)).data.terminalUnregistered).toEqual(projected);

    // A later terminal-era write — the attested lease release a crash or a
    // foreign writer leaves behind — records its OWN workflow-level receipt and
    // does not move the header. The projection must keep serving the terminal
    // mutation's attribution, not that newer row.
    plantMergeClaim(fixture.context, { ownerEpoch: fixture.epoch, holder: COORDINATOR_ID });
    await recoverExecutionCoordinator(domainContext(fixture.context, recoveryCaller), {
      expected: workflowTokenOfRow(fixture.context),
      operationId: "op-release-after-close",
      priorSessionId: COORDINATOR_ID,
      reason: "release the stopped holder's integration claim",
      attestation: attestation([COORDINATOR_ID]),
    });
    expect(rows(
      fixture.context,
      `select operation_id from execution_operations where workflow_id = '${WORKFLOW_ID}' order by rowid`,
    ).map((row) => row.operation_id)).toEqual(["op-stop-after-recover", "op-release-after-close"]);
    expect((await readExecutionState(fixture.context)).data.terminalUnregistered).toEqual(projected);
  });

  test("an already-revoked predecessor records no warning, and a header with no surviving receipt serves no attribution", async () => {
    const fixture = await workflowFixture("terminal-projection-absent");
    const recoveryCaller = trustedCaller(RECOVERY_ID, "coordinator");
    // The named predecessor was revoked before this recovery, so it was never
    // the live row: there is no holder-live fact to warn about.
    withRaw(fixture.context, (db) => {
      db.prepare("update execution_sessions set state = 'revoked' where workflow_id = ? and session_id = ?").run(WORKFLOW_ID, COORDINATOR_ID);
    });
    const recovered = await recoverExecutionCoordinator(domainContext(fixture.context, recoveryCaller), {
      expected: workflowTokenOfRow(fixture.context),
      operationId: "op-recover-revoked-prior",
      priorSessionId: COORDINATOR_ID,
      reason: "coordinator had already been revoked",
      attestation: attestation([COORDINATOR_ID]),
    });
    expect(recovered.holder_live_warning).toBeUndefined();
    const recoverReceipt = parsedJson(rows(
      fixture.context,
      "select result_json from execution_operations where operation_id = 'op-recover-revoked-prior'",
    )[0]!.result_json) as { recovery?: Record<string, unknown> };
    expect(recoverReceipt.recovery?.holder_live_warning).toBeUndefined();

    const stopRequest = {
      kind: "lifecycle" as const,
      status: "stopped" as const,
      reason: "the lifecycle is stopped after an already-revoked predecessor",
    };
    await workflowMutation(fixture, "op-stop-revoked-prior", stopRequest, {
      who: recoveryCaller, session: recovered.data, expected: await liveWorkflowToken(fixture),
    });
    // The close is still attributed, and it carries no warning to carry.
    expect((await readExecutionState(fixture.context)).data.terminalUnregistered).toEqual([{
      id: WORKFLOW_ID, status: "stopped", revision: expect.any(Number), token: expect.any(String),
      actor_session_id: RECOVERY_ID,
      reason: stopRequest.reason,
      plans: [{ id: PLAN_ID, file: `plans/${PLAN_ID}.md`, status: "Todo" }],
    }]);

    // A terminal header the engine never closed (no surviving receipt, no plan
    // rows) serves only what it has: nothing is invented.
    withRaw(fixture.context, (db) => {
      db.prepare(
        "insert into execution_workflows(workflow_id, revision, creator_session_id, state_json, created_at, updated_at) " +
          "values (?, 1, null, ?, ?, ?)",
      ).run("wf-imported-terminal", JSON.stringify({
        id: "wf-imported-terminal", schema_version: 1, type: "plan", status: "failed",
        started_at: TS, ended_at: TS, updated_at: TS,
      }), TS, TS);
    });
    expect((await readExecutionState(fixture.context)).data.terminalUnregistered?.find((entry) => entry.id === "wf-imported-terminal"))
      .toEqual({ id: "wf-imported-terminal", status: "failed", revision: 1, token: expect.any(String) });
  });

  test("recovery settles the exact named predecessor's integration claim and preserves live and foreign claims", async () => {
    const fixture = await workflowFixture("recovery-claim-settle");
    // The crashed coordinator's own integration claim, taken before it stopped.
    plantMergeClaim(fixture.context, { ownerEpoch: fixture.epoch, holder: COORDINATOR_ID });
    withRaw(fixture.context, (db) => {
      db.prepare("update execution_sessions set state = 'revoked' where workflow_id = ? and session_id = ?").run(WORKFLOW_ID, COORDINATOR_ID);
    });
    const settlementRequest = {
      expected: workflowTokenOfRow(fixture.context),
      operationId: "op-recover-claim-settle",
      priorSessionId: COORDINATOR_ID,
      reason: "coordinator stopped mid-integration",
      attestation: attestation([COORDINATOR_ID]),
    };
    const receipt = await recoverExecutionCoordinator(
      domainContext(fixture.context, trustedCaller(RECOVERY_ID, "coordinator")),
      settlementRequest,
    );
    expect(receipt.replayed).toBe(false);
    // The named predecessor's claim is released as a tombstone naming it.
    expect(storedMergeClaim(fixture.context)).toMatchObject({
      status: "released",
      prior_holder: COORDINATOR_ID,
      released_by: RECOVERY_ID,
    });
    // Replay returns the recorded receipt and never rewrites the tombstone.
    const settled = storedMergeClaim(fixture.context);
    const replay = await recoverExecutionCoordinator(
      domainContext(fixture.context, trustedCaller(RECOVERY_ID, "coordinator")),
      settlementRequest,
    );
    expect(replay.replayed).toBe(true);
    expect(storedMergeClaim(fixture.context)).toEqual(settled);

    // A LIVE holder's claim and a foreign claim are never released by recovery.
    const foreign = await workflowFixture("recovery-foreign-claim");
    plantMergeClaim(foreign.context, { ownerEpoch: foreign.epoch, holder: "host-live-elsewhere" });
    withRaw(foreign.context, (db) => {
      db.prepare("update execution_sessions set state = 'revoked' where workflow_id = ? and session_id = ?").run(WORKFLOW_ID, COORDINATOR_ID);
      db.prepare(
        "insert into execution_sessions(workflow_id, role, session_id, epoch, revision, state, bound_at) " +
          "values (?, 'coordinator', 'host-live-elsewhere', ?, 1, 'active', ?)",
      ).run(WORKFLOW_ID, foreign.epoch, TS);
    });
    const foreignBefore = workflowFootprint(foreign.context);
    const foreignRefusal = await refusalOf(() => recoverExecutionCoordinator(
      domainContext(foreign.context, trustedCaller(RECOVERY_ID, "coordinator")),
      {
        expected: workflowTokenOfRow(foreign.context),
        operationId: "op-recover-foreign-claim",
        priorSessionId: COORDINATOR_ID,
        reason: "coordinator stopped",
        attestation: attestation([COORDINATOR_ID]),
      },
    ));
    expect(foreignRefusal.code).toBe("coordination.invalid-transition");
    expect(foreignRefusal.details).toMatchObject({
      workflow_id: WORKFLOW_ID, holder: "host-live-elsewhere", named: COORDINATOR_ID,
    });
    expect(workflowFootprint(foreign.context)).toEqual(foreignBefore);
    expect(await heldMergeClaim(foreign.context)).toMatchObject({
      holder: "host-live-elsewhere", plan_id: PLAN_ID, source_branch: SOURCE_BRANCH, target_branch: "main", claimed_at: TS,
    });

    // A claim newer than the attested stop belongs to a newer attempt and is
    // never released.
    const newer = await workflowFixture("recovery-newer-claim");
    plantMergeClaim(newer.context, { ownerEpoch: newer.epoch, holder: COORDINATOR_ID, claimed_at: "2099-01-01T00:00:00.000Z" });
    const newerClaimBefore = rows(newer.context, `select * from execution_integration_leases where workflow_id = '${WORKFLOW_ID}'`);
    withRaw(newer.context, (db) => {
      db.prepare("update execution_sessions set state = 'revoked' where workflow_id = ? and session_id = ?").run(WORKFLOW_ID, COORDINATOR_ID);
    });
    await recoverExecutionCoordinator(
      domainContext(newer.context, trustedCaller(RECOVERY_ID, "coordinator")),
      {
        expected: workflowTokenOfRow(newer.context),
        operationId: "op-recover-newer-claim",
        priorSessionId: COORDINATOR_ID,
        reason: "coordinator stopped",
        attestation: attestation([COORDINATOR_ID]),
      },
    );
    expect(await heldMergeClaim(newer.context)).toMatchObject({
      holder: COORDINATOR_ID, plan_id: PLAN_ID, source_branch: SOURCE_BRANCH, target_branch: "main",
      claimed_at: "2099-01-01T00:00:00.000Z",
    });
    expect(rows(newer.context, `select * from execution_integration_leases where workflow_id = '${WORKFLOW_ID}'`)).toEqual(newerClaimBefore);
  });

  test("a stopped replacement is refused before any mutation", async () => {
    const fixture = await workflowFixture("recovery-stopped-replacement");
    plantMergeClaim(fixture.context, { ownerEpoch: fixture.epoch, holder: COORDINATOR_ID });
    const before = await workflowFootprint(fixture.context);
    // An attestation that names the REPLACEMENT as stopped: the recovery must
    // refuse before binding, leaving every session/claim/business fact intact.
    const stoppedReplacement = await refusalOf(async () =>
      recoverExecutionCoordinator(domainContext(fixture.context, trustedCaller(RECOVERY_ID, "coordinator")), {
        expected: await liveWorkflowToken(fixture),
        operationId: "op-recover-stopped-replacement",
        priorSessionId: COORDINATOR_ID,
        reason: "coordinator stopped",
        attestation: attestation([COORDINATOR_ID, RECOVERY_ID]),
      }),
    );
    expect(stoppedReplacement.code).toBe("coordination.invalid-transition");
    expect(stoppedReplacement.message).toContain(RECOVERY_ID);
    expect(await workflowFootprint(fixture.context)).toEqual(before);
  });

  test("renewed stop evidence preserves the current binding, settles its predecessor claim and permits ordinary completion", async () => {
    const fixture = await workflowFixture("recovery-claim-continuation");
    // The fixture's plan checkout already carries the delivery branch.
    const sourcePath = fixture.planPath;
    const sourceSha = execFileSync("git", ["rev-parse", "HEAD"], { cwd: sourcePath, encoding: "utf8" }).trim();
    const harness = dirname(storeDbPath(fixture.context));
    writeText(join(harness, "plans", `${PLAN_ID}.md`), `# ${PLAN_ID}\n`);
    await mutateExecutionPlan(domainContext(fixture.context, fixture.coordinatorCaller), {
      operationId: "op-configure-source", planId: PLAN_ID,
      operation: { kind: "prepare", config: { worktreePath: sourcePath, workingBranch: SOURCE_BRANCH } },
    });
    await mutateExecutionPlan(domainContext(fixture.context, fixture.coordinatorCaller), {
      operationId: "op-start-source", planId: PLAN_ID,
      operation: { kind: "progress", progress: { status: "InProgress", summary: "reviewed source", evidence_paths: [] } },
    });
    plantMergeClaim(fixture.context, {
      ownerEpoch: fixture.epoch, holder: COORDINATOR_ID, claimed_at: "2026-01-02T05:00:00.000Z",
    });
    const replacement = trustedCaller(RECOVERY_ID, "coordinator");
    const initial = await recoverExecutionCoordinator(domainContext(fixture.context, replacement), {
      expected: workflowTokenOfRow(fixture.context), operationId: "op-recover-initial",
      priorSessionId: COORDINATOR_ID, reason: "coordinator stopped",
      attestation: attestation([COORDINATOR_ID]),
    });
    expect(await heldMergeClaim(fixture.context)).toMatchObject({
      holder: COORDINATOR_ID, plan_id: PLAN_ID, source_branch: SOURCE_BRANCH, target_branch: "main",
      claimed_at: "2026-01-02T05:00:00.000Z",
    });
    const bindingBefore = rows(fixture.context, "select * from execution_sessions order by session_id");
    const businessBefore = rows(fixture.context, "select * from execution_plans order by plan_id");
    const insufficientBefore = workflowFootprint(fixture.context);
    const insufficient = await refusalOf(() => recoverExecutionCoordinator(domainContext(fixture.context, replacement), {
      expected: workflowTokenOfRow(fixture.context), operationId: "op-recover-insufficient",
      priorSessionId: COORDINATOR_ID, reason: "renew stop evidence",
      attestation: attestation([COORDINATOR_ID]),
    }));
    expect(insufficient.code).toBe("coordination.invalid-transition");
    expect(insufficient.details.cause).toBe("the claim was taken after the attested stop");
    expect(workflowFootprint(fixture.context)).toEqual(insufficientBefore);

    // Equal instants with different offset spellings are applicable.
    const renewed = {
      expected: workflowTokenOfRow(fixture.context), operationId: "op-recover-claim-continuation",
      priorSessionId: COORDINATOR_ID, reason: "renew stop evidence",
      attestation: { ...attestation([COORDINATOR_ID]), attestedAt: "2026-01-02T06:00:00.000+01:00" },
    };
    const continuation = await recoverExecutionCoordinator(domainContext(fixture.context, replacement), renewed);
    expect(continuation.data).toEqual(initial.data);
    expect(continuation.token).toBe(initial.token);
    expect(rows(fixture.context, "select * from execution_sessions order by session_id")).toEqual(bindingBefore);
    expect(rows(fixture.context, "select * from execution_plans order by plan_id")).toEqual(businessBefore);
    expect(storedMergeClaim(fixture.context)).toMatchObject({
      status: "released", prior_holder: COORDINATOR_ID, released_by: RECOVERY_ID,
    });
    const renewedBeforeReplay = workflowFootprint(fixture.context);
    const replay = await recoverExecutionCoordinator(domainContext(fixture.context, replacement), renewed);
    expect(replay.replayed).toBe(true);
    expect(replay.data).toEqual(continuation.data);
    expect(replay.token).toBe(continuation.token);
    expect(workflowFootprint(fixture.context)).toEqual(renewedBeforeReplay);

    const reports = ["qc.md", "qc-consolidated.md", "qa.md"].map((name) => join(harness, "plans", PLAN_ID, name));
    reports.forEach((path) => writeText(path, "# Reviewed fixture evidence\n"));
    const evidence: CompletionEvidence = {
      source_sha: sourceSha, review_base: sourceSha, review_head: sourceSha,
      qc: { decision: "Approve", reports: [reports[0]!], consolidated: reports[1]! },
      acceptance: { gate: "pm-acceptance", decision: "pass", report: reports[2]! },
    };
    const complete = {
      operationId: "op-complete-recovered", planId: PLAN_ID,
      operation: { kind: "complete" as const, evidence },
    };
    const completed = await mutateExecutionPlan(domainContext(fixture.context, replacement), complete);
    expect(completed.data.plan.status).toBe("Done");
    expect(completed.data.coordination?.completion).toMatchObject({
      source_sha: sourceSha, completed_by: RECOVERY_ID,
      acceptance: { gate: "pm-acceptance", decision: "pass" },
    });
    const completedBeforeReplay = workflowFootprint(fixture.context);
    const completedReplay = await mutateExecutionPlan(domainContext(fixture.context, replacement), complete);
    expect(completedReplay.replayed).toBe(true);
    expect(completedReplay.data).toEqual(completed.data);
    expect(completedReplay.token).toBe(completed.token);
    expect(workflowFootprint(fixture.context)).toEqual(completedBeforeReplay);
  });

  test("interrupted integration completion refuses until the current replacement renews stop proof, then completes and replays", async () => {
    const fixture = await workflowFixture("recovery-integration-completion", [], "iteration");
    // The fixture's plan checkout already carries the delivery branch.
    const sourcePath = fixture.planPath;
    runGit(["-c", "user.email=t@t", "-c", "user.name=t", "commit", "-q", "--allow-empty", "-m", "reviewed source"], sourcePath);
    const sourceSha = execFileSync("git", ["rev-parse", "HEAD"], { cwd: sourcePath, encoding: "utf8" }).trim();
    const baseSha = execFileSync("git", ["rev-parse", "HEAD"], { cwd: fixture.integrationPath, encoding: "utf8" }).trim();
    seedDeliveryBase(fixture, baseSha);
    runGit(["-c", "user.email=t@t", "-c", "user.name=t", "merge", "-q", "--no-ff", sourceSha, "-m", "serial source merge"], fixture.integrationPath);
    const resultSha = publishDeliveryRef(fixture);
    const harness = dirname(storeDbPath(fixture.context));
    writeText(join(harness, "plans", `${PLAN_ID}.md`), `# ${PLAN_ID}\n`);
    await mutateExecutionPlan(domainContext(fixture.context, fixture.coordinatorCaller), {
      operationId: "op-integration-config", planId: PLAN_ID,
      operation: { kind: "prepare", config: { worktreePath: sourcePath, workingBranch: SOURCE_BRANCH } },
    });
    await mutateExecutionPlan(domainContext(fixture.context, fixture.coordinatorCaller), {
      operationId: "op-integration-start", planId: PLAN_ID,
      operation: { kind: "progress", progress: { status: "InProgress", summary: "source reviewed and merged", evidence_paths: [] } },
    });
    const reports = ["qc.md", "qc-consolidated.md", "qa.md"].map((name) => join(harness, "plans", PLAN_ID, name));
    reports.forEach((path) => writeText(path, "# Isolated review fixture\n"));
    const evidence: CompletionEvidence = {
      source_sha: sourceSha, review_base: baseSha, review_head: sourceSha,
      qc: { decision: "Approve", reports: [reports[0]!], consolidated: reports[1]! },
      acceptance: { gate: "pm-acceptance", decision: "pass", report: reports[2]! },
    };
    const complete = {
      operationId: "op-integration-complete", planId: PLAN_ID,
      operation: {
        kind: "complete" as const, evidence,
        delivery: { base_sha: baseSha, result_sha: resultSha, layer_ref: DELIVERY_REF },
      },
    };
    plantMergeClaim(fixture.context, {
      ownerEpoch: fixture.epoch, holder: COORDINATOR_ID,
      claimed_at: "2026-01-02T05:00:00.000Z", target_branch: "main",
    });
    const caller = trustedCaller(RECOVERY_ID, "coordinator");
    const initial = await recoverExecutionCoordinator(domainContext(fixture.context, caller), {
      expected: workflowTokenOfRow(fixture.context), operationId: "op-integration-recover",
      priorSessionId: COORDINATOR_ID, reason: "integration coordinator stopped",
      attestation: attestation([COORDINATOR_ID]),
    });
    const before = workflowFootprint(fixture.context);
    const blocked = await refusalOf(() => mutateExecutionPlan(domainContext(fixture.context, caller), complete));
    expect(blocked.code).toBe("coordination.merge-lease-stopped-owner");
    expect(blocked.details).toMatchObject({
      claim_plan_id: PLAN_ID, claim_holder: COORDINATOR_ID,
      claim_source_branch: SOURCE_BRANCH, claim_target_branch: "main",
    });
    expect(workflowFootprint(fixture.context)).toEqual(before);
    const insufficient = await refusalOf(() => recoverExecutionCoordinator(domainContext(fixture.context, caller), {
      expected: workflowTokenOfRow(fixture.context), operationId: "op-integration-insufficient",
      priorSessionId: COORDINATOR_ID, reason: "retry insufficient evidence", attestation: attestation([COORDINATOR_ID]),
    }));
    expect(insufficient.code).toBe("coordination.invalid-transition");
    expect(insufficient.details.cause).toBe("the claim was taken after the attested stop");
    expect(workflowFootprint(fixture.context)).toEqual(before);
    const sessionsBefore = rows(fixture.context, "select * from execution_sessions order by session_id");
    const rowsBefore = rows(fixture.context, "select * from execution_plans order by plan_id");
    const renewal = {
      expected: workflowTokenOfRow(fixture.context), operationId: "op-integration-renew",
      priorSessionId: COORDINATOR_ID, reason: "renew applicable stop evidence",
      attestation: { ...attestation([COORDINATOR_ID]), attestedAt: "2026-01-02T05:00:00.000Z" },
    };
    const renewed = await recoverExecutionCoordinator(domainContext(fixture.context, caller), renewal);
    expect(renewed.data).toEqual(initial.data);
    expect(renewed.token).toBe(initial.token);
    expect(rows(fixture.context, "select * from execution_sessions order by session_id")).toEqual(sessionsBefore);
    expect(rows(fixture.context, "select * from execution_plans order by plan_id")).toEqual(rowsBefore);
    const renewedBeforeReplay = workflowFootprint(fixture.context);
    const renewalReplay = await recoverExecutionCoordinator(domainContext(fixture.context, caller), renewal);
    expect(renewalReplay.replayed).toBe(true);
    expect(renewalReplay.data).toEqual(renewed.data);
    expect(renewalReplay.token).toBe(renewed.token);
    expect(workflowFootprint(fixture.context)).toEqual(renewedBeforeReplay);
    const completed = await mutateExecutionPlan(domainContext(fixture.context, caller), complete);
    expect(completed.data.plan.status).toBe("Done");
    expect(completed.data.coordination?.completion).toMatchObject({
      source_sha: sourceSha, completed_by: RECOVERY_ID,
      delivery: { base_sha: baseSha, result_sha: resultSha, layer_ref: DELIVERY_REF },
    });
    const completedBeforeReplay = workflowFootprint(fixture.context);
    const completionReplay = await mutateExecutionPlan(domainContext(fixture.context, caller), complete);
    expect(completionReplay.replayed).toBe(true);
    expect(completionReplay.data).toEqual(completed.data);
    expect(completionReplay.token).toBe(completed.token);
    expect(workflowFootprint(fixture.context)).toEqual(completedBeforeReplay);
  });

  for (const condition of ["current-holder", "foreign-holder", "missing-plan", "wrong-source", "wrong-target", "future-stop"] as const) {
    test(`claim renewal refuses ${condition} without changing binding, business, claim or receipts`, async () => {
      const fixture = await workflowFixture(`renewal-${condition}`);
      plantMergeClaim(fixture.context, {
        ownerEpoch: fixture.epoch, holder: COORDINATOR_ID, claimed_at: "2026-01-02T05:00:00.000Z",
      });
      const caller = trustedCaller(RECOVERY_ID, "coordinator");
      await recoverExecutionCoordinator(domainContext(fixture.context, caller), {
        expected: workflowTokenOfRow(fixture.context), operationId: "op-initial",
        priorSessionId: COORDINATOR_ID, reason: "replace stopped coordinator",
        attestation: attestation([COORDINATOR_ID]),
      });
      plantMergeClaim(fixture.context, {
        ownerEpoch: fixture.epoch,
        holder: condition === "current-holder" ? RECOVERY_ID : condition === "foreign-holder" ? "host-unrelated" : COORDINATOR_ID,
        claimed_at: "2026-01-02T05:00:00.000Z",
        plan_id: condition === "missing-plan" ? "unregistered-plan" : PLAN_ID,
        source_branch: condition === "wrong-source" ? "feature/unrelated" : SOURCE_BRANCH,
        target_branch: condition === "wrong-target" ? "integration/unrelated" : "main",
      });
      const before = workflowFootprint(fixture.context);
      const refused = await refusalOf(() => recoverExecutionCoordinator(domainContext(fixture.context, caller), {
        expected: workflowTokenOfRow(fixture.context), operationId: "op-renew",
        priorSessionId: COORDINATOR_ID, reason: "renew stop evidence",
        attestation: {
          ...attestation([COORDINATOR_ID]),
          attestedAt: condition === "future-stop" ? "2099-01-02T05:00:00.000Z" : "2026-01-02T05:00:00.000Z",
        },
      }));
      expect(refused.code).toBe("coordination.invalid-transition");
      expect(refused.details.claim).toMatchObject({
        holder: storedMergeClaim(fixture.context).holder,
        plan_id: storedMergeClaim(fixture.context).plan_id,
      });
      expect(workflowFootprint(fixture.context)).toEqual(before);
    });
  }

  test("an older predecessor receipt cannot authorize a later incarnation of the same session id", async () => {
    const fixture = await workflowFixture("renewal-old-incarnation");
    plantMergeClaim(fixture.context, {
      ownerEpoch: fixture.epoch, holder: COORDINATOR_ID, claimed_at: "2026-01-02T05:00:00.000Z",
    });
    for (const [prior, current, operationId] of [
      [COORDINATOR_ID, RECOVERY_ID, "op-a-to-b"],
      [RECOVERY_ID, "host-third", "op-b-to-c"],
      ["host-third", RECOVERY_ID, "op-c-to-b"],
    ]) {
      await recoverExecutionCoordinator(domainContext(fixture.context, trustedCaller(current!, "coordinator")), {
        expected: workflowTokenOfRow(fixture.context), operationId: operationId!,
        priorSessionId: prior!, reason: "replace stopped current coordinator", attestation: attestation([prior!]),
      });
    }
    const before = workflowFootprint(fixture.context);
    const refused = await refusalOf(() => recoverExecutionCoordinator(
      domainContext(fixture.context, trustedCaller(RECOVERY_ID, "coordinator")),
      {
        expected: workflowTokenOfRow(fixture.context), operationId: "op-old-chain",
        priorSessionId: COORDINATOR_ID, reason: "try older relationship",
        attestation: { ...attestation([COORDINATOR_ID]), attestedAt: "2026-01-02T05:00:00.000Z" },
      },
    ));
    expect(refused.code).toBe("coordination.invalid-transition");
    expect(refused.details).toMatchObject({
      workflow_id: WORKFLOW_ID, holder: RECOVERY_ID, named: COORDINATOR_ID,
    });
    expect(workflowFootprint(fixture.context)).toEqual(before);
  });

  test("a receipt from an earlier authority epoch cannot authorize the current binding", async () => {
    const fixture = await workflowFixture("renewal-old-epoch");
    plantMergeClaim(fixture.context, {
      ownerEpoch: fixture.epoch, holder: COORDINATOR_ID, claimed_at: "2026-01-02T05:00:00.000Z",
    });
    const caller = trustedCaller(RECOVERY_ID, "coordinator");
    await recoverExecutionCoordinator(domainContext(fixture.context, caller), {
      expected: workflowTokenOfRow(fixture.context), operationId: "op-old-epoch",
      priorSessionId: COORDINATOR_ID, reason: "replace stopped coordinator", attestation: attestation([COORDINATOR_ID]),
    });
    // An imported next-generation binding cannot borrow the old receipt.
    withRaw(fixture.context, (db) => {
      db.prepare("update store_meta set authority_epoch = authority_epoch + 1 where id = 1").run();
      db.prepare("update execution_sessions set epoch = epoch + 1 where session_id = ?").run(RECOVERY_ID);
    });
    const before = workflowFootprint(fixture.context);
    const refused = await refusalOf(() => recoverExecutionCoordinator(domainContext(fixture.context, caller), {
      expected: workflowTokenOfRow(fixture.context), operationId: "op-cross-epoch-renew",
      priorSessionId: COORDINATOR_ID, reason: "renew against old history",
      attestation: { ...attestation([COORDINATOR_ID]), attestedAt: "2026-01-02T05:00:00.000Z" },
    }));
    expect(refused.code).toBe("coordination.invalid-transition");
    expect(refused.details).toMatchObject({
      workflow_id: WORKFLOW_ID, holder: RECOVERY_ID, named: COORDINATOR_ID,
    });
    expect(workflowFootprint(fixture.context)).toEqual(before);
  });

  test("renewal settles only the addressed workflow when another workflow uses the same predecessor id", async () => {
    const fixture = await workflowFixture("renewal-foreign-workflow");
    plantMergeClaim(fixture.context, {
      ownerEpoch: fixture.epoch, holder: COORDINATOR_ID, claimed_at: "2026-01-02T05:00:00.000Z",
    });
    const caller = trustedCaller(RECOVERY_ID, "coordinator");
    await recoverExecutionCoordinator(domainContext(fixture.context, caller), {
      expected: workflowTokenOfRow(fixture.context), operationId: "op-initial",
      priorSessionId: COORDINATOR_ID, reason: "replace stopped coordinator", attestation: attestation([COORDINATOR_ID]),
    });
    const current = await readExecutionState(fixture.context);
    const otherId = "wf-other";
    const otherCaller: ExecutionCaller = { workflowId: otherId, sessionId: COORDINATOR_ID, role: "coordinator" };
    const other = await createExecutionWorkflow(domainContext(fixture.context, otherCaller), {
      expected: current.token, operationId: "op-register-other",
      entry: { id: otherId, type: "plan", started_at: TS, dir: `workflows/${otherId}` } as WorkflowEntry,
      snapshot: {
        ...current.data.workflows[0]!.state, id: otherId,
        branch: { base: "main", work: "feature/other", target: "main" },
        plans: [{ id: PLAN_ID, title: "other plan", file: `plans/${PLAN_ID}.md`, status: "InProgress",
          metadata: { working_branch: "feature/other" } }],
      } as WorkflowSnapshot,
    });
    await bindExecutionSession(domainContext(fixture.context, otherCaller), {
      workflowId: otherId, operationId: "op-bind-other",
      expected: other.data.workflows.find((workflow) => workflow.state.id === otherId)!.workflowToken,
    });
    withRaw(fixture.context, (db) => {
      db.prepare("insert into execution_integration_leases(workflow_id, revision, owner_epoch, lease_json) values (?, 1, ?, ?)").run(
        otherId, fixture.epoch, JSON.stringify({
          holder: COORDINATOR_ID, claimed_at: TS, plan_id: PLAN_ID,
          source_branch: "feature/other", target_branch: "main",
        }),
      );
    });
    const foreignBefore = rows(fixture.context, `select * from execution_integration_leases where workflow_id = '${otherId}'`);
    const foreignSession = rows(fixture.context, `select * from execution_sessions where workflow_id = '${otherId}'`);
    await recoverExecutionCoordinator(domainContext(fixture.context, caller), {
      expected: workflowTokenOfRow(fixture.context), operationId: "op-renew",
      priorSessionId: COORDINATOR_ID, reason: "renew applicable stop evidence",
      attestation: { ...attestation([COORDINATOR_ID]), attestedAt: "2026-01-02T05:00:00.000Z" },
    });
    expect(storedMergeClaim(fixture.context)).toMatchObject({ status: "released", prior_holder: COORDINATOR_ID });
    expect(rows(fixture.context, `select * from execution_integration_leases where workflow_id = '${otherId}'`)).toEqual(foreignBefore);
    expect(rows(fixture.context, `select * from execution_sessions where workflow_id = '${otherId}'`)).toEqual(foreignSession);
  });

  test("recovery invalidates the old reference, binds the caller and replays idempotently", async () => {
    const fixture = await workflowFixture("recovery-ok");
    const expected = await liveWorkflowToken(fixture);
    const replacement = trustedCaller(RECOVERY_ID, "coordinator");
    const call = (operationId: string) =>
      recoverExecutionCoordinator(domainContext(fixture.context, replacement), {
        expected,
        operationId,
        priorSessionId: COORDINATOR_ID,
        reason: "coordinator process stopped",
        attestation: attestation([COORDINATOR_ID]),
      });

    const receipt = await call("op-recover-ok");
    expect(receipt.replayed).toBe(false);
    expect(receipt.data).toEqual({
      storeId: fixture.storeId,
      epoch: fixture.epoch,
      workflowId: WORKFLOW_ID,
      role: "coordinator",
      sessionId: RECOVERY_ID,
    });

    // The store serves the replacement, and its binding is usable.
    const state = await readExecutionState(fixture.context);
    expect(state.data.workflows[0]!.coordinator).toEqual(receipt.data);
    const paused = await workflowMutation(fixture, "op-recovery-transition", {
      kind: "lifecycle",
      status: "paused",
      reason: "operator hold",
    }, { who: replacement, session: receipt.data });
    expect((paused.data.workflows[0]!.state as unknown as Record<string, unknown>).status).toBe("paused");

    // The old reference authorizes nothing any more.
    const revoked = await refusalOf(() =>
      workflowMutation(fixture, "op-recovery-old-ref", { kind: "lifecycle", status: "running", reason: "old identity returns" }),
    );
    expect(revoked.code).toBe("execution.session-unavailable");
    expect(sessionState(fixture.context, COORDINATOR_ID)).toBe("revoked");
    expect(sessionState(fixture.context, RECOVERY_ID)).toBe("active");

    // Replay: the same operation id returns its recorded receipt, advancing nothing.
    const before = await workflowFootprint(fixture.context);
    const replay = await call("op-recover-ok");
    expect(replay.replayed).toBe(true);
    expect(replay.data).toEqual(receipt.data);
    expect(await workflowFootprint(fixture.context)).toEqual(before);
  });

  test("a replay after another recovery replaced its binding names the held session and the stop/authorization prerequisite", async () => {
    const fixture = await workflowFixture("recovery-replay-stale-binding");
    const expected = await liveWorkflowToken(fixture);
    const replacement = trustedCaller(RECOVERY_ID, "coordinator");
    const call = () =>
      recoverExecutionCoordinator(domainContext(fixture.context, replacement), {
        expected,
        operationId: "op-recover-stale-binding",
        priorSessionId: COORDINATOR_ID,
        reason: "coordinator process stopped",
        attestation: attestation([COORDINATOR_ID]),
      });
    await call();
    await recoverExecutionCoordinator(domainContext(fixture.context, trustedCaller("host-successor", "coordinator")), {
      expected: workflowTokenOfRow(fixture.context),
      operationId: "op-recover-successor",
      priorSessionId: RECOVERY_ID,
      reason: "replacement process stopped",
      attestation: attestation([RECOVERY_ID]),
    });
    const stale = await refusalOf(call);
    expect(stale.code).toBe("execution.session-unavailable");
    expect(stale.message).toContain(`holds no ACTIVE coordinator session ${RECOVERY_ID}`);
    expect(stale.message).toContain(`first stop or reload the held session "host-successor"`);
    expect(stale.message).toContain("explicit operator authorization before the audited recovery");
    expect(stale.message).toContain(
      `mstar workflow resume --workflow ${WORKFLOW_ID} --prior-session "host-successor" --reason <text> --operation <id> --session-id <new-session-id>.`,
    );
  });
});

/* ------------------------------------------------------------------------ *
 * §4.2 a TERMINAL lifecycle's held integration lease
 * ------------------------------------------------------------------------ */

/**
 * The one repair a closed lifecycle admits: its header is frozen, its registry
 * membership is gone, and the integration lease a crash left behind is the only
 * ownership the Phase-6 gate still flags. Recovery releases that lease alone —
 * no rebind, no revoke, no header revision — and every other terminal request
 * keeps the closed-lifecycle refusal.
 */
describe("execution-coordinator-recovery: \u00A74.2 a terminal workflow's held lease is releasable", () => {
  test("an attested terminal release writes the released tombstone and leaves the header untouched", async () => {
    const fixture = await workflowFixture("terminal-lease-release");
    await workflowMutation(fixture, "op-terminal-stop", {
      kind: "lifecycle",
      status: "stopped",
      reason: "operator cancelled the lifecycle",
    });
    // The held lease a crash or a foreign writer left behind AFTER the terminal
    // close: the close itself never leaves one.
    plantMergeClaim(fixture.context, { ownerEpoch: fixture.epoch, holder: COORDINATOR_ID });
    const headerBefore = rows(
      fixture.context,
      `select revision, state_json from execution_workflows where workflow_id = '${WORKFLOW_ID}'`,
    );
    const sessionsBefore = rows(fixture.context, "select * from execution_sessions order by session_id");
    const dangling = await evaluatePostMergeCloseFromExecutionAuthority(fixture.context, WORKFLOW_ID);
    expect(dangling.violations.map((entry) => entry.code)).toContain("PHASE6_DANGLING_LEASE");

    const request = {
      expected: workflowTokenOfRow(fixture.context),
      operationId: "op-terminal-release",
      priorSessionId: COORDINATOR_ID,
      reason: "the stopped holder's lease is released",
      attestation: attestation([COORDINATOR_ID]),
    };
    const receipt = await recoverExecutionCoordinator(
      domainContext(fixture.context, trustedCaller(RECOVERY_ID, "coordinator")),
      request,
    );
    expect(receipt.replayed).toBe(false);
    expect(receipt.data).toEqual({
      storeId: fixture.storeId,
      epoch: fixture.epoch,
      workflowId: WORKFLOW_ID,
      role: "coordinator",
      sessionId: RECOVERY_ID,
    });
    expect(storedMergeClaim(fixture.context)).toMatchObject({
      status: "released",
      prior_holder: COORDINATOR_ID,
      released_by: RECOVERY_ID,
      release_reason: `terminal-release:${COORDINATOR_ID}`,
    });

    // Nothing else moved: the frozen header, every coordinator row and the
    // removed registry membership are exactly what the terminal close left.
    expect(rows(
      fixture.context,
      `select revision, state_json from execution_workflows where workflow_id = '${WORKFLOW_ID}'`,
    )).toEqual(headerBefore);
    expect(rows(fixture.context, "select * from execution_sessions order by session_id")).toEqual(sessionsBefore);
    expect(rows(
      fixture.context,
      `select count(*) as n from execution_registry where workflow_id = '${WORKFLOW_ID}'`,
    )).toEqual([{ n: 0 }]);

    // The Phase-6 gate reads the released tombstone as no dangling ownership.
    const cleared = await evaluatePostMergeCloseFromExecutionAuthority(fixture.context, WORKFLOW_ID);
    expect(cleared.violations.map((entry) => entry.code)).not.toContain("PHASE6_DANGLING_LEASE");

    // The terminal release is its own replay anchor: the same request returns
    // the recorded receipt and rewrites no provenance.
    const settled = storedMergeClaim(fixture.context);
    const replay = await recoverExecutionCoordinator(
      domainContext(fixture.context, trustedCaller(RECOVERY_ID, "coordinator")),
      request,
    );
    expect(replay.replayed).toBe(true);
    expect(replay.data).toEqual(receipt.data);
    expect(storedMergeClaim(fixture.context)).toEqual(settled);
    expect(rows(
      fixture.context,
      `select revision, state_json from execution_workflows where workflow_id = '${WORKFLOW_ID}'`,
    )).toEqual(headerBefore);
  });

  test("the terminal release refuses an unnamed, un-attested or foreign holder and a stale token", async () => {
    const fixture = await workflowFixture("terminal-lease-refusals");
    await workflowMutation(fixture, "op-terminal-stop-refusals", {
      kind: "lifecycle",
      status: "failed",
      reason: "operator cancelled the lifecycle",
    });
    plantMergeClaim(fixture.context, { ownerEpoch: fixture.epoch, holder: COORDINATOR_ID });
    const expected = workflowTokenOfRow(fixture.context);
    const recover = (input: {
      expected: ExecutionToken;
      operationId: string;
      priorSessionId: string | null;
      attestation: ActivationAttestation;
    }) => recoverExecutionCoordinator(domainContext(fixture.context, trustedCaller(RECOVERY_ID, "coordinator")), {
      ...input,
      reason: "release the held lease",
    });
    const heldBefore = storedMergeClaim(fixture.context);

    // The attestation does not name the lease's recorded holder.
    const unattested = await refusalOf(() => recover({
      expected,
      operationId: "op-terminal-unattested",
      priorSessionId: COORDINATOR_ID,
      attestation: attestation(["host-elsewhere"]),
    }));
    expect(unattested.code).toBe("coordination.invalid-transition");
    expect(unattested.message).toContain(COORDINATOR_ID);

    // The named identity is not the lease's holder.
    const foreign = await refusalOf(() => recover({
      expected,
      operationId: "op-terminal-foreign",
      priorSessionId: "host-ghost",
      attestation: attestation(["host-ghost"]),
    }));
    expect(foreign.code).toBe("coordination.invalid-transition");
    expect(foreign.details).toMatchObject({ holder: COORDINATOR_ID, named: "host-ghost" });

    // Claiming the lease is nameless while it records a holder.
    const nameless = await refusalOf(() => recover({
      expected,
      operationId: "op-terminal-nameless",
      priorSessionId: null,
      attestation: attestation([COORDINATOR_ID]),
    }));
    expect(nameless.code).toBe("coordination.invalid-transition");

    // A superseded workflow token is still the CAS.
    const stale = await refusalOf(() => recover({
      expected: executionToken("workflow", fixture.storeId, fixture.epoch, [WORKFLOW_ID], 1),
      operationId: "op-terminal-stale",
      priorSessionId: COORDINATOR_ID,
      attestation: attestation([COORDINATOR_ID]),
    }));
    expect(stale.code).toBe("execution.stale-token");

    expect(storedMergeClaim(fixture.context)).toEqual(heldBefore);
  });

  test("a claim taken after the attested stop is not released by the terminal route", async () => {
    const fixture = await workflowFixture("terminal-lease-uncovered");
    await workflowMutation(fixture, "op-terminal-stop-uncovered", {
      kind: "lifecycle",
      status: "stopped",
      reason: "operator cancelled the lifecycle",
    });
    plantMergeClaim(fixture.context, {
      ownerEpoch: fixture.epoch, holder: COORDINATOR_ID, claimed_at: "2099-01-01T00:00:00.000Z",
    });
    const heldBefore = storedMergeClaim(fixture.context);
    const uncovered = await refusalOf(() => recoverExecutionCoordinator(
      domainContext(fixture.context, trustedCaller(RECOVERY_ID, "coordinator")),
      {
        expected: workflowTokenOfRow(fixture.context),
        operationId: "op-terminal-uncovered",
        priorSessionId: COORDINATOR_ID,
        reason: "release a claim the stop does not cover",
        attestation: attestation([COORDINATOR_ID]),
      },
    ));
    expect(uncovered.code).toBe("coordination.invalid-transition");
    expect(uncovered.details.cause).toBe("the claim was taken after the attested stop");
    expect(storedMergeClaim(fixture.context)).toEqual(heldBefore);
  });

  test("a terminal lifecycle without a held lease keeps the closed-lifecycle refusal, and the active route is unchanged", async () => {
    const terminal = await workflowFixture("terminal-lease-absent");
    await workflowMutation(terminal, "op-terminal-stop-absent", {
      kind: "lifecycle",
      status: "stopped",
      reason: "operator cancelled the lifecycle",
    });
    const absentBefore = workflowFootprint(terminal.context);
    const refused = await refusalOf(() => recoverExecutionCoordinator(
      domainContext(terminal.context, trustedCaller(RECOVERY_ID, "coordinator")),
      {
        expected: workflowTokenOfRow(terminal.context),
        operationId: "op-terminal-no-lease",
        priorSessionId: COORDINATOR_ID,
        reason: "release an absent lease",
        attestation: attestation([COORDINATOR_ID]),
      },
    ));
    expect(refused.code).toBe("coordination.invalid-transition");
    expect(refused.message).toContain("closed lifecycle is never reopened");
    expect(refused.details.status).toBe("stopped");
    expect(workflowFootprint(terminal.context)).toEqual(absentBefore);

    // The ACTIVE route is untouched: the attested predecessor is replaced and
    // its claim settled by the same call that always did.
    const active = await workflowFixture("terminal-lease-active");
    plantMergeClaim(active.context, { ownerEpoch: active.epoch, holder: COORDINATOR_ID });
    const receipt = await recoverExecutionCoordinator(
      domainContext(active.context, trustedCaller(RECOVERY_ID, "coordinator")),
      {
        expected: workflowTokenOfRow(active.context),
        operationId: "op-active-recover",
        priorSessionId: COORDINATOR_ID,
        reason: "coordinator process stopped",
        attestation: attestation([COORDINATOR_ID]),
      },
    );
    expect(receipt.data.sessionId).toBe(RECOVERY_ID);
    expect(sessionState(active.context, COORDINATOR_ID)).toBe("revoked");
    expect(sessionState(active.context, RECOVERY_ID)).toBe("active");
    expect(storedMergeClaim(active.context)).toMatchObject({
      status: "released",
      prior_holder: COORDINATOR_ID,
      released_by: RECOVERY_ID,
    });
  });
});



/* ------------------------------------------------------------------------ *
 * E08 - the Prepare amendment's components on the ACTIVE DB route
 * ------------------------------------------------------------------------ */

describe("execution-workflow: the Prepare amendment's components on the ACTIVE route (E08)", () => {
  test("connected amendment - the active route applies ONE shared execution-policy rule and reports ONE component identity (A23)", async () => {
    const fixture = await workflowFixture("amendment-shared-rule");
    // The closed vocabulary is one rule for both routes: the active route accepts
    // exactly the values the file route's amendment accepts, and its receipt
    // names the component in the SAME vocabulary that amendment emits.
    for (const value of ["parallel", "serial"]) {
      const receipt = await workflowMutation(fixture, `op-amendment-policy-${value}`, {
        kind: "execution-policy",
        policy: { plan_parallelism: value, worktree_mode: "required" },
      });
      expect((receipt.data.workflows[0]!.state as unknown as Record<string, unknown>).execution_policy).toEqual({
        plan_parallelism: value,
        worktree_mode: "required",
      });
      expect(receipt.recovery?.applied).toEqual([`execution-policy ${value}`]);
      expect(receipt.recovery?.outcome).toBe("applied");
      expect(receipt.recovery?.commitState).toBe("committed");
    }
    const outsideTheSet = await refusalOf(() =>
      workflowMutation(fixture, "op-amendment-policy-outside", {
        kind: "execution-policy",
        policy: { plan_parallelism: "sequential" },
      }),
    );
    expect(outsideTheSet.code).toBe("coordination.invalid-input");

    // The integration-checkout component reports the same identity form, built
    // from the canonical checkout this operation records.
    const fresh = join(fixture.repoRoot, "wt-amendment-shared");
    runGit(["worktree", "add", "-q", "--detach", fresh], fixture.repoRoot);
    const moved = await workflowMutation(fixture, "op-amendment-worktree", {
      kind: "delivery-worktree",
      path: fresh,
    });
    expect(moved.recovery?.applied).toEqual([`delivery-worktree ${realpathSync(fresh)}`]);
    expect((moved.data.workflows[0]!.state as unknown as Record<string, unknown>).delivery_worktree_path).toBe(
      realpathSync(fresh),
    );
  });

  test("partial replay - the amendment's components commit once each on the active route and a retry duplicates nothing (A09/A28)", async () => {
    const fixture = await workflowFixture("amendment-components");
    const policy = { plan_parallelism: "parallel", worktree_mode: "required" };

    // Component 1: the policy - one accepted operation, one connected effect.
    const policyReceipt = await workflowMutation(fixture, "op-amendment-policy", { kind: "execution-policy", policy });
    expect(policyReceipt.replayed).toBe(false);
    expect(policyReceipt.recovery?.outcome).toBe("applied");
    expect(policyReceipt.recovery?.applied).toEqual(["execution-policy parallel"]);
    const afterPolicy = await workflowFootprint(fixture.context);

    // Component 2: the integration checkout. On this route each component is its
    // own transaction, so the second lands on top of the first and touches
    // neither its receipt nor its revision history.
    const fresh = join(fixture.repoRoot, "wt-amendment-2");
    runGit(["worktree", "add", "-q", "--detach", fresh], fixture.repoRoot);
    const pathReceipt = await workflowMutation(fixture, "op-amendment-worktree", {
      kind: "delivery-worktree",
      path: fresh,
    });
    expect(pathReceipt.replayed).toBe(false);
    expect(pathReceipt.recovery?.applied).toEqual([`delivery-worktree ${realpathSync(fresh)}`]);
    const afterBoth = await workflowFootprint(fixture.context);
    // Exactly ONE revision of the workflow and the store per applied component.
    expect(Number(afterBoth.workflow_revision)).toBe(Number(afterPolicy.workflow_revision) + 1);
    expect(Number(afterBoth.store_revision)).toBe(Number(afterPolicy.store_revision) + 1);
    expect(Number(afterBoth.operations)).toBe(Number(afterPolicy.operations) + 1);

    // A lost-response retry of the FIRST component - same operation id, the
    // tokens re-read - is the recorded receipt: no second mutation, no revision,
    // and NO applied component reported twice (the later component's commit does
    // not disturb the earlier one's receipt).
    const retry = await workflowMutation(fixture, "op-amendment-policy", { kind: "execution-policy", policy });
    expect(retry.replayed).toBe(true);
    expect(retry.token).toBe(policyReceipt.token);
    expect(retry.recovery?.outcome).toBe("already-satisfied");
    expect(retry.recovery?.applied).toEqual([]);
    expect(await workflowFootprint(fixture.context)).toEqual(afterBoth);
    const state = (await readExecutionState(fixture.context)).data.workflows[0]!.state as unknown as Record<string, unknown>;
    expect(state.execution_policy).toEqual(policy);
    expect(state.delivery_worktree_path).toBe(realpathSync(fresh));

    // Independence (A23): a component the route refuses writes nothing and never
    // rolls back the components that already committed.
    const otherRepo = realpathSync(mkdtempSync(join(ROOT, "amendment-foreign-")));
    runGit(["init", "-q", "-b", "main"], otherRepo);
    runGit(["-c", "user.email=t@t", "-c", "user.name=t", "commit", "-q", "--allow-empty", "-m", "init"], otherRepo);
    const refused = await refusalOf(() =>
      workflowMutation(fixture, "op-amendment-foreign", { kind: "delivery-worktree", path: otherRepo }),
    );
    expect(refused.code).toBe("coordination.scope-mismatch");
    const refusalRecovery = recoveryOf(refused.details);
    expect(refusalRecovery.commitState).toBe("none");
    expect(problemsOf(refusalRecovery).length).toBeGreaterThan(0);
    expect(await workflowFootprint(fixture.context)).toEqual(afterBoth);
    const settled = (await readExecutionState(fixture.context)).data.workflows[0]!.state as unknown as Record<string, unknown>;
    expect(settled.execution_policy).toEqual(policy);
    expect(settled.delivery_worktree_path).toBe(realpathSync(fresh));
  });

  test("connected amendment - an aliased checkout spelling reports the SAME component identity the FILE route emits (A23)", async () => {
    const fixture = await workflowFixture("amendment-alias-identity");
    const fresh = join(fixture.repoRoot, "wt-amendment-alias");
    runGit(["worktree", "add", "-q", "--detach", fresh], fixture.repoRoot);

    const receipt = await workflowMutation(fixture, "op-amendment-alias", {
      kind: "delivery-worktree",
      path: `${fresh}/.`,
    });
    expect(receipt.replayed).toBe(false);
    expect(receipt.recovery?.outcome).toBe("applied");
    expect(receipt.recovery?.applied).toEqual([`delivery-worktree ${realpathSync(fresh)}`]);
    const state = (await readExecutionState(fixture.context)).data.workflows[0]!.state as unknown as Record<string, unknown>;
    expect(state.delivery_worktree_path).toBe(realpathSync(fresh));

    // The CANONICAL spelling of that same checkout through a DISTINCT operation
    // id is a fresh operation: the intent is recomputed against the state this
    // transaction reads, so it re-applies the same canonical path under its own
    // receipt instead of being answered by an effect-held no-op.
    const afterAlias = await workflowFootprint(fixture.context);
    const repeat = await workflowMutation(fixture, "op-amendment-alias-repeat", {
      kind: "delivery-worktree",
      path: fresh,
    });
    expect(repeat.replayed).toBe(false);
    expect(repeat.recovery?.applied).toEqual([`delivery-worktree ${realpathSync(fresh)}`]);
    expect(repeat.recovery?.commitState).toBe("committed");
    expect(Number((await workflowFootprint(fixture.context)).workflow_revision)).toBe(
      Number(afterAlias.workflow_revision) + 1,
    );
  });
});

/* ------------------------------------------------------------------------ *
 * E10 - the terminal close's residue repair and its convergence (§R5/§R10, A20/A28)
 * ------------------------------------------------------------------------ */

describe("execution-close-composition: R10/A20 the terminal close's residue repair", () => {
  test("terminal cleanup: a terminal snapshot whose registry row remains is repaired, preserving its outcome (A20)", async () => {
    const fixture = await workflowFixture("close-residue");
    setRowStatus(fixture.context, PLAN_ID, "Done");
    const endedAt = "2026-01-05T06:07:08.000Z";
    // The residue a crashed or foreign writer leaves: the lifecycle already
    // records its terminal outcome and `ended_at`, while its ACTIVE registry row
    // remains. It is a valid terminal snapshot, so nothing here is a rewrite.
    withRaw(fixture.context, (db) => {
      db.prepare(
        "update execution_workflows set state_json = json_set(state_json, '$.status', 'completed', '$.ended_at', ?) " +
          "where workflow_id = ?",
      ).run(endedAt, WORKFLOW_ID);
    });
    const before = revisions(fixture.context);
    // §3.1 the CAS the close is admitted against, captured so the retry below is
    // an EXACT retry of the same request (the close's receipt token is the POST-
    // close ROOT token, which addresses a different kind).
    const expected = await liveWorkflowToken(fixture);

    const receipt = await workflowMutation(
      fixture,
      "op-close-residue",
      { kind: "lifecycle", status: "completed", reason: "residue repaired" },
      { expected },
    );
    expect(receipt.data.workflows.some((workflow) => workflow.state.id === WORKFLOW_ID)).toBe(false);
    const [stored] = rows(
      fixture.context,
      `select (select count(*) as n from execution_registry where workflow_id = '${WORKFLOW_ID}') as registered, ` +
        `(select json_extract(state_json, '$.status') from execution_workflows where workflow_id = '${WORKFLOW_ID}') as status, ` +
        `(select json_extract(state_json, '$.ended_at') from execution_workflows where workflow_id = '${WORKFLOW_ID}') as ended_at`,
    );
    expect(stored!.registered).toBe(0);
    // The recorded outcome and its time are PRESERVED, never rewritten.
    expect(stored!.status).toBe("completed");
    expect(stored!.ended_at).toBe(endedAt);
    expect(rows(fixture.context, `select count(*) as n from execution_operations where workflow_id = '${WORKFLOW_ID}'`)[0]!.n).toBe(1);
    // One accepted operation: the workflow and the store each advance once, and
    // the membership loss advances the root once.
    const after = revisions(fixture.context);
    expect(after).toEqual({ root: before.root + 1, store: before.store + 1, workflow: before.workflow + 1 });

    const retry = await workflowMutation(
      fixture,
      "op-close-residue",
      { kind: "lifecycle", status: "completed", reason: "residue repaired" },
      { expected },
    );
    expect(retry.replayed).toBe(true);
    expect(retry.data).toEqual(receipt.data);
    expect(revisions(fixture.context)).toEqual(after);
  });

  test("terminal cleanup: a different terminal outcome is never rewritten over the recorded one (A20)", async () => {
    const fixture = await workflowFixture("close-residue-outcome");
    setRowStatus(fixture.context, PLAN_ID, "Done");
    const endedAt = "2026-01-05T06:07:08.000Z";
    withRaw(fixture.context, (db) => {
      db.prepare(
        "update execution_workflows set state_json = json_set(state_json, '$.status', 'stopped', '$.ended_at', ?) " +
          "where workflow_id = ?",
      ).run(endedAt, WORKFLOW_ID);
    });
    const before = await workflowFootprint(fixture.context);

    // A closed lifecycle is never amended and its outcome is never rewritten -
    // only the restatement of the RECORDED status is its own membership repair.
    const refused = await refusalOf(() =>
      workflowMutation(fixture, "op-close-residue-rewrite", {
        kind: "lifecycle",
        status: "completed",
        reason: "claim it finished",
      }),
    );
    expect(refused.code).toBe("coordination.invalid-transition");
    expect(refused.message).toContain("never amended");
    expect(await workflowFootprint(fixture.context)).toEqual(before);

    const repaired = await workflowMutation(fixture, "op-close-residue-stop", {
      kind: "lifecycle",
      status: "stopped",
      reason: "residue repaired",
    });
    expect(repaired.data.workflows.some((workflow) => workflow.state.id === WORKFLOW_ID)).toBe(false);
    const [stored] = rows(
      fixture.context,
      `select json_extract(state_json, '$.status') as status, json_extract(state_json, '$.ended_at') as ended_at ` +
        `from execution_workflows where workflow_id = '${WORKFLOW_ID}'`,
    );
    expect(stored!.status).toBe("stopped");
    expect(stored!.ended_at).toBe(endedAt);
  });
});

/* ------------------------------------------------------------------------ *
 * §R11/A21/A28 the failed/stopped lifecycle of the DB authority
 * ------------------------------------------------------------------------ */

/** One workflow-level integration merge claim, planted raw (as the W4 fixtures do). */
function plantMergeClaim(context: StoreContext, input: {
  ownerEpoch: number; holder: string; status?: "held" | "released";
  claimed_at?: string; plan_id?: string; source_branch?: string; target_branch?: string;
}): void {
  withRaw(context, (db) => {
    db.prepare(
      "insert or replace into execution_integration_leases(workflow_id, revision, owner_epoch, lease_json) values (?, 1, ?, ?)",
    ).run(
      WORKFLOW_ID,
      input.ownerEpoch,
      JSON.stringify({
        holder: input.holder,
        claimed_at: input.claimed_at ?? TS,
        plan_id: input.plan_id ?? PLAN_ID,
        source_branch: input.source_branch ?? SOURCE_BRANCH,
        target_branch: input.target_branch ?? "main",
        ...(input.status === undefined ? {} : { status: input.status }),
      }),
    );
  });
}

/** The stored execution lease record of the fixture's plan, parsed. */


/** The stored integration merge claim of the fixture's workflow, parsed. */
function storedMergeClaim(context: StoreContext): Record<string, unknown> {
  const [row] = rows(
    context,
    `select lease_json from execution_integration_leases where workflow_id = '${WORKFLOW_ID}'`,
  );
  if (row === undefined) throw new Error("fixture: no integration merge lease row");
  return parsedJson(row!.lease_json);
}

/** A held relational claim must remain visible through the current authority. */
async function heldMergeClaim(context: StoreContext) {
  const current = await readExecutionState(context);
  const claim = current.data.workflows.find((workflow) => workflow.state.id === WORKFLOW_ID)?.integrationLease;
  expect(claim).not.toBeNull();
  expect<unknown>(claim).toEqual(storedMergeClaim(context));
  return claim;
}

/* ------------------------------------------------------------------------ *
 * § One resolver path (S2/E02): the SPARSE intent of the published DB verbs
 * ------------------------------------------------------------------------ */

/**
 * A DB fixture with the workflow's coordinator bound and its plan rows.
 *
 * A plan row is ordinary coordinator data addressed by an explicitly stated
 * `planId`; there is no per-plan session to bind and no sealed Assignment to
 * prepare. The worktree/branch scope an operation reads comes from the row's own
 * metadata, so the fixture needs no separate configuration step.
 */
async function preparedPlanFixture(
  label: string,
  additionalPlanIds: readonly string[] = [],
): Promise<{
  context: StoreContext;
  harnessRoot: string;
  coordinatorCaller: ExecutionCaller;
  coordinator: ExecutionSessionRef;
}> {
  const fixture = await workflowFixture(label, additionalPlanIds);
  const harnessRoot = realpathSync(dirname(storeDbPath(fixture.context)));
  for (const planId of [PLAN_ID, ...additionalPlanIds]) {
    const planPath = join(harnessRoot, "plans", `${planId}.md`);
    mkdirSync(dirname(planPath), { recursive: true });
    writeText(planPath, `# ${planId}\n`);
  }
  return {
    context: fixture.context,
    harnessRoot,
    coordinatorCaller: fixture.coordinatorCaller,
    coordinator: fixture.coordinator,
  };
}

/** One plan-progress operation, identical for the strict and the sparse call. */
const SPARSE_PROGRESS: { kind: "progress"; progress: PlanProgress } = {
  kind: "progress",
  progress: { status: "InProgress", summary: "sparse intent", evidence_paths: [] },
};

describe("execution-intent-sparse: One resolver path (S2/E02)", () => {
  test("a sparse workflow intent omitting the session, the token and the workflow id reaches the same result (A02)", async () => {
    // Only the intent's own operation is stated. The engine resolves the
    // CURRENT authority route, the trusted coordinator's OWN live binding and
    // the workflow token of the record that read returned - and the receipt's
    // semantic fingerprint is built from the intent alone, so the same sparse
    // call replays its own receipt instead of writing twice.
    const specified = await workflowFixture("sparse-workflow-specified");
    const specifiedReceipt = await workflowMutation(specified, "op-sparse-specified", {
      kind: "phase",
      phase: "phase-2-execute",
      compassPath: specified.compassPath,
    });

    const sparse = await workflowFixture("sparse-workflow-resolved");
    const sparseCall = (operationId: string) =>
      mutateExecutionWorkflow(domainContext(sparse.context, sparse.coordinatorCaller), {
        operationId,
        operation: { kind: "phase", phase: "phase-2-execute", compassPath: sparse.compassPath },
      });

    const sparseReceipt = await sparseCall("op-sparse-resolved");

    expect(sparseReceipt.replayed).toBe(false);
    expect(sparseReceipt.data.workflows[0]!.state.phase).toBe(specifiedReceipt.data.workflows[0]!.state.phase);
    expect(sparseReceipt.recovery?.outcome).toBe(specifiedReceipt.recovery?.outcome);
    expect(sparseReceipt.recovery?.warnings).toEqual([]);
    expect(sparseReceipt.data.workflows[0]!.workflowToken).toBe(await liveWorkflowToken(sparse));

    const repeated = await sparseCall("op-sparse-resolved");
    expect(repeated.replayed).toBe(true);
    expect(repeated.data.workflows[0]!.state.phase).toBe("phase-2-execute");
  });

  test("a sparse plan intent omitting the session and the token reaches the same result (A02)", async () => {
    const specified = await preparedPlanFixture("sparse-plan-specified");
    const specifiedReceipt = await mutateExecutionPlan(domainContext(specified.context, specified.coordinatorCaller), {
      operationId: "op-plan-specified",
      session: specified.coordinator,
      expected: (await readExecutionPlan(domainContext(specified.context, specified.coordinatorCaller), specified.coordinator, PLAN_ID)).token,
      planId: PLAN_ID,
      operation: SPARSE_PROGRESS,
    });

    const sparse = await preparedPlanFixture("sparse-plan-resolved");
    // The session reference and the plan token are omitted and resolved. The
    // PLAN ID is always stated: no caller binding names a plan any more, so a
    // coordinator selects the row with every call.
    const sparseReceipt = await mutateExecutionPlan(domainContext(sparse.context, sparse.coordinatorCaller), {
      operationId: "op-plan-sparse",
      planId: PLAN_ID,
      operation: SPARSE_PROGRESS,
    });

    expect(sparseReceipt.replayed).toBe(false);
    expect(sparseReceipt.data.plan.status).toBe(specifiedReceipt.data.plan.status);
    expect(sparseReceipt.data.coordination?.progress?.summary).toBe(specifiedReceipt.data.coordination?.progress?.summary);
    expect(sparseReceipt.recovery?.outcome).toBe(specifiedReceipt.recovery?.outcome);
    expect(sparseReceipt.recovery?.warnings).toEqual([]);
    const stored = await readExecutionPlan(domainContext(sparse.context, sparse.coordinatorCaller), sparse.coordinator, PLAN_ID);
    expect((stored.data.plan as { status?: unknown }).status).toBe("InProgress");
  });

  test("a plan intent that omits the plan id refuses instead of selecting a plan", async () => {
    const fixture = await preparedPlanFixture("sparse-plan-missing-id");
    const before = await workflowFootprint(fixture.context);
    const refusal = await refusalOf(() =>
      mutateExecutionPlan(domainContext(fixture.context, fixture.coordinatorCaller), {
        operationId: "op-plan-no-id",
        operation: SPARSE_PROGRESS,
      } as never),
    );
    expect(refusal.code).toBe("coordination.invalid-input");
    expect(await workflowFootprint(fixture.context)).toEqual(before);
  });

  test("a sparse plan-authority call resolves the coordinator's own binding and the plan's own token (A02)", async () => {
    const fixture = await preparedPlanFixture("sparse-authority");
    const strict = await readExecutionPlan(domainContext(fixture.context, fixture.coordinatorCaller), fixture.coordinator, PLAN_ID);
    const before = await workflowFootprint(fixture.context);
    const strictWitness = await withExecutionPlanAuthority(
      domainContext(fixture.context, fixture.coordinatorCaller),
      {
        session: fixture.coordinator,
        expected: (await readExecutionPlan(domainContext(fixture.context, fixture.coordinatorCaller), fixture.coordinator, PLAN_ID)).token,
        planId: PLAN_ID,
        operation: SPARSE_PROGRESS,
      },
      (witness) => witness,
    );
    const sparseWitness: ExecutionPlanWitness = await withExecutionPlanAuthority(
      domainContext(fixture.context, fixture.coordinatorCaller),
      { planId: PLAN_ID, operation: SPARSE_PROGRESS },
      (witness) => witness,
    );

    expect(sparseWitness.workflowId).toBe(strictWitness.workflowId);
    expect(sparseWitness.planId).toBe(PLAN_ID);
    expect(sparseWitness.token).toBe(strictWitness.token);
    expect(sparseWitness.token).toBe(strict.token);
    expect(sparseWitness.session).toEqual(strictWitness.session);
    expect(sparseWitness.session.sessionId).toBe(COORDINATOR_ID);
    // Both calls are read-only transitions: resolving the sparse intent wrote
    // nothing - the row, its revisions and the session rows are untouched.
    expect(await workflowFootprint(fixture.context)).toEqual(before);
    expect((await readExecutionPlan(domainContext(fixture.context, fixture.coordinatorCaller), fixture.coordinator, PLAN_ID)).token).toBe(strict.token);
  });

  test("a sparse workflow intent on a root whose authority is not the ACTIVE store refuses without falling back", async () => {
    // § One resolver path: the CURRENT route decides, and a control root whose
    // authority is not the ACTIVE execution store answers on the files route -
    // so a sparse DB intent refuses `execution.not-active` rather than falling
    // back to the file route or inventing a binding to derive from.
    const workspace = realpathSync(mkdtempSync(join(ROOT, "sparse-no-authority-")));
    mkdirSync(join(workspace, ".mstar"), { recursive: true });
    const context: StoreContext = { harnessDir: join(workspace, ".mstar") };
    const refusal = await refusalOf(() =>
      mutateExecutionWorkflow(domainContext(context, trustedCaller(COORDINATOR_ID, "coordinator")), {
        operationId: "op-sparse-uninitialized",
        operation: { kind: "phase", phase: "phase-2-execute", compassPath: join(workspace, ".mstar", COMPASS_REF) },
      }),
    );
    expect(refusal.code).toBe("store.not-initialized");
  });
});

/* ------------------------------------------------------------------------ *
 * §3 the delivery-anchor repair
 * ------------------------------------------------------------------------ */

describe("execution-workflow: \u00A73 the delivery-anchor repair", () => {
  test("a registered workflow's anchors are corrected member by member and repaired again later", async () => {
    const fixture = await workflowFixture("delivery-anchors");
    const initial = (await readExecutionState(fixture.context)).data.workflows[0]!.state as unknown as Record<string, unknown>;
    expect(initial.branch).toMatchObject({ base: "main", work: SOURCE_BRANCH, target: "main" });

    const receipt = await workflowMutation(fixture, "op-anchors-pair", {
      kind: "delivery-anchors",
      branch: { work: "fix/registered-by-mistake", target: "release" },
      reason: "the registered delivery branch was the delivery target",
    });
    expect(receipt.replayed).toBe(false);
    const state = receipt.data.workflows[0]!.state as unknown as Record<string, unknown>;
    // Merged, not replaced: the anchors named here move, and every member the
    // operation does NOT name keeps the value the header already carried.
    expect(state.branch).toEqual({
      base: "main",
      work: "fix/registered-by-mistake",
      target: "release",
    });
    // The anchors it named are the only identity values that moved.
    expect(identityAnchors(state)).toEqual({
      ...identityAnchors(initial),
      branch: {
        base: "main",
        work: "fix/registered-by-mistake",
        target: "release",
      },
    });
    // The reason is part of the RECORDED intent, not decoration: reusing this
    // operation id with a different reason is a different request, disclosed as
    // a conflict instead of replayed as the first repair.
    const conflicting = await refusalOf(() =>
      workflowMutation(fixture, "op-anchors-pair", {
        kind: "delivery-anchors",
        branch: { work: "fix/registered-by-mistake", target: "release" },
        reason: "a different reason for the same anchors",
      }),
    );
    expect(conflicting.code).toBe("execution.operation-conflict");

    // One anchor is repairable on its own: the anchor the operation does not
    // name keeps the value the workflow already registers.
    const single = await workflowMutation(fixture, "op-anchors-target", {
      kind: "delivery-anchors",
      branch: { target: "main" },
      reason: "the target was wrong too",
    });
    expect((single.data.workflows[0]!.state as unknown as Record<string, unknown>).branch).toEqual({
      base: "main",
      work: "fix/registered-by-mistake",
      target: "main",
    });

    // Revisable and repeatable: a third correction on the same RUNNING workflow
    // is a fresh operation — no create-only rule, no precondition tying the
    // anchors to the row's recorded working branch.
    const again = await workflowMutation(fixture, "op-anchors-again", {
      kind: "delivery-anchors",
      branch: { work: SOURCE_BRANCH },
      reason: "restore the registered delivery branch now that the row branch is known",
    });
    expect(again.replayed).toBe(false);
    expect(again.recovery?.outcome).toBe("applied");
    expect((again.data.workflows[0]!.state as unknown as Record<string, unknown>).branch).toEqual({
      base: "main",
      work: SOURCE_BRANCH,
      target: "main",
    });
  });

  test("the retired source spelling is not a delivery-branch read alias", () => {
    expect(deliveryBranchOf({ source: SOURCE_BRANCH, target: "main" })).toBeUndefined();
    expect(deliveryBranchOf({ work: SOURCE_BRANCH, target: "main" })).toBe(SOURCE_BRANCH);
  });

  test("an iteration workflow's base and target anchors survive a single-anchor correction", async () => {
    const fixture = await workflowFixture("delivery-anchors-iteration", [], "iteration");
    withRaw(fixture.context, (db) => {
      const row = db.prepare("select state_json from execution_workflows where workflow_id = ?").get(WORKFLOW_ID) as { state_json: string };
      const state = JSON.parse(row.state_json) as Record<string, unknown>;
      state.delivery = { head_ref: DELIVERY_REF };
      db.prepare("update execution_workflows set state_json = ? where workflow_id = ?").run(JSON.stringify(state), WORKFLOW_ID);
    });
    const initial = (await readExecutionState(fixture.context)).data.workflows[0]!.state as unknown as Record<string, unknown>;
    expect(initial.branch).toMatchObject({ base: "main", target: "main" });
    expect(deliveryAnchors(initial as unknown as WorkflowSnapshot, PLAN_ID)).toEqual({
      headRef: DELIVERY_REF,
      worktreePath: fixture.integrationPath,
    });

    const repaired = await workflowMutation(fixture, "op-anchors-iteration", {
      kind: "delivery-anchors",
      branch: { target: "release" },
      reason: "the iteration's delivery target was registered on the wrong branch",
    });
    expect(repaired.replayed).toBe(false);
    const state = repaired.data.workflows[0]!.state as unknown as Record<string, unknown>;
    expect(state.branch).toEqual({
      base: "main",
      target: "release",
    });
    expect(state.delivery).toEqual({ head_ref: DELIVERY_REF });
    expect(deliveryAnchors(state as unknown as WorkflowSnapshot, PLAN_ID)).toEqual({
      headRef: DELIVERY_REF,
      worktreePath: fixture.integrationPath,
    });

    // Revisable and repeatable: a further correction preserves what it does not
    // name just the same.
    const repeated = await workflowMutation(fixture, "op-anchors-iteration-again", {
      kind: "delivery-anchors",
      branch: { target: "release/v2" },
      reason: "the delivery target moved to its own branch",
    });
    expect((repeated.data.workflows[0]!.state as unknown as Record<string, unknown>).branch).toEqual({
      base: "main",
      target: "release/v2",
    });
  });

  test("a repair may name only the anchor members its own lifecycle type carries", async () => {
    const fixture = await workflowFixture("delivery-anchors-type-members", [], "iteration");
    const before = await workflowFootprint(fixture.context);
    const workRefusal = await refusalOf(() =>
      workflowMutation(fixture, "op-anchors-iteration-work", {
        kind: "delivery-anchors",
        branch: { work: "fix/wrong-type" },
        reason: "the delivery branch of another lifecycle type",
      }),
    );
    expect(workRefusal.code).toBe("coordination.invalid-transition");
    expect(workRefusal.message).toContain('type "iteration"');
    expect(workRefusal.message).toContain("branch.work");
    expect(workRefusal.message).toContain("branch.base | branch.target");
    expect(await workflowFootprint(fixture.context)).toEqual(before);

    // The anchors the type DOES carry stay revisable, and the header never gains
    // the `work` key the repair refused.
    const based = await workflowMutation(fixture, "op-anchors-iteration-base", {
      kind: "delivery-anchors",
      branch: { base: "release/root" },
      reason: "the iteration's creation anchor was registered on the wrong branch",
    });
    const iterationBranch = (based.data.workflows[0]!.state as unknown as Record<string, unknown>).branch as Record<string, unknown>;
    expect(iterationBranch).toEqual({ base: "release/root", target: "main" });
    expect(Object.hasOwn(iterationBranch, "work")).toBe(false);

    const planFixture = await workflowFixture("delivery-anchors-type-members-plan");
    const plan = await workflowMutation(planFixture, "op-anchors-plan-all", {
      kind: "delivery-anchors",
      branch: { base: "release/root", work: "fix/repointed", target: "release" },
      reason: "all three anchors of a plan lifecycle are revisable together",
    });
    expect((plan.data.workflows[0]!.state as unknown as Record<string, unknown>).branch).toEqual({
      base: "release/root",
      work: "fix/repointed",
      target: "release",
    });

    const integrationRefusal = await refusalOf(() =>
      workflowMutation(fixture, "op-anchors-iteration-integration", {
        kind: "delivery-anchors",
        branch: { integration: "integration/retired" },
        reason: "the retired integration anchor is not writable here",
      } as never),
    );
    expect(integrationRefusal.code).toBe("coordination.forbidden-field");
  });

  test("the delivery worktree guard requires a detached checkout exactly at the layer ref commit", () => {
    const repo = realpathSync(mkdtempSync(join(ROOT, "delivery-guard-")));
    runGit(["init", "-q", "-b", "main"], repo);
    runGit(["-c", "user.email=t@t", "-c", "user.name=t", "commit", "-q", "--allow-empty", "-m", "init"], repo);
    runGit(["branch", "iteration-stack/wf-guard/s1", "main"], repo);
    const worktreePath = join(repo, "wt-delivery");
    runGit(["worktree", "add", "-q", "--detach", worktreePath], repo);
    const tip = headOf(worktreePath);
    const accepted = assertDetachedDeliveryCheckout({ worktreePath }, PLAN_ID, tip);
    expect(accepted.clean).toBe(true);
    runGit(["checkout", "-q", "-b", "feature/attached"], worktreePath);
    expect(() => assertDetachedDeliveryCheckout({ worktreePath }, PLAN_ID, tip)).toThrowError(/never branch-attached/);
    runGit(["checkout", "-q", "--detach", "main"], worktreePath);
    runGit(["-c", "user.email=t@t", "-c", "user.name=t", "commit", "-q", "--allow-empty", "-m", "target work"], repo);
    expect(() => assertDetachedDeliveryCheckout({ worktreePath }, PLAN_ID, headOf(repo))).toThrowError(/not the layer ref commit/);
  });

  test("an anchorless, empty or reason-less repair is refused with no mutation", async () => {
    const fixture = await workflowFixture("delivery-anchors-refusals");
    const before = await workflowFootprint(fixture.context);
    const cases: ReadonlyArray<readonly [string, unknown, string]> = [
      ["both anchors absent", { kind: "delivery-anchors", branch: {}, reason: "operator correction" }, "coordination.invalid-input"],
      ["no branch member", { kind: "delivery-anchors", reason: "operator correction" }, "coordination.invalid-input"],
      ["an empty work", { kind: "delivery-anchors", branch: { work: "   " }, reason: "operator correction" }, "coordination.invalid-input"],
      ["a non-string target", { kind: "delivery-anchors", branch: { target: 42 }, reason: "operator correction" }, "coordination.invalid-input"],
      ["no reason", { kind: "delivery-anchors", branch: { work: "fix/corrected" } }, "coordination.invalid-input"],
      ["an empty reason", { kind: "delivery-anchors", branch: { work: "fix/corrected" }, reason: "" }, "coordination.invalid-input"],
      // A member key inside the pair is the shared exact-key refusal, so the
      // pair can never become a partial header patch by another name.
      ["a key the pair does not own", { kind: "delivery-anchors", branch: { work: "fix/corrected", integration: "x" }, reason: "operator correction" }, "coordination.forbidden-field"],
      // The deprecated spelling is a READ alias only: the operation names `work`,
      // so a row can never be given both spellings of its delivery branch.
      ["the deprecated source spelling", { kind: "delivery-anchors", branch: { source: "fix/corrected" }, reason: "operator correction" }, "coordination.forbidden-field"],
    ];
    for (const [label, operation, code] of cases) {
      const refusal = await refusalOf(() => workflowMutation(fixture, `op-anchors-${label}`, operation as never));
      expect(`${label} -> ${refusal.code}`).toBe(`${label} -> ${code}`);
    }
    expect(await workflowFootprint(fixture.context)).toEqual(before);
  });

  test("a closed lifecycle keeps refusing the repair through the pre-existing amend guard", async () => {
    const fixture = await workflowFixture("delivery-anchors-terminal");
    // The state the workflow-wide amend guard is reachable from: the header
    // already records its terminal outcome while its ACTIVE registry row remains
    // (the residue a crashed close leaves). A FULLY closed workflow refuses
    // earlier, in address resolution - `coordination.workflow-not-found`, the
    // refusal the terminal-close case above already asserts - so no repair
    // reaches a retained history header.
    withRaw(fixture.context, (db) => {
      db.prepare(
        "update execution_workflows set state_json = json_set(state_json, '$.status', 'stopped', '$.ended_at', ?) where workflow_id = ?",
      ).run("2026-01-05T06:07:08.000Z", WORKFLOW_ID);
    });
    const before = await workflowFootprint(fixture.context);
    const refusal = await refusalOf(() =>
      workflowMutation(fixture, "op-anchors-closed", {
        kind: "delivery-anchors",
        branch: { work: "fix/corrected" },
        reason: "correct the anchor after the close",
      }),
    );
    // The repair carries no terminal-state rule of its own: the guard that
    // already refuses every other operation kind refuses this one too, naming
    // the status it observed.
    expect(refusal.code).toBe("coordination.invalid-transition");
    expect(refusal.details.status).toBe("stopped");
    expect(await workflowFootprint(fixture.context)).toEqual(before);
  });
});

/* see docs/specs/architecture/store-authority.md - §3 the accepted-snapshot repair */

const REVIEWED_REF = `iteration-stack/${WORKFLOW_ID}/s2`;
const TIP_REF = `iteration-stack/${WORKFLOW_ID}/s3`;

/** see docs/specs/architecture/store-authority.md - one object of this repository, built without moving any checked-out branch. */
function commitFrom(fixture: Fixture, commit: string, parent: string, message: string): string {
  return execFileSync(
    "git",
    ["-c", "user.email=t@t", "-c", "user.name=t", "commit-tree", `${commit}^{tree}`, "-p", parent, "-m", message],
    { cwd: fixture.repoRoot, encoding: "utf8" },
  ).trim();
}

/**
 * see docs/specs/architecture/store-authority.md - the state the repair exists for: `s1` was accepted and landed, the reviewed
 * line advanced with `s2` (landed too), and a same-tree successor `s3` is the
 * current delivery tip. The recorded accepted floor still names `s1`, whose
 * delivered content the target no longer carries verbatim, so the close is
 * blocked until the floor is replaced.
 */
async function snapshotWorld(
  label: string,
  options: { landReviewed?: boolean } = {},
): Promise<{ fixture: Fixture; base: string; accepted: string; reviewed: string; tip: string }> {
  const fixture = await workflowFixture(label, [], "iteration");
  const base = headOf(fixture.integrationPath);
  writeText(join(fixture.integrationPath, "layer.txt"), "layer one\n");
  runGit(["add", "-A"], fixture.integrationPath);
  runGit(["-c", "user.email=t@t", "-c", "user.name=t", "commit", "-q", "-m", "layer one"], fixture.integrationPath);
  const accepted = publishDeliveryRef(fixture, DELIVERY_REF);
  runGit(["-c", "user.email=t@t", "-c", "user.name=t", "merge", "-q", "--no-ff", "-m", "land layer one", DELIVERY_REF], fixture.repoRoot);
  writeText(join(fixture.integrationPath, "layer.txt"), "layer two\n");
  runGit(["add", "-A"], fixture.integrationPath);
  runGit(["-c", "user.email=t@t", "-c", "user.name=t", "commit", "-q", "-m", "layer two"], fixture.integrationPath);
  const reviewed = publishDeliveryRef(fixture, REVIEWED_REF);
  if (options.landReviewed !== false) {
    runGit(["-c", "user.email=t@t", "-c", "user.name=t", "merge", "-q", "--no-ff", "-m", "land layer two", REVIEWED_REF], fixture.repoRoot);
  }
  runGit(["-c", "user.email=t@t", "-c", "user.name=t", "commit", "-q", "--allow-empty", "-m", "close successor"], fixture.integrationPath);
  const tip = publishDeliveryRef(fixture, TIP_REF);
  seedDelivery(fixture, {
    head_ref: TIP_REF,
    head_sha: tip,
    accepted_floor: { head_ref: DELIVERY_REF, head_sha: accepted },
    base_sha: base,
  });
  setRowStatus(fixture.context, PLAN_ID, "Done");
  return { fixture, base, accepted, reviewed, tip };
}

describe("execution-workflow: \u00A73 the accepted-snapshot repair", () => {
  test("a newer accepted snapshot replaces the floor, preserves every other fact and unblocks the close", async () => {
    const { fixture, base, reviewed, tip } = await snapshotWorld("delivery-snapshot-valid");
    const before = (await readExecutionState(fixture.context)).data.workflows[0]!.state as unknown as Record<string, unknown>;
    const planRowsBefore = rows(fixture.context, `select * from execution_plans where workflow_id = '${WORKFLOW_ID}' order by plan_id`);

    // see docs/specs/architecture/store-authority.md - before repair, the stale accepted snapshot's delivered content is not
    // carried at the target, so verifyDeliveryEvidence emits the advisory warning and snapshotRepairAdmissibility reports descendant repair.
    const snapshotBefore = await readWorkflowSnapshot(fixture);
    const precheck = verifyDeliveryEvidence(snapshotBefore);
    expect(precheck.violations).toEqual([]);
    expectMergeUnverifiedWarning({ recovery: { warnings: precheck.warnings } }, "main", headOf(fixture.repoRoot));
    expect(snapshotRepairAdmissibility(snapshotBefore)).toEqual({ descendant: true, rewritten: false });

    const operation: WorkflowExecutionOperation = {
      kind: "delivery-snapshot",
      head_ref: REVIEWED_REF,
      head_sha: reviewed,
      reason: "the reviewed delivery line advanced past the first accepted snapshot",
    };
    const repaired = await workflowMutation(fixture, "op-snapshot-repair", operation);
    expect(repaired.replayed).toBe(false);
    const state = repaired.data.workflows[0]!.state as unknown as Record<string, unknown>;
    // see docs/specs/architecture/store-authority.md - only the accepted floor moved: the delivery head, the base pin, the branch
    // anchors and every plan row are exactly as they were recorded.
    expect(state.delivery).toEqual({
      head_ref: TIP_REF,
      head_sha: tip,
      accepted_floor: { head_ref: REVIEWED_REF, head_sha: reviewed },
      base_sha: base,
    });
    expect(state.delivery).not.toEqual(before.delivery);
    expect(state.branch).toEqual(before.branch);
    expect(state.status).toBe("running");
    expect(rows(fixture.context, `select * from execution_plans where workflow_id = '${WORKFLOW_ID}' order by plan_id`)).toEqual(planRowsBefore);

    // see docs/specs/architecture/store-authority.md - an identical operation id replays its recorded receipt; the floor it
    // already records is never re-proved against the moved snapshot.
    const replayed = await workflowMutation(fixture, "op-snapshot-repair", operation);
    expect(replayed.replayed).toBe(true);
    expect((replayed.data.workflows[0]!.state as unknown as Record<string, unknown>).delivery).toEqual(state.delivery);

    const closed = await workflowMutation(fixture, "op-snapshot-repair-close", {
      kind: "lifecycle",
      status: "completed",
      reason: "the repaired accepted snapshot is landed",
    });
    expect(closed.data.workflows.some((workflow) => workflow.state.id === WORKFLOW_ID)).toBe(false);
  });

  test("a same, older, non-descendant, foreign or unpublished replacement refuses with the footprint unchanged", async () => {
    const { fixture, base, accepted, reviewed } = await snapshotWorld("delivery-snapshot-refusals");
    const before = await workflowFootprint(fixture.context);
    const side = commitFrom(fixture, accepted, base, "a side commit sharing the pre-acceptance tree");
    const olderRef = publishLayerAt(fixture, `iteration-stack/${WORKFLOW_ID}/s0`, base);
    const sideRef = publishLayerAt(fixture, `iteration-stack/${WORKFLOW_ID}/s7`, side);
    const cases: ReadonlyArray<readonly [string, WorkflowExecutionOperation, string, string?]> = [
      ["the recorded snapshot itself", { kind: "delivery-snapshot", head_ref: DELIVERY_REF, head_sha: accepted, reason: "no advance" }, "coordination.invalid-transition"],
      ["a commit older than the snapshot", { kind: "delivery-snapshot", head_ref: olderRef, head_sha: base, reason: "a rewind" }, "coordination.invalid-transition"],
      ["a side commit outside the line", { kind: "delivery-snapshot", head_ref: sideRef, head_sha: side, reason: "a foreign history" }, "coordination.invalid-transition"],
      ["a foreign workflow layer ref", { kind: "delivery-snapshot", head_ref: "iteration-stack/wf-foreign/s2", head_sha: reviewed, reason: "another workflow's layer" }, "coordination.delivery-diverged"],
      // see docs/specs/architecture/store-authority.md - the ref and the submitted sha are one pair: a
      // ref the checkout does not carry publishes nothing, and a ref at another commit is a different layer.
      ["a head ref the checkout does not carry", { kind: "delivery-snapshot", head_ref: `iteration-stack/${WORKFLOW_ID}/s9`, head_sha: reviewed, reason: "a ref nobody created" }, "coordination.delivery-diverged", "does not exist in"],
      ["a head ref that publishes another commit", { kind: "delivery-snapshot", head_ref: DELIVERY_REF, head_sha: reviewed, reason: "a ref/commit pair that never existed" }, "coordination.delivery-diverged", "resolves to"],
    ];
    for (const [index, [label, operation, code, fragment]] of cases.entries()) {
      const refusal = await refusalOf(() => workflowMutation(fixture, `op-snapshot-refuse-${index}`, operation));
      expect(`${label} -> ${refusal.code}`).toBe(`${label} -> ${code}`);
      if (fragment !== undefined) expect(`${label} -> ${refusal.message}`).toContain(fragment);
    }
    expect(await workflowFootprint(fixture.context)).toEqual(before);
  });

  test("a replacement off the delivery line or not yet on the target refuses", async () => {
    const onLine = await snapshotWorld("delivery-snapshot-off-line");
    const offLine = commitFrom(onLine.fixture, onLine.reviewed, onLine.reviewed, "a sibling of the delivery tip");
    const offLineRef = publishLayerAt(onLine.fixture, `iteration-stack/${WORKFLOW_ID}/s8`, offLine);
    const beforeOff = await workflowFootprint(onLine.fixture.context);
    const offLineRefusal = await refusalOf(() =>
      workflowMutation(onLine.fixture, "op-snapshot-off-line", {
        kind: "delivery-snapshot",
        head_ref: offLineRef,
        head_sha: offLine,
        reason: "a layer the recorded delivery line does not contain",
      }),
    );
    expect(offLineRefusal.code).toBe("coordination.invalid-transition");
    expect(offLineRefusal.message).toContain("is not on this iteration's recorded delivery line");
    expect(await workflowFootprint(onLine.fixture.context)).toEqual(beforeOff);

    const unmerged = await snapshotWorld("delivery-snapshot-unmerged", { landReviewed: false });
    const beforeUnmerged = await workflowFootprint(unmerged.fixture.context);
    const unmergedRefusal = await refusalOf(() =>
      workflowMutation(unmerged.fixture, "op-snapshot-unmerged", {
        kind: "delivery-snapshot",
        head_ref: REVIEWED_REF,
        head_sha: unmerged.reviewed,
        reason: "a layer the recorded delivery target does not contain",
      }),
    );
    expect(unmergedRefusal.code).toBe("coordination.invalid-transition");
    expect(unmergedRefusal.message).toContain("is not contained in the recorded delivery target");
    expect(await workflowFootprint(unmerged.fixture.context)).toEqual(beforeUnmerged);
  });

  test("a plan workflow, a non-running iteration, an unfinished iteration or a floorless record refuses", async () => {
    const plan = await workflowFixture("delivery-snapshot-plan-type");
    const beforePlan = await workflowFootprint(plan.context);
    const planRefusal = await refusalOf(() =>
      workflowMutation(plan, "op-snapshot-plan-type", {
        kind: "delivery-snapshot",
        head_ref: DELIVERY_REF,
        head_sha: headOf(plan.integrationPath),
        reason: "a plan workflow records no accepted close snapshot",
      }),
    );
    expect(planRefusal.code).toBe("coordination.invalid-transition");
    expect(planRefusal.message).toContain('type "plan"');
    expect(await workflowFootprint(plan.context)).toEqual(beforePlan);

    const paused = await snapshotWorld("delivery-snapshot-paused");
    withRaw(paused.fixture.context, (db) => {
      db.prepare("update execution_workflows set state_json = json_set(state_json, '$.status', 'paused') where workflow_id = ?").run(WORKFLOW_ID);
    });
    const beforePaused = await workflowFootprint(paused.fixture.context);
    const pausedRefusal = await refusalOf(() =>
      workflowMutation(paused.fixture, "op-snapshot-paused", {
        kind: "delivery-snapshot",
        head_ref: REVIEWED_REF,
        head_sha: paused.reviewed,
        reason: "the iteration is not running",
      }),
    );
    expect(pausedRefusal.code).toBe("coordination.invalid-transition");
    expect(pausedRefusal.details.status).toBe("paused");
    expect(await workflowFootprint(paused.fixture.context)).toEqual(beforePaused);

    const unfinished = await snapshotWorld("delivery-snapshot-unfinished");
    setRowStatus(unfinished.fixture.context, PLAN_ID, "Todo");
    const beforeUnfinished = await workflowFootprint(unfinished.fixture.context);
    const unfinishedRefusal = await refusalOf(() =>
      workflowMutation(unfinished.fixture, "op-snapshot-unfinished", {
        kind: "delivery-snapshot",
        head_ref: REVIEWED_REF,
        head_sha: unfinished.reviewed,
        reason: "a row is still open",
      }),
    );
    expect(unfinishedRefusal.code).toBe("coordination.invalid-transition");
    expect(unfinishedRefusal.details.not_done_plan_ids).toEqual([PLAN_ID]);
    expect(await workflowFootprint(unfinished.fixture.context)).toEqual(beforeUnfinished);

    const floorless = await snapshotWorld("delivery-snapshot-floorless");
    seedDelivery(floorless.fixture, { head_ref: TIP_REF, head_sha: floorless.tip });
    const beforeFloorless = await workflowFootprint(floorless.fixture.context);
    const floorlessRefusal = await refusalOf(() =>
      workflowMutation(floorless.fixture, "op-snapshot-floorless", {
        kind: "delivery-snapshot",
        head_ref: REVIEWED_REF,
        head_sha: floorless.reviewed,
        reason: "there is no accepted snapshot to replace",
      }),
    );
    expect(floorlessRefusal.code).toBe("coordination.invalid-transition");
    expect(floorlessRefusal.message).toContain("records no accepted delivery snapshot");
    expect(await workflowFootprint(floorless.fixture.context)).toEqual(beforeFloorless);
  }, 20_000);

  test("the delivery target is resolved remote-first, so a stale local head cannot shadow the fetched remote", async () => {
    const { fixture, base, reviewed } = await snapshotWorld("delivery-snapshot-remote-first");
    const landed = execFileSync("git", ["rev-parse", "refs/heads/main"], { cwd: fixture.repoRoot, encoding: "utf8" }).trim();
    runGit(["update-ref", "refs/remotes/origin/main", landed], fixture.repoRoot);
    runGit(["update-ref", "refs/heads/main", base], fixture.repoRoot);
    // see docs/specs/architecture/store-authority.md - fails first against a local-first resolution: the stale local head does not contain the replacement.
    expect(gitStatus(["merge-base", "--is-ancestor", reviewed, "refs/heads/main"], fixture.repoRoot)).not.toBe(0);
    const repaired = await workflowMutation(fixture, "op-snapshot-remote-first", {
      kind: "delivery-snapshot",
      head_ref: REVIEWED_REF,
      head_sha: reviewed,
      reason: "the fetched target already carries the reviewed layer",
    });
    const state = repaired.data.workflows[0]!.state as unknown as Record<string, unknown>;
    expect(state.delivery).toMatchObject({ accepted_floor: { head_ref: REVIEWED_REF, head_sha: reviewed } });
  });

  test("a locally advanced but unmerged target is not an accepted landing", async () => {
    const { fixture, base, reviewed } = await snapshotWorld("delivery-snapshot-local-ahead");
    runGit(["update-ref", "refs/heads/main", reviewed], fixture.repoRoot);
    runGit(["update-ref", "refs/remotes/origin/main", base], fixture.repoRoot);
    const before = await workflowFootprint(fixture.context);
    const refusal = await refusalOf(() => workflowMutation(fixture, "op-snapshot-local-ahead", {
      kind: "delivery-snapshot",
      head_ref: REVIEWED_REF,
      head_sha: reviewed,
      reason: "the local target carries it without an upstream landing",
    }));
    expect(refusal.code).toBe("coordination.invalid-transition");
    expect(refusal.message).toContain("is not contained in the recorded delivery target");
    expect(await workflowFootprint(fixture.context)).toEqual(before);
  });

  test("the ref-to-commit proof reads refs/heads, never a same-named tag", async () => {
    const shadowed = await snapshotWorld("delivery-snapshot-tag-shadow");
    // see docs/specs/architecture/store-authority.md - a same-named tag resolves ahead of refs/heads in a short-name lookup, at another commit.
    runGit(["update-ref", `refs/tags/${REVIEWED_REF}`, shadowed.accepted], shadowed.fixture.repoRoot);
    const repaired = await workflowMutation(shadowed.fixture, "op-snapshot-tag-shadow", {
      kind: "delivery-snapshot",
      head_ref: REVIEWED_REF,
      head_sha: shadowed.reviewed,
      reason: "the local branch publishes the reviewed layer",
    });
    expect((repaired.data.workflows[0]!.state as unknown as Record<string, unknown>).delivery)
      .toMatchObject({ accepted_floor: { head_ref: REVIEWED_REF, head_sha: shadowed.reviewed } });

    const tagOnly = await snapshotWorld("delivery-snapshot-tag-only");
    const tagRef = `iteration-stack/${WORKFLOW_ID}/s5`;
    runGit(["update-ref", `refs/tags/${tagRef}`, tagOnly.reviewed], tagOnly.fixture.repoRoot);
    const before = await workflowFootprint(tagOnly.fixture.context);
    const refusal = await refusalOf(() => workflowMutation(tagOnly.fixture, "op-snapshot-tag-only", {
      kind: "delivery-snapshot",
      head_ref: tagRef,
      head_sha: tagOnly.reviewed,
      reason: "a tag is not the workflow's layer ref",
    }));
    expect(refusal.code).toBe("coordination.delivery-diverged");
    expect(refusal.message).toContain("does not exist in");
    expect(await workflowFootprint(tagOnly.fixture.context)).toEqual(before);
  }, 20_000);

  test("the commit window refuses a vanished checkout, a moved target ref or a changed header fact with no write", async () => {
    const operationFor = (reviewed: string): WorkflowExecutionOperation => ({
      kind: "delivery-snapshot",
      head_ref: REVIEWED_REF,
      head_sha: reviewed,
      reason: "a replacement the commit window must still prove",
    });

    const vanished = await snapshotWorld("delivery-snapshot-gap-checkout");
    const beforeVanished = await workflowFootprint(vanished.fixture.context);
    const away = `${vanished.fixture.integrationPath}.moved`;
    setWorkflowWitnessGapForTest(() => renameSync(vanished.fixture.integrationPath, away));
    try {
      const refusal = await refusalOf(() => workflowMutation(vanished.fixture, "op-snapshot-gap-checkout", operationFor(vanished.reviewed)));
      expect(refusal.code).toBe("coordination.delivery-unresolved");
      expect(refusal.message).toContain("disappeared after the replacement was proved");
    } finally {
      setWorkflowWitnessGapForTest(undefined);
      renameSync(away, vanished.fixture.integrationPath);
    }
    expect(await workflowFootprint(vanished.fixture.context)).toEqual(beforeVanished);

    const moved = await snapshotWorld("delivery-snapshot-gap-target");
    const mainTip = execFileSync("git", ["rev-parse", "refs/heads/main"], { cwd: moved.fixture.repoRoot, encoding: "utf8" }).trim();
    const beforeMoved = await workflowFootprint(moved.fixture.context);
    setWorkflowWitnessGapForTest(() => runGit(["update-ref", "refs/heads/main", moved.base], moved.fixture.repoRoot));
    try {
      const refusal = await refusalOf(() => workflowMutation(moved.fixture, "op-snapshot-gap-target", operationFor(moved.reviewed)));
      expect(refusal.code).toBe("coordination.delivery-diverged");
      expect(refusal.message).toContain("moved from");
    } finally {
      setWorkflowWitnessGapForTest(undefined);
      runGit(["update-ref", "refs/heads/main", mainTip], moved.fixture.repoRoot);
    }
    expect(await workflowFootprint(moved.fixture.context)).toEqual(beforeMoved);

    const headerDrift = async (label: string, sql: string, code: string, fragment: string): Promise<void> => {
      const world = await snapshotWorld(label);
      const [row] = rows(world.fixture.context, `select state_json from execution_workflows where workflow_id = '${WORKFLOW_ID}'`);
      const before = await workflowFootprint(world.fixture.context);
      setWorkflowWitnessGapForTest(() => {
        withRaw(world.fixture.context, (db) => { db.prepare(sql).run(WORKFLOW_ID); });
      });
      try {
        const refusal = await refusalOf(() => workflowMutation(world.fixture, `op-${label}`, operationFor(world.reviewed)));
        expect(`${label} -> ${refusal.code}`).toBe(`${label} -> ${code}`);
        expect(`${label} -> ${refusal.message}`).toContain(fragment);
      } finally {
        setWorkflowWitnessGapForTest(undefined);
        withRaw(world.fixture.context, (db) => {
          db.prepare("update execution_workflows set state_json = ? where workflow_id = ?").run(String(row!.state_json), WORKFLOW_ID);
        });
      }
      expect(await workflowFootprint(world.fixture.context)).toEqual(before);
    };
    await headerDrift("gap-status", "update execution_workflows set state_json = json_set(state_json, '$.status', 'paused') where workflow_id = ?", "coordination.invalid-transition", "RUNNING iteration");
    await headerDrift("gap-type", "update execution_workflows set state_json = json_set(state_json, '$.type', 'plan') where workflow_id = ?", "coordination.invalid-transition", "RUNNING iteration");
    await headerDrift("gap-worktree", "update execution_workflows set state_json = json_set(state_json, '$.delivery_worktree_path', '/tmp/elsewhere') where workflow_id = ?", "coordination.delivery-diverged", "reselected");
    await headerDrift("gap-target-anchor", "update execution_workflows set state_json = json_set(state_json, '$.branch.target', 'release') where workflow_id = ?", "coordination.delivery-diverged", "target anchor changed");

    const unfinished = await snapshotWorld("delivery-snapshot-gap-row");
    const beforeUnfinished = await workflowFootprint(unfinished.fixture.context);
    setWorkflowWitnessGapForTest(() => setRowStatus(unfinished.fixture.context, PLAN_ID, "Todo"));
    try {
      const refusal = await refusalOf(() => workflowMutation(unfinished.fixture, "op-snapshot-gap-row", operationFor(unfinished.reviewed)));
      expect(refusal.code).toBe("coordination.invalid-transition");
      expect(refusal.details.not_done_plan_ids).toEqual([PLAN_ID]);
    } finally {
      setWorkflowWitnessGapForTest(undefined);
      setRowStatus(unfinished.fixture.context, PLAN_ID, "Done");
    }
    expect(await workflowFootprint(unfinished.fixture.context)).toEqual(beforeUnfinished);
  }, 30_000);

  test("a missing delivery checkout names the delivery registration flag", async () => {
    const world = await snapshotWorld("delivery-snapshot-missing-checkout");
    withRaw(world.fixture.context, (db) => {
      db.prepare("update execution_workflows set state_json = json_set(state_json, '$.delivery_worktree_path', ?) where workflow_id = ?")
        .run(join(world.fixture.repoRoot, "wt-missing-delivery"), WORKFLOW_ID);
    });
    const before = await workflowFootprint(world.fixture.context);
    const refusal = await refusalOf(() => workflowMutation(world.fixture, "op-snapshot-missing-checkout", {
      kind: "delivery-snapshot",
      head_ref: REVIEWED_REF,
      head_sha: world.reviewed,
      reason: "the recorded checkout is gone",
    }));
    expect(refusal.code).toBe("coordination.delivery-unresolved");
    expect(refusal.message).toContain("mstar worktree register --workflow <workflow-id> --path <path> --delivery --reason <text>");
    expect(refusal.message).not.toContain("--purpose");
    expect(await workflowFootprint(world.fixture.context)).toEqual(before);
  });
});

const REWRITE_REF = `iteration-stack/${WORKFLOW_ID}/s2`;

/**
 * see docs/specs/architecture/store-authority.md - the rewritten-layer state: the accepted
 * snapshot is the previous delivery head, the layer ref now names a landed
 * successor that no longer contains it, and the base pin is present.
 */
async function rewriteWorld(
  label: string,
  options: { floor?: boolean; landing?: "merge" | "squash" | "none"; previousSha?: string } = {},
): Promise<{ fixture: Fixture; base: string; previous: string; landed: string; landedRef: string }> {
  const fixture = await workflowFixture(label, [], "iteration");
  const base = headOf(fixture.integrationPath);
  writeText(join(fixture.integrationPath, "layer.txt"), "accepted layer\n");
  runGit(["add", "-A"], fixture.integrationPath);
  runGit(["-c", "user.email=t@t", "-c", "user.name=t", "commit", "-q", "-m", "accepted layer"], fixture.integrationPath);
  const previous = headOf(fixture.integrationPath);
  runGit(["update-ref", `refs/heads/${DELIVERY_REF}`, previous], fixture.repoRoot);
  runGit(["reset", "-q", "--hard", base], fixture.integrationPath);
  writeText(join(fixture.integrationPath, "layer.txt"), "rewritten layer\n");
  runGit(["add", "-A"], fixture.integrationPath);
  runGit(["-c", "user.email=t@t", "-c", "user.name=t", "commit", "-q", "-m", "rewritten layer"], fixture.integrationPath);
  const landed = headOf(fixture.integrationPath);
  const landedRef = REWRITE_REF;
  runGit(["update-ref", `refs/heads/${landedRef}`, landed], fixture.repoRoot);
  if (options.landing === "merge") {
    runGit(["-c", "user.email=t@t", "-c", "user.name=t", "merge", "-q", "--no-ff", "-m", "land rewritten layer", landedRef], fixture.repoRoot);
  } else if (options.landing === "squash") {
    const squash = execFileSync(
      "git",
      ["-c", "user.email=t@t", "-c", "user.name=t", "commit-tree", `${landed}^{tree}`, "-p", base, "-m", "squash rewritten layer"],
      { cwd: fixture.repoRoot, encoding: "utf8" },
    ).trim();
    runGit(["update-ref", "refs/heads/main", squash], fixture.repoRoot);
  }
  const previousSha = options.previousSha ?? previous;
  seedDelivery(fixture, options.floor === true
    ? {
        head_ref: landedRef,
        head_sha: landed,
        accepted_floor: { head_ref: DELIVERY_REF, head_sha: previousSha },
        base_sha: base,
      }
    : { head_ref: landedRef, head_sha: previousSha, base_sha: base });
  setRowStatus(fixture.context, PLAN_ID, "Done");
  return { fixture, base, previous, landed, landedRef };
}

function rewriteOperation(
  world: { landedRef: string; landed: string },
  reason = "the delivery line was rewritten after acceptance",
): Extract<WorkflowExecutionOperation, { kind: "delivery-snapshot" }> {
  return { kind: "delivery-snapshot", head_ref: world.landedRef, head_sha: world.landed, reason, accept_rewritten: true };
}

describe("execution-workflow: \u00A74.1 the rewritten-layer accepted-snapshot recovery", () => {
  test("a floorless rewrite records the landed layer with provenance and unblocks the close", async () => {
    const world = await rewriteWorld("rewrite-floorless", { landing: "merge" });
    const before = (await readExecutionState(world.fixture.context)).data.workflows[0]!.state as unknown as Record<string, unknown>;
    const planRowsBefore = rows(world.fixture.context, `select * from execution_plans where workflow_id = '${WORKFLOW_ID}' order by plan_id`);

    const snapshotBefore = await readWorkflowSnapshot(world.fixture);
    const precheck = verifyDeliveryEvidence(snapshotBefore);
    expect(precheck.violations).toEqual([]);
    expectMergeUnverifiedWarning({ recovery: { warnings: precheck.warnings } }, "main", headOf(world.fixture.repoRoot));
    expect(snapshotRepairAdmissibility(snapshotBefore)).toEqual({ descendant: false, rewritten: true });

    const operation = rewriteOperation(world);
    const repaired = await workflowMutation(world.fixture, "op-rewrite-floorless", operation);
    expect(repaired.replayed).toBe(false);
    const state = repaired.data.workflows[0]!.state as unknown as Record<string, unknown>;
    expect(state.delivery).toEqual({
      head_ref: world.landedRef,
      head_sha: world.landed,
      accepted_floor: { head_ref: world.landedRef, head_sha: world.landed },
      base_sha: world.base,
      snapshot_rewrite: {
        previous_head_ref: world.landedRef,
        previous_head_sha: world.previous,
        previous_floor: false,
        reason: operation.reason,
        operation_id: "op-rewrite-floorless",
      },
    });
    expect(state.branch).toEqual(before.branch);
    expect(state.status).toBe("running");
    expect(rows(world.fixture.context, `select * from execution_plans where workflow_id = '${WORKFLOW_ID}' order by plan_id`)).toEqual(planRowsBefore);

    const closed = await workflowMutation(world.fixture, "op-rewrite-floorless-close", {
      kind: "lifecycle",
      status: "completed",
      reason: "the rewritten accepted snapshot is landed",
    });
    expect(closed.data.workflows.some((workflow) => workflow.state.id === WORKFLOW_ID)).toBe(false);
  }, 20_000);

  test("a floor-present rewrite replaces the accepted floor and records previous_floor true", async () => {
    const world = await rewriteWorld("rewrite-floor-present", { floor: true, landing: "merge" });
    const operation = rewriteOperation(world);
    const repaired = await workflowMutation(world.fixture, "op-rewrite-floor-present", operation);
    const state = repaired.data.workflows[0]!.state as unknown as Record<string, unknown>;
    expect(state.delivery).toEqual({
      head_ref: world.landedRef,
      head_sha: world.landed,
      accepted_floor: { head_ref: world.landedRef, head_sha: world.landed },
      base_sha: world.base,
      snapshot_rewrite: {
        previous_head_ref: DELIVERY_REF,
        previous_head_sha: world.previous,
        previous_floor: true,
        reason: operation.reason,
        operation_id: "op-rewrite-floor-present",
      },
    });
  });

  test("a previous accepted object absent from the checkout still recovers", async () => {
    const missing = "deadbeef".repeat(5);
    const world = await rewriteWorld("rewrite-missing-previous", { landing: "merge", previousSha: missing });
    const operation = rewriteOperation(world);
    const repaired = await workflowMutation(world.fixture, "op-rewrite-missing-previous", operation);
    const state = repaired.data.workflows[0]!.state as unknown as Record<string, unknown>;
    expect(state.delivery).toEqual({
      head_ref: world.landedRef,
      head_sha: world.landed,
      accepted_floor: { head_ref: world.landedRef, head_sha: world.landed },
      base_sha: world.base,
      snapshot_rewrite: {
        previous_head_ref: world.landedRef,
        previous_head_sha: missing,
        previous_floor: false,
        reason: operation.reason,
        operation_id: "op-rewrite-missing-previous",
      },
    });
  });

  test("a squash-landed rewritten layer proves through the squash route", async () => {
    const world = await rewriteWorld("rewrite-squash", { landing: "squash" });
    const repaired = await workflowMutation(world.fixture, "op-rewrite-squash", rewriteOperation(world));
    const state = repaired.data.workflows[0]!.state as unknown as Record<string, unknown>;
    expect(state.delivery).toMatchObject({
      head_ref: world.landedRef,
      head_sha: world.landed,
      accepted_floor: { head_ref: world.landedRef, head_sha: world.landed },
      base_sha: world.base,
    });

    const closed = await workflowMutation(world.fixture, "op-rewrite-squash-close", {
      kind: "lifecycle",
      status: "completed",
      reason: "the squash-landed accepted snapshot is proven",
    });
    expect(closed.data.workflows.some((workflow) => workflow.state.id === WORKFLOW_ID)).toBe(false);
  });

  test("an unlanded rewritten layer refuses with the merge-unproven detail and no write", async () => {
    const world = await rewriteWorld("rewrite-unlanded", { landing: "none" });
    const before = await workflowFootprint(world.fixture.context);
    const refusal = await refusalOf(() =>
      workflowMutation(world.fixture, "op-rewrite-unlanded", rewriteOperation(world)),
    );
    expect(refusal.code).toBe("coordination.invalid-transition");
    expect(refusal.details.code).toBe("PHASE6_DELIVERY_MERGE_UNPROVEN");
    expect(await workflowFootprint(world.fixture.context)).toEqual(before);
  });

  test("a ref/commit mismatch, a foreign or nonexistent ref, a base-only candidate and a non-descendant of the pin refuse with no write", async () => {
    const world = await rewriteWorld("rewrite-refusals", { landing: "merge" });
    const baseRef = `iteration-stack/${WORKFLOW_ID}/s8`;
    const sideRef = `iteration-stack/${WORKFLOW_ID}/s7`;
    publishLayerAt(world.fixture, baseRef, world.base);
    const orphan = execFileSync(
      "git",
      ["-c", "user.email=t@t", "-c", "user.name=t", "commit-tree", `${world.base}^{tree}`, "-m", "orphan layer"],
      { cwd: world.fixture.repoRoot, encoding: "utf8" },
    ).trim();
    publishLayerAt(world.fixture, sideRef, orphan);
    const before = await workflowFootprint(world.fixture.context);
    const cases: ReadonlyArray<readonly [string, WorkflowExecutionOperation, string, string?]> = [
      ["a head_sha that is not a commit", { kind: "delivery-snapshot", head_ref: world.landedRef, head_sha: "ab".repeat(20), reason: "a commit the checkout does not carry", accept_rewritten: true }, "coordination.delivery-unresolved", "not a commit"],
      ["a ref/commit mismatch", { kind: "delivery-snapshot", head_ref: world.landedRef, head_sha: world.base, reason: "the ref points at another commit", accept_rewritten: true }, "coordination.delivery-diverged", "resolves to"],
      ["a foreign workflow layer ref", { kind: "delivery-snapshot", head_ref: "iteration-stack/wf-foreign/s2", head_sha: world.landed, reason: "another workflow's layer", accept_rewritten: true }, "coordination.delivery-diverged", "not this workflow's layer ref"],
      ["a nonexistent layer ref", { kind: "delivery-snapshot", head_ref: `iteration-stack/${WORKFLOW_ID}/s9`, head_sha: world.landed, reason: "a ref nobody created", accept_rewritten: true }, "coordination.delivery-diverged", "does not exist in"],
      ["the base commit itself", { kind: "delivery-snapshot", head_ref: baseRef, head_sha: world.base, reason: "the base is not a replacement", accept_rewritten: true }, "coordination.delivery-diverged", "does not strictly descend"],
      ["a non-descendant of the base pin", { kind: "delivery-snapshot", head_ref: sideRef, head_sha: orphan, reason: "an orphan layer", accept_rewritten: true }, "coordination.delivery-diverged", "does not strictly descend"],
    ];
    for (const [index, [label, operation, code, fragment]] of cases.entries()) {
      const refusal = await refusalOf(() => workflowMutation(world.fixture, `op-rewrite-refuse-${index}`, operation));
      expect(`${label} -> ${refusal.code}`).toBe(`${label} -> ${code}`);
      expect(`${label} -> ${refusal.message}`).toContain(fragment!);
    }
    expect(await workflowFootprint(world.fixture.context)).toEqual(before);
  }, 30_000);

  test("the previous accepted snapshot, a missing checkout, an unresolvable target, unfinished rows and terminal or non-iteration workflows refuse with no write", async () => {
    const previous = await rewriteWorld("rewrite-equals-previous", { landing: "merge" });
    const beforePrevious = await workflowFootprint(previous.fixture.context);
    const same = await refusalOf(() => workflowMutation(previous.fixture, "op-rewrite-previous", {
      kind: "delivery-snapshot",
      head_ref: DELIVERY_REF,
      head_sha: previous.previous,
      reason: "the accepted snapshot itself",
      accept_rewritten: true,
    }));
    expect(same.code).toBe("coordination.invalid-transition");
    expect(same.message).toContain("equals the previous accepted snapshot");
    expect(await workflowFootprint(previous.fixture.context)).toEqual(beforePrevious);

    const checkout = await rewriteWorld("rewrite-missing-checkout", { landing: "merge" });
    withRaw(checkout.fixture.context, (db) => {
      db.prepare("update execution_workflows set state_json = json_set(state_json, '$.delivery_worktree_path', ?) where workflow_id = ?")
        .run(join(checkout.fixture.repoRoot, "wt-missing-rewrite"), WORKFLOW_ID);
    });
    const beforeCheckout = await workflowFootprint(checkout.fixture.context);
    const missingCheckout = await refusalOf(() =>
      workflowMutation(checkout.fixture, "op-rewrite-missing-checkout", rewriteOperation(checkout)),
    );
    expect(missingCheckout.code).toBe("coordination.delivery-unresolved");
    expect(await workflowFootprint(checkout.fixture.context)).toEqual(beforeCheckout);

    const target = await rewriteWorld("rewrite-missing-target", { landing: "merge" });
    withRaw(target.fixture.context, (db) => {
      db.prepare("update execution_workflows set state_json = json_set(state_json, '$.branch.target', 'release/missing') where workflow_id = ?")
        .run(WORKFLOW_ID);
    });
    const beforeTarget = await workflowFootprint(target.fixture.context);
    const missingTarget = await refusalOf(() =>
      workflowMutation(target.fixture, "op-rewrite-missing-target", rewriteOperation(target)),
    );
    expect(missingTarget.code).toBe("coordination.delivery-unresolved");
    expect(await workflowFootprint(target.fixture.context)).toEqual(beforeTarget);

    const unfinished = await rewriteWorld("rewrite-unfinished", { landing: "merge" });
    setRowStatus(unfinished.fixture.context, PLAN_ID, "Todo");
    const beforeUnfinished = await workflowFootprint(unfinished.fixture.context);
    const open = await refusalOf(() =>
      workflowMutation(unfinished.fixture, "op-rewrite-unfinished", rewriteOperation(unfinished)),
    );
    expect(open.code).toBe("coordination.invalid-transition");
    expect(open.details.not_done_plan_ids).toEqual([PLAN_ID]);
    expect(await workflowFootprint(unfinished.fixture.context)).toEqual(beforeUnfinished);

    const terminal = await rewriteWorld("rewrite-terminal", { landing: "merge" });
    withRaw(terminal.fixture.context, (db) => {
      db.prepare("update execution_workflows set state_json = json_set(state_json, '$.status', 'completed', '$.ended_at', ?) where workflow_id = ?")
        .run("2026-01-06T07:08:09.000Z", WORKFLOW_ID);
    });
    const beforeTerminal = await workflowFootprint(terminal.fixture.context);
    const closed = await refusalOf(() =>
      workflowMutation(terminal.fixture, "op-rewrite-terminal", rewriteOperation(terminal)),
    );
    expect(closed.code).toBe("coordination.invalid-transition");
    expect(closed.details.status).toBe("completed");
    expect(await workflowFootprint(terminal.fixture.context)).toEqual(beforeTerminal);

    const plan = await workflowFixture("rewrite-plan-type");
    const beforePlan = await workflowFootprint(plan.context);
    const planRefusal = await refusalOf(() => workflowMutation(plan, "op-rewrite-plan-type", {
      kind: "delivery-snapshot",
      head_ref: DELIVERY_REF,
      head_sha: headOf(plan.integrationPath),
      reason: "a plan workflow records no accepted close snapshot",
      accept_rewritten: true,
    }));
    expect(planRefusal.code).toBe("coordination.invalid-transition");
    expect(planRefusal.message).toContain('type "plan"');
    expect(await workflowFootprint(plan.context)).toEqual(beforePlan);
  }, 60_000);

  test("a leaf or foreign caller, accept_rewritten false and a missing reason refuse with no write", async () => {
    const world = await rewriteWorld("rewrite-caller-shape", { landing: "merge" });
    const before = await workflowFootprint(world.fixture.context);

    const leaf = await refusalOf(() => workflowMutation(world.fixture, "op-rewrite-leaf", rewriteOperation(world), {
      who: { sessionId: COORDINATOR_ID, role: "leaf" as never, workflowId: WORKFLOW_ID },
    }));
    expect(leaf.code).toBe("execution.scope-mismatch");

    const foreign = await refusalOf(() => workflowMutation(world.fixture, "op-rewrite-foreign", rewriteOperation(world), {
      who: { sessionId: "host-other", role: "coordinator", workflowId: "wf-other" },
      session: { ...world.fixture.coordinator, sessionId: "host-other", workflowId: "wf-other" },
    }));
    expect(foreign.code).toBe("execution.scope-mismatch");

    const invalid = [
      { ...rewriteOperation(world), accept_rewritten: false },
      { ...rewriteOperation(world), accept_rewritten: "yes" },
      { ...rewriteOperation(world), reason: "" },
    ];
    for (const [index, operation] of invalid.entries()) {
      const refusal = await refusalOf(() => workflowMutation(world.fixture, `op-rewrite-shape-${index}`, operation as never));
      expect(refusal.code).toBe("coordination.invalid-input");
    }
    expect(await workflowFootprint(world.fixture.context)).toEqual(before);
  }, 30_000);

  test("the commit window refuses a moved delivery head, an advanced target and a moved layer ref with no write", async () => {
    const moved = await rewriteWorld("rewrite-gap-head", { landing: "merge" });
    const beforeMoved = await workflowFootprint(moved.fixture.context);
    const [movedRow] = rows(moved.fixture.context, `select state_json from execution_workflows where workflow_id = '${WORKFLOW_ID}'`);
    setWorkflowWitnessGapForTest(() => {
      withRaw(moved.fixture.context, (db) => {
        db.prepare("update execution_workflows set state_json = json_set(state_json, '$.delivery.head_sha', ?) where workflow_id = ?")
          .run(moved.base, WORKFLOW_ID);
      });
    });
    try {
      const refusal = await refusalOf(() =>
        workflowMutation(moved.fixture, "op-rewrite-gap-head", rewriteOperation(moved)),
      );
      expect(refusal.code).toBe("coordination.delivery-diverged");
      expect(refusal.message).toContain("moved between the rewrite proof");
    } finally {
      setWorkflowWitnessGapForTest(undefined);
      withRaw(moved.fixture.context, (db) => {
        db.prepare("update execution_workflows set state_json = ? where workflow_id = ?").run(String(movedRow!.state_json), WORKFLOW_ID);
      });
    }
    expect(await workflowFootprint(moved.fixture.context)).toEqual(beforeMoved);

    const target = await rewriteWorld("rewrite-gap-target", { landing: "merge" });
    const mainTip = execFileSync("git", ["rev-parse", "refs/heads/main"], { cwd: target.fixture.repoRoot, encoding: "utf8" }).trim();
    const beforeTarget = await workflowFootprint(target.fixture.context);
    setWorkflowWitnessGapForTest(() => {
      runGit(["-c", "user.email=t@t", "-c", "user.name=t", "commit", "-q", "--allow-empty", "-m", "target advanced"], target.fixture.repoRoot);
    });
    try {
      const refusal = await refusalOf(() =>
        workflowMutation(target.fixture, "op-rewrite-gap-target", rewriteOperation(target)),
      );
      expect(refusal.code).toBe("coordination.delivery-diverged");
      expect(refusal.message).toContain("moved from");
    } finally {
      setWorkflowWitnessGapForTest(undefined);
      runGit(["update-ref", "refs/heads/main", mainTip], target.fixture.repoRoot);
    }
    expect(await workflowFootprint(target.fixture.context)).toEqual(beforeTarget);

    const layer = await rewriteWorld("rewrite-gap-layer", { landing: "merge" });
    const beforeLayer = await workflowFootprint(layer.fixture.context);
    setWorkflowWitnessGapForTest(() => {
      runGit(["update-ref", `refs/heads/${layer.landedRef}`, layer.base], layer.fixture.repoRoot);
    });
    try {
      const refusal = await refusalOf(() =>
        workflowMutation(layer.fixture, "op-rewrite-gap-layer", rewriteOperation(layer)),
      );
      expect(refusal.code).toBe("coordination.delivery-diverged");
      expect(refusal.message).toContain("now resolves to");
    } finally {
      setWorkflowWitnessGapForTest(undefined);
      runGit(["update-ref", `refs/heads/${layer.landedRef}`, layer.landed], layer.fixture.repoRoot);
    }
    expect(await workflowFootprint(layer.fixture.context)).toEqual(beforeLayer);
  }, 60_000);

  test("an identical operation id replays the recorded rewrite receipt without a second write", async () => {
    const world = await rewriteWorld("rewrite-replay", { landing: "merge" });
    const operation = rewriteOperation(world);
    const first = await workflowMutation(world.fixture, "op-rewrite-replay", operation);
    expect(first.replayed).toBe(false);
    const after = await workflowFootprint(world.fixture.context);

    const replayed = await workflowMutation(world.fixture, "op-rewrite-replay", operation);
    expect(replayed.replayed).toBe(true);
    expect((replayed.data.workflows[0]!.state as unknown as Record<string, unknown>).delivery)
      .toEqual((first.data.workflows[0]!.state as unknown as Record<string, unknown>).delivery);
    expect(await workflowFootprint(world.fixture.context)).toEqual(after);
  });

  test("snapshot repair admissibility reports only the admissible repair across rewritten, ordinary and unlanded lines", async () => {
    const rewritten = await rewriteWorld("rewrite-advertisement-rewritten", { landing: "merge" });
    const rewrittenSnapshot = await readWorkflowSnapshot(rewritten.fixture);
    expect(snapshotRepairAdmissibility(rewrittenSnapshot)).toEqual({ descendant: false, rewritten: true });
    expect(verifyDeliveryEvidence(rewrittenSnapshot).violations).toEqual([]);
    expectMergeUnverifiedWarning(
      { recovery: { warnings: verifyDeliveryEvidence(rewrittenSnapshot).warnings } },
      "main",
      headOf(rewritten.fixture.repoRoot),
    );

    const ordinary = await snapshotWorld("rewrite-advertisement-ordinary");
    const ordinarySnapshot = await readWorkflowSnapshot(ordinary.fixture);
    expect(snapshotRepairAdmissibility(ordinarySnapshot)).toEqual({ descendant: true, rewritten: false });
    expect(verifyDeliveryEvidence(ordinarySnapshot).violations).toEqual([]);
    expectMergeUnverifiedWarning(
      { recovery: { warnings: verifyDeliveryEvidence(ordinarySnapshot).warnings } },
      "main",
      headOf(ordinary.fixture.repoRoot),
    );

    const unlanded = await rewriteWorld("rewrite-advertisement-unlanded", { landing: "none" });
    const unlandedSnapshot = await readWorkflowSnapshot(unlanded.fixture);
    expect(snapshotRepairAdmissibility(unlandedSnapshot)).toEqual({ descendant: false, rewritten: false });
    expect(verifyDeliveryEvidence(unlandedSnapshot).violations).toEqual([]);
    expectMergeUnverifiedWarning(
      { recovery: { warnings: verifyDeliveryEvidence(unlandedSnapshot).warnings } },
      "main",
      headOf(unlanded.fixture.repoRoot),
    );
  }, 30_000);
});

/* ------------------------------------------------------------------------ *
 * 4.1 the registered-compass repair (I-000863)
 * ------------------------------------------------------------------------ */

describe("execution-workflow: 4.1 the registered-compass repair", () => {
  /**
   * The lifecycle's OWN reviewed compass: `writeCompass` states the shared
   * fixture iteration id, while a repair proves the document belongs to THIS
   * workflow, so the repair cases restate it as the workflow's own.
   */
  function writeOwnCompass(fixture: Fixture): void {
    writeCompass(fixture.compassPath, { status: "active", plans: [PLAN_ID], targetBranch: "main" });
    const text = readFileSync(fixture.compassPath, "utf8").replace(`iteration_id: ${ITERATION_ID}`, `iteration_id: ${WORKFLOW_ID}`);
    writeFileSync(fixture.compassPath, text);
  }

  /** The compass document of another iteration, written where a repair can name it. */
  function writeForeignCompass(fixture: Fixture): string {
    const ref = "iterations/iter-someone-else/delivery-compass.md";
    writeText(join(dirname(storeDbPath(fixture.context)), ref), [
      "---",
      "iteration_id: iter-someone-else",
      "start_date: 2026-01-01",
      "status: active",
      "iteration_base_branch: main",
      "target_branch: main",
      "---",
      "",
      "# another iteration",
    ].join("\n"));
    return ref;
  }

  /** Plant a stored `compass_ref` without moving the header revision. */
  function plantCompassRef(fixture: Fixture, value: string): void {
    withRaw(fixture.context, (db) => {
      db.prepare("update execution_workflows set state_json = json_set(state_json, '$.compass_ref', ?) where workflow_id = ?").run(
        value,
        WORKFLOW_ID,
      );
    });
  }

  function storedCompassRef(fixture: Fixture): unknown {
    const [row] = rows(fixture.context, `select state_json from execution_workflows where workflow_id = '${WORKFLOW_ID}'`);
    return parsedJson(row!.state_json).compass_ref;
  }

  function planRowStates(fixture: Fixture): Array<Record<string, unknown>> {
    return rows(
      fixture.context,
      `select plan_id, revision, state_json from execution_plans where workflow_id = '${WORKFLOW_ID}' order by plan_id`,
    );
  }

  test("a repository-relative pointer is repaired to the canonical harness-relative form, keeping identities, rows and history", async () => {
    const fixture = await workflowFixture("compass-ref-repair", [], "iteration");
    writeOwnCompass(fixture);
    // The stored value the double-join produced: a repository-relative pointer
    // that every later reader resolves to `<harness>/.mstar/iterations/...`.
    plantCompassRef(fixture, `.mstar/${COMPASS_REF}`);
    const before = (await readExecutionState(fixture.context)).data.workflows[0]!.state as unknown as Record<string, unknown>;
    expect(identityAnchors(before).compass_ref).toBe(`.mstar/${COMPASS_REF}`);
    const rowsBefore = planRowStates(fixture);
    const [operationsBefore] = rows(
      fixture.context,
      `select count(*) as n from execution_operations where workflow_id = '${WORKFLOW_ID}'`,
    );

    const repaired = await workflowMutation(fixture, "op-compass-ref", {
      kind: "compass-ref",
      compassPath: COMPASS_REF,
      reason: "the registered pointer carried a repository-relative prefix",
    });
    expect(repaired.replayed).toBe(false);
    const state = repaired.data.workflows[0]!.state as unknown as Record<string, unknown>;
    expect(state.compass_ref).toBe(COMPASS_REF);
    // The ONLY identity anchor that moved is the pointer this operation owns.
    expect(identityAnchors(state)).toEqual({ ...identityAnchors(before), compass_ref: COMPASS_REF });
    // Rows and their recorded history are untouched: this is a pointer repair,
    // not a re-registration.
    expect(planRowStates(fixture)).toEqual(rowsBefore);
    const [operationsAfter] = rows(
      fixture.context,
      `select count(*) as n from execution_operations where workflow_id = '${WORKFLOW_ID}'`,
    );
    expect(Number(operationsAfter!.n)).toBe(Number(operationsBefore!.n) + 1);

    // The repaired pointer is what the phase transition's own comparison expects:
    // the registered compass is reachable under the harness root again.
    expect(existsSync(join(dirname(storeDbPath(fixture.context)), String(storedCompassRef(fixture))))).toBe(true);
  });

  test("the absolute in-harness spelling stores the same canonical pointer, and an identical replay writes nothing", async () => {
    const fixture = await workflowFixture("compass-ref-absolute", [], "iteration");
    writeOwnCompass(fixture);
    plantCompassRef(fixture, `.mstar/${COMPASS_REF}`);
    const repaired = await workflowMutation(fixture, "op-compass-ref-absolute", {
      kind: "compass-ref",
      compassPath: fixture.compassPath,
      reason: "record the pointer from the document's absolute path",
    });
    expect((repaired.data.workflows[0]!.state as unknown as Record<string, unknown>).compass_ref).toBe(COMPASS_REF);
    const published = await workflowFootprint(fixture.context);

    // The same operation id replays its recorded receipt; a different reason is
    // a different intent and conflicts instead of being served as a replay.
    const replay = await workflowMutation(fixture, "op-compass-ref-absolute", {
      kind: "compass-ref",
      compassPath: fixture.compassPath,
      reason: "record the pointer from the document's absolute path",
    });
    expect(replay.replayed).toBe(true);
    expect(await workflowFootprint(fixture.context)).toEqual(published);

    const conflicting = await refusalOf(() =>
      workflowMutation(fixture, "op-compass-ref-absolute", {
        kind: "compass-ref",
        compassPath: COMPASS_REF,
        reason: "a different reason for the same pointer",
      }),
    );
    expect(conflicting.code).toBe("execution.operation-conflict");
    expect(await workflowFootprint(fixture.context)).toEqual(published);
  });

  test("a committed repair replays after its document becomes unusable, while a new operation still refuses", async () => {
    const fixture = await workflowFixture("compass-ref-replay-broken", [], "iteration");
    writeOwnCompass(fixture);
    plantCompassRef(fixture, `.mstar/${COMPASS_REF}`);
    const repaired = await workflowMutation(fixture, "op-compass-ref-broken", {
      kind: "compass-ref",
      compassPath: COMPASS_REF,
      reason: "record the pointer registration refused",
    });
    expect(repaired.replayed).toBe(false);
    expect((repaired.data.workflows[0]!.state as unknown as Record<string, unknown>).compass_ref).toBe(COMPASS_REF);
    const published = await workflowFootprint(fixture.context);

    // The external document is the ADMISSION for a new write, never a condition
    // on the replay of an operation the store already accepted: a coordinator
    // that retries the exact committed request after the document was removed
    // still gets its receipt, with nothing written.
    rmSync(fixture.compassPath);
    const replay = await workflowMutation(fixture, "op-compass-ref-broken", {
      kind: "compass-ref",
      compassPath: COMPASS_REF,
      reason: "record the pointer registration refused",
    });
    expect(replay.replayed).toBe(true);
    expect(await workflowFootprint(fixture.context)).toEqual(published);

    // A changed intent under the committed id is still the operation conflict:
    // replay-first must not turn a different request into a served success.
    const conflicting = await refusalOf(() =>
      workflowMutation(fixture, "op-compass-ref-broken", {
        kind: "compass-ref",
        compassPath: COMPASS_REF,
        reason: "a different reason for the same pointer",
      }),
    );
    expect(conflicting.code).toBe("execution.operation-conflict");
    expect(await workflowFootprint(fixture.context)).toEqual(published);

    // The same unusable document under a NEW operation id is still refused by
    // full admission, so the ordering does not weaken the new-write gate.
    writeFileSync(fixture.compassPath, "");
    const refused = await refusalOf(() =>
      workflowMutation(fixture, "op-compass-ref-broken-new", {
        kind: "compass-ref",
        compassPath: COMPASS_REF,
        reason: "repair against an empty document",
      }),
    );
    expect(refused.code).toBe("coordination.invalid-transition");
    expect(await workflowFootprint(fixture.context)).toEqual(published);
  });

  test("a repair the lifecycle or the document cannot support is refused with no mutation", async () => {
    const iterationFixture = await workflowFixture("compass-ref-refusals", [], "iteration");
    writeOwnCompass(iterationFixture);
    const planFixture = await workflowFixture("compass-ref-plan-type");
    const foreignRef = writeForeignCompass(iterationFixture);
    const before = await workflowFootprint(iterationFixture.context);
    const planBefore = await workflowFootprint(planFixture.context);

    const cases: ReadonlyArray<readonly [string, Fixture, unknown, string]> = [
      ["a compass that names no document", iterationFixture, { kind: "compass-ref", compassPath: "iterations/missing/delivery-compass.md", reason: "repair" }, "coordination.invalid-input"],
      ["another iteration's compass", iterationFixture, { kind: "compass-ref", compassPath: foreignRef, reason: "repair" }, "coordination.scope-mismatch"],
      ["a repository-relative pointer", iterationFixture, { kind: "compass-ref", compassPath: `.mstar/${COMPASS_REF}`, reason: "repair" }, "coordination.invalid-input"],
      ["a missing reason", iterationFixture, { kind: "compass-ref", compassPath: COMPASS_REF }, "coordination.invalid-input"],
      ["an empty reason", iterationFixture, { kind: "compass-ref", compassPath: COMPASS_REF, reason: "   " }, "coordination.invalid-input"],
      ["a key the operation does not own", iterationFixture, { kind: "compass-ref", compassPath: COMPASS_REF, reason: "repair", phase: "phase-2-execute" }, "coordination.forbidden-field"],
      // A plan workflow registers no reviewed compass, so repairing one would
      // write a field its own type never reads.
      ["a plan workflow", planFixture, { kind: "compass-ref", compassPath: COMPASS_REF, reason: "repair" }, "coordination.invalid-transition"],
    ];
    for (const [index, [label, fixture, operation, code]] of cases.entries()) {
      const refusal = await refusalOf(() => workflowMutation(fixture, `op-compass-ref-${index}`, operation as never));
      expect(`${label} -> ${refusal.code}`).toBe(`${label} -> ${code}`);
    }
    expect(await workflowFootprint(iterationFixture.context)).toEqual(before);
    expect(await workflowFootprint(planFixture.context)).toEqual(planBefore);
  });

  test("a superseded CAS token is refused with no mutation", async () => {
    const fixture = await workflowFixture("compass-ref-stale-cas", [], "iteration");
    writeOwnCompass(fixture);
    plantCompassRef(fixture, `.mstar/${COMPASS_REF}`);
    const before = await workflowFootprint(fixture.context);
    const [storeRow] = rows(fixture.context, "select store_id, authority_epoch from store_meta where id = 1");
    const [headerRow] = rows(fixture.context, `select revision from execution_workflows where workflow_id = '${WORKFLOW_ID}'`);
    // A token of the NEXT authority generation: the generation fence refuses it
    // before any evidence is applied or any revision advances.
    const superseded = executionToken(
      "workflow",
      String(storeRow!.store_id),
      Number(storeRow!.authority_epoch) + 1,
      [WORKFLOW_ID],
      Number(headerRow!.revision),
    );
    const refusal = await refusalOf(() =>
      workflowMutation(fixture, "op-compass-ref-stale", {
        kind: "compass-ref",
        compassPath: COMPASS_REF,
        reason: "repair against a superseded token",
      }, { expected: superseded }),
    );
    expect(refusal.code).toBe("store.stale-epoch");
    expect(await workflowFootprint(fixture.context)).toEqual(before);
    expect(storedCompassRef(fixture)).toBe(`.mstar/${COMPASS_REF}`);
  });

  test("a staged authority refuses a committed retry exactly like every other operation, and ACTIVE still replays", async () => {
    const fixture = await workflowFixture("compass-ref-staged", [], "iteration");
    writeOwnCompass(fixture);
    plantCompassRef(fixture, `.mstar/${COMPASS_REF}`);
    const repair = {
      kind: "compass-ref" as const,
      compassPath: COMPASS_REF,
      reason: "record the pointer registration refused",
    };
    const repaired = await workflowMutation(fixture, "op-compass-ref-staged", repair);
    expect(repaired.replayed).toBe(false);
    const published = await workflowFootprint(fixture.context);
    // The CAS token is captured while the store is still readable: a staged
    // store serves no ordinary read, so deriving it later would refuse in the
    // caller instead of in the route under test.
    const expected = await liveWorkflowToken(fixture);

    // A staged authority serves no workflow transition at all, and a committed
    // receipt is not an exception: the retry refuses with the SAME typed cause
    // another operation kind gets on this store state, and the recorded pointer
    // and every row stay as they were.
    withRaw(fixture.context, (db) => {
      db.prepare("update execution_meta set authority_state = 'staged' where id = 1").run();
    });
    const stagedBefore = await workflowFootprint(fixture.context);
    const lifecycle = await refusalOf(() =>
      workflowMutation(fixture, "op-compass-ref-staged-other", { kind: "lifecycle", status: "paused", reason: "staged" }, { expected }),
    );
    const replayRefusal = await refusalOf(() => workflowMutation(fixture, "op-compass-ref-staged", repair, { expected }));
    expect(replayRefusal.code).toBe("execution.not-active");
    expect(replayRefusal).toEqual({ ...replayRefusal, code: lifecycle.code, message: lifecycle.message });
    expect(await workflowFootprint(fixture.context)).toEqual(stagedBefore);
    expect(storedCompassRef(fixture)).toBe(COMPASS_REF);

    // Back on an ACTIVE authority the identical retry still replays the
    // recorded receipt: no re-application, no new receipt, no revision bump.
    withRaw(fixture.context, (db) => {
      db.prepare("update execution_meta set authority_state = 'active' where id = 1").run();
    });
    expect(await workflowFootprint(fixture.context)).toEqual(published);
    const replay = await workflowMutation(fixture, "op-compass-ref-staged", repair, { expected });
    expect(replay.replayed).toBe(true);
    expect(await workflowFootprint(fixture.context)).toEqual(published);
  });

  test("a compass that vanishes between the read and the commit is refused at the boundary", async () => {
    const fixture = await workflowFixture("compass-ref-vanish", [], "iteration");
    writeOwnCompass(fixture);
    const before = await workflowFootprint(fixture.context);
    // The named document is a symlink whose target is removed inside the read
    // window: the pre-transaction read succeeds, the commit-boundary re-read does
    // not, and nothing is stored.
    const aliasPath = join(fixture.repoRoot, "compass-alias.md");
    symlinkSync(fixture.compassPath, aliasPath);
    setWorkflowWitnessGapForTest(() => rmSync(fixture.compassPath));
    try {
      const refusal = await refusalOf(() =>
        workflowMutation(fixture, "op-compass-ref-vanish", {
          kind: "compass-ref",
          compassPath: aliasPath,
          reason: "record the pointer from an alias",
        }),
      );
      expect(refusal.code).toBe("coordination.invalid-transition");
    } finally {
      setWorkflowWitnessGapForTest(undefined);
    }
    expect(await workflowFootprint(fixture.context)).toEqual(before);
  });
});

/* see docs/specs/architecture/store-authority.md - §3 the combined delivery-anchor and compass repair
 * ------------------------------------------------------------------------ */

describe("execution-workflow: combined delivery-anchor and compass repair", () => {
  function writeOwnCompass(fixture: Fixture): void {
    writeCompass(fixture.compassPath, { status: "active", plans: [PLAN_ID], targetBranch: "main" });
    const text = readFileSync(fixture.compassPath, "utf8").replace(`iteration_id: ${ITERATION_ID}`, `iteration_id: ${WORKFLOW_ID}`);
    writeFileSync(fixture.compassPath, text);
  }

  test("one delivery-anchors operation commits both components in one header revision and replays idempotently", async () => {
    const fixture = await workflowFixture("combined-anchors-compass", [], "iteration");
    writeOwnCompass(fixture);
    const [beforeRevision] = rows(fixture.context, `select revision from execution_workflows where workflow_id = '${WORKFLOW_ID}'`);
    const [beforeOperations] = rows(fixture.context, "select count(*) as n from execution_operations");
    const operation = {
      kind: "delivery-anchors" as const,
      branch: { target: "release" },
      compassPath: COMPASS_REF,
      reason: "repair the iteration target and record the reviewed compass",
    };
    const applied = await workflowMutation(fixture, "op-combined-anchors-compass", operation);
    expect(applied.replayed).toBe(false);
    expect(applied.recovery?.outcome).toBe("applied");
    const state = applied.data.workflows[0]!.state as unknown as Record<string, unknown>;
    expect(state.branch).toEqual({ base: "main", target: "release" });
    expect(state.compass_ref).toBe(COMPASS_REF);
    const [afterRevision] = rows(fixture.context, `select revision from execution_workflows where workflow_id = '${WORKFLOW_ID}'`);
    expect(Number(afterRevision!.revision)).toBe(Number(beforeRevision!.revision) + 1);
    const [afterOperations] = rows(fixture.context, "select count(*) as n from execution_operations");
    expect(Number(afterOperations!.n)).toBe(Number(beforeOperations!.n) + 1);
    const published = await workflowFootprint(fixture.context);
    rmSync(fixture.compassPath);
    const replay = await workflowMutation(fixture, "op-combined-anchors-compass", operation);
    expect(replay.replayed).toBe(true);
    expect(await workflowFootprint(fixture.context)).toEqual(published);
    const conflict = await refusalOf(() =>
      workflowMutation(fixture, "op-combined-anchors-compass", { ...operation, reason: "a different reason" }),
    );
    expect(conflict.code).toBe("execution.operation-conflict");
  });

  test("an invalid combined repair refuses with neither component committed", async () => {
    const planFixture = await workflowFixture("combined-anchors-compass-plan");
    const planBefore = await workflowFootprint(planFixture.context);
    const planRefusal = await refusalOf(() =>
      workflowMutation(planFixture, "op-combined-plan", {
        kind: "delivery-anchors",
        branch: { target: "release" },
        compassPath: COMPASS_REF,
        reason: "combined repair on a plan workflow",
      }),
    );
    expect(planRefusal.code).toBe("coordination.invalid-transition");
    expect(await workflowFootprint(planFixture.context)).toEqual(planBefore);
    const planState = (await readExecutionState(planFixture.context)).data.workflows[0]!.state as unknown as Record<string, unknown>;
    expect(planState.branch).toEqual({ base: "main", work: SOURCE_BRANCH, target: "main" });
    expect(planState.compass_ref).toBe(COMPASS_REF);

    const fixture = await workflowFixture("combined-anchors-compass-invalid", [], "iteration");
    writeOwnCompass(fixture);
    const before = await workflowFootprint(fixture.context);
    const missing = await refusalOf(() =>
      workflowMutation(fixture, "op-combined-missing", {
        kind: "delivery-anchors",
        branch: { target: "release" },
        compassPath: "iterations/missing/delivery-compass.md",
        reason: "repair",
      }),
    );
    expect(missing.code).toBe("coordination.invalid-input");
    expect(await workflowFootprint(fixture.context)).toEqual(before);
    const invalidShape = await refusalOf(() =>
      workflowMutation(fixture, "op-combined-shape", {
        kind: "delivery-anchors",
        branch: { target: "release" },
        compassPath: "   ",
        reason: "repair",
      } as never),
    );
    expect(invalidShape.code).toBe("coordination.invalid-input");
    expect(await workflowFootprint(fixture.context)).toEqual(before);
    const typeRefusal = await refusalOf(() =>
      workflowMutation(fixture, "op-combined-work", {
        kind: "delivery-anchors",
        branch: { work: "fix/wrong-type" },
        compassPath: COMPASS_REF,
        reason: "repair",
      }),
    );
    expect(typeRefusal.code).toBe("coordination.invalid-transition");
    expect(await workflowFootprint(fixture.context)).toEqual(before);
    const state = (await readExecutionState(fixture.context)).data.workflows[0]!.state as unknown as Record<string, unknown>;
    expect(state.branch).toEqual({ base: "main", target: "main" });
    expect(state.compass_ref).toBe(COMPASS_REF);
  });
});

/* see docs/specs/architecture/store-authority.md - §3 the plan-rows reconciliation
 * ------------------------------------------------------------------------ */

describe("execution-workflow: \u00A73 the plan-rows reconciliation", () => {
  const APPENDED = ["row-c", "row-d"];

  /** see docs/specs/architecture/store-authority.md - The iteration's OWN compass: the row proof compares its declared iteration id with the workflow. */
  function writeOwnPlanCompass(fixture: Fixture, plans: readonly string[]): void {
    writeCompass(fixture.compassPath, { status: "active", plans, targetBranch: "main" });
    const text = readFileSync(fixture.compassPath, "utf8").replace(`iteration_id: ${ITERATION_ID}`, `iteration_id: ${WORKFLOW_ID}`);
    writeFileSync(fixture.compassPath, text);
  }

  function planDocumentPath(fixture: Fixture, planId: string): string {
    return join(dirname(storeDbPath(fixture.context)), "plans", `${planId}.md`);
  }

  function writePlanDocument(fixture: Fixture, planId: string, fields: Record<string, string> = {}): string {
    const path = planDocumentPath(fixture, planId);
    writeText(path, planFrontMatter(planId, `# ${planId} title\n`, fields));
    return path;
  }

  async function reconcileFixture(
    label: string,
    appended: readonly string[] = APPENDED,
  ): Promise<{ fixture: Fixture; files: string[] }> {
    const fixture = await workflowFixture(label, [], "iteration");
    writeOwnPlanCompass(fixture, [PLAN_ID, ...appended]);
    writePlanDocument(fixture, PLAN_ID);
    return { fixture, files: appended.map((planId) => writePlanDocument(fixture, planId)) };
  }

  function rowOperation(files: readonly string[], ids: readonly string[]) {
    return {
      kind: "plan-rows" as const,
      rows: ids.map((id) => ({ id, title: `${id} title`, file: files.find((file) => file.includes(`/${id}.md`)) ?? files[0]! })),
    };
  }

  test("appends every reviewed row in request order, sealing each frozen input and leaving existing rows untouched", async () => {
    const { fixture, files } = await reconcileFixture("plan-rows-append");
    const revisionsBefore = revisions(fixture.context);
    const [planRowBefore] = rows(fixture.context, `select * from execution_plans where plan_id = '${PLAN_ID}'`);
    const [planInputBefore] = rows(fixture.context, `select * from execution_inputs where plan_id = '${PLAN_ID}'`);
    const [operationsBefore] = rows(fixture.context, `select count(*) as n from execution_operations`);
    const headerBefore = (await readExecutionState(fixture.context)).data.workflows[0]!.state as unknown as Record<string, unknown>;

    const receipt = await workflowMutation(fixture, "op-plan-rows", rowOperation(files, APPENDED));
    expect(receipt.replayed).toBe(false);

    const planRows = rows(fixture.context, "select plan_id, revision, ordinal, state_json from execution_plans order by ordinal");
    expect(planRows.map((row) => row.plan_id)).toEqual([PLAN_ID, ...APPENDED]);
    expect(planRows.map((row) => Number(row.ordinal))).toEqual([0, 1, 2]);
    expect(planRows.map((row) => Number(row.revision))).toEqual([1, 1, 1]);
    for (const [index, planId] of APPENDED.entries()) {
      expect(parsedJson(planRows[index + 1]!.state_json)).toMatchObject({
        id: planId,
        title: `${planId} title`,
        file: files[index]!,
        status: "Todo",
        metadata: { iteration_refs: [COMPASS_REF] },
      });
      const [input] = rows(fixture.context, `select input_json, input_hash from execution_inputs where plan_id = '${planId}'`);
      expect(parsedJson(input!.input_json)).toMatchObject({ plan_id: planId, id: planId, iteration_refs: [COMPASS_REF] });
      expect(String(input!.input_hash)).toMatch(/^[0-9a-f]{64}$/);
    }
    expect(rows(fixture.context, `select * from execution_plans where plan_id = '${PLAN_ID}'`)).toEqual([planRowBefore!]);
    expect(rows(fixture.context, `select * from execution_inputs where plan_id = '${PLAN_ID}'`)).toEqual([planInputBefore!]);
    const [operationsAfter] = rows(fixture.context, `select count(*) as n from execution_operations`);
    expect(Number(operationsAfter!.n)).toBe(Number(operationsBefore!.n) + 1);
    expect(revisions(fixture.context)).toEqual({
      root: revisionsBefore.root,
      store: revisionsBefore.store + 1,
      workflow: revisionsBefore.workflow + 1,
    });
    const headerAfter = (await readExecutionState(fixture.context)).data.workflows[0]!.state as unknown as Record<string, unknown>;
    expect(headerAfter).toEqual({ ...headerBefore, updated_at: headerAfter.updated_at });
    expect(receipt.data.workflows[0]!.plans.map(({ plan }) => plan.id)).toEqual([PLAN_ID, ...APPENDED]);
    expect(receipt.recovery?.outcome).toBe("applied");
  });

  test("an exact retry replays after the documents vanish, while changed rows under the same id conflict", async () => {
    const { fixture, files } = await reconcileFixture("plan-rows-replay");
    const operation = rowOperation(files, APPENDED);
    await workflowMutation(fixture, "op-plan-rows-replay", operation);
    const published = await workflowFootprint(fixture.context);

    for (const file of files) rmSync(file);
    rmSync(fixture.compassPath);

    const replay = await workflowMutation(fixture, "op-plan-rows-replay", operation);
    expect(replay.replayed).toBe(true);
    expect(replay.recovery?.outcome).toBe("already-satisfied");
    expect(await workflowFootprint(fixture.context)).toEqual(published);

    const conflicting = await refusalOf(() => workflowMutation(fixture, "op-plan-rows-replay", rowOperation(files, [APPENDED[0]!])));
    expect(conflicting.code).toBe("execution.operation-conflict");
    expect(await workflowFootprint(fixture.context)).toEqual(published);
  });

  test("a row this workflow already carries, and a plan target an ACTIVE plan lifecycle owns, both refuse without writing", async () => {
    const { fixture, files } = await reconcileFixture("plan-rows-ownership");
    const before = await workflowFootprint(fixture.context);

    const duplicate = await refusalOf(() =>
      workflowMutation(fixture, "op-plan-rows-duplicate", {
        kind: "plan-rows",
        rows: [{ id: PLAN_ID, title: "again", file: planDocumentPath(fixture, PLAN_ID) }],
      }),
    );
    expect(duplicate.code).toBe("coordination.invalid-input");
    expect(duplicate.details.existing_plan_ids).toEqual([PLAN_ID]);
    // see docs/specs/architecture/store-authority.md - the recovery sidecar names the absent header field as a value, never as a serialization artifact.
    expect(String(duplicate.details.current_value).trim()).toBe("null");
    expect(JSON.stringify(duplicate.details)).not.toContain("undefined");
    expect(await workflowFootprint(fixture.context)).toEqual(before);

    const initialized = await readExecutionState(fixture.context);
    await createExecutionWorkflow(domainContext(fixture.context, { sessionId: "host-plan-owner", role: "coordinator", workflowId: "wf-plan-owner" }), {
      entry: { id: "wf-plan-owner", type: "plan", started_at: TS, dir: "workflows/wf-plan-owner" } as WorkflowEntry,
      snapshot: {
        schema_version: 1,
        id: "wf-plan-owner",
        type: "plan",
        status: "running",
        started_at: TS,
        updated_at: TS,
        phase: "phase-1-prepare",
        project: "harness",
        delivery_kind: "development",
        branch: { base: "main", work: "feature/owned", target: "main" },
        delivery_worktree_path: join(fixture.repoRoot, "wt-integration"),
        execution_policy: { plan_parallelism: "serial", worktree_mode: "required" },
        plans: [{ id: APPENDED[0], title: "owned", file: `plans/${APPENDED[0]}.md`, status: "Todo", metadata: {} }],
      } as unknown as WorkflowSnapshot,
      expected: initialized.token,
      operationId: "create-wf-plan-owner",
    });
    const ownedBefore = await workflowFootprint(fixture.context);
    const conflicting = await refusalOf(() => workflowMutation(fixture, "op-plan-rows-owner", rowOperation(files, APPENDED)));
    expect(conflicting.code).toBe("execution.plan-target-conflict");
    expect(conflicting.details).toMatchObject({ plan_id: APPENDED[0], owner_workflow_id: "wf-plan-owner" });
    expect(conflicting.message).toContain('"wf-plan-owner"');
    expect(await workflowFootprint(fixture.context)).toEqual(ownedBefore);
  });

  test("two iteration workflows may still carry the same reviewed plan row", async () => {
    const { fixture, files } = await reconcileFixture("plan-rows-shared");
    const initialized = await readExecutionState(fixture.context);
    await createExecutionWorkflow(domainContext(fixture.context, { sessionId: "host-other-iteration", role: "coordinator", workflowId: "wf-other-iteration" }), {
      entry: { id: "wf-other-iteration", type: "iteration", started_at: TS, dir: "workflows/wf-other-iteration" } as WorkflowEntry,
      snapshot: {
        schema_version: 1,
        id: "wf-other-iteration",
        type: "iteration",
        status: "running",
        started_at: TS,
        updated_at: TS,
        phase: "phase-1-prepare",
        project: "harness",
        compass_ref: COMPASS_REF,
        branch: { base: "main", target: "main" },
        delivery_worktree_path: join(fixture.repoRoot, "wt-integration"),
        execution_policy: { plan_parallelism: "serial", worktree_mode: "required" },
        plans: [{ id: APPENDED[0], title: "shared", file: `plans/${APPENDED[0]}.md`, status: "Todo", metadata: {} }],
      } as unknown as WorkflowSnapshot,
      expected: initialized.token,
      operationId: "create-wf-other-iteration",
    });

    const appended = await workflowMutation(fixture, "op-plan-rows-shared", rowOperation(files, [APPENDED[0]!]));
    expect(appended.replayed).toBe(false);
    expect(rows(fixture.context, `select plan_id from execution_plans where plan_id = '${APPENDED[0]}' order by workflow_id`).map((row) => row.plan_id))
      .toEqual([APPENDED[0], APPENDED[0]]);
  });

  test("a row the compass does not declare, a malformed or forbidden entry, and an unreadable or inadmissible document each refuse with no write", async () => {
    const { fixture, files } = await reconcileFixture("plan-rows-refusals");
    const before = await workflowFootprint(fixture.context);
    const inadmissible = writePlanDocument(fixture, "row-e", { goal_contract: "" });
    writeFileSync(inadmissible, "---\nplan_id: [\n---\n# Unparseable\n");
    writeFileSync(
      fixture.compassPath,
      readFileSync(fixture.compassPath, "utf8").replace(/^plans: \[(.*)\]$/m, (_, listed: string) => `plans: [${listed}, row-e, row-missing]`),
    );
    const cases: ReadonlyArray<readonly [string, unknown, string | undefined]> = [
      ["an id the compass does not declare", { kind: "plan-rows", rows: [{ id: "row-unlisted", title: "unlisted", file: join(dirname(files[0]!), "row-unlisted.md") }] }, "coordination.invalid-input"],
      ["an empty batch", { kind: "plan-rows", rows: [] }, "coordination.invalid-input"],
      ["a duplicate id in the batch", { kind: "plan-rows", rows: [{ id: APPENDED[0], title: "one", file: files[0]! }, { id: APPENDED[0], title: "two", file: files[0]! }] }, "coordination.invalid-input"],
      ["a non-object entry", { kind: "plan-rows", rows: [APPENDED[0]] }, "coordination.invalid-input"],
      ["an empty title", { kind: "plan-rows", rows: [{ id: APPENDED[0], title: "", file: files[0]! }] }, "coordination.invalid-input"],
      ["a forbidden status", { kind: "plan-rows", rows: [{ id: APPENDED[0], title: "one", file: files[0]!, status: "Done" }] }, "coordination.forbidden-field"],
      ["a document that does not exist", { kind: "plan-rows", rows: [{ id: "row-missing", title: "missing", file: join(dirname(files[0]!), "row-missing.md") }] }, "plan-path.not-a-file"],
      ["a plan with unparseable frontmatter", { kind: "plan-rows", rows: [{ id: "row-e", title: "row-e title", file: inadmissible }] }, undefined],
      ["an extra operation key", { kind: "plan-rows", rows: [{ id: APPENDED[0], title: "one", file: files[0]! }], phase: "phase-2-execute" }, "coordination.forbidden-field"],
    ];
    for (const [index, [label, operation, code]] of cases.entries()) {
      const refusal = await refusalOf(() => workflowMutation(fixture, `op-plan-rows-bad-${index}`, operation as never));
      expect(`${label} -> ${refusal.code}`).toBe(`${label} -> ${code}`);
      if (index === 0) {
        expect(refusal.message).toContain(", then rerun mstar iteration run --compass <path> --operation <id>.");
        expect(refusal.message).not.toContain("and then recovery:");
      }
    }
    expect(await workflowFootprint(fixture.context)).toEqual(before);
  });

  test("propagates assertPlanAdmission advisory warnings through recovery.warnings on plan-rows reconciliation", async () => {
    const { fixture, files } = await reconcileFixture("plan-rows-advisory-warnings", ["row-warn"]);
    const stripped = readFileSync(files[0]!, "utf8").replace(/^goal_contract_confirmation:.*$\n?/m, "");
    writeFileSync(files[0]!, stripped);

    const receipt = await workflowMutation(fixture, "op-plan-rows-warn", rowOperation(files, ["row-warn"]));
    expect(receipt.replayed).toBe(false);
    expect(receipt.recovery?.warnings.some((entry) => entry.code === "lint.plan.frontmatter.missing" && entry.message.includes("goal_contract_confirmation"))).toBe(true);
  });

  test("a plan document that vanishes between the read and the commit is refused at the boundary", async () => {
    const { fixture, files } = await reconcileFixture("plan-rows-vanish");
    const before = await workflowFootprint(fixture.context);
    setWorkflowWitnessGapForTest(() => rmSync(files[0]!));
    let refused;
    try {
      refused = await refusalOf(() => workflowMutation(fixture, "op-plan-rows-vanish", rowOperation(files, APPENDED)));
    } finally {
      setWorkflowWitnessGapForTest(undefined);
    }
    expect(refused.code).toBe("coordination.invalid-transition");
    expect(await workflowFootprint(fixture.context)).toEqual(before);
  });

  test("a plan workflow carries no reviewed compass plan set, so it refuses the reconciliation", async () => {
    const fixture = await workflowFixture("plan-rows-plan-type");
    const before = await workflowFootprint(fixture.context);
    const refused = await refusalOf(() =>
      workflowMutation(fixture, "op-plan-rows-plan-type", {
        kind: "plan-rows",
        rows: [{ id: PLAN_ID, title: "again", file: join(dirname(storeDbPath(fixture.context)), "plans", `${PLAN_ID}.md`) }],
      }),
    );
    expect(refused.code).toBe("coordination.invalid-transition");
    expect(await workflowFootprint(fixture.context)).toEqual(before);
  });
});

/* ------------------------------------------------------------------------ *
 * §4.1 the prepare claim names a BRANCH, never the Assignment's claim string
 * ------------------------------------------------------------------------ */

/**
 * A standalone development row plus a real, clean source worktree on its
 * registered delivery branch — the scope a completion proves against.
 */
async function claimFixture(label: string): Promise<{
  fixture: Fixture;
  sourcePath: string;
  harness: string;
  sourceSha: string;
}> {
  const fixture = await workflowFixture(label);
  // The fixture's plan checkout already carries the delivery branch: a second
  // worktree on it would be refused by Git.
  const sourcePath = fixture.planPath;
  const harness = dirname(storeDbPath(fixture.context));
  writeText(join(harness, "plans", `${PLAN_ID}.md`), `# ${PLAN_ID}\n`);
  return {
    fixture,
    sourcePath,
    harness,
    sourceSha: execFileSync("git", ["rev-parse", "HEAD"], { cwd: sourcePath, encoding: "utf8" }).trim(),
  };
}

describe("execution-workflow: \u00A74.1 the prepare claim records source_branch", () => {
  test("a create-from claim records the branch as source_branch and completes", async () => {
    const { fixture, sourcePath, harness } = await claimFixture("claim-create-from");
    // The Assignment's own `Working branch: create <branch> from <base>` value,
    // handed to prepare verbatim: the recorded scope must be the BRANCH, so the
    // completion's source_branch is the registered delivery source.
    const prepared = await mutateExecutionPlan(domainContext(fixture.context, fixture.coordinatorCaller), {
      operationId: "op-claim-prepare", planId: PLAN_ID,
      operation: { kind: "prepare", config: { worktreePath: sourcePath, workingBranch: `create ${SOURCE_BRANCH} from main` } },
    });
    expect(prepared.data.plan.metadata).toMatchObject({ working_branch: SOURCE_BRANCH });
    await mutateExecutionPlan(domainContext(fixture.context, fixture.coordinatorCaller), {
      operationId: "op-claim-start", planId: PLAN_ID,
      operation: { kind: "progress", progress: { status: "InProgress", summary: "claim prepared", evidence_paths: [] } },
    });
    const sourceSha = execFileSync("git", ["rev-parse", "HEAD"], { cwd: sourcePath, encoding: "utf8" }).trim();
    const reports = ["qc.md", "qc-consolidated.md", "qa.md"].map((name) => join(harness, "plans", PLAN_ID, name));
    reports.forEach((path) => writeText(path, "# Claim fixture evidence\n"));
    const completed = await mutateExecutionPlan(domainContext(fixture.context, fixture.coordinatorCaller), {
      operationId: "op-claim-complete", planId: PLAN_ID,
      operation: {
        kind: "complete",
        evidence: {
          source_sha: sourceSha, review_base: sourceSha, review_head: sourceSha,
          qc: { decision: "Approve", reports: [reports[0]!], consolidated: reports[1]! },
          acceptance: { gate: "pm-acceptance", decision: "pass", report: reports[2]! },
        },
      },
    });
    expect(completed.data.plan.status).toBe("Done");
    expect(completed.data.coordination?.completion).toMatchObject({ source_branch: SOURCE_BRANCH });
  });

  test("a plain branch name is recorded as source_branch unchanged", async () => {
    const { fixture, sourcePath } = await claimFixture("claim-plain-branch");
    const prepared = await mutateExecutionPlan(domainContext(fixture.context, fixture.coordinatorCaller), {
      operationId: "op-plain-prepare", planId: PLAN_ID,
      operation: { kind: "prepare", config: { worktreePath: sourcePath, workingBranch: SOURCE_BRANCH } },
    });
    expect(prepared.data.plan.metadata).toMatchObject({ working_branch: SOURCE_BRANCH });
  });

  test("a claim that is not a branch records no source_branch and is refused with a named recovery", async () => {
    const { fixture, sourcePath } = await claimFixture("claim-not-a-branch");
    const before = await workflowFootprint(fixture.context);
    const refusal = await refusalOf(() =>
      mutateExecutionPlan(domainContext(fixture.context, fixture.coordinatorCaller), {
        operationId: "op-claim-refused", planId: PLAN_ID,
        // A create claim with no `<base>` — whitespace can never be part of a
        // branch name, so this is not one and never gets recorded as a scope.
        operation: { kind: "prepare", config: { worktreePath: sourcePath, workingBranch: "create feature/undeclared" } },
      }),
    );
    expect(refusal.code).toBe("coordination.invalid-input");
    expect(refusal.message).toContain("create <branch> from <base>");
    expect(refusal.message).toContain("mstar plan prepare");
    expect(refusal.details).toMatchObject({ field: "workingBranch", value: "create feature/undeclared" });
    expect(await workflowFootprint(fixture.context)).toEqual(before);
  });

  test("a claim spanning lines is refused instead of letting a later line name the branch", async () => {
    const { fixture, sourcePath } = await claimFixture("claim-multiline");
    const smuggled = `${SOURCE_BRANCH}\nWorking branch: feature/smuggled`;
    const before = await workflowFootprint(fixture.context);
    const refusal = await refusalOf(() =>
      mutateExecutionPlan(domainContext(fixture.context, fixture.coordinatorCaller), {
        operationId: "op-claim-multiline", planId: PLAN_ID,
        operation: { kind: "prepare", config: { worktreePath: sourcePath, workingBranch: smuggled } },
      }),
    );
    // The claim is ONE line. Reading it through the Assignment header grammar
    // would honour the injected `Working branch:` line and record that branch —
    // a smuggled scope, so the value is refused before the grammar ever runs.
    expect(refusal.code).toBe("coordination.invalid-input");
    expect(refusal.message).toContain("single line");
    expect(refusal.message).toContain("mstar plan prepare");
    expect(refusal.details).toMatchObject({ field: "workingBranch", value: smuggled });
    expect(await workflowFootprint(fixture.context)).toEqual(before);
    // The refusal records no branch: the row keeps the branch it was registered
    // with and never gains the smuggled one.
    expect(rows(fixture.context, `select state_json from execution_plans where plan_id = '${PLAN_ID}'`)[0]!.state_json)
      .not.toContain("feature/smuggled");
    expect((await readExecutionPlan(domainContext(fixture.context, fixture.coordinatorCaller), fixture.coordinator, PLAN_ID))
      .data.plan.metadata).toMatchObject({ working_branch: SOURCE_BRANCH });
  });
});

/* ------------------------------------------------------------------------ *
 * §4.2 `workflow.reopen`: a failed/stopped lifecycle returns to `running`
 * ------------------------------------------------------------------------ */

/** One `reopenExecutionWorkflow` call under the fixture's coordinator. */
function reopenWorkflow(
  fixture: Fixture,
  input: {
    operationId: string;
    reason?: string;
    expected?: ExecutionToken;
    /** Omitted → the engine generates the recovery-scope document (I-000297). */
    attestation?: ActivationAttestation;
    who?: ExecutionCaller;
  },
) {
  return reopenExecutionWorkflow(domainContext(fixture.context, input.who ?? fixture.coordinatorCaller), {
    workflowId: WORKFLOW_ID,
    reason: input.reason ?? "the failed lifecycle is reopened for further work",
    ...(input.attestation === undefined ? {} : { attestation: input.attestation }),
    operationId: input.operationId,
    ...(input.expected === undefined ? {} : { expected: input.expected }),
  });
}

/** The closed lifecycle's CAS address, exactly as `status validate` publishes it. */
async function terminalToken(fixture: Fixture): Promise<{ token: ExecutionToken; revision: number }> {
  const [entry] = (await readExecutionState(fixture.context)).data.terminalUnregistered ?? [];
  if (entry?.id !== WORKFLOW_ID) throw new Error("fixture: the addressed workflow is not closed");
  return { token: entry.token as ExecutionToken, revision: entry.revision };
}

/** The raw committed status/outcome of the addressed header. */
function storedHeader(context: StoreContext): Record<string, unknown> {
  const [row] = rows(
    context,
    `select (select count(*) as n from execution_registry where workflow_id = '${WORKFLOW_ID}') as registered, ` +
      `(select json_extract(state_json, '$.status') from execution_workflows where workflow_id = '${WORKFLOW_ID}') as status, ` +
      `(select json_extract(state_json, '$.ended_at') from execution_workflows where workflow_id = '${WORKFLOW_ID}') as ended_at, ` +
      `(select json_extract(state_json, '$.started_at') from execution_workflows where workflow_id = '${WORKFLOW_ID}') as started_at, ` +
      `(select json_extract(state_json, '$.type') from execution_workflows where workflow_id = '${WORKFLOW_ID}') as type`,
  );
  return row!;
}

describe("execution-workflow-reopen: \u00A74.2 a closed lifecycle returns to running on the same id", () => {
  test("a failed lifecycle reopens with its plan rows, history and identity anchors intact", async () => {
    const fixture = await workflowFixture("reopen-failed");
    const close = await workflowMutation(fixture, "op-reopen-close-failed", {
      kind: "lifecycle",
      status: "failed",
      reason: "the coordinator chain broke",
    });
    expect(close.data.workflows.some((workflow) => workflow.state.id === WORKFLOW_ID)).toBe(false);
    expect((await readExecutionState(fixture.context)).data.terminalUnregistered?.map((entry) => entry.id)).toEqual([WORKFLOW_ID]);
    const terminal = await terminalToken(fixture);
    const plansBefore = rows(
      fixture.context,
      `select * from execution_plans where workflow_id = '${WORKFLOW_ID}' order by ordinal`,
    );
    const headerBefore = parsedJson(rows(
      fixture.context,
      `select state_json from execution_workflows where workflow_id = '${WORKFLOW_ID}'`,
    )[0]!.state_json);
    const before = revisions(fixture.context);
    const reason = "the failed lifecycle is reopened under the operator's authorization";

    const receipt = await reopenWorkflow(fixture, {
      operationId: "op-reopen-failed",
      expected: terminal.token,
      attestation: attestation([]),
      reason,
    });
    expect(receipt.replayed).toBe(false);
    expect(receipt.actor_session_id).toBe(COORDINATOR_ID);
    expect(receipt.reason).toBe(reason);
    expect(receipt.recovery).toMatchObject({
      outcome: "applied",
      commitState: "committed",
      target: { workflowId: WORKFLOW_ID },
      applied: [
        `execution_workflows(${WORKFLOW_ID}) status failed \u2192 running`,
        `execution_registry(${WORKFLOW_ID}) restored`,
      ],
      unresolved: [],
      warnings: [],
      resolvedFrom: [
        { path: "attestation.operator", source: "ops-engineer (compass D29 / coordinator recovery decision)" },
        { path: "attestation.attestedAt", source: "2026-01-02T04:00:00.000Z" },
        // A reopen disposes no session row, so the recorded stop list is empty.
        { path: "attestation.stoppedSessions", source: "none" },
      ],
    });

    // Routed again as `running`, same identity anchors, same plan rows.
    const reopened = receipt.data.workflows.find((workflow) => workflow.state.id === WORKFLOW_ID)!;
    expect(reopened.state.status).toBe("running");
    expect(reopened.state.ended_at).toBeUndefined();
    expect(identityAnchors(reopened.state as unknown as Record<string, unknown>)).toEqual(identityAnchors(headerBefore));
    expect(reopened.plans.map((entry) => entry.plan.id)).toEqual([PLAN_ID]);
    expect(rows(
      fixture.context,
      `select * from execution_plans where workflow_id = '${WORKFLOW_ID}' order by ordinal`,
    )).toEqual(plansBefore);
    expect(storedHeader(fixture.context)).toMatchObject({ registered: 1, status: "running", ended_at: null, started_at: TS, type: "plan" });
    // One accepted operation: workflow + store once, and the membership change once.
    expect(revisions(fixture.context)).toEqual({
      root: before.root + 1,
      store: before.store + 1,
      workflow: before.workflow + 1,
    });
    // History survives: the close's surviving receipt and this reopen's receipt.
    expect(rows(
      fixture.context,
      `select operation_id from execution_operations where workflow_id = '${WORKFLOW_ID}' order by rowid`,
    ).map((row) => row.operation_id)).toEqual(["op-reopen-close-failed", "op-reopen-failed"]);
    expect((await readExecutionState(fixture.context)).data.terminalUnregistered).toBeUndefined();
  });

  test("a stopped lifecycle reopens under a consumerless recovery-scope attestation, and plan work resumes", async () => {
    const fixture = await workflowFixture("reopen-stopped");
    await workflowMutation(fixture, "op-reopen-close-stopped", {
      kind: "lifecycle",
      status: "stopped",
      reason: "the operator stopped the lifecycle",
    });
    // A closed lifecycle is out of routing: the plan write the caller wants is
    // refused before the reopen and accepted after it, on the SAME id.
    const outOfRouting = await refusalOf(() => mutateExecutionPlan(domainContext(fixture.context, fixture.coordinatorCaller), {
      operationId: "op-reopen-plan-before",
      planId: PLAN_ID,
      operation: { kind: "progress", progress: { status: "InProgress", summary: "resume", evidence_paths: [] } },
    }));
    expect(outOfRouting.code).toBe("coordination.workflow-not-running");

    // The store is already active, so the recovery-scope document needs no
    // installed consumer and makes no stop claim (empty `stoppedSessions`).
    const consumerless = {
      version: ACTIVATION_PROTOCOL_VERSION,
      attestedAt: "2026-01-02T05:00:00.000Z",
      operator: { actor: "ops-engineer", authorizationRef: "reopen decision D30" },
      stoppedSessions: [],
    } as unknown as ActivationAttestation;
    const receipt = await reopenWorkflow(fixture, {
      operationId: "op-reopen-stopped",
      attestation: consumerless,
    });
    expect(receipt.recovery?.resolvedFrom).toContainEqual({
      path: "attestation.operator",
      source: "ops-engineer (reopen decision D30)",
    });
    expect(storedHeader(fixture.context)).toMatchObject({ registered: 1, status: "running", ended_at: null });

    const progress = await mutateExecutionPlan(domainContext(fixture.context, fixture.coordinatorCaller), {
      operationId: "op-reopen-plan-after",
      planId: PLAN_ID,
      operation: { kind: "progress", progress: { status: "InProgress", summary: "resume", evidence_paths: [] } },
    });
    expect(progress.data.plan.status).toBe("InProgress");
    expect(progress.data.workflow.id).toBe(WORKFLOW_ID);
  });

  test("completed is never reopened and a non-terminal lifecycle is not terminal", async () => {
    const completed = await workflowFixture("reopen-completed");
    setRowStatus(completed.context, PLAN_ID, "Done");
    await workflowMutation(completed, "op-reopen-delivery", { kind: "delivery", delivery: DELIVERY_TAIL });
    await workflowMutation(completed, "op-reopen-close-completed", {
      kind: "lifecycle",
      status: "completed",
      reason: "delivery tail verified",
    });
    const completedBefore = workflowFootprint(completed.context);
    const completedRefusal = await refusalOf(() => reopenWorkflow(completed, {
      operationId: "op-reopen-completed",
      reason: "reopen a completed lifecycle",
      attestation: attestation([]),
    }));
    expect(completedRefusal.code).toBe("workflow.reopen-completed");
    expect(completedRefusal.message).toContain("never reopened");
    expect(await workflowFootprint(completed.context)).toEqual(completedBefore);

    // running and paused are both non-terminal: there is nothing to reopen.
    const active = await workflowFixture("reopen-not-terminal");
    const runningBefore = workflowFootprint(active.context);
    const running = await refusalOf(() => reopenWorkflow(active, {
      operationId: "op-reopen-running",
      attestation: attestation([]),
    }));
    expect(running.code).toBe("workflow.reopen-not-terminal");
    expect(running.message).toContain("running");
    expect(await workflowFootprint(active.context)).toEqual(runningBefore);

    await workflowMutation(active, "op-reopen-pause", { kind: "lifecycle", status: "paused", reason: "paused for inspection" });
    const pausedBefore = workflowFootprint(active.context);
    const paused = await refusalOf(() => reopenWorkflow(active, {
      operationId: "op-reopen-paused",
      attestation: attestation([]),
    }));
    expect(paused.code).toBe("workflow.reopen-not-terminal");
    expect(paused.message).toContain("paused");
    expect(await workflowFootprint(active.context)).toEqual(pausedBefore);
  });


  test("a legacy stopped iteration is never reopened into the retired anchor model", async () => {
    const fixture = await workflowFixture("reopen-retired-anchor", [], "iteration");
    withRaw(fixture.context, (db) => {
      db.prepare(
        "update execution_workflows set state_json = json_set(state_json, '$.branch.integration', 'iteration/legacy', '$.status', 'stopped', '$.ended_at', ?) where workflow_id = ?",
      ).run(TS, WORKFLOW_ID);
    });
    const before = await workflowFootprint(fixture.context);
    const refusal = await refusalOf(() => reopenWorkflow(fixture, {
      operationId: "op-reopen-retired-anchor",
      reason: "resume the stopped aggregate workflow",
      attestation: attestation([]),
    }));
    expect(refusal.code).toBe("workflow.reopen-retired-anchor");
    expect(refusal.message).toContain("retired integration model");
    expect(String(refusal.details.recovery)).toContain("register a replacement workflow under the new shape");
    expect(await workflowFootprint(fixture.context)).toEqual(before);

    withRaw(fixture.context, (db) => {
      db.prepare(
        "update execution_workflows set state_json = json_set(state_json, '$.branch.integration', '') where workflow_id = ?",
      ).run(WORKFLOW_ID);
    });
    const beforeEmpty = await workflowFootprint(fixture.context);
    const emptyRefusal = await refusalOf(() => reopenWorkflow(fixture, {
      operationId: "op-reopen-retired-anchor-empty",
      reason: "resume the stopped aggregate workflow",
      attestation: attestation([]),
    }));
    expect(emptyRefusal.code).toBe("workflow.reopen-retired-anchor");
    expect(await workflowFootprint(fixture.context)).toEqual(beforeEmpty);
  });

  test("a stale terminal CAS refuses without a footprint, while an omitted authorization document is generated", async () => {
    const fixture = await workflowFixture("reopen-refusals");
    await workflowMutation(fixture, "op-reopen-refusal-close", {
      kind: "lifecycle",
      status: "stopped",
      reason: "stopped before the reopen",
    });
    const terminal = await terminalToken(fixture);
    const before = workflowFootprint(fixture.context);

    // The token of the revision the close superseded: the CAS is strict.
    const stale = await refusalOf(() => reopenWorkflow(fixture, {
      operationId: "op-reopen-stale",
      expected: executionToken("workflow", fixture.storeId, fixture.epoch, [WORKFLOW_ID], terminal.revision - 1),
      attestation: attestation([]),
    }));
    expect(stale.code).toBe("execution.stale-token");
    expect(await workflowFootprint(fixture.context)).toEqual(before);

    // No operator document: the reopen generates its recovery-scope document
    // (I-000297) from its own recorded facts — the caller as operator, the
    // replay id as authorizationRef, and an EMPTY stop list (a reopen binds no
    // coordinator and revokes no session row, so it claims no stop).
    const generated = await reopenWorkflow(fixture, {
      operationId: "op-reopen-generated",
      expected: terminal.token,
    });
    expect(generated.replayed).toBe(false);
    expect(generated.recovery?.resolvedFrom).toEqual([
      { path: "attestation.operator", source: `${fixture.coordinatorCaller.sessionId} (op-reopen-generated)` },
      { path: "attestation.attestedAt", source: expect.any(String) },
      { path: "attestation.stoppedSessions", source: "none" },
    ]);
    expect(storedHeader(fixture.context)).toMatchObject({ registered: 1, status: "running", ended_at: null });
  });

  test("an identical retry replays the attributed receipt and writes nothing", async () => {
    const fixture = await workflowFixture("reopen-replay");
    await workflowMutation(fixture, "op-reopen-replay-close", {
      kind: "lifecycle",
      status: "failed",
      reason: "failed before the reopen",
    });
    const terminal = await terminalToken(fixture);
    const request = {
      operationId: "op-reopen-replay",
      reason: "reopen after the operator decision",
      expected: terminal.token,
      attestation: attestation([]),
    };
    const first = await reopenWorkflow(fixture, request);
    const after = revisions(fixture.context);
    // The workflow is `running` now, yet the SAME operation id still replays its
    // recorded receipt instead of being answered as "not terminal".
    const replay = await reopenWorkflow(fixture, request);
    expect(replay.replayed).toBe(true);
    expect(replay.actor_session_id).toBe(first.actor_session_id);
    expect(replay.reason).toBe(first.reason);
    expect(replay.recovery).toEqual(first.recovery);
    expect(revisions(fixture.context)).toEqual(after);
    expect(rows(
      fixture.context,
      `select count(*) as n from execution_operations where workflow_id = '${WORKFLOW_ID}'`,
    )[0]!.n).toBe(2);
  });

  test("a residue registry row a crashed close left is repaired, not duplicated", async () => {
    const fixture = await workflowFixture("reopen-residue");
    await workflowMutation(fixture, "op-reopen-residue-close", {
      kind: "lifecycle",
      status: "stopped",
      reason: "stopped with the registry row left behind",
    });
    const terminal = await terminalToken(fixture);
    // The residue a crashed/foreign writer leaves: the terminal header still
    // carries its ACTIVE registry row.
    withRaw(fixture.context, (db) => {
      db.prepare("insert into execution_registry(workflow_id, entry_json) values (?, ?)").run(
        WORKFLOW_ID,
        JSON.stringify({ id: WORKFLOW_ID, type: "plan", started_at: TS, dir: `workflows/${WORKFLOW_ID}` }),
      );
    });
    const before = revisions(fixture.context);

    await reopenWorkflow(fixture, {
      operationId: "op-reopen-residue",
      expected: terminal.token,
      attestation: attestation([]),
    });

    expect(rows(
      fixture.context,
      `select entry_json from execution_registry where workflow_id = '${WORKFLOW_ID}'`,
    )).toEqual([{ entry_json: JSON.stringify({ id: WORKFLOW_ID, type: "plan", started_at: TS, dir: `workflows/${WORKFLOW_ID}` }) }]);
    // The residue repair and the restored membership are ONE root advance.
    expect(revisions(fixture.context)).toEqual({
      root: before.root + 1,
      store: before.store + 1,
      workflow: before.workflow + 1,
    });
    expect(storedHeader(fixture.context)).toMatchObject({ registered: 1, status: "running", ended_at: null });
  });
});

/* ------------------------------------------------------------------------ *
 * The iteration layer-publication reminder on `complete`
 * (docs/adr/implemented/process/2026-11-27-iteration-layer-publication-lint.md)
 * ------------------------------------------------------------------------ */

/** The fixture's compass with a real `## Plans` / `## PR stack` body. A `null`
 * stack omits the section entirely: the aggregate-rollout shape the rule has to
 * refuse while an earlier Done plan has no row. `withBuild` extends each row
 * with the optional `Build` column.
 * see docs/adr/implemented/process/2026-11-27-iteration-layer-publication-lint.md */
function writeLayerCompass(
  fixture: Fixture,
  plans: ReadonlyArray<[string, string]>,
  stack: readonly string[] | null,
  withBuild = false,
): void {
  writeText(fixture.compassPath, [
    "---",
    `iteration_id: ${ITERATION_ID}`,
    "start_date: 2026-01-01",
    "status: active",
    "iteration_base_branch: main",
    "target_branch: main",
    `plans: [${plans.map(([id]) => id).join(", ")}]`,
    "---",
    "",
    `# ${ITERATION_ID}`,
    "",
    "## Plans",
    "",
    "| plan_id | Name | Status | Notes |",
    "|---|---|---|---|",
    ...plans.map(([id, status]) => `| ${id} | ${id} title | ${status} | |`),
    "",
    ...(stack === null ? [] : [
      "## PR stack",
      "",
      `| # | Accountable plan | Repo / PR | Branch refs | Witnessed base -> head | Readiness | Merge evidence |${withBuild ? " Build |" : ""}`,
      `|---|---|---|---|---|---|---|${withBuild ? "---|" : ""}`,
      ...stack,
      "",
    ]),
  ].join("\n"));
}

/** One iteration completion request proven end to end on the fixture's repos.
 * `extraPlanIds` register BEFORE the completing plan and `laterPlanIds` after,
 * so each is an EARLIER or LATER row in `execution_plans.ordinal`.
 * see docs/adr/implemented/process/2026-11-27-iteration-layer-publication-lint.md */
async function iterationCompletion(
  label: string,
  extraPlanIds: readonly string[],
  laterPlanIds: readonly string[] = [],
) {
  const fixture = await workflowFixture(label, extraPlanIds, "iteration", laterPlanIds);
  // The store's row status is the authority the completion reads, so an earlier
  // plan is marked Done there; the compass copy is written per test.
  // see docs/adr/implemented/process/2026-11-27-iteration-layer-publication-lint.md
  for (const planId of extraPlanIds) setRowStatus(fixture.context, planId, "Done");
  const sourcePath = fixture.planPath;
  runGit(["-c", "user.email=t@t", "-c", "user.name=t", "commit", "-q", "--allow-empty", "-m", "reviewed source"], sourcePath);
  const sourceSha = execFileSync("git", ["rev-parse", "HEAD"], { cwd: sourcePath, encoding: "utf8" }).trim();
  const baseSha = execFileSync("git", ["rev-parse", "HEAD"], { cwd: fixture.integrationPath, encoding: "utf8" }).trim();
  runGit(["-c", "user.email=t@t", "-c", "user.name=t", "merge", "-q", "--no-ff", sourceSha, "-m", "serial source merge"], fixture.integrationPath);
  const resultSha = publishDeliveryRef(fixture);
  seedDeliveryBase(fixture, baseSha);
  const harness = dirname(storeDbPath(fixture.context));
  writeText(join(harness, "plans", `${PLAN_ID}.md`), `# ${PLAN_ID}\n`);
  await mutateExecutionPlan(domainContext(fixture.context, fixture.coordinatorCaller), {
    operationId: `op-layer-prepare-${label}`, planId: PLAN_ID,
    operation: { kind: "prepare", config: { worktreePath: sourcePath, workingBranch: SOURCE_BRANCH } },
  });
  await mutateExecutionPlan(domainContext(fixture.context, fixture.coordinatorCaller), {
    operationId: `op-layer-start-${label}`, planId: PLAN_ID,
    operation: { kind: "progress", progress: { status: "InProgress", summary: "source reviewed and merged", evidence_paths: [] } },
  });
  const reports = ["qc.md", "qc-consolidated.md", "qa.md"].map((name) => join(harness, "plans", PLAN_ID, name));
  reports.forEach((path) => writeText(path, "# Isolated layer fixture\n"));
  plantMergeClaim(fixture.context, {
    ownerEpoch: fixture.epoch, holder: COORDINATOR_ID,
    claimed_at: "2026-01-02T05:00:00.000Z", target_branch: "main",
  });
  const complete = {
    operationId: `op-layer-complete-${label}`, planId: PLAN_ID,
    operation: {
      kind: "complete" as const,
      evidence: {
        source_sha: sourceSha, review_base: baseSha, review_head: sourceSha,
        qc: { decision: "Approve" as const, reports: [reports[0]!], consolidated: reports[1]! },
        acceptance: { gate: "pm-acceptance" as const, decision: "pass" as const, report: reports[2]! },
      },
      delivery: { base_sha: baseSha, result_sha: resultSha, layer_ref: DELIVERY_REF },
    },
  };
  return { fixture, complete };
}

describe("execution-workflow: iteration layer publication on complete", () => {
  test("an earlier Done plan with no PR stack row soft-lands with a layer advisory naming that plan", async () => {
    const { fixture, complete } = await iterationCompletion("layer-missing-row", ["p-earlier"]);
    writeLayerCompass(fixture, [["p-earlier", "Done"], [PLAN_ID, "InProgress"]], []);
    const completed = await mutateExecutionPlan(domainContext(fixture.context, fixture.coordinatorCaller), complete);
    expect(completed.data.plan.status).toBe("Done");
    const advisory = completed.recovery?.warnings.find((warning) => warning.code === "completion.layer-advisory");
    expect(advisory?.message).toContain('"p-earlier"');
    expect(advisory?.message).toContain("PR stack");
    expect(advisory?.message).toContain("add that row");
  });

  test("a compass with no PR stack section soft-lands with a layer advisory while an earlier plan is Done", async () => {
    const { fixture, complete } = await iterationCompletion("layer-no-section", ["p-earlier"]);
    writeLayerCompass(fixture, [["p-earlier", "Done"], [PLAN_ID, "InProgress"]], null);
    const completed = await mutateExecutionPlan(domainContext(fixture.context, fixture.coordinatorCaller), complete);
    expect(completed.data.plan.status).toBe("Done");
    const advisory = completed.recovery?.warnings.find((warning) => warning.code === "completion.layer-advisory");
    expect(advisory?.message).toContain("no `## PR stack` section");
    expect(advisory?.message).toContain('"p-earlier"');
  });

  test("a compass with no PR stack section does not refuse the first plan, which has no earlier Done plan", async () => {
    const { fixture, complete } = await iterationCompletion("layer-no-section-first", []);
    writeLayerCompass(fixture, [[PLAN_ID, "InProgress"]], null);
    const completed = await mutateExecutionPlan(domainContext(fixture.context, fixture.coordinatorCaller), complete);
    expect(completed.data.plan.status).toBe("Done");
  });

  test("the earlier window is the store's registration order, not the compass row order", async () => {
    const { fixture, complete } = await iterationCompletion("layer-absent-anchor", [], ["p-later"]);
    // `p-later` is registered AFTER the completing plan, so its Done status says
    // nothing about an owed layer; the compass supplies row existence only.
    // see docs/adr/implemented/process/2026-11-27-iteration-layer-publication-lint.md
    setRowStatus(fixture.context, "p-later", "Done");
    writeLayerCompass(fixture, [["p-later", "Done"]], []);
    const completed = await mutateExecutionPlan(domainContext(fixture.context, fixture.coordinatorCaller), complete);
    expect(completed.data.plan.status).toBe("Done");
  });

  test("a PR stack table with no Accountable plan column soft-lands with a layer advisory", async () => {
    const { fixture, complete } = await iterationCompletion("layer-no-accountable-column", ["p-earlier"]);
    writeLayerCompass(fixture, [["p-earlier", "Done"], [PLAN_ID, "InProgress"]], []);
    // Replace the stack table with a two-column one whose second cell happens to
    // name the plan: only a named plan column may account for it.
    // see docs/adr/implemented/process/2026-11-27-iteration-layer-publication-lint.md
    const text = readFileSync(fixture.compassPath, "utf8");
    writeFileSync(
      fixture.compassPath,
      text.replace(
        "| # | Accountable plan | Repo / PR | Branch refs | Witnessed base -> head | Readiness | Merge evidence |\n|---|---|---|---|---|---|---|",
        "| Layer | Notes |\n|---|---|",
      ) + "| s1 | p-earlier |\n",
    );
    const completed = await mutateExecutionPlan(domainContext(fixture.context, fixture.coordinatorCaller), complete);
    expect(completed.data.plan.status).toBe("Done");
    const advisory = completed.recovery?.warnings.find((warning) => warning.code === "completion.layer-advisory");
    expect(advisory?.message).toContain("`Accountable plan`");
    expect(advisory?.message).toContain('"p-earlier"');
  });

  test("a PR stack table labelled Plan accounts for the earlier plan without a layer advisory", async () => {
    const { fixture, complete } = await iterationCompletion("layer-plan-column-label", ["p-earlier"]);
    writeLayerCompass(
      fixture,
      [["p-earlier", "Done"], [PLAN_ID, "InProgress"]],
      ["| s1 | p-earlier | o/r #6 | layer <- main | a -> b | landed | merged |"],
    );
    const text = readFileSync(fixture.compassPath, "utf8");
    writeFileSync(
      fixture.compassPath,
      text.replace(
        "| # | Accountable plan | Repo / PR | Branch refs | Witnessed base -> head | Readiness | Merge evidence |",
        "| # | Plan | Repo / PR | Branch refs | Witnessed base -> head | Readiness | Merge evidence |",
      ),
    );
    const completed = await mutateExecutionPlan(domainContext(fixture.context, fixture.coordinatorCaller), complete);
    expect(completed.data.plan.status).toBe("Done");
    expect(completed.recovery?.warnings.some((warning) => warning.code === "completion.layer-advisory")).toBe(false);
  });

  test("an earlier store row Done with a lagging compass status soft-lands with a layer advisory", async () => {
    const { fixture, complete } = await iterationCompletion("layer-compass-status-lag", ["p-earlier"]);
    // The publication was delayed by a size stop: the store row is Done while
    // the compass status still says InProgress.
    // see docs/adr/implemented/process/2026-11-27-iteration-layer-publication-lint.md
    setRowStatus(fixture.context, "p-earlier", "Done");
    writeLayerCompass(fixture, [["p-earlier", "InProgress"], [PLAN_ID, "InProgress"]], []);
    const completed = await mutateExecutionPlan(domainContext(fixture.context, fixture.coordinatorCaller), complete);
    expect(completed.data.plan.status).toBe("Done");
    expect(completed.recovery?.warnings.some((warning) => warning.code === "completion.layer-advisory")).toBe(true);
  });

  test("the same completion passes once the earlier plan's PR stack row exists", async () => {
    const { fixture, complete } = await iterationCompletion("layer-row-present", ["p-earlier"]);
    writeLayerCompass(
      fixture,
      [["p-earlier", "Done"], [PLAN_ID, "InProgress"]],
      ["| s1 | p-earlier | o/r #6 | layer <- main | a -> b | landed | merged |"],
    );
    const completed = await mutateExecutionPlan(domainContext(fixture.context, fixture.coordinatorCaller), complete);
    expect(completed.data.plan.status).toBe("Done");
  });

  test("an earlier Done plan's real-PR row without a passing Build soft-lands with a layer advisory", async () => {
    const { fixture, complete } = await iterationCompletion("layer-build-missing", ["p-earlier"]);
    writeLayerCompass(
      fixture,
      [["p-earlier", "Done"], [PLAN_ID, "InProgress"]],
      ["| s1 | p-earlier | o/r #6 | layer <- main | a -> b | landed | merged | pending |"],
      true,
    );
    const completed = await mutateExecutionPlan(domainContext(fixture.context, fixture.coordinatorCaller), complete);
    expect(completed.data.plan.status).toBe("Done");
    const advisory = completed.recovery?.warnings.find((warning) => warning.code === "completion.layer-advisory");
    expect(advisory?.message).toContain('"p-earlier"');
    expect(advisory?.message).toContain("`Build` cell");
  });

  test("a passing Build cell on the earlier real-PR row lets the completion through", async () => {
    const { fixture, complete } = await iterationCompletion("layer-build-pass", ["p-earlier"]);
    writeLayerCompass(
      fixture,
      [["p-earlier", "Done"], [PLAN_ID, "InProgress"]],
      ["| s1 | p-earlier | o/r #6 | layer <- main | a -> b | landed | merged | pass (cargo check) |"],
      true,
    );
    const completed = await mutateExecutionPlan(domainContext(fixture.context, fixture.coordinatorCaller), complete);
    expect(completed.data.plan.status).toBe("Done");
  });

  test("a compass with no Build column still completes", async () => {
    const { fixture, complete } = await iterationCompletion("layer-build-no-column", ["p-earlier"]);
    writeLayerCompass(
      fixture,
      [["p-earlier", "Done"], [PLAN_ID, "InProgress"]],
      ["| s1 | p-earlier | o/r #6 | layer <- main | a -> b | landed | merged |"],
    );
    const completed = await mutateExecutionPlan(domainContext(fixture.context, fixture.coordinatorCaller), complete);
    expect(completed.data.plan.status).toBe("Done");
  });

  test("the completing plan's own missing row never blocks itself", async () => {
    const { fixture, complete } = await iterationCompletion("layer-own-row", ["p-earlier"]);
    // The earlier layer is published; this plan's own layer is published after
    // compound, so its row cannot exist yet.
    // see docs/adr/implemented/process/2026-11-27-iteration-layer-publication-lint.md
    writeLayerCompass(
      fixture,
      [["p-earlier", "Done"], [PLAN_ID, "Done"]],
      ["| s1 | p-earlier | o/r #6 | layer <- main | a -> b | landed | merged |"],
    );
    const completed = await mutateExecutionPlan(domainContext(fixture.context, fixture.coordinatorCaller), complete);
    expect(completed.data.plan.status).toBe("Done");
  });

  test("an unset compass_ref skips the layer reminder instead of refusing", async () => {
    const { fixture, complete } = await iterationCompletion("layer-unset-ref", ["p-earlier"]);
    writeLayerCompass(fixture, [["p-earlier", "Done"], [PLAN_ID, "InProgress"]], []);
    // No registered pointer: locating the compass belongs to the registration and
    // compass checks, so this reminder has no document and says nothing.
    // see docs/adr/implemented/process/2026-11-27-iteration-layer-publication-lint.md
    withRaw(fixture.context, (db) => {
      db.prepare("update execution_workflows set state_json = json_remove(state_json, '$.compass_ref') where workflow_id = ?").run(WORKFLOW_ID);
    });
    const completed = await mutateExecutionPlan(domainContext(fixture.context, fixture.coordinatorCaller), complete);
    expect(completed.data.plan.status).toBe("Done");
  });

  test("an unreadable compass skips the layer reminder instead of refusing", async () => {
    const { fixture, complete } = await iterationCompletion("layer-unreadable-ref", ["p-earlier"]);
    writeLayerCompass(fixture, [["p-earlier", "Done"], [PLAN_ID, "InProgress"]], []);
    // A pointer to a path that cannot be read (here: absent) is not this
    // reminder's refusal; it never invents a second cause for its own read.
    // see docs/adr/implemented/process/2026-11-27-iteration-layer-publication-lint.md
    withRaw(fixture.context, (db) => {
      db.prepare("update execution_workflows set state_json = json_set(state_json, '$.compass_ref', ?) where workflow_id = ?")
        .run("iterations/iter-gone/delivery-compass.md", WORKFLOW_ID);
    });
    const completed = await mutateExecutionPlan(domainContext(fixture.context, fixture.coordinatorCaller), complete);
    expect(completed.data.plan.status).toBe("Done");
  });

  test("a non-regular compass path skips the layer reminder instead of refusing", async () => {
    const { fixture, complete } = await iterationCompletion("layer-non-regular-ref", ["p-earlier"]);
    // A directory where the compass document is expected cannot be read as one;
    // like an absent file it belongs to the registration checks, not a refusal.
    // see docs/adr/implemented/process/2026-11-27-iteration-layer-publication-lint.md
    rmSync(fixture.compassPath);
    mkdirSync(fixture.compassPath, { recursive: true });
    const completed = await mutateExecutionPlan(domainContext(fixture.context, fixture.coordinatorCaller), complete);
    expect(completed.data.plan.status).toBe("Done");
  });

  test("a compass above the read ceiling skips the layer reminder instead of allocating it", async () => {
    const { fixture, complete } = await iterationCompletion("layer-oversized-compass", ["p-earlier"]);
    writeLayerCompass(fixture, [["p-earlier", "Done"], [PLAN_ID, "InProgress"]], []);
    // This body WOULD refuse (an earlier Done plan has no row) and is only padded
    // past the 1 MiB ceiling, so a bounded read leaves it unreadable here.
    // see docs/adr/implemented/process/2026-11-27-iteration-layer-publication-lint.md
    writeFileSync(fixture.compassPath, readFileSync(fixture.compassPath, "utf8") + "\0".repeat(1 << 20));
    const completed = await mutateExecutionPlan(domainContext(fixture.context, fixture.coordinatorCaller), complete);
    expect(completed.data.plan.status).toBe("Done");
  });

  // `mkfifo` is POSIX-only, so Windows must report a SKIP, not a pass; the
  // directory case above stays the portable non-regular proof.
  // see docs/adr/implemented/process/2026-11-27-iteration-layer-publication-lint.md
  test.skipIf(process.platform === "win32")("a FIFO compass is skipped instead of blocking the completion", async () => {
    const { fixture, complete } = await iterationCompletion("layer-fifo-compass", ["p-earlier"]);
    rmSync(fixture.compassPath);
    execFileSync("mkfifo", [fixture.compassPath]);
    // A FIFO with no writer blocks a plain read forever, so the completion runs
    // in a CHILD with a hard kill: a regression fails in seconds instead of
    // hanging this process. The fixture is a real Git harness, so the child
    // re-enters the same public transport rather than a stub.
    // see docs/adr/implemented/process/2026-11-27-iteration-layer-publication-lint.md
    const engineModule = new URL("../src/application/execution-coordination.ts", import.meta.url).href;
    const child = spawnSync(
      process.execPath,
      ["-e", [
        `import { mutateExecutionPlan } from ${JSON.stringify(engineModule)};`,
        "const request = JSON.parse(process.env.MSTAR_FIFO_REQUEST);",
        "const result = await mutateExecutionPlan(JSON.parse(process.env.MSTAR_FIFO_CONTEXT), request);",
        "console.log(result.data.plan.status);",
      ].join(" ")],
      {
        cwd: fixture.repoRoot,
        encoding: "utf8",
        // Shorter than this test's own timeout, so a regression reports the
        // child's kill instead of bun killing the test around it.
        // see docs/adr/implemented/process/2026-11-27-iteration-layer-publication-lint.md
        timeout: 10_000,
        killSignal: "SIGKILL",
        env: {
          ...process.env,
          MSTAR_FIFO_REQUEST: JSON.stringify(complete),
          MSTAR_FIFO_CONTEXT: JSON.stringify(domainContext(fixture.context, fixture.coordinatorCaller)),
        },
      },
    );
    expect({ signal: child.signal, status: child.status }).toEqual({ signal: null, status: 0 });
    expect(child.stdout.trim()).toBe("Done");
  }, 30_000);

  test("a report-only workflow completion is unaffected by the compass layer table", async () => {
    const { fixture, harness } = await claimFixture("layer-report-only-unaffected");
    // A standalone report-only row publishes no PR at all: the layer reminder
    // is the iteration route's, so the same unrecorded Done plan says nothing.
    // see docs/adr/implemented/process/2026-11-27-iteration-layer-publication-lint.md
    writeLayerCompass(fixture, [["p-earlier", "Done"], [PLAN_ID, "InProgress"]], []);
    withRaw(fixture.context, (db) => {
      db.prepare("update execution_workflows set state_json = json_set(json_remove(state_json, '$.branch'), '$.delivery_kind', ?, '$.completion_policy', ?) where workflow_id = ?")
        .run("verification/report-only", "acceptance report", WORKFLOW_ID);
    });
    const reports = ["qc.md", "qc-consolidated.md", "qa.md"].map((name) => join(harness, "plans", PLAN_ID, name));
    reports.forEach((path) => writeText(path, "# Report-only fixture evidence\n"));
    await mutateExecutionPlan(domainContext(fixture.context, fixture.coordinatorCaller), {
      operationId: "op-layer-report-only-start", planId: PLAN_ID,
      operation: { kind: "progress", progress: { status: "InProgress", summary: "report reviewed", evidence_paths: [] } },
    });
    const completed = await mutateExecutionPlan(domainContext(fixture.context, fixture.coordinatorCaller), {
      operationId: "op-layer-report-only-complete", planId: PLAN_ID,
      operation: {
        kind: "complete",
        evidence: {
          qc: { decision: "Approve", reports: [reports[0]!], consolidated: reports[1]! },
          acceptance: { gate: "pm-acceptance", decision: "pass", report: reports[2]! },
        },
      },
    });
    expect(completed.data.plan.status).toBe("Done");
  });

  test("a standalone development completion ignores the compass layer table", async () => {
    const { fixture, sourcePath, harness } = await claimFixture("layer-development-unaffected");
    // The plan workflow's own compass names an earlier Done plan of another
    // iteration with no row: a development plan publishes one PR.
    // see docs/adr/implemented/process/2026-11-27-iteration-layer-publication-lint.md
    writeLayerCompass(fixture, [["p-earlier", "Done"], [PLAN_ID, "Done"]], []);
    await mutateExecutionPlan(domainContext(fixture.context, fixture.coordinatorCaller), {
      operationId: "op-layer-dev-prepare", planId: PLAN_ID,
      operation: { kind: "prepare", config: { worktreePath: sourcePath, workingBranch: SOURCE_BRANCH } },
    });
    await mutateExecutionPlan(domainContext(fixture.context, fixture.coordinatorCaller), {
      operationId: "op-layer-dev-start", planId: PLAN_ID,
      operation: { kind: "progress", progress: { status: "InProgress", summary: "development reviewed", evidence_paths: [] } },
    });
    const sourceSha = execFileSync("git", ["rev-parse", "HEAD"], { cwd: sourcePath, encoding: "utf8" }).trim();
    const reports = ["qc.md", "qc-consolidated.md", "qa.md"].map((name) => join(harness, "plans", PLAN_ID, name));
    reports.forEach((path) => writeText(path, "# Development fixture evidence\n"));
    const completed = await mutateExecutionPlan(domainContext(fixture.context, fixture.coordinatorCaller), {
      operationId: "op-layer-dev-complete", planId: PLAN_ID,
      operation: {
        kind: "complete",
        evidence: {
          source_sha: sourceSha, review_base: sourceSha, review_head: sourceSha,
          qc: { decision: "Approve", reports: [reports[0]!], consolidated: reports[1]! },
          acceptance: { gate: "pm-acceptance", decision: "pass", report: reports[2]! },
        },
      },
    });
    expect(completed.data.plan.status).toBe("Done");
  });
});

function reviewCheckout(fixture: Fixture, label: string): string {
  const path = join(fixture.repoRoot, `wt-${label}`);
  runGit(["worktree", "add", "-q", "-b", `review/${label}`, path], fixture.repoRoot);
  return realpathSync(path);
}

function commitInCheckout(path: string, message: string): string {
  writeText(join(path, "review.txt"), `${message}\n`);
  runGit(["add", "-A"], path);
  runGit(["-c", "user.email=t@t", "-c", "user.name=t", "commit", "-q", "-m", message], path);
  return headOf(path);
}

async function storedCheckout(fixture: Fixture, path: string, workflowId = WORKFLOW_ID): Promise<Record<string, unknown> | undefined> {
  const state = (await readExecutionState(fixture.context)).data.workflows
    .find((candidate) => candidate.state.id === workflowId)!.state as unknown as Record<string, unknown>;
  const records = Array.isArray(state.operation_checkouts) ? state.operation_checkouts : [];
  return records.find((entry): entry is Record<string, unknown> =>
    typeof entry === "object" && entry !== null && (entry as { path?: unknown }).path === path);
}

async function workflowTokenOf(fixture: Fixture, workflowId: string): Promise<ExecutionToken> {
  const state = await readExecutionState(fixture.context);
  const workflow = state.data.workflows.find((candidate) => candidate.state.id === workflowId);
  if (workflow === undefined) throw new Error(`fixture: no workflow ${workflowId}`);
  return workflow.workflowToken;
}

async function createSiblingWorkflow(fixture: Fixture, siblingId: string): Promise<ExecutionSessionRef> {
  const initialized = await readExecutionState(fixture.context);
  await createExecutionWorkflow(domainContext(fixture.context, { ...fixture.coordinatorCaller, workflowId: siblingId }), {
    entry: { id: siblingId, type: "plan", started_at: TS, dir: `workflows/${siblingId}` } as WorkflowEntry,
    snapshot: {
      schema_version: 1,
      id: siblingId,
      type: "plan",
      status: "running",
      started_at: TS,
      updated_at: TS,
      phase: "phase-1-prepare",
      plans: [],
    } as unknown as WorkflowSnapshot,
    expected: initialized.token,
    operationId: `create-${siblingId}`,
  });
  const bound = await bindExecutionSession(domainContext(fixture.context, { ...fixture.coordinatorCaller, workflowId: siblingId }), {
    workflowId: siblingId,
    expected: await workflowTokenOf(fixture, siblingId),
    operationId: `bind-${siblingId}`,
  });
  return bound.data;
}

async function siblingMutation(
  fixture: Fixture,
  siblingId: string,
  session: ExecutionSessionRef,
  operationId: string,
  operation: WorkflowExecutionOperation,
): Promise<void> {
  await mutateExecutionWorkflow(domainContext(fixture.context, { ...fixture.coordinatorCaller, workflowId: siblingId }), {
    operationId,
    session,
    expected: await workflowTokenOf(fixture, siblingId),
    workflowId: siblingId,
    operation,
  });
}

async function plantSiblingClaim(fixture: Fixture, siblingId: string, path: string): Promise<void> {
  await createSiblingWorkflow(fixture, siblingId);
  withRaw(fixture.context, (db) => {
    const row = db.prepare("select state_json from execution_workflows where workflow_id = ?").get(siblingId) as { state_json: string };
    const state = parsedJson(row.state_json);
    state.operation_checkouts = [{
      path, purpose: "validation", state: "active", head: headOf(fixture.repoRoot), branch: null,
      reason: "fixture claim", recorded_at: TS,
    }];
    db.prepare("update execution_workflows set state_json = ? where workflow_id = ?").run(JSON.stringify(state), siblingId);
  });
}

describe("execution-workflow: \u00A73 the operation-checkout record", () => {
  test("a record carries the identity its own Git answers and stays revisable across refresh, release and reactivation", async () => {
    const fixture = await workflowFixture("checkout-lifecycle");
    const path = reviewCheckout(fixture, "lifecycle");
    const firstHead = headOf(path);
    const before = (await readExecutionState(fixture.context)).data.workflows[0]!.state as unknown as Record<string, unknown>;

    const recorded = await workflowMutation(fixture, "op-checkout-record", {
      kind: "checkout", path, purpose: "review", reason: "one review checkout",
    });
    const recordedState = recorded.data.workflows[0]!.state as unknown as Record<string, unknown>;
    expect(recordedState.operation_checkouts).toEqual([
      { path, purpose: "review", state: "active", head: firstHead, branch: "review/lifecycle", reason: "one review checkout", recorded_at: expect.any(String) },
    ]);
    expect(identityAnchors(recordedState)).toEqual(identityAnchors(before));

    const advanced = commitInCheckout(path, "review work");
    const refreshed = await workflowMutation(fixture, "op-checkout-refresh", {
      kind: "checkout", path, state: "active", reason: "the review advanced",
    });
    expect(await storedCheckout(fixture, path)).toMatchObject({
      purpose: "review", state: "active", head: advanced, branch: "review/lifecycle",
    });
    expect((refreshed.data.workflows[0]!.state as unknown as Record<string, unknown>).operation_checkouts).toHaveLength(1);

    const releaseHead = commitInCheckout(path, "last review commit");
    await workflowMutation(fixture, "op-checkout-release", {
      kind: "checkout", path, state: "released", reason: "the reviewer stopped",
    });
    const released = await storedCheckout(fixture, path);
    expect(released).toMatchObject({ state: "released", head: releaseHead, branch: "review/lifecycle", reason: "the reviewer stopped" });
    expect(typeof released!.released_at).toBe("string");

    await workflowMutation(fixture, "op-checkout-reactivate", {
      kind: "checkout", path, purpose: "review-fix", state: "active", reason: "a fix round reuses the checkout",
    });
    const reactivated = await storedCheckout(fixture, path);
    expect(reactivated).toMatchObject({ purpose: "review-fix", state: "active", head: releaseHead });
    expect(reactivated!.released_at).toBeUndefined();
  });

  test("an identical release is idempotent and an identical retry replays its receipt", async () => {
    const fixture = await workflowFixture("checkout-release-idempotent");
    const path = reviewCheckout(fixture, "idempotent");
    const head = headOf(path);
    await workflowMutation(fixture, "op-checkout-record-2", {
      kind: "checkout", path, purpose: "validation", reason: "a validation checkout",
    });
    await workflowMutation(fixture, "op-checkout-release-2", {
      kind: "checkout", path, state: "released", reason: "validation finished",
    });
    const releasedAt = (await storedCheckout(fixture, path))!.released_at;

    const replayed = await workflowMutation(fixture, "op-checkout-release-2", {
      kind: "checkout", path, state: "released", reason: "validation finished",
    });
    expect(replayed.replayed).toBe(true);

    const again = await workflowMutation(fixture, "op-checkout-release-again", {
      kind: "checkout", path, state: "released", reason: "validation finished",
    });
    expect(again.replayed).toBe(false);
    expect(await storedCheckout(fixture, path)).toMatchObject({ state: "released", head, released_at: releasedAt });
  });

  test("a released checkout that moved is refused until it is reactivated with live facts", async () => {
    const fixture = await workflowFixture("checkout-released-moved");
    const path = reviewCheckout(fixture, "released-moved");
    await workflowMutation(fixture, "op-checkout-record-3", {
      kind: "checkout", path, purpose: "propagation", reason: "a propagation checkout",
    });
    await workflowMutation(fixture, "op-checkout-release-3", {
      kind: "checkout", path, state: "released", reason: "propagation finished",
    });
    const releasedHead = (await storedCheckout(fixture, path))!.head;
    const moved = commitInCheckout(path, "work after the release");

    const refused = await refusalOf(() =>
      workflowMutation(fixture, "op-checkout-release-moved", {
        kind: "checkout", path, state: "released", reason: "released again",
      }),
    );
    expect(refused.code).toBe("coordination.invalid-transition");
    expect(refused.message).toContain("reactivate");
    expect(await storedCheckout(fixture, path)).toMatchObject({ state: "released", head: releasedHead });

    await workflowMutation(fixture, "op-checkout-reactivate-moved", {
      kind: "checkout", path, state: "active", reason: "a new operation on the reused path",
    });
    expect(await storedCheckout(fixture, path)).toMatchObject({ state: "active", head: moved });
    await workflowMutation(fixture, "op-checkout-release-moved-2", {
      kind: "checkout", path, state: "released", reason: "the new operation finished",
    });
    expect(await storedCheckout(fixture, path)).toMatchObject({ state: "released", head: moved });
  });

  test("a first record on a missing path and a release of an unrecorded path are refused with the store untouched", async () => {
    const fixture = await workflowFixture("checkout-missing");
    const before = await workflowFootprint(fixture.context);
    const absent = join(fixture.repoRoot, "wt-never-created");

    const unrecordable = await refusalOf(() =>
      workflowMutation(fixture, "op-checkout-missing", { kind: "checkout", path: absent, purpose: "review", reason: "no checkout yet" }),
    );
    expect(unrecordable.code).toBe("coordination.invalid-transition");
    expect(unrecordable.message).toContain("does not exist");
    const unreleasable = await refusalOf(() =>
      workflowMutation(fixture, "op-checkout-unrecorded-release", { kind: "checkout", path: absent, state: "released", reason: "nothing to release" }),
    );
    expect(unreleasable.code).toBe("coordination.invalid-transition");
    expect(unreleasable.message).toContain("nothing to release");
    expect(await workflowFootprint(fixture.context)).toEqual(before);
    expect(await storedCheckout(fixture, absent)).toBeUndefined();
  });

  test("the control checkout, the delivery checkout and a plan row's checkout are never operation checkouts", async () => {
    const fixture = await workflowFixture("checkout-ownership");
    const path = reviewCheckout(fixture, "ownership");

    const control = await refusalOf(() =>
      workflowMutation(fixture, "op-checkout-control", { kind: "checkout", path: fixture.repoRoot, purpose: "review", reason: "the control checkout" }),
    );
    expect(control.code).toBe("coordination.invalid-transition");
    expect(control.message).toContain("control checkout");

    const delivery = await refusalOf(() =>
      workflowMutation(fixture, "op-checkout-delivery", { kind: "checkout", path: fixture.integrationPath, purpose: "review", reason: "the delivery checkout" }),
    );
    expect(delivery.code).toBe("coordination.invalid-transition");
    expect(delivery.message).toContain("delivery checkout");

    const planCheckout = await refusalOf(() =>
      workflowMutation(fixture, "op-checkout-plan", { kind: "checkout", path: fixture.planPath, purpose: "review", reason: "a plan checkout" }),
    );
    expect(planCheckout.code).toBe("coordination.invalid-transition");
    expect(planCheckout.message).toContain("own checkout");

    const plain = join(fixture.repoRoot, "plain-dir");
    mkdirSync(plain, { recursive: true });
    const notACheckout = await refusalOf(() =>
      workflowMutation(fixture, "op-checkout-plain", { kind: "checkout", path: plain, purpose: "review", reason: "not a checkout" }),
    );
    expect(notACheckout.code).toBe("coordination.invalid-transition");

    expect((await readExecutionState(fixture.context)).data.workflows[0]!.state.operation_checkouts).toBeUndefined();
    await workflowMutation(fixture, "op-checkout-ownership-ok", { kind: "checkout", path, purpose: "review", reason: "its own checkout" });
    expect(await storedCheckout(fixture, path)).toMatchObject({ state: "active" });
  });

  test("another repository's checkout and another workflow's active claim are refused", async () => {
    const fixture = await workflowFixture("checkout-foreign");
    const otherRepo = realpathSync(mkdtempSync(join(ROOT, "checkout-other-repo-")));
    runGit(["init", "-q", "-b", "main"], otherRepo);
    runGit(["-c", "user.email=t@t", "-c", "user.name=t", "commit", "-q", "--allow-empty", "-m", "init"], otherRepo);
    const foreign = await refusalOf(() =>
      workflowMutation(fixture, "op-checkout-foreign", { kind: "checkout", path: otherRepo, purpose: "review", reason: "a foreign checkout" }),
    );
    expect(foreign.code).toBe("coordination.scope-mismatch");

    const path = reviewCheckout(fixture, "claimed");
    await plantSiblingClaim(fixture, "wf-sibling", path);
    const claimed = await refusalOf(() =>
      workflowMutation(fixture, "op-checkout-claimed", { kind: "checkout", path, purpose: "review", reason: "a claimed checkout" }),
    );
    expect(claimed.code).toBe("coordination.invalid-transition");
    expect(claimed.message).toContain("wf-sibling");
    expect(await storedCheckout(fixture, path)).toBeUndefined();
  });

  test("a completed close refuses to orphan an active record and closes once it is released", async () => {
    const fixture = await workflowFixture("checkout-close");
    const path = reviewCheckout(fixture, "close");
    await workflowMutation(fixture, "op-checkout-close-record", {
      kind: "checkout", path, purpose: "review", reason: "the review checkout",
    });
    setRowStatus(fixture.context, PLAN_ID, "Done");
    await workflowMutation(fixture, "op-checkout-close-tail", { kind: "delivery", delivery: DELIVERY_TAIL });

    const refused = await refusalOf(() =>
      workflowMutation(fixture, "op-checkout-close-blocked", { kind: "lifecycle", status: "completed", reason: "done" }),
    );
    expect(refused.code).toBe("coordination.invalid-transition");
    expect(refused.details.active_checkout_paths).toEqual([path]);
    expect(refused.message).toContain("mstar worktree register");
    expect((await readExecutionState(fixture.context)).data.workflows[0]!.state.status).toBe("running");

    await workflowMutation(fixture, "op-checkout-close-release", {
      kind: "checkout", path, state: "released", reason: "the reviewer stopped before the close",
    });
    const closed = await workflowMutation(fixture, "op-checkout-close", {
      kind: "lifecycle", status: "completed", reason: "the delivery was verified",
    });
    expect(closed.data.workflows.some((workflow) => workflow.state.id === WORKFLOW_ID)).toBe(false);
  });

  test("only a checkout's own top level is recorded, and an alias of it converges", async () => {
    const fixture = await workflowFixture("checkout-top-level");
    const path = reviewCheckout(fixture, "top-level");
    const nested = join(path, "docs");
    mkdirSync(nested, { recursive: true });

    const inside = await refusalOf(() =>
      workflowMutation(fixture, "op-checkout-nested", { kind: "checkout", path: nested, purpose: "review", reason: "a path inside the checkout" }),
    );
    expect(inside.code).toBe("coordination.invalid-transition");
    expect(inside.message).toContain(path);
    expect(await storedCheckout(fixture, nested)).toBeUndefined();

    const alias = join(fixture.repoRoot, "wt-top-level-alias");
    symlinkSync(path, alias);
    await workflowMutation(fixture, "op-checkout-alias", {
      kind: "checkout", path: alias, purpose: "review", reason: "the same checkout through an alias",
    });
    expect(await storedCheckout(fixture, path)).toMatchObject({ state: "active" });
  });

  test("a released record outlives a gone directory, while a present non-directory is refused", async () => {
    const fixture = await workflowFixture("checkout-absence");
    const path = reviewCheckout(fixture, "absence");
    const head = headOf(path);
    await workflowMutation(fixture, "op-checkout-absence-record", {
      kind: "checkout", path, purpose: "review", reason: "the review checkout",
    });
    await workflowMutation(fixture, "op-checkout-absence-release", {
      kind: "checkout", path, state: "released", reason: "the review stopped",
    });

    rmSync(path, { recursive: true, force: true });
    writeText(path, "not a checkout\n");
    const file = await refusalOf(() =>
      workflowMutation(fixture, "op-checkout-absence-file", { kind: "checkout", path, state: "released", reason: "released again" }),
    );
    expect(file.code).toBe("coordination.invalid-transition");
    expect(file.message).toContain("not a readable directory");
    expect(await storedCheckout(fixture, path)).toMatchObject({ state: "released", head });

    rmSync(path, { force: true });
    await workflowMutation(fixture, "op-checkout-absence-retried", {
      kind: "checkout", path, state: "released", reason: "released again",
    });
    expect(await storedCheckout(fixture, path)).toMatchObject({ state: "released", head, reason: "released again" });
  });

  test("a branch an unfinished plan claims is never an operation checkout", async () => {
    const fixture = await workflowFixture("checkout-track");
    withRaw(fixture.context, (db) => {
      const row = db
        .prepare("select state_json from execution_plans where workflow_id = ? and plan_id = ?")
        .get(WORKFLOW_ID, PLAN_ID) as { state_json: string };
      const state = parsedJson(row.state_json);
      const metadata = typeof state.metadata === "object" && state.metadata !== null ? state.metadata : {};
      state.metadata = { ...metadata, track_branches: ["feature/track-claimed"] };
      db.prepare("update execution_plans set state_json = ? where workflow_id = ? and plan_id = ?")
        .run(JSON.stringify(state), WORKFLOW_ID, PLAN_ID);
    });
    const path = join(fixture.repoRoot, "wt-track");
    runGit(["worktree", "add", "-q", "-b", "feature/track-claimed", path], fixture.repoRoot);

    const claimed = await refusalOf(() =>
      workflowMutation(fixture, "op-checkout-track", { kind: "checkout", path, purpose: "validation", reason: "a claimed track" }),
    );
    expect(claimed.code).toBe("coordination.invalid-transition");
    expect(claimed.message).toContain("feature/track-claimed");
    expect(claimed.message).toContain(PLAN_ID);
    expect(claimed.details.protective_paths).toEqual([fixture.planPath]);
    expect(await storedCheckout(fixture, realpathSync(path))).toBeUndefined();
  });

  test("a failed or stopped close keeps its record resumable, and the reopened lifecycle releases it", async () => {
    for (const status of ["failed", "stopped"] as const) {
      const fixture = await workflowFixture(`checkout-close-${status}`);
      const path = reviewCheckout(fixture, status);
      await workflowMutation(fixture, `op-checkout-${status}-record`, {
        kind: "checkout", path, purpose: "review", reason: "the review checkout",
      });
      await workflowMutation(fixture, `op-checkout-${status}-close`, { kind: "lifecycle", status, reason: `the run ${status}` });
      await reopenWorkflow(fixture, { operationId: `op-checkout-${status}-reopen` });
      expect(await storedCheckout(fixture, path)).toMatchObject({ state: "active" });
      await workflowMutation(fixture, `op-checkout-${status}-release`, {
        kind: "checkout", path, state: "released", reason: "the operation stopped",
      });
      expect(await storedCheckout(fixture, path)).toMatchObject({ state: "released" });
    }
  });

  test("a superseded holder replaying its unchanged release keeps its cohort timestamp", async () => {
    const fixture = await workflowFixture("checkout-superseded-retry");
    const path = reviewCheckout(fixture, "superseded-retry");
    const siblingId = "wf-superseded";
    const base = Date.parse("2027-01-01T00:00:00.000Z");
    setSystemTime(new Date(base));
    try {
      await workflowMutation(fixture, "op-handoff-a-record", { kind: "checkout", path, purpose: "review", reason: "A's review" });
      await workflowMutation(fixture, "op-handoff-a-release", { kind: "checkout", path, state: "released", reason: "A released the checkout" });
      const original = await storedCheckout(fixture, path);
      expect(original).toMatchObject({ state: "released", recorded_at: new Date(base).toISOString() });

      setSystemTime(new Date(base + 3_600_000));
      const session = await createSiblingWorkflow(fixture, siblingId);
      await siblingMutation(fixture, siblingId, session, "op-handoff-b-record", { kind: "checkout", path, purpose: "review", reason: "B took the checkout over" });
      await siblingMutation(fixture, siblingId, session, "op-handoff-b-release", { kind: "checkout", path, state: "released", reason: "B released it" });
      expect(await storedCheckout(fixture, path, siblingId)).toMatchObject({
        state: "released", recorded_at: new Date(base + 3_600_000).toISOString(),
      });

      setSystemTime(new Date(base + 7_200_000));
      await workflowMutation(fixture, "op-handoff-a-retry", { kind: "checkout", path, state: "released", reason: "A released the checkout" });

      expect(await storedCheckout(fixture, path)).toMatchObject({
        state: "released",
        recorded_at: original!.recorded_at,
        released_at: original!.released_at,
      });
      // see packages/commands/test/process.test.ts (cleanup scoped to a superseded holder never selects the checkout its
      // successor owns) — the consumer, not a copy of its ownership rule, proves which holder cleanup selects.
    } finally {
      setSystemTime();
    }
  });

  test("a reactivated holder and a checkout that moved each release under a fresh cohort timestamp", async () => {
    const base = Date.parse("2027-02-01T00:00:00.000Z");
    setSystemTime(new Date(base));
    try {
      const reactivated = await workflowFixture("checkout-cohort-reactivate");
      const reactivatedPath = reviewCheckout(reactivated, "cohort-reactivate");
      await workflowMutation(reactivated, "op-cohort-reactivate-record", {
        kind: "checkout", path: reactivatedPath, purpose: "review", reason: "a review checkout",
      });
      await workflowMutation(reactivated, "op-cohort-reactivate-release", {
        kind: "checkout", path: reactivatedPath, state: "released", reason: "the review stopped",
      });
      setSystemTime(new Date(base + 3_600_000));
      await workflowMutation(reactivated, "op-cohort-reactivate-active", {
        kind: "checkout", path: reactivatedPath, state: "active", reason: "a fix round reuses it",
      });
      setSystemTime(new Date(base + 7_200_000));
      await workflowMutation(reactivated, "op-cohort-reactivate-release-2", {
        kind: "checkout", path: reactivatedPath, state: "released", reason: "the fix round finished",
      });
      expect(await storedCheckout(reactivated, reactivatedPath)).toMatchObject({
        state: "released",
        recorded_at: new Date(base + 7_200_000).toISOString(),
        released_at: new Date(base + 7_200_000).toISOString(),
      });

      const moved = await workflowFixture("checkout-cohort-moved");
      const movedPath = reviewCheckout(moved, "cohort-moved");
      await workflowMutation(moved, "op-cohort-moved-record", {
        kind: "checkout", path: movedPath, purpose: "review", reason: "a review checkout",
      });
      const advanced = commitInCheckout(movedPath, "work while recorded active");
      setSystemTime(new Date(base + 10_800_000));
      await workflowMutation(moved, "op-cohort-moved-release", {
        kind: "checkout", path: movedPath, state: "released", reason: "the review stopped",
      });
      expect(await storedCheckout(moved, movedPath)).toMatchObject({
        head: advanced,
        recorded_at: new Date(base + 10_800_000).toISOString(),
      });
    } finally {
      setSystemTime();
    }
  });
});

describe("execution-workflow: verification cadence gate on plan done", () => {
  async function verificationPlanFixture(label: string, planContent: string) {
    const { fixture, sourcePath, harness } = await claimFixture(label);
    const planPath = join(harness, "plans", `${PLAN_ID}.md`);
    writeText(planPath, planContent);
    const prepared = await mutateExecutionPlan(domainContext(fixture.context, fixture.coordinatorCaller), {
      operationId: `op-${label}-prepare`,
      planId: PLAN_ID,
      operation: { kind: "prepare", config: { worktreePath: sourcePath, workingBranch: SOURCE_BRANCH } },
    });
    await mutateExecutionPlan(domainContext(fixture.context, fixture.coordinatorCaller), {
      operationId: `op-${label}-start`,
      planId: PLAN_ID,
      operation: { kind: "progress", progress: { status: "InProgress", summary: "ready", evidence_paths: [] } },
    });
    const sourceSha = execFileSync("git", ["rev-parse", "HEAD"], { cwd: sourcePath, encoding: "utf8" }).trim();
    const reports = ["qc.md", "qc-consolidated.md", "qa.md"].map((name) => join(harness, "plans", PLAN_ID, name));
    reports.forEach((path) => writeText(path, "# Verification gate fixture evidence\n"));
    const completeRequest = (opId: string) => ({
      operationId: opId,
      planId: PLAN_ID,
      operation: {
        kind: "complete" as const,
        evidence: {
          source_sha: sourceSha,
          review_base: sourceSha,
          review_head: sourceSha,
          qc: { decision: "Approve" as const, reports: [reports[0]!], consolidated: reports[1]! },
          acceptance: { gate: "pm-acceptance" as const, decision: "pass" as const, report: reports[2]! },
        },
      },
    });
    return { fixture, harness, planPath, sourceSha, prepared, completeRequest };
  }

  const syncPlanDoc = [
    "---",
    `plan_id: ${PLAN_ID}`,
    "verification_surface: api",
    "verification_cadence: sync-checkpoint",
    "goal_contract_revision: r1",
    "---",
    "",
    "## Goal Contract",
    "",
    "- G1: Return 200 ok",
    "",
    "## Verification Checkpoints",
    "",
    "- CP1: goals=G1; probe=GET /health returns 200",
    "",
  ].join("\n");

  const asyncPlanDoc = [
    "---",
    `plan_id: ${PLAN_ID}`,
    "verification_surface: cli",
    "verification_cadence: async-sidecar",
    "goal_contract_revision: r1",
    "---",
    "",
    "## Goal Contract",
    "",
    "- G1: Keep CLI exit code 0",
    "",
    "## Async Verification",
    "",
    "- base_sha: base000",
    "- bootstrap: bun install",
    "- probe: run CLI smoke",
    "- scenarios: default-case",
    "- redaction: none",
    "",
  ].join("\n");

  test("sync-checkpoint plan emits cadence-active warning on prepare and soft-lands incomplete plan done with warning", async () => {
    const { fixture, prepared, completeRequest } = await verificationPlanFixture(
      "verify-sync-gate",
      syncPlanDoc,
    );
    expect(prepared.recovery?.warnings.some((w) => w.code === "verification.cadence-active")).toBe(true);
    expect(prepared.recovery?.warnings[0]?.message).toContain("mstar verify init");

    const softCompleted = await mutateExecutionPlan(
      domainContext(fixture.context, fixture.coordinatorCaller),
      completeRequest("op-sync-soft"),
    );
    expect(softCompleted.data.plan.status).toBe("Done");
    expect(softCompleted.recovery?.warnings.some((w) => w.code === "verification.incomplete")).toBe(true);
    expect(softCompleted.recovery?.warnings[0]?.message).toContain("CP1");
    expect(softCompleted.recovery?.warnings[0]?.message).toContain(`mstar verify status --workflow ${WORKFLOW_ID} --plan ${PLAN_ID}`);

    const clean = await verificationPlanFixture("verify-sync-clean", syncPlanDoc);
    initVerification({ harnessRoot: clean.harness, workflowId: WORKFLOW_ID, planId: PLAN_ID, planFilePath: clean.planPath });
    const obsPath = join(clean.harness, "obs", "cp1.txt");
    const reportPath = join(clean.harness, "reports", "cp1.md");
    writeText(obsPath, "HTTP 200 ok\n");
    writeText(reportPath, "CP1 verified on-track.\n");
    const pkt = buildVerificationPacket({ harnessRoot: clean.harness, workflowId: WORKFLOW_ID, planId: PLAN_ID, cp: "CP1", observationPath: obsPath });
    recordVerification({
      harnessRoot: clean.harness,
      workflowId: WORKFLOW_ID,
      planId: PLAN_ID,
      cp: "CP1",
      cpSha: clean.sourceSha,
      verdict: "on-track",
      packetPath: pkt.packet_path,
      reportPath,
    });

    const completed = await mutateExecutionPlan(
      domainContext(clean.fixture.context, clean.fixture.coordinatorCaller),
      clean.completeRequest("op-sync-pass"),
    );
    expect(completed.data.plan.status).toBe("Done");
    expect(completed.recovery?.warnings.some((w) => w.code === "verification.incomplete")).toBe(false);
  });

  test("open impl-drift memo blocks plan done until fixed-and-reverified with same-CP on-track recovery", async () => {
    const { fixture, harness, planPath, sourceSha, completeRequest } = await verificationPlanFixture(
      "verify-memo-gate",
      syncPlanDoc,
    );
    initVerification({ harnessRoot: harness, workflowId: WORKFLOW_ID, planId: PLAN_ID, planFilePath: planPath });
    const failReport = join(harness, "reports", "cp1-fail.md");
    writeText(failReport, "Returned 500.\n");
    const drift = recordVerification({
      harnessRoot: harness,
      workflowId: WORKFLOW_ID,
      planId: PLAN_ID,
      cp: "CP1",
      cpSha: sourceSha,
      verdict: "impl-drift",
      reportPath: failReport,
      counterexample: "Expected 200 got 500",
    });
    expect(drift.memo).not.toBeNull();

    const refusal = await refusalOf(() =>
      mutateExecutionPlan(domainContext(fixture.context, fixture.coordinatorCaller), completeRequest("op-memo-refuse")),
    );
    expect(refusal.code).toBe("coordination.steering-unresolved");
    expect(refusal.message).toContain("mstar verify resolve-memo --workflow <workflow-id> --plan <plan-id>");
    expect(refusal.details).toMatchObject({ open_memos: [drift.memo!.memo_id] });

    const passReport = join(harness, "reports", "cp1-pass.md");
    writeText(passReport, "Returned 200.\n");
    const recovery = recordVerification({
      harnessRoot: harness,
      workflowId: WORKFLOW_ID,
      planId: PLAN_ID,
      cp: "CP1",
      cpSha: sourceSha,
      verdict: "on-track",
      reportPath: passReport,
    });
    resolveSteeringMemo({
      harnessRoot: harness,
      workflowId: WORKFLOW_ID,
      planId: PLAN_ID,
      memoId: drift.memo!.memo_id,
      disposition: "fixed-and-reverified",
      recoveryAttemptId: recovery.attempt.attempt_id,
    });

    const completed = await mutateExecutionPlan(
      domainContext(fixture.context, fixture.coordinatorCaller),
      completeRequest("op-memo-pass"),
    );
    expect(completed.data.plan.status).toBe("Done");
  });

  test("hand-written open steering memo on disk refuses plan done", async () => {
    const { fixture, harness, planPath, sourceSha, completeRequest } = await verificationPlanFixture(
      "verify-disk-memo-gate",
      syncPlanDoc,
    );
    initVerification({ harnessRoot: harness, workflowId: WORKFLOW_ID, planId: PLAN_ID, planFilePath: planPath });
    const passReport = join(harness, "reports", "cp1-pass.md");
    writeText(passReport, "CP1 passed.\n");
    recordVerification({
      harnessRoot: harness,
      workflowId: WORKFLOW_ID,
      planId: PLAN_ID,
      cp: "CP1",
      cpSha: sourceSha,
      verdict: "on-track",
      reportPath: passReport,
    });
    writeText(
      join(harness, "evidence", WORKFLOW_ID, PLAN_ID, "steering", "hand-memo.md"),
      "---\nmemo_id: hand-01\nstatus: open\n---\n\n# Unresolved\n",
    );

    const refusal = await refusalOf(() =>
      mutateExecutionPlan(domainContext(fixture.context, fixture.coordinatorCaller), completeRequest("op-disk-memo-refuse")),
    );
    expect(refusal.code).toBe("coordination.steering-unresolved");
    expect(refusal.details).toMatchObject({ open_memos: ["hand-01"] });

    const resolved = resolveSteeringMemo({
      harnessRoot: harness,
      workflowId: WORKFLOW_ID,
      planId: PLAN_ID,
      memoId: "hand-01",
      disposition: "owner-waived",
      reason: "Reviewed and waived by owner",
    });
    expect(resolved.memo.status).toBe("resolved");

    const completed = await mutateExecutionPlan(
      domainContext(fixture.context, fixture.coordinatorCaller),
      completeRequest("op-disk-memo-recovered"),
    );
    expect(completed.data.plan.status).toBe("Done");
  });

  test("async-sidecar plan soft-lands incomplete single-obs completion with warning and clears warning after paired pass", async () => {
    const { fixture, harness, planPath, sourceSha, prepared, completeRequest } = await verificationPlanFixture(
      "verify-async-gate",
      asyncPlanDoc,
    );
    expect(prepared.recovery?.warnings.some((w) => w.code === "verification.cadence-active")).toBe(true);
    initVerification({ harnessRoot: harness, workflowId: WORKFLOW_ID, planId: PLAN_ID, planFilePath: planPath });
    const reportPath = join(harness, "reports", "sidecar.md");
    writeText(reportPath, "Single observation only.\n");
    recordVerification({
      harnessRoot: harness,
      workflowId: WORKFLOW_ID,
      planId: PLAN_ID,
      cp: "sidecar-1",
      cpSha: sourceSha,
      verdict: "on-track",
      reportPath,
    });

    const softCompleted = await mutateExecutionPlan(
      domainContext(fixture.context, fixture.coordinatorCaller),
      completeRequest("op-async-soft"),
    );
    expect(softCompleted.data.plan.status).toBe("Done");
    expect(softCompleted.recovery?.warnings.some((w) => w.code === "verification.incomplete")).toBe(true);
    expect(softCompleted.recovery?.warnings[0]?.message).toContain("sidecar");

    const paired = await verificationPlanFixture("verify-async-paired", asyncPlanDoc);
    initVerification({ harnessRoot: paired.harness, workflowId: WORKFLOW_ID, planId: PLAN_ID, planFilePath: paired.planPath });
    const pairedReport = join(paired.harness, "reports", "sidecar-paired.md");
    writeText(pairedReport, "Paired pass.\n");
    const baseObs = join(paired.harness, "obs", "base.txt");
    const cpObs = join(paired.harness, "obs", "cp.txt");
    writeText(baseObs, "exit=0\n");
    writeText(cpObs, "exit=0\n");
    const pkt = buildVerificationPacket({
      harnessRoot: paired.harness,
      workflowId: WORKFLOW_ID,
      planId: PLAN_ID,
      cp: "sidecar-2",
      baseObservationPath: baseObs,
      cpObservationPath: cpObs,
    });
    recordVerification({
      harnessRoot: paired.harness,
      workflowId: WORKFLOW_ID,
      planId: PLAN_ID,
      cp: "sidecar-2",
      cpSha: paired.sourceSha,
      verdict: "on-track",
      packetPath: pkt.packet_path,
      reportPath: pairedReport,
      baseObservationPath: baseObs,
      cpObservationPath: cpObs,
    });

    const completed = await mutateExecutionPlan(
      domainContext(paired.fixture.context, paired.fixture.coordinatorCaller),
      paired.completeRequest("op-async-pass"),
    );
    expect(completed.data.plan.status).toBe("Done");
    expect(completed.recovery?.warnings.some((w) => w.code === "verification.incomplete")).toBe(false);
  });

  test("final cadence plan completes unaffected by verification runtime", async () => {
    const finalPlanDoc = [
      "---",
      `plan_id: ${PLAN_ID}`,
      "verification_surface: cli",
      "verification_cadence: final",
      "---",
      "",
      "# Final Plan",
      "",
    ].join("\n");
    const { fixture, prepared, completeRequest } = await verificationPlanFixture("verify-final-gate", finalPlanDoc);
    expect(prepared.recovery?.warnings).toEqual([]);
    const completed = await mutateExecutionPlan(
      domainContext(fixture.context, fixture.coordinatorCaller),
      completeRequest("op-final-pass"),
    );
    expect(completed.data.plan.status).toBe("Done");
    expect(completed.recovery?.warnings).toEqual([]);
  });

  test("open steering memo on final-cadence ad-hoc workspace blocks plan done until resolved", async () => {
    const finalPlanDoc = [
      "---",
      `plan_id: ${PLAN_ID}`,
      "verification_surface: cli",
      "verification_cadence: final",
      "---",
      "",
      "# Final Plan",
      "",
    ].join("\n");
    const { fixture, harness, planPath, sourceSha, completeRequest } = await verificationPlanFixture(
      "verify-final-memo-gate",
      finalPlanDoc,
    );
    initVerification({ harnessRoot: harness, workflowId: WORKFLOW_ID, planId: PLAN_ID, planFilePath: planPath });
    const drift = recordVerification({
      harnessRoot: harness,
      workflowId: WORKFLOW_ID,
      planId: PLAN_ID,
      cp: "CP1",
      cpSha: sourceSha,
      verdict: "impl-drift",
      counterexample: "Ad-hoc drift blocks done",
    });

    const refusal = await refusalOf(() =>
      mutateExecutionPlan(domainContext(fixture.context, fixture.coordinatorCaller), completeRequest("op-final-memo-refuse")),
    );
    expect(refusal.code).toBe("coordination.steering-unresolved");
    expect(refusal.details).toMatchObject({ open_memos: [drift.memo!.memo_id] });

    resolveSteeringMemo({
      harnessRoot: harness,
      workflowId: WORKFLOW_ID,
      planId: PLAN_ID,
      memoId: drift.memo!.memo_id,
      disposition: "owner-waived",
      reason: "Reviewed and waived by owner",
    });
    const completed = await mutateExecutionPlan(
      domainContext(fixture.context, fixture.coordinatorCaller),
      completeRequest("op-final-memo-pass"),
    );
    expect(completed.data.plan.status).toBe("Done");
  });
});
