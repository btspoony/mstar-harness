/**
 * Walkthrough: a plan verb's `collaboration.not-initialized` refusal must name a
 * command that actually runs. This executes the emitted `next[]` argv against an
 * isolated temp harness through the real CLI and asserts the collaboration lane
 * becomes ACTIVE, then retries the refused verb.
 * see docs/adr/proposed/architecture/2026-12-01-engine-output-as-agent-navigation.md
 */
import { afterEach, expect, test } from "bun:test";
import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import {
  bindExecutionSession,
  createExecutionWorkflow,
  executionContextFor,
  initializeStore,
  readCollaborationAuthority,
  readExecutionAuthority,
  serializeExecutionValue,
  type ExecutionIdentity,
} from "@mstar-harness/engine";
import { runCli, writeFixtureRepoId } from "./harness";
import { planFrontMatter } from "./support/plan-frontmatter.mjs";

const WORKFLOW = "wf-plan-walkthrough";
const PLAN = "plan-walkthrough";
const COORDINATOR = "coordinator-walkthrough";

type Envelope = {
  status: string;
  code: string;
  message?: string;
  next?: string[][];
  data?: Record<string, unknown>;
};

const roots: string[] = [];
afterEach(() => {
  for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true });
});

function envelope(stdout: string): Envelope {
  return JSON.parse(stdout) as Envelope;
}

function finding(occurrenceKey: string) {
  return {
    title: "walkthrough finding",
    kind: "bug",
    severity: "critical",
    impact: "the collaboration lane is missing",
    acceptance: "the lane is active",
    sourceIdentity: "walkthrough/qc.md",
    rootCauseKey: "lane-missing",
    acceptanceKey: "lane-active",
    occurrenceKey,
    sourceKind: "qc",
    location: "packages/cli/test/plan-collaboration-walkthrough.test.ts:1",
    observedBehavior: "the refusal is visible",
    evidence: ["walkthrough"],
    discoveredAt: "2026-12-06T00:00:00.000Z",
  };
}

/**
 * see packages/commands/src/families/plan.ts (collaboration.not-initialized): a
 * running, coordinator-bound workflow whose collaboration lane was never
 * created. Nothing here touches a real store.
 */
async function absentLaneFixture() {
  const root = mkdtempSync(path.join(tmpdir(), "plan-collaboration-walkthrough-"));
  roots.push(root);
  execFileSync("git", ["init", "-q", "-b", "main"], { cwd: root });
  writeFixtureRepoId(root);
  execFileSync("git", ["-c", "user.email=t@t", "-c", "user.name=t", "commit", "-q", "--allow-empty", "-m", "init"], { cwd: root });
  const harness = path.join(root, ".mstar");
  mkdirSync(path.join(harness, "plans"), { recursive: true });
  writeFileSync(path.join(harness, "plans", `${PLAN}.md`), planFrontMatter(PLAN, "# Walkthrough plan\n"));

  const storeContext = { harnessDir: harness };
  (await initializeStore(storeContext)).close();
  const initialized = await readExecutionAuthority(storeContext);
  const identity: ExecutionIdentity = { source: "local", sessionId: COORDINATOR, workflowId: WORKFLOW, role: "coordinator" };
  const execution = executionContextFor(storeContext, identity);
  await createExecutionWorkflow(execution, {
    entry: { id: WORKFLOW, type: "plan", status: "running", started_at: "2026-12-06T00:00:00Z", dir: `workflows/${WORKFLOW}` } as never,
    snapshot: {
      schema_version: 1, id: WORKFLOW, type: "plan", status: "running",
      started_at: "2026-12-06T00:00:00Z", updated_at: "2026-12-06T00:00:00Z",
      delivery_kind: "verification/report-only", completion_policy: "walkthrough",
      plans: [{ id: PLAN, plan_id: PLAN, title: "Walkthrough plan", file: `plans/${PLAN}.md`, status: "Todo", metadata: { project_id: "_default" } }],
    } as never,
    expected: initialized.token,
    operationId: "create-walkthrough",
  });
  await bindExecutionSession(execution, {
    workflowId: WORKFLOW,
    expected: (await readExecutionAuthority(storeContext, { workflowId: WORKFLOW })).token,
    operationId: "bind-walkthrough",
  });
  return { root, harness, storeContext, identity };
}

const planIssueAdd = (harness: string, operation: string, key: string) => [
  "plan", "issue-add", "--workflow", WORKFLOW, "--plan", PLAN, "--harness", harness,
  "--operation", operation, "--entries", JSON.stringify([finding(key)]),
];

test("the collaboration refusal's next command initializes the lane through the real CLI", async () => {
  const { root, harness, storeContext, identity } = await absentLaneFixture();
  const env = { MSTAR_EXECUTION_IDENTITY: serializeExecutionValue(identity) };
  const argvOf = (operation: string, key: string) => planIssueAdd(harness, operation, key);
  const refused = runCli(argvOf("walkthrough-add", "walkthrough-1"), { cwd: root, env });
  const refusal = envelope(refused.stdout);
  expect(refused.exitCode, refused.stdout).toBe(1);
  expect(refusal).toMatchObject({ status: "refused", code: "collaboration.not-initialized" });
  const [command] = refusal.next ?? [];
  if (command === undefined) throw new Error(`the refusal carried no next[]: ${refused.stdout}`);

  // The refusal names one operator value; everything else is copy-runnable.
  const argv = command.map((token) => (token === "<name>" ? "walkthrough-operator" : token));
  const executed = runCli(argv.slice(1), { cwd: root, env });
  expect(executed.exitCode, `${argv.join(" ")}\n${executed.stdout}\n${executed.stderr}`).toBe(0);
  expect(envelope(executed.stdout)).toMatchObject({ status: "ok" });
  expect((await readCollaborationAuthority(storeContext)).state).toBe("active");

  const retried = runCli(argvOf("walkthrough-add-2", "walkthrough-2"), { cwd: root, env });
  expect(retried.exitCode, retried.stdout).toBe(0);
  expect(envelope(retried.stdout)).toMatchObject({ status: "ok" });
}, 120_000);

test("a flag-authenticated refusal emits a recovery the same shell can run unchanged", async () => {
  const { root, harness, storeContext } = await absentLaneFixture();
  // see packages/cli/src/command-adapter.ts (resolveCliSessionIdentity): the
  // flag is this shell's only identity channel; no ambient value is set.
  const argvOf = (operation: string, key: string) => [
    ...planIssueAdd(harness, operation, key), "--session-id", COORDINATOR,
  ];
  const refused = runCli(argvOf("walkthrough-flag-add", "walkthrough-flag-1"), { cwd: root });
  const refusal = envelope(refused.stdout);
  expect(refused.exitCode, refused.stdout).toBe(1);
  expect(refusal).toMatchObject({ status: "refused", code: "collaboration.not-initialized" });
  const [command] = refusal.next ?? [];
  if (command === undefined) throw new Error(`the refusal carried no next[]: ${refused.stdout}`);
  // see packages/commands/src/families/navigation.ts (SESSION_SELECTOR_VERBS):
  // `store upgrade` declares no session selector, so the flag-supplied identity
  // is never copied onto it while the root it addresses is preserved.
  expect(command).toEqual(["mstar", "store", "upgrade", "--operator", "<name>", "--harness", harness]);

  const argv = command.map((token) => (token === "<name>" ? "walkthrough-operator" : token));
  const executed = runCli(argv.slice(1), { cwd: root });
  expect(executed.exitCode, `${argv.join(" ")}\n${executed.stdout}\n${executed.stderr}`).toBe(0);
  expect((await readCollaborationAuthority(storeContext)).state).toBe("active");
}, 120_000);
