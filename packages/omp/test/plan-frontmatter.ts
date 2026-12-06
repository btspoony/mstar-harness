/**
 * The one shared plan-fixture renderer for omp tests: every migrated test
 * writes plan documents through this renderer so the front-matter contract
 * shape is maintained in exactly one place.
 * see docs/knowledge/conventions/plan-frontmatter-declarations.md
 */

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
    `ui_verification_mode: ${fields.ui_verification_mode ?? "N/A"}`,
    ...(fields.ui_verification_confirmation === undefined ? [] : [`ui_verification_confirmation: ${fields.ui_verification_confirmation}`]),
    `status: ${fields.status ?? "InProgress"}`,
    "---",
    "",
    body,
  ].join("\n");
}
