import { describe, expect, test } from "bun:test";
import { execFileSync } from "node:child_process";
import { chmodSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { deliveryTreeCheck, type DeliveryTreeInput } from "../src/domains/workflow/delivery-check.js";

function git(args: string[], cwd: string): string {
  return execFileSync("git", args, { cwd, encoding: "utf8" }).trim();
}

async function withRepo<T>(prefix: string, fn: (ctx: { root: string; repo: string }) => Promise<T>): Promise<T> {
  const root = mkdtempSync(join(tmpdir(), prefix));
  const repo = join(root, "repo");
  mkdirSync(repo);
  git(["init", "-q"], repo);
  git(["config", "user.email", "delivery-redaction@example.com"], repo);
  git(["config", "user.name", "Delivery Redaction"], repo);
  writeFileSync(join(repo, "README.md"), "fixture\n");
  git(["add", "-A"], repo);
  git(["commit", "-q", "-m", "base"], repo);
  try {
    return await fn({ root, repo });
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
}

function input(repo: string, testCommand: string): DeliveryTreeInput {
  return { repo, head: "HEAD", testCommand };
}

function fakeGit(root: string, body: string): string {
  const realGit = execFileSync("sh", ["-c", "command -v git"], { encoding: "utf8" }).trim();
  const wrapper = join(root, "fake-git");
  writeFileSync(wrapper, `#!/bin/sh\nREAL=${JSON.stringify(realGit)}\n${body}\nexec "$REAL" "$@"\n`, { mode: 0o755 });
  chmodSync(wrapper, 0o755);
  return wrapper;
}

describe("deliveryTreeCheck diagnostic redaction", () => {
  test("a failing command redacts output before truncating the tail", async () => {
    await withRepo("delivery-redact-fail-", async ({ repo }) => {
      const bearer = "tok-fail-9f8e7d6c5b4a3210";
      const suffix = bearer.slice(-10);
      const result = await deliveryTreeCheck(input(repo, `printf 'Authorization: Bearer ${bearer}'; printf '%3990s' '' | tr ' ' y; exit 1`));
      expect(result.violations.map((entry) => entry.code)).toEqual(["worktree.delivery.failed"]);
      const message = result.violations[0]!.message;
      expect(message).toContain("output tail:");
      expect(message).not.toContain(bearer);
      expect(message).not.toContain(suffix);
    });
  }, { timeout: 30_000 });

  test("a failing command redacts multiline quoted assignments in its output tail", async () => {
    await withRepo("delivery-redact-multiline-", async ({ repo }) => {
      const result = await deliveryTreeCheck(input(repo, `printf 'PASSWORD="first-line\\nsecond-line"\\n'; exit 1`));
      expect(result.violations.map((entry) => entry.code)).toEqual(["worktree.delivery.failed"]);
      const message = result.violations[0]!.message;
      expect(message).not.toContain("first-line");
      expect(message).not.toContain("second-line");
      expect(message).toContain("[REDACTED");
    });
  }, { timeout: 30_000 });

  test("a failing command redacts username-only HTTPS tokens in its output tail", async () => {
    await withRepo("delivery-redact-https-token-", async ({ repo }) => {
      const result = await deliveryTreeCheck(input(repo, `printf 'registry=https://npm_fixtureToken1234567890@registry.example.com/\\n'; exit 1`));
      expect(result.violations.map((entry) => entry.code)).toEqual(["worktree.delivery.failed"]);
      const message = result.violations[0]!.message;
      expect(message).not.toContain("npm_fixtureToken1234567890");
      expect(message).toContain("[REDACTED");
    });
  }, { timeout: 30_000 });

  test("a timed-out command redacts its output tail", async () => {
    await withRepo("delivery-redact-timeout-", async ({ repo }) => {
      const bearer = "tok-timeout-7c6d5e4f3a2b1c0d";
      const result = await deliveryTreeCheck(input(repo, `printf 'Authorization: Bearer ${bearer}'; sleep 2`), { timeoutMs: 200 });
      expect(result.violations.map((entry) => entry.code)).toEqual(["worktree.delivery.timeout"]);
      const message = result.violations[0]!.message;
      expect(message).toContain("timed out");
      expect(message).not.toContain(bearer);
    });
  }, { timeout: 30_000 });

  test("a failed checkout redacts git stderr in its diagnostic", async () => {
    await withRepo("delivery-redact-checkout-", async ({ root, repo }) => {
      const bearer = "tok-checkout-4e3d2c1b0a9f8e7d";
      const gitPath = fakeGit(root, `if [ "$3" = "worktree" ] && [ "$4" = "add" ]; then echo "fatal: Authorization: Bearer ${bearer}" >&2; exit 1; fi`);
      const result = await deliveryTreeCheck(input(repo, "true"), { gitPath });
      expect(result.violations.map((entry) => entry.code)).toEqual(["worktree.delivery.checkout-failed"]);
      const message = result.violations[0]!.message;
      expect(message).toContain("cannot check out final head");
      expect(message).toContain("[REDACTED");
      expect(message).not.toContain(bearer);
    });
  }, { timeout: 30_000 });

  test("a failed checkout redacts short lowercase assignments in git stderr", async () => {
    await withRepo("delivery-redact-checkout-assign-", async ({ root, repo }) => {
      const gitPath = fakeGit(root, `if [ "$3" = "worktree" ] && [ "$4" = "add" ]; then echo "fatal: api_key=shortval token=abc123" >&2; exit 1; fi`);
      const result = await deliveryTreeCheck(input(repo, "true"), { gitPath });
      expect(result.violations.map((entry) => entry.code)).toEqual(["worktree.delivery.checkout-failed"]);
      const message = result.violations[0]!.message;
      expect(message).not.toContain("shortval");
      expect(message).not.toContain("abc123");
    });
  }, { timeout: 30_000 });

  test("a repo probe failure redacts git stderr", async () => {
    await withRepo("delivery-redact-repo-", async ({ root, repo }) => {
      const bearer = "tok-repo-1a2b3c4d5e6f7a8b";
      const gitPath = fakeGit(root, `if [ "$3" = "rev-parse" ] && [ "$4" = "--show-toplevel" ]; then echo "fatal: Authorization: Bearer ${bearer}" >&2; exit 1; fi`);
      const result = await deliveryTreeCheck(input(repo, "true"), { gitPath });
      expect(result.violations.map((entry) => entry.code)).toEqual(["worktree.delivery.repo-invalid"]);
      const message = result.violations[0]!.message;
      expect(message).toContain("[REDACTED");
      expect(message).not.toContain(bearer);
    });
  }, { timeout: 30_000 });

  test("a head probe failure redacts git stderr", async () => {
    await withRepo("delivery-redact-head-", async ({ root, repo }) => {
      const bearer = "tok-head-9f8e7d6c5b4a3210";
      const gitPath = fakeGit(root, `if [ "$3" = "rev-parse" ] && [ "$4" = "--verify" ]; then echo "fatal: Authorization: Bearer ${bearer}" >&2; exit 1; fi`);
      const result = await deliveryTreeCheck(input(repo, "true"), { gitPath });
      expect(result.violations.map((entry) => entry.code)).toEqual(["worktree.delivery.head-invalid"]);
      const message = result.violations[0]!.message;
      expect(message).toContain("[REDACTED");
      expect(message).not.toContain(bearer);
    });
  }, { timeout: 30_000 });

  test("a cleanup failure redacts git stderr in its diagnostic", async () => {
    await withRepo("delivery-redact-cleanup-", async ({ root, repo }) => {
      const bearer = "tok-cleanup-6d5c4b3a2f1e0d9c";
      const gitPath = fakeGit(root, `if [ "$3" = "worktree" ] && [ "$4" = "remove" ]; then echo "fatal: Authorization: Bearer ${bearer}" >&2; exit 1; fi`);
      const result = await deliveryTreeCheck(input(repo, "true"), { gitPath });
      const cleanup = result.violations.find((entry) => entry.code === "worktree.delivery.cleanup-failed");
      expect(cleanup).toBeDefined();
      expect(cleanup!.message).toContain("[REDACTED");
      expect(cleanup!.message).not.toContain(bearer);
    });
  }, { timeout: 30_000 });

  test("a spawn error redacts the executable path in its diagnostic", async () => {
    await withRepo("delivery-redact-spawn-", async ({ root, repo }) => {
      const bearer = "tok-spawn-2c3d4e5f6a7b8c9d";
      const realGit = execFileSync("sh", ["-c", "command -v git"], { encoding: "utf8" }).trim();
      const dir = join(root, `Authorization: Bearer ${bearer}`);
      mkdirSync(dir);
      const gitPath = join(dir, "fake-git");
      writeFileSync(
        gitPath,
        `#!/bin/sh\nREAL=${JSON.stringify(realGit)}\nif [ "$1" = "rev-parse" ] && [ "$2" = "--local-env-vars" ]; then rm -f "$0"; fi\nexec "$REAL" "$@"\n`,
        { mode: 0o755 },
      );
      chmodSync(gitPath, 0o755);
      const result = await deliveryTreeCheck(input(repo, "true"), { gitPath });
      expect(result.violations.map((entry) => entry.code)).toEqual(["worktree.delivery.repo-invalid"]);
      const message = result.violations[0]!.message;
      expect(message).not.toContain(bearer);
    });
  }, { timeout: 30_000 });
});
