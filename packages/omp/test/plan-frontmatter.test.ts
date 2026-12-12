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
});
