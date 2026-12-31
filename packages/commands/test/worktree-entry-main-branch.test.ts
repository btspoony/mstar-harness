import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { executeCommand } from "../src/index.js";
import type { CommandEnvelope, InvocationContext } from "../src/types.js";

const tempDirs: string[] = [];
let tempRoot = "";

beforeEach(() => {
  tempRoot = realpathSync(mkdtempSync(path.join(os.tmpdir(), "mstar-worktree-entry-")));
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
      async spawn() { throw new Error("worktree commands must not spawn a process"); },
      async startView() { throw new Error("viewer is unavailable in this test"); },
      async openBrowser() { throw new Error("browser is unavailable in this test"); },
    },
  };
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

function initRepo(name: string): { repo: string; harness: string; head: string; plans: string } {
  const repo = path.join(tempRoot, name);
  mkdirSync(repo, { recursive: true });
  git(repo, ["init", "-q", "-b", "main"]);
  git(repo, ["config", "user.email", "test@example.com"]);
  git(repo, ["config", "user.name", "Test"]);
  writeFileSync(path.join(repo, "base.txt"), "base\n");
  git(repo, ["add", "."]);
  git(repo, ["commit", "-q", "-m", "base"]);
  const harness = path.join(repo, ".mstar");
  const plans = path.join(harness, "plans");
  mkdirSync(plans, { recursive: true });
  return { repo, harness, head: git(repo, ["rev-parse", "HEAD"]), plans };
}

async function initRun(
  repo: string,
  harness: string,
  head: string,
  target: string,
): Promise<void> {
  const ctx = invocation(repo);
  const initialized = await executeCommand("run.init", { id: "r", base: head, target, harness }, ctx);
  expect(initialized).toMatchObject({ status: "ok" });
  const tracked = await executeCommand(
    "run.track",
    { run: "r", track: "G3", worktree: repo, branch: "feat/g3", harness },
    ctx,
  );
  expect(tracked).toMatchObject({ status: "ok" });
}

async function verifyEntry(
  repo: string,
  harness: string,
  extra: Record<string, unknown> = {},
): Promise<CommandEnvelope> {
  return executeCommand("worktree.verify", { entry: true, run: "r", harness, ...extra }, invocation(repo));
}

describe("worktree verify --entry expected main branch", () => {
  test("passes without a plan header when ledger target is main and main checkout is on main", async () => {
    const { repo, harness, head, plans } = initRepo("no-header");
    writeFileSync(path.join(plans, "G3.md"), "# Plan G3\n");
    await initRun(repo, harness, head, "main");
    const result = await verifyEntry(repo, harness);
    expect(result).toMatchObject({ status: "ok", exitCode: 0 });
  }, 60_000);

  test("passes when the registered track plan declares main_worktree_branch: main", async () => {
    const { repo, harness, head, plans } = initRepo("with-header");
    writeFileSync(
      path.join(plans, "G3.md"),
      ["---", "plan_id: G3", "main_worktree_branch: main", "---", "", "# Plan G3", ""].join("\n"),
    );
    await initRun(repo, harness, head, "main");
    const result = await verifyEntry(repo, harness);
    expect(result).toMatchObject({ status: "ok", exitCode: 0 });
  }, 60_000);

  test("refuses with worktree.main.residency-switched after the main checkout switches branch", async () => {
    const { repo, harness, head, plans } = initRepo("switched");
    writeFileSync(path.join(plans, "G3.md"), "# Plan G3\n");
    await initRun(repo, harness, head, "main");
    git(repo, ["checkout", "-q", "-b", "other"]);
    const result = await verifyEntry(repo, harness);
    expect(result).toMatchObject({ status: "refused", exitCode: 1 });
    expect(result.status === "ok" ? null : result.code).toBe("worktree.main.residency-switched");
  }, 60_000);

  test("refuses fail-closed when two registered track plans declare conflicting main_worktree_branch values", async () => {
    const { repo, harness, head, plans } = initRepo("conflict");
    writeFileSync(
      path.join(plans, "G3.md"),
      ["---", "plan_id: G3", "main_worktree_branch: main", "---", "", "# Plan G3", ""].join("\n"),
    );
    writeFileSync(
      path.join(plans, "G4.md"),
      ["---", "plan_id: G4", "main_worktree_branch: develop", "---", "", "# Plan G4", ""].join("\n"),
    );
    await initRun(repo, harness, head, "main");
    const ctx = invocation(repo);
    const second = await executeCommand(
      "run.track",
      { run: "r", track: "G4", worktree: path.join(tempRoot, "wt-g4"), branch: "feat/g4", harness },
      ctx,
    );
    expect(second).toMatchObject({ status: "ok" });
    const result = await verifyEntry(repo, harness);
    expect(result).toMatchObject({ status: "refused", exitCode: 1 });
  }, 60_000);

  test("explicit --main-branch override wins over the ledger target", async () => {
    const { repo, harness, head, plans } = initRepo("override");
    writeFileSync(path.join(plans, "G3.md"), "# Plan G3\n");
    await initRun(repo, harness, head, "develop");

    const correct = await verifyEntry(repo, harness, { mainBranch: "main" });
    expect(correct).toMatchObject({ status: "ok", exitCode: 0 });

    const wrong = await verifyEntry(repo, harness, { mainBranch: "develop" });
    expect(wrong).toMatchObject({ status: "refused", exitCode: 1 });
    expect(wrong.status === "ok" ? null : wrong.code).toBe("worktree.main.residency-switched");
  }, 60_000);
});
