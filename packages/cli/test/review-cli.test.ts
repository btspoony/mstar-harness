/**
 * see skills/mstar-use-cli/references/checks-and-lints.md
 */
import { describe, expect, test } from "bun:test";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { runCli, type RunResult } from "./harness";
import { expectUsageDiagnostic } from "./support/cli-assertions";

function jsonOf(result: RunResult): Record<string, unknown> {
  try {
    return JSON.parse(result.stdout) as Record<string, unknown>;
  } catch {
    throw new Error(`expected JSON stdout, got ${JSON.stringify(result.stdout)} (stderr: ${result.stderr})`);
  }
}

function withAssignment(assignmentText: string, fn: (file: string) => void): void {
  const dir = mkdtempSync(join(tmpdir(), "mstar-review-cli-"));
  const file = join(dir, "assignment.md");
  writeFileSync(file, assignmentText);
  try {
    fn(file);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

function assignmentWithMode(mode?: string): string {
  const modeLine = mode === undefined ? "" : `execution_mode: ${mode}\n`;
  return `---\nexecute_as: fullstack-dev\ndelegation: forbidden\ntask_category: logic\n${modeLine}working_branch: feature/foo\n---\n\n## Assignment\n`;
}

describe("mstar review seats — execution-mode → QC seat count matrix", () => {
  test.each([
    {
      name: "sdd with --risks none → 1 seat (integrated-deliverable default), exit 0",
      mode: "sdd",
      args: ["--risks", "none"],
      expected: { n: 1, seats: ["qc-specialist"], taskReview: "none" },
      checkEmptyStderr: true,
    },
    {
      name: "sdd with a declared risk adds the seat whose lens owns it → 2 seats",
      mode: "sdd",
      args: ["--risks", "concurrency"],
      expected: { n: 2, seats: ["qc-specialist", "qc-specialist-2"], lenses: [{ seat: 2, risk: "concurrency" }] },
    },
    {
      name: "sdd with --pr-bot and --risks none selects 0 seats",
      mode: "sdd",
      args: ["--risks", "none", "--pr-bot"],
      expected: { n: 0, seats: [], prBotPresent: true },
    },
    {
      name: "sdd with --pr-bot and a declared risk selects only its lens seat",
      mode: "sdd",
      args: ["--risks", "concurrency", "--pr-bot"],
      expected: { n: 1, seats: ["qc-specialist-2"], prBotPresent: true },
    },
    {
      name: "sdd with a protected risk selects a task review",
      mode: "sdd",
      args: ["--risks", "security"],
      expected: { taskReview: "selected", taskReviewReasons: ["security"] },
    },
    { name: "inline → 1 seat, exit 0", mode: "inline", args: [], expected: { n: 1 } },
    { name: "--mode override wins over the Assignment field", mode: "inline", args: ["--mode", "sdd", "--risks", "none"], expected: { n: 1 } },
    { name: "targeted with 2 listed reviewers → 2 seats, exit 0", mode: "targeted", args: ["--reviewers", "qc-specialist, qc-specialist-2"], expected: { n: 2 } },
    { name: "targeted duplicate reviewers are deduped before counting: [a,a,b] → 2 seats", mode: "targeted", args: ["--reviewers", "qc-specialist,qc-specialist,qc-specialist-2"], expected: { n: 2 } },
    { name: "targeted duplicates crossing the 3-token raw count stay within the band (unique ≤ 2) → exit 0", mode: "targeted", args: ["--reviewers", "qc-specialist,qc-specialist,qc-specialist-2,qc-specialist-2"], expected: { n: 2 } },
    {
      name: "explicit dual override with the two dual seats → 2 seats, exit 0",
      mode: "sdd",
      args: ["--risks", "none", "--dual", "operator: release gate", "--reviewers", "qc-specialist, qc-specialist-2"],
      expected: { n: 2, policyOverride: { owner: "operator", reason: "release gate" } },
    },
    {
      name: "dual override with --pr-bot still selects both dual seats → 2 seats, exit 0",
      mode: "sdd",
      args: ["--risks", "none", "--pr-bot", "--dual", "operator: release gate"],
      expected: { n: 2, seats: ["qc-specialist", "qc-specialist-2"], prBotPresent: true },
    },
    {
      name: "a reviewer list equal to the selection is accepted",
      mode: "sdd",
      args: ["--risks", "concurrency", "--reviewers", "qc-specialist-2, qc-specialist"],
      expected: { n: 2 },
    },
  ])("$name", ({ mode, args, expected, checkEmptyStderr }) => {
    withAssignment(assignmentWithMode(mode), (file) => {
      const result = runCli(["review", "seats", file, ...args]);
      expect(result.exitCode).toBe(0);
      expect(jsonOf(result).data as Record<string, unknown>).toMatchObject(expected);
      if (checkEmptyStderr) expect(result.stderr).toBe("");
    });
  });

  test.each([
    { name: "sdd without --risks", mode: "sdd", args: [], code: "review-selection.risks.missing" },
    { name: "targeted without listed reviewers", mode: "targeted", args: [], code: "dispatch.execution-mode.missing-seats" },
    { name: "unknown mode", mode: "parallel", args: [], code: "dispatch.execution-mode.unknown" },
    { name: "targeted with 3 reviewers", mode: "targeted", args: ["--reviewers", "a,b,c"], code: "dispatch.execution-mode.too-many-seats" },
    { name: "assignment without execution_mode", mode: undefined, args: [], code: "dispatch.execution-mode.missing" },
    { name: "dual override with one reviewer", mode: "sdd", args: ["--risks", "none", "--dual", "operator: release gate", "--reviewers", "qc-specialist"], code: "dispatch.dual-identity.invalid" },
    { name: "dual override without a reason", mode: "sdd", args: ["--risks", "none", "--dual", "operator"], code: "review-selection.policy.reason-missing" },
    { name: "a reviewer list that is not the selection", mode: "sdd", args: ["--risks", "none", "--reviewers", "qc-specialist, qc-specialist-2"], code: "dispatch.seat-selection.mismatch" },
  ])("$name → $code, exit 1", ({ mode, args, code }) => {
    withAssignment(assignmentWithMode(mode), (file) => {
      const result = runCli(["review", "seats", file, ...args]);
      expect(result.exitCode).toBe(1);
      expect(jsonOf(result).code).toBe(code);
    });
  });

  test("missing <assignment-file> arg → usage, exit 2", () => {
    const result = runCli(["review", "seats"]);
    expect(result.exitCode).toBe(2);
    expectUsageDiagnostic(result, "assignmentFile");
  });

  test("nonexistent assignment file → exit 1 with file error", () => {
    const result = runCli(["review", "seats", "/no/such/assignment.md"]);
    expect(result.exitCode).toBe(1);
    const body = jsonOf(result);
    expect(String(body.message).split("\n")[0]).toBe("assignment file not found: /no/such/assignment.md");
    expect((body.details as Record<string, unknown> | undefined)?.helpRoute).toBeDefined();
  });
});
