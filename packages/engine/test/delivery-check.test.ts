import { describe, expect, spyOn, test } from "bun:test";
import { execFileSync } from "node:child_process";
import { EventEmitter } from "node:events";
import { chmodSync, copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { deliveryTreeCheck, deliveryTreeCheckWithPlatform, retentionDecision, type CheckoutBaseline, type CheckoutPath, type DeliveryTreeInput, type RetentionFacts } from "../src/domains/workflow/delivery-check.js";
import { runWithDeliveryCommandBoundary, type DeliveryCommandBoundary, type DeliveryCommandSpawn } from "../src/domains/workflow/delivery-command-boundary.js";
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

// see packages/engine/src/domains/workflow/delivery-check.ts (checkoutRetentionBlocker) - test-side teardown of a
// checkout that check retained on purpose.
function forceCleanup(repo: string, checkout: string): void {
  const parent = dirname(checkout);
  try {
    try { execFileSync("git", ["-C", repo, "worktree", "unlock", checkout], { stdio: ["ignore", "ignore", "ignore"] }); } catch {}
    execFileSync("git", ["-C", repo, "worktree", "remove", "--force", checkout]);
  } finally {
    // A failed Git removal must not strand the checkout outside the fixture root.
    // see packages/engine/src/domains/workflow/delivery-check.ts (deliveryTreeCheck)
    rmSync(parent, { recursive: true, force: true });
  }
}

// see packages/engine/src/domains/workflow/delivery-check.ts (deliveryTreeCheck) - the checkout path is
// recorded when `worktree add` runs, so teardown can find it before any result assertion holds it.
function recordCheckoutOnAdd(root: string): string {
  return `if [ "$3" = "worktree" ] && [ "$4" = "add" ]; then printf '%s' "$6" > ${JSON.stringify(join(root, "checkout-path"))}; fi\n`;
}

function recordedCheckout(root: string): string {
  const file = join(root, "checkout-path");
  return existsSync(file) ? readFileSync(file, "utf8").trim() : "";
}

function cleanupPreserved(repo: string, checkout: string): void {
  if (checkout === "") return;
  if (!existsSync(checkout)) {
    rmSync(dirname(checkout), { recursive: true, force: true });
    return;
  }
  try { forceCleanup(repo, checkout); } catch {}
}

function fakeGit(root: string, body: string): string {
  const realGit = execFileSync("sh", ["-c", "command -v git"], { encoding: "utf8" }).trim();
  const wrapper = join(root, "fake-git");
  writeFileSync(wrapper, `#!/bin/sh\nREAL=${JSON.stringify(realGit)}\n${body}\nexec "$REAL" "$@"\n`, { mode: 0o755 });
  chmodSync(wrapper, 0o755);
  return wrapper;
}

/**
 * A Git that reports honestly but lets a fixture act between `worktree add` and the
 * check's own baseline probe — the one window a second writer could occupy.
 * see packages/engine/src/domains/workflow/delivery-check.ts (captureCheckoutBaseline)
 */
function fakeGitAfterAdd(root: string, name: string, body: string): string {
  const realGit = execFileSync("sh", ["-c", "command -v git"], { encoding: "utf8" }).trim();
  const wrapper = join(root, name);
  writeFileSync(wrapper, `#!/bin/sh\nREAL=${JSON.stringify(realGit)}\nrepo="$2"\n"$REAL" "$@"\nstatus=$?\nif [ "$status" = "0" ] && [ "$3" = "worktree" ] && [ "$4" = "add" ]; then\n  target="$6"\n${body}\nfi\nexit $status\n`, { mode: 0o755 });
  chmodSync(wrapper, 0o755);
  return wrapper;
}

function fakeGitDirtyingCheckout(root: string): string {
  return fakeGitAfterAdd(root, "fake-git-foreign-dirt", `  printf 'foreign\\n' > "$target/foreign.txt"`);
}

function fakeGitDroppingRegistration(root: string): string {
  return fakeGitAfterAdd(root, "fake-git-unregistered", `  rm -rf "$repo/.git/worktrees/$(ls "$repo/.git/worktrees" | head -1)"`);
}

class FakeCommandChild extends EventEmitter {
  pid = 4242;
  exitCode: number | null = null;
  signalCode: NodeJS.Signals | null = null;
  stdout = Object.assign(new EventEmitter(), { destroy(): void {} });
  stderr = Object.assign(new EventEmitter(), { destroy(): void {} });
  kill(): boolean { return true; }
}

function fakeCommandBoundary(): {
  boundary: DeliveryCommandBoundary;
  child: FakeCommandChild;
  started: Promise<void>;
  checkout: () => string;
  signals: Array<[number, NodeJS.Signals | 0]>;
} {
  const child = new FakeCommandChild();
  const signals: Array<[number, NodeJS.Signals | 0]> = [];
  let checkout = "";
  const { promise, resolve } = Promise.withResolvers<void>();
  const spawn = ((_file: string, _args: readonly string[], options?: { cwd?: string }) => {
    checkout = String(options?.cwd ?? "");
    resolve();
    return child;
  }) as unknown as DeliveryCommandSpawn;
  const signal: DeliveryCommandBoundary["signal"] = (pid, value) => {
    signals.push([pid, value]);
    const error = new Error(`unexpected signal ${value} to ${pid}`) as NodeJS.ErrnoException;
    error.code = "ESRCH";
    throw error;
  };
  return { boundary: { spawn, signal }, child, started: promise, checkout: () => checkout, signals };
}

function waitForFile(path: string, until: Promise<unknown>): Promise<boolean> {
  let done = false;
  until.then(() => { done = true; }, () => { done = true; });
  const deadline = Date.now() + 10_000;
  return (async () => {
    while (!existsSync(path)) {
      if (done) return false;
      if (Date.now() > deadline) throw new Error(`fixture marker did not appear: ${path}`);
      // The test-owned marker has no reliable event source, so poll it in bounded
      // steps and stop once the check settles. shortcut: 5ms poll; upgrade: a
      // readiness event emitted by the delivery check.
      const { promise, resolve } = Promise.withResolvers<void>();
      setTimeout(resolve, 5);
      await promise;
    }
    return true;
  })();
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
      const started = join(root, "started");
      const controller = new AbortController();
      try {
        const pending = deliveryTreeCheck(input(repo, `touch ${JSON.stringify(started)}; exec sleep 30`), { timeoutMs: 30_000, signal: controller.signal });
        const deadline = Date.now() + 10_000;
        while (!existsSync(started)) {
          if (Date.now() > deadline) throw new Error("final command did not start");
          await Bun.sleep(5);
        }
        controller.abort();
        const result = await pending;
        expect(result.violations.map((entry) => entry.code)).toEqual(["worktree.delivery.cancelled"]);
        expect(worktreeCount(repo)).toBe(1);
      } finally {
        controller.abort();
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

  test("Windows final-tree checks are unsupported before creating a checkout", async () => {
    const root = mkdtempSync(join(tmpdir(), "delivery-tree-win-unsupported-"));
    try {
      const { repo } = repoFixture(root);
      commit(repo, "ready.txt", "ready\n");
      const result = await deliveryTreeCheckWithPlatform(input(repo, "true"), {}, "win32");
      expect(result.violations.map((entry) => entry.code)).toEqual(["worktree.delivery.platform-unsupported"]);
      expect(result.violations[0]?.fix).toContain("POSIX");
      expect(worktreeCount(repo)).toBe(1);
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
      const gitPath = fakeGit(root, `if [ "$3" = "worktree" ] && [ "$4" = "list" ]; then : > ${JSON.stringify(cleanupStarted)}; fi\nif [ "$3" = "worktree" ] && [ "$4" = "remove" ]; then sleep 0.5; echo "fatal: remove denied" >&2; exit 1; fi`);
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

  test("a registered clean checkout from a cancelled add is removed after baseline capture", async () => {
    const root = mkdtempSync(join(tmpdir(), "delivery-tree-add-cancel-clean-"));
    const { repo } = repoFixture(root);
    let checkout = "";
    try {
      commit(repo, "ready.txt", "ready\n");
      const ready = join(root, "add-started");
      const body = `${recordCheckoutOnAdd(root)}if [ "$3" = "worktree" ] && [ "$4" = "add" ]; then\n` +
        `  "$REAL" "$@" || exit $?\n` +
        `  : > ${JSON.stringify(ready)}\n` +
        "  while true; do sleep 0.05; done\n" +
        "fi\n";
      const controller = new AbortController();
      const pending = deliveryTreeCheck(input(repo, "true"), { gitPath: fakeGit(root, body), signal: controller.signal });
      expect(await waitForFile(ready, pending)).toBe(true);
      controller.abort();
      const result = await pending;
      expect(result.violations.map((entry) => entry.code)).toEqual(["worktree.delivery.cancelled"]);
      checkout = recordedCheckout(root);
      expect(checkout).not.toBe("");
      expect(existsSync(checkout)).toBe(false);
      expect(worktreeCount(repo)).toBe(1);
    } finally {
      cleanupPreserved(repo, checkout);
      rmSync(root, { recursive: true, force: true });
    }
  });

  test("a cancelled add with disabled reflog names the pre-command moment", async () => {
    const root = mkdtempSync(join(tmpdir(), "delivery-tree-add-cancel-reflog-"));
    const { repo } = repoFixture(root);
    let checkout = "";
    try {
      commit(repo, "ready.txt", "ready\n");
      execFileSync("git", ["config", "core.logAllRefUpdates", "false"], { cwd: repo });
      const ready = join(root, "add-started");
      const body = `${recordCheckoutOnAdd(root)}if [ "$3" = "worktree" ] && [ "$4" = "add" ]; then\n` +
        `  "$REAL" "$@" || exit $?\n` +
        `  : > ${JSON.stringify(ready)}\n` +
        "  while true; do sleep 0.05; done\n" +
        "fi\n";
      const controller = new AbortController();
      const pending = deliveryTreeCheck(input(repo, "true"), { gitPath: fakeGit(root, body), signal: controller.signal });
      expect(await waitForFile(ready, pending)).toBe(true);
      controller.abort();
      const result = await pending;
      expect(result.violations.map((entry) => entry.code)).toEqual([
        "worktree.delivery.cancelled",
        "worktree.delivery.cleanup-failed",
      ]);
      const cleanup = result.violations[1]!;
      expect(cleanup.message).toContain("HEAD reflog could not be read before any command ran");
      expect(cleanup.message).not.toContain("before the final command ran");
      checkout = recordedCheckout(root);
      expect(checkout).not.toBe("");
      expect(existsSync(checkout)).toBe(true);
      expect(worktreeCount(repo)).toBe(2);
    } finally {
      cleanupPreserved(repo, checkout);
      rmSync(root, { recursive: true, force: true });
    }
  });

  test("a dirty checkout from a cancelled add is retained by the baseline guard", async () => {
    const root = mkdtempSync(join(tmpdir(), "delivery-tree-add-cancel-dirty-"));
    const { repo } = repoFixture(root);
    let checkout = "";
    try {
      commit(repo, "ready.txt", "ready\n");
      const ready = join(root, "add-started");
      const body = `${recordCheckoutOnAdd(root)}if [ "$3" = "worktree" ] && [ "$4" = "add" ]; then\n` +
        `  "$REAL" "$@" || exit $?\n` +
        `  printf 'foreign\\n' > "$6/foreign.txt"\n` +
        `  : > ${JSON.stringify(ready)}\n` +
        "  while true; do sleep 0.05; done\n" +
        "fi\n";
      const controller = new AbortController();
      const pending = deliveryTreeCheck(input(repo, "true"), { gitPath: fakeGit(root, body), signal: controller.signal });
      expect(await waitForFile(ready, pending)).toBe(true);
      controller.abort();
      const result = await pending;
      expect(result.violations.map((entry) => entry.code)).toEqual([
        "worktree.delivery.cancelled",
        "worktree.delivery.cleanup-failed",
      ]);
      const cleanup = result.violations[1]!;
      expect(cleanup.message).toContain("was preserved because it was already dirty before any command ran");
      expect(cleanup.message).toContain("foreign.txt");
      checkout = recordedCheckout(root);
      expect(checkout).not.toBe("");
      expect(existsSync(checkout)).toBe(true);
      expect(git(["-C", checkout, "status", "--porcelain"])).toContain("foreign.txt");
      expect(worktreeCount(repo)).toBe(2);
    } finally {
      cleanupPreserved(repo, checkout);
      rmSync(root, { recursive: true, force: true });
    }
  });

  test("a failed registration probe returns cleanup-failed with manual recovery", async () => {
    const root = mkdtempSync(join(tmpdir(), "delivery-tree-list-failure-"));
    const { repo } = repoFixture(root);
    let checkout: string | undefined;
    try {
      commit(repo, "ready.txt", "ready\n");
      const marker = join(root, "remove-called");
      const gitPath = fakeGit(root, `${recordCheckoutOnAdd(root)}if [ "$3" = "worktree" ] && [ "$4" = "list" ]; then echo "fatal: list unavailable" >&2; exit 1; fi\nif [ "$3" = "worktree" ] && [ "$4" = "remove" ]; then : > ${JSON.stringify(marker)}; exit 1; fi`);
      const result = await deliveryTreeCheck(input(repo, "echo keep > kept.txt"), { gitPath });
      expect(result.ok).toBe(false);
      expect(result.violations.map((entry) => entry.code)).toEqual(["worktree.delivery.cleanup-failed"]);
      const cleanup = result.violations[0]!;
      expect(cleanup.message).toContain("cannot determine whether temporary checkout");
      checkout = /temporary checkout (\S+) under/.exec(cleanup.message)?.[1];
      expect(checkout).toBeDefined();
      expect(existsSync(checkout!)).toBe(true);
      expect(readFileSync(join(checkout!, "kept.txt"), "utf8")).toContain("keep");
      expect(worktreeCount(repo)).toBe(2);
      expect(existsSync(marker)).toBe(false);
      // The retained work must be inspected before the recovery offers any removal.
      // see packages/engine/src/domains/workflow/delivery-check.ts (deliveryTreeCheck)
      const inspectStatus = cleanup.fix.indexOf("status --porcelain");
      const inspectCommits = cleanup.fix.indexOf("HEAD --not --branches --tags --remotes");
      const durableRef = cleanup.fix.indexOf("switch -c <name>");
      const remove = cleanup.fix.indexOf("worktree remove --force");
      expect(inspectStatus).toBeGreaterThanOrEqual(0);
      expect(inspectCommits).toBeGreaterThanOrEqual(0);
      expect(durableRef).toBeGreaterThanOrEqual(0);
      expect(inspectStatus).toBeLessThan(remove);
      expect(inspectCommits).toBeLessThan(remove);
      expect(durableRef).toBeLessThan(remove);
      // see packages/engine/src/domains/workflow/delivery-check.ts (deliveryTreeCheck) - a branch or tag created without switching preserves commits only;
      // modified and untracked files need the branch and commit sequence.
      const preserveWorktree = cleanup.fix.indexOf("preserves commits only");
      expect(preserveWorktree).toBeGreaterThanOrEqual(0);
      expect(preserveWorktree).toBeLessThan(remove);
      expect(durableRef).toBeLessThan(cleanup.fix.indexOf("add -A"));
      expect(cleanup.fix.indexOf("add -A")).toBeLessThan(cleanup.fix.indexOf("commit -m '<message>'"));
      const status = /git -C '[^']+' status --porcelain/.exec(cleanup.fix)?.[0];
      expect(status).toBeDefined();
      expect(execFileSync("sh", ["-c", status!], { encoding: "utf8" })).toContain("kept.txt");
      expect(cleanup.fix).toContain("worktree list --porcelain");
      expect(cleanup.fix).toContain("worktree prune");
      expect(cleanup.fix).toContain("both were preserved");
      forceCleanup(repo, checkout!);
      expect(worktreeCount(repo)).toBe(1);
    } finally {
      cleanupPreserved(repo, checkout ?? recordedCheckout(root));
      rmSync(root, { recursive: true, force: true });
    }
  });

  test("the emitted commit inspection finds a commit held only by the preserved checkout", async () => {
    const root = mkdtempSync(join(tmpdir(), "delivery-tree-detached-commit-"));
    const { repo } = repoFixture(root);
    let checkout: string | undefined;
    try {
      const gitPath = fakeGit(root, `${recordCheckoutOnAdd(root)}if [ "$3" = "worktree" ] && [ "$4" = "list" ]; then echo "fatal: list unavailable" >&2; exit 1; fi`);
      const result = await deliveryTreeCheck(input(repo, "echo unique > unique.txt && git add unique.txt && git commit -q -m unique"), { gitPath });
      const cleanup = result.violations.find((entry) => entry.code === "worktree.delivery.cleanup-failed");
      expect(cleanup).toBeDefined();
      checkout = /temporary checkout (\S+) under/.exec(cleanup?.message ?? "")?.[1];
      expect(checkout).toBeDefined();
      // The recovery's own command must find the commit only this checkout's HEAD
      // holds; the previous form negated it, because --all includes that HEAD.
      // see packages/engine/src/domains/workflow/delivery-check.ts (deliveryTreeCheck)
      const inspect = /git -C '[^']+' log --oneline HEAD --not --branches --tags --remotes/.exec(cleanup?.fix ?? "")?.[0];
      expect(inspect).toBeDefined();
      expect(execFileSync("sh", ["-c", inspect!], { encoding: "utf8" })).toContain("unique");
      expect(git(["-C", checkout!, "log", "--oneline", "HEAD", "--not", "--all"])).toBe("");
    } finally {
      cleanupPreserved(repo, checkout ?? recordedCheckout(root));
      rmSync(root, { recursive: true, force: true });
    }
  });

  test("the emitted recovery keeps untracked work on a durable branch after checkout removal", async () => {
    const root = mkdtempSync(join(tmpdir(), "delivery-tree-preserve-branch-"));
    const { repo } = repoFixture(root);
    const branch = "preserved-work";
    let checkout: string | undefined;
    try {
      const gitPath = fakeGit(root, `${recordCheckoutOnAdd(root)}if [ "$3" = "worktree" ] && [ "$4" = "list" ]; then echo "fatal: list unavailable" >&2; exit 1; fi`);
      const result = await deliveryTreeCheck(input(repo, "echo keep > kept.txt"), { gitPath });
      const cleanup = result.violations.find((entry) => entry.code === "worktree.delivery.cleanup-failed");
      expect(cleanup).toBeDefined();
      checkout = /temporary checkout (\S+) under/.exec(cleanup?.message ?? "")?.[1];
      expect(checkout).toBeDefined();
      const fix = cleanup!.fix;
      // Follow the emitted sequence verbatim: a commit made on this detached HEAD
      // is unreachable once the removal drops the checkout, so the branch must be
      // created first and the work committed onto it.
      // see packages/engine/src/domains/workflow/delivery-check.ts (deliveryTreeCheck)
      const switchToBranch = /git -C '[^']+' switch -c <name>/.exec(fix)?.[0];
      const stage = /git -C '[^']+' add -A/.exec(fix)?.[0];
      const commitWork = /git -C '[^']+' commit -m '<message>'/.exec(fix)?.[0];
      const remove = /git -C '[^']+' worktree remove --force '[^']+'/.exec(fix)?.[0];
      expect(switchToBranch).toBeDefined();
      expect(stage).toBeDefined();
      expect(commitWork).toBeDefined();
      expect(remove).toBeDefined();
      const quiet = { stdio: "pipe" as const };
      execFileSync("sh", ["-c", switchToBranch!.replace("<name>", branch)], quiet);
      execFileSync("sh", ["-c", stage!], quiet);
      execFileSync("sh", ["-c", commitWork!.replace("<message>", "preserve kept.txt")], quiet);
      expect(git(["-C", repo, "show", `${branch}:kept.txt`])).toContain("keep");
      execFileSync("sh", ["-c", remove!]);
      expect(existsSync(checkout!)).toBe(false);
      // see packages/engine/src/domains/workflow/delivery-check.ts (deliveryTreeCheck) - the commit and the untracked file it captured survive the checkout removal
      // because a durable branch, not the detached checkout, now holds them.
      expect(git(["-C", repo, "log", "--oneline", branch])).toContain("preserve kept.txt");
      expect(git(["-C", repo, "show", `${branch}:kept.txt`])).toContain("keep");
    } finally {
      try { git(["-C", repo, "branch", "-D", branch]); } catch {}
      cleanupPreserved(repo, checkout ?? recordedCheckout(root));
      rmSync(root, { recursive: true, force: true });
    }
  });

  test("the emitted recovery discloses ignored-only output and preserves it before force removal", async () => {
    const root = mkdtempSync(join(tmpdir(), "delivery-tree-ignored-artifact-"));
    const { repo } = repoFixture(root);
    let checkout: string | undefined;
    try {
      commit(repo, ".gitignore", "*.log\n");
      commit(repo, "ready.txt", "ready\n");
      const gitPath = fakeGit(root, `${recordCheckoutOnAdd(root)}if [ "$3" = "worktree" ] && [ "$4" = "list" ]; then echo "fatal: list unavailable" >&2; exit 1; fi`);
      const result = await deliveryTreeCheck(input(repo, "echo diagnostic > report.log"), { gitPath });
      const cleanup = result.violations.find((entry) => entry.code === "worktree.delivery.cleanup-failed");
      expect(cleanup).toBeDefined();
      checkout = /temporary checkout (\S+) under/.exec(cleanup?.message ?? "")?.[1];
      expect(checkout).toBeDefined();
      const fix = cleanup!.fix;
      // Plain status cannot see an ignored-only artifact, so the emitted inspection must ask for ignored output.
      // see packages/engine/src/domains/workflow/delivery-check.ts (deliveryTreeCheck)
      expect(git(["-C", checkout!, "status", "--porcelain"])).toBe("");
      const inspect = /git -C '[^']+' status --porcelain --ignored/.exec(fix)?.[0];
      expect(inspect).toBeDefined();
      expect(execFileSync("sh", ["-c", inspect!], { encoding: "utf8" })).toContain("report.log");
      const copyOut = fix.indexOf("copy any needed ignored");
      const remove = fix.indexOf("worktree remove --force");
      expect(copyOut).toBeGreaterThanOrEqual(0);
      expect(copyOut).toBeLessThan(remove);
      expect(fix.indexOf("--ignored")).toBeLessThan(remove);
      copyFileSync(join(checkout!, "report.log"), join(root, "report.log"));
      const removeCommand = /git -C '[^']+' worktree remove --force '[^']+'/.exec(fix)?.[0];
      expect(removeCommand).toBeDefined();
      execFileSync("sh", ["-c", removeCommand!]);
      expect(existsSync(checkout!)).toBe(false);
      expect(readFileSync(join(root, "report.log"), "utf8")).toContain("diagnostic");
    } finally {
      cleanupPreserved(repo, checkout ?? recordedCheckout(root));
      rmSync(root, { recursive: true, force: true });
    }
  });

  test("teardown frees the preserved checkout when an earlier assertion fails", async () => {
    const root = mkdtempSync(join(tmpdir(), "delivery-tree-teardown-"));
    const { repo } = repoFixture(root);
    let preserved = "";
    let thrown: unknown;
    try {
      const gitPath = fakeGit(root, `${recordCheckoutOnAdd(root)}if [ "$3" = "worktree" ] && [ "$4" = "list" ]; then echo "fatal: list unavailable" >&2; exit 1; fi`);
      await deliveryTreeCheck(input(repo, "echo keep > kept.txt"), { gitPath });
      throw new Error("simulated early assertion failure");
    } catch (error) {
      thrown = error;
    } finally {
      preserved = recordedCheckout(root);
      cleanupPreserved(repo, preserved);
      rmSync(root, { recursive: true, force: true });
    }
    expect(String(thrown)).toContain("simulated early assertion failure");
    expect(preserved).not.toBe("");
    expect(existsSync(preserved)).toBe(false);
    expect(existsSync(dirname(preserved))).toBe(false);
  });

  test("cancellation after the final command leader exited discloses cancelled and manual cleanup", async () => {
    const root = mkdtempSync(join(tmpdir(), "delivery-tree-leader-exited-"));
    try {
      const { repo } = repoFixture(root);
      commit(repo, "ready.txt", "ready\n");
      const fake = fakeCommandBoundary();
      const controller = new AbortController();
      try {
        const pending = runWithDeliveryCommandBoundary(fake.boundary, () => deliveryTreeCheck(input(repo, "true"), { signal: controller.signal }));
        const early = await Promise.race([fake.started.then(() => null), pending]);
        expect(early).toBeNull();
        fake.child.exitCode = 0;
        controller.abort();
        fake.child.emit("close", 0, null);
        const result = await pending;
        const checkout = fake.checkout();
        expect(result.violations.map((entry) => entry.code)).toEqual(["worktree.delivery.cancelled", "worktree.delivery.cleanup-failed"]);
        const cleanup = result.violations[1]!;
        expect(cleanup.message).toContain("ended after its leader exited");
        expect(cleanup.message).toContain(checkout);
        expect(existsSync(checkout)).toBe(true);
        expect(fake.signals).toEqual([]);
        expect(cleanup.fix).toContain("Inspect and terminate any surviving processes of the final command manually");
        expect(cleanup.fix).toContain("worktree remove --force");
      } finally {
        controller.abort();
        const checkout = fake.checkout();
        if (checkout !== "" && existsSync(checkout)) {
          try { execFileSync("git", ["-C", repo, "worktree", "remove", "--force", checkout]); } catch {}
          rmSync(dirname(checkout), { recursive: true, force: true });
        }
      }
      expect(worktreeCount(repo)).toBe(1);
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  test("cancellation during a failed registration probe discloses cancelled and registration recovery", async () => {
    const root = mkdtempSync(join(tmpdir(), "delivery-tree-cancel-registration-"));
    const { repo } = repoFixture(root);
    let checkout: string | undefined;
    try {
      const marker = join(root, "remove-called");
      commit(repo, "ready.txt", "ready\n");
      const probeStarted = join(root, "probe-started");
      const releaseProbe = join(root, "release-probe");
      const gitPath = fakeGit(root, `${recordCheckoutOnAdd(root)}if [ "$3" = "worktree" ] && [ "$4" = "list" ]; then : > ${JSON.stringify(probeStarted)}; while [ ! -f ${JSON.stringify(releaseProbe)} ]; do sleep 0.01; done; echo "fatal: list unavailable" >&2; exit 1; fi\nif [ "$3" = "worktree" ] && [ "$4" = "remove" ]; then : > ${JSON.stringify(marker)}; exit 1; fi`);
      const controller = new AbortController();
      const pending = deliveryTreeCheck(input(repo, "echo keep > kept.txt"), { gitPath, signal: controller.signal });
      let result: GateResult | undefined;
      try {
        if (!await waitForFile(probeStarted, pending)) {
          const early = await pending;
          expect(early).toBeNull();
        }
        controller.abort();
        writeFileSync(releaseProbe, "");
        result = await pending;
      } finally {
        writeFileSync(releaseProbe, "");
        await pending.catch(() => undefined);
      }
      expect(result?.violations.map((entry) => entry.code)).toEqual(["worktree.delivery.cancelled", "worktree.delivery.cleanup-failed"]);
      const cleanup = result?.violations[1];
      expect(cleanup?.message).toContain("may still be registered");
      checkout = /temporary checkout (\S+) under/.exec(cleanup?.message ?? "")?.[1];
      expect(checkout).toBeDefined();
      expect(existsSync(checkout!)).toBe(true);
      expect(worktreeCount(repo)).toBe(2);
      expect(existsSync(marker)).toBe(false);
      expect(cleanup?.fix).toContain("status --porcelain");
      expect(cleanup?.fix).toContain("worktree list --porcelain");
      expect(cleanup?.fix).toContain("worktree prune");
      expect(cleanup?.fix).toContain("both were preserved");
      forceCleanup(repo, checkout!);
      expect(worktreeCount(repo)).toBe(1);
    } finally {
      cleanupPreserved(repo, checkout ?? recordedCheckout(root));
      rmSync(root, { recursive: true, force: true });
    }
  });

  test("the check's own command artifacts do not fail its cleanup or leak the checkout", async () => {
    const root = mkdtempSync(join(tmpdir(), "delivery-tree-own-artifacts-"));
    try {
      const { repo } = repoFixture(root);
      commit(repo, ".gitignore", "ignored/\n");
      commit(repo, "ready.txt", "ready\n");
      const result = await deliveryTreeCheck(input(repo, "echo scratch > scratch.txt; printf 'built\\n' >> README.md; mkdir -p ignored && echo x > ignored/y; git add -A"));
      expect(result).toEqual({ ok: true, violations: [] });
      expect(worktreeCount(repo)).toBe(1);
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  test("a checkout that was already dirty before the command is preserved, not cleared", async () => {
    const root = mkdtempSync(join(tmpdir(), "delivery-tree-foreign-dirt-"));
    try {
      const { repo } = repoFixture(root);
      commit(repo, "ready.txt", "ready\n");
      const result = await deliveryTreeCheck(input(repo, "true"), { gitPath: fakeGitDirtyingCheckout(root) });
      expect(result.ok).toBe(false);
      expect(result.violations.map((entry) => entry.code)).toEqual(["worktree.delivery.cleanup-failed"]);
      const cleanup = result.violations[0]!;
      expect(cleanup.message).toContain("was preserved because it was already dirty before the final command ran");
      expect(cleanup.message).toContain("foreign.txt");
      const checkout = /temporary checkout (\S+) was preserved/.exec(cleanup.message)?.[1];
      expect(checkout).toBeDefined();
      expect(existsSync(checkout!)).toBe(true);
      expect(git(["-C", checkout!, "status", "--porcelain"])).toContain("foreign.txt");
      expect(worktreeCount(repo)).toBe(2);
      forceCleanup(repo, checkout!);
      expect(worktreeCount(repo)).toBe(1);
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  test("a checkout whose head no surviving ref holds is preserved even though it did not move", async () => {
    const root = mkdtempSync(join(tmpdir(), "delivery-tree-unheld-head-"));
    try {
      const { repo } = repoFixture(root);
      commit(repo, "ready.txt", "ready\n");
      const start = git(["rev-parse", "--abbrev-ref", "HEAD"], repo);
      git(["checkout", "-q", "-b", "orphan-tip"], repo);
      const orphan = commit(repo, "orphan.txt", "orphan\n");
      git(["checkout", "-q", start], repo);
      git(["branch", "-D", "orphan-tip"], repo);
      const result = await deliveryTreeCheck({ repo, head: orphan, testCommand: "true" });
      expect(result.ok).toBe(false);
      expect(result.violations.map((entry) => entry.code)).toEqual(["worktree.delivery.cleanup-failed"]);
      const cleanup = result.violations[0]!;
      expect(cleanup.message).toContain(`it holds commit ${orphan}, which no surviving ref contains`);
      expect(cleanup.fix).toContain(`branch <name> ${orphan}`);
      const checkout = /temporary checkout (\S+) was preserved/.exec(cleanup.message)?.[1];
      expect(checkout).toBeDefined();
      expect(existsSync(checkout!)).toBe(true);
      forceCleanup(repo, checkout!);
      expect(worktreeCount(repo)).toBe(1);
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  test("an unregistered checkout directory is preserved instead of deleted with its temp parent", async () => {
    const root = mkdtempSync(join(tmpdir(), "delivery-tree-unregistered-dir-"));
    try {
      const { repo } = repoFixture(root);
      commit(repo, "ready.txt", "ready\n");
      const result = await deliveryTreeCheck(input(repo, "true"), { gitPath: fakeGitDroppingRegistration(root) });
      expect(result.ok).toBe(false);
      expect(result.violations.map((entry) => entry.code)).toEqual(["worktree.delivery.cleanup-failed"]);
      const cleanup = result.violations[0]!;
      expect(cleanup.message).toContain("exists but Git no longer registers it as a worktree");
      expect(cleanup.fix).toContain("worktree list --porcelain");
      const checkout = /the directory (\S+) under/.exec(cleanup.message)?.[1];
      expect(checkout).toBeDefined();
      expect(existsSync(checkout!)).toBe(true);
      rmSync(dirname(checkout!), { recursive: true, force: true });
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  test("a moved head holding a commit no surviving ref contains is preserved", async () => {
    const root = mkdtempSync(join(tmpdir(), "delivery-tree-moved-unique-"));
    try {
      const { repo } = repoFixture(root);
      commit(repo, "ready.txt", "ready\n");
      const result = await deliveryTreeCheck(input(repo, "git -c user.name=Fixture -c user.email=fixture@example.invalid commit -q --allow-empty -m moved"));
      expect(result.ok).toBe(false);
      expect(result.violations.map((entry) => entry.code)).toEqual(["worktree.delivery.cleanup-failed"]);
      const cleanup = result.violations[0]!;
      expect(cleanup.message).toContain("its head moved from");
      expect(cleanup.message).toContain("no surviving ref contains commit");
      const checkout = /temporary checkout (\S+) was preserved/.exec(cleanup.message)?.[1];
      expect(checkout).toBeDefined();
      const moved = git(["rev-parse", "HEAD"], checkout!);
      expect(cleanup.message).toContain(moved.slice(0, 12));
      expect(existsSync(checkout!)).toBe(true);
      expect(cleanup.fix).toContain(`branch <name> ${moved}`);
      forceCleanup(repo, checkout!);
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  test("a moved head a surviving ref also holds is preserved and names that ref", async () => {
    const root = mkdtempSync(join(tmpdir(), "delivery-tree-moved-held-"));
    try {
      const { repo } = repoFixture(root);
      commit(repo, "ready.txt", "ready\n");
      const result = await deliveryTreeCheck(input(repo, "git -c user.name=Fixture -c user.email=fixture@example.invalid commit -q --allow-empty -m kept && git branch moved-tip"));
      expect(result.ok).toBe(false);
      expect(result.violations.map((entry) => entry.code)).toEqual(["worktree.delivery.cleanup-failed"]);
      const cleanup = result.violations[0]!;
      expect(cleanup.message).toContain("which refs/heads/moved-tip also contains");
      const checkout = /temporary checkout (\S+) was preserved/.exec(cleanup.message)?.[1];
      expect(checkout).toBeDefined();
      expect(existsSync(checkout!)).toBe(true);
      forceCleanup(repo, checkout!);
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  test("a locked temporary checkout is preserved with its unlock step", async () => {
    const root = mkdtempSync(join(tmpdir(), "delivery-tree-locked-"));
    try {
      const { repo } = repoFixture(root);
      commit(repo, "ready.txt", "ready\n");
      const result = await deliveryTreeCheck(input(repo, "git worktree lock ."));
      expect(result.ok).toBe(false);
      expect(result.violations.map((entry) => entry.code)).toEqual(["worktree.delivery.cleanup-failed"]);
      const cleanup = result.violations[0]!;
      expect(cleanup.message).toContain("was preserved because it is locked");
      expect(cleanup.fix).toContain("worktree unlock");
      const checkout = /temporary checkout (\S+) was preserved/.exec(cleanup.message)?.[1];
      expect(checkout).toBeDefined();
      expect(existsSync(checkout!)).toBe(true);
      forceCleanup(repo, checkout!);
      expect(worktreeCount(repo)).toBe(1);
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  test("an unreadable working tree state preserves the checkout and never calls remove", async () => {
    const root = mkdtempSync(join(tmpdir(), "delivery-tree-status-unreadable-"));
    try {
      const { repo } = repoFixture(root);
      commit(repo, "ready.txt", "ready\n");
      const marker = join(root, "remove-called");
      const gitPath = fakeGit(root, `if [ "$3" = "status" ]; then echo "fatal: status unavailable" >&2; exit 1; fi\nif [ "$3" = "worktree" ] && [ "$4" = "remove" ]; then : > ${JSON.stringify(marker)}; exit 1; fi`);
      const result = await deliveryTreeCheck(input(repo, "true"), { gitPath });
      expect(result.ok).toBe(false);
      expect(result.violations.map((entry) => entry.code)).toEqual(["worktree.delivery.cleanup-failed"]);
      const cleanup = result.violations[0]!;
      expect(cleanup.message).toContain("working tree state could not be read");
      const checkout = /temporary checkout (\S+) was preserved/.exec(cleanup.message)?.[1];
      expect(checkout).toBeDefined();
      expect(existsSync(checkout!)).toBe(true);
      expect(existsSync(marker)).toBe(false);
      forceCleanup(repo, checkout!);
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });
});

// see packages/engine/src/domains/workflow/delivery-check.ts (retentionDecision) - one fixture per covered guard:
// the guarded fact is set false, and the decision must move to the guard that the fact protects.
describe("retention decision counterfactuals", () => {
  const clean: CheckoutBaseline = { entries: new Map(), detail: "" };
  const facts = (overrides: Partial<RetentionFacts> = {}): RetentionFacts => ({
    locked: false,
    directoryExists: true,
    root: "/wt",
    checkout: "/wt",
    head: "a".repeat(40),
    currentHead: "a".repeat(40),
    survivor: "refs/heads/main",
    refsDetail: "",
    dirty: [],
    statusDetail: "",
    baseline: clean,
    ...overrides,
  });

  test("delivery-checkout-locked: a locked checkout is retained, unlocking it reaches the clean decision", () => {
    expect(retentionDecision(facts({ locked: true }))).toMatchObject({ kind: "retain", guard: "locked" });
    expect(retentionDecision(facts({ locked: false }))).toEqual({ kind: "clean" });
  });

  test("delivery-checkout-identity: a relocated directory or a moved head is retained, the same root and head is not", () => {
    expect(retentionDecision(facts({ root: "/elsewhere" }))).toMatchObject({ kind: "retain", guard: "root-mismatch" });
    expect(retentionDecision(facts({ root: "/wt" }))).toEqual({ kind: "clean" });
    expect(retentionDecision(facts({ currentHead: "b".repeat(40), survivor: "" }))).toMatchObject({ kind: "retain", guard: "head-moved" });
    expect(retentionDecision(facts({ currentHead: "b".repeat(40), survivor: "refs/heads/main" }))).toMatchObject({ kind: "retain", guard: "head-moved-covered" });
    expect(retentionDecision(facts({ currentHead: "a".repeat(40) }))).toEqual({ kind: "clean" });
  });

  test("delivery-checkout-identity: a failed surviving-ref read after a moved head reports refs-unreadable, not a missing survivor", () => {
    expect(retentionDecision(facts({ currentHead: "b".repeat(40), survivor: "", refsDetail: "git for-each-ref exited 1" }))).toMatchObject({ kind: "retain", guard: "refs-unreadable" });
    expect(retentionDecision(facts({ currentHead: "b".repeat(40), survivor: "", refsDetail: "" }))).toMatchObject({ kind: "retain", guard: "head-moved" });
  });

  test("delivery-checkout-unreachable-commit: a head no surviving ref holds is retained, a held head is not", () => {
    expect(retentionDecision(facts({ survivor: "" }))).toMatchObject({ kind: "retain", guard: "refs-unreachable" });
    expect(retentionDecision(facts({ survivor: "refs/heads/main" }))).toEqual({ kind: "clean" });
  });

  test("delivery-checkout-baseline: a collapsed ignored directory over a baseline child stays foreign", () => {
    const collapsed: CheckoutPath = { path: "cache", kind: "ignored" };
    const factsWithChild = facts({
      dirty: [collapsed],
      baseline: { entries: new Map([["cache/user/x", "ignored"]]), detail: "" },
    });
    expect(retentionDecision(factsWithChild)).toEqual({ kind: "retain", guard: "baseline", foreign: [collapsed], owned: [] });
    expect(retentionDecision(facts({ dirty: [collapsed], baseline: clean }))).toEqual({ kind: "own-artifacts", paths: [collapsed] });
  });

  test("delivery-checkout-baseline: a path the baseline held is foreign and blocks clearing, a run-only path is owned", () => {
    const foreign: CheckoutPath = { path: "foreign.txt", kind: "tracked" };
    const withBaseline = facts({
      dirty: [foreign, { path: "scratch.txt", kind: "untracked" }],
      baseline: { entries: new Map([["foreign.txt", "tracked"]]), detail: "" },
    });
    expect(retentionDecision(withBaseline)).toEqual({ kind: "retain", guard: "baseline", foreign: [foreign], owned: [{ path: "scratch.txt", kind: "untracked" }] });
    expect(retentionDecision(facts({ dirty: [foreign], baseline: clean }))).toEqual({ kind: "own-artifacts", paths: [foreign] });
    expect(retentionDecision(facts({ baseline: { ...clean, detail: "unreadable" } }))).toMatchObject({ kind: "retain", guard: "baseline-unreadable" });
  });
});

// see packages/engine/src/domains/workflow/delivery-check.ts (postCleanReachability) - the destructive operations get
// their own budget, so a slow clean/remove inside it still finishes while the read probes stay short.
describe("delivery cleanup budget", () => {
  const withProbeTimeout = async <T>(ms: string, run: () => Promise<T>): Promise<T> => {
    const previous = process.env.MSTAR_GIT_PROBE_TIMEOUT_MS;
    process.env.MSTAR_GIT_PROBE_TIMEOUT_MS = ms;
    try { return await run(); } finally {
      if (previous === undefined) delete process.env.MSTAR_GIT_PROBE_TIMEOUT_MS;
      else process.env.MSTAR_GIT_PROBE_TIMEOUT_MS = previous;
    }
  };

  test("a removal slower than the read probe but inside the cleanup budget still removes the checkout", async () => {
    const root = mkdtempSync(join(tmpdir(), "delivery-tree-slow-remove-"));
    try {
      const { repo } = repoFixture(root);
      commit(repo, "ready.txt", "ready\n");
      const result = await withProbeTimeout("1500", () => deliveryTreeCheck(
        input(repo, "echo scratch > scratch.txt"),
        { gitPath: fakeGit(root, `if [ "$3" = "worktree" ] && [ "$4" = "remove" ]; then sleep 2; fi`), cleanupTimeoutMs: 8_000 },
      ));
      expect(result).toEqual({ ok: true, violations: [] });
      expect(worktreeCount(repo)).toBe(1);
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  test("exceeding the cleanup budget preserves the checkout and reports cleanup-failed", async () => {
    const root = mkdtempSync(join(tmpdir(), "delivery-tree-cleanup-timeout-"));
    try {
      const { repo } = repoFixture(root);
      commit(repo, "ready.txt", "ready\n");
      const result = await deliveryTreeCheck(
        input(repo, "echo scratch > scratch.txt"),
        { gitPath: fakeGit(root, `if [ "$3" = "worktree" ] && [ "$4" = "remove" ]; then sleep 2; fi`), cleanupTimeoutMs: 200 },
      );
      expect(result.ok).toBe(false);
      expect(result.violations.map((entry) => entry.code)).toEqual(["worktree.delivery.cleanup-failed"]);
      const checkout = /temporary checkout (\S+) (?:was preserved|still exists)/.exec(result.violations[0]!.message)?.[1];
      expect(checkout).toBeDefined();
      expect(existsSync(checkout!)).toBe(true);
      forceCleanup(repo, checkout!);
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  test("an out-of-range cleanup budget refuses before creating a checkout", async () => {
    const root = mkdtempSync(join(tmpdir(), "delivery-tree-cleanup-invalid-"));
    try {
      const { repo } = repoFixture(root);
      const result = await deliveryTreeCheck(input(repo, "true"), { cleanupTimeoutMs: 0 });
      expect(result.violations.map((entry) => entry.code)).toEqual(["worktree.delivery.options-invalid"]);
      expect(worktreeCount(repo)).toBe(1);
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  test("a commit the cleanup leaves unreachable is retained with its checkout", async () => {
    const root = mkdtempSync(join(tmpdir(), "delivery-tree-post-clean-commit-"));
    try {
      const { repo } = repoFixture(root);
      commit(repo, "ready.txt", "ready\n");
      const result = await deliveryTreeCheck(
        input(repo, "echo scratch > scratch.txt"),
        { gitPath: fakeGit(root, `if [ "$3" = "clean" ]; then ( cd "$2" && git -c user.email=fixture@example.invalid -c user.name=fixture commit -q --allow-empty -m hidden ); fi`) },
      );
      expect(result.ok).toBe(false);
      expect(result.violations.map((entry) => entry.code)).toEqual(["worktree.delivery.cleanup-failed"]);
      expect(result.violations[0]!.message).toContain("reachable from no surviving ref");
      const checkout = /temporary checkout (\S+) was preserved/.exec(result.violations[0]!.message)?.[1];
      expect(checkout).toBeDefined();
      expect(existsSync(checkout!)).toBe(true);
      forceCleanup(repo, checkout!);
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });
});

// see packages/engine/src/domains/workflow/delivery-check.ts (postCleanReachability) - a commit the run wrote that no
// ref reaches is retained even when HEAD is back at the recorded head, and dangling commits that predate the run do not
// block cleanup.
describe("post-clean unreachable commits", () => {
  const identity = "-c user.email=fixture@example.invalid -c user.name=fixture";

  test("a commit the run made and reset away retains the checkout", async () => {
    const root = mkdtempSync(join(tmpdir(), "delivery-tree-commit-then-reset-"));
    try {
      const { repo } = repoFixture(root);
      commit(repo, "ready.txt", "ready\n");
      const result = await deliveryTreeCheck(input(repo, `git ${identity} commit --allow-empty -q -m hidden && git reset --hard -q HEAD~1`));
      expect(result.ok).toBe(false);
      expect(result.violations.map((entry) => entry.code)).toEqual(["worktree.delivery.cleanup-failed"]);
      expect(result.violations[0]!.message).toContain("no surviving ref contains them");
      const checkout = /temporary checkout (\S+) was preserved/.exec(result.violations[0]!.message)?.[1];
      expect(checkout).toBeDefined();
      expect(existsSync(checkout!)).toBe(true);
      forceCleanup(repo, checkout!);
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  test("a branch commit the run deleted retains the checkout", async () => {
    const root = mkdtempSync(join(tmpdir(), "delivery-tree-branch-delete-"));
    try {
      const { repo } = repoFixture(root);
      commit(repo, "ready.txt", "ready\n");
      const result = await deliveryTreeCheck(input(repo, `git ${identity} commit --allow-empty -q -m hidden && git branch hidden-tmp && git reset --hard -q HEAD~1 && git branch -D -q hidden-tmp`));
      expect(result.ok).toBe(false);
      expect(result.violations.map((entry) => entry.code)).toEqual(["worktree.delivery.cleanup-failed"]);
      expect(result.violations[0]!.message).toContain("no surviving ref contains them");
      const checkout = /temporary checkout (\S+) was preserved/.exec(result.violations[0]!.message)?.[1];
      expect(checkout).toBeDefined();
      expect(existsSync(checkout!)).toBe(true);
      forceCleanup(repo, checkout!);
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  test("a dangling commit that predates the run is preserved and does not block cleanup", async () => {
    const root = mkdtempSync(join(tmpdir(), "delivery-tree-preexisting-dangling-"));
    try {
      const { repo } = repoFixture(root);
      commit(repo, "ready.txt", "ready\n");
      writeFileSync(join(repo, "dangling.txt"), "dangling\n");
      execFileSync("git", ["add", "-A"], { cwd: repo });
      execFileSync("git", ["-c", "user.email=fixture@example.invalid", "-c", "user.name=fixture", "commit", "-q", "-m", "dangling"], { cwd: repo });
      const dangling = git(["rev-parse", "HEAD"], repo);
      git(["reset", "--hard", "-q", "HEAD~1"], repo);
      const result = await deliveryTreeCheck(input(repo, "echo scratch > scratch.txt"));
      expect(result).toEqual({ ok: true, violations: [] });
      expect(worktreeCount(repo)).toBe(1);
      expect(() => execFileSync("git", ["cat-file", "-e", `${dangling}^{commit}`], { cwd: repo, stdio: "ignore" })).not.toThrow();
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });
});

// see packages/engine/src/domains/workflow/delivery-check.ts (runDeliveryTreeCheck) - the command outcome stays the
// visible failure once its run-owned artifacts are cleared and its checkout removed.
describe("command failure after successful cleanup", () => {
  test("a nonzero testCommand remains worktree.delivery.failed with the checkout removed", async () => {
    const root = mkdtempSync(join(tmpdir(), "delivery-tree-red-command-"));
    try {
      const { repo } = repoFixture(root);
      commit(repo, "ready.txt", "ready\n");
      const result = await deliveryTreeCheck(input(repo, "echo scratch > scratch.txt; echo boom >&2; exit 7"));
      expect(result.ok).toBe(false);
      expect(result.violations.map((entry) => entry.code)).toEqual(["worktree.delivery.failed"]);
      expect(result.violations[0]!.message).toContain("exited 7");
      expect(result.violations[0]!.message).toContain("boom");
      expect(worktreeCount(repo)).toBe(1);
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });
});

// see packages/engine/src/domains/workflow/delivery-check.ts (readHeadReflog) - the checkout's own HEAD reflog is the
// evidence; a sibling worktree's dangling commit is outside this verdict, and an unreadable reflog fails closed.
describe("checkout reflog evidence", () => {
  test("a sibling worktree's dangling commit created during the probe does not retain this clean checkout", async () => {
    const root = mkdtempSync(join(tmpdir(), "delivery-tree-sibling-dangling-"));
    try {
      const { repo } = repoFixture(root);
      commit(repo, "ready.txt", "ready\n");
      const sibling = join(root, "sibling");
      git(["worktree", "add", "--detach", sibling, "HEAD"], repo);
      const command = `cd ${JSON.stringify(sibling)} && git -c user.email=fixture@example.invalid -c user.name=fixture commit --allow-empty -q -m sibling-hidden && git reset --hard -q HEAD~1`;
      const result = await deliveryTreeCheck(input(repo, command));
      expect(result).toEqual({ ok: true, violations: [] });
      expect(worktreeCount(repo)).toBe(2);
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  test("a checkout whose HEAD reflog cannot be read retains with the reflog failure named", async () => {
    const root = mkdtempSync(join(tmpdir(), "delivery-tree-reflog-unreadable-"));
    try {
      const { repo } = repoFixture(root);
      commit(repo, "ready.txt", "ready\n");
      const result = await deliveryTreeCheck(
        input(repo, "true"),
        { gitPath: fakeGit(root, `if [ "$3" = "reflog" ]; then echo "reflog unreadable fixture" >&2; exit 1; fi`) },
      );
      expect(result.ok).toBe(false);
      expect(result.violations.map((entry) => entry.code)).toEqual(["worktree.delivery.cleanup-failed"]);
      expect(result.violations[0]!.message).toContain("HEAD reflog could not be read");
      expect(result.violations[0]!.fix).toContain("reflog show HEAD");
      expect(result.violations[0]!.fix).not.toContain("Keep that commit");
      const checkout = /temporary checkout (\S+) was preserved/.exec(result.violations[0]!.message)?.[1];
      expect(checkout).toBeDefined();
      expect(existsSync(checkout!)).toBe(true);
      forceCleanup(repo, checkout!);
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  test("a run that renames a tracked file is restored on both sides and its checkout is removed", async () => {
    const root = mkdtempSync(join(tmpdir(), "delivery-tree-rename-"));
    try {
      const { repo } = repoFixture(root);
      commit(repo, "ready.txt", "ready\n");
      const result = await deliveryTreeCheck(input(repo, "git mv ready.txt renamed.txt"));
      expect(result).toEqual({ ok: true, violations: [] });
      expect(worktreeCount(repo)).toBe(1);
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  test("a reflog expired or cleared during the run retains with the reflog recovery", async () => {
    const root = mkdtempSync(join(tmpdir(), "delivery-tree-reflog-expired-"));
    try {
      const { repo } = repoFixture(root);
      commit(repo, "ready.txt", "ready\n");
      const result = await deliveryTreeCheck(input(repo, `git -c user.email=fixture@example.invalid -c user.name=fixture commit --allow-empty -q -m hidden && git reset --hard -q HEAD~1 && git reflog expire --expire=now --all`));
      expect(result.ok).toBe(false);
      expect(result.violations.map((entry) => entry.code)).toEqual(["worktree.delivery.cleanup-failed"]);
      expect(result.violations[0]!.message).toContain("HEAD reflog lost commit");
      expect(result.violations[0]!.fix).toContain("reflog show HEAD");
      expect(result.violations[0]!.fix).not.toContain("Keep that commit");
      const checkout = /temporary checkout (\S+) was preserved/.exec(result.violations[0]!.message)?.[1];
      expect(checkout).toBeDefined();
      expect(existsSync(checkout!)).toBe(true);
      forceCleanup(repo, checkout!);
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  test("an unchanged checkout reflog still cleans up", async () => {
    const root = mkdtempSync(join(tmpdir(), "delivery-tree-reflog-unchanged-"));
    try {
      const { repo } = repoFixture(root);
      commit(repo, "ready.txt", "ready\n");
      const result = await deliveryTreeCheck(input(repo, "echo scratch > scratch.txt"));
      expect(result).toEqual({ ok: true, violations: [] });
      expect(worktreeCount(repo)).toBe(1);
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  test("a checkout whose HEAD reflog is disabled retains instead of guessing", async () => {
    const root = mkdtempSync(join(tmpdir(), "delivery-tree-reflog-disabled-"));
    try {
      const { repo } = repoFixture(root);
      commit(repo, "ready.txt", "ready\n");
      execFileSync("git", ["config", "core.logAllRefUpdates", "false"], { cwd: repo });
      const result = await deliveryTreeCheck(input(repo, "true"));
      expect(result.ok).toBe(false);
      expect(result.violations[0]!.message).toContain("HEAD reflog could not be read before the final command ran");
      expect(result.violations[0]!.message).toContain("core.logAllRefUpdates=false");
      expect(result.violations[0]!.fix).toContain("reflog show HEAD");
      expect(result.violations[0]!.fix).not.toContain("Keep that commit");
      const checkout = /temporary checkout (\S+) was preserved/.exec(result.violations[0]!.message)?.[1];
      expect(checkout).toBeDefined();
      expect(existsSync(checkout!)).toBe(true);
      forceCleanup(repo, checkout!);
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });
});
