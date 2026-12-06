/**
 * Command failure taxonomy -- the no-code unexpected-handler path.
 *
 * These cases pin the default facts, the abort variant, the preservation of
 * facts a thrown value already carries (directly or under `details`) and the
 * fallback when those facts are invalid.
 */
import { describe, expect, test } from "bun:test";
import { classifyUnexpectedCommandError } from "./error-taxonomy.js";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

describe("classifyUnexpectedCommandError", () => {
  test("defaults a no-code failure to internal, unknown commit and an advisory diagnostic id", () => {
    const facts = classifyUnexpectedCommandError({ command: "plan.complete", error: new Error("boom") });
    expect(facts).toMatchObject({
      category: "internal",
      cause: "command.internal",
      commitState: "unknown",
      retryable: false,
    });
    expect(facts.diagnosticId).toMatch(UUID);
  });

  test("reports an aborted command as state/none with no retry", () => {
    const facts = classifyUnexpectedCommandError({ command: "plan.complete", error: new Error("aborted"), aborted: true });
    expect(facts).toMatchObject({
      category: "state",
      cause: "command.cancelled",
      commitState: "none",
      retryable: false,
    });
    expect(facts.diagnosticId).toMatch(UUID);
  });

  test("preserves valid facts carried by the thrown value", () => {
    const error = Object.assign(new Error("boom"), {
      category: "conflict",
      cause: "plan.revision-stale",
      commitState: "partial",
      retryable: true,
      diagnosticId: "diag-existing",
    });
    expect(classifyUnexpectedCommandError({ command: "plan.complete", error })).toEqual({
      category: "conflict",
      cause: "plan.revision-stale",
      commitState: "partial",
      retryable: true,
      diagnosticId: "diag-existing",
    });
  });

  test("preserves an explicitly supplied empty causal string", () => {
    const error = Object.assign(new Error("boom"), { cause: "" });
    expect(classifyUnexpectedCommandError({ command: "plan.complete", error }).cause).toBe("");
  });

  test("preserves valid facts carried under the thrown value's details", () => {
    const error = Object.assign(new Error("boom"), {
      details: {
        category: "unavailable",
        cause: "store.locked",
        commitState: "none",
        retryable: true,
        diagnosticId: "diag-details",
      },
    });
    expect(classifyUnexpectedCommandError({ command: "store.read", error })).toEqual({
      category: "unavailable",
      cause: "store.locked",
      commitState: "none",
      retryable: true,
      diagnosticId: "diag-details",
    });
  });

  test("falls back to the defaults when carried facts are invalid", () => {
    const error = Object.assign(new Error("boom"), {
      category: "fatal",
      cause: 42,
      commitState: "maybe",
      retryable: "yes",
      diagnosticId: "",
    });
    const facts = classifyUnexpectedCommandError({ command: "plan.complete", error });
    expect(facts).toMatchObject({
      category: "internal",
      cause: "command.internal",
      commitState: "unknown",
      retryable: false,
    });
    expect(facts.diagnosticId).toMatch(UUID);
  });

  test("mints a fresh diagnostic id per classification", () => {
    const first = classifyUnexpectedCommandError({ command: "plan.complete", error: new Error("one") });
    const second = classifyUnexpectedCommandError({ command: "plan.complete", error: new Error("two") });
    expect(first.diagnosticId).toMatch(UUID);
    expect(second.diagnosticId).toMatch(UUID);
    expect(first.diagnosticId).not.toBe(second.diagnosticId);
  });
});
