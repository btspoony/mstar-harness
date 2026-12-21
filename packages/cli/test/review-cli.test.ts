/**
 * CLI `mstar review seats <assignment-file>` — thin engine-backed wrapper
 * over the review-selection projection (`selectReview` through
 * `executionModeToN`), plus the dual-identity assertion for an explicit dual
 * override and the seat-selection match for a supplied reviewer list.
 *
 * Exit codes: 0 = selection printed, 1 = violations (unknown mode, missing
 * mode/seats, an sdd round without `--risks`, too many seats, a reviewer list
 * that is not the selection, bad dual identity), 2 = usage (missing
 * <assignment-file> arg, slice-2 in-handler convention). `--mode` overrides
 * the Assignment's `Execution mode` header field; `--risks` / `--handoffs`
 * declare the round's selection input (`none` = declared empty); `--pr-bot`
 * drops the default seat when no risks are declared; `--dual` requests the
 * full dual wave; `--reviewers` feeds the targeted seats and must equal the
 * selected seats.
 *
 * Each case runs the real CLI as a subprocess against a temp assignment
 * fixture and asserts the exit code + printed selection / violation codes.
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

/** Write an assignment fixture and return its path. */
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

/**
 * Assignment carrying an `execution_mode` front matter field.
 * see docs/knowledge/architecture-patterns/shared-frontmatter-declaration-reader.md
 */
function assignmentWithMode(mode: string): string {
  return `---
execute_as: fullstack-dev
delegation: forbidden
task_category: logic
execution_mode: ${mode}
working_branch: feature/foo
---

## Assignment
`;
}

describe("mstar review seats — execution-mode → QC seat count matrix", () => {
  test("sdd with --risks none → 1 seat (integrated-deliverable default), exit 0", () => {
    withAssignment(assignmentWithMode("sdd"), (file) => {
      const result = runCli(["review", "seats", file, "--risks", "none"]);
      expect(result.exitCode).toBe(0);
      const data = jsonOf(result).data as Record<string, unknown>;
      expect(data.n).toBe(1);
      expect(data.seats).toEqual(["qc-specialist"]);
      expect(data.taskReview).toBe("none");
      expect(result.stderr).toBe("");
    });
  });

  test("sdd with a declared risk adds the seat whose lens owns it → 2 seats", () => {
    withAssignment(assignmentWithMode("sdd"), (file) => {
      const result = runCli(["review", "seats", file, "--risks", "concurrency"]);
      expect(result.exitCode).toBe(0);
      const data = jsonOf(result).data as Record<string, unknown>;
      expect(data.n).toBe(2);
      expect(data.seats).toEqual(["qc-specialist", "qc-specialist-2"]);
      expect(data.lenses).toEqual([{ seat: 2, risk: "concurrency" }]);
    });
  });

  test("sdd with --pr-bot and --risks none selects 0 seats, while declared risks select only their lens seats", () => {
    withAssignment(assignmentWithMode("sdd"), (file) => {
      const none = runCli(["review", "seats", file, "--risks", "none", "--pr-bot"]);
      expect(none.exitCode).toBe(0);
      const noneData = jsonOf(none).data as Record<string, unknown>;
      expect(noneData.n).toBe(0);
      expect(noneData.seats).toEqual([]);
      expect(noneData.prBotPresent).toBe(true);

      const risk = runCli(["review", "seats", file, "--risks", "concurrency", "--pr-bot"]);
      expect(risk.exitCode).toBe(0);
      const riskData = jsonOf(risk).data as Record<string, unknown>;
      expect(riskData.n).toBe(1);
      expect(riskData.seats).toEqual(["qc-specialist-2"]);
      expect(riskData.prBotPresent).toBe(true);
    });
  });

  test("sdd with a protected risk selects a task review", () => {
    withAssignment(assignmentWithMode("sdd"), (file) => {
      const result = runCli(["review", "seats", file, "--risks", "security"]);
      expect(result.exitCode).toBe(0);
      const data = jsonOf(result).data as Record<string, unknown>;
      expect(data.taskReview).toBe("selected");
      expect(data.taskReviewReasons).toEqual(["security"]);
    });
  });

  test("sdd without --risks → review-selection.risks.missing, exit 1", () => {
    withAssignment(assignmentWithMode("sdd"), (file) => {
      const result = runCli(["review", "seats", file]);
      expect(result.exitCode).toBe(1);
      expect(jsonOf(result).code).toBe("review-selection.risks.missing");
    });
  });

  test("inline → 1 seat, exit 0", () => {
    withAssignment(assignmentWithMode("inline"), (file) => {
      const result = runCli(["review", "seats", file]);
      expect(result.exitCode).toBe(0);
      expect((jsonOf(result).data as Record<string, unknown>).n).toBe(1);
    });
  });

  test("--mode override wins over the Assignment field", () => {
    withAssignment(assignmentWithMode("inline"), (file) => {
      const result = runCli(["review", "seats", file, "--mode", "sdd", "--risks", "none"]);
      expect(result.exitCode).toBe(0);
      expect((jsonOf(result).data as Record<string, unknown>).n).toBe(1);
    });
  });

  test("targeted with 2 listed reviewers → 2 seats, exit 0", () => {
    withAssignment(assignmentWithMode("targeted"), (file) => {
      const result = runCli(["review", "seats", file, "--reviewers", "qc-specialist, qc-specialist-2"]);
      expect(result.exitCode).toBe(0);
      expect((jsonOf(result).data as Record<string, unknown>).n).toBe(2);
    });
  });

  test("targeted duplicate reviewers are deduped before counting: [a,a,b] → 2 seats", () => {
    withAssignment(assignmentWithMode("targeted"), (file) => {
      const result = runCli([
        "review",
        "seats",
        file,
        "--reviewers",
        "qc-specialist,qc-specialist,qc-specialist-2",
      ]);
      expect(result.exitCode).toBe(0);
      expect((jsonOf(result).data as Record<string, unknown>).n).toBe(2);
    });
  });

  test("targeted duplicates crossing the 3-token raw count stay within the band (unique ≤ 2) → exit 0", () => {
    withAssignment(assignmentWithMode("targeted"), (file) => {
      const result = runCli([
        "review",
        "seats",
        file,
        "--reviewers",
        "qc-specialist,qc-specialist,qc-specialist-2,qc-specialist-2",
      ]);
      expect(result.exitCode).toBe(0);
      expect((jsonOf(result).data as Record<string, unknown>).n).toBe(2);
    });
  });

  test("targeted without listed reviewers → dispatch.execution-mode.missing-seats, exit 1", () => {
    withAssignment(assignmentWithMode("targeted"), (file) => {
      const result = runCli(["review", "seats", file]);
      expect(result.exitCode).toBe(1);
      expect(jsonOf(result).code).toBe("dispatch.execution-mode.missing-seats");
    });
  });

  test("unknown mode → dispatch.execution-mode.unknown, exit 1", () => {
    withAssignment(assignmentWithMode("parallel"), (file) => {
      const result = runCli(["review", "seats", file]);
      expect(result.exitCode).toBe(1);
      expect(jsonOf(result).code).toBe("dispatch.execution-mode.unknown");
    });
  });

  test("targeted with 3 reviewers → dispatch.execution-mode.too-many-seats, exit 1", () => {
    withAssignment(assignmentWithMode("targeted"), (file) => {
      const result = runCli(["review", "seats", file, "--reviewers", "a,b,c"]);
      expect(result.exitCode).toBe(1);
      expect(jsonOf(result).code).toBe("dispatch.execution-mode.too-many-seats");
    });
  });

  test("assignment without execution_mode → dispatch.execution-mode.missing, exit 1", () => {
    withAssignment(
      `---
execute_as: fullstack-dev
delegation: forbidden
task_category: logic
working_branch: feature/foo
---

## Assignment
`,
      (file) => {
        const result = runCli(["review", "seats", file]);
        expect(result.exitCode).toBe(1);
        expect(jsonOf(result).code).toBe("dispatch.execution-mode.missing");
      },
    );
  });

  test("explicit dual override with the two dual seats → 2 seats, exit 0", () => {
    withAssignment(assignmentWithMode("sdd"), (file) => {
      const result = runCli([
        "review", "seats", file,
        "--risks", "none",
        "--dual", "operator: release gate",
        "--reviewers", "qc-specialist, qc-specialist-2",
      ]);
      expect(result.exitCode).toBe(0);
      const data = jsonOf(result).data as Record<string, unknown>;
      expect(data.n).toBe(2);
      expect(data.policyOverride).toEqual({ owner: "operator", reason: "release gate" });
    });
  });

  test("dual override with --pr-bot still selects both dual seats → 2 seats, exit 0", () => {
    withAssignment(assignmentWithMode("sdd"), (file) => {
      const result = runCli([
        "review", "seats", file,
        "--risks", "none",
        "--pr-bot",
        "--dual", "operator: release gate",
      ]);
      expect(result.exitCode).toBe(0);
      const data = jsonOf(result).data as Record<string, unknown>;
      expect(data.n).toBe(2);
      expect(data.seats).toEqual(["qc-specialist", "qc-specialist-2"]);
      expect(data.prBotPresent).toBe(true);
    });
  });

  test("dual override with one reviewer → dispatch.dual-identity.invalid, exit 1", () => {
    withAssignment(assignmentWithMode("sdd"), (file) => {
      const result = runCli(["review", "seats", file, "--risks", "none", "--dual", "operator: release gate", "--reviewers", "qc-specialist"]);
      expect(result.exitCode).toBe(1);
      expect(jsonOf(result).code).toBe("dispatch.dual-identity.invalid");
    });
  });

  test("dual override without a reason → review-selection.policy.reason-missing, exit 1", () => {
    withAssignment(assignmentWithMode("sdd"), (file) => {
      const result = runCli(["review", "seats", file, "--risks", "none", "--dual", "operator"]);
      expect(result.exitCode).toBe(1);
      expect(jsonOf(result).code).toBe("review-selection.policy.reason-missing");
    });
  });

  test("a reviewer list that is not the selection → dispatch.seat-selection.mismatch, exit 1", () => {
    withAssignment(assignmentWithMode("sdd"), (file) => {
      const result = runCli(["review", "seats", file, "--risks", "none", "--reviewers", "qc-specialist, qc-specialist-2"]);
      expect(result.exitCode).toBe(1);
      expect(jsonOf(result).code).toBe("dispatch.seat-selection.mismatch");
    });
  });

  test("a reviewer list equal to the selection is accepted", () => {
    withAssignment(assignmentWithMode("sdd"), (file) => {
      const result = runCli(["review", "seats", file, "--risks", "concurrency", "--reviewers", "qc-specialist-2, qc-specialist"]);
      expect(result.exitCode).toBe(0);
      expect((jsonOf(result).data as Record<string, unknown>).n).toBe(2);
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
    expect(jsonOf(result).message.split("\n")[0]).toBe("assignment file not found: /no/such/assignment.md");
    expect(jsonOf(result).details?.helpRoute).toBeDefined();
  });
});
