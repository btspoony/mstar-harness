import { afterEach, describe, expect, test } from "bun:test";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { executeCommand, isCoordinatorSeatCommand } from "../index.js";
import { foldedFamilyToolName } from "../coordinator-seat.js";
import type { CommandEnvelope, InvocationContext } from "../types.js";

const tempDirs: string[] = [];

afterEach(() => {
  for (const dir of tempDirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

function fixture(): {
  root: string;
  harness: string;
  syncPlan: string;
  asyncPlan: string;
  finalPlan: string;
  obsFile: string;
  baseObsFile: string;
  cpObsFile: string;
  contaminatedObs: string;
  reportFile: string;
  recoveryReportFile: string;
} {
  const root = mkdtempSync(path.join(os.tmpdir(), "mstar-verify-family-"));
  tempDirs.push(root);
  const harness = path.join(root, ".mstar");
  const syncPlan = path.join(root, "sync-plan.md");
  const asyncPlan = path.join(root, "async-plan.md");
  const finalPlan = path.join(root, "final-plan.md");
  const obsFile = path.join(root, "obs-cp1.txt");
  const baseObsFile = path.join(root, "base-obs.txt");
  const cpObsFile = path.join(root, "cp-obs.txt");
  const contaminatedObs = path.join(root, "contaminated.diff");
  const reportFile = path.join(root, "verify-report.md");
  const recoveryReportFile = path.join(root, "verify-recovery.md");

  writeFileSync(
    syncPlan,
    [
      "---",
      "verification_cadence: sync-checkpoint",
      "verification_surface: cli",
      "goal_contract_revision: gc-1",
      "prototype_revision: proto-1",
      "---",
      "",
      "# Sync Plan",
      "",
      "## Goal Contract",
      "",
      "Users can run verify init and record clean verdicts.",
      "",
      "## Verification Checkpoints",
      "",
      "- CP1: Initialization and packet output",
      "- CP2: Steering Memo lifecycle",
      "",
    ].join("\n"),
    "utf8",
  );
  writeFileSync(
    asyncPlan,
    [
      "---",
      "verification_cadence: async-sidecar",
      "verification_surface: api",
      "goal_contract_revision: gc-2",
      "---",
      "",
      "# Async Plan",
      "",
      "## Goal Contract",
      "",
      "Sidecar compares baseline and checkpoint observations.",
      "",
      "## Async Verification",
      "",
      "- base_sha: abc123",
      "- bootstrap: bun install",
      "- probe: bun test",
      "- scenarios: smoke",
      "- redaction: default",
      "",
    ].join("\n"),
    "utf8",
  );
  writeFileSync(
    finalPlan,
    [
      "---",
      "verification_cadence: final",
      "verification_surface: cli",
      "---",
      "",
      "# Final Plan",
      "",
    ].join("\n"),
    "utf8",
  );
  writeFileSync(obsFile, "runtime output: status ok\n", "utf8");
  writeFileSync(baseObsFile, "baseline output: 200 ok\n", "utf8");
  writeFileSync(cpObsFile, "checkpoint output: 200 ok with field\n", "utf8");
  writeFileSync(contaminatedObs, "diff --git a/x.ts b/x.ts\n@@ -1 +1 @@\n", "utf8");
  writeFileSync(reportFile, "independent check observed output\n", "utf8");
  writeFileSync(recoveryReportFile, "re-verified output matches goal contract\n", "utf8");

  return {
    root,
    harness,
    syncPlan,
    asyncPlan,
    finalPlan,
    obsFile,
    baseObsFile,
    cpObsFile,
    contaminatedObs,
    reportFile,
    recoveryReportFile,
  };
}

function invocation(cwd: string, controlRoot: string | null = null): InvocationContext {
  return {
    cwd,
    controlRoot,
    versions: { engine: null, cli: "test", plugin: null, host: null, platform: "test" },
    signal: new AbortController().signal,
    effects: {
      async readInput() { return ""; },
      async spawn() { throw new Error("verify verbs must not spawn a process"); },
      async startDashboard() { throw new Error("dashboard is unavailable in this test"); },
      async openBrowser() { throw new Error("browser is unavailable in this test"); },
      writeStderr() {},
    },
  };
}

function dataOf(envelope: CommandEnvelope): Record<string, unknown> {
  if (!("data" in envelope) || envelope.data === null || typeof envelope.data !== "object" || Array.isArray(envelope.data)) {
    return {};
  }
  return envelope.data as Record<string, unknown>;
}

describe("verify command family", () => {
  test("verify.init initializes sync and async plans and refuses final cadence", async () => {
    const f = fixture();
    const ctx = invocation(f.root);

    const syncRes = await executeCommand("verify.init", {
      workflow: "wf-sync",
      plan: "plan-sync",
      planFile: f.syncPlan,
      harness: f.harness,
    }, ctx);
    expect(syncRes.status).toBe("ok");
    const syncData = dataOf(syncRes);
    const syncManifest = syncData.manifest as { verification_cadence: string; declared_checkpoints: string[] };
    expect(syncManifest.verification_cadence).toBe("sync-checkpoint");
    expect(syncManifest.declared_checkpoints).toEqual(["CP1", "CP2"]);

    const asyncRes = await executeCommand("verify.init", {
      workflow: "wf-async",
      plan: "plan-async",
      planFile: f.asyncPlan,
      baseSha: "def456",
      harness: f.harness,
    }, ctx);
    expect(asyncRes.status).toBe("ok");
    const asyncManifest = dataOf(asyncRes).manifest as { verification_cadence: string; base_sha: string };
    expect(asyncManifest.verification_cadence).toBe("async-sidecar");
    expect(asyncManifest.base_sha).toBe("def456");

    const finalRes = await executeCommand("verify.init", {
      workflow: "wf-final",
      plan: "plan-final",
      planFile: f.finalPlan,
      harness: f.harness,
    }, ctx);
    expect(finalRes.status).toBe("refused");
    expect(finalRes.code).toBe("verify.unsupported-cadence");
    expect(finalRes.exitCode).toBe(1);
  });

  test("verify.packet builds a clean blind packet and refuses contaminated input", async () => {
    const f = fixture();
    const ctx = invocation(f.root);
    await executeCommand("verify.init", {
      workflow: "wf-pkt",
      plan: "plan-sync",
      planFile: f.syncPlan,
      harness: f.harness,
    }, ctx);

    const okRes = await executeCommand("verify.packet", {
      workflow: "wf-pkt",
      cp: "CP1",
      observation: f.obsFile,
      inSlice: "init output",
      deferred: "CP2",
      harness: f.harness,
    }, ctx);
    expect(okRes.status).toBe("ok");
    const packetPath = String(dataOf(okRes).packet_path);
    const packetContent = readFileSync(packetPath, "utf8");
    expect(packetContent).toContain("## Goal Contract");
    expect(packetContent).toContain("runtime output: status ok");

    const badRes = await executeCommand("verify.packet", {
      workflow: "wf-pkt",
      cp: "CP1",
      observation: f.contaminatedObs,
      harness: f.harness,
    }, ctx);
    expect(badRes.status).toBe("refused");
    expect(badRes.code).toBe("verify.packet-contaminated");
    expect(badRes.exitCode).toBe(1);
  });

  test("verify.record appends attempts and opens Steering Memos on drift", async () => {
    const f = fixture();
    const ctx = invocation(f.root);
    await executeCommand("verify.init", {
      workflow: "wf-rec",
      plan: "plan-sync",
      planFile: f.syncPlan,
      harness: f.harness,
    }, ctx);

    const driftRes = await executeCommand("verify.record", {
      workflow: "wf-rec",
      cp: "CP1",
      cpSha: "sha-1",
      verdict: "impl-drift",
      report: f.reportFile,
      counterexample: "output missed header",
      harness: f.harness,
    }, ctx);
    expect(driftRes.status).toBe("ok");
    const driftData = dataOf(driftRes);
    const attempt = driftData.attempt as { attempt_id: string; verdict: string };
    const memo = driftData.memo as { memo_id: string; status: string };
    expect(attempt.attempt_id).toBe("att-001");
    expect(attempt.verdict).toBe("impl-drift");
    expect(memo.memo_id).toBe("memo-001");
    expect(memo.status).toBe("open");

    const dupRes = await executeCommand("verify.record", {
      workflow: "wf-rec",
      cp: "CP1",
      cpSha: "sha-2",
      verdict: "on-track",
      report: f.recoveryReportFile,
      attemptId: "att-001",
      harness: f.harness,
    }, ctx);
    expect(dupRes.status).toBe("refused");
    expect(dupRes.code).toBe("verify.attempt-duplicate");
  });

  test("verify.resolve-memo refuses invalid recovery and accepts same-CP on-track recovery", async () => {
    const f = fixture();
    const ctx = invocation(f.root);
    await executeCommand("verify.init", {
      workflow: "wf-res",
      plan: "plan-sync",
      planFile: f.syncPlan,
      harness: f.harness,
    }, ctx);

    const driftRes = await executeCommand("verify.record", {
      workflow: "wf-res",
      cp: "CP1",
      cpSha: "sha-1",
      verdict: "impl-drift",
      report: f.reportFile,
      counterexample: "missing header",
      harness: f.harness,
    }, ctx);
    const memoId = (dataOf(driftRes).memo as { memo_id: string }).memo_id;

    const cp2Pass = await executeCommand("verify.record", {
      workflow: "wf-res",
      cp: "CP2",
      cpSha: "sha-2",
      verdict: "on-track",
      report: f.recoveryReportFile,
      harness: f.harness,
    }, ctx);
    const cp2AttemptId = (dataOf(cp2Pass).attempt as { attempt_id: string }).attempt_id;

    const wrongCpRes = await executeCommand("verify.resolve-memo", {
      workflow: "wf-res",
      memo: memoId,
      disposition: "fixed-and-reverified",
      recoveryAttempt: cp2AttemptId,
      harness: f.harness,
    }, ctx);
    expect(wrongCpRes.status).toBe("refused");
    expect(wrongCpRes.code).toBe("verify.recovery-invalid");

    const cp1Pass = await executeCommand("verify.record", {
      workflow: "wf-res",
      cp: "CP1",
      cpSha: "sha-3",
      verdict: "on-track",
      report: f.recoveryReportFile,
      harness: f.harness,
    }, ctx);
    const cp1AttemptId = (dataOf(cp1Pass).attempt as { attempt_id: string }).attempt_id;

    const resolved = await executeCommand("verify.resolve-memo", {
      workflow: "wf-res",
      memo: memoId,
      disposition: "fixed-and-reverified",
      recoveryAttempt: cp1AttemptId,
      harness: f.harness,
    }, ctx);
    expect(resolved.status).toBe("ok");
    const resolvedMemo = dataOf(resolved).memo as { status: string; recovery_attempt_id: string };
    expect(resolvedMemo.status).toBe("resolved");
    expect(resolvedMemo.recovery_attempt_id).toBe(cp1AttemptId);
  });

  test("verify.status reports open memos and missing checkpoints", async () => {
    const f = fixture();
    const ctx = invocation(f.root);
    await executeCommand("verify.init", {
      workflow: "wf-stat",
      plan: "plan-sync",
      planFile: f.syncPlan,
      harness: f.harness,
    }, ctx);
    await executeCommand("verify.record", {
      workflow: "wf-stat",
      cp: "CP1",
      cpSha: "sha-1",
      verdict: "impl-drift",
      report: f.reportFile,
      harness: f.harness,
    }, ctx);

    const statusRes = await executeCommand("verify.status", {
      workflow: "wf-stat",
      planFile: f.syncPlan,
      harness: f.harness,
    }, ctx);
    expect(statusRes.status).toBe("ok");
    const statusData = dataOf(statusRes);
    expect(statusData.exists).toBe(true);
    expect(statusData.open_memos).toEqual(["memo-001"]);
    const gate = statusData.gate as { ok: boolean; missing_checkpoints: string[] };
    expect(gate.ok).toBe(false);
    expect(gate.missing_checkpoints).toEqual(["CP1", "CP2"]);
  });

  test("rejects invalid input with usage exit code 2 and classifies all verify verbs as non-seat", async () => {
    const f = fixture();
    const ctx = invocation(f.root);

    const badVerdict = await executeCommand("verify.record", {
      workflow: "wf-bad",
      cp: "CP1",
      cpSha: "sha-1",
      verdict: "looks-fine",
      report: f.reportFile,
      harness: f.harness,
    }, ctx);
    expect(badVerdict.status).toBe("usage");
    expect(badVerdict.exitCode).toBe(2);

    const relativePlan = await executeCommand("verify.init", {
      workflow: "wf-bad",
      plan: "plan-sync",
      planFile: "relative/plan.md",
      harness: f.harness,
    }, ctx);
    expect(relativePlan.status).toBe("usage");
    expect(relativePlan.exitCode).toBe(2);

    expect(foldedFamilyToolName("verify")).toBe("mstar_verify");
    for (const verb of ["init", "packet", "record", "resolve-memo", "status"]) {
      expect(isCoordinatorSeatCommand(`verify.${verb}`)).toBe(false);
    }
  });
});
