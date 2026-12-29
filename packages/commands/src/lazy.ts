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
export { actionOf, foldedFamilyToolName, isCoordinatorSeatCommandId, isSeatDefinition } from "./coordinator-seat.js";
export * from "./cli-only.js";
export * from "./host-health.js";
export * from "./host-health/opencode-v2.js";
export * from "./effects/process.js";
export { startView } from "./view-start.js";
export type { RunningView, StartViewOptions } from "./view/server.js";
export { getCommandSchemas, getPayloadSchema } from "./families/schema.js";
export type { CommandSchemaDescriptor, PayloadSchemaQuery } from "./families/schema.js";
export {
  DEFAULT_TOOL_PROFILE,
  MAINTENANCE_TOOL_PROFILE,
  RUNTIME_TOOL_PROFILE,
  TOOL_PROFILES,
  isToolProfile,
  selectToolProfile,
  toolProfileOf,
} from "./tool-profiles.js";
export type { ToolProfile } from "./tool-profiles.js";

import type { CommandDefinition } from "./types.js";
import { wrapCommandNavigation } from "./navigation-coverage.js";

const wrapDefinitions = (definitions: readonly CommandDefinition[]): readonly CommandDefinition[] =>
  definitions.map(wrapCommandNavigation);

export const commandFamilyLoaders = {
  status: async () => wrapDefinitions((await import("./families/status.js")).getStatusCommandDefinitions()),
  persist: async () => wrapDefinitions((await import("./families/persist.js")).getPersistCommandDefinitions()),
  plan: async () => {
    const [plan, entries] = await Promise.all([import("./families/plan.js"), import("./families/execution-entries.js")]);
    return wrapDefinitions([...plan.getPlanCommandDefinitions(), ...entries.getExecutionEntryCommandDefinitions().filter((definition) => definition.cli.path[0] === "plan")]);
  },
  session: async () => wrapDefinitions((await import("./families/session.js")).getSessionCommandDefinitions()),
  iteration: async () => wrapDefinitions((await import("./families/iteration.js")).getIterationCommandDefinitions()),
  run: async () => wrapDefinitions((await import("./families/run.js")).getRunCommandDefinitions()),
  planboard: async () => wrapDefinitions((await import("./families/planboard.js")).getPlanboardCommandDefinitions()),
  workflow: async () => {
    const [workflow, entries, ledgers] = await Promise.all([
      import("./families/workflow.js"),
      import("./families/execution-entries.js"),
      import("./families/execution-ledgers.js"),
    ]);
    return wrapDefinitions([
      ...workflow.getWorkflowCommandDefinitions(),
      ...entries.getExecutionEntryCommandDefinitions().filter((definition) => definition.cli.path[0] === "workflow"),
      ...ledgers.getExecutionLedgerCommandDefinitions(),
    ]);
  },
  issue: async () => wrapDefinitions((await import("./families/issue.js")).getIssueCommandDefinitions()),
  milestone: async () => wrapDefinitions((await import("./families/milestone.js")).getMilestoneCommandDefinitions()),
  "issue-sync": async () => wrapDefinitions((await import("./families/issue-sync.js")).getIssueSyncCommandDefinitions()),
  store: async () => wrapDefinitions((await import("./families/store.js")).getStoreCommandDefinitions()),
  sdd: async () => wrapDefinitions((await import("./families/sdd.js")).getSddCommandDefinitions()),
  verify: async () => wrapDefinitions((await import("./families/verify.js")).getVerifyCommandDefinitions()),
  audit: async () => wrapDefinitions((await import("./families/audit.js")).getAuditCommandDefinitions()),
  validation: async () => wrapDefinitions((await import("./families/validation.js")).getValidationCommandDefinitions()),
  review: async () => wrapDefinitions((await import("./families/review.js")).getReviewCommandDefinitions()),
  pr: async () => wrapDefinitions((await import("./families/pr.js")).getPrCommandDefinitions()),
  process: async () => wrapDefinitions((await import("./families/process.js")).getProcessCommandDefinitions()),
  local: async () => {
    const [local, report] = await Promise.all([import("./families/local.js"), import("./families/report.js")]);
    return wrapDefinitions([...local.getLocalCommandDefinitions(), ...report.getReportCommandDefinitions()]);
  },
  view: async () => wrapDefinitions((await import("./families/view.js")).getViewCommandDefinitions()),
  artifact: async () => wrapDefinitions((await import("./families/artifact.js")).getArtifactCommandDefinitions()),
  "skill-draft": async () => wrapDefinitions((await import("./families/skill-draft.js")).getSkillDraftCommandDefinitions()),
} as const;

export type CommandFamily = keyof typeof commandFamilyLoaders;

/**
 * The top-level CLI tokens each family declares. A token can belong to more
 * than one family (`worktree.cleanup` and `worktree.register` are declared
 * by different families), so registration loads every family that claims the
 * invoked token.
 */
export const commandFamilyTokens: Readonly<Record<CommandFamily, readonly string[]>> = {
  status: ["status"],
  persist: ["persist"],
  plan: ["plan"],
  session: ["session"],
  iteration: ["iteration"],
  run: ["run"],
  planboard: ["planboard"],
  workflow: ["workflow", "worktree"],
  issue: ["issue"],
  milestone: ["milestone"],
  "issue-sync": ["issue-sync"],
  store: ["store"],
  sdd: ["sdd"],
  verify: ["verify"],
  audit: ["audit"],
  validation: ["lint", "roles", "worktree"],
  review: ["review"],
  pr: ["pr"],
  process: ["sdd", "worktree"],
  local: ["doctor", "harness", "host"],
  view: ["view"],
  artifact: ["artifact"],
  "skill-draft": ["skill-draft"],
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
