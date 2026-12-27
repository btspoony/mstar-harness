// see packages/engine/src/kernel/document-schema.ts - accepted plan fields come from the schema SSOT.
import { describe, expect, test } from "bun:test";
import { documentSchema } from "../../kernel/document-schema.js";
import { planFrontMatter } from "../../plan-frontmatter.test-support.js";
import { planQualityBar } from "./lint.js";

const ACCEPTED_PLAN_FIELDS = [...documentSchema("plan").required, ...documentSchema("plan").optional].map((field) => field.name);

const validPlan = planFrontMatter("20991231-example-plan", "# Plan\n\n- [ ] Implement the fixture.\n");

function withUnknownFields(plan: string, fields: readonly string[]): string {
  return plan.replace(/^status: .*$/m, (line) => `${line}\n${fields.map((field) => `${field}: 2026-01-01`).join("\n")}`);
}

describe("planQualityBar plan frontmatter diagnostics", () => {
  test("valid plan has no unknown-field violation", () => {
    const result = planQualityBar(validPlan);
    expect(result.violations).toEqual([]);
  });

  test("unknown plan fields name every accepted plan field and give an executable recovery", () => {
    const result = planQualityBar(withUnknownFields(validPlan, ["created_at", "updated_at"]));
    const unknowns = result.violations.filter((violation) => violation.code === "lint.plan.frontmatter.unknown");
    expect(unknowns.map((violation) => violation.message.match(/unknown field (\S+)/)?.[1]).sort()).toEqual(["created_at", "updated_at"]);
    for (const violation of unknowns) {
      const field = violation.message.match(/unknown field (\S+)/)?.[1] ?? "";
      for (const accepted of ACCEPTED_PLAN_FIELDS) expect(violation.message).toContain(accepted);
      expect(violation.fix).toBeDefined();
      expect(violation.fix).toContain(field);
      expect(violation.fix).toMatch(/remove|replace/i);
      expect(ACCEPTED_PLAN_FIELDS.some((accepted) => violation.fix!.includes(accepted))).toBe(true);
    }
  });

  test("existing plan quality violations are preserved alongside unknown-field diagnostics", () => {
    const plan = `${withUnknownFields(validPlan, ["created_at"])}\n- [ ] Task 1: TBD detail\n`.replace(/^working_branch: .*\n/m, "");
    const codes = planQualityBar(plan).violations.map((violation) => violation.code);
    expect(codes).toContain("lint.plan.frontmatter.unknown");
    expect(codes).toContain("lint.plan.frontmatter.missing");
    expect(codes).toContain("lint.plan-quality.placeholder");
  });
});
