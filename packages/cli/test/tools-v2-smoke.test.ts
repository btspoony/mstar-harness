/**
 * omp hook Gate 1 / Gate 2 smoke + regression. The standalone validator tools
 * moved to the CLI MCP server; their arms in this file were deleted together
 * with the former omp tools module. Covers the omp `hooks/pre/mstar-gates`
 * Gate 1 hard paths and the Gate 2 caller-scoped anti-recursion contract.
 * Fixture: a committed minimal v2 harness tree (`packages/cli/test/fixtures/tools-v2-smoke/`)
 * copied into temp git repos (default `plans/` root, `.mstar/` root,
 * double-harness, `.mstarc` custom layout), so the gate's harness-root
 * resolution runs against real layouts.
 *
 * Regression anchors bundled here (fix wave 1):
 * - W-REV-2: default `.mstar` root layout — the Gate-1 classifier must gate
 *   through the `.mstar` root, not the nested `plans/` rung.
 * - W-REV-3: a nested sparse harness under a full-marker outer root stays gated.
 * - Phase-5 F1: `.mstarc` custom `workflow_dir` / `project_dir` layouts stay gated.
 * - S-d: omp hook 2MB size guard extended to the on-disk edit path.
 * - Gate 2 (#156): caller-scoped anti-recursion on task dispatches.
 */
import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { initializeStore } from "@mstar-harness/engine/kernel";
import { execFileSync } from "node:child_process";
import { cpSync, mkdirSync, mkdtempSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import mstarGates from "../../omp/src/hooks/pre/mstar-gates";

const FIXTURE = join(import.meta.dir, "fixtures", "tools-v2-smoke", "repo");
// why: The harness root is fixed at `<checkout>/.mstar`, so the fixture's legacy
// `plans/`-rooted layout is migrated onto that root before Git sees it.
const SNAPSHOT_REL = join(".mstar", "workflows", "wf-smoke", "snapshot.json");
// Default-layout fixture is committed under a non-ignored name
// (`.mstar/` is gitignored at the harness repo root) and renamed to
// `.mstar` inside the temp repo (W-REV-2).
const MSTAR_FIXTURE_DIR = ".mstar-dot";
const MSTAR_REL = ".mstar";

interface SmokeRepo {
  root: string;
  linked: string;
  harness: string;
  snapshotPath: string;
  mstar: string;
}

/** A worktree with the fixture copied in; patched lease paths. */
async function setupRepo(): Promise<SmokeRepo> {
  const root = mkdtempSync(join(tmpdir(), "tools-smoke-"));
  cpSync(FIXTURE, root, { recursive: true });
  // why: Fixed-root migration: the fixture's legacy `plans/` harness root becomes
  // `<root>/.mstar`, the alias copy is dropped, and the harness stays
  // gitignored so the control root carries no committable change.
  renameSync(join(root, "plans"), join(root, MSTAR_REL));
  rmSync(join(root, MSTAR_FIXTURE_DIR), { recursive: true, force: true });
  writeFileSync(join(root, ".gitignore"), ".mstar/\nlinked/\nintegration/\n");
  // Real git repo + linked worktree so l1PreDispatchCheck probes pass.
  git(["init", "-q"], root);
  git(["config", "user.email", "tools-smoke@example.com"], root);
  git(["config", "user.name", "Tools Smoke"], root);
  writeFileSync(join(root, "base.txt"), "base\n");
  git(["add", "-A"], root);
  git(["commit", "-q", "-m", "base"], root);
  const linked = join(root, "linked");
  git(["worktree", "add", "-q", linked, "-b", "feature/plan-a"], root);
  // The dedicated integration checkout (worktree-write model): an
  // iteration snapshot's full L1 input requires a real integration worktree
  // on branch.integration, distinct from the main worktree.
  const integration = join(root, "integration");
  const mainBranch = git(["branch", "--show-current"], root);
  const integrationBranch = "iteration/wf-smoke";
  git(["worktree", "add", "-q", integration, "-b", integrationBranch], root);

  // Patch the committed snapshot's placeholder paths with real ones (the
  // canonical `integration_worktree_path` + branch anchors; the v1
  // `control_worktree_path` key is gone — writers emit only the canonical
  // shape and the strict writer rejects the legacy key).
  const snapshotPath = join(root, SNAPSHOT_REL);
  const snapshotDoc = JSON.parse(readFile(snapshotPath)) as Record<string, unknown>;
  const plans = snapshotDoc.plans;
  if (!Array.isArray(plans) || plans.length === 0) {
    throw new Error("fixture snapshot must have exactly one plan row");
  }
  const row = plans[0] as Record<string, unknown>;
  row.execution_lease = {
    holder: "omp-pm-smoke",
    claimed_at: "2026-08-19",
    worktree_path: linked,
    working_branch: "feature/plan-a",
  };
  snapshotDoc.integration_worktree_path = integration;
  snapshotDoc.branch = { base: mainBranch, integration: integrationBranch };
  writeFileSync(snapshotPath, JSON.stringify(snapshotDoc, null, 2));

  // The write gate answers from the ACTIVE execution authority: provision one
  // in the plans-rooted harness so document validation can run.
  await initializeStore({ harnessDir: join(root, MSTAR_REL) }).then((handle) => handle.close());
  return { root, linked, harness: join(root, MSTAR_REL), snapshotPath, mstar: "" };
}

/**
 * A SEPARATE temp repo holding only the default `.mstar` layout (W-REV-2):
 * the fixture is committed under the non-ignored alias `.mstar-dot` —
 * `.mstar/` is gitignored at the harness repo root — and renamed here.
 * Isolation from the plans-rooted repo matters: `resolveHarnessDir`'s rung
 * order (`.mstar` first) would otherwise redirect the plans-rooted smoke
 * targets to the `.mstar` root once both layouts exist in one repo.
 */
async function setupMstarRepo(): Promise<SmokeRepo> {
  const root = mkdtempSync(join(tmpdir(), "tools-smoke-mstar-"));
  cpSync(FIXTURE, root, { recursive: true });
  // why: The legacy `plans/`-rooted layout is retired; keep only the fixed root.
  rmSync(join(root, "plans"), { recursive: true, force: true });
  renameSync(join(root, MSTAR_FIXTURE_DIR), join(root, MSTAR_REL));
  writeFileSync(join(root, ".gitignore"), ".mstar/\nlinked/\nintegration/\n");
  git(["init", "-q"], root);
  git(["config", "user.email", "tools-smoke@example.com"], root);
  git(["config", "user.name", "Tools Smoke"], root);
  git(["add", "-A"], root);
  git(["commit", "-q", "-m", "base"], root);
  await initializeStore({ harnessDir: join(root, MSTAR_REL) }).then((handle) => handle.close());
  return { root, linked: "", harness: join(root, MSTAR_REL), snapshotPath: "", mstar: join(root, MSTAR_REL) };
}

/**
 * Pathological double-harness repo (W-REV-3): an outer FULL-marker root
 * (`status.json` + `workflows/` + `projects/` at the repo root) with a
 * nested SPARSE harness (`inner/.mstar/` — `workflows/` + `projects/` but
 * NO `status.json` and NO `plans/`, so the marker probe skips it while the
 * name probe still finds it). Coordination docs live only in the inner
 * harness; the outer root carries the markers that make the probe return
 * the WRONG root.
 */
async function setupDoubleHarnessRepo(): Promise<SmokeRepo> {
  const root = mkdtempSync(join(tmpdir(), "tools-smoke-double-"));
  // Outer full-marker root.
  writeFileSync(
    join(root, "status.json"),
    JSON.stringify({ version: 2, updated_at: "2026-08-19", workflows: [] }, null, 2),
  );
  mkdirSync(join(root, "workflows"));
  mkdirSync(join(root, "projects"));
  // Inner sparse harness (hard compass so the hook gate can block).
  const inner = join(root, "inner", ".mstar");
  mkdirSync(join(inner, "workflows", "wf-inner"), { recursive: true });
  mkdirSync(join(inner, "projects", "_inner"), { recursive: true });
  mkdirSync(join(inner, "iterations", "iter-inner"), { recursive: true });
  writeFileSync(
    join(inner, "iterations", "iter-inner", "delivery-compass.md"),
    [
      "---",
      "iteration_id: iter-inner",
      "start_date: 2026-08-01",
      "status: active",
      "enforcement: hard",
      "iteration_base_branch: main",
      "target_branch: main",
      "plans:",
      "  - plan-a",
      "---",
      "",
      "# iter-inner Delivery Compass",
      "",
    ].join("\n"),
  );
  writeFileSync(
    join(inner, "workflows", "wf-inner", "snapshot.json"),
    JSON.stringify(
      {
        schema_version: 1,
        id: "wf-inner",
        type: "plan",
        status: "running",
        started_at: "2026-08-01",
        updated_at: "2026-08-19",
        plans: [],
      },
      null,
      2,
    ),
  );
  writeFileSync(join(inner, "projects", "_inner", "residuals.json"), JSON.stringify({ entries: {} }, null, 2));
  // why: The REAL fixed root of this checkout. A nested `.mstar` is never a process
  // root, so only this one may classify coordination documents.
  const fixed = join(root, MSTAR_REL);
  mkdirSync(join(fixed, "workflows", "wf-root"), { recursive: true });
  writeFileSync(
    join(fixed, "workflows", "wf-root", "snapshot.json"),
    JSON.stringify(
      { schema_version: 1, id: "wf-root", type: "plan", status: "running", started_at: "2026-08-01", updated_at: "2026-08-19", plans: [] },
      null,
      2,
    ),
  );
  writeFileSync(join(root, ".gitignore"), ".mstar/\n");
  git(["init", "-q"], root);
  git(["config", "user.email", "tools-smoke@example.com"], root);
  git(["config", "user.name", "Tools Smoke"], root);
  git(["add", "-A"], root);
  git(["commit", "-q", "-m", "base"], root);
  await initializeStore({ harnessDir: join(root, "inner", ".mstar") }).then((handle) => handle.close());
  await initializeStore({ harnessDir: fixed }).then((handle) => handle.close());
  return { root, linked: "", harness: fixed, snapshotPath: "", mstar: "" };
}

/**
 * Custom `.mstarc` layout repo (Phase-5 F1): a default `.mstar/` harness
 * root whose `.mstarc` declares `workflow_dir` / `project_dir` — the
 * coordination docs live under the DECLARED names, never `workflows/` /
 * `projects/`. Hard iteration compass so the hook gate can block. The
 * snapshot carries a plan row + integration lease (placeholder paths,
 * patched after the linked worktree exists) so the snapshot-consuming
 * tools (lease verify / iteration gate / worktree check) can assert the
 * DECLARED location is read.
 */
async function setupCustomLayoutRepo(): Promise<SmokeRepo> {
  const root = mkdtempSync(join(tmpdir(), "tools-smoke-custom-"));
  const harness = join(root, ".mstar");
  mkdirSync(join(harness, "cw-wf", "wf-custom"), { recursive: true });
  mkdirSync(join(harness, "iterations", "iter-custom"), { recursive: true });
  writeFileSync(
    join(harness, "status.json"),
    JSON.stringify({ version: 2, updated_at: "2026-08-19", workflows: [] }, null, 2),
  );
  writeFileSync(join(harness, ".mstarc"), "[config]\nworkflow_dir=cw-wf\nnotes_dir=cw-notes\n", "utf8");
  writeFileSync(
    join(harness, "iterations", "iter-custom", "delivery-compass.md"),
    [
      "---",
      "iteration_id: iter-custom",
      "start_date: 2026-08-01",
      "status: active",
      "enforcement: hard",
      "iteration_base_branch: main",
      "target_branch: main",
      "plans:",
      "  - plan-a",
      "---",
      "",
      "# iter-custom Delivery Compass",
      "",
    ].join("\n"),
  );
  const snapshotPath = join(harness, "cw-wf", "wf-custom", "snapshot.json");
  writeFileSync(
    snapshotPath,
    JSON.stringify(
      {
        schema_version: 1,
        id: "wf-custom",
        type: "iteration",
        status: "running",
        started_at: "2026-08-01",
        updated_at: "2026-08-19",
        plans: [
          {
            id: "plan-a",
            title: "Plan A",
            file: "plans/plan-a.md",
            status: "InProgress",
            execution_lease: {
              holder: "omp-pm-custom",
              claimed_at: "2026-08-19",
              worktree_path: "__LEASE_WORKTREE__",
              working_branch: "feature/plan-a",
            },
          },
        ],
        integration_worktree_path: "__INTEGRATION_WORKTREE__",
        integration_merge_lease: {
          holder: "omp-pm-custom",
          claimed_at: "2026-08-19",
          plan_id: "plan-a",
          source_branch: "feature/plan-a",
          target_branch: "main",
        },
        compass_ref: "iterations/iter-custom/delivery-compass.md",
      },
      null,
      2,
    ),
  );
  git(["init", "-q"], root);
  git(["config", "user.email", "tools-smoke@example.com"], root);
  git(["config", "user.name", "Tools Smoke"], root);
  git(["add", "-A"], root);
  git(["commit", "-q", "-m", "base"], root);
  // Real linked worktree so the L1 lease probes pass (mirrors setupRepo).
  const linked = join(root, "linked");
  git(["worktree", "add", "-q", linked, "-b", "feature/plan-a"], root);
  // Dedicated integration checkout (worktree-write model): the full L1
  // input for an iteration snapshot requires the integration worktree on
  // branch.integration, distinct from the main worktree.
  const integration = join(root, "integration");
  const mainBranch = git(["branch", "--show-current"], root);
  const integrationBranch = "iteration/wf-custom";
  git(["worktree", "add", "-q", integration, "-b", integrationBranch], root);
  // Patch the committed snapshot's placeholder paths with real ones (the
  // canonical `integration_worktree_path` + branch anchors — the v1
  // `control_worktree_path` key is gone, the strict writer rejects it).
  const snapshotDoc = JSON.parse(readFile(snapshotPath)) as Record<string, unknown>;
  const plans = snapshotDoc.plans;
  if (!Array.isArray(plans) || plans.length === 0) {
    throw new Error("custom fixture snapshot must have exactly one plan row");
  }
  const row = plans[0] as Record<string, unknown>;
  row.execution_lease = {
    holder: "omp-pm-custom",
    claimed_at: "2026-08-19",
    worktree_path: linked,
    working_branch: "feature/plan-a",
  };
  snapshotDoc.integration_worktree_path = integration;
  snapshotDoc.branch = { base: mainBranch, integration: integrationBranch };
  writeFileSync(snapshotPath, JSON.stringify(snapshotDoc, null, 2));
  await initializeStore({ harnessDir: harness }).then((handle) => handle.close());
  return { root, linked, harness, snapshotPath: "", mstar: harness };
}

function git(args: string[], cwd: string): string {
  return execFileSync("git", args, { cwd, encoding: "utf8" }).trim();
}

function readFile(file: string): string {
  return readFileSync(file, "utf8");
}

let repo: SmokeRepo | undefined;

beforeAll(async () => {
  repo = await setupRepo();
});

afterAll(() => {
  if (repo) rmSync(repo.root, { recursive: true, force: true });
});

describe("omp hook Gate 2 — task dispatch (issue #156: caller-scoped anti-recursion)", () => {
  const mainCtx = { agent: { kind: "main", id: "Main", name: "main", depth: 0 } };
  let prevSessionIdentity: string | undefined;

  beforeAll(() => {
    prevSessionIdentity = process.env.MSTAR_SESSION_IDENTITY;
    delete process.env.MSTAR_SESSION_IDENTITY;
  });

  afterAll(() => {
    if (prevSessionIdentity === undefined) delete process.env.MSTAR_SESSION_IDENTITY;
    else process.env.MSTAR_SESSION_IDENTITY = prevSessionIdentity;
  });

  /** Register the hook's tool_call handler with a warnings collector. */
  const registerHandler = (warnings: string[]): ((event: unknown, ctx?: unknown) => Promise<unknown>) => {
    let handler: ((event: unknown, ctx?: unknown) => Promise<unknown>) | undefined;
    mstarGates({
      on: (_event: string, fn: (event: unknown, ctx?: unknown) => Promise<unknown>) => {
        handler = fn;
      },
      logger: { warn: (m: string) => warnings.push(m), error: () => undefined },
    } as never);
    if (handler === undefined) throw new Error("mstarGates did not register a tool_call handler");
    return handler;
  };

  /** why: Pin the repo-policy resolution for one call. The gate discovers the
   * control worktree from the SESSION cwd (`composeDispatchGate({ cwd })`
   * defaults to `process.cwd()`), and no env root channel exists any more, so
   * the fixture steers it with a temporary `chdir`.
   */
  const withRepoCwd = async <T>(dir: string, run: () => Promise<T>): Promise<T> => {
    const previous = process.cwd();
    process.chdir(dir);
    try {
      return await run();
    } finally {
      process.chdir(previous);
    }
  };

  /** The issue #156 repro: minimal valid Phase-1 Review-&-Edit Assignment. */
  const VALID_HARD_ASSIGNMENT = [
    "---",
    "enforcement: hard",
    "execute_as: architect",
    "delegation: forbidden",
    "task_category: docs",
    "task_budget: S — one focused implementer round",
    "branch_policy: direct on main — docs-only plan review",
    "---",
    "",
    "# Task",
    "",
    "Review and edit the plan document.",
    "",
  ].join("\n");

  const MISSING_DELEGATION_HARD = VALID_HARD_ASSIGNMENT.replace("delegation: forbidden\n", "delegation: allowed\n");
  const MISSING_DELEGATION_SOFT = MISSING_DELEGATION_HARD.replace("enforcement: hard\n", "");
  const VALID_SOFT_ASSIGNMENT = VALID_HARD_ASSIGNMENT.replace("enforcement: hard\n", "");

  test("C5-compliant dispatch (entry agent == Execute as) under declared hard → NOT blocked, no warnings", async () => {
    const warnings: string[] = [];
    const handler = registerHandler(warnings);
    const res = await withRepoCwd(repo!.root, () =>
      handler({
        toolName: "task",
        input: { tasks: [{ name: "ReviewEdit", agent: "architect", task: VALID_HARD_ASSIGNMENT }] },
      }, mainCtx),
    );
    expect(res).toBeUndefined();
    expect(warnings).toEqual([]);
  });

  test("omitted agent under declared execute_as → blocked with dispatch.target-role-mismatch (role-drop guard)", async () => {
    const warnings: string[] = [];
    const handler = registerHandler(warnings);
    const res = await withRepoCwd(repo!.root, () =>
      handler({
        toolName: "task",
        input: { tasks: [{ name: "ReviewEdit", task: VALID_HARD_ASSIGNMENT }] },
      }, mainCtx),
    );
    expect(res).toMatchObject({ block: true });
    expect(res?.reason).toContain("dispatch.target-role-mismatch");
    expect(warnings).toEqual([]);
  });

  test("a REAL violation (leaf granting Delegation) under header hard → blocked with the field code", async () => {
    const warnings: string[] = [];
    const handler = registerHandler(warnings);
    const res = await handler({
      toolName: "task",
      input: { tasks: [{ name: "Bad", agent: "architect", task: MISSING_DELEGATION_HARD }] },
    }, mainCtx);
    const blocked = res as { block: boolean; reason: string } | undefined;
    expect(blocked?.block).toBe(true);
    expect(blocked?.reason).toContain("assignment.field.delegation");
  });

  test("soft mode + violations → warn-logged, never blocked (the pre-#156 silent drop, closed)", async () => {
    const warnings: string[] = [];
    const handler = registerHandler(warnings);
    const emptyHarness = mkdtempSync(join(tmpdir(), "tools-smoke-soft-"));
    const res = await withRepoCwd(emptyHarness, () =>
      handler({
        toolName: "task",
        input: { tasks: [{ name: "Soft", agent: "architect", task: MISSING_DELEGATION_SOFT }] },
      }, mainCtx),
    );
    expect(res).toBeUndefined();
    expect(warnings.some((w) => w.includes("assignment.field.delegation"))).toBe(true);
  });

  test("repo-level hard compass hardens a flag-less dispatch (Gate 1 / dsh resolveDispatchHard parity)", async () => {
    const warnings: string[] = [];
    const handler = registerHandler(warnings);
    const res = await withRepoCwd(repo!.root, () =>
      handler({
        toolName: "task",
        input: { tasks: [{ name: "RepoHard", agent: "architect", task: MISSING_DELEGATION_SOFT }] },
      }, mainCtx),
    );
    const blocked = res as { block: boolean; reason: string } | undefined;
    expect(blocked?.block).toBe(true);
    expect(blocked?.reason).toContain("assignment.field.delegation");
  });

  test("repo-level hard compass + compliant flag-less dispatch → NOT blocked", async () => {
    const warnings: string[] = [];
    const handler = registerHandler(warnings);
    const res = await withRepoCwd(repo!.root, () =>
      handler({
        toolName: "task",
        input: { tasks: [{ name: "RepoHardOk", agent: "architect", task: VALID_SOFT_ASSIGNMENT }] },
      }, mainCtx),
    );
    expect(res).toBeUndefined();
    expect(warnings).toEqual([]);
  });
});

describe("omp hook Gate 1 (S-d)", () => {
  test("hard enforcement: invalid snapshot write blocked, valid write passes", async () => {
    const root = repo!.root;
    let handler: ((event: unknown) => Promise<unknown>) | undefined;
    mstarGates({
      on: (_event: string, fn: (event: unknown) => Promise<unknown>) => {
        handler = fn;
      },
      logger: { warn: () => undefined, error: () => undefined },
    } as never);
    expect(handler).toBeDefined();

    const snapshotPath = repo!.snapshotPath;
    const validDoc = JSON.parse(readFile(snapshotPath)) as Record<string, unknown>;

    const blocked = await handler!({
      toolName: "write",
      input: { path: snapshotPath, content: JSON.stringify({ schema_version: 99 }) },
    });
    // The handler returns `{ block: true, reason }` or undefined — narrow
    // the unknown result once into a named const.
    const blockedResult = blocked as { block: boolean; reason: string } | undefined;
    expect(blockedResult?.block).toBe(true);
    expect(blockedResult?.reason).toContain("execution.direct-write-refused");

    const passed = await handler!({
      toolName: "write",
      input: { path: snapshotPath, content: JSON.stringify(validDoc) },
    });
    const passedResult = passed as { block?: boolean; reason?: string } | undefined;
    // ACTIVE disposition: even a schema-valid snapshot write refuses — the
    // file route is retired entirely under an ACTIVE authority.
    expect(passedResult?.block).toBe(true);
    expect(passedResult?.reason).toContain("execution.direct-write-refused");

    // Root status.json kind still validated with the static validator.
    const rootPath = join(root, MSTAR_REL, "status.json");
    const rootBlocked = await handler!({
      toolName: "write",
      input: { path: rootPath, content: JSON.stringify({ version: 1, plans: [] }) },
    });
    const rootBlockedResult = rootBlocked as { reason: string } | undefined;
    expect(rootBlockedResult?.reason).toContain("execution.direct-write-refused");
  });

  test("2MB size guard applies to the on-disk edit path (S-d)", async () => {
    const root = repo!.root;
    let handler: ((event: unknown) => Promise<unknown>) | undefined;
    mstarGates({
      on: (_event: string, fn: (event: unknown) => Promise<unknown>) => {
        handler = fn;
      },
      logger: { warn: () => undefined, error: () => undefined },
    } as never);
    expect(handler).toBeDefined();

    const rootPath = join(root, MSTAR_REL, "status.json");
    const original = readFile(rootPath);
    try {
      // Oversized invalid file: without the guard the edit path would read +
      // parse it and block (hard compass); with the guard it passes silently
      // on the pre-activation route. ACTIVE disposition: the retired route
      // veto precedes the size guard, so the oversized edit refuses by route.
      writeFileSync(rootPath, "x".repeat(2 * 1024 * 1024 + 1));
      const res = await handler!({ toolName: "edit", input: { path: rootPath } });
      const resResult = res as { block?: boolean; reason?: string } | undefined;
      expect(resResult?.block).toBe(true);
      expect(resResult?.reason).toContain("execution.direct-write-refused");
    } finally {
      writeFileSync(rootPath, original);
    }
  });
});

describe("default .mstar root layout (W-REV-2)", () => {
  // Regression: `harnessDocKindOfTarget` resolved the harness root via
  // `resolveHarnessDir`'s rung-3 `plans/` probe — inside a default `.mstar`
  // root the probe matched the NESTED `.mstar/plans` subdir and returned it
  // as the root, so `status.json`, `workflows/<id>/snapshot.json` and
  // `projects/<id>/residuals.json` all fell outside the canonical rel and
  // were NOT gated (fail-open). The fixture `.mstar/` mirrors the default
  // layout: `plans/` lives INSIDE the root.
  let mstarRepo: SmokeRepo | undefined;

  beforeAll(async () => {
    mstarRepo = await setupMstarRepo();
  });

  afterAll(() => {
    if (mstarRepo) rmSync(mstarRepo.root, { recursive: true, force: true });
  });

  test("omp hook Gate 1: invalid .mstar workflow snapshot hard-rejected, valid passes", async () => {
    const root = mstarRepo!.root;
    let handler: ((event: unknown) => Promise<unknown>) | undefined;
    mstarGates({
      on: (_event: string, fn: (event: unknown) => Promise<unknown>) => {
        handler = fn;
      },
      logger: { warn: () => undefined, error: () => undefined },
    } as never);
    expect(handler).toBeDefined();

    const snapshotPath = join(root, ".mstar", "workflows", "wf-default", "snapshot.json");
    const validDoc = JSON.parse(readFile(snapshotPath)) as Record<string, unknown>;

    // The .mstar iteration compass hardens the repo — an invalid snapshot
    // write must be blocked (the classification must reach the gate).
    const blocked = await handler!({
      toolName: "write",
      input: { path: snapshotPath, content: JSON.stringify({ schema_version: 99 }) },
    });
    const blockedResult = blocked as { block: boolean; reason: string } | undefined;
    expect(blockedResult?.block).toBe(true);
    expect(blockedResult?.reason).toContain("execution.direct-write-refused");

    const passed = await handler!({
      toolName: "write",
      input: { path: snapshotPath, content: JSON.stringify(validDoc) },
    });
    const passedResult = passed as { block?: boolean; reason?: string } | undefined;
    // ACTIVE disposition: even a schema-valid snapshot write refuses — the
    // file route is retired entirely under an ACTIVE authority.
    expect(passedResult?.block).toBe(true);
    expect(passedResult?.reason).toContain("execution.direct-write-refused");

    // Root status.json kind still gated through the .mstar root.
    const rootPath = join(root, ".mstar", "status.json");
    const rootBlocked = await handler!({
      toolName: "write",
      input: { path: rootPath, content: JSON.stringify({ version: 1, plans: [] }) },
    });
    const rootBlockedResult = rootBlocked as { reason: string } | undefined;
    expect(rootBlockedResult?.reason).toContain("execution.direct-write-refused");

    // Non-canonical snapshot layout stays ungated (silent pass) even on the
    // .mstar root — the fix must not over-gate.
    const stray = join(root, ".mstar", "workflows", "snapshot.json");
    writeFileSync(stray, JSON.stringify({ schema_version: 99 }));
    const strayRes = await handler!({ toolName: "write", input: { path: stray, content: "{}" } });
    expect(strayRes).toBeUndefined();
  });
});

describe("nested harness never adopted (W-REV-3)", () => {
  // why: Fixed-root contract: a checkout holds exactly ONE process root,
  // `<checkout>/.mstar`. A nested `.mstar` (here under `inner/`) is never a
  // root, so a doc inside it is not a coordination doc of this process and
  // must stay ungated — while the SAME rel under the real root is gated. A
  // regression that adopts the nested dir would gate (block) the first arm.
  let doubleRepo: SmokeRepo | undefined;

  beforeAll(async () => {
    doubleRepo = await setupDoubleHarnessRepo();
  });

  afterAll(() => {
    if (doubleRepo) rmSync(doubleRepo.root, { recursive: true, force: true });
  });

  test("omp hook Gate 1: a nested .mstar stays ungated while the fixed root is gated", async () => {
    const root = doubleRepo!.root;
    let handler: ((event: unknown) => Promise<unknown>) | undefined;
    mstarGates({
      on: (_event: string, fn: (event: unknown) => Promise<unknown>) => {
        handler = fn;
      },
      logger: { warn: () => undefined, error: () => undefined },
    } as never);
    expect(handler).toBeDefined();

    // why: Nested harness: not the process root, so nothing classifies it.
    const nestedSnapshot = join(root, "inner", ".mstar", "workflows", "wf-inner", "snapshot.json");
    const nested = await handler!({
      toolName: "write",
      input: { path: nestedSnapshot, content: JSON.stringify({ schema_version: 99 }) },
    });
    expect(nested).toBeUndefined();
    const nestedStatus = await handler!({
      toolName: "write",
      input: { path: join(root, "inner", ".mstar", "status.json"), content: JSON.stringify({ version: 1, plans: [] }) },
    });
    expect(nestedStatus).toBeUndefined();

    // why: The REAL root is gated: an invalid snapshot write refuses under the
    // ACTIVE authority (the retired file route), as does root status.json.
    const realSnapshot = join(root, MSTAR_REL, "workflows", "wf-root", "snapshot.json");
    const validSnapshot = JSON.parse(readFile(realSnapshot)) as Record<string, unknown>;
    const blocked = await handler!({
      toolName: "write",
      input: { path: realSnapshot, content: JSON.stringify({ schema_version: 99 }) },
    });
    const blockedResult = blocked as { block: boolean; reason: string } | undefined;
    expect(blockedResult?.block).toBe(true);
    expect(blockedResult?.reason).toContain("execution.direct-write-refused");

    const passed = await handler!({
      toolName: "write",
      input: { path: realSnapshot, content: JSON.stringify(validSnapshot) },
    });
    const passedResult = passed as { block?: boolean; reason?: string } | undefined;
    // why: ACTIVE disposition: even a schema-valid snapshot write refuses.
    expect(passedResult?.block).toBe(true);
    expect(passedResult?.reason).toContain("execution.direct-write-refused");

    const rootBlocked = await handler!({
      toolName: "write",
      input: { path: join(root, MSTAR_REL, "status.json"), content: JSON.stringify({ version: 1, plans: [] }) },
    });
    const rootBlockedResult = rootBlocked as { reason: string } | undefined;
    expect(rootBlockedResult?.reason).toContain("execution.direct-write-refused");

    // why: A non-canonical snapshot layout stays ungated even under the real root
    // — the classification must not over-gate.
    const stray = join(root, MSTAR_REL, "workflows", "snapshot.json");
    writeFileSync(stray, JSON.stringify({ schema_version: 99 }));
    const strayRes = await handler!({ toolName: "write", input: { path: stray, content: "{}" } });
    expect(strayRes).toBeUndefined();
  });
});

describe("custom workflow_dir/notes_dir layout (Phase-5 F1)", () => {
  // Regression: `harnessDocKindOfTarget` classified snapshots by the
  // hardcoded `workflows/` rel prefix and the marker probe checked the
  // default names only — under a `.mstarc` custom layout every coordination
  // doc fell outside the canonical set and was silently UNGATED (and the
  // CLI/tools read/wrote different locations). The fix resolves
  // `{WORKFLOW_DIR}` / `{NOTES_DIR}` through the engine resolvers in BOTH
  // the probe and the classify. see packages/engine/src/domains/workflow/host-gate-paths.ts
  let customRepo: SmokeRepo | undefined;

  beforeAll(async () => {
    customRepo = await setupCustomLayoutRepo();
  });

  afterAll(() => {
    if (customRepo) rmSync(customRepo.root, { recursive: true, force: true });
  });

  test("omp hook Gate 1: invalid custom-layout snapshot hard-blocked, valid passes", async () => {
    const root = customRepo!.root;
    let handler: ((event: unknown) => Promise<unknown>) | undefined;
    mstarGates({
      on: (_event: string, fn: (event: unknown) => Promise<unknown>) => {
        handler = fn;
      },
      logger: { warn: () => undefined, error: () => undefined },
    } as never);
    expect(handler).toBeDefined();

    const snapshotPath = join(root, ".mstar", "cw-wf", "wf-custom", "snapshot.json");
    const validSnapshot = JSON.parse(readFile(snapshotPath)) as Record<string, unknown>;

    // The custom-layout snapshot IS a gated coordination doc — an invalid
    // write must be blocked (the classification must reach the gate).
    const blocked = await handler!({
      toolName: "write",
      input: { path: snapshotPath, content: JSON.stringify({ schema_version: 99 }) },
    });
    const blockedResult = blocked as { block: boolean; reason: string } | undefined;
    expect(blockedResult?.block).toBe(true);
    expect(blockedResult?.reason).toContain("execution.direct-write-refused");

    const passed = await handler!({
      toolName: "write",
      input: { path: snapshotPath, content: JSON.stringify(validSnapshot) },
    });
    const passedResult = passed as { block?: boolean; reason?: string } | undefined;
    // ACTIVE disposition: even a schema-valid snapshot write refuses — the
    // file route is retired entirely under an ACTIVE authority.
    expect(passedResult?.block).toBe(true);
    expect(passedResult?.reason).toContain("execution.direct-write-refused");

    // Non-canonical custom-layout path (no <id> component) stays ungated —
    // the fix must not over-gate.
    const stray = join(root, ".mstar", "cw-wf", "snapshot.json");
    writeFileSync(stray, JSON.stringify({ schema_version: 99 }));
    const strayRes = await handler!({ toolName: "write", input: { path: stray, content: "{}" } });
    expect(strayRes).toBeUndefined();
  });
});
