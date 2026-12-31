import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { executeCommand } from "../src/index.js";
import type { InvocationContext } from "../src/types.js";

const tempDirs: string[] = [];
let tempRoot = "";

beforeEach(() => {
  tempRoot = realpathSync(mkdtempSync(path.join(os.tmpdir(), "mstar-run-land-deleted-")));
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

interface DeletedBranchFixture {
  repo: string;
  harness: string;
  base: string;
  featureHead: string;
  squash: string;
  linked: string;
}

function deletedBranchFixture(name: string): DeletedBranchFixture {
  const repo = path.join(tempRoot, name);
  mkdirSync(repo, { recursive: true });
  git(repo, ["init", "-q", "-b", "main"]);
  git(repo, ["config", "user.email", "test@example.com"]);
  git(repo, ["config", "user.name", "Test"]);
  writeFileSync(path.join(repo, "base.txt"), "base\n");
  git(repo, ["add", "."]);
  git(repo, ["commit", "-q", "-m", "base"]);
  const base = git(repo, ["rev-parse", "HEAD"]);

  const linked = path.join(tempRoot, `${name}-wt`);
  git(repo, ["worktree", "add", "-q", "-b", "feat/g3", linked, "main"]);
  writeFileSync(path.join(linked, "work.txt"), "work\n");
  git(linked, ["add", "."]);
  git(linked, ["commit", "-q", "-m", "feature work"]);
  const featureHead = git(linked, ["rev-parse", "HEAD"]);

  git(repo, ["merge", "--squash", "feat/g3"]);
  git(repo, ["commit", "-q", "-m", "squash feat/g3"]);
  const squash = git(repo, ["rev-parse", "HEAD"]);

  git(repo, ["worktree", "remove", "--force", linked]);
  git(repo, ["branch", "-D", "feat/g3"]);
  return { repo, harness: path.join(repo, ".mstar"), base, featureHead, squash, linked };
}

async function trackRun(fixture: DeletedBranchFixture, head?: string): Promise<void> {
  const ctx = invocation(fixture.repo);
  const initialized = await executeCommand(
    "run.init",
    { id: "r", base: fixture.base, target: "main", harness: fixture.harness },
    ctx,
  );
  expect(initialized).toMatchObject({ status: "ok" });
  const tracked = await executeCommand(
    "run.track",
    {
      run: "r",
      track: "G3",
      worktree: fixture.linked,
      branch: "feat/g3",
      ...(head === undefined ? {} : { head }),
      harness: fixture.harness,
    },
    ctx,
  );
  expect(tracked).toMatchObject({ status: "ok" });
}

describe("run land after squash merge deletes the feature worktree and branch", () => {
  test("lands and archives when the track head was recorded", async () => {
    const fixture = deletedBranchFixture("case-a");
    await trackRun(fixture, fixture.featureHead);

    const landed = await executeCommand(
      "run.land",
      { run: "r", track: "G3", mergeCommit: fixture.squash, harness: fixture.harness },
      invocation(fixture.repo),
    );
    expect(landed).toMatchObject({ status: "ok", exitCode: 0, code: "run.land.ok" });

    const archived = await executeCommand(
      "run.archive",
      { run: "r", outcome: "completed", reason: "landed via squash", harness: fixture.harness },
      invocation(fixture.repo),
    );
    expect(archived).toMatchObject({ status: "ok", exitCode: 0, code: "run.archive.ok" });
  }, 60_000);

  test("lands and archives when the track head was not recorded", async () => {
    const fixture = deletedBranchFixture("case-b");
    await trackRun(fixture);

    const landed = await executeCommand(
      "run.land",
      { run: "r", track: "G3", mergeCommit: fixture.squash, harness: fixture.harness },
      invocation(fixture.repo),
    );
    expect(landed).toMatchObject({ status: "ok", exitCode: 0, code: "run.land.ok" });

    const archived = await executeCommand(
      "run.archive",
      { run: "r", outcome: "completed", reason: "landed via squash", harness: fixture.harness },
      invocation(fixture.repo),
    );
    expect(archived).toMatchObject({ status: "ok", exitCode: 0, code: "run.archive.ok" });
  }, 60_000);

  test("refuses a merge commit that is not on the target branch", async () => {
    const fixture = deletedBranchFixture("non-target");
    await trackRun(fixture);

    const refused = await executeCommand(
      "run.land",
      { run: "r", track: "G3", mergeCommit: fixture.featureHead, harness: fixture.harness },
      invocation(fixture.repo),
    );
    expect(refused).toMatchObject({ status: "refused", exitCode: 1 });
    expect(refused.status === "ok" ? null : refused.code).toMatch(/^(run\.merge-commit-not-on-target|run\.land-unproven)$/);
  }, 60_000);

  test("refuses the ledger base commit as the merge commit", async () => {
    const fixture = deletedBranchFixture("base-sha");
    await trackRun(fixture);

    const refused = await executeCommand(
      "run.land",
      { run: "r", track: "G3", mergeCommit: fixture.base, harness: fixture.harness },
      invocation(fixture.repo),
    );
    expect(refused).toMatchObject({ status: "refused", exitCode: 1 });
    expect(refused.status === "ok" ? null : refused.code).toMatch(/^(run\.merge-commit-not-on-target|run\.land-unproven)$/);
  }, 60_000);
});
