/**
 * Shared fixtures for the coordinator-only coordination suites.
 *
 * One workflow coordinator drives every row of its workflow. There is no
 * plan-PM session, no sealed Assignment, no handoff/accept/return chain and no
 * per-plan lease: `prepare` is ordinary revisable configuration, `progress`
 * reports states and `complete` carries the QC/QA evidence for the declared
 * delivery route.
 *
 * Fixture discipline: the temp root is `realpathSync`-ed before any path is
 * derived from it (the engine compares real Git worktree roots with
 * lexically-resolved harness paths), and every plan id is a safe path component.
 */
import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { CoordinationError } from "../../src/kernel/coordination-primitives.js";
import { createFsStore, setArtifactStore } from "../../src/domains/workflow/store.js";

export const WORKFLOW_ID = "wf-plana";
export const PLAN_ID = "plan-a";
export const PEER_PLAN_ID = "plan-b";
export const PROJECT_ID = "proj-a";
/**
 * The deterministic local identity every fixture-bind acquires. A coordinator
 * envelope is never created from a generated id, so the fixtures state theirs.
 */
export const FIXTURE_COORDINATOR_ID = "fixture-coordinator";

export type Fixture = {
  root: string;
  harness: string;
  workflowDir: string;
  planPath: string;
  peerPlanPath: string;
  sddDir: string;
  peerSddDir: string;
  worktreePath: string;
  peerWorktreePath: string;
  snapshotPath: string;
  registerPath: string;
  /** Engine-generated envelope path, filled in by the first coordinator bind. */
  coordinatorSession: string;
};

export const roots: string[] = [];

export function afterEachCleanup(): void {
  setArtifactStore(undefined);
  for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true });
}

export function git(args: string[], cwd: string): void {
  execFileSync("git", args, { cwd, stdio: ["ignore", "ignore", "ignore"] });
}

export function writeText(path: string, text: string): void {
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, text);
}

export function writeJson(path: string, value: unknown): void {
  writeText(path, `${JSON.stringify(value, null, 2)}\n`);
}

export function readJson(path: string): Record<string, unknown> {
  return JSON.parse(readFileSync(path, "utf8")) as Record<string, unknown>;
}

/**
 * A plan row in the `validatePlanRow` shape (id/title/file/status). A row
 * records its own worktree/branch scope as ordinary metadata — that is the
 * only place the engine reads scope facts from, and a coordinator may revise
 * it through ordinary `prepare`.
 */
export function planRow(id: string, projectId: string | undefined, workingBranch?: string, worktreePath?: string): Record<string, unknown> {
  const metadata: Record<string, unknown> = {};
  if (projectId !== undefined) metadata.project_id = projectId;
  if (workingBranch !== undefined) metadata.working_branch = workingBranch;
  if (worktreePath !== undefined) metadata.worktree_path = worktreePath;
  return {
    id,
    plan_id: id,
    title: `Plan ${id}`,
    file: `plans/${id}.md`,
    status: "Todo",
    ...(Object.keys(metadata).length === 0 ? {} : { metadata }),
  };
}

/** Both plans live under one project register: cross-plan writes contend for it. */
export function makeFixture(): Fixture {
  const root = realpathSync(mkdtempSync(join(tmpdir(), "mstar-coordination-")));
  roots.push(root);
  git(["init", "-q", "-b", "main"], root);
  git(["-c", "user.email=t@t", "-c", "user.name=t", "commit", "-q", "--allow-empty", "-m", "init"], root);
  writeFileSync(
    join(root, ".mstarc"),
    `[collaboration]\nmode=local\nrepo_id=fixture-${root.toLowerCase().replace(/[^a-z0-9._-]+/g, "-").slice(-110)}\n`,
  );

  const harness = join(root, ".mstar");
  const workflowDir = join(harness, "workflows", WORKFLOW_ID);
  const snapshotPath = join(workflowDir, "snapshot.json");
  const registerPath = join(harness, "projects", PROJECT_ID, "residuals.json");
  const planPath = join(harness, "plans", `${PLAN_ID}.md`);
  const peerPlanPath = join(harness, "plans", `${PEER_PLAN_ID}.md`);
  const sddDir = join(harness, "sdd", PLAN_ID);
  const peerSddDir = join(harness, "sdd", PEER_PLAN_ID);
  const worktreePath = join(root, "wt-plana");
  const peerWorktreePath = join(root, "wt-planb");

  writeText(planPath, "---\nplan_id: plan-a\n---\n# plan a\n");
  writeText(peerPlanPath, "---\nplan_id: plan-b\n---\n# plan b\n");
  mkdirSync(sddDir, { recursive: true });
  mkdirSync(peerSddDir, { recursive: true });
  // Real feature checkouts on the branches a `prepare` names: the ordinary
  // config validation compares the ACTUAL checkout/branch, so an empty
  // directory would misrepresent a valid config.
  git(["worktree", "add", "-q", "-b", "feature/plan-a", worktreePath], root);
  git(["worktree", "add", "-q", "-b", "feature/plan-b", peerWorktreePath], root);

  writeJson(join(harness, "status.json"), {
    version: 2,
    updated_at: "2026-09-15",
    workflows: [{ id: WORKFLOW_ID, status: "running", type: "iteration", started_at: "2026-09-15T00:00:00Z", dir: `workflows/${WORKFLOW_ID}` }],
  });
  writeJson(snapshotPath, {
    schema_version: 1,
    id: WORKFLOW_ID,
    type: "iteration",
    status: "running",
    started_at: "2026-09-15T00:00:00Z",
    updated_at: "2026-09-15T00:00:00Z",
    branch: { base: "main" },
    plans: [
      planRow(PLAN_ID, PROJECT_ID, "feature/plan-a", worktreePath),
      planRow(PEER_PLAN_ID, PROJECT_ID, "feature/plan-b", peerWorktreePath),
    ],
  });

  setArtifactStore(createFsStore(harness));

  return {
    root,
    harness,
    workflowDir,
    planPath,
    peerPlanPath,
    sddDir,
    peerSddDir,
    worktreePath,
    peerWorktreePath,
    snapshotPath,
    registerPath,
    coordinatorSession: "",
  };
}

/** A bounded real-time window for the interleavings two live writers assert. */
export async function sleep(ms: number): Promise<void> {
  const { promise, resolve } = Promise.withResolvers<void>();
  setTimeout(resolve, ms);
  return promise;
}

/** The stable `code` a typed engine refusal carries, or `undefined`. */
export function failureCode(error: unknown): string | undefined {
  if (error instanceof CoordinationError) return error.code;
  if (error !== null && typeof error === "object" && "code" in error) {
    const code = error.code;
    return typeof code === "string" ? code : undefined;
  }
  return undefined;
}

/**
 * The stable refusal code of a failed call. The scoped layer keeps the core
 * domain codes it does not own — a stale issue revision stays
 * `issue.revision-conflict`, a broken store stays `store.*` — instead of
 * rewrapping them in a coordination code, so the reader below accepts either
 * shape and still pins the exact expectation at the call site.
 */
export async function errorCodeOf(run: () => Promise<unknown>): Promise<string> {
  try {
    await run();
  } catch (error) {
    const code = failureCode(error);
    if (code !== undefined && code.includes(".")) return code;
    throw error;
  }
  throw new Error("expected the coordination call to fail");
}

/**
 * The thrown error of a call that must fail, so a case can assert on the
 * refusal's own fields (code AND details) without a second call site.
 */
export async function failureOf(run: () => Promise<unknown>): Promise<Error> {
  try {
    await run();
  } catch (error) {
    return error instanceof Error ? error : new Error(String(error));
  }
  throw new Error("expected the call to fail");
}
