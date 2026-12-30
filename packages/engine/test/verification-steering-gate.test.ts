import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  RunError,
  archiveRun,
  initRun,
  landRunTrack,
  readRunLedger,
  runStatus,
  upsertRunTrack,
} from "../src/domains/run/index.js";

let tempRoot = "";

beforeEach(() => {
  tempRoot = realpathSync(mkdtempSync(join(tmpdir(), "mstar-verify-steering-gate-")));
});

afterEach(() => {
  rmSync(tempRoot, { recursive: true, force: true });
});

function git(cwd: string, args: readonly string[]): string {
  return execFileSync("git", ["-C", cwd, ...args], {
    encoding: "utf8",
    env: {
      ...process.env,
      GIT_AUTHOR_NAME: "Test",
      GIT_AUTHOR_EMAIL: "test@example.com",
      GIT_COMMITTER_NAME: "Test",
      GIT_COMMITTER_EMAIL: "test@example.com",
    },
  }).trim();
}

function repoWithMergedBranch(branch: string, file: string): { repo: string; base: string; branchHead: string } {
  const repo = join(tempRoot, "repo");
  mkdirSync(repo, { recursive: true });
  git(repo, ["init", "-q", "-b", "main"]);
  git(repo, ["config", "user.email", "test@example.com"]);
  git(repo, ["config", "user.name", "Test"]);
  writeFileSync(join(repo, "base.txt"), "base\n");
  git(repo, ["add", "."]);
  git(repo, ["commit", "-q", "-m", "base"]);
  const base = git(repo, ["rev-parse", "HEAD"]);
  git(repo, ["checkout", "-q", "-b", branch]);
  mkdirSync(join(repo, file, ".."), { recursive: true });
  writeFileSync(join(repo, file), "change\n");
  git(repo, ["add", "."]);
  git(repo, ["commit", "-q", "-m", "branch work"]);
  const branchHead = git(repo, ["rev-parse", "HEAD"]);
  git(repo, ["checkout", "-q", "main"]);
  git(repo, ["merge", "-q", "--no-ff", branch, "-m", "merge branch"]);
  return { repo, base, branchHead };
}

function setupLandableRun(runId = "test-run"): { harnessDir: string; repo: string } {
  const { repo, base, branchHead } = repoWithMergedBranch("feat/t1", "src/a.txt");
  const harnessDir = join(tempRoot, "harness");
  initRun({ harnessDir, id: runId, base, target: "main", mode: "single", plan: null });
  upsertRunTrack({
    harnessDir,
    runId,
    trackId: "t1",
    worktree: repo,
    branch: "feat/t1",
    paths: ["src/a.txt"],
    head: branchHead,
  });
  return { harnessDir, repo };
}

function writeSteeringMemo(evidenceDir: string, memoId: string, status: "open" | "resolved"): void {
  const dir = join(evidenceDir, "steering");
  mkdirSync(dir, { recursive: true });
  writeFileSync(
    join(dir, `${memoId}.md`),
    `---\nmemo_id: ${memoId}\nstatus: ${status}\n---\n# Memo ${memoId}\n\n## Finding\n\npending\n`,
    "utf8",
  );
}

function writeManifest(evidenceDir: string, memos: readonly Record<string, unknown>[]): void {
  mkdirSync(evidenceDir, { recursive: true });
  writeFileSync(join(evidenceDir, "manifest.json"), JSON.stringify({ memos }), "utf8");
}

function expectSteeringRefusal(fn: () => unknown, memoIds: readonly string[]): RunError {
  let caught: unknown;
  try {
    fn();
  } catch (error) {
    caught = error;
  }
  expect(caught).toBeInstanceOf(RunError);
  const refusal = caught as RunError;
  expect(refusal.code).toBe("coordination.steering-unresolved");
  const detailsText = JSON.stringify(refusal.details);
  for (const memoId of memoIds) expect(detailsText).toContain(memoId);
  const recovery = typeof refusal.details.recovery === "string" ? refusal.details.recovery : "";
  expect(recovery).toContain("mstar verify resolve-memo");
  expect(recovery).toContain("mstar verify record");
  return refusal;
}

describe("run steering memo hard gate", () => {
  test("landRunTrack refuses with coordination.steering-unresolved on run-level and nested open memos", () => {
    const { harnessDir } = setupLandableRun();
    const evidenceDir = join(harnessDir, "evidence", "test-run");
    writeSteeringMemo(evidenceDir, "memo-alpha", "open");
    writeSteeringMemo(join(evidenceDir, "plan-demo"), "memo-beta", "open");
    writeSteeringMemo(evidenceDir, "memo-resolved", "resolved");

    const refusal = expectSteeringRefusal(
      () => landRunTrack({ harnessDir, runId: "test-run", trackId: "t1" }),
      ["memo-alpha", "memo-beta"],
    );
    expect(JSON.stringify(refusal.details)).not.toContain("memo-resolved");
    const ledger = readRunLedger(harnessDir, "test-run");
    expect(ledger.tracks[0]?.status).not.toBe("landed");
    expect(ledger.status).toBe("active");
  });

  test("landRunTrack refuses on an open memo recorded only in a nested manifest", () => {
    const { harnessDir } = setupLandableRun();
    const planEvidence = join(harnessDir, "evidence", "test-run", "plan-demo");
    writeManifest(planEvidence, [{ memo_id: "memo-manifest", status: "open", cp: "CP1" }]);

    expectSteeringRefusal(
      () => landRunTrack({ harnessDir, runId: "test-run", trackId: "t1" }),
      ["memo-manifest"],
    );
  });

  test("landRunTrack lands when only resolved Steering Memos exist", () => {
    const { harnessDir } = setupLandableRun();
    const evidenceDir = join(harnessDir, "evidence", "test-run");
    writeManifest(evidenceDir, [{ memo_id: "memo-closed", status: "resolved", cp: "CP1" }]);
    writeSteeringMemo(evidenceDir, "memo-closed", "resolved");

    const landed = landRunTrack({ harnessDir, runId: "test-run", trackId: "t1" });
    expect(landed.track.status).toBe("landed");
  });

  test("archiveRun refuses with coordination.steering-unresolved on open memos and archives clean runs", () => {
    const harnessDir = join(tempRoot, "harness");
    initRun({ harnessDir, id: "test-run", base: "abc123", target: "main", mode: "single", plan: null });
    const evidenceDir = join(harnessDir, "evidence", "test-run");
    writeSteeringMemo(evidenceDir, "memo-archive", "open");
    writeManifest(join(evidenceDir, "plan-demo"), [{ memo_id: "memo-plan", status: "open", cp: "CP1" }]);

    expectSteeringRefusal(
      () => archiveRun({ harnessDir, runId: "test-run", outcome: "completed", reason: "done" }),
      ["memo-archive", "memo-plan"],
    );
    expect(readRunLedger(harnessDir, "test-run").status).toBe("active");

    writeSteeringMemo(evidenceDir, "memo-archive", "resolved");
    writeManifest(join(evidenceDir, "plan-demo"), [{ memo_id: "memo-plan", status: "resolved", cp: "CP1" }]);
    const archived = archiveRun({ harnessDir, runId: "test-run", outcome: "completed", reason: "done" });
    expect(archived.status).toBe("completed");
  });

  test("runStatus includes disk-scanned open memos from one-level and two-level evidence dirs", () => {
    const harnessDir = join(tempRoot, "harness");
    initRun({ harnessDir, id: "test-run", base: "abc123", target: "main", mode: "single", plan: null });
    const evidenceDir = join(harnessDir, "evidence", "test-run");
    writeSteeringMemo(evidenceDir, "memo-disk-one", "open");
    writeManifest(join(evidenceDir, "plan-demo"), []);
    writeSteeringMemo(join(evidenceDir, "plan-demo"), "memo-disk-two", "open");
    writeSteeringMemo(evidenceDir, "memo-disk-resolved", "resolved");

    const status = runStatus(harnessDir, "test-run");
    const ids = status.verification.openMemos.map((memo) => memo.memoId);
    expect(ids).toContain("memo-disk-one");
    expect(ids).toContain("memo-disk-two");
    expect(ids).not.toContain("memo-disk-resolved");
  });
});
