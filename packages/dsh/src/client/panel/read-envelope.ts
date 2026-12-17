/**
 * The collaboration observation a dashboard envelope discloses, and the three
 * answers this panel derives from it: an explicitly incomplete observation
 * downgrades the Overview members it answered, fails closed the list reads whose
 * rows require collaboration, and leaves the Issues trend panel absent.
 *
 * The observation is read from the envelope the direct transport returns — never
 * from the UI model's output, which cannot see it. The gap helpers are shared
 * with the dashboard through `@mstar-harness/ui`.
 *
 * see packages/ui/src/view-model/collaboration.ts
 */

import type { IssueFlow, OverviewDTO, OverviewMember, ReadEnvelope } from '@mstar-harness/engine/application'
import {
  collaborationGap,
  flowModel,
  requiredCollaborationRefusal,
  type CollaborationGap,
  type IssueFlowSeries,
} from '@mstar-harness/ui'
import type { MstarDashboardViewState } from './use-mstar-dashboard-view.ts'

export { collaborationGap, requiredCollaborationRefusal }
export type { CollaborationGap }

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
