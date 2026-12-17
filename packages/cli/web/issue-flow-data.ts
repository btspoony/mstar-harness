/**
 * see packages/ui/src/view-model/collaboration.ts (`collaborationGap`) and
 * packages/ui/src/view-model/overview.ts (`flowModel`) — the two refusals that leave
 * this panel absent: an explicitly incomplete collaboration observation, and a history
 * too short to be a trend.
 */
import type { IssueFlow, ReadEnvelope } from "@mstar-harness/engine/application";

import { UNREACHABLE, asEnvelope, refusalMessage } from "./read-envelope";

import { collaborationGap, flowModel, type IssueFlowSeries } from "@mstar-harness/ui";

/** Where the dated history answers. */
export const ISSUE_FLOW_PATH = "/api/issue-flow";

/** One read of the repository's series. */
export async function readIssueFlow(
  fetchImpl: typeof fetch,
  signal?: AbortSignal,
): Promise<{ status: "ready"; envelope: ReadEnvelope<IssueFlow> } | { status: "error"; message: string }> {
  try {
    const response = await fetchImpl(ISSUE_FLOW_PATH, {
      headers: { accept: "application/json" },
      ...(signal === undefined ? {} : { signal }),
    });
    const body: unknown = await response.json().catch(() => null);
    if (!response.ok) return { status: "error", message: refusalMessage(body, response.status) };
    const envelope = asEnvelope<IssueFlow>(body);
    if (envelope === null) {
      return { status: "error", message: "The issue flow read answered with something that is not a read envelope." };
    }
    return { status: "ready", envelope };
  } catch {
    return { status: "error", message: UNREACHABLE };
  }
}

/**
 * The series to draw, or `null` when there is nothing this read stands behind.
 *
 * The two refusals are different facts and both mean "no panel": an undisclosed
 * observation, and a history too short to be a trend (`flowModel`'s guard).
 */
export function issueFlowSeries(envelope: ReadEnvelope<IssueFlow>): IssueFlowSeries | null {
  if (collaborationGap(envelope) !== null) return null;
  const flow = envelope.data;
  return flow === null || flow === undefined ? null : flowModel(flow);
}
