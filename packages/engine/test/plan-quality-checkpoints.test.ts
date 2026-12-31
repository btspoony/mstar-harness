import { afterEach, describe, expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { planQualityBar } from "../src/kernel/plan-quality.js";
import { VerificationError, initVerification } from "../src/domains/run/verification.js";
import { planFrontMatter } from "../src/plan-frontmatter.test-support.js";

const TEMP_DIRS: string[] = [];

function makeTempDir(label: string): string {
  const dir = mkdtempSync(join(tmpdir(), `mstar-plan-checkpoints-${label}-`));
  TEMP_DIRS.push(dir);
  return dir;
}

afterEach(() => {
  while (TEMP_DIRS.length > 0) rmSync(TEMP_DIRS.pop()!, { recursive: true, force: true });
});

function checkpointPlan(checkpoints: string): string {
  const body = ["# Plan", "", "## Verification Checkpoints", "", checkpoints, ""].join("\n");
  return planFrontMatter("plan-demo", body, {
    verification_surface: "behavioral",
    verification_confirmation: "owner-confirmed",
    verification_cadence: "sync-checkpoint",
  });
}

function initDeclaredCheckpoints(planText: string, label: string): string[] {
  const harness = makeTempDir(label);
  const planPath = join(harness, "plans", "plan-demo.md");
  mkdirSync(join(planPath, ".."), { recursive: true });
  writeFileSync(planPath, planText, "utf8");
  return initVerification({
    harnessRoot: harness,
    runId: "test-run",
    planId: "plan-demo",
    planFilePath: planPath,
  }).manifest.declared_checkpoints;
}

const BULLET_CP = "- CP1: goals=G1; probe=curl /health returns 200 ok";
const HEADING_CP = "### CP1: goals=G1; probe=curl /health returns 200 ok";
const TABLE_CP = "| CP1 | goals=G1; probe=curl /health returns 200 ok |";

describe("checkpoint parsing unification between plan-quality and verification", () => {
  test("bullets, headings, and tables declare checkpoints identically in both parsers", () => {
    for (const [form, line] of [
      ["bullet", BULLET_CP],
      ["heading", HEADING_CP],
      ["table", TABLE_CP],
    ] as const) {
      const planText = checkpointPlan(line);
      const bar = planQualityBar(planText);
      expect(bar.violations, `${form}: planQualityBar should accept the checkpoint declaration`).toEqual([]);
      expect(initDeclaredCheckpoints(planText, form), `${form}: verification should parse CP1`).toEqual(["CP1"]);
    }

    const mixed = checkpointPlan(
      [
        "- CP1: goals=G1; probe=curl /health returns 200 ok",
        "### CP2: goals=G1; probe=curl /status returns valid schema",
        "| CP3 | goals=G1; probe=curl /metrics returns counters |",
      ].join("\n"),
    );
    expect(planQualityBar(mixed).violations).toEqual([]);
    expect(initDeclaredCheckpoints(mixed, "mixed")).toEqual(["CP1", "CP2", "CP3"]);
  });

  test("checkpoint goal references must exist under ## Goal Contract", () => {
    const missingGoal = checkpointPlan("- CP1: goals=G9; probe=curl /health returns 200 ok");
    const bar = planQualityBar(missingGoal);
    expect(bar.ok).toBe(false);
    expect(bar.violations.some((violation) => violation.message.includes("G9"))).toBe(true);

    const harness = makeTempDir("missing-goal");
    const planPath = join(harness, "plans", "plan-demo.md");
    mkdirSync(join(planPath, ".."), { recursive: true });
    writeFileSync(planPath, missingGoal, "utf8");

    let diagnostic = "";
    try {
      const result = initVerification({
        harnessRoot: harness,
        runId: "test-run",
        planId: "plan-demo",
        planFilePath: planPath,
      });
      diagnostic = result.warnings.join("\n");
    } catch (error) {
      expect(error).toBeInstanceOf(VerificationError);
      const verErr = error as VerificationError;
      diagnostic = `${verErr.message}\n${JSON.stringify(verErr.details)}`;
    }
    expect(diagnostic).toContain("G9");

    const validPlan = checkpointPlan("- CP1: goals=G1; probe=curl /health returns 200 ok");
    expect(planQualityBar(validPlan).violations).toEqual([]);
    expect(initDeclaredCheckpoints(validPlan, "valid-goal")).toEqual(["CP1"]);
  });
});
