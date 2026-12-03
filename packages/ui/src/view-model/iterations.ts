/**
 * Iterations list + detail transforms.
 *
 * IA §8.2: the list carries id, the compass document title, the EXECUTION
 * lifecycle, the projected execution, gate step, plan `done/total` and the dates;
 * the detail carries the compass summary, the five gate steps with the current one
 * marked, the dates, the linked workflow, the plan table and the compass
 * document's Git identity. The compass milestone-id list and the counters stay
 * out: the Screen has no place for them.
 */
import type {
  IterationDTO,
  IterationGateStep,
  IterationListDTO,
  IterationPlanDTO,
} from "@mstar-harness/engine";

import type { Resolved } from "./state.ts";
import { resolveRead, resolveRecord } from "./state.ts";
import { compassStatusTone, gateStepPosition, gateSteps, planStatusTone, type GateStepId, type GateStepPosition, type Tone } from "./status.ts";
import { formatDate } from "./format.ts";

/** Plan progress across an iteration's plans. */
function planTally(iteration: IterationDTO): { done: number; total: number } {
  const statuses = iteration.plans.map((plan) => plan.execution?.status ?? null);
  return { done: statuses.filter((status) => status === "Done").length, total: statuses.length };
}

/**
 * The iteration's delivery step, as the store proves it (contract §3).
 *
 * It is the engine's own member — plain property access, no shape check. The
 * presentation layer never derives a step: a second derivation would be a second
 * truth, and the spec says the store is the only source.
 */
export function iterationGateStep(iteration: IterationDTO): IterationGateStep | null {
  return iteration.gateStep;
}

/** One iteration list row. */
export type IterationRow = {
  iterationId: string;
  /** The compass document's title, or `null` when discovery found no compass. */
  title: string | null;
  /** The execution lifecycle (plan Task 5): `active` / `completed` / `stopped` / `failed` / `none`. */
  executionLifecycle: string;
  compassStatus: string | null;
  compassTone: Tone;
  /** The execution the projection records for this iteration: `status · phase`, the
   *  prototype's `Projected execution` column. `null` when no workflow is registered. */
  execution: string | null;
  /** The proven step, or `null` when the iteration records no compass. */
  gateStep: IterationGateStep | null;
  /** `step N of 5`, or `null` — never `0 of 5`. */
  gatePosition: { step: number; of: 5 } | null;
  plansDone: number;
  plansTotal: number;
  /**
   * `null` when the iteration has no compass: a record that never started states no start
   * time, and `UNKNOWN_DATE` here would print "Date unknown" beside "no compass".
   */
  startedAt: string | null;
  endedAt: string | null;
};

/** One list row from the DTO. */
export function iterationRow(iteration: IterationDTO): IterationRow {
  const tally = planTally(iteration);
  const step = iterationGateStep(iteration);
  return {
    iterationId: iteration.iterationId,
    title: iteration.document?.title ?? null,
    executionLifecycle: iteration.executionLifecycle,
    compassStatus: iteration.compass?.status ?? null,
    compassTone: compassStatusTone(iteration.compass?.status ?? null),
    execution:
      iteration.workflow === null
        ? null
        : iteration.workflow.phase === null
          ? iteration.workflow.status
          : `${iteration.workflow.status} · ${iteration.workflow.phase}`,
    gateStep: step,
    gatePosition: gateStepPosition(step),
    plansDone: tally.done,
    plansTotal: tally.total,
    startedAt:
      iteration.compass?.startedAt == null ? null : formatDate(iteration.compass.startedAt),
    endedAt: iteration.compass?.endedAt ?? null,
  };
}

/**
 * The list state.
 *
 * A discovered list does not empty when the projection is unavailable — it only
 * loses its execution overlay — so the rows resolve as one read instead of
 * promoting the whole list to `unavailable`.
 */
/** The filters the iteration list offers, mirroring the prototype's row. */
export type IterationFilters = { lifecycle: string; q: string };

export const DEFAULT_ITERATION_FILTERS: IterationFilters = { lifecycle: "", q: "" };

export type IterationListModel = {
  rows: Resolved<readonly IterationRow[]>;
  total: number;
  /** The lifecycle values the current rows carry, for the select. */
  lifecycles: readonly string[];
  /** How many rows the filters leave. */
  filtered: number;
  /**
   * Iterations whose EXECUTION lifecycle is `active`, before the filters narrow them:
   * the head's count states the store, not the current filter result. The list's
   * lifecycle column and filter read the execution lifecycle (plan Task 5).
   */
  active: number;
};

export function iterationListModel(read: {
  data: IterationListDTO;
  projection: { generation: number | null };
  filters?: IterationFilters;
}): IterationListModel {
  const resolved = resolveRead(read, {
    whenNull: "empty",
    isEmpty: (list) => list.items.length === 0,
    whenEmpty: "empty",
    // Iteration rows and their compass come from the execution projection.
    requiresProjection: true,
  });
  const mapped = resolved.kind === "populated" ? resolved.value.items.map(iterationRow) : [];
  const filters = read.filters ?? DEFAULT_ITERATION_FILTERS;
  const q = filters.q.trim().toLowerCase();
  const kept = mapped.filter(
    (row) =>
      (filters.lifecycle === "" || row.executionLifecycle === filters.lifecycle) &&
      (q === "" || row.iterationId.toLowerCase().includes(q) || (row.title ?? "").toLowerCase().includes(q)),
  );
  const rows: Resolved<readonly IterationRow[]> =
    resolved.kind === "populated" ? { kind: "populated", value: kept } : resolved;
  return {
    rows,
    total: read.data.total,
    lifecycles: [...new Set(mapped.map((row) => row.executionLifecycle))].sort(),
    filtered: kept.length,
    active: mapped.filter((row) => row.executionLifecycle === "active").length,
  };
}

/** One plan row of an iteration detail's plan table. */
export type IterationPlanRow = {
  planId: string;
  title: string | null;
  status: string | null;
  statusTone: Tone;
  progress: string | null;
  phase: string | null;
  doneAt: string | null;
};

/** One plan row; a plan with no execution row is `not started`, not an error. */
export function iterationPlanRow(plan: IterationPlanDTO): IterationPlanRow {
  return {
    planId: plan.planId,
    title: plan.document?.title ?? null,
    status: plan.execution?.status ?? null,
    statusTone: planStatusTone(plan.execution?.status ?? ""),
    progress: plan.execution?.progress ?? null,
    phase: plan.execution?.phase ?? null,
    doneAt: plan.execution?.doneAt ?? null,
  };
}

/** The compass document's Git identity as the detail discloses it. */
export type IterationDocument = {
  title: string;
  /** Repository-relative path, absolute when no Git repository owns the root. */
  path: string;
  /** HEAD the bytes belong to, or `null` while dirty/untracked. */
  commit: string | null;
  sha256: string;
  documentKind: string;
};

export type IterationDetailModel = {
  iterationId: string;
  /** The compass document Git discovery found, or `null` when it found none. */
  document: IterationDocument | null;
  title: string | null;
  /** The execution lifecycle (plan Task 5). */
  executionLifecycle: string;
  compassStatus: string | null;
  compassTone: Tone;
  /** The compass's one-line summary, or `null` when it records none. */
  summary: string | null;
  /** The compass's own milestones — the prototype's `mini-table` in the Compass panel. */
  compassMilestones: ReadonlyArray<{ milestone: string; target: string; status: string }>;
  steps: Array<{ step: number; id: GateStepId; position: GateStepPosition }>;
  gateStep: IterationGateStep | null;
  /** `step N of 5`, or `null` — never `0 of 5` (contract §3). */
  gatePosition: { step: number; of: 5 } | null;
  startedAt: string;
  endedAt: string | null;
  /** The linked workflow's id, or `null` when the iteration has no execution row. */
  workflowId: string | null;
  /** The registered workflow's own state, for the prototype's four execution rows. */
  workflowStatus: string | null;
  workflowPhase: string | null;
  /**
   * Whether the store still counts this as a registration — the execution head's
   * chip. A workflow the registry no longer counts must not claim it.
   */
  activeRegistration: boolean;
  plans: readonly IterationPlanRow[];
};

/**
 * The detail's arms. An iteration with no compass row is `absent` — it declares
 * no delivery position — and that is a different page from an iteration whose
 * record could not be read at all.
 */
export function iterationDetailModel(read: {
  data: IterationDTO | null;
  projection: { generation: number | null };
}): Resolved<IterationDetailModel> {
  const arm = resolveRecord(read, {
    unavailableReason: "the execution projection for this iteration could not be read",
    requiresProjection: true,
  });
  if (arm.kind !== "populated") return arm;
  const iteration = arm.value;
  const step = iterationGateStep(iteration);
  return {
    kind: "populated",
    value: {
      iterationId: iteration.iterationId,
      document:
        iteration.document === null
          ? null
          : {
              title: iteration.document.title,
              path: iteration.document.path,
              commit: iteration.document.commit,
              sha256: iteration.document.sha256,
              documentKind: iteration.document.documentKind,
            },
      title: iteration.document?.title ?? null,
      executionLifecycle: iteration.executionLifecycle,
      compassStatus: iteration.compass?.status ?? null,
      compassTone: compassStatusTone(iteration.compass?.status ?? null),
      summary: iteration.compass?.summary ?? null,
      compassMilestones: (iteration.compass?.milestones ?? []).map((milestone) => ({
        milestone: milestone.milestone,
        target: milestone.target ?? "—",
        status: milestone.status ?? "—",
      })),
      steps: gateSteps(step),
      gateStep: step,
      gatePosition: gateStepPosition(step),
      startedAt: formatDate(iteration.compass?.startedAt ?? null),
      endedAt: iteration.compass?.endedAt ?? null,
      workflowId: iteration.workflow?.id ?? null,
      workflowStatus: iteration.workflow?.status ?? null,
      workflowPhase: iteration.workflow?.phase ?? null,
      activeRegistration: iteration.workflow?.activeRegistration ?? false,
      plans: iteration.plans.map(iterationPlanRow),
    },
  };
}
