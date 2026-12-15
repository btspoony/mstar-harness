import { afterAll, describe, expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { executeCommand, getCommandDefinitions } from "../definitions.js";
import type { InvocationContext } from "../types.js";
import { assertClassifiedEnvelope, assertFamilyInventory, assertWrapperOutcome } from "./navigation-family.test-support.js";

const roots: string[] = [];
afterAll(() => { for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true }); });
const ids = getCommandDefinitions().filter((definition) => definition.cli.path[0] === "planboard").map((definition) => definition.id);

function context(cwd: string): InvocationContext {
  return {
    cwd, controlRoot: null, versions: { engine: null, cli: null, plugin: null, host: null, platform: null },
    signal: new AbortController().signal,
    effects: {
      readInput: async () => "",
      spawn: async () => ({ exitCode: 0, signal: null, stdout: "", stderr: "" }),
      startDashboard: async () => { throw new Error("unused"); },
      openBrowser: async () => { throw new Error("unused"); },
    },
  };
}

describe("planboard family navigation", () => {
  test("every outcome has an explicit wrapped classification", () => {
    assertFamilyInventory(ids);
    for (const id of ids) assertWrapperOutcome(id);
  });

  test("planboard.check carries navigation against an isolated root", async () => {
    const root = mkdtempSync(join(tmpdir(), "nav-planboard-"));
    roots.push(root);
    const harness = join(root, ".mstar");
    mkdirSync(harness);
    const result = await executeCommand("planboard.check", { harness }, context(root));
    expect(["ok", "refused"]).toContain(result.status);
    assertClassifiedEnvelope(result);
  });
});
