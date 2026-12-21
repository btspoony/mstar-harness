import { afterEach, describe, expect, test } from "bun:test";
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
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
    "- CP1: goals=G1; probe=curl /health returns 200 ok; deferred=metrics",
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
  test("initVerification supports plan-backed defaults and idempotent re-init", () => {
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
    expect(first.warnings).toEqual([]);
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

  test("initVerification derives plan_id from planFilePath when planId is omitted", () => {
    const harness = makeTempDir("derived-plan-id");
    const planPath = writeText(join(harness, "plans", "p-sync.md"), syncPlanMarkdown());

    const fromFrontmatter = initVerification({
      harnessRoot: harness,
      workflowId: "wf-derived-plan-id",
      planFilePath: planPath,
    });
    expect(fromFrontmatter.manifest.plan_id).toBe("p-sync");
    expect(fromFrontmatter.manifest.plan_path.endsWith(join("plans", "p-sync.md"))).toBe(true);
    expect(fromFrontmatter.manifest.verification_cadence).toBe("sync-checkpoint");
    expect(fromFrontmatter.manifest.declared_checkpoints).toEqual(["CP1", "CP2"]);
    expect(fromFrontmatter.warnings).toEqual([]);

    const noPlanIdPlan = writeText(
      join(harness, "plans", "custom-plan.md"),
      "---\nverification_surface: api\nverification_cadence: sync-checkpoint\n---\n## Verification Checkpoints\n- CP1: probe ok\n",
    );
    const fromBasename = initVerification({
      harnessRoot: harness,
      workflowId: "wf-derived-basename",
      planFilePath: noPlanIdPlan,
    });
    expect(fromBasename.manifest.plan_id).toBe("custom-plan");
    expect(fromBasename.manifest.declared_checkpoints).toEqual(["CP1"]);

    expectVerificationError(
      () =>
        initVerification({
          harnessRoot: harness,
          workflowId: "wf-missing-derived",
          planFilePath: join(harness, "plans", "does-not-exist.md"),
        }),
      "verify.invalid-input",
    );
  });

  test("initVerification reads <harness>/plans/<planId>.md by default and keeps missing-plan goals ad-hoc", () => {
    const harness = makeTempDir("default-plan");
    writeText(join(harness, "plans", "p-sync.md"), syncPlanMarkdown());

    const planBacked = initVerification({
      harnessRoot: harness,
      workflowId: "wf-default",
      planId: "p-sync",
    });
    expect(planBacked.manifest.plan_id).toBe("p-sync");
    expect(planBacked.manifest.plan_path.endsWith(join("plans", "p-sync.md"))).toBe(true);
    expect(planBacked.manifest.verification_cadence).toBe("sync-checkpoint");
    expect(planBacked.manifest.declared_checkpoints).toEqual(["CP1", "CP2"]);
    expect(planBacked.warnings).toEqual([]);

    const adHoc = initVerification({
      harnessRoot: harness,
      workflowId: "wf-goal-only",
      planId: "p-missing",
      goal: "Goal without a default plan file.",
      cwd: harness,
    });
    expect(adHoc.manifest.plan_id).toBe("p-missing");
    expect(adHoc.manifest.plan_path).toBe("");
    expect(adHoc.manifest.verification_cadence).toBe("ad-hoc");
    expect(adHoc.manifest.declared_checkpoints).toEqual([]);
    expect(adHoc.manifest.goal_contract).toBe("Goal without a default plan file.");
  });

  test("initVerification soft-lands final/none/unset cadences and empty checkpoints, and refuses conflicts", () => {
    const harness = makeTempDir("init-soft");
    const finalPlan = writeText(
      join(harness, "plans", "p-final.md"),
      "---\nverification_surface: cli\nverification_cadence: final\n---\n",
    );
    const finalInit = initVerification({ harnessRoot: harness, workflowId: "wf-f", planId: "p-final", planFilePath: finalPlan });
    expect(finalInit.manifest.verification_cadence).toBe("ad-hoc");
    expect(finalInit.warnings.some((w) => w.includes("verification_cadence: final"))).toBe(true);

    const noneSurfacePlan = writeText(
      join(harness, "plans", "p-none.md"),
      "---\nverification_surface: none\n---\n",
    );
    const noneInit = initVerification({ harnessRoot: harness, workflowId: "wf-n", planId: "p-none", planFilePath: noneSurfacePlan });
    expect(noneInit.manifest.verification_cadence).toBe("ad-hoc");
    expect(noneInit.warnings.some((w) => w.includes("ad-hoc"))).toBe(true);

    const emptyCpPlan = writeText(
      join(harness, "plans", "p-empty.md"),
      "---\nverification_surface: api\nverification_cadence: sync-checkpoint\n---\n## Verification Checkpoints\n",
    );
    const emptyInit = initVerification({ harnessRoot: harness, workflowId: "wf-e", planId: "p-empty", planFilePath: emptyCpPlan });
    expect(emptyInit.manifest.declared_checkpoints).toEqual([]);
    expect(emptyInit.warnings.some((w) => w.includes("no CP<N>"))).toBe(true);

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
    const asyncInit = initVerification({ harnessRoot: harness, workflowId: "wf-a", planId: "p-async-bad", planFilePath: placeholderAsync });
    expect(asyncInit.manifest.async_config?.bootstrap).toBe("unspecified");
    expect(asyncInit.warnings.some((w) => w.includes("bootstrap"))).toBe(true);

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

    expectVerificationError(
      () =>
        initVerification({
          harnessRoot: harness,
          workflowId: "wf-missing",
          planId: "does-not-exist",
          planFilePath: join(harness, "plans", "does-not-exist.md"),
        }),
      "verify.invalid-input",
    );
  });

  test("standalone initVerification initializes ad-hoc workspace from goal and goalFile without plans or store", () => {
    const harness = makeTempDir("standalone-init");
    const goalText = "### Goal\n\nRun verification without a plan file.";
    const first = initVerification({
      harnessRoot: harness,
      workflowId: "wf-standalone",
      goal: `  ${goalText}  `,
      baseSha: "base-standalone",
    });
    expect(first.reinitialized).toBe(false);
    expect(first.manifest.plan_id).toBe("ad-hoc");
    expect(first.manifest.plan_path).toBe("");
    expect(first.manifest.verification_cadence).toBe("ad-hoc");
    expect(first.manifest.verification_surface).toBe("unspecified");
    expect(first.manifest.goal_contract_revision).toBe("ad-hoc");
    expect(first.manifest.prototype_revision).toBe("N/A");
    expect(first.manifest.goal_contract).toBe(goalText);
    expect(first.manifest.base_sha).toBe("base-standalone");
    expect(first.manifest.declared_checkpoints).toEqual([]);
    expect(first.manifest.async_config).toBeNull();
    expect(existsSync(first.manifest_path)).toBe(true);
    expect(existsSync(first.digest_path)).toBe(true);
    expect(readFileSync(first.digest_path, "utf8")).toContain("Run verification without a plan file.");
    expect(existsSync(join(harness, "plans"))).toBe(false);
    expect(existsSync(join(harness, "store.db"))).toBe(false);

    const goalFileText = "### Goal\n\nGoal loaded from file.\n";
    const goalFilePath = writeText(join(harness, "inputs", "goal.md"), goalFileText);
    const fromFile = initVerification({
      harnessRoot: harness,
      workflowId: "wf-standalone-file",
      planId: "  custom-plan  ",
      goalFile: goalFilePath,
      cwd: harness,
    });
    expect(fromFile.manifest.plan_id).toBe("custom-plan");
    expect(fromFile.manifest.goal_contract).toBe(goalFileText);
    expect(fromFile.manifest.base_sha).toBeNull();
    expect(existsSync(join(harness, "store.db"))).toBe(false);

    const refreshed = initVerification({
      harnessRoot: harness,
      workflowId: "wf-standalone-file",
      planId: "custom-plan",
      cwd: harness,
    });
    expect(refreshed.reinitialized).toBe(true);
    expect(refreshed.manifest.goal_contract).toBe(goalFileText);
    expect(refreshed.manifest.created_at).toBe(fromFile.manifest.created_at);

    expectVerificationError(
      () => initVerification({ harnessRoot: harness, workflowId: "wf-standalone-file", planId: "other-plan", cwd: harness }),
      "verify.manifest-conflict",
    );
  });

  test("buildVerificationPacket lazy-initializes ad-hoc workspace, embeds goal, and keeps contamination refusals stateless", () => {
    const harness = makeTempDir("standalone-packet");
    const contaminated = writeText(join(harness, "obs", "qc-notes.md"), "looks clean\n");
    expectVerificationError(
      () => buildVerificationPacket({ harnessRoot: harness, workflowId: "wf-lazy-pkt", cp: "CP1", observationPath: contaminated }),
      "verify.packet-contaminated",
    );
    expect(existsSync(join(harness, "evidence", "wf-lazy-pkt", "manifest.json"))).toBe(false);
    expect(existsSync(join(harness, "evidence", "wf-lazy-pkt"))).toBe(false);

    const sourceFile = writeText(join(harness, "src", "app.ts"), "export const value = 1;\n");
    const linkPath = join(harness, "obs", "clean-link.txt");
    symlinkSync(sourceFile, linkPath);
    expectVerificationError(
      () => buildVerificationPacket({ harnessRoot: harness, workflowId: "wf-lazy-pkt", cp: "CP1", observationPath: linkPath }),
      "verify.packet-contaminated",
    );
    expect(existsSync(join(harness, "evidence", "wf-lazy-pkt"))).toBe(false);

    const goalText = "### Goal\n\nLazy packet goal.";
    const packet = buildVerificationPacket({
      harnessRoot: harness,
      workflowId: "wf-lazy-pkt",
      cp: "CP1",
      observationText: "clean observation text",
      goal: goalText,
    });
    expect(packet.warnings).toContain("Auto-initialized ad-hoc verification workspace.");
    const body = readFileSync(packet.packet_path, "utf8");
    expect(body).toContain("## Goal Contract");
    expect(body).toContain(goalText);
    expect(body).toContain("clean observation text");
    expect(body).toContain("in_slice_claims: N/A");
    expect(body).toContain("deferred_exclusions: N/A");
    const manifestPath = join(harness, "evidence", "wf-lazy-pkt", "manifest.json");
    const manifest = JSON.parse(readFileSync(manifestPath, "utf8")) as {
      goal_contract: string | null;
      plan_id: string;
      verification_cadence: string;
    };
    expect(manifest.plan_id).toBe("ad-hoc");
    expect(manifest.verification_cadence).toBe("ad-hoc");
    expect(manifest.goal_contract).toBe(goalText);

    expectVerificationError(
      () =>
        buildVerificationPacket({
          harnessRoot: harness,
          workflowId: "wf-lazy-pkt",
          cp: "CP1",
          observationText: "duplicate",
          attemptId: packet.attempt_id,
        }),
      "verify.attempt-duplicate",
    );

    const inspected = inspectVerification({ harnessRoot: harness, workflowId: "wf-lazy-pkt" });
    expect(inspected.exists).toBe(true);
    expect(inspected.goal_contract).toBe(goalText);
    expect(inspected.attempts_count).toBe(0);
    expect(inspected.manifest!.attempts).toEqual([]);
    expect(inspected.open_memos).toEqual([]);
    expect(existsSync(join(harness, "store.db"))).toBe(false);
  });

  test("recordVerification lazy-initializes ad-hoc workspace and reports standalone inspect state with kept memo refusals", () => {
    const harness = makeTempDir("standalone-record");
    const goalText = "### Goal\n\nLazy record goal.\n";
    const goalFilePath = writeText(join(harness, "inputs", "goal.md"), goalText);
    const drift = recordVerification({
      harnessRoot: harness,
      workflowId: "wf-lazy-rec",
      cp: "CP1",
      cpSha: "sha-1",
      verdict: "impl-drift",
      summary: "drift observed",
      counterexample: "output mismatched goal",
      goalFile: goalFilePath,
      cwd: harness,
    });
    expect(drift.warnings).toContain("Auto-initialized ad-hoc verification workspace.");
    expect(drift.attempt.attempt_id).toBe("att-001");
    expect(drift.memo?.status).toBe("open");
    expect(existsSync(join(harness, "evidence", "wf-lazy-rec", "manifest.json"))).toBe(true);
    expect(existsSync(join(harness, "store.db"))).toBe(false);

    const openState = inspectVerification({ harnessRoot: harness, workflowId: "wf-lazy-rec" });
    expect(openState.goal_contract).toBe(goalText);
    expect(openState.attempts_count).toBe(1);
    expect(openState.manifest!.attempts.length).toBe(1);
    expect(openState.open_memos).toEqual([drift.memo!.memo_id]);

    expectVerificationError(
      () =>
        resolveSteeringMemo({
          harnessRoot: harness,
          workflowId: "wf-lazy-rec",
          memoId: drift.memo!.memo_id,
          disposition: "fixed-and-reverified",
        }),
      "verify.recovery-invalid",
    );
    const recovery = recordVerification({
      harnessRoot: harness,
      workflowId: "wf-lazy-rec",
      cp: "CP1",
      cpSha: "sha-2",
      verdict: "on-track",
      summary: "recovered",
      cwd: harness,
    });
    expect(recovery.warnings).toEqual([]);
    const resolved = resolveSteeringMemo({
      harnessRoot: harness,
      workflowId: "wf-lazy-rec",
      memoId: drift.memo!.memo_id,
      disposition: "fixed-and-reverified",
    });
    expect(resolved.memo.status).toBe("resolved");
    expect(resolved.memo.recovery_attempt_id).toBe(recovery.attempt.attempt_id);

    expectVerificationError(
      () =>
        resolveSteeringMemo({
          harnessRoot: harness,
          workflowId: "wf-lazy-rec",
          memoId: drift.memo!.memo_id,
          disposition: "owner-waived",
          reason: "changed mind",
        }),
      "verify.memo-already-resolved",
    );
    const closedState = inspectVerification({ harnessRoot: harness, workflowId: "wf-lazy-rec" });
    expect(closedState.open_memos).toEqual([]);
    expect(closedState.attempts_count).toBe(2);
    expect(closedState.goal_contract).toBe(goalText);
  });

  test("old manifests without goal_contract remain readable with empty plan_path", () => {
    const harness = makeTempDir("old-manifest");
    const manifestPath = join(harness, "evidence", "wf-old", "manifest.json");
    writeText(
      manifestPath,
      JSON.stringify({
        version: 1,
        workflow_id: "wf-old",
        plan_id: "ad-hoc",
        plan_path: "",
        verification_surface: "unspecified",
        verification_cadence: "ad-hoc",
        goal_contract_revision: "ad-hoc",
        prototype_revision: "N/A",
        base_sha: null,
        declared_checkpoints: [],
        async_config: null,
        worktrees: [],
        attempts: [],
        memos: [],
        created_at: "2026-01-01T00:00:00.000Z",
        updated_at: "2026-01-01T00:00:00.000Z",
      }),
    );
    const inspected = inspectVerification({ harnessRoot: harness, workflowId: "wf-old" });
    expect(inspected.exists).toBe(true);
    expect(inspected.manifest!.goal_contract).toBeNull();
    expect(inspected.goal_contract).toBeNull();
    expect(inspected.attempts_count).toBe(0);
    expect(inspected.open_memos).toEqual([]);

    const packet = buildVerificationPacket({
      harnessRoot: harness,
      workflowId: "wf-old",
      cp: "CP1",
      observationText: "clean observation",
    });
    expect(packet.warnings).toEqual([]);
    expect(readFileSync(packet.packet_path, "utf8")).toContain("## Goal Contract");
  });

  test("buildVerificationPacket refuses a plan-backed manifest when its plan file is missing", () => {
    const harness = makeTempDir("missing-plan-packet");
    const planPath = writeText(join(harness, "plans", "p-sync.md"), syncPlanMarkdown());
    initVerification({
      harnessRoot: harness,
      workflowId: "wf-missing-plan",
      planId: "p-sync",
      planFilePath: planPath,
    });
    rmSync(planPath);

    expectVerificationError(
      () =>
        buildVerificationPacket({
          harnessRoot: harness,
          workflowId: "wf-missing-plan",
          cp: "CP1",
          observationText: "clean observation",
        }),
      "verify.invalid-input",
    );
    expect(readdirSync(join(harness, "evidence", "wf-missing-plan", "packets"))).toEqual([]);

    initVerification({ harnessRoot: harness, workflowId: "wf-adhoc-packet", goal: "Ad-hoc goal." });
    const adHocPacket = buildVerificationPacket({
      harnessRoot: harness,
      workflowId: "wf-adhoc-packet",
      cp: "CP1",
      observationText: "clean observation",
    });
    expect(adHocPacket.attempt_id).toBe("att-001");
    expect(readFileSync(adHocPacket.packet_path, "utf8")).toContain("Ad-hoc goal.");
  });

  test("buildVerificationPacket auto-extracts scope, splits hard leaks from soft warnings, and accepts inline text", () => {
    const harness = makeTempDir("packet");
    const planPath = writeText(join(harness, "plans", "p-sync.md"), syncPlanMarkdown());
    initVerification({ harnessRoot: harness, workflowId: "wf-pkt", planId: "p-sync", planFilePath: planPath });

    const cleanObs = writeText(join(harness, "obs", "cp1-output.txt"), "status=ok latency=12ms\n");
    const packet = buildVerificationPacket({
      harnessRoot: harness,
      workflowId: "wf-pkt",
      cp: "CP1",
      observationPath: cleanObs,
    });

    expect(packet.attempt_id).toBe("att-001");
    expect(packet.prototype_revision).toBe("proto-2");
    expect(packet.warnings).toEqual([]);
    const body = readFileSync(packet.packet_path, "utf8");
    expect(body).toContain("## Goal Contract");
    expect(body).toContain("G1: Return consistent JSON status");
    expect(body).toContain("in_slice_claims: goals=G1; probe=curl /health returns 200 ok; deferred=metrics");
    expect(body).toContain("deferred_exclusions: metrics");
    expect(body).toContain("### Producer Observation");
    expect(body).toContain("status=ok latency=12ms");
    expect(body).not.toContain("Internal architecture text");
    expect(body).not.toContain("T1: Implement endpoint");
    expect(body).not.toContain("Guidance comment");

    const inlinePkt = buildVerificationPacket({
      harnessRoot: harness,
      workflowId: "wf-pkt",
      cp: "CP2",
      observationText: "inline result ok",
    });
    expect(readFileSync(inlinePkt.packet_path, "utf8")).toContain("inline result ok");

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
    const gitDiffFile = writeText(join(harness, "obs", "log.txt"), "diff --git a/x b/x\n");
    for (const badPath of [diffPath, qcReport, srcFile, gitDiffFile]) {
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

    const reviewFile = writeText(join(harness, "review", "notes.txt"), "clean notes\n");
    const markerFile = writeText(join(harness, "obs", "marked.txt"), "header\n## Findings\n- bug\n");
    const verdictFile = writeText(join(harness, "obs", "v.txt"), "QC Verdict: Approve\n");
    const feedbackFile = writeText(join(harness, "obs", "fb.txt"), "see mstar-feedback bundle\n");
    const acceptFile = writeText(join(harness, "obs", "acc.txt"), "PM Acceptance Report\n");
    const hunkFile = writeText(join(harness, "obs", "hunk.txt"), "@@ -1 +1 @@\n");

    for (const softPath of [reviewFile, markerFile, verdictFile, feedbackFile, acceptFile, hunkFile]) {
      const res = buildVerificationPacket({
        harnessRoot: harness,
        workflowId: "wf-pkt",
        cp: "CP2",
        observationPath: softPath,
      });
      expect(res.warnings.length).toBeGreaterThan(0);
    }
  });

  test("recordVerification supports optional report/cpSha/summary and forgiving memo resolution", () => {
    const harness = makeTempDir("memo");
    const planPath = writeText(join(harness, "plans", "p-sync.md"), syncPlanMarkdown());
    initVerification({ harnessRoot: harness, workflowId: "wf-memo", planId: "p-sync", planFilePath: planPath });

    const obs = writeText(join(harness, "obs", "cp1.txt"), "HTTP 500\n");
    const pkt1 = buildVerificationPacket({ harnessRoot: harness, workflowId: "wf-memo", cp: "CP1", observationPath: obs });

    const drift = recordVerification({
      harnessRoot: harness,
      workflowId: "wf-memo",
      cp: "CP1",
      cpSha: "sha-fail",
      verdict: "impl-drift",
      packetPath: pkt1.packet_path,
      summary: "health check returned 500",
      counterexample: "GET /health returned 500 instead of 200",
    });
    expect(drift.attempt.attempt_id).toBe("att-001");
    expect(drift.attempt.report_path).toBeNull();
    expect(drift.attempt.summary).toBe("health check returned 500");
    expect(drift.memo).not.toBeNull();
    expect(drift.memo!.status).toBe("open");
    expect(drift.message).toContain("[Steering Memo]");

    expectVerificationError(
      () =>
        resolveSteeringMemo({
          harnessRoot: harness,
          workflowId: "wf-memo",
          memoId: "memo-001",
          disposition: "fixed-and-reverified",
        }),
      "verify.recovery-invalid",
    );

    const recovery = recordVerification({
      harnessRoot: harness,
      workflowId: "wf-memo",
      cp: "CP1",
      verdict: "on-track",
      summary: "health check returned 200",
      cwd: harness,
    });
    expect(recovery.attempt.attempt_id).toBe("att-002");
    expect(recovery.attempt.cp_sha).toBe("unpinned");

    const resolved = resolveSteeringMemo({
      harnessRoot: harness,
      workflowId: "wf-memo",
      memoId: "memo-001",
      disposition: "fixed-and-reverified",
    });
    expect(resolved.replayed).toBe(false);
    expect(resolved.memo.status).toBe("resolved");
    expect(resolved.memo.recovery_attempt_id).toBe("att-002");

    const replayed = resolveSteeringMemo({
      harnessRoot: harness,
      workflowId: "wf-memo",
      memoId: "memo-001",
      disposition: "fixed-and-reverified",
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

    const inspected = inspectVerification({ harnessRoot: harness, workflowId: "wf-memo" });
    expect(inspected.warnings.some((w) => w.includes("unpinned cp_sha"))).toBe(true);
    expect(inspected.digest_path).toBeTruthy();
    const digest = readFileSync(inspected.digest_path, "utf8");
    expect(digest).toContain("health check returned 500");
    expect(digest).toContain("health check returned 200");
    expect(digest).toContain("fixed-and-reverified");

    const memoDoc = readFileSync(resolved.memo.memo_path, "utf8");
    expect(memoDoc).toContain("status: resolved");
    expect(memoDoc).toContain("## Resolution");
    expect(memoDoc).toContain("sha-fail");
  });

  test("async-sidecar emits diff-index.md when paired observations are supplied", () => {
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

    const rec = recordVerification({
      harnessRoot: harness,
      workflowId: "wf-async",
      cp: "sidecar-1",
      cpSha: "def5678",
      verdict: "on-track",
      packetPath: pkt.packet_path,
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

  test("rejects symlinks to hard leaks while warning on symlinks into /review/ (C-1)", () => {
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
    const reviewRes = buildVerificationPacket({
      harnessRoot: harness,
      workflowId: "wf-sym",
      cp: "CP1",
      observationPath: linkToReview,
    });
    expect(reviewRes.warnings.some((w) => w.includes("/review/"))).toBe(true);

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

  test("evaluateVerificationGate reports mismatch, malformed frontmatter, and corrupt manifest safely", () => {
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

    writeText(join(harness, "evidence", "wf-guard", "manifest.json"), "{not-json");
    const corruptGate = evaluateVerificationGate({
      harnessRoot: harness,
      workflowId: "wf-guard",
      planId: "p-sync",
      planFilePath: planPath,
    });
    expect(corruptGate.applicable).toBe(true);
    expect(corruptGate.ok).toBe(false);
    expect(corruptGate.missing_checkpoints).toEqual(["manifest-invalid"]);
  });

  test("resolves disk-only steering memos with forgiving reason/defaults (I-3)", () => {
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
    });
    expect(resolvedNoManifest.memo.status).toBe("resolved");
    expect(resolvedNoManifest.warnings.length).toBeGreaterThan(0);
    const memoDoc = readFileSync(memoPath, "utf8");
    expect(memoDoc).toContain("status: resolved");
    expect(memoDoc.match(/## Resolution/g)?.length).toBe(1);

    const replayed = resolveSteeringMemo({
      harnessRoot: harness,
      workflowId: "wf-nomani",
      memoId: "memo-001",
      disposition: "owner-waived",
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
      disposition: "fixed-and-reverified",
      reason: "Verified externally before manifest entry",
    });
    expect(resolvedWithManifest.memo.status).toBe("resolved");
    expect(resolvedWithManifest.warnings.length).toBeGreaterThan(0);
    const state = inspectVerification({ harnessRoot: harness, workflowId: "wf-withmani" });
    expect(state.manifest!.memos.some((m) => m.memo_id === "hand-01" && m.status === "resolved")).toBe(true);
    expect(state.open_memos).toEqual([]);
  });

  test("hardens sequence allocation, explicit pre-failure rejection, lockfile, and schema validation (I-4..I-8)", () => {
    const harness = makeTempDir("harden");
    const planPath = writeText(join(harness, "plans", "p-sync.md"), syncPlanMarkdown());
    initVerification({ harnessRoot: harness, workflowId: "wf-harden", planId: "p-sync", planFilePath: planPath });

    const preMemoPath = join(harness, "evidence", "wf-harden", "steering", "memo-001.md");
    writeText(preMemoPath, "---\nmemo_id: memo-001\nstatus: open\n---\n\n# Preserve me\n");

    const passFirst = recordVerification({
      harnessRoot: harness,
      workflowId: "wf-harden",
      cp: "CP1",
      cpSha: "sha-1",
      verdict: "on-track",
    });
    const driftSecond = recordVerification({
      harnessRoot: harness,
      workflowId: "wf-harden",
      cp: "CP1",
      cpSha: "sha-2",
      verdict: "impl-drift",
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
        }),
      "verify.invalid-input",
    );

    const lockPath = join(harness, "evidence", "wf-harden", ".manifest.lock");
    writeText(lockPath, `${process.pid}\n`);
    expectVerificationError(
      () =>
        recordVerification({
          harnessRoot: harness,
          workflowId: "wf-harden",
          cp: "CP1",
          cpSha: "sha-4",
          verdict: "on-track",
        }),
      "verify.manifest-conflict",
    );
    writeText(lockPath, "999999\n");
    const reclaimed = recordVerification({
      harnessRoot: harness,
      workflowId: "wf-harden",
      cp: "CP1",
      cpSha: "sha-4",
      verdict: "on-track",
    });
    expect(reclaimed.attempt.verdict).toBe("on-track");
    expect(existsSync(lockPath)).toBe(false);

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
    const drift = recordVerification({
      harnessRoot: harness,
      workflowId: "wf-contain",
      cp: "CP1",
      cpSha: "sha-1",
      verdict: "impl-drift",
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

  test("non-fenced and styled status headers are rewritten to resolved (I-1)", () => {
    const harness = makeTempDir("memo-header-style");
    const planPath = writeText(join(harness, "plans", "p-sync.md"), syncPlanMarkdown());
    initVerification({ harnessRoot: harness, workflowId: "wf-style", planId: "p-sync", planFilePath: planPath });

    const steeringDir = join(harness, "evidence", "wf-style", "steering");
    const nonFencedPath = writeText(
      join(steeringDir, "memo-901.md"),
      "# Hand Memo\n\n- **status**: open\nStatus: open\n\n## Detail\n\nInvestigate drift.\n",
    );
    const fencedStyledPath = writeText(
      join(steeringDir, "memo-902.md"),
      "---\nmemo_id: memo-902\nStatus: open\n- **disposition**: pending\n---\n\n# Fenced Styled\n",
    );

    const before = evaluateVerificationGate({
      harnessRoot: harness,
      workflowId: "wf-style",
      planId: "p-sync",
      planFilePath: planPath,
    });
    expect(before.open_memos).toEqual(["memo-901", "memo-902"]);

    resolveSteeringMemo({
      harnessRoot: harness,
      workflowId: "wf-style",
      memoId: "memo-901",
      disposition: "owner-waived",
      reason: "Acknowledged",
    });
    resolveSteeringMemo({
      harnessRoot: harness,
      workflowId: "wf-style",
      memoId: "memo-902",
      disposition: "owner-waived",
      reason: "Acknowledged",
    });

    const after = evaluateVerificationGate({
      harnessRoot: harness,
      workflowId: "wf-style",
      planId: "p-sync",
      planFilePath: planPath,
    });
    expect(after.open_memos).toEqual([]);
    expect(readFileSync(nonFencedPath, "utf8")).not.toMatch(/status\W*:\s*open/i);
    expect(readFileSync(fencedStyledPath, "utf8")).not.toMatch(/status\W*:\s*open/i);
  });

  test("manifest-plan-mismatch does not leak another plan open memos and inspect reports mismatch (I-2, M-2)", () => {
    const harness = makeTempDir("plan-mismatch");
    const planAPath = writeText(join(harness, "plans", "p-a.md"), syncPlanMarkdown().replace("plan_id: p-sync", "plan_id: p-a"));
    const planBPath = writeText(join(harness, "plans", "p-b.md"), syncPlanMarkdown().replace("plan_id: p-sync", "plan_id: p-b"));
    initVerification({ harnessRoot: harness, workflowId: "wf-shared", planId: "p-a", planFilePath: planAPath });
    recordVerification({
      harnessRoot: harness,
      workflowId: "wf-shared",
      cp: "CP1",
      cpSha: "sha-a1",
      verdict: "impl-drift",
      counterexample: "Plan A drift",
    });

    const gateB = evaluateVerificationGate({
      harnessRoot: harness,
      workflowId: "wf-shared",
      planId: "p-b",
      planFilePath: planBPath,
    });
    expect(gateB.ok).toBe(false);
    expect(gateB.missing_checkpoints).toEqual(["manifest-plan-mismatch"]);
    expect(gateB.open_memos).toEqual([]);

    const inspectedB = inspectVerification({
      harnessRoot: harness,
      workflowId: "wf-shared",
      planFilePath: planBPath,
    });
    expect(inspectedB.gate?.missing_checkpoints).toEqual(["manifest-plan-mismatch"]);
    expect(inspectedB.gate?.open_memos).toEqual([]);
  });

  test("idempotent resolveSteeringMemo replay self-heals a still-open memo file on disk (I-3)", () => {
    const harness = makeTempDir("memo-replay-heal");
    const planPath = writeText(join(harness, "plans", "p-sync.md"), syncPlanMarkdown());
    initVerification({ harnessRoot: harness, workflowId: "wf-heal", planId: "p-sync", planFilePath: planPath });
    const drift = recordVerification({
      harnessRoot: harness,
      workflowId: "wf-heal",
      cp: "CP1",
      cpSha: "sha-1",
      verdict: "impl-drift",
      counterexample: "Transient failure",
    });
    const originalMemoContent = readFileSync(drift.memo!.memo_path, "utf8");
    const resolved = resolveSteeringMemo({
      harnessRoot: harness,
      workflowId: "wf-heal",
      memoId: drift.memo!.memo_id,
      disposition: "owner-waived",
      reason: "Waived once",
    });
    expect(resolved.replayed).toBe(false);

    writeText(drift.memo!.memo_path, originalMemoContent);
    rmSync(resolved.digest_path, { force: true });
    expect(
      evaluateVerificationGate({
        harnessRoot: harness,
        workflowId: "wf-heal",
        planId: "p-sync",
        planFilePath: planPath,
      }).open_memos,
    ).toEqual([drift.memo!.memo_id]);

    const replayed = resolveSteeringMemo({
      harnessRoot: harness,
      workflowId: "wf-heal",
      memoId: drift.memo!.memo_id,
      disposition: "owner-waived",
      reason: "Waived once",
    });
    expect(replayed.replayed).toBe(true);
    expect(existsSync(resolved.digest_path)).toBe(true);
    expect(
      evaluateVerificationGate({
        harnessRoot: harness,
        workflowId: "wf-heal",
        planId: "p-sync",
        planFilePath: planPath,
      }).open_memos,
    ).toEqual([]);
  });

  test("scanOpenMemos skips symlinks escaping steering directory (I-4)", () => {
    const harness = makeTempDir("scan-symlink");
    const planPath = writeText(join(harness, "plans", "p-sync.md"), syncPlanMarkdown());
    initVerification({ harnessRoot: harness, workflowId: "wf-symlink", planId: "p-sync", planFilePath: planPath });

    const externalMemo = writeText(
      join(harness, "outside-memo.md"),
      "---\nmemo_id: memo-ext\nstatus: open\n---\n\n# Outside\n",
    );
    const steeringDir = join(harness, "evidence", "wf-symlink", "steering");
    mkdirSync(steeringDir, { recursive: true });
    symlinkSync(externalMemo, join(steeringDir, "memo-ext.md"));

    const gate = evaluateVerificationGate({
      harnessRoot: harness,
      workflowId: "wf-symlink",
      planId: "p-sync",
      planFilePath: planPath,
    });
    expect(gate.open_memos).toEqual([]);
    const inspected = inspectVerification({ harnessRoot: harness, workflowId: "wf-symlink" });
    expect(inspected.open_memos).toEqual([]);
  });

  test("observation path contamination checks fire before reading file contents (M-4)", () => {
    const harness = makeTempDir("obs-path-before-text");
    const planPath = writeText(join(harness, "plans", "p-sync.md"), syncPlanMarkdown());
    initVerification({ harnessRoot: harness, workflowId: "wf-order", planId: "p-sync", planFilePath: planPath });
    const badPath = writeText(join(harness, "obs", "sample.ts"), "diff --git a/x b/x\n");
    const err = expectVerificationError(
      () =>
        buildVerificationPacket({
          harnessRoot: harness,
          workflowId: "wf-order",
          cp: "CP1",
          observationPath: badPath,
        }),
      "verify.packet-contaminated",
    );
    expect(err.details.matched_rule).toBe("ext:source-code");
  });

  test("evaluateVerificationGate enforces open Steering Memos on final/none/unset cadences while preserving plan mismatch isolation", () => {
    const harness = makeTempDir("adhoc-memo-gate");
    const finalPlanPath = writeText(
      join(harness, "plans", "p-final.md"),
      "---\nplan_id: p-final\nverification_surface: cli\nverification_cadence: final\n---\n\n# Final Plan\n",
    );
    const nonePlanPath = writeText(
      join(harness, "plans", "p-none.md"),
      "---\nplan_id: p-none\nverification_surface: none\n---\n\n# None Plan\n",
    );

    const cleanFinal = evaluateVerificationGate({
      harnessRoot: harness,
      workflowId: "wf-final-memo",
      planId: "p-final",
      planFilePath: finalPlanPath,
    });
    expect(cleanFinal.applicable).toBe(false);
    expect(cleanFinal.ok).toBe(true);
    expect(cleanFinal.open_memos).toEqual([]);

    initVerification({ harnessRoot: harness, workflowId: "wf-final-memo", planId: "p-final", planFilePath: finalPlanPath });
    const drift = recordVerification({
      harnessRoot: harness,
      workflowId: "wf-final-memo",
      cp: "CP1",
      cpSha: "sha-final-1",
      verdict: "impl-drift",
      counterexample: "ad-hoc drift",
    });

    const blockedFinal = evaluateVerificationGate({
      harnessRoot: harness,
      workflowId: "wf-final-memo",
      planId: "p-final",
      planFilePath: finalPlanPath,
    });
    expect(blockedFinal.applicable).toBe(true);
    expect(blockedFinal.ok).toBe(false);
    expect(blockedFinal.cadence).toBe("final");
    expect(blockedFinal.missing_checkpoints).toEqual([]);
    expect(blockedFinal.open_memos).toEqual([drift.memo!.memo_id]);

    const blockedNone = evaluateVerificationGate({
      harnessRoot: harness,
      workflowId: "wf-none-memo",
      planId: "p-none",
      planFilePath: nonePlanPath,
    });
    expect(blockedNone.applicable).toBe(false);
    expect(blockedNone.ok).toBe(true);

    writeText(
      join(harness, "evidence", "wf-none-memo", "steering", "memo-001.md"),
      "---\nmemo_id: memo-001\nstatus: open\n---\n\n# Unset cadence memo\n",
    );
    const blockedNoneWithMemo = evaluateVerificationGate({
      harnessRoot: harness,
      workflowId: "wf-none-memo",
      planId: "p-none",
      planFilePath: nonePlanPath,
    });
    expect(blockedNoneWithMemo.applicable).toBe(true);
    expect(blockedNoneWithMemo.ok).toBe(false);
    expect(blockedNoneWithMemo.cadence).toBe("ad-hoc");
    expect(blockedNoneWithMemo.open_memos).toEqual(["memo-001"]);

    const mismatchFinal = evaluateVerificationGate({
      harnessRoot: harness,
      workflowId: "wf-final-memo",
      planId: "other-plan",
      planFilePath: finalPlanPath,
    });
    expect(mismatchFinal.applicable).toBe(false);
    expect(mismatchFinal.ok).toBe(true);
    expect(mismatchFinal.open_memos).toEqual([]);

    resolveSteeringMemo({
      harnessRoot: harness,
      workflowId: "wf-final-memo",
      memoId: drift.memo!.memo_id,
      disposition: "owner-waived",
      reason: "Acknowledged",
    });
    const clearedFinal = evaluateVerificationGate({
      harnessRoot: harness,
      workflowId: "wf-final-memo",
      planId: "p-final",
      planFilePath: finalPlanPath,
    });
    expect(clearedFinal.applicable).toBe(false);
    expect(clearedFinal.ok).toBe(true);
    expect(clearedFinal.open_memos).toEqual([]);
  });

  test("standalone init/packet/record/status persist prototype anchor and surface it in digest and inspect", () => {
    const harness = makeTempDir("proto-standalone");
    const goalFilePath = writeText(join(harness, "inputs", "goal.md"), "Verify dashboard layout.\n");
    const protoPath = writeText(join(harness, "inputs", "proto.html"), "<html><body>SENTINEL_RAW_HTML</body></html>\n");

    const missingStatus = inspectVerification({ harnessRoot: harness, workflowId: "wf-proto-missing" });
    expect(missingStatus.exists).toBe(false);
    expect(missingStatus.prototype_revision).toBeNull();
    expect(missingStatus.prototype_file).toBeNull();

    const init = initVerification({
      harnessRoot: harness,
      workflowId: "wf-proto",
      goalFile: goalFilePath,
      prototypeFile: protoPath,
      prototypeRevision: "  proto-v2  ",
      cwd: harness,
    });
    expect(init.manifest.prototype_revision).toBe("proto-v2");
    expect(init.manifest.prototype_file).toBe(protoPath);
    const digest = readFileSync(init.digest_path, "utf8");
    expect(digest).toContain("- prototype_revision: proto-v2");
    expect(digest).toContain(`- prototype_file: ${protoPath}`);

    const packet = buildVerificationPacket({
      harnessRoot: harness,
      workflowId: "wf-proto",
      cp: "CP1",
      observationText: "rendered ok",
    });
    expect(packet.prototype_revision).toBe("proto-v2");
    expect(packet.prototype_file).toBe(protoPath);
    const packetBody = readFileSync(packet.packet_path, "utf8");
    expect(packetBody).toContain("- prototype_revision: proto-v2");
    expect(packetBody).toContain(`- prototype_file: ${protoPath}`);
    expect(packetBody).toContain("## Prototype Baseline");
    const goalIdx = packetBody.indexOf("## Goal Contract");
    const baselineIdx = packetBody.indexOf("## Prototype Baseline");
    const obsIdx = packetBody.indexOf("## Observations");
    expect(goalIdx).toBeGreaterThan(-1);
    expect(baselineIdx).toBeGreaterThan(goalIdx);
    expect(obsIdx).toBeGreaterThan(baselineIdx);
    expect(packetBody.slice(baselineIdx, obsIdx)).toContain("- prototype_revision: proto-v2");
    expect(packetBody.slice(baselineIdx, obsIdx)).toContain(`- prototype_file: ${protoPath}`);
    expect(packetBody).not.toContain("SENTINEL_RAW_HTML");

    recordVerification({
      harnessRoot: harness,
      workflowId: "wf-proto",
      cp: "CP1",
      cpSha: "sha-proto-1",
      verdict: "on-track",
      packetPath: packet.packet_path,
      cwd: harness,
    });

    const status = inspectVerification({ harnessRoot: harness, workflowId: "wf-proto" });
    expect(status.prototype_revision).toBe("proto-v2");
    expect(status.prototype_file).toBe(protoPath);
    expect(status.manifest!.prototype_revision).toBe("proto-v2");
    expect(status.manifest!.prototype_file).toBe(protoPath);

    const reinit = initVerification({
      harnessRoot: harness,
      workflowId: "wf-proto",
      cwd: harness,
    });
    expect(reinit.reinitialized).toBe(true);
    expect(reinit.manifest.prototype_revision).toBe("proto-v2");
    expect(reinit.manifest.prototype_file).toBe(protoPath);
  });

  test("lazy auto-init on packet and record persists prototype flags and defaults revision to ad-hoc", () => {
    const harness = makeTempDir("proto-lazy");
    const protoPath = writeText(join(harness, "proto", "screen.html"), "<div>RAW_SENTINEL</div>\n");

    const pkt = buildVerificationPacket({
      harnessRoot: harness,
      workflowId: "wf-lazy-pkt-proto",
      cp: "CP1",
      observationText: "clean output",
      prototypeFile: protoPath,
    });
    expect(pkt.prototype_revision).toBe("ad-hoc");
    expect(pkt.prototype_file).toBe(protoPath);
    const pktStatus = inspectVerification({ harnessRoot: harness, workflowId: "wf-lazy-pkt-proto" });
    expect(pktStatus.prototype_revision).toBe("ad-hoc");
    expect(pktStatus.prototype_file).toBe(protoPath);
    expect(readFileSync(pktStatus.digest_path, "utf8")).toContain(`- prototype_file: ${protoPath}`);

    const rec = recordVerification({
      harnessRoot: harness,
      workflowId: "wf-lazy-rec-proto",
      cp: "CP1",
      cpSha: "sha-rec-1",
      verdict: "on-track",
      prototypeFile: protoPath,
      cwd: harness,
    });
    expect(rec.warnings).toContain("Auto-initialized ad-hoc verification workspace.");
    const recStatus = inspectVerification({ harnessRoot: harness, workflowId: "wf-lazy-rec-proto" });
    expect(recStatus.prototype_revision).toBe("ad-hoc");
    expect(recStatus.prototype_file).toBe(protoPath);

    initVerification({ harnessRoot: harness, workflowId: "wf-upgrade-na", cwd: harness });
    const upgraded = initVerification({
      harnessRoot: harness,
      workflowId: "wf-upgrade-na",
      prototypeFile: protoPath,
      cwd: harness,
    });
    expect(upgraded.reinitialized).toBe(true);
    expect(upgraded.manifest.prototype_revision).toBe("ad-hoc");
    expect(upgraded.manifest.prototype_file).toBe(protoPath);
  });

  test("validates prototypeRevision and prototypeFile inputs before creating state", () => {
    const harness = makeTempDir("proto-validate");
    const protoDir = join(harness, "proto-dir");
    mkdirSync(protoDir, { recursive: true });
    const missingProto = join(harness, "missing.html");

    for (const blank of ["", "   "]) {
      expectVerificationError(
        () => initVerification({ harnessRoot: harness, workflowId: "wf-bad", prototypeRevision: blank }),
        "verify.invalid-input",
      );
      expectVerificationError(
        () => initVerification({ harnessRoot: harness, workflowId: "wf-bad", prototypeFile: blank }),
        "verify.invalid-input",
      );
    }

    expectVerificationError(
      () => initVerification({ harnessRoot: harness, workflowId: "wf-bad", prototypeFile: "relative/proto.html" }),
      "verify.invalid-input",
    );
    expectVerificationError(
      () => initVerification({ harnessRoot: harness, workflowId: "wf-bad", prototypeFile: missingProto }),
      "verify.invalid-input",
    );
    expectVerificationError(
      () => initVerification({ harnessRoot: harness, workflowId: "wf-bad", prototypeFile: protoDir }),
      "verify.invalid-input",
    );
    expectVerificationError(
      () =>
        buildVerificationPacket({
          harnessRoot: harness,
          workflowId: "wf-bad",
          cp: "CP1",
          observationText: "ok",
          prototypeFile: missingProto,
        }),
      "verify.invalid-input",
    );
    expectVerificationError(
      () =>
        recordVerification({
          harnessRoot: harness,
          workflowId: "wf-bad",
          cp: "CP1",
          verdict: "on-track",
          prototypeRevision: "   ",
        }),
      "verify.invalid-input",
    );
    expect(existsSync(join(harness, "evidence", "wf-bad"))).toBe(false);

    if (typeof process.getuid === "function" && process.getuid() !== 0) {
      const unreadable = writeText(join(harness, "unreadable.html"), "<html>secret</html>\n");
      chmodSync(unreadable, 0o000);
      try {
        expectVerificationError(
          () => initVerification({ harnessRoot: harness, workflowId: "wf-bad", prototypeFile: unreadable }),
          "verify.invalid-input",
        );
        expect(existsSync(join(harness, "evidence", "wf-bad"))).toBe(false);
      } finally {
        chmodSync(unreadable, 0o644);
      }
    }
  });

  test("plan-backed init supports optional prototypeFile and explicit revision when frontmatter is N/A, and refuses mismatches", () => {
    const harness = makeTempDir("proto-plan-backed");
    const syncPlanPath = writeText(join(harness, "plans", "p-sync.md"), syncPlanMarkdown());
    const protoPath = writeText(join(harness, "proto", "view.html"), "<html><body>PLAN_PROTO_BODY</body></html>\n");

    const conflictInit = expectVerificationError(
      () =>
        initVerification({
          harnessRoot: harness,
          workflowId: "wf-plan-conflict",
          planId: "p-sync",
          planFilePath: syncPlanPath,
          prototypeRevision: "proto-9",
        }),
      "verify.manifest-conflict",
    );
    expect(conflictInit.details.plan_prototype_revision).toBe("proto-2");
    expect(conflictInit.details.requested_prototype_revision).toBe("proto-9");
    expect(conflictInit.message).toContain("mstar verify status --workflow wf-plan-conflict");
    expect(existsSync(join(harness, "evidence", "wf-plan-conflict"))).toBe(false);

    const okInit = initVerification({
      harnessRoot: harness,
      workflowId: "wf-plan-ok",
      planId: "p-sync",
      planFilePath: syncPlanPath,
      prototypeFile: protoPath,
    });
    expect(okInit.manifest.prototype_revision).toBe("proto-2");
    expect(okInit.manifest.prototype_file).toBe(protoPath);

    const reinit = initVerification({
      harnessRoot: harness,
      workflowId: "wf-plan-ok",
      planId: "p-sync",
      planFilePath: syncPlanPath,
    });
    expect(reinit.reinitialized).toBe(true);
    expect(reinit.manifest.prototype_file).toBe(protoPath);

    const pktConflict = expectVerificationError(
      () =>
        buildVerificationPacket({
          harnessRoot: harness,
          workflowId: "wf-plan-ok",
          cp: "CP1",
          observationText: "ok",
          prototypeRevision: "proto-9",
        }),
      "verify.manifest-conflict",
    );
    expect(pktConflict.message).toContain("mstar verify status --workflow wf-plan-ok");

    const recConflict = expectVerificationError(
      () =>
        recordVerification({
          harnessRoot: harness,
          workflowId: "wf-plan-ok",
          cp: "CP1",
          verdict: "on-track",
          prototypeRevision: "proto-9",
        }),
      "verify.manifest-conflict",
    );
    expect(recConflict.message).toContain("mstar verify status --workflow wf-plan-ok");
    expect(inspectVerification({ harnessRoot: harness, workflowId: "wf-plan-ok" }).attempts_count).toBe(0);

    const asyncPlanPath = writeText(join(harness, "plans", "p-async.md"), asyncPlanMarkdown());
    const naInit = initVerification({
      harnessRoot: harness,
      workflowId: "wf-plan-na",
      planId: "p-async",
      planFilePath: asyncPlanPath,
      prototypeRevision: "proto-explicit-1",
      prototypeFile: protoPath,
    });
    expect(naInit.manifest.prototype_revision).toBe("proto-explicit-1");
    expect(naInit.manifest.prototype_file).toBe(protoPath);

    const naReinit = initVerification({
      harnessRoot: harness,
      workflowId: "wf-plan-na",
      planId: "p-async",
      planFilePath: asyncPlanPath,
    });
    expect(naReinit.manifest.prototype_revision).toBe("proto-explicit-1");
    expect(naReinit.manifest.prototype_file).toBe(protoPath);
  });

  test("plan-backed init and re-init default prototype_revision to ad-hoc when frontmatter is N/A and only prototypeFile is supplied", () => {
    const harness = makeTempDir("proto-plan-adhoc");
    const asyncPlanPath = writeText(join(harness, "plans", "p-async-na.md"), asyncPlanMarkdown());
    const protoPath = writeText(join(harness, "proto", "plan-proto.html"), "<html><body>PLAN_ADHOC</body></html>\n");

    const initWithFile = initVerification({
      harnessRoot: harness,
      workflowId: "wf-plan-adhoc-init",
      planId: "p-async-na",
      planFilePath: asyncPlanPath,
      prototypeFile: protoPath,
    });
    expect(initWithFile.manifest.prototype_revision).toBe("ad-hoc");
    expect(initWithFile.manifest.prototype_file).toBe(protoPath);
    expect(readFileSync(initWithFile.digest_path, "utf8")).toContain("- prototype_revision: ad-hoc");
    expect(readFileSync(initWithFile.digest_path, "utf8")).toContain(`- prototype_file: ${protoPath}`);

    const plainInit = initVerification({
      harnessRoot: harness,
      workflowId: "wf-plan-adhoc-reinit",
      planId: "p-async-na",
      planFilePath: asyncPlanPath,
    });
    expect(plainInit.manifest.prototype_revision).toBe("N/A");
    expect(plainInit.manifest.prototype_file).toBeNull();

    const upgradedReinit = initVerification({
      harnessRoot: harness,
      workflowId: "wf-plan-adhoc-reinit",
      planId: "p-async-na",
      planFilePath: asyncPlanPath,
      prototypeFile: protoPath,
    });
    expect(upgradedReinit.reinitialized).toBe(true);
    expect(upgradedReinit.manifest.prototype_revision).toBe("ad-hoc");
    expect(upgradedReinit.manifest.prototype_file).toBe(protoPath);
    expect(readFileSync(upgradedReinit.digest_path, "utf8")).toContain("- prototype_revision: ad-hoc");
    expect(readFileSync(upgradedReinit.digest_path, "utf8")).toContain(`- prototype_file: ${protoPath}`);
  });

  test("older manifests omitting prototype_file default to null and packet does not contaminate on prototype path or body", () => {
    const harness = makeTempDir("proto-old-and-blind");
    const manifestPath = join(harness, "evidence", "wf-old-proto", "manifest.json");
    writeText(
      manifestPath,
      JSON.stringify({
        version: 1,
        workflow_id: "wf-old-proto",
        plan_id: "ad-hoc",
        plan_path: "",
        verification_surface: "unspecified",
        verification_cadence: "ad-hoc",
        goal_contract_revision: "ad-hoc",
        prototype_revision: "N/A",
        goal_contract: "Legacy goal",
        base_sha: null,
        declared_checkpoints: [],
        async_config: null,
        worktrees: [],
        attempts: [],
        memos: [],
        created_at: "2026-01-01T00:00:00.000Z",
        updated_at: "2026-01-01T00:00:00.000Z",
      }),
    );

    const inspected = inspectVerification({ harnessRoot: harness, workflowId: "wf-old-proto" });
    expect(inspected.prototype_revision).toBe("N/A");
    expect(inspected.prototype_file).toBeNull();
    expect(inspected.manifest!.prototype_file).toBeNull();

    const tsProto = writeText(join(harness, "proto", "widget.ts"), "diff --git a/x b/x\nRAW_TS_SENTINEL\n");
    const reviewProto = writeText(join(harness, "review", "review-proto.html"), "<h1>RAW_HTML_SENTINEL</h1>\n");

    const pktTs = buildVerificationPacket({
      harnessRoot: harness,
      workflowId: "wf-old-proto",
      cp: "CP1",
      observationText: "clean",
      prototypeFile: tsProto,
    });
    expect(pktTs.warnings).toEqual([]);
    expect(pktTs.prototype_revision).toBe("ad-hoc");
    expect(pktTs.prototype_file).toBe(tsProto);
    const bodyTs = readFileSync(pktTs.packet_path, "utf8");
    expect(bodyTs).not.toContain("RAW_TS_SENTINEL");
    expect(bodyTs).not.toContain("diff --git");
    expect(bodyTs).toContain(`- prototype_file: ${tsProto}`);

    const afterTsStatus = inspectVerification({ harnessRoot: harness, workflowId: "wf-old-proto" });
    expect(afterTsStatus.prototype_revision).toBe("ad-hoc");
    expect(afterTsStatus.prototype_file).toBe(tsProto);
    expect(afterTsStatus.manifest!.prototype_revision).toBe("ad-hoc");
    expect(afterTsStatus.manifest!.prototype_file).toBe(tsProto);
    const tsDigest = readFileSync(afterTsStatus.digest_path, "utf8");
    expect(tsDigest).toContain("- prototype_revision: ad-hoc");
    expect(tsDigest).toContain(`- prototype_file: ${tsProto}`);

    const pktReview = buildVerificationPacket({
      harnessRoot: harness,
      workflowId: "wf-old-proto",
      cp: "CP2",
      observationText: "clean",
      prototypeFile: reviewProto,
    });
    expect(pktReview.warnings).toEqual([]);
    const bodyReview = readFileSync(pktReview.packet_path, "utf8");
    expect(bodyReview).not.toContain("RAW_HTML_SENTINEL");
    expect(bodyReview).toContain(`- prototype_file: ${reviewProto}`);

    const afterStatus = inspectVerification({ harnessRoot: harness, workflowId: "wf-old-proto" });
    expect(afterStatus.prototype_revision).toBe("ad-hoc");
    expect(afterStatus.prototype_file).toBe(reviewProto);
    expect(afterStatus.manifest!.prototype_revision).toBe("ad-hoc");
    expect(afterStatus.manifest!.prototype_file).toBe(reviewProto);
    const reviewDigest = readFileSync(afterStatus.digest_path, "utf8");
    expect(reviewDigest).toContain("- prototype_revision: ad-hoc");
    expect(reviewDigest).toContain(`- prototype_file: ${reviewProto}`);

    initVerification({ harnessRoot: harness, workflowId: "wf-existing-rec-proto", cwd: harness });
    const beforeRecStatus = inspectVerification({ harnessRoot: harness, workflowId: "wf-existing-rec-proto" });
    expect(beforeRecStatus.prototype_revision).toBe("N/A");
    expect(beforeRecStatus.prototype_file).toBeNull();

    const recProto = recordVerification({
      harnessRoot: harness,
      workflowId: "wf-existing-rec-proto",
      cp: "CP1",
      cpSha: "sha-rec-upgrade",
      verdict: "on-track",
      prototypeFile: reviewProto,
      cwd: harness,
    });
    expect(recProto.warnings).toEqual([]);
    const afterRecStatus = inspectVerification({ harnessRoot: harness, workflowId: "wf-existing-rec-proto" });
    expect(afterRecStatus.prototype_revision).toBe("ad-hoc");
    expect(afterRecStatus.prototype_file).toBe(reviewProto);
    expect(afterRecStatus.manifest!.prototype_revision).toBe("ad-hoc");
    expect(afterRecStatus.manifest!.prototype_file).toBe(reviewProto);
    const recDigest = readFileSync(afterRecStatus.digest_path, "utf8");
    expect(recDigest).toContain("- prototype_revision: ad-hoc");
    expect(recDigest).toContain(`- prototype_file: ${reviewProto}`);
  });

  test("buildVerificationPacket refuses explicit prototypeRevision conflicting with plan frontmatter when manifest revision is N/A", () => {
    const harness = makeTempDir("proto-pkt-plan-conflict");
    const planPath = writeText(
      join(harness, "plans", "p-na.md"),
      [
        "---",
        "plan_id: p-na",
        "verification_surface: api",
        "verification_cadence: sync-checkpoint",
        "goal_contract_revision: r1",
        "---",
        "",
        "## Goal Contract",
        "",
        "- G1: Test conflict check",
        "",
        "## Verification Checkpoints",
        "",
        "- CP1: probe=ok",
        "",
      ].join("\n"),
    );
    initVerification({
      harnessRoot: harness,
      workflowId: "wf-pkt-plan-conflict",
      planId: "p-na",
      planFilePath: planPath,
    });
    writeText(
      planPath,
      [
        "---",
        "plan_id: p-na",
        "verification_surface: api",
        "verification_cadence: sync-checkpoint",
        "goal_contract_revision: r1",
        "prototype_revision: proto-plan-v3",
        "---",
        "",
        "## Goal Contract",
        "",
        "- G1: Test conflict check",
        "",
        "## Verification Checkpoints",
        "",
        "- CP1: probe=ok",
        "",
      ].join("\n"),
    );

    const err = expectVerificationError(
      () =>
        buildVerificationPacket({
          harnessRoot: harness,
          workflowId: "wf-pkt-plan-conflict",
          cp: "CP1",
          observationText: "ok",
          prototypeRevision: "proto-wrong",
        }),
      "verify.manifest-conflict",
    );
    expect(err.details.plan_prototype_revision).toBe("proto-plan-v3");
    expect(err.details.requested_prototype_revision).toBe("proto-wrong");
    expect(err.message).toContain("mstar verify status --workflow wf-pkt-plan-conflict");
    expect(readdirSync(join(harness, "evidence", "wf-pkt-plan-conflict", "packets"))).toEqual([]);
  });

  test("repairs N/A prototype_revision with existing prototype_file to ad-hoc even when flags are omitted", () => {
    const harness = makeTempDir("proto-repair-na");
    const protoPath = writeText(join(harness, "proto", "legacy.html"), "<div>LEGACY</div>\n");

    const pktManifestPath = join(harness, "evidence", "wf-repair-pkt", "manifest.json");
    writeText(
      pktManifestPath,
      JSON.stringify({
        version: 1,
        workflow_id: "wf-repair-pkt",
        plan_id: "ad-hoc",
        plan_path: "",
        verification_surface: "unspecified",
        verification_cadence: "ad-hoc",
        goal_contract_revision: "ad-hoc",
        prototype_revision: "N/A",
        prototype_file: protoPath,
        goal_contract: "Legacy goal",
        base_sha: null,
        declared_checkpoints: [],
        async_config: null,
        worktrees: [],
        attempts: [],
        memos: [],
        created_at: "2026-01-01T00:00:00.000Z",
        updated_at: "2026-01-01T00:00:00.000Z",
      }),
    );

    const pkt = buildVerificationPacket({
      harnessRoot: harness,
      workflowId: "wf-repair-pkt",
      cp: "CP1",
      observationText: "clean",
    });
    expect(pkt.prototype_revision).toBe("ad-hoc");
    expect(pkt.prototype_file).toBe(protoPath);
    expect(readFileSync(pkt.packet_path, "utf8")).toContain("- prototype_revision: ad-hoc");
    const pktStatus = inspectVerification({ harnessRoot: harness, workflowId: "wf-repair-pkt" });
    expect(pktStatus.prototype_revision).toBe("ad-hoc");
    expect(pktStatus.prototype_file).toBe(protoPath);
    expect(readFileSync(pktStatus.digest_path, "utf8")).toContain("- prototype_revision: ad-hoc");

    const recManifestPath = join(harness, "evidence", "wf-repair-rec", "manifest.json");
    writeText(
      recManifestPath,
      JSON.stringify({
        version: 1,
        workflow_id: "wf-repair-rec",
        plan_id: "ad-hoc",
        plan_path: "",
        verification_surface: "unspecified",
        verification_cadence: "ad-hoc",
        goal_contract_revision: "ad-hoc",
        prototype_revision: "N/A",
        prototype_file: protoPath,
        goal_contract: "Legacy goal",
        base_sha: null,
        declared_checkpoints: [],
        async_config: null,
        worktrees: [],
        attempts: [],
        memos: [],
        created_at: "2026-01-01T00:00:00.000Z",
        updated_at: "2026-01-01T00:00:00.000Z",
      }),
    );

    recordVerification({
      harnessRoot: harness,
      workflowId: "wf-repair-rec",
      cp: "CP1",
      cpSha: "sha-repair-1",
      verdict: "on-track",
      cwd: harness,
    });
    const recStatus = inspectVerification({ harnessRoot: harness, workflowId: "wf-repair-rec" });
    expect(recStatus.prototype_revision).toBe("ad-hoc");
    expect(recStatus.prototype_file).toBe(protoPath);
    expect(readFileSync(recStatus.digest_path, "utf8")).toContain("- prototype_revision: ad-hoc");
  });

  test("treats ad-hoc prototype_revision as unpinned so init, packet, and record can upgrade once and reject subsequent mismatches", () => {
    const harness = makeTempDir("proto-upgrade-adhoc");
    const protoPath = writeText(join(harness, "proto", "screen.html"), "<div>PROTO</div>\n");

    initVerification({
      harnessRoot: harness,
      workflowId: "wf-adhoc-init",
      prototypeFile: protoPath,
      cwd: harness,
    });
    const initUpgraded = initVerification({
      harnessRoot: harness,
      workflowId: "wf-adhoc-init",
      prototypeRevision: "proto-v2",
      cwd: harness,
    });
    expect(initUpgraded.reinitialized).toBe(true);
    expect(initUpgraded.manifest.prototype_revision).toBe("proto-v2");
    expect(initUpgraded.manifest.prototype_file).toBe(protoPath);
    expect(readFileSync(initUpgraded.digest_path, "utf8")).toContain("- prototype_revision: proto-v2");
    expectVerificationError(
      () =>
        initVerification({
          harnessRoot: harness,
          workflowId: "wf-adhoc-init",
          prototypeRevision: "proto-v3",
          cwd: harness,
        }),
      "verify.manifest-conflict",
    );

    initVerification({
      harnessRoot: harness,
      workflowId: "wf-adhoc-pkt",
      prototypeFile: protoPath,
      cwd: harness,
    });
    const pktUpgraded = buildVerificationPacket({
      harnessRoot: harness,
      workflowId: "wf-adhoc-pkt",
      cp: "CP1",
      observationText: "clean",
      prototypeRevision: "proto-v2",
    });
    expect(pktUpgraded.prototype_revision).toBe("proto-v2");
    expect(readFileSync(pktUpgraded.packet_path, "utf8")).toContain("- prototype_revision: proto-v2");
    const pktStatus = inspectVerification({ harnessRoot: harness, workflowId: "wf-adhoc-pkt" });
    expect(pktStatus.prototype_revision).toBe("proto-v2");
    expect(readFileSync(pktStatus.digest_path, "utf8")).toContain("- prototype_revision: proto-v2");
    expectVerificationError(
      () =>
        buildVerificationPacket({
          harnessRoot: harness,
          workflowId: "wf-adhoc-pkt",
          cp: "CP2",
          observationText: "clean",
          prototypeRevision: "proto-v3",
        }),
      "verify.manifest-conflict",
    );

    initVerification({
      harnessRoot: harness,
      workflowId: "wf-adhoc-rec",
      prototypeFile: protoPath,
      cwd: harness,
    });
    recordVerification({
      harnessRoot: harness,
      workflowId: "wf-adhoc-rec",
      cp: "CP1",
      cpSha: "sha-up-1",
      verdict: "on-track",
      prototypeRevision: "proto-v2",
      cwd: harness,
    });
    const recStatus = inspectVerification({ harnessRoot: harness, workflowId: "wf-adhoc-rec" });
    expect(recStatus.prototype_revision).toBe("proto-v2");
    expect(readFileSync(recStatus.digest_path, "utf8")).toContain("- prototype_revision: proto-v2");
    expectVerificationError(
      () =>
        recordVerification({
          harnessRoot: harness,
          workflowId: "wf-adhoc-rec",
          cp: "CP2",
          cpSha: "sha-up-2",
          verdict: "on-track",
          prototypeRevision: "proto-v3",
          cwd: harness,
        }),
      "verify.manifest-conflict",
    );

    const asyncPlanPath = writeText(join(harness, "plans", "p-async-up.md"), asyncPlanMarkdown());
    initVerification({
      harnessRoot: harness,
      workflowId: "wf-adhoc-plan",
      planId: "p-async-up",
      planFilePath: asyncPlanPath,
      prototypeFile: protoPath,
      cwd: harness,
    });
    const planUpgraded = initVerification({
      harnessRoot: harness,
      workflowId: "wf-adhoc-plan",
      planId: "p-async-up",
      planFilePath: asyncPlanPath,
      prototypeRevision: "proto-v2",
      cwd: harness,
    });
    expect(planUpgraded.manifest.prototype_revision).toBe("proto-v2");
    expectVerificationError(
      () =>
        initVerification({
          harnessRoot: harness,
          workflowId: "wf-adhoc-plan",
          planId: "p-async-up",
          planFilePath: asyncPlanPath,
          prototypeRevision: "proto-v3",
          cwd: harness,
        }),
      "verify.manifest-conflict",
    );
  });

  test("records prototype-drift Steering Memo for pre-implementation prototype pre-checks and resolves on recovery", () => {
    const harness = makeTempDir("verify-proto-drift");
    const protoPath = writeText(join(harness, "proto", "draft.html"), "<main>draft</main>\n");

    initVerification({
      harnessRoot: harness,
      workflowId: "wf-proto-precheck",
      goal: "Prototype covers empty and error states.",
      prototypeFile: protoPath,
      prototypeRevision: "proto-r1",
      cwd: harness,
    });

    const drift = recordVerification({
      harnessRoot: harness,
      workflowId: "wf-proto-precheck",
      cp: "proto-1",
      cpSha: "sha-proto-1",
      verdict: "prototype-drift",
      summary: "Missing error state in draft.",
      counterexample: "Error state omitted on upload failure.",
      cwd: harness,
    });
    expect(drift.attempt.verdict).toBe("prototype-drift");
    expect(drift.attempt.reusable_l4_scope).toBeNull();
    expect(drift.memo).not.toBeNull();
    expect(drift.memo!.verdict).toBe("prototype-drift");
    expect(drift.memo!.status).toBe("open");
    expect(drift.message).toContain("Verdict: prototype-drift");
    expect(readFileSync(drift.digest_path, "utf8")).toContain("prototype-drift");

    const diskStatus = inspectVerification({ harnessRoot: harness, workflowId: "wf-proto-precheck" });
    expect(diskStatus.open_memos).toEqual([drift.memo!.memo_id]);

    const manifestPath = diskStatus.manifest_path;
    const diskManifest = JSON.parse(readFileSync(manifestPath, "utf8")) as { memos: unknown[] };
    diskManifest.memos = [];
    writeText(manifestPath, JSON.stringify(diskManifest, null, 2));

    const fixed = recordVerification({
      harnessRoot: harness,
      workflowId: "wf-proto-precheck",
      cp: "proto-1",
      cpSha: "sha-proto-2",
      verdict: "on-track",
      summary: "Added error state to draft.",
      cwd: harness,
    });
    expect(fixed.attempt.verdict).toBe("on-track");

    const resolved = resolveSteeringMemo({
      harnessRoot: harness,
      workflowId: "wf-proto-precheck",
      memoId: drift.memo!.memo_id,
      disposition: "fixed-and-reverified",
    });
    expect(resolved.memo.verdict).toBe("prototype-drift");
    expect(resolved.memo.status).toBe("resolved");
    expect(resolved.memo.recovery_attempt_id).toBe(fixed.attempt.attempt_id);
  });
});
