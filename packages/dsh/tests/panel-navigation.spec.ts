/**
 * Sidebar product shell — navigation, the Focus landing view and the fact-set
 * boundary (plan dsh-panel-unification Task 2).
 *
 * This suite replaces the retired panel's section-routing assertions: the panel
 * no longer owns tabs, pages, a digest, a meta dock or a freshness footer, and
 * the event log is deleted rather than hidden. What it must prove now:
 *
 * 1. `Focus` is the LANDING view and renders the IA §3.2 facts in order;
 * 2. the four product destinations are reachable from the shared nav, with the two
 *    list browsers nested under Runtime (see `packages/cli/web/route.ts`);
 * 3. no event-log section and no meta dock/freshness/digest survives anywhere
 *    in the shell;
 * 4. `Focus` renders none of the project-scoped set (no residuals, no
 *    milestones, no knowledge rollup) and an unbound session renders the PICKER
 *    instead of fabricated content.
 *
 * Assertions target the shared layer's data anchors (`data-ms-*`), never
 * localized copy, except where the case is exactly the locale bridge.
 */

import { describe, expect, it } from 'bun:test'
import { Context } from '@deepseek-ai/cordis'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import type { LocaleRuntime } from '@deepseek-ai/dsh-client-locale/client'
import { en as uiEn, zh as uiZh } from '@mstar-harness/ui'

// `destinations.tsx` reads these two build-time defines for the Overview's footer identity.
// `bun test` does not run the bundler that replaces them, so a suite that renders the
// overview throws `ReferenceError` without this line.
Object.assign(globalThis, { __MSTAR_PACKAGE__: 'mstar-harness-dsh', __MSTAR_VERSION__: '0.0.0-test' })
import { clientExports } from './client-bundles.ts'
import { bindUseSessions, gatewayOk, SESSION, settleRender, stubGateway, visibleTabKit } from './gateway-stub.ts'
import { en, NS, zh } from '../src/client/panel/locale.ts'
import { MstarPanelSnapshotClient } from '../src/client/panel/panel-snapshot-client.ts'
import { PanelView } from '../src/client/panel/PanelView.tsx'
import {
  assignableWalkStep,
  initialAssignableWalk,
  PANEL_DESTINATIONS,
  PanelShell,
  productLocale,
} from '../src/client/panel/panel-shell.tsx'
import { refusalState, requiredCollaborationRefusal } from '../src/client/panel/read-envelope.ts'
import type { PanelSnapshot } from '../src/panel/panel-snapshot.ts'

type LocaleClientExports = typeof import('@deepseek-ai/dsh-client-locale/client')
const { LocaleRuntime: LocaleRuntimeCtor } = clientExports('@deepseek-ai/dsh-client-locale') as unknown as
  Pick<LocaleClientExports, 'LocaleRuntime'>

/* ------------------------------- fixtures ------------------------------- */

type Member = { state: 'ok'; data: unknown } | { state: 'not-applicable' | 'unavailable'; reason: string }

const ok = (data: unknown): Member => ({ state: 'ok', data })

/** The workflow member the shell takes: the per-view read's three-state answer. */
type RenderWorkflowMember =
  | { readonly state: 'read'; readonly data: unknown }
  | { readonly state: 'not-applicable'; readonly reason: string }
  | { readonly state: 'unavailable'; readonly reason: string }

const WORKFLOW = {
  id: 'wf-focus',
  type: 'plan',
  status: 'running',
  phase: 'phase-2-execute',
  branch: { base: 'main', source: 'feature/focus', target: 'main' },
  plans: [
    { planId: 'p-done', status: 'Done', progress: 'shipped' },
    { planId: 'p-run', status: 'InProgress', progress: 'recording the shell' },
    { planId: 'p-blocked', status: 'Blocked', progress: 'waiting on the host contract' },
    { planId: 'p-quiet', status: 'Todo', progress: null },
  ],
}

/** A snapshot whose bound workflow is `wf-focus` and whose iteration holds one of its plans. */
/** The session digest the seat reads (Task 4: enforcement / knowledge / selection + the delivery fallback). */
function snapshot(over: { selection?: unknown; iteration?: Member; enforcement?: unknown } = {}): PanelSnapshot {
  return {
    enforcement: over.enforcement ?? { hard: true, source: 'compass' },
    knowledge: { docCount: 41, categories: [] },
    selection: over.selection === undefined
      ? { kind: 'active', workflowId: 'wf-focus', dir: 'workflows/wf-focus' }
      : over.selection,
    iteration: over.iteration ?? ok({ iterationId: 'iter-shell', gateStep: 2, plans: [{ planId: 'p-run' }] }),
  } as unknown as PanelSnapshot
}

/**
 * Render the pure shell for one destination. `workflow` is the per-view
 * `workflow-detail` member the seat hands down (Task 4).
 */
function shell(
  snap: PanelSnapshot = snapshot(),
  destination: (typeof PANEL_DESTINATIONS)[number] | 'focus' = 'focus',
  locale: 'en' | 'zh' = 'en',
  workflow: RenderWorkflowMember = { state: 'read', data: WORKFLOW },
): string {
  return renderToStaticMarkup(
    createElement(PanelShell, {
      snapshot: snap,
      workflow: workflow as never,
      destination,
      locale,
      navLabel: 'Morning Star Workflow',
      onSelect: () => {},
      select: null,
    }),
  )
}

type ReadId = (typeof PANEL_DESTINATIONS)[number] | 'workflows' | 'iterations'
/** The per-view payload of one destination (the smallest shape its screen reads). */
function destinationRead(id: ReadId): unknown {
  const envelope = (data: unknown) => ({
    kind: 'ok',
    envelope: {
      data,
      projection: { generation: 1, freshness: 'current', builtAt: null, checkedAt: '', diagnostics: [] },
    },
  })
  switch (id) {
    case 'overview':
      return envelope({
        projectId: null,
        projects: { state: 'read', data: { items: [], total: 0 } },
        residuals: { state: 'read', data: { open: 0, bySeverity: { critical: 0, high: 0, medium: 0, low: 0, nit: 0 } } },
        milestones: { state: 'not-applicable', reason: 'no project' },
        issueFlow: { state: 'read', data: { buckets: [], unknownCaptureDates: 0, unknownClosureDates: 0, currentOpen: 0, incompleteHistory: false } },
      })
    case 'issues':
      return envelope({ items: [], total: 0, storeRevision: 1 })
    case 'workflows':
      return envelope({ items: [], total: 0 })
    case 'iterations':
      return envelope({ items: [], total: 0, attribution: 'absent' })
    case 'projects':
      return envelope({ items: [], total: 0 })
    case 'runtime':
      return envelope({ items: [], total: 0, terminalUnregistered: [], terminalAdoptions: [] })
  }
}

function shellWith(snap: PanelSnapshot, id: ReadId): string {
  return renderToStaticMarkup(
    createElement(PanelShell, {
      snapshot: snap,
      workflow: { state: 'read', data: WORKFLOW } as never,
      destination: id,
      locale: 'en',
      navLabel: 'Morning Star Workflow',
      onSelect: () => {},
      select: null,
      body: destinationRead(id) as never,
    } as never),
  )
}

function shellBrowsing(snap: PanelSnapshot, browser: 'workflows' | 'iterations'): string {
  return renderToStaticMarkup(
    createElement(PanelShell, {
      snapshot: snap,
      workflow: { state: 'read', data: WORKFLOW } as never,
      destination: 'runtime',
      browser,
      locale: 'en',
      navLabel: 'Morning Star Workflow',
      onSelect: () => {},
      select: null,
      body: destinationRead(browser) as never,
    } as never),
  )
}

/** The nav item the markup marks `aria-current="page"` (attribute order is React's). */
function currentItem(markup: string): string | null {
  for (const tag of markup.match(/<button[^>]*>/g) ?? []) {
    if (tag.includes('aria-current="page"')) return tag.match(/data-ms-nav-item="([a-z]+)"/)?.[1] ?? null
  }
  return null
}

/** see packages/dsh/src/client/panel/panel-shell.tsx - one element of a tree built by CALLING a component function (no rendering, no hooks). */
type BuiltElement = { readonly type: unknown; readonly props: Record<string, unknown> }

/**
 * Every element of such a tree, depth-first.
 *
 * `PanelShell` takes no hooks, so calling it builds the composition without a
 * renderer and hands back the exact props it passes down - the only way a
 * server-rendered suite can reach a click handler (`renderToStaticMarkup`
 * serializes handlers away). see packages/dsh/src/client/panel/panel-shell.tsx
 */
function builtElements(node: unknown, found: BuiltElement[] = []): BuiltElement[] {
  if (Array.isArray(node)) {
    for (const child of node) builtElements(child, found)
    return found
  }
  if (node === null || typeof node !== 'object') return found
  const element = node as { type?: unknown; props?: Record<string, unknown> }
  if (element.props === undefined) return found
  found.push({ type: element.type, props: element.props })
  builtElements(element.props.children, found)
  return found
}

/** A locale runtime bound to the panel's namespace, as the host composition does. */
function localeRuntime(active = 'en'): LocaleRuntime {
  const locale = new LocaleRuntimeCtor(new Context())
  locale.register(NS, { zh, en })
  locale.setLocale(active)
  return locale
}

/* ------------------------------ 1. landing ------------------------------ */


/**
 * Settle the seat's chained reads: the digest lands, then the per-view reads it
 * enables (`workflow-detail`, `iterations`), each one render later.
 */
async function settledSeat(render: () => string): Promise<string> {
  let markup = ''
  for (let pass = 0; pass < 4; pass += 1) {
    markup = await settleRender(render)
  }
  return markup
}

describe('sidebar shell — Focus is the landing view', () => {
  const markup = shell()

  it('renders the Focus screen as the shell body', () => {
    expect(markup).toContain('data-ms-screen="focus"')
    // One screen only: the shell hosts no destination side by side.
    expect(markup.match(/data-ms-screen=/g)).toHaveLength(1)
  })

  it('renders the five §3.2 facts in order', () => {
    // 1. the binding line, bound to this session's workflow
    expect(markup).toContain('data-ms-binding="bound"')
    // 2. + 3. the workflow identity and its plan board, per status group
    expect(markup).toContain('data-ms-workflow=""')
    expect(markup).toContain('data-ms-branch-chain=""')
    expect(markup).toContain('data-ms-group="InProgress"')
    expect(markup.indexOf('data-ms-binding')).toBeLessThan(markup.indexOf('data-ms-workflow'))
    // 3. the recorded progress of a moving plan, the blocked reason, and the
    //    absent line for a plan that records neither
    expect(markup).toContain('data-ms-progress-note=""')
    expect(markup).toContain('data-ms-blocked-reason=""')
    expect(markup).toContain('data-ms-progress-absent=""')
    // 4. the delivery line of the iteration that holds one of its plans
    expect(markup).toContain('data-ms-delivery="iteration"')
    // 5. the enforcement flag, last
    expect(markup).toContain('data-ms-enforcement="hard"')
    expect(markup.indexOf('data-ms-delivery')).toBeLessThan(markup.indexOf('data-ms-enforcement'))
  })

  it('renders NO project-scoped set and no knowledge rollup', () => {
    // The residuals panel, milestones and the trend live one destination away.
    expect(markup).not.toContain('data-ms-residuals')
    expect(markup).not.toContain('data-ms-milestone')
    expect(markup).not.toContain('data-ms-trend')
    // D30: a document count is inventory, not work — the model never reads it.
    expect(markup).not.toContain('docCount')
  })

  it('renders no delivery step when the iteration records no compass', () => {
    const noStep = shell(snapshot({ iteration: ok({ iterationId: 'iter-shell', gateStep: null, plans: [{ planId: 'p-run' }] }) }))
    expect(noStep).toContain('data-ms-delivery="iteration"')
    expect(noStep).toContain(uiEn.focus.deliveryUnknownStep)
    // Never a fabricated `step 0 of 5`.
    expect(noStep).not.toContain('step 0 of 5')
  })

  it('says "No iteration" when the bound plans are delivered standalone', () => {
    const standalone = shell(snapshot({ iteration: ok({ iterationId: 'iter-other', gateStep: 4, plans: [{ planId: 'p-unrelated' }] }) }))
    expect(standalone).toContain('data-ms-delivery="no-iteration"')
    expect(standalone).toContain(uiEn.focus.deliveryNoIteration)
    // The unrelated iteration's step is NOT this session's delivery position.
    expect(standalone).not.toContain('iter-other')
  })
})

/* --------------------------- 2. nav / destinations --------------------------- */

describe('sidebar shell — four destinations, the lists nested under Runtime', () => {
  it('renders the four product destinations plus the session landing, in order', () => {
    const markup = shell()
    const ids = Array.from(markup.matchAll(/data-ms-nav-item="([a-z]+)"/g), (match) => match[1])
    expect(ids).toEqual(['focus', ...PANEL_DESTINATIONS])
    // see packages/cli/web/route.ts - four primaries, no retired list entry.
    expect(PANEL_DESTINATIONS).toEqual(['overview', 'issues', 'projects', 'runtime'])
    // Labels come from the shared dictionary, never from host-local strings.
    for (const id of PANEL_DESTINATIONS) expect(markup).toContain(`>${uiEn[id].pageTitle}<`)
  })

  it('marks the landing as current and moves the marker with the destination', () => {
    expect(currentItem(shell())).toBe('focus')
    expect(currentItem(shell(snapshot(), 'issues'))).toBe('issues')
    expect(currentItem(shell(snapshot(), 'projects'))).toBe('projects')
    // Every destination renders its own shared screen: no nav target is an
    // empty landmark (Task 8).
    for (const id of PANEL_DESTINATIONS) {
      const markup = shellWith(snapshot(), id)
      expect(markup).toContain(`data-ms-screen="${id}"`)
    }
  })

  it('nests the two list browsers under Runtime, which owns the sub-nav', () => {
    const graph = shell(snapshot(), 'runtime')
    for (const label of [uiEn.runtime.pageTitle, uiEn.shell.nav.workflows, uiEn.shell.nav.iterations]) {
      expect(graph).toContain(`>${label}<`)
    }
    expect(shellBrowsing(snapshot(), 'workflows')).toContain('data-ms-screen="workflows"')
    expect(shellBrowsing(snapshot(), 'iterations')).toContain('data-ms-screen="iterations"')
    expect(currentItem(shellWith(snapshot(), 'runtime'))).toBe('runtime')
  })

  it('keeps the sub-nav while a record is open, so the lists and the graph stay reachable', () => {
    // see packages/cli/web/route.ts - the body is the open record, so a sub-nav
    // nested inside it would vanish and leave the OTHER list and the graph reachable
    // only through Back. The shell renders it, above the record.
    const markup = renderToStaticMarkup(createElement(PanelShell, {
      snapshot: snapshot(),
      workflow: { state: 'read', data: WORKFLOW } as never,
      destination: 'runtime',
      browser: 'workflows',
      locale: 'en',
      navLabel: 'Morning Star Workflow',
      onSelect: () => {},
      select: null,
      body: destinationRead('workflows') as never,
      detail: {
        view: 'workflow-detail',
        id: 'wf-1',
        state: {
          kind: 'ok',
          envelope: {
            data: {
              id: 'wf-1', type: 'plan', status: 'running', phase: null,
              branch: { base: 'main', source: 's', target: 'main' },
              startedAt: null, updatedAt: null, plans: [], document: null, badges: [],
            },
            projection: { generation: 1, freshness: 'current', builtAt: null, checkedAt: '', diagnostics: [] },
          },
        },
      },
      onOpen: () => {},
      onBack: () => {},
    } as never))
    expect(markup).toContain('data-ms-screen="workflow-detail"')
    expect(markup).toContain('data-ms-runtime-nav')
    // see packages/dsh/src/client/panel/panel-shell.tsx - all three Runtime pages, not
    // only the browser the record came from.
    for (const label of [uiEn.runtime.pageTitle, uiEn.shell.nav.workflows, uiEn.shell.nav.iterations]) {
      expect(markup).toContain(`>${label}<`)
    }
    // see packages/dsh/src/client/panel/panel-shell.tsx - the record did not replace
    // the destination: the sub-nav sits above it.
    expect(markup.indexOf('data-ms-runtime-nav')).toBeLessThan(markup.indexOf('data-ms-screen="workflow-detail"'))
  })

  it('a sub-nav click clears the open record BEFORE it changes the page', () => {
    // see packages/dsh/src/client/panel/panel-shell.tsx - setting `browser` alone
    // does not close a record whose own browser already matched, so the handler
    // must run `onBack` first. Without that call the browser changes while the
    // record stays on screen: the trap, minus the vanished nav.
    const order: string[] = []
    const tree = PanelShell({
      snapshot: snapshot(),
      workflow: { state: 'read', data: WORKFLOW } as never,
      destination: 'runtime',
      browser: 'workflows',
      locale: 'en',
      navLabel: 'Morning Star Workflow',
      onSelect: () => {},
      select: null,
      body: destinationRead('workflows') as never,
      detail: {
        view: 'workflow-detail',
        id: 'wf-1',
        state: {
          kind: 'ok',
          envelope: {
            data: {
              id: 'wf-1', type: 'plan', status: 'running', phase: null,
              branch: { base: 'main', source: 's', target: 'main' },
              startedAt: null, updatedAt: null, plans: [], document: null, badges: [],
            },
            projection: { generation: 1, freshness: 'current', builtAt: null, checkedAt: '', diagnostics: [] },
          },
        },
      },
      onOpen: () => {},
      onBack: () => { order.push('back') },
      onBrowse: (next: string | null) => { order.push(`browse:${String(next)}`) },
    } as never)
    const subNav = builtElements(tree).find(
      (element) => 'browser' in element.props && typeof element.props.onSelect === 'function',
    )
    if (subNav === undefined) throw new Error('the shell rendered no Runtime sub-nav')
    const select = subNav.props.onSelect as (next: 'workflows' | 'iterations' | null) => void
    select('iterations')
    expect(order).toEqual(['back', 'browse:iterations'])
    order.length = 0
    // see packages/dsh/src/client/panel/panel-shell.tsx - the Runtime sub-nav clears
    // any open record BEFORE it names the next page, and the graph is the null browser.
    select(null)
    expect(order).toEqual(['back', 'browse:null'])
  })
})

/* ------------------------- 3. the removed surfaces ------------------------- */

describe('sidebar shell — the removed surfaces are gone', () => {
  it('has no event-log section, digest, meta dock or freshness footer', () => {
    const markup = shell()
    for (const anchor of [
      'data-event-log',
      'data-mstar-section="state"',
      'data-mstar-sidebar',
      'data-mstar-meta',
      'data-mstar-freshness',
      'data-mstar-tab-nav',
      'data-mstar-graph',
    ]) {
      expect(markup).not.toContain(anchor)
    }
  })

  it('renders no card framing or panel title of its own around the product', () => {
    const markup = shell()
    // The host's tab strip is the panel's top edge: no heading and no card.
    expect(markup).not.toContain('data-mstar-empty-card')
    expect(markup).not.toContain('<h1>Morning Star')
  })
})

/* ----------------------- 4. unbound / degraded states ----------------------- */

describe('sidebar shell — unbound and degraded sessions never fabricate content', () => {
  it('renders the picker (not a fabricated workflow) when the session is unbound', () => {
    // An unbound session's host read answers `not-applicable`: there is no
    // workflow to describe, and the selection arrives as the pickable error.
    const markup = shell(
      snapshot({
        selection: { kind: 'error', code: 'workflow.multi-active', message: 'two workflows are active', activeWorkflowIds: ['wf-a', 'wf-b'] },
      }),
      'focus',
      'en',
      { state: 'not-applicable', reason: 'no workflow is bound to this session' },
    )
    expect(markup).toContain('data-ms-binding="error"')
    expect(markup).toContain('data-ms-picker=""')
    expect(markup).toContain('wf-a')
    expect(markup).toContain('wf-b')
    // The board is an arm, not invented rows.
    expect(markup).not.toContain('data-ms-workflow=""')
    expect(markup).toContain('data-ms-delivery="no-iteration"')
  })

  it('keeps an unreadable workflow a member-level arm while the rest still renders', () => {
    const markup = shell(snapshot(), 'focus', 'en', { state: 'unavailable', reason: 'execution projection unavailable' })
    expect(markup).toContain('data-ms-binding="bound"')
    expect(markup).toContain('execution projection unavailable')
    expect(markup).toContain('data-ms-enforcement="hard"')
  })
})

/* ----------------------------- 5. locale bridge ----------------------------- */

describe('sidebar shell — the product copy follows the host locale', () => {
  it('maps host locale ids onto the product locales', () => {
    expect(productLocale('zh-CN')).toBe('zh')
    expect(productLocale('zh')).toBe('zh')
    expect(productLocale('en-US')).toBe('en')
    expect(productLocale('de-DE')).toBe('en')
  })

  it('renders Chinese copy and Chinese nav labels when the host is Chinese', () => {
    const markup = shell(snapshot(), 'focus', 'zh')
    expect(markup).toContain(uiZh.overview.pageTitle)
    expect(markup).toContain(uiZh.focus.pageTitle)
    expect(markup).toContain(uiZh.focus.bindingBound('wf-focus'))
    expect(markup).not.toContain(uiEn.focus.bindingBound('wf-focus'))
  })

  it('the seat renders its transport state until the digest answers (effects do not run under SSR)', () => {
    // The digest hook reads in an effect, which `renderToStaticMarkup` never
    // runs: the seat's LOADED state is a browser-render concern (Task 7/e2e),
    // while the same shell is covered directly by the pure cases above.
    const locale = localeRuntime('zh')
    const markup = renderToStaticMarkup(createElement(PanelView, {
      sessionId: SESSION,
      useSessions: bindUseSessions(),
      t: locale.bind(NS),
      localeFace: locale,
      ...visibleTabKit(),
    } as never))
    expect(markup).toContain('data-mstar-seat="sidebar"')
    expect(markup).toContain('data-mstar-empty="waiting"')
  })
})

/* ------------------------- 6. host transport states ------------------------- */

describe('sidebar shell — the seat still owns its transport states', () => {
  it('waiting: no transport injected renders the waiting anchor and no product', async () => {
    const locale = localeRuntime('en')
    const markup = await settledSeat(() =>
      renderToStaticMarkup(createElement(PanelView, {
        sessionId: SESSION,
        useSessions: bindUseSessions(),
        t: locale.bind(NS),
        ...visibleTabKit(),
      } as never)),
    )
    expect(markup).toContain('data-mstar-panel="waiting"')
    expect(markup).not.toContain('data-ms-shell')
  })

})

/* ----------------------------- 6. detail routes ----------------------------- */

describe('detail routes — a record read, not a landmark', () => {
  const envelope = (data: unknown, generation = 1) => ({
    state: { kind: 'ok' as const, envelope: { data, projection: { generation, freshness: 'current', builtAt: null, checkedAt: '', diagnostics: [] } } },
  })
  const renderDetail = (detail: unknown): string =>
    renderToStaticMarkup(createElement(PanelShell, {
      snapshot: snapshot(),
      workflow: { state: 'read', data: WORKFLOW } as never,
      destination: 'runtime',
      browser: 'workflows',
      locale: 'en',
      navLabel: 'Morning Star Workflow',
      onSelect: () => {},
      select: null,
      detail,
      onBack: () => {},
    } as never))

  it('renders the workflow detail screen for its record', () => {
    const markup = renderDetail({
      view: 'workflow-detail',
      id: 'wf-1',
      ...envelope({ id: 'wf-1', type: 'plan', status: 'running', phase: 'phase-2-execute', branch: { base: 'main', source: 'feature/wf-1', target: 'main' }, startedAt: null, updatedAt: null, plans: [], document: null, badges: [] }),
    })
    expect(markup).toContain('data-ms-screen="workflow-detail"')
    expect(markup).not.toContain('data-ms-destination-body="workflows"')
  })

  it('renders the iteration detail screen for its record', () => {
    const markup = renderDetail({
      view: 'iteration-detail',
      id: 'iter-1',
      ...envelope({ iterationId: 'iter-1', document: null, compass: null, workflow: null, executionLifecycle: 'active', plans: [], gateStep: 2, badges: [] }),
    })
    expect(markup).toContain('data-ms-screen="iteration-detail"')
  })

  it('splits absent from unavailable on the issue detail', () => {
    // ABSENT: the read succeeded and the record declares nothing.
    const absent = renderDetail({ view: 'issue-detail', id: 'I-404', ...envelope(null) })
    expect(absent).toContain('data-ms-screen="issue-detail"')
    expect(absent).toContain('data-ms-absence="absent"')
    // UNAVAILABLE: the read failed — the store's own reason, never "nothing here".
    const unavailable = renderDetail({
      view: 'issue-detail',
      id: 'I-404',
      state: { kind: 'unavailable', reason: 'store.not-active: staged' },
    })
    expect(unavailable).toContain('store.not-active: staged')
    expect(unavailable).not.toContain('data-ms-absence="absent"')
  })
})

/* ------------------ 7. round trip + the project detail ------------------ */

describe('the shell holds the open record and the project detail mounts', () => {
  const projection = { generation: 1, freshness: 'current', builtAt: null, checkedAt: '', diagnostics: [] }
  const envelope = (data: unknown) => ({ kind: 'ok' as const, envelope: { data, projection } })
  const render = (detail: unknown, extra: Record<string, unknown> = {}) =>
    renderToStaticMarkup(createElement(PanelShell, {
      snapshot: snapshot(),
      workflow: { state: 'read', data: WORKFLOW } as never,
      destination: 'issues',
      locale: 'en',
      navLabel: 'Morning Star Workflow',
      onSelect: () => {},
      select: null,
      body: envelope({ items: [], total: 0, storeRevision: 1 }) as never,
      detail,
      onOpen: () => {},
      onBack: () => {},
      ...extra,
    } as never))

  it('open replaces the list body and back restores it', () => {
    const detail = {
      view: 'issue-detail',
      id: 'I-1',
      state: envelope({ id: 'I-1', title: 'a record', acceptance: 'x', impact: 'y', projectId: null, milestoneId: null, kind: 'bug', severity: 'low', disposition: 'open', owner: null, registeredAt: null, closedAt: null, occurrenceCount: 0, occurrences: [], closureNote: null }),
    }
    const open = render(detail)
    expect(open).toContain('data-ms-screen="issue-detail"')
    expect(open).not.toContain('data-ms-screen="issues"')
    // Back clears the record; the LIST is what renders again, scope intact.
    const back = render(null)
    expect(back).toContain('data-ms-screen="issues"')
    expect(back).not.toContain('data-ms-screen="issue-detail"')
  })

  it('project detail mounts the milestone body and two tabs with Issues default', () => {
    // see packages/engine/src/application/store-read.ts - the project-detail read answers the milestone view.
    const milestones = { projectId: 'proj-1', milestones: [], issues: [], unassignedIssues: 0 }
    const markup = render({ view: 'project-detail', id: 'proj-1', state: envelope(milestones) })
    expect(markup).toContain('data-ms-screen="project-detail"')
    expect(markup).toContain(uiEn.projectDetail.milestones.milestonesHeading)
    expect(markup).toContain(uiEn.projectDetail.features.issues)
    expect(markup).not.toContain('Roadmap')
    expect(markup).not.toContain('data-ms-screen="projects"')
    expect(markup.length).toBeGreaterThan(200)
  })

  it('the milestone write channel reaches the project screen (Greptile 1)', () => {
    // see packages/dsh/tests/panel-navigation.spec.ts - // The adapter chain dropped `writes` once, so every project page rendered its
    // read-only shape even when the seat supplied a channel. This proves the
    // props arrive: with a channel the controls are there, without one they are not.
    // The project-detail read answers the milestone grouping directly (the
    // `milestones` view), not an aggregated overview.
    const milestones = { projectId: 'proj-1', milestones: [], issues: [], unassignedIssues: 0 }
    const writes = { busy: false, refusal: null, create: () => {}, update: () => {}, assign: () => {}, remove: () => {} }
    const withWrites = render(
      { view: 'project-detail', id: 'proj-1', state: envelope(milestones) },
      { writes, assignableIssues: [] },
    )
    expect(withWrites).toContain('data-ms-milestone-create=""')
    // The refusal line is the channel's, and it appears only when the store refused.
    const refused = render(
      { view: 'project-detail', id: 'proj-1', state: envelope(milestones) },
      { writes: { ...writes, refusal: '[milestone.not-empty] Milestone still holds issues.' }, assignableIssues: [] },
    )
    expect(refused).toContain('data-ms-write-refusal=""')
    expect(refused).toContain('[milestone.not-empty] Milestone still holds issues.')
    const readOnly = render({ view: 'project-detail', id: 'proj-1', state: envelope(milestones) })
    expect(readOnly).not.toContain('data-ms-milestone-create')
  })
})

describe('the dsh assign picker — pending reads show loading, only a refusal is failed', () => {
  const projection = { generation: 1, freshness: 'current', builtAt: null, checkedAt: '', diagnostics: [] }
  const envelope = (data: unknown) => ({ kind: 'ok' as const, envelope: { data, projection } })
  // see packages/engine/src/application/store-read.ts - the project-detail read answers the milestone view.
  const OVERVIEW = {
    projectId: 'proj-1',
    milestones: [
      {
        milestoneId: 'm-1', projectId: 'proj-1', name: 'Release', effortSessions: null, status: 'planned', ordinal: 0,
        revision: 1, createdAt: '2026-10-01T00:00:00.000Z', updatedAt: '2026-10-01T00:00:00.000Z',
        totalIssues: 0, openIssues: 0, resolvedIssues: 0, otherRetiredIssues: 0,
      },
    ],
    issues: [],
    unassignedIssues: 0,
  }
  const writes = { busy: false, refusal: null, create: () => {}, update: () => {}, assign: () => {}, remove: () => {} }
  const render = (assignableIssues: unknown) =>
    renderToStaticMarkup(createElement(PanelShell, {
      snapshot: snapshot(),
      workflow: { state: 'read', data: WORKFLOW } as never,
      destination: 'issues',
      locale: 'en',
      navLabel: 'Morning Star Workflow',
      onSelect: () => {},
      select: null,
      body: envelope({ items: [], total: 0, storeRevision: 1 }) as never,
      detail: { view: 'project-detail', id: 'proj-1', state: envelope(OVERVIEW) },
      onOpen: () => {},
      onBack: () => {},
      writes,
      assignableIssues,
      onRetryAssignable: () => {},
    } as never))

  it('a pending picker read renders as loading, not as a refusal', () => {
    const markup = render({ kind: 'loading' })
    expect(markup).toContain('data-ms-assign-loading=""')
    expect(markup).not.toContain('data-ms-assign-error=""')
  })

  it('a refused read states the reason and offers the retry', () => {
    const markup = render({ kind: 'failed', reason: 'the project issues read did not answer' })
    expect(markup).toContain('data-ms-assign-error=""')
    expect(markup).toContain('the project issues read did not answer')
    expect(markup).toContain('data-ms-assign-retry=""')
  })

  it('the collaboration gate refuses a gapped read instead of showing an empty picker', () => {
    // see packages/dsh/src/client/panel/panel-shell.tsx - the seat folds the
    // picker's OWN read through `refusalState` before the walk. Ungated, an empty
    // page completes the walk and the picker renders NOTHING (the shared screen
    // hides an empty offer list), so a non-authoritative observation would reach
    // the operator as "nothing to assign".
    const gapped = {
      kind: 'ok' as const,
      envelope: {
        data: { items: [], total: 0, projectCount: 1 },
        projection,
        collaboration: { completeness: 'partial' as const, code: 'test.partial-catalog' },
      },
    }
    const ungated = assignableWalkStep(initialAssignableWalk(), gapped)
    expect(ungated).toMatchObject({ kind: 'complete', pages: [] })
    // see packages/dsh/src/client/panel/panel-shell.tsx - `assignableWalkStep` is what
    // turns an ungated read into the empty success this gate prevents: no refusal, and
    // no picker at all.
    expect(render([])).not.toContain('data-ms-assign-error')

    const gated = assignableWalkStep(initialAssignableWalk(), refusalState(gapped as never))
    if (gated.kind !== 'failed') throw new Error(`expected a failed walk, got ${gated.kind}`)
    expect(gated.reason).toBe(requiredCollaborationRefusal(gapped.envelope as never) as string)
    const markup = render({ kind: 'failed', reason: gated.reason })
    expect(markup).toContain('data-ms-assign-error=""')
    expect(markup).toContain('test.partial-catalog')
    expect(markup).toContain('data-ms-assign-retry=""')
    // see packages/ui/src/screens/ProjectDetail.tsx - a partial observation offers none
    // of these rows, so the failed arm carries no offer list at all.
    expect(markup).not.toContain('data-ms-assign-issue')
  })
})
