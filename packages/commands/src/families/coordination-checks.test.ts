import { afterAll, describe, expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { executeCommand, getCommandDefinitions } from "../definitions.js";
import type { InvocationContext } from "../types.js";
import { assertClassifiedEnvelope, assertFamilyInventory, assertWrapperOutcome } from "./navigation-family.test-support.js";

const roots: string[] = [];
afterAll(() => { for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true }); });

function context(cwd: string): InvocationContext {
  return {
    cwd, controlRoot: null, versions: { engine: null, cli: null, plugin: null, host: null, platform: null },
    signal: new AbortController().signal,
    effects: {
      readInput: async () => "", spawn: async () => ({ exitCode: 0, signal: null, stdout: "", stderr: "" }),
      startDashboard: async () => { throw new Error("unused"); }, openBrowser: async () => { throw new Error("unused"); },
    },
  };
}

describe("coordination-check family navigation", () => {
  test("iteration read outcomes have explicit wrapped classifications", () => {
    const ids = getCommandDefinitions()
      .filter((definition) => ["iteration.status", "iteration.next", "iteration.push-check"].includes(definition.id))
      .map((definition) => definition.id);
    assertFamilyInventory(ids);
    for (const id of ids) assertWrapperOutcome(id);
  });

  test("iteration.status refusal with an isolated root carries navigation", async () => {
    const root = mkdtempSync(join(tmpdir(), "nav-coordination-"));
    roots.push(root);
    const harness = join(root, ".mstar");
    mkdirSync(harness);
    const result = await executeCommand("iteration.status", { iteration: "i1", harness }, context(root));
    expect(["ok", "refused"]).toContain(result.status);
    assertClassifiedEnvelope(result);
  });
});
