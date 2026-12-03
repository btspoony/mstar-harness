/**
 * execution-registration.test.ts — proof for the ACTIVE registration route
 * (primary spec §7). Run with
 * `bun test packages/engine/src/execution-registration.test.ts`.
 *
 * Every case runs the REAL modules against a REAL `node:sqlite` store in a
 * per-test temporary control root: `commitExecutionRegistration` itself, the
 * creation writer it composes, the DB `prepare` transition and the stored rows.
 * No mock database and no fixture-written success.
 *
 * Acceptance criteria carried by these cases:
 *
 * - `registration-writes-execution-rows-only`: one transaction records the
 *   workflow/plan/input/registry rows and the committed receipt, creates no
 *   document-registry table, row, binding or revision, and writes NO JSON
 *   registration file.
 * - `registration-refuses-*`: a document proof, a reused operation id, a stale
 *   root token and a foreign workflow identity each refuse, and nothing is
 *   written.
 * - `registration-replays-*`: an exact retry is stable and writes nothing, also
 *   after the reviewed documents change or disappear (E06b/A05 — a committed
 *   operation id returns its recorded receipt instead of re-proving documents).
 * - Recovery-first registration (A02/A04/A26/A28): the sparse intent derives the
 *   plan row from the selected document, an iteration registered without a phase
 *   carries the derived Prepare, an authority epoch change is re-resolved
 *   instead of replayed stale, and an interruption converges on one
 *   registration.
 */
import { afterAll, beforeAll, describe, expect, spyOn, test } from "bun:test";
import { existsSync, mkdirSync, mkdtempSync, realpathSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import * as nodeOs from "node:os";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import {
  commitExecutionRegistration,
  registerShippedCatalogExecution,
} from "./execution-registration.js";
import {
  canonicalRegistrationIdentity,
  normalizeIterationPlanPaths,
  resolveRegistrationPlan,
  type RegistrationReceipt,
  type RegistrationRequest,
} from "./execution-registration-request.js";
import {
  executionRootTokenOf,
  readExecutionState,
  withExecutionTransaction,
  type ExecutionCaller,
  type ExecutionContext,
  type ExecutionToken,
} from "./execution-store.js";
import * as engineIndex from "./index.js";
import { initializeStore, openStore, type StoreContext } from "./store-db.js";
import { derivePlanRegistration, PREPARE_PHASE, type RegisterIterationWorkflowOptions, type RegisterPlanWorkflowOptions } from "./workflow.js";
import { planFrontMatter } from "./plan-frontmatter.test-support.js";

const ROOT = mkdtempSync(join(tmpdir(), "mstar-execution-registration-"));
const HOME = join(ROOT, "home");
let homeSpy: { mockRestore: () => void };
beforeAll(() => {
  mkdirSync(HOME, { recursive: true });
  homeSpy = spyOn(nodeOs, "homedir").mockImplementation(() => HOME);
});
afterAll(() => {
  homeSpy.mockRestore();
  rmSync(ROOT, { recursive: true, force: true });
});

const TS = "2026-09-21T00:00:00.000Z";
const WORKFLOW_ID = "wf-registration-1";
const WORKFLOW_ID_ALT = "wf-registration-2";
const PLAN_ID = "20260920-registration-plan";
const PLAN_TITLE = "Registration plan";
const COORDINATOR_ID = "host-registration-coordinator";

/* ------------------------------------------------------------------------ *
 * Fixtures
 * ------------------------------------------------------------------------ */

type Fixture = {
  /** The workspace root the store context resolves its control harness from. */
  workspace: string;
  /** The control harness itself (`.mstar`), where a real workspace keeps it. */
  harnessRoot: string;
  context: StoreContext;
  storeId: string;
  /** The root token the empty-execution initializer minted: this registration's CAS. */
  rootToken: ExecutionToken;
  caller: ExecutionCaller;
};

/** An ACTIVE, empty execution authority. */
async function activeFixture(label: string): Promise<Fixture> {
  const workspace = mkdtempSync(join(ROOT, `${label}-`));
  const harnessRoot = join(workspace, ".mstar");
  mkdirSync(harnessRoot, { recursive: true });
  const context: StoreContext = { harnessDir: harnessRoot };
  const store = await initializeStore(context);
  store.close();
  const initialized = await readExecutionState(context);
  return {
    workspace,
    harnessRoot,
    context,
    storeId: initialized.storeId,
    rootToken: initialized.token,
    caller: { sessionId: COORDINATOR_ID, role: "coordinator", workflowId: WORKFLOW_ID },
  };
}

/**
 * The plan document a reviewed registration selects: its `plan_id` header is
 * the identity authority the resolver proves, and its first heading is the
 * title authority the declared title must state.
 */
function writePlanDocument(harnessDir: string, planId: string, title: string): void {
  const file = join(harnessDir, "plans", `${planId}.md`);
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(file, planFrontMatter(planId, `# ${title}
`));
}

/**
 * The reviewed delivery compass a registration is proven against: the full
 * mstar-iteration §1.3 field set, declared for THIS iteration. Registration
 * refuses a pointer that names anything else, so every iteration fixture states
 * one.
 */
function writeReviewedCompass(harnessDir: string, iterationId: string, relativePath = "delivery-compass.md"): string {
  const file = join(harnessDir, relativePath);
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(
    file,
    "---\n" +
      `iteration_id: ${iterationId}\n` +
      "start_date: 2026-09-21\n" +
      "status: active\n" +
      "iteration_base_branch: main\n" +
      "target_branch: main\n" +
      "---\n\n" +
      `# ${iterationId}\n`,
  );
  return relativePath;
}

/** One plan registration request, exactly as a reviewed caller supplies it. */
type PlanRegistrationRequest = Omit<RegistrationRequest, "workflow"> & {
  workflow: { kind: "plan"; workflowId: string; options: RegisterPlanWorkflowOptions };
};

function planRequest(options: {
  context: StoreContext;
  operationId: string;
  workflowId?: string;
  planId?: string;
  title?: string;
  file?: string;
  /** Omit the producer's `startedAt` so the snapshot's clock is the call's own. */
  omitStartedAt?: boolean;
}): PlanRegistrationRequest {
  const workflowId = options.workflowId ?? WORKFLOW_ID;
  const planId = options.planId ?? PLAN_ID;
  const title = options.title ?? PLAN_TITLE;
  writePlanDocument(options.context.harnessDir, planId, title);
  return {
    operationId: options.operationId,
    actor: "project-manager",
    workflow: {
      kind: "plan",
      workflowId,
      options: {
        harnessDir: options.context.harnessDir,
        plan: { id: planId, title, file: `plans/${options.file ?? `${planId}.md`}` },
        deliveryKind: "development",
        branchWork: `feature/${workflowId}`,
        branchTarget: "main",
        project: "_default",
        ...(options.omitStartedAt === true ? {} : { startedAt: TS }),
      },
    },
  };
}

/** One iteration registration request, built exactly as the reviewed producer supplies it. */
type IterationRegistrationRequest = Omit<RegistrationRequest, "workflow"> & {
  workflow: { kind: "iteration"; workflowId: string; options: RegisterIterationWorkflowOptions };
};

function iterationRequest(fixture: Fixture, iterationId: string, operationId: string): IterationRegistrationRequest {
  const row = { id: `${iterationId}-plan`, title: "Iteration row", file: `plans/${iterationId}-plan.md` };
  writePlanDocument(fixture.context.harnessDir, row.id, row.title);
  return {
    operationId,
    actor: "project-manager",
    workflow: {
      kind: "iteration",
      workflowId: iterationId,
      options: {
        harnessDir: fixture.context.harnessDir,
        compassRef: "delivery-compass.md",
        branch: { base: "main", integration: `iteration/${iterationId}`, target: "main" },
        rows: [row],
      },
    },
  };
}

/** Register one plan workflow through the verb under test. */
async function registerPlanWorkflow(fixture: Fixture, operationId: string, planId = PLAN_ID, workflowId = WORKFLOW_ID) {
  return await commitExecutionRegistration(
    { ...fixture.context, caller: { ...fixture.caller, workflowId } },
    { ...planRequest({ context: fixture.context, operationId, workflowId, planId }), expected: fixture.rootToken },
  );
}

/* ------------------------------------------------------------------------ *
 * Raw store reads: the accepted state, as one comparable value
 * ------------------------------------------------------------------------ */

async function one<T>(context: StoreContext, sql: string, ...params: Array<string | number | null>): Promise<T | undefined> {
  const handle = await openStore(context, "read");
  try {
    return handle.db.prepare(sql).get(...params) as T | undefined;
  } finally {
    handle.close();
  }
}

async function all<T>(context: StoreContext, sql: string): Promise<T[]> {
  const handle = await openStore(context, "read");
  try {
    return handle.db.prepare(sql).all() as T[];
  } finally {
    handle.close();
  }
}

/** Write one fixture row the retired journal would own, on a real handle. */
async function fixtureWrite(context: StoreContext, sql: string, ...params: Array<string | number | null>): Promise<void> {
  const handle = await openStore(context, "write");
  try {
    handle.db.prepare(sql).run(...params);
  } finally {
    handle.close();
  }
}

/** The exact registration footprint: execution rows only, compared as one value. */
async function footprint(context: StoreContext): Promise<Record<string, unknown>> {
  return (
    (await one<Record<string, unknown>>(
      context,
      "select (select revision from execution_meta where id = 1) as root_revision, " +
        "(select revision from store_meta where id = 1) as store_revision, " +
        "(select count(*) from execution_workflows) as workflows, " +
        "(select count(*) from execution_registry) as registry, " +
        "(select count(*) from execution_plans) as plans, " +
        "(select count(*) from execution_inputs) as inputs, " +
        "(select count(*) from execution_operations) as operations",
    )) ?? {}
  );
}

/** The sealed frozen input of one plan row, exactly as `execution_inputs` holds it. */
async function sealedInput(context: StoreContext, planId: string, workflowId = WORKFLOW_ID) {
  return await one<{ revision: number; input_json: string; input_hash: string; input_pin_json: string | null }>(
    context,
    "select revision, input_json, input_hash, input_pin_json from execution_inputs where workflow_id = ? and plan_id = ?",
    workflowId,
    planId,
  );
}

/** No JSON registration byte of any kind exists: the DB route owns execution. */
function noJsonRegistrationFiles(workspace: string): boolean {
  return !existsSync(join(workspace, "status.json")) && !existsSync(join(workspace, "workflows"));
}

async function refusalOf(run: () => Promise<unknown>): Promise<{ code: string; message: string; details?: unknown }> {
  try {
    await run();
  } catch (error) {
    const candidate = error as { code?: unknown; message?: unknown; details?: unknown };
    if (typeof candidate?.code === "string" && typeof candidate.message === "string") {
      return { code: candidate.code, message: candidate.message, details: candidate.details };
    }
    throw error;
  }
  throw new Error("expected a refusal");
}

/* ------------------------------------------------------------------------ *
 * The composed registration
 * ------------------------------------------------------------------------ */

describe("execution-registration", () => {
  test("execution-registration-publishes-the-verb-verbatim-on-the-engine-surface", () => {
    // The published name this route adds, pinned at the type level: a consumer
    // that reaches the engine entry point gets this verb, never a second
    // implementation with its own guarantees.
    const surface: (
      context: ExecutionContext,
      request: RegistrationRequest & { expected: ExecutionToken },
    ) => Promise<RegistrationReceipt> = engineIndex.commitExecutionRegistration;
    expect(surface).toBe(commitExecutionRegistration);
  });

  test("registration-writes-execution-rows-only", async () => {
    const fixture = await activeFixture("rows-only");
    const tables = (await all<{ name: string }>(fixture.context, "select name from sqlite_master where type = 'table'")).map(
      (row) => row.name,
    );
    // The document registry is gone from the schema this route writes into: a
    // registration cannot create, bind or revise a catalog row it has no home
    // for.
    for (const retired of [
      "catalog_entities",
      "catalog_links",
      "catalog_operations",
      "catalog_execution_bindings",
      "catalog_pin",
      "catalog_revision",
    ]) {
      expect(tables).not.toContain(retired);
    }
    const metaColumns = (await all<{ name: string }>(fixture.context, "select name from pragma_table_info('store_meta')")).map(
      (row) => row.name,
    );
    expect(metaColumns).not.toContain("catalog_revision");

    const receipt = await registerPlanWorkflow(fixture, "op-rows-only");
    expect(receipt).toEqual({ operationId: "op-rows-only", workflowId: WORKFLOW_ID });
    // Exactly one lifecycle, one plan row, one sealed input, one receipt — and
    // one store-revision advance for the whole transaction.
    expect(await footprint(fixture.context)).toEqual({
      root_revision: 2,
      store_revision: 1,
      workflows: 1,
      registry: 1,
      plans: 1,
      inputs: 1,
      operations: 1,
    });
    const sealed = await sealedInput(fixture.context, PLAN_ID);
    // A creation seals the input selection and its hash; the Git pin is
    // `prepare`'s, never registration's.
    expect(sealed?.input_pin_json).toBeNull();
    expect(sealed?.input_hash).toMatch(/^[a-f0-9]{64}$/);
    expect(noJsonRegistrationFiles(fixture.workspace)).toBe(true);
    expect(
      (await readExecutionState(fixture.context)).data.workflows.map((workflow) => workflow.state.id),
    ).toEqual([WORKFLOW_ID]);
  });

  test("registration-records-an-iteration-lifecycle-and-its-plan-rows", async () => {
    const fixture = await activeFixture("iteration-lifecycle");
    const iterationId = "iter-20260921-registration";
    writeReviewedCompass(fixture.context.harnessDir, iterationId);
    const request = iterationRequest(fixture, iterationId, "op-iteration-lifecycle");
    const receipt = await commitExecutionRegistration(
      { ...fixture.context, caller: { ...fixture.caller, workflowId: iterationId } },
      { ...request, expected: fixture.rootToken },
    );

    expect(receipt).toEqual({ operationId: "op-iteration-lifecycle", workflowId: iterationId });
    const header = await one<{ state_json: string }>(
      fixture.context,
      "select state_json from execution_workflows where workflow_id = ?",
      iterationId,
    );
    expect(JSON.parse(String(header?.state_json))).toMatchObject({
      id: iterationId,
      type: "iteration",
      status: "running",
      phase: PREPARE_PHASE,
      compass_ref: "delivery-compass.md",
      branch: { base: "main", integration: `iteration/${iterationId}`, target: "main" },
    });
    const rowId = `${iterationId}-plan`;
    const sealed = await sealedInput(fixture.context, rowId, iterationId);
    // The sealed input is the FROZEN_ROW_FIELDS selection of the row, not its
    // stored state: status is execution authority and is never hashed.
    expect(JSON.parse(String(sealed?.input_json))).toMatchObject({
      plan_id: rowId,
      id: rowId,
      iteration_refs: ["delivery-compass.md"],
    });
    expect(sealed?.input_pin_json).toBeNull();
  });

  test("registration-records-an-unset-session-identity-as-a-null-creator", async () => {
    const fixture = await activeFixture("null-creator");
    const anonymous: ExecutionCaller = { sessionId: "", role: "coordinator", workflowId: WORKFLOW_ID };
    await commitExecutionRegistration(
      { ...fixture.context, caller: anonymous },
      { ...planRequest({ context: fixture.context, operationId: "op-null-creator" }), expected: fixture.rootToken },
    );
    expect(await one<{ creator_session_id: string | null }>(
      fixture.context,
      "select creator_session_id from execution_workflows where workflow_id = ?",
      WORKFLOW_ID,
    )).toEqual({ creator_session_id: null });
  });

  test("registration-refuses-a-reused-operation-id-for-a-different-intent", async () => {
    const fixture = await activeFixture("operation-conflict");
    await registerPlanWorkflow(fixture, "op-conflict");
    const published = await footprint(fixture.context);
    const current = await readExecutionState(fixture.context);

    const refusal = await refusalOf(() =>
      commitExecutionRegistration(
        { ...fixture.context, caller: fixture.caller },
        {
          ...planRequest({ context: fixture.context, operationId: "op-conflict", title: "Another plan" }),
          expected: current.token,
        },
      ),
    );
    expect(refusal.code).toBe("execution.operation-conflict");
    expect(await footprint(fixture.context)).toEqual(published);
  });

  test("registration-refuses-a-stale-root-token-before-writing-anything", async () => {
    const fixture = await activeFixture("stale-root");
    await registerPlanWorkflow(fixture, "op-stale-first");
    const published = await footprint(fixture.context);
    const second = planRequest({ context: fixture.context, operationId: "op-stale-second", workflowId: WORKFLOW_ID_ALT });

    const refusal = await refusalOf(() =>
      commitExecutionRegistration(
        { ...fixture.context, caller: { ...fixture.caller, workflowId: WORKFLOW_ID_ALT } },
        { ...second, expected: fixture.rootToken },
      ),
    );
    expect(refusal.code).toBe("execution.stale-token");
    expect(await footprint(fixture.context)).toEqual(published);
  });

  test("registration-refuses-an-existing-workflow-identity", async () => {
    const fixture = await activeFixture("duplicate-identity");
    await registerPlanWorkflow(fixture, "op-duplicate-first");
    const published = await footprint(fixture.context);
    const current = await readExecutionState(fixture.context);

    const refusal = await refusalOf(() =>
      commitExecutionRegistration(
        { ...fixture.context, caller: fixture.caller },
        { ...planRequest({ context: fixture.context, operationId: "op-duplicate-second" }), expected: current.token },
      ),
    );
    expect(refusal.code).toBe("execution.not-empty");
    expect(refusal.message).toContain("create-only");
    expect(await footprint(fixture.context)).toEqual(published);
  });

  test("registration-refuses-a-compass-that-names-another-iteration", async () => {
    const fixture = await activeFixture("wrong-compass");
    const iterationId = "iter-20260921-wrong-compass";
    writeReviewedCompass(fixture.context.harnessDir, "iter-20260921-someone-else");
    const request = iterationRequest(fixture, iterationId, "op-wrong-compass");

    const refusal = await refusalOf(() =>
      commitExecutionRegistration(
        { ...fixture.context, caller: { ...fixture.caller, workflowId: iterationId } },
        { ...request, expected: fixture.rootToken },
      ),
    );
    expect(refusal.code).toBe("coordination.invalid-input");
    expect(refusal.message).toContain("not of workflow");
    expect(await footprint(fixture.context)).toEqual({
      root_revision: 1,
      store_revision: 0,
      workflows: 0,
      registry: 0,
      plans: 0,
      inputs: 0,
      operations: 0,
    });
  });

  test("registration-refuses-a-missing-plan-document", async () => {
    const fixture = await activeFixture("missing-plan");
    const request = planRequest({ context: fixture.context, operationId: "op-missing-plan" });
    rmSync(join(fixture.context.harnessDir, "plans", `${PLAN_ID}.md`));

    const refusal = await refusalOf(() =>
      commitExecutionRegistration({ ...fixture.context, caller: fixture.caller }, { ...request, expected: fixture.rootToken }),
    );
    expect(refusal.code).toBe("plan-path.not-a-file");
    expect((await footprint(fixture.context)).workflows).toBe(0);
  });

  test("registration-replays-a-committed-iteration-whose-documents-were-deleted", async () => {
    const fixture = await activeFixture("deleted-documents");
    const iterationId = "iter-20260921-deleted-docs";
    writeReviewedCompass(fixture.context.harnessDir, iterationId);
    const request = iterationRequest(fixture, iterationId, "op-deleted-docs");
    const context: ExecutionContext = { ...fixture.context, caller: { ...fixture.caller, workflowId: iterationId } };
    const shipped = { actor: "project-manager", workflow: request.workflow, operationId: request.operationId };
    const committed = await registerShippedCatalogExecution(context, { ...shipped, expected: fixture.rootToken });
    const accepted = await footprint(fixture.context);

    // The reviewed documents are removed after the commit: the recorded
    // operation still replays its receipt instead of re-proving documents the
    // committed intent already proved (I-000868).
    rmSync(join(fixture.context.harnessDir, "delivery-compass.md"));
    rmSync(join(fixture.context.harnessDir, "plans", `${iterationId}-plan.md`));
    expect(await registerShippedCatalogExecution(context, { ...shipped, expected: fixture.rootToken })).toEqual(committed);
    expect(await commitExecutionRegistration(context, { ...request, expected: fixture.rootToken })).toEqual(committed);
    expect(await footprint(fixture.context)).toEqual(accepted);

    // A NEW operation id against the missing documents is still refused, and
    // the refusal writes nothing.
    const refusal = await refusalOf(() =>
      registerShippedCatalogExecution(context, { ...shipped, operationId: "op-deleted-docs-new" }),
    );
    expect(refusal.code).toBe("coordination.invalid-input");
    expect(await footprint(fixture.context)).toEqual(accepted);
  });

  test("registration-replays-a-committed-plan-whose-document-was-deleted", async () => {
    const fixture = await activeFixture("plan-document-deleted");
    const reviewed = planRequest({ context: fixture.context, operationId: "op-plan-document-deleted" });
    const context: ExecutionContext = { ...fixture.context, caller: fixture.caller };
    const shipped = { actor: "project-manager", workflow: reviewed.workflow, operationId: reviewed.operationId };
    const committed = await registerShippedCatalogExecution(context, { ...shipped, expected: fixture.rootToken });
    const accepted = await footprint(fixture.context);

    // The lost-response retry arrives after the selected plan document was
    // removed: the recorded operation still returns its receipt instead of
    // re-proving a document the committed intent already proved (I-000868).
    rmSync(join(fixture.context.harnessDir, "plans", `${PLAN_ID}.md`));
    expect(await registerShippedCatalogExecution(context, { ...shipped, expected: fixture.rootToken })).toEqual(committed);
    expect(
      await commitExecutionRegistration(
        { ...fixture.context, caller: fixture.caller },
        { ...reviewed, expected: fixture.rootToken },
      ),
    ).toEqual(committed);
    expect(await footprint(fixture.context)).toEqual(accepted);

    // A NEW operation id has no receipt to replay, so it must still prove the
    // document: the missing file refuses and nothing is written.
    const refusal = await refusalOf(() =>
      registerShippedCatalogExecution(context, { ...shipped, operationId: "op-plan-document-deleted-new" }),
    );
    expect(refusal.code).toBe("plan-path.not-a-file");
    expect(await footprint(fixture.context)).toEqual(accepted);
  });

  test("registration-replays-a-committed-plan-whose-document-title-changed", async () => {
    const fixture = await activeFixture("plan-document-changed");
    const reviewed = planRequest({ context: fixture.context, operationId: "op-plan-document-changed" });
    const context: ExecutionContext = { ...fixture.context, caller: fixture.caller };
    const shipped = { actor: "project-manager", workflow: reviewed.workflow, operationId: reviewed.operationId };
    const committed = await registerShippedCatalogExecution(context, { ...shipped, expected: fixture.rootToken });
    const accepted = await footprint(fixture.context);

    // The document is rewritten after the commit: the committed operation still
    // replays, because the H1 constraint belongs to new registrations only.
    writePlanDocument(fixture.context.harnessDir, PLAN_ID, "A rewritten heading");
    expect(await registerShippedCatalogExecution(context, { ...shipped, expected: fixture.rootToken })).toEqual(committed);
    expect(await footprint(fixture.context)).toEqual(accepted);

    // A NEW operation id against that document is refused as the title
    // constraint, and it is reported BEFORE the stale root token the retry
    // still carries (the repair restates the request, not the token).
    const refusal = await refusalOf(() =>
      registerShippedCatalogExecution(context, { ...shipped, operationId: "op-plan-document-changed-new", expected: fixture.rootToken }),
    );
    expect(refusal.code).toBe("workflow.register.title-constraint");
    expect(await footprint(fixture.context)).toEqual(accepted);
  });

  test("registration-records-every-declared-iteration-project", async () => {
    const fixture = await activeFixture("iteration-projects");
    const iterationId = "iter-20260921-projects";
    writeReviewedCompass(fixture.context.harnessDir, iterationId);
    const request = iterationRequest(fixture, iterationId, "op-iteration-projects");
    const withProjects: IterationRegistrationRequest = {
      ...request,
      workflow: { ...request.workflow, options: { ...request.workflow.options, projects: ["engine", "platform"] } },
    };
    await commitExecutionRegistration(
      { ...fixture.context, caller: { ...fixture.caller, workflowId: iterationId } },
      { ...withProjects, expected: fixture.rootToken },
    );

    // The execution snapshot is the authority for the declared project set: no
    // catalog relation records it any more, so every id must be persisted here
    // and readable through the public state read.
    const state = await readExecutionState(fixture.context);
    const snapshot = state.data.workflows.find((workflow) => workflow.state.id === iterationId)?.state;
    expect(snapshot?.project).toBe("engine");
    expect(snapshot?.projects).toEqual(["engine", "platform"]);
  });

  test("registration-stores-the-canonical-compass-pointer-of-an-in-root-alias", async () => {
    const fixture = await activeFixture("compass-alias");
    const iterationId = "iter-20260921-compass-alias";
    const compassRef = `iterations/${iterationId}/delivery-compass.md`;
    const compassPath = join(fixture.context.harnessDir, compassRef);
    writeReviewedCompass(fixture.context.harnessDir, iterationId, compassRef);
    const aliasPath = join(fixture.workspace, "compass-alias.md");
    symlinkSync(compassPath, aliasPath);
    const row = { id: `${iterationId}-plan`, title: "Iteration row", file: `plans/${iterationId}-plan.md` };
    writePlanDocument(fixture.context.harnessDir, row.id, row.title);

    await commitExecutionRegistration(
      { ...fixture.context, caller: { ...fixture.caller, workflowId: iterationId } },
      {
        operationId: "op-iteration-compass-alias",
        actor: "project-manager",
        workflow: {
          kind: "iteration",
          workflowId: iterationId,
          options: {
            harnessDir: fixture.context.harnessDir,
            compassRef: aliasPath,
            branch: { base: "main", integration: `iteration/${iterationId}`, target: "main" },
            rows: [row],
          },
        },
        expected: fixture.rootToken,
      },
    );

    const header = await one<{ state_json: string }>(
      fixture.context,
      "select state_json from execution_workflows where workflow_id = ?",
      iterationId,
    );
    expect(JSON.parse(String(header?.state_json))).toMatchObject({ compass_ref: compassRef });
  });

  test("registration-replays-a-committed-iteration-whose-compass-alias-dangles", async () => {
    const fixture = await activeFixture("compass-alias-replay");
    const iterationId = "iter-20260921-compass-alias-replay";
    const compassRef = `iterations/${iterationId}/delivery-compass.md`;
    const compassPath = join(fixture.context.harnessDir, compassRef);
    writeReviewedCompass(fixture.context.harnessDir, iterationId, compassRef);
    const aliasRef = "compass-alias.md";
    symlinkSync(compassPath, join(fixture.context.harnessDir, aliasRef));
    const row = { id: `${iterationId}-plan`, title: "Iteration row", file: `plans/${iterationId}-plan.md` };
    writePlanDocument(fixture.context.harnessDir, row.id, row.title);
    const context: ExecutionContext = { ...fixture.context, caller: { ...fixture.caller, workflowId: iterationId } };
    const request: IterationRegistrationRequest = {
      operationId: "op-iteration-compass-alias-replay",
      actor: "project-manager",
      workflow: {
        kind: "iteration",
        workflowId: iterationId,
        options: {
          harnessDir: fixture.context.harnessDir,
          compassRef: aliasRef,
          branch: { base: "main", integration: `iteration/${iterationId}`, target: "main" },
          rows: [row],
        },
      },
    };
    const shipped = { actor: request.actor, workflow: request.workflow, operationId: request.operationId };

    const committed = await commitExecutionRegistration(context, { ...request, expected: fixture.rootToken });
    const accepted = await footprint(fixture.context);

    // Deleting the target leaves the committed alias DANGLING: the retry's
    // identity is its own spelling, and both producers replay the receipt.
    rmSync(compassPath);
    expect(await commitExecutionRegistration(context, { ...request, expected: fixture.rootToken })).toEqual(committed);
    expect(await registerShippedCatalogExecution(context, { ...shipped, expected: fixture.rootToken })).toEqual(committed);
    expect(await footprint(fixture.context)).toEqual(accepted);

    // A NEW operation id against the dangling alias is still refused.
    const refusal = await refusalOf(() =>
      registerShippedCatalogExecution(context, { ...shipped, operationId: "op-iteration-compass-alias-replay-new" }),
    );
    expect(refusal.code).toBe("coordination.invalid-input");
    expect(await footprint(fixture.context)).toEqual(accepted);
  });

  test("registration-refuses-a-compass-outside-the-harness-root", async () => {
    const fixture = await activeFixture("escaping-compass");
    const iterationId = "iter-20260921-escaping-compass";
    const outside = join(ROOT, "outside-compass.md");
    writeFileSync(outside, "---\niteration_id: " + iterationId + "\n---\n");
    const request = iterationRequest(fixture, iterationId, "op-escaping-compass");
    const escaping: IterationRegistrationRequest = {
      ...request,
      workflow: { ...request.workflow, options: { ...request.workflow.options, compassRef: "../outside-compass.md" } },
    };

    const refusal = await refusalOf(() =>
      commitExecutionRegistration(
        { ...fixture.context, caller: { ...fixture.caller, workflowId: iterationId } },
        { ...escaping, expected: fixture.rootToken },
      ),
    );
    expect(refusal.code).toBe("coordination.invalid-input");
    expect((await footprint(fixture.context)).workflows).toBe(0);
  });
});

/* ------------------------------------------------------------------------ *
 * Recovery-first registration on the ACTIVE DB (E06b: A02/A04/A05/A26/A28)
 * ------------------------------------------------------------------------ */

describe("execution-registration \u2014 recovery-first registration", () => {
  test("registration recovery \u2014 the sparse intent derives the plan row from the selected document (A02/R1)", async () => {
    const fixture = await activeFixture("sparse-registration");
    const reviewed = planRequest({ context: fixture.context, operationId: "op-sparse" });
    // The sparse form the transport builds from optional inputs: the selected
    // document, no `id`/`title` — and, because a field-by-field builder writes
    // the keys anyway, the same intent with explicit `undefined` values.
    const selection = { file: `plans/${PLAN_ID}.md` };
    const sparse: RegistrationRequest = {
      ...reviewed,
      workflow: {
        kind: "plan",
        workflowId: WORKFLOW_ID,
        options: { ...reviewed.workflow.options, plan: { ...selection, id: undefined, title: undefined } },
      },
    };
    expect(
      await commitExecutionRegistration({ ...fixture.context, caller: fixture.caller }, { ...sparse, expected: fixture.rootToken }),
    ).toMatchObject({ workflowId: WORKFLOW_ID });

    // The row the DB holds IS the published derivation of the selected document
    // — this route composes it, it does not read the caller's fields a second
    // time.
    const derived = derivePlanRegistration({ harnessDir: fixture.context.harnessDir, plan: selection });
    const row = await one<{ state_json: string }>(
      fixture.context,
      "select state_json from execution_plans where workflow_id = ? and plan_id = ?",
      WORKFLOW_ID,
      PLAN_ID,
    );
    expect(JSON.parse(String(row?.state_json))).toEqual({ ...derived.plan, status: "Todo" });
    expect(derived.resolvedFrom.map((source) => source.path)).toEqual(["plan.file", "plan.id", "plan.title"]);

    expect(await footprint(fixture.context)).toEqual({
      root_revision: 2,
      store_revision: 1,
      workflows: 1,
      registry: 1,
      plans: 1,
      inputs: 1,
      operations: 1,
    });
    expect(noJsonRegistrationFiles(fixture.workspace)).toBe(true);
  });

  test("registration recovery \u2014 an iteration registered without a phase derives Prepare at creation (A04/R3)", async () => {
    const fixture = await activeFixture("iteration-phase");
    const iterationId = "iter-20260921-phase";
    writeReviewedCompass(fixture.context.harnessDir, iterationId);
    const request = iterationRequest(fixture, iterationId, "op-iteration-phase");
    await commitExecutionRegistration(
      { ...fixture.context, caller: { ...fixture.caller, workflowId: iterationId } },
      { ...request, expected: fixture.rootToken },
    );

    // No phase is declared anywhere in this request: the producer derives the
    // phase a genuinely unstarted iteration factually sits in.
    const header = await one<{ state_json: string }>(
      fixture.context,
      "select state_json from execution_workflows where workflow_id = ?",
      iterationId,
    );
    expect(JSON.parse(String(header?.state_json)).phase).toBe(PREPARE_PHASE);
    const state = await readExecutionState(fixture.context);
    expect(state.data.workflows.find((workflow) => workflow.state.id === iterationId)?.state.phase).toBe(PREPARE_PHASE);
  });

  test("semantic replay \u2014 a retry re-reads the store and replays the recorded receipt (A05/R6)", async () => {
    const fixture = await activeFixture("semantic-replay");
    const request = planRequest({ context: fixture.context, operationId: "op-semantic-replay" });
    const accepted = await commitExecutionRegistration(
      { ...fixture.context, caller: fixture.caller },
      { ...request, expected: fixture.rootToken },
    );
    const published = await footprint(fixture.context);

    // The retry after a lost response: the caller re-read the store, so it
    // presents the CURRENT root token. That is transport freshness, not a new
    // intent, so the retry converges on the recorded receipt.
    const current = await readExecutionState(fixture.context);
    expect(
      await commitExecutionRegistration({ ...fixture.context, caller: fixture.caller }, { ...request, expected: current.token }),
    ).toEqual(accepted);
    expect(await footprint(fixture.context)).toEqual(published);
    expect((await footprint(fixture.context)).operations).toBe(1);
    expect(noJsonRegistrationFiles(fixture.workspace)).toBe(true);
  });

  test("registration recovery \u2014 a producer that supplies no timestamp replays unchanged", async () => {
    const fixture = await activeFixture("no-timestamp");
    const request = planRequest({ context: fixture.context, operationId: "op-no-timestamp", omitStartedAt: true });
    const accepted = await commitExecutionRegistration(
      { ...fixture.context, caller: fixture.caller },
      { ...request, expected: fixture.rootToken },
    );
    const published = await footprint(fixture.context);
    expect(
      await commitExecutionRegistration({ ...fixture.context, caller: fixture.caller }, { ...request, expected: fixture.rootToken }),
    ).toEqual(accepted);
    expect(await footprint(fixture.context)).toEqual(published);
  });

  test("semantic replay \u2014 an authority epoch change is re-resolved, never replayed stale (A26)", async () => {
    const fixture = await activeFixture("epoch-change");
    const request = planRequest({ context: fixture.context, operationId: "op-epoch" });
    await commitExecutionRegistration({ ...fixture.context, caller: fixture.caller }, { ...request, expected: fixture.rootToken });
    const published = await footprint(fixture.context);
    const before = await readExecutionState(fixture.context);

    // The authority renumbered itself under the call: the store's own generation
    // fence moved, so the epoch this registration was accepted under no longer
    // exists.
    await fixtureWrite(fixture.context, "update store_meta set authority_epoch = authority_epoch + 1 where id = 1");
    const current = await readExecutionState(fixture.context);
    expect(current.epoch).not.toBe(before.epoch);

    // The token of the superseded generation is refused with the typed
    // re-resolution report: nothing is written and no receipt is replayed from
    // the old epoch.
    const stale = await refusalOf(() =>
      commitExecutionRegistration({ ...fixture.context, caller: fixture.caller }, { ...request, expected: fixture.rootToken }),
    );
    expect(stale.code).toBe("store.stale-epoch");
    expect((stale.details as { recoveryFacts?: { unresolved?: unknown[] } })?.recoveryFacts?.unresolved?.[0]).toMatchObject({
      component: "authority",
      path: "epoch",
      code: "store.stale-epoch",
    });
    expect(await footprint(fixture.context)).toEqual(published);

    // Nor is the old-epoch receipt served under the new generation: the same
    // operation id is simply no longer recorded there, so the retry is the
    // honest create-only refusal — no second row, revision or receipt.
    const fresh = await refusalOf(() =>
      commitExecutionRegistration({ ...fixture.context, caller: fixture.caller }, { ...request, expected: current.token }),
    );
    expect(fresh.code).toBe("execution.not-empty");
    expect(await footprint(fixture.context)).toEqual(published);
  });

  test("interrupted registration \u2014 an interruption before the commit leaves nothing and the retry converges on one registration (A05/A28)", async () => {
    const fixture = await activeFixture("interrupted-registration");
    const reviewed = planRequest({ context: fixture.context, operationId: "op-interrupted" });
    const before = await footprint(fixture.context);

    // A refused document proof is the interruption: the reported failure leaves
    // no half-registered lifecycle behind.
    const missingPlan = join(fixture.context.harnessDir, "plans", `${PLAN_ID}.md`);
    rmSync(missingPlan);
    expect(
      await refusalOf(() =>
        commitExecutionRegistration({ ...fixture.context, caller: fixture.caller }, { ...reviewed, expected: fixture.rootToken }),
      ),
    ).toMatchObject({ code: "plan-path.not-a-file" });
    expect(await footprint(fixture.context)).toEqual(before);

    writePlanDocument(fixture.context.harnessDir, PLAN_ID, PLAN_TITLE);
    const accepted = await commitExecutionRegistration(
      { ...fixture.context, caller: fixture.caller },
      { ...planRequest({ context: fixture.context, operationId: "op-interrupted-retry" }), expected: fixture.rootToken },
    );
    const registered = await footprint(fixture.context);
    expect(registered).toEqual({
      root_revision: 2,
      store_revision: 1,
      workflows: 1,
      registry: 1,
      plans: 1,
      inputs: 1,
      operations: 1,
    });
    const header = await one<{ state_json: string }>(
      fixture.context,
      "select state_json from execution_workflows where workflow_id = ?",
      WORKFLOW_ID,
    );
    expect(JSON.parse(String(header?.state_json))).toMatchObject({ id: WORKFLOW_ID, status: "running", started_at: TS });

    // No half-registered phantom: the lifecycle is addressable as exactly one
    // workflow with exactly one plan row.
    const state = await readExecutionState(fixture.context);
    expect(state.data.workflows.map((workflow) => workflow.state.id)).toEqual([WORKFLOW_ID]);
    expect(state.data.workflows[0]!.plans.map((view) => view.plan.id)).toEqual([PLAN_ID]);

    const current = await readExecutionState(fixture.context);
    expect(
      await commitExecutionRegistration(
        { ...fixture.context, caller: fixture.caller },
        { ...planRequest({ context: fixture.context, operationId: "op-interrupted-retry" }), expected: current.token },
      ),
    ).toEqual(accepted);
    expect(await footprint(fixture.context)).toEqual(registered);
    expect(noJsonRegistrationFiles(fixture.workspace)).toBe(true);
  });

  test("replay identity \u2014 a re-spelled plan row pointer keeps the committed operation", async () => {
    const fixture = await activeFixture("pointer-normalization");
    const iterationId = "iter-20260921-pointer-normalization";
    writeReviewedCompass(fixture.context.harnessDir, iterationId);
    const request = iterationRequest(fixture, iterationId, "op-pointer-normalization");
    const context: ExecutionContext = { ...fixture.context, caller: { ...fixture.caller, workflowId: iterationId } };
    const committed = await commitExecutionRegistration(context, { ...request, expected: fixture.rootToken });
    const accepted = await footprint(fixture.context);

    // The identity form hashes the row's CANONICAL absolute pointer, so a retry
    // that re-spells the same document (absolute) still returns the receipt.
    const absoluteRows: IterationRegistrationRequest = {
      ...request,
      workflow: {
        ...request.workflow,
        options: {
          ...request.workflow.options,
          rows: request.workflow.options.rows.map((row) => ({ ...row, file: join(fixture.context.harnessDir, row.file) })),
        },
      },
    };
    expect(await commitExecutionRegistration(context, { ...absoluteRows, expected: fixture.rootToken })).toEqual(committed);

    // An in-root alias spelling of the SAME compass also replays: the identity
    // keeps the caller's spelling while the legacy pointer-normalized form
    // resolves it.
    symlinkSync(join(fixture.context.harnessDir, "delivery-compass.md"), join(fixture.context.harnessDir, "compass-alias.md"));
    const aliased: IterationRegistrationRequest = {
      ...request,
      workflow: { ...request.workflow, options: { ...request.workflow.options, compassRef: "compass-alias.md" } },
    };
    expect(await commitExecutionRegistration(context, { ...aliased, expected: fixture.rootToken })).toEqual(committed);
    expect(await footprint(fixture.context)).toEqual(accepted);
  });

  test("replay identity \u2014 the identity form canonicalizes row pointers and keeps the caller's compass spelling", async () => {
    const fixture = await activeFixture("identity-form");
    const iterationId = "iter-20260921-identity-form";
    writeReviewedCompass(fixture.context.harnessDir, iterationId);
    const row = { id: `${iterationId}-plan`, title: "Row", file: `plans/${iterationId}-plan.md` };
    writePlanDocument(fixture.context.harnessDir, row.id, row.title);
    const identity = canonicalRegistrationIdentity({
      operationId: "op-identity-form",
      actor: "project-manager",
      workflow: {
        kind: "iteration",
        workflowId: iterationId,
        options: {
          harnessDir: fixture.context.harnessDir,
          compassRef: "delivery-compass.md",
          branch: { base: "main", integration: `iteration/${iterationId}`, target: "main" },
          rows: [row],
        },
      },
    });
    const identityWorkflow = identity.workflow;
    if (identityWorkflow.kind !== "iteration") throw new Error("the fixture registers an iteration");
    // The row pointer is written in its canonical absolute form, and the compass
    // keeps the spelling the caller committed.
    expect(identityWorkflow.options.rows[0]!.file).toBe(
      join(realpathSync(fixture.context.harnessDir), "plans", `${iterationId}-plan.md`),
    );
    expect(identityWorkflow.options.compassRef).toBe("delivery-compass.md");
    const proof = normalizeIterationPlanPaths(identity).workflow;
    if (proof.kind !== "iteration") throw new Error("the fixture registers an iteration");
    expect(proof.options.compassRef).toBe("delivery-compass.md");
    expect(resolveRegistrationPlan(fixture.context, identity).workflowId).toBe(iterationId);
  });

  test("shipped registration derives the CAS inputs and commits through the ACTIVE transaction", async () => {
    const fixture = await activeFixture("shipped-registration");
    const reviewed = planRequest({ context: fixture.context, operationId: "unused-shipped-operation" });
    const context: ExecutionContext = { ...fixture.context, caller: fixture.caller };
    const receipt = await registerShippedCatalogExecution(context, {
      actor: "project-manager",
      workflow: reviewed.workflow,
      expected: fixture.rootToken,
    });

    expect(receipt).toMatchObject({ workflowId: WORKFLOW_ID });
    expect(receipt.operationId).toMatch(/^op-[a-f0-9]{24}$/);
    expect(await footprint(fixture.context)).toMatchObject({ workflows: 1, registry: 1, operations: 1 });
    expect(noJsonRegistrationFiles(fixture.workspace)).toBe(true);
  });

  test("shipped registration replays an identical retry that re-presents its ORIGINAL constraints", async () => {
    const fixture = await activeFixture("shipped-registration-replay");
    const reviewed = planRequest({ context: fixture.context, operationId: "unused-shipped-replay" });
    const context: ExecutionContext = { ...fixture.context, caller: fixture.caller };
    // The reviewed constraint the caller held before the lost response: the
    // registration advances the root, so a retry carrying it is exactly the case
    // that must replay through the recorded receipt, not be judged stale.
    const constraints = { actor: "project-manager", workflow: reviewed.workflow, expected: fixture.rootToken };
    const accepted = await registerShippedCatalogExecution(context, constraints);
    const registered = await footprint(fixture.context);
    expect(registered).toMatchObject({ root_revision: 2, operations: 1 });

    expect(await registerShippedCatalogExecution(context, constraints)).toEqual(accepted);
    expect(await footprint(fixture.context)).toEqual(registered);
    expect(noJsonRegistrationFiles(fixture.workspace)).toBe(true);
  });

  test("shipped registration refuses a stale constraint on a genuinely new operation and names the recovery", async () => {
    const fixture = await activeFixture("shipped-registration-stale");
    const first = planRequest({ context: fixture.context, operationId: "op-shipped-first" });
    const context: ExecutionContext = { ...fixture.context, caller: fixture.caller };
    await registerShippedCatalogExecution(context, { actor: "project-manager", workflow: first.workflow });

    const second = planRequest({ context: fixture.context, operationId: "op-shipped-second", workflowId: WORKFLOW_ID_ALT });
    const secondContext: ExecutionContext = { ...fixture.context, caller: { ...fixture.caller, workflowId: WORKFLOW_ID_ALT } };
    const staleRoot = await refusalOf(() =>
      registerShippedCatalogExecution(secondContext, {
        actor: "project-manager",
        workflow: second.workflow,
        expected: fixture.rootToken,
      }),
    );
    expect(staleRoot.code).toBe("execution.stale-token");
    expect(staleRoot.message).toContain("mstar status validate");

    // The current token is the only constraint a new operation needs: the
    // registration carries no catalog revision to restate.
    const current = await readExecutionState(fixture.context);
    const accepted = await registerShippedCatalogExecution(secondContext, {
      actor: "project-manager",
      workflow: second.workflow,
      expected: current.token,
    });
    expect(accepted.workflowId).toBe(WORKFLOW_ID_ALT);
    expect((await readExecutionState(fixture.context)).data.workflows.map((workflow) => workflow.state.id)).toEqual([
      WORKFLOW_ID,
      WORKFLOW_ID_ALT,
    ]);
  });
});
