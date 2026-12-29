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
let savedProcessLang: string | undefined;

function makeTempDir(label: string): string {
  const dir = mkdtempSync(join(tmpdir(), `mstar-verify-${label}-`));
  TEMP_DIRS.push(dir);
  return dir;
}

beforeEach(() => {
  savedProcessLang = process.env.MSTAR_PROCESS_LANG;
  process.env.MSTAR_PROCESS_LANG = "en";
});

afterEach(() => {
  if (savedProcessLang === undefined) delete process.env.MSTAR_PROCESS_LANG;
  else process.env.MSTAR_PROCESS_LANG = savedProcessLang;
  while (TEMP_DIRS.length > 0) rmSync(TEMP_DIRS.pop()!, { recursive: true, force: true });
});

function writeText(filePath: string, content: string): string {
  mkdirSync(join(filePath, ".."), { recursive: true });
  writeFileSync(filePath, content, "utf8");
  return filePath;
}

const PNG_1X1 = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=",
  "base64",
);

function writePng(filePath: string): string {
  mkdirSync(join(filePath, ".."), { recursive: true });
  writeFileSync(filePath, PNG_1X1);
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

function expectContainsAll(text: string, needles: readonly string[]): void {
  for (const needle of needles) expect(text).toContain(needle);
}

function expectNotContainsAll(text: string, needles: readonly string[]): void {
  for (const needle of needles) expect(text).not.toContain(needle);
}

function planDoc(frontmatter: Record<string, string>, body = ""): string {
  const lines = ["---", ...Object.entries(frontmatter).map(([k, v]) => `${k}: ${v}`), "---"];
  return body ? `${lines.join("\n")}\n\n${body}\n` : `${lines.join("\n")}\n`;
}

function syncPlanMarkdown(planId = "p-sync", surface = "api"): string {
  return planDoc(
    {
      plan_id: planId,
      verification_surface: surface,
      verification_cadence: "sync-checkpoint",
      goal_contract_revision: "r1",
      prototype_revision: "proto-2",
    },
    [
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
    ].join("\n"),
  );
}

function asyncPlanMarkdown(planId = "p-async", surface = "cli"): string {
  return planDoc(
    {
      plan_id: planId,
      verification_surface: surface,
      verification_cadence: "async-sidecar",
      goal_contract_revision: "r3",
    },
    [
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
    ].join("\n"),
  );
}

function legacyManifest(workflowId: string, overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    version: 1,
    workflow_id: workflowId,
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
    ...overrides,
  };
}

function writeManifest(harness: string, subPath: string, manifest: Record<string, unknown>): string {
  return writeText(join(harness, "evidence", subPath, "manifest.json"), JSON.stringify(manifest, null, 2));
}

function initGitRepoWithCommit(dir: string, fileRel: string, content: string, message: string): string {
  writeText(join(dir, fileRel), content);
  execFileSync("git", ["init"], { cwd: dir, stdio: "ignore" });
  execFileSync("git", ["config", "user.email", "verify-test@example.com"], { cwd: dir, stdio: "ignore" });
  execFileSync("git", ["config", "user.name", "Verify Test"], { cwd: dir, stdio: "ignore" });
  execFileSync("git", ["add", fileRel], { cwd: dir, stdio: "ignore" });
  execFileSync("git", ["commit", "-m", message], { cwd: dir, stdio: "ignore" });
  return execFileSync("git", ["rev-parse", "HEAD"], { cwd: dir, encoding: "utf8" }).trim();
}

function gitCommit(dir: string, fileRel: string, content: string, message: string): void {
  writeText(join(dir, fileRel), content);
  execFileSync("git", ["add", fileRel], { cwd: dir, stdio: "ignore" });
  execFileSync("git", ["commit", "-m", message], { cwd: dir, stdio: "ignore" });
}

describe("verification runtime", () => {
  test("initVerification supports plan-backed defaults and idempotent re-init", () => {
    const harness = makeTempDir("sync-init");
    const planPath = writeText(join(harness, "plans", "p-sync.md"), syncPlanMarkdown());

    const first = initVerification({ harnessRoot: harness, workflowId: "wf-sync", planId: "p-sync", planFilePath: planPath, baseSha: "base111" });
    expect(first.reinitialized).toBe(false);
    expect(first.manifest).toMatchObject({
      version: 1,
      verification_cadence: "sync-checkpoint",
      declared_checkpoints: ["CP1", "CP2"],
      prototype_revision: "proto-2",
      base_sha: "base111",
    });
    expect(first.warnings).toEqual([]);
    expect(existsSync(first.manifest_path)).toBe(true);
    expect(existsSync(first.digest_path)).toBe(true);

    const obsPath = writeText(join(harness, "obs", "cp1.txt"), "HTTP 200 ok\n");
    const reportPath = writeText(join(harness, "reports", "cp1.md"), "Checkpoint passed.\n");
    recordVerification({ harnessRoot: harness, workflowId: "wf-sync", planId: "p-sync", cp: "CP1", cpSha: "sha111", verdict: "on-track", reportPath, cpObservationPath: obsPath });

    const second = initVerification({ harnessRoot: harness, workflowId: "wf-sync", planId: "p-sync", planFilePath: planPath });
    expect(second.reinitialized).toBe(true);
    expect(second.manifest.attempts).toHaveLength(1);
    expect(second.manifest.base_sha).toBe("base111");
    expect(second.manifest.created_at).toBe(first.manifest.created_at);
  });

  test("initVerification derives plan_id from planFilePath and loads <harness>/plans/<planId>.md by default", () => {
    const harness = makeTempDir("derived-plan-id");
    const planPath = writeText(join(harness, "plans", "p-sync.md"), syncPlanMarkdown());

    const fromFrontmatter = initVerification({ harnessRoot: harness, workflowId: "wf-derived-plan-id", planFilePath: planPath });
    expect(fromFrontmatter.manifest).toMatchObject({ plan_id: "p-sync", verification_cadence: "sync-checkpoint", declared_checkpoints: ["CP1", "CP2"] });
    expect(fromFrontmatter.manifest.plan_path.endsWith(join("plans", "p-sync.md"))).toBe(true);
    expect(fromFrontmatter.warnings).toEqual([]);

    const fromDefault = initVerification({ harnessRoot: harness, workflowId: "wf-default", planId: "p-sync" });
    expect(fromDefault.manifest).toMatchObject({ plan_id: "p-sync", verification_cadence: "sync-checkpoint", declared_checkpoints: ["CP1", "CP2"] });
    expect(fromDefault.manifest.plan_path.endsWith(join("plans", "p-sync.md"))).toBe(true);

    const adHoc = initVerification({ harnessRoot: harness, workflowId: "wf-goal-only", planId: "p-missing", goal: "Goal without a default plan file.", cwd: harness });
    expect(adHoc.manifest).toMatchObject({ plan_id: "p-missing", plan_path: "", verification_cadence: "ad-hoc", declared_checkpoints: [], goal_contract: "Goal without a default plan file." });

    const noPlanIdPlan = writeText(
      join(harness, "plans", "custom-plan.md"),
      planDoc({ verification_surface: "api", verification_cadence: "sync-checkpoint" }, "## Verification Checkpoints\n- CP1: probe ok"),
    );
    const fromBasename = initVerification({ harnessRoot: harness, workflowId: "wf-derived-basename", planFilePath: noPlanIdPlan });
    expect(fromBasename.manifest).toMatchObject({ plan_id: "custom-plan", declared_checkpoints: ["CP1"] });

    expectVerificationError(() => initVerification({ harnessRoot: harness, workflowId: "wf-missing-derived", planFilePath: join(harness, "plans", "does-not-exist.md") }), "verify.invalid-input");
  });

  test("initVerification soft-lands final/none/unset cadences and empty checkpoints, and refuses conflicts", () => {
    const harness = makeTempDir("init-soft");
    const cases: Array<[string, string, string, "ad-hoc" | "async-sidecar" | "sync-checkpoint", string]> = [
      ["wf-f", "p-final", planDoc({ verification_surface: "cli", verification_cadence: "final" }), "ad-hoc", "verification_cadence: final"],
      ["wf-n", "p-none", planDoc({ verification_surface: "none" }), "ad-hoc", "ad-hoc"],
      ["wf-e", "p-empty", planDoc({ verification_surface: "api", verification_cadence: "sync-checkpoint" }, "## Verification Checkpoints"), "sync-checkpoint", "no CP<N>"],
    ];
    for (const [wfId, planId, content, expectedCadence, warnFrag] of cases) {
      const planFilePath = writeText(join(harness, "plans", `${planId}.md`), content);
      const res = initVerification({ harnessRoot: harness, workflowId: wfId, planId, planFilePath });
      expect(res.manifest.verification_cadence).toBe(expectedCadence);
      expect(res.warnings.some((w) => w.includes(warnFrag))).toBe(true);
      if (planId === "p-empty") expect(res.manifest.declared_checkpoints).toEqual([]);
    }

    const placeholderAsync = writeText(
      join(harness, "plans", "p-async-bad.md"),
      planDoc(
        { verification_surface: "cli", verification_cadence: "async-sidecar" },
        "## Async Verification\n- base_sha: abc123\n- bootstrap: <fill>\n- probe: run\n- scenarios: s1\n- redaction: none",
      ),
    );
    const asyncInit = initVerification({ harnessRoot: harness, workflowId: "wf-a", planId: "p-async-bad", planFilePath: placeholderAsync });
    expect(asyncInit.manifest.async_config?.bootstrap).toBe("unspecified");
    expect(asyncInit.warnings.some((w) => w.includes("bootstrap"))).toBe(true);

    const validSync = writeText(join(harness, "plans", "p-sync.md"), syncPlanMarkdown());
    const syncInit = initVerification({ harnessRoot: harness, workflowId: "wf-c", planId: "p-sync", planFilePath: validSync });
    const otherPlanInit = initVerification({ harnessRoot: harness, workflowId: "wf-c", planId: "other-plan", planFilePath: validSync });
    expect(otherPlanInit.manifest_path).not.toBe(syncInit.manifest_path);

    const validAsync = writeText(join(harness, "plans", "p-async.md"), asyncPlanMarkdown());
    expectVerificationError(() => initVerification({ harnessRoot: harness, workflowId: "wf-c", planId: "p-sync", planFilePath: validAsync }), "verify.manifest-conflict");
    expectVerificationError(() => initVerification({ harnessRoot: harness, workflowId: "wf-missing", planId: "does-not-exist", planFilePath: join(harness, "plans", "does-not-exist.md") }), "verify.invalid-input");
  });

  test("standalone initVerification initializes ad-hoc workspace from goal and goalFile without plans or store", () => {
    const harness = makeTempDir("standalone-init");
    const goalText = "### Goal\n\nRun verification without a plan file.";
    const first = initVerification({ harnessRoot: harness, workflowId: "wf-standalone", goal: `  ${goalText}  `, baseSha: "base-standalone" });
    expect(first.reinitialized).toBe(false);
    expect(first.manifest).toMatchObject({
      plan_id: "ad-hoc",
      plan_path: "",
      verification_cadence: "ad-hoc",
      verification_surface: "unspecified",
      goal_contract_revision: "ad-hoc",
      prototype_revision: "N/A",
      goal_contract: goalText,
      base_sha: "base-standalone",
      declared_checkpoints: [],
      async_config: null,
    });
    expect(readFileSync(first.digest_path, "utf8")).toContain("Run verification without a plan file.");
    expect(existsSync(join(harness, "plans"))).toBe(false);
    expect(existsSync(join(harness, "store.db"))).toBe(false);

    const goalFileText = "### Goal\n\nGoal loaded from file.\n";
    const goalFilePath = writeText(join(harness, "inputs", "goal.md"), goalFileText);
    const fromFile = initVerification({ harnessRoot: harness, workflowId: "wf-standalone-file", planId: "  custom-plan  ", goalFile: goalFilePath, cwd: harness });
    expect(fromFile.manifest).toMatchObject({ plan_id: "custom-plan", goal_contract: goalFileText, base_sha: null });
    expect(existsSync(join(harness, "store.db"))).toBe(false);

    const refreshed = initVerification({ harnessRoot: harness, workflowId: "wf-standalone-file", planId: "custom-plan", cwd: harness });
    expect(refreshed.reinitialized).toBe(true);
    expect(refreshed.manifest.goal_contract).toBe(goalFileText);
    expect(refreshed.manifest.created_at).toBe(fromFile.manifest.created_at);
    expect(initVerification({ harnessRoot: harness, workflowId: "wf-standalone-file", planId: "other-plan", cwd: harness }).manifest_path).not.toBe(fromFile.manifest_path);

    const conflictPlan = writeText(join(harness, "plans", "custom-plan.md"), syncPlanMarkdown("custom-plan"));
    expectVerificationError(() => initVerification({ harnessRoot: harness, workflowId: "wf-standalone-file", planId: "custom-plan", planFilePath: conflictPlan, cwd: harness }), "verify.manifest-conflict");
  });

  test("buildVerificationPacket and recordVerification lazy-initialize ad-hoc workspaces cleanly and keep refusals stateless", () => {
    const harness = makeTempDir("standalone-lazy");
    const contaminated = writeText(join(harness, "obs", "qc-notes.md"), "looks clean\n");
    expectVerificationError(() => buildVerificationPacket({ harnessRoot: harness, workflowId: "wf-lazy-pkt", cp: "CP1", observationPath: contaminated }), "verify.packet-contaminated");
    expect(existsSync(join(harness, "evidence", "wf-lazy-pkt"))).toBe(false);

    const sourceFile = writeText(join(harness, "src", "app.ts"), "export const value = 1;\n");
    const linkPath = join(harness, "obs", "clean-link.txt");
    symlinkSync(sourceFile, linkPath);
    expectVerificationError(() => buildVerificationPacket({ harnessRoot: harness, workflowId: "wf-lazy-pkt", cp: "CP1", observationPath: linkPath }), "verify.packet-contaminated");
    expect(existsSync(join(harness, "evidence", "wf-lazy-pkt"))).toBe(false);

    const goalText = "### Goal\n\nLazy packet goal.";
    const packet = buildVerificationPacket({ harnessRoot: harness, workflowId: "wf-lazy-pkt", cp: "CP1", observationText: "clean observation text", goal: goalText });
    expect(packet.warnings).toContain("Auto-initialized ad-hoc verification workspace.");
    expectContainsAll(readFileSync(packet.packet_path, "utf8"), ["## Goal Contract", goalText, "clean observation text", "in_slice_claims: N/A", "deferred_exclusions: N/A"]);
    expectVerificationError(() => buildVerificationPacket({ harnessRoot: harness, workflowId: "wf-lazy-pkt", cp: "CP1", observationText: "duplicate", attemptId: packet.attempt_id }), "verify.attempt-duplicate");
    expect(inspectVerification({ harnessRoot: harness, workflowId: "wf-lazy-pkt" })).toMatchObject({ exists: true, goal_contract: goalText, attempts_count: 0, open_memos: [] });

    const recGoal = "### Goal\n\nLazy record goal.\n";
    const goalFile = writeText(join(harness, "inputs", "goal.md"), recGoal);
    const drift = recordVerification({ harnessRoot: harness, workflowId: "wf-lazy-rec", cp: "CP1", cpSha: "sha-1", verdict: "impl-drift", summary: "drift observed", counterexample: "output mismatched goal", goalFile, cwd: harness });
    expect(drift.warnings).toContain("Auto-initialized ad-hoc verification workspace.");
    expect(drift.attempt.attempt_id).toBe("att-001");
    expect(drift.memo?.status).toBe("open");
    expect(existsSync(join(harness, "store.db"))).toBe(false);
    expect(inspectVerification({ harnessRoot: harness, workflowId: "wf-lazy-rec" })).toMatchObject({ goal_contract: recGoal, attempts_count: 1, open_memos: [drift.memo!.memo_id] });

    expectVerificationError(() => resolveSteeringMemo({ harnessRoot: harness, workflowId: "wf-lazy-rec", memoId: drift.memo!.memo_id, disposition: "fixed-and-reverified" }), "verify.recovery-invalid");
    const recovery = recordVerification({ harnessRoot: harness, workflowId: "wf-lazy-rec", cp: "CP1", cpSha: "sha-2", verdict: "on-track", summary: "recovered", cwd: harness });
    expect(recovery.warnings).toEqual([]);
    const resolved = resolveSteeringMemo({ harnessRoot: harness, workflowId: "wf-lazy-rec", memoId: drift.memo!.memo_id, disposition: "fixed-and-reverified" });
    expect(resolved.memo).toMatchObject({ status: "resolved", recovery_attempt_id: recovery.attempt.attempt_id });
    expectVerificationError(() => resolveSteeringMemo({ harnessRoot: harness, workflowId: "wf-lazy-rec", memoId: drift.memo!.memo_id, disposition: "owner-waived", reason: "changed mind" }), "verify.memo-already-resolved");
    expect(inspectVerification({ harnessRoot: harness, workflowId: "wf-lazy-rec" })).toMatchObject({ open_memos: [], attempts_count: 2, goal_contract: recGoal });
  });

  test("old manifests without goal_contract remain readable and missing plan file refuses packet build", () => {
    const harness = makeTempDir("old-manifest");
    writeManifest(harness, "wf-old", legacyManifest("wf-old"));
    const inspected = inspectVerification({ harnessRoot: harness, workflowId: "wf-old" });
    expect(inspected).toMatchObject({ exists: true, goal_contract: null, attempts_count: 0, open_memos: [] });
    expect(inspected.manifest!.goal_contract).toBeNull();
    const packet = buildVerificationPacket({ harnessRoot: harness, workflowId: "wf-old", cp: "CP1", observationText: "status ok\n1 pass\n0 fail\nexit code 0\n" });
    expect(packet.warnings).toEqual([]);
    expect(readFileSync(packet.packet_path, "utf8")).toContain("## Goal Contract");

    const planPath = writeText(join(harness, "plans", "p-sync.md"), syncPlanMarkdown());
    initVerification({ harnessRoot: harness, workflowId: "wf-missing-plan", planId: "p-sync", planFilePath: planPath });
    rmSync(planPath);
    expectVerificationError(() => buildVerificationPacket({ harnessRoot: harness, workflowId: "wf-missing-plan", planId: "p-sync", cp: "CP1", observationText: "clean observation" }), "verify.invalid-input");
    expect(readdirSync(join(harness, "evidence", "wf-missing-plan", "p-sync", "packets"))).toEqual([]);

    initVerification({ harnessRoot: harness, workflowId: "wf-adhoc-packet", goal: "Ad-hoc goal." });
    const adHocPacket = buildVerificationPacket({ harnessRoot: harness, workflowId: "wf-adhoc-packet", cp: "CP1", observationText: "clean observation" });
    expect(adHocPacket.attempt_id).toBe("att-001");
    expect(readFileSync(adHocPacket.packet_path, "utf8")).toContain("Ad-hoc goal.");
  });

  test("buildVerificationPacket auto-extracts scope, splits hard leaks from soft warnings, and checks path before reading text", () => {
    const harness = makeTempDir("packet");
    const planPath = writeText(join(harness, "plans", "p-sync.md"), syncPlanMarkdown());
    initVerification({ harnessRoot: harness, workflowId: "wf-pkt", planId: "p-sync", planFilePath: planPath });

    const cleanObs = writeText(join(harness, "obs", "cp1-output.txt"), "status=ok latency=12ms\n1 pass\n0 fail\nexit code 0\n");
    const packet = buildVerificationPacket({ harnessRoot: harness, workflowId: "wf-pkt", planId: "p-sync", cp: "CP1", observationPath: cleanObs });
    expect(packet).toMatchObject({ attempt_id: "att-001", prototype_revision: "proto-2", warnings: [] });
    const body = readFileSync(packet.packet_path, "utf8");
    expectContainsAll(body, ["## Goal Contract", "G1: Return consistent JSON status", "in_slice_claims: goals=G1; probe=curl /health returns 200 ok; deferred=metrics", "deferred_exclusions: metrics", "### Producer Observation", "status=ok latency=12ms"]);
    expectNotContainsAll(body, ["Internal architecture text", "T1: Implement endpoint", "Guidance comment"]);

    const inlinePkt = buildVerificationPacket({ harnessRoot: harness, workflowId: "wf-pkt", planId: "p-sync", cp: "CP2", observationText: "inline result ok" });
    expect(readFileSync(inlinePkt.packet_path, "utf8")).toContain("inline result ok");
    expectVerificationError(() => buildVerificationPacket({ harnessRoot: harness, workflowId: "wf-pkt", planId: "p-sync", cp: "CP1", observationPath: cleanObs, attemptId: "att-001" }), "verify.attempt-duplicate");

    const qcVerdictLeak = writeText(join(harness, "obs", "v.txt"), "QC Verdict: Approve\n");
    const hardLeaks = [
      writeText(join(harness, "obs", "changes.diff"), "plain text\n"),
      writeText(join(harness, "obs", "qc-seat1.md"), "looks fine\n"),
      writeText(join(harness, "src", "app.ts"), "export const x = 1;\n"),
      writeText(join(harness, "obs", "log.txt"), "diff --git a/x b/x\n"),
      qcVerdictLeak,
    ];
    for (const badPath of hardLeaks) {
      const err = expectVerificationError(() => buildVerificationPacket({ harnessRoot: harness, workflowId: "wf-pkt", planId: "p-sync", cp: "CP2", observationPath: badPath }), "verify.packet-contaminated");
      expect(err.message).toContain("mstar verify packet");
    }
    const qcVerdictErr = expectVerificationError(() => buildVerificationPacket({ harnessRoot: harness, workflowId: "wf-pkt", planId: "p-sync", cp: "CP2", observationPath: qcVerdictLeak }), "verify.packet-contaminated");
    expect(qcVerdictErr.details.matched_marker).toBe("QC Verdict:");
    expect(qcVerdictErr.message).toContain('"QC Verdict:"');
    expect(qcVerdictErr.message).toContain("Remove the prior verdict/score lines");
    expect(qcVerdictErr.message).toContain("mstar verify packet");

    const orderLeak = writeText(join(harness, "obs", "sample.ts"), "diff --git a/x b/x\n");
    expect(expectVerificationError(() => buildVerificationPacket({ harnessRoot: harness, workflowId: "wf-pkt", planId: "p-sync", cp: "CP1", observationPath: orderLeak }), "verify.packet-contaminated").details.matched_rule).toBe("ext:source-code");

    const softWarnings = [
      writeText(join(harness, "review", "notes.txt"), "clean notes\n"),
      writeText(join(harness, "obs", "marked.txt"), "header\n## Findings\n- bug\n"),
      writeText(join(harness, "obs", "fb.txt"), "see mstar-feedback bundle\n"),
      writeText(join(harness, "obs", "acc.txt"), "PM Acceptance Report\n"),
      writeText(join(harness, "obs", "hunk.txt"), "@@ -1 +1 @@\n"),
    ];
    for (const softPath of softWarnings) {
      expect(buildVerificationPacket({ harnessRoot: harness, workflowId: "wf-pkt", planId: "p-sync", cp: "CP2", observationPath: softPath }).warnings.length).toBeGreaterThan(0);
    }
  });

  test("recordVerification supports optional report/cpSha/summary and forgiving memo resolution", () => {
    const harness = makeTempDir("memo");
    const planPath = writeText(join(harness, "plans", "p-sync.md"), syncPlanMarkdown());
    initVerification({ harnessRoot: harness, workflowId: "wf-memo", planId: "p-sync", planFilePath: planPath });

    const obs = writeText(join(harness, "obs", "cp1.txt"), "HTTP 500\n");
    const pkt1 = buildVerificationPacket({ harnessRoot: harness, workflowId: "wf-memo", planId: "p-sync", cp: "CP1", observationPath: obs });
    const drift = recordVerification({ harnessRoot: harness, workflowId: "wf-memo", planId: "p-sync", cp: "CP1", cpSha: "sha-fail", verdict: "impl-drift", packetPath: pkt1.packet_path, summary: "health check returned 500", counterexample: "GET /health returned 500 instead of 200" });
    expect(drift.attempt).toMatchObject({ attempt_id: "att-001", report_path: null, summary: "health check returned 500" });
    expect(drift.memo?.status).toBe("open");
    expect(drift.message).toContain("[Steering Memo]");

    expectVerificationError(() => resolveSteeringMemo({ harnessRoot: harness, workflowId: "wf-memo", planId: "p-sync", memoId: "memo-001", disposition: "fixed-and-reverified" }), "verify.recovery-invalid");

    const recovery = recordVerification({ harnessRoot: harness, workflowId: "wf-memo", planId: "p-sync", cp: "CP1", verdict: "on-track", summary: "health check returned 200", cwd: harness });
    expect(recovery.attempt).toMatchObject({ attempt_id: "att-002", cp_sha: "unpinned" });

    const resolved = resolveSteeringMemo({ harnessRoot: harness, workflowId: "wf-memo", planId: "p-sync", memoId: "memo-001", disposition: "fixed-and-reverified" });
    expect(resolved.replayed).toBe(false);
    expect(resolved.memo).toMatchObject({ status: "resolved", recovery_attempt_id: "att-002" });
    expect(resolveSteeringMemo({ harnessRoot: harness, workflowId: "wf-memo", planId: "p-sync", memoId: "memo-001", disposition: "fixed-and-reverified" }).replayed).toBe(true);
    expectVerificationError(() => resolveSteeringMemo({ harnessRoot: harness, workflowId: "wf-memo", planId: "p-sync", memoId: "memo-001", disposition: "owner-waived", reason: "different" }), "verify.memo-already-resolved");

    const inspected = inspectVerification({ harnessRoot: harness, workflowId: "wf-memo", planId: "p-sync" });
    expect(inspected.warnings.some((w) => w.includes("unpinned cp_sha"))).toBe(true);
    expectContainsAll(readFileSync(inspected.digest_path, "utf8"), ["health check returned 500", "health check returned 200", "fixed-and-reverified"]);
    expectContainsAll(readFileSync(resolved.memo.memo_path, "utf8"), ["status: resolved", "## Resolution", "sha-fail"]);
  });

  test("async-sidecar emits diff-index.md and inspect next[] argv includes paired observation flags that clear gate", () => {
    const harness = makeTempDir("async");
    const planPath = writeText(join(harness, "plans", "p-async.md"), asyncPlanMarkdown());
    const init = initVerification({ harnessRoot: harness, workflowId: "wf-async", planId: "p-async", planFilePath: planPath });
    expect(init.manifest.async_config?.base_sha).toBe("abc1234");
    expect(init.manifest.prototype_revision).toBe("N/A");

    const before = inspectVerification({ harnessRoot: harness, workflowId: "wf-async", planId: "p-async", planFilePath: planPath });
    expect(before.gate).toMatchObject({ applicable: true, ok: false, missing_checkpoints: ["sidecar"] });
    const recordArgv = before.next.find((argv) => argv[0] === "mstar" && argv[1] === "verify" && argv[2] === "record");
    expect(recordArgv).toEqual(["mstar", "verify", "record", "--workflow", "wf-async", "--plan", "p-async", "--cp", "sidecar", "--verdict", "on-track", "--base-observation", "<abs-path>", "--cp-observation", "<abs-path>"]);

    const baseObs = writeText(join(harness, "obs", "base.txt"), "exit=0\n");
    const cpObs = writeText(join(harness, "obs", "cp.txt"), "exit=0\n");
    expectVerificationError(() => buildVerificationPacket({ harnessRoot: harness, workflowId: "wf-async", planId: "p-async", cp: "sidecar-1", baseObservationPath: baseObs }), "verify.invalid-input");

    const pkt = buildVerificationPacket({ harnessRoot: harness, workflowId: "wf-async", planId: "p-async", cp: "sidecar-1", baseObservationPath: baseObs, cpObservationPath: cpObs });
    expectContainsAll(readFileSync(pkt.packet_path, "utf8"), ["### Base Observation Bundle", "### CP Observation Bundle"]);

    const rec = recordVerification({ harnessRoot: harness, workflowId: "wf-async", planId: "p-async", cp: "sidecar-1", cpSha: "def5678", verdict: "on-track", packetPath: pkt.packet_path, baseObservationPath: baseObs, cpObservationPath: cpObs });
    expect(rec.diff_index_path).not.toBeNull();
    expect(readFileSync(rec.diff_index_path!, "utf8")).toContain("def5678");

    const after = inspectVerification({ harnessRoot: harness, workflowId: "wf-async", planId: "p-async", planFilePath: planPath });
    expect(after.gate).toMatchObject({ applicable: true, ok: true, missing_checkpoints: [] });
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

    expectVerificationError(() => buildVerificationPacket({ harnessRoot: harness, workflowId: "wf-sym", planId: "p-sync", cp: "CP1", observationPath: linkToSource }), "verify.packet-contaminated");
    expect(buildVerificationPacket({ harnessRoot: harness, workflowId: "wf-sym", planId: "p-sync", cp: "CP1", observationPath: linkToReview }).warnings.some((w) => w.includes("/review/"))).toBe(true);

    const asyncPlanPath = writeText(join(harness, "plans", "p-async.md"), asyncPlanMarkdown());
    initVerification({ harnessRoot: harness, workflowId: "wf-sym-async", planId: "p-async", planFilePath: asyncPlanPath });
    const cleanObs = writeText(join(harness, "obs", "clean.txt"), "exit=0\n");
    const err = expectVerificationError(() => buildVerificationPacket({ harnessRoot: harness, workflowId: "wf-sym-async", planId: "p-async", cp: "sidecar-1", baseObservationPath: cleanObs, cpObservationPath: linkToSource }), "verify.packet-contaminated");
    expectContainsAll(err.message, ["--base-observation", "--cp-observation"]);
  });

  test("evaluateVerificationGate reports mismatch, malformed frontmatter, corrupt manifest, and EISDIR safely", () => {
    const harness = makeTempDir("gate-guards");
    const planPath = writeText(join(harness, "plans", "p-sync.md"), syncPlanMarkdown());
    const guardInit = initVerification({ harnessRoot: harness, workflowId: "wf-guard", planId: "p-sync", planFilePath: planPath });

    const mismatched = JSON.parse(readFileSync(guardInit.manifest_path, "utf8")) as { plan_id: string };
    mismatched.plan_id = "other-plan";
    writeText(guardInit.manifest_path, JSON.stringify(mismatched, null, 2));
    expect(evaluateVerificationGate({ harnessRoot: harness, workflowId: "wf-guard", planId: "p-sync", planFilePath: planPath })).toMatchObject({ applicable: true, ok: false, missing_checkpoints: ["manifest-plan-mismatch"] });
    expect(evaluateVerificationGate({ harnessRoot: harness, workflowId: "wf-guard", planId: "p-sync", planFilePath: join(harness, "plans", "missing.md") })).toMatchObject({ applicable: true, ok: false, missing_checkpoints: ["manifest-plan-mismatch"] });

    const brokenPlan = writeText(join(harness, "plans", "broken.md"), "---\nverification_cadence: [unclosed\n---\n");
    expect(evaluateVerificationGate({ harnessRoot: harness, workflowId: "wf-guard", planId: "p-sync", planFilePath: brokenPlan })).toMatchObject({ applicable: true, ok: false, missing_checkpoints: ["plan-frontmatter-invalid"] });

    writeText(join(harness, "evidence", "wf-guard", "p-sync", "manifest.json"), "{not-json");
    expect(evaluateVerificationGate({ harnessRoot: harness, workflowId: "wf-guard", planId: "p-sync", planFilePath: planPath })).toMatchObject({ applicable: true, ok: false, missing_checkpoints: ["manifest-invalid"] });
    expect(evaluateVerificationGate({ harnessRoot: harness, workflowId: "wf-guard", planId: "p-sync" })).toMatchObject({ applicable: true, ok: false, missing_checkpoints: ["manifest-invalid"] });

    const adHocPlan = writeText(join(harness, "plans", "p-sync-none.md"), planDoc({ plan_id: "p-sync", verification_surface: "none" }, "# Plan"));
    expect(evaluateVerificationGate({ harnessRoot: harness, workflowId: "wf-guard", planId: "p-sync", planFilePath: adHocPlan })).toMatchObject({ applicable: true, ok: false, missing_checkpoints: ["manifest-invalid"] });

    const dirAsPlan = join(harness, "plans", "dir-plan.md");
    mkdirSync(dirAsPlan, { recursive: true });
    writeManifest(harness, join("wf-eisdir", "p-eisdir"), legacyManifest("wf-eisdir", {
      plan_id: "p-eisdir",
      plan_path: dirAsPlan,
      memos: [{ memo_id: "memo-manifest-only", status: "open", cp: "CP1", cp_sha: "sha-e", attempt_id: "att-001", verdict: "impl-drift", memo_path: join(harness, "evidence", "wf-eisdir", "p-eisdir", "steering", "memo-manifest-only.md"), counterexample: "Only in manifest", disposition: null, recovery_cp_sha: null, recovery_attempt_id: null, recovery_note: null, created_at: new Date().toISOString(), resolved_at: null }],
    }));
    expect(evaluateVerificationGate({ harnessRoot: harness, workflowId: "wf-eisdir", planId: "p-eisdir", planFilePath: dirAsPlan })).toMatchObject({ applicable: true, ok: false, missing_checkpoints: ["plan-unreadable"], open_memos: ["memo-manifest-only"] });
  });

  test("resolves disk-only steering memos, hardens sequence/lockfile/schema, and self-heals replays (I-1..I-8)", () => {
    const harness = makeTempDir("memo-hardening");
    const memoPath = writeText(join(harness, "evidence", "wf-nomani", "steering", "memo-001.md"), "---\nmemo_id: memo-001\nstatus: open\n---\n\n# Hand memo\n");
    expectVerificationError(() => resolveSteeringMemo({ harnessRoot: harness, workflowId: "wf-nomani", memoId: "memo-001", disposition: "fixed-and-reverified", recoveryAttemptId: "att-001" }), "verify.recovery-invalid");

    const resolvedNoManifest = resolveSteeringMemo({ harnessRoot: harness, workflowId: "wf-nomani", memoId: "memo-001", disposition: "owner-waived" });
    expect(resolvedNoManifest.memo.status).toBe("resolved");
    expect(resolvedNoManifest.warnings.length).toBeGreaterThan(0);
    expect(readFileSync(memoPath, "utf8").match(/## Resolution/g)?.length).toBe(1);
    expect(resolveSteeringMemo({ harnessRoot: harness, workflowId: "wf-nomani", memoId: "memo-001", disposition: "owner-waived" }).replayed).toBe(true);

    const planPath = writeText(join(harness, "plans", "p-sync.md"), syncPlanMarkdown());
    initVerification({ harnessRoot: harness, workflowId: "wf-withmani", planId: "p-sync", planFilePath: planPath });
    const preMemoPath = writeText(join(harness, "evidence", "wf-withmani", "p-sync", "steering", "memo-001.md"), "---\nmemo_id: memo-001\nstatus: open\n---\n\n# Preserve me\n");
    const handPath = writeText(join(harness, "evidence", "wf-withmani", "p-sync", "steering", "hand-memo.md"), "---\nmemo_id: hand-01\nstatus: open\n---\n\n# Hand memo\n");
    const handResolved = resolveSteeringMemo({ harnessRoot: harness, workflowId: "wf-withmani", planId: "p-sync", memoId: "hand-01", disposition: "fixed-and-reverified", reason: "Verified externally" });
    expect(handResolved.memo.status).toBe("resolved");
    expect(inspectVerification({ harnessRoot: harness, workflowId: "wf-withmani", planId: "p-sync" }).manifest!.memos.some((m) => m.memo_id === "hand-01" && m.status === "resolved")).toBe(true);

    const passFirst = recordVerification({ harnessRoot: harness, workflowId: "wf-withmani", planId: "p-sync", cp: "CP1", cpSha: "sha-1", verdict: "on-track" });
    const driftSecond = recordVerification({ harnessRoot: harness, workflowId: "wf-withmani", planId: "p-sync", cp: "CP1", cpSha: "sha-2", verdict: "impl-drift", counterexample: "regression" });
    expect(driftSecond.memo!.memo_id).toBe("memo-002");
    expect(readFileSync(preMemoPath, "utf8")).toContain("Preserve me");
    expectVerificationError(() => resolveSteeringMemo({ harnessRoot: harness, workflowId: "wf-withmani", planId: "p-sync", memoId: "memo-002", disposition: "fixed-and-reverified", recoveryAttemptId: passFirst.attempt.attempt_id }), "verify.recovery-invalid");
    expectVerificationError(() => recordVerification({ harnessRoot: harness, workflowId: "wf-withmani", planId: "p-sync", cp: "../escape", cpSha: "sha-3", verdict: "on-track" }), "verify.invalid-input");

    const lockPath = writeText(join(harness, "evidence", "wf-withmani", "p-sync", ".manifest.lock"), `${process.pid}\n`);
    expectVerificationError(() => recordVerification({ harnessRoot: harness, workflowId: "wf-withmani", planId: "p-sync", cp: "CP1", cpSha: "sha-4", verdict: "on-track" }), "verify.manifest-conflict");
    writeText(lockPath, "999999\n");
    expect(recordVerification({ harnessRoot: harness, workflowId: "wf-withmani", planId: "p-sync", cp: "CP1", cpSha: "sha-4", verdict: "on-track" }).attempt.verdict).toBe("on-track");
    expect(existsSync(lockPath)).toBe(false);

    const originalMemo = readFileSync(driftSecond.memo!.memo_path, "utf8");
    writeText(driftSecond.memo!.memo_path, `${originalMemo}\n## Resolution\n\n- status: stale\n`);
    const waived = resolveSteeringMemo({ harnessRoot: harness, workflowId: "wf-withmani", planId: "p-sync", memoId: "memo-002", disposition: "owner-waived", reason: "Replaced cleanly" });
    const updatedMemo = readFileSync(driftSecond.memo!.memo_path, "utf8");
    expect(updatedMemo.match(/## Resolution/g)?.length).toBe(1);
    expect(updatedMemo).toContain("Replaced cleanly");
    expect(updatedMemo).not.toContain("stale");

    writeText(driftSecond.memo!.memo_path, originalMemo);
    rmSync(waived.digest_path, { force: true });
    expect(resolveSteeringMemo({ harnessRoot: harness, workflowId: "wf-withmani", planId: "p-sync", memoId: "memo-002", disposition: "owner-waived", reason: "Replaced cleanly" }).replayed).toBe(true);
    expect(existsSync(waived.digest_path)).toBe(true);
    expect(evaluateVerificationGate({ harnessRoot: harness, workflowId: "wf-withmani", planId: "p-sync", planFilePath: planPath }).open_memos).toEqual(["memo-001"]);

    const outsideFile = writeText(join(harness, "outside.md"), "---\nstatus: open\n---\n");
    const manifestPath = join(harness, "evidence", "wf-withmani", "p-sync", "manifest.json");
    const manifest = JSON.parse(readFileSync(manifestPath, "utf8")) as { memos: Array<Record<string, unknown>> };
    manifest.memos.push({ ...manifest.memos[0]!, memo_id: "memo-escape", status: "open", memo_path: outsideFile });
    writeText(manifestPath, JSON.stringify(manifest, null, 2));
    expectVerificationError(() => resolveSteeringMemo({ harnessRoot: harness, workflowId: "wf-withmani", planId: "p-sync", memoId: "memo-escape", disposition: "owner-waived", reason: "Should fail" }), "verify.invalid-input");

    writeText(handPath, "");
    writeText(manifestPath, JSON.stringify({ version: 1 }));
    expectVerificationError(() => inspectVerification({ harnessRoot: harness, workflowId: "wf-withmani", planId: "p-sync" }), "verify.invalid-input");
  });

  test("non-fenced/styled memo headers rewrite cleanly and scanOpenMemos skips escaping symlinks", () => {
    const harness = makeTempDir("memo-style-symlink");
    const planPath = writeText(join(harness, "plans", "p-sync.md"), syncPlanMarkdown());
    initVerification({ harnessRoot: harness, workflowId: "wf-style", planId: "p-sync", planFilePath: planPath });

    const steeringDir = join(harness, "evidence", "wf-style", "p-sync", "steering");
    const nonFencedPath = writeText(join(steeringDir, "memo-901.md"), "# Hand Memo\n\n- **status**: open\nStatus: open\n\n## Detail\n\nInvestigate drift.\n");
    const fencedStyledPath = writeText(join(steeringDir, "memo-902.md"), "---\nmemo_id: memo-902\nStatus: open\n- **disposition**: pending\n---\n\n# Fenced Styled\n");
    const externalMemo = writeText(join(harness, "outside-memo.md"), "---\nmemo_id: memo-ext\nstatus: open\n---\n\n# Outside\n");
    symlinkSync(externalMemo, join(steeringDir, "memo-ext.md"));

    expect(evaluateVerificationGate({ harnessRoot: harness, workflowId: "wf-style", planId: "p-sync", planFilePath: planPath }).open_memos).toEqual(["memo-901", "memo-902"]);
    expect(inspectVerification({ harnessRoot: harness, workflowId: "wf-style", planId: "p-sync" }).open_memos).toEqual(["memo-901", "memo-902"]);

    resolveSteeringMemo({ harnessRoot: harness, workflowId: "wf-style", planId: "p-sync", memoId: "memo-901", disposition: "owner-waived", reason: "Acknowledged" });
    resolveSteeringMemo({ harnessRoot: harness, workflowId: "wf-style", planId: "p-sync", memoId: "memo-902", disposition: "owner-waived", reason: "Acknowledged" });

    expect(evaluateVerificationGate({ harnessRoot: harness, workflowId: "wf-style", planId: "p-sync", planFilePath: planPath }).open_memos).toEqual([]);
    expect(readFileSync(nonFencedPath, "utf8")).not.toMatch(/status\W*:\s*open/i);
    expect(readFileSync(fencedStyledPath, "utf8")).not.toMatch(/status\W*:\s*open/i);
  });

  test("manifest-plan-mismatch isolates open memos across plans and enforces memos on final/none/absent plans", () => {
    const harness = makeTempDir("plan-isolation");
    const planAPath = writeText(join(harness, "plans", "p-a.md"), syncPlanMarkdown("p-a"));
    const planBPath = writeText(join(harness, "plans", "p-b.md"), syncPlanMarkdown("p-b"));
    const initA = initVerification({ harnessRoot: harness, workflowId: "wf-shared", planId: "p-a", planFilePath: planAPath });
    const initB = initVerification({ harnessRoot: harness, workflowId: "wf-shared", planId: "p-b", planFilePath: planBPath });
    expect(initA.manifest_path).not.toBe(initB.manifest_path);

    recordVerification({ harnessRoot: harness, workflowId: "wf-shared", planId: "p-a", cp: "CP1", cpSha: "sha-a1", verdict: "impl-drift", counterexample: "Plan A drift" });
    expect(evaluateVerificationGate({ harnessRoot: harness, workflowId: "wf-shared", planId: "p-a", planFilePath: planAPath })).toMatchObject({ ok: false, open_memos: ["memo-001"] });
    expect(evaluateVerificationGate({ harnessRoot: harness, workflowId: "wf-shared", planId: "p-b", planFilePath: planBPath })).toMatchObject({ ok: false, missing_checkpoints: ["CP1", "CP2"], open_memos: [] });

    const manifestB = JSON.parse(readFileSync(initB.manifest_path, "utf8")) as { plan_id: string };
    manifestB.plan_id = "p-a";
    writeText(initB.manifest_path, JSON.stringify(manifestB, null, 2));
    expect(inspectVerification({ harnessRoot: harness, workflowId: "wf-shared", planId: "p-b", planFilePath: planBPath }).gate).toMatchObject({ missing_checkpoints: ["manifest-plan-mismatch"], open_memos: [] });

    const finalPlanPath = writeText(join(harness, "plans", "p-final.md"), planDoc({ plan_id: "p-final", verification_surface: "cli", verification_cadence: "final" }, "# Final"));
    const nonePlanPath = writeText(join(harness, "plans", "p-none.md"), planDoc({ plan_id: "p-none", verification_surface: "none" }, "# None"));
    expect(evaluateVerificationGate({ harnessRoot: harness, workflowId: "wf-final-memo", planId: "p-final", planFilePath: finalPlanPath })).toMatchObject({ applicable: false, ok: true, open_memos: [] });
    initVerification({ harnessRoot: harness, workflowId: "wf-final-memo", planId: "p-final", planFilePath: finalPlanPath });
    const drift = recordVerification({ harnessRoot: harness, workflowId: "wf-final-memo", planId: "p-final", cp: "CP1", cpSha: "sha-final-1", verdict: "impl-drift", counterexample: "ad-hoc drift" });
    expect(evaluateVerificationGate({ harnessRoot: harness, workflowId: "wf-final-memo", planId: "p-final", planFilePath: finalPlanPath })).toMatchObject({ applicable: true, ok: false, cadence: "final", missing_checkpoints: [], open_memos: [drift.memo!.memo_id] });
    expect(evaluateVerificationGate({ harnessRoot: harness, workflowId: "wf-final-memo", planId: "other-plan", planFilePath: finalPlanPath })).toMatchObject({ applicable: false, ok: true, open_memos: [] });
    resolveSteeringMemo({ harnessRoot: harness, workflowId: "wf-final-memo", planId: "p-final", memoId: drift.memo!.memo_id, disposition: "owner-waived", reason: "Acknowledged" });
    expect(evaluateVerificationGate({ harnessRoot: harness, workflowId: "wf-final-memo", planId: "p-final", planFilePath: finalPlanPath })).toMatchObject({ applicable: false, ok: true, open_memos: [] });

    writeText(join(harness, "evidence", "wf-none-memo", "p-none", "steering", "memo-001.md"), "---\nmemo_id: memo-001\nstatus: open\n---\n\n# Unset\n");
    expect(evaluateVerificationGate({ harnessRoot: harness, workflowId: "wf-none-memo", planId: "p-none", planFilePath: nonePlanPath })).toMatchObject({ applicable: true, ok: false, cadence: "ad-hoc", open_memos: ["memo-001"] });

    const missingPlanPath = join(harness, "plans", "deleted-plan.md");
    const absentDrift = recordVerification({ harnessRoot: harness, workflowId: "wf-absent", planId: "p-memo", cp: "CP1", cpSha: "sha-1", verdict: "impl-drift", counterexample: "Drift before removal", cwd: harness });
    expect(evaluateVerificationGate({ harnessRoot: harness, workflowId: "wf-absent", planId: "p-memo" })).toMatchObject({ applicable: true, ok: false, open_memos: [absentDrift.memo!.memo_id] });
    expect(evaluateVerificationGate({ harnessRoot: harness, workflowId: "wf-absent", planId: "p-memo", planFilePath: missingPlanPath })).toMatchObject({ applicable: true, ok: false, open_memos: [absentDrift.memo!.memo_id] });
    expect(evaluateVerificationGate({ harnessRoot: harness, workflowId: "wf-absent", planId: "p-clean", planFilePath: missingPlanPath })).toMatchObject({ applicable: false, ok: true, open_memos: [] });

    writeText(join(harness, "evidence", "wf-disk-absent", "p-disk", "steering", "memo-900.md"), "---\nmemo_id: memo-900\nstatus: open\n---\n\n# Disk memo\n");
    expect(evaluateVerificationGate({ harnessRoot: harness, workflowId: "wf-disk-absent", planId: "p-disk" })).toMatchObject({ applicable: true, ok: false, open_memos: ["memo-900"] });
  });

  test("prototype anchor persists across standalone/lazy/plan-backed verbs, stays blind, validates inputs, repairs N/A, and upgrades ad-hoc once", () => {
    const harness = makeTempDir("proto-all");
    const goalFilePath = writeText(join(harness, "inputs", "goal.md"), "Verify dashboard layout.\n");
    const protoPath = writeText(join(harness, "inputs", "proto.html"), "<html><body>SENTINEL_RAW_HTML</body></html>\n");
    const protoDir = join(harness, "proto-dir");
    mkdirSync(protoDir, { recursive: true });
    const missingProto = join(harness, "missing.html");

    expect(inspectVerification({ harnessRoot: harness, workflowId: "wf-proto-missing" })).toMatchObject({ exists: false, prototype_revision: null, prototype_file: null });

    for (const [opts, label] of [
      [{ prototypeRevision: "" }, "blank rev"],
      [{ prototypeRevision: "   " }, "ws rev"],
      [{ prototypeFile: "" }, "blank file"],
      [{ prototypeFile: "   " }, "ws file"],
      [{ prototypeFile: "relative/proto.html" }, "rel file"],
      [{ prototypeFile: missingProto }, "missing file"],
      [{ prototypeFile: protoDir }, "dir file"],
    ] as Array<[Record<string, string>, string]>) {
      expectVerificationError(() => initVerification({ harnessRoot: harness, workflowId: `wf-bad-${label}`, ...opts }), "verify.invalid-input");
    }
    expectVerificationError(() => buildVerificationPacket({ harnessRoot: harness, workflowId: "wf-bad", cp: "CP1", observationText: "ok", prototypeFile: missingProto }), "verify.invalid-input");
    expectVerificationError(() => recordVerification({ harnessRoot: harness, workflowId: "wf-bad", cp: "CP1", verdict: "on-track", prototypeRevision: "   " }), "verify.invalid-input");
    expect(existsSync(join(harness, "evidence", "wf-bad"))).toBe(false);

    if (typeof process.getuid === "function" && process.getuid() !== 0) {
      const unreadable = writeText(join(harness, "unreadable.html"), "<html>secret</html>\n");
      chmodSync(unreadable, 0o000);
      try {
        expectVerificationError(() => initVerification({ harnessRoot: harness, workflowId: "wf-bad-perm", prototypeFile: unreadable }), "verify.invalid-input");
      } finally {
        chmodSync(unreadable, 0o644);
      }
    }

    const init = initVerification({ harnessRoot: harness, workflowId: "wf-proto", goalFile: goalFilePath, prototypeFile: protoPath, prototypeRevision: "  proto-v2  ", cwd: harness });
    expect(init.manifest).toMatchObject({ prototype_revision: "proto-v2", prototype_file: protoPath });
    expectContainsAll(readFileSync(init.digest_path, "utf8"), ["- prototype_revision: proto-v2", `- prototype_file: ${protoPath}`]);

    const pkt = buildVerificationPacket({ harnessRoot: harness, workflowId: "wf-proto", cp: "CP1", observationText: "rendered ok" });
    const pktBody = readFileSync(pkt.packet_path, "utf8");
    const goalIdx = pktBody.indexOf("## Goal Contract");
    const baselineIdx = pktBody.indexOf("## Prototype Baseline");
    const obsIdx = pktBody.indexOf("## Observations");
    expect(baselineIdx).toBeGreaterThan(goalIdx);
    expect(obsIdx).toBeGreaterThan(baselineIdx);
    expectContainsAll(pktBody.slice(baselineIdx, obsIdx), ["- prototype_revision: proto-v2", `- prototype_file: ${protoPath}`]);
    expect(pktBody).not.toContain("SENTINEL_RAW_HTML");

    recordVerification({ harnessRoot: harness, workflowId: "wf-proto", cp: "CP1", cpSha: "sha-proto-1", verdict: "on-track", packetPath: pkt.packet_path, cwd: harness });
    expect(inspectVerification({ harnessRoot: harness, workflowId: "wf-proto" })).toMatchObject({ prototype_revision: "proto-v2", prototype_file: protoPath });
    expect(initVerification({ harnessRoot: harness, workflowId: "wf-proto", cwd: harness }).manifest).toMatchObject({ prototype_revision: "proto-v2", prototype_file: protoPath });

    const lazyPkt = buildVerificationPacket({ harnessRoot: harness, workflowId: "wf-lazy-pkt-proto", cp: "CP1", observationText: "clean", prototypeFile: protoPath });
    expect(lazyPkt).toMatchObject({ prototype_revision: "ad-hoc", prototype_file: protoPath });
    expect(recordVerification({ harnessRoot: harness, workflowId: "wf-lazy-rec-proto", cp: "CP1", cpSha: "sha-1", verdict: "on-track", prototypeFile: protoPath, cwd: harness }).warnings).toContain("Auto-initialized ad-hoc verification workspace.");
    expect(inspectVerification({ harnessRoot: harness, workflowId: "wf-lazy-rec-proto" })).toMatchObject({ prototype_revision: "ad-hoc", prototype_file: protoPath });

    const syncPlanPath = writeText(join(harness, "plans", "p-sync.md"), syncPlanMarkdown());
    const conflictErr = expectVerificationError(() => initVerification({ harnessRoot: harness, workflowId: "wf-plan-conflict", planId: "p-sync", planFilePath: syncPlanPath, prototypeRevision: "proto-9" }), "verify.manifest-conflict");
    expect(conflictErr.details).toMatchObject({ plan_prototype_revision: "proto-2", requested_prototype_revision: "proto-9" });
    expect(existsSync(join(harness, "evidence", "wf-plan-conflict"))).toBe(false);

    initVerification({ harnessRoot: harness, workflowId: "wf-plan-ok", planId: "p-sync", planFilePath: syncPlanPath, prototypeFile: protoPath });
    expectVerificationError(() => buildVerificationPacket({ harnessRoot: harness, workflowId: "wf-plan-ok", planId: "p-sync", cp: "CP1", observationText: "ok", prototypeRevision: "proto-9" }), "verify.manifest-conflict");
    expectVerificationError(() => recordVerification({ harnessRoot: harness, workflowId: "wf-plan-ok", planId: "p-sync", cp: "CP1", verdict: "on-track", prototypeRevision: "proto-9" }), "verify.manifest-conflict");
    expect(inspectVerification({ harnessRoot: harness, workflowId: "wf-plan-ok", planId: "p-sync" }).attempts_count).toBe(0);

    const asyncPlanPath = writeText(join(harness, "plans", "p-async-na.md"), asyncPlanMarkdown("p-async-na"));
    expect(initVerification({ harnessRoot: harness, workflowId: "wf-plan-na-file", planId: "p-async-na", planFilePath: asyncPlanPath, prototypeFile: protoPath }).manifest).toMatchObject({ prototype_revision: "ad-hoc", prototype_file: protoPath });
    expect(initVerification({ harnessRoot: harness, workflowId: "wf-plan-na-exp", planId: "p-async-na", planFilePath: asyncPlanPath, prototypeRevision: "proto-explicit-1", prototypeFile: protoPath }).manifest).toMatchObject({ prototype_revision: "proto-explicit-1", prototype_file: protoPath });

    const mutablePlan = writeText(join(harness, "plans", "p-na.md"), planDoc({ plan_id: "p-na", verification_surface: "api", verification_cadence: "sync-checkpoint", goal_contract_revision: "r1" }, "## Goal Contract\n- G1: Conflict\n## Verification Checkpoints\n- CP1: probe=ok"));
    initVerification({ harnessRoot: harness, workflowId: "wf-pkt-plan-conflict", planId: "p-na", planFilePath: mutablePlan });
    writeText(mutablePlan, planDoc({ plan_id: "p-na", verification_surface: "api", verification_cadence: "sync-checkpoint", goal_contract_revision: "r1", prototype_revision: "proto-plan-v3" }, "## Goal Contract\n- G1: Conflict\n## Verification Checkpoints\n- CP1: probe=ok"));
    const pktConflict = expectVerificationError(() => buildVerificationPacket({ harnessRoot: harness, workflowId: "wf-pkt-plan-conflict", planId: "p-na", cp: "CP1", observationText: "ok", prototypeRevision: "proto-wrong" }), "verify.manifest-conflict");
    expect(pktConflict.details).toMatchObject({ plan_prototype_revision: "proto-plan-v3", requested_prototype_revision: "proto-wrong" });

    writeManifest(harness, "wf-old-proto", legacyManifest("wf-old-proto", { goal_contract: "Legacy goal" }));
    expect(inspectVerification({ harnessRoot: harness, workflowId: "wf-old-proto" })).toMatchObject({ prototype_revision: "N/A", prototype_file: null });
    const tsProto = writeText(join(harness, "proto", "widget.ts"), "diff --git a/x b/x\nRAW_TS_SENTINEL\n");
    const reviewProto = writeText(join(harness, "review", "review-proto.html"), "<h1>RAW_HTML_SENTINEL</h1>\n");
    for (const [cp, pFile, sentinel] of [["CP1", tsProto, "RAW_TS_SENTINEL"], ["CP2", reviewProto, "RAW_HTML_SENTINEL"]] as const) {
      const p = buildVerificationPacket({ harnessRoot: harness, workflowId: "wf-old-proto", cp, observationText: "exit code 0\n1 pass\n0 fail", prototypeFile: pFile });
      expect(p.warnings).toEqual([]);
      expect(p.prototype_revision).toBe("ad-hoc");
      expect(readFileSync(p.packet_path, "utf8")).not.toContain(sentinel);
    }

    for (const wf of ["wf-repair-pkt", "wf-repair-rec"] as const) {
      writeManifest(harness, wf, legacyManifest(wf, { prototype_file: protoPath, goal_contract: "Legacy goal" }));
      if (wf === "wf-repair-pkt") buildVerificationPacket({ harnessRoot: harness, workflowId: wf, cp: "CP1", observationText: "clean" });
      else recordVerification({ harnessRoot: harness, workflowId: wf, cp: "CP1", cpSha: "sha-repair-1", verdict: "on-track", cwd: harness });
      const st = inspectVerification({ harnessRoot: harness, workflowId: wf });
      expect(st).toMatchObject({ prototype_revision: "ad-hoc", prototype_file: protoPath });
      expect(readFileSync(st.digest_path, "utf8")).toContain("- prototype_revision: ad-hoc");
    }

    for (const mode of ["init", "packet", "record", "plan"] as const) {
      const wfId = `wf-up-${mode}`;
      const base = mode === "plan" ? { harnessRoot: harness, workflowId: wfId, planId: "p-async-na", planFilePath: asyncPlanPath, cwd: harness } : { harnessRoot: harness, workflowId: wfId, cwd: harness };
      initVerification({ ...base, prototypeFile: protoPath });
      if (mode === "init" || mode === "plan") {
        expect(initVerification({ ...base, prototypeRevision: "proto-v2" }).manifest.prototype_revision).toBe("proto-v2");
        if (mode === "plan") expectVerificationError(() => initVerification({ ...base, prototypeRevision: "proto-v3" }), "verify.manifest-conflict"); else expect(initVerification({ ...base, prototypeRevision: "proto-v3" }).manifest.prototype_revision).toBe("proto-v3");
      } else if (mode === "packet") {
        expect(buildVerificationPacket({ harnessRoot: harness, workflowId: wfId, cp: "CP1", observationText: "clean", prototypeRevision: "proto-v2" }).prototype_revision).toBe("proto-v2");
        expect(buildVerificationPacket({ harnessRoot: harness, workflowId: wfId, cp: "CP2", observationText: "clean", prototypeRevision: "proto-v3" }).prototype_revision).toBe("proto-v3");
      } else {
        recordVerification({ harnessRoot: harness, workflowId: wfId, cp: "CP1", cpSha: "sha-u1", verdict: "on-track", prototypeRevision: "proto-v2", cwd: harness });
        recordVerification({ harnessRoot: harness, workflowId: wfId, cp: "CP2", cpSha: "sha-u2", verdict: "on-track", prototypeRevision: "proto-v3", cwd: harness });
      }
      expect(inspectVerification({ harnessRoot: harness, workflowId: wfId, ...(mode === "plan" ? { planId: "p-async-na" } : {}) }).prototype_revision).toBe(mode === "plan" ? "proto-v2" : "proto-v3");
    }

    const draft = writeText(join(harness, "proto", "draft.html"), "<main>draft</main>\n");
    initVerification({ harnessRoot: harness, workflowId: "wf-proto-precheck", goal: "Cover states.", prototypeFile: draft, prototypeRevision: "proto-r1", cwd: harness });
    const drift = recordVerification({ harnessRoot: harness, workflowId: "wf-proto-precheck", cp: "proto-1", cpSha: "sha-p1", verdict: "prototype-drift", summary: "Missing error state.", counterexample: "Omitted.", cwd: harness });
    expect(drift.attempt).toMatchObject({ verdict: "prototype-drift", reusable_l4_scope: null });
    expect(drift.memo).toMatchObject({ verdict: "prototype-drift", status: "open" });
    expect(readFileSync(drift.digest_path, "utf8")).toContain("prototype-drift");
    const diskStatus = inspectVerification({ harnessRoot: harness, workflowId: "wf-proto-precheck" });
    expect(diskStatus.open_memos).toEqual([drift.memo!.memo_id]);
    const diskManifest = JSON.parse(readFileSync(diskStatus.manifest_path, "utf8")) as { memos: unknown[] };
    diskManifest.memos = [];
    writeText(diskStatus.manifest_path, JSON.stringify(diskManifest, null, 2));
    const fixed = recordVerification({ harnessRoot: harness, workflowId: "wf-proto-precheck", cp: "proto-1", cpSha: "sha-p2", verdict: "on-track", summary: "Added.", cwd: harness });
    expect(resolveSteeringMemo({ harnessRoot: harness, workflowId: "wf-proto-precheck", memoId: drift.memo!.memo_id, disposition: "fixed-and-reverified" }).memo).toMatchObject({ verdict: "prototype-drift", status: "resolved", recovery_attempt_id: fixed.attempt.attempt_id });
  });

  test("isolates multiple plans sharing an iteration workflowId across verbs and reclaims stale lock", () => {
    const harness = makeTempDir("p0-2-multi-plan");
    const planAPath = writeText(join(harness, "plans", "plan-a.md"), syncPlanMarkdown("plan-a"));
    const planBPath = writeText(join(harness, "plans", "plan-b.md"), syncPlanMarkdown("plan-b"));
    const initA = initVerification({ harnessRoot: harness, workflowId: "iter-1", planId: "plan-a", planFilePath: planAPath });
    const initB = initVerification({ harnessRoot: harness, workflowId: "iter-1", planId: "plan-b", planFilePath: planBPath });
    expect(initA.evidence_root).toBe(join(harness, "evidence", "iter-1", "plan-a"));
    expect(initB.evidence_root).toBe(join(harness, "evidence", "iter-1", "plan-b"));
    expect(initVerification({ harnessRoot: harness, workflowId: "iter-single", planId: "iter-single", goal: "Same id" }).evidence_root).toBe(join(harness, "evidence", "iter-single"));

    const pktA = buildVerificationPacket({ harnessRoot: harness, workflowId: "iter-1", planId: "plan-a", cp: "CP1", observationText: "plan a obs" });
    const pktB = buildVerificationPacket({ harnessRoot: harness, workflowId: "iter-1", planId: "plan-b", cp: "CP1", observationText: "plan b obs" });
    expect(pktA.packet_path).toContain(join("iter-1", "plan-a", "packets"));
    expect(pktB.packet_path).toContain(join("iter-1", "plan-b", "packets"));

    const driftA = recordVerification({ harnessRoot: harness, workflowId: "iter-1", planId: "plan-a", cp: "CP1", cpSha: "sha-a", verdict: "impl-drift", packetPath: pktA.packet_path, counterexample: "Plan A drift" });
    recordVerification({ harnessRoot: harness, workflowId: "iter-1", planId: "plan-b", cp: "CP1", cpSha: "sha-b1", verdict: "on-track", packetPath: pktB.packet_path });
    recordVerification({ harnessRoot: harness, workflowId: "iter-1", planId: "plan-b", cp: "CP2", cpSha: "sha-b2", verdict: "on-track" });

    expect(evaluateVerificationGate({ harnessRoot: harness, workflowId: "iter-1", planId: "plan-a", planFilePath: planAPath })).toMatchObject({ ok: false, open_memos: [driftA.memo!.memo_id] });
    expect(evaluateVerificationGate({ harnessRoot: harness, workflowId: "iter-1", planId: "plan-b", planFilePath: planBPath })).toMatchObject({ ok: true, open_memos: [] });
    const statusA = inspectVerification({ harnessRoot: harness, workflowId: "iter-1", planId: "plan-a" });
    expect(statusA.open_memos).toEqual([driftA.memo!.memo_id]);
    expect(statusA.next.some((cmd) => cmd.includes("--plan") && cmd.includes("plan-a"))).toBe(true);
    expect(inspectVerification({ harnessRoot: harness, workflowId: "iter-1", planId: "plan-b" })).toMatchObject({ open_memos: [], attempts_count: 2 });

    const staleLockPath = writeText(join(initB.evidence_root, ".manifest.lock"), "not-a-pid\n");
    const oldTime = new Date(Date.now() - 60_000);
    utimesSync(staleLockPath, oldTime, oldTime);
    expect(recordVerification({ harnessRoot: harness, workflowId: "iter-1", planId: "plan-b", cp: "CP2", cpSha: "sha-b3", verdict: "on-track" }).attempt.verdict).toBe("on-track");
    expect(existsSync(staleLockPath)).toBe(false);
  });

  test("recordVerification inspects observation files for contamination, trims blank packetPath, and confines packetPath to packetsDir", () => {
    const harness = makeTempDir("p0-3-record-hygiene");
    const cleanBase = writeText(join(harness, "obs", "base.txt"), "exit=0\n");
    const cleanCp = writeText(join(harness, "obs", "cp.txt"), "exit=0\n");
    const rawSource = writeText(join(harness, "src", "leak.ts"), "export const secret = 1;\n");
    const rawDiff = writeText(join(harness, "obs", "log.txt"), "diff --git a/x b/x\n");

    for (const [baseObservationPath, cpObservationPath] of [[rawSource, cleanCp], [cleanBase, rawDiff]] as const) {
      expectVerificationError(() => recordVerification({ harnessRoot: harness, workflowId: "wf-rec-hygiene", cp: "CP1", verdict: "on-track", baseObservationPath, cpObservationPath, cwd: harness }), "verify.packet-contaminated");
    }
    expect(existsSync(join(harness, "evidence", "wf-rec-hygiene"))).toBe(false);

    for (const [cp, packetPath] of [["CP1", ""], ["CP2", "   "]] as const) {
      expect(recordVerification({ harnessRoot: harness, workflowId: "wf-rec-hygiene", cp, verdict: "on-track", packetPath, cwd: harness }).attempt.packet_path).toBeNull();
    }

    const outsidePacket = writeText(join(harness, "outside-packet.md"), "# Fake packet\n");
    expectVerificationError(() => recordVerification({ harnessRoot: harness, workflowId: "wf-rec-hygiene", cp: "CP3", verdict: "on-track", packetPath: outsidePacket, cwd: harness }), "verify.invalid-input");
    const packetsDir = join(harness, "evidence", "wf-rec-hygiene", "packets");
    mkdirSync(packetsDir, { recursive: true });
    const symlinkPacket = join(packetsDir, "escape.md");
    symlinkSync(outsidePacket, symlinkPacket);
    expectVerificationError(() => recordVerification({ harnessRoot: harness, workflowId: "wf-rec-hygiene", cp: "CP3", verdict: "on-track", packetPath: symlinkPacket, cwd: harness }), "verify.invalid-input");

    const pkt = buildVerificationPacket({ harnessRoot: harness, workflowId: "wf-rec-hygiene", cp: "CP3", observationText: "clean" });
    expect(recordVerification({ harnessRoot: harness, workflowId: "wf-rec-hygiene", cp: "CP3", verdict: "on-track", packetPath: pkt.packet_path, cwd: harness }).attempt.packet_path).toBe(realpathSync(pkt.packet_path));
  });

  test("recordVerification keeps prior observation behavior without packet-only verdict guards or test-output advisory", () => {
    const harness = makeTempDir("record-prior-observation");
    const docBase = writeText(join(harness, "obs", "doc-base.txt"), "Reviewed documentation layout notes.\n");
    const verdictLikeCp = writeText(join(harness, "obs", "verdict-like.txt"), "Verdict: on-track\n**Verdict**: Approve\nscore: 5/5\n");
    const recorded = recordVerification({
      harnessRoot: harness,
      workflowId: "wf-rec-prior-observation",
      cp: "CP1",
      verdict: "on-track",
      baseObservationPath: docBase,
      cpObservationPath: verdictLikeCp,
      cwd: harness,
    });
    expect(recorded.attempt).toMatchObject({ cp: "CP1", verdict: "on-track" });
    expect(recorded.attempt.cp_observation_path).not.toBeNull();
    expect(recorded.warnings.some((warning) => warning.includes("Observation contains no test output"))).toBe(false);

    const qcVerdictObs = writeText(join(harness, "obs", "qc-verdict.txt"), "QC Verdict: Approve\n");
    const qcRecorded = recordVerification({
      harnessRoot: harness,
      workflowId: "wf-rec-prior-observation",
      cp: "CP2",
      verdict: "on-track",
      baseObservationPath: docBase,
      cpObservationPath: qcVerdictObs,
      cwd: harness,
    });
    expect(qcRecorded.attempt).toMatchObject({ cp: "CP2", verdict: "on-track" });
    expect(qcRecorded.warnings.some((warning) => warning.includes('borderline marker "QC Verdict:"'))).toBe(true);
    expect(qcRecorded.warnings.some((warning) => warning.includes("Observation contains no test output"))).toBe(false);
  });

  test("root-level unscoped memos, recovery --plan hints, inspect basename alignment, and reserved planIds (QC-2 F-001..F-006)", () => {
    const harness = makeTempDir("qc2-regressions");
    const planAPath = writeText(join(harness, "plans", "plan-a.md"), syncPlanMarkdown("plan-a"));
    const unscoped = recordVerification({ harnessRoot: harness, workflowId: "iter-1", cp: "CP1", cpSha: "sha-root", verdict: "impl-drift", counterexample: "Omitted planId drift", cwd: harness });
    expect(evaluateVerificationGate({ harnessRoot: harness, workflowId: "iter-1", planId: "plan-a", planFilePath: planAPath })).toMatchObject({ ok: false, open_memos: [unscoped.memo!.memo_id] });

    writeText(join(harness, "evidence", "iter-disk", "steering", "memo-777.md"), "---\nmemo_id: memo-777\nstatus: open\n---\n\n# Disk root memo\n");
    expect(evaluateVerificationGate({ harnessRoot: harness, workflowId: "iter-disk", planId: "plan-a" })).toMatchObject({ ok: false, open_memos: ["memo-777"] });

    writeManifest(harness, "iter-other", legacyManifest("iter-other", {
      plan_id: "other-plan",
      prototype_file: null,
      goal_contract: null,
      memos: [{ memo_id: "memo-other", status: "open", cp: "CP1", cp_sha: "sha-other", attempt_id: "att-001", verdict: "impl-drift", memo_path: join(harness, "evidence", "iter-other", "steering", "memo-other.md"), counterexample: "Other", disposition: null, recovery_cp_sha: null, recovery_attempt_id: null, recovery_note: null, created_at: new Date().toISOString(), resolved_at: null }],
    }));
    expect(evaluateVerificationGate({ harnessRoot: harness, workflowId: "iter-other", planId: "plan-a" })).toMatchObject({ ok: true, open_memos: [] });

    const distinct = recordVerification({ harnessRoot: harness, workflowId: "iter-hint", planId: "plan-x", cp: "CP1", cpSha: "sha-x", verdict: "impl-drift", counterexample: "Needs --plan", cwd: harness });
    expect(readFileSync(distinct.memo!.memo_path, "utf8")).toContain("mstar verify resolve-memo --workflow <workflow-id> --plan plan-x --memo <memo-id>");
    const same = recordVerification({ harnessRoot: harness, workflowId: "wf-same", planId: "wf-same", cp: "CP1", cpSha: "sha-s", verdict: "impl-drift", counterexample: "No --plan", cwd: harness });
    const sameContent = readFileSync(same.memo!.memo_path, "utf8");
    expect(sameContent).toContain("mstar verify resolve-memo --workflow <workflow-id> --memo <memo-id>");
    expect(sameContent).not.toContain("--plan wf-same");

    const noIdPlanPath = writeText(join(harness, "plans", "fallback-name.md"), planDoc({ verification_surface: "logic", verification_cadence: "sync-checkpoint" }, "## Verification Checkpoints\n- CP1: Check"));
    const initFallback = initVerification({ harnessRoot: harness, workflowId: "wf-fb", planFilePath: noIdPlanPath });
    expect(inspectVerification({ harnessRoot: harness, workflowId: "wf-fb", planFilePath: noIdPlanPath })).toMatchObject({ exists: true, evidence_root: initFallback.evidence_root });

    const rootPlanPath = writeText(join(harness, "plans", "root-plan.md"), syncPlanMarkdown("root-plan"));
    const rootManifestPath = writeManifest(harness, "wf-root-only", legacyManifest("wf-root-only", {
      plan_id: "root-plan",
      plan_path: rootPlanPath,
      verification_surface: "logic",
      verification_cadence: "sync-checkpoint",
      goal_contract_revision: "1",
      prototype_file: null,
      goal_contract: null,
      base_sha: "sha-base",
      declared_checkpoints: ["CP1"],
      attempts: [{ attempt_id: "att-001", cp: "CP1", cp_sha: "sha-1", verdict: "on-track", packet_path: null, report_path: null, summary: null, base_observation_path: null, cp_observation_path: null, counterexample: null, gap: null, reusable_l4_scope: "CP1", recorded_at: new Date().toISOString() }],
    }));
    expect(inspectVerification({ harnessRoot: harness, workflowId: "wf-root-only" }).gate).toMatchObject({ manifest_path: rootManifestPath, attempts_count: 1, ok: true, missing_checkpoints: [] });

    for (const reserved of ["packets", "steering"]) {
      expectVerificationError(() => initVerification({ harnessRoot: harness, workflowId: "iter-res", planId: reserved, goal: "Bad" }), "verify.invalid-input");
    }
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
    mkdirSync(join(harness, "evidence", "wf-sdd"), { recursive: true });
    symlinkSync(sddObs, linkToSddObs);
    symlinkSync(sddReport, linkToSddReport);

    for (const badPath of [sddObs, sddDir, linkToSddObs]) {
      expectContainsAll(expectVerificationError(() => buildVerificationPacket({ harnessRoot: harness, workflowId: "wf-sdd", cp: "CP1", observationPath: badPath }), "verify.invalid-input").message, [join(harness, "evidence", "wf-sdd"), "{base,cp-<k>}/<attempt>/"]);
      expect(expectVerificationError(() => buildVerificationPacket({ harnessRoot: harness, workflowId: "wf-sdd", planId: "plan-a", cp: "CP1", baseObservationPath: badPath, cpObservationPath: cleanObs }), "verify.invalid-input").message).toContain(join(harness, "evidence", "wf-sdd", "plan-a"));
      expect(expectVerificationError(() => recordVerification({ harnessRoot: harness, workflowId: "wf-sdd", cp: "CP1", verdict: "on-track", cpObservationPath: badPath }), "verify.invalid-input").message).toContain("{base,cp-<k>}/<attempt>/");
    }
    for (const badReport of [sddReport, sddDir, linkToSddReport]) {
      expect(expectVerificationError(() => recordVerification({ harnessRoot: harness, workflowId: "wf-sdd", cp: "CP1", verdict: "on-track", reportPath: badReport }), "verify.invalid-input").message).toContain(join(harness, "evidence", "wf-sdd"));
    }
    expect(existsSync(join(harness, "evidence", "wf-sdd", "manifest.json"))).toBe(false);
    expect(existsSync(buildVerificationPacket({ harnessRoot: harness, workflowId: "wf-sdd-sibling", cp: "CP1", observationPath: siblingObs }).packet_path)).toBe(true);

    const contaminated = writeText(join(harness, "evidence", "wf-sdd-sibling", "bad.diff"), "diff --git a/x b/x\n");
    expectVerificationError(() => buildVerificationPacket({ harnessRoot: harness, workflowId: "wf-sdd-sibling", cp: "CP2", observationPath: contaminated }), "verify.packet-contaminated");
  });

  test("base_status and base_reason validate cleanly, persist across verbs, and normalize historical manifests without mutation (AC-2)", () => {
    const harness = makeTempDir("base-status");
    expect(BASE_STATUSES).toEqual(["captured", "feature-absent", "not-applicable"]);
    expectVerificationError(() => initVerification({ harnessRoot: harness, workflowId: "wf-base-bad", baseStatus: "unknown" as BaseStatus }), "verify.invalid-input");
    for (const badReason of [undefined, "", "   "]) {
      const err = expectVerificationError(() => initVerification({ harnessRoot: harness, workflowId: "wf-base-bad", baseStatus: "feature-absent", ...(badReason === undefined ? {} : { baseReason: badReason }) }), "verify.invalid-input");
      expect(err.message).toContain('--base-reason "<proof>"');
    }

    const legacyPath = writeManifest(harness, "wf-legacy-base", legacyManifest("wf-legacy-base"));
    const legacyStatus = inspectVerification({ harnessRoot: harness, workflowId: "wf-legacy-base" });
    expect(legacyStatus).toMatchObject({ base_status: null, base_reason: null });
    expect(legacyStatus.manifest).toMatchObject({ base_status: null, base_reason: null });
    const rawOnDisk = JSON.parse(readFileSync(legacyPath, "utf8")) as Record<string, unknown>;
    expect("base_status" in rawOnDisk).toBe(false);
    expect("base_reason" in rawOnDisk).toBe(false);

    const baseObs = writeText(join(harness, "evidence", "wf-auto-cap", "base", "att-001", "obs.txt"), "base ok\n");
    const cpObs = writeText(join(harness, "evidence", "wf-auto-cap", "cp-1", "att-001", "obs.txt"), "cp ok\n");
    initVerification({ harnessRoot: harness, workflowId: "wf-auto-cap", goal: "Check auto capture." });
    buildVerificationPacket({ harnessRoot: harness, workflowId: "wf-auto-cap", cp: "CP1", baseObservationPath: baseObs, cpObservationPath: cpObs });
    expect(inspectVerification({ harnessRoot: harness, workflowId: "wf-auto-cap" }).base_status).toBe("captured");

    initVerification({ harnessRoot: harness, workflowId: "wf-keep-absent", goal: "Greenfield.", baseStatus: "feature-absent", baseReason: "Absent at base" });
    recordVerification({ harnessRoot: harness, workflowId: "wf-keep-absent", cp: "CP1", verdict: "on-track", baseObservationPath: baseObs, cpObservationPath: cpObs });
    expect(inspectVerification({ harnessRoot: harness, workflowId: "wf-keep-absent" })).toMatchObject({ base_status: "feature-absent", base_reason: "Absent at base" });
  });

  test("verify.base-missing hard gate covers visual sync/async and behavioral async-sidecar without altering Passive gate (AC-2)", () => {
    const harness = makeTempDir("base-missing-gate");
    const visualSyncPlan = writeText(join(harness, "plans", "p-visual-sync.md"), syncPlanMarkdown("p-visual-sync", "visual"));
    const visualAsyncPlan = writeText(join(harness, "plans", "p-visual-async.md"), asyncPlanMarkdown("p-visual-async", "visual"));
    const behavioralAsyncPlan = writeText(join(harness, "plans", "p-beh-async.md"), asyncPlanMarkdown("p-beh-async", "behavioral"));
    const obsPath = writeText(join(harness, "evidence", "obs-only.txt"), "lone capture\n");
    const baseObs = writeText(join(harness, "evidence", "base-obs.txt"), "base capture\n");
    const cpObs = writeText(join(harness, "evidence", "cp-obs.txt"), "cp capture\n");

    for (const [wfId, planId, planPath] of [
      ["wf-vs", "p-visual-sync", visualSyncPlan],
      ["wf-va", "p-visual-async", visualAsyncPlan],
      ["wf-ba", "p-beh-async", behavioralAsyncPlan],
    ] as const) {
      initVerification({ harnessRoot: harness, workflowId: wfId, planId, planFilePath: planPath });
      const err = expectVerificationError(() => buildVerificationPacket({ harnessRoot: harness, workflowId: wfId, planId, cp: "CP1", observationPath: obsPath }), "verify.base-missing");
      expectContainsAll(err.message, ["--base-observation <abs-path> --cp-observation <abs-path>", '--base-status feature-absent --base-reason "<proof>"']);
      expectVerificationError(() => buildVerificationPacket({ harnessRoot: harness, workflowId: wfId, planId, cp: "CP1", observationText: "lone text" }), "verify.base-missing");
      expectVerificationError(() => buildVerificationPacket({ harnessRoot: harness, workflowId: wfId, planId, cp: "CP1", observationPath: obsPath, baseStatus: "not-applicable", baseReason: "Nope" }), "verify.base-missing");
      expect(readdirSync(join(harness, "evidence", wfId, planId, "packets"))).toEqual([]);
    }

    writePng(join(harness, "evidence", "wf-vs", "p-visual-sync", "cp-1", "att-001", "captures", "cp.png"));
    writePng(join(harness, "evidence", "wf-vs", "p-visual-sync", "cp-2", "att-002", "captures", "cp.png"));
    writePng(join(harness, "evidence", "wf-va", "p-visual-async", "base", "att-001", "captures", "base.png"));
    writePng(join(harness, "evidence", "wf-va", "p-visual-async", "cp-1", "att-001", "captures", "cp.png"));
    const absentPkt = buildVerificationPacket({ harnessRoot: harness, workflowId: "wf-vs", planId: "p-visual-sync", cp: "CP1", observationPath: obsPath, baseStatus: "feature-absent", baseReason: "New visual route absent at base SHA" });
    expectContainsAll(readFileSync(absentPkt.packet_path, "utf8"), ["- base_status: feature-absent", "- base_reason: New visual route absent at base SHA"]);
    const vsStatus = inspectVerification({ harnessRoot: harness, workflowId: "wf-vs", planId: "p-visual-sync" });
    expect(vsStatus).toMatchObject({ base_status: "feature-absent", base_reason: "New visual route absent at base SHA" });
    expect(vsStatus.warnings.some((w) => w.includes("feature-absent baseline"))).toBe(false);
    expect(existsSync(buildVerificationPacket({ harnessRoot: harness, workflowId: "wf-vs", planId: "p-visual-sync", cp: "CP2", observationText: "Inherits feature-absent" }).packet_path)).toBe(true);
    expect(existsSync(buildVerificationPacket({ harnessRoot: harness, workflowId: "wf-va", planId: "p-visual-async", cp: "CP1", baseObservationPath: baseObs, cpObservationPath: cpObs }).packet_path)).toBe(true);

    const dotDotObs = writeText(join(harness, "sdd", "..obs.txt"), "clean\n");
    expectVerificationError(() => buildVerificationPacket({ harnessRoot: harness, workflowId: "wf-vs", planId: "p-visual-sync", cp: "CP9", observationPath: dotDotObs, baseStatus: "feature-absent", baseReason: "Boundary" }), "verify.invalid-input");

    writeText(join(harness, "plans", "p-lazy-visual.md"), readFileSync(visualSyncPlan, "utf8"));
    expectVerificationError(() => buildVerificationPacket({ harnessRoot: harness, workflowId: "wf-lazy-vis", planId: "p-lazy-visual", cp: "CP1", observationPath: obsPath }), "verify.base-missing");
    expect(existsSync(join(harness, "evidence", "wf-lazy-vis", "p-lazy-visual", "manifest.json"))).toBe(false);

    writeText(join(harness, "plans", "p-lazy-final.md"), planDoc({ plan_id: "p-lazy-final", verification_surface: "behavioral", verification_cadence: "final", goal_contract_revision: "r1" }, "## Goal Contract\nFinal cadence."));
    expect(buildVerificationPacket({ harnessRoot: harness, workflowId: "wf-lazy-final", planId: "p-lazy-final", cp: "CP1", observationPath: obsPath }).warnings).toContain("Plan declares verification_cadence: final; initialized ad-hoc verification workspace.");

    writeText(join(harness, "plans", "p-lazy-empty-cp.md"), planDoc({ plan_id: "p-lazy-empty-cp", verification_surface: "behavioral", verification_cadence: "sync-checkpoint", goal_contract_revision: "r1" }, "## Goal Contract\nEmpty CP."));
    expect(buildVerificationPacket({ harnessRoot: harness, workflowId: "wf-lazy-empty-cp", planId: "p-lazy-empty-cp", cp: "CP1", observationPath: obsPath }).warnings).toContain("sync-checkpoint plan has no CP<N> records under ## Verification Checkpoints; initialized workspace with empty checkpoint list.");

    initVerification({ harnessRoot: harness, workflowId: "wf-passive-visual", planId: "p-visual-sync", planFilePath: visualSyncPlan });
    recordVerification({ harnessRoot: harness, workflowId: "wf-passive-visual", planId: "p-visual-sync", cp: "CP1", cpSha: "sha-1", verdict: "on-track" });
    recordVerification({ harnessRoot: harness, workflowId: "wf-passive-visual", planId: "p-visual-sync", cp: "CP2", cpSha: "sha-2", verdict: "on-track" });
    expect(evaluateVerificationGate({ harnessRoot: harness, workflowId: "wf-passive-visual", planId: "p-visual-sync", planFilePath: visualSyncPlan })).toMatchObject({ ok: true, open_memos: [] });
  });

  test("diff-index.md generates for both sync-checkpoint and async-sidecar and digest/status surface pairing counts (AC-3)", () => {
    const harness = makeTempDir("diff-index-both");
    const visualSyncPlan = writeText(join(harness, "plans", "p-vs.md"), syncPlanMarkdown("p-vs", "visual"));
    const visualAsyncPlan = writeText(join(harness, "plans", "p-va.md"), asyncPlanMarkdown("p-va", "visual"));
    const baseObs = writeText(join(harness, "evidence", "base.txt"), "base\n");
    const cpObs = writeText(join(harness, "evidence", "cp.txt"), "cp\n");

    initVerification({ harnessRoot: harness, workflowId: "wf-sync-diff", planId: "p-vs", planFilePath: visualSyncPlan });
    const pre = inspectVerification({ harnessRoot: harness, workflowId: "wf-sync-diff", planId: "p-vs" });
    expect(pre).toMatchObject({ base_status: null, paired_attempts_count: 0 });
    expect(pre.warnings.some((w) => w.includes("feature-absent baseline"))).toBe(true);

    const syncRec = recordVerification({ harnessRoot: harness, workflowId: "wf-sync-diff", planId: "p-vs", cp: "CP1", cpSha: "sha-sync-1", verdict: "on-track", baseObservationPath: baseObs, cpObservationPath: cpObs });
    expect(readFileSync(syncRec.diff_index_path!, "utf8")).toContain("sha-sync-1");
    recordVerification({ harnessRoot: harness, workflowId: "wf-sync-diff", planId: "p-vs", cp: "CP2", cpSha: "sha-sync-2", verdict: "on-track" });

    const syncStatus = inspectVerification({ harnessRoot: harness, workflowId: "wf-sync-diff", planId: "p-vs" });
    expect(syncStatus).toMatchObject({ base_status: "captured", paired_attempts_count: 1, diff_index_path: syncRec.diff_index_path });
    expect(syncStatus.warnings.some((w) => w.includes("feature-absent baseline"))).toBe(false);
    expectContainsAll(readFileSync(syncStatus.digest_path, "utf8"), ["- base_status: captured", "- base_reason: N/A", "- paired_captures: 1 / 2"]);

    initVerification({ harnessRoot: harness, workflowId: "wf-async-diff", planId: "p-va", planFilePath: visualAsyncPlan });
    const asyncRec = recordVerification({ harnessRoot: harness, workflowId: "wf-async-diff", planId: "p-va", cp: "CP1", cpSha: "sha-async-1", verdict: "on-track", baseObservationPath: baseObs, cpObservationPath: cpObs });
    expect(readFileSync(asyncRec.diff_index_path!, "utf8")).toContain("sha-async-1");
  });

  test("localizes digest, diff-index, steering memo, escalation card, message, and resolution block for zh while keeping ASCII keys and ## Finding", () => {
    const harness = makeTempDir("lang-zh-explicit");
    const emptyHome = makeTempDir("lang-empty-home");
    const planPath = writeText(join(harness, "plans", "p-zh.md"), syncPlanMarkdown());
    const baseObs = writeText(join(harness, "evidence", "base.txt"), "base\n");
    const cpObs = writeText(join(harness, "evidence", "cp.txt"), "cp\n");

    const initZh = initVerification({ harnessRoot: harness, workflowId: "wf-zh", planId: "p-zh", planFilePath: planPath, lang: "zh", userHome: emptyHome, env: {} });
    expectContainsAll(readFileSync(initZh.digest_path, "utf8"), [
      "# 验证摘要：wf-zh",
      "- plan_id: p-zh",
      "- verification_cadence: sync-checkpoint",
      "## 验证尝试",
      "| 尝试 ID | 检查点 | CP SHA | 判定 | 盲包 | 报告 | 摘要 | 反例 / 缺口 | L4 范围 | 可证伪证据 | 记录时间 |",
      "暂无记录",
      "## 纠偏备忘录",
      "暂无备忘录",
    ]);

    const drift = recordVerification({ harnessRoot: harness, workflowId: "wf-zh", planId: "p-zh", cp: "CP1", cpSha: "sha-drift-1", verdict: "impl-drift", baseObservationPath: baseObs, cpObservationPath: cpObs, lang: "zh", userHome: emptyHome, env: {} });
    expectContainsAll(drift.message ?? "", ["[纠偏备忘录]", "检查点: CP1 @ sha-drift-1", "判定: impl-drift", "详见报告"]);
    expectContainsAll(readFileSync(drift.digest_path, "utf8"), ["# 验证摘要：wf-zh", "| att-001 | CP1 | sha-drift-1 | impl-drift |", "| memo-001 | open | CP1 | sha-drift-1 | att-001 | impl-drift |"]);
    expectContainsAll(readFileSync(drift.diff_index_path!, "utf8"), ["# 验证差异索引：wf-zh", "- plan_id: p-zh", "- base_sha:", "| 尝试 ID | 检查点 | CP SHA | 判定 | 基线观测 | 检查点观测 | 盲包 | 报告 |"]);

    const memoContent = readFileSync(drift.memo!.memo_path, "utf8");
    expectContainsAll(memoContent, [
      "memo_id: memo-001",
      "status: open",
      "verdict: impl-drift",
      "# 纠偏备忘录 memo-001",
      "- workflow_id: wf-zh",
      "- plan_id: p-zh",
      "未提供反例详情。",
      "## 证据指针",
      "- report_path: N/A",
      "## 恢复操作",
      "mstar verify resolve-memo --workflow <workflow-id> --plan p-zh --memo <memo-id> --disposition fixed-and-reverified",
    ]);
    const findingMatch = /^##\s+Finding\s*$/m.exec(memoContent);
    expect(findingMatch).not.toBeNull();
    expect(memoContent.slice(findingMatch!.index + findingMatch![0].length).trim()).toContain("未提供反例详情。");

    const escalation = recordVerification({ harnessRoot: harness, workflowId: "wf-zh", planId: "p-zh", cp: "CP2", cpSha: "sha-break-1", verdict: "goal-or-assumption-break", counterexample: "Contract broken", lang: "zh", userHome: emptyHome, env: {} });
    expect(escalation.message).toContain("[升级卡片]");
    const escalationMemo = readFileSync(escalation.memo!.memo_path, "utf8");
    expectContainsAll(escalationMemo, ["# 升级卡片 memo-002", "Contract broken"]);
    expect(escalationMemo).toMatch(/^##\s+Finding\s*$/m);

    const recovery = recordVerification({ harnessRoot: harness, workflowId: "wf-zh", planId: "p-zh", cp: "CP1", cpSha: "sha-fix-1", verdict: "on-track", lang: "zh", userHome: emptyHome, env: {} });
    const resolved = resolveSteeringMemo({ harnessRoot: harness, workflowId: "wf-zh", planId: "p-zh", memoId: "memo-001", disposition: "fixed-and-reverified", recoveryAttemptId: recovery.attempt.attempt_id, lang: "zh", userHome: emptyHome, env: {} });
    expect(resolved.replayed).toBe(false);
    const resolvedMemo = readFileSync(resolved.memo.memo_path, "utf8");
    expectContainsAll(resolvedMemo, ["status: resolved", "disposition: fixed-and-reverified", "## 处置结果", `- recovery_attempt_id: ${recovery.attempt.attempt_id}`, "- recovery_cp_sha: sha-fix-1"]);
    expect(resolvedMemo).toMatch(/^##\s+Finding\s*$/m);

    const diskOnlyHarness = makeTempDir("lang-zh-disk-only");
    writeText(join(diskOnlyHarness, "evidence", "wf-disk", "steering", "memo-001.md"), resolvedMemo);
    expect(resolveSteeringMemo({ harnessRoot: diskOnlyHarness, workflowId: "wf-disk", memoId: "memo-001", disposition: "fixed-and-reverified", recoveryAttemptId: recovery.attempt.attempt_id, lang: "zh", userHome: emptyHome, env: {} })).toMatchObject({
      replayed: true,
      memo: { recovery_cp_sha: "sha-fix-1" },
    });
  });

  test("resolves verification template language from isolated userHome config.ini and env while defaulting to English", () => {
    const harness = makeTempDir("lang-layers");
    const zhHome = makeTempDir("lang-zh-home");
    const enHome = makeTempDir("lang-en-home");
    const emptyHome = makeTempDir("lang-empty-auto");
    writeText(join(zhHome, ".mstar", "config.ini"), "[language]\nprocess=zh\n");
    writeText(join(enHome, ".mstar", "config.ini"), "[language]\nprocess=en\n");

    const cases: Array<[string, string, Record<string, string>, "zh" | "en" | undefined, string]> = [
      ["wf-home-zh", zhHome, {}, undefined, "# 验证摘要：wf-home-zh"],
      ["wf-env-zh", enHome, { MSTAR_PROCESS_LANG: "zh" }, undefined, "# 验证摘要：wf-env-zh"],
      ["wf-explicit-en", zhHome, { MSTAR_PROCESS_LANG: "zh" }, "en", "# Verification Digest: wf-explicit-en"],
      ["wf-default-auto", emptyHome, {}, undefined, "# Verification Digest: wf-default-auto"],
    ];
    for (const [workflowId, userHome, env, lang, heading] of cases) {
      const res = initVerification({ harnessRoot: harness, workflowId, userHome, env, ...(lang ? { lang } : {}) });
      expect(readFileSync(res.digest_path, "utf8")).toContain(heading);
    }
  });

  test("inspectVerification omits --reason when post-failure recovery exists and supplies executable --reason hint otherwise", () => {
    const harness = makeTempDir("open-memo-hints");
    const planPath = writeText(join(harness, "plans", "p-sync.md"), syncPlanMarkdown());
    initVerification({ harnessRoot: harness, workflowId: "wf-open-recovery", planId: "p-sync", planFilePath: planPath });
    const drift = recordVerification({ harnessRoot: harness, workflowId: "wf-open-recovery", planId: "p-sync", cp: "CP1", cpSha: "sha-drift", verdict: "impl-drift", counterexample: "regression" });

    const beforeRecovery = inspectVerification({ harnessRoot: harness, workflowId: "wf-open-recovery", planId: "p-sync" });
    const norecCmd = beforeRecovery.next.find((cmd) => cmd.includes("resolve-memo"))!;
    const reasonIdx = norecCmd.indexOf("--reason");
    expect(reasonIdx).toBeGreaterThan(-1);
    expect(norecCmd[reasonIdx + 1]!.trim().length).toBeGreaterThan(0);

    const diskHarness = makeTempDir("open-memo-disk");
    const diskMemoPath = writeText(join(diskHarness, "evidence", "wf-disk-open", "steering", "memo-001.md"), "---\nmemo_id: memo-001\nstatus: open\n---\n\n# Hand memo\n");
    const diskCmd = inspectVerification({ harnessRoot: diskHarness, workflowId: "wf-disk-open" }).next.find((cmd) => cmd.includes("resolve-memo"))!;
    const diskReasonIdx = diskCmd.indexOf("--reason");
    expect(diskReasonIdx).toBeGreaterThan(-1);
    expect(resolveSteeringMemo({ harnessRoot: diskHarness, workflowId: diskCmd[diskCmd.indexOf("--workflow") + 1]!, memoId: diskCmd[diskCmd.indexOf("--memo") + 1]!, disposition: "fixed-and-reverified", reason: "Fixed and verified in follow-up" }).memo.status).toBe("resolved");
    expect(readFileSync(diskMemoPath, "utf8")).toContain("status: resolved");

    const resolvedFromHint = resolveSteeringMemo({ harnessRoot: harness, workflowId: norecCmd[norecCmd.indexOf("--workflow") + 1]!, planId: norecCmd[norecCmd.indexOf("--plan") + 1]!, memoId: norecCmd[norecCmd.indexOf("--memo") + 1]!, disposition: "fixed-and-reverified", reason: "Fixed and verified in follow-up" });
    expect(resolvedFromHint.memo).toMatchObject({ status: "resolved", memo_id: drift.memo!.memo_id, recovery_note: "Fixed and verified in follow-up" });

    initVerification({ harnessRoot: harness, workflowId: "wf-with-rec", planId: "p-sync", planFilePath: planPath });
    recordVerification({ harnessRoot: harness, workflowId: "wf-with-rec", planId: "p-sync", cp: "CP1", cpSha: "sha-drift", verdict: "impl-drift", counterexample: "regression" });
    recordVerification({ harnessRoot: harness, workflowId: "wf-with-rec", planId: "p-sync", cp: "CP1", cpSha: "sha-fix", verdict: "on-track" });
    const withRecCmd = inspectVerification({ harnessRoot: harness, workflowId: "wf-with-rec", planId: "p-sync" }).next.find((cmd) => cmd.includes("resolve-memo"))!;
    expect(withRecCmd).not.toContain("--reason");
    expect(withRecCmd[withRecCmd.indexOf("--disposition") + 1]).toBe("fixed-and-reverified");
  });
});

describe("tamper-lock verification tests helpers", () => {
  test("lockVerificationTests writes valid schema, merges/deduplicates, preserves unlocked_records, and preserves trailing slashes", () => {
    const repo = realpathSync(makeTempDir("lock-repo"));
    const harness = join(repo, ".mstar");
    const testFile = writeText(join(repo, "tests", "contract", "orders.test.ts"), "export {};\n");
    mkdirSync(join(repo, "tests", "acceptance"), { recursive: true });
    expect(LOCKED_PATHS_MANIFEST_REL).toBe(".mstar/locked-paths.json");

    const first = lockVerificationTests({ harnessRoot: harness, paths: ["tests/contract/orders.test.ts", "tests/acceptance/", testFile], reason: "locked acceptance contract for plan P-001" });
    expect(first).toMatchObject({
      manifest_path: join(harness, "locked-paths.json"),
      repo_root: repo,
      added: ["tests/contract/orders.test.ts", "tests/acceptance/"],
      already_locked: [],
      manifest: { paths: ["tests/acceptance/", "tests/contract/orders.test.ts"], reason: "locked acceptance contract for plan P-001" },
    });

    const unlocked = unlockVerificationTests({ harnessRoot: harness, paths: ["tests/acceptance"], reason: "contract directory expanded", actor: "pm" });
    expect(unlocked).toMatchObject({ unlocked: ["tests/acceptance/"], not_locked: [] });
    expect(unlocked.manifest.paths).toEqual(["tests/contract/orders.test.ts"]);
    expect(unlocked.manifest.unlocked_records).toHaveLength(1);
    expect(unlocked.manifest.unlocked_records![0]).toMatchObject({ path: "tests/acceptance/", reason: "contract directory expanded", actor: "pm" });
    expect(Number.isNaN(Date.parse(unlocked.manifest.unlocked_records![0]!.timestamp))).toBe(false);

    const second = lockVerificationTests({ harnessRoot: harness, paths: ["tests/contract/orders.test.ts", "tests/contract/payments.test.ts"] });
    expect(second).toMatchObject({ added: ["tests/contract/payments.test.ts"], already_locked: ["tests/contract/orders.test.ts"] });
    expect(second.manifest).toMatchObject({ paths: ["tests/contract/orders.test.ts", "tests/contract/payments.test.ts"], reason: "locked acceptance contract for plan P-001", unlocked_records: unlocked.manifest.unlocked_records });
    expect(JSON.parse(readFileSync(second.manifest_path, "utf8"))).toEqual(second.manifest);
  });

  test("lockVerificationTests rejects empty lists, traversal, outside paths, repo root, and symlink escapes", () => {
    const repo = realpathSync(makeTempDir("lock-escape-repo"));
    const outside = realpathSync(makeTempDir("lock-escape-outside"));
    const harness = join(repo, ".mstar");
    const outsideFile = writeText(join(outside, "secret.test.ts"), "export {};\n");
    symlinkSync(outsideFile, join(repo, "escape-file.test.ts"));
    symlinkSync(outside, join(repo, "escape-dir"));
    symlinkSync("cycle-b", join(repo, "cycle-a"));
    symlinkSync("cycle-a", join(repo, "cycle-b"));

    for (const [h, paths] of [
      [harness, []],
      [harness, ["   "]],
      [harness, ["../outside.ts"]],
      [harness, ["src/../a.ts"]],
      [harness, [outsideFile]],
      [harness, ["."]],
      [harness, ["escape-file.test.ts"]],
      [harness, ["escape-dir/new.test.ts"]],
      [harness, ["cycle-a"]],
      [join(repo, "custom-state"), ["a.ts"]],
      [join(repo, ".MSTAR"), ["a.ts"]],
    ] as Array<[string, string[]]>) {
      expectVerificationError(() => lockVerificationTests({ harnessRoot: h, paths }), "verify.invalid-input");
    }
    expectVerificationError(() => unlockVerificationTests({ harnessRoot: join(repo, "custom-state"), all: true, reason: "bad dir" }), "verify.invalid-input");
    expect(existsSync(join(harness, "locked-paths.json"))).toBe(false);
  });

  test("unlockVerificationTests requires reason, supports --all, rejects absent/malformed manifest, and records not_locked", () => {
    const repo = realpathSync(makeTempDir("unlock-repo"));
    const harness = join(repo, ".mstar");
    expect(expectVerificationError(() => unlockVerificationTests({ harnessRoot: harness, paths: ["a.ts"], reason: "   " }), "verify.invalid-input").message).toContain('mstar verify unlock-tests --paths <path> --reason "<why>"');
    expectVerificationError(() => unlockVerificationTests({ harnessRoot: harness, reason: "missing target" }), "verify.invalid-input");
    expect(expectVerificationError(() => unlockVerificationTests({ harnessRoot: harness, paths: ["a.ts"], reason: "no manifest" }), "verify.invalid-input").message).toContain("No lock manifest exists");

    lockVerificationTests({ harnessRoot: harness, paths: ["tests/a.test.ts", "tests/b.test.ts"], reason: "plan P-001" });
    const partial = unlockVerificationTests({ harnessRoot: harness, paths: ["tests/a.test.ts", "tests/missing.test.ts"], reason: "revise G1", actor: "reviewer" });
    expect(partial).toMatchObject({ unlocked: ["tests/a.test.ts"], not_locked: ["tests/missing.test.ts"] });
    expect(partial.manifest.paths).toEqual(["tests/b.test.ts"]);
    expect(partial.manifest.unlocked_records).toHaveLength(1);

    const allRes = unlockVerificationTests({ harnessRoot: harness, all: true, reason: "plan P-001 complete", actor: "pm" });
    expect(allRes.unlocked).toEqual(["tests/b.test.ts"]);
    expect(allRes.manifest.paths).toEqual([]);
    expect(allRes.manifest.unlocked_records).toHaveLength(2);

    writeText(join(harness, "locked-paths.json"), JSON.stringify({ paths: ["tests/b.test.ts"], unlocked_records: [{ path: "tests/b.test.ts", reason: "", actor: "pm", timestamp: "2026-12-25T00:00:00Z" }] }));
    expectContainsAll(expectVerificationError(() => unlockVerificationTests({ harnessRoot: harness, all: true, reason: "cleanup" }), "verify.invalid-input").message, ["unlocked_records", "mstar verify unlock-tests"]);
  });

  test("lockVerificationTests deduplicates via lockMatchKey and rejects symlinked/oversized/locked manifests (F-003, F-004, W-4, S-3, S-4)", () => {
    const repo = realpathSync(makeTempDir("lock-hardening"));
    const outside = realpathSync(makeTempDir("lock-hardening-outside"));
    const harness = join(repo, ".mstar");
    mkdirSync(join(repo, "tests", "dir"), { recursive: true });
    mkdirSync(harness, { recursive: true });

    expect(lockVerificationTests({ harnessRoot: harness, paths: ["tests/dir", "tests/dir/"], reason: "dedup" })).toMatchObject({ added: ["tests/dir"], already_locked: [], manifest: { paths: ["tests/dir"] } });
    expect(lockVerificationTests({ harnessRoot: harness, paths: ["tests/dir/"] })).toMatchObject({ added: [], already_locked: ["tests/dir/"], manifest: { paths: ["tests/dir"] } });
    if (process.platform === "darwin" || process.platform === "win32") {
      expect(lockVerificationTests({ harnessRoot: harness, paths: ["tests/DIR"] })).toMatchObject({ added: [], already_locked: ["tests/DIR"], manifest: { paths: ["tests/dir"] } });
    }

    const activeLock = writeText(join(harness, ".locked-paths.lock"), `${process.pid}\n`);
    expect(expectVerificationError(() => lockVerificationTests({ harnessRoot: harness, paths: ["tests/dir"] }), "verify.manifest-conflict").message).toContain("locked by another writer");
    expect(expectVerificationError(() => unlockVerificationTests({ harnessRoot: harness, all: true, reason: "blocked" }), "verify.manifest-conflict").message).toContain("locked by another writer");
    rmSync(activeLock, { force: true });

    const manifestPath = join(harness, "locked-paths.json");
    rmSync(manifestPath, { force: true });
    symlinkSync(writeText(join(outside, "locked-paths.json"), JSON.stringify({ paths: ["tests/dir"] })), manifestPath);
    expect(expectVerificationError(() => unlockVerificationTests({ harnessRoot: harness, all: true, reason: "symlink reject" }), "verify.invalid-input").message).toContain("symlink");
    rmSync(manifestPath, { force: true });

    writeText(manifestPath, " ".repeat(MAX_STATUS_CONTENT_LENGTH + 1));
    expect(expectVerificationError(() => lockVerificationTests({ harnessRoot: harness, paths: ["tests/dir"] }), "verify.invalid-input").message).toContain(String(MAX_STATUS_CONTENT_LENGTH));
    expect(validateLockedPathsManifestObject({ paths: ["tests/a.ts"], reason: "ok" })).toEqual({ ok: true, paths: ["tests/a.ts"], reason: "ok" });
    expect(validateLockedPathsManifestObject({ paths: [123] }).ok).toBe(false);
  });

  test("lockVerificationTests and unlockVerificationTests refuse writes that would exceed MAX_STATUS_CONTENT_LENGTH and keep existing manifest intact", () => {
    const root = makeTempDir("lock-size-cap");
    const harness = join(root, ".mstar");
    writeText(join(root, "tests", "a.test.ts"), "export {};\n");
    writeText(join(root, "tests", "b.test.ts"), "export {};\n");
    const padding = "x".repeat(MAX_STATUS_CONTENT_LENGTH - 512);
    const serializedSeed = `${JSON.stringify({ paths: ["tests/a.test.ts"], reason: padding }, null, 2)}\n`;
    expect(Buffer.byteLength(serializedSeed, "utf8")).toBeLessThan(MAX_STATUS_CONTENT_LENGTH);
    const manifestPath = writeText(join(harness, "locked-paths.json"), serializedSeed);

    expectContainsAll(expectVerificationError(() => lockVerificationTests({ harnessRoot: harness, paths: ["tests/b.test.ts"], reason: "y".repeat(1024) + padding }), "verify.invalid-input").message, [String(MAX_STATUS_CONTENT_LENGTH), "unlocked_records", "unchanged"]);
    expect(JSON.parse(readFileSync(manifestPath, "utf8"))).toEqual({ paths: ["tests/a.test.ts"], reason: padding });

    expectContainsAll(expectVerificationError(() => unlockVerificationTests({ harnessRoot: harness, paths: ["tests/a.test.ts"], reason: "z".repeat(1024), actor: "operator" }), "verify.invalid-input").message, [String(MAX_STATUS_CONTENT_LENGTH), "unlocked_records"]);
    const afterUnlock = JSON.parse(readFileSync(manifestPath, "utf8")) as { paths: string[]; reason: string; unlocked_records?: unknown[] };
    expect(afterUnlock).toEqual({ paths: ["tests/a.test.ts"], reason: padding });
    expect(afterUnlock.unlocked_records).toBeUndefined();
  });
});

describe("behavioral anti-downgrade, bootstrap, doctor, and journey", () => {
  test("detectUnitOnlyBehavioralProbe flags unit-only and placeholder probes without false positives", () => {
    const downgraded = [
      "", "   ", "<hermetic-cmd>", "unspecified",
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
      "bun test", "npm test", "pnpm test", "yarn test", "vitest run", "pytest", "cargo test", "go test ./...",
      "node --test src/helper.test.mjs", "npm test -- --unit", "npm run test:unit", "npm run test -- src/x.test.ts",
      "pnpm test:unit", "timeout 60 vitest run", "env CI=1 vitest run", "command npm test", "exec pytest", "(vitest run)", "npx --yes vitest run",
    ];
    for (const cmd of downgraded) {
      const check = detectUnitOnlyBehavioralProbe(cmd);
      expect(check.downgraded).toBe(true);
      expect(check.reason).not.toBeNull();
      expect(check.matched).not.toBeNull();
    }

    const allowed = [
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
      "npm run test:e2e", "pnpm test:integration", "yarn run test:contract", "bun run test:e2e", "pnpm test:smoke",
    ];
    for (const cmd of allowed) {
      expect(detectUnitOnlyBehavioralProbe(cmd)).toEqual({ downgraded: false, reason: null, matched: null });
    }
  });

  test("initVerification emits anti-downgrade warnings across sync, async, quoted probes, and v2-v6 layouts (memo-001)", () => {
    const harness = join(makeTempDir("behavioral-warn"), ".mstar");
    const syncPlan = writeText(
      join(harness, "plans", "plan-behav-sync.md"),
      planDoc({ id: "plan-behav-sync", verification_surface: "behavioral", verification_cadence: "sync-checkpoint" }, "## Verification Checkpoints\n- CP1: smoke flow; probe=bun test packages/engine/src/foo.test.ts\n- CP2: real cli; probe=node packages/cli/dist/mstar-harness.js verify status --workflow wf-b"),
    );
    const syncRes = initVerification({ harnessRoot: harness, workflowId: "wf-behav-sync", planId: "plan-behav-sync", planFilePath: syncPlan });
    expect(syncRes.warnings.some((w) => w.includes("CP1") && w.includes("mstar verify journey"))).toBe(true);
    expect(syncRes.warnings.some((w) => w.includes("CP2"))).toBe(false);

    for (const [id, probe, expectsWarn] of [
      ["plain", "vitest run src/unit.spec.ts", true],
      ["backtick-unit", "`bun test src/foo.test.ts`", true],
      ["single-quoted-unit", "'bun test src/foo.test.ts'", true],
      ["double-quoted-unit", '"bun test src/foo.test.ts"', true],
      ["backtick-real", "`node packages/cli/dist/mstar-harness.js verify --help`", false],
    ] as const) {
      const planId = `plan-behav-async-${id}`;
      const planPath = writeText(
        join(harness, "plans", `${planId}.md`),
        planDoc({ id: planId, verification_surface: "behavioral", verification_cadence: "async-sidecar" }, `## Async Verification\n- base_sha: abcdef1\n- bootstrap: start server\n- probe: ${probe}\n- scenarios: smoke\n- redaction: strip tokens`),
      );
      const res = initVerification({ harnessRoot: harness, workflowId: `wf-behav-async-${id}`, planId, planFilePath: planPath });
      expect(res.warnings.some((w) => w.includes("async_config.probe") && w.includes("mstar verify journey"))).toBe(expectsWarn);
    }

    for (const [id, section] of [
      ["v2", "### CP1\n\n- Probe: bun test src/foo.test.ts\n"],
      ["v3", "- CP1: bun test src/foo.test.ts (expected exit 0)\n"],
      ["v4", "| CP | Goal | Probe |\n| --- | --- | --- |\n| CP1 | Smoke | bun test src/foo.test.ts |\n"],
      ["v5", "- CP1: bun test src/foo.test.ts\n"],
      ["v6", "- CP1: Task 1\n  - Probe: bun test src/foo.test.ts\n"],
    ] as const) {
      const planId = `plan-${id}`;
      const planPath = writeText(join(harness, "plans", `${planId}.md`), planDoc({ id: planId, verification_surface: "behavioral", verification_cadence: "sync-checkpoint" }, `## Verification Checkpoints\n\n${section}`));
      const res = initVerification({ harnessRoot: harness, workflowId: `wf-${id}`, planId, planFilePath: planPath });
      expect(res.manifest.declared_checkpoints).toContain("CP1");
      expect(res.warnings.some((w) => w.includes("CP1") && w.includes("mstar verify journey"))).toBe(true);
    }

    expect(recordVerification({ harnessRoot: harness, workflowId: "wf-v3", planId: "plan-v3", cp: "CP1", verdict: "on-track", summary: "ran bun test src/foo.test.ts" }).warnings.some((w) => w.includes("CP1") && w.includes("mstar verify journey"))).toBe(true);
    expect(recordVerification({ harnessRoot: harness, workflowId: "wf-v3", planId: "plan-v3", cp: "CP1", verdict: "on-track", summary: "verified CLI help output" }).warnings.some((w) => w.includes("downgraded probe"))).toBe(false);

    const cliPlanPath = writeText(
      join(harness, "plans", "plan-real-cli.md"),
      planDoc(
        { id: "plan-real-cli", verification_surface: "behavioral", verification_cadence: "sync-checkpoint" },
        "## Verification Checkpoints\n- CP1: node packages/cli/dist/mstar-harness.js verify --help\n- CP2: Verify CLI status summary\n  - Probe: node packages/cli/dist/mstar-harness.js verify status --workflow wf-real\n\n| CP | Goal | Probe |\n| --- | --- | --- |\n| CP3 | Contract | bun test packages/cli/test/mcp-harness-root.test.ts |",
      ),
    );
    const cliInit = initVerification({ harnessRoot: harness, workflowId: "wf-real-cli", planId: "plan-real-cli", planFilePath: cliPlanPath });
    expect(cliInit.manifest.declared_checkpoints).toEqual(["CP1", "CP2", "CP3"]);
    expect(cliInit.warnings).toEqual([]);
  });

  test("bootstrapVerification scaffolds, skips existing files without force, overwrites with force, and rejects traversal", () => {
    const root = makeTempDir("bootstrap");
    const harness = join(root, ".mstar");
    const head = initGitRepoWithCommit(root, "src/index.ts", "export const ok = true;\n", "init");

    expect(expectVerificationError(() => bootstrapVerification({ harnessRoot: harness, projectDir: root, app: "../escape" }), "verify.invalid-input").message).toContain("app");
    const first = bootstrapVerification({ harnessRoot: harness, projectDir: root, app: "DemoApp" });
    expect(first).toMatchObject({ app: "demoapp", skill_name: "verify-demoapp", sync_commit: head, skipped: [], conflicts: [] });
    expect(first.created).toHaveLength(2);

    const skillPath = join(first.target_dir, "SKILL.md");
    const readmePath = join(first.target_dir, "features", "README.md");
    writeText(skillPath, "custom-content\n");

    const second = bootstrapVerification({ harnessRoot: harness, projectDir: root, app: "demoapp" });
    expect(second.created).toEqual([]);
    expect(second.conflicts).toContain(skillPath);
    expect(second.skipped).toEqual([skillPath, readmePath]);
    expect(second.warnings.some((w) => w.includes("--force"))).toBe(true);
    expect(readFileSync(skillPath, "utf8")).toBe("custom-content\n");

    const forced = bootstrapVerification({ harnessRoot: harness, projectDir: root, app: "demoapp", force: true });
    expect(forced.created).toHaveLength(2);
    expect(forced.skipped).toEqual([]);
    expectContainsAll(readFileSync(skillPath, "utf8"), ["sync_commit:", "5-Axis Hermetic Verification Checklist"]);
    expect(readFileSync(readmePath, "utf8")).toContain("| Feature | Covered paths | Journey scenario | Probe command |");
  });

  test("doctorVerification reports missing, healthy, drifted, nested, git-diff failure, and escaping symlink states", () => {
    const root = realpathSync(makeTempDir("doctor"));
    const harness = join(root, ".mstar");
    const firstSha = initGitRepoWithCommit(root, "src/app.ts", "export const v = 1;\n", "initial");

    const missing = doctorVerification({ harnessRoot: harness, projectDir: root, app: "sample" });
    expect(missing.ok).toBe(false);
    expect(missing.checks[0]?.ok).toBe(false);
    expect(missing.next[0]).toContain("bootstrap");

    const boot = bootstrapVerification({ harnessRoot: harness, projectDir: root, app: "sample" });
    expect(doctorVerification({ harnessRoot: harness, projectDir: root })).toMatchObject({ ok: true, app: "sample", sync_commit: firstSha, drifted_files: [] });

    gitCommit(root, "src/app.ts", "export const v = 2;\n", "update app");
    const drifted = doctorVerification({ harnessRoot: harness, projectDir: root, app: "sample", coveredPaths: ["src/"] });
    expect(drifted).toMatchObject({ ok: false, drifted_files: ["src/app.ts"] });
    expect(drifted.warnings.some((w) => w.includes("sync_commit"))).toBe(true);
    expect(doctorVerification({ harnessRoot: harness, projectDir: root, app: "sample", coveredPaths: ["docs/"] })).toMatchObject({ ok: true, drifted_files: [] });

    const fakeBin = join(root, "fake-bin");
    const realGit = execFileSync("which", ["git"], { encoding: "utf8" }).trim();
    const wrapperPath = writeText(join(fakeBin, "git"), `#!/bin/sh\nfor arg in "$@"; do\n  if [ "$arg" = "diff" ]; then echo "simulated diff failure" >&2; exit 128; fi\ndone\nexec "${realGit}" "$@"\n`);
    chmodSync(wrapperPath, 0o755);
    const savedPath = process.env.PATH;
    process.env.PATH = `${fakeBin}:${savedPath ?? ""}`;
    try {
      const diffFail = doctorVerification({ harnessRoot: harness, projectDir: root, app: "sample", coveredPaths: ["src/"] });
      expect(diffFail.ok).toBe(false);
      expect(diffFail.checks.find((c) => c.id === "drift")?.ok).toBe(false);
      expect(diffFail.checks.find((c) => c.id === "drift")?.detail).not.toContain("No covered-path drift");
      expect(diffFail.warnings.some((w) => w.includes("Failed to diff"))).toBe(true);
    } finally {
      if (savedPath === undefined) delete process.env.PATH;
      else process.env.PATH = savedPath;
    }

    const outside = realpathSync(makeTempDir("doctor-outside"));
    const skillPath = join(boot.target_dir, "SKILL.md");
    const featuresDir = join(boot.target_dir, "features");
    rmSync(skillPath, { force: true });
    symlinkSync(writeText(join(outside, "SKILL.md"), "---\nsync_commit: deadbeef\n---\n"), skillPath);
    expect(expectVerificationError(() => doctorVerification({ harnessRoot: harness, projectDir: root, app: "sample" }), "verify.invalid-input").message).toContain("outside project directory");

    rmSync(skillPath, { force: true });
    writeText(skillPath, "---\nname: verify-sample\nsync_commit: --help\n---\nhermetic loopback temp dir");
    const badSync = doctorVerification({ harnessRoot: harness, projectDir: root, app: "sample" });
    expect(badSync.ok).toBe(false);
    expect(badSync.checks.find((c) => c.id === "sync-commit")).toMatchObject({ ok: false });
    expect(badSync.checks.find((c) => c.id === "sync-commit")?.detail).toContain("not a valid commit SHA");

    rmSync(featuresDir, { recursive: true, force: true });
    symlinkSync(outside, featuresDir);
    expect(expectVerificationError(() => doctorVerification({ harnessRoot: harness, projectDir: root, app: "sample" }), "verify.invalid-input").message).toContain("outside project directory");

    rmSync(featuresDir, { force: true });
    mkdirSync(featuresDir, { recursive: true });
    symlinkSync(writeText(join(outside, "README.md"), "# escaped\n"), join(featuresDir, "README.md"));
    expect(expectVerificationError(() => doctorVerification({ harnessRoot: harness, projectDir: root, app: "sample" }), "verify.invalid-input").message).toContain("outside project directory");

    const monoRoot = makeTempDir("doctor-nested");
    const webDir = join(monoRoot, "apps", "web");
    const webHarness = join(webDir, ".mstar");
    writeText(join(webDir, "src", "app.ts"), "export const v = 1;\n");
    writeText(join(monoRoot, "apps", "api", "server.ts"), "export const s = 1;\n");
    const monoSha = initGitRepoWithCommit(monoRoot, "README.md", "# mono\n", "initial");
    bootstrapVerification({ harnessRoot: webHarness, projectDir: webDir, app: "web" });
    gitCommit(monoRoot, "apps/api/server.ts", "export const s = 2;\n", "api only");
    expect(doctorVerification({ harnessRoot: webHarness, projectDir: webDir, app: "web", coveredPaths: ["src/"] })).toMatchObject({ ok: true, sync_commit: monoSha, drifted_files: [] });
    gitCommit(monoRoot, "apps/web/src/app.ts", "export const v = 2;\n", "web change");
    const webDrifted = doctorVerification({ harnessRoot: webHarness, projectDir: webDir, app: "web", coveredPaths: ["src/"] });
    expect(webDrifted).toMatchObject({ ok: false, drifted_files: ["src/app.ts"] });
    expect(webDrifted.checks.find((c) => c.id === "drift")?.ok).toBe(false);
  }, { timeout: 30_000 });

  test("recordVerificationJourney handles direct outcome, executed command, unit-runner refusal, impl-drift memo, and ability_to_fail in digest", () => {
    const harness = join(makeTempDir("journey"), ".mstar");
    mkdirSync(harness, { recursive: true });
    expect(expectVerificationError(() => recordVerificationJourney({ harnessRoot: harness, workflowId: "wf-j", scenario: "S1", command: "bun test packages/engine/src/sample.test.ts" }), "verify.invalid-input").message).toContain("mstar verify journey");
    expect(expectVerificationError(() => recordVerificationJourney({ harnessRoot: harness, workflowId: "wf-j", scenario: "S1" }), "verify.invalid-input").message).toContain("--command");

    const blocked = recordVerificationJourney({ harnessRoot: harness, workflowId: "wf-j", scenario: "S-blocked", outcome: "blocked", abilityToFail: "fails when fixture server binary is absent" });
    expect(blocked).toMatchObject({ outcome: "blocked", ability_to_fail: "fails when fixture server binary is absent", attempt: { verdict: "evidence-missing" } });

    const passed = recordVerificationJourney({ harnessRoot: harness, workflowId: "wf-j", scenario: "S-pass", command: 'test "$MSTAR_HERMETIC" = "1" && echo smoke-ok', abilityToFail: "exits 1 when MSTAR_HERMETIC env var is missing" });
    expect(passed).toMatchObject({ outcome: "passed", exit_code: 0, memo: null, attempt: { verdict: "on-track" } });

    const failed = recordVerificationJourney({ harnessRoot: harness, workflowId: "wf-j", scenario: "S-fail", command: "echo failure-detail >&2 && exit 3", abilityToFail: "exits 3 on simulated regression" });
    expect(failed).toMatchObject({ outcome: "failed", exit_code: 3, attempt: { verdict: "impl-drift" } });
    expect(failed.memo).not.toBeNull();
    expect(failed.attempt.counterexample).toContain("failure-detail");
    expectContainsAll(readFileSync(failed.digest_path, "utf8"), ["Ability-to-Fail", "exits 1 when MSTAR_HERMETIC env var is missing", "exits 3 on simulated regression"]);
    expect(inspectVerification({ harnessRoot: harness, workflowId: "wf-j" }).manifest?.attempts[0]?.ability_to_fail).toBe("fails when fixture server binary is absent");
    expect(recordVerification({ harnessRoot: harness, workflowId: "wf-j", cp: "S-legacy", verdict: "on-track", summary: "no ability-to-fail" }).attempt.ability_to_fail).toBeNull();
  });

  test("journey hardening refuses --outcome passed on failure, redacts secrets, keeps stderr tail, and strips git env vars (W-2, W-5, S-1, S-2)", () => {
    const harness = join(makeTempDir("journey-hardening"), ".mstar");
    mkdirSync(harness, { recursive: true });

    const sanitizedEnv = buildHermeticJourneyEnv({ PATH: "/usr/bin", GIT_DIR: "/tmp/git", GIT_WORK_TREE: "/tmp/wt", GIT_COMMON_DIR: "/tmp/common", GIT_INDEX_FILE: "/tmp/index", KEEP_ME: "yes" });
    expect(sanitizedEnv).toMatchObject({ MSTAR_HERMETIC: "1", KEEP_ME: "yes" });
    for (const k of ["GIT_DIR", "GIT_WORK_TREE", "GIT_COMMON_DIR", "GIT_INDEX_FILE"]) expect(sanitizedEnv[k]).toBeUndefined();

    const redacted = redactVerificationSecrets('curl -H "Authorization: Bearer sk-live-123" API_KEY=topsecret MY_TOKEN="a b" TOKEN="abc" PASSWORD=\'xyz\' https://alice:pw@example.com/hook');
    expectNotContainsAll(redacted, ["sk-live-123", "topsecret", "a b", "alice:pw", "abc", "xyz"]);
    expectContainsAll(redacted, ['MY_TOKEN="[REDACTED]"', 'TOKEN="[REDACTED]"', "PASSWORD='[REDACTED]'", "API_KEY=[REDACTED]", "[REDACTED]"]);

    expectVerificationError(() => prepareJourneyExecution({ harnessRoot: harness, workflowId: "../escape", scenario: "S1", command: "curl http://127.0.0.1:3000/health" }), "verify.invalid-input");
    expect(expectVerificationError(() => recordVerificationJourney({ harnessRoot: harness, workflowId: "wf-jh", scenario: "S-override", command: "curl http://127.0.0.1:3000/health", outcome: "passed", commandResult: { exitCode: 1, signal: null, stdout: "", stderr: "boom" } }), "verify.invalid-input").message).toContain("--outcome passed");
    expect(expectVerificationError(() => recordVerificationJourney({ harnessRoot: harness, workflowId: "wf-jh", scenario: "S-timeout", command: "curl http://127.0.0.1:3000/health", outcome: "passed", commandResult: { exitCode: null, signal: "SIGTERM", stdout: "", stderr: "", timedOut: true } }), "verify.invalid-input").message).toContain("timed out");

    const recorded = recordVerificationJourney({
      harnessRoot: harness,
      workflowId: "wf-jh",
      scenario: "S-tail-redact",
      command: "TOKEN=secret-abc curl -H 'Authorization: Bearer tok-999' https://user:pass@example.com/x",
      commandResult: { exitCode: 2, signal: null, stdout: Array.from({ length: 20 }, (_, i) => `stdout-line-${i}`).join("\n"), stderr: "stderr-critical-token Bearer errtok-777" },
    });
    expect(recorded.outcome).toBe("failed");
    expectNotContainsAll(recorded.command ?? "", ["secret-abc", "tok-999", "user:pass"]);
    expect(recorded.attempt.counterexample).toContain("stderr-critical-token");
    expect(recorded.attempt.counterexample).not.toContain("errtok-777");
    expect(recorded.attempt.summary).not.toContain("secret-abc");
    expectNotContainsAll(readFileSync(recorded.digest_path, "utf8"), ["secret-abc", "tok-999", "errtok-777", "user:pass"]);

    const signalRec = recordVerificationJourney({ harnessRoot: harness, workflowId: "wf-jh", scenario: "S-signal", command: "curl http://127.0.0.1:3000/health", commandResult: { exitCode: null, signal: "SIGTERM", stdout: "", stderr: "terminated early" } });
    expect(signalRec.outcome).toBe("failed");
    expectContainsAll(signalRec.attempt.counterexample ?? "", ["SIGTERM", "terminated early"]);

    const longToken = `tok_${"A1b2C3d4".repeat(150)}`;
    const tokenSuffix = longToken.slice(-80);
    const longSecretRec = recordVerificationJourney({ harnessRoot: harness, workflowId: "wf-jh-secret", scenario: "S-long-secret", command: "curl http://127.0.0.1:3000/health", commandResult: { exitCode: 1, signal: null, stdout: `Authorization: Bearer ${longToken}`, stderr: `request failed Authorization: Bearer ${longToken}` } });
    expect(longSecretRec.attempt.counterexample).toContain("[REDACTED]");
    expect(longSecretRec.attempt.counterexample).not.toContain(tokenSuffix);
    for (const filePath of [longSecretRec.manifest_path, longSecretRec.digest_path, longSecretRec.memo!.memo_path]) {
      expect(readFileSync(filePath, "utf8")).not.toContain(tokenSuffix);
    }
  });
});
