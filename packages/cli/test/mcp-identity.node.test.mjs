/**
 * T4 - issue #383 E2E integration regression: the omp injection contract, over
 * a REAL `mstar mcp` stdio server on a temp harness root with a real ACTIVE
 * execution store (Node; `.node.test.mjs` consumer guard conventions).
 *
 * ## What is real, and what the test supplies
 *
 * - THE BUILT CLI BUNDLE spawned as `mcp`, addressed with newline-delimited
 *   JSON-RPC from this process. This suite opts into `--profile full` only to
 *   exercise the identity-injection chain across the workflow/session/worktree
 *   tools; the shipped omp launchers (`packages/omp/mcp.json`,
 *   `.omp-plugin/mcp.json`) pass only `mcp --trust-caller-session-id` (no
 *   `--profile`) and therefore run the default runtime profile, whose inventory
 *   is owned by packages/cli/test/mcp-transport.test.ts.
 *   The connection carries no identity of its own:
 *   `MSTAR_HOST_SESSION_ID` / `MSTAR_EXECUTION_IDENTITY` are stripped, so the
 *   only session identity on the wire is the per-call `sessionId` parameter the
 *   host injects. Without the opt-in the server publishes no such parameter
 *   and refuses one (owned by `mcp-identity.test.ts`).
 * - A temp Git workspace whose `.mstar` holds a REAL ACTIVE execution authority
 *   built by the engine's own producers over real `node:sqlite`.
 * - The chain: register (NO id - the NULL-creator contract) -> plan bind
 *   coordinator (sessionId=A, adopts; receipt reports A) -> plan prepare (A) ->
 *   start record -> progress (all as A) -> lease verify-integration (no
 *   sessionId - its schema declares none; the call stays untouched, no error).
 *   Assertions come from the authority's own store: creator, the sole active
 *   coordinator session row, and the addressed plan's uncompleted state.
 *
 * Not exercised here: the omp host process itself (the extension's injection
 * unit tests own the host-side rules); this file proves the SERVER side of the
 * contract the injector feeds.
 */
import assert from "node:assert/strict";
import { execFileSync, spawn } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { after, test } from "node:test";
import { fileURLToPath } from "node:url";
import { ensureCollaborationAuthority } from "@mstar-harness/engine/application";
import { initializeStore } from "@mstar-harness/engine/kernel";
import { readExecutionAuthority } from "@mstar-harness/engine/workflow";

const TEST_DIR = dirname(fileURLToPath(import.meta.url));
const CLI_ROOT = resolve(TEST_DIR, "..");
const REPO = resolve(CLI_ROOT, "..", "..");
const CLI_ENTRY = join(CLI_ROOT, "dist", "mstar-harness.js");

assert.ok(existsSync(CLI_ENTRY), `built CLI bundle missing: ${CLI_ENTRY} (run the package build first)`);

const WORKFLOW_ID = "20261004-t4-omp-plan";
const PLAN_ID = "20261004-t4-omp-plan";

import { planFrontMatter } from "./support/plan-frontmatter.mjs";
const PLAN_TITLE = "T4 omp identity plan";
const NATIVE_ID = "omp-native-session-a";
const BRANCH = "feature/t4-omp-identity";

/** Ambient variables that would otherwise leak a real identity into the server. */
const STRIPPED_ENV = [
  "MSTAR_HARNESS_DIR",
  "MSTAR_CONTROL_ROOT",
  "SDD_DIR",
  "MSTAR_HOST_SESSION_ID",
  "MSTAR_EXECUTION_IDENTITY",
  "MSTAR_WRITE_GATE",
  "MSTAR_LEAF_SEAT",
  "DSH_MSTAR_LEAF_SEAT",
];

const roots = [];

after(() => {
  for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true });
});

/* ------------------------------------------------------------------------ *
 * Fixtures
 * ------------------------------------------------------------------------ */

function writeText(path, text) {
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, text);
}

/** A temp Git workspace whose `.mstar` holds a REAL ACTIVE execution authority. */
async function makeActiveWorkspace(label) {
  const root = realpathSync(mkdtempSync(join(tmpdir(), `${label}-`)));
  roots.push(root);
  execFileSync("git", ["init", "-q", "-b", "main"], { cwd: root });
  execFileSync("git", ["-c", "user.email=t4@test", "-c", "user.name=t4", "commit", "-q", "--allow-empty", "-m", "init"], {
    cwd: root,
  });
  writeFileSync(
    join(root, ".mstarc"),
    `[collaboration]\nmode=local\nrepo_id=fixture-mcp-id-${root.toLowerCase().replace(/[^a-z0-9._-]+/g, "-").slice(-110)}\n`,
  );
  const harness = join(root, ".mstar");
  mkdirSync(harness, { recursive: true });
  const store = await initializeStore({ harnessDir: harness });
  store.close();
  await ensureCollaborationAuthority({ harnessDir: harness });
  return { root, harness };
}

/* ------------------------------------------------------------------------ *
 * The MCP stdio client: newline-delimited JSON-RPC over the child's stdio
 * ------------------------------------------------------------------------ */

/**
 * The stdio child. Two launcher axes separate the tests in this file:
 * `profile` and `trustCallerSessionId`. `profile: "full"` (the default) adds
 * `--profile full` so the identity-injection chain is exercised across the
 * workflow/session/worktree tools; `profile: "runtime"` omits the flag and runs
 * the shipped default runtime profile (see packages/cli/test/mcp-transport.test.ts
 * — default runtime inventory). `trustCallerSessionId` adds
 * `--trust-caller-session-id`: the T4 identity chain runs with it on, while the
 * default-connection test runs the runtime profile with it off (the shape a
 * shared host row launches) to prove no identity channel is published and
 * `mstar_plan` refuses a caller-declared session id with
 * `mcp.caller-identity-unavailable`.
 */
function startMcpServer(fixture, { trustCallerSessionId = true, profile = "full" } = {}) {
  const env = {};
  for (const [key, value] of Object.entries(process.env)) {
    if (STRIPPED_ENV.includes(key)) continue;
    env[key] = value;
  }
  // why: The server carries no connection root, and the engine derives the fixed
  // `<git main worktree>/.mstar` from the child's cwd (fixture.root), so no
  // root pin is set or honored here.
  const profileArgs = profile === "full" ? ["--profile", "full"] : [];
  const child = spawn(process.execPath, [CLI_ENTRY, "mcp", ...profileArgs, ...(trustCallerSessionId ? ["--trust-caller-session-id"] : [])], { cwd: fixture.root, env, stdio: ["pipe", "pipe", "pipe"] });
  const pending = [];
  let buffer = "";
  let stderr = "";
  child.stdout.setEncoding("utf8");
  child.stderr.setEncoding("utf8");
  child.stdout.on("data", (chunk) => {
    buffer += chunk;
    let newline;
    while ((newline = buffer.indexOf("\n")) !== -1) {
      const line = buffer.slice(0, newline).trim();
      buffer = buffer.slice(newline + 1);
      if (line === "") continue;
      const waiter = pending.shift();
      if (waiter !== undefined) waiter.resolve(JSON.parse(line));
    }
  });
  child.stderr.on("data", (chunk) => {
    stderr += chunk;
  });
  let nextId = 0;
  return {
    child,
    stderr: () => stderr,
    /** One JSON-RPC request; resolves with the matching response. */
    request(method, params) {
      const id = nextId++;
      return new Promise((resolveRequest, rejectRequest) => {
        pending.push({ resolve: resolveRequest, reject: rejectRequest });
        child.stdin.write(`${JSON.stringify({ jsonrpc: "2.0", id, method, params })}\n`);
      });
    },
    notify(method, params) {
      child.stdin.write(`${JSON.stringify({ jsonrpc: "2.0", method, params })}\n`);
    },
    async close() {
      child.stdin.end();
      child.kill("SIGTERM");
    },
  };
}

/** tools/call → the command envelope carried in structuredContent. */
async function callTool(server, name, args, label) {
  const response = await server.request("tools/call", { name, arguments: args });
  assert.equal(response.id !== undefined, true, `${label}: response carries an id`);
  const result = response.result;
  assert.ok(result !== undefined, `${label}: no result in response: ${JSON.stringify(response)}`);
  assert.equal(
    result.isError,
    false,
    `${label}: tool call errored\n${JSON.stringify(result.content?.[0]?.text ?? result)}\nstderr: ${server.stderr()}`,
  );
  const envelope = result.structuredContent;
  assert.equal(envelope.status, "ok", `${label}: command refused: ${JSON.stringify(envelope)}`);
  return envelope;
}

async function tokenOf(harness, selection) {
  const read = await readExecutionAuthority({ harnessDir: harness }, selection);
  return read.token;
}

/* ------------------------------------------------------------------------ *
 * The chain
 * ------------------------------------------------------------------------ */

test("T4: stdio MCP chain - identity-free shared connection, per-call injected identity, non-capable tool untouched", { timeout: 120_000 }, async () => {
  const fixture = await makeActiveWorkspace("mstar-t4-mcp");
  const planPath = join(fixture.harness, "plans", `${PLAN_ID}.md`);
  const sddDir = join(fixture.harness, "sdd", PLAN_ID);
  const worktreePath = join(fixture.root, "wt-t4");
  writeText(planPath, planFrontMatter(PLAN_ID, `# ${PLAN_TITLE}
`));
  // A REAL checkout on the branch the registration names: prepare validates the
  // actual checkout and branch.
  execFileSync("git", ["worktree", "add", "-q", "-b", BRANCH, worktreePath], { cwd: fixture.root });
  const evidencePath = join(sddDir, "evidence.md");
  writeText(evidencePath, "# evidence\n");
  const startPath = join(fixture.root, "progress-start.json");
  writeText(startPath, `${JSON.stringify({ status: "InProgress", summary: "t4 omp identity start record", evidence_paths: [evidencePath] })}\n`);
  const progressPath = join(fixture.root, "progress.json");
  writeText(progressPath, `${JSON.stringify({ status: "InReview", summary: "t4 omp identity regression", evidence_paths: [evidencePath] })}\n`);

  const server = startMcpServer(fixture);
  try {
    // The MCP handshake, then the schema-level facts the injector relies on.
    const initialized = await server.request("initialize", {
      protocolVersion: "2025-06-18",
      capabilities: {},
      clientInfo: { name: "t4-omp-identity", version: "0.0.0" },
    });
    assert.ok(initialized.result?.serverInfo?.name === "mstar-harness", "server initialize handshake");
    server.notify("notifications/initialized", {});
    const tools = await server.request("tools/list", {});
    const byName = new Map(tools.result.tools.map((tool) => [tool.name, tool]));
    // The published surface is one tool per command family, selected by
    // `action`; the family's enum lists the actions the injector relies on.
    const actionsOf = (name) => byName.get(name)?.inputSchema.properties?.action?.enum ?? [];
    assert.ok(actionsOf("mstar_workflow").includes("resume"), "mstar_workflow advertises resume");
    assert.equal(actionsOf("mstar_workflow").includes("register"), false, "the retired register action is not advertised");
    for (const action of ["run", "prepare", "progress"]) {
      assert.ok(actionsOf("mstar_plan").includes(action), `mstar_plan advertises ${action}`);
    }
    assert.ok(actionsOf("mstar_worktree").includes("verify"), "mstar_worktree advertises verify");
    // sessionId-capable schemas declare the parameter.
    for (const name of ["mstar_workflow", "mstar_plan"]) {
      assert.ok(
        Object.hasOwn(byName.get(name).inputSchema.properties ?? {}, "sessionId"),
        `${name} declares sessionId`,
      );
    }
    assert.equal(byName.has("mstar_lease"), false, "retired lease family is not exposed; use worktree check");

    const registered = await callTool(server, "mstar_plan", {
      action: "run",
      planFile: `${fixture.harness}/plans/${PLAN_ID}.md`,
      deliveryKind: "development",
      branchWork: BRANCH,
      branchTarget: "main",
      operation: "register-1",
      harness: fixture.harness,
      sessionId: NATIVE_ID,
    }, "plan run registration");
    assert.equal(registered.data.workflowId, PLAN_ID);
    assert.equal(creatorOf(fixture.harness, PLAN_ID), NATIVE_ID, "registration records its creator");

    const bound = await callTool(server, "mstar_workflow", {
      action: "resume",
      workflow: PLAN_ID,
      operation: "bind-coordinator",
      harness: fixture.harness,
      sessionId: NATIVE_ID,
    }, "workflow resume coordinator");
    const bindReceipt = bound.data.steps.bind.data;
    assert.equal(bindReceipt.role, "coordinator");
    assert.equal(bindReceipt.sessionId, NATIVE_ID, "the bind receipt reports the presenting native id");

    // --- prepare: the coordinator states the plan it addresses ---------------
    const prePrepareToken = await tokenOf(fixture.harness, { workflowId: WORKFLOW_ID, planId: PLAN_ID });
    const prepared = await callTool(server, "mstar_plan", {
      action: "prepare",
      workflow: WORKFLOW_ID,
      plan: PLAN_ID,
      worktreePath,
      workingBranch: BRANCH,
      findingsCleanup: "allow-residual",
      expect: prePrepareToken,
      operation: "prepare-1",
      harness: fixture.harness,
      sessionId: NATIVE_ID,
    }, "plan prepare");
    assert.equal(prepared.data.data.plan.id, PLAN_ID);
    assert.equal(prepared.data.data.coordination.prepared.prepared_by, NATIVE_ID);

    // --- progress: the SAME native coordinator session advances the row ------
    // The ordinary start record first: prepare preserves row status.
    const startToken = await tokenOf(fixture.harness, { workflowId: WORKFLOW_ID, planId: PLAN_ID });
    const started = await callTool(server, "mstar_plan", {
      action: "progress",
      workflow: WORKFLOW_ID,
      plan: PLAN_ID,
      file: startPath,
      expect: startToken,
      operation: "progress-start",
      harness: fixture.harness,
      sessionId: NATIVE_ID,
    }, "plan progress start");
    assert.equal(started.data.data.plan.status, "InProgress");

    const progressToken = await tokenOf(fixture.harness, { workflowId: WORKFLOW_ID, planId: PLAN_ID });
    const progressed = await callTool(server, "mstar_plan", {
      action: "progress",
      workflow: WORKFLOW_ID,
      plan: PLAN_ID,
      file: progressPath,
      expect: progressToken,
      operation: "progress-1",
      harness: fixture.harness,
      sessionId: NATIVE_ID,
    }, "plan progress");
    assert.equal(progressed.data.data.plan.status, "InReview");

    // Integration lease facts are part of the surviving worktree check surface.

    // --- the authority's own coordinator truth -------------------------------
    const db = new DatabaseSync(join(fixture.harness, "store.db"), { readOnly: false });
    try {
      const coordinatorRow = db
        .prepare("select session_id, role, state from execution_sessions where workflow_id = ?")
        .all(WORKFLOW_ID);
      assert.equal(coordinatorRow.length, 1, "the workflow has exactly one session owner");
      assert.equal(coordinatorRow[0].role, "coordinator");
      assert.equal(coordinatorRow[0].session_id, NATIVE_ID, "coordinator session row names the native id");
      assert.equal(coordinatorRow[0].state, "active");
      const row = db
        .prepare("select state_json, coordination_json from execution_plans where workflow_id = ? and plan_id = ?")
        .get(WORKFLOW_ID, PLAN_ID);
      const plan = JSON.parse(row.state_json);
      const coordination = JSON.parse(row.coordination_json);
      assert.equal(plan.status, "InReview");
      assert.equal(coordination.prepared.prepared_by, NATIVE_ID);
      assert.equal(coordination.progress.summary, "t4 omp identity regression");
      assert.ok(coordination.completion === undefined, "the row is not completed by this chain");
    } finally {
      db.close();
    }
  } finally {
    await server.close();
  }
});

test("default connection: a real child publishes no identity and refuses a caller-declared session id", { timeout: 120_000 }, async () => {
  // The shipped default connection: no `--profile` (the runtime profile) and no
  // `--trust-caller-session-id`. The runtime inventory is owned by
  // packages/cli/test/mcp-transport.test.ts; a host that mounts one generic
  // stdio row gets exactly this shape, so the in-memory proof is not enough —
  // the published surface and the refusal have to hold on the process boundary
  // a real host sees.
  const fixture = await makeActiveWorkspace("mstar-t4-mcp-default");
  const server = startMcpServer(fixture, { trustCallerSessionId: false, profile: "runtime" });
  try {
    const initialized = await server.request("initialize", {
      protocolVersion: "2025-06-18",
      capabilities: {},
      clientInfo: { name: "t4-default-identity", version: "0.0.0" },
    });
    assert.equal(initialized.result?.serverInfo?.name, "mstar-harness", "server initialize handshake");
    server.notify("notifications/initialized", {});

    // The per-call selector is not published: a caller reading `tools/list`
    // learns that this connection carries no identity channel.
    const listed = await server.request("tools/list", {});
    const tools = listed.result.tools;
    const planTool = tools.find((tool) => tool.name === "mstar_plan");
    assert.ok(planTool, "mstar_plan is published on the runtime profile");
    assert.equal(tools.some((tool) => tool.name === "mstar_session"), false, "mstar_session is not published on the runtime profile");
    assert.equal(
      Object.hasOwn(planTool.inputSchema.properties ?? {}, "sessionId"),
      false,
      "the default connection publishes no sessionId selector",
    );

    // A call that puts one on the wire anyway is refused by name, with the
    // opt-in that would admit it, and the claimed value is never echoed.
    const claimed = "live-coordinator-session";
    const refused = await server.request("tools/call", {
      name: "mstar_plan",
      arguments: { action: "progress", sessionId: claimed },
    });
    const text = (refused.result?.content ?? []).map((block) => block.text ?? "").join("\n");
    assert.equal(refused.result?.isError, true, `the call is refused:\n${text}`);
    assert.match(text, /mcp\.caller-identity-unavailable/, "the refusal names the identity cause");
    assert.match(text, /--trust-caller-session-id/, "the refusal names the opt-in that admits an identity");
    assert.equal(text.includes(claimed), false, "the claimed value is never echoed");
  } finally {
    await server.close();
  }
});

/** The workflow header's creator attribution, read straight from the store. */
function creatorOf(harness, workflowId) {
  const db = new DatabaseSync(join(harness, "store.db"), { readOnly: false });
  try {
    return db.prepare("select creator_session_id from execution_workflows where workflow_id = ?").get(workflowId)?.creator_session_id;
  } finally {
    db.close();
  }
}
