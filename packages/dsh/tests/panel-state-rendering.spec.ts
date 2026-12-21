/**
 * Failure states on the collaboration panel render as designed human sentences
 * in both languages, never as raw internal tokens, and always carry the host
 * colour scheme.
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

Object.assign(globalThis, { __MSTAR_PACKAGE__: '@mstar-harness/dsh', __MSTAR_VERSION__: '0.0.0-test' })

type LocaleClientExports = typeof import('@deepseek-ai/dsh-client-locale/client')
const { LocaleRuntime: LocaleRuntimeCtor } = clientExports('@deepseek-ai/dsh-client-locale') as unknown as
  Pick<LocaleClientExports, 'LocaleRuntime'>

const SESSION_CWD = '/proj'
const PROJECTION = { generation: 1, freshness: 'current', builtAt: null, checkedAt: '', diagnostics: [] }

function localeRuntime(active: 'en' | 'zh'): LocaleRuntime {
  const locale = new LocaleRuntimeCtor(new Context())
  locale.register(NS, { zh, en })
  locale.setLocale(active)
  return locale
}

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
    default:
      return null
  }
}

async function renderSeat(
  payload: unknown,
  active: 'en' | 'zh' = 'en',
  scheme?: 'light' | 'dark',
  destination: 'overview' | 'issues' | 'milestones' = 'overview',
): Promise<string> {
  const locale = localeRuntime(active)
  const gateway = stubGateway()
  gateway.replyFor(DASHBOARD_VIEW_ENDPOINT, gatewayOk(payload))
  gateway.replyFor(PANEL_SNAPSHOT_ENDPOINT, gatewayOk({ kind: 'ok', snapshot: {
    enforcement: { hard: false, source: 'compass' },
    knowledge: null,
    selection: null,
    leafSignal: { active: true },
  } }))
  const client = new MstarPanelSnapshotClient(gateway.connection)
  let markup = ''
  for (let pass = 0; pass < 3; pass += 1) {
    markup = await settleRender(() =>
      renderToStaticMarkup(createElement(PanelSeat, {
        visible: true,
        destination,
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
      const markup = await renderSeat({ kind: 'unavailable', reason }, 'en')
      expect(markup).toContain('data-ms-notice-tone="warning"')
      expect(markup).toContain(english)
      expect(markup).toContain(`data-mstar-reason="${reason}"`)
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
    expect(markup).toContain(en['empty.no-harness-hint'])
  })

  it('an unknown future reason code still renders a designed state, never the token', async () => {
    const markup = await renderSeat({ kind: 'unavailable', reason: 'brand-new-reason' }, 'en')
    expect(markup).toContain('data-ms-notice-tone="warning"')
    expect(markup).toContain(en['state.failure.unknown'])
    expect(count(markup, 'brand-new-reason')).toBe(1)
  })

  it('no failure key carries a {reason} placeholder any more', () => {
    for (const locale of [en, zh]) {
      for (const [key, value] of Object.entries(locale)) {
        if (!key.startsWith('state.failure.') && key !== 'empty.no-harness-hint') continue
        expect({ key, value }).not.toMatchObject({ value: expect.stringContaining('{reason}') })
      }
    }
  })
})

describe('collaboration destinations render independently of digest failure', () => {
  async function renderDestination(destination: 'overview' | 'issues' | 'milestones'): Promise<string> {
    const locale = localeRuntime('en')
    const gateway = stubGateway()
    gateway.replyFor(PANEL_SNAPSHOT_ENDPOINT, gatewayOk({ kind: 'unavailable', reason: 'malformed-answer' }))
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
          onSelect: () => {},
          t: locale.bind(NS),
          sessionId: SESSION,
          useSessions: ((selector: (state: unknown) => unknown) =>
            selector({ byId: { [SESSION]: { id: SESSION, cwd: SESSION_CWD } } })) as never,
          panelSnapshot: client,
          localeFace: locale,
        } as never)))
    }
    expect(gateway.calls.some((call) => call.endpoint === DASHBOARD_VIEW_ENDPOINT)).toBe(true)
    return markup
  }

  for (const destination of ['overview', 'issues', 'milestones'] as const) {
    it(`${destination} renders its own read while the digest is failed`, async () => {
      const markup = await renderDestination(destination)
      expect(markup).toContain(`data-ms-destination-body="${destination}"`)
      expect(markup).not.toContain('data-mstar-panel="unavailable"')
      expect(markup).not.toContain(en['state.failure.malformed-answer'])
    })
  }
})

describe('every failure arm carries the host scheme', () => {
  it('a dark host themes the failure state', async () => {
    const markup = await renderSeat({ kind: 'unavailable', reason: 'session-cwd-absent' }, 'en', 'dark')
    expect(markup).toContain('data-ms-theme="dark"')
    expect(markup).toContain('data-ms-notice-tone="warning"')
    expect(markup.indexOf('data-ms-theme="dark"')).toBeLessThan(markup.indexOf('data-ms-notice-tone'))
  })

  it('the light host gets the light carrier for unavailable and no-harness arms', async () => {
    for (const payload of [{ kind: 'unavailable', reason: 'session-absent' }, { kind: 'no-harness' }]) {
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
