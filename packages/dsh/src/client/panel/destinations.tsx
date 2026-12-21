/**
 * The three collaboration destinations (`overview`, `issues`, `milestones`)
 * and the `issue-detail` route, mounted by this host.
 *
 * Each destination is a thin adapter: the shared screen renders, and the host
 * resolves the screen's copy object from the shared dictionary, maps the engine
 * `ReadEnvelope` through the shared view-model builder, and passes the
 * interactive seats the screen owns.
 */

import * as React from 'react'
import {
  DISPOSITIONS,
  ISSUE_KINDS,
  SEVERITIES,
  IssueDetail,
  Issues,
  Milestones,
  Notice,
  Overview,
  copyFor,
  issueDetailModel,
  issueListModel,
  milestonesArm,
  overviewModel,
  parseIssueQuery,
  type AssignableIssuesRead,
  type Copy,
  type IssueFlowSeries,
  type IssueQuery,
  type Locale,
  type MilestoneDraftStore,
  type MilestoneWriteSurface,
} from '@mstar-harness/ui'
import type { IssueDetail as IssueDetailDTO, IssuePage, MilestoneRead } from '@mstar-harness/engine/kernel'
import type { OverviewDTO, ReadEnvelope } from '@mstar-harness/engine/application'
import type { MstarDashboardViewState } from './use-mstar-dashboard-view.ts'
import { overviewPayload, refusalState } from './read-envelope.ts'
import css from './panel.module.css'

/** A destination whose read has no answer yet (or failed) says so, never blank. */
function ReadState({ state, copy }: { state: MstarDashboardViewState; copy: Copy }): React.ReactElement | null {
  if (state.kind === 'ok') return null
  if (state.kind === 'no-harness') return <Notice reason={copy.state.absent.body} />
  if (state.kind === 'loading' || state.kind === 'waiting') return <p className={css.destinationState} data-ms-destination-state="loading" />
  return <Notice reason={state.reason} lead={copy.state.unavailable.body} />
}

/** The Overview screen's copy: the dictionary section plus the four absence arms. */
export function overviewCopy(copy: Copy) {
  return {
    ...copy.overview,
    absence: {
      'not-applicable': copy.state['not-applicable'],
      absent: copy.state.absent,
      empty: copy.state.empty,
      unavailable: copy.state.unavailable,
    },
  }
}

/** The Issues screen's trend panel copy: the Overview screen's trend vocabulary and that family's column labels. */
export function issuesTrendCopy(copy: Copy) {
  return {
    heading: copy.overview.trendHeading,
    range: copy.overview.trendRange,
    chartTitle: copy.overview.trendChartTitle,
    captured: copy.overview.trendCaptured,
    retired: copy.overview.trendRetired,
    legend: copy.overview.trendLegend,
    tableSummary: copy.issues.trendTableSummary,
    table: {
      columns: {
        date: copy.overview.flowDate,
        captured: copy.overview.flowCaptured,
        retired: copy.overview.flowRetired,
        open: copy.overview.flowOpen,
        origin: copy.overview.flowOrigin,
      },
    },
  }
}

/** `Issues`' copy object (the screen's own absence families). */
function issuesCopy(copy: Copy) {
  return {
    ...copy.issues,
    pager: { previous: copy.common.previous, next: copy.common.next, range: copy.issues.range },
    anyOption: copy.common.anyOption,
    filteredEmpty: { ...copy.state['empty-filtered'], heading: copy.issues.pageTitle },
    storeEmpty: { ...copy.state.empty, heading: copy.issues.pageTitle },
    absent: { ...copy.state.absent, heading: copy.issues.pageTitle },
    unavailable: { ...copy.state.unavailable, heading: copy.issues.pageTitle },
  }
}

/** The vocabularies the issue filter offers (the engine's closed sets, via the shared UI export). */
const ISSUE_OPTIONS = {
  disposition: DISPOSITIONS,
  kind: ISSUE_KINDS,
  severity: SEVERITIES,
}

/** One destination's props: its read state, the locale and its interactive seat. */
export type DestinationProps = {
  readonly state: MstarDashboardViewState
  readonly locale: Locale
  readonly query?: IssueQuery
  readonly onQueryChange?: (query: IssueQuery) => void
  /** Open one record from the list (the shell owns the open record). */
  readonly onOpen?: (id: string) => void
  /** The series, or null when this read stands behind no panel. */
  readonly trend?: IssueFlowSeries | null
}

export function OverviewDestination({ state, locale }: DestinationProps): React.ReactElement {
  const copy = copyFor(locale)
  if (state.kind !== 'ok') return <ReadState state={state} copy={copy} />
  const envelope = state.envelope as ReadEnvelope<OverviewDTO>
  if (envelope.data === null) return <ReadState state={{ kind: 'unavailable', reason: 'no overview payload' }} copy={copy} />
  return (
    <div data-ms-destination-body="overview">
      <Overview
        model={overviewModel(overviewPayload(envelope), { checkedAt: envelope.projection.checkedAt })}
        copy={overviewCopy(copy)}
        identity={{ packageName: __MSTAR_PACKAGE__, version: __MSTAR_VERSION__ }}
      />
    </div>
  )
}

export function IssuesDestination({ state, locale, query, onQueryChange, onOpen, trend }: DestinationProps): React.ReactElement {
  const copy = copyFor(locale)
  const refusal = refusalState(state)
  const activeQuery = query ?? parseIssueQuery('')
  if (refusal.kind !== 'ok') return <ReadState state={refusal} copy={copy} />
  const data = refusal.envelope.data
  if (data === null) return <ReadState state={{ kind: 'unavailable', reason: 'no issue page' }} copy={copy} />
  return (
    <div data-ms-destination-body="issues">
      <Issues
        model={issueListModel({ data: data as IssuePage, projection: refusal.envelope.projection }, activeQuery)}
        query={activeQuery}
        copy={issuesCopy(copy)}
        options={ISSUE_OPTIONS}
        onQueryChange={(next) => onQueryChange?.(next)}
        {...(onOpen === undefined ? {} : { onOpen })}
        {...(trend === null || trend === undefined ? {} : { trend, trendCopy: issuesTrendCopy(copy) })}
      />
    </div>
  )
}

/** The Milestones destination's props: its read plus the write channel and assign picker. */
export type MilestonesDestinationProps = DestinationProps & {
  readonly writes?: MilestoneWriteSurface
  readonly assignableIssues?: AssignableIssuesRead
  readonly onRetryAssignable?: () => void
  readonly drafts?: MilestoneDraftStore
}

export function MilestonesDestination({
  state,
  locale,
  writes,
  assignableIssues,
  onRetryAssignable,
  drafts,
}: MilestonesDestinationProps): React.ReactElement {
  const copy = copyFor(locale)
  const refusal = refusalState(state)
  if (refusal.kind !== 'ok') return <ReadState state={refusal} copy={copy} />
  const data = refusal.envelope.data
  const milestones =
    data === null
      ? milestonesArm({ state: 'unavailable', reason: 'no milestone payload' })
      : milestonesArm({ state: 'read', data: data as MilestoneRead })
  const screenCopy = {
    ...copy.milestones,
    absence: {
      'not-applicable': { ...copy.state['not-applicable'], heading: copy.milestones.milestonesHeading },
      empty: { ...copy.state.empty, heading: copy.milestones.milestonesHeading },
      unavailable: { ...copy.state.unavailable, heading: copy.milestones.milestonesHeading },
    },
  }
  return (
    <div data-ms-destination-body="milestones">
      <Milestones
        milestones={milestones}
        copy={screenCopy}
        {...(writes === undefined ? {} : { writes })}
        {...(assignableIssues === undefined ? {} : { assignableIssues })}
        {...(onRetryAssignable === undefined ? {} : { onRetryAssignable })}
        {...(drafts === undefined ? {} : { drafts })}
      />
    </div>
  )
}

/* ------------------------------- detail routes ------------------------------- */

/** The single detail view a destination can open. */
export type DetailView = 'issue-detail'

export type DetailProps = {
  readonly view: DetailView
  readonly state: MstarDashboardViewState
  readonly locale: Locale
  readonly onBack: () => void
}

/**
 * One detail route. A record read's `null` is absent; a projection with no
 * generation is unavailable. Incomplete collaboration observations refuse closed.
 */
export function DetailBody({
  state,
  locale,
  onBack,
}: DetailProps): React.ReactElement {
  const copy = copyFor(locale)
  if (state.kind !== 'ok') return <ReadState state={state} copy={copy} />
  const refusal = refusalState(state)
  if (refusal.kind !== 'ok') return <ReadState state={refusal} copy={copy} />
  const issueCopy = {
    ...copy.issueDetail,
    absence: {
      unavailable: { ...copy.state.unavailable, heading: copy.issueDetail.identityHeading },
      absent: { ...copy.state.absent, heading: copy.issueDetail.identityHeading },
    },
  }
  return (
    <IssueDetail
      read={{
        data: refusal.envelope.data === null ? null : issueDetailModel(refusal.envelope.data as IssueDetailDTO),
        projection: refusal.envelope.projection,
      }}
      copy={issueCopy}
      onBack={onBack}
    />
  )
}
