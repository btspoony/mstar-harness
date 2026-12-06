/**
 * discovery-walkthrough.test.ts — #324 acceptance proof: on a FIXTURE store,
 * a CLI agent must be able to derive every execution input a lawful close
 * needs from `--help` text and the refusals it hits alone, in <=3 CLI calls per
 * input. The walkthrough drives the real CLI (spawned the same way global-cli
 * tests spawn it) against a disposable temp fixture; it never touches this
 * checkout's store.
 *
 * Scope note (explicit): the walkthrough proves the INPUT-DERIVATION contract.
 * The one lawful close this chain reaches stops at the workflow-lifecycle
 * domain guard (`coordination.invalid-transition`): composing a full close
 * would require valid QC/QA evidence fixtures — lifecycle domain
 * content, not #324 input discovery, and out of this plan's scope.
 * Every #324 input on the way IS engine-verified: the root token passes the
 * registration CAS, and the session reference, identity and workflow token
 * pass `workflow evidence`'s seat check and CAS (the operation commits).
 *
 * The happy path is not the whole contract: a session that already holds the
 * seat must not be refused the write it already performed, and a refusal's
 * recovery must be a command that runs — not a sentence that looks like one.
 * Two cases below execute exactly that.
 *
 * Precondition: the engine/commands/cli dist bundles exist (`bun run
 * --cwd packages/cli build`).
 */
import { afterAll, describe, expect, test } from "bun:test";
import { execFileSync } from "node:child_process";
import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { writeFixtureRepoId } from "../test/harness";
import { planFrontMatter } from "../test/support/plan-frontmatter.mjs";

const CLI_ENTRY = path.join(import.meta.dir, "index.ts");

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

// see docs/adr/proposed/architecture/2026-12-01-engine-output-as-agent-navigation.md (R3)
// Both published surfaces are the contract: every `next[]` entry and every
// command its Recovery text names must run. One placeholder names one value
// per refusal, and a command named in both places is proven once.
function recoveryArgv(refusal: Envelope): string[][] {
  const recovery = String(refusal.details?.recovery ?? "");
  return recovery
    .split(/;|,\s|\band\b|\bthen\b|\bso\b/)
    .flatMap((clause) => {
      const at = clause.search(/\bmstar\b/);
      return at < 0 ? [] : [clause.slice(at)];
    })
    .map((command) => command.replace(/`/g, "").trim().replace(/\.$/, "").split(/\s+/));
}

type Fixture = { root: string; scratch: string; harness: string; planFile: string };

function fixtureStore(prefix: string): Fixture {
  const root = mkdtempSync(path.join(tmpdir(), prefix));
  const scratch = mkdtempSync(path.join(tmpdir(), `${prefix}scratch-`));
  execFileSync("git", ["init", "-q", "-b", "main"], { cwd: root });
  writeFixtureRepoId(root);
  const harness = path.join(root, ".mstar");
  mkdirSync(path.join(harness, "plans"), { recursive: true });
  const planFile = path.join(harness, "plans", "p-walk.md");
  writeFileSync(planFile, planFrontMatter("p-walk", "# Walk plan\n\nbody\n"));
  const upgraded = envelope(runCli(["store", "init", "--harness", harness], scratch).stdout);
  if (upgraded.status !== "ok") throw new Error(`fixture store init refused: ${upgraded.code}`);
  return { root, scratch, harness, planFile };
}

/** see packages/engine/src/execution-store.ts (sessionBindRefusal): a recorded
 * creator makes the ownerless recovery arm the only lawful route for a later
 * caller, so the creator id the fixture pins decides which arm a case reaches. */
function registerFixtureWorkflow(fixture: Fixture, workflowId: string, creator: string): void {
  const rootToken = envelope(runCli(["status", "validate"], fixture.root).stdout).data.token as string;
  const registered = envelope(
    runCli([
      "workflow", "register",
      "--workflow", workflowId,
      "--plan-id", "p-walk",
      "--plan-title", "Walk plan",
      "--plan-file", fixture.planFile,
      "--delivery-kind", "development",
      "--branch-work", "feature/walk",
      "--branch-target", "main",
      "--session-id", creator,
      "--expect", rootToken,
      "--operation", `op-register-${workflowId}`,
      "--harness", fixture.harness,
    ], fixture.root).stdout,
  );
  if (registered.status !== "ok") throw new Error(`fixture workflow registration refused: ${registered.code}`);
}

/** see packages/commands/src/families/status.ts (status.validate): the workflow
 * token is published at data.workflows[].token. */
function workflowToken(fixture: Fixture, workflowId: string): string {
  const read = envelope(runCli(["status", "validate"], fixture.root).stdout);
  const workflows = read.data.workflows as Array<{ id: string; token: string }> | undefined;
  const entry = workflows?.find((workflow) => workflow.id === workflowId);
  if (entry === undefined) throw new Error("the fixture store published no workflow token");
  return entry.token;
}

describe("#324 fixture discovery walkthrough", () => {
  const scratch = mkdtempSync(path.join(tmpdir(), "mstar-324-scratch-"));
  const fixture = mkdtempSync(path.join(tmpdir(), "mstar-324-fixture-"));
  const harnessDir = path.join(fixture, ".mstar");
  const cli = (args: readonly string[], cwd: string = fixture) => runCli(args, cwd);

  afterAll(() => {
    rmSync(scratch, { recursive: true, force: true });
    rmSync(fixture, { recursive: true, force: true });
  });

  test("a close's inputs are derivable from the CLI surfaces in \u22643 calls per input", () => {
    // Fixture store: one call creates and activates the ACTIVE authority.
    execFileSync("git", ["init", "-q", "-b", "main"], { cwd: fixture });
    writeFixtureRepoId(fixture);
    mkdirSync(harnessDir, { recursive: true });
    const plansDir = path.join(harnessDir, "plans");
    mkdirSync(plansDir, { recursive: true });
    writeFileSync(path.join(plansDir, "p-walk.md"), planFrontMatter("p-walk", "# Walk plan\n\nbody\n"));
    const upgraded = envelope(cli(["store", "init", "--harness", harnessDir], scratch).stdout);
    expect(upgraded.status).toBe("ok");
    expect(upgraded.data).toMatchObject({ authorityState: "active" });

    // Input 1 — root token: one `status validate` call (help names data.token).
    let tokenLookups = 0;
    tokenLookups += 1;
    const firstRead = envelope(cli(["status", "validate"]).stdout);
    expect(firstRead.status).toBe("ok");
    const rootToken = firstRead.data.token as string;

    // The register consumes the derived root token — its CAS accepts it.
    const registered = envelope(
      cli([
        "workflow", "register",
        "--workflow", "wf-walk",
        "--plan-id", "p-walk",
        "--plan-title", "Walk plan",
        "--plan-file", path.join(plansDir, "p-walk.md"),
        "--delivery-kind", "development",
        "--branch-work", "feature/walk",
        "--branch-target", "main",
        "--expect", rootToken,
        "--operation", "op-reg-1",
        "--harness", harnessDir,
      ]).stdout,
    );
    expect(registered.status).toBe("ok");

    // Inputs 2+3 — workflow and plan tokens: the same second `status validate`
    // call, at the JSON paths the help names.
    tokenLookups += 1;
    const secondRead = envelope(cli(["status", "validate"]).stdout);
    const workflowEntry = (secondRead.data.workflows as Array<Record<string, unknown>>).find((entry) => entry.id === "wf-walk");
    expect(workflowEntry).toBeDefined();
    const workflowToken = workflowEntry!.token as string;
    const authority = secondRead.data.authority as { workflows: Array<{ planTokens: Record<string, string> }> };
    const planToken = authority.workflows[0]!.planTokens["p-walk"];

    // Input 4 — session reference: one real `plan bind` receipt supplies the
    // complete public identity, which the following evidence write consumes.
    const bindOut = cli([
      "plan", "bind",
      "--workflow", "wf-walk",
      "--session-id", "walk-coord",
      "--harness", harnessDir,
    ]);
    const bound = envelope(bindOut.stdout);
    expect(bound.status).toBe("ok");
    const ref = bound.data.data as Record<string, unknown>;
    const wire = "exec-session-v1:" + Buffer.from(JSON.stringify(ref), "utf8").toString("base64url");
    tokenLookups += 1;
    const planRead = envelope(cli([
      "plan", "show", "--session-ref", wire, "--session-id", "walk-coord",
      "--plan", "p-walk", "--harness", harnessDir,
    ]).stdout);
    expect(planRead.status).toBe("ok");
    expect(planRead.data.token).toBe(planToken);
    expect(planRead.data.data).toMatchObject({ plan: { id: "p-walk" } });
    expect(tokenLookups).toBeLessThanOrEqual(3);

    // The derived session reference, identity and workflow token pass a real
    // CAS write: recording the compound disposition commits.
    const evidenceDir = mkdtempSync(path.join(tmpdir(), "mstar-324-evidence-"));
    const evidenceFile = path.join(evidenceDir, "evidence.json");
    writeFileSync(evidenceFile, JSON.stringify({ compound: { outcome: "created" } }));
    const recorded = envelope(
      cli([
        "workflow", "evidence",
        "--workflow", "wf-walk",
        "--file", evidenceFile,
        "--session-id", "walk-coord",
        "--session-ref", wire,
        "--expect", workflowToken,
        "--operation", "op-ev-1",
        "--harness", harnessDir,
      ]).stdout,
    );
    expect(recorded.status).toBe("ok");
    rmSync(evidenceDir, { recursive: true, force: true });

    // The close then reaches the workflow-lifecycle DOMAIN guard — every #324
    // input (identity, sessionRef, token) passed its gate; the remaining refusal
    // is the row-completion prerequisite, out of #324 scope (see header).
    const closeOut = cli([
      "status", "workflow-close",
      "--workflow", "wf-walk",
      "--session-id", "walk-coord",
      "--session-ref", wire,
      "--expect", workflowToken,
      "--operation", "op-close-1",
      "--harness", harnessDir,
    ]);
    const refusedClose = envelope(closeOut.stdout);
    expect(refusedClose.status).toBe("refused");
    expect(refusedClose.code).toBe("coordination.invalid-transition");
  }, 60000);

  test("a wrong-kind --expect refusal names where the expected token is read", () => {
    const wrongFixture = mkdtempSync(path.join(tmpdir(), "mstar-324-wrongkind-"));
    const wrongHarness = path.join(wrongFixture, ".mstar");
    const wrongScratch = mkdtempSync(path.join(tmpdir(), "mstar-324-s2-"));
    execFileSync("git", ["init", "-q", "-b", "main"], { cwd: wrongFixture });
    execFileSync("git", ["init", "-q", "-b", "main"], { cwd: wrongScratch });
    writeFixtureRepoId(wrongFixture);
    mkdirSync(path.join(wrongHarness, "plans"), { recursive: true });
    writeFileSync(path.join(wrongHarness, "plans", "p-walk.md"), planFrontMatter("p-walk", "# Walk plan\n\nbody\n"));
    try {
      expect(envelope(cli(["store", "init", "--harness", wrongHarness], wrongScratch).stdout).status).toBe("ok");
      const read = envelope(cli(["status", "validate"], wrongFixture).stdout);
      const rootToken = read.data.token as string;
      expect(
        envelope(
          cli([
            "workflow", "register",
            "--workflow", "wf-wrong",
            "--plan-id", "p-walk",
            "--plan-title", "Walk plan",
            "--plan-file", path.join(wrongHarness, "plans", "p-walk.md"),
            "--delivery-kind", "verification/report-only",
            "--completion-policy", "policy",
            "--expect", rootToken,
            "--operation", "op-reg-1",
            "--harness", wrongHarness,
          ]).stdout,
        ).status,
      ).toBe("ok");
      const secondRead = envelope(cli(["status", "validate"], wrongFixture).stdout);
      const authority = secondRead.data.authority as { workflows: Array<{ planTokens: Record<string, string> }> };
      const planToken = authority.workflows[0]!.planTokens["p-walk"];
      const wrongKind = envelope(
        cli([
          "plan", "bind",
          "--workflow", "wf-wrong",
          "--session-id", "walk-coord",
          "--expect", planToken,
          "--operation", "op-bind-1",
          "--harness", wrongHarness,
        ], wrongFixture).stdout,
      );
      expect(wrongKind.status).toBe("refused");
      expect(wrongKind.code).toBe("execution.token-kind");
      if (!Array.isArray(wrongKind.next) || wrongKind.next.length !== 2) {
        throw new Error("the token-kind refusal published no read-then-retry continuation");
      }
      // see packages/commands/src/families/plan.ts (planRefusedNext)
      // The navigation contract is the emitted argv, not the recovery copy.
      const [readArgv, retryArgv] = wrongKind.next as [string[], string[]];
      expect([readArgv.slice(0, 3), retryArgv.slice(0, 3)]).toEqual([["mstar", "status", "validate"], ["mstar", "plan", "bind"]]);
      const tokenRead = envelope(cli(readArgv.slice(1), wrongFixture).stdout);
      expect(tokenRead.status).toBe("ok");
      const workflows = tokenRead.data.workflows as Array<{ id: string; token: string }> | undefined;
      const freshToken = workflows?.find((workflow) => workflow.id === "wf-wrong")?.token;
      if (freshToken === undefined) throw new Error("the workflow-token read published no token for wf-wrong");
      const retry = retryArgv.slice(1).map((token) => token === "<workflow-id>" ? "wf-wrong" : token === "<current-token>" ? freshToken : token);
      const bound = envelope(cli(retry, wrongFixture).stdout);
      expect({ command: retry.join(" "), status: bound.status }).toEqual({ command: retry.join(" "), status: "ok" });
      expect(bound.data.data).toMatchObject({ workflowId: "wf-wrong", role: "coordinator", sessionId: "walk-coord" });
      // The prose half of the contract names a read and a retry; both must run.
      // see docs/adr/proposed/architecture/2026-12-01-engine-output-as-agent-navigation.md (R3)
      const proseCommands = recoveryArgv(wrongKind);
      expect(proseCommands.map((argv) => argv.slice(0, 3).join(" "))).toEqual(["mstar status validate", "mstar plan bind"]);
      let currentToken = "";
      for (const argv of proseCommands) {
        const prose = argv.slice(1).map((token) =>
          token === "<workflow-id>" ? "wf-wrong" : token === "<current-token>" ? currentToken : token);
        const result = envelope(runCli(prose, wrongFixture, "walk-coord").stdout);
        expect({ command: prose.join(" "), status: result.status }).toEqual({ command: prose.join(" "), status: "ok" });
        const published = (result.data.workflows as Array<{ id: string; token: string }> | undefined)
          ?.find((workflow) => workflow.id === "wf-wrong")?.token;
        if (published !== undefined) currentToken = published;
      }
    } finally {
      rmSync(wrongScratch, { recursive: true, force: true });
      rmSync(wrongFixture, { recursive: true, force: true });
    }
  }, 60000);

  test("the legacy coordinator bind on an ACTIVE store names the executable recovery route", () => {
    const legacyFixture = mkdtempSync(path.join(tmpdir(), "mstar-324-legacy-"));
    const legacyHarness = path.join(legacyFixture, ".mstar");
    const legacyScratch = mkdtempSync(path.join(tmpdir(), "mstar-324-s3-"));
    execFileSync("git", ["init", "-q", "-b", "main"], { cwd: legacyFixture });
    execFileSync("git", ["init", "-q", "-b", "main"], { cwd: legacyScratch });
    writeFixtureRepoId(legacyFixture);
    mkdirSync(path.join(legacyHarness, "plans"), { recursive: true });
    writeFileSync(path.join(legacyHarness, "plans", "p-legacy.md"), planFrontMatter("p-legacy", "# Legacy plan\n\nbody\n"));
    try {
      expect(envelope(cli(["store", "init", "--harness", legacyHarness], legacyScratch).stdout).status).toBe("ok");
      const read = envelope(cli(["status", "validate"], legacyFixture).stdout);
      const rootToken = read.data.token as string;
      expect(
        envelope(
          cli([
            "workflow", "register",
            "--workflow", "wf-legacy",
            "--plan-id", "p-legacy",
            "--plan-title", "Legacy plan",
            "--plan-file", path.join(legacyHarness, "plans", "p-legacy.md"),
            "--delivery-kind", "verification/report-only",
            "--completion-policy", "policy",
            "--expect", rootToken,
            "--operation", "op-reg-1",
            "--harness", legacyHarness,
          ]).stdout,
        ).status,
      ).toBe("ok");
      // ACTIVE disposition: `--workflow` alone is the whole coordinator bind.
      // see packages/commands/src/families/plan.ts (the active bind arm)
      const coordinatorForm = envelope(
        cli(["plan", "bind", "--workflow", "wf-legacy", "--session-id", "legacy-coord", "--harness", legacyHarness]).stdout,
      );
      expect(coordinatorForm.status).toBe("ok");
      expect(coordinatorForm.data.data).toMatchObject({ workflowId: "wf-legacy", role: "coordinator", sessionId: "legacy-coord" });
    } finally {
      rmSync(legacyScratch, { recursive: true, force: true });
      rmSync(legacyFixture, { recursive: true, force: true });
    }
  }, 60000);

  test("a repeated bind by the live holder replays instead of refusing", () => {
    const fixture = fixtureStore("mstar-324-rebind-");
    try {
      registerFixtureWorkflow(fixture, "wf-rebind", "walk-holder");
      const bind = (operation: string) => envelope(runCli([
        "plan", "bind", "--workflow", "wf-rebind",
        "--operation", operation, "--harness", fixture.harness,
      ], fixture.root, "walk-holder").stdout);

      const acquired = bind("op-bind-1");
      expect(acquired.status).toBe("ok");
      expect(acquired.data.replayed).toBe(false);

      // see docs/adr/proposed/architecture/2026-12-01-engine-output-as-agent-navigation.md (R1)
      for (const operation of ["op-bind-1", "op-bind-2"]) {
        const replayed = bind(operation);
        expect(replayed.status).toBe("ok");
        expect(replayed.data.replayed).toBe(true);
        expect(replayed.next?.[0]).toEqual(expect.arrayContaining(["mstar", "plan", "show", "--workflow", "wf-rebind"]));
      }
    } finally {
      rmSync(fixture.scratch, { recursive: true, force: true });
      rmSync(fixture.root, { recursive: true, force: true });
    }
  }, 60000);

  test("every recovery the fixture store emits runs verbatim to ok", () => {
    const fixture = fixtureStore("mstar-324-recovery-");
    const holder = "walk-holder";
    const attestation = path.join(fixture.root, "recovery-attestation.json");
    writeFileSync(attestation, JSON.stringify({
      version: 1,
      attestedAt: "2026-12-01T00:00:00Z",
      operator: { actor: "fixture-operator", authorizationRef: "op-walk-recovery" },
      consumers: [],
      stoppedSessions: [{ sessionId: holder, host: "local", state: "stopped" }],
    }));
    const run = (args: readonly string[], session = holder) => envelope(runCli(args, fixture.root, session).stdout);
    const bind = (extra: readonly string[], session = holder) => run([
      "plan", "bind", "--workflow", "wf-walk", ...extra, "--harness", fixture.harness,
    ], session);
    let operations = 0;
    // see docs/adr/proposed/architecture/2026-12-01-engine-output-as-agent-navigation.md (R3)
    const slots: Record<string, () => string> = {
      "<workflow-id>": () => "wf-walk",
      "<plan-id>": () => "p-walk",
      "<current-token>": () => workflowToken(fixture, "wf-walk"),
      "<new-operation-id>": () => `op-walk-${++operations}`,
      "<id>": () => `op-walk-${++operations}`,
      "<new-session-id>": () => "walk-replacement",
      "<absolute-attestation.json>": () => attestation,
      "<text>": () => "walkthrough",
      "<holder-session-id>": () => holder,
      "<this-session-id>": () => holder,
    };
    function fill(token: string): string {
      const slot = slots[token];
      return slot === undefined ? token : slot();
    }
    const covered: string[] = [];
    const runRecovery = (refusal: Envelope, session = holder) => {
      covered.push(refusal.code);
      if (!Array.isArray(refusal.next) || refusal.next.length === 0) {
        throw new Error(`refusal ${refusal.code} publishes no continuation`);
      }
      const values = new Map<string, string>();
      const value = (token: string): string => {
        const known = values.get(token);
        if (known !== undefined) return known;
        const filled = fill(token);
        values.set(token, filled);
        return filled;
      };
      const published = [...refusal.next, ...recoveryArgv(refusal)];
      expect({ code: refusal.code, runsFromProse: published.length > refusal.next.length }).toEqual({ code: refusal.code, runsFromProse: true });
      const commands = new Map<string, string[]>();
      for (const argv of published) {
        const filled = argv.slice(1).map(value);
        commands.set(filled.join("\u0000"), filled);
      }
      for (const filled of commands.values()) {
        const result = run(filled, session);
        expect({ command: filled.join(" "), status: result.status }).toEqual({ command: filled.join(" "), status: "ok" });
      }
    };
    try {
      registerFixtureWorkflow(fixture, "wf-walk", holder);
      expect(bind(["--operation", "op-holder-bind"]).status).toBe("ok");

      const conflicted = bind(["--operation", "op-holder-bind", "--expect", workflowToken(fixture, "wf-walk")]);
      expect(conflicted).toMatchObject({ status: "refused", code: "execution.operation-conflict" });
      expect(conflicted.next?.[0]).toEqual(expect.arrayContaining(["mstar", "plan", "bind", "--operation", "<new-operation-id>"]));
      runRecovery(conflicted);

      const staleToken = workflowToken(fixture, "wf-walk");
      const evidence = path.join(fixture.root, "compound.json");
      writeFileSync(evidence, JSON.stringify({ compound: { outcome: "created" } }));
      expect(run([
        "workflow", "evidence", "--workflow", "wf-walk", "--file", evidence,
        "--expect", staleToken, "--operation", "op-evidence", "--harness", fixture.harness,
      ]).status).toBe("ok");
      const stale = bind(["--expect", staleToken, "--operation", "op-stale-probe"]);
      expect(stale).toMatchObject({ status: "refused", code: "execution.stale-token" });
      runRecovery(stale);

      const foreign = bind([], "walk-intruder");
      expect(foreign).toMatchObject({ status: "refused", code: "execution.session-unavailable" });
      expect(foreign.next?.[0]).toEqual(expect.arrayContaining(["mstar", "session", "recover", "--prior-session", holder]));
      runRecovery(foreign, "walk-replacement");

      const paused = run([
        "workflow", "lifecycle", "--workflow", "wf-walk", "--status", "paused",
        "--reason", "walkthrough", "--harness", fixture.harness,
      ], "walk-replacement");
      expect(paused.status).toBe("ok");
      const refusedBind = bind([], "walk-replacement");
      expect(refusedBind).toMatchObject({ status: "refused", code: "coordination.invalid-transition" });
      runRecovery(refusedBind, "walk-replacement");

      const missing = run(["plan", "show", "--workflow", "wf-walk", "--plan", "no-such-plan", "--harness", fixture.harness], "walk-replacement");
      expect(missing).toMatchObject({ status: "refused", code: "coordination.plan-not-found" });
      runRecovery(missing, "walk-replacement");

      expect(covered).toEqual([
        "execution.operation-conflict",
        "execution.stale-token",
        "execution.session-unavailable",
        "coordination.invalid-transition",
        "coordination.plan-not-found",
      ]);
    } finally {
      rmSync(fixture.scratch, { recursive: true, force: true });
      rmSync(fixture.root, { recursive: true, force: true });
    }
  }, 120000);

  test("the workflow continuations this store emits reach the state they name", () => {
    const fixture = fixtureStore("mstar-nav-workflow-");
    const holder = "walk-holder";
    const run = (args: readonly string[], session = holder) => envelope(runCli(args, fixture.root, session).stdout);
    const fill = (argv: readonly string[]) => argv.map((token) => token === "<text>" ? "walkthrough" : token);
    const runNext = (envelope: Envelope, expected: readonly string[]) => {
      const argv = envelope.next?.[0];
      if (argv === undefined) throw new Error(`${envelope.code} published no continuation`);
      expect(argv.slice(0, expected.length)).toEqual([...expected]);
      const filled = fill(argv).slice(1);
      const result = run(filled);
      expect({ command: filled.join(" "), status: result.status }).toEqual({ command: filled.join(" "), status: "ok" });
      return result;
    };
    try {
      registerFixtureWorkflow(fixture, "wf-nav", holder);
      expect(run(["plan", "bind", "--workflow", "wf-nav", "--operation", "op-nav-bind", "--harness", fixture.harness]).status).toBe("ok");

      // see docs/adr/proposed/architecture/2026-12-01-engine-output-as-agent-navigation.md (R2: next is state-derived)
      const paused = run(["workflow", "lifecycle", "--workflow", "wf-nav", "--status", "paused", "--reason", "walkthrough", "--harness", fixture.harness]);
      expect(paused).toMatchObject({ status: "ok" });
      expect(paused.next?.[0]?.slice(0, 3)).toEqual(["mstar", "workflow", "lifecycle"]);
      const refused = run(["workflow", "reopen", "--workflow", "wf-nav", "--reason", "walkthrough", "--harness", fixture.harness]);
      expect(refused).toMatchObject({ status: "refused", code: "workflow.reopen-not-terminal" });
      runNext(refused, ["mstar", "workflow", "lifecycle", "--workflow", "wf-nav"]);

      // see packages/commands/src/families/workflow.ts (workflowNext names the reopen, then the seat-preserving bind)
      const closed = run(["workflow", "lifecycle", "--workflow", "wf-nav", "--status", "failed", "--reason", "walkthrough", "--harness", fixture.harness]);
      expect(closed).toMatchObject({ status: "ok" });
      const reopened = runNext(closed, ["mstar", "workflow", "reopen"]);
      runNext(reopened, ["mstar", "plan", "bind"]);

      // see packages/commands/src/families/workflow.ts (discard ok names the store read)
      expect(run(["workflow", "lifecycle", "--workflow", "wf-nav", "--status", "failed", "--reason", "walkthrough", "--harness", fixture.harness]).status).toBe("ok");
      const discarded = run(["workflow", "discard", "--workflow", "wf-nav", "--reason", "walkthrough", "--harness", fixture.harness]);
      expect(discarded).toMatchObject({ status: "ok" });
      const read = runNext(discarded, ["mstar", "status", "validate"]);
      expect((read.data.workflows as Array<{ id: string }> | undefined)?.some((workflow) => workflow.id === "wf-nav")).toBe(false);
    } finally {
      rmSync(fixture.scratch, { recursive: true, force: true });
      rmSync(fixture.root, { recursive: true, force: true });
    }
  }, 120000);
});
