/**
 * Document schema validator — plan / assignment / sdd-brief / pm-acceptance
 * front matter declared in the plan documents (compass D15/D17).
 *
 * Spec sources:
 * - Field tables: the schema plan brief — the four kind schemas, the
 *   assignment conditional budget rule
 *   (`packages/engine/src/domains/workflow/dispatch.ts` `validateAssignmentFields` /
 *   `REVIEW_SEAT_ROLES`), the canonical-PM-template unknown-field rule
 *   (`skills/mstar-roles/references/project-manager/dispatch-and-assignment.md`
 *   `Assignment Template (Canonical)`).
 * - Violation codes: `document.frontmatter.missing` / `.unknown` /
 *   `.invalid` / `.absent`; severity missing/invalid/unknown = high.
 *
 * Fence positions: the opening `---` is document line 1, so the first
 * frontmatter key line is document line 2.
 */
import { describe, expect, test } from "bun:test";
import { documentSchema, validateDocumentFrontmatter } from "../src/kernel/document-schema.js";
import type { GateResult, ValidationResult } from "../src/kernel/core.js";

function doc(fm: string, body = "# Body\n"): string {
  return `---\n${fm}\n---\n${body}`;
}

const PLAN_FM = [
  "plan_id: 20261201-synthetic-plan",
  "execution: sdd",
  "working_branch: iteration/iter-synthetic-branch",
  "main_worktree_branch: 5.0",
  "delivery_kind: development",
  "verification_surface: none",
  "verification_cadence: final",
  "status: Todo",
  "goal_contract_revision: r1",
  "goal_contract_confirmed_revision: r1",
  "goal_contract_confirmation: owner-confirmed",
  "goal_contract_confirmed_at: 2026-12-11",
].join("\n");

const ASSIGNMENT_FM = [
  "execute_as: fullstack-dev",
  "delegation: forbidden",
  "task_category: logic",
  "task_budget: M — one implementer round",
  "working_branch: feature/synthetic-branch",
].join("\n");

const BRIEF_FM = [
  "plan_id: 20261201-synthetic-plan",
  "task: 3",
  "goal_contract_revision: r1",
  "satisfies:",
  "- GC-1",
  "files:",
  "- packages/engine/src/example.ts",
].join("\n");

const ACCEPTANCE_FM = [
  "plan_id: 20261201-synthetic-plan",
  "gate: pm-acceptance",
  "verdict: Approve",
  "generated_at: 2026-11-26T08:00:00Z",
].join("\n");

function codesOf(gate: GateResult): string[] {
  return gate.violations.map((v) => v.code);
}

function onlyViolation(gate: GateResult): ValidationResult {
  expect(gate.violations.length).toBe(1);
  return gate.violations[0];
}

describe("validateDocumentFrontmatter — complete documents pass", () => {
  test("complete plan passes", () => {
    const gate = validateDocumentFrontmatter("plan", doc(`${PLAN_FM}\ntitle: Sample plan`), "sample-plan");
    expect(gate.ok).toBe(true);
    expect(gate.violations).toEqual([]);
  });

  test("complete assignment passes with active optional fields and omitted delegation", () => {
    const gate = validateDocumentFrontmatter(
      "assignment",
      doc(
        "execute_as: fullstack-dev\ntask_category: logic\ntask_budget: M — one implementer round\n" +
          "working_branch: feature/synthetic-branch\nexecution_mode: sdd\nwrite_domain: work\nenforcement: hard\n" +
          "worktree_path: /repo.worktrees/example\nplan_id: 20261201-synthetic-plan\n" +
          "control_write_paths:\n- .mstar/notes/x.jsonl\nskill_presets: standard",
      ),
      "sample-assignment",
    );
    expect(gate.ok).toBe(true);
    expect(gate.violations).toEqual([]);
  });

  test("complete sdd-brief passes", () => {
    const gate = validateDocumentFrontmatter("sdd-brief", doc(BRIEF_FM), "sample-brief");
    expect(gate.ok).toBe(true);
    expect(gate.violations).toEqual([]);
  });

  test("complete pm-acceptance passes", () => {
    const gate = validateDocumentFrontmatter("pm-acceptance", doc(ACCEPTANCE_FM), "sample-acceptance");
    expect(gate.ok).toBe(true);
    expect(gate.violations).toEqual([]);
  });
});

describe("validateDocumentFrontmatter — missing required fields", () => {
  test("missing plan fields report document.frontmatter.missing per field", () => {
    const gate = validateDocumentFrontmatter("plan", doc("plan_id: p1"), "plan");
    expect(gate.ok).toBe(false);
    for (const v of gate.violations) {
      expect(v.code).toBe("document.frontmatter.missing");
      expect(v.severity).toBe("high");
    }
    const fields = gate.violations.map((v) => v.message);
    expect(fields.join(" ")).toContain("execution");
    expect(fields.join(" ")).toContain("working_branch");
    expect(fields.join(" ")).toContain("main_worktree_branch");
    expect(fields.join(" ")).toContain("delivery_kind");
    expect(fields.join(" ")).toContain("verification_surface");
    expect(fields.join(" ")).toContain("status");
    expect(fields.join(" ")).toContain("goal_contract_revision");
    expect(fields.join(" ")).toContain("goal_contract_confirmed_revision");
    expect(fields.join(" ")).toContain("goal_contract_confirmation");
    expect(fields.join(" ")).toContain("goal_contract_confirmed_at");
    // The confirmation follows the mode: without a declared mode the plan
    // reports one defect, not a guess at whether it is a frontend plan.
    // see docs/adr/implemented/process/2026-12-17-four-layer-skill-os.md
    expect(fields.join(" ")).not.toContain("verification_confirmation");
  });

  test("missing brief task reports missing", () => {
    const gate = validateDocumentFrontmatter(
      "sdd-brief",
      doc("plan_id: p1\ngoal_contract_revision: r1\nsatisfies:\n- GC-1"),
      "brief",
    );
    const v = onlyViolation(gate);
    expect(v.code).toBe("document.frontmatter.missing");
    expect(v.message).toContain("task");
  });

  // see skills/mstar-sdd/references/file-handoffs.md - a brief without its inherited contract revision or criterion ids is untraced.
  test("a brief without its trace identity reports both trace fields missing", () => {
    const gate = validateDocumentFrontmatter("sdd-brief", doc("plan_id: p1\ntask: 1"), "brief");
    const missing = gate.violations.map((v) => v.message).join(" ");
    expect(missing).toContain("goal_contract_revision");
    expect(missing).toContain("satisfies");
  });

  test("conditional budget/return_shape required for a review seat", () => {
    const fm = "execute_as: qc-specialist\ndelegation: forbidden\ntask_category: logic\nworking_branch: feature/x";
    const gate = validateDocumentFrontmatter("assignment", doc(fm), "assignment");
    const codes = codesOf(gate);
    expect(codes).toContain("document.frontmatter.missing");
    const messages = gate.violations.map((v) => v.message).join(" ");
    expect(messages).toContain("budget");
    expect(messages).toContain("return_shape");
    expect(messages).not.toContain("task_budget");
  });

  test("conditional budget rule also fires on audit category", () => {
    const fm = "execute_as: fullstack-dev\ndelegation: forbidden\ntask_category: audit\nworking_branch: feature/x";
    const gate = validateDocumentFrontmatter("assignment", doc(fm), "assignment");
    const messages = gate.violations.map((v) => v.message).join(" ");
    expect(messages).toContain("budget");
    expect(messages).toContain("return_shape");
  });

  test("review seat with budget and return_shape passes", () => {
    const fm =
      "execute_as: code-reviewer\ndelegation: forbidden\ntask_category: audit (secondary)\n" +
      "budget: M\nreturn_shape: verdict\nworking_branch: feature/x";
    const gate = validateDocumentFrontmatter("assignment", doc(fm), "assignment");
    expect(gate.ok).toBe(true);
  });

  test("implement round requires task_budget instead", () => {
    const fm = "execute_as: fullstack-dev\ndelegation: forbidden\ntask_category: logic\nworking_branch: feature/x";
    const gate = validateDocumentFrontmatter("assignment", doc(fm), "assignment");
    const v = onlyViolation(gate);
    expect(v.code).toBe("document.frontmatter.missing");
    expect(v.message).toContain("task_budget");
  });

  test("exactly one of working_branch or branch_policy", () => {
    const both =
      `${ASSIGNMENT_FM}\nbranch_policy: direct on feature/x — reason`;
    const gate = validateDocumentFrontmatter("assignment", doc(both), "assignment");
    const v = onlyViolation(gate);
    expect(v.code).toBe("document.frontmatter.invalid");
    expect(v.message).toContain("working_branch");
  });

  test("generated_at is required as ISO-8601 on pm-acceptance", () => {
    const fm = ACCEPTANCE_FM.replace("generated_at: 2026-11-26T08:00:00Z", "generated_at: not-a-date");
    const gate = validateDocumentFrontmatter("pm-acceptance", doc(fm), "acceptance");
    const v = onlyViolation(gate);
    expect(v.code).toBe("document.frontmatter.invalid");
    expect(v.message).toContain("generated_at");
    expect(v.message).toContain("ISO-8601");
  });
});

describe("validateDocumentFrontmatter — unknown fields", () => {
  test("unknown plan field reports document.frontmatter.unknown", () => {
    const gate = validateDocumentFrontmatter("plan", doc(`${PLAN_FM}\nsurprise: 1`), "plan");
    const v = onlyViolation(gate);
    expect(v.code).toBe("document.frontmatter.unknown");
    expect(v.severity).toBe("high");
    expect(v.message).toContain("surprise");
  });

  test("unknown assignment field reports unknown, canonical template keys do not", () => {
    const gate = validateDocumentFrontmatter("assignment", doc(`${ASSIGNMENT_FM}\ninvented_key: 1`), "assignment");
    const v = onlyViolation(gate);
    expect(v.code).toBe("document.frontmatter.unknown");
    expect(v.message).toContain("invented_key");
  });

  test("retired ceremony assignment keys report document.frontmatter.unknown", () => {
    const gate = validateDocumentFrontmatter(
      "assignment",
      doc(
        `${ASSIGNMENT_FM}\n` +
          [
            "sdd_dir: /x",
            "skill_presets: standard",
            "qc_mode: N/A",
            "review_package_path: N/A",
            "qc_report_path: N/A",
            "review_range: N/A",
            "diff_basis: N/A",
            "write_domain: work",
            "main_worktree_branch: 5.0",
            "who_runs_this_turn: fullstack-dev",
            "acceptance_gate: pm-acceptance",
            "phase_gate_checklist: go",
          ].join("\n"),
      ),
      "assignment",
    );
    expect(gate.ok).toBe(false);
    const messages = gate.violations.map((v) => v.message);
    expect(gate.violations.every((v) => v.code === "document.frontmatter.unknown")).toBe(true);
    expect(messages.some((m) => m.includes("who_runs_this_turn"))).toBe(true);
    expect(messages.some((m) => m.includes("acceptance_gate"))).toBe(true);
    expect(messages.some((m) => m.includes("phase_gate_checklist"))).toBe(true);
  });
});

describe("validateDocumentFrontmatter — invalid values", () => {
  test("invalid plan enum reports document.frontmatter.invalid naming accepted values", () => {
    const gate = validateDocumentFrontmatter("plan", doc(PLAN_FM.replace("status: Todo", "status: Finished")), "plan");
    const v = onlyViolation(gate);
    expect(v.code).toBe("document.frontmatter.invalid");
    expect(v.severity).toBe("high");
    expect(v.message).toContain("status");
    for (const accepted of ["Todo", "InProgress", "InReview", "Done", "Blocked"]) {
      expect(v.message).toContain(accepted);
    }
  });

  test("invalid delivery_kind lists accepted values", () => {
    const gate = validateDocumentFrontmatter("plan", doc(PLAN_FM.replace("delivery_kind: development", "delivery_kind: release")), "plan");
    const v = onlyViolation(gate);
    expect(v.code).toBe("document.frontmatter.invalid");
    expect(v.message).toContain("development");
    expect(v.message).toContain("verification");
    expect(v.message).toContain("report-only");
  });

  test("delivery_kind accepts the compound verification/report-only token", () => {
    const fm = PLAN_FM.replace("delivery_kind: development", "delivery_kind: verification/report-only");
    expect(validateDocumentFrontmatter("plan", doc(fm), "plan").ok).toBe(true);
  });

  test.each(["verification", "report-only"])("split delivery_kind token %s refuses", (split) => {
    const fm = PLAN_FM.replace("delivery_kind: development", `delivery_kind: ${split}`);
    const gate = validateDocumentFrontmatter("plan", doc(fm), "plan");
    expect(gate.ok).toBe(false);
    const v = onlyViolation(gate);
    expect(v.code).toBe("document.frontmatter.invalid");
    expect(v.message).toContain("verification/report-only");
    expect(v.message).toContain("development");
  });

  test("brief task must be an integer", () => {
    const gate = validateDocumentFrontmatter(
      "sdd-brief",
      doc("plan_id: p1\ntask: three\ngoal_contract_revision: r1\nsatisfies:\n- GC-1"),
      "brief",
    );
    const v = onlyViolation(gate);
    expect(v.code).toBe("document.frontmatter.invalid");
    expect(v.message).toContain("task");
  });

  test("acceptance verdict enum is enforced", () => {
    const gate = validateDocumentFrontmatter(
      "pm-acceptance",
      doc(ACCEPTANCE_FM.replace("verdict: Approve", "verdict: Ship it")),
      "acceptance",
    );
    const v = onlyViolation(gate);
    expect(v.code).toBe("document.frontmatter.invalid");
    expect(v.message).toContain("Approve with residuals");
    expect(v.message).toContain("Needs Discussion");
  });

  test("acceptance gate is fixed to pm-acceptance", () => {
    const gate = validateDocumentFrontmatter("pm-acceptance", doc(ACCEPTANCE_FM.replace("gate: pm-acceptance", "gate: other")), "acceptance");
    const v = onlyViolation(gate);
    expect(v.code).toBe("document.frontmatter.invalid");
    expect(v.message).toContain("pm-acceptance");
  });

  test("control_write_paths rejects glob entries", () => {
    const gate = validateDocumentFrontmatter(
      "assignment",
      doc(`${ASSIGNMENT_FM}\ncontrol_write_paths:\n- .mstar/plans/*`),
      "assignment",
    );
    const v = onlyViolation(gate);
    expect(v.code).toBe("document.frontmatter.invalid");
    expect(v.message).toContain("control_write_paths");
  });

  test.each([
    ["non-empty list", "delegation: [allowed]"],
    ["empty list", "delegation: []"],
    ["nested map", "delegation:\n  grant: true"],
    ["block scalar", "delegation: |\n  forbidden"],
    ["empty quoted scalar", 'delegation: ""'],
    ["whitespace scalar", 'delegation: "   "'],
    ["empty value", "delegation:"],
    ["empty map", "delegation: {}"],
  ])("assignment delegation rejects %s", (_kind, line) => {
    const fm = ASSIGNMENT_FM.replace("delegation: forbidden", line);
    const gate = validateDocumentFrontmatter("assignment", doc(fm), "assignment");
    const v = onlyViolation(gate);
    expect(v.code).toBe("document.frontmatter.invalid");
    expect(v.message).toContain("invalid delegation");
    expect(v.message).not.toContain("missing required field");
    expect(v.fix).toBe("omit delegation (defaults to forbidden for leaf roles)");
  });

  test("assignment delegation rejects inline flow map", () => {
    const fm = ASSIGNMENT_FM.replace("delegation: forbidden", "delegation: { grant: true }");
    const gate = validateDocumentFrontmatter("assignment", doc(fm), "assignment");
    const v = onlyViolation(gate);
    expect(v.code).toBe("document.frontmatter.invalid");
    expect(v.message).toContain("invalid front matter");
  });

  test("a field present twice reports invalid at high severity", () => {
    const gate = validateDocumentFrontmatter("plan", doc(`${PLAN_FM}\nstatus: Todo\nstatus: Done`), "plan");
    const v = onlyViolation(gate);
    expect(v.code).toBe("document.frontmatter.invalid");
    expect(v.severity).toBe("high");
  });
});

describe("validateDocumentFrontmatter — absent front matter", () => {
  test("missing fence reports document.frontmatter.absent", () => {
    const gate = validateDocumentFrontmatter("plan", "# Plan without fence\n", "plan");
    const v = onlyViolation(gate);
    expect(v.code).toBe("document.frontmatter.absent");
    expect(v.severity).toBe("high");
  });

  test("unterminated fence reports absent", () => {
    const gate = validateDocumentFrontmatter("plan", `---\n${PLAN_FM}\n(no closing fence`, "plan");
    const v = onlyViolation(gate);
    expect(v.code).toBe("document.frontmatter.absent");
  });
});

describe("documentSchema — the field table", () => {
  test("plan schema exposes its optional fields and value sets", () => {
    const schema = documentSchema("plan");
    expect(schema.kind).toBe("plan");
    expect(schema.optional.map((f) => f.name)).toContain("title");
    const status = schema.required.find((f) => f.name === "status");
    expect(status?.enum).toEqual(["Todo", "InProgress", "InReview", "Done", "Blocked"]);
    const surface = schema.required.find((f) => f.name === "verification_surface");
    expect(surface?.enum).toEqual(["visual", "behavioral", "none"]);
    const cadence = schema.required.find((f) => f.name === "verification_cadence");
    expect(cadence?.enum).toEqual(["final", "sync-checkpoint", "async-sidecar", "external-e2e"]);
    const confirmation = schema.required.find((f) => f.name === "verification_confirmation");
    expect(confirmation?.enum).toEqual(["owner-confirmed"]);
  });

  test.each(
    documentSchema("plan")
      .required.filter((field) => field.requiredWhen === undefined)
      .map((field) => field.name),
  )("omitting the required plan declaration %s reports that field missing", (field) => {
    const fm = PLAN_FM.split("\n")
      .filter((line) => !line.startsWith(`${field}:`))
      .join("\n");
    const gate = validateDocumentFrontmatter("plan", doc(fm), "plan");
    const missing = gate.violations.filter((v) => v.code === "document.frontmatter.missing");
    expect(missing.length).toBe(1);
    expect(missing[0].message).toContain(`missing required field ${field}`);
  });

  test("the schema names every field once, so no row duplicates another", () => {
    expect(new Set([...documentSchema("plan").required, ...documentSchema("plan").optional].map((field) => field.name)).size).toBe(
      documentSchema("plan").required.length + documentSchema("plan").optional.length,
    );
  });

  test("a required declaration repeated in the document refuses, leaving one declaration", () => {
    const gate = validateDocumentFrontmatter("plan", doc(`${PLAN_FM}\ngoal_contract_revision: r2`), "plan");
    const v = onlyViolation(gate);
    expect(v.code).toBe("document.frontmatter.invalid");
    expect(v.severity).toBe("high");
    expect(v.message).toContain("goal_contract_revision");
  });

  test("assignment schema keeps active keys and excludes retired ceremony keys", () => {
    const schema = documentSchema("assignment");
    const names = [...schema.required, ...schema.optional].map((f) => f.name);
    expect(new Set(names).size).toBe(names.length);
    for (const kept of [
      "execute_as",
      "task_category",
      "delegation",
      "execution_mode",
      "control_write_paths",
      "enforcement",
      "plan_id",
      "plan_path",
      "sdd_dir",
      "skill_presets",
      "worktree_path",
      "write_domain",
      "main_worktree_branch",
    ]) {
      expect(names).toContain(kept);
    }
    for (const retired of [
      "who_runs_this_turn",
      "acceptance_gate",
      "acceptance_gate_reason",
      "findings_cleanup",
      "primary",
      "dev_routing",
      "parallelism",
      "additional_gates",
      "phase_gate_checklist",
      "sdd_implementer_session",
      "sdd_context_file",
      "control_harness_root",
      "review_cwd",
      "why_this_agent",
      "pm_task_board_coverage",
      "roadmap_deferred_scope",
      "plan_scope",
      "checkpoint_comment_rule",
      "why_batching_is_safe",
      "orchestration_guard",
      "report_format",
      "execution_evidence",
      "severity_bar",
      "input_provenance",
      "iteration_id",
      "workflow_id",
      "task",
      "scope",
      "inputs",
      "deliverables",
      "acceptance_criteria",
      "evidence_required",
      "constraints",
      "effort",
    ]) {
      expect(names).not.toContain(retired);
    }
  });

  test("parallel tracks are declared as branch/worktree lists, never a dispatch_mode key", () => {
    const schema = documentSchema("assignment");
    const names = [...schema.required, ...schema.optional].map((f) => f.name);
    expect(names).toContain("working_branch");
    expect(names).toContain("worktree_path");
    expect(names).not.toContain("dispatch_mode");
    const parallel = `---
execute_as: fullstack-dev
delegation: forbidden
task_category: logic
working_branch:
- feature/a
- feature/b
worktree_path: [/repo/wt-a, /repo/wt-b]
task_budget: S
---

## Assignment
`;
    expect(validateDocumentFrontmatter("assignment", parallel, "assignment").violations).toEqual([]);
  });

  test("pm-acceptance schema", () => {
    const acceptance = documentSchema("pm-acceptance");
    expect(acceptance.required.map((f) => f.name)).toEqual(["plan_id", "gate", "verdict", "generated_at"]);
    const verdict = acceptance.required.find((f) => f.name === "verdict");
    expect(verdict?.enum).toEqual(["Approve", "Approve with residuals", "Request Changes", "Needs Discussion"]);
  });
});

describe("validateDocumentFrontmatter — plan verification declarations", () => {
  function planFm(surface: string, confirmation?: string): string {
    return [
      PLAN_FM.replace("verification_surface: none", `verification_surface: ${surface}`),
      ...(confirmation === undefined ? [] : [`verification_confirmation: ${confirmation}`]),
      "prototype_revision: p1",
      "prototype_confirmation: owner-confirmed",
    ].join("\n");
  }

  test.each(["visual", "behavioral"])("%s requires the owner's confirmation", (surface) => {
    const gate = validateDocumentFrontmatter("plan", doc(planFm(surface)), "plan");
    const v = onlyViolation(gate);
    expect(v.code).toBe("document.frontmatter.missing");
    expect(v.message).toContain("verification_confirmation");
  });

  test.each(["visual", "behavioral"])("%s validates with owner-confirmed", (surface) => {
    const gate = validateDocumentFrontmatter("plan", doc(planFm(surface, "owner-confirmed")), "plan");
    expect(gate).toEqual({ ok: true, violations: [] });
  });

  test("none validates without a confirmation", () => {
    expect(validateDocumentFrontmatter("plan", doc(planFm("none")), "plan").ok).toBe(true);
  });

  test("an unknown surface refuses, naming the three accepted values", () => {
    const v = onlyViolation(validateDocumentFrontmatter("plan", doc(planFm("screen")), "plan"));
    expect(v.code).toBe("document.frontmatter.invalid");
    expect(v.message).toContain("visual");
    expect(v.message).toContain("behavioral");
    expect(v.message).toContain("none");
  });

  test("an unknown cadence refuses, naming the four accepted values", () => {
    const v = onlyViolation(validateDocumentFrontmatter("plan", doc(`${PLAN_FM.replace("verification_cadence: final", "verification_cadence: later")}`), "plan"));
    expect(v.code).toBe("document.frontmatter.invalid");
    expect(v.message).toContain("sync-checkpoint");
    expect(v.message).toContain("async-sidecar");
  });

  test("a confirmation other than owner-confirmed refuses", () => {
    const v = onlyViolation(validateDocumentFrontmatter("plan", doc(planFm("visual", "confirmed")), "plan"));
    expect(v.code).toBe("document.frontmatter.invalid");
    expect(v.message).toContain("owner-confirmed");
  });

  test("none with a non-final cadence refuses as an invalid combination", () => {
    const v = onlyViolation(
      validateDocumentFrontmatter(
        "plan",
        doc(PLAN_FM.replace("verification_cadence: final", "verification_cadence: async-sidecar")),
        "plan",
      ),
    );
    expect(v.code).toBe("document.frontmatter.invalid");
    expect(v.message).toContain("verification_surface: none permits only verification_cadence: final");
  });

  test("a development plan never declares external-e2e", () => {
    const v = onlyViolation(
      validateDocumentFrontmatter(
        "plan",
        doc(
          [
            PLAN_FM.replace("verification_surface: none", "verification_surface: visual").replace(
              "verification_cadence: final",
              "verification_cadence: external-e2e",
            ),
            "verification_confirmation: owner-confirmed",
            "prototype_revision: p1",
            "prototype_confirmation: owner-confirmed",
          ].join("\n"),
        ),
        "plan",
      ),
    );
    expect(v.code).toBe("document.frontmatter.invalid");
    expect(v.message).toContain("external-e2e");
    expect(v.fix).toContain("mstar-e2e");
  });
});

describe("validateDocumentFrontmatter — plan prototype declarations", () => {
  function prototypeFm(surface: string, prototype?: string, confirmation?: string): string {
    return [
      PLAN_FM.replace("verification_surface: none", `verification_surface: ${surface}`),
      "verification_confirmation: owner-confirmed",
      ...(prototype === undefined ? [] : [`prototype_revision: ${prototype}`]),
      ...(confirmation === undefined ? [] : [`prototype_confirmation: ${confirmation}`]),
    ].join("\n");
  }

  test("visual requires the prototype revision and its owner confirmation", () => {
    const gate = validateDocumentFrontmatter("plan", doc(prototypeFm("visual")), "plan");
    const messages = gate.violations.map((v) => v.message).join(" ");
    expect(gate.violations.map((v) => v.code)).toEqual(["document.frontmatter.missing", "document.frontmatter.missing"]);
    expect(messages).toContain("prototype_revision");
    expect(messages).toContain("prototype_confirmation");
  });

  test("behavioral needs no prototype baseline when none is declared", () => {
    expect(validateDocumentFrontmatter("plan", doc(prototypeFm("behavioral")), "plan")).toEqual({ ok: true, violations: [] });
  });

  test.each(["visual", "behavioral"])("%s validates with a confirmed prototype revision", (surface) => {
    expect(validateDocumentFrontmatter("plan", doc(prototypeFm(surface, "p1", "owner-confirmed")), "plan")).toEqual({ ok: true, violations: [] });
  });

  // see docs/adr/implemented/process/2026-12-21-rc7-light-ceremony-convergence.md - Omission stays optional for a nonvisual plan,
  // but a line that declares the baseline names a revision: an empty, whitespace-only or quoted-empty value declares
  // nothing and is refused under every surface.
  test.each(["visual", "behavioral", "none"])("%s refuses a declared blank prototype revision", (surface) => {
    for (const blank of ["", "   ", '""', '"   "']) {
      const v = onlyViolation(validateDocumentFrontmatter("plan", doc(prototypeFm(surface, blank, "owner-confirmed")), "plan"));
      expect(v.code).toBe("document.frontmatter.invalid");
      expect(v.message).toContain("prototype_revision");
      expect(v.fix).toContain("prototype_revision");
    }
  });

  test.each(["visual", "behavioral", "none"])("%s admits a quoted prototype revision id", (surface) => {
    expect(validateDocumentFrontmatter("plan", doc(prototypeFm(surface, '"1.10"', "owner-confirmed")), "plan")).toEqual({ ok: true, violations: [] });
  });

  test.each(["draft", "confirmed"])("a prototype confirmation of %s refuses", (confirmation) => {
    const v = onlyViolation(validateDocumentFrontmatter("plan", doc(prototypeFm("visual", "p1", confirmation)), "plan"));
    expect(v.code).toBe("document.frontmatter.invalid");
    expect(v.message).toContain("prototype_confirmation");
  });

  test("none keeps both prototype declarations optional", () => {
    expect(validateDocumentFrontmatter("plan", doc(prototypeFm("none")), "plan")).toEqual({ ok: true, violations: [] });
  });

  // see docs/adr/implemented/process/2026-12-21-rc7-light-ceremony-convergence.md - A declared revision is a baseline under any mode,
  // so `N/A` still owes the owner's confirmation for it.
  test("none with a declared prototype revision requires its owner confirmation", () => {
    const v = onlyViolation(validateDocumentFrontmatter("plan", doc(prototypeFm("none", "p1")), "plan"));
    expect(v.code).toBe("document.frontmatter.missing");
    expect(v.message).toContain("prototype_confirmation");
  });

  test("none with an unconfirmed prototype revision refuses the confirmation value", () => {
    const v = onlyViolation(validateDocumentFrontmatter("plan", doc(prototypeFm("none", "p1", "draft")), "plan"));
    expect(v.code).toBe("document.frontmatter.invalid");
    expect(v.message).toContain("prototype_confirmation");
  });

  test("none with a confirmed prototype revision validates", () => {
    expect(validateDocumentFrontmatter("plan", doc(prototypeFm("none", "p1", "owner-confirmed")), "plan")).toEqual({ ok: true, violations: [] });
  });
});

describe("validateDocumentFrontmatter — Goal Contract declarations", () => {
  function planFmWithout(field: string): string {
    return PLAN_FM.split("\n")
      .filter((line) => !line.startsWith(`${field}:`))
      .join("\n");
  }

  test.each(["goal_contract_revision", "goal_contract_confirmed_revision", "goal_contract_confirmation", "goal_contract_confirmed_at"])(
    "a plan without %s refuses as a missing required field",
    (field) => {
      const v = onlyViolation(validateDocumentFrontmatter("plan", doc(planFmWithout(field)), "plan"));
      expect(v.code).toBe("document.frontmatter.missing");
      expect(v.severity).toBe("high");
      expect(v.message).toContain(field);
    },
  );

  test("a blank contract revision is missing, not admitted", () => {
    const fm = PLAN_FM.replace("goal_contract_revision: r1", "goal_contract_revision:   ");
    const v = onlyViolation(validateDocumentFrontmatter("plan", doc(fm), "plan"));
    expect(v.code).toBe("document.frontmatter.missing");
    expect(v.message).toContain("goal_contract_revision");
  });

  test("only owner-confirmed admits the contract", () => {
    const fm = PLAN_FM.replace("goal_contract_confirmation: owner-confirmed", "goal_contract_confirmation: pending");
    const v = onlyViolation(validateDocumentFrontmatter("plan", doc(fm), "plan"));
    expect(v.code).toBe("document.frontmatter.invalid");
    expect(v.message).toContain("goal_contract_confirmation");
    expect(v.message).toContain("owner-confirmed");
  });

  test("the confirmation date accepts a calendar date and an ISO-8601 date-time", () => {
    expect(validateDocumentFrontmatter("plan", doc(PLAN_FM), "plan").ok).toBe(true);
    const datetime = PLAN_FM.replace("goal_contract_confirmed_at: 2026-12-11", "goal_contract_confirmed_at: 2026-12-11T09:30:00Z");
    expect(validateDocumentFrontmatter("plan", doc(datetime), "plan").ok).toBe(true);
  });

  test.each(["yesterday", "2026-02-30"])("the confirmation date refuses %s", (value) => {
    const fm = PLAN_FM.replace("goal_contract_confirmed_at: 2026-12-11", `goal_contract_confirmed_at: ${value}`);
    const v = onlyViolation(validateDocumentFrontmatter("plan", doc(fm), "plan"));
    expect(v.code).toBe("document.frontmatter.invalid");
    expect(v.message).toContain("goal_contract_confirmed_at");
    expect(v.message).toContain("ISO-8601");
  });

  // see docs/adr/implemented/process/2026-12-21-rc7-light-ceremony-convergence.md - A revision id is TEXT: an unquoted
  // numeric-looking id decodes as a number, and `1.10` would then equal `1.1`.
  test("an unquoted numeric-looking revision refuses with quote guidance", () => {
    const fm = PLAN_FM.replace("goal_contract_revision: r1", "goal_contract_revision: 1.10").replace(
      "goal_contract_confirmed_revision: r1",
      "goal_contract_confirmed_revision: 1.1",
    );
    const gate = validateDocumentFrontmatter("plan", doc(fm), "plan");
    expect(gate.ok).toBe(false);
    expect(codesOf(gate)).toEqual(["document.frontmatter.invalid", "document.frontmatter.invalid"]);
    expect(gate.violations.some((v) => v.message.includes("goal_contract_revision") && v.fix.includes("quote"))).toBe(true);
    expect(gate.violations.some((v) => v.message.includes("goal_contract_confirmed_revision") && v.fix.includes("quote"))).toBe(true);
  });

  test("matching quoted numeric-looking revisions admit", () => {
    const fm = PLAN_FM.replace("goal_contract_revision: r1", 'goal_contract_revision: "1.10"').replace(
      "goal_contract_confirmed_revision: r1",
      'goal_contract_confirmed_revision: "1.10"',
    );
    expect(validateDocumentFrontmatter("plan", doc(fm), "plan").ok).toBe(true);
  });
});

describe("validateDocumentFrontmatter — violation source and gate shape", () => {
  test("violations carry the source label in the message", () => {
    const gate = validateDocumentFrontmatter("plan", "no fence here", "my-plan-doc");
    const v = onlyViolation(gate);
    expect(v.message).toContain("my-plan-doc");
  });

  test("gate with violations is not ok", () => {
    const gate = validateDocumentFrontmatter("plan", doc("plan_id: p1"), "plan");
    expect(gate.ok).toBe(false);
  });
});

describe("validateDocumentFrontmatter — enum type checking", () => {
  test.each([
    ["boolean", "status: true"],
    ["numeric", "status: 1"],
    ["list", "status: [Todo]"],
    ["map", "status:\n  nested: value"],
  ])("a %s status value is invalid, not accepted", (_kind, statusLine) => {
    const fm = PLAN_FM.replace("status: Todo", statusLine);
    const gate = validateDocumentFrontmatter("plan", doc(fm), "plan");
    const v = onlyViolation(gate);
    expect(v.code).toBe("document.frontmatter.invalid");
    expect(v.message).toContain("status");
    expect(v.message).toContain("Todo");
  });

  test("assignment write_domain enum rejects non-string values", () => {
    const gate = validateDocumentFrontmatter("assignment", doc(`${ASSIGNMENT_FM}\nwrite_domain: true`), "assignment");
    const v = onlyViolation(gate);
    expect(v.code).toBe("document.frontmatter.invalid");
    expect(v.message).toContain("control");
    expect(v.message).toContain("work");
  });

  test("acceptance verdict enum rejects numeric values", () => {
    const gate = validateDocumentFrontmatter(
      "pm-acceptance",
      doc(ACCEPTANCE_FM.replace("verdict: Approve", "verdict: 42")),
      "acceptance",
    );
    const v = onlyViolation(gate);
    expect(v.code).toBe("document.frontmatter.invalid");
    expect(v.message).toContain("verdict");
  });
});

describe("validateDocumentFrontmatter — active minimal-intent allowlist", () => {
  test("every active live-consumer assignment field is a known assignment field", () => {
    const activeFields = [
      ["execute_as: fullstack-dev"],
      ["delegation: forbidden"],
      ["task_category: logic"],
      ["execution_mode: sdd"],
      ["sdd_dir: /x/sdd"],
      ["skill_presets: standard"],
      ["qc_mode: N/A"],
      ["review_package_path: N/A"],
      ["review_report_path: N/A"],
      ["qc_report_path: N/A"],
      ["working_branch: feature/synthetic-branch"],
      ["branch_policy: direct on feature/synthetic-branch — reason"],
      ["worktree_path: /x"],
      ["plan_id: 20261201-synthetic-plan"],
      ["plan_path: /x/plan.md"],
      ["review_range: abc123def..HEAD"],
      ["diff_basis: merge-base"],
      ["write_domain: work"],
      ["main_worktree_branch: 5.0"],
      ["budget: M"],
      ["task_budget: M — one round"],
      ["return_shape: verdict"],
      ["review_risks:", "- security"],
      ["review_handoffs:", "- interface-handoff"],
      ["delegation_reasons:", "- parallel-work"],
      ["delegation_reason: isolated"],
      ["delegation_isolated: true"],
      ["delegation_unit: Task 1"],
      ["enforcement: hard"],
      ["control_write_paths:", "- .mstar/notes/x.jsonl"],
    ];
    const fm = activeFields.map((lines) => lines.join("\n")).join("\n");
    const gate = validateDocumentFrontmatter("assignment", doc(fm), "assignment");
    const unknowns = gate.violations.filter((v) => v.code === "document.frontmatter.unknown");
    expect(unknowns).toEqual([]);
  });
});

describe("validateDocumentFrontmatter — exactly one branch form for writable assignments", () => {
  const BASE = "execute_as: fullstack-dev\ndelegation: forbidden\ntask_category: logic\ntask_budget: M";

  test("writable assignment with neither branch form is invalid", () => {
    const gate = validateDocumentFrontmatter("assignment", doc(BASE), "assignment");
    const v = onlyViolation(gate);
    expect(v.code).toBe("document.frontmatter.invalid");
    expect(v.message).toContain("branch");
  });

  test("writable assignment with both branch forms is invalid", () => {
    const gate = validateDocumentFrontmatter("assignment", doc(`${BASE}\nworking_branch: feature/x\nbranch_policy: direct on main — hotfix`), "assignment");
    const v = onlyViolation(gate);
    expect(v.code).toBe("document.frontmatter.invalid");
    expect(v.message).toContain("working_branch");
  });

  test("writable assignment with only working_branch passes", () => {
    const gate = validateDocumentFrontmatter("assignment", doc(`${BASE}\nworking_branch: feature/x`), "assignment");
    expect(gate.ok).toBe(true);
  });

  test("writable assignment with only branch_policy passes", () => {
    const gate = validateDocumentFrontmatter("assignment", doc(`${BASE}\nbranch_policy: direct on main — hotfix`), "assignment");
    expect(gate.ok).toBe(true);
  });

  test("read-only role without any branch form passes", () => {
    const fm = "execute_as: explore\ndelegation: forbidden\ntask_category: logic\ntask_budget: XS";
    const gate = validateDocumentFrontmatter("assignment", doc(fm), "assignment");
    expect(gate.ok).toBe(true);
  });

  test("writable assignment with an empty working_branch is invalid", () => {
    const gate = validateDocumentFrontmatter("assignment", doc(`${BASE}\nworking_branch:`), "assignment");
    const v = onlyViolation(gate);
    expect(v.code).toBe("document.frontmatter.invalid");
    expect(v.message).toContain("non-empty");
  });

  test("writable assignment with a whitespace-only working_branch is invalid", () => {
    const gate = validateDocumentFrontmatter("assignment", doc(`${BASE}\nworking_branch:   `), "assignment");
    const v = onlyViolation(gate);
    expect(v.code).toBe("document.frontmatter.invalid");
    expect(v.message).toContain("non-empty");
  });

  test("writable assignment with an empty branch_policy is invalid", () => {
    const gate = validateDocumentFrontmatter("assignment", doc(`${BASE}\nbranch_policy:`), "assignment");
    const v = onlyViolation(gate);
    expect(v.code).toBe("document.frontmatter.invalid");
    expect(v.message).toContain("non-empty");
  });

  test("writable assignment with a whitespace-only branch_policy is invalid", () => {
    const gate = validateDocumentFrontmatter("assignment", doc(`${BASE}\nbranch_policy:   `), "assignment");
    const v = onlyViolation(gate);
    expect(v.code).toBe("document.frontmatter.invalid");
    expect(v.message).toContain("non-empty");
  });

  test("empty working_branch beside a non-empty branch_policy passes — empty counts as absent", () => {
    const gate = validateDocumentFrontmatter("assignment", doc(`${BASE}\nworking_branch:\nbranch_policy: direct on main — hotfix`), "assignment");
    expect(gate.ok).toBe(true);
  });

  test("both empty branch forms count as neither declared", () => {
    const gate = validateDocumentFrontmatter("assignment", doc(`${BASE}\nworking_branch:\nbranch_policy:`), "assignment");
    const v = onlyViolation(gate);
    expect(v.code).toBe("document.frontmatter.invalid");
    expect(v.message).toContain("non-empty");
  });
});

describe("validateDocumentFrontmatter — strict ISO-8601 generated_at", () => {
  test("invalid calendar day 2026-02-30 is rejected", () => {
    const fm = ACCEPTANCE_FM.replace("generated_at: 2026-11-26T08:00:00Z", "generated_at: 2026-02-30T08:00:00Z");
    const gate = validateDocumentFrontmatter("pm-acceptance", doc(fm), "acceptance");
    const v = onlyViolation(gate);
    expect(v.code).toBe("document.frontmatter.invalid");
    expect(v.message).toContain("generated_at");
  });

  test("a bad suffix or shape is rejected", () => {
    for (const bad of ["2026-11-26 08:00:00Z", "2026-11-26T08:00", "2026-11-26T08:00:00", "not-a-date", "2026-11-26T25:00:00Z"]) {
      const fm = ACCEPTANCE_FM.replace("generated_at: 2026-11-26T08:00:00Z", `generated_at: "${bad}"`);
      const gate = validateDocumentFrontmatter("pm-acceptance", doc(fm), "acceptance");
      expect(gate.ok).toBe(false);
    }
  });

  test("a fractional-seconds UTC value passes", () => {
    const fm = ACCEPTANCE_FM.replace("generated_at: 2026-11-26T08:00:00Z", "generated_at: 2026-11-26T08:00:00.000Z");
    expect(validateDocumentFrontmatter("pm-acceptance", doc(fm), "acceptance").ok).toBe(true);
    const offset = ACCEPTANCE_FM.replace("generated_at: 2026-11-26T08:00:00Z", "generated_at: 2026-11-26T08:00:00.123+02:30");
    expect(validateDocumentFrontmatter("pm-acceptance", doc(offset), "acceptance").ok).toBe(true);
  });

  test("a malformed fractional part is rejected", () => {
    for (const bad of ["2026-11-26T08:00:00.Z", "2026-11-26T08:00:00.", "2026-11-26T08:00:00.000"]) {
      const fm = ACCEPTANCE_FM.replace("generated_at: 2026-11-26T08:00:00Z", `generated_at: "${bad}"`);
      expect(validateDocumentFrontmatter("pm-acceptance", doc(fm), "acceptance").ok).toBe(false);
    }
  });

  test("a valid numeric offset is accepted", () => {
    const fm = ACCEPTANCE_FM.replace("generated_at: 2026-11-26T08:00:00Z", "generated_at: 2026-11-26T08:00:00+02:30");
    const gate = validateDocumentFrontmatter("pm-acceptance", doc(fm), "acceptance");
    expect(gate.ok).toBe(true);
  });

  test("the numeric offset stops at ±14:00", () => {
    const acceptance = (zone: string) =>
      validateDocumentFrontmatter(
        "pm-acceptance",
        doc(ACCEPTANCE_FM.replace("generated_at: 2026-11-26T08:00:00Z", `generated_at: 2026-11-26T08:00:00${zone}`)),
        "acceptance",
      ).ok;
    expect(acceptance("+14:00")).toBe(true);
    expect(acceptance("-14:00")).toBe(true);
    expect(acceptance("+14:01")).toBe(false);
    expect(acceptance("+23:59")).toBe(false);
    expect(acceptance("Z")).toBe(true);
  });

  test("the offset refusal names the accepted ±14:00 range", () => {
    const gate = validateDocumentFrontmatter(
      "pm-acceptance",
      doc(ACCEPTANCE_FM.replace("generated_at: 2026-11-26T08:00:00Z", "generated_at: 2026-11-26T08:00:00+14:01")),
      "acceptance",
    );
    const message = onlyViolation(gate).message;
    expect(message).toContain("-14:00 and +14:00");
  });

  test("a block scalar is refused where the schema requires a scalar", () => {
    // The plan reader consumes a scalar declaration only, so a non-blank
    // block scalar must not pass the schema and fail one layer later.
    // see docs/knowledge/conventions/plan-frontmatter-declarations.md
    const gate = validateDocumentFrontmatter("plan", doc(PLAN_FM.replace("plan_id: 20261201-synthetic-plan", "plan_id: |\n  the-plan")), "plan");
    const v = onlyViolation(gate);
    expect(v.code).toBe("document.frontmatter.invalid");
    expect(v.message).toContain("plan_id");
    expect(v.message).toContain("block scalar");
  });

  test("leap day 2024-02-29 passes, 2026-02-29 fails", () => {
    const leap = ACCEPTANCE_FM.replace("generated_at: 2026-11-26T08:00:00Z", "generated_at: 2024-02-29T08:00:00Z");
    expect(validateDocumentFrontmatter("pm-acceptance", doc(leap), "acceptance").ok).toBe(true);
    const nonLeap = ACCEPTANCE_FM.replace("generated_at: 2026-11-26T08:00:00Z", "generated_at: 2026-02-29T08:00:00Z");
    expect(validateDocumentFrontmatter("pm-acceptance", doc(nonLeap), "acceptance").ok).toBe(false);
  });
});

describe("validateDocumentFrontmatter — missing-field line numbers", () => {
  test("an absent required field reports line 1", () => {
    const gate = validateDocumentFrontmatter("plan", doc("plan_id: p1"), "plan");
    for (const v of gate.violations) {
      expect(v.message).toContain("plan:1: missing required field");
    }
  });

  test("an explicitly empty required field reports its entry line", () => {
    const fm = "plan_id: p1\nstatus:\nexecution: sdd\nworking_branch: b\nmain_worktree_branch: m\ndelivery_kind: development";
    const gate = validateDocumentFrontmatter("plan", doc(fm), "plan");
    const missing = gate.violations.filter((v) => v.code === "document.frontmatter.missing" && v.message.includes("status"));
    expect(missing.length).toBe(1);
    expect(missing[0].message).toContain("plan:3: missing required field status");
  });
});

describe("validateDocumentFrontmatter — empty fenced front matter", () => {
  test("a properly fenced empty front matter reports missing fields, not absent", () => {
    const gate = validateDocumentFrontmatter("plan", "---\n---\n# Body\n", "plan");
    expect(gate.ok).toBe(false);
    expect(codesOf(gate)).not.toContain("document.frontmatter.absent");
    // The confirmation is conditional on a declared frontend mode, so an
    // empty front matter owes only absences: the reader names each declaration
    // a plan must supply and never guesses a value.
    // see docs/adr/implemented/process/2026-12-17-four-layer-skill-os.md
    expect(gate.violations.every((v) => v.code === "document.frontmatter.missing")).toBe(true);
    const fields = gate.violations.map((v) => v.message).join(" ");
    expect(fields).toContain("goal_contract_revision");
    expect(fields).not.toContain("verification_confirmation");
  });

  test("a whitespace-only fenced front matter is parsed, not absent", () => {
    const gate = validateDocumentFrontmatter("plan", "---\n\n   \n\n---\n# Body\n", "plan");
    expect(codesOf(gate)).not.toContain("document.frontmatter.absent");
    expect(codesOf(gate)).toContain("document.frontmatter.missing");
  });

  test("a comment-only fenced front matter is parsed, not absent", () => {
    const gate = validateDocumentFrontmatter("plan", "---\n# a comment\n---\n# Body\n", "plan");
    expect(codesOf(gate)).not.toContain("document.frontmatter.absent");
    expect(codesOf(gate)).toContain("document.frontmatter.missing");
  });

  test("a genuinely absent fence still reports absent", () => {
    const gate = validateDocumentFrontmatter("plan", "# no fence\n", "plan");
    expect(codesOf(gate)).toEqual(["document.frontmatter.absent"]);
  });

  test("an unterminated fence still reports absent", () => {
    const gate = validateDocumentFrontmatter("plan", "---\nplan_id: p1\n(no close", "plan");
    expect(codesOf(gate)).toEqual(["document.frontmatter.absent"]);
  });
});

describe("validateDocumentFrontmatter — usable required content", () => {
  test('an explicit empty string refuses as missing', () => {
    const fm = PLAN_FM.replace("execution: sdd", 'execution: ""');
    const gate = validateDocumentFrontmatter("plan", doc(fm), "plan");
    expect(gate.violations.some((v) => v.code === "document.frontmatter.missing" && v.message.includes("execution"))).toBe(true);
  });

  test("whitespace-only scalar refuses as missing", () => {
    const fm = PLAN_FM.replace("execution: sdd", "execution:    ");
    const gate = validateDocumentFrontmatter("plan", doc(fm), "plan");
    expect(gate.violations.some((v) => v.code === "document.frontmatter.missing" && v.message.includes("execution"))).toBe(true);
  });

  test("an empty flow array refuses as missing", () => {
    const fm = PLAN_FM.replace("working_branch: iteration/iter-synthetic-branch", "working_branch: []");
    const gate = validateDocumentFrontmatter("plan", doc(fm), "plan");
    expect(gate.violations.some((v) => v.code === "document.frontmatter.missing" && v.message.includes("working_branch"))).toBe(true);
  });

  test("an empty map refuses as missing", () => {
    const fm = PLAN_FM.replace("working_branch: iteration/iter-synthetic-branch", "working_branch: {}");
    const gate = validateDocumentFrontmatter("plan", doc(fm), "plan");
    expect(gate.violations.some((v) => v.code === "document.frontmatter.missing" && v.message.includes("working_branch"))).toBe(true);
  });

  test("a nested map in a required textual field refuses as invalid", () => {
    const fm = PLAN_FM.replace("plan_id: 20261201-synthetic-plan", "plan_id:\n  nested: value");
    const gate = validateDocumentFrontmatter("plan", doc(fm), "plan");
    const v = onlyViolation(gate);
    expect(v.code).toBe("document.frontmatter.invalid");
    expect(v.message).toContain("plan_id");
  });

  test("a numeric-looking branch scalar stays valid — the raw scalar is the carrier", () => {
    // `main_worktree_branch: 5.0` types as a number; usable-content is read
    // off the scalar itself, not its YAML-like typing, so no refusal fires.
    // see docs/knowledge/conventions/plan-frontmatter-declarations.md
    expect(validateDocumentFrontmatter("plan", doc(PLAN_FM), "plan").ok).toBe(true);
  });

  test("task_budget of N/A counts as missing exactly as dispatch classifies it", () => {
    const fm = ASSIGNMENT_FM.replace("task_budget: M — one implementer round", "task_budget: N/A");
    const gate = validateDocumentFrontmatter("assignment", doc(fm), "assignment");
    expect(gate.violations.some((v) => v.code === "document.frontmatter.missing" && v.message.includes("task_budget"))).toBe(true);
  });

  test("plan_id and the required assignment identifiers follow the same non-blank rule", () => {
    const blankPlanId = PLAN_FM.replace("plan_id: 20261201-synthetic-plan", "plan_id:   ");
    const planGate = validateDocumentFrontmatter("plan", doc(blankPlanId), "plan");
    expect(planGate.violations.some((v) => v.code === "document.frontmatter.missing" && v.message.includes("plan_id"))).toBe(true);
    const blank = ASSIGNMENT_FM.replace("execute_as: fullstack-dev", "execute_as:");
    const blankGate = validateDocumentFrontmatter("assignment", doc(blank), "assignment");
    expect(blankGate.violations.some((v) => v.code === "document.frontmatter.missing" && v.message.includes("execute_as"))).toBe(true);
  });

  test("a non-empty list is not usable scalar content for a required textual field", () => {
    const fm = PLAN_FM.replace("plan_id: 20261201-synthetic-plan", "plan_id: [p1]");
    const gate = validateDocumentFrontmatter("plan", doc(fm), "plan");
    const v = onlyViolation(gate);
    expect(v.code).toBe("document.frontmatter.invalid");
    expect(v.message).toContain("plan_id");
    expect(v.message).toContain("not a list");
    // The correction tells the caller to replace the value in place —
    // duplicating the key would be refused as a duplicate.
    // see docs/adr/implemented/architecture/2026-11-26-frontmatter-declaration-layer.md
    expect(v.fix).toContain("single scalar");
  });

  test("budget and return_shape of N/A count as missing exactly as dispatch classifies them", () => {
    const base = "execute_as: qc-specialist\ndelegation: forbidden\ntask_category: logic\nbudget: M\nreturn_shape: verdict\nworking_branch: feature/x";
    const budgetNa = base.replace("budget: M", "budget: N/A");
    const budgetGate = validateDocumentFrontmatter("assignment", doc(budgetNa), "assignment");
    expect(budgetGate.violations.some((v) => v.code === "document.frontmatter.missing" && v.message.includes("budget") && !v.message.includes("return_shape"))).toBe(true);
    const shapeNa = base.replace("return_shape: verdict", "return_shape: N/A");
    const shapeGate = validateDocumentFrontmatter("assignment", doc(shapeNa), "assignment");
    expect(shapeGate.violations.some((v) => v.code === "document.frontmatter.missing" && v.message.includes("return_shape"))).toBe(true);
    // A usable review-budget declaration still passes the content check.
    // see docs/adr/implemented/architecture/2026-11-26-frontmatter-declaration-layer.md
    const okGate = validateDocumentFrontmatter("assignment", doc(base), "assignment");
    expect(okGate.ok).toBe(true);
  });

  test("a duplicate-key refusal propagates the reader fix through the schema violation", () => {
    const fm = `${PLAN_FM}\nstatus: InReview`;
    const gate = validateDocumentFrontmatter("plan", doc(fm), "plan");
    const v = gate.violations.find((x) => x.code === "document.frontmatter.invalid");
    expect(v).toBeDefined();
    expect(v!.fix).toBeDefined();
    expect(v!.fix).toContain("remove");
    expect(v!.fix).toContain("rename");
  });

  test("a non-blank block scalar is usable for the round-bounding prose fields", () => {
    // `budget` / `return_shape` carry prose, and dispatch reads their decoded
    // text, so a multiline declaration is valid — refusing it rejected exactly
    // the assignments a real PM writes. A blank block scalar stays missing.
    // see docs/knowledge/conventions/plan-frontmatter-declarations.md
    const base = "execute_as: qc-specialist\ndelegation: forbidden\ntask_category: logic\nworking_branch: feature/x";
    const multiline = `${base}\nbudget: |\n  two rounds\n  hard stop at the second\nreturn_shape: |-\n  verdict + findings shape\n  stop after the first clean round`;
    const gate = validateDocumentFrontmatter("assignment", doc(multiline), "assignment");
    expect(gate.violations).toEqual([]);
    expect(gate.ok).toBe(true);

    const blank = `${base}\nbudget: |\nreturn_shape: verdict`;
    const blankGate = validateDocumentFrontmatter("assignment", doc(blank), "assignment");
    expect(blankGate.violations.some((v) => v.code === "document.frontmatter.missing" && v.message.includes("budget"))).toBe(true);
  });
});

describe("validateDocumentFrontmatter — scalar none for review list fields", () => {
  const withField = (line: string) => validateDocumentFrontmatter("assignment", doc(`${ASSIGNMENT_FM}\n${line}`), "assignment");

  test("scalar none is accepted case-insensitively for review_risks and review_handoffs", () => {
    for (const line of ["review_risks: none", "review_risks: NONE", "review_handoffs: none", "review_handoffs: None"]) {
      const gate = withField(line);
      expect(gate.violations).toEqual([]);
      expect(gate.ok).toBe(true);
    }
  });

  test("unsupported scalar review names and scalar none on other list fields still refuse", () => {
    for (const [line, field] of [
      ["review_risks: security", "review_risks"],
      ["review_handoffs: interface-handoff", "review_handoffs"],
      ["delegation_reasons: none", "delegation_reasons"],
      ["control_write_paths: none", "control_write_paths"],
    ] as const) {
      const gate = withField(line);
      expect(gate.ok).toBe(false);
      const invalid = gate.violations.find((v) => v.code === "document.frontmatter.invalid");
      expect(invalid?.message).toContain(field);
      expect(invalid?.message).toContain("a list of items");
      expect(invalid?.fix).toContain(field);
      expect(invalid?.fix).toMatch(/"- item"|\[a, b\]/);
    }
  });
});
