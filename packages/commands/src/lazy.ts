/**
 * The transport entry: everything a CLI or MCP process needs at registration
 * and execution, WITHOUT the canonical catalogue. Importing `.` evaluates
 * `definitions.ts`, which aggregates every family at module load and therefore
 * initialises each family's engine domains; a transport that registers one
 * command family must not pay that. This entry exposes the family getters only
 * through async loaders, so a process that registers `issue` initialises the
 * issue family alone.
 *
 * see packages/commands/src/definitions.ts (the synchronous catalogue)
 */
export * from "./types.js";
export * from "./envelope.js";
export * from "./input-diagnostics.js";
export * from "./owning-skills.js";
export * from "./admission.js";
export { actionOf, foldedFamilyToolName, isSeatDefinition } from "./coordinator-seat.js";
export * from "./cli-only.js";
export * from "./host-health.js";
export * from "./host-health/opencode-v2.js";
export * from "./effects/process.js";
export * from "./dashboard-start.js";
export { getCommandSchemas, getPayloadSchema } from "./families/schema.js";
export type { CommandSchemaDescriptor, PayloadSchemaQuery } from "./families/schema.js";

import type { CommandDefinition } from "./types.js";

export const commandFamilyLoaders = {
  status: async () => (await import("./families/status.js")).getStatusCommandDefinitions(),
  persist: async () => (await import("./families/persist.js")).getPersistCommandDefinitions(),
  "coordination-checks": async () => (await import("./families/coordination-checks.js")).getCoordinationChecksCommandDefinitions(),
  plan: async () => {
    const [plan, entries] = await Promise.all([import("./families/plan.js"), import("./families/execution-entries.js")]);
    return [...plan.getPlanCommandDefinitions(), ...entries.getExecutionEntryCommandDefinitions().filter((definition) => definition.cli.path[0] === "plan")];
  },
  session: async () => (await import("./families/session.js")).getSessionCommandDefinitions(),
  iteration: async () => (await import("./families/iteration.js")).getIterationCommandDefinitions(),
  workflow: async () => {
    const [workflow, entries] = await Promise.all([import("./families/workflow.js"), import("./families/execution-entries.js")]);
    return [...workflow.getWorkflowCommandDefinitions(), ...entries.getExecutionEntryCommandDefinitions().filter((definition) => definition.cli.path[0] === "workflow")];
  },
  issue: async () => (await import("./families/issue.js")).getIssueCommandDefinitions(),
  milestone: async () => (await import("./families/milestone.js")).getMilestoneCommandDefinitions(),
  planboard: async () => (await import("./families/planboard.js")).getPlanboardCommandDefinitions(),
  project: async () => (await import("./families/project.js")).getProjectCommandDefinitions(),
  "issue-sync": async () => (await import("./families/issue-sync.js")).getIssueSyncCommandDefinitions(),
  store: async () => (await import("./families/store.js")).getStoreCommandDefinitions(),
  "execution-ledgers": async () => (await import("./families/execution-ledgers.js")).getExecutionLedgerCommandDefinitions(),
  sdd: async () => (await import("./families/sdd.js")).getSddCommandDefinitions(),
  audit: async () => (await import("./families/audit.js")).getAuditCommandDefinitions(),
  validation: async () => (await import("./families/validation.js")).getValidationCommandDefinitions(),
  "pr-review": async () => (await import("./families/pr-review.js")).getPrReviewCommandDefinitions(),
  review: async () => (await import("./families/review.js")).getReviewCommandDefinitions(),
  pr: async () => (await import("./families/pr.js")).getPrCommandDefinitions(),
  process: async () => (await import("./families/process.js")).getProcessCommandDefinitions(),
  run: async () => (await import("./families/run.js")).getRunCommandDefinitions(),
  local: async () => (await import("./families/local.js")).getLocalCommandDefinitions(),
  dashboard: async () => (await import("./families/dashboard.js")).getDashboardCommandDefinitions(),
  report: async () => (await import("./families/report.js")).getReportCommandDefinitions(),
} as const;

export type CommandFamily = keyof typeof commandFamilyLoaders;

/**
 * The top-level CLI tokens each family declares. A token can belong to more
 * than one family (`worktree.setup` and `pr-review.worktree-setup` are declared
 * by different families), so registration loads every family that claims the
 * invoked token.
 */
export const commandFamilyTokens: Readonly<Record<CommandFamily, readonly string[]>> = {
  status: ["status"],
  persist: ["persist"],
  "coordination-checks": ["iteration", "migrate"],
  plan: ["plan"],
  session: ["session"],
  iteration: ["iteration"],
  workflow: ["iteration", "workflow", "worktree"],
  issue: ["issue"],
  milestone: ["milestone"],
  planboard: ["planboard"],
  project: ["project"],
  "issue-sync": ["issue-sync"],
  store: ["store"],
  "execution-ledgers": ["workflow-note"],
  sdd: ["sdd"],
  audit: ["audit"],
  validation: ["compound", "design-md", "dispatch", "lint", "qc", "review", "roles", "skill", "worktree"],
  "pr-review": ["pr-review"],
  review: ["review"],
  pr: ["pr"],
  process: ["pr-review", "sdd", "worktree"],
  run: ["run"],
  local: ["doctor", "harness", "host", "path", "plugin"],
  dashboard: ["dashboard"],
  report: ["report"],
};

/** Every family that declares the invoked top-level token; empty for a token no family claims. */
export function commandFamiliesFor(token: string): readonly CommandFamily[] {
  return (Object.keys(commandFamilyLoaders) as CommandFamily[])
    .filter((family) => commandFamilyTokens[family].includes(token));
}

/**
 * The canonical catalogue, for discovery, `--help`, `schema` and the MCP tool
 * list. `definitions.ts` aggregates every family itself, so this is the one
 * construction the process performs; `lazy.test.ts` checks the loaders and
 * tokens above against that catalogue, never a second descriptor build here.
 * see packages/commands/src/definitions.ts (getCommandDefinitions)
 */
export async function loadAllCommandDefinitions(): Promise<readonly CommandDefinition[]> {
  const { getCommandDefinitions } = await import("./definitions.js");
  return getCommandDefinitions();
}
