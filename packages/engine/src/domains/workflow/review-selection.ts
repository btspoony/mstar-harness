/**
 * Pure delegation decision rules: whether a unit runs in the lead or in a
 * child, and why.
 * see docs/adr/implemented/process/2026-12-28-contract-verify-review-once.md
 *
 * No I/O, no host fact and no configuration: every rule reads its input only.
 */
import type { GateResult, ValidationResult } from "../../kernel/core.js";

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
