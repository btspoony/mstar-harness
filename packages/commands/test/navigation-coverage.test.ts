import { afterAll, describe, expect, test } from "bun:test";
import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { ensureCollaborationAuthority } from "@mstar-harness/engine/application";
import { initializeStore } from "@mstar-harness/engine/kernel";
import { executeCommand, getCommandDefinitions } from "../src/definitions.js";
import { refusalEnvelope } from "../src/envelope.js";
import { unexpectedThrowFailure } from "../src/families/family-refusal.js";
import { statusRead, withNavigation } from "../src/families/navigation.js";
import { OUTCOME_CLASSIFICATION, validateOutcomeClassification, withClassifiedNavigation } from "../src/navigation-coverage.js";
import type { CommandEnvelope, InvocationContext } from "../src/types.js";
import { planFrontMatter } from "../../engine/src/plan-frontmatter.test-support.js";

const roots: string[] = [];
afterAll(() => {
  for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true });
});

function invocation(cwd: string, sessionId = "nav-session"): InvocationContext {
  return {
    cwd,
    controlRoot: null,
    sessionId,
    versions: { engine: null, cli: null, plugin: null, host: null, platform: null },
    signal: new AbortController().signal,
    effects: {
      readInput: async () => "",
      spawn: async () => ({ exitCode: 0, signal: null, stdout: "", stderr: "" }),
      startDashboard: async () => { throw new Error("unused"); },
      startView: async () => { throw new Error("unused"); },
      openBrowser: async () => { throw new Error("unused"); },
    },
  };
}

function tempRoot(prefix: string): string {
  const root = mkdtempSync(join(tmpdir(), prefix));
  roots.push(root);
  return root;
}

function gitHarnessRoot(): string {
  const root = tempRoot("nav-coverage-harness-");
  execFileSync("git", ["init", "-q", "-b", "main"], { cwd: root, stdio: "ignore" });
  mkdirSync(join(root, ".mstar"));
  return root;
}

type Fixture = Readonly<{ base: string; harness: string; workflow: string }>;

async function reportFixture(workflowId: string): Promise<Fixture> {
  const base = tempRoot("nav-coverage-fixture-");
  execFileSync("git", ["init", "-q", "-b", "main"], { cwd: base, stdio: "ignore" });
  execFileSync("git", ["-c", "user.email=t@t", "-c", "user.name=t", "commit", "-q", "--allow-empty", "-m", "init"], { cwd: base });
  writeFileSync(join(base, ".mstarc"), `[collaboration]\nmode=local\nrepo_id=fixture-${base.toLowerCase().replace(/[^a-z0-9._-]+/g, "-").slice(-110)}\n`);
  const harness = join(base, ".mstar");
  mkdirSync(join(harness, "plans"), { recursive: true });
  const declared = planFrontMatter(workflowId, "# Anchor plan\n", {
    delivery_kind: "verification/report-only",
    working_branch: "feature/report",
    main_worktree_branch: "main",
  });
  writeFileSync(
    join(harness, "plans", `${workflowId}.md`),
    declared.replace(/^status:/m, "completion_policy: report: plans/plan-anchor-report.md\nstatus:"),
  );
  (await initializeStore({ harnessDir: harness })).close();
  await ensureCollaborationAuthority({ harnessDir: harness });
  return { base, harness, workflow: workflowId };
}

function reportPlanInput(fixture: Fixture): Record<string, unknown> {
  return {
    planFile: join(fixture.harness, "plans", `${fixture.workflow}.md`),
    plan: fixture.workflow,
    deliveryKind: "verification/report-only",
    completionPolicy: "report: plans/plan-anchor-report.md",
    harness: fixture.harness,
  };
}

function okEnvelope(): CommandEnvelope<unknown> {
  return { version: 1, command: "synthetic.ok", status: "ok", code: "synthetic.ok", exitCode: 0, data: {} };
}

function expectOutcomeCell(envelope: CommandEnvelope, cell: (typeof OUTCOME_CLASSIFICATION)[string]["ok"]): void {
  if (typeof cell === "string") {
    expect(envelope.next).toBeUndefined();
    expect(envelope.details?.navigation).toMatchObject({ reason: cell });
  } else {
    expect(envelope.next?.[0]).toEqual([...cell]);
  }
}

describe("withNavigation policy", () => {
  test("turns an unresolvable named root into a terminal reason and never publishes an empty next", () => {
    const root = tempRoot("nav-coverage-empty-");
    const unresolved = withNavigation(okEnvelope(), { next: [["mstar", "status", "validate"]] }, { cwd: root, harness: "" });
    expect(unresolved.next).toBeUndefined();
    expect(unresolved.details?.navigation).toMatchObject({ reason: "root-unresolved" });
    expect(unresolved.details?.next).toBeUndefined();
    expect(statusRead({ cwd: root, harness: "" }, ["mstar", "status", "validate"])).toBeUndefined();

    // see packages/commands/src/families/navigation.ts (withNavigation) — a continuation builder must never publish next: [].
    expect(() => withNavigation(okEnvelope(), { next: [] }, { cwd: root })).toThrow(/at least one argv/);
  });

  test("publishes details.navigation without argv and strips the retired details.next key", () => {
    const envelope = {
      ...okEnvelope(),
      next: [["mstar", "plan", "show"]],
      details: { next: ["mstar", "legacy"], keep: true },
    } as CommandEnvelope;
    const terminal = withNavigation(envelope, { terminal: { reason: "caller-decides", detail: "choose from the read output" } }, { cwd: process.cwd() });
    expect(terminal.next).toBeUndefined();
    expect(terminal.details).toEqual({
      keep: true,
      navigation: { reason: "caller-decides", detail: "choose from the read output" },
    });
  });

  test("scopes a resolvable continuation argv with the resolved harness root", () => {
    const root = gitHarnessRoot();
    const resolved = withNavigation(okEnvelope(), { next: [["mstar", "status", "validate"]] }, { cwd: root, harness: ".mstar" });
    expect(resolved.next).toEqual([["mstar", "status", "validate", "--harness", join(root, ".mstar")]]);
    expect(resolved.details?.navigation).toBeUndefined();
  });
});

describe("live outcome inventory", () => {
  test("classifies the canonical catalogue and refuses an unclassified synthetic family", () => {
    const definitions = getCommandDefinitions();
    expect(() => validateOutcomeClassification(definitions)).not.toThrow();
    const base = definitions[0]!;
    const synthetic = {
      ...base,
      id: "synthetic.family",
      cli: { ...base.cli, path: ["synthetic", "family"] as const },
    };
    expect(() => validateOutcomeClassification([...definitions, synthetic as typeof base])).toThrow(/synthetic\.family/);
    expect(() => validateOutcomeClassification(definitions, {
      ...OUTCOME_CLASSIFICATION,
      "synthetic.extra": { ok: "caller-decides", refused: "caller-decides" },
    })).toThrow(/synthetic\.extra/);
    expect(() => withClassifiedNavigation(
      { version: 1, command: "synthetic.unclassified", status: "refused", code: "synthetic.refused", exitCode: 1, message: "no" },
      { cwd: process.cwd() },
    )).toThrow(/unclassified command outcome/);
    const staticRefused = {
      ...OUTCOME_CLASSIFICATION,
      schema: { ok: "caller-decides", refused: ["mstar", "status", "validate"] },
    } as unknown as typeof OUTCOME_CLASSIFICATION;
    expect(() => validateOutcomeClassification(definitions, staticRefused)).toThrow(/refused must be a TerminalReason/);
  });

  test("terminal registry actions publish typed details.navigation with producer recovery_authoritative", () => {
    const envelope = refusalEnvelope({
      command: "store.collaboration.withdraw",
      status: "refused",
      code: "collaboration.cutover-conflict",
      exitCode: 1,
      message: "the manifest belongs to another release",
      recovery: "stale producer sentence",
      details: { recovery_authoritative: true },
    });
    expect(envelope.next).toBeUndefined();
    expect(envelope.details?.navigation).toEqual({
      reason: "caller-decides",
      detail: "store.collaboration.withdraw: the next step depends on the outcome facts the caller reads",
      action: { kind: "terminal", reason: "cutover-manifest-foreign" },
    });
    const wrapped = withClassifiedNavigation(envelope, { cwd: process.cwd() });
    expect(wrapped.next).toBeUndefined();
    expect(wrapped.details?.navigation).toEqual(envelope.details?.navigation);
    const providerlessEnvelope: CommandEnvelope = {
      version: 1,
      command: "store.collaboration.withdraw",
      status: "refused",
      code: "collaboration.cutover-conflict",
      exitCode: 1,
      message: "foreign manifest",
      details: { recovery_authoritative: true },
    };
    const providerless = withClassifiedNavigation(providerlessEnvelope, { cwd: process.cwd() });
    expect(providerless.next).toBeUndefined();
    expect(providerless.details?.navigation).toMatchObject({
      reason: "caller-decides",
      action: { kind: "terminal", reason: "cutover-manifest-foreign" },
    });
  });

  test("schema outcomes publish their classified terminal reasons", async () => {
    const ctx = invocation(process.cwd());
    const ok = await executeCommand("schema", { command: "schema" }, ctx);
    expect(ok.status).toBe("ok");
    if (ok.status !== "ok") throw new Error(`schema ok expected, got ${ok.status}`);
    expect(ok.next).toBeUndefined();
    expect(ok.details).toMatchObject({ navigation: { reason: OUTCOME_CLASSIFICATION.schema!.ok } });

    const refused = await executeCommand("schema", { command: "absent.command" }, ctx);
    expect(refused.status).toBe("usage");
    if (refused.status !== "usage") throw new Error(`schema usage expected, got ${refused.status}`);
    expectOutcomeCell(refused, OUTCOME_CLASSIFICATION.schema!.refused);
  });

  test("session.run unregistered refusal keeps its producer-derived continuation", async () => {
    const root = tempRoot("nav-coverage-session-");
    const refused = await executeCommand("session.run", {
      workflow: "wf-missing", argv: ["true"],
    }, invocation(root, "session-identity"));
    expect(refused).toMatchObject({ status: "refused", code: "session.run-unbound" });
    expect(refused.next?.[0]).toEqual(["mstar", "plan", "run", "--plan-file", "<absolute-plan.md>"]);
  });

  test("foreign holder and suspended-session refusals derive recovery argv, never a repeated bind", () => {
    for (const details of [
      { workflow_id: "wf-a", holder: "holder-a" },
      { workflow_id: "wf-a", holder: "suspended-holder", row_state: "suspended" },
    ]) {
      const envelope: CommandEnvelope = {
        version: 1, command: "workflow.resume", status: "refused",
        code: "execution.session-unavailable", exitCode: 1, message: "held",
        details,
      };
      const wrapped = withClassifiedNavigation(envelope, { cwd: process.cwd() });
      expect(wrapped.next?.[0]).toEqual(expect.arrayContaining([
        "mstar", "workflow", "resume", "--workflow", "wf-a", "--recover", "--prior-session", details.holder,
      ]));
      expect(JSON.stringify(wrapped.next)).not.toContain("bind");
    }
  });

  test("stale CAS and already-held replay never emit a repeated bind", () => {
    const stale: CommandEnvelope = {
      version: 1, command: "workflow.resume", status: "refused",
      code: "execution.header-revision-conflict", exitCode: 1, message: "stale revision",
      details: { workflow_id: "wf-a", status: "completed" },
    };
    const staleWrapped = withClassifiedNavigation(stale, { cwd: process.cwd() });
    expect(staleWrapped.next).toBeUndefined();
    expect(staleWrapped.details?.navigation).toMatchObject({ reason: "caller-decides" });
    expect(JSON.stringify(staleWrapped)).not.toContain("bind");

    const replayNext = [["mstar", "plan", "status", "--workflow", "wf-a", "--plan", "<plan-id>"]];
    const replay: CommandEnvelope = {
      version: 1, command: "workflow.resume", status: "ok", code: "workflow.resume.ok", exitCode: 0,
      data: { replayed: true, status: "running" }, next: replayNext,
    };
    const replayWrapped = withClassifiedNavigation(replay, { cwd: process.cwd() });
    expect(replayWrapped.next).toEqual(replayNext);
    expect(JSON.stringify(replayWrapped)).not.toContain("bind");
  });

  test("an unexpected no-code failure retains all five failure facts", () => {
    const failure = unexpectedThrowFailure("synthetic.command", new Error("boom"), invocation(process.cwd()));
    expect(failure).toMatchObject({
      status: "error",
      code: "command.internal",
      category: "internal",
      cause: "command.internal",
      commitState: "unknown",
      retryable: false,
    });
    expect((failure as { diagnosticId?: string }).diagnosticId).toEqual(expect.any(String));
  });
});

describe("existing navigation defects", () => {
  test("recovery success publishes its continuation", async () => {
    const fixture = await reportFixture("recover-nav");
    const holder = invocation(fixture.base, "holder-session");
    const registered = await executeCommand("plan.run", reportPlanInput(fixture), holder);
    expect(registered.status).toBe("ok");
    for (const status of ["InProgress", "InReview"]) {
      const stepped = await executeCommand("plan.progress", {
        workflow: fixture.workflow, plan: fixture.workflow,
        progress: { status, summary: "fixture step", evidence_paths: [] }, harness: fixture.harness,
      }, holder);
      expect(stepped.status).toBe("ok");
    }
    for (const file of ["qc.md", "qc-consolidated.md", "acceptance.md"]) {
      writeFileSync(join(fixture.harness, "plans", file), "# fixture evidence\n");
    }
    const evidence = join(fixture.harness, "plans", "completion.json");
    writeFileSync(evidence, JSON.stringify({
      qc: { decision: "Approve", reports: [join(fixture.harness, "plans", "qc.md")], consolidated: join(fixture.harness, "plans", "qc-consolidated.md") },
      acceptance: { gate: "pm-acceptance", decision: "pass", report: join(fixture.harness, "plans", "acceptance.md") },
    }));
    const done = await executeCommand("plan.done", {
      workflow: fixture.workflow, plan: fixture.workflow, file: evidence, operation: "done-recover-nav", harness: fixture.harness,
    }, holder);
    expect(done.status).toBe("ok");
    const recovered = await executeCommand("workflow.resume", {
      workflow: fixture.workflow, recover: true, priorSession: "holder-session",
      reason: "fixture recovery", operation: "recover-nav", harness: fixture.harness,
    }, invocation(fixture.base, "recovery-session"));
    expect(recovered.status).toBe("ok");
    expect(recovered.next?.[0]).toEqual([
      "mstar", "plan", "status", "--workflow", fixture.workflow, "--plan", "<plan-id>", "--harness", fixture.harness,
    ]);
  });

  test("terminal adoption reaches its status-specific continuation instead of the reopen bind branch", async () => {
    const fixture = await reportFixture("adopt-nav");
    const holder = invocation(fixture.base, "adopt-holder");
    const registered = await executeCommand("plan.run", reportPlanInput(fixture), holder);
    expect(registered.status).toBe("ok");
    const closed = await executeCommand("workflow.close", {
      workflow: fixture.workflow, outcome: "failed", reason: "fixture terminal", harness: fixture.harness,
    }, holder);
    expect(closed.status).toBe("ok");
    const adopted = await executeCommand("workflow.resume", {
      workflow: fixture.workflow, adopt: true, reason: "fixture adoption", operation: "adopt-nav", harness: fixture.harness,
    }, invocation(fixture.base, "adopter-session"));
    expect(adopted.status).toBe("ok");
    expect(adopted.next?.[0]).toEqual([
      "mstar", "workflow", "resume", "--workflow", fixture.workflow, "--reason", "<text>", "--harness", fixture.harness,
    ]);
  });
});
