import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { executeCommand } from "../src/index.js";
import type { InvocationContext } from "../src/types.js";

const tempDirs: string[] = [];
let tempRoot = "";

beforeEach(() => {
  tempRoot = realpathSync(mkdtempSync(path.join(os.tmpdir(), "mstar-harness-init-worktree-")));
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
      async spawn() { throw new Error("harness commands must not spawn a process"); },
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

describe("harness init inside a linked worktree", () => {
  test("writes tracked workspace files to the invoking linked worktree and keeps the primary checkout clean", async () => {
    const primary = path.join(tempRoot, "primary");
    mkdirSync(primary, { recursive: true });
    git(primary, ["init", "-q", "-b", "main"]);
    git(primary, ["config", "user.email", "test@example.com"]);
    git(primary, ["config", "user.name", "Test"]);
    writeFileSync(
      path.join(primary, ".gitignore"),
      "# Morning Star harness: the process root stays local.\n# Tracked results live under .agents/ and .mstarc declares the layout.\n.mstar/\n",
    );
    mkdirSync(path.join(primary, "docs", "decisions"), { recursive: true });
    writeFileSync(path.join(primary, "docs", "decisions", "README.md"), "# Decisions\n");
    git(primary, ["add", "."]);
    git(primary, ["commit", "-q", "-m", "base"]);

    const linked = path.join(tempRoot, "linked");
    git(primary, ["worktree", "add", "-q", "-b", "feat/linked", linked, "main"]);

    const initialized = await executeCommand("harness.init", { decisions: true }, invocation(linked));
    expect(initialized).toMatchObject({ status: "ok", exitCode: 0 });

    expect(git(primary, ["status", "--short"])).toBe("");

    expect(existsSync(path.join(linked, ".agents", "skills", "project-decision", "SKILL.md"))).toBe(true);
    expect(existsSync(path.join(linked, "docs", "decisions", "principles.md"))).toBe(true);
    expect(existsSync(path.join(linked, "docs", "decisions", "precedents", "README.md"))).toBe(true);
    expect(existsSync(path.join(linked, ".mstarc"))).toBe(true);

    const clean = await executeCommand(
      "worktree.verify",
      { controlClean: true, harness: path.join(primary, ".mstar") },
      invocation(linked),
    );
    expect(clean).toMatchObject({ status: "ok", exitCode: 0 });

    expect(existsSync(path.join(primary, ".mstar", "plans"))).toBe(true);
    expect(existsSync(path.join(primary, ".mstar", "sdd"))).toBe(true);
  }, 60_000);
});
