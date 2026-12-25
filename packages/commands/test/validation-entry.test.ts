import { afterEach, describe, expect, test } from "bun:test";
import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { initializeStore, openStore } from "@mstar-harness/engine/kernel";
import { createExecutionWorkflow, readExecutionAuthority } from "@mstar-harness/engine/workflow";
import { getCommandDefinitions } from "../src/definitions.js";
import type { CommandDefinition, CommandEnvelope, InvocationContext } from "../src/types.js";

const WORKFLOW_ID = "wf-entry";
const roots: string[] = [];

afterEach(() => {
  for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true });
});

function git(cwd: string, args: string[]): void {
  execFileSync("git", ["-c", "user.email=entry-test@example.invalid", "-c", "user.name=Entry Test", ...args], {
    cwd,
    stdio: "ignore",
  });
}

function invocation(cwd: string): InvocationContext {
  return {
    cwd,
    controlRoot: null,
    versions: { engine: null, cli: "test", plugin: null, host: null, platform: "test" },
    signal: new AbortController().signal,
    effects: {
      async readInput() { return ""; },
      async spawn() { throw new Error("unused"); },
      async startDashboard() { throw new Error("unused"); },
      async startView() { throw new Error("unused"); },
      async openBrowser() { throw new Error("unused"); },
    },
  };
}

function verifyDefinition(): CommandDefinition {
  const found = getCommandDefinitions().find((entry) => entry.id === "worktree.verify");
  if (found === undefined) throw new Error("missing worktree.verify definition");
  return found;
}

function planContents(planId: string, declaration?: string): string {
  return [
    "---",
    `plan_id: ${planId}`,
    ...(declaration === undefined ? [] : [declaration]),
    "---",
    `# Plan ${planId}`,
    "",
  ].join("\n");
}

type PlanSpec = { id: string; content: string | null };

type Fixture = {
  root: string;
  repo: string;
  delivery: string;
  harness: string;
  planFiles: Record<string, string>;
};

async function fixture(plans?: PlanSpec[]): Promise<Fixture> {
  const root = mkdtempSync(join(tmpdir(), "validation-entry-"));
  roots.push(root);
  const repo = join(root, "repo");
  mkdirSync(repo, { recursive: true });
  git(repo, ["init", "-q"]);
  git(repo, ["checkout", "-q", "-b", "main"]);
  writeFileSync(join(repo, "base.txt"), "base\n");
  git(repo, ["add", "-A"]);
  git(repo, ["commit", "-q", "-m", "base"]);
  const delivery = join(root, "delivery");
  git(repo, ["worktree", "add", "-q", "--detach", delivery, "HEAD"]);

  const harness = join(repo, ".mstar");
  const planDir = join(harness, "plans");
  mkdirSync(planDir, { recursive: true });
  const specs = plans ?? [
    { id: "plan-a", content: planContents("plan-a", "main_worktree_branch: main") },
    { id: "plan-b", content: planContents("plan-b", "main_worktree_branch: main") },
  ];
  const planFiles: Record<string, string> = {};
  const rows = specs.map((spec) => {
    const file = join(planDir, `${spec.id}.md`);
    planFiles[spec.id] = file;
    if (spec.content !== null) {
      mkdirSync(dirname(file), { recursive: true });
      writeFileSync(file, spec.content);
    }
    return {
      id: spec.id,
      title: `Plan ${spec.id}`,
      file,
      status: "InProgress",
      metadata: { working_branch: `feature/${spec.id}` },
    };
  });

  const context = { harnessDir: harness };
  (await initializeStore(context)).close();
  const authority = await readExecutionAuthority(context);
  const startedAt = "2026-12-15T00:00:00.000Z";
  await createExecutionWorkflow(
    { harnessDir: harness, caller: { sessionId: `fixture-${WORKFLOW_ID}`, role: "coordinator", workflowId: WORKFLOW_ID } },
    {
      entry: { id: WORKFLOW_ID, type: "iteration", started_at: startedAt, dir: `workflows/${WORKFLOW_ID}` },
      snapshot: {
        schema_version: 1,
        id: WORKFLOW_ID,
        type: "iteration",
        status: "running",
        phase: "phase-1-prepare",
        started_at: startedAt,
        updated_at: startedAt,
        branch: { base: "origin/main", target: "main" },
        delivery_worktree_path: delivery,
        plans: rows,
      } as never,
      expected: authority.token,
      operationId: `create-${WORKFLOW_ID}`,
    },
  );
  return { root, repo, delivery, harness, planFiles };
}

async function runEntry(f: Fixture): Promise<CommandEnvelope> {
  return verifyDefinition().execute({ entry: true, workflow: WORKFLOW_ID, harness: f.harness }, invocation(f.repo));
}

describe("mstar worktree verify --entry recorded main residency", () => {
  test("passes with an origin/main base and main resident on the recorded main branch", async () => {
    const f = await fixture();
    const result = await runEntry(f);
    expect(result).toMatchObject({ command: "worktree.verify", status: "ok", code: "worktree.verify.ok", exitCode: 0 });
  });

  test("refuses a switched or detached main checkout", async () => {
    const f = await fixture();
    git(f.repo, ["checkout", "-q", "-b", "feature/main-switch"]);
    expect(await runEntry(f)).toMatchObject({ status: "refused", code: "worktree.main.residency-switched", exitCode: 1 });
    git(f.repo, ["checkout", "-q", "--detach"]);
    expect(await runEntry(f)).toMatchObject({ status: "refused", code: "worktree.main.residency-switched", exitCode: 1 });
  });

  test("refuses a missing main_worktree_branch declaration with named recovery", async () => {
    const f = await fixture([
      { id: "plan-a", content: planContents("plan-a", "main_worktree_branch: main") },
      { id: "plan-b", content: planContents("plan-b") },
    ]);
    const result = await runEntry(f);
    expect(result).toMatchObject({ status: "refused", code: "worktree.main.declaration-missing", exitCode: 1 });
    expect(result.details).toMatchObject({ workflowId: WORKFLOW_ID, planId: "plan-b", path: f.planFiles["plan-b"] });
    expect(String(result.details?.recovery ?? "")).toContain("Declare `main_worktree_branch: <branch>`");
  });

  test("refuses an unreadable plan header file", async () => {
    const f = await fixture([
      { id: "plan-a", content: planContents("plan-a", "main_worktree_branch: main") },
      { id: "plan-b", content: null },
    ]);
    const result = await runEntry(f);
    expect(result).toMatchObject({ status: "refused", code: "worktree.main.declaration-unreadable", exitCode: 1 });
    expect(result.details).toMatchObject({ workflowId: WORKFLOW_ID, planId: "plan-b", path: f.planFiles["plan-b"], code: "ENOENT" });
  });

  test("refuses malformed or unterminated plan header declarations", async () => {
    for (const content of [
      planContents("plan-a", "main_worktree_branch: [main]"),
      "---\nplan_id: plan-a\nmain_worktree_branch: main\n# unterminated fence\n",
    ]) {
      const f = await fixture([{ id: "plan-a", content }]);
      const result = await runEntry(f);
      expect(result).toMatchObject({ status: "refused", code: "worktree.main.declaration-malformed", exitCode: 1 });
      expect(result.details).toMatchObject({ workflowId: WORKFLOW_ID, planId: "plan-a", path: f.planFiles["plan-a"], code: "plan-path.identity-mismatch" });
    }
  });

  test("refuses conflicting main_worktree_branch declarations across plan rows", async () => {
    const f = await fixture([
      { id: "plan-a", content: planContents("plan-a", "main_worktree_branch: main") },
      { id: "plan-b", content: planContents("plan-b", "main_worktree_branch: release") },
    ]);
    const result = await runEntry(f);
    expect(result).toMatchObject({ status: "refused", code: "worktree.main.declaration-conflicting", exitCode: 1 });
    expect(result.details).toMatchObject({
      workflowId: WORKFLOW_ID,
      declarations: [
        { planId: "plan-a", branch: "main" },
        { planId: "plan-b", branch: "release" },
      ],
    });
  });

  test("refuses a workflow with no registered plan rows", async () => {
    const f = await fixture([]);
    const result = await runEntry(f);
    expect(result).toMatchObject({ status: "refused", code: "worktree.main.declaration-missing", exitCode: 1 });
    expect(result.details).toMatchObject({ workflowId: WORKFLOW_ID, planId: null, path: null });
  });

  test("refuses an invalid integration lease with a named lease violation", async () => {
    const f = await fixture();
    const store = await openStore({ harnessDir: f.harness }, "write");
    try {
      const meta = store.db.prepare("select authority_epoch from store_meta where id = 1").get() as { authority_epoch: number };
      store.db.prepare("insert or replace into execution_integration_leases(workflow_id, revision, owner_epoch, lease_json) values (?, 1, ?, ?)")
        .run(WORKFLOW_ID, meta.authority_epoch, JSON.stringify({}));
    } finally {
      store.close();
    }
    const result = await runEntry(f);
    if (result.status !== "refused") throw new Error(`expected refused, got ${result.status}`);
    expect(result).toMatchObject({ code: "store.corrupt", exitCode: 1 });
    expect(result.message).toContain("lease.merge-lease.missing-holder");
  });

  test("keeps attached, dirty, head-mismatch, missing and equals-main delivery refusals", async () => {
    const cases: Array<{
      expected: string;
      mutate: (f: Fixture) => Promise<void>;
    }> = [
      {
        expected: "worktree.entry.delivery-branch-attached",
        mutate: async (f) => { git(f.delivery, ["checkout", "-q", "-b", "attached-delivery"]); },
      },
      {
        expected: "worktree.entry.delivery-dirty",
        mutate: async (f) => { writeFileSync(join(f.delivery, "dirty.txt"), "dirty\n"); },
      },
      {
        expected: "worktree.entry.delivery-head-mismatch",
        mutate: async (f) => {
          git(f.repo, ["commit", "-q", "--allow-empty", "-m", "layer"]);
          const layer = execFileSync("git", ["rev-parse", "HEAD"], { cwd: f.repo, encoding: "utf8" }).trim();
          git(f.repo, ["update-ref", "refs/heads/iteration-stack/wf-entry/s1", layer]);
          const store = await openStore({ harnessDir: f.harness }, "write");
          try {
            store.db.prepare("update execution_workflows set state_json = json_set(state_json, '$.delivery', json_object('head_ref', ?)) where workflow_id = ?")
              .run("iteration-stack/wf-entry/s1", WORKFLOW_ID);
          } finally {
            store.close();
          }
        },
      },
      {
        expected: "worktree.entry.delivery-missing",
        mutate: async (f) => {
          const store = await openStore({ harnessDir: f.harness }, "write");
          try {
            store.db.prepare("update execution_workflows set state_json = json_set(state_json, '$.delivery_worktree_path', ?) where workflow_id = ?")
              .run(join(f.root, "no-such-delivery"), WORKFLOW_ID);
          } finally {
            store.close();
          }
        },
      },
      {
        expected: "worktree.entry.delivery-equals-main",
        mutate: async (f) => {
          const store = await openStore({ harnessDir: f.harness }, "write");
          try {
            store.db.prepare("update execution_workflows set state_json = json_set(state_json, '$.delivery_worktree_path', ?) where workflow_id = ?")
              .run(f.repo, WORKFLOW_ID);
          } finally {
            store.close();
          }
        },
      },
    ];
    for (const entry of cases) {
      const f = await fixture();
      await entry.mutate(f);
      const result = await runEntry(f);
      expect(result, entry.expected).toMatchObject({ status: "refused", exitCode: 1 });
      const violations = Array.isArray(result.details?.violations) ? result.details.violations : [];
      expect(violations, entry.expected).toContainEqual(expect.objectContaining({ code: entry.expected }));
    }
  });
});
