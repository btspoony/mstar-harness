/**
 * The MCP tool profiles: which canonical command ids a host connection
 * publishes by default, and which it publishes only on the maintenance
 * profile (`mstar mcp --profile full`).
 *
 * see docs/adr/implemented/architecture/2026-12-10-object-first-command-surface.md § 8
 * see packages/commands/src/cli-only.ts (CLI_ONLY_COMMANDS)
 *
 * Membership is one explicit entry per command, never a prefix, effect or
 * family rule, so renaming or adding a command cannot silently move it between
 * profiles. `src/tool-profiles.test.ts` holds both lists and the canonical
 * catalogue together: every MCP-published id is in exactly one list, every
 * listed id exists, and nothing is in both.
 */
import { isCliOnlyCommand } from "./cli-only.js";
import type { CommandDefinition } from "./types.js";

export const TOOL_PROFILES = ["runtime", "full"] as const;
export type ToolProfile = (typeof TOOL_PROFILES)[number];

/** A default connection publishes the five core control-plane families. */
export const DEFAULT_TOOL_PROFILE: ToolProfile = "runtime";

export function isToolProfile(value: string): value is ToolProfile {
  return (TOOL_PROFILES as readonly string[]).includes(value);
}

/**
 * Full-profile ids: maintenance, migration, repository upkeep and every
 * command family outside the five core control-plane families. Published on
 * `full` only; a default connection recovers them through
 * `mstar mcp --profile full` or the equivalent CLI command.
 */
export const MAINTENANCE_TOOL_PROFILE: readonly string[] = [
  "persist.write",
  "persist.get",
  "persist.list",
  "persist.delete",
  "plan.findings-cleanup",
  "iteration.planboard",
  "run.init",
  "run.track",
  "run.status",
  "run.land",
  "run.archive",
  "planboard.show",
  "planboard.add",
  "planboard.done",
  "planboard.prune",
  "iteration.run",
  "iteration.status",
  "iteration.next",
  "iteration.push-check",
  "issue.tech-debt",
  "issue.add",
  "issue.list",
  "issue.show",
  "issue.occurrence",
  "issue.triage",
  "issue.close",
  "issue.reopen",
  "issue.waive",
  "issue.duplicate",
  "issue.supersede",
  "issue.link",
  "issue.export",
  "issue.batch",
  "issue-sync.pending",
  "issue-sync.apply",
  "issue-sync.ingest",
  "roles.validate",
  "roles.dispatch",
  "roles.direct",
  "host.plugin",
  "host.detect",
  "host.skill-root",
  "workflow.status",
  "workflow.resume",
  "workflow.close",
  "workflow.cleanup",
  "workflow.evidence",
  "workflow.config",
  "workflow.delivery-snapshot",
  "workflow.note",
  "session.run",
  "session.origin",
  "worktree.register",
  "worktree.verify",
  "worktree.cleanup",
  "milestone.add",
  "milestone.update",
  "milestone.assign",
  "milestone.list",
  "milestone.status",
  "sdd.workspace",
  "sdd.task-brief",
  "sdd.review-package",
  "sdd.check-context",
  "sdd.checkpoint",
  "sdd.resume",
  "sdd.exec",
  "audit.report",
  "audit.scan",
  "audit.validate",
  "audit.drift",
  "lint",
  "review.cleanup",
  "review.run",
  "review.prepare",
  "review.size",
  "review.seat-prompt",
  "review.budget",
  "review.tally",
  "review.report-path",
  "review.verify",
  "pr.review.post",
  "pr.checks",
  "pr.merge-gate",
  "harness.init",
  "harness.paths",
  "harness.config",
  "harness.report",
  "doctor",
  "artifact.pack",
  "artifact.verify",
  "artifact.unpack",
];

/**
 * The default profile: every MCP-published id of the five core control-plane
 * families (`status`, `plan`, `verify`, `view`, `schema`). Everything else is
 * published only on `full`. CLI-only ids (`store.*` and `view.decide`) belong
 * to neither list.
 */
export const RUNTIME_TOOL_PROFILE: readonly string[] = [
  "plan.prepare",
  "plan.progress",
  "plan.issue-add",
  "plan.issue-close",
  "plan.run",
  "plan.status",
  "plan.done",
  "status.validate",
  "status.snapshot",
  "verify.init",
  "verify.packet",
  "verify.record",
  "verify.resolve-memo",
  "verify.status",
  "verify.lock-tests",
  "verify.unlock-tests",
  "verify.bootstrap",
  "verify.doctor",
  "verify.journey",
  "view.serve",
  "view.decisions",
  "view.list",
  "schema",
];

const MAINTENANCE = new Set(MAINTENANCE_TOOL_PROFILE);
const RUNTIME = new Set(RUNTIME_TOOL_PROFILE);

/** True when a command id is published only on the full profile. */
export function isMaintenanceTool(id: string): boolean {
  return MAINTENANCE.has(id);
}

/**
 * How one canonical id is published. An id outside both lists is a registry
 * defect the coverage test refuses; this throws rather than quietly calling it
 * runtime, because a new command's profile is a decision, not a default.
 */
export function toolProfileOf(id: string): "cli-only" | "runtime" | "full" {
  if (isCliOnlyCommand(id)) return "cli-only";
  if (MAINTENANCE.has(id)) return "full";
  if (RUNTIME.has(id)) return "runtime";
  throw new RangeError(
    `unknown command id ${JSON.stringify(id)}: it is in neither the runtime nor the maintenance tool profile; see packages/commands/src/tool-profiles.ts`,
  );
}

/**
 * Split a catalogue into what a connection publishes and what the maintenance
 * profile would add. CLI-only definitions stay published on both profiles so
 * their actions keep refusing by name instead of vanishing.
 */
export function selectToolProfile(
  definitions: readonly CommandDefinition[],
  profile: ToolProfile,
): Readonly<{ published: readonly CommandDefinition[]; hidden: readonly CommandDefinition[] }> {
  const published: CommandDefinition[] = [];
  const hidden: CommandDefinition[] = [];
  for (const definition of definitions) {
    if (profile === "runtime" && MAINTENANCE.has(definition.id)) hidden.push(definition);
    else published.push(definition);
  }
  return { published, hidden };
}
