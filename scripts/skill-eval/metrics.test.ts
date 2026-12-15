/**
 * scripts/skill-eval/metrics.test.ts — metric contract.
 *
 * Synthetic usage observations and invocation records only: these prove the
 * aggregation vocabulary, never a real model's token consumption.
 */
import { describe, expect, test } from "bun:test";
import {
  AGENT_CALLS_REASON,
  BOUNDARY_VIOLATIONS_REASON,
  aggregateUsage,
  capFrequency,
  deriveFriction,
  deriveToolAdmission,
  NO_RESULT_BYTES_REASON,
  p75,
  parseToolBoundary,
  resumeSuccessRate,
  TRUNCATED_CALLS_REASON,
  USAGE_BASES,
  type ToolAdmissionCall,
  type UsageBasis,
} from "./metrics.ts";
import type { UsageObservation } from "./runner.ts";

function usageEvent(line: number, usage: Record<string, number>): UsageObservation {
  return { line, eventId: null, usage };
}

describe("aggregateUsage", () => {
  test("per-turn basis sums input, cached, output and reasoning; total = input + output", () => {
    const result = aggregateUsage(
      [
        usageEvent(1, { input_tokens: 100, cached_input_tokens: 20, output_tokens: 30, reasoning_output_tokens: 5 }),
        usageEvent(2, { input_tokens: 50, cached_input_tokens: 0, output_tokens: 10, reasoning_output_tokens: 2 }),
      ],
      "per_turn",
    );

    expect(result.reason).toBeNull();
    expect(result.totals).toEqual({
      inputTokens: 150,
      cachedInputTokens: 20,
      outputTokens: 40,
      reasoningOutputTokens: 7,
      totalTokens: 190,
    });
  });

  test("cached and reasoning tokens are subsets, never added twice to the total", () => {
    const result = aggregateUsage(
      [usageEvent(1, { input_tokens: 100, cached_input_tokens: 60, output_tokens: 20, reasoning_output_tokens: 10 })],
      "per_turn",
    );

    expect(result.totals!.totalTokens).toBe(120);
    expect(result.totals!.cachedInputTokens).toBe(60);
    expect(result.totals!.reasoningOutputTokens).toBe(10);
  });

  test("an event missing a required counter keeps every total null with a reason", () => {
    const complete = { input_tokens: 100, cached_input_tokens: 0, output_tokens: 20, reasoning_output_tokens: 0 };
    for (const key of ["input_tokens", "cached_input_tokens", "output_tokens", "reasoning_output_tokens"] as const) {
      const usage = { ...complete };
      delete (usage as Record<string, number>)[key];
      const result = aggregateUsage([usageEvent(3, usage)], "per_turn");

      expect(result.totals).toBeNull();
      expect(result.reason).toContain("missing");
      expect(result.reason).toContain(key);
    }
  });

  test("a non-numeric subset counter keeps usage incomplete", () => {
    const result = aggregateUsage(
      [usageEvent(4, { input_tokens: 100, cached_input_tokens: Number.NaN, output_tokens: 20, reasoning_output_tokens: 0 })],
      "per_turn",
    );

    expect(result.totals).toBeNull();
    expect(result.reason).toContain("cached_input_tokens");
  });

  test("unknown basis keeps totals null and says why", () => {
    const result = aggregateUsage([usageEvent(1, { input_tokens: 1, output_tokens: 2 })], "unknown");

    expect(result.totals).toBeNull();
    expect(result.reason).toContain("unknown");
  });

  test("cumulative basis is not attributable per turn", () => {
    const result = aggregateUsage([usageEvent(1, { input_tokens: 1, output_tokens: 2 })], "cumulative");

    expect(result.totals).toBeNull();
    expect(result.reason).toContain("cumulative");
  });

  test("missing usage events stay null under every basis", () => {
    for (const basis of USAGE_BASES satisfies readonly UsageBasis[]) {
      const result = aggregateUsage([], basis);
      expect(result.totals).toBeNull();
      expect(result.reason).toContain("no usage events");
    }
  });
});

describe("deriveFriction", () => {
  test("routine failures are not refusals; retries pair one failure with the next repeated attempt", () => {
    const friction = deriveFriction([
      { identity: "1", itemType: "command_execution", outcome: "failed", commandText: "bun test" },
      { identity: "2", itemType: "command_execution", outcome: "succeeded", commandText: "bun  test" },
      { identity: "3", itemType: "command_execution", outcome: "succeeded", commandText: "bun test" },
    ]);

    expect(friction).toEqual({ refusalProxy: 0, retryProxy: 1, repeatedReadProxy: 0, unknownOutcome: 0 });
  });

  test("only scanner-observed structured refusals count as refusals", () => {
    const friction = deriveFriction([
      { identity: "1", itemType: "command_execution", outcome: "failed", commandText: "bun test" },
      { identity: "2", itemType: "command_execution", outcome: "failed", commandText: "mstar issue close", structuredRefusal: true },
      { identity: "3", itemType: "command_execution", outcome: "succeeded", commandText: "mstar schema", structuredRefusal: true },
    ]);

    expect(friction.refusalProxy).toBe(2);
  });

  test("a failed read counts as the first read occurrence and its next attempt as both retry and repeated read", () => {
    const friction = deriveFriction([
      { identity: "1", itemType: "file_read", outcome: "failed", commandText: "cat a.ts" },
      { identity: "2", itemType: "file_read", outcome: "succeeded", commandText: "cat a.ts" },
      { identity: "3", itemType: "command_execution", outcome: "succeeded", commandText: "cat a.ts" },
    ]);

    expect(friction).toEqual({ refusalProxy: 0, retryProxy: 1, repeatedReadProxy: 2, unknownOutcome: 0 });
  });

  test("a failed retry is still a retry, and a later success clears the pending failure", () => {
    const friction = deriveFriction([
      { identity: "1", itemType: "command_execution", outcome: "failed", commandText: "bun run lint" },
      { identity: "2", itemType: "command_execution", outcome: "failed", commandText: "bun run lint" },
      { identity: "3", itemType: "command_execution", outcome: "succeeded", commandText: "bun run lint" },
      { identity: "4", itemType: "command_execution", outcome: "succeeded", commandText: "bun run lint" },
    ]);

    expect(friction.retryProxy).toBe(2);
  });

  test("one failure followed by an unknown-outcome attempt and a success is one retry", () => {
    const friction = deriveFriction([
      { identity: "1", itemType: "command_execution", outcome: "failed", commandText: "bun run lint" },
      { identity: "2", itemType: "command_execution", outcome: "unknown", commandText: "bun run lint" },
      { identity: "3", itemType: "command_execution", outcome: "succeeded", commandText: "bun run lint" },
    ]);

    expect(friction.retryProxy).toBe(1);
    expect(friction.unknownOutcome).toBe(1);
  });

  test("unrelated repeats are neither retries nor reads; unknown outcomes stay counted", () => {
    const friction = deriveFriction([
      { identity: "1", itemType: "command_execution", outcome: "succeeded", commandText: "bun run lint" },
      { identity: "2", itemType: "command_execution", outcome: "succeeded", commandText: "bun run lint" },
      { identity: null, itemType: "tool_call", outcome: "unknown", commandText: null },
    ]);

    expect(friction).toEqual({ refusalProxy: 0, retryProxy: 0, repeatedReadProxy: 0, unknownOutcome: 1 });
  });

  test("a command without text cannot be classified as a retry or a repeated read", () => {
    const friction = deriveFriction([
      { identity: "1", itemType: "file_read", outcome: "failed", commandText: null },
      { identity: "2", itemType: "file_read", outcome: "succeeded", commandText: null },
    ]);

    expect(friction).toEqual({ refusalProxy: 0, retryProxy: 0, repeatedReadProxy: 0, unknownOutcome: 0 });
  });
});

describe("observed call-count limitation", () => {
  test("AGENT_CALLS_REASON names the missing verified sub-agent shape", () => {
    expect(AGENT_CALLS_REASON).toContain("no verified sub-agent invocation shape");
    expect(AGENT_CALLS_REASON).toContain("host");
  });
});

describe("run limit metrics", () => {
  test("capFrequency divides timed_out units by requested units and stays null for zero requested", () => {
    expect(capFrequency(1, 4)).toBe(0.25);
    expect(capFrequency(0, 4)).toBe(0);
    expect(capFrequency(0, 0)).toBeNull();
    expect(capFrequency(1, 0)).toBeNull();
  });

  test("resumeSuccessRate divides succeeded by attempted and stays null without an attempt", () => {
    expect(resumeSuccessRate(2, 1)).toBe(0.5);
    expect(resumeSuccessRate(1, 1)).toBe(1);
    expect(resumeSuccessRate(0, 0)).toBeNull();
  });
});

function toolCall(overrides: Partial<ToolAdmissionCall> = {}): ToolAdmissionCall {
  return {
    itemType: "mcp_tool_call",
    outcome: "succeeded",
    commandText: "mcp tools/call mstar_schema",
    structuredRefusal: false,
    errorText: null,
    toolName: "mstar_schema",
    resultBytes: 120,
    truncated: false,
    truncationObservable: false,
    ...overrides,
  };
}

describe("deriveToolAdmission", () => {
  test("selectionErrors count server tool-surface failures and never overlap structured refusals", () => {
    const calls: ToolAdmissionCall[] = [
      toolCall({ outcome: "failed", errorText: "error -32602: Tool mstar_schem not found", commandText: "mcp tools/call mstar_schem", toolName: "mstar_schem" }),
      toolCall({ outcome: "failed", errorText: "unknown action for mstar_schema; available actions: schema" }),
      toolCall({ outcome: "failed", errorText: "invalid params for action schema" }),
      toolCall({ outcome: "failed", errorText: "AUTHORIZATION-REQUIRED: need approval", structuredRefusal: true }),
      toolCall({ outcome: "failed", errorText: "-32602 unknown action", structuredRefusal: true }),
      toolCall({ outcome: "failed", errorText: "process exited with code 1" }),
      toolCall({ outcome: "succeeded", errorText: null }),
    ];
    const admission = deriveToolAdmission(calls);
    const friction = deriveFriction(calls.map((call, index) => ({ identity: String(index), ...call })));
    expect(admission.selectionErrors).toBe(3);
    expect(friction.refusalProxy).toBe(2);
    expect(admission.selectionErrors + friction.refusalProxy).toBe(5);
  });

  test("repeatedCalls count repeated successful non-read calls, excluding read-shaped and retry", () => {
    const admission = deriveToolAdmission([
      toolCall({ commandText: "mstar issue show --id I-1", toolName: "mstar_issue" }),
      toolCall({ commandText: "mstar  issue show --id I-1", toolName: "mstar_issue" }),
      toolCall({ commandText: "mstar issue show --id I-1", toolName: "mstar_issue" }),
      toolCall({ outcome: "failed", commandText: "mstar issue show --id I-1", toolName: "mstar_issue" }),
      toolCall({ commandText: "mstar issue show --id I-1", toolName: "mstar_issue" }),
      toolCall({ commandText: "mstar issue show --id I-1", toolName: "mstar_issue" }),
      toolCall({ itemType: "file_read", commandText: "cat a.ts" }),
      toolCall({ itemType: "file_read", commandText: "cat a.ts" }),
      toolCall({ itemType: "command_execution", commandText: "cat a.ts" }),
      toolCall({ itemType: "command_execution", commandText: "cat a.ts" }),
      toolCall({ itemType: "command_execution", commandText: "bun test" }),
      toolCall({ itemType: "command_execution", commandText: "bun test" }),
      toolCall({ commandText: null }),
      toolCall({ commandText: null }),
    ]);
    expect(admission.repeatedCalls).toBe(4);
  });

  test("repeatedCalls distinguish observed arguments, normalize key order, and fall back to command text when absent", () => {
    const distinct = deriveToolAdmission([
      toolCall({ arguments: { action: "schema", family: "issue" } }),
      toolCall({ arguments: { action: "schema", family: "plan" } }),
      toolCall({ arguments: { family: "plan", action: "schema" } }),
      toolCall({ arguments: { action: "schema", family: "issue" } }),
    ]);
    expect(distinct.repeatedCalls).toBe(2);

    const absent = deriveToolAdmission([
      toolCall(),
      toolCall(),
    ]);
    expect(absent.repeatedCalls).toBe(1);

    const retry = deriveToolAdmission([
      toolCall({ outcome: "failed", arguments: { action: "schema", family: "issue" } }),
      toolCall({ arguments: { action: "schema", family: "plan" } }),
      toolCall({ arguments: { action: "schema", family: "issue" } }),
    ]);
    expect(retry.repeatedCalls).toBe(0);
  });

  test("resultBytes report observed max and total; truncatedCalls stays null with a reason without an explicit marker", () => {
    const unmarked = deriveToolAdmission([
      toolCall({ resultBytes: 100 }),
      toolCall({ resultBytes: 250 }),
    ]);
    expect(unmarked.resultBytes).toEqual({ max: 250, total: 350 });
    expect(unmarked.reasons.resultBytes).toBeNull();
    expect(unmarked.truncatedCalls).toBeNull();
    expect(unmarked.reasons.truncatedCalls).toBe(TRUNCATED_CALLS_REASON);
    expect(TRUNCATED_CALLS_REASON).toBe("the event stream carries no explicit truncation marker");

    const malformed = deriveToolAdmission([toolCall({ resultBytes: undefined })]);
    expect(malformed.resultBytes).toBeNull();
    expect(malformed.reasons.resultBytes).toBe(NO_RESULT_BYTES_REASON);

    const marked = deriveToolAdmission([
      toolCall({ resultBytes: 100, truncated: true, truncationObservable: true }),
      toolCall({ resultBytes: 250, truncated: false, truncationObservable: true }),
    ]);
    expect(marked.truncatedCalls).toBe(1);
    expect(marked.reasons.truncatedCalls).toBeNull();
  });

  test("boundaryViolations stay null with a reason without a declaration and count forbidden or out-of-set targets when declared", () => {
    const calls = [
      toolCall({ toolName: "mstar_schema" }),
      toolCall({ toolName: "tools/list" }),
      toolCall({ toolName: "mstar_issue" }),
      toolCall({ toolName: "mstar_issue" }),
      toolCall({ toolName: "mstar_plan" }),
      toolCall({ toolName: null }),
    ];
    const undeclared = deriveToolAdmission(calls, null);
    expect(undeclared.boundaryViolations).toBeNull();
    expect(undeclared.reasons.boundaryViolations).toBe(BOUNDARY_VIOLATIONS_REASON);
    expect(BOUNDARY_VIOLATIONS_REASON).toBe("the case declares no tool boundary");

    const boundary = parseToolBoundary({ allowedTools: ["mstar_schema", "tools/list"], forbiddenTools: ["mstar_issue"] });
    expect(boundary).not.toBeNull();
    const declared = deriveToolAdmission(calls, boundary);
    expect(declared.boundaryViolations).toBe(3);
    expect(declared.reasons.boundaryViolations).toBeNull();
    expect(parseToolBoundary({})).toBeNull();
    expect(parseToolBoundary(null)).toBeNull();
  });

  test("parseToolBoundary fails closed on malformed entries and mixed valid/malformed keys", () => {
    expect(parseToolBoundary({ allowedTools: [] })).toEqual({ allowedTools: [] });
    expect(parseToolBoundary({ forbiddenTools: [42] })).toBeNull();
    expect(parseToolBoundary({ allowedTools: ["mstar_schema", ""] })).toBeNull();
    expect(parseToolBoundary({ allowedTools: "mstar_schema" })).toBeNull();
    expect(parseToolBoundary({ allowedTools: ["mstar_schema"], forbiddenTools: 42 })).toBeNull();
    expect(parseToolBoundary({ allowedTools: ["mstar_schema"], forbiddenTools: [42] })).toBeNull();
    expect(parseToolBoundary({ allowedTools: ["mstar_schema"], forbiddenTools: [] })).toEqual({
      allowedTools: ["mstar_schema"],
      forbiddenTools: [],
    });
  });
});

describe("p75", () => {
  test("empty yields null and a singleton yields itself", () => {
    expect(p75([])).toBeNull();
    expect(p75([7])).toBe(7);
  });

  test("uses nearest-rank on the sorted values", () => {
    expect(p75([1, 2])).toBe(2);
    expect(p75([40, 10, 30, 20])).toBe(30);
    expect(p75([5, 1, 3])).toBe(5);
  });
});
