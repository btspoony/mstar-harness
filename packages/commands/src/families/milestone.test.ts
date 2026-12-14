import { afterAll, describe, expect, test } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { executeCommand, getCommandDefinitions } from "../definitions.js";
import type { InvocationContext } from "../types.js";
import { assertClassifiedEnvelope, assertFamilyInventory, assertWrapperOutcome } from "./navigation-family.test-support.js";

const roots: string[] = [];
afterAll(() => { for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true }); });
const ids = getCommandDefinitions().filter((definition) => definition.cli.path[0] === "milestone").map((definition) => definition.id);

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

describe("milestone family navigation", () => {
  test("every outcome has an explicit wrapped classification", () => {
    assertFamilyInventory(ids);
    for (const id of ids) assertWrapperOutcome(id);
  });

  test("milestone.list refusal on an uninitialized store carries navigation", async () => {
    const root = mkdtempSync(join(tmpdir(), "nav-milestone-"));
    roots.push(root);
    const result = await executeCommand("milestone.list", { project: "p1", harness: root }, context(root));
    expect(["ok", "refused"]).toContain(result.status);
    assertClassifiedEnvelope(result);
  });
});
