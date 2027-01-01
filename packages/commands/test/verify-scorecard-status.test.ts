import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import {
  VERIFICATION_SCORECARD_CALIBRATION_STATUS,
  VERIFICATION_SCORECARD_VERSION,
  type ScorecardClaim,
} from "@mstar-harness/engine/run";
import { executeCommand } from "../src/index.js";
import type { CommandEnvelope, InvocationContext } from "../src/types.js";

const tempDirs: string[] = [];
let savedProcessLang: string | undefined;
let savedHome: string | undefined;

beforeEach(() => {
  savedProcessLang = process.env.MSTAR_PROCESS_LANG;
  savedHome = process.env.HOME;
  delete process.env.MSTAR_PROCESS_LANG;
  const home = realpathSync(mkdtempSync(path.join(os.tmpdir(), "mstar-scorecard-status-home-")));
  tempDirs.push(home);
  process.env.HOME = home;
});

afterEach(() => {
  if (savedProcessLang === undefined) delete process.env.MSTAR_PROCESS_LANG;
  else process.env.MSTAR_PROCESS_LANG = savedProcessLang;
  if (savedHome === undefined) delete process.env.HOME;
  else process.env.HOME = savedHome;
  for (const dir of tempDirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

function writeText(filePath: string, content: string): string {
  mkdirSync(path.dirname(filePath), { recursive: true });
  writeFileSync(filePath, content, "utf8");
  return filePath;
}

function fixture(): { root: string; harness: string } {
  const root = mkdtempSync(path.join(os.tmpdir(), "mstar-verify-scorecard-status-cli-"));
  tempDirs.push(root);
  return { root, harness: path.join(root, ".mstar") };
}

function invocation(cwd: string): InvocationContext {
  return {
    cwd,
    controlRoot: null,
    versions: { engine: null, cli: "test", plugin: null, host: null, platform: "test" },
    signal: new AbortController().signal,
    effects: {
      async readInput() { return ""; },
      async spawn() { throw new Error("verify verbs must not spawn a process"); },
      async startView() { throw new Error("viewer is unavailable in this test"); },
      async openBrowser() { throw new Error("browser is unavailable in this test"); },
      writeStderr() {},
    },
  };
}

function recoveryOf(envelope: CommandEnvelope): string {
  if ("recovery" in envelope && typeof envelope.recovery === "string") return envelope.recovery;
  if ("details" in envelope && envelope.details !== null && typeof envelope.details === "object") {
    const recovery = (envelope.details as Record<string, unknown>).recovery;
    if (typeof recovery === "string") return recovery;
  }
  return "";
}

function dataOf(envelope: CommandEnvelope): Record<string, unknown> {
  if (!("data" in envelope) || envelope.data === null || typeof envelope.data !== "object" || Array.isArray(envelope.data)) {
    return {};
  }
  return envelope.data as Record<string, unknown>;
}

function detailsOf(envelope: CommandEnvelope): Record<string, unknown> {
  if (!("details" in envelope) || envelope.details === null || typeof envelope.details !== "object" || Array.isArray(envelope.details)) {
    return {};
  }
  return envelope.details as Record<string, unknown>;
}

function expectRefusal(envelope: CommandEnvelope, code: string, expectedRecovery: string[] = []): string {
  expect(envelope.status).toBe("refused");
  expect(envelope.code).toBe(code);
  expect(envelope.exitCode).toBe(1);
  const recovery = recoveryOf(envelope);
  for (const fragment of expectedRecovery) expect(recovery).toContain(fragment);
  return recovery;
}

type StatusScorecard = {
  attempt_id: string;
  cp: string;
  cp_sha: string;
  score_version: string;
  calibration_status: string;
  health_pct: number;
  limiting_dimension: string | null;
  dimensions: Record<string, { status: string; score: number | null; weight: number }>;
  confidence: { pct: number; tier: string };
  caps: string[];
  coverage: { owed: number; reached: number; compared: number; pct: number };
  delta: { health_delta: number; confidence_delta: number } | null;
};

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

function scorecardBody(overrides: {
  tier?: ScorecardClaim["evidence_tier"];
  requirementMissing?: boolean;
  reached?: number;
} = {}): {
  claims: ScorecardClaim[];
  coverage: { owed: number; reached: number; compared: number };
  signals: Record<string, unknown>;
  over_design_findings: unknown[];
} {
  const tier = overrides.tier ?? "observed-runtime";
  return {
    claims: [
      claim({ dimension: "goal_attainment", evidence_tier: tier }, "G1"),
      claim(
        {
          dimension: "requirement_fidelity",
          evidence_tier: tier,
          ...(overrides.requirementMissing === true ? { goal_result: "missing", severity: "minor" } : {}),
        },
        "R1",
      ),
      claim({ dimension: "behavior_coverage", evidence_tier: tier }, "B1"),
      claim({ dimension: "scope_discipline", evidence_tier: tier }, "S1"),
    ],
    coverage: { owed: 4, reached: overrides.reached ?? 4, compared: overrides.reached ?? 4 },
    signals: { surface: "unspecified", verdict: "on-track", shell_less: false },
    over_design_findings: [],
  };
}

function writeScorecard(root: string, name: string, body: unknown): string {
  return writeText(path.join(root, name), JSON.stringify(body, null, 2));
}

describe("verify.status scorecard CLI contract", () => {
  test("returns the latest scorecard summary and delta across scored attempts", async () => {
    const f = fixture();
    const ctx = invocation(f.root);
    const run = "wf-scorecard";
    const firstFile = writeScorecard(f.root, "scorecard-1.json", scorecardBody({ tier: "static-only" }));
    const first = await executeCommand("verify.record", {
      run,
      cp: "CP1",
      cpSha: "sha-1",
      verdict: "on-track",
      scorecardFile: firstFile,
      harness: f.harness,
    }, ctx);
    expect(first.status).toBe("ok");

    const firstStatus = await executeCommand("verify.status", { run, harness: f.harness }, ctx);
    expect(firstStatus.status).toBe("ok");
    const firstSummary = dataOf(firstStatus).scorecard as StatusScorecard | null;
    expect(firstSummary).not.toBeNull();
    expect(firstSummary).toMatchObject({
      cp: "CP1",
      cp_sha: "sha-1",
      score_version: VERIFICATION_SCORECARD_VERSION,
      calibration_status: VERIFICATION_SCORECARD_CALIBRATION_STATUS,
      health_pct: 100,
      limiting_dimension: "goal_attainment",
      confidence: { pct: 60, tier: "medium" },
      caps: ["shell_less_or_static_only"],
      coverage: { owed: 4, reached: 4, compared: 4, pct: 100 },
      delta: null,
    });
    expect(firstSummary?.dimensions.goal_attainment).toMatchObject({ status: "scored", score: 100, weight: 30 });
    expect(typeof firstSummary?.attempt_id).toBe("string");

    const secondFile = writeScorecard(
      f.root,
      "scorecard-2.json",
      scorecardBody({ requirementMissing: true, reached: 3 }),
    );
    const second = await executeCommand("verify.record", {
      run,
      cp: "CP1",
      cpSha: "sha-2",
      verdict: "on-track",
      scorecardFile: secondFile,
      harness: f.harness,
    }, ctx);
    expect(second.status).toBe("ok");

    const secondStatus = await executeCommand("verify.status", { run, harness: f.harness }, ctx);
    expect(secondStatus.status).toBe("ok");
    const secondSummary = dataOf(secondStatus).scorecard as StatusScorecard | null;
    expect(secondSummary).not.toBeNull();
    expect(secondSummary).toMatchObject({
      cp: "CP1",
      cp_sha: "sha-2",
      score_version: VERIFICATION_SCORECARD_VERSION,
      calibration_status: VERIFICATION_SCORECARD_CALIBRATION_STATUS,
      health_pct: 90,
      limiting_dimension: "requirement_fidelity",
      confidence: { pct: 90, tier: "high" },
      caps: [],
      coverage: { owed: 4, reached: 3, compared: 3, pct: 75 },
      delta: { health_delta: -10, confidence_delta: 30 },
    });
    expect(secondSummary?.attempt_id).not.toBe(firstSummary?.attempt_id);
    expect(secondSummary?.dimensions.requirement_fidelity).toMatchObject({ status: "scored", score: 90, weight: 20 });
  });

  test("returns scorecard null for historical manifests without scorecard and does not rewrite them", async () => {
    const f = fixture();
    const ctx = invocation(f.root);
    const run = "wf-scorecard-history";
    const init = await executeCommand("verify.init", { run, goal: "Synthetic goal.", harness: f.harness }, ctx);
    expect(init.status).toBe("ok");
    const record = await executeCommand("verify.record", {
      run,
      cp: "CP1",
      cpSha: "sha-1",
      verdict: "on-track",
      summary: "historical attempt without scorecard",
      harness: f.harness,
    }, ctx);
    expect(record.status).toBe("ok");
    const manifestPath = path.join(f.harness, "evidence", run, "manifest.json");
    const before = readFileSync(manifestPath, "utf8");

    const status = await executeCommand("verify.status", { run, harness: f.harness }, ctx);
    expect(status.status).toBe("ok");
    const data = dataOf(status);
    expect(data.scorecard).toBeNull();
    expect(data.attempts_count).toBe(1);
    expect(readFileSync(manifestPath, "utf8")).toBe(before);
  });

  test("refuses a malformed stored scorecard with verify.invalid-input instead of crashing", async () => {
    const f = fixture();
    const ctx = invocation(f.root);
    const run = "wf-scorecard-malformed";
    const scorecardFile = writeScorecard(f.root, "scorecard.json", scorecardBody());
    const recorded = await executeCommand("verify.record", {
      run,
      cp: "CP1",
      cpSha: "sha-1",
      verdict: "on-track",
      scorecardFile,
      harness: f.harness,
    }, ctx);
    expect(recorded.status).toBe("ok");
    const manifestPath = path.join(f.harness, "evidence", run, "manifest.json");
    const manifest = JSON.parse(readFileSync(manifestPath, "utf8")) as {
      attempts: Array<{ attempt_id: string; scorecard?: unknown }>;
    };
    manifest.attempts[0]!.scorecard = {};
    writeFileSync(manifestPath, `${JSON.stringify(manifest, null, 2)}\n`, "utf8");

    const malformedStatus = await executeCommand("verify.status", { run, harness: f.harness }, ctx);
    expectRefusal(malformedStatus, "verify.invalid-input");
  });

  test("refuses blind packet observations and scorecard.json files carrying scorecard markers", async () => {
    const f = fixture();
    const ctx = invocation(f.root);
    const markers = [
      "verify-scorecard-v1.0-beta.1",
      "health_pct: 90",
      "Health: 90/100",
    ];
    for (const [index, marker] of markers.entries()) {
      const res = await executeCommand("verify.packet", {
        run: `wf-scorecard-packet-${index}`,
        cp: "CP1",
        observationText: `12 pass\n0 fail\nexit code 0\n${marker}\n`,
        harness: f.harness,
      }, ctx);
      expectRefusal(res, "verify.packet-contaminated", ["mstar verify packet"]);
      expect(typeof detailsOf(res).matched_marker).toBe("string");
    }

    const benignRes = await executeCommand("verify.packet", {
      run: "wf-scorecard-packet-benign",
      cp: "CP1",
      observationText: "12 pass\n0 fail\nexit code 0\nscore_version: check\ncalibration_status: beta\n",
      harness: f.harness,
    }, ctx);
    expect(benignRes.status).toBe("ok");

    const scorecardBasename = writeText(
      path.join(f.root, "scorecard.json"),
      "12 pass\n0 fail\nexit code 0\n",
    );
    const basenameRes = await executeCommand("verify.packet", {
      run: "wf-scorecard-basename",
      cp: "CP1",
      observation: scorecardBasename,
      harness: f.harness,
    }, ctx);
    expectRefusal(basenameRes, "verify.packet-contaminated", ["mstar verify packet"]);

    const packetRes = await executeCommand("verify.packet", {
      run: "wf-scorecard-tampered",
      cp: "CP1",
      observationText: "12 pass\n0 fail\nexit code 0\n",
      harness: f.harness,
    }, ctx);
    expect(packetRes.status).toBe("ok");
    const packetPath = String(dataOf(packetRes).packet_path);
    writeFileSync(packetPath, `${readFileSync(packetPath, "utf8")}\nHealth: 90/100\n`, "utf8");
    const tamperedRes = await executeCommand("verify.record", {
      run: "wf-scorecard-tampered",
      cp: "CP1",
      verdict: "on-track",
      packet: packetPath,
      harness: f.harness,
    }, ctx);
    expectRefusal(tamperedRes, "verify.packet-contaminated", ["mstar verify packet"]);

    const baseObservation = writeText(path.join(f.root, "base-obs.txt"), "baseline output: 200 ok\n");
    const cpObservation = writeText(path.join(f.root, "cp-obs.txt"), "checkpoint output\nhealth_pct: 90\n");
    const observationRes = await executeCommand("verify.record", {
      run: "wf-scorecard-obs",
      cp: "CP1",
      verdict: "on-track",
      baseObservation,
      cpObservation,
      harness: f.harness,
    }, ctx);
    expectRefusal(observationRes, "verify.packet-contaminated", ["mstar verify packet"]);
  });
});
