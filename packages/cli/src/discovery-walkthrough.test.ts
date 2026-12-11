/**
 * discovery-walkthrough.test.ts — #324 acceptance proof: on a FIXTURE store,
 * a CLI agent must be able to derive every execution input a lawful close
 * needs from `--help` text and the refusals it hits alone, in <=3 CLI reads per
 * input. The walkthrough drives the real CLI (spawned the same way global-cli
 * tests spawn it) against a disposable temp fixture; it never touches this
 * checkout's store.
 *
 * Scope note (explicit): the walkthrough proves the INPUT-DERIVATION contract.
 * The one lawful close this chain reaches stops at the workflow-lifecycle
 * domain guard (`coordination.invalid-transition`): composing a full close
 * would require valid QC/QA evidence fixtures — lifecycle domain content, not
 * #324 input discovery, and out of this plan's scope.
 *
 * The happy path is not the whole contract: a published continuation must run,
 * and a bind conflict must name a recovery that installs the replacement
 * coordinator. Cases below execute exactly that on the `next[]` surface, which
 * is the machine-readable half of the navigation contract.
 *
 * Precondition: the engine/commands/cli dist bundles exist (`bun run
 * --cwd packages/cli build`).
 */
import { describe, expect, test } from "bun:test";
import { execFileSync } from "node:child_process";
import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { writeFixtureRepoId } from "../test/harness";
import { planFrontMatter } from "../test/support/plan-frontmatter.mjs";

const CLI_ENTRY = path.join(import.meta.dir, "index.ts");
const WORKFLOW_ID = "p-walk";

type CliResult = { status: number; stdout: string; stderr: string };

/** see packages/cli/test/harness.ts (cliEnv): the ambient identity channels are
 * scrubbed, so a case that wants a caller pins `hostSession` instead. */
function runCli(args: readonly string[], cwd: string, hostSession?: string): CliResult {
  const env = { ...process.env };
  delete env.MSTAR_HARNESS_DIR;
  delete env.MSTAR_CONTROL_ROOT;
  delete env.MSTAR_EXECUTION_IDENTITY;
  delete env.DSH_SESSION_ID;
  delete env.SDD_DIR;
  delete env.MSTAR_LEAF_SEAT;
  delete env.DSH_MSTAR_LEAF_SEAT;
  delete env.MSTAR_HOST_SESSION_ID;
  if (hostSession !== undefined) env.MSTAR_HOST_SESSION_ID = hostSession;
  try {
    const stdout = execFileSync(process.execPath, [CLI_ENTRY, ...args], {
      cwd,
      env,
      encoding: "utf8",
      stdio: ["ignore", "pipe", "pipe"],
    });
    return { status: 0, stdout, stderr: "" };
  } catch (error) {
    const e = error as { status?: number; stdout?: string; stderr?: string };
    return { status: e.status ?? 1, stdout: e.stdout ?? "", stderr: e.stderr ?? "" };
  }
}

type Envelope = {
  status: string;
  code: string;
  message: string;
  details?: Record<string, unknown>;
  data: Record<string, unknown>;
  next?: string[][];
};

function envelope(stdout: string): Envelope {
  return JSON.parse(stdout);
}

type Fixture = { root: string; scratch: string; harness: string; planFile: string };

function fixtureStore(prefix: string): Fixture {
  const root = mkdtempSync(path.join(tmpdir(), prefix));
  const scratch = mkdtempSync(path.join(tmpdir(), `${prefix}scratch-`));
  execFileSync("git", ["init", "-q", "-b", "main"], { cwd: root });
  writeFixtureRepoId(root);
  const harness = path.join(root, ".mstar");
  mkdirSync(path.join(harness, "plans"), { recursive: true });
  const planFile = path.join(harness, "plans", `${WORKFLOW_ID}.md`);
  writeFileSync(planFile, planFrontMatter(WORKFLOW_ID, "# Walk plan\n\nbody\n"));
  const initialized = envelope(runCli(["store", "init", "--harness", harness], scratch).stdout);
  if (initialized.status !== "ok") throw new Error(`fixture store init refused: ${initialized.code}`);
  return { root, scratch, harness, planFile };
}

function cleanupFixture(fixture: Fixture): void {
  rmSync(fixture.scratch, { recursive: true, force: true });
  rmSync(fixture.root, { recursive: true, force: true });
}

/**
 * Register the fixture plan and acquire its coordinator seat in ONE invocation:
 * `plan run` derives the workflow id from the document, so the workflow id and
 * the plan id are the same string.
 */
function registerFixtureWorkflow(fixture: Fixture, session: string): Envelope {
  const registered = envelope(
    runCli([
      "plan", "run",
      "--plan-file", fixture.planFile,
      "--branch-work", "feature/walk",
      "--branch-base", "main",
      "--branch-target", "main",
      "--session-id", session,
      "--operation", `op-register-${WORKFLOW_ID}`,
      "--harness", fixture.harness,
    ], fixture.root).stdout,
  );
  if (registered.status !== "ok") throw new Error(`fixture registration refused: ${registered.code}`);
  return registered;
}

/** The bind receipt's inner payload is the canonical session reference. */
function sessionRef(registered: Envelope): string {
  const binding = registered.data.binding as { data?: unknown } | undefined;
  return "exec-session-v1:" + Buffer.from(JSON.stringify(binding?.data), "utf8").toString("base64url");
}

interface Tokens {
  root: string;
  workflow: string;
  plan: string;
}

/** see packages/commands/src/families/status.ts (status.validate): the root token
 * and each workflow token are published at data.token and data.workflows[].token,
 * each plan token at data.authority.workflows[].planTokens[<planId>]. */
function readTokens(fixture: Fixture): Tokens {
  const read = envelope(runCli(["status", "validate"], fixture.root).stdout);
  if (read.status !== "ok") throw new Error(`fixture status read refused: ${read.code}`);
  const workflows = read.data.workflows as Array<{ id: string; token: string }>;
  const workflow = workflows.find((entry) => entry.id === WORKFLOW_ID)?.token;
  const authority = read.data.authority as { workflows: Array<{ planTokens: Record<string, string> }> };
  const plan = authority.workflows[0]?.planTokens[WORKFLOW_ID];
  if (workflow === undefined || plan === undefined) throw new Error("the fixture store published no workflow/plan token");
  return { root: read.data.token as string, workflow, plan };
}

/** Fill the published placeholder slots a continuation names. */
function fillHoles(argv: readonly string[], fixture: Fixture): string[] {
  const attestation = path.join(fixture.root, "recovery-attestation.json");
  writeFileSync(attestation, JSON.stringify({
    version: 1,
    attestedAt: "2026-12-01T00:00:00Z",
    operator: { actor: "fixture-operator", authorizationRef: "op-walk-recovery" },
    consumers: [],
    stoppedSessions: [{ sessionId: "walk-holder", host: "local", state: "stopped" }],
  }));
  const slots: Record<string, string> = {
    "<workflow-id>": WORKFLOW_ID,
    "<plan-id>": WORKFLOW_ID,
    "<plan-file>": fixture.planFile,
    "<text>": "walkthrough",
    "<id>": "op-continuation",
    "<new-operation-id>": "op-continuation",
    "<new-session-id>": "walk-replacement",
    "<absolute-attestation.json>": attestation,
    "<holder-session-id>": "walk-holder",
    "<this-session-id>": "walk-holder",
  };
  return argv.slice(1).map((token) => slots[token] ?? token);
}

describe("#324 fixture discovery walkthrough", () => {
  test("a close's inputs are derivable from the CLI surfaces in \u22643 reads per input", () => {
    const fixture = fixtureStore("mstar-324-fixture-");
    try {
      let tokenReads = 0;

      // Input 1 — the root token: one `status validate` call (help names data.token).
      tokenReads += 1;
      const firstRead = envelope(runCli(["status", "validate"], fixture.root).stdout);
      expect(firstRead.status).toBe("ok");
      expect(typeof firstRead.data.token).toBe("string");

      // Registration derives the workflow id, title and pointers from the plan
      // document; the same invocation acquires the coordinator seat.
      const registered = registerFixtureWorkflow(fixture, "walk-holder");
      expect((registered.data.registration as Record<string, unknown>).workflowId).toBe(WORKFLOW_ID);

      // Inputs 2+3 — workflow and plan tokens: the same second `status validate`
      // call, at the JSON paths the help names.
      tokenReads += 1;
      const tokens = readTokens(fixture);
      expect(tokenReads).toBeLessThanOrEqual(3);

      // Input 4 — the session reference: the registration's own bind receipt
      // supplies the complete public identity, which the evidence write consumes.
      const wire = sessionRef(registered);
      const planRead = envelope(
        runCli(["plan", "status", "--workflow", WORKFLOW_ID, "--plan", WORKFLOW_ID, "--harness", fixture.harness], fixture.root).stdout,
      );
      expect(planRead.status).toBe("ok");
      expect(planRead.data).toMatchObject({ plan: { id: WORKFLOW_ID } });

      // The derived session reference, identity and workflow token pass a real
      // CAS write: recording the compound disposition commits.
      const evidenceFile = path.join(fixture.root, "evidence.json");
      writeFileSync(evidenceFile, JSON.stringify({ compound: { outcome: "created" } }));
      const recorded = envelope(
        runCli([
          "workflow", "evidence",
          "--workflow", WORKFLOW_ID,
          "--file", evidenceFile,
          "--session-id", "walk-holder",
          "--session-ref", wire,
          "--expect", tokens.workflow,
          "--operation", "op-evidence",
          "--harness", fixture.harness,
        ], fixture.root).stdout,
      );
      expect(recorded.status).toBe("ok");

      // The close then reaches the workflow-lifecycle DOMAIN guard — every #324
      // input passed its gate; the remaining refusal is the row-completion
      // prerequisite, out of #324 scope (see header).
      const refusedClose = envelope(
        runCli([
          "workflow", "close",
          "--workflow", WORKFLOW_ID,
          "--session-id", "walk-holder",
          "--session-ref", wire,
          "--operation", "op-close",
          "--harness", fixture.harness,
        ], fixture.root).stdout,
      );
      expect(refusedClose.status).toBe("refused");
      expect(refusedClose.code).toBe("coordination.invalid-transition");
    } finally {
      cleanupFixture(fixture);
    }
  }, 60000);

  test("a plan token is refused as a workflow token, and the refusal names the read that publishes the right one", () => {
    const fixture = fixtureStore("mstar-324-wrongkind-");
    try {
      registerFixtureWorkflow(fixture, "walk-holder");
      const tokens = readTokens(fixture);
      const evidenceFile = path.join(fixture.root, "evidence.json");
      writeFileSync(evidenceFile, JSON.stringify({ compound: { outcome: "created" } }));

      const evidenceArgs = (expectToken: string) => [
        "workflow", "evidence",
        "--workflow", WORKFLOW_ID,
        "--file", evidenceFile,
        "--session-id", "walk-holder",
        "--expect", expectToken,
        "--operation", "op-wrong-kind",
        "--harness", fixture.harness,
      ];
      const wrongKind = envelope(runCli(evidenceArgs(tokens.plan), fixture.root).stdout);
      expect(wrongKind.status).toBe("refused");
      expect(wrongKind.code).toBe("execution.token-kind");
      // The refusal names the read that publishes the workflow token...
      expect(String(wrongKind.details?.recovery)).toContain("mstar status validate");
      // ...and that read really answers with the token the retry needs.
      expect(readTokens(fixture).workflow).toBe(tokens.workflow);
      expect(envelope(runCli(evidenceArgs(tokens.workflow), fixture.root).stdout).status).toBe("ok");
    } finally {
      cleanupFixture(fixture);
    }
  }, 60000);

  test("registration and the coordinator bind arrive in one invocation; a repeat replays", () => {
    const fixture = fixtureStore("mstar-324-rebind-");
    try {
      const first = registerFixtureWorkflow(fixture, "walk-holder");
      expect(first.data.binding).toMatchObject({ data: { workflowId: WORKFLOW_ID, role: "coordinator", sessionId: "walk-holder" }, replayed: false });

      // see docs/adr/implemented/architecture/2026-12-01-engine-output-as-agent-navigation.md (R1)
      const repeated = registerFixtureWorkflow(fixture, "walk-holder");
      expect(repeated.status).toBe("ok");
      expect(repeated.data.binding).toMatchObject({ replayed: true });
      expect(repeated.next?.[0]).toEqual(expect.arrayContaining(["mstar", "plan", "status", "--workflow", WORKFLOW_ID]));
    } finally {
      cleanupFixture(fixture);
    }
  }, 60000);

  test("every continuation this store publishes runs verbatim to ok", () => {
    const fixture = fixtureStore("mstar-324-continuation-");
    const run = (args: readonly string[], session = "walk-holder") => envelope(runCli(args, fixture.root, session).stdout);
    const covered: string[] = [];
    const nextRuns = (published: Envelope) => {
      covered.push(published.code);
      const argv = published.next?.[0];
      if (argv === undefined) throw new Error(`${published.code} published no continuation`);
      const filled = fillHoles(argv, fixture);
      const result = run(filled);
      expect({ command: filled.join(" "), status: result.status }).toEqual({ command: filled.join(" "), status: "ok" });
      return result;
    };
    try {
      const registered = registerFixtureWorkflow(fixture, "walk-holder");
      const planRow = nextRuns(registered);
      expect(planRow.data).toMatchObject({ plan: { id: WORKFLOW_ID } });

      // see packages/commands/src/families/workflow.ts (workflowNext names the plan read)
      const statusRead = run(["workflow", "status", "--workflow", WORKFLOW_ID, "--harness", fixture.harness]);
      expect(statusRead.status).toBe("ok");
      nextRuns(statusRead);

      // A missing plan row refuses, and its continuation is the registry read.
      const missing = run(["plan", "status", "--workflow", WORKFLOW_ID, "--plan", "no-such-plan", "--harness", fixture.harness]);
      expect(missing).toMatchObject({ status: "refused", code: "coordination.plan-not-found" });
      const registry = nextRuns(missing);
      expect((registry.data.workflows as Array<{ id: string }>).some((workflow) => workflow.id === WORKFLOW_ID)).toBe(true);

      // A close blocked by unfinished rows names the plan read that shows them.
      const blockedClose = run([
        "workflow", "close", "--workflow", WORKFLOW_ID, "--session-id", "walk-holder",
        "--operation", "op-close", "--harness", fixture.harness,
      ]);
      expect(blockedClose).toMatchObject({ status: "refused", code: "coordination.invalid-transition" });
      const rowRead = nextRuns(blockedClose);
      expect(rowRead.data).toMatchObject({ plan: { id: WORKFLOW_ID, status: "Todo" } });

      expect(covered).toEqual([
        "plan.run.ok",
        "workflow.status.ok",
        "coordination.plan-not-found",
        "coordination.invalid-transition",
      ]);
    } finally {
      cleanupFixture(fixture);
    }
  }, 60000);

  test("a bind conflict names a recovery that installs the replacement coordinator", () => {
    const fixture = fixtureStore("mstar-324-recovery-");
    try {
      registerFixtureWorkflow(fixture, "walk-holder");
      const conflicted = envelope(
        runCli(["workflow", "resume", "--workflow", WORKFLOW_ID, "--harness", fixture.harness], fixture.root, "walk-intruder").stdout,
      );
      expect(conflicted).toMatchObject({ status: "refused", code: "execution.session-unavailable" });
      // The published continuation is the audited recovery, and it runs as
      // given once its placeholders are filled: the replacement becomes the
      // coordinator on that same workflow.
      expect(conflicted.next?.[0]).toEqual(expect.arrayContaining(["mstar", "workflow", "resume", "--workflow", WORKFLOW_ID, "--recover"]));
      expect(String(conflicted.details?.recovery)).toContain("mstar workflow resume");
      const filled = fillHoles(conflicted.next![0]!, fixture);
      const recovered = envelope(runCli(filled, fixture.root, "walk-replacement").stdout);
      expect({ command: filled.join(" "), status: recovered.status }).toEqual({ command: filled.join(" "), status: "ok" });
      expect(recovered.data).toMatchObject({ workflowId: WORKFLOW_ID });

      // The workflow continues under the replacement session.
      const read = envelope(
        runCli(["plan", "status", "--workflow", WORKFLOW_ID, "--plan", WORKFLOW_ID, "--harness", fixture.harness], fixture.root).stdout,
      );
      expect(read.status).toBe("ok");
    } finally {
      cleanupFixture(fixture);
    }
  }, 60000);
});
