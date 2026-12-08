import { expect, test } from "bun:test";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";

// see packages/cli/src/command-adapter.ts (loadWorkflowDecoder) — the decoder is
// reached lazily, so its failure is proved in a child runner: the mock that
// replaces the workflow subpath must not leak into this file's other suites.
const ADAPTER = path.join(import.meta.dir, "command-adapter.ts");
const PACKAGE = path.join(import.meta.dir, "..");

test("an unavailable decoder propagates instead of opening the identity scope gate", () => {
  const dir = mkdtempSync(path.join(tmpdir(), "mstar-scope-load-"));
  try {
    const child = path.join(dir, "scope-load-child.ts");
    writeFileSync(child, `
      import { expect, mock, test } from "bun:test";
      mock.module("@mstar-harness/engine/workflow", () => ({
        get decodeExecutionSessionRef() { throw new Error("workflow decoder unavailable"); },
      }));
      const { mintedIdentityScopeProblem } = await import(${JSON.stringify(ADAPTER)});
      test("child", async () => {
        await expect(mintedIdentityScopeProblem({ workflowId: "wf-launched", role: "coordinator" }, { sessionRef: "wire" }, "plan.progress"))
          .rejects.toThrow("workflow decoder unavailable");
      });
    `);
    const result = Bun.spawnSync([process.execPath, "test", child], { cwd: PACKAGE, stdout: "pipe", stderr: "pipe" });
    const output = `${new TextDecoder().decode(result.stdout)}${new TextDecoder().decode(result.stderr)}`;
    expect(output).toContain("1 pass");
    expect(result.exitCode).toBe(0);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
