/**
 * The collaboration observation a read envelope discloses, and the refusal a
 * read whose rows require collaboration derives from an incomplete one.
 *
 * Shared by both hosts — the dashboard and the dsh panel — so one observation
 * cannot answer two ways.
 *
 * see packages/ui/src/index.ts
 */
import type { ReadEnvelope } from "@mstar-harness/engine/application";

/** The named gap of an incomplete collaboration observation. */
export type CollaborationGap = {
  readonly completeness: "partial" | "unavailable";
  readonly code: string;
};

/**
 * The named gap of an EXPLICITLY incomplete collaboration observation, or `null`
 * when the observation is complete or the envelope discloses none. `null` is
 * "not disclosed", never "healthy".
 */
export function collaborationGap(envelope: ReadEnvelope<unknown>): CollaborationGap | null {
  const collaboration = envelope.collaboration;
  if (collaboration === null || collaboration === undefined || collaboration.completeness === "complete") return null;
  return { completeness: collaboration.completeness, code: collaboration.code };
}

/**
 * A read whose rows require collaboration must fail closed on an explicit gap:
 * the transport established a complete observation or these rows are not
 * authoritative, so they are never presented as a successful list.
 */
export function requiredCollaborationRefusal(envelope: ReadEnvelope<unknown>): string | null {
  const gap = collaborationGap(envelope);
  return gap === null
    ? null
    : `The collaboration authority answered ${gap.completeness} (${gap.code}), so this read is not authoritative. Reload to read it again.`;
}
