import { spawnSync } from "node:child_process";
import { chmodSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { describe, expect, test } from "bun:test";

const root = dirname(import.meta.dir);
const manifest = JSON.parse(readFileSync(join(root, ".qoder-plugin/plugin.json"), "utf8"));
const config = JSON.parse(readFileSync(join(root, manifest.hooks), "utf8"));

function runHook(event, matcher, input, cwd, envOverrides = {}) {
  const group = config.hooks[event].find((item) => item.matcher === matcher);
  expect(group).toBeDefined();
  const hook = group.hooks[0];
  expect(hook.type).toBe("command");
  const env = { ...process.env, QODER_PLUGIN_ROOT: root };
  delete env.MSTAR_BRANCH_GUARD;
  delete env.MSTAR_WRITE_GATE;
  delete env.MSTAR_LOCKED_PATHS;
  delete env.CLAUDE_CODE_REMOTE;
  delete env.MSTAR_AUTONOMOUS_STOP;
  delete env.MSTAR_STOP_HOOK;
  Object.assign(env, envOverrides);
  return spawnSync("sh", ["-c", hook.command], { cwd, env, input: JSON.stringify(input), encoding: "utf8" });
}

describe("Qoder plugin hook declarations", () => {
  test("session context uses the Qoder skill pointer", () => {
    const cwd = mkdtempSync(join(tmpdir(), "mstar-qoder-session-"));
    try {
      mkdirSync(join(cwd, ".mstar"));
      const result = runHook("SessionStart", undefined, { cwd, hook_event_name: "SessionStart" }, cwd);
      expect(result.status).toBe(0);
      const context = JSON.parse(result.stdout).hookSpecificOutput.additionalContext;
      expect(context).toContain("mstar-harness-core");
      expect(context).not.toContain("ZCode:");
    } finally {
      rmSync(cwd, { recursive: true, force: true });
    }
  });

  test("Bash hook denies a bare force push", () => {
    const cwd = mkdtempSync(join(tmpdir(), "mstar-qoder-git-"));
    try {
      expect(spawnSync("git", ["init", "-b", "main"], { cwd }).status).toBe(0);
      const result = runHook("PreToolUse", "Bash", { cwd, tool_name: "Bash", tool_input: { command: "git push --force origin main" } }, cwd);
      expect(result.status).toBe(0);
      expect(JSON.parse(result.stdout).hookSpecificOutput.permissionDecision).toBe("deny");
    } finally {
      rmSync(cwd, { recursive: true, force: true });
    }
  });

  test("Write hook rejects a direct store write", () => {
    const cwd = mkdtempSync(join(tmpdir(), "mstar-qoder-write-"));
    try {
      mkdirSync(join(cwd, ".mstar", "workflows"), { recursive: true });
      mkdirSync(join(cwd, ".mstar", "projects"));
      writeFileSync(join(cwd, ".mstar", "status.json"), JSON.stringify({ version: 2, workflows: [] }));
      const result = runHook("PreToolUse", "Write|Edit", {
        cwd,
        tool_name: "Write",
        tool_input: { file_path: join(cwd, ".mstar", "store.db"), content: "not a database" },
      }, cwd);
      expect(result.status).toBe(2);
      expect(result.stderr).toContain("store.direct-write-refused");
    } finally {
      rmSync(cwd, { recursive: true, force: true });
    }
  });

  test("Stop hook is silent locally and gates failures in autonomous mode", () => {
    const cwd = mkdtempSync(join(tmpdir(), "mstar-qoder-stop-"));
    try {
      expect(spawnSync("git", ["init", "-q"], { cwd }).status).toBe(0);
      mkdirSync(join(cwd, "scripts"), { recursive: true });
      const checkScript = join(cwd, "scripts", "check.sh");
      writeFileSync(checkScript, '#!/usr/bin/env bash\necho "qoder stop fail" >&2\nexit 1\n', "utf8");
      chmodSync(checkScript, 0o755);

      const local = runHook("Stop", undefined, { cwd, session_id: "qoder-stop-test" }, cwd);
      expect(local.status).toBe(0);
      expect(local.stdout).toBe("");
      expect(local.stderr).toBe("");

      const fail = runHook("Stop", undefined, { cwd, session_id: "qoder-stop-test" }, cwd, { MSTAR_AUTONOMOUS_STOP: "1" });
      expect(fail.status).toBe(2);
      expect(fail.stderr).toContain("[Morning Star verify-stop]");
      expect(fail.stderr).toContain("qoder stop fail");
    } finally {
      rmSync(cwd, { recursive: true, force: true });
    }
  });
});
