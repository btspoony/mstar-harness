/**
 * execution-registration.test.ts — proof for the ACTIVE registration route
 * (primary spec §7). Run with
 * `bun test packages/engine/src/execution-registration.test.ts --test-name-pattern 'execution-registration|execution-catalog-pin'`.
 *
 * Every case runs the REAL modules against a REAL `node:sqlite` store in a
 * per-test temporary control root: `commitExecutionRegistration` itself, the C3
 * creation writer it composes, the catalog domain verbs, the DB `prepare`
 * transition, the migration preview and the legacy journal's own tables. No
 * mock database and no fixture-written success: the "injected failure" is a REAL
 * catalog domain refusal raised in the middle of the transaction, and the pin
 * cases read the rows the real verbs wrote.
 *
 * Acceptance criteria carried by these cases:
 *
 * - `execution-registration-commits-*`: one transaction publishes the reviewed
 *   catalog delta, the workflow/plan/input/registry rows and the committed
 *   receipt, and writes NO JSON registration file and no `prepared` phase.
 * - `execution-registration-rolls-back-*`: a refusal inside the transaction
 *   commits neither the catalog nor the workflow — no row, no revision, no
 *   binding, no receipt.
 * - `execution-registration-replays-*` / `-refuses-a-stale-*`: an exact retry is
 *   stable and writes nothing; an operation-id collision, a stale root token and
 *   a stale catalog revision each refuse.
 * - `execution-registration-refuses-a-legacy-pending-*`: ACTIVE registration
 *   refuses prepared legacy journal rows; recovery is abort/purge, never adoption.
 * - `execution-registration-blocks-migration-*` / `-refuses-an-imported-pin-*`:
 *   legacy pending journals and incoherent imported pins remain guarded.
 * - Registration-created catalog revision pins remain in authoritative
 *   row/store state alongside the committed operation receipt.
 * - `registration recovery` / `semantic replay` / `interrupted registration`
 *   (E06b): the sparse intent resolves the omitted plan identity/title from the
 *   selected document, an iteration registered without a phase carries the
 *   derived Prepare, a retry that re-read the store replays the recorded receipt
 *   (while a different intent still conflicts), an authority epoch change is
 *   re-resolved instead of replayed stale, and an interruption at either side of
 *   the commit boundary converges on exactly one registration.
 */
import { afterAll, beforeAll, describe, expect, spyOn, test } from "bun:test";
import { createHash } from "node:crypto";
import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import * as nodeOs from "node:os";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { getCatalog, listCatalog, registerCatalogEntity, updateCatalogEntity, type CatalogLinkInput } from "./catalog.js";
import {
  abandonRemoteIntent,
  bindRemoteAuthority,
  ingestRemoteObservation,
  prepareRemoteProjectWrite,
  prepareRemoteResolution,
  readRemoteIntent,
  remoteEventHead,
} from "./collaboration-remote.js";
import { initializeCollaborationStore, readRemoteCacheAuthority, writeCollaborationBinding } from "./collaboration-store.js";
import { resolveCollaborationLocation } from "./collaboration-identity.js";
import { assertNoPendingCompositeForWorkflow, remoteCompositeOperationId, reserveCompositeIntent } from "./collaboration-operations.js";
import {
  completeSnapshot,
  conflictFrozenIntent,
  confirmFrozenIntent,
  createRemoteScope,
  positiveCheck,
  REMOTE_IDS,
  submission,
} from "./remote-scope.fixture.js";
import {
  canonicalRegistrationIdentity,
  listPendingCatalogRegistrations,
  normalizeIterationPlanPaths,
  resolveCatalogExecutionPlan,
  type CatalogExecutionCatalogDelta,
  type CatalogExecutionReceipt,
  type CatalogExecutionRequest,
  type CatalogExecutionWorkflow,
} from "./catalog-registration.js";
import { readExecutionAuthority } from "./execution-read.js";
import {
  commitExecutionRegistration,
  registerShippedCatalogExecution,
  setRegistrationAbsenceGapForTest,
  setRegistrationJournalGapForTest,
  setRegistrationJournalOpenerForTest,
  setRegistrationSettlementGapForTest,
} from "./execution-registration.js";
import {
  bindExecutionSession,
  executionRootTokenOf,
  executionToken,
  readExecutionState,
  semanticRequestHash,
  withExecutionTransaction,
  type ExecutionCaller,
  type ExecutionContext,
  type ExecutionSessionRef,
  type ExecutionState,
  type ExecutionToken,
} from "./execution-store.js";
import * as engineIndex from "./index.js";
import { selectSemanticFields } from "./recovery-intent.js";
import { initializeStore, openStore, tableNamesOn, type StoreContext } from "./store-db.js";
import { derivePlanRegistration, PREPARE_PHASE, WORKFLOW_SNAPSHOT_FILE, stableJson, type RegisterIterationWorkflowOptions, type RegisterPlanWorkflowOptions } from "./workflow.js";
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

async function collaborationLane(workspace: string): Promise<void> {
  execFileSync("git", ["init", "-q"], { cwd: workspace, stdio: "ignore" });
  const repoId = workspace.split("/").pop()!.toLowerCase().replace(/[^a-z0-9._-]/g, "-");
  writeFileSync(join(workspace, ".mstarc"), `[collaboration]\nmode=local\nrepo_id=${repoId.replace(/^[^a-z0-9]/, "x")}\n`);
  const context: StoreContext = { harnessDir: join(workspace, ".mstar") };
  const location = resolveCollaborationLocation(context);
  await initializeCollaborationStore(location);
  const db = new DatabaseSync(location.dbPath);
  let storeId = "";
  let epoch = 0;
  try {
    db.prepare("update collaboration_meta set authority_state = 'active', activated_at = ? where id = 1").run(
      new Date().toISOString(),
    );
    const row = db.prepare("select store_id, authority_epoch from collaboration_meta where id = 1").get() as
      | { store_id?: unknown; authority_epoch?: unknown }
      | undefined;
    if (typeof row?.store_id === "string") storeId = row.store_id;
    if (typeof row?.authority_epoch === "number") epoch = row.authority_epoch;
  } finally {
    db.close();
  }
  writeCollaborationBinding(context, { repoKey: location.repoKey, mode: location.mode, storeId, epoch, binding: "active" });
}

const TS = "2026-09-21T00:00:00.000Z";
const WORKFLOW_ID = "wf-registration-1";
const WORKFLOW_ID_ALT = "wf-registration-2";
const WORKFLOW_ID_THIRD = "wf-registration-3";
const PLAN_ID = "20260920-registration-plan";
const SIDE_PLAN_ID = "20260920-registration-side-plan";
const PLAN_TITLE = "Consumer surfaces catalog plan";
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

/**
 * An ACTIVE, empty execution authority. The context selects the workspace's
 * .mstar harness directly, including when its own plans/ child appears.
 */
async function activeFixture(label: string): Promise<Fixture> {
  const workspace = mkdtempSync(join(ROOT, `${label}-`));
  const harnessRoot = join(workspace, ".mstar");
  mkdirSync(harnessRoot, { recursive: true });
  const context: StoreContext = { harnessDir: harnessRoot };
  const store = await initializeStore(context);
  store.close();
  await collaborationLane(workspace);
  const initialized = await readExecutionState(context);
  return {
    workspace,
    harnessRoot: realpathSync(harnessRoot),
    context,
    storeId: initialized.storeId,
    rootToken: initialized.token,
    caller: { sessionId: COORDINATOR_ID, role: "coordinator", workflowId: WORKFLOW_ID },
  };
}

/**
 * The §4 registered plan document a reviewed registration selects: its
 * `plan_id` header is the identity authority the resolver proves, and its first
 * heading is the title authority the declared title must state.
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
 * refuses a pointer that names anything else, so every fixture that registers
 * an iteration states one.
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

/**
 * One plan registration request, and the narrowed form the fixture builds: the
 * plan producer call with its own options type, so a case that re-spells the
 * sparse `plan` input does not have to re-prove the union member at every use.
 */
type PlanExecutionRequest = Omit<CatalogExecutionRequest, "workflow"> & {
  workflow: { kind: "plan"; workflowId: string; options: RegisterPlanWorkflowOptions };
};

/** One plan registration request, exactly as a reviewed caller supplies it. */
function planRequest(options: {
  context: StoreContext;
  operationId: string;
  /** Defaults to 0: a fresh store's catalog revision, where every case starts. */
  expectedCatalogRevision?: number;
  workflowId?: string;
  planId?: string;
  title?: string;
  file?: string;
  entities?: CatalogExecutionRequest["delta"]["entities"];
  /** The reviewed relations, registered after every entity of the delta exists. */
  links?: CatalogLinkInput[];
  bindingId?: string;
  /** Omit the producer's `startedAt` so the snapshot's clock is the call's own. */
  omitStartedAt?: boolean;
}): PlanExecutionRequest {
  const workflowId = options.workflowId ?? WORKFLOW_ID;
  const planId = options.planId ?? PLAN_ID;
  const title = options.title ?? PLAN_TITLE;
  // The catalog entity's location is plans-root-relative; the SELECTED document
  // is the harness-relative registered plan pointer the §4 resolver proves. One
  // document, two declared forms — so the fixture writes the document its
  // reviewed request registers.
  const relativePath = options.file ?? `${planId}.md`;
  const bindingId = options.bindingId ?? planId;
  writePlanDocument(options.context.harnessDir, planId, title);
  return {
    operationId: options.operationId,
    actor: "project-manager",
    expectedCatalogRevision: options.expectedCatalogRevision ?? 0,
    workflow: {
      kind: "plan",
      workflowId,
      options: {
        harnessDir: options.context.harnessDir,
        plan: { id: planId, title, file: `plans/${relativePath}` },
        deliveryKind: "development",
        branchWork: `feature/${workflowId}`,
        branchTarget: "main",
        project: "_default",
        ...(options.omitStartedAt === true ? {} : { startedAt: TS }),
      },
    },
    delta: {
      entities: options.entities ?? [{ kind: "plan", id: planId, title, rootKind: "plans", relativePath }],
      ...(options.links === undefined ? {} : { links: options.links }),
      binding: { catalogKind: "plan", catalogId: bindingId },
    },
  };
}

/** One iteration registration request, built exactly as the reviewed producer supplies it. */
type IterationExecutionRequest = Omit<CatalogExecutionRequest, "workflow"> & {
  workflow: { kind: "iteration"; workflowId: string; options: RegisterIterationWorkflowOptions };
};

function iterationRequest(fixture: Fixture, iterationId: string, operationId: string): IterationExecutionRequest {
  const row = { id: `${iterationId}-plan`, title: "Iteration row", file: `plans/${iterationId}-plan.md` };
  writePlanDocument(fixture.context.harnessDir, row.id, row.title);
  return {
    operationId,
    actor: "project-manager",
    expectedCatalogRevision: 0,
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
    delta: {
      entities: [
        { kind: "iteration", id: iterationId, title: iterationId, rootKind: "iterations", relativePath: iterationId },
        // C2: the reviewed delta carries the iteration's plan rows as catalog
        // plan entities with one `plan belongs-to iteration` link each — the
        // same derivation the shipped producer composes, so the two seams stay
        // one semantic request.
        { kind: "plan", id: row.id, title: row.title, rootKind: "plans", relativePath: `${row.id}.md` },
      ],
      links: [{ from: { kind: "plan", id: row.id }, relation: "belongs-to", to: { kind: "iteration", id: iterationId } }],
      binding: { catalogKind: "iteration", catalogId: iterationId },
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

/** Write one fixture row the legacy journal would own, on a real handle. */
async function fixtureWrite(context: StoreContext, sql: string, ...params: Array<string | number | null>): Promise<void> {
  const handle = await openStore(context, "write");
  try {
    handle.db.prepare(sql).run(...params);
  } finally {
    handle.close();
  }
}

function collaborationRows<T>(context: StoreContext, sql: string, ...params: Array<string | number>): T[] {
  const db = new DatabaseSync(resolveCollaborationLocation(context).dbPath);
  try {
    return db.prepare(sql).all(...params) as T[];
  } finally {
    db.close();
  }
}

function catalogRevisionOf(context: StoreContext): number {
  const [row] = collaborationRows<{ catalog_revision: number }>(
    context,
    "select catalog_revision from collaboration_meta where id = 1",
  );
  return row!.catalog_revision;
}

/**
 * Everything a registration may touch, as one comparable value: the three
 * revisions, the execution rows it creates, the catalog rows it publishes and
 * the journal's in-flight count.
 */
async function footprint(context: StoreContext): Promise<Record<string, unknown>> {
  const executionHandle = await openStore(context, "read");
  const journalOnExecution = tableNamesOn(executionHandle.db).has("catalog_operations");
  executionHandle.close();
  const execution =
    (await one<Record<string, unknown>>(
      context,
      "select (select revision from execution_meta where id = 1) as root_revision, " +
        "(select revision from store_meta where id = 1) as store_revision, " +
        "(select count(*) from execution_workflows) as workflows, " +
        "(select count(*) from execution_registry) as registry, " +
        "(select count(*) from execution_plans) as plans, " +
        "(select count(*) from execution_inputs) as inputs, " +
        "(select count(*) from execution_operations) as operations, " +
        "(select count(*) from catalog_execution_bindings) as bindings" +
        (journalOnExecution
          ? ", (select count(*) from catalog_operations where phase in ('prepared','execution-written')) as pending"
          : ""),
    )) ?? {};
  const location = resolveCollaborationLocation(context);
  const db = new DatabaseSync(location.dbPath);
  try {
    return {
      ...execution,
      ...(db
        .prepare(
          "select revision as collaboration_revision, catalog_revision, " +
            "(select count(*) from catalog_entities) as entities, " +
            "(select count(*) from catalog_links) as links, " +
            "(select count(*) from collaboration_operations where key_space = 'composite') as effects, " +
            (journalOnExecution
              ? "0 as lane_pending"
              : "(select count(*) from catalog_operations where phase in ('prepared','execution-written')) as lane_pending") +
            " from collaboration_meta where id = 1",
        )
        .get() as Record<string, unknown>),
    };
  } finally {
    db.close();
  }
}

/** The sealed frozen input of one plan row, exactly as `execution_inputs` holds it. */
async function sealedInput(context: StoreContext, planId: string, workflowId = WORKFLOW_ID) {
  return await one<{ revision: number; input_json: string; input_hash: string; catalog_pin_json: string | null }>(
    context,
    "select revision, input_json, input_hash, catalog_pin_json from execution_inputs where workflow_id = ? and plan_id = ?",
    workflowId,
    planId,
  );
}

/** The committed catalog binding of one workflow, as `catalog_execution_bindings` holds it. */
async function bindingOf(context: StoreContext, workflowId: string) {
  return await one<{ catalog_kind: string; catalog_id: string; catalog_revision: number; input_hash: string }>(
    context,
    "select catalog_kind, catalog_id, catalog_revision, input_hash from catalog_execution_bindings where workflow_id = ?",
    workflowId,
  );
}

/** No JSON registration byte of any kind exists: the DB route owns execution. */
function noJsonRegistrationFiles(workspace: string): boolean {
  return !existsSync(join(workspace, "status.json")) && !existsSync(join(workspace, "workflows"));
}

/** A pending journal row from the retired file-registration protocol. */
async function plantPendingLegacyOperation(context: StoreContext, operationId: string, workflowId: string): Promise<void> {
  await fixtureWrite(
    context,
    "insert into catalog_operations(operation_id, request_hash, phase, catalog_delta_json, before_versions_json, " +
      "after_versions_json, result_json, created_at, updated_at) values (?, 'hash', 'execution-written', ?, '{}', '{}', null, ?, ?)",
    operationId,
    JSON.stringify({ version: 1, workflow: { kind: "plan", workflowId } }),
    TS,
    TS,
  );
}

async function plantPendingJournal(context: StoreContext, operationId: string, workflowId: string): Promise<void> {
  const handle = await openStore(context, "read");
  const combined = tableNamesOn(handle.db).has("catalog_operations");
  handle.close();
  const dbPath = combined ? join(context.harnessDir, "store.db") : resolveCollaborationLocation(context).dbPath;
  const db = new DatabaseSync(dbPath);
  try {
    db.prepare(
      "insert into catalog_operations(operation_id, request_hash, phase, catalog_delta_json, before_versions_json, " +
        "after_versions_json, result_json, created_at, updated_at) values (?, 'hash', 'prepared', ?, '{}', '{}', null, ?, ?)",
    ).run(operationId, JSON.stringify({ version: 1, workflow: { kind: "plan", workflowId } }), TS, TS);
  } finally {
    db.close();
  }
}

function dropExecutionJournal(context: StoreContext): void {
  const db = new DatabaseSync(join(context.harnessDir, "store.db"));
  try {
    db.exec("drop table catalog_operations");
  } finally {
    db.close();
  }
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
    // The one published name this task adds, pinned at the type level: a
    // published surface that drifted from the reviewed signature would not
    // compile here.
    const surface: (
      context: ExecutionContext,
      request: CatalogExecutionRequest & { expected: ExecutionToken },
    ) => Promise<CatalogExecutionReceipt> = engineIndex.commitExecutionRegistration;
    expect(surface).toBe(commitExecutionRegistration);
  });

  test("execution-registration-commits-the-catalog-delta-and-the-workflow-in-one-transaction", async () => {
    const fixture = await activeFixture("commits");
    const before = await footprint(fixture.context);
    const receipt = await registerPlanWorkflow(fixture, "op-register-1");

    expect(receipt).toEqual({ operationId: "op-register-1", workflowId: WORKFLOW_ID, catalogRevision: 1, recovered: false });

    // (a) the execution half: registry membership, the header, the plan row, its
    // sealed input and the committed receipt — all rows of this one transaction.
    expect(
      await one<{ revision: number; creator_session_id: string }>(
        fixture.context,
        "select revision, creator_session_id from execution_workflows where workflow_id = ?",
        WORKFLOW_ID,
      ),
    ).toEqual({ revision: 1, creator_session_id: COORDINATOR_ID });
    expect(
      await one<{ entry_json: string }>(fixture.context, "select entry_json from execution_registry where workflow_id = ?", WORKFLOW_ID),
    ).toBeDefined();
    expect(
      await one<{ revision: number; ordinal: number }>(
        fixture.context,
        "select revision, ordinal from execution_plans where workflow_id = ? and plan_id = ?",
        WORKFLOW_ID,
        PLAN_ID,
      ),
    ).toEqual({ revision: 1, ordinal: 0 });
    const sealed = await sealedInput(fixture.context, PLAN_ID);
    expect(sealed?.revision).toBe(1);
    expect(sealed?.catalog_pin_json).toBeNull();
    expect(
      await one<{ n: number }>(fixture.context, "select count(*) as n from execution_operations where operation_id = ?", "op-register-1"),
    ).toEqual({ n: 1 });

    // (b) the catalog half: the reviewed entity, at the reviewed location…
    const entity = (await getCatalog(fixture.context, { kind: "plan", id: PLAN_ID })).entity;
    expect(entity).toMatchObject({ title: PLAN_TITLE, rootKind: "plans", relativePath: `${PLAN_ID}.md`, revision: 1 });
    // …and the workflow's committed association with it.
    expect(await bindingOf(fixture.context, WORKFLOW_ID)).toMatchObject({
      catalog_kind: "plan",
      catalog_id: PLAN_ID,
      catalog_revision: 1,
    });

    expect(await footprint(fixture.context)).toEqual({
      ...before,
      root_revision: (before.root_revision as number) + 1,
      store_revision: (before.store_revision as number) + 1,
      catalog_revision: (before.catalog_revision as number) + 1,
      collaboration_revision: (before.collaboration_revision as number) + 1,
      effects: 1,
      workflows: 1,
      registry: 1,
      plans: 1,
      inputs: 1,
      operations: 1,
      entities: 1,
      bindings: 1,
    });

    // (d) NO JSON registration file. The ACTIVE producer does not create a
    // legacy file-journal phase.
    expect(noJsonRegistrationFiles(fixture.workspace)).toBe(true);
    expect(await listPendingCatalogRegistrations(fixture.context)).toEqual([]);
  });

  test("execution-registration-registers-with-an-unset-session-identity-as-a-null-creator", async () => {
    // A transport that supplies no session identity (the omp MCP surface
    // without host injection) registers anyway: creator attribution is unset,
    // the first coordinator bind claims the workflow for its coordinator.
    const fixture = await activeFixture("unset-creator");
    const before = await footprint(fixture.context);
    const receipt = await commitExecutionRegistration(
      { ...fixture.context, caller: { ...fixture.caller, sessionId: "" } },
      { ...planRequest({ context: fixture.context, operationId: "op-register-unset" }), expected: fixture.rootToken },
    );
    expect(receipt).toEqual({ operationId: "op-register-unset", workflowId: WORKFLOW_ID, catalogRevision: 1, recovered: false });
    expect(
      await one<{ creator_session_id: string | null }>(
        fixture.context,
        "select creator_session_id from execution_workflows where workflow_id = ?",
        WORKFLOW_ID,
      ),
    ).toEqual({ creator_session_id: null });
    expect((await footprint(fixture.context)).workflows).toBe((before.workflows as number) + 1);
    // The published catalog half is identical to an attributed registration:
    // the entity exists at its reviewed location and the workflow is bound.
    expect(
      await one<{ n: number }>(fixture.context, "select count(*) as n from execution_operations where operation_id = ?", "op-register-unset"),
    ).toEqual({ n: 1 });
  });

  test("execution-registration-advances-the-shared-store-revision-once-for-the-whole-transaction", async () => {
    const fixture = await activeFixture("store-revision");
    const before = await footprint(fixture.context);
    // ONE accepted multi-domain registration publishing THREE catalog rows: two
    // reviewed entities and the relation between them. §3.1 admits one shared
    // `store_revision` advance per accepted transaction, so the row count of the
    // delta must not move it; the catalog domain's own counter keeps advancing
    // once per published row, and the relation advances the entity it departs
    // from.
    const request = planRequest({
      context: fixture.context,
      operationId: "op-store-revision",
      entities: [
        { kind: "plan", id: PLAN_ID, title: PLAN_TITLE, rootKind: "plans", relativePath: `${PLAN_ID}.md` },
        { kind: "plan", id: SIDE_PLAN_ID, title: "Superseding plan", rootKind: "plans", relativePath: `${SIDE_PLAN_ID}.md` },
      ],
      links: [{ from: { kind: "plan", id: SIDE_PLAN_ID }, relation: "supersedes", to: { kind: "plan", id: PLAN_ID } }],
    });

    const accepted = await commitExecutionRegistration(
      { ...fixture.context, caller: fixture.caller },
      { ...request, expected: fixture.rootToken },
    );
    expect(accepted).toEqual({
      operationId: "op-store-revision",
      workflowId: WORKFLOW_ID,
      catalogRevision: 3,
      recovered: false,
    });

    const published = await footprint(fixture.context);
    expect(published).toEqual({
      ...before,
      root_revision: (before.root_revision as number) + 1,
      store_revision: (before.store_revision as number) + 1,
      catalog_revision: (before.catalog_revision as number) + 3,
      collaboration_revision: (before.collaboration_revision as number) + 1,
      effects: 1,
      workflows: 1,
      registry: 1,
      plans: 1,
      inputs: 1,
      operations: 1,
      entities: 2,
      links: 1,
      bindings: 1,
    });
    // The catalog half is complete: the relation moved its departing entity's own
    // revision, and the binding records the catalog revision that published it.
    expect((await getCatalog(fixture.context, { kind: "plan", id: SIDE_PLAN_ID })).entity.revision).toBe(2);
    expect((await bindingOf(fixture.context, WORKFLOW_ID))?.catalog_revision).toBe(3);

    // The exact retry advances NONE of the three revisions.
    expect(
      await commitExecutionRegistration(
        { ...fixture.context, caller: fixture.caller },
        { ...request, expected: fixture.rootToken },
      ),
    ).toEqual(accepted);
    expect(await footprint(fixture.context)).toEqual(published);
  });

  test("execution-registration-replays-a-producer-that-supplies-no-timestamp", async () => {
    const fixture = await activeFixture("clock-retry");
    // A plan producer that omits `startedAt` gets one from the clock on EVERY
    // call, so the derived snapshot differs between the attempt and its retry.
    // The request hash covers the REVIEWED request, never the derived snapshot:
    // an exact retry stays an exact retry, and the clock cannot turn it into an
    // operation-id collision.
    const request: CatalogExecutionRequest = planRequest({
      context: fixture.context,
      operationId: "op-clock",
      omitStartedAt: true,
    });
    const first = await commitExecutionRegistration({ ...fixture.context, caller: fixture.caller }, { ...request, expected: fixture.rootToken });
    const accepted = await footprint(fixture.context);
    expect(await commitExecutionRegistration({ ...fixture.context, caller: fixture.caller }, { ...request, expected: fixture.rootToken })).toEqual(first);
    expect(await footprint(fixture.context)).toEqual(accepted);
  });

  test("execution-registration-registers-an-iteration-lifecycle-with-its-own-binding-family", async () => {
    const fixture = await activeFixture("iteration");
    const iterationId = "iter-20260921-registration";
    // §4: the row's pointer is the registered plan document, spelled the way the
    // ONE registered-plan path contract accepts it — the file producer and the
    // legacy journal always did; the DB route now resolves it through the same
    // seam, so one intent cannot persist two spellings (E07 fold).
    const row = { id: `${iterationId}-plan`, title: "Iteration row", file: `plans/${iterationId}-plan.md` };
    writePlanDocument(fixture.context.harnessDir, row.id, row.title);
    writeReviewedCompass(fixture.context.harnessDir, iterationId);
    const receipt = await commitExecutionRegistration(
      { ...fixture.context, caller: { ...fixture.caller, workflowId: iterationId } },
      {
        operationId: "op-iteration",
        actor: "project-manager",
        expectedCatalogRevision: 0,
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
        delta: {
          entities: [{ kind: "iteration", id: iterationId, title: iterationId, rootKind: "iterations", relativePath: iterationId }],
          binding: { catalogKind: "iteration", catalogId: iterationId },
        },
        expected: fixture.rootToken,
      },
    );

    const header = await one<{ state_json: string }>(
      fixture.context,
      "select state_json from execution_workflows where workflow_id = ?",
      iterationId,
    );
    expect(JSON.parse(String(header?.state_json))).toMatchObject({
      phase: PREPARE_PHASE,
      compass_ref: "delivery-compass.md",
    });
    expect(receipt).toEqual({ operationId: "op-iteration", workflowId: iterationId, catalogRevision: 1, recovered: false });
    expect((await getCatalog(fixture.context, { kind: "iteration", id: iterationId })).entity).toMatchObject({
      rootKind: "iterations",
      relativePath: iterationId,
    });
    expect(await bindingOf(fixture.context, iterationId)).toMatchObject({
      catalog_kind: "iteration",
      catalog_id: iterationId,
      catalog_revision: 1,
    });
    // The iteration snapshot's own row metadata is the sealed input. The ACTIVE
    // composer canonicalizes the plan pointer before hashing and sealing, while
    // the registration itself never rewrites the catalog plan row.
    const sealed = await sealedInput(fixture.context, row.id, iterationId);
    expect(JSON.parse(String(sealed?.input_json))).toMatchObject({
      plan_id: row.id,
      id: row.id,
      title: row.title,
      file: join(realpathSync(join(fixture.context.harnessDir, "plans")), `${row.id}.md`),
      iteration_refs: ["delivery-compass.md"],
    });
    expect(noJsonRegistrationFiles(fixture.workspace)).toBe(true);
  });

  test("a shipped iteration registration with repeated projects writes one belongs-to link per project (C4)", async () => {
    const fixture = await activeFixture("iteration-projects");
    const iterationId = "iter-20260921-projects";
    const row = { id: `${iterationId}-plan`, title: "Iteration row", file: `plans/${iterationId}-plan.md` };
    writePlanDocument(fixture.context.harnessDir, row.id, row.title);
    writeReviewedCompass(fixture.context.harnessDir, iterationId);
    for (const projectId of ["proj-a", "proj-b"]) {
      await registerCatalogEntity(
        fixture.context,
        { kind: "project", id: projectId, title: projectId, rootKind: "projects", relativePath: projectId },
        { actor: "project-manager", operationId: `register-${projectId}` },
      );
    }
    const context: ExecutionContext = { ...fixture.context, caller: { ...fixture.caller, workflowId: iterationId } };
    await registerShippedCatalogExecution(context, {
      actor: "project-manager",
      workflow: {
        kind: "iteration",
        workflowId: iterationId,
        options: {
          harnessDir: fixture.context.harnessDir,
          compassRef: "delivery-compass.md",
          branch: { base: "main", integration: `iteration/${iterationId}`, target: "main" },
          rows: [row],
          projects: ["proj-a", "proj-b"],
        },
      },
      operationId: "op-iteration-projects",
      expected: fixture.rootToken,
    });
    // One link per project, plus the plan row's membership link.
    const links = collaborationRows<{ from_kind: string; from_id: string; to_kind: string; to_id: string }>(
      fixture.context,
      "select from_kind, from_id, to_kind, to_id from catalog_links order by from_kind, from_id, to_id",
    ).map((link) => `${link.from_kind}:${link.from_id}->${link.to_kind}:${link.to_id}`);
    expect(links).toEqual([
      `iteration:${iterationId}->project:proj-a`,
      `iteration:${iterationId}->project:proj-b`,
      `plan:${row.id}->iteration:${iterationId}`,
    ]);
    // The snapshot's single-project record keeps the first value.
    const header = await one<{ state_json: string }>(
      fixture.context,
      "select state_json from execution_workflows where workflow_id = ?",
      iterationId,
    );
    expect(JSON.parse(String(header?.state_json))).toMatchObject({ project: "proj-a" });
  });

  test("execution-registration-publishes-nothing-when-the-named-compass-is-not-this-iterations", async () => {
    const fixture = await activeFixture("iteration-compass-document");
    const iterationId = "iter-20260921-compass-document";
    const row = { id: `${iterationId}-plan`, title: "Iteration row", file: `plans/${iterationId}-plan.md` };
    writePlanDocument(fixture.context.harnessDir, row.id, row.title);
    // One valid compass, authored for a DIFFERENT iteration, plus a pointer that
    // names no document at all: both are the registration-time mistakes this
    // gate exists for, and neither may leave a row behind.
    writeReviewedCompass(fixture.context.harnessDir, "iter-someone-else", `iterations/${iterationId}/delivery-compass.md`);
    const before = await footprint(fixture.context);
    const attempts = [
      ["another iteration's compass", `iterations/${iterationId}/delivery-compass.md`],
      ["a pointer that names no document", `iterations/${iterationId}/missing-compass.md`],
    ] as const;

    for (const [index, [label, compassRef]] of attempts.entries()) {
      const refusal = await refusalOf(() =>
        commitExecutionRegistration(
          { ...fixture.context, caller: { ...fixture.caller, workflowId: iterationId } },
          {
            operationId: `op-iteration-compass-document-${index}`,
            actor: "project-manager",
            expectedCatalogRevision: 0,
            workflow: {
              kind: "iteration",
              workflowId: iterationId,
              options: {
                harnessDir: fixture.context.harnessDir,
                compassRef,
                branch: { base: "main", integration: `iteration/${iterationId}`, target: "main" },
                rows: [row],
                              },
            },
            delta: {
              entities: [{ kind: "iteration", id: iterationId, title: iterationId, rootKind: "iterations", relativePath: iterationId }],
              binding: { catalogKind: "iteration", catalogId: iterationId },
            },
            expected: fixture.rootToken,
          },
        ),
      );
      expect(`${label} -> ${refusal.code}`).toBe(`${label} -> catalog.registration-invalid`);
    }

    // No workflow row, no plan row, no catalog entity, no binding, no receipt:
    // the refusal rolls the whole ACTIVE transaction back.
    expect(await footprint(fixture.context)).toEqual(before);
    expect(await one(fixture.context, "select workflow_id from execution_workflows where workflow_id = ?", iterationId)).toBeUndefined();
    expect(await one<{ n: number }>(fixture.context, "select count(*) as n from catalog_entities")).toEqual({ n: 0 });
    expect(noJsonRegistrationFiles(fixture.workspace)).toBe(true);
  });

  test("execution-registration-replays-a-pre-upgrade-iteration-committed-under-the-prior-delta-shape", async () => {
    const fixture = await activeFixture("iteration-prior-delta-replay");
    const iterationId = "iter-20260921-prior-delta";
    writeReviewedCompass(fixture.context.harnessDir, iterationId);
    const request = iterationRequest(fixture, iterationId, "op-iteration-prior-delta");
    const context: ExecutionContext = { ...fixture.context, caller: { ...fixture.caller, workflowId: iterationId } };
    // The previous release reviewed a SMALLER delta: the iteration entity and
    // its binding only — plan-row membership entities, their membership links
    // and the project links are published by this version. A receipt recorded
    // under that shape (committed here exactly as the prior producer hashed it)
    // must still replay for an unchanged retry instead of the widened delta
    // turning the retry into `execution.operation-conflict`.
    const priorRequest = {
      ...request,
      delta: {
        entities: [{ kind: "iteration", id: iterationId, title: iterationId, rootKind: "iterations", relativePath: iterationId }],
        binding: { catalogKind: "iteration", catalogId: iterationId },
      },
    } as typeof request;
    const committed = await commitExecutionRegistration(context, { ...priorRequest, expected: fixture.rootToken });
    const accepted = await footprint(fixture.context);

    const shipped = { actor: "project-manager", workflow: request.workflow, operationId: request.operationId };
    expect(await registerShippedCatalogExecution(context, { ...shipped, expected: fixture.rootToken })).toEqual(committed);
    expect(await commitExecutionRegistration(context, { ...priorRequest, expected: fixture.rootToken })).toEqual(committed);
    expect(await footprint(fixture.context)).toEqual(accepted);
  });

  test("execution-registration-replays-a-committed-iteration-whose-compass-was-emptied", async () => {
    const fixture = await activeFixture("iteration-compass-replay");
    const iterationId = "iter-20260921-compass-replay";
    writeReviewedCompass(fixture.context.harnessDir, iterationId);
    const request = iterationRequest(fixture, iterationId, "op-iteration-compass-replay");
    const context: ExecutionContext = { ...fixture.context, caller: { ...fixture.caller, workflowId: iterationId } };
    const shipped = { actor: "project-manager", workflow: request.workflow, operationId: request.operationId };
    const committed = await registerShippedCatalogExecution(context, { ...shipped, expected: fixture.rootToken });
    const accepted = await footprint(fixture.context);

    // The reviewed compass is emptied AFTER the commit: the recorded operation
    // still replays its receipt from both producers instead of re-proving the
    // document the committed intent already proved.
    writeFileSync(join(fixture.context.harnessDir, "delivery-compass.md"), "");
    expect(await registerShippedCatalogExecution(context, { ...shipped, expected: fixture.rootToken })).toEqual(committed);
    expect(
      await commitExecutionRegistration(context, { ...request, expected: fixture.rootToken }),
    ).toEqual(committed);
    expect(await footprint(fixture.context)).toEqual(accepted);

    // A NEW operation id against the same unusable compass is still refused,
    // and the refusal publishes nothing.
    const refusal = await refusalOf(() =>
      registerShippedCatalogExecution(context, { ...shipped, operationId: "op-iteration-compass-replay-new" }),
    );
    expect(refusal.code).toBe("catalog.registration-invalid");
    expect(await footprint(fixture.context)).toEqual(accepted);
  });

  test("execution-registration-replays-a-committed-iteration-whose-documents-were-deleted", async () => {
    const fixture = await activeFixture("iteration-compass-deleted-replay");
    const iterationId = "iter-20260921-compass-deleted";
    writeReviewedCompass(fixture.context.harnessDir, iterationId);
    const request = iterationRequest(fixture, iterationId, "op-iteration-compass-deleted");
    const context: ExecutionContext = { ...fixture.context, caller: { ...fixture.caller, workflowId: iterationId } };
    const shipped = { actor: "project-manager", workflow: request.workflow, operationId: request.operationId };
    const committed = await registerShippedCatalogExecution(context, { ...shipped, expected: fixture.rootToken });
    const accepted = await footprint(fixture.context);

    // The reviewed compass is REMOVED after the commit: the recorded operation
    // still replays its receipt from both producers instead of resolving a
    // document the committed intent already proved.
    rmSync(join(fixture.context.harnessDir, "delivery-compass.md"));
    expect(await registerShippedCatalogExecution(context, { ...shipped, expected: fixture.rootToken })).toEqual(committed);
    expect(await commitExecutionRegistration(context, { ...request, expected: fixture.rootToken })).toEqual(committed);
    expect(await footprint(fixture.context)).toEqual(accepted);

    // A NEW operation id against the now-missing compass is still refused, and
    // the refusal publishes nothing.
    const refusal = await refusalOf(() =>
      registerShippedCatalogExecution(context, { ...shipped, operationId: "op-iteration-compass-deleted-new" }),
    );
    expect(refusal.code).toBe("catalog.registration-invalid");
    expect(await footprint(fixture.context)).toEqual(accepted);

    // The rows' plan documents follow the same rule: a committed registration
    // still replays once its plan markdown is gone, while a new operation id
    // naming that missing document is refused without rows.
    const planDeletedId = "iter-20260921-plan-deleted";
    writeReviewedCompass(fixture.context.harnessDir, planDeletedId);
    const planDeletedRequest = iterationRequest(fixture, planDeletedId, "op-iteration-plan-deleted");
    const planDeletedShipped = {
      actor: "project-manager",
      workflow: planDeletedRequest.workflow,
      operationId: planDeletedRequest.operationId,
    };
    const planDeletedContext: ExecutionContext = { ...fixture.context, caller: { ...fixture.caller, workflowId: planDeletedId } };
    const planDeletedCommitted = await registerShippedCatalogExecution(planDeletedContext, planDeletedShipped);
    const bothAccepted = await footprint(fixture.context);
    rmSync(join(fixture.context.harnessDir, "plans", `${planDeletedId}-plan.md`));
    expect(await registerShippedCatalogExecution(planDeletedContext, planDeletedShipped)).toEqual(planDeletedCommitted);
    expect(await footprint(fixture.context)).toEqual(bothAccepted);
    const planRefusal = await refusalOf(() =>
      registerShippedCatalogExecution(planDeletedContext, { ...planDeletedShipped, operationId: "op-iteration-plan-deleted-new" }),
    );
    expect(planRefusal.code).toBe("plan-path.not-a-file");
    expect(await footprint(fixture.context)).toEqual(bothAccepted);
  });

  test("execution-registration-canonicalizes an in-root compass symlink for ACTIVE iteration registration", async () => {
    const fixture = await activeFixture("iteration-compass-alias");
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
        expectedCatalogRevision: 0,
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
        delta: {
          entities: [{ kind: "iteration", id: iterationId, title: iterationId, rootKind: "iterations", relativePath: iterationId }],
          binding: { catalogKind: "iteration", catalogId: iterationId },
        },
        expected: fixture.rootToken,
      },
    );

    const header = await one<{ state_json: string }>(
      fixture.context,
      "select state_json from execution_workflows where workflow_id = ?",
      iterationId,
    );
    expect(JSON.parse(String(header?.state_json))).toMatchObject({
      phase: PREPARE_PHASE,
      compass_ref: compassRef,
    });
    const sealed = await sealedInput(fixture.context, row.id, iterationId);
    expect(JSON.parse(String(sealed?.input_json))).toMatchObject({
      file: join(realpathSync(join(fixture.context.harnessDir, "plans")), `${row.id}.md`),
      iteration_refs: [compassRef],
    });
    expect(noJsonRegistrationFiles(fixture.workspace)).toBe(true);
  });

  test("execution-registration-replays-a-committed-iteration-whose-compass-alias-dangles", async () => {
    const fixture = await activeFixture("iteration-compass-alias-replay");
    const iterationId = "iter-20260921-compass-alias-replay";
    const compassRef = `iterations/${iterationId}/delivery-compass.md`;
    const compassPath = join(fixture.context.harnessDir, compassRef);
    writeReviewedCompass(fixture.context.harnessDir, iterationId, compassRef);
    // The committed pointer names the reviewed compass through an in-harness
    // symlink: normalizing it resolves the target, so the stored form is the
    // canonical relative pointer while the request keeps the caller's spelling.
    const aliasRef = "compass-alias.md";
    symlinkSync(compassPath, join(fixture.context.harnessDir, aliasRef));
    const row = { id: `${iterationId}-plan`, title: "Iteration row", file: `plans/${iterationId}-plan.md` };
    writePlanDocument(fixture.context.harnessDir, row.id, row.title);
    const context: ExecutionContext = { ...fixture.context, caller: { ...fixture.caller, workflowId: iterationId } };
    const request: IterationExecutionRequest = {
      operationId: "op-iteration-compass-alias-replay",
      actor: "project-manager",
      expectedCatalogRevision: 0,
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
      // The reviewed delta is the shipped producer's own derivation (C2): plan
      // entities plus the membership links, so the commit and producer seams
      // spell one semantic request.
      delta: {
        entities: [
          { kind: "iteration", id: iterationId, title: iterationId, rootKind: "iterations", relativePath: iterationId },
          { kind: "plan", id: row.id, title: row.title, rootKind: "plans", relativePath: `${row.id}.md` },
        ],
        links: [{ from: { kind: "plan", id: row.id }, relation: "belongs-to", to: { kind: "iteration", id: iterationId } }],
        binding: { catalogKind: "iteration", catalogId: iterationId },
      },
    };
    const shipped = { actor: request.actor, workflow: request.workflow, operationId: request.operationId };

    const committed = await commitExecutionRegistration(context, { ...request, expected: fixture.rootToken });
    const accepted = await footprint(fixture.context);

    // The stored pointer is the canonical target, never the alias.
    const header = await one<{ state_json: string }>(
      fixture.context,
      "select state_json from execution_workflows where workflow_id = ?",
      iterationId,
    );
    expect(JSON.parse(String(header?.state_json))).toMatchObject({ compass_ref: compassRef });
    const sealed = await sealedInput(fixture.context, row.id, iterationId);
    expect(JSON.parse(String(sealed?.input_json))).toMatchObject({ iteration_refs: [compassRef] });

    // The target is deleted, leaving the committed alias DANGLING: the same
    // input no longer canonicalizes to the committed pointer, so the retry's
    // identity is its own spelling, and both producers replay the receipt.
    rmSync(compassPath);
    expect(await commitExecutionRegistration(context, { ...request, expected: fixture.rootToken })).toEqual(committed);
    expect(await registerShippedCatalogExecution(context, { ...shipped, expected: fixture.rootToken })).toEqual(committed);
    expect(await footprint(fixture.context)).toEqual(accepted);

    // A NEW operation id against the dangling alias is still refused, and the
    // refusal publishes nothing.
    const shippedRefusal = await refusalOf(() =>
      registerShippedCatalogExecution(context, { ...shipped, operationId: "op-iteration-compass-alias-replay-new" }),
    );
    expect(shippedRefusal.code).toBe("catalog.registration-invalid");
    const commitRefusal = await refusalOf(() =>
      commitExecutionRegistration(context, {
        ...request,
        operationId: "op-iteration-compass-alias-replay-new",
        expected: fixture.rootToken,
      }),
    );
    expect(commitRefusal.code).toBe("catalog.registration-invalid");
    expect(await footprint(fixture.context)).toEqual(accepted);
  });

  test("execution-registration-replays-an-explicit-operation-after-pointer-normalization", async () => {
    const fixture = await activeFixture("iteration-identity-compat");
    const iterationId = "iter-20260921-identity-compat";
    writeReviewedCompass(fixture.context.harnessDir, iterationId);
    const request = iterationRequest(fixture, iterationId, "op-iteration-identity-compat");
    const context: ExecutionContext = { ...fixture.context, caller: { ...fixture.caller, workflowId: iterationId } };
    const committed = await commitExecutionRegistration(context, { ...request, expected: fixture.rootToken });
    const accepted = await footprint(fixture.context);

    // The previous release hashed the plan row's CANONICAL absolute pointer, so
    // a retry that re-spells the same document after the upgrade must still
    // return the saved receipt instead of `execution.operation-conflict`.
    const absoluteRows: IterationExecutionRequest = {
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

    // An alias spelling of the SAME compass canonicalizes to the committed
    // fingerprint: the legacy lookup accepts it on both producers, so a receipt
    // recorded under the canonical spelling still replays.
    symlinkSync(join(fixture.context.harnessDir, "delivery-compass.md"), join(fixture.context.harnessDir, "compass-alias.md"));
    const aliased: IterationExecutionRequest = {
      ...request,
      workflow: { ...request.workflow, options: { ...request.workflow.options, compassRef: "compass-alias.md" } },
    };
    expect(await commitExecutionRegistration(context, { ...aliased, expected: fixture.rootToken })).toEqual(committed);
    expect(
      await registerShippedCatalogExecution(context, {
        actor: aliased.actor,
        workflow: aliased.workflow,
        operationId: aliased.operationId,
      }),
    ).toEqual(committed);
    expect(await footprint(fixture.context)).toEqual(accepted);
  });

  test("execution-registration-replays-a-derived-operation-after-pointer-normalization", async () => {
    const fixture = await activeFixture("iteration-derived-compat");
    const iterationId = "iter-20260921-derived-compat";
    writeReviewedCompass(fixture.context.harnessDir, iterationId);
    const request = iterationRequest(fixture, iterationId, "unused-derived-compat");
    const context: ExecutionContext = { ...fixture.context, caller: { ...fixture.caller, workflowId: iterationId } };
    const first = await registerShippedCatalogExecution(context, { actor: "project-manager", workflow: request.workflow });
    const accepted = await footprint(fixture.context);

    // The derived operation id is the previous release's: it is computed over
    // the canonical plan-row pointers, so re-spelling the same document keeps
    // the id AND the fingerprint it was committed under.
    const absoluteRows = {
      ...request.workflow,
      options: {
        ...request.workflow.options,
        rows: request.workflow.options.rows.map((row) => ({ ...row, file: join(fixture.context.harnessDir, row.file) })),
      },
    };
    const replay = await registerShippedCatalogExecution(context, { actor: "project-manager", workflow: absoluteRows });
    expect(replay.operationId).toBe(first.operationId);
    expect(replay).toEqual(first);
    expect(await footprint(fixture.context)).toEqual(accepted);

    // A derived id through an in-harness compass alias stays stable once the
    // alias dangles: the identity keeps the caller's spelling, so the retry
    // finds its own operation instead of deriving a different one.
    const aliasId = "iter-20260921-derived-alias";
    const compassPath = join(fixture.context.harnessDir, `iterations/${aliasId}/delivery-compass.md`);
    writeReviewedCompass(fixture.context.harnessDir, aliasId, `iterations/${aliasId}/delivery-compass.md`);
    symlinkSync(compassPath, join(fixture.context.harnessDir, "derived-alias.md"));
    const aliasRequest = iterationRequest(fixture, aliasId, "unused-derived-alias");
    const aliasWorkflow = {
      ...aliasRequest.workflow,
      options: { ...aliasRequest.workflow.options, compassRef: "derived-alias.md" },
    };
    const aliasContext: ExecutionContext = { ...fixture.context, caller: { ...fixture.caller, workflowId: aliasId } };
    const aliasFirst = await registerShippedCatalogExecution(aliasContext, { actor: "project-manager", workflow: aliasWorkflow });
    const aliasAccepted = await footprint(fixture.context);
    rmSync(compassPath);
    const aliasReplay = await registerShippedCatalogExecution(aliasContext, { actor: "project-manager", workflow: aliasWorkflow });
    expect(aliasReplay.operationId).toBe(aliasFirst.operationId);
    expect(aliasReplay).toEqual(aliasFirst);
    expect(await footprint(fixture.context)).toEqual(aliasAccepted);
  });

  test("execution-registration-replays-a-derived-operation-recorded-under-the-legacy-id", async () => {
    const fixture = await activeFixture("iteration-derived-legacy-id");
    const iterationId = "iter-20260921-derived-legacy-id";
    const compassRef = `iterations/${iterationId}/delivery-compass.md`;
    writeReviewedCompass(fixture.context.harnessDir, iterationId, compassRef);
    // The non-canonical spelling the previous release recorded: it resolves to
    // the reviewed compass, so the legacy identity form hashes the same intent
    // the canonical spelling does.
    symlinkSync(
      join(fixture.context.harnessDir, compassRef),
      join(fixture.context.harnessDir, "legacy-derived-compass.md"),
    );
    const request = iterationRequest(fixture, iterationId, "unused-derived-legacy-id");
    const context: ExecutionContext = { ...fixture.context, caller: { ...fixture.caller, workflowId: iterationId } };
    const canonicalWorkflow = {
      ...request.workflow,
      options: { ...request.workflow.options, compassRef },
    };

    // The previous release derived its operation id over the CANONICAL identity,
    // so registering the canonical spelling seeds that exact address together
    // with the exact fingerprint it recorded.
    const committed = await registerShippedCatalogExecution(context, {
      actor: "project-manager",
      workflow: canonicalWorkflow,
    });
    const accepted = await footprint(fixture.context);

    // The non-canonical spelling now derives a DIFFERENT live id: only the
    // legacy derived id addresses the recorded receipt, which replays instead
    // of the retry being judged a new (already committed) lifecycle.
    const aliasedWorkflow = {
      ...canonicalWorkflow,
      options: { ...canonicalWorkflow.options, compassRef: "legacy-derived-compass.md" },
    };
    expect(await registerShippedCatalogExecution(context, { actor: "project-manager", workflow: aliasedWorkflow })).toEqual(
      committed,
    );
    expect(await footprint(fixture.context)).toEqual(accepted);

    // A genuinely different intent matches neither derived id: the normal
    // creation rules refuse the already-committed workflow identity.
    const refusal = await refusalOf(() =>
      registerShippedCatalogExecution(context, { actor: "project-manager-alt", workflow: aliasedWorkflow }),
    );
    expect(refusal.code).toBe("execution.not-empty");
    expect(await footprint(fixture.context)).toEqual(accepted);
  });

  test("execution-registration-refuses compass paths outside the ACTIVE iteration harness", async () => {
    const fixture = await activeFixture("iteration-compass-boundary");
    const outsideCompass = join(fixture.workspace, "outside-compass.md");
    writeFileSync(outsideCompass, "# External compass\n");
    symlinkSync(outsideCompass, join(fixture.context.harnessDir, "external-compass.md"));
    const row = { id: "iter-boundary-plan", title: "Iteration row", file: "plans/iter-boundary-plan.md" };
    writePlanDocument(fixture.context.harnessDir, row.id, row.title);
    const before = await footprint(fixture.context);
    const attempts = [
      { id: "iter-boundary-absolute", compassRef: outsideCompass, detail: "resolves outside the harness root" },
      { id: "iter-boundary-symlink", compassRef: "external-compass.md", detail: "escapes the harness root" },
    ];

    for (const [index, attempt] of attempts.entries()) {
      const refusal = await refusalOf(() =>
        commitExecutionRegistration(
          { ...fixture.context, caller: { ...fixture.caller, workflowId: attempt.id } },
          {
            operationId: `op-iteration-compass-boundary-${index}`,
            actor: "project-manager",
            expectedCatalogRevision: 0,
            workflow: {
              kind: "iteration",
              workflowId: attempt.id,
              options: {
                harnessDir: fixture.context.harnessDir,
                compassRef: attempt.compassRef,
                branch: { base: "main", integration: `iteration/${attempt.id}`, target: "main" },
                rows: [row],
                              },
            },
            delta: {
              entities: [{ kind: "iteration", id: attempt.id, title: attempt.id, rootKind: "iterations", relativePath: attempt.id }],
              binding: { catalogKind: "iteration", catalogId: attempt.id },
            },
            expected: fixture.rootToken,
          },
        ),
      );
      expect(refusal.code).toBe("catalog.registration-invalid");
      expect(refusal.message).toContain(attempt.detail);
    }

    expect(await footprint(fixture.context)).toEqual(before);
    expect(noJsonRegistrationFiles(fixture.workspace)).toBe(true);
  });

  test("execution-registration-rolls-back-both-halves-when-the-catalog-publish-refuses", async () => {
    const fixture = await activeFixture("rolls-back");
    // A REAL catalog domain refusal, raised inside the transaction after the
    // first reviewed entity has already been published: this plan id is owned at
    // another location by an earlier writer.
    await registerCatalogEntity(
      fixture.context,
      { kind: "plan", id: PLAN_ID, title: "Registered elsewhere", rootKind: "plans", relativePath: "elsewhere.md" },
      { operationId: "op-seed", actor: "test" },
    );
    const before = await footprint(fixture.context);

    const request = planRequest({
      context: fixture.context,
      operationId: "op-refused",
      expectedCatalogRevision: before.catalog_revision as number,
      entities: [
        { kind: "plan", id: SIDE_PLAN_ID, title: "Side plan", rootKind: "plans", relativePath: `${SIDE_PLAN_ID}.md` },
        { kind: "plan", id: PLAN_ID, title: PLAN_TITLE, rootKind: "plans", relativePath: `${PLAN_ID}.md` },
      ],
      bindingId: PLAN_ID,
    });
    const refusal = await refusalOf(() =>
      commitExecutionRegistration({ ...fixture.context, caller: fixture.caller }, { ...request, expected: fixture.rootToken }),
    );
    expect(refusal.code).toBe("catalog.duplicate");
    expect(refusal.message).toContain("elsewhere.md");

    expect(await footprint(fixture.context)).toEqual({ ...before, effects: (before.effects as number) + 1 });
    expect(
      collaborationRows<{ result_json: string }>(
        fixture.context,
        "select result_json from collaboration_operations where key_space = 'composite'",
      ),
    ).toEqual([{ result_json: expect.stringContaining("catalog.duplicate") }]);
    expect(await bindingOf(fixture.context, WORKFLOW_ID)).toBeUndefined();
    expect((await listCatalog(fixture.context, { kind: "plan" })).total).toBe(1);
    expect((await getCatalog(fixture.context, { kind: "plan", id: PLAN_ID })).entity.relativePath).toBe("elsewhere.md");
    expect(noJsonRegistrationFiles(fixture.workspace)).toBe(true);
  });

  test("execution-registration-replays-an-exact-retry-and-refuses-a-reused-operation-id", async () => {
    const fixture = await activeFixture("replays");
    const receipt = await registerPlanWorkflow(fixture, "op-retry");
    const accepted = await footprint(fixture.context);

    // The identical retry returns the RECORDED receipt and writes nothing — the
    // stale root token it necessarily carries is not re-evaluated, because the
    // first attempt already advanced it.
    expect(await registerPlanWorkflow(fixture, "op-retry")).toEqual(receipt);
    expect(await footprint(fixture.context)).toEqual(accepted);

    // The same id with any other payload is an idempotency-key misuse.
    const collision = await refusalOf(() =>
      commitExecutionRegistration(
        { ...fixture.context, caller: fixture.caller },
        { ...planRequest({ context: fixture.context, operationId: "op-retry", title: "Another plan" }), expected: fixture.rootToken },
      ),
    );
    expect(collision.code).toBe("execution.operation-conflict");
    expect(await footprint(fixture.context)).toEqual(accepted);
  });

  test("execution-registration-refuses-a-stale-root-token-before-writing-anything", async () => {
    const fixture = await activeFixture("stale-root");
    await registerPlanWorkflow(fixture, "op-first");
    const accepted = await footprint(fixture.context);

    // A NEW workflow (so nothing but the CAS can refuse) registering against the
    // root token the first registration consumed.
    const refusal = await refusalOf(() =>
      commitExecutionRegistration(
        { ...fixture.context, caller: { ...fixture.caller, workflowId: WORKFLOW_ID_ALT } },
        {
          ...planRequest({ context: fixture.context, operationId: "op-stale-root", workflowId: WORKFLOW_ID_ALT, expectedCatalogRevision: 1 }),
          expected: fixture.rootToken,
        },
      ),
    );
    expect(refusal.code).toBe("execution.stale-token");
    expect(await footprint(fixture.context)).toEqual(accepted);
    expect(noJsonRegistrationFiles(fixture.workspace)).toBe(true);
  });

  test("execution-registration-refuses-a-stale-catalog-revision", async () => {
    const fixture = await activeFixture("stale-catalog");
    await registerPlanWorkflow(fixture, "op-first");
    const accepted = await footprint(fixture.context);
    const rootToken = (await readExecutionState(fixture.context)).token;

    const refusal = await refusalOf(() =>
      commitExecutionRegistration(
        { ...fixture.context, caller: { ...fixture.caller, workflowId: WORKFLOW_ID_THIRD } },
        {
          ...planRequest({
            context: fixture.context,
            operationId: "op-stale-catalog",
            workflowId: WORKFLOW_ID_THIRD,
            expectedCatalogRevision: 99,
          }),
          expected: rootToken,
        },
      ),
    );
    expect(refusal.code).toBe("catalog.revision-conflict");
    expect(await footprint(fixture.context)).toEqual({ ...accepted, effects: (accepted.effects as number) + 1 });
  });

  test("execution-registration-refuses-a-legacy-pending-operation-with-abort-recovery", async () => {
    const fixture = await activeFixture("pending-legacy");
    await plantPendingLegacyOperation(fixture.context, "op-legacy-pending", WORKFLOW_ID);
    const before = await footprint(fixture.context);

    const refusal = await refusalOf(() => registerPlanWorkflow(fixture, "op-db-registration"));
    expect(refusal.code).toBe("catalog.registration-pending");
    expect(refusal.message).toContain("op-legacy-pending");
    expect(refusal.message).toContain("mstar catalog reconcile --abort");
    expect(refusal.message).not.toContain("mstar catalog purge-registration");
    expect(refusal.message).not.toContain("root-visible");

    expect(await footprint(fixture.context)).toEqual(before);
    expect(noJsonRegistrationFiles(fixture.workspace)).toBe(true);
    expect((await listCatalog(fixture.context, {})).total).toBe(0);
  });

  test("execution-registration-keeps-the-stale-root-token-conflict-ahead-of-the-combined-journal", async () => {
    const fixture = await activeFixture("pending-combined-stale-root");
    await registerPlanWorkflow(fixture, "op-first");
    await plantPendingLegacyOperation(fixture.context, "op-combined-pending", WORKFLOW_ID_ALT);
    const accepted = await footprint(fixture.context);

    const refusal = await refusalOf(() =>
      commitExecutionRegistration(
        { ...fixture.context, caller: { ...fixture.caller, workflowId: WORKFLOW_ID_ALT } },
        {
          ...planRequest({ context: fixture.context, operationId: "op-combined-stale", workflowId: WORKFLOW_ID_ALT }),
          expected: fixture.rootToken,
        },
      ),
    );
    expect(refusal.code).toBe("execution.stale-token");
    expect(await footprint(fixture.context)).toEqual(accepted);
  });

  test("execution-registration-refuses-a-split-owner-journal-inside-the-transaction", async () => {
    const fixture = await activeFixture("pending-split");
    const fenced = new DatabaseSync(join(fixture.harnessRoot, "store.db"));
    try {
      fenced.exec("drop table catalog_operations");
    } finally {
      fenced.close();
    }
    const lane = new DatabaseSync(resolveCollaborationLocation(fixture.context).dbPath);
    try {
      lane.prepare(
        "insert into catalog_operations(operation_id, request_hash, phase, catalog_delta_json, before_versions_json, after_versions_json, result_json, created_at, updated_at) values (?, 'hash', 'prepared', ?, '{}', '{}', null, ?, ?)",
      ).run("op-split-pending", JSON.stringify({ workflow: { workflowId: WORKFLOW_ID } }), TS, TS);
    } finally {
      lane.close();
    }
    const before = await footprint(fixture.context);

    const refusal = await refusalOf(() => registerPlanWorkflow(fixture, "op-split-registration"));
    expect(refusal.code).toBe("catalog.registration-pending");
    expect(refusal.message).toContain("op-split-pending");
    expect(await footprint(fixture.context)).toEqual(before);
    expect(noJsonRegistrationFiles(fixture.workspace)).toBe(true);

    await registerPlanWorkflow(fixture, "op-split-first", PLAN_ID, WORKFLOW_ID_ALT);
    const stale = await refusalOf(() =>
      commitExecutionRegistration(
        { ...fixture.context, caller: { ...fixture.caller, workflowId: WORKFLOW_ID } },
        {
          ...planRequest({ context: fixture.context, operationId: "op-split-stale", planId: SIDE_PLAN_ID }),
          expected: fixture.rootToken,
        },
      ),
    );
    expect(stale.code).toBe("execution.stale-token");
  });

  test("execution-registration-refuses-a-split-owner-journal-committed-after-the-owner-read", async () => {
    const fixture = await activeFixture("pending-split-gap");
    const fenced = new DatabaseSync(join(fixture.harnessRoot, "store.db"));
    try {
      fenced.exec("drop table catalog_operations");
    } finally {
      fenced.close();
    }
    const before = await footprint(fixture.context);
    let seamRan = false;
    setRegistrationJournalGapForTest(() => {
      seamRan = true;
      const lane = new DatabaseSync(resolveCollaborationLocation(fixture.context).dbPath);
      try {
        lane.prepare(
          "insert into catalog_operations(operation_id, request_hash, phase, catalog_delta_json, before_versions_json, after_versions_json, result_json, created_at, updated_at) values (?, 'hash', 'execution-written', ?, '{}', '{}', null, ?, ?)",
        ).run("op-split-gap", JSON.stringify({ workflow: { workflowId: WORKFLOW_ID } }), TS, TS);
      } finally {
        lane.close();
      }
    });
    try {
      const refusal = await refusalOf(() => registerPlanWorkflow(fixture, "op-split-gap-registration"));
      expect(seamRan).toBe(true);
      expect(refusal.code).toBe("catalog.registration-pending");
      expect(refusal.message).toContain("op-split-gap");
      const lane = new DatabaseSync(resolveCollaborationLocation(fixture.context).dbPath);
      try {
        lane.prepare("delete from catalog_operations where operation_id = 'op-split-gap'").run();
      } finally {
        lane.close();
      }
      expect(await footprint(fixture.context)).toEqual(before);
      expect(noJsonRegistrationFiles(fixture.workspace)).toBe(true);
    } finally {
      setRegistrationJournalGapForTest(undefined);
    }
  });

  test("execution-registration-closes-the-split-lane-when-the-witness-stamp-refuses", async () => {
    const fixture = await activeFixture("stamp-refusal-lane");
    const fenced = new DatabaseSync(join(fixture.harnessRoot, "store.db"));
    try {
      fenced.exec("drop table catalog_operations");
    } finally {
      fenced.close();
    }
    const lanePath = resolveCollaborationLocation(fixture.context).dbPath;
    rmSync(join(fixture.harnessRoot, "collaboration-binding.json"));

    const driver = createRequire(import.meta.url)("node:sqlite") as { DatabaseSync: new (...args: unknown[]) => object };
    const realDatabaseSync = driver.DatabaseSync;
    const laneHandles: object[] = [];
    const closedHandles: object[] = [];
    const driverPrototype: { close(this: object): void } = DatabaseSync.prototype;
    const realClose = driverPrototype.close;
    const constructorSpy = spyOn(driver, "DatabaseSync").mockImplementation(((...args: unknown[]) => {
      const handle = new realDatabaseSync(...args);
      if (args[0] === lanePath) laneHandles.push(handle);
      return handle;
    }) as never);
    const closeSpy = spyOn(driverPrototype, "close").mockImplementation(function (this: object) {
      closedHandles.push(this);
      return realClose.call(this);
    });
    try {
      const refusal = await refusalOf(() => registerPlanWorkflow(fixture, "op-stamp-refusal"));
      expect(refusal.code).toBe("collaboration.stale-binding");
    } finally {
      constructorSpy.mockRestore();
      closeSpy.mockRestore();
    }
    expect(laneHandles.length).toBeGreaterThan(0);
    for (const handle of laneHandles) expect(closedHandles).toContain(handle);
  });

});

/* ------------------------------------------------------------------------ *
 * Frozen catalog coexistence
 * ------------------------------------------------------------------------ */
describe("execution-registration \u2014 frozen input remains authoritative after catalog edits", () => {
  test("catalog edits do not move the accepted plan input, pin, binding, or replay receipt across a source reopen", async () => {
    const fixture = await activeFixture("frozen-catalog-reopen");
    const receipt = await registerPlanWorkflow(fixture, "op-frozen-source");
    const frozenBefore = await sealedInput(fixture.context, PLAN_ID);
    const bindingBefore = await bindingOf(fixture.context, WORKFLOW_ID);

    await updateCatalogEntity(
      fixture.context,
      { kind: "plan", id: PLAN_ID },
      { title: "Catalog title changed after acceptance" },
      1,
      { operationId: "op-frozen-catalog-edit", actor: "project-manager" },
    );
    expect((await getCatalog(fixture.context, { kind: "plan", id: PLAN_ID })).entity).toMatchObject({
      title: "Catalog title changed after acceptance",
      revision: 2,
    });
    expect(bindingBefore?.catalog_revision).toBe(1);

    expect(await sealedInput(fixture.context, PLAN_ID)).toEqual(frozenBefore);
    expect(await bindingOf(fixture.context, WORKFLOW_ID)).toEqual(bindingBefore);

    const reopened = await openStore(fixture.context, "read");
    reopened.close();
    expect(await sealedInput(fixture.context, PLAN_ID)).toEqual(frozenBefore);
    expect(await bindingOf(fixture.context, WORKFLOW_ID)).toEqual(bindingBefore);
    expect(await registerPlanWorkflow(fixture, "op-frozen-source")).toEqual(receipt);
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
    const sparse: CatalogExecutionRequest = {
      ...reviewed,
      workflow: {
        kind: "plan",
        workflowId: WORKFLOW_ID,
        options: { ...reviewed.workflow.options, plan: { ...selection, id: undefined, title: undefined } },
      },
    };
    expect(await commitExecutionRegistration({ ...fixture.context, caller: fixture.caller }, { ...sparse, expected: fixture.rootToken })).toMatchObject({
      workflowId: WORKFLOW_ID,
      recovered: false,
    });

    // The row the DB holds IS E06a's published derivation of the selected
    // document — this route composes it, it does not read the caller's fields a
    // second time — and the derivation names the document as the source of every
    // omitted field, which is the provenance the sparse route reports.
    const derived = derivePlanRegistration({ harnessDir: fixture.context.harnessDir, plan: selection });
    const row = await one<{ state_json: string }>(
      fixture.context,
      "select state_json from execution_plans where workflow_id = ? and plan_id = ?",
      WORKFLOW_ID,
      PLAN_ID,
    );
    expect(JSON.parse(String(row?.state_json))).toEqual({ ...derived.plan, status: "Todo" });
    expect(derived.resolvedFrom.map((source) => source.path)).toEqual(["plan.file", "plan.id", "plan.title"]);
    for (const source of derived.resolvedFrom) expect(source.source).toContain(derived.plan.file);

    // Exactly one registration effect, and no file-protocol byte beside it.
    expect(await footprint(fixture.context)).toMatchObject({
      root_revision: 2,
      store_revision: 1,
      catalog_revision: 1,
      workflows: 1,
      registry: 1,
      plans: 1,
      inputs: 1,
      operations: 1,
      entities: 1,
      links: 0,
      bindings: 1,
      pending: 0,
    });
    expect(noJsonRegistrationFiles(fixture.workspace)).toBe(true);
  });

  test("registration recovery \u2014 an iteration registered without a phase derives Prepare at creation (A04/R3)", async () => {
    const fixture = await activeFixture("iteration-phase");
    const iterationId = "iter-20260921-phase";
    // §4: an iteration row pointer is the registered plan document, resolved by
    // the ONE registered-plan path contract — the same spelling the file producer
    // and the legacy journal accept (E07 folded the DB route onto that seam).
    const row = { id: `${iterationId}-plan`, title: "Iteration row", file: `plans/${iterationId}-plan.md` };
    writePlanDocument(fixture.context.harnessDir, row.id, row.title);
    writeReviewedCompass(fixture.context.harnessDir, iterationId);
    // No phase is declared anywhere in this request: the producer derives the
    // phase a genuinely unstarted iteration factually sits in.
    await commitExecutionRegistration(
      { ...fixture.context, caller: { ...fixture.caller, workflowId: iterationId } },
      {
        operationId: "op-iteration-phase",
        actor: "project-manager",
        expectedCatalogRevision: 0,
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
        delta: {
          entities: [{ kind: "iteration", id: iterationId, title: iterationId, rootKind: "iterations", relativePath: iterationId }],
          binding: { catalogKind: "iteration", catalogId: iterationId },
        },
        expected: fixture.rootToken,
      },
    );

    // The header the DB stored carries the derived Prepare, and the authority
    // read reports it — so the registered iteration is reachable in Prepare
    // without a phase ever being written by a caller.
    const header = await one<{ state_json: string }>(
      fixture.context,
      "select state_json from execution_workflows where workflow_id = ?",
      iterationId,
    );
    expect(JSON.parse(String(header?.state_json)).phase).toBe(PREPARE_PHASE);
    const state = await readExecutionState(fixture.context);
    expect(state.data.workflows.find((workflow) => workflow.state.id === iterationId)?.state.phase).toBe(PREPARE_PHASE);
    expect(noJsonRegistrationFiles(fixture.workspace)).toBe(true);
  });

  test("semantic replay \u2014 a retry re-reads the store and replays the recorded receipt (A05/R6)", async () => {
    const fixture = await activeFixture("semantic-replay");
    const request = planRequest({ context: fixture.context, operationId: "op-semantic-replay" });
    const accepted = await commitExecutionRegistration({ ...fixture.context, caller: fixture.caller }, { ...request, expected: fixture.rootToken });
    const published = await footprint(fixture.context);

    // The retry after a lost response: the caller re-read the store, so it
    // presents the CURRENT root token and the catalog revision its own first
    // attempt published. Both are transport freshness, not a new intent, so the
    // retry converges on the recorded receipt instead of becoming a second
    // registration.
    const current = await readExecutionState(fixture.context);
    const reRead = await one<{ catalog_revision: number }>(fixture.context, "select catalog_revision from store_meta where id = 1");
    expect(
      await commitExecutionRegistration(
        { ...fixture.context, caller: fixture.caller },
        { ...request, expectedCatalogRevision: reRead?.catalog_revision ?? -1, expected: current.token },
      ),
    ).toEqual(accepted);
    expect(await footprint(fixture.context)).toEqual(published);
    expect((await one<{ n: number }>(fixture.context, "select count(*) as n from execution_operations"))?.n).toBe(1);
    expect(noJsonRegistrationFiles(fixture.workspace)).toBe(true);
  });

  test("semantic replay \u2014 a re-read token does not launder a different registration intent (A13)", async () => {
    const fixture = await activeFixture("semantic-conflict");
    await registerPlanWorkflow(fixture, "op-semantic-conflict");
    const published = await footprint(fixture.context);
    const current = await readExecutionState(fixture.context);
    const reRead = catalogRevisionOf(fixture.context);

    // Same operation id, current tokens — but a different reviewed producer call
    // and delta. Transport freshness is excluded from the fingerprint, the
    // business intent is not.
    const refusal = await refusalOf(() =>
      commitExecutionRegistration(
        { ...fixture.context, caller: fixture.caller },
        {
          ...planRequest({ context: fixture.context, operationId: "op-semantic-conflict", title: "Another plan" }),
          expectedCatalogRevision: reRead,
          expected: current.token,
        },
      ),
    );
    expect(refusal.code).toBe("execution.operation-conflict");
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
    let stale: { code?: unknown; details?: { recoveryFacts?: { unresolved?: Array<{ component?: unknown; path?: unknown; code?: unknown }> } } } = {};
    try {
      await commitExecutionRegistration({ ...fixture.context, caller: fixture.caller }, { ...request, expected: fixture.rootToken });
      throw new Error("expected a refusal");
    } catch (error) {
      stale = error as typeof stale;
    }
    expect(stale.code).toBe("store.stale-epoch");
    expect(stale.details?.recoveryFacts?.unresolved?.[0]).toMatchObject({ component: "authority", path: "epoch", code: "store.stale-epoch" });
    expect(await footprint(fixture.context)).toEqual(published);

    // Nor is the old-epoch receipt served under the new generation: the same
    // operation id is simply no longer recorded there, so the retry is the
    // honest create-only refusal — no second row, revision or receipt.
    const reRead = catalogRevisionOf(fixture.context);
    const fresh = await refusalOf(() =>
      commitExecutionRegistration(
        { ...fixture.context, caller: fixture.caller },
        { ...request, expectedCatalogRevision: reRead, expected: current.token },
      ),
    );
    expect(fresh.code).toBe("execution.not-empty");
    expect(await footprint(fixture.context)).toEqual(published);
  });

  test("interrupted registration \u2014 an interruption before the commit leaves nothing and the retry converges on one registration (A05/A28)", async () => {
    const fixture = await activeFixture("interrupted-registration");
    const reviewed = planRequest({ context: fixture.context, operationId: "op-interrupted" });
    const before = await footprint(fixture.context);

    const interrupted = await refusalOf(() =>
      commitExecutionRegistration(
        { ...fixture.context, caller: fixture.caller },
        { ...reviewed, expectedCatalogRevision: 4, expected: fixture.rootToken },
      ),
    );
    expect(interrupted.code).toBe("catalog.revision-conflict");
    expect(await footprint(fixture.context)).toEqual({ ...before, effects: (before.effects as number) + 1 });
    const declined = await footprint(fixture.context);

    expect(
      await refusalOf(() =>
        commitExecutionRegistration(
          { ...fixture.context, caller: fixture.caller },
          { ...reviewed, expectedCatalogRevision: 4, expected: fixture.rootToken },
        ),
      ),
    ).toMatchObject({ code: "catalog.revision-conflict" });
    expect(await footprint(fixture.context)).toEqual(declined);

    const accepted = await commitExecutionRegistration(
      { ...fixture.context, caller: fixture.caller },
      { ...planRequest({ context: fixture.context, operationId: "op-interrupted-retry" }), expected: fixture.rootToken },
    );
    const registered = await footprint(fixture.context);
    expect(registered).toMatchObject({
      root_revision: 2,
      store_revision: 1,
      catalog_revision: 1,
      collaboration_revision: 1,
      effects: 2,
      workflows: 1,
      registry: 1,
      plans: 1,
      inputs: 1,
      operations: 1,
      entities: 1,
      bindings: 1,
      pending: 0,
    });
    const header = await one<{ state_json: string }>(fixture.context, "select state_json from execution_workflows where workflow_id = ?", WORKFLOW_ID);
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
        { ...planRequest({ context: fixture.context, operationId: "op-interrupted-retry" }), expectedCatalogRevision: catalogRevisionOf(fixture.context), expected: current.token },
      ),
    ).toEqual(accepted);
    expect(await footprint(fixture.context)).toEqual(registered);
    expect(noJsonRegistrationFiles(fixture.workspace)).toBe(true);
  });
  test("shipped registration derives the CAS inputs and commits through the ACTIVE transaction", async () => {
    const fixture = await activeFixture("shipped-registration");
    const reviewed = planRequest({ context: fixture.context, operationId: "unused-shipped-operation" });
    const context: ExecutionContext = { ...fixture.context, caller: fixture.caller };
    const receipt = await registerShippedCatalogExecution(context, {
      actor: "project-manager",
      workflow: reviewed.workflow,
      expected: fixture.rootToken,
      expectedCatalogRevision: 0,
    });

    expect(receipt).toMatchObject({ workflowId: WORKFLOW_ID, catalogRevision: 1, recovered: false });
    expect(receipt.operationId).toMatch(/^op-[a-f0-9]{24}$/);
    expect(await footprint(fixture.context)).toMatchObject({
      workflows: 1,
      registry: 1,
      catalog_revision: 1,
      operations: 1,
      entities: 1,
      bindings: 1,
      pending: 0,
    });
    expect(noJsonRegistrationFiles(fixture.workspace)).toBe(true);
  });

  test("shipped registration replays an identical retry that re-presents its ORIGINAL constraints", async () => {
    const fixture = await activeFixture("shipped-registration-replay");
    const reviewed = planRequest({ context: fixture.context, operationId: "unused-shipped-replay" });
    const context: ExecutionContext = { ...fixture.context, caller: fixture.caller };
    // The reviewed constraints the caller held before the lost response: the
    // registration advances both, so a retry carrying them is exactly the case
    // that must replay through the recorded receipt, not be judged stale.
    const constraints = { actor: "project-manager", workflow: reviewed.workflow, expected: fixture.rootToken, expectedCatalogRevision: 0 };
    const accepted = await registerShippedCatalogExecution(context, constraints);
    const registered = await footprint(fixture.context);
    expect(registered).toMatchObject({ root_revision: 2, catalog_revision: 1, operations: 1 });

    // Same operation id (derived), same original constraints: replayed.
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
    const staleRoot = await refusalOf(() =>
      registerShippedCatalogExecution(context, { actor: "project-manager", workflow: second.workflow, expected: fixture.rootToken }),
    );
    expect(staleRoot.code).toBe("execution.stale-token");
    expect(staleRoot.message).toContain("mstar status validate");

    const current = await readExecutionState(fixture.context);
    const staleCatalog = await refusalOf(() =>
      registerShippedCatalogExecution(context, {
        actor: "project-manager",
        workflow: second.workflow,
        expected: current.token,
        expectedCatalogRevision: 0,
      }),
    );
    expect(staleCatalog.code).toBe("catalog.revision-conflict");
    expect(staleCatalog.message).toContain("omit the catalog expectation");
  });
});

async function simulateInterruptedFinalization(
  context: StoreContext,
  operationId: string,
  workflowId: string,
): Promise<void> {
  await fixtureWrite(context, "delete from execution_operations where operation_id = ?", operationId);
  await fixtureWrite(context, "delete from catalog_execution_bindings where workflow_id = ?", workflowId);
  await fixtureWrite(context, "delete from execution_inputs where workflow_id = ?", workflowId);
  await fixtureWrite(context, "delete from execution_plans where workflow_id = ?", workflowId);
  await fixtureWrite(context, "delete from execution_registry where workflow_id = ?", workflowId);
  await fixtureWrite(context, "delete from execution_workflows where workflow_id = ?", workflowId);
  await fixtureWrite(
    context,
    "update execution_collaboration_intents set phase = 'prepared', receipt_json = null, updated_at = ? where operation_id = ?",
    TS,
    operationId,
  );
}

describe("collaboration registration replay", () => {
  test("collaboration registration replay \u2014 the witness preflight refuses a lane that is not active, before any reservation", async () => {
    const fixture = await activeFixture("replay-witness");
    const location = resolveCollaborationLocation(fixture.context);
    const before = await footprint(fixture.context);
    const db = new DatabaseSync(location.dbPath);
    try {
      db.prepare("update collaboration_meta set authority_state = 'staged', activated_at = null where id = 1").run();
    } finally {
      db.close();
    }
    try {
      const refused = await refusalOf(() => registerPlanWorkflow(fixture, "op-witness-staged"));
      expect(refused.code).toBe("collaboration.not-active");
    } finally {
      const restore = new DatabaseSync(location.dbPath);
      try {
        restore.prepare("update collaboration_meta set authority_state = 'active', activated_at = ? where id = 1").run(TS);
      } finally {
        restore.close();
      }
    }
    expect(await one<{ n: number }>(fixture.context, "select count(*) as n from execution_collaboration_intents")).toEqual({ n: 0 });
    expect(await footprint(fixture.context)).toEqual(before);
    expect(noJsonRegistrationFiles(fixture.workspace)).toBe(true);
  });

  test("collaboration registration replay \u2014 changed operands cannot reinterpret the pending payload, and the original resumes from its frozen catalog facts", async () => {
    const fixture = await activeFixture("replay-interrupted");
    const reviewed = planRequest({ context: fixture.context, operationId: "op-replay-interrupted" });
    const accepted = await commitExecutionRegistration(
      { ...fixture.context, caller: fixture.caller },
      { ...reviewed, expected: fixture.rootToken },
    );
    const published = await footprint(fixture.context);

    await simulateInterruptedFinalization(fixture.context, "op-replay-interrupted", WORKFLOW_ID);
    expect(await footprint(fixture.context)).toMatchObject({ workflows: 0, entities: 1, catalog_revision: 1, effects: 1 });

    const interrupted = await readExecutionState(fixture.context);
    const changed = await refusalOf(() =>
      commitExecutionRegistration(
        { ...fixture.context, caller: fixture.caller },
        { ...reviewed, actor: "project-manager-alt", expected: interrupted.token },
      ),
    );
    expect(changed.code).toBe("execution.operation-conflict");
    expect(await footprint(fixture.context)).toMatchObject({ workflows: 0, entities: 1, catalog_revision: 1, effects: 1 });

    const current = await readExecutionState(fixture.context);
    const resumed = await commitExecutionRegistration(
      { ...fixture.context, caller: fixture.caller },
      { ...reviewed, expectedCatalogRevision: 99, expected: current.token },
    );
    expect(resumed).toEqual(accepted);
    const finalized = await footprint(fixture.context);
    expect(finalized).toMatchObject({
      workflows: 1,
      registry: 1,
      plans: 1,
      inputs: 1,
      operations: 1,
      entities: 1,
      links: published.links,
      catalog_revision: 1,
      collaboration_revision: 1,
      effects: 1,
      pending: 0,
    });
    expect(await bindingOf(fixture.context, WORKFLOW_ID)).toMatchObject({ catalog_revision: 1, catalog_id: PLAN_ID });

    const after = await readExecutionState(fixture.context);
    expect(
      await commitExecutionRegistration(
        { ...fixture.context, caller: fixture.caller },
        { ...reviewed, expectedCatalogRevision: catalogRevisionOf(fixture.context), expected: after.token },
      ),
    ).toEqual(accepted);
    expect(await footprint(fixture.context)).toEqual(finalized);
  });

  test("collaboration registration replay \u2014 the shipped entry resolves the pending operation before enforcing a new-attempt catalog expectation", async () => {
    const fixture = await activeFixture("replay-shipped-pending");
    const reviewed = planRequest({ context: fixture.context, operationId: "unused-shipped-pending" });
    const context: ExecutionContext = { ...fixture.context, caller: fixture.caller };
    const accepted = await registerShippedCatalogExecution(context, {
      actor: "project-manager",
      workflow: reviewed.workflow,
      expected: fixture.rootToken,
      expectedCatalogRevision: 0,
    });
    await simulateInterruptedFinalization(fixture.context, accepted.operationId, WORKFLOW_ID);
    const pending = await readExecutionState(fixture.context);
    const resumed = await registerShippedCatalogExecution(context, {
      actor: "project-manager",
      workflow: reviewed.workflow,
      expected: pending.token,
      expectedCatalogRevision: 0,
    });
    expect(resumed).toEqual(accepted);
    expect(await footprint(fixture.context)).toMatchObject({
      workflows: 1,
      registry: 1,
      plans: 1,
      inputs: 1,
      operations: 1,
      entities: 1,
      catalog_revision: 1,
      collaboration_revision: 1,
      effects: 1,
      pending: 0,
    });
    const fresh = await readExecutionState(fixture.context);
    await expect(
      registerShippedCatalogExecution(context, {
        actor: "project-manager",
        workflow: planRequest({ context: fixture.context, operationId: "unused-shipped-pending-2", workflowId: WORKFLOW_ID_ALT }).workflow,
        expected: fresh.token,
        expectedCatalogRevision: 0,
      }),
    ).rejects.toMatchObject({ code: "catalog.revision-conflict" });
  });
});

function remotePlanWorkflow(
  context: StoreContext,
  input: { planId: string; title: string; workflowId: string; project?: string },
): RegisterPlanWorkflowOptions {
  writePlanDocument(context.harnessDir, input.planId, input.title);
  return {
    harnessDir: context.harnessDir,
    plan: { id: input.planId, title: input.title, file: `plans/${input.planId}.md` },
    deliveryKind: "development",
    branchWork: `feature/${input.workflowId}`,
    branchTarget: "main",
    project: input.project ?? REMOTE_IDS.projectId,
    startedAt: TS,
  };
}

function remoteIterationWorkflow(
  context: StoreContext,
  input: { iterationId: string; rows: Array<{ planId: string; title: string }> },
): RegisterIterationWorkflowOptions {
  const compassRef = writeReviewedCompass(context.harnessDir, input.iterationId);
  return {
    harnessDir: context.harnessDir,
    compassRef,
    branch: { base: "main", integration: `iteration/${input.iterationId}`, target: "main" },
    rows: input.rows.map((row) => {
      writePlanDocument(context.harnessDir, row.planId, row.title);
      return { id: row.planId, title: row.title, file: `plans/${row.planId}.md` };
    }),
    project: REMOTE_IDS.projectId,
    startedAt: TS,
  };
}

type RemoteFixture = Readonly<{
  scope: ReturnType<typeof createRemoteScope>;
  commit: string;
  context: StoreContext;
  caller: ExecutionCaller;
  token: ExecutionToken;
}>;

async function remoteFixture(label: string): Promise<RemoteFixture> {
  const scope = createRemoteScope(ROOT, label);
  const commit = scope.publish();
  const context = scope.context();
  await bindRemoteAuthority(context, scope.batch(commit));
  const check = positiveCheck();
  await ingestRemoteObservation(context, submission(commit, check, completeSnapshot(check), 0));
  await initializeStore(context).then((handle) => handle.close());
  const state = await readExecutionState(context);
  return {
    scope,
    commit,
    context,
    caller: { sessionId: COORDINATOR_ID, role: "coordinator", workflowId: WORKFLOW_ID },
    token: state.token,
  };
}

function outboxRows(context: StoreContext): Array<Record<string, unknown>> {
  const db = new DatabaseSync(resolveCollaborationLocation(context).dbPath);
  try {
    return db
      .prepare("select operation_id, state, request_json from remote_outbox order by created_at, operation_id")
      .all() as Array<Record<string, unknown>>;
  } finally {
    db.close();
  }
}

function registrationContext(fixture: RemoteFixture, workflowId: string): ExecutionContext {
  return { ...fixture.context, caller: { ...fixture.caller, workflowId } };
}

function detailsOf(error: unknown): Record<string, unknown> {
  if (error === null || typeof error !== "object" || !("details" in error)) return {};
  const details = error.details;
  return details !== null && typeof details === "object" ? (details as Record<string, unknown>) : {};
}

async function observedRevision(context: StoreContext): Promise<number> {
  const db = new DatabaseSync(resolveCollaborationLocation(context).dbPath);
  try {
    const row = db
      .prepare("select revision from remote_observations where project_key = ? order by revision desc limit 1")
      .get(REMOTE_IDS.projectId) as { revision?: unknown } | undefined;
    return typeof row?.revision === "number" ? row.revision : 0;
  } finally {
    db.close();
  }
}

async function reobserveConfirmed(fixture: RemoteFixture, operationId: string): Promise<void> {
  const read = await readRemoteIntent(fixture.context, operationId);
  if (read.event === null) throw new Error(`fixture: confirmed operation ${operationId} discloses no event`);
  const check = positiveCheck();
  const base = completeSnapshot(check);
  await ingestRemoteObservation(
    fixture.context,
    submission(
      fixture.commit,
      check,
      { ...base, project: { ...base.project, head: [remoteEventHead(read.event)] } },
      await observedRevision(fixture.context),
    ),
  );
}

async function intentPhases(context: StoreContext, operationId: string): Promise<string[]> {
  const handle = await openStore(context, "read");
  try {
    const rows = handle.db
      .prepare("select phase from execution_collaboration_intents where operation_id = ? order by created_at")
      .all(operationId) as Array<{ phase?: unknown }>;
    return rows.map((row) => String(row.phase));
  } finally {
    handle.close();
  }
}

function canonicalIntentForHash(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(canonicalIntentForHash);
  if (value === null || typeof value !== "object") return value;
  const envelope: Record<string, unknown> = {};
  for (const [key, entry] of Object.entries(value as Record<string, unknown>)) {
    if (entry !== undefined) envelope[key] = canonicalIntentForHash(entry);
  }
  return envelope;
}

function derivedOperationIdForTest(
  actor: string,
  workflow: CatalogExecutionWorkflow,
  delta: CatalogExecutionCatalogDelta,
): string {
  return `op-${createHash("sha256").update(stableJson({ actor, workflow, delta }), "utf8").digest("hex").slice(0, 24)}`;
}

/**
 * The producer's request fingerprint, reproduced so a seeded legacy reservation carries the live hash.
 * see docs/specs/architecture/collaboration-authority.md
 */
function registrationHashForTest(caller: ExecutionCaller, request: CatalogExecutionRequest): string {
  return semanticRequestHash({
    operation: "commitExecutionRegistration",
    address: { workflow_id: request.workflow.workflowId },
    caller,
    intent: selectSemanticFields(canonicalIntentForHash(request), ["actor", "workflow", "delta"]),
  });
}

function legacyRemoteRequest(
  fixture: RemoteFixture,
  operationId: string,
  planId: string,
  title: string,
  workflowId = WORKFLOW_ID,
): CatalogExecutionRequest & { expected: ExecutionToken } {
  return {
    operationId,
    actor: "project-manager",
    expectedCatalogRevision: 0,
    workflow: {
      kind: "plan",
      workflowId,
      options: remotePlanWorkflow(fixture.context, { planId, title, workflowId }),
    },
    delta: {
      entities: [{ kind: "plan", id: planId, title, rootKind: "plans", relativePath: `${planId}.md` }],
      binding: { catalogKind: "plan", catalogId: planId },
    },
    expected: fixture.token,
  };
}

/**
 * Seed the exact state a previous release left behind: one prepared
 * `execution-register` reservation plus its frozen provider intent. Production
 * primitives build both rows, so the seeded reservation is the real on-disk
 * shape the resume path must settle.
 * see docs/specs/architecture/collaboration-authority.md
 */
async function seedPreparedRemoteRegistration(
  fixture: RemoteFixture,
  request: CatalogExecutionRequest,
  options: { freeze?: boolean; requestHash?: string } = {},
): Promise<{ operationId: string; remoteOperationId: string }> {
  const plan = resolveCatalogExecutionPlan(fixture.context, request);
  const identity = canonicalRegistrationIdentity(request);
  const requestHash =
    options.requestHash ?? registrationHashForTest({ ...fixture.caller, workflowId: plan.workflowId }, identity);
  const authority = await readRemoteCacheAuthority(fixture.context);
  const target = { repoKey: authority.repoKey, mode: "remote" as const, storeId: authority.storeId, epoch: authority.epoch };
  const frozenPayload = stableJson({
    operationId: plan.request.operationId,
    actor: plan.request.actor,
    workflow: plan.request.workflow,
    delta: plan.request.delta,
    expectedCatalogRevision: plan.request.expectedCatalogRevision,
  });
  const key = await withExecutionTransaction(fixture.context, (tx) => {
    const executionKey = { executionStoreId: tx.storeId, executionEpoch: tx.epoch, operationId: plan.request.operationId };
    reserveCompositeIntent(
      tx,
      {
        key: executionKey,
        kind: "execution-register",
        requestHash,
        target,
        scope: { workflowId: plan.workflowId, planId: null },
        actor: plan.request.actor,
        expectedExecution: executionRootTokenOf(tx),
        frozenPayload,
      },
      { revision: tx.execution.revision },
    );
    return executionKey;
  });
  const remoteOperationId = remoteCompositeOperationId(key);
  if (options.freeze === false) return { operationId: plan.request.operationId, remoteOperationId };
  await prepareRemoteProjectWrite(fixture.context, {
    projectId: REMOTE_IDS.projectId,
    operationId: remoteOperationId,
    executionKey: { ...key, operationId: remoteOperationId },
    reservation: key,
    next: (current) => {
      const entities = current.catalogEntities as Array<Record<string, unknown>>;
      const nextEntities = [...entities];
      for (const entity of plan.request.delta.entities) {
        const existing = nextEntities.find((row) => row.kind === entity.kind && row.id === entity.id);
        if (existing !== undefined) continue;
        nextEntities.push({
          kind: entity.kind,
          id: entity.id,
          title: entity.title,
          description: entity.description ?? null,
          documentKind: entity.documentKind ?? null,
          lifecycle: entity.lifecycle ?? "active",
          revision: 1,
        });
      }
      const known = new Set(nextEntities.map((row) => `${String(row.kind)}:${String(row.id)}`));
      let nextLinks = [...(current.catalogLinks as Array<Record<string, unknown>>)];
      for (const link of plan.request.delta.links ?? []) {
        for (const endpoint of [link.from, link.to]) {
          if (!known.has(`${endpoint.kind}:${endpoint.id}`)) {
            throw new Error(`fixture: ${endpoint.kind} ${endpoint.id} is not registered in the observed project`);
          }
        }
        const desired = {
          fromKind: link.from.kind,
          fromId: link.from.id,
          relation: link.relation,
          toKind: link.to.kind,
          toId: link.to.id,
          ordinal: link.ordinal ?? 0,
        };
        nextLinks = [
          ...nextLinks.filter(
            (row) =>
              !(
                row.fromKind === desired.fromKind &&
                row.fromId === desired.fromId &&
                row.relation === desired.relation &&
                row.toKind === desired.toKind &&
                row.toId === desired.toId
              ),
          ),
          desired,
        ];
      }
      return { ...current, catalogEntities: nextEntities, catalogLinks: nextLinks };
    },
    origin: {
      verb: "execution-register",
      request: { projectId: REMOTE_IDS.projectId, delta: plan.request.delta },
    },
  });
  return { operationId: plan.request.operationId, remoteOperationId };
}

describe("remotely bound registration with a prepared legacy reservation", () => {
  test("a different operation id is refused before the local lifecycle exists", async () => {
    const fixture = await remoteFixture("remote-legacy-different-id");
    const request = legacyRemoteRequest(fixture, "op-legacy-different", "20260921-legacy-different", "Legacy different");
    const seeded = await seedPreparedRemoteRegistration(fixture, request);
    const context = registrationContext(fixture, WORKFLOW_ID);
    const fresh = await readExecutionState(fixture.context);

    const refusal = await refusalOf(() =>
      commitExecutionRegistration(context, { ...request, operationId: "op-legacy-other", expected: fresh.token }),
    );
    expect(refusal.code).toBe("collaboration.operation-partial");
    expect(refusal.message).toContain(seeded.operationId);
    expect(detailsOf(refusal)).toMatchObject({
      operation_id: seeded.operationId,
      requested_operation_id: "op-legacy-other",
    });
    expect(await one(fixture.context, "select count(*) as n from execution_workflows")).toEqual({ n: 0 });
    expect(outboxRows(fixture.context)).toHaveLength(1);
  });

  test("the same operation id resumes the frozen provider intent and finalizes after confirmation", async () => {
    const fixture = await remoteFixture("remote-legacy-same-id");
    const request = legacyRemoteRequest(fixture, "op-legacy-resume", "20260921-legacy-resume", "Legacy resume");
    const seeded = await seedPreparedRemoteRegistration(fixture, request);
    const context = registrationContext(fixture, WORKFLOW_ID);

    const pending = await refusalOf(() => commitExecutionRegistration(context, request));
    expect(pending.code).toBe("collaboration.operation-partial");
    expect(detailsOf(pending).frozen_components).toContain(seeded.remoteOperationId);
    expect(await one(fixture.context, "select count(*) as n from execution_workflows")).toEqual({ n: 0 });

    await confirmFrozenIntent(fixture.context, seeded.remoteOperationId);
    const receipt = await commitExecutionRegistration(context, request);
    expect(receipt).toMatchObject({
      operationId: seeded.operationId,
      workflowId: WORKFLOW_ID,
      catalogRevision: 0,
      recovered: false,
    });
    expect(await intentPhases(fixture.context, seeded.operationId)).toEqual(["confirmed"]);
    await withExecutionTransaction(fixture.context, (tx) => assertNoPendingCompositeForWorkflow(tx, WORKFLOW_ID));
    expect(await commitExecutionRegistration(context, request)).toEqual(receipt);
    expect(await intentPhases(fixture.context, seeded.operationId)).toEqual(["confirmed"]);
    expect(await one(fixture.context, "select count(*) as n from execution_workflows")).toEqual({ n: 1 });
    expect(await one(fixture.context, "select count(*) as n from execution_operations")).toEqual({ n: 1 });
    expect(await one(fixture.context, "select count(*) as n from catalog_execution_bindings")).toEqual({ n: 1 });
  });
});

function legacyIterationRequest(
  fixture: RemoteFixture,
  operationId: string,
  iterationId: string,
  planIds: readonly string[],
): CatalogExecutionRequest & { expected: ExecutionToken } {
  const rows = planIds.map((planId) => ({ planId, title: `Plan ${planId}` }));
  const options = remoteIterationWorkflow(fixture.context, { iterationId, rows });
  return {
    operationId,
    actor: "project-manager",
    expectedCatalogRevision: 0,
    workflow: { kind: "iteration", workflowId: iterationId, options },
    delta: {
      entities: [
        { kind: "iteration", id: iterationId, title: iterationId, rootKind: "iterations", relativePath: iterationId },
        ...rows.map((row) => ({
          kind: "plan" as const,
          id: row.planId,
          title: row.title,
          rootKind: "plans" as const,
          relativePath: `${row.planId}.md`,
        })),
      ],
      links: [
        ...rows.map((row) => ({
          from: { kind: "plan" as const, id: row.planId },
          relation: "belongs-to" as const,
          to: { kind: "iteration" as const, id: iterationId },
        })),
        {
          from: { kind: "iteration" as const, id: iterationId },
          relation: "belongs-to" as const,
          to: { kind: "project" as const, id: REMOTE_IDS.projectId },
        },
      ],
      binding: { catalogKind: "iteration", catalogId: iterationId },
    },
    expected: fixture.token,
  };
}

/**
 * Settle a conflicted registration intent with a reviewed replacement whose project differs.
 * see docs/specs/architecture/collaboration-authority.md
 */
async function confirmMutatedResolution(
  context: StoreContext,
  registrationOperationId: string,
  resolutionId: string,
  mutateProject: (project: Record<string, unknown>) => Record<string, unknown>,
): Promise<void> {
  const heads = await conflictFrozenIntent(context, registrationOperationId);
  const original = await readRemoteIntent(context, registrationOperationId);
  if (original.event === null || original.event.change.kind !== "project-replace") {
    throw new Error(`fixture: operation ${registrationOperationId} discloses no frozen journal`);
  }
  await prepareRemoteResolution(context, registrationOperationId, {
    operationId: resolutionId,
    operator: "ops-engineer",
    reason: "settle the fork with a reviewed but mismatched journal",
    event: {
      ...original.event,
      operationId: resolutionId,
      parents: heads,
      change: { kind: "project-replace", project: mutateProject(original.event.change.project) },
    },
  });
  await confirmFrozenIntent(context, resolutionId);
}

/**
 * Resume the seeded registration against a mismatched settled effect and prove no binding is written.
 * see docs/specs/architecture/collaboration-authority.md
 */
async function expectSettledMismatch(
  fixture: RemoteFixture,
  request: CatalogExecutionRequest & { expected: ExecutionToken },
  mutateProject: (project: Record<string, unknown>) => Record<string, unknown>,
): Promise<{ code: string; message: string; details?: unknown }> {
  const seeded = await seedPreparedRemoteRegistration(fixture, request);
  await confirmMutatedResolution(
    fixture.context,
    seeded.remoteOperationId,
    "00000000-0000-4000-8000-000000000901",
    mutateProject,
  );
  const context = { ...fixture.context, caller: { ...fixture.caller, workflowId: request.workflow.workflowId } };
  const fresh = await readExecutionState(fixture.context);
  const refused = await refusalOf(() => commitExecutionRegistration(context, { ...request, expected: fresh.token }));
  expect(refused.code).toBe("remote.effect-mismatch");
  const copy = `${refused.message} ${String(detailsOf(refused).recovery)}`;
  expect(copy).toContain("NEW operation id");
  expect(copy).toContain("local execution only");
  expect(copy).not.toContain("catalog.duplicate");
  expect(copy).not.toContain("re-observe");
  expect(copy).not.toContain("mstar catalog update");
  expect(await bindingOf(fixture.context, request.workflow.workflowId)).toBeUndefined();
  expect(await one(fixture.context, "select count(*) as n from execution_workflows")).toEqual({ n: 0 });
  expect(
    await one(
      fixture.context,
      "select phase, cause_code from execution_collaboration_intents where operation_id = ?",
      request.operationId,
    ),
  ).toMatchObject({ phase: "declined", cause_code: "remote.effect-mismatch" });
  const freshReplay = await readExecutionState(fixture.context);
  const replay = await refusalOf(() =>
    commitExecutionRegistration(context, { ...request, expected: freshReplay.token }),
  );
  expect(replay.code).toBe("remote.effect-mismatch");
  expect(replay.message).toContain("NEW operation id");
  expect(replay.message).not.toContain("execution.operation-conflict");
  expect(await one(fixture.context, "select count(*) as n from execution_workflows")).toEqual({ n: 0 });
  return refused;
}

describe("remotely bound registration reservation reconciliation", () => {
  test("an interrupted reservation with no frozen provider effect completes locally under the same id", async () => {
    const fixture = await remoteFixture("remote-reservation-unfrozen");
    const request = legacyRemoteRequest(fixture, "op-unfrozen", "20260921-unfrozen", "Unfrozen");
    await seedPreparedRemoteRegistration(fixture, request, { freeze: false });
    const context = registrationContext(fixture, WORKFLOW_ID);

    const receipt = await commitExecutionRegistration(context, request);
    expect(receipt).toMatchObject({
      operationId: "op-unfrozen",
      workflowId: WORKFLOW_ID,
      catalogRevision: 0,
      recovered: false,
    });
    expect(await one(fixture.context, "select count(*) as n from execution_workflows")).toEqual({ n: 1 });
    expect(outboxRows(fixture.context)).toEqual([]);
    expect(await intentPhases(fixture.context, "op-unfrozen")).toEqual(["declined"]);
    await withExecutionTransaction(fixture.context, (tx) => assertNoPendingCompositeForWorkflow(tx, WORKFLOW_ID));
    expect(await commitExecutionRegistration(context, request)).toEqual(receipt);
  });

  test("an unreadable remote cache does not block a clean registration", async () => {
    const fixture = await remoteFixture("remote-cache-unreadable");
    dropExecutionJournal(fixture.context);
    writeFileSync(resolveCollaborationLocation(fixture.context).dbPath, "not a sqlite database");
    const request = legacyRemoteRequest(fixture, "op-cache-unreadable", "20260921-cache-unreadable", "Cache unreadable");

    const receipt = await commitExecutionRegistration(registrationContext(fixture, WORKFLOW_ID), request);
    expect(receipt).toMatchObject({ operationId: "op-cache-unreadable", workflowId: WORKFLOW_ID, recovered: false });
    expect(await one(fixture.context, "select count(*) as n from execution_workflows where workflow_id = ?", WORKFLOW_ID)).toEqual({ n: 1 });
  });

  test("a mismatched remote cache does not block a clean registration", async () => {
    const fixture = await remoteFixture("remote-cache-mismatched");
    const other = await remoteFixture("remote-cache-mismatched-source");
    dropExecutionJournal(fixture.context);
    writeFileSync(
      resolveCollaborationLocation(fixture.context).dbPath,
      readFileSync(resolveCollaborationLocation(other.context).dbPath),
    );
    const request = legacyRemoteRequest(fixture, "op-cache-mismatched", "20260921-cache-mismatched", "Cache mismatched");

    const receipt = await commitExecutionRegistration(registrationContext(fixture, WORKFLOW_ID), request);
    expect(receipt).toMatchObject({ operationId: "op-cache-mismatched", workflowId: WORKFLOW_ID, recovered: false });
    expect(await one(fixture.context, "select count(*) as n from execution_workflows where workflow_id = ?", WORKFLOW_ID)).toEqual({ n: 1 });
  });

  test("a stale or foreign token does not write absent siblings", async () => {
    const fixture = await remoteFixture("remote-token-absent-sibling");
    const canonical = legacyRemoteRequest(fixture, "op-token-canonical", "20260921-token-canonical", "Token canonical");
    const sibling = legacyRemoteRequest(fixture, "op-token-sibling", "20260921-token-sibling", "Token sibling");
    const seeded = await seedPreparedRemoteRegistration(fixture, canonical);
    await confirmFrozenIntent(fixture.context, seeded.remoteOperationId);
    await seedPreparedRemoteRegistration(fixture, sibling, { freeze: false });
    const stale = fixture.token;
    const advance = legacyRemoteRequest(fixture, "op-token-advance", "20260921-token-advance", "Token advance", "wf-token-advance");
    await commitExecutionRegistration(registrationContext(fixture, "wf-token-advance"), advance);
    const context = registrationContext(fixture, WORKFLOW_ID);

    const staleRefusal = await refusalOf(() =>
      commitExecutionRegistration(context, { ...canonical, expected: stale }),
    );
    expect(staleRefusal.code).toBe("execution.stale-token");
    expect(await intentPhases(fixture.context, "op-token-canonical")).toEqual(["prepared"]);
    expect(await intentPhases(fixture.context, "op-token-sibling")).toEqual(["prepared"]);
    expect(outboxRows(fixture.context)).toHaveLength(1);
    expect(await one(fixture.context, "select count(*) as n from execution_workflows where workflow_id = ?", WORKFLOW_ID)).toEqual({ n: 0 });

    const handle = await openStore(fixture.context, "read");
    const foreign = executionToken("workflow", handle.storeId, handle.epoch, [WORKFLOW_ID], 1);
    handle.close();
    const foreignRefusal = await refusalOf(() =>
      commitExecutionRegistration(context, { ...canonical, expected: foreign }),
    );
    expect(foreignRefusal.code).toBe("execution.token-kind");
    expect(await intentPhases(fixture.context, "op-token-sibling")).toEqual(["prepared"]);
    expect(await one(fixture.context, "select count(*) as n from execution_workflows where workflow_id = ?", WORKFLOW_ID)).toEqual({ n: 0 });
  });

  test("an unexpected journal opener error propagates", async () => {
    const fixture = await remoteFixture("remote-unexpected-journal-error");
    const request = legacyRemoteRequest(fixture, "op-unexpected-journal", "20260921-unexpected-journal", "Unexpected journal");
    setRegistrationJournalOpenerForTest(async () => {
      throw Object.assign(new Error("unexpected journal failure"), { code: "execution.operation-conflict" });
    });
    let refusal: { code: string; message: string; details?: unknown };
    try {
      refusal = await refusalOf(() => commitExecutionRegistration(registrationContext(fixture, WORKFLOW_ID), request));
    } finally {
      setRegistrationJournalOpenerForTest(undefined);
    }
    expect(refusal.code).toBe("execution.operation-conflict");
    expect(await one(fixture.context, "select count(*) as n from execution_workflows where workflow_id = ?", WORKFLOW_ID)).toEqual({ n: 0 });
  });

  test("a sibling frozen after the absence read is not orphaned", async () => {
    const fixture = await remoteFixture("remote-concurrent-freeze-window");
    const canonical = legacyRemoteRequest(fixture, "op-freeze-race-a", "20260921-freeze-race-a", "Freeze race A");
    const sibling = legacyRemoteRequest(fixture, "op-freeze-race-b", "20260921-freeze-race-b", "Freeze race B");
    await seedPreparedRemoteRegistration(fixture, canonical, { freeze: false });
    const seededSibling = await seedPreparedRemoteRegistration(fixture, sibling, { freeze: false });
    setRegistrationAbsenceGapForTest(async () => {
      await prepareRemoteProjectWrite(fixture.context, {
        projectId: REMOTE_IDS.projectId,
        operationId: seededSibling.remoteOperationId,
        executionKey: null,
        reservation: null,
        next: (current) => current,
        origin: { verb: "execution-register", request: { projectId: REMOTE_IDS.projectId, delta: sibling.delta } },
      });
    });
    let refusal: { code: string; message: string; details?: unknown };
    try {
      refusal = await refusalOf(() => commitExecutionRegistration(registrationContext(fixture, WORKFLOW_ID), canonical));
    } finally {
      setRegistrationAbsenceGapForTest(undefined);
    }
    expect(refusal.code).toBe("collaboration.operation-partial");
    expect(detailsOf(refusal).operation_ids).toContain("op-freeze-race-b");
    expect(await one(fixture.context, "select count(*) as n from execution_workflows where workflow_id = ?", WORKFLOW_ID)).toEqual({ n: 0 });
    expect(await intentPhases(fixture.context, "op-freeze-race-a")).toEqual(["prepared"]);
    expect(await intentPhases(fixture.context, "op-freeze-race-b")).toEqual(["prepared"]);
    expect(outboxRows(fixture.context)).toHaveLength(1);
    expect(outboxRows(fixture.context)[0]!.state).toBe("enqueued");
  });

  test("a pre-existing pending catalog journal blocks the remote execution-only path", async () => {
    const fixture = await remoteFixture("remote-pending-journal");
    const request = legacyRemoteRequest(fixture, "op-pending-journal", "20260921-pending-journal", "Pending journal");
    await plantPendingJournal(fixture.context, "op-pending-journal-legacy", WORKFLOW_ID);
    const fresh = await readExecutionState(fixture.context);

    const refusal = await refusalOf(() =>
      commitExecutionRegistration(registrationContext(fixture, WORKFLOW_ID), { ...request, expected: fresh.token }),
    );
    expect(refusal.code).toBe("catalog.registration-pending");
    expect(await one(fixture.context, "select count(*) as n from execution_workflows where workflow_id = ?", WORKFLOW_ID)).toEqual({ n: 0 });
    expect(await one(fixture.context, "select count(*) as n from execution_operations where operation_id = ?", "op-pending-journal")).toEqual({ n: 0 });
  });

  test("a prior-release iteration reservation resumes under the same id", async () => {
    const fixture = await remoteFixture("remote-prior-iteration");
    const iterationId = "20260921-prior-iteration";
    const planIds = [`${iterationId}-row-a`, `${iterationId}-row-b`];
    const request = legacyIterationRequest(fixture, "op-prior-iteration", iterationId, planIds);
    const priorDelta = {
      entities: [
        { kind: "iteration" as const, id: iterationId, title: iterationId, rootKind: "iterations" as const, relativePath: iterationId },
      ],
      binding: { catalogKind: "iteration" as const, catalogId: iterationId },
    };
    const seeded = await seedPreparedRemoteRegistration(fixture, { ...request, delta: priorDelta });
    await confirmFrozenIntent(fixture.context, seeded.remoteOperationId);

    const receipt = await commitExecutionRegistration(registrationContext(fixture, iterationId), request);
    expect(receipt).toMatchObject({ operationId: "op-prior-iteration", workflowId: iterationId, recovered: false });
    expect(await intentPhases(fixture.context, "op-prior-iteration")).toEqual(["confirmed"]);
    expect(await one(fixture.context, "select count(*) as n from execution_workflows where workflow_id = ?", iterationId)).toEqual({ n: 1 });
    expect(await commitExecutionRegistration(registrationContext(fixture, iterationId), request)).toEqual(receipt);
  });

  test("a changed iteration delta under a prior-release id conflicts instead of replaying", async () => {
    const fixture = await remoteFixture("remote-prior-changed-delta");
    const iterationId = "20260921-prior-changed-delta";
    const planIds = [`${iterationId}-row-a`];
    const request = legacyIterationRequest(fixture, "op-prior-changed-delta", iterationId, planIds);
    const priorDelta = {
      entities: [
        { kind: "iteration" as const, id: iterationId, title: iterationId, rootKind: "iterations" as const, relativePath: iterationId },
      ],
      binding: { catalogKind: "iteration" as const, catalogId: iterationId },
    };
    const seeded = await seedPreparedRemoteRegistration(fixture, { ...request, delta: priorDelta });
    await confirmFrozenIntent(fixture.context, seeded.remoteOperationId);
    const context = registrationContext(fixture, iterationId);
    await commitExecutionRegistration(context, request);
    const fresh = await readExecutionState(fixture.context);

    const changedLinks = {
      ...request.delta,
      links: (request.delta.links ?? []).map((link, index) => (index === 0 ? { ...link, ordinal: 1 } : link)),
    };
    const linkRefusal = await refusalOf(() =>
      commitExecutionRegistration(context, { ...request, delta: changedLinks, expected: fresh.token }),
    );
    expect(linkRefusal.code).toBe("execution.operation-conflict");

    const changedEntities = {
      ...request.delta,
      entities: request.delta.entities.map((entity, index) =>
        index === 1 ? { ...entity, title: "Changed entity title" } : entity,
      ),
    };
    const entityRefusal = await refusalOf(() =>
      commitExecutionRegistration(context, { ...request, delta: changedEntities, expected: fresh.token }),
    );
    expect(entityRefusal.code).toBe("execution.operation-conflict");
    expect(await one(fixture.context, "select count(*) as n from execution_workflows where workflow_id = ?", iterationId)).toEqual({ n: 1 });
  });

  test("a prior-release iteration reservation refuses a changed intent or another id", async () => {
    const fixture = await remoteFixture("remote-prior-iteration-refusal");
    const iterationId = "20260921-prior-iteration-refusal";
    const planIds = [`${iterationId}-row-a`];
    const request = legacyIterationRequest(fixture, "op-prior-refusal", iterationId, planIds);
    const priorDelta = {
      entities: [
        { kind: "iteration" as const, id: iterationId, title: iterationId, rootKind: "iterations" as const, relativePath: iterationId },
      ],
      binding: { catalogKind: "iteration" as const, catalogId: iterationId },
    };
    await seedPreparedRemoteRegistration(fixture, { ...request, delta: priorDelta }, { freeze: false });
    const context = registrationContext(fixture, iterationId);

    const changed = await refusalOf(() =>
      commitExecutionRegistration(context, { ...request, actor: "another-actor" }),
    );
    expect(changed.code).toBe("execution.operation-conflict");
    const different = await refusalOf(() =>
      commitExecutionRegistration(context, { ...request, operationId: "op-prior-other" }),
    );
    expect(different.code).toBe("collaboration.operation-partial");
    expect(different.message).toContain("op-prior-refusal");
    expect(await intentPhases(fixture.context, "op-prior-refusal")).toEqual(["prepared"]);
    expect(await one(fixture.context, "select count(*) as n from execution_workflows where workflow_id = ?", iterationId)).toEqual({ n: 0 });
  });

  test("a foreign-store reservation neither blocks nor settles the local canonical operation", async () => {
    const fixture = await remoteFixture("remote-foreign-store-reservation");
    const request = legacyRemoteRequest(fixture, "op-local-canonical", "20260921-local-canonical", "Local canonical");
    await seedPreparedRemoteRegistration(fixture, request, { freeze: false });
    const now = new Date().toISOString();
    await withExecutionTransaction(fixture.context, (tx) => {
      const insert = tx.db.prepare(
        "insert into execution_collaboration_intents(execution_store_id, execution_epoch, operation_id, kind, " +
          "request_hash, workflow_id, plan_id, actor, expected_token, reserved_revision, target_json, frozen_payload, " +
          "phase, cause_code, cause_message, cause_details_json, created_at, updated_at) " +
          "values (?, ?, ?, 'execution-register', ?, ?, null, 'fixture', 'foreign-token', 1, ?, '{}', ?, ?, ?, ?, ?, ?)",
      );
      const target = JSON.stringify({ repoKey: "foreign", mode: "remote", storeId: "foreign", epoch: 1 });
      insert.run("foreign-store", tx.epoch, "op-foreign-prepared", "foreign-hash", WORKFLOW_ID, target, "prepared", null, null, null, now, now);
      insert.run("foreign-store", tx.epoch, "op-local-canonical", "foreign-hash", WORKFLOW_ID, target, "declined", "collaboration.operation-partial", "foreign declined", null, now, now);
    });

    const receipt = await commitExecutionRegistration(registrationContext(fixture, WORKFLOW_ID), request);
    expect(receipt).toMatchObject({ operationId: "op-local-canonical", workflowId: WORKFLOW_ID, recovered: false });
    expect(
      await one(
        fixture.context,
        "select phase from execution_collaboration_intents where operation_id = ? and execution_store_id != 'foreign-store'",
        "op-local-canonical",
      ),
    ).toEqual({ phase: "declined" });
    expect(await one(fixture.context, "select count(*) as n from execution_workflows where workflow_id = ?", WORKFLOW_ID)).toEqual({ n: 1 });
    expect(
      await one(
        fixture.context,
        "select phase from execution_collaboration_intents where execution_store_id = 'foreign-store' and operation_id = 'op-foreign-prepared'",
      ),
    ).toEqual({ phase: "prepared" });
    expect(
      await one(
        fixture.context,
        "select phase from execution_collaboration_intents where execution_store_id = 'foreign-store' and operation_id = 'op-local-canonical'",
      ),
    ).toEqual({ phase: "declined" });
  });

  test("multiple unfrozen reservations are all settled before one local lifecycle is created", async () => {
    const fixture = await remoteFixture("remote-reservation-multiple-unfrozen");
    const first = legacyRemoteRequest(fixture, "op-multi-one", "20260921-multi-one", "Multi one");
    const second = legacyRemoteRequest(fixture, "op-multi-two", "20260921-multi-two", "Multi two");
    await seedPreparedRemoteRegistration(fixture, first, { freeze: false });
    await seedPreparedRemoteRegistration(fixture, second, { freeze: false });
    const context = registrationContext(fixture, WORKFLOW_ID);

    const receipt = await commitExecutionRegistration(context, first);
    expect(receipt.operationId).toBe("op-multi-one");
    expect(await one(fixture.context, "select count(*) as n from execution_workflows")).toEqual({ n: 1 });
    expect(outboxRows(fixture.context)).toEqual([]);
    expect(await intentPhases(fixture.context, "op-multi-one")).toEqual(["declined"]);
    expect(await intentPhases(fixture.context, "op-multi-two")).toEqual(["declined"]);
    await withExecutionTransaction(fixture.context, (tx) => assertNoPendingCompositeForWorkflow(tx, WORKFLOW_ID));

    const replay = await refusalOf(() => commitExecutionRegistration(context, second));
    expect(replay.code).toBe("collaboration.operation-partial");
    expect(replay.message).toContain("NEW operation id");
    expect(await one(fixture.context, "select count(*) as n from execution_workflows")).toEqual({ n: 1 });
  });

  test("a live extra reservation refuses before creating the lifecycle and names executable recovery", async () => {
    const fixture = await remoteFixture("remote-reservation-multiple-live");
    const requested = legacyRemoteRequest(fixture, "op-multi-live-one", "20260921-multi-live-one", "Multi live one");
    const extra = legacyRemoteRequest(fixture, "op-multi-live-two", "20260921-multi-live-two", "Multi live two");
    await seedPreparedRemoteRegistration(fixture, requested, { freeze: false });
    await seedPreparedRemoteRegistration(fixture, extra);
    const context = registrationContext(fixture, WORKFLOW_ID);

    const refusal = await refusalOf(() => commitExecutionRegistration(context, requested));
    expect(refusal.code).toBe("collaboration.operation-partial");
    const recovery = String(detailsOf(refusal).recovery);
    expect(recovery).toContain("outbox-show");
    expect(recovery).toContain("outbox-dispatch");
    expect(recovery).toContain("outbox-receipt");
    expect(detailsOf(refusal).pending_operations).toEqual(["op-multi-live-two"]);
    expect(await one(fixture.context, "select count(*) as n from execution_workflows")).toEqual({ n: 0 });
    expect(await intentPhases(fixture.context, "op-multi-live-one")).toEqual(["prepared"]);
    expect(await intentPhases(fixture.context, "op-multi-live-two")).toEqual(["prepared"]);
  });

  test("a non-zero catalog expectation is refused on the execution-only path", async () => {
    const fixture = await remoteFixture("remote-nonzero-catalog");
    const request = legacyRemoteRequest(fixture, "op-nonzero-catalog", "20260921-nonzero-catalog", "Nonzero");
    const refusal = await refusalOf(() =>
      commitExecutionRegistration(registrationContext(fixture, WORKFLOW_ID), {
        ...request,
        expectedCatalogRevision: 3,
      }),
    );
    expect(refusal.code).toBe("catalog.revision-conflict");
    expect(refusal.message).toContain("execution-only");
    expect(await one(fixture.context, "select count(*) as n from execution_workflows")).toEqual({ n: 0 });
  });
});

describe("remotely bound registration reservation safety", () => {
  test("a new registration cannot borrow an operation id reserved by another workflow", async () => {
    const fixture = await remoteFixture("remote-cross-workflow-reserved");
    const foreign = legacyRemoteRequest(
      fixture,
      "op-cross-reserved",
      "20260921-cross-foreign",
      "Cross foreign",
      "wf-foreign",
    );
    await seedPreparedRemoteRegistration(fixture, foreign, { freeze: false });
    const request = legacyRemoteRequest(fixture, "op-cross-reserved", "20260921-cross-local", "Cross local");

    const refusal = await refusalOf(() =>
      commitExecutionRegistration(registrationContext(fixture, WORKFLOW_ID), request),
    );
    expect(refusal.code).toBe("execution.operation-conflict");
    expect(await one(fixture.context, "select count(*) as n from execution_workflows")).toEqual({ n: 0 });
    expect(await intentPhases(fixture.context, "op-cross-reserved")).toEqual(["prepared"]);
  });

  test("a declined operation with a changed actor conflicts instead of replaying", async () => {
    const fixture = await remoteFixture("remote-declined-changed-intent");
    const request = legacyRemoteRequest(fixture, "op-declined-changed", "20260921-declined-changed", "Declined changed");
    const seeded = await seedPreparedRemoteRegistration(fixture, request);
    await abandonRemoteIntent(fixture.context, { operationId: seeded.remoteOperationId, reason: "superseded by review" });
    const context = registrationContext(fixture, WORKFLOW_ID);

    const declined = await refusalOf(() => commitExecutionRegistration(context, request));
    expect(declined.code).toBe("remote.effect-abandoned");
    const changed = await refusalOf(() =>
      commitExecutionRegistration(context, { ...request, actor: "another-actor" }),
    );
    expect(changed.code).toBe("execution.operation-conflict");
  });

  test("a changed request cannot decline the requested unfrozen reservation", async () => {
    const fixture = await remoteFixture("remote-requested-changed-intent");
    const request = legacyRemoteRequest(fixture, "op-requested-changed", "20260921-requested-changed", "Requested changed");
    await seedPreparedRemoteRegistration(fixture, request, { freeze: false });
    const context = registrationContext(fixture, WORKFLOW_ID);

    const refusal = await refusalOf(() =>
      commitExecutionRegistration(context, { ...request, actor: "another-actor" }),
    );
    expect(refusal.code).toBe("execution.operation-conflict");
    expect(await one(fixture.context, "select count(*) as n from execution_workflows")).toEqual({ n: 0 });
    expect(await intentPhases(fixture.context, "op-requested-changed")).toEqual(["prepared"]);
  });

  test("a zero-row requested settlement does not borrow receipt ownership", async () => {
    const fixture = await remoteFixture("remote-zero-row-settlement");
    const request = legacyRemoteRequest(fixture, "op-zero-row", "20260921-zero-row", "Zero row");
    await seedPreparedRemoteRegistration(fixture, request, { freeze: false });
    const context = registrationContext(fixture, WORKFLOW_ID);
    setRegistrationSettlementGapForTest(async () => {
      await withExecutionTransaction(fixture.context, (tx) => {
        tx.db
          .prepare(
            "update execution_collaboration_intents set phase = 'declined', cause_code = ?, cause_message = ?, " +
              "cause_details_json = null, updated_at = ? where execution_store_id = ? and execution_epoch = ? " +
              "and operation_id = ? and phase = 'prepared'",
          )
          .run(
            "collaboration.operation-partial",
            "raced by another replay",
            new Date().toISOString(),
            tx.storeId,
            tx.epoch,
            "op-zero-row",
          );
      });
    });
    try {
      const refusal = await refusalOf(() => commitExecutionRegistration(context, request));
      expect(refusal.code).toBe("execution.operation-conflict");
    } finally {
      setRegistrationSettlementGapForTest(undefined);
    }
    expect(await one(fixture.context, "select count(*) as n from execution_workflows")).toEqual({ n: 0 });
    expect(await intentPhases(fixture.context, "op-zero-row")).toEqual(["declined"]);
  });

  test("two concurrent confirmed replays settle exactly one workflow", async () => {
    const fixture = await remoteFixture("remote-concurrent-confirmed");
    const first = legacyRemoteRequest(fixture, "op-concurrent-a", "20260921-concurrent-a", "Concurrent A");
    const second = legacyRemoteRequest(fixture, "op-concurrent-b", "20260921-concurrent-b", "Concurrent B");
    const seededA = await seedPreparedRemoteRegistration(fixture, first);
    await confirmFrozenIntent(fixture.context, seededA.remoteOperationId);
    await reobserveConfirmed(fixture, seededA.remoteOperationId);
    const seededB = await seedPreparedRemoteRegistration(fixture, second);
    await confirmFrozenIntent(fixture.context, seededB.remoteOperationId);

    const results = await Promise.allSettled([
      commitExecutionRegistration(registrationContext(fixture, WORKFLOW_ID), first),
      commitExecutionRegistration(registrationContext(fixture, WORKFLOW_ID), second),
    ]);
    const fulfilled = results.filter((result) => result.status === "fulfilled");
    const rejected = results.filter((result) => result.status === "rejected");
    expect(fulfilled).toHaveLength(1);
    expect(rejected).toHaveLength(1);
    const reason = rejected[0]!.status === "rejected" ? rejected[0]!.reason : null;
    expect(reason).toMatchObject({ code: "collaboration.operation-partial" });

    const phases = [
      ...(await intentPhases(fixture.context, "op-concurrent-a")),
      ...(await intentPhases(fixture.context, "op-concurrent-b")),
    ].sort();
    expect(phases).toEqual(["confirmed", "declined"]);
    const declinedId = (await intentPhases(fixture.context, "op-concurrent-a"))[0] === "declined" ? "op-concurrent-a" : "op-concurrent-b";
    const winnerId = declinedId === "op-concurrent-a" ? "op-concurrent-b" : "op-concurrent-a";
    const superseded = await one<{ cause_details_json: string }>(
      fixture.context,
      "select cause_details_json from execution_collaboration_intents where operation_id = ?",
      declinedId,
    );
    expect(JSON.parse(superseded!.cause_details_json)).toMatchObject({ superseded_by: winnerId });
    expect(outboxRows(fixture.context).map((row) => row.state)).toEqual(["confirmed", "confirmed"]);
    expect(await one(fixture.context, "select count(*) as n from execution_workflows")).toEqual({ n: 1 });
  });

  test("a confirmed sibling is superseded so the requested confirmed sibling can finalize", async () => {
    const fixture = await remoteFixture("remote-double-confirmed");
    const first = legacyRemoteRequest(fixture, "op-double-a", "20260921-double-a", "Double A");
    const second = legacyRemoteRequest(fixture, "op-double-b", "20260921-double-b", "Double B");
    const seededA = await seedPreparedRemoteRegistration(fixture, first);
    await confirmFrozenIntent(fixture.context, seededA.remoteOperationId);
    await reobserveConfirmed(fixture, seededA.remoteOperationId);
    const seededB = await seedPreparedRemoteRegistration(fixture, second);
    await confirmFrozenIntent(fixture.context, seededB.remoteOperationId);

    const receipt = await commitExecutionRegistration(registrationContext(fixture, WORKFLOW_ID), first);
    expect(receipt).toMatchObject({ operationId: "op-double-a", workflowId: WORKFLOW_ID, recovered: false });
    expect(await intentPhases(fixture.context, "op-double-a")).toEqual(["confirmed"]);
    expect(await intentPhases(fixture.context, "op-double-b")).toEqual(["declined"]);
    const superseded = await one<{ cause_details_json: string }>(
      fixture.context,
      "select cause_details_json from execution_collaboration_intents where operation_id = ?",
      "op-double-b",
    );
    expect(JSON.parse(superseded!.cause_details_json)).toMatchObject({ superseded_by: "op-double-a" });
    expect(outboxRows(fixture.context).map((row) => row.state)).toEqual(["confirmed", "confirmed"]);
    expect(await one(fixture.context, "select count(*) as n from execution_workflows")).toEqual({ n: 1 });
  });

  test("the shipped entry reports the recorded decline before a stale root token", async () => {
    const fixture = await remoteFixture("remote-shipped-stale-decline");
    const planId = "20260921-shipped-stale-decline";
    const title = "Shipped stale decline";
    const request = legacyRemoteRequest(fixture, "op-shipped-stale-decline", planId, title);
    const seeded = await seedPreparedRemoteRegistration(fixture, request);
    await abandonRemoteIntent(fixture.context, { operationId: seeded.remoteOperationId, reason: "superseded by review" });
    const context = registrationContext(fixture, WORKFLOW_ID);
    const stale = fixture.token;
    expect((await refusalOf(() => commitExecutionRegistration(context, request))).code).toBe("remote.effect-abandoned");

    const advance = legacyRemoteRequest(fixture, "op-advance-root", "20260921-advance-root", "Advance root", "wf-advance");
    await commitExecutionRegistration(registrationContext(fixture, "wf-advance"), advance);

    const shipped = await refusalOf(() =>
      registerShippedCatalogExecution(context, {
        actor: "project-manager",
        workflow: {
          kind: "plan",
          workflowId: WORKFLOW_ID,
          options: remotePlanWorkflow(fixture.context, { planId, title, workflowId: WORKFLOW_ID }),
        },
        operationId: "op-shipped-stale-decline",
        expected: stale,
        expectedCatalogRevision: 0,
      }),
    );
    expect(shipped.code).toBe("remote.effect-abandoned");
    expect(shipped.message).toContain("NEW operation id");
    expect(shipped.message).not.toContain("stale-token");
  });

  test("the shipped entry refuses a non-zero catalog expectation in remote mode", async () => {
    const fixture = await remoteFixture("remote-shipped-nonzero-catalog");
    const planId = "20260921-shipped-nonzero";
    const refusal = await refusalOf(() =>
      registerShippedCatalogExecution(registrationContext(fixture, WORKFLOW_ID), {
        actor: "project-manager",
        workflow: {
          kind: "plan",
          workflowId: WORKFLOW_ID,
          options: remotePlanWorkflow(fixture.context, { planId, title: "Shipped nonzero", workflowId: WORKFLOW_ID }),
        },
        operationId: "op-shipped-nonzero",
        expected: fixture.token,
        expectedCatalogRevision: 2,
      }),
    );
    expect(refusal.code).toBe("catalog.revision-conflict");
    expect(refusal.message).toContain("execution-only");
    expect(await one(fixture.context, "select count(*) as n from execution_workflows")).toEqual({ n: 0 });
  });

  test("an abandoned sibling is settled by the canonical finalize", async () => {
    const fixture = await remoteFixture("remote-abandoned-sibling");
    const first = legacyRemoteRequest(fixture, "op-sibling-a", "20260921-sibling-a", "Sibling A");
    const second = legacyRemoteRequest(fixture, "op-sibling-b", "20260921-sibling-b", "Sibling B");
    const seededA = await seedPreparedRemoteRegistration(fixture, first);
    const seededB = await seedPreparedRemoteRegistration(fixture, second);
    await confirmFrozenIntent(fixture.context, seededA.remoteOperationId);
    await abandonRemoteIntent(fixture.context, { operationId: seededB.remoteOperationId, reason: "superseded by review" });

    const receipt = await commitExecutionRegistration(registrationContext(fixture, WORKFLOW_ID), first);
    expect(receipt).toMatchObject({ operationId: "op-sibling-a", workflowId: WORKFLOW_ID, recovered: false });
    expect(await intentPhases(fixture.context, "op-sibling-a")).toEqual(["confirmed"]);
    expect(await intentPhases(fixture.context, "op-sibling-b")).toEqual(["declined"]);
    const superseded = await one<{ cause_details_json: string }>(
      fixture.context,
      "select cause_details_json from execution_collaboration_intents where operation_id = ?",
      "op-sibling-b",
    );
    expect(JSON.parse(superseded!.cause_details_json)).toMatchObject({ superseded_by: "op-sibling-a" });
    expect(outboxRows(fixture.context).map((row) => row.state).sort()).toEqual(["abandoned", "confirmed"]);
    expect(await one(fixture.context, "select count(*) as n from execution_workflows where workflow_id = ?", WORKFLOW_ID)).toEqual({ n: 1 });

    const replay = await refusalOf(() => commitExecutionRegistration(registrationContext(fixture, WORKFLOW_ID), second));
    expect(replay.code).toBe("collaboration.operation-partial");
    expect(replay.message).toContain("superseded by canonical operation");
    expect(replay.message).toContain("op-sibling-a");
    expect(replay.message).not.toContain("confirmed");
    expect(replay.message).not.toContain("NEW operation id");
    expect(detailsOf(replay)).toMatchObject({ superseded_by: "op-sibling-a" });
    expect(await one(fixture.context, "select count(*) as n from execution_workflows where workflow_id = ?", WORKFLOW_ID)).toEqual({ n: 1 });
  });

  test("a conflict resolved by a replacement is settled by the canonical finalize", async () => {
    const fixture = await remoteFixture("remote-resolved-sibling");
    const first = legacyRemoteRequest(fixture, "op-resolve-a", "20260921-resolve-a", "Resolve A");
    const second = legacyRemoteRequest(fixture, "op-resolve-b", "20260921-resolve-b", "Resolve B");
    const seededA = await seedPreparedRemoteRegistration(fixture, first);
    await confirmFrozenIntent(fixture.context, seededA.remoteOperationId);
    await reobserveConfirmed(fixture, seededA.remoteOperationId);
    const seededB = await seedPreparedRemoteRegistration(fixture, second);
    const heads = await conflictFrozenIntent(fixture.context, seededB.remoteOperationId);
    const original = await readRemoteIntent(fixture.context, seededB.remoteOperationId);
    if (original.event === null) throw new Error("fixture: the conflicted intent discloses no frozen event");
    const resolutionId = "00000000-0000-4000-8000-000000000903";
    await prepareRemoteResolution(fixture.context, seededB.remoteOperationId, {
      operationId: resolutionId,
      operator: "ops-engineer",
      reason: "merge the fork",
      event: { ...original.event, operationId: resolutionId, parents: heads },
    });
    await confirmFrozenIntent(fixture.context, resolutionId);

    const receipt = await commitExecutionRegistration(registrationContext(fixture, WORKFLOW_ID), first);
    expect(receipt).toMatchObject({ operationId: "op-resolve-a", workflowId: WORKFLOW_ID, recovered: false });
    expect(await intentPhases(fixture.context, "op-resolve-a")).toEqual(["confirmed"]);
    expect(await intentPhases(fixture.context, "op-resolve-b")).toEqual(["declined"]);
    const superseded = await one<{ cause_details_json: string }>(
      fixture.context,
      "select cause_details_json from execution_collaboration_intents where operation_id = ?",
      "op-resolve-b",
    );
    expect(JSON.parse(superseded!.cause_details_json)).toMatchObject({ superseded_by: "op-resolve-a" });
    expect(outboxRows(fixture.context).map((row) => row.state).sort()).toEqual(["confirmed", "confirmed", "conflict"]);
    expect(await one(fixture.context, "select count(*) as n from execution_workflows where workflow_id = ?", WORKFLOW_ID)).toEqual({ n: 1 });
  }, 30_000);

  test("a stale-token non-canonical replay reaches the token check without touching state", async () => {
    const fixture = await remoteFixture("remote-stale-noncanonical");
    const canonical = legacyRemoteRequest(fixture, "op-canonical", "20260921-canonical", "Canonical");
    const other = legacyRemoteRequest(fixture, "op-noncanonical", "20260921-noncanonical", "Non canonical");
    await seedPreparedRemoteRegistration(fixture, canonical, { freeze: false });
    await seedPreparedRemoteRegistration(fixture, other, { freeze: false });
    const stale = fixture.token;
    const advance = legacyRemoteRequest(fixture, "op-stale-advance", "20260921-stale-advance", "Stale advance", "wf-stale-advance");
    await commitExecutionRegistration(registrationContext(fixture, "wf-stale-advance"), advance);

    const refusal = await refusalOf(() =>
      registerShippedCatalogExecution(registrationContext(fixture, WORKFLOW_ID), {
        actor: "project-manager",
        workflow: { kind: "plan", workflowId: WORKFLOW_ID, options: remotePlanWorkflow(fixture.context, {
          planId: "20260921-noncanonical",
          title: "Non canonical",
          workflowId: WORKFLOW_ID,
        }) },
        operationId: "op-noncanonical",
        expected: stale,
        expectedCatalogRevision: 0,
      }),
    );
    expect(refusal.code).toBe("execution.stale-token");
    expect(await intentPhases(fixture.context, "op-canonical")).toEqual(["prepared"]);
    expect(await intentPhases(fixture.context, "op-noncanonical")).toEqual(["prepared"]);
    expect(await one(fixture.context, "select count(*) as n from execution_workflows where workflow_id = ?", WORKFLOW_ID)).toEqual({ n: 0 });
  });

  test("a stale-token canonical replay reaches the token check without touching state", async () => {
    const fixture = await remoteFixture("remote-stale-canonical");
    const canonical = legacyRemoteRequest(fixture, "op-canonical", "20260921-canonical", "Canonical");
    const other = legacyRemoteRequest(fixture, "op-noncanonical", "20260921-noncanonical", "Non canonical");
    await seedPreparedRemoteRegistration(fixture, canonical, { freeze: false });
    await seedPreparedRemoteRegistration(fixture, other, { freeze: false });
    const stale = fixture.token;
    const advance = legacyRemoteRequest(fixture, "op-stale-advance", "20260921-stale-advance", "Stale advance", "wf-stale-advance");
    await commitExecutionRegistration(registrationContext(fixture, "wf-stale-advance"), advance);

    const refusal = await refusalOf(() =>
      registerShippedCatalogExecution(registrationContext(fixture, WORKFLOW_ID), {
        actor: "project-manager",
        workflow: { kind: "plan", workflowId: WORKFLOW_ID, options: remotePlanWorkflow(fixture.context, {
          planId: "20260921-canonical",
          title: "Canonical",
          workflowId: WORKFLOW_ID,
        }) },
        operationId: "op-canonical",
        expected: stale,
        expectedCatalogRevision: 0,
      }),
    );
    expect(refusal.code).toBe("execution.stale-token");
    expect(await intentPhases(fixture.context, "op-canonical")).toEqual(["prepared"]);
    expect(await intentPhases(fixture.context, "op-noncanonical")).toEqual(["prepared"]);
    expect(await one(fixture.context, "select count(*) as n from execution_workflows where workflow_id = ?", WORKFLOW_ID)).toEqual({ n: 0 });
  });
});

describe("remotely bound registration legacy resolution recovery", () => {
  test("an unresolved conflict keeps its reservation and names the resolution path", async () => {
    const fixture = await remoteFixture("remote-legacy-conflicted");
    const request = legacyRemoteRequest(fixture, "op-legacy-conflicted", "20260921-legacy-conflicted", "Legacy conflicted");
    const seeded = await seedPreparedRemoteRegistration(fixture, request);
    await conflictFrozenIntent(fixture.context, seeded.remoteOperationId);
    const context = registrationContext(fixture, WORKFLOW_ID);

    const refusal = await refusalOf(() => commitExecutionRegistration(context, request));
    expect(refusal.code).toBe("collaboration.operation-partial");
    expect(String(detailsOf(refusal).recovery)).toContain("outbox-resolve");
    expect(await intentPhases(fixture.context, request.operationId)).toEqual(["prepared"]);
    expect(await one(fixture.context, "select count(*) as n from execution_workflows")).toEqual({ n: 0 });
  });

  test("an unreadable confirmed receipt keeps its reservation instead of finalizing", async () => {
    const fixture = await remoteFixture("remote-legacy-undisclosed");
    const request = legacyRemoteRequest(fixture, "op-legacy-undisclosed", "20260921-legacy-undisclosed", "Legacy undisclosed");
    const seeded = await seedPreparedRemoteRegistration(fixture, request);
    const heads = await conflictFrozenIntent(fixture.context, seeded.remoteOperationId);
    const original = await readRemoteIntent(fixture.context, seeded.remoteOperationId);
    if (original.event === null) throw new Error("fixture: the conflicted intent discloses no frozen event");
    const resolutionId = "00000000-0000-4000-8000-000000000902";
    await prepareRemoteResolution(fixture.context, seeded.remoteOperationId, {
      operationId: resolutionId,
      operator: "ops-engineer",
      reason: "merge the fork",
      event: { ...original.event, operationId: resolutionId, parents: heads },
    });
    await confirmFrozenIntent(fixture.context, resolutionId);
    const db = new DatabaseSync(resolveCollaborationLocation(fixture.context).dbPath);
    try {
      db.prepare("update remote_bindings set verified_at = ?").run(new Date(Date.now() - 61_000).toISOString());
    } finally {
      db.close();
    }

    const refusal = await refusalOf(() => commitExecutionRegistration(registrationContext(fixture, WORKFLOW_ID), request));
    expect(refusal.code).toBe("collaboration.operation-partial");
    expect(detailsOf(refusal).cause_code).toBe("remote.unavailable");
    expect(await intentPhases(fixture.context, request.operationId)).toEqual(["prepared"]);
    expect(await bindingOf(fixture.context, WORKFLOW_ID)).toBeUndefined();
    expect(await one(fixture.context, "select count(*) as n from execution_workflows")).toEqual({ n: 0 });
  });

  test("the shipped derived id finds a declined legacy operation id", async () => {
    const fixture = await remoteFixture("remote-declined-legacy-derived");
    const iterationId = "20260921-declined-legacy-derived";
    const planIds = [`${iterationId}-row-a`, `${iterationId}-row-b`];
    const base = legacyIterationRequest(fixture, "op-derived-placeholder", iterationId, planIds);
    const identity = canonicalRegistrationIdentity(base);
    const legacyIdentity = normalizeIterationPlanPaths(identity);
    const priorDelta = {
      entities: [
        { kind: "iteration" as const, id: iterationId, title: iterationId, rootKind: "iterations" as const, relativePath: iterationId },
      ],
      binding: { catalogKind: "iteration" as const, catalogId: iterationId },
    };
    const canonicalId = derivedOperationIdForTest(base.actor, identity.workflow, base.delta);
    const legacyIds = [
      derivedOperationIdForTest(base.actor, identity.workflow, priorDelta),
      derivedOperationIdForTest(base.actor, legacyIdentity.workflow, base.delta),
      derivedOperationIdForTest(base.actor, legacyIdentity.workflow, priorDelta),
    ].filter((id, index, all) => id !== canonicalId && all.indexOf(id) === index);
    expect(legacyIds.length).toBeGreaterThan(0);
    const legacyId = legacyIds[0]!;
    const legacyRequest = { ...base, operationId: legacyId };
    const seeded = await seedPreparedRemoteRegistration(fixture, legacyRequest);
    await abandonRemoteIntent(fixture.context, { operationId: seeded.remoteOperationId, reason: "superseded by review" });
    const context = registrationContext(fixture, iterationId);
    const stale = fixture.token;
    expect((await refusalOf(() => commitExecutionRegistration(context, legacyRequest))).code).toBe("remote.effect-abandoned");

    const advance = legacyRemoteRequest(fixture, "op-derived-advance", "20260921-derived-advance", "Derived advance", "wf-derived-advance");
    await commitExecutionRegistration(registrationContext(fixture, "wf-derived-advance"), advance);

    const workflow = () => ({
      kind: "iteration" as const,
      workflowId: iterationId,
      options: remoteIterationWorkflow(fixture.context, {
        iterationId,
        rows: planIds.map((planId) => ({ planId, title: `Plan ${planId}` })),
      }),
    });
    const shipped = await refusalOf(() =>
      registerShippedCatalogExecution(context, {
        actor: "project-manager",
        workflow: workflow(),
        expected: stale,
        expectedCatalogRevision: 0,
      }),
    );
    expect(shipped.code).toBe("remote.effect-abandoned");
    expect(shipped.message).toContain("NEW operation id");
    expect(shipped.message).not.toContain("stale-token");

    const fresh = await readExecutionState(fixture.context);
    const changed = await refusalOf(() =>
      registerShippedCatalogExecution(context, {
        actor: "another-actor",
        workflow: workflow(),
        operationId: legacyId,
        expected: fresh.token,
        expectedCatalogRevision: 0,
      }),
    );
    expect(changed.code).toBe("execution.operation-conflict");
  });
});

describe("remotely bound registration settled-effect mismatches", () => {
  test("a confirmed effect that omits a reviewed entity writes no execution binding", async () => {
    const fixture = await remoteFixture("remote-settled-missing-entity");
    const planId = "20260921-settled-missing-entity";
    const request = legacyRemoteRequest(fixture, "op-settled-missing-entity", planId, "Settled missing entity");
    const refused = await expectSettledMismatch(fixture, request, (project) => {
      const entities = project.catalogEntities as Array<Record<string, unknown>>;
      return { ...project, catalogEntities: entities.filter((row) => !(row.kind === "plan" && row.id === planId)) };
    });
    expect(detailsOf(refused)).toMatchObject({ missing_entity: { kind: "plan", id: planId } });
  });

  test("a confirmed effect that changes a reviewed field writes no execution binding", async () => {
    const fixture = await remoteFixture("remote-settled-changed-field");
    const planId = "20260921-settled-changed-field";
    const request = legacyRemoteRequest(fixture, "op-settled-changed-field", planId, "Settled changed field");
    const refused = await expectSettledMismatch(fixture, request, (project) => {
      const entities = project.catalogEntities as Array<Record<string, unknown>>;
      return {
        ...project,
        catalogEntities: entities.map((row) =>
          row.kind === "plan" && row.id === planId ? { ...row, title: "Settled title" } : row,
        ),
      };
    });
    expect(detailsOf(refused)).toMatchObject({ mismatched_entity: { kind: "plan", id: planId } });
  });

  test("a confirmed effect that drops a reviewed link writes no execution binding", async () => {
    const fixture = await remoteFixture("remote-settled-missing-link");
    const iterationId = "20260921-settled-missing-link";
    const planIds = [`${iterationId}-row-a`, `${iterationId}-row-b`];
    const request = legacyIterationRequest(fixture, "op-settled-missing-link", iterationId, planIds);
    const refused = await expectSettledMismatch(fixture, request, (project) => {
      const links = project.catalogLinks as Array<Record<string, unknown>>;
      return {
        ...project,
        catalogLinks: links.filter(
          (link) =>
            !(
              link.fromKind === "plan" &&
              link.fromId === planIds[0] &&
              link.relation === "belongs-to" &&
              link.toKind === "iteration" &&
              link.toId === iterationId
            ),
        ),
      };
    });
    expect(detailsOf(refused)).toMatchObject({
      missing_link: {
        from: { kind: "plan", id: planIds[0] },
        relation: "belongs-to",
        to: { kind: "iteration", id: iterationId },
      },
    });
  });
});

describe("remotely bound registration abandoned legacy intent", () => {
  test("an abandoned legacy intent declines and a new operation id registers locally", async () => {
    const fixture = await remoteFixture("remote-legacy-abandoned");
    const planId = "20260921-legacy-abandoned";
    const request = legacyRemoteRequest(fixture, "op-legacy-abandoned", planId, "Legacy abandoned");
    const seeded = await seedPreparedRemoteRegistration(fixture, request);
    await abandonRemoteIntent(fixture.context, { operationId: seeded.remoteOperationId, reason: "superseded by review" });
    const context = registrationContext(fixture, WORKFLOW_ID);

    const refused = await refusalOf(() => commitExecutionRegistration(context, request));
    expect(refused.code).toBe("remote.effect-abandoned");
    const copy = `${refused.message} ${String(detailsOf(refused).recovery)}`;
    expect(copy).toContain("no provider action is required");
    expect(copy).toContain("local execution only");
    expect(copy).not.toContain("correct the named cause");
    expect(copy).not.toContain("catalog.duplicate");
    expect(await bindingOf(fixture.context, WORKFLOW_ID)).toBeUndefined();
    expect(await one(fixture.context, "select count(*) as n from execution_workflows")).toEqual({ n: 0 });
    expect(
      await one(
        fixture.context,
        "select phase, cause_code from execution_collaboration_intents where operation_id = ?",
        request.operationId,
      ),
    ).toMatchObject({ phase: "declined", cause_code: "remote.effect-abandoned" });

    const replay = await refusalOf(() => commitExecutionRegistration(context, request));
    expect(replay.code).toBe("remote.effect-abandoned");
    expect(replay.message).toContain("NEW operation id");
    expect(replay.message).not.toContain("execution.operation-conflict");
    expect(await one(fixture.context, "select count(*) as n from execution_workflows")).toEqual({ n: 0 });

    const fresh = await readExecutionState(fixture.context);
    const retried = await commitExecutionRegistration(context, {
      ...request,
      operationId: "op-legacy-abandoned-2",
      expected: fresh.token,
    });
    expect(retried).toMatchObject({
      operationId: "op-legacy-abandoned-2",
      workflowId: WORKFLOW_ID,
      catalogRevision: 0,
      recovered: false,
    });
    expect(await one(fixture.context, "select count(*) as n from execution_workflows")).toEqual({ n: 1 });
    expect(outboxRows(fixture.context)).toHaveLength(1);
  });
});

describe("remotely bound shipped registration", () => {
  test("registers a plan execution locally with no provider intent, reservation or catalog binding", async () => {
    const fixture = await remoteFixture("remote-register-plan");
    const workflow = remotePlanWorkflow(fixture.context, {
      planId: "20260921-remote-plan",
      title: "Remote plan",
      workflowId: WORKFLOW_ID,
    });
    const receipt = await registerShippedCatalogExecution(registrationContext(fixture, WORKFLOW_ID), {
      actor: "project-manager",
      workflow: { kind: "plan", workflowId: WORKFLOW_ID, options: workflow },
      operationId: "op-remote-local-plan",
      expected: fixture.token,
    });
    expect(receipt).toEqual({
      operationId: "op-remote-local-plan",
      workflowId: WORKFLOW_ID,
      catalogRevision: 0,
      recovered: false,
    });
    expect(
      await one<Record<string, number>>(
        fixture.context,
        "select (select count(*) from execution_workflows) as workflows, " +
          "(select count(*) from execution_registry) as registry, " +
          "(select count(*) from execution_plans) as plans, " +
          "(select count(*) from execution_operations) as operations, " +
          "(select count(*) from catalog_execution_bindings) as bindings, " +
          "(select count(*) from execution_collaboration_intents) as intents",
      ),
    ).toEqual({ workflows: 1, registry: 1, plans: 1, operations: 1, bindings: 0, intents: 0 });
    expect(outboxRows(fixture.context)).toEqual([]);
  });

  test("registers an iteration execution locally with no provider intent, reservation or catalog binding", async () => {
    const fixture = await remoteFixture("remote-register-iteration");
    const iterationId = "20260921-remote-iteration";
    const options = remoteIterationWorkflow(fixture.context, {
      iterationId,
      rows: [
        { planId: "20260921-remote-row-a", title: "Row A" },
        { planId: "20260921-remote-row-b", title: "Row B" },
      ],
    });
    const receipt = await registerShippedCatalogExecution(registrationContext(fixture, iterationId), {
      actor: "project-manager",
      workflow: { kind: "iteration", workflowId: iterationId, options },
      operationId: "op-remote-local-iteration",
      expected: fixture.token,
    });
    expect(receipt).toEqual({
      operationId: "op-remote-local-iteration",
      workflowId: iterationId,
      catalogRevision: 0,
      recovered: false,
    });
    expect(
      await one<Record<string, number>>(
        fixture.context,
        "select (select count(*) from execution_workflows) as workflows, " +
          "(select count(*) from execution_plans) as plans, " +
          "(select count(*) from execution_operations) as operations, " +
          "(select count(*) from catalog_execution_bindings) as bindings, " +
          "(select count(*) from execution_collaboration_intents) as intents",
      ),
    ).toEqual({ workflows: 1, plans: 2, operations: 1, bindings: 0, intents: 0 });
    expect(outboxRows(fixture.context)).toEqual([]);
  });

  test("replays the same operation without a second workflow or provider intent", async () => {
    const fixture = await remoteFixture("remote-register-replay");
    const workflow = remotePlanWorkflow(fixture.context, {
      planId: "20260921-remote-replay",
      title: "Replay plan",
      workflowId: WORKFLOW_ID,
    });
    const input = {
      actor: "project-manager",
      workflow: { kind: "plan" as const, workflowId: WORKFLOW_ID, options: workflow },
      operationId: "op-remote-local-replay",
      expected: fixture.token,
    };
    const context = registrationContext(fixture, WORKFLOW_ID);
    const first = await registerShippedCatalogExecution(context, input);
    const second = await registerShippedCatalogExecution(context, input);
    expect(second).toEqual(first);
    expect(
      await one<Record<string, number>>(
        fixture.context,
        "select (select count(*) from execution_workflows) as workflows, " +
          "(select count(*) from execution_operations) as operations",
      ),
    ).toEqual({ workflows: 1, operations: 1 });
    expect(outboxRows(fixture.context)).toEqual([]);
  });

  test("registers when the collaboration database is unavailable after execution-store initialization", async () => {
    const fixture = await remoteFixture("remote-register-no-collaboration-db");
    const lane = resolveCollaborationLocation(fixture.context).dbPath;
    rmSync(lane);
    const workflow = remotePlanWorkflow(fixture.context, {
      planId: "20260921-remote-no-db",
      title: "No database",
      workflowId: WORKFLOW_ID,
    });
    const receipt = await registerShippedCatalogExecution(registrationContext(fixture, WORKFLOW_ID), {
      actor: "project-manager",
      workflow: { kind: "plan", workflowId: WORKFLOW_ID, options: workflow },
      operationId: "op-remote-local-no-db",
      expected: fixture.token,
    });
    expect(receipt).toEqual({
      operationId: "op-remote-local-no-db",
      workflowId: WORKFLOW_ID,
      catalogRevision: 0,
      recovered: false,
    });
    expect(await one(fixture.context, "select count(*) as n from execution_workflows")).toEqual({ n: 1 });
    expect(existsSync(lane)).toBe(false);
  });
});
