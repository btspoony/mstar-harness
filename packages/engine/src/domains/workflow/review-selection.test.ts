/**
 * `review-selection` — pure selection and delegation rule invariants.
 * see packages/engine/src/domains/workflow/review-selection.ts
 */
import { describe, expect, test } from "bun:test";
import {
  PROTECTED_CONTROL_OWNERS,
  REVIEW_HANDOFFS,
  REVIEW_RISKS,
  decideDelegation,
  selectReview,
  type DelegationFacts,
  type DelegationReason,
  type ProtectedControl,
  type ReviewRisk,
  type ReviewSelection,
  type ReviewSelectionInput,
} from "./review-selection.js";
import { validateAssignmentFields } from "./dispatch.js";

const codes = (result: { violations: readonly { code: string }[] }): string[] => result.violations.map((entry) => entry.code);

function selectionOf(input: ReviewSelectionInput): ReviewSelection {
  const result = selectReview(input);
  expect(codes(result)).toEqual([]);
  expect(result.ok).toBe(true);
  if (result.selection === undefined) throw new Error("selection missing on a successful result");
  return result.selection;
}

const SPECIFIED_RISK_SEATS: Record<ReviewRisk, 1 | 2> = {
  security: 2,
  permission: 2,
  "destructive-action": 2,
  compliance: 2,
  "pm-acceptance": 2,
  authorization: 2,
  "data-migration": 2,
  concurrency: 2,
  "public-api-compatibility": 1,
  "cross-domain": 1,
};

const SEATS_WITH_LENS: Record<1 | 2, string[]> = { 1: ["qc-specialist"], 2: ["qc-specialist", "qc-specialist-2"] };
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

describe("selectReview — defaults, lenses, task review, overrides, modes, refusals", () => {
  test("sdd defaults, mode suffix, ascending seat ordering, and lens dedup", () => {
    const def = selectionOf({ executionMode: "sdd", risks: [] });
    expect(def).toMatchObject({
      scope: "integrated-deliverable",
      seats: ["qc-specialist"],
      lenses: [],
      taskReview: "none",
      taskReviewReasons: [],
    });
    expect(def.policyOverride).toBeUndefined();
    expect(selectionOf({ executionMode: "sdd (Task 1/6)", risks: [] }).seats).toEqual(["qc-specialist"]);

    for (const [risk, seat] of Object.entries(SPECIFIED_RISK_SEATS) as [ReviewRisk, 1 | 2][]) {
      expect(selectionOf({ executionMode: "sdd", risks: [risk] })).toMatchObject({
        seats: SEATS_WITH_LENS[seat],
        lenses: [{ seat, risk }],
      });
    }
    expect(selectionOf({ executionMode: "sdd", risks: ["security", "permission"] })).toMatchObject({
      seats: ["qc-specialist", "qc-specialist-2"],
      lenses: [{ seat: 2, risk: "security" }, { seat: 2, risk: "permission" }],
    });
    expect(selectionOf({ executionMode: "sdd", risks: ["concurrency", "cross-domain", "data-migration"] }).seats).toEqual([
      "qc-specialist",
      "qc-specialist-2",
    ]);
  });

  test("prBotPresent keeps only mapped lens seats; policyOverride forces dual wave and echoes", () => {
    expect(selectionOf({ executionMode: "sdd", risks: [], prBotPresent: true }).seats).toEqual([]);
    expect(selectionOf({ executionMode: "sdd", risks: ["concurrency"], prBotPresent: true })).toMatchObject({
      seats: ["qc-specialist-2"],
      lenses: [{ seat: 2, risk: "concurrency" }],
    });
    expect(selectionOf({ executionMode: "sdd", risks: ["cross-domain"], prBotPresent: true })).toMatchObject({
      seats: ["qc-specialist"],
      lenses: [{ seat: 1, risk: "cross-domain" }],
    });
    expect(selectionOf({ executionMode: "sdd", risks: ["cross-domain", "concurrency"], prBotPresent: true })).toMatchObject({
      seats: ["qc-specialist", "qc-specialist-2"],
      lenses: [{ seat: 1, risk: "cross-domain" }, { seat: 2, risk: "concurrency" }],
    });

    const override = { owner: "operator", reason: "cross-team contract change" };
    expect(selectionOf({ executionMode: "sdd", risks: [], policyOverride: override })).toMatchObject({
      seats: ["qc-specialist", "qc-specialist-2"],
      policyOverride: override,
    });
    expect(selectionOf({
      executionMode: "sdd",
      risks: ["concurrency"],
      prBotPresent: true,
      policyOverride: { owner: "operator", reason: "unusual provenance" },
    })).toMatchObject({
      seats: ["qc-specialist", "qc-specialist-2"],
      lenses: [{ seat: 2, risk: "concurrency" }],
    });
  });

  test("handoffs and protected controls select task review; non-protected risk does not", () => {
    for (const handoff of REVIEW_HANDOFFS) {
      expect(selectionOf({ executionMode: "sdd", risks: [], handoffs: [handoff] })).toMatchObject({
        taskReview: "selected",
        taskReviewReasons: [handoff],
        seats: ["qc-specialist"],
      });
    }
    const controls: ProtectedControl[] = ["security", "permission", "destructive-action", "compliance", "pm-acceptance"];
    for (const control of controls) {
      expect(selectionOf({ executionMode: "sdd", risks: [control] })).toMatchObject({
        taskReview: "selected",
        taskReviewReasons: [control],
        seats: SEATS_WITH_LENS[SPECIFIED_RISK_SEATS[control]],
      });
    }
    const nonProtected = selectionOf({ executionMode: "sdd", risks: ["data-migration"] });
    expect([nonProtected.taskReview, nonProtected.taskReviewReasons]).toEqual(["none", []]);
    expect(nonProtected.seats).toContain("qc-specialist-2");
  });

  test("unchanged modes: inline and targeted dedup", () => {
    expect(selectionOf({ executionMode: "inline", risks: [], handoffs: [] })).toMatchObject({ seats: ["qc-specialist"], taskReview: "none" });
    expect(selectionOf({ executionMode: "targeted", risks: [], seats: ["qc-specialist-2", "qc-specialist-2", "qc-specialist"] }).seats).toEqual([
      "qc-specialist-2",
      "qc-specialist",
    ]);
  });

  test.each<[ReviewSelectionInput, string, readonly string[] | undefined]>([
    [{ executionMode: "sdd", risks: ["sql-injection"] }, "review-selection.risk.unknown", REVIEW_RISKS],
    [{ executionMode: "sdd", risks: ["  "] }, "review-selection.risk.unknown", undefined],
    [{ executionMode: "sdd", risks: [], handoffs: ["cross-team-review"] }, "review-selection.handoff.unknown", REVIEW_HANDOFFS],
    [{ executionMode: "sdd" } as ReviewSelectionInput, "review-selection.risks.missing", undefined],
    [{ executionMode: "sdd", risks: [], policyOverride: { owner: "  ", reason: "why" } }, "review-selection.policy.owner-missing", undefined],
    [{ executionMode: "sdd", risks: [], policyOverride: { owner: "operator", reason: " " } }, "review-selection.policy.reason-missing", undefined],
    [{ executionMode: "inline", risks: ["security"] }, "review-selection.mode.not-sdd", undefined],
    [{ executionMode: "inline", risks: [], handoffs: ["interface-handoff"] }, "review-selection.mode.not-sdd", undefined],
    [{ executionMode: "inline", risks: [], policyOverride: { owner: "o", reason: "r" } }, "review-selection.mode.not-sdd", undefined],
    [{ executionMode: "targeted", risks: [] }, "dispatch.execution-mode.missing-seats", undefined],
    [{ executionMode: "targeted", risks: [], seats: ["a", "b", "c"] }, "dispatch.execution-mode.too-many-seats", undefined],
    [{ executionMode: "", risks: [] }, "dispatch.execution-mode.missing", undefined],
    [{ executionMode: "parallel", risks: [] }, "dispatch.execution-mode.unknown", undefined],
  ])("refuses invalid selection with %s", (input, code, fixTokens) => {
    const result = selectReview(input);
    expect(result.ok).toBe(false);
    expect(result.selection).toBeUndefined();
    expect(codes(result)).toEqual([code]);
    if (fixTokens) {
      const fix = result.violations[0]?.fix ?? "";
      for (const token of fixTokens) expect(fix).toContain(token);
    }
  });

  test("every protected control names the mechanisms that own it", () => {
    const required: Record<ProtectedControl, readonly string[]> = {
      security: ["composeDispatchGate", "seat 2"],
      permission: ["permission profiles", "resolveAssignmentDispatch"],
      "destructive-action": ["default-branch protection", "merge authorization"],
      compliance: ["Findings cleanup", "unresolved-thread"],
      "pm-acceptance": ["primary PM", "completion.acceptance-advisory"],
    };
    expect(Object.keys(PROTECTED_CONTROL_OWNERS).sort()).toEqual(Object.keys(required).sort());
    for (const [control, tokens] of Object.entries(required) as [ProtectedControl, readonly string[]][]) {
      for (const token of tokens) expect(PROTECTED_CONTROL_OWNERS[control]).toContain(token);
    }
  });
});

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

describe("assignment delegation & review selection validation", () => {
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

  test("review selection is opt-in, validates sdd/inline/targeted/N/A, and supports scalar none", () => {
    for (const fields of [{ execution_mode: "sdd" }, { execution_mode: "inline", review_risks: ["security"] }]) {
      const baseline = validateAssignmentFields(assignmentDocument(fields));
      expect(baseline.ok).toBe(true);
      expect(baseline.violations.some((v) => v.code.startsWith("review-selection."))).toBe(false);
      expect(baseline.review).toBeUndefined();
    }

    const refusalCases: Array<[Record<string, string | string[] | undefined>, string]> = [
      [{ execution_mode: "sdd" }, "review-selection.risks.missing"],
      [{ execution_mode: "sdd", review_risks: ["nonexistent"] }, "review-selection.risk.unknown"],
      [{ execution_mode: "sdd", review_risks: ["security"], review_handoffs: ["made-up"] }, "review-selection.handoff.unknown"],
      [{ execution_mode: "inline", review_risks: ["security"] }, "review-selection.mode.not-sdd"],
      [{ execution_mode: "sdd", review_risks: "security" }, "document.frontmatter.invalid"],
    ];
    for (const [fields, code] of refusalCases) {
      expect(codes(validateAssignmentFields(assignmentDocument(fields), { reviewSelection: true }))).toContain(code);
    }

    const selected = validateAssignmentFields(assignmentDocument({ execution_mode: "sdd", review_risks: ["security"], review_handoffs: ["interface-handoff"] }), { reviewSelection: true });
    expect(selected.review).toMatchObject({ taskReview: "selected", seats: ["qc-specialist", "qc-specialist-2"] });
    expect(selected.review?.taskReviewReasons).toContain("interface-handoff");

    for (const fields of [
      { execution_mode: "sdd", review_risks: ["none"] },
      { execution_mode: "sdd", review_risks: "none" },
      { execution_mode: "sdd", review_risks: "NONE", review_handoffs: "None" },
    ]) {
      const result = validateAssignmentFields(assignmentDocument(fields), { reviewSelection: true });
      expect(codes(result)).toEqual([]);
      expect(result.review).toMatchObject({ taskReview: "none", seats: ["qc-specialist"] });
    }

    for (const execution_mode of ["targeted", "N/A"]) {
      const result = validateAssignmentFields(assignmentDocument({ execution_mode }), { reviewSelection: true });
      expect([result.ok, result.review]).toEqual([true, undefined]);
    }
  });
});

const UNMEASURED = { repeatedReads: null, usage: null, latencyMs: null } as const;

describe("completion-scoped review scenarios", () => {
  test("direct, parallel, isolation refusal, integrated, extra lens, and protected risk projections", () => {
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

    const integrated = selectionOf({ executionMode: "sdd", risks: [] });
    expect([integrated.taskReview, integrated.seats.length]).toEqual(["none", 1]);

    const extraLens = selectionOf({ executionMode: "sdd", risks: ["data-migration"] });
    expect([extraLens.lenses, extraLens.taskReview, extraLens.seats.length]).toEqual([[{ seat: 2, risk: "data-migration" }], "none", 2]);

    const protectedRisk = selectionOf({ executionMode: "sdd", risks: ["permission"] });
    expect([protectedRisk.taskReview, protectedRisk.taskReviewReasons, protectedRisk.seats.length]).toEqual(["selected", ["permission"], 2]);
    expect(PROTECTED_CONTROL_OWNERS["pm-acceptance"]).toContain("primary PM");
    expect(codes(decideDelegation({ ...LEAD_FACTS, unit: "engine seat projection", writable: true }))).toEqual(["delegation.direct.not-allowed"]);
  });
});
