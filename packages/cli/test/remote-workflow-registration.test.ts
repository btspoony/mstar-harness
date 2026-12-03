/**
 * Built-CLI proof for remote workflow registration: the execution-only path
 * commits the local workflow with exit 0 and an empty provider outbox, and it
 * keeps working when the collaboration cache disappears after execution-store
 * initialization.
 * see docs/specs/architecture/collaboration-authority.md
 */
import { mkdirSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { afterEach, describe, expect, test } from "bun:test";
import { REMOTE_PROJECT, RemoteCollaborationFixture, type RemoteSandbox } from "./support/remote-collaboration-fixture";

const WORKFLOW_ID = "wf-remote-registration";
const PLAN_ID = "20261202-remote-registration";
const PLAN_TITLE = "Remote registration";

function writePlan(sandbox: RemoteSandbox): string {
  const relative = `plans/${PLAN_ID}.md`;
  const file = join(sandbox.harness, relative);
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(
    file,
    [
      "---",
      `plan_id: ${PLAN_ID}`,
      "execution: sdd",
      `working_branch: feature/${WORKFLOW_ID}`,
      "main_worktree_branch: main",
      "delivery_kind: development",
      "status: InProgress",
      "---",
      "",
      `# ${PLAN_TITLE}`,
      "",
    ].join("\n"),
  );
  return relative;
}

function registerArgs(file: string, sandbox: RemoteSandbox, operation: string): string[] {
  return [
    "workflow",
    "register",
    "--workflow",
    WORKFLOW_ID,
    "--plan-id",
    PLAN_ID,
    "--plan-title",
    PLAN_TITLE,
    "--plan-file",
    file,
    "--delivery-kind",
    "development",
    "--project",
    REMOTE_PROJECT.localProjectId,
    "--branch-base",
    "main",
    "--branch-work",
    `feature/${WORKFLOW_ID}`,
    "--branch-target",
    "main",
    "--operation",
    operation,
    "--harness",
    sandbox.harness,
  ];
}

function rowCount(sandbox: RemoteSandbox, sql: string): number {
  const db = new DatabaseSync(join(sandbox.harness, "store.db"));
  try {
    const row = db.prepare(sql).get();
    return row !== null && typeof row === "object" && "n" in row && typeof row.n === "number" ? row.n : -1;
  } finally {
    db.close();
  }
}

function outboxRows(fixture: RemoteCollaborationFixture, sandbox: RemoteSandbox): number {
  const db = new DatabaseSync(fixture.cachePath(sandbox));
  try {
    const row = db.prepare("select count(*) as n from remote_outbox").get();
    return row !== null && typeof row === "object" && "n" in row && typeof row.n === "number" ? row.n : -1;
  } finally {
    db.close();
  }
}

describe("built CLI remote workflow registration", () => {
  const hosts: RemoteCollaborationFixture[] = [];

  function host(name: string): RemoteCollaborationFixture {
    const created = new RemoteCollaborationFixture(name);
    hosts.push(created);
    return created;
  }

  afterEach(() => {
    for (const created of hosts.splice(0)) created.dispose();
  });

  function initializedSandbox(fixture: RemoteCollaborationFixture): RemoteSandbox {
    fixture.publish(1);
    const sandbox = fixture.sandbox("register");
    expect(sandbox.bind(fixture.verify()).exitCode).toBe(0);
    expect(sandbox.init().exitCode).toBe(0);
    return sandbox;
  }

  test("registers a remote workflow with exit 0 and an empty outbox", () => {
    const fixture = host("remote-workflow-registration");
    const sandbox = initializedSandbox(fixture);
    const file = writePlan(sandbox);

    const result = sandbox.runJson(registerArgs(file, sandbox, "op-remote-workflow"));
    expect(result.exitCode, result.result.stderr).toBe(0);
    // The receipt names the operation and its workflow: a registration records
    // execution rows only, so there is no catalog revision or binding to report.
    expect(result.data).toEqual({ operationId: "op-remote-workflow", workflowId: WORKFLOW_ID });
    expect(rowCount(sandbox, "select count(*) as n from execution_workflows")).toBe(1);
    expect(rowCount(sandbox, "select count(*) as n from execution_collaboration_intents")).toBe(0);
    expect(rowCount(sandbox, "select count(*) as n from execution_plans")).toBe(1);
    expect(outboxRows(fixture, sandbox)).toBe(0);
  });

  test("does not read the collaboration database after execution-store initialization", () => {
    const fixture = host("remote-workflow-registration-offline");
    const sandbox = initializedSandbox(fixture);
    const file = writePlan(sandbox);
    rmSync(fixture.cachePath(sandbox));

    const first = sandbox.runJson(registerArgs(file, sandbox, "op-remote-workflow-offline"));
    expect(first.exitCode, first.result.stderr).toBe(0);
    expect(first.data).toMatchObject({ workflowId: WORKFLOW_ID });
    expect(rowCount(sandbox, "select count(*) as n from execution_workflows")).toBe(1);

    const replay = sandbox.runJson(registerArgs(file, sandbox, "op-remote-workflow-offline"));
    expect(replay.exitCode, replay.result.stderr).toBe(0);
    expect(replay.data).toEqual(first.data);
    expect(rowCount(sandbox, "select count(*) as n from execution_workflows")).toBe(1);
  });
});
