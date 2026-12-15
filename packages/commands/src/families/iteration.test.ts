import { describe, expect, test } from "bun:test";
import { executeCommand, getCommandDefinitions } from "../definitions.js";
import type { InvocationContext } from "../types.js";
import { assertClassifiedEnvelope, assertFamilyInventory, assertWrapperOutcome } from "./navigation-family.test-support.js";

const ids = getCommandDefinitions().filter((definition) => definition.cli.path[0] === "iteration").map((definition) => definition.id);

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

describe("iteration family navigation", () => {
  test("every outcome has an explicit wrapped classification", () => {
    assertFamilyInventory(ids);
    for (const id of ids) assertWrapperOutcome(id);
  });

  test("iteration.push-check ok and refused outcomes carry navigation", async () => {
    const ok = await executeCommand("iteration.push-check", { iteration: "i1" }, context());
    expect(ok.status).toBe("ok");
    assertClassifiedEnvelope(ok);
    const refused = await executeCommand("iteration.push-check", { iteration: "i1", ciRunning: true }, context());
    expect(refused.status).toBe("refused");
    assertClassifiedEnvelope(refused);
  });
});
