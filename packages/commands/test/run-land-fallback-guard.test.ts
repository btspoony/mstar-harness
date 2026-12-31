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
  tempRoot = realpathSync(mkdtempSync(path.join(os.tmpdir(), "mstar-run-land-guard-")));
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

type FallbackFixture = {
  repo: string;
  harness: string;
  base: string;
  featureHead: string;
  unrelatedMain: string;
  squash: string;
};

function fallbackFixture(name: string, files: readonly string[] = ["src/owned.txt"]): FallbackFixture {
  const repo = path.join(tempRoot, name);
  mkdirSync(repo, { recursive: true });
  git(repo, ["init", "-q", "-b", "main"]);
  git(repo, ["config", "user.email", "test@example.com"]);
  git(repo, ["config", "user.name", "Test"]);
  writeFileSync(path.join(repo, "base.txt"), "base\n");
  git(repo, ["add", "."]);
  git(repo, ["commit", "-q", "-m", "base"]);
  const base = git(repo, ["rev-parse", "HEAD"]);

  git(repo, ["checkout", "-q", "-b", "feat/g3"]);
  for (const file of files) {
    const target = path.join(repo, file);
    mkdirSync(path.dirname(target), { recursive: true });
    writeFileSync(target, "owned\n");
  }
  git(repo, ["add", "."]);
  git(repo, ["commit", "-q", "-m", "feature work"]);
  const featureHead = git(repo, ["rev-parse", "HEAD"]);

  git(repo, ["checkout", "-q", "main"]);
  writeFileSync(path.join(repo, "unrelated.txt"), "unrelated\n");
  git(repo, ["add", "."]);
  git(repo, ["commit", "-q", "-m", "unrelated main work"]);
  const unrelatedMain = git(repo, ["rev-parse", "HEAD"]);

  git(repo, ["merge", "--squash", "feat/g3"]);
  git(repo, ["commit", "-q", "-m", "squash feat/g3"]);
  const squash = git(repo, ["rev-parse", "HEAD"]);
  git(repo, ["branch", "-D", "feat/g3"]);
  return { repo, harness: path.join(repo, ".mstar"), base, featureHead, unrelatedMain, squash };
}

async function trackDeletedBranch(fixture: FallbackFixture, paths: string, head?: string): Promise<void> {
  const ctx = invocation(fixture.repo);
  expect(
    await executeCommand("run.init", { id: "r", base: fixture.base, target: "main", harness: fixture.harness }, ctx),
  ).toMatchObject({ status: "ok" });
  expect(
    await executeCommand(
      "run.track",
      {
        run: "r",
        track: "G3",
        worktree: fixture.repo,
        branch: "feat/g3",
        paths,
        ...(head === undefined ? {} : { head }),
        harness: fixture.harness,
      },
      ctx,
    ),
  ).toMatchObject({ status: "ok" });
}

describe("run land merge-commit fallback guard", () => {
  test("lands an explicit post-base commit that touches an owned path", async () => {
    const fixture = fallbackFixture("owned-hit");
    await trackDeletedBranch(fixture, "src/owned.txt");
    const landed = await executeCommand(
      "run.land",
      { run: "r", track: "G3", mergeCommit: fixture.squash, harness: fixture.harness },
      invocation(fixture.repo),
    );
    expect(landed).toMatchObject({ status: "ok", exitCode: 0, code: "run.land.ok" });
  }, 60_000);

  test("refuses a post-base main commit that touches no owned path", async () => {
    const fixture = fallbackFixture("owned-miss");
    await trackDeletedBranch(fixture, "src/owned.txt");
    const refused = await executeCommand(
      "run.land",
      { run: "r", track: "G3", mergeCommit: fixture.unrelatedMain, harness: fixture.harness },
      invocation(fixture.repo),
    );
    expect(refused).toMatchObject({ status: "refused", exitCode: 1, code: "run.merge-commit-not-on-target" });
  }, 60_000);

  test("refuses base, feature head, and unknown merge commits", async () => {
    const fixture = fallbackFixture("negative-controls");
    await trackDeletedBranch(fixture, "src/owned.txt");
    const ctx = invocation(fixture.repo);
    const base = await executeCommand("run.land", { run: "r", track: "G3", mergeCommit: fixture.base, harness: fixture.harness }, ctx);
    expect(base).toMatchObject({ status: "refused", exitCode: 1, code: "run.merge-commit-not-on-target" });
    const featureHead = await executeCommand(
      "run.land",
      { run: "r", track: "G3", mergeCommit: fixture.featureHead, harness: fixture.harness },
      ctx,
    );
    expect(featureHead).toMatchObject({ status: "refused", exitCode: 1, code: "run.merge-commit-not-on-target" });
    const unknown = await executeCommand(
      "run.land",
      { run: "r", track: "G3", mergeCommit: "deadbeefdeadbeefdeadbeefdeadbeefdeadbeef", harness: fixture.harness },
      ctx,
    );
    expect(unknown).toMatchObject({ status: "refused", exitCode: 1, code: "run.target-missing" });
  }, 60_000);

  test("lands owned paths written with ./ or .. segments", async () => {
    for (const [name, owned] of [["dot-slash", "./src/owned.txt"], ["dot-dot", "src/../src/owned.txt"]] as const) {
      const fixture = fallbackFixture(name);
      await trackDeletedBranch(fixture, owned);
      const landed = await executeCommand(
        "run.land",
        { run: "r", track: "G3", mergeCommit: fixture.squash, harness: fixture.harness },
        invocation(fixture.repo),
      );
      expect(landed).toMatchObject({ status: "ok", exitCode: 0, code: "run.land.ok" });
    }
  }, 60_000);

  test("lands an owned non-ASCII path read raw from git diff", async () => {
    const fixture = fallbackFixture("non-ascii", ["src/你好.ts"]);
    await trackDeletedBranch(fixture, "src/你好.ts");
    const landed = await executeCommand(
      "run.land",
      { run: "r", track: "G3", mergeCommit: fixture.squash, harness: fixture.harness },
      invocation(fixture.repo),
    );
    expect(landed).toMatchObject({ status: "ok", exitCode: 0, code: "run.land.ok" });
  }, 60_000);

  test("lands glob owned paths with and without an unreachable recorded head", async () => {
    for (const [name, head] of [["glob-no-head", undefined], ["glob-unreachable-head", "1111111111111111111111111111111111111111"]] as const) {
      const fixture = fallbackFixture(name, ["packages/owned/feat.txt"]);
      await trackDeletedBranch(fixture, "packages/owned/**", head);
      const landed = await executeCommand(
        "run.land",
        { run: "r", track: "G3", mergeCommit: fixture.squash, harness: fixture.harness },
        invocation(fixture.repo),
      );
      expect(landed).toMatchObject({ status: "ok", exitCode: 0, code: "run.land.ok" });
    }
  }, 60_000);

  test("lands with no owned paths recorded on the deleted-branch fallback", async () => {
    const fixture = fallbackFixture("no-owned-paths");
    await trackDeletedBranch(fixture, "");
    const landed = await executeCommand(
      "run.land",
      { run: "r", track: "G3", mergeCommit: fixture.squash, harness: fixture.harness },
      invocation(fixture.repo),
    );
    expect(landed).toMatchObject({ status: "ok", exitCode: 0, code: "run.land.ok" });
  }, 60_000);
});
