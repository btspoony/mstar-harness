import { mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { spawnSync } from "node:child_process";
import { describe, expect, test } from "bun:test";

const artifact = join(import.meta.dir, "session-context.mjs");

function runContext(workspace) {
  const bare = mkdtempSync(join(tmpdir(), "mstar-session-context-"));
  try {
    const hooksDir = join(bare, "hooks");
    mkdirSync(hooksDir);
    writeFileSync(join(hooksDir, "session-context.mjs"), readFileSync(artifact));
    return spawnSync("node", [join(hooksDir, "session-context.mjs")], {
      cwd: bare,
      input: JSON.stringify({ cwd: workspace }),
      encoding: "utf8",
    });
  } finally {
    rmSync(bare, { recursive: true, force: true });
  }
}

describe("bundled session-context standalone", () => {
  test("runs from a bare copy without node_modules and reports no active runs", () => {
    const workspace = mkdtempSync(join(tmpdir(), "mstar-session-ws-"));
    try {
      mkdirSync(join(workspace, ".mstar"), { recursive: true });
      const result = runContext(workspace);
      expect(result.status).toBe(0);
      expect(result.stderr).toBe("");
      const output = JSON.parse(result.stdout);
      expect(output.hookSpecificOutput.hookEventName).toBe("SessionStart");
      const context = output.hookSpecificOutput.additionalContext;
      expect(context).toContain("Harness workspace detected");
      expect(context).toContain("File-native runs: none registered");
      expect(context).toContain("Entry skills:");
      expect(context).toContain("`orche`");
      expect(context).toContain("`mgr`");
      expect(context).toContain("`pm`");
      expect(context).toContain("`drt`");
      expect(context).toContain("Layer 3 standalone skills");
    } finally {
      rmSync(workspace, { recursive: true, force: true });
    }
  });

  test("reports active file-native run ledgers", () => {
    const workspace = mkdtempSync(join(tmpdir(), "mstar-session-runs-"));
    try {
      mkdirSync(join(workspace, ".mstar", "runs", "run-1"), { recursive: true });
      writeFileSync(
        join(workspace, ".mstar", "runs", "run-1", "ledger.json"),
        JSON.stringify({ id: "run-1", status: "active", mode: "plan", target: "main" }),
      );
      const result = runContext(workspace);
      expect(result.status).toBe(0);
      const output = JSON.parse(result.stdout);
      expect(output.hookSpecificOutput.additionalContext).toContain("File-native runs: 1 active");
      expect(output.hookSpecificOutput.additionalContext).toContain("\"run-1\": plan (target main)");
    } finally {
      rmSync(workspace, { recursive: true, force: true });
    }
  });
});
