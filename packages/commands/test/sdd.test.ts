import { afterEach, describe, expect, test } from "bun:test";
import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { ensureCollaborationAuthority } from "@mstar-harness/engine/application";
import { initializeStore } from "@mstar-harness/engine/kernel";
import {
  createExecutionWorkflow,
  readExecutionState,
  readResumeCheckpoint,
  resolveSddExecutionContext,
  SddScriptError,
} from "@mstar-harness/engine/workflow";
import { planFrontMatter } from "../../engine/src/plan-frontmatter.test-support.js";
import { failed } from "../src/families/sdd.js";
import { executeCommand, getCommandDefinitions, getCommandSchemas, getSddCommandDefinitions } from "../src/index.js";
import type { CommandDefinition, CommandEnvelope, InvocationContext } from "../src/types.js";
import { assertClassifiedEnvelope, assertFamilyInventory, assertWrapperOutcome } from "./navigation-family.test-support.js";

const roots: string[] = [];
afterEach(() => {
  for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true });
});

function tempDir(prefix: string): string {
  const dir = mkdtempSync(join(tmpdir(), prefix));
  roots.push(dir);
  return dir;
}

function invocation(cwd: string): InvocationContext {
  return {
    cwd,
    controlRoot: null,
    versions: { engine: null, cli: "test", plugin: null, host: null, platform: "test" },
    signal: new AbortController().signal,
    effects: {
      async readInput() { return ""; },
      async spawn() { return { exitCode: 1, signal: null, stdout: "", stderr: "" }; },
      async startDashboard() { throw new Error("dashboard effect unavailable"); },
      async startView() { throw new Error("view effect unavailable"); },
      async openBrowser() { throw new Error("browser effect unavailable"); },
      writeStderr() {},
    },
  };
}

function command(id: string): CommandDefinition {
  const definition = getSddCommandDefinitions().find((candidate) => candidate.id === id);
  if (!definition) throw new Error(`missing command definition ${id}`);
  return definition;
}

function git(args: string[], cwd: string): string {
  return execFileSync("git", args, { cwd, encoding: "utf8" }).trim();
}

function recoveryOf(envelope: CommandEnvelope): string | undefined {
  if (envelope.status === "ok") return undefined;
  return typeof envelope.details?.recovery === "string" ? envelope.details.recovery : undefined;
}

function okData(envelope: CommandEnvelope): unknown {
  if (envelope.status !== "ok") throw new Error(`expected an ok envelope, received ${envelope.status}: ${envelope.message}`);
  return envelope.data;
}

const PLAN_ID = "plan-resume";

type ResumeFixture = { feature: string; harnessDir: string; sddDir: string; contextFile: string };

async function resumeFixture(opts: { planId?: string; planBody?: string; collaboration?: boolean } = {}): Promise<ResumeFixture> {
  const planId = opts.planId ?? PLAN_ID;
  const root = tempDir("sdd-command-");
  const primary = join(root, "primary");
  mkdirSync(primary);
  git(["init", "-q"], primary);
  git(["checkout", "-q", "-b", "main"], primary);
  git(["config", "user.email", "sdd-command-test@example.com"], primary);
  git(["config", "user.name", "SDD Command Test"], primary);
  writeFileSync(join(primary, "sentinel.txt"), "base\n");
  git(["add", "-A"], primary);
  git(["commit", "-q", "-m", "base"], primary);
  if (opts.collaboration) {
    writeFileSync(
      join(primary, ".mstarc"),
      `[collaboration]\nmode=local\nrepo_id=fixture-${primary.toLowerCase().replace(/[^a-z0-9._-]+/g, "-").slice(-110)}\n`,
    );
  }
  const workingBranch = `feature/${planId}`;
  const feature = join(root, "feature");
  git(["worktree", "add", "-q", "-b", workingBranch, feature], primary);
  const control = join(root, "control");
  git(["worktree", "add", "-q", "-b", "codex/integration", control], primary);

  const harnessDir = join(control, ".mstar");
  const planFile = join(harnessDir, "plans", `${planId}.md`);
  mkdirSync(dirname(planFile), { recursive: true });
  writeFileSync(
    planFile,
    planFrontMatter(
      planId,
      opts.planBody ?? "## Task 1: first\n\n- one\n\n## Task 2: second\n\n- two\n\n## Task 3: third\n\n- three\n",
      { working_branch: workingBranch },
    ),
  );
  const sddDir = join(harnessDir, "sdd", planId);
  mkdirSync(sddDir, { recursive: true });

  const storeContext = { harnessDir };
  (await initializeStore(storeContext)).close();
  if (opts.collaboration) await ensureCollaborationAuthority(storeContext);
  await createExecutionWorkflow(
    { harnessDir, caller: { sessionId: "resume-test", role: "coordinator", workflowId: "wf-resume" } },
    {
      entry: { id: "wf-resume", type: "plan", status: "running", started_at: "2026-12-10T00:00:00.000Z", dir: "workflows/wf-resume" } as never,
      snapshot: {
        schema_version: 1,
        id: "wf-resume",
        type: "plan",
        status: "running",
        started_at: "2026-12-10T00:00:00.000Z",
        updated_at: "2026-12-10T00:00:00.000Z",
        delivery_kind: "development",
        plans: [{ id: planId, title: planId, file: `plans/${planId}.md`, status: "Todo" }],
      } as never,
      expected: (await readExecutionState(storeContext)).token,
      operationId: "seed-resume-workflow",
    },
  );

  const contextFile = join(root, "context.json");
  writeFileSync(contextFile, JSON.stringify({ planId, controlHarnessRoot: harnessDir, featureCwd: feature, workingBranch, planFile, sddDir }));
  return { feature, harnessDir, sddDir, contextFile };
}

function writeProgress(f: ResumeFixture, ...lines: string[]): void {
  writeFileSync(join(f.sddDir, "progress.md"), `${lines.join("\n")}\n`);
}

function runVerb(id: "sdd.checkpoint" | "sdd.resume", f: ResumeFixture, input: Record<string, unknown>): Promise<CommandEnvelope> {
  return command(id).execute(input, invocation(f.feature)) as Promise<CommandEnvelope>;
}

describe("SDD command family", () => {
  test("SDD refusal preserves engine code, custom exit code, and usage envelope metadata", () => {
    const refused = failed("sdd.check-context", Object.assign(new Error("engine SDD refusal detail"), { code: "sdd.engine-refused" }));
    expect(refused).toMatchObject({ status: "refused", code: "sdd.engine-refused" });
    expect(refused.message.split("\n", 1)[0]).toBe("engine SDD refusal detail");
    expect(refused.details).toHaveProperty("helpRoute");

    const exit3 = failed("sdd.task-brief", new SddScriptError("task 3 not found in the plan document", 3));
    expect(exit3).toMatchObject({ status: "refused", code: "sdd.task-brief.refused", exitCode: 3 });
    expect(exit3.message.split("\n")[0]).toBe("task 3 not found in the plan document");
    expect(exit3.message).toContain("Help: mstar sdd task-brief --help");
    expect(exit3.details).toMatchObject({ helpRoute: "mstar sdd task-brief --help" });

    const usage = failed("sdd.workspace", new SddScriptError("PLAN_ID is required", 2));
    expect(usage).toMatchObject({ status: "usage", code: "usage", exitCode: 2 });
    expect(usage.message.split("\n")[0]).toBe("PLAN_ID is required");
    expect(usage.details).toMatchObject({
      helpRoute: "mstar sdd workspace --help",
      recovery: "Run mstar sdd workspace --help and correct the flagged input. Owning skill: mstar-sdd.",
    });
  });

  test("admission names the inputs each SDD command actually requires", () => {
    const byId = new Map(getCommandSchemas(getSddCommandDefinitions()).map((descriptor) => [descriptor.id, descriptor]));
    expect(byId.get("sdd.workspace")?.required).toEqual(["planId"]);
    expect(byId.get("sdd.task-brief")?.required).toEqual(["planFile", "taskNumber"]);
    expect(byId.get("sdd.review-package")?.required).toEqual(["base", "head"]);
    expect(byId.get("sdd.check-context")?.required).toEqual(["context", "kind"]);
    const document = byId.get("sdd.task-brief")?.payloadSchemas.contextDocument as {
      required?: string[];
      properties?: Record<string, { type?: string }>;
    };
    expect(document.required?.slice().sort()).toEqual([
      "controlHarnessRoot", "featureCwd", "planFile", "planId", "sddDir", "workingBranch",
    ]);
    expect(document.properties?.planId?.type).toBe("string");
    expect(document.properties?.featureCwd?.type).toBe("string");
    expect(byId.get("sdd.workspace")?.payloadSchemas.contextDocument).toBeUndefined();
  });

  test("missing task-brief inputs and invalid task number are refused together", async () => {
    const root = tempDir("commands-sdd-missing-");
    const admitted = await executeCommand("sdd.task-brief", {}, invocation(root));
    const direct = await command("sdd.task-brief").execute({}, invocation(root));
    for (const result of [admitted, direct]) {
      expect(result).toMatchObject({ status: "usage", code: "command.invalid-input", exitCode: 2 });
      if (result.status !== "usage") throw new Error("expected usage");
      expect((result.details?.diagnostics as { path?: string }[]).map((entry) => entry.path).sort()).toEqual(["planFile", "taskNumber"]);
    }

    const badNum = await executeCommand("sdd.task-brief", { taskNumber: "abc" }, invocation(root));
    expect(badNum).toMatchObject({ status: "usage", code: "command.invalid-input", exitCode: 2 });
    if (badNum.status !== "usage") throw new Error("expected usage");
    const diagnostics = badNum.details?.diagnostics as { path?: string; message: string }[];
    expect(diagnostics.map((entry) => entry.path).sort()).toEqual(["planFile", "taskNumber"]);
    expect(diagnostics.find((entry) => entry.path === "taskNumber")?.message).toContain("positive integer");
  });

  test("a context document reports every invalid field together", async () => {
    const root = tempDir("commands-sdd-context-shape-");
    const contextFile = join(root, "context.json");
    writeFileSync(contextFile, JSON.stringify({
      planId: "", workingBranch: "feature", controlHarnessRoot: "relative", featureCwd: "", planFile: "relative/plan.md",
    }));
    const result = await executeCommand("sdd.check-context", { context: contextFile, kind: "source" }, invocation(root));
    expect(result).toMatchObject({ status: "usage", code: "command.invalid-input", exitCode: 2 });
    if (result.status !== "usage") throw new Error("expected usage");
    const diagnostics = result.details?.diagnostics as { path?: string; message: string }[];
    expect(diagnostics.map((entry) => entry.path).sort()).toEqual([
      "controlHarnessRoot", "featureCwd", "planFile", "planId", "sddDir",
    ]);
    expect(diagnostics.find((entry) => entry.path === "planId")?.message).toContain("non-empty");
    expect(diagnostics.find((entry) => entry.path === "controlHarnessRoot")?.message).toContain("absolute");
  });

  test("registers every sdd identity except sdd exec", () => {
    expect(getSddCommandDefinitions().map(({ id }) => id)).toEqual([
      "sdd.workspace", "sdd.task-brief", "sdd.review-package", "sdd.check-context", "sdd.checkpoint", "sdd.resume",
    ]);
  });

  test("derived context copy ignores unrelated caller fields", async () => {
    const f = await resumeFixture({ planId: "plan", planBody: "# plan\n", collaboration: true });
    const previousCwd = process.cwd();
    try {
      const declared = {
        planId: "plan",
        controlHarnessRoot: f.harnessDir,
        featureCwd: f.feature,
        workingBranch: "feature/plan",
        planFile: join(f.harnessDir, "plans", "plan.md"),
        sddDir: f.sddDir,
        untrustedCaller: { sessionId: "not-an-identity" },
      };
      writeFileSync(f.contextFile, JSON.stringify(declared));
      process.chdir(f.feature);
      const derived = await resolveSddExecutionContext(declared as never);
      expect(derived).not.toBe(declared);
      expect(Object.keys(derived).sort()).toEqual([
        "controlHarnessRoot", "featureCwd", "planFile", "planId", "sddDir", "workingBranch",
      ]);
      expect(await command("sdd.check-context").execute({ context: f.contextFile, kind: "source" }, invocation(f.feature)))
        .toMatchObject({ status: "ok", data: { kind: "source", planId: "plan" } });
    } finally {
      process.chdir(previousCwd);
    }
  });

  test("the SDD adapter classifies an uncoded throw with the abort fact", () => {
    const ctx = { cwd: process.cwd(), controlRoot: null, versions: { engine: null, cli: null, plugin: null, host: null, platform: null }, signal: new AbortController().signal, effects: {} } as never;
    expect(failed("sdd.workspace", new Error("boom"), ctx)).toMatchObject({
      status: "error", code: "command.internal", category: "internal", cause: "command.internal", commitState: "unknown", retryable: false,
    });
    expect(failed("sdd.workspace", new Error("boom"), { ...(ctx as object), signal: AbortSignal.abort() } as never)).toMatchObject({
      status: "error", code: "command.cancelled", category: "state", cause: "command.cancelled", commitState: "unknown", message: "cancelled",
    });
  });
});

// see packages/commands/src/gate-registry.ts — selector names preserved verbatim.
describe("sdd checkpoint / resume command contracts", () => {
  test("refuses a started boundary while an operation is unsettled, with a settle route", async () => {
    const f = await resumeFixture();
    await runVerb("sdd.checkpoint", f, { context: f.contextFile, phase: "started" });
    const envelope = await runVerb("sdd.checkpoint", f, { context: f.contextFile, phase: "started" });
    expect(envelope).toMatchObject({ status: "refused", code: "resume.ambiguous-operation", exitCode: 1 });
    expect(recoveryOf(envelope)).toContain("mstar sdd checkpoint --context <context> --phase settled");
    expect(recoveryOf(envelope)).toContain("--outcome capped");
  });

  test.each([
    ["missing --phase", {}, "command.invalid-input", undefined],
    ["invalid --outcome", { phase: "settled", outcome: "finished" }, "command.invalid-input", undefined],
    ["settle without --operation", { phase: "settled", task: "2", outcome: "completed" }, "usage", "pass --operation <id>"],
    ["settle wrong task", { phase: "settled", task: "3", outcome: "completed" }, "usage", "belongs to task 1"],
  ] as const)("checkpoint schema/usage refusal: %s", async (_label, extra, code, messageFragment) => {
    const f = await resumeFixture();
    let input: Record<string, unknown> = { context: f.contextFile, ...extra };
    if (_label === "settle wrong task") {
      const started = okData(await runVerb("sdd.checkpoint", f, { context: f.contextFile, phase: "started" })) as {
        checkpoint: { operation: { id: string } };
      };
      input = { ...input, operation: started.checkpoint.operation.id };
    }
    const envelope = await runVerb("sdd.checkpoint", f, input);
    expect(envelope).toMatchObject({ status: "usage", code });
    if (messageFragment !== undefined) expect(envelope.message).toContain(messageFragment);
  });

  test("refuses to resume on an unreadable progress ledger and preserves the checkpoint", async () => {
    const f = await resumeFixture();
    writeProgress(f, "Task 1: complete (aaaaaaa..bbbbbbb, review clean, review: task-1-review.md)");
    okData(await runVerb("sdd.checkpoint", f, { context: f.contextFile, phase: "started" }));
    const before = readResumeCheckpoint(realpathSync(f.sddDir));
    rmSync(join(f.sddDir, "progress.md"));
    mkdirSync(join(f.sddDir, "progress.md"));

    const resumed = await runVerb("sdd.resume", f, { context: f.contextFile });
    expect(resumed).toMatchObject({ status: "refused", code: "resume.ledger-unreadable" });
    expect(resumed.message).toContain(join(realpathSync(f.sddDir), "progress.md"));
    expect(recoveryOf(resumed)).toContain("Restore read access");
    expect(readResumeCheckpoint(realpathSync(f.sddDir))).toEqual(before);

    const checkpoint = await runVerb("sdd.checkpoint", f, { context: f.contextFile, phase: "started", task: "1", operation: "op-2" });
    expect(checkpoint).toMatchObject({ status: "refused", code: "resume.ledger-unreadable" });
    expect(recoveryOf(checkpoint)).toContain("progress.md");
    expect(recoveryOf(checkpoint)).toContain("saved checkpoint is preserved");
    expect(readResumeCheckpoint(realpathSync(f.sddDir))).toEqual(before);
  });

  test("corrupt checkpoint requires --reset --reconciled and foreign context refuses cleanly", async () => {
    const f = await resumeFixture();
    writeProgress(f, "Task 1: complete (aaaaaaa..bbbbbbb, review clean, review: task-1-review.md)");
    writeFileSync(join(f.sddDir, "resume-checkpoint.json"), "{ not json\n");

    const blocked = await runVerb("sdd.resume", f, { context: f.contextFile });
    expect(blocked).toMatchObject({ status: "refused", code: "resume.corrupt" });
    expect(recoveryOf(blocked)).toContain("--reset --reconciled");
    expect(await runVerb("sdd.resume", f, { context: f.contextFile, reset: true }))
      .toMatchObject({ status: "refused", code: "resume.unreconciled-corrupt" });
    expect(okData(await runVerb("sdd.resume", f, { context: f.contextFile, reset: true, reconciled: true })))
      .toMatchObject({ status: "resume", skip: [1], next: 2 });

    const foreign = join(f.feature, "context.json");
    writeFileSync(foreign, JSON.stringify({
      planId: PLAN_ID,
      controlHarnessRoot: f.harnessDir,
      featureCwd: f.feature,
      workingBranch: `feature/${PLAN_ID}`,
      planFile: join(f.harnessDir, "plans", `${PLAN_ID}.md`),
      sddDir: join(f.harnessDir, "sdd", "another-plan"),
    }));
    const mismatch = await runVerb("sdd.resume", f, { context: foreign });
    expect(mismatch.status).not.toBe("ok");
    expect(mismatch.message).toContain("another-plan");
  });

  test.each([
    ["omitted", undefined, [1, 2], 3, [3]],
    ["selected", "selected", [1], 2, [2, 3]],
    ["none", "none", [2], 1, [1, 3]],
  ] as const)("forwards taskReview (%s) on both sdd.resume and sdd.checkpoint for a mixed ledger", async (_label, taskReview, skip, next, unfinished) => {
    const f = await resumeFixture();
    writeProgress(
      f,
      "Task 1: complete (aaaaaaa..bbbbbbb, review clean, review: task-1-review.md)",
      "Task 2: complete (ccccccc..ddddddd, review mode: none)",
    );
    const policy = taskReview === undefined ? {} : { taskReview };
    expect(okData(await runVerb("sdd.resume", f, { context: f.contextFile, ...policy })))
      .toMatchObject({ skip, next, unfinished });
    expect(okData(await runVerb("sdd.checkpoint", f, { context: f.contextFile, phase: "started", ...policy })))
      .toMatchObject({ checkpoint: { version: 1, planId: PLAN_ID, position: next, unfinished, operation: { phase: "started" } } });
  });
});

describe("sdd family navigation", () => {
  test("every sdd outcome has an explicit wrapped classification and sdd.workspace refusal carries navigation", async () => {
    const ids = getCommandDefinitions().filter((definition) => definition.cli.path[0] === "sdd").map((definition) => definition.id);
    assertFamilyInventory(ids);
    for (const id of ids) assertWrapperOutcome(id);
    const result = await executeCommand("sdd.workspace", { planId: "nav-sdd" }, invocation(process.cwd()));
    expect(["ok", "refused"]).toContain(result.status);
    assertClassifiedEnvelope(result);
  });
});
