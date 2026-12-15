import { afterAll, expect, test } from "bun:test";
import { execFileSync } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { openStore } from "@mstar-harness/engine/kernel";
import { defineGroupMatrix } from "../../test/support/navigation-group-matrix.js";
import { fillHoles, envelope, runCli } from "../../test/support/fixture-navigation.js";
import { PROBES, boundWorkflow, cleanupAll, newFixture, run } from "../../test/support/fixture-matrix.js";

afterAll(() => cleanupAll());

defineGroupMatrix("core producer and classification outcomes", Object.keys(PROBES), PROBES);

function git(cwd: string, ...args: string[]): string {
  return execFileSync("git", args, { cwd, encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] }).trim();
}

test("workflow.close PHASE6 snapshot repair emits real ref/sha argv and nested continuation executes ok", async () => {
  const f = await newFixture();
  const worktree = mkdtempSync(join(tmpdir(), "nav-snapshot-"));
  try {
    const world = await boundWorkflow(f, { status: "Done" });
    const base = git(f.root, "rev-parse", "HEAD");
    const integration = join(worktree, "checkout");
    git(f.root, "worktree", "add", "-q", "--detach", integration);
    writeFileSync(join(integration, "layer.txt"), "layer one\n");
    git(integration, "add", "-A");
    git(integration, "-c", "user.email=fixture@example.test", "-c", "user.name=Fixture", "commit", "-q", "-m", "layer one");
    const accepted = git(integration, "rev-parse", "HEAD");
    const acceptedRef = `iteration-stack/${world.workflow}/s1`;
    git(f.root, "update-ref", `refs/heads/${acceptedRef}`, accepted);
    git(f.root, "-c", "user.email=fixture@example.test", "-c", "user.name=Fixture", "merge", "-q", "--no-ff", "-m", "land layer one", acceptedRef);
    writeFileSync(join(integration, "layer.txt"), "layer two\n");
    git(integration, "add", "-A");
    git(integration, "-c", "user.email=fixture@example.test", "-c", "user.name=Fixture", "commit", "-q", "-m", "layer two");
    const reviewed = git(integration, "rev-parse", "HEAD");
    const reviewedRef = `iteration-stack/${world.workflow}/s2`;
    git(f.root, "update-ref", `refs/heads/${reviewedRef}`, reviewed);
    git(f.root, "-c", "user.email=fixture@example.test", "-c", "user.name=Fixture", "merge", "-q", "--no-ff", "-m", "land layer two", reviewedRef);
    git(integration, "-c", "user.email=fixture@example.test", "-c", "user.name=Fixture", "commit", "-q", "--allow-empty", "-m", "close successor");
    const tip = git(integration, "rev-parse", "HEAD");
    const tipRef = `iteration-stack/${world.workflow}/s3`;
    git(f.root, "update-ref", `refs/heads/${tipRef}`, tip);
    const store = await openStore({ harnessDir: f.harness }, "write");
    try {
      const row = store.db.prepare("select state_json from execution_workflows where workflow_id = ?").get(world.workflow) as { state_json?: string };
      if (typeof row?.state_json !== "string") throw new Error("fixture: workflow state row missing");
      const state = JSON.parse(row.state_json) as Record<string, unknown>;
      state.delivery = { head_ref: tipRef, head_sha: tip, accepted_floor: { head_ref: acceptedRef, head_sha: accepted }, base_sha: base };
      state.delivery_worktree_path = realpathSync(integration);
      store.db.prepare("update execution_workflows set state_json = ? where workflow_id = ?").run(JSON.stringify(state), world.workflow);
    } finally {
      store.close();
    }
    const closed = await run(f, "workflow.close", {
      workflow: world.workflow, reason: "fixture close", harness: f.harness,
    }, { sessionId: "runtime-coordinator" });
    expect(closed).toMatchObject({
      status: "refused",
      code: "coordination.invalid-transition",
      details: { code: "PHASE6_DELIVERY_MERGE_UNPROVEN", snapshot_repair_supported: true },
    });
    expect(closed.next?.[0]).toEqual([
      "mstar", "workflow", "delivery-snapshot", "--workflow", world.workflow,
      "--head-ref", "<ref>", "--head-sha", "<sha>", "--reason", "<text>", "--harness", f.harness,
    ]);
    const repairArgv = fillHoles(closed.next![0]!, f, { "<ref>": reviewedRef, "<sha>": reviewed, "<session-id>": f.sessionId });
    const repaired = envelope(runCli(repairArgv, f.root, f.sessionId).stdout);
    expect(repaired.status, `${repairArgv.join(" ")} -> ${repaired.code}: ${repaired.message}`).toBe("ok");
    expect(repaired.next?.length).toBeGreaterThan(0);
    for (const next of repaired.next!) {
      const nested = fillHoles(next, f, { "<session-id>": f.sessionId, "<plan-id>": f.planId, "<workflow-id>": f.workflowId });
      const nestedResult = envelope(runCli(nested, f.root, f.sessionId).stdout);
      expect(nestedResult.status, `${nested.join(" ")} -> ${nestedResult.code}: ${nestedResult.message}`).toBe("ok");
    }
  } finally {
    rmSync(worktree, { recursive: true, force: true });
  }
}, 120000);


test("workflow.close PHASE6 rewrite recovery emits --accept-rewritten argv and nested continuation executes ok", async () => {
  const f = await newFixture();
  const worktree = mkdtempSync(join(tmpdir(), "nav-rewrite-"));
  try {
    const world = await boundWorkflow(f, { status: "Done" });
    const base = git(f.root, "rev-parse", "HEAD");
    const integration = join(worktree, "checkout");
    git(f.root, "worktree", "add", "-q", "--detach", integration, base);
    const commit = (message: string, text: string): string => {
      writeFileSync(join(integration, "layer.txt"), text);
      git(integration, "add", "-A");
      git(integration, "-c", "user.email=fixture@example.test", "-c", "user.name=Fixture", "commit", "-q", "-m", message);
      return git(integration, "rev-parse", "HEAD");
    };
    const previous = commit("accepted layer", "accepted layer\n");
    const previousRef = `iteration-stack/${world.workflow}/s1`;
    git(f.root, "update-ref", `refs/heads/${previousRef}`, previous);
    git(integration, "reset", "-q", "--hard", base);
    const landed = commit("rewritten layer", "rewritten layer\n");
    const landedRef = `iteration-stack/${world.workflow}/s2`;
    git(f.root, "update-ref", `refs/heads/${landedRef}`, landed);
    git(f.root, "-c", "user.email=fixture@example.test", "-c", "user.name=Fixture", "merge", "-q", "--no-ff", "-m", "land rewritten layer", landedRef);
    const store = await openStore({ harnessDir: f.harness }, "write");
    try {
      const row = store.db.prepare("select state_json from execution_workflows where workflow_id = ?").get(world.workflow) as { state_json?: string };
      if (typeof row?.state_json !== "string") throw new Error("fixture: workflow state row missing");
      const parsed: unknown = JSON.parse(row.state_json);
      if (typeof parsed !== "object" || parsed === null || Array.isArray(parsed)) throw new Error("fixture: workflow state row is not an object");
      const state = Object.fromEntries(Object.entries(parsed));
      state.delivery = {
        head_ref: landedRef,
        head_sha: landed,
        accepted_floor: { head_ref: previousRef, head_sha: previous },
        base_sha: base,
      };
      state.delivery_worktree_path = realpathSync(integration);
      store.db.prepare("update execution_workflows set state_json = ? where workflow_id = ?").run(JSON.stringify(state), world.workflow);
    } finally {
      store.close();
    }
    const closed = await run(f, "workflow.close", {
      workflow: world.workflow, reason: "fixture close", harness: f.harness,
    }, { sessionId: "runtime-coordinator" });
    expect(closed).toMatchObject({
      status: "refused",
      code: "coordination.invalid-transition",
      details: {
        code: "PHASE6_DELIVERY_MERGE_UNPROVEN",
        snapshot_repair_supported: false,
        snapshot_rewrite_supported: true,
      },
    });
    expect(closed.next?.[0]).toEqual([
      "mstar", "workflow", "delivery-snapshot", "--workflow", world.workflow,
      "--head-ref", "<ref>", "--head-sha", "<sha>", "--accept-rewritten", "--reason", "<text>", "--harness", f.harness,
    ]);
    const rewriteArgv = fillHoles(closed.next![0]!, f, { "<ref>": landedRef, "<sha>": landed, "<session-id>": f.sessionId });
    const recovered = envelope(runCli(rewriteArgv, f.root, f.sessionId).stdout);
    expect(recovered.status, `${rewriteArgv.join(" ")} -> ${recovered.code}: ${recovered.message}`).toBe("ok");
    expect(recovered.next?.length).toBeGreaterThan(0);
    for (const next of recovered.next!) {
      const nested = fillHoles(next, f, { "<session-id>": f.sessionId, "<plan-id>": f.planId, "<workflow-id>": f.workflowId });
      const nestedResult = envelope(runCli(nested, f.root, f.sessionId).stdout);
      expect(nestedResult.status, `${nested.join(" ")} -> ${nestedResult.code}: ${nestedResult.message}`).toBe("ok");
    }
  } finally {
    rmSync(worktree, { recursive: true, force: true });
  }
}, 120000);

test("fillHoles derives ref/sha and migration manifest from real fixture facts", async () => {
  const f = await newFixture();
  const filled = fillHoles([
    "mstar", "workflow", "delivery-snapshot", "--workflow", f.workflowId,
    "--head-ref", "<ref>", "--head-sha", "<sha>", "--reason", "<text>",
    "--harness", "<harness>", "--manifest", "<absolute-manifest.json>",
  ], f, {});
  const ref = filled[filled.indexOf("--head-ref") + 1]!;
  const sha = filled[filled.indexOf("--head-sha") + 1]!;
  expect(git(f.root, "rev-parse", `refs/heads/${ref}`)).toBe(sha);
  const manifest = filled[filled.indexOf("--manifest") + 1]!;
  expect(existsSync(manifest)).toBe(true);
  expect(JSON.parse(readFileSync(manifest, "utf8"))).toMatchObject({ controlRoot: f.harness });
}, 60000);
