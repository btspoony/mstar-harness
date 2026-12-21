/**
 * `review-selection` — fixtures for the pure selection and delegation rules.
 * Every case drives the exported function and reads the returned `selection`,
 * `decision` or refusal code; no case inspects this module's source shape.
 *
 * see packages/engine/src/domains/workflow/review-selection.ts for the interface
 * and the tables these fixtures read instead of restating them.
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

function codes(result: { violations: readonly { code: string }[] }): string[] {
  return result.violations.map((entry) => entry.code);
}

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

const SEATS_WITH_LENS: Record<1 | 2, string[]> = {
  1: ["qc-specialist"],
  2: ["qc-specialist", "qc-specialist-2"],
};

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

describe("default selection", () => {
  test("sdd with an empty risk list selects the single integrated seat", () => {
    const selection = selectionOf({ executionMode: "sdd", risks: [] });
    expect(selection.scope).toBe("integrated-deliverable");
    expect(selection.seats).toEqual(["qc-specialist"]);
    expect(selection.lenses).toEqual([]);
    expect(selection.taskReview).toBe("none");
    expect(selection.taskReviewReasons).toEqual([]);
    expect(selection.policyOverride).toBeUndefined();
  });

  test("an execution-mode suffix is read as its mode token", () => {
    expect(selectionOf({ executionMode: "sdd (Task 1/6)", risks: [] }).seats).toEqual(["qc-specialist"]);
  });
});

describe("risk lenses", () => {
  test("each specified risk selects its own seat and lens", () => {
    for (const [risk, seat] of Object.entries(SPECIFIED_RISK_SEATS) as [ReviewRisk, 1 | 2][]) {
      const selection = selectionOf({ executionMode: "sdd", risks: [risk] });
      expect(selection.seats).toEqual(SEATS_WITH_LENS[seat]);
      expect(selection.lenses).toEqual([{ seat, risk }]);
    }
  });

  test("two risks on one lens add one seat and keep two lens rows", () => {
    const selection = selectionOf({ executionMode: "sdd", risks: ["security", "permission"] });
    expect(selection.seats).toEqual(["qc-specialist", "qc-specialist-2"]);
    expect(selection.lenses).toEqual([
      { seat: 2, risk: "security" },
      { seat: 2, risk: "permission" },
    ]);
  });

  test("seats come out ascending however the risks are ordered", () => {
    const selection = selectionOf({ executionMode: "sdd", risks: ["concurrency", "cross-domain", "data-migration"] });
    expect(selection.seats).toEqual(["qc-specialist", "qc-specialist-2"]);
  });

  test("prBotPresent drops the default seat when no risks are declared and keeps only mapped lens seats for declared risks", () => {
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
      lenses: [
        { seat: 1, risk: "cross-domain" },
        { seat: 2, risk: "concurrency" },
      ],
    });
  });
});

describe("task review", () => {
  test("each handoff selects a task review and is listed as its reason", () => {
    for (const handoff of REVIEW_HANDOFFS) {
      const selection = selectionOf({ executionMode: "sdd", risks: [], handoffs: [handoff] });
      expect(selection.taskReview).toBe("selected");
      expect(selection.taskReviewReasons).toEqual([handoff]);
      expect(selection.seats).toEqual(["qc-specialist"]);
    }
  });

  test("every protected control selects a task review and its specified seat", () => {
    const controls: ProtectedControl[] = ["security", "permission", "destructive-action", "compliance", "pm-acceptance"];
    for (const control of controls) {
      const selection = selectionOf({ executionMode: "sdd", risks: [control] });
      expect(selection.taskReview).toBe("selected");
      expect(selection.taskReviewReasons).toEqual([control]);
      expect(selection.seats).toEqual(SEATS_WITH_LENS[SPECIFIED_RISK_SEATS[control]]);
    }
  });

  test("a risk outside the protected controls selects no task review", () => {
    const selection = selectionOf({ executionMode: "sdd", risks: ["data-migration"] });
    expect(selection.taskReview).toBe("none");
    expect(selection.taskReviewReasons).toEqual([]);
    expect(selection.seats).toContain("qc-specialist-2");
  });
});

describe("policy override", () => {
  test("an override selects the full dual wave and is echoed", () => {
    const policyOverride = { owner: "operator", reason: "cross-team contract change" };
    const selection = selectionOf({ executionMode: "sdd", risks: [], policyOverride });
    expect(selection.seats).toEqual(["qc-specialist", "qc-specialist-2"]);
    expect(selection.policyOverride).toEqual(policyOverride);
  });

  test("an override keeps the declared lens rows and selects the dual wave even when prBotPresent is true", () => {
    const selection = selectionOf({
      executionMode: "sdd",
      risks: ["concurrency"],
      prBotPresent: true,
      policyOverride: { owner: "operator", reason: "unusual provenance" },
    });
    expect(selection.seats).toEqual(["qc-specialist", "qc-specialist-2"]);
    expect(selection.lenses).toEqual([{ seat: 2, risk: "concurrency" }]);
  });

  test("a blank owner or reason is refused", () => {
    expect(codes(selectReview({ executionMode: "sdd", risks: [], policyOverride: { owner: "  ", reason: "why" } }))).toEqual([
      "review-selection.policy.owner-missing",
    ]);
    expect(codes(selectReview({ executionMode: "sdd", risks: [], policyOverride: { owner: "operator", reason: " " } }))).toEqual([
      "review-selection.policy.reason-missing",
    ]);
  });
});

describe("refusals", () => {
  test("an unknown risk is refused with every accepted name in the fix", () => {
    const result = selectReview({ executionMode: "sdd", risks: ["sql-injection"] });
    expect(result.ok).toBe(false);
    expect(result.selection).toBeUndefined();
    expect(codes(result)).toEqual(["review-selection.risk.unknown"]);
    const fix = result.violations[0]?.fix ?? "";
    for (const risk of REVIEW_RISKS) expect(fix).toContain(risk);
  });

  test("a blank risk entry is refused as unknown while an empty list declares none", () => {
    expect(codes(selectReview({ executionMode: "sdd", risks: ["  "] }))).toEqual(["review-selection.risk.unknown"]);
    const none = selectionOf({ executionMode: "sdd", risks: [] });
    expect(none.seats).toEqual(["qc-specialist"]);
    expect(none.lenses).toEqual([]);
    expect(none.taskReview).toBe("none");
  });

  test("an unknown handoff is refused with every accepted name in the fix", () => {
    const result = selectReview({ executionMode: "sdd", risks: [], handoffs: ["cross-team-review"] });
    expect(codes(result)).toEqual(["review-selection.handoff.unknown"]);
    const fix = result.violations[0]?.fix ?? "";
    for (const handoff of REVIEW_HANDOFFS) expect(fix).toContain(handoff);
  });

  test("sdd without a risk list is refused", () => {
    const omitted = { executionMode: "sdd" } as ReviewSelectionInput;
    expect(codes(selectReview(omitted))).toEqual(["review-selection.risks.missing"]);
  });

  test("inline refuses review-selection fields", () => {
    expect(codes(selectReview({ executionMode: "inline", risks: ["security"] }))).toEqual(["review-selection.mode.not-sdd"]);
    expect(codes(selectReview({ executionMode: "inline", risks: [], handoffs: ["interface-handoff"] }))).toEqual([
      "review-selection.mode.not-sdd",
    ]);
    expect(codes(selectReview({ executionMode: "inline", risks: [], policyOverride: { owner: "o", reason: "r" } }))).toEqual([
      "review-selection.mode.not-sdd",
    ]);
  });
});

describe("unchanged modes", () => {
  test("inline selects one seat and no task review", () => {
    const selection = selectionOf({ executionMode: "inline", risks: [], handoffs: [] });
    expect(selection.seats).toEqual(["qc-specialist"]);
    expect(selection.taskReview).toBe("none");
  });

  test("targeted de-duplicates the listed seats", () => {
    const selection = selectionOf({
      executionMode: "targeted",
      risks: [],
      seats: ["qc-specialist-2", "qc-specialist-2", "qc-specialist"],
    });
    expect(selection.seats).toEqual(["qc-specialist-2", "qc-specialist"]);
  });

  test("targeted without seats is refused", () => {
    expect(codes(selectReview({ executionMode: "targeted", risks: [] }))).toEqual(["dispatch.execution-mode.missing-seats"]);
  });

  test("targeted with three distinct seats is refused", () => {
    expect(codes(selectReview({ executionMode: "targeted", risks: [], seats: ["a", "b", "c"] }))).toEqual([
      "dispatch.execution-mode.too-many-seats",
    ]);
  });

  test("a missing mode is refused", () => {
    expect(codes(selectReview({ executionMode: "", risks: [] }))).toEqual(["dispatch.execution-mode.missing"]);
  });

  test("an unknown mode is refused", () => {
    expect(codes(selectReview({ executionMode: "parallel", risks: [] }))).toEqual(["dispatch.execution-mode.unknown"]);
  });
});

describe("protected controls", () => {
  const REQUIRED_OWNERS: Record<ProtectedControl, readonly string[]> = {
    security: ["composeDispatchGate", "seat 2"],
    permission: ["permission profiles", "resolveAssignmentDispatch"],
    "destructive-action": ["default-branch protection", "merge authorization"],
    compliance: ["Findings cleanup", "unresolved-thread"],
    "pm-acceptance": ["primary PM", "completion.acceptance-advisory"],
  };

  test("every protected control names the mechanisms that own it", () => {
    expect(Object.keys(PROTECTED_CONTROL_OWNERS).sort()).toEqual(Object.keys(REQUIRED_OWNERS).sort());
    for (const [control, tokens] of Object.entries(REQUIRED_OWNERS) as [ProtectedControl, readonly string[]][]) {
      for (const token of tokens) expect(PROTECTED_CONTROL_OWNERS[control]).toContain(token);
    }
  });
});

describe("delegation", () => {
  test("facts in context keep the unit in the lead", () => {
    const result = decideDelegation(LEAD_FACTS);
    expect(result.ok).toBe(true);
    expect(result.decision).toEqual({
      unit: "docs refresh",
      execution: "lead",
      reasons: ["facts-in-context"],
      reason: "the facts are in context, so no handoff is worth its cost",
    });
  });

  test("each delegation fact alone moves the unit to a child", () => {
    const cases: { facts: Partial<DelegationFacts>; reason: DelegationReason }[] = [
      { facts: { factsInContext: false }, reason: "separate-context" },
      { facts: { isolationNeeded: true, isolated: true }, reason: "parallel-work" },
      { facts: { freshInspectionNeeded: true }, reason: "fresh-inspection" },
      { facts: { narrowerPermissionsNeeded: true }, reason: "narrower-permissions" },
      { facts: { protectedRisks: ["security"] }, reason: "independent-control" },
    ];
    for (const { facts, reason } of cases) {
      const result = decideDelegation({ ...LEAD_FACTS, ...facts });
      expect(result.decision?.execution).toBe("child");
      expect(result.decision?.reasons).toEqual([reason]);
      expect(result.decision?.reason).toBe(LEAD_FACTS.reason);
    }
  });

  test("all delegation facts together report every reason in rule order", () => {
    const result = decideDelegation({
      ...LEAD_FACTS,
      factsInContext: false,
      isolationNeeded: true,
      isolated: true,
      freshInspectionNeeded: true,
      narrowerPermissionsNeeded: true,
      protectedRisks: ["permission"],
    });
    const expected: DelegationReason[] = [
      "separate-context",
      "parallel-work",
      "fresh-inspection",
      "narrower-permissions",
      "independent-control",
    ];
    expect(result.decision?.reasons).toEqual(expected);
  });

  test("a blank reason is refused", () => {
    expect(codes(decideDelegation({ ...LEAD_FACTS, reason: "   " }))).toEqual(["delegation.reason.missing"]);
  });

  test("an unauthorized direct write is refused", () => {
    expect(codes(decideDelegation({ ...LEAD_FACTS, writable: true, directWriteAllowed: false }))).toEqual([
      "delegation.direct.not-allowed",
    ]);
  });

  test("a writable direct unit the seat may write stays in the lead", () => {
    const result = decideDelegation({ ...LEAD_FACTS, writable: true, directWriteAllowed: true });
    expect(result.decision?.execution).toBe("lead");
    expect(result.decision?.reasons).toEqual(["facts-in-context"]);
  });

  test("a writable unit without a verified isolated track is refused", () => {
    const result = decideDelegation({ ...LEAD_FACTS, writable: true, isolationNeeded: true, isolated: false });
    expect(codes(result)).toEqual(["delegation.isolation.missing"]);
    expect(result.violations[0]?.fix).toContain("worktree verify --l2 --tracks");
  });
});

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
      if (value.length === 0) {
        lines.push(`${key}: []`);
      } else {
        lines.push(`${key}:`);
        for (const item of value) lines.push(`- ${item}`);
      }
    } else {
      lines.push(`${key}: ${value}`);
    }
  }
  lines.push("---", "", "## Assignment", "");
  return lines.join("\n");
}

describe("assignment delegation validation", () => {
  test("F1-1 blank delegation_reason is refused", () => {
    const result = validateAssignmentFields(assignmentDocument({ write_domain: "work", delegation_reason: '"  "' }));
    expect(codes(result)).toEqual(["delegation.reason.missing"]);
    expect(result.delegation).toBeUndefined();
  });

  test("F1-2 read-only role cannot claim a writable lead unit", () => {
    const result = validateAssignmentFields(
      assignmentDocument({
        execute_as: "verifier",
        write_domain: "work",
        delegation_reasons: ["facts-in-context"],
        delegation_reason: "facts already in context",
      }),
    );
    expect(codes(result)).toEqual(["delegation.direct.not-allowed"]);
  });

  test("F1-3 parallel writable unit requires verified isolation", () => {
    const base = {
      write_domain: "work",
      working_branch: ["feature/a", "feature/b"],
      delegation_reasons: ["parallel-work"],
      delegation_reason: "two tracks write one package",
    };
    const refused = validateAssignmentFields(assignmentDocument(base));
    expect(codes(refused)).toEqual(["delegation.isolation.missing"]);
    const accepted = validateAssignmentFields(assignmentDocument({ ...base, delegation_isolated: "true" }));
    expect(accepted.ok).toBe(true);
    expect(accepted.violations).toEqual([]);
    expect(accepted.delegation).toEqual({
      unit: "assignment",
      execution: "child",
      reasons: ["parallel-work"],
      reason: "two tracks write one package",
    });
  });

  test("delegation facts derive from declared reasons and unit falls back in order", () => {
    const defaultReasons = validateAssignmentFields(
      assignmentDocument({ delegation_unit: "Task 2", delegation_reason: "child owns this unit" }),
    );
    expect(defaultReasons.delegation).toEqual({
      unit: "Task 2",
      execution: "child",
      reasons: ["separate-context"],
      reason: "child owns this unit",
    });
    const lead = validateAssignmentFields(
      assignmentDocument({ delegation_reasons: ["facts-in-context"], delegation_reason: "facts are in context" }),
    );
    expect(lead.delegation).toEqual({
      unit: "assignment",
      execution: "lead",
      reasons: ["facts-in-context"],
      reason: "facts are in context",
    });
    const fromPlan = validateAssignmentFields(
      assignmentDocument({ plan_id: "20261216-synthetic-plan", delegation_reason: "child owns this unit" }),
    );
    expect(fromPlan.delegation?.unit).toBe("20261216-synthetic-plan");
    const fromOpt = validateAssignmentFields(assignmentDocument({ delegation_reason: "child owns this unit" }), {
      unit: "task-2-report.md",
    });
    expect(fromOpt.delegation?.unit).toBe("task-2-report.md");
    const explicit = validateAssignmentFields(
      assignmentDocument({
        plan_id: "plan-x",
        delegation_unit: "Task 7",
        delegation_reason: "child owns this unit",
      }),
      { unit: "file.md" },
    );
    expect(explicit.delegation?.unit).toBe("Task 7");
  });

  test("F1-4 no delegation or selection keys leaves the base envelope", () => {
    const result = validateAssignmentFields(assignmentDocument({}));
    expect(result.ok).toBe(true);
    expect(result.violations).toEqual([]);
    expect(Object.hasOwn(result, "delegation")).toBe(false);
    expect(Object.hasOwn(result, "review")).toBe(false);
  });

  test("F1-5 invalid delegation keys use the dispatch refusal codes", () => {
    const conflict = validateAssignmentFields(
      assignmentDocument({
        delegation_reasons: ["facts-in-context", "parallel-work"],
        delegation_reason: "contradictory",
      }),
    );
    expect(codes(conflict)).toEqual(["assignment.field.delegation-reasons-conflict"]);
    const unknown = validateAssignmentFields(
      assignmentDocument({ delegation_reasons: ["made-up"], delegation_reason: "reason" }),
    );
    expect(codes(unknown)).toEqual(["assignment.field.delegation-reason-unknown"]);
    const fix = unknown.violations[0]?.fix ?? "";
    for (const reason of [
      "facts-in-context",
      "separate-context",
      "parallel-work",
      "fresh-inspection",
      "narrower-permissions",
      "independent-control",
    ]) {
      expect(fix).toContain(reason);
    }
    const isolated = validateAssignmentFields(
      assignmentDocument({ delegation_isolated: "yes", delegation_reason: "reason" }),
    );
    expect(codes(isolated)).toEqual(["assignment.field.delegation-isolated-invalid"]);
  });

  test("an explicit empty delegation_reasons list is refused before any decision", () => {
    const attached = {
      delegation_reasons: [] as string[],
      delegation_reason: "child owns this unit",
      delegation_isolated: "true",
      delegation_unit: "Task 4",
    };
    const result = validateAssignmentFields(assignmentDocument(attached));
    expect(codes(result)).toEqual(["assignment.field.delegation-reasons-empty"]);
    expect(result.delegation).toBeUndefined();
    const entry = result.violations[0]!;
    for (const key of ["delegation_reasons", "delegation_reason", "delegation_isolated", "delegation_unit"]) {
      expect(entry.message).toContain(key);
      expect(entry.fix).toContain(key);
    }
    expect(entry.message).toContain("non-empty");
    expect(entry.message).toContain("remove");
    expect(entry.message).toContain("omit");
    expect(entry.message).toContain("omit the optional delegation decision");
    expect(entry.fix).toContain("remove");
    expect(entry.fix).toContain("omit");
    expect(entry.fix).toContain("omit the optional delegation decision");
    for (const reason of [
      "facts-in-context",
      "separate-context",
      "parallel-work",
      "fresh-inspection",
      "narrower-permissions",
      "independent-control",
    ]) {
      expect(entry.fix).toContain(reason);
    }

    const omitted = validateAssignmentFields(
      assignmentDocument({
        delegation_reasons: undefined,
        delegation_reason: undefined,
        delegation_isolated: undefined,
        delegation_unit: undefined,
      }),
    );
    expect(codes(omitted)).toEqual([]);
    expect(omitted.ok).toBe(true);
    expect(omitted.violations).toEqual([]);
    expect(omitted.delegation).toBeUndefined();
    expect(Object.hasOwn(omitted, "delegation")).toBe(false);

    const valid = validateAssignmentFields(
      assignmentDocument({
        delegation_reasons: ["parallel-work"],
        delegation_reason: "two tracks write one package",
        delegation_isolated: "true",
        delegation_unit: "Task 4",
      }),
    );
    expect(codes(valid)).toEqual([]);
    expect(valid.delegation).toEqual({
      unit: "Task 4",
      execution: "child",
      reasons: ["parallel-work"],
      reason: "two tracks write one package",
    });

    const defaulted = validateAssignmentFields(
      assignmentDocument({ delegation_reason: "child owns this unit" }),
    );
    expect(codes(defaulted)).toEqual([]);
    expect(defaulted.delegation).toEqual({
      unit: "assignment",
      execution: "child",
      reasons: ["separate-context"],
      reason: "child owns this unit",
    });
  });
});

describe("assignment review selection validation", () => {
  test("selection is opt-in: runtime gates keep the baseline without review_risks", () => {
    const missing = validateAssignmentFields(assignmentDocument({ execution_mode: "sdd" }));
    expect(missing.ok).toBe(true);
    expect(missing.violations.some((v) => v.code.startsWith("review-selection."))).toBe(false);
    expect(missing.review).toBeUndefined();
    const inline = validateAssignmentFields(assignmentDocument({ execution_mode: "inline", review_risks: ["security"] }));
    expect(inline.ok).toBe(true);
    expect(inline.violations.some((v) => v.code.startsWith("review-selection."))).toBe(false);
    expect(inline.review).toBeUndefined();
  });

  test("F1-5 sdd requires declared risks and known names", () => {
    const missing = validateAssignmentFields(assignmentDocument({ execution_mode: "sdd" }), { reviewSelection: true });
    expect(codes(missing)).toEqual(["review-selection.risks.missing"]);
    expect(missing.review).toBeUndefined();
    const unknownRisk = validateAssignmentFields(
      assignmentDocument({ execution_mode: "sdd", review_risks: ["nonexistent"] }),
      { reviewSelection: true },
    );
    expect(codes(unknownRisk)).toEqual(["review-selection.risk.unknown"]);
    const unknownHandoff = validateAssignmentFields(
      assignmentDocument({
        execution_mode: "sdd",
        review_risks: ["security"],
        review_handoffs: ["made-up"],
      }),
      { reviewSelection: true },
    );
    expect(codes(unknownHandoff)).toEqual(["review-selection.handoff.unknown"]);
  });

  test("F1-5 an sdd selection returns review on the ok envelope", () => {
    const selected = validateAssignmentFields(
      assignmentDocument({
        execution_mode: "sdd",
        review_risks: ["security"],
        review_handoffs: ["interface-handoff"],
      }),
      { reviewSelection: true },
    );
    expect(selected.ok).toBe(true);
    expect(selected.review?.taskReview).toBe("selected");
    expect(selected.review?.taskReviewReasons).toContain("interface-handoff");
    expect(selected.review?.seats).toEqual(["qc-specialist", "qc-specialist-2"]);
    const none = validateAssignmentFields(assignmentDocument({ execution_mode: "sdd", review_risks: ["none"] }), {
      reviewSelection: true,
    });
    expect(none.ok).toBe(true);
    expect(none.review?.taskReview).toBe("none");
    expect(none.review?.seats).toEqual(["qc-specialist"]);
  });

  test("scalar none selects no task review for review_risks and review_handoffs", () => {
    const risks = validateAssignmentFields(
      assignmentDocument({ execution_mode: "sdd", review_risks: "none" }),
      { reviewSelection: true },
    );
    expect(codes(risks)).toEqual([]);
    expect(risks.review).toMatchObject({ taskReview: "none", seats: ["qc-specialist"] });

    const both = validateAssignmentFields(
      assignmentDocument({ execution_mode: "sdd", review_risks: "NONE", review_handoffs: "None" }),
      { reviewSelection: true },
    );
    expect(codes(both)).toEqual([]);
    expect(both.review).toMatchObject({ taskReview: "none", seats: ["qc-specialist"] });

    const unsupported = validateAssignmentFields(
      assignmentDocument({ execution_mode: "sdd", review_risks: "security" }),
      { reviewSelection: true },
    );
    expect(codes(unsupported)).toContain("document.frontmatter.invalid");
  });

  test("F1-5 inline refuses selection keys and other modes run no selection", () => {
    const inline = validateAssignmentFields(
      assignmentDocument({ execution_mode: "inline", review_risks: ["security"] }),
      { reviewSelection: true },
    );
    expect(codes(inline)).toEqual(["review-selection.mode.not-sdd"]);
    const targeted = validateAssignmentFields(assignmentDocument({ execution_mode: "targeted" }), { reviewSelection: true });
    expect(targeted.ok).toBe(true);
    expect(targeted.review).toBeUndefined();
    const na = validateAssignmentFields(assignmentDocument({ execution_mode: "N/A" }), { reviewSelection: true });
    expect(na.ok).toBe(true);
    expect(na.review).toBeUndefined();
  });
});

/**
 * One row of the completion-scoped review scenario matrix: the plan's five
 * scenarios plus the refusals they must keep. Review and child calls are
 * synthetic facts of the declared selection; `usage`, `repeatedReads` and
 * `latencyMs` stay `null` because no live model run measured them.
 *
 * see scripts/skill-eval/report.ts `ReportUnitRow` for the row columns.
 */
type ScenarioObservation = {
  scenario: string;
  outcome: "success" | "refusal";
  violations: readonly string[];
  reviewCalls: number;
  childCalls: number;
  protectedRisk: boolean;
  repeatedReads: null;
  usage: null;
  latencyMs: null;
};

const UNMEASURED = { repeatedReads: null, usage: null, latencyMs: null } as const;

function scenarioRow(
  scenario: string,
  outcome: "success" | "refusal",
  violations: readonly string[],
  counts: { reviewCalls: number; childCalls: number; protectedRisk: boolean },
): ScenarioObservation {
  return { scenario, outcome, violations, ...counts, ...UNMEASURED };
}

describe("completion-scoped review scenarios", () => {
  test("direct work keeps the unit in the lead with no child or review call", () => {
    const result = decideDelegation({ ...LEAD_FACTS, writable: true, directWriteAllowed: true });
    expect(scenarioRow("direct work", "success", codes(result), { reviewCalls: 0, childCalls: 0, protectedRisk: false })).toEqual({
      scenario: "direct work",
      outcome: "success",
      violations: [],
      reviewCalls: 0,
      childCalls: 0,
      protectedRisk: false,
      ...UNMEASURED,
    });
    expect(result.decision?.execution).toBe("lead");
  });

  test("parallel work dispatches one child per isolated writable unit", () => {
    const results = ["engine seat projection", "commands seat verb"].map((unit) =>
      decideDelegation({ ...LEAD_FACTS, unit, writable: true, isolationNeeded: true, isolated: true, directWriteAllowed: true }),
    );
    const childCalls = results.filter((result) => result.decision?.execution === "child").length;
    expect(results.map((result) => result.decision?.reasons)).toEqual([["parallel-work"], ["parallel-work"]]);
    expect(scenarioRow("parallel work", "success", results.flatMap(codes), { reviewCalls: 0, childCalls, protectedRisk: false })).toEqual({
      scenario: "parallel work",
      outcome: "success",
      violations: [],
      reviewCalls: 0,
      childCalls: 2,
      protectedRisk: false,
      ...UNMEASURED,
    });
  });

  test("parallel work without a verified isolated track is refused", () => {
    const result = decideDelegation({ ...LEAD_FACTS, unit: "commands seat verb", writable: true, isolationNeeded: true });
    expect(
      scenarioRow("parallel work without isolation", "refusal", codes(result), {
        reviewCalls: 0,
        childCalls: 0,
        protectedRisk: false,
      }),
    ).toEqual({
      scenario: "parallel work without isolation",
      outcome: "refusal",
      violations: ["delegation.isolation.missing"],
      reviewCalls: 0,
      childCalls: 0,
      protectedRisk: false,
      ...UNMEASURED,
    });
  });

  test("integrated review dispatches one seat for an sdd round with no declared risk", () => {
    const selection = selectionOf({ executionMode: "sdd", risks: [] });
    expect(selection.taskReview).toBe("none");
    expect(
      scenarioRow("integrated review", "success", [], {
        reviewCalls: selection.seats.length,
        childCalls: 0,
        protectedRisk: false,
      }),
    ).toEqual({
      scenario: "integrated review",
      outcome: "success",
      violations: [],
      reviewCalls: 1,
      childCalls: 0,
      protectedRisk: false,
      ...UNMEASURED,
    });
  });

  test("an extra lens adds the one seat whose focus owns the declared risk", () => {
    const selection = selectionOf({ executionMode: "sdd", risks: ["data-migration"] });
    expect(selection.lenses).toEqual([{ seat: 2, risk: "data-migration" }]);
    expect(selection.taskReview).toBe("none");
    expect(
      scenarioRow("extra lens", "success", [], {
        reviewCalls: selection.seats.length,
        childCalls: 0,
        protectedRisk: false,
      }),
    ).toEqual({
      scenario: "extra lens",
      outcome: "success",
      violations: [],
      reviewCalls: 2,
      childCalls: 0,
      protectedRisk: false,
      ...UNMEASURED,
    });
  });

  test("a protected risk keeps its seat, selects a task review and leaves PM Acceptance its owner", () => {
    const selection = selectionOf({ executionMode: "sdd", risks: ["permission"] });
    expect(selection.taskReview).toBe("selected");
    expect(selection.taskReviewReasons).toEqual(["permission"]);
    expect(PROTECTED_CONTROL_OWNERS["pm-acceptance"]).toContain("primary PM");
    expect(
      scenarioRow("protected risk", "success", [], {
        reviewCalls: selection.seats.length,
        childCalls: 0,
        protectedRisk: true,
      }),
    ).toEqual({
      scenario: "protected risk",
      outcome: "success",
      violations: [],
      reviewCalls: 2,
      childCalls: 0,
      protectedRisk: true,
      ...UNMEASURED,
    });

    const unauthorized = decideDelegation({ ...LEAD_FACTS, unit: "engine seat projection", writable: true });
    expect(
      scenarioRow("protected risk with an unauthorized direct write", "refusal", codes(unauthorized), {
        reviewCalls: 0,
        childCalls: 0,
        protectedRisk: true,
      }),
    ).toEqual({
      scenario: "protected risk with an unauthorized direct write",
      outcome: "refusal",
      violations: ["delegation.direct.not-allowed"],
      reviewCalls: 0,
      childCalls: 0,
      protectedRisk: true,
      ...UNMEASURED,
    });
  });
});
