import { afterEach, describe, expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  VerificationError,
  evaluateVerificationGate,
  initVerification,
  inspectVerification,
  recordVerification,
  resolveSteeringMemo,
} from "../src/domains/run/verification.js";
import type { VerificationErrorCode } from "../src/domains/run/verification.js";

const TEMP_DIRS: string[] = [];

function makeTempDir(label: string): string {
  const dir = mkdtempSync(join(tmpdir(), `mstar-verify-memo-${label}-`));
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

function expectVerificationError(fn: () => unknown, code: VerificationErrorCode): VerificationError {
  try {
    fn();
  } catch (error) {
    expect(error).toBeInstanceOf(VerificationError);
    const verErr = error as VerificationError;
    expect(verErr.code).toBe(code);
    return verErr;
  }
  throw new Error(`Expected VerificationError(${code}) but call succeeded`);
}

function expectVerificationRefusal(fn: () => unknown): VerificationError {
  try {
    fn();
  } catch (error) {
    expect(error).toBeInstanceOf(VerificationError);
    const verErr = error as VerificationError;
    expect(verErr.code.startsWith("verify.")).toBe(true);
    return verErr;
  }
  throw new Error("Expected VerificationError but call succeeded");
}

function errorText(error: VerificationError): string {
  return `${error.message}\n${JSON.stringify(error.details)}`;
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
    "- CP2: goals=G1; probe=curl /status returns valid schema",
    "",
  ].join("\n");
}

function asyncPlan(planId = "plan-demo"): string {
  return [
    "---",
    `plan_id: ${planId}`,
    "verification_surface: cli",
    "verification_cadence: async-sidecar",
    "goal_contract_revision: r3",
    "---",
    "",
    "# Async Plan",
    "",
    "## Goal Contract",
    "",
    "- G1: Preserve CLI exit codes on valid input",
    "",
    "## Async Verification",
    "",
    "- base_sha: abc1234",
    "- bootstrap: bun install",
    "- probe: run CLI against fixture",
    "- scenarios: valid-input, empty-input",
    "- redaction: strip tokens from logs",
    "",
  ].join("\n");
}

function ownerDecisionBlock(fields: Record<string, string>): string {
  return ["## Owner decision", "", "```yaml", ...Object.entries(fields).map(([k, v]) => `${k}: ${JSON.stringify(v)}`), "```", "", ""].join("\n");
}

function setupSyncRun(harness: string): string {
  const planPath = writeText(join(harness, "plans", "plan-demo.md"), syncPlan());
  initVerification({ harnessRoot: harness, runId: "test-run", planId: "plan-demo", planFilePath: planPath });
  return planPath;
}

describe("resolveSteeringMemo fixed-and-reverified bypass", () => {
  test("refuses a reason-only resolution when no post-failure on-track attempt exists", () => {
    const harness = makeTempDir("fixed-reason");
    const planPath = setupSyncRun(harness);
    recordVerification({
      harnessRoot: harness,
      runId: "test-run",
      planId: "plan-demo",
      cp: "CP1",
      cpSha: "sha-1",
      verdict: "impl-drift",
      counterexample: "CP1 drifted",
    });

    const withReason = expectVerificationError(
      () =>
        resolveSteeringMemo({
          harnessRoot: harness,
          runId: "test-run",
          planId: "plan-demo",
          memoId: "memo-001",
          disposition: "fixed-and-reverified",
          reason: "verified by hand",
        }),
      "verify.recovery-invalid",
    );
    const withReasonText = errorText(withReason);
    expect(withReasonText).toContain("mstar verify record");
    expect(withReasonText).toContain("--verdict on-track");
    expect(withReasonText).toContain("test-run");

    const withoutReason = expectVerificationError(
      () =>
        resolveSteeringMemo({
          harnessRoot: harness,
          runId: "test-run",
          planId: "plan-demo",
          memoId: "memo-001",
          disposition: "fixed-and-reverified",
        }),
      "verify.recovery-invalid",
    );
    const withoutReasonText = errorText(withoutReason);
    expect(withoutReasonText).toContain("mstar verify record");
    expect(withoutReasonText).toContain("--verdict on-track");

    const gate = evaluateVerificationGate({
      harnessRoot: harness,
      runId: "test-run",
      planId: "plan-demo",
      planFilePath: planPath,
    });
    expect(gate.open_memos).toContain("memo-001");
  });

  test("refuses a disk-only fixed-and-reverified resolution without a manifest", () => {
    const harness = makeTempDir("fixed-disk");
    const memoPath = writeText(
      join(harness, "evidence", "test-run", "steering", "memo-001.md"),
      "---\nmemo_id: memo-001\nstatus: open\n---\n\n# Hand memo\n",
    );

    const refused = expectVerificationError(
      () =>
        resolveSteeringMemo({
          harnessRoot: harness,
          runId: "test-run",
          memoId: "memo-001",
          disposition: "fixed-and-reverified",
          reason: "Verified externally",
        }),
      "verify.recovery-invalid",
    );
    const text = errorText(refused);
    expect(text).toContain("mstar verify record");
    expect(text).toContain("--verdict on-track");
    expect(readFileSync(memoPath, "utf8")).toContain("status: open");
  });

  test("succeeds and records recovery_attempt_id once a post-failure on-track attempt exists", () => {
    const harness = makeTempDir("fixed-ok");
    setupSyncRun(harness);
    const drift = recordVerification({
      harnessRoot: harness,
      runId: "test-run",
      planId: "plan-demo",
      cp: "CP1",
      cpSha: "sha-1",
      verdict: "impl-drift",
      counterexample: "CP1 drifted",
    });
    const recovery = recordVerification({
      harnessRoot: harness,
      runId: "test-run",
      planId: "plan-demo",
      cp: "CP1",
      cpSha: "sha-2",
      verdict: "on-track",
      summary: "re-verified",
    });

    const auto = resolveSteeringMemo({
      harnessRoot: harness,
      runId: "test-run",
      planId: "plan-demo",
      memoId: drift.memo!.memo_id,
      disposition: "fixed-and-reverified",
    });
    expect(auto.memo).toMatchObject({
      status: "resolved",
      disposition: "fixed-and-reverified",
      recovery_attempt_id: recovery.attempt.attempt_id,
    });

    const explicitHarness = makeTempDir("fixed-explicit");
    setupSyncRun(explicitHarness);
    const driftTwo = recordVerification({
      harnessRoot: explicitHarness,
      runId: "test-run",
      planId: "plan-demo",
      cp: "CP1",
      cpSha: "sha-1",
      verdict: "impl-drift",
      counterexample: "CP1 drifted",
    });
    const recoveryTwo = recordVerification({
      harnessRoot: explicitHarness,
      runId: "test-run",
      planId: "plan-demo",
      cp: "CP1",
      cpSha: "sha-2",
      verdict: "on-track",
      summary: "re-verified",
    });
    const explicit = resolveSteeringMemo({
      harnessRoot: explicitHarness,
      runId: "test-run",
      planId: "plan-demo",
      memoId: driftTwo.memo!.memo_id,
      disposition: "fixed-and-reverified",
      recoveryAttemptId: recoveryTwo.attempt.attempt_id,
    });
    expect(explicit.memo).toMatchObject({
      status: "resolved",
      disposition: "fixed-and-reverified",
      recovery_attempt_id: recoveryTwo.attempt.attempt_id,
    });
  });
});

describe("resolveSteeringMemo owner-waived attestation", () => {
  test("refuses owner-waived without a matching active Owner receipt or without a non-empty reason", () => {
    const harness = makeTempDir("waive");
    setupSyncRun(harness);
    recordVerification({
      harnessRoot: harness,
      runId: "test-run",
      planId: "plan-demo",
      cp: "CP1",
      cpSha: "sha-1",
      verdict: "impl-drift",
      counterexample: "CP1 drifted",
    });

    const noReceipt = expectVerificationRefusal(() =>
      resolveSteeringMemo({
        harnessRoot: harness,
        runId: "test-run",
        planId: "plan-demo",
        memoId: "memo-001",
        disposition: "owner-waived",
        reason: "Accepted risk",
      }),
    );
    const noReceiptText = errorText(noReceipt);
    expect(noReceiptText).toContain("mstar view decide");
    expect(noReceiptText).toMatch(/owner-decisions\.md|--owner-waiver-receipt/);

    const decisionsPath = writeText(
      join(harness, "evidence", "test-run", "plan-demo", "owner-decisions.md"),
      "# Owner Decisions\n\n" +
        ownerDecisionBlock({
          decision_id: "dec-non-waive",
          receipt_id: "OD-000",
          bundle_id: "plan-demo",
          decision_key: "steering:memo-001",
          target_revision: "r1+proto-2",
          action: "request-changes",
          decided_at: "2026-12-31T00:00:00Z",
        }),
    );
    expectVerificationRefusal(() =>
      resolveSteeringMemo({
        harnessRoot: harness,
        runId: "test-run",
        planId: "plan-demo",
        memoId: "memo-001",
        disposition: "owner-waived",
        reason: "Accepted risk",
      }),
    );

    writeText(
      decisionsPath,
      "# Owner Decisions\n\n" +
        ownerDecisionBlock({
          decision_id: "dec-waive-1",
          receipt_id: "OD-001",
          bundle_id: "plan-demo",
          decision_key: "steering:memo-001",
          target_revision: "r1+proto-2",
          action: "owner-waive",
          decided_at: "2026-12-31T00:00:00Z",
        }),
    );

    const missingReason = expectVerificationRefusal(() =>
      resolveSteeringMemo({
        harnessRoot: harness,
        runId: "test-run",
        planId: "plan-demo",
        memoId: "memo-001",
        disposition: "owner-waived",
      }),
    );
    expect(errorText(missingReason).toLowerCase()).toContain("reason");

    const blankReason = expectVerificationRefusal(() =>
      resolveSteeringMemo({
        harnessRoot: harness,
        runId: "test-run",
        planId: "plan-demo",
        memoId: "memo-001",
        disposition: "owner-waived",
        reason: "   ",
      }),
    );
    expect(errorText(blankReason).toLowerCase()).toContain("reason");

    const waived = resolveSteeringMemo({
      harnessRoot: harness,
      runId: "test-run",
      planId: "plan-demo",
      memoId: "memo-001",
      disposition: "owner-waived",
      reason: "Owner accepted the drift",
    });
    expect(waived.memo).toMatchObject({ status: "resolved", disposition: "owner-waived" });
  });
});

describe("plan-reopened and latest-attempt freshness", () => {
  test("plan-reopened does not waive a sync checkpoint until a fresh on-track attempt is recorded", () => {
    const harness = makeTempDir("reopen-sync");
    const planPath = setupSyncRun(harness);
    recordVerification({
      harnessRoot: harness,
      runId: "test-run",
      planId: "plan-demo",
      cp: "CP1",
      cpSha: "sha-1",
      verdict: "impl-drift",
      counterexample: "CP1 drifted",
    });
    resolveSteeringMemo({
      harnessRoot: harness,
      runId: "test-run",
      planId: "plan-demo",
      memoId: "memo-001",
      disposition: "plan-reopened",
      reason: "Plan reopened for CP1",
    });

    const gate = evaluateVerificationGate({
      harnessRoot: harness,
      runId: "test-run",
      planId: "plan-demo",
      planFilePath: planPath,
    });
    expect(gate.ok).toBe(false);
    expect(gate.missing_checkpoints).toContain("CP1");

    const inspected = inspectVerification({
      harnessRoot: harness,
      runId: "test-run",
      planId: "plan-demo",
      planFilePath: planPath,
    });
    expect(inspected.gate?.missing_checkpoints).toContain("CP1");

    recordVerification({
      harnessRoot: harness,
      runId: "test-run",
      planId: "plan-demo",
      cp: "CP1",
      cpSha: "sha-2",
      verdict: "on-track",
      summary: "CP1 re-verified after reopen",
    });
    recordVerification({
      harnessRoot: harness,
      runId: "test-run",
      planId: "plan-demo",
      cp: "CP2",
      cpSha: "sha-3",
      verdict: "on-track",
      summary: "CP2 verified after reopen",
    });
    const after = evaluateVerificationGate({
      harnessRoot: harness,
      runId: "test-run",
      planId: "plan-demo",
      planFilePath: planPath,
    });
    expect(after).toMatchObject({ ok: true, missing_checkpoints: [], open_memos: [] });
  });

  test("plan-reopened does not waive a whole async-sidecar run", () => {
    const harness = makeTempDir("reopen-async");
    const planPath = writeText(join(harness, "plans", "plan-demo.md"), asyncPlan());
    initVerification({ harnessRoot: harness, runId: "test-run", planId: "plan-demo", planFilePath: planPath });
    const drift = recordVerification({
      harnessRoot: harness,
      runId: "test-run",
      planId: "plan-demo",
      cp: "sidecar-1",
      cpSha: "sha-1",
      verdict: "impl-drift",
      counterexample: "sidecar mismatch",
    });
    expect(drift.memo).not.toBeNull();
    resolveSteeringMemo({
      harnessRoot: harness,
      runId: "test-run",
      planId: "plan-demo",
      memoId: drift.memo!.memo_id,
      disposition: "plan-reopened",
      reason: "Plan reopened",
    });

    const gate = evaluateVerificationGate({
      harnessRoot: harness,
      runId: "test-run",
      planId: "plan-demo",
      planFilePath: planPath,
    });
    expect(gate.ok).toBe(false);
    expect(gate.missing_checkpoints).toContain("sidecar");
  });

  const FAILING_VERDICTS = ["evidence-missing", "impl-drift", "prototype-drift", "goal-or-assumption-break"] as const;

  test.each(FAILING_VERDICTS)("a newer %s attempt invalidates an earlier on-track attempt for the same CP", (verdict) => {
    const harness = makeTempDir(`freshness-${verdict}`);
    const planPath = setupSyncRun(harness);
    recordVerification({
      harnessRoot: harness,
      runId: "test-run",
      planId: "plan-demo",
      cp: "CP1",
      cpSha: "sha-1",
      verdict: "on-track",
      summary: "initially on track",
    });
    recordVerification({
      harnessRoot: harness,
      runId: "test-run",
      planId: "plan-demo",
      cp: "CP1",
      cpSha: "sha-2",
      verdict,
      counterexample: "CP1 regressed",
    });

    const gate = evaluateVerificationGate({
      harnessRoot: harness,
      runId: "test-run",
      planId: "plan-demo",
      planFilePath: planPath,
    });
    expect(gate.ok).toBe(false);
    expect(gate.missing_checkpoints).toContain("CP1");

    const inspected = inspectVerification({
      harnessRoot: harness,
      runId: "test-run",
      planId: "plan-demo",
      planFilePath: planPath,
    });
    expect(inspected.gate?.missing_checkpoints).toContain("CP1");

    recordVerification({
      harnessRoot: harness,
      runId: "test-run",
      planId: "plan-demo",
      cp: "CP1",
      cpSha: "sha-3",
      verdict: "on-track",
      summary: "recovered",
    });
    const recovered = evaluateVerificationGate({
      harnessRoot: harness,
      runId: "test-run",
      planId: "plan-demo",
      planFilePath: planPath,
    });
    expect(recovered.missing_checkpoints).not.toContain("CP1");
  });
});
