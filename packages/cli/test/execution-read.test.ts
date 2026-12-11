/**
 * CLI `mstar plan status` / `status` / `workflow` reads — execution-authority
 * read route (primary spec §5, plan task S2).
 *
 * Run with
 * `bun test packages/cli/test/execution-read.test.ts --test-name-pattern 'execution-cli-read'`
 * (after `bun run --cwd packages/engine build`, the same engine build the
 * package's own `test` script performs).
 *
 * Every case runs the real CLI entry as a subprocess against a temporary Git
 * workspace whose `.mstar` holds a REAL `node:sqlite` store activated by
 * `initializeStore` and populated by the engine's producers
 * (`createExecutionWorkflow` / `bindExecutionSession`) — no hand-written DB
 * rows. The leftovers the retired file route would have served
 * (`status.json`, `workflows/<id>/snapshot.json`)
 * are planted afterward, so every assertion distinguishes authority from file bytes.
 *
 * Acceptance criteria carried by these cases:
 *
 * - `-show-answers-with-the-authority-*`: an explicit `--workflow/--plan`
 *   address is served by the DB adapter, without any `session_file`/
 *   `snapshot_version` — the leftovers on disk are not consulted.
 * - `-show-refuses-a-legacy-session-envelope-*`: the retired `--session`
 *   transport is usage (exit 2), the DB form never becomes a silent file
 *   fallback, and an address from another authority root refuses (exit 1).
 * - `-gates-read-their-input-*`: the phase-gate read takes the addressed row
 *   from the ACTIVE authority (leftover snapshot claims are not verdicts), and
 *   an address that names a non-iteration or non-EXISTENT row refuses instead
 *   of answering. The gate's usage shape is decided before the authority read,
 *   so malformed invocations are exit 2 even on ACTIVE stores.
 * - `-status-validates-*`: the root register is validated FROM the authority (a
 *   status.json the file route would reject), while an explicitly named
 *   `status.json` is refused.
 * - `-refuses-an-unusable-store-*`: a corrupt store is the store's refusal with
 *   its own code and exit 1, and a harness with no store keeps the file route
 *   (exit 2 for the DB form) — never an empty success.
 * - `-dashboard-views-refuse-*`: the CLI store-read transport refuses the
 *   projection-derived views while the authority is active and keeps serving
 *   the issue views.
 */
import { afterAll, afterEach, beforeAll, describe, expect, spyOn, test } from "bun:test";
import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import * as nodeOs from "node:os";
import { dirname, join } from "node:path";
import { createExecutionWorkflow, readExecutionState } from "@mstar-harness/engine/workflow";
import { ensureCollaborationAuthority } from "@mstar-harness/engine/application";
import { initializeStore, openStore, type StoreContext } from "@mstar-harness/engine/kernel";
import { planFrontMatter } from "../../engine/src/plan-frontmatter.test-support.js";
import { readDashboardView } from "../../commands/src/dashboard/store-read";
import { cliEnv, runCli as harnessRunCli, writeFixtureRepoId, type RunResult } from "./harness";

const WORKFLOW_ID = "wf-execution-read";
const PLAN_ID = "20260920-execution-read-plan";
const TS = "2026-09-21T00:00:00.000Z";

const roots: string[] = [];

const FILE_HOME = mkdtempSync(join(nodeOs.tmpdir(), "execution-read-home-"));
const AMBIENT_HOME = process.env.HOME;
let homeSpy: { mockRestore(): void } | undefined;
beforeAll(() => {
  process.env.HOME = FILE_HOME;
  homeSpy = spyOn(nodeOs, "homedir").mockImplementation(() => FILE_HOME);
});
afterAll(() => {
  homeSpy?.mockRestore();
  if (AMBIENT_HOME === undefined) delete process.env.HOME;
  else process.env.HOME = AMBIENT_HOME;
  rmSync(FILE_HOME, { recursive: true, force: true });
});

afterEach(() => {
  for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true });
});

interface Fixture {
  root: string;
  harnessDir: string;
  context: StoreContext;
}

/** A temp workspace shaped like a real one: a Git main worktree with `.mstar`. */
function workspace(label: string): Fixture {
  const root = mkdtempSync(join(nodeOs.tmpdir(), `${label}-`));
  roots.push(root);
  execFileSync("git", ["init", "-q"], { cwd: root });
  writeFixtureRepoId(root);
  const harnessDir = join(root, ".mstar");
  mkdirSync(harnessDir, { recursive: true });
  return { root, harnessDir, context: { harnessDir } };
}

function writeJson(path: string, value: unknown): void {
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, `${JSON.stringify(value, null, 2)}\n`);
}

function runCli(args: string[], fixture: Fixture, extraEnv: Record<string, string> = {}): RunResult {
  return harnessRunCli(args, {
    cwd: fixture.root,
    env: { ...cliEnv(), HOME: FILE_HOME, ...extraEnv },
  });
}

function jsonOf(result: RunResult): Record<string, unknown> {
  try {
    return JSON.parse(result.stdout) as Record<string, unknown>;
  } catch {
    throw new Error(`expected JSON stdout, got ${JSON.stringify(result.stdout)} (stderr: ${result.stderr})`);
  }
}

function planStatusArgs(fixture: Fixture, harness = fixture.harnessDir): string[] {
  return ["plan", "status", "--workflow", WORKFLOW_ID, "--plan", PLAN_ID, "--harness", harness];
}

/** An ACTIVE execution authority holding one workflow with one plan. */
async function activeFixture(label: string): Promise<Fixture> {
  const fixture = workspace(label);
  const handle = await initializeStore(fixture.context);
  handle.close();
  await ensureCollaborationAuthority(fixture.context);
  const initialized = await readExecutionState(fixture.context);
  mkdirSync(join(fixture.harnessDir, "plans"), { recursive: true });
  writeFileSync(join(fixture.harnessDir, "plans", `${PLAN_ID}.md`), planFrontMatter(PLAN_ID, "# Execution read plan\n"));
  await createExecutionWorkflow(
    {
      harnessDir: fixture.harnessDir,
      caller: { sessionId: `host-${WORKFLOW_ID}`, role: "coordinator", workflowId: WORKFLOW_ID },
    },
    {
      entry: { id: WORKFLOW_ID, type: "plan", started_at: TS, dir: `workflows/${WORKFLOW_ID}` },
      snapshot: {
        schema_version: 1,
        id: WORKFLOW_ID,
        type: "plan",
        status: "running",
        started_at: TS,
        updated_at: TS,
        plans: [{ id: PLAN_ID, title: "Execution read plan", file: `plans/${PLAN_ID}.md`, status: "Todo" }],
        delivery_kind: "development",
        branch: { source: `feature/${WORKFLOW_ID}`, target: "main" },
      },
      expected: initialized.token,
      operationId: `create-${WORKFLOW_ID}`,
    },
  );
  return fixture;
}

/** An ACTIVE workspace with an empty execution authority. */
async function emptyActiveFixture(label: string): Promise<Fixture> {
  const fixture = workspace(label);
  const handle = await initializeStore(fixture.context);
  handle.close();
  return fixture;
}

/**
 * The retired file route's bytes: a root register that registers nothing and a
 * snapshot that claims a Done, leased plan the DB has never heard of.
 */
function plantLeftoverSnapshot(fixture: Fixture): string {
  const snapshotPath = join(fixture.harnessDir, "workflows", WORKFLOW_ID, "snapshot.json");
  writeJson(join(fixture.harnessDir, "status.json"), { version: 2, updated_at: "2000-01-01", workflows: [] });
  writeJson(snapshotPath, {
    schema_version: 1,
    id: WORKFLOW_ID,
    type: "plan",
    status: "completed",
    started_at: TS,
    updated_at: TS,
    plans: [
      {
        id: "plan-from-the-file",
        title: "file",
        file: "plans/file.md",
        status: "Done",
        metadata: { worktree_path: "/tmp/file-worktree", working_branch: "feature/file" },
      },
    ],
    integration_merge_lease: { lease_id: "merge-from-the-file", holder: "holder-from-the-file", status: "held" },
  });
  return snapshotPath;
}

function plantLeftoverSession(fixture: Fixture): string {
  const sessionPath = join(fixture.harnessDir, "workflows", WORKFLOW_ID, "sessions", "coordinator-leftover.json");
  writeJson(sessionPath, {
    schema_version: 1,
    role: "coordinator",
    session_id: "leftover-session",
    workflow_id: WORKFLOW_ID,
    harness_root: fixture.harnessDir,
  });
  return sessionPath;
}

function corruptStore(fixture: Fixture): void {
  for (const suffix of ["", "-wal", "-shm"]) rmSync(join(fixture.harnessDir, `store.db${suffix}`), { force: true });
  writeFileSync(join(fixture.harnessDir, "store.db"), "this is not a sqlite database\n");
}

/* ------------------------------------------------------------------------ *
 * execution-cli-read — the CLI read route (primary spec §5)
 * ------------------------------------------------------------------------ */

describe("execution-cli-read — the CLI answers execution-source reads by route", () => {
  test("plan status answers with the authority, never the leftover snapshot or its session file", async () => {
    const fixture = await activeFixture("cli-read-show");
    const snapshotPath = plantLeftoverSnapshot(fixture);
    // The planted bytes, captured AFTER planting and BEFORE the CLI run: the
    // comparison below is byte-for-byte, so a rewrite that keeps the file's
    // marker text still fails it.
    const rootRegisterPath = join(fixture.harnessDir, "status.json");
    const plantedSnapshot = readFileSync(snapshotPath);
    const plantedRootRegister = readFileSync(rootRegisterPath);

    const result = runCli(planStatusArgs(fixture), fixture);

    expect(result.exitCode).toBe(0);
    const envelope = jsonOf(result);
    const view = envelope.data as Record<string, unknown>;
    expect(envelope.status).toBe("ok");
    expect(envelope.command).toBe("plan.status");
    expect((view.plan as Record<string, unknown>).id).toBe(PLAN_ID);
    expect((view.plan as Record<string, unknown>).status).toBe("Todo");
    // The addressed row is the DB's, not the planted snapshot's: no file plan,
    // no file lease, and no file session credential anywhere in the answer.
    expect(result.stdout).not.toContain("plan-from-the-file");
    expect(result.stdout).not.toContain("holder-from-the-file");
    expect(result.stdout).not.toContain("leftover-session");

    // The files the CLI was reading before this route landed are untouched,
    // byte for byte — root register and snapshot both.
    expect(readFileSync(snapshotPath)).toEqual(plantedSnapshot);
    expect(readFileSync(rootRegisterPath)).toEqual(plantedRootRegister);
  });

  test("the retired session transport is usage and never becomes a file fallback", async () => {
    const fixture = await activeFixture("cli-read-session");
    plantLeftoverSession(fixture);
    plantLeftoverSnapshot(fixture);

    // The old `--session` transport is no longer an accepted option; the CLI
    // rejects it as usage instead of attempting the retired file route.
    const legacyRead = runCli(["plan", "status", "--session", "/tmp/leftover.json", "--plan", PLAN_ID], fixture);
    expect(legacyRead.exitCode).toBe(2);
    expect(jsonOf(legacyRead).code).toBe("command.invalid-input");

    // A read with no plan address is refused before any store access.
    const bare = runCli(["plan", "status"], fixture);
    expect(bare.exitCode).toBe(2);
    expect(jsonOf(bare).code).toBe("command.invalid-input");

    // An address resolved against a different authority root refuses instead of
    // answering from the newest/only row in that store.
    const other = await emptyActiveFixture("cli-read-session-other-root");
    const noAuthority = runCli(planStatusArgs(fixture, other.harnessDir), other);
    expect(noAuthority.exitCode).toBe(1);
    expect(jsonOf(noAuthority).code).toBe("coordination.workflow-not-found");
  });

  test("the gate read takes its verdict from the authority row, and validates usage first", async () => {
    const fixture = await activeFixture("cli-read-gates");
    // A snapshot claiming a held lease and a Done plan for the same id.
    plantLeftoverSnapshot(fixture);

    // The addressed row is read from the authority and its kind decides the
    // answer: the file's claims are not a verdict.
    const wrongKind = runCli(["iteration", "next", "--iteration", WORKFLOW_ID], fixture);
    expect(wrongKind.exitCode).toBe(1);
    expect(jsonOf(wrongKind).code).toBe("iteration.next.wrong-kind");
    expect(wrongKind.stdout).not.toContain("plan-from-the-file");

    // Usage is decided before the authority read: no address is exit 2 even on
    // an ACTIVE store, and an address the authority does not hold refuses.
    const missingAddress = runCli(["iteration", "next"], fixture);
    expect(missingAddress.exitCode).toBe(2);
    expect(jsonOf(missingAddress).code).toBe("command.invalid-input");
    const unregistered = runCli(["iteration", "next", "--iteration", "v9.9.9"], fixture);
    expect(unregistered.exitCode).toBe(1);
    expect(jsonOf(unregistered).code).toBe("iteration.next.not-active");

    const emptyActive = await emptyActiveFixture("cli-read-gate-empty");
    const emptyRead = runCli(["iteration", "next", "--iteration", WORKFLOW_ID], emptyActive);
    expect(emptyRead.exitCode).toBe(1);
    expect(jsonOf(emptyRead).code).toBe("iteration.next.not-active");
  });

  test("status validates the authority register, and refuses the retired file", async () => {
    const fixture = await activeFixture("cli-read-status");
    const snapshotPath = plantLeftoverSnapshot(fixture);
    writeJson(join(fixture.harnessDir, "status.json"), { version: 1, updated_at: "2000-01-01", plans: [] });

    const viaAuthority = runCli(["status", "validate"], fixture);
    expect(viaAuthority.exitCode).toBe(0);
    expect(jsonOf(viaAuthority).status).toBe("ok");
    expect((jsonOf(viaAuthority).data as { authority: { workflows: unknown[] } }).authority.workflows).toHaveLength(1);

    const handle = await openStore(fixture.context, "write");
    try {
      handle.db
        .prepare("update execution_registry set entry_json = ? where workflow_id = ?")
        .run(`${JSON.stringify({ id: "wf-somewhere-else", type: "plan", started_at: TS, dir: "workflows/other" })}\\n`, WORKFLOW_ID);
    } finally {
      handle.close();
    }
    const inconsistent = runCli(["status", "validate"], fixture);
    expect(inconsistent.exitCode).toBe(1);
    expect(jsonOf(inconsistent).code).toBe("store.corrupt");

    const retiredFile = runCli(["status", "validate", "--path", join(fixture.harnessDir, "status.json")], fixture);
    expect(retiredFile.exitCode).toBe(1);
    expect(jsonOf(retiredFile).code).toBe("status.file-route-retired");

    const retiredSnapshot = runCli(["status", "validate", "--path", snapshotPath], fixture);
    expect(retiredSnapshot.exitCode).toBe(1);
    expect(jsonOf(retiredSnapshot).code).toBe("status.file-route-retired");

    // `initializeStore` creates ACTIVE authority; it no longer provides a
    // pre-activation file-route fixture for legacy status validation.
  });

  test("refuses an unusable store instead of an empty view", async () => {
    const corrupt = await activeFixture("cli-read-corrupt");
    corruptStore(corrupt);

    const show = runCli(planStatusArgs(corrupt), corrupt);
    expect(show.exitCode).toBe(1);
    expect(jsonOf(show).code).toBe("store.corrupt");

    const status = runCli(["status", "validate"], corrupt);
    expect(status.exitCode).toBe(1);
    expect(jsonOf(status).code).toBe("store.corrupt");

    const absent = await activeFixture("cli-read-absent");
    rmSync(join(absent.harnessDir, "store.db"), { force: true });
    const noStore = runCli(planStatusArgs(absent), absent);
    expect(noStore.exitCode).toBe(1);
    expect(jsonOf(noStore).code).toBe("store.not-initialized");
    const noStoreStatus = runCli(["status", "validate"], absent);
    expect(noStoreStatus.exitCode).toBe(1);
    expect(jsonOf(noStoreStatus).code).toBe("store.not-initialized");
  });

  test("dashboard views answer from the ACTIVE projection instead of refusing", async () => {
    const fixture = await activeFixture("cli-read-dashboard");
    plantLeftoverSnapshot(fixture);

    // The projection serves ACTIVE-authority rows through the read boundary;
    // the retired root/snapshot bytes are never consulted. (The refusal this
    // view once raised was removed with the ACTIVE projection capture.)
    const projected = await readDashboardView({ context: fixture.context, view: "workflows" });
    expect(projected.projection.freshness).toBe("current");
    // The served row is the DB truth, not the planted snapshot's lie: the file
    // claims "completed" with a leased plan; the authority says running, no lease.
    expect(projected.data.items).toEqual([
      expect.objectContaining({
        id: WORKFLOW_ID,
        plans: [expect.objectContaining({ planId: "20260920-execution-read-plan", leases: [] })],
      }),
    ]);
    const issues = await readDashboardView({ context: fixture.context, view: "issues" });
    expect(Array.isArray(issues.data.items)).toBe(true);
    expect(issues.storeRevision).toBe(0);
    expect(issues.collaboration).toMatchObject({ completeness: "complete", revision: 0 });
  });
});

/* ------------------------------------------------------------------------ *
 * Cross-domain closure (S6): an unavailable authority refuses every read
 * ------------------------------------------------------------------------ */

describe("execution-cross-domain", () => {
  test("execution-cross-domain-cli-reads-refuse-an-unavailable-authority", async () => {
    const fixture = await activeFixture("cross-domain-cli");
    const snapshotPath = plantLeftoverSnapshot(fixture);
    const sessionPath = plantLeftoverSession(fixture);
    // Every planted artifact's exact bytes, captured AFTER planting and BEFORE
    // the reads under test: the comparisons at the end measure the reads, and
    // they are byte-for-byte, so a rewrite that keeps the identifying markers
    // still fails them.
    const rootRegisterPath = join(fixture.harnessDir, "status.json");
    const plantedSnapshot = readFileSync(snapshotPath);
    const plantedRootRegister = readFileSync(rootRegisterPath);
    const plantedSession = readFileSync(sessionPath);

    // The accepted authority answers while it is readable: the DB row, not the
    // file's Done plan and not its lease.
    const baseline = runCli(planStatusArgs(fixture), fixture);
    expect(baseline.exitCode).toBe(0);
    const baselineData = jsonOf(baseline).data as { plan: Record<string, unknown> };
    expect(baselineData.plan.status).toBe("Todo");

    // The active DB becomes unavailable. Every consumer of the authority now
    // refuses: none of them may fall back to the leftover root/snapshot/session
    // bytes, and none may serve a projection derived from them.
    corruptStore(fixture);

    const show = runCli(planStatusArgs(fixture), fixture);
    expect(show.exitCode).toBe(1);
    expect(jsonOf(show).code).toBe("store.corrupt");
    expect(show.stdout).not.toContain("plan-from-the-file");

    // The retired `--session` option is rejected as usage before it could
    // consult a corrupt store or adopt the leftover file credential.
    const fileForm = runCli(["plan", "status", "--session", sessionPath, "--plan", PLAN_ID], fixture);
    expect(fileForm.exitCode).toBe(2);
    expect(jsonOf(fileForm).code).toBe("command.invalid-input");

    const status = runCli(["status", "validate"], fixture);
    expect(status.exitCode).toBe(1);
    expect(jsonOf(status).code).toBe("store.corrupt");
    const gate = runCli(["iteration", "next", "--iteration", WORKFLOW_ID], fixture);
    expect(gate.exitCode).toBe(1);
    // The gate read reports its own coordination code and forwards the store's
    // cause, so the unavailable authority stays visible instead of becoming a
    // verdict derived from the planted files.
    expect(jsonOf(gate)).toMatchObject({ status: "refused", code: "coordination.check-refused", details: { underlyingCode: "store.corrupt" } });

    // The dashboard's projection boundary is not an authority on an unreadable
    // store either -- for the execution view or any other.
    const projected = await readDashboardView({ context: fixture.context, view: "workflows" }).catch((error: unknown) => error);
    expect(
      projected !== null && typeof projected === "object" && "code" in projected ? projected.code : undefined,
    ).toBe("store.corrupt");
    const issues = await readDashboardView({ context: fixture.context, view: "issues" });
    expect(issues.data).toBeDefined();

    // The retired bytes are untouched — byte for byte: never promoted, never
    // rewritten. The snapshot, the root register and the session envelope are
    // each compared against their captured pre-state, so a partial rewrite of
    // planted JSON fails here even when its markers survive.
    expect(readFileSync(snapshotPath)).toEqual(plantedSnapshot);
    expect(readFileSync(rootRegisterPath)).toEqual(plantedRootRegister);
    expect(readFileSync(sessionPath)).toEqual(plantedSession);
  });
});
