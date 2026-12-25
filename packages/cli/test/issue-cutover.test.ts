import { afterEach, describe, expect, test } from "bun:test";
import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readdirSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { encodeExecutionSessionRef, readExecutionAuthority } from "@mstar-harness/engine/workflow";
import { ensureCollaborationAuthority } from "@mstar-harness/engine/application";
import { initializeCollaborationStore, initializeStore, resolveCollaborationLocation, type ExecutionSessionRef } from "@mstar-harness/engine/kernel";
import { CLI_ROOT, cliEnv, runCli as spawnCli, writeFixtureRepoId, type RunResult } from "./harness";
import { FIXTURE_ISSUE_ID, REMOTE_PROJECT, RemoteCollaborationFixture } from "./support/remote-collaboration-fixture";

const WORKFLOW_ID = "wf-issues";
const PLAN_ID = "plan-issues";
const PROJECT_ID = "proj-issues";
const roots: string[] = [];

afterEach(() => {
  for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true });
});

const runCli = (args: string[], cwd: string, env: Record<string, string> = {}): RunResult =>
  spawnCli(args.filter((arg) => arg !== "--json"), { cwd, env });

function jsonOf(result: RunResult): Record<string, unknown> {
  const envelope = JSON.parse(result.stdout) as Record<string, unknown>;
  const output = { ...envelope, ok: envelope.status === "ok" };
  let data = envelope.data;
  while (data !== null && typeof data === "object" && !Array.isArray(data)) {
    const record = data as Record<string, unknown>;
    Object.assign(output, record);
    for (const key of ["session", "details", "view"] as const) {
      const nested = record[key];
      if (nested !== null && typeof nested === "object" && !Array.isArray(nested)) Object.assign(output, nested);
    }
    data = record.data;
  }
  if (envelope.details !== null && typeof envelope.details === "object" && !Array.isArray(envelope.details)) Object.assign(output, envelope.details);
  return output;
}

const writeText = (filePath: string, text: string) => {
  mkdirSync(dirname(filePath), { recursive: true });
  writeFileSync(filePath, text, "utf8");
};
const writeJson = (filePath: string, value: unknown) => writeText(filePath, `${JSON.stringify(value, null, 2)}\n`);
const planRow = () => ({ id: PLAN_ID, title: `Plan ${PLAN_ID}`, file: `plans/${PLAN_ID}.md`, status: "Todo", metadata: { project_id: PROJECT_ID } });
const issueEntryOf = (overrides: Record<string, unknown> = {}) => ({
  title: "Stale rollup after the cutover", kind: "bug", severity: "high", impact: "an acceptance is not met",
  acceptance: "the finding is fixed and verified", sourceIdentity: "issue-cutover/stale-rollup",
  rootCauseKey: "cutover-root-cause", acceptanceKey: "cutover-acceptance", occurrenceKey: "cutover-occ-1",
  sourceKind: "qc", location: "packages/cli/src/index.ts", observedBehavior: "observed by the cutover fixture",
  evidence: ["fixture evidence"], discoveredAt: "2026-09-18T00:00:00Z", ...overrides,
});

interface Fixture {
  root: string;
  harness: string;
  registerPath: string;
  coordinatorRef: string;
  coordinatorSessionId: string;
}

async function makeLocalIssueHarness(): Promise<{ root: string; harness: string }> {
  const root = realpathSync(mkdtempSync(join(tmpdir(), "mstar-issue-local-")));
  roots.push(root);
  execFileSync("git", ["init", "-q", "-b", "main"], { cwd: root });
  writeFixtureRepoId(root);
  const harness = join(root, ".mstar");
  mkdirSync(harness, { recursive: true });
  await initializeStore({ harnessDir: harness }).then((h) => h.close());
  await ensureCollaborationAuthority({ harnessDir: harness });
  return { root, harness };
}

function initializeFixtureStore(harness: string, cwd: string): void {
  const kernelEntry = join(CLI_ROOT, "../engine/src/kernel/index.ts");
  const workflowEntry = join(CLI_ROOT, "../engine/src/domains/workflow/index.ts");
  const applicationEntry = join(CLI_ROOT, "../engine/src/application/index.ts");
  const script = `import { initializeStore } from ${JSON.stringify(kernelEntry)};
import { createExecutionWorkflow, readExecutionAuthority } from ${JSON.stringify(workflowEntry)};
import { ensureCollaborationAuthority } from ${JSON.stringify(applicationEntry)};
const context = { harnessDir: ${JSON.stringify(harness)} };
(await initializeStore(context)).close();
await ensureCollaborationAuthority(context);
const initialized = await readExecutionAuthority(context);
const caller = { sessionId: "fixture-coordinator", role: "coordinator", workflowId: ${JSON.stringify(WORKFLOW_ID)}, planId: null };
await createExecutionWorkflow({ harnessDir: ${JSON.stringify(harness)}, caller }, {
  entry: { id: ${JSON.stringify(WORKFLOW_ID)}, type: "plan", started_at: "2026-09-18T00:00:00Z", dir: ${JSON.stringify(`workflows/${WORKFLOW_ID}`)} },
  snapshot: { schema_version: 1, id: ${JSON.stringify(WORKFLOW_ID)}, type: "plan", status: "running", started_at: "2026-09-18T00:00:00Z", updated_at: "2026-09-18T00:00:00Z", plans: [${JSON.stringify(planRow())}], delivery_kind: "development", branch: { work: "feature/plan-issues", target: "main" } },
  expected: initialized.token, operationId: "create-issues-workflow",
});`;
  const result = Bun.spawnSync([process.execPath, "-e", script], { cwd, env: cliEnv(), stdout: "pipe", stderr: "pipe" });
  if (result.exitCode !== 0) throw new Error(`fixture store initialization failed: ${result.stdout.toString()}${result.stderr.toString()}`);
}

async function makeFixture(): Promise<Fixture> {
  const root = realpathSync(mkdtempSync(join(tmpdir(), "mstar-issue-cutover-")));
  roots.push(root);
  execFileSync("git", ["init", "-q", "-b", "main"], { cwd: root });
  writeFixtureRepoId(root);
  execFileSync("git", ["-c", "user.email=t@t", "-c", "user.name=t", "commit", "-q", "--allow-empty", "-m", "init"], { cwd: root });
  const harness = join(root, ".mstar");
  const registerPath = join(harness, "projects", PROJECT_ID, "residuals.json");
  const worktreePath = join(root, "wt-issues");
  writeText(join(harness, "plans", `${PLAN_ID}.md`), "# plan issues\n");
  writeText(join(harness, "sdd", PLAN_ID, "evidence.md"), "# evidence\n");
  execFileSync("git", ["worktree", "add", "-q", "-b", "feature/plan-issues", worktreePath], { cwd: root });
  initializeFixtureStore(harness, root);
  writeJson(join(harness, "workflows", WORKFLOW_ID, "snapshot.json"), { schema_version: 1, id: WORKFLOW_ID, type: "plan", status: "running", started_at: "2026-09-18T00:00:00Z", updated_at: "2026-09-18T00:00:00Z", plans: [planRow()], delivery_kind: "development", branch: { work: "feature/plan-issues", target: "main" } });

  const coordinatorSessionId = "fixture-coordinator";
  const bound = runCli(["workflow", "resume", "--workflow", WORKFLOW_ID, "--operation", "bind-coordinator", "--session-id", coordinatorSessionId, "--harness", harness], root);
  expect(bound).toMatchObject({ exitCode: 0 });
  const coordinatorRef = encodeExecutionSessionRef((jsonOf(bound).data as { steps: { bind: { data: unknown } } }).steps.bind.data as ExecutionSessionRef);
  const prepareToken = (await readExecutionAuthority({ harnessDir: harness }, { workflowId: WORKFLOW_ID, planId: PLAN_ID })).token;
  const prepared = runCli(["plan", "prepare", "--session-ref", coordinatorRef, "--plan", PLAN_ID, "--worktree-path", worktreePath, "--working-branch", "feature/plan-issues", "--expect", prepareToken, "--operation", "prepare-issues", "--session-id", coordinatorSessionId, "--harness", harness], root);
  if (prepared.exitCode !== 0) throw new Error(`active prepare failed: ${prepared.stdout}${prepared.stderr}`);
  return { root, harness, registerPath, coordinatorRef, coordinatorSessionId };
}

function listedIssues(fixture: { root: string; harness: string }, extraArgs: string[] = []): Array<Record<string, unknown>> {
  const result = runCli(["issue", "list", "--harness", fixture.harness, "--json", ...extraArgs], fixture.root);
  expect(result.exitCode).toBe(0);
  const items = (jsonOf(result).data as { items?: unknown } | undefined)?.items;
  if (!Array.isArray(items)) throw new Error(`issue list returned no items: ${result.stdout}`);
  return items.filter((item): item is Record<string, unknown> => typeof item === "object" && item !== null && !Array.isArray(item));
}

const expectNoRegister = (fixture: { harness: string; registerPath: string }) => {
  expect(existsSync(fixture.registerPath)).toBe(false);
  expect(existsSync(join(fixture.harness, "projects"))).toBe(false);
};

describe("mstar plan issue-add|issue-close — DB-only scoped findings (G2b)", () => {
  test("captures into the issue store, links the plan, closes under CAS, and leaves no register", async () => {
    const fixture = await makeFixture();
    const entriesPath = join(fixture.root, "entries.json");
    writeJson(entriesPath, [issueEntryOf()]);
    const added = runCli(["plan", "issue-add", "--session-ref", fixture.coordinatorRef, "--plan", PLAN_ID, "--file", entriesPath, "--session-ref", fixture.coordinatorRef, "--operation", "issue-add-1", "--session-id", fixture.coordinatorSessionId, "--harness", fixture.harness], fixture.root);
    expect(added.exitCode, added.stdout).toBe(0);
    expect(jsonOf(added).status).toBe("ok");

    const open = listedIssues(fixture);
    expect(open).toHaveLength(1);
    const issueId = String(open[0]!.id);
    const evidencePath = join(fixture.root, "evidence.json");
    writeJson(evidencePath, { reason: "fixed by the reviewer round", references: ["packages/cli/src/index.ts"], alignmentRef: "QA gate acceptance 2026-09-19" });
    const closed = runCli(["plan", "issue-close", "--session-ref", fixture.coordinatorRef, "--plan", PLAN_ID, "--issue", issueId, "--disposition", "resolved", "--file", evidencePath, "--expect-issue", String(open[0]!.revision), "--session-ref", fixture.coordinatorRef, "--operation", "issue-close-1", "--session-id", fixture.coordinatorSessionId, "--harness", fixture.harness], fixture.root);
    expect(closed.exitCode, closed.stdout).toBe(0);
    expect(jsonOf(closed).status).toBe("ok");

    expect(listedIssues(fixture)).toHaveLength(0);
    expect(listedIssues(fixture, ["--disposition", "resolved"])).toHaveLength(1);
    expect(jsonOf(runCli(["issue", "tech-debt", "--harness", fixture.harness], fixture.root)).total_open).toBe(0);
    const released = runCli(["plan", "findings-cleanup", PLAN_ID, "--harness", fixture.harness, "--mode", "zero-residual"], fixture.root);
    expect(released.exitCode, released.stdout).toBe(0);
    expect(jsonOf(released).data).toMatchObject({ planId: PLAN_ID, violations: [] });
    expectNoRegister(fixture);
    expect(readdirSync(fixture.harness, { recursive: true }).map(String).filter((entry) => entry.endsWith("residuals.json"))).toEqual([]);
  }, 30_000);
});

describe("mstar issue — the retired commands refuse with the migration path (G2b)", () => {
  test("retired status and persist commands refuse with exit 2 and write no register", async () => {
    const { root, harness } = await makeLocalIssueHarness();
    const registerPath = join(harness, "projects", PROJECT_ID, "residuals.json");
    const payloadPath = join(root, "register.json");
    writeJson(payloadPath, { entries: {} });

    for (const verb of ["backlog-register", "backlog-close", "archive-residuals"]) {
      const refused = runCli(["status", verb], root);
      expect(`${verb} -> ${refused.exitCode}`).toBe(`${verb} -> 2`);
      expect(jsonOf(refused)).toMatchObject({ code: "command.invalid-input", message: expect.stringContaining(`unknown command '${verb}'`) });
    }
    for (const argv of [
      ["persist", "write", "residuals", "--key", PROJECT_ID, "--file", payloadPath],
      ["persist", "get", "residuals", "--key", "example"],
      ["persist", "list", "residuals"],
      ["persist", "delete", "residuals", "--key", "example"],
    ]) {
      const refused = runCli(argv, root);
      expect(`${argv.join(" ")} -> ${refused.exitCode}`).toBe(`${argv.join(" ")} -> 2`);
      expect(jsonOf(refused).code).toBe("command.invalid-input");
      expect(JSON.stringify(jsonOf(refused).details)).toContain("kind");
    }
    const alias = runCli(["persist", "json", "--key", registerPath, "--file", payloadPath], root);
    expect(alias.exitCode).toBe(2);
    expect(jsonOf(alias).code).toBe("command.invalid-input");
    expectNoRegister({ harness, registerPath });
  });
});

describe("mstar issue actor-only mutations", () => {
  test("close help omits execution/session options and close, triage, supersede, link succeed with actor alone", async () => {
    const help = runCli(["issue", "close", "--help"], process.cwd());
    expect(help.exitCode).toBe(0);
    expect(help.stdout).not.toMatch(/--execution|--session|--workflow|--plan|--coordinator|--session-id/);
    for (const flag of ["--operation-id", "--actor", "--expect", "--payload", "--file"]) expect(help.stdout).toContain(flag);

    const { root, harness } = await makeLocalIssueHarness();
    const capture = (suffix: string) => {
      const res = runCli(["issue", "add", "--operation-id", `add-${suffix}`, "--actor", "pm", "--payload", JSON.stringify(issueEntryOf({ sourceIdentity: `active-${suffix}`, rootCauseKey: `active-root-${suffix}`, acceptanceKey: `active-accept-${suffix}`, occurrenceKey: `active-occ-${suffix}` })), "--harness", harness], root);
      expect(res.exitCode).toBe(0);
      return String(jsonOf(res).issueId);
    };
    const mutate = (verb: string, issueId: string, opId: string, payload: Record<string, unknown>) =>
      runCli(["issue", verb, "--operation-id", opId, "--actor", "pm", "--expect", "1", "--id", issueId, "--payload", JSON.stringify(payload), "--harness", harness], root);
    const show = (id: string) => jsonOf(runCli(["issue", "show", "--id", id, "--harness", harness], root));

    const closedId = capture("close");
    expect(mutate("close", closedId, "actor-close", { reason: "accepted", references: ["qa.md"], alignmentRef: "PM acceptance record" }).exitCode).toBe(0);
    expect(show(closedId).disposition).toBe("resolved");

    const triageId = capture("triage");
    expect(mutate("triage", triageId, "actor-triage", { reason: "reclassify", severity: "medium" }).exitCode).toBe(0);
    expect(show(triageId).severity).toBe("medium");

    const canonicalId = capture("canonical");
    const supersededId = capture("superseded");
    expect(mutate("supersede", supersededId, "actor-supersede", { reason: "replaced", canonicalIssueId: canonicalId }).exitCode).toBe(0);
    expect(show(supersededId).disposition).toBe("superseded");

    const linkedId = capture("linked");
    expect(mutate("link", linkedId, "actor-link", { kind: "plan", target: "unregistered-plan-label" }).exitCode).toBe(0);
    expect(show(linkedId).provenance).toContainEqual(expect.objectContaining({ kind: "plan", target: "unregistered-plan-label", origin: "unscoped" }));
  }, 30_000);
});

describe("mstar status — the issue authority is never read as an empty rollup (G2b)", () => {
  test.each([
    { state: "missing", code: "collaboration.not-initialized", checkGate: true, checkList: false },
    { state: "corrupt", code: "collaboration.unreadable", checkGate: false, checkList: false },
    { state: "staged", code: "collaboration.not-active", checkGate: true, checkList: true },
  ] as const)("a $state lane refuses the rollup instead of reporting empty", async ({ state, code, checkGate, checkList }) => {
    const root = realpathSync(mkdtempSync(join(tmpdir(), `mstar-issue-${state}-`)));
    roots.push(root);
    execFileSync("git", ["init", "-q", "-b", "main"], { cwd: root });
    writeFixtureRepoId(root);
    const harness = join(root, ".mstar");
    mkdirSync(harness, { recursive: true });
    if (state !== "missing") {
      const context = { harnessDir: harness };
      (await initializeStore(context)).close();
      await initializeCollaborationStore(resolveCollaborationLocation(context));
      if (state === "corrupt") writeText(resolveCollaborationLocation(context).dbPath, "this is not a SQLite database");
    }
    if (checkList) {
      for (const args of [["issue", "list", "--harness", harness], ["issue", "show", "--id", "I-staged-fixture", "--harness", harness]]) {
        const res = runCli(args, root);
        expect(res.exitCode).toBe(1);
        expect(jsonOf(res).code).toBe(code);
        expect(jsonOf(res).data).toBeUndefined();
      }
    }
    const rollup = runCli(["issue", "tech-debt", "--harness", harness], root);
    expect(rollup.exitCode).toBe(1);
    expect(jsonOf(rollup).code).toBe(code);
    expect(jsonOf(rollup).data).toBeUndefined();
    if (checkGate) {
      const gate = runCli(["plan", "findings-cleanup", PLAN_ID, "--harness", harness], root);
      expect(gate.exitCode).toBe(1);
      expect(jsonOf(gate).code).toBe(code);
      expect(jsonOf(gate).data).toBeUndefined();
    }
  });

  test("a remote-selected checkout refuses the rollup at selection, never reading local rows", () => {
    const root = realpathSync(mkdtempSync(join(tmpdir(), "mstar-issue-remote-")));
    roots.push(root);
    execFileSync("git", ["init", "-q", "-b", "main"], { cwd: root });
    writeFileSync(join(root, ".mstarc"), "[linear]\nenabled=true\nworkspace=acme\nteam=ENG\n[collaboration]\nmode=remote\nrepo_id=remote-fixture\n");
    const harness = join(root, ".mstar");
    mkdirSync(harness, { recursive: true });
    const rollup = runCli(["issue", "tech-debt", "--harness", harness], root);
    expect(rollup.exitCode).toBe(1);
    expect(jsonOf(rollup).code).toBe("remote.selector-unavailable");
    expect(jsonOf(rollup).data).toBeUndefined();
    const sync = runCli(["issue-sync", "pending", "--harness", harness], root);
    expect(sync.exitCode).toBe(1);
    expect(jsonOf(sync).code).toBe("remote.selector-unavailable");
  });
});

describe("remote collaboration CLI", () => {
  test("status|bind|observe admit evidence, native detail is visible, and the outbox loop settles an adoption", () => {
    const fixture = new RemoteCollaborationFixture("issue-cutover-remote-cli");
    try {
      const { commit } = fixture.publish(3);
      fixture.setIssues([{ issueId: FIXTURE_ISSUE_ID, title: "Unmarked native issue", status: "Done", updatedAt: new Date(Date.now() - 1_000).toISOString() }]);
      const sandbox = fixture.sandbox("remote-cli");
      const remote = ["store", "collaboration", "remote"];
      const before = sandbox.status();
      expect(before.exitCode).toBe(0);
      expect(before.data).toMatchObject({ available: false, binding: { state: "unbound" } });

      const bound = sandbox.bind(fixture.verify());
      expect(bound.exitCode).toBe(0);
      expect(bound.data.binding).toMatchObject({ version: 3, state: "active", generation: 3, selectorCommit: commit });

      const ingested = sandbox.observe(fixture.observe(REMOTE_PROJECT, 0));
      expect(ingested.exitCode).toBe(0);
      expect(ingested.data).toMatchObject({ revision: 1, completeness: "complete" });

      const status = sandbox.status();
      expect(status.exitCode).toBe(0);
      expect(status.data).toMatchObject({
        available: true,
        binding: { state: "bound", generation: 3 },
        project: expect.objectContaining({ scope: expect.objectContaining({ provider: "linear", projectId: REMOTE_PROJECT.projectId }), revision: 1, completeness: "complete", freshness: "fresh" }),
      });

      const listed = sandbox.runJson(["issue", "list", "--harness", sandbox.harness]);
      expect(listed.exitCode).toBe(0);
      expect(listed.data).toMatchObject({ total: 0 });
      expect(listed.data.providerIssues).toHaveLength(1);
      expect(sandbox.runJson(["issue", "show", "--id", FIXTURE_ISSUE_ID, "--harness", sandbox.harness]).data).toMatchObject({ kind: "provider-only", issueRef: null, nativeStatus: "Done" });
      expect(sandbox.runJson(["issue", "show", "--id", "not-an-issue-ref", "--harness", sandbox.harness])).toMatchObject({ exitCode: 1, code: "issue.scope-refused" });
      expect(sandbox.runJson(["issue", "close", "--id", FIXTURE_ISSUE_ID, "--operation-id", "88888888-8888-4888-8888-888888888888", "--actor", "pm", "--expect", "1", "--payload", JSON.stringify({ reason: "native done", references: ["native-status"], alignmentRef: "fixture" }), "--harness", sandbox.harness]).code).toBe("issue.not-found");

      const operation = "99999999-9999-4999-8999-999999999999";
      const adoptInput = sandbox.writeJson("adopt", {
        version: 1, kind: "new",
        capture: { kind: "bug", severity: "high", impact: "i", acceptance: "a", sourceIdentity: "review:cli-adoption", rootCauseKey: "remote.adoption", acceptanceKey: "remote.adoption.stored", occurrenceKey: "cli-adoption-occurrence", sourceKind: "review", location: "fixture", observedBehavior: "The cache refused the adoption.", evidence: ["fixture"], discoveredAt: new Date(Date.now() - 1_000).toISOString() },
      });
      const adopted = sandbox.runJson([...remote, "adopt-issue", "--issue", FIXTURE_ISSUE_ID, "--operation", operation, "--input", adoptInput, "--harness", sandbox.harness]);
      expect(adopted.exitCode).toBe(0);
      expect(adopted.data).toMatchObject({ operationId: operation, state: "enqueued", replayed: false });
      expect(sandbox.runJson([...remote, "outbox-pending", "--harness", sandbox.harness]).data.intents).toEqual([expect.objectContaining({ operationId: operation, state: "enqueued", kind: "issue-adopt", target: FIXTURE_ISSUE_ID })]);

      const dispatched = sandbox.runJson([...remote, "outbox-dispatch", "--harness", sandbox.harness, "--operation", operation]);
      expect(dispatched.exitCode).toBe(0);
      const permit = dispatched.data.permit as Record<string, any>;
      expect(permit.operationId).toBe(operation);
      expect(typeof permit.attemptId).toBe("string");
      expect(typeof permit.requestHash).toBe("string");

      const receipt = { version: 1, selectorCommit: commit, generation: 3, operationId: operation, attemptId: permit.attemptId, requestHash: permit.requestHash, observedAt: new Date().toISOString(), outcome: { kind: "unconfirmed", reason: "no-response" } };
      expect(sandbox.runJson([...remote, "outbox-receipt", "--harness", sandbox.harness, "--input", sandbox.writeJson("receipt", receipt)]).data).toMatchObject({ state: "unconfirmed" });
      expect(sandbox.runJson([...remote, "outbox-show", "--harness", sandbox.harness, "--operation", operation]).data).toMatchObject({ state: "unconfirmed", attemptId: permit.attemptId, disclosure: "full" });
      expect(sandbox.status().data.project).toEqual(expect.objectContaining({ revision: 1, completeness: "complete" }));
      expect(sandbox.runJson(["issue", "list", "--harness", sandbox.harness]).data.providerIssues).toHaveLength(1);

      const confirmed = sandbox.runJson([...remote, "outbox-receipt", "--harness", sandbox.harness, "--input", sandbox.writeJson("confirmed", {
        ...receipt, observedAt: new Date().toISOString(),
        outcome: { kind: "confirmed", identity: { provider: "linear", workspaceId: REMOTE_PROJECT.workspaceId, teamId: REMOTE_PROJECT.teamId, projectId: REMOTE_PROJECT.projectId, issueId: FIXTURE_ISSUE_ID }, recordId: "abababab-abab-4bab-8bab-abababababab", event: permit.frozenRequest.event },
      })]);
      expect(confirmed.exitCode).toBe(0);
      expect(confirmed.data).toMatchObject({ state: "confirmed" });
    } finally {
      fixture.dispose();
    }
  }, 60_000);
});
