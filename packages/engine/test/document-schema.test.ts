// see skills/mstar-dispatch-gates/references/dispatch-and-assignment.md
// see docs/knowledge/conventions/plan-frontmatter-declarations.md
// see docs/adr/implemented/process/2026-12-21-rc7-light-ceremony-convergence.md
import { describe, expect, test } from "bun:test";
import { documentSchema, validateDocumentFrontmatter } from "../src/kernel/document-schema.js";
import type { GateResult, ValidationResult } from "../src/kernel/core.js";

const doc = (fm: string, body = "# Body\n"): string => `---\n${fm}\n---\n${body}`;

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

const codesOf = (gate: GateResult): string[] => gate.violations.map((v) => v.code);
const onlyViolation = (gate: GateResult): ValidationResult => {
  expect(gate.violations).toHaveLength(1);
  return gate.violations[0]!;
};
const withoutField = (fm: string, field: string): string =>
  fm.split("\n").filter((line) => !line.startsWith(`${field}:`)).join("\n");

describe("validateDocumentFrontmatter — complete documents pass", () => {
  test.each([
    ["plan", "plan" as const, `${PLAN_FM}\ntitle: Sample plan`, "sample-plan"],
    [
      "assignment (with optional fields, omitted delegation)",
      "assignment" as const,
      "execute_as: fullstack-dev\ntask_category: logic\ntask_budget: M — one implementer round\n" +
        "working_branch: feature/synthetic-branch\nexecution_mode: sdd\nwrite_domain: work\nenforcement: hard\n" +
        "worktree_path: /repo.worktrees/example\nplan_id: 20261201-synthetic-plan\n" +
        "control_write_paths:\n- .mstar/notes/x.jsonl\nskill_presets: standard",
      "sample-assignment",
    ],
    ["sdd-brief", "sdd-brief" as const, BRIEF_FM, "sample-brief"],
    ["pm-acceptance", "pm-acceptance" as const, ACCEPTANCE_FM, "sample-acceptance"],
    [
      "review assignment with budget and return_shape",
      "assignment" as const,
      "execute_as: code-reviewer\ndelegation: forbidden\ntask_category: audit (secondary)\n" +
        "budget: M\nreturn_shape: verdict\nworking_branch: feature/x",
      "review-assignment",
    ],
    [
      "plan with verification/report-only delivery_kind",
      "plan" as const,
      PLAN_FM.replace("delivery_kind: development", "delivery_kind: verification/report-only"),
      "plan",
    ],
  ])("passes complete %s", (_label, kind, fm, source) => {
    expect(validateDocumentFrontmatter(kind, doc(fm), source)).toEqual({ ok: true, violations: [] });
  });
});

describe("validateDocumentFrontmatter — missing required fields", () => {
  test("missing plan fields report high-severity document.frontmatter.missing per field", () => {
    const gate = validateDocumentFrontmatter("plan", doc("plan_id: p1"), "plan");
    expect(gate.ok).toBe(false);
    expect(gate.violations.every((v) => v.code === "document.frontmatter.missing" && v.severity === "high")).toBe(true);
    expect(gate.violations.every((v) => v.message.includes("plan:1: missing required field"))).toBe(true);
    const text = gate.violations.map((v) => v.message).join(" ");
    for (const f of [
      "execution", "working_branch", "main_worktree_branch", "delivery_kind",
      "verification_surface", "status", "goal_contract_revision",
      "goal_contract_confirmed_revision", "goal_contract_confirmation", "goal_contract_confirmed_at",
    ]) {
      expect(text).toContain(f);
    }
    expect(text).not.toContain("verification_confirmation");
  });

  test("an explicitly empty required field reports its entry line", () => {
    const fm = "plan_id: p1\nstatus:\nexecution: sdd\nworking_branch: b\nmain_worktree_branch: m\ndelivery_kind: development";
    const missing = validateDocumentFrontmatter("plan", doc(fm), "plan").violations.filter(
      (v) => v.code === "document.frontmatter.missing" && v.message.includes("status"),
    );
    expect(missing).toHaveLength(1);
    expect(missing[0]!.message).toContain("plan:3: missing required field status");
  });

  test.each([
    ["brief missing task", "sdd-brief" as const, "plan_id: p1\ngoal_contract_revision: r1\nsatisfies:\n- GC-1", ["task"]],
    ["brief missing trace fields", "sdd-brief" as const, "plan_id: p1\ntask: 1", ["goal_contract_revision", "satisfies"]],
    ["implement round missing task_budget", "assignment" as const, "execute_as: fullstack-dev\ndelegation: forbidden\ntask_category: logic\nworking_branch: feature/x", ["task_budget"]],
    ["review seat missing budget/return_shape", "assignment" as const, "execute_as: qc-specialist\ndelegation: forbidden\ntask_category: logic\nworking_branch: feature/x", ["budget", "return_shape"]],
    ["audit category missing budget/return_shape", "assignment" as const, "execute_as: fullstack-dev\ndelegation: forbidden\ntask_category: audit\nworking_branch: feature/x", ["budget", "return_shape"]],
  ])("%s", (_label, kind, fm, expectedFields) => {
    const gate = validateDocumentFrontmatter(kind, doc(fm), kind);
    expect(codesOf(gate)).toContain("document.frontmatter.missing");
    const text = gate.violations.map((v) => v.message).join(" ");
    for (const f of expectedFields) expect(text).toContain(f);
    if (expectedFields.includes("budget")) expect(text).not.toContain("task_budget");
  });
});

describe("validateDocumentFrontmatter — unknown fields", () => {
  test.each([
    ["plan", "plan" as const, `${PLAN_FM}\nsurprise: 1`, ["surprise"]],
    ["assignment", "assignment" as const, `${ASSIGNMENT_FM}\ninvented_key: 1`, ["invented_key"]],
    [
      "retired ceremony assignment keys",
      "assignment" as const,
      `${ASSIGNMENT_FM}\n` + [
        "sdd_dir: /x", "skill_presets: standard", "qc_mode: N/A", "review_package_path: N/A",
        "qc_report_path: N/A", "review_range: N/A", "diff_basis: N/A", "write_domain: work",
        "main_worktree_branch: 5.0", "who_runs_this_turn: fullstack-dev",
        "acceptance_gate: pm-acceptance", "phase_gate_checklist: go",
      ].join("\n"),
      ["who_runs_this_turn", "acceptance_gate", "phase_gate_checklist"],
    ],
  ])("unknown %s field reports document.frontmatter.unknown", (_label, kind, fm, needles) => {
    const gate = validateDocumentFrontmatter(kind, doc(fm), kind);
    expect(gate.ok).toBe(false);
    expect(gate.violations.every((v) => v.code === "document.frontmatter.unknown" && v.severity === "high")).toBe(true);
    const text = gate.violations.map((v) => v.message).join(" ");
    for (const needle of needles) expect(text).toContain(needle);
  });
});

describe("validateDocumentFrontmatter — invalid values", () => {
  test.each([
    ["plan status enum", "plan" as const, PLAN_FM.replace("status: Todo", "status: Finished"), ["status", "Todo", "InProgress", "InReview", "Done", "Blocked"]],
    ["plan delivery_kind enum", "plan" as const, PLAN_FM.replace("delivery_kind: development", "delivery_kind: release"), ["development", "verification", "report-only"]],
    ["split delivery_kind verification", "plan" as const, PLAN_FM.replace("delivery_kind: development", "delivery_kind: verification"), ["verification/report-only", "development"]],
    ["split delivery_kind report-only", "plan" as const, PLAN_FM.replace("delivery_kind: development", "delivery_kind: report-only"), ["verification/report-only", "development"]],
    ["brief non-integer task", "sdd-brief" as const, "plan_id: p1\ntask: three\ngoal_contract_revision: r1\nsatisfies:\n- GC-1", ["task"]],
    ["acceptance verdict enum", "pm-acceptance" as const, ACCEPTANCE_FM.replace("verdict: Approve", "verdict: Ship it"), ["Approve with residuals", "Needs Discussion"]],
    ["acceptance fixed gate", "pm-acceptance" as const, ACCEPTANCE_FM.replace("gate: pm-acceptance", "gate: other"), ["pm-acceptance"]],
    ["acceptance non-date generated_at", "pm-acceptance" as const, ACCEPTANCE_FM.replace("generated_at: 2026-11-26T08:00:00Z", "generated_at: not-a-date"), ["generated_at", "ISO-8601"]],
    ["assignment glob control_write_paths", "assignment" as const, `${ASSIGNMENT_FM}\ncontrol_write_paths:\n- .mstar/plans/*`, ["control_write_paths"]],
    ["assignment both branch forms", "assignment" as const, `${ASSIGNMENT_FM}\nbranch_policy: direct on feature/x — reason`, ["working_branch"]],
    ["plan duplicate field", "plan" as const, `${PLAN_FM}\nstatus: Todo\nstatus: Done`, ["status"]],
    ["plan block scalar on scalar field", "plan" as const, PLAN_FM.replace("plan_id: 20261201-synthetic-plan", "plan_id: |\n  the-plan"), ["plan_id", "block scalar"]],
    ["assignment inline flow map delegation", "assignment" as const, ASSIGNMENT_FM.replace("delegation: forbidden", "delegation: { grant: true }"), ["invalid front matter"]],
  ])("rejects %s", (_label, kind, fm, needles) => {
    const v = onlyViolation(validateDocumentFrontmatter(kind, doc(fm), kind));
    expect(v.code).toBe("document.frontmatter.invalid");
    expect(v.severity).toBe("high");
    for (const needle of needles) expect(v.message).toContain(needle);
  });

  test("duplicate-key refusal propagates reader fix", () => {
    const v = validateDocumentFrontmatter("plan", doc(`${PLAN_FM}\nstatus: InReview`), "plan").violations.find(
      (x) => x.code === "document.frontmatter.invalid",
    );
    expect(v?.fix).toContain("remove");
    expect(v?.fix).toContain("rename");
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
  ])("assignment delegation rejects %s with omit recovery", (_kind, line) => {
    const v = onlyViolation(validateDocumentFrontmatter("assignment", doc(ASSIGNMENT_FM.replace("delegation: forbidden", line)), "assignment"));
    expect(v.code).toBe("document.frontmatter.invalid");
    expect(v.message).toContain("invalid delegation");
    expect(v.message).not.toContain("missing required field");
    expect(v.fix).toBe("omit delegation (defaults to forbidden for leaf roles)");
  });

  test.each([
    ["boolean", "status: true"],
    ["numeric", "status: 1"],
    ["list", "status: [Todo]"],
    ["map", "status:\n  nested: value"],
  ])("plan status rejects %s", (_kind, statusLine) => {
    const v = onlyViolation(validateDocumentFrontmatter("plan", doc(PLAN_FM.replace("status: Todo", statusLine)), "plan"));
    expect(v.code).toBe("document.frontmatter.invalid");
    expect(v.message).toContain("status");
    expect(v.message).toContain("Todo");
  });

  test("write_domain and verdict reject non-string values", () => {
    const wd = onlyViolation(validateDocumentFrontmatter("assignment", doc(`${ASSIGNMENT_FM}\nwrite_domain: true`), "assignment"));
    expect(wd.code).toBe("document.frontmatter.invalid");
    expect(wd.message).toContain("control");
    expect(wd.message).toContain("work");
    const verdict = onlyViolation(validateDocumentFrontmatter("pm-acceptance", doc(ACCEPTANCE_FM.replace("verdict: Approve", "verdict: 42")), "acceptance"));
    expect(verdict.code).toBe("document.frontmatter.invalid");
    expect(verdict.message).toContain("verdict");
  });
});

describe("validateDocumentFrontmatter — absent & empty fenced front matter", () => {
  test.each([
    ["missing fence", "# Plan without fence\n"],
    ["unterminated fence", `---\n${PLAN_FM}\n(no closing fence`],
  ])("%s reports document.frontmatter.absent with source label", (_label, content) => {
    const v = onlyViolation(validateDocumentFrontmatter("plan", content, "my-plan-doc"));
    expect(v.code).toBe("document.frontmatter.absent");
    expect(v.severity).toBe("high");
    expect(v.message).toContain("my-plan-doc");
  });

  test.each([
    ["empty", "---\n---\n# Body\n"],
    ["whitespace-only", "---\n\n   \n\n---\n# Body\n"],
    ["comment-only", "---\n# a comment\n---\n# Body\n"],
  ])("%s fenced front matter reports missing fields, not absent", (_label, content) => {
    const gate = validateDocumentFrontmatter("plan", content, "plan");
    expect(gate.ok).toBe(false);
    expect(gate.violations.every((v) => v.code === "document.frontmatter.missing")).toBe(true);
    const text = gate.violations.map((v) => v.message).join(" ");
    expect(text).toContain("goal_contract_revision");
    expect(text).not.toContain("verification_confirmation");
  });
});

describe("documentSchema — field tables", () => {
  test("plan schema exposes optional fields, enums, and unique names", () => {
    const schema = documentSchema("plan");
    expect(schema.kind).toBe("plan");
    expect(schema.optional.map((f) => f.name)).toContain("title");
    expect(schema.required.find((f) => f.name === "status")?.enum).toEqual(["Todo", "InProgress", "InReview", "Blocked", "Done"]);
    expect(schema.required.find((f) => f.name === "verification_surface")?.enum).toEqual(["visual", "behavioral", "none"]);
    expect(schema.required.find((f) => f.name === "verification_cadence")?.enum).toEqual(["final", "sync-checkpoint", "async-sidecar", "external-e2e"]);
    expect(schema.required.find((f) => f.name === "verification_confirmation")?.enum).toEqual(["owner-confirmed"]);
    const all = [...schema.required, ...schema.optional].map((f) => f.name);
    expect(new Set(all).size).toBe(all.length);
  });

  test.each(
    documentSchema("plan")
      .required.filter((field) => field.requiredWhen === undefined)
      .map((field) => field.name),
  )("omitting required plan declaration %s reports it missing", (field) => {
    const missing = validateDocumentFrontmatter("plan", doc(withoutField(PLAN_FM, field)), "plan").violations.filter(
      (v) => v.code === "document.frontmatter.missing",
    );
    expect(missing).toHaveLength(1);
    expect(missing[0]!.message).toContain(`missing required field ${field}`);
  });

  test("duplicate required plan declaration refuses", () => {
    const v = onlyViolation(validateDocumentFrontmatter("plan", doc(`${PLAN_FM}\ngoal_contract_revision: r2`), "plan"));
    expect(v.code).toBe("document.frontmatter.invalid");
    expect(v.severity).toBe("high");
    expect(v.message).toContain("goal_contract_revision");
  });

  test("assignment schema keeps active keys, excludes retired keys, and admits parallel list form", () => {
    const schema = documentSchema("assignment");
    const names = [...schema.required, ...schema.optional].map((f) => f.name);
    expect(new Set(names).size).toBe(names.length);
    for (const kept of [
      "execute_as", "task_category", "delegation", "execution_mode", "control_write_paths",
      "enforcement", "plan_id", "plan_path", "sdd_dir", "skill_presets",
      "worktree_path", "write_domain", "main_worktree_branch", "working_branch",
    ]) {
      expect(names).toContain(kept);
    }
    for (const retired of [
      "who_runs_this_turn", "acceptance_gate", "acceptance_gate_reason", "findings_cleanup",
      "primary", "dev_routing", "parallelism", "additional_gates", "phase_gate_checklist",
      "sdd_implementer_session", "sdd_context_file", "control_harness_root", "review_cwd",
      "why_this_agent", "pm_task_board_coverage", "roadmap_deferred_scope", "plan_scope",
      "checkpoint_comment_rule", "why_batching_is_safe", "orchestration_guard", "report_format",
      "execution_evidence", "severity_bar", "input_provenance", "iteration_id", "workflow_id",
      "task", "scope", "inputs", "deliverables", "acceptance_criteria", "evidence_required",
      "constraints", "effort", "dispatch_mode",
    ]) {
      expect(names).not.toContain(retired);
    }

    const parallel = doc(
      "execute_as: fullstack-dev\ndelegation: forbidden\ntask_category: logic\n" +
        "working_branch:\n- feature/a\n- feature/b\nworktree_path: [/repo/wt-a, /repo/wt-b]\ntask_budget: S",
    );
    expect(validateDocumentFrontmatter("assignment", parallel, "assignment").violations).toEqual([]);

    const allActive = [
      "execute_as: fullstack-dev", "delegation: forbidden", "task_category: logic",
      "execution_mode: sdd", "sdd_dir: /x/sdd", "skill_presets: standard", "qc_mode: N/A",
      "review_package_path: N/A", "review_report_path: N/A", "qc_report_path: N/A",
      "working_branch: feature/synthetic-branch", "branch_policy: direct on feature/synthetic-branch — reason",
      "worktree_path: /x", "plan_id: 20261201-synthetic-plan", "plan_path: /x/plan.md",
      "review_range: abc123def..HEAD", "diff_basis: merge-base", "write_domain: work",
      "main_worktree_branch: 5.0", "budget: M", "task_budget: M — one round", "return_shape: verdict",
      "review_risks:", "- security", "review_handoffs:", "- interface-handoff",
      "delegation_reasons:", "- parallel-work", "delegation_reason: isolated",
      "delegation_isolated: true", "delegation_unit: Task 1", "enforcement: hard",
      "control_write_paths:", "- .mstar/notes/x.jsonl",
    ].join("\n");
    expect(
      validateDocumentFrontmatter("assignment", doc(allActive), "assignment").violations.filter(
        (v) => v.code === "document.frontmatter.unknown",
      ),
    ).toEqual([]);
  });

  test("pm-acceptance schema", () => {
    const acceptance = documentSchema("pm-acceptance");
    expect(acceptance.required.map((f) => f.name)).toEqual(["plan_id", "gate", "verdict", "generated_at"]);
    expect(acceptance.required.find((f) => f.name === "verdict")?.enum).toEqual([
      "Approve", "Approve with residuals", "Request Changes", "Needs Discussion",
    ]);
  });
});

describe("validateDocumentFrontmatter — plan verification, prototype, and Goal Contract", () => {
  const planFm = (surface: string, opts: { vc?: string; pr?: string; pc?: string; cadence?: string } = {}) =>
    [
      PLAN_FM.replace("verification_surface: none", `verification_surface: ${surface}`).replace(
        "verification_cadence: final",
        `verification_cadence: ${opts.cadence ?? "final"}`,
      ),
      ...(opts.vc === undefined ? [] : [`verification_confirmation: ${opts.vc}`]),
      ...(opts.pr === undefined ? [] : [`prototype_revision: ${opts.pr}`]),
      ...(opts.pc === undefined ? [] : [`prototype_confirmation: ${opts.pc}`]),
    ].join("\n");

  test.each(["visual", "behavioral"])("verification_surface %s requires owner-confirmed", (surface) => {
    const v = onlyViolation(validateDocumentFrontmatter("plan", doc(planFm(surface, { pr: "p1", pc: "owner-confirmed" })), "plan"));
    expect(v.code).toBe("document.frontmatter.missing");
    expect(v.message).toContain("verification_confirmation");
    expect(
      validateDocumentFrontmatter("plan", doc(planFm(surface, { vc: "owner-confirmed", pr: "p1", pc: "owner-confirmed" })), "plan"),
    ).toEqual({ ok: true, violations: [] });
  });

  test.each([
    ["unknown surface", planFm("screen", { pr: "p1", pc: "owner-confirmed" }), ["visual", "behavioral", "none"]],
    ["unknown cadence", planFm("none", { cadence: "later" }), ["sync-checkpoint", "async-sidecar"]],
    ["invalid verification_confirmation", planFm("visual", { vc: "confirmed", pr: "p1", pc: "owner-confirmed" }), ["owner-confirmed"]],
    ["none with non-final cadence", planFm("none", { cadence: "async-sidecar" }), ["verification_surface: none permits only verification_cadence: final"]],
    ["external-e2e on development plan", planFm("visual", { vc: "owner-confirmed", pr: "p1", pc: "owner-confirmed", cadence: "external-e2e" }), ["external-e2e"]],
  ])("rejects %s", (_label, fm, needles) => {
    const v = onlyViolation(validateDocumentFrontmatter("plan", doc(fm), "plan"));
    expect(v.code).toBe("document.frontmatter.invalid");
    for (const n of needles) expect(v.message).toContain(n);
    if (needles[0] === "external-e2e") expect(v.fix).toContain("mstar-e2e");
  });

  test("prototype declarations across visual, behavioral, and none", () => {
    const visualMissing = validateDocumentFrontmatter("plan", doc(planFm("visual", { vc: "owner-confirmed" })), "plan");
    expect(codesOf(visualMissing)).toEqual(["document.frontmatter.missing", "document.frontmatter.missing"]);
    expect(visualMissing.violations.map((v) => v.message).join(" ")).toContain("prototype_revision");
    expect(visualMissing.violations.map((v) => v.message).join(" ")).toContain("prototype_confirmation");

    expect(validateDocumentFrontmatter("plan", doc(planFm("behavioral", { vc: "owner-confirmed" })), "plan")).toEqual({ ok: true, violations: [] });
    expect(validateDocumentFrontmatter("plan", doc(planFm("none")), "plan")).toEqual({ ok: true, violations: [] });
    expect(validateDocumentFrontmatter("plan", doc(planFm("none", { pr: "p1", pc: "owner-confirmed" })), "plan")).toEqual({ ok: true, violations: [] });

    const noneUnconfirmed = onlyViolation(validateDocumentFrontmatter("plan", doc(planFm("none", { pr: "p1" })), "plan"));
    expect(noneUnconfirmed.code).toBe("document.frontmatter.missing");
    expect(noneUnconfirmed.message).toContain("prototype_confirmation");

    const noneDraft = onlyViolation(validateDocumentFrontmatter("plan", doc(planFm("none", { pr: "p1", pc: "draft" })), "plan"));
    expect(noneDraft.code).toBe("document.frontmatter.invalid");
    expect(noneDraft.message).toContain("prototype_confirmation");

    for (const surface of ["visual", "behavioral", "none"]) {
      expect(
        validateDocumentFrontmatter("plan", doc(planFm(surface, { vc: "owner-confirmed", pr: '"1.10"', pc: "owner-confirmed" })), "plan"),
      ).toEqual({ ok: true, violations: [] });
      for (const blank of ["", "   ", '""', '"   "']) {
        const v = onlyViolation(
          validateDocumentFrontmatter("plan", doc(planFm(surface, { vc: "owner-confirmed", pr: blank, pc: "owner-confirmed" })), "plan"),
        );
        expect(v.code).toBe("document.frontmatter.invalid");
        expect(v.message).toContain("prototype_revision");
        expect(v.fix).toContain("prototype_revision");
      }
    }

    for (const confirmation of ["draft", "confirmed"]) {
      const v = onlyViolation(
        validateDocumentFrontmatter("plan", doc(planFm("visual", { vc: "owner-confirmed", pr: "p1", pc: confirmation })), "plan"),
      );
      expect(v.code).toBe("document.frontmatter.invalid");
      expect(v.message).toContain("prototype_confirmation");
    }
  });

  test("Goal Contract declarations validate presence, confirmation, date, and quoted revisions", () => {
    for (const field of ["goal_contract_revision", "goal_contract_confirmed_revision", "goal_contract_confirmation", "goal_contract_confirmed_at"]) {
      const v = onlyViolation(validateDocumentFrontmatter("plan", doc(withoutField(PLAN_FM, field)), "plan"));
      expect(v.code).toBe("document.frontmatter.missing");
      expect(v.severity).toBe("high");
      expect(v.message).toContain(field);
    }
    const blankRev = onlyViolation(validateDocumentFrontmatter("plan", doc(PLAN_FM.replace("goal_contract_revision: r1", "goal_contract_revision:   ")), "plan"));
    expect(blankRev.code).toBe("document.frontmatter.missing");
    expect(blankRev.message).toContain("goal_contract_revision");

    const pending = onlyViolation(validateDocumentFrontmatter("plan", doc(PLAN_FM.replace("goal_contract_confirmation: owner-confirmed", "goal_contract_confirmation: pending")), "plan"));
    expect(pending.code).toBe("document.frontmatter.invalid");
    expect(pending.message).toContain("owner-confirmed");

    expect(validateDocumentFrontmatter("plan", doc(PLAN_FM.replace("goal_contract_confirmed_at: 2026-12-11", "goal_contract_confirmed_at: 2026-12-11T09:30:00Z")), "plan").ok).toBe(true);
    for (const badDate of ["yesterday", "2026-02-30"]) {
      const v = onlyViolation(validateDocumentFrontmatter("plan", doc(PLAN_FM.replace("goal_contract_confirmed_at: 2026-12-11", `goal_contract_confirmed_at: ${badDate}`)), "plan"));
      expect(v.code).toBe("document.frontmatter.invalid");
      expect(v.message).toContain("goal_contract_confirmed_at");
      expect(v.message).toContain("ISO-8601");
    }

    const unquoted = validateDocumentFrontmatter(
      "plan",
      doc(PLAN_FM.replace("goal_contract_revision: r1", "goal_contract_revision: 1.10").replace("goal_contract_confirmed_revision: r1", "goal_contract_confirmed_revision: 1.1")),
      "plan",
    );
    expect(codesOf(unquoted)).toEqual(["document.frontmatter.invalid", "document.frontmatter.invalid"]);
    expect(unquoted.violations.every((v) => v.fix.includes("quote"))).toBe(true);

    expect(
      validateDocumentFrontmatter(
        "plan",
        doc(PLAN_FM.replace("goal_contract_revision: r1", 'goal_contract_revision: "1.10"').replace("goal_contract_confirmed_revision: r1", 'goal_contract_confirmed_revision: "1.10"')),
        "plan",
      ).ok,
    ).toBe(true);
  });
});

describe("validateDocumentFrontmatter — branch forms, ISO-8601, usable content, and review lists", () => {
  const BASE = "execute_as: fullstack-dev\ndelegation: forbidden\ntask_category: logic\ntask_budget: M";

  test.each([
    ["only working_branch", `${BASE}\nworking_branch: feature/x`, true, ""],
    ["only branch_policy", `${BASE}\nbranch_policy: direct on main — hotfix`, true, ""],
    ["read-only role without branch", "execute_as: verifier\ndelegation: forbidden\ntask_category: logic\ntask_budget: XS", true, ""],
    ["empty working_branch + non-empty branch_policy", `${BASE}\nworking_branch:\nbranch_policy: direct on main — hotfix`, true, ""],
    ["neither branch form", BASE, false, "branch"],
    ["both branch forms", `${BASE}\nworking_branch: feature/x\nbranch_policy: direct on main — hotfix`, false, "working_branch"],
    ["empty working_branch", `${BASE}\nworking_branch:`, false, "non-empty"],
    ["whitespace working_branch", `${BASE}\nworking_branch:   `, false, "non-empty"],
    ["empty branch_policy", `${BASE}\nbranch_policy:`, false, "non-empty"],
    ["whitespace branch_policy", `${BASE}\nbranch_policy:   `, false, "non-empty"],
    ["both empty branch forms", `${BASE}\nworking_branch:\nbranch_policy:`, false, "non-empty"],
  ])("branch rule: %s", (_label, fm, ok, needle) => {
    const gate = validateDocumentFrontmatter("assignment", doc(fm), "assignment");
    expect(gate.ok).toBe(ok);
    if (!ok) {
      const v = onlyViolation(gate);
      expect(v.code).toBe("document.frontmatter.invalid");
      expect(v.message).toContain(needle);
    }
  });

  test.each([
    ["2026-11-26T08:00:00.000Z", true],
    ["2026-11-26T08:00:00.123+02:30", true],
    ["2026-11-26T08:00:00+02:30", true],
    ["2026-11-26T08:00:00+14:00", true],
    ["2026-11-26T08:00:00-14:00", true],
    ["2024-02-29T08:00:00Z", true],
    ["2026-02-30T08:00:00Z", false],
    ["2026-02-29T08:00:00Z", false],
    ["2026-11-26 08:00:00Z", false],
    ["2026-11-26T08:00", false],
    ["2026-11-26T08:00:00", false],
    ["2026-11-26T25:00:00Z", false],
    ["2026-11-26T08:00:00.Z", false],
    ["2026-11-26T08:00:00.", false],
    ["2026-11-26T08:00:00.000", false],
    ["+14:01 offset", false],
    ["2026-11-26T08:00:00+23:59", false],
  ])("generated_at %s -> %s", (raw, ok) => {
    const val = raw === "+14:01 offset" ? "2026-11-26T08:00:00+14:01" : raw;
    const gate = validateDocumentFrontmatter("pm-acceptance", doc(ACCEPTANCE_FM.replace("generated_at: 2026-11-26T08:00:00Z", `generated_at: "${val}"`)), "acceptance");
    expect(gate.ok).toBe(ok);
    if (raw === "+14:01 offset") expect(onlyViolation(gate).message).toContain("-14:00 and +14:00");
  });

  test.each([
    ["empty string", "plan" as const, PLAN_FM.replace("execution: sdd", 'execution: ""'), "document.frontmatter.missing", "execution"],
    ["whitespace scalar", "plan" as const, PLAN_FM.replace("execution: sdd", "execution:    "), "document.frontmatter.missing", "execution"],
    ["empty flow array", "plan" as const, PLAN_FM.replace("working_branch: iteration/iter-synthetic-branch", "working_branch: []"), "document.frontmatter.missing", "working_branch"],
    ["empty map", "plan" as const, PLAN_FM.replace("working_branch: iteration/iter-synthetic-branch", "working_branch: {}"), "document.frontmatter.missing", "working_branch"],
    ["blank plan_id", "plan" as const, PLAN_FM.replace("plan_id: 20261201-synthetic-plan", "plan_id:   "), "document.frontmatter.missing", "plan_id"],
    ["nested map in textual field", "plan" as const, PLAN_FM.replace("plan_id: 20261201-synthetic-plan", "plan_id:\n  nested: value"), "document.frontmatter.invalid", "plan_id"],
    ["list in textual field", "plan" as const, PLAN_FM.replace("plan_id: 20261201-synthetic-plan", "plan_id: [p1]"), "document.frontmatter.invalid", "not a list"],
    ["N/A task_budget", "assignment" as const, ASSIGNMENT_FM.replace("task_budget: M — one implementer round", "task_budget: N/A"), "document.frontmatter.missing", "task_budget"],
    ["blank execute_as", "assignment" as const, ASSIGNMENT_FM.replace("execute_as: fullstack-dev", "execute_as:"), "document.frontmatter.missing", "execute_as"],
  ])("usable required content: %s", (_label, kind, fm, code, needle) => {
    const gate = validateDocumentFrontmatter(kind, doc(fm), kind);
    expect(gate.violations.some((v) => v.code === code && v.message.includes(needle))).toBe(true);
    if (needle === "not a list") expect(onlyViolation(gate).fix).toContain("single scalar");
  });

  test("review budget/return_shape handle N/A and multiline block scalars", () => {
    const base = "execute_as: qc-specialist\ndelegation: forbidden\ntask_category: logic\nworking_branch: feature/x";
    expect(validateDocumentFrontmatter("assignment", doc(`${base}\nbudget: M\nreturn_shape: verdict`), "assignment").ok).toBe(true);
    expect(
      validateDocumentFrontmatter("assignment", doc(`${base}\nbudget: N/A\nreturn_shape: verdict`), "assignment").violations.some(
        (v) => v.code === "document.frontmatter.missing" && v.message.includes("budget") && !v.message.includes("return_shape"),
      ),
    ).toBe(true);
    expect(
      validateDocumentFrontmatter("assignment", doc(`${base}\nbudget: M\nreturn_shape: N/A`), "assignment").violations.some(
        (v) => v.code === "document.frontmatter.missing" && v.message.includes("return_shape"),
      ),
    ).toBe(true);
    expect(
      validateDocumentFrontmatter("assignment", doc(`${base}\nbudget: |\n  two rounds\n  hard stop\nreturn_shape: |-\n  verdict + findings`), "assignment"),
    ).toEqual({ ok: true, violations: [] });
    expect(
      validateDocumentFrontmatter("assignment", doc(`${base}\nbudget: |\nreturn_shape: verdict`), "assignment").violations.some(
        (v) => v.code === "document.frontmatter.missing" && v.message.includes("budget"),
      ),
    ).toBe(true);
  });

  test("scalar none works only for review_risks and review_handoffs", () => {
    for (const line of ["review_risks: none", "review_risks: NONE", "review_handoffs: none", "review_handoffs: None"]) {
      expect(validateDocumentFrontmatter("assignment", doc(`${ASSIGNMENT_FM}\n${line}`), "assignment")).toEqual({ ok: true, violations: [] });
    }
    for (const [line, field] of [
      ["review_risks: security", "review_risks"],
      ["review_handoffs: interface-handoff", "review_handoffs"],
      ["delegation_reasons: none", "delegation_reasons"],
      ["control_write_paths: none", "control_write_paths"],
    ] as const) {
      const invalid = validateDocumentFrontmatter("assignment", doc(`${ASSIGNMENT_FM}\n${line}`), "assignment").violations.find(
        (v) => v.code === "document.frontmatter.invalid",
      );
      expect(invalid?.message).toContain(field);
      expect(invalid?.message).toContain("a list of items");
      expect(invalid?.fix).toContain(field);
      expect(invalid?.fix).toMatch(/"- item"|\[a, b\]/);
    }
  });
});
