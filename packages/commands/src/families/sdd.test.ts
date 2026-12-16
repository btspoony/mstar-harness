/**
 * `sdd checkpoint` / `sdd resume` — the resumable-state verbs: a boundary write
 * under the bound SDD context, the resume read that skips only ledger-verified
 * units, the ambiguous-operation refusal, and the corrupt-checkpoint recovery.
 *
 * see skills/mstar-sdd/references/file-handoffs.md § Progress ledger
 */
import { afterEach, describe, expect, test } from "bun:test";
import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { initializeStore } from "@mstar-harness/engine/kernel";
import { createExecutionWorkflow, readExecutionState, readResumeCheckpoint, resumeCheckpointPath, resumeLockPath } from "@mstar-harness/engine/workflow";
import { planFrontMatter } from "../../../engine/src/plan-frontmatter.test-support.js";
import type { CommandDefinition, CommandEnvelope, InvocationContext } from "../types.js";
import { getSddCommandDefinitions } from "./sdd.js";
import { getCommandDefinitions, executeCommand } from "../definitions.js";
import { assertClassifiedEnvelope, assertFamilyInventory, assertWrapperOutcome } from "./navigation-family.test-support.js";

const roots: string[] = [];
afterEach(() => {
  for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true });
});

const PLAN_ID = "plan-resume";
const WORKFLOW = "wf-resume";

function git(cwd: string, args: string[]): void {
  execFileSync("git", args, { cwd, stdio: "pipe" });
}

function definitionOf(id: "sdd.checkpoint" | "sdd.resume"): CommandDefinition {
  const definition = getSddCommandDefinitions().find((candidate) => candidate.id === id);
  if (definition === undefined) throw new Error(`missing ${id}`);
  return definition;
}

function invocation(cwd: string): InvocationContext {
  return {
    cwd,
    controlRoot: null,
    versions: { engine: null, cli: "test", plugin: null, host: null, platform: "test" },
    signal: new AbortController().signal,
    effects: {
      async readInput() { return ""; },
      async spawn() { throw new Error("sdd resume verbs must not spawn a process"); },
      async startDashboard() { throw new Error("dashboard is unavailable in this test"); },
      async openBrowser() { throw new Error("browser is unavailable in this test"); },
      writeStderr() {},
    },
  };
}

type Fixture = { feature: string; harnessDir: string; sddDir: string; contextFile: string };

/**
 * Real checkouts and a real ACTIVE authority: the verbs resolve the bound
 * context through the engine, so a mocked context would prove nothing.
 *
 * see packages/commands/src/families/sdd.ts
 */
async function fixture(): Promise<Fixture> {
  const root = mkdtempSync(join(tmpdir(), "sdd-resume-command-"));
  roots.push(root);
  const primary = join(root, "primary");
  mkdirSync(primary);
  git(primary, ["init", "-q"]);
  git(primary, ["checkout", "-q", "-b", "main"]);
  git(primary, ["config", "user.email", "sdd-resume-test@example.com"]);
  git(primary, ["config", "user.name", "SDD Resume Test"]);
  writeFileSync(join(primary, "sentinel.txt"), "base\n");
  git(primary, ["add", "-A"]);
  git(primary, ["commit", "-q", "-m", "base"]);

  const workingBranch = `feature/${PLAN_ID}`;
  const feature = join(root, "feature");
  git(primary, ["worktree", "add", "-q", "-b", workingBranch, feature]);
  const control = join(root, "control");
  git(primary, ["worktree", "add", "-q", "-b", "codex/integration", control]);

  const harnessDir = join(control, ".mstar");
  mkdirSync(harnessDir, { recursive: true });
  const planFile = join(harnessDir, "plans", `${PLAN_ID}.md`);
  mkdirSync(dirname(planFile), { recursive: true });
  writeFileSync(
    planFile,
    planFrontMatter(PLAN_ID, "## Task 1: first\n\n- one\n\n## Task 2: second\n\n- two\n\n## Task 3: third\n\n- three\n", {
      working_branch: workingBranch,
    }),
  );
  const sddDir = join(harnessDir, "sdd", PLAN_ID);
  mkdirSync(sddDir, { recursive: true });

  const storeContext = { harnessDir };
  (await initializeStore(storeContext)).close();
  const token = (await readExecutionState(storeContext)).token;
  await createExecutionWorkflow(
    { harnessDir, caller: { sessionId: "resume-test", role: "coordinator", workflowId: WORKFLOW } },
    {
      entry: { id: WORKFLOW, type: "plan", status: "running", started_at: "2026-12-10T00:00:00.000Z", dir: `workflows/${WORKFLOW}` } as never,
      snapshot: {
        schema_version: 1,
        id: WORKFLOW,
        type: "plan",
        status: "running",
        started_at: "2026-12-10T00:00:00.000Z",
        updated_at: "2026-12-10T00:00:00.000Z",
        plans: [{ id: PLAN_ID, title: PLAN_ID, file: `plans/${PLAN_ID}.md`, status: "Todo" }],
      } as never,
      expected: token,
      operationId: "seed-resume-workflow",
    },
  );

  const contextFile = join(root, "context.json");
  writeFileSync(
    contextFile,
    JSON.stringify({
      planId: PLAN_ID,
      controlHarnessRoot: harnessDir,
      featureCwd: feature,
      workingBranch,
      planFile,
      sddDir,
    }),
  );
  return { feature, harnessDir, sddDir, contextFile };
}

function writeProgress(f: Fixture, ...lines: string[]): void {
  writeFileSync(join(f.sddDir, "progress.md"), `${lines.join("\n")}\n`);
}

async function run(definition: CommandDefinition, f: Fixture, input: Record<string, unknown>): Promise<CommandEnvelope> {
  // see packages/commands/src/families/sdd.ts — the family's execute owns input validation
  return definition.execute(input, invocation(f.feature)) as Promise<CommandEnvelope>;
}

/** see packages/commands/src/envelope.ts — `refusalEnvelope` stores the recovery text under details */
function recoveryOf(envelope: CommandEnvelope): string | undefined {
  if (envelope.status === "ok") return undefined;
  const recovery = envelope.details?.recovery;
  return typeof recovery === "string" ? recovery : undefined;
}

/** see packages/commands/src/envelope.ts — an ok envelope carries `data` */
function okData(envelope: CommandEnvelope): unknown {
  if (envelope.status !== "ok") throw new Error(`expected an ok envelope, received ${envelope.status}: ${envelope.message}`);
  return envelope.data;
}

type CheckpointOutput = {
  checkpointPath: string;
  checkpoint: {
    position: number;
    unfinished: number[];
    units: Array<{ task: number }>;
    operation: { id: string; task: number; phase: string; outcome?: string } | null;
  };
};

type ResumeOutput = {
  status: string;
  reason: string;
  skip: number[];
  next: number | null;
};

describe("sdd checkpoint", () => {
  test("records a started boundary under the resolved SDD directory", async () => {
    const f = await fixture();
    writeProgress(f, "Task 1: complete (aaaaaaa..bbbbbbb, review clean, review: task-1-review.md)");
    const envelope = await run(definitionOf("sdd.checkpoint"), f, { context: f.contextFile, phase: "started" });
    expect(envelope.status).toBe("ok");
    if (envelope.status !== "ok") return;
    const data = envelope.data as CheckpointOutput;
    expect(data.checkpointPath).toBe(resumeCheckpointPath(realpathSync(f.sddDir)));
    expect(data.checkpoint.position).toBe(2);
    expect(data.checkpoint.unfinished).toEqual([2, 3]);
    expect(data.checkpoint.units.map((unit) => unit.task)).toEqual([1]);
    expect(data.checkpoint.operation).toMatchObject({ phase: "started", task: 2 });
    expect(existsSync(join(realpathSync(f.sddDir), "resume-checkpoint.json"))).toBe(true);
  });

  test("settles a capped operation and leaves the unit unfinished", async () => {
    const f = await fixture();
    writeProgress(f, "Task 1: complete (aaaaaaa..bbbbbbb, review clean, review: task-1-review.md)");
    const started = await run(definitionOf("sdd.checkpoint"), f, { context: f.contextFile, phase: "started" });
    if (started.status !== "ok") throw new Error("expected a recorded boundary");
    const startedData = started.data as CheckpointOutput;
    if (startedData.checkpoint.operation === null) throw new Error("expected a recorded operation");
    const settled = await run(definitionOf("sdd.checkpoint"), f, {
      context: f.contextFile,
      phase: "settled",
      operation: startedData.checkpoint.operation.id,
      task: String(startedData.checkpoint.operation.task),
      outcome: "capped",
    });
    expect(settled.status).toBe("ok");
    if (settled.status !== "ok") return;
    const data = settled.data as CheckpointOutput;
    expect(data.checkpoint.operation).toMatchObject({ phase: "settled", outcome: "capped", task: 2 });
    expect(data.checkpoint.unfinished).toEqual([2, 3]);
  });

  test("refuses a started boundary while an operation is unsettled, with a settle route", async () => {
    const f = await fixture();
    await run(definitionOf("sdd.checkpoint"), f, { context: f.contextFile, phase: "started" });
    const envelope = await run(definitionOf("sdd.checkpoint"), f, { context: f.contextFile, phase: "started" });
    expect(envelope.status).toBe("refused");
    if (envelope.status === "ok") throw new Error("expected a refusal");
    expect(envelope.code).toBe("resume.ambiguous-operation");
    expect(envelope.exitCode).toBe(1);
    expect(recoveryOf(envelope)).toContain("mstar sdd checkpoint --context <context> --phase settled");
    expect(recoveryOf(envelope)).toContain("--outcome capped");
  });

  test("refuses to settle without the recorded operation identity", async () => {
    const f = await fixture();
    const started = await run(definitionOf("sdd.checkpoint"), f, { context: f.contextFile, phase: "started" });
    if (started.status !== "ok") throw new Error("expected a recorded boundary");
    const envelope = await run(definitionOf("sdd.checkpoint"), f, {
      context: f.contextFile,
      phase: "settled",
      task: "2",
      outcome: "completed",
    });
    expect(envelope.status).toBe("usage");
    if (envelope.status === "ok") throw new Error("expected a refusal");
    expect(envelope.message).toContain("pass --operation <id>");
  });

  test("refuses to settle a task that differs from the recorded operation", async () => {
    const f = await fixture();
    const started = await run(definitionOf("sdd.checkpoint"), f, { context: f.contextFile, phase: "started" });
    if (started.status !== "ok") throw new Error("expected a recorded boundary");
    const startedData = started.data as CheckpointOutput;
    if (startedData.checkpoint.operation === null) throw new Error("expected a recorded operation");
    const envelope = await run(definitionOf("sdd.checkpoint"), f, {
      context: f.contextFile,
      phase: "settled",
      operation: startedData.checkpoint.operation.id,
      task: "3",
      outcome: "completed",
    });
    expect(envelope.status).toBe("usage");
    if (envelope.status === "ok") throw new Error("expected a refusal");
    expect(envelope.message).toContain("belongs to task 1");
  });

  test("rejects an outcome outside the run vocabulary before any binding", async () => {
    const f = await fixture();
    const envelope = await run(definitionOf("sdd.checkpoint"), f, { context: f.contextFile, phase: "settled", outcome: "finished" });
    expect(envelope.status).toBe("usage");
    expect(envelope.code).toBe("command.invalid-input");
  });

  test("requires --phase", async () => {
    const f = await fixture();
    const envelope = await run(definitionOf("sdd.checkpoint"), f, { context: f.contextFile });
    expect(envelope.status).toBe("usage");
  });
});

describe("sdd resume", () => {
  test("resume help leaves task-review verification to the shared option help", () => {
    const resume = definitionOf("sdd.resume");
    const help = resume.cli.options.find((option) => option.key === "taskReview")?.help ?? "";
    expect(help).toContain("Omitted, each ledger row verifies the unit by its own clause");
    expect(help).toContain("`none` accepts only the no-review clause");
    expect(resume.description).toContain("Report which units resume skips");
    expect(resume.description).not.toContain("review mode: none");
    expect(resume.description).not.toContain("only declaration");
  });

  test("skips only ledger-verified units and continues at the first unfinished one", async () => {
    const f = await fixture();
    writeProgress(f, "Task 1: complete (aaaaaaa..bbbbbbb, review clean, review: task-1-review.md)");
    const started = await run(definitionOf("sdd.checkpoint"), f, { context: f.contextFile, phase: "started", task: "1", operation: "op-1" });
    if (started.status !== "ok") throw new Error("expected a recorded boundary");
    await run(definitionOf("sdd.checkpoint"), f, { context: f.contextFile, phase: "settled", task: "1", operation: "op-1", outcome: "completed" });
    const envelope = await run(definitionOf("sdd.resume"), f, { context: f.contextFile });
    expect(envelope.status).toBe("ok");
    expect(okData(envelope)).toMatchObject({ status: "resume", skip: [1], next: 2, unfinished: [2, 3] });
  });

  test("refuses to resume while an operation is recorded as started", async () => {
    const f = await fixture();
    writeProgress(f, "Task 1: complete (aaaaaaa..bbbbbbb, review clean, review: task-1-review.md)");
    await run(definitionOf("sdd.checkpoint"), f, { context: f.contextFile, phase: "started" });
    const envelope = await run(definitionOf("sdd.resume"), f, { context: f.contextFile });
    expect(envelope.status).toBe("refused");
    if (envelope.status === "ok") throw new Error("expected a refusal");
    expect(envelope.code).toBe("resume.ambiguous-operation");
    expect(recoveryOf(envelope)).toContain("--phase settled");
  });

  test("refuses a corrupt checkpoint and rebuilds it only once its effects are reconciled", async () => {
    const f = await fixture();
    writeProgress(f, "Task 1: complete (aaaaaaa..bbbbbbb, review clean, review: task-1-review.md)");
    writeFileSync(join(f.sddDir, "resume-checkpoint.json"), "{ not json\n");
    const blocked = await run(definitionOf("sdd.resume"), f, { context: f.contextFile });
    expect(blocked.status).toBe("refused");
    if (blocked.status === "ok") throw new Error("expected a refusal");
    expect(blocked.code).toBe("resume.corrupt");
    expect(recoveryOf(blocked)).toContain("--reset --reconciled");
    const unreconciled = await run(definitionOf("sdd.resume"), f, { context: f.contextFile, reset: true });
    expect(unreconciled.status).toBe("refused");
    if (unreconciled.status === "ok") throw new Error("expected a refusal");
    expect(unreconciled.code).toBe("resume.unreconciled-corrupt");
    const rebuilt = await run(definitionOf("sdd.resume"), f, { context: f.contextFile, reset: true, reconciled: true });
    expect(rebuilt.status).toBe("ok");
    expect(okData(rebuilt)).toMatchObject({ status: "resume", skip: [1], next: 2 });
  });

  test("refuses to resume past a competing process that holds the checkpoint lock", async () => {
    const f = await fixture();
    writeFileSync(resumeLockPath(f.sddDir), JSON.stringify({ pid: process.pid + 1, at: new Date().toISOString() }));
    const envelope = await run(definitionOf("sdd.checkpoint"), f, { context: f.contextFile, phase: "started" });
    expect(envelope.status).toBe("refused");
    if (envelope.status === "ok") throw new Error("expected a refusal");
    expect(envelope.code).toBe("resume.busy");
    expect(envelope.message).toContain(resumeLockPath(f.sddDir));
    expect(existsSync(resumeCheckpointPath(f.sddDir))).toBe(false);
  });

  test("refuses --reset over a recorded in-flight operation", async () => {
    const f = await fixture();
    await run(definitionOf("sdd.checkpoint"), f, { context: f.contextFile, phase: "started" });
    const envelope = await run(definitionOf("sdd.resume"), f, { context: f.contextFile, reset: true });
    expect(envelope.status).toBe("refused");
    if (envelope.status === "ok") throw new Error("expected a refusal");
    expect(envelope.code).toBe("resume.ambiguous-operation");
    expect(envelope.message).toContain("reset would discard");
  });

  test("discloses unsupported resume when no boundary was recorded", async () => {
    const f = await fixture();
    writeProgress(f, "Task 1: complete (aaaaaaa..bbbbbbb, review clean, review: task-1-review.md)");
    const envelope = await run(definitionOf("sdd.resume"), f, { context: f.contextFile });
    expect(envelope.status).toBe("ok");
    if (envelope.status !== "ok") throw new Error("expected a resume report");
    const data = envelope.data as ResumeOutput;
    expect(data.status).toBe("unsupported");
    expect(data.reason).toContain("no resume checkpoint");
    expect(data.skip).toEqual([1]);
    expect(data.next).toBe(2);
  });

  test("reads the verification marker from progress.md, not a stray review report", async () => {
    const f = await fixture();
    writeFileSync(join(f.sddDir, "task-1-review.md"), "**Task quality:** Approved\n");
    writeProgress(f, "Task 1: implementer returned DONE");
    const envelope = await run(definitionOf("sdd.resume"), f, { context: f.contextFile });
    expect(okData(envelope)).toMatchObject({ status: "unsupported", skip: [], next: 1 });
  });

  test("reports complete when every ledger unit is verified", async () => {
    const f = await fixture();
    writeProgress(
      f,
      "Task 1: complete (aaaaaaa..bbbbbbb, review mode: none)",
      "Task 2: complete (bbbbbbb..ccccccc, review mode: none)",
      "Task 3: complete (ccccccc..ddddddd, review mode: none)",
    );
    const envelope = await run(definitionOf("sdd.resume"), f, { context: f.contextFile, taskReview: "none" });
    expect(okData(envelope)).toMatchObject({ status: "complete", skip: [1, 2, 3], next: null });
  });

  test("settles an attempt from a restarted shell and keeps the origin it started with", async () => {
    const f = await fixture();
    const origin = { runId: "run-restarted", startedAt: "2026-12-10T00:00:00.000Z" };
    const prior = process.env.MSTAR_RUN_ORIGIN;
    try {
      process.env.MSTAR_RUN_ORIGIN = JSON.stringify(origin);
      const started = await run(definitionOf("sdd.checkpoint"), f, { context: f.contextFile, phase: "started", task: "1", operation: "op-1" });
      if (started.status !== "ok") throw new Error("expected a recorded boundary");
      // see skills/mstar-sdd/references/file-handoffs.md (Progress ledger) - a restarted shell inherits no origin, so the settlement keeps the attempt's saved one.
      delete process.env.MSTAR_RUN_ORIGIN;
      const settled = await run(definitionOf("sdd.checkpoint"), f, { context: f.contextFile, phase: "settled", task: "1", operation: "op-1", outcome: "capped" });
      expect(okData(settled)).toMatchObject({ checkpoint: { runId: origin.runId, startedAt: origin.startedAt } });
      expect(okData(await run(definitionOf("sdd.resume"), f, { context: f.contextFile }))).toMatchObject({ status: "resume", next: 1, origin });
    } finally {
      if (prior === undefined) delete process.env.MSTAR_RUN_ORIGIN;
      else process.env.MSTAR_RUN_ORIGIN = prior;
    }
  });

  test("refuses to resume on an unreadable progress ledger and preserves the checkpoint", async () => {
    const f = await fixture();
    writeProgress(f, "Task 1: complete (aaaaaaa..bbbbbbb, review clean, review: task-1-review.md)");
    const started = await run(definitionOf("sdd.checkpoint"), f, { context: f.contextFile, phase: "started" });
    if (started.status !== "ok") throw new Error("expected a recorded boundary");
    const before = readResumeCheckpoint(realpathSync(f.sddDir));
    rmSync(join(f.sddDir, "progress.md"));
    mkdirSync(join(f.sddDir, "progress.md"));
    const envelope = await run(definitionOf("sdd.resume"), f, { context: f.contextFile });
    expect(envelope.status).toBe("refused");
    if (envelope.status === "ok") throw new Error("expected a refusal");
    expect(envelope.code).toBe("resume.ledger-unreadable");
    expect(envelope.message).toContain(join(realpathSync(f.sddDir), "progress.md"));
    expect(recoveryOf(envelope)).toContain("Restore read access");
    expect(readResumeCheckpoint(realpathSync(f.sddDir))).toEqual(before);
    const checkpoint = await run(definitionOf("sdd.checkpoint"), f, { context: f.contextFile, phase: "started", task: "1", operation: "op-2" });
    expect(checkpoint).toMatchObject({ status: "refused", code: "resume.ledger-unreadable" });
    expect(recoveryOf(checkpoint)).toContain("progress.md");
    expect(recoveryOf(checkpoint)).toContain("saved checkpoint is preserved");
    expect(readResumeCheckpoint(realpathSync(f.sddDir))).toEqual(before);
  });

  test("verifies a `review mode: none` row under omitted and --task-review none, not under selected", async () => {
    const f = await fixture();
    writeProgress(f, "Task 1: complete (aaaaaaa..bbbbbbb, review mode: none)");
    expect(okData(await run(definitionOf("sdd.resume"), f, { context: f.contextFile }))).toMatchObject({ skip: [1], next: 2 });
    expect(okData(await run(definitionOf("sdd.resume"), f, { context: f.contextFile, taskReview: "none" }))).toMatchObject({ skip: [1], next: 2 });
    expect(okData(await run(definitionOf("sdd.resume"), f, { context: f.contextFile, taskReview: "selected" }))).toMatchObject({ skip: [], next: 1 });
  });

  test("reads each mixed-ledger row by its own clause unless --task-review narrows it (F1-7)", async () => {
    const f = await fixture();
    writeProgress(
      f,
      "Task 1: complete (aaaaaaa..bbbbbbb, review clean, review: task-1-review.md)",
      "Task 2: complete (ccccccc..ddddddd, review mode: none)",
    );
    expect(okData(await run(definitionOf("sdd.resume"), f, { context: f.contextFile }))).toMatchObject({ skip: [1, 2], next: 3, unfinished: [3] });
    expect(okData(await run(definitionOf("sdd.resume"), f, { context: f.contextFile, taskReview: "selected" }))).toMatchObject({ skip: [1], next: 2, unfinished: [2, 3] });
    expect(okData(await run(definitionOf("sdd.resume"), f, { context: f.contextFile, taskReview: "none" }))).toMatchObject({ skip: [2], next: 1, unfinished: [1, 3] });
  });

  test("keeps its refusal code when the context cannot be resolved", async () => {
    const f = await fixture();
    const foreign = join(f.feature, "context.json");
    writeFileSync(
      foreign,
      JSON.stringify({
        planId: PLAN_ID,
        controlHarnessRoot: f.harnessDir,
        featureCwd: f.feature,
        workingBranch: `feature/${PLAN_ID}`,
        planFile: join(f.harnessDir, "plans", `${PLAN_ID}.md`),
        sddDir: join(f.harnessDir, "sdd", "another-plan"),
      }),
    );
    const envelope = await run(definitionOf("sdd.resume"), f, { context: foreign });
    expect(envelope.status).not.toBe("ok");
    if (envelope.status === "ok") throw new Error("expected a refusal");
    expect(envelope.message).toContain("another-plan");
  });
});

describe("checkpoint file contract", () => {
  test("the persisted document is the reported resume state", async () => {
    const f = await fixture();
    writeProgress(f, "Task 1: complete (aaaaaaa..bbbbbbb, review mode: none)");
    const envelope = await run(definitionOf("sdd.checkpoint"), f, { context: f.contextFile, phase: "started", taskReview: "none" });
    if (envelope.status !== "ok") throw new Error("expected a recorded boundary");
    const data = envelope.data as CheckpointOutput;
    const stored: unknown = JSON.parse(readFileSync(data.checkpointPath, "utf8"));
    expect(stored).toMatchObject({ version: 1, planId: PLAN_ID, position: 2, unfinished: [2, 3], operation: { phase: "started" } });
  });
});

describe("sdd family navigation", () => {
  test("every sdd outcome has an explicit wrapped classification", () => {
    const ids = getCommandDefinitions().filter((definition) => definition.cli.path[0] === "sdd").map((definition) => definition.id);
    assertFamilyInventory(ids);
    for (const id of ids) assertWrapperOutcome(id);
  });

  test("sdd.workspace refusal carries navigation", async () => {
    const result = await executeCommand("sdd.workspace", { planId: "nav-sdd" }, {
      cwd: process.cwd(), controlRoot: null, versions: { engine: null, cli: null, plugin: null, host: null, platform: null },
      signal: new AbortController().signal,
      effects: {
        readInput: async () => "", spawn: async () => ({ exitCode: 0, signal: null, stdout: "", stderr: "" }),
        startDashboard: async () => { throw new Error("unused"); }, openBrowser: async () => { throw new Error("unused"); },
      },
    });
    expect(["ok", "refused"]).toContain(result.status);
    assertClassifiedEnvelope(result);
  });
});
