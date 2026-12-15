import { describe, expect, test } from "bun:test";
import { executeCommand, getCommandDefinitions } from "../definitions.js";
import type { InvocationContext } from "../types.js";
import { assertClassifiedEnvelope, assertFamilyInventory, assertWrapperOutcome } from "./navigation-family.test-support.js";

const ids = getCommandDefinitions().filter((definition) => definition.cli.path[0] === "run").map((definition) => definition.id);

function context(): InvocationContext {
  return {
    cwd: process.cwd(), controlRoot: null, versions: { engine: null, cli: null, plugin: null, host: null, platform: null },
    signal: new AbortController().signal,
    effects: {
      readInput: async () => "", spawn: async () => ({ exitCode: 0, signal: null, stdout: "", stderr: "" }),
      startDashboard: async () => { throw new Error("unused"); }, openBrowser: async () => { throw new Error("unused"); },
    },
  };
}

describe("run family navigation", () => {
  test("every outcome has an explicit wrapped classification", () => {
    assertFamilyInventory(ids);
    for (const id of ids) assertWrapperOutcome(id);
  });

  test("run.origin ok carries classified navigation", async () => {
    const result = await executeCommand("run.origin", {}, context());
    expect(result.status).toBe("ok");
    assertClassifiedEnvelope(result);
  });
});
