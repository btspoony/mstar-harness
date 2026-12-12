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
  });
});
