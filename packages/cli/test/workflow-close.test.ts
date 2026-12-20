import { afterEach, describe, expect, test } from "bun:test";
import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { ensureCollaborationAuthority } from "@mstar-harness/engine/application";
import { encodeExecutionSessionRef, evaluatePostMergeCloseFromExecutionAuthority, readExecutionAuthority } from "@mstar-harness/engine/workflow";
import { initializeStore, openStore, readCollaborationAuthority, serializeExecutionValue, type ExecutionIdentity, type StoreContext } from "@mstar-harness/engine/kernel";
import { semanticRequestHash } from "../../engine/src/domains/workflow/execution-store.js";
import { PLAN_OPERATION_SEMANTICS, selectSemanticFields } from "../../engine/src/kernel/recovery-intent.js";

import { receiptStable, runCli, writeFixtureRepoId, type RunResult } from "./harness";
import { planFrontMatter } from "./support/plan-frontmatter.mjs";

// see packages/commands/src/families/execution-entries.ts (plan.run): the workflow id is the
// plan document's own id, so both names address the same lifecycle.
const PLAN_ID = "plan-close";
const WORKFLOW_ID = PLAN_ID;
const COORDINATOR_ID = "coord-close";
const COMPLETION_POLICY = "acceptance report at plans/plan-close/report.md";

interface CommandEnvelope {
  version: number;
  command: string;
  status: "ok" | "refused" | "usage" | "error";
  code: string;
  exitCode: number;
  message?: string;
  data?: Record<string, unknown>;
  details?: Record<string, unknown>;
}

const roots: string[] = [];

afterEach(() => {
  for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true });
});

function envelope(result: RunResult): CommandEnvelope {
  return JSON.parse(result.stdout) as CommandEnvelope;
}

function message(result: RunResult): string {
  return envelope(result).message ?? "";
}

function recoveryOf(result: RunResult): string {
  const recovery = envelope(result).details?.recovery;
  return typeof recovery === "string" ? recovery : "";
}

/** The named promotion facts a refusal carries, read from its envelope; see packages/commands/src/envelope.ts. */
function missingFacts(result: RunResult): string[] {
  const missing = envelope(result).details?.missing;
  return Array.isArray(missing) ? missing.filter((entry): entry is string => typeof entry === "string") : [];
}

/** The receipt's recorded stop-list fact, read from its recovery sidecar; see packages/commands/src/envelope.ts. */
function stoppedSessionsSource(result: RunResult): string {
  // see packages/commands/src/families/execution-entries.ts (workflow.cleanup) — the published envelope wraps the
  // engine's discard receipt, and the recovery sidecar lives on that receipt.
  const data = dataOf(result);
  const receipt = data.receipt;
  const owner = typeof receipt === "object" && receipt !== null ? receipt as Record<string, unknown> : data;
  const recovery = owner.recovery;
  if (typeof recovery !== "object" || recovery === null || !("resolvedFrom" in recovery) || !Array.isArray(recovery.resolvedFrom)) return "";
  for (const entry of recovery.resolvedFrom) {
    if (typeof entry !== "object" || entry === null || !("path" in entry) || !("source" in entry)) continue;
    if (typeof entry.path === "string" && entry.path.endsWith("attestation.stoppedSessions")) {
      return typeof entry.source === "string" ? entry.source : "";
    }
  }
  return "";
}

function writeText(path: string, text: string): void {
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, text, "utf8");
}

function writeJson(path: string, value: unknown): void {
  writeText(path, `${JSON.stringify(value, null, 2)}\n`);
}

function jsonOf(result: RunResult): Record<string, unknown> {
  try {
    return JSON.parse(result.stdout) as Record<string, unknown>;
  } catch {
    throw new Error(`expected JSON stdout, got ${JSON.stringify(result.stdout)} (stderr: ${result.stderr})`);
  }
}

function dataOf(result: RunResult): Record<string, unknown> {
  const data = jsonOf(result).data;
  if (typeof data !== "object" || data === null || Array.isArray(data)) {
    throw new Error(`expected a data object, got ${result.stdout}`);
  }
  return data as Record<string, unknown>;
}

interface Fixture {
  root: string;
  harness: string;
  context: StoreContext;
  worktree: string;
  baseSha: string;
  sourceSha: string;
  qcReport: string;
  qcConsolidated: string;
  acceptanceReport: string;
}
interface RewriteFixture extends Fixture {
  workflow: string;
  env: Record<string, string>;
  landedRef: string;
  landed: string;
  previousRef: string;
  previous: string;
  base: string;
}

function coordinatorIdentity(): ExecutionIdentity {
  return { source: "local", sessionId: COORDINATOR_ID, workflowId: WORKFLOW_ID, role: "coordinator" };
}

/** The launcher channel that carries the caller's acquired identity. */
function identityEnv(): Record<string, string> {
  return { MSTAR_EXECUTION_IDENTITY: serializeExecutionValue(coordinatorIdentity()) };
}

function gitOut(args: string[], cwd: string): string {
  return execFileSync("git", args, { cwd, encoding: "utf8" }).trim();
}

/**
 * A temp Git workspace whose `.mstar` holds an ACTIVE execution authority, a
 * real feature checkout and the registered report-only plan document. The row's
 * delivery is `verification/report-only`, so its completion is QC/QA evidence
 * under the registered completion policy — no fulfilment payload, no merge, no
 * integration pair.
 */
async function activeFixture(label: string): Promise<Fixture> {
  const root = realpathSync(mkdtempSync(join(tmpdir(), `${label}-`)));
  roots.push(root);
  execFileSync("git", ["init", "-q", "-b", "main"], { cwd: root });
  writeFixtureRepoId(root);
  execFileSync("git", ["-c", "user.email=t@t", "-c", "user.name=t", "commit", "-q", "--allow-empty", "-m", "init"], { cwd: root });
  const harness = join(root, ".mstar");
  mkdirSync(harness, { recursive: true });
  const context: StoreContext = { harnessDir: harness };
  const store = await initializeStore(context);
  store.close();
  await ensureCollaborationAuthority(context);
  const baseSha = gitOut(["rev-parse", "HEAD"], root);

  const worktree = join(root, "wt-feature");
  execFileSync("git", ["worktree", "add", "-q", "-b", "feature/close", worktree], { cwd: root });
  writeText(join(worktree, "slice.txt"), "slice\n");
  execFileSync("git", ["add", "slice.txt"], { cwd: worktree });
  execFileSync("git", ["-c", "user.email=t@t", "-c", "user.name=t", "commit", "-q", "-m", "feat: slice"], { cwd: worktree });
  const sourceSha = gitOut(["rev-parse", "HEAD"], worktree);

  writeText(join(harness, "plans", `${PLAN_ID}.md`), planFrontMatter(PLAN_ID, "# Close plan\n", { title: "Close plan" }));
  const sdd = join(harness, "sdd", PLAN_ID);
  const qcReport = join(sdd, "review", "qc1.md");
  const qcConsolidated = join(sdd, "review", "qc.md");
  const acceptanceReport = join(sdd, "acceptance.md");
  writeText(qcReport, "# QC 1\ndecision: Approve\n");
  writeText(qcConsolidated, "# QC consolidated\ndecision: Approve\n");
  writeText(acceptanceReport, "# PM acceptance\nverdict: pass\n");
  return { root, harness, context, worktree, baseSha, sourceSha, qcReport, qcConsolidated, acceptanceReport };
}

/**
 * see skills/mstar-artifacts/references/plan-workflow-lifecycle-contract.md §4f — `plan run` is the
 * ACTIVE producer chain the close consumes: it registers the workflow from the plan document
 * and binds the caller's coordinator seat in the same invocation. A `development` row carries
 * the delivery anchors instead of a completion policy, and its plan rows must complete against
 * the branch it delivers.
 */
async function registerAndBind(fixture: Fixture, deliveryKind: "verification/report-only" | "development" = "verification/report-only"): Promise<void> {
  const deliveryArgs = deliveryKind === "development"
    ? ["--delivery-kind", "development", "--branch-base", "main", "--branch-work", "feature/close", "--branch-target", "main"]
    : ["--delivery-kind", "verification/report-only", "--completion-policy", COMPLETION_POLICY];
  const registered = runCli([
    "plan", "run",
    "--plan-file", join(fixture.harness, "plans", `${PLAN_ID}.md`),
    ...deliveryArgs,
    "--operation", "run-1",
    "--harness", fixture.harness,
  ], { cwd: fixture.root, env: identityEnv() });
  if (registered.exitCode !== 0) throw new Error(`plan run failed: ${registered.stdout}${registered.stderr}`);
}

function closeArgs(fixture: Fixture, extra: string[] = []): string[] {
  return ["workflow", "close", "--workflow", WORKFLOW_ID, "--harness", fixture.harness, ...extra];
}

/** Drive the row up to the close prerequisite. */
async function driveToDone(fixture: Fixture, sourceSha: string = fixture.sourceSha): Promise<void> {
  const prepared = runCli([
    "plan", "prepare",
    "--plan", PLAN_ID,
    "--worktree-path", fixture.worktree,
    "--working-branch", "feature/close",
    "--findings-cleanup", "allow-residual",
    "--harness", fixture.harness,
  ], { cwd: fixture.root, env: identityEnv() });
  if (prepared.exitCode !== 0) throw new Error(`plan prepare failed: ${prepared.stdout}${prepared.stderr}`);

  for (const status of ["InProgress", "InReview"]) {
    const payload = join(fixture.root, `progress-${status}.json`);
    writeJson(payload, { status, summary: `${status} for close`, evidence_paths: [fixture.qcReport] });
    const moved = runCli(["plan", "progress", "--plan", PLAN_ID, "--file", payload, "--harness", fixture.harness], { cwd: fixture.root, env: identityEnv() });
    if (moved.exitCode !== 0) throw new Error(`plan progress ${status} failed: ${moved.stdout}${moved.stderr}`);
  }

  const completion = join(fixture.root, "completion.json");
  writeJson(completion, {
    source_sha: sourceSha,
    review_base: fixture.baseSha,
    review_head: sourceSha,
    qc: { decision: "Approve", reports: [fixture.qcReport], consolidated: fixture.qcConsolidated },
    acceptance: { gate: "pm-acceptance", decision: "pass", report: fixture.acceptanceReport },
  });
  const completed = runCli(["plan", "done", "--plan", PLAN_ID, "--file", completion, "--harness", fixture.harness], { cwd: fixture.root, env: identityEnv() });
  if (completed.exitCode !== 0) throw new Error(`plan complete failed: ${completed.stdout}${completed.stderr}`);
}

/**
 * see skills/mstar-artifacts/references/plan-workflow-lifecycle-contract.md §4f — land the delivery as TWO
 * provider squashes: the reviewed slice, then a fix-forward slice committed after the branch was
 * updated from the landed state; a close must prove the aggregate rather than one commit or reachability.
 */
function landTwoSquashes(fixture: Fixture): { first: string; tip: string; last: string } {
  const identity = ["-c", "user.email=t@t", "-c", "user.name=t"];
  gitOut(["merge", "--squash", "-q", "feature/close"], fixture.root);
  gitOut([...identity, "commit", "-q", "-m", "land the reviewed slice"], fixture.root);
  const first = gitOut(["rev-parse", "HEAD"], fixture.root);
  gitOut([...identity, "merge", "-q", "-m", "update from main", "main"], fixture.worktree);
  writeText(join(fixture.worktree, "fix.txt"), "fix-forward\n");
  gitOut(["add", "fix.txt"], fixture.worktree);
  gitOut([...identity, "commit", "-q", "-m", "fix: forward"], fixture.worktree);
  const tip = gitOut(["rev-parse", "HEAD"], fixture.worktree);
  gitOut(["merge", "--squash", "-q", "feature/close"], fixture.root);
  gitOut([...identity, "commit", "-q", "-m", "land the fix-forward slice"], fixture.root);
  return { first, tip, last: gitOut(["rev-parse", "HEAD"], fixture.root) };
}

/** The stored header of the workflow, read from the real row. */
async function storedHeader(fixture: Fixture, workflowId: string = WORKFLOW_ID): Promise<{ status?: unknown; ended_at?: unknown }> {
  const handle = await openStore(fixture.context, "read");
  try {
    const row = handle.db.prepare("select state_json from execution_workflows where workflow_id = ?").get(workflowId);
    if (typeof row !== "object" || row === null || !("state_json" in row) || typeof row.state_json !== "string") {
      throw new Error(`no stored row for ${workflowId}`);
    }
    const parsed: unknown = JSON.parse(row.state_json);
    if (typeof parsed !== "object" || parsed === null) throw new Error("stored row is not an object");
    return {
      ...("status" in parsed ? { status: parsed.status } : {}),
      ...("ended_at" in parsed ? { ended_at: parsed.ended_at } : {}),
    };
  } finally {
    handle.close();
  }
}

/** The raw stored row of the workflow: the write witness a no-op close must not move. */
async function storedRow(fixture: Fixture, workflowId: string = WORKFLOW_ID): Promise<{ revision: number; state_json: string }> {
  const handle = await openStore(fixture.context, "read");
  try {
    const row = handle.db.prepare("select revision, state_json from execution_workflows where workflow_id = ?").get(workflowId);
    if (typeof row !== "object" || row === null || !("revision" in row) || typeof row.revision !== "number" || !("state_json" in row) || typeof row.state_json !== "string") {
      throw new Error(`no stored row for ${workflowId}`);
    }
    return { revision: row.revision, state_json: row.state_json };
  } finally {
    handle.close();
  }
}

/** The IDs the authority's root register currently serves. */
async function servedRoot(fixture: Fixture): Promise<readonly { id: string }[]> {
  const read = await readExecutionAuthority(fixture.context);
  if (!("workflows" in read.data)) throw new Error("the register read did not return the whole state");
  return read.data.root.workflows;
}

describe("mstar workflow close — ACTIVE lifecycle close", () => {
  test("closes the finished lifecycle: terminal state, root unregister and the phase-6 projection", async () => {
    const fixture = await activeFixture("mstar-close-active");
    await registerAndBind(fixture);
    await driveToDone(fixture);

    expect((await storedHeader(fixture)).status).toBe("running");
    expect(await servedRoot(fixture)).toHaveLength(1);

    const closed = runCli(closeArgs(fixture, ["--reason", "delivery complete"]), { cwd: fixture.root, env: identityEnv() });
    expect(closed.exitCode, closed.stdout).toBe(0);
    expect(jsonOf(closed)).toMatchObject({ command: "workflow.close", status: "ok" });

    // The terminal state is persisted in the same transaction that dropped the
    // registry row: the row survives in `execution_workflows`, the register no
    // longer serves the id.
    const terminal = await storedHeader(fixture);
    expect(terminal.status).toBe("completed");
    expect(typeof terminal.ended_at).toBe("string");
    expect(await servedRoot(fixture)).toHaveLength(0);

    // The read-only phase-6 projection passes on the same lifecycle state.
    // see packages/engine/src/domains/workflow/iteration.ts — the retired `iteration gate --phase 6`
    // CLI arm wrapped this projection; the projection itself is the successor contract.
    const phase6 = await evaluatePostMergeCloseFromExecutionAuthority(fixture.context, WORKFLOW_ID);
    expect(phase6).toMatchObject({ ok: true, violations: [] });
  }, 30_000);

  test("a repeated close of the closed lifecycle is the documented idempotent re-run", async () => {
    const fixture = await activeFixture("mstar-close-retry");
    await registerAndBind(fixture);
    await driveToDone(fixture);

    expect(runCli(closeArgs(fixture), { cwd: fixture.root, env: identityEnv() }).exitCode).toBe(0);
    const terminal = await storedHeader(fixture);
    const row = await storedRow(fixture);

    const retry = runCli(closeArgs(fixture, ["--reason", "again"]), { cwd: fixture.root, env: identityEnv() });
    // Exit 0 with an explicit nothing-to-close receipt: the registry no longer
    // serves the closed lifecycle, and its retained terminal header is reported
    // back instead of a not-found refusal.
    expect(retry.exitCode, retry.stdout).toBe(0);
    expect(jsonOf(retry)).toMatchObject({
      command: "workflow.close",
      status: "ok",
      data: {
        workflowId: WORKFLOW_ID, status: "completed", alreadyClosed: true, outcome: "completed",
        receipt: expect.objectContaining({ applied: false, message: expect.stringContaining("nothing to close") }),
      },
    });
    // No second write: the stored row (revision + retained state) and the
    // emptied register are unchanged.
    expect(await storedRow(fixture)).toEqual(row);
    expect(await storedHeader(fixture)).toEqual(terminal);
    expect(await servedRoot(fixture)).toHaveLength(0);
  }, 30_000);

  test("a retained terminal state that is not completed keeps refusing", async () => {
    const fixture = await activeFixture("mstar-close-stopped");
    await registerAndBind(fixture);
    // A terminal outcome the close never fabricates: the lifecycle is stopped,
    // unregistered and retained.
    const stopped = runCli(
      ["workflow", "close", "--workflow", WORKFLOW_ID, "--outcome", "stopped", "--reason", "fixture stop", "--harness", fixture.harness],
      { cwd: fixture.root, env: identityEnv() },
    );
    expect(stopped.exitCode, stopped.stdout).toBe(0);
    expect(await servedRoot(fixture)).toHaveLength(0);
    const terminal = await storedHeader(fixture);
    const row = await storedRow(fixture);
    expect(terminal.status).toBe("stopped");

    // The close requests `completed`: a closed lifecycle is never amended, so the
    // retained `stopped` outcome keeps the not-found refusal it earns and
    // nothing is written.
    const closed = runCli(closeArgs(fixture), { cwd: fixture.root, env: identityEnv() });
    expect(closed.exitCode).toBe(1);
    expect(envelope(closed).code).toBe("coordination.workflow-not-found");
    expect(envelope(closed).data).toBeUndefined();
    expect(await storedRow(fixture)).toEqual(row);
    expect(await storedHeader(fixture)).toEqual(terminal);
  }, 30_000);

  test("an unregistered foreign scope keeps refusing", async () => {
    const fixture = await activeFixture("mstar-close-foreign");
    await registerAndBind(fixture);
    await driveToDone(fixture);
    expect(runCli(closeArgs(fixture), { cwd: fixture.root, env: identityEnv() }).exitCode).toBe(0);

    // The caller addresses a workflow this authority never held: there is no
    // coordinator binding to resume here, so the engine refuses before the
    // retained-terminal lookup and no idempotent receipt is produced.
    const foreign = { source: "local", sessionId: "coord-foreign", workflowId: "wf-foreign", role: "coordinator" };
    const result = runCli(
      ["workflow", "close", "--workflow", "wf-foreign", "--harness", fixture.harness, "--reason", "foreign"],
      { cwd: fixture.root, env: { MSTAR_EXECUTION_IDENTITY: serializeExecutionValue(foreign) } },
    );
    expect(result.exitCode).toBe(1);
    expect(envelope(result).status).toBe("refused");
    expect(envelope(result).code).toBe("coordination.session-not-found");
    expect(envelope(result).data).toBeUndefined();
  }, 30_000);
});

describe("mstar workflow close — the multiple-squash delivery", () => {
  test("a delivery landed as two squashes closes through its recorded aggregate", async () => {
    const fixture = await activeFixture("mstar-close-two-squashes");
    await registerAndBind(fixture, "development");
    const { first, tip, last } = landTwoSquashes(fixture);
    expect(last).not.toBe(first);
    await driveToDone(fixture, tip);

    const evidence = join(fixture.root, "delivery-evidence.json");
    writeJson(evidence, { compound: { outcome: "created" }, merge: { commits: [first, last] } });
    const recorded = runCli(
      ["workflow", "evidence", "--workflow", WORKFLOW_ID, "--file", evidence, "--operation", "dev-evidence-1", "--harness", fixture.harness],
      { cwd: fixture.root, env: identityEnv() },
    );
    expect(recorded.exitCode, recorded.stdout).toBe(0);

    const closed = runCli(closeArgs(fixture, ["--reason", "delivery complete"]), { cwd: fixture.root, env: identityEnv() });
    expect(closed.exitCode, closed.stdout).toBe(0);
    expect(jsonOf(closed)).toMatchObject({ command: "workflow.close", status: "ok" });
    expect((await storedHeader(fixture)).status).toBe("completed");
    expect(await servedRoot(fixture)).toHaveLength(0);
  }, 30_000);

  test("an aggregate that stops before the last landing soft-lands close with delivery.merge-unverified-locally", async () => {
    const fixture = await activeFixture("mstar-close-partial-aggregate");
    await registerAndBind(fixture, "development");
    const { first, tip } = landTwoSquashes(fixture);
    await driveToDone(fixture, tip);

    const evidence = join(fixture.root, "partial-evidence.json");
    writeJson(evidence, { compound: { outcome: "created" }, merge: { commits: [first] } });
    const recorded = runCli(
      ["workflow", "evidence", "--workflow", WORKFLOW_ID, "--file", evidence, "--operation", "dev-evidence-partial", "--harness", fixture.harness],
      { cwd: fixture.root, env: identityEnv() },
    );
    expect(recorded.exitCode, recorded.stdout).toBe(0);

    const closed = runCli(closeArgs(fixture, ["--reason", "too early"]), { cwd: fixture.root, env: identityEnv() });
    expect(closed.exitCode, closed.stdout).toBe(0);
    expect(envelope(closed)).toMatchObject({ status: "ok", code: "workflow.close.ok" });
    const closeData = dataOf(closed) as {
      recovery?: { warnings?: Array<{ code?: string; message?: string }> };
      receipt?: { recovery?: { warnings?: unknown } };
    };
    const mergeWarnings = (closeData.recovery?.warnings ?? []).filter((entry) => entry.code === "delivery.merge-unverified-locally");
    expect(mergeWarnings).toHaveLength(1);
    expect(mergeWarnings[0]?.message ?? "").toContain("does not carry the delivery's changed paths");
    expect(mergeWarnings[0]?.message ?? "").toContain("fix.txt");
    expect(closeData.receipt?.recovery?.warnings).toBeUndefined();
    expect((await storedHeader(fixture)).status).toBe("completed");
    expect(await servedRoot(fixture)).toHaveLength(0);
  }, 30_000);
});

describe("mstar workflow close — prerequisite refusals", () => {
  test("an unfinished plan row refuses before any write", async () => {
    const fixture = await activeFixture("mstar-close-unfinished");
    await registerAndBind(fixture);

    const before = await storedHeader(fixture);
    const result = runCli(closeArgs(fixture, ["--reason", "too early"]), { cwd: fixture.root, env: identityEnv() });
    expect(result.exitCode).toBe(1);
    expect(envelope(result).code).toBe("coordination.invalid-transition");
    // Row completion is an explicit close prerequisite, not a transition the
    // close invents: the header keeps its running lifecycle.
    expect(await storedHeader(fixture)).toEqual(before);
    expect(await servedRoot(fixture)).toHaveLength(1);
  }, 30_000);

  test("a missing caller identity refuses and names the identity recovery", async () => {
    const fixture = await activeFixture("mstar-close-identity");
    await registerAndBind(fixture);

    const result = runCli(closeArgs(fixture), fixture.root);
    expect(result.exitCode).toBe(1);
    expect(envelope(result).code).toBe("coordination.identity-missing");
    // The recovery states the supported route: mint/bind a coordinator identity.
    expect(message(result)).toContain("mstar session run");
    expect(message(result)).toContain("mstar workflow resume --workflow");
    expect((await storedHeader(fixture)).status).toBe("running");
  }, 30_000);

  test("a control root with no ACTIVE authority refuses and names the ACTIVE route", async () => {
    const root = realpathSync(mkdtempSync(join(tmpdir(), "mstar-close-legacy-")));
    roots.push(root);
    const harness = join(root, ".mstar");
    writeText(join(harness, "plans", `${PLAN_ID}.md`), planFrontMatter(PLAN_ID, "# Close plan\n"));
    const statusPath = join(harness, "status.json");
    const snapshotPath = join(harness, "workflows", WORKFLOW_ID, "snapshot.json");
    writeJson(statusPath, {
      version: 2,
      updated_at: "2026-09-15",
      workflows: [{ id: WORKFLOW_ID, type: "plan", started_at: "2026-09-01", dir: `workflows/${WORKFLOW_ID}` }],
    });
    writeJson(snapshotPath, {
      schema_version: 1, id: WORKFLOW_ID, type: "plan", status: "running",
      started_at: "2026-09-01", updated_at: "2026-09-15", delivery_kind: "development",
      branch: { work: "feature/close", target: "main" },
      delivery: {
        compound: { outcome: "created" },
      },
      plans: [{ id: PLAN_ID, title: "Close plan", file: `plans/${PLAN_ID}.md`, status: "Done" }],
    });

    const result = runCli(
      ["workflow", "close", "--workflow", WORKFLOW_ID, "--harness", harness, "--reason", "close"],
      { cwd: root, env: identityEnv() },
    );
    expect(result.exitCode).toBe(1);
    // The retired file route never answers: a control root without a store
    // refuses store.not-initialized and its recovery names the ACTIVE route.
    expect(envelope(result).code).toBe("store.not-initialized");
    expect(recoveryOf(result)).toContain("mstar store init");
  }, 30_000);
});

describe("mstar workflow close — the report-only row reaches Done without prepare", () => {
  /**
   * A standalone `verification/report-only` row that was never prepared: prepare
   * does not apply to a row with no feature working branch, so the documented
   * route (`progress` → `complete` → close) must reach Done and close on its own.
   * The registered completion policy is a registration-time declaration, so no
   * fulfilment record is written before either step.
   */
  test("a report-only row goes progress → complete → close", async () => {
    const fixture = await activeFixture("mstar-close-report-only");
    await registerAndBind(fixture);

    const started = join(fixture.root, "progress-report-only.json");
    writeJson(started, { status: "InProgress", summary: "report-only delivery in progress", evidence_paths: [fixture.qcReport] });
    const moved = runCli(["plan", "progress", "--plan", PLAN_ID, "--file", started, "--harness", fixture.harness], { cwd: fixture.root, env: identityEnv() });
    expect(moved.exitCode, moved.stdout).toBe(0);

    // The completion carries no source/Git identity: a report-only row has none,
    // and the three evidence bodies are absolute paths inside the plan area.
    const completion = join(fixture.root, "completion-report-only.json");
    writeJson(completion, {
      qc: { decision: "Approve", reports: [fixture.qcReport], consolidated: fixture.qcConsolidated },
      acceptance: { gate: "pm-acceptance", decision: "pass", report: fixture.acceptanceReport },
    });

    // No fulfilment record is written: the registered policy completes the row
    // and the close without an evidence call.
    const completed = runCli(["plan", "done", "--plan", PLAN_ID, "--file", completion, "--harness", fixture.harness], { cwd: fixture.root, env: identityEnv() });
    expect(completed.exitCode, completed.stdout).toBe(0);
    expect(dataOf(completed)).toMatchObject({ data: { plan: { status: "Done" } } });

    const closed = runCli(closeArgs(fixture, ["--reason", "report-only delivery complete"]), { cwd: fixture.root, env: identityEnv() });
    expect(closed.exitCode, closed.stdout).toBe(0);
    expect((await storedHeader(fixture)).status).toBe("completed");
    expect(await servedRoot(fixture)).toHaveLength(0);
  }, 30_000);
});

test("historical mandatory completion replays only its exact receipt", async () => {
  const fixture = await activeFixture("mstar-close-legacy-replay");
  await registerAndBind(fixture);
  const started = join(fixture.root, "progress-legacy-replay.json");
  writeJson(started, { status: "InProgress", summary: "replay fixture", evidence_paths: [fixture.qcReport] });
  expect(runCli(["plan", "progress", "--plan", PLAN_ID, "--file", started, "--harness", fixture.harness], { cwd: fixture.root, env: identityEnv() }).exitCode).toBe(0);

  const evidence = {
    qc: { decision: "Approve", reports: [fixture.qcReport], consolidated: fixture.qcConsolidated },
    acceptance: { gate: "mandatory", decision: "pass", report: fixture.acceptanceReport },
  };
  const args = ["plan", "done", "--plan", PLAN_ID, "--harness", fixture.harness, "--operation", "legacy-complete"];
  // see packages/commands/src/families/execution-entries.ts (plan.done) — completion evidence is a
  // file path, never inline JSON, so each attempt writes the payload it submits.
  let submission = 0;
  const submit = (value: typeof evidence, operationArgs = args) => {
    const file = join(fixture.root, `legacy-evidence-${submission++}.json`);
    writeJson(file, value);
    return runCli([...operationArgs, "--file", file], { cwd: fixture.root, env: identityEnv() });
  };
  const refused = submit(
    { ...evidence, acceptance: { ...evidence.acceptance, gate: 123 as unknown as string } },
    ["plan", "done", "--plan", PLAN_ID, "--harness", fixture.harness, "--operation", "legacy-malformed"],
  );
  expect(refused.exitCode).not.toBe(0);
  expect(envelope(refused).code).toBe("coordination.invalid-input");

  const current = { ...evidence, acceptance: { ...evidence.acceptance, gate: "pm-acceptance" } };
  expect(submit(current).exitCode).toBe(0);

  // Model a pre-cutover receipt and its original completed record in this isolated store.
  const operation = { kind: "complete", evidence };
  const requestHash = semanticRequestHash({
    operation: "complete",
    address: { workflow_id: WORKFLOW_ID, plan_id: PLAN_ID },
    caller: { sessionId: COORDINATOR_ID, role: "coordinator", workflowId: WORKFLOW_ID },
    intent: selectSemanticFields({ planId: PLAN_ID, operation }, PLAN_OPERATION_SEMANTICS.complete),
  });
  // The exact pre-cutover receipt this store is made to hold: the replay must reproduce it.
  let historicalReceipt: any;
  const store = await openStore(fixture.context, "write");
  try {
    const row = store.db.prepare("select coordination_json from execution_plans where workflow_id = ? and plan_id = ?").get(WORKFLOW_ID, PLAN_ID) as { coordination_json: string };
    const coordination = JSON.parse(row.coordination_json);
    // A pre-rename row carries the retired `qa` member and no `acceptance`.
    coordination.completion.qa = { ...coordination.completion.acceptance, gate: "mandatory" };
    delete coordination.completion.acceptance;
    store.db.prepare("update execution_plans set coordination_json = ? where workflow_id = ? and plan_id = ?").run(JSON.stringify(coordination), WORKFLOW_ID, PLAN_ID);
    const receipt = store.db.prepare("select result_json from execution_operations where operation_id = ?").get("legacy-complete") as { result_json: string };
    historicalReceipt = JSON.parse(receipt.result_json);
    historicalReceipt.data.coordination.completion.qa = { ...historicalReceipt.data.coordination.completion.acceptance, gate: "mandatory" };
    delete historicalReceipt.data.coordination.completion.acceptance;
    store.db.prepare("update execution_operations set request_hash = ?, result_json = ? where operation_id = ?").run(requestHash, JSON.stringify(historicalReceipt), "legacy-complete");
  } finally {
    store.close();
  }
  rmSync(fixture.acceptanceReport);
  const replay = submit(evidence);
  expect(replay.exitCode, replay.stdout).toBe(0);
  expect(dataOf(replay)).toMatchObject({ replayed: true, data: { coordination: { completion: { qa: { gate: "mandatory" } } } } });
  const { operationId: _servedOperationId, completion: _servedCompletion, ...servedReceipt } = receiptStable(dataOf(replay));
  const { operationRecovery, token: _recordedToken, ...recordedReceipt } = receiptStable(historicalReceipt);
  expect(servedReceipt).toEqual(
    operationRecovery === undefined ? recordedReceipt : { ...recordedReceipt, recovery: operationRecovery },
  );
  const changed = submit({ ...evidence, acceptance: { ...evidence.acceptance, report: `${fixture.acceptanceReport}.other` } });
  expect(envelope(changed).code).toBe("execution.operation-conflict");
  const fresh = submit(evidence, [...args.slice(0, -1), "new-complete"]);
  expect(fresh.exitCode).toBe(1);
  expect(envelope(fresh)).toMatchObject({ code: "coordination.plan-status", details: { status: "Done" } });
}, 30_000);

describe("mstar plan done — a refusal names the verb that actually advances it", () => {
  test("the retired --acceptance-gate flag is refused as unknown and prepare defaults to PM acceptance", async () => {
    const fixture = await activeFixture("mstar-retired-gate");
    await registerAndBind(fixture);
    const args = ["plan", "prepare", "--workflow", WORKFLOW_ID, "--plan", PLAN_ID, "--harness", fixture.harness];
    const refused = runCli([...args, "--acceptance-gate", "mandatory"], { cwd: fixture.root, env: identityEnv() });
    expect(refused.exitCode).toBe(2);
    expect(message(refused)).toContain("--acceptance-gate");
    const retried = runCli(args, { cwd: fixture.root, env: identityEnv() });
    expect(retried.exitCode, retried.stdout).toBe(0);
  }, 30_000);


  /**
   * A Git object id refusal carries `field` too (`source_sha` / `review_base` /
   * `review_head`). It is not an evidence path, so a path rule must never be its
   * recovery.
   */
  test("a malformed Git object id keeps its own recovery", async () => {
    const fixture = await activeFixture("mstar-complete-sha-mismatch");
    await registerAndBind(fixture);

    const started = join(fixture.root, "progress-sha-mismatch.json");
    writeJson(started, { status: "InProgress", summary: "sha mismatch probe", evidence_paths: [fixture.qcReport] });
    const moved = runCli(["plan", "progress", "--plan", PLAN_ID, "--file", started, "--harness", fixture.harness], { cwd: fixture.root, env: identityEnv() });
    expect(moved.exitCode, moved.stdout).toBe(0);

    const completion = join(fixture.root, "completion-sha-mismatch.json");
    writeJson(completion, {
      source_sha: "abc123",
      qc: { decision: "Approve", reports: [fixture.qcReport], consolidated: fixture.qcConsolidated },
      acceptance: { gate: "pm-acceptance", decision: "pass", report: fixture.acceptanceReport },
    });
    const refused = runCli(["plan", "done", "--plan", PLAN_ID, "--file", completion, "--harness", fixture.harness], { cwd: fixture.root, env: identityEnv() });
    expect(refused.exitCode).toBe(1);
    expect(envelope(refused).code).toBe("coordination.invalid-input");
    // The refusal names the field, and the recovery does not prescribe a path.
    expect(envelope(refused).details).toMatchObject({ field: "source_sha", actual: "abc123" });
    expect(recoveryOf(refused)).not.toContain("absolute path");
  }, 30_000);
});

describe("mstar workflow close — usage and the retired file transports", () => {
  test("missing workflow selector is a usage refusal", async () => {
    const fixture = await activeFixture("mstar-close-usage");
    const result = runCli(["workflow", "close", "--harness", fixture.harness], { cwd: fixture.root });
    expect(result.exitCode).toBe(2);
    expect(envelope(result)).toMatchObject({ status: "usage", code: "command.invalid-input" });
  }, 30_000);

  test("the retired file-route inputs are absent from the surface and write nothing", async () => {
    const fixture = await activeFixture("mstar-close-file-flags");
    await registerAndBind(fixture);

    const help = runCli(["workflow", "close", "--help"], fixture.root).stdout;
    expect(help).not.toContain("--ended-at");
    expect(help).not.toContain("--session <");

    for (const [fileInput, flag] of [["--ended-at", "--ended-at"], ["--session", "--session"]] as const) {
      const values = fileInput === "--ended-at" ? ["2026-09-12"] : [join(fixture.harness, "session.json")];
      const result = runCli(closeArgs(fixture, [fileInput, ...values]), { cwd: fixture.root, env: identityEnv() });
      expect(result.exitCode).toBe(2);
      expect(envelope(result)).toMatchObject({ status: "usage", code: "command.invalid-input" });
      expect(message(result)).toContain(flag);
      // The retired transport never reached a write: the lifecycle stays open.
      expect((await storedHeader(fixture)).status).toBe("running");
    }
  }, 30_000);

  test("a hostile workflow id is rejected by the shared id guard", async () => {
    const fixture = await activeFixture("mstar-close-hostile");
    const result = runCli(["workflow", "close", "--workflow", "../escape", "--harness", fixture.harness], { cwd: fixture.root });
    expect(result.exitCode).toBe(1);
    expect(envelope(result).code).toBe("workflow.invalid-id");
    expect(message(result)).toContain("invalid workflow id");
    expect(existsSync(join(fixture.root, "escape"))).toBe(false);
  }, 30_000);
});

describe("mstar workflow resume — the explicit operator route back from a terminal lifecycle", () => {
  // see packages/commands/src/families/execution-entries.ts (workflow.resume) — a reopen is the
  // ordinary resume of a failed/stopped lifecycle; --attestation belongs to --recover alone.
  function reopenArgs(fixture: Fixture): string[] {
    return [
      "workflow", "resume", "--workflow", WORKFLOW_ID,
      "--reason", "resume the stopped lifecycle under the operator's authorization",
      "--harness", fixture.harness,
    ];
  }

  test("a stopped lifecycle reopens to running with its plan rows intact", async () => {
    const fixture = await activeFixture("mstar-reopen-stopped");
    await registerAndBind(fixture);
    const stopped = runCli(
      ["workflow", "close", "--workflow", WORKFLOW_ID, "--outcome", "stopped", "--reason", "fixture stop", "--harness", fixture.harness],
      { cwd: fixture.root, env: identityEnv() },
    );
    expect(stopped.exitCode, stopped.stdout).toBe(0);

    // The close published the terminal header as an identity row; the plan rows
    // it retains stay in the store read and must reappear on the reopened
    // lifecycle below.
    const closed = runCli(["status", "validate"], { cwd: fixture.root });
    expect(closed.exitCode, closed.stdout).toBe(0);
    const closedAuthority = dataOf(closed).authority as { terminalUnregistered?: Array<Record<string, unknown>> };
    expect(closedAuthority.terminalUnregistered).toEqual([{ id: WORKFLOW_ID, status: "stopped", revision: expect.any(Number) }]);

    // `--expect` is omitted on purpose: the engine resolves the retained terminal
    // header revision inside the guarded transaction and checks it there.
    const reopened = runCli(reopenArgs(fixture), { cwd: fixture.root, env: identityEnv() });
    expect(reopened.exitCode, reopened.stdout).toBe(0);
    expect(jsonOf(reopened)).toMatchObject({ command: "workflow.resume", status: "ok", code: "workflow.resume.ok" });

    const validated = runCli(["status", "validate"], { cwd: fixture.root });
    expect(validated.exitCode, validated.stdout).toBe(0);
    const authority = dataOf(validated).authority as {
      workflows?: Array<{ state: { id: string; status: string }; plans: Array<{ plan: { id: string } }> }>;
      terminalUnregistered?: unknown;
    };
    const entry = authority.workflows?.find((workflow) => workflow.state.id === WORKFLOW_ID);
    expect(entry?.state.status).toBe("running");
    expect(entry?.plans.map((row) => row.plan.id)).toEqual([PLAN_ID]);
    expect(authority.terminalUnregistered).toBeUndefined();
  }, 30_000);

  test("a completed lifecycle refuses with the named code and keeps its recorded outcome", async () => {
    const fixture = await activeFixture("mstar-reopen-completed");
    await registerAndBind(fixture);
    await driveToDone(fixture);
    expect(runCli(closeArgs(fixture, ["--reason", "delivery complete"]), { cwd: fixture.root, env: identityEnv() }).exitCode).toBe(0);
    const terminal = await storedHeader(fixture);
    expect(terminal.status).toBe("completed");

    const refused = runCli(reopenArgs(fixture), { cwd: fixture.root, env: identityEnv() });
    expect(refused.exitCode).toBe(1);
    expect(envelope(refused)).toMatchObject({ status: "refused", code: "workflow.resume-completed" });
    expect(message(refused)).toContain("never reopened");
    // A completed lifecycle is history, not a resumable state.
    expect(await storedHeader(fixture)).toEqual(terminal);
    expect(await servedRoot(fixture)).toHaveLength(0);
  }, 30_000);

  test("the help lists the fields and an ordinary resume refuses the attestation override", async () => {
    const fixture = await activeFixture("mstar-reopen-help");
    const text = runCli(["workflow", "resume", "--help"], fixture.root).stdout.replace(/\s+/g, " ");
    for (const flag of ["--workflow <value>", "--reason <value>", "--attestation <value>", "--recover", "--adopt", "--operation <value>", "--session-id <value>"]) {
      expect(text).toContain(flag);
    }
    // The attestation document is a `--recover`/`--adopt` field only: an ordinary
    // resume refuses it instead of treating self-reported attribution as authority.
    // see packages/commands/src/families/execution-entries.ts (workflow.resume)
    const attested = runCli(
      ["workflow", "resume", "--workflow", WORKFLOW_ID, "--reason", "attested reopen",
        "--attestation", join(fixture.root, "attestation.json"), "--harness", fixture.harness],
      { cwd: fixture.root, env: identityEnv() },
    );
    expect(attested.exitCode).toBe(2);
    expect(envelope(attested)).toMatchObject({ status: "usage", code: "command.invalid-input" });
    expect(message(attested)).toContain("--attestation");
  }, 30_000);

  test("a foreign coordinator cannot take over the stopped lifecycle's holder row", async () => {
    const fixture = await activeFixture("mstar-reopen-foreign");
    await registerAndBind(fixture);
    expect(runCli(
      ["workflow", "close", "--workflow", WORKFLOW_ID, "--outcome", "stopped", "--reason", "fixture stop", "--harness", fixture.harness],
      { cwd: fixture.root, env: identityEnv() },
    ).exitCode).toBe(0);

    // A live holder belongs to the session that acquired it: another caller's
    // resume refuses at the bind and leaves that holder row ACTIVE.
    // see packages/engine/src/domains/workflow/execution-store.ts
    const foreign = { source: "local", sessionId: "coord-foreign", workflowId: WORKFLOW_ID, role: "coordinator" };
    const taken = runCli(reopenArgs(fixture), { cwd: fixture.root, env: { MSTAR_EXECUTION_IDENTITY: serializeExecutionValue(foreign) } });
    expect(taken.exitCode).toBe(1);
    expect(envelope(taken)).toMatchObject({ status: "refused", code: "execution.session-unavailable" });
    expect(message(taken)).toContain(COORDINATOR_ID);
    expect(await storedSessionIds(fixture)).toEqual([{ session_id: COORDINATOR_ID, state: "active" }]);
  }, 30_000);
});

/* ------------------------------------------------------------------------ *
 * `mstar workflow cleanup` — the promotion-guarded terminal cleanup
 *
 * The close leaves a terminal header outside the registry; discard re-reads the
 * stored promotion facts, deletes the execution rows in one transaction and
 * keeps its own receipt as the replay anchor. The cases below drive the real
 * CLI against the same ACTIVE fixture; the pure per-kind promotion table is
 * pinned separately in `packages/engine/src/domains/workflow/execution-discard.test.ts`.
 * ------------------------------------------------------------------------ */

/** The discard argv with the harness every case names; see packages/engine/src/domains/workflow/execution-discard.ts. */
function cleanupArgs(fixture: Fixture, extra: string[] = []): string[] {
  return ["workflow", "cleanup", "--workflow", WORKFLOW_ID, "--harness", fixture.harness, ...extra];
}

interface DiscardInventory {
  workflows: number;
  plans: number;
  sessions: number;
  inputs: number;
  registry: number;
  operations: number;
}

/** The addressed workflow's row counts, read through its own store; see packages/engine/src/kernel/store-db.ts. */
async function executionInventory(fixture: Fixture): Promise<DiscardInventory> {
  const handle = await openStore(fixture.context, "read");
  try {
    const count = (sql: string): number =>
      Number((handle.db.prepare(sql).get(WORKFLOW_ID) as { n?: unknown } | undefined)?.n ?? 0);
    return {
      workflows: count("select count(*) as n from execution_workflows where workflow_id = ?"),
      plans: count("select count(*) as n from execution_plans where workflow_id = ?"),
      sessions: count("select count(*) as n from execution_sessions where workflow_id = ?"),
      inputs: count("select count(*) as n from execution_inputs where workflow_id = ?"),
      registry: count("select count(*) as n from execution_registry where workflow_id = ?"),
      operations: count("select count(*) as n from execution_operations where workflow_id = ?"),
    };
  } finally {
    handle.close();
  }
}

/** The addressed workflow's session rows, read through its own store; see packages/engine/src/kernel/store-db.ts. */
async function storedSessionIds(fixture: Fixture): Promise<Array<{ session_id: unknown; state: unknown }>> {
  const handle = await openStore(fixture.context, "read");
  try {
    return handle.db.prepare("select session_id, state from execution_sessions where workflow_id = ? order by rowid").all(WORKFLOW_ID) as Array<{ session_id: unknown; state: unknown }>;
  } finally {
    handle.close();
  }
}

async function storedOperationIds(fixture: Fixture): Promise<string[]> {
  const handle = await openStore(fixture.context, "read");
  try {
    return (handle.db.prepare("select operation_id from execution_operations where workflow_id = ? order by rowid").all(WORKFLOW_ID) as Array<{ operation_id?: unknown }>)
      .map((row) => String(row.operation_id));
  } finally {
    handle.close();
  }
}

/** The terminal, unregistered lifecycle every completed-discard case starts from; see packages/engine/src/domains/workflow/execution-discard.ts. */
async function closedFixture(label: string): Promise<Fixture> {
  const fixture = await activeFixture(label);
  await registerAndBind(fixture);
  await driveToDone(fixture);
  const closed = runCli(closeArgs(fixture, ["--reason", "delivery complete"]), { cwd: fixture.root, env: identityEnv() });
  if (closed.exitCode !== 0) throw new Error(`close failed: ${closed.stdout}${closed.stderr}`);
  return fixture;
}

describe("mstar workflow cleanup — promotion-guarded terminal cleanup", () => {
  test("deletes a completed lifecycle's execution rows and keeps only its own receipt", async () => {
    const fixture = await closedFixture("mstar-discard-completed");
    const before = await executionInventory(fixture);
    const collaboration = await readCollaborationAuthority(fixture.context);
    expect(before.workflows).toBe(1);

    const discarded = runCli(cleanupArgs(fixture, ["--reason", "post-merge cleanup", "--operation", "discard-1"]), { cwd: fixture.root, env: identityEnv() });
    expect(discarded.exitCode, discarded.stdout).toBe(0);
    expect(jsonOf(discarded)).toMatchObject({ command: "workflow.cleanup", status: "ok", code: "workflow.cleanup.ok" });
    const receipt = dataOf(discarded);
    expect(receipt).toMatchObject({ workflowId: WORKFLOW_ID, deleted: true });
    const discardReceipt = receipt.receipt as Record<string, unknown>;
    expect(discardReceipt).toMatchObject({ operationId: "discard-1", replayed: false });
    expect(discardReceipt.data).toMatchObject({
      workflowId: WORKFLOW_ID,
      status: "completed",
      discarded: { plans: before.plans, sessions: before.sessions, inputs: before.inputs, receipts: before.operations },
    });

    expect(await executionInventory(fixture)).toEqual({ workflows: 0, plans: 0, sessions: 0, inputs: 0, registry: 0, operations: 1 });
    expect(await storedOperationIds(fixture)).toEqual(["discard-1"]);
    // Long-term authority is untouched by the execution delete: the collaboration
    // store, the plan document and the checkout keep their own state.
    // see docs/specs/architecture/document-corpus.md
    expect((await readCollaborationAuthority(fixture.context)).storeId).toBe(collaboration.storeId);
    expect(existsSync(join(fixture.harness, "plans", `${PLAN_ID}.md`))).toBe(true);
    expect(gitOut(["rev-parse", "HEAD"], fixture.root)).toBe(fixture.baseSha);
  }, 30_000);

  test("an identical retry replays the recorded receipt instead of meeting the unknown id", async () => {
    const fixture = await closedFixture("mstar-discard-replay");
    const args = cleanupArgs(fixture, ["--reason", "post-merge cleanup", "--operation", "discard-1"]);
    const first = runCli(args, { cwd: fixture.root, env: identityEnv() });
    expect(first.exitCode, first.stdout).toBe(0);
    const recorded = dataOf(first).receipt;

    const retry = runCli(args, { cwd: fixture.root, env: identityEnv() });
    expect(retry.exitCode, retry.stdout).toBe(0);
    const replayed = dataOf(retry).receipt as Record<string, unknown>;
    expect(replayed).toMatchObject({ operationId: "discard-1", replayed: true });
    expect(replayed.data).toEqual((recorded as Record<string, unknown>).data);
    expect(await storedOperationIds(fixture)).toEqual(["discard-1"]);
  }, 30_000);

  test("a different operation id answers workflow.cleanup-unknown once the header is gone", async () => {
    const fixture = await closedFixture("mstar-discard-unknown");
    expect(runCli(cleanupArgs(fixture, ["--reason", "cleanup", "--operation", "discard-1"]), { cwd: fixture.root, env: identityEnv() }).exitCode).toBe(0);

    const other = runCli(cleanupArgs(fixture, ["--reason", "cleanup", "--operation", "discard-2"]), { cwd: fixture.root, env: identityEnv() });
    expect(other.exitCode).toBe(1);
    expect(envelope(other)).toMatchObject({ status: "refused", code: "workflow.cleanup-unknown" });
    expect(envelope(other).data).toBeUndefined();
  }, 30_000);

  test("a running lifecycle refuses with the close route and is left untouched", async () => {
    const fixture = await activeFixture("mstar-discard-running");
    await registerAndBind(fixture);
    const before = await storedRow(fixture);

    const refused = runCli(cleanupArgs(fixture, ["--reason", "too early"]), { cwd: fixture.root, env: identityEnv() });
    expect(refused.exitCode).toBe(1);
    expect(envelope(refused)).toMatchObject({ status: "refused", code: "workflow.cleanup-not-terminal" });
    expect(envelope(refused).details).toMatchObject({ status: "running", registry_present: true });
    expect(await storedRow(fixture)).toEqual(before);
  }, 30_000);

  test("a stopped lifecycle is discarded without promotion evidence", async () => {
    const fixture = await activeFixture("mstar-discard-stopped");
    await registerAndBind(fixture);
    const stopped = runCli(
      ["workflow", "close", "--workflow", WORKFLOW_ID, "--outcome", "stopped", "--reason", "abandoned", "--harness", fixture.harness],
      { cwd: fixture.root, env: identityEnv() },
    );
    expect(stopped.exitCode, stopped.stdout).toBe(0);
    expect((await executionInventory(fixture)).sessions).toBe(1);

    const discarded = runCli(cleanupArgs(fixture, ["--reason", "abandoned cleanup"]), { cwd: fixture.root, env: identityEnv() });
    expect(discarded.exitCode, discarded.stdout).toBe(0);
    expect((dataOf(discarded).receipt as Record<string, unknown>).data).toMatchObject({ workflowId: WORKFLOW_ID, status: "stopped" });
    // The generated authorization names the coordinator row the transaction
    // deleted; it never claims an empty stop list while deleting a real row.
    // see packages/engine/src/domains/workflow/execution-discard.ts
    expect(stoppedSessionsSource(discarded)).toContain(COORDINATOR_ID);
    expect(stoppedSessionsSource(discarded)).not.toBe("none");
    expect((await executionInventory(fixture)).workflows).toBe(0);
  }, 30_000);

  test("a prepared composite intent refuses, names its abandon route, and deletes nothing", async () => {
    const fixture = await closedFixture("mstar-discard-composite");
    const handle = await openStore(fixture.context, "write");
    try {
      const now = new Date().toISOString();
      handle.db.prepare(
        "insert into execution_collaboration_intents(execution_store_id, execution_epoch, operation_id, kind, request_hash, " +
          "workflow_id, plan_id, actor, expected_token, reserved_revision, target_json, frozen_payload, phase, created_at, updated_at) " +
          "values ((select store_id from store_meta where id = 1), (select authority_epoch from store_meta where id = 1), " +
          "'composite-1', 'residual-add', 'fixture-hash', ?, ?, 'fixture', 'fixture-token', 1, '{}', '{}', 'prepared', ?, ?)",
      ).run(WORKFLOW_ID, PLAN_ID, now, now);
    } finally {
      handle.close();
    }

    const refused = runCli(cleanupArgs(fixture, ["--reason", "cleanup"]), { cwd: fixture.root, env: identityEnv() });
    expect(refused.exitCode).toBe(1);
    expect(envelope(refused)).toMatchObject({ status: "refused", code: "workflow.cleanup-composite-open" });
    expect(envelope(refused).details).toMatchObject({ prepared_operations: ["composite-1"] });
    expect(recoveryOf(refused)).toContain("mstar store composite-abandon");
    expect((await executionInventory(fixture)).workflows).toBe(1);
  }, 30_000);

  test("a completed lifecycle missing its row completion refuses with the named fact", async () => {
    const fixture = await closedFixture("mstar-discard-promotion");
    const handle = await openStore(fixture.context, "write");
    try {
      handle.db.prepare("update execution_plans set coordination_json = '{}' where workflow_id = ? and plan_id = ?").run(WORKFLOW_ID, PLAN_ID);
    } finally {
      handle.close();
    }

    const refused = runCli(cleanupArgs(fixture, ["--reason", "cleanup"]), { cwd: fixture.root, env: identityEnv() });
    expect(refused.exitCode).toBe(1);
    expect(envelope(refused)).toMatchObject({ status: "refused", code: "workflow.cleanup-promotion-missing" });
    const missing = missingFacts(refused);
    expect(missing.some((entry) => entry.includes("completion"))).toBe(true);
    // A completion record is history on a terminal header: preserve and escalate,
    // never an ordinary plan operation.
    // see packages/engine/src/domains/workflow/execution-discard.ts
    expect(recoveryOf(refused)).toContain("Preserve the execution store as evidence");
    expect(recoveryOf(refused)).not.toContain("mstar plan");
    expect(jsonOf(refused).next).toBeUndefined();
    expect((await executionInventory(fixture)).workflows).toBe(1);
  }, 30_000);

  test("the help and the schema publish the discard contract", async () => {
    const fixture = await activeFixture("mstar-discard-help");
    const help = runCli(["workflow", "cleanup", "--help"], fixture.root).stdout.replace(/\s+/g, " ");
    for (const flag of ["--workflow <value>", "--reason <value>", "--operation <value>"]) {
      expect(help).toContain(flag);
    }
    const schema = runCli(["schema", "--command", "workflow.cleanup"], fixture.root);
    expect(schema.exitCode, schema.stdout).toBe(0);
    expect(schema.stdout).toContain("workflow.cleanup");

    // `workflow.evidence --expect` is dual-form (ACTIVE token vs terminal
    // revision): discovery must not declare one unconditional kind.
    // see packages/commands/src/families/workflow.ts
    const evidenceSchema = runCli(["schema", "--command", "workflow.evidence"], fixture.root);
    expect(evidenceSchema.exitCode, evidenceSchema.stdout).toBe(0);
    const descriptor = dataOf(evidenceSchema).descriptor;
    if (typeof descriptor !== "object" || descriptor === null || !("requirements" in descriptor) || !Array.isArray(descriptor.requirements)) {
      throw new Error("workflow.evidence schema carries no requirements");
    }
    const expectRequirements = descriptor.requirements.filter(
      (entry: unknown): entry is { name?: unknown; tokenKind?: unknown } =>
        typeof entry === "object" && entry !== null && "name" in entry && entry.name === "expect",
    );
    expect(expectRequirements.length).toBeGreaterThan(0);
    expect(expectRequirements.every((entry) => entry.tokenKind === undefined)).toBe(true);
    const evidenceHelp = runCli(["workflow", "evidence", "--help"], fixture.root).stdout.replace(/\s+/g, " ");
    expect(evidenceHelp).toContain("--expect <value>");
  }, 30_000);

  test("a terminal delivery gap is repaired by workflow evidence --reason and then discarded", async () => {
    const fixture = await closedFixture("mstar-discard-terminal-delivery");
    await handBuiltDevelopmentTerminal(fixture);

    const refused = runCli(cleanupArgs(fixture, ["--reason", "cleanup"]), { cwd: fixture.root, env: identityEnv() });
    expect(refused.exitCode).toBe(1);
    expect(envelope(refused).code).toBe("workflow.cleanup-promotion-missing");
    const missing = missingFacts(refused);
    expect(missing.every((entry) => entry.startsWith("delivery.compound"))).toBe(true);
    const next = jsonOf(refused).next;
    expect(Array.isArray(next) && next.some((argv) => Array.isArray(argv) && argv.includes("evidence") && argv.includes("--reason"))).toBe(true);

    // A malformed file is a repairable payload error: its recovery keeps the
    // terminal route (and --reason) instead of falling back to the ACTIVE one.
    // see packages/commands/src/families/workflow.ts
    const malformed = join(fixture.root, "terminal-delivery-malformed.json");
    writeText(malformed, "{ not json");
    const refusedMalformed = runCli(
      ["workflow", "evidence", "--workflow", WORKFLOW_ID, "--reason", "record the missing delivery block",
        "--file", malformed, "--harness", fixture.harness],
      { cwd: fixture.root, env: identityEnv() },
    );
    expect(refusedMalformed.exitCode).toBe(1);
    expect(envelope(refusedMalformed).code).toBe("workflow.evidence.file-malformed");
    const malformedNext = jsonOf(refusedMalformed).next;
    expect(Array.isArray(malformedNext) && malformedNext.some((argv) => Array.isArray(argv) && argv.includes("--reason"))).toBe(true);
    expect(recoveryOf(refusedMalformed)).toContain("terminal repair");
    expect(await storedDelivery(fixture)).toEqual({});

    const payload = join(fixture.root, "terminal-delivery.json");
    writeJson(payload, { compound: { outcome: "skipped", reason: "hand-built terminal header" } });
    const repaired = runCli(
      ["workflow", "evidence", "--workflow", WORKFLOW_ID, "--reason", "record the missing delivery block",
        "--file", payload, "--operation", "terminal-evidence-1", "--harness", fixture.harness],
      { cwd: fixture.root, env: identityEnv() },
    );
    expect(repaired.exitCode, repaired.stdout).toBe(0);
    expect(jsonOf(repaired)).toMatchObject({ command: "workflow.evidence", status: "ok" });
    // The repair fills the delivery block only: the lifecycle stays completed and
    // no plan row is touched.
    // see packages/engine/src/domains/workflow/execution-discard.ts
    expect((await storedHeader(fixture)).status).toBe("completed");
    expect((await executionInventory(fixture)).plans).toBe(1);

    const discarded = runCli(cleanupArgs(fixture, ["--reason", "post-promotion cleanup"]), { cwd: fixture.root, env: identityEnv() });
    expect(discarded.exitCode, discarded.stdout).toBe(0);
    expect((await executionInventory(fixture)).workflows).toBe(0);
  }, 30_000);

  test("a terminal row gap refuses with preserve/escalate and no mutating next action", async () => {
    const fixture = await closedFixture("mstar-discard-row-gap");
    await handBuiltDevelopmentTerminal(fixture);
    const handle = await openStore(fixture.context, "write");
    try {
      handle.db.prepare("update execution_plans set state_json = json_set(state_json, '$.status', 'InReview') where workflow_id = ? and plan_id = ?")
        .run(WORKFLOW_ID, PLAN_ID);
    } finally {
      handle.close();
    }

    const refused = runCli(cleanupArgs(fixture, ["--reason", "cleanup"]), { cwd: fixture.root, env: identityEnv() });
    expect(refused.exitCode).toBe(1);
    expect(envelope(refused)).toMatchObject({ status: "refused", code: "workflow.cleanup-promotion-missing" });
    const missing = missingFacts(refused);
    expect(missing.some((entry) => entry.startsWith("plans[") && entry.includes("status"))).toBe(true);
    const recovery = recoveryOf(refused);
    expect(recovery).toContain("Preserve the execution store as evidence");
    expect(recovery).toContain("escalate");
    expect(recovery).not.toContain("mstar plan");
    expect(jsonOf(refused).next).toBeUndefined();

    // A terminal evidence repair must not fill a delivery block that cannot
    // promote the lifecycle; it refuses the row gap with the same disposition.
    // see packages/engine/src/domains/workflow/execution-discard.ts
    const payload = join(fixture.root, "row-gap-delivery.json");
    writeJson(payload, { compound: { outcome: "skipped", reason: "not repairable" } });
    const repair = runCli(
      ["workflow", "evidence", "--workflow", WORKFLOW_ID, "--reason", "try to repair", "--file", payload, "--harness", fixture.harness],
      { cwd: fixture.root, env: identityEnv() },
    );
    expect(repair.exitCode).toBe(1);
    expect(envelope(repair).code).toBe("workflow.evidence-terminal-refused");
    expect(envelope(repair).details?.cause).toBe("unrepairable");
    expect(recoveryOf(repair)).toContain("Preserve the execution store as evidence");
    expect(jsonOf(repair).next).toBeUndefined();
    expect((await executionInventory(fixture)).workflows).toBe(1);
  }, 30_000);

  test("an existing merge is preserved when only the missing compound is repaired", async () => {
    const fixture = await closedFixture("mstar-discard-merge-present");
    const merge = { commit: "a".repeat(40) };
    await handBuiltDevelopmentTerminal(fixture, { merge });

    const refused = runCli(cleanupArgs(fixture, ["--reason", "cleanup"]), { cwd: fixture.root, env: identityEnv() });
    expect(refused.exitCode).toBe(1);
    expect(envelope(refused).code).toBe("workflow.cleanup-promotion-missing");
    const missing = missingFacts(refused);
    expect(missing.every((entry) => entry.startsWith("delivery.compound"))).toBe(true);

    // Naming an already recorded field is still the overwrite this repair never
    // performs; nothing is written.
    // see packages/engine/src/domains/workflow/execution-discard.ts
    const overwrite = join(fixture.root, "merge-overwrite.json");
    writeJson(overwrite, { compound: { outcome: "skipped", reason: "not allowed" }, merge: { commit: "b".repeat(40) } });
    const refusedOverwrite = runCli(
      ["workflow", "evidence", "--workflow", WORKFLOW_ID, "--reason", "overwrite the merge", "--file", overwrite, "--harness", fixture.harness],
      { cwd: fixture.root, env: identityEnv() },
    );
    expect(refusedOverwrite.exitCode).toBe(1);
    expect(envelope(refusedOverwrite).code).toBe("workflow.evidence-terminal-refused");
    expect(envelope(refusedOverwrite).details?.cause).toBe("already-recorded");
    // A recorded-field payload error is repairable on the same terminal route.
    // see packages/commands/src/families/workflow.ts
    const overwriteNext = jsonOf(refusedOverwrite).next;
    expect(Array.isArray(overwriteNext) && overwriteNext.some((argv) => Array.isArray(argv) && argv.includes("--reason") && argv.includes("evidence"))).toBe(true);
    expect(recoveryOf(refusedOverwrite)).toContain("Remove the recorded optional `merge`");
    expect(await storedDelivery(fixture)).toEqual({ merge });

    // A compound-only payload fills the absent field and keeps the recorded merge.
    // see packages/engine/src/domains/workflow/execution-discard.ts
    const compoundOnly = join(fixture.root, "compound-only.json");
    writeJson(compoundOnly, { compound: { outcome: "skipped", reason: "hand-built terminal header" } });
    const repaired = runCli(
      ["workflow", "evidence", "--workflow", WORKFLOW_ID, "--reason", "record the missing compound", "--file", compoundOnly, "--harness", fixture.harness],
      { cwd: fixture.root, env: identityEnv() },
    );
    expect(repaired.exitCode, repaired.stdout).toBe(0);
    expect(await storedDelivery(fixture)).toMatchObject({ merge, compound: { outcome: "skipped" } });

    const discarded = runCli(cleanupArgs(fixture, ["--reason", "post-promotion cleanup"]), { cwd: fixture.root, env: identityEnv() });
    expect(discarded.exitCode, discarded.stdout).toBe(0);
    expect((await executionInventory(fixture)).workflows).toBe(0);
  }, 30_000);

  test("a stale terminal repair CAS points at status validate and the same evidence route", async () => {
    const fixture = await closedFixture("mstar-discard-terminal-cas");
    await handBuiltDevelopmentTerminal(fixture);
    const terminal = await storedRow(fixture);
    const payload = join(fixture.root, "terminal-cas.json");
    writeJson(payload, { compound: { outcome: "skipped", reason: "hand-built terminal header" } });

    const stale = runCli(
      ["workflow", "evidence", "--workflow", WORKFLOW_ID, "--reason", "record the missing block",
        "--expect", String(terminal.revision + 1), "--file", payload, "--harness", fixture.harness],
      { cwd: fixture.root, env: identityEnv() },
    );
    expect(stale.exitCode).toBe(1);
    expect(envelope(stale).code).toBe("execution.header-revision-conflict");
    expect(recoveryOf(stale)).toContain("mstar status validate");
    expect(recoveryOf(stale)).not.toContain("adopt-terminal");
    const next = jsonOf(stale).next;
    const rows = Array.isArray(next) ? next : [];
    expect(rows.some((argv) => Array.isArray(argv) && argv.includes("validate"))).toBe(true);
    expect(rows.some((argv) => Array.isArray(argv) && argv.includes("evidence") && argv.includes("--reason"))).toBe(true);
    expect(rows.every((argv) => !Array.isArray(argv) || !argv.includes("adopt-terminal"))).toBe(true);
    expect(await storedDelivery(fixture)).toEqual({});

    // Omitting the CAS lets the engine derive the locked revision.
    // see packages/engine/src/domains/workflow/execution-discard.ts
    const repaired = runCli(
      ["workflow", "evidence", "--workflow", WORKFLOW_ID, "--reason", "record the missing block", "--file", payload, "--harness", fixture.harness],
      { cwd: fixture.root, env: identityEnv() },
    );
    expect(repaired.exitCode, repaired.stdout).toBe(0);
    expect(await storedDelivery(fixture)).toMatchObject({ compound: { outcome: "skipped" } });
  }, 30_000);

  test("a terminal repair refuses an explicit session reference without writing", async () => {
    const fixture = await closedFixture("mstar-discard-terminal-session-ref");
    await handBuiltDevelopmentTerminal(fixture);
    const authority = await readExecutionAuthority(fixture.context);
    const staleRef = encodeExecutionSessionRef({
      storeId: authority.storeId,
      epoch: authority.epoch,
      workflowId: WORKFLOW_ID,
      role: "coordinator",
      sessionId: "coord-stale",
    });
    const payload = join(fixture.root, "session-ref-delivery.json");
    writeJson(payload, { compound: { outcome: "skipped", reason: "must not write" } });

    const refused = runCli(
      ["workflow", "evidence", "--workflow", WORKFLOW_ID, "--reason", "record", "--session-ref", staleRef,
        "--file", payload, "--harness", fixture.harness],
      { cwd: fixture.root, env: identityEnv() },
    );
    expect(refused.exitCode).toBe(2);
    expect(envelope(refused).code).toBe("command.invalid-input");
    expect(envelope(refused).message).toContain("--session-ref");
    expect(await storedDelivery(fixture)).toEqual({});
  }, 30_000);

  test("a discard receipt anchors an old retry across a newer lifecycle's prune", async () => {
    const fixture = await closedFixture("mstar-discard-old-retry");
    const first = runCli(cleanupArgs(fixture, ["--reason", "post-merge cleanup", "--operation", "discard-1"]), { cwd: fixture.root, env: identityEnv() });
    expect(first.exitCode, first.stdout).toBe(0);
    expect((await executionInventory(fixture)).workflows).toBe(0);

    // The id is reusable: a NEW lifecycle is registered and closed under it.
    // see packages/engine/src/domains/workflow/execution-discard.ts
    await registerAndBind(fixture);
    await driveToDone(fixture);
    const closed = runCli(closeArgs(fixture, ["--reason", "second delivery"]), { cwd: fixture.root, env: identityEnv() });
    expect(closed.exitCode, closed.stdout).toBe(0);
    const secondRow = await storedRow(fixture);
    const secondInventory = await executionInventory(fixture);
    expect(secondInventory.workflows).toBe(1);

    // The original retry replays its recorded receipt; the newer lifecycle's
    // close must not have pruned that anchor.
    // see packages/engine/src/domains/workflow/execution-discard.ts
    const retry = runCli(cleanupArgs(fixture, ["--reason", "post-merge cleanup", "--operation", "discard-1"]), { cwd: fixture.root, env: identityEnv() });
    expect(retry.exitCode, retry.stdout).toBe(0);
    expect((dataOf(retry).receipt as Record<string, unknown>).replayed).toBe(true);
    expect(await storedRow(fixture)).toEqual(secondRow);
    expect(await executionInventory(fixture)).toEqual(secondInventory);
  }, 30_000);

  test("a valid legacy qa completion record satisfies the discard promotion gate", async () => {
    const fixture = await closedFixture("mstar-discard-qa-completion");
    await rewriteCompletionAcceptanceToQa(fixture);

    const discarded = runCli(cleanupArgs(fixture, ["--reason", "legacy completion cleanup"]), { cwd: fixture.root, env: identityEnv() });
    expect(discarded.exitCode, discarded.stdout).toBe(0);
    expect((await executionInventory(fixture)).workflows).toBe(0);
  }, 30_000);

  test("a second discard counts only the receipts it prunes, not retained discard anchors", async () => {
    const fixture = await closedFixture("mstar-discard-receipt-count");
    expect(runCli(cleanupArgs(fixture, ["--reason", "first cleanup", "--operation", "discard-1"]), { cwd: fixture.root, env: identityEnv() }).exitCode).toBe(0);

    await registerAndBind(fixture);
    await driveToDone(fixture);
    const closed = runCli(closeArgs(fixture, ["--reason", "second delivery"]), { cwd: fixture.root, env: identityEnv() });
    expect(closed.exitCode, closed.stdout).toBe(0);
    // The retained discard anchor plus the new lifecycle's own close receipt.
    // see packages/engine/src/domains/workflow/execution-discard.ts
    expect((await executionInventory(fixture)).operations).toBe(2);

    const second = runCli(cleanupArgs(fixture, ["--reason", "second cleanup", "--operation", "discard-2"]), { cwd: fixture.root, env: identityEnv() });
    expect(second.exitCode, second.stdout).toBe(0);
    // Only the close receipt is pruned; the older discard anchor is retained.
    // see packages/engine/src/domains/workflow/execution-discard.ts
    expect((dataOf(second).receipt as Record<string, unknown>).data).toMatchObject({ workflowId: WORKFLOW_ID, status: "completed", discarded: { receipts: 1 } });
    expect((await storedOperationIds(fixture)).sort()).toEqual(["discard-1", "discard-2"]);
  }, 30_000);
});

/**
 * Rewrite the closed report-only header into the hand-built/imported terminal
 * development shape: Done row and delivery anchors, but no delivery block. That
 * is exactly the store-side gap the discard promotion gate must refuse.
 *
 * see packages/engine/src/domains/workflow/execution-discard.ts
 */
async function handBuiltDevelopmentTerminal(fixture: Fixture, delivery?: Record<string, unknown>): Promise<void> {
  const handle = await openStore(fixture.context, "write");
  try {
    handle.db.prepare(
      "update execution_workflows set state_json = json_set(state_json, '$.delivery_kind', 'development', " +
        "'$.branch.work', 'feature/close', '$.branch.target', 'main'" +
        (delivery === undefined ? "" : ", '$.delivery', json(?)") + ") where workflow_id = ?",
    ).run(...(delivery === undefined ? [WORKFLOW_ID] : [JSON.stringify(delivery), WORKFLOW_ID]));
  } finally {
    handle.close();
  }
}

/** The closed header's recorded delivery block, read from the real row; see packages/engine/src/kernel/store-db.ts. */
async function storedDelivery(fixture: Fixture, workflowId: string = WORKFLOW_ID): Promise<Record<string, unknown>> {
  const handle = await openStore(fixture.context, "read");
  try {
    const row = handle.db.prepare("select state_json from execution_workflows where workflow_id = ?").get(workflowId);
    if (typeof row !== "object" || row === null || !("state_json" in row) || typeof row.state_json !== "string") {
      throw new Error(`no stored row for ${workflowId}`);
    }
    const parsed: unknown = JSON.parse(row.state_json);
    if (typeof parsed !== "object" || parsed === null || !("delivery" in parsed)) return {};
    const delivery = parsed.delivery;
    return typeof delivery === "object" && delivery !== null && !Array.isArray(delivery)
      ? Object.fromEntries(Object.entries(delivery))
      : {};
  } finally {
    handle.close();
  }
}

/**
 * see docs/specs/architecture/store-authority.md - a running iteration whose floor-present accepted
 * snapshot was rewritten by a landed layer: s1 accepted, s2 rewritten from the base and merged into main.
 */
async function rewriteIterationFixture(label: string): Promise<RewriteFixture> {
  const fixture = await activeFixture(label);
  const workflow = "iter-rewrite";
  const compassRef = `iterations/${workflow}/delivery-compass.md`;
  writeText(join(fixture.harness, compassRef), [
    "---",
    `iteration_id: ${workflow}`,
    "start_date: 2026-12-15",
    "status: active",
    "iteration_base_branch: main",
    "target_branch: main",
    `plans: [${PLAN_ID}]`,
    "pr_merge_policy: reviewed-auto",
    "---",
    "",
    `# ${workflow}`,
    "",
    "## Plans",
    "",
    "| plan_id | Name | Status | Notes |",
    "|---|---|---|---|",
    `| ${PLAN_ID} | Plan | Todo | |`,
    "",
    "## PR stack",
    "",
    "| # | Accountable plan | Repo / PR | Branch refs | Witnessed base -> head | Readiness | Merge evidence |",
    "|---|---|---|---|---|---|---|",
    "",
  ].join("\n"));
  const env = {
    MSTAR_EXECUTION_IDENTITY: serializeExecutionValue({
      source: "local", sessionId: COORDINATOR_ID, workflowId: workflow, role: "coordinator",
    }),
  };
  const registered = runCli(
    ["iteration", "run", "--compass", join(fixture.harness, compassRef), "--operation", "iter-rewrite-run", "--harness", fixture.harness],
    { cwd: fixture.root, env },
  );
  if (registered.exitCode !== 0) throw new Error(`iteration run failed: ${registered.stdout}${registered.stderr}`);
  const bound = runCli(
    ["workflow", "resume", "--workflow", workflow, "--operation", "iter-rewrite-bind", "--harness", fixture.harness],
    { cwd: fixture.root, env },
  );
  if (bound.exitCode !== 0) throw new Error(`iteration bind failed: ${bound.stdout}${bound.stderr}`);

  const base = fixture.baseSha;
  const delivery = join(fixture.root, "wt-rewrite-delivery");
  const identity = ["-c", "user.email=t@t", "-c", "user.name=t"];
  execFileSync("git", ["worktree", "add", "-q", "--detach", delivery, base], { cwd: fixture.root });
  const commit = (message: string, text: string): string => {
    writeText(join(delivery, "layer.txt"), text);
    execFileSync("git", ["add", "-A"], { cwd: delivery });
    execFileSync("git", [...identity, "commit", "-q", "-m", message], { cwd: delivery });
    return gitOut(["rev-parse", "HEAD"], delivery);
  };
  const previousRef = `iteration-stack/${workflow}/s1`;
  const previous = commit("accepted layer", "accepted layer\n");
  execFileSync("git", ["update-ref", `refs/heads/${previousRef}`, previous], { cwd: fixture.root });
  execFileSync("git", ["reset", "-q", "--hard", base], { cwd: delivery });
  const landed = commit("rewritten layer", "rewritten layer\n");
  const landedRef = `iteration-stack/${workflow}/s2`;
  execFileSync("git", ["update-ref", `refs/heads/${landedRef}`, landed], { cwd: fixture.root });
  execFileSync("git", [...identity, "merge", "-q", "--no-ff", "-m", "land rewritten layer", landedRef], { cwd: fixture.root });

  const handle = await openStore(fixture.context, "write");
  try {
    const workflowRow = handle.db.prepare("select state_json from execution_workflows where workflow_id = ?").get(workflow);
    if (typeof workflowRow !== "object" || workflowRow === null || !("state_json" in workflowRow) || typeof workflowRow.state_json !== "string") {
      throw new Error(`no stored row for ${workflow}`);
    }
    const workflowState: unknown = JSON.parse(workflowRow.state_json);
    if (typeof workflowState !== "object" || workflowState === null || Array.isArray(workflowState)) {
      throw new Error("stored workflow row is not an object");
    }
    const nextWorkflow = Object.fromEntries(Object.entries(workflowState));
    nextWorkflow.delivery = {
      head_ref: landedRef,
      head_sha: landed,
      accepted_floor: { head_ref: previousRef, head_sha: previous },
      base_sha: base,
    };
    nextWorkflow.delivery_worktree_path = realpathSync(delivery);
    handle.db.prepare("update execution_workflows set state_json = ? where workflow_id = ?").run(JSON.stringify(nextWorkflow), workflow);
    const planRow = handle.db.prepare("select state_json from execution_plans where workflow_id = ? and plan_id = ?").get(workflow, PLAN_ID);
    if (typeof planRow !== "object" || planRow === null || !("state_json" in planRow) || typeof planRow.state_json !== "string") {
      throw new Error(`no stored plan row for ${workflow}/${PLAN_ID}`);
    }
    const planState: unknown = JSON.parse(planRow.state_json);
    if (typeof planState !== "object" || planState === null || Array.isArray(planState)) {
      throw new Error("stored plan row is not an object");
    }
    handle.db.prepare("update execution_plans set state_json = ? where workflow_id = ? and plan_id = ?").run(
      JSON.stringify({ ...Object.fromEntries(Object.entries(planState)), status: "Done" }),
      workflow,
      PLAN_ID,
    );
  } finally {
    handle.close();
  }
  return { ...fixture, workflow, env, landedRef, landed, previousRef, previous, base };
}

/** Replace the stored completion's `acceptance` with the legacy `qa` spelling; see packages/engine/src/kernel/coordination-primitives.ts. */
async function rewriteCompletionAcceptanceToQa(fixture: Fixture): Promise<void> {
  const handle = await openStore(fixture.context, "write");
  try {
    const row = handle.db.prepare("select coordination_json from execution_plans where workflow_id = ? and plan_id = ?").get(WORKFLOW_ID, PLAN_ID);
    if (typeof row !== "object" || row === null || !("coordination_json" in row) || typeof row.coordination_json !== "string") {
      throw new Error(`fixture: execution_plans(${WORKFLOW_ID},${PLAN_ID}) has no coordination_json`);
    }
    const coordination: unknown = JSON.parse(row.coordination_json);
    if (typeof coordination !== "object" || coordination === null || !("completion" in coordination)) {
      throw new Error(`fixture: the completed row ${PLAN_ID} carries no completion record`);
    }
    const completion = coordination.completion;
    if (typeof completion !== "object" || completion === null) throw new Error("fixture: the completion record is not an object");
    const record = Object.fromEntries(Object.entries(completion));
    if (record.qa !== undefined || record.acceptance === undefined) {
      throw new Error("fixture: the completion record has no single acceptance member");
    }
    record.qa = record.acceptance;
    delete record.acceptance;
    const nextCoordination = Object.fromEntries(Object.entries(coordination));
    nextCoordination.completion = record;
    handle.db.prepare(
      "update execution_plans set coordination_json = ? where workflow_id = ? and plan_id = ?",
    ).run(JSON.stringify(nextCoordination), WORKFLOW_ID, PLAN_ID);
  } finally {
    handle.close();
  }
}

describe("mstar workflow close — rewritten iteration delivery recovery", () => {
  test("a rewritten landed layer soft-lands close with delivery.merge-unverified-locally", async () => {
    const fixture = await rewriteIterationFixture("mstar-close-rewrite-soft");
    const { env } = fixture;
    const closeArgs = ["workflow", "close", "--workflow", fixture.workflow, "--reason", "delivery complete", "--harness", fixture.harness];
    const closed = runCli(closeArgs, { cwd: fixture.root, env });
    expect(closed.exitCode, closed.stdout).toBe(0);
    expect(envelope(closed)).toMatchObject({ status: "ok", code: "workflow.close.ok" });
    const closeData = dataOf(closed) as {
      recovery?: { warnings?: Array<{ code?: string; message?: string }> };
      receipt?: { recovery?: { warnings?: unknown } };
    };
    const mergeWarnings = (closeData.recovery?.warnings ?? []).filter((entry) => entry.code === "delivery.merge-unverified-locally");
    expect(mergeWarnings).toHaveLength(1);
    expect(closeData.receipt?.recovery?.warnings).toBeUndefined();
    expect((await storedHeader(fixture, fixture.workflow)).status).toBe("completed");
  }, 60_000);

  test("a rewritten landed layer recovers through --accept-rewritten, replays and closes completed", async () => {
    const fixture = await rewriteIterationFixture("mstar-close-rewrite");
    const { env } = fixture;
    const closeArgs = ["workflow", "close", "--workflow", fixture.workflow, "--reason", "delivery complete", "--harness", fixture.harness];
    const initialDelivery = await storedDelivery(fixture, fixture.workflow);
    expect(initialDelivery).toMatchObject({
      head_ref: fixture.landedRef,
      head_sha: fixture.landed,
      accepted_floor: { head_ref: fixture.previousRef, head_sha: fixture.previous },
      base_sha: fixture.base,
    });

    const snapshotArgs = [
      "workflow", "delivery-snapshot", "--workflow", fixture.workflow,
      "--head-ref", fixture.landedRef, "--head-sha", fixture.landed,
    ];
    const missingReason = runCli([...snapshotArgs, "--accept-rewritten", "--harness", fixture.harness], { cwd: fixture.root, env });
    expect(missingReason.exitCode).toBe(2);
    expect(envelope(missingReason)).toMatchObject({ status: "usage", code: "command.invalid-input" });
    expect(message(missingReason)).toContain("--reason");
    expect(await storedDelivery(fixture, fixture.workflow)).toEqual(initialDelivery);

    const foreignRef = runCli([
      "workflow", "delivery-snapshot", "--workflow", fixture.workflow,
      "--head-ref", "main", "--head-sha", fixture.landed, "--accept-rewritten", "--reason", "foreign layer ref",
      "--harness", fixture.harness,
    ], { cwd: fixture.root, env });
    expect(foreignRef.exitCode).toBe(1);
    expect(envelope(foreignRef).code).toBe("coordination.delivery-diverged");
    expect(await storedDelivery(fixture, fixture.workflow)).toEqual(initialDelivery);

    const strict = runCli([...snapshotArgs, "--reason", "strict repair without rewrite opt-in", "--harness", fixture.harness], { cwd: fixture.root, env });
    expect(strict.exitCode).toBe(1);
    expect(envelope(strict).code).toBe("coordination.invalid-transition");
    expect(await storedDelivery(fixture, fixture.workflow)).toEqual(initialDelivery);

    const rewrittenArgs = [
      "workflow", "delivery-snapshot", "--workflow", fixture.workflow,
      "--head-ref", fixture.landedRef, "--head-sha", fixture.landed,
      "--accept-rewritten", "--reason", "the delivery line was rewritten after acceptance",
      "--harness", fixture.harness,
    ];
    const operationArgs = [...rewrittenArgs, "--operation", "cli-rewrite-1"];
    const recovered = runCli(operationArgs, { cwd: fixture.root, env });
    expect(recovered.exitCode, recovered.stdout).toBe(0);
    expect(jsonOf(recovered)).toMatchObject({
      command: "workflow.delivery-snapshot", status: "ok", data: { replayed: false },
    });
    const recorded = await storedDelivery(fixture, fixture.workflow);
    expect(recorded).toEqual({
      head_ref: fixture.landedRef,
      head_sha: fixture.landed,
      accepted_floor: { head_ref: fixture.landedRef, head_sha: fixture.landed },
      base_sha: fixture.base,
      snapshot_rewrite: {
        previous_head_ref: fixture.previousRef,
        previous_head_sha: fixture.previous,
        previous_floor: true,
        reason: "the delivery line was rewritten after acceptance",
        operation_id: "cli-rewrite-1",
      },
    });

    const replay = runCli(operationArgs, { cwd: fixture.root, env });
    expect(replay.exitCode, replay.stdout).toBe(0);
    expect(jsonOf(replay)).toMatchObject({
      command: "workflow.delivery-snapshot", status: "ok", data: { replayed: true },
    });
    expect(await storedDelivery(fixture, fixture.workflow)).toEqual(recorded);

    const stale = runCli([...rewrittenArgs, "--operation", "cli-rewrite-2"], { cwd: fixture.root, env });
    expect(stale.exitCode).toBe(1);
    expect(envelope(stale)).toMatchObject({ status: "refused", code: "coordination.invalid-transition" });
    expect(message(stale)).toContain("equals the previous accepted snapshot");
    expect(await storedDelivery(fixture, fixture.workflow)).toEqual(recorded);

    const closed = runCli(closeArgs, { cwd: fixture.root, env });
    expect(closed.exitCode, closed.stdout).toBe(0);
    expect((await storedHeader(fixture, fixture.workflow)).status).toBe("completed");
  }, 60_000);

  test("the help and schema publish the boolean accept-rewritten option", async () => {
    const fixture = await activeFixture("mstar-snapshot-help");
    const help = runCli(["workflow", "delivery-snapshot", "--help"], fixture.root).stdout.replace(/\s+/g, " ");
    expect(help).toContain("--accept-rewritten");
    expect(help).not.toContain("--accept-rewritten <value>");
    expect(help).toContain("delivery.accepted_floor");
    const schema = runCli(["schema", "--command", "workflow.delivery-snapshot"], fixture.root);
    expect(schema.exitCode, schema.stdout).toBe(0);
    const descriptor = dataOf(schema).descriptor;
    if (typeof descriptor !== "object" || descriptor === null || Array.isArray(descriptor)) {
      throw new Error("schema descriptor is not an object");
    }
    const input = "input" in descriptor ? descriptor.input : undefined;
    if (typeof input !== "object" || input === null || Array.isArray(input) || !("properties" in input)) {
      throw new Error("schema input publishes no properties");
    }
    const properties = input.properties;
    if (typeof properties !== "object" || properties === null || Array.isArray(properties)) {
      throw new Error("schema input properties are not an object");
    }
    const acceptRewritten = "acceptRewritten" in properties ? properties.acceptRewritten : undefined;
    if (typeof acceptRewritten !== "object" || acceptRewritten === null || Array.isArray(acceptRewritten) || !("type" in acceptRewritten)) {
      throw new Error("acceptRewritten is absent from the published input schema");
    }
    expect(acceptRewritten.type).toBe("boolean");
    const cli = "cli" in descriptor ? descriptor.cli : undefined;
    const options = typeof cli === "object" && cli !== null && !Array.isArray(cli) && "options" in cli && Array.isArray(cli.options)
      ? cli.options
      : [];
    const flagOption = options.find((option) => typeof option === "object" && option !== null && !Array.isArray(option)
      && "key" in option && option.key === "acceptRewritten");
    if (flagOption === undefined || typeof flagOption !== "object" || flagOption === null || Array.isArray(flagOption) || !("flags" in flagOption)) {
      throw new Error("acceptRewritten is absent from the published cli options");
    }
    expect(flagOption.flags).toBe("--accept-rewritten");
    const requirements = "requirements" in descriptor ? descriptor.requirements : undefined;
    if (!Array.isArray(requirements)) throw new Error("schema descriptor publishes no requirements");
    expect(requirements.some((entry) => typeof entry === "object" && entry !== null && !Array.isArray(entry)
      && "name" in entry && entry.name === "acceptRewritten")).toBe(true);
  }, 30_000);
});

// see skills/mstar-use-cli/references/checks-and-lints.md (workflow status --close-check) — the terminal-aware close projection.

/** Leave a held integration lease on a closed workflow, the residue a crash or
 * a foreign writer leaves behind; see packages/engine/src/domains/workflow/iteration.ts. */
async function plantHeldLease(fixture: Fixture): Promise<void> {
  const handle = await openStore(fixture.context, "write");
  try {
    const meta = handle.db.prepare("select authority_epoch from store_meta where id = 1").get();
    const epoch = typeof meta === "object" && meta !== null && "authority_epoch" in meta ? Number(meta.authority_epoch) : NaN;
    if (!Number.isInteger(epoch)) throw new Error("fixture: store_meta.authority_epoch is unreadable");
    handle.db.prepare("insert into execution_integration_leases(workflow_id, revision, owner_epoch, lease_json) values (?, 1, ?, ?)").run(
      WORKFLOW_ID,
      epoch,
      JSON.stringify({
        holder: COORDINATOR_ID, claimed_at: "2026-09-01T00:00:00.000Z", plan_id: PLAN_ID,
        source_branch: "feature/close", target_branch: "main",
      }),
    );
  } finally {
    handle.close();
  }
}

/** see packages/engine/src/domains/workflow/iteration.ts (evaluatePostMergeCloseFromExecutionAuthority) — turn a closed lifecycle's stored plan row unfinished; close never leaves that state. */
async function holdPlanRow(fixture: Fixture): Promise<void> {
  const handle = await openStore(fixture.context, "write");
  try {
    handle.db.prepare("update execution_plans set state_json = json_set(state_json, '$.status', 'InReview') where workflow_id = ? and plan_id = ?")
      .run(WORKFLOW_ID, PLAN_ID);
  } finally {
    handle.close();
  }
}

function closeCheckArgs(fixture: Fixture): string[] {
  return ["workflow", "status", "--workflow", WORKFLOW_ID, "--close-check", "--harness", fixture.harness];
}

describe("mstar workflow status --close-check — the terminal-aware close verdict", () => {
  test("a completed, unregistered lifecycle with no lease passes without a session", async () => {
    const fixture = await closedFixture("mstar-close-check-clean");
    const row = await storedRow(fixture);
    // see skills/mstar-use-cli/references/checks-and-lints.md (workflow status --close-check) — leaf-readable read without an identity channel, not a lifecycle write.
    const checked = runCli(closeCheckArgs(fixture), { cwd: fixture.root });
    expect(checked.exitCode, checked.stdout).toBe(0);
    expect(jsonOf(checked)).toMatchObject({ command: "workflow.status", status: "ok" });
    expect(dataOf(checked).closeCheck).toEqual({ ok: true, violations: [] });
    expect(JSON.stringify(jsonOf(checked))).not.toContain("workflowToken");
    // see skills/mstar-use-cli/references/checks-and-lints.md (workflow status --close-check) — read-only: the retained header and the lease table are unchanged.
    expect(await storedRow(fixture)).toEqual(row);
    expect(await executionInventory(fixture)).toMatchObject({ workflows: 1, registry: 0 });
  }, 30_000);

  test("a registered, nonterminal lifecycle refuses with its exact PHASE6_* facts", async () => {
    const fixture = await activeFixture("mstar-close-check-running");
    await registerAndBind(fixture);
    const row = await storedRow(fixture);

    const checked = runCli(closeCheckArgs(fixture), { cwd: fixture.root });
    expect(checked.exitCode).toBe(1);
    const refusal = envelope(checked);
    expect(refusal).toMatchObject({ status: "refused", code: "workflow.close-check-failed", exitCode: 1 });
    const details = refusal.details as { workflow_id?: unknown; violations?: Array<{ code?: unknown; severity?: unknown; message?: unknown }> };
    expect(details.workflow_id).toBe(WORKFLOW_ID);
    const codes = (details.violations ?? []).map((entry) => entry.code);
    expect(codes).toContain("PHASE6_ROOT_ENTRY_PRESENT");
    expect(codes).toContain("PHASE6_NOT_TERMINAL");
    expect((details.violations ?? []).every((entry) => typeof entry.severity === "string" && typeof entry.message === "string")).toBe(true);
    expect(refusal.message).toContain("PHASE6_ROOT_ENTRY_PRESENT");
    const next = jsonOf(checked).next as string[][] | undefined;
    expect(next?.some((argv) => argv.includes("workflow") && argv.includes("close") && argv.includes(WORKFLOW_ID))).toBe(true);
    // see skills/mstar-use-cli/references/checks-and-lints.md (workflow status --close-check) — no write and no lease release: the running header and the register stand.
    expect(await storedRow(fixture)).toEqual(row);
    expect(await servedRoot(fixture)).toHaveLength(1);
  }, 30_000);

  test("a completed lifecycle whose plan row is unfinished refuses with PHASE6_PLAN_ROW_NOT_DONE", async () => {
    const fixture = await closedFixture("mstar-close-check-row");
    await holdPlanRow(fixture);

    const checked = runCli(closeCheckArgs(fixture), { cwd: fixture.root });
    expect(checked.exitCode).toBe(1);
    const refusal = envelope(checked);
    expect(refusal.code).toBe("workflow.close-check-failed");
    const codes = ((refusal.details?.violations ?? []) as Array<{ code?: unknown }>).map((entry) => entry.code);
    expect(codes).toContain("PHASE6_PLAN_ROW_NOT_DONE");
    const next = jsonOf(checked).next as string[][] | undefined;
    expect(next?.some((argv) => argv.includes("plan") && argv.includes("status") && argv.includes(WORKFLOW_ID))).toBe(true);
  }, 30_000);

  test("a held integration lease on the closed lifecycle refuses with PHASE6_DANGLING_LEASE", async () => {
    const fixture = await closedFixture("mstar-close-check-lease");
    await plantHeldLease(fixture);

    const checked = runCli(closeCheckArgs(fixture), { cwd: fixture.root });
    expect(checked.exitCode).toBe(1);
    const refusal = envelope(checked);
    expect(refusal.code).toBe("workflow.close-check-failed");
    const violations = (refusal.details?.violations ?? []) as Array<{ code?: unknown; recovery?: unknown }>;
    const codes = violations.map((entry) => entry.code);
    expect(codes).toContain("PHASE6_DANGLING_LEASE");
    expect(violations.find((entry) => entry.code === "PHASE6_DANGLING_LEASE")?.recovery).toContain("--recover");
    const next = jsonOf(checked).next as string[][] | undefined;
    // see packages/commands/src/families/execution-entries.ts (closeCheckNext) — the lease repair is the audited recovery, never a plain close.
    expect(next?.some((argv) => argv.includes("resume") && argv.includes("--recover"))).toBe(true);
    expect(next?.some((argv) => argv.includes("status") && argv.includes("validate"))).toBe(true);
    // see skills/mstar-use-cli/references/checks-and-lints.md (workflow status --close-check) — the lease row is untouched by the read.
    const handle = await openStore(fixture.context, "read");
    try {
      const leases = handle.db.prepare("select lease_json from execution_integration_leases where workflow_id = ?").all(WORKFLOW_ID);
      expect(leases).toHaveLength(1);
      expect(String((leases[0] as { lease_json?: unknown }).lease_json)).not.toContain("released");
    } finally {
      handle.close();
    }
  }, 30_000);

  test("the live help and schema name the probe, and --plan is a usage refusal", async () => {
    const fixture = await activeFixture("mstar-close-check-surface");
    const help = runCli(["workflow", "status", "--help"], { cwd: fixture.root }).stdout;
    expect(help).toContain("--close-check");
    const schema = runCli(["schema", "--command", "workflow.status"], { cwd: fixture.root });
    expect(schema.exitCode, schema.stdout).toBe(0);
    const input = dataOf(schema).descriptor as { input?: { properties?: Record<string, unknown> } };
    expect(input.input?.properties).toHaveProperty("closeCheck");
    // see skills/mstar-use-cli/references/checks-and-lints.md (workflow status --close-check) — --plan is a usage refusal, never a narrowly selected close check.
    const combined = runCli(["workflow", "status", "--workflow", WORKFLOW_ID, "--plan", PLAN_ID, "--close-check", "--harness", fixture.harness], { cwd: fixture.root });
    expect(combined.exitCode).toBe(2);
    expect(envelope(combined)).toMatchObject({ status: "usage", code: "command.invalid-input" });
    expect(message(combined)).toContain("--close-check");
    // see skills/mstar-use-cli/references/checks-and-lints.md (workflow status --close-check) — without the flag the published status carries no close-check field.
    await registerAndBind(fixture);
    const plain = runCli(["workflow", "status", "--workflow", WORKFLOW_ID, "--harness", fixture.harness], { cwd: fixture.root });
    expect(plain.exitCode, plain.stdout).toBe(0);
    expect(dataOf(plain)).not.toHaveProperty("closeCheck");
  }, 30_000);
});
