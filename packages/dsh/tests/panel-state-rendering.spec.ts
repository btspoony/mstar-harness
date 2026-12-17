/**
 * Every failure on this surface is a DESIGNED state, in both languages: the
 * shared state surfaces plus a human sentence per reason.
 *
 * The defect this pins: the panel rendered `工作区快照不可用：session-cwd-absent` — a
 * bare interpolated internal token. Now each reason has a human sentence through
 * the shared `Notice`/`EmptyState` surfaces, the code survives only as a
 * diagnostic attribute, and an unknown future reason still renders a designed
 * state rather than falling back to printing the token.
 */

import { describe, expect, it } from 'bun:test'
import { Context } from '@deepseek-ai/cordis'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import type { LocaleRuntime } from '@deepseek-ai/dsh-client-locale/client'
import { clientExports } from './client-bundles.ts'
import { gatewayOk, SESSION, settleRender, stubGateway } from './gateway-stub.ts'
import { PanelSeat } from '../src/client/panel/panel-shell.tsx'
import { MstarPanelSnapshotClient } from '../src/client/panel/panel-snapshot-client.ts'
import { DASHBOARD_VIEW_ENDPOINT, PANEL_SNAPSHOT_ENDPOINT } from '../src/engine-status-wire.ts'
import { en, NS, zh } from '../src/client/panel/locale.ts'

type LocaleClientExports = typeof import('@deepseek-ai/dsh-client-locale/client')
const { LocaleRuntime: LocaleRuntimeCtor } = clientExports('@deepseek-ai/dsh-client-locale') as unknown as
  Pick<LocaleClientExports, 'LocaleRuntime'>

const SESSION_CWD = '/proj'

function localeRuntime(active: 'en' | 'zh'): LocaleRuntime {
  const locale = new LocaleRuntimeCtor(new Context())
  locale.register(NS, { zh, en })
  locale.setLocale(active)
  return locale
}

/** Render the seat with a digest transport answering `payload`. */
async function renderSeat(payload: unknown, active: 'en' | 'zh' = 'en', scheme?: 'light' | 'dark'): Promise<string> {
  const locale = localeRuntime(active)
  const gateway = stubGateway()
  gateway.replyFor(PANEL_SNAPSHOT_ENDPOINT, gatewayOk(payload))
  const client = new MstarPanelSnapshotClient(gateway.connection)
  let markup = ''
  for (let pass = 0; pass < 3; pass += 1) {
    markup = await settleRender(() =>
      renderToStaticMarkup(createElement(PanelSeat, {
        visible: true,
        destination: 'focus',
        onSelect: () => {},
        t: locale.bind(NS),
        sessionId: SESSION,
        useSessions: ((selector: (state: unknown) => unknown) =>
          selector({ byId: { [SESSION]: { id: SESSION, cwd: SESSION_CWD } } })) as never,
        panelSnapshot: client,
        localeFace: locale,
        ...(scheme === undefined ? {} : { themeFace: { getSnapshot: () => scheme, subscribe: () => () => {} } }),
      } as never)))
  }
  return markup
}

/** Occurrences of a token in the markup (attribute included). */
function count(markup: string, token: string): number {
  return markup.split(token).length - 1
}

describe('failure reasons render as human sentences, never as tokens', () => {
  const CASES = [
    ['session-absent', en['state.failure.session-absent'], zh['state.failure.session-absent']],
    ['session-cwd-absent', en['state.failure.session-cwd-absent'], zh['state.failure.session-cwd-absent']],
    ['session-inspect-failed', en['state.failure.session-inspect-failed'], zh['state.failure.session-inspect-failed']],
    ['cwd-mismatch', en['state.failure.cwd-mismatch'], zh['state.failure.cwd-mismatch']],
    ['malformed-answer', en['state.failure.malformed-answer'], zh['state.failure.malformed-answer']],
  ] as const

  for (const [reason, english, chinese] of CASES) {
    it(`${reason}: shared Notice anchor, human sentence, code only as an attribute`, async () => {
      const payload = { kind: 'unavailable', reason }
      const markup = await renderSeat(payload, 'en')
      // The shared state surface, with its tone anchor.
      expect(markup).toContain('data-ms-notice-tone="warning"')
      expect(markup).toContain(english)
      // The diagnostic attribute keeps the code for a maintainer…
      expect(markup).toContain(`data-mstar-reason="${reason}"`)
      // …and the reader sees it NOWHERE else: exactly one occurrence, in that attribute.
      expect(count(markup, reason)).toBe(1)
    })

    it(`${reason}: the Chinese sentence, and still no token in the text`, async () => {
      const markup = await renderSeat({ kind: 'unavailable', reason }, 'zh')
      expect(markup).toContain('data-ms-notice-tone="warning"')
      expect(markup).toContain(chinese)
      expect(count(markup, reason)).toBe(1)
    })
  }

  it('no-harness reads as an absence explanation, not an error or a token', async () => {
    const markup = await renderSeat({ kind: 'no-harness' }, 'en')
    expect(markup).toContain('data-ms-absence="absent"')
    expect(markup).toContain(en['empty.no-harness'])
    // The hint is the actionable line.
    expect(markup).toContain(en['empty.no-harness-hint'])
  })

  it('an UNKNOWN future reason still renders a designed state, never the token', async () => {
    const markup = await renderSeat({ kind: 'unavailable', reason: 'brand-new-reason' }, 'en')
    expect(markup).toContain('data-ms-notice-tone="warning"')
    expect(markup).toContain(en['state.failure.unknown'])
    expect(count(markup, 'brand-new-reason')).toBe(1)
  })

  it('no failure key carries a {reason} placeholder any more', () => {
    for (const locale of [en, zh]) {
      for (const [key, value] of Object.entries(locale)) {
        // The picker's own `state.pick.failed` interpolates the PICKER's message
        // (a human string), not an internal token — this rule is about the
        // failure keys that used to splice a reason code into a sentence.
        if (!key.startsWith('state.failure.') && key !== 'empty.no-harness-hint') continue
        expect({ key, value }).not.toMatchObject({ value: expect.stringContaining('{reason}') })
      }
    }
  })
})

describe('the digest gates Focus alone', () => {
  // see packages/dsh/src/client/panel/panel-shell.tsx - THE HEADLINE CHANGE: Focus's
  // subject is the bound workflow, so it is built from the digest; the four product
  // destinations read the store through their own view and must render while the
  // digest is missing, failed or unbound. Gating them on it took every destination
  // down with a session fact they do not consume.
  const PROJECTION = { generation: 1, freshness: 'current', builtAt: null, checkedAt: '', diagnostics: [] }

  // see packages/dsh/src/client/panel/destinations.tsx - the bundle's build-time
  // identity defines, as the bundler substitutes them. Synthetic values: nothing
  // here compares them against the package.
  Object.assign(globalThis, { __MSTAR_PACKAGE__: '@mstar-harness/dsh', __MSTAR_VERSION__: '0.0.0-test' })

  /** see packages/engine/src/application/dashboard-view.ts - the smallest payload each view's screen reads. */
  function viewPayload(view: string): unknown {
    switch (view) {
      case 'overview':
        return {
          residuals: { state: 'read', data: { open: 0, bySeverity: { critical: 0, high: 0, medium: 0, low: 0, nit: 0 } } },
          milestones: { state: 'read', data: { milestones: [], issues: [], unassignedIssues: 0 } },
          issueFlow: { state: 'read', data: { buckets: [], unknownCaptureDates: 0, unknownClosureDates: 0, currentOpen: 0, incompleteHistory: false } },
        }
      case 'issues':
        return { items: [], total: 0, storeRevision: 1 }
      case 'milestones':
        return { milestones: [], issues: [], unassignedIssues: 0 }
      case 'workflows':
        return { items: [], total: 0 }
      case 'iterations':
        return { items: [], total: 0, attribution: 'absent' }
      default:
        return null
    }
  }

  /** see packages/dsh/tests/gateway-stub.ts - settle one destination's render while the digest answers `digest` and every view read answers. */
  async function renderDestination(
    destination: 'overview' | 'issues' | 'milestones' | 'runtime',
    browser: 'workflows' | null,
    digest: unknown,
  ): Promise<string> {
    const locale = localeRuntime('en')
    const gateway = stubGateway()
    gateway.replyFor(PANEL_SNAPSHOT_ENDPOINT, gatewayOk(digest))
    // see packages/dsh/src/engine-status-wire.ts - the per-view reads: the dashboard
    // view endpoint, answered by the view it names.
    gateway.replyWith((_sessionId, _cwd, payload) => {
      const view = (payload as { args?: { view?: string } } | null)?.args?.view ?? ''
      return gatewayOk({ kind: 'ok', envelope: { data: viewPayload(view), projection: PROJECTION } })
    })
    const client = new MstarPanelSnapshotClient(gateway.connection)
    let markup = ''
    for (let pass = 0; pass < 3; pass += 1) {
      markup = await settleRender(() =>
        renderToStaticMarkup(createElement(PanelSeat, {
          visible: true,
          destination,
          browser,
          onSelect: () => {},
          onBrowse: () => {},
          t: locale.bind(NS),
          sessionId: SESSION,
          useSessions: ((selector: (state: unknown) => unknown) =>
            selector({ byId: { [SESSION]: { id: SESSION, cwd: SESSION_CWD } } })) as never,
          panelSnapshot: client,
          localeFace: locale,
        } as never)))
    }
    // see packages/dsh/tests/gateway-stub.ts - the seat really asked the view
    // endpoint: the render is a read, not a blank.
    expect(gateway.calls.some((call) => call.endpoint === DASHBOARD_VIEW_ENDPOINT)).toBe(true)
    return markup
  }

  const FAILED = { kind: 'unavailable', reason: 'malformed-answer' }
  const DESTINATIONS = [
    ['overview', 'overview', null],
    ['issues', 'issues', null],
    ['milestones', 'milestones', null],
    ['runtime', 'workflows', 'workflows'],
  ] as const

  for (const [destination, anchor, browser] of DESTINATIONS) {
    it(`${destination} renders its own read while the digest is failed`, async () => {
      const markup = await renderDestination(destination, browser as 'workflows' | null, FAILED)
      expect(markup).toContain(`data-ms-destination-body="${anchor}"`)
      expect(markup).not.toContain('data-mstar-panel="unavailable"')
      expect(markup).not.toContain(en['state.failure.malformed-answer'])
    })
  }

  it('the same failed digest still takes Focus down: its subject IS the digest', async () => {
    const markup = await renderSeat(FAILED, 'en')
    expect(markup).toContain('data-mstar-panel="unavailable"')
    expect(markup).toContain(en['state.failure.malformed-answer'])
  })
})

describe('every failure arm carries the host scheme', () => {
  it('a dark host themes the failure state (the carrier is an ancestor of the message)', async () => {
    const markup = await renderSeat({ kind: 'unavailable', reason: 'session-cwd-absent' }, 'en', 'dark')
    // The shared surfaces paint `--ms-*`: outside a `data-ms-theme` carrier they
    // render the light token set under a dark host — the pre-fix behaviour, where
    // these arms returned BEFORE `PanelShell`'s wrapper existed.
    expect(markup).toContain('data-ms-theme="dark"')
    expect(markup).toContain('data-ms-notice-tone="warning"')
    expect(markup.indexOf('data-ms-theme="dark"')).toBeLessThan(markup.indexOf('data-ms-notice-tone'))
  })

  it('the light host gets the light carrier, and no-harness/loading/waiting arms get one too', async () => {
    for (const payload of [{ kind: 'unavailable', reason: 'session-absent' }, { kind: 'no-harness' }, { kind: 'ok', snapshot: null }]) {
      const markup = await renderSeat(payload, 'en', 'light')
      expect(markup).toContain('data-ms-theme="light"')
    }
  })

  it('a dark host themes the no-harness absence too', async () => {
    const markup = await renderSeat({ kind: 'no-harness' }, 'en', 'dark')
    expect(markup).toContain('data-ms-theme="dark"')
    expect(markup.indexOf('data-ms-theme="dark"')).toBeLessThan(markup.indexOf('data-ms-absence'))
  })
})
