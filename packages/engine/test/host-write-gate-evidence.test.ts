import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { evaluateHostWriteGate, type HostWriteGateDecision } from "../src/domains/run/host-write-gate.js";

let root: string;
let harness: string;

beforeAll(() => {
  root = mkdtempSync(join(tmpdir(), "host-write-gate-evidence-"));
  execFileSync("git", ["init", "-q"], { cwd: root });
  harness = join(root, ".mstar");
  mkdirSync(join(harness, "runs", "test-run"), { recursive: true });
  mkdirSync(join(harness, "evidence", "test-run", "steering"), { recursive: true });
  writeFileSync(join(harness, "status.json"), JSON.stringify({ version: 2, updated_at: "2026-10-11", workflows: [] }));
  writeFileSync(join(root, ".mstarc"), "[config]\nenforcement=hard\n");
});

afterAll(() => {
  rmSync(root, { recursive: true, force: true });
});

function decisionText(decision: HostWriteGateDecision): string {
  if (!decision.blocked) return "";
  return [
    decision.code,
    decision.message,
    ...decision.violations.map((violation) => `${violation.code} ${violation.message} ${violation.fix ?? ""}`),
  ].join("\n");
}

describe("evaluateHostWriteGate evidence and ledger protection", () => {
  test("blocks direct writes to evidence manifest.json with mstar verify recovery", async () => {
    const decision = await evaluateHostWriteGate({
      tool: "write",
      targets: [{ path: join(harness, "evidence", "test-run", "manifest.json"), content: "{}" }],
    });
    expect(decision.blocked).toBe(true);
    expect(decisionText(decision)).toContain("mstar verify");
  });

  test("blocks direct writes to evidence steering memos with mstar verify recovery", async () => {
    const decision = await evaluateHostWriteGate({
      tool: "write",
      targets: [{ path: join(harness, "evidence", "test-run", "steering", "memo-001.md"), content: "---\nstatus: resolved\n---\n" }],
    });
    expect(decision.blocked).toBe(true);
    expect(decisionText(decision)).toContain("mstar verify");
  });

  test("blocks edits to evidence manifest.json with mstar verify recovery", async () => {
    const decision = await evaluateHostWriteGate({
      tool: "edit",
      targets: [{ path: join(harness, "evidence", "test-run", "manifest.json") }],
      edit: { oldString: "\"memos\": []", newString: "\"memos\": [{}]" },
    });
    expect(decision.blocked).toBe(true);
    expect(decisionText(decision)).toContain("mstar verify");
  });

  test("blocks direct writes to runs ledger.json with mstar run recovery", async () => {
    const decision = await evaluateHostWriteGate({
      tool: "write",
      targets: [{ path: join(harness, "runs", "test-run", "ledger.json"), content: "{}" }],
    });
    expect(decision.blocked).toBe(true);
    expect(decisionText(decision)).toContain("mstar run");
  });

  test("keeps unrelated paths allowed", async () => {
    const notes = await evaluateHostWriteGate({
      tool: "write",
      targets: [{ path: join(root, "notes.md"), content: "hello" }],
    });
    expect(notes.blocked).toBe(false);

    const observation = await evaluateHostWriteGate({
      tool: "write",
      targets: [{ path: join(harness, "obs", "capture.txt"), content: "observed output" }],
    });
    expect(observation.blocked).toBe(false);
  });
});
