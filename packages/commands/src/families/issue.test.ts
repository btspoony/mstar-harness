import { afterAll, describe, expect, test } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { executeCommand, getCommandDefinitions } from "../definitions.js";
import { issueRecoveryFor } from "./issue.js";
import type { InvocationContext } from "../types.js";
import { assertClassifiedEnvelope, assertFamilyInventory, assertWrapperOutcome } from "./navigation-family.test-support.js";

const roots: string[] = [];
afterAll(() => { for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true }); });
const ids = getCommandDefinitions().filter((definition) => definition.cli.path[0] === "issue").map((definition) => definition.id);

function context(cwd: string): InvocationContext {
  return {
    cwd, controlRoot: null, versions: { engine: null, cli: null, plugin: null, host: null, platform: null },
    signal: new AbortController().signal,
    effects: {
      readInput: async () => "",
      spawn: async () => ({ exitCode: 0, signal: null, stdout: "", stderr: "" }),
      startDashboard: async () => { throw new Error("unused"); },
      startView: async () => { throw new Error("unused"); },
      openBrowser: async () => { throw new Error("unused"); },
    },
  };
}

describe("issue family navigation", () => {
  test("every outcome has an explicit wrapped classification", () => {
    assertFamilyInventory(ids);
    for (const id of ids) assertWrapperOutcome(id);
  });

  test("issue.list refusal on an uninitialized store carries navigation", async () => {
    const root = mkdtempSync(join(tmpdir(), "nav-issue-"));
    roots.push(root);
    const result = await executeCommand("issue.list", { harness: root }, context(root));
    expect(["ok", "refused"]).toContain(result.status);
    assertClassifiedEnvelope(result);
  });

  test("issueRecoveryFor handles collaboration.upgrade-required, collaboration.not-initialized, and batch store.revision-conflict explicitly", () => {
    const upgrade = issueRecoveryFor("issue.list", "collaboration.upgrade-required", "schema behind", "<id>", "<id>");
    expect(upgrade).toContain("mstar store upgrade --operator <name>");
    expect(upgrade).not.toContain("Correct the issue input");

    const notInit = issueRecoveryFor("issue.list", "collaboration.not-initialized", "no store", "<id>", "<id>");
    expect(notInit).toContain("mstar store init");
    expect(notInit).toContain("remote bind");
    expect(notInit).not.toContain("Correct the issue input");

    const batchConflict = issueRecoveryFor("issue.batch", "store.revision-conflict", "stale store", "<id>", "<id>");
    expect(batchConflict).toContain("expectStore");
    expect(batchConflict).toContain("mstar issue list");
    expect(batchConflict).not.toContain("Correct the issue input");
  });
});
