/**
 * run-resume — the SDD resume checkpoint, the ledger rule that decides which
 * units resume may skip, and the operation identity that stops a started unit
 * from being replayed blind.
 *
 * The verification marker is the PM-owned `Task N: complete` progress entry.
 * A review report alone never verifies a task: the plan's own mode decides
 * whether a completed task also carries one.
 *
 * see skills/mstar-sdd/references/file-handoffs.md § Resume checkpoint
 */
import { afterEach, describe, expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import {
  RESUME_CHECKPOINT_FILE,
  ResumeRefusal,
  deriveResumeState,
  readResumeCheckpoint,
  recordResumeBoundary,
  resetResumeCheckpoint,
  resumeCheckpointPath,
  resumeRun,
  writeResumeCheckpoint,
  type ResumeCheckpoint,
  type ResumeCheckpointRead,
} from "./run-resume.js";

const roots: string[] = [];
afterEach(() => {
  for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true });
});

const RUN = { runId: "run-1", startedAt: "2026-12-10T10:00:00.000Z" };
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
  return recordResumeBoundary({ ...scope(f), run: RUN, phase: "settled", operationId: operation.id, outcome });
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
    expect(derived.gaps[0]).toEqual({ task: 1, reason: 'progress.md records no "Task 1: complete" entry' });
  });

  test("verifies a complete ledger entry that names no review report", () => {
    const f = fixture();
    progress(f.sddDir, "Task 1: complete (aaaaaaa..bbbbbbb, review mode: none)");
    const derived = deriveResumeState(f);
    expect(derived.units).toEqual([{ task: 1, commits: "aaaaaaa..bbbbbbb", review: null }]);
    expect(derived.gaps.map((gap) => gap.task)).toEqual([2, 3]);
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
      recordResumeBoundary({ ...scope(f), run: RUN, phase: "settled", operationId: "other", outcome: "completed" });
      throw new Error("expected a refusal");
    } catch (error) {
      expect(error).toBeInstanceOf(ResumeRefusal);
      expect((error as ResumeRefusal).code).toBe("resume.operation-mismatch");
      expect((error as ResumeRefusal).exitCode).toBe(2);
    }
  });

  test("requires operation identity to settle when nothing was recorded as started", () => {
    const f = fixture();
    expect(() => recordResumeBoundary({ ...scope(f), run: RUN, phase: "settled", task: 1, outcome: "completed" })).toThrow(ResumeRefusal);
    const settled = recordResumeBoundary({ ...scope(f), run: RUN, phase: "settled", task: 1, operationId: "op-1", outcome: "completed" });
    expect(settled.operation).toEqual({ id: "op-1", task: 1, phase: "settled", outcome: "completed" });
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
    recordResumeBoundary({ ...scope(f), run: RUN, phase: "settled", task: 2, operationId: "op-2", outcome: "completed" });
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
      "Task 2: complete (bbbbbbb..ccccccc, review mode: none)",
    );
    review(f.sddDir, 1);
    const status = resumeRun(scope(f));
    expect(status).toMatchObject({ status: "complete", skip: [1, 2], next: null, unfinished: [] });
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
  test("rebuilds a corrupt checkpoint from the artifacts", () => {
    const f = fixture();
    progress(f.sddDir, "Task 1: complete (aaaaaaa..bbbbbbb, review clean, review: task-1-review.md)");
    writeFileSync(resumeCheckpointPath(f.sddDir), "{ not json\n");
    expect(resumeRun(scope(f))).toMatchObject({ status: "blocked", code: "resume.corrupt" });
    const rebuilt = resetResumeCheckpoint({ ...scope(f), run: RUN });
    expect(rebuilt).toMatchObject({ planId: PLAN_ID, position: 2, unfinished: [2, 3], operation: null });
    expect(resumeRun(scope(f))).toMatchObject({ status: "resume", skip: [1], next: 2 });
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

describe("checkpoint file", () => {
  test("lives under {SDD_DIR} under a stable name", () => {
    const f = fixture();
    expect(resumeCheckpointPath(f.sddDir)).toBe(join(f.sddDir, RESUME_CHECKPOINT_FILE));
  });
});
