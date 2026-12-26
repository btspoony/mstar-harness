/**
 * run-resume — SDD resume checkpoint, ledger verification rule, and operation
 * identity guards.
 * see skills/mstar-sdd/references/file-handoffs.md § Progress ledger
 */
import { afterEach, describe, expect, test } from "bun:test";
import { spawn } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, utimesSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import {
  ResumeRefusal,
  cancelResumeBoundary,
  deriveResumeState,
  readResumeCheckpoint,
  recordResumeBoundary,
  resetResumeCheckpoint,
  resumeCheckpointPath,
  resumeLockPath,
  resumeRun,
  writeResumeCheckpoint,
  type ResumeCheckpoint,
  type ResumeCheckpointRead,
} from "../src/domains/workflow/run-resume.js";
import { createRunResourceContext } from "../src/domains/workflow/run-outcome.js";
import { readProgressCompletions } from "../src/domains/workflow/sdd.js";

const roots: string[] = [];
afterEach(() => {
  for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true });
});

const RUN = { runId: "run-1", startedAt: "2026-12-10T10:00:00.000Z" };
const RESUME_CHECKPOINT_NAME = "resume-checkpoint.json";
const PLAN_ID = "plan-1";
const TASK1_LINE = "Task 1: complete (aaaaaaa..bbbbbbb, review clean, review: task-1-review.md)";
const TASK2_LINE = "Task 2: complete (bbbbbbb..ccccccc, review clean, review: task-2-review.md)";
const TASK2_NONE_LINE = "Task 2: complete (ccccccc..ddddddd, review mode: none)";

type Fixture = { sddDir: string; planFile: string };

function newRoot(prefix: string): string {
  const root = mkdtempSync(join(tmpdir(), prefix));
  roots.push(root);
  return root;
}

function makePlanFixture(planBody: string, prefix = "run-resume-body-"): Fixture {
  const root = newRoot(prefix);
  const sddDir = join(root, "sdd", PLAN_ID);
  mkdirSync(sddDir, { recursive: true });
  const planFile = join(root, "plans", `${PLAN_ID}.md`);
  mkdirSync(dirname(planFile), { recursive: true });
  writeFileSync(planFile, `# Plan\n\n${planBody}`);
  return { sddDir, planFile };
}

function fixture(tasks = 3): Fixture {
  const body = Array.from({ length: tasks }, (_, i) => `## Task ${i + 1}: unit ${i + 1}\n\n- do ${i + 1}\n`).join("\n");
  return makePlanFixture(body, "run-resume-");
}

function progress(sddDir: string, ...lines: string[]): void {
  writeFileSync(join(sddDir, "progress.md"), `${lines.join("\n")}\n`);
}

function review(sddDir: string, task: number, verdict = "Approved"): void {
  writeFileSync(join(sddDir, `task-${task}-review.md`), `## Scope\n\nTask ${task}.\n\n**Task quality:** ${verdict}\n`);
}

function seedVerified(f: Fixture, tasks: readonly number[] = [1]): void {
  const lines = tasks.map((task) => (task === 1 ? TASK1_LINE : task === 2 ? TASK2_LINE : `Task ${task}: complete (ccccccc..ddddddd, review clean, review: task-${task}-review.md)`));
  progress(f.sddDir, ...lines);
  for (const task of tasks) review(f.sddDir, task);
}

function scope(f: Fixture) {
  return { planId: PLAN_ID, planFile: f.planFile, sddDir: f.sddDir };
}

function makeCheckpoint(overrides: Partial<ResumeCheckpoint> = {}): ResumeCheckpoint {
  return {
    version: 1,
    planId: PLAN_ID,
    runId: null,
    startedAt: null,
    position: null,
    units: [],
    unfinished: [],
    evidence: [],
    operation: null,
    ...overrides,
  };
}

function writeCheckpoint(sddDir: string, overrides: Partial<ResumeCheckpoint> = {}): ResumeCheckpoint {
  const checkpoint = makeCheckpoint(overrides);
  writeResumeCheckpoint(sddDir, checkpoint);
  return checkpoint;
}

function expectRefusal(
  fn: () => unknown,
  code: string,
  opts: { exitCode?: number; messageIncludes?: string; resumeRefusal?: boolean } = {},
): { code: string; exitCode?: number; message: string } {
  try {
    fn();
  } catch (error) {
    if (opts.resumeRefusal !== false) expect(error).toBeInstanceOf(ResumeRefusal);
    const refusal = error as { code: string; exitCode?: number; message: string };
    expect(refusal.code).toBe(code);
    if (opts.exitCode !== undefined) expect(refusal.exitCode).toBe(opts.exitCode);
    if (opts.messageIncludes !== undefined) expect(refusal.message).toContain(opts.messageIncludes);
    return refusal;
  }
  throw new Error(`expected refusal ${code}`);
}

function settleStarted(f: Fixture, checkpoint: ResumeCheckpoint, outcome: "capped" | "timed_out" | "completed") {
  const operation = checkpoint.operation;
  if (operation === null) throw new Error("fixture expected a recorded operation");
  return recordResumeBoundary({ ...scope(f), run: RUN, phase: "settled", operationId: operation.id, task: operation.task, outcome });
}

function competingStart(f: Fixture): Promise<string> {
  const modulePath = join(dirname(fileURLToPath(import.meta.url)), "../src/domains/workflow/run-resume.ts");
  const script = [
    `import { recordResumeBoundary } from ${JSON.stringify(modulePath)};`,
    "try {",
    `  recordResumeBoundary({ planId: ${JSON.stringify(PLAN_ID)}, planFile: ${JSON.stringify(f.planFile)}, sddDir: ${JSON.stringify(f.sddDir)}, run: null, phase: "started" });`,
    '  console.log("recorded");',
    "} catch (error) {",
    '  console.log("refused " + error.code);',
    "}",
  ].join("\n");
  return new Promise((resolve, reject) => {
    const child = spawn(process.execPath, ["-e", script], { stdio: ["ignore", "pipe", "pipe"] });
    let stdout = "";
    child.stdout.on("data", (chunk: Buffer) => { stdout += chunk.toString(); });
    child.on("error", reject);
    child.on("close", () => resolve(stdout.trim()));
  });
}

function writeStaleLock(sddDir: string): string {
  const lock = resumeLockPath(sddDir);
  writeFileSync(lock, JSON.stringify({ pid: process.pid + 1, at: new Date().toISOString() }));
  const past = new Date(Date.now() - 60_000);
  utimesSync(lock, past, past);
  return lock;
}

describe("deriveResumeState — the ledger entry is the verification marker", () => {
  test("verifies a task from its complete ledger entry and keeps the named review as evidence", () => {
    const f = fixture();
    seedVerified(f, [1]);
    const derived = deriveResumeState(f);
    expect(derived.tasks).toEqual([1, 2, 3]);
    expect(derived.units).toEqual([{ task: 1, commits: "aaaaaaa..bbbbbbb", review: "task-1-review.md" }]);
    expect(derived.gaps.map((gap) => gap.task)).toEqual([2, 3]);
  });

  test("does not verify a review report without a complete ledger entry", () => {
    const f = fixture();
    progress(f.sddDir, "Task 1: in progress");
    review(f.sddDir, 1);
    const derived = deriveResumeState(f);
    expect(derived.units).toEqual([]);
    expect(derived.gaps[0]).toMatchObject({ task: 1 });
    expect(derived.gaps[0]!.reason).toContain("no complete");
  });

  test("verifies a complete ledger entry that names no review report under the no-review policy", () => {
    const f = fixture();
    progress(f.sddDir, "Task 1: complete (aaaaaaa..bbbbbbb, review mode: none)");
    const derived = deriveResumeState({ ...f, taskReview: "none" });
    expect(derived.units).toEqual([{ task: 1, commits: "aaaaaaa..bbbbbbb", review: null }]);
    expect(derived.gaps.map((gap) => gap.task)).toEqual([2, 3]);
  });

  test.each([
    ["truncated ledger row", 3, ["Task 1: complete ("], false, [1, 2, 3]],
    ["bare or contradictory success label", 2, ["Task 1: complete", "Task 2: complete but verification failed"], false, [1, 2]],
    ["missing commit range or review clause", 2, ["Task 1: complete (aaaaaaa, review clean, review: task-1-review.md)", "Task 2: complete (aaaaaaa..bbbbbbb)"], false, [1, 2]],
    ["implementer report only", 3, ["Task 1: implementer returned DONE"], true, [1, 2, 3]],
    ["review clean-up pending", 3, ["Task 1: complete (aaaaaaa..bbbbbbb, review clean-up pending, review: task-1-review.md)"], false, [1, 2, 3]],
  ] as const)("keeps %s unfinished", (_label, tasks, lines, withReport, expectedGaps) => {
    const f = fixture(tasks);
    if (withReport) writeFileSync(join(f.sddDir, "task-1-report.md"), "# Task 1 report\n\nDONE\n");
    else review(f.sddDir, 1);
    progress(f.sddDir, ...lines);
    const derived = deriveResumeState(f);
    expect(derived.units).toEqual([]);
    expect(derived.gaps.map((gap) => gap.task)).toEqual([...expectedGaps]);
  });

  test("accepts each mixed-ledger row by its own clause when no policy is given", () => {
    const f = fixture();
    progress(f.sddDir, TASK1_LINE, TASK2_NONE_LINE);
    review(f.sddDir, 1);

    const omitted = deriveResumeState(f);
    expect(omitted.units).toEqual([
      { task: 1, commits: "aaaaaaa..bbbbbbb", review: "task-1-review.md" },
      { task: 2, commits: "ccccccc..ddddddd", review: null },
    ]);
    expect(omitted.gaps.map((gap) => gap.task)).toEqual([3]);
    expect(omitted.gaps[0]!.reason).toContain("review clean");
    expect(omitted.gaps[0]!.reason).toContain("review mode: none");

    const selected = deriveResumeState({ ...f, taskReview: "selected" });
    expect(selected.units.map((unit) => unit.task)).toEqual([1]);
    expect(selected.gaps.map((gap) => gap.task)).toEqual([2, 3]);

    const none = deriveResumeState({ ...f, taskReview: "none" });
    expect(none.units.map((unit) => unit.task)).toEqual([2]);
    expect(none.gaps.map((gap) => gap.task)).toEqual([1, 3]);
  });

  test("readProgressCompletions accepts each row by its own clause when the policy is omitted", () => {
    const f = fixture(2);
    progress(f.sddDir, TASK1_LINE, TASK2_NONE_LINE);
    const bothRows = [
      { task: 1, commits: "aaaaaaa..bbbbbbb", review: "task-1-review.md" },
      { task: 2, commits: "ccccccc..ddddddd", review: null },
    ];
    expect(readProgressCompletions(f.sddDir)).toEqual(bothRows);
    expect(readProgressCompletions(f.sddDir, { taskReview: undefined })).toEqual(bothRows);
    expect(readProgressCompletions(f.sddDir, { taskReview: "selected" })).toEqual([bothRows[0]]);
    expect(readProgressCompletions(f.sddDir, { taskReview: "none" })).toEqual([bothRows[1]]);
  });

  test.each([
    ["both review clauses", "Task 1: complete (aaaaaaa..bbbbbbb, review clean, review mode: none)"],
    ["neither review clause", "Task 1: complete (aaaaaaa..bbbbbbb)"],
    ["no-review row with review pointer", "Task 1: complete (aaaaaaa..bbbbbbb, review mode: none, review: task-1-review.md)"],
    ["reviewed row missing report pointer", "Task 1: complete (aaaaaaa..bbbbbbb, review clean)"],
    ["reviewed row with empty pointer", "Task 1: complete (aaaaaaa..bbbbbbb, review clean, review: \"\")"],
  ] as const)("never verifies %s under any policy", (label, row) => {
    const f = fixture(1);
    progress(f.sddDir, row);
    review(f.sddDir, 1);
    for (const taskReview of [undefined, "selected", "none"] as const) {
      expect({ label, policy: taskReview, completions: readProgressCompletions(f.sddDir, { taskReview }) }).toEqual({
        label,
        policy: taskReview,
        completions: [],
      });
      const derived = deriveResumeState({ ...f, taskReview });
      expect({ label, policy: taskReview, units: derived.units, gaps: derived.gaps.map((gap) => gap.task) }).toEqual({
        label,
        policy: taskReview,
        units: [],
        gaps: [1],
      });
    }
  });

  // see packages/engine/src/domains/workflow/sdd.ts (planTaskNumbers)
  test.each([
    ["outside fenced code only", "## Task 1\n\n- one\n\n```md\n## Task 9: an example\n```\n\n## Task 2\n\n- two\n", [1, 2]],
    ["a commented task heading", "## Task 1\n\n- one\n\n<!--\n## Task 2: deferred\n-->\n", [1]],
    ["an indented task heading", "## Task 1\n\n- one\n\n  ## Task 2: visible\n\n- two\n", [1, 2]],
  ] as const)("counts the visible task set for %s", (_label, body, expected) => {
    const f = makePlanFixture(body, "run-resume-visible-");
    expect(deriveResumeState({ planFile: f.planFile, sddDir: f.sddDir }).tasks).toEqual([...expected]);
  });
});

describe("readResumeCheckpoint", () => {
  test("treats a missing file as a fresh run, not corruption", () => {
    expect(readResumeCheckpoint(fixture().sddDir)).toEqual({ status: "missing" });
  });

  test.each([
    ["malformed JSON", "{ not json\n", "file"],
    ["schema-invalid document", JSON.stringify(makeCheckpoint({ position: "2" as unknown as number })), "position"],
  ] as const)("reports %s as corrupt", (_label, content, needle) => {
    const f = fixture();
    const file = resumeCheckpointPath(f.sddDir);
    writeFileSync(file, content);
    const read = readResumeCheckpoint(f.sddDir);
    expect(read.status).toBe("corrupt");
    if (read.status !== "corrupt") throw new Error("expected corrupt");
    expect(read.file).toBe(file);
    expect(read.reason).toContain(needle === "file" ? file : needle);
  });

  test("round-trips a written checkpoint and leaves no temporary file behind", () => {
    const f = fixture();
    const checkpoint = writeCheckpoint(f.sddDir, { runId: RUN.runId, startedAt: RUN.startedAt, position: 1, unfinished: [1, 2, 3] });
    expect(readResumeCheckpoint(f.sddDir)).toEqual({ status: "ok", checkpoint });
    expect(readdirSync(f.sddDir).filter((name) => name.includes(".tmp"))).toEqual([]);
    expect(JSON.parse(readFileSync(resumeCheckpointPath(f.sddDir), "utf8"))).toEqual(checkpoint);
  });
});

describe("recordResumeBoundary", () => {
  test("records a started operation with the shared run origin and the first unfinished position", () => {
    const f = fixture();
    seedVerified(f, [1]);
    const checkpoint = recordResumeBoundary({ ...scope(f), run: RUN, phase: "started" });
    expect(checkpoint).toMatchObject({
      planId: PLAN_ID,
      runId: RUN.runId,
      startedAt: RUN.startedAt,
      position: 2,
      unfinished: [2, 3],
      evidence: ["task-1-review.md"],
    });
    expect(checkpoint.units.map((unit) => unit.task)).toEqual([1]);
    expect(checkpoint.operation).toMatchObject({ task: 2, phase: "started" });
    expect(readdirSync(f.sddDir)).toContain(RESUME_CHECKPOINT_NAME);
    expect(readResumeCheckpoint(f.sddDir)).toEqual({ status: "ok", checkpoint });
  });

  test.each(["capped", "timed_out"] as const)("settles a %s operation without verifying the unit", (outcome) => {
    const f = fixture();
    seedVerified(f, [1]);
    const started = recordResumeBoundary({ ...scope(f), run: RUN, phase: "started" });
    const settled = settleStarted(f, started, outcome);
    expect(settled.operation).toMatchObject({ phase: "settled", outcome, task: 2 });
    expect(settled.units.map((unit) => unit.task)).toEqual([1]);
    expect(resumeRun(scope(f))).toMatchObject({ status: "resume", next: 2, skip: [1], unfinished: [2, 3] });
  });

  test("settles the recorded operation when its identity and task are supplied", () => {
    const f = fixture();
    const started = recordResumeBoundary({ ...scope(f), run: RUN, phase: "started", task: 2 });
    const operation = started.operation!;
    const settled = recordResumeBoundary({ ...scope(f), run: RUN, phase: "settled", operationId: operation.id, task: 2, outcome: "capped" });
    expect(settled.operation).toEqual({ id: operation.id, task: 2, phase: "settled", outcome: "capped" });
    expect(resumeRun(scope(f))).toMatchObject({ status: "resume", next: 1 });
  });

  test("refuses a second started boundary while an operation is unsettled", () => {
    const f = fixture();
    const started = recordResumeBoundary({ ...scope(f), run: RUN, phase: "started" });
    expect(started.operation?.phase).toBe("started");
    expectRefusal(() => recordResumeBoundary({ ...scope(f), run: RUN, phase: "started" }), "resume.ambiguous-operation", { exitCode: 1 });
  });

  test("refuses mismatched operation or task on settlement and requires both fields", () => {
    const f = fixture();
    const started = recordResumeBoundary({ ...scope(f), run: RUN, phase: "started", task: 1 });
    const operation = started.operation!;
    expectRefusal(
      () => recordResumeBoundary({ ...scope(f), run: RUN, phase: "settled", operationId: "other", task: 2, outcome: "completed" }),
      "resume.operation-mismatch",
      { exitCode: 2 },
    );
    expectRefusal(
      () => recordResumeBoundary({ ...scope(f), run: RUN, phase: "settled", operationId: operation.id, task: 2, outcome: "completed" }),
      "resume.operation-mismatch",
      { messageIncludes: "belongs to task 1" },
    );
    expect(() => recordResumeBoundary({ ...scope(f), run: RUN, phase: "settled", task: 1, outcome: "completed" })).toThrow(/pass --operation <id>/);
    expect(() => recordResumeBoundary({ ...scope(f), run: RUN, phase: "settled", operationId: operation.id, outcome: "completed" })).toThrow(/pass --task <n>/);
    expect(readResumeCheckpoint(f.sddDir)).toMatchObject({ status: "ok", checkpoint: { operation: { task: 1, phase: "started" } } });
  });

  test("refuses a settlement whose operation was never started", () => {
    const f = fixture();
    expectRefusal(() => recordResumeBoundary({ ...scope(f), run: RUN, phase: "settled", task: 1, outcome: "completed" }), "resume.missing-operation");
    expectRefusal(
      () => recordResumeBoundary({ ...scope(f), run: RUN, phase: "settled", task: 1, operationId: "op-1", outcome: "completed" }),
      "resume.missing-operation",
      { messageIncludes: "settles nothing" },
    );
    expect(readResumeCheckpoint(f.sddDir)).toEqual({ status: "missing" });
  });

  test("refuses to write into a checkpoint that belongs to another plan", () => {
    const f = fixture();
    writeCheckpoint(f.sddDir, { planId: "other-plan" });
    expectRefusal(() => recordResumeBoundary({ ...scope(f), run: RUN, phase: "started" }), "resume.plan-mismatch");
  });

  test("refuses a plan with no task headings", () => {
    const f = makePlanFixture("no tasks\n", "run-resume-notasks-");
    expectRefusal(() => recordResumeBoundary({ ...scope(f), run: RUN, phase: "started" }), "resume.plan-unsupported");
  });
});

describe("cancelResumeBoundary", () => {
  test("clears a started operation and preserves the origin and verified units", () => {
    const f = fixture();
    seedVerified(f, [1]);
    const started = recordResumeBoundary({ ...scope(f), run: RUN, phase: "started", task: 2, operationId: "op-cancel" });
    const cancelled = cancelResumeBoundary({ planId: PLAN_ID, sddDir: f.sddDir, task: 2, operationId: "op-cancel" });
    if (cancelled === null) throw new Error("expected the started operation to be cancelled");
    expect(cancelled).toEqual({ ...started, operation: null });
    expect(cancelled).toMatchObject({
      runId: RUN.runId,
      startedAt: RUN.startedAt,
      position: 2,
      units: [{ task: 1, commits: "aaaaaaa..bbbbbbb", review: "task-1-review.md" }],
      unfinished: [2, 3],
      operation: null,
    });
    expect(readResumeCheckpoint(f.sddDir)).toEqual({ status: "ok", checkpoint: cancelled });
    // see skills/mstar-sdd/references/file-handoffs.md (Bound child launch)
    const retried = recordResumeBoundary({ ...scope(f), run: RUN, phase: "started", task: 2, operationId: "op-retry" });
    expect(retried.operation).toEqual({ id: "op-retry", task: 2, phase: "started" });
    expect(retried.runId).toBe(RUN.runId);
  });

  test("writes nothing when no checkpoint or operation is recorded", () => {
    const f = fixture();
    expect(cancelResumeBoundary({ planId: PLAN_ID, sddDir: f.sddDir, task: 1, operationId: "op-absent" })).toBeNull();
    expect(readResumeCheckpoint(f.sddDir)).toEqual({ status: "missing" });
    const checkpoint = writeCheckpoint(f.sddDir, { runId: RUN.runId, startedAt: RUN.startedAt, position: 1, unfinished: [1, 2, 3] });
    expect(cancelResumeBoundary({ planId: PLAN_ID, sddDir: f.sddDir, task: 1, operationId: "op-absent" })).toBeNull();
    expect(readResumeCheckpoint(f.sddDir)).toEqual({ status: "ok", checkpoint });
  });

  test("refuses a checkpoint that belongs to another plan", () => {
    const f = fixture();
    writeCheckpoint(f.sddDir, { planId: "other-plan", operation: { id: "op-foreign", task: 1, phase: "started" } });
    expectRefusal(() => cancelResumeBoundary({ planId: PLAN_ID, sddDir: f.sddDir, task: 1, operationId: "op-foreign" }), "resume.plan-mismatch");
    expect(readResumeCheckpoint(f.sddDir)).toMatchObject({
      status: "ok",
      checkpoint: { planId: "other-plan", operation: { id: "op-foreign", phase: "started" } },
    });
  });

  test("refuses an operation that already settled", () => {
    const f = fixture();
    const started = recordResumeBoundary({ ...scope(f), run: RUN, phase: "started", task: 1, operationId: "op-settled" });
    settleStarted(f, started, "capped");
    expectRefusal(
      () => cancelResumeBoundary({ planId: PLAN_ID, sddDir: f.sddDir, task: 1, operationId: "op-settled" }),
      "resume.operation-mismatch",
      { messageIncludes: "already settled" },
    );
    expect(readResumeCheckpoint(f.sddDir)).toMatchObject({
      status: "ok",
      checkpoint: { operation: { id: "op-settled", phase: "settled", outcome: "capped" } },
    });
  });

  test("refuses another operation or another task's attempt", () => {
    const f = fixture();
    recordResumeBoundary({ ...scope(f), run: RUN, phase: "started", task: 1, operationId: "op-recorded" });
    for (const [task, operationId] of [[1, "op-other"], [2, "op-recorded"]] as const) {
      expectRefusal(
        () => cancelResumeBoundary({ planId: PLAN_ID, sddDir: f.sddDir, task, operationId }),
        "resume.operation-mismatch",
        { messageIncludes: "cancel the recorded operation" },
      );
    }
    expect(readResumeCheckpoint(f.sddDir)).toMatchObject({
      status: "ok",
      checkpoint: { operation: { id: "op-recorded", task: 1, phase: "started" } },
    });
  });
});

describe("resumeRun", () => {
  test("skips only verified units and resumes at the first unfinished one", () => {
    const f = fixture();
    seedVerified(f, [1, 2]);
    const started = recordResumeBoundary({ ...scope(f), run: RUN, phase: "started", task: 2 });
    settleStarted(f, started, "completed");
    expect(resumeRun(scope(f))).toMatchObject({
      status: "resume",
      skip: [1, 2],
      next: 3,
      unfinished: [3],
      evidence: ["task-1-review.md", "task-2-review.md"],
      checkpointFile: resumeCheckpointPath(f.sddDir),
    });
  });

  test("blocks resume while an operation is recorded as started (with or without Task headings)", () => {
    const f = fixture();
    seedVerified(f, [1]);
    const started = recordResumeBoundary({ ...scope(f), run: RUN, phase: "started" });
    const status = resumeRun(scope(f));
    expect(status).toMatchObject({ status: "blocked", code: "resume.ambiguous-operation" });
    if (status.status !== "blocked") throw new Error("expected blocked");
    expect(status.operation?.id).toBe(started.operation?.id ?? "");
    expect(status.reason).toContain("never settled");

    writeFileSync(f.planFile, "# Plan\n\nrewritten without Task headings\n");
    const rewritten = resumeRun(scope(f));
    expect(rewritten).toMatchObject({ status: "blocked", code: "resume.ambiguous-operation" });
    if (rewritten.status !== "blocked") throw new Error("expected blocked");
    expect(rewritten.operation?.id).toBe(started.operation?.id ?? "");
  });

  test.each([
    ["corrupt checkpoint", (f: Fixture) => writeFileSync(resumeCheckpointPath(f.sddDir), "[1, 2, 3]\n"), "resume.corrupt"],
    ["foreign-plan checkpoint", (f: Fixture) => writeCheckpoint(f.sddDir, { planId: "other-plan", position: 1, unfinished: [1, 2, 3] }), "resume.plan-mismatch"],
    [
      "foreign-plan checkpoint without Task headings",
      (f: Fixture) => {
        writeCheckpoint(f.sddDir, { planId: "other-plan", position: 1, unfinished: [1, 2, 3] });
        writeFileSync(f.planFile, "# Plan\n\nrewritten without Task headings\n");
      },
      "resume.plan-mismatch",
    ],
  ] as const)("blocks %s", (_label, setup, code) => {
    const f = fixture();
    setup(f);
    expect(resumeRun(scope(f))).toMatchObject({ status: "blocked", code });
  });

  test.each([
    ["no checkpoint exists", (f: Fixture) => progress(f.sddDir, TASK1_LINE), [1], 2, "no resume checkpoint"],
    ["plan has no Task headings", (f: Fixture) => writeFileSync(f.planFile, "# Plan\n\nrewritten without Task headings\n"), [], null, "no Task headings"],
  ] as const)("discloses unsupported resume when %s", (_label, setup, skip, next, reason) => {
    const f = fixture();
    setup(f);
    const status = resumeRun(scope(f));
    expect(status).toMatchObject({ status: "unsupported", skip: [...skip], next });
    if (status.status !== "unsupported") throw new Error("expected unsupported");
    expect(status.reason).toContain(reason);
  });

  test("reports complete when every declared unit is verified", () => {
    const f = fixture(2);
    seedVerified(f, [1, 2]);
    expect(resumeRun(scope(f))).toMatchObject({ status: "complete", skip: [1, 2], next: null, unfinished: [] });
  });

  test("verifies a no-review row by default or under the no-review policy, not under selected", () => {
    const f = fixture();
    progress(f.sddDir, "Task 1: complete (aaaaaaa..bbbbbbb, review mode: none)");
    const unit = { task: 1, commits: "aaaaaaa..bbbbbbb", review: null };
    expect(deriveResumeState(f).units).toEqual([unit]);
    expect(deriveResumeState({ ...f, taskReview: "none" }).units).toEqual([unit]);
    expect(deriveResumeState({ ...f, taskReview: "selected" }).units).toEqual([]);
    expect(resumeRun(scope(f))).toMatchObject({ status: "unsupported", skip: [1], next: 2 });
  });

  test("blocks resume on an unreadable ledger and keeps the saved checkpoint", () => {
    const f = fixture();
    seedVerified(f, [1]);
    const started = recordResumeBoundary({ ...scope(f), run: RUN, phase: "started" });
    // see skills/mstar-sdd/references/file-handoffs.md (Progress ledger)
    rmSync(join(f.sddDir, "progress.md"));
    mkdirSync(join(f.sddDir, "progress.md"));
    const status = resumeRun(scope(f));
    expect(status).toMatchObject({ status: "blocked", code: "resume.ledger-unreadable" });
    if (status.status !== "blocked") throw new Error("expected a blocked resume");
    expect(status.reason).toContain(join(f.sddDir, "progress.md"));
    expectRefusal(
      () => recordResumeBoundary({ ...scope(f), run: RUN, phase: "settled", task: started.operation!.task, operationId: started.operation!.id, outcome: "capped" }),
      "resume.ledger-unreadable",
      { resumeRefusal: false },
    );
    expect(readResumeCheckpoint(f.sddDir)).toEqual({ status: "ok", checkpoint: started });
  });

  test("settles under a restarted shell by keeping the origin the attempt started with", () => {
    const f = fixture();
    const started = recordResumeBoundary({ ...scope(f), run: RUN, phase: "started", task: 1 });
    // see skills/mstar-sdd/references/file-handoffs.md (Progress ledger)
    const noOrigin = recordResumeBoundary({ ...scope(f), run: null, phase: "settled", operationId: started.operation!.id, task: 1, outcome: "capped" });
    expect([noOrigin.runId, noOrigin.startedAt]).toEqual([RUN.runId, RUN.startedAt]);
    const again = recordResumeBoundary({ ...scope(f), run: RUN, phase: "started", task: 1 });
    const otherRun = { runId: "run-2", startedAt: "2026-12-10T12:00:00.000Z" };
    const underB = recordResumeBoundary({ ...scope(f), run: otherRun, phase: "settled", operationId: again.operation!.id, task: 1, outcome: "completed" });
    expect([underB.runId, underB.startedAt]).toEqual([RUN.runId, RUN.startedAt]);
    const status = resumeRun(scope(f));
    if (status.status !== "resume") throw new Error(`expected a resumable run, received ${status.status}`);
    expect(status.origin).toEqual(RUN);
  });

  test("resumes a checkpoint provided by the caller without re-reading the file", () => {
    const f = fixture();
    progress(f.sddDir, TASK1_LINE);
    const checkpoint: ResumeCheckpointRead = {
      status: "ok",
      checkpoint: makeCheckpoint({ position: 1, unfinished: [1, 2, 3] }),
    };
    expect(resumeRun({ ...scope(f), checkpoint })).toMatchObject({ status: "resume", skip: [1], next: 2 });
  });
});

describe("resetResumeCheckpoint", () => {
  test("refuses to rebuild a corrupt checkpoint until reconciled, then rebuilds", () => {
    const f = fixture();
    progress(f.sddDir, TASK1_LINE);
    writeFileSync(resumeCheckpointPath(f.sddDir), "{ not json\n");
    expect(resumeRun(scope(f))).toMatchObject({ status: "blocked", code: "resume.corrupt" });
    expectRefusal(() => resetResumeCheckpoint({ ...scope(f), run: RUN }), "resume.unreconciled-corrupt", { messageIncludes: "--reconciled" });
    // see skills/mstar-sdd/references/file-handoffs.md (Progress ledger)
    expect(resumeRun(scope(f))).toMatchObject({ status: "blocked", code: "resume.corrupt" });

    const rebuilt = resetResumeCheckpoint({ ...scope(f), run: RUN, reconciled: true });
    expect(rebuilt).toMatchObject({ planId: PLAN_ID, position: 2, unfinished: [2, 3], operation: null });
    expect(resumeRun(scope(f))).toMatchObject({ status: "resume", skip: [1], next: 2 });
  });

  test("refuses to reset a checkpoint belonging to another plan or past an unsettled operation", () => {
    const foreign = fixture();
    writeCheckpoint(foreign.sddDir, { planId: "other-plan", position: 1, unfinished: [1, 2, 3] });
    expectRefusal(() => resetResumeCheckpoint({ ...scope(foreign), run: RUN }), "resume.plan-mismatch");
    expect(readResumeCheckpoint(foreign.sddDir)).toMatchObject({ status: "ok", checkpoint: { planId: "other-plan" } });

    const unsettled = fixture();
    recordResumeBoundary({ ...scope(unsettled), run: RUN, phase: "started" });
    expect(resumeRun(scope(unsettled))).toMatchObject({ status: "blocked", code: "resume.ambiguous-operation" });
    expectRefusal(() => resetResumeCheckpoint({ ...scope(unsettled), run: RUN }), "resume.ambiguous-operation");
    expect(resumeRun(scope(unsettled))).toMatchObject({ status: "blocked", code: "resume.ambiguous-operation" });
  });

  test("rebuilds without reconciliation when no checkpoint was ever written", () => {
    const f = fixture();
    expect(resetResumeCheckpoint({ ...scope(f), run: RUN })).toMatchObject({ position: 1, unfinished: [1, 2, 3], operation: null });
  });
});

// see skills/mstar-harness-core/references/execution-contract.md § Verification boundaries
describe("measurement fixture — inherited origin across a resume", () => {
  test("a resumed run measures elapsed from the origin the resume returned and skips only the verified unit", () => {
    const f = fixture();
    seedVerified(f, [1]);
    settleStarted(f, recordResumeBoundary({ ...scope(f), run: RUN, phase: "started" }), "capped");
    const status = resumeRun(scope(f));
    if (status.status !== "resume") throw new Error(`expected a resumable run, received ${status.status}`);
    if (status.origin === null) throw new Error("expected the resume to carry the origin its checkpoint inherited");
    expect(status.origin).toEqual(RUN);
    const context = createRunResourceContext({
      runId: status.origin.runId,
      startedAt: status.origin.startedAt,
      now: Date.parse("2026-12-10T10:30:00.000Z"),
    });
    expect(context.elapsedMs).toBe(30 * 60_000);
    expect(status).toMatchObject({ skip: [1], next: 2, unfinished: [2, 3] });
  });
});

describe("concurrent transitions", () => {
  test("refuses a boundary while another process holds the per-plan lock", () => {
    const f = fixture();
    const lock = resumeLockPath(f.sddDir);
    writeFileSync(lock, JSON.stringify({ pid: process.pid + 1, at: new Date().toISOString() }));
    expectRefusal(() => recordResumeBoundary({ ...scope(f), run: RUN, phase: "started" }), "resume.busy", { messageIncludes: lock });
    expect(existsSync(resumeCheckpointPath(f.sddDir))).toBe(false);
  });

  test("reclaims a stale lock left by a dead transition", () => {
    const f = fixture();
    const lock = writeStaleLock(f.sddDir);
    const checkpoint = recordResumeBoundary({ ...scope(f), run: RUN, phase: "started" });
    expect(checkpoint.operation).toMatchObject({ phase: "started" });
    expect(existsSync(lock)).toBe(false);
  });

  test("records exactly one of two competing starts and leaves no lock behind", async () => {
    const f = fixture();
    const outcomes = await Promise.all([competingStart(f), competingStart(f)]);
    expect(outcomes.filter((outcome) => outcome === "recorded")).toHaveLength(1);
    expect(outcomes.filter((outcome) => outcome === "refused resume.ambiguous-operation")).toHaveLength(1);
    const read = readResumeCheckpoint(f.sddDir);
    if (read.status !== "ok") throw new Error(`expected a recorded checkpoint, received ${read.status}`);
    expect(read.checkpoint.operation).toMatchObject({ phase: "started", task: 1 });
    expect(existsSync(resumeLockPath(f.sddDir))).toBe(false);
  }, { timeout: 30_000 });

  test("lets exactly one waiter reclaim a stale lock", async () => {
    const f = fixture();
    const lock = writeStaleLock(f.sddDir);
    const outcomes = await Promise.all([competingStart(f), competingStart(f)]);
    expect(outcomes.filter((outcome) => outcome === "recorded")).toHaveLength(1);
    for (const refused of outcomes.filter((outcome) => outcome !== "recorded")) {
      expect(refused).toMatch(/^refused resume\.(busy|ambiguous-operation)$/u);
    }
    expect(readdirSync(f.sddDir).filter((name) => name.includes(".reclaim"))).toEqual([]);
    expect(existsSync(lock)).toBe(false);
    const read = readResumeCheckpoint(f.sddDir);
    if (read.status !== "ok") throw new Error(`expected a recorded checkpoint, received ${read.status}`);
    expect(read.checkpoint.operation).toMatchObject({ phase: "started", task: 1 });
  }, { timeout: 30_000 });
});
