import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { hostname } from "node:os";
import os from "node:os";
import path from "node:path";
import { executeCommand } from "../src/index.js";
import type { CommandEnvelope, InvocationContext } from "../src/types.js";

const tempDirs: string[] = [];
let tempRoot = "";

beforeEach(() => {
  tempRoot = realpathSync(mkdtempSync(path.join(os.tmpdir(), "mstar-run-commands-")));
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

function repoWithBranch(branch: string, file: string): { repo: string; base: string; branchHead: string; mainHead: string } {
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
  const mainHead = git(repo, ["rev-parse", "HEAD"]);
  return { repo, base, branchHead, mainHead };
}

describe("run commands", () => {
  test("run commands reject malformed input with command.invalid-input", async () => {
    const ctx = invocation(tempRoot);
    expect(await executeCommand("run.init", {}, ctx)).toMatchObject({ status: "usage", code: "command.invalid-input" });
    expect(await executeCommand("run.track", {}, ctx)).toMatchObject({ status: "usage", code: "command.invalid-input" });
  });
  test("run.init creates the ledger and refuses a duplicate run id", async () => {
    const harness = path.join(tempRoot, "harness");
    const ctx = invocation(tempRoot);
    const created = okData<{ id: string; status: string }>(
      await executeCommand("run.init", { id: "r1", base: "abc123", target: "main", mode: "multi", harness }, ctx),
    );
    expect(created).toMatchObject({ id: "r1", status: "active" });
    expect(existsSync(path.join(harness, "runs", "r1", "ledger.json"))).toBe(true);
    expect(existsSync(path.join(harness, "runs", "r1", "ledger.md"))).toBe(true);

    const duplicate = await executeCommand("run.init", { id: "r1", base: "abc123", target: "main", harness }, ctx);
    expect(duplicate).toMatchObject({ status: "refused", code: "run.already-exists" });
  });

  test("run.track refuses overlapping worktree, branch and owned paths with run.ownership-conflict", async () => {
    const harness = path.join(tempRoot, "harness");
    const ctx = invocation(tempRoot);
    okData(await executeCommand("run.init", { id: "r1", base: "abc123", target: "main", harness }, ctx));
    okData(await executeCommand("run.track", {
      run: "r1", track: "t1", worktree: "/tmp/wt-a", branch: "feat/a", paths: "packages/engine,packages/cli", harness,
    }, ctx));

    const worktreeConflict = await executeCommand("run.track", { run: "r1", track: "t2", worktree: "/tmp/wt-a", branch: "feat/b", harness }, ctx);
    expect(worktreeConflict).toMatchObject({ status: "refused", code: "run.ownership-conflict", details: { conflicting_track: "t1", field: "worktree" } });
    const branchConflict = await executeCommand("run.track", { run: "r1", track: "t3", worktree: "/tmp/wt-b", branch: "feat/a", harness }, ctx);
    expect(branchConflict).toMatchObject({ status: "refused", code: "run.ownership-conflict", details: { conflicting_track: "t1", field: "branch" } });
    const pathConflict = await executeCommand("run.track", { run: "r1", track: "t4", worktree: "/tmp/wt-c", branch: "feat/c", paths: "packages/engine/src/x", harness }, ctx);
    expect(pathConflict).toMatchObject({ status: "refused", code: "run.ownership-conflict", details: { conflicting_track: "t1", field: "owned_paths" } });
  });

  test("run.track normalizes path claims and clears landed proof on reopen", async () => {
    const harness = path.join(tempRoot, "harness");
    const ctx = invocation(tempRoot);
    okData(await executeCommand("run.init", { id: "r1", base: "abc123", target: "main", harness }, ctx));
    okData(await executeCommand("run.track", { run: "r1", track: "t1", worktree: "/tmp/wt-a", branch: "feat/a", paths: "src", harness }, ctx));
    const rootConflict = await executeCommand("run.track", { run: "r1", track: "t2", worktree: "/tmp/wt-b", branch: "feat/b", paths: ".", harness }, ctx);
    expect(rootConflict).toMatchObject({ status: "refused", code: "run.ownership-conflict" });
    const dotConflict = await executeCommand("run.track", { run: "r1", track: "t3", worktree: "/tmp/wt-c", branch: "feat/c", paths: "docs/../src/file.txt", harness }, ctx);
    expect(dotConflict).toMatchObject({ status: "refused", code: "run.ownership-conflict" });
    okData(await executeCommand("run.track", { run: "r1", track: "t1", status: "landed", head: "abc123", harness }, ctx));
    const implicitEdit = await executeCommand("run.track", { run: "r1", track: "t1", head: "def456", harness }, ctx);
    expect(implicitEdit).toMatchObject({ status: "refused", code: "run.track-reopen-required" });
    const reopened = okData<{ tracks: Array<{ id: string; status: string; landed: unknown }> }>(
      await executeCommand("run.track", { run: "r1", track: "t1", status: "active", harness }, ctx),
    );
    expect(reopened.tracks[0]).toMatchObject({ status: "active", landed: null });
  });

  test("run.land refuses a merge commit that is not on the target branch", async () => {
    const repo = path.join(tempRoot, "unmerged-repo");
    mkdirSync(repo, { recursive: true });
    git(repo, ["init", "-q", "-b", "main"]);
    git(repo, ["config", "user.email", "test@example.com"]);
    git(repo, ["config", "user.name", "Test"]);
    writeFileSync(path.join(repo, "base.txt"), "base\n");
    git(repo, ["add", "."]);
    git(repo, ["commit", "-q", "-m", "base"]);
    const base = git(repo, ["rev-parse", "HEAD"]);
    git(repo, ["checkout", "-q", "-b", "feat/unmerged"]);
    mkdirSync(path.join(repo, "src"), { recursive: true });
    writeFileSync(path.join(repo, "src", "unmerged.txt"), "unmerged\n");
    git(repo, ["add", "."]);
    git(repo, ["commit", "-q", "-m", "unmerged work"]);
    const branchHead = git(repo, ["rev-parse", "HEAD"]);
    git(repo, ["checkout", "-q", "main"]);
    const harness = path.join(tempRoot, "harness");
    const ctx = invocation(tempRoot);
    okData(await executeCommand("run.init", { id: "r1", base, target: "main", harness }, ctx));
    okData(await executeCommand("run.track", { run: "r1", track: "t1", worktree: repo, branch: "feat/unmerged", paths: "src/unmerged.txt", harness }, ctx));
    const refused = await executeCommand("run.land", { run: "r1", track: "t1", mergeCommit: branchHead, harness }, ctx);
    expect(refused).toMatchObject({ status: "refused", code: "run.merge-commit-not-on-target" });
  }, 60_000);

  test("run.land proves a merge, enforces stack order and recovers a stale lock", async () => {
    const { repo, base, branchHead } = repoWithBranch("feat/t1", "src/a.txt");
    const harness = path.join(tempRoot, "harness");
    const ctx = invocation(tempRoot);
    okData(await executeCommand("run.init", { id: "r1", base, target: "main", mode: "stack", harness }, ctx));
    okData(await executeCommand("run.track", { run: "r1", track: "t1", worktree: repo, branch: "feat/t1", paths: "src/a.txt", head: branchHead, harness }, ctx));

    const landed = okData<{ track: { status: string; landed: { route: string; mergeCommit: string } } }>(
      await executeCommand("run.land", { run: "r1", track: "t1", harness }, ctx),
    );
    expect(landed.track.status).toBe("landed");
    expect(landed.track.landed.route).toBe("ancestor");
    expect(landed.track.landed.mergeCommit).toBe(git(repo, ["rev-parse", "main"]));

    git(repo, ["checkout", "-q", "-b", "feat/tpre"]);
    mkdirSync(path.join(repo, "src"), { recursive: true });
    writeFileSync(path.join(repo, "src", "pre.txt"), "pre\n");
    git(repo, ["add", "."]);
    git(repo, ["commit", "-q", "-m", "predecessor work"]);
    git(repo, ["checkout", "-q", "main"]);
    git(repo, ["merge", "-q", "--no-ff", "feat/tpre", "-m", "merge predecessor"]);
    okData(await executeCommand("run.track", { run: "r1", track: "tpre", worktree: repo, branch: "feat/tpre", paths: "src/pre.txt", harness }, ctx));
    okData(await executeCommand("run.track", { run: "r1", track: "tchild", worktree: "/tmp/wt-child", branch: "feat/child", paths: "src/child", dependsOn: "tpre", harness }, ctx));
    const orderRefusal = await executeCommand("run.land", { run: "r1", track: "tchild", harness }, ctx);
    expect(orderRefusal).toMatchObject({ status: "refused", code: "run.stack-order-violation", details: { blocked_by: ["tpre"] } });

    const runDir = path.join(harness, "runs", "r1");
    writeFileSync(path.join(runDir, "merge.lock"), JSON.stringify({ pid: 999999, trackId: "dead", acquiredAt: new Date().toISOString(), host: hostname() }));
    const locked = await executeCommand("run.land", { run: "r1", track: "tpre", harness }, ctx);
    expect(locked).toMatchObject({ status: "refused", code: "run.merge-lock-active" });
    const recovered = okData<{ track: { status: string } }>(
      await executeCommand("run.land", { run: "r1", track: "tpre", forceStaleLock: true, harness }, ctx),
    );
    expect(recovered.track.status).toBe("landed");
    expect(existsSync(path.join(runDir, "merge.lock"))).toBe(false);
  }, 60_000);

  test("run.land proves a merge landing whose target tree differs from the delivery tip", async () => {
    const repo = path.join(tempRoot, "merge-content-repo");
    mkdirSync(repo, { recursive: true });
    git(repo, ["init", "-q", "-b", "main"]);
    git(repo, ["config", "user.email", "test@example.com"]);
    git(repo, ["config", "user.name", "Test"]);
    writeFileSync(path.join(repo, "base.txt"), "base\n");
    git(repo, ["add", "."]);
    git(repo, ["commit", "-q", "-m", "base"]);
    const base = git(repo, ["rev-parse", "HEAD"]);
    git(repo, ["checkout", "-q", "-b", "feat/rw"]);
    mkdirSync(path.join(repo, "src"), { recursive: true });
    writeFileSync(path.join(repo, "src", "rw.txt"), "content\n");
    git(repo, ["add", "."]);
    git(repo, ["commit", "-q", "-m", "delivery"]);
    const branchHead = git(repo, ["rev-parse", "HEAD"]);
    git(repo, ["checkout", "-q", "main"]);
    writeFileSync(path.join(repo, "main.txt"), "main work\n");
    git(repo, ["add", "."]);
    git(repo, ["commit", "-q", "-m", "main work"]);
    git(repo, ["checkout", "-q", "-b", "rewrite", base]);
    mkdirSync(path.join(repo, "src"), { recursive: true });
    writeFileSync(path.join(repo, "src", "rw.txt"), "content\n");
    writeFileSync(path.join(repo, "src", "extra.txt"), "extra\n");
    git(repo, ["add", "."]);
    git(repo, ["commit", "-q", "-m", "rewritten with extra"]);
    git(repo, ["checkout", "-q", "main"]);
    git(repo, ["merge", "-q", "--no-ff", "rewrite", "-m", "merge rewritten"]);
    const landingCommit = git(repo, ["rev-parse", "HEAD"]);

    const harness = path.join(tempRoot, "merge-content-harness");
    const ctx = invocation(tempRoot);
    okData(await executeCommand("run.init", { id: "r3", base, target: "main", harness }, ctx));
    okData(await executeCommand("run.track", { run: "r3", track: "t1", worktree: repo, branch: "feat/rw", paths: "src/rw.txt", head: branchHead, harness }, ctx));
    const landed = okData<{ track: { status: string; landed: { route: string; mergeCommit: string } } }>(
      await executeCommand("run.land", { run: "r3", track: "t1", mergeCommit: landingCommit, harness }, ctx),
    );
    expect(landed.track.status).toBe("landed");
    expect(landed.track.landed.route).toBe("content");
  }, 60_000);

  test("run.land refuses a recorded head when the branch tip has newer unmerged work", async () => {
    const repo = path.join(tempRoot, "unfinished-tip-repo");
    mkdirSync(repo, { recursive: true });
    git(repo, ["init", "-q", "-b", "main"]);
    git(repo, ["config", "user.email", "test@example.com"]);
    git(repo, ["config", "user.name", "Test"]);
    writeFileSync(path.join(repo, "base.txt"), "base\n");
    git(repo, ["add", "."]);
    git(repo, ["commit", "-q", "-m", "base"]);
    const base = git(repo, ["rev-parse", "HEAD"]);
    git(repo, ["checkout", "-q", "-b", "feat/rw"]);
    mkdirSync(path.join(repo, "src"), { recursive: true });
    writeFileSync(path.join(repo, "src", "a.txt"), "a\n");
    git(repo, ["add", "."]);
    git(repo, ["commit", "-q", "-m", "accepted A"]);
    const acceptedHead = git(repo, ["rev-parse", "HEAD"]);
    writeFileSync(path.join(repo, "src", "b.txt"), "b\n");
    git(repo, ["add", "."]);
    git(repo, ["commit", "-q", "-m", "newer B"]);
    git(repo, ["checkout", "-q", "main"]);
    mkdirSync(path.join(repo, "src"), { recursive: true });
    writeFileSync(path.join(repo, "src", "a.txt"), "a\n");
    git(repo, ["add", "."]);
    git(repo, ["commit", "-q", "-m", "landed A only"]);
    const landingCommit = git(repo, ["rev-parse", "HEAD"]);

    const harness = path.join(tempRoot, "unfinished-tip-harness");
    const ctx = invocation(tempRoot);
    okData(await executeCommand("run.init", { id: "r4", base, target: "main", harness }, ctx));
    okData(await executeCommand("run.track", { run: "r4", track: "t1", worktree: repo, branch: "feat/rw", paths: "src/a.txt", head: acceptedHead, harness }, ctx));
    const refused = await executeCommand("run.land", { run: "r4", track: "t1", mergeCommit: landingCommit, harness }, ctx);
    expect(refused).toMatchObject({ status: "refused", code: "run.land-unproven" });
  }, 60_000);

  test("run.land refuses a recorded head when the branch was reset to the base", async () => {
    const repo = path.join(tempRoot, "reset-branch-repo");
    mkdirSync(repo, { recursive: true });
    git(repo, ["init", "-q", "-b", "main"]);
    git(repo, ["config", "user.email", "test@example.com"]);
    git(repo, ["config", "user.name", "Test"]);
    writeFileSync(path.join(repo, "base.txt"), "base\n");
    git(repo, ["add", "."]);
    git(repo, ["commit", "-q", "-m", "base"]);
    const base = git(repo, ["rev-parse", "HEAD"]);
    git(repo, ["checkout", "-q", "-b", "feat/rw"]);
    mkdirSync(path.join(repo, "src"), { recursive: true });
    writeFileSync(path.join(repo, "src", "a.txt"), "a\n");
    git(repo, ["add", "."]);
    git(repo, ["commit", "-q", "-m", "accepted A"]);
    const acceptedHead = git(repo, ["rev-parse", "HEAD"]);
    git(repo, ["reset", "--hard", base]);

    const harness = path.join(tempRoot, "reset-branch-harness");
    const ctx = invocation(tempRoot);
    okData(await executeCommand("run.init", { id: "r5", base, target: "main", harness }, ctx));
    okData(await executeCommand("run.track", { run: "r5", track: "t1", worktree: repo, branch: "feat/rw", paths: "src/a.txt", head: acceptedHead, harness }, ctx));
    const refused = await executeCommand("run.land", { run: "r5", track: "t1", mergeCommit: base, harness }, ctx);
    expect(refused).toMatchObject({ status: "refused", code: "run.head-rewound" });
  }, 60_000);

  test("run.land proves a rewritten head and a rewritten landing commit", async () => {
    const repo = path.join(tempRoot, "rewritten-repo");
    mkdirSync(repo, { recursive: true });
    git(repo, ["init", "-q", "-b", "main"]);
    git(repo, ["config", "user.email", "test@example.com"]);
    git(repo, ["config", "user.name", "Test"]);
    writeFileSync(path.join(repo, "base.txt"), "base\n");
    git(repo, ["add", "."]);
    git(repo, ["commit", "-q", "-m", "base"]);
    const base = git(repo, ["rev-parse", "HEAD"]);
    git(repo, ["checkout", "-q", "-b", "feat/rw"]);
    mkdirSync(path.join(repo, "src"), { recursive: true });
    writeFileSync(path.join(repo, "src", "rw.txt"), "rewritten content\n");
    git(repo, ["add", "."]);
    git(repo, ["commit", "-q", "-m", "delivery A"]);
    const oldHead = git(repo, ["rev-parse", "HEAD"]);
    git(repo, ["commit", "-q", "--amend", "-m", "delivery A rewritten"]);
    const rewrittenHead = git(repo, ["rev-parse", "HEAD"]);
    git(repo, ["checkout", "-q", "main"]);
    writeFileSync(path.join(repo, "main-extra.txt"), "extra main work\n");
    git(repo, ["add", "."]);
    git(repo, ["commit", "-q", "-m", "main extra"]);
    git(repo, ["cherry-pick", rewrittenHead]);
    const landingCommit = git(repo, ["rev-parse", "HEAD"]);

    const harness = path.join(tempRoot, "rewritten-harness");
    const ctx = invocation(tempRoot);
    okData(await executeCommand("run.init", { id: "r2", base, target: "main", harness }, ctx));
    okData(await executeCommand("run.track", { run: "r2", track: "t1", worktree: repo, branch: "feat/rw", paths: "src/rw.txt", head: oldHead, harness }, ctx));
    const landed = okData<{ track: { status: string; landed: { route: string; mergeCommit: string } } }>(
      await executeCommand("run.land", { run: "r2", track: "t1", mergeCommit: landingCommit, harness }, ctx),
    );
    expect(landed.track.status).toBe("landed");
    expect(landed.track.landed.route).toBe("rewritten");
    expect(landed.track.landed.mergeCommit).toBe(landingCommit);
  }, 60_000);

  test("run.status aggregates view pending decisions and unresolved verification memos separately", async () => {
    const harness = path.join(tempRoot, "harness");
    const ctx = invocation(tempRoot);
    okData(await executeCommand("run.init", { id: "r1", base: "abc123", target: "main", harness }, ctx));
    mkdirSync(path.join(harness, "evidence", "r1", "steering"), { recursive: true });
    writeFileSync(
      path.join(harness, "evidence", "r1", "manifest.json"),
      JSON.stringify({ memos: [
        { memo_id: "memo-open", status: "open" },
        { memo_id: "memo-resolved", status: "resolved" },
      ] }),
    );
    writeFileSync(
      path.join(harness, "evidence", "r1", "steering", "memo-001.md"),
      "---\nmemo_id: memo-001\nstatus: open\n---\n# Memo\n\n## Finding\n\npending\n",
    );
    mkdirSync(path.join(harness, "evidence", "r1", "plan-x", "steering"), { recursive: true });
    writeFileSync(
      path.join(harness, "evidence", "r1", "plan-x", "manifest.json"),
      JSON.stringify({ goal_contract_revision: "r2", prototype_revision: "p1", memos: [{ memo_id: "memo-plan-open", status: "open" }] }),
    );
    writeFileSync(
      path.join(harness, "evidence", "r1", "plan-x", "steering", "memo-002.md"),
      "---\nmemo_id: memo-002\nstatus: open\n---\n# Memo\n\n## Plan Finding\n\nplan pending\n",
    );
    writeFileSync(
      path.join(harness, "evidence", "r1", "goal-contract.md"),
      "---\nrevision: r1\nconfirmation_status: owner-confirmed\ndecisions:\n  - key: pick-db\n    title: Pick DB\n    options:\n      - id: sqlite\n        label: SQLite\n---\n# Goal Contract\n",
    );
    writeFileSync(
      path.join(harness, "evidence", "r1", "plan-x", "goal-contract.md"),
      "---\nrevision: r2\nconfirmation_status: draft\ndecisions:\n  - key: plan-mode\n    title: Plan Mode\n    options:\n      - id: full\n        label: Full\n---\n# Plan Goal Contract\n",
    );
    const status = okData<{
      pendingDecisions: Array<{ bundleId: string; decisionKey: string; kind: string }>;
      verification: { openMemos: Array<{ memoId: string }> };
    }>(await executeCommand("run.status", { run: "r1", harness }, ctx));
    expect(status.pendingDecisions.map((decision) => `${decision.bundleId}:${decision.decisionKey}:${decision.kind}`).sort()).toEqual([
      "evidence:r1/plan-x:approve:approval",
      "evidence:r1/plan-x:plan-mode:choice",
      "evidence:r1/plan-x:steering:memo-002:steering",
      "evidence:r1:pick-db:choice",
      "evidence:r1:steering:memo-001:steering",
    ]);
    expect(status.verification.openMemos.map((memo) => memo.memoId).sort()).toEqual([
      "memo-001",
      "memo-002",
      "memo-open",
      "memo-plan-open",
    ]);

    const outsideManifest = path.join(tempRoot, "outside-manifest.json");
    writeFileSync(outsideManifest, JSON.stringify({ goal_contract_revision: "evil", prototype_revision: "p9" }));
    mkdirSync(path.join(harness, "evidence", "r1", "plan-link"), { recursive: true });
    writeFileSync(
      path.join(harness, "evidence", "r1", "plan-link", "goal-contract.md"),
      "---\nrevision: r1\nconfirmation_status: owner-confirmed\ndecisions:\n  - key: link-choice\n    title: Link Choice\n    options:\n      - id: yes\n        label: Yes\n---\n# Linked\n",
    );
    symlinkSync(outsideManifest, path.join(harness, "evidence", "r1", "plan-link", "manifest.json"));
    mkdirSync(path.join(harness, "evidence", "r1", ".mstar"), { recursive: true });
    writeFileSync(
      path.join(harness, "evidence", "r1", ".mstar", "goal-contract.md"),
      "---\nrevision: r1\nconfirmation_status: draft\ndecisions:\n  - key: hidden\n    title: Hidden\n    options:\n      - id: no\n        label: No\n---\n# Hidden\n",
    );
    const guarded = okData<{
      pendingDecisions: Array<{ bundleId: string; decisionKey: string }>;
      pendingDecisionWarnings?: string[];
    }>(await executeCommand("run.status", { run: "r1", harness }, ctx));
    expect(guarded.pendingDecisions.map((decision) => `${decision.bundleId}:${decision.decisionKey}`)).toContain("evidence:r1/plan-link:link-choice");
    expect(guarded.pendingDecisions.some((decision) => decision.decisionKey === "hidden")).toBe(false);
    expect(guarded.pendingDecisionWarnings?.some((warning) => warning.includes("evidence:r1/plan-link"))).toBe(true);
  });

  test("run.archive refuses an active lock and marks the run terminal", async () => {
    const harness = path.join(tempRoot, "harness");
    const ctx = invocation(tempRoot);
    okData(await executeCommand("run.init", { id: "r1", base: "abc123", target: "main", harness }, ctx));
    const runDir = path.join(harness, "runs", "r1");
    writeFileSync(path.join(runDir, "merge.lock"), JSON.stringify({ pid: process.pid, trackId: "t1", acquiredAt: new Date().toISOString(), host: hostname() }));
    const locked = await executeCommand("run.archive", { run: "r1", outcome: "completed", reason: "done", harness }, ctx);
    expect(locked).toMatchObject({ status: "refused", code: "run.merge-lock-active" });
    const live = await executeCommand("run.archive", { run: "r1", outcome: "completed", reason: "done", forceStaleLock: true, harness }, ctx);
    expect(live).toMatchObject({ status: "refused", code: "run.merge-lock-live" });
    rmSync(path.join(runDir, "merge.lock"));
    const archived = okData<{ status: string; archived: { outcome: string; reason: string } }>(
      await executeCommand("run.archive", { run: "r1", outcome: "completed", reason: "done", harness }, ctx),
    );
    expect(archived.status).toBe("completed");
    expect(archived.archived).toMatchObject({ outcome: "completed", reason: "done" });
    expect(readFileSync(path.join(runDir, "ledger.md"), "utf8")).toContain("status: completed");
  });

  test("run.status aggregates live git, open memos and pending decisions without store.db", async () => {
    const { repo, base } = repoWithBranch("feat/t1", "src/a.txt");
    const harness = path.join(tempRoot, "harness");
    const ctx = invocation(tempRoot);
    okData(await executeCommand("run.init", { id: "r1", base, target: "main", harness }, ctx));
    okData(await executeCommand("run.track", { run: "r1", track: "t1", worktree: repo, branch: "feat/t1", harness }, ctx));
    mkdirSync(path.join(harness, "evidence", "r1"), { recursive: true });
    writeFileSync(path.join(harness, "evidence", "r1", "manifest.json"), JSON.stringify({
      memos: [
        { memo_id: "m1", status: "open", cp: "CP1", cp_sha: "abc", verdict: "impl-drift", memo_path: "steering/m1.md" },
        { memo_id: "m2", status: "resolved", cp: "CP1", cp_sha: "abc", verdict: "on-track", memo_path: "steering/m2.md" },
      ],
    }));
    const status = okData<{
      live: { tracks: Array<{ track: string; worktreePresent: boolean; head: string | null }> };
      verification: { present: boolean; openMemos: Array<{ memoId: string }> };
      pendingDecisions: unknown[];
    }>(await executeCommand("run.status", { run: "r1", harness }, ctx));
    expect(status.live.tracks[0]).toMatchObject({ track: "t1", worktreePresent: true });
    expect(status.live.tracks[0]!.head).toBe(git(repo, ["rev-parse", "HEAD"]));
    expect(status.verification).toMatchObject({ present: true, openMemos: [{ memoId: "m1" }] });
    expect(Array.isArray(status.pendingDecisions)).toBe(true);
    expect(existsSync(path.join(harness, "store.db"))).toBe(false);
  }, 60_000);
});
