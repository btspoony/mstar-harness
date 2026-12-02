/**
 * Plan-fixture renderer shared by engine tests and commands tests.
 * Commands tests import this module; package entrypoints do not export it.
 * Lives in `src/` because the in-src test files are inside the declaration
 * build's `rootDir` — a helper under `test/` is unimportable for them (TS6059).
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
    `status: ${fields.status ?? "InProgress"}`,
    "---",
    "",
    body,
  ].join("\n");
}
