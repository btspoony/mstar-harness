import { mkdtempSync, mkdirSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { spawnSync } from "node:child_process";
import { describe, expect, test } from "bun:test";
import { initializeStore } from "@mstar-harness/engine/kernel";

const artifact = join(import.meta.dir, "session-context.mjs");

describe("bundled session-context standalone", () => {
  test("storeless .mstar/ runs from a bare copy without node_modules and emits clean standalone context", () => {
    const bare = mkdtempSync(join(tmpdir(), "mstar-session-context-"));
    try {
      const hooksDir = join(bare, "hooks");
      const workspace = join(bare, "workspace");
      mkdirSync(hooksDir);
      mkdirSync(join(workspace, ".mstar"), { recursive: true });
      writeFileSync(join(hooksDir, "session-context.mjs"), readFileSync(artifact));
      const result = spawnSync("node", [join(hooksDir, "session-context.mjs")], {
        cwd: bare,
        input: JSON.stringify({ cwd: workspace }),
        encoding: "utf8",
      });
      expect(result.status).toBe(0);
      expect(result.stderr).toBe("");
      const output = JSON.parse(result.stdout);
      expect(output.hookSpecificOutput.hookEventName).toBe("SessionStart");
      const context = output.hookSpecificOutput.additionalContext;
      expect(context).toContain("Harness workspace detected");
      expect(context).toContain("Standalone workspace (no store.db present)");
      expect(context).toContain("Entry skills:");
      expect(context).toContain("`orche`");
      expect(context).toContain("`mgr`");
      expect(context).toContain("`pm`");
      expect(context).toContain("`drt`");
      expect(context).toContain("Layer 3 standalone skills");
      expect(context).not.toContain("store.not-initialized");
      expect(context).not.toContain("ACTIVE execution authority unavailable");
    } finally {
      rmSync(bare, { recursive: true, force: true });
    }
  });

  test("store-backed .mstar/ with unreadable store.db emits degraded diagnostic", () => {
    const bare = mkdtempSync(join(tmpdir(), "mstar-session-context-corrupt-"));
    try {
      const hooksDir = join(bare, "hooks");
      const workspace = join(bare, "workspace");
      mkdirSync(hooksDir);
      mkdirSync(join(workspace, ".mstar"), { recursive: true });
      writeFileSync(join(workspace, ".mstar", "store.db"), "not a valid sqlite database");
      writeFileSync(join(hooksDir, "session-context.mjs"), readFileSync(artifact));
      const result = spawnSync("node", [join(hooksDir, "session-context.mjs")], {
        cwd: bare,
        input: JSON.stringify({ cwd: workspace }),
        encoding: "utf8",
      });
      expect(result.status).toBe(0);
      const output = JSON.parse(result.stdout);
      expect(output.hookSpecificOutput.hookEventName).toBe("SessionStart");
      expect(output.hookSpecificOutput.additionalContext).toContain("ACTIVE execution authority unavailable");
      expect(result.stderr).toContain("Morning Star session context: ACTIVE execution authority unavailable");
    } finally {
      rmSync(bare, { recursive: true, force: true });
    }
  });

  test("store-backed .mstar/ with dangling store.db symlink emits degraded diagnostic", () => {
    const bare = mkdtempSync(join(tmpdir(), "mstar-session-context-dangling-"));
    try {
      const hooksDir = join(bare, "hooks");
      const workspace = join(bare, "workspace");
      mkdirSync(hooksDir);
      mkdirSync(join(workspace, ".mstar"), { recursive: true });
      symlinkSync(join(bare, "missing-store.db"), join(workspace, ".mstar", "store.db"));
      writeFileSync(join(hooksDir, "session-context.mjs"), readFileSync(artifact));
      const result = spawnSync("node", [join(hooksDir, "session-context.mjs")], {
        cwd: bare,
        input: JSON.stringify({ cwd: workspace }),
        encoding: "utf8",
      });
      expect(result.status).toBe(0);
      const output = JSON.parse(result.stdout);
      expect(output.hookSpecificOutput.hookEventName).toBe("SessionStart");
      const context = output.hookSpecificOutput.additionalContext;
      expect(context).toContain("ACTIVE execution authority unavailable");
      expect(context).not.toContain("Standalone workspace (no store.db present)");
      expect(result.stderr).toContain("Morning Star session context: ACTIVE execution authority unavailable");
    } finally {
      rmSync(bare, { recursive: true, force: true });
    }
  });

  test("store-backed .mstar/ with store.db directory emits degraded diagnostic", () => {
    const bare = mkdtempSync(join(tmpdir(), "mstar-session-context-dir-"));
    try {
      const hooksDir = join(bare, "hooks");
      const workspace = join(bare, "workspace");
      mkdirSync(hooksDir);
      mkdirSync(join(workspace, ".mstar", "store.db"), { recursive: true });
      writeFileSync(join(hooksDir, "session-context.mjs"), readFileSync(artifact));
      const result = spawnSync("node", [join(hooksDir, "session-context.mjs")], {
        cwd: bare,
        input: JSON.stringify({ cwd: workspace }),
        encoding: "utf8",
      });
      expect(result.status).toBe(0);
      const output = JSON.parse(result.stdout);
      expect(output.hookSpecificOutput.hookEventName).toBe("SessionStart");
      const context = output.hookSpecificOutput.additionalContext;
      expect(context).toContain("ACTIVE execution authority unavailable");
      expect(context).not.toContain("Standalone workspace (no store.db present)");
      expect(result.stderr).toContain("Morning Star session context: ACTIVE execution authority unavailable");
    } finally {
      rmSync(bare, { recursive: true, force: true });
    }
  });

  test("store-backed .mstar/ with initialized store.db reads execution authority cleanly", async () => {
    const workspace = mkdtempSync(join(tmpdir(), "mstar-session-context-store-"));
    try {
      const harnessDir = join(workspace, ".mstar");
      mkdirSync(harnessDir, { recursive: true });
      const handle = await initializeStore({ harnessDir });
      handle.close();
      const result = spawnSync("node", [artifact], {
        cwd: workspace,
        input: JSON.stringify({ cwd: workspace }),
        encoding: "utf8",
      });
      expect(result.status).toBe(0);
      expect(result.stderr).toBe("");
      const context = JSON.parse(result.stdout).hookSpecificOutput.additionalContext;
      expect(context).toContain("Harness workspace detected");
      expect(context).toContain("ACTIVE execution authority: no workflows registered");
      expect(context).toContain("Layer 3 standalone skills");
      expect(context).toContain("ZCode:");
    } finally {
      rmSync(workspace, { recursive: true, force: true });
    }
  });

  test("Qoder receives its own host-neutral skill pointer mentioning Layer 3 standalone skills", () => {
    const workspace = mkdtempSync(join(tmpdir(), "mstar-qoder-context-"));
    try {
      mkdirSync(join(workspace, ".mstar"));
      const result = spawnSync("node", [artifact, "--host", "qoder"], {
        cwd: workspace,
        input: JSON.stringify({ cwd: workspace, hook_event_name: "SessionStart" }),
        encoding: "utf8",
      });
      expect(result.status).toBe(0);
      expect(result.stderr).toBe("");
      const context = JSON.parse(result.stdout).hookSpecificOutput.additionalContext;
      expect(context).toContain("Entry skills:");
      expect(context).toContain("`orche`");
      expect(context).toContain("`mgr`");
      expect(context).toContain("`pm`");
      expect(context).toContain("`drt`");
      expect(context).toContain("Layer 3 standalone skills");
      expect(context).toContain("mstar-harness-core");
      expect(context).not.toContain("ZCode:");
    } finally {
      rmSync(workspace, { recursive: true, force: true });
    }
  });
});
