import { afterEach, describe, expect, test } from "bun:test";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { hostname } from "node:os";
import * as nodeOs from "node:os";
import path from "node:path";
import { executeCommand } from "../src/definitions.js";
import type { CommandEnvelope, InvocationContext } from "../src/types.js";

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

function receiptBlock(fields: Record<string, string>): string {
  return [
    "## Owner decision",
    "",
    "```yaml",
    ...Object.entries(fields).map(([key, value]) => `${key}: ${JSON.stringify(value)}`),
    "```",
    "",
  ].join("\n");
}

type Fixture = { root: string; harness: string; ledgerPath: string; lockPath: string };

function createFixture(): Fixture {
  const root = tempDir("audit-override-hardening-");
  const harness = path.join(root, ".mstar");
  const bundleDir = path.join(harness, "notes", "2026-12-30", "bundle-demo");
  mkdirSync(bundleDir, { recursive: true });
  writeFileSync(path.join(bundleDir, "owner-decisions.md"), [
    "# Owner Decisions",
    "",
    receiptBlock({
      decision_id: "dec-demo-1",
      receipt_id: "OD-001",
      bundle_id: "bundle-demo",
      decision_key: "approve",
      target_revision: "r1",
      action: "revise",
      note: "Tighten the demo guardrail.",
      decided_at: "2026-12-30T01:00:00.000Z",
    }),
  ].join("\n"));
  return {
    root,
    harness,
    ledgerPath: path.join(harness, "decision-override-reviews.json"),
    lockPath: path.join(harness, ".decision-override-reviews.lock"),
  };
}

function args(fixture: Fixture): Record<string, string> {
  return {
    decisionId: "dec-demo-1",
    receiptId: "OD-001",
    targetRevision: "r1",
    reviewer: "reviewer-a",
    reason: "reviewed",
    harness: fixture.harness,
  };
}

function refusalText(envelope: CommandEnvelope): string {
  if (envelope.status === "ok") return "";
  const details = envelope.details ?? {};
  const detailsRecovery = typeof details.recovery === "string" ? details.recovery : "";
  return [envelope.message, envelope.recovery ?? "", detailsRecovery].join("\n");
}

describe("audit override-review hardening", () => {
  test("refuses whitespace-only reviewer and reason before writing the ledger", async () => {
    const fixture = createFixture();
    const invocation = ctx(fixture.root);

    const blankReviewer = await executeCommand("audit.override-review", { ...args(fixture), reviewer: "   " }, invocation);
    expect(blankReviewer).toMatchObject({ status: "usage", code: "command.invalid-input", exitCode: 2 });
    expect(existsSync(fixture.ledgerPath)).toBe(false);

    const blankReason = await executeCommand("audit.override-review", { ...args(fixture), reason: " \t\n " }, invocation);
    expect(blankReason).toMatchObject({ status: "usage", code: "command.invalid-input", exitCode: 2 });
    expect(existsSync(fixture.ledgerPath)).toBe(false);
  });

  test("refuses when another writer holds the ledger lock and leaves the ledger intact", async () => {
    const fixture = createFixture();
    const invocation = ctx(fixture.root);
    writeFileSync(fixture.lockPath, `${JSON.stringify({
      pid: process.pid,
      host: hostname(),
      startedAt: new Date().toISOString(),
      token: "test-holder",
    })}\n`);

    const refused = await executeCommand("audit.override-review", args(fixture), invocation);
    expect(refused).toMatchObject({ status: "refused", code: "audit.override-review.locked", exitCode: 1 });
    expect(refusalText(refused)).toContain(fixture.lockPath);
    expect(refusalText(refused)).toContain("mstar audit override-review");
    expect(existsSync(fixture.ledgerPath)).toBe(false);

    rmSync(fixture.lockPath);
    const settled = await executeCommand("audit.override-review", args(fixture), invocation);
    expect(settled.status).toBe("ok");
    expect(existsSync(fixture.lockPath)).toBe(false);
    const ledger = JSON.parse(readFileSync(fixture.ledgerPath, "utf8")) as { version: number; reviews: unknown[] };
    expect(ledger.version).toBe(1);
    expect(ledger.reviews).toHaveLength(1);
  });
});
