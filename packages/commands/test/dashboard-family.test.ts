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
import { getCommandDefinitions } from "../src/definitions.js";
import type { CommandEnvelope, InvocationContext } from "../src/types.js";
import { getDashboardCommandDefinitions } from "../src/families/dashboard.js";
import { assertFamilyInventory, assertWrapperOutcome } from "./navigation-family.test-support.js";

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
      async startView() { throw new Error("must not start a viewer after a refusal"); },
      async openBrowser() { throw new Error("must not open a browser after a refusal"); },
    },
  };
}

describe("dashboard family navigation", () => {
  test("every outcome has an explicit wrapped classification", () => {
    const ids = getCommandDefinitions().filter((definition) => definition.cli.path[0] === "dashboard").map((definition) => definition.id);
    assertFamilyInventory(ids);
    for (const id of ids) assertWrapperOutcome(id);
  });
});

describe("dashboard command definition", () => {
  test("declares the service effect and the milestone write route", () => {
    const definition = getDashboardCommandDefinitions()[0]!;
    expect(definition.id).toBe("dashboard");
    expect(definition.effects).toEqual(["service"]);
    expect(definition.description).toContain("milestone write route");
    expect(definition.cli.options.map((option) => option.key)).not.toContain("project");
    expect(definition.input.safeParse({ project: "proj-a" }).success).toBe(false);
  });

  test("refuses dashboard.harness-unavailable when no harness root resolves", async () => {
    // see packages/commands/src/families/dashboard.ts (failure) — a real Git checkout with
    // no .mstar anywhere and no --harness: nothing resolves a root, so the command refuses
    // before it opens a listener.
    const root = mkdtempSync(join(tmpdir(), "mstar-dashboard-refusal-"));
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
