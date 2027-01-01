import { afterEach, describe, expect, test } from "bun:test";
import { rmSync } from "node:fs";
import {
  SCORECARD_CONFIDENCE_CAPS,
  VERIFICATION_SCORECARD_CALIBRATION_STATUS,
  VERIFICATION_SCORECARD_VERSION,
} from "@mstar-harness/engine/run";
import type { RunningView } from "../src/view/server";
import {
  field,
  makeHarnessDir,
  openViewSession,
  sessionRequest,
  writeFile,
  type RawResponse,
} from "./view.test-support.js";

const cleanup: string[] = [];
const running: RunningView[] = [];

afterEach(async () => {
  for (const view of running.splice(0)) {
    try {
      await view.close();
    } catch {
    }
  }
  for (const dir of cleanup.splice(0)) rmSync(dir, { recursive: true, force: true });
});

const PREVIOUS_HEALTH = 72;
const PREVIOUS_CONFIDENCE = 80;
const LATEST_HEALTH = 84;
const LATEST_CONFIDENCE = 88;

const SIGNALS = {
  surface: "visual",
  verdict: "on-track",
  packet_truncated: false,
  shell_less: false,
  visual_captures_paired: true,
  design_metrics_hard_failures: 0,
  design_metrics_advisories: 0,
  has_prototype: false,
};

function claimsFixture(): Record<string, unknown>[] {
  return [
    {
      id: "C-001",
      goal_item: "G1",
      dimension: "goal_attainment",
      goal_result: "match",
      prototype_result: "na",
      severity: "blocker",
      evidence_tier: "observed-runtime",
      pointer: "evidence/scorecard-readback.md#health-confidence",
    },
    {
      id: "C-002",
      goal_item: "G2",
      dimension: "requirement_fidelity",
      goal_result: "match",
      prototype_result: "na",
      severity: "major",
      evidence_tier: "durable-readback",
      pointer: "evidence/dimension-map.json#weights",
    },
    {
      id: "C-003",
      goal_item: "G3",
      dimension: "behavior_coverage",
      goal_result: "match",
      prototype_result: "na",
      severity: "major",
      evidence_tier: "observed-runtime",
      pointer: "evidence/anti-dilution-replay.md#cp4",
    },
  ];
}

function scorecard(overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    score_version: VERIFICATION_SCORECARD_VERSION,
    calibration_status: VERIFICATION_SCORECARD_CALIBRATION_STATUS,
    health_pct: PREVIOUS_HEALTH,
    limiting_dimension: "goal_attainment",
    dimensions: {
      goal_attainment: { status: "scored", score: PREVIOUS_HEALTH, weight: 30 },
      requirement_fidelity: { status: "scored", score: 90, weight: 20 },
      prototype_fidelity: { status: "scored", score: 90, weight: 20 },
      behavior_coverage: { status: "scored", score: 90, weight: 20 },
      scope_discipline: { status: "scored", score: 100, weight: 10 },
    },
    confidence: {
      pct: PREVIOUS_CONFIDENCE,
      tier: "high",
      weighted_pct: PREVIOUS_CONFIDENCE,
      factors: [
        { name: "coverage", weight: 30, raw_pct: 80, weighted_points: 2400 },
        { name: "evidence_tier", weight: 30, raw_pct: 90, weighted_points: 2700 },
        { name: "packet_integrity", weight: 20, raw_pct: 100, weighted_points: 2000 },
        { name: "surface_parity", weight: 20, raw_pct: 100, weighted_points: 2000 },
      ],
    },
    caps: [],
    coverage: { owed: 10, reached: 8, compared: 8, pct: 80 },
    diagnostics: {
      claim_count: 3,
      missing_material_count: 0,
      blocker_mismatch_count: 0,
      has_abstained_dimension: false,
      weighted_mean_pct: 90,
      min_active_scored_dim: PREVIOUS_HEALTH,
      sufficiency_ceiling: 100,
    },
    input: {
      claims: claimsFixture(),
      coverage: { owed: 10, reached: 8, compared: 8 },
      signals: { ...SIGNALS },
      over_design_findings: [],
    },
    ...overrides,
  };
}

const PREVIOUS_SCORECARD = scorecard();

const LATEST_SCORECARD = scorecard({
  health_pct: LATEST_HEALTH,
  limiting_dimension: "requirement_fidelity",
  dimensions: {
    goal_attainment: { status: "scored", score: 100, weight: 30 },
    requirement_fidelity: { status: "abstained", score: null, weight: 20 },
    prototype_fidelity: { status: "na", score: null, weight: 20 },
    behavior_coverage: { status: "scored", score: 95, weight: 20 },
    scope_discipline: { status: "scored", score: 100, weight: 10 },
  },
  confidence: {
    pct: LATEST_CONFIDENCE,
    tier: "high",
    weighted_pct: LATEST_CONFIDENCE,
    factors: [
      { name: "coverage", weight: 30, raw_pct: 66, weighted_points: 1980 },
      { name: "evidence_tier", weight: 30, raw_pct: 95, weighted_points: 2850 },
      { name: "packet_integrity", weight: 20, raw_pct: 100, weighted_points: 2000 },
      { name: "surface_parity", weight: 20, raw_pct: 100, weighted_points: 2000 },
    ],
  },
  caps: [
    {
      code: "missing_claims",
      ceiling: SCORECARD_CONFIDENCE_CAPS.missing_claims,
      detail: "1 material claim(s) missing",
    },
    {
      code: "abstained_dimension",
      ceiling: SCORECARD_CONFIDENCE_CAPS.abstained_dimension,
      detail: "one or more dimensions are abstained",
    },
  ],
  coverage: { owed: 12, reached: 9, compared: 8, pct: 66 },
  diagnostics: {
    claim_count: 4,
    missing_material_count: 1,
    blocker_mismatch_count: 0,
    has_abstained_dimension: true,
    weighted_mean_pct: 95,
    min_active_scored_dim: 95,
    sufficiency_ceiling: 60,
  },
  input: {
    claims: claimsFixture(),
    coverage: { owed: 12, reached: 9, compared: 8 },
    signals: { ...SIGNALS, verdict: "evidence-missing" },
    over_design_findings: [{ severity: "minor", pointer: "src/extra.ts", summary: "extra surface" }],
  },
});

const EXPECTED_DELTA = {
  health_delta: LATEST_HEALTH - PREVIOUS_HEALTH,
  confidence_delta: LATEST_CONFIDENCE - PREVIOUS_CONFIDENCE,
};

function asRecord(value: unknown, label: string): Record<string, unknown> {
  if (value === null || typeof value !== "object" || Array.isArray(value)) {
    throw new Error(`expected object for ${label}`);
  }
  return value as Record<string, unknown>;
}

function packetsFrom(res: RawResponse): unknown[] {
  const packets = field(JSON.parse(res.body), "packets");
  if (!Array.isArray(packets)) throw new Error("expected packets array");
  return packets;
}

function packetByBundle(packets: unknown[], bundleId: string): Record<string, unknown> {
  const packet = packets.find((entry) => field(entry, "bundleId") === bundleId);
  if (packet === undefined) throw new Error(`missing packet ${bundleId}`);
  return asRecord(packet, `packet ${bundleId}`);
}

function evidenceOf(packet: Record<string, unknown>): Record<string, unknown> {
  return asRecord(field(packet, "evidence"), "packet.evidence");
}

async function fetchPackets(harnessDir: string): Promise<unknown[]> {
  const opened = await openViewSession(running, {
    harnessDir,
    port: 0,
    bind: "127.0.0.1",
    lang: "en",
  });
  expect(opened.shell.status).toBe(200);
  const res = await sessionRequest(opened, { path: "/api/packets" });
  expect(res.status).toBe(200);
  return packetsFrom(res);
}

describe("view evidence scorecard projection", () => {
  test("projects latest scored scorecard, latestAttempt and delta across an unscored middle attempt", async () => {
    const harnessDir = makeHarnessDir("mstar-view-scorecard-", cleanup);
    writeFile(harnessDir, "evidence/ev-scorecard/digest.md", "# Verification Digest\n");
    writeFile(
      harnessDir,
      "evidence/ev-scorecard/manifest.json",
      JSON.stringify(
        {
          version: 1,
          run_id: "ev-scorecard",
          plan_id: "plan-scorecard",
          plan_path: ".mstar/plans/plan-scorecard.md",
          verification_surface: "visual",
          verification_cadence: "async-sidecar",
          verdict: "on-track",
          goal_contract_revision: "r2",
          prototype_revision: "p1",
          base_sha: "4e8a91c",
          base_status: "captured",
          declared_checkpoints: ["CP1", "CP2", "CP3"],
          attempts: [
            {
              attempt_id: "att-1",
              cp: "CP1",
              cp_sha: "aaa1111",
              verdict: "on-track",
              recorded_at: "2027-01-01T01:00:00Z",
              scorecard: PREVIOUS_SCORECARD,
            },
            {
              attempt_id: "att-2",
              cp: "CP2",
              cp_sha: "bbb2222",
              verdict: "on-track",
              recorded_at: "2027-01-01T02:00:00Z",
            },
            {
              attempt_id: "att-3",
              cp: "CP3",
              cp_sha: "ccc3333",
              verdict: "evidence-missing",
              recorded_at: "2027-01-01T03:00:00Z",
              scorecard: LATEST_SCORECARD,
            },
          ],
          memos: [{ memo_id: "memo-open", status: "open" }],
          updated_at: "2027-01-01T03:00:00Z",
        },
        null,
        2,
      ),
    );

    const packets = await fetchPackets(harnessDir);
    const evidence = evidenceOf(packetByBundle(packets, "evidence:ev-scorecard"));

    expect(evidence.verdict).toBe("on-track");
    expect(evidence.verificationSurface).toBe("visual");
    expect(evidence.verificationCadence).toBe("async-sidecar");
    expect(evidence.baseSha).toBe("4e8a91c");
    expect(evidence.baseStatus).toBe("captured");
    expect(evidence.checkpoints).toEqual(["CP1", "CP2", "CP3"]);
    expect(evidence.latestCheckpoint).toBe("CP3");
    expect(evidence.openMemoCount).toBe(1);
    expect(evidence.goalContractRevision).toBe("r2");
    expect(evidence.prototypeRevision).toBe("p1");
    expect(evidence.planPath).toBe(".mstar/plans/plan-scorecard.md");

    expect(evidence.latestAttempt).toEqual({
      attempt_id: "att-3",
      cp: "CP3",
      cp_sha: "ccc3333",
      verdict: "evidence-missing",
      recorded_at: "2027-01-01T03:00:00Z",
    });

    const projected = asRecord(evidence.scorecard, "evidence.scorecard");
    expect(projected.attempt_id).toBe("att-3");
    expect(projected.cp).toBe("CP3");
    expect(projected.cp_sha).toBe("ccc3333");
    expect(projected.verdict).toBe("evidence-missing");
    expect(projected.recorded_at).toBe("2027-01-01T03:00:00Z");
    expect(projected.score_version).toBe(VERIFICATION_SCORECARD_VERSION);
    expect(projected.calibration_status).toBe(VERIFICATION_SCORECARD_CALIBRATION_STATUS);
    expect(projected.health_pct).toBe(LATEST_SCORECARD.health_pct);
    expect(projected.limiting_dimension).toBe(LATEST_SCORECARD.limiting_dimension);
    expect(projected.dimensions).toEqual(LATEST_SCORECARD.dimensions);
    expect(projected.confidence).toEqual(LATEST_SCORECARD.confidence);
    expect(projected.caps).toEqual(LATEST_SCORECARD.caps);
    expect(projected.coverage).toEqual(LATEST_SCORECARD.coverage);
    expect(projected.diagnostics).toEqual(LATEST_SCORECARD.diagnostics);
    expect(projected.input).toEqual(LATEST_SCORECARD.input);
    expect(projected.delta).toEqual(EXPECTED_DELTA);

    const claims = field(asRecord(projected.input, "scorecard.input"), "claims");
    expect(Array.isArray(claims)).toBe(true);
    expect((claims as unknown[]).length).toBe(claimsFixture().length);
    expect(field((claims as unknown[])[0], "pointer")).toBe("evidence/scorecard-readback.md#health-confidence");
  });

  test("legacy manifest without scorecards returns scorecard null and keeps existing evidence fields", async () => {
    const harnessDir = makeHarnessDir("mstar-view-scorecard-legacy-", cleanup);
    writeFile(harnessDir, "evidence/ev-legacy/digest.md", "# Legacy Digest\n");
    writeFile(
      harnessDir,
      "evidence/ev-legacy/manifest.json",
      JSON.stringify(
        {
          version: 1,
          run_id: "ev-legacy",
          plan_id: "plan-legacy",
          verification_surface: "behavioral",
          verification_cadence: "sync-checkpoint",
          verdict: "on-track",
          goal_contract_revision: "r1",
          prototype_revision: "p0",
          base_sha: "9b17c4a",
          base_status: "captured",
          declared_checkpoints: ["CP1", "CP2"],
          attempts: [
            {
              attempt_id: "att-legacy-1",
              cp: "CP1",
              cp_sha: "1111aaa",
              verdict: "on-track",
              recorded_at: "2026-12-01T01:00:00Z",
            },
            {
              attempt_id: "att-legacy-2",
              cp: "CP2",
              cp_sha: "2222bbb",
              verdict: "on-track",
              recorded_at: "2026-12-01T02:00:00Z",
            },
          ],
          memos: [{ memo_id: "memo-legacy-open", status: "open" }],
          updated_at: "2026-12-01T02:00:00Z",
        },
        null,
        2,
      ),
    );

    const packets = await fetchPackets(harnessDir);
    const evidence = evidenceOf(packetByBundle(packets, "evidence:ev-legacy"));
    expect(evidence.verdict).toBe("on-track");
    expect(evidence.latestCheckpoint).toBe("CP2");
    expect(evidence.baseStatus).toBe("captured");
    expect(evidence.baseSha).toBe("9b17c4a");
    expect(evidence.openMemoCount).toBe(1);
    expect(evidence.checkpoints).toEqual(["CP1", "CP2"]);
    expect(evidence.scorecard).toBeNull();
    expect(evidence.latestAttempt).toEqual({
      attempt_id: "att-legacy-2",
      cp: "CP2",
      cp_sha: "2222bbb",
      verdict: "on-track",
      recorded_at: "2026-12-01T02:00:00Z",
    });
  });

  test("malformed scorecard shapes are skipped safely without throwing or changing existing evidence fields", async () => {
    const harnessDir = makeHarnessDir("mstar-view-scorecard-malformed-", cleanup);
    writeFile(harnessDir, "evidence/ev-malformed/digest.md", "# Malformed Digest\n");
    const missingDimensions = scorecard();
    delete missingDimensions.dimensions;
    writeFile(
      harnessDir,
      "evidence/ev-malformed/manifest.json",
      JSON.stringify(
        {
          version: 1,
          run_id: "ev-malformed",
          plan_id: "plan-malformed",
          verification_surface: "visual",
          verification_cadence: "async-sidecar",
          verdict: "prototype-drift",
          base_sha: "7777abc",
          base_status: "captured",
          declared_checkpoints: ["CP1", "CP2"],
          attempts: [
            {
              attempt_id: "att-bad-1",
              cp: "CP1",
              cp_sha: "bad1111",
              verdict: "prototype-drift",
              recorded_at: "2027-01-01T01:00:00Z",
              scorecard: {},
            },
            {
              attempt_id: "att-bad-2",
              cp: "CP2",
              cp_sha: "bad2222",
              verdict: "prototype-drift",
              recorded_at: "2027-01-01T02:00:00Z",
              scorecard: missingDimensions,
            },
          ],
          memos: [],
          updated_at: "2027-01-01T02:00:00Z",
        },
        null,
        2,
      ),
    );

    const packets = await fetchPackets(harnessDir);
    const evidence = evidenceOf(packetByBundle(packets, "evidence:ev-malformed"));
    expect(evidence.verdict).toBe("prototype-drift");
    expect(evidence.latestCheckpoint).toBe("CP2");
    expect(evidence.baseStatus).toBe("captured");
    expect(evidence.baseSha).toBe("7777abc");
    expect(evidence.openMemoCount).toBe(0);
    expect(evidence.latestAttempt).toEqual({
      attempt_id: "att-bad-2",
      cp: "CP2",
      cp_sha: "bad2222",
      verdict: "prototype-drift",
      recorded_at: "2027-01-01T02:00:00Z",
    });
    expect(evidence.scorecard).toBeNull();
  });

  test("malformed scorecards between scored attempts are skipped for selection and delta", async () => {
    const harnessDir = makeHarnessDir("mstar-view-scorecard-mixed-", cleanup);
    writeFile(harnessDir, "evidence/ev-mixed/digest.md", "# Mixed Digest\n");
    const missingDimensions = scorecard();
    delete missingDimensions.dimensions;
    writeFile(
      harnessDir,
      "evidence/ev-mixed/manifest.json",
      JSON.stringify(
        {
          version: 1,
          run_id: "ev-mixed",
          plan_id: "plan-mixed",
          verification_surface: "visual",
          verification_cadence: "async-sidecar",
          verdict: "on-track",
          base_status: "captured",
          declared_checkpoints: ["CP1", "CP2", "CP3", "CP4"],
          attempts: [
            {
              attempt_id: "att-1",
              cp: "CP1",
              cp_sha: "aaa1111",
              verdict: "on-track",
              recorded_at: "2027-01-01T01:00:00Z",
              scorecard: PREVIOUS_SCORECARD,
            },
            {
              attempt_id: "att-2",
              cp: "CP2",
              cp_sha: "bbb2222",
              verdict: "on-track",
              recorded_at: "2027-01-01T02:00:00Z",
              scorecard: {},
            },
            {
              attempt_id: "att-3",
              cp: "CP3",
              cp_sha: "ccc3333",
              verdict: "on-track",
              recorded_at: "2027-01-01T03:00:00Z",
              scorecard: missingDimensions,
            },
            {
              attempt_id: "att-4",
              cp: "CP4",
              cp_sha: "ddd4444",
              verdict: "evidence-missing",
              recorded_at: "2027-01-01T04:00:00Z",
              scorecard: LATEST_SCORECARD,
            },
          ],
          memos: [],
        },
        null,
        2,
      ),
    );

    const packets = await fetchPackets(harnessDir);
    const evidence = evidenceOf(packetByBundle(packets, "evidence:ev-mixed"));
    expect(evidence.latestCheckpoint).toBe("CP4");
    const projected = asRecord(evidence.scorecard, "evidence.scorecard");
    expect(projected.attempt_id).toBe("att-4");
    expect(projected.cp).toBe("CP4");
    expect(projected.cp_sha).toBe("ddd4444");
    expect(projected.health_pct).toBe(LATEST_SCORECARD.health_pct);
    expect(projected.delta).toEqual(EXPECTED_DELTA);
  });

  test("nested input malformation (claims [null], invalid signals) is skipped safely without throwing", async () => {
    const harnessDir = makeHarnessDir("mstar-view-scorecard-nested-", cleanup);
    writeFile(harnessDir, "evidence/ev-nested/digest.md", "# Nested Digest\n");
    const nullClaim = scorecard({
      input: {
        claims: [null],
        coverage: { owed: 10, reached: 8, compared: 8 },
        signals: { ...SIGNALS },
        over_design_findings: [],
      },
    });
    const badSignals = scorecard({
      input: {
        claims: claimsFixture(),
        coverage: { owed: 10, reached: 8, compared: 8 },
        signals: { ...SIGNALS, visual_captures_paired: "yes" },
        over_design_findings: [],
      },
    });
    writeFile(
      harnessDir,
      "evidence/ev-nested/manifest.json",
      JSON.stringify(
        {
          version: 1,
          run_id: "ev-nested",
          plan_id: "plan-nested",
          verification_surface: "visual",
          verification_cadence: "async-sidecar",
          verdict: "on-track",
          base_sha: "8888def",
          base_status: "captured",
          declared_checkpoints: ["CP1", "CP2", "CP3"],
          attempts: [
            {
              attempt_id: "att-1",
              cp: "CP1",
              cp_sha: "eee5555",
              verdict: "on-track",
              recorded_at: "2027-01-01T01:00:00Z",
              scorecard: PREVIOUS_SCORECARD,
            },
            {
              attempt_id: "att-2",
              cp: "CP2",
              cp_sha: "bad1111",
              verdict: "on-track",
              recorded_at: "2027-01-01T02:00:00Z",
              scorecard: nullClaim,
            },
            {
              attempt_id: "att-3",
              cp: "CP3",
              cp_sha: "fff6666",
              verdict: "evidence-missing",
              recorded_at: "2027-01-01T03:00:00Z",
              scorecard: badSignals,
            },
          ],
          memos: [{ memo_id: "memo-nested-open", status: "open" }],
          updated_at: "2027-01-01T03:00:00Z",
        },
        null,
        2,
      ),
    );

    const packets = await fetchPackets(harnessDir);
    const evidence = evidenceOf(packetByBundle(packets, "evidence:ev-nested"));
    expect(evidence.verdict).toBe("on-track");
    expect(evidence.latestCheckpoint).toBe("CP3");
    expect(evidence.baseStatus).toBe("captured");
    expect(evidence.baseSha).toBe("8888def");
    expect(evidence.openMemoCount).toBe(1);
    expect(evidence.checkpoints).toEqual(["CP1", "CP2", "CP3"]);
    expect(evidence.latestAttempt).toEqual({
      attempt_id: "att-3",
      cp: "CP3",
      cp_sha: "fff6666",
      verdict: "evidence-missing",
      recorded_at: "2027-01-01T03:00:00Z",
    });
    const projected = asRecord(evidence.scorecard, "evidence.scorecard");
    expect(projected.attempt_id).toBe("att-1");
    expect(projected.cp).toBe("CP1");
    expect(projected.health_pct).toBe(PREVIOUS_HEALTH);
    expect(projected.input).toEqual(PREVIOUS_SCORECARD.input);
    expect(projected.delta).toBeNull();
  });
});
