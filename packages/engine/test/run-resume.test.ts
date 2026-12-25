/**
 * run-resume — the SDD resume checkpoint, the ledger rule that decides which
 * units resume may skip, and the operation identity that stops a started unit
 * from being replayed blind.
 *
 * The verification marker is the PM-owned `Task N: complete` progress entry.
 * A review report alone never verifies a task: the plan's own mode decides
 * whether a completed task also carries one.
 *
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

function fixture(tasks = 3): { sddDir: string; planFile: string } {
  const root = mkdtempSync(join(tmpdir(), "run-resume-"));
  roots.push(root);
  const sddDir = join(root, "sdd", PLAN_ID);
  mkdirSync(sddDir, { recursive: true });
  const planFile = join(root, "plans", `${PLAN_ID}.md`);
  mkdirSync(dirname(planFile), { recursive: true });
  const body = Array.from({ length: tasks }, (_, index) => `## Task ${index + 1}: unit ${index + 1}\n\n- do ${index + 1}\n`).join("\n");
  writeFileSync(planFile, `# Plan\n\n${body}`);
  return { sddDir, planFile };
}

function progress(sddDir: string, ...lines: string[]): void {
  writeFileSync(join(sddDir, "progress.md"), `${lines.join("\n")}\n`);
}

function review(sddDir: string, task: number, verdict = "Approved"): void {
  writeFileSync(join(sddDir, `task-${task}-review.md`), `## Scope\n\nTask ${task}.\n\n**Task quality:** ${verdict}\n`);
}

function scope(f: { sddDir: string; planFile: string }) {
  return { planId: PLAN_ID, planFile: f.planFile, sddDir: f.sddDir };
}

function settleStarted(f: { sddDir: string; planFile: string }, checkpoint: ResumeCheckpoint, outcome: "capped" | "timed_out" | "completed") {
  const operation = checkpoint.operation;
  if (operation === null) throw new Error("fixture expected a recorded operation");
  return recordResumeBoundary({ ...scope(f), run: RUN, phase: "settled", operationId: operation.id, task: operation.task, outcome });
}

function competingStart(f: { sddDir: string; planFile: string }): Promise<string> {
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

describe("deriveResumeState \u2014 the ledger entry is the verification marker", () => {
  test("verifies a task from its complete ledger entry and keeps the named review as evidence", () => {
    const f = fixture();
    progress(f.sddDir, "Task 1: complete (aaaaaaa..bbbbbbb, review clean, review: task-1-review.md)");
    review(f.sddDir, 1);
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

  test("keeps a truncated ledger row unfinished", () => {
    const f = fixture();
    progress(f.sddDir, "Task 1: complete (");
    expect(deriveResumeState(f)).toMatchObject({ units: [], gaps: [{ task: 1 }, { task: 2 }, { task: 3 }] });
  });

  test("keeps a bare or contradictory success label unfinished", () => {
    const f = fixture(2);
    progress(f.sddDir, "Task 1: complete", "Task 2: complete but verification failed");
    expect(deriveResumeState(f)).toMatchObject({ units: [], gaps: [{ task: 1 }, { task: 2 }] });
  });

  test("keeps a row without the commit range or a review clause unfinished", () => {
    const f = fixture(2);
    progress(f.sddDir, "Task 1: complete (aaaaaaa, review clean, review: task-1-review.md)", "Task 2: complete (aaaaaaa..bbbbbbb)");
    const derived = deriveResumeState(f);
    expect(derived.units).toEqual([]);
    expect(derived.gaps.map((gap) => gap.task)).toEqual([1, 2]);
  });

  test("accepts each mixed-ledger row by its own clause when no policy is given", () => {
    const f = fixture();
    progress(
      f.sddDir,
      "Task 1: complete (aaaaaaa..bbbbbbb, review clean, review: task-1-review.md)",
      "Task 2: complete (ccccccc..ddddddd, review mode: none)",
    );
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

  test("never verifies a contradictory or clause-less row under any policy", () => {
    const cases = [
      ["both review clauses", "Task 1: complete (aaaaaaa..bbbbbbb, review clean, review mode: none)"],
      ["neither review clause", "Task 1: complete (aaaaaaa..bbbbbbb)"],
    ] as const;
    for (const [label, row] of cases) {
      const f = fixture(1);
      progress(f.sddDir, row);
      review(f.sddDir, 1);
      for (const taskReview of [undefined, "selected", "none"] as const) {
        expect({ label, policy: taskReview, units: deriveResumeState({ ...f, taskReview }).units }).toEqual({
          label,
          policy: taskReview,
          units: [],
        });
      }
    }
  });

  test("readProgressCompletions accepts each row by its own clause when the policy is omitted", () => {
    const f = fixture(2);
    progress(
      f.sddDir,
      "Task 1: complete (aaaaaaa..bbbbbbb, review clean, review: task-1-review.md)",
      "Task 2: complete (ccccccc..ddddddd, review mode: none)",
    );
    const bothRows = [
      { task: 1, commits: "aaaaaaa..bbbbbbb", review: "task-1-review.md" },
      { task: 2, commits: "ccccccc..ddddddd", review: null },
    ];
    expect(readProgressCompletions(f.sddDir)).toEqual(bothRows);
    expect(readProgressCompletions(f.sddDir, { taskReview: undefined })).toEqual(bothRows);
    expect(readProgressCompletions(f.sddDir, { taskReview: "selected" })).toEqual([bothRows[0]]);
    expect(readProgressCompletions(f.sddDir, { taskReview: "none" })).toEqual([bothRows[1]]);
  });

  test("keeps a no-review row with a review pointer unfinished under every policy", () => {
    const f = fixture(1);
    progress(f.sddDir, "Task 1: complete (aaaaaaa..bbbbbbb, review mode: none, review: task-1-review.md)");
    review(f.sddDir, 1);
    for (const taskReview of [undefined, "selected", "none"] as const) {
      expect({ policy: taskReview, completions: readProgressCompletions(f.sddDir, { taskReview }) }).toEqual({
        policy: taskReview,
        completions: [],
      });
      const derived = deriveResumeState({ ...f, taskReview });
      expect({ policy: taskReview, units: derived.units, gaps: derived.gaps.map((gap) => gap.task) }).toEqual({
        policy: taskReview,
        units: [],
        gaps: [1],
      });
    }
  });

  test("keeps a partially finished unit unfinished when only its implementer report exists", () => {
    const f = fixture();
    writeFileSync(join(f.sddDir, "task-1-report.md"), "# Task 1 report\n\nDONE\n");
    progress(f.sddDir, "Task 1: implementer returned DONE");
    const derived = deriveResumeState(f);
    expect(derived.units).toEqual([]);
    expect(derived.gaps.map((gap) => gap.task)).toEqual([1, 2, 3]);
  });

  test("reads task headings outside fenced code only", () => {
    const root = mkdtempSync(join(tmpdir(), "run-resume-fence-"));
    roots.push(root);
    const planFile = join(root, `${PLAN_ID}.md`);
    writeFileSync(planFile, "# Plan\n\n## Task 1\n\n- one\n\n```md\n## Task 9: an example\n```\n\n## Task 2\n\n- two\n");
    const sddDir = join(root, "sdd");
    mkdirSync(sddDir, { recursive: true });
    expect(deriveResumeState({ planFile, sddDir }).tasks).toEqual([1, 2]);
  });

  // see packages/engine/src/domains/workflow/sdd.ts (planTaskNumbers) - Resume enumerates the same visible task set
  // admission and taskBrief slice, so a commented heading is not a unit and an indented one is.
  test.each([
    ["a commented task heading", "## Task 1\n\n- one\n\n<!--\n## Task 2: deferred\n-->\n", [1]],
    ["an indented task heading", "## Task 1\n\n- one\n\n  ## Task 2: visible\n\n- two\n", [1, 2]],
  ])("counts the visible task set for %s", (_label, body, expected) => {
    const root = mkdtempSync(join(tmpdir(), "run-resume-visible-"));
    roots.push(root);
    const planFile = join(root, `${PLAN_ID}.md`);
    writeFileSync(planFile, `# Plan\n\n${body}`);
    const sddDir = join(root, "sdd");
    mkdirSync(sddDir, { recursive: true });
    expect(deriveResumeState({ planFile, sddDir }).tasks).toEqual(expected);
  });
});

describe("readResumeCheckpoint", () => {
  test("treats a missing file as a fresh run, not corruption", () => {
    const f = fixture();
    expect(readResumeCheckpoint(f.sddDir)).toEqual({ status: "missing" });
  });

  test("reports malformed JSON as corrupt and names the file", () => {
    const f = fixture();
    writeFileSync(resumeCheckpointPath(f.sddDir), "{ not json\n");
    const read = readResumeCheckpoint(f.sddDir);
    expect(read.status).toBe("corrupt");
    if (read.status !== "corrupt") throw new Error("expected corrupt");
    expect(read.file).toBe(resumeCheckpointPath(f.sddDir));
    expect(read.reason).toContain(read.file);
  });

  test("reports a schema-invalid document as corrupt", () => {
    const f = fixture();
    writeFileSync(
      resumeCheckpointPath(f.sddDir),
      JSON.stringify({ version: 1, planId: PLAN_ID, runId: null, startedAt: null, position: "2", units: [], unfinished: [], evidence: [], operation: null }),
    );
    const read = readResumeCheckpoint(f.sddDir);
    expect(read.status).toBe("corrupt");
    if (read.status !== "corrupt") throw new Error("expected corrupt");
    expect(read.reason).toContain("position");
  });

  test("round-trips a written checkpoint and leaves no temporary file behind", () => {
    const f = fixture();
    const checkpoint: ResumeCheckpoint = {
      version: 1,
      planId: PLAN_ID,
      runId: RUN.runId,
      startedAt: RUN.startedAt,
      position: 1,
      units: [],
      unfinished: [1, 2, 3],
      evidence: [],
      operation: null,
    };
    writeResumeCheckpoint(f.sddDir, checkpoint);
    expect(readResumeCheckpoint(f.sddDir)).toEqual({ status: "ok", checkpoint });
    expect(readdirSync(f.sddDir).filter((name) => name.includes(".tmp"))).toEqual([]);
    expect(JSON.parse(readFileSync(resumeCheckpointPath(f.sddDir), "utf8"))).toEqual(checkpoint);
  });
});

describe("recordResumeBoundary", () => {
  test("records a started operation with the shared run origin and the first unfinished position", () => {
    const f = fixture();
    progress(f.sddDir, "Task 1: complete (aaaaaaa..bbbbbbb, review clean, review: task-1-review.md)");
    review(f.sddDir, 1);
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

  test("settles a capped operation without verifying the unit", () => {
    const f = fixture();
    progress(f.sddDir, "Task 1: complete (aaaaaaa..bbbbbbb, review clean, review: task-1-review.md)");
    review(f.sddDir, 1);
    const started = recordResumeBoundary({ ...scope(f), run: RUN, phase: "started" });
    const settled = settleStarted(f, started, "capped");
    expect(settled.operation).toMatchObject({ phase: "settled", outcome: "capped", task: 2 });
    expect(settled.units.map((unit) => unit.task)).toEqual([1]);
    const status = resumeRun(scope(f));
    expect(status).toMatchObject({ status: "resume", next: 2, skip: [1], unfinished: [2, 3] });
  });

  test("keeps a timed-out unit unfinished and resumes at it", () => {
    const f = fixture();
    progress(f.sddDir, "Task 1: complete (aaaaaaa..bbbbbbb, review clean, review: task-1-review.md)");
    review(f.sddDir, 1);
    const started = recordResumeBoundary({ ...scope(f), run: RUN, phase: "started" });
    const settled = settleStarted(f, started, "timed_out");
    expect(settled.operation).toMatchObject({ phase: "settled", outcome: "timed_out", task: 2 });
    expect(resumeRun(scope(f))).toMatchObject({ status: "resume", next: 2, skip: [1] });
  });

  test("refuses a second started boundary while an operation is unsettled", () => {
    const f = fixture();
    const started = recordResumeBoundary({ ...scope(f), run: RUN, phase: "started" });
    expect(started.operation?.phase).toBe("started");
    expect(() => recordResumeBoundary({ ...scope(f), run: RUN, phase: "started" })).toThrow(ResumeRefusal);
    try {
      recordResumeBoundary({ ...scope(f), run: RUN, phase: "started" });
    } catch (error) {
      expect((error as ResumeRefusal).code).toBe("resume.ambiguous-operation");
      expect((error as ResumeRefusal).exitCode).toBe(1);
    }
  });

  test("refuses a settled boundary for an operation other than the recorded one", () => {
    const f = fixture();
    recordResumeBoundary({ ...scope(f), run: RUN, phase: "started" });
    try {
      recordResumeBoundary({ ...scope(f), run: RUN, phase: "settled", operationId: "other", task: 2, outcome: "completed" });
      throw new Error("expected a refusal");
    } catch (error) {
      expect(error).toBeInstanceOf(ResumeRefusal);
      expect((error as ResumeRefusal).code).toBe("resume.operation-mismatch");
      expect((error as ResumeRefusal).exitCode).toBe(2);
    }
  });

  test("refuses a settled boundary for another task of the recorded operation", () => {
    const f = fixture();
    const started = recordResumeBoundary({ ...scope(f), run: RUN, phase: "started", task: 1 });
    const operation = started.operation;
    if (operation === null) throw new Error("fixture expected a recorded operation");
    try {
      recordResumeBoundary({ ...scope(f), run: RUN, phase: "settled", operationId: operation.id, task: 2, outcome: "completed" });
      throw new Error("expected a refusal");
    } catch (error) {
      expect(error).toBeInstanceOf(ResumeRefusal);
      expect((error as ResumeRefusal).code).toBe("resume.operation-mismatch");
      expect((error as ResumeRefusal).message).toContain("belongs to task 1");
    }
    expect(readResumeCheckpoint(f.sddDir)).toMatchObject({ status: "ok", checkpoint: { operation: { task: 1, phase: "started" } } });
  });

  test("requires both the operation id and the task to settle", () => {
    const f = fixture();
    const started = recordResumeBoundary({ ...scope(f), run: RUN, phase: "started", task: 1 });
    const operation = started.operation;
    if (operation === null) throw new Error("fixture expected a recorded operation");
    expect(() => recordResumeBoundary({ ...scope(f), run: RUN, phase: "settled", task: 1, outcome: "completed" })).toThrow(
      /pass --operation <id>/,
    );
    expect(() => recordResumeBoundary({ ...scope(f), run: RUN, phase: "settled", operationId: operation.id, outcome: "completed" })).toThrow(
      /pass --task <n>/,
    );
  });

  test("settles the recorded operation when its identity and task are supplied", () => {
    const f = fixture();
    const started = recordResumeBoundary({ ...scope(f), run: RUN, phase: "started", task: 2 });
    const operation = started.operation;
    if (operation === null) throw new Error("fixture expected a recorded operation");
    const settled = recordResumeBoundary({
      ...scope(f),
      run: RUN,
      phase: "settled",
      operationId: operation.id,
      task: 2,
      outcome: "capped",
    });
    expect(settled.operation).toEqual({ id: operation.id, task: 2, phase: "settled", outcome: "capped" });
    expect(resumeRun(scope(f))).toMatchObject({ status: "resume", next: 1 });
  });

  test("refuses a settlement whose operation was never started", () => {
    const f = fixture();
    expect(() => recordResumeBoundary({ ...scope(f), run: RUN, phase: "settled", task: 1, outcome: "completed" })).toThrow(ResumeRefusal);
    try {
      recordResumeBoundary({ ...scope(f), run: RUN, phase: "settled", task: 1, operationId: "op-1", outcome: "completed" });
      throw new Error("expected a refusal");
    } catch (error) {
      expect(error).toBeInstanceOf(ResumeRefusal);
      expect((error as ResumeRefusal).code).toBe("resume.missing-operation");
      expect((error as ResumeRefusal).message).toContain("settles nothing");
    }
    expect(readResumeCheckpoint(f.sddDir)).toEqual({ status: "missing" });
  });

  test("refuses to write into a checkpoint that belongs to another plan", () => {
    const f = fixture();
    writeResumeCheckpoint(f.sddDir, {
      version: 1,
      planId: "other-plan",
      runId: null,
      startedAt: null,
      position: null,
      units: [],
      unfinished: [],
      evidence: [],
      operation: null,
    });
    try {
      recordResumeBoundary({ ...scope(f), run: RUN, phase: "started" });
      throw new Error("expected a refusal");
    } catch (error) {
      expect(error).toBeInstanceOf(ResumeRefusal);
      expect((error as ResumeRefusal).code).toBe("resume.plan-mismatch");
    }
  });

  test("refuses a plan with no task headings", () => {
    const root = mkdtempSync(join(tmpdir(), "run-resume-notasks-"));
    roots.push(root);
    const planFile = join(root, `${PLAN_ID}.md`);
    writeFileSync(planFile, "# Plan\n\nno tasks\n");
    const sddDir = join(root, "sdd");
    mkdirSync(sddDir, { recursive: true });
    try {
      recordResumeBoundary({ planId: PLAN_ID, planFile, sddDir, run: RUN, phase: "started" });
      throw new Error("expected a refusal");
    } catch (error) {
      expect(error).toBeInstanceOf(ResumeRefusal);
      expect((error as ResumeRefusal).code).toBe("resume.plan-unsupported");
    }
  });
});

describe("cancelResumeBoundary", () => {
  test("clears a started operation and preserves the origin and verified units", () => {
    const f = fixture();
    progress(f.sddDir, "Task 1: complete (aaaaaaa..bbbbbbb, review clean, review: task-1-review.md)");
    review(f.sddDir, 1);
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
    // see skills/mstar-sdd/references/file-handoffs.md (Bound child launch) - the next attempt starts under the origin the rollback preserved.
    const retried = recordResumeBoundary({ ...scope(f), run: RUN, phase: "started", task: 2, operationId: "op-retry" });
    expect(retried.operation).toEqual({ id: "op-retry", task: 2, phase: "started" });
    expect(retried.runId).toBe(RUN.runId);
  });

  test("writes nothing when no checkpoint or operation is recorded", () => {
    const f = fixture();
    expect(cancelResumeBoundary({ planId: PLAN_ID, sddDir: f.sddDir, task: 1, operationId: "op-absent" })).toBeNull();
    expect(readResumeCheckpoint(f.sddDir)).toEqual({ status: "missing" });
    const checkpoint: ResumeCheckpoint = {
      version: 1,
      planId: PLAN_ID,
      runId: RUN.runId,
      startedAt: RUN.startedAt,
      position: 1,
      units: [],
      unfinished: [1, 2, 3],
      evidence: [],
      operation: null,
    };
    writeResumeCheckpoint(f.sddDir, checkpoint);
    expect(cancelResumeBoundary({ planId: PLAN_ID, sddDir: f.sddDir, task: 1, operationId: "op-absent" })).toBeNull();
    expect(readResumeCheckpoint(f.sddDir)).toEqual({ status: "ok", checkpoint });
  });

  test("refuses a checkpoint that belongs to another plan", () => {
    const f = fixture();
    writeResumeCheckpoint(f.sddDir, {
      version: 1,
      planId: "other-plan",
      runId: null,
      startedAt: null,
      position: null,
      units: [],
      unfinished: [],
      evidence: [],
      operation: { id: "op-foreign", task: 1, phase: "started" },
    });
    try {
      cancelResumeBoundary({ planId: PLAN_ID, sddDir: f.sddDir, task: 1, operationId: "op-foreign" });
      throw new Error("expected a refusal");
    } catch (error) {
      expect(error).toBeInstanceOf(ResumeRefusal);
      expect((error as ResumeRefusal).code).toBe("resume.plan-mismatch");
    }
    expect(readResumeCheckpoint(f.sddDir)).toMatchObject({
      status: "ok",
      checkpoint: { planId: "other-plan", operation: { id: "op-foreign", phase: "started" } },
    });
  });

  test("refuses an operation that already settled", () => {
    const f = fixture();
    const started = recordResumeBoundary({ ...scope(f), run: RUN, phase: "started", task: 1, operationId: "op-settled" });
    settleStarted(f, started, "capped");
    try {
      cancelResumeBoundary({ planId: PLAN_ID, sddDir: f.sddDir, task: 1, operationId: "op-settled" });
      throw new Error("expected a refusal");
    } catch (error) {
      expect(error).toBeInstanceOf(ResumeRefusal);
      expect((error as ResumeRefusal).code).toBe("resume.operation-mismatch");
      expect((error as ResumeRefusal).message).toContain("already settled");
    }
    expect(readResumeCheckpoint(f.sddDir)).toMatchObject({
      status: "ok",
      checkpoint: { operation: { id: "op-settled", phase: "settled", outcome: "capped" } },
    });
  });

  test("refuses another operation or another task's attempt", () => {
    const f = fixture();
    recordResumeBoundary({ ...scope(f), run: RUN, phase: "started", task: 1, operationId: "op-recorded" });
    for (const [task, operationId] of [[1, "op-other"], [2, "op-recorded"]] as const) {
      try {
        cancelResumeBoundary({ planId: PLAN_ID, sddDir: f.sddDir, task, operationId });
        throw new Error("expected a refusal");
      } catch (error) {
        expect(error).toBeInstanceOf(ResumeRefusal);
        expect((error as ResumeRefusal).code).toBe("resume.operation-mismatch");
        expect((error as ResumeRefusal).message).toContain("cancel the recorded operation");
      }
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
    progress(
      f.sddDir,
      "Task 1: complete (aaaaaaa..bbbbbbb, review clean, review: task-1-review.md)",
      "Task 2: complete (bbbbbbb..ccccccc, review clean, review: task-2-review.md)",
    );
    review(f.sddDir, 1);
    review(f.sddDir, 2);
    const started = recordResumeBoundary({ ...scope(f), run: RUN, phase: "started", task: 2 });
    const operation = started.operation;
    if (operation === null) throw new Error("fixture expected a recorded operation");
    recordResumeBoundary({ ...scope(f), run: RUN, phase: "settled", task: 2, operationId: operation.id, outcome: "completed" });
    expect(resumeRun(scope(f))).toMatchObject({
      status: "resume",
      skip: [1, 2],
      next: 3,
      unfinished: [3],
      evidence: ["task-1-review.md", "task-2-review.md"],
      checkpointFile: resumeCheckpointPath(f.sddDir),
    });
  });

  test("blocks resume while an operation is recorded as started", () => {
    const f = fixture();
    progress(f.sddDir, "Task 1: complete (aaaaaaa..bbbbbbb, review clean, review: task-1-review.md)");
    review(f.sddDir, 1);
    const started = recordResumeBoundary({ ...scope(f), run: RUN, phase: "started" });
    const status = resumeRun(scope(f));
    expect(status).toMatchObject({ status: "blocked", code: "resume.ambiguous-operation" });
    if (status.status !== "blocked") throw new Error("expected blocked");
    expect(status.operation?.id).toBe(started.operation?.id ?? "");
    expect(status.reason).toContain("never settled");
  });

  test("blocks a corrupt checkpoint instead of resetting itself", () => {
    const f = fixture();
    writeFileSync(resumeCheckpointPath(f.sddDir), "[1, 2, 3]\n");
    expect(resumeRun(scope(f))).toMatchObject({ status: "blocked", code: "resume.corrupt" });
  });

  test("discloses unsupported resume when no checkpoint exists", () => {
    const f = fixture();
    progress(f.sddDir, "Task 1: complete (aaaaaaa..bbbbbbb, review clean, review: task-1-review.md)");
    const status = resumeRun(scope(f));
    expect(status).toMatchObject({ status: "unsupported", skip: [1], next: 2 });
    if (status.status !== "unsupported") throw new Error("expected unsupported");
    expect(status.reason).toContain("no resume checkpoint");
  });

  test("reports complete when every declared unit is verified", () => {
    const f = fixture(2);
    progress(
      f.sddDir,
      "Task 1: complete (aaaaaaa..bbbbbbb, review clean, review: task-1-review.md)",
      "Task 2: complete (bbbbbbb..ccccccc, review clean, review: task-2-review.md)",
    );
    review(f.sddDir, 1);
    review(f.sddDir, 2);
    const status = resumeRun(scope(f));
    expect(status).toMatchObject({ status: "complete", skip: [1, 2], next: null, unfinished: [] });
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

  test("keeps a reviewed row missing its report pointer, an empty pointer, and a contradictory row unfinished", () => {
    const f = fixture(3);
    progress(
      f.sddDir,
      "Task 1: complete (aaaaaaa..bbbbbbb, review clean)",
      "Task 2: complete (bbbbbbb..ccccccc, review clean, review mode: none)",
      "Task 3: complete (ccccccc..ddddddd, review clean, review: \"\")",
    );
    expect(deriveResumeState({ ...f, taskReview: "none" }).units).toEqual([]);
  });

  test("does not verify a row whose review clause left the clean-up pending", () => {
    const f = fixture();
    progress(f.sddDir, "Task 1: complete (aaaaaaa..bbbbbbb, review clean-up pending, review: task-1-review.md)");
    review(f.sddDir, 1);
    const derived = deriveResumeState(f);
    expect(derived.units).toEqual([]);
    expect(derived.gaps.map((gap) => gap.task)).toEqual([1, 2, 3]);
  });

  test("blocks resume on an unreadable ledger and keeps the saved checkpoint", () => {
    const f = fixture();
    progress(f.sddDir, "Task 1: complete (aaaaaaa..bbbbbbb, review clean, review: task-1-review.md)");
    review(f.sddDir, 1);
    const started = recordResumeBoundary({ ...scope(f), run: RUN, phase: "started" });
    // see skills/mstar-sdd/references/file-handoffs.md (Progress ledger) - a non-file ledger path is the failure class: the rows are unknown, never empty.
    rmSync(join(f.sddDir, "progress.md"));
    mkdirSync(join(f.sddDir, "progress.md"));
    const status = resumeRun(scope(f));
    expect(status).toMatchObject({ status: "blocked", code: "resume.ledger-unreadable" });
    if (status.status !== "blocked") throw new Error("expected a blocked resume");
    expect(status.reason).toContain(join(f.sddDir, "progress.md"));
    try {
      recordResumeBoundary({ ...scope(f), run: RUN, phase: "settled", task: started.operation!.task, operationId: started.operation!.id, outcome: "capped" });
      throw new Error("expected a refusal");
    } catch (error) {
      expect(error).toMatchObject({ code: "resume.ledger-unreadable" });
    }
    expect(readResumeCheckpoint(f.sddDir)).toEqual({ status: "ok", checkpoint: started });
  });

  test("settles under a restarted shell by keeping the origin the attempt started with", () => {
    const f = fixture();
    const started = recordResumeBoundary({ ...scope(f), run: RUN, phase: "started", task: 1 });
    const operation = started.operation;
    if (operation === null) throw new Error("fixture expected a recorded operation");
    // see skills/mstar-sdd/references/file-handoffs.md (Progress ledger) - a restarted shell inherits no origin, and the settlement must not clear the saved one.
    const noOrigin = recordResumeBoundary({ ...scope(f), run: null, phase: "settled", operationId: operation.id, task: 1, outcome: "capped" });
    expect([noOrigin.runId, noOrigin.startedAt]).toEqual([RUN.runId, RUN.startedAt]);
    const again = recordResumeBoundary({ ...scope(f), run: RUN, phase: "started", task: 1 });
    const second = again.operation;
    if (second === null) throw new Error("fixture expected a recorded operation");
    const otherRun = { runId: "run-2", startedAt: "2026-12-10T12:00:00.000Z" };
    const underB = recordResumeBoundary({ ...scope(f), run: otherRun, phase: "settled", operationId: second.id, task: 1, outcome: "completed" });
    expect([underB.runId, underB.startedAt]).toEqual([RUN.runId, RUN.startedAt]);
    const status = resumeRun(scope(f));
    if (status.status !== "resume") throw new Error(`expected a resumable run, received ${status.status}`);
    expect(status.origin).toEqual(RUN);
  });

  test("blocks a checkpoint written for another plan", () => {
    const f = fixture();
    writeResumeCheckpoint(f.sddDir, {
      version: 1,
      planId: "other-plan",
      runId: null,
      startedAt: null,
      position: 1,
      units: [],
      unfinished: [1, 2, 3],
      evidence: [],
      operation: null,
    });
    expect(resumeRun(scope(f))).toMatchObject({ status: "blocked", code: "resume.plan-mismatch" });
  });

  test("blocks a started operation even when the plan no longer declares Task headings", () => {
    const f = fixture();
    const started = recordResumeBoundary({ ...scope(f), run: RUN, phase: "started", task: 1 });
    writeFileSync(f.planFile, "# Plan\n\nrewritten without Task headings\n");
    const status = resumeRun(scope(f));
    expect(status).toMatchObject({ status: "blocked", code: "resume.ambiguous-operation" });
    if (status.status !== "blocked") throw new Error("expected blocked");
    expect(status.operation?.id).toBe(started.operation?.id ?? "");
  });

  test("blocks a foreign-plan checkpoint even when the plan declares no Task headings", () => {
    const f = fixture();
    writeResumeCheckpoint(f.sddDir, {
      version: 1,
      planId: "other-plan",
      runId: null,
      startedAt: null,
      position: 1,
      units: [],
      unfinished: [1, 2, 3],
      evidence: [],
      operation: null,
    });
    writeFileSync(f.planFile, "# Plan\n\nrewritten without Task headings\n");
    expect(resumeRun(scope(f))).toMatchObject({ status: "blocked", code: "resume.plan-mismatch" });
  });

  test("still reports a plan without Task headings unsupported when no checkpoint exists", () => {
    const f = fixture();
    writeFileSync(f.planFile, "# Plan\n\nrewritten without Task headings\n");
    const status = resumeRun(scope(f));
    expect(status).toMatchObject({ status: "unsupported" });
    if (status.status !== "unsupported") throw new Error("expected unsupported");
    expect(status.reason).toContain("no Task headings");
  });

  test("resumes a checkpoint provided by the caller without re-reading the file", () => {
    const f = fixture();
    progress(f.sddDir, "Task 1: complete (aaaaaaa..bbbbbbb, review clean, review: task-1-review.md)");
    const checkpoint: ResumeCheckpointRead = {
      status: "ok",
      checkpoint: { version: 1, planId: PLAN_ID, runId: null, startedAt: null, position: 1, units: [], unfinished: [1, 2, 3], evidence: [], operation: null },
    };
    expect(resumeRun({ ...scope(f), checkpoint })).toMatchObject({ status: "resume", skip: [1], next: 2 });
  });
});

describe("resetResumeCheckpoint", () => {
  test("refuses to rebuild a corrupt checkpoint until its possible effects are reconciled", () => {
    const f = fixture();
    progress(f.sddDir, "Task 1: complete (aaaaaaa..bbbbbbb, review clean, review: task-1-review.md)");
    writeFileSync(resumeCheckpointPath(f.sddDir), "{ not json\n");
    expect(resumeRun(scope(f))).toMatchObject({ status: "blocked", code: "resume.corrupt" });
    try {
      resetResumeCheckpoint({ ...scope(f), run: RUN });
      throw new Error("expected a refusal");
    } catch (error) {
      expect(error).toBeInstanceOf(ResumeRefusal);
      expect((error as ResumeRefusal).code).toBe("resume.unreconciled-corrupt");
      expect((error as ResumeRefusal).message).toContain("--reconciled");
    }
    // see skills/mstar-sdd/references/file-handoffs.md (Progress ledger) — the refusal leaves the checkpoint unusable for resume, not a particular byte sequence.
    expect(resumeRun(scope(f))).toMatchObject({ status: "blocked", code: "resume.corrupt" });
  });

  test("rebuilds a corrupt checkpoint once the caller reports the effects reconciled", () => {
    const f = fixture();
    progress(f.sddDir, "Task 1: complete (aaaaaaa..bbbbbbb, review clean, review: task-1-review.md)");
    writeFileSync(resumeCheckpointPath(f.sddDir), "{ not json\n");
    const rebuilt = resetResumeCheckpoint({ ...scope(f), run: RUN, reconciled: true });
    expect(rebuilt).toMatchObject({ planId: PLAN_ID, position: 2, unfinished: [2, 3], operation: null });
    expect(resumeRun(scope(f))).toMatchObject({ status: "resume", skip: [1], next: 2 });
  });

  test("refuses to reset a checkpoint that belongs to another plan", () => {
    const f = fixture();
    writeResumeCheckpoint(f.sddDir, {
      version: 1,
      planId: "other-plan",
      runId: null,
      startedAt: null,
      position: 1,
      units: [],
      unfinished: [1, 2, 3],
      evidence: [],
      operation: null,
    });
    try {
      resetResumeCheckpoint({ ...scope(f), run: RUN });
      throw new Error("expected a refusal");
    } catch (error) {
      expect(error).toBeInstanceOf(ResumeRefusal);
      expect((error as ResumeRefusal).code).toBe("resume.plan-mismatch");
    }
    expect(readResumeCheckpoint(f.sddDir)).toMatchObject({ status: "ok", checkpoint: { planId: "other-plan" } });
  });

  test("rebuilds without reconciliation when no checkpoint was ever written", () => {
    const f = fixture();
    const rebuilt = resetResumeCheckpoint({ ...scope(f), run: RUN });
    expect(rebuilt).toMatchObject({ position: 1, unfinished: [1, 2, 3], operation: null });
  });

  test("refuses to reset past an unsettled operation", () => {
    const f = fixture();
    recordResumeBoundary({ ...scope(f), run: RUN, phase: "started" });
    expect(resumeRun(scope(f))).toMatchObject({ status: "blocked", code: "resume.ambiguous-operation" });
    try {
      resetResumeCheckpoint({ ...scope(f), run: RUN });
      throw new Error("expected a refusal");
    } catch (error) {
      expect(error).toBeInstanceOf(ResumeRefusal);
      expect((error as ResumeRefusal).code).toBe("resume.ambiguous-operation");
    }
    expect(resumeRun(scope(f))).toMatchObject({ status: "blocked", code: "resume.ambiguous-operation" });
  });
});

// The measurement fixture: a capped unit is a premature stop, and the resumed context
// continues the origin the resume decision returned instead of restarting the clock.
// see skills/mstar-harness-core/references/execution-contract.md § Verification boundaries
describe("measurement fixture \u2014 inherited origin across a resume", () => {
  test("a resumed run measures elapsed from the origin the resume returned and skips only the verified unit", () => {
    const f = fixture();
    progress(f.sddDir, "Task 1: complete (aaaaaaa..bbbbbbb, review clean, review: task-1-review.md)");
    review(f.sddDir, 1);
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
    try {
      recordResumeBoundary({ ...scope(f), run: RUN, phase: "started" });
      throw new Error("expected a refusal");
    } catch (error) {
      expect(error).toBeInstanceOf(ResumeRefusal);
      expect((error as ResumeRefusal).code).toBe("resume.busy");
      expect((error as ResumeRefusal).message).toContain(lock);
    }
    expect(existsSync(resumeCheckpointPath(f.sddDir))).toBe(false);
  });

  test("reclaims a stale lock left by a dead transition", () => {
    const f = fixture();
    const lock = resumeLockPath(f.sddDir);
    writeFileSync(lock, JSON.stringify({ pid: process.pid + 1, at: new Date().toISOString() }));
    const past = new Date(Date.now() - 60_000);
    utimesSync(lock, past, past);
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
  });

  test("lets exactly one waiter reclaim a stale lock", async () => {
    const f = fixture();
    const lock = resumeLockPath(f.sddDir);
    writeFileSync(lock, JSON.stringify({ pid: process.pid + 1, at: new Date().toISOString() }));
    const past = new Date(Date.now() - 60_000);
    utimesSync(lock, past, past);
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
  });
});
