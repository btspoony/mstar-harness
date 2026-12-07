import { describe, expect, spyOn, test } from "bun:test";
import { execFileSync } from "node:child_process";
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { deliveryTreeCheck, deliveryTreeCheckWithPlatform, type DeliveryTreeInput } from "../src/domains/workflow/delivery-check.js";
import type { GateResult } from "../src/kernel/core.js";

function git(args: string[], cwd: string): string {
  return execFileSync("git", args, { cwd, encoding: "utf8" }).trim();
}

function repoFixture(root: string): { repo: string; base: string } {
  const repo = join(root, "repo");
  mkdirSync(repo);
  git(["init", "-q"], repo);
  git(["config", "user.email", "delivery-check@example.com"], repo);
  git(["config", "user.name", "Delivery Check"], repo);
  writeFileSync(join(repo, "README.md"), "fixture\n");
  git(["add", "-A"], repo);
  git(["commit", "-q", "-m", "base"], repo);
  return { repo, base: git(["rev-parse", "HEAD"], repo) };
}

function commit(repo: string, name: string, content: string): string {
  writeFileSync(join(repo, name), content);
  git(["add", "-A"], repo);
  git(["commit", "-q", "-m", name], repo);
  return git(["rev-parse", "HEAD"], repo);
}

function input(repo: string, testCommand: string): DeliveryTreeInput {
  return { repo, head: "HEAD", testCommand };
}

function worktreeCount(repo: string): number {
  return git(["worktree", "list", "--porcelain"], repo).split("\n").filter((line) => line.startsWith("worktree ")).length;
}

function stopBackgroundChild(repo: string, checkout: string): void {
  const pid = Number(readFileSync(join(checkout, "bg.pid"), "utf8").trim());
  try { process.kill(pid, "SIGKILL"); } catch {}
  execFileSync("git", ["-C", repo, "worktree", "remove", "--force", checkout]);
  rmSync(dirname(checkout), { recursive: true, force: true });
}

function fakeGit(root: string, body: string): string {
  const realGit = execFileSync("sh", ["-c", "command -v git"], { encoding: "utf8" }).trim();
  const wrapper = join(root, "fake-git");
  writeFileSync(wrapper, `#!/bin/sh\nREAL=${JSON.stringify(realGit)}\n${body}\nexec "$REAL" "$@"\n`, { mode: 0o755 });
  chmodSync(wrapper, 0o755);
  return wrapper;
}

function fakeTaskkill(root: string): { dir: string; log: string } {
  const dir = join(root, "bin");
  const log = join(root, "taskkill.log");
  mkdirSync(dir);
  writeFileSync(join(dir, "taskkill"), `#!/bin/sh\nprintf '%s\\n' "$@" > ${JSON.stringify(log)}\nexit 0\n`, { mode: 0o755 });
  chmodSync(join(dir, "taskkill"), 0o755);
  return { dir, log };
}

function fakePowershell(root: string, body: string): string {
  const dir = join(root, "ps-bin");
  mkdirSync(dir);
  const file = join(dir, "powershell.exe");
  writeFileSync(file, `#!/bin/sh\n${body}\n`, { mode: 0o755 });
  chmodSync(file, 0o755);
  return dir;
}

describe("deliveryTreeCheck", () => {
  test("a red intermediate commit does not block a green final PR tree", async () => {
    const root = mkdtempSync(join(tmpdir(), "delivery-tree-final-only-"));
    try {
      const { repo } = repoFixture(root);
      commit(repo, "status.txt", "red\n");
      const head = commit(repo, "status.txt", "green\n");
      const log = join(root, "checked.log");
      const result = await deliveryTreeCheck(input(repo, `test "$(cat status.txt)" = green && git rev-parse HEAD > ${JSON.stringify(log)}`));
      expect(result).toEqual({ ok: true, violations: [] });
      expect(readFileSync(log, "utf8").trim()).toBe(head);
      expect(worktreeCount(repo)).toBe(1);
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  test("the final head runs one install/build/scoped-test command in a detached checkout", async () => {
    const root = mkdtempSync(join(tmpdir(), "delivery-tree-command-"));
    try {
      const { repo } = repoFixture(root);
      commit(repo, "ready.txt", "ready\n");
      const result = await deliveryTreeCheck(input(repo, "test -z \"$(git branch --show-current)\" && test -f ready.txt"));
      expect(result.ok).toBe(true);
      expect(worktreeCount(repo)).toBe(1);
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  test("a normal close does not signal a recycled process group", async () => {
    const root = mkdtempSync(join(tmpdir(), "delivery-tree-close-"));
    try {
      const { repo } = repoFixture(root);
      commit(repo, "ready.txt", "ready\n");
      const originalKill = process.kill;
      const kill = spyOn(process, "kill").mockImplementation(((pid: number, signal?: NodeJS.Signals | number) => {
        if (signal === 0) return originalKill(pid, signal);
        return true;
      }) as typeof process.kill);
      try {
        const result = await deliveryTreeCheck(input(repo, "true"));
        expect(result).toEqual({ ok: true, violations: [] });
        expect(kill.mock.calls.filter(([, signal]) => signal !== 0)).toEqual([]);
      } finally {
        kill.mockRestore();
      }
      expect(worktreeCount(repo)).toBe(1);
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  test.skipIf(process.platform === "win32")("a live background child fails closed and preserves the checkout", async () => {
    const root = mkdtempSync(join(tmpdir(), "delivery-tree-bg-"));
    try {
      const { repo } = repoFixture(root);
      commit(repo, "ready.txt", "ready\n");
      const result = await deliveryTreeCheck(input(repo, "nohup sleep 2 >/dev/null 2>&1 & echo $! > bg.pid"));
      expect(result.ok).toBe(false);
      expect(result.violations.map((entry) => entry.code)).toEqual(["worktree.delivery.cleanup-failed"]);
      const checkout = /temporary checkout (\S+) was preserved/.exec(result.violations[0]?.message ?? "")?.[1];
      expect(checkout).toBeDefined();
      const pid = Number(readFileSync(join(checkout!, "bg.pid"), "utf8").trim());
      try { process.kill(pid, "SIGKILL"); } catch {}
      execFileSync("git", ["-C", repo, "worktree", "remove", "--force", checkout!]);
      rmSync(dirname(checkout!), { recursive: true, force: true });
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  test.skipIf(process.platform === "win32")("a failing command with a live background child preserves the checkout without signaling it", async () => {
    const root = mkdtempSync(join(tmpdir(), "delivery-tree-bg-fail-"));
    try {
      const { repo } = repoFixture(root);
      commit(repo, "ready.txt", "ready\n");
      const originalKill = process.kill;
      const kill = spyOn(process, "kill").mockImplementation(((pid: number, signal?: NodeJS.Signals | number) => {
        if (signal === 0) return originalKill(pid, signal);
        return true;
      }) as typeof process.kill);
      let signaled: unknown[] = [];
      let result: GateResult;
      try {
        result = await deliveryTreeCheck(input(repo, "nohup sleep 2 >/dev/null 2>&1 & echo $! > bg.pid; exit 1"));
        signaled = kill.mock.calls.filter(([, signal]) => signal !== 0);
      } finally {
        kill.mockRestore();
      }
      expect(result.ok).toBe(false);
      expect(result.violations.map((entry) => entry.code)).toEqual(["worktree.delivery.failed", "worktree.delivery.cleanup-failed"]);
      const cleanup = result.violations.find((entry) => entry.code === "worktree.delivery.cleanup-failed");
      const checkout = /temporary checkout (\S+) was preserved/.exec(cleanup?.message ?? "")?.[1];
      expect(checkout).toBeDefined();
      expect(existsSync(checkout!)).toBe(true);
      const pid = Number(readFileSync(join(checkout!, "bg.pid"), "utf8").trim());
      expect(() => process.kill(pid, 0)).not.toThrow();
      expect(signaled).toEqual([]);
      try { process.kill(pid, "SIGKILL"); } catch {}
      execFileSync("git", ["-C", repo, "worktree", "remove", "--force", checkout!]);
      rmSync(dirname(checkout!), { recursive: true, force: true });
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  test.skipIf(process.platform === "win32")("a timed-out command whose leader exited never signals the group and preserves the checkout", async () => {
    const root = mkdtempSync(join(tmpdir(), "delivery-tree-leader-exit-"));
    try {
      const { repo } = repoFixture(root);
      commit(repo, "ready.txt", "ready\n");
      const originalKill = process.kill;
      const kill = spyOn(process, "kill").mockImplementation(((pid: number, signal?: NodeJS.Signals | number) => {
        if (signal === 0) return originalKill(pid, signal);
        return true;
      }) as typeof process.kill);
      let signaled: unknown[] = [];
      let result: GateResult;
      try {
        result = await deliveryTreeCheck(input(repo, "nohup sleep 2 & echo $! > bg.pid; exit 0"), { timeoutMs: 200 });
        signaled = kill.mock.calls.filter(([, signal]) => signal !== 0);
      } finally {
        kill.mockRestore();
      }
      expect(result.ok).toBe(false);
      expect(result.violations.map((entry) => entry.code)).toEqual(["worktree.delivery.timeout", "worktree.delivery.cleanup-failed"]);
      expect(signaled).toEqual([]);
      const cleanup = result.violations.find((entry) => entry.code === "worktree.delivery.cleanup-failed");
      const checkout = /temporary checkout (\S+) was preserved/.exec(cleanup?.message ?? "")?.[1];
      expect(checkout).toBeDefined();
      expect(existsSync(checkout!)).toBe(true);
      const pid = Number(readFileSync(join(checkout!, "bg.pid"), "utf8").trim());
      expect(() => process.kill(pid, 0)).not.toThrow();
      try { process.kill(pid, "SIGKILL"); } catch {}
      execFileSync("git", ["-C", repo, "worktree", "remove", "--force", checkout!]);
      rmSync(dirname(checkout!), { recursive: true, force: true });
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  test("a red final tree names the head, command and recovery", async () => {
    const root = mkdtempSync(join(tmpdir(), "delivery-tree-red-"));
    try {
      const { repo } = repoFixture(root);
      const head = commit(repo, "status.txt", "red\n");
      const result = await deliveryTreeCheck(input(repo, "test -f missing.txt"));
      expect(result.ok).toBe(false);
      expect(result.violations.map((entry) => entry.code)).toEqual(["worktree.delivery.failed"]);
      expect(result.violations[0]?.message).toContain(head.slice(0, 12));
      expect(result.violations[0]?.message).toContain("testCommand");
      expect(result.violations[0]?.fix).toContain("intermediate commits do not block");
      expect(worktreeCount(repo)).toBe(1);
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  test("a command timeout is bounded and cleans up", async () => {
    const root = mkdtempSync(join(tmpdir(), "delivery-tree-timeout-"));
    try {
      const { repo } = repoFixture(root);
      commit(repo, "ready.txt", "ready\n");
      const started = Date.now();
      const result = await deliveryTreeCheck(input(repo, "sleep 2"), { timeoutMs: 200 });
      expect(Date.now() - started).toBeLessThan(5_000);
      expect(result.violations.map((entry) => entry.code)).toEqual(["worktree.delivery.timeout"]);
      expect(worktreeCount(repo)).toBe(1);
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  test("cancellation stops the final command and cleans up", async () => {
    const root = mkdtempSync(join(tmpdir(), "delivery-tree-cancel-"));
    try {
      const { repo } = repoFixture(root);
      commit(repo, "ready.txt", "ready\n");
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), 100);
      try {
        const result = await deliveryTreeCheck(input(repo, "sleep 2"), { timeoutMs: 30_000, signal: controller.signal });
        expect(result.violations.map((entry) => entry.code)).toEqual(["worktree.delivery.cancelled"]);
        expect(worktreeCount(repo)).toBe(1);
      } finally {
        clearTimeout(timer);
      }
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  test("invalid checkout, head, command and options refuse before running", async () => {
    const root = mkdtempSync(join(tmpdir(), "delivery-tree-invalid-"));
    try {
      const { repo } = repoFixture(root);
      commit(repo, "ready.txt", "ready\n");
      expect((await deliveryTreeCheck({ repo: "relative", head: "HEAD", testCommand: "true" })).violations[0]?.code).toBe("worktree.delivery.repo-invalid");
      expect((await deliveryTreeCheck({ repo, head: "missing", testCommand: "true" })).violations[0]?.code).toBe("worktree.delivery.head-invalid");
      expect((await deliveryTreeCheck(input(repo, ""))).violations[0]?.code).toBe("worktree.delivery.test-command-invalid");
      expect((await deliveryTreeCheck(input(repo, "  "))).violations[0]?.code).toBe("worktree.delivery.test-command-invalid");
      expect((await deliveryTreeCheck(input(repo, "true"), { timeoutMs: 0 })).violations[0]?.code).toBe("worktree.delivery.options-invalid");
      expect(worktreeCount(repo)).toBe(1);
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  test("a pre-aborted signal starts no command", async () => {
    const root = mkdtempSync(join(tmpdir(), "delivery-tree-preabort-"));
    try {
      const { repo } = repoFixture(root);
      commit(repo, "ready.txt", "ready\n");
      const marker = join(root, "ran");
      const controller = new AbortController();
      controller.abort();
      const result = await deliveryTreeCheck(input(repo, `touch ${JSON.stringify(marker)}`), { signal: controller.signal });
      expect(result.violations[0]?.code).toBe("worktree.delivery.cancelled");
      expect(existsSync(marker)).toBe(false);
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  test("Windows cancellation uses taskkill /T /F for the whole process tree", async () => {
    const root = mkdtempSync(join(tmpdir(), "delivery-tree-win-cancel-"));
    const previousPath = process.env.PATH;
    try {
      const { repo } = repoFixture(root);
      commit(repo, "ready.txt", "ready\n");
      const taskkill = fakeTaskkill(root);
      process.env.PATH = `${taskkill.dir}:${previousPath ?? ""}`;
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), 100);
      try {
        const result = await deliveryTreeCheckWithPlatform(input(repo, "sleep 2"), { timeoutMs: 30_000, signal: controller.signal }, "win32");
        expect(result.violations.map((entry) => entry.code)).toEqual(["worktree.delivery.cancelled"]);
        const args = readFileSync(taskkill.log, "utf8").trim().split("\n");
        expect(args[0]).toMatch(/^\/PID$/i);
        expect(args[1]).toMatch(/^\d+$/);
        expect(args.slice(2).map((arg) => arg.toUpperCase())).toEqual(["/T", "/F"]);
      } finally {
        clearTimeout(timer);
      }
    } finally {
      if (previousPath === undefined) delete process.env.PATH;
      else process.env.PATH = previousPath;
      rmSync(root, { recursive: true, force: true });
    }
  });

  test("Windows timeout uses taskkill /T /F for the whole process tree", async () => {
    const root = mkdtempSync(join(tmpdir(), "delivery-tree-win-timeout-"));
    const previousPath = process.env.PATH;
    try {
      const { repo } = repoFixture(root);
      commit(repo, "ready.txt", "ready\n");
      const taskkill = fakeTaskkill(root);
      process.env.PATH = `${taskkill.dir}:${previousPath ?? ""}`;
      const result = await deliveryTreeCheckWithPlatform(input(repo, "sleep 2"), { timeoutMs: 200 }, "win32");
      expect(result.violations.map((entry) => entry.code)).toEqual(["worktree.delivery.timeout"]);
      const args = readFileSync(taskkill.log, "utf8").trim().split("\n");
      expect(args.slice(2).map((arg) => arg.toUpperCase())).toEqual(["/T", "/F"]);
    } finally {
      if (previousPath === undefined) delete process.env.PATH;
      else process.env.PATH = previousPath;
      rmSync(root, { recursive: true, force: true });
    }
  });

  test("Windows direct-child fallback marks cleanup unknown and preserves the checkout", async () => {
    const root = mkdtempSync(join(tmpdir(), "delivery-tree-win-direct-"));
    const previousPath = process.env.PATH;
    try {
      const { repo } = repoFixture(root);
      commit(repo, "ready.txt", "ready\n");
      const gitBinary = execFileSync("sh", ["-c", "command -v git"], { encoding: "utf8" }).trim();
      const emptyBin = join(root, "empty-bin");
      mkdirSync(emptyBin);
      process.env.PATH = emptyBin;
      const result = await deliveryTreeCheckWithPlatform(input(repo, "/bin/sleep 2"), { gitPath: gitBinary, timeoutMs: 200 }, "win32");
      expect(result.violations.map((entry) => entry.code)).toEqual(["worktree.delivery.timeout", "worktree.delivery.cleanup-failed"]);
      const cleanup = result.violations.find((entry) => entry.code === "worktree.delivery.cleanup-failed");
      const checkout = /temporary checkout (\S+) was preserved/.exec(cleanup?.message ?? "")?.[1];
      expect(checkout).toBeDefined();
      expect(existsSync(checkout!)).toBe(true);
      execFileSync(gitBinary, ["-C", repo, "worktree", "remove", "--force", checkout!]);
      rmSync(dirname(checkout!), { recursive: true, force: true });
    } finally {
      if (previousPath === undefined) delete process.env.PATH;
      else process.env.PATH = previousPath;
      rmSync(root, { recursive: true, force: true });
    }
  });

  test("Windows normal close with no descendants cleans up", async () => {
    const root = mkdtempSync(join(tmpdir(), "delivery-tree-win-clean-"));
    const previousPath = process.env.PATH;
    try {
      const { repo } = repoFixture(root);
      commit(repo, "ready.txt", "ready\n");
      const gitBinary = execFileSync("sh", ["-c", "command -v git"], { encoding: "utf8" }).trim();
      process.env.PATH = fakePowershell(root, "exit 0");
      const result = await deliveryTreeCheckWithPlatform(input(repo, "true"), { gitPath: gitBinary }, "win32");
      if (previousPath === undefined) delete process.env.PATH;
      else process.env.PATH = previousPath;
      expect(result).toEqual({ ok: true, violations: [] });
      expect(worktreeCount(repo)).toBe(1);
    } finally {
      if (previousPath === undefined) delete process.env.PATH;
      else process.env.PATH = previousPath;
      rmSync(root, { recursive: true, force: true });
    }
  });

  test("Windows normal close with a descendant or failed probe preserves the checkout", async () => {
    const root = mkdtempSync(join(tmpdir(), "delivery-tree-win-descendant-"));
    const previousPath = process.env.PATH;
    try {
      const { repo } = repoFixture(root);
      commit(repo, "ready.txt", "ready\n");
      const gitBinary = execFileSync("sh", ["-c", "command -v git"], { encoding: "utf8" }).trim();
      process.env.PATH = fakePowershell(root, "printf '123\\n'");
      const result = await deliveryTreeCheckWithPlatform(input(repo, "true"), { gitPath: gitBinary }, "win32");
      expect(result.violations.map((entry) => entry.code)).toEqual(["worktree.delivery.cleanup-failed"]);
      const cleanup = result.violations[0];
      const checkout = /temporary checkout (\S+) was preserved/.exec(cleanup?.message ?? "")?.[1];
      expect(checkout).toBeDefined();
      expect(existsSync(checkout!)).toBe(true);
      execFileSync(gitBinary, ["-C", repo, "worktree", "remove", "--force", checkout!]);
      rmSync(dirname(checkout!), { recursive: true, force: true });
    } finally {
      if (previousPath === undefined) delete process.env.PATH;
      else process.env.PATH = previousPath;
      rmSync(root, { recursive: true, force: true });
    }
  });

  test("Windows descendant probe failure preserves the checkout", async () => {
    const root = mkdtempSync(join(tmpdir(), "delivery-tree-win-probe-fail-"));
    const previousPath = process.env.PATH;
    try {
      const { repo } = repoFixture(root);
      commit(repo, "ready.txt", "ready\n");
      const gitBinary = execFileSync("sh", ["-c", "command -v git"], { encoding: "utf8" }).trim();
      process.env.PATH = fakePowershell(root, "exit 1");
      const result = await deliveryTreeCheckWithPlatform(input(repo, "true"), { gitPath: gitBinary }, "win32");
      expect(result.violations.map((entry) => entry.code)).toEqual(["worktree.delivery.cleanup-failed"]);
      const cleanup = result.violations[0];
      const checkout = /temporary checkout (\S+) was preserved/.exec(cleanup?.message ?? "")?.[1];
      expect(checkout).toBeDefined();
      expect(existsSync(checkout!)).toBe(true);
      execFileSync(gitBinary, ["-C", repo, "worktree", "remove", "--force", checkout!]);
      rmSync(dirname(checkout!), { recursive: true, force: true });
    } finally {
      if (previousPath === undefined) delete process.env.PATH;
      else process.env.PATH = previousPath;
      rmSync(root, { recursive: true, force: true });
    }
  });

  test("Windows recovery text double-quotes paths with spaces", async () => {
    const root = mkdtempSync(join(tmpdir(), "delivery-tree-win-quote-"));
    const previousPath = process.env.PATH;
    try {
      const { repo } = repoFixture(root);
      commit(repo, "ready.txt", "ready\n");
      const spaced = `${repo} space`;
      renameSync(repo, spaced);
      const gitPath = fakeGit(root, `if [ "$3" = "worktree" ] && [ "$4" = "remove" ]; then echo "fatal: remove denied" >&2; exit 1; fi`);
      process.env.PATH = fakePowershell(root, "exit 0");
      const result = await deliveryTreeCheckWithPlatform(input(spaced, "true"), { gitPath }, "win32");
      expect(result.violations.map((entry) => entry.code)).toEqual(["worktree.delivery.cleanup-failed"]);
      const fix = result.violations[0]?.fix ?? "";
      expect(fix).toContain(`"${spaced}"`);
      expect(fix).not.toContain(`'${spaced}'`);
    } finally {
      if (previousPath === undefined) delete process.env.PATH;
      else process.env.PATH = previousPath;
      rmSync(root, { recursive: true, force: true });
    }
  });

  test("an aborted worktree add with unproven cleanup preserves the checkout", async () => {
    const root = mkdtempSync(join(tmpdir(), "delivery-tree-add-unknown-"));
    try {
      const { repo } = repoFixture(root);
      commit(repo, "ready.txt", "ready\n");
      const addStarted = join(root, "add-started");
      const gitPath = fakeGit(root, `if [ "$3" = "worktree" ] && [ "$4" = "add" ]; then : > ${JSON.stringify(addStarted)}; sleep 2; fi`);
      const controller = new AbortController();
      const originalKill = process.kill;
      const kill = spyOn(process, "kill").mockImplementation(((pid: number, signal?: NodeJS.Signals | number) => {
        if (pid < 0) throw new Error("process group unavailable");
        return originalKill(pid, signal);
      }) as typeof process.kill);
      const watcher = setInterval(() => {
        if (existsSync(addStarted)) controller.abort();
      }, 20);
      try {
        const result = await deliveryTreeCheckWithPlatform(input(repo, "true"), { gitPath, signal: controller.signal }, "win32");
        expect(result.violations.map((entry) => entry.code)).toEqual(["worktree.delivery.cancelled", "worktree.delivery.cleanup-failed"]);
        expect(result.violations[1]?.message).toContain("worktree add ended after its leader exited");
      } finally {
        clearInterval(watcher);
        kill.mockRestore();
      }
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  test("a repository path with a trailing space is not trimmed", async () => {
    const root = mkdtempSync(join(tmpdir(), "delivery-tree-space-"));
    try {
      const { repo } = repoFixture(root);
      const spaced = `${repo} `;
      renameSync(repo, spaced);
      const result = await deliveryTreeCheck(input(spaced, "true "));
      expect(result).toEqual({ ok: true, violations: [] });
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  test("empty or incomplete local-env discovery is env-unresolved", async () => {
    const root = mkdtempSync(join(tmpdir(), "delivery-tree-env-discovery-"));
    try {
      const { repo } = repoFixture(root);
      const empty = fakeGit(root, `if [ "$1" = "rev-parse" ] && [ "$2" = "--local-env-vars" ]; then exit 0; fi`);
      expect((await deliveryTreeCheck(input(repo, "true"), { gitPath: empty })).violations[0]?.code).toBe("worktree.delivery.env-unresolved");
      const partial = fakeGit(root, `if [ "$1" = "rev-parse" ] && [ "$2" = "--local-env-vars" ]; then printf 'GIT_DIR\\n'; exit 0; fi`);
      expect((await deliveryTreeCheck(input(repo, "true"), { gitPath: partial })).violations[0]?.code).toBe("worktree.delivery.env-unresolved");
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  test("a failed worktree remove preserves the checkout and reports disk-consistent recovery", async () => {
    const root = mkdtempSync(join(tmpdir(), "delivery-tree-remove-preserve-"));
    try {
      const { repo } = repoFixture(root);
      commit(repo, "ready.txt", "ready\n");
      const gitPath = fakeGit(root, `if [ "$3" = "worktree" ] && [ "$4" = "remove" ]; then echo "fatal: remove denied" >&2; exit 1; fi`);
      const result = await deliveryTreeCheck(input(repo, "true"), { gitPath });
      expect(result.violations.map((entry) => entry.code)).toEqual(["worktree.delivery.cleanup-failed"]);
      const message = result.violations[0]?.message ?? "";
      expect(message).toContain("still exists");
      expect(result.violations[0]?.fix).toContain("worktree unlock");
      expect(result.violations[0]?.fix).toContain("were preserved");
      const checkout = /temporary checkout (\S+) still exists/.exec(message)?.[1];
      expect(checkout).toBeDefined();
      expect(existsSync(checkout!)).toBe(true);
      expect(existsSync(dirname(checkout!))).toBe(true);
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  test("a timeout with a failed cleanup discloses timeout and cleanup-failed", async () => {
    const root = mkdtempSync(join(tmpdir(), "delivery-tree-timeout-cleanup-"));
    try {
      const { repo } = repoFixture(root);
      commit(repo, "ready.txt", "ready\n");
      const gitPath = fakeGit(root, `if [ "$3" = "worktree" ] && [ "$4" = "remove" ]; then echo "fatal: remove denied" >&2; exit 1; fi`);
      const result = await deliveryTreeCheck(input(repo, "sleep 2"), { gitPath, timeoutMs: 200 });
      expect(result.violations.map((entry) => entry.code)).toEqual(["worktree.delivery.timeout", "worktree.delivery.cleanup-failed"]);
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  test("cancellation during cleanup adds cancelled without losing the command outcome", async () => {
    const root = mkdtempSync(join(tmpdir(), "delivery-tree-cancel-cleanup-"));
    try {
      const { repo } = repoFixture(root);
      commit(repo, "ready.txt", "ready\n");
      const cleanupStarted = join(root, "cleanup-started");
      const gitPath = fakeGit(root, `if [ "$3" = "worktree" ] && [ "$4" = "list" ]; then : > ${JSON.stringify(cleanupStarted)}; fi\nif [ "$3" = "worktree" ] && [ "$4" = "remove" ]; then sleep 0.5; fi`);
      const controller = new AbortController();
      const watcher = setInterval(() => {
        if (existsSync(cleanupStarted)) controller.abort();
      }, 20);
      try {
        const result = await deliveryTreeCheck(input(repo, "exit 1"), { gitPath, signal: controller.signal });
        expect(result.violations.map((entry) => entry.code)).toEqual(["worktree.delivery.failed", "worktree.delivery.cancelled"]);
      } finally {
        clearInterval(watcher);
      }
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  test("a remove failure during cancellation keeps cancelled and cleanup-failed", async () => {
    const root = mkdtempSync(join(tmpdir(), "delivery-tree-cancel-remove-fail-"));
    try {
      const { repo } = repoFixture(root);
      commit(repo, "ready.txt", "ready\n");
      const cleanupStarted = join(root, "cleanup-started");
      const gitPath = fakeGit(root, `if [ "$3" = "worktree" ] && [ "$4" = "list" ]; then : > ${JSON.stringify(cleanupStarted)}; fi\nif [ "$3" = "worktree" ] && [ "$4" = "remove" ]; then echo "fatal: remove denied" >&2; exit 1; fi`);
      const controller = new AbortController();
      const watcher = setInterval(() => {
        if (existsSync(cleanupStarted)) controller.abort();
      }, 20);
      try {
        const result = await deliveryTreeCheck(input(repo, "exit 1"), { gitPath, signal: controller.signal });
        expect(result.violations.map((entry) => entry.code)).toEqual(["worktree.delivery.failed", "worktree.delivery.cancelled", "worktree.delivery.cleanup-failed"]);
      } finally {
        clearInterval(watcher);
      }
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  test("a failed worktree remove reports cleanup-failed even when the directory is gone", async () => {
    const root = mkdtempSync(join(tmpdir(), "delivery-tree-cleanup-registration-"));
    try {
      const { repo } = repoFixture(root);
      commit(repo, "ready.txt", "ready\n");
      const gitPath = fakeGit(root, `if [ "$3" = "worktree" ] && [ "$4" = "remove" ]; then "$REAL" "$@"; echo "fatal: registration remained" >&2; exit 1; fi`);
      const result = await deliveryTreeCheck(input(repo, "true"), { gitPath });
      expect(result.ok).toBe(false);
      expect(result.violations.map((entry) => entry.code)).toEqual(["worktree.delivery.cleanup-failed"]);
      expect(result.violations[0]?.message).toContain("registration remained");
      expect(result.violations[0]?.fix).toContain("worktree remove --force");
      expect(result.violations[0]?.fix).toContain("worktree prune");
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  test("an unregistered failed add keeps checkout-failed and never calls remove", async () => {
    const root = mkdtempSync(join(tmpdir(), "delivery-tree-add-failure-"));
    try {
      const { repo } = repoFixture(root);
      commit(repo, "ready.txt", "ready\n");
      const marker = join(root, "remove-called");
      const gitPath = fakeGit(root, `if [ "$3" = "worktree" ] && [ "$4" = "add" ]; then echo "fatal: add rejected" >&2; exit 1; fi\nif [ "$3" = "worktree" ] && [ "$4" = "remove" ]; then : > ${JSON.stringify(marker)}; exit 1; fi`);
      const result = await deliveryTreeCheck(input(repo, "true"), { gitPath });
      expect(result.violations.map((entry) => entry.code)).toEqual(["worktree.delivery.checkout-failed"]);
      expect(result.violations[0]?.message).toContain("add rejected");
      expect(existsSync(marker)).toBe(false);
      expect(worktreeCount(repo)).toBe(1);
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  test("an unregistered cancelled add keeps cancelled and never calls remove", async () => {
    const root = mkdtempSync(join(tmpdir(), "delivery-tree-add-cancel-"));
    try {
      const { repo } = repoFixture(root);
      commit(repo, "ready.txt", "ready\n");
      const marker = join(root, "remove-called");
      const gitPath = fakeGit(root, `if [ "$3" = "worktree" ] && [ "$4" = "add" ]; then sleep 2; exit 1; fi\nif [ "$3" = "worktree" ] && [ "$4" = "remove" ]; then : > ${JSON.stringify(marker)}; exit 1; fi`);
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), 100);
      try {
        const result = await deliveryTreeCheck(input(repo, "true"), { gitPath, signal: controller.signal });
        expect(result.violations.map((entry) => entry.code)).toEqual(["worktree.delivery.cancelled"]);
        expect(existsSync(marker)).toBe(false);
        expect(worktreeCount(repo)).toBe(1);
      } finally {
        clearTimeout(timer);
      }
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  test("a failed registration probe returns cleanup-failed with manual recovery", async () => {
    const root = mkdtempSync(join(tmpdir(), "delivery-tree-list-failure-"));
    try {
      const { repo } = repoFixture(root);
      commit(repo, "ready.txt", "ready\n");
      const marker = join(root, "remove-called");
      const gitPath = fakeGit(root, `if [ "$3" = "worktree" ] && [ "$4" = "list" ]; then echo "fatal: list unavailable" >&2; exit 1; fi\nif [ "$3" = "worktree" ] && [ "$4" = "remove" ]; then : > ${JSON.stringify(marker)}; exit 1; fi`);
      const result = await deliveryTreeCheck(input(repo, "true"), { gitPath });
      expect(result.ok).toBe(false);
      expect(result.violations.map((entry) => entry.code)).toEqual(["worktree.delivery.cleanup-failed"]);
      expect(result.violations[0]?.message).toContain("cannot determine whether temporary checkout");
      expect(result.violations[0]?.fix).toContain("worktree list --porcelain");
      expect(result.violations[0]?.fix).toContain("worktree remove --force");
      expect(result.violations[0]?.fix).toContain("worktree prune");
      expect(existsSync(marker)).toBe(false);
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  test("cancellation with unknown registration discloses cancelled and cleanup-failed", { timeout: 60_000 }, async () => {
    const root = mkdtempSync(join(tmpdir(), "delivery-tree-cancel-list-failure-"));
    try {
      const { repo } = repoFixture(root);
      commit(repo, "ready.txt", "ready\n");
      const started = join(root, "command-started");
      const bgPid = join(root, "bg.pid");
      const gitPath = fakeGit(root, `if [ "$3" = "worktree" ] && [ "$4" = "list" ]; then echo "fatal: list unavailable" >&2; exit 1; fi`);
      const controller = new AbortController();
      const watcher = setInterval(() => {
        if (existsSync(started)) controller.abort();
      }, 20);
      try {
        const result = await deliveryTreeCheck(input(repo, `: > ${JSON.stringify(started)}; sleep 2 & echo $! > ${JSON.stringify(bgPid)}`), { gitPath, signal: controller.signal });
        expect(result.violations.map((entry) => entry.code)).toEqual(["worktree.delivery.cancelled", "worktree.delivery.cleanup-failed"]);
        expect(result.violations[0]?.code).toBe("worktree.delivery.cancelled");
        expect(["cleanup is unproven", "may still be registered"].some((text) => result.violations[1]?.message.includes(text))).toBe(true);
        expect(["Inspect and terminate any surviving processes", "Inspect git -C"].some((text) => result.violations[1]?.fix.includes(text))).toBe(true);
        expect(result.violations[1]?.fix).toContain("worktree remove --force");
        const pid = Number(readFileSync(bgPid, "utf8").trim());
        try { process.kill(pid, "SIGKILL"); } catch {}
      } finally {
        clearInterval(watcher);
      }
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });
});
