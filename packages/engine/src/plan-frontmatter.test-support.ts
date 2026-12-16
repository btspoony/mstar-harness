/**
 * Plan-fixture renderer shared by engine tests and commands tests.
 * Commands tests import this module; package entrypoints do not export it.
 * Lives in `src/` because the in-src test files are inside the declaration
 * build's `rootDir` — a helper under `test/` is unimportable for them (TS6059).
 * see docs/knowledge/conventions/plan-frontmatter-declarations.md
 */

/** see docs/adr/proposed/process/2026-12-11-goal-driven-delivery.md - A complete Goal Contract section; `fields.goal_contract` replaces it (an empty value states none) so an invalid-contract fixture stays explicit. The criterion row repeats the declared revision, so a renewed fixture states it in the same section. */
function goalContract(revision: string): string {
  return [
    "## Goal Contract",
    "### Goal",
    "One fixture deliverable the suite registers.",
    "### Target users",
    "The tests that render this plan.",
    "### Expected behavior change",
    "A rendered plan admits and advances.",
    "### Non-goals",
    "Anything past the fixture.",
    "### Success signals",
    "- G1: The rendered plan admits.",
    "### Assumptions",
    "The declarations stay in step with the plan schema.",
    "## Acceptance Criteria",
    "",
    "| ID | Contract revision | Goal items | Evidence type | Prototype revision | Definition |",
    "|---|---|---|---|---|---|",
    `| AC-1 | ${revision} | G1 | test | N/A | The rendered plan registers. |`,
  ].join("\n");
}

/** see docs/adr/proposed/process/2026-12-11-goal-driven-delivery.md - A visual or behavioral plan owes its confirmed
 * prototype revision, so those modes emit one; another plan emits the declarations only when a fixture asks for
 * them, and an explicit empty value stays in the fence so the invalid variant is visible. */
function prototypeDeclarations(fields: Record<string, string>): string[] {
  const visual = fields.verification_surface === "visual" || fields.verification_surface === "behavioral";
  const revision = fields.prototype_revision ?? (visual ? "p1" : undefined);
  const confirmation = fields.prototype_confirmation ?? (visual ? "owner-confirmed" : undefined);
  return [
    ...(revision === undefined ? [] : [`prototype_revision: ${revision}`]),
    ...(confirmation === undefined ? [] : [`prototype_confirmation: ${confirmation}`]),
  ];
}

/** Render a plan markdown whose declarations live in the front matter fence. */
export function planFrontMatter(planId: string, body: string, fields: Record<string, string> = {}): string {
  return [
    "---",
    `plan_id: ${planId}`,
    ...(fields.title === undefined ? [] : [`title: ${fields.title}`]),
    `execution: ${fields.execution ?? "sdd"}`,
    `working_branch: ${fields.working_branch ?? "main"}`,
    `main_worktree_branch: ${fields.main_worktree_branch ?? "main"}`,
    `delivery_kind: ${fields.delivery_kind ?? "development"}`,
    `verification_surface: ${fields.verification_surface ?? "none"}`,
    `verification_cadence: ${fields.verification_cadence ?? "final"}`,
    ...(fields.verification_confirmation === undefined ? [] : [`verification_confirmation: ${fields.verification_confirmation}`]),
    ...prototypeDeclarations(fields),
    `goal_contract_revision: ${fields.goal_contract_revision ?? "r1"}`,
    `goal_contract_confirmed_revision: ${fields.goal_contract_confirmed_revision ?? "r1"}`,
    `goal_contract_confirmation: ${fields.goal_contract_confirmation ?? "owner-confirmed"}`,
    `goal_contract_confirmed_at: ${fields.goal_contract_confirmed_at ?? "2026-01-01"}`,
    `status: ${fields.status ?? "InProgress"}`,
    "---",
    "",
    ...(fields.goal_contract === "" ? [] : [fields.goal_contract ?? goalContract(fields.goal_contract_revision ?? "r1")]),
    body,
  ].join("\n");
}
