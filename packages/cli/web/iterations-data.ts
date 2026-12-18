/**
 * The host's half of the Iterations pair.
 *
 * Three facts belong to this pair specifically, and the host must not flatten any
 * of them:
 *
 *  - **Two empty states, one attribution input.** The list DTO's `attribution`
 *    member decides which absence an unattributed read lands in: `present` with no
 *    rows means *the catalog has no iterations* (`empty`), `absent` with no rows means
 *    *the read is not attributed to a catalog* (`absent`). The host passes the DTO
 *    through; `iterationListModel` owns the arm.
 *  - **The gate is a position, never a count.** The shared screen marks one of four
 *    reachable steps and names the fifth without ever marking it. The host renders
 *    no violation count and no "step 5 current".
 *  - **A `null` payload with a published generation is `absent`**, while a `null`
 *    payload with no generation is `unavailable` — the same distinction the
 *    Workflows pair pinned, expressed through the same `ABSENT_PROJECTION`.
 *
 * see packages/ui/src/view-model/iterations.ts
 */
import type { IterationDTO, IterationListDTO, ReadEnvelope } from "@mstar-harness/engine/application";

import { UNREACHABLE, asEnvelope, readAllListPages, refusalMessage } from "./read-envelope";
import {
  iterationDetailModel,
  iterationListModel,
  requiredCollaborationRefusal,
  type Copy,
  type IterationDetailCopy,
  type IterationDetailModel,
  type IterationFilters,
  type IterationListModel,
  type IterationsCopy,
  type Resolved,
} from "@mstar-harness/ui";

import { ABSENT_PROJECTION } from "./absent-projection";

/** Where the pair answers. Iterations are repository-scoped, so the list is store-wide. */
export function iterationsPath(offset = 0): string {
  const params = new URLSearchParams({ limit: "200", offset: String(offset) });
  return `/api/iterations?${params.toString()}`;
}

export function iterationDetailPath(id: string): string {
  return `/api/iterations/${encodeURIComponent(id)}`;
}

/**
 * The list screen's copy: the dictionary's own words plus the absence arm and
 * the one label it does not carry, whose heading is the page title.
 */
export function iterationsCopy(copy: Copy): IterationsCopy {
  return {
    ...copy.iterations,
    notStarted: copy.iterationDetail.fields.notStarted,
    empty: { ...copy.state.empty, heading: copy.iterations.pageTitle },
    unavailable: { ...copy.state.unavailable, heading: copy.iterations.pageTitle },
  };
}

/** The detail's copy, with the three absence arms and the breadcrumb's root.
 *
 * An iteration is linked from its own browser and from the Runtime graph, so the crumb
 * names the page the click returns to; the dictionary's default ("Iterations") is what a
 * reader who arrived with no recorded origin sees.
 */
export function iterationDetailCopy(copy: Copy, crumbRoot?: string): IterationDetailCopy {
  const own = copy.iterationDetail;
  return {
    ...own,
    ...(crumbRoot === undefined ? {} : { breadcrumb: { ...own.breadcrumb, root: crumbRoot } }),
    unavailable: { ...copy.state.unavailable, heading: own.compassHeading },
    absent: { ...copy.state.absent, heading: own.compassHeading },
  };
}

/** What the list is handed. */
export type IterationsOutcome =
  | { kind: "loading" }
  | { kind: "ready"; model: IterationListModel }
  | { kind: "failed"; message: string };

/** What the detail is handed. */
export type IterationDetailOutcome =
  | { kind: "loading" }
  | { kind: "ready"; model: Resolved<IterationDetailModel> }
  | { kind: "failed"; message: string };

/** One list read: store-wide, because iterations are repository-scoped. */
export async function readIterations(
  fetchImpl: typeof fetch,
  signal?: AbortSignal,
): Promise<
  { status: "ready"; envelope: ReadEnvelope<IterationListDTO> } | { status: "error"; message: string }
> {
  const result = await readAllListPages<IterationListDTO>(
    fetchImpl,
    (offset) => iterationsPath(offset),
    signal,
  );
  if (result.status !== "ready") return result;
  const gap = requiredCollaborationRefusal(result.envelope);
  return gap === null ? result : { status: "error", message: gap };
}

/** One record read. A `null` payload stays inside its envelope for the model to judge. */
export async function readIterationDetail(
  fetchImpl: typeof fetch,
  id: string,
  signal?: AbortSignal,
): Promise<
  | { status: "ready"; envelope: ReadEnvelope<IterationDTO> }
  | { status: "absent" }
  | { status: "error"; message: string }
> {
  try {
    const response = await fetchImpl(iterationDetailPath(id), {
      headers: { accept: "application/json" },
      ...(signal === undefined ? {} : { signal }),
    });
    const body: unknown = await response.json().catch(() => null);
    if (response.status === 404) return { status: "absent" };
    if (!response.ok) return { status: "error", message: refusalMessage(body, response.status) };
    const envelope = asEnvelope<IterationDTO>(body);
    if (envelope === null) {
      return { status: "error", message: "The iteration read answered with something that is not a read envelope." };
    }
    const gap = requiredCollaborationRefusal(envelope);
    if (gap !== null) return { status: "error", message: gap };
    return { status: "ready", envelope };
  } catch {
    return { status: "error", message: UNREACHABLE };
  }
}

/** The list outcome for a settled read. */
export function iterationsOutcome(
  result:
    | { status: "loading" }
    | { status: "ready"; envelope: ReadEnvelope<IterationListDTO> }
    | { status: "error"; message: string },
  /** The list's filter state; the model applies it, so a change re-derives the rows. */
  filters?: IterationFilters,
): IterationsOutcome {
  switch (result.status) {
    case "loading":
      return { kind: "loading" };
    case "ready":
      return {
        kind: "ready",
        model: iterationListModel({ data: result.envelope.data, projection: result.envelope.projection, filters }),
      };
    case "error":
      return { kind: "failed", message: result.message };
  }
}

/** The detail outcome for a settled read. */
export function iterationDetailOutcome(
  result:
    | { status: "loading" }
    | { status: "ready"; envelope: ReadEnvelope<IterationDTO> }
    | { status: "absent" }
    | { status: "error"; message: string },
): IterationDetailOutcome {
  switch (result.status) {
    case "loading":
      return { kind: "loading" };
    case "absent":
      // The same constant every detail pair uses: a published generation with a
      // null payload is the `absent` arm, not an unreadable one.
      return { kind: "ready", model: iterationDetailModel({ data: null, projection: ABSENT_PROJECTION }) };
    case "ready":
      return {
        kind: "ready",
        model: iterationDetailModel({ data: result.envelope.data, projection: result.envelope.projection }),
      };
    case "error":
      return { kind: "failed", message: result.message };
  }
}
