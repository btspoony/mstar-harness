import { afterAll, beforeAll, describe, expect, spyOn, test } from "bun:test";
import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import * as nodeOs from "node:os";
import { basename, dirname, join, sep } from "node:path";
import { DatabaseSync } from "node:sqlite";
import type { CompletionEvidence } from "../src/kernel/coordination-primitives.js";
import { resolveCollaborationLocation } from "../src/kernel/collaboration-identity.js";
import {
  initializeCollaborationStore,
  writeCollaborationBinding,
  openCollaborationStore,
  readCollaborationAuthority,
  withCollaborationWrite,
  type CollaborationStamp,
} from "../src/kernel/collaboration-store.js";
import {
  repairCompositeAcknowledgement,
  reserveCompositeIntent,
  runCollaborationComposite,
  type CompositeIntent,
} from "../src/application/collaboration-operations.js";
import {
  assertIssueStoreActive,
  captureIssue,
  captureIssueOn,
  closeIssue,
  closeIssueOn,
  getIssue,
  linkIssueOn,
  linkIssueScoped,
  reopenIssue,
  reopenIssueOn,
  listIssues,
  type CaptureInput,
  type ClosureEvidence,
} from "../src/application/issue-use-cases.js";
import {
  bindExecutionSession,
  createExecutionWorkflow,
  parseExecutionToken,
  readExecutionPlan,
  readExecutionState,
  withExecutionTransaction,
  type ExecutionCaller,
  type ExecutionContext,
  type ExecutionPlanView,
  type ExecutionReceipt,
  type ExecutionSessionRef,
  type ExecutionToken,
} from "../src/domains/workflow/execution-store.js";
import {
  completeExecutionPlan,
  deriveResidualEntries,
  mutateExecutionPlan,
  prepareExecutionPlan,
  progressExecutionPlan,
  setCompleteWitnessGapForTest,
} from "../src/application/execution-coordination.js";
import { resolveSddDir } from "../src/kernel/path.js";
import { mutateExecutionWorkflow } from "../src/application/execution-workflow.js";
import type { WorkflowSnapshot } from "../src/domains/workflow/workflow.js";
import type { WorkflowEntry } from "../src/domains/workflow/status.js";
import * as storeModule from "../src/kernel/store-db.js";
import { initializeStore, openStore, type StoreContext, type StoreDb } from "../src/kernel/store-db.js";

const ROOT = realpathSync(mkdtempSync(join(tmpdir(), "mstar-issue-atomicity-")));
const HOME = join(ROOT, "home");
const ACTOR = "pm";
const COMPLETION_PLAN = "plan-findings-completion";
const COMPLETION_WORKFLOW = "wf-findings-completion";
const COMPLETION_TS = "2026-11-21T00:00:00.000Z";
const resolvedEvidence: ClosureEvidence = { reason: "fixed", references: ["p-1"], alignmentRef: "qa-gate:accepted" };
const waivedEvidence: ClosureEvidence = { reason: "not this plan's work", scope: "all", references: [], alignmentRef: "user:alignment" };

let homeSpy: { mockRestore(): void } | undefined;
beforeAll(() => {
  mkdirSync(HOME, { recursive: true });
  homeSpy = spyOn(nodeOs, "homedir").mockImplementation(() => HOME);
});
afterAll(() => {
  homeSpy?.mockRestore();
  rmSync(ROOT, { recursive: true, force: true });
});

const git = (root: string, args: string[]): void => {
  execFileSync("git", args, { cwd: root, stdio: "ignore" });
};

function checkout(name: string): { root: string; harnessDir: string; context: StoreContext } {
  const root = realpathSync(mkdtempSync(join(ROOT, `${name}-`)));
  const origin = `https://github.com/acme/${basename(root)}.git`;
  git(root, ["init", "-q", "-b", "main"]);
  git(root, ["-c", "user.email=test@example.invalid", "-c", "user.name=test", "commit", "-q", "--allow-empty", "-m", "fixture"]);
  git(root, ["remote", "add", "origin", origin]);
  git(root, ["config", `url.${root}.insteadOf`, origin]);
  writeFileSync(join(root, ".mstarc"), "[collaboration]\nmode=local\n");
  const harnessDir = join(root, ".mstar");
  mkdirSync(harnessDir, { recursive: true });
  return { root, harnessDir, context: { harnessDir, checkoutRoot: root } };
}

function collaborationLocation(context: StoreContext) {
  const location = resolveCollaborationLocation(context);
  if (!location.dbPath.startsWith(`${ROOT}${sep}`)) {
    throw new Error(`fixture: resolved collaboration store ${location.dbPath} is outside the temporary root ${ROOT}`);
  }
  return location;
}

function setAuthorityState(context: StoreContext, state: "active" | "staged"): void {
  const db = new DatabaseSync(collaborationLocation(context).dbPath);
  try {
    db.prepare("update collaboration_meta set authority_state = ? where id = 1").run(state);
  } finally {
    db.close();
  }
}

function activate(context: StoreContext): void {
  const location = collaborationLocation(context);
  const db = new DatabaseSync(location.dbPath);
  let authority: { storeId: string; epoch: number } | null = null;
  try {
    db.prepare("update collaboration_meta set authority_state = 'active', activated_at = ? where id = 1").run(new Date().toISOString());
    const row = db.prepare("select store_id, authority_epoch from collaboration_meta where id = 1").get() as { store_id?: unknown; authority_epoch?: unknown } | undefined;
    if (typeof row?.store_id === "string" && typeof row?.authority_epoch === "number") {
      authority = { storeId: row.store_id, epoch: row.authority_epoch };
    }
  } finally {
    db.close();
  }
  if (authority !== null) {
    writeCollaborationBinding(context, { repoKey: location.repoKey, mode: location.mode, storeId: authority.storeId, epoch: authority.epoch, binding: "active" });
  }
}

async function activeStore(name: string): Promise<StoreContext> {
  const fixture = checkout(name);
  (await initializeStore(fixture.context)).close();
  await initializeCollaborationStore(collaborationLocation(fixture.context));
  activate(fixture.context);
  return fixture.context;
}

async function executionPlanFixture(name: string, options: { collaboration?: "active" | "staged"; plans?: readonly string[] } = {}) {
  const fixture = checkout(name);
  const { root: repoRoot, harnessDir, context } = fixture;
  (await initializeStore(context)).close();
  await initializeCollaborationStore(collaborationLocation(context));
  if ((options.collaboration ?? "active") === "active") activate(context);
  const initialized = await readExecutionState(context);
  const workflowId = "wf-issue-batch";
  const planIds = options.plans ?? ["plan-issue-batch"];
  const planId = planIds[0]!;
  const iterationId = "iter-issue-batch";
  const compassRef = `iterations/${iterationId}/delivery-compass.md`;
  const compassPath = join(harnessDir, compassRef);
  mkdirSync(dirname(compassPath), { recursive: true });
  writeFileSync(compassPath, ["---", `iteration_id: ${iterationId}`, "start_date: 2026-10-08", "status: active", "iteration_base_branch: main", "target_branch: main", `plans: [${planIds.join(", ")}]`, "---", "", `# ${iterationId}`, ""].join("\n"));
  const deliveryPath = join(repoRoot, "delivery");
  git(repoRoot, ["worktree", "add", "-q", "-b", "delivery/issue-batch", deliveryPath]);
  const caller: ExecutionCaller = { sessionId: "coordinator-issue-batch", role: "coordinator", workflowId };
  const created = await createExecutionWorkflow({ harnessDir, caller }, {
    entry: { id: workflowId, type: "plan", started_at: "2026-10-08T00:00:00.000Z", dir: `workflows/${workflowId}` } as WorkflowEntry,
    snapshot: {
      schema_version: 1, id: workflowId, type: "plan", status: "running", started_at: "2026-10-08T00:00:00.000Z",
      phase: "phase-1-prepare", project: "harness", compass_ref: compassRef, updated_at: "2026-10-08T00:00:00.000Z",
      delivery_kind: "development", branch: { base: "main", work: "feature/issue-batch", target: "main" },
      delivery_worktree_path: deliveryPath, execution_policy: { plan_parallelism: "serial", worktree_mode: "required" },
      plans: planIds.map((id) => ({ id, title: `Plan ${id}`, file: `plans/${id}.md`, status: "Todo", metadata: { working_branch: "feature/issue-batch" } })),
    } as unknown as WorkflowSnapshot,
    expected: initialized.token,
    operationId: `create-${name}`,
  });
  const workflow = created.data.workflows[0];
  if (workflow === undefined) throw new Error("fixture: execution workflow registration returned no workflow");
  const session = (await bindExecutionSession({ harnessDir, caller }, { workflowId, expected: workflow.workflowToken, operationId: `bind-${name}` })).data;
  return { context, execCtx: { harnessDir, caller }, workflowId, planId, planIds, caller, session };
}

function baseInput(overrides: Partial<CaptureInput> = {}): CaptureInput {
  return {
    title: "residual finding", kind: "bug", severity: "high", impact: "the residual is unfixed",
    acceptance: "the residual is fixed", sourceIdentity: "qc/review.md", rootCauseKey: "missing-guard",
    acceptanceKey: "guard-present", occurrenceKey: "run-1", sourceKind: "qc",
    location: "packages/engine/src/execution-coordination.ts:1", observedBehavior: "the finding is visible",
    evidence: ["stack: TypeError"], discoveredAt: "2026-09-18T10:00:00.000Z", ...overrides,
  };
}

function inTransaction<T>(context: StoreContext, body: (db: StoreDb) => T): T {
  const db = new DatabaseSync(collaborationLocation(context).dbPath);
  const handle = db as unknown as StoreDb;
  try {
    handle.exec("pragma foreign_keys=ON");
    handle.exec("begin immediate");
    try {
      const result = body(handle);
      handle.exec("commit");
      return result;
    } catch (error) {
      handle.exec("rollback");
      throw error;
    }
  } finally {
    db.close();
  }
}

async function inExecutionWrite<T>(context: StoreContext, body: (db: StoreDb) => T): Promise<T> {
  const handle = await openStore(context, "write");
  try {
    handle.db.exec("begin immediate");
    try {
      const result = body(handle.db);
      handle.db.exec("commit");
      return result;
    } catch (error) {
      handle.db.exec("rollback");
      throw error;
    }
  } finally {
    handle.close();
  }
}

async function issueFacts(context: StoreContext) {
  return await withCollaborationWrite(context, (handle) => {
    const db = handle.db;
    const count = (table: string): number => (db.prepare(`select count(*) as n from ${table}`).get() as { n: number }).n;
    const operations = db.prepare("select key_space, result_json from collaboration_operations").all() as Array<{ key_space: string; result_json: string }>;
    return {
      revision: (db.prepare("select revision from collaboration_meta where id = 1").get() as { revision: number }).revision,
      issues: count("issues"),
      occurrences: count("occurrences"),
      provenance: count("provenance"),
      transitions: count("issue_transitions"),
      standalone: operations.filter((row) => row.key_space === "standalone").length,
      composite: operations.filter((row) => row.key_space === "composite").length,
      declined: operations.filter((row) => row.result_json.includes('"declined"')).length,
    };
  });
}

async function executionFacts(context: StoreContext) {
  const handle = await openStore(context, "read");
  try {
    const count = (sql: string): number => (handle.db.prepare(sql).get() as { n: number }).n;
    return {
      storeRevision: (handle.db.prepare("select revision from store_meta where id = 1").get() as { revision: number }).revision,
      operations: count("select count(*) as n from execution_operations"),
      intents: count("select count(*) as n from execution_collaboration_intents"),
    };
  } finally {
    handle.close();
  }
}

async function intentPhases(context: StoreContext, operationId: string): Promise<string[]> {
  const handle = await openStore(context, "read");
  try {
    return (handle.db.prepare("select phase from execution_collaboration_intents where operation_id = ? order by created_at").all(operationId) as Array<{ phase: string }>).map((row) => row.phase);
  } finally {
    handle.close();
  }
}

async function collaborationStamp(context: StoreContext): Promise<CollaborationStamp> {
  const handle = await openCollaborationStore(context, "read");
  try {
    return { repoKey: handle.authority.repoKey, mode: handle.authority.mode, storeId: handle.authority.storeId, epoch: handle.authority.epoch };
  } finally {
    handle.close();
  }
}

async function makeCompositeIntent(
  fixture: Awaited<ReturnType<typeof executionPlanFixture>>,
  operationId: string,
  planToken: ExecutionToken,
  overrides: Partial<CompositeIntent> & { planId?: string } = {},
): Promise<CompositeIntent> {
  const state = await readExecutionState(fixture.execCtx);
  const planId = overrides.planId ?? fixture.planId;
  return {
    key: { executionStoreId: state.storeId, executionEpoch: state.epoch, operationId },
    kind: "residual-add",
    requestHash: `hash-${operationId}`,
    target: overrides.target ?? (await collaborationStamp(fixture.context)),
    scope: { workflowId: fixture.workflowId, planId },
    actor: ACTOR,
    expectedExecution: planToken,
    frozenPayload: JSON.stringify({ plan: planId }),
    ...overrides,
  };
}

async function refusalOf(work: () => Promise<unknown>): Promise<{ code: string; message: string; details?: unknown }> {
  try {
    await work();
    throw new Error("expected a refusal");
  } catch (error) {
    return error as { code: string; message: string; details?: unknown };
  }
}

function detailsOf(refusal: { details?: unknown }): Record<string, unknown> {
  if (refusal.details === null || typeof refusal.details !== "object") throw new Error("refusal carries no details");
  return refusal.details as Record<string, unknown>;
}

const warningOf = (receipt: { recovery?: { warnings?: readonly { message: string }[] } }): string =>
  (receipt.recovery?.warnings ?? []).map((warning) => warning.message).join(" | ");

async function captureAndLinkPlan(context: StoreContext, occurrenceKey: string, planId: string, opPrefix: string, extra: Partial<CaptureInput> = {}) {
  const issue = await captureIssue(context, baseInput({ occurrenceKey, ...extra }), { operationId: `cap-${opPrefix}`, actor: ACTOR });
  await linkIssueScoped(context, issue.issueId, { kind: "plan", target: planId }, { operationId: `link-${opPrefix}`, actor: ACTOR, expectedRevision: issue.revision });
  return issue;
}

describe("execution-issue-atomicity: the composers of one collaboration effect", () => {
  test("atomic issue capture rolls back when plan linking refuses", async () => {
    const context = await activeStore("capture-then-refused-link");
    const before = await issueFacts(context);
    const refused = await refusalOf(async () =>
      inTransaction(context, (db) => {
        const capture = captureIssueOn(db, baseInput(), { operationId: "atomic-capture", actor: ACTOR });
        linkIssueOn(db, capture.issueId, { kind: "plan", target: "p-1" }, { operationId: "atomic-link", actor: ACTOR, expectedRevision: capture.revision + 1 });
      }),
    );
    expect(refused.code).toBe("issue.revision-conflict");
    expect(await issueFacts(context)).toEqual(before);
    expect((await listIssues(context, {})).total).toBe(0);
    expect(await captureIssue(context, baseInput({ occurrenceKey: "after-rollback" }), { operationId: "after-rollback", actor: ACTOR })).toMatchObject({ issueId: "I-000001", created: true });
  });

  test("indexed validation retains field causes, accepted values, safe facts, and refuses before store mutation", async () => {
    const context = await activeStore("invalid-residual-facts");
    expect(deriveResidualEntries([baseInput({ occurrenceKey: "event-17" })])[0]).toMatchObject({ occurrenceKey: "event-17" });
    const before = await issueFacts(context);
    const secret = `sk_live_${"b".repeat(24)}`;
    let failure: unknown;
    try {
      deriveResidualEntries([
        baseInput({ occurrenceKey: "event-bad-kind", kind: "tech-debt" as never }),
        baseInput({ occurrenceKey: "event-bad-both", kind: secret as never, severity: { token: secret } as never }),
        baseInput({ occurrenceKey: "event-mixed-cause", title: "", kind: secret as never }),
      ]);
    } catch (error) {
      failure = error;
    }
    expect(failure).toMatchObject({ code: "coordination.invalid-input", details: { problems: [{ path: "entries[0]" }, { path: "entries[1]" }, { path: "entries[2]" }] } });
    const problems = (failure as { details?: { problems?: Array<{ causes?: Array<{ path?: string; code?: string; message?: string }> }> } }).details?.problems ?? [];
    const causePaths = problems.map((p) => p.causes?.map((c) => c.path));
    expect(causePaths[0]).toEqual(["entries[0].kind"]);
    expect(causePaths[1]).toEqual(["entries[1].kind", "entries[1].severity"]);
    expect(causePaths[2]).toContain("entries[2].title");
    expect(causePaths[2]).toContain("entries[2].kind");
    expect(problems.every((p) => p.causes?.every((c) => c.code === "issue.invalid-payload"))).toBe(true);
    expect(problems[0]?.causes?.[0]?.message).toContain('"bug"|"risk"|"improvement"|"request"|"decision"|"review-obligation"');
    const message = (failure as Error).message;
    expect(JSON.stringify({ message, details: (failure as { details: unknown }).details })).not.toContain(secret);
    expect(message).toContain("Invalid residual-add entries; correct each reported problem, then recovery: mstar plan issue-add.");
    expect(await issueFacts(context)).toEqual(before);

    const corrected = deriveResidualEntries([
      baseInput({ occurrenceKey: "event-corrected-kind", kind: "improvement" }),
      baseInput({ occurrenceKey: "event-corrected-both", kind: "request", severity: "low" }),
    ]);
    expect(corrected.map(({ kind, severity }) => [kind, severity])).toEqual([["improvement", "high"], ["request", "low"]]);
    expect(await issueFacts(context)).toEqual(before);
  });

  test("indexed residual validation rejects sparse holes", () => {
    for (const [entries, expected] of [
      [[baseInput({ occurrenceKey: "event-18" }), , baseInput({ occurrenceKey: "event-20" })], [{ path: "entries[1]" }]],
      [[, ,], [{ path: "entries[0]" }, { path: "entries[1]" }]],
    ] as const) {
      let failure: unknown;
      try {
        deriveResidualEntries(entries as unknown as CaptureInput[]);
      } catch (error) {
        failure = error;
      }
      expect(failure).toMatchObject({ code: "coordination.invalid-input", details: { problems: expected } });
    }
  });

  test("occurrence replay retains the same event identity across capture and plan-link retries", async () => {
    const context = await activeStore("occurrence-replay");
    const input = baseInput({ occurrenceKey: "event-17" });
    const run = () =>
      inTransaction(context, (db) => {
        const captured = captureIssueOn(db, input, { operationId: "capture-event-17", actor: ACTOR });
        linkIssueOn(db, captured.issueId, { kind: "plan", target: "p-1" }, { operationId: "link-event-17", actor: ACTOR, expectedRevision: captured.revision });
        return captured;
      });
    const first = run();
    const beforeReplay = await issueFacts(context);
    expect(run().issueId).toBe(first.issueId);
    expect(await issueFacts(context)).toEqual(beforeReplay);
    expect((await getIssue(context, first.issueId)).occurrences.map(({ occurrenceKey }) => occurrenceKey)).toEqual(["event-17"]);
  });

  test("an issue transition written in a caller's transaction is rolled back with the step that fails after it", async () => {
    const context = await activeStore("close-then-refused-step");
    const closable = await captureIssue(context, baseInput({ occurrenceKey: "closable" }), { operationId: "seed-closable", actor: ACTOR });
    const before = await issueFacts(context);
    const refused = await refusalOf(async () =>
      inTransaction(context, (db) => {
        const closed = closeIssueOn(db, closable.issueId, "resolved", resolvedEvidence, { operationId: "atomic-close", actor: ACTOR, expectedRevision: closable.revision });
        closeIssueOn(db, closable.issueId, "waived", waivedEvidence, { operationId: "atomic-close-2", actor: ACTOR, expectedRevision: closed.revision });
      }),
    );
    expect(refused.code).toBe("issue.invalid-disposition");
    expect(await issueFacts(context)).toEqual(before);
    expect(await getIssue(context, closable.issueId)).toMatchObject({ disposition: "open", revision: closable.revision, transitions: [] });
  });

  test("a reopen body rolls back with a later refused transition in its owner transaction", async () => {
    const context = await activeStore("reopen-then-refused-step");
    const created = await captureIssue(context, baseInput({ occurrenceKey: "reopen-rollback" }), { operationId: "reopen-rollback-seed", actor: ACTOR });
    const closed = await closeIssue(context, created.issueId, "resolved", resolvedEvidence, { operationId: "reopen-rollback-close", actor: ACTOR, expectedRevision: created.revision });
    const before = await issueFacts(context);
    const refused = await refusalOf(async () =>
      inTransaction(context, (db) => {
        const reopened = reopenIssueOn(db, created.issueId, { reason: "retry with new evidence" }, { operationId: "atomic-reopen", actor: ACTOR, expectedRevision: closed.revision });
        reopenIssueOn(db, created.issueId, { reason: "illegal repeated reopen" }, { operationId: "atomic-reopen-again", actor: ACTOR, expectedRevision: reopened.revision });
      }),
    );
    expect(refused.code).toBe("issue.invalid-disposition");
    expect(await issueFacts(context)).toEqual(before);
    const after = await getIssue(context, created.issueId);
    expect(after).toMatchObject({ disposition: "resolved", revision: closed.revision });
    expect(after.transitions).toHaveLength(1);
  });

  test("the public verbs keep one transaction each and the store precondition", async () => {
    const context = await activeStore("public-verbs-own-transaction");
    const created = await captureIssue(context, baseInput({ occurrenceKey: "public" }), { operationId: "public-capture", actor: ACTOR });
    expect(created.created).toBe(true);
    const accepted = await issueFacts(context);
    expect((await refusalOf(() => captureIssue(context, baseInput({ occurrenceKey: "public-2", rootCauseKey: "unknown" }), { operationId: "public-capture-2", actor: ACTOR }))).code).toBe("issue.ambiguous-identity");
    expect(await issueFacts(context)).toEqual(accepted);
    const closed = await closeIssue(context, created.issueId, "resolved", resolvedEvidence, { operationId: "public-close", actor: ACTOR, expectedRevision: created.revision });
    expect(closed.storeRevision).toBe(accepted.revision + 1);
    const beforeReopen = await issueFacts(context);
    const reopened = await reopenIssue(context, created.issueId, { reason: "public reopen" }, { operationId: "public-reopen", actor: ACTOR, expectedRevision: closed.revision });
    expect(reopened.storeRevision).toBe(beforeReopen.revision + 1);
    expect((await getIssue(context, created.issueId)).disposition).toBe("open");

    setAuthorityState(context, "staged");
    try {
      const db = new DatabaseSync(collaborationLocation(context).dbPath);
      try {
        expect(() => assertIssueStoreActive(db as unknown as StoreDb)).toThrow(/store\.not-active/);
      } finally {
        db.close();
      }
      expect((await refusalOf(() => captureIssue(context, baseInput(), { operationId: "staged", actor: ACTOR }))).code).toBe("collaboration.not-active");
    } finally {
      setAuthorityState(context, "active");
    }
  });
});

describe("collaboration composite residual", () => {
  test("an accepted residual commits the issue effect, its receipt and the plan delta once each", async () => {
    const fixture = await executionPlanFixture("composite-accepted");
    const before = await issueFacts(fixture.context);
    const beforeExecution = await executionFacts(fixture.context);
    const plan = await readExecutionPlan(fixture.execCtx, fixture.session, fixture.planId);
    const receipt = await mutateExecutionPlan(fixture.execCtx, { operationId: "composite-add-1", session: fixture.session, expected: plan.token, planId: fixture.planId, operation: { kind: "residual-add", entries: [baseInput({ occurrenceKey: "composite-1" })] } });
    expect(receipt.replayed).toBe(false);
    expect(await issueFacts(fixture.context)).toMatchObject({
      revision: before.revision + 1, issues: before.issues + 1, occurrences: before.occurrences + 1,
      provenance: before.provenance + 2, standalone: before.standalone + 2, composite: before.composite + 1,
    });
    expect(await executionFacts(fixture.context)).toMatchObject({ storeRevision: beforeExecution.storeRevision + 1, operations: beforeExecution.operations + 1, intents: beforeExecution.intents + 1 });
    expect(await intentPhases(fixture.context, "composite-add-1")).toEqual(["confirmed"]);
    const issues = await listIssues(fixture.context, {});
    expect(issues.total).toBe(1);
    expect((await getIssue(fixture.context, issues.items[0]!.id)).provenance.some((entry) => entry.kind === "plan" && entry.target === fixture.planId)).toBe(true);
    expect(parseExecutionToken((await readExecutionPlan(fixture.execCtx, fixture.session, fixture.planId)).token).revision).toBe(parseExecutionToken(plan.token).revision + 1);
  });

  test("an exact retry replays the recorded receipt before the CAS and changes nothing", async () => {
    const fixture = await executionPlanFixture("composite-replay");
    const plan = await readExecutionPlan(fixture.execCtx, fixture.session, fixture.planId);
    const request = { operationId: "composite-replay-1", session: fixture.session, expected: plan.token, planId: fixture.planId, operation: { kind: "residual-add" as const, entries: [baseInput({ occurrenceKey: "replay-1" })] } };
    const first = await mutateExecutionPlan(fixture.execCtx, request);
    const after = await issueFacts(fixture.context);
    const afterExecution = await executionFacts(fixture.context);
    const replay = await mutateExecutionPlan(fixture.execCtx, request);
    expect(replay).toMatchObject({ replayed: true, token: first.token });
    expect(await issueFacts(fixture.context)).toEqual(after);
    expect(await executionFacts(fixture.context)).toEqual(afterExecution);
  });

  test("both crash boundaries resume from the durable reservation without repeating the effect", async () => {
    const fixture = await executionPlanFixture("composite-resumed");
    const plan = await readExecutionPlan(fixture.execCtx, fixture.session, fixture.planId);
    const revision = parseExecutionToken(plan.token).revision;
    const beforeApply = await makeCompositeIntent(fixture, "composite-before-apply", plan.token);
    expect(await withExecutionTransaction(fixture.execCtx, (tx) => reserveCompositeIntent(tx, beforeApply, { revision }))).toMatchObject({ outcome: "reserved", reservedRevision: revision });
    let applies = 0;
    expect((await runCollaborationComposite(fixture.execCtx, beforeApply, { apply: () => { applies += 1; return JSON.stringify({ applied: true }); }, finalize: (_tx, receipt) => ({ applies, revision: receipt.collaborationRevision }) })).applies).toBe(1);
    expect(await intentPhases(fixture.context, "composite-before-apply")).toEqual(["confirmed"]);

    const afterApply = await makeCompositeIntent(fixture, "composite-after-apply", plan.token);
    await withExecutionTransaction(fixture.execCtx, (tx) => reserveCompositeIntent(tx, afterApply, { revision }));
    let effectApplications = 0;
    const interrupted = await refusalOf(() => runCollaborationComposite(fixture.execCtx, afterApply, { apply: () => { effectApplications += 1; return JSON.stringify({ applied: true }); }, finalize: () => { throw new Error("simulated process loss"); } }));
    expect(interrupted.code).toBe("collaboration.operation-partial");
    expect(detailsOf(interrupted)).toMatchObject({ phase: "collaboration-confirmed", operation_id: "composite-after-apply" });
    expect(effectApplications).toBe(1);
    expect(await intentPhases(fixture.context, "composite-after-apply")).toEqual(["prepared"]);
    expect(await runCollaborationComposite(fixture.execCtx, afterApply, { apply: () => { effectApplications += 1; return JSON.stringify({ applied: true }); }, finalize: () => "finalized" })).toBe("finalized");
    expect(effectApplications).toBe(1);
    expect(await intentPhases(fixture.context, "composite-after-apply")).toEqual(["confirmed"]);
  });

  test("a transient failure keeps the reservation and blocks conflicting writers until it resumes", async () => {
    const fixture = await executionPlanFixture("composite-transient");
    const plan = await readExecutionPlan(fixture.execCtx, fixture.session, fixture.planId);
    const intent = await makeCompositeIntent(fixture, "composite-transient-1", plan.token, { requestHash: "hash-transient" });
    await withExecutionTransaction(fixture.execCtx, (tx) => reserveCompositeIntent(tx, intent, { revision: parseExecutionToken(plan.token).revision }));
    const transient = await refusalOf(() => runCollaborationComposite(fixture.execCtx, intent, { apply: () => { throw Object.assign(new Error("the collaboration store is locked"), { code: "store.busy" }); }, finalize: () => "never" }));
    expect(transient.code).toBe("collaboration.operation-partial");
    expect(detailsOf(transient)).toMatchObject({ phase: "prepared", operation_id: "composite-transient-1" });
    expect(await intentPhases(fixture.context, "composite-transient-1")).toEqual(["prepared"]);

    const blocked = await refusalOf(() => progressExecutionPlan(fixture.execCtx, { operationId: "progress-while-reserved", session: fixture.session, expected: plan.token, planId: fixture.planId, operation: { kind: "progress", progress: { status: "InProgress", summary: "blocked", evidence_paths: [] } } }));
    expect(blocked.code).toBe("collaboration.operation-partial");
    expect(detailsOf(blocked)).toMatchObject({ phase: "prepared", operation_id: "composite-transient-1" });
    expect((await readExecutionPlan(fixture.execCtx, fixture.session, fixture.planId)).token).toBe(plan.token);
    expect(await runCollaborationComposite(fixture.execCtx, intent, { apply: () => JSON.stringify({ applied: true }), finalize: () => "completed" })).toBe("completed");
    expect(await intentPhases(fixture.context, "composite-transient-1")).toEqual(["confirmed"]);
  });

  test("a reservation is refreshed when the addressed row moves, and released by its completion", async () => {
    const fixture = await executionPlanFixture("composite-refresh");
    const plan = await readExecutionPlan(fixture.execCtx, fixture.session, fixture.planId);
    const intent = await makeCompositeIntent(fixture, "composite-refresh-1", plan.token, { requestHash: "hash-refresh" });
    await withExecutionTransaction(fixture.execCtx, (tx) => reserveCompositeIntent(tx, intent, { revision: parseExecutionToken(plan.token).revision }));
    const secondComposite = await refusalOf(() => mutateExecutionPlan(fixture.execCtx, { operationId: "composite-refresh-other", session: fixture.session, expected: plan.token, planId: fixture.planId, operation: { kind: "residual-add", entries: [baseInput({ occurrenceKey: "refresh-other" })] } }));
    expect(secondComposite.code).toBe("collaboration.operation-partial");
    expect(detailsOf(secondComposite)).toMatchObject({ operation_id: "composite-refresh-1", phase: "prepared" });

    await inExecutionWrite(fixture.context, (db) => db.prepare("update execution_plans set revision = revision + 1 where workflow_id = ? and plan_id = ?").run(fixture.workflowId, fixture.planId));
    const moved = parseExecutionToken((await readExecutionPlan(fixture.execCtx, fixture.session, fixture.planId)).token).revision;
    expect(await withExecutionTransaction(fixture.execCtx, (tx) => reserveCompositeIntent(tx, intent, { revision: moved }))).toMatchObject({ outcome: "resume", reservedRevision: moved });
    expect(await runCollaborationComposite(fixture.execCtx, intent, { apply: () => JSON.stringify({ applied: true }), finalize: () => "completed" })).toBe("completed");
    expect((await mutateExecutionPlan(fixture.execCtx, { operationId: "composite-refresh-real", session: fixture.session, expected: (await readExecutionPlan(fixture.execCtx, fixture.session, fixture.planId)).token, planId: fixture.planId, operation: { kind: "residual-add", entries: [baseInput({ occurrenceKey: "refresh-real" })] } })).replayed).toBe(false);
    expect((await listIssues(fixture.context, {})).total).toBe(1);
  });

  test("a failed acknowledgement is repaired by a replay without repeating the effect", async () => {
    const fixture = await executionPlanFixture("composite-ack");
    const plan = await readExecutionPlan(fixture.execCtx, fixture.session, fixture.planId);
    const request = { operationId: "composite-ack-1", session: fixture.session, expected: plan.token, planId: fixture.planId, operation: { kind: "residual-add" as const, entries: [baseInput({ occurrenceKey: "ack-1" })] } };
    await mutateExecutionPlan(fixture.execCtx, request);
    const before = await issueFacts(fixture.context);
    const setAck = (value: string | null) =>
      withCollaborationWrite(fixture.context, (handle) => {
        const row = handle.db.prepare("select result_json from collaboration_operations where key_space = 'composite' and operation_id = ?").get("composite-ack-1") as { result_json: string };
        const parsed = JSON.parse(row.result_json) as { receipt: unknown; acknowledgedAt: string | null };
        parsed.acknowledgedAt = value;
        handle.db.prepare("update collaboration_operations set result_json = ? where key_space = 'composite' and operation_id = ?").run(JSON.stringify(parsed), "composite-ack-1");
      });
    const getAck = () =>
      withCollaborationWrite(fixture.context, (handle) => (JSON.parse((handle.db.prepare("select result_json from collaboration_operations where key_space = 'composite' and operation_id = ?").get("composite-ack-1") as { result_json: string }).result_json) as { acknowledgedAt: string | null }).acknowledgedAt);

    await setAck(null);
    expect(await getAck()).toBeNull();
    const state = await readExecutionState(fixture.context);
    await repairCompositeAcknowledgement(fixture.context, { executionStoreId: state.storeId, executionEpoch: state.epoch, operationId: "composite-ack-1" });
    expect(await getAck()).not.toBeNull();

    await setAck(null);
    expect((await mutateExecutionPlan(fixture.execCtx, request)).replayed).toBe(true);
    expect(await issueFacts(fixture.context)).toEqual(before);
    expect(await getAck()).not.toBeNull();

    await setAck(null);
    setAuthorityState(fixture.context, "staged");
    const opsBefore = (await executionFacts(fixture.context)).operations;
    for (let i = 0; i < 2; i += 1) {
      const outstanding = await mutateExecutionPlan(fixture.execCtx, request);
      expect(outstanding.replayed).toBe(true);
      expect(warningOf(outstanding)).toContain("collaboration acknowledgement pending");
    }
    expect((await executionFacts(fixture.context)).operations).toBe(opsBefore);
    setAuthorityState(fixture.context, "active");
    const repaired = await mutateExecutionPlan(fixture.execCtx, request);
    expect(repaired.replayed).toBe(true);
    expect(warningOf(repaired)).not.toContain("collaboration acknowledgement pending");
    expect(await getAck()).not.toBeNull();
  });

  test("a missing or malformed collaboration receipt discloses an unverifiable acknowledgement", async () => {
    const fixture = await executionPlanFixture("composite-ack-unverifiable");
    const plan = await readExecutionPlan(fixture.execCtx, fixture.session, fixture.planId);
    const request = { operationId: "composite-ack-unverifiable-1", session: fixture.session, expected: plan.token, planId: fixture.planId, operation: { kind: "residual-add" as const, entries: [baseInput({ occurrenceKey: "ack-unverifiable" })] } };
    const accepted = await mutateExecutionPlan(fixture.execCtx, request);
    const before = await issueFacts(fixture.context);

    for (const setup of [
      () => withCollaborationWrite(fixture.context, (h) => h.db.prepare("delete from collaboration_operations where key_space = 'composite' and execution_store_id = ? and execution_epoch = ? and operation_id = ?").run(accepted.storeId, accepted.epoch, "composite-ack-unverifiable-1")),
      () => withCollaborationWrite(fixture.context, (h) => h.db.prepare("insert into collaboration_operations(key_space, operation_id, execution_store_id, execution_epoch, request_hash, result_json, collaboration_revision, committed_at) values ('composite', ?, ?, ?, ?, ?, ?, ?)").run("composite-ack-unverifiable-1", accepted.storeId, accepted.epoch, "malformed-hash", "{not-json", 0, new Date().toISOString())),
    ]) {
      await setup();
      for (let i = 0; i < 2; i += 1) {
        const res = await mutateExecutionPlan(fixture.execCtx, request);
        expect(res.replayed).toBe(true);
        const w = warningOf(res);
        expect(w).toContain("collaboration acknowledgement unverifiable");
        expect(w).not.toContain("repairs the acknowledgement only");
        if (i === 0) expect(w).toContain("cannot reconstruct the effect");
      }
    }
    expect(await issueFacts(fixture.context)).toMatchObject({ issues: before.issues, occurrences: before.occurrences, provenance: before.provenance, revision: before.revision });
    expect((await listIssues(fixture.context, {})).total).toBe(1);
  });

  test("a deterministic refusal is declined durably and cannot later apply", async () => {
    const fixture = await executionPlanFixture("composite-declined");
    const outsider = await captureIssue(fixture.context, baseInput({ occurrenceKey: "outsider" }), { operationId: "seed-outsider", actor: ACTOR });
    const plan = await readExecutionPlan(fixture.execCtx, fixture.session, fixture.planId);
    const before = await issueFacts(fixture.context);
    const closeRequest = { operationId: "composite-close-1", session: fixture.session, expected: plan.token, planId: fixture.planId, operation: { kind: "residual-close" as const, issueId: outsider.issueId, disposition: "resolved" as const, expectedIssueRevision: outsider.revision, evidence: resolvedEvidence } };
    expect((await refusalOf(() => mutateExecutionPlan(fixture.execCtx, closeRequest))).code).toBe("issue.scope-refused");
    expect(await issueFacts(fixture.context)).toMatchObject({ issues: before.issues, occurrences: before.occurrences, provenance: before.provenance, transitions: before.transitions, composite: before.composite + 1, declined: before.declined + 1 });
    expect(await intentPhases(fixture.context, "composite-close-1")).toEqual(["declined"]);
    const replayed = await refusalOf(() => mutateExecutionPlan(fixture.execCtx, closeRequest));
    expect(replayed.code).toBe("issue.scope-refused");
    expect(detailsOf(replayed)).toMatchObject({ phase: "declined", operation_id: "composite-close-1" });
    expect((await getIssue(fixture.context, outsider.issueId)).disposition).toBe("open");
    expect((await refusalOf(() => mutateExecutionPlan(fixture.execCtx, { ...closeRequest, operation: { ...closeRequest.operation, expectedIssueRevision: outsider.revision + 1 } }))).code).toBe("execution.operation-conflict");
  });

  test("a durable decline whose execution settlement fails is a partial, never the terminal refusal", async () => {
    const fixture = await executionPlanFixture("composite-decline-unsettled");
    const outsider = await captureIssue(fixture.context, baseInput({ occurrenceKey: "outsider-unsettled" }), { operationId: "seed-outsider-unsettled", actor: ACTOR });
    const plan = await readExecutionPlan(fixture.execCtx, fixture.session, fixture.planId);
    const closeRequest = { operationId: "composite-close-unsettled", session: fixture.session, expected: plan.token, planId: fixture.planId, operation: { kind: "residual-close" as const, issueId: outsider.issueId, disposition: "resolved" as const, expectedIssueRevision: outsider.revision, evidence: resolvedEvidence } };
    const realOpen = storeModule.openStore;
    let writes = 0;
    const spy = spyOn(storeModule, "openStore").mockImplementation(async (ctx, mode) => {
      if (mode === "write" && ctx.harnessDir === fixture.context.harnessDir && ++writes === 2) throw new Error("simulated execution settlement failure");
      return realOpen(ctx, mode);
    });
    let refused: { code: string; message: string; details?: unknown };
    try {
      refused = await refusalOf(() => mutateExecutionPlan(fixture.execCtx, closeRequest));
    } finally {
      spy.mockRestore();
    }
    expect(refused.code).toBe("collaboration.operation-partial");
    expect(refused.message).toContain("issue.scope-refused");
    expect(refused.message).toContain("simulated execution settlement failure");
    expect(refused.message).toContain("prepared");
    expect(refused.details).toMatchObject({ business_cause: { code: "issue.scope-refused" }, settlement_error: expect.stringContaining("simulated execution settlement failure") });
    expect(await intentPhases(fixture.context, "composite-close-unsettled")).toEqual(["prepared"]);
    expect((await refusalOf(() => mutateExecutionPlan(fixture.execCtx, closeRequest))).code).toBe("issue.scope-refused");
    expect(await intentPhases(fixture.context, "composite-close-unsettled")).toEqual(["declined"]);
    expect((await getIssue(fixture.context, outsider.issueId)).disposition).toBe("open");
  });

  test("the multi-entry batch rolls back whole and keeps its child-occurrence conflict", async () => {
    const fixture = await executionPlanFixture("composite-child-conflict");
    const before = await issueFacts(fixture.context);
    const beforeExecution = await executionFacts(fixture.context);
    const plan = await readExecutionPlan(fixture.execCtx, fixture.session, fixture.planId);
    const conflictingEntries = [baseInput({ occurrenceKey: "batch-shared-event" }), baseInput({ occurrenceKey: "batch-shared-event", observedBehavior: "different observation reuses the same event key" })];
    const callBatch = (operationId: string, entries: CaptureInput[]) => mutateExecutionPlan(fixture.execCtx, { operationId, session: fixture.session, expected: plan.token, planId: fixture.planId, operation: { kind: "residual-add", entries } });
    const expectedConflict = { entryIndex: 1, entryPath: "entries[1].occurrenceKey", childOperation: "capture", childOperationIdOrigin: "session + plan + entry occurrenceKey", causeCode: "store.operation-conflict" };
    for (const opId of ["outer-batch-first", "outer-batch-second"]) {
      const conflict = await refusalOf(() => callBatch(opId, conflictingEntries));
      expect(conflict.code).toBe("store.operation-conflict");
      expect(detailsOf(conflict)).toMatchObject(expectedConflict);
    }
    expect(await issueFacts(fixture.context)).toMatchObject({ issues: before.issues, occurrences: before.occurrences, provenance: before.provenance, transitions: before.transitions, revision: before.revision, declined: before.declined + 2 });
    expect((await readExecutionPlan(fixture.execCtx, fixture.session, fixture.planId)).token).toBe(plan.token);
    expect((await executionFacts(fixture.context)).operations).toBe(beforeExecution.operations);

    expect((await callBatch("outer-batch-corrected", [baseInput({ occurrenceKey: "batch-event-1" }), baseInput({ occurrenceKey: "batch-event-2", observedBehavior: "a distinct observation with its own event key" })])).replayed).toBe(false);
    const issues = await listIssues(fixture.context, {});
    expect(issues.total).toBe(1);
    expect((await getIssue(fixture.context, issues.items[0]!.id)).occurrences.map(({ occurrenceKey }) => occurrenceKey)).toEqual(["batch-event-1", "batch-event-2"]);
    expect(await issueFacts(fixture.context)).toMatchObject({ issues: 1, occurrences: 2, standalone: before.standalone + 4 });
  });

  test("an unavailable collaboration authority refuses before any reservation and never reports success", async () => {
    const fixture = await executionPlanFixture("composite-unavailable", { collaboration: "staged" });
    const plan = await readExecutionPlan(fixture.execCtx, fixture.session, fixture.planId);
    const beforeExecution = await executionFacts(fixture.context);
    expect((await refusalOf(() => mutateExecutionPlan(fixture.execCtx, { operationId: "composite-unavailable-1", session: fixture.session, expected: plan.token, planId: fixture.planId, operation: { kind: "residual-add", entries: [baseInput({ occurrenceKey: "unavailable-1" })] } }))).code).toBe("collaboration.not-active");
    expect(await executionFacts(fixture.context)).toEqual(beforeExecution);
    expect((await readExecutionPlan(fixture.execCtx, fixture.session, fixture.planId)).token).toBe(plan.token);
  });

  test("a terminal lifecycle close is withheld while a composite reservation is pending", async () => {
    const fixture = await executionPlanFixture("composite-lifecycle");
    const plan = await readExecutionPlan(fixture.execCtx, fixture.session, fixture.planId);
    const intent = await makeCompositeIntent(fixture, "composite-lifecycle", plan.token, { requestHash: "hash-lifecycle" });
    await withExecutionTransaction(fixture.execCtx, (tx) => reserveCompositeIntent(tx, intent, { revision: parseExecutionToken(plan.token).revision }));
    const close = (operationId: string) => ({ operationId, session: fixture.session, operation: { kind: "lifecycle" as const, status: "failed" as const, reason: "operator stopped the lifecycle" } });
    const withheld = await refusalOf(() => mutateExecutionWorkflow(fixture.execCtx, close("close-while-reserved")));
    expect(withheld.code).toBe("collaboration.operation-partial");
    expect(detailsOf(withheld)).toMatchObject({ operation_id: "composite-lifecycle", phase: "prepared" });
    expect((await readExecutionPlan(fixture.execCtx, fixture.session, fixture.planId)).token).toBe(plan.token);
    expect(await runCollaborationComposite(fixture.execCtx, intent, { apply: () => JSON.stringify({ applied: true }), finalize: () => "completed" })).toBe("completed");
    expect((await mutateExecutionWorkflow(fixture.execCtx, close("close-after-finalize"))).replayed).toBe(false);
    expect((await refusalOf(() => mutateExecutionPlan(fixture.execCtx, { operationId: "post-close-add", session: fixture.session, expected: plan.token, planId: fixture.planId, operation: { kind: "residual-add", entries: [baseInput({ occurrenceKey: "post-close" })] } }))).code).toBe("coordination.workflow-not-running");
  });

  test("a composite admitted while running still finalizes after the lifecycle ends", async () => {
    const fixture = await executionPlanFixture("composite-after-lifecycle");
    const plan = await readExecutionPlan(fixture.execCtx, fixture.session, fixture.planId);
    const intent = await makeCompositeIntent(fixture, "composite-after-lifecycle", plan.token, { requestHash: "hash-after-lifecycle" });
    await withExecutionTransaction(fixture.execCtx, (tx) => reserveCompositeIntent(tx, intent, { revision: parseExecutionToken(plan.token).revision }));
    let applications = 0;
    expect((await refusalOf(() => runCollaborationComposite(fixture.execCtx, intent, { apply: () => { applications += 1; return JSON.stringify({ applied: true }); }, finalize: () => { throw new Error("simulated process loss"); } }))).code).toBe("collaboration.operation-partial");
    expect(applications).toBe(1);
    await inExecutionWrite(fixture.context, (db) => {
      const stored = JSON.parse((db.prepare("select state_json from execution_workflows where workflow_id = ?").get(fixture.workflowId) as { state_json: string }).state_json) as Record<string, unknown>;
      stored.status = "failed";
      db.prepare("update execution_workflows set state_json = ? where workflow_id = ?").run(JSON.stringify(stored), fixture.workflowId);
    });
    expect(await runCollaborationComposite(fixture.execCtx, intent, { apply: () => { applications += 1; return JSON.stringify({ applied: true }); }, finalize: () => "finalized" })).toBe("finalized");
    expect(applications).toBe(1);
    expect(await intentPhases(fixture.context, "composite-after-lifecycle")).toEqual(["confirmed"]);
  });

  test("an operation id is reserved across plans and both execution ledgers", async () => {
    const fixture = await executionPlanFixture("composite-namespace", { plans: ["plan-issue-batch", "plan-issue-second"] });
    const [planAId, planBId] = fixture.planIds;
    if (planAId === undefined || planBId === undefined) throw new Error("fixture: two plans expected");
    const planA = await readExecutionPlan(fixture.execCtx, fixture.session, planAId);
    const planB = await readExecutionPlan(fixture.execCtx, fixture.session, planBId);
    const sharedId = "composite-shared-id";
    const intent = await makeCompositeIntent(fixture, sharedId, planA.token, { planId: planAId, requestHash: "hash-shared-id" });
    await withExecutionTransaction(fixture.execCtx, (tx) => reserveCompositeIntent(tx, intent, { revision: parseExecutionToken(planA.token).revision }));
    const beforeOperations = (await executionFacts(fixture.context)).operations;
    const stolen = await refusalOf(() => progressExecutionPlan(fixture.execCtx, { operationId: sharedId, session: fixture.session, expected: planB.token, planId: planBId, operation: { kind: "progress", progress: { status: "InProgress", summary: "stolen id", evidence_paths: [] } } }));
    expect(stolen.code).toBe("execution.operation-conflict");
    expect(detailsOf(stolen)).toMatchObject({ operation_id: sharedId });
    expect((await readExecutionPlan(fixture.execCtx, fixture.session, planBId)).token).toBe(planB.token);
    expect((await executionFacts(fixture.context)).operations).toBe(beforeOperations);
    expect((await refusalOf(() => mutateExecutionPlan(fixture.execCtx, { operationId: sharedId, session: fixture.session, expected: planB.token, planId: planBId, operation: { kind: "residual-add", entries: [baseInput({ occurrenceKey: "namespace-b" })] } }))).code).toBe("execution.operation-conflict");
    expect((await listIssues(fixture.context, {})).total).toBe(0);
    expect(await runCollaborationComposite(fixture.execCtx, intent, { apply: () => JSON.stringify({ applied: true }), finalize: () => "finalized" })).toBe("finalized");
    expect((await mutateExecutionPlan(fixture.execCtx, { operationId: "composite-namespace-b", session: fixture.session, expected: planB.token, planId: planBId, operation: { kind: "residual-add", entries: [baseInput({ occurrenceKey: "namespace-b-ok" })] } })).replayed).toBe(false);
    expect((await listIssues(fixture.context, {})).total).toBe(1);
  });

  test("a wrong collaboration binding refuses before the effect runs", async () => {
    const fixture = await executionPlanFixture("composite-binding");
    const state = await readExecutionState(fixture.execCtx);
    const intent = await makeCompositeIntent(fixture, "composite-binding-1", state.token, {
      requestHash: "forged-fingerprint",
      target: { repoKey: "github/acme/other", mode: "local", storeId: "00000000-0000-4000-8000-000000000000", epoch: 1 },
      frozenPayload: "{}",
    });
    const refused = await refusalOf(() => runCollaborationComposite(fixture.execCtx, intent, { apply: () => "never applied", finalize: () => "never finalized" }));
    expect(refused.code).toBe("collaboration.operation-partial");
    expect(detailsOf(refused)).toMatchObject({ phase: "prepared", cause_code: "collaboration.stale-binding" });
    expect(await issueFacts(fixture.context)).toMatchObject({ issues: 0, composite: 0 });
  });

  test("an unbound checkout refuses a residual write before any reservation", async () => {
    const fixture = await executionPlanFixture("composite-unbound");
    const plan = await readExecutionPlan(fixture.execCtx, fixture.session, fixture.planId);
    rmSync(join(fixture.context.harnessDir, "collaboration-binding.json"), { force: true });
    const beforeExecution = await executionFacts(fixture.context);
    expect((await refusalOf(() => mutateExecutionPlan(fixture.execCtx, { operationId: "composite-unbound-1", session: fixture.session, expected: plan.token, planId: fixture.planId, operation: { kind: "residual-add", entries: [baseInput({ occurrenceKey: "unbound-1" })] } }))).code).toBe("collaboration.stale-binding");
    expect(await executionFacts(fixture.context)).toEqual(beforeExecution);
    expect(await intentPhases(fixture.context, "composite-unbound-1")).toEqual([]);
    expect((await readExecutionPlan(fixture.execCtx, fixture.session, fixture.planId)).token).toBe(plan.token);
    activate(fixture.context);
    expect((await mutateExecutionPlan(fixture.execCtx, { operationId: "composite-unbound-2", session: fixture.session, expected: plan.token, planId: fixture.planId, operation: { kind: "residual-add", entries: [baseInput({ occurrenceKey: "unbound-2" })] } })).replayed).toBe(false);
    expect(await issueFacts(fixture.context)).toMatchObject({ issues: 1, occurrences: 1 });
  });
});

async function completionFixture(name: string, findingsCleanup: "zero-residual" | "allow-residual" = "allow-residual") {
  const fixture = checkout(name);
  const { root, harnessDir, context } = fixture;
  (await initializeStore(context)).close();
  await initializeCollaborationStore(collaborationLocation(context));
  activate(context);
  const initialized = await readExecutionState(context);
  const worktreePath = join(root, "wt-completion-findings");
  git(root, ["worktree", "add", "-q", "-b", `feature/${COMPLETION_PLAN}`, worktreePath]);
  writeFileSync(join(worktreePath, "slice.txt"), "reviewed slice\n");
  git(worktreePath, ["add", "-A"]);
  git(worktreePath, ["-c", "user.email=test@example.invalid", "-c", "user.name=test", "commit", "-q", "-m", "feat: slice"]);
  const sourceSha = execFileSync("git", ["rev-parse", "HEAD"], { cwd: worktreePath, encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] }).trim();
  const baseSha = execFileSync("git", ["rev-parse", "HEAD"], { cwd: root, encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] }).trim();
  const caller: ExecutionCaller = { sessionId: `coordinator-${name}`, role: "coordinator", workflowId: COMPLETION_WORKFLOW };
  const created = await createExecutionWorkflow({ harnessDir, caller }, {
    entry: { id: COMPLETION_WORKFLOW, type: "plan", started_at: COMPLETION_TS, dir: `workflows/${COMPLETION_WORKFLOW}` } as WorkflowEntry,
    snapshot: {
      schema_version: 1, id: COMPLETION_WORKFLOW, type: "plan", status: "running", started_at: COMPLETION_TS, updated_at: COMPLETION_TS,
      phase: "phase-2-execute", project: "harness", delivery_kind: "development",
      branch: { base: "main", work: `feature/${COMPLETION_PLAN}`, target: "main" },
      execution_policy: { plan_parallelism: "serial", worktree_mode: "required" },
      plans: [{ id: COMPLETION_PLAN, title: `Plan ${COMPLETION_PLAN}`, file: `plans/${COMPLETION_PLAN}.md`, status: "Todo" }],
    } as unknown as WorkflowSnapshot,
    expected: initialized.token,
    operationId: `create-${name}`,
  });
  const session = (await bindExecutionSession({ harnessDir, caller }, { workflowId: COMPLETION_WORKFLOW, expected: created.data.workflows[0]!.workflowToken, operationId: `bind-${name}` })).data;
  const planContext: ExecutionContext = { ...context, caller };
  const token = async (): Promise<ExecutionToken> => (await readExecutionPlan(planContext, session, COMPLETION_PLAN)).token;
  await prepareExecutionPlan(planContext, { operationId: `prepare-${name}`, session, expected: await token(), planId: COMPLETION_PLAN, operation: { kind: "prepare", config: { worktreePath, workingBranch: `feature/${COMPLETION_PLAN}`, findingsCleanup } } });
  await progressExecutionPlan(planContext, { operationId: `progress-${name}`, session, expected: await token(), planId: COMPLETION_PLAN, operation: { kind: "progress", progress: { status: "InProgress", summary: "reviewed", evidence_paths: [] } } });
  const sddDir = resolveSddDir(harnessDir, COMPLETION_PLAN);
  mkdirSync(sddDir, { recursive: true });
  const bodies = { qc: join(sddDir, "qc1.md"), consolidated: join(sddDir, "qc.md"), acceptance: join(sddDir, "acceptance.md") };
  writeFileSync(bodies.qc, "reviewed QC body\n");
  writeFileSync(bodies.consolidated, "consolidated QC body\n");
  writeFileSync(bodies.acceptance, "acceptance verdict body\n");
  const evidence: CompletionEvidence = { source_sha: sourceSha, review_base: baseSha, review_head: sourceSha, qc: { decision: "Approve", reports: [bodies.qc], consolidated: bodies.consolidated }, acceptance: { gate: "pm-acceptance", decision: "pass", report: bodies.acceptance } };
  return {
    context, planContext, session, planId: COMPLETION_PLAN, worktreePath, token,
    complete: async (operationId: string): Promise<ExecutionReceipt<ExecutionPlanView>> => completeExecutionPlan(planContext, { operationId, session, expected: await token(), planId: COMPLETION_PLAN, operation: { kind: "complete", evidence } }),
  };
}

describe("collaboration findings observation \u2014 completion evidence", () => {
  test("collaboration findings observation: an open critical refuses completion and leaves the row unchanged", async () => {
    const fixture = await completionFixture("completion-findings-open");
    const issue = await captureAndLinkPlan(fixture.context, "completion-critical", fixture.planId, "completion-critical", { severity: "critical" });
    const refusal = await refusalOf(() => fixture.complete("complete-findings-open"));
    expect(refusal.code).toBe("coordination.findings-open");
    expect(detailsOf(refusal)).toMatchObject({ findings: [issue.issueId], findings_cleanup: "allow-residual" });
    expect((await readExecutionPlan(fixture.planContext, fixture.session, fixture.planId)).data.plan.status).toBe("InProgress");
  });

  test("collaboration gate evidence: a findings change in the proof gap refuses as stale", async () => {
    const fixture = await completionFixture("completion-findings-stale");
    let seamRan = false;
    setCompleteWitnessGapForTest(() => {
      seamRan = true;
      const db = new DatabaseSync(collaborationLocation(fixture.context).dbPath);
      try {
        db.prepare("update collaboration_meta set revision = revision + 1 where id = 1").run();
      } finally {
        db.close();
      }
    });
    try {
      const refusal = await refusalOf(() => fixture.complete("complete-findings-stale"));
      expect(seamRan).toBe(true);
      expect(refusal.code).toBe("collaboration.observation-stale");
      const details = detailsOf(refusal);
      expect(details.plan_id).toBe(fixture.planId);
      const observed = details.observed as { asOf: string; revision: number };
      const current = details.current as { asOf: string; revision: number };
      expect(observed.asOf).toMatch(/^\d{4}-\d{2}-\d{2}T/);
      expect(current.revision).toBe(observed.revision + 1);
    } finally {
      setCompleteWitnessGapForTest(undefined);
    }
    expect((await readExecutionPlan(fixture.planContext, fixture.session, fixture.planId)).data.plan.status).toBe("InProgress");
  });

  test("collaboration findings observation: a legitimate completion records the accepted observation", async () => {
    const fixture = await completionFixture("completion-findings-recorded");
    const receipt = await fixture.complete("complete-findings-recorded");
    expect(receipt.data.plan.status).toBe("Done");
    const recorded = (receipt.data.plan.metadata as Record<string, unknown>).completion_findings as Record<string, unknown>;
    expect(recorded).toMatchObject({ scope: { kind: "plan", key: fixture.planId }, completeness: "complete", mode: "allow-residual", open: [] });
    expect(recorded.asOf).toMatch(/^\d{4}-\d{2}-\d{2}T/);
    expect(Number.isInteger(recorded.revision)).toBe(true);
    expect((recorded.authority as Record<string, unknown>).storeId).toBe((await readCollaborationAuthority(fixture.context)).storeId);
  });

  test("collaboration gate evidence: a later finding never rewrites the recorded completion evidence", async () => {
    const fixture = await completionFixture("completion-findings-recorded-stable");
    const receipt = await fixture.complete("complete-findings-recorded-stable");
    expect(receipt.data.plan.status).toBe("Done");
    const recorded = (receipt.data.plan.metadata as Record<string, unknown>).completion_findings;
    expect((recorded as Record<string, unknown>).open).toEqual([]);
    await captureAndLinkPlan(fixture.context, "completion-after-done", fixture.planId, "completion-after-done", { severity: "critical" });
    const later = await readExecutionPlan(fixture.planContext, fixture.session, fixture.planId);
    expect(later.data.plan.status).toBe("Done");
    expect((later.data.plan.metadata as Record<string, unknown>).completion_findings).toEqual(recorded);
  });

  test("collaboration findings observation: zero-residual blocks an open medium and passes once it is legitimately zero", async () => {
    const fixture = await completionFixture("completion-findings-zero", "zero-residual");
    const issue = await captureAndLinkPlan(fixture.context, "completion-zero", fixture.planId, "completion-zero");
    const refusal = await refusalOf(() => fixture.complete("complete-findings-zero-open"));
    expect(refusal.code).toBe("coordination.findings-open");
    expect(detailsOf(refusal)).toMatchObject({ findings_cleanup: "zero-residual", findings: [issue.issueId] });
    await withCollaborationWrite(fixture.context, (handle) => {
      handle.db.prepare("update issues set disposition = 'resolved' where id = ?").run(issue.issueId);
      handle.db.prepare("update collaboration_meta set revision = revision + 1 where id = 1").run();
    });
    const receipt = await fixture.complete("complete-findings-zero-closed");
    expect(receipt.data.plan.status).toBe("Done");
    expect(((receipt.data.plan.metadata as Record<string, unknown>).completion_findings as Record<string, unknown>).mode).toBe("zero-residual");
  });
});
