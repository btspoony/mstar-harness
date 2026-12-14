/**
 * Iteration/workflow (group A) navigation fixture matrix.
 *
 * Fill PROBES for every GROUP_IDS entry using the shared fixture helper
 * (./fixture-matrix.test-support.ts) and call defineGroupMatrix(GROUP_IDS, PROBES)
 * once every command's ok/refused outcome executes emitted next[] or proves a
 * concrete no-argv terminal reason. No skipped rows.
 */
import type { Probe } from "./fixture-matrix.test-support.js";

export const GROUP_IDS = [
  "iteration.run",
  "iteration.status",
  "iteration.next",
  "workflow.evidence",
  "workflow.delivery-anchors",
  "workflow.delivery-snapshot",
  "workflow.compass-ref",
  "worktree.register",
  "workflow-note.append",
] as const;

export const PROBES: Record<string, Probe> = {};
