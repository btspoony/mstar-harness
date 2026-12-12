/** see docs/adr/proposed/process/2026-12-11-goal-driven-delivery.md - The shared plan fixture states the criterion
 * revision it declares, so a renewed fixture admits without overriding the contract body. */
import { describe, expect, test } from "bun:test";
import { planQualityBar } from "@mstar-harness/engine/kernel";
import { planFrontMatter } from "./plan-frontmatter";

describe("planFrontMatter fixture", () => {
  test("the default criterion row follows a renewed contract revision", () => {
    const plan = planFrontMatter("renewed-plan", "# Plan\n", {
      goal_contract_revision: "r2",
      goal_contract_confirmed_revision: "r2",
    });
    expect(planQualityBar(plan).violations).toEqual([]);
    expect(plan).not.toContain("prototype_revision");
  });

  test("a visual fixture emits the confirmed prototype baseline it owes", () => {
    const plan = planFrontMatter("visual-plan", "# Plan\n", {
      ui_verification_mode: "unit-lint",
      ui_verification_confirmation: "owner-confirmed",
    });
    expect(plan).toContain("prototype_revision: p1");
    expect(plan).toContain("prototype_confirmation: owner-confirmed");
    expect(planQualityBar(plan).violations).toEqual([]);
  });

  test("an explicit empty or invalid prototype declaration stays declared and is refused", () => {
    for (const mode of ["visual-e2e", "unit-lint"]) {
      const emptyRevision = planFrontMatter("empty-revision-plan", "# Plan\n", {
        ui_verification_mode: mode,
        ui_verification_confirmation: "owner-confirmed",
        prototype_revision: "",
        prototype_confirmation: "owner-confirmed",
      });
      expect(emptyRevision).toMatch(/^prototype_revision: *$/m);
      expect(planQualityBar(emptyRevision).violations.map((violation) => violation.code)).toContain(
        "lint.plan.frontmatter.missing",
      );

      const invalidConfirmation = planFrontMatter("invalid-confirmation-plan", "# Plan\n", {
        ui_verification_mode: mode,
        ui_verification_confirmation: "owner-confirmed",
        prototype_revision: "p2",
        prototype_confirmation: "draft",
      });
      expect(invalidConfirmation).toContain("prototype_confirmation: draft");
      expect(planQualityBar(invalidConfirmation).violations.map((violation) => violation.code)).toContain(
        "lint.plan.frontmatter.invalid",
      );

      const emptyConfirmation = planFrontMatter("empty-confirmation-plan", "# Plan\n", {
        ui_verification_mode: mode,
        ui_verification_confirmation: "owner-confirmed",
        prototype_revision: "p2",
        prototype_confirmation: "",
      });
      expect(emptyConfirmation).toMatch(/^prototype_confirmation: *$/m);
      expect(planQualityBar(emptyConfirmation).violations.map((violation) => violation.code)).toContain(
        "lint.plan.frontmatter.missing",
      );
    }
  });

  test("a nonvisual fixture emits the prototype overrides it is given and the gate judges them", () => {
    const declared = planFrontMatter("nonvisual-override-plan", "# Plan\n", {
      ui_verification_mode: "N/A",
      prototype_revision: "p7",
      prototype_confirmation: "owner-confirmed",
    });
    expect(declared).toContain("prototype_revision: p7");
    expect(declared).toContain("prototype_confirmation: owner-confirmed");
    expect(planQualityBar(declared).violations).toEqual([]);

    const emptyRevision = planFrontMatter("nonvisual-empty-plan", "# Plan\n", {
      ui_verification_mode: "N/A",
      prototype_revision: "",
      prototype_confirmation: "owner-confirmed",
    });
    expect(emptyRevision).toMatch(/^prototype_revision: *$/m);
    expect(planQualityBar(emptyRevision).violations.map((violation) => violation.code)).toContain(
      "lint.plan.frontmatter.invalid",
    );
  });
});
