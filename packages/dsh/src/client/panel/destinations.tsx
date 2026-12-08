/**
 * The four product destinations, mounted by this host.
 *
 * Each one is a THIN adapter: the shared screen renders, the host only
 * (1) resolves the screen's own copy object from the shared dictionary, (2) maps
 * the engine `ReadEnvelope` through the shared view-model builder, and (3) passes
 * the one interactive seat the screen owns (`Issues`' filter query). No product
 * markup, no local state beyond what the screen's props need.
 *
 * The per-view read happens in the seat (`panel-shell.tsx`): one
 * `mstar/dashboardView` per ACTIVE view, so mounting a destination costs one
 * request and nothing polls.
 *
 * see packages/cli/web/main.tsx
 */

import * as React from 'react'
import {
  DISPOSITIONS,
  ISSUE_KINDS,
  SEVERITIES,
  Issues,
  Iterations,
  Notice,
  Overview,
  Pager,
  Projects,
  Runtime,
  Workflows,
  copyFor,
  DEFAULT_ITERATION_FILTERS,
  DEFAULT_WORKFLOW_FILTERS,
  type IterationFilters,
  type WorkflowFilters,
  issueListModel,
  iterationListModel,
  overviewModel,
  parseIssueQuery,
  projectListModel,
  runtimeModel,
  workflowListModel,
  type Copy,
  type IssueFlowSeries,
  type IssueQuery,
  type Locale,
} from '@mstar-harness/ui'
import type { IssuePage } from '@mstar-harness/engine/kernel'
import type {
  IterationListDTO,
  OverviewDTO,
  ProjectListDTO,
  ReadEnvelope,
  RuntimeDTO,
  WorkflowListDTO,
} from '@mstar-harness/engine/application'
import type { MstarDashboardViewState } from './use-mstar-dashboard-view.ts'
import {
  collaborationGap,
  issueFlowSeriesOf,
  overviewPayload,
  refusalState,
  type CollaborationGap,
} from './read-envelope.ts'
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

/** The Runtime screen's copy: the dictionary section plus the three absence arms, headed by its own title. */
export function runtimeCopy(copy: Copy) {
  return {
    ...copy.runtime,
    empty: { ...copy.state.empty, heading: copy.runtime.pageTitle },
    unavailable: { ...copy.state.unavailable, heading: copy.runtime.pageTitle },
    absent: { ...copy.state.absent, heading: copy.runtime.pageTitle },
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
  project: [] as string[],
  kind: ISSUE_KINDS,
  severity: SEVERITIES,
}

/**
 * The disclosure for an OPTIONAL catalog gap: what the host says above the
 * execution rows that are still there. One composition for the Workflows list
 * and the record it opens, so a row and its detail cannot disclose differently.
 *
 * see packages/cli/web/workflows-data.ts - `catalogNoticeText` is the CLI host's
 * copy of this sentence.
 */
function catalogGapNotice(gap: CollaborationGap | null, copy: Copy): { lead: string; reason: string } | null {
  if (gap === null) return null
  return { lead: copy.state.unavailable.labelWord, reason: `${copy.state.unavailable.body} (${gap.code})` }
}

/** One destination's props: its read state, the locale and its interactive seat. */
export type DestinationProps = {
  readonly state: MstarDashboardViewState
  readonly locale: Locale
  readonly query?: IssueQuery
  readonly onQueryChange?: (query: IssueQuery) => void
  /** Open one record from the list (the shell owns the open record). */
  readonly onOpen?: (id: string) => void
  /** see packages/dsh/src/client/panel/read-envelope.ts - the series, or null when this read stands behind no panel. */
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
        model={overviewModel(overviewPayload(envelope), { projection: envelope.projection })}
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

export function WorkflowsDestination({ state, locale, onOpen }: DestinationProps): React.ReactElement {
  const copy = copyFor(locale)
  const [filters, setFilters] = React.useState<WorkflowFilters>(DEFAULT_WORKFLOW_FILTERS)
  const screenCopy = {
    ...copy.workflows,
    filters: copy.workflows.filters,
    empty: { ...copy.state.empty, heading: copy.workflows.pageTitle },
    unavailable: { ...copy.state.unavailable, heading: copy.workflows.pageTitle },
    absent: { ...copy.state.absent, heading: copy.workflows.pageTitle },
  }
  if (state.kind !== 'ok') return <ReadState state={state} copy={copy} />
  const data = state.envelope.data
  if (data === null) return <ReadState state={{ kind: 'unavailable', reason: 'no workflow list' }} copy={copy} />
  const notice = catalogGapNotice(collaborationGap(state.envelope), copy)
  return (
    <div data-ms-destination-body="workflows">
      {notice === null ? null : <Notice lead={notice.lead} reason={notice.reason} />}
      <Workflows
        model={workflowListModel({ data: data as WorkflowListDTO, projection: state.envelope.projection, filters })}
        copy={screenCopy}
        filters={filters}
        onFiltersChange={setFilters}
        {...(onOpen === undefined ? {} : { onOpen })}
      />
    </div>
  )
}

export function IterationsDestination({ state, locale, onOpen }: DestinationProps): React.ReactElement {
  const copy = copyFor(locale)
  const [filters, setFilters] = React.useState<IterationFilters>(DEFAULT_ITERATION_FILTERS)
  const refusal = refusalState(state)
  const screenCopy = {
    ...copy.iterations,
    filters: copy.iterations.filters,
    notStarted: copy.workflowDetail.fields.notStarted,
    empty: { ...copy.state.empty, heading: copy.iterations.pageTitle },
    absent: { ...copy.state.absent, heading: copy.iterations.pageTitle },
    unavailable: { ...copy.state.unavailable, heading: copy.iterations.pageTitle },
  }
  if (refusal.kind !== 'ok') return <ReadState state={refusal} copy={copy} />
  const data = refusal.envelope.data
  if (data === null) return <ReadState state={{ kind: 'unavailable', reason: 'no iteration list' }} copy={copy} />
  const list = data as IterationListDTO
  return (
    <div data-ms-destination-body="iterations">
      <>
        <Iterations
          model={iterationListModel({ data: list, projection: refusal.envelope.projection, filters })}
          copy={screenCopy}
          filters={filters}
          onFiltersChange={setFilters}
          {...(onOpen === undefined ? {} : { onOpen })}
        />
        {list.total > list.items.length ? (
          <p className={css.truncated} data-ms-truncated={list.total}>
            {copy.workflows.truncated(list.items.length, list.total)}
          </p>
        ) : null}
      </>
    </div>
  )
}

export function ProjectsDestination({ state, locale, onOpen }: DestinationProps): React.ReactElement {
  const copy = copyFor(locale)
  const refusal = refusalState(state)
  const screenCopy = {
    ...copy.projects,
    empty: { ...copy.state.empty, heading: copy.projects.pageTitle },
    unavailable: { ...copy.state.unavailable, heading: copy.projects.pageTitle },
    absent: { ...copy.state.absent, heading: copy.projects.pageTitle },
  }
  if (refusal.kind !== 'ok') return <ReadState state={refusal} copy={copy} />
  const data = refusal.envelope.data
  if (data === null) return <ReadState state={{ kind: 'unavailable', reason: 'no project list' }} copy={copy} />
  return (
    <div data-ms-destination-body="projects">
      <Projects
        model={projectListModel({ data: data as ProjectListDTO, projection: refusal.envelope.projection })}
        copy={screenCopy}
        {...(onOpen === undefined ? {} : { onOpen })}
      />
    </div>
  )
}

/** The Runtime destination's props: the graph's own page window. */
export type RuntimeDestinationProps = DestinationProps & {
  readonly offset: number
  readonly pageSize: number
  readonly onOffsetChange: (offset: number) => void
}

/**
 * The Runtime destination: the current execution graph, one page at a time.
 *
 * The graph reads the live execution store rather than the projection, so a
 * null `generation` is not a veto here and no collaboration member is involved.
 */
export function RuntimeDestination({ state, locale, offset, pageSize, onOffsetChange, onOpen }: RuntimeDestinationProps): React.ReactElement {
  const copy = copyFor(locale)
  if (state.kind !== 'ok') return <ReadState state={state} copy={copy} />
  const envelope = state.envelope as ReadEnvelope<RuntimeDTO>
  if (envelope.data === null) return <ReadState state={{ kind: 'unavailable', reason: 'no runtime graph' }} copy={copy} />
  const model = runtimeModel({
    data: envelope.data,
    projection: { generation: envelope.projection.generation, checkedAt: envelope.projection.checkedAt },
  })
  return (
    <div data-ms-destination-body="runtime">
      <Runtime
        model={model}
        copy={runtimeCopy(copy)}
        {...(onOpen === undefined ? {} : { onOpenWorkflow: onOpen })}
        pager={
          <Pager
            total={model.total}
            offset={offset}
            pageSize={pageSize}
            onOffsetChange={onOffsetChange}
            previousLabel={copy.common.previous}
            nextLabel={copy.common.next}
            rangeLabel={copy.issues.range}
          />
        }
      />
    </div>
  )
}

/* ------------------------------- detail routes ------------------------------- */

import {
  EmptyState,
  DEFAULT_PROJECT_FEATURE,
  IssueDetail,
  WorkflowDetail,
  IterationDetail,
  ProjectDetail,
  milestonesArm,
  projectIdentity,
  projectIdentityFor,
  issueDetailModel,
  workflowDetailModel,
  iterationDetailModel,
  type AssignableIssuesRead,
  type MilestoneDraftStore,
  type MilestoneWriteSurface,
  type ProjectFeature,
  type ProjectIdentity,
} from '@mstar-harness/ui'
import type { IssueDetail as IssueDetailDTO, MilestoneRead } from '@mstar-harness/engine/kernel'
import type { WorkflowDTO, IterationDTO } from '@mstar-harness/engine/application'

/** The four detail views a destination can open. */
export type DetailView = 'issue-detail' | 'workflow-detail' | 'iteration-detail' | 'project-detail'

export type DetailProps = {
  readonly view: DetailView
  readonly id: string
  readonly state: MstarDashboardViewState
  readonly locale: Locale
  readonly onBack: () => void
  readonly onOpenWorkflow?: (id: string) => void
  /** A project detail's scoped Issues read (`project` enforced on the request). */
  readonly projectIssues?: MstarDashboardViewState
  /** see packages/dsh/src/client/panel/destinations.tsx - `projectIdentityOf` reads the page's identity from these rows. */
  readonly projects?: MstarDashboardViewState
  /**
   * The milestone write channel, alive only while a project page is open. This
   * adapter must carry it: dropping it here made every project page render its
   * read-only shape even when the seat supplied a channel.
   */
  readonly writes?: MilestoneWriteSurface
  /** The project's open unassigned issues, as the assign picker's options. */
  readonly assignableIssues?: AssignableIssuesRead
  readonly onRetryAssignable?: () => void
  readonly drafts?: MilestoneDraftStore
}

/**
 * One detail route. A record read's `null` is ABSENT (the record declares
 * nothing here); a projection with no generation is UNAVAILABLE (the read could
 * not be made) — the shared resolvers own that split, this adapter only passes
 * the envelope through.
 */
export function DetailBody({
  view,
  id,
  state,
  locale,
  onBack,
  onOpenWorkflow,
  projectIssues,
  projects,
  writes,
  assignableIssues,
  onRetryAssignable,
  drafts,
}: DetailProps): React.ReactElement {
  const copy = copyFor(locale)
  if (state.kind !== 'ok') return <ReadState state={state} copy={copy} />
  const envelope = state.envelope
  const data = envelope.data
  switch (view) {
    case 'issue-detail': {
      // see packages/cli/web/issues-data.ts - `readIssueDetail` refuses on a gap: an
      // issue's rows require the collaboration observation, so an incomplete one is
      // a refusal, never a record.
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
    case 'workflow-detail': {
      const model = workflowDetailModel({ data: data as WorkflowDTO | null, projection: envelope.projection })
      // see packages/cli/web/workflows-data.ts (`workflowDetailCatalogNotice`) - the record
      // discloses the same optional catalog gap its list row did, so a join column the
      // observation could not answer never reads as "nothing to link".
      const notice = catalogGapNotice(collaborationGap(envelope), copy)
      return (
        <>
          {notice === null ? null : <Notice lead={notice.lead} reason={notice.reason} />}
          <WorkflowDetail model={model} copy={{ ...copy.workflowDetail, absence: {
            'not-applicable': { ...copy.state['not-applicable'], heading: copy.workflowDetail.documentHeading },
            absent: { ...copy.state.absent, heading: copy.workflowDetail.documentHeading },
            empty: { ...copy.state.empty, heading: copy.workflowDetail.documentHeading },
            unavailable: { ...copy.state.unavailable, heading: copy.workflowDetail.documentHeading },
          } }} onBack={onBack} />
        </>
      )
    }
    case 'iteration-detail': {
      // see packages/cli/web/iterations-data.ts - `readIterationDetail` refuses on a gap,
      // the same gate its list read carries.
      const refusal = refusalState(state)
      if (refusal.kind !== 'ok') return <ReadState state={refusal} copy={copy} />
      const model = iterationDetailModel({ data: refusal.envelope.data as IterationDTO | null, projection: refusal.envelope.projection })
      return (
        <IterationDetail
          model={model}
          copy={{
            ...copy.iterationDetail,
            unavailable: { ...copy.state.unavailable, heading: copy.iterationDetail.documentHeading },
            absent: { ...copy.state.absent, heading: copy.iterationDetail.documentHeading },
          }}
          onBack={onBack}
          {...(onOpenWorkflow === undefined ? {} : { onOpenWorkflow })}
        />
      )
    }
    case 'project-detail': {
      const refusal = refusalState(state)
      if (refusal.kind !== 'ok') return <ReadState state={refusal} copy={copy} />
      return (
        <ProjectDetailDestination
          key={id}
          id={id}
          state={refusal}
          locale={locale}
          onBack={onBack}
          {...(projectIssues === undefined ? {} : { issues: projectIssues })}
          {...(projects === undefined ? {} : { projects })}
          {...(writes === undefined ? {} : { writes })}
          {...(assignableIssues === undefined ? {} : { assignableIssues })}
          {...(onRetryAssignable === undefined ? {} : { onRetryAssignable })}
          {...(drafts === undefined ? {} : { drafts })}
        />
      )
    }
  }
}

/**
 * The project's identity, from the projects list read when it is available.
 * The list's rows are the same facts the Projects destination renders, so the
 * head cannot disagree with the row the reader opened. A list that has not
 * answered (or does not carry the project) falls back to the route's own id —
 * the fallback claims less, not more.
 */
export function projectIdentityOf(
  id: string,
  projects: MstarDashboardViewState | undefined,
): ProjectIdentity {
  if (projects !== undefined && projects.kind === 'ok' && projects.envelope.data !== null) {
    const model = projectListModel({
      data: projects.envelope.data as Parameters<typeof projectListModel>[0]['data'],
      projection: projects.envelope.projection,
    })
    if (model.rows.kind === 'populated') {
      const row = model.rows.value.find((candidate) => candidate.projectId === id)
      if (row !== undefined) return projectIdentity(row)
    }
  }
  return projectIdentityFor(id)
}

/**
 * `project-detail` — the only place the product expresses its hierarchy.
 *
 * The milestone rollup is the page's default body, read from the project-scoped
 * `milestones` view (collaboration data only, so it answers without an execution
 * store); the adapter owns the list-FEATURE state: the fixed feature set, with
 * `Issues` the default (a constant, never "first non-empty"). Its body comes from
 * the project-scoped issue read (`issues?project=<id>`); iterations carry no
 * project relation, so no scoped iteration list exists.
 */
export function ProjectDetailDestination(props: {
  id: string
  state: MstarDashboardViewState
  locale: Locale
  onBack: () => void

  issues?: MstarDashboardViewState
  /** see packages/dsh/src/client/panel/destinations.tsx - `projectIdentityOf` reads the head's identity from these rows. */
  projects?: MstarDashboardViewState
  /**
   * The milestone write channel and the assign picker's options. Carried here
   * explicitly: this adapter sat between the seat and the screen, and any prop it
   * does not declare stops at it.
   */
  writes?: MilestoneWriteSurface
  assignableIssues?: AssignableIssuesRead
  onRetryAssignable?: () => void
  drafts?: MilestoneDraftStore
  /** simplify: a test seam only — production opens on `DEFAULT_PROJECT_FEATURE`, upgrade: when the feature is addressable. */
  initialFeature?: ProjectFeature
}): React.ReactElement {
  const copy = copyFor(props.locale)
  const [feature, setFeature] = React.useState<ProjectFeature>(props.initialFeature ?? DEFAULT_PROJECT_FEATURE)
  if (props.state.kind !== 'ok') return <ReadState state={props.state} copy={copy} />
  const data = props.state.envelope.data
  // see packages/ui/src/view-model/projects.ts - `milestonesArm` owns the arm decision (a
  // degraded member keeps its own state and reason), so both hosts answer a project the same
  // way; the read answers the grouping directly and is wrapped as the member it used to ride.
  const milestones =
    data === null
      ? milestonesArm({ state: 'unavailable', reason: 'no milestone payload' })
      : milestonesArm({ state: 'read', data: data as MilestoneRead })
  const issuesCopyForProject = {
    ...copy.issues,
    pager: { previous: copy.common.previous, next: copy.common.next, range: copy.issues.range },
    anyOption: copy.common.anyOption,
    filteredEmpty: { ...copy.state['empty-filtered'], heading: copy.issues.pageTitle },
    storeEmpty: { ...copy.state.empty, heading: copy.issues.pageTitle },
    absent: { ...copy.state.absent, heading: copy.issues.pageTitle },
    unavailable: { ...copy.state.unavailable, heading: copy.issues.pageTitle },
  }
  const issuesState = refusalState(props.issues ?? ({ kind: 'waiting' } as const))
  // One model for the tab and the head's open-issue count: they are the same read, and
  // its default `open` total is the count the head means.
  const issuesModel =
    issuesState.kind === 'ok' && issuesState.envelope.data !== null
      ? issueListModel({ data: issuesState.envelope.data as IssuePage, projection: issuesState.envelope.projection }, parseIssueQuery(''))
      : null
  return (
    <ProjectDetail
      identity={projectIdentityOf(props.id, props.projects)}
      feature={feature}
      onFeatureChange={(next: ProjectFeature) => setFeature(next)}
      milestones={milestones}
      issues={
        issuesModel !== null
          ? (
            <Issues
              model={issuesModel}
              query={parseIssueQuery('')}
              copy={issuesCopyForProject}
              options={ISSUE_OPTIONS}
              onQueryChange={() => {}}
            />
          )
          : issuesState.kind === 'ok'
            ? (
              <EmptyState
                arm="empty"
                labelWord={copy.state.empty.labelWord}
                heading={copy.issues.pageTitle}
                body={copy.state.empty.body}
              />
            )
            : <ReadState state={issuesState} copy={copy} />
      }
      copy={{
        ...copy.projectDetail,
        absence: {
          empty: { ...copy.state.empty, heading: copy.projectDetail.milestones.milestonesHeading },
          unavailable: { ...copy.state.unavailable, heading: copy.projectDetail.milestones.milestonesHeading },
          'not-applicable': { ...copy.state['not-applicable'], heading: copy.projectDetail.milestones.milestonesHeading },
        },
      }}
      {...(props.writes === undefined ? {} : { writes: props.writes })}
      {...(props.assignableIssues === undefined ? {} : { assignableIssues: props.assignableIssues })}
      {...(props.onRetryAssignable === undefined ? {} : { onRetryAssignable: props.onRetryAssignable })}
      {...(props.drafts === undefined ? {} : { drafts: props.drafts })}
      {...(issuesModel === null ? {} : { issuesCount: issuesModel.total })}
      onBack={props.onBack}
    />
  )
}
