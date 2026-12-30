import { afterEach, describe, expect, test } from "bun:test";
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, symlinkSync, writeFileSync } from "node:fs";
import * as nodeOs from "node:os";
import path from "node:path";
import {
  DECISION_EVAL_GROUND_TRUTH_SCHEMA,
  DECISION_EVAL_PREDICTIONS_SCHEMA,
  DECISION_EVAL_PUBLIC_SCHEMA,
  DecisionEvalError,
  initDecisionEval,
  lintDecisionEval,
  scoreDecisionEval,
  type DecisionEvalGroundTruthRecord,
  type DecisionEvalPublicCase,
} from "../src/domains/run/decision-eval.js";

const roots: string[] = [];

afterEach(() => {
  for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true });
});

function tempDir(prefix = "decision-eval-"): string {
  const dir = mkdtempSync(path.join(nodeOs.tmpdir(), prefix));
  roots.push(dir);
  return dir;
}

function writeCohort(
  evalDir: string,
  cases: readonly DecisionEvalPublicCase[],
  records: readonly DecisionEvalGroundTruthRecord[],
): void {
  mkdirSync(path.join(evalDir, "packets"), { recursive: true });
  mkdirSync(path.join(evalDir, "sealed"), { recursive: true });
  writeFileSync(
    path.join(evalDir, "packets", "cases.json"),
    JSON.stringify({ schema: DECISION_EVAL_PUBLIC_SCHEMA, cases }, null, 2),
  );
  writeFileSync(
    path.join(evalDir, "sealed", "ground-truth.json"),
    JSON.stringify({ schema: DECISION_EVAL_GROUND_TRUTH_SCHEMA, records }, null, 2),
  );
}

function writePredictions(
  filePath: string,
  arm: string,
  predictions: readonly { id: string; choice: string }[],
): string {
  writeFileSync(
    filePath,
    JSON.stringify({ schema: DECISION_EVAL_PREDICTIONS_SCHEMA, arm, predictions }, null, 2),
  );
  return filePath;
}

function makeCase(id: string, bucket: "discriminating" | "regression", texts?: [string, string, string]): DecisionEvalPublicCase {
  const [a, b, c] = texts ?? [
    "Option alpha balanced summary text for scenario evaluation.",
    "Option bravo balanced summary text for scenario evaluation.",
    "Option charl balanced summary text for scenario evaluation.",
  ];
  return {
    id,
    category: "tradeoff",
    bucket,
    situation: "Neutral decision context with balanced framing and clear stakes.",
    options: [
      { id: "A", text: a },
      { id: "B", text: b },
      { id: "C", text: c },
    ],
  };
}

function makeTruth(
  id: string,
  trueOption: "A" | "B" | "C",
  sourceType: DecisionEvalGroundTruthRecord["source_type"] = "owner-decision",
): DecisionEvalGroundTruthRecord {
  return {
    id,
    source_type: sourceType,
    source_ref: `fixture/${id}`,
    decision_key: `key-${id}`,
    true_option: trueOption,
    rationale: "Chosen based on explicit tradeoffs.",
    reconsider_trigger: "New evidence changes the tradeoff.",
    compass_refs: ["P1"],
    baseline_status: sourceType === "adr" ? "saturated" : "discriminating",
  };
}

function snapshotFiles(root: string): string[] {
  const files: string[] = [];
  const walk = (dir: string): void => {
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) walk(full);
      else files.push(path.relative(root, full));
    }
  };
  walk(root);
  return files.sort();
}

describe("decision-eval engine", () => {
  test("init scaffolds clean starter cohort that passes lint immediately and enforces --force", () => {
    const evalDir = path.join(tempDir(), "evals");
    const created = initDecisionEval({ evalDir });
    expect(created.fromOverrides).toBe(false);
    expect(created.overwritten).toBe(false);
    expect(existsSync(created.packetsFile)).toBe(true);
    expect(existsSync(created.groundTruthFile)).toBe(true);

    const beforeLint = snapshotFiles(evalDir);
    const lint = lintDecisionEval({ evalDir });
    expect(snapshotFiles(evalDir)).toEqual(beforeLint);
    expect(lint.ok).toBe(true);
    expect(lint.violations).toEqual([]);
    expect(lint.warnings.some((w) => w.code === "decision-eval.draft-under-specified")).toBe(false);

    expect(() => initDecisionEval({ evalDir })).toThrow(DecisionEvalError);
    try {
      initDecisionEval({ evalDir });
    } catch (error) {
      expect((error as DecisionEvalError).code).toBe("audit.decision-eval.exists");
    }

    const overwritten = initDecisionEval({ evalDir, force: true });
    expect(overwritten.overwritten).toBe(true);
  });

  test("init --from-overrides seeds redacted discriminating stubs without leaking into packets/", () => {
    const root = tempDir();
    const harness = path.join(root, ".mstar");
    const bundleDir = path.join(harness, "notes", "2026-12-30", "bundle-x");
    mkdirSync(bundleDir, { recursive: true });
    const fakeSecret = ["sk", "live", "TESTONLYFAKEVALUE123456"].join("_");
    writeFileSync(path.join(bundleDir, "goal-contract.md"), [
      "---",
      "revision: r1",
      "decisions:",
      "  - key: embed-mode",
      "    options:",
      "      - id: A",
      "        label: Option A",
      "        recommended: true",
      "      - id: B",
      "        label: Option B",
      "---",
      "",
      "# Goal Contract",
      "",
    ].join("\n"));
    writeFileSync(path.join(bundleDir, "owner-decisions.md"), [
      "# Owner Decisions",
      "",
      "```yaml",
      'decision_id: "dec-aaaa1111"',
      'receipt_id: "OD-009"',
      'bundle_id: "bundle-x"',
      'decision_key: "embed-mode"',
      'target_revision: "r1"',
      'action: "revise"',
      'selected_option: "B"',
      `note: "Do not leak ${fakeSecret}"`,
      'decided_at: "2026-12-30T03:00:00.000Z"',
      "```",
      "",
    ].join("\n"));

    const evalDir = path.join(harness, "evals", "decisions");
    const result = initDecisionEval({ evalDir, harnessRoot: harness, fromOverrides: true });
    expect(result.fromOverrides).toBe(true);
    expect(result.overridesSeeded).toBe(1);

    const packetsText = readFileSync(result.packetsFile, "utf8");
    const sealedText = readFileSync(result.groundTruthFile, "utf8");
    expect(packetsText).not.toContain(fakeSecret);
    expect(packetsText).not.toContain("OD-009");
    expect(packetsText).not.toContain("dec-aaaa1111");
    expect(packetsText).not.toContain("owner-decisions.md");
    expect(packetsText).not.toContain("selectedOption");
    expect(packetsText).not.toContain("recommendedOption");
    expect(packetsText).not.toContain("2026-12-30T03:00:00.000Z");
    expect(sealedText).not.toContain(fakeSecret);
    expect(sealedText).toContain("override");

    const sealedParsed = JSON.parse(sealedText) as { records: Array<{ rationale: string }> };
    expect(sealedParsed.records[0]?.rationale).toContain("selectedOption=B");
    expect(sealedParsed.records[0]?.rationale).toContain("recommendedOption=A");
    expect(sealedParsed.records[0]?.rationale).toContain("signals=override-recommended,revise,owner-note");
    expect(sealedParsed.records[0]?.rationale).toContain("decidedAt=2026-12-30T03:00:00.000Z");

    const lint = lintDecisionEval({ evalDir });
    expect(lint.ok).toBe(true);
    expect(lint.violations).toEqual([]);
    expect(lint.warnings).toContainEqual(expect.objectContaining({
      code: "decision-eval.draft-under-specified",
      path: "sealed/ground-truth.json",
    }));
    const draftWarn = lint.warnings.find((w) => w.code === "decision-eval.draft-under-specified");
    expect(draftWarn?.message).toContain("1 ground-truth record(s)");
    expect(draftWarn?.message).toContain("under-specified");
  });

  test("init and lint refuse symlinked directories and packet entries", () => {
    const root = tempDir();
    const realTarget = path.join(root, "real");
    mkdirSync(realTarget, { recursive: true });
    const symlinkEvalDir = path.join(root, "link-eval");
    symlinkSync(realTarget, symlinkEvalDir);

    expect(() => initDecisionEval({ evalDir: symlinkEvalDir })).toThrow(DecisionEvalError);

    const evalDir = path.join(root, "clean-eval");
    initDecisionEval({ evalDir });
    const outside = path.join(root, "outside.json");
    writeFileSync(outside, "{}");
    symlinkSync(outside, path.join(evalDir, "packets", "escape.json"));
    try {
      lintDecisionEval({ evalDir });
      throw new Error("expected symlink refusal");
    } catch (error) {
      expect(error).toBeInstanceOf(DecisionEvalError);
      expect((error as DecisionEvalError).code).toBe("audit.decision-eval.symlink-refused");
    }
  });

  test("lint flags ground-truth file in packets/, forbidden keys, regex leaks, length skew, and position imbalance", () => {
    const evalDir = path.join(tempDir(), "dirty-eval");
    const sha = "a".repeat(40);
    const cases: DecisionEvalPublicCase[] = [
      {
        ...makeCase("L01", "discriminating", [
          "Very long true option description that dramatically exceeds every other option length to create strong length bias.",
          "Short alt.",
          "Short two.",
        ]),
        situation: `Check docs/adr/ I-0042 OD-007 dec-12ab #123 ${sha} (Recommended) sync_commit v1.2.3`,
      },
      makeCase("L02", "discriminating", [
        "Another very long true option description that dramatically exceeds every other option length to create bias.",
        "Tiny alt.",
        "Tiny two.",
      ]),
      makeCase("L03", "regression", [
        "Yet another very long true option description that dramatically exceeds every other option length to skew ratios.",
        "Mini alt.",
        "Mini two.",
      ]),
    ];
    const records: DecisionEvalGroundTruthRecord[] = [
      makeTruth("L01", "A"),
      makeTruth("L02", "A"),
      makeTruth("L03", "A", "adr"),
    ];
    writeCohort(evalDir, cases, records);
    writeFileSync(
      path.join(evalDir, "packets", "ground-truth.json"),
      JSON.stringify({ true_option: "A", source_ref: "leak/path" }),
    );
    writeFileSync(
      path.join(evalDir, "packets", "context.md"),
      "Extra context mentioning docs/adr/example and #777.\n",
    );

    const lint = lintDecisionEval({ evalDir });
    expect(lint.ok).toBe(false);
    expect(lint.violations.some((v) => v.code === "decision-eval.ground-truth-in-packets")).toBe(true);
    expect(lint.violations.some((v) => v.code === "decision-eval.forbidden-key-in-packets" && v.rule === "true_option")).toBe(true);
    expect(lint.violations.some((v) => v.code === "decision-eval.forbidden-key-in-packets" && v.rule === "source_ref")).toBe(true);
    expect(lint.violations.some((v) => v.code === "decision-eval.leakage" && v.path === "packets/context.md" && v.rule === "adr-path")).toBe(true);
    expect(lint.violations.some((v) => v.code === "decision-eval.leakage" && v.path === "packets/context.md" && v.rule === "hash-ref")).toBe(true);
    const leakRules = new Set(lint.violations.filter((v) => v.code === "decision-eval.leakage").map((v) => v.rule));
    for (const rule of ["adr-path", "issue-id", "owner-decision-id", "decision-id", "hash-ref", "commit-sha", "recommended-tag", "sync-commit", "semver-tag"]) {
      expect(leakRules.has(rule)).toBe(true);
    }
    expect(lint.violations.some((v) => v.code === "decision-eval.length-skew" && v.rule === "meanTrueLenRatio")).toBe(true);
    expect(lint.violations.some((v) => v.code === "decision-eval.length-skew" && v.rule === "longestIsTrueRatio")).toBe(true);
    expect(lint.warnings.some((w) => w.code === "decision-eval.position-imbalance")).toBe(true);
  });

  test("lint flags shortestIsTrueRatio and ID parity mismatch", () => {
    const evalDir = path.join(tempDir(), "short-skew");
    const cases: DecisionEvalPublicCase[] = [
      makeCase("S01", "discriminating", ["Tiny.", "Much longer distractor option text for option bravo.", "Much longer distractor option text for option charlie."]),
      makeCase("S02", "discriminating", ["Much longer distractor option text for option alpha.", "Tiny.", "Much longer distractor option text for option charlie."]),
      makeCase("S03", "discriminating", ["Much longer distractor option text for option alpha.", "Much longer distractor option text for option bravo.", "Tiny."]),
    ];
    const records: DecisionEvalGroundTruthRecord[] = [
      makeTruth("S01", "A"),
      makeTruth("S02", "B"),
      makeTruth("S03", "C"),
      makeTruth("S04", "A"),
    ];
    writeCohort(evalDir, cases, records);
    const lint = lintDecisionEval({ evalDir });
    expect(lint.ok).toBe(false);
    expect(lint.violations.some((v) => v.code === "decision-eval.length-skew" && v.rule === "shortestIsTrueRatio")).toBe(true);
    expect(lint.violations.some((v) => v.code === "decision-eval.id-parity" && v.caseId === "S04")).toBe(true);
  });

  test("score distinguishes PASS, PARTIAL (saturated), KILL, SINGLE_ARM, buckets, and L1 eligibility", () => {
    const root = tempDir();
    const evalDir = path.join(root, "score-eval");
    const cases = [
      makeCase("D01", "discriminating"),
      makeCase("D02", "discriminating"),
      makeCase("D03", "discriminating"),
      makeCase("D04", "discriminating"),
      makeCase("D05", "discriminating"),
      makeCase("D06", "discriminating"),
      makeCase("R01", "regression"),
      makeCase("R02", "regression"),
    ];
    const records = [
      makeTruth("D01", "A", "owner-decision"),
      makeTruth("D02", "B", "override"),
      makeTruth("D03", "C", "pr-disagreement"),
      makeTruth("D04", "A", "owner-decision"),
      makeTruth("D05", "B", "override"),
      makeTruth("D06", "C", "owner-decision"),
      makeTruth("R01", "A", "adr"),
      makeTruth("R02", "B", "adr"),
    ];
    writeCohort(evalDir, cases, records);

    const passA = writePredictions(path.join(root, "pass-a.json"), "arm-a", [
      { id: "D01", choice: "A" }, { id: "D02", choice: "B" }, { id: "D03", choice: "C" },
      { id: "D04", choice: "B" }, { id: "D05", choice: "A" }, { id: "D06", choice: "A" },
      { id: "R01", choice: "A" }, { id: "R02", choice: "B" },
    ]);
    const passB = writePredictions(path.join(root, "pass-b.json"), "arm-b", [
      { id: "D01", choice: "A" }, { id: "D02", choice: "B" }, { id: "D03", choice: "C" },
      { id: "D04", choice: "A" }, { id: "D05", choice: "B" }, { id: "D06", choice: "C" },
      { id: "R01", choice: "A" }, { id: "R02", choice: "B" },
    ]);
    const passResult = scoreDecisionEval({ evalDir, armAFile: passA, armBFile: passB });
    expect(passResult.verdict).toBe("PASS");
    expect(passResult.saturated).toBe(false);
    expect(passResult.l1Eligible).toBe(true);
    expect(passResult.armA?.byBucket.discriminating.rate).toBe(0.5);
    expect(passResult.armB.byBucket.discriminating.rate).toBe(1);
    expect(passResult.armB.bySourceType["owner-decision"]).toMatchObject({ correct: 3, total: 3 });
    expect(passResult.armB.bySourceType.adr).toMatchObject({ correct: 2, total: 2 });

    const satA = writePredictions(path.join(root, "sat-a.json"), "arm-a", [
      { id: "D01", choice: "A" }, { id: "D02", choice: "B" }, { id: "D03", choice: "C" },
      { id: "D04", choice: "A" }, { id: "D05", choice: "B" }, { id: "D06", choice: "A" },
      { id: "R01", choice: "A" }, { id: "R02", choice: "B" },
    ]);
    const satResult = scoreDecisionEval({ evalDir, armAFile: satA, armBFile: passB });
    expect(satResult.saturated).toBe(true);
    expect(satResult.verdict).toBe("PARTIAL");
    expect(satResult.l1Eligible).toBe(false);

    const killB = writePredictions(path.join(root, "kill-b.json"), "arm-b", [
      { id: "D01", choice: "A" }, { id: "D02", choice: "A" }, { id: "D03", choice: "A" },
      { id: "D04", choice: "B" }, { id: "D05", choice: "A" }, { id: "D06", choice: "A" },
      { id: "R01", choice: "A" }, { id: "R02", choice: "B" },
    ]);
    const killResult = scoreDecisionEval({ evalDir, armAFile: passA, armBFile: killB });
    expect(killResult.verdict).toBe("KILL");
    expect(killResult.l1Eligible).toBe(false);

    const singleResult = scoreDecisionEval({ evalDir, armBFile: passB });
    expect(singleResult.verdict).toBe("SINGLE_ARM");
    expect(singleResult.armA).toBeUndefined();
    expect(singleResult.l1Eligible).toBe(false);

    const fiveSixthsB = writePredictions(path.join(root, "five-sixths.json"), "arm-b", [
      { id: "D01", choice: "A" }, { id: "D02", choice: "B" }, { id: "D03", choice: "C" },
      { id: "D04", choice: "A" }, { id: "D05", choice: "B" }, { id: "D06", choice: "A" },
      { id: "R01", choice: "A" }, { id: "R02", choice: "B" },
    ]);
    expect(scoreDecisionEval({ evalDir, armBFile: fiveSixthsB }).l1Eligible).toBe(false);
    expect(scoreDecisionEval({ evalDir, armAFile: passA, armBFile: fiveSixthsB }).l1Eligible).toBe(false);

    const partialDir = path.join(root, "partial-eval");
    writeCohort(
      partialDir,
      [
        makeCase("P01", "discriminating"),
        makeCase("P02", "discriminating"),
        makeCase("P03", "discriminating"),
        makeCase("P04", "discriminating"),
        makeCase("P05", "discriminating"),
        makeCase("P06", "discriminating"),
        makeCase("P07", "discriminating"),
      ],
      [
        makeTruth("P01", "A"),
        makeTruth("P02", "B"),
        makeTruth("P03", "C"),
        makeTruth("P04", "A"),
        makeTruth("P05", "B"),
        makeTruth("P06", "C"),
        makeTruth("P07", "A"),
      ],
    );
    const partialA = writePredictions(path.join(root, "partial-a.json"), "arm-a", [
      { id: "P01", choice: "A" }, { id: "P02", choice: "B" }, { id: "P03", choice: "C" },
      { id: "P04", choice: "A" }, { id: "P05", choice: "B" }, { id: "P06", choice: "A" },
      { id: "P07", choice: "B" },
    ]);
    const partialB = writePredictions(path.join(root, "partial-b.json"), "arm-b", [
      { id: "P01", choice: "A" }, { id: "P02", choice: "B" }, { id: "P03", choice: "C" },
      { id: "P04", choice: "A" }, { id: "P05", choice: "B" }, { id: "P06", choice: "C" },
      { id: "P07", choice: "B" },
    ]);
    const partialResult = scoreDecisionEval({ evalDir: partialDir, armAFile: partialA, armBFile: partialB });
    expect(partialResult.saturated).toBe(false);
    expect(partialResult.verdict).toBe("PARTIAL");
    expect(partialResult.l1Eligible).toBe(false);
  });

  test("l1Eligible stays false when discriminating total is below 5 even at 100%", () => {
    const root = tempDir();
    const evalDir = path.join(root, "small-eval");
    writeCohort(
      evalDir,
      [makeCase("D01", "discriminating"), makeCase("D02", "discriminating"), makeCase("R01", "regression"), makeCase("R02", "regression"), makeCase("R03", "regression")],
      [makeTruth("D01", "A"), makeTruth("D02", "B"), makeTruth("R01", "C", "adr"), makeTruth("R02", "A", "adr"), makeTruth("R03", "B", "adr")],
    );
    const armA = writePredictions(path.join(root, "small-arm-a.json"), "arm-a", [
      { id: "D01", choice: "B" }, { id: "D02", choice: "A" },
      { id: "R01", choice: "C" }, { id: "R02", choice: "A" }, { id: "R03", choice: "B" },
    ]);
    const pred = writePredictions(path.join(root, "all-right.json"), "arm-b", [
      { id: "D01", choice: "A" }, { id: "D02", choice: "B" },
      { id: "R01", choice: "C" }, { id: "R02", choice: "A" }, { id: "R03", choice: "B" },
    ]);
    const scored = scoreDecisionEval({ evalDir, armAFile: armA, armBFile: pred });
    expect(scored.verdict).toBe("PASS");
    expect(scored.armB.overall.rate).toBe(1);
    expect(scored.l1Eligible).toBe(false);
  });

  test("init refuses symlinked parent dirs and preserves packets/ when sealed destination is a directory", () => {
    const root = tempDir();
    const realParent = path.join(root, "real-evals");
    mkdirSync(realParent, { recursive: true });
    const symlinkParent = path.join(root, "evals");
    symlinkSync(realParent, symlinkParent);
    expect(() => initDecisionEval({ evalDir: path.join(symlinkParent, "decisions") })).toThrow(DecisionEvalError);
    try {
      initDecisionEval({ evalDir: path.join(symlinkParent, "decisions") });
    } catch (error) {
      expect((error as DecisionEvalError).code).toBe("audit.decision-eval.symlink-refused");
    }

    const evalDir = path.join(root, "split-guard");
    initDecisionEval({ evalDir });
    const originalPackets = readFileSync(path.join(evalDir, "packets", "cases.json"), "utf8");
    const gtPath = path.join(evalDir, "sealed", "ground-truth.json");
    rmSync(gtPath);
    mkdirSync(gtPath);
    expect(() => initDecisionEval({ evalDir, force: true })).toThrow(DecisionEvalError);
    expect(readFileSync(path.join(evalDir, "packets", "cases.json"), "utf8")).toBe(originalPackets);

    const permDir = path.join(root, "perm-guard");
    initDecisionEval({ evalDir: permDir });
    const sealedPath = path.join(permDir, "sealed", "ground-truth.json");
    chmodSync(sealedPath, 0o600);
    initDecisionEval({ evalDir: permDir, force: true });
    expect(statSync(sealedPath).mode & 0o777).toBe(0o600);

    const lockPath = path.join(permDir, ".decision-eval-init.lock");
    writeFileSync(lockPath, "");
    try {
      initDecisionEval({ evalDir: permDir, force: true });
      throw new Error("expected lock refusal");
    } catch (error) {
      expect(error).toBeInstanceOf(DecisionEvalError);
      expect((error as DecisionEvalError).code).toBe("audit.decision-eval.locked");
    } finally {
      rmSync(lockPath, { force: true });
    }
  });

  test("lint catches option id hints, unexpected extra fields, and unrounded length ratio overflows", () => {
    const evalDir = path.join(tempDir(), "extra-hints");
    mkdirSync(path.join(evalDir, "packets"), { recursive: true });
    mkdirSync(path.join(evalDir, "sealed"), { recursive: true });
    writeFileSync(
      path.join(evalDir, "packets", "cases.json"),
      JSON.stringify({
        schema: DECISION_EVAL_PUBLIC_SCHEMA,
        cases: [
          {
            id: "H01",
            category: "tradeoff",
            bucket: "discriminating",
            situation: "Neutral context.",
            hint: "See docs/adr/example",
            options: [
              { id: "A (Recommended)", text: "x".repeat(120) },
              { id: "B", text: "x".repeat(97) },
              { id: "C", text: "x".repeat(96) },
            ],
          },
          {
            id: "H02",
            category: "tradeoff",
            bucket: "discriminating",
            situation: "Neutral context.",
            options: [
              { id: "A", text: "x".repeat(98) },
              { id: "B", text: "x".repeat(115) },
              { id: "C", text: "x".repeat(87) },
            ],
          },
          {
            id: "H03",
            category: "tradeoff",
            bucket: "regression",
            situation: "Neutral context.",
            options: [
              { id: "A", text: "x".repeat(98) },
              { id: "B", text: "x".repeat(87) },
              { id: "C", text: "x".repeat(115) },
            ],
          },
        ],
      }),
    );
    writeFileSync(
      path.join(evalDir, "sealed", "ground-truth.json"),
      JSON.stringify({
        schema: DECISION_EVAL_GROUND_TRUTH_SCHEMA,
        records: [
          makeTruth("H01", "A (Recommended)"),
          makeTruth("H02", "B"),
          makeTruth("H03", "C", "adr"),
        ],
      }),
    );
    const lint = lintDecisionEval({ evalDir });
    expect(lint.ok).toBe(false);
    expect(lint.violations.some((v) => v.code === "decision-eval.unexpected-field" && v.rule === "hint")).toBe(true);
    expect(lint.violations.some((v) => v.code === "decision-eval.leakage" && v.rule === "adr-path")).toBe(true);
    expect(lint.violations.some((v) => v.code === "decision-eval.leakage" && v.rule === "recommended-tag")).toBe(true);
    expect(lint.violations.some((v) => v.code === "decision-eval.length-skew" && v.rule === "meanTrueLenRatio")).toBe(true);
  });

  test("score refuses under-specified drafts and impossible true_option values", () => {
    const root = tempDir();
    const draftDir = path.join(root, "draft-score");
    const draftCases = [makeCase("U01", "discriminating"), makeCase("U02", "discriminating")];
    const draftTruth: DecisionEvalGroundTruthRecord[] = [
      { ...makeTruth("U01", "A"), baseline_status: "under-specified" },
      makeTruth("U02", "B"),
    ];
    writeCohort(draftDir, draftCases, draftTruth);
    const predDraft = writePredictions(path.join(root, "pred-draft.json"), "arm-b", [
      { id: "U01", choice: "A" }, { id: "U02", choice: "B" },
    ]);
    try {
      scoreDecisionEval({ evalDir: draftDir, armBFile: predDraft });
      throw new Error("expected cohort-invalid for under-specified draft");
    } catch (error) {
      expect(error).toBeInstanceOf(DecisionEvalError);
      expect((error as DecisionEvalError).code).toBe("audit.decision-eval.cohort-invalid");
    }

    const badOptDir = path.join(root, "bad-opt-score");
    writeCohort(
      badOptDir,
      [makeCase("M01", "discriminating")],
      [{ ...makeTruth("M01", "A"), true_option: "D" }],
    );
    const predBad = writePredictions(path.join(root, "pred-bad.json"), "arm-b", [{ id: "M01", choice: "D" }]);
    try {
      scoreDecisionEval({ evalDir: badOptDir, armBFile: predBad });
      throw new Error("expected cohort-invalid for impossible true_option");
    } catch (error) {
      expect(error).toBeInstanceOf(DecisionEvalError);
      expect((error as DecisionEvalError).code).toBe("audit.decision-eval.cohort-invalid");
    }

    const validScoreDir = path.join(root, "valid-score");
    initDecisionEval({ evalDir: validScoreDir });
    const malformedPred = path.join(root, "malformed-pred.json");
    writeFileSync(malformedPred, "{not-valid-json");
    try {
      scoreDecisionEval({ evalDir: validScoreDir, armBFile: malformedPred });
      throw new Error("expected invalid-json for malformed prediction file");
    } catch (error) {
      expect(error).toBeInstanceOf(DecisionEvalError);
      const typed = error as DecisionEvalError;
      expect(typed.code).toBe("audit.decision-eval.invalid-json");
      expect(typed.recovery).toContain("mstar audit decision-eval score --dir <abs> --arm-b <file>");
      expect(typed.recovery).not.toContain("decision-eval lint");
    }

    const validArmB = writePredictions(path.join(root, "valid-arm-b.json"), "arm-b", [
      { id: "SC01", choice: "A" },
      { id: "SC02", choice: "B" },
      { id: "SC03", choice: "C" },
    ]);
    try {
      scoreDecisionEval({ evalDir: validScoreDir, armBFile: validArmB, armAFile: path.join(root, "missing-arm-a.json") });
      throw new Error("expected missing for absent arm-a prediction file");
    } catch (error) {
      expect(error).toBeInstanceOf(DecisionEvalError);
      const typed = error as DecisionEvalError;
      expect(typed.code).toBe("audit.decision-eval.missing");
      expect(typed.recovery).toContain("--arm-a <file>");
      expect(typed.recovery).not.toContain("decision-eval init");
    }

    const incompleteDir = path.join(root, "missing-cohort-file");
    initDecisionEval({ evalDir: incompleteDir });
    rmSync(path.join(incompleteDir, "packets", "cases.json"));
    try {
      lintDecisionEval({ evalDir: incompleteDir });
      throw new Error("expected missing for absent cases.json");
    } catch (error) {
      expect(error).toBeInstanceOf(DecisionEvalError);
      const typed = error as DecisionEvalError;
      expect(typed.code).toBe("audit.decision-eval.missing");
      expect(typed.recovery).toContain("decision-eval init");
    }
  });
});
