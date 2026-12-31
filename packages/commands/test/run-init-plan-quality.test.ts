import { afterEach, describe, expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { executeCommand } from "../src/index.js";
import type { CommandEnvelope, InvocationContext } from "../src/types.js";

const tempDirs: string[] = [];

afterEach(() => {
  for (const dir of tempDirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

function invocation(cwd: string): InvocationContext {
  return {
    cwd,
    controlRoot: null,
    versions: { engine: null, cli: "test", plugin: null, host: null, platform: "test" },
    signal: new AbortController().signal,
    effects: {
      async readInput() { return ""; },
      async spawn() { throw new Error("run commands must not spawn a process"); },
      async startView() { throw new Error("viewer is unavailable in this test"); },
      async openBrowser() { throw new Error("browser is unavailable in this test"); },
    },
  };
}

function makeHarness(label: string): string {
  const dir = mkdtempSync(path.join(os.tmpdir(), `mstar-run-init-plan-${label}-`));
  tempDirs.push(dir);
  mkdirSync(path.join(dir, "plans"), { recursive: true });
  return dir;
}

function writePlan(harness: string, planId: string, declaredRevision: string, confirmedRevision: string): void {
  const text = [
    "---",
    `plan_id: ${planId}`,
    "execution: sdd",
    "working_branch: main",
    "main_worktree_branch: main",
    "delivery_kind: development",
    "verification_surface: none",
    "verification_cadence: final",
    `goal_contract_revision: ${declaredRevision}`,
    `goal_contract_confirmed_revision: ${confirmedRevision}`,
    "goal_contract_confirmation: owner-confirmed",
    "goal_contract_confirmed_at: 2026-01-01",
    "status: InProgress",
    "---",
    "",
    "# Plan",
    "",
  ].join("\n");
  writeFileSync(path.join(harness, "plans", `${planId}.md`), text, "utf8");
}

describe("run.init --plan planQualityBar", () => {
  test("surfaces a structured diagnostic or refusal when the plan's goal contract revision is stale", async () => {
    const harness = makeHarness("stale");
    writePlan(harness, "plan-demo", "r2", "r1");
    const envelope: CommandEnvelope = await executeCommand(
      "run.init",
      { id: "test-run", base: "abc1234", target: "main", plan: "plan-demo", harness },
      invocation(harness),
    );
    const serialized = JSON.stringify(envelope);
    expect(serialized).toContain("r2");
    expect(serialized).toMatch(/goal_contract_revision|goal_contract_confirmed_revision|Goal Contract revision|goal-contract\.stale/);
    expect(serialized).toMatch(/confirm|stale/i);
    if (envelope.status === "ok") {
      expect(serialized).toMatch(/advisories|advisory|warnings|planQuality|diagnostic/i);
    }
  });

  test("keeps lightweight run init behavior when no plan file exists for the plan id", async () => {
    const harness = makeHarness("missing");
    const envelope: CommandEnvelope = await executeCommand(
      "run.init",
      { id: "test-run", base: "abc1234", target: "main", plan: "plan-missing", harness },
      invocation(harness),
    );
    if (envelope.status !== "ok") {
      throw new Error(`expected ok, got ${envelope.status} ${envelope.code}: ${envelope.message ?? ""}`);
    }
    expect(envelope.data).toMatchObject({ id: "test-run", status: "active", plan: "plan-missing" });
  });
});
