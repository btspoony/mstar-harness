import { describe, expect, spyOn, test } from "bun:test";
import { execFileSync } from "node:child_process";
import { EventEmitter } from "node:events";
import { chmodSync, copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { deliveryTreeCheck, deliveryTreeCheckWithPlatform, retentionDecision, type CheckoutBaseline, type CheckoutPath, type DeliveryTreeInput, type RetentionFacts } from "../src/domains/workflow/delivery-check.js";
import { runWithDeliveryCommandBoundary, type DeliveryCommandBoundary, type DeliveryCommandSpawn } from "../src/domains/workflow/delivery-command-boundary.js";
import type { GateResult } from "../src/kernel/core.js";

const GIT_IDENTITY = "-c user.email=fixture@example.invalid -c user.name=fixture";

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

// see packages/engine/src/domains/workflow/delivery-check.ts (checkoutRetentionBlocker)
function forceCleanup(repo: string, checkout: string): void {
  const parent = dirname(checkout);
  try {
    try { execFileSync("git", ["-C", repo, "worktree", "unlock", checkout], { stdio: ["ignore", "ignore", "ignore"] }); } catch {}
    execFileSync("git", ["-C", repo, "worktree", "remove", "--force", checkout]);
  } finally {
    // see packages/engine/src/domains/workflow/delivery-check.ts (deliveryTreeCheck)
    rmSync(parent, { recursive: true, force: true });
  }
}

// see packages/engine/src/domains/workflow/delivery-check.ts (deliveryTreeCheck)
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

async function withRepo<T>(
  prefix: string,
  fn: (ctx: { root: string; repo: string; base: string; track: (checkout: string | undefined) => void }) => Promise<T>,
  opts: { ready?: boolean } = { ready: true },
): Promise<T> {
  const root = mkdtempSync(join(tmpdir(), prefix));
  const { repo, base } = repoFixture(root);
  let tracked: string | undefined;
  try {
    if (opts.ready !== false) commit(repo, "ready.txt", "ready\n");
    return await fn({ root, repo, base, track: (checkout) => { tracked = checkout; } });
  } finally {
    cleanupPreserved(repo, tracked ?? recordedCheckout(root));
    rmSync(root, { recursive: true, force: true });
  }
}

function fakeGit(root: string, body: string): string {
  const realGit = execFileSync("sh", ["-c", "command -v git"], { encoding: "utf8" }).trim();
  const wrapper = join(root, "fake-git");
  writeFileSync(wrapper, `#!/bin/sh\nREAL=${JSON.stringify(realGit)}\n${body}\nexec "$REAL" "$@"\n`, { mode: 0o755 });
  chmodSync(wrapper, 0o755);
  return wrapper;
}

// see packages/engine/src/domains/workflow/delivery-check.ts (captureCheckoutBaseline)
function fakeGitAfterAdd(root: string, name: string, body: string): string {
  const realGit = execFileSync("sh", ["-c", "command -v git"], { encoding: "utf8" }).trim();
  const wrapper = join(root, name);
  writeFileSync(wrapper, `#!/bin/sh\nREAL=${JSON.stringify(realGit)}\nrepo="$2"\n"$REAL" "$@"\nstatus=$?\nif [ "$status" = "0" ] && [ "$3" = "worktree" ] && [ "$4" = "add" ]; then\n  target="$6"\n${body}\nfi\nexit $status\n`, { mode: 0o755 });
  chmodSync(wrapper, 0o755);
  return wrapper;
}

function holdAddBody(root: string, ready: string, extra = ""): string {
  return `${recordCheckoutOnAdd(root)}if [ "$3" = "worktree" ] && [ "$4" = "add" ]; then\n  "$REAL" "$@" || exit $?\n${extra}  : > ${JSON.stringify(ready)}\n  while true; do sleep 0.05; done\nfi\n`;
}

function listFailGit(root: string, extra = ""): string {
  return fakeGit(root, `${recordCheckoutOnAdd(root)}if [ "$3" = "worktree" ] && [ "$4" = "list" ]; then echo "fatal: list unavailable" >&2; exit 1; fi\n${extra}`);
}

function extractCheckout(message: string, pattern = /temporary checkout (\S+) (?:was preserved|still exists|under)/): string {
  const checkout = pattern.exec(message)?.[1];
  expect(checkout).toBeDefined();
  return checkout!;
}

function assertPreserved(
  repo: string,
  result: GateResult,
  opts: { codes?: string[]; message?: string | string[]; fix?: string | string[]; notFix?: string; pattern?: RegExp; checkWorktreeCount?: boolean } = {},
): string {
  expect(result.ok).toBe(false);
  expect(result.violations.map((entry) => entry.code)).toEqual(opts.codes ?? ["worktree.delivery.cleanup-failed"]);
  const cleanup = result.violations.find((entry) => entry.code === "worktree.delivery.cleanup-failed") ?? result.violations[0]!;
  for (const text of Array.isArray(opts.message) ? opts.message : opts.message ? [opts.message] : []) {
    expect(cleanup.message).toContain(text);
  }
  for (const text of Array.isArray(opts.fix) ? opts.fix : opts.fix ? [opts.fix] : []) {
    expect(cleanup.fix).toContain(text);
  }
  if (opts.notFix !== undefined) expect(cleanup.fix).not.toContain(opts.notFix);
  const checkout = extractCheckout(cleanup.message, opts.pattern);
  expect(existsSync(checkout)).toBe(true);
  if (opts.checkWorktreeCount) {
    forceCleanup(repo, checkout);
    expect(worktreeCount(repo)).toBe(1);
  }
  return checkout;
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
      // shortcut: 5ms poll; upgrade: a readiness event emitted by the delivery check.
      const { promise, resolve } = Promise.withResolvers<void>();
      setTimeout(resolve, 5);
      await promise;
    }
    return true;
  })();
}

async function withNoSignalKill<T>(fn: (signaled: () => unknown[]) => Promise<T>): Promise<T> {
  const originalKill = process.kill;
  const kill = spyOn(process, "kill").mockImplementation(((pid: number, signal?: NodeJS.Signals | number) => {
    if (signal === 0) return originalKill(pid, signal);
    return true;
  }) as typeof process.kill);
  try {
    return await fn(() => kill.mock.calls.filter(([, signal]) => signal !== 0));
  } finally {
    kill.mockRestore();
  }
}

describe("deliveryTreeCheck", () => {
  test("a red intermediate commit does not block a green final PR tree", async () => {
    await withRepo("delivery-tree-final-only-", async ({ root, repo }) => {
      commit(repo, "status.txt", "red\n");
      const head = commit(repo, "status.txt", "green\n");
      const log = join(root, "checked.log");
      const result = await deliveryTreeCheck(input(repo, `test "$(cat status.txt)" = green && git rev-parse HEAD > ${JSON.stringify(log)}`));
      expect(result).toEqual({ ok: true, violations: [] });
      expect(readFileSync(log, "utf8").trim()).toBe(head);
      expect(worktreeCount(repo)).toBe(1);
    }, { ready: false });
  });

  test("the final head runs one install/build/scoped-test command in a detached checkout", async () => {
    await withRepo("delivery-tree-command-", async ({ repo }) => {
      const result = await deliveryTreeCheck(input(repo, "test -z \"$(git branch --show-current)\" && test -f ready.txt"));
      expect(result.ok).toBe(true);
      expect(worktreeCount(repo)).toBe(1);
    });
  });

  test("a normal close does not signal a recycled process group", async () => {
    await withRepo("delivery-tree-close-", async ({ repo }) => {
      await withNoSignalKill(async (signaled) => {
        expect(await deliveryTreeCheck(input(repo, "true"))).toEqual({ ok: true, violations: [] });
        expect(signaled()).toEqual([]);
      });
      expect(worktreeCount(repo)).toBe(1);
    });
  });

  test.skipIf(process.platform === "win32").each([
    ["a live background child fails closed and preserves the checkout", "nohup sleep 2 >/dev/null 2>&1 & echo $! > bg.pid", undefined, ["worktree.delivery.cleanup-failed"]],
    ["a failing command with a live background child preserves the checkout without signaling it", "nohup sleep 2 >/dev/null 2>&1 & echo $! > bg.pid; exit 1", undefined, ["worktree.delivery.failed", "worktree.delivery.cleanup-failed"]],
    ["a timed-out command whose leader exited never signals the group and preserves the checkout", "nohup sleep 2 & echo $! > bg.pid; exit 0", { timeoutMs: 200 }, ["worktree.delivery.timeout", "worktree.delivery.cleanup-failed"]],
  ] as const)("%s", async (_title, cmd, opts, codes) => {
    await withRepo("delivery-tree-bg-", async ({ repo, track }) => {
      let pid: number | undefined;
      try {
        await withNoSignalKill(async (signaled) => {
          const result = await deliveryTreeCheck(input(repo, cmd), opts);
          const signals = signaled();
          const checkout = assertPreserved(repo, result, { codes: [...codes] });
          track(checkout);
          pid = Number(readFileSync(join(checkout, "bg.pid"), "utf8").trim());
          expect(() => process.kill(pid!, 0)).not.toThrow();
          expect(signals).toEqual([]);
        });
      } finally {
        if (pid !== undefined && Number.isInteger(pid) && pid > 0) {
          try { process.kill(pid, "SIGKILL"); } catch {}
        }
      }
    });
  }, { timeout: 30_000 });

  test("a red final tree names the head, command and recovery", async () => {
    await withRepo("delivery-tree-red-", async ({ repo }) => {
      const head = commit(repo, "status.txt", "red\n");
      const result = await deliveryTreeCheck(input(repo, "test -f missing.txt"));
      expect(result.ok).toBe(false);
      expect(result.violations.map((entry) => entry.code)).toEqual(["worktree.delivery.failed"]);
      expect(result.violations[0]?.message).toContain(head.slice(0, 12));
      expect(result.violations[0]?.message).toContain("testCommand");
      expect(result.violations[0]?.fix).toContain("intermediate commits do not block");
      expect(worktreeCount(repo)).toBe(1);
    }, { ready: false });
  });

  test("a command timeout is bounded and cleans up", async () => {
    await withRepo("delivery-tree-timeout-", async ({ repo }) => {
      const started = Date.now();
      const result = await deliveryTreeCheck(input(repo, "sleep 2"), { timeoutMs: 200 });
      expect(Date.now() - started).toBeLessThan(5_000);
      expect(result.violations.map((entry) => entry.code)).toEqual(["worktree.delivery.timeout"]);
      expect(worktreeCount(repo)).toBe(1);
    });
  });

  test("cancellation stops the final command and cleans up", async () => {
    await withRepo("delivery-tree-cancel-", async ({ root, repo }) => {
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
        expect((await pending).violations.map((entry) => entry.code)).toEqual(["worktree.delivery.cancelled"]);
        expect(worktreeCount(repo)).toBe(1);
      } finally {
        controller.abort();
      }
    });
  }, { timeout: 30_000 });

  test("invalid checkout, head, command and options refuse before running", async () => {
    await withRepo("delivery-tree-invalid-", async ({ repo }) => {
      const cases: Array<[DeliveryTreeInput, { timeoutMs?: number } | undefined, string]> = [
        [{ repo: "relative", head: "HEAD", testCommand: "true" }, undefined, "worktree.delivery.repo-invalid"],
        [{ repo, head: "missing", testCommand: "true" }, undefined, "worktree.delivery.head-invalid"],
        [input(repo, ""), undefined, "worktree.delivery.test-command-invalid"],
        [input(repo, "  "), undefined, "worktree.delivery.test-command-invalid"],
        [input(repo, "true"), { timeoutMs: 0 }, "worktree.delivery.options-invalid"],
      ];
      for (const [entry, opts, code] of cases) {
        expect((await deliveryTreeCheck(entry, opts)).violations[0]?.code).toBe(code);
      }
      expect(worktreeCount(repo)).toBe(1);
    });
  });

  test("a pre-aborted signal starts no command", async () => {
    await withRepo("delivery-tree-preabort-", async ({ root, repo }) => {
      const marker = join(root, "ran");
      const controller = new AbortController();
      controller.abort();
      const result = await deliveryTreeCheck(input(repo, `touch ${JSON.stringify(marker)}`), { signal: controller.signal });
      expect(result.violations[0]?.code).toBe("worktree.delivery.cancelled");
      expect(existsSync(marker)).toBe(false);
    });
  });

  test("Windows final-tree checks are unsupported before creating a checkout", async () => {
    await withRepo("delivery-tree-win-unsupported-", async ({ repo }) => {
      const result = await deliveryTreeCheckWithPlatform(input(repo, "true"), {}, "win32");
      expect(result.violations.map((entry) => entry.code)).toEqual(["worktree.delivery.platform-unsupported"]);
      expect(result.violations[0]?.fix).toContain("POSIX");
      expect(worktreeCount(repo)).toBe(1);
    });
  });

  test("a repository path with a trailing space is not trimmed", async () => {
    await withRepo("delivery-tree-space-", async ({ repo }) => {
      const spaced = `${repo} `;
      renameSync(repo, spaced);
      expect(await deliveryTreeCheck(input(spaced, "true "))).toEqual({ ok: true, violations: [] });
    }, { ready: false });
  });

  test("empty or incomplete local-env discovery is env-unresolved", async () => {
    await withRepo("delivery-tree-env-discovery-", async ({ root, repo }) => {
      const empty = fakeGit(root, `if [ "$1" = "rev-parse" ] && [ "$2" = "--local-env-vars" ]; then exit 0; fi`);
      expect((await deliveryTreeCheck(input(repo, "true"), { gitPath: empty })).violations[0]?.code).toBe("worktree.delivery.env-unresolved");
      const partial = fakeGit(root, `if [ "$1" = "rev-parse" ] && [ "$2" = "--local-env-vars" ]; then printf 'GIT_DIR\\n'; exit 0; fi`);
      expect((await deliveryTreeCheck(input(repo, "true"), { gitPath: partial })).violations[0]?.code).toBe("worktree.delivery.env-unresolved");
    }, { ready: false });
  });

  test("a failed worktree remove preserves the checkout and reports disk-consistent recovery", async () => {
    await withRepo("delivery-tree-remove-preserve-", async ({ root, repo, track }) => {
      const gitPath = fakeGit(root, `if [ "$3" = "worktree" ] && [ "$4" = "remove" ]; then echo "fatal: remove denied" >&2; exit 1; fi`);
      const checkout = assertPreserved(repo, await deliveryTreeCheck(input(repo, "true"), { gitPath }), {
        message: "still exists",
        fix: ["worktree unlock", "were preserved"],
      });
      track(checkout);
      expect(existsSync(dirname(checkout))).toBe(true);
    });
  });

  test("a timeout with a failed cleanup discloses timeout and cleanup-failed", async () => {
    await withRepo("delivery-tree-timeout-cleanup-", async ({ root, repo }) => {
      const gitPath = fakeGit(root, `if [ "$3" = "worktree" ] && [ "$4" = "remove" ]; then echo "fatal: remove denied" >&2; exit 1; fi`);
      const result = await deliveryTreeCheck(input(repo, "sleep 2"), { gitPath, timeoutMs: 200 });
      expect(result.violations.map((entry) => entry.code)).toEqual(["worktree.delivery.timeout", "worktree.delivery.cleanup-failed"]);
    });
  });

  test.each([
    ["cancellation during cleanup adds cancelled without losing the command outcome", `sleep 0.5`, ["worktree.delivery.failed", "worktree.delivery.cancelled"]],
    ["a remove failure during cancellation keeps cancelled and cleanup-failed", `sleep 0.5; echo "fatal: remove denied" >&2; exit 1`, ["worktree.delivery.failed", "worktree.delivery.cancelled", "worktree.delivery.cleanup-failed"]],
  ] as const)("%s", async (_title, removeBody, codes) => {
    await withRepo("delivery-tree-cancel-cleanup-", async ({ root, repo }) => {
      const cleanupStarted = join(root, "cleanup-started");
      const gitPath = fakeGit(root, `if [ "$3" = "worktree" ] && [ "$4" = "list" ]; then : > ${JSON.stringify(cleanupStarted)}; fi\nif [ "$3" = "worktree" ] && [ "$4" = "remove" ]; then ${removeBody}; fi`);
      const controller = new AbortController();
      const watcher = setInterval(() => {
        if (existsSync(cleanupStarted)) controller.abort();
      }, 20);
      try {
        const result = await deliveryTreeCheck(input(repo, "exit 1"), { gitPath, signal: controller.signal });
        expect(result.violations.map((entry) => entry.code)).toEqual([...codes]);
      } finally {
        clearInterval(watcher);
      }
    });
  }, { timeout: 30_000 });

  test("a failed worktree remove reports cleanup-failed even when the directory is gone", async () => {
    await withRepo("delivery-tree-cleanup-registration-", async ({ root, repo }) => {
      const gitPath = fakeGit(root, `if [ "$3" = "worktree" ] && [ "$4" = "remove" ]; then "$REAL" "$@"; echo "fatal: registration remained" >&2; exit 1; fi`);
      const result = await deliveryTreeCheck(input(repo, "true"), { gitPath });
      expect(result.ok).toBe(false);
      expect(result.violations.map((entry) => entry.code)).toEqual(["worktree.delivery.cleanup-failed"]);
      expect(result.violations[0]?.message).toContain("registration remained");
      expect(result.violations[0]?.fix).toContain("worktree remove --force");
      expect(result.violations[0]?.fix).toContain("worktree prune");
    });
  });

  test("an unregistered failed add keeps checkout-failed and never calls remove", async () => {
    await withRepo("delivery-tree-add-failure-", async ({ root, repo }) => {
      const marker = join(root, "remove-called");
      const gitPath = fakeGit(root, `if [ "$3" = "worktree" ] && [ "$4" = "add" ]; then echo "fatal: add rejected" >&2; exit 1; fi\nif [ "$3" = "worktree" ] && [ "$4" = "remove" ]; then : > ${JSON.stringify(marker)}; exit 1; fi`);
      const result = await deliveryTreeCheck(input(repo, "true"), { gitPath });
      expect(result.violations.map((entry) => entry.code)).toEqual(["worktree.delivery.checkout-failed"]);
      expect(result.violations[0]?.message).toContain("add rejected");
      expect(existsSync(marker)).toBe(false);
      expect(worktreeCount(repo)).toBe(1);
    });
  });

  test("an unregistered cancelled add keeps cancelled and never calls remove", async () => {
    await withRepo("delivery-tree-add-cancel-", async ({ root, repo }) => {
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
    });
  });

  test("a registered clean checkout from a cancelled add is removed after baseline capture", async () => {
    await withRepo("delivery-tree-add-cancel-clean-", async ({ root, repo }) => {
      const ready = join(root, "add-started");
      const controller = new AbortController();
      const pending = deliveryTreeCheck(input(repo, "true"), { gitPath: fakeGit(root, holdAddBody(root, ready)), signal: controller.signal });
      expect(await waitForFile(ready, pending)).toBe(true);
      controller.abort();
      expect((await pending).violations.map((entry) => entry.code)).toEqual(["worktree.delivery.cancelled"]);
      const checkout = recordedCheckout(root);
      expect(checkout).not.toBe("");
      expect(existsSync(checkout)).toBe(false);
      expect(worktreeCount(repo)).toBe(1);
    });
  }, { timeout: 30_000 });

  test("a cancelled add with disabled reflog names the pre-command moment", async () => {
    await withRepo("delivery-tree-add-cancel-reflog-", async ({ root, repo }) => {
      execFileSync("git", ["config", "core.logAllRefUpdates", "false"], { cwd: repo });
      const ready = join(root, "add-started");
      const controller = new AbortController();
      const pending = deliveryTreeCheck(input(repo, "true"), { gitPath: fakeGit(root, holdAddBody(root, ready)), signal: controller.signal });
      expect(await waitForFile(ready, pending)).toBe(true);
      controller.abort();
      const result = await pending;
      expect(result.violations.map((entry) => entry.code)).toEqual(["worktree.delivery.cancelled", "worktree.delivery.cleanup-failed"]);
      expect(result.violations[1]!.message).toContain("HEAD reflog could not be read before any command ran");
      expect(result.violations[1]!.message).not.toContain("before the final command ran");
      const checkout = recordedCheckout(root);
      expect(checkout).not.toBe("");
      expect(existsSync(checkout)).toBe(true);
      expect(worktreeCount(repo)).toBe(2);
    });
  }, { timeout: 30_000 });

  test("a dirty checkout from a cancelled add is retained by the baseline guard", async () => {
    await withRepo("delivery-tree-add-cancel-dirty-", async ({ root, repo }) => {
      const ready = join(root, "add-started");
      const controller = new AbortController();
      const pending = deliveryTreeCheck(
        input(repo, "true"),
        { gitPath: fakeGit(root, holdAddBody(root, ready, `  printf 'foreign\\n' > "$6/foreign.txt"\n`)), signal: controller.signal },
      );
      expect(await waitForFile(ready, pending)).toBe(true);
      controller.abort();
      const result = await pending;
      expect(result.violations.map((entry) => entry.code)).toEqual(["worktree.delivery.cancelled", "worktree.delivery.cleanup-failed"]);
      expect(result.violations[1]!.message).toContain("was preserved because it was already dirty before any command ran");
      expect(result.violations[1]!.message).toContain("foreign.txt");
      const checkout = recordedCheckout(root);
      expect(checkout).not.toBe("");
      expect(existsSync(checkout)).toBe(true);
      expect(git(["-C", checkout, "status", "--porcelain"])).toContain("foreign.txt");
      expect(worktreeCount(repo)).toBe(2);
    });
  }, { timeout: 30_000 });

  test("a failed registration probe returns cleanup-failed with manual recovery", async () => {
    await withRepo("delivery-tree-list-failure-", async ({ root, repo, track }) => {
      const marker = join(root, "remove-called");
      const gitPath = listFailGit(root, `if [ "$3" = "worktree" ] && [ "$4" = "remove" ]; then : > ${JSON.stringify(marker)}; exit 1; fi`);
      const result = await deliveryTreeCheck(input(repo, "echo keep > kept.txt"), { gitPath });
      const checkout = assertPreserved(repo, result, {
        message: "cannot determine whether temporary checkout",
        fix: ["worktree list --porcelain", "worktree prune", "both were preserved"],
      });
      track(checkout);
      const cleanup = result.violations[0]!;
      expect(readFileSync(join(checkout, "kept.txt"), "utf8")).toContain("keep");
      expect(worktreeCount(repo)).toBe(2);
      expect(existsSync(marker)).toBe(false);
      // see packages/engine/src/domains/workflow/delivery-check.ts (deliveryTreeCheck)
      const inspectStatus = cleanup.fix.indexOf("status --porcelain");
      const inspectCommits = cleanup.fix.indexOf("HEAD --not --branches --tags --remotes");
      const durableRef = cleanup.fix.indexOf("switch -c <name>");
      const preserveWorktree = cleanup.fix.indexOf("preserves commits only");
      const remove = cleanup.fix.indexOf("worktree remove --force");
      for (const pos of [inspectStatus, inspectCommits, durableRef, preserveWorktree]) {
        expect(pos).toBeGreaterThanOrEqual(0);
        expect(pos).toBeLessThan(remove);
      }
      expect(durableRef).toBeLessThan(cleanup.fix.indexOf("add -A"));
      expect(cleanup.fix.indexOf("add -A")).toBeLessThan(cleanup.fix.indexOf("commit -m '<message>'"));
      const status = /git -C '[^']+' status --porcelain/.exec(cleanup.fix)?.[0];
      expect(status).toBeDefined();
      expect(execFileSync("sh", ["-c", status!], { encoding: "utf8" })).toContain("kept.txt");
      forceCleanup(repo, checkout);
      expect(worktreeCount(repo)).toBe(1);
    });
  }, { timeout: 30_000 });

  test("the emitted commit inspection finds a commit held only by the preserved checkout", async () => {
    await withRepo("delivery-tree-detached-commit-", async ({ root, repo, track }) => {
      const result = await deliveryTreeCheck(input(repo, "echo unique > unique.txt && git add unique.txt && git commit -q -m unique"), { gitPath: listFailGit(root) });
      const checkout = assertPreserved(repo, result);
      track(checkout);
      // see packages/engine/src/domains/workflow/delivery-check.ts (deliveryTreeCheck)
      const inspect = /git -C '[^']+' log --oneline HEAD --not --branches --tags --remotes/.exec(result.violations[0]!.fix)?.[0];
      expect(inspect).toBeDefined();
      expect(execFileSync("sh", ["-c", inspect!], { encoding: "utf8" })).toContain("unique");
      expect(git(["-C", checkout, "log", "--oneline", "HEAD", "--not", "--all"])).toBe("");
    }, { ready: false });
  });

  test("the emitted recovery keeps untracked work on a durable branch after checkout removal", async () => {
    const branch = "preserved-work";
    await withRepo("delivery-tree-preserve-branch-", async ({ root, repo, track }) => {
      try {
        const result = await deliveryTreeCheck(input(repo, "echo keep > kept.txt"), { gitPath: listFailGit(root) });
        const checkout = assertPreserved(repo, result);
        track(checkout);
        const fix = result.violations[0]!.fix;
        // see packages/engine/src/domains/workflow/delivery-check.ts (deliveryTreeCheck)
        const switchToBranch = /git -C '[^']+' switch -c <name>/.exec(fix)?.[0];
        const stage = /git -C '[^']+' add -A/.exec(fix)?.[0];
        const commitWork = /git -C '[^']+' commit -m '<message>'/.exec(fix)?.[0];
        const remove = /git -C '[^']+' worktree remove --force '[^']+'/.exec(fix)?.[0];
        for (const cmd of [switchToBranch, stage, commitWork, remove]) expect(cmd).toBeDefined();
        const quiet = { stdio: "pipe" as const };
        execFileSync("sh", ["-c", switchToBranch!.replace("<name>", branch)], quiet);
        execFileSync("sh", ["-c", stage!], quiet);
        execFileSync("sh", ["-c", commitWork!.replace("<message>", "preserve kept.txt")], quiet);
        expect(git(["-C", repo, "show", `${branch}:kept.txt`])).toContain("keep");
        execFileSync("sh", ["-c", remove!]);
        expect(existsSync(checkout)).toBe(false);
        expect(git(["-C", repo, "log", "--oneline", branch])).toContain("preserve kept.txt");
        expect(git(["-C", repo, "show", `${branch}:kept.txt`])).toContain("keep");
      } finally {
        try { git(["-C", repo, "branch", "-D", branch]); } catch {}
      }
    }, { ready: false });
  });

  test("the emitted recovery discloses ignored-only output and preserves it before force removal", async () => {
    await withRepo("delivery-tree-ignored-artifact-", async ({ root, repo, track }) => {
      commit(repo, ".gitignore", "*.log\n");
      commit(repo, "ready.txt", "ready\n");
      const result = await deliveryTreeCheck(input(repo, "echo diagnostic > report.log"), { gitPath: listFailGit(root) });
      const checkout = assertPreserved(repo, result);
      track(checkout);
      const fix = result.violations[0]!.fix;
      // see packages/engine/src/domains/workflow/delivery-check.ts (deliveryTreeCheck)
      expect(git(["-C", checkout, "status", "--porcelain"])).toBe("");
      const inspect = /git -C '[^']+' status --porcelain --ignored/.exec(fix)?.[0];
      expect(inspect).toBeDefined();
      expect(execFileSync("sh", ["-c", inspect!], { encoding: "utf8" })).toContain("report.log");
      const copyOut = fix.indexOf("copy any needed ignored");
      const remove = fix.indexOf("worktree remove --force");
      expect(copyOut).toBeGreaterThanOrEqual(0);
      expect(copyOut).toBeLessThan(remove);
      expect(fix.indexOf("--ignored")).toBeLessThan(remove);
      copyFileSync(join(checkout, "report.log"), join(root, "report.log"));
      const removeCommand = /git -C '[^']+' worktree remove --force '[^']+'/.exec(fix)?.[0];
      expect(removeCommand).toBeDefined();
      execFileSync("sh", ["-c", removeCommand!]);
      expect(existsSync(checkout)).toBe(false);
      expect(readFileSync(join(root, "report.log"), "utf8")).toContain("diagnostic");
    }, { ready: false });
  });

  test("teardown frees the preserved checkout when an earlier assertion fails", async () => {
    const root = mkdtempSync(join(tmpdir(), "delivery-tree-teardown-"));
    const { repo } = repoFixture(root);
    let preserved = "";
    let thrown: unknown;
    try {
      await deliveryTreeCheck(input(repo, "echo keep > kept.txt"), { gitPath: listFailGit(root) });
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
    await withRepo("delivery-tree-leader-exited-", async ({ repo, track }) => {
      const fake = fakeCommandBoundary();
      const controller = new AbortController();
      try {
        const pending = runWithDeliveryCommandBoundary(fake.boundary, () => deliveryTreeCheck(input(repo, "true"), { signal: controller.signal }));
        expect(await Promise.race([fake.started.then(() => null), pending])).toBeNull();
        fake.child.exitCode = 0;
        controller.abort();
        fake.child.emit("close", 0, null);
        const result = await pending;
        const checkout = fake.checkout();
        track(checkout);
        expect(result.violations.map((entry) => entry.code)).toEqual(["worktree.delivery.cancelled", "worktree.delivery.cleanup-failed"]);
        const cleanup = result.violations[1]!;
        expect(cleanup.message).toContain("ended after its leader exited");
        expect(cleanup.message).toContain(checkout);
        expect(existsSync(checkout)).toBe(true);
        expect(fake.signals).toEqual([]);
        expect(cleanup.fix).toContain("Inspect and terminate any surviving processes of the final command manually");
        expect(cleanup.fix).toContain("worktree remove --force");
        forceCleanup(repo, checkout);
      } finally {
        controller.abort();
      }
      expect(worktreeCount(repo)).toBe(1);
    });
  });

  test("cancellation during a failed registration probe discloses cancelled and registration recovery", async () => {
    await withRepo("delivery-tree-cancel-registration-", async ({ root, repo, track }) => {
      const marker = join(root, "remove-called");
      const probeStarted = join(root, "probe-started");
      const releaseProbe = join(root, "release-probe");
      const gitPath = fakeGit(root, `${recordCheckoutOnAdd(root)}if [ "$3" = "worktree" ] && [ "$4" = "list" ]; then : > ${JSON.stringify(probeStarted)}; while [ ! -f ${JSON.stringify(releaseProbe)} ]; do sleep 0.01; done; echo "fatal: list unavailable" >&2; exit 1; fi\nif [ "$3" = "worktree" ] && [ "$4" = "remove" ]; then : > ${JSON.stringify(marker)}; exit 1; fi`);
      const controller = new AbortController();
      const pending = deliveryTreeCheck(input(repo, "echo keep > kept.txt"), { gitPath, signal: controller.signal });
      let result: GateResult;
      try {
        if (!await waitForFile(probeStarted, pending)) expect(await pending).toBeNull();
        controller.abort();
        writeFileSync(releaseProbe, "");
        result = await pending;
      } finally {
        writeFileSync(releaseProbe, "");
        await pending.catch(() => undefined);
      }
      const checkout = assertPreserved(repo, result, {
        codes: ["worktree.delivery.cancelled", "worktree.delivery.cleanup-failed"],
        message: "may still be registered",
        fix: ["status --porcelain", "worktree list --porcelain", "worktree prune", "both were preserved"],
      });
      track(checkout);
      expect(worktreeCount(repo)).toBe(2);
      expect(existsSync(marker)).toBe(false);
      forceCleanup(repo, checkout);
      expect(worktreeCount(repo)).toBe(1);
    });
  }, { timeout: 30_000 });

  test("the check's own command artifacts do not fail its cleanup or leak the checkout", async () => {
    await withRepo("delivery-tree-own-artifacts-", async ({ repo }) => {
      commit(repo, ".gitignore", "ignored/\n");
      commit(repo, "ready.txt", "ready\n");
      const result = await deliveryTreeCheck(input(repo, "echo scratch > scratch.txt; printf 'built\\n' >> README.md; mkdir -p ignored && echo x > ignored/y; git add -A"));
      expect(result).toEqual({ ok: true, violations: [] });
      expect(worktreeCount(repo)).toBe(1);
    }, { ready: false });
  });

  test("a checkout that was already dirty before the command is preserved, not cleared", async () => {
    await withRepo("delivery-tree-foreign-dirt-", async ({ root, repo, track }) => {
      const gitPath = fakeGitAfterAdd(root, "fake-git-foreign-dirt", `  printf 'foreign\\n' > "$target/foreign.txt"`);
      const checkout = assertPreserved(repo, await deliveryTreeCheck(input(repo, "true"), { gitPath }), {
        message: ["was preserved because it was already dirty before the final command ran", "foreign.txt"],
      });
      track(checkout);
      expect(git(["-C", checkout, "status", "--porcelain"])).toContain("foreign.txt");
      expect(worktreeCount(repo)).toBe(2);
      forceCleanup(repo, checkout);
      expect(worktreeCount(repo)).toBe(1);
    });
  });

  test("a checkout whose head no surviving ref holds is preserved even though it did not move", async () => {
    await withRepo("delivery-tree-unheld-head-", async ({ repo, track }) => {
      const start = git(["rev-parse", "--abbrev-ref", "HEAD"], repo);
      git(["checkout", "-q", "-b", "orphan-tip"], repo);
      const orphan = commit(repo, "orphan.txt", "orphan\n");
      git(["checkout", "-q", start], repo);
      git(["branch", "-D", "orphan-tip"], repo);
      const checkout = assertPreserved(repo, await deliveryTreeCheck({ repo, head: orphan, testCommand: "true" }), {
        message: `it holds commit ${orphan}, which no surviving ref contains`,
        fix: `branch <name> ${orphan}`,
        checkWorktreeCount: true,
      });
      track(checkout);
    });
  });

  test("an unregistered checkout directory is preserved instead of deleted with its temp parent", async () => {
    await withRepo("delivery-tree-unregistered-dir-", async ({ root, repo, track }) => {
      const gitPath = fakeGitAfterAdd(root, "fake-git-unregistered", `  rm -rf "$repo/.git/worktrees/$(ls "$repo/.git/worktrees" | head -1)"`);
      const checkout = assertPreserved(repo, await deliveryTreeCheck(input(repo, "true"), { gitPath }), {
        message: "exists but Git no longer registers it as a worktree",
        fix: "worktree list --porcelain",
        pattern: /the directory (\S+) under/,
      });
      track(checkout);
      rmSync(dirname(checkout), { recursive: true, force: true });
    });
  });

  test("a moved head holding a commit no surviving ref contains is preserved", async () => {
    await withRepo("delivery-tree-moved-unique-", async ({ repo, track }) => {
      const result = await deliveryTreeCheck(input(repo, "git -c user.name=Fixture -c user.email=fixture@example.invalid commit -q --allow-empty -m moved"));
      const checkout = assertPreserved(repo, result, { message: ["its head moved from", "no surviving ref contains commit"] });
      track(checkout);
      const moved = git(["rev-parse", "HEAD"], checkout);
      expect(result.violations[0]!.message).toContain(moved.slice(0, 12));
      expect(result.violations[0]!.fix).toContain(`branch <name> ${moved}`);
      forceCleanup(repo, checkout);
    });
  });

  test("a moved head a surviving ref also holds is preserved and names that ref", async () => {
    await withRepo("delivery-tree-moved-held-", async ({ repo, track }) => {
      const result = await deliveryTreeCheck(input(repo, "git -c user.name=Fixture -c user.email=fixture@example.invalid commit -q --allow-empty -m kept && git branch moved-tip"));
      const checkout = assertPreserved(repo, result, { message: "which refs/heads/moved-tip also contains" });
      track(checkout);
      forceCleanup(repo, checkout);
    });
  });

  test("a locked temporary checkout is preserved with its unlock step", async () => {
    await withRepo("delivery-tree-locked-", async ({ repo, track }) => {
      const checkout = assertPreserved(repo, await deliveryTreeCheck(input(repo, "git worktree lock .")), {
        message: "was preserved because it is locked",
        fix: "worktree unlock",
        checkWorktreeCount: true,
      });
      track(checkout);
    });
  });

  test("an unreadable working tree state preserves the checkout and never calls remove", async () => {
    await withRepo("delivery-tree-status-unreadable-", async ({ root, repo, track }) => {
      const marker = join(root, "remove-called");
      const gitPath = fakeGit(root, `if [ "$3" = "status" ]; then echo "fatal: status unavailable" >&2; exit 1; fi\nif [ "$3" = "worktree" ] && [ "$4" = "remove" ]; then : > ${JSON.stringify(marker)}; exit 1; fi`);
      const checkout = assertPreserved(repo, await deliveryTreeCheck(input(repo, "true"), { gitPath }), {
        message: "working tree state could not be read",
      });
      track(checkout);
      expect(existsSync(marker)).toBe(false);
      forceCleanup(repo, checkout);
    });
  }, { timeout: 30_000 });
});

// see packages/engine/src/domains/workflow/delivery-check.ts (retentionDecision)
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

  test.each([
    ["delivery-checkout-locked", { locked: true }, { kind: "retain", guard: "locked" }, { locked: false }],
    ["delivery-checkout-identity (relocated)", { root: "/elsewhere" }, { kind: "retain", guard: "root-mismatch" }, { root: "/wt" }],
    ["delivery-checkout-identity (moved, unheld)", { currentHead: "b".repeat(40), survivor: "" }, { kind: "retain", guard: "head-moved" }, { currentHead: "a".repeat(40) }],
    ["delivery-checkout-identity (moved, covered)", { currentHead: "b".repeat(40), survivor: "refs/heads/main" }, { kind: "retain", guard: "head-moved-covered" }, { currentHead: "a".repeat(40) }],
    ["delivery-checkout-identity (refs-unreadable)", { currentHead: "b".repeat(40), survivor: "", refsDetail: "git for-each-ref exited 1" }, { kind: "retain", guard: "refs-unreadable" }, { currentHead: "a".repeat(40), refsDetail: "" }],
    ["delivery-checkout-unreachable-commit", { survivor: "" }, { kind: "retain", guard: "refs-unreachable" }, { survivor: "refs/heads/main" }],
  ] as const)("%s: retains on guarded fact failure and cleans when restored", (_label, bad, retained, good) => {
    expect(retentionDecision(facts(bad))).toMatchObject(retained);
    expect(retentionDecision(facts(good))).toEqual({ kind: "clean" });
  });

  test("delivery-checkout-baseline: collapsed ignored dir and foreign baseline entries block clearing", () => {
    const collapsed: CheckoutPath = { path: "cache", kind: "ignored" };
    const foreign: CheckoutPath = { path: "foreign.txt", kind: "tracked" };
    expect(retentionDecision(facts({ dirty: [collapsed], baseline: { entries: new Map([["cache/user/x", "ignored"]]), detail: "" } })))
      .toEqual({ kind: "retain", guard: "baseline", foreign: [collapsed], owned: [] });
    expect(retentionDecision(facts({ dirty: [collapsed], baseline: clean }))).toEqual({ kind: "own-artifacts", paths: [collapsed] });
    expect(retentionDecision(facts({ dirty: [foreign, { path: "scratch.txt", kind: "untracked" }], baseline: { entries: new Map([["foreign.txt", "tracked"]]), detail: "" } })))
      .toEqual({ kind: "retain", guard: "baseline", foreign: [foreign], owned: [{ path: "scratch.txt", kind: "untracked" }] });
    expect(retentionDecision(facts({ dirty: [foreign], baseline: clean }))).toEqual({ kind: "own-artifacts", paths: [foreign] });
    expect(retentionDecision(facts({ baseline: { ...clean, detail: "unreadable" } }))).toMatchObject({ kind: "retain", guard: "baseline-unreadable" });
  });
});

// see packages/engine/src/domains/workflow/delivery-check.ts (postCleanReachability)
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
    await withRepo("delivery-tree-slow-remove-", async ({ root, repo }) => {
      const result = await withProbeTimeout("1500", () => deliveryTreeCheck(
        input(repo, "echo scratch > scratch.txt"),
        { gitPath: fakeGit(root, `if [ "$3" = "worktree" ] && [ "$4" = "remove" ]; then sleep 2; fi`), cleanupTimeoutMs: 8_000 },
      ));
      expect(result).toEqual({ ok: true, violations: [] });
      expect(worktreeCount(repo)).toBe(1);
    });
  }, { timeout: 30_000 });

  test("exceeding the cleanup budget preserves the checkout and reports cleanup-failed", async () => {
    await withRepo("delivery-tree-cleanup-timeout-", async ({ root, repo, track }) => {
      const result = await deliveryTreeCheck(
        input(repo, "echo scratch > scratch.txt"),
        { gitPath: fakeGit(root, `if [ "$3" = "worktree" ] && [ "$4" = "remove" ]; then sleep 2; fi`), cleanupTimeoutMs: 200 },
      );
      const checkout = assertPreserved(repo, result);
      track(checkout);
      forceCleanup(repo, checkout);
    });
  }, { timeout: 30_000 });

  test("an out-of-range cleanup budget refuses before creating a checkout", async () => {
    await withRepo("delivery-tree-cleanup-invalid-", async ({ repo }) => {
      const result = await deliveryTreeCheck(input(repo, "true"), { cleanupTimeoutMs: 0 });
      expect(result.violations.map((entry) => entry.code)).toEqual(["worktree.delivery.options-invalid"]);
      expect(worktreeCount(repo)).toBe(1);
    }, { ready: false });
  });

  test("a commit the cleanup leaves unreachable is retained with its checkout", async () => {
    await withRepo("delivery-tree-post-clean-commit-", async ({ root, repo, track }) => {
      const result = await deliveryTreeCheck(
        input(repo, "echo scratch > scratch.txt"),
        { gitPath: fakeGit(root, `if [ "$3" = "clean" ]; then ( cd "$2" && git ${GIT_IDENTITY} commit -q --allow-empty -m hidden ); fi`) },
      );
      const checkout = assertPreserved(repo, result, { message: "reachable from no surviving ref" });
      track(checkout);
      forceCleanup(repo, checkout);
    });
  });
});

// see packages/engine/src/domains/workflow/delivery-check.ts (postCleanReachability)
describe("post-clean unreachable commits", () => {
  test.each([
    ["a commit the run made and reset away retains the checkout", `git ${GIT_IDENTITY} commit --allow-empty -q -m hidden && git reset --hard -q HEAD~1`],
    ["a branch commit the run deleted retains the checkout", `git ${GIT_IDENTITY} commit --allow-empty -q -m hidden && git branch hidden-tmp && git reset --hard -q HEAD~1 && git branch -D -q hidden-tmp`],
  ] as const)("%s", async (_title, cmd) => {
    await withRepo("delivery-tree-unreachable-", async ({ repo, track }) => {
      const checkout = assertPreserved(repo, await deliveryTreeCheck(input(repo, cmd)), { message: "no surviving ref contains them" });
      track(checkout);
      forceCleanup(repo, checkout);
    });
  });

  test("a dangling commit that predates the run is preserved and does not block cleanup", async () => {
    await withRepo("delivery-tree-preexisting-dangling-", async ({ repo }) => {
      writeFileSync(join(repo, "dangling.txt"), "dangling\n");
      execFileSync("git", ["add", "-A"], { cwd: repo });
      execFileSync("git", ["-c", "user.email=fixture@example.invalid", "-c", "user.name=fixture", "commit", "-q", "-m", "dangling"], { cwd: repo });
      const dangling = git(["rev-parse", "HEAD"], repo);
      git(["reset", "--hard", "-q", "HEAD~1"], repo);
      expect(await deliveryTreeCheck(input(repo, "echo scratch > scratch.txt"))).toEqual({ ok: true, violations: [] });
      expect(worktreeCount(repo)).toBe(1);
      expect(() => execFileSync("git", ["cat-file", "-e", `${dangling}^{commit}`], { cwd: repo, stdio: "ignore" })).not.toThrow();
    });
  });
});

// see packages/engine/src/domains/workflow/delivery-check.ts (runDeliveryTreeCheck)
describe("command failure after successful cleanup", () => {
  test("a nonzero testCommand remains worktree.delivery.failed with the checkout removed", async () => {
    await withRepo("delivery-tree-red-command-", async ({ repo }) => {
      const result = await deliveryTreeCheck(input(repo, "echo scratch > scratch.txt; echo boom >&2; exit 7"));
      expect(result.ok).toBe(false);
      expect(result.violations.map((entry) => entry.code)).toEqual(["worktree.delivery.failed"]);
      expect(result.violations[0]!.message).toContain("exited 7");
      expect(result.violations[0]!.message).toContain("boom");
      expect(worktreeCount(repo)).toBe(1);
    });
  });
});

// see packages/engine/src/domains/workflow/delivery-check.ts (readHeadReflog)
describe("checkout reflog evidence", () => {
  test("a sibling worktree's dangling commit created during the probe does not retain this clean checkout", async () => {
    await withRepo("delivery-tree-sibling-dangling-", async ({ root, repo }) => {
      const sibling = join(root, "sibling");
      git(["worktree", "add", "--detach", sibling, "HEAD"], repo);
      const result = await deliveryTreeCheck(input(repo, `cd ${JSON.stringify(sibling)} && git ${GIT_IDENTITY} commit --allow-empty -q -m sibling-hidden && git reset --hard -q HEAD~1`));
      expect(result).toEqual({ ok: true, violations: [] });
      expect(worktreeCount(repo)).toBe(2);
    });
  });

  test("a checkout whose HEAD reflog cannot be read retains with the reflog failure named", async () => {
    await withRepo("delivery-tree-reflog-unreadable-", async ({ root, repo, track }) => {
      const result = await deliveryTreeCheck(input(repo, "true"), { gitPath: fakeGit(root, `if [ "$3" = "reflog" ]; then echo "reflog unreadable fixture" >&2; exit 1; fi`) });
      const checkout = assertPreserved(repo, result, { message: "HEAD reflog could not be read", fix: "reflog show HEAD", notFix: "Keep that commit" });
      track(checkout);
      forceCleanup(repo, checkout);
    });
  }, { timeout: 30_000 });

  test("a run that renames a tracked file is restored on both sides and its checkout is removed", async () => {
    await withRepo("delivery-tree-rename-", async ({ repo }) => {
      expect(await deliveryTreeCheck(input(repo, "git mv ready.txt renamed.txt"))).toEqual({ ok: true, violations: [] });
      expect(worktreeCount(repo)).toBe(1);
    });
  });

  test("a reflog expired or cleared during the run retains with the reflog recovery", async () => {
    await withRepo("delivery-tree-reflog-expired-", async ({ repo, track }) => {
      const result = await deliveryTreeCheck(input(repo, `git ${GIT_IDENTITY} commit --allow-empty -q -m hidden && git reset --hard -q HEAD~1 && git reflog expire --expire=now --all`));
      const checkout = assertPreserved(repo, result, { message: "HEAD reflog lost commit", fix: "reflog show HEAD", notFix: "Keep that commit" });
      track(checkout);
      forceCleanup(repo, checkout);
    });
  });

  test("an unchanged checkout reflog still cleans up", async () => {
    await withRepo("delivery-tree-reflog-unchanged-", async ({ repo }) => {
      expect(await deliveryTreeCheck(input(repo, "echo scratch > scratch.txt"))).toEqual({ ok: true, violations: [] });
      expect(worktreeCount(repo)).toBe(1);
    });
  });

  test("a checkout whose HEAD reflog is disabled retains instead of guessing", async () => {
    await withRepo("delivery-tree-reflog-disabled-", async ({ repo, track }) => {
      execFileSync("git", ["config", "core.logAllRefUpdates", "false"], { cwd: repo });
      const checkout = assertPreserved(repo, await deliveryTreeCheck(input(repo, "true")), {
        message: ["HEAD reflog could not be read before the final command ran", "core.logAllRefUpdates=false"],
        fix: "reflog show HEAD",
        notFix: "Keep that commit",
      });
      track(checkout);
      forceCleanup(repo, checkout);
    });
  });
});
