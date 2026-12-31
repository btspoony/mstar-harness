import { afterEach, describe, expect, test } from "bun:test";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  VerificationError,
  buildVerificationPacket,
  evaluateVerificationGate,
  initVerification,
  inspectVerification,
  recordVerification,
  resolveSteeringMemo,
} from "../src/domains/run/verification.js";

const TEMP_DIRS: string[] = [];

function makeTempDir(label: string): string {
  const dir = mkdtempSync(join(tmpdir(), `mstar-verify-revisions-${label}-`));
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

// see packages/engine/src/domains/run/verification.ts - plan with a goal item and one checkpoint, used for revision propagation checks.
function revisionPlan(goalRevision: string, prototypeRevision: string, planId = "plan-demo"): string {
  return [
    "---",
    `plan_id: ${planId}`,
    "verification_surface: api",
    "verification_cadence: sync-checkpoint",
    `goal_contract_revision: ${goalRevision}`,
    `goal_contract_confirmed_revision: ${goalRevision}`,
    `prototype_revision: ${prototypeRevision}`,
    "---",
    "",
    "# Plan",
    "",
    "## Goal Contract",
    "",
    "### Expected behavior change",
    "",
    "- G1: Health endpoint returns 200 ok",
    "",
    "## Verification Checkpoints",
    "",
    "- CP1: goals=G1; probe=curl /health returns 200 ok",
    "",
  ].join("\n");
}

function attemptRevisions(attempt: unknown): Record<string, unknown> {
  return attempt as unknown as Record<string, unknown>;
}

function expectVerificationError(fn: () => unknown): VerificationError {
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

describe("verification revision propagation (r1->r2 / p1->p2)", () => {
  test("advances prototype and goal contract revisions, invalidates old attempts, and refuses regressions", () => {
    const harness = makeTempDir("propagation");
    const planPath = join(harness, "plans", "plan-demo.md");
    writeText(planPath, revisionPlan("r1", "p1"));

    const initial = initVerification({
      harnessRoot: harness,
      runId: "test-run",
      planId: "plan-demo",
      planFilePath: planPath,
      prototypeRevision: "p1",
    });
    expect(initial.manifest.goal_contract_revision).toBe("r1");
    expect(initial.manifest.prototype_revision).toBe("p1");

    const firstAttempt = recordVerification({
      harnessRoot: harness,
      runId: "test-run",
      planId: "plan-demo",
      cp: "CP1",
      cpSha: "sha-1",
      verdict: "on-track",
      summary: "verified at r1/p1",
    });
    expect(attemptRevisions(firstAttempt.attempt).goal_contract_revision).toBe("r1");
    expect(attemptRevisions(firstAttempt.attempt).prototype_revision).toBe("p1");

    const gateAtR1P1 = evaluateVerificationGate({
      harnessRoot: harness,
      runId: "test-run",
      planId: "plan-demo",
      planFilePath: planPath,
    });
    expect(gateAtR1P1.ok).toBe(true);
    expect(gateAtR1P1.missing_checkpoints).toEqual([]);

    // see packages/engine/src/domains/run/verification.ts - forward prototype advance p1 -> p2 must not raise verify.manifest-conflict.
    writeText(planPath, revisionPlan("r1", "p2"));
    const advancedPrototype = initVerification({
      harnessRoot: harness,
      runId: "test-run",
      planId: "plan-demo",
      planFilePath: planPath,
      prototypeRevision: "p2",
    });
    expect(advancedPrototype.manifest.prototype_revision).toBe("p2");
    expect(advancedPrototype.manifest.goal_contract_revision).toBe("r1");

    const gateAfterPrototypeAdvance = evaluateVerificationGate({
      harnessRoot: harness,
      runId: "test-run",
      planId: "plan-demo",
      planFilePath: planPath,
    });
    expect(gateAfterPrototypeAdvance.ok).toBe(false);
    expect(gateAfterPrototypeAdvance.missing_checkpoints).toContain("CP1");

    const secondAttempt = recordVerification({
      harnessRoot: harness,
      runId: "test-run",
      planId: "plan-demo",
      cp: "CP1",
      cpSha: "sha-2",
      verdict: "on-track",
      summary: "verified at r1/p2",
    });
    expect(attemptRevisions(secondAttempt.attempt).goal_contract_revision).toBe("r1");
    expect(attemptRevisions(secondAttempt.attempt).prototype_revision).toBe("p2");

    // see packages/engine/src/domains/run/verification.ts - forward goal contract advance r1 -> r2.
    writeText(planPath, revisionPlan("r2", "p2"));
    const advancedGoal = initVerification({
      harnessRoot: harness,
      runId: "test-run",
      planId: "plan-demo",
      planFilePath: planPath,
      prototypeRevision: "p2",
    });
    expect(advancedGoal.manifest.goal_contract_revision).toBe("r2");
    expect(advancedGoal.manifest.prototype_revision).toBe("p2");

    const gateAfterGoalAdvance = evaluateVerificationGate({
      harnessRoot: harness,
      runId: "test-run",
      planId: "plan-demo",
      planFilePath: planPath,
    });
    expect(gateAfterGoalAdvance.ok).toBe(false);
    expect(gateAfterGoalAdvance.missing_checkpoints).toContain("CP1");

    // see packages/engine/src/domains/run/verification.ts - historical attempts stay preserved in attempts[].
    const inspectedBeforeFresh = inspectVerification({ harnessRoot: harness, runId: "test-run", planId: "plan-demo" });
    expect(inspectedBeforeFresh.manifest?.attempts.length).toBe(2);

    const freshAttempt = recordVerification({
      harnessRoot: harness,
      runId: "test-run",
      planId: "plan-demo",
      cp: "CP1",
      cpSha: "sha-3",
      verdict: "on-track",
      summary: "verified at r2/p2",
    });
    expect(attemptRevisions(freshAttempt.attempt).goal_contract_revision).toBe("r2");
    expect(attemptRevisions(freshAttempt.attempt).prototype_revision).toBe("p2");

    const gateAtR2P2 = evaluateVerificationGate({
      harnessRoot: harness,
      runId: "test-run",
      planId: "plan-demo",
      planFilePath: planPath,
    });
    expect(gateAtR2P2.ok).toBe(true);
    expect(gateAtR2P2.missing_checkpoints).toEqual([]);

    const inspectedAfterFresh = inspectVerification({ harnessRoot: harness, runId: "test-run", planId: "plan-demo" });
    expect(inspectedAfterFresh.manifest?.attempts.length).toBe(3);

    // see packages/engine/src/domains/run/verification.ts - backward prototype regression p2 -> p1 is refused and leaves the manifest unchanged.
    writeText(planPath, revisionPlan("r2", "p1"));
    expectVerificationError(() =>
      initVerification({
        harnessRoot: harness,
        runId: "test-run",
        planId: "plan-demo",
        planFilePath: planPath,
        prototypeRevision: "p1",
      }),
    );
    expect(inspectVerification({ harnessRoot: harness, runId: "test-run", planId: "plan-demo" }).manifest?.prototype_revision).toBe("p2");

    // see packages/engine/src/domains/run/verification.ts - backward goal contract regression r2 -> r1 is refused and leaves the manifest unchanged.
    writeText(planPath, revisionPlan("r1", "p2"));
    expectVerificationError(() =>
      initVerification({
        harnessRoot: harness,
        runId: "test-run",
        planId: "plan-demo",
        planFilePath: planPath,
        prototypeRevision: "p2",
      }),
    );
    expect(inspectVerification({ harnessRoot: harness, runId: "test-run", planId: "plan-demo" }).manifest?.goal_contract_revision).toBe("r2");
  });

  test("buildVerificationPacket refuses a stale manifest revision and names the recovery command", () => {
    const harness = makeTempDir("packet-stale");
    const planPath = join(harness, "plans", "plan-demo.md");
    writeText(planPath, revisionPlan("r1", "p1"));
    initVerification({
      harnessRoot: harness,
      runId: "test-run",
      planId: "plan-demo",
      planFilePath: planPath,
      prototypeRevision: "p1",
    });

    // see packages/engine/src/domains/run/verification.ts - plan advances to r2 without re-running verify init.
    writeText(planPath, revisionPlan("r2", "p1"));
    const refused = expectVerificationError(() =>
      buildVerificationPacket({
        harnessRoot: harness,
        runId: "test-run",
        planId: "plan-demo",
        cp: "CP1",
        observationText: "probe: curl /health returns 200 ok",
      }),
    );
    const text = errorText(refused);
    expect(text).toContain("mstar verify init --run test-run --plan plan-demo");

    // see packages/engine/src/domains/run/verification.ts - re-running init advances the manifest, after which the packet header carries the current revision.
    const reinitialized = initVerification({
      harnessRoot: harness,
      runId: "test-run",
      planId: "plan-demo",
      planFilePath: planPath,
      prototypeRevision: "p1",
    });
    expect(reinitialized.manifest.goal_contract_revision).toBe("r2");
    const packet = buildVerificationPacket({
      harnessRoot: harness,
      runId: "test-run",
      planId: "plan-demo",
      cp: "CP1",
      observationText: "probe: curl /health returns 200 ok",
    });
    expect(packet.goal_contract_revision).toBe("r2");
    const packetBody = readFileSync(packet.packet_path, "utf8");
    expect(packetBody).toContain("- goal_contract_revision: r2");
    expect(packetBody).not.toContain("- goal_contract_revision: r1");
  });

  test("Direct Contract --run <slug> operations work without a run ledger", () => {
    const harness = makeTempDir("direct-contract");
    const ledgerPath = join(harness, "runs", "test-run", "ledger.json");
    expect(existsSync(ledgerPath)).toBe(false);

    const init = initVerification({ harnessRoot: harness, runId: "test-run" });
    expect(init.manifest.verification_cadence).toBe("ad-hoc");

    const first = recordVerification({
      harnessRoot: harness,
      runId: "test-run",
      cp: "CP1",
      cpSha: "sha-1",
      verdict: "on-track",
      summary: "initial check",
    });
    expect(first.attempt.verdict).toBe("on-track");

    const packet = buildVerificationPacket({
      harnessRoot: harness,
      runId: "test-run",
      cp: "CP1",
      observationText: "probe: curl /health returns 200 ok",
    });
    expect(existsSync(packet.packet_path)).toBe(true);

    const drift = recordVerification({
      harnessRoot: harness,
      runId: "test-run",
      cp: "CP1",
      cpSha: "sha-2",
      verdict: "impl-drift",
      counterexample: "CP1 drifted",
    });
    expect(drift.memo).not.toBeNull();

    recordVerification({
      harnessRoot: harness,
      runId: "test-run",
      cp: "CP1",
      cpSha: "sha-3",
      verdict: "on-track",
      summary: "re-verified",
    });

    const resolved = resolveSteeringMemo({
      harnessRoot: harness,
      runId: "test-run",
      memoId: drift.memo!.memo_id,
      disposition: "fixed-and-reverified",
    });
    expect(resolved.memo.status).toBe("resolved");

    const inspected = inspectVerification({ harnessRoot: harness, runId: "test-run" });
    expect(inspected.exists).toBe(true);
    expect(inspected.open_memos).toEqual([]);
    expect(existsSync(ledgerPath)).toBe(false);
  });
});
