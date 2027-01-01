import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import {
  VERIFICATION_SCORECARD_CALIBRATION_STATUS,
  VERIFICATION_SCORECARD_VERSION,
  type ScorecardClaim,
} from "@mstar-harness/engine/run";
import { executeCommand, getVerifyCommandDefinitions } from "../src/index.js";
import type { CommandEnvelope, InvocationContext } from "../src/types.js";

const tempDirs: string[] = [];
let savedProcessLang: string | undefined;
let savedHome: string | undefined;

beforeEach(() => {
  savedProcessLang = process.env.MSTAR_PROCESS_LANG;
  savedHome = process.env.HOME;
  delete process.env.MSTAR_PROCESS_LANG;
  const home = realpathSync(mkdtempSync(path.join(os.tmpdir(), "mstar-scorecard-home-")));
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
  const root = mkdtempSync(path.join(os.tmpdir(), "mstar-verify-scorecard-cli-"));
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

type ScorecardAttempt = {
  verdict?: string;
  scorecard?: {
    score_version: string;
    calibration_status: string;
    health_pct: number;
    confidence: { pct: number; tier: string };
    dimensions: Record<string, { status: string; score: number | null }>;
  };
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

function scorecardBody(tier: ScorecardClaim["evidence_tier"] = "observed-runtime"): {
  claims: ScorecardClaim[];
  coverage: { owed: number; reached: number; compared: number };
  signals: Record<string, unknown>;
  over_design_findings: unknown[];
} {
  return {
    claims: [
      claim({ dimension: "goal_attainment", evidence_tier: tier }, "G1"),
      claim({ dimension: "requirement_fidelity", evidence_tier: tier }, "R1"),
      claim({ dimension: "behavior_coverage", evidence_tier: tier }, "B1"),
      claim({ dimension: "scope_discipline", evidence_tier: tier }, "S1"),
    ],
    coverage: { owed: 4, reached: 4, compared: 4 },
    signals: { surface: "unspecified", verdict: "on-track", shell_less: false },
    over_design_findings: [],
  };
}

function writeScorecard(root: string, name: string, body: unknown): string {
  return writeText(path.join(root, name), typeof body === "string" ? body : JSON.stringify(body, null, 2));
}

describe("verify.record scorecard CLI contract", () => {
  test("records a scorecard with --scorecard-file and --min-confidence and persists attempt.scorecard", async () => {
    const f = fixture();
    const ctx = invocation(f.root);
    const scorecardFile = writeScorecard(f.root, "scorecard.json", scorecardBody());

    const res = await executeCommand("verify.record", {
      run: "wf-scorecard",
      cp: "CP1",
      cpSha: "sha-1",
      verdict: "on-track",
      scorecardFile,
      minConfidence: "70",
      harness: f.harness,
    }, ctx);
    expect(res.status).toBe("ok");
    const data = dataOf(res);
    const attempt = data.attempt as ScorecardAttempt;
    const scorecard = attempt.scorecard;
    expect(scorecard).toBeDefined();
    expect(scorecard?.score_version).toBe(VERIFICATION_SCORECARD_VERSION);
    expect(scorecard?.calibration_status).toBe(VERIFICATION_SCORECARD_CALIBRATION_STATUS);
    expect(scorecard?.health_pct).toBe(100);
    expect(scorecard?.confidence.pct).toBeGreaterThanOrEqual(70);
    expect(scorecard?.dimensions.goal_attainment).toMatchObject({
      status: "scored",
      score: 100,
    });
    const manifest = JSON.parse(readFileSync(String(data.manifest_path), "utf8")) as {
      attempts: Array<{ scorecard?: { score_version: string; calibration_status: string } }>;
    };
    expect(manifest.attempts).toHaveLength(1);
    expect(manifest.attempts[0]?.scorecard?.score_version).toBe(VERIFICATION_SCORECARD_VERSION);
    expect(manifest.attempts[0]?.scorecard?.calibration_status).toBe(VERIFICATION_SCORECARD_CALIBRATION_STATUS);

    const numericRes = await executeCommand("verify.record", {
      run: "wf-scorecard-numeric",
      cp: "CP1",
      cpSha: "sha-2",
      verdict: "on-track",
      scorecardFile,
      minConfidence: 70,
      harness: f.harness,
    }, ctx);
    expect(numericRes.status).toBe("ok");
    const numericAttempt = dataOf(numericRes).attempt as ScorecardAttempt;
    expect(numericAttempt.scorecard).toBeDefined();
  });

  test("refuses symlink, directory, invalid JSON, computed fields, and unknown enums with verify.scorecard-invalid", async () => {
    const f = fixture();
    const ctx = invocation(f.root);
    const validFile = writeScorecard(f.root, "real-scorecard.json", scorecardBody());
    const symlinkPath = path.join(f.root, "link-scorecard.json");
    symlinkSync(validFile, symlinkPath);
    const symlinkRes = await executeCommand("verify.record", {
      run: "wf-scorecard-symlink",
      cp: "CP1",
      verdict: "on-track",
      scorecardFile: symlinkPath,
      harness: f.harness,
    }, ctx);
    expectRefusal(symlinkRes, "verify.scorecard-invalid", ["mstar verify record", "--scorecard-file"]);

    const directoryPath = path.join(f.root, "scorecard-dir");
    mkdirSync(directoryPath, { recursive: true });
    const directoryRes = await executeCommand("verify.record", {
      run: "wf-scorecard-dir",
      cp: "CP1",
      verdict: "on-track",
      scorecardFile: directoryPath,
      harness: f.harness,
    }, ctx);
    expectRefusal(directoryRes, "verify.scorecard-invalid", ["mstar verify record", "--scorecard-file"]);

    const invalidJsonFile = writeScorecard(f.root, "invalid.json", "{not-json");
    const invalidJsonRes = await executeCommand("verify.record", {
      run: "wf-scorecard-json",
      cp: "CP1",
      verdict: "on-track",
      scorecardFile: invalidJsonFile,
      harness: f.harness,
    }, ctx);
    expectRefusal(invalidJsonRes, "verify.scorecard-invalid", ["mstar verify record", "--scorecard-file"]);

    const computedFile = writeScorecard(f.root, "computed.json", { ...scorecardBody(), health_pct: 90 });
    const computedRes = await executeCommand("verify.record", {
      run: "wf-scorecard-computed",
      cp: "CP1",
      verdict: "on-track",
      scorecardFile: computedFile,
      harness: f.harness,
    }, ctx);
    expectRefusal(computedRes, "verify.scorecard-invalid", ["mstar verify record", "--scorecard-file"]);
    expect(detailsOf(computedRes).issue_code).toBe("computed-field-supplied");

    const unknownEnumFile = writeScorecard(f.root, "unknown-enum.json", {
      ...scorecardBody(),
      claims: [{ ...claim({ dimension: "goal_attainment" }, "G1"), dimension: "mystery" }],
    });
    const unknownEnumRes = await executeCommand("verify.record", {
      run: "wf-scorecard-enum",
      cp: "CP1",
      verdict: "on-track",
      scorecardFile: unknownEnumFile,
      harness: f.harness,
    }, ctx);
    expectRefusal(unknownEnumRes, "verify.scorecard-invalid", ["mstar verify record", "--scorecard-file"]);
    expect(detailsOf(unknownEnumRes).issue_code).toBe("unknown-enum");
  });

  test("rejects a relative --scorecard-file with usage input error", async () => {
    const f = fixture();
    const ctx = invocation(f.root);
    const res = await executeCommand("verify.record", {
      run: "wf-scorecard-relative",
      cp: "CP1",
      verdict: "on-track",
      scorecardFile: "relative/scorecard.json",
      harness: f.harness,
    }, ctx);
    expect(res.status).toBe("usage");
    expect(res.code).toBe("command.invalid-input");
    expect(res.exitCode).toBe(2);
  });

  test("refuses invalid --min-confidence strings with verify.confidence-below-floor and --min-confidence recovery", async () => {
    const f = fixture();
    const ctx = invocation(f.root);
    const scorecardFile = writeScorecard(f.root, "scorecard.json", scorecardBody());
    for (const [index, raw] of ["abc", "60.5", "-1", "101"].entries()) {
      const res = await executeCommand("verify.record", {
        run: `wf-scorecard-min-${index}`,
        cp: "CP1",
        verdict: "on-track",
        scorecardFile,
        minConfidence: raw,
        harness: f.harness,
      }, ctx);
      expectRefusal(res, "verify.confidence-below-floor", ["mstar verify record", "--min-confidence"]);
      expect(detailsOf(res).gate_code).toBe("invalid-min-confidence");
    }
  });

  test("fails closed on low confidence or missing scorecard for on-track and leaves the manifest unchanged", async () => {
    const f = fixture();
    const ctx = invocation(f.root);
    const run = "wf-scorecard-low";
    await executeCommand("verify.init", { run, goal: "Synthetic goal.", harness: f.harness }, ctx);
    const manifestPath = path.join(f.harness, "evidence", run, "manifest.json");
    const before = readFileSync(manifestPath, "utf8");

    const lowConfidenceFile = writeScorecard(f.root, "static-only.json", scorecardBody("static-only"));
    const lowRes = await executeCommand("verify.record", {
      run,
      cp: "CP1",
      verdict: "on-track",
      scorecardFile: lowConfidenceFile,
      minConfidence: "80",
      harness: f.harness,
    }, ctx);
    expectRefusal(lowRes, "verify.confidence-below-floor", ["mstar verify record", "--min-confidence"]);
    expect(detailsOf(lowRes).gate_code).toBe("confidence-below-min");
    expect(readFileSync(manifestPath, "utf8")).toBe(before);

    const missingRes = await executeCommand("verify.record", {
      run,
      cp: "CP1",
      verdict: "on-track",
      minConfidence: "0",
      harness: f.harness,
    }, ctx);
    expectRefusal(missingRes, "verify.confidence-below-floor", ["mstar verify record", "--min-confidence"]);
    expect(detailsOf(missingRes).gate_code).toBe("missing-scorecard");
    expect(readFileSync(manifestPath, "utf8")).toBe(before);

    const status = await executeCommand("verify.status", { run, harness: f.harness }, ctx);
    expect(status.status).toBe("ok");
    expect(dataOf(status).attempts_count).toBe(0);
  });

  test("records non-on-track verdicts with a scorecard even when minConfidence would fail", async () => {
    const f = fixture();
    const ctx = invocation(f.root);
    const staticFile = writeScorecard(f.root, "static-only.json", {
      ...scorecardBody("static-only"),
      signals: { surface: "unspecified", shell_less: false },
    });
    const res = await executeCommand("verify.record", {
      run: "wf-scorecard-drift",
      cp: "CP1",
      verdict: "impl-drift",
      scorecardFile: staticFile,
      minConfidence: "80",
      harness: f.harness,
    }, ctx);
    expect(res.status).toBe("ok");
    const attempt = dataOf(res).attempt as ScorecardAttempt;
    expect(attempt.verdict).toBe("impl-drift");
    expect(attempt.scorecard).toBeDefined();
    expect(dataOf(res).memo).not.toBeNull();
  });

  test("exposes --scorecard-file and --min-confidence in verify.record definitions", () => {
    const recordDef = getVerifyCommandDefinitions().find((entry) => entry.id === "verify.record");
    expect(recordDef).toBeDefined();
    const scorecardOption = recordDef?.cli.options.find((option) => option.key === "scorecardFile");
    expect(scorecardOption).toMatchObject({ flags: "--scorecard-file <abs-path>", required: false });
    expect((scorecardOption?.help ?? "").length).toBeGreaterThan(0);
    const minConfidenceOption = recordDef?.cli.options.find((option) => option.key === "minConfidence");
    expect(minConfidenceOption).toMatchObject({ flags: "--min-confidence <0..100>", required: false });
    expect((minConfidenceOption?.help ?? "").length).toBeGreaterThan(0);
  });
});
