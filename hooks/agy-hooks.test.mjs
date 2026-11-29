import { describe, expect, test } from "bun:test";
import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const SESSION_CONTEXT_HOOK = join(import.meta.dir, "session-context.mjs");
const GIT_GUARD_HOOK = join(import.meta.dir, "git-guard.mjs");
const WRITE_GATE_HOOK = join(import.meta.dir, "mstar-write-gate.mjs");

describe("Antigravity (--host agy) hook dialect", () => {
  test("session-context emits injectSteps.systemMessage when .mstar exists and {} outside harness workspaces", () => {
    const bare = mkdtempSync(join(tmpdir(), "agy-session-"));
    try {
      const workspace = join(bare, "workspace");
      mkdirSync(workspace, { recursive: true });
      const outside = spawnSync("node", [SESSION_CONTEXT_HOOK, "--host", "agy"], {
        cwd: bare,
        input: JSON.stringify({ hookEventName: "SessionStart", cwd: workspace }),
        encoding: "utf8",
      });
      expect(outside.status).toBe(0);
      expect(JSON.parse(outside.stdout)).toEqual({});

      mkdirSync(join(workspace, ".mstar"), { recursive: true });
      const inside = spawnSync("node", [SESSION_CONTEXT_HOOK, "--host", "agy"], {
        cwd: bare,
        input: JSON.stringify({ hookEventName: "SessionStart", cwd: workspace }),
        encoding: "utf8",
      });
      expect(inside.status).toBe(0);
      const parsed = JSON.parse(inside.stdout);
      expect(parsed.injectSteps?.[0]?.systemMessage?.systemMessage).toContain("Harness workspace detected");
      expect(parsed.injectSteps?.[0]?.systemMessage?.systemMessage).toContain("/mstar-harness-core");
    } finally {
      rmSync(bare, { recursive: true, force: true });
    }
  });

  test("git-guard denies direct main commit and bare force push via Antigravity decision JSON", () => {
    const cwd = mkdtempSync(join(tmpdir(), "agy-git-guard-"));
    try {
      const init = spawnSync("git", ["init", "-b", "main"], { cwd, encoding: "utf8" });
      expect(init.status).toBe(0);
      const seed = spawnSync(
        "git",
        ["-c", "user.email=test@example.com", "-c", "user.name=Test", "commit", "--allow-empty", "-m", "init"],
        { cwd, encoding: "utf8" },
      );
      expect(seed.status).toBe(0);

      const denied = spawnSync("node", [GIT_GUARD_HOOK, "--host", "agy"], {
        cwd,
        input: JSON.stringify({
          hookEventName: "PreToolUse",
          cwd,
          toolCall: { id: "t1", name: "run_command", args: { CommandLine: "git push --force origin main" } },
        }),
        encoding: "utf8",
      });
      expect(denied.status).toBe(0);
      const denyOut = JSON.parse(denied.stdout);
      expect(denyOut.decision).toBe("deny");
      expect(denyOut.reason).toContain("git push --force");

      const allowed = spawnSync("node", [GIT_GUARD_HOOK, "--host", "agy"], {
        cwd,
        input: JSON.stringify({
          hookEventName: "PreToolUse",
          cwd,
          toolCall: { id: "t2", name: "run_command", args: { CommandLine: "git status" } },
        }),
        encoding: "utf8",
      });
      expect(allowed.status).toBe(0);
      expect(JSON.parse(allowed.stdout)).toEqual({});

      const commitDenied = spawnSync("node", [GIT_GUARD_HOOK, "--host", "agy"], {
        cwd,
        input: JSON.stringify({
          hookEventName: "PreToolUse",
          cwd,
          toolCall: { id: "t3", name: "run_command", args: { CommandLine: "git commit -m test" } },
        }),
        encoding: "utf8",
      });
      expect(commitDenied.status).toBe(0);
      const commitOut = JSON.parse(commitDenied.stdout);
      expect(commitOut.decision).toBe("deny");
      expect(commitOut.reason).toContain("direct commits on the default protected branch");
    } finally {
      rmSync(cwd, { recursive: true, force: true });
    }
  });

  test("mstar-write-gate denies store.db writes and hard-mode invalid status writes via Antigravity decision JSON", () => {
    const root = mkdtempSync(join(tmpdir(), "agy-write-gate-"));
    try {
      expect(spawnSync("git", ["init", "-q"], { cwd: root }).status).toBe(0);
      const harness = join(root, ".mstar");
      mkdirSync(join(harness, "workflows", "wf-1"), { recursive: true });
      mkdirSync(join(harness, "projects", "_g"), { recursive: true });
      writeFileSync(join(harness, "status.json"), "{}");
      writeFileSync(join(root, ".mstarc"), "[config]\nenforcement=hard\n");

      const storeWrite = spawnSync("node", [WRITE_GATE_HOOK, "--host", "agy"], {
        cwd: root,
        input: JSON.stringify({
          hookEventName: "PreToolUse",
          cwd: root,
          toolCall: { id: "w1", name: "write_file", args: { Path: join(harness, "store.db"), Content: "bad" } },
        }),
        encoding: "utf8",
      });
      expect(storeWrite.status).toBe(0);
      const storeOut = JSON.parse(storeWrite.stdout);
      expect(storeOut.decision).toBe("deny");
      expect(storeOut.reason).toContain("store.direct-write-refused");

      const statusPath = join(harness, "status.json");
      writeFileSync(statusPath, JSON.stringify({ version: 2, updated_at: "2026-11-27", workflows: [] }, null, 2));
      const badEdit = spawnSync("node", [WRITE_GATE_HOOK, "--host", "agy"], {
        cwd: root,
        input: JSON.stringify({
          hookEventName: "PreToolUse",
          cwd: root,
          toolCall: {
            id: "e1",
            name: "edit_file",
            args: { Path: statusPath, Target: '"version": 2', Replacement: '"version": "bad"' },
          },
        }),
        encoding: "utf8",
      });
      expect(badEdit.status).toBe(0);
      const editOut = JSON.parse(badEdit.stdout);
      expect(editOut.decision).toBe("deny");
      expect(editOut.reason).toContain("blocked edit_file");

      const badAppend = spawnSync("node", [WRITE_GATE_HOOK, "--host", "agy"], {
        cwd: root,
        input: JSON.stringify({
          hookEventName: "PreToolUse",
          cwd: root,
          toolCall: {
            id: "a1",
            name: "write_file",
            args: { Path: statusPath, Content: "\nnot-json", Append: true },
          },
        }),
        encoding: "utf8",
      });
      expect(badAppend.status).toBe(0);
      const appendOut = JSON.parse(badAppend.stdout);
      expect(appendOut.decision).toBe("deny");
      expect(appendOut.reason).toContain("blocked write_file");

      const allowedWrite = spawnSync("node", [WRITE_GATE_HOOK, "--host", "agy"], {
        cwd: root,
        input: JSON.stringify({
          hookEventName: "PreToolUse",
          cwd: root,
          toolCall: {
            id: "w2",
            name: "write_file",
            args: { Path: join(root, "README.md"), Content: "ok" },
          },
        }),
        encoding: "utf8",
      });
      expect(allowedWrite.status).toBe(0);
      expect(JSON.parse(allowedWrite.stdout)).toEqual({});

      const rootHooks = JSON.parse(readFileSync(join(import.meta.dir, "..", "hooks.json"), "utf8"));
      expect(rootHooks["mstar-session-context"]).toBeDefined();
      expect(rootHooks["mstar-git-guard"]).toBeDefined();
      expect(rootHooks["mstar-write-gate"]).toBeDefined();
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });
});
