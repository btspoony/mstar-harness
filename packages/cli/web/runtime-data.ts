/**
 * The host's half of the Runtime destination.
 *
 * One read, two facts kept apart: the rows this page carries, and the store's unpaged
 * graph size. The page window is the host's, so the request names exactly `limit` and
 * `offset` — the view accepts no other parameter, and a filter or a scope would be a
 * query the engine refuses.
 *
 * The envelope is a display read of the current execution graph: `storeRevision` is
 * `null` by contract, which is why this destination states no store revision in the
 * footer. Nothing here unwraps a row or decides an absence — the shared model does that
 * from the DTO, and the screen chooses the copy.
 */
import type { ReadEnvelope, RuntimeDTO } from "@mstar-harness/engine/application";

import { UNREACHABLE, asEnvelope, refusalMessage } from "./read-envelope";

import { runtimeModel, type Copy, type RuntimeCopy, type RuntimeModel } from "@mstar-harness/ui";

/** Where the execution graph answers. */
export const RUNTIME_PATH = "/api/runtime";

/** How many workflows one page of the graph carries. */
export const RUNTIME_PAGE_SIZE = 20;

/** The path for one page. `limit`/`offset` are the only parameters the view accepts. */
export function runtimePath(offset: number, limit = RUNTIME_PAGE_SIZE): string {
  return `${RUNTIME_PATH}?limit=${limit}&offset=${offset}`;
}

/**
 * Compose the shared screen's copy contract from one dictionary.
 *
 * Same shape as the Workflows list's composition: the dictionary ships the screen's own
 * words, and the three absence arms are the shared families whose heading is this page's
 * title. This lives here because the shared package's own composition is still in a test.
 */
export function runtimeCopy(copy: Copy): RuntimeCopy {
  return {
    ...copy.runtime,
    empty: { ...copy.state.empty, heading: copy.runtime.pageTitle },
    unavailable: { ...copy.state.unavailable, heading: copy.runtime.pageTitle },
    absent: { ...copy.state.absent, heading: copy.runtime.pageTitle },
  };
}

/** What the destination is handed. */
export type RuntimeOutcome =
  | { kind: "loading" }
  | { kind: "ready"; model: RuntimeModel }
  | { kind: "failed"; message: string };

/** One page of the graph. */
export async function readRuntime(
  fetchImpl: typeof fetch,
  offset: number,
  signal?: AbortSignal,
): Promise<{ status: "ready"; envelope: ReadEnvelope<RuntimeDTO> } | { status: "error"; message: string }> {
  try {
    const response = await fetchImpl(runtimePath(offset), {
      headers: { accept: "application/json" },
      ...(signal === undefined ? {} : { signal }),
    });
    const body: unknown = await response.json().catch(() => null);
    // A store without an execution handle refuses the view (`execution.not-active`,
    // `store.not-initialized`); that is a whole-read failure with the store's own
    // reason, never an idle graph.
    if (!response.ok) return { status: "error", message: refusalMessage(body, response.status) };
    const envelope = asEnvelope<RuntimeDTO>(body);
    if (envelope === null) {
      return { status: "error", message: "The runtime read answered with something that is not a read envelope." };
    }
    return { status: "ready", envelope };
  } catch {
    return { status: "error", message: UNREACHABLE };
  }
}

/** The destination outcome for a settled read. */
export function runtimeOutcome(
  result:
    | { status: "loading" }
    | { status: "ready"; envelope: ReadEnvelope<RuntimeDTO> }
    | { status: "error"; message: string },
): RuntimeOutcome {
  switch (result.status) {
    case "loading":
      return { kind: "loading" };
    case "ready":
      return {
        kind: "ready",
        model: runtimeModel({
          data: result.envelope.data,
          // The read's own clock is the only projection fact this page states; the
          // graph's rows are the committed graph, not a projection of it.
          projection: { generation: result.envelope.projection.generation, checkedAt: result.envelope.projection.checkedAt },
        }),
      };
    case "error":
      return { kind: "failed", message: result.message };
  }
}
