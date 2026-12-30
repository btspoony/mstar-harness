import { afterEach, describe, expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  VerificationError,
  initVerification,
  recordVerification,
  resolveSteeringMemo,
} from "../src/domains/run/verification.js";

const TEMP_DIRS: string[] = [];

function makeTempDir(label: string): string {
  const dir = mkdtempSync(join(tmpdir(), `mstar-verify-waiver-binding-${label}-`));
  TEMP_DIRS.push(dir);
  return dir;
}

afterEach(() => {
  while (TEMP_DIRS.length > 0) rmSync(TEMP_DIRS.pop()!, { recursive: true, force: true });
});

function writeText(filePath: string, content: string): string {
  mkdirSync(join(filePath, ".."), { recursive: true });
  writeFileSync(filePath, content, "utf8");
  return filePath;
}

function syncPlan(planId = "plan-demo"): string {
  return [
    "---",
    `plan_id: ${planId}`,
    "verification_surface: api",
    "verification_cadence: sync-checkpoint",
    "goal_contract_revision: r1",
    "prototype_revision: proto-2",
    "---",
    "",
    "# Plan",
    "",
    "## Goal Contract",
    "",
    "- G1: Return consistent JSON status",
    "",
    "## Verification Checkpoints",
    "",
    "- CP1: goals=G1; probe=curl /health returns 200 ok",
    "",
  ].join("\n");
}

function ownerDecisionBlock(fields: Record<string, string>): string {
  return ["## Owner decision", "", "```yaml", ...Object.entries(fields).map(([k, v]) => `${k}: ${JSON.stringify(v)}`), "```", "", ""].join("\n");
}

function openMemoHarness(label: string): string {
  const harness = makeTempDir(label);
  const planPath = writeText(join(harness, "plans", "plan-demo.md"), syncPlan());
  initVerification({ harnessRoot: harness, runId: "test-run", planId: "plan-demo", planFilePath: planPath });
  recordVerification({
    harnessRoot: harness,
    runId: "test-run",
    planId: "plan-demo",
    cp: "CP1",
    cpSha: "sha-1",
    verdict: "impl-drift",
    counterexample: "CP1 drifted",
  });
  return harness;
}

function receiptFor(bundleId: string): string {
  return "# Owner Decisions\n\n" + ownerDecisionBlock({
    decision_id: "dec-waive-1",
    receipt_id: "OD-001",
    bundle_id: bundleId,
    decision_key: "steering:memo-001",
    target_revision: "r1+proto-2",
    action: "owner-waive",
    decided_at: "2026-12-31T00:00:00Z",
  });
}

function expectRefused(harness: string): VerificationError {
  try {
    resolveSteeringMemo({
      harnessRoot: harness,
      runId: "test-run",
      planId: "plan-demo",
      memoId: "memo-001",
      disposition: "owner-waived",
      reason: "Owner accepted the drift",
    });
  } catch (error) {
    expect(error).toBeInstanceOf(VerificationError);
    expect((error as VerificationError).code).toBe("verify.recovery-invalid");
    return error as VerificationError;
  }
  throw new Error("Expected owner-waived resolution to refuse, but it succeeded");
}

function resolveOwnerWaived(harness: string): void {
  const resolved = resolveSteeringMemo({
    harnessRoot: harness,
    runId: "test-run",
    planId: "plan-demo",
    memoId: "memo-001",
    disposition: "owner-waived",
    reason: "Owner accepted the drift",
  });
  expect(resolved.memo).toMatchObject({ status: "resolved", disposition: "owner-waived" });
}

describe("owner-waived receipt bundle binding", () => {
  test("accepts exact ids and documented evidence:/notes: bundle ids for the actual run and plan", () => {
    for (const bundleId of [
      "plan-demo",
      "test-run",
      "evidence:test-run",
      "evidence:test-run/plan-demo",
      "notes:2026-12-31/test-run",
    ]) {
      const harness = openMemoHarness("ok");
      writeText(join(harness, "evidence", "test-run", "plan-demo", "owner-decisions.md"), receiptFor(bundleId));
      resolveOwnerWaived(harness);
    }
  });

  test("refuses a receipt from an unrelated discovered owner-decisions file", () => {
    const harness = openMemoHarness("unrelated");
    writeText(join(harness, "notes", "2026-12-31", "rogue-bundle", "owner-decisions.md"), receiptFor("rogue-bundle"));
    expectRefused(harness);
  });

  test("refuses receipts whose bundle id names another run, plan, or non-canonical prefix", () => {
    for (const bundleId of [
      "other-plan",
      "evidence:other-run/plan-demo",
      "evidence:test-run/other-plan",
      "notes:2026-12-31/other-bundle",
      "rogue:plan-demo",
    ]) {
      const harness = openMemoHarness("mismatch");
      writeText(join(harness, "evidence", "test-run", "plan-demo", "owner-decisions.md"), receiptFor(bundleId));
      expectRefused(harness);
    }
  });
});
