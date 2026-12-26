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

/** A default connection is the high-frequency runtime surface. */
export const DEFAULT_TOOL_PROFILE: ToolProfile = "runtime";

export function isToolProfile(value: string): value is ToolProfile {
  return (TOOL_PROFILES as readonly string[]).includes(value);
}

/**
 * Maintenance ids: migration, repository upkeep and CI/operator corpus gates
 * that no executing work unit calls. Published on `full` only; a default
 * connection recovers them through `mstar mcp --profile full`.
 */
export const MAINTENANCE_TOOL_PROFILE: readonly string[] = [
  "persist.write",
  "persist.get",
  "persist.list",
  "persist.delete",
  "plan.findings-cleanup",
  "iteration.planboard",
  "issue.tech-debt",
  "issue-sync.pending",
  "issue-sync.apply",
  "issue-sync.ingest",
  "roles.validate",
  "host.plugin",
  "artifact.pack",
  "artifact.verify",
  "artifact.unpack",
];

/**
 * Every MCP-published id an executing leaf or coordinator unit may call: the
 * default profile. CLI-only ids (`store.*` and `view.decide`) belong to neither list.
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
  "workflow.status",
  "workflow.resume",
  "workflow.close",
  "workflow.cleanup",
  "session.run",
  "session.origin",
  "iteration.run",
  "iteration.status",
  "iteration.next",
  "iteration.push-check",
  "workflow.evidence",
  "workflow.config",
  "workflow.delivery-snapshot",
  "workflow.note",
  "worktree.register",
  "issue.add",
  "issue.list",
  "issue.show",
  "issue.occurrence",
  "issue.triage",
  "issue.close",
  "issue.reopen",
  "issue.move",
  "issue.waive",
  "issue.duplicate",
  "issue.supersede",
  "issue.link",
  "issue.export",
  "issue.batch",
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
  "audit.report",
  "audit.scan",
  "audit.validate",
  "lint",
  "roles.dispatch",
  "worktree.verify",
  "worktree.qc-alignment",
  "review.seats",
  "roles.direct",
  "review.validate-qc-report",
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
  "sdd.exec",
  "worktree.cleanup",
  "harness.init",
  "harness.paths",
  "harness.config",
  "doctor",
  "host.detect",
  "host.skill-root",
  "dashboard",
  "view.serve",
  "view.decisions",
  "view.list",
  "harness.report",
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
