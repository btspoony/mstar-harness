/**
 * execution-coordination — the DB plan-operation authorization boundary and the
 * coordinator's ordinary plan operations (primary spec §2.3/§3/§4.1).
 *
 * There is ONE coordinator per workflow and no plan-PM seat: a plan is an
 * explicit operation address (`planId` is required), and the five ordinary
 * operations are `prepare` (revisable config), `progress` (ordinary states),
 * `residual-add`/`residual-close` (the issue-store authority) and `complete`
 * (QC/QA evidence plus the route-specific proof). The removed ownership-transfer
 * verbs (`handoff`/`accept`/`return`/`integration-*`/`reconcile`/`release`) are
 * no longer in the closed union.
 *
 * Run with `bun test packages/engine/test/execution-coordination.test.ts
 * --test-name-pattern 'execution-authority-boundary'`, `'execution-prepare-progress'`,
 * `'execution-residual'` or `'execution-completion'`.
 *
 * Every fixture lives in its own temporary control root created by
 * `mkdtempSync`; no test reads or writes this checkout's `store.db`.
 */
import { afterAll, describe, expect, test } from "bun:test";
import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { initializeCollaborationStore, readCollaborationAuthority, writeCollaborationBinding } from "../src/kernel/collaboration-store.js";
import { resolveCollaborationLocation } from "../src/kernel/collaboration-identity.js";
import {
  mutateExecutionPlan,
  prepareExecutionPlan,
  residualAddExecutionPlan,
  residualCloseExecutionPlan,
  setCompleteWitnessGapForTest,
  withExecutionPlanAuthority,
  deliveryRouteOf,
  type ExecutionPlanCall,
} from "../src/application/execution-coordination.js";
import { verifyGitInputPin } from "../src/domains/workflow/git-input-pin.js";
import { captureIssue, getIssue, type CaptureInput } from "../src/application/issue-use-cases.js";
import {
  bindExecutionSession,
  createExecutionWorkflow,
  executionToken,
  readExecutionPlan,
  readExecutionState,
  type ExecutionCaller,
  type ExecutionContext,
  type ExecutionPlanView,
  type ExecutionPlanWitness,
  type ExecutionReceipt,
  type ExecutionSessionRef,
  type ExecutionState,
  type ExecutionToken,
} from "../src/domains/workflow/execution-store.js";
import type { CoordinationOperation } from "../src/application/execution-coordination.js";
import { initializeStore, openStore, storeDbPath, type StoreContext, type StoreDb } from "../src/kernel/store-db.js";
import type { WorkflowEntry } from "../src/domains/workflow/status.js";
import type { WorkflowSnapshot } from "../src/domains/workflow/workflow.js";

const ROOT = mkdtempSync(join(tmpdir(), "mstar-execution-coordination-"));
afterAll(() => {
  rmSync(ROOT, { recursive: true, force: true });
});

const TS = "2026-01-02T03:04:05.000Z";
const WORKFLOW_ID = "wf-1";
const OWN_PLAN = "p-1";
const PEER_PLAN = "p-2";
/** A sibling scope no operation touches: an eligible, unprepared row. */
const SPARE_PLAN = "p-3";
const COORDINATOR_ID = "host-coord";

/* ------------------------------------------------------------------------ *
 * Fixtures
 * ------------------------------------------------------------------------ */

/** §3 the trusted caller a domain verb authorizes against. */
function trustedCaller(sessionId: string): ExecutionCaller {
  return { sessionId, role: "coordinator", workflowId: WORKFLOW_ID };
}

function domainContext(context: StoreContext, who: ExecutionCaller): ExecutionContext {
  return { harnessDir: context.harnessDir, caller: who };
}

/** The store's own path: the store resolves its harness root from the context. */
function storePath(context: StoreContext): string {
  return storeDbPath(context);
}

/** Run one raw fixture read/write directly against the store's own DB file. */
function withRaw<T>(context: StoreContext, body: (db: StoreDb) => T): T {
  const db = new DatabaseSync(storePath(context));
  try {
    return body(db as unknown as StoreDb);
  } finally {
    db.close();
  }
}

function rows(context: StoreContext, sql: string): Array<Record<string, unknown>> {
  return withRaw(context, (db) => db.prepare(sql).all() as Array<Record<string, unknown>>);
}

function withRawCollaboration<T>(context: StoreContext, body: (db: StoreDb) => T): T {
  const db = new DatabaseSync(resolveCollaborationLocation(context).dbPath);
  try {
    return body(db as unknown as StoreDb);
  } finally {
    db.close();
  }
}

/**
 * The accepted state a refusal must leave untouched, as one comparable value:
 * the authority revisions plus the rows an operation would add.
 */
function footprint(context: StoreContext): Record<string, unknown> {
  const [row] = rows(
    context,
    "select (select revision from execution_meta where id = 1) as root_revision, " +
      "(select revision from store_meta where id = 1) as store_revision, " +
      `(select revision from execution_plans where plan_id = '${OWN_PLAN}') as own_plan_revision, ` +
      `(select revision from execution_plans where plan_id = '${PEER_PLAN}') as peer_plan_revision, ` +
      "(select count(*) as n from execution_operations) as operations, " +
      "(select count(*) as n from execution_sessions) as sessions",
  );
  return row;
}

type Fixture = {
  context: StoreContext;
  epoch: number;
  planTokens: Record<string, ExecutionToken>;
  coordinator: ExecutionSessionRef;
  coordinatorCaller: ExecutionCaller;
};

/**
 * An active store with ONE running workflow (`wf-1`) and its bound coordinator.
 * Every row starts unprepared: `prepare` is the ordinary revisable
 * configuration the operations below drive.
 */
async function seededWorkflow(
  label: string,
  options: { plans?: readonly string[]; deliveryKind?: "development" | "verification/report-only" } = {},
): Promise<Fixture> {
  // A real Git workspace whose `.mstar` child is the control harness, so the
  // route proofs below run against actual checkouts and object ids. The plan
  // cardinality is chosen at CREATION time: the workflow's own `execution_plans`
  // rows decide whether it is the single-row standalone route.
  const planIds = options.plans ?? [OWN_PLAN, PEER_PLAN, SPARE_PLAN];
  const workspace = realpathSync(mkdtempSync(join(ROOT, `${label}-`)));
  execFileSync("git", ["init", "-q", "-b", "main", workspace], { stdio: ["ignore", "ignore", "ignore"] });
  execFileSync("git", ["-C", workspace, "-c", "user.email=t@t", "-c", "user.name=t", "commit", "-q", "--allow-empty", "-m", "init"], {
    stdio: ["ignore", "ignore", "ignore"],
  });
  const harnessDir = join(workspace, ".mstar");
  writeFileSync(join(workspace, ".gitignore"), ".mstar/\nworktrees/\n");
  execFileSync("git", ["-C", workspace, "add", ".gitignore"], { stdio: ["ignore", "ignore", "ignore"] });
  execFileSync("git", ["-C", workspace, "-c", "user.email=t@t", "-c", "user.name=t", "commit", "-q", "-m", "ignore harness"], {
    stdio: ["ignore", "ignore", "ignore"],
  });
  mkdirSync(harnessDir, { recursive: true });
  writeFileSync(
    join(workspace, ".mstarc"),
    `[collaboration]\nmode=local\nrepo_id=fixture-${workspace.toLowerCase().replace(/[^a-z0-9._-]+/g, "-").slice(-110)}\n`,
  );
  const context: StoreContext = { harnessDir };
  const store = await initializeStore(context);
  store.close();
  const location = resolveCollaborationLocation(context);
  await initializeCollaborationStore(location);
  const lane = new DatabaseSync(location.dbPath);
  try {
    lane.prepare("update collaboration_meta set authority_state = 'active', activated_at = ? where id = 1").run(TS);
  } finally {
    lane.close();
  }
  writeCollaborationBinding(context, await readCollaborationAuthority(context));
  const initialized = await readExecutionState(context);
  const coordinatorCaller = trustedCaller(COORDINATOR_ID);
  const created = await createExecutionWorkflow(domainContext(context, coordinatorCaller), {
    entry: { id: WORKFLOW_ID, type: "plan", started_at: TS, dir: `workflows/${WORKFLOW_ID}` } as WorkflowEntry,
    snapshot: {
      schema_version: 1,
      id: WORKFLOW_ID,
      type: "plan",
      status: "running",
      started_at: TS,
      updated_at: TS,
      plans: planIds.map((planId) => ({
        id: planId,
        title: `${planId} title`,
        file: `plans/${planId}.md`,
        status: "Todo",
      })),
      delivery_kind: options.deliveryKind ?? "development",
      branch: { work: `feature/${WORKFLOW_ID}`, target: "main" },
    } as unknown as WorkflowSnapshot,
    expected: initialized.token,
    operationId: `create-${label}`,
  });
  const [workflow] = created.data.workflows;
  const coordinator = await bindExecutionSession(domainContext(context, coordinatorCaller), {
    workflowId: WORKFLOW_ID,
    expected: workflow.workflowToken,
    operationId: `bind-coordinator-${label}`,
  } as Parameters<typeof bindExecutionSession>[1]);
  const state = await readExecutionState(context);
  const [current] = state.data.workflows;
  return {
    context,
    epoch: created.epoch,
    planTokens: current.planTokens,
    coordinator: coordinator.data,
    coordinatorCaller,
  };
}

/** The plan token the coordinator's read serves right now (the CAS). */
async function planTokenOf(fixture: Fixture, planId: string): Promise<ExecutionToken> {
  const read = await readExecutionPlan(
    domainContext(fixture.context, fixture.coordinatorCaller),
    fixture.coordinator,
    planId,
  );
  return read.token;
}

/** One freshly-written plan row of a fixture's DB workflow. */
function planRow(context: StoreContext, planId: string): Record<string, unknown> {
  const [row] = rows(
    context,
    `select state_json from execution_plans where workflow_id = '${WORKFLOW_ID}' and plan_id = '${planId}'`,
  );
  return JSON.parse(String(row!.state_json)) as Record<string, unknown>;
}

/**
 * Real QC/QA evidence inside the plan's own SDD area, the shape the coordinator
 * submits to `complete`: paths on disk that `readCompletionEvidence` accepts.
 */
function completionEvidence(context: StoreContext, sourceSha: string): {
  source_sha: string;
  review_base: string;
  review_head: string;
  qc: { decision: "Approve"; reports: string[]; consolidated: string };
  acceptance: { gate: "pm-acceptance"; decision: "pass"; report: string };
} {
  const sdd = join(context.harnessDir, "sdd", OWN_PLAN);
  const reports = [join(sdd, "review", "qc1.md"), join(sdd, "review", "qc2.md")];
  const consolidated = join(sdd, "review", "qc.md");
  const acceptanceReport = join(sdd, "qa.md");
  for (const path of [...reports, consolidated, acceptanceReport]) {
    mkdirSync(dirname(path), { recursive: true });
    writeFileSync(path, "# evidence\n");
  }
  return {
    source_sha: sourceSha,
    review_base: sourceSha,
    review_head: sourceSha,
    qc: { decision: "Approve", reports, consolidated },
    acceptance: { gate: "pm-acceptance", decision: "pass", report: acceptanceReport },
  };
}

/** The raw stored JSON text of one plan's coordination block and one workflow's operations. */
function storedCoordinationText(context: StoreContext, planId: string): string {
  const [row] = rows(
    context,
    `select coordination_json from execution_plans where workflow_id = '${WORKFLOW_ID}' and plan_id = '${planId}'`,
  );
  return String(row!.coordination_json);
}

function storedOperationReceipts(context: StoreContext): string {
  const [row] = rows(
    context,
    `select group_concat(operation_id || '=' || result_json, '|') as joined from execution_operations where workflow_id = '${WORKFLOW_ID}'`,
  );
  return String(row!.joined ?? "");
}

/** The raw stored JSON of the addressed workflow header. */
function storedWorkflowState(context: StoreContext): string {
  const [row] = rows(context, `select state_json from execution_workflows where workflow_id = '${WORKFLOW_ID}'`);
  return String(row!.state_json);
}

/** The raw stored JSON of one plan row's state. */
function storedPlanState(context: StoreContext, planId: string): string {
  const [row] = rows(
    context,
    `select state_json from execution_plans where workflow_id = '${WORKFLOW_ID}' and plan_id = '${planId}'`,
  );
  return String(row!.state_json);
}

/** The raw stored JSON of the workflow's integration merge lease row, or `"(none)"`. */
function storedLeaseText(context: StoreContext): string {
  const [row] = rows(
    context,
    `select lease_json from execution_integration_leases where workflow_id = '${WORKFLOW_ID}'`,
  );
  return row === undefined ? "(none)" : String(row.lease_json);
}

/** Every stored string one replay must leave byte-identical, as one value. */
function storedReplaySurface(context: StoreContext, planId: string): Record<string, string> {
  return {
    planState: storedPlanState(context, planId),
    coordination: storedCoordinationText(context, planId),
    workflowState: storedWorkflowState(context),
    lease: storedLeaseText(context),
    receipts: storedOperationReceipts(context),
  };
}

/** Report-only QC/QA evidence: no source Git fields, the route's own shape. */
function reportOnlyEvidence(context: StoreContext): {
  qc: { decision: "Approve"; reports: string[]; consolidated: string };
  acceptance: { gate: "pm-acceptance"; decision: "pass"; report: string };
} {
  const sdd = join(context.harnessDir, "sdd", OWN_PLAN);
  const reports = [join(sdd, "review", "qc1.md")];
  const consolidated = join(sdd, "review", "qc.md");
  const acceptanceReport = join(sdd, "qa.md");
  for (const path of [...reports, consolidated, acceptanceReport]) {
    mkdirSync(dirname(path), { recursive: true });
    writeFileSync(path, "# evidence\n");
  }
  return { qc: { decision: "Approve", reports, consolidated }, acceptance: { gate: "pm-acceptance", decision: "pass", report: acceptanceReport } };
}

/** One coordinator operation on one explicitly addressed plan. */
function planCall(
  fixture: Fixture,
  planId: string,
  operationId: string,
  expected: ExecutionToken,
  operation: CoordinationOperation,
): Promise<ExecutionReceipt<import("../src/domains/workflow/execution-store.js").ExecutionPlanView>> {
  return mutateExecutionPlan(domainContext(fixture.context, fixture.coordinatorCaller), {
    operationId,
    session: fixture.coordinator,
    expected,
    planId,
    operation,
  });
}

/** One ordinary `prepare` with the given config, against the plan's current token. */
async function preparePlan(fixture: Fixture, planId: string, operationId: string, config: Record<string, unknown> | undefined) {
  return planCall(fixture, planId, operationId, await planTokenOf(fixture, planId), {
    kind: "prepare",
    ...(config === undefined ? {} : { config }),
  } as CoordinationOperation);
}

/** One ordinary `progress` report against the plan's current token. */
async function progressPlan(fixture: Fixture, planId: string, operationId: string, status: string, summary = status) {
  return planCall(fixture, planId, operationId, await planTokenOf(fixture, planId), {
    kind: "progress",
    progress: { status, summary, evidence_paths: [] },
  } as unknown as CoordinationOperation);
}

/** A clean linked feature checkout in the fixture's actual repository. */
function prepareCheckout(fixture: Fixture, planId: string) {
  const workspace = dirname(fixture.context.harnessDir);
  const worktreePath = join(workspace, "worktrees", planId);
  const workingBranch = `feature/${planId}`;
  execFileSync("git", ["-C", workspace, "worktree", "add", "-q", "-b", workingBranch, worktreePath], {
    stdio: ["ignore", "ignore", "ignore"],
  });
  return { worktreePath: realpathSync(worktreePath), workingBranch };
}

/** The refusal of a call that must refuse, as a typed error value. */
async function refusalOf(run: () => Promise<unknown>): Promise<{ code?: string; message?: string; details?: Record<string, unknown> }> {
  try {
    await run();
    throw new Error("expected a refusal");
  } catch (error) {
    return error as { code?: string; message?: string; details?: Record<string, unknown> };
  }
}

/**
 * The open issues the issue store links to one plan, read through the raw
 * provenance join (the authority the findings gate reads).
 */
async function linkedPlanIssues(context: StoreContext, planId: string): Promise<Array<{ id: string; revision: number }>> {
  return withRawCollaboration(context, (db) =>
    db
      .prepare(
        "select issues.id as id, issues.revision as revision from issues " +
          "join provenance on provenance.issue_id = issues.id and provenance.kind = 'plan' and provenance.target = ? " +
          "where issues.disposition = 'open' order by issues.id asc",
      )
      .all(planId) as Array<{ id: string; revision: number }>,
  );
}

/** Record one plan provenance link in the fixture's own store transaction. */
async function linkIssueToPlan(context: StoreContext, issueId: string, planId: string): Promise<void> {
  withRawCollaboration(context, (db) => {
    db.prepare("insert into provenance(issue_id, kind, target, source_hash) values (?, 'plan', ?, ?)").run(
      issueId,
      planId,
      "fixture-source-hash",
    );
  });
}

/* ------------------------------------------------------------------------ *
 * The authorization boundary
 * ------------------------------------------------------------------------ */

describe("execution-authority-boundary: §2.3/§3 DB plan-operation authorization", () => {
  test("refuses a forged caller and a sibling plan without running the operation", async () => {
    const fixture = await seededWorkflow("boundary-scope");
    const { context, planTokens, coordinator, coordinatorCaller } = fixture;
    const accepted = await readExecutionState(context);
    const before = footprint(context);

    // Every refused call is given a body that WOULD commit: if the boundary ever
    // let one through, the operation row and the plan revision below would show.
    let ran = 0;
    const attempt = (who: ExecutionCaller, call: ExecutionPlanCall): Promise<unknown> =>
      withExecutionPlanAuthority(domainContext(context, who), call, (witness, tx) => {
        ran += 1;
        tx.db
          .prepare(
            "insert into execution_operations(epoch, operation_id, request_hash, store_id, workflow_id, plan_id, result_json, committed_at) " +
              "values (?, ?, ?, ?, ?, ?, ?, ?)",
          )
          .run(tx.epoch, `leaked-${ran}`, "request-hash", tx.storeId, witness.workflowId, witness.planId, "{}", TS);
        tx.db
          .prepare("update execution_plans set revision = revision + 1 where workflow_id = ? and plan_id = ?")
          .run(witness.workflowId, witness.planId);
        return witness.planId;
      });

    // A caller of another workflow addresses nothing in this one.
    await expect(
      attempt({ ...coordinatorCaller, workflowId: "wf-other" }, { session: coordinator, expected: planTokens[OWN_PLAN], planId: OWN_PLAN, operation: { kind: "residual-add", entries: [] } }),
    ).rejects.toMatchObject({ code: "coordination.identity-mismatch" });
    // A sibling plan addressed with the OTHER plan's token.
    await expect(
      attempt(coordinatorCaller, { session: coordinator, expected: planTokens[PEER_PLAN], planId: OWN_PLAN, operation: { kind: "residual-add", entries: [] } }),
    ).rejects.toMatchObject({ code: "execution.scope-mismatch" });
    // An operation kind the closed union does not carry.
    await expect(
      attempt(coordinatorCaller, {
        session: coordinator,
        expected: planTokens[OWN_PLAN],
        planId: OWN_PLAN,
        operation: { kind: "publish" } as CoordinationOperation,
      }),
    ).rejects.toMatchObject({ code: "coordination.unknown-operation" });

    expect(ran).toBe(0);
    expect(footprint(context)).toEqual(before);
    expect(await readExecutionState(context)).toEqual(accepted);
  });

  test("refuses a revoked, foreign-epoch or foreign-store reference, and reads no session file", async () => {
    const fixture = await seededWorkflow("boundary-reference");
    const { context, planTokens, coordinator, coordinatorCaller } = fixture;
    const before = footprint(context);
    let ran = 0;
    const attempt = (session: ExecutionSessionRef): Promise<unknown> =>
      withExecutionPlanAuthority(
        domainContext(context, coordinatorCaller),
        { session, expected: planTokens[OWN_PLAN], planId: OWN_PLAN, operation: { kind: "residual-add", entries: [] } },
        () => {
          ran += 1;
          return "leaked";
        },
      );

    await expect(attempt({ ...coordinator, storeId: "00000000-0000-4000-8000-000000000000" })).rejects.toMatchObject({
      code: "execution.scope-mismatch",
    });
    await expect(attempt({ ...coordinator, sessionId: "host-elsewhere" })).rejects.toMatchObject({
      code: "coordination.identity-mismatch",
    });

    // The reference is the binding the store holds: revoking the row ends it.
    withRaw(context, (db) => {
      db.prepare("update execution_sessions set state = 'revoked' where workflow_id = ?").run(WORKFLOW_ID);
    });
    await expect(attempt(coordinator)).rejects.toMatchObject({ code: "execution.session-unavailable" });

    // A superseded authority generation is stale, not absent: the live epoch
    // advances past the epoch the session was bound in (a fresh ACTIVE store
    // is at epoch 1, so the stale generation is produced by advancing the live
    // store, never by presenting epoch 0).
    withRaw(context, (db) => {
      db.prepare("update store_meta set authority_epoch = authority_epoch + 1 where id = 1").run();
    });
    await expect(attempt(coordinator)).rejects.toMatchObject({ code: "store.stale-epoch" });

    expect(ran).toBe(0);
    expect(footprint(context)).toEqual(before);
  });

  test("refuses a nested plan operation on the same store and commits only the outer one", async () => {
    const fixture = await seededWorkflow("boundary-reentrant");
    const { context, planTokens, coordinator, coordinatorCaller } = fixture;
    const before = footprint(context);
    let ran = 0;
    let nested: Promise<{ code?: string }> | undefined;

    const outcome = await withExecutionPlanAuthority(
      domainContext(context, coordinatorCaller),
      { session: coordinator, expected: planTokens[OWN_PLAN], planId: OWN_PLAN, operation: { kind: "residual-add", entries: [] } },
      (witness, tx) => {
        // A domain operation owns exactly ONE transaction: the nested call is
        // refused before it opens a second handle.
        nested = withExecutionPlanAuthority(
          domainContext(context, coordinatorCaller),
          { session: coordinator, expected: planTokens[PEER_PLAN], planId: PEER_PLAN, operation: { kind: "residual-add", entries: [] } },
          () => {
            ran += 1;
            return "nested";
          },
        ).then(
          () => ({ code: "leaked" }),
          (error: { code?: string }) => error,
        );
        tx.db
          .prepare(
            "insert into execution_operations(epoch, operation_id, request_hash, store_id, workflow_id, plan_id, result_json, committed_at) " +
              "values (?, ?, ?, ?, ?, ?, ?, ?)",
          )
          .run(tx.epoch, "outer-receipt", "request-hash", tx.storeId, witness.workflowId, witness.planId, "{}", TS);
        return "outer";
      },
    );

    expect(outcome).toBe("outer");
    expect(await nested).toMatchObject({ code: "execution.reentrant" });
    expect(ran).toBe(0);
    // The outer operation committed exactly its own receipt; the refused nested
    // call moved no revision and wrote no row of its own.
    expect(footprint(context)).toEqual({ ...before, operations: (before.operations as number) + 1 });
  });

  test("authorizes the caller's own plan against its exact token and commits the transition with it", async () => {
    const fixture = await seededWorkflow("boundary-authorized");
    const { context, planTokens, coordinator, coordinatorCaller } = fixture;
    const read = await readExecutionPlan(domainContext(context, coordinatorCaller), coordinator, OWN_PLAN);
    expect(read.token).toBe(planTokens[OWN_PLAN]);
    const before = footprint(context);
    let seen: ExecutionPlanWitness | undefined;

    const outcome = await withExecutionPlanAuthority(
      domainContext(context, coordinatorCaller),
      { session: coordinator, expected: read.token, planId: OWN_PLAN, operation: { kind: "residual-add", entries: [] } },
      (witness, tx) => {
        seen = witness;
        tx.db
          .prepare(
            "insert into execution_operations(epoch, operation_id, request_hash, store_id, workflow_id, plan_id, result_json, committed_at) " +
              "values (?, ?, ?, ?, ?, ?, ?, ?)",
          )
          .run(tx.epoch, "authorized-receipt", "request-hash", tx.storeId, witness.workflowId, witness.planId, "{}", TS);
        tx.db
          .prepare("update execution_plans set revision = revision + 1 where workflow_id = ? and plan_id = ?")
          .run(witness.workflowId, witness.planId);
        return "committed";
      },
    );

    expect(outcome).toBe("committed");
    expect(seen).toMatchObject({ workflowId: WORKFLOW_ID, planId: OWN_PLAN, token: read.token, revision: 1 });
    expect(seen?.session).toEqual(coordinator);

    // One transaction: the body's receipt and the plan's own advance are visible.
    expect(footprint(context)).toEqual({
      ...before,
      own_plan_revision: (before.own_plan_revision as number) + 1,
      operations: (before.operations as number) + 1,
    });
    expect((await readExecutionPlan(domainContext(context, coordinatorCaller), coordinator, OWN_PLAN)).token).toBe(
      executionToken("plan", read.storeId, read.epoch, [WORKFLOW_ID, OWN_PLAN], 2),
    );
  });
});

/* ------------------------------------------------------------------------ *
 * W2 — `prepare` and `progress` on the DB authority
 * ------------------------------------------------------------------------ */

describe("execution-prepare-progress: §3/§4.1 DB prepare and progress", () => {
  test("prepare records the config and plan anchors, then replays exactly", async () => {
    const fixture = await seededWorkflow("prepare-input-record");
    const { context, coordinator } = fixture;
    const before = footprint(context);
    const config = prepareCheckout(fixture, OWN_PLAN);

    const receipt = await preparePlan(fixture, OWN_PLAN, "prepare-1", config);
    expect(receipt.replayed).toBe(false);
    expect(receipt.data.coordination?.prepared).toMatchObject({
      qa_gate: "pm-acceptance",
      findings_cleanup: "allow-residual",
      prepared_by: COORDINATOR_ID,
    });
    // The plan's own worktree/branch anchors are recorded as ordinary metadata.
    expect(receipt.data.plan.metadata).toEqual({
      worktree_path: config.worktreePath,
      working_branch: config.workingBranch,
    });
    expect(receipt.token).toBe(
      executionToken("plan", receipt.storeId, receipt.epoch, [WORKFLOW_ID, OWN_PLAN], (before.own_plan_revision as number) + 1),
    );

    // §3.1 an exact retry is a replay, not a second prepare.
    const committed = footprint(context);
    const replay = await preparePlan(fixture, OWN_PLAN, "prepare-1", config);
    expect(replay.replayed).toBe(true);
    expect(replay.data).toEqual(receipt.data);
    expect(footprint(context)).toEqual(committed);

    // A token the prepare superseded is a stale CAS, not a re-read.
    const stale = await refusalOf(() => planCall(fixture, OWN_PLAN, "prepare-2", fixture.planTokens[OWN_PLAN]!, { kind: "prepare", config }));
    expect(stale).toMatchObject({ code: "execution.stale-token" });
    expect(footprint(context)).toEqual(committed);
    expect(coordinator.sessionId).toBe(COORDINATOR_ID);
  });

  test("an unchanged ordinary reissue is already-satisfied with no second write, and its receipt replays", async () => {
    const fixture = await seededWorkflow("prepare-satisfied");
    const { context } = fixture;
    const config = prepareCheckout(fixture, OWN_PLAN);
    const first = await preparePlan(fixture, OWN_PLAN, "prepare-first", config);
    expect(first.replayed).toBe(false);
    const committed = footprint(context);

    // A new operation id with the same config is already satisfied.
    const again = await preparePlan(fixture, OWN_PLAN, "prepare-again", config);
    expect(again.replayed).toBe(false);
    expect(again.data.coordination?.prepared).toEqual(first.data.coordination?.prepared);
    const settled = footprint(context);
    expect(settled).toEqual({ ...committed, operations: (committed.operations as number) + 1 });

    // An exact retry replays its own recorded receipt.
    const replay = await preparePlan(fixture, OWN_PLAN, "prepare-again", config);
    expect(replay.replayed).toBe(true);
    expect(footprint(context)).toEqual(settled);
  });

  test("progress reports the ordinary states and replays without advancing", async () => {
    const fixture = await seededWorkflow("progress-transitions");
    const { context, planTokens } = fixture;
    const first = await progressPlan(fixture, OWN_PLAN, "progress-start", "InProgress", "start");
    expect(first.replayed).toBe(false);
    expect(first.data.plan.status).toBe("InProgress");

    // Blocked is a reportable state, and its receipt replays.
    const blocked = await progressPlan(fixture, OWN_PLAN, "progress-blocked", "Blocked", "waiting on QC");
    expect(blocked.data.plan.status).toBe("Blocked");
    const committed = footprint(context);
    const replayToken = await planTokenOf(fixture, OWN_PLAN);
    const replay = await progressPlan(fixture, OWN_PLAN, "progress-blocked", "Blocked", "waiting on QC");
    expect(replay.replayed).toBe(true);
    expect(footprint(context)).toEqual(committed);
    expect(replayToken).toBe(replay.token);

    const blockedBefore = storedReplaySurface(context, OWN_PLAN);
    const invalidReview = await refusalOf(() => progressPlan(fixture, OWN_PLAN, "progress-blocked-review", "InReview", "review"));
    expect(invalidReview.code).toBe("coordination.progress-transition");
    expect(storedReplaySurface(context, OWN_PLAN)).toEqual(blockedBefore);
    expect(footprint(context)).toEqual(committed);
    await progressPlan(fixture, OWN_PLAN, "progress-resume", "InProgress", "QC prerequisite restored");
    // A Done row is not a valid progress target.
    await progressPlan(fixture, OWN_PLAN, "progress-review", "InReview", "review");
    withRaw(context, (db) => {
      db.prepare("update execution_plans set state_json = ? where workflow_id = ? and plan_id = ?").run(
        JSON.stringify({ id: OWN_PLAN, title: "p-1 title", file: `plans/${OWN_PLAN}.md`, status: "Done" }),
        WORKFLOW_ID,
        OWN_PLAN,
      );
    });
    const afterDone = await refusalOf(() => progressPlan(fixture, OWN_PLAN, "progress-after-done", "InProgress", "resume"));
    expect(afterDone.code).toBe("coordination.progress-transition");
    expect(planTokens[OWN_PLAN]).toBeDefined();
  });

  test("progress accepts omitted evidence_paths and records an empty list", async () => {
    const fixture = await seededWorkflow("progress-omitted-evidence-paths");
    const token = await planTokenOf(fixture, OWN_PLAN);
    const result = await planCall(fixture, OWN_PLAN, "progress-no-paths", token, {
      kind: "progress",
      progress: { status: "InProgress", summary: "no evidence paths supplied" },
    } as unknown as CoordinationOperation);
    expect(result.data.plan.status).toBe("InProgress");
    expect(result.data.coordination?.progress?.evidence_paths).toEqual([]);
  }, 30000);

  test("prepare refuses a caller of another workflow without recording an action", async () => {
    const fixture = await seededWorkflow("prepare-outsiders");
    const { context, coordinatorCaller } = fixture;
    const before = footprint(context);

    // A caller of another workflow cannot address this one's rows.
    await expect(
      prepareExecutionPlan(domainContext(context, { ...coordinatorCaller, workflowId: "wf-other" }), {
        operationId: "outsider",
        session: fixture.coordinator,
        expected: fixture.planTokens[OWN_PLAN],
        planId: OWN_PLAN,
        operation: { kind: "prepare" },
      }),
    ).rejects.toMatchObject({ code: "coordination.identity-mismatch" });
    expect(footprint(context)).toEqual(before);
  });

});

function workspaceOf(fixture: Fixture): string {
  return dirname(fixture.context.harnessDir);
}

function commitSpec(fixture: Fixture, name: string, body: string): string {
  const workspace = workspaceOf(fixture);
  const absolute = join(workspace, "docs", "specs", name);
  mkdirSync(dirname(absolute), { recursive: true });
  writeFileSync(absolute, body);
  execFileSync("git", ["-C", workspace, "add", `docs/specs/${name}`], { stdio: ["ignore", "ignore", "ignore"] });
  execFileSync("git", ["-C", workspace, "-c", "user.email=t@t", "-c", "user.name=t", "commit", "-q", "-m", `spec ${name}`], {
    stdio: ["ignore", "ignore", "ignore"],
  });
  return execFileSync("git", ["-C", workspace, "rev-parse", "HEAD"], { encoding: "utf8" }).trim();
}

function setPlanMetadata(fixture: Fixture, planId: string, metadata: Record<string, unknown>): void {
  const stored = planRow(fixture.context, planId);
  withRaw(fixture.context, (db) => {
    db.prepare("update execution_plans set state_json = ? where workflow_id = ? and plan_id = ?")
      .run(JSON.stringify({ ...stored, metadata }), WORKFLOW_ID, planId);
  });
}

describe("execution-input-pin: prepare freezes Git facts", () => {
  test("freezes a committed spec, and the pin survives a working-tree edit", async () => {
    const fixture = await seededWorkflow("pin-freeze");
    const commit = commitSpec(fixture, "frozen-spec.md", "# Frozen spec\n");
    setPlanMetadata(fixture, OWN_PLAN, { primary_spec: "docs/specs/frozen-spec.md" });

    const first = await preparePlan(fixture, OWN_PLAN, "pin-freeze-1", undefined);
    const pin = first.data.frozenInput!;
    expect(pin.commit).toBe(commit);
    expect(pin.inputs.map((input) => input.path)).toEqual(["docs/specs/frozen-spec.md"]);
    expect(verifyGitInputPin(workspaceOf(fixture), pin)).toEqual({ state: "ok" });

    const replay = await preparePlan(fixture, OWN_PLAN, "pin-freeze-1", undefined);
    expect(replay.replayed).toBe(true);
    expect(replay.data.frozenInput).toEqual(pin);

    writeFileSync(join(workspaceOf(fixture), "docs", "specs", "frozen-spec.md"), "# Edited\n");
    expect(verifyGitInputPin(workspaceOf(fixture), pin)).toEqual({ state: "ok" });
  });

  test("freezes the supplied feature checkout, not the control checkout", async () => {
    const fixture = await seededWorkflow("pin-two-worktrees");
    const featureCommit = commitSpec(fixture, "dual-spec.md", "# feature bytes\n");
    const config = prepareCheckout(fixture, OWN_PLAN);
    const controlCommit = commitSpec(fixture, "dual-spec.md", "# control bytes\n");
    setPlanMetadata(fixture, OWN_PLAN, { primary_spec: "docs/specs/dual-spec.md" });

    const receipt = await preparePlan(fixture, OWN_PLAN, "pin-two-worktrees-1", config);
    const pin = receipt.data.frozenInput!;
    expect(pin.commit).toBe(featureCommit);
    expect(pin.commit).not.toBe(controlCommit);
    expect(verifyGitInputPin(config.worktreePath, pin)).toEqual({ state: "ok" });
    expect(pin.inputs.map((input) => input.path)).toEqual(["docs/specs/dual-spec.md"]);
  });

  test("leaves a process-local plan file unpinned even when the checkout tracks it", async () => {
    const fixture = await seededWorkflow("pin-plan-file");
    const workspace = workspaceOf(fixture);
    const planFile = join(fixture.context.harnessDir, "plans", `${OWN_PLAN}.md`);
    mkdirSync(dirname(planFile), { recursive: true });
    writeFileSync(planFile, "# plan\n");
    execFileSync("git", ["-C", workspace, "add", "-f", `.mstar/plans/${OWN_PLAN}.md`], { stdio: ["ignore", "ignore", "ignore"] });
    execFileSync("git", ["-C", workspace, "-c", "user.email=t@t", "-c", "user.name=t", "commit", "-q", "-m", "plan"], {
      stdio: ["ignore", "ignore", "ignore"],
    });

    const receipt = await preparePlan(fixture, OWN_PLAN, "pin-plan-file-1", prepareCheckout(fixture, OWN_PLAN));
    expect(receipt.data.coordination?.prepared).toBeDefined();
    expect(receipt.data.frozenInput).toBeNull();
  });

  test("prepares with no pin when only process-local plan and compass inputs are declared", async () => {
    const fixture = await seededWorkflow("pin-process-local");
    setPlanMetadata(fixture, OWN_PLAN, { iteration_compass: "iterations/it-1/delivery-compass.md" });

    const receipt = await preparePlan(fixture, OWN_PLAN, "pin-process-local-1", undefined);
    expect(receipt.data.coordination?.prepared).toBeDefined();
    expect(receipt.data.frozenInput).toBeNull();
  });

  test("resolves a harness-relative compass under the control root", async () => {
    const fixture = await seededWorkflow("pin-harness-compass");
    const compass = join(fixture.context.harnessDir, "iterations", "it-1", "delivery-compass.md");
    mkdirSync(dirname(compass), { recursive: true });
    writeFileSync(compass, "# delivery compass\n");
    setPlanMetadata(fixture, OWN_PLAN, {
      iteration_compass: "iterations/it-1/delivery-compass.md",
      iteration_refs: ["iterations/it-1/delivery-compass.md"],
    });

    const receipt = await preparePlan(fixture, OWN_PLAN, "pin-harness-compass-1", undefined);
    expect(receipt.data.coordination?.prepared).toBeDefined();
    expect(receipt.data.frozenInput).toBeNull();
  });

  test("refuses a declared spec that is not committed instead of dropping it from the pin", async () => {
    const fixture = await seededWorkflow("pin-uncommitted");
    const workspace = workspaceOf(fixture);
    mkdirSync(join(workspace, "docs", "specs"), { recursive: true });
    writeFileSync(join(workspace, "docs", "specs", "untracked.md"), "# Untracked\n");
    setPlanMetadata(fixture, OWN_PLAN, { spec_refs: ["docs/specs/untracked.md"] });

    const refusal = await refusalOf(() => preparePlan(fixture, OWN_PLAN, "pin-uncommitted-1", undefined));
    expect(refusal).toMatchObject({ code: "coordination.invalid-input" });
    expect(refusal.details).toMatchObject({ path: "docs/specs/untracked.md", root_kind: "specs" });
  });

  test("refuses a declared spec under an external non-Git root", async () => {
    const fixture = await seededWorkflow("pin-external-root");
    const external = join(ROOT, "external-specs");
    mkdirSync(external, { recursive: true });
    writeFileSync(join(external, "spec.md"), "# External\n");
    const mstarc = join(workspaceOf(fixture), ".mstarc");
    writeFileSync(mstarc, `${readFileSync(mstarc, "utf8")}\n[config]\nspecs_dir=${external}\n`);
    setPlanMetadata(fixture, OWN_PLAN, { primary_spec: "spec.md" });

    const refusal = await refusalOf(() => preparePlan(fixture, OWN_PLAN, "pin-external-root-1", undefined));
    expect(refusal).toMatchObject({ code: "coordination.invalid-input" });
    expect(refusal.details).toMatchObject({ path: "spec.md", root_kind: "specs" });
  });

  test("refuses a declared spec owned by another Git checkout at the same relative path", async () => {
    const fixture = await seededWorkflow("pin-external-checkout");
    const workspace = workspaceOf(fixture);
    commitSpec(fixture, "shared.md", "# execution bytes\n");
    const external = realpathSync(mkdtempSync(join(ROOT, "pin-external-repo-")));
    execFileSync("git", ["init", "-q", "-b", "main", external], { stdio: ["ignore", "ignore", "ignore"] });
    mkdirSync(join(external, "docs", "specs"), { recursive: true });
    writeFileSync(join(external, "docs", "specs", "shared.md"), "# external bytes\n");
    execFileSync("git", ["-C", external, "add", "-A"], { stdio: ["ignore", "ignore", "ignore"] });
    execFileSync("git", ["-C", external, "-c", "user.email=t@t", "-c", "user.name=t", "commit", "-q", "-m", "external"], {
      stdio: ["ignore", "ignore", "ignore"],
    });
    const mstarc = join(workspace, ".mstarc");
    writeFileSync(mstarc, `${readFileSync(mstarc, "utf8")}\n[config]\nspecs_dir=${external}\n`);
    setPlanMetadata(fixture, OWN_PLAN, { primary_spec: "docs/specs/shared.md" });

    const refusal = await refusalOf(() => preparePlan(fixture, OWN_PLAN, "pin-external-checkout-1", undefined));
    expect(refusal).toMatchObject({ code: "coordination.invalid-input" });
    expect(refusal.details).toMatchObject({ path: "docs/specs/shared.md", root_kind: "specs" });
  });

  test("refuses a declared reference that escapes its corpus root", async () => {
    const fixture = await seededWorkflow("pin-escape");
    mkdirSync(join(workspaceOf(fixture), "docs", "specs"), { recursive: true });
    writeFileSync(join(workspaceOf(fixture), "docs", "specs", "real.md"), "# Real\n");
    writeFileSync(join(workspaceOf(fixture), "docs", "outside.md"), "# Outside\n");
    setPlanMetadata(fixture, OWN_PLAN, { primary_spec: "../outside.md" });

    const refusal = await refusalOf(() => preparePlan(fixture, OWN_PLAN, "pin-escape-1", undefined));
    expect(refusal.code).toBe("document.path-refused");
  });

  test("refuses an escaping reference even when its corpus root is absent", async () => {
    const fixture = await seededWorkflow("pin-escape-missing-root");
    setPlanMetadata(fixture, OWN_PLAN, { primary_spec: "../outside.md" });

    const refusal = await refusalOf(() => preparePlan(fixture, OWN_PLAN, "pin-escape-missing-root-1", undefined));
    expect(refusal.code).toBe("document.path-refused");
  });

  test("refuses a missing declared spec instead of preparing without it", async () => {
    const fixture = await seededWorkflow("pin-missing-root");
    setPlanMetadata(fixture, OWN_PLAN, { primary_spec: ".agents/specs/absent.md" });

    const refusal = await refusalOf(() => preparePlan(fixture, OWN_PLAN, "pin-missing-root-1", undefined));
    expect(refusal.code).toBe("document.missing");
  });

  test("refuses repository-relative traversal out of an absent corpus root", async () => {
    const fixture = await seededWorkflow("pin-missing-root-traversal");
    setPlanMetadata(fixture, OWN_PLAN, { primary_spec: ".agents/specs/../../outside.md" });

    const refusal = await refusalOf(() => preparePlan(fixture, OWN_PLAN, "pin-missing-root-traversal-1", undefined));
    expect(refusal.code).toBe("document.path-refused");
  });

  test("refuses a declared input reached through a symlink", async () => {
    const fixture = await seededWorkflow("pin-symlink");
    const specs = join(workspaceOf(fixture), "docs", "specs");
    mkdirSync(specs, { recursive: true });
    writeFileSync(join(specs, "real.md"), "# Real\n");
    writeFileSync(join(workspaceOf(fixture), "docs", "secret.md"), "# Secret\n");
    symlinkSync("../secret.md", join(specs, "linked.md"));
    setPlanMetadata(fixture, OWN_PLAN, { primary_spec: "docs/specs/linked.md" });

    const refusal = await refusalOf(() => preparePlan(fixture, OWN_PLAN, "pin-symlink-1", undefined));
    expect(refusal.code).toBe("document.symlink-refused");
  });

  test("still refuses a dirty supplied worktree", async () => {
    const fixture = await seededWorkflow("pin-dirty");
    const config = prepareCheckout(fixture, OWN_PLAN);
    writeFileSync(join(config.worktreePath, "scratch.txt"), "uncommitted\n");
    const refusal = await refusalOf(() => preparePlan(fixture, OWN_PLAN, "pin-dirty-1", config));
    expect(refusal.code).toBe("coordination.git-proof");
  });

  test("a fresh consuming operation refuses an unproven pin, while a replay serves its receipt", async () => {
    const fixture = await seededWorkflow("pin-consumer");
    const { context } = fixture;
    commitSpec(fixture, "consumer-spec.md", "# Consumer\n");
    setPlanMetadata(fixture, OWN_PLAN, { primary_spec: "docs/specs/consumer-spec.md" });
    const config = prepareCheckout(fixture, OWN_PLAN);
    await preparePlan(fixture, OWN_PLAN, "pin-consumer-prepare", config);

    const progressOperation = { kind: "progress", progress: { status: "InProgress", summary: "pinned", evidence_paths: [] } } as const;
    const firstToken = await planTokenOf(fixture, OWN_PLAN);
    const progressed = await planCall(fixture, OWN_PLAN, "pin-consumer-progress", firstToken, progressOperation as unknown as CoordinationOperation);
    expect(progressed.replayed).toBe(false);

    const setStoredPin = (pin: unknown): void => {
      withRaw(context, (db) => {
        db.prepare("update execution_inputs set input_pin_json = ? where workflow_id = ? and plan_id = ?")
          .run(JSON.stringify(pin), WORKFLOW_ID, OWN_PLAN);
      });
    };
    const pin = progressed.data.frozenInput!;
    expect(pin).not.toBeNull();

    setStoredPin({ commit: pin.commit, inputs: [{ path: pin.inputs[0]!.path, sha256: "0".repeat(64) }] });
    const changed = await refusalOf(() => progressPlan(fixture, OWN_PLAN, "pin-consumer-progress-changed", "InReview"));
    expect(changed.code).toBe("execution.input-pin-conflict");

    setStoredPin({ commit: "f".repeat(40), inputs: pin.inputs });
    const unavailable = await refusalOf(() => progressPlan(fixture, OWN_PLAN, "pin-consumer-progress-unavailable", "InReview"));
    expect(unavailable.code).toBe("execution.input-pin-conflict");

    const replay = await planCall(fixture, OWN_PLAN, "pin-consumer-progress", firstToken, progressOperation as unknown as CoordinationOperation);
    expect(replay.replayed).toBe(true);
    expect(replay.data.coordination?.progress).toEqual(progressed.data.coordination?.progress);
  });

  test("prepare equality still refuses a frozen pin the recorded checkout no longer proves", async () => {
    const fixture = await seededWorkflow("pin-tampered");
    commitSpec(fixture, "tampered-spec.md", "# Tampered\n");
    setPlanMetadata(fixture, OWN_PLAN, { primary_spec: "docs/specs/tampered-spec.md" });
    const config = prepareCheckout(fixture, OWN_PLAN);
    const first = await preparePlan(fixture, OWN_PLAN, "pin-tampered-1", config);
    expect(first.data.frozenInput).not.toBeNull();

    withRaw(fixture.context, (db) => {
      db.prepare("update execution_inputs set input_pin_json = ? where workflow_id = ? and plan_id = ?")
        .run(JSON.stringify({ commit: "f".repeat(40), inputs: [] }), WORKFLOW_ID, OWN_PLAN);
    });
    const unavailable = await refusalOf(() => preparePlan(fixture, OWN_PLAN, "pin-tampered-2", config));
    expect(unavailable.code).toBe("execution.input-pin-conflict");
  });
});

/* ------------------------------------------------------------------------ *
 * W3 — `residual-add` / `residual-close` (issue authority)
 * ------------------------------------------------------------------------ */

/** One scoped finding payload. see packages/engine/src/kernel/contracts.ts */
function finding(overrides: Partial<CaptureInput> = {}): CaptureInput {
  return {
    title: "Finding",
    kind: "review-obligation",
    severity: "medium",
    impact: "blocks approval",
    acceptance: "fixed or dispositioned",
    owner: "@fullstack-dev",
    sourceIdentity: "qc:report:1",
    rootCauseKey: "rc-1",
    acceptanceKey: "fix",
    occurrenceKey: "occ-1",
    sourceKind: "qc-report",
    location: "packages/engine",
    observedBehavior: "observed",
    evidence: ["review/qc1.md"],
    discoveredAt: TS,
    ...overrides,
  };
}

describe("execution-residual: §3/§4.1 DB residual-add and residual-close", () => {
  test("residual-add captures and links every entry on the addressed plan, and residual-close disposes one", async () => {
    const fixture = await seededWorkflow("residual-round-trip");
    const { context } = fixture;
    await preparePlan(fixture, OWN_PLAN, "prepare-residual", undefined);

    const added = await residualAddExecutionPlan(domainContext(context, fixture.coordinatorCaller), {
      operationId: "residual-add-1",
      session: fixture.coordinator,
      expected: await planTokenOf(fixture, OWN_PLAN),
      planId: OWN_PLAN,
      operation: { kind: "residual-add", entries: [finding(), finding({ occurrenceKey: "occ-2", rootCauseKey: "rc-2" })] },
    });
    expect(added.replayed).toBe(false);

    const issues = await linkedPlanIssues(context, OWN_PLAN);
    expect(issues).toHaveLength(2);

    const target = issues[0]!;
    const closed = await residualCloseExecutionPlan(domainContext(context, fixture.coordinatorCaller), {
      operationId: "residual-close-1",
      session: fixture.coordinator,
      expected: await planTokenOf(fixture, OWN_PLAN),
      planId: OWN_PLAN,
      operation: {
        kind: "residual-close",
        issueId: target.id,
        disposition: "resolved",
        evidence: { reason: "fixed", references: ["review/qc1.md"], alignmentRef: "qa/acceptance.md" },
        expectedIssueRevision: target.revision,
      },
    });
    expect(closed.replayed).toBe(false);
    expect((await getIssue(context, target.id)).disposition).toBe("resolved");
  });

  test("a residual-add replays exactly, and an operation id reused with another payload refuses", async () => {
    const fixture = await seededWorkflow("residual-replay");
    const { context } = fixture;
    await preparePlan(fixture, OWN_PLAN, "prepare-residual-replay", undefined);
    // The token is read AFTER prepare, so the committed call carries the row's
    // current CAS; the exact retry reuses the same original request.
    const expected = await planTokenOf(fixture, OWN_PLAN);
    const request = {
      operationId: "residual-op",
      session: fixture.coordinator,
      expected,
      planId: OWN_PLAN,
      operation: { kind: "residual-add" as const, entries: [finding()] },
    };
    const first = await residualAddExecutionPlan(domainContext(context, fixture.coordinatorCaller), request);
    expect(first.replayed).toBe(false);
    const replay = await residualAddExecutionPlan(domainContext(context, fixture.coordinatorCaller), request);
    expect(replay.replayed).toBe(true);

    const conflict = await refusalOf(() =>
      residualAddExecutionPlan(domainContext(context, fixture.coordinatorCaller), {
        ...request,
        operation: { kind: "residual-add", entries: [finding({ occurrenceKey: "occ-other" })] },
      }),
    );
    expect(conflict.code).toBe("execution.operation-conflict");
  });

  test("a stale issue revision refuses and leaves the finding untouched", async () => {
    const fixture = await seededWorkflow("residual-stale-issue");
    const { context } = fixture;
    await preparePlan(fixture, OWN_PLAN, "prepare-stale", undefined);
    await residualAddExecutionPlan(domainContext(context, fixture.coordinatorCaller), {
      operationId: "residual-add-stale",
      session: fixture.coordinator,
      expected: await planTokenOf(fixture, OWN_PLAN),
      planId: OWN_PLAN,
      operation: { kind: "residual-add", entries: [finding()] },
    });
    const [target] = await linkedPlanIssues(context, OWN_PLAN);
    const staleToken = await planTokenOf(fixture, OWN_PLAN);
    const before = footprint(context);
    const issueBefore = await getIssue(context, target!.id);
    const refusal = await refusalOf(() =>
      residualCloseExecutionPlan(domainContext(context, fixture.coordinatorCaller), {
        operationId: "residual-close-stale",
        session: fixture.coordinator,
        expected: staleToken,
        planId: OWN_PLAN,
        operation: {
          kind: "residual-close",
          issueId: target!.id,
          disposition: "waived",
          evidence: { reason: "risk accepted", references: [], scope: OWN_PLAN, alignmentRef: "architect/risk-acceptance.md" },
          expectedIssueRevision: target!.revision + 5,
        },
      }),
    );
    expect(refusal.code).toBe("issue.revision-conflict");
    const after = await getIssue(context, target!.id);
    expect({ ...after, collaboration: { ...after.collaboration, asOf: "same" } }).toEqual({
      ...issueBefore,
      collaboration: { ...issueBefore.collaboration, asOf: "same" },
    });
    expect(footprint(context)).toEqual(before);
  });

  test("a fresh residual operation refuses an unproven pin, while its committed receipt replays", async () => {
    const fixture = await seededWorkflow("residual-pin");
    const { context } = fixture;
    commitSpec(fixture, "residual-spec.md", "# Residual spec\n");
    setPlanMetadata(fixture, OWN_PLAN, { primary_spec: "docs/specs/residual-spec.md" });
    await preparePlan(fixture, OWN_PLAN, "prepare-residual-pin", undefined);
    const add = async (operationId: string, entries: Array<ReturnType<typeof finding>>) =>
      residualAddExecutionPlan(domainContext(context, fixture.coordinatorCaller), {
        operationId,
        session: fixture.coordinator,
        expected: await planTokenOf(fixture, OWN_PLAN),
        planId: OWN_PLAN,
        operation: { kind: "residual-add", entries },
      });
    const first = await residualAddExecutionPlan(domainContext(context, fixture.coordinatorCaller), {
      operationId: "residual-pin-add",
      session: fixture.coordinator,
      expected: await planTokenOf(fixture, OWN_PLAN),
      planId: OWN_PLAN,
      operation: { kind: "residual-add", entries: [finding()] },
    });
    expect(first.replayed).toBe(false);
    const issuesBefore = await linkedPlanIssues(context, OWN_PLAN);
    expect(issuesBefore).toHaveLength(1);

    const pin = first.data.frozenInput!;
    const setStoredPin = (stored: unknown): void => {
      withRaw(context, (db) => {
        db.prepare("update execution_inputs set input_pin_json = ? where workflow_id = ? and plan_id = ?")
          .run(JSON.stringify(stored), WORKFLOW_ID, OWN_PLAN);
      });
    };

    setStoredPin({ commit: pin.commit, inputs: [{ path: pin.inputs[0]!.path, sha256: "0".repeat(64) }] });
    const changed = await refusalOf(() => add("residual-pin-changed", [finding({ occurrenceKey: "occ-changed", rootCauseKey: "rc-changed" })]));
    expect(changed.code).toBe("execution.input-pin-conflict");
    expect(await linkedPlanIssues(context, OWN_PLAN)).toEqual(issuesBefore);

    setStoredPin({ commit: "f".repeat(40), inputs: pin.inputs });
    const unavailable = await refusalOf(() => add("residual-pin-unavailable", [finding({ occurrenceKey: "occ-unavailable", rootCauseKey: "rc-unavailable" })]));
    expect(unavailable.code).toBe("execution.input-pin-conflict");
    expect(await linkedPlanIssues(context, OWN_PLAN)).toEqual(issuesBefore);

    const replay = await residualAddExecutionPlan(domainContext(context, fixture.coordinatorCaller), {
      operationId: "residual-pin-add",
      session: fixture.coordinator,
      expected: await planTokenOf(fixture, OWN_PLAN),
      planId: OWN_PLAN,
      operation: { kind: "residual-add", entries: [finding()] },
    });
    expect(replay.replayed).toBe(true);
    expect(await linkedPlanIssues(context, OWN_PLAN)).toHaveLength(issuesBefore.length);
  });

  test("a resumed reservation proves the pin before applying its uncommitted effect", async () => {
    const fixture = await seededWorkflow("residual-pin-resume");
    const { context } = fixture;
    commitSpec(fixture, "resume-spec.md", "# Resume spec\n");
    setPlanMetadata(fixture, OWN_PLAN, { primary_spec: "docs/specs/resume-spec.md" });
    const prepared = await preparePlan(fixture, OWN_PLAN, "prepare-residual-resume", undefined);
    const pin = prepared.data.frozenInput!;
    const operation = { kind: "residual-add", entries: [finding()] };
    const call = async () =>
      residualAddExecutionPlan(domainContext(context, fixture.coordinatorCaller), {
        operationId: "residual-pin-resume",
        session: fixture.coordinator,
        expected: await planTokenOf(fixture, OWN_PLAN),
        planId: OWN_PLAN,
        operation,
      });

    const location = resolveCollaborationLocation(context);
    const lane = new DatabaseSync(location.dbPath);
    lane.exec("begin immediate");
    let interrupted: { code?: string };
    try {
      interrupted = await refusalOf(() => call());
    } finally {
      lane.exec("rollback");
      lane.close();
    }
    expect(interrupted.code).toBe("collaboration.operation-partial");
    expect(await linkedPlanIssues(context, OWN_PLAN)).toHaveLength(0);

    const setStoredPin = (stored: unknown): void => {
      withRaw(context, (db) => {
        db.prepare("update execution_inputs set input_pin_json = ? where workflow_id = ? and plan_id = ?")
          .run(JSON.stringify(stored), WORKFLOW_ID, OWN_PLAN);
      });
    };
    setStoredPin({ commit: pin.commit, inputs: [{ path: pin.inputs[0]!.path, sha256: "0".repeat(64) }] });
    const refused = await refusalOf(() => call());
    expect(refused.code).toBe("execution.input-pin-conflict");
    expect(await linkedPlanIssues(context, OWN_PLAN)).toHaveLength(0);

    setStoredPin(pin);
    const applied = await call();
    expect(applied.replayed).toBe(false);
    expect(await linkedPlanIssues(context, OWN_PLAN)).toHaveLength(1);
  }, 20_000);
});

/* ------------------------------------------------------------------------ *
 * W5 — `complete` on the DB authority: the three declared routes
 * ------------------------------------------------------------------------ */

/** A real commit in one checkout. */
function commit(cwd: string, file: string, body: string, message: string): string {
  writeFileSync(join(cwd, file), body);
  execFileSync("git", ["-C", cwd, "add", "-A"], { stdio: ["ignore", "ignore", "ignore"] });
  execFileSync("git", ["-C", cwd, "-c", "user.email=t@t", "-c", "user.name=t", "commit", "-q", "-m", message], {
    stdio: ["ignore", "ignore", "ignore"],
  });
  return execFileSync("git", ["-C", cwd, "rev-parse", "HEAD"], { encoding: "utf8" }).trim();
}

/** A real two-parent merge of `source` into `target`'s branch; returns the merge id. */
function mergeInto(integration: string, sourceSha: string, message: string): string {
  execFileSync("git", ["-C", integration, "-c", "user.email=t@t", "-c", "user.name=t", "merge", "-q", "--no-ff", sourceSha, "-m", message], {
    stdio: ["ignore", "ignore", "ignore"],
  });
  return execFileSync("git", ["-C", integration, "rev-parse", "HEAD"], { encoding: "utf8" }).trim();
}

function publishLayerRef(repo: string, ref: string, sha: string): void {
  execFileSync("git", ["-C", repo, "update-ref", `refs/heads/${ref}`, sha], { stdio: ["ignore", "ignore", "ignore"] });
}

async function realIterationFixture(label: string): Promise<Fixture & { integrationPath: string; sourceSha: string; baseSha: string; deliveryRef: string }> {
  const fixture = await seededWorkflow(label, { plans: [OWN_PLAN, PEER_PLAN] });
  const { context } = fixture;
  // The harness root IS the control root; the Git repository is its parent
  // workspace, which `realpathSync` already resolved.
  const repo = dirname(context.harnessDir);
  const integrationPath = join(repo, "wt-integration");
  const worktree = join(context.harnessDir, "worktrees", OWN_PLAN);
  mkdirSync(worktree, { recursive: true });
  execFileSync("git", ["-C", repo, "worktree", "add", "-q", "-b", `feature/${OWN_PLAN}`, worktree], { stdio: ["ignore", "ignore", "ignore"] });
  mkdirSync(integrationPath, { recursive: true });
  execFileSync("git", ["-C", repo, "worktree", "add", "-q", "--detach", integrationPath], { stdio: ["ignore", "ignore", "ignore"] });
  const deliveryRef = `iteration-stack/${WORKFLOW_ID}/s1`;
  execFileSync("git", ["-C", repo, "branch", deliveryRef, "main"], { stdio: ["ignore", "ignore", "ignore"] });
  const baseSha = execFileSync("git", ["-C", integrationPath, "rev-parse", "HEAD"], { encoding: "utf8" }).trim();
  const sourceSha = commit(join(context.harnessDir, "worktrees", OWN_PLAN), "slice.txt", "slice\n", "feat: slice");
  // Record the integration anchors on the snapshot the store holds.
  const handle = await openStore(context, "write");
  try {
    const row = handle.db
      .prepare("select state_json from execution_workflows where workflow_id = ?")
      .get(WORKFLOW_ID) as { state_json?: unknown };
    const state = JSON.parse(String(row.state_json)) as Record<string, unknown>;
    state.delivery_worktree_path = integrationPath;
    state.branch = { base: "main", target: "main" };
    state.delivery = { base_sha: baseSha };
    handle.db.prepare("update execution_workflows set state_json = ? where workflow_id = ?").run(JSON.stringify(state), WORKFLOW_ID);
  } finally {
    handle.close();
  }
  return { ...fixture, integrationPath, sourceSha, baseSha, deliveryRef };
}

/**
 * A real standalone fixture: ONE authoritative plan row, created that way, plus
 * its real source checkout. The workflow header's `branch` names the delivery
 * source/target the route anchors read.
 */
async function realStandaloneFixture(
  label: string,
  deliveryKind: "development" | "verification/report-only" = "development",
  registeredSource = `feature/${OWN_PLAN}`,
): Promise<Fixture & { sourceSha: string; worktree: string }> {
  const fixture = await seededWorkflow(label, { plans: [OWN_PLAN], deliveryKind });
  const { context } = fixture;
  const repo = dirname(context.harnessDir);
  const worktree = join(context.harnessDir, "worktrees", OWN_PLAN);
  mkdirSync(worktree, { recursive: true });
  execFileSync("git", ["-C", repo, "worktree", "add", "-q", "-b", `feature/${OWN_PLAN}`, worktree], { stdio: ["ignore", "ignore", "ignore"] });
  const sourceSha = commit(worktree, "standalone.txt", "standalone slice\n", "feat: standalone");
  const handle = await openStore(context, "write");
  try {
    const row = handle.db
      .prepare("select state_json from execution_workflows where workflow_id = ?")
      .get(WORKFLOW_ID) as { state_json?: unknown };
    const state = JSON.parse(String(row.state_json)) as Record<string, unknown>;
    state.type = "plan";
    state.delivery_kind = deliveryKind;
    state.branch = { work: registeredSource, target: "main" };
    if (deliveryKind === "verification/report-only") {
      state.completion_policy = "acceptance report";
    }
    delete state.integration_worktree_path;
    handle.db.prepare("update execution_workflows set state_json = ? where workflow_id = ?").run(JSON.stringify(state), WORKFLOW_ID);
  } finally {
    handle.close();
  }
  return { ...fixture, sourceSha, worktree };
}

describe("execution-completion: §3/§4.1 DB completion and its route selection", () => {
  test("classifies the delivery route from the workflow's own declared kind and cardinality", () => {
    const single = (overrides: Record<string, unknown>): WorkflowSnapshot =>
      ({ id: "wf-1", type: "plan", plans: [{ id: "p-1", status: "Todo", title: "t", file: "f" }], ...overrides }) as unknown as WorkflowSnapshot;
    // A single-row plan of each kind is that standalone route; anything else is
    // an iteration (integration) route.
    expect(deliveryRouteOf(single({ delivery_kind: "development" }))).toBe("development");
    expect(deliveryRouteOf(single({ delivery_kind: "verification/report-only" }))).toBe("report-only");
    expect(deliveryRouteOf(single({ type: "iteration", delivery_kind: "development" }))).toBe("integration");
    expect(
      deliveryRouteOf(
        single({
          delivery_kind: "development",
          plans: [
            { id: "p-1", status: "Todo", title: "t", file: "f" },
            { id: "p-2", status: "Todo", title: "t", file: "f" },
          ],
        }),
      ),
    ).toBe("integration");
  });
  test("retired gate refuses and a corrected prepare and PM evidence complete", async () => {
    const fixture = await realStandaloneFixture("acceptance-retry");
    const { context, sourceSha } = fixture;
    const config = { worktreePath: fixture.worktree, workingBranch: `feature/${OWN_PLAN}` };
    const refused = await refusalOf(() => preparePlan(fixture, OWN_PLAN, "retired-prepare", { ...config, acceptanceGate: "mandatory" }));
    expect(refused.code).toBe("coordination.invalid-input");
    expect(refused.message).toContain("mstar plan prepare --workflow <workflow-id> --plan <plan-id>");
    await preparePlan(fixture, OWN_PLAN, "corrected-prepare", config);
    await progressPlan(fixture, OWN_PLAN, "acceptance-progress", "InProgress");
    const good = completionEvidence(context, sourceSha);
    const result = await planCall(fixture, OWN_PLAN, "valid-acceptance", await planTokenOf(fixture, OWN_PLAN), {
      kind: "complete", evidence: good,
    } as CoordinationOperation);
    expect(result.data.plan.status).toBe("Done");
    expect(result.data.coordination?.completion?.acceptance.gate).toBe("pm-acceptance");
  }, 30000);

  test("absent QC and acceptance evidence soft-lands with advisory warnings and records no fabricated values", async () => {
    const fixture = await realStandaloneFixture("evidence-absent-advisory");
    const { context } = fixture;
    await preparePlan(fixture, OWN_PLAN, "prepare-absent", {
      worktreePath: fixture.worktree,
      workingBranch: `feature/${OWN_PLAN}`,
    });
    await progressPlan(fixture, OWN_PLAN, "progress-absent", "InProgress");
    const completed = await planCall(fixture, OWN_PLAN, "complete-absent-evidence", await planTokenOf(fixture, OWN_PLAN), {
      kind: "complete",
      evidence: {},
    } as unknown as CoordinationOperation);
    expect(completed.data.plan.status).toBe("Done");
    expect(completed.recovery?.warnings.some((warning) => warning.code === "completion.qc-advisory")).toBe(true);
    expect(completed.recovery?.warnings.some((warning) => warning.code === "completion.acceptance-advisory")).toBe(true);
    const completion = completed.data.coordination?.completion;
    expect(completion?.qc).toEqual({ reports: [] });
    expect(completion?.acceptance).toEqual({});
  }, 30000);

  test("imperfect QC and acceptance evidence soft-lands with warnings and records supplied metadata truthfully", async () => {
    type CompletionEvidenceValue = {
      source_sha: string;
      review_base: string;
      review_head: string;
      qc: { decision: "Approve"; reports: string[]; consolidated: string };
      acceptance: { gate: "pm-acceptance"; decision: "pass"; report: string };
    };
    type PlanCallValue = ExecutionReceipt<ExecutionPlanView>;
    const cases: Array<{
      label: string;
      expectQc: boolean;
      expectAcceptance: boolean;
      adjust: (good: CompletionEvidenceValue) => unknown;
      check: (completed: PlanCallValue, good: CompletionEvidenceValue) => void;
    }> = [
      {
        label: "qc-empty-reports",
        expectQc: true,
        expectAcceptance: false,
        adjust: (good) => ({ ...good, qc: { ...good.qc, reports: [] } }),
        check: (completed) => {
          const completion = completed.data.coordination?.completion;
          expect(completion?.qc.decision).toBe("Approve");
          expect(completion?.qc.reports).toEqual([]);
          expect(completion?.qc.consolidated?.path).toBeTypeOf("string");
          expect(completion?.acceptance.gate).toBe("pm-acceptance");
        },
      },
      {
        label: "qc-empty-report-entry",
        expectQc: true,
        expectAcceptance: false,
        adjust: (good) => ({ ...good, qc: { ...good.qc, reports: [good.qc.reports[0], ""] } }),
        check: (completed, good) => {
          const completion = completed.data.coordination?.completion;
          expect(completion?.qc.decision).toBe("Approve");
          expect(completion?.qc.reports.map((report) => report.path)).toEqual([good.qc.reports[0]]);
          expect(completion?.acceptance.report?.path).toBe(good.acceptance.report);
        },
      },
      {
        label: "qc-missing-consolidated",
        expectQc: true,
        expectAcceptance: false,
        adjust: (good) => ({ ...good, qc: { ...good.qc, consolidated: "" } }),
        check: (completed, good) => {
          const completion = completed.data.coordination?.completion;
          expect(completion?.qc.decision).toBe("Approve");
          expect(completion?.qc.reports.map((report) => report.path)).toEqual(good.qc.reports);
          expect(completion?.qc.consolidated).toBeUndefined();
          expect(completion?.acceptance.report?.path).toBe(good.acceptance.report);
        },
      },
      {
        label: "qc-reject-acceptance-fail",
        expectQc: true,
        expectAcceptance: true,
        adjust: (good) => ({
          ...good,
          qc: { ...good.qc, decision: "Reject" },
          acceptance: { gate: "mandatory", decision: "fail", report: "" },
        }),
        check: (completed, good) => {
          const completion = completed.data.coordination?.completion;
          expect(completion?.qc.decision).toBeUndefined();
          expect(completion?.qc.reports.map((report) => report.path)).toEqual(good.qc.reports);
          expect(completion?.qc.consolidated?.path).toBe(good.qc.consolidated);
          expect(completion?.acceptance).toEqual({});
        },
      },
    ];
    for (const entry of cases) {
      const fixture = await realStandaloneFixture(`imperfect-evidence-${entry.label}`);
      const { context, sourceSha } = fixture;
      await preparePlan(fixture, OWN_PLAN, `prepare-${entry.label}`, {
        worktreePath: fixture.worktree,
        workingBranch: `feature/${OWN_PLAN}`,
      });
      await progressPlan(fixture, OWN_PLAN, `progress-${entry.label}`, "InProgress");
      const good = completionEvidence(context, sourceSha);
      const completed = await planCall(fixture, OWN_PLAN, `complete-${entry.label}`, await planTokenOf(fixture, OWN_PLAN), {
        kind: "complete",
        evidence: entry.adjust(good),
      } as unknown as CoordinationOperation);
      expect(completed.data.plan.status).toBe("Done");
      expect(completed.recovery?.warnings.some((warning) => warning.code === "completion.qc-advisory")).toBe(entry.expectQc);
      expect(completed.recovery?.warnings.some((warning) => warning.code === "completion.acceptance-advisory")).toBe(entry.expectAcceptance);
      entry.check(completed, good);
    }
  }, 60000);

  test("an active historical mandatory row recovers through ordinary prepare", async () => {
    const fixture = await realStandaloneFixture("legacy-acceptance");
    const { context, sourceSha } = fixture;
    await preparePlan(fixture, OWN_PLAN, "legacy-source", { worktreePath: fixture.worktree, workingBranch: `feature/${OWN_PLAN}`, findingsCleanup: "zero-residual" });
    await progressPlan(fixture, OWN_PLAN, "legacy-progress", "InProgress");
    withRaw(context, (db) => {
      const row = db.prepare("select coordination_json from execution_plans where workflow_id = ? and plan_id = ?").get(WORKFLOW_ID, OWN_PLAN) as { coordination_json: string };
      const coordination = JSON.parse(row.coordination_json);
      coordination.prepared.qa_gate = "mandatory";
      db.prepare("update execution_plans set coordination_json = ? where workflow_id = ? and plan_id = ?").run(JSON.stringify(coordination), WORKFLOW_ID, OWN_PLAN);
    });
    const before = (await readExecutionPlan(domainContext(context, fixture.coordinatorCaller), fixture.coordinator, OWN_PLAN)).data;
    const evidence = completionEvidence(context, sourceSha);
    const refused = await refusalOf(async () => planCall(fixture, OWN_PLAN, "legacy-complete", await planTokenOf(fixture, OWN_PLAN), {
      kind: "complete", evidence,
    } as CoordinationOperation));
    expect(refused.code).toBe("coordination.invalid-transition");
    expect(refused.message).toContain("mstar plan prepare --workflow <workflow-id> --plan <plan-id>");
    const omitted = await refusalOf(async () => planCall(fixture, OWN_PLAN, "legacy-complete-omitted", await planTokenOf(fixture, OWN_PLAN), {
      kind: "complete", evidence: {},
    } as unknown as CoordinationOperation));
    expect(omitted.code).toBe("coordination.invalid-transition");
    const imperfect = await refusalOf(async () => planCall(fixture, OWN_PLAN, "legacy-complete-imperfect", await planTokenOf(fixture, OWN_PLAN), {
      kind: "complete",
      evidence: { ...evidence, acceptance: { gate: "mandatory", decision: "fail", report: "" } },
    } as unknown as CoordinationOperation));
    expect(imperfect.code).toBe("coordination.invalid-transition");
    const prepared = await preparePlan(fixture, OWN_PLAN, "legacy-recover", { acceptanceGate: "pm-acceptance" });
    expect(prepared.data.coordination?.prepared?.findings_cleanup).toBe("zero-residual");
    expect(prepared.data.plan.metadata).toEqual(before.plan.metadata);
    expect(prepared.data.coordination?.progress).toEqual(before.coordination?.progress);
    const completed = await planCall(fixture, OWN_PLAN, "legacy-complete-retry", await planTokenOf(fixture, OWN_PLAN), {
      kind: "complete", evidence,
    } as CoordinationOperation);
    expect(completed.data.plan.status).toBe("Done");
    expect(completed.data.coordination?.completion?.acceptance.gate).toBe("pm-acceptance");
  }, 30000);

  test("a stored completion carrying the legacy qa member still validates and reads", async () => {
    const fixture = await realStandaloneFixture("legacy-carrier-row");
    const { context, sourceSha } = fixture;
    await preparePlan(fixture, OWN_PLAN, "legacy-carrier-source", { worktreePath: fixture.worktree, workingBranch: `feature/${OWN_PLAN}` });
    await progressPlan(fixture, OWN_PLAN, "legacy-carrier-progress", "InProgress");
    await planCall(fixture, OWN_PLAN, "legacy-carrier-complete", await planTokenOf(fixture, OWN_PLAN), {
      kind: "complete", evidence: completionEvidence(context, sourceSha),
    } as CoordinationOperation);
    // Rewrite ONLY the stored member name: the row is then exactly what a
    // pre-rename completion left behind, and every read path must still serve it.
    withRaw(context, (db) => {
      const row = db.prepare("select coordination_json from execution_plans where workflow_id = ? and plan_id = ?").get(WORKFLOW_ID, OWN_PLAN) as { coordination_json: string };
      const coordination = JSON.parse(row.coordination_json) as { completion: Record<string, unknown> };
      coordination.completion.qa = coordination.completion.acceptance;
      delete coordination.completion.acceptance;
      db.prepare("update execution_plans set coordination_json = ? where workflow_id = ? and plan_id = ?").run(JSON.stringify(coordination), WORKFLOW_ID, OWN_PLAN);
    });
    const read = await readExecutionPlan(domainContext(context, fixture.coordinatorCaller), fixture.coordinator, OWN_PLAN);
    expect(read.data.plan.status).toBe("Done");
    expect(read.data.coordination?.completion).toMatchObject({ qa: { gate: "pm-acceptance", decision: "pass" } });
    // The row validator itself accepts it (the read above would otherwise refuse).
    const state = await readExecutionState(context);
    expect(state.data.workflows.find((workflow) => workflow.state.id === WORKFLOW_ID)?.plans
      .find((plan) => plan.plan.id === OWN_PLAN)?.plan.status).toBe("Done");
  }, 30000);

  test("a stored completion carrying both acceptance and qa is refused as malformed", async () => {
    const fixture = await realStandaloneFixture("dual-carrier-row");
    const { context, sourceSha } = fixture;
    await preparePlan(fixture, OWN_PLAN, "dual-carrier-source", { worktreePath: fixture.worktree, workingBranch: `feature/${OWN_PLAN}` });
    await progressPlan(fixture, OWN_PLAN, "dual-carrier-progress", "InProgress");
    await planCall(fixture, OWN_PLAN, "dual-carrier-complete", await planTokenOf(fixture, OWN_PLAN), {
      kind: "complete", evidence: completionEvidence(context, sourceSha),
    } as CoordinationOperation);
    // Two acceptance members are a malformed record, never a merge: the legacy
    // key is acknowledged only when it stands alone.
    withRaw(context, (db) => {
      const row = db.prepare("select coordination_json from execution_plans where workflow_id = ? and plan_id = ?").get(WORKFLOW_ID, OWN_PLAN) as { coordination_json: string };
      const coordination = JSON.parse(row.coordination_json) as { completion: Record<string, unknown> };
      coordination.completion.qa = coordination.completion.acceptance;
      db.prepare("update execution_plans set coordination_json = ? where workflow_id = ? and plan_id = ?").run(JSON.stringify(coordination), WORKFLOW_ID, OWN_PLAN);
    });
    const refused = await refusalOf(() => readExecutionPlan(domainContext(context, fixture.coordinatorCaller), fixture.coordinator, OWN_PLAN));
    expect(refused.code).toBe("store.corrupt");
    expect(refused.message).toContain("coordination.row.completion-field");
    expect(refused.message).toContain(".completion.acceptance must record passing acceptance evidence");
  }, 30000);

  test("a completion submitted with only the retired qa member is refused, naming acceptance", async () => {
    const fixture = await realStandaloneFixture("qa-only-refused");
    const { context, sourceSha } = fixture;
    await preparePlan(fixture, OWN_PLAN, "qa-only-source", { worktreePath: fixture.worktree, workingBranch: `feature/${OWN_PLAN}` });
    await progressPlan(fixture, OWN_PLAN, "qa-only-progress", "InProgress");
    const good = completionEvidence(context, sourceSha);
    const { acceptance, ...withoutAcceptance } = good;
    const refused = await refusalOf(async () => planCall(fixture, OWN_PLAN, "qa-only-complete", await planTokenOf(fixture, OWN_PLAN), {
      kind: "complete", evidence: { ...withoutAcceptance, qa: acceptance },
    } as unknown as CoordinationOperation));
    expect(refused.code).toBe("coordination.invalid-input");
    expect(refused.message).toContain("acceptance");
    expect(refused.message).toContain("plan done");
  }, 30000);

  test("Todo, InProgress and InReview rows complete directly while Blocked stays refused", async () => {
    const todo = await realStandaloneFixture("complete-status-todo");
    await preparePlan(todo, OWN_PLAN, "prepare-todo", {
      worktreePath: todo.worktree,
      workingBranch: `feature/${OWN_PLAN}`,
    });
    const todoEvidence = completionEvidence(todo.context, todo.sourceSha);
    const todoCompleted = await planCall(todo, OWN_PLAN, "complete-todo", await planTokenOf(todo, OWN_PLAN), {
      kind: "complete",
      evidence: todoEvidence,
    } as CoordinationOperation);
    expect(todoCompleted.data.plan.status).toBe("Done");
    expect(todoCompleted.recovery?.warnings).toEqual([]);

    const blocked = await realStandaloneFixture("complete-status-blocked");
    await preparePlan(blocked, OWN_PLAN, "prepare-blocked", {
      worktreePath: blocked.worktree,
      workingBranch: `feature/${OWN_PLAN}`,
    });
    await progressPlan(blocked, OWN_PLAN, "progress-window-blocked", "Blocked");
    const blockedEvidence = completionEvidence(blocked.context, blocked.sourceSha);
    const blockedToken = await planTokenOf(blocked, OWN_PLAN);
    const beforeBlocked = footprint(blocked.context);
    const blockedRefusal = await refusalOf(() =>
      planCall(blocked, OWN_PLAN, "complete-blocked", blockedToken, { kind: "complete", evidence: blockedEvidence } as CoordinationOperation),
    );
    expect(blockedRefusal.code).toBe("coordination.plan-status");
    expect(footprint(blocked.context)).toEqual(beforeBlocked);

    const inProgress = await realStandaloneFixture("complete-status-inprogress");
    await preparePlan(inProgress, OWN_PLAN, "prepare-inprogress", {
      worktreePath: inProgress.worktree,
      workingBranch: `feature/${OWN_PLAN}`,
    });
    await progressPlan(inProgress, OWN_PLAN, "progress-window-start", "InProgress");
    const inProgressCompleted = await planCall(inProgress, OWN_PLAN, "complete-inprogress", await planTokenOf(inProgress, OWN_PLAN), {
      kind: "complete",
      evidence: completionEvidence(inProgress.context, inProgress.sourceSha),
    } as CoordinationOperation);
    expect(inProgressCompleted.replayed).toBe(false);
    expect(inProgressCompleted.data.plan.status).toBe("Done");
    expect(inProgressCompleted.data.coordination?.completion?.completed_at).toBeTypeOf("string");

    const inReview = await realStandaloneFixture("complete-status-inreview");
    await preparePlan(inReview, OWN_PLAN, "prepare-inreview", {
      worktreePath: inReview.worktree,
      workingBranch: `feature/${OWN_PLAN}`,
    });
    await progressPlan(inReview, OWN_PLAN, "progress-inreview-start", "InProgress");
    await progressPlan(inReview, OWN_PLAN, "progress-inreview", "InReview");
    const inReviewCompleted = await planCall(inReview, OWN_PLAN, "complete-inreview", await planTokenOf(inReview, OWN_PLAN), {
      kind: "complete",
      evidence: completionEvidence(inReview.context, inReview.sourceSha),
    } as CoordinationOperation);
    expect(inReviewCompleted.data.plan.status).toBe("Done");
  }, 120000);

  test("a missing completion report file warns and completes without hashing it", async () => {
    const fixture = await realStandaloneFixture("complete-missing-file");
    const { context, sourceSha } = fixture;
    await preparePlan(fixture, OWN_PLAN, "prepare-missing-file", {
      worktreePath: fixture.worktree,
      workingBranch: `feature/${OWN_PLAN}`,
    });
    await progressPlan(fixture, OWN_PLAN, "progress-missing-file", "InProgress");
    const good = completionEvidence(context, sourceSha);
    rmSync(good.qc.reports[0]);
    const completed = await planCall(fixture, OWN_PLAN, "complete-missing-file", await planTokenOf(fixture, OWN_PLAN), {
      kind: "complete",
      evidence: good,
    } as CoordinationOperation);
    expect(completed.data.plan.status).toBe("Done");
    const advisory = completed.recovery?.warnings.find((warning) => warning.code === "completion.evidence-advisory");
    expect(advisory?.path).toBe(good.qc.reports[0]);
    expect(advisory?.message).toContain("qc.reports[0]");
    const completion = completed.data.coordination?.completion;
    expect(completion?.qc.reports.map((report) => report.path)).toEqual([good.qc.reports[1]]);
    expect(completion?.acceptance.report?.path).toBe(good.acceptance.report);
  }, 30000);

  test("completion evidence outside the plan area stays a hard refusal", async () => {
    const fixture = await realStandaloneFixture("complete-path-outside");
    const { context, sourceSha } = fixture;
    await preparePlan(fixture, OWN_PLAN, "prepare-outside", {
      worktreePath: fixture.worktree,
      workingBranch: `feature/${OWN_PLAN}`,
    });
    await progressPlan(fixture, OWN_PLAN, "progress-outside", "InProgress");
    const outside = join(dirname(context.harnessDir), "outside-qc.md");
    writeFileSync(outside, "# outside evidence\n");
    const good = completionEvidence(context, sourceSha);
    const before = footprint(context);
    const refusal = await refusalOf(async () =>
      planCall(fixture, OWN_PLAN, "complete-outside", await planTokenOf(fixture, OWN_PLAN), {
        kind: "complete",
        evidence: { ...good, qc: { ...good.qc, reports: [outside] } },
      } as CoordinationOperation),
    );
    expect(refusal.code).toBe("coordination.path-mismatch");
    expect(footprint(context)).toEqual(before);
  }, 30000);

  test("an iteration row requires the delivery result and names the missing fact", async () => {
    const fixture = await realIterationFixture("complete-integration-required");
    const { context, sourceSha } = fixture;
    await preparePlan(fixture, OWN_PLAN, "prepare-complete", {
      worktreePath: join(context.harnessDir, "worktrees", OWN_PLAN),
      workingBranch: `feature/${OWN_PLAN}`,
    });
    await progressPlan(fixture, OWN_PLAN, "progress-start", "InProgress");
    await progressPlan(fixture, OWN_PLAN, "progress-review", "InReview");
    const before = footprint(context);
    const evidence = completionEvidence(context, sourceSha);

    // Otherwise-valid evidence, only the integration pair omitted: the refusal
    // names the missing integration fact, and nothing is written.
    const missingToken = await planTokenOf(fixture, OWN_PLAN);
    const missing = await refusalOf(() =>
      planCall(fixture, OWN_PLAN, "complete-no-integration", missingToken, {
        kind: "complete",
        evidence,
      } as CoordinationOperation),
    );
    expect(missing.code).toBe("coordination.invalid-input");
    expect(missing.details?.missing).toBe("delivery");
    expect(footprint(context)).toEqual(before);
  });

  test("the iteration route completes on the real serial merge, releases an owned claim, and replays byte-stably", async () => {
    const fixture = await realIterationFixture("complete-integration-success");
    const { context, sourceSha, baseSha, deliveryRef } = fixture;
    await preparePlan(fixture, OWN_PLAN, "prepare-int", {
      worktreePath: join(context.harnessDir, "worktrees", OWN_PLAN),
      workingBranch: `feature/${OWN_PLAN}`,
    });
    await progressPlan(fixture, OWN_PLAN, "progress-int-start", "InProgress");
    const resultSha = mergeInto(fixture.integrationPath, sourceSha, "Merge plan-a");
    publishLayerRef(dirname(context.harnessDir), deliveryRef, resultSha);
    // Insert THIS attempt's own merge claim directly (the DB route has no
    // claim verb): completing must release it with the completion write.
    withRaw(context, (db) => {
      db.prepare(
        "insert into execution_integration_leases(workflow_id, revision, owner_epoch, lease_json) values (?, 1, ?, ?)",
      ).run(
        WORKFLOW_ID,
        fixture.epoch,
        JSON.stringify({
          holder: COORDINATOR_ID,
          claimed_at: TS,
          plan_id: OWN_PLAN,
          source_branch: `feature/${OWN_PLAN}`,
          target_branch: "main",
          status: "held",
        }),
      );
    });
    const evidence = completionEvidence(context, sourceSha);
    const completeToken = await planTokenOf(fixture, OWN_PLAN);
    const before = footprint(context);
    const receipt = await planCall(fixture, OWN_PLAN, "complete-int", completeToken, {
      kind: "complete",
      evidence,
      delivery: { base_sha: baseSha, result_sha: resultSha, layer_ref: deliveryRef },
    } as CoordinationOperation);
    expect(receipt.replayed).toBe(false);
    expect(receipt.data.plan.status).toBe("Done");
    const completion = receipt.data.coordination?.completion;
    expect(completion).toMatchObject({ source_branch: `feature/${OWN_PLAN}`, source_sha: sourceSha });
    expect(completion?.delivery).toEqual({ base_sha: baseSha, result_sha: resultSha, layer_ref: deliveryRef });
    expect(completion?.completed_by).toBe(COORDINATOR_ID);
    // The attempt's own claim is released by the same write.
    const [leaseRow] = rows(context, `select lease_json from execution_integration_leases where workflow_id = '${WORKFLOW_ID}'`);
    expect(JSON.parse(String(leaseRow!.lease_json))).toMatchObject({ status: "released", released_by: COORDINATOR_ID });
    expect(footprint(context)).toEqual({
      ...before,
      store_revision: (before.store_revision as number) + 1,
      own_plan_revision: (before.own_plan_revision as number) + 1,
      operations: (before.operations as number) + 1,
    });

    const conflictingToken = await planTokenOf(fixture, OWN_PLAN);
    const conflicting = await refusalOf(() => planCall(fixture, OWN_PLAN, "complete-int", conflictingToken, {
      kind: "complete",
      evidence,
      delivery: { base_sha: baseSha, result_sha: resultSha, layer_ref: `iteration-stack/${WORKFLOW_ID}/s2` },
    } as CoordinationOperation));
    expect(conflicting.code).toBe("execution.operation-conflict");

    // Replay: identical request, Git/evidence left intact on the first attempt
    // then made UNAVAILABLE. The recorded receipt is served byte-stably.
    rmSync(fixture.integrationPath, { recursive: true, force: true });
    const storedBefore = storedReplaySurface(context, OWN_PLAN);
    const replayToken = await planTokenOf(fixture, OWN_PLAN);
    const afterFirst = footprint(context);
    const replay = await planCall(fixture, OWN_PLAN, "complete-int", replayToken, {
      kind: "complete",
      evidence,
      delivery: { base_sha: baseSha, result_sha: resultSha, layer_ref: deliveryRef },
    } as CoordinationOperation);
    expect(replay.replayed).toBe(true);
    // Byte-stable across the whole storage surface: plan state, coordination,
    // workflow header, released lease and every operation receipt.
    expect(storedReplaySurface(context, OWN_PLAN)).toEqual(storedBefore);
    // The full returned receipt is the recorded one (the replay transport flag is
    // the only documented difference).
    expect({ ...replay, replayed: false }).toEqual(receipt);
    expect(footprint(context)).toEqual(afterFirst);
  }, 30000);

  test("the delivery proof refuses a missing/beside layer ref, reversed parents and a branch-attached worktree, and accepts the exact published merge", async () => {
    const fixture = await realIterationFixture("complete-delivery-refusals");
    const { context, sourceSha, baseSha, deliveryRef } = fixture;
    const repo = dirname(context.harnessDir);
    await preparePlan(fixture, OWN_PLAN, "prepare-delivery-refusals", {
      worktreePath: join(context.harnessDir, "worktrees", OWN_PLAN),
      workingBranch: `feature/${OWN_PLAN}`,
    });
    await progressPlan(fixture, OWN_PLAN, "progress-delivery-refusals", "InProgress");
    const resultSha = mergeInto(fixture.integrationPath, sourceSha, "Merge plan-a");
    const evidence = completionEvidence(context, sourceSha);
    const attempt = (operationId: string, delivery: { base_sha: string; result_sha: string; layer_ref: string }) =>
      refusalOf(async () => planCall(fixture, OWN_PLAN, operationId, await planTokenOf(fixture, OWN_PLAN), {
        kind: "complete", evidence, delivery,
      } as CoordinationOperation));
    const deliveredState = () => withRaw(context, (db) => ({
      workflow: db.prepare("select state_json from execution_workflows where workflow_id = ?").get(WORKFLOW_ID) as { state_json: string },
      plans: db.prepare("select plan_id, revision, state_json from execution_plans where workflow_id = ? order by plan_id").all(WORKFLOW_ID),
      leases: db.prepare("select * from execution_integration_leases where workflow_id = ?").all(WORKFLOW_ID),
    }));
    const before = footprint(context);
    const beforeDelivery = deliveredState();

    execFileSync("git", ["-C", repo, "update-ref", "-d", `refs/heads/${deliveryRef}`], { stdio: ["ignore", "ignore", "ignore"] });
    const missing = await attempt("complete-delivery-missing", { base_sha: baseSha, result_sha: resultSha, layer_ref: deliveryRef });
    expect(missing.code).toBe("coordination.delivery-diverged");
    expect(missing.message).toContain("does not exist as a local ref");

    execFileSync("git", ["-C", repo, "update-ref", `refs/tags/${deliveryRef}`, resultSha], { stdio: ["ignore", "ignore", "ignore"] });
    const tagOnly = await attempt("complete-delivery-tag-only", { base_sha: baseSha, result_sha: resultSha, layer_ref: deliveryRef });
    expect(tagOnly.code).toBe("coordination.delivery-diverged");
    expect(tagOnly.message).toContain("does not exist as a local ref");
    execFileSync("git", ["-C", repo, "update-ref", "-d", `refs/tags/${deliveryRef}`], { stdio: ["ignore", "ignore", "ignore"] });

    publishLayerRef(repo, deliveryRef, baseSha);
    const beside = await attempt("complete-delivery-beside", { base_sha: baseSha, result_sha: resultSha, layer_ref: deliveryRef });
    expect(beside.code).toBe("coordination.delivery-diverged");
    expect(beside.message).toContain("resolves to");

    const reversed = execFileSync("git", ["-C", fixture.integrationPath, "-c", "user.email=t@t", "-c", "user.name=t", "commit-tree", `${resultSha}^{tree}`, "-p", sourceSha, "-p", baseSha, "-m", "reversed parents"], { encoding: "utf8" }).trim();
    publishLayerRef(repo, deliveryRef, reversed);
    execFileSync("git", ["-C", fixture.integrationPath, "checkout", "-q", "--detach", reversed], { stdio: ["ignore", "ignore", "ignore"] });
    const reversedRefusal = await attempt("complete-delivery-reversed", { base_sha: baseSha, result_sha: reversed, layer_ref: deliveryRef });
    expect(reversedRefusal.code).toBe("coordination.delivery-diverged");
    expect(reversedRefusal.message).toContain("exact two-parent merge");

    publishLayerRef(repo, deliveryRef, resultSha);
    execFileSync("git", ["-C", fixture.integrationPath, "checkout", "-q", "--detach", resultSha], { stdio: ["ignore", "ignore", "ignore"] });
    execFileSync("git", ["-C", fixture.integrationPath, "checkout", "-q", "-b", "feature/attached"], { stdio: ["ignore", "ignore", "ignore"] });
    const attached = await attempt("complete-delivery-attached", { base_sha: baseSha, result_sha: resultSha, layer_ref: deliveryRef });
    expect(attached.code).toBe("coordination.delivery-diverged");
    expect(attached.message).toContain("never branch-attached");
    execFileSync("git", ["-C", fixture.integrationPath, "checkout", "-q", "--detach", resultSha], { stdio: ["ignore", "ignore", "ignore"] });

    expect(footprint(context)).toEqual(before);
    expect(deliveredState()).toEqual(beforeDelivery);

    const completed = await planCall(fixture, OWN_PLAN, "complete-delivery-exact", await planTokenOf(fixture, OWN_PLAN), {
      kind: "complete", evidence,
      delivery: { base_sha: baseSha, result_sha: resultSha, layer_ref: `refs/heads/${deliveryRef}` },
    } as CoordinationOperation);
    expect(completed.data.coordination?.completion?.delivery).toEqual({
      base_sha: baseSha, result_sha: resultSha, layer_ref: deliveryRef,
    });
    const state = await readExecutionState(context);
    expect(state.data.workflows[0]!.state.delivery).toEqual({ base_sha: baseSha, head_ref: deliveryRef, head_sha: resultSha });
  }, 30000);

  test("a later layer must build on the accepted delivery result, and a head ref moved in the gap refuses", async () => {
    const fixture = await realIterationFixture("complete-delivery-line");
    const { context, sourceSha, deliveryRef } = fixture;
    const repo = dirname(context.harnessDir);
    await preparePlan(fixture, OWN_PLAN, "prepare-delivery-line", {
      worktreePath: join(context.harnessDir, "worktrees", OWN_PLAN),
      workingBranch: `feature/${OWN_PLAN}`,
    });
    await progressPlan(fixture, OWN_PLAN, "progress-delivery-line", "InProgress");
    execFileSync("git", ["-C", repo, "-c", "user.email=t@t", "-c", "user.name=t", "commit", "-q", "--allow-empty", "-m", "line moved"], { stdio: ["ignore", "ignore", "ignore"] });
    const accepted = execFileSync("git", ["-C", repo, "rev-parse", "HEAD"], { encoding: "utf8" }).trim();
    const previousRef = `iteration-stack/${WORKFLOW_ID}/previous`;
    publishLayerRef(repo, previousRef, accepted);
    withRaw(context, (db) => {
      db.prepare("update execution_workflows set state_json = json_set(state_json, '$.delivery', json_object('head_ref', ?, 'head_sha', ?)) where workflow_id = ?")
        .run(previousRef, accepted, WORKFLOW_ID);
    });
    const resultSha = mergeInto(fixture.integrationPath, sourceSha, "Merge plan-a");
    publishLayerRef(repo, deliveryRef, resultSha);
    const evidence = completionEvidence(context, sourceSha);
    const before = footprint(context);
    const sideTree = execFileSync("git", ["-C", repo, "rev-parse", `${accepted}^{tree}`], { encoding: "utf8" }).trim();
    const sideBase = execFileSync("git", ["-C", repo, "-c", "user.email=t@t", "-c", "user.name=t", "commit-tree", sideTree, "-p", accepted, "-m", "side work"], { encoding: "utf8" }).trim();
    execFileSync("git", ["-C", fixture.integrationPath, "checkout", "-q", "--detach", sideBase], { stdio: ["ignore", "ignore", "ignore"] });
    const sideResult = mergeInto(fixture.integrationPath, sourceSha, "Merge plan-a beside the line");
    publishLayerRef(repo, deliveryRef, sideResult);
    const besideToken = await planTokenOf(fixture, OWN_PLAN);
    const beside = await refusalOf(() => planCall(fixture, OWN_PLAN, "complete-delivery-beside-line", besideToken, {
      kind: "complete", evidence,
      delivery: { base_sha: sideBase, result_sha: sideResult, layer_ref: deliveryRef },
    } as CoordinationOperation));
    expect(beside.code).toBe("coordination.delivery-diverged");
    expect(beside.message).toContain("is not the current delivery tip");
    expect(footprint(context)).toEqual(before);

    withRaw(context, (db) => {
      db.prepare("update execution_workflows set state_json = json_set(state_json, '$.delivery.base_sha', ?) where workflow_id = ?")
        .run(accepted, WORKFLOW_ID);
    });
    execFileSync("git", ["-C", fixture.integrationPath, "checkout", "-q", "--detach", accepted], { stdio: ["ignore", "ignore", "ignore"] });
    const basedResult = mergeInto(fixture.integrationPath, sourceSha, "Merge plan-a onto the line");
    publishLayerRef(repo, deliveryRef, basedResult);
    const orphanTree = execFileSync("git", ["-C", repo, "rev-parse", "HEAD^{tree}"], { encoding: "utf8" }).trim();
    const orphan = execFileSync("git", ["-C", repo, "-c", "user.email=t@t", "-c", "user.name=t", "commit-tree", orphanTree, "-m", "unrelated root"], { encoding: "utf8" }).trim();
    setCompleteWitnessGapForTest(() => {
      publishLayerRef(repo, previousRef, orphan);
    });
    try {
      const movedToken = await planTokenOf(fixture, OWN_PLAN);
      const moved = await refusalOf(() => planCall(fixture, OWN_PLAN, "complete-delivery-moved", movedToken, {
        kind: "complete", evidence,
        delivery: { base_sha: accepted, result_sha: basedResult, layer_ref: deliveryRef },
      } as CoordinationOperation));
      expect(moved.code).toBe("coordination.delivery-diverged");
      expect(moved.message).toContain("no longer contains the accepted result");
    } finally {
      setCompleteWitnessGapForTest(undefined);
    }
    expect(footprint(context)).toEqual(before);
  }, 30000);

  test("a later layer starting at the forward compound tip preserves that work", async () => {
    const fixture = await realIterationFixture("complete-delivery-forward");
    const { context, sourceSha, baseSha, deliveryRef } = fixture;
    const repo = dirname(context.harnessDir);
    await preparePlan(fixture, OWN_PLAN, "prepare-delivery-forward", {
      worktreePath: join(context.harnessDir, "worktrees", OWN_PLAN),
      workingBranch: `feature/${OWN_PLAN}`,
    });
    await progressPlan(fixture, OWN_PLAN, "progress-delivery-forward", "InProgress");
    const previousRef = `iteration-stack/${WORKFLOW_ID}/previous`;
    publishLayerRef(repo, previousRef, baseSha);
    withRaw(context, (db) => {
      db.prepare("update execution_workflows set state_json = json_set(state_json, '$.delivery', json_object('head_ref', ?, 'head_sha', ?)) where workflow_id = ?")
        .run(previousRef, baseSha, WORKFLOW_ID);
    });
    writeFileSync(join(fixture.integrationPath, "compound.txt"), "compound work\n");
    execFileSync("git", ["-C", fixture.integrationPath, "add", "-A"], { stdio: ["ignore", "ignore", "ignore"] });
    execFileSync("git", ["-C", fixture.integrationPath, "-c", "user.email=t@t", "-c", "user.name=t", "commit", "-q", "-m", "compound"], { stdio: ["ignore", "ignore", "ignore"] });
    const compound = execFileSync("git", ["-C", fixture.integrationPath, "rev-parse", "HEAD"], { encoding: "utf8" }).trim();
    publishLayerRef(repo, previousRef, compound);
    const resultSha = mergeInto(fixture.integrationPath, sourceSha, "Merge plan-a at the compound tip");
    publishLayerRef(repo, deliveryRef, resultSha);

    const completed = await planCall(fixture, OWN_PLAN, "complete-delivery-forward", await planTokenOf(fixture, OWN_PLAN), {
      kind: "complete",
      evidence: completionEvidence(context, sourceSha),
      delivery: { base_sha: compound, result_sha: resultSha, layer_ref: deliveryRef },
    } as CoordinationOperation);
    expect(completed.data.coordination?.completion?.delivery).toEqual({
      base_sha: compound, result_sha: resultSha, layer_ref: deliveryRef,
    });
    const state = await readExecutionState(context);
    expect(state.data.workflows[0]!.state.delivery).toMatchObject({ head_ref: deliveryRef, head_sha: resultSha });
  }, 30000);

  test("the standalone development route completes on the real source checkout, refuses an integration input and replays after the checkout is gone", async () => {
    const fixture = await realStandaloneFixture("complete-standalone-success");
    const { context, sourceSha } = fixture;
    await preparePlan(fixture, OWN_PLAN, "prepare-sa", {
      worktreePath: fixture.worktree,
      workingBranch: `feature/${OWN_PLAN}`,
    });
    await progressPlan(fixture, OWN_PLAN, "progress-sa-start", "InProgress");
    const evidence = completionEvidence(context, sourceSha);
    const before = footprint(context);
    const contaminatedToken = await planTokenOf(fixture, OWN_PLAN);
    const contaminated = await refusalOf(() =>
      planCall(fixture, OWN_PLAN, "complete-sa-contaminated", contaminatedToken, {
        kind: "complete",
        evidence,
        delivery: { base_sha: sourceSha, result_sha: sourceSha, layer_ref: `iteration-stack/${WORKFLOW_ID}/s1` },
      } as CoordinationOperation),
    );
    expect(contaminated.code).toBe("coordination.invalid-transition");
    expect(footprint(context)).toEqual(before);

    const receipt = await planCall(fixture, OWN_PLAN, "complete-sa", await planTokenOf(fixture, OWN_PLAN), {
      kind: "complete",
      evidence,
    } as CoordinationOperation);
    expect(receipt.data.plan.status).toBe("Done");
    expect(receipt.data.coordination?.completion?.integration).toBeUndefined();
    expect(receipt.data.coordination?.completion?.source_sha).toBe(sourceSha);

    // The development replay is a recorded-receipt read even after the source
    // checkout is removed: no Git is re-run.
    const storedBefore = storedReplaySurface(context, OWN_PLAN);
    const footprintBefore = footprint(context);
    rmSync(fixture.worktree, { recursive: true, force: true });
    const replay = await planCall(fixture, OWN_PLAN, "complete-sa", await planTokenOf(fixture, OWN_PLAN), {
      kind: "complete",
      evidence,
    } as CoordinationOperation);
    expect(replay.replayed).toBe(true);
    expect(storedReplaySurface(context, OWN_PLAN)).toEqual(storedBefore);
    expect(footprint(context)).toEqual(footprintBefore);
    expect({ ...replay, replayed: false }).toEqual(receipt);
  }, 30000);

  test("the report-only route completes on its registered completion policy with no source Git or fulfilment record", async () => {
    const fixture = await realStandaloneFixture("complete-report-only", "verification/report-only");
    const { context } = fixture;
    await preparePlan(fixture, OWN_PLAN, "prepare-ro", undefined);
    await progressPlan(fixture, OWN_PLAN, "progress-ro", "InProgress");
    // Remove the source checkout: the report-only route must consult no Git at
    // all, and its completion must carry null source facts.
    rmSync(fixture.worktree, { recursive: true, force: true });
    const evidence = reportOnlyEvidence(context);
    const before = footprint(context);
    const contaminatedToken = await planTokenOf(fixture, OWN_PLAN);
    const contaminated = await refusalOf(() =>
      planCall(fixture, OWN_PLAN, "complete-ro-contaminated", contaminatedToken, {
        kind: "complete",
        evidence,
        delivery: { base_sha: "a".repeat(40), result_sha: "b".repeat(40), layer_ref: `iteration-stack/${WORKFLOW_ID}/s1` },
      } as CoordinationOperation),
    );
    expect(contaminated.code).toBe("coordination.invalid-transition");
    expect(footprint(context)).toEqual(before);

    const receipt = await planCall(fixture, OWN_PLAN, "complete-ro", await planTokenOf(fixture, OWN_PLAN), {
      kind: "complete",
      evidence,
    } as CoordinationOperation);
    expect(receipt.data.plan.status).toBe("Done");
    const completion = receipt.data.coordination?.completion;
    // Every source field is null on this route: no Git is consulted or invented.
    expect(completion).toMatchObject({
      source_branch: null,
      source_sha: null,
      worktree_path: null,
      review_base: null,
      review_head: null,
    });
    expect(completion?.integration).toBeUndefined();

    // Replay is byte-stable on the same evidence: no fulfilment payload exists
    // to consume, remove or re-read.
    const storedAfter = storedReplaySurface(context, OWN_PLAN);
    const footprintAfter = footprint(context);
    const replay = await planCall(fixture, OWN_PLAN, "complete-ro", await planTokenOf(fixture, OWN_PLAN), {
      kind: "complete",
      evidence,
    } as CoordinationOperation);
    expect(replay.replayed).toBe(true);
    expect(storedReplaySurface(context, OWN_PLAN)).toEqual(storedAfter);
    expect(footprint(context)).toEqual(footprintAfter);
    expect({ ...replay, replayed: false }).toEqual(receipt);
  }, 30000);

  test("a source checkout advanced between the proof and the commit refuses with no DB mutation", async () => {
    const fixture = await realStandaloneFixture("complete-witness-gap");
    const { context, sourceSha } = fixture;
    await preparePlan(fixture, OWN_PLAN, "prepare-witness", {
      worktreePath: fixture.worktree,
      workingBranch: `feature/${OWN_PLAN}`,
    });
    await progressPlan(fixture, OWN_PLAN, "progress-witness-start", "InProgress");
    const evidence = completionEvidence(context, sourceSha);
    const before = footprint(context);
    let seamRan = false;
    // The seam runs after the precheck witnesses and before the commit: advancing
    // the real checkout there must make the re-witnessed Git proof refuse.
    setCompleteWitnessGapForTest(() => {
      seamRan = true;
      commit(fixture.worktree, "late.txt", "late\n", "chore: late");
    });
    try {
      const witnessToken = await planTokenOf(fixture, OWN_PLAN);
      const refusal = await refusalOf(() =>
        planCall(fixture, OWN_PLAN, "complete-witness", witnessToken, { kind: "complete", evidence } as CoordinationOperation),
      );
      expect(seamRan).toBe(true);
      expect(refusal.code).toBe("coordination.git-proof");
      expect(footprint(context)).toEqual(before);
      expect(planRow(context, OWN_PLAN).status).toBe("InProgress");
    } finally {
      setCompleteWitnessGapForTest(undefined);
    }
  }, 30000);

  test("a recorded branch that differs from the registered delivery source names both values in details and both repairs in the message", async () => {
    // The issue-#499 mistake: the workflow registered `main` as its delivery
    // source while the row records its real feature branch.
    const fixture = await realStandaloneFixture("complete-anchor-mismatch", "development", "main");
    const { context, sourceSha } = fixture;
    await preparePlan(fixture, OWN_PLAN, "prepare-mismatch", {
      worktreePath: fixture.worktree,
      workingBranch: `feature/${OWN_PLAN}`,
    });
    await progressPlan(fixture, OWN_PLAN, "progress-mismatch", "InProgress");
    const evidence = completionEvidence(context, sourceSha);
    const before = footprint(context);
    const token = await planTokenOf(fixture, OWN_PLAN);
    const refusal = await refusalOf(() =>
      planCall(fixture, OWN_PLAN, "complete-mismatch", token, { kind: "complete", evidence } as CoordinationOperation),
    );
    expect(refusal.code).toBe("coordination.scope-mismatch");
    // The refusal names the two values through `details`; the message cannot interpolate
    // them, because a message that interpolates them while advertising a command is
    // exactly what the help-reachability lint refuses (Rule #341 class 4).
    expect(refusal.details).toMatchObject({ expected: "main", actual: `feature/${OWN_PLAN}` });
    expect(refusal.message).toContain("mstar workflow config --workflow <workflow-id> --branch-work <branch> --reason <text>");
    expect(refusal.message).toContain("mstar plan prepare");
    expect(refusal.message).toContain("mstar plan status");
    expect(footprint(context)).toEqual(before);
  }, 30000);

});

/* ------------------------------------------------------------------------ *
 * §3.1 concurrency and catalog facts
 * ------------------------------------------------------------------------ */

describe("execution-concurrency: §3.1 concurrent plan operations", () => {
  test("two plans mutated at once are both retained, and a conflicting write needs an explicit reread", async () => {
    const fixture = await seededWorkflow("concurrency-two-plans");
    const { context, coordinator, coordinatorCaller } = fixture;
    const settled = await Promise.allSettled([
      mutateExecutionPlan(domainContext(context, coordinatorCaller), {
        operationId: "concurrent-own",
        session: coordinator,
        expected: await planTokenOf(fixture, OWN_PLAN),
        planId: OWN_PLAN,
        operation: { kind: "prepare" },
      }),
      mutateExecutionPlan(domainContext(context, coordinatorCaller), {
        operationId: "concurrent-peer",
        session: coordinator,
        expected: await planTokenOf(fixture, PEER_PLAN),
        planId: PEER_PLAN,
        operation: { kind: "prepare" },
      }),
    ]);
    expect(settled.filter((result) => result.status === "fulfilled")).toHaveLength(2);
    const state = await readExecutionState(context);
    const [workflow] = state.data.workflows;
    expect(workflow.plans.map((plan) => plan.coordination?.prepared).filter(Boolean)).toHaveLength(2);
  });

  /**
   * The competing-write case the ceremony row closes on: two writers address the
   * SAME row with the SAME token, so whichever transaction commits first is the
   * only one whose token was still the row's CAS. Transactional refusals leave no
   * receipt row, so this behavior — not any receipt count — is what proves it.
   */
  test("two writers on the same plan token commit exactly once and refuse the other with the superseded CAS", async () => {
    const fixture = await seededWorkflow("concurrency-same-token");
    const { context } = fixture;
    const before = footprint(context);
    const token = await planTokenOf(fixture, OWN_PLAN);
    // Distinct operation ids and distinct payloads: neither call can be served as
    // the other's replay, so both genuinely attempt the row.
    const writers = [
      { operationId: "same-token-a", workingBranch: "feature/concurrency-a" },
      { operationId: "same-token-b", workingBranch: "feature/concurrency-b" },
    ];
    const settled = await Promise.allSettled(
      writers.map((writer) =>
        planCall(fixture, OWN_PLAN, writer.operationId, token, {
          kind: "prepare",
          config: { workingBranch: writer.workingBranch },
        } as CoordinationOperation),
      ),
    );

    const winner = settled.findIndex((result) => result.status === "fulfilled");
    const refusals = settled.filter((result) => result.status === "rejected");
    expect(settled.filter((result) => result.status === "fulfilled")).toHaveLength(1);
    expect(refusals).toHaveLength(1);
    // The existing conflict code, not the wording of its message.
    expect((refusals[0] as PromiseRejectedResult).reason).toMatchObject({ code: "execution.stale-token" });

    // Exactly one write landed: one revision advance, one receipt, one recorded config.
    const after = footprint(context);
    expect(after.own_plan_revision).toBe((before.own_plan_revision as number) + 1);
    expect(after.operations).toBe((before.operations as number) + 1);
    expect((planRow(context, OWN_PLAN).metadata as Record<string, unknown>).working_branch).toBe(
      writers[winner]!.workingBranch,
    );
  });

});

/* ------------------------------------------------------------------------ *
 * Strict evidence scalars — a non-scalar QC/QA field is refused, never admitted
 * ------------------------------------------------------------------------ */

describe("execution-evidence-scalars: strict enum/field admission", () => {
  test("a non-scalar qc.decision, an array acceptance.gate and an unknown nested qc key refuse without mutation", async () => {
    const fixture = await realStandaloneFixture("evidence-strict-scalars");
    const { context, sourceSha } = fixture;
    await preparePlan(fixture, OWN_PLAN, "prepare-strict", {
      worktreePath: fixture.worktree,
      workingBranch: `feature/${OWN_PLAN}`,
    });
    await progressPlan(fixture, OWN_PLAN, "progress-strict", "InProgress");
    const good = completionEvidence(context, sourceSha);
    const before = footprint(context);

    // `["Approve"]` is not the scalar the enum admits: `String(array)` would
    // have accepted it, so the engine must compare the actual scalar.
    const arrayDecision = { ...good, qc: { ...good.qc, decision: ["Approve"] as unknown as "Approve" } };
    const decisionToken = await planTokenOf(fixture, OWN_PLAN);
    expect(
      await refusalOf(() =>
        planCall(fixture, OWN_PLAN, "complete-array-decision", decisionToken, {
          kind: "complete",
          evidence: arrayDecision,
        } as CoordinationOperation),
      ),
    ).toMatchObject({ code: "coordination.invalid-input" });
    expect(footprint(context)).toEqual(before);

    // An array acceptance gate is refused the same way.
    const arrayGate = { ...good, acceptance: { ...good.acceptance, gate: ["pm-acceptance"] as unknown as "pm-acceptance" } };
    const gateToken = await planTokenOf(fixture, OWN_PLAN);
    expect(
      await refusalOf(() =>
        planCall(fixture, OWN_PLAN, "complete-array-gate", gateToken, {
          kind: "complete",
          evidence: arrayGate,
        } as CoordinationOperation),
      ),
    ).toMatchObject({ code: "coordination.invalid-input" });
    expect(footprint(context)).toEqual(before);

    // An unknown nested QC key is refused by the exact-key rule.
    const extraKey = { ...good, qc: { ...good.qc, unexpected: "x" } };
    const extraToken = await planTokenOf(fixture, OWN_PLAN);
    expect(
      await refusalOf(() =>
        planCall(fixture, OWN_PLAN, "complete-extra-qc-key", extraToken, {
          kind: "complete",
          evidence: extraKey,
        } as CoordinationOperation),
      ),
    ).toMatchObject({ code: "coordination.forbidden-field", details: { unexpected: ["unexpected"] } });
    expect(footprint(context)).toEqual(before);

    // A non-array qc.reports is malformed input, not a missing report path.
    const malformedReports = { ...good, qc: { ...good.qc, reports: "not-an-array" as unknown as string[] } };
    const malformedToken = await planTokenOf(fixture, OWN_PLAN);
    expect(
      await refusalOf(() =>
        planCall(fixture, OWN_PLAN, "complete-malformed-reports", malformedToken, {
          kind: "complete",
          evidence: malformedReports,
        } as CoordinationOperation),
      ),
    ).toMatchObject({ code: "coordination.invalid-input" });
    expect(footprint(context)).toEqual(before);

    // The corrected ordinary evidence completes.
    const corrected = await planCall(fixture, OWN_PLAN, "complete-strict-ok", await planTokenOf(fixture, OWN_PLAN), {
      kind: "complete",
      evidence: good,
    } as CoordinationOperation);
    expect(corrected.data.plan.status).toBe("Done");
  }, 30000);
});

/* ------------------------------------------------------------------------ *
 * Issue authority — a capture and its link are one store write
 * ------------------------------------------------------------------------ */

describe("execution-issue-authority: the store is the capture authority", () => {
  test("a core capture and its plan provenance both land in the store", async () => {
    const fixture = await seededWorkflow("issue-authority-cross");
    const { context } = fixture;
    await preparePlan(fixture, OWN_PLAN, "prepare-issue", undefined);
    const captured = await captureIssue(context, finding({ occurrenceKey: "occ-direct" }), {
      operationId: "direct-capture",
      actor: "project-manager",
    });
    // The core capture records the issue; the plan link is a separate provenance
    // write that the scoped operation performs in its own transaction.
    await linkIssueToPlan(context, captured.issueId, OWN_PLAN);
    const detail = await getIssue(context, captured.issueId);
    expect(detail.provenance.some((entry) => entry.kind === "plan" && entry.target === OWN_PLAN)).toBe(true);
  });

  test("a residual capture links to the ADDRESSED ROW only, never a sibling row", async () => {
    const fixture = await seededWorkflow("issue-authority-row-bucket", { plans: [OWN_PLAN, PEER_PLAN] });
    const { context } = fixture;
    await preparePlan(fixture, OWN_PLAN, "prepare-bucket-own", undefined);
    await preparePlan(fixture, PEER_PLAN, "prepare-bucket-peer", undefined);

    const token = await planTokenOf(fixture, OWN_PLAN);
    await residualAddExecutionPlan(domainContext(context, fixture.coordinatorCaller), {
      operationId: "residual-bucket-own",
      session: fixture.coordinator,
      expected: token,
      planId: OWN_PLAN,
      operation: { kind: "residual-add", entries: [finding({ occurrenceKey: "occ-bucket" })] },
    });
    const [issue] = await linkedPlanIssues(context, OWN_PLAN);
    expect(issue).toBeDefined();
    const detail = await getIssue(context, issue!.id);
    expect(detail).not.toHaveProperty("projectId");
    expect(detail.provenance.some((entry) => entry.kind === "plan" && entry.target === OWN_PLAN)).toBe(true);
    expect(detail.provenance.some((entry) => entry.target === PEER_PLAN)).toBe(false);

    // Close that same issue through the ordinary residual-close, under its own
    // current revision and the row's current plan token; the provenance is retained.
    const closeToken = await planTokenOf(fixture, OWN_PLAN);
    const closed = await residualCloseExecutionPlan(domainContext(context, fixture.coordinatorCaller), {
      operationId: "residual-bucket-close",
      session: fixture.coordinator,
      expected: closeToken,
      planId: OWN_PLAN,
      operation: {
        kind: "residual-close",
        issueId: issue!.id,
        disposition: "resolved",
        evidence: { reason: "fixed", references: ["review/qc1.md"], alignmentRef: "qa/acceptance.md" },
        expectedIssueRevision: detail.revision,
      },
    });
    expect(closed.replayed).toBe(false);
    const after = await getIssue(context, issue!.id);
    expect(after.disposition).toBe("resolved");
    expect(after).not.toHaveProperty("projectId");
    expect(after.provenance.some((entry) => entry.kind === "plan" && entry.target === OWN_PLAN)).toBe(true);
  }, 30000);
});

/* ------------------------------------------------------------------------ *
 * Explicit addressing
 * ------------------------------------------------------------------------ */

describe("execution-plan-address: explicit addressing", () => {
  test("an operation with no planId refuses and names the plan it must address", async () => {
    const fixture = await seededWorkflow("address-required");
    const { context, coordinatorCaller, coordinator } = fixture;
    // The published intent type REQUIRES `planId`; a caller whose own layer has
    // not supplied one reaches the engine only through a runtime boundary, so
    // the deliberate omission is expressed as `unknown` and cast once here.
    const planless = {
      operationId: "no-plan",
      session: coordinator,
      operation: { kind: "prepare" },
    } as unknown as Parameters<typeof mutateExecutionPlan>[1];
    const refusal = await refusalOf(() => mutateExecutionPlan(domainContext(context, coordinatorCaller), planless));
    expect(refusal.code).toBe("coordination.invalid-input");
    expect(String(refusal.message)).toContain("plan");
  });

  test("a plan id that is not a row of the workflow is refused", async () => {
    const fixture = await seededWorkflow("address-missing-plan");
    const { context } = fixture;
    // The token for a non-existent row is read from state, which does not hold it.
    const state: ExecutionState = (await readExecutionState(context)).data;
    expect(state.workflows[0]!.planTokens["plan-absent"]).toBeUndefined();
    const refusal = await refusalOf(() =>
      readExecutionPlan(domainContext(context, fixture.coordinatorCaller), fixture.coordinator, "plan-absent"),
    );
    expect(refusal.code).toBe("coordination.plan-not-found");
  });
});

/* ------------------------------------------------------------------------ *
 * One coordinator session row per workflow
 * ------------------------------------------------------------------------ */

describe("execution-session-rows: one coordinator per workflow", () => {
  test("the bound coordinator's row is the only session the fixture creates", async () => {
    const fixture = await seededWorkflow("session-row-single");
    const sessions = rows(
      fixture.context,
      `select role, session_id, state from execution_sessions where workflow_id = '${WORKFLOW_ID}'`,
    );
    expect(sessions).toEqual([{ role: "coordinator", session_id: COORDINATOR_ID, state: "active" }]);
    expect(fixture.epoch).toBeGreaterThan(0);
  });
});
