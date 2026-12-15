import { describe, expect, test } from "bun:test";
import type { CommandDefinition } from "@mstar-harness/commands";
import { z } from "zod";
import { validateCommandOutcome } from "./outcome.js";

const definition = { id: "plan.status", output: z.object({}) } as unknown as CommandDefinition;

describe("MCP outcome republishing", () => {
  test("preserves top-level navigation and failure facts while rebuilding a refusal", () => {
    const next = [["mstar", "plan", "status", "--plan", "plan-1"]];
    const outcome = validateCommandOutcome(definition, {
      version: 1, command: "plan.status", status: "refused", code: "plan.stale", exitCode: 1,
      message: "stale plan", next,
      category: "state", cause: "plan.stale", commitState: "none", retryable: true, diagnosticId: "diag-1",
      details: { helpRoute: "mstar plan status --help", recovery: "Run mstar plan status." },
    });
    expect(outcome.next).toEqual(next);
    expect(outcome).toMatchObject({ category: "state", cause: "plan.stale", commitState: "none", retryable: true, diagnosticId: "diag-1" });
    expect(outcome.details ?? {}).not.toHaveProperty("next");
    expect(outcome.message).toContain("Next: mstar plan status --plan plan-1");
  });

  test("preserves a usage refusal's top-level navigation and facts", () => {
    const next = [["mstar", "workflow", "resume", "--workflow", "workflow-1"]];
    const outcome = validateCommandOutcome(definition, {
      version: 1, command: "plan.status", status: "usage", code: "command.invalid-input", exitCode: 2,
      message: "invalid input", next, category: "input", cause: "plan.invalid-input", commitState: "none",
      retryable: true, diagnosticId: "diag-2",
      details: { helpRoute: "mstar workflow resume --help" },
    });
    expect(outcome.status).toBe("usage");
    expect(outcome.next).toEqual(next);
    expect(outcome).toMatchObject({ category: "input", cause: "plan.invalid-input", diagnosticId: "diag-2" });
    expect(outcome.details ?? {}).not.toHaveProperty("next");
  });

  test("never reads or writes details.next", () => {
    const outcome = validateCommandOutcome(definition, {
      version: 1, command: "plan.status", status: "refused", code: "plan.stale", exitCode: 1,
      message: "stale plan", details: { next: [["mstar", "plan", "status"]], helpRoute: "mstar plan status --help" },
    });
    expect(outcome).not.toHaveProperty("next");
    expect(outcome.details ?? {}).not.toHaveProperty("next");
    expect(outcome.message).not.toContain("Next:");
  });

  test("a refused message that already carries its registry suffix is published once", () => {
    // see packages/commands/src/envelope.ts (refusalMessageBody) — the MCP surface
    // re-publishes the registry continuation; an already-suffixed body must not
    // gain a second copy.
    const next = [["mstar", "plan", "status", "--plan", "plan-1"]];
    const message = "stale plan\nHelp: mstar plan status --help\nRecovery: Run mstar plan status.\nNext: mstar plan status --plan plan-1";
    const outcome = validateCommandOutcome(definition, {
      version: 1, command: "plan.status", status: "refused", code: "plan.stale", exitCode: 1,
      message, next, details: { helpRoute: "mstar plan status --help", recovery: "Run mstar plan status." },
    });
    expect(outcome.message.match(/Next:/g)?.length).toBe(1);
    expect(outcome.message.match(/Recovery:/g)?.length).toBe(1);
    expect(outcome.message).toContain("Next: mstar plan status --plan plan-1");
  });

  test("publishes the classifier's explicit empty cause unchanged", () => {
    // The taxonomy preserves an explicit empty causal string; MCP's failure
    // validation must not turn that supported outcome into a thrown error.
    // see packages/engine/src/kernel/error-taxonomy.ts (classifyUnexpectedCommandError)
    const outcome = validateCommandOutcome(definition, {
      version: 1, command: "plan.status", status: "error", code: "command.internal", exitCode: 1,
      message: "unexpected failure",
      category: "internal", cause: "", commitState: "unknown", retryable: false, diagnosticId: "diag-empty",
    });
    expect(outcome).toMatchObject({
      status: "error", code: "command.internal", category: "internal", cause: "",
      commitState: "unknown", retryable: false, diagnosticId: "diag-empty",
    });
  });

  test("drops a retired nested next from an error outcome without promoting it", () => {
    const next = [["mstar", "plan", "status", "--plan", "plan-1"]];
    const outcome = validateCommandOutcome(definition, {
      version: 1, command: "plan.status", status: "error", code: "command.internal", exitCode: 1,
      message: "unexpected failure", next,
      category: "internal", cause: "command.internal", commitState: "unknown", retryable: false, diagnosticId: "diag-3",
      details: { next: [["mstar", "plan", "status"]], parser: "engine" },
    });
    expect(outcome.status).toBe("error");
    expect(outcome.next).toEqual(next);
    expect(outcome).toMatchObject({
      category: "internal", cause: "command.internal", commitState: "unknown", retryable: false, diagnosticId: "diag-3",
    });
    expect(outcome.details ?? {}).not.toHaveProperty("next");
    expect(outcome.details).toMatchObject({ parser: "engine" });
  });
});
