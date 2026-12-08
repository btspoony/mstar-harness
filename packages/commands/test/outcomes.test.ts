import { describe, expect, test } from "bun:test";
import { commandEnvelopeSchema } from "../src/definitions.js";

describe("command outcome envelopes", () => {
  test("accepts structured success, refusal, usage, and error results", () => {
    expect(commandEnvelopeSchema.safeParse({ version: 1, command: "status.show", status: "ok", code: "status.ok", exitCode: 0, data: { state: "InProgress" } }).success).toBe(true);
    expect(commandEnvelopeSchema.safeParse({ version: 1, command: "status.close", status: "refused", code: "status.transition-invalid", exitCode: 1, message: "Transition refused" }).success).toBe(true);
    expect(commandEnvelopeSchema.safeParse({ version: 1, command: "status.show", status: "usage", code: "command.invalid-input", exitCode: 2, message: "Missing selector" }).success).toBe(true);
    expect(commandEnvelopeSchema.safeParse({ version: 1, command: "sdd.exec", status: "error", code: "command.internal", exitCode: 1, message: "Execution failed" }).success).toBe(true);
  });
  test("retains partial outcome details and indexed field paths", () => {
    const details = {
      recovery: {
        outcome: "partial",
        applied: ["first"],
        unresolved: [{ component: "entry", path: "items[2].title", code: "required", sourcesTried: [], currentFacts: [], needed: "title", withheldEffect: "capture", availableWork: ["other entries"] }],
        target: {},
        resolvedFrom: [],
        warnings: [],
        commitState: "partial",
      },
      diagnostics: [{ index: 2, path: "items[2].title" }],
    };
    const parsed = commandEnvelopeSchema.parse({
      version: 1,
      command: "plan.issue-add",
      status: "refused",
      code: "intent.partial",
      exitCode: 1,
      message: "Some entries remain unresolved",
      details,
    });
    expect(parsed).toMatchObject({ details });
  });


  test("preserves command-defined child exit codes including timeout, missing binary, and signal exits", () => {
    for (const exitCode of [3, 124, 127, 128, 130, 143]) {
      const result = commandEnvelopeSchema.safeParse({
        version: 1,
        command: "sdd.exec",
        status: "error",
        code: "command.child-failed",
        exitCode,
        message: "Child process failed",
        details: { stdout: "", stderr: "", signal: exitCode >= 128 ? "SIGINT" : null },
      });
      expect(result.success).toBe(true);
      if (result.success) expect(result.data.exitCode).toBe(exitCode);
    }
  });

  test("rejects malformed envelopes and invalid failure exit values", () => {
    expect(commandEnvelopeSchema.safeParse({ version: 1, command: "status.show", status: "ok", code: "status.ok", exitCode: 1, data: null }).success).toBe(false);
    expect(commandEnvelopeSchema.safeParse({ version: 1, command: "status.close", status: "refused", code: "status.no", exitCode: 0, message: "No" }).success).toBe(false);
    expect(commandEnvelopeSchema.safeParse({ version: 1, command: "status.show", status: "usage", code: "command.invalid-input", exitCode: 1, message: "Bad usage" }).success).toBe(false);
    expect(commandEnvelopeSchema.safeParse({ version: 1, command: "status.show", status: "error", code: "command.bad", exitCode: 1.5, message: "Bad" }).success).toBe(false);
  });

  test("accepts top-level failure facts and navigation on every status", () => {
    const facts = {
      category: "state",
      cause: "plan.stale",
      commitState: "none",
      retryable: true,
      diagnosticId: "diag-1",
      next: [["mstar", "plan", "show", "--plan", "plan-1"]],
    };
    expect(commandEnvelopeSchema.safeParse({
      version: 1, command: "status.show", status: "ok", code: "status.ok", exitCode: 0, data: {}, next: facts.next,
    }).success).toBe(true);
    for (const status of ["refused", "error"] as const) {
      expect(commandEnvelopeSchema.safeParse({
        version: 1, command: "plan.bind", status, code: "plan.stale", exitCode: 1, message: "stale plan", ...facts,
      }).success).toBe(true);
    }
    expect(commandEnvelopeSchema.safeParse({
      version: 1, command: "plan.bind", status: "usage", code: "command.invalid-input", exitCode: 2, message: "invalid input", ...facts,
    }).success).toBe(true);
  });

  test("rejects empty navigation and malformed failure facts", () => {
    const failure = { version: 1, command: "plan.bind", status: "refused", code: "plan.stale", exitCode: 1, message: "stale plan" };
    for (const next of [[], [[]], [[""]]]) {
      expect(commandEnvelopeSchema.safeParse({ ...failure, next }).success).toBe(false);
    }
    expect(commandEnvelopeSchema.safeParse({ ...failure, category: "not-a-category" }).success).toBe(false);
    expect(commandEnvelopeSchema.safeParse({ ...failure, commitState: "done" }).success).toBe(false);
    expect(commandEnvelopeSchema.safeParse({ ...failure, retryable: "yes" }).success).toBe(false);
    expect(commandEnvelopeSchema.safeParse({ ...failure, diagnosticId: "" }).success).toBe(false);
  });

  test("accepts the classifier's explicit empty cause while requiring a diagnostic identity", () => {
    // The no-code taxonomy preserves every string a thrown value carries,
    // including an explicit empty one; only the diagnostic identity must be real.
    // see packages/engine/src/kernel/error-taxonomy.ts (classifyUnexpectedCommandError)
    const failure = { version: 1, command: "plan.bind", status: "error", code: "command.internal", exitCode: 1, message: "boom" };
    expect(commandEnvelopeSchema.safeParse({ ...failure, cause: "", diagnosticId: "diag-1" }).success).toBe(true);
    expect(commandEnvelopeSchema.safeParse({ ...failure, cause: "" }).success).toBe(true);
    expect(commandEnvelopeSchema.safeParse({ ...failure, diagnosticId: "" }).success).toBe(false);
  });
});
