/**
 * Offline refusal/recovery drivers for the nine cleanup decision codes beyond
 * the four lifecycle-registered rows. Each driver builds real Git state and
 * reaches the decision through the real `planWorktreeCleanup` planner.
 *
 * Repair-observing drivers prove the producing condition is gone after the
 * documented repair; terminal drivers prove the refusal is durable and the
 * protected Git target was not destroyed.
 *
 * Self-check: `bun scripts/fixtures/refusal-recovery/cleanup.ts`.
 */
import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  planWorktreeCleanup,
  type CleanupDecision,
  type CleanupFacts,
  type CleanupTarget,
} from "../../../packages/engine/src/domains/workflow/cleanup.js";
import type { WorkflowSnapshot } from "../../../packages/engine/src/domains/workflow/workflow.js";
import { REFUSAL_RECOVERIES } from "../../../packages/engine/src/kernel/refusal-recovery.js";

type Envelope = {
  status: string;
  code?: string;
  message?: string;
  details?: Record<string, unknown>;
  data?: Record<string, unknown>;
  [key: string]: unknown;
};

type Observation = Readonly<{
  carrier: Envelope;
  seen: boolean;
  facts: Record<string, string>;
  cleared: () => boolean | Promise<boolean>;
  env?: Record<string, string>;
}>;

type FixtureState = Readonly<{
  root: string;
  harness: string;
  context: unknown;
  scratch: string;
  workflowId: string;
}>;

type Driver = (state: FixtureState) => Promise<Observation>;

const GIT_ENV = { GIT_CONFIG_COUNT: "1", GIT_CONFIG_KEY_0: "commit.gpgsign", GIT_CONFIG_VALUE_0: "false" };
const SCRUBBED = ["MSTAR_HARNESS_DIR", "MSTAR_CONTROL_ROOT", "MSTAR_EXECUTION_IDENTITY", "DSH_SESSION_ID", "SDD_DIR",
  "MSTAR_LEAF_SEAT", "DSH_MSTAR_LEAF_SEAT", "MSTAR_HOST_SESSION_ID", "MSTAR_RUN_ORIGIN"];

/** see scripts/fixtures/refusal-recovery/providers.ts — the same scrubbed child
 * env the provider and delivery fixtures use, so an ambient harness root or
 * leaf seat cannot redirect this fixture's Git operations. */
function cliEnv(extra: Record<string, string> = {}): Record<string, string> {
  const env: Record<string, string> = {};
  for (const [key, value] of Object.entries(process.env)) {
    if (value === undefined || SCRUBBED.includes(key)) continue;
    env[key] = value;
  }
  return { ...env, ...GIT_ENV, ...extra };
}

function git(cwd: string, args: readonly string[]): string {
  return execFileSync("git", args, {
    cwd,
    env: cliEnv(),
    encoding: "utf8",
    stdio: ["ignore", "pipe", "pipe"],
  }).trim();
}

function tryGit(cwd: string, args: readonly string[]): string {
  try {
    return git(cwd, args);
  } catch {
    return "";
  }
}

function snapshot(
  id: string,
  status: WorkflowSnapshot["status"],
  extra: Partial<WorkflowSnapshot> = {},
): WorkflowSnapshot {
  return {
    schema_version: 1,
    id,
    type: "iteration",
    status,
    started_at: "2026-09-27T00:00:00.000Z",
    updated_at: "2026-09-27T00:00:00.000Z",
    branch: { base: "main", target: "main" },
    plans: [],
    ...extra,
  };
}

function mainRecord(root: string): CleanupFacts["worktrees"][number] {
  return { path: realpathSync(root), branch: git(root, ["branch", "--show-current"]), isMain: true, clean: true, locked: false };
}

function facts(
  worktrees: CleanupFacts["worktrees"],
  snapshots: readonly WorkflowSnapshot[],
  targets: readonly CleanupTarget[],
  extra: Partial<CleanupFacts> = {},
): CleanupFacts {
  return {
    targets,
    worktrees,
    snapshots,
    defaultBranch: "main",
    mergedLocalBranches: { main: ["main"] },
    remoteEvidence: [],
    openPullRequestBases: [],
    openPullRequestProbeRefs: [],
    ...extra,
  };
}

function observe(
  selected: WorkflowSnapshot,
  cleanupFacts: CleanupFacts,
  code: string,
  factsMap: Record<string, string>,
  cleared: () => boolean,
): Observation {
  const decisions = planWorktreeCleanup(selected, cleanupFacts);
  const carrier: Envelope = {
    status: "ok",
    code: "worktree.cleanup",
    data: { decisions },
  };
  return {
    carrier,
    seen: decisions.some((row) => row.reason === code),
    facts: factsMap,
    cleared,
  };
}

function decisionsOf(selected: WorkflowSnapshot, cleanupFacts: CleanupFacts): CleanupDecision[] {
  return planWorktreeCleanup(selected, cleanupFacts);
}

function worktreeRoot(root: string, name: string): string {
  const dir = join(root, "wts");
  mkdirSync(dir, { recursive: true });
  return realpathSync(dir) + `/${name}`;
}

function addWorktree(root: string, name: string, branch: string): string {
  const path = worktreeRoot(root, name);
  git(root, ["worktree", "add", "-q", "-b", branch, path]);
  return realpathSync(path);
}

function addDetachedWorktree(root: string, name: string, commit = "main"): string {
  const path = worktreeRoot(root, name);
  git(root, ["worktree", "add", "-q", "--detach", path, commit]);
  return realpathSync(path);
}

function commitInWorktree(path: string, file: string, text: string, message: string): string {
  writeFileSync(join(path, file), text);
  git(path, ["add", "-A"]);
  git(path, ["commit", "-q", "-m", message]);
  return git(path, ["rev-parse", "HEAD"]);
}

function worktreeExists(root: string, path: string): boolean {
  return existsSync(path) && tryGit(root, ["worktree", "list", "--porcelain"]).includes(`worktree ${realpathSync(path)}`);
}

function branchExists(root: string, branch: string): boolean {
  return tryGit(root, ["for-each-ref", "--format=%(refname:short)", `refs/heads/${branch}`]) === branch;
}

function checkedOutBranches(root: string): Set<string> {
  const out = tryGit(root, ["worktree", "list", "--porcelain"]);
  const branches = new Set<string>();
  for (const line of out.split("\n")) {
    if (line.startsWith("branch refs/heads/")) branches.add(line.slice("branch refs/heads/".length));
  }
  return branches;
}

function terminalObservation(
  selected: WorkflowSnapshot,
  cleanupFacts: CleanupFacts,
  code: string,
  factsMap: Record<string, string>,
  preserved: () => boolean,
): Observation {
  const initial = observe(selected, cleanupFacts, code, factsMap, () => false);
  if (!initial.seen) return initial;
  return {
    ...initial,
    // Terminal fact: after the typed acknowledgement the refusal stands and see docs/specs/architecture/agent-navigation.md
    // the protected Git target still exists (no destructive cleanup).
    cleared: () => preserved() && decisionsOf(selected, cleanupFacts).some((row) => row.reason === code),
  };
}

function activeLeaseDriver(): Driver {
  return async (state) => {
    const branch = "feature/active-lease";
    const path = addWorktree(state.root, "active-lease", branch);
    const selected = snapshot(state.workflowId, "running", {
      integration_merge_lease: {
        holder: "lease-holder",
        claimed_at: "2026-09-27T00:00:00.000Z",
        plan_id: "plan-lease",
        source_branch: branch,
        target_branch: "main",
      },
      plans: [{ id: "plan-lease", status: "Done", metadata: { working_branch: branch, worktree_path: path } }] as never,
    });
    const targets: CleanupTarget[] = [
      { kind: "worktree", ref: path, branch, tip: git(state.root, ["rev-parse", branch]), owner: { workflowId: selected.id, planId: "plan-lease" } },
      { kind: "local-branch", ref: branch, branch, tip: git(state.root, ["rev-parse", branch]), owner: { workflowId: selected.id, planId: "plan-lease" } },
    ];
    const clean = facts([mainRecord(state.root), { path, branch, isMain: false, clean: true, locked: false }], [selected], targets);
    return terminalObservation(selected, clean, "cleanup.refuse.active-lease", {
      "<workflow-id>": state.workflowId,
      "<owner-workflow-id>": selected.id,
      "<plan-id>": "plan-lease",
      "<path>": path,
      "<branch>": branch,
      "<repo-root>": state.root,
      selected_workflow: state.workflowId,
      terminal_fact: "active lease retained; target preserved",
    }, () => worktreeExists(state.root, path) && branchExists(state.root, branch));
  };
}

function foreignWorktreeDriver(): Driver {
  return async (state) => {
    const branch = "feature/foreign-worktree";
    const path = addWorktree(state.root, "foreign-worktree", branch);
    const selected = snapshot(state.workflowId, "completed");
    const targets: CleanupTarget[] = [
      { kind: "worktree", ref: path, branch, tip: git(state.root, ["rev-parse", branch]), owner: null },
    ];
    const clean = facts([mainRecord(state.root), { path, branch, isMain: false, clean: true, locked: false }], [selected], targets);
    return terminalObservation(selected, clean, "cleanup.refuse.foreign-worktree", {
      "<workflow-id>": state.workflowId,
      "<path>": path,
      "<branch>": branch,
      "<repo-root>": state.root,
      selected_workflow: state.workflowId,
      terminal_fact: "foreign worktree retained; target preserved",
    }, () => worktreeExists(state.root, path) && branchExists(state.root, branch));
  };
}

function foreignBranchDriver(): Driver {
  return async (state) => {
    const branch = "feature/foreign-branch";
    git(state.root, ["branch", branch, "main"]);
    const selected = snapshot(state.workflowId, "completed");
    const targets: CleanupTarget[] = [
      { kind: "local-branch", ref: branch, branch, tip: git(state.root, ["rev-parse", branch]), owner: null },
    ];
    const clean = facts([mainRecord(state.root)], [selected], targets);
    return terminalObservation(selected, clean, "cleanup.refuse.foreign-branch", {
      "<workflow-id>": state.workflowId,
      "<branch>": branch,
      "<repo-root>": state.root,
      selected_workflow: state.workflowId,
      terminal_fact: "foreign branch retained; target preserved",
    }, () => branchExists(state.root, branch));
  };
}

function nonTerminalDriver(): Driver {
  return async (state) => {
    const branch = "feature/non-terminal";
    const path = addWorktree(state.root, "non-terminal", branch);
    const selected = snapshot(state.workflowId, "running", {
      plans: [{ id: "plan-nt", status: "InProgress", metadata: { working_branch: branch, worktree_path: path } }] as never,
    });
    const targets: CleanupTarget[] = [
      { kind: "worktree", ref: path, branch, tip: git(state.root, ["rev-parse", branch]), owner: { workflowId: selected.id, planId: "plan-nt" } },
      { kind: "local-branch", ref: branch, branch, tip: git(state.root, ["rev-parse", branch]), owner: { workflowId: selected.id, planId: "plan-nt" } },
    ];
    const clean = facts([mainRecord(state.root), { path, branch, isMain: false, clean: true, locked: false }], [selected], targets);
    return terminalObservation(selected, clean, "cleanup.refuse.non-terminal", {
      "<workflow-id>": state.workflowId,
      "<owner-workflow-id>": selected.id,
      "<plan-id>": "plan-nt",
      "<path>": path,
      "<branch>": branch,
      "<repo-root>": state.root,
      selected_workflow: state.workflowId,
      terminal_fact: "non-terminal owner retains target; work preserved",
    }, () => worktreeExists(state.root, path) && branchExists(state.root, branch));
  };
}

function checkedOutDriver(): Driver {
  return async (state) => {
    const branch = "feature/checked-out";
    const path = addWorktree(state.root, "checked-out", branch);
    const selected = snapshot("wf-checked", "completed", {
      type: "plan",
      plans: [{ id: "plan-c", status: "Done", metadata: { working_branch: branch, worktree_path: path } }] as never,
    });
    const targets: CleanupTarget[] = [
      { kind: "local-branch", ref: branch, branch, tip: git(state.root, ["rev-parse", branch]), owner: { workflowId: "wf-checked", planId: "plan-c" } },
    ];
    const baseFacts = (worktreeBranch: string | null, merged: string[]): CleanupFacts => facts(
      [mainRecord(state.root), { path, branch: worktreeBranch, isMain: false, clean: true, locked: false }],
      [selected],
      targets,
      { mergedLocalBranches: { main: merged } },
    );
    const initial = baseFacts(branch, ["main", branch]);
    return observe(selected, initial, "cleanup.refuse.checked-out", {
      "<workflow-id>": state.workflowId,
      "<owner-workflow-id>": "wf-checked",
      "<plan-id>": "plan-c",
      "<path>": path,
      "<worktree-path>": path,
      "<branch>": branch,
      "<repo-root>": state.root,
      selected_workflow: state.workflowId,
    }, () => {
      // Recovery: detach the checkout holding the branch; the branch is still see docs/specs/architecture/agent-navigation.md
      // untouched and merged, so the next plan no longer refuses checked-out.
      const held = checkedOutBranches(state.root);
      const nextBranch = held.has(branch) ? branch : null;
      return !decisionsOf(selected, baseFacts(nextBranch, ["main", branch])).some((row) => row.reason === "cleanup.refuse.checked-out");
    });
  };
}

function unmergedDriver(): Driver {
  return async (state) => {
    const branch = "feature/unmerged";
    const tmp = addWorktree(state.root, "unmerged-tmp", branch);
    commitInWorktree(tmp, "unmerged.txt", "unmerged\n", "unmerged work");
    git(state.root, ["worktree", "remove", tmp]);
    const selected = snapshot("wf-unmerged", "completed", {
      type: "plan",
      plans: [{ id: "plan-u", status: "Done", metadata: { working_branch: branch } }] as never,
    });
    const targets: CleanupTarget[] = [
      { kind: "local-branch", ref: branch, branch, tip: git(state.root, ["rev-parse", branch]), owner: { workflowId: "wf-unmerged", planId: "plan-u" } },
    ];
    const baseFacts = (merged: string[]): CleanupFacts => facts(
      [mainRecord(state.root)],
      [selected],
      targets,
      { mergedLocalBranches: { main: merged } },
    );
    return observe(selected, baseFacts(["main"]), "cleanup.refuse.unmerged", {
      "<workflow-id>": state.workflowId,
      "<owner-workflow-id>": "wf-unmerged",
      "<plan-id>": "plan-u",
      "<branch>": branch,
      "<repo-root>": state.root,
      selected_workflow: state.workflowId,
    }, () => {
      // Recovery: merge the branch into the protected base, then re-plan. see docs/specs/architecture/agent-navigation.md
      const merged = tryGit(state.root, ["branch", "--merged", "main", "--format=%(refname:short)"]).split("\n").filter(Boolean);
      return !decisionsOf(selected, baseFacts(merged)).some((row) => row.reason === "cleanup.refuse.unmerged");
    });
  };
}

function openPrBaseDriver(): Driver {
  return async (state) => {
    const branch = "feature/open-pr";
    git(state.root, ["branch", branch, "main"]);
    const selected = snapshot("wf-open-pr", "completed", {
      plans: [{ id: "plan-o", status: "Done", metadata: { working_branch: branch } }] as never,
    });
    const targets: CleanupTarget[] = [
      { kind: "local-branch", ref: branch, branch, tip: git(state.root, ["rev-parse", branch]), owner: { workflowId: "wf-open-pr", planId: "plan-o" } },
    ];
    const clean = facts([mainRecord(state.root)], [selected], targets, {
      mergedLocalBranches: { main: ["main", branch] },
      openPullRequestBases: [branch],
      openPullRequestProbeRefs: [branch],
    });
    return terminalObservation(selected, clean, "cleanup.refuse.open-pr-base", {
      "<workflow-id>": state.workflowId,
      "<owner-workflow-id>": "wf-open-pr",
      "<plan-id>": "plan-o",
      "<branch>": branch,
      "<pr-base>": branch,
      "<repo-root>": state.root,
      selected_workflow: state.workflowId,
      terminal_fact: "open-PR base retained offline; target preserved",
    }, () => branchExists(state.root, branch));
  };
}

function unreferencedCommitDriver(): Driver {
  return async (state) => {
    const path = addDetachedWorktree(state.root, "unreferenced");
    const head = commitInWorktree(path, "lost.txt", "lost commit\n", "unreferenced commit");
    const selected = snapshot("wf-lost", "completed", {
      plans: [{ id: "plan-l", status: "Done", metadata: { worktree_path: path } }] as never,
    });
    const recoveryBranch = "recovery/unreferenced-commit";
    const targets: CleanupTarget[] = [
      { kind: "worktree", ref: path, branch: "", tip: head, owner: { workflowId: "wf-lost", planId: "plan-l" } },
    ];
    const baseFacts = (proven: boolean): CleanupFacts => facts(
      [mainRecord(state.root), {
        path, branch: null, isMain: false, clean: true, locked: false, detachedTipProven: proven,
      }],
      [selected],
      targets,
      { mergedLocalBranches: { main: ["main"] } },
    );
    return observe(selected, baseFacts(false), "cleanup.refuse.unreferenced-commit", {
      "<workflow-id>": state.workflowId,
      "<owner-workflow-id>": "wf-lost",
      "<plan-id>": "plan-l",
      "<path>": path,
      "<worktree-path>": path,
      "<branch>": recoveryBranch,
      "<recovery-branch>": recoveryBranch,
      "<commit>": head,
      "<repo-root>": state.root,
      selected_workflow: state.workflowId,
    }, () => {
      // Recovery: publish the commit on a surviving ref, then re-plan. see docs/specs/architecture/agent-navigation.md
      const contained = tryGit(state.root, ["for-each-ref", "--contains", head, "--format=%(refname)"]).split("\n").filter(Boolean);
      return !decisionsOf(selected, baseFacts(contained.length > 0)).some((row) => row.reason === "cleanup.refuse.unreferenced-commit");
    });
  };
}

function operationChangedDriver(): Driver {
  return async (state) => {
    const path = addDetachedWorktree(state.root, "operation-changed");
    const recordedHead = git(path, ["rev-parse", "HEAD"]);
    const tmp = addWorktree(state.root, "operation-changed-move", "feature/operation-move");
    const movedHead = commitInWorktree(tmp, "moved.txt", "moved\n", "moved checkout commit");
    git(path, ["checkout", "-q", "--detach", movedHead]);
    const selected = snapshot("wf-op", "completed", {
      plans: [{ id: "plan-op", status: "Done", metadata: { worktree_path: path } }] as never,
    });
    const targets: CleanupTarget[] = [
      { kind: "worktree", ref: path, branch: "", tip: movedHead, owner: { workflowId: "wf-op", planId: "plan-op" } },
    ];
    const baseFacts = (changed: readonly string[]): CleanupFacts => facts(
      [mainRecord(state.root), {
        path, branch: null, isMain: false, clean: true, locked: false, detachedTipProven: true,
        operation: { active: [], released: ["wf-op"], changed, protective: [] },
      }],
      [selected],
      targets,
      { mergedLocalBranches: { main: ["main"] } },
    );
    return observe(selected, baseFacts(["wf-op"]), "cleanup.refuse.operation-changed", {
      "<workflow-id>": state.workflowId,
      "<owner-workflow-id>": "wf-op",
      "<plan-id>": "plan-op",
      "<purpose>": "validation",
      "<text>": "restore recorded checkout",
      "<path>": path,
      "<worktree-path>": path,
      "<recorded-head>": recordedHead,
      "<repo-root>": state.root,
      selected_workflow: state.workflowId,
    }, () => {
      // Recovery: restore the checkout to the released tuple, then re-plan. see docs/specs/architecture/agent-navigation.md
      const head = tryGit(path, ["rev-parse", "HEAD"]);
      const changed = head === recordedHead ? [] : ["wf-op"];
      return !decisionsOf(selected, baseFacts(changed)).some((row) => row.reason === "cleanup.refuse.operation-changed");
    });
  };
}

export function cleanupGuardDrivers(): Readonly<Record<string, Readonly<Record<string, Driver>>>> {
  return {
    "cleanup.refuse.active-lease": { "active-lease": activeLeaseDriver() },
    "cleanup.refuse.foreign-worktree": { "foreign-worktree": foreignWorktreeDriver() },
    "cleanup.refuse.foreign-branch": { "foreign-branch": foreignBranchDriver() },
    "cleanup.refuse.non-terminal": { "non-terminal": nonTerminalDriver() },
    "cleanup.refuse.checked-out": { "checked-out": checkedOutDriver() },
    "cleanup.refuse.unmerged": { "unmerged": unmergedDriver() },
    "cleanup.refuse.open-pr-base": { "open-pr-base": openPrBaseDriver() },
    "cleanup.refuse.unreferenced-commit": { "unreferenced-commit": unreferencedCommitDriver() },
    "cleanup.refuse.operation-changed": { "operation-changed": operationChangedDriver() },
  };
}

// see docs/specs/architecture/agent-navigation.md — self-check section

function selfCheckRepo(): string {
  const root = realpathSync(mkdtempSync(join(tmpdir(), "mstar-cleanup-fixture-")));
  git(root, ["init", "-q", "-b", "main"]);
  git(root, ["config", "user.email", "cleanup-fixture@example.invalid"]);
  git(root, ["config", "user.name", "Cleanup Fixture"]);
  writeFileSync(join(root, "base.txt"), "base\n");
  git(root, ["add", "-A"]);
  git(root, ["commit", "-q", "-m", "base"]);
  return root;
}

const SELF_CHECK_REPAIR: Readonly<Record<string, (state: FixtureState, factsMap: Record<string, string>) => void>> = {
  "cleanup.refuse.checked-out": (_state, map) => {
    git(map["<repo-root>"]!, ["-C", map["<path>"]!, "checkout", "-q", "--detach"]);
  },
  "cleanup.refuse.unmerged": (_state, map) => {
    git(map["<repo-root>"]!, ["merge", "-q", "--no-ff", "--no-edit", map["<branch>"]!]);
  },
  "cleanup.refuse.unreferenced-commit": (_state, map) => {
    git(map["<repo-root>"]!, ["branch", map["<branch>"]!, map["<commit>"]!]);
  },
  "cleanup.refuse.operation-changed": (_state, map) => {
    git(map["<path>"]!, ["checkout", "-q", "--detach", map["<recorded-head>"]!]);
  },
};

async function runSelfCheck(): Promise<number> {
  const drivers = cleanupGuardDrivers();
  let failed = 0;
  const codes = Object.keys(drivers);
  // Derived from the registry: a driver set that misses (or invents) a code fails. see docs/specs/architecture/agent-navigation.md
  // The fixture drives the decision (precondition) codes; the four lifecycle
  // rows belong to the generator's own state drivers.
  const expected = REFUSAL_RECOVERIES.filter((registration) =>
    registration.code.startsWith("cleanup.refuse.") &&
    registration.recoveries.some((step) => step.producingContext.kind === "precondition")).length;
  if (codes.length !== expected) {
    console.log(`FAIL expected ${expected} cleanup drivers, found ${codes.length}`);
    return 1;
  }
  for (const code of codes) {
    const root = selfCheckRepo();
    const scratch = join(root, ".scratch");
    mkdirSync(scratch, { recursive: true });
    const state: FixtureState = { root, harness: join(root, ".mstar"), context: {}, scratch, workflowId: "wf-matrix" };
    const driver = Object.values(drivers[code] ?? {})[0];
    try {
      if (driver === undefined) throw new Error("no driver");
      const observed = await driver(state);
      if (!observed.seen) {
        console.log(`FAIL ${code}: decision not observed (${observed.carrier.code ?? "no code"})`);
        failed += 1;
        continue;
      }
      const repair = SELF_CHECK_REPAIR[code];
      if (repair !== undefined) repair(state, observed.facts);
      const cleared = await observed.cleared();
      const mode = repair === undefined ? "terminal" : "recovery";
      console.log(`${cleared ? "OK  " : "FAIL"} ${code} (${mode} cleared=${String(cleared)})`);
      if (!cleared) failed += 1;
    } catch (error) {
      console.log(`FAIL ${code}: ${error instanceof Error ? error.message : String(error)}`);
      failed += 1;
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  }
  return failed === 0 ? 0 : 1;
}

if (import.meta.main) process.exit(await runSelfCheck());
