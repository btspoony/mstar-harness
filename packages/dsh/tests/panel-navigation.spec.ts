/**
 * Sidebar product shell — navigation across the three collaboration
 * destinations (`overview`, `issues`, `milestones`), `issue-detail`, locale
 * bridge, transport states, and the milestone write/assign-picker wiring.
 */

import { describe, expect, it } from 'bun:test'
import { Context } from '@deepseek-ai/cordis'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import type { LocaleRuntime } from '@deepseek-ai/dsh-client-locale/client'
import { en as uiEn, zh as uiZh } from '@mstar-harness/ui'

Object.assign(globalThis, { __MSTAR_PACKAGE__: 'mstar-harness-dsh', __MSTAR_VERSION__: '0.0.0-test' })

import { clientExports } from './client-bundles.ts'
import { bindUseSessions, SESSION, settleRender, visibleTabKit } from './gateway-stub.ts'
import { en, NS, zh } from '../src/client/panel/locale.ts'
import { PanelView } from '../src/client/panel/PanelView.tsx'
import {
  assignableWalkStep,
  initialAssignableWalk,
  PANEL_DESTINATIONS,
  PanelShell,
  productLocale,
  SHELL_DESTINATIONS,
} from '../src/client/panel/panel-shell.tsx'
import { createPanelStore, isPanelDestination } from '../src/client/panel/panel-store.ts'
import { refusalState, requiredCollaborationRefusal } from '../src/client/panel/read-envelope.ts'

type LocaleClientExports = typeof import('@deepseek-ai/dsh-client-locale/client')
const { LocaleRuntime: LocaleRuntimeCtor } = clientExports('@deepseek-ai/dsh-client-locale') as unknown as
  Pick<LocaleClientExports, 'LocaleRuntime'>

const PROJECTION = { generation: 1, freshness: 'current', builtAt: null, checkedAt: '2026-10-25T10:00:00.000Z', diagnostics: [] }

function destinationRead(id: (typeof PANEL_DESTINATIONS)[number]): unknown {
  const envelope = (data: unknown) => ({ kind: 'ok', envelope: { data, projection: PROJECTION } })
  switch (id) {
    case 'overview':
      return envelope({
        residuals: { state: 'read', data: { open: 0, bySeverity: { critical: 0, high: 0, medium: 0, low: 0, nit: 0 } } },
        milestones: { state: 'read', data: { milestones: [], issues: [], unassignedIssues: 0 } },
        issueFlow: { state: 'read', data: { buckets: [], unknownCaptureDates: 0, unknownClosureDates: 0, currentOpen: 0, incompleteHistory: false } },
      })
    case 'issues':
      return envelope({ items: [], total: 0, storeRevision: 1 })
    case 'milestones':
      return envelope({ milestones: [], issues: [], unassignedIssues: 0 })
  }
}

function shell(
  destination: (typeof PANEL_DESTINATIONS)[number] = 'overview',
  locale: 'en' | 'zh' = 'en',
): string {
  return renderToStaticMarkup(
    createElement(PanelShell, {
      destination,
      locale,
      navLabel: 'Morning Star Workflow',
      onSelect: () => {},
      body: destinationRead(destination) as never,
    }),
  )
}

function currentItem(markup: string): string | null {
  for (const tag of markup.match(/<button[^>]*>/g) ?? []) {
    if (tag.includes('aria-current="page"')) return tag.match(/data-ms-nav-item="([a-z]+)"/)?.[1] ?? null
  }
  return null
}

function localeRuntime(active = 'en'): LocaleRuntime {
  const locale = new LocaleRuntimeCtor(new Context())
  locale.register(NS, { zh, en })
  locale.setLocale(active)
  return locale
}

async function settledSeat(render: () => string): Promise<string> {
  let markup = ''
  for (let pass = 0; pass < 4; pass += 1) {
    markup = await settleRender(render)
  }
  return markup
}

describe('panel store — overview default and collaboration destinations only', () => {
  it('accepts only overview, issues, and milestones', () => {
    expect(PANEL_DESTINATIONS).toEqual(['overview', 'issues', 'milestones'])
    expect(SHELL_DESTINATIONS).toEqual(['overview', 'issues', 'milestones'])
    for (const id of ['overview', 'issues', 'milestones']) expect(isPanelDestination(id)).toBe(true)
    for (const retired of ['focus', 'runtime', 'workflows', 'iterations', 'workflow-detail', 'iteration-detail']) {
      expect(isPanelDestination(retired)).toBe(false)
    }
  })

  it('ignores retired destinations in actions.select', () => {
    const store = createPanelStore()
    const state = store.spec.init()
    expect(state).toEqual({ byTab: {} })
    store.spec.actions.select(state, 'tab-1', 'focus' as never)
    store.spec.actions.select(state, 'tab-1', 'runtime' as never)
    expect(state.byTab['tab-1']).toBeUndefined()
    store.spec.actions.select(state, 'tab-1', 'issues')
    expect(state.byTab['tab-1']).toBe('issues')
  })
})

describe('sidebar shell — overview is the landing view and only three destinations exist', () => {
  const markup = shell()

  it('renders the Overview screen without any execution projection warning', () => {
    expect(markup).toContain('data-ms-screen="overview"')
    expect(markup.match(/data-ms-screen=/g)).toHaveLength(1)
    expect(markup).not.toContain('data-ms-projection-warning')
  })

  it('renders the three collaboration nav items in order', () => {
    const ids = Array.from(markup.matchAll(/data-ms-nav-item="([a-z]+)"/g), (match) => match[1])
    expect(ids).toEqual(['overview', 'issues', 'milestones'])
    for (const id of PANEL_DESTINATIONS) expect(markup).toContain(`>${uiEn[id].pageTitle}<`)
  })

  it('marks the active destination current and renders its shared screen', () => {
    expect(currentItem(shell('overview'))).toBe('overview')
    expect(currentItem(shell('issues'))).toBe('issues')
    expect(currentItem(shell('milestones'))).toBe('milestones')
    for (const id of PANEL_DESTINATIONS) {
      expect(shell(id)).toContain(`data-ms-screen="${id}"`)
    }
  })

  it('contains no removed execution or event-log surfaces', () => {
    for (const anchor of [
      'data-event-log',
      'data-mstar-section="state"',
      'data-mstar-sidebar',
      'data-mstar-meta',
      'data-mstar-freshness',
      'data-mstar-tab-nav',
      'data-mstar-graph',
      'data-ms-runtime-nav',
    ]) {
      expect(markup).not.toContain(anchor)
    }
  })
})

describe('sidebar shell — locale bridge', () => {
  it('maps host locale ids onto the product locales', () => {
    expect(productLocale('zh-CN')).toBe('zh')
    expect(productLocale('zh')).toBe('zh')
    expect(productLocale('en-US')).toBe('en')
    expect(productLocale('de-DE')).toBe('en')
  })

  it('renders Chinese copy and Chinese nav labels when the host is Chinese', () => {
    const markup = shell('overview', 'zh')
    expect(markup).toContain(uiZh.overview.pageTitle)
    expect(markup).toContain(uiZh.issues.pageTitle)
    expect(markup).toContain(uiZh.milestones.pageTitle)
    expect(markup).not.toContain(`>${uiEn.overview.pageTitle}<`)
  })

  it('the seat renders its waiting state until a read answers (effects do not run under SSR)', () => {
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

  it('waiting: no transport injected renders the waiting anchor and no shell', async () => {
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

describe('issue detail route and milestone write channel', () => {
  const envelope = (data: unknown) => ({ kind: 'ok', envelope: { data, projection: PROJECTION } })
  const render = (detail: unknown, extra: Record<string, unknown> = {}) =>
    renderToStaticMarkup(createElement(PanelShell, {
      destination: 'issues',
      locale: 'en',
      navLabel: 'Morning Star Workflow',
      onSelect: () => {},
      body: envelope({ items: [], total: 0, storeRevision: 1 }) as never,
      detail,
      onOpen: () => {},
      onBack: () => {},
      ...extra,
    } as never))

  it('splits absent from unavailable on issue detail', () => {
    const absent = render({ view: 'issue-detail', id: 'I-404', state: envelope(null) })
    expect(absent).toContain('data-ms-screen="issue-detail"')
    expect(absent).toContain('data-ms-absence="absent"')
    const unavailable = render({
      view: 'issue-detail',
      id: 'I-404',
      state: { kind: 'unavailable', reason: 'store.not-active: staged' },
    })
    expect(unavailable).toContain('store.not-active: staged')
    expect(unavailable).not.toContain('data-ms-absence="absent"')
  })

  it('open replaces the list body and back restores it', () => {
    const detail = {
      view: 'issue-detail',
      id: 'I-1',
      state: envelope({ id: 'I-1', title: 'a record', acceptance: 'x', impact: 'y', milestoneId: null, kind: 'bug', severity: 'low', disposition: 'open', owner: null, registeredAt: null, closedAt: null, occurrenceCount: 0, occurrences: [], closureNote: null }),
    }
    const open = render(detail)
    expect(open).toContain('data-ms-screen="issue-detail"')
    expect(open).not.toContain('data-ms-screen="issues"')
    const back = render(null)
    expect(back).toContain('data-ms-screen="issues"')
    expect(back).not.toContain('data-ms-screen="issue-detail"')
  })

  it('milestones destination mounts the repository milestone board and forwards writes', () => {
    const milestones = { milestones: [], issues: [], unassignedIssues: 0 }
    const writes = { busy: false, refusal: null, create: () => {}, update: () => {}, assign: () => {}, remove: () => {} }
    const withWrites = render(null, {
      destination: 'milestones',
      body: envelope(milestones),
      writes,
      assignableIssues: [],
    })
    expect(withWrites).toContain('data-ms-screen="milestones"')
    expect(withWrites).toContain(uiEn.milestones.milestonesHeading)
    expect(withWrites).toContain('data-ms-milestone-create=""')

    const refused = render(null, {
      destination: 'milestones',
      body: envelope(milestones),
      writes: { ...writes, refusal: '[milestone.not-empty] Milestone still holds issues.' },
      assignableIssues: [],
    })
    expect(refused).toContain('data-ms-write-refusal=""')
    expect(refused).toContain('[milestone.not-empty] Milestone still holds issues.')

    const readOnly = render(null, { destination: 'milestones', body: envelope(milestones) })
    expect(readOnly).not.toContain('data-ms-milestone-create')
  })
})

describe('the dsh assign picker — pending reads show loading, only a refusal is failed', () => {
  const envelope = (data: unknown) => ({ kind: 'ok', envelope: { data, projection: PROJECTION } })
  const BOARD = {
    milestones: [
      {
        milestoneId: 'm-1', name: 'Release', effortSessions: null, status: 'planned', ordinal: 0,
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
      destination: 'milestones',
      locale: 'en',
      navLabel: 'Morning Star Workflow',
      onSelect: () => {},
      body: envelope(BOARD) as never,
      detail: null,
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
    const gapped = {
      kind: 'ok',
      envelope: {
        data: { items: [], total: 0 },
        projection: PROJECTION,
        collaboration: { completeness: 'partial' as const, code: 'test.partial-catalog' },
      },
    }
    const ungated = assignableWalkStep(initialAssignableWalk(), gapped)
    expect(ungated).toMatchObject({ kind: 'complete', pages: [] })
    expect(render([])).not.toContain('data-ms-assign-error')

    const gated = assignableWalkStep(initialAssignableWalk(), refusalState(gapped as never))
    if (gated.kind !== 'failed') throw new Error(`expected a failed walk, got ${gated.kind}`)
    expect(gated.reason).toBe(requiredCollaborationRefusal(gapped.envelope as never) as string)
    const markup = render({ kind: 'failed', reason: gated.reason })
    expect(markup).toContain('data-ms-assign-error=""')
    expect(markup).toContain('test.partial-catalog')
    expect(markup).toContain('data-ms-assign-retry=""')
    expect(markup).not.toContain('data-ms-assign-issue')
  })
})
