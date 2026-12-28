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
});
