import type { CommandDefinition } from "./types.js";

/**
 * The coordinator-seat command set — the ONE rule both leaf guards read, from
 * here for `packages/cli/src/mcp/server.ts` (a `--seat leaf` stdio connection)
 * and as the mirrored derivation in `packages/dsh/src/gates/coordinator-seat.ts`
 * on the host's `tools/pre-execute` boundary. Neither layer keeps its own
 * hand-written list: a list in each is how the two came to refuse different
 * sets, and why every new coordinator action reopened the same hole.
 *
 * The dsh side cannot import this module: its dependency on
 * `@mstar-harness/commands` is a PUBLISHED peer, which predates this file, so a
 * named import would fail at ESM instantiation in an installed deployment. It
 * derives the set from `getCommandDefinitions()` with the rule below, and
 * `packages/dsh/tests/leaf-seat.spec.ts` pins that derivation to this one over
 * the whole corpus — a seat change made on either side fails there.
 *
 * Derivation. The authority is the coordinator identity the command layer
 * builds from the caller-supplied session
 * (`grep -n 'role: *"coordinator"' packages/commands/src`): a command belongs
 * here when it works under that identity and
 *
 * - establishes or replaces a seat: over an EXISTING workflow (`workflow.resume`),
 *   or by launching a CHILD under the caller's inherited
 *   live coordinator binding (`session.run` — the seat is the caller's own
 *   verified binding, and the child never passes this caller's seat check, so
 *   allowing a leaf to launch it hands a leaf that binding), or
 * - writes workflow-scope delivery, lifecycle, adoption or coordinator ledger
 *   state: every action of the `workflow` family (`evidence`, `config`, `note`,
 *   `resume`, `close`, `cleanup`), the combined `iteration.run`, and the
 *   mode-selected `worktree.register`.
 *
 * Naming a whole family is deliberate: a workflow action added later is
 * refused for a leaf the moment it is published, instead of waiting for someone
 * to remember this module. A READ-ONLY action that joins a seat family must
 * therefore be published in a family of its own, or that entry becomes an
 * explicit action list.
 *
 * A command that merely acts THROUGH an existing binding mints no seat and
 * keeps the leaf's route: `plan.prepare` / `plan.progress` / `plan.status` /
 * `plan.issue-add` / `plan.issue-close` (the plan-row work a leaf does) and
 * `workflow.status`, the one
 * declared leaf-readable action of the otherwise coordinator-only workflow
 * family.
 *
 * A new command that needs a seat is added HERE, once; both guards follow. The
 * colocated suite asserts every covered id resolves back through its published
 * family tool name, and the CLI leaf-seat suite asserts the published name rule
 * below agrees with the fold.
 */
const SEAT_FAMILIES: readonly string[] = ["workflow"];

/** Family → the coordinator-seat actions of an otherwise leaf-reachable family. */
const SEAT_ACTIONS: Readonly<Record<string, readonly string[]>> = {
  plan: ["run", "done"],
  session: ["run"],
  iteration: ["run"],
  worktree: ["register"],
};

/**
 * Existing-binding actions a leaf may execute: they mint no seat and act
 * through the coordinator binding the caller already holds. Disjoint from
 * `SEAT_FAMILIES` and `SEAT_ACTIONS`; the colocated suite pins the split.
 */
export const BINDING_THROUGH_ACTIONS: readonly string[] = [
  "plan.prepare",
  "plan.progress",
  "plan.status",
  "plan.issue-add",
  "plan.issue-close",
];

/** True when `commandId` acts through an existing binding and keeps the leaf route. */
export function actsThroughBinding(commandId: string): boolean {
  return BINDING_THROUGH_ACTIONS.includes(commandId);
}

/**
 * The folded MCP tool name a family publishes: `mstar_<family>` with `.` and
 * `-` folded to `_` — the rule `packages/cli/src/mcp/fold.ts` (`familyToolName`)
 * publishes with. The host guard sees only that published name, so the answer
 * has to be derivable here too; the CLI leaf-seat suite asserts the two agree
 * over the whole corpus.
 */
export function foldedFamilyToolName(family: string): string {
  return `mstar_${family.replace(/[.-]/g, "_")}`;
}

/** The family a definition publishes under — its authored CLI path segment. */
export function familyOf(definition: CommandDefinition): string {
  return definition.cli.path[0] ?? definition.id.split(".")[0]!;
}

/** The action a command id publishes inside its family (`workflow.config` → `config`). */
export function actionOf(commandId: string): string {
  const dot = commandId.indexOf(".");
  return dot === -1 ? commandId : commandId.slice(dot + 1);
}

/** True when `commandId` (optionally with authored CLI `family`) requires a coordinator seat, without loading the command catalogue. */
export function isCoordinatorSeatCommandId(commandId: string, family?: string): boolean {
  // The workflow family is coordinator-only as a whole; `workflow status` is its
  // ONE declared leaf-readable action. see docs/adr/implemented/architecture/2026-12-10-object-first-command-surface.md
  if (commandId === "workflow.status") return false;
  const dot = commandId.indexOf(".");
  const resolvedFamily = family ?? (dot === -1 ? commandId : commandId.slice(0, dot));
  return SEAT_FAMILIES.includes(resolvedFamily) || (SEAT_ACTIONS[resolvedFamily] ?? []).includes(actionOf(commandId));
}

export function isSeatDefinition(definition: CommandDefinition): boolean {
  return isCoordinatorSeatCommandId(definition.id, familyOf(definition));
}
