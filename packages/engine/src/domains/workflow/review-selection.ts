/**
 * Pure review-selection and delegation decision rules: how many QC seats an
 * integrated review needs, whether one task is reviewed before integration,
 * and whether a unit runs in the lead or in a child.
 *
 * No I/O, no host fact and no configuration: every rule reads its input and the
 * four tables below. `pm-acceptance` is a protected control with no seat of its
 * own; the acceptance evidence it removes is a correctness record, so it rides
 * the security-and-correctness lens (2) like the other controls.
 *
 * Decline of a declared name is by refusal, never by silently dropping it: a
 * risk or handoff this module does not know would otherwise leave a reviewer
 * unselected. see skills/mstar-review-qc/SKILL.md for the seat budget and
 * truncation semantics this selection feeds; see skills/mstar-roles/SKILL.md
 * for the QC reviewer table behind `RISK_LENS`.
 */
import type { GateResult, ValidationResult } from "../../kernel/core.js";

/** The two QC seat ids in ascending seat index: seat N is `QC_SEAT_IDS[N - 1]`. */
export const QC_SEAT_IDS = ["qc-specialist", "qc-specialist-2"] as const;

/** A control that no selection may remove; each keeps a named owner outside the review wave. */
export type ProtectedControl = "security" | "permission" | "destructive-action" | "compliance" | "pm-acceptance";

/** A named review risk; each maps to the one QC seat whose focus owns it. */
export type ReviewRisk =
  | ProtectedControl
  | "concurrency"
  | "authorization"
  | "data-migration"
  | "public-api-compatibility"
  | "cross-domain";

/** Every accepted risk name, in the order the refusal text lists them. */
export const REVIEW_RISKS: readonly ReviewRisk[] = [
  "security",
  "permission",
  "destructive-action",
  "compliance",
  "pm-acceptance",
  "concurrency",
  "authorization",
  "data-migration",
  "public-api-compatibility",
  "cross-domain",
];

/** A declared reason to review one task before integration. */
export type ReviewHandoff = "interface-handoff" | "expensive-downstream-decision";

/** Every accepted handoff name, in the order the refusal text lists them. */
export const REVIEW_HANDOFFS: readonly ReviewHandoff[] = ["interface-handoff", "expensive-downstream-decision"];

/** Named risk to the QC seat (1 | 2) whose focus owns it. */
export const RISK_LENS: Readonly<Record<ReviewRisk, 1 | 2>> = {
  security: 2,
  permission: 2,
  "destructive-action": 2,
  compliance: 2,
  authorization: 2,
  "data-migration": 2,
  "pm-acceptance": 2,
  concurrency: 2,
  "public-api-compatibility": 1,
  "cross-domain": 1,
};

/** The owner that survives every selection; a selection never edits this table. */
export const PROTECTED_CONTROL_OWNERS: Readonly<Record<ProtectedControl, string>> = {
  security: "the dispatch gates (`composeDispatchGate`, hard enforcement), plus seat 2 whenever a security risk is declared",
  permission: "host permission profiles and the `roles.assignment.*` read-only refusals in `resolveAssignmentDispatch`",
  "destructive-action": "default-branch protection, `write_domain: control` checks, the delivery merge lease and merge authorization",
  compliance: "findings capture and `Findings cleanup`, plus the unresolved-thread merge gate",
  "pm-acceptance": "the primary PM; missing acceptance evidence soft-lands as advisory `completion.acceptance-advisory`",
};

/**
 * One round's declaration. `risks` is required for `sdd`, where `[]` records
 * that the round assessed none; `handoffs` names reasons to review one task
 * before integration; `policyOverride` asks for the full dual wave;
 * `prBotPresent` marks an active PR review bot handling routine diff review;
 * `seats` lists a `targeted` re-review's seats.
 */
export type ReviewSelectionInput = {
  executionMode: string;
  risks: readonly string[];
  handoffs?: readonly string[];
  policyOverride?: { owner: string; reason: string };
  prBotPresent?: boolean;
  seats?: readonly string[];
};

/**
 * The selected wave: `seats` in ascending seat index for an sdd wave and in
 * listed (de-duplicated) order for `targeted`; `lenses` with one row per
 * declared risk in declaration order.
 */
export type ReviewSelection = {
  scope: "integrated-deliverable";
  seats: readonly string[];
  lenses: readonly { seat: 1 | 2; risk: ReviewRisk }[];
  taskReview: "none" | "selected";
  taskReviewReasons: readonly string[];
  policyOverride?: { owner: string; reason: string };
};

export type DelegationReason =
  | "facts-in-context"
  | "separate-context"
  | "parallel-work"
  | "fresh-inspection"
  | "narrower-permissions"
  | "independent-control";

/**
 * The facts a lead knows about one unit. `directWriteAllowed` is supplied by
 * the caller: the dispatch's writable fact, or the active role policy for a
 * lead.
 */
export type DelegationFacts = {
  unit: string;
  writable: boolean;
  factsInContext: boolean;
  isolationNeeded: boolean;
  isolated: boolean;
  freshInspectionNeeded: boolean;
  narrowerPermissionsNeeded: boolean;
  directWriteAllowed: boolean;
  protectedRisks: readonly string[];
  reason: string;
};

export type DelegationDecision = {
  unit: string;
  execution: "lead" | "child";
  reasons: readonly DelegationReason[];
  reason: string;
};

/** see packages/engine/src/domains/workflow/dispatch.ts `violation` — one refusal shape for every gate in this domain. */
function violation(code: string, message: string, fix: string): ValidationResult {
  return { ok: false, severity: "high", code, message, fix };
}

function isReviewRisk(value: string): value is ReviewRisk {
  return Object.hasOwn(RISK_LENS, value);
}

function isReviewHandoff(value: string): value is ReviewHandoff {
  return (REVIEW_HANDOFFS as readonly string[]).includes(value);
}

function declaredNames(declared: readonly string[] | undefined): string[] {
  return (declared ?? []).map((name) => name.trim().toLowerCase()).filter((name) => name !== "");
}

function dedupe(names: readonly string[]): string[] {
  return [...new Set(names)];
}

function selectionFor(
  seats: readonly string[],
  lenses: readonly { seat: 1 | 2; risk: ReviewRisk }[],
  taskReviewReasons: readonly string[],
  policyOverride?: { owner: string; reason: string },
): ReviewSelection {
  return {
    scope: "integrated-deliverable",
    seats,
    lenses,
    taskReview: taskReviewReasons.length === 0 ? "none" : "selected",
    taskReviewReasons,
    ...(policyOverride === undefined ? {} : { policyOverride }),
  };
}

/**
 * Select the review wave for one round: the seats it dispatches, the lenses
 * those seats carry, and whether one task is reviewed before integration.
 *
 * `sdd` reviews the integrated deliverable with one seat by default (or zero
 * seats when `prBotPresent` is true and no risks are declared); a declared risk
 * adds the seat whose lens owns it; a declared handoff or a protected control
 * adds a task review; a policy override with an owner and a reason selects the
 * full dual wave regardless of `prBotPresent`. `inline` keeps its single seat
 * and refuses review-selection fields, and `targeted` accepts one to two
 * listed seats. A refusal names the offending value and the accepted set.
 */
export function selectReview(input: ReviewSelectionInput): GateResult & { selection?: ReviewSelection } {
  const mode = input.executionMode.trim().toLowerCase().split(/\s+/)[0] ?? "";
  const declaredRisks: readonly string[] | undefined = input.risks;
  const handoffs = input.handoffs;

  if (mode === "") {
    return {
      ok: false,
      violations: [
        violation(
          "dispatch.execution-mode.missing",
          "missing required Assignment field: Execution mode",
          'add "**Execution mode**: sdd | inline | targeted"',
        ),
      ],
    };
  }

  if (mode === "inline") {
    const selectionFieldsSupplied =
      (declaredRisks?.length ?? 0) > 0 || (handoffs?.length ?? 0) > 0 || input.policyOverride !== undefined;
    if (selectionFieldsSupplied) {
      return {
        ok: false,
        violations: [
          violation(
            "review-selection.mode.not-sdd",
            'execution mode "inline" takes no review-selection fields; the single seat is fixed',
            "remove the risks, handoffs and policy override from the inline round",
          ),
        ],
      };
    }
    return { ok: true, violations: [], selection: selectionFor(["qc-specialist"], [], []) };
  }

  if (mode === "targeted") {
    const seats = dedupe((input.seats ?? []).map((seat) => seat.trim()).filter((seat) => seat !== ""));
    if (seats.length === 0) {
      return {
        ok: false,
        violations: [
          violation(
            "dispatch.execution-mode.missing-seats",
            'execution mode "targeted" requires listed reviewer seats',
            'add "QC re-review: targeted \u2014 reviewers: <role-id>, \u2026" to the Assignment and pass the seats',
          ),
        ],
      };
    }
    if (seats.length > 2) {
      return {
        ok: false,
        violations: [
          violation(
            "dispatch.execution-mode.too-many-seats",
            `execution mode "targeted" lists ${seats.length} reviewer seats \u2014 at most 2 (targeted re-review seats are the dual seats, N = 1\u20132)`,
            "list at most two reviewer seats for the targeted re-review",
          ),
        ],
      };
    }
    return { ok: true, violations: [], selection: selectionFor(seats, [], []) };
  }

  if (mode !== "sdd") {
    return {
      ok: false,
      violations: [
        violation(
          "dispatch.execution-mode.unknown",
          `unknown execution mode "${input.executionMode.trim()}" (expected sdd | inline | targeted)`,
          "fix the Execution mode field",
        ),
      ],
    };
  }

  if (declaredRisks === undefined) {
    return {
      ok: false,
      violations: [
        violation(
          "review-selection.risks.missing",
          'execution mode "sdd" requires a declared risk list so the single-seat default is a recorded decision',
          'declare the named risks, or "none" when the round assessed none',
        ),
      ],
    };
  }

  const violations: ValidationResult[] = [];
  const lenses: { seat: 1 | 2; risk: ReviewRisk }[] = [];
  const lensSeats = input.prBotPresent === true ? new Set<1 | 2>() : new Set<1 | 2>([1]);

  for (const risk of dedupe(declaredRisks.map((name) => name.trim().toLowerCase()))) {
    if (!isReviewRisk(risk)) {
      violations.push(
        violation(
          "review-selection.risk.unknown",
          `unknown review risk "${risk}"`,
          `declare the risk as one of: ${REVIEW_RISKS.join(", ")}`,
        ),
      );
      continue;
    }
    const seat = RISK_LENS[risk];
    lenses.push({ seat, risk });
    lensSeats.add(seat);
  }

  const handoffNames = declaredNames(handoffs);
  const taskReviewReasons = dedupe(handoffNames.filter((handoff) => isReviewHandoff(handoff)));
  for (const handoff of handoffNames) {
    if (isReviewHandoff(handoff)) continue;
    violations.push(
      violation(
        "review-selection.handoff.unknown",
        `unknown review handoff "${handoff}"`,
        `declare the handoff as one of: ${REVIEW_HANDOFFS.join(", ")}`,
      ),
    );
  }
  for (const { risk } of lenses) {
    if (Object.hasOwn(PROTECTED_CONTROL_OWNERS, risk)) taskReviewReasons.push(risk);
  }

  const override = input.policyOverride;
  if (override !== undefined) {
    if (override.owner.trim() === "") {
      violations.push(
        violation(
          "review-selection.policy.owner-missing",
          "the dual-wave override names no owner",
          'name the owner granting the override, as in an "owner: reason" decision record',
        ),
      );
    }
    if (override.reason.trim() === "") {
      violations.push(
        violation(
          "review-selection.policy.reason-missing",
          "the dual-wave override states no reason",
          "state why this round needs the full dual wave",
        ),
      );
    }
  }

  if (violations.length > 0) return { ok: false, violations };

  const seats =
    override === undefined
      ? (QC_SEAT_IDS as readonly string[]).filter((_, index) => lensSeats.has((index + 1) as 1 | 2))
      : [...QC_SEAT_IDS];

  return {
    ok: true,
    violations: [],
    selection: selectionFor(
      seats,
      lenses,
      dedupe(taskReviewReasons),
      override === undefined ? undefined : { owner: override.owner.trim(), reason: override.reason.trim() },
    ),
  };
}

/**
 * Decide whether one unit runs in the lead or in a child, and record why.
 *
 * The lead keeps a unit only when its facts are already in context; any of a
 * separate context, needed isolation, a fresh inspection, narrower permissions
 * or a protected risk moves the unit to a child. A writable unit the seat may
 * not write directly, and a writable unit that needs isolation without a
 * verified isolated track, are refusals rather than silent either-way choices.
 */
export function decideDelegation(facts: DelegationFacts): GateResult & { decision?: DelegationDecision } {
  const reason = facts.reason.trim();
  if (reason === "") {
    return {
      ok: false,
      violations: [
        violation(
          "delegation.reason.missing",
          `the lead-versus-child decision for "${facts.unit}" states no reason`,
          "state why the unit runs in the lead or in a child",
        ),
      ],
    };
  }

  const reasons: DelegationReason[] = [];
  if (!facts.factsInContext) reasons.push("separate-context");
  if (facts.isolationNeeded) reasons.push("parallel-work");
  if (facts.freshInspectionNeeded) reasons.push("fresh-inspection");
  if (facts.narrowerPermissionsNeeded) reasons.push("narrower-permissions");
  if (facts.protectedRisks.length > 0) reasons.push("independent-control");

  if (reasons.length === 0) {
    if (facts.writable && !facts.directWriteAllowed) {
      return {
        ok: false,
        violations: [
          violation(
            "delegation.direct.not-allowed",
            `unit "${facts.unit}" is writable, but this seat may not write it directly`,
            "dispatch the writable unit to a child agent that holds the write permission",
          ),
        ],
      };
    }
    return {
      ok: true,
      violations: [],
      decision: { unit: facts.unit, execution: "lead", reasons: ["facts-in-context"], reason },
    };
  }

  if (facts.writable && facts.isolationNeeded && !facts.isolated) {
    return {
      ok: false,
      violations: [
        violation(
          "delegation.isolation.missing",
          `unit "${facts.unit}" needs an isolated writable track, but no isolated track was verified`,
          "run `mstar worktree verify --l2 --tracks <json>` for the writable tracks, then record the isolated track",
        ),
      ],
    };
  }

  return { ok: true, violations: [], decision: { unit: facts.unit, execution: "child", reasons, reason } };
}
