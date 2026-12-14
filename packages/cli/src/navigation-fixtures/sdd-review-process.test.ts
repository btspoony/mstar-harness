/**
 * SDD/review/process (group C) navigation fixture matrix.
 *
 * Fill PROBES for every GROUP_IDS entry using the shared fixture helper
 * (./fixture-matrix.test-support.ts) and call defineGroupMatrix(GROUP_IDS, PROBES)
 * once every command's ok/refused outcome executes emitted next[] or proves a
 * concrete no-argv terminal reason. No skipped rows.
 */
import type { Probe } from "./fixture-matrix.test-support.js";

export const GROUP_IDS = [
  "sdd.workspace",
  "sdd.task-brief",
  "sdd.review-package",
  "sdd.check-context",
  "sdd.checkpoint",
  "sdd.resume",
  "worktree.verify",
  "worktree.qc-alignment",
  "review.seats",
  "lint",
  "review.run",
  "review.prepare",
  "review.seat-prompt",
  "review.tally",
  "review.report-path",
  "review.verify",
  "pr.review.post",
  "pr.merge-gate",
  "sdd.exec",
  "worktree.cleanup",
] as const;

export const PROBES: Record<string, Probe> = {};
