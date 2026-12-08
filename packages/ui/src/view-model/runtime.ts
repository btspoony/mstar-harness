/**
 * see packages/ui/src/view-model/runtime.ts - The `Runtime` view model: the
 * current execution graph, paged.
 *
 * `RuntimeDTO` is a display-only read of the graph as committed right now (not
 * the disposable projection), so a row carries identity, lifecycle header,
 * branch anchors and plan rows — and nothing an execution credential would
 * reveal. This module maps that read to the facts the screen draws.
 *
 * Two honesty rules from the engine contract:
 *  - `RuntimeWorkflowDTO.branch.source` publishes the DELIVERY branch (the
 *    engine's `deliveryBranchOf` prefers `branch.work`), so it is published here
 *    as `branch.work` and labelled "work branch", never "source branch". The
 *    engine field is not renamed.
 *  - `total` is the unpaged graph size; the page length is never reported as it,
 *    so a truncated page says it is truncated.
 */
import type { RuntimeDTO, RuntimePlanDTO, RuntimeWorkflowDTO } from "@mstar-harness/engine/application";

import type { Resolved } from "./state.ts";
import { resolveRead } from "./state.ts";
import { planStatusTone, type Tone } from "./status.ts";
import { UNKNOWN_DATE, formatShortDate } from "./format.ts";
import { workflowStatusTone } from "./workflows.ts";

/**
 * The branch anchors, in delivery order. `work` is the DTO's `branch.source`:
 * despite the wire name, it is the delivery/work branch the workflow commits to.
 */
export type RuntimeBranch = {
  base: string | null;
  work: string | null;
  target: string | null;
};

/** One plan row of a runtime workflow: status, progress, completion day. */
export type RuntimePlanRow = {
  planId: string;
  status: string | null;
  statusTone: Tone;
  progress: { done: number; total: number } | null;
  progressNote: string | null;
  doneAt: string | null;
};

/** One runtime workflow: its header facts, its branch chain, and its plans. */
export type RuntimeWorkflowRow = {
  id: string;
  type: string;
  status: string;
  statusTone: Tone;
  phase: string | null;
  plansDone: number;
  plansTotal: number;
  branch: RuntimeBranch;
  plans: readonly RuntimePlanRow[];
};

/** The runtime view model. */
export type RuntimeModel = {
  workflows: Resolved<readonly RuntimeWorkflowRow[]>;
  total: number;
  shown: number;
  truncated: boolean;
  terminalUnregistered: number;
  terminalAdopted: number;
  checkedAt: string;
};

function planStepProgress(note: string | null): { done: number; total: number } | null {
  const match = note === null ? null : /^(\d{1,4})\/(\d{1,4})$/.exec(note.trim());
  if (match === null) return null;
  const done = Number(match[1]);
  const total = Number(match[2]);
  return total > 0 && done <= total ? { done, total } : null;
}

function doneDay(value: string | null): string | null {
  if (value === null) return null;
  const short = formatShortDate(value);
  return short === UNKNOWN_DATE ? null : short.slice(0, 5);
}

/** One plan row from the DTO. */
export function runtimePlanRow(plan: RuntimePlanDTO): RuntimePlanRow {
  const fraction = planStepProgress(plan.progress);
  return {
    planId: plan.planId,
    status: plan.status,
    statusTone: planStatusTone(plan.status ?? ""),
    progress: fraction,
    progressNote: fraction === null ? plan.progress : null,
    doneAt: doneDay(plan.doneAt),
  };
}

/** The anchors from the DTO, publishing `branch.source` as the work branch. */
export function runtimeBranch(branch: RuntimeWorkflowDTO["branch"]): RuntimeBranch {
  return { base: branch.base, work: branch.source, target: branch.target };
}

/** One runtime workflow row from the DTO. */
export function runtimeWorkflowRow(workflow: RuntimeWorkflowDTO): RuntimeWorkflowRow {
  const plans = workflow.plans.map(runtimePlanRow);
  return {
    id: workflow.id,
    type: workflow.type,
    status: workflow.status,
    statusTone: workflowStatusTone(workflow.status),
    phase: workflow.phase,
    plansDone: plans.filter((plan) => plan.status === "Done").length,
    plansTotal: plans.length,
    branch: runtimeBranch(workflow.branch),
    plans,
  };
}

/** A runtime read, typed against the engine's paged DTO. */
export type RuntimeRead = {
  data: RuntimeDTO;
  projection: { generation: number | null; checkedAt?: string };
};

/**
 * Build the runtime model.
 *
 * `phase` is the transport's read phase: while it is `loading` the row arm is
 * `loading` and claims neither `empty` nor a graph. The rows are the current
 * execution graph, not projection-derived, so a null `generation` is not the
 * veto it is for the projected lists.
 */
export function runtimeModel(
  read: RuntimeRead,
  options: { phase?: "loading" | "loaded" } = {},
): RuntimeModel {
  const phase = options.phase ?? "loaded";
  const data = read?.data;
  const flows = resolveRead(
    { data, projection: read?.projection },
    {
      phase,
      whenNull: "empty",
      isEmpty: (dto) => dto.items.length === 0 && dto.total === 0,
    },
  );
  const total = data?.total ?? 0;
  const shown = data?.items.length ?? 0;
  return {
    workflows:
      flows.kind === "populated"
        ? { kind: "populated", value: flows.value.items.map(runtimeWorkflowRow) }
        : flows,
    total,
    shown,
    truncated: total > shown,
    terminalUnregistered: data?.terminalUnregistered.length ?? 0,
    terminalAdopted: data?.terminalAdoptions.length ?? 0,
    checkedAt: read?.projection?.checkedAt ?? "",
  };
}
