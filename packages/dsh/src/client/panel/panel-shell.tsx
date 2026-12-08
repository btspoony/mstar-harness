/**
 * The product's shell for this host.
 *
 * `PANEL_DESTINATIONS` is the destination set, in navigation order: four primary
 * destinations with the two list browsers nested under Runtime. Every destination
 * reads its own engine view, so the SESSION DIGEST is the subject of `focus`
 * alone and a digest that has not answered blocks no other destination.
 *
 * `PanelShell` is the pure composition (provider + nav + destination body), so a
 * test can render any destination without a transport; `PanelSeat` owns the
 * transport states and the adapter work.
 *
 * No product markup, styling or copy is declared here: they come from
 * `@mstar-harness/ui`. This module is the adapter, and nothing else.
 *
 * see packages/cli/web/route.ts
 */

import * as React from 'react'
import type { TranslateNS } from '@deepseek-ai/dsh-client-ui-slots'
import type { SessionId } from '@deepseek-ai/dsh-session'
import {
  EmptyState,
  Notice,
  Focus,
  LocaleProvider,
  MS_CONTAINER_CLASS,
  MS_PANE_BODY_CLASS,
  ASSIGNABLE_ISSUE_LIMIT,
  MS_PANE_HEAD_CLASS,
  Nav,
  copyFor,
  focusModel,
  type Copy,
  type FocusCopy,
  type FocusOverviewInput,
  type IssueFlowSeries,
  createMilestoneDraftStore,
  milestoneDraftTargetKey,
  type AssignableIssuesRead,
  type Locale,
  type MilestoneDraftStore,
  type SessionBinding,
} from '@mstar-harness/ui'
import type {
  IterationGateStep,
  IterationListDTO,
  OverviewDTO,
  ReadEnvelope,
  WorkflowDTO,
} from '@mstar-harness/engine/application'
import css from './panel.module.css'
import type { PanelSnapshot } from '../../panel/panel-snapshot.ts'
import type { MilestoneWriteResult } from './panel-snapshot-client.ts'
import type { MstarWorkflowPickerClient } from './workflow-picker-client.ts'
import type { MstarPanelSnapshotClient } from './panel-snapshot-client.ts'
import { issueQuery as serializeIssueQuery, parseIssueQuery, type IssueQuery } from '@mstar-harness/ui'
import { useMstarSessionDigest } from './use-mstar-session-digest.ts'
import {
  DetailBody,
  type DetailView,
  IssuesDestination,
  IterationsDestination,
  OverviewDestination,
  ProjectsDestination,
  RuntimeDestination,
  WorkflowsDestination,
} from './destinations.tsx'
import { useMstarDashboardView, type MstarDashboardViewState } from './use-mstar-dashboard-view.ts'
import { useMstarWorkflowPicker, type UseSessions } from './use-mstar-workflow-picker.ts'
import { issueFlowSeriesOf, overviewPayload, refusalState } from './read-envelope.ts'
import type { PanelDestination, RuntimeBrowser } from './panel-store.ts'
import type { PanelKey } from './locale.ts'
import type { ColorScheme, HostThemeFace } from './theme.ts'

/**
 * The host locale face the product needs, declared structurally (the
 * `LocaleFace` getSnapshot/subscribe pair) so this module never value-imports a
 * host package.
 */
export type HostLocaleFace = {
  getSnapshot(): { readonly active: string }
  subscribe(listener: () => void): () => void
}

/** The four product destinations, in navigation order; `focus` is this host's landing. */
export const PANEL_DESTINATIONS = ['overview', 'issues', 'projects', 'runtime'] as const

/** The full nav: the session landing, then the four destinations. */
export const SHELL_DESTINATIONS: readonly PanelDestination[] = ['focus', ...PANEL_DESTINATIONS]

/** The host's locale id → the product's two locales. */
export function productLocale(active: string): Locale {
  return /^zh/i.test(active) ? 'zh' : 'en'
}

/** The shared nav's items: the session landing first, then the four destinations. */
export function navItems(copy: Copy): Array<{ id: string; label: string }> {
  return SHELL_DESTINATIONS.map((id) => ({ id, label: copy[id].pageTitle }))
}

/**
 * The Runtime destination's own nav: the graph first, then the two list browsers
 * nested under it. A browser is a drilldown of Runtime, never a primary entry.
 */
export function runtimeBrowserItems(copy: Copy): Array<{ id: string; label: string }> {
  return [
    { id: 'graph', label: copy.runtime.pageTitle },
    { id: 'workflows', label: copy.shell.nav.workflows },
    { id: 'iterations', label: copy.shell.nav.iterations },
  ]
}

/** The shared `Focus` screen's copy object: its section plus the four absence arms. */
function focusCopy(copy: Copy): FocusCopy {
  return {
    ...copy.focus,
    // The gate step names live in the iteration detail's block; the focus track prints the
    // same five words.
    gateStepLabels: copy.iterationDetail.gateStepLabels,
    // The two project panels reuse the Overview screen's strings: one fact, one copy.
    residualsHeading: copy.overview.residualsHeading,
    // The Focus-only scope labels live beside those strings; the adapter must carry
    // them or the typed copy contract is unsatisfied (a required mapping, not a
    // product decision).
    residualsScope: copy.overview.residualsScope,
    milestoneProjectUnattributed: copy.overview.milestoneProjectUnattributed,
    milestonesHeading: copy.overview.milestonesHeading,
    milestoneProgress: copy.overview.milestoneProgress,
    milestoneOpenCount: copy.overview.milestoneOpenCount,
    milestoneEffort: copy.overview.milestoneEffort,
    absence: {
      'not-applicable': copy.state['not-applicable'],
      absent: copy.state.absent,
      empty: copy.state.empty,
      unavailable: copy.state.unavailable,
    },
  }
}

/**
 * The session's delivery line from the ENVELOPE's iteration member — the
 * fallback used while the per-view `iterations` read has no answer.
 */
function deliveryOf(
  snapshot: PanelSnapshot,
  workflow: WorkflowMember,
): { iterationId: string; gateStep: IterationGateStep | null } | null | undefined {
  const read = snapshot.iteration
  if (read.state !== 'ok') return undefined
  if (read.data === null) return null
  // Membership, not proximity: an iteration that holds none of the bound
  // workflow's plans is not this session's delivery (IA §3.2 item 4).
  const bound = new Set(workflow.state === 'read' && workflow.data !== null ? workflow.data.plans.map((plan) => plan.planId) : [])
  if (!read.data.plans.some((plan) => bound.has(plan.planId))) return null
  return { iterationId: read.data.iterationId, gateStep: read.data.gateStep }
}

/** The bound workflow as the shared model wants it: a three-state member. */
export type WorkflowMember =
  | { readonly state: 'read'; readonly data: WorkflowDTO | null }
  | { readonly state: 'not-applicable'; readonly reason: string }
  | { readonly state: 'unavailable'; readonly reason: string }

/** Map one per-view read of `workflow-detail` onto the member the model takes. */
export function workflowMemberOf(state: MstarDashboardViewState): {
  readonly member: WorkflowMember
  readonly phase: 'loading' | 'loaded'
} {
  switch (state.kind) {
    case 'ok':
      return { member: { state: 'read', data: state.envelope.data as WorkflowDTO | null }, phase: 'loaded' }
    case 'unavailable':
      return { member: { state: 'unavailable', reason: state.reason }, phase: 'loaded' }
    case 'no-harness':
      return { member: { state: 'not-applicable', reason: 'no harness root resolves for this workspace' }, phase: 'loaded' }
    case 'waiting':
    case 'loading':
      // A pending read has no subject state: the model's `phase` says so, and the
      // screen renders nothing rather than an arm the transport has not reached.
      return { member: { state: 'not-applicable', reason: 'no workflow read yet' }, phase: 'loading' }
  }
}

/**
 * Map one per-view read of `overview` onto the member Focus's three project
 * panels take (the dashboard alignment change, contract C3).
 *
 * The payload goes through the same downgrade the Overview destination applies
 * (see `read-envelope.ts`): one observation must not answer two ways, and Focus
 * and Overview read the same view.
 */
export function overviewMemberOf(state: MstarDashboardViewState): {
  readonly member: FocusOverviewInput
  readonly phase: 'loading' | 'loaded'
} {
  switch (state.kind) {
    case 'ok': {
      // see packages/ui/src/view-model/focus.ts - a null payload carries no member
      // to downgrade: `focusModel` owns that absence.
      const payload = state.envelope.data
      const downgraded = payload === null ? null : overviewPayload(state.envelope as ReadEnvelope<OverviewDTO>)
      return { member: { state: 'read', data: downgraded as never }, phase: 'loaded' }
    }
    case 'unavailable':
      return { member: { state: 'unavailable', reason: state.reason }, phase: 'loaded' }
    case 'no-harness':
      return { member: { state: 'not-applicable', reason: 'no harness root resolves for this workspace' }, phase: 'loaded' }
    case 'waiting':
    case 'loading':
      return { member: { state: 'not-applicable', reason: 'no overview read yet' }, phase: 'loading' }
  }
}

/**
 * The project scope the Focus overview read must carry (Greptile 3): the engine's
 * `readOverview` answers `not-applicable` for milestones and latestIteration with
 * no `project` filter, so the panel resolves one from the catalog project list —
 * the same source the Projects destination renders. `_default` wins when it is
 * registered (it is the store's bucket for unattributed records), else the single
 * project, else the first row. `null` = no project to scope by, and the read stays
 * unscoped rather than inventing an id.
 */
export function focusOverviewProject(data: unknown): string | null {
  const items = (data as { items?: ReadonlyArray<{ project?: { id?: unknown } }> } | null | undefined)?.items
  if (!Array.isArray(items) || items.length === 0) return null
  const ids = items
    .map((item) => item?.project?.id)
    .filter((id): id is string => typeof id === 'string' && id !== '')
  if (ids.includes('_default')) return '_default'
  return ids[0] ?? null
}

/**
 * The delivery line as the per-view `iterations` read proves it.
 *
 * `undefined` = no answer (the digest's iteration member is the only evidence);
 * `null` = the read answered and none of the bound workflow's plans is
 * attributed to an iteration, so the plans are delivered standalone.
 */
export function deliveryFromView(
  state: MstarDashboardViewState,
  planIds: readonly string[],
): { iterationId: string; gateStep: IterationGateStep | null } | null | undefined {
  if (state.kind !== 'ok') return undefined
  const list = state.envelope.data as IterationListDTO | null
  if (list === null) return undefined
  const bound = new Set(planIds)
  for (const item of list.items) {
    if (item.plans.some((plan) => bound.has(plan.planId))) {
      return { iterationId: item.iterationId, gateStep: item.gateStep }
    }
  }
  return null
}

/** The pure shell: provider, nav, and the active destination's body. */
export function PanelShell(props: {
  /**
   * see packages/dsh/src/client/panel/panel-shell.tsx - the digest gate.
   * The session digest. Null while it has not answered (or could not be read):
   * only `focus` is built from it, so every other destination renders without it.
   */
  snapshot: PanelSnapshot | null
  /** The bound workflow as the per-view `workflow-detail` read answered it. */
  workflow: WorkflowMember
  /** A pending workflow read: the board renders no arm for a fact not yet known. */
  phase?: 'loading' | 'loaded'
  /**
   * The session's delivery as the per-view `iterations` read proves it: a value
   * wins, `null` means "the bound plans are delivered standalone", and
   * `undefined` means the envelope's own member is the only evidence.
   */
  delivery?: { iterationId: string; gateStep: IterationGateStep | null } | null
  /** The shared `overview` read behind Focus's three project panels. */
  overview?: FocusOverviewInput
  /** A pending overview read: the project panels render no arm for an unread fact. */
  overviewPhase?: 'loading' | 'loaded'
  destination: PanelDestination
  browser?: RuntimeBrowser | null
  onBrowse?: (browser: RuntimeBrowser | null) => void
  locale: Locale
  /** The host's resolved colour scheme (only the scheme is inherited). */
  scheme?: ColorScheme
  /** Accessible name for the nav landmark (the panel's own name). */
  navLabel: string
  onSelect: (destination: string) => void
  select: ((workflowId: string) => void) | null
  /** see packages/dsh/src/client/panel/use-mstar-dashboard-view.ts - the ACTIVE view's per-view read: one request, issued by the seat. */
  body?: MstarDashboardViewState
  /** Issues owns the only interactive seat a destination has (its filter query). */
  issueQuery?: IssueQuery
  onIssueQueryChange?: (query: IssueQuery) => void
  issueTrend?: IssueFlowSeries | null
  runtimeOffset?: number
  runtimePageSize?: number
  onRuntimeOffsetChange?: (offset: number) => void
  /** The open detail route, or null for the destination's list. */
  detail?: { view: DetailView; id: string; state: MstarDashboardViewState } | null
  onBack?: () => void
  /** Open one record from its destination's list (the shell owns the open record). */
  onOpen?: (view: DetailView, id: string) => void
  /** A project detail's scoped Issues read. */
  projectIssues?: MstarDashboardViewState
  projectsList?: MstarDashboardViewState
  /** The milestone write channel, alive only while a project page is open. */
  writes?: MilestoneWriteChannel
  assignableIssues?: AssignableIssuesRead
  onRetryAssignable?: () => void
  /**
   * see packages/ui/src/screens/ProjectDetail.tsx - the seat-owned draft store. The forms live
   * under the overview read, so a refresh unmounts them, and the drafts must outlive that subtree.
   */
  drafts?: MilestoneDraftStore
}): React.ReactElement {
  const copy = copyFor(props.locale)
  const snapshot = props.snapshot
  const selection: SessionBinding | null = snapshot?.selection ?? null
  const flag = typeof snapshot?.enforcement?.hard === 'boolean'
    ? (snapshot.enforcement.hard ? 'hard' : 'soft')
    : 'unavailable'
  const delivery =
    props.delivery !== undefined ? props.delivery : snapshot === null ? null : deliveryOf(snapshot, props.workflow) ?? null
  const model = focusModel({
    enforcement: flag,
    selection,
    workflow: props.workflow,
    iteration: delivery,
    ...(props.overview === undefined ? {} : { overview: props.overview }),
    ...(props.overviewPhase === undefined ? {} : { overviewPhase: props.overviewPhase }),
    ...(props.phase === undefined ? {} : { phase: props.phase }),
  })
  return (
    <LocaleProvider locale={props.locale}>
      <div className={css.shell} data-ms-shell="" data-ms-destination={props.destination} data-ms-theme={props.scheme ?? 'light'}>
        {/* The pane's head band: the prototype's surface + hairline, shared with
            the dashboard's window header (`base.css`, `.ms-pane-head`). */}
        <div className={`${css.nav} ${MS_PANE_HEAD_CLASS}`} data-ms-pane-head="">
          <Nav items={navItems(copy)} activeId={props.destination} onSelect={props.onSelect} label={props.navLabel} />
        </div>
        {/* The product surface, and the shared frame's anchor: the screens' gutter,
            max width and title scale are keyed on `.ms-container` in the shared
            base layer, which the dashboard supplies and this seat must too — the
            class goes on the PRODUCT scroller, not on the whole shell, so the host's
            own nav band keeps its chrome. */}
        <div className={`${css.scroll} ${MS_CONTAINER_CLASS} ${MS_PANE_BODY_CLASS}`} data-mstar-scroll data-ms-pane-body="">
          {props.destination === 'runtime' ? (
            <RuntimeSubNav
              locale={props.locale}
              browser={props.browser ?? null}
              onSelect={(next) => {
                // see packages/cli/web/route.ts - a Runtime page is a NAVIGATION, so it
                // leaves any open record for the page it names: a record must not trap
                // the two lists or the graph.
                props.onBack?.()
                props.onBrowse?.(next)
              }}
            />
          ) : null}
          {props.detail === null || props.detail === undefined ? null : (
            <DetailBody
              view={props.detail.view}
              id={props.detail.id}
              state={props.detail.state}
              locale={props.locale}
              onBack={props.onBack ?? (() => {})}
              {...(props.projectIssues === undefined ? {} : { projectIssues: props.projectIssues })}
              {...(props.projectsList === undefined ? {} : { projects: props.projectsList })}
              {...(props.writes === undefined ? {} : { writes: props.writes })}
              {...(props.assignableIssues === undefined ? {} : { assignableIssues: props.assignableIssues })}
              {...(props.onRetryAssignable === undefined ? {} : { onRetryAssignable: props.onRetryAssignable })}
              {...(props.drafts === undefined ? {} : { drafts: props.drafts })}
              {...(props.onOpen === undefined ? {} : { onOpenWorkflow: (id: string) => props.onOpen?.('workflow-detail', id) })}
            />
          )}
          {props.detail !== null && props.detail !== undefined ? null : props.destination === 'focus' ? (
            snapshot === null ? (
              <FocusUnread locale={props.locale} />
            ) : (
              <Focus
                model={model}
                copy={focusCopy(copy)}
                {...(props.select === null ? {} : { onPick: props.select })}
              />
            )
          ) : (
            <DestinationBody
              destination={props.destination}
              state={props.body ?? { kind: 'waiting' }}
              locale={props.locale}
              browser={props.browser ?? null}
              issueQuery={props.issueQuery}
              onIssueQueryChange={props.onIssueQueryChange}
              issueTrend={props.issueTrend}
              runtimeOffset={props.runtimeOffset ?? 0}
              runtimePageSize={props.runtimePageSize ?? RUNTIME_PAGE_SIZE}
              onRuntimeOffsetChange={props.onRuntimeOffsetChange}
              onOpen={props.onOpen}
            />
          )}
        </div>
      </div>
    </LocaleProvider>
  )
}

/** How many workflows one page of the Runtime graph carries. */
export const RUNTIME_PAGE_SIZE = 20

/**
 * The session landing when no digest answered. `focus` is the one destination
 * built from the digest, and this arm states the cause instead of claiming a
 * binding the transport never established.
 */
export function FocusUnread({ locale }: { locale: Locale }): React.ReactElement {
  const copy = copyFor(locale)
  return (
    <div className={css.state} data-ms-focus-unread="">
      <EmptyState
        arm="unavailable"
        labelWord={copy.state.unavailable.labelWord}
        heading={copy.focus.pageTitle}
        body={copy.state.unavailable.body}
      />
    </div>
  )
}

/**
 * The Runtime destination's sub-nav: the graph first, then the two list browsers
 * nested under it, so a browser is a drilldown of this destination rather than a
 * primary entry.
 *
 * The SHELL renders it, not the destination body: while a record is open the body
 * is the record, and a nav nested inside it would vanish — leaving the two lists
 * and the graph unreachable without pressing Back.
 *
 * see packages/cli/web/route.ts
 */
function RuntimeSubNav(props: {
  locale: Locale
  browser: RuntimeBrowser | null
  onSelect: (browser: RuntimeBrowser | null) => void
}): React.ReactElement {
  const copy = copyFor(props.locale)
  return (
    <div className={css.nav} data-ms-runtime-nav="">
      <Nav
        items={runtimeBrowserItems(copy)}
        activeId={props.browser ?? 'graph'}
        label={copy.runtime.pageTitle}
        onSelect={(id) => props.onSelect(id === 'graph' ? null : (id as RuntimeBrowser))}
      />
    </div>
  )
}

/**
 * see packages/cli/web/route.ts - the Runtime browsers are the graph's drilldowns.
 *
 * One destination's body: its shared screen, or its own read state.
 */
function DestinationBody(props: {
  destination: Exclude<PanelDestination, 'focus'>
  state: MstarDashboardViewState
  locale: Locale
  browser: RuntimeBrowser | null
  issueQuery?: IssueQuery
  onIssueQueryChange?: (query: IssueQuery) => void
  issueTrend?: IssueFlowSeries | null
  runtimeOffset: number
  runtimePageSize: number
  onRuntimeOffsetChange?: (offset: number) => void
  /** Open one record from its destination's list (the shell owns the open record). */
  onOpen?: (view: DetailView, id: string) => void
}): React.ReactElement {
  const shared = { state: props.state, locale: props.locale }
  const open = props.onOpen
  switch (props.destination) {
    case 'overview':
      return <OverviewDestination {...shared} />
    case 'issues':
      return (
        <IssuesDestination
          {...shared}
          {...(props.issueQuery === undefined ? {} : { query: props.issueQuery })}
          {...(props.onIssueQueryChange === undefined ? {} : { onQueryChange: props.onIssueQueryChange })}
          {...(open === undefined ? {} : { onOpen: (id: string) => open('issue-detail', id) })}
          trend={props.issueTrend ?? null}
        />
      )
    case 'projects':
      return <ProjectsDestination {...shared} {...(open === undefined ? {} : { onOpen: (id: string) => open('project-detail', id) })} />
    case 'runtime':
      return (
        <div data-ms-destination-body="runtime">
          {props.browser === null ? (
            <RuntimeDestination
              {...shared}
              offset={props.runtimeOffset}
              pageSize={props.runtimePageSize}
              onOffsetChange={(offset) => props.onRuntimeOffsetChange?.(offset)}
              {...(open === undefined ? {} : { onOpen: (id: string) => open('workflow-detail', id) })}
            />
          ) : props.browser === 'workflows' ? (
            <WorkflowsDestination {...shared} {...(open === undefined ? {} : { onOpen: (id: string) => open('workflow-detail', id) })} />
          ) : (
            <IterationsDestination {...shared} {...(open === undefined ? {} : { onOpen: (id: string) => open('iteration-detail', id) })} />
          )}
        </div>
      )
  }
}

/**
 * The "no harness" state: the shared ABSENT arm (an explanation, not an error),
 * with the host's own hint as its detail line.
 */
function NoHarness({ t, locale }: { t: TranslateNS<'mstar-panel'>; locale: Locale }): React.ReactElement {
  const copy = copyFor(locale)
  return (
    <div className={css.state}>
      <EmptyState
        arm="absent"
        labelWord={copy.state.absent.labelWord}
        heading={t('state.failure.heading')}
        body={t('empty.no-harness')}
      />
      <p className={css.hint}>{t('empty.no-harness-hint')}</p>
    </div>
  )
}

/**
 * The state frame. EVERY early arm of the seat renders inside it, carrying the
 * host's resolved scheme: the surfaces (`Notice` / `EmptyState`) paint `--ms-*`
 * tokens, and outside a `data-ms-theme` carrier they would paint the light set
 * under a dark host.
 */
function StateFrame(props: {
  scheme: ColorScheme
  panel: string
  reason?: string
  children: React.ReactNode
}): React.ReactElement {
  return (
    <div
      className={css.shell}
      data-ms-theme={props.scheme}
      data-mstar-panel={props.panel}
      {...(props.reason === undefined ? {} : { 'data-mstar-reason': props.reason })}
    >
      {props.children}
    </div>
  )
}

/**
 * The reader-facing sentence for one internal failure reason. The CODE is a
 * diagnostic token, never copy: every reason the endpoint can emit has a
 * human sentence, and a reason this build does not know answers the generic
 * sentence rather than printing the token.
 */
const FAILURE_KEYS: Record<string, PanelKey> = {
  'session-absent': 'state.failure.session-absent',
  'session-cwd-absent': 'state.failure.session-cwd-absent',
  'session-inspect-failed': 'state.failure.session-inspect-failed',
  'cwd-mismatch': 'state.failure.cwd-mismatch',
  'malformed-answer': 'state.failure.malformed-answer',
}

/** The dictionary key that explains one reason code (unknown → the generic one). */
export function failureKey(reason: string): PanelKey {
  return FAILURE_KEYS[reason] ?? 'state.failure.unknown'
}

/** see packages/dsh/src/client/panel/panel-shell.tsx - One issue row as the engine's issue page answers it (the picker's own read). */
type AssignableRow = {
  readonly id: string
  readonly title: string
  readonly severity: string
  readonly disposition: string
  readonly milestoneId: string | null
  readonly revision: number
}

/** Stable no-op subscribe (a seat composed without a locale face). */
const NO_SUBSCRIBE = (): (() => void) => () => {}

/**
 * The assign picker's page walk, as a pure reducer over the reads that answer it.
 *
 * Fail-closed: a refusal at ANY page — the first or a later one — ends the walk as
 * `failed` with the store's reason, so the picker states the cause and offers the
 * retry instead of spinning on `loading`. A short page (or the stated total) ends
 * it as `complete`; anything else keeps walking from the accumulated offset.
 */
export type AssignableWalk =
  | { readonly kind: 'walking'; readonly pages: readonly AssignableRow[] }
  | { readonly kind: 'complete'; readonly pages: readonly AssignableRow[] }
  | { readonly kind: 'failed'; readonly reason: string }

/** A walk that has not asked for its first page yet. */
export function initialAssignableWalk(): AssignableWalk {
  return { kind: 'walking', pages: [] }
}

/** The offset the next page starts at: the rows already accepted. */
export function assignableWalkOffset(walk: AssignableWalk): number {
  return walk.kind === 'failed' ? 0 : walk.pages.length
}

/** Fold one page's answer into the walk. A refusal is terminal at any offset. */
export function assignableWalkStep(
  walk: AssignableWalk,
  answer: { readonly kind: 'waiting' } | { readonly kind: 'loading' } | { readonly kind: 'no-harness' } | { readonly kind: 'unavailable'; readonly reason: string } | { readonly kind: 'ok'; readonly envelope: { readonly data: unknown } },
): AssignableWalk {
  if (walk.kind === 'complete' || walk.kind === 'failed') return walk
  if (answer.kind === 'no-harness') return { kind: 'failed', reason: 'no harness root resolves for this workspace' }
  if (answer.kind === 'unavailable') return { kind: 'failed', reason: answer.reason }
  if (answer.kind !== 'ok') return walk
  const page = answer.envelope.data as { items?: readonly AssignableRow[]; total?: number } | null
  if (page === null || !Array.isArray(page.items)) {
    return { kind: 'failed', reason: 'the assignable issues read did not answer a page' }
  }
  const offset = walk.pages.length
  const items = page.items
  const pages = offset === 0 || walk.pages.length === offset ? [...walk.pages, ...items] : walk.pages
  // see packages/dsh/src/client/panel/panel-shell.tsx - // A short page (or the stated total) ends the walk; anything else asks for the next.
  const done = items.length === 0 || offset + items.length >= (page.total ?? 0)
  return done ? { kind: 'complete', pages } : { kind: 'walking', pages }
}

/**
 * The read target for an open detail. The engine has NO `project-detail` view:
 * a project's page is composed from the views that exist. The project open reads
 * its `milestones` view scoped to the project — collaboration data only, so a
 * checkout with no execution store still renders the milestone body (the
 * `overview` it used before joins projected execution rows and needs one).
 * Every other detail is its own view.
 */
export function detailReadTarget(
  view: DetailView,
  id: string,
): { view: string; params?: Record<string, string>; id?: string } {
  return view === 'project-detail' ? { view: 'milestones', params: { project: id } } : { view, id }
}

/**
 * The view the active destination reads. A Runtime browser reads its own list —
 * the graph is the destination's page when no browser is selected — and `focus`
 * reads nothing of its own (its members come from the `overview` read).
 */
export function destinationReadView(destination: PanelDestination, browser: RuntimeBrowser | null): string | null {
  if (destination === 'focus') return null
  return destination === 'runtime' ? (browser ?? 'runtime') : destination
}

/**
 * The parameters a destination's read carries. Always EXPLICIT: the engine's
 * default page is 50 rows, and a view with no pager would silently drop
 * everything past that. `iterations` asks for the documented ceiling (200) and
 * the adapter discloses any truncation from the DTO's own `total`; `runtime` is
 * paged by offset and states its own page size.
 */
export function destinationReadParams(
  destination: PanelDestination,
  browser: RuntimeBrowser | null,
  runtimeOffset = 0,
): Record<string, string> {
  const view = destinationReadView(destination, browser)
  if (view === 'iterations') return { limit: '200' }
  if (view === 'runtime') return { limit: String(RUNTIME_PAGE_SIZE), offset: String(runtimeOffset) }
  return {}
}

/** The product locale, read from the host's own locale face (uSES-safe). */
function useProductLocale(face: HostLocaleFace | undefined): Locale {
  const read = (): string => (face === undefined ? 'en' : face.getSnapshot().active)
  const active = React.useSyncExternalStore(
    face === undefined ? NO_SUBSCRIBE : (listener) => face.subscribe(listener),
    read,
    // The server render path must answer the SAME value as the client read.
    read,
  )
  return productLocale(active)
}

/** Stable no-op theme subscription (a seat composed without the theme face). */
const NO_THEME_SUBSCRIBE = (): (() => void) => () => {}

/**
 * The product's colour scheme, read from the host's theme face (uSES-safe), so a
 * host theme switch re-renders the wrapper and the shared `[data-ms-theme]`
 * token block flips with it.
 */
function useProductScheme(face: HostThemeFace | undefined): ColorScheme {
  const read = (): ColorScheme => (face === undefined ? 'light' : face.getSnapshot())
  return React.useSyncExternalStore(
    face === undefined ? NO_THEME_SUBSCRIBE : (listener) => face.subscribe(listener),
    read,
    read,
  )
}

/** The session's workspace directory (the host cross-checks it against the session). */
function sessionCwd(useSessions: UseSessions | undefined, sessionId: SessionId | undefined): string | null {
  if (useSessions === undefined || sessionId === undefined) return null
  const cwd = useSessions((s) => s.byId[sessionId]?.cwd ?? null)
  return typeof cwd === 'string' && cwd !== '' ? cwd : null
}

/** see packages/dsh/src/client/panel/panel-shell.tsx - the milestone write channel the seat hands the project page (plan Task 4). The UI owns no optimistic state: a refused write only sets the refusal copy. An ACCEPTED write and a revision-conflict refusal re-issue the overview read (the store moved, so the open read is stale); an input refusal does not — nothing moved, and a refresh would destroy the form mid-edit for no fact. Either way the operator's draft survives in the seat-owned store. */
/**
 * The one refusal class a milestone write can carry that means the OBSERVED STORE MOVED:
 * the engine's own CAS verdict, gated on its code — never the message text. Only this class
 * refreshes the read (the form's next write arms from the read's revision); every other
 * refusal judged the request's CONTENT, nothing moved, and a refresh would only destroy the draft.
 */
export function isRevisionConflictCode(code: string): boolean {
  return code === 'milestone.revision-conflict'
}

export type MilestoneWriteChannel = {
  readonly busy: boolean
  readonly refusal: string | null
  /** see packages/dsh/src/client/panel/panel-shell.tsx - The conflict policy's verdict on the typed draft: accepted clears, conflict keeps. */
  readonly keepDraft: boolean | undefined
  create(input: { name: string; effortSessions: number | null; ordinal: number }): void
  update(
    milestoneId: string,
    patch: { name?: string; effortSessions?: number | null; ordinal?: number; status?: string },
  ): void
  assign(issueId: string, issueRevision: number, milestoneId: string | null): void
  remove(milestoneId: string): void
}

/**
 * The C1 retry policy. One id — and the WHOLE request it was minted for — per
 * LOGICAL write, retained until the store answers terminally: a success (the
 * receipt replays) or a non-transport refusal (the store judged the request, so a
 * retry is a new intent). A transport failure, the deadline abort above all, is
 * AMBIGUOUS: the engine may have committed after the client gave up.
 *
 * Retaining the request and not just the id is the load-bearing part: the engine
 * hashes `expectedStoreRevision` into the operation's request hash, so a retry
 * carrying a NEWLY observed revision answers `store.operation-conflict` instead of
 * replaying — a create would then be duplicated with a new id and ordinal. The
 * ambiguous write therefore keeps its original revision, and the caller does not
 * reload the read while the outcome is unknown.
 */
export function writeOperationIds<T>(
  makeId: () => string = () => crypto.randomUUID(),
): {
  /** The id + request this logical write must carry (kept across an ambiguous retry). */
  for(signature: string, request: T): { operationId: string; request: T }
  /** The store answered terminally: the next write of any kind starts a fresh intent. */
  settled(): void
} {
  let pending: { signature: string; operationId: string; request: T } | null = null
  return {
    for(signature, request) {
      if (pending !== null && pending.signature === signature) return { operationId: pending.operationId, request: pending.request }
      pending = { signature, operationId: makeId(), request }
      return { operationId: pending.operationId, request }
    },
    settled() {
      pending = null
    },
  }
}

/**
 * One write at a time, and the EXECUTED C1 id policy: every write names its
 * logical signature, {@link writeOperationIds} hands back the id for it, and the
 * id is settled only on a terminal answer — success, or a refusal the store
 * itself made. A transport-ambiguous deadline abort keeps the id, so the user's
 * retry replays the engine's recorded receipt instead of writing twice.
 */
export function createMilestoneWrites(seats: {
  client: MstarPanelSnapshotClient
  sessionId: string
  cwd: string
  projectId: string
  expectedStoreRevision: number
  reload: () => void
  /** The channel's busy/refusal mirror — React state in the seat, recorded in a spec. */
  onState: (state: { busy: boolean; refusal: string | null; keepDraft?: boolean }) => void
  /** The id policy; the seat owns one instance for its lifetime. */
  ids: ReturnType<typeof writeOperationIds<{ expectedStoreRevision: number }>>
  draftsProject?: string
  onAccepted?: (target: string) => void
}): MilestoneWriteChannel {
  const { client, sessionId, cwd, projectId, expectedStoreRevision: revision, reload, onState, ids, onAccepted, draftsProject } = seats
  // The factory's own mirror of the busy/refusal state; the hook overrides both
  // members with its React state, but a direct caller (a spec) reads these.
  let busy = false
  let refusal: string | null = null
  let keepDraft: boolean | undefined
  const run = (
    signature: string,
    request: { expectedStoreRevision: number },
    call: (operationId: string, expectedStoreRevision: number) => Promise<MilestoneWriteResult>,
    draftTarget?: string,
  ): void => {
    if (busy) return
    void (async () => {
      busy = true
      refusal = null
      keepDraft = undefined
      onState({ busy: true, refusal: null })
      // The retained request wins: an ambiguous retry must hash the SAME revision
      // the engine may already have committed, or it answers store.operation-conflict.
      const retained = ids.for(signature, request)
      const result = await call(retained.operationId, retained.request.expectedStoreRevision)
      const ambiguous = !result.ok && result.code === 'transport-error'
      // A terminal answer ends the logical write; an ambiguous transport failure
      // keeps the id AND the request so the retry replays the engine's receipt.
      if (!ambiguous) ids.settled()
      busy = false
      refusal = result.ok ? null : result.message
      // see packages/dsh/src/client/panel/panel-shell.tsx - // The host's draft verdict: an accepted write clears the form; a revision
      // conflict KEEPS the typed text even though its refusal message is present.
      keepDraft = !result.ok
      onState({ busy, refusal, keepDraft })
      if (!ambiguous && result.ok && draftTarget !== undefined) onAccepted?.(milestoneDraftTargetKey(draftsProject, draftTarget))
      if (!ambiguous && result.ok) reload()
      if (!ambiguous && !result.ok && isRevisionConflictCode(result.code)) reload()
    })()
  }
  return {
    get busy(): boolean {
      return busy
    },
    get refusal(): string | null {
      return refusal
    },
    get keepDraft(): boolean | undefined {
      return keepDraft
    },
    create(input: { name: string; effortSessions: number | null; ordinal: number }): void {
      run(
        `add:${input.name}:${input.effortSessions ?? ''}:${input.ordinal}`,
        { expectedStoreRevision: revision },
        (operationId, expectedStoreRevision) =>
          client.milestoneAdd({
            sessionId,
            cwd,
            projectId,
            input: { name: input.name, effortSessions: input.effortSessions, ordinal: input.ordinal },
            mutation: { operationId, expectedStoreRevision },
          }),
        'create',
      )
    },
    update(
      milestoneId: string,
      patch: { name?: string; effortSessions?: number | null; ordinal?: number; status?: string },
    ): void {
      run(
        `update:${milestoneId}:${JSON.stringify(patch)}`,
        { expectedStoreRevision: revision },
        (operationId, expectedStoreRevision) =>
          client.milestoneUpdate({
            sessionId,
            cwd,
            projectId,
            milestoneId,
            patch,
            mutation: { operationId, expectedStoreRevision },
          }),
        milestoneId,
      )
    },
    remove(milestoneId: string): void {
      run(
        `remove:${milestoneId}`,
        { expectedStoreRevision: revision },
        (operationId, expectedStoreRevision) =>
          client.milestoneRemove({
            sessionId,
            cwd,
            projectId,
            milestoneId,
            mutation: { operationId, expectedStoreRevision },
          }),
      )
    },
    assign(issueId: string, issueRevision: number, milestoneId: string | null): void {
      run(
        `assign:${issueId}:${milestoneId ?? ''}:${issueRevision}`,
        { expectedStoreRevision: revision },
        (operationId, expectedStoreRevision) =>
          client.milestoneAssign({
            sessionId,
            cwd,
            issueId,
            input: { projectId, milestoneId, reason: 'assigned from the project page' },
            mutation: { operationId, actor: 'project-manager', expectedRevision: issueRevision, expectedStoreRevision },
          }),
      )
    },
  }
}

/**
 * The React seam around the channel factory: one id-policy instance per seat,
 * the busy/refusal mirror as state. All behaviour lives in
 * {@link createMilestoneWrites}, which a spec drives without a renderer.
 */
function useMilestoneWrites(seats: {
  client: MstarPanelSnapshotClient | undefined
  sessionId: string | null
  cwd: string | null
  projectId: string | null
  expectedStoreRevision: number | null
  reload: () => void
  drafts?: MilestoneDraftStore
}): MilestoneWriteChannel | undefined {
  const { client, sessionId, cwd, projectId, expectedStoreRevision, reload, drafts } = seats
  const [state, setState] = React.useState<{ busy: boolean; refusal: string | null; keepDraft?: boolean }>({
    busy: false,
    refusal: null,
  })
  const ids = React.useRef(writeOperationIds<{ expectedStoreRevision: number }>())
  // Number.isInteger, not a null test: a schema-drifted envelope makes the member
  // `undefined`, and a channel armed with no revision would guarantee refusals.
  if (
    client === undefined ||
    sessionId === null ||
    cwd === null ||
    projectId === null ||
    !Number.isInteger(expectedStoreRevision)
  ) {
    return undefined
  }
  const channel = createMilestoneWrites({
    client,
    sessionId,
    cwd,
    projectId,
    expectedStoreRevision: expectedStoreRevision as number,
    reload,
    onState: setState,
    ids: ids.current,
    ...(projectId === null ? {} : { draftsProject: projectId }),
    ...(drafts === undefined ? {} : { onAccepted: (target: string) => drafts.clear(target) }),
  })
  // The factory's own busy flag is per-call-site state; the mirror the screen
  // reads is this component's state, so return the channel with the live mirror.
  return { ...channel, busy: state.busy, refusal: state.refusal, keepDraft: state.keepDraft }
}

/**
 * One seat's body: the digest read, the per-view reads, the adapter and the
 * shell. `visible` is the seat's own gate (a collapsed sidebar column renders
 * nothing).
 */
export type PanelSeatProps = {
  visible: boolean
  destination: PanelDestination
  browser?: RuntimeBrowser | null
  /** Destination selection, owned by the seat's own state. */
  onSelect: (destination: string) => void
  onBrowse?: (browser: RuntimeBrowser | null) => void
  /** The seat's typed translate face. */
  t: TranslateNS<'mstar-panel'>
  sessionId?: SessionId
  useSessions?: UseSessions
  picker?: MstarWorkflowPickerClient
  panelSnapshot?: MstarPanelSnapshotClient
  localeFace?: HostLocaleFace
  themeFace?: HostThemeFace
}

export function PanelSeat(props: PanelSeatProps): React.ReactElement | null {
  const { t, visible, destination, browser = null, onSelect, onBrowse, useSessions, sessionId, picker, panelSnapshot, localeFace, themeFace } = props
  const cwd = sessionCwd(useSessions, sessionId)
  const wireSession = sessionId === undefined ? null : String(sessionId)
  const locale = useProductLocale(localeFace)
  const scheme = useProductScheme(themeFace)
  // The picker's WRITE half only: the selection it shows rides the digest.
  const { pick, select } = useMstarWorkflowPicker({ useSessions, sessionId, picker })

  const digestReader = useMstarSessionDigest({ client: panelSnapshot, sessionId: wireSession, cwd })
  const digest = digestReader.state
  const snapshot = digest.kind === 'ok' ? digest.snapshot : null
  const selection = snapshot?.selection ?? null
  const boundWorkflowId =
    selection !== null && (selection.kind === 'active' || selection.kind === 'terminal') ? selection.workflowId : null

  // The per-view reads: one each, issued only once their subject exists.
  const workflowView = useMstarDashboardView({
    client: panelSnapshot,
    sessionId: wireSession,
    cwd,
    view: snapshot !== null && boundWorkflowId !== null ? 'workflow-detail' : null,
    ...(boundWorkflowId === null ? {} : { id: boundWorkflowId }),
  })
  const { member: workflow, phase } = workflowMemberOf(workflowView.state)
  const planIds = workflow.state === 'read' && workflow.data !== null ? workflow.data.plans.map((plan) => plan.planId) : []
  const iterationsView = useMstarDashboardView({
    client: panelSnapshot,
    sessionId: wireSession,
    cwd,
    view: snapshot !== null && workflow.state === 'read' && workflow.data !== null ? 'iterations' : null,
    params: { limit: '200' },
  })
  // see packages/cli/web/main.tsx - the ACTIVE destination's own read, one per
  // shown view. Focus reads the shared `overview` view once: its project panels
  // are members of that one read, never three calls.
  const [issueQueryState, setIssueQueryState] = React.useState<IssueQuery>(() => parseIssueQuery(''))
  const [milestoneDrafts] = React.useState(() => createMilestoneDraftStore())
  // The screen's query IS the read's filter set: the shared serializer produces
  // the `/api`-style parameters the engine view layer validates.
  const issueParams = React.useMemo(
    () => Object.fromEntries(new URLSearchParams(serializeIssueQuery(issueQueryState)).entries()),
    [issueQueryState],
  )
  // see packages/cli/web/main.tsx - the panel takes the effective query's
  // project and no other filter key: the flow endpoint scopes by `project` alone.
  const trendProject = issueQueryState.filters.project === '' ? null : issueQueryState.filters.project
  const [runtimePage, setRuntimePage] = React.useState<{ key: string; offset: number }>({ key: '', offset: 0 })
  const runtimePageKey = `${destination}\u0000${browser === null ? 'graph' : browser}`
  const runtimeOffset = runtimePage.key === runtimePageKey ? runtimePage.offset : 0
  const destinationParams = React.useMemo(
    () =>
      destinationReadView(destination, browser) === 'issues'
        ? issueParams
        : destinationReadParams(destination, browser, runtimeOffset),
    [destination, browser, issueParams, runtimeOffset],
  )
  const destinationView = useMstarDashboardView({
    client: panelSnapshot,
    sessionId: wireSession,
    cwd,
    view: destinationReadView(destination, browser),
    ...(Object.keys(destinationParams).length === 0 ? {} : { params: destinationParams }),
  })
  const destinationRead = destinationView.state
  const issueFlowView = useMstarDashboardView({
    client: panelSnapshot,
    sessionId: wireSession,
    cwd,
    view: destination === 'issues' ? 'issue-flow' : null,
    ...(trendProject === null ? {} : { params: { project: trendProject } }),
  })
  // Focus's three project panels are members of ONE `overview` read, and that
  // read answers `not-applicable` for milestones/iteration with no `project`
  // filter — so the seat resolves the scope from the catalog project list first.
  const focusProjectsView = useMstarDashboardView({
    client: panelSnapshot,
    sessionId: wireSession,
    cwd,
    view: snapshot !== null && destination === 'focus' ? 'projects' : null,
  })
  const focusProject =
    focusProjectsView.state.kind === 'ok' ? focusOverviewProject(focusProjectsView.state.envelope.data) : null
  const focusOverviewView = useMstarDashboardView({
    client: panelSnapshot,
    sessionId: wireSession,
    cwd,
    view: snapshot !== null && destination === 'focus' ? 'overview' : null,
    ...(focusProject === null ? {} : { params: { project: focusProject } }),
  })
  const focusOverview = overviewMemberOf(focusOverviewView.state)
  // The open record (list → detail), and its own read.
  const [detail, setDetail] = React.useState<{ view: DetailView; id: string } | null>(null)
  React.useEffect(() => { setDetail(null) }, [destination])
  // see packages/dsh/src/client/panel/panel-shell.tsx - // The engine has no `project-detail` view: a project's page is composed from
  // the views that exist — its `overview` (project-scoped, the milestone body's
  // source), plus the scoped `issues` / `iterations` reads below.
  const detailView = useMstarDashboardView({
    client: panelSnapshot,
    sessionId: wireSession,
    cwd,
    view: detail === null ? null : detailReadTarget(detail.view, detail.id).view,
    ...(detail === null ? {} : (() => {
      const target = detailReadTarget(detail.view, detail.id)
      return { ...(target.params === undefined ? {} : { params: target.params }), ...(target.id === undefined ? {} : { id: target.id }) }
    })()),
  })
  const projectIssuesView = useMstarDashboardView({
    client: panelSnapshot,
    sessionId: wireSession,
    cwd,
    view: detail !== null && detail.view === 'project-detail' ? 'issues' : null,
    ...(detail !== null && detail.view === 'project-detail' ? { params: { project: detail.id, limit: '200' } } : {}),
  })
  // see packages/dsh/src/client/panel/panel-shell.tsx - // The assign picker's OWN read: the project's OPEN issues, one page at a time
  // (`disposition=open`, offset-walked by re-keying the read between answers) so
  // the address-bar filters and the first page's 200 rows cannot hide an offer.
  const [walk, setWalk] = React.useState<AssignableWalk>(initialAssignableWalk)
  const [walkNonce, setWalkNonce] = React.useState(0)
  const assignableOffset = assignableWalkOffset(walk)
  const assignableView = useMstarDashboardView({
    client: panelSnapshot,
    sessionId: wireSession,
    cwd,
    // see docs/specs/architecture/overview.md - only a WALKING walk has a next page: a complete
    // walk's offset already equals the rows read, and a failed walk has its own retry control.
    view: detail !== null && detail.view === 'project-detail' && walk.kind === 'walking' ? 'issues' : null,
    ...(detail !== null && detail.view === 'project-detail'
      ? { params: { project: detail.id, disposition: 'open', limit: '200', ...(assignableOffset === 0 ? {} : { offset: String(assignableOffset) }) } }
      : {}),
  })
  // see packages/dsh/src/client/panel/panel-shell.tsx - // A new project, an explicit retry, and the post-write reload all restart the
  // WHOLE walk from page 0 (a re-read of only the current page would leave the
  // earlier pages of another observation behind).
  React.useEffect(() => {
    setWalk(initialAssignableWalk())
  }, [detail, walkNonce])
  React.useEffect(() => {
    if (detail === null || detail.view !== 'project-detail') return
    // see packages/cli/web/issues-data.ts - `readAssignableIssues` refuses on a gap: the
    // picker offers collaboration rows, so an incomplete observation ends the walk as a
    // stated refusal rather than as an offer list.
    setWalk((current) => assignableWalkStep(current, refusalState(assignableView.state)))
  }, [assignableView.state, detail])
  const restartAssignableWalk = () => {
    setWalkNonce((nonce) => nonce + 1)
    assignableView.reload()
    projectIssuesView.reload()
  }

  // see packages/dsh/src/client/panel/panel-shell.tsx - // The milestone write channel (plan Task 4): one write at a time, driven by
  // the overview read's own store revision (contract C2). Only alive while a
  // project page is open.
  const expectedStoreRevision =
    detailView.state.kind === 'ok' && Number.isInteger(detailView.state.envelope.storeRevision)
      ? (detailView.state.envelope.storeRevision as number)
      : null
  const milestoneWrites = useMilestoneWrites({
    client: panelSnapshot,
    sessionId: wireSession,
    cwd,
    projectId: detail !== null && detail.view === 'project-detail' ? detail.id : null,
    expectedStoreRevision,
    reload: () => {
      detailView.reload()
      // see packages/dsh/src/client/panel/panel-shell.tsx - // The accepted write (or conflict re-read) moved the store: the picker's
      // offer must be walked again from page 0, not resumed at the old offset.
      restartAssignableWalk()
    },
    drafts: milestoneDrafts,
  })
  // see packages/dsh/src/client/panel/panel-shell.tsx - // The picker's three arms, never two: a still-walking read (waiting, loading,
  // or a page not yet answered) says loading; a refusal at ANY page is `failed`
  // with the store's reason and the retry that restarts the walk.
  const assignableIssues: AssignableIssuesRead | undefined =
    detail === null || detail.view !== 'project-detail'
      ? undefined
      : walk.kind === 'failed'
        ? { kind: 'failed', reason: walk.reason }
        : walk.kind === 'complete'
          ? walk.pages
              .filter((issue) => issue.disposition === 'open' && issue.milestoneId === null)
              .slice(0, ASSIGNABLE_ISSUE_LIMIT)
              .map((issue) => ({ id: issue.id, title: issue.title, severity: issue.severity, revision: issue.revision }))
          : { kind: 'loading' }

  // (b) The workflow pick is the product's only write: once the commit lands,
  // every read that DEPENDS on the binding re-reads — the digest (selection),
  // the bound workflow, the delivery iteration and the active destination.
  const pickReloadKey = pick.state === 'selected' ? pick.workflowId : null
  React.useEffect(() => {
    if (pickReloadKey === null) return
    digestReader.reload()
    workflowView.reload()
    iterationsView.reload()
    destinationView.reload()
    issueFlowView.reload()
    focusProjectsView.reload()
    focusOverviewView.reload()
    // A new commit is a new key; the first mount is not a commit.
  }, [pickReloadKey])

  // Every hook runs before the early returns (hooks rule).
  if (!visible) return null
  // see packages/cli/web/main.tsx - the digest gates Focus alone: it is the one
  // destination whose subject IS the bound workflow. Overview, Issues, Projects
  // and Runtime read the store directly, so a missing, failed or unbound digest
  // must not take them down with it.
  if (destination === 'focus') {
    if (digest.kind === 'waiting') {
      return (
        <StateFrame scheme={scheme} panel="waiting">
          <div className={css.state}>
            <p data-mstar-empty="waiting">{t('empty.waiting')}</p>
          </div>
        </StateFrame>
      )
    }
    if (digest.kind === 'no-harness') {
      return (
        <StateFrame scheme={scheme} panel="no-harness" reason="no-harness">
          <NoHarness t={t} locale={locale} />
        </StateFrame>
      )
    }
    if (digest.kind === 'unavailable') {
      return (
        <StateFrame scheme={scheme} panel="unavailable" reason={digest.reason}>
          <div className={css.state}>
            <Notice reason={t(failureKey(digest.reason))} lead={t('state.failure.heading')} tone="warning" />
          </div>
        </StateFrame>
      )
    }
    if (snapshot === null) {
      return (
        <StateFrame scheme={scheme} panel="loading">
          <div className={css.state}>
            <p data-mstar-empty="loading">{t('empty.loading')}</p>
          </div>
        </StateFrame>
      )
    }
  }

  const pickLine = pick.state === 'idle'
    ? null
    : (
      <p className={css.pickState} data-mstar-pick={pick.state}>
        {pick.state === 'pending'
          ? t('state.pick.pending')
          : pick.state === 'selected' ? t('state.pick.selected', { workflowId: pick.workflowId }) : t('state.pick.failed', { reason: pick.reason ?? '' })}
      </p>
    )
  return (
    <>
    {pickLine}
    <PanelShell
      snapshot={snapshot}
      workflow={workflow}
      {...(phase === 'loading' ? { phase } : {})}
      delivery={deliveryFromView(iterationsView.state, planIds)}
      overview={focusOverview.member}
      {...(focusOverview.phase === 'loading' ? { overviewPhase: focusOverview.phase } : {})}
      body={destinationRead}
      browser={browser}
      {...(onBrowse === undefined ? {} : { onBrowse })}
      issueTrend={issueFlowSeriesOf(issueFlowView.state)}
      runtimeOffset={runtimeOffset}
      {...(destination === 'runtime' && browser === null
        ? { onRuntimeOffsetChange: (offset: number) => setRuntimePage({ key: runtimePageKey, offset }) }
        : {})}
      issueQuery={issueQueryState}
      onIssueQueryChange={setIssueQueryState}
      detail={detail === null ? null : { ...detail, state: detailView.state }}
      onOpen={(view, id) => setDetail({ view, id })}
      onBack={() => setDetail(null)}
      projectIssues={projectIssuesView.state}
      {...(destination === 'projects' ? { projectsList: destinationView.state } : {})}
      {...(milestoneWrites === undefined ? {} : { writes: milestoneWrites })}
      {...(assignableIssues === undefined ? {} : { assignableIssues })}
      {...(detail !== null && detail.view === 'project-detail' ? { onRetryAssignable: restartAssignableWalk } : {})}
      drafts={milestoneDrafts}
      destination={destination}
      locale={locale}
      scheme={scheme}
      navLabel={t('view.mstar-workflow')}
      onSelect={onSelect}
      select={select}
    />
    </>
  )
}
