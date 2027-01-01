import { afterEach, describe, expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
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
  const dir = mkdtempSync(join(tmpdir(), `mstar-scorecard-${label}-`));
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

const PNG_1X1 = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=",
  "base64",
);

function writePng(filePath: string): string {
  mkdirSync(dirname(filePath), { recursive: true });
  writeFileSync(filePath, PNG_1X1);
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

function matchClaims(tier: ScorecardClaim["evidence_tier"] = "observed-runtime"): ScorecardClaim[] {
  return [
    claim({ dimension: "goal_attainment", evidence_tier: tier }, "G1"),
    claim({ dimension: "requirement_fidelity", evidence_tier: tier }, "R1"),
    claim({ dimension: "behavior_coverage", evidence_tier: tier }, "B1"),
    claim({ dimension: "scope_discipline", evidence_tier: tier }, "S1"),
  ];
}

function writeScorecard(root: string, name: string, body: unknown): string {
  const filePath = join(root, name);
  writeText(filePath, typeof body === "string" ? body : JSON.stringify(body, null, 2));
  return filePath;
}

function contextualScorecard(overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    claims: matchClaims(),
    coverage: { owed: 4, reached: 4, compared: 4 },
    signals: {},
    over_design_findings: [],
    ...overrides,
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

function writeVisualDesignMetrics(
  harness: string,
  runId: string,
  cpMetrics: Record<string, unknown>,
  prototypeMetrics: Record<string, unknown>,
): void {
  const evidenceRoot = join(harness, "evidence", runId);
  const cpBody = JSON.stringify(cpMetrics, null, 2);
  const protoBody = JSON.stringify(prototypeMetrics, null, 2);
  for (const path of [
    join(evidenceRoot, "cp-1", "att-001", "captures", "design-metrics.json"),
    join(evidenceRoot, "cp-1", "att-001", "design-metrics.json"),
  ]) {
    writeText(path, cpBody);
  }
  for (const path of [
    join(evidenceRoot, "prototype", "att-001", "captures", "design-metrics.json"),
    join(evidenceRoot, "prototype", "att-001", "design-metrics.json"),
  ]) {
    writeText(path, protoBody);
  }
}

describe("recordVerification scorecardFile validation", () => {
  test("refuses symlink, directory, relative, missing, and malformed scorecard files with verify.scorecard-invalid", () => {
    const f = freshHarness("invalid-file");
    initVerification({ harnessRoot: f.harness, runId: "wf-scorecard", goal: "Synthetic goal." });
    const validBody = contextualScorecard();

    const relativeErr = expectVerificationError(
      () =>
        recordVerification({
          harnessRoot: f.harness,
          runId: "wf-scorecard",
          cp: "CP1",
          cpSha: "sha-1",
          verdict: "on-track",
          scorecardFile: "relative/scorecard.json",
        }),
      "verify.scorecard-invalid",
    );
    expect(relativeErr.details.field).toBe("scorecardFile");

    const realFile = writeScorecard(f.root, "real-scorecard.json", validBody);
    const symlinkPath = join(f.root, "link-scorecard.json");
    symlinkSync(realFile, symlinkPath);
    const symlinkErr = expectVerificationError(
      () =>
        recordVerification({
          harnessRoot: f.harness,
          runId: "wf-scorecard",
          cp: "CP1",
          cpSha: "sha-1",
          verdict: "on-track",
          scorecardFile: symlinkPath,
        }),
      "verify.scorecard-invalid",
    );
    expect(symlinkErr.details.field).toBe("scorecardFile");

    const directoryPath = join(f.root, "scorecard-dir");
    mkdirSync(directoryPath, { recursive: true });
    const directoryErr = expectVerificationError(
      () =>
        recordVerification({
          harnessRoot: f.harness,
          runId: "wf-scorecard",
          cp: "CP1",
          cpSha: "sha-1",
          verdict: "on-track",
          scorecardFile: directoryPath,
        }),
      "verify.scorecard-invalid",
    );
    expect(directoryErr.details.field).toBe("scorecardFile");

    const missingErr = expectVerificationError(
      () =>
        recordVerification({
          harnessRoot: f.harness,
          runId: "wf-scorecard",
          cp: "CP1",
          cpSha: "sha-1",
          verdict: "on-track",
          scorecardFile: join(f.root, "missing-scorecard.json"),
        }),
      "verify.scorecard-invalid",
    );
    expect(missingErr.details.field).toBe("scorecardFile");

    const invalidJson = writeScorecard(f.root, "invalid-json.json", "{not-json");
    expectVerificationError(
      () =>
        recordVerification({
          harnessRoot: f.harness,
          runId: "wf-scorecard",
          cp: "CP1",
          cpSha: "sha-1",
          verdict: "on-track",
          scorecardFile: invalidJson,
        }),
      "verify.scorecard-invalid",
    );

    const computed = writeScorecard(f.root, "computed.json", { ...validBody, health_pct: 90 });
    const computedErr = expectVerificationError(
      () =>
        recordVerification({
          harnessRoot: f.harness,
          runId: "wf-scorecard",
          cp: "CP1",
          cpSha: "sha-1",
          verdict: "on-track",
          scorecardFile: computed,
        }),
      "verify.scorecard-invalid",
    );
    expect(computedErr.details.issue_code).toBe("computed-field-supplied");

    const unknownEnum = writeScorecard(f.root, "unknown-enum.json", {
      ...validBody,
      claims: [{ ...matchClaims()[0]!, dimension: "mystery_dimension" }],
    });
    const enumErr = expectVerificationError(
      () =>
        recordVerification({
          harnessRoot: f.harness,
          runId: "wf-scorecard",
          cp: "CP1",
          cpSha: "sha-1",
          verdict: "on-track",
          scorecardFile: unknownEnum,
        }),
      "verify.scorecard-invalid",
    );
    expect(enumErr.details.issue_code).toBe("unknown-enum");

    const duplicate = writeScorecard(f.root, "duplicate-id.json", {
      ...validBody,
      claims: [matchClaims()[0]!, { ...matchClaims()[1]!, id: "G1" }],
      coverage: { owed: 2, reached: 2, compared: 2 },
    });
    const duplicateErr = expectVerificationError(
      () =>
        recordVerification({
          harnessRoot: f.harness,
          runId: "wf-scorecard",
          cp: "CP1",
          cpSha: "sha-1",
          verdict: "on-track",
          scorecardFile: duplicate,
        }),
      "verify.scorecard-invalid",
    );
    expect(duplicateErr.details.issue_code).toBe("duplicate-claim-id");

    const inspected = inspectVerification({ harnessRoot: f.harness, runId: "wf-scorecard" });
    expect(inspected.attempts_count).toBe(0);
  });
});

describe("recordVerification scorecard signal derivation", () => {
  test("derives verdict, surface, and has_prototype from the attempt and manifest, and persists attempt.scorecard", () => {
    const f = freshHarness("derive-context");
    initVerification({ harnessRoot: f.harness, runId: "wf-scorecard", goal: "Synthetic goal." });
    const file = writeScorecard(f.root, "scorecard.json", contextualScorecard());

    const result = recordVerification({
      harnessRoot: f.harness,
      runId: "wf-scorecard",
      cp: "CP1",
      cpSha: "sha-1",
      verdict: "on-track",
      scorecardFile: file,
    });
    const scorecard = result.attempt.scorecard;
    expect(scorecard).toBeDefined();
    expect(scorecard?.score_version).toBe(VERIFICATION_SCORECARD_VERSION);
    expect(scorecard?.calibration_status).toBe(VERIFICATION_SCORECARD_CALIBRATION_STATUS);
    expect(scorecard?.health_pct).toBe(100);
    expect(scorecard?.confidence.pct).toBe(100);
    expect(scorecard?.diagnostics.claim_count).toBe(4);
    expect(scorecard?.input.signals).toMatchObject({
      verdict: "on-track",
      surface: "unspecified",
      has_prototype: false,
    });

    const manifestPath = join(f.harness, "evidence", "wf-scorecard", "manifest.json");
    const persisted = JSON.parse(readFileSync(manifestPath, "utf8")) as {
      attempts: Array<{ scorecard?: { score_version: string; input: { signals: { verdict: string } } } }>;
    };
    expect(persisted.attempts).toHaveLength(1);
    expect(persisted.attempts[0]?.scorecard?.score_version).toBe(VERIFICATION_SCORECARD_VERSION);
    expect(persisted.attempts[0]?.scorecard?.input.signals.verdict).toBe("on-track");
  });

  test("derives has_prototype true when the manifest pins a prototype revision", () => {
    const f = freshHarness("derive-prototype");
    initVerification({
      harnessRoot: f.harness,
      runId: "wf-scorecard",
      goal: "Synthetic goal.",
      prototypeRevision: "proto-1",
    });
    const body = contextualScorecard({
      claims: [
        ...matchClaims(),
        claim(
          {
            dimension: "prototype_fidelity",
            goal_result: "na",
            prototype_result: "match",
            evidence_tier: "visual-paired",
          },
          "P1",
        ),
      ],
      coverage: { owed: 5, reached: 5, compared: 5 },
    });
    const file = writeScorecard(f.root, "scorecard.json", body);
    const result = recordVerification({
      harnessRoot: f.harness,
      runId: "wf-scorecard",
      cp: "CP1",
      cpSha: "sha-1",
      verdict: "on-track",
      scorecardFile: file,
    });
    expect(result.attempt.scorecard?.input.signals.has_prototype).toBe(true);
    expect(result.attempt.scorecard?.dimensions.prototype_fidelity.status).toBe("scored");
    expect(result.attempt.scorecard?.dimensions.prototype_fidelity.score).toBe(100);
  });

  test("rejects explicit signals that conflict with the recorded attempt or manifest", () => {
    const f = freshHarness("signal-mismatch");
    initVerification({ harnessRoot: f.harness, runId: "wf-scorecard", goal: "Synthetic goal." });
    const cases = [
      { signals: { verdict: "impl-drift" } },
      { signals: { surface: "visual" } },
      { signals: { has_prototype: true } },
    ];
    for (const [index, item] of cases.entries()) {
      const file = writeScorecard(
        f.root,
        `mismatch-${index}.json`,
        contextualScorecard({ signals: item.signals }),
      );
      const err = expectVerificationError(
        () =>
          recordVerification({
            harnessRoot: f.harness,
            runId: "wf-scorecard",
            cp: "CP1",
            cpSha: "sha-1",
            verdict: "on-track",
            scorecardFile: file,
          }),
        "verify.scorecard-invalid",
      );
      expect(err.details.issue_code).toBe("signal-mismatch");
    }
    expect(inspectVerification({ harnessRoot: f.harness, runId: "wf-scorecard" }).attempts_count).toBe(0);
  });
});

describe("recordVerification scorecard design-metrics fusion", () => {
  test("fuses evaluated hard failures and advisories with Math.max", () => {
    const cpMetrics = {
      overflow: { scrollWidth: 120, innerWidth: 100 },
      body: { fontSize: 20 },
    };
    const prototypeMetrics = { body: { fontSize: 16 } };
    const baseClaims = [
      claim({ dimension: "goal_attainment" }, "G1"),
      claim({ dimension: "requirement_fidelity" }, "R1"),
      claim(
        {
          dimension: "prototype_fidelity",
          goal_result: "na",
          prototype_result: "match",
          evidence_tier: "visual-paired",
        },
        "P1",
      ),
      claim({ dimension: "behavior_coverage" }, "B1"),
      claim({ dimension: "scope_discipline" }, "S1"),
    ];

    const first = freshHarness("design-metrics-raise");
    initVerification({ harnessRoot: first.harness, runId: "wf-scorecard", surface: "visual", goal: "Synthetic goal." });
    writeVisualDesignMetrics(first.harness, "wf-scorecard", cpMetrics, prototypeMetrics);
    const raisedFile = writeScorecard(
      first.root,
      "scorecard.json",
      {
        claims: baseClaims,
        coverage: { owed: 5, reached: 5, compared: 5 },
        signals: {
          visual_captures_paired: true,
          design_metrics_hard_failures: 0,
          design_metrics_advisories: 0,
        },
        over_design_findings: [],
      },
    );
    const raised = recordVerification({
      harnessRoot: first.harness,
      runId: "wf-scorecard",
      cp: "CP1",
      cpSha: "sha-1",
      verdict: "impl-drift",
      scorecardFile: raisedFile,
    });
    expect(raised.attempt.scorecard?.input.signals.design_metrics_hard_failures).toBe(1);
    expect(raised.attempt.scorecard?.dimensions.prototype_fidelity.status).toBe("scored");
    expect(raised.attempt.scorecard?.dimensions.prototype_fidelity.score).toBe(100 - 40);
    expect(raised.attempt.scorecard?.caps.map((cap) => cap.code)).toContain("design_metrics_hard_failure");
    expect(raised.attempt.scorecard?.confidence.pct).toBeLessThanOrEqual(70);

    const second = freshHarness("design-metrics-max");
    initVerification({ harnessRoot: second.harness, runId: "wf-scorecard", surface: "visual", goal: "Synthetic goal." });
    writeVisualDesignMetrics(second.harness, "wf-scorecard", cpMetrics, prototypeMetrics);
    const maxFile = writeScorecard(
      second.root,
      "scorecard.json",
      {
        claims: baseClaims,
        coverage: { owed: 5, reached: 5, compared: 5 },
        signals: {
          visual_captures_paired: true,
          design_metrics_hard_failures: 2,
          design_metrics_advisories: 2,
        },
        over_design_findings: [],
      },
    );
    const maxed = recordVerification({
      harnessRoot: second.harness,
      runId: "wf-scorecard",
      cp: "CP1",
      cpSha: "sha-1",
      verdict: "impl-drift",
      scorecardFile: maxFile,
    });
    expect(maxed.attempt.scorecard?.input.signals.design_metrics_hard_failures).toBe(2);
    expect(maxed.attempt.scorecard?.input.signals.design_metrics_advisories).toBe(2);
    expect(maxed.attempt.scorecard?.dimensions.prototype_fidelity.score).toBe(100 - 2 * 40);
  });

  test("looks up design-metrics.json under the packet attempt id when recording without --attempt-id", () => {
    const cpMetrics = {
      overflow: { scrollWidth: 120, innerWidth: 100 },
      body: { fontSize: 20 },
    };
    const prototypeMetrics = { body: { fontSize: 16 } };
    const baseClaims = [
      claim({ dimension: "goal_attainment" }, "G1"),
      claim({ dimension: "requirement_fidelity" }, "R1"),
      claim(
        {
          dimension: "prototype_fidelity",
          goal_result: "na",
          prototype_result: "match",
          evidence_tier: "visual-paired",
        },
        "P1",
      ),
      claim({ dimension: "behavior_coverage" }, "B1"),
      claim({ dimension: "scope_discipline" }, "S1"),
    ];
    const scorecardBody = {
      claims: baseClaims,
      coverage: { owed: 5, reached: 5, compared: 5 },
      signals: {
        visual_captures_paired: true,
        design_metrics_hard_failures: 0,
        design_metrics_advisories: 0,
      },
      over_design_findings: [],
    };

    const buildPacket = (harness: string, root: string, label: string): string => {
      initVerification({ harnessRoot: harness, runId: "wf-scorecard", surface: "visual", goal: "Synthetic goal." });
      const observation = writeText(join(root, "obs.txt"), "12 pass\n0 fail\nexit code 0\n");
      const prototypeFile = writeText(join(root, "prototype.html"), "<html>prototype</html>");
      const evidenceRoot = join(harness, "evidence", "wf-scorecard");
      writePng(join(evidenceRoot, "cp-1", "att-002", "captures", "cp.png"));
      writePng(join(evidenceRoot, "prototype", "att-002", "captures", "p1.png"));
      return buildVerificationPacket({
        harnessRoot: harness,
        runId: "wf-scorecard",
        cp: "CP1",
        observationPath: observation,
        attemptId: "att-002",
        prototypeFile,
        prototypeRevision: "p1",
        baseStatus: "feature-absent",
        baseReason: `New UI ${label}`,
      }).packet_path;
    };

    const stale = freshHarness("design-metrics-packet-attempt-stale");
    const stalePacketPath = buildPacket(stale.harness, stale.root, "stale");
    const staleEvidenceRoot = join(stale.harness, "evidence", "wf-scorecard");
    writeText(
      join(staleEvidenceRoot, "cp-1", "att-001", "captures", "design-metrics.json"),
      JSON.stringify(cpMetrics, null, 2),
    );
    writeText(
      join(staleEvidenceRoot, "prototype", "att-001", "captures", "design-metrics.json"),
      JSON.stringify(prototypeMetrics, null, 2),
    );
    const staleScorecard = writeScorecard(stale.root, "scorecard-stale.json", scorecardBody);
    const recorded = recordVerification({
      harnessRoot: stale.harness,
      runId: "wf-scorecard",
      cp: "CP1",
      cpSha: "sha-1",
      verdict: "impl-drift",
      packetPath: stalePacketPath,
      scorecardFile: staleScorecard,
    });
    expect(recorded.attempt.attempt_id).toBe("att-001");
    expect(recorded.attempt.scorecard?.input.signals.design_metrics_hard_failures).toBe(0);
    expect(recorded.attempt.scorecard?.caps.map((cap) => cap.code)).not.toContain("design_metrics_hard_failure");

    const hit = freshHarness("design-metrics-packet-attempt-hit");
    const hitPacketPath = buildPacket(hit.harness, hit.root, "hit");
    const hitEvidenceRoot = join(hit.harness, "evidence", "wf-scorecard");
    writeText(
      join(hitEvidenceRoot, "cp-1", "att-002", "captures", "design-metrics.json"),
      JSON.stringify(cpMetrics, null, 2),
    );
    writeText(
      join(hitEvidenceRoot, "prototype", "att-002", "captures", "design-metrics.json"),
      JSON.stringify(prototypeMetrics, null, 2),
    );
    const hitScorecard = writeScorecard(hit.root, "scorecard-hit.json", scorecardBody);
    const hitRecorded = recordVerification({
      harnessRoot: hit.harness,
      runId: "wf-scorecard",
      cp: "CP1",
      cpSha: "sha-1",
      verdict: "impl-drift",
      packetPath: hitPacketPath,
      scorecardFile: hitScorecard,
    });
    expect(hitRecorded.attempt.attempt_id).toBe("att-001");
    expect(hitRecorded.attempt.scorecard?.input.signals.design_metrics_hard_failures).toBe(1);
    expect(hitRecorded.attempt.scorecard?.caps.map((cap) => cap.code)).toContain("design_metrics_hard_failure");
  });
});

describe("recordVerification scorecard confidence gate", () => {
  test("fails closed on low confidence, missing scorecard, and blocker mismatch without writing the manifest", () => {
    const f = freshHarness("gate-failures");
    initVerification({ harnessRoot: f.harness, runId: "wf-scorecard", goal: "Synthetic goal." });
    const manifestPath = join(f.harness, "evidence", "wf-scorecard", "manifest.json");

    const lowConfidence = writeScorecard(
      f.root,
      "low-confidence.json",
      {
        claims: matchClaims("static-only"),
        coverage: { owed: 4, reached: 4, compared: 4 },
        signals: { surface: "unspecified", verdict: "on-track", shell_less: false },
        over_design_findings: [],
      },
    );
    let before = readFileSync(manifestPath, "utf8");
    const lowErr = expectVerificationError(
      () =>
        recordVerification({
          harnessRoot: f.harness,
          runId: "wf-scorecard",
          cp: "CP1",
          cpSha: "sha-1",
          verdict: "on-track",
          scorecardFile: lowConfidence,
          minConfidence: 80,
        }),
      "verify.confidence-below-floor",
    );
    expect(lowErr.details.gate_code).toBe("confidence-below-min");
    expect(recoveryText(lowErr)).toContain("mstar verify record");
    expect(readFileSync(manifestPath, "utf8")).toBe(before);
    expect(inspectVerification({ harnessRoot: f.harness, runId: "wf-scorecard" }).attempts_count).toBe(0);

    before = readFileSync(manifestPath, "utf8");
    const missingErr = expectVerificationError(
      () =>
        recordVerification({
          harnessRoot: f.harness,
          runId: "wf-scorecard",
          cp: "CP1",
          cpSha: "sha-1",
          verdict: "on-track",
          minConfidence: 0,
        }),
      "verify.confidence-below-floor",
    );
    expect(missingErr.details.gate_code).toBe("missing-scorecard");
    expect(readFileSync(manifestPath, "utf8")).toBe(before);

    const blockerMismatch = writeScorecard(
      f.root,
      "blocker-mismatch.json",
      {
        claims: [
          claim({ dimension: "goal_attainment", goal_result: "mismatch", severity: "blocker" }, "G1"),
          claim({ dimension: "requirement_fidelity" }, "R1"),
          claim({ dimension: "behavior_coverage" }, "B1"),
          claim({ dimension: "scope_discipline" }, "S1"),
        ],
        coverage: { owed: 4, reached: 4, compared: 4 },
        signals: { surface: "unspecified", verdict: "on-track" },
        over_design_findings: [],
      },
    );
    before = readFileSync(manifestPath, "utf8");
    const blockerErr = expectVerificationError(
      () =>
        recordVerification({
          harnessRoot: f.harness,
          runId: "wf-scorecard",
          cp: "CP1",
          cpSha: "sha-1",
          verdict: "on-track",
          scorecardFile: blockerMismatch,
          minConfidence: null,
        }),
      "verify.confidence-below-floor",
    );
    expect(blockerErr.details.gate_code).toBe("blocker-mismatch-override");
    expect(recoveryText(blockerErr)).toContain("mstar verify record");
    expect(readFileSync(manifestPath, "utf8")).toBe(before);
    expect(inspectVerification({ harnessRoot: f.harness, runId: "wf-scorecard" }).attempts_count).toBe(0);

    const advisory = recordVerification({
      harnessRoot: f.harness,
      runId: "wf-scorecard",
      cp: "CP1",
      cpSha: "sha-1",
      verdict: "on-track",
      minConfidence: null,
    });
    expect(advisory.attempt.scorecard).toBeUndefined();
    expect(inspectVerification({ harnessRoot: f.harness, runId: "wf-scorecard" }).attempts_count).toBe(1);
  });

  test("rejects invalid numeric minConfidence with invalid-min-confidence before recording", () => {
    const f = freshHarness("invalid-min-confidence");
    initVerification({ harnessRoot: f.harness, runId: "wf-scorecard", goal: "Synthetic goal." });
    const manifestPath = join(f.harness, "evidence", "wf-scorecard", "manifest.json");
    const file = writeScorecard(f.root, "scorecard.json", contextualScorecard());
    const before = readFileSync(manifestPath, "utf8");
    for (const invalid of [-1, 101, 60.5, Number.NaN]) {
      const err = expectVerificationError(
        () =>
          recordVerification({
            harnessRoot: f.harness,
            runId: "wf-scorecard",
            cp: "CP1",
            cpSha: "sha-1",
            verdict: "on-track",
            scorecardFile: file,
            minConfidence: invalid,
          }),
        "verify.confidence-below-floor",
      );
      expect(err.details.gate_code).toBe("invalid-min-confidence");
    }
    expect(readFileSync(manifestPath, "utf8")).toBe(before);
    expect(inspectVerification({ harnessRoot: f.harness, runId: "wf-scorecard" }).attempts_count).toBe(0);
  });

  test("records non-on-track attempts with a scorecard even when minConfidence would fail", () => {
    const f = freshHarness("non-on-track");
    initVerification({ harnessRoot: f.harness, runId: "wf-scorecard", goal: "Synthetic goal." });
    const file = writeScorecard(
      f.root,
      "static-only.json",
      {
        claims: matchClaims("static-only"),
        coverage: { owed: 4, reached: 4, compared: 4 },
        signals: { shell_less: false },
        over_design_findings: [],
      },
    );
    const result = recordVerification({
      harnessRoot: f.harness,
      runId: "wf-scorecard",
      cp: "CP1",
      cpSha: "sha-1",
      verdict: "impl-drift",
      scorecardFile: file,
      minConfidence: 80,
    });
    expect(result.attempt.verdict).toBe("impl-drift");
    expect(result.attempt.scorecard).toBeDefined();
    expect(result.attempt.scorecard?.input.signals.verdict).toBe("impl-drift");
    expect(result.memo).not.toBeNull();
    expect(inspectVerification({ harnessRoot: f.harness, runId: "wf-scorecard" }).attempts_count).toBe(1);
  });

  test("still validates a provided scorecardFile for non-on-track verdicts", () => {
    const f = freshHarness("non-on-track-invalid");
    initVerification({ harnessRoot: f.harness, runId: "wf-scorecard", goal: "Synthetic goal." });
    const bad = writeScorecard(f.root, "computed.json", { ...contextualScorecard(), health_pct: 50 });
    const err = expectVerificationError(
      () =>
        recordVerification({
          harnessRoot: f.harness,
          runId: "wf-scorecard",
          cp: "CP1",
          cpSha: "sha-1",
          verdict: "evidence-missing",
          scorecardFile: bad,
        }),
      "verify.scorecard-invalid",
    );
    expect(err.details.issue_code).toBe("computed-field-supplied");
  });
});

describe("recordVerification packet attempt_id validation", () => {
  test("rejects a tampered packet header attempt_id path traversal with verify.packet-contaminated", () => {
    const f = freshHarness("packet-attempt-traversal");
    initVerification({ harnessRoot: f.harness, runId: "wf-scorecard", goal: "Synthetic goal." });
    const packet = buildVerificationPacket({
      harnessRoot: f.harness,
      runId: "wf-scorecard",
      cp: "CP1",
      observationText: "12 pass\n0 fail\nexit code 0\n",
    });
    const original = readFileSync(packet.packet_path, "utf8");
    expect(original).toContain("- attempt_id: att-001");
    writeText(packet.packet_path, original.replace("- attempt_id: att-001", "- attempt_id: ../.."));
    const err = expectVerificationError(
      () =>
        recordVerification({
          harnessRoot: f.harness,
          runId: "wf-scorecard",
          cp: "CP1",
          cpSha: "sha-1",
          verdict: "on-track",
          packetPath: packet.packet_path,
        }),
      "verify.packet-contaminated",
    );
    expect(err.message).toContain("attempt_id");
    expect(err.details.recovery).toBeTruthy();
    expect(inspectVerification({ harnessRoot: f.harness, runId: "wf-scorecard" }).attempts_count).toBe(0);
  });
});

