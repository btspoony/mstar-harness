import { afterEach, describe, expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import {
  VerificationError,
  buildVerificationPacket,
  initVerification,
  inspectVerification,
  recordVerification,
} from "../src/domains/run/verification.js";
import {
  VERIFICATION_SCORECARD_CALIBRATION_STATUS,
  VERIFICATION_SCORECARD_VERSION,
  type ScorecardClaim,
} from "../src/domains/run/verification-scorecard.js";

const TEMP_DIRS: string[] = [];

afterEach(() => {
  while (TEMP_DIRS.length > 0) rmSync(TEMP_DIRS.pop()!, { recursive: true, force: true });
});

function tempRoot(label: string): string {
  const dir = mkdtempSync(join(tmpdir(), `mstar-scorecard-status-${label}-`));
  TEMP_DIRS.push(dir);
  return dir;
}

function freshHarness(label: string): { root: string; harness: string } {
  const root = tempRoot(label);
  const harness = join(root, ".mstar");
  mkdirSync(harness, { recursive: true });
  return { root, harness };
}

function writeText(filePath: string, content: string): string {
  mkdirSync(dirname(filePath), { recursive: true });
  writeFileSync(filePath, content, "utf8");
  return filePath;
}

function claim(partial: Partial<ScorecardClaim> & { dimension: ScorecardClaim["dimension"] }, id: string): ScorecardClaim {
  return {
    id,
    goal_item: null,
    goal_result: "match",
    prototype_result: "na",
    severity: "none",
    evidence_tier: "observed-runtime",
    pointer: null,
    ...partial,
  };
}

function writeScorecard(root: string, name: string, body: unknown): string {
  const filePath = join(root, name);
  writeText(filePath, JSON.stringify(body, null, 2));
  return filePath;
}

function staticOnlyScorecard(): Record<string, unknown> {
  return {
    claims: [
      claim({ dimension: "goal_attainment", evidence_tier: "static-only" }, "G1"),
      claim({ dimension: "requirement_fidelity", evidence_tier: "static-only" }, "R1"),
      claim({ dimension: "behavior_coverage", evidence_tier: "static-only" }, "B1"),
      claim({ dimension: "scope_discipline", evidence_tier: "static-only" }, "S1"),
    ],
    coverage: { owed: 4, reached: 4, compared: 4 },
    signals: {},
    over_design_findings: [],
  };
}

function minorGapScorecard(): Record<string, unknown> {
  return {
    claims: [
      claim({ dimension: "goal_attainment" }, "G1"),
      claim({ dimension: "requirement_fidelity", goal_result: "missing", severity: "minor" }, "R1"),
      claim({ dimension: "behavior_coverage" }, "B1"),
      claim({ dimension: "scope_discipline" }, "S1"),
    ],
    coverage: { owed: 4, reached: 3, compared: 3 },
    signals: {},
    over_design_findings: [],
  };
}

function expectVerificationError(fn: () => unknown, code: string): VerificationError {
  try {
    fn();
  } catch (error) {
    expect(error).toBeInstanceOf(VerificationError);
    const verErr = error as VerificationError;
    expect(verErr.code as string).toBe(code);
    return verErr;
  }
  throw new Error(`Expected VerificationError(${code}) but call succeeded`);
}

function recoveryText(err: VerificationError): string {
  const recovery = typeof err.details.recovery === "string" ? err.details.recovery : "";
  return `${err.message}\n${recovery}`;
}

describe("inspectVerification scorecard summary", () => {
  test("returns scorecard null when there is no manifest or scored history", () => {
    const empty = freshHarness("no-manifest");
    const missing = inspectVerification({ harnessRoot: empty.harness, runId: "wf-scorecard" });
    expect(missing.exists).toBe(false);
    expect(missing.scorecard).toBeNull();

    const f = freshHarness("unscored");
    initVerification({ harnessRoot: f.harness, runId: "wf-scorecard", goal: "Synthetic goal." });
    recordVerification({
      harnessRoot: f.harness,
      runId: "wf-scorecard",
      cp: "CP1",
      cpSha: "sha-1",
      verdict: "on-track",
    });
    const inspected = inspectVerification({ harnessRoot: f.harness, runId: "wf-scorecard" });
    expect(inspected.attempts_count).toBe(1);
    expect(inspected.scorecard).toBeNull();
  });

  test("summarizes the latest scored attempt and computes delta across scored attempts", () => {
    const f = freshHarness("summary");
    initVerification({ harnessRoot: f.harness, runId: "wf-scorecard", goal: "Synthetic goal." });
    const firstFile = writeScorecard(f.root, "scorecard-1.json", staticOnlyScorecard());
    const first = recordVerification({
      harnessRoot: f.harness,
      runId: "wf-scorecard",
      cp: "CP1",
      cpSha: "sha-scorecard-1",
      verdict: "on-track",
      scorecardFile: firstFile,
    });
    const firstId = first.attempt.attempt_id;

    const afterFirst = inspectVerification({ harnessRoot: f.harness, runId: "wf-scorecard" });
    const firstSummary = afterFirst.scorecard;
    expect(firstSummary).not.toBeNull();
    expect(firstSummary).toMatchObject({
      attempt_id: firstId,
      cp: "CP1",
      cp_sha: "sha-scorecard-1",
      score_version: VERIFICATION_SCORECARD_VERSION,
      calibration_status: VERIFICATION_SCORECARD_CALIBRATION_STATUS,
      health_pct: 100,
      confidence: { pct: 60, tier: "medium" },
    });
    expect(firstSummary?.limiting_dimension).toBe("goal_attainment");
    expect(firstSummary?.dimensions.goal_attainment.score).toBe(100);
    expect(firstSummary?.dimensions.requirement_fidelity.score).toBe(100);
    expect(firstSummary?.caps).toEqual(["shell_less_or_static_only"]);
    expect(firstSummary?.coverage).toMatchObject({ owed: 4, reached: 4, compared: 4, pct: 100 });
    expect(firstSummary?.delta).toBeNull();

    const secondFile = writeScorecard(f.root, "scorecard-2.json", minorGapScorecard());
    const second = recordVerification({
      harnessRoot: f.harness,
      runId: "wf-scorecard",
      cp: "CP1",
      cpSha: "sha-scorecard-2",
      verdict: "on-track",
      scorecardFile: secondFile,
    });
    const secondId = second.attempt.attempt_id;

    const afterSecond = inspectVerification({ harnessRoot: f.harness, runId: "wf-scorecard" });
    const secondSummary = afterSecond.scorecard;
    expect(secondSummary).not.toBeNull();
    expect(secondSummary).toMatchObject({
      attempt_id: secondId,
      cp: "CP1",
      cp_sha: "sha-scorecard-2",
      score_version: VERIFICATION_SCORECARD_VERSION,
      calibration_status: VERIFICATION_SCORECARD_CALIBRATION_STATUS,
      health_pct: 90,
      limiting_dimension: "requirement_fidelity",
      confidence: { pct: 90, tier: "high" },
    });
    expect(secondSummary?.dimensions.requirement_fidelity).toMatchObject({
      status: "scored",
      score: 90,
      weight: 20,
    });
    expect(secondSummary?.dimensions.requirement_fidelity.score).toBe(90);
    expect(secondSummary?.caps).toEqual([]);
    expect(secondSummary?.coverage).toMatchObject({ owed: 4, reached: 3, compared: 3, pct: 75 });
    expect(secondSummary?.delta).toEqual({ health_delta: -10, confidence_delta: 30 });

    recordVerification({
      harnessRoot: f.harness,
      runId: "wf-scorecard",
      cp: "CP1",
      cpSha: "sha-scorecard-3",
      verdict: "on-track",
      summary: "unscored attempt after scored history",
    });
    const afterUnscored = inspectVerification({ harnessRoot: f.harness, runId: "wf-scorecard" });
    expect(afterUnscored.attempts_count).toBe(3);
    expect(afterUnscored.scorecard?.attempt_id).toBe(secondId);
    expect(afterUnscored.scorecard?.delta).toEqual({ health_delta: -10, confidence_delta: 30 });
  });

  test("reads historical manifests without scorecard losslessly and never rewrites them", () => {
    const f = freshHarness("lossless");
    initVerification({ harnessRoot: f.harness, runId: "wf-scorecard", goal: "Synthetic goal." });
    recordVerification({
      harnessRoot: f.harness,
      runId: "wf-scorecard",
      cp: "CP1",
      cpSha: "sha-1",
      verdict: "on-track",
      summary: "historical attempt without scorecard",
    });
    const manifestPath = join(f.harness, "evidence", "wf-scorecard", "manifest.json");
    const digestPath = join(f.harness, "evidence", "wf-scorecard", "digest.md");
    const manifestBefore = readFileSync(manifestPath, "utf8");
    const digestBefore = readFileSync(digestPath, "utf8");

    const inspected = inspectVerification({ harnessRoot: f.harness, runId: "wf-scorecard" });
    expect(inspected.scorecard).toBeNull();
    expect(inspected.manifest?.attempts).toHaveLength(1);
    expect(inspected.manifest?.attempts[0]?.scorecard).toBeUndefined();
    expect(readFileSync(manifestPath, "utf8")).toBe(manifestBefore);
    expect(readFileSync(digestPath, "utf8")).toBe(digestBefore);
  });

  test("refuses a malformed stored scorecard with verify.invalid-input instead of a TypeError", () => {
    const f = freshHarness("malformed-scorecard");
    initVerification({ harnessRoot: f.harness, runId: "wf-scorecard", goal: "Synthetic goal." });
    const scorecardFile = writeScorecard(f.root, "scorecard.json", staticOnlyScorecard());
    recordVerification({
      harnessRoot: f.harness,
      runId: "wf-scorecard",
      cp: "CP1",
      cpSha: "sha-1",
      verdict: "on-track",
      scorecardFile,
    });
    const manifestPath = join(f.harness, "evidence", "wf-scorecard", "manifest.json");
    const manifest = JSON.parse(readFileSync(manifestPath, "utf8")) as {
      attempts: Array<{ attempt_id: string; scorecard?: unknown }>;
    };
    manifest.attempts[0]!.scorecard = {};
    writeFileSync(manifestPath, `${JSON.stringify(manifest, null, 2)}\n`, "utf8");

    const err = expectVerificationError(
      () => inspectVerification({ harnessRoot: f.harness, runId: "wf-scorecard" }),
      "verify.invalid-input",
    );
    expect(err.message).toContain("attempt att-001");
    expect(err.message).toContain("malformed scorecard");
    expect(err.details.field).toBe("attempt.scorecard");
  });
});

describe("blind packet scorecard contamination guards", () => {
  test("refuses scorecard observation text markers and scorecard.json basenames", () => {
    const f = freshHarness("contamination-text");
    initVerification({ harnessRoot: f.harness, runId: "wf-scorecard", goal: "Synthetic goal." });
    const markers = [
      "verify-scorecard-v1.0-beta.1",
      "health_pct: 90",
      "Health: 90/100",
    ];
    for (const marker of markers) {
      const err = expectVerificationError(
        () =>
          buildVerificationPacket({
            harnessRoot: f.harness,
            runId: "wf-scorecard",
            cp: "CP1",
            observationText: `12 pass\n0 fail\nexit code 0\n${marker}\n`,
          }),
        "verify.packet-contaminated",
      );
      expect(recoveryText(err)).toContain("mstar verify packet");
      expect(typeof err.details.matched_marker).toBe("string");
    }

    const benign = buildVerificationPacket({
      harnessRoot: f.harness,
      runId: "wf-scorecard",
      cp: "CP1",
      observationText: "12 pass\n0 fail\nexit code 0\nscore_version: check\ncalibration_status: beta\n",
    });
    expect(benign.packet_path).toContain("CP1");

    const scorecardBasename = writeText(
      join(f.root, "scorecard.json"),
      "12 pass\n0 fail\nexit code 0\n",
    );
    const basenameErr = expectVerificationError(
      () =>
        buildVerificationPacket({
          harnessRoot: f.harness,
          runId: "wf-scorecard",
          cp: "CP1",
          observationPath: scorecardBasename,
        }),
      "verify.packet-contaminated",
    );
    expect(recoveryText(basenameErr)).toContain("mstar verify packet");
  });

  test("refuses recordVerification --packet and observation files carrying scorecard markers", () => {
    const packetHarness = freshHarness("contamination-packet");
    initVerification({ harnessRoot: packetHarness.harness, runId: "wf-scorecard", goal: "Synthetic goal." });
    const canonical = buildVerificationPacket({
      harnessRoot: packetHarness.harness,
      runId: "wf-scorecard",
      cp: "CP1",
      observationText: "12 pass\n0 fail\nexit code 0\n",
    });
    writeFileSync(
      canonical.packet_path,
      `${readFileSync(canonical.packet_path, "utf8")}\nHealth: 90/100\n`,
      "utf8",
    );
    const packetErr = expectVerificationError(
      () =>
        recordVerification({
          harnessRoot: packetHarness.harness,
          runId: "wf-scorecard",
          cp: "CP1",
          cpSha: "sha-1",
          verdict: "on-track",
          packetPath: canonical.packet_path,
        }),
      "verify.packet-contaminated",
    );
    expect(recoveryText(packetErr)).toContain("mstar verify packet");

    const obsHarness = freshHarness("contamination-observations");
    initVerification({ harnessRoot: obsHarness.harness, runId: "wf-scorecard", goal: "Synthetic goal." });
    const baseObservation = writeText(join(obsHarness.root, "base-obs.txt"), "baseline output: 200 ok\n");
    const cpObservation = writeText(
      join(obsHarness.root, "cp-obs.txt"),
      "checkpoint output: 200 ok\nhealth_pct: 90\n",
    );
    const obsErr = expectVerificationError(
      () =>
        recordVerification({
          harnessRoot: obsHarness.harness,
          runId: "wf-scorecard",
          cp: "CP1",
          cpSha: "sha-1",
          verdict: "on-track",
          baseObservationPath: baseObservation,
          cpObservationPath: cpObservation,
        }),
      "verify.packet-contaminated",
    );
    expect(recoveryText(obsErr)).toContain("mstar verify packet");
  });
});
