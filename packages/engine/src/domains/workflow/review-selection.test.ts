/**
 * `review-selection` — pure delegation rule invariants and assignment
 * delegation validation.
 * see packages/engine/src/domains/workflow/review-selection.ts
 */
import { describe, expect, test } from "bun:test";
import {
  decideDelegation,
  type DelegationFacts,
  type DelegationReason,
} from "./review-selection.js";
import { validateAssignmentFields } from "./dispatch.js";

const codes = (result: { violations: readonly { code: string }[] }): string[] => result.violations.map((entry) => entry.code);

const DELEGATION_REASONS: readonly DelegationReason[] = [
  "facts-in-context",
  "separate-context",
  "parallel-work",
  "fresh-inspection",
  "narrower-permissions",
  "independent-control",
];

const LEAD_FACTS: DelegationFacts = {
  unit: "docs refresh",
  writable: false,
  factsInContext: true,
  isolationNeeded: false,
  isolated: false,
  freshInspectionNeeded: false,
  narrowerPermissionsNeeded: false,
  directWriteAllowed: false,
  protectedRisks: [],
  reason: "the facts are in context, so no handoff is worth its cost",
};

function assignmentDocument(fields: Record<string, string | string[] | undefined>): string {
  const base: Record<string, string | string[] | undefined> = {
    execute_as: "fullstack-dev",
    delegation: "forbidden",
    task_category: "logic",
    working_branch: "feature/foo",
    task_budget: "S \u2014 one implementer round",
    ...fields,
  };
  const lines = ["---"];
  for (const [key, value] of Object.entries(base)) {
    if (value === undefined) continue;
    if (Array.isArray(value)) {
      if (value.length === 0) lines.push(`${key}: []`);
      else {
        lines.push(`${key}:`);
        for (const item of value) lines.push(`- ${item}`);
      }
    } else lines.push(`${key}: ${value}`);
  }
  lines.push("---", "", "## Assignment", "");
  return lines.join("\n");
}

describe("decideDelegation — pure rules", () => {
  test("facts-in-context keeps lead (read-only and authorized writable); each delegation fact moves to child in rule order", () => {
    expect(decideDelegation(LEAD_FACTS).decision).toEqual({
      unit: "docs refresh",
      execution: "lead",
      reasons: ["facts-in-context"],
      reason: LEAD_FACTS.reason,
    });
    expect(decideDelegation({ ...LEAD_FACTS, writable: true, directWriteAllowed: true }).decision).toMatchObject({
      execution: "lead",
      reasons: ["facts-in-context"],
    });

    const singleFacts: Array<[Partial<DelegationFacts>, DelegationReason]> = [
      [{ factsInContext: false }, "separate-context"],
      [{ isolationNeeded: true, isolated: true }, "parallel-work"],
      [{ freshInspectionNeeded: true }, "fresh-inspection"],
      [{ narrowerPermissionsNeeded: true }, "narrower-permissions"],
      [{ protectedRisks: ["security"] }, "independent-control"],
    ];
    for (const [facts, reason] of singleFacts) {
      expect(decideDelegation({ ...LEAD_FACTS, ...facts }).decision).toMatchObject({
        execution: "child",
        reasons: [reason],
        reason: LEAD_FACTS.reason,
      });
    }
    expect(decideDelegation({
      ...LEAD_FACTS,
      factsInContext: false,
      isolationNeeded: true,
      isolated: true,
      freshInspectionNeeded: true,
      narrowerPermissionsNeeded: true,
      protectedRisks: ["permission"],
    }).decision?.reasons).toEqual(["separate-context", "parallel-work", "fresh-inspection", "narrower-permissions", "independent-control"]);
  });

  test.each<[Partial<DelegationFacts>, string, string | undefined]>([
    [{ reason: "   " }, "delegation.reason.missing", undefined],
    [{ writable: true, directWriteAllowed: false }, "delegation.direct.not-allowed", undefined],
    [{ writable: true, isolationNeeded: true, isolated: false }, "delegation.isolation.missing", "worktree verify --l2 --tracks"],
  ])("refuses invalid delegation facts with %s", (overrides, code, fixToken) => {
    const result = decideDelegation({ ...LEAD_FACTS, ...overrides });
    expect(codes(result)).toEqual([code]);
    if (fixToken) expect(result.violations[0]?.fix).toContain(fixToken);
  });
});

describe("assignment delegation validation", () => {
  test.each<[Record<string, string | string[] | undefined>, string, readonly string[] | undefined]>([
    [{ write_domain: "work", delegation_reason: '"  "' }, "delegation.reason.missing", undefined],
    [{ execute_as: "verifier", write_domain: "work", delegation_reasons: ["facts-in-context"], delegation_reason: "in context" }, "delegation.direct.not-allowed", undefined],
    [{ write_domain: "work", working_branch: ["feature/a", "feature/b"], delegation_reasons: ["parallel-work"], delegation_reason: "two tracks" }, "delegation.isolation.missing", undefined],
    [{ delegation_reasons: ["facts-in-context", "parallel-work"], delegation_reason: "contradictory" }, "assignment.field.delegation-reasons-conflict", undefined],
    [{ delegation_reasons: ["made-up"], delegation_reason: "reason" }, "assignment.field.delegation-reason-unknown", DELEGATION_REASONS],
    [{ delegation_isolated: "yes", delegation_reason: "reason" }, "assignment.field.delegation-isolated-invalid", undefined],
  ])("F1 delegation refusal %s", (fields, code, fixTokens) => {
    const result = validateAssignmentFields(assignmentDocument(fields));
    expect(codes(result)).toEqual([code]);
    expect(result.delegation).toBeUndefined();
    if (fixTokens) {
      const fix = result.violations[0]?.fix ?? "";
      for (const token of fixTokens) expect(fix).toContain(token);
    }
  });

  test("parallel isolation, unit fallback order, declaration-free omission, and empty delegation_reasons recovery", () => {
    const bare = validateAssignmentFields(assignmentDocument({}));
    expect([bare.ok, bare.violations, Object.hasOwn(bare, "delegation"), Object.hasOwn(bare, "review")]).toEqual([true, [], false, false]);

    const isolated = validateAssignmentFields(assignmentDocument({
      write_domain: "work",
      working_branch: ["feature/a", "feature/b"],
      delegation_reasons: ["parallel-work"],
      delegation_reason: "two tracks write one package",
      delegation_isolated: "true",
    }));
    expect(isolated.delegation).toEqual({ unit: "assignment", execution: "child", reasons: ["parallel-work"], reason: "two tracks write one package" });

    expect(validateAssignmentFields(assignmentDocument({ delegation_unit: "Task 2", delegation_reason: "child owns this unit" })).delegation).toEqual({
      unit: "Task 2",
      execution: "child",
      reasons: ["separate-context"],
      reason: "child owns this unit",
    });
    expect(validateAssignmentFields(assignmentDocument({ delegation_reasons: ["facts-in-context"], delegation_reason: "in context" })).delegation).toMatchObject({ execution: "lead", reasons: ["facts-in-context"] });
    expect(validateAssignmentFields(assignmentDocument({ plan_id: "20261216-synthetic-plan", delegation_reason: "child owns" })).delegation?.unit).toBe("20261216-synthetic-plan");
    expect(validateAssignmentFields(assignmentDocument({ delegation_reason: "child owns" }), { unit: "task-2-report.md" }).delegation?.unit).toBe("task-2-report.md");
    expect(validateAssignmentFields(assignmentDocument({ plan_id: "plan-x", delegation_unit: "Task 7", delegation_reason: "child owns" }), { unit: "file.md" }).delegation?.unit).toBe("Task 7");

    const empty = validateAssignmentFields(assignmentDocument({
      delegation_reasons: [],
      delegation_reason: "child owns this unit",
      delegation_isolated: "true",
      delegation_unit: "Task 4",
    }));
    expect(codes(empty)).toEqual(["assignment.field.delegation-reasons-empty"]);
    expect(empty.delegation).toBeUndefined();
    const entry = empty.violations[0]!;
    for (const key of ["delegation_reasons", "delegation_reason", "delegation_isolated", "delegation_unit"]) {
      expect(entry.message).toContain(key);
      expect(entry.fix).toContain(key);
    }
    for (const token of ["non-empty", "remove", "omit", "omit the optional delegation decision"]) {
      expect(entry.message).toContain(token);
      if (token !== "non-empty") expect(entry.fix).toContain(token);
    }
    for (const reason of DELEGATION_REASONS) expect(entry.fix).toContain(reason);
  });
});

const UNMEASURED = { repeatedReads: null, usage: null, latencyMs: null } as const;

describe("completion-scoped delegation scenarios", () => {
  test("direct, parallel, isolation refusal and integrated projections", () => {
    const direct = decideDelegation({ ...LEAD_FACTS, writable: true, directWriteAllowed: true });
    expect({ outcome: "success", violations: codes(direct), execution: direct.decision?.execution, reviewCalls: 0, childCalls: 0, ...UNMEASURED })
      .toEqual({ outcome: "success", violations: [], execution: "lead", reviewCalls: 0, childCalls: 0, ...UNMEASURED });

    const parallel = ["engine seat projection", "commands seat verb"].map((unit) =>
      decideDelegation({ ...LEAD_FACTS, unit, writable: true, isolationNeeded: true, isolated: true, directWriteAllowed: true }),
    );
    expect(parallel.map((r) => r.decision?.reasons)).toEqual([["parallel-work"], ["parallel-work"]]);
    expect({ violations: parallel.flatMap(codes), childCalls: parallel.filter((r) => r.decision?.execution === "child").length })
      .toEqual({ violations: [], childCalls: 2 });

    expect(codes(decideDelegation({ ...LEAD_FACTS, unit: "commands seat verb", writable: true, isolationNeeded: true })))
      .toEqual(["delegation.isolation.missing"]);
    expect(codes(decideDelegation({ ...LEAD_FACTS, unit: "engine seat projection", writable: true }))).toEqual(["delegation.direct.not-allowed"]);
  });
});
