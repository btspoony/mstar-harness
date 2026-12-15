/**
 * Dashboard command definition: the harness precondition and the effect tier.
 * The server loop itself is covered by packages/cli/test/dashboard-server.test.ts.
 * see packages/commands/src/gate-registry.ts (dashboard gate)
 */
import { describe, expect, test } from "bun:test";
import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { CommandEnvelope } from "../types.js";
import type { InvocationContext } from "../types.js";
import { getDashboardCommandDefinitions } from "./dashboard.js";

function invocation(cwd: string): InvocationContext {
  return {
    cwd,
    controlRoot: null,
    versions: { engine: null, cli: null, plugin: null, host: null, platform: null },
    signal: new AbortController().signal,
    effects: {
      async readInput() { return ""; },
      async spawn() { return { exitCode: 1, signal: null, stdout: "", stderr: "" }; },
      async startDashboard() { throw new Error("must not start a listener after a refusal"); },
      async openBrowser() { throw new Error("must not open a browser after a refusal"); },
    },
  };
}

describe("dashboard command definition", () => {
  test("declares the service effect and the milestone write route", () => {
    const definition = getDashboardCommandDefinitions()[0]!;
    expect(definition.id).toBe("dashboard");
    expect(definition.effects).toEqual(["service"]);
    expect(definition.description).toContain("milestone write route");
  });

  test("refuses dashboard.harness-unavailable when no harness root resolves", async () => {
    // No .mstar ancestor above the temp dir, and no --harness override: the command
    // must refuse before opening a listener.
    const root = mkdtempSync(join(tmpdir(), "mstar-dashboard-refusal-"));
    // A real Git checkout so the harness selector resolves a root at all; with no
    // .mstar anywhere, the command must refuse before it opens a listener.
    execFileSync("git", ["init", "-q"], { cwd: root, stdio: ["ignore", "pipe", "pipe"] });
    try {
      const definition = getDashboardCommandDefinitions()[0]!;
      const parsed = definition.input.parse({});
      const envelope: CommandEnvelope = await definition.execute(parsed, invocation(root));
      expect(envelope.status).toBe("refused");
      expect(envelope.code).toBe("dashboard.harness-unavailable");
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });
});
