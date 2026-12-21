/**
 * The product's shell for this host.
 *
 * `PANEL_DESTINATIONS` is the collaboration destination set, in navigation
 * order: `overview`, `issues`, and `milestones`. Every destination reads its
 * own engine view through `mstar/dashboardView`.
 *
 * `PanelShell` is the pure composition (provider + nav + destination body), so
 * tests can render any destination without a transport; `PanelSeat` owns the
 * transport states and adapter wiring.
 */

import * as React from 'react'
import type { TranslateNS } from '@deepseek-ai/dsh-client-ui-slots'
import type { SessionId } from '@deepseek-ai/dsh-session'
import {
  ASSIGNABLE_ISSUE_LIMIT,
  EmptyState,
  LocaleProvider,
  MS_CONTAINER_CLASS,
  MS_PANE_BODY_CLASS,
  MS_PANE_HEAD_CLASS,
  Nav,
  Notice,
  copyFor,
  createMilestoneDraftStore,
  issueQuery as serializeIssueQuery,
  parseIssueQuery,
  type AssignableIssuesRead,
  type Copy,
  type IssueFlowSeries,
  type IssueQuery,
  type Locale,
  type MilestoneDraftStore,
} from '@mstar-harness/ui'
import css from './panel.module.css'
import type { MilestoneWriteResult, MstarPanelSnapshotClient } from './panel-snapshot-client.ts'
import { useMstarSessionDigest } from './use-mstar-session-digest.ts'
import {
  DetailBody,
  type DetailView,
  IssuesDestination,
  MilestonesDestination,
  OverviewDestination,
} from './destinations.tsx'
import { useMstarDashboardView, type MstarDashboardViewState } from './use-mstar-dashboard-view.ts'
import type { UseSessions } from './use-mstar-workflow-picker.ts'
import { issueFlowSeriesOf, refusalState } from './read-envelope.ts'
import type { PanelDestination } from './panel-store.ts'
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

/** The three collaboration destinations, in navigation order. */
export const PANEL_DESTINATIONS = ['overview', 'issues', 'milestones'] as const

/** The full nav: all three collaboration destinations. */
export const SHELL_DESTINATIONS: readonly PanelDestination[] = PANEL_DESTINATIONS

/** The host's locale id mapped onto the product's two locales. */
export function productLocale(active: string): Locale {
  return /^zh/i.test(active) ? 'zh' : 'en'
}

/** The shared nav's items, derived from the active dictionary. */
export function navItems(copy: Copy): Array<{ id: string; label: string }> {
  return SHELL_DESTINATIONS.map((id) => ({ id, label: copy[id].pageTitle }))
}

/** The pure shell: provider, nav, and the active destination's body. */
export function PanelShell(props: {
  destination: PanelDestination
  locale: Locale
  /** The host's resolved colour scheme (only the scheme is inherited). */
  scheme?: ColorScheme
  /** Accessible name for the nav landmark (the panel's own name). */
  navLabel: string
  onSelect: (destination: string) => void
  /** The active destination's per-view read. */
  body?: MstarDashboardViewState
  /** Issues owns the filter query seat. */
  issueQuery?: IssueQuery
  onIssueQueryChange?: (query: IssueQuery) => void
  issueTrend?: IssueFlowSeries | null
  /** The open detail route, or null for the destination's list. */
  detail?: { view: DetailView; id: string; state: MstarDashboardViewState } | null
  onBack?: () => void
  /** Open one record from its destination's list. */
  onOpen?: (view: DetailView, id: string) => void
  /** The milestone write channel, alive only while Milestones is active. */
  writes?: MilestoneWriteChannel
  assignableIssues?: AssignableIssuesRead
  onRetryAssignable?: () => void
  /** Seat-owned draft store so drafts outlive a refresh unmount. */
  drafts?: MilestoneDraftStore
}): React.ReactElement {
  const copy = copyFor(props.locale)
  return (
    <LocaleProvider locale={props.locale}>
      <div className={css.shell} data-ms-shell="" data-ms-destination={props.destination} data-ms-theme={props.scheme ?? 'light'}>
        <div className={`${css.nav} ${MS_PANE_HEAD_CLASS}`} data-ms-pane-head="">
          <Nav items={navItems(copy)} activeId={props.destination} onSelect={props.onSelect} label={props.navLabel} />
        </div>
        <div className={`${css.scroll} ${MS_CONTAINER_CLASS} ${MS_PANE_BODY_CLASS}`} data-mstar-scroll data-ms-pane-body="">
          {props.detail === null || props.detail === undefined ? (
            <DestinationBody
              destination={props.destination}
              state={props.body ?? { kind: 'waiting' }}
              locale={props.locale}
              issueQuery={props.issueQuery}
              onIssueQueryChange={props.onIssueQueryChange}
              issueTrend={props.issueTrend}
              onOpen={props.onOpen}
              {...(props.writes === undefined ? {} : { writes: props.writes })}
              {...(props.assignableIssues === undefined ? {} : { assignableIssues: props.assignableIssues })}
              {...(props.onRetryAssignable === undefined ? {} : { onRetryAssignable: props.onRetryAssignable })}
              {...(props.drafts === undefined ? {} : { drafts: props.drafts })}
            />
          ) : (
            <DetailBody
              view={props.detail.view}
              state={props.detail.state}
              locale={props.locale}
              onBack={props.onBack ?? (() => {})}
            />
          )}
        </div>
      </div>
    </LocaleProvider>
  )
}

/** One destination's body: its shared screen, or its own read state. */
function DestinationBody(props: {
  destination: PanelDestination
  state: MstarDashboardViewState
  locale: Locale
  issueQuery?: IssueQuery
  onIssueQueryChange?: (query: IssueQuery) => void
  issueTrend?: IssueFlowSeries | null
  onOpen?: (view: DetailView, id: string) => void
  writes?: MilestoneWriteChannel
  assignableIssues?: AssignableIssuesRead
  onRetryAssignable?: () => void
  drafts?: MilestoneDraftStore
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
    case 'milestones':
      return (
        <MilestonesDestination
          {...shared}
          {...(props.writes === undefined ? {} : { writes: props.writes })}
          {...(props.assignableIssues === undefined ? {} : { assignableIssues: props.assignableIssues })}
          {...(props.onRetryAssignable === undefined ? {} : { onRetryAssignable: props.onRetryAssignable })}
          {...(props.drafts === undefined ? {} : { drafts: props.drafts })}
        />
      )
  }
}

/** The "no harness" state: shared absent arm with the host's hint line. */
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

/** State wrapper carrying `data-ms-theme` for early seat arms before `PanelShell`. */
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

const FAILURE_KEYS: Record<string, PanelKey> = {
  'session-absent': 'state.failure.session-absent',
  'session-cwd-absent': 'state.failure.session-cwd-absent',
  'session-inspect-failed': 'state.failure.session-inspect-failed',
  'cwd-mismatch': 'state.failure.cwd-mismatch',
  'malformed-answer': 'state.failure.malformed-answer',
}

/** The dictionary key that explains one reason code (unknown maps to the generic one). */
export function failureKey(reason: string): PanelKey {
  return FAILURE_KEYS[reason] ?? 'state.failure.unknown'
}

/** True for kebab-case endpoint/transport tokens so store messages stay verbatim. */
function isFailureCode(reason: string): boolean {
  return /^[a-z0-9]+(?:-[a-z0-9]+)+$/.test(reason)
}

type AssignableRow = {
  readonly id: string
  readonly title: string
  readonly severity: string
  readonly disposition: string
  readonly milestoneId: string | null
  readonly revision: number
}

const NO_SUBSCRIBE = (): (() => void) => () => {}

/**
 * The assign picker's page walk, as a pure reducer over the reads that answer it.
 *
 * Fail-closed: a refusal at any page ends the walk as `failed` with the store's
 * reason so the picker states the cause and offers retry instead of spinning.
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
  answer:
    | { readonly kind: 'waiting' }
    | { readonly kind: 'loading' }
    | { readonly kind: 'no-harness' }
    | { readonly kind: 'unavailable'; readonly reason: string }
    | { readonly kind: 'ok'; readonly envelope: { readonly data: unknown } },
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
  const pages = [...walk.pages, ...items]
  const done = items.length === 0 || offset + items.length >= (page.total ?? 0)
  return done ? { kind: 'complete', pages } : { kind: 'walking', pages }
}

/** The read target for an open detail record. */
export function detailReadTarget(
  view: DetailView,
  id: string,
): { view: string; id: string } {
  return { view, id }
}

/** The engine view name the active destination reads. */
export function destinationReadView(destination: PanelDestination): string {
  return destination
}

/** The product locale, read from the host's own locale face (uSES-safe). */
function useProductLocale(face: HostLocaleFace | undefined): Locale {
  const read = (): string => (face === undefined ? 'en' : face.getSnapshot().active)
  const active = React.useSyncExternalStore(
    face === undefined ? NO_SUBSCRIBE : (listener) => face.subscribe(listener),
    read,
    read,
  )
  return productLocale(active)
}

const NO_THEME_SUBSCRIBE = (): (() => void) => () => {}

/** The product's colour scheme, read from the host's theme face (uSES-safe). */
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

/** True when a milestone write refusal means the observed store revision moved. */
export function isRevisionConflictCode(code: string): boolean {
  return code === 'milestone.revision-conflict'
}

export type MilestoneWriteChannel = {
  readonly busy: boolean
  readonly refusal: string | null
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
 * Retain one operation id and request payload per logical write until the store
 * answers terminally so ambiguous transport retries replay the original receipt.
 */
export function writeOperationIds<T>(
  makeId: () => string = () => crypto.randomUUID(),
): {
  for(signature: string, request: T): { operationId: string; request: T }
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
 * Execute one milestone write at a time using {@link writeOperationIds} so
 * transport-ambiguous retries keep both id and expected store revision.
 */
export function createMilestoneWrites(seats: {
  client: MstarPanelSnapshotClient
  sessionId: string
  cwd: string
  expectedStoreRevision: number
  reload: () => void
  onState: (state: { busy: boolean; refusal: string | null; keepDraft?: boolean }) => void
  ids: ReturnType<typeof writeOperationIds<{ expectedStoreRevision: number }>>
  onAccepted?: (target: string) => void
}): MilestoneWriteChannel {
  const { client, sessionId, cwd, expectedStoreRevision: revision, reload, onState, ids, onAccepted } = seats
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
      const retained = ids.for(signature, request)
      const result = await call(retained.operationId, retained.request.expectedStoreRevision)
      const ambiguous = !result.ok && result.code === 'transport-error'
      if (!ambiguous) ids.settled()
      busy = false
      refusal = result.ok ? null : result.message
      keepDraft = !result.ok
      onState({ busy, refusal, keepDraft })
      if (!ambiguous && result.ok && draftTarget !== undefined) onAccepted?.(draftTarget)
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
            input: { milestoneId, reason: 'assigned from the milestones page' },
            mutation: { operationId, actor: 'project-manager', expectedRevision: issueRevision, expectedStoreRevision },
          }),
      )
    },
  }
}

/** React wrapper binding {@link createMilestoneWrites} to seat state and id ref. */
function useMilestoneWrites(seats: {
  client: MstarPanelSnapshotClient | undefined
  sessionId: string | null
  cwd: string | null
  expectedStoreRevision: number | null
  reload: () => void
  drafts?: MilestoneDraftStore
}): MilestoneWriteChannel | undefined {
  const { client, sessionId, cwd, expectedStoreRevision, reload, drafts } = seats
  const [state, setState] = React.useState<{ busy: boolean; refusal: string | null; keepDraft?: boolean }>({
    busy: false,
    refusal: null,
  })
  const ids = React.useRef(writeOperationIds<{ expectedStoreRevision: number }>())
  if (
    client === undefined ||
    sessionId === null ||
    cwd === null ||
    !Number.isInteger(expectedStoreRevision)
  ) {
    return undefined
  }
  const channel = createMilestoneWrites({
    client,
    sessionId,
    cwd,
    expectedStoreRevision: expectedStoreRevision as number,
    reload,
    onState: setState,
    ids: ids.current,
    ...(drafts === undefined ? {} : { onAccepted: (target: string) => drafts.clear(target) }),
  })
  return { ...channel, busy: state.busy, refusal: state.refusal, keepDraft: state.keepDraft }
}

/** One seat's props: visibility, destination, transport faces, and host bridges. */
export type PanelSeatProps = {
  visible: boolean
  destination: PanelDestination
  onSelect: (destination: string) => void
  t: TranslateNS<'mstar-panel'>
  sessionId?: SessionId
  useSessions?: UseSessions
  panelSnapshot?: MstarPanelSnapshotClient
  localeFace?: HostLocaleFace
  themeFace?: HostThemeFace
}

export function PanelSeat(props: PanelSeatProps): React.ReactElement | null {
  const { t, visible, destination, onSelect, useSessions, sessionId, panelSnapshot, localeFace, themeFace } = props
  const cwd = sessionCwd(useSessions, sessionId)
  const wireSession = sessionId === undefined ? null : String(sessionId)
  const locale = useProductLocale(localeFace)
  const scheme = useProductScheme(themeFace)

  // Trigger the digest read once per mount so host leaf-signal probing runs without gating any screen.
  useMstarSessionDigest({ client: panelSnapshot, sessionId: wireSession, cwd })

  const [issueQueryState, setIssueQueryState] = React.useState<IssueQuery>(() => parseIssueQuery(''))
  const [milestoneDrafts] = React.useState(() => createMilestoneDraftStore())
  const issueParams = React.useMemo(
    () => Object.fromEntries(new URLSearchParams(serializeIssueQuery(issueQueryState)).entries()),
    [issueQueryState],
  )
  const destinationView = useMstarDashboardView({
    client: panelSnapshot,
    sessionId: wireSession,
    cwd,
    view: destinationReadView(destination),
    ...(destination === 'issues' && Object.keys(issueParams).length > 0 ? { params: issueParams } : {}),
  })
  const destinationRead = destinationView.state
  const issueFlowView = useMstarDashboardView({
    client: panelSnapshot,
    sessionId: wireSession,
    cwd,
    view: destination === 'issues' ? 'issue-flow' : null,
  })
  const [detail, setDetail] = React.useState<{ view: DetailView; id: string } | null>(null)
  React.useEffect(() => { setDetail(null) }, [destination])
  const detailTarget = detail === null ? null : detailReadTarget(detail.view, detail.id)
  const detailView = useMstarDashboardView({
    client: panelSnapshot,
    sessionId: wireSession,
    cwd,
    view: detailTarget === null ? null : detailTarget.view,
    ...(detailTarget === null ? {} : { id: detailTarget.id }),
  })

  const [walk, setWalk] = React.useState<AssignableWalk>(initialAssignableWalk)
  const [walkNonce, setWalkNonce] = React.useState(0)
  const assignableOffset = assignableWalkOffset(walk)
  const assignableView = useMstarDashboardView({
    client: panelSnapshot,
    sessionId: wireSession,
    cwd,
    view: destination === 'milestones' && walk.kind === 'walking' ? 'issues' : null,
    ...(destination === 'milestones'
      ? { params: { disposition: 'open', limit: '200', ...(assignableOffset === 0 ? {} : { offset: String(assignableOffset) }) } }
      : {}),
  })
  React.useEffect(() => {
    setWalk(initialAssignableWalk())
  }, [destination, walkNonce])
  React.useEffect(() => {
    if (destination !== 'milestones') return
    setWalk((current) => assignableWalkStep(current, refusalState(assignableView.state)))
  }, [assignableView.state, destination])
  const restartAssignableWalk = () => {
    setWalkNonce((nonce) => nonce + 1)
    assignableView.reload()
  }

  const expectedStoreRevision =
    destination === 'milestones' && destinationRead.kind === 'ok' && Number.isInteger(destinationRead.envelope.storeRevision)
      ? (destinationRead.envelope.storeRevision as number)
      : null
  const milestoneWrites = useMilestoneWrites({
    client: panelSnapshot,
    sessionId: wireSession,
    cwd,
    expectedStoreRevision,
    reload: () => {
      destinationView.reload()
      restartAssignableWalk()
    },
    drafts: milestoneDrafts,
  })
  const assignableIssues: AssignableIssuesRead | undefined =
    destination !== 'milestones'
      ? undefined
      : walk.kind === 'failed'
        ? { kind: 'failed', reason: walk.reason }
        : walk.kind === 'complete'
          ? walk.pages
              .filter((issue) => issue.disposition === 'open' && issue.milestoneId === null)
              .slice(0, ASSIGNABLE_ISSUE_LIMIT)
              .map((issue) => ({ id: issue.id, title: issue.title, severity: issue.severity, revision: issue.revision }))
          : { kind: 'loading' }

  if (!visible) return null

  if (destinationRead.kind === 'waiting') {
    return (
      <StateFrame scheme={scheme} panel="waiting">
        <div className={css.state}>
          <p data-mstar-empty="waiting">{t('empty.waiting')}</p>
        </div>
      </StateFrame>
    )
  }
  if (destinationRead.kind === 'no-harness') {
    return (
      <StateFrame scheme={scheme} panel="no-harness" reason="no-harness">
        <NoHarness t={t} locale={locale} />
      </StateFrame>
    )
  }
  if (destinationRead.kind === 'unavailable' && isFailureCode(destinationRead.reason)) {
    return (
      <StateFrame scheme={scheme} panel="unavailable" reason={destinationRead.reason}>
        <div className={css.state}>
          <Notice reason={t(failureKey(destinationRead.reason))} lead={t('state.failure.heading')} tone="warning" />
        </div>
      </StateFrame>
    )
  }

  return (
    <PanelShell
      body={destinationRead}
      issueTrend={issueFlowSeriesOf(issueFlowView.state)}
      issueQuery={issueQueryState}
      onIssueQueryChange={setIssueQueryState}
      detail={detail === null ? null : { ...detail, state: detailView.state }}
      onOpen={(view, id) => setDetail({ view, id })}
      onBack={() => setDetail(null)}
      {...(milestoneWrites === undefined ? {} : { writes: milestoneWrites })}
      {...(assignableIssues === undefined ? {} : { assignableIssues })}
      {...(destination === 'milestones' ? { onRetryAssignable: restartAssignableWalk } : {})}
      drafts={milestoneDrafts}
      destination={destination}
      locale={locale}
      scheme={scheme}
      navLabel={t('view.mstar-workflow')}
      onSelect={onSelect}
    />
  )
}
