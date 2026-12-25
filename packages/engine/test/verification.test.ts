import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { execFileSync } from "node:child_process";
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, rmSync, symlinkSync, utimesSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  BASE_STATUSES,
  LOCKED_PATHS_MANIFEST_REL,
  type BaseStatus,
  VerificationError,
  type VerificationErrorCode,
  bootstrapVerification,
  buildVerificationPacket,
  detectUnitOnlyBehavioralProbe,
  doctorVerification,
  evaluateVerificationGate,
  initVerification,
  inspectVerification,
  lockVerificationTests,
  recordVerification,
  redactVerificationSecrets,
  resolveSteeringMemo,
  unlockVerificationTests,
  validateLockedPathsManifestObject,
} from "../src/domains/workflow/verification.js";
import {
  buildHermeticJourneyEnv,
  prepareJourneyExecution,
  recordVerificationJourney,
} from "../src/domains/workflow/verification-journey.js";
import { MAX_STATUS_CONTENT_LENGTH } from "../src/domains/workflow/gates.js";

const TEMP_DIRS: string[] = [];

function makeTempDir(label: string): string {
  const dir = mkdtempSync(join(tmpdir(), `mstar-verify-${label}-`));
  TEMP_DIRS.push(dir);
  return dir;
}

let savedProcessLang: string | undefined;

beforeEach(() => {
  savedProcessLang = process.env.MSTAR_PROCESS_LANG;
  process.env.MSTAR_PROCESS_LANG = "en";
});

afterEach(() => {
  if (savedProcessLang === undefined) {
    delete process.env.MSTAR_PROCESS_LANG;
  } else {
    process.env.MSTAR_PROCESS_LANG = savedProcessLang;
  }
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
      planId: "p-sync",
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
    const syncInit = initVerification({ harnessRoot: harness, workflowId: "wf-c", planId: "p-sync", planFilePath: validSync });
    const otherPlanInit = initVerification({ harnessRoot: harness, workflowId: "wf-c", planId: "other-plan", planFilePath: validSync });
    expect(otherPlanInit.manifest_path).not.toBe(syncInit.manifest_path);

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

    const otherAdHoc = initVerification({ harnessRoot: harness, workflowId: "wf-standalone-file", planId: "other-plan", cwd: harness });
    expect(otherAdHoc.manifest_path).not.toBe(fromFile.manifest_path);

    const conflictPlan = writeText(join(harness, "plans", "custom-plan.md"), syncPlanMarkdown().replace("plan_id: p-sync", "plan_id: custom-plan"));
    expectVerificationError(
      () => initVerification({ harnessRoot: harness, workflowId: "wf-standalone-file", planId: "custom-plan", planFilePath: conflictPlan, cwd: harness }),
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
          planId: "p-sync",
          cp: "CP1",
          observationText: "clean observation",
        }),
      "verify.invalid-input",
    );
    expect(readdirSync(join(harness, "evidence", "wf-missing-plan", "p-sync", "packets"))).toEqual([]);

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
      planId: "p-sync",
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
      planId: "p-sync",
      cp: "CP2",
      observationText: "inline result ok",
    });
    expect(readFileSync(inlinePkt.packet_path, "utf8")).toContain("inline result ok");

    expectVerificationError(
      () =>
        buildVerificationPacket({
          harnessRoot: harness,
          workflowId: "wf-pkt",
          planId: "p-sync",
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
            planId: "p-sync",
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
        planId: "p-sync",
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
    const pkt1 = buildVerificationPacket({ harnessRoot: harness, workflowId: "wf-memo", planId: "p-sync", cp: "CP1", observationPath: obs });

    const drift = recordVerification({
      harnessRoot: harness,
      workflowId: "wf-memo",
      planId: "p-sync",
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
          planId: "p-sync",
          memoId: "memo-001",
          disposition: "fixed-and-reverified",
        }),
      "verify.recovery-invalid",
    );

    const recovery = recordVerification({
      harnessRoot: harness,
      workflowId: "wf-memo",
      planId: "p-sync",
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
      planId: "p-sync",
      memoId: "memo-001",
      disposition: "fixed-and-reverified",
    });
    expect(resolved.replayed).toBe(false);
    expect(resolved.memo.status).toBe("resolved");
    expect(resolved.memo.recovery_attempt_id).toBe("att-002");

    const replayed = resolveSteeringMemo({
      harnessRoot: harness,
      workflowId: "wf-memo",
      planId: "p-sync",
      memoId: "memo-001",
      disposition: "fixed-and-reverified",
    });
    expect(replayed.replayed).toBe(true);

    expectVerificationError(
      () =>
        resolveSteeringMemo({
          harnessRoot: harness,
          workflowId: "wf-memo",
          planId: "p-sync",
          memoId: "memo-001",
          disposition: "owner-waived",
          reason: "different",
        }),
      "verify.memo-already-resolved",
    );

    const inspected = inspectVerification({ harnessRoot: harness, workflowId: "wf-memo", planId: "p-sync" });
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
      () => buildVerificationPacket({ harnessRoot: harness, workflowId: "wf-async", planId: "p-async", cp: "sidecar-1", baseObservationPath: baseObs }),
      "verify.invalid-input",
    );

    const pkt = buildVerificationPacket({
      harnessRoot: harness,
      workflowId: "wf-async",
      planId: "p-async",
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
      planId: "p-async",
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

  test("async-sidecar inspect next[] argv includes paired observation flags that clear missing_checkpoints", () => {
    const harness = makeTempDir("async-next");
    const planPath = writeText(join(harness, "plans", "p-async.md"), asyncPlanMarkdown());
    initVerification({ harnessRoot: harness, workflowId: "wf-async-next", planId: "p-async", planFilePath: planPath });

    const before = inspectVerification({
      harnessRoot: harness,
      workflowId: "wf-async-next",
      planId: "p-async",
      planFilePath: planPath,
    });
    expect(before.gate?.applicable).toBe(true);
    expect(before.gate?.ok).toBe(false);
    expect(before.gate?.missing_checkpoints).toEqual(["sidecar"]);

    const recordArgv = before.next.find((argv) => argv[0] === "mstar" && argv[1] === "verify" && argv[2] === "record");
    expect(recordArgv).toBeDefined();
    expect(recordArgv).toEqual([
      "mstar",
      "verify",
      "record",
      "--workflow",
      "wf-async-next",
      "--plan",
      "p-async",
      "--cp",
      "sidecar",
      "--verdict",
      "on-track",
      "--base-observation",
      "<abs-path>",
      "--cp-observation",
      "<abs-path>",
    ]);

    const baseObs = writeText(join(harness, "obs", "base.txt"), "exit=0\n");
    const cpObs = writeText(join(harness, "obs", "cp.txt"), "exit=0\n");
    const flagValue = (argv: string[], flag: string): string | undefined => {
      const idx = argv.indexOf(flag);
      return idx >= 0 ? argv[idx + 1] : undefined;
    };
    const filled = [...recordArgv!];
    const baseIdx = filled.indexOf("--base-observation");
    const cpIdx = filled.indexOf("--cp-observation");
    filled[baseIdx + 1] = baseObs;
    filled[cpIdx + 1] = cpObs;

    recordVerification({
      harnessRoot: harness,
      workflowId: flagValue(filled, "--workflow")!,
      planId: flagValue(filled, "--plan"),
      cp: flagValue(filled, "--cp")!,
      verdict: flagValue(filled, "--verdict") as "on-track",
      baseObservationPath: flagValue(filled, "--base-observation"),
      cpObservationPath: flagValue(filled, "--cp-observation"),
    });

    const after = inspectVerification({
      harnessRoot: harness,
      workflowId: "wf-async-next",
      planId: "p-async",
      planFilePath: planPath,
    });
    expect(after.gate?.missing_checkpoints).toEqual([]);
    expect(after.gate?.ok).toBe(true);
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
      () => buildVerificationPacket({ harnessRoot: harness, workflowId: "wf-sym", planId: "p-sync", cp: "CP1", observationPath: linkToSource }),
      "verify.packet-contaminated",
    );
    const reviewRes = buildVerificationPacket({
      harnessRoot: harness,
      workflowId: "wf-sym",
      planId: "p-sync",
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
          planId: "p-async",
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
    const guardInit = initVerification({ harnessRoot: harness, workflowId: "wf-guard", planId: "p-sync", planFilePath: planPath });

    const mismatchedManifest = JSON.parse(readFileSync(guardInit.manifest_path, "utf8")) as { plan_id: string };
    mismatchedManifest.plan_id = "other-plan";
    writeText(guardInit.manifest_path, JSON.stringify(mismatchedManifest, null, 2));
    const mismatch = evaluateVerificationGate({
      harnessRoot: harness,
      workflowId: "wf-guard",
      planId: "p-sync",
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
    expect(absent.applicable).toBe(true);
    expect(absent.ok).toBe(false);
    expect(absent.missing_checkpoints).toEqual(["manifest-plan-mismatch"]);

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

    writeText(join(harness, "evidence", "wf-guard", "p-sync", "manifest.json"), "{not-json");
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
    const handPath = join(harness, "evidence", "wf-withmani", "p-sync", "steering", "hand-memo.md");
    writeText(handPath, "---\nmemo_id: hand-01\nstatus: open\n---\n\n# Hand memo\n");

    const resolvedWithManifest = resolveSteeringMemo({
      harnessRoot: harness,
      workflowId: "wf-withmani",
      planId: "p-sync",
      memoId: "hand-01",
      disposition: "fixed-and-reverified",
      reason: "Verified externally before manifest entry",
    });
    expect(resolvedWithManifest.memo.status).toBe("resolved");
    expect(resolvedWithManifest.warnings.length).toBeGreaterThan(0);
    const state = inspectVerification({ harnessRoot: harness, workflowId: "wf-withmani", planId: "p-sync" });
    expect(state.manifest!.memos.some((m) => m.memo_id === "hand-01" && m.status === "resolved")).toBe(true);
    expect(state.open_memos).toEqual([]);
  });

  test("hardens sequence allocation, explicit pre-failure rejection, lockfile, and schema validation (I-4..I-8)", () => {
    const harness = makeTempDir("harden");
    const planPath = writeText(join(harness, "plans", "p-sync.md"), syncPlanMarkdown());
    initVerification({ harnessRoot: harness, workflowId: "wf-harden", planId: "p-sync", planFilePath: planPath });

    const preMemoPath = join(harness, "evidence", "wf-harden", "p-sync", "steering", "memo-001.md");
    writeText(preMemoPath, "---\nmemo_id: memo-001\nstatus: open\n---\n\n# Preserve me\n");

    const passFirst = recordVerification({
      harnessRoot: harness,
      workflowId: "wf-harden",
      planId: "p-sync",
      cp: "CP1",
      cpSha: "sha-1",
      verdict: "on-track",
    });
    const driftSecond = recordVerification({
      harnessRoot: harness,
      workflowId: "wf-harden",
      planId: "p-sync",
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
          planId: "p-sync",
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
          planId: "p-sync",
          cp: "../escape",
          cpSha: "sha-3",
          verdict: "on-track",
        }),
      "verify.invalid-input",
    );

    const lockPath = join(harness, "evidence", "wf-harden", "p-sync", ".manifest.lock");
    writeText(lockPath, `${process.pid}\n`);
    expectVerificationError(
      () =>
        recordVerification({
          harnessRoot: harness,
          workflowId: "wf-harden",
          planId: "p-sync",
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
      planId: "p-sync",
      cp: "CP1",
      cpSha: "sha-4",
      verdict: "on-track",
    });
    expect(reclaimed.attempt.verdict).toBe("on-track");
    expect(existsSync(lockPath)).toBe(false);

    writeText(join(harness, "evidence", "wf-harden", "p-sync", "manifest.json"), JSON.stringify({ version: 1 }));
    expectVerificationError(
      () => inspectVerification({ harnessRoot: harness, workflowId: "wf-harden", planId: "p-sync" }),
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
      planId: "p-sync",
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
      planId: "p-sync",
      memoId: drift.memo!.memo_id,
      disposition: "owner-waived",
      reason: "Replaced cleanly",
    });
    const updatedMemo = readFileSync(drift.memo!.memo_path, "utf8");
    expect(updatedMemo.match(/## Resolution/g)?.length).toBe(1);
    expect(updatedMemo).toContain("Replaced cleanly");
    expect(updatedMemo).not.toContain("stale");

    const outsideFile = writeText(join(harness, "outside.md"), "---\nstatus: open\n---\n");
    const manifestPath = join(harness, "evidence", "wf-contain", "p-sync", "manifest.json");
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
          planId: "p-sync",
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

    const steeringDir = join(harness, "evidence", "wf-style", "p-sync", "steering");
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
      planId: "p-sync",
      memoId: "memo-901",
      disposition: "owner-waived",
      reason: "Acknowledged",
    });
    resolveSteeringMemo({
      harnessRoot: harness,
      workflowId: "wf-style",
      planId: "p-sync",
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
    const initA = initVerification({ harnessRoot: harness, workflowId: "wf-shared", planId: "p-a", planFilePath: planAPath });
    const initB = initVerification({ harnessRoot: harness, workflowId: "wf-shared", planId: "p-b", planFilePath: planBPath });
    expect(initA.manifest_path).not.toBe(initB.manifest_path);
    recordVerification({
      harnessRoot: harness,
      workflowId: "wf-shared",
      planId: "p-a",
      cp: "CP1",
      cpSha: "sha-a1",
      verdict: "impl-drift",
      counterexample: "Plan A drift",
    });

    const gateA = evaluateVerificationGate({
      harnessRoot: harness,
      workflowId: "wf-shared",
      planId: "p-a",
      planFilePath: planAPath,
    });
    expect(gateA.ok).toBe(false);
    expect(gateA.open_memos).toEqual(["memo-001"]);

    const gateB = evaluateVerificationGate({
      harnessRoot: harness,
      workflowId: "wf-shared",
      planId: "p-b",
      planFilePath: planBPath,
    });
    expect(gateB.ok).toBe(false);
    expect(gateB.missing_checkpoints).toEqual(["CP1", "CP2"]);
    expect(gateB.open_memos).toEqual([]);

    const manifestB = JSON.parse(readFileSync(initB.manifest_path, "utf8")) as { plan_id: string };
    manifestB.plan_id = "p-a";
    writeText(initB.manifest_path, JSON.stringify(manifestB, null, 2));
    const inspectedB = inspectVerification({
      harnessRoot: harness,
      workflowId: "wf-shared",
      planId: "p-b",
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
      planId: "p-sync",
      cp: "CP1",
      cpSha: "sha-1",
      verdict: "impl-drift",
      counterexample: "Transient failure",
    });
    const originalMemoContent = readFileSync(drift.memo!.memo_path, "utf8");
    const resolved = resolveSteeringMemo({
      harnessRoot: harness,
      workflowId: "wf-heal",
      planId: "p-sync",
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
      planId: "p-sync",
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
    const steeringDir = join(harness, "evidence", "wf-symlink", "p-sync", "steering");
    mkdirSync(steeringDir, { recursive: true });
    symlinkSync(externalMemo, join(steeringDir, "memo-ext.md"));

    const gate = evaluateVerificationGate({
      harnessRoot: harness,
      workflowId: "wf-symlink",
      planId: "p-sync",
      planFilePath: planPath,
    });
    expect(gate.open_memos).toEqual([]);
    const inspected = inspectVerification({ harnessRoot: harness, workflowId: "wf-symlink", planId: "p-sync" });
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
          planId: "p-sync",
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
      planId: "p-final",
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
      join(harness, "evidence", "wf-none-memo", "p-none", "steering", "memo-001.md"),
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

    const isolatedOtherPlan = evaluateVerificationGate({
      harnessRoot: harness,
      workflowId: "wf-final-memo",
      planId: "other-plan",
      planFilePath: finalPlanPath,
    });
    expect(isolatedOtherPlan.applicable).toBe(false);
    expect(isolatedOtherPlan.ok).toBe(true);
    expect(isolatedOtherPlan.open_memos).toEqual([]);

    resolveSteeringMemo({
      harnessRoot: harness,
      workflowId: "wf-final-memo",
      planId: "p-final",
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
          planId: "p-sync",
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
          planId: "p-sync",
          cp: "CP1",
          verdict: "on-track",
          prototypeRevision: "proto-9",
        }),
      "verify.manifest-conflict",
    );
    expect(recConflict.message).toContain("mstar verify status --workflow wf-plan-ok");
    expect(inspectVerification({ harnessRoot: harness, workflowId: "wf-plan-ok", planId: "p-sync" }).attempts_count).toBe(0);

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
          planId: "p-na",
          cp: "CP1",
          observationText: "ok",
          prototypeRevision: "proto-wrong",
        }),
      "verify.manifest-conflict",
    );
    expect(err.details.plan_prototype_revision).toBe("proto-plan-v3");
    expect(err.details.requested_prototype_revision).toBe("proto-wrong");
    expect(err.message).toContain("mstar verify status --workflow wf-pkt-plan-conflict");
    expect(readdirSync(join(harness, "evidence", "wf-pkt-plan-conflict", "p-na", "packets"))).toEqual([]);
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

  test("evaluateVerificationGate blocks on open Steering Memos when planFilePath is omitted or ENOENT", () => {
    const harness = makeTempDir("p0-1-absent-plan");
    const missingPlanPath = join(harness, "plans", "deleted-plan.md");

    const cleanOmitted = evaluateVerificationGate({
      harnessRoot: harness,
      workflowId: "wf-absent",
      planId: "p-clean",
    });
    expect(cleanOmitted.applicable).toBe(false);
    expect(cleanOmitted.ok).toBe(true);
    expect(cleanOmitted.open_memos).toEqual([]);

    const cleanMissing = evaluateVerificationGate({
      harnessRoot: harness,
      workflowId: "wf-absent",
      planId: "p-clean",
      planFilePath: missingPlanPath,
    });
    expect(cleanMissing.applicable).toBe(false);
    expect(cleanMissing.ok).toBe(true);
    expect(cleanMissing.open_memos).toEqual([]);

    const drift = recordVerification({
      harnessRoot: harness,
      workflowId: "wf-absent",
      planId: "p-memo",
      cp: "CP1",
      cpSha: "sha-1",
      verdict: "impl-drift",
      counterexample: "Drift before plan file was removed",
      cwd: harness,
    });
    expect(drift.memo).not.toBeNull();

    const blockedOmitted = evaluateVerificationGate({
      harnessRoot: harness,
      workflowId: "wf-absent",
      planId: "p-memo",
    });
    expect(blockedOmitted.applicable).toBe(true);
    expect(blockedOmitted.ok).toBe(false);
    expect(blockedOmitted.open_memos).toEqual([drift.memo!.memo_id]);

    const blockedMissing = evaluateVerificationGate({
      harnessRoot: harness,
      workflowId: "wf-absent",
      planId: "p-memo",
      planFilePath: missingPlanPath,
    });
    expect(blockedMissing.applicable).toBe(true);
    expect(blockedMissing.ok).toBe(false);
    expect(blockedMissing.open_memos).toEqual([drift.memo!.memo_id]);

    const unaffectedOtherPlan = evaluateVerificationGate({
      harnessRoot: harness,
      workflowId: "wf-absent",
      planId: "p-clean",
      planFilePath: missingPlanPath,
    });
    expect(unaffectedOtherPlan.applicable).toBe(false);
    expect(unaffectedOtherPlan.ok).toBe(true);
    expect(unaffectedOtherPlan.open_memos).toEqual([]);

    const diskOnlyMemoPath = join(harness, "evidence", "wf-disk-absent", "p-disk", "steering", "memo-900.md");
    writeText(diskOnlyMemoPath, "---\nmemo_id: memo-900\nstatus: open\n---\n\n# Disk memo\n");
    const blockedDiskOnly = evaluateVerificationGate({
      harnessRoot: harness,
      workflowId: "wf-disk-absent",
      planId: "p-disk",
    });
    expect(blockedDiskOnly.applicable).toBe(true);
    expect(blockedDiskOnly.ok).toBe(false);
    expect(blockedDiskOnly.open_memos).toEqual(["memo-900"]);
  });

  test("isolates multiple plans sharing an iteration workflowId across init, packet, record, memo, and status", () => {
    const harness = makeTempDir("p0-2-multi-plan");
    const planAPath = writeText(join(harness, "plans", "plan-a.md"), syncPlanMarkdown().replace("plan_id: p-sync", "plan_id: plan-a"));
    const planBPath = writeText(join(harness, "plans", "plan-b.md"), syncPlanMarkdown().replace("plan_id: p-sync", "plan_id: plan-b"));

    const initA = initVerification({ harnessRoot: harness, workflowId: "iter-1", planId: "plan-a", planFilePath: planAPath });
    const initB = initVerification({ harnessRoot: harness, workflowId: "iter-1", planId: "plan-b", planFilePath: planBPath });
    expect(initA.evidence_root).toBe(join(harness, "evidence", "iter-1", "plan-a"));
    expect(initB.evidence_root).toBe(join(harness, "evidence", "iter-1", "plan-b"));
    expect(initA.manifest_path).not.toBe(initB.manifest_path);

    const singleInit = initVerification({ harnessRoot: harness, workflowId: "iter-single", planId: "iter-single", goal: "Same id" });
    expect(singleInit.evidence_root).toBe(join(harness, "evidence", "iter-single"));

    const pktA = buildVerificationPacket({ harnessRoot: harness, workflowId: "iter-1", planId: "plan-a", cp: "CP1", observationText: "plan a obs" });
    const pktB = buildVerificationPacket({ harnessRoot: harness, workflowId: "iter-1", planId: "plan-b", cp: "CP1", observationText: "plan b obs" });
    expect(pktA.packet_path).toContain(join("iter-1", "plan-a", "packets"));
    expect(pktB.packet_path).toContain(join("iter-1", "plan-b", "packets"));

    const driftA = recordVerification({
      harnessRoot: harness,
      workflowId: "iter-1",
      planId: "plan-a",
      cp: "CP1",
      cpSha: "sha-a",
      verdict: "impl-drift",
      packetPath: pktA.packet_path,
      counterexample: "Plan A drift",
    });
    recordVerification({
      harnessRoot: harness,
      workflowId: "iter-1",
      planId: "plan-b",
      cp: "CP1",
      cpSha: "sha-b1",
      verdict: "on-track",
      packetPath: pktB.packet_path,
    });
    recordVerification({
      harnessRoot: harness,
      workflowId: "iter-1",
      planId: "plan-b",
      cp: "CP2",
      cpSha: "sha-b2",
      verdict: "on-track",
    });

    const gateA = evaluateVerificationGate({ harnessRoot: harness, workflowId: "iter-1", planId: "plan-a", planFilePath: planAPath });
    const gateB = evaluateVerificationGate({ harnessRoot: harness, workflowId: "iter-1", planId: "plan-b", planFilePath: planBPath });
    expect(gateA.ok).toBe(false);
    expect(gateA.open_memos).toEqual([driftA.memo!.memo_id]);
    expect(gateB.ok).toBe(true);
    expect(gateB.open_memos).toEqual([]);

    const statusA = inspectVerification({ harnessRoot: harness, workflowId: "iter-1", planId: "plan-a" });
    expect(statusA.open_memos).toEqual([driftA.memo!.memo_id]);
    expect(statusA.next.some((cmd) => cmd.includes("--plan") && cmd.includes("plan-a"))).toBe(true);

    const statusB = inspectVerification({ harnessRoot: harness, workflowId: "iter-1", planId: "plan-b" });
    expect(statusB.open_memos).toEqual([]);
    expect(statusB.attempts_count).toBe(2);

    const staleLockPath = join(initB.evidence_root, ".manifest.lock");
    writeText(staleLockPath, "not-a-pid\n");
    const oldTime = new Date(Date.now() - 60_000);
    utimesSync(staleLockPath, oldTime, oldTime);
    const reclaimed = recordVerification({
      harnessRoot: harness,
      workflowId: "iter-1",
      planId: "plan-b",
      cp: "CP2",
      cpSha: "sha-b3",
      verdict: "on-track",
    });
    expect(reclaimed.attempt.verdict).toBe("on-track");
    expect(existsSync(staleLockPath)).toBe(false);
  });

  test("recordVerification inspects observation files for contamination, trims blank packetPath, and confines packetPath to packetsDir", () => {
    const harness = makeTempDir("p0-3-record-hygiene");
    const cleanBase = writeText(join(harness, "obs", "base.txt"), "exit=0\n");
    const cleanCp = writeText(join(harness, "obs", "cp.txt"), "exit=0\n");
    const rawSource = writeText(join(harness, "src", "leak.ts"), "export const secret = 1;\n");
    const rawDiff = writeText(join(harness, "obs", "log.txt"), "diff --git a/x b/x\n");

    expectVerificationError(
      () =>
        recordVerification({
          harnessRoot: harness,
          workflowId: "wf-rec-hygiene",
          cp: "CP1",
          verdict: "on-track",
          baseObservationPath: rawSource,
          cpObservationPath: cleanCp,
          cwd: harness,
        }),
      "verify.packet-contaminated",
    );
    expectVerificationError(
      () =>
        recordVerification({
          harnessRoot: harness,
          workflowId: "wf-rec-hygiene",
          cp: "CP1",
          verdict: "on-track",
          baseObservationPath: cleanBase,
          cpObservationPath: rawDiff,
          cwd: harness,
        }),
      "verify.packet-contaminated",
    );
    expect(existsSync(join(harness, "evidence", "wf-rec-hygiene"))).toBe(false);

    const blankPacket = recordVerification({
      harnessRoot: harness,
      workflowId: "wf-rec-hygiene",
      cp: "CP1",
      verdict: "on-track",
      packetPath: "",
      cwd: harness,
    });
    expect(blankPacket.attempt.packet_path).toBeNull();

    const whitespacePacket = recordVerification({
      harnessRoot: harness,
      workflowId: "wf-rec-hygiene",
      cp: "CP2",
      verdict: "on-track",
      packetPath: "   ",
      cwd: harness,
    });
    expect(whitespacePacket.attempt.packet_path).toBeNull();

    const outsidePacket = writeText(join(harness, "outside-packet.md"), "# Fake packet\n");
    expectVerificationError(
      () =>
        recordVerification({
          harnessRoot: harness,
          workflowId: "wf-rec-hygiene",
          cp: "CP3",
          verdict: "on-track",
          packetPath: outsidePacket,
          cwd: harness,
        }),
      "verify.invalid-input",
    );

    const packetsDir = join(harness, "evidence", "wf-rec-hygiene", "packets");
    mkdirSync(packetsDir, { recursive: true });
    const symlinkPacket = join(packetsDir, "escape.md");
    symlinkSync(outsidePacket, symlinkPacket);
    expectVerificationError(
      () =>
        recordVerification({
          harnessRoot: harness,
          workflowId: "wf-rec-hygiene",
          cp: "CP3",
          verdict: "on-track",
          packetPath: symlinkPacket,
          cwd: harness,
        }),
      "verify.invalid-input",
    );

    const pkt = buildVerificationPacket({
      harnessRoot: harness,
      workflowId: "wf-rec-hygiene",
      cp: "CP3",
      observationText: "clean",
    });
    const validPacketRec = recordVerification({
      harnessRoot: harness,
      workflowId: "wf-rec-hygiene",
      cp: "CP3",
      verdict: "on-track",
      packetPath: pkt.packet_path,
      cwd: harness,
    });
    expect(validPacketRec.attempt.packet_path).toBe(realpathSync(pkt.packet_path));
  });

  test("evaluateVerificationGate surfaces root-level unscoped memos without leaking other plans (QC-2 F-001)", () => {
    const harness = makeTempDir("root-memo-check");
    const planAPath = writeText(join(harness, "plans", "plan-a.md"), syncPlanMarkdown().replace("plan_id: p-sync", "plan_id: plan-a"));

    const unscoped = recordVerification({
      harnessRoot: harness,
      workflowId: "iter-1",
      cp: "CP1",
      cpSha: "sha-root",
      verdict: "impl-drift",
      counterexample: "Omitted planId drift",
      cwd: harness,
    });
    expect(unscoped.memo).not.toBeNull();
    const gateWithUnscoped = evaluateVerificationGate({
      harnessRoot: harness,
      workflowId: "iter-1",
      planId: "plan-a",
      planFilePath: planAPath,
    });
    expect(gateWithUnscoped.ok).toBe(false);
    expect(gateWithUnscoped.open_memos).toEqual([unscoped.memo!.memo_id]);

    const diskMemoPath = join(harness, "evidence", "iter-disk", "steering", "memo-777.md");
    writeText(diskMemoPath, "---\nmemo_id: memo-777\nstatus: open\n---\n\n# Disk root memo\n");
    const gateWithDiskRoot = evaluateVerificationGate({
      harnessRoot: harness,
      workflowId: "iter-disk",
      planId: "plan-a",
    });
    expect(gateWithDiskRoot.ok).toBe(false);
    expect(gateWithDiskRoot.open_memos).toEqual(["memo-777"]);

    const otherManifestPath = join(harness, "evidence", "iter-other", "manifest.json");
    writeText(
      otherManifestPath,
      JSON.stringify(
        {
          version: 1,
          workflow_id: "iter-other",
          plan_id: "other-plan",
          plan_path: "",
          verification_surface: "unspecified",
          verification_cadence: "ad-hoc",
          goal_contract_revision: "ad-hoc",
          prototype_revision: "N/A",
          prototype_file: null,
          goal_contract: null,
          base_sha: null,
          declared_checkpoints: [],
          async_config: null,
          worktrees: [],
          attempts: [],
          memos: [
            {
              memo_id: "memo-other",
              status: "open",
              cp: "CP1",
              cp_sha: "sha-other",
              attempt_id: "att-001",
              verdict: "impl-drift",
              memo_path: join(harness, "evidence", "iter-other", "steering", "memo-other.md"),
              counterexample: "Other plan only",
              disposition: null,
              recovery_cp_sha: null,
              recovery_attempt_id: null,
              recovery_note: null,
              created_at: new Date().toISOString(),
              resolved_at: null,
            },
          ],
          created_at: new Date().toISOString(),
          updated_at: new Date().toISOString(),
        },
        null,
        2,
      ),
    );
    const gateOtherIsolated = evaluateVerificationGate({
      harnessRoot: harness,
      workflowId: "iter-other",
      planId: "plan-a",
    });
    expect(gateOtherIsolated.ok).toBe(true);
    expect(gateOtherIsolated.open_memos).toEqual([]);
  });

  test("memo recovery hints include --plan only when plan_id differs from workflow_id (QC-1 F-001 / QC-2 F-006)", () => {
    const harness = makeTempDir("memo-plan-hint");
    const distinct = recordVerification({
      harnessRoot: harness,
      workflowId: "iter-hint",
      planId: "plan-x",
      cp: "CP1",
      cpSha: "sha-x",
      verdict: "impl-drift",
      counterexample: "Needs --plan",
      cwd: harness,
    });
    const distinctContent = readFileSync(distinct.memo!.memo_path, "utf8");
    expect(distinctContent).toContain("mstar verify resolve-memo --workflow <workflow-id> --plan plan-x --memo <memo-id>");

    const same = recordVerification({
      harnessRoot: harness,
      workflowId: "wf-same",
      planId: "wf-same",
      cp: "CP1",
      cpSha: "sha-s",
      verdict: "impl-drift",
      counterexample: "No --plan needed",
      cwd: harness,
    });
    const sameContent = readFileSync(same.memo!.memo_path, "utf8");
    expect(sameContent).toContain("mstar verify resolve-memo --workflow <workflow-id> --memo <memo-id>");
    expect(sameContent).not.toContain("--plan wf-same");
  });

  test("evaluateVerificationGate handles corrupt manifest when plan absent/non-checkpoint and EISDIR read errors (QC-2 F-002)", () => {
    const harness = makeTempDir("gate-corrupt-absent");
    writeText(join(harness, "evidence", "wf-bad", "p-1", "manifest.json"), "{broken");
    const absentCorrupt = evaluateVerificationGate({
      harnessRoot: harness,
      workflowId: "wf-bad",
      planId: "p-1",
    });
    expect(absentCorrupt.applicable).toBe(true);
    expect(absentCorrupt.ok).toBe(false);
    expect(absentCorrupt.missing_checkpoints).toEqual(["manifest-invalid"]);

    const adHocPlan = writeText(join(harness, "plans", "p-1.md"), "---\nplan_id: p-1\nverification_surface: none\n---\n\n# Plan\n");
    const nonCpCorrupt = evaluateVerificationGate({
      harnessRoot: harness,
      workflowId: "wf-bad",
      planId: "p-1",
      planFilePath: adHocPlan,
    });
    expect(nonCpCorrupt.applicable).toBe(true);
    expect(nonCpCorrupt.ok).toBe(false);
    expect(nonCpCorrupt.missing_checkpoints).toEqual(["manifest-invalid"]);

    const dirAsPlan = join(harness, "plans", "dir-plan.md");
    mkdirSync(dirAsPlan, { recursive: true });
    writeText(
      join(harness, "evidence", "wf-eisdir", "p-eisdir", "manifest.json"),
      JSON.stringify({
        version: 1,
        workflow_id: "wf-eisdir",
        plan_id: "p-eisdir",
        plan_path: dirAsPlan,
        verification_surface: "unspecified",
        verification_cadence: "ad-hoc",
        goal_contract_revision: "ad-hoc",
        prototype_revision: "N/A",
        prototype_file: null,
        goal_contract: null,
        base_sha: null,
        declared_checkpoints: [],
        async_config: null,
        worktrees: [],
        attempts: [],
        memos: [
          {
            memo_id: "memo-manifest-only",
            status: "open",
            cp: "CP1",
            cp_sha: "sha-e",
            attempt_id: "att-001",
            verdict: "impl-drift",
            memo_path: join(harness, "evidence", "wf-eisdir", "p-eisdir", "steering", "memo-manifest-only.md"),
            counterexample: "Only in manifest",
            disposition: null,
            recovery_cp_sha: null,
            recovery_attempt_id: null,
            recovery_note: null,
            created_at: new Date().toISOString(),
            resolved_at: null,
          },
        ],
        created_at: new Date().toISOString(),
        updated_at: new Date().toISOString(),
      }),
    );
    const eisdirGate = evaluateVerificationGate({
      harnessRoot: harness,
      workflowId: "wf-eisdir",
      planId: "p-eisdir",
      planFilePath: dirAsPlan,
    });
    expect(eisdirGate.applicable).toBe(true);
    expect(eisdirGate.ok).toBe(false);
    expect(eisdirGate.missing_checkpoints).toEqual(["plan-unreadable"]);
    expect(eisdirGate.open_memos).toEqual(["memo-manifest-only"]);
  });

  test("inspectVerification aligns basename fallback and root-manifest gate evaluation (QC-2 F-003)", () => {
    const harness = makeTempDir("inspect-align");
    const noIdPlanPath = writeText(
      join(harness, "plans", "fallback-name.md"),
      "---\nverification_surface: logic\nverification_cadence: sync-checkpoint\n---\n\n## Verification Checkpoints\n\n- CP1: Check\n",
    );
    const initFallback = initVerification({ harnessRoot: harness, workflowId: "wf-fb", planFilePath: noIdPlanPath });
    expect(initFallback.evidence_root).toBe(join(harness, "evidence", "wf-fb", "fallback-name"));
    const inspectedFallback = inspectVerification({ harnessRoot: harness, workflowId: "wf-fb", planFilePath: noIdPlanPath });
    expect(inspectedFallback.exists).toBe(true);
    expect(inspectedFallback.evidence_root).toBe(initFallback.evidence_root);

    const rootPlanPath = writeText(
      join(harness, "plans", "root-plan.md"),
      syncPlanMarkdown().replace("plan_id: p-sync", "plan_id: root-plan"),
    );
    const rootManifestPath = join(harness, "evidence", "wf-root-only", "manifest.json");
    writeText(
      rootManifestPath,
      JSON.stringify({
        version: 1,
        workflow_id: "wf-root-only",
        plan_id: "root-plan",
        plan_path: rootPlanPath,
        verification_surface: "logic",
        verification_cadence: "sync-checkpoint",
        goal_contract_revision: "1",
        prototype_revision: "N/A",
        prototype_file: null,
        goal_contract: null,
        base_sha: "sha-base",
        declared_checkpoints: ["CP1"],
        async_config: null,
        worktrees: [],
        attempts: [
          {
            attempt_id: "att-001",
            cp: "CP1",
            cp_sha: "sha-1",
            verdict: "on-track",
            packet_path: null,
            report_path: null,
            summary: null,
            base_observation_path: null,
            cp_observation_path: null,
            counterexample: null,
            gap: null,
            reusable_l4_scope: "CP1",
            recorded_at: new Date().toISOString(),
          },
        ],
        memos: [],
        created_at: new Date().toISOString(),
        updated_at: new Date().toISOString(),
      }),
    );
    const inspectedRoot = inspectVerification({ harnessRoot: harness, workflowId: "wf-root-only" });
    expect(inspectedRoot.exists).toBe(true);
    expect(inspectedRoot.gate?.manifest_path).toBe(rootManifestPath);
    expect(inspectedRoot.gate?.attempts_count).toBe(1);
    expect(inspectedRoot.gate?.ok).toBe(true);
    expect(inspectedRoot.gate?.missing_checkpoints).toEqual([]);
  });

  test("rejects reserved planId subdirectory names packets and steering (QC-2 F-005)", () => {
    const harness = makeTempDir("reserved-plan-id");
    expectVerificationError(
      () => initVerification({ harnessRoot: harness, workflowId: "iter-res", planId: "packets", goal: "Bad" }),
      "verify.invalid-input",
    );
    expectVerificationError(
      () => initVerification({ harnessRoot: harness, workflowId: "iter-res", planId: "steering", goal: "Bad" }),
      "verify.invalid-input",
    );
  });

  test("pure-SDD boundary refuses observation, base/cp observation, report, sdd dir itself, and symlinks into sdd/ (AC-1)", () => {
    const harness = makeTempDir("pure-sdd");
    const sddDir = join(harness, "sdd");
    const sddObs = writeText(join(sddDir, "plan-a", "obs.txt"), "clean output\n");
    const sddReport = writeText(join(sddDir, "plan-a", "report.md"), "clean report\n");
    const cleanObs = writeText(join(harness, "evidence", "wf-sdd", "cp-1", "att-001", "obs.txt"), "clean output\n");
    const siblingObs = writeText(join(harness, "sdd-notes", "obs.txt"), "clean sibling output\n");
    const linkToSddObs = join(harness, "evidence", "wf-sdd", "link-obs.txt");
    const linkToSddReport = join(harness, "evidence", "wf-sdd", "link-report.md");
    symlinkSync(sddObs, linkToSddObs);
    symlinkSync(sddReport, linkToSddReport);

    for (const badPath of [sddObs, sddDir, linkToSddObs]) {
      const obsErr = expectVerificationError(
        () =>
          buildVerificationPacket({
            harnessRoot: harness,
            workflowId: "wf-sdd",
            cp: "CP1",
            observationPath: badPath,
          }),
        "verify.invalid-input",
      );
      expect(obsErr.message).toContain(join(harness, "evidence", "wf-sdd"));
      expect(obsErr.message).toContain("{base,cp-<k>}/<attempt>/");

      const baseErr = expectVerificationError(
        () =>
          buildVerificationPacket({
            harnessRoot: harness,
            workflowId: "wf-sdd",
            planId: "plan-a",
            cp: "CP1",
            baseObservationPath: badPath,
            cpObservationPath: cleanObs,
          }),
        "verify.invalid-input",
      );
      expect(baseErr.message).toContain(join(harness, "evidence", "wf-sdd", "plan-a"));

      const cpErr = expectVerificationError(
        () =>
          recordVerification({
            harnessRoot: harness,
            workflowId: "wf-sdd",
            cp: "CP1",
            verdict: "on-track",
            cpObservationPath: badPath,
          }),
        "verify.invalid-input",
      );
      expect(cpErr.message).toContain("{base,cp-<k>}/<attempt>/");
    }

    for (const badReport of [sddReport, sddDir, linkToSddReport]) {
      const reportErr = expectVerificationError(
        () =>
          recordVerification({
            harnessRoot: harness,
            workflowId: "wf-sdd",
            cp: "CP1",
            verdict: "on-track",
            reportPath: badReport,
          }),
        "verify.invalid-input",
      );
      expect(reportErr.message).toContain(join(harness, "evidence", "wf-sdd"));
    }

    expect(existsSync(join(harness, "evidence", "wf-sdd", "manifest.json"))).toBe(false);

    const siblingPacket = buildVerificationPacket({
      harnessRoot: harness,
      workflowId: "wf-sdd-sibling",
      cp: "CP1",
      observationPath: siblingObs,
    });
    expect(existsSync(siblingPacket.packet_path)).toBe(true);

    const contaminated = writeText(join(harness, "evidence", "wf-sdd-sibling", "bad.diff"), "diff --git a/x b/x\n");
    expectVerificationError(
      () =>
        buildVerificationPacket({
          harnessRoot: harness,
          workflowId: "wf-sdd-sibling",
          cp: "CP2",
          observationPath: contaminated,
        }),
      "verify.packet-contaminated",
    );
  });

  test("base_status and base_reason validate cleanly, persist across verbs, and normalize historical manifests without mutation (AC-2)", () => {
    const harness = makeTempDir("base-status");
    expect(BASE_STATUSES).toEqual(["captured", "feature-absent", "not-applicable"]);

    expectVerificationError(
      () =>
        initVerification({
          harnessRoot: harness,
          workflowId: "wf-base-bad",
          baseStatus: "unknown" as BaseStatus,
        }),
      "verify.invalid-input",
    );

    for (const badReason of [undefined, "", "   "]) {
      const err = expectVerificationError(
        () =>
          initVerification({
            harnessRoot: harness,
            workflowId: "wf-base-bad",
            baseStatus: "feature-absent",
            ...(badReason === undefined ? {} : { baseReason: badReason }),
          }),
        "verify.invalid-input",
      );
      expect(err.message).toContain('--base-reason "<proof>"');
    }

    const legacyManifestPath = join(harness, "evidence", "wf-legacy-base", "manifest.json");
    writeText(
      legacyManifestPath,
      JSON.stringify({
        version: 1,
        workflow_id: "wf-legacy-base",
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
    const legacyStatus = inspectVerification({ harnessRoot: harness, workflowId: "wf-legacy-base" });
    expect(legacyStatus.base_status).toBeNull();
    expect(legacyStatus.base_reason).toBeNull();
    expect(legacyStatus.manifest!.base_status).toBeNull();
    expect(legacyStatus.manifest!.base_reason).toBeNull();
    const rawOnDisk = JSON.parse(readFileSync(legacyManifestPath, "utf8")) as Record<string, unknown>;
    expect("base_status" in rawOnDisk).toBe(false);
    expect("base_reason" in rawOnDisk).toBe(false);

    const baseObs = writeText(join(harness, "evidence", "wf-auto-cap", "base", "att-001", "obs.txt"), "base ok\n");
    const cpObs = writeText(join(harness, "evidence", "wf-auto-cap", "cp-1", "att-001", "obs.txt"), "cp ok\n");
    initVerification({ harnessRoot: harness, workflowId: "wf-auto-cap", goal: "Check auto capture." });
    buildVerificationPacket({
      harnessRoot: harness,
      workflowId: "wf-auto-cap",
      cp: "CP1",
      baseObservationPath: baseObs,
      cpObservationPath: cpObs,
    });
    const afterPair = inspectVerification({ harnessRoot: harness, workflowId: "wf-auto-cap" });
    expect(afterPair.base_status).toBe("captured");

    const absentBaseObs = writeText(join(harness, "evidence", "wf-keep-absent", "base", "att-001", "obs.txt"), "base\n");
    const absentCpObs = writeText(join(harness, "evidence", "wf-keep-absent", "cp-1", "att-001", "obs.txt"), "cp\n");
    initVerification({
      harnessRoot: harness,
      workflowId: "wf-keep-absent",
      goal: "Greenfield feature.",
      baseStatus: "feature-absent",
      baseReason: "Endpoint did not exist at base commit",
    });
    recordVerification({
      harnessRoot: harness,
      workflowId: "wf-keep-absent",
      cp: "CP1",
      verdict: "on-track",
      baseObservationPath: absentBaseObs,
      cpObservationPath: absentCpObs,
    });
    const afterAbsent = inspectVerification({ harnessRoot: harness, workflowId: "wf-keep-absent" });
    expect(afterAbsent.base_status).toBe("feature-absent");
    expect(afterAbsent.base_reason).toBe("Endpoint did not exist at base commit");
  });

  test("verify.base-missing hard gate covers visual sync/async and behavioral async-sidecar without altering Passive gate (AC-2)", () => {
    const harness = makeTempDir("base-missing-gate");
    const visualSyncPlan = writeText(
      join(harness, "plans", "p-visual-sync.md"),
      syncPlanMarkdown().replace("verification_surface: api", "verification_surface: visual"),
    );
    const visualAsyncPlan = writeText(
      join(harness, "plans", "p-visual-async.md"),
      asyncPlanMarkdown().replace("verification_surface: cli", "verification_surface: visual"),
    );
    const behavioralAsyncPlan = writeText(
      join(harness, "plans", "p-beh-async.md"),
      asyncPlanMarkdown().replace("verification_surface: cli", "verification_surface: behavioral"),
    );
    const obsPath = writeText(join(harness, "evidence", "obs-only.txt"), "lone capture\n");
    const baseObs = writeText(join(harness, "evidence", "base-obs.txt"), "base capture\n");
    const cpObs = writeText(join(harness, "evidence", "cp-obs.txt"), "cp capture\n");

    for (const [wfId, planId, planPath] of [
      ["wf-vs", "p-visual-sync", visualSyncPlan],
      ["wf-va", "p-visual-async", visualAsyncPlan],
      ["wf-ba", "p-beh-async", behavioralAsyncPlan],
    ] as const) {
      initVerification({ harnessRoot: harness, workflowId: wfId, planId, planFilePath: planPath });

      const loneFileErr = expectVerificationError(
        () =>
          buildVerificationPacket({
            harnessRoot: harness,
            workflowId: wfId,
            planId,
            cp: "CP1",
            observationPath: obsPath,
          }),
        "verify.base-missing",
      );
      expect(loneFileErr.message).toContain("--base-observation <abs-path> --cp-observation <abs-path>");
      expect(loneFileErr.message).toContain('--base-status feature-absent --base-reason "<proof>"');

      expectVerificationError(
        () =>
          buildVerificationPacket({
            harnessRoot: harness,
            workflowId: wfId,
            planId,
            cp: "CP1",
            observationText: "lone text",
          }),
        "verify.base-missing",
      );

      expectVerificationError(
        () =>
          buildVerificationPacket({
            harnessRoot: harness,
            workflowId: wfId,
            planId,
            cp: "CP1",
            observationPath: obsPath,
            baseStatus: "not-applicable",
            baseReason: "Should not bypass gate",
          }),
        "verify.base-missing",
      );

      expect(readdirSync(join(harness, "evidence", wfId, planId, "packets"))).toEqual([]);
    }

    const absentPkt = buildVerificationPacket({
      harnessRoot: harness,
      workflowId: "wf-vs",
      planId: "p-visual-sync",
      cp: "CP1",
      observationPath: obsPath,
      baseStatus: "feature-absent",
      baseReason: "New visual route absent at base SHA",
    });
    expect(existsSync(absentPkt.packet_path)).toBe(true);
    const absentPktText = readFileSync(absentPkt.packet_path, "utf8");
    expect(absentPktText).toContain("- base_status: feature-absent");
    expect(absentPktText).toContain("- base_reason: New visual route absent at base SHA");
    const vsStatus = inspectVerification({ harnessRoot: harness, workflowId: "wf-vs", planId: "p-visual-sync" });
    expect(vsStatus.base_status).toBe("feature-absent");
    expect(vsStatus.base_reason).toBe("New visual route absent at base SHA");
    expect(vsStatus.warnings.some((w) => w.includes("feature-absent baseline"))).toBe(false);

    const dotDotObs = join(harness, "sdd", "..obs.txt");
    mkdirSync(join(harness, "sdd"), { recursive: true });
    writeFileSync(dotDotObs, "clean\n", "utf8");
    expectVerificationError(
      () =>
        buildVerificationPacket({
          harnessRoot: harness,
          workflowId: "wf-vs",
          planId: "p-visual-sync",
          cp: "CP9",
          observationPath: dotDotObs,
          baseStatus: "feature-absent",
          baseReason: "Boundary check",
        }),
      "verify.invalid-input",
    );

    const vsSecondPkt = buildVerificationPacket({
      harnessRoot: harness,
      workflowId: "wf-vs",
      planId: "p-visual-sync",
      cp: "CP2",
      observationText: "Inherits persisted feature-absent",
    });
    expect(existsSync(vsSecondPkt.packet_path)).toBe(true);

    const vaPaired = buildVerificationPacket({
      harnessRoot: harness,
      workflowId: "wf-va",
      planId: "p-visual-async",
      cp: "CP1",
      baseObservationPath: baseObs,
      cpObservationPath: cpObs,
    });
    expect(existsSync(vaPaired.packet_path)).toBe(true);

    mkdirSync(join(harness, "plans"), { recursive: true });
    writeFileSync(
      join(harness, "plans", "p-lazy-visual.md"),
      readFileSync(visualSyncPlan, "utf8"),
      "utf8",
    );
    expectVerificationError(
      () =>
        buildVerificationPacket({
          harnessRoot: harness,
          workflowId: "wf-lazy-vis",
          planId: "p-lazy-visual",
          cp: "CP1",
          observationPath: obsPath,
        }),
      "verify.base-missing",
    );
    expect(existsSync(join(harness, "evidence", "wf-lazy-vis", "p-lazy-visual", "manifest.json"))).toBe(false);

    writeFileSync(
      join(harness, "plans", "p-lazy-final.md"),
      [
        "---",
        "plan_id: p-lazy-final",
        "verification_surface: behavioral",
        "verification_cadence: final",
        "goal_contract_revision: r1",
        "---",
        "",
        "## Goal Contract",
        "",
        "Final cadence soft-landing parity.",
        "",
      ].join("\n"),
      "utf8",
    );
    const lazyFinal = buildVerificationPacket({
      harnessRoot: harness,
      workflowId: "wf-lazy-final",
      planId: "p-lazy-final",
      cp: "CP1",
      observationPath: obsPath,
    });
    expect(lazyFinal.warnings).toContain(
      "Plan declares verification_cadence: final; initialized ad-hoc verification workspace.",
    );

    writeFileSync(
      join(harness, "plans", "p-lazy-empty-cp.md"),
      [
        "---",
        "plan_id: p-lazy-empty-cp",
        "verification_surface: behavioral",
        "verification_cadence: sync-checkpoint",
        "goal_contract_revision: r1",
        "---",
        "",
        "## Goal Contract",
        "",
        "Empty checkpoint warning parity.",
        "",
      ].join("\n"),
      "utf8",
    );
    const lazyEmptyCp = buildVerificationPacket({
      harnessRoot: harness,
      workflowId: "wf-lazy-empty-cp",
      planId: "p-lazy-empty-cp",
      cp: "CP1",
      observationPath: obsPath,
    });
    expect(lazyEmptyCp.warnings).toContain(
      "sync-checkpoint plan has no CP<N> records under ## Verification Checkpoints; initialized workspace with empty checkpoint list.",
    );

    const passiveWf = "wf-passive-visual";
    initVerification({ harnessRoot: harness, workflowId: passiveWf, planId: "p-visual-sync", planFilePath: visualSyncPlan });
    recordVerification({ harnessRoot: harness, workflowId: passiveWf, planId: "p-visual-sync", cp: "CP1", cpSha: "sha-1", verdict: "on-track" });
    recordVerification({ harnessRoot: harness, workflowId: passiveWf, planId: "p-visual-sync", cp: "CP2", cpSha: "sha-2", verdict: "on-track" });
    const passiveGate = evaluateVerificationGate({
      harnessRoot: harness,
      workflowId: passiveWf,
      planId: "p-visual-sync",
      planFilePath: visualSyncPlan,
    });
    expect(passiveGate.ok).toBe(true);
    expect(passiveGate.open_memos).toEqual([]);
  });

  test("diff-index.md generates for both sync-checkpoint and async-sidecar and digest/status surface pairing counts (AC-3)", () => {
    const harness = makeTempDir("diff-index-both");
    const visualSyncPlan = writeText(
      join(harness, "plans", "p-vs.md"),
      syncPlanMarkdown().replace("verification_surface: api", "verification_surface: visual"),
    );
    const visualAsyncPlan = writeText(
      join(harness, "plans", "p-va.md"),
      asyncPlanMarkdown().replace("verification_surface: cli", "verification_surface: visual"),
    );
    const baseObs = writeText(join(harness, "evidence", "base.txt"), "base\n");
    const cpObs = writeText(join(harness, "evidence", "cp.txt"), "cp\n");

    initVerification({ harnessRoot: harness, workflowId: "wf-sync-diff", planId: "p-vs", planFilePath: visualSyncPlan });
    const preStatus = inspectVerification({ harnessRoot: harness, workflowId: "wf-sync-diff", planId: "p-vs" });
    expect(preStatus.base_status).toBeNull();
    expect(preStatus.paired_attempts_count).toBe(0);
    expect(preStatus.warnings.some((w) => w.includes("feature-absent baseline"))).toBe(true);

    const syncRec = recordVerification({
      harnessRoot: harness,
      workflowId: "wf-sync-diff",
      planId: "p-vs",
      cp: "CP1",
      cpSha: "sha-sync-1",
      verdict: "on-track",
      baseObservationPath: baseObs,
      cpObservationPath: cpObs,
    });
    expect(syncRec.diff_index_path).not.toBeNull();
    expect(existsSync(syncRec.diff_index_path!)).toBe(true);
    expect(readFileSync(syncRec.diff_index_path!, "utf8")).toContain("sha-sync-1");

    recordVerification({
      harnessRoot: harness,
      workflowId: "wf-sync-diff",
      planId: "p-vs",
      cp: "CP2",
      cpSha: "sha-sync-2",
      verdict: "on-track",
    });

    const syncStatus = inspectVerification({ harnessRoot: harness, workflowId: "wf-sync-diff", planId: "p-vs" });
    expect(syncStatus.base_status).toBe("captured");
    expect(syncStatus.paired_attempts_count).toBe(1);
    expect(syncStatus.diff_index_path).toBe(syncRec.diff_index_path);
    expect(syncStatus.warnings.some((w) => w.includes("feature-absent baseline"))).toBe(false);

    const syncDigest = readFileSync(syncStatus.digest_path, "utf8");
    expect(syncDigest).toContain("- base_status: captured");
    expect(syncDigest).toContain("- base_reason: N/A");
    expect(syncDigest).toContain("- paired_captures: 1 / 2");

    initVerification({ harnessRoot: harness, workflowId: "wf-async-diff", planId: "p-va", planFilePath: visualAsyncPlan });
    const asyncRec = recordVerification({
      harnessRoot: harness,
      workflowId: "wf-async-diff",
      planId: "p-va",
      cp: "CP1",
      cpSha: "sha-async-1",
      verdict: "on-track",
      baseObservationPath: baseObs,
      cpObservationPath: cpObs,
    });
    expect(asyncRec.diff_index_path).not.toBeNull();
    expect(existsSync(asyncRec.diff_index_path!)).toBe(true);
    expect(readFileSync(asyncRec.diff_index_path!, "utf8")).toContain("sha-async-1");
  });

  test("localizes digest, diff-index, steering memo, escalation card, message, and resolution block for process lang zh while keeping ASCII keys and ## Finding", () => {
    const harness = makeTempDir("lang-zh-explicit");
    const emptyHome = makeTempDir("lang-empty-home");
    const planPath = writeText(join(harness, "plans", "p-zh.md"), syncPlanMarkdown());
    const baseObs = writeText(join(harness, "evidence", "base.txt"), "base\n");
    const cpObs = writeText(join(harness, "evidence", "cp.txt"), "cp\n");

    const initZh = initVerification({
      harnessRoot: harness,
      workflowId: "wf-zh",
      planId: "p-zh",
      planFilePath: planPath,
      lang: "zh",
      userHome: emptyHome,
      env: {},
    });
    const emptyDigest = readFileSync(initZh.digest_path, "utf8");
    expect(emptyDigest).toContain("# \u9A8C\u8BC1\u6458\u8981\uFF1Awf-zh");
    expect(emptyDigest).toContain("- plan_id: p-zh");
    expect(emptyDigest).toContain("- verification_cadence: sync-checkpoint");
    expect(emptyDigest).toContain("## \u9A8C\u8BC1\u5C1D\u8BD5");
    expect(emptyDigest).toContain("| \u5C1D\u8BD5 ID | \u68C0\u67E5\u70B9 | CP SHA | \u5224\u5B9A | \u76F2\u5305 | \u62A5\u544A | \u6458\u8981 | \u53CD\u4F8B / \u7F3A\u53E3 | L4 \u8303\u56F4 | \u53EF\u8BC1\u4F2A\u8BC1\u636E | \u8BB0\u5F55\u65F6\u95F4 |");
    expect(emptyDigest).toContain("\u6682\u65E0\u8BB0\u5F55");
    expect(emptyDigest).toContain("## \u7EA0\u504F\u5907\u5FD8\u5F55");
    expect(emptyDigest).toContain("\u6682\u65E0\u5907\u5FD8\u5F55");

    const drift = recordVerification({
      harnessRoot: harness,
      workflowId: "wf-zh",
      planId: "p-zh",
      cp: "CP1",
      cpSha: "sha-drift-1",
      verdict: "impl-drift",
      baseObservationPath: baseObs,
      cpObservationPath: cpObs,
      lang: "zh",
      userHome: emptyHome,
      env: {},
    });
    expect(drift.memo).not.toBeNull();
    expect(drift.diff_index_path).not.toBeNull();
    expect(drift.message).toContain("[\u7EA0\u504F\u5907\u5FD8\u5F55]");
    expect(drift.message).toContain("\u68C0\u67E5\u70B9: CP1 @ sha-drift-1");
    expect(drift.message).toContain("\u5224\u5B9A: impl-drift");
    expect(drift.message).toContain("\u8BE6\u89C1\u62A5\u544A");

    const populatedDigest = readFileSync(drift.digest_path, "utf8");
    expect(populatedDigest).toContain("# \u9A8C\u8BC1\u6458\u8981\uFF1Awf-zh");
    expect(populatedDigest).toContain("| att-001 | CP1 | sha-drift-1 | impl-drift |");
    expect(populatedDigest).toContain("| memo-001 | open | CP1 | sha-drift-1 | att-001 | impl-drift |");

    const diffIndex = readFileSync(drift.diff_index_path!, "utf8");
    expect(diffIndex).toContain("# \u9A8C\u8BC1\u5DEE\u5F02\u7D22\u5F15\uFF1Awf-zh");
    expect(diffIndex).toContain("- plan_id: p-zh");
    expect(diffIndex).toContain("- base_sha:");
    expect(diffIndex).toContain("| \u5C1D\u8BD5 ID | \u68C0\u67E5\u70B9 | CP SHA | \u5224\u5B9A | \u57FA\u7EBF\u89C2\u6D4B | \u68C0\u67E5\u70B9\u89C2\u6D4B | \u76F2\u5305 | \u62A5\u544A |");

    const memoContent = readFileSync(drift.memo!.memo_path, "utf8");
    expect(memoContent).toContain("memo_id: memo-001");
    expect(memoContent).toContain("status: open");
    expect(memoContent).toContain("verdict: impl-drift");
    expect(memoContent).toContain("# \u7EA0\u504F\u5907\u5FD8\u5F55 memo-001");
    expect(memoContent).toContain("- workflow_id: wf-zh");
    expect(memoContent).toContain("- plan_id: p-zh");
    expect(memoContent).toMatch(/^##\s+Finding\s*$/m);
    expect(memoContent).toContain("\u672A\u63D0\u4F9B\u53CD\u4F8B\u8BE6\u60C5\u3002");
    expect(memoContent).toContain("## \u8BC1\u636E\u6307\u9488");
    expect(memoContent).toContain("- report_path: N/A");
    expect(memoContent).toContain("## \u6062\u590D\u64CD\u4F5C");
    expect(memoContent).toContain("mstar verify resolve-memo --workflow <workflow-id> --plan p-zh --memo <memo-id> --disposition fixed-and-reverified");

    const findingMatch = /^##\s+Finding\s*$/m.exec(memoContent);
    expect(findingMatch).not.toBeNull();
    expect(memoContent.slice(findingMatch!.index + findingMatch![0].length).trim()).toContain("\u672A\u63D0\u4F9B\u53CD\u4F8B\u8BE6\u60C5\u3002");

    const escalation = recordVerification({
      harnessRoot: harness,
      workflowId: "wf-zh",
      planId: "p-zh",
      cp: "CP2",
      cpSha: "sha-break-1",
      verdict: "goal-or-assumption-break",
      counterexample: "Contract broken",
      lang: "zh",
      userHome: emptyHome,
      env: {},
    });
    expect(escalation.message).toContain("[\u5347\u7EA7\u5361\u7247]");
    const escalationMemo = readFileSync(escalation.memo!.memo_path, "utf8");
    expect(escalationMemo).toContain("# \u5347\u7EA7\u5361\u7247 memo-002");
    expect(escalationMemo).toMatch(/^##\s+Finding\s*$/m);
    expect(escalationMemo).toContain("Contract broken");

    const recovery = recordVerification({
      harnessRoot: harness,
      workflowId: "wf-zh",
      planId: "p-zh",
      cp: "CP1",
      cpSha: "sha-fix-1",
      verdict: "on-track",
      lang: "zh",
      userHome: emptyHome,
      env: {},
    });
    const resolved = resolveSteeringMemo({
      harnessRoot: harness,
      workflowId: "wf-zh",
      planId: "p-zh",
      memoId: "memo-001",
      disposition: "fixed-and-reverified",
      recoveryAttemptId: recovery.attempt.attempt_id,
      lang: "zh",
      userHome: emptyHome,
      env: {},
    });
    expect(resolved.replayed).toBe(false);
    const resolvedMemo = readFileSync(resolved.memo.memo_path, "utf8");
    expect(resolvedMemo).toContain("status: resolved");
    expect(resolvedMemo).toContain("disposition: fixed-and-reverified");
    expect(resolvedMemo).toContain("## \u5904\u7F6E\u7ED3\u679C");
    expect(resolvedMemo).toContain(`- recovery_attempt_id: ${recovery.attempt.attempt_id}`);
    expect(resolvedMemo).toContain("- recovery_cp_sha: sha-fix-1");
    expect(resolvedMemo).toMatch(/^##\s+Finding\s*$/m);

    const diskOnlyHarness = makeTempDir("lang-zh-disk-only");
    const diskMemoDir = join(diskOnlyHarness, "evidence", "wf-disk", "steering");
    mkdirSync(diskMemoDir, { recursive: true });
    writeFileSync(join(diskMemoDir, "memo-001.md"), resolvedMemo, "utf8");
    const replayedDisk = resolveSteeringMemo({
      harnessRoot: diskOnlyHarness,
      workflowId: "wf-disk",
      memoId: "memo-001",
      disposition: "fixed-and-reverified",
      recoveryAttemptId: recovery.attempt.attempt_id,
      lang: "zh",
      userHome: emptyHome,
      env: {},
    });
    expect(replayedDisk.replayed).toBe(true);
    expect(replayedDisk.memo.recovery_cp_sha).toBe("sha-fix-1");
  });

  test("resolves verification template language from isolated userHome config.ini and env while defaulting to English", () => {
    const harness = makeTempDir("lang-layers");
    const zhHome = makeTempDir("lang-zh-home");
    const enHome = makeTempDir("lang-en-home");
    mkdirSync(join(zhHome, ".mstar"), { recursive: true });
    mkdirSync(join(enHome, ".mstar"), { recursive: true });
    writeFileSync(join(zhHome, ".mstar", "config.ini"), "[language]\nprocess=zh\n", "utf8");
    writeFileSync(join(enHome, ".mstar", "config.ini"), "[language]\nprocess=en\n", "utf8");

    const fromHome = initVerification({
      harnessRoot: harness,
      workflowId: "wf-home-zh",
      userHome: zhHome,
      env: {},
    });
    expect(readFileSync(fromHome.digest_path, "utf8")).toContain("# \u9A8C\u8BC1\u6458\u8981\uFF1Awf-home-zh");

    const fromEnv = initVerification({
      harnessRoot: harness,
      workflowId: "wf-env-zh",
      userHome: enHome,
      env: { MSTAR_PROCESS_LANG: "zh" },
    });
    expect(readFileSync(fromEnv.digest_path, "utf8")).toContain("# \u9A8C\u8BC1\u6458\u8981\uFF1Awf-env-zh");

    const explicitEn = initVerification({
      harnessRoot: harness,
      workflowId: "wf-explicit-en",
      lang: "en",
      userHome: zhHome,
      env: { MSTAR_PROCESS_LANG: "zh" },
    });
    expect(readFileSync(explicitEn.digest_path, "utf8")).toContain("# Verification Digest: wf-explicit-en");

    const defaultAuto = initVerification({
      harnessRoot: harness,
      workflowId: "wf-default-auto",
      userHome: makeTempDir("lang-empty-auto"),
      env: {},
    });
    expect(readFileSync(defaultAuto.digest_path, "utf8")).toContain("# Verification Digest: wf-default-auto");
  });

  test("inspectVerification omits --reason when a post-failure on-track recovery exists for the open memo", () => {
    const harness = makeTempDir("open-memo-recovery");
    const planPath = writeText(join(harness, "plans", "p-sync.md"), syncPlanMarkdown());
    initVerification({ harnessRoot: harness, workflowId: "wf-open-recovery", planId: "p-sync", planFilePath: planPath });
    const drift = recordVerification({
      harnessRoot: harness,
      workflowId: "wf-open-recovery",
      planId: "p-sync",
      cp: "CP1",
      cpSha: "sha-drift",
      verdict: "impl-drift",
      counterexample: "regression",
    });
    recordVerification({
      harnessRoot: harness,
      workflowId: "wf-open-recovery",
      planId: "p-sync",
      cp: "CP1",
      cpSha: "sha-fix",
      verdict: "on-track",
    });

    const inspected = inspectVerification({ harnessRoot: harness, workflowId: "wf-open-recovery", planId: "p-sync" });
    expect(inspected.open_memos).toEqual([drift.memo!.memo_id]);
    const resolveCmd = inspected.next.find((cmd) => cmd.includes("resolve-memo"));
    expect(resolveCmd).toBeDefined();
    expect(resolveCmd).not.toContain("--reason");
    expect(resolveCmd![resolveCmd!.indexOf("--disposition") + 1]).toBe("fixed-and-reverified");
  });

  test("inspectVerification adds an executable --reason hint when an open memo has no post-failure recovery", () => {
    const harness = makeTempDir("open-memo-no-recovery");
    const planPath = writeText(join(harness, "plans", "p-sync.md"), syncPlanMarkdown());
    initVerification({ harnessRoot: harness, workflowId: "wf-open-norec", planId: "p-sync", planFilePath: planPath });
    const drift = recordVerification({
      harnessRoot: harness,
      workflowId: "wf-open-norec",
      planId: "p-sync",
      cp: "CP1",
      cpSha: "sha-drift",
      verdict: "impl-drift",
      counterexample: "regression",
    });

    const inspected = inspectVerification({ harnessRoot: harness, workflowId: "wf-open-norec", planId: "p-sync" });
    const resolveCmd = inspected.next.find((cmd) => cmd.includes("resolve-memo"));
    expect(resolveCmd).toBeDefined();
    const reasonIndex = resolveCmd!.indexOf("--reason");
    expect(reasonIndex).toBeGreaterThan(-1);
    expect(resolveCmd![reasonIndex + 1]!.trim().length).toBeGreaterThan(0);

    const substituted = [...resolveCmd!];
    substituted[reasonIndex + 1] = "Fixed and verified in follow-up";
    const resolved = resolveSteeringMemo({
      harnessRoot: harness,
      workflowId: substituted[substituted.indexOf("--workflow") + 1]!,
      planId: substituted[substituted.indexOf("--plan") + 1]!,
      memoId: substituted[substituted.indexOf("--memo") + 1]!,
      disposition: "fixed-and-reverified",
      reason: substituted[reasonIndex + 1]!,
    });
    expect(resolved.memo.status).toBe("resolved");
    expect(resolved.memo.memo_id).toBe(drift.memo!.memo_id);
    expect(resolved.memo.recovery_note).toBe("Fixed and verified in follow-up");
    expect(inspectVerification({ harnessRoot: harness, workflowId: "wf-open-norec", planId: "p-sync" }).open_memos).toEqual([]);

    const diskHarness = makeTempDir("open-memo-disk");
    const memoPath = join(diskHarness, "evidence", "wf-disk-open", "steering", "memo-001.md");
    writeText(memoPath, "---\nmemo_id: memo-001\nstatus: open\n---\n\n# Hand memo\n");
    const diskInspected = inspectVerification({ harnessRoot: diskHarness, workflowId: "wf-disk-open" });
    expect(diskInspected.manifest).toBeNull();
    expect(diskInspected.open_memos).toEqual(["memo-001"]);
    const diskCmd = diskInspected.next.find((cmd) => cmd.includes("resolve-memo"));
    expect(diskCmd).toBeDefined();
    const diskReasonIndex = diskCmd!.indexOf("--reason");
    expect(diskReasonIndex).toBeGreaterThan(-1);
    expect(diskCmd![diskReasonIndex + 1]!.trim().length).toBeGreaterThan(0);

    const diskSubstituted = [...diskCmd!];
    diskSubstituted[diskReasonIndex + 1] = "Fixed and verified in follow-up";
    const diskResolved = resolveSteeringMemo({
      harnessRoot: diskHarness,
      workflowId: diskSubstituted[diskSubstituted.indexOf("--workflow") + 1]!,
      memoId: diskSubstituted[diskSubstituted.indexOf("--memo") + 1]!,
      disposition: "fixed-and-reverified",
      reason: diskSubstituted[diskReasonIndex + 1]!,
    });
    expect(diskResolved.memo.status).toBe("resolved");
    expect(readFileSync(memoPath, "utf8")).toContain("status: resolved");
  });
});

describe("tamper-lock verification tests helpers", () => {
  test("lockVerificationTests writes valid schema, merges/deduplicates, preserves unlocked_records, and preserves trailing slashes", () => {
    const repo = realpathSync(makeTempDir("lock-repo"));
    const harness = join(repo, ".mstar");
    const testFile = writeText(join(repo, "tests", "contract", "orders.test.ts"), "export {};\n");
    mkdirSync(join(repo, "tests", "acceptance"), { recursive: true });

    expect(LOCKED_PATHS_MANIFEST_REL).toBe(".mstar/locked-paths.json");

    const first = lockVerificationTests({
      harnessRoot: harness,
      paths: ["tests/contract/orders.test.ts", "tests/acceptance/", testFile],
      reason: "locked acceptance contract for plan P-001",
    });
    expect(first.manifest_path).toBe(join(harness, "locked-paths.json"));
    expect(first.repo_root).toBe(repo);
    expect(first.added).toEqual(["tests/contract/orders.test.ts", "tests/acceptance/"]);
    expect(first.already_locked).toEqual([]);
    expect(first.manifest).toEqual({
      paths: ["tests/acceptance/", "tests/contract/orders.test.ts"],
      reason: "locked acceptance contract for plan P-001",
    });

    const unlocked = unlockVerificationTests({
      harnessRoot: harness,
      paths: ["tests/acceptance"],
      reason: "contract directory expanded",
      actor: "pm",
    });
    expect(unlocked.unlocked).toEqual(["tests/acceptance/"]);
    expect(unlocked.not_locked).toEqual([]);
    expect(unlocked.manifest.paths).toEqual(["tests/contract/orders.test.ts"]);
    expect(unlocked.manifest.unlocked_records).toHaveLength(1);
    expect(unlocked.manifest.unlocked_records![0]).toMatchObject({
      path: "tests/acceptance/",
      reason: "contract directory expanded",
      actor: "pm",
    });
    expect(Number.isNaN(Date.parse(unlocked.manifest.unlocked_records![0]!.timestamp))).toBe(false);

    const second = lockVerificationTests({
      harnessRoot: harness,
      paths: ["tests/contract/orders.test.ts", "tests/contract/payments.test.ts"],
    });
    expect(second.added).toEqual(["tests/contract/payments.test.ts"]);
    expect(second.already_locked).toEqual(["tests/contract/orders.test.ts"]);
    expect(second.manifest.paths).toEqual(["tests/contract/orders.test.ts", "tests/contract/payments.test.ts"]);
    expect(second.manifest.reason).toBe("locked acceptance contract for plan P-001");
    expect(second.manifest.unlocked_records).toEqual(unlocked.manifest.unlocked_records);

    const persisted = JSON.parse(readFileSync(second.manifest_path, "utf8")) as typeof second.manifest;
    expect(persisted).toEqual(second.manifest);
  });

  test("lockVerificationTests rejects empty lists, traversal, outside paths, repo root, and symlink escapes", () => {
    const repo = realpathSync(makeTempDir("lock-escape-repo"));
    const outside = realpathSync(makeTempDir("lock-escape-outside"));
    const harness = join(repo, ".mstar");
    const outsideFile = writeText(join(outside, "secret.test.ts"), "export {};\n");
    const escapeLink = join(repo, "escape-file.test.ts");
    symlinkSync(outsideFile, escapeLink);
    const escapeDirLink = join(repo, "escape-dir");
    symlinkSync(outside, escapeDirLink);
    symlinkSync("cycle-b", join(repo, "cycle-a"));
    symlinkSync("cycle-a", join(repo, "cycle-b"));

    expectVerificationError(() => lockVerificationTests({ harnessRoot: harness, paths: [] }), "verify.invalid-input");
    expectVerificationError(() => lockVerificationTests({ harnessRoot: harness, paths: ["   "] }), "verify.invalid-input");
    expectVerificationError(() => lockVerificationTests({ harnessRoot: harness, paths: ["../outside.ts"] }), "verify.invalid-input");
    expectVerificationError(() => lockVerificationTests({ harnessRoot: harness, paths: ["src/../a.ts"] }), "verify.invalid-input");
    expectVerificationError(() => lockVerificationTests({ harnessRoot: harness, paths: [outsideFile] }), "verify.invalid-input");
    expectVerificationError(() => lockVerificationTests({ harnessRoot: harness, paths: ["."] }), "verify.invalid-input");
    expectVerificationError(() => lockVerificationTests({ harnessRoot: harness, paths: ["escape-file.test.ts"] }), "verify.invalid-input");
    expectVerificationError(() => lockVerificationTests({ harnessRoot: harness, paths: ["escape-dir/new.test.ts"] }), "verify.invalid-input");
    expectVerificationError(() => lockVerificationTests({ harnessRoot: harness, paths: ["cycle-a"] }), "verify.invalid-input");
    expectVerificationError(
      () => lockVerificationTests({ harnessRoot: join(repo, "custom-state"), paths: ["a.ts"] }),
      "verify.invalid-input",
    );
    expectVerificationError(
      () => lockVerificationTests({ harnessRoot: join(repo, ".MSTAR"), paths: ["a.ts"] }),
      "verify.invalid-input",
    );
    expectVerificationError(
      () => unlockVerificationTests({ harnessRoot: join(repo, "custom-state"), all: true, reason: "bad dir" }),
      "verify.invalid-input",
    );
    expect(existsSync(join(harness, "locked-paths.json"))).toBe(false);
  });

  test("unlockVerificationTests requires reason, supports --all, rejects absent/malformed manifest, and records not_locked", () => {
    const repo = realpathSync(makeTempDir("unlock-repo"));
    const harness = join(repo, ".mstar");

    const missingReason = expectVerificationError(
      () => unlockVerificationTests({ harnessRoot: harness, paths: ["a.ts"], reason: "   " }),
      "verify.invalid-input",
    );
    expect(missingReason.message).toContain('mstar verify unlock-tests --paths <path> --reason "<why>"');

    expectVerificationError(
      () => unlockVerificationTests({ harnessRoot: harness, reason: "missing target" }),
      "verify.invalid-input",
    );

    const missingManifest = expectVerificationError(
      () => unlockVerificationTests({ harnessRoot: harness, paths: ["a.ts"], reason: "no manifest" }),
      "verify.invalid-input",
    );
    expect(missingManifest.message).toContain("No lock manifest exists");

    lockVerificationTests({
      harnessRoot: harness,
      paths: ["tests/a.test.ts", "tests/b.test.ts"],
      reason: "plan P-001",
    });

    const partial = unlockVerificationTests({
      harnessRoot: harness,
      paths: ["tests/a.test.ts", "tests/missing.test.ts"],
      reason: "revise G1",
      actor: "reviewer",
    });
    expect(partial.unlocked).toEqual(["tests/a.test.ts"]);
    expect(partial.not_locked).toEqual(["tests/missing.test.ts"]);
    expect(partial.manifest.paths).toEqual(["tests/b.test.ts"]);
    expect(partial.manifest.unlocked_records).toHaveLength(1);

    const allRes = unlockVerificationTests({
      harnessRoot: harness,
      all: true,
      reason: "plan P-001 complete",
      actor: "pm",
    });
    expect(allRes.unlocked).toEqual(["tests/b.test.ts"]);
    expect(allRes.manifest.paths).toEqual([]);
    expect(allRes.manifest.unlocked_records).toHaveLength(2);

    writeText(
      join(harness, "locked-paths.json"),
      JSON.stringify({
        paths: ["tests/b.test.ts"],
        unlocked_records: [{ path: "tests/b.test.ts", reason: "", actor: "pm", timestamp: "2026-12-25T00:00:00Z" }],
      }),
    );
    const badManifest = expectVerificationError(
      () => unlockVerificationTests({ harnessRoot: harness, all: true, reason: "cleanup" }),
      "verify.invalid-input",
    );
    expect(badManifest.message).toContain("unlocked_records");
    expect(badManifest.message).toContain("mstar verify unlock-tests");
  });

  test("lockVerificationTests deduplicates via lockMatchKey and rejects symlinked/oversized/locked manifests (F-003, F-004, W-4, S-3, S-4)", () => {
    const repo = realpathSync(makeTempDir("lock-hardening"));
    const outside = realpathSync(makeTempDir("lock-hardening-outside"));
    const harness = join(repo, ".mstar");
    mkdirSync(join(repo, "tests", "dir"), { recursive: true });
    mkdirSync(harness, { recursive: true });

    const first = lockVerificationTests({
      harnessRoot: harness,
      paths: ["tests/dir", "tests/dir/"],
      reason: "dedup trailing slash",
    });
    expect(first.added).toEqual(["tests/dir"]);
    expect(first.already_locked).toEqual([]);
    expect(first.manifest.paths).toEqual(["tests/dir"]);

    const second = lockVerificationTests({
      harnessRoot: harness,
      paths: ["tests/dir/"],
    });
    expect(second.added).toEqual([]);
    expect(second.already_locked).toEqual(["tests/dir/"]);
    expect(second.manifest.paths).toEqual(["tests/dir"]);

    if (process.platform === "darwin" || process.platform === "win32") {
      const caseDup = lockVerificationTests({
        harnessRoot: harness,
        paths: ["tests/DIR"],
      });
      expect(caseDup.added).toEqual([]);
      expect(caseDup.already_locked).toEqual(["tests/DIR"]);
      expect(caseDup.manifest.paths).toEqual(["tests/dir"]);
    }

    const activeLock = join(harness, ".locked-paths.lock");
    writeText(activeLock, `${process.pid}\n`);
    const lockConflict = expectVerificationError(
      () => lockVerificationTests({ harnessRoot: harness, paths: ["tests/dir"] }),
      "verify.manifest-conflict",
    );
    expect(lockConflict.message).toContain("locked by another writer");
    const unlockConflict = expectVerificationError(
      () => unlockVerificationTests({ harnessRoot: harness, all: true, reason: "blocked by active lock" }),
      "verify.manifest-conflict",
    );
    expect(unlockConflict.message).toContain("locked by another writer");
    rmSync(activeLock, { force: true });

    const manifestPath = join(harness, "locked-paths.json");
    rmSync(manifestPath, { force: true });
    const outsideManifest = writeText(join(outside, "locked-paths.json"), JSON.stringify({ paths: ["tests/dir"] }));
    symlinkSync(outsideManifest, manifestPath);
    const symlinkErr = expectVerificationError(
      () => unlockVerificationTests({ harnessRoot: harness, all: true, reason: "symlink reject" }),
      "verify.invalid-input",
    );
    expect(symlinkErr.message).toContain("symlink");
    rmSync(manifestPath, { force: true });

    writeText(manifestPath, " ".repeat(MAX_STATUS_CONTENT_LENGTH + 1));
    const sizeErr = expectVerificationError(
      () => lockVerificationTests({ harnessRoot: harness, paths: ["tests/dir"] }),
      "verify.invalid-input",
    );
    expect(sizeErr.message).toContain(String(MAX_STATUS_CONTENT_LENGTH));

    expect(validateLockedPathsManifestObject({ paths: ["tests/a.ts"], reason: "ok" })).toEqual({
      ok: true,
      paths: ["tests/a.ts"],
      reason: "ok",
    });
    expect(validateLockedPathsManifestObject({ paths: [123] }).ok).toBe(false);
  });

  test("lockVerificationTests and unlockVerificationTests refuse writes that would exceed MAX_STATUS_CONTENT_LENGTH and keep existing manifest intact", () => {
    const root = makeTempDir("lock-size-cap");
    const harness = join(root, ".mstar");
    mkdirSync(harness, { recursive: true });
    writeText(join(root, "tests", "a.test.ts"), "export {};\n");
    writeText(join(root, "tests", "b.test.ts"), "export {};\n");
    const manifestPath = join(harness, "locked-paths.json");

    const padding = "x".repeat(MAX_STATUS_CONTENT_LENGTH - 512);
    const seed = {
      paths: ["tests/a.test.ts"],
      reason: padding,
    };
    const serializedSeed = `${JSON.stringify(seed, null, 2)}\n`;
    expect(Buffer.byteLength(serializedSeed, "utf8")).toBeLessThan(MAX_STATUS_CONTENT_LENGTH);
    writeFileSync(manifestPath, serializedSeed);

    const lockOverflowErr = expectVerificationError(
      () => lockVerificationTests({
        harnessRoot: harness,
        paths: ["tests/b.test.ts"],
        reason: "y".repeat(1024) + padding,
      }),
      "verify.invalid-input",
    );
    expect(lockOverflowErr.message).toContain(String(MAX_STATUS_CONTENT_LENGTH));
    expect(lockOverflowErr.message).toContain("unlocked_records");
    expect(lockOverflowErr.message).toContain("unchanged");
    const afterLockRefusal = JSON.parse(readFileSync(manifestPath, "utf8")) as { paths: string[]; reason: string };
    expect(afterLockRefusal.paths).toEqual(["tests/a.test.ts"]);
    expect(afterLockRefusal.reason).toBe(padding);

    const unlockOverflowErr = expectVerificationError(
      () => unlockVerificationTests({
        harnessRoot: harness,
        paths: ["tests/a.test.ts"],
        reason: "z".repeat(1024),
        actor: "operator",
      }),
      "verify.invalid-input",
    );
    expect(unlockOverflowErr.message).toContain(String(MAX_STATUS_CONTENT_LENGTH));
    expect(unlockOverflowErr.message).toContain("unlocked_records");
    const afterUnlockRefusal = JSON.parse(readFileSync(manifestPath, "utf8")) as { paths: string[]; reason: string; unlocked_records?: unknown[] };
    expect(afterUnlockRefusal.paths).toEqual(["tests/a.test.ts"]);
    expect(afterUnlockRefusal.unlocked_records).toBeUndefined();
  });
});

function initGitRepoWithCommit(dir: string, fileRel: string, content: string, message: string): string {
  writeText(join(dir, fileRel), content);
  execFileSync("git", ["init"], { cwd: dir, stdio: "ignore" });
  execFileSync("git", ["config", "user.email", "verify-test@example.com"], { cwd: dir, stdio: "ignore" });
  execFileSync("git", ["config", "user.name", "Verify Test"], { cwd: dir, stdio: "ignore" });
  execFileSync("git", ["add", fileRel], { cwd: dir, stdio: "ignore" });
  execFileSync("git", ["commit", "-m", message], { cwd: dir, stdio: "ignore" });
  return execFileSync("git", ["rev-parse", "HEAD"], { cwd: dir, encoding: "utf8" }).trim();
}

describe("behavioral anti-downgrade, bootstrap, doctor, and journey", () => {
  test("detectUnitOnlyBehavioralProbe flags unit-only and placeholder probes without false positives", () => {
    const downgradedCases = [
      "",
      "   ",
      "<hermetic-cmd>",
      "unspecified",
      "bun test packages/engine/src/domains/workflow/verification.test.ts",
      "bun test /Users/dev/mstar-harness/packages/engine/src/domains/workflow/verification.test.ts",
      "vitest run src/components/Button.spec.tsx",
      "jest --unit",
      "pytest tests/unit/test_math.py",
      "pytest test/unit/test_math.py",
      "bun test packages/engine/src/test/unit.test.ts",
      "bun test src/foo.test.ts # e2e",
      "HERMETIC=1 bun test src/foo.test.ts",
      "bun test src/contract/helper.test.ts",
      "bun test src/integration.test.ts",
      'sh -c "bun test src/foo.test.ts"',
      "bun run cli:build && bun test src/foo.test.ts",
      "bun test",
      "npm test",
      "pnpm test",
      "yarn test",
      "vitest run",
      "pytest",
      "cargo test",
      "go test ./...",
      "node --test src/helper.test.mjs",
      "npm test -- --unit",
      "npm run test:unit",
      "npm run test -- src/x.test.ts",
      "pnpm test:unit",
      "timeout 60 vitest run",
      "env CI=1 vitest run",
      "command npm test",
      "exec pytest",
      "(vitest run)",
      "npx --yes vitest run",
    ];
    for (const cmd of downgradedCases) {
      const check = detectUnitOnlyBehavioralProbe(cmd);
      expect(check.downgraded).toBe(true);
      expect(check.reason).not.toBeNull();
      expect(check.matched).not.toBeNull();
    }

    const allowedCases = [
      "node packages/cli/dist/mstar-harness.js verify status --workflow wf-1",
      "node packages/cli/dist/mstar-harness.js verify --help",
      "command -v vitest >/dev/null && node packages/cli/dist/mstar-harness.js verify --help",
      "command -V pytest >/dev/null",
      "node hooks/mstar-write-gate.mjs",
      "bun test packages/cli/test/mcp-harness-root.test.ts",
      "bun test test/e2e/checkout.test.ts",
      "bun test test/integration/orders.test.ts",
      "vitest run tests/contract/api.test.ts",
      "bun run engine:build && bun test packages/commands/test/verify.test.ts",
      "cargo test --test integration_flow",
      "go test -tags integration ./cmd/server",
      "npx playwright test",
      "npx playwright test tests/login.spec.ts",
      "curl -sf http://127.0.0.1:4123/health",
      "curl http://localhost:3000/health",
      "mstar verify status --workflow wf-1",
      "MSTAR_HERMETIC=1 sh scripts/smoke.sh",
      "npm run test:e2e",
      "pnpm test:integration",
      "yarn run test:contract",
      "bun run test:e2e",
      "pnpm test:smoke",
    ];
    for (const cmd of allowedCases) {
      const check = detectUnitOnlyBehavioralProbe(cmd);
      expect(check.downgraded).toBe(false);
      expect(check.reason).toBeNull();
      expect(check.matched).toBeNull();
    }
  });

  test("initVerification emits anti-downgrade warning for behavioral surface unit-only probes", () => {
    const root = makeTempDir("behavioral-warn");
    const harness = join(root, ".mstar");
    const syncPlan = writeText(
      join(harness, "plans", "plan-behav-sync.md"),
      [
        "---",
        "id: plan-behav-sync",
        "verification_surface: behavioral",
        "verification_cadence: sync-checkpoint",
        "---",
        "",
        "## Verification Checkpoints",
        "",
        "- CP1: smoke flow; probe=bun test packages/engine/src/foo.test.ts",
        "- CP2: real cli; probe=node packages/cli/dist/mstar-harness.js verify status --workflow wf-b",
        "",
      ].join("\n"),
    );

    const syncRes = initVerification({
      harnessRoot: harness,
      workflowId: "wf-behav-sync",
      planId: "plan-behav-sync",
      planFilePath: syncPlan,
    });
    expect(syncRes.warnings.some((w) => w.includes("CP1") && w.includes("mstar verify journey"))).toBe(true);
    expect(syncRes.warnings.some((w) => w.includes("CP2"))).toBe(false);

    const asyncPlan = writeText(
      join(harness, "plans", "plan-behav-async.md"),
      [
        "---",
        "id: plan-behav-async",
        "verification_surface: behavioral",
        "verification_cadence: async-sidecar",
        "---",
        "",
        "## Async Verification",
        "",
        "- base_sha: abcdef1",
        "- bootstrap: start server",
        "- probe: vitest run src/unit.spec.ts",
        "- scenarios: smoke",
        "- redaction: strip tokens",
        "",
      ].join("\n"),
    );

    const asyncRes = initVerification({
      harnessRoot: harness,
      workflowId: "wf-behav-async",
      planId: "plan-behav-async",
      planFilePath: asyncPlan,
    });
    expect(asyncRes.warnings.some((w) => w.includes("async_config.probe") && w.includes("mstar verify journey"))).toBe(true);

    const asyncCases: Array<{ id: string; probe: string; expectsWarn: boolean }> = [
      { id: "backtick-unit", probe: "`bun test src/foo.test.ts`", expectsWarn: true },
      { id: "single-quoted-unit", probe: "'bun test src/foo.test.ts'", expectsWarn: true },
      { id: "double-quoted-unit", probe: '"bun test src/foo.test.ts"', expectsWarn: true },
      { id: "backtick-real", probe: "`node packages/cli/dist/mstar-harness.js verify --help`", expectsWarn: false },
    ];
    for (const c of asyncCases) {
      const planPath = writeText(
        join(harness, "plans", `plan-behav-async-${c.id}.md`),
        [
          "---",
          `id: plan-behav-async-${c.id}`,
          "verification_surface: behavioral",
          "verification_cadence: async-sidecar",
          "---",
          "",
          "## Async Verification",
          "",
          "- base_sha: abcdef1",
          "- bootstrap: start server",
          `- probe: ${c.probe}`,
          "- scenarios: smoke",
          "- redaction: strip tokens",
          "",
        ].join("\n"),
      );
      const res = initVerification({
        harnessRoot: harness,
        workflowId: `wf-behav-async-${c.id}`,
        planId: `plan-behav-async-${c.id}`,
        planFilePath: planPath,
      });
      const hasProbeWarn = res.warnings.some((w) => w.includes("async_config.probe") && w.includes("mstar verify journey"));
      expect(hasProbeWarn).toBe(c.expectsWarn);
    }
  });

  test("behavioral anti-downgrade detects all checkpoint layouts (v2-v6) and record summary without false positives (memo-001)", () => {
    const root = makeTempDir("memo-001-layouts");
    const harness = join(root, ".mstar");

    const layouts: Array<{ id: string; section: string }> = [
      {
        id: "v2",
        section: "### CP1\n\n- Probe: bun test src/foo.test.ts\n",
      },
      {
        id: "v3",
        section: "- CP1: bun test src/foo.test.ts (expected exit 0)\n",
      },
      {
        id: "v4",
        section: "| CP | Goal | Probe |\n| --- | --- | --- |\n| CP1 | Smoke | bun test src/foo.test.ts |\n",
      },
      {
        id: "v5",
        section: "- CP1: bun test src/foo.test.ts\n",
      },
      {
        id: "v6",
        section: "- CP1: Task 1\n  - Probe: bun test src/foo.test.ts\n",
      },
    ];

    for (const layout of layouts) {
      const planId = `plan-${layout.id}`;
      const wfId = `wf-${layout.id}`;
      const planPath = writeText(
        join(harness, "plans", `${planId}.md`),
        [
          "---",
          `id: ${planId}`,
          "verification_surface: behavioral",
          "verification_cadence: sync-checkpoint",
          "---",
          "",
          "## Verification Checkpoints",
          "",
          layout.section,
        ].join("\n"),
      );
      const res = initVerification({ harnessRoot: harness, workflowId: wfId, planId, planFilePath: planPath });
      expect(res.manifest.declared_checkpoints).toContain("CP1");
      expect(
        res.warnings.some((w) => w.includes("CP1") && w.includes("mstar verify journey")),
      ).toBe(true);
    }

    const recordWarn = recordVerification({
      harnessRoot: harness,
      workflowId: "wf-v3",
      planId: "plan-v3",
      cp: "CP1",
      verdict: "on-track",
      summary: "ran bun test src/foo.test.ts",
    });
    expect(
      recordWarn.warnings.some((w) => w.includes("CP1") && w.includes("mstar verify journey")),
    ).toBe(true);

    const proseClean = recordVerification({
      harnessRoot: harness,
      workflowId: "wf-v3",
      planId: "plan-v3",
      cp: "CP1",
      verdict: "on-track",
      summary: "verified CLI help output",
    });
    expect(proseClean.warnings.some((w) => w.includes("downgraded probe"))).toBe(false);

    const cliPlanPath = writeText(
      join(harness, "plans", "plan-real-cli.md"),
      [
        "---",
        "id: plan-real-cli",
        "verification_surface: behavioral",
        "verification_cadence: sync-checkpoint",
        "---",
        "",
        "## Verification Checkpoints",
        "",
        "- CP1: node packages/cli/dist/mstar-harness.js verify --help",
        "- CP2: Verify CLI status summary",
        "  - Probe: node packages/cli/dist/mstar-harness.js verify status --workflow wf-real",
        "",
        "| CP | Goal | Probe |",
        "| --- | --- | --- |",
        "| CP3 | Contract | bun test packages/cli/test/mcp-harness-root.test.ts |",
        "",
      ].join("\n"),
    );
    const cliInit = initVerification({
      harnessRoot: harness,
      workflowId: "wf-real-cli",
      planId: "plan-real-cli",
      planFilePath: cliPlanPath,
    });
    expect(cliInit.manifest.declared_checkpoints).toEqual(["CP1", "CP2", "CP3"]);
    expect(cliInit.warnings).toEqual([]);
  });

  test("bootstrapVerification scaffolds, skips existing files without force, overwrites with force, and rejects traversal", () => {
    const root = makeTempDir("bootstrap");
    const harness = join(root, ".mstar");
    mkdirSync(harness, { recursive: true });
    const head = initGitRepoWithCommit(root, "src/index.ts", "export const ok = true;\n", "init");

    const bad = expectVerificationError(
      () => bootstrapVerification({ harnessRoot: harness, projectDir: root, app: "../escape" }),
      "verify.invalid-input",
    );
    expect(bad.message).toContain("app");

    const first = bootstrapVerification({ harnessRoot: harness, projectDir: root, app: "DemoApp" });
    expect(first.app).toBe("demoapp");
    expect(first.skill_name).toBe("verify-demoapp");
    expect(first.sync_commit).toBe(head);
    expect(first.created).toHaveLength(2);
    expect(first.skipped).toEqual([]);
    expect(first.conflicts).toEqual([]);

    const skillPath = join(first.target_dir, "SKILL.md");
    const readmePath = join(first.target_dir, "features", "README.md");
    writeText(skillPath, "custom-content\n");

    const second = bootstrapVerification({ harnessRoot: harness, projectDir: root, app: "demoapp" });
    expect(second.created).toEqual([]);
    expect(second.skipped).toContain(skillPath);
    expect(second.skipped).toContain(readmePath);
    expect(second.conflicts).toContain(skillPath);
    expect(second.warnings.some((w) => w.includes("--force"))).toBe(true);
    expect(readFileSync(skillPath, "utf8")).toBe("custom-content\n");

    const forced = bootstrapVerification({ harnessRoot: harness, projectDir: root, app: "demoapp", force: true });
    expect(forced.created).toHaveLength(2);
    expect(forced.skipped).toEqual([]);
    expect(readFileSync(skillPath, "utf8")).toContain("sync_commit:");
    expect(readFileSync(skillPath, "utf8")).toContain("5-Axis Hermetic Verification Checklist");
    expect(readFileSync(readmePath, "utf8")).toContain("| Feature | Covered paths | Journey scenario | Probe command |");
  });

  test("doctorVerification reports missing, healthy, and drifted sync_commit states", () => {
    const root = makeTempDir("doctor");
    const harness = join(root, ".mstar");
    mkdirSync(harness, { recursive: true });
    const firstSha = initGitRepoWithCommit(root, "src/app.ts", "export const v = 1;\n", "initial");

    const missing = doctorVerification({ harnessRoot: harness, projectDir: root, app: "sample" });
    expect(missing.ok).toBe(false);
    expect(missing.checks[0]?.ok).toBe(false);
    expect(missing.next[0]).toContain("bootstrap");

    bootstrapVerification({ harnessRoot: harness, projectDir: root, app: "sample" });

    const healthy = doctorVerification({ harnessRoot: harness, projectDir: root });
    expect(healthy.ok).toBe(true);
    expect(healthy.app).toBe("sample");
    expect(healthy.sync_commit).toBe(firstSha);
    expect(healthy.drifted_files).toEqual([]);

    writeText(join(root, "src/app.ts"), "export const v = 2;\n");
    execFileSync("git", ["add", "src/app.ts"], { cwd: root, stdio: "ignore" });
    execFileSync("git", ["commit", "-m", "update app"], { cwd: root, stdio: "ignore" });

    const drifted = doctorVerification({ harnessRoot: harness, projectDir: root, app: "sample", coveredPaths: ["src/"] });
    expect(drifted.ok).toBe(false);
    expect(drifted.drifted_files).toEqual(["src/app.ts"]);
    expect(drifted.warnings.some((w) => w.includes("sync_commit"))).toBe(true);

    const unscoped = doctorVerification({ harnessRoot: harness, projectDir: root, app: "sample", coveredPaths: ["docs/"] });
    expect(unscoped.ok).toBe(true);
    expect(unscoped.drifted_files).toEqual([]);
  });

  test("doctorVerification detects drift inside a nested projectDir and excludes sibling dirs", () => {
    const repoRoot = makeTempDir("doctor-nested");
    const webDir = join(repoRoot, "apps", "web");
    const apiDir = join(repoRoot, "apps", "api");
    const webHarness = join(webDir, ".mstar");
    mkdirSync(webHarness, { recursive: true });
    writeText(join(webDir, "src", "app.ts"), "export const v = 1;\n");
    writeText(join(apiDir, "server.ts"), "export const s = 1;\n");
    const firstSha = initGitRepoWithCommit(repoRoot, "README.md", "# mono\n", "initial");
    bootstrapVerification({ harnessRoot: webHarness, projectDir: webDir, app: "web" });

    writeText(join(apiDir, "server.ts"), "export const s = 2;\n");
    execFileSync("git", ["add", "apps/api/server.ts"], { cwd: repoRoot, stdio: "ignore" });
    execFileSync("git", ["commit", "-m", "api only"], { cwd: repoRoot, stdio: "ignore" });

    const apiOnly = doctorVerification({
      harnessRoot: webHarness,
      projectDir: webDir,
      app: "web",
      coveredPaths: ["src/"],
    });
    expect(apiOnly.ok).toBe(true);
    expect(apiOnly.sync_commit).toBe(firstSha);
    expect(apiOnly.drifted_files).toEqual([]);

    writeText(join(webDir, "src", "app.ts"), "export const v = 2;\n");
    execFileSync("git", ["add", "apps/web/src/app.ts"], { cwd: repoRoot, stdio: "ignore" });
    execFileSync("git", ["commit", "-m", "web change"], { cwd: repoRoot, stdio: "ignore" });

    const webDrifted = doctorVerification({
      harnessRoot: webHarness,
      projectDir: webDir,
      app: "web",
      coveredPaths: ["src/"],
    });
    expect(webDrifted.ok).toBe(false);
    expect(webDrifted.drifted_files).toEqual(["src/app.ts"]);
    expect(webDrifted.checks.find((c) => c.id === "drift")?.ok).toBe(false);
  });

  test("doctorVerification reports drift check failure when git diff exits non-zero", () => {
    const root = makeTempDir("doctor-diff-fail");
    const harness = join(root, ".mstar");
    const fakeBin = join(root, "fake-bin");
    mkdirSync(harness, { recursive: true });
    mkdirSync(fakeBin, { recursive: true });
    initGitRepoWithCommit(root, "src/app.ts", "export const v = 1;\n", "initial");
    bootstrapVerification({ harnessRoot: harness, projectDir: root, app: "sample" });

    writeText(join(root, "src", "app.ts"), "export const v = 2;\n");
    execFileSync("git", ["add", "src/app.ts"], { cwd: root, stdio: "ignore" });
    execFileSync("git", ["commit", "-m", "second"], { cwd: root, stdio: "ignore" });

    const realGit = execFileSync("which", ["git"], { encoding: "utf8" }).trim();
    const wrapperPath = join(fakeBin, "git");
    writeFileSync(
      wrapperPath,
      `#!/bin/sh\nfor arg in "$@"; do\n  if [ "$arg" = "diff" ]; then\n    echo "simulated diff failure" >&2\n    exit 128\n  fi\ndone\nexec "${realGit}" "$@"\n`,
    );
    chmodSync(wrapperPath, 0o755);

    const savedPath = process.env.PATH;
    process.env.PATH = `${fakeBin}:${savedPath ?? ""}`;
    try {
      const result = doctorVerification({ harnessRoot: harness, projectDir: root, app: "sample", coveredPaths: ["src/"] });
      expect(result.ok).toBe(false);
      const driftCheck = result.checks.find((c) => c.id === "drift");
      expect(driftCheck?.ok).toBe(false);
      expect(driftCheck?.detail).not.toContain("No covered-path drift");
      expect(result.warnings.some((w) => w.includes("Failed to diff"))).toBe(true);
    } finally {
      if (savedPath === undefined) delete process.env.PATH;
      else process.env.PATH = savedPath;
    }
  });

  test("doctorVerification refuses symlinked SKILL.md/features escapes and invalid sync_commit values (W-3, S-5)", () => {
    const root = realpathSync(makeTempDir("doctor-escape"));
    const outside = realpathSync(makeTempDir("doctor-outside"));
    const harness = join(root, ".mstar");
    mkdirSync(harness, { recursive: true });
    initGitRepoWithCommit(root, "src/app.ts", "export const v = 1;\n", "initial");

    const boot = bootstrapVerification({ harnessRoot: harness, projectDir: root, app: "safe" });
    const outsideSkill = writeText(join(outside, "SKILL.md"), "---\nsync_commit: deadbeef\n---\n");
    const skillPath = join(boot.target_dir, "SKILL.md");
    rmSync(skillPath, { force: true });
    symlinkSync(outsideSkill, skillPath);
    const skillErr = expectVerificationError(
      () => doctorVerification({ harnessRoot: harness, projectDir: root, app: "safe" }),
      "verify.invalid-input",
    );
    expect(skillErr.message).toContain("outside project directory");

    rmSync(skillPath, { force: true });
    writeText(
      skillPath,
      [
        "---",
        "name: verify-safe",
        "sync_commit: --help",
        "---",
        "hermetic loopback temp dir",
      ].join("\n"),
    );
    const badSync = doctorVerification({ harnessRoot: harness, projectDir: root, app: "safe" });
    expect(badSync.ok).toBe(false);
    const syncCheck = badSync.checks.find((c) => c.id === "sync-commit");
    expect(syncCheck?.ok).toBe(false);
    expect(syncCheck?.detail).toContain("not a valid commit SHA");

    const featuresDir = join(boot.target_dir, "features");
    rmSync(featuresDir, { recursive: true, force: true });
    symlinkSync(outside, featuresDir);
    const featuresErr = expectVerificationError(
      () => doctorVerification({ harnessRoot: harness, projectDir: root, app: "safe" }),
      "verify.invalid-input",
    );
    expect(featuresErr.message).toContain("outside project directory");

    rmSync(featuresDir, { force: true });
    mkdirSync(featuresDir, { recursive: true });
    const outsideReadme = writeText(join(outside, "README.md"), "# escaped\n");
    symlinkSync(outsideReadme, join(featuresDir, "README.md"));
    const readmeErr = expectVerificationError(
      () => doctorVerification({ harnessRoot: harness, projectDir: root, app: "safe" }),
      "verify.invalid-input",
    );
    expect(readmeErr.message).toContain("outside project directory");
  });

  test("recordVerificationJourney handles direct outcome, executed command, unit-runner refusal, impl-drift memo, and ability_to_fail in digest", () => {
    const root = makeTempDir("journey");
    const harness = join(root, ".mstar");
    mkdirSync(harness, { recursive: true });

    const refused = expectVerificationError(
      () => recordVerificationJourney({
        harnessRoot: harness,
        workflowId: "wf-j",
        scenario: "S1",
        command: "bun test packages/engine/src/sample.test.ts",
      }),
      "verify.invalid-input",
    );
    expect(refused.message).toContain("mstar verify journey");

    const missingInput = expectVerificationError(
      () => recordVerificationJourney({
        harnessRoot: harness,
        workflowId: "wf-j",
        scenario: "S1",
      }),
      "verify.invalid-input",
    );
    expect(missingInput.message).toContain("--command");

    const blocked = recordVerificationJourney({
      harnessRoot: harness,
      workflowId: "wf-j",
      scenario: "S-blocked",
      outcome: "blocked",
      abilityToFail: "fails when fixture server binary is absent",
    });
    expect(blocked.outcome).toBe("blocked");
    expect(blocked.attempt.verdict).toBe("evidence-missing");
    expect(blocked.ability_to_fail).toBe("fails when fixture server binary is absent");

    const passed = recordVerificationJourney({
      harnessRoot: harness,
      workflowId: "wf-j",
      scenario: "S-pass",
      command: 'test "$MSTAR_HERMETIC" = "1" && echo smoke-ok',
      abilityToFail: "exits 1 when MSTAR_HERMETIC env var is missing",
    });
    expect(passed.outcome).toBe("passed");
    expect(passed.exit_code).toBe(0);
    expect(passed.attempt.verdict).toBe("on-track");
    expect(passed.memo).toBeNull();

    const failed = recordVerificationJourney({
      harnessRoot: harness,
      workflowId: "wf-j",
      scenario: "S-fail",
      command: "echo failure-detail >&2 && exit 3",
      abilityToFail: "exits 3 on simulated regression",
    });
    expect(failed.outcome).toBe("failed");
    expect(failed.exit_code).toBe(3);
    expect(failed.attempt.verdict).toBe("impl-drift");
    expect(failed.memo).not.toBeNull();
    expect(failed.attempt.counterexample).toContain("failure-detail");

    const digest = readFileSync(failed.digest_path, "utf8");
    expect(digest).toContain("Ability-to-Fail");
    expect(digest).toContain("exits 1 when MSTAR_HERMETIC env var is missing");
    expect(digest).toContain("exits 3 on simulated regression");

    const status = inspectVerification({ harnessRoot: harness, workflowId: "wf-j" });
    expect(status.manifest?.attempts[0]?.ability_to_fail).toBe("fails when fixture server binary is absent");

    const legacyRecord = recordVerification({
      harnessRoot: harness,
      workflowId: "wf-j",
      cp: "S-legacy",
      verdict: "on-track",
      summary: "no ability-to-fail supplied",
    });
    expect(legacyRecord.attempt.ability_to_fail).toBeNull();
  });

  test("journey hardening refuses --outcome passed on failure, redacts secrets, keeps stderr tail, and strips git env vars (W-2, W-5, S-1, S-2)", () => {
    const root = makeTempDir("journey-hardening");
    const harness = join(root, ".mstar");
    mkdirSync(harness, { recursive: true });

    const sanitizedEnv = buildHermeticJourneyEnv({
      PATH: "/usr/bin",
      GIT_DIR: "/tmp/git",
      GIT_WORK_TREE: "/tmp/wt",
      GIT_COMMON_DIR: "/tmp/common",
      GIT_INDEX_FILE: "/tmp/index",
      KEEP_ME: "yes",
    });
    expect(sanitizedEnv.MSTAR_HERMETIC).toBe("1");
    expect(sanitizedEnv.KEEP_ME).toBe("yes");
    expect(sanitizedEnv.GIT_DIR).toBeUndefined();
    expect(sanitizedEnv.GIT_WORK_TREE).toBeUndefined();
    expect(sanitizedEnv.GIT_COMMON_DIR).toBeUndefined();
    expect(sanitizedEnv.GIT_INDEX_FILE).toBeUndefined();

    const redacted = redactVerificationSecrets(
      'curl -H "Authorization: Bearer sk-live-123" API_KEY=topsecret MY_TOKEN="a b" TOKEN="abc" PASSWORD=\'xyz\' https://alice:pw@example.com/hook',
    );
    expect(redacted).not.toContain("sk-live-123");
    expect(redacted).not.toContain("topsecret");
    expect(redacted).not.toContain("a b");
    expect(redacted).not.toContain("alice:pw");
    expect(redacted).not.toContain("abc");
    expect(redacted).not.toContain("xyz");
    expect(redacted).toContain('MY_TOKEN="[REDACTED]"');
    expect(redacted).toContain('TOKEN="[REDACTED]"');
    expect(redacted).toContain("PASSWORD='[REDACTED]'");
    expect(redacted).toContain("API_KEY=[REDACTED]");
    expect(redacted).toContain("[REDACTED]");

    expectVerificationError(
      () => prepareJourneyExecution({
        harnessRoot: harness,
        workflowId: "../escape",
        scenario: "S1",
        command: "curl http://127.0.0.1:3000/health",
      }),
      "verify.invalid-input",
    );

    const overrideErr = expectVerificationError(
      () => recordVerificationJourney({
        harnessRoot: harness,
        workflowId: "wf-jh",
        scenario: "S-override",
        command: "curl http://127.0.0.1:3000/health",
        outcome: "passed",
        commandResult: { exitCode: 1, signal: null, stdout: "", stderr: "boom" },
      }),
      "verify.invalid-input",
    );
    expect(overrideErr.message).toContain("--outcome passed");

    const timeoutOverrideErr = expectVerificationError(
      () => recordVerificationJourney({
        harnessRoot: harness,
        workflowId: "wf-jh",
        scenario: "S-timeout",
        command: "curl http://127.0.0.1:3000/health",
        outcome: "passed",
        commandResult: { exitCode: null, signal: "SIGTERM", stdout: "", stderr: "", timedOut: true },
      }),
      "verify.invalid-input",
    );
    expect(timeoutOverrideErr.message).toContain("timed out");

    const noisyStdout = Array.from({ length: 20 }, (_, i) => `stdout-line-${i}`).join("\n");
    const recorded = recordVerificationJourney({
      harnessRoot: harness,
      workflowId: "wf-jh",
      scenario: "S-tail-redact",
      command: "TOKEN=secret-abc curl -H 'Authorization: Bearer tok-999' https://user:pass@example.com/x",
      commandResult: {
        exitCode: 2,
        signal: null,
        stdout: noisyStdout,
        stderr: "stderr-critical-token Bearer errtok-777",
      },
    });
    expect(recorded.outcome).toBe("failed");
    expect(recorded.command).not.toContain("secret-abc");
    expect(recorded.command).not.toContain("tok-999");
    expect(recorded.command).not.toContain("user:pass");
    expect(recorded.attempt.counterexample).toContain("stderr-critical-token");
    expect(recorded.attempt.counterexample).not.toContain("errtok-777");
    expect(recorded.attempt.summary).not.toContain("secret-abc");

    const digest = readFileSync(recorded.digest_path, "utf8");
    expect(digest).not.toContain("secret-abc");
    expect(digest).not.toContain("tok-999");
    expect(digest).not.toContain("errtok-777");
    expect(digest).not.toContain("user:pass");

    const signalRec = recordVerificationJourney({
      harnessRoot: harness,
      workflowId: "wf-jh",
      scenario: "S-signal",
      command: "curl http://127.0.0.1:3000/health",
      commandResult: { exitCode: null, signal: "SIGTERM", stdout: "", stderr: "terminated early" },
    });
    expect(signalRec.outcome).toBe("failed");
    expect(signalRec.attempt.counterexample).toContain("SIGTERM");
    expect(signalRec.attempt.counterexample).toContain("terminated early");

    const longToken = "tok_" + "A1b2C3d4".repeat(150);
    expect(longToken.length).toBeGreaterThan(1200);
    const tokenSuffix = longToken.slice(-80);
    const longSecretRec = recordVerificationJourney({
      harnessRoot: harness,
      workflowId: "wf-jh-secret",
      scenario: "S-long-secret",
      command: "curl http://127.0.0.1:3000/health",
      commandResult: {
        exitCode: 1,
        signal: null,
        stdout: `Authorization: Bearer ${longToken}`,
        stderr: `request failed Authorization: Bearer ${longToken}`,
      },
    });
    expect(longSecretRec.attempt.counterexample).toContain("[REDACTED]");
    expect(longSecretRec.attempt.counterexample).not.toContain(tokenSuffix);
    const manifestText = readFileSync(longSecretRec.manifest_path, "utf8");
    const digestText = readFileSync(longSecretRec.digest_path, "utf8");
    expect(manifestText).not.toContain(tokenSuffix);
    expect(digestText).not.toContain(tokenSuffix);
    expect(longSecretRec.memo).not.toBeNull();
    const memoText = readFileSync(longSecretRec.memo!.memo_path, "utf8");
    expect(memoText).not.toContain(tokenSuffix);
  });
});
