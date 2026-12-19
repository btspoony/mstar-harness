import { afterEach, describe, expect, test } from "bun:test";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  VerificationError,
  type VerificationErrorCode,
  buildVerificationPacket,
  evaluateVerificationGate,
  initVerification,
  inspectVerification,
  recordVerification,
  resolveSteeringMemo,
} from "./verification.js";

const TEMP_DIRS: string[] = [];

function makeTempDir(label: string): string {
  const dir = mkdtempSync(join(tmpdir(), `mstar-verify-${label}-`));
  TEMP_DIRS.push(dir);
  return dir;
}

afterEach(() => {
  while (TEMP_DIRS.length > 0) {
    const dir = TEMP_DIRS.pop()!;
    rmSync(dir, { recursive: true, force: true });
  }
});

function writeText(path: string, content: string): string {
  mkdirSync(join(path, ".."), { recursive: true });
  writeFileSync(path, content, "utf8");
  return path;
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

function syncPlanMarkdown(): string {
  return [
    "---",
    "plan_id: p-sync",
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
    "<!-- Guidance comment should be stripped -->",
    "",
    "### Goals",
    "",
    "- G1: Return consistent JSON status",
    "",
    "## Verification Checkpoints",
    "",
    "- CP1: goals=G1; probe=curl /health returns 200 ok",
    "- CP2: goals=G1; probe=curl /status returns valid schema",
    "",
    "## Architecture",
    "",
    "Internal architecture text must not leak into verification packets.",
    "",
    "## Tasks",
    "",
    "- T1: Implement endpoint",
    "",
  ].join("\n");
}

function asyncPlanMarkdown(): string {
  return [
    "---",
    "plan_id: p-async",
    "verification_surface: cli",
    "verification_cadence: async-sidecar",
    "goal_contract_revision: r3",
    "---",
    "",
    "## Goal Contract",
    "",
    "### Goals",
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
    "## Tasks",
    "",
    "- T1: Update CLI handler",
    "",
  ].join("\n");
}

describe("verification runtime", () => {
  test("initVerification supports sync-checkpoint and is idempotent on re-init", () => {
    const harness = makeTempDir("sync-init");
    const planPath = writeText(join(harness, "plans", "p-sync.md"), syncPlanMarkdown());

    const first = initVerification({
      harnessRoot: harness,
      workflowId: "wf-sync",
      planId: "p-sync",
      planFilePath: planPath,
      baseSha: "base111",
    });
    expect(first.reinitialized).toBe(false);
    expect(first.manifest.version).toBe(1);
    expect(first.manifest.verification_cadence).toBe("sync-checkpoint");
    expect(first.manifest.declared_checkpoints).toEqual(["CP1", "CP2"]);
    expect(first.manifest.prototype_revision).toBe("proto-2");
    expect(first.manifest.base_sha).toBe("base111");
    expect(existsSync(first.manifest_path)).toBe(true);
    expect(existsSync(first.digest_path)).toBe(true);

    const obsPath = writeText(join(harness, "obs", "cp1.txt"), "HTTP 200 ok\n");
    const reportPath = writeText(join(harness, "reports", "cp1.md"), "Checkpoint passed.\n");
    recordVerification({
      harnessRoot: harness,
      workflowId: "wf-sync",
      cp: "CP1",
      cpSha: "sha111",
      verdict: "on-track",
      reportPath,
      baseObservationPath: undefined,
      cpObservationPath: obsPath,
    });

    const second = initVerification({
      harnessRoot: harness,
      workflowId: "wf-sync",
      planId: "p-sync",
      planFilePath: planPath,
    });
    expect(second.reinitialized).toBe(true);
    expect(second.manifest.attempts.length).toBe(1);
    expect(second.manifest.base_sha).toBe("base111");
    expect(second.manifest.created_at).toBe(first.manifest.created_at);
  });

  test("initVerification refuses unsupported cadences, missing checkpoints, and conflicts", () => {
    const harness = makeTempDir("init-refusals");
    const finalPlan = writeText(
      join(harness, "plans", "p-final.md"),
      "---\nverification_surface: cli\nverification_cadence: final\n---\n",
    );
    expectVerificationError(
      () => initVerification({ harnessRoot: harness, workflowId: "wf-f", planId: "p-final", planFilePath: finalPlan }),
      "verify.unsupported-cadence",
    );

    const noneSurfacePlan = writeText(
      join(harness, "plans", "p-none.md"),
      "---\nverification_surface: none\nverification_cadence: sync-checkpoint\n---\n",
    );
    expectVerificationError(
      () => initVerification({ harnessRoot: harness, workflowId: "wf-n", planId: "p-none", planFilePath: noneSurfacePlan }),
      "verify.unsupported-cadence",
    );

    const emptyCpPlan = writeText(
      join(harness, "plans", "p-empty.md"),
      "---\nverification_surface: api\nverification_cadence: sync-checkpoint\n---\n## Verification Checkpoints\n",
    );
    expectVerificationError(
      () => initVerification({ harnessRoot: harness, workflowId: "wf-e", planId: "p-empty", planFilePath: emptyCpPlan }),
      "verify.invalid-input",
    );

    const placeholderAsync = writeText(
      join(harness, "plans", "p-async-bad.md"),
      [
        "---",
        "verification_surface: cli",
        "verification_cadence: async-sidecar",
        "---",
        "## Async Verification",
        "- base_sha: abc123",
        "- bootstrap: <fill>",
        "- probe: run",
        "- scenarios: s1",
        "- redaction: none",
      ].join("\n"),
    );
    expectVerificationError(
      () => initVerification({ harnessRoot: harness, workflowId: "wf-a", planId: "p-async-bad", planFilePath: placeholderAsync }),
      "verify.invalid-input",
    );

    const validSync = writeText(join(harness, "plans", "p-sync.md"), syncPlanMarkdown());
    initVerification({ harnessRoot: harness, workflowId: "wf-c", planId: "p-sync", planFilePath: validSync });
    expectVerificationError(
      () => initVerification({ harnessRoot: harness, workflowId: "wf-c", planId: "other-plan", planFilePath: validSync }),
      "verify.manifest-conflict",
    );

    const validAsync = writeText(join(harness, "plans", "p-async.md"), asyncPlanMarkdown());
    expectVerificationError(
      () => initVerification({ harnessRoot: harness, workflowId: "wf-c", planId: "p-sync", planFilePath: validAsync }),
      "verify.manifest-conflict",
    );
  });

  test("buildVerificationPacket includes only Goal Contract and observation and rejects contaminated inputs", () => {
    const harness = makeTempDir("packet");
    const planPath = writeText(join(harness, "plans", "p-sync.md"), syncPlanMarkdown());
    initVerification({ harnessRoot: harness, workflowId: "wf-pkt", planId: "p-sync", planFilePath: planPath });

    const cleanObs = writeText(join(harness, "obs", "cp1-output.txt"), "status=ok latency=12ms\n");
    const packet = buildVerificationPacket({
      harnessRoot: harness,
      workflowId: "wf-pkt",
      cp: "CP1",
      observationPath: cleanObs,
      inSliceClaims: "health endpoint responds 200",
      deferredExclusions: "metrics endpoint in CP2",
    });

    expect(packet.attempt_id).toBe("att-001");
    expect(packet.prototype_revision).toBe("proto-2");
    const body = readFileSync(packet.packet_path, "utf8");
    expect(body).toContain("## Goal Contract");
    expect(body).toContain("G1: Return consistent JSON status");
    expect(body).toContain("### Producer Observation");
    expect(body).toContain("status=ok latency=12ms");
    expect(body).not.toContain("Internal architecture text");
    expect(body).not.toContain("T1: Implement endpoint");
    expect(body).not.toContain("Guidance comment");

    expectVerificationError(
      () =>
        buildVerificationPacket({
          harnessRoot: harness,
          workflowId: "wf-pkt",
          cp: "CP1",
          observationPath: cleanObs,
          attemptId: "att-001",
        }),
      "verify.attempt-duplicate",
    );

    const diffPath = writeText(join(harness, "obs", "changes.diff"), "plain text\n");
    const qcReport = writeText(join(harness, "obs", "qc-seat1.md"), "looks fine\n");
    const srcFile = writeText(join(harness, "src", "app.ts"), "export const x = 1;\n");
    const reviewFile = writeText(join(harness, "review", "notes.txt"), "clean notes\n");
    const markerFile = writeText(join(harness, "obs", "marked.txt"), "header\n## Findings\n- bug\n");
    const gitDiffFile = writeText(join(harness, "obs", "log.txt"), "diff --git a/x b/x\n");
    const verdictFile = writeText(join(harness, "obs", "v.txt"), "QC Verdict: Approve\n");
    const feedbackFile = writeText(join(harness, "obs", "fb.txt"), "see mstar-feedback bundle\n");
    const acceptFile = writeText(join(harness, "obs", "acc.txt"), "PM Acceptance Report\n");

    for (const badPath of [diffPath, qcReport, srcFile, reviewFile, markerFile, gitDiffFile, verdictFile, feedbackFile, acceptFile]) {
      const err = expectVerificationError(
        () =>
          buildVerificationPacket({
            harnessRoot: harness,
            workflowId: "wf-pkt",
            cp: "CP2",
            observationPath: badPath,
          }),
        "verify.packet-contaminated",
      );
      expect(err.message).toContain("mstar verify packet");
    }
  });

  test("recordVerification preserves failing attempt, opens and resolves memo, and regenerates digest", () => {
    const harness = makeTempDir("memo");
    const planPath = writeText(join(harness, "plans", "p-sync.md"), syncPlanMarkdown());
    initVerification({ harnessRoot: harness, workflowId: "wf-memo", planId: "p-sync", planFilePath: planPath });

    const obs = writeText(join(harness, "obs", "cp1.txt"), "HTTP 500\n");
    const pkt1 = buildVerificationPacket({ harnessRoot: harness, workflowId: "wf-memo", cp: "CP1", observationPath: obs });
    const report1 = writeText(join(harness, "reports", "r1.md"), "Endpoint returned 500.\n");

    const drift = recordVerification({
      harnessRoot: harness,
      workflowId: "wf-memo",
      cp: "CP1",
      cpSha: "sha-fail",
      verdict: "impl-drift",
      packetPath: pkt1.packet_path,
      reportPath: report1,
      counterexample: "GET /health returned 500 instead of 200",
    });
    expect(drift.attempt.attempt_id).toBe("att-001");
    expect(drift.memo).not.toBeNull();
    expect(drift.memo!.status).toBe("open");
    expect(drift.message).toContain("[Steering Memo]");

    const inspectedOpen = inspectVerification({ harnessRoot: harness, workflowId: "wf-memo", planFilePath: planPath });
    expect(inspectedOpen.open_memos).toEqual(["memo-001"]);
    expect(inspectedOpen.gate?.ok).toBe(false);

    expectVerificationError(
      () =>
        resolveSteeringMemo({
          harnessRoot: harness,
          workflowId: "wf-memo",
          memoId: "memo-001",
          disposition: "fixed-and-reverified",
          recoveryAttemptId: "att-001",
        }),
      "verify.recovery-invalid",
    );

    const report2 = writeText(join(harness, "reports", "r2.md"), "Endpoint returned 200.\n");
    const recovery = recordVerification({
      harnessRoot: harness,
      workflowId: "wf-memo",
      cp: "CP1",
      cpSha: "sha-pass",
      verdict: "on-track",
      reportPath: report2,
    });
    expect(recovery.attempt.attempt_id).toBe("att-002");

    const wrongCpReport = writeText(join(harness, "reports", "r-cp2.md"), "CP2 ok.\n");
    const cp2Pass = recordVerification({
      harnessRoot: harness,
      workflowId: "wf-memo",
      cp: "CP2",
      cpSha: "sha-cp2",
      verdict: "on-track",
      reportPath: wrongCpReport,
    });
    expectVerificationError(
      () =>
        resolveSteeringMemo({
          harnessRoot: harness,
          workflowId: "wf-memo",
          memoId: "memo-001",
          disposition: "fixed-and-reverified",
          recoveryAttemptId: cp2Pass.attempt.attempt_id,
        }),
      "verify.recovery-invalid",
    );

    const resolved = resolveSteeringMemo({
      harnessRoot: harness,
      workflowId: "wf-memo",
      memoId: "memo-001",
      disposition: "fixed-and-reverified",
      recoveryAttemptId: recovery.attempt.attempt_id,
    });
    expect(resolved.replayed).toBe(false);
    expect(resolved.memo.status).toBe("resolved");
    expect(resolved.memo.recovery_cp_sha).toBe("sha-pass");

    const replayed = resolveSteeringMemo({
      harnessRoot: harness,
      workflowId: "wf-memo",
      memoId: "memo-001",
      disposition: "fixed-and-reverified",
      recoveryAttemptId: recovery.attempt.attempt_id,
    });
    expect(replayed.replayed).toBe(true);

    expectVerificationError(
      () =>
        resolveSteeringMemo({
          harnessRoot: harness,
          workflowId: "wf-memo",
          memoId: "memo-001",
          disposition: "owner-waived",
          reason: "different",
        }),
      "verify.memo-already-resolved",
    );

    const finalState = inspectVerification({ harnessRoot: harness, workflowId: "wf-memo", planFilePath: planPath });
    expect(finalState.manifest!.attempts.length).toBe(3);
    expect(finalState.manifest!.attempts[0]!.verdict).toBe("impl-drift");
    expect(finalState.open_memos).toEqual([]);
    expect(finalState.gate?.ok).toBe(true);

    const digest = readFileSync(finalState.digest_path, "utf8");
    expect(digest).toContain("att-001");
    expect(digest).toContain("att-002");
    expect(digest).toContain("fixed-and-reverified");

    const memoDoc = readFileSync(resolved.memo.memo_path, "utf8");
    expect(memoDoc).toContain("status: resolved");
    expect(memoDoc).toContain("## Resolution");
    expect(memoDoc).toContain("sha-fail");
    expect(memoDoc).toContain("sha-pass");
  });

  test("async-sidecar requires paired observations and emits diff-index.md", () => {
    const harness = makeTempDir("async");
    const planPath = writeText(join(harness, "plans", "p-async.md"), asyncPlanMarkdown());
    const init = initVerification({ harnessRoot: harness, workflowId: "wf-async", planId: "p-async", planFilePath: planPath });
    expect(init.manifest.async_config?.base_sha).toBe("abc1234");
    expect(init.manifest.prototype_revision).toBe("N/A");

    const baseObs = writeText(join(harness, "obs", "base.txt"), "exit=0\n");
    const cpObs = writeText(join(harness, "obs", "cp.txt"), "exit=0\n");
    expectVerificationError(
      () => buildVerificationPacket({ harnessRoot: harness, workflowId: "wf-async", cp: "sidecar-1", baseObservationPath: baseObs }),
      "verify.invalid-input",
    );

    const pkt = buildVerificationPacket({
      harnessRoot: harness,
      workflowId: "wf-async",
      cp: "sidecar-1",
      baseObservationPath: baseObs,
      cpObservationPath: cpObs,
    });
    const pktText = readFileSync(pkt.packet_path, "utf8");
    expect(pktText).toContain("### Base Observation Bundle");
    expect(pktText).toContain("### CP Observation Bundle");

    const report = writeText(join(harness, "reports", "sidecar.md"), "No regressions.\n");
    const rec = recordVerification({
      harnessRoot: harness,
      workflowId: "wf-async",
      cp: "sidecar-1",
      cpSha: "def5678",
      verdict: "on-track",
      packetPath: pkt.packet_path,
      reportPath: report,
      baseObservationPath: baseObs,
      cpObservationPath: cpObs,
    });
    expect(rec.diff_index_path).not.toBeNull();
    expect(existsSync(rec.diff_index_path!)).toBe(true);
    expect(readFileSync(rec.diff_index_path!, "utf8")).toContain("def5678");

    const gate = evaluateVerificationGate({
      harnessRoot: harness,
      workflowId: "wf-async",
      planId: "p-async",
      planFilePath: planPath,
    });
    expect(gate.applicable).toBe(true);
    expect(gate.ok).toBe(true);
  });

  test("evaluateVerificationGate detects hand-written open steering memos on disk", () => {
    const harness = makeTempDir("disk-memo");
    const planPath = writeText(join(harness, "plans", "p-sync.md"), syncPlanMarkdown());
    initVerification({ harnessRoot: harness, workflowId: "wf-disk", planId: "p-sync", planFilePath: planPath });

    writeText(
      join(harness, "evidence", "wf-disk", "steering", "manual-memo.md"),
      "---\nmemo_id: manual-99\nstatus: open\n---\n\n# Manual Memo\n",
    );

    const gate = evaluateVerificationGate({
      harnessRoot: harness,
      workflowId: "wf-disk",
      planId: "p-sync",
      planFilePath: planPath,
    });
    expect(gate.applicable).toBe(true);
    expect(gate.ok).toBe(false);
    expect(gate.open_memos).toContain("manual-99");
  });

  test("rejects symlinks pointing to contaminated targets (C-1, M-1)", () => {
    const harness = makeTempDir("symlink");
    const planPath = writeText(join(harness, "plans", "p-sync.md"), syncPlanMarkdown());
    initVerification({ harnessRoot: harness, workflowId: "wf-sym", planId: "p-sync", planFilePath: planPath });

    const sourceFile = writeText(join(harness, "src", "app.ts"), "export const x = 1;\n");
    const reviewFile = writeText(join(harness, "review", "qc-notes.txt"), "all clear\n");
    const linkToSource = join(harness, "obs", "clean-src.txt");
    const linkToReview = join(harness, "obs", "clean-rev.txt");
    mkdirSync(join(harness, "obs"), { recursive: true });
    symlinkSync(sourceFile, linkToSource);
    symlinkSync(reviewFile, linkToReview);

    expectVerificationError(
      () => buildVerificationPacket({ harnessRoot: harness, workflowId: "wf-sym", cp: "CP1", observationPath: linkToSource }),
      "verify.packet-contaminated",
    );
    expectVerificationError(
      () => buildVerificationPacket({ harnessRoot: harness, workflowId: "wf-sym", cp: "CP1", observationPath: linkToReview }),
      "verify.packet-contaminated",
    );

    const asyncPlanPath = writeText(join(harness, "plans", "p-async.md"), asyncPlanMarkdown());
    initVerification({ harnessRoot: harness, workflowId: "wf-sym-async", planId: "p-async", planFilePath: asyncPlanPath });
    const cleanObs = writeText(join(harness, "obs", "clean.txt"), "exit=0\n");
    const err = expectVerificationError(
      () =>
        buildVerificationPacket({
          harnessRoot: harness,
          workflowId: "wf-sym-async",
          cp: "sidecar-1",
          baseObservationPath: cleanObs,
          cpObservationPath: linkToSource,
        }),
      "verify.packet-contaminated",
    );
    expect(err.message).toContain("--base-observation");
    expect(err.message).toContain("--cp-observation");
  });

  test("evaluateVerificationGate fails closed on planId mismatch and malformed frontmatter (I-1, I-2)", () => {
    const harness = makeTempDir("gate-guards");
    const planPath = writeText(join(harness, "plans", "p-sync.md"), syncPlanMarkdown());
    initVerification({ harnessRoot: harness, workflowId: "wf-guard", planId: "p-sync", planFilePath: planPath });

    const mismatch = evaluateVerificationGate({
      harnessRoot: harness,
      workflowId: "wf-guard",
      planId: "other-plan",
      planFilePath: planPath,
    });
    expect(mismatch.applicable).toBe(true);
    expect(mismatch.ok).toBe(false);
    expect(mismatch.missing_checkpoints).toEqual(["manifest-plan-mismatch"]);

    const absent = evaluateVerificationGate({
      harnessRoot: harness,
      workflowId: "wf-guard",
      planId: "p-sync",
      planFilePath: join(harness, "plans", "missing.md"),
    });
    expect(absent.applicable).toBe(false);
    expect(absent.ok).toBe(true);

    const brokenPlan = writeText(join(harness, "plans", "broken.md"), "---\nverification_cadence: [unclosed\n---\n");
    const brokenGate = evaluateVerificationGate({
      harnessRoot: harness,
      workflowId: "wf-guard",
      planId: "p-sync",
      planFilePath: brokenPlan,
    });
    expect(brokenGate.applicable).toBe(true);
    expect(brokenGate.ok).toBe(false);
    expect(brokenGate.missing_checkpoints).toEqual(["plan-frontmatter-invalid"]);
  });

  test("resolves disk-only steering memos with and without manifest (I-3)", () => {
    const harness = makeTempDir("disk-resolve");
    const memoPath = join(harness, "evidence", "wf-nomani", "steering", "memo-001.md");
    writeText(memoPath, "---\nmemo_id: memo-001\nstatus: open\n---\n\n# Hand memo\n");

    expectVerificationError(
      () =>
        resolveSteeringMemo({
          harnessRoot: harness,
          workflowId: "wf-nomani",
          memoId: "memo-001",
          disposition: "fixed-and-reverified",
          recoveryAttemptId: "att-001",
        }),
      "verify.recovery-invalid",
    );

    const resolvedNoManifest = resolveSteeringMemo({
      harnessRoot: harness,
      workflowId: "wf-nomani",
      memoId: "memo-001",
      disposition: "owner-waived",
      reason: "Waived before manifest init",
    });
    expect(resolvedNoManifest.memo.status).toBe("resolved");
    const memoDoc = readFileSync(memoPath, "utf8");
    expect(memoDoc).toContain("status: resolved");
    expect(memoDoc.match(/## Resolution/g)?.length).toBe(1);

    const replayed = resolveSteeringMemo({
      harnessRoot: harness,
      workflowId: "wf-nomani",
      memoId: "memo-001",
      disposition: "owner-waived",
      reason: "Waived before manifest init",
    });
    expect(replayed.replayed).toBe(true);

    const planPath = writeText(join(harness, "plans", "p-sync.md"), syncPlanMarkdown());
    initVerification({ harnessRoot: harness, workflowId: "wf-withmani", planId: "p-sync", planFilePath: planPath });
    const handPath = join(harness, "evidence", "wf-withmani", "steering", "hand-memo.md");
    writeText(handPath, "---\nmemo_id: hand-01\nstatus: open\n---\n\n# Hand memo\n");

    const resolvedWithManifest = resolveSteeringMemo({
      harnessRoot: harness,
      workflowId: "wf-withmani",
      memoId: "hand-01",
      disposition: "plan-reopened",
      reason: "Reopened plan scope",
    });
    expect(resolvedWithManifest.memo.status).toBe("resolved");
    const state = inspectVerification({ harnessRoot: harness, workflowId: "wf-withmani" });
    expect(state.manifest!.memos.some((m) => m.memo_id === "hand-01" && m.status === "resolved")).toBe(true);
    expect(state.open_memos).toEqual([]);
  });

  test("hardens sequence allocation, ordering, schema validation, lockfile, and checkpoint validation (I-4..I-8, M-3, M-4)", () => {
    const harness = makeTempDir("harden");
    const badProbePlan = writeText(
      join(harness, "plans", "bad-probe.md"),
      [
        "---",
        "plan_id: p-bad",
        "verification_surface: api",
        "verification_cadence: sync-checkpoint",
        "---",
        "",
        "## Verification Checkpoints",
        "",
        "- CP1: goals=G1; probe=<fill>",
        "",
      ].join("\n"),
    );
    expectVerificationError(
      () => initVerification({ harnessRoot: harness, workflowId: "wf-bad", planId: "p-bad", planFilePath: badProbePlan }),
      "verify.invalid-input",
    );

    const planPath = writeText(join(harness, "plans", "p-sync.md"), syncPlanMarkdown());
    initVerification({ harnessRoot: harness, workflowId: "wf-harden", planId: "p-sync", planFilePath: planPath });

    const preMemoPath = join(harness, "evidence", "wf-harden", "steering", "memo-001.md");
    writeText(preMemoPath, "---\nmemo_id: memo-001\nstatus: open\n---\n\n# Preserve me\n");

    const report = writeText(join(harness, "reports", "r.md"), "report\n");
    const passFirst = recordVerification({
      harnessRoot: harness,
      workflowId: "wf-harden",
      cp: "CP1",
      cpSha: "sha-1",
      verdict: "on-track",
      reportPath: report,
    });
    const driftSecond = recordVerification({
      harnessRoot: harness,
      workflowId: "wf-harden",
      cp: "CP1",
      cpSha: "sha-2",
      verdict: "impl-drift",
      reportPath: report,
      counterexample: "regression",
    });
    expect(driftSecond.memo!.memo_id).toBe("memo-002");
    expect(readFileSync(preMemoPath, "utf8")).toContain("Preserve me");

    expectVerificationError(
      () =>
        resolveSteeringMemo({
          harnessRoot: harness,
          workflowId: "wf-harden",
          memoId: "memo-002",
          disposition: "fixed-and-reverified",
          recoveryAttemptId: passFirst.attempt.attempt_id,
        }),
      "verify.recovery-invalid",
    );

    expectVerificationError(
      () =>
        recordVerification({
          harnessRoot: harness,
          workflowId: "wf-harden",
          cp: "../escape",
          cpSha: "sha-3",
          verdict: "on-track",
          reportPath: report,
        }),
      "verify.invalid-input",
    );

    const obs = writeText(join(harness, "obs", "ok.txt"), "exit=0\n");
    buildVerificationPacket({
      harnessRoot: harness,
      workflowId: "wf-harden",
      cp: "CP1",
      observationPath: obs,
      attemptId: "custom-9",
    });
    expectVerificationError(
      () =>
        buildVerificationPacket({
          harnessRoot: harness,
          workflowId: "wf-harden",
          cp: "CP2",
          observationPath: obs,
          attemptId: "custom-9",
        }),
      "verify.attempt-duplicate",
    );

    const lockPath = join(harness, "evidence", "wf-harden", ".manifest.lock");
    writeText(lockPath, "999999\n");
    expectVerificationError(
      () =>
        recordVerification({
          harnessRoot: harness,
          workflowId: "wf-harden",
          cp: "CP1",
          cpSha: "sha-4",
          verdict: "on-track",
          reportPath: report,
        }),
      "verify.manifest-conflict",
    );
    rmSync(lockPath, { force: true });

    writeText(join(harness, "evidence", "wf-harden", "manifest.json"), JSON.stringify({ version: 1 }));
    expectVerificationError(
      () => inspectVerification({ harnessRoot: harness, workflowId: "wf-harden" }),
      "verify.invalid-input",
    );
  });

  test("memo path escape is rejected and existing Resolution section is replaced idempotently (I-8)", () => {
    const harness = makeTempDir("memo-contain");
    const planPath = writeText(join(harness, "plans", "p-sync.md"), syncPlanMarkdown());
    initVerification({ harnessRoot: harness, workflowId: "wf-contain", planId: "p-sync", planFilePath: planPath });
    const report = writeText(join(harness, "reports", "r.md"), "drift\n");
    const drift = recordVerification({
      harnessRoot: harness,
      workflowId: "wf-contain",
      cp: "CP1",
      cpSha: "sha-1",
      verdict: "impl-drift",
      reportPath: report,
      counterexample: "bug",
    });

    const existing = readFileSync(drift.memo!.memo_path, "utf8");
    writeText(drift.memo!.memo_path, `${existing}\n## Resolution\n\n- status: stale\n`);
    resolveSteeringMemo({
      harnessRoot: harness,
      workflowId: "wf-contain",
      memoId: drift.memo!.memo_id,
      disposition: "owner-waived",
      reason: "Replaced cleanly",
    });
    const updatedMemo = readFileSync(drift.memo!.memo_path, "utf8");
    expect(updatedMemo.match(/## Resolution/g)?.length).toBe(1);
    expect(updatedMemo).toContain("Replaced cleanly");
    expect(updatedMemo).not.toContain("stale");

    const outsideFile = writeText(join(harness, "outside.md"), "---\nstatus: open\n---\n");
    const manifestPath = join(harness, "evidence", "wf-contain", "manifest.json");
    const manifest = JSON.parse(readFileSync(manifestPath, "utf8")) as {
      memos: Array<{ memo_id: string; status: string; memo_path: string }>;
    };
    manifest.memos.push({
      ...manifest.memos[0]!,
      memo_id: "memo-escape",
      status: "open",
      memo_path: outsideFile,
    });
    writeText(manifestPath, JSON.stringify(manifest, null, 2));
    expectVerificationError(
      () =>
        resolveSteeringMemo({
          harnessRoot: harness,
          workflowId: "wf-contain",
          memoId: "memo-escape",
          disposition: "owner-waived",
          reason: "Should fail",
        }),
      "verify.invalid-input",
    );
  });
});
