import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { executeCommand } from "../src/index.js";
import type { CommandEnvelope, InvocationContext } from "../src/types.js";

const tempDirs: string[] = [];
let tempRoot = "";

beforeEach(() => {
  tempRoot = realpathSync(mkdtempSync(path.join(os.tmpdir(), "mstar-run-steering-gate-")));
  tempDirs.push(tempRoot);
});

afterEach(() => {
  for (const dir of tempDirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

function invocation(cwd: string): InvocationContext {
  return {
    cwd,
    controlRoot: null,
    versions: { engine: null, cli: "test", plugin: null, host: null, platform: "test" },
    signal: new AbortController().signal,
    effects: {
      async readInput() { return ""; },
      async spawn() { throw new Error("run commands must not spawn a process"); },
      async startView() { throw new Error("viewer is unavailable in this test"); },
      async openBrowser() { throw new Error("browser is unavailable in this test"); },
    },
  };
}

function okData<T>(envelope: CommandEnvelope): T {
  if (envelope.status !== "ok") throw new Error(`expected ok, got ${envelope.status} ${envelope.code}: ${envelope.message ?? ""}`);
  return envelope.data as T;
}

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
  const repo = path.join(tempRoot, "repo");
  mkdirSync(repo, { recursive: true });
  git(repo, ["init", "-q", "-b", "main"]);
  git(repo, ["config", "user.email", "test@example.com"]);
  git(repo, ["config", "user.name", "Test"]);
  writeFileSync(path.join(repo, "base.txt"), "base\n");
  git(repo, ["add", "."]);
  git(repo, ["commit", "-q", "-m", "base"]);
  const base = git(repo, ["rev-parse", "HEAD"]);
  git(repo, ["checkout", "-q", "-b", branch]);
  mkdirSync(path.dirname(path.join(repo, file)), { recursive: true });
  writeFileSync(path.join(repo, file), "change\n");
  git(repo, ["add", "."]);
  git(repo, ["commit", "-q", "-m", "branch work"]);
  const branchHead = git(repo, ["rev-parse", "HEAD"]);
  git(repo, ["checkout", "-q", "main"]);
  git(repo, ["merge", "-q", "--no-ff", branch, "-m", "merge branch"]);
  return { repo, base, branchHead };
}

function writeSteeringMemo(filePath: string, memoId: string, status: "open" | "resolved"): void {
  mkdirSync(path.dirname(filePath), { recursive: true });
  writeFileSync(
    filePath,
    `---\nmemo_id: ${memoId}\nstatus: ${status}\n---\n# Memo ${memoId}\n\n## Finding\n\npending\n`,
    "utf8",
  );
}

function recoveryOf(envelope: CommandEnvelope): string {
  return String((envelope.details as Record<string, unknown> | undefined)?.recovery ?? envelope.recovery ?? "");
}

describe("run command steering memo gate", () => {
  test("run.land and run.archive refuse with coordination.steering-unresolved while open memos exist", async () => {
    const { repo, base, branchHead } = repoWithMergedBranch("feat/t1", "src/a.txt");
    const harness = path.join(tempRoot, "harness");
    const ctx = invocation(tempRoot);
    okData(await executeCommand("run.init", { id: "test-run", base, target: "main", harness }, ctx));
    okData(await executeCommand("run.track", {
      run: "test-run", track: "t1", worktree: repo, branch: "feat/t1", paths: "src/a.txt", head: branchHead, harness,
    }, ctx));
    const evidenceDir = path.join(harness, "evidence", "test-run");
    writeSteeringMemo(path.join(evidenceDir, "steering", "memo-alpha.md"), "memo-alpha", "open");

    const landRefused = await executeCommand("run.land", { run: "test-run", track: "t1", harness }, ctx);
    expect(landRefused).toMatchObject({ status: "refused", code: "coordination.steering-unresolved", exitCode: 1 });
    expect(JSON.stringify(landRefused.details ?? {})).toContain("memo-alpha");
    expect(recoveryOf(landRefused)).toContain("mstar verify resolve-memo");
    expect(recoveryOf(landRefused)).toContain("mstar verify record");

    writeSteeringMemo(path.join(evidenceDir, "plan-demo", "steering", "memo-beta.md"), "memo-beta", "open");
    const archiveRefused = await executeCommand("run.archive", { run: "test-run", outcome: "completed", reason: "done", harness }, ctx);
    expect(archiveRefused).toMatchObject({ status: "refused", code: "coordination.steering-unresolved", exitCode: 1 });
    expect(JSON.stringify(archiveRefused.details ?? {})).toContain("memo-beta");
    expect(recoveryOf(archiveRefused)).toContain("mstar verify resolve-memo");
    expect(recoveryOf(archiveRefused)).toContain("mstar verify record");
    const ledgerAfterRefusal = JSON.parse(readFileSync(path.join(harness, "runs", "test-run", "ledger.json"), "utf8")) as { status: string };
    expect(ledgerAfterRefusal.status).toBe("active");

    writeSteeringMemo(path.join(evidenceDir, "steering", "memo-alpha.md"), "memo-alpha", "resolved");
    writeSteeringMemo(path.join(evidenceDir, "plan-demo", "steering", "memo-beta.md"), "memo-beta", "resolved");
    const archived = okData<{ status: string }>(
      await executeCommand("run.archive", { run: "test-run", outcome: "completed", reason: "done", harness }, ctx),
    );
    expect(archived.status).toBe("completed");
  }, 60_000);

  test("run.status includes disk-scanned open memos and surfaces steering pending decisions", async () => {
    const harness = path.join(tempRoot, "harness");
    const ctx = invocation(tempRoot);
    okData(await executeCommand("run.init", { id: "test-run", base: "abc123", target: "main", harness }, ctx));
    const evidenceDir = path.join(harness, "evidence", "test-run");
    writeSteeringMemo(path.join(evidenceDir, "steering", "memo-001.md"), "memo-001", "open");
    writeSteeringMemo(path.join(evidenceDir, "steering", "memo-resolved.md"), "memo-resolved", "resolved");
    mkdirSync(path.join(evidenceDir, "plan-demo"), { recursive: true });
    writeFileSync(path.join(evidenceDir, "plan-demo", "manifest.json"), JSON.stringify({ memos: [] }), "utf8");
    writeSteeringMemo(path.join(evidenceDir, "plan-demo", "steering", "memo-002.md"), "memo-002", "open");

    const status = okData<{
      pendingDecisions: Array<{ bundleId: string; decisionKey: string; kind: string }>;
      verification: { present: boolean; openMemos: Array<{ memoId: string }> };
    }>(await executeCommand("run.status", { run: "test-run", harness }, ctx));

    const openMemoIds = status.verification.openMemos.map((memo) => memo.memoId);
    expect(openMemoIds).toContain("memo-001");
    expect(openMemoIds).toContain("memo-002");
    expect(openMemoIds).not.toContain("memo-resolved");

    const steeringDecisions = status.pendingDecisions.filter((decision) => decision.kind === "steering");
    expect(steeringDecisions).toEqual(expect.arrayContaining([
      expect.objectContaining({ bundleId: "evidence:test-run", decisionKey: "steering:memo-001", kind: "steering" }),
      expect.objectContaining({ bundleId: "evidence:test-run/plan-demo", decisionKey: "steering:memo-002", kind: "steering" }),
    ]));
  });
});
