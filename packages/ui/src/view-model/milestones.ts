/**
 * Repository milestone transforms: the milestone board model and the arm the
 * Milestones screen renders. Everything here comes from the milestone rollup
 * (`MilestoneRead`), the one authority for milestone work.
 * see packages/ui/design-system/prototype.html
 */
import type { MilestoneRead } from "@mstar-harness/engine/kernel";
import type { OverviewMember } from "@mstar-harness/engine/application";

import type { Resolved } from "./state.ts";
import { resolveMember } from "./state.ts";

/** One milestone of the repository's board. */
export type Milestone = {
  milestoneId: string;
  name: string;
  status: string | null;
  effortSessions: number | null;
  ordinal: number;
  progress: { done: number; total: number } | null;
  openIssues: number;
  /** The four tallies the prototype's board row prints. see packages/ui/design-system/prototype.html */
  counts: { open: number; resolved: number; retired: number; total: number };
  /** The issues assigned to this milestone: id, title, disposition, revision. see packages/ui/design-system/prototype.html */
  issues: readonly { id: string; title: string; disposition: string; revision: number }[];
};

/**
 * The milestone screen's body: the board plus the unassigned count.
 * Everything here comes from the milestone rollup (`MilestoneRead`), which is
 * the one authority for milestone work.
 */
export type MilestonesModel = {
  milestones: readonly Milestone[];
  /** Issues with no milestone: a count, and the reason they are not on the board. see packages/ui/design-system/prototype.html */
  unassignedIssues: number;
};

/** Build the milestone body from the rollup. */
export function milestonesModel(read: MilestoneRead): MilestonesModel {
  return {
    milestones: read.milestones.map((milestone) => ({
      milestoneId: milestone.milestoneId,
      name: milestone.name,
      status: milestone.status,
      effortSessions: milestone.effortSessions,
      ordinal: milestone.ordinal,
      progress: milestone.totalIssues === 0 ? null : { done: milestone.resolvedIssues, total: milestone.totalIssues },
      openIssues: milestone.openIssues,
      counts: {
        open: milestone.openIssues,
        resolved: milestone.resolvedIssues,
        retired: milestone.otherRetiredIssues,
        total: milestone.totalIssues,
      },
      issues: read.issues
        .filter((issue) => issue.milestoneId === milestone.milestoneId)
        .map((issue) => ({ id: issue.id, title: issue.title, disposition: issue.disposition, revision: issue.revision })),
    })),
    unassignedIssues: read.unassignedIssues,
  };
}

/**
 * The arm the milestone body renders, from the repository milestone read.
 *
 * A read that answered with no milestones and no unassigned issues is `empty` —
 * the concept is declared and the set happens to be empty, and the create form
 * is still offered. `unavailable` carries the store's own reason.
 */
export function milestonesArm(member: OverviewMember<MilestoneRead>): Resolved<MilestonesModel> {
  const arm = resolveMember(member, {
    whenNull: "empty",
    isEmpty: (read) => read.milestones.length === 0 && read.unassignedIssues === 0,
  });
  return arm.kind === "populated" ? { kind: "populated", value: milestonesModel(arm.value) } : arm;
}
