import { afterEach, describe, expect, test } from "bun:test";
import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  VerificationError,
  bootstrapVerification,
  buildVerificationPacket,
  doctorVerification,
  evaluateVerificationGate,
  initVerification,
  inspectVerification,
  lockVerificationTests,
  recordVerification,
  resolveSteeringMemo,
  unlockVerificationTests,
} from "../src/domains/run/verification.js";
import { evaluateHostWriteGate } from "../src/domains/run/index.js";

const TEMP_DIRS: string[] = [];

function makeTempDir(label: string): string {
  const dir = realpathSync(mkdtempSync(join(tmpdir(), `mstar-verify-final-${label}-`)));
  TEMP_DIRS.push(dir);
  return dir;
}

function writeText(filePath: string, content: string): string {
  mkdirSync(join(filePath, ".."), { recursive: true });
  writeFileSync(filePath, content, "utf8");
  return filePath;
}

function git(cwd: string, ...args: string[]): void {
  execFileSync("git", ["-c", "user.email=test@example.com", "-c", "user.name=Test", "-c", "commit.gpgsign=false", ...args], { cwd, stdio: "ignore" });
}

afterEach(() => {
  while (TEMP_DIRS.length > 0) rmSync(TEMP_DIRS.pop()!, { recursive: true, force: true });
});

function syncPlan(planId: string, goalRevision = "r1", prototypeRevision = "p1"): string {
  return [
    "---",
    `plan_id: ${planId}`,
    "verification_surface: api",
    "verification_cadence: sync-checkpoint",
    `goal_contract_revision: ${goalRevision}`,
    `prototype_revision: ${prototypeRevision}`,
    "---",
    "",
    "## Goal Contract",
    "",
    "- G1: Health endpoint returns 200 ok",
    "",
    "## Verification Checkpoints",
    "",
    "- CP1: goals=G1; probe=curl /health returns 200 ok",
    "- CP2: goals=G1; probe=curl /status returns valid schema",
    "",
  ].join("\n");
}

function asyncPlan(planId: string): string {
  return [
    "---",
    `plan_id: ${planId}`,
    "verification_surface: cli",
    "verification_cadence: async-sidecar",
    "goal_contract_revision: r1",
    "---",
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

function expectVerificationError(fn: () => unknown, code: VerificationError["code"]): VerificationError {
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

function setAttempts(manifestPath: string, mutate: (attempts: Array<Record<string, unknown>>) => void): void {
  const manifest = JSON.parse(readFileSync(manifestPath, "utf8")) as { attempts: Array<Record<string, unknown>> };
  mutate(manifest.attempts);
  writeFileSync(manifestPath, JSON.stringify(manifest, null, 2));
}

function injectOpenMemo(args: {
  harness: string;
  runId: string;
  planId: string;
  attemptId: string;
  memoId?: string;
}): void {
  const evidenceDir = join(args.harness, "evidence", args.runId, args.planId);
  const manifestPath = join(evidenceDir, "manifest.json");
  const manifest = JSON.parse(readFileSync(manifestPath, "utf8")) as { memos: Array<Record<string, unknown>> };
  const memoId = args.memoId ?? "memo-001";
  manifest.memos.push({
    memo_id: memoId,
    status: "open",
    cp: "CP1",
    cp_sha: "sha-fail",
    attempt_id: args.attemptId,
    verdict: "impl-drift",
    memo_path: join(evidenceDir, "steering", `${memoId}.md`),
    counterexample: "regression",
    disposition: null,
    recovery_cp_sha: null,
    recovery_attempt_id: null,
    recovery_note: null,
    created_at: new Date().toISOString(),
    resolved_at: null,
  });
  writeFileSync(manifestPath, JSON.stringify(manifest, null, 2));
}

describe("final verifier hardening regressions", () => {
  test("A: re-locking a previously unlocked path blocks writes again", async () => {
    const root = makeTempDir("relock");
    git(root, "init", "-q");
    const harness = join(root, ".mstar");
    mkdirSync(join(root, "src"), { recursive: true });
    const lockedFile = writeText(join(root, "src", "locked.ts"), "export const value = 1;\n");
    lockVerificationTests({ harnessRoot: harness, paths: ["src/locked.ts"], reason: "acceptance contract" });
    unlockVerificationTests({ harnessRoot: harness, paths: ["src/locked.ts"], reason: "temporary contract change" });
    lockVerificationTests({ harnessRoot: harness, paths: ["src/locked.ts"], reason: "re-locked contract" });

    const decision = await evaluateHostWriteGate({
      tool: "write",
      targets: [{ path: lockedFile, content: "export const value = 2;\n" }],
      harnessDir: harness,
    });
    expect(decision).toMatchObject({ blocked: true, code: "write.tamper-lock" });
  });

  test("B1: async-sidecar gate requires the latest paired attempt to be on-track", () => {
    const harness = makeTempDir("async-freshness");
    const planPath = writeText(join(harness, "plans", "plan-demo.md"), asyncPlan("plan-demo"));
    initVerification({ harnessRoot: harness, runId: "test-run", planId: "plan-demo", planFilePath: planPath });
    const baseObs = writeText(join(harness, "obs", "base.txt"), "12 pass\n0 fail\n");
    const cpObs = writeText(join(harness, "obs", "cp.txt"), "12 pass\n0 fail\n");
    const paired = { baseObservationPath: baseObs, cpObservationPath: cpObs };
    recordVerification({
      harnessRoot: harness,
      runId: "test-run",
      planId: "plan-demo",
      cp: "sidecar-1",
      cpSha: "sha-1",
      verdict: "on-track",
      summary: "paired pass",
      ...paired,
    });
    const drift = recordVerification({
      harnessRoot: harness,
      runId: "test-run",
      planId: "plan-demo",
      cp: "sidecar-1",
      cpSha: "sha-2",
      verdict: "impl-drift",
      counterexample: "sidecar regressed",
      ...paired,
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

  test("B2: fixed-and-reverified refuses auto-binding when the memo has no valid failing attempt anchor", () => {
    const harness = makeTempDir("memo-anchor-auto");
    const planPath = writeText(join(harness, "plans", "plan-demo.md"), syncPlan("plan-demo"));
    initVerification({ harnessRoot: harness, runId: "test-run", planId: "plan-demo", planFilePath: planPath });
    const drift = recordVerification({
      harnessRoot: harness,
      runId: "test-run",
      planId: "plan-demo",
      cp: "CP1",
      cpSha: "sha-1",
      verdict: "impl-drift",
      counterexample: "CP1 drifted",
    });
    recordVerification({
      harnessRoot: harness,
      runId: "test-run",
      planId: "plan-demo",
      cp: "CP1",
      cpSha: "sha-2",
      verdict: "on-track",
      summary: "recovered",
    });
    const manifestPath = join(harness, "evidence", "test-run", "plan-demo", "manifest.json");
    const manifest = JSON.parse(readFileSync(manifestPath, "utf8")) as { memos: Array<Record<string, unknown>> };
    manifest.memos.find((memo) => memo.memo_id === drift.memo!.memo_id)!.attempt_id = "att-missing";
    writeFileSync(manifestPath, JSON.stringify(manifest, null, 2));

    expectVerificationError(
      () => resolveSteeringMemo({
        harnessRoot: harness,
        runId: "test-run",
        planId: "plan-demo",
        memoId: drift.memo!.memo_id,
        disposition: "fixed-and-reverified",
      }),
      "verify.recovery-invalid",
    );
  });

  test("B2: explicit recovery attempt is refused when no failing attempt exists before it", () => {
    const harness = makeTempDir("memo-anchor-explicit");
    const planPath = writeText(join(harness, "plans", "plan-demo.md"), syncPlan("plan-demo"));
    initVerification({ harnessRoot: harness, runId: "test-run", planId: "plan-demo", planFilePath: planPath });
    recordVerification({
      harnessRoot: harness,
      runId: "test-run",
      planId: "plan-demo",
      cp: "CP1",
      cpSha: "sha-1",
      verdict: "on-track",
      summary: "pass one",
    });
    const second = recordVerification({
      harnessRoot: harness,
      runId: "test-run",
      planId: "plan-demo",
      cp: "CP1",
      cpSha: "sha-2",
      verdict: "on-track",
      summary: "pass two",
    });
    injectOpenMemo({ harness, runId: "test-run", planId: "plan-demo", attemptId: "" });

    expectVerificationError(
      () => resolveSteeringMemo({
        harnessRoot: harness,
        runId: "test-run",
        planId: "plan-demo",
        memoId: "memo-001",
        disposition: "fixed-and-reverified",
        recoveryAttemptId: second.attempt.attempt_id,
      }),
      "verify.recovery-invalid",
    );
  });

  test("C1: explicit prototype revision advances forward while plan frontmatter is stale and refuses backward regression", () => {
    const harness = makeTempDir("prototype-advance");
    const planPath = writeText(join(harness, "plans", "plan-demo.md"), syncPlan("plan-demo", "r1", "p1"));
    const initial = initVerification({ harnessRoot: harness, runId: "test-run", planId: "plan-demo", planFilePath: planPath });
    expect(initial.manifest.prototype_revision).toBe("p1");
    recordVerification({
      harnessRoot: harness,
      runId: "test-run",
      planId: "plan-demo",
      cp: "CP1",
      cpSha: "sha-1",
      verdict: "on-track",
      summary: "verified at p1",
    });

    const advanced = initVerification({
      harnessRoot: harness,
      runId: "test-run",
      planId: "plan-demo",
      planFilePath: planPath,
      prototypeRevision: "p2",
    });
    expect(advanced.manifest.prototype_revision).toBe("p2");
    const gateAfterAdvance = evaluateVerificationGate({
      harnessRoot: harness,
      runId: "test-run",
      planId: "plan-demo",
      planFilePath: planPath,
    });
    expect(gateAfterAdvance.ok).toBe(false);
    expect(gateAfterAdvance.missing_checkpoints).toContain("CP1");

    expectVerificationError(
      () => initVerification({
        harnessRoot: harness,
        runId: "test-run",
        planId: "plan-demo",
        planFilePath: planPath,
        prototypeRevision: "p1",
      }),
      "verify.manifest-conflict",
    );
    expect(inspectVerification({ harnessRoot: harness, runId: "test-run", planId: "plan-demo" }).manifest?.prototype_revision).toBe("p2");
  });

  test("C2: attempts missing revision stamps do not satisfy the current revision gate", () => {
    const harness = makeTempDir("unstamped-attempt");
    const planPath = writeText(join(harness, "plans", "plan-demo.md"), syncPlan("plan-demo"));
    const init = initVerification({ harnessRoot: harness, runId: "test-run", planId: "plan-demo", planFilePath: planPath });
    recordVerification({ harnessRoot: harness, runId: "test-run", planId: "plan-demo", cp: "CP1", cpSha: "sha-1", verdict: "on-track", summary: "CP1 pass" });
    recordVerification({ harnessRoot: harness, runId: "test-run", planId: "plan-demo", cp: "CP2", cpSha: "sha-2", verdict: "on-track", summary: "CP2 pass" });
    setAttempts(init.manifest_path, (attempts) => {
      delete attempts[0]!.goal_contract_revision;
      delete attempts[1]!.prototype_revision;
    });

    const gate = evaluateVerificationGate({
      harnessRoot: harness,
      runId: "test-run",
      planId: "plan-demo",
      planFilePath: planPath,
    });
    expect(gate.ok).toBe(false);
    expect(gate.missing_checkpoints).toEqual(expect.arrayContaining(["CP1", "CP2"]));
    expect(inspectVerification({ harnessRoot: harness, runId: "test-run", planId: "plan-demo" }).manifest?.attempts.length).toBe(2);
  });

  test("C3: ad-hoc manifest refuses a backward prototype revision regression", () => {
    const harness = makeTempDir("adhoc-backward");
    const initial = initVerification({ harnessRoot: harness, runId: "test-run", prototypeRevision: "p2" });
    expect(initial.manifest.prototype_revision).toBe("p2");
    expectVerificationError(
      () => initVerification({ harnessRoot: harness, runId: "test-run", prototypeRevision: "p1" }),
      "verify.manifest-conflict",
    );
    expect(inspectVerification({ harnessRoot: harness, runId: "test-run" }).manifest?.prototype_revision).toBe("p2");
  });

  test("D: a packet built for CP1 is refused when recorded for CP2 and a matching CP2 packet succeeds", () => {
    const harness = makeTempDir("packet-cp-replay");
    const planPath = writeText(join(harness, "plans", "plan-demo.md"), syncPlan("plan-demo"));
    initVerification({ harnessRoot: harness, runId: "test-run", planId: "plan-demo", planFilePath: planPath });
    const cp1Packet = buildVerificationPacket({
      harnessRoot: harness,
      runId: "test-run",
      planId: "plan-demo",
      cp: "CP1",
      observationText: "12 pass\n0 fail\nexit code 0\n",
    });

    const refused = expectVerificationError(
      () => recordVerification({
        harnessRoot: harness,
        runId: "test-run",
        planId: "plan-demo",
        cp: "CP2",
        cpSha: "sha-3",
        verdict: "on-track",
        packetPath: cp1Packet.packet_path,
      }),
      "verify.packet-contaminated",
    );
    expect(`${refused.message}\n${JSON.stringify(refused.details)}`).toContain("mstar verify packet");

    const cp2Packet = buildVerificationPacket({
      harnessRoot: harness,
      runId: "test-run",
      planId: "plan-demo",
      cp: "CP2",
      observationText: "12 pass\n0 fail\nexit code 0\n",
    });
    const recorded = recordVerification({
      harnessRoot: harness,
      runId: "test-run",
      planId: "plan-demo",
      cp: "CP2",
      cpSha: "sha-3",
      verdict: "on-track",
      packetPath: cp2Packet.packet_path,
    });
    expect(recorded.attempt.verdict).toBe("on-track");
  });

  test("F1: a covered glob that matches no files reports covered-paths-missing and a matching glob passes", () => {
    const root = makeTempDir("cockpit-glob");
    git(root, "init", "-q", "-b", "main");
    writeText(join(root, "src", "app.ts"), "export const value = 1;\n");
    git(root, "add", "-A");
    git(root, "commit", "-q", "-m", "initial");
    const harness = join(root, ".mstar");
    const boot = bootstrapVerification({ harnessRoot: harness, projectDir: root, app: "demo-app" });
    const skillPath = join(boot.target_dir, "SKILL.md");
    const skill = readFileSync(skillPath, "utf8");
    const withCovered = (glob: string): string =>
      skill.replace(/"src\/"/, `"${glob}"`);
    writeText(skillPath, withCovered("src/**/*.missing"));

    const missing = doctorVerification({ harnessRoot: harness, projectDir: root, app: "demo-app" });
    expect(missing.ok).toBe(false);
    expect(missing.checks.find((check) => check.id === "covered-paths-missing")?.ok).toBe(false);

    writeText(skillPath, withCovered("src/**/*.ts"));
    const matched = doctorVerification({ harnessRoot: harness, projectDir: root, app: "demo-app" });
    expect(matched.ok).toBe(true);
    expect(matched.checks.find((check) => check.id === "covered-paths")?.ok).toBe(true);
  });

  test("F2: bootstrap derives starter covered paths from a project without src", () => {
    const root = makeTempDir("cockpit-starter");
    git(root, "init", "-q", "-b", "main");
    writeText(join(root, "README.md"), "# Demo\n");
    git(root, "add", "-A");
    git(root, "commit", "-q", "-m", "initial");
    const harness = join(root, ".mstar");
    const boot = bootstrapVerification({ harnessRoot: harness, projectDir: root, app: "demo-app" });
    const skill = readFileSync(join(boot.target_dir, "SKILL.md"), "utf8");
    expect(skill).toContain('covered_paths:\n  - "README.md"');
    expect(skill).not.toContain('  - "src/"');
    const doctor = doctorVerification({ harnessRoot: harness, projectDir: root, app: "demo-app" });
    expect(doctor.ok).toBe(true);
    expect(doctor.checks.find((check) => check.id === "covered-paths")?.ok).toBe(true);
    expect(existsSync(join(boot.target_dir, "SKILL.md"))).toBe(true);
  });
});
