import { afterEach, describe, expect, test } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import * as nodeOs from "node:os";
import path from "node:path";
import { executeCommand } from "../src/definitions.js";
import type { InvocationContext } from "../src/types.js";

const roots: string[] = [];

afterEach(() => {
  for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true });
});

function tempDir(prefix: string): string {
  const dir = mkdtempSync(path.join(nodeOs.tmpdir(), prefix));
  roots.push(dir);
  return dir;
}

function ctx(cwd: string): InvocationContext {
  return {
    cwd,
    controlRoot: null,
    versions: { engine: null, cli: "test", plugin: null, host: null, platform: "test" },
    signal: new AbortController().signal,
    effects: {
      async readInput() { return ""; },
      async spawn() { throw new Error("audit override-review must not spawn a process"); },
      async startView() { throw new Error("unused"); },
      async openBrowser() { throw new Error("unused"); },
    },
  };
}

describe("audit.override-review gate", () => {
  test("audit override-review refuses missing flags with command.invalid-input", async () => {
    const root = tempDir("audit-override-gate-");
    const missing = await executeCommand("audit.override-review", {}, ctx(root));
    expect(missing).toMatchObject({ status: "usage", code: "command.invalid-input", exitCode: 2 });
    const missingHarness = await executeCommand("audit.override-review", {
      decisionId: "dec-1",
      receiptId: "OD-001",
      targetRevision: "r1",
      reviewer: "reviewer-a",
      reason: "reviewed",
      harness: path.join(root, "absent-harness"),
    }, ctx(root));
    expect(missingHarness).toMatchObject({ status: "refused", code: "audit.override-review.harness-missing", exitCode: 1 });
  });
});
