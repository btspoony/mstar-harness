/**
 * The collaboration observation a dashboard envelope discloses, and the three
 * answers this panel derives from it: an explicitly incomplete observation
 * downgrades the Overview members it answered, fails closed the list reads whose
 * rows require collaboration, and leaves the Issues trend panel absent.
 *
 * The observation is read from the envelope the direct transport returns — never
 * from the UI model's output, which cannot see it.
 *
 * see packages/cli/web/read-envelope.ts
 */

import type { IssueFlow, OverviewDTO, OverviewMember, ReadEnvelope } from '@mstar-harness/engine/application'
import { flowModel, type IssueFlowSeries } from '@mstar-harness/ui'
import type { MstarDashboardViewState } from './use-mstar-dashboard-view.ts'

/** The named gap of an incomplete collaboration observation. */
export type CollaborationGap = {
  readonly completeness: 'partial' | 'unavailable'
  readonly code: string
}

/**
 * The named gap of an EXPLICITLY incomplete collaboration observation, or `null`
 * when the observation is complete or the envelope discloses none. `null` is
 * "not disclosed", never "healthy".
 */
export function collaborationGap(envelope: ReadEnvelope<unknown>): CollaborationGap | null {
  const collaboration = envelope.collaboration
  if (collaboration === null || collaboration === undefined || collaboration.completeness === 'complete') return null
  return { completeness: collaboration.completeness, code: collaboration.code }
}

/**
 * A read whose rows require collaboration must fail closed on an explicit gap:
 * the transport established a complete observation or these rows are not
 * authoritative, so they are never presented as a successful list.
 */
export function requiredCollaborationRefusal(envelope: ReadEnvelope<unknown>): string | null {
  const gap = collaborationGap(envelope)
  return gap === null
    ? null
    : `The collaboration authority answered ${gap.completeness} (${gap.code}), so this read is not authoritative. Reload to read it again.`
}

/** A settled read, as the refusal it is when its observation is incomplete. */
export function refusalState(state: MstarDashboardViewState): MstarDashboardViewState {
  if (state.kind !== 'ok') return state
  const reason = requiredCollaborationRefusal(state.envelope)
  return reason === null ? state : { kind: 'unavailable', reason }
}

/**
 * The Overview payload with every collaboration member downgraded when the
 * observation is incomplete: the projection block describes execution health,
 * and it must not stand in for the authority of the collaboration rows.
 */
export function overviewPayload(envelope: ReadEnvelope<OverviewDTO>): OverviewDTO {
  const gap = collaborationGap(envelope)
  if (gap === null) return envelope.data
  const reason = `The collaboration observation is ${gap.completeness} (${gap.code}); its members are not disclosed.`
  const undisclosed = <T>(member: OverviewMember<T>): OverviewMember<T> =>
    member.state === 'read' ? { state: 'unavailable', reason } : member
  return {
    ...envelope.data,
    projects: undisclosed(envelope.data.projects),
    residuals: undisclosed(envelope.data.residuals),
    milestones: undisclosed(envelope.data.milestones),
    issueFlow: undisclosed(envelope.data.issueFlow),
  }
}

/**
 * The dated-history series to draw, or `null` when this read stands behind no
 * panel: an undisclosed observation, or a history too short to be a trend.
 */
export function issueFlowSeriesOf(state: MstarDashboardViewState): IssueFlowSeries | null {
  if (state.kind !== 'ok') return null
  if (collaborationGap(state.envelope) !== null) return null
  const flow = state.envelope.data as IssueFlow | null
  return flow === null || flow === undefined ? null : flowModel(flow)
}
