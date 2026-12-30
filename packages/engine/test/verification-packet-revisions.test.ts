import { afterEach, describe, expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  VerificationError,
  buildVerificationPacket,
  initVerification,
  inspectVerification,
  recordVerification,
} from "../src/domains/run/verification.js";

const TEMP_DIRS: string[] = [];

afterEach(() => {
  while (TEMP_DIRS.length > 0) rmSync(TEMP_DIRS.pop()!, { recursive: true, force: true });
});

function makeTempDir(label: string): string {
  const dir = mkdtempSync(join(tmpdir(), `mstar-verify-packet-revisions-${label}-`));
  TEMP_DIRS.push(dir);
  return dir;
}

function writeText(filePath: string, content: string): string {
  mkdirSync(join(filePath, ".."), { recursive: true });
  writeFileSync(filePath, content, "utf8");
  return filePath;
}

function revisionPlan(goalRevision: string, prototypeRevision: string): string {
  return [
    "---",
    "plan_id: plan-demo",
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

describe("verify record refuses packets built at superseded manifest revisions", () => {
  test("old r1/p1 packet cannot be recorded after the manifest advances to r2/p2", () => {
    const harness = makeTempDir("stale-packet");
    const planPath = join(harness, "plans", "plan-demo.md");
    writeText(planPath, revisionPlan("r1", "p1"));
    initVerification({
      harnessRoot: harness,
      runId: "test-run",
      planId: "plan-demo",
      planFilePath: planPath,
      prototypeRevision: "p1",
    });
    const oldPacket = buildVerificationPacket({
      harnessRoot: harness,
      runId: "test-run",
      planId: "plan-demo",
      cp: "CP1",
      observationText: "probe: curl /health returns 200 ok",
    });
    expect(oldPacket.goal_contract_revision).toBe("r1");
    expect(oldPacket.prototype_revision).toBe("p1");

    writeText(planPath, revisionPlan("r2", "p2"));
    const advanced = initVerification({
      harnessRoot: harness,
      runId: "test-run",
      planId: "plan-demo",
      planFilePath: planPath,
      prototypeRevision: "p2",
    });
    expect(advanced.manifest.goal_contract_revision).toBe("r2");
    expect(advanced.manifest.prototype_revision).toBe("p2");

    let caught: unknown;
    try {
      recordVerification({
        harnessRoot: harness,
        runId: "test-run",
        planId: "plan-demo",
        cp: "CP1",
        cpSha: "sha-old",
        verdict: "on-track",
        summary: "stale packet replay",
        packetPath: oldPacket.packet_path,
      });
    } catch (error) {
      caught = error;
    }
    expect(caught).toBeInstanceOf(VerificationError);
    const err = caught as VerificationError;
    expect(err.code).toBe("verify.packet-contaminated");
    const recovery = typeof err.details.recovery === "string" ? err.details.recovery : "";
    expect(recovery).toContain("mstar verify packet");
    expect(`${err.message}\n${recovery}`).toContain("mstar verify packet");
    expect(inspectVerification({ harnessRoot: harness, runId: "test-run", planId: "plan-demo" }).manifest?.attempts.length).toBe(0);

    const freshPacket = buildVerificationPacket({
      harnessRoot: harness,
      runId: "test-run",
      planId: "plan-demo",
      cp: "CP1",
      observationText: "probe: curl /health returns 200 ok at r2/p2",
    });
    const recorded = recordVerification({
      harnessRoot: harness,
      runId: "test-run",
      planId: "plan-demo",
      cp: "CP1",
      cpSha: "sha-new",
      verdict: "on-track",
      summary: "verified at r2/p2",
      packetPath: freshPacket.packet_path,
    });
    expect(recorded.attempt.goal_contract_revision).toBe("r2");
    expect(recorded.attempt.prototype_revision).toBe("p2");
  });
});
