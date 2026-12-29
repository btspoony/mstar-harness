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

async function collaborationStamp(context: StoreContext): Promise<CollaborationStamp> {
  const handle = await openCollaborationStore(context, "read");
  try {
    return { repoKey: handle.authority.repoKey, mode: handle.authority.mode, storeId: handle.authority.storeId, epoch: handle.authority.epoch };
  } finally {
    handle.close();
  }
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

describe("residual plan operations without cross-store 2PC", () => {
  test("an accepted residual commits the issue effect once and replays its recorded execution receipt", async () => {
    const fixture = await executionPlanFixture("residual-accepted");
    const token = (await readExecutionPlan(fixture.execCtx, fixture.session, fixture.planId)).token;
    const before = await issueFacts(fixture.context);
    const request = {
      operationId: "residual-add-1",
      session: fixture.session,
      expected: token,
      planId: fixture.planId,
      operation: { kind: "residual-add" as const, entries: [baseInput({ occurrenceKey: "residual-1" })] },
    };
    const receipt = await mutateExecutionPlan(fixture.execCtx, request);
    expect(receipt.replayed).toBe(false);
    const after = await issueFacts(fixture.context);
    expect(after.issues).toBe(before.issues + 1);
    expect(after.composite).toBe(before.composite);
    const replay = await mutateExecutionPlan(fixture.execCtx, request);
    expect(replay.replayed).toBe(true);
    expect((await issueFacts(fixture.context)).issues).toBe(after.issues);
  });

  test("a deterministic residual refusal leaves no execution receipt and repeats on retry", async () => {
    const fixture = await executionPlanFixture("residual-declined");
    const token = (await readExecutionPlan(fixture.execCtx, fixture.session, fixture.planId)).token;
    const outsider = await captureIssue(fixture.context, baseInput({ occurrenceKey: "outsider-1" }), { operationId: "capture-outsider", actor: ACTOR });
    const request = {
      operationId: "residual-close-1",
      session: fixture.session,
      expected: token,
      planId: fixture.planId,
      operation: {
        kind: "residual-close" as const,
        issueId: outsider.issueId,
        disposition: "resolved" as const,
        expectedIssueRevision: outsider.revision,
        evidence: resolvedEvidence,
      },
    };
    const beforeExecution = await executionFacts(fixture.context);
    const first = await refusalOf(() => mutateExecutionPlan(fixture.execCtx, request));
    expect(first.code).toBe("issue.scope-refused");
    const second = await refusalOf(() => mutateExecutionPlan(fixture.execCtx, request));
    expect(second.code).toBe("issue.scope-refused");
    expect((await executionFacts(fixture.context)).operations).toBe(beforeExecution.operations);
  });

  test("an unavailable collaboration authority refuses before any issue write", async () => {
    const fixture = await executionPlanFixture("residual-unavailable", { collaboration: "staged" });
    const token = (await readExecutionPlan(fixture.execCtx, fixture.session, fixture.planId)).token;
    const beforeExecution = await executionFacts(fixture.context);
    const refusal = await refusalOf(() => mutateExecutionPlan(fixture.execCtx, {
      operationId: "residual-unavailable-1",
      session: fixture.session,
      expected: token,
      planId: fixture.planId,
      operation: { kind: "residual-add", entries: [baseInput({ occurrenceKey: "unavailable-1" })] },
    }));
    expect(refusal.code).toBe("collaboration.not-active");
    expect((await executionFacts(fixture.context)).operations).toBe(beforeExecution.operations);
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
